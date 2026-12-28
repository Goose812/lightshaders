"""Shared building blocks for light modes.

A *mode* decides what the strips show (music sync, manual, weather...). The
engine calls `render()` ~40 times a second on its own thread, so anything slow
(HTTP lookups) must happen elsewhere - SceneMode runs `fetch()` on a background
thread for exactly that.

Frames are lists with one float array per strip, shape (n, 3), perceptual RGB
0..1 (scenes.to_leds does gamma). Returning None hands the strips back to WLED's
own look.
"""

import colorsys
import threading
import time
from dataclasses import dataclass, field

import numpy as np

from scenes import Show
from songinfo import Palette


@dataclass
class Context:
    sizes: list                     # LED count per strip, e.g. [480, 480, 480]
    settings: dict                  # persistent settings, e.g. {"location": {...}, "price_area": "SE3"}
    analyzer: object = None         # live audio.Analyzer (room mic); .f is its latest feature dict
    log: callable = print
    extra: dict = field(default_factory=dict)


def hex_to_rgb(h):
    h = h.lstrip("#")
    return np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)])


def rgb_to_hex(c):
    return "#%02x%02x%02x" % tuple(int(np.clip(v, 0, 1) * 255 + 0.5) for v in c)


def palette_from_hex(colors):
    """Palette from exact user/mode colours (no saturation boost, unlike album covers)."""
    hsv = []
    for c in colors or ["#ffa040"]:
        h, s, _ = colorsys.rgb_to_hsv(*hex_to_rgb(c))
        hsv.append((h, 0.0 if s < 0.08 else s, 1.0, 1.0))
    return Palette(hsv)


def make_look(colors, scene, *, title="", motifs=(), seed=0, vintage=False,
              background=1.0, density=1.0, duration=None):
    """A 'look' (see songinfo.build_look) for something that is not a song."""
    palette = colors if isinstance(colors, Palette) else palette_from_hex(colors)
    return {
        "id": f"{scene}-{seed}", "artist": "", "title": title, "album": None, "genre": None,
        "year": None, "duration": duration, "bpm": None, "rank": 0, "scene": scene,
        "motifs": list(motifs), "palette": palette, "vintage": vintage,
        "background": background, "density": density, "started": time.time(), "seed": seed,
    }


class SyntheticAudio:
    """Stands in for the microphone: a metronome with a tempo and an energy level,
    producing the same feature dict as audio.Analyzer.f, so every scene works
    without music. energy 0..1 (0 = barely moving, 1 = full party)."""

    def __init__(self, bpm=100, energy=0.5, seed=0):
        self.bpm, self.energy = bpm, energy
        self.rng = np.random.default_rng(seed)
        self.t0 = None
        self.counts = dict(beats=0, kicks=0, snares=0, hats=0, drops=0)
        self.last_beat = 0
        self.last_eighth = 0

    def set(self, bpm=None, energy=None):
        if bpm:
            self.bpm = float(np.clip(bpm, 30, 200))
        if energy is not None:
            self.energy = float(np.clip(energy, 0, 1))

    def drop(self):
        self.counts["drops"] += 1

    def follow(self, beat):
        """The same energy on a tapped beat (tap.Beat). The counters go along, so that update() goes on from them afterwards."""
        f = beat.features(self.energy)
        self.counts = {k: f[k] for k in self.counts}
        return f

    def update(self, now):
        if self.t0 is None:
            self.t0 = now
        period = 60 / self.bpm
        pos = (now - self.t0) / period
        beat, phase = int(pos), pos % 1
        e = self.energy
        c = self.counts
        if beat != self.last_beat:
            c["beats"] += 1
            if self.rng.random() < 0.4 + 0.6 * e:
                c["kicks"] += 1
            if beat % 2 == 1 and self.rng.random() < e:
                c["snares"] += 1
            self.last_beat = beat
        eighth = int(pos * 2)
        if eighth != self.last_eighth:
            if self.rng.random() < e * 0.9:
                c["hats"] += 1
            self.last_eighth = eighth
        env = (1 - phase) ** 2
        return dict(
            level_db=-30.0, vol=e, smooth=e * (0.85 + 0.15 * np.sin(now * 0.7)),
            bass=e * (0.4 + 0.6 * env), mid=e * 0.5, high=e * 0.5, centroid=0.45,
            bands=np.full(16, e * 0.5), bpm=int(self.bpm), beat_phase=phase,
            calm=e < 0.25, **c,
        )


class Mode:
    id = "base"
    name = "Base"
    description = ""

    def __init__(self, ctx):
        self.ctx = ctx

    def start(self, now):
        pass

    def stop(self):
        pass

    def render(self, dt, now):
        """List of (n, 3) float arrays, one per strip - or None to hand back to WLED."""
        raise NotImplementedError

    def status(self):
        """For the UI: {"title", "subtitle", "colors": [hex], "image": url|None,
        "facts": [{"label", "value"}]} - any key may be missing."""
        return {}


class SceneMode(Mode):
    """A mode that shows one scene at a time, driven by SyntheticAudio (or the mic),
    and refreshes its look from some data source every `refresh` seconds.

    Subclasses implement fetch() -> (look, drive, status):
        look   - from make_look() (or songinfo.build_look)
        drive  - {"bpm": .., "energy": ..} for the synthetic beat
        status - dict for the UI, see Mode.status()
    fetch() runs on a background thread; raise to keep the previous look.
    """

    refresh = 600
    crossfade = 2.0
    use_mic = False                 # True: drive the scene with the room mic instead

    def __init__(self, ctx):
        super().__init__(ctx)
        self.show = self.prev = None
        self.prev_at = 0.0
        self.driver = SyntheticAudio()
        self.info = {"title": self.name, "subtitle": "Loading..."}
        self._pending = None
        self._stop = threading.Event()

    def fetch(self):
        raise NotImplementedError

    def _loop(self, stop):
        while not stop.is_set():
            try:
                self._pending = self.fetch()
            except Exception as e:      # keep showing the previous look
                self.ctx.log(f"! {self.name}: {e}")
            stop.wait(self.refresh)

    def refresh_now(self):
        threading.Thread(target=lambda: setattr(self, "_pending", self.fetch()), daemon=True).start()

    def start(self, now):
        self._stop = threading.Event()
        threading.Thread(target=self._loop, args=(self._stop,), daemon=True).start()

    def stop(self):
        self._stop.set()

    def render(self, dt, now):
        if self._pending is not None:
            look, drive, info = self._pending
            self._pending = None
            self.prev, self.prev_at = self.show, now
            self.show = Show(look, self.ctx.sizes, now, pool=True)
            self.driver.set(**drive)
            self.info = info
        if self.show is None:
            return [np.zeros((n, 3)) for n in self.ctx.sizes]
        f = self.ctx.analyzer.f if self.use_mic and self.ctx.analyzer else self.driver.update(now)
        frames = self.show.render(dt, f, now)
        if self.prev is not None:
            k = 1 - (now - self.prev_at) / self.crossfade
            if k > 0:
                frames = [a * (1 - k) + b * k for a, b in zip(frames, self.prev.render(dt, f, now))]
            else:
                self.prev = None
        return frames

    def status(self):
        return self.info
