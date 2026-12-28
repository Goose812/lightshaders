"""The core modes: music sync, manual (the customise menu), off, and hand back to WLED."""

import hashlib
import json
import threading
import time

import numpy as np

from mcp_limit import Limiter
from modes_base import Mode, SyntheticAudio, make_look, palette_from_hex, rgb_to_hex
from scenes import SCENE_INFO, SCENES, Show, calm_look, only_colors, smoothstep
from songinfo import build_look, describe, history_entry, now_playing

POLL_SECONDS = 5
# The ceiling follows the song (colours, scene, Deezer's tempo) on a steady synthetic beat instead of
# the mic: through the cube's mic it was too inconsistent and kept fading the ceiling dark (2026-12-02).
LISTEN = False
WAIT_AFTER = 20          # seconds of quiet before music mode settles into a waiting glow
CROSSFADE = 1.0
WARM = 12.0              # seconds a recoloured scene has already run when it fades in (many start out dark)


DATA_SOURCES = ("weather", "aurora", "price", "daylight")


def fx_colors(ctx, source, fixed):
    """The colours an FX uses right now: album cover, a data mode's live colours, or its own."""
    if source == "album":
        return ctx.extra["album_colors"]() or fixed
    if source in DATA_SOURCES:
        return ctx.extra["data_colors"](source) or fixed
    return fixed


def song_tempo(bpm):
    """Deezer's BPM folded into 70-180 (it often lists double time); 100 when unknown."""
    bpm = float(bpm or 0) or 100.0
    while bpm > 180:
        bpm /= 2
    while bpm < 70:
        bpm *= 2
    return bpm


class MusicMode(Mode):
    id = "music"
    name = "Music sync"
    description = "Follows what's playing: album colours, a scene for the genre, and a beat at the song's tempo."

    def __init__(self, ctx):
        super().__init__(ctx)
        self.look = self.show = self.prev = self.waiting = None
        self.prev_at = 0.0
        self.pending = None
        self.current_id = None
        self.idle = False
        self._stop = threading.Event()
        self._song_lock = threading.Lock()
        self.history = ctx.extra.get("history_file")
        self.driver = SyntheticAudio(seed=5)
        self.fx = None                                  # the pool FX this song got
        self.recolour = False                           # "My own colours" changed: same scene, new colours
        self.blend = False                              # the crossfade running now is a recolour
        self.fresh = False                              # build the show anew, with nothing to fade from
        self.warming = None                             # a recoloured show being prepared (_warm)
        self.old_waiting = None                         # (the waiting glow before a recolour, its colours, when)

    def _watch(self, stop):
        while not stop.is_set():
            try:
                self._check_song()
            except Exception as e:                   # never let the watcher die
                self.ctx.log(f"! now-playing check failed: {e!r}")
            stop.wait(POLL_SECONDS)

    def _check_song(self):
        with self._song_lock:                        # the mode's watcher and the engine's (other modes) never overlap
            self._check_song_locked()

    def _check_song_locked(self):
        track = now_playing()
        if track and track["id"] != self.current_id:
            self.current_id = track["id"]
            try:
                look = build_look(track)
                self.pending = look
                self.ctx.log(describe(look))
                if self.history:
                    with open(self.history, "a", encoding="utf-8") as fh:
                        fh.write(json.dumps(history_entry(look)) + "\n")
            except Exception as e:
                self.ctx.log(f"! could not build a look for {track['title']}: {e}")

    def start(self, now):
        self._stop = threading.Event()
        # Keep the current song's look: switching back is instant, and the watcher's first
        # check (right away) still picks up a song that changed while another mode was on.
        if self.show is not None:
            self.show.reveal(now)
            own = self.own_colors()
            if self.show.look.get("only") != (tuple(own) if own else None):
                self.fresh = True                    # "My own colours" changed meanwhile: never show the old ones
        threading.Thread(target=self._watch, args=(self._stop,), daemon=True).start()

    def stop(self):
        self._stop.set()

    def calm(self):
        get = self.ctx.extra.get("calm")
        return bool(get and get())

    def own_colors(self):
        """The colours chosen for Music sync ("My own colours"), or None: each song's own."""
        get = self.ctx.extra.get("music_colors")
        return (get() if get else None) or None

    def set_colors(self):
        """"My own colours" changed: the same scene in the new colours, faded over."""
        self.recolour = True

    @staticmethod
    def _spawn(fn):
        threading.Thread(target=fn, daemon=True, name="recolour").start()

    def _warm(self, job, now):
        """The current scene in the new colours, run WARM seconds ahead off the render thread."""
        try:
            job["show"] = show = Show(job["shown"], self.ctx.sizes, now, pool=True)
            show.reveal_at = now - 60                # no white sparkle-in
            if job["shown"]["scene"] != "graph":     # (a graph takes over the running one's clock and memory itself)
                drive = SyntheticAudio(self.driver.bpm, self.driver.energy, seed=5)
                for i in range(int(WARM * 10)):
                    t = now - WARM + i / 10
                    show.render(0.1, drive.update(t), t)
                    time.sleep(0.0005)               # (the render thread goes first)
                show.seen = None
        except Exception as e:
            self.ctx.log(f"! Music sync's new colours: {e!r}")
        job["done"] = True

    def _recolour(self, now):
        """Start on new colours, or fade them in once they're ready."""
        if self.prev is not None or (self.show is None and self.old_waiting):
            return                                   # a fade that's running finishes first: no jump
        job = self.warming
        if job and job.get("done"):
            self.warming = None
            if job.get("show") is not None:
                self.prev, self.prev_at, self.blend, self.show = self.show, now, True, job["show"]
        elif self.recolour and not job:
            self.recolour = False
            if self.show is None:
                if self.waiting is not None:
                    self.old_waiting, self.waiting = (self.waiting, self.waiting_own, now), None
                return
            shown = self.shown()
            self.warming = job = {"shown": shown}
            self.waiting = Show(make_look(shown["palette"], "glow", seed=self.look["seed"]), self.ctx.sizes, now, pool=True)
            if shown["scene"] == "graph":
                self._warm(job, now)
            else:
                self._spawn(lambda: self._warm(job, now))

    def _wait_glow(self, dt, now):
        """Nothing has played yet: a warm glow, or the chosen colours."""
        if self.waiting is None:
            self.waiting_own = self.own_colors()
            self.waiting = Show(make_look(self.waiting_own or ["#ff9a3c", "#ff5e62", "#ffc371"], "glow", seed=7),
                                self.ctx.sizes, now, pool=True)
            self.waiting.reveal_at = now - 60 if self.old_waiting else now
        f = SyntheticAudio(60, 0.2).update(now)

        def glow(show, own):
            frames = [fr * 0.35 for fr in show.render(dt, f, now)]
            return only_colors(frames, palette_from_hex(own).colors) if own else frames

        frames = glow(self.waiting, self.waiting_own)
        if self.old_waiting:
            old, own, at = self.old_waiting
            k = 1 - (now - at) / CROSSFADE
            if k > 0:
                return [x * (1 - k) + y * k for x, y in zip(frames, glow(old, own))]
            self.old_waiting = None
        return frames

    def shown(self):
        """The current song's look as shown: the pool FX's animation (and colours, unless it takes
        the album's), then calm mode swaps the flashy parts out. "My own colours" replaces every colour."""
        lk = self.look
        fx = self.fx
        if fx:
            lk = dict(lk, scene=fx["scene"] or lk["scene"], fx=fx["name"])
            if fx["scene"] == "graph":
                lk["graph"] = fx.get("graph")
            if fx["source"] != "album":
                cols = fx_colors(self.ctx, fx["source"], fx["colors"])
                if cols:
                    lk["palette"] = palette_from_hex(cols)
        own = self.own_colors()
        if own:
            lk = dict(lk, palette=palette_from_hex(own), only=tuple(own), vintage=False)
        return calm_look(lk) if self.calm() else lk

    def _draw(self, dt, f, now):
        """The show, crossfaded with the one before it, held to the chosen colours ("My own colours")."""
        def held(frames, show):
            return only_colors(frames, show.look["palette"].colors) if show.look.get("only") else frames

        frames = self.show.render(dt, f, now)
        k = 1 - (now - self.prev_at) / CROSSFADE if self.prev is not None else 0
        if k <= 0:
            self.prev = None
            return held(frames, self.show)
        old, a = self.prev.render(dt, f, now), (1 - k if self.blend else 1)
        if self.prev.look.get("only") == self.show.look.get("only"):      # hold the sum: red over green isn't yellow
            return held([x * a + y * k for x, y in zip(frames, old)], self.show)
        return [x * a + y * k for x, y in zip(held(frames, self.show), held(old, self.prev))]

    def restyle(self):
        """Calm mode toggled / the pool changed: rebuild the current song's show (crossfades like a new song)."""
        if self.look is not None and self.pending is None:
            self.pending = self.look

    def render(self, dt, now):
        a = self.ctx.analyzer
        if self.fresh:
            self.fresh = self.blend = False
            self.show = self.prev = None
            self.pending = self.pending or self.look
        if self.pending is not None and not (self.blend and self.prev is not None):   # (a recolour fades out first)
            self.look, self.pending = self.pending, None
            pool = self.ctx.extra.get("fx")
            self.fx = pool.pick(self.look, calm=self.calm()) if pool else None
            self.prev, self.prev_at = self.show, now
            self.blend = self.recolour = False
            self.warming = None
            self.show = Show(self.shown(), self.ctx.sizes, now, pool=True)
            self.waiting = Show(make_look(self.own_colors() or self.look["palette"], "glow", seed=self.look["seed"]),
                                self.ctx.sizes, now, pool=True)
            a.seed_tempo(self.look["bpm"])
            sp, en = (self.fx["speed"], self.fx["energy"]) if self.fx else (50, 50)
            self.driver.set(bpm=song_tempo(self.look["bpm"]) * (0.6 + 0.8 * sp / 100), energy=en / 100)
        self._recolour(now)
        if self.show is None:
            return self._wait_glow(dt, now)

        beat = getattr(a, "tapped", None)                # (tap tempo: the song's own is known, but not where its beats are)
        if not LISTEN or beat is not None:
            f = self.heard = self.driver.update(now) if beat is None else self.driver.follow(beat)     # (heard: what drives the effect, for OSC's beats)
            return [fr * self.show.outro(now) for fr in self._draw(dt, f, now)]

        quiet_for = now - a.loud_at
        if quiet_for > WAIT_AFTER:                   # nothing playing: a dim glow in the last colours
            self.idle = True
            calm = SyntheticAudio(60, 0.2).update(now)
            return [fr * 0.35 for fr in self.waiting.render(dt, calm, now)]
        if self.idle:
            self.idle = False
            self.show.reveal(now)

        frames = self._draw(dt, a.f, now)
        master = (1 - 0.85 * smoothstep((quiet_for - 1) / 3)) * self.show.outro(now)
        return [fr * master for fr in frames]

    def status(self):
        lk, own = self.look, self.own_colors()
        if not lk:
            return {"title": "Music sync", "subtitle": "Nothing playing right now - waiting for a song",
                    **({"colors": list(own)} if own else {})}
        f = self.ctx.analyzer.f
        shown = self.shown()
        scene = SCENE_INFO.get(shown["scene"], (shown["scene"].title(),))[0]
        bits = [b for b in (lk["genre"], str(lk["year"]) if lk["year"] else None, scene) if b]
        beat = getattr(self.ctx.analyzer, "tapped", None)
        bpm = round(beat.bpm) if beat is not None else int(self.driver.bpm) if not LISTEN else (f["bpm"] or lk["bpm"] or "listening...")
        facts = [{"label": "BPM", "value": str(bpm)},
                 {"label": "Scene", "value": scene}]
        if shown["motifs"]:
            facts.append({"label": "From the title", "value": ", ".join(shown["motifs"])})
        if self.fx and not self.fx["builtin"]:
            facts.append({"label": "Effect", "value": self.fx["name"]})
        if self.calm():
            facts.append({"label": "Calm mode", "value": "on - no strobes or flashes"})
        if lk["vintage"] and not own:
            facts.append({"label": "Vintage", "value": f"{lk['year']} - warm film look"})
        if self.idle:
            facts.append({"label": "Room", "value": "quiet - waiting for music"})
        return {"title": f"{lk['artist']} - {lk['title']}", "subtitle": " · ".join(bits),
                "colors": list(own) if own else [rgb_to_hex(c) for c in lk["palette"].colors], "image": lk.get("image"),
                "facts": facts}


DEFAULT_MANUAL = {"scene": "glow", "colors": ["#ff8a3d", "#ff5e62", "#ffc371"],
                  "speed": 25, "energy": 40, "audio": False, "motifs": [], "graph": None}


def speed_to_bpm(speed):
    return 40 + float(np.clip(speed, 0, 100)) * 1.4          # 0 -> 40 BPM, 100 -> 180 BPM


class ManualMode(Mode):
    id = "manual"
    name = "Customise"
    description = "Pick a scene, colours, speed and energy yourself."

    def __init__(self, ctx):
        super().__init__(ctx)
        self.settings = dict(DEFAULT_MANUAL)
        self.driver = SyntheticAudio()
        self.show = self.prev = None
        self.prev_at = 0.0
        self.dirty = True

    def update(self, **kw):
        """Apply settings; scene/colour changes rebuild the show, speed/energy just retune it."""
        s = self.settings
        if "scene" in kw and kw["scene"] in SCENES and kw["scene"] != s["scene"]:
            s["scene"] = kw["scene"]
            self.dirty = True
        if "colors" in kw and kw["colors"] and list(kw["colors"]) != s["colors"]:
            s["colors"] = [c for c in kw["colors"] if isinstance(c, str) and len(c.lstrip("#")) == 6][:5] \
                or s["colors"]
            self.dirty = True
        if "motifs" in kw and list(kw["motifs"] or []) != s["motifs"]:
            s["motifs"] = list(kw["motifs"] or [])
            self.dirty = True
        for key in ("speed", "energy"):
            if key in kw and kw[key] is not None:
                s[key] = int(np.clip(kw[key], 0, 100))
        if "audio" in kw:
            s["audio"] = bool(kw["audio"])
        if "graph" in kw and kw["graph"] != s.get("graph"):   # a node graph (scene "graph"), checked by the engine
            s["graph"] = kw["graph"]
            if s["scene"] == "graph":
                self.dirty = True
        for key in ("source", "name", "fx"):              # which FX this is (the library's play / the maker)
            if key in kw:
                s[key] = kw[key]
                self.dirty = True
        if (kw.get("limited") is True) != ("limited" in s):   # a Claude started it (mcp_limit.py): until anyone else chooses
            self.dirty = True
            s.pop("limited", None)
            if kw.get("limited") is True:
                s["limited"] = True
        self.driver.set(bpm=speed_to_bpm(s["speed"]), energy=s["energy"] / 100)

    def _colors(self):
        return fx_colors(self.ctx, self.settings.get("source") or "fixed", self.settings["colors"])

    def render(self, dt, now):
        s = self.settings
        calm = bool(self.ctx.extra.get("calm") and self.ctx.extra["calm"]())
        if now - getattr(self, "_checked", 0) > 2:          # album/data colours or calm changed: rebuild
            self._checked = now
            want = (tuple(self._colors()), calm)
            if want != getattr(self, "_built", None):
                self.dirty = True
        if self.dirty:
            self.dirty = False
            cols = self._colors()
            self._built = (tuple(cols), calm)
            seed = int(hashlib.md5(json.dumps([s["scene"], cols]).encode()).hexdigest()[:8], 16)
            look = make_look(cols, s["scene"], motifs=s["motifs"], seed=seed)
            if s["scene"] == "graph":
                look["graph"] = s.get("graph")
            show = Show(calm_look(look) if calm else look, self.ctx.sizes, now, pool=True)
            if self.show is not None:
                show.reveal_at = now - 60                  # tweaks crossfade instead of re-sparkling
            show.limit = Limiter(getattr(self.show, "limit", None)) if s.get("limited") else None
            self.prev, self.prev_at, self.show = self.show, now, show
        a = self.ctx.analyzer
        if a and (s["audio"] or s["scene"] == "graph" and getattr(a, "is_music", False)):
            f = dict(self.ctx.analyzer.f)
            if f["bpm"] is None:                             # until the mic finds a tempo, keep the chosen one
                f["bpm"] = int(speed_to_bpm(s["speed"]))
        elif s["scene"] == "graph" and getattr(a, "tapped", None) is not None:
            f = self.driver.follow(a.tapped)                 # (tap tempo: a node graph's music is the tapped beat)
        else:
            f = self.driver.update(now)
        self.heard = f                                       # (for OSC's beats)
        frames = self._frames(self.show, dt, f, now, calm)
        if self.prev is not None:
            k = 1 - (now - self.prev_at) / 0.3
            if k > 0:
                frames = [x * (1 - k) + y * k for x, y in zip(frames, self._frames(self.prev, dt, f, now, calm))]
            else:
                self.prev = None
        return frames

    @staticmethod
    def _frames(show, dt, f, now, calm=True):
        frames = show.render(dt, f, now)
        limit = getattr(show, "limit", None)
        if limit is not None and not calm:            # Calm off: the limit on a Claude's effect is off too; it starts
            limit.out = None                          # again from what is lit if Calm comes back on
            return frames
        return frames if limit is None else limit(frames, dt)

    def status(self):
        s = self.settings
        name, desc, _ = SCENE_INFO.get(s["scene"], (s["scene"].title(), "", []))
        if s["scene"] == "graph":
            name, desc = "Node graph", "Built in the node editor"
        title = s.get("name") or name
        facts = []
        err = self.graph_error()
        if err:
            facts.append({"label": "Graph error", "value": err})
        return {"title": title, "subtitle": desc if title == name else f"{name} · {desc}", "colors": list(self._colors()),
                "facts": facts + [{"label": "Speed", "value": str(s["speed"])},
                          {"label": "Energy", "value": str(s["energy"])},
                          {"label": "Reacts to sound", "value": "yes" if s["audio"] else "no"}]}


def _graph_error(show):
    for scene, _o, _t in (show.parts if show is not None else []):
        if getattr(scene, "error", None):
            return str(scene.error)[:160]
    return None


ManualMode.graph_error = lambda self: _graph_error(self.show) if self.settings["scene"] == "graph" else None


class OffMode(Mode):
    id = "off"
    name = "Off"
    description = "Lights off."

    def render(self, dt, now):
        return [np.zeros((n, 3)) for n in self.ctx.sizes]

    def status(self):
        return {"title": "Lights off"}


class WledMode(Mode):
    id = "wled"
    name = "WLED's own"
    description = "Hand the strips back to WLED's own look and presets (the WLED app)."

    def render(self, dt, now):
        return None

    def status(self):
        return {"title": "WLED is in control", "subtitle": "Use the WLED app, or pick a mode here to take over again."}


CORE_MODES = [MusicMode, ManualMode, OffMode, WledMode]

BUILTIN_PRESETS = [
    {"id": "cozy", "name": "Cozy evening", "emoji": "🕯️",
     "settings": {"scene": "glow", "colors": ["#ff8a3d", "#ff5e62", "#ffc371"], "speed": 20, "energy": 35, "audio": False}},
    {"id": "candle", "name": "Candlelight", "emoji": "🔥",
     "settings": {"scene": "embers", "colors": ["#ff6a00", "#ffb347"], "speed": 30, "energy": 40, "audio": False}},
    {"id": "starry", "name": "Starry night", "emoji": "✨",
     "settings": {"scene": "aurora", "colors": ["#1a2a6c", "#3a7bd5", "#9d50bb"], "speed": 15, "energy": 30,
                  "audio": False, "motifs": ["stars"]}},
    {"id": "focus", "name": "Focus", "emoji": "🎯",
     "settings": {"scene": "glow", "colors": ["#fff4e0", "#ffe2b8"], "speed": 5, "energy": 20, "audio": False}},
    {"id": "forest", "name": "Forest", "emoji": "🌲",
     "settings": {"scene": "fireflies", "colors": ["#a8e063", "#56ab2f", "#f9d423"], "speed": 25, "energy": 45, "audio": False}},
    {"id": "ocean", "name": "Ocean", "emoji": "🌊",
     "settings": {"scene": "rain", "colors": ["#00c6ff", "#0072ff", "#00ffa3"], "speed": 35, "energy": 45, "audio": False}},
    {"id": "disco", "name": "Disco", "emoji": "🪩",
     "settings": {"scene": "bloom", "colors": ["#ff3cac", "#784ba0", "#2b86c5", "#ffd200"], "speed": 60, "energy": 75, "audio": True}},
    {"id": "party", "name": "Party", "emoji": "🎉",
     "settings": {"scene": "comets", "colors": ["#ff00a8", "#00e5ff", "#ffe600"], "speed": 75, "energy": 90, "audio": True}},
]
