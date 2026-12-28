"""Filming a show (docs/timeline.md "Film"): the frames of a whole show for a film of the simulator, one after another on
a made-up clock. The browser draws and encodes them (web/film.js); nothing here reaches the lights or the engine's state.

A Film plays the show once with a timeline.Player of its own, from the start, `hold` seconds at each hold, with the
project's Calm and strobe limit. A page asks for it in pieces, in order (server.py: POST .../shows/film). One film at a
time: it shares the previews' lock and leaves the processor to the lights between frames."""

import math
import threading
import time

import numpy as np

import graph
import scenes
import sim
import strobe
import timeline
import tracks

FPS = (24, 25, 30, 50, 60)
MAX_LENGTH = 20 * 60               # s of film
MAX_HOLD = 60.0                    # s at each hold
SHARE = 0.4                        # of the time, at most, while the engine renders the lights
PIECE = 0.35                       # s of work in one answer
MAX_FRAMES = 120                   # frames in one answer
IDLE = 60.0                        # s without a question: the film is given up
EARLY = 1e-6                       # s: a frame at a cue's exact time is after it, whatever the sums of 1/fps come to


class FilmError(timeline.ShowError):
    """A film can't be made so (a readable message)."""


class _Renderer(timeline.Renderer):
    build_budget = math.inf        # a film waits for an effect to be built: no clip begins dark

    def _build(self, *args):
        t0 = time.perf_counter()
        try:
            return super()._build(*args)
        finally:
            if time.monotonic() - timeline.LIVE_FRAME["end"] < 1:            # (the lights' own frames come in between)
                time.sleep(min(time.perf_counter() - t0, 0.05))


def _hex(fr):
    """A strip's colours as the pages take them; a fixture of one LED is one colour, not 120."""
    if len(fr) == 1:
        rgb = np.nan_to_num(np.asarray(fr, float))
        rgb = rgb / np.maximum(rgb.max(1, keepdims=True), 1.0)
        return (np.clip(rgb, 0, 1) * 255).astype(np.uint8).tobytes().hex()
    return sim._sample(fr)


def holds(show):
    """How many times it waits for GO, as on the lights: never when it follows timecode, once for cues at the same time, and at
    the very start only if the last cue there is a hold (Player._land)."""
    if show.get("timecode"):
        return 0
    first = [q["hold"] for q in show["cues"] if q["at"] == 0]
    return len({q["at"] for q in show["cues"] if q["hold"] and q["at"] > 0}) + bool(first and first[-1])


def seconds(show, hold):
    return show["length"] + hold * holds(show)


class Film:
    """show: clean. rig: programmer.Room of the project, or None: no moving heads. calm: the project's. limit: its strobe_limit."""
    fixtures = None                                   # (which strips are fixtures': a preview doesn't tell, a recording does)

    def __init__(self, fid, pid, positions, groups, show, eff, fps, hold, calm, limit, rig=None):
        self.id, self.pid, self.fps, self.hold = fid, pid, fps, hold if holds(show) else 0.0
        self.show = {k: v for k, v in show.items() if k != "timecode"} | {"loop": False}
        self.seconds = seconds(show, hold)
        self.frames = max(1, round(show["length"] * fps) + round(holds(show) * hold * fps))
        rkey, self.pos, self.groups, self.sizes = timeline._preview_room(pid, positions, groups)
        self.room = timeline.Room(self.sizes, self.groups, key=rkey)
        self.eff, self.calm, self.limit, self.rig = eff, bool(calm), limit, rig
        self.player = timeline.Player()
        self.player.lockout, self.player.renderer = 0.0, _Renderer("film")
        self.player.play(self.show)
        self.player.last_mono = 0.0
        self.strobe = strobe.Limiter() if limit["on"] else None
        self.epoch = time.time()                      # what the effects take for the time at the first frame
        self.n, self.was, self.done = 0, -1.0, False
        self.until, self.over, self.waits, self.waited = None, 0.0, 0, 0       # (_stopped)
        self.last = None                              # (from, answer): asked again after a lost connection
        self.used = time.monotonic()
        self.lock = threading.Lock()
        self.t = 0.0
        self.aimer = self.crew = None
        heads = rig.for_effects() if rig is not None else None
        if heads is not None and heads[0]:
            self.aimer = graph.Aimer()
            self.aimer.heads, self.aimer.clock = heads, lambda: self.t

    def _heads(self):
        aims = self.aimer.end()
        if self.crew is None:
            if aims is None:
                return None
            from programmer import MOVES, Target
            rows = []
            for m in self.aimer.heads[0]:
                h = self.rig.head(m)
                at = tuple(Target._deg(h, a, h["base"]) or 0.0 for a in MOVES)
                rows.append({"mac": m, "head": h, "aim": None, "i": 0, "n": 1, "from": at, "at": at, "home": at, "fade": 1e-3})
            self.crew = tracks.Crew(rows, self.rig.floor, calm=lambda: self.player.calm, now=self.t)
        c = self.crew
        c.effect = lambda: aims
        pos = c.step(self.t)
        return {m: [round(float(pos[k, a]), 2) if c.has[k, a] else None for a in (0, 1)] + [c.rows[k]["head"]["fx"].get("beam")]
                for m, k in c.macs.items()}

    def _stopped(self, n, over):
        """The playhead stands at a hold, and goes on in frame n plus the hold's. over: what the frame it stopped in had left, s,
        given back then: the film has exactly the holds' frames more than the show without them."""
        self.waits += 1
        frames = round(self.waits * self.hold * self.fps) - self.waited         # (rounded once for all of them)
        self.waited += frames
        self.until, self.over = n + frames, over

    def _draw(self):
        """The next frame's (colours per strip, where the heads point or None), or None after the last."""
        p, self.t = self.player, self.n / self.fps + EARLY
        if p.holding:
            if self.until is None:                    # (a hold at the very beginning)
                self._stopped(self.n, 0.0)
                self.over = -1 / self.fps if self.until > self.n else 0.0
            if self.n >= self.until:
                self.until = None
                p.go()
                with p.lock:
                    p.t += EARLY                      # (it stood exactly on the cue)
                    p.last_mono -= self.over
        then = p.t + self.t - p.last_mono
        if self.aimer is not None:
            self.aimer.begin()
        try:
            with scenes.using_room(self.pos, self.groups, self.fixtures):
                frames = p.frame(self.epoch + self.t, self.room, self.eff, self.calm, dt=1 / self.fps, mono=self.t)
        finally:
            heads = self._heads() if self.aimer is not None else None
        if p.ended or self.n >= self.frames:
            return None
        if p.holding and self.until is None:
            self._stopped(self.n + 1, then - p.t)
        if self.strobe is not None:
            frames = self.strobe.apply(frames, 1.0, self.t, self.limit["per_second"])
        self.n += 1
        return frames, heads

    def _frame(self):
        """The next frame {"tubes", "t": the playhead, "heads"?, "jets"?}, or None after the last."""
        got = self._draw()
        if got is None:
            return None
        (frames, heads), p = got, self.player
        out = {"tubes": [_hex(fr) for fr in frames], "t": round(p.t, 4)}
        if heads is not None:
            out["heads"] = heads
        jets = max((q["jets"] for q in self.show["cues"] if q.get("jets") and self.was < q["at"] <= p.t), default=0)
        if jets:
            out["jets"] = jets
        self.was = p.t
        return out

    def piece(self, at):
        """The frames from number `at` on: {"from", "frames": [...], "done"}. at: the next one, or where the last answer began."""
        with self.lock:
            self.used = time.monotonic()
            if self.last is not None and at == self.last["from"]:
                return self.last
            if at != self.n:
                raise FilmError("A film's frames are asked for in order.")
            out, end = [], time.monotonic() + PIECE
            while not self.done and len(out) < MAX_FRAMES and (not out or time.monotonic() < end):
                with timeline._PREVIEW_LOCK:
                    timeline._wait_for_gap(time.monotonic() + 0.05)
                    t0 = time.perf_counter()
                    fr = self._frame()
                    cost = time.perf_counter() - t0
                if fr is None:
                    self.done = True
                    break
                out.append(fr)
                if time.monotonic() - timeline.LIVE_FRAME["end"] < 1:       # (the engine renders: it goes first)
                    time.sleep(min(cost * (1 / SHARE - 1), 0.25))
            self.used = time.monotonic()
            self.last = {"from": at, "frames": out, "done": self.done, "error": self.player.renderer.error}
            return self.last


_ONE = {"film": None, "n": 0}
_LOCK = threading.Lock()


def start(make):
    """make(id) -> Film. FilmError while another is being made."""
    with _LOCK:
        f = _ONE["film"]
        if f is not None and not f.done and time.monotonic() - f.used < IDLE:
            raise FilmError("Another film is being made on this server. Wait for it, or cancel it there.")
        _ONE["n"] += 1
        f = _ONE["film"] = make(f"film-{_ONE['n']}-{time.time_ns() % 1_000_000}")
        return f


def get(pid, fid):
    f = _ONE["film"]
    return f if f is not None and f.id == fid and f.pid == pid else None


def stop(f):
    with _LOCK:
        if _ONE["film"] is f:
            _ONE["film"] = None
