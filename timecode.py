"""Timecode: the latest external position per source, for shows that follow it (docs/timeline.md "Timecode").

Two sources feed the hub:
- "mtc": MIDI Time Code from a MIDI device turned on in Inputs. controls.py hands each device's bytes to an
  `MTC` parser: quarter-frame messages (F1 0nnn dddd, eight per two frames) are assembled in order and the
  direction is taken from their order; a full-frame sysex (F0 7F <device> 01 01 hh mm ss ff F7) sets the position
  directly.
- "artnet": Art-Net OpTimeCode (0x9700) packets, which netin.py parses and passes to `HUB.feed`.

Frame rates are the four of SMPTE / MTC: 24, 25, 29.97 drop-frame and 30. Positions are converted to seconds of
real time (29.97: frame count x 1001 / 30000), so a show's playhead runs at wall-clock speed whatever the rate.
Nothing here opens a port or a device; the hub only remembers what it is given.
"""
import math
import re
import threading
import time

SOURCES = ("mtc", "artnet")
FPS_TYPES = (24, 25, 29.97, 30)
MTC_RATES = (24, 25, 29.97, 30)       # the rate bits of MTC (quarter frame 7, full frame hh): 0, 1, 2, 3
FRESH = 0.5                           # s: no code for this long counts as stopped (a show following it holds)
EXTRAPOLATE = 0.1                     # s: between messages a running code is carried forward at most this far (an MTC
#                                       quarter-frame set takes 2 frames, 83 ms at 24 fps)
DAY_FRAMES = {24: 24 * 86400, 25: 25 * 86400, 30: 30 * 86400, 29.97: 2589408}   # frames in 24 h (29.97 DF: 30 fps
#                                                                                  less 2 frames a minute but every 10th)
TC_RE = re.compile(r"(\d{1,2}):(\d{2}):(\d{2})[:;.](\d{2})")


def fps_type(fps):
    """24, 25, 29.97 or 30 for a rate given as a number close to one of them, else None."""
    if isinstance(fps, bool) or not isinstance(fps, (int, float)) or not math.isfinite(fps):
        return None
    return next((t for t in FPS_TYPES if abs(fps - t) < 0.02), None)


def real_fps(fps):
    """Frames per second of real time: 29.97 drop-frame runs at 30000 / 1001."""
    return 30000 / 1001 if fps == 29.97 else float(fps)


def nominal(fps):
    """Frame numbers per second in the label: 30 for 29.97 drop-frame."""
    return 30 if fps == 29.97 else int(fps)


def to_frames(h, m, s, f, fps):
    """A label -> frames since 00:00:00:00. 29.97 drop-frame skips the labels ;00 and ;01 of every minute except
    each tenth, so its frame count is the 30 fps count less 2 frames a minute that isn't a tenth."""
    n = ((h * 60 + m) * 60 + s) * nominal(fps) + f
    if fps == 29.97:
        mins = h * 60 + m
        n -= 2 * (mins - mins // 10)
    return n


def from_frames(n, fps):
    """Frames since 00:00:00:00 -> (h, m, s, f), wrapping at 24 h."""
    n %= DAY_FRAMES[fps]
    if fps == 29.97:                                      # (SMPTE 12M's drop-frame inverse)
        ten, rem = divmod(n, 17982)                       # frames in 10 minutes
        n += 18 * ten + (2 * ((rem - 2) // 1798) if rem > 1 else 0)
    base = nominal(fps)
    f = n % base
    s = n // base % 60
    m = n // (base * 60) % 60
    h = n // (base * 3600) % 24
    return int(h), int(m), int(s), int(f)


def to_seconds(h, m, s, f, fps):
    return to_frames(h, m, s, f, fps) / real_fps(fps)


def fmt(h, m, s, f, fps):
    """"01:02:03:04" (29.97 drop-frame: "01:02:03;04", the usual mark)."""
    return f"{h:02d}:{m:02d}:{s:02d}{';' if fps == 29.97 else ':'}{f:02d}"


def parse(text, fps):
    """"hh:mm:ss:ff" (or ";" before the frames) at a frame rate -> (h, m, s, f). ValueError with a readable reason."""
    if not isinstance(text, str) or not TC_RE.fullmatch(text.strip()):
        raise ValueError("Write the offset as hh:mm:ss:ff, for example 01:00:00:00.")
    h, m, s, f = (int(x) for x in TC_RE.fullmatch(text.strip()).groups())
    if h > 23 or m > 59 or s > 59:
        raise ValueError("The offset must be a time of day: hours 0-23, minutes and seconds 0-59.")
    if f >= nominal(fps):
        raise ValueError(f"The offset's frames must be 0-{nominal(fps) - 1} at {fps:g} fps.")
    return h, m, s, f


class Hub:
    """The latest position per source: hours, minutes, seconds, frames, the rate, when it arrived (time.monotonic())
    and which way the code moves (1 forward, -1 backward, 0 standing or not known). Thread-safe."""

    def __init__(self, clock=time.monotonic):
        self._lock = threading.Lock()
        self._pos = {}
        self.clock = clock
        self.fed = {s: 0 for s in SOURCES}                # positions taken per source (tests, the readout)

    def feed(self, source, h, m, s, f, fps, at=None, direction=None):
        """A position from `source` ("mtc" or "artnet"). fps: 24, 25, 29.97 or 30. at: when it arrived (the
        hub's clock; default now). direction: 1 / -1 / 0 when the sender's message says so (MTC quarter frames),
        else taken from the previous position. Returns False (and keeps nothing) for anything out of range."""
        rate = fps_type(fps)
        try:
            h, m, s, f = (int(x) for x in (h, m, s, f))
        except (TypeError, ValueError, OverflowError):
            return False
        if source not in SOURCES or rate is None or not (0 <= h < 24 and 0 <= m < 60 and 0 <= s < 60
                                                         and 0 <= f < nominal(rate)):
            return False
        at = self.clock() if at is None else float(at)
        n = to_frames(h, m, s, f, rate)
        with self._lock:
            old = self._pos.get(source)
            if (direction is None and old is not None and old["n"] == n and old["fps"] == rate and old["dir"]
                    and at - old["at"] < 1.5 / real_fps(rate)):
                self.fed[source] += 1                     # (the same frame again, sent twice: its first arrival stays
                return True                               # the reference, so a running code keeps running)
            if direction is None:
                if old is None or old["fps"] != rate or self.clock() - old["at"] > FRESH:
                    direction = 0
                else:
                    d = n - old["n"]
                    if abs(d) > DAY_FRAMES[rate] // 2:        # (across midnight)
                        d -= math.copysign(DAY_FRAMES[rate], d)
                    direction = (d > 0) - (d < 0)
            self._pos[source] = {"h": h, "m": m, "s": s, "f": f, "fps": rate, "n": n, "at": at,
                                 "dir": int(direction)}
            self.fed[source] += 1
        return True

    def get(self, source, now=None):
        """{"h", "m", "s", "f", "fps", "text", "secs", "age", "dir", "running"} or None. secs: the position in
        seconds when it arrived; age: seconds since; running: it arrived within FRESH s."""
        with self._lock:
            p = self._pos.get(source)
            if p is None:
                return None
            p = dict(p)
        age = max(0.0, (self.clock() if now is None else now) - p["at"])
        return {"h": p["h"], "m": p["m"], "s": p["s"], "f": p["f"], "fps": p["fps"],
                "text": fmt(p["h"], p["m"], p["s"], p["f"], p["fps"]), "secs": p["n"] / real_fps(p["fps"]),
                "age": age, "dir": p["dir"], "running": age <= FRESH}

    def seconds(self, source, now=None):
        """The position now, in seconds: the last one carried forward (or back) by its age, at most EXTRAPOLATE
        s, while the code moves. None when no code has arrived for FRESH s."""
        p = self.get(source, now)
        if p is None or not p["running"]:
            return None
        return p["secs"] + p["dir"] * min(p["age"], EXTRAPOLATE)

    def status(self, now=None):
        """GET /api/timecode: per source, the last code and whether it runs (null before any)."""
        out = {}
        for src in SOURCES:
            p = self.get(src, now)
            out[src] = None if p is None else {
                "code": p["text"], "fps": p["fps"], "age": round(min(p["age"], 1e6), 2), "running": p["running"],
                "direction": {1: "forward", -1: "backward"}.get(p["dir"], "still")}
        return out

    def clear(self, source=None):
        with self._lock:
            if source is None:
                self._pos.clear()
            else:
                self._pos.pop(source, None)


HUB = Hub()


class MTC:
    """MIDI Time Code from one MIDI device, into the hub (source "mtc").

    Quarter frames: piece n (0-7) carries a nibble: 0/1 frames, 2/3 seconds, 4/5 minutes, 6/7 hours and the rate
    (piece 7, bits 1-2). Running forward the pieces come 0, 1, ... 7; backward 7, 6, ... 0. A set is taken only
    when all eight arrived in order in one direction (anything else starts the set again). The value is the frame
    on which the set's first piece was sent, and the eighth arrives two frames later, so the position taken is
    the value plus 2 frames running forward and minus 2 running backward (MIDI Time Code spec, "quarter frame
    messages"). A full-frame sysex (sent on a locate, with the transport stopped) sets the position as it is and
    starts the quarter-frame set again."""

    def __init__(self, hub=None, source="mtc"):
        self.hub = hub if hub is not None else HUB
        self.source = source
        self.pieces = {}
        self.last = None                                  # the last piece number taken
        self.dir = 0
        self.sysex = None                                 # a full frame being read across messages (bytes so far)
        self.sets = self.full = 0                         # (tests)

    def reset(self):
        self.pieces, self.last, self.dir = {}, None, 0

    def feed(self, data, at=None):
        """Raw bytes of one MIDI message (or several). Only F1 quarter frames and the full-frame sysex are read;
        everything else is skipped. Never raises."""
        try:
            raw = bytes(data)
        except (TypeError, ValueError):
            return
        i = 0
        while i < len(raw):
            b = raw[i]
            if self.sysex is not None:                    # (inside a sysex that began in an earlier message)
                if b == 0xF7 or b < 0x80:
                    self.sysex += bytes([b])
                    i += 1
                    if b == 0xF7 or len(self.sysex) > 12:
                        self._sysex(self.sysex, at)
                        self.sysex = None
                    continue
                if b < 0xF8:                              # (a status byte other than realtime ends it unfinished)
                    self.sysex = None
                else:
                    i += 1
                    continue
            if b == 0xF1:
                if i + 1 < len(raw) and raw[i + 1] < 0x80:
                    self.quarter(raw[i + 1] >> 4, raw[i + 1] & 0x0F, at)
                    i += 2
                else:
                    i += 1
            elif b == 0xF0:
                self.sysex = b"\xf0"
                i += 1
            else:
                i += 1

    def _sysex(self, msg, at):
        # F0 7F <device> 01 01 hh mm ss ff F7: a full frame (device 7F is "all"; any device id is taken)
        if len(msg) == 10 and msg[1] == 0x7F and msg[3] == 0x01 and msg[4] == 0x01 and msg[9] == 0xF7:
            hh, mm, ss, ff = msg[5], msg[6], msg[7], msg[8]
            rate = MTC_RATES[(hh >> 5) & 0x03]
            if self.hub.feed(self.source, hh & 0x1F, mm, ss, ff, rate, at=at, direction=0):
                self.full += 1
            self.reset()

    def quarter(self, piece, value, at=None):
        """One quarter-frame message: piece 0-7, value its nibble."""
        if not (0 <= piece <= 7):
            return
        d = 0
        if self.last is not None:
            d = 1 if piece == (self.last + 1) % 8 else -1 if piece == (self.last - 1) % 8 else 0
        self.last = piece
        if d == 0 or (self.dir and d != self.dir):        # out of order, or the direction changed: start again
            self.pieces = {}
        self.dir = d
        first = 0 if d > 0 else 7 if d < 0 else None      # (a set begins at piece 0 forward, at 7 backward)
        if self.pieces and first is not None and first not in self.pieces:
            self.pieces = {}                              # (it began at the other end before the direction was known)
        if not self.pieces and piece not in ((0, 7) if first is None else (first,)):
            return
        self.pieces[piece] = value
        if len(self.pieces) < 8:
            return
        p = self.pieces
        self.pieces = {}
        ff = p[0] | (p[1] & 0x01) << 4
        ss = p[2] | (p[3] & 0x03) << 4
        mm = p[4] | (p[5] & 0x03) << 4
        hh = p[6] | (p[7] & 0x01) << 4
        rate = MTC_RATES[(p[7] >> 1) & 0x03]
        if not (hh < 24 and mm < 60 and ss < 60 and ff < nominal(rate)):
            return
        way = 1 if self.dir > 0 else -1
        n = to_frames(hh, mm, ss, ff, rate) + 2 * way      # (two frames have passed since the set's first piece)
        h, m, s, f = from_frames(n, rate)
        if self.hub.feed(self.source, h, m, s, f, rate, at=at, direction=way):
            self.sets += 1
