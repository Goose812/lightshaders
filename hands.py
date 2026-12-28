"""Hands as an input (phase 11, docs/inputs.md "Hands"): the hands a browser's camera sees, as values for controls and
the Hand node.

Tracking runs in the browser (web/hands.js, MediaPipe's gesture recognizer on the client's GPU). The browser sends a
few numbers per hand over the WebSocket /ws/hands (server.py), at most 30 times a second; frames never reach the
server, and nothing here is written to disk.

- parse(): one message, validated (strict JSON of at most 2 kB, at most 2 hands, finite numbers clamped to their
  ranges, known gesture names) or HandsError. Per hand `gesture` is what the browser recognised (a trained gesture
  "g:<id>" when one matched, else the built-in) and `builtin` MediaPipe's own name, so a binding to a built-in gesture
  still matches while a trained one is recognised over it (matches()).
- Limiter: the rate per WebSocket (accepted messages; a flood closes it).
- Hub: the latest hands per project. One camera per project: the client that turned its camera on last owns it, the
  one before is told it was taken over. Hands are gone 0.5 s after the last message (a closed tab, a lost camera).
- Hub.tick(): once a frame, only while a camera is on or a hand is still fading out (the engine checks `busy`, one
  attribute): the hands of the project on the lights in stable slots (0 and 1; a hand keeps its slot until it has
  left), `present` easing 0..1 over 0.2 s, and with Calm on the values eased like a control's (controls.Value); with
  Calm off only CALM_OFF_TAU (the browser's 30 Hz against the engine's 40 fps, without judder). The snapshot is what graph.HANDS (the Hand node) and the control bus (the `hand` source) read.
- clean_hands(): hands.json, a project's trained gestures and the room rectangle the picture maps onto.
"""

import collections
import json
import math
import re
import threading
import time
import unicodedata

BUILTIN = ("open_palm", "closed_fist", "pointing_up", "thumb_up", "thumb_down", "victory", "iloveyou")
NONE = "none"
TRAINED_RE = re.compile(r"g:[A-Za-z0-9_-]{1,24}")      # a trained gesture: "g:" + its id in hands.json
GESTURE_ID_RE = re.compile(r"[A-Za-z0-9_-]{1,24}")
CLIENT_RE = re.compile(r"[A-Za-z0-9_-]{1,64}")
VALUES = ("x", "y", "size", "pinch", "open", "angle")    # the continuous values of a hand
LIMITS = {"x": (0.0, 1.0), "y": (0.0, 1.0), "size": (0.0, 1.0), "pinch": (0.0, 1.0), "open": (0.0, 1.0),
          "angle": (-1.0, 1.0), "score": (0.0, 1.0)}
MAX_HANDS = 2
MAX_MESSAGE = 2048                # bytes of one message
RATE = 40                         # messages a second per client: more are dropped (the browser sends at most 30) ...
RATE_WINDOW = 0.25                #     counted over this window (10 per 0.25 s), so after a backlog the newest waits
#                                   less than STALE
FLOOD = 120                       # ... and this many a second, kept up for FLOOD_SPAN s, closes the socket (a backlog
FLOOD_SPAN = 2.0                  #     after a stalled network arrives at once, but isn't sustained)
MAX_NESTING = 8                   # [ and { outside strings: a valid message has at most 4 (refused before parsing)
MAX_QUOTES = 256                  # " in a message: the largest valid one has about 130 (a device name of 60 escaped
#                                   quotes included); more is refused before counting brackets
STALE = 0.5                       # s after the last message: the hands are gone
PRESENT_TIME = 0.2                # s: `present` eases 0 -> 1 (and back) over this, smoothstep
NEW_SLOT = 1.0                    # cost of a new slot against moving a known hand (picture widths + a side change):
#                                   one hand that jumps (tracking lost for a few frames) keeps its slot
SIDE_COST = 0.3                   # a hand matched to a slot of the other side costs this much more
CLICK, CLICK_RELEASE = 0.8, 0.6   # pinch above 0.8 is a click (the control source "click"); once pressed, it ends
#                                   below 0.6 (the hold before the press needs above 0.8 throughout)
HOLD = 0.4                        # s a gesture (or click) is held before a hand-bound button presses (the default) ...
RELEASE_GRACE = 0.2               # ... and how long it must be gone before the press ends (MediaPipe drops frames)
STILL = 0.1                       # picture widths the hand may move during the hold (a hand passing by never presses)
HOLD_GAP = 0.07                   # s the gesture may be missing during the hold (one dropped message) before it restarts
EDGE = 0.02                       # a hand this close to the picture's edge (clamped there while it enters) holds nothing
CALM_OFF_TAU = 1 / 30             # s: with Calm off the values still ease this little (30 Hz in, 40 fps out)
MAX_DEVICE = 60
DEFAULT_Z = 1.5                   # m below the ceiling (layout z): the default height of the room rectangle
MAX_GESTURES, MAX_SAMPLES, POINTS = 12, 120, 63
MAX_NAME = 40
MAX_FILE = 1 << 20                # bytes of a clean hands.json
MAX_EXTRA = 4096                  # bytes of unknown keys kept (a newer version's)
EMPTY = {"gestures": [], "room": None}


class HandsError(ValueError):
    pass


def _smoothstep(x):
    x = min(1.0, max(0.0, x))
    return x * x * (3 - 2 * x)


def _no_constant(name):
    raise HandsError("Numbers must be finite (no NaN or Infinity).")


def _number(v, what):
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        raise HandsError(f"{what} must be a number.")
    try:
        v = float(v)
    except OverflowError:
        raise HandsError(f"{what} must be a finite number.") from None
    if not math.isfinite(v):
        raise HandsError(f"{what} must be a finite number.")
    return v


def _text(v, n):
    """Printable text of at most n characters (control and format characters dropped, spaces collapsed)."""
    if not isinstance(v, str):
        return None
    v = "".join(c for c in v[:4 * n] if unicodedata.category(c) not in ("Cc", "Cf", "Cs", "Co", "Cn"))
    v = " ".join(v.split())[:n]
    return v or None


def _brackets(data):
    """[ and { outside JSON strings (a device name like "Cam [2]" doesn't count), in linear time: escaped backslashes
    and quotes dropped first, then every other piece between quotes is outside a string."""
    if '"' not in data:
        return data.count("[") + data.count("{")
    out = data.replace("\\\\", "").replace('\\"', "").split('"')[::2]
    return sum(x.count("[") + x.count("{") for x in out)


def gesture_ok(name):
    """A gesture name a message, a binding or a Hand node may use: a built-in one, a trained one ("g:<id>") or none."""
    return isinstance(name, str) and (name in BUILTIN or name == NONE or TRAINED_RE.fullmatch(name) is not None)


# ------------------------------------------------------------------ one message ----
def parse(data, trained=None):
    """One message from /ws/hands (text, bytes or a decoded dict) -> {"off": True} or {"project", "client", "device",
    "hands": [{"hand", "x", "y", "size", "pinch", "open", "angle", "gesture", "score"}]}. Numbers are clamped to their
    ranges; a trained gesture the project doesn't have (trained: its set of "g:<id>", None = not checked) reads as
    "none". Raises HandsError with a readable message."""
    if isinstance(data, (bytes, bytearray)):
        if len(data) > MAX_MESSAGE:
            raise HandsError(f"A message may be at most {MAX_MESSAGE} bytes.")
        try:
            data = bytes(data).decode("utf-8")
        except UnicodeDecodeError:
            raise HandsError("A message must be UTF-8 text.") from None
    if isinstance(data, str):
        if len(data.encode("utf-8", "surrogatepass")) > MAX_MESSAGE:
            raise HandsError(f"A message may be at most {MAX_MESSAGE} bytes.")
        if data.count('"') > MAX_QUOTES:
            raise HandsError(f"A message may have at most {MAX_QUOTES} quotes.")
        if _brackets(data) > MAX_NESTING:                 # (deep nesting costs the parser; none is needed)
            raise HandsError(f"A message may have at most {MAX_NESTING} brackets ([ and {{).")
        try:
            data = json.loads(data, parse_constant=_no_constant)
        except HandsError:
            raise
        except (ValueError, RecursionError):
            raise HandsError("A message must be a JSON object.") from None
    if not isinstance(data, dict):
        raise HandsError("A message must be a JSON object.")
    if data.get("off") is True:
        return {"off": True}
    pid, client = data.get("project"), data.get("client")
    if not isinstance(pid, str) or not 0 < len(pid) <= 64:
        raise HandsError("Say which project: {\"project\": id}.")
    if not isinstance(client, str) or not CLIENT_RE.fullmatch(client):
        raise HandsError("client must be an id of 1 to 64 letters, digits, _ or -.")
    hands = data.get("hands")
    if not isinstance(hands, list):
        raise HandsError("hands must be a list (empty: no hands seen).")
    if len(hands) > MAX_HANDS:
        raise HandsError(f"At most {MAX_HANDS} hands.")
    return {"project": pid, "client": client, "device": _text(data.get("device"), MAX_DEVICE) or "Unknown device",
            "hands": [_hand(h, trained) for h in hands]}


def _hand(h, trained):
    if not isinstance(h, dict):
        raise HandsError("Each hand must be an object.")
    side = h.get("hand")
    if side not in ("left", "right"):
        raise HandsError("hand must be \"left\" or \"right\".")
    out = {"hand": side}
    for k, (lo, hi) in LIMITS.items():
        if k not in h and k not in ("x", "y"):
            out[k] = 0.0                                  # (x and y are required, the rest default to 0)
            continue
        out[k] = min(hi, max(lo, _number(h.get(k), k)))
    g = h.get("gesture", NONE)
    if g is None:
        g = NONE
    if not gesture_ok(g):
        raise HandsError(f"Unknown gesture {str(g)[:40]!r}: one of {', '.join(BUILTIN)}, none or g:<id>.")
    if g.startswith("g:") and trained is not None and g not in trained:
        g = NONE                                          # (deleted while the browser still had it)
    out["gesture"] = g
    b = h.get("builtin", NONE)
    if b is None:
        b = NONE
    if b != NONE and b not in BUILTIN:
        raise HandsError(f"Unknown built-in gesture {str(b)[:40]!r}: one of {', '.join(BUILTIN)} or none.")
    out["builtin"] = b
    return out


def matches(want, gesture, builtin):
    """Whether a binding or Hand node that wants `want` sees it: a built-in name matches the recognised gesture or
    MediaPipe's own (a trained gesture recognised over it doesn't hide it); a trained "g:<id>" only the recognised
    one. "none" and "" never match."""
    if not want or want == NONE:
        return False
    return gesture == want or (want in BUILTIN and builtin == want)


class Limiter:
    """The rate of one WebSocket: take(now) -> "ok", "drop" (RATE x RATE_WINDOW messages accepted within the last
    RATE_WINDOW s already; only accepted ones count, so a sender a little over the rate still gets RATE a second
    through, and after a backlog the newest dropped one is applied within RATE_WINDOW) or "flood" (FLOOD a
    second of any kind, kept up for FLOOD_SPAN s: the socket closes; a backlog arriving at once after a stall is
    dropped down to the rate, not closed). free(now): whether a message would be accepted now."""

    def __init__(self):
        self.all = collections.deque(maxlen=int(FLOOD * FLOOD_SPAN))
        self.ok = collections.deque(maxlen=max(1, round(RATE * RATE_WINDOW)))

    def free(self, now):
        return len(self.ok) < self.ok.maxlen or now - self.ok[0] >= RATE_WINDOW

    def take(self, now):
        self.all.append(now)
        if len(self.all) == self.all.maxlen and now - self.all[0] < FLOOD_SPAN:
            return "flood"
        if not self.free(now):
            return "drop"
        self.ok.append(now)
        return "ok"


def only_trained(hands, trained):
    """Hands of a parsed message with a trained gesture the project doesn't have (any more) read as "none"."""
    if not trained and not any(h["gesture"].startswith("g:") for h in hands):
        return hands
    return [{**h, "gesture": NONE} if h["gesture"].startswith("g:") and h["gesture"] not in (trained or ()) else h
            for h in hands]


# ------------------------------------------------------------------ the hub ----
class _Cam:
    """A project's camera: the client that owns it, and the hands of its last message."""
    __slots__ = ("token", "device", "since", "last", "times", "hands", "on")

    def __init__(self, token, device, now):
        self.token, self.device, self.since, self.last, self.on = token, device, now, now, True
        self.times = collections.deque(maxlen=64)         # when its last messages came (the rate)
        self.hands = []


class _Slot:
    """One hand of the project on the lights, kept in its slot until it has faded out."""
    __slots__ = ("hand", "raw", "val", "p", "present", "seen", "gesture", "builtin", "score", "src")

    def __init__(self, h):
        self.raw = {k: h[k] for k in VALUES}
        self.val = dict(self.raw)                         # (a new hand starts where it is: no ease from 0)
        self.p = self.present = 0.0
        self.take(h)

    def take(self, h):
        self.hand, self.gesture, self.score, self.seen, self.src = h["hand"], h["gesture"], h["score"], True, h
        self.builtin = h.get("builtin", NONE)
        self.raw = {k: h[k] for k in VALUES}


def _ease(v, goal, dt, span):
    """controls.Value's fader ease (time constant FADER_TAU, at most full travel in 1 / FADER_RATE s) over a span."""
    from controls import FADER_RATE, FADER_TAU
    if v == goal:
        return v
    want = v + (goal - v) * (1 - math.exp(-dt / FADER_TAU))
    lim = FADER_RATE * span * dt
    v += min(lim, max(-lim, want - v))
    return goal if abs(goal - v) < 1e-3 * span else v


class Hub:
    """The hands of every project with a camera (any thread; the WebSocket handlers write, the engine ticks)."""

    def __init__(self, clock=time.monotonic):
        self.clock = clock
        self.lock = threading.Lock()
        self.cams = {}                                    # pid -> _Cam: on, or off with hands that aren't stale yet
        self.trained = {}                                 # pid -> {"g:<id>"} of its hands.json (server.py keeps it)
        self.slots, self.slots_pid = [None] * MAX_HANDS, None
        self.room = (None, None)                          # (pid, (x0, y0, x1, y1, z) or None): the engine sets it
        self.snap = None
        self._lit = False                                 # a slot is still there (fading): tick() must run

    @property
    def busy(self):
        """Whether tick() has anything to do (the engine's per-frame check: no camera, nothing runs)."""
        return bool(self.cams) or self._lit

    def busy_for(self, pid):
        """busy for the project on the lights (the engine's check: another project's camera costs this one nothing)."""
        return pid in self.cams or (self._lit and self.slots_pid == pid)

    # -- the WebSocket handlers (server.py)
    def claim(self, pid, token, device):
        """A client turned its camera on for a project: it owns that project's camera now. Returns the device it took
        over from, or None."""
        with self.lock:
            now = self.clock()
            self._expire(now)
            old = self.cams.get(pid)
            took = old.device if old is not None and old.on and old.token != token else None
            if old is not None and old.token == token:
                old.on, old.device, old.last = True, device, now
            else:
                cam = self.cams[pid] = _Cam(token, device, now)
                if old is not None and not old.on and now - old.last <= STALE:
                    cam.hands, cam.last = old.hands, old.last          # (the off camera's hands still fade as before)
            return took

    def update(self, pid, token, hands):
        """The hands of one message. False if this client doesn't own the project's camera (taken over: ignored)."""
        with self.lock:
            cam = self.cams.get(pid)
            if cam is None or cam.token != token or not cam.on:
                return False
            cam.last = now = self.clock()
            cam.times.append(now)
            cam.hands = hands
            return True

    def release(self, pid, token):
        """Its camera stopped (off, the socket closed): the project has no camera; its hands go when stale."""
        with self.lock:
            cam = self.cams.get(pid)
            if cam is not None and cam.token == token:
                cam.on = False

    def owner(self, pid):
        with self.lock:
            cam = self.cams.get(pid)
            return cam.token if cam is not None and cam.on else None

    def device(self, pid):
        with self.lock:
            cam = self.cams.get(pid)
            return cam.device if cam is not None and cam.on else None

    def on(self, pid):
        return self.owner(pid) is not None

    def set_room(self, pid, room):
        """The room rectangle of the project on the lights (hands.json "room", None = the layout's bounds)."""
        r = None
        if isinstance(room, dict):
            r = tuple(float(room[k]) for k in ("x0", "y0", "x1", "y1")) + (float(room.get("z", DEFAULT_Z)),)
        self.room = (pid, r)

    def _expire(self, now):
        for pid in [p for p, c in self.cams.items() if not c.on and now - c.last > STALE]:
            del self.cams[pid]

    def _fresh(self, cam, now):
        return cam.hands if cam is not None and now - cam.last <= STALE else []

    # -- once a frame (the engine; only while busy)
    def tick(self, dt, pid, calm=True):
        """The hands of the project on the lights, eased: {"on", "room", "slots": [None or {"hand", "present", "seen",
        "gesture", "builtin", "score", "v": eased values, "raw": values as sent}] x 2}."""
        dt = max(0.0, min(float(dt), 0.25))
        with self.lock:
            now = self.clock()
            self._expire(now)
            if pid != self.slots_pid:
                self.slots, self.slots_pid = [None] * MAX_HANDS, pid
            cam = self.cams.get(pid)
            self._assign(self._fresh(cam, now))
            for i, s in enumerate(self.slots):
                if s is None:
                    continue
                d = dt / PRESENT_TIME
                s.p = min(1.0, s.p + d) if s.seen else max(0.0, s.p - d)
                s.present = _smoothstep(s.p)
                if not s.seen and s.p <= 0.0:
                    self.slots[i] = None
                    continue
                for k in VALUES:
                    if calm:
                        lo, hi = LIMITS[k]
                        s.val[k] = _ease(s.val[k], s.raw[k], dt, hi - lo)
                    else:                         # (Calm off: a light ease, so 30 Hz steps don't judder)
                        lo, hi = LIMITS[k]
                        v = s.val[k] + (s.raw[k] - s.val[k]) * (1 - math.exp(-dt / CALM_OFF_TAU))
                        s.val[k] = s.raw[k] if abs(s.raw[k] - v) < 1e-4 * (hi - lo) else v
            self._lit = any(s is not None for s in self.slots)
            room = self.room[1] if self.room[0] == pid else None
            self.snap = {"on": cam is not None and cam.on, "room": room,
                         "slots": [None if s is None else {"hand": s.hand, "present": s.present, "seen": s.seen,
                                                           "gesture": s.gesture if s.seen else NONE,
                                                           "builtin": s.builtin if s.seen else NONE, "score": s.score,
                                                           "v": dict(s.val), "raw": dict(s.raw)} for s in self.slots]}
            return self.snap

    def _assign(self, hands):
        """Match this message's hands to the slots: the cheapest pairing of picture distance (plus SIDE_COST for a
        side that changed), a new slot costing NEW_SLOT. A slot without a hand now fades out but keeps its place, so a
        hand lost for a frame or two comes back to it."""
        slots = self.slots
        srcs = [s.src for s in slots if s is not None and s.seen]
        if len(srcs) == len(hands) and all(any(h is x for x in srcs) for h in hands):
            return                                        # (the same message as the last frame: nothing new)
        best, best_cost = None, None
        n = len(slots)
        choices = [(i,) for i in range(n)] if len(hands) == 1 else [(i, j) for i in range(n) for j in range(n) if i != j] \
            if len(hands) == 2 else [()]
        for pick in choices:
            cost = 0.0
            for h, i in zip(hands, pick):
                s = slots[i]
                if s is None:
                    cost += NEW_SLOT + i * 1e-6           # (ties: the lowest free slot)
                else:
                    cost += math.hypot(h["x"] - s.raw["x"], h["y"] - s.raw["y"]) + (SIDE_COST if h["hand"] != s.hand else 0)
            if best_cost is None or cost < best_cost - 1e-9:
                best, best_cost = pick, cost
        used = set()
        for h, i in zip(hands, best):
            used.add(i)
            if slots[i] is None:
                slots[i] = _Slot(h)
            elif slots[i].src is not h:
                slots[i].take(h)
        for i, s in enumerate(slots):
            if s is not None and i not in used:
                s.seen = False

    # -- for the site
    def status(self, pid):
        """GET /api/hands: {"project", "on", "device", "rate" (messages in the last second), "hands": [{"slot", "hand",
        values..., "gesture", "score", "present"}]} (values as sent; slot and present once the engine has ticked)."""
        with self.lock:
            now = self.clock()
            cam = self.cams.get(pid)
            out, taken = [], set()
            for h in self._fresh(cam, now):
                i = None
                if self.slots_pid == pid:                 # its slot: the one it went into, or (a message newer than the
                    i = next((j for j, s in enumerate(self.slots) if s is not None and s.src is h), None)   # last tick)
                    if i is None:                         # the nearest seen one, as the next tick will most likely pair it
                        near = [(math.hypot(h["x"] - s.raw["x"], h["y"] - s.raw["y"]) + (SIDE_COST if h["hand"] != s.hand
                                 else 0), j) for j, s in enumerate(self.slots) if s is not None and j not in taken]
                        i = min(near)[1] if near else None
                    if i is not None:
                        taken.add(i)
                out.append({"slot": i, **{k: (round(v, 3) if isinstance(v, float) else v) for k, v in h.items()},
                            "present": round(self.slots[i].present, 3) if i is not None else None})
            return {"project": pid, "on": cam is not None and cam.on, "device": cam.device if cam and cam.on else None,
                    "rate": sum(now - t <= 1.0 for t in cam.times) if cam is not None else 0, "hands": out}


HUB = Hub()


# ------------------------------------------------------------------ hands.json ----
def _clean_text(v, what, n):
    t = _text(v, n + 1)
    if t is None:
        raise HandsError(f"{what} must be text.")
    if len(t) > n:
        raise HandsError(f"{what} is too long (at most {n} characters).")
    return t


def clean_hands(doc):
    """A project's hands.json -> clean, or HandsError: {"gestures": [{"id", "name", "samples": [[63 numbers], ...]}]
    (at most 12, each 1 to 120 samples of the 21 points x, y, z as web/hands.js normalises them), "room": null or
    {"x0", "y0", "x1", "y1", "z"} (layout metres: the picture's left edge at x0, its top at y0; z below the ceiling,
    default 1.5)}. Unknown keys at the top are dropped; in each gesture they are kept (at most 4 kB)."""
    if doc is None:
        return {"gestures": [], "room": None}
    if not isinstance(doc, dict):
        raise HandsError("hands must be an object: {\"gestures\": [...], \"room\": null or {...}}.")
    gs = doc.get("gestures", [])
    if gs is None:
        gs = []
    if not isinstance(gs, list):
        raise HandsError("gestures must be a list.")
    if len(gs) > MAX_GESTURES:
        raise HandsError(f"At most {MAX_GESTURES} trained gestures.")
    out, ids, names = [], set(), set()
    for g in gs:
        if not isinstance(g, dict):
            raise HandsError("Each gesture must be an object with an id, a name and samples.")
        gid = g.get("id")
        if not isinstance(gid, str) or not GESTURE_ID_RE.fullmatch(gid):
            raise HandsError("A gesture's id must be 1 to 24 letters, digits, _ or -.")
        if gid in ids:
            raise HandsError(f"Two gestures have the id {gid}.")
        ids.add(gid)
        name = _clean_text(g.get("name"), f"Gesture {gid}: the name", MAX_NAME)
        if name.lower() in names:
            raise HandsError(f"Two gestures are called “{name}”.")
        names.add(name.lower())
        smp = g.get("samples")
        if not isinstance(smp, list) or not 1 <= len(smp) <= MAX_SAMPLES:
            raise HandsError(f"Gesture “{name}”: give 1 to {MAX_SAMPLES} samples.")
        clean = []
        for s in smp:
            if not isinstance(s, list) or len(s) != POINTS:
                raise HandsError(f"Gesture “{name}”: each sample is {POINTS} numbers (21 points, x y z).")
            row = []
            for v in s:
                v = _number(v, f"Gesture “{name}”: a sample's value")
                if abs(v) > 100:
                    raise HandsError(f"Gesture “{name}”: a sample's value is out of range (at most 100 either way).")
                row.append(round(v, 4))
            clean.append(row)
        extra = {k: v for k, v in g.items() if k not in ("id", "name", "samples")}
        if extra and len(json.dumps(extra, ensure_ascii=False, default=str)) > MAX_EXTRA:
            raise HandsError(f"Gesture “{name}”: unknown fields are too big (at most {MAX_EXTRA // 1024} kB).")
        out.append({**extra, "id": gid, "name": name, "samples": clean})
    room = doc.get("room")
    if room is not None:
        if not isinstance(room, dict):
            raise HandsError("room must be null (the layout's bounds) or {\"x0\", \"y0\", \"x1\", \"y1\", \"z\"}.")
        r = {}
        for k in ("x0", "y0", "x1", "y1", "z"):
            if k == "z" and room.get(k) is None:
                r[k] = DEFAULT_Z
                continue
            v = _number(room.get(k), f"room {k}")
            if abs(v) > 1000:
                raise HandsError(f"room {k} must be within 1000 m.")
            r[k] = round(v, 4)
        if abs(r["x1"] - r["x0"]) < 0.1 or abs(r["y1"] - r["y0"]) < 0.1:
            raise HandsError("The room rectangle must be at least 0.1 m wide and deep.")
        room = r
    res = {"gestures": out, "room": room}                 # (unknown top-level keys are dropped: nothing reads them)
    if len(json.dumps(res, separators=(",", ":"))) > MAX_FILE:
        raise HandsError(f"The trained gestures are too big (at most {MAX_FILE >> 20} MB).")
    return res


def lenient(doc):
    """hands.json as read: a file that can't be used reads as no gestures and the default room."""
    try:
        return clean_hands(doc)
    except (HandsError, TypeError, ValueError):
        return {"gestures": [], "room": None}


def is_default(doc):
    return not doc.get("gestures") and doc.get("room") is None and set(doc) <= {"gestures", "room"}


def trained_names(doc):
    """The gesture names a project's hands.json adds: {"g:<id>"}."""
    return {"g:" + g["id"] for g in (doc or {}).get("gestures") or [] if isinstance(g, dict) and isinstance(g.get("id"), str)}
