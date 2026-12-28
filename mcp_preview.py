"""What an effect looks like, for a Claude that can't see the ceiling (mcp_server.py): the effect runs on copies of
its scenes, faster than real time, and becomes one PNG and a few measured numbers. Nothing here touches the engine:
the beat, the microphone and the people are simulated inside each scene's own context (_Sim), the controls stand at
their start values, and live video (NDI) is black.

The flicker measure (measure) looks at every simulated LED's red, green and blue, 0..1 as the eye sees them (before
the LEDs' gamma), 40 times a second with Calm off:
- a flash: at least FLASH_AREA of the LEDs get brighter by FLASH_STEP or more within the same 0.1 s. One is enough.
- flicker: at least FLICKER_MAX of the LEDs go up and down by FLICKER_STEP or more 3 times within one second (3 a
  second is also the limit in WCAG 2.3.1).
- blink: the share of the LEDs whose brightness changes by more than 30 % within 0.1 s, averaged over the time. The
  office's own measure: the target is under 1 %, and BLINK_MAX is the limit.
A light that moves across the room lights few LEDs at a time, and a slow swell changes less than that in 0.1 s, so
neither counts.

Two ways to look: preview() for the Claude (the seconds its picture covers, at least 8) and check() before an effect may be
played (CHECK seconds and the later windows, on fewer LEDs). check() is all or nothing: what may be played doesn't depend
on how busy the PC is. What both can't see, mcp_limit.py stops on the ceiling."""

import copy
import io
import math
import threading
import time

import numpy as np
from PIL import Image, ImageDraw, ImageFont

import graph
import scenes
import timeline
from modes_base import make_look

FPS = 40
SAMPLES, THIN = 120, 40                          # LEDs per strip (a graph), at most: a picture, and a long measurement
MAX_STRIPS = 40                                  # simulated strips, spread over the project
CHECK = 60.0                                     # seconds of the effect that are measured before it may be played
LATER = ((151.0, 2.0), (601.0, 2.0))             # ...then the effect's clock jumps here, for so many seconds
WINDOWS = ((37.0, 2.0), (151.0, 2.0))            # the same for a short preview
SIM_SECONDS, LONG_SECONDS = 3.4, 20.0            # wall time for one preview's simulation; a picture over 8 s
CHECK_SECONDS, ANSWER = 35.0, 50.0               # wall time for a check; with the wait for its turn (clients wait about 60 s)
MIN_MEASURED = 2.0                               # simulated seconds a preview needs
FLASH_STEP, FLASH_AREA = 0.3, 0.15
FLICKER_STEP, FLICKER_MAX = 0.08, 0.10
BLINK_MAX = 0.02
SLOTS = threading.BoundedSemaphore(2)            # previews and checks at a time
CHECKS = threading.BoundedSemaphore(1)           # checks: two side by side take longer than one after the other
MAX_WAITING, WAIT = 4, 12.0                      # ...and how many wait for one of those, for how many seconds
_WAITING = [0]
_WAIT_LOCK = threading.Lock()


ASKED = threading.local()                        # .gone: the Event that says that nobody waits for this thread's answer


class PreviewError(ValueError):
    """The effect can't be shown (a readable message)."""


class Cancelled(PreviewError):
    pass


def still_asked():
    """Raises when the Claude has cancelled, or its connection is gone."""
    gone = getattr(ASKED, "gone", None)
    if gone is not None and gone.is_set():
        raise Cancelled("Cancelled: nothing was changed.")


class _Sim(graph.Ctx):
    """A strip's context whose people and microphone come from the simulation, never from the live ones."""

    sim_people, sim_mic = {}, {}

    def frame(self, dt, f, ev, prog, time, beats, gdt=None):
        self.dt, self.f, self.ev, self.prog = dt, f, ev, prog
        self.gdt = dt if gdt is None else gdt
        self.time, self.beats = time, beats
        self.bpm = float(f.get("bpm") or 110)
        self.phase = float(f.get("beat_phase", 0.0) or 0.0)
        self.count = float(f.get("beats", 0) or 0)
        self.mic.update(self.sim_mic, self.calm)
        self.people = self.sim_people
        snap = self.fixed_controls or {}
        self.controls, self.midi = snap.get("controls") or {}, snap.get("midi") or {}


def _beat(t, bpm, energy):
    """The sound at t seconds: a kick on every beat, a snare on 2 and 4, hats on the eighths, a drop every 16 beats.
    bpm 0: silence."""
    if not bpm:
        return dict(level_db=-80.0, vol=0.0, smooth=0.0, bass=0.0, mid=0.0, high=0.0, centroid=0.0, bands=np.zeros(16),
                    bpm=110, beat_phase=0.0, beats=0, kicks=0, snares=0, hats=0, drops=0, calm=False)
    f = graph._features(t, bpm, energy)
    f["snares"], f["drops"] = (f["beats"] + 1) // 2, f["beats"] // 16
    k = (1 - f["beat_phase"]) ** 2
    f["bands"] = energy * np.concatenate([np.full(4, 0.3 + 0.7 * k), np.full(12, 0.5)])
    return f


def _people(t, n, lo, hi):
    """n people walking slowly (about 0.5 m/s) in circles of their own, arriving one second in: {slot: (x, y, present, speed)}"""
    out = {}
    for i in range(n):
        c = (lo + hi) / 2 + (hi - lo) * np.array([(0.0, 0.0), (0.2, 0.15), (-0.2, 0.15), (0.0, -0.25)][i % 4])
        r = max(0.2, 0.25 * float(min(hi - lo)))
        a = 0.5 * t / r + i * 1.9
        out[i] = (float(c[0] + r * math.cos(a)), float(c[1] + r * math.sin(a)), float(np.clip(t - 1, 0, 1)), 0.5)
    return out


def uses(g, *types):
    return any(isinstance(n, dict) and n.get("type") in types for n in (g or {}).get("nodes") or [])


def listens(g):
    """A sound node of the graph hears the room's microphone."""
    return any(isinstance(n, dict) and (n.get("params") or {}).get("listen") == "mic" for n in (g or {}).get("nodes") or [])


class _Run:
    """One effect on the room's strips, stepped by hand."""

    def __init__(self, fx, colors, positions, groups, controls, calm, bpm, people, samples=SAMPLES):
        self.bpm, self.n_people, self.energy = bpm, people, float(fx.get("energy", 50)) / 100
        if fx.get("audio") or listens(fx.get("graph")):    # the room's microphone: loud music
            self.energy = max(self.energy, 0.9)
        keep = np.unique(np.linspace(0, len(positions) - 1, min(len(positions), MAX_STRIPS)).round().astype(int))
        self.strips = [int(k) for k in keep]
        allp = np.concatenate(positions)
        lo, hi = allp.min(0), allp.max(0)
        self.lo, self.hi = lo[:2], hi[:2]
        look = make_look(colors, fx["scene"], seed=7)
        look["calm"] = bool(calm)
        self.show = self.parts = None
        per = max(8, min(samples, 20 * samples // len(self.strips)))
        self.idx = [np.unique(np.linspace(0, len(positions[k]) - 1, min(per, len(positions[k]))).round().astype(int))
                    for k in self.strips]
        if fx["scene"] == "graph":
            g = fx["graph"]
            if uses(g, "ndi"):                   # live video: never opened for a preview
                g = copy.deepcopy(g)
                for n in g["nodes"]:
                    if n.get("type") == "ndi":
                        n["params"] = {**(n.get("params") or {}), "source": ""}
            look["graph"] = g
            self.parts = []
            for k, ix in zip(self.strips, self.idx):
                sc = graph.GraphScene(len(ix), look, np.random.default_rng([7, k]), pos=np.asarray(positions[k], float)[ix],
                                      room=(lo, hi), shared=np.random.default_rng([7, 4242]), tube=k, tubes=len(positions),
                                      leds=len(positions[k]), idx=ix, carry=False, preview=True, groups=groups or {},
                                      controls=controls or {"controls": {}, "midi": {}})
                if sc.ctx is None or sc.error:
                    raise PreviewError(sc.error or "the graph couldn't be built")
                sc.ctx.__class__ = _Sim
                self.parts.append(sc)
        else:
            if fx["scene"] not in scenes.SCENES:
                raise PreviewError("this effect follows live data, so it has no preview")
            look["started"] = 0.0
            with scenes.using_room(positions):
                self.show = scenes.Show(scenes.calm_look(look) if calm else look, [len(p) for p in positions], 0.0)
            self.show.reveal_at = -60.0
        self.seen = None

    def jump(self, to):
        """The effect's clock jumps forward (a graph's: the other effects have no clock of their own to set)."""
        for sc in self.parts or ():
            sc.clock = float(to)

    def step(self, t, dt):
        """The frame at t seconds: (LEDs, 3), 0..1 as the eye sees it, and who is where."""
        f = _beat(t, self.bpm, self.energy)
        people = _people(t, self.n_people, self.lo, self.hi)
        if self.show is not None:
            frames = self.show.render(dt, f, t)
            out = [frames[k][ix] for k, ix in zip(self.strips, self.idx)]
        else:
            cur = {k: f[k] for k in graph._COUNTERS}
            seen, self.seen = self.seen or cur, cur
            ev = {k[:-1]: max(0, cur[k] - seen[k]) for k in cur}
            out = []
            for sc in self.parts:
                if sc.calm:
                    ev["snare"] = ev["drop"] = 0
                sc.ctx.sim_people, sc.ctx.sim_mic = people, f
                out.append(sc.render(dt, f, ev, (t / 240) % 1))
                if sc.error:
                    raise PreviewError(f"the effect stopped: {sc.error}")
        px = np.nan_to_num(np.concatenate(out), nan=0.0, posinf=1.0, neginf=0.0)
        return np.clip(px / np.maximum(px.max(1, keepdims=True), 1.0), 0, 1).astype(np.float32), people


def simulate(run, seconds, fps=FPS, windows=(), budget=SIM_SECONDS, early=False):
    """[(times, frames (t, LEDs, 3), people per frame)], the first seconds and then the windows. Stops when the budget
    (wall time) is used up, or (early) soon after a flash. Works in the gaps between the lights' own frames."""
    until, out, t = time.monotonic() + budget, [], 0.0
    jitter = np.random.default_rng(1)                     # as on the ceiling: flicker at a multiple of 40 Hz shows too
    for start, length in ((None, seconds), *windows):
        if start is not None:
            run.jump(start)
        ts, fr, pe = [], [], []
        for _ in range(int(round(length * fps))):
            timeline.between_frames()
            still_asked()
            if time.monotonic() > until:
                break
            if early and len(fr) % (10 * fps) == 0 and fr:
                last = (np.array(ts[-11 * fps:]), np.array(fr[-11 * fps:]), None)
                if measure([last], fps, first=len(fr) == len(last[1]))["sure"]:
                    until = 0
                    break
            dt = float(jitter.uniform(0.85, 1.15)) / fps
            t += dt
            px, people = run.step(t, dt)
            ts.append(t)
            fr.append(px)
            pe.append(people)
        if fr:
            out.append((np.array(ts), np.array(fr), pe))
        if time.monotonic() > until:
            break
    return out


def _flips(x, step):
    """(t, values) bool: where each value turned round after moving by `step` or more (hysteresis)."""
    way, out = np.zeros(x.shape[1], np.int8), np.zeros(x.shape, bool)
    low, high = x[0].copy(), x[0].copy()
    for i in range(1, len(x)):
        v = x[i]
        low, high = np.minimum(low, v), np.maximum(high, v)
        up = (way <= 0) & (v >= low + step)
        down = (way >= 0) & (v <= high - step) & ~up
        out[i] = up | down
        way = np.where(up, 1, np.where(down, -1, way)).astype(np.int8)
        low, high = np.where(out[i], v, low), np.where(out[i], v, high)
    return out


def measure(parts, fps=FPS, first=True):
    """The numbers for simulate()'s parts: brightness (the LEDs' mean over time) and peak, the seconds looked at,
    flash_area (the largest share of the LEDs that brightened at once) and when, flicker (the largest share that went
    up and down 3 times in a second), blink, flashes: over a limit (see the module's text), and sure: more seconds
    can't change that. first: the parts begin where a scene begins or jumps."""
    fps = int(round(fps))
    k, area, at, flicker, sec, jumps = max(1, round(fps * 0.1)), 0.0, None, 0.0, 0.0, []
    for ts, fr, _pe in parts:
        sec += len(fr) / fps
        if len(fr) < fps // 2:
            continue
        x = fr.reshape(len(fr), -1)
        rise = ((x[k:] - x[:-k]) >= FLASH_STEP).reshape(len(x) - k, -1, 3).any(2).mean(1)
        rise[:2 if first else 0] = 0                      # (nodes with a memory settle in the first frames)
        b = fr.max(2)
        jumps.append((np.abs(b[k:] - b[:-k]) > 0.3).mean(1))
        if rise.max() > area:
            area, at = float(rise.max()), round(float(ts[int(rise.argmax()) + k]), 2)
        n = np.cumsum(np.concatenate([np.zeros((1, x.shape[1]), np.int16), _flips(x, FLICKER_STEP).astype(np.int16)]), 0)
        w = min(fps, len(x) - 1)                          # 3 times up and down: 6 turns
        busy = ((n[w:] - n[:-w]) >= 6).reshape(len(n) - w, -1, 3).any(2).mean(1)
        flicker = max(flicker, float(busy.max()))
    fr, blink = parts[0][1], float(np.concatenate(jumps).mean()) if jumps else 0.0
    sure = bool(area >= FLASH_AREA - 1e-9 or flicker >= FLICKER_MAX - 1e-9)
    return {**_light(fr), "seconds": round(sec, 1), "flash_area": round(area, 3), "flash_at": at,
            "flicker": round(flicker, 3), "blink": round(blink, 4), "sure": sure, "flashes": sure or bool(blink >= BLINK_MAX)}


def _light(fr):
    return {"brightness": round(float(fr.max(2).mean()), 3), "peak": round(float(fr.max()), 3)}


# ------------------------------------------------------------------ the picture ----
BACK, TRACE, TEXT, DIM = (14, 15, 18), (46, 48, 54), (226, 228, 232), (138, 142, 150)


def _font(size):
    try:
        return ImageFont.load_default(size)
    except TypeError:                                     # (an older PIL: one size)
        return ImageFont.load_default()


def draw(run, positions, part, title):
    """One PNG: eight moments of the room from above (every simulated LED where it hangs), and each strip over time
    (time to the right, the strip's first LED at the top)."""
    ts, fr, people = part
    cols, rows, pad, cell = 4, 2, 14, 296
    lo, hi = run.lo, run.hi
    size = np.maximum(hi - lo, 0.2)
    scale = (cell - 2 * pad) / float(max(size[0], size[1] / 0.85))
    ch = int(size[1] * scale) + 2 * pad + 20
    shown = list(range(len(run.strips)))[:8]
    sh = 54 if len(shown) <= 6 else 42
    width, left = cols * cell + pad, 60
    top = 30 + rows * ch + 30
    img = Image.new("RGB", (width, top + len(shown) * (sh + 6) + 24), BACK)
    d, small, font = ImageDraw.Draw(img), _font(12), _font(14)
    d.text((pad, 7), title, TEXT, font)
    note = "The room from above: x to the right, y downwards"
    d.text((width - pad - d.textlength(note, small), 9), note, DIM, small)
    xy = [np.asarray(positions[k], float)[ix, :2] for k, ix in zip(run.strips, run.idx)]
    off = np.cumsum([0] + [len(p) for p in xy])
    for m in range(cols * rows):
        i = int(round((m + 0.5) / (cols * rows) * (len(ts) - 1)))
        ox, oy = pad + (m % cols) * cell, 30 + (m // cols) * ch
        d.rectangle((ox, oy, ox + cell - pad, oy + ch - 10), outline=TRACE)
        d.text((ox + 6, oy + 3), f"{ts[i]:.1f} s", TEXT, small)
        px = (fr[i] * 255).astype(np.uint8)
        for s, p in enumerate(xy):
            at = (p - lo) * scale + (ox + pad / 2 + 4, oy + pad + 8)
            for (x, y), c in zip(at, px[off[s]:off[s + 1]]):
                d.ellipse((x - 2.2, y - 2.2, x + 2.2, y + 2.2), fill=tuple(int(max(a, b)) for a, b in zip(c, (30, 31, 35))))
            if m == 0 and len(xy) <= 12:
                x, y = at[0]
                d.text((min(x + 5, ox + cell - 30), y + 3), str(run.strips[s] + 1), DIM, small)
        for x, y, here, _v in people[i].values():
            if here > 0.05:
                x, y = (np.array([x, y]) - lo) * scale + (ox + pad / 2 + 4, oy + pad + 8)
                d.ellipse((x - 6, y - 6, x + 6, y + 6), outline=(255, 255, 255), width=2)
    d.text((pad, top - 24), "Each tube over time: time runs to the right, the tube's first LED is at the top of its strip",
           DIM, small)
    w = width - left - pad
    pick = np.linspace(0, len(ts) - 1, w).round().astype(int)
    for s in shown:
        y = top + s * (sh + 6)
        strip = (fr[:, off[s]:off[s + 1]] * 255).astype(np.uint8).transpose(1, 0, 2)
        img.paste(Image.fromarray(strip[:, pick], "RGB").resize((w, sh), Image.BILINEAR), (left, y))
        d.text((pad, y + sh / 2 - 8), f"tube {run.strips[s] + 1}", TEXT, small)
    y = top + len(shown) * (sh + 6)
    span = max(float(ts[-1]), 0.1)
    step = next(v for v in (1, 2, 5, 10, 20) if span / v <= 12)
    for v in range(0, int(span) + 1, step):
        d.text((left + w * v / span, y - 2), f"{v} s", DIM, small)
    out = io.BytesIO()
    img.save(out, "PNG")
    return out.getvalue()


# ------------------------------------------------------------------ one preview ----
class Busy(PreviewError):
    pass


def _slot(slots, wait):
    with _WAIT_LOCK:                                      # (a flood of previews must not fill the server's threads)
        full = _WAITING[0] >= MAX_WAITING
        _WAITING[0] += not full
    try:
        until, got = time.monotonic() + wait, False
        while not full and not got and time.monotonic() < until:
            still_asked()
            got = slots.acquire(timeout=min(0.25, wait))
        if not got:
            raise Busy("Other effects are being previewed or measured now. Try again in half a minute.")
    finally:
        with _WAIT_LOCK:
            _WAITING[0] -= not full


def _own(fx):
    """People in a preview: two, if the effect shows people."""
    return 2 if uses(fx.get("graph"), "person") else 0


def _room(positions):
    if not positions:
        raise PreviewError("The project on the lights has no strips to show it on.")
    return [np.asarray(p, float) for p in positions]


def check(fx, colors, positions, groups=None, controls=None, bpm=None):
    """The measurement that decides whether an effect may be played: CHECK seconds and LATER, with Calm off, the
    effect's own tempo and, if it has a Person node, four people (a preview: two). Either complete, or "flashes" for sure, or Busy."""
    positions, until = _room(positions), time.monotonic() + ANSWER
    _slot(CHECKS, WAIT * 2)
    try:
        _slot(SLOTS, WAIT)
        try:
            run = _Run(fx, colors, positions, groups, controls, False, bpm, 2 * _own(fx), THIN)
            parts = simulate(run, CHECK, windows=LATER, budget=min(CHECK_SECONDS, until - time.monotonic()), early=True)
        finally:
            SLOTS.release()
        m = measure(parts) if parts else None
        if m is None or not (m["sure"] or m["seconds"] >= CHECK + sum(w[1] for w in LATER) - 0.1):
            raise Busy(f"It couldn't be measured fully ({m['seconds'] if m else 0:.0f} of {CHECK:.0f} s), because this PC is busy "
                       "or the effect is heavy. Try again, or make it simpler.")
        return m
    finally:
        CHECKS.release()


def preview(fx, colors, positions, groups=None, controls=None, bpm=None, calm=False, beat=None, people=None, seconds=None,
            title=""):
    """fx: {"scene", "graph", "energy", "audio"}; colors: the hex colours its Palette gives; positions, groups
    (masks) and controls (a snapshot): the room. bpm: the effect's own tempo. calm, beat (bpm, 0 = silence), people
    (0..4) and seconds are for the picture. Flicker is measured as in check(), over at least the seconds the picture
    covers, and in the picture's own run too.   -> {"png", "measured", "shown": the picture's seconds, brightness, peak
    and, if it is a run of its own, its measurement as "own", "short": less was measured than planned}"""
    positions, span = _room(positions), float(seconds or 8)
    own, long = _own(fx), span > 8
    plain = not calm and beat in (None, bpm) and people in (None, own) and not long
    _slot(SLOTS, WAIT)
    try:
        budget = LONG_SECONDS if long else SIM_SECONDS
        until, windows = time.monotonic() + budget, () if long else WINDOWS
        run = _Run(fx, colors, positions, groups, controls, False, bpm, own, THIN if long else SAMPLES)
        parts = simulate(run, max(span, 8), windows=windows, budget=budget if plain else budget * 0.55)
        if not parts or sum(len(p[0]) for p in parts) < MIN_MEASURED * FPS:
            raise Busy("This PC is too busy, or the effect too heavy, to preview it now. Try again, or make it simpler.")
        m = measure(parts)
        out = {"measured": m, "short": m["seconds"] < max(span, 8) + sum(w[1] for w in windows) - 0.1}
        part, mine = tuple(x[:int(round(span * FPS))] for x in parts[0]), None
        if not plain:
            run = _Run(fx, colors, positions, groups, controls, calm, bpm if beat is None else beat,
                       own if people is None else people)
            # (20 fps, or the flashes in the picture couldn't be measured; never longer than what was measured above)
            shown = simulate(run, min(span, len(parts[0][0]) / FPS), fps=FPS // 2, budget=max(0.5, until - time.monotonic()))
            if not shown:
                raise Busy("This PC is too busy, or the effect too heavy, to preview it now. Try again, or make it simpler.")
            part, mine = shown[0], measure(shown, FPS // 2)
        out["shown"] = {"seconds": round(float(part[0][-1]), 1), **_light(part[1]), "own": mine}
        out["png"] = draw(run, positions, part, title)
        return out
    finally:
        SLOTS.release()
