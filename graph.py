"""Node graphs: effects designed like an Unreal material (docs/node-graph.md is the contract).

A graph is JSON: nodes (inputs, math, noise, colour...) wired into one Output node that gives every
LED a colour, every frame. This module holds the node library (NODE_DEFS / schema() for the site's
editor), validate() for readable errors, a compiler that turns a graph into a topologically sorted
list of vectorised numpy steps (no eval, no per-LED Python loops), GraphScene - a SpatialScene that
runs a compiled graph for one strip - and previews() for the editor's per-node colour strips.

Values are numpy arrays. A float is shape () (uniform: the same for every LED) or (m,) (per LED); a
vec2/vec3/colour is (k,) or (m, k). Sizes are known when the graph is compiled, so broadcasting is
decided then: a float meeting a vector gets a trailing axis (it is "splatted"), vec2 with vec3 is an
error. Nodes that only depend on coordinates and params (distance to the centre, static noise, the
album colours) are evaluated once per strip and cached; only time/music-driven nodes run per frame.
"""

import colorsys
import copy
import functools
import itertools
import json
import math
import re
import threading
import time as _time

import numpy as np

import hlsl
import media
import ndi
import scenes  # noqa: F401  (must come before spatial: scenes imports spatial at its end)
from spatial import DIM, SoftPalette, SpatialScene

VERSION = 1
MAX_NODES, MAX_LINKS = 96, 192
CATEGORIES = ["Input", "Coordinates", "Math", "Trig & Waves", "Noise", "Colour", "Vector", "Utility", "Output"]
TYPES = {"float": {"color": "#7ec850"}, "vec2": {"color": "#3fb8a9"},
         "vec3": {"color": "#e8c43a"}, "color": {"color": "#ff7ab8"},
         "group": {"color": "#b48cff", "param": True},       # a param type only (a group id): no pin carries it
         "control": {"color": "#4fd1c5", "param": True},     # a param type only (a control id)
         "media": {"color": "#f0a35e", "param": True},       # a param type only (a video or image, media.py)
         "ndi": {"color": "#f0a35e", "param": True},         # a param type only (an NDI source's name, ndi.py)
         "code": {"color": "#9aa7b8", "param": True},        # a param type only (the Code node's HLSL, hlsl.py)
         "gesture": {"color": "#4fd1c5", "param": True}}     # a param type only (a hand gesture's name, hands.py)
SIZE = {"float": 1, "vec2": 2, "vec3": 3, "color": 3}
LN10 = math.log(10)
ONES = {k: np.ones(k) for k in (1, 2, 3)}
TAU = 2 * np.pi
ID_RE = re.compile(r"[A-Za-z0-9_-]{1,40}")
GROUP_RE = re.compile(r"(?!\.+$)[A-Za-z0-9_.:-]{0,60}")           # a group id param ("" = all LEDs), used with fullmatch
CONTROL_RE = GROUP_RE                                    # a control id param ("" = none), used with fullmatch
# Cost budget: a rough per-node estimate of the work per frame. 1 unit ~ 0.15 ms per frame over all 2305
# ceiling LEDs (measured: 48 six-octave 3D noise nodes = 2304 units = 355 ms; 48 3D voronoi = 1296 units
# = 204 ms). A frame is 25 ms at 40 fps and the rest of the engine needs its share, so ~15 ms is the limit.
COST_MS, COST_LIMIT = 0.15, 100
MAX_CODES, CODE_WORK = 16, 60000                         # Code nodes in a graph, and compiling them all (hlsl.MAX_WORK is one)
CALM_RATE = 0.6                                          # graph time/beats speed in calm (like spatial.py)
SLEW_RISE = 2.5                                          # calm: a LED may brighten by at most 25 % per 0.1 s
SLEW_FALL = 2.0                                      # calm: full to dark in 0.5 s at the fastest (< 30 % per 0.1 s)
SLOW_MS = 4.0                                            # runtime guard: median ms per strip over ~40 frames
STALL_MS = 6.0                                           # ...and at any time, frames over this that add up (_guard)


class GraphError(ValueError):
    """A graph that can't be compiled; .errors is the list of {node, message}."""

    def __init__(self, errors):
        self.errors = errors
        super().__init__("; ".join((f"{e['node']}: " if e.get("node") else "") + e["message"] for e in errors))


class _TypeProblem(Exception):
    pass


def _tname(size, colour=False):
    return {1: "float", 2: "vec2", 3: "color" if colour else "vec3"}[size]


def _u(x):
    """A uniform float value."""
    return np.float64(x)


def _smooth(x):
    x = np.clip(x, 0.0, 1.0)
    return x * x * (3 - 2 * x)


def _hex(h):
    h = h.lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    return np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)])


# ------------------------------------------------------------------ noise helpers ----
_CORNERS = {d: np.array(list(itertools.product([0, 1], repeat=d)), dtype=np.int64) for d in (1, 2, 3)}
_NEIGH = {d: np.array(list(itertools.product([-1, 0, 1], repeat=d)), dtype=np.int64) for d in (1, 2, 3)}
_PRIMES = [np.uint32(0x8DA6B343), np.uint32(0xD8163841), np.uint32(0xCB1AB31F)]
_g = np.random.default_rng(20261203)
_GRAD = {1: _g.uniform(-1, 1, (256, 1))}
for _d in (2, 3):
    _v = _g.normal(size=(256, _d))
    _GRAD[_d] = _v / np.linalg.norm(_v, axis=1, keepdims=True)
_OCT_OFF = _g.uniform(-50, 50, (6, 3))                   # decorrelates the octaves
# lattice noise is narrow around 0; these spread it so 1..99 % of values land in ~0.05..0.95
# (measured on 20k points; the fbm is divided by sqrt(sum amp^2) so octaves don't change the spread)
_NORM = {("gradient", 1): 2.55, ("gradient", 2): 1.87, ("gradient", 3): 2.16,
         ("value", 1): 0.85, ("value", 2): 0.92, ("value", 3): 1.03}


def _mix32(h):
    h ^= h >> 16
    h *= np.uint32(0x7FEB352D)
    h ^= h >> 15
    h *= np.uint32(0x846CA68B)
    h ^= h >> 16
    return h


def _hash(ci, seed=0):
    """uint32 hash of integer coordinates ci (..., D)."""
    h = np.full(ci.shape[:-1], (seed * 0x9E3779B1 + 0x632BE5AB) & 0xFFFFFFFF, np.uint32)
    for d in range(ci.shape[-1]):
        h ^= ci[..., d].astype(np.uint32) * _PRIMES[d]
        h = _mix32(h)
    return h


def _to01(h):
    return h.astype(np.float64) * (1.0 / 4294967296.0)


def _lattice(p, d, value):
    """Gradient (Perlin-style) or value noise at points p (K, d), about -1..1."""
    i0f = np.floor(p)
    f = p - i0f
    i0 = i0f.astype(np.int64)
    C = _CORNERS[d]
    h = _hash(i0[None] + C[:, None])                     # (corners, K)
    w = f * f * f * (f * (f * 6 - 15) + 10)              # quintic fade: smooth in time when p moves
    W = np.where(C[:, None, :] == 1, w[None], 1 - w[None]).prod(-1)
    if value:
        v = _to01(h) * 2 - 1
    else:
        v = ((f[None] - C[:, None]) * _GRAD[d][h & np.uint32(255)]).sum(-1)
    return (v * W).sum(0)


def _flat(pos, d):
    pos = np.asarray(pos, float)
    if pos.ndim == 0:
        pos = pos[None]
    lead = pos.shape[:-1]
    return pos[..., :d].reshape(-1, d), lead


def _fbm(pos, d, octaves, rough, kind):
    p, lead = _flat(pos, d)
    k = len(p)
    pts = np.concatenate([p * (2.0 ** o) + _OCT_OFF[o, :d] for o in range(octaves)])
    v = _lattice(pts, d, kind == "value").reshape(octaves, k)
    amp = rough ** np.arange(octaves)
    v = (v * amp[:, None]).sum(0) / np.sqrt((amp * amp).sum())
    return np.clip(0.5 + 0.5 * v * _NORM[(kind, d)], 0, 1).reshape(lead)


def _voronoi(pos, d, jitter):
    """F1 distance, cell id (0..1) and F2-F1 (cell edges), in cell units."""
    p, lead = _flat(pos, d)
    i0f = np.floor(p)
    f = p - i0f
    i0 = i0f.astype(np.int64)
    N = _NEIGH[d]
    h = _hash(i0[None] + N[:, None], seed=11)            # (neighbours, K)
    off = np.stack([_to01(_mix32(h ^ np.uint32(0x51ED27 * (j + 1)))) for j in range(d)], -1)
    feat = N[:, None] + 0.5 + jitter * (off - 0.5)
    dist = np.sqrt(((feat - f[None]) ** 2).sum(-1))
    two = np.argpartition(dist, 1, axis=0)[:2]
    f1 = np.take_along_axis(dist, two[:1], 0)[0]
    f2 = np.take_along_axis(dist, two[1:2], 0)[0]
    cell = _to01(np.take_along_axis(h, two[:1], 0)[0])
    return f1.reshape(lead), cell.reshape(lead), (f2 - f1).reshape(lead)


def _pal(lut, x):
    """Palette LUT lookup with linear interpolation (no 1/256 steps when x drifts)."""
    x = np.nan_to_num(np.asarray(x, float))
    L = len(lut)
    p = np.mod(x, 1.0) * L
    i = np.floor(p).astype(np.int64)
    fr = (p - i)[..., None]
    i %= L
    return lut[i] * (1 - fr) + lut[(i + 1) % L] * fr


def _hsv2rgb(h, s, v):
    h, s, v = (np.asarray(a, float)[..., None] for a in (h, s, v))
    k = np.mod(h * 6 + np.array([5.0, 3.0, 1.0]), 6)
    return v - v * np.clip(s, 0, 1) * np.clip(np.minimum(k, 4 - k), 0, 1)


def _rgb2hsv(c):
    c = np.asarray(c, float)
    r, g, b = c[..., 0], c[..., 1], c[..., 2]
    mx, mn = c.max(-1), c.min(-1)
    d = mx - mn
    dd = np.maximum(d, 1e-9)
    h = np.where(mx == r, np.mod((g - b) / dd, 6), np.where(mx == g, (b - r) / dd + 2, (r - g) / dd + 4)) / 6
    h = np.where(d > 1e-9, h, 0.0)
    s = np.where(mx > 1e-9, d / np.maximum(mx, 1e-9), 0.0)
    return h, s, mx


def _safe_div(a, b):
    r = np.divide(a, b)
    return np.where(np.isfinite(r), r, 0.0)


def _length(x, w):
    return np.abs(x) if w == 1 else np.sqrt((x * x).sum(-1))


# ------------------------------------------------------------------ node library ----
NODE_DEFS = {}


def I(name, type="any", default=0, auto=None):  # noqa: E743
    d = {"name": name, "type": type, "default": default}
    if auto:
        d["auto"] = auto
    return d


def O(name, type="float"):  # noqa: E743
    return {"name": name, "type": type}


def P(name, type, default, **kw):
    return {"name": name, "type": type, "default": default, **kw}


def node(type, title, category, description, inputs=(), outputs=(), params=(), keywords=(), fn=None,
         stateful=False, dynamic=False, widen=True, out_rule=None, cost=1.0, per_led=False, hotkey=None,
         compact=False, variadic=None):
    """dynamic: reads per-frame context (time, music); widen: splat float 'any' inputs to the
    node's width; out_rule: (sizes, width, params) -> [type names] for outputs that aren't fixed/same;
    cost: units of work per frame (a number or params -> number, see COST_MS); per_led: the output
    differs per LED even with uniform inputs (coordinates); variadic: {"param", "min", "max"}."""
    NODE_DEFS[type] = dict(type=type, title=title, category=category, description=description,
                           keywords=list(keywords), inputs=list(inputs), outputs=list(outputs),
                           params=list(params), stateful=stateful, fn=fn, dynamic=dynamic or stateful,
                           widen=widen, out_rule=out_rule, cost=cost, per_led=per_led, hotkey=hotkey,
                           compact=compact, variadic=variadic)


HOTKEYS = {"constant": "1", "vector": "3", "colour": "v", "parameter": "s", "add": "a", "divide": "d",
           "multiply": "m", "lerp": "l", "one_minus": "o", "power": "e", "if": "i", "normalize": "n",
           "panner": "p", "texcoord": "u", "reroute": "r"}


# fn(ins, P, ctx, state) -> tuple of outputs (one per output pin)

# The sound nodes (Music, Bands, Beat, Hits, Beat Clock) have `listen`: music = the song's data and its
# steady beat (what the effects are built on), mic = what the cube's microphone hears in the room.
# engine.py sets MIC to a function returning the mic analyzer's latest features (same keys as the music
# data); with no mic (tests, a server without one) the mic is silent.
MIC = None
LOG = None                                               # engine.py: the server log (graph stops on a tube)
def _listen():
    return P("listen", "enum", "music", options=["music", "mic"])
_COUNTERS = ("beats", "kicks", "snares", "hats", "drops")


def _mic_features():
    try:
        f = MIC() if MIC else None
    except Exception:
        f = None
    return f if isinstance(f, dict) else {}


class _Feed:
    """The mic as the sound nodes see it: f (features), ev (hits since the last frame), phase, count, bpm -
    the same names Ctx uses for the music, so a node reads whichever feed `listen` picks."""

    def __init__(self):
        self.f, self.ev, self.phase, self.count, self.bpm, self.seen = {}, {}, 0.0, 0.0, 110.0, None

    def update(self, f, calm):
        cur = {k: float(f.get(k, 0) or 0) for k in _COUNTERS}
        seen = self.seen or cur
        self.ev = {k[:-1]: int(max(0, cur[k] - seen[k])) for k in _COUNTERS}
        if calm:
            self.ev["snare"] = self.ev["drop"] = 0           # what flashes the whole ceiling, like the music
        self.seen, self.f = cur, f
        self.bpm = float(f.get("bpm") or 110)
        self.phase = float(f.get("beat_phase", 0.0) or 0.0)
        self.count = cur["beats"]


def _feed(c, p):
    return c.mic if p.get("listen") == "mic" else c


# The Person node: who is under the lights (people.py: a sensor, or simulated in the studio).
# engine.py sets PEOPLE to a function returning [{"slot", "x", "y", "present", "speed"}] in layout metres;
# with none (tests, previews without a server) nobody is here.
PEOPLE = None


def _people_now():
    try:
        v = PEOPLE() if PEOPLE else None
    except Exception:
        v = None
    out = {}
    for q in v if isinstance(v, list) else []:
        try:
            slot, row = int(q["slot"]), (float(q["x"]), float(q["y"]), float(q.get("present", 1.0)), float(q.get("speed", 0.0)))
        except (KeyError, TypeError, ValueError):
            continue
        if all(math.isfinite(x) for x in row):
            out[slot] = row
    return out


# --- Input
node("time", "Time", "Input", "Seconds since the effect started, the song's beats (a smooth clock at the "
     "song's tempo) and progress 0..1 through the song.",
     outputs=[O("time"), O("beats"), O("progress")], keywords=["clock", "seconds", "tempo", "song"],
     fn=lambda i, p, c, s: (_u(c.time), _u(c.beats), _u(c.prog)), dynamic=True)
def _beat(i, p, c, s):
    fd = _feed(c, p)
    return _u(fd.phase), _u(((fd.count % 4) + fd.phase) / 4), _u(fd.count)


def _music(i, p, c, s):
    fd = _feed(c, p)
    return tuple(_u(np.clip(fd.f.get(k, 0) or 0, 0, 1)) for k in ("vol", "bass", "mid", "high", "smooth")) + (_u(fd.bpm),)


def _bands(i, p, c, s):
    b = np.asarray(_feed(c, p).f.get("bands", np.zeros(16)), float).reshape(-1)
    k = int(p["index"])
    return (_u(np.clip(b[k] if 0 <= k < len(b) else 0.0, 0, 1)),)


_LISTEN_DOC = (" listen: music = the song (steady), mic = the microphone in the room (live, can be jumpy). Without a music service, "
               "music is the chosen microphone too, or a steady beat when none is chosen.")
node("beat", "Beat", "Input", "Where we are in the beat: phase 0..1 within the beat, bar_phase 0..1 within "
     "4 beats, and the beat count." + _LISTEN_DOC,
     outputs=[O("phase"), O("bar_phase"), O("count")], params=[_listen()],
     keywords=["bar", "rhythm", "metronome", "mic", "microphone"], fn=_beat, dynamic=True)
node("music", "Music", "Input", "How loud it is (level, smooth) and in which part of the spectrum (bass, mid, "
     "high), 0..1; bpm is the tempo." + _LISTEN_DOC,
     outputs=[O("level"), O("bass"), O("mid"), O("high"), O("smooth"), O("bpm")], params=[_listen()],
     keywords=["audio", "sound", "volume", "loudness", "spectrum", "tempo", "mic", "microphone"],
     fn=_music, dynamic=True)
node("bands", "Bands", "Input", "One of the 16 spectrum bands (0 = deepest bass, 15 = highest), 0..1."
     + _LISTEN_DOC,
     outputs=[O("band")], params=[P("index", "int", 2, min=0, max=15), _listen()],
     keywords=["spectrum", "frequency", "eq", "audio", "mic", "microphone"], fn=_bands, dynamic=True)


def _person(i, p, c, s):
    q = c.people.get(int(p["index"]))
    if q is not None:
        s["xy"] = (q[0] - c.origin[0], q[1] - c.origin[1])
    x, y = s.get("xy") or ((c.room_min[0] + c.room_max[0]) / 2, (c.room_min[1] + c.room_max[1]) / 2)
    # right above them at every LED's own height: the tubes hang at different heights, and "how far from
    # the person" should be measured across the floor, not through the slope of a tube
    pos = np.stack([np.full(c.m, x), np.full(c.m, y), c.pos[:, 2]], 1)
    dist = np.hypot(c.pos[:, 0] - x, c.pos[:, 1] - y)
    present = float(np.clip(q[2], 0, 1)) if q else 0.0
    speed = max(0.0, q[3]) if q else 0.0
    count = float(sum(np.clip(v[2], 0, 1) for v in c.people.values()))
    return dist, pos, _u(present), _u(speed), _u(count)


node("person", "Person", "Input", "Someone under the lights (from a sensor, or simulated in the "
     "studio's 3D view). `distance` is how far each LED is from them across the floor, in metres (Remap it for a "
     "pool of light that follows them). `position` is the point right above them at each LED's height (world "
     "metres, like Coordinates). `present` eases 0..1 as they arrive or leave (multiply by it so nothing "
     "pops), `speed` is m/s, `count` how many are here. `index` 0 = the first to arrive; everyone keeps their "
     "number until they leave. When they leave, `position` stays where they were.",
     outputs=[O("distance"), O("position", "vec3"), O("present"), O("speed"), O("count")],
     params=[P("index", "int", 0, min=0, max=3)],
     keywords=["people", "tracking", "presence", "follow", "visitor", "body", "someone", "position", "here"],
     fn=_person, stateful=True, dynamic=True, per_led=True)


# The Hand node: a hand a browser's camera sees (hands.py, phase 11). engine.py sets HANDS once per frame to the hub's
# snapshot of the project on the lights ({"on", "room", "slots": [None or {"hand", "present", "seen", "gesture", "v",
# "raw"}] x 2}), or None while no camera is on (tests, previews without a server: no hand).
import hands as _hands  # noqa: E402

HANDS = None
HAND_VALUES = ("x", "y", "pinch", "open", "angle")
HAND_Z = 1.5                                             # m below the ceiling: the default height of the room rectangle


def _hand_slot(which):
    """The hub's slot a Hand node reads: "slot 0" / "slot 1", or the left or right hand (the one most present)."""
    snap = HANDS
    slots = snap.get("slots") if isinstance(snap, dict) else None
    if not isinstance(slots, (list, tuple)):
        return None
    if which in ("slot 0", "slot 1"):
        k = int(which[-1])
        q = slots[k] if k < len(slots) else None
        return q if isinstance(q, dict) else None
    mine = [q for q in slots if isinstance(q, dict) and q.get("hand") == which]

    def rank(q):
        try:
            p = float(q.get("present", 0))
        except (TypeError, ValueError):
            p = 0.0
        return bool(q.get("seen")), p if math.isfinite(p) else 0.0
    return max(mine, key=rank) if mine else None


def _hand(i, p, c, s):
    q = _hand_slot(p["hand"])
    try:
        present = float(np.clip(float(q.get("present", 0.0)), 0, 1)) if q else 0.0
        vals = {k: float(q["v"][k]) for k in HAND_VALUES} if q else None
        if not math.isfinite(present) or (vals is not None and not all(math.isfinite(v) for v in vals.values())):
            present, vals = 0.0, None
    except (KeyError, TypeError, ValueError):
        present, vals = 0.0, None
    if vals is not None:
        s["v"] = vals                                    # (it leaves: every value stays where it was, like Person)
    v = s.get("v") or {"x": 0.5, "y": 0.5, "pinch": 0.0, "open": 0.0, "angle": 0.0}
    # the gesture: 1 while the chosen one is held; with Calm on it eases in and out over 0.2 s (like a button's pressed)
    # (a built-in gesture also matches MediaPipe's own name while a trained gesture is recognised over it)
    want = 1.0 if q and q.get("seen") and _hands.matches(p["gesture"], q.get("gesture"), q.get("builtin")) else 0.0
    if c.calm:
        g = s.get("g", 0.0)
        d = c.dt / 0.2
        g = min(want, g + d) if want > g else max(want, g - d)
        s["g"] = g
        gesture = _smooth(g)
    else:
        s["g"] = gesture = want
    # where it is in the room: the picture on a rectangle of the floor plan at a height (hands.json "room"; default:
    # the layout's bounds 1.5 m below the ceiling), in the graph's world metres
    room = HANDS.get("room") if isinstance(HANDS, dict) else None
    try:
        x0, y0, x1, y1, z = (float(a) for a in room)
        if not all(math.isfinite(a) for a in (x0, y0, x1, y1, z)):
            raise ValueError
        x0, x1, y0, y1, z = x0 - c.origin[0], x1 - c.origin[0], y0 - c.origin[1], y1 - c.origin[1], z - c.origin[2]
    except (TypeError, ValueError):
        (x0, y0), (x1, y1), z = c.room_min[:2], c.room_max[:2], HAND_Z - c.origin[2]
    hx, hy = x0 + v["x"] * (x1 - x0), y0 + v["y"] * (y1 - y0)
    dist = np.hypot(c.pos[:, 0] - hx, c.pos[:, 1] - hy)
    return (_u(present), _u(v["x"]), _u(v["y"]), _u(v["pinch"]), _u(v["open"]), _u(v["angle"]), _u(gesture),
            np.array([hx, hy, z], float), dist)


node("hand", "Hand", "Input", "A hand in front of a camera (Inputs > Camera: tracking runs in that browser, which sends "
     "only the hand's numbers). `present` eases 0..1 over 0.2 s as it appears or leaves (multiply by it so nothing pops). "
     "`x`, `y` 0..1 across the picture (x mirrored: moving the hand right moves it right; y 0 = the top), `pinch` 0 "
     "(apart) .. 1 (thumb and index touching), `open` 0 (fist) .. 1 (open hand), `angle` -1..1 (the hand's roll); with "
     "Calm on they are smoothed like a control's value. `gesture` is 1 while the chosen `gesture` is held (eased over "
     "0.2 s with Calm on). `position` is the hand in the room (world metres: the picture mapped onto Inputs > Camera's "
     "room rectangle, by default the layout's bounds 1.5 m below the ceiling) and `distance` how far each LED is from it "
     "across the floor (Remap it for a pool of light that follows the hand). `hand`: slot 0 = the first hand seen, "
     "slot 1 = the second (each keeps its slot until it leaves), or the left or right hand. Without a camera: present 0, "
     "and every value stays where it was last.",
     outputs=[O("present"), O("x"), O("y"), O("pinch"), O("open"), O("angle"), O("gesture"), O("position", "vec3"),
              O("distance")],
     params=[P("hand", "enum", "slot 0", options=["slot 0", "slot 1", "left", "right"]),
             P("gesture", "gesture", "closed_fist")],
     keywords=["hands", "camera", "webcam", "gesture", "pinch", "tracking", "mediapipe", "follow", "fist", "palm"],
     fn=_hand, stateful=True, dynamic=True, per_led=True)


# The Control and MIDI In nodes: controls.py's bus (faders, buttons, MIDI). engine.py sets CONTROLS once per frame
# to the bus's snapshot {"controls": {id: (value, pressed, raw)}, "midi": {(channel or 0, "cc" | "note",
# number): (value, pressed)}}; with none (tests, previews without a server) every control reads 0.
CONTROLS = None


def _controls_now():
    v = CONTROLS
    return v if isinstance(v, dict) else {}


def _bus_values(v, n):
    """n floats 0..1 from a bus entry; anything odd (missing, not numbers, NaN) reads as 0."""
    try:
        out = [float(x) for x in v[:n]]
    except (TypeError, ValueError, IndexError, KeyError):
        return (_u(0.0),) * n
    if len(out) != n:
        return (_u(0.0),) * n
    return tuple(_u(min(1.0, max(0.0, x)) if math.isfinite(x) else 0.0) for x in out)


def _control(i, p, c, s):
    return _bus_values(c.controls.get(p["control"]), 3)


node("control", "Control", "Input", "A fader or button of this project (made in Inputs, played with a MIDI "
     "controller or the on-screen one). `value` 0..1 follows it smoothly (about 0.15 s, never a jump), "
     "`pressed` eases 0..1 over 0.2 s while a button is held (a fader: past half-way), `raw` is unsmoothed "
     "(for your own Smooth). Before any input it gives the control's default; a control this project doesn't "
     "have gives 0, so the graph still runs anywhere.",
     outputs=[O("value"), O("pressed"), O("raw")], params=[P("control", "control", "")],
     keywords=["midi", "fader", "knob", "slider", "button", "pad", "controller", "input", "live", "hand"],
     fn=_control, dynamic=True)


def _midi_in(i, p, c, s):
    return _bus_values(c.midi.get((int(p["channel"]), p["type"], int(p["number"]))), 2)


node("midi_in", "MIDI In", "Input", "One MIDI message straight from any MIDI device that is turned on in Inputs, "
     "without making a control: a control change (cc) or a note. `value` 0..1 (cc value or note velocity, "
     "smoothed like a control), `pressed` eases 0..1 while a note is held (cc: 64 and up). channel 0 = any "
     "channel. 0 until a message arrives.",
     outputs=[O("value"), O("pressed")],
     params=[P("channel", "int", 0, min=0, max=16), P("type", "enum", "cc", options=["cc", "note"]),
             P("number", "int", 0, min=0, max=127)],
     keywords=["midi", "cc", "note", "controller", "knob", "fader", "pad", "velocity", "input"],
     fn=_midi_in, dynamic=True)


def _env_value(age, start, attack, decay, smooth_fall=False):
    """An attack/decay envelope `age` seconds after a trigger that found it at `start`: a smooth rise from
    start to 1 over `attack` s, then a fall over `decay` s (exponential to 10 %, or smoothly to 0)."""
    age = np.asarray(age, float)
    if attack <= 0:
        rise, after = np.zeros_like(age), age
    else:
        rise, after = age < attack, np.maximum(age - attack, 0.0)
    if smooth_fall:
        fall = 1.0 - _smooth(after / max(decay, 1e-3))
    else:
        fall = np.exp(-np.minimum(after * LN10 / max(decay, 0.02), 700.0))
    if attack <= 0:
        return fall
    return np.where(rise, start + (1.0 - start) * _smooth(age / attack), fall)


def _hits(i, p, c, s):
    fd = _feed(c, p)
    if "age" not in s:
        s["age"], s["start"] = np.full(5, 1e6), np.zeros(5)
        if c.preview and fd is c:                            # pretend the last beat had every hit
            s["age"][:] = c.phase * 60 / c.bpm
    s["age"] = s["age"] + c.dt
    env = _env_value(s["age"], s["start"], p["attack"], p["decay"])
    for j, name in enumerate(("kick", "snare", "hat", "drop", "beat")):
        if fd.ev.get(name):
            s["start"][j], s["age"][j] = (env[j], 0.0) if p["attack"] > 0 else (0.0, 0.0)
            env[j] = s["start"][j] if p["attack"] > 0 else 1.0
    return tuple(_u(v) for v in env)


node("hits", "Hits", "Input", "Envelopes that rise to 1 on a kick, snare, hi-hat, drop or beat (smoothly, "
     "over `attack` seconds) and fade out over `decay` seconds (to 10 %). In calm mode snares and drops "
     "never fire." + _LISTEN_DOC,
     outputs=[O("kick"), O("snare"), O("hat"), O("drop"), O("beat")],
     params=[P("decay", "float", 0.4, min=0.05, max=4, step=0.05),
             P("attack", "float", 0.1, min=0, max=1, step=0.01), _listen()],
     keywords=["kick", "snare", "hat", "drop", "envelope", "onset", "trigger", "beat", "mic", "microphone"],
     fn=_hits, stateful=True)


def _beat_clock(i, p, c, s):
    fd = _feed(c, p)
    if "age" not in s:
        s["age"], s["n"], s["idx"], s["real"] = 1e3, 0, 0, 1e3   # 1000 s ago: a ripple that's long gone
        if c.preview and fd is c:                            # pretend it fired on the last beat
            s["age"], s["idx"] = c.phase * 60 / c.bpm, int(c.count)
            s["real"] = s["age"]
    s["age"] += c.gdt
    s["real"] += c.dt
    src = p["source"]
    fired = bool(fd.ev.get("beat")) and int(fd.count) % 4 == 0 if src == "bar" else bool(fd.ev.get(src))
    if fired:
        s["n"] += 1
        if s["n"] % max(int(p["every"]), 1) == 0:
            s["age"], s["idx"], s["real"] = 0.0, s["idx"] + 1, 0.0
    rnd = _to01(_hash(np.array([[s["idx"]]], np.int64), seed=777))[0]
    # fade: 1 after a trigger, easing to 0 (from 60 % to 95 % of the time until the next one is due (from the tempo),
    # so whatever it scales is gone before the clock resets
    gap = max(int(p["every"]), 1) * (4 if src == "bar" else 1) * 60.0 / max(float(fd.bpm or 110), 30.0)
    k = float(np.clip((s["real"] / gap - 0.6) / 0.35, 0.0, 1.0))
    fade = 1.0 - k * k * (3 - 2 * k)
    return _u(s["age"]), _u(s["idx"]), _u(rnd), _u(fade)


node("beat_clock", "Beat Clock", "Input", "Time since the last beat, bar (4 beats), kick or snare: `age` in "
     "seconds (graph time, so 0.6x in calm), `index` counts the triggers and `random` is a new 0..1 for each "
     "one. `fade` eases from 1 to 0 before the next one is due. `every` 2 = every other one. Radius = age x "
     "speed, brightness x fade: one ripple per kick at any tempo, gone before the next.",
     outputs=[O("age"), O("index"), O("random"), O("fade")],
     params=[P("source", "enum", "beat", options=["beat", "bar", "kick", "snare"]),
             P("every", "int", 1, min=1, max=16), _listen()],
     keywords=["trigger", "since", "kick", "beat", "bar", "ripple", "age", "counter", "onset", "timer", "mic"],
     fn=_beat_clock, stateful=True)


def _speed_clock(i, p, c, s):
    v = np.nan_to_num(np.asarray(i[0], float), posinf=0.0, neginf=0.0)
    s["t"] = _resume(s.get("t"), np.shape(v), 0.0) + v * c.gdt
    return (s["t"],)


node("speed_clock", "Speed Clock", "Input", "A clock whose speed can change while it runs, with no jump: `time` grows by `speed` "
     "every second (1 = normal, 0 = stands still, below 0 = backwards). Link a fader (through Remap) to `speed` and "
     "use `time` in place of Time's. Time x speed would jump as the fader moves.",
     inputs=[I("speed", "float", 1.0)], outputs=[O("time")], params=[P("speed", "float", 1.0, min=-20, max=20, step=0.05)],
     keywords=["speed", "rate", "tempo", "clock", "time", "fader", "integrate", "accumulate", "scroll", "smooth"],
     fn=_speed_clock, stateful=True)


def _album(i, p, c, s):
    k = len(c.colors)
    idx = np.mod(np.floor(np.nan_to_num(i[0])).astype(np.int64), k)
    return c.colors[idx], _u(k)


node("album_colour", "Album Colour", "Input", "One of the song's palette colours (or the FX's colours); "
     "`index` wraps round, `count` is how many there are.",
     inputs=[I("index", "float", 0)], outputs=[O("color", "color"), O("count")],
     params=[P("index", "int", 0, min=0, max=7)], keywords=["palette", "cover", "colour", "color", "album"],
     fn=_album)
node("palette", "Palette", "Input", "The album palette as a gradient: x 0..1 goes once round all colours "
     "(wraps). blend smooth = straight blends between the colours (calm when x drifts); album = the cover's "
     "own gradient, which holds each colour and dips darker between colours far apart in hue.",
     inputs=[I("x", "float", 0)], outputs=[O("color", "color")],
     params=[P("blend", "enum", "smooth", options=["smooth", "album"])],
     keywords=["gradient", "album", "colour", "color", "ramp"],
     fn=lambda i, p, c, s: (_pal(c.lut if p["blend"] == "album" else c.lut_smooth, i[0]),))
node("calm", "Calm", "Input", "1 in calm mode, 0 otherwise: use it to tone the effect down.",
     outputs=[O("calm")], keywords=["gentle", "quiet", "mode"], fn=lambda i, p, c, s: (_u(c.calm),))
node("constant", "Constant", "Input", "A number.", outputs=[O("value")],
     params=[P("value", "float", 1.0, step=0.01)], keywords=["number", "scalar", "float", "value", "1"],
     fn=lambda i, p, c, s: (_u(p["value"]),))
node("vector", "Vector", "Input", "Three numbers (x, y, z).", outputs=[O("value", "vec3")],
     params=[P("value", "vec3", [0.0, 0.0, 0.0])], keywords=["vec3", "constant", "xyz", "point"],
     fn=lambda i, p, c, s: (np.array(p["value"], float),))
node("colour", "Colour", "Input", "A fixed colour.", outputs=[O("color", "color")],
     params=[P("color", "color", "#ff8040")], keywords=["color", "rgb", "constant", "hex"],
     fn=lambda i, p, c, s: (p["color"].copy(),))
node("parameter", "Parameter", "Input", "A named number kept between min and max: give a value that "
     "you'll want to tweak a name, so it's easy to find in the graph.", outputs=[O("value")],
     params=[P("label", "string", "Amount"), P("value", "float", 0.5, step=0.01),
             P("min", "float", 0.0), P("max", "float", 1.0)],
     keywords=["slider", "exposed", "knob", "uniform", "parameter"],
     fn=lambda i, p, c, s: (_u(np.clip(p["value"], min(p["min"], p["max"]), max(p["min"], p["max"]))),))

# --- Coordinates
node("coordinates", "Coordinates", "Coordinates", "The LED's coordinates in the Output's space: world = "
     "metres from the origin (x, y, z); UV = (u along the tube, tube/(tubes-1), 0).",
     outputs=[O("coords", "vec3")], keywords=["position", "uv", "xyz", "space"],
     fn=lambda i, p, c, s: (c.coords,), per_led=True)
node("texcoord", "TexCoord (UV)", "Coordinates", "Position along the tube: u 0..1 from start to end, the "
     "LED index, the tube number, LEDs in this tube and the number of tubes.",
     outputs=[O("u"), O("index"), O("tube"), O("count"), O("tubes")],
     keywords=["uv", "index", "strip", "tube", "along"],
     fn=lambda i, p, c, s: (c.u, c.index, _u(c.tube), _u(c.n), _u(c.tubes)), per_led=True)
node("world_position", "World Position", "Coordinates", "Where the LED hangs, in metres from the origin "
     "(x along the beams, y between them, z down).", outputs=[O("position", "vec3"), O("x"), O("y"), O("z")],
     keywords=["xyz", "metres", "room", "absolute"],
     fn=lambda i, p, c, s: (c.pos, c.pos[:, 0], c.pos[:, 1], c.pos[:, 2]), per_led=True)


def _dist_to(i, p, c, s):
    d = c.pos - i[0]
    return (np.hypot(d[..., 0], d[..., 1]) if p["flat"] else np.sqrt((d * d).sum(-1)),)


node("distance_to", "Distance from Origin", "Coordinates", "Metres from the origin, or from `point` "
     "(relative to the origin). flat ignores how low the LED hangs.",
     inputs=[I("point", "vec3", [0.0, 0.0, 0.0])], outputs=[O("distance")],
     params=[P("flat", "bool", True)], keywords=["radius", "radial", "centre", "center", "ripple", "circle"],
     fn=_dist_to, per_led=True)
node("angle", "Angle", "Coordinates", "Angle around the origin (or `point`) in turns, 0..1, counter-"
     "clockwise from +x.", inputs=[I("point", "vec3", [0.0, 0.0, 0.0])], outputs=[O("angle")],
     keywords=["polar", "theta", "around", "radar", "spiral"],
     fn=lambda i, p, c, s: (np.mod(np.arctan2(c.pos[:, 1] - i[0][..., 1], c.pos[:, 0] - i[0][..., 0]) / TAU, 1.0),),
     per_led=True)
node("room_bounds", "Room Bounds", "Coordinates", "The room's size (metres), its corners relative to the "
     "origin, and radius = centre to a corner.",
     outputs=[O("size", "vec3"), O("min", "vec3"), O("max", "vec3"), O("radius")],
     keywords=["size", "extent", "box", "room"],
     fn=lambda i, p, c, s: (c.room_size, c.room_min, c.room_max, _u(c.room_radius)))


def _sphere_mask(i, p, c, s):
    d = _length(np.asarray(i[0], float) - np.asarray(i[1], float), 3)
    r = np.maximum(np.asarray(i[2], float), 1e-5)
    k = 1.0 / np.maximum(1.0 - np.clip(i[3], 0.0, 1.0), 1e-4)
    return (np.clip((1.0 - d / r) * k, 0.0, 1.0),)


node("sphere_mask", "Sphere Mask", "Coordinates", "1 inside a ball around `centre`, fading to 0 at `radius` "
     "(like Unreal's SphereMask): hardness 0 = a linear fade from the centre, 0.9 = a sharp edge. Unlinked "
     "position = the coordinates; metres in world space.",
     inputs=[I("position", "vec3", "coords"), I("centre", "vec3", [0.0, 0.0, 0.0]), I("radius", "float", 1.0),
             I("hardness", "float", 0.5)],
     outputs=[O("mask")],
     params=[P("radius", "float", 1.0, min=0, step=0.05), P("hardness", "float", 0.5, min=0, max=1, step=0.05)],
     keywords=["sphere", "ball", "circle", "spot", "pool", "blob", "radius", "falloff", "mask"], fn=_sphere_mask)


def _box_mask(i, p, c, s):
    q = np.maximum(np.abs(np.asarray(i[0], float) - np.asarray(i[1], float)) - np.abs(np.asarray(i[2], float)), 0.0)
    return (1.0 - np.clip(_length(q, 3) / np.maximum(np.asarray(i[3], float), 1e-5), 0.0, 1.0),)


node("box_mask", "Box Mask", "Coordinates", "1 inside a box around `centre` (`extent` = half its size on "
     "x, y, z), fading to 0 over `falloff` outside it (like Unreal's BoxMask-3D).",
     inputs=[I("position", "vec3", "coords"), I("centre", "vec3", [0.0, 0.0, 0.0]),
             I("extent", "vec3", [1.0, 1.0, 1.0]), I("falloff", "float", 0.5)],
     outputs=[O("mask")], params=[P("falloff", "float", 0.5, min=0, step=0.05)],
     keywords=["box", "rectangle", "square", "region", "area", "zone", "falloff", "mask"], fn=_box_mask)


def _linear_gradient(i, p, c, s):
    if "direction" in p["_active"]:
        d = np.asarray(i[1], float)
        dx, dy = d[..., 0], d[..., 1]
        ln = np.hypot(dx, dy)
        dx, dy = np.where(ln > 1e-9, dx / np.maximum(ln, 1e-9), 1.0), np.where(ln > 1e-9, dy / np.maximum(ln, 1e-9), 0.0)
    else:
        a = np.asarray(i[0], float) * TAU
        dx, dy = np.cos(a), np.sin(a)
    proj = c.pos[:, 0] * dx + c.pos[:, 1] * dy
    (x0, y0), (x1, y1) = c.room_min[:2], c.room_max[:2]
    corners = [x * dx + y * dy for x, y in ((x0, y0), (x0, y1), (x1, y0), (x1, y1))]
    lo, hi = functools.reduce(np.minimum, corners), functools.reduce(np.maximum, corners)
    return (np.clip(_safe_div(proj - lo, hi - lo), 0.0, 1.0),)


node("linear_gradient", "Linear Gradient", "Coordinates", "0..1 straight across the room: 0 at the room's "
     "edge behind, 1 at the edge ahead, along `angle` (turns, 0 = +x, 0.25 = +y) or along a linked "
     "`direction` (x, y). World positions; rotate the angle over time for a sweep.",
     inputs=[I("angle", "float", 0.0), I("direction", "vec2", None)], outputs=[O("gradient")],
     params=[P("angle", "float", 0.0, step=0.01)],
     keywords=["linear", "ramp", "across", "direction", "sweep", "wipe", "side", "gradient"],
     fn=_linear_gradient, per_led=True)


def _group(i, p, c, s):
    gid = p["group"]
    if not gid:
        return (_u(1.0),)
    m = c.groups.get(gid)
    return (m if m is not None else _u(0.0),)


node("group", "Group", "Coordinates", "1 for the LEDs in a group of this project (groups are made in Setup), 0 "
     "elsewhere. Multiply a colour or the brightness by it to light one part of the room. Empty `group` = all "
     "LEDs (1 everywhere); a group this project doesn't have gives 0 everywhere, so the graph still runs in a "
     "project without it.",
     outputs=[O("mask")], params=[P("group", "group", "")],
     keywords=["zone", "area", "part", "section", "select", "subset", "region", "mask", "strips", "group"],
     fn=_group, per_led=True)

# --- Math
def _binop(type, title, desc, f, kw, a=0.0, b=0.0):
    node(type, title, "Math", desc, inputs=[I("a", "any", a), I("b", "any", b)], outputs=[O("result", "same")],
         params=[P("a", "float", a, step=0.01), P("b", "float", b, step=0.01)], keywords=kw,
         fn=lambda i, p, c, s: (f(i[0], i[1]),))


def _unop(type, title, desc, f, kw):
    node(type, title, "Math", desc, inputs=[I("x", "any", 0.0)], outputs=[O("result", "same")], keywords=kw,
         fn=lambda i, p, c, s: (f(i[0]),))


VARIADIC_PINS = "abcdefgh"
VARIADIC = {"param": "pins", "min": 2, "max": 8}


def _varop(type, title, desc, f, kw, a=0.0, b=0.0):
    """A + B (+ C ...): pins c..h appear when the node's hidden `pins` param says so (the editor's +/-);
    only linked extra pins take part (an unlinked one is ignored, not 0)."""
    node(type, title, "Math", desc,
         inputs=[I("a", "any", a), I("b", "any", b)] + [I(x, "any", None) for x in VARIADIC_PINS[2:]],
         outputs=[O("result", "same")],
         params=[P("a", "float", a, step=0.01), P("b", "float", b, step=0.01),
                 P("pins", "int", 2, min=2, max=8, hidden=True)], keywords=kw,
         fn=lambda i, p, c, s: (functools.reduce(f, i),), variadic=dict(VARIADIC))


_varop("add", "Add", "A + B (+ C ... : add pins with +)", lambda a, b: a + b, ["plus", "sum", "+"])
_binop("subtract", "Subtract", "A - B", lambda a, b: a - b, ["minus", "difference", "-"])
_varop("multiply", "Multiply", "A x B (x C ... : add pins with +)", lambda a, b: a * b,
       ["times", "product", "scale", "*", "x"], 0.0, 1.0)
_binop("divide", "Divide", "A / B (0 where B is 0)", _safe_div, ["over", "ratio", "/"], 0.0, 1.0)
_varop("min", "Min", "The smallest of A, B (, C ...)", np.minimum, ["minimum", "smaller", "lowest"])
_varop("max", "Max", "The largest of A, B (, C ...): also combines lights", np.maximum,
       ["maximum", "larger", "combine"])
_binop("mod", "Mod", "Remainder of A / B (fmod: keeps A's sign)",
       lambda a, b: np.where(b != 0, np.fmod(a, np.where(b != 0, b, 1.0)), 0.0), ["fmod", "modulo", "remainder", "%"], 0.0, 1.0)
_unop("one_minus", "One Minus", "1 - x", lambda x: 1.0 - x, ["invert", "1-x", "complement"])
_unop("abs", "Abs", "|x|", np.abs, ["absolute", "magnitude"])
_unop("negate", "Negate", "-x", np.negative, ["minus", "flip", "neg"])
_unop("saturate", "Saturate", "Clamp to 0..1", lambda x: np.clip(x, 0.0, 1.0), ["clamp01", "limit"])
_unop("sqrt", "Sqrt", "Square root (0 below 0)", lambda x: np.sqrt(np.maximum(x, 0.0)), ["root", "square root"])
_unop("exp", "Exp", "e to the power x", lambda x: np.exp(np.minimum(x, 50.0)), ["exponential", "e"])
_unop("frac", "Frac", "The part after the decimal point, 0..1 (wraps)", lambda x: x - np.floor(x), ["fraction", "fract", "wrap", "repeat"])
_unop("floor", "Floor", "Round down", np.floor, ["round down", "int", "step"])
_unop("ceil", "Ceil", "Round up", np.ceil, ["round up", "ceiling"])
_unop("round", "Round", "Round to the nearest whole number", np.round, ["nearest", "int"])
_unop("sign", "Sign", "-1, 0 or 1", np.sign, ["signum", "direction"])

node("clamp", "Clamp", "Math", "Keep x between min and max",
     inputs=[I("x"), I("min", "any", 0.0), I("max", "any", 1.0)], outputs=[O("result", "same")],
     params=[P("min", "float", 0.0, step=0.01), P("max", "float", 1.0, step=0.01)], keywords=["limit", "range", "clip"],
     fn=lambda i, p, c, s: (np.minimum(np.maximum(i[0], i[1]), i[2]),))
node("power", "Power", "Math", "|base| to the power exp (like Unreal: the base is made positive)",
     inputs=[I("base"), I("exp", "any", 2.0)], outputs=[O("result", "same")],
     params=[P("exp", "float", 2.0, step=0.1)], keywords=["pow", "exponent", "gamma", "curve", "^"],
     fn=lambda i, p, c, s: (np.power(np.abs(i[0]), np.clip(i[1], -64.0, 64.0)),))
node("lerp", "Lerp", "Math", "Blend from A (alpha 0) to B (alpha 1)",
     inputs=[I("a", "any", 0.0), I("b", "any", 1.0), I("alpha", "any", 0.5)], outputs=[O("result", "same")],
     params=[P("a", "float", 0.0, step=0.01), P("b", "float", 1.0, step=0.01), P("alpha", "float", 0.5, step=0.01)],
     keywords=["mix", "blend", "linear interpolate", "interpolate", "fade"],
     fn=lambda i, p, c, s: (i[0] + (i[1] - i[0]) * i[2],))
node("step", "Step", "Math", "1 where x >= edge, else 0",
     inputs=[I("edge", "any", 0.5), I("x")], outputs=[O("result", "same")],
     params=[P("edge", "float", 0.5, step=0.01)], keywords=["threshold", "cutoff", "compare", ">="],
     fn=lambda i, p, c, s: (np.where(i[1] >= i[0], 1.0, 0.0),))
node("smoothstep", "Smoothstep", "Math", "0 below min, 1 above max, a smooth S-curve between",
     inputs=[I("min", "any", 0.0), I("max", "any", 1.0), I("x")], outputs=[O("result", "same")],
     params=[P("min", "float", 0.0, step=0.01), P("max", "float", 1.0, step=0.01)],
     keywords=["soft threshold", "ease", "s-curve", "fade"],
     fn=lambda i, p, c, s: (_smooth(_safe_div(i[2] - i[0], i[1] - i[0])),))


def _remap(i, p, c, s):
    t = _safe_div(i[0] - i[1], i[2] - i[1])
    if p["clamp"]:
        t = np.clip(t, 0, 1)
    return (i[3] + (i[4] - i[3]) * t,)


node("remap", "Remap", "Math", "Map x from in_min..in_max to out_min..out_max (optionally clamped)",
     inputs=[I("x"), I("in_min", "any", 0.0), I("in_max", "any", 1.0), I("out_min", "any", 0.0),
             I("out_max", "any", 1.0)], outputs=[O("result", "same")],
     params=[P("in_min", "float", 0.0, step=0.01), P("in_max", "float", 1.0, step=0.01),
             P("out_min", "float", 0.0, step=0.01), P("out_max", "float", 1.0, step=0.01), P("clamp", "bool", False)],
     keywords=["range", "map", "scale", "fit", "normalize"], fn=_remap)
def _if(i, p, c, s):
    cond = np.asarray(i[0] > i[1])
    return (np.where(cond[..., None] if p["_w"] > 1 else cond, i[2], i[3]),)


node("if", "If", "Math", "If a > b, then; otherwise else",
     inputs=[I("a", "float", 0.0), I("b", "float", 0.0), I("then", "any", 1.0), I("else", "any", 0.0)],
     outputs=[O("result", "same")], params=[P("b", "float", 0.0, step=0.01)],
     keywords=["compare", "branch", "condition", "greater", "select", "switch"],
     fn=_if)


# --- Trig & Waves
def _periodic(type, title, f):
    def fn(i, p, c, s):
        v = f(TAU * i[0] / (p["period"] if p["period"] else 1.0))
        return (0.5 + 0.5 * v if p["range"] == "0..1" else v,)
    node(type, title, "Trig & Waves", f"{title.lower()}(2pi x / period): one full wave every `period` units of x.",
         inputs=[I("x")], outputs=[O("result", "same")],
         params=[P("period", "float", 1.0, step=0.1), P("range", "enum", "-1..1", options=["-1..1", "0..1"])],
         keywords=["trig", "wave", "oscillate", "sin" if type == "sine" else "cos", "sine" if type == "sine" else "cosine"], fn=fn)


_periodic("sine", "Sin", np.sin)
_periodic("cosine", "Cos", np.cos)
node("atan2", "Atan2", "Trig & Waves", "The angle of (x, y), in turns 0..1 or radians -pi..pi",
     inputs=[I("y", "float", 0.0), I("x", "float", 1.0)], outputs=[O("angle")],
     params=[P("unit", "enum", "turns", options=["turns", "radians"])], keywords=["angle", "arctan", "polar", "direction"],
     fn=lambda i, p, c, s: ((np.mod(np.arctan2(i[0], i[1]) / TAU, 1.0) if p["unit"] == "turns" else np.arctan2(i[0], i[1])),))


def _wave(i, p, c, s):
    t = i[0] * i[1] + i[2]
    t = t - np.floor(t)
    shape, soft = p["shape"], max(p["softness"], 1e-4)
    if shape == "sine":
        v = 0.5 - 0.5 * np.cos(TAU * t)
    elif shape == "triangle":
        v = 1 - np.abs(2 * t - 1)
    elif shape == "saw":
        v = t * _smooth((1 - t) / soft)
    else:                                                # square: lit for `duty`, soft edges
        duty = p["duty"]
        dc = np.abs(np.mod(t - duty / 2 + 0.5, 1.0) - 0.5)  # distance to the middle of the lit part
        v = _smooth((duty / 2 - dc) / soft + 0.5)
    return (v,)


node("wave", "Wave", "Trig & Waves", "A repeating 0..1 wave of x (sine, triangle, saw or square) with "
     "frequency and phase. Unlinked x = time in seconds. softness rounds the saw/square edges.",
     inputs=[I("x", "float", 0.0, auto="time"), I("frequency", "float", 1.0), I("phase", "float", 0.0)],
     outputs=[O("result")],
     params=[P("shape", "enum", "sine", options=["sine", "triangle", "saw", "square"]),
             P("frequency", "float", 1.0, min=0, step=0.05), P("phase", "float", 0.0, step=0.05),
             P("duty", "float", 0.5, min=0, max=1, step=0.05), P("softness", "float", 0.2, min=0, max=0.5, step=0.01)],
     keywords=["oscillator", "lfo", "triangle", "saw", "square", "sine", "periodic"], fn=_wave)


def _pulse(i, p, c, s):
    t = i[0] * i[1] + i[2]
    t = t - np.floor(t)
    d = max(p["decay"], 1e-3)
    tail = math.exp(-1 / d)
    v = (np.exp(-t / d) - tail) / (1 - tail)
    return (v * _smooth(t / max(p["attack"], 1e-4)),)


node("pulse", "Pulse Train", "Trig & Waves", "A pulse every 1/frequency units of x: a quick rise (attack) "
     "and a fading tail (decay), both as fractions of the period. Feed it beats for a beat-synced pump; "
     "unlinked x = time in seconds.",
     inputs=[I("x", "float", 0.0, auto="time"), I("frequency", "float", 1.0), I("phase", "float", 0.0)],
     outputs=[O("result")],
     params=[P("frequency", "float", 1.0, min=0, step=0.05), P("phase", "float", 0.0, step=0.05),
             P("attack", "float", 0.25, min=0, max=1, step=0.01), P("decay", "float", 0.25, min=0.01, max=4, step=0.01)],
     keywords=["beat", "pump", "heartbeat", "envelope", "flash", "train"], fn=_pulse)


# --- Noise
def _seed_offset(seed):
    """A lattice offset per noise seed (0 = none, so old graphs look the same)."""
    if not seed:
        return 0.0
    return (_to01(_hash(np.array([[seed, j] for j in range(3)], np.int64), seed=4242)) - 0.5) * 2000.0


def _noise(i, p, c, s):
    pos = i[0] * np.asarray(i[1])[..., None] + _seed_offset(p["seed"])
    d = int(p["dims"][0])
    if p["kind"] == "voronoi":
        return (np.clip(_voronoi(pos, d, 0.9)[0], 0, 1),)
    return (_fbm(pos, d, p["octaves"], p["roughness"], p["kind"]),)


def _noise_cost(p):
    d = int(p["dims"][0])
    return 3 ** d if p["kind"] == "voronoi" else p["octaves"] * 2 ** d


node("noise", "Noise", "Noise", "Smooth noise 0..1 of a position (fbm: octaves of finer detail). Moves "
     "smoothly when its position does: pan it or put time in a coordinate to animate.",
     inputs=[I("position", "vec3", "coords"), I("scale", "float", 1.0)], outputs=[O("result")],
     params=[P("kind", "enum", "gradient", options=["value", "gradient", "voronoi"]),
             P("dims", "enum", "3D", options=["1D", "2D", "3D"]),
             P("octaves", "int", 3, min=1, max=6), P("scale", "float", 1.0, min=0, max=20, step=0.05),
             P("roughness", "float", 0.5, min=0, max=1, step=0.05), P("seed", "int", 0, min=0, max=9999)],
     keywords=["perlin", "fbm", "turbulence", "clouds", "random", "organic", "simplex", "seed"], fn=_noise,
     cost=_noise_cost)


def _voro(i, p, c, s):
    pos = i[0] * np.asarray(i[1])[..., None]
    return _voronoi(pos, int(p["dims"][0]), p["jitter"])


node("voronoi", "Voronoi", "Noise", "Cells: distance to the nearest cell point (F1, ~0..1), a random id "
     "0..1 per cell, and edge = distance to the cell border (F2-F1).",
     inputs=[I("position", "vec3", "coords"), I("scale", "float", 1.0)],
     outputs=[O("distance"), O("cell"), O("edge")],
     params=[P("dims", "enum", "3D", options=["2D", "3D"]), P("scale", "float", 1.0, min=0, max=20, step=0.05),
             P("jitter", "float", 0.9, min=0, max=1, step=0.05)],
     keywords=["cells", "worley", "cellular", "crackle", "tiles", "stained glass"], fn=_voro,
     cost=lambda p: 3 ** int(p["dims"][0]))


# The Video / Image node: media.py's library. engine.py sets MEDIA to a function id -> media.Clip or None; with
# none (tests, a server without the file) the node is black.
MEDIA = None


def _picture(c, p, s, pic, img, uv, zoom, turn):
    """The colours of a picture (pic.w x pic.h, pixels img) on this strip's LEDs, for Video / Image and NDI."""
    # x, y: from the picture's centre; w, h: the picture's size in the same unit
    if uv is not None:
        x, y, w, h = uv[..., 0] - 0.5 - p["offset_x"], uv[..., 1] - 0.5 - p["offset_y"], 1.0, 1.0
    elif p["mapping"] == "tubes":
        x, y, w, h = c.u - 0.5 - p["offset_x"], np.full(c.m, (c.tube + 0.5) / c.tubes - 0.5 - p["offset_y"]), 1.0, 1.0
    else:                                                # over the room's floor plan, in metres
        mid = (c.room_min + c.room_max) / 2
        x, y = c.pos[:, 0] - mid[0] - p["offset_x"], c.pos[:, 1] - mid[1] - p["offset_y"]
        w, h = max(float(c.room_size[0]), 0.1), max(float(c.room_size[1]), 0.1)
        if p["fit"] != "stretch":
            k = (max if p["fit"] == "cover" else min)(w / pic.w, h / pic.h)
            w, h = pic.w * k, pic.h * k
    a = np.asarray(turn, float) * (TAU / 360)
    zoom = np.maximum(np.asarray(zoom, float), 0.01)
    cs, sn = np.cos(a), np.sin(a)
    x, y = (x * cs + y * sn) / (w * zoom), (y * cs - x * sn) / (h * zoom)
    if p["flip"]:
        x = -x
    return np.broadcast_to(media.sample(img, x + 0.5, y + 0.5, p["edges"]), (c.m, 3)).astype(float)


def _follow(col, p, c, s):
    """`smooth`: every LED follows the picture with that time constant. -> the node's outputs"""
    if p["smooth"] > 0:
        old = s.get("v")
        if old is not None and old.shape == col.shape:
            col = old + (col - old) * (1 - math.exp(-c.dt / p["smooth"]))
        s["v"] = col
    return col, col @ (0.2126, 0.7152, 0.0722)


def _dark(c, s):
    s.clear()
    return np.zeros((c.m, 3)), np.zeros(c.m)


def _media(i, p, c, s):
    uv, seconds, zoom, turn = (i if "uv" in p["_active"] else [None] + i)
    clip = None
    try:
        clip = MEDIA(p["media"]) if MEDIA and p["media"] else None
    except Exception:
        pass
    if clip is None:
        return _dark(c, s)
    seconds = float(np.mean(seconds))
    if p["loop"] == "once" and seconds == c.time:        # plays from when it came on (a wired time is taken as it is)
        key = (p["media"], p["start"], p["speed"])
        if s.get("key") != key:
            s["key"], s["t0"] = key, seconds
        seconds -= s["t0"]
    seconds = seconds * p["speed"] + p["start"]
    if p["loop"] == "once" and p["speed"] < 0:
        seconds += clip.n / clip.fps
    try:
        img = clip.frame(seconds, p["loop"], p["blur"])
    except Exception:                                    # a read error: dark for now, tried again next frame
        return _dark(c, s)
    return _follow(_picture(c, p, s, clip, img, uv, zoom, turn), p, c, s)


def _picture_params(smooth):
    return [P("mapping", "enum", "room", options=["room", "tubes"]),
            P("fit", "enum", "cover", options=["cover", "contain", "stretch"]),
            P("scale", "float", 1.0, min=0.05, max=20, step=0.05), P("rotate", "float", 0.0, min=-360, max=360, step=5),
            P("offset_x", "float", 0.0, min=-50, max=50, step=0.05), P("offset_y", "float", 0.0, min=-50, max=50, step=0.05),
            P("flip", "bool", False), P("edges", "enum", "mirror", options=["mirror", "repeat", "black"]),
            P("blur", "float", 0.1, min=0, max=1, step=0.05), P("smooth", "float", smooth, min=0, max=5, step=0.05)]


node("media", "Video / Image", "Input", "A video or an image (mp4, mov, webm, gif, jpg, png...) laid over the "
     "room: every LED takes the colour of the picture where it hangs. mapping room = seen from above, the "
     "picture's width along x and its top at y = 0; tubes = the width runs along every tube and each tube is "
     "one row. A wired `uv` (0..1 across and down) replaces both. fit cover fills the room and crops, contain "
     "shows all of it. scale 2 = twice as large, rotate in degrees, offset in metres (tubes, uv: parts of the "
     "picture). loop blend fades the end into the start. `smooth` (seconds) softens cuts and flicker, `blur` "
     "softens the picture. `luminance` 0..1 is the picture's brightness, for colouring it yourself.",
     inputs=[I("uv", "vec2", None), I("time", "float", 0, auto="time"), I("scale", "float", 1.0), I("rotate", "float", 0.0)],
     outputs=[O("color", "color"), O("luminance")],
     params=[P("media", "media", ""), P("speed", "float", 1.0, min=-4, max=4, step=0.05),
             P("start", "float", 0.0, min=0, max=180, step=0.5),
             P("loop", "enum", "blend", options=["blend", "bounce", "cut", "once"]), *_picture_params(0.3)],
     keywords=["video", "image", "texture", "mp4", "gif", "picture", "photo", "film", "movie", "png", "jpg", "sample",
               "map", "media", "file", "upload"],
     fn=_media, stateful=True, per_led=True, cost=8)


# The NDI node: ndi.py. engine.py sets NDI to a function name -> ndi.Live (the newest picture) or None.
NDI = None


def _ndi(i, p, c, s):
    uv, zoom, turn = (i if "uv" in p["_active"] else [None] + i)
    pic = None
    try:
        pic = NDI(p["source"]) if NDI and p["source"] else None
    except Exception:
        pass
    if pic is None:                                      # not connected: fades to black
        return _follow(np.zeros((c.m, 3)), p, c, s)
    return _follow(_picture(c, p, s, pic, media.soften(pic, p["blur"]), uv, zoom, turn), p, c, s)


node("ndi", "NDI", "Input", "Live video from the network: any NDI source (Resolume, TouchDesigner, OBS, a phone, a "
     "camera), laid over the room like Video / Image, with the same settings. It takes the source's low-bandwidth "
     "stream and shows each frame as it arrives. `smooth` (seconds) softens cuts and flicker. Black until the "
     "source is there, and 3 s after it goes away.",
     inputs=[I("uv", "vec2", None), I("scale", "float", 1.0), I("rotate", "float", 0.0)],
     outputs=[O("color", "color"), O("luminance")], params=[P("source", "ndi", ""), *_picture_params(0.15)],
     keywords=["live", "video", "stream", "network", "resolume", "touchdesigner", "obs", "camera", "screen", "texture", "vj"],
     fn=_ndi, stateful=True, per_led=True, cost=6)


def _hashnode(i, p, c, s):
    v = np.asarray(i[0], float) * p["scale"]
    if p["_sizes"][0] == 1:
        v = v[..., None]
    return (_to01(_hash(np.floor(np.nan_to_num(v)).astype(np.int64), seed=p["seed"] + 1)),)


node("hash", "Hash", "Noise", "A random 0..1 that stays the same for the same input: floor(value x "
     "scale) picks the cell. E.g. coordinates = random per patch, floor of beats = new random every beat.",
     inputs=[I("value", "any", "coords")], outputs=[O("result")],
     params=[P("scale", "float", 1.0, step=0.05), P("seed", "int", 0, min=0, max=9999)],
     keywords=["random", "per cell", "white noise", "dither"], fn=_hashnode, widen=False)
node("random", "Random per LED", "Noise", "A fixed random 0..1 for every LED (different on every tube).",
     outputs=[O("result")], params=[P("seed", "int", 0, min=0, max=9999)],
     keywords=["random", "per led", "sparkle", "dither", "hash"],
     fn=lambda i, p, c, s: (_to01(_hash(np.stack([c.index.astype(np.int64), np.full(len(c.index), c.tube, np.int64)], -1),
                                         seed=p["seed"] + 5000)),), per_led=True)

# --- Colour
node("hsv_to_rgb", "HSV to RGB", "Colour", "A colour from hue (turns, wraps), saturation and value.",
     inputs=[I("h", "float", 0.0), I("s", "float", 1.0), I("v", "float", 1.0)], outputs=[O("color", "color")],
     params=[P("h", "float", 0.0, step=0.01), P("s", "float", 1.0, min=0, max=1, step=0.01), P("v", "float", 1.0, step=0.01)],
     keywords=["hue", "saturation", "value", "rainbow", "hsv", "color"],
     fn=lambda i, p, c, s: (_hsv2rgb(i[0], i[1], i[2]),))
node("rgb_to_hsv", "RGB to HSV", "Colour", "Split a colour into hue (0..1), saturation and value.",
     inputs=[I("color", "color", [1.0, 1.0, 1.0])], outputs=[O("h"), O("s"), O("v")],
     keywords=["hue", "saturation", "value", "hsv"], fn=lambda i, p, c, s: _rgb2hsv(i[0]))
node("desaturate", "Desaturate", "Colour", "Fade a colour towards grey (amount 0..1).",
     inputs=[I("color", "color", [1.0, 0.5, 0.25]), I("amount", "float", 1.0)], outputs=[O("color", "color")],
     params=[P("amount", "float", 1.0, min=0, max=1, step=0.01)], keywords=["grey", "gray", "saturation", "mono", "pastel"],
     fn=lambda i, p, c, s: (i[0] + ((i[0] @ np.array([0.2126, 0.7152, 0.0722]))[..., None] - i[0]) * np.asarray(i[1])[..., None],))


def _hue_shift(i, p, c, s):
    h, sat, v = _rgb2hsv(i[0])
    return (_hsv2rgb(h + i[1], sat, v),)


node("hue_shift", "Hue Shift", "Colour", "Turn a colour's hue by `shift` turns (0.5 = opposite colour).",
     inputs=[I("color", "color", [1.0, 0.5, 0.25]), I("shift", "float", 0.0)], outputs=[O("color", "color")],
     params=[P("shift", "float", 0.0, step=0.01)], keywords=["hue", "rotate", "tint", "colour wheel"], fn=_hue_shift)


def _gradient(i, p, c, s):
    k = p["count"]
    stops = sorted(range(k), key=lambda j: p[f"pos{j + 1}"])
    x = np.asarray(i[0], float)[..., None]
    out = i[1 + stops[0]]
    for a, b in zip(stops, stops[1:]):
        pa, pb = p[f"pos{a + 1}"], p[f"pos{b + 1}"]
        t = np.clip(_safe_div(x - pa, pb - pa) if pb > pa else np.where(x >= pb, 1.0, 0.0), 0, 1)
        if p["smooth"]:
            t = t * t * (3 - 2 * t)
        out = out + (i[1 + b] - out) * t
    return (out,)


node("gradient", "Gradient", "Colour", "A colour ramp: x picks a colour between 2-4 stops (colours and "
     "positions 0..1). The colours can be wired (e.g. album colours).",
     inputs=[I("x", "float", 0.0)] + [I(f"color{j}", "color", d) for j, d in
                                      zip((1, 2, 3, 4), ([0, 0, 0], [1, .4, 0], [1, .9, .6], [1, 1, 1]))],
     outputs=[O("color", "color")],
     params=[P("count", "int", 3, min=2, max=4), P("color1", "color", "#000000"), P("color2", "color", "#ff6600"),
             P("color3", "color", "#ffe699"), P("color4", "color", "#ffffff"),
             P("pos1", "float", 0.0, min=0, max=1, step=0.01), P("pos2", "float", 0.5, min=0, max=1, step=0.01),
             P("pos3", "float", 1.0, min=0, max=1, step=0.01), P("pos4", "float", 1.0, min=0, max=1, step=0.01),
             P("smooth", "bool", True)],
     keywords=["ramp", "color ramp", "lut", "map", "heat", "colour ramp"], fn=_gradient)
node("brightness_contrast", "Brightness/Contrast", "Colour", "Contrast around mid-grey, then brightness "
     "as a multiplier.", inputs=[I("color", "color", [1.0, 1.0, 1.0]), I("brightness", "float", 1.0), I("contrast", "float", 1.0)],
     outputs=[O("color", "color")],
     params=[P("brightness", "float", 1.0, min=0, step=0.01), P("contrast", "float", 1.0, min=0, step=0.01)],
     keywords=["levels", "exposure", "gain", "dim", "intensity"],
     fn=lambda i, p, c, s: (np.maximum((i[0] - 0.5) * np.asarray(i[2])[..., None] + 0.5, 0) * np.asarray(i[1])[..., None],))


# --- Vector
def _append_rule(sizes, w, p):
    n = sizes[0] + sizes[1]
    if n > 3:
        raise _TypeProblem(f"a {_tname(sizes[0])} plus a {_tname(sizes[1])} has {n} components; vectors have at most 3")
    return [_tname(n)]


def _append(i, p, c, s):
    a, b = (np.asarray(v, float) for v in i)
    sa, sb = p["_sizes"]
    A = a if sa > 1 else a[..., None]
    B = b if sb > 1 else b[..., None]
    lead = np.broadcast_shapes(A.shape[:-1], B.shape[:-1])
    return (np.concatenate([np.broadcast_to(A, lead + (sa,)), np.broadcast_to(B, lead + (sb,))], -1),)


node("append", "Append", "Vector", "Join two values into a bigger vector: float + float = vec2, vec2 + "
     "float = vec3.", inputs=[I("a", "any", 0.0), I("b", "any", 0.0)], outputs=[O("result", "any")],
     keywords=["combine", "join", "concat", "merge", "extend"], fn=_append, widen=False, out_rule=_append_rule)


def _mask_comps(p):
    return [j for j, k in enumerate("xyz") if p[k]]


def _mask_rule(sizes, w, p):
    comps = _mask_comps(p)
    if not comps:
        raise _TypeProblem("pick at least one of x, y, z")
    if sizes[0] > 1 and max(comps) >= sizes[0]:
        raise _TypeProblem(f"the input is a {_tname(sizes[0])}, it has no {'xyz'[max(comps)]}")
    return [_tname(len(comps))]


def _mask(i, p, c, s):
    comps = _mask_comps(p)
    v = np.asarray(i[0], float)
    if p["_sizes"][0] == 1:
        return (v if len(comps) == 1 else v[..., None] * ONES[len(comps)],)
    return (v[..., comps[0]] if len(comps) == 1 else v[..., comps],)


node("mask", "Mask", "Vector", "Keep some components of a vector (e.g. x and y of the coordinates).",
     inputs=[I("vector", "any", [0.0, 0.0, 0.0])], outputs=[O("result", "any")],
     params=[P("x", "bool", True), P("y", "bool", True), P("z", "bool", False)],
     keywords=["component", "swizzle", "channel", "xy", "pick"], fn=_mask, widen=False, out_rule=_mask_rule)


def _break(i, p, c, s):
    v = np.asarray(i[0], float)
    sz = p["_sizes"][0]
    if sz == 1:
        return v, v, v
    return v[..., 0], v[..., 1], (v[..., 2] if sz > 2 else np.zeros_like(v[..., 0]))


node("break", "Break", "Vector", "Split a vector (or colour) into x, y, z (r, g, b).",
     inputs=[I("vector", "any", [0.0, 0.0, 0.0])], outputs=[O("x"), O("y"), O("z")],
     keywords=["split", "components", "rgb", "channels", "separate"], fn=_break, widen=False)


def _make_vector(i, p, c, s):
    x, y, z = np.broadcast_arrays(*(np.asarray(v, float) for v in i))
    return (np.stack([x, y, z], -1),)


node("make_vector", "Make Vector", "Vector", "Build a vector from three numbers x, y, z (the opposite of "
     "Break). Wire numbers in or type them.",
     inputs=[I("x", "float", 0.0), I("y", "float", 0.0), I("z", "float", 0.0)], outputs=[O("vector", "vec3")],
     params=[P("x", "float", 0.0, step=0.01), P("y", "float", 0.0, step=0.01), P("z", "float", 0.0, step=0.01)],
     keywords=["make", "build", "compose", "vec3", "xyz", "float3", "combine"], fn=_make_vector, widen=False)
node("dot", "Dot", "Vector", "Dot product of A and B", inputs=[I("a", "any", [1.0, 0.0, 0.0]), I("b", "any", [1.0, 0.0, 0.0])],
     outputs=[O("result")], keywords=["dot product", "project", "direction"],
     fn=lambda i, p, c, s: ((i[0] * i[1]).sum(-1) if p["_w"] > 1 else i[0] * i[1],))
node("length", "Length", "Vector", "How long a vector is", inputs=[I("vector", "any", [1.0, 0.0, 0.0])],
     outputs=[O("result")], keywords=["magnitude", "norm", "size"],
     fn=lambda i, p, c, s: (_length(i[0], p["_w"]),))
node("normalize", "Normalize", "Vector", "The vector scaled to length 1", inputs=[I("vector", "any", [1.0, 0.0, 0.0])],
     outputs=[O("result", "same")], keywords=["unit", "direction"],
     fn=lambda i, p, c, s: (_safe_div(i[0], _length(i[0], p["_w"])[..., None] if p["_w"] > 1 else np.abs(i[0])),))
node("distance", "Distance", "Vector", "Distance between A and B",
     inputs=[I("a", "any", "coords"), I("b", "any", [0.0, 0.0, 0.0])], outputs=[O("result")],
     keywords=["length", "between", "radius"], fn=lambda i, p, c, s: (_length(i[0] - i[1], p["_w"]),))


def _rotate(i, p, c, s):
    v = np.asarray(i[0], float)
    if p["_w"] == 1:
        return (v,)
    a = np.asarray(i[1]) * TAU
    ca, sa = np.cos(a), np.sin(a)
    x, y = v[..., 0] - i[2][..., 0], v[..., 1] - i[2][..., 1]
    xr, yr = x * ca - y * sa + i[2][..., 0], x * sa + y * ca + i[2][..., 1]
    parts = [xr, yr] + ([v[..., 2]] if p["_w"] == 3 else [])
    lead = np.broadcast_shapes(*(q.shape for q in parts))
    return (np.stack([np.broadcast_to(q, lead) for q in parts], -1),)


node("rotate_2d", "Rotate 2D", "Vector", "Rotate a position around `centre` (default the origin) in the "
     "x/y plane by `angle` turns; z is kept.",
     inputs=[I("position", "any", "coords"), I("angle", "float", 0.0), I("centre", "vec2", [0.0, 0.0])],
     outputs=[O("result", "same")], params=[P("angle", "float", 0.0, step=0.01)],
     keywords=["rotate", "turn", "spin", "twist"], fn=_rotate)


def _panner(i, p, c, s):
    w = p["_w"]
    spd = np.asarray(i[1], float)
    spd = spd[..., 0] if w == 1 else spd[..., :w]
    t = np.asarray(i[2], float)
    return (i[0] + spd * (t[..., None] if w > 1 else t),)


node("panner", "Panner", "Vector", "Slide coordinates: coords + speed x time (metres or UV units a "
     "second). Unlinked time = the effect's clock.",
     inputs=[I("coords", "any", "coords"), I("speed", "vec3", [0.3, 0.0, 0.0]), I("time", "float", 0.0, auto="time")],
     outputs=[O("result", "same")], params=[P("speed", "vec3", [0.3, 0.0, 0.0])],
     keywords=["scroll", "move", "offset", "slide", "drift", "pan"], fn=_panner)


# --- Utility
def _trail(i, p, c, s):
    v = np.asarray(i[0], float)
    prev = s.get("v")
    if prev is not None and np.broadcast_shapes(prev.shape, v.shape) == v.shape:
        v = np.maximum(v, prev * math.exp(-c.dt * LN10 / max(p["decay"], 0.02)))
    s["v"] = v
    return (v,)


node("trail", "Trail", "Utility", "Leaves a fading tail: every LED keeps the brightest of its new value "
     "and its old value fading out over `decay` seconds (to 10 %). Put it after a moving shape.",
     inputs=[I("value", "any", 0.0)], outputs=[O("result", "same")],
     params=[P("decay", "float", 0.6, min=0.02, max=10, step=0.05)],
     keywords=["tail", "afterglow", "persistence", "echo", "decay", "smear"], fn=_trail, stateful=True)


def _smoothnode(i, p, c, s):
    x = np.asarray(i[0], float)
    y = s.get("v")
    if y is None or np.broadcast_shapes(y.shape, x.shape) != x.shape:
        y = x
    else:
        ku = 1 - math.exp(-c.dt / max(p["rise"], 1e-3))
        kd = 1 - math.exp(-c.dt / max(p["fall"], 1e-3))
        y = y + (x - y) * np.where(x > y, ku, kd)
    s["v"] = y
    return (y,)


node("smooth", "Smooth", "Utility", "Follows its input slowly: it takes about `rise` seconds to go up and "
     "`fall` seconds to come down. Calms jumpy music values.",
     inputs=[I("value", "any", 0.0)], outputs=[O("result", "same")],
     params=[P("rise", "float", 0.1, min=0, max=10, step=0.05), P("fall", "float", 0.4, min=0, max=10, step=0.05)],
     keywords=["lag", "filter", "ease", "damp", "follow", "low pass", "slew"], fn=_smoothnode, stateful=True)


def _ring(i, p, c, s):
    r = np.asarray(i[1], float)
    x = r - np.asarray(i[0], float)                          # > 0: inside the ring (behind its edge)
    w, tail = max(p["width"], 1e-3), max(p["tail"], 1e-3)
    born = np.clip(r / w, 0.0, 1.0)                          # a ring smaller than its edge emerges softly
    born = born * born * (3 - 2 * born)                      # (radius 0 = dark, so a fresh ripple never pops on)
    return (born * np.where(x < 0, np.exp(-(x / w) ** 2), np.exp(-np.maximum(x, 0) / tail)),)


node("ring", "Ring", "Utility", "A soft ring at `radius` (metres when fed a world distance): a soft outer "
     "edge `width` wide and a tail fading inwards. Unlinked distance = metres from the origin. Grow the "
     "radius over time for ripples; below one `width` it fades in, so radius 0 is dark.",
     inputs=[I("distance", "float", 0.0, auto="distance"), I("radius", "float", 1.0)], outputs=[O("ring")],
     params=[P("radius", "float", 1.0, step=0.05), P("width", "float", 0.3, min=0, max=5, step=0.05),
             P("tail", "float", 0.7, min=0, max=5, step=0.05)],
     keywords=["ripple", "wave", "circle", "front", "shockwave", "band"], fn=_ring)
node("reroute", "Reroute", "Utility", "Passes its input through (tidies up wires).",
     inputs=[I("value", "any", 0.0)], outputs=[O("result", "same")], keywords=["dot", "wire", "pass"],
     fn=lambda i, p, c, s: (i[0],), compact=True)


def _fits(prev, x):
    """Can the remembered value `prev` carry on with the new value `x` (same or broadcastable shape)?"""
    try:
        return prev is not None and np.broadcast_shapes(np.shape(prev), np.shape(x)) == np.shape(x)
    except ValueError:
        return False


def _resume(prev, shape, init):
    """The remembered value broadcast to this frame's shape, or init when it doesn't fit (first frame,
    or the graph changed shape)."""
    if _fits(prev, np.zeros(shape)):
        return np.broadcast_to(prev, shape)
    return np.array(np.broadcast_to(init, shape), float)


def _slew(i, p, c, s):
    x = np.asarray(i[0], float)
    up, down = (np.asarray(np.maximum(v, 0.0) * c.dt, float) for v in (i[1], i[2]))
    if p["_w"] > 1:                                      # a per-LED rate meets a vector value
        up, down = (v[..., None] if v.ndim else v for v in (up, down))
    shape = np.broadcast_shapes(x.shape, up.shape, down.shape)
    first = not _fits(s.get("v"), np.zeros(shape))
    y = _resume(s.get("v"), shape, x)
    if not first:
        y = y + np.clip(x - y, -down, up)
    s["v"] = y
    return (y,)


node("slew_limit", "Slew Limit", "Utility", "Follows its input but moves at most `rise` units a second up "
     "and `fall` units a second down: no jumps, ever (rise 2.5 = 0 to full in 0.4 s).",
     inputs=[I("value", "any", 0.0), I("rise", "float", 2.5), I("fall", "float", 2.5)],
     outputs=[O("result", "same")],
     params=[P("rise", "float", 2.5, min=0, step=0.1), P("fall", "float", 2.5, min=0, step=0.1)],
     keywords=["slew", "rate limit", "lag", "smooth", "ramp", "no jumps", "calm"], fn=_slew, stateful=True)


def _edges(s, trig):
    """Where trig crossed above 0.5 since the last frame (per element)."""
    trig = np.asarray(trig, float)
    on = trig > 0.5
    prev = s.get("on")
    if not _fits(prev, on):
        prev = np.zeros_like(on)
    s["on"] = on
    return on & ~np.asarray(prev, bool)


def _envelope(i, p, c, s):
    edge = _edges(s, i[0])
    age, start = s.get("age"), s.get("start")
    if not _fits(age, edge):
        age, start = np.full(edge.shape, 1e6), np.zeros(edge.shape)
    age = np.broadcast_to(age, edge.shape) + c.dt
    start = np.broadcast_to(start, edge.shape)
    attack, decay = max(float(p["attack"]), 0.0), max(float(p["decay"]), 1e-3)
    env = _env_value(age, start, attack, decay, smooth_fall=True)
    start, age = np.where(edge, env if attack > 0 else 0.0, start), np.where(edge, 0.0, age)
    env = np.where(edge, start if attack > 0 else 1.0, env)
    s["age"], s["start"] = age, start
    return (env,)


node("envelope", "Envelope", "Utility", "Each time `trigger` goes above 0.5 it rises smoothly to 1 over "
     "`attack` seconds, then falls smoothly back to 0 over `decay` seconds. Works per LED too.",
     inputs=[I("trigger", "float", 0.0)], outputs=[O("envelope")],
     params=[P("attack", "float", 0.15, min=0, max=4, step=0.01), P("decay", "float", 0.8, min=0.01, max=10, step=0.05)],
     keywords=["adsr", "attack", "decay", "trigger", "gate", "flash", "pulse", "one shot"], fn=_envelope, stateful=True)


def _sample_hold(i, p, c, s):
    v = np.asarray(i[0], float)
    edge = _edges(s, i[1])
    if p["_sizes"][0] > 1:
        edge = edge[..., None]
    shape = np.broadcast_shapes(v.shape, edge.shape)
    held = np.where(edge, v, _resume(s.get("v"), shape, v))
    s["v"] = held
    return (held,)


node("sample_hold", "Sample & Hold", "Utility", "Keeps the value it saw the last time `trigger` went above "
     "0.5 (e.g. a new random colour on every beat, held until the next).",
     inputs=[I("value", "any", 0.0), I("trigger", "float", 0.0)], outputs=[O("result", "same")],
     keywords=["hold", "latch", "freeze", "sample", "snapshot", "remember", "trigger"], fn=_sample_hold,
     stateful=True, widen=False)


def _switch(i, p, c, s):
    k = np.clip(np.floor(np.nan_to_num(np.asarray(i[0], float))), 0, 3)
    if p["_w"] > 1:
        k = k[..., None]
    out = i[1]
    for j in (1, 2, 3):
        out = np.where(k == j, i[1 + j], out)
    return (out,)


node("switch", "Switch", "Utility", "Picks one of four inputs: floor(index) 0..3 (clamped).",
     inputs=[I("index", "float", 0.0)] + [I(f"in{j}", "any", 0.0) for j in range(4)],
     outputs=[O("result", "same")], params=[P("index", "float", 0.0, min=0, max=3, step=1)],
     keywords=["select", "choose", "pick", "case", "index", "multiplexer", "mux"], fn=_switch)


# --- Output
def _output(i, p, c, s):
    col = np.asarray(i[0], float) * np.asarray(i[1], float)[..., None]
    col = np.broadcast_to(col, (c.m, 3))
    out = np.clip(np.nan_to_num(col, nan=0.0, posinf=16.0, neginf=0.0), 0.0, 16.0)
    gid = p.get("group")
    if gid:                                              # only that group's LEDs light (an unknown id: none)
        m = c.groups.get(gid)
        out = out * m[:, None] if m is not None else np.zeros_like(out)
    return (out,)


node("output", "Output", "Output", "Every LED gets color x brightness. space decides what Coordinates "
     "means (world = metres from the origin, UV = along the tube); origin is the room centre at the "
     "ceiling or a custom point (origin_xyz, room metres). group: empty = every LED, else only that "
     "group's LEDs light and the rest stays dark.",
     inputs=[I("color", "color", [1.0, 1.0, 1.0]), I("brightness", "float", 1.0)],
     params=[P("space", "enum", "world", options=["uv", "world"]),
             P("origin", "enum", "room-centre", options=["room-centre", "custom"]),
             P("origin_xyz", "vec3", [0.0, 0.0, 0.0]), P("group", "group", "")],
     keywords=["result", "final", "material", "led"], fn=_output)


AIM_FAR = 1000.0


def _aim(i, p, c, s):
    """(m, 4): the point, metres from the origin, and how much."""
    at = np.broadcast_to(np.nan_to_num(np.asarray(i[0], float), nan=0.0, posinf=AIM_FAR, neginf=-AIM_FAR), (c.m, 3))
    k = np.broadcast_to(np.nan_to_num(np.asarray(i[1], float), nan=0.0, posinf=1.0, neginf=0.0), (c.m,))
    return (np.concatenate([np.clip(at, -AIM_FAR, AIM_FAR), np.clip(k, 0.0, 1.0)[:, None]], 1),)


node("aim", "Aim", "Output", "Points moving heads at a place: point is metres from the origin, as Position gives it, and "
     "amount is how much (0 = the way the head normally points, 1 = at the point). It is worked out once per head, with the head's own "
     "place as the position. Only heads with \"Effects may aim this head\" on in the Patch follow it, and looks and the "
     "programmer win over it.",
     inputs=[I("point", "vec3", [0.0, 0.0, 2.5]), I("amount", "float", 1.0)],
     keywords=["pan", "tilt", "moving head", "beam", "follow", "position"], fn=_aim)


# ------------------------------------------------------------------ code ----
CODE_SOURCE = """float3 main(float3 pos, float time, float speed = 1.0)
{
    float wave = sin(pos.x * 2.0 - time * speed) * 0.5 + 0.5;
    return palette(0.5 * wave) * smoothstep(0.2, 0.8, wave);
}
"""


def _code_fn(code):
    names = [x["name"] for x in code.inputs]

    def run(i, p, c, s):
        if len(i) < len(names):                          # unwired pos, time...: the built-in value
            given = dict(zip(p["_active"], i))
            i = [given[n] if n in given else hlsl.BUILTINS[n][1](c) for n in names]
        return code.run(i, c)
    return run


@functools.lru_cache(maxsize=64)
def _code_def(source):
    """A Code node's definition: its pins come from the code's main function. Raises hlsl.CodeError."""
    code = hlsl.compile_code(source)
    return {**NODE_DEFS["code"],
            "inputs": [I(x["name"], x["type"], None, x["name"]) if x["auto"] else I(x["name"], x["type"], x["default"])
                       for x in code.inputs],
            "outputs": [dict(o) for o in code.outputs],
            "params": NODE_DEFS["code"]["params"][:1] + [
                P(x["name"], x["type"], x["default"]) for x in code.inputs if not x["auto"] and x["type"] != "vec2"],
            "fn": _code_fn(code), "dynamic": code.dynamic, "per_led": code.per_led,
            "cost": code.cost_leds, "flat_cost": code.cost_steps, "work": code.work}


node("code", "Code", "Utility", "A function written in HLSL. The parameters of main are the inputs; what it returns "
     "is the output.",
     params=[P("source", "code", CODE_SOURCE)],
     keywords=["hlsl", "custom", "shader", "script", "function", "expression", "glsl", "program"], widen=False)
NODE_DEFS["code"].update(_code_def(CODE_SOURCE))


def schema():
    """The node schema served by GET /api/nodes (docs/node-graph.md)."""
    nodes = []
    for d in NODE_DEFS.values():
        nodes.append({
            "type": d["type"], "title": d["title"], "category": d["category"], "description": d["description"],
            "keywords": list(d["keywords"]),
            "inputs": [dict(x) for x in d["inputs"]],
            "outputs": [dict(x) for x in d["outputs"]],
            "params": [dict(x) for x in d["params"]],
            "stateful": d["stateful"],
        })
        if d["variadic"]:
            nodes[-1]["variadic"] = dict(d["variadic"])
        if HOTKEYS.get(d["type"]):
            nodes[-1]["hotkey"] = HOTKEYS[d["type"]]
        if d["compact"]:
            nodes[-1]["compact"] = True
    return {"version": VERSION, "categories": list(CATEGORIES), "types": json.loads(json.dumps(TYPES)), "nodes": nodes}


# ------------------------------------------------------------------ validation ----
_HEX = re.compile(r"#?([0-9a-fA-F]{6}|[0-9a-fA-F]{3})")    # used with fullmatch (no trailing newline)


def _num(v):
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return False
    try:
        return math.isfinite(v)
    except OverflowError:                                # an int too big for a float (400 digits)
        return False


def _check_param(pd, v):
    """None if ok, else a message."""
    t = pd["type"]
    if t in ("float", "int"):
        if not _num(v):
            return "must be a number"
        if t == "int" and float(v) != int(v):
            return "must be a whole number"
        if "min" in pd and v < pd["min"] or "max" in pd and v > pd["max"]:
            return f"must be between {pd.get('min', '-inf')} and {pd.get('max', 'inf')}"
    elif t == "bool":
        if not isinstance(v, bool) and v not in (0, 1):
            return "must be true or false"
    elif t == "enum":
        if v not in pd["options"]:
            return "must be one of " + ", ".join(pd["options"])
    elif t == "color":
        if not isinstance(v, str) or not _HEX.fullmatch(v):
            return "must be a colour like #ff8040"
    elif t == "vec3":
        if not isinstance(v, (list, tuple)) or len(v) != 3 or not all(_num(x) for x in v):
            return "must be three numbers"
    elif t == "string":
        if not isinstance(v, str) or len(v) > 80:
            return "must be a short text"
    elif t == "group":
        if not isinstance(v, str) or len(v) > 60 or not GROUP_RE.fullmatch(v):
            return "must be a group id: up to 60 letters, digits, _ . : or - (empty = all LEDs)"
    elif t == "ndi":
        if not ndi.name_ok(v):
            return "must be the name of an NDI source (GET /api/ndi; empty = none)"
    elif t == "media":
        if not isinstance(v, str) or v and not media.ID_RE.fullmatch(v):
            return "must be a video or image id like m-0123456789abcdef (GET /api/media; empty = none)"
    elif t == "code":
        if not isinstance(v, str) or len(v) > hlsl.MAX_SOURCE:
            return f"must be text of at most {hlsl.MAX_SOURCE} characters"
    elif t == "control":
        if not isinstance(v, str) or len(v) > 60 or not CONTROL_RE.fullmatch(v):
            return "must be a control id: up to 60 letters, digits, _ . : or - (empty = none)"
    elif t == "gesture":
        import hands
        if not isinstance(v, str) or v and not hands.gesture_ok(v):
            return ("must be a gesture: " + ", ".join(hands.BUILTIN) + ", a trained one (g:<id>), none or empty")
    return None


def _param_value(pd, v):
    t = pd["type"]
    if t == "float":
        return float(v)
    if t == "int":
        return int(v)
    if t == "bool":
        return bool(v)
    if t == "color":
        return _hex(v)
    if t == "vec3":
        return [float(x) for x in v]
    return v


def _label(n, d=None):
    d = d or NODE_DEFS.get(n.get("type"))
    return f"{d['title']} ({n['id']})" if d else str(n.get("id"))


def _analyse(graph):
    """Check a graph and work out every pin's type. Returns (errors, info)."""
    errs = []

    def err(node, msg):
        errs.append({"node": node, "message": msg})

    if not isinstance(graph, dict):
        err(None, "the graph must be an object with nodes and links")
        return errs, None
    v = graph.get("version", VERSION)
    if isinstance(v, bool) or not isinstance(v, int) or v < 1:
        err(None, "the graph's version must be a whole number (1)")
        return errs, None
    if v > VERSION:
        err(None, f"this graph was made by a newer version of Lightshaders (graph version {v}; this one reads up to "
                  f"version {VERSION}): update Lightshaders to open it")
        return errs, None
    nodes, links = graph.get("nodes"), graph.get("links", [])
    if not isinstance(nodes, list):
        err(None, "the graph has no list of nodes")
        return errs, None
    if not isinstance(links, list):
        err(None, "links must be a list")
        links = []
    if len(nodes) > MAX_NODES:
        err(None, f"too many nodes: {len(nodes)} (at most {MAX_NODES})")
    if len(links) > MAX_LINKS:
        err(None, f"too many links: {len(links)} (at most {MAX_LINKS})")
    if errs:
        return errs, None

    by_id, params, defs = {}, {}, {}                     # defs: a Code node's pins are its own
    codes = work = 0
    for k, n in enumerate(nodes):
        if not isinstance(n, dict):
            err(None, f"node #{k + 1} is not an object")
            continue
        nid = n.get("id")
        if not isinstance(nid, str) or not nid:
            err(None, f"node #{k + 1} has no id")
            continue
        if not ID_RE.fullmatch(nid):
            err(None, f"node #{k + 1}: ids are 1-40 letters, digits, - or _ (not '{nid[:40]}')")
            continue
        if nid in by_id:
            err(nid, f"two nodes share the id '{nid}'")
            continue
        ntype = n.get("type")
        d = NODE_DEFS.get(ntype) if isinstance(ntype, str) else None
        if d is None:
            err(nid, f"unknown node type '{str(ntype)[:40]}'")
            continue
        by_id[nid] = n
        raw = n.get("params")
        raw = {} if raw is None else raw
        if not isinstance(raw, dict):
            err(nid, f"{_label(n)}: params must be an object")
            raw = {}
        if ntype == "code":
            source = raw.get("source", CODE_SOURCE)
            codes += 1
            msg = _check_param(d["params"][0], source)
            if codes > MAX_CODES or work > CODE_WORK:
                if codes <= MAX_CODES:
                    err(nid, f"{_label(n)}: the Code nodes before this one take too long to compile: use fewer rounds")
                elif codes == MAX_CODES + 1:
                    err(nid, f"a graph can have at most {MAX_CODES} Code nodes")
                defs[nid], params[nid] = None, {}
                continue
            try:
                d = None if msg else _code_def(source)
                work += d["work"] if d else 0
            except hlsl.CodeError as e:
                d, msg = None, str(e)
                work += e.work
                errs.append({"node": nid, "message": f"{_label(n)}: {msg}", "line": e.line, "col": e.col})
            else:
                if msg:
                    err(nid, f"{_label(n)}: source {msg}")
        defs[nid] = d
        if d is None:                                    # code that doesn't compile: its pins are unknown
            params[nid] = {}
            continue
        P_ = {}
        for pd in d["params"]:
            v = raw.get(pd["name"], pd["default"])
            msg = _check_param(pd, v)
            if msg:
                err(nid, f"{_label(n)}: {pd['name']} {msg}")
                v = pd["default"]
            P_[pd["name"]] = _param_value(pd, v)
        params[nid] = P_
    outs = [nid for nid, n in by_id.items() if n["type"] == "output"]
    if not outs:
        err(None, "the graph needs an Output node")
    elif len(outs) > 1:
        for nid in outs[1:]:
            err(nid, "there can only be one Output node")
    aims = [nid for nid, n in by_id.items() if n["type"] == "aim"]
    for nid in aims[1:]:
        err(nid, "there can only be one Aim node")

    src = {}                                             # (to node, input) -> (from node, output)
    for k, l in enumerate(links):
        try:
            (fn_, fp), (tn, tp) = l["from"], l["to"]
            if not all(isinstance(v, str) for v in (fn_, fp, tn, tp)):
                raise TypeError
        except (TypeError, KeyError, ValueError):
            err(None, f"link #{k + 1} must look like {{from: [node, output], to: [node, input]}}")
            continue
        if fn_ not in by_id or tn not in by_id:
            missing = fn_ if fn_ not in by_id else tn
            err(tn if tn in by_id else None, f"a link goes to or from a node that doesn't exist ('{missing}')")
            continue
        fd, td = defs[fn_], defs[tn]
        if fd is None or td is None:
            continue
        if fp not in [o["name"] for o in fd["outputs"]]:
            err(fn_, f"{_label(by_id[fn_])} has no output '{fp}'"
                + (f" (outputs: {', '.join(o['name'] for o in fd['outputs'])})" if fd["outputs"] else ""))
            continue
        if tp not in [x["name"] for x in td["inputs"]]:
            err(tn, f"{_label(by_id[tn])} has no input '{tp}'"
                + (f" (inputs: {', '.join(x['name'] for x in td['inputs'])})" if td["inputs"] else ""))
            continue
        if (tn, tp) in src:
            err(tn, f"{_label(by_id[tn])}: input '{tp}' has more than one wire")
            continue
        if td["variadic"]:
            shown = params[tn][td["variadic"]["param"]]
            if [x["name"] for x in td["inputs"]].index(tp) >= shown:
                err(tn, f"{_label(by_id[tn])}: input '{tp}' is hidden ({td['variadic']['param']} = {shown}); "
                    "add pins to use it")
                continue
        src[(tn, tp)] = (fn_, fp)

    # topological order (Kahn); whatever is left sits in or behind a loop
    deps = {nid: set() for nid in by_id}
    for (tn, _), (fn_, _) in src.items():
        deps[tn].add(fn_)
    users = {nid: set() for nid in by_id}
    for t, ds in deps.items():
        for d_ in ds:
            users[d_].add(t)
    indeg = {nid: len(ds) for nid, ds in deps.items()}
    order = [nid for nid in by_id if indeg[nid] == 0]
    k = 0
    while k < len(order):
        for u in sorted(users[order[k]]):
            indeg[u] -= 1
            if indeg[u] == 0:
                order.append(u)
        k += 1
    if len(order) < len(by_id):
        left = {nid for nid in by_id if nid not in set(order)}
        # strip nodes that are only downstream of the loop, keep the loop itself
        changed = True
        while changed:
            changed = False
            for nid in list(left):
                if not (users[nid] & left):
                    left.discard(nid)
                    changed = True
        names = ", ".join(_label(by_id[nid]) for nid in sorted(left))
        err(sorted(left)[0] if left else None,
            f"these nodes form a loop: {names}. Loops aren't allowed - use Trail or Smooth to remember the last frame")
        return errs, None

    # types, in order
    types, info_nodes = {}, {}
    for nid in order:
        n, d, P_ = by_id[nid], defs[nid], params[nid]
        if d is None:
            continue
        sizes, colourish, ok, active = [], False, True, []
        for x in d["inputs"]:
            linked = (nid, x["name"]) in src
            active.append(linked or x["default"] is not None)
            if not linked and x["default"] is None:      # an optional pin left empty: ignored
                sizes.append(1)
                continue
            if linked:
                t = types.get(src[(nid, x["name"])])
                if t is None:                            # upstream node already failed
                    ok = False
                    sizes.append(1)
                    continue
                sz = SIZE[t]
                colourish |= t == "color" and x["type"] == "any"
            else:
                pd = next((q for q in d["params"] if q["name"] == x["name"]), None)
                if pd is not None:
                    sz = 3 if pd["type"] in ("color", "vec3") else 1
                    colourish |= pd["type"] == "color" and x["type"] == "any"
                elif x["default"] == "coords":
                    sz = 3
                elif isinstance(x["default"], list):
                    sz = len(x["default"])
                else:
                    sz = 1
            if x["type"] != "any":
                want = SIZE[x["type"]]
                if sz not in (1, want):
                    ok = False
                    hint = ("use Mask, Break or Length to get one number" if want == 1 else
                            "use Append to add a component" if sz < want else "use Mask to pick components")
                    err(nid, f"{_label(n)}: input '{x['name']}' takes a {x['type']} but gets a {_tname(sz)} - {hint}")
            sizes.append(sz)
        any_sizes = [sz for sz, x, a in zip(sizes, d["inputs"], active) if x["type"] == "any" and a]
        wide = sorted({sz for sz in any_sizes if sz > 1})
        if len(wide) > 1:
            ok = False
            err(nid, f"{_label(n)}: can't mix a vec2 and a vec3 - use Mask or Append so both have the same size")
        w = wide[0] if wide else 1
        if not ok:
            continue
        try:
            if d["out_rule"]:
                otypes = d["out_rule"](sizes, w, P_)
            else:
                otypes = [_tname(w, colourish) if o["type"] == "same" else o["type"] for o in d["outputs"]]
        except _TypeProblem as e:
            err(nid, f"{_label(n)}: {e}")
            continue
        for o, t in zip(d["outputs"], otypes):
            types[(nid, o["name"])] = t
        info_nodes[nid] = dict(sizes=sizes, width=w, active=active)
    info = dict(by_id=by_id, order=order, src=src, types=types, params=params, nodes=info_nodes, defs=defs,
                output=outs[0] if outs else None, aim=aims[0] if aims else None)
    if not errs and info["output"]:
        _check_cost(info, err)
    return errs, info


def _ancestors(src, root):
    need, todo = {root}, [root]
    feeds = {}
    for (tn, _), (fn_, _) in src.items():
        feeds.setdefault(tn, []).append(fn_)
    while todo:
        for fn_ in feeds.get(todo.pop(), ()):
            if fn_ not in need:
                need.add(fn_)
                todo.append(fn_)
    return need


def graph_cost(info, root=None, keep=None):
    """(units, {node: units}) for the nodes that feed `root` (default: the Output), or for the nodes `keep`. Nodes
    whose values are the same for every LED (time, music, a noise of time) cost almost nothing."""
    keep = _ancestors(info["src"], root or info["output"]) if keep is None else keep
    per_led, costs = {}, {}
    for nid in info["order"]:
        d = info["defs"][nid]
        pl = d["per_led"]
        for x in d["inputs"]:
            link = info["src"].get((nid, x["name"]))
            if link:
                pl |= per_led.get(link[0], False)
            elif x["default"] == "coords" or x.get("auto") == "distance" or x.get("auto") in hlsl.PER_LED:
                pl = True
        per_led[nid] = pl
        if nid in keep:
            c = d["cost"](info["params"][nid]) if callable(d["cost"]) else d["cost"]
            costs[nid] = d.get("flat_cost", 0.0) + (float(c) if pl else 0.02 * float(c))
    return sum(costs.values()), costs


def _check_cost(info, err):
    total, costs = graph_cost(info, keep=_ancestors(info["src"], info["output"]) | (_ancestors(info["src"], info["aim"]) if info["aim"] else set()))
    if total <= COST_LIMIT:                              # Code that isn't wired in still runs in the previews
        total, costs = graph_cost(info, keep={nid for nid, n in info["by_id"].items() if n["type"] == "code"})
    if total > COST_LIMIT:
        worst = max(costs, key=costs.get)
        code = info["by_id"][worst]["type"] == "code"
        err(worst, f"this graph is too heavy for the lights: about {total * COST_MS:.0f} ms a frame "
            f"(the limit is {COST_LIMIT * COST_MS:.0f} ms). "
            + ("Loops and noise() in code" if code else "Noise with many octaves and 3D Voronoi") +
            f" cost the most ({_label(info['by_id'][worst])} alone ~{costs[worst] * COST_MS:.1f} ms): "
            + ("use fewer rounds and fewer noise() calls" if code else "use fewer octaves, 2D instead of 3D, or fewer of them"))


def validate(graph):
    """[] if the graph is fine, else [{node, message}] (node may be None for graph-level problems)."""
    try:
        errs, _ = _analyse(graph)
    except Exception as e:                               # never let a weird graph escape as a 500
        errs = [{"node": None, "message": f"the graph couldn't be read: {e}"}]
    return errs


# ------------------------------------------------------------------ compiler ----
AIMING = "@aim"                                          # compile_graph's root for an Aimer


class Program:
    """A compiled graph: steps in topological order, each a vectorised numpy function.

    The program is immutable (shared between strips); each strip keeps its own env (values) and
    state (stateful nodes). Static steps (no time, music or state upstream) run on the first frame only."""

    def __init__(self, graph, all_nodes=False, root=None):
        """all_nodes: compile every node (previews); root: compile what feeds this node and make its first
        output the result (a node preview) instead of the Output's colours."""
        try:
            errs, A = _analyse(graph)
        except Exception as e:                           # never let a weird graph escape as a 500
            raise GraphError([{"node": None, "message": f"the graph couldn't be read: {type(e).__name__}"}])
        if errs:
            raise GraphError(errs)
        if root is not None and (not isinstance(root, str) or root not in A["by_id"]) and not (root == AIMING and A["aim"]):
            raise GraphError([{"node": None, "message": f"there is no node '{str(root)[:40]}' to preview"}])
        self.output, self.aim = A["output"], A["aim"]
        aiming = root == AIMING                          # (what feeds the node Aim, for an Aimer)
        root = self.aim if aiming else root if root is None or A["defs"][root]["outputs"] else None
        P_out = A["params"][self.output]
        self.space = P_out["space"]
        self.origin = None if P_out["origin"] == "room-centre" else np.array(P_out["origin_xyz"], float)
        # the nodes that matter: ancestors of the output (or of root, or everything, for previews)
        keep = set(A["by_id"]) if all_nodes else _ancestors(A["src"], root or self.output)
        self.consts, self.steps, self.static, self.types = {}, [], {}, A["types"]
        self.node_types = {nid: n["type"] for nid, n in A["by_id"].items()}
        self.defs = {nid: A["defs"][nid] for nid in keep}
        for nid in A["order"]:
            if nid not in keep:
                continue
            d = A["defs"][nid]
            P_ = dict(A["params"][nid])
            ni = A["nodes"][nid]
            w = ni["width"]
            P_["_w"], P_["_sizes"] = w, ni["sizes"]
            P_["_active"] = [x["name"] for x, a in zip(d["inputs"], ni["active"]) if a]
            keys, convs, static = [], [], not d["dynamic"]
            for j, x in enumerate(d["inputs"]):
                if not ni["active"][j]:                  # an optional pin left empty: not an argument
                    if x.get("auto") in hlsl.BUILTINS and hlsl.BUILTINS[x["auto"]][2]:
                        static = False                   # (a Code node's time or beats)
                    continue
                sz = ni["sizes"][j]
                link = A["src"].get((nid, x["name"]))
                if link:
                    key = f"{link[0]}.{link[1]}"
                    static &= self.static[link[0]]
                else:
                    pd = next((q for q in d["params"] if q["name"] == x["name"]), None)
                    if pd is not None:
                        v = P_[x["name"]]
                        val = np.array(v, float) if isinstance(v, (list, np.ndarray)) else np.float64(float(v))
                        key = f"#{nid}.{x['name']}"
                        self.consts[key] = val
                    elif x.get("auto") == "time":
                        key, static = "@time", False
                    elif x.get("auto") == "distance":
                        key = "@radial"
                    elif x["default"] == "coords":
                        key = "@coords"
                    else:
                        v = x["default"]
                        key = f"#{nid}.{x['name']}"
                        self.consts[key] = np.array(v, float) if isinstance(v, list) else np.float64(v)
                keys.append(key)
                if x["type"] == "any":
                    if d["widen"] and sz == 1 and w > 1:
                        convs.append((len(keys) - 1, _widen))
                elif SIZE[x["type"]] > 1 and sz == 1:
                    convs.append((len(keys) - 1, _SPLAT[SIZE[x["type"]]]))
            outs = [f"{nid}.{o['name']}" for o in d["outputs"]] or [f"{nid}.__out__"]
            self.static[nid] = static
            self.steps.append((nid, d["fn"], keys, convs, outs, P_, d["stateful"], static))
        self.final, self.final_type = f"{self.output}.__out__", "color"
        if root is not None and self.defs[root]["outputs"]:
            o = self.defs[root]["outputs"][0]["name"]
            self.final, self.final_type = f"{root}.{o}", self.types[(root, o)]
        elif aiming:
            self.final, self.final_type = f"{root}.__out__", "vec4"
        self.root = root
        self.dynamic_steps = [s for s in self.steps if not s[7]]

    def new_env(self, ctx):
        env = dict(self.consts)
        env["@coords"], env["@radial"], env["@time"] = ctx.coords, ctx.radial, _u(ctx.time)
        return env

    def run(self, ctx, env, state, first, steps=None):
        """Evaluate; returns the output node's (m, 3) array. Raises with the failing node's id in .node."""
        env["@time"] = _u(ctx.time)
        with np.errstate(all="ignore"):
            self._loop(ctx, env, state, steps or (self.steps if first else self.dynamic_steps))
        return env.get(self.final)

    @staticmethod
    def _loop(ctx, env, state, steps):
        nid = None
        try:
            for nid, fn, keys, convs, outs, P_, sful, _ in steps:
                args = [env[k] for k in keys]
                for j, cv in convs:
                    args[j] = cv(args[j])
                res = fn(args, P_, ctx, state.setdefault(nid, {}) if sful else None)
                for k, v in zip(outs, res):
                    env[k] = v
        except Exception as e:
            e.node = nid
            raise


def _widen(x):
    return np.asarray(x)[..., None]


_SPLAT = {k: (lambda x, k=k: np.asarray(x, float)[..., None] * ONES[k]) for k in (2, 3)}

_CACHE = {}


def _graph_key(graph):
    try:
        return json.dumps(graph, sort_keys=True, default=str)
    except Exception as e:                               # far too deep, or keys that can't be sorted
        raise GraphError([{"node": None, "message": f"the graph couldn't be read: {type(e).__name__}"}])


def compile_graph(graph, root=None):
    """A Program for the render path (cached by the graph's JSON; raises GraphError)."""
    key = _graph_key(graph) + f"|{root}"
    hit = _CACHE.get(key)
    if hit is None:
        try:
            hit = Program(graph, root=root)
        except GraphError as e:
            hit = e
        if len(_CACHE) > 32:
            _CACHE.clear()
        _CACHE[key] = hit
    if isinstance(hit, GraphError):
        raise hit
    return hit


# ------------------------------------------------------------------ evaluation context ----
def _smooth_lut(colors, size=256):
    """The palette's colours in the same order as the album gradient (by hue, greys last), joined by plain
    straight blends that keep their brightness (no dark dips): calm whatever drifts through it."""
    hsv = [colorsys.rgb_to_hsv(*np.clip(c, 0, 1)) for c in np.asarray(colors, float).reshape(-1, 3)]
    order = sorted([j for j, c in enumerate(hsv) if c[1] > 0.0], key=lambda j: hsv[j][0])
    order += [j for j, c in enumerate(hsv) if c[1] <= 0.0]
    stops = np.asarray(colors, float).reshape(-1, 3)[order] if order else np.array([[1.0, 0.6, 0.2]])
    k = len(stops)
    p = np.arange(size) / size * k
    j = np.floor(p).astype(int)
    f = (p - j)[:, None]
    a, b = stops[j % k], stops[(j + 1) % k]
    lut = a + (b - a) * f
    want = a.max(1, keepdims=True) + (b.max(1, keepdims=True) - a.max(1, keepdims=True)) * f
    return lut * _safe_div(want, np.maximum(lut.max(1, keepdims=True), 1e-9))


class Ctx:
    """Everything one strip's evaluation can read. Static parts are set once, the rest per frame."""

    def __init__(self, n, idx, pos_abs, lo3, hi3, tube, tubes, space, origin, pal, calm, preview=False, groups=None,
                 controls=None):
        """groups: {group_id: float array (m,)}: this strip's group masks at the LEDs idx (_strip_groups).
        controls: a fixed control snapshot (CONTROLS' shape) instead of the live bus (a simulated project)."""
        self.tubes, self.preview = max(1, int(tubes)), preview
        self.fixed_controls = controls if isinstance(controls, dict) else None
        self.controls, self.midi = {}, {}
        self.groups = groups if isinstance(groups, dict) else {}
        self.index = np.asarray(idx, float)
        self.m = len(self.index)
        if np.ndim(tube):                                 # several short strips drawn as one (GraphScene's pool):
            self.n, self.tube = np.asarray(n, np.int64), np.asarray(tube, np.int64)   # each LED's own strip
            self.u = self.index / np.maximum(self.n - 1, 1)
        else:
            self.n, self.tube = n, int(tube)
            self.u = self.index / max(n - 1, 1)
        lo3, hi3 = np.asarray(lo3, float), np.asarray(hi3, float)
        if origin is None:
            origin = np.array([(lo3[0] + hi3[0]) / 2, (lo3[1] + hi3[1]) / 2, 0.0])
        self.origin = origin
        self.pos = np.asarray(pos_abs, float) - origin
        self.radial = np.hypot(self.pos[:, 0], self.pos[:, 1])
        if space == "uv":
            tv = self.tube / (self.tubes - 1) if self.tubes > 1 else 0.0
            self.coords = np.stack([self.u, np.full(self.m, tv), np.zeros(self.m)], 1)
        else:
            self.coords = self.pos
        self.room_min, self.room_max = lo3 - origin, hi3 - origin
        self.room_size = hi3 - lo3
        self.room_radius = float(np.hypot(*self.room_size[:2]) / 2)
        self.lut = pal.lut if hasattr(pal, "lut") else np.array([pal(i / 256) for i in range(256)])
        self.colors = np.asarray(pal.colors, float)
        self.lut_smooth = _smooth_lut(self.colors)
        self.calm = 1.0 if calm else 0.0
        self.time = self.beats = self.prog = self.dt = self.gdt = 0.0
        self.phase = self.count = 0.0
        self.bpm = 110.0
        self.f, self.ev = {}, {}
        self.mic = _Feed()                                # the cube's mic, for sound nodes set to listen = mic
        self.people = {}                                  # slot -> (x, y, present, speed), layout metres

    def frame(self, dt, f, ev, prog, time, beats, gdt=None):
        """dt: real seconds since the last frame (music envelopes, Trail, Smooth); gdt: graph seconds (the
        graph's clock, 0.6x in calm: Beat Clock ages)."""
        self.dt, self.f, self.ev, self.prog = dt, f, ev, prog
        self.gdt = dt if gdt is None else gdt
        self.time, self.beats = time, beats
        self.bpm = float(f.get("bpm") or 110)
        self.phase = float(f.get("beat_phase", 0.0) or 0.0)
        self.count = float(f.get("beats", 0) or 0)
        self.mic.update(_mic_features(), self.calm)
        self.people = _people_now()
        snap = self.fixed_controls if self.fixed_controls is not None else _controls_now()
        cv, mv = snap.get("controls"), snap.get("midi")
        self.controls = cv if isinstance(cv, dict) else {}
        self.midi = mv if isinstance(mv, dict) else {}


def _strip_groups(groups, k, idx):
    """Strip k's masks at its LEDs idx: {group_id: float array (len(idx),), 0..1} from {group_id: [mask or
    None per strip]} (scenes.ROOM["groups"]). A strip with None, a missing strip, or LEDs past a short mask
    give 0."""
    out = {}
    if not isinstance(groups, dict) or not groups:
        return out
    idx = np.asarray(idx, dtype=np.int64).reshape(-1)
    for gid, masks in groups.items():
        if not isinstance(gid, str):
            continue
        v = np.zeros(len(idx))
        try:
            mk = masks[k] if masks is not None and 0 <= k < len(masks) else None
            if mk is not None:
                a = np.asarray(mk, dtype=float).reshape(-1)
                ok = (idx >= 0) & (idx < len(a))
                v[ok] = a[idx[ok]]
                v = np.clip(np.nan_to_num(v, nan=0.0, posinf=1.0, neginf=0.0), 0.0, 1.0)
        except Exception:                                # odd masks: not in the group, never a crash
            v = np.zeros(len(idx))
        out[gid] = v
    return out


def _groups_sig(groups):
    """A cheap fingerprint of group masks (which LEDs are in which group), for caches."""
    if not isinstance(groups, dict) or not groups:
        return None
    sig = []
    for gid in sorted(g for g in groups if isinstance(g, str)):
        masks = groups[gid]
        row = []
        for mk in masks if isinstance(masks, (list, tuple)) else ():
            if mk is None:
                row.append(None)
                continue
            try:
                a = np.asarray(mk, dtype=float).reshape(-1)
                row.append((len(a), np.packbits(a > 0.5).tobytes(), round(float(np.nansum(a)), 6)))
            except (TypeError, ValueError):
                row.append("?")
        sig.append((gid, tuple(row)))
    return tuple(sig)


def _live_groups(positions):
    """scenes.room()'s groups when `positions` are that room's positions (the live room), else None."""
    r = scenes.room()
    rp = r.get("positions")
    if positions is None or not rp:
        return None
    if positions is rp or (len(positions) == len(rp) and all(a is b for a, b in zip(positions, rp))):
        return r.get("groups")
    return None


def _find_tube(pos):
    """Which strip these positions belong to: Show passes ROOM['positions'][i] itself."""
    P_ = scenes.room().get("positions")
    if pos is None or not P_:
        return None
    for i, p in enumerate(P_):
        if p is pos:
            return i, len(P_)
    pos = np.asarray(pos)
    for i, p in enumerate(P_):
        if np.shape(p) == pos.shape and np.array_equal(p, pos):
            return i, len(P_)
    return None


def _pool_groups(groups, pool):
    """The group masks of several strips drawn together (GraphScene's pool), one strip after the other ({}: none, as
    Show passes for strips without a map, where a strip alone is in no group either)."""
    if not isinstance(groups, dict) or not groups:
        return {}
    parts = [_strip_groups(groups, k, np.arange(m)) for k, m in pool]
    return {gid: np.concatenate([p[gid] for p in parts]) for gid in parts[0]} if parts else {}


NOT_POOLED = {"code", "media", "ndi",                     # read the strip's number as one value, or the strip as a whole
              "desaturate"}                               # (a matrix product: it rounds a row by where it is in it)


def poolable(graph):
    """Whether short strips can draw this graph together (scenes.Show's pool) and each still show exactly what it
    would alone: every node works LED by LED, except a Code node (its tube and leds are single values), a video or
    NDI picture (laid out per strip, its time taken once), Desaturate (a matrix product, whose rounding of a row
    depends on its place in the matrix) and TexCoord's tube and count when they are wired (those are single values
    in a strip of its own, one per LED in a pool). A graph that doesn't compile: no (it falls
    back to its glow strip by strip). It compiles as the Show's GraphScene does (hlsl.URGENT on: the lights' thread
    never queues behind another thread's compile)."""
    was = getattr(hlsl.URGENT, "on", False)
    hlsl.URGENT.on = True
    try:
        prog = compile_graph(graph)
    except Exception:
        return False
    finally:
        hlsl.URGENT.on = was
    kept = set(prog.defs)
    if any(prog.node_types.get(nid) in NOT_POOLED for nid in kept):
        return False
    tex = {nid for nid in kept if prog.node_types.get(nid) == "texcoord"}
    used = {k for step in prog.steps for k in step[2]}
    return not any(f"{nid}.{o}" in used for nid in tex for o in ("tube", "count"))


class Aimer:
    """Where the effects on the lights point the moving heads (the node Aim). The engine's render thread turns it on for a frame
    (begin, end); of each effect with such a node that is drawn meanwhile, the first scene is asked, once. An effect on a group (a
    layer, a track of a show: within) aims the heads of that group only; one that is drawn over another has the last word (over).
    heads: (macs, places (n, 3), strip numbers), from programmer.Desk, or None: nobody has asked for them yet."""

    now = threading.local()                              # .on: the Aimer of this thread's frame
    HOLD = 0.3                                           # s an effect goes on aiming when it isn't drawn (one that is covered or faint is drawn now and then)

    def __init__(self, log=None):
        self.heads, self.log, self.why, self.clock = None, log, None, _time.monotonic
        self.of, self.level, self.below, self.only, self.turn = {}, 0, False, None, 0      # of: {look id: _Aiming}

    def begin(self):
        self.level, self.below, self.only, self.turn = 0, False, None, 0
        for a in self.of.values():
            a.asked = False
        Aimer.now.on = self

    @staticmethod
    def over():
        """What is drawn from here on goes over what was drawn before."""
        if (on := getattr(Aimer.now, "on", None)) is not None:
            on.level += 1

    @staticmethod
    def within(strips):
        """What is drawn from here on lights only these strips (a bool for each), or None: all of them."""
        if (on := getattr(Aimer.now, "on", None)) is not None:
            on.only = strips

    def end(self):
        """{mac: (x, y, z, amount)}, room metres; {}: something aims, but no head it may turn is known; None: nothing aims."""
        Aimer.now.on = None
        if not self.of:
            return None
        t = self.clock()
        for k in [k for k, a in self.of.items() if t - a.at > 2]:
            del self.of[k]
        out, some = {}, [a for a in self.of.values() if a.asked or t - a.at < self.HOLD]
        for a in sorted(some, key=lambda a: a.rank):
            out.update(a.out)
        return out if some else None

    def take(self, scene, dt, f, ev, prog, gdt):
        a = self.of.get(scene.look_id)
        if a is None:
            a = self.of[scene.look_id] = _Aiming()
        if a.asked:
            return
        self.turn += 1
        a.asked, a.at, a.out, a.rank = True, self.clock(), {}, (not self.below, self.level, -self.turn)
        if self.heads is None or not self.heads[0] or a.bad is scene.program:
            return
        try:
            a.out = a.aim(scene, self.heads, self.only, dt, f, ev, prog, gdt)
        except Exception as e:                           # (the colours go on)
            a.bad, a.made = scene.program, None
            self.why = f"Aim: {type(e).__name__}: {str(e)[:200]}"
            if self.log:
                self.log(f"! the effect's Aim stopped: {type(e).__name__}: {str(e)[:200]}")


class _Aiming:
    """One effect's node Aim, for an Aimer."""

    def __init__(self):
        self.asked, self.at, self.out, self.rank = False, 0.0, {}, ()
        self.ctx = self.env = self.program = self.bad = self.key = self.made = None
        self.state, self.first, self.macs = {}, True, []

    def aim(self, scene, heads, only, dt, f, ev, prog, gdt):
        mine = None if only is None else tuple(k for k, s in enumerate(heads[2]) if s < len(only) and only[s])
        if self.made != (scene.serial, id(heads), mine):
            if mine is None or len(mine) == len(heads[0]):
                some = heads
            else:
                some = [heads[0][k] for k in mine], heads[1][list(mine)], [heads[2][k] for k in mine]
            self.macs = some[0]
            if self.macs:
                self._make(scene, some)
            self.made = scene.serial, id(heads), mine
        if not self.macs:
            return {}
        self.ctx.frame(dt, f, ev, prog, scene.clock, scene.beats, gdt)
        got = self.program.run(self.ctx, self.env, self.state, self.first)
        self.first = False
        got = np.concatenate([got[:, :3] + self.ctx.origin, got[:, 3:]], 1)
        return dict(zip(self.macs, map(tuple, got.tolist())))

    def _make(self, scene, heads):
        was = getattr(hlsl.URGENT, "on", False)
        hlsl.URGENT.on = True                            # (as GraphScene: the lights never wait for someone's compile)
        try:
            prog = compile_graph(scene.graph_doc, root=AIMING)
        finally:
            hlsl.URGENT.on = was
        macs, at, strips = heads
        c, pool, n = scene.ctx, [(int(k), 1) for k in strips], len(macs)
        each = {t for nid, t in prog.node_types.items() if nid in prog.defs} & NOT_POOLED == set()      # (else the strip is one value)
        self.ctx = Ctx(np.ones(n, np.int64) if each else 1, np.zeros(n), at, c.room_min + c.origin, c.room_max + c.origin,
                       np.array(strips, np.int64) if each else 0, max(c.tubes, max(strips) + 1), prog.space, prog.origin,
                       scene.pal, scene.calm, groups=_pool_groups(scenes.room().get("groups"), pool), controls=c.fixed_controls)
        key = tuple(macs)
        self.state = {nid: st for nid, st in self.state.items() if self.key == key and self.program.node_types.get(nid) == prog.node_types.get(nid)}
        self.env, self.program, self.key, self.first = prog.new_env(self.ctx), prog, key, True


# Live edits rebuild the Show (a new GraphScene per tube) every few hundred ms. So the effect doesn't jump
# back to t=0 each time, a new scene picks up the clocks (and the stateful nodes' memory, node by node when
# the node's type is unchanged) of the last scene of the same look and tube if that one rendered < 1.5 s ago.
_CARRY = {}
_CARRY_FOR = 1.5
_SERIAL = itertools.count(1)


class GraphScene(SpatialScene):
    """Runs look["graph"] for one strip. Tube number/count: the `tube`/`tubes` kwargs, else
    look["_tube"]/look["_tubes"], else found by matching `pos` against scenes.ROOM["positions"]
    (that's what Show passes), else 0 of 1. A broken graph never raises: it shows a dim glow of the
    album colours and keeps the reason in self.error.

    leds/idx: evaluate only the LEDs idx of a `leds`-long tube (pos is then pos of those LEDs; the /frame
    preview). root: return that node's first output instead of the colours (a node preview). carry: pick up
    the clock and state of the previous scene of this look and tube (live edits on the ceiling).
    groups: {group_id: [mask or None per strip]} for the strips this scene's `tube` counts in (the /frame
    preview passes its own, {} = none); None = scenes.room()'s groups, for the strip `pos` was found to be
    (the live lights and the simulator's using_room), or none if `pos` isn't one of the room's strips.
    controls: a fixed control snapshot (CONTROLS' shape); None = the live bus (graph.CONTROLS).
    pool: [(strip number, LEDs)] - several short strips drawn as one (scenes.Show's pool, see poolable): pos is
    theirs one after the other, n their LEDs together, and every LED keeps its own strip's number, length and
    index, so each strip shows what it would on its own."""

    wants_tube = True                                     # Show passes tube=i, tubes=len(strips)

    def __init__(self, n, look, rng, pos=None, room=None, shared=None, tube=None, tubes=None,
                 leds=None, idx=None, root=None, carry=True, preview=False, groups=None, controls=None, pool=None):
        self.pool = [(int(k), int(m)) for k, m in pool] if pool else None
        found = _find_tube(pos) if self.pool is None else None
        super().__init__(n, look, rng, pos=pos, room=room, shared=shared)
        if self.pool:
            tube, idx = self.pool[0][0], np.concatenate([np.arange(m) for _, m in self.pool])
            each = np.repeat([k for k, _ in self.pool], [m for _, m in self.pool])
            lens = np.repeat([m for _, m in self.pool], [m for _, m in self.pool])
        if tube is None:
            tube = look.get("_tube", found[0] if found else 0)
        if tubes is None:
            tubes = look.get("_tubes", found[1] if found else 1)
        self.tube, self.tubes = int(tube), max(int(tubes), int(tube) + 1)
        if self.pool:
            self.tubes = max(self.tubes, max(k for k, _ in self.pool) + 1)
        self.error = None
        self.program = self.ctx = None
        self.root = root
        self.graph_doc, self.look_id = look.get("graph"), look.get("id")      # (for the Aimer)
        self.serial = next(_SERIAL)
        self.first = True
        self.env, self.state = None, {}
        self.beats, self.sync, self.boff = 0.0, None, 0.0  # Time.beats; the music's beats, smoothed
        self.last = None                                  # calm: last brightness per LED (the slew guard)
        self.last_col = None                              # calm: last colours (a fall to black fades from these)
        self.times = []                                   # runtime guard: ms of the first frames
        self.debt = self.wall = self.cpu = 0.0            # frames over STALL_MS: how far over, their time and CPU time
        self.carry_key = (look.get("id"), self.tube, self.tubes) if carry and root is None else None
        if self.pool and self.carry_key:
            self.carry_key = (look.get("id"), ("pool", tuple(self.pool)), self.tubes)
        try:
            hlsl.URGENT.on = root is None and not preview    # the lights' own thread never waits for someone's compile
            try:
                self.program = compile_graph(look.get("graph"), root=root)
            finally:
                hlsl.URGENT.on = False
            if room is not None:
                lo3, hi3 = np.asarray(room[0], float), np.asarray(room[1], float)
            else:
                lo3, hi3 = self.pos.min(0), self.pos.max(0)
            ix = np.arange(n) if idx is None else idx
            if self.pool:                                # each strip's own masks, one after the other
                masks = _pool_groups(scenes.room().get("groups") if groups is None else groups, self.pool)
            elif groups is None:                         # the live path: the room's masks for the strip pos is
                masks = _strip_groups(scenes.room().get("groups"), found[0], ix) if found else {}
            else:
                masks = _strip_groups(groups, self.tube, ix)
            self.ctx = Ctx(lens if self.pool else (leds or n), ix, self.pos, lo3, hi3, each if self.pool else self.tube,
                           self.tubes, self.program.space, self.program.origin, self.pal, self.calm, preview,
                           groups=masks, controls=controls)
            self.env = self.program.new_env(self.ctx)
        except GraphError as e:
            self.error = str(e)
            self.program = None
        except Exception as e:                           # anything else: same, never crash the show
            self.error = f"couldn't build the graph: {e}"
            self.program = None
        if self.carry_key:
            self._adopt(_CARRY.get(self.carry_key))

    def _adopt(self, c):
        if not c or _time.monotonic() - c["at"] > _CARRY_FOR:
            return
        self.clock, self.beats, self.sync, self.boff = c["clock"], c["beats"], c["sync"], c["boff"]
        if c["calm"] and not self.calm and self.sync is not None:
            # calm ran the beats at 0.6x: line the music's beats up with them again without a jump
            self.boff += round(self.beats - self.sync)
            self.sync = self.beats
        if c["last"] is not None and np.shape(c["last"]) == (self.n,):
            self.last = c["last"].copy()
        if self.program is not None:
            for nid, (ntype, st) in c["state"].items():
                if self.program.node_types.get(nid) == ntype:
                    self.state[nid] = copy.deepcopy(st)   # the old scene still renders while crossfading

    def _remember(self):
        old = _CARRY.get(self.carry_key)
        if old is not None and old["serial"] > self.serial:
            return                                       # a newer scene of this tube owns the carry
        types = self.program.node_types if self.program is not None else {}
        _CARRY[self.carry_key] = dict(
            serial=self.serial, at=_time.monotonic(), clock=self.clock, beats=self.beats, sync=self.sync,
            boff=self.boff, calm=self.calm, last=self.last,
            state={nid: (types.get(nid), st) for nid, st in self.state.items() if nid in types})
        if len(_CARRY) > 64:
            # (over a snapshot: preview threads and the live loop remember at the same time)
            for k, _v in sorted(list(_CARRY.items()), key=lambda kv: kv[1]["at"])[:32]:
                _CARRY.pop(k, None)

    def _advance_beats(self, dt, f, rate):
        """Time.beats: the music's own beat count + phase (so it agrees with Beat and Hits), smoothed so it
        never jumps or runs backwards; 0.6x in calm."""
        bpm = float(f.get("bpm") or 110)
        try:
            raw = float(f.get("beats", 0) or 0) + float(f.get("beat_phase", 0.0) or 0.0)
        except (TypeError, ValueError):
            raw = (self.sync or 0.0) + dt * bpm / 60
        if self.sync is None:
            self.sync = self.beats = raw
            return
        pred = self.sync + dt * bpm / 60
        if abs(raw + self.boff - pred) > 2:              # the count restarted (new song, mic on/off): re-anchor
            self.boff += round(pred - raw - self.boff)
        target = raw + self.boff
        new = max(self.sync, pred + (target - pred) * (1 - math.exp(-dt / 0.3)))
        step, self.sync = new - self.sync, new
        self.beats = new if rate == 1.0 else self.beats + step * rate

    def _fallback(self):
        return self.base()

    def _slew(self, out, dt):
        """Calm: no LED may brighten faster than SLEW_RISE (full in 0.4 s) or dim faster than SLEW_FALL
        (full to dark in 0.5 s), so nothing a graph does can read as blinking. Hue is kept."""
        peak = out.max(1) if out.ndim == 2 else None
        if peak is None:
            return out
        b = np.minimum(peak, 1.0)
        if self.last is None or self.last.shape != b.shape:
            self.last = b
            return out
        hi, lo = self.last + SLEW_RISE * dt, self.last - SLEW_FALL * dt
        over, under = b > hi, b < lo
        if over.any():
            out = out * np.where(over, hi / np.maximum(peak, 1e-9), 1.0)[:, None]
            b = np.where(over, hi, b)
        if under.any():                                  # too fast a fall: hold some of the light back
            want = np.where(under, lo, b)
            safe = np.maximum(peak, 1e-9)
            scale = np.where(under & (peak > 1e-6), want / safe, 1.0)
            out = out * scale[:, None]
            # an LED that went fully black keeps its last colour's brightness falling smoothly
            dark = under & (peak <= 1e-6)
            if dark.any() and self.last_col is not None and self.last_col.shape == out.shape:
                out[dark] = self.last_col[dark] * (want[dark] / np.maximum(self.last_col[dark].max(1), 1e-9))[:, None]
            b = np.where(under, lo, b)
        self.last = b
        self.last_col = out.copy()
        return out

    def render(self, dt, f, ev, prog):
        rate = CALM_RATE if self.calm else 1.0
        self.clock += dt * rate                           # graph time: 0.6x in calm, like spatial scenes
        self._advance_beats(dt, f, rate)
        self.bt = self.beats
        out = None
        if self.program is not None:
            self.ctx.frame(dt, f, ev, prog, self.clock, self.beats, dt * rate)
            try:
                t0, shared, cpu = _time.perf_counter(), getattr(media.SHARED, "ms", 0.0), _time.thread_time()
                out = self.program.run(self.ctx, self.env, self.state, self.first)
                if not self.first:                       # (a video's picture is made once, by the first tube: not its fault)
                    self._guard((_time.perf_counter() - t0) * 1000 - (getattr(media.SHARED, "ms", 0.0) - shared),
                                (_time.thread_time() - cpu) * 1000)
                self.first = False
                out = np.array(out, dtype=float)          # a fresh array: overlays add into it
                if self.program is not None and self.program.aim is not None and self.root is None and getattr(Aimer.now, "on", None) is not None:
                    Aimer.now.on.take(self, dt, f, ev, prog, dt * rate)
            except Exception as e:
                node_id = getattr(e, "node", None)
                self.error = f"{node_id}: {type(e).__name__}: {e}" if node_id else f"{type(e).__name__}: {e}"
                self.program = None                      # stop trying; the fallback glow takes over
                self._log_stop()
                out = None
        if out is None:
            out = self._fallback()
            if self.root is not None:
                out = np.zeros(self.n)
        if self.root is None and self.calm:
            out = self._slew(out, dt)
        if self.carry_key:
            self._remember()
        return out

    def _guard(self, ms, cpu=0.0):
        """Runtime guard: a graph that's too slow on this PC (the estimate in _analyse missed it) stops: after 40
        frames, or at any time once slow frames add up (every other frame, or twice a second, is enough). Those must
        be the thread's own CPU time, so a busy PC can't stop a good graph. Windows counts CPU time in steps of
        15.6 ms, so it takes 0.2 s of it to be sure."""
        if self.ctx.m < 240 or self.pool:                # (sampled previews don't count; nor short strips drawn
            return                                       #  together: each of them alone wouldn't either)
        if ms > STALL_MS:
            self.debt, self.wall, self.cpu = min(100.0, self.debt + ms - STALL_MS), self.wall + ms, self.cpu + cpu
            if self.wall > 1000:                         # the last second or so counts, not a long wait before it
                self.wall, self.cpu = self.wall / 2, self.cpu / 2
        else:
            self.debt -= 0.5
            if self.debt <= 0:
                self.debt = self.wall = self.cpu = 0.0
        slow = ms if self.debt > 50 and self.cpu > max(200, 0.75 * self.wall) and ms > STALL_MS else 0.0
        if len(self.times) < 40:
            self.times.append(ms)
            if len(self.times) == 40 and float(np.median(self.times)) > SLOW_MS:
                slow = float(np.median(self.times))
        if slow:
            self.error = (f"too slow for the lights: {slow:.1f} ms a frame per tube (at most "
                          f"{SLOW_MS:.0f}) - use fewer or simpler noise nodes")
            self.program = None
            self._log_stop()

    def _log_stop(self):
        """A graph that stops on one tube mid-show (it falls back to a dim glow until the graph changes):
        say so in the server log, which tube and why - previews (root set / sampled) stay quiet."""
        if self.root is None and not self.ctx.preview and LOG:
            try:
                where = (f"tubes {', '.join(str(k + 1) for k, _ in self.pool[:6])}{' ...' if len(self.pool) > 6 else ''}"
                         if self.pool else f"tube {self.tube + 1}")
                LOG(f"! graph stopped on {where} of {self.tubes}: {self.error}")
            except Exception:
                pass


# ------------------------------------------------------------------ previews ----
def parse_samples(v, default=48, lo=2, hi=120):
    """A sample count from a request: whole number, clamped lo..hi; anything odd -> default."""
    try:
        if isinstance(v, bool) or not isinstance(v, (int, float, str)):
            raise TypeError
        f = float(v)
        if not math.isfinite(f):
            raise ValueError
        return int(min(hi, max(lo, round(f))))
    except (TypeError, ValueError, OverflowError):
        return default


def _to_rgb(v, typ, m):
    """A node's value as (m, 3) display colours 0..1: floats grey, vec2 as red/green, colours as they are
    (bright ones keep their hue)."""
    v = np.asarray(v, float)
    if typ == "float":
        rgb = np.repeat(np.broadcast_to(v, (m,))[:, None], 3, 1)
    elif typ == "vec2":
        v = np.broadcast_to(v, (m, 2))
        rgb = np.concatenate([v, np.zeros((m, 1))], 1)
    else:
        rgb = np.broadcast_to(v, (m, 3))
    rgb = np.nan_to_num(rgb, nan=0.0, posinf=0.0, neginf=0.0)
    if typ in ("color", "vec3"):
        rgb = np.maximum(rgb, 0) / np.maximum(rgb.max(1, keepdims=True), 1.0)   # bright colours keep their hue
    return np.clip(rgb, 0, 1)


def _hex_bytes(rgb):
    return (np.clip(rgb, 0, 1) * 255 + 0.5).astype(np.uint8).tobytes().hex()


def _strip_bytes(v, typ, samples):
    return _hex_bytes(_to_rgb(v, typ, samples))


def _jnum(x):
    """A finite JSON number, 3 decimals."""
    x = float(x)
    return round(x, 3) if math.isfinite(x) and abs(x) < 1e9 else (0.0 if x != x else math.copysign(1e9, x))


def _preview_entry(val, typ, m):
    v = np.asarray(val, float)
    flat = np.broadcast_to(v, (m,) if typ == "float" else (m, SIZE[typ]))
    fin = flat[np.isfinite(flat)]
    uniform = v.ndim == (0 if typ == "float" else 1) or bool(fin.size == flat.size and np.ptp(flat, axis=0).max() < 1e-9)
    e = {"kind": "strip", "rgb": _strip_bytes(v, typ, m), "type": typ,
         "min": _jnum(fin.min()) if fin.size else 0.0, "max": _jnum(fin.max()) if fin.size else 0.0,
         "uniform": uniform}
    if typ == "float":
        e["values"] = [_jnum(x) for x in flat]
    return e


def _features(t, bpm=110, energy=0.6):
    """A synthetic beat at `bpm` for previews (no microphone): a kick on every beat, a snare on 2 and 4,
    hats on the eighths."""
    pos = t * bpm / 60
    ph = pos % 1
    return dict(level_db=-30.0, vol=energy, smooth=energy, bass=energy * (0.4 + 0.6 * (1 - ph) ** 2),
                mid=energy * 0.5, high=energy * 0.5, centroid=0.45, bands=np.full(16, energy * 0.5), bpm=bpm,
                beat_phase=ph, beats=int(pos), kicks=int(pos), snares=int(pos) // 2, hats=int(pos * 2), drops=0,
                calm=False)


def _palette(look_like):
    pal = look_like.get("palette") if look_like else None
    if pal is None:
        from modes_base import palette_from_hex
        pal = palette_from_hex(["#ff3f12", "#ffa02b", "#33ffcc", "#5332ff"])
    return pal


def previews(graph, positions, look_like, f_like=None, samples=48, t=None, tube=None, groups=None, controls=None):
    """{node_id: {kind, rgb, type, min, max, uniform, values}} for every node with an output (and the Output
    node: the final colour), evaluated once at time t (default: now) along one representative tube.
    rgb = hex bytes, `samples` RGB triplets (0..1 clipped); values = the raw numbers (float outputs only).

    positions: per-tube (n, 3) arrays (scenes.ROOM["positions"]) or None (a straight 480-LED line).
    The tube is `tube`, else the one that spans the most of the room; `samples` LEDs evenly along
    it are evaluated in their real context (tube number, world position, u). look_like needs
    "palette" (and may have "calm"); f_like is a feature dict (default: a synthetic beat at 110 bpm).
    Stateful nodes start fresh (Hits pretend every hit landed on the last beat). groups: the group masks
    for `positions` ({group_id: [mask or None per strip]}); None = the live room's when `positions` are its
    positions, else none. controls: a fixed control snapshot (CONTROLS' shape), None = the live bus. Raises
    GraphError for an invalid graph; a node that fails to evaluate (and everything after it) is left out."""
    prog_ = Program(graph, all_nodes=True)
    if groups is None:
        groups = _live_groups(positions)
    try:
        return _previews(prog_, positions, look_like, f_like, parse_samples(samples), t, tube, groups, controls)
    except GraphError:
        raise
    except Exception as e:                               # never a 500
        raise GraphError([{"node": None, "message": f"the graph couldn't be previewed: {type(e).__name__}: {e}"}])


def _previews(prog_, positions, look_like, f_like, samples, t, tube, groups=None, controls=None):
    if not positions:
        groups = None
        positions = [np.stack([np.arange(480) / 96, np.zeros(480), np.zeros(480)], 1)]
    positions = [np.asarray(p, float) for p in positions]
    allp = np.vstack(positions)
    lo3, hi3 = allp.min(0), allp.max(0)
    if tube is None:
        tube = int(np.argmax([np.ptp(p[:, :2], 0) @ [1, 1] for p in positions]))
    p = positions[tube]
    n = len(p)
    idx = np.unique(np.linspace(0, n - 1, max(2, min(samples, n))).round().astype(int))
    pal = _palette(look_like)
    if hasattr(pal, "hsv"):
        pal = SoftPalette(pal)
    ctx = Ctx(n, idx, p[idx], lo3, hi3, tube, len(positions), prog_.space, prog_.origin, pal,
              bool((look_like or {}).get("calm")), preview=True, groups=_strip_groups(groups, tube, idx),
              controls=controls)
    t = (_time.time() % 3600) if t is None else float(t)
    if f_like is None:
        f_like = _features(t)
    bpm = float(f_like.get("bpm") or 110)
    ctx.frame(1 / 40, f_like, {}, (t / 240) % 1, t, t * bpm / 60)
    env, state, out = prog_.new_env(ctx), {}, {}
    with np.errstate(all="ignore"):
        for step in prog_.steps:
            nid = step[0]
            try:                                         # a failed node's outputs are missing, so
                prog_.run(ctx, env, state, True, steps=[step])   # everything after it fails too
                d = prog_.defs[nid]
                if d["outputs"]:
                    o = d["outputs"][0]["name"]
                    typ, val = prog_.types[(nid, o)], env[f"{nid}.{o}"]
                else:
                    typ, val = "color", env[f"{nid}.__out__"]
                out[nid] = _preview_entry(val, typ, ctx.m)
            except Exception:
                continue
    return out


# ------------------------------------------------------------------ live 3D preview ----
FRAME_SAMPLES = 120
CLIENT_TTL = 10.0
_CLIENTS = {}                                            # client -> {key, scenes, t, seen, f}
_CLIENTS_LOCK = threading.Lock()


def frame(graph, positions, look_like, node=None, client=None, t=None, bounds=None, groups=None, controls=None, heads=None):
    """The draft graph on every tube, FRAME_SAMPLES samples each (sample p = LED round(p (n-1) / 119)), for
    the studio's 3D preview: {"tubes": [hex RGB, ...] (show order), "error": None | message}.

    node: show that node's first output instead of the Output (floats grey, vec2 red/green, colours as
    they are). client: a short id; its programs, stateful nodes and clock are kept for CLIENT_TTL seconds so
    Trail/Smooth/Hits animate across calls (a changed graph or node starts afresh). t: seconds (default:
    now). Colours are "perceptual" 0..255 like the live preview strips. groups: the group masks for
    `positions` ({group_id: [mask or None per strip]}); None = the live room's (scenes.room()) when
    `positions` are its positions, else none. controls: a fixed control snapshot (CONTROLS' shape) for a
    project that isn't on the lights; None = the live bus. heads: an Aimer's; then "aims" says where the node Aim points
    them ({mac: (x, y, z, amount)}; None: the graph has none). Raises GraphError (-> HTTP 400) for an invalid
    graph; a node that fails while running shows the fallback and its message in `error`."""
    key = _graph_key(graph)
    errs = validate(graph)
    if errs:
        raise GraphError(errs)
    note = None
    if node is not None:
        ids = {n.get("id") for n in graph["nodes"] if isinstance(n, dict)}
        if not isinstance(node, str) or node not in ids:
            note, node = f"there is no node '{str(node)[:40]}': showing the Output", None
    client = client[:64] if isinstance(client, str) and client else None
    try:
        t = float(t) if t is not None and not isinstance(t, bool) else None
        if t is not None and not math.isfinite(t):
            t = None
    except (TypeError, ValueError, OverflowError):
        t = None
    if groups is None:
        groups = _live_groups(positions)
    try:
        with _CLIENTS_LOCK:
            res = _frame(graph, key, positions, look_like, node, client, t, bounds, groups, controls, heads)
        res["error"] = res["error"] or note
        return res
    except GraphError:
        raise
    except Exception as e:                               # never a 500
        raise GraphError([{"node": None, "message": f"the graph couldn't be evaluated: {type(e).__name__}: {e}"}])


def _controls_sig(controls):
    if not isinstance(controls, dict):
        return None
    try:
        return json.dumps(controls.get("controls"), sort_keys=True, default=str)
    except (TypeError, ValueError):
        return "?"


def _frame(graph, key, positions, look_like, node, client, t, bounds, groups=None, controls=None, heads=None):
    now = _time.monotonic()
    for c in [c for c, v in _CLIENTS.items() if now - v["seen"] > CLIENT_TTL]:
        del _CLIENTS[c]
    if t is None:
        t = _time.time() % 3600
    if not positions:
        positions, groups = [np.stack([np.arange(480) / 96, np.zeros(480), np.zeros(480)], 1)], None
    positions = [np.asarray(p, float) for p in positions]
    calm = bool((look_like or {}).get("calm"))
    pal = _palette(look_like)
    want = (key, node, calm, len(positions), tuple(map(tuple, np.round(np.asarray(pal.colors, float), 3))),
            _groups_sig(groups), _controls_sig(controls))   # changed groups: new scenes, never stale masks
    st = _CLIENTS.get(client) if client else None
    error = None
    if st is None or st["key"] != want:
        if bounds is None:
            allp = np.vstack(positions)
            bounds = (allp.min(0), allp.max(0))
        look = {"palette": pal, "background": 1.0, "density": 1.0, "seed": 0, "graph": graph, "calm": calm,
                "id": None}
        scenes_ = []
        for i, p in enumerate(positions):
            n = len(p)
            idx = np.round(np.arange(FRAME_SAMPLES) * (n - 1) / (FRAME_SAMPLES - 1)).astype(int)
            sc = GraphScene(FRAME_SAMPLES, look, np.random.default_rng(i), pos=p[idx], room=bounds, tube=i,
                            tubes=len(positions), leds=n, idx=idx, root=node, carry=False, preview=True,
                            groups=groups or {}, controls=controls)
            sc.clock = t * (CALM_RATE if calm else 1.0)  # graph time = t (then advanced by the calls' dt)
            scenes_.append(sc)
        st = {"key": want, "scenes": scenes_, "t": None, "f": None, "aimer": Aimer()}
        if client:
            if len(_CLIENTS) >= 32:
                del _CLIENTS[min(_CLIENTS, key=lambda c: _CLIENTS[c]["seen"])]
            _CLIENTS[client] = st
    st["seen"] = now
    dt = t - st["t"] if st["t"] is not None else 1 / 40
    # a preview polled rarely catches up with the time that passed (Smooth, Trail, Hits work with any dt), so
    # it never shows a level from seconds ago; older clients were dropped above, the hour's wrap is a frame
    dt = dt if 0 < dt <= CLIENT_TTL else 1 / 40
    f = _features(t)
    prev = st["f"] or f
    ev = {k[:-1]: max(0, f[k] - prev[k]) for k in ("beats", "kicks", "snares", "hats", "drops")}
    if calm:
        ev["snare"] = ev["drop"] = 0
    st["t"], st["f"] = t, f
    tubes, aimer = [], st["aimer"]
    aimer.heads = heads
    if heads is not None:
        aimer.begin()
    for sc in st["scenes"]:
        out = sc.render(dt, f, ev, (t / 240) % 1)
        if sc.error and error is None:
            error = str(sc.error)[:200]
        if node is not None and sc.program is not None:
            rgb = _to_rgb(out, sc.program.final_type, FRAME_SAMPLES)
        elif node is not None:
            rgb = np.zeros((FRAME_SAMPLES, 3))
        else:
            fr = np.nan_to_num(np.asarray(out, float).reshape(FRAME_SAMPLES, 3))
            rgb = fr / np.maximum(fr.max(1, keepdims=True), 1.0)
        tubes.append((np.clip(rgb, 0, 1) * 255).astype(np.uint8).tobytes().hex())
    return {"tubes": tubes, "error": error or aimer.why, **({"aims": aimer.end()} if heads is not None else {})}


scenes.SCENES["graph"] = GraphScene  # see the end of scenes.py
