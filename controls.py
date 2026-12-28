"""Controls: MIDI faders, knobs and pads, and the on-screen controller, as values effects can use (docs/inputs.md).

A project has named controls (projects.py: controls.json, the office's mapping/controls.json), each a
"fader" or a "button", optionally bound to a MIDI message or to the on-screen controller, optionally with an
action (brightness, play an effect, toggle Calm, or step the show on the lights: GO, Back, Stop show).
Three sources feed one bus:

- MIDI devices on this computer: Windows' own MIDI API (winmm through ctypes, no extra package). A device is
  opened only once it is turned on in Inputs (root midi.json, per computer); unplugged devices are found
  again by name within a few seconds.
- The on-screen controller: 8 faders and 8 pads (POST /api/controls/screen).
- Tests and the sandbox: a fake backend (ROOMLIGHTS_FAKE_MIDI=1) with virtual devices that can be plugged,
  unplugged and made to send bytes.

The engine calls Bus.tick(dt) once per frame: it drains the queue of incoming messages, binds a control
that is learning, eases every value while the project's Calm is on (faders rise and fall in about 0.15 s, a button's
`pressed` eases over 0.2 s, so nothing ever jumps or flashes; with Calm off they arrive as sent), runs actions, and
returns the snapshot node graphs read
(graph.CONTROLS). Nothing here ever raises into the render loop.

MIDI out (MidiOut, docs/outputs.md): outputs turned on in Outputs get the controls' state back, so a
controller's pads light up and its motor faders follow, and the cue messages of the project's outputs. They are
sent from a thread of their own, which only runs while an output is on.
"""

import collections
import ctypes
import math
import os
import sys
import threading
import time
from pathlib import Path

import netin                     # OSC, Art-Net and sACN in (only listens once a project turns one on)

SCREEN_FADERS = SCREEN_PADS = 8
FADER_TAU = 0.04                 # s: exponential ease of a fader (10-90 % in about 0.13 s) ...
FADER_RATE = 1 / 0.15            # ... and at most full travel in 0.15 s
PRESS_TIME = 0.2                 # s: a button's `pressed` eases 0 -> 1 (and back) over this, smoothstep
BRIGHT_RATE = 150.0              # %/s: a brightness action moves the lights at most this fast
BRIGHT_SAVE_AFTER = 0.6          # s: once settled this long, the brightness is saved (and named in the activity line)
LEARN_TIMEOUT = 30.0             # s
LEARNED_FOR = 5.0                # s: how long live() reports the last successful Learn
RESCAN_ON = 0.5                  # s: hot-plug: look for devices this often while one is turned on ...
RESCAN_EVERY = 2.0               # s: ... and this often for ASKED_FOR s after Inputs asked (else never)
ASKED_FOR = 30.0
RECENT = 20                      # messages kept for Inputs
MAX_QUEUE = 4096                 # raw messages waiting for the next frame (a flood can't eat memory)
MAX_DRAIN = 2048                 # raw messages read per frame at most ...
MAX_EVENTS = 512                 # ... and parsed messages handled per frame at most (the rest wait for the next)
MAX_BYTES = 1024                 # per raw message
FAKE_BYTES = 64                  # per message sent through the fake backend (POST /api/midi/fake)
MAX_MIDI_KEYS = 1024             # (channel, type, number) values kept for MIDI In nodes
MAX_ENABLED = 32
MAX_NAME = 64
BLINK_STEP, BLINK_STEPS = 0.1, 6   # s, steps: a pad whose press was refused blinks off/on three times (profiled pads)
OUT_STEP = 0.025                 # s: how often the MIDI-out thread looks for something to send
OUT_RATE, OUT_WINDOW = 50, 1.05  # messages to one output in any second (a little over one, for jitter)
CUE_OFF = 0.1                    # s: a cue's note (or cc) goes back to 0 after this
CUE_LATE = 1.0                   # s: a cue message that couldn't leave by then is dropped
HUNG = 2.0                       # s in one call into a driver: its outputs read "error"
ECHO = 0.03                      # s: a message that comes straight back from an output's own port is ignored
DEFAULT_PAD_ON, DEFAULT_PAD_OFF = "#cafe03", "#000000"   # a profiled pad without its own colours (midi_profiles.DEFAULT_*)
SEEN_KEYS = 256                 # (type, channel, number) remembered per device for the picture in Inputs
MOVED_KEYS = 48                  # ... of which the live feed sends at most this many per device (what just moved)
MOVED_FOR = 1.0                  # s: how long a moved control stays in the live feed (the site fades its highlight)
WHO = {"midi": "MIDI", "screen": "on-screen controller", "osc": "OSC", "artnet": "Art-Net", "sacn": "sACN",
       "hand": "camera"}
NET_SAVE_AFTER = 0.6             # s: (network inputs) an OSC brightness or layer level is saved once it has rested this long
NET_ACT_EVERY = 0.25            # s: (network inputs) calm, play and show actions from OSC run at most this often; a burst
                                 # keeps only the latest of each kind (no queue grows, no state saved per message)
NET_PENDING_MAX = 64             # (network inputs) actions waiting at most; past that the oldest is dropped and counted
PICK_SETTLE = 0.15               # s: a pick control's choice must hold this long before it plays (a fader sweeping past
#                                  other slots, a console's fade, never plays what lies between)
SHOW_ACTIONS = ("show_go", "show_back", "show_stop")   # projects.SHOW_ACTIONS
TAP_ACTIONS = ("tap", "tap_half", "tap_double", "tap_listen")      # tap.py
SLOT_ACTIONS = ("slot_go", "slot_back", "slot_stop", "slot_flash", "page_next", "page_prev", "page_to")     # playback.py
CATCH = 0.02                     # a fader this close to its list's level takes it over (a 7-bit fader's step is 0.008)
IN_HAND = 0.5                    # s: a fader that has just set a level holds it, before the engine says so itself
MEDIA_ACTIONS = ("scene", "scene_next", "projection_black", "media")   # projection (phase 13): projects._media_action
_DATA_LEN = {0x80: 2, 0x90: 2, 0xA0: 2, 0xB0: 2, 0xC0: 1, 0xD0: 1, 0xE0: 2}
_COMMON_LEN = {0xF1: 1, 0xF2: 2, 0xF3: 1, 0xF4: 0, 0xF5: 0, 0xF6: 0}


def _noop(*a, **k):
    pass


def _profiles():
    """The controller profiles (midi_profiles.py), loaded the first time they are needed."""
    import midi_profiles
    return midi_profiles.library()


# ------------------------------------------------------------------ MIDI parsing ----
def parse(data):
    """Raw MIDI bytes -> [{"channel": 1..16, "type": "cc" | "note", "number", "value", "on"}]. Only control
    changes and notes are kept (a note-on with velocity 0 is a note-off); everything else (program
    changes, pitch bend, sysex, clock and other realtime bytes) is skipped, and garbage, stray data bytes
    and truncated messages are dropped. Running status is understood. Never raises."""
    try:
        if isinstance(data, (bytes, bytearray)):
            raw = bytes(data[:MAX_BYTES])
        elif isinstance(data, (list, tuple)):
            raw = bytes(b for b in data[:MAX_BYTES] if isinstance(b, int) and not isinstance(b, bool) and 0 <= b <= 255)
            if len(raw) != min(len(data), MAX_BYTES):
                return []                                # a value that isn't a byte: the whole message is suspect
        else:
            return []
    except (TypeError, ValueError):
        return []
    out, status, need, buf, i = [], None, 0, [], 0
    while i < len(raw):
        b = raw[i]
        i += 1
        if b >= 0xF8:                                    # realtime (clock, start, stop, ...): may sit anywhere
            continue
        if b == 0xF0:                                    # sysex: skipped up to its end
            while i < len(raw) and raw[i] != 0xF7 and raw[i] < 0x80:
                i += 1
            if i < len(raw) and raw[i] == 0xF7:
                i += 1
            status, buf = None, []
            continue
        if b >= 0xF0:                                    # system common: skip its data; cancels running status
            n = _COMMON_LEN.get(b, 0)
            while n and i < len(raw) and raw[i] < 0x80:
                i, n = i + 1, n - 1
            status, buf = None, []
            continue
        if b >= 0x80:                                    # a new channel message (an unfinished one is dropped)
            status, need, buf = b, _DATA_LEN[b & 0xF0], []
            continue
        if status is None:                               # a data byte without a status: garbage
            continue
        buf.append(b)
        if len(buf) < need:
            continue
        kind, ch = status & 0xF0, (status & 0x0F) + 1
        if kind == 0xB0:
            out.append({"channel": ch, "type": "cc", "number": buf[0], "value": buf[1], "on": buf[1] >= 64})
        elif kind == 0x90:
            out.append({"channel": ch, "type": "note", "number": buf[0], "value": buf[1], "on": buf[1] > 0})
        elif kind == 0x80:
            out.append({"channel": ch, "type": "note", "number": buf[0], "value": 0, "on": False})
        buf = []                                         # running status: the next data bytes reuse it
    return out


def unpack_short(p1):
    """A winmm MIM_DATA dwParam1 (status | data1 << 8 | data2 << 16) -> the message's bytes."""
    p1 = int(p1) & 0xFFFFFF
    st = p1 & 0xFF
    n = _DATA_LEN.get(st & 0xF0, 0) if 0x80 <= st < 0xF0 else _COMMON_LEN.get(st, 0) if st >= 0xF0 else 0
    return bytes([st, (p1 >> 8) & 0x7F, (p1 >> 16) & 0x7F][:1 + n])


def _num(v):
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return None
    try:
        v = float(v)
    except (OverflowError, ValueError):
        return None
    return v if math.isfinite(v) else None


def _smoothstep(x):
    x = min(1.0, max(0.0, x))
    return x * x * (3 - 2 * x)


# ------------------------------------------------------------------ a value ----
class Value:
    """One eased input: raw 0..1 and down (pressed or not) as they arrive; value follows raw (an
    exponential ease, at most full travel in 0.15 s) and pressed follows down (smoothstep over 0.2 s).

    A press is latched: once down, `pressed` eases all the way to 1 even if the release came 30 ms later
    (or in the same packet), then eases out, so a short pad hit is a soft but full pulse. With latch=True (a
    note, a pad, a button), a hit's level is also reached before its release takes the value down."""

    __slots__ = ("raw", "down", "value", "p", "pressed", "hold", "after")

    def __init__(self, raw=0.0, down=None):
        self.raw = min(1.0, max(0.0, float(raw)))
        self.down = (self.raw >= 0.5) if down is None else bool(down)
        self.value = self.raw
        self.p = 1.0 if self.down else 0.0
        self.pressed = self.p
        self.hold = False                                # a press still easing in (kept up after a quick release)
        self.after = None                                # latched release: raw once value has reached the hit

    def set(self, raw, down, latch=False):
        raw, down = min(1.0, max(0.0, float(raw))), bool(down)
        if down and not self.down:
            self.hold = True
        if latch and not down and self.value < self.raw:
            self.after = raw                             # the hit is reached first, then released
        else:
            self.raw, self.after = raw, None
        self.down = down

    def release(self):
        """Its device went away: let go (a note held down would otherwise stay on)."""
        self.set(0.0, False, latch=True)

    def settled(self):
        return (self.value == self.raw and self.after is None and not self.hold
                and self.p == (1.0 if self.down else 0.0))

    def step(self, dt, raw=False):
        if raw:                                          # Calm off: no easing, value = raw and pressed = down. A hit
            self.value = self.raw                        # released within the same frame still shows for that frame
            if self.after is not None:
                self.raw, self.after = self.after, None
            self.p = self.pressed = 1.0 if (self.down or self.hold) else 0.0
            self.hold = False
            return
        if self.value != self.raw:
            want = self.value + (self.raw - self.value) * (1 - math.exp(-dt / FADER_TAU))
            lim = FADER_RATE * dt
            self.value += min(lim, max(-lim, want - self.value))
            if abs(self.raw - self.value) < 1e-3:       # (a MIDI step is 1/127)
                self.value = self.raw
        if self.after is not None and self.value == self.raw:
            self.raw, self.after = self.after, None
        goal = 1.0 if (self.down or self.hold) else 0.0
        if self.p != goal:
            d = dt / PRESS_TIME
            self.p = min(goal, self.p + d) if goal > self.p else max(goal, self.p - d)
            self.pressed = _smoothstep(self.p)
        if self.hold and self.p >= 1.0:
            self.hold = False


def defaults_snapshot(controls):
    """The values graphs see for a project's controls before any input: each control's default (for the
    simulator of a project that isn't on the lights)."""
    out = {}
    for c in controls or []:
        if isinstance(c, dict) and isinstance(c.get("id"), str):
            v = Value(_num(c.get("default")) or 0.0)
            out[c["id"]] = (v.value, v.pressed, v.raw)
    return {"controls": out, "midi": {}}


# ------------------------------------------------------------------ backends ----
class FakeBackend:
    """Virtual MIDI devices for tests and the sandbox: plug(), unplug() and send() (POST /api/midi/fake)."""

    name = "fake"
    MAX_DEVICES = 8

    def __init__(self, devices=("Fake Faders", "Fake Pads")):
        self.lock = threading.Lock()
        self.online = {d: True for d in devices}
        self.opened = {}                                 # name -> sink(name, bytes)
        self.opens = []                                  # (tests) every open, in order
        self.outs = {d: True for d in devices}           # outputs with the same names
        self.outs_open, self.out_opens = set(), []
        self.got = collections.deque(maxlen=2000)        # (output, bytes) it was sent

    def list(self):
        with self.lock:
            return [d for d, on in self.online.items() if on]

    def open(self, name, sink):
        with self.lock:
            if not self.online.get(name):
                raise OSError(f"{name} isn't connected")
            self.opened[name] = sink
            self.opens.append(name)

    def close(self, name):
        with self.lock:
            self.opened.pop(name, None)

    def is_open(self, name):
        """False once its handle went dead (unplugged, even if it was plugged back since)."""
        with self.lock:
            return name in self.opened

    def plug(self, name):
        with self.lock:
            if name not in self.online and len(self.online) >= self.MAX_DEVICES:
                raise ValueError(f"At most {self.MAX_DEVICES} fake devices.")
            self.online[name] = True

    def unplug(self, name):
        with self.lock:
            if name not in self.online:
                raise KeyError(name)
            self.online[name] = False
            self.opened.pop(name, None)                  # an unplugged device's handle goes dead

    def send(self, name, data):
        """Deliver raw bytes as if the device sent them: True if it is plugged in and open (turned on)."""
        with self.lock:
            sink = self.opened.get(name) if self.online.get(name) else None
        if sink is None:
            return False
        sink(name, bytes(data))
        return True

    def shutdown(self):
        with self.lock:
            self.opened.clear()
            self.outs_open.clear()

    # -- outputs: they record what they get
    def out_list(self):
        with self.lock:
            return [d for d, on in self.outs.items() if on]

    def out_open(self, name):
        with self.lock:
            if not self.outs.get(name):
                raise OSError(f"{name} isn't connected")
            self.outs_open.add(name)
            self.out_opens.append(name)

    def out_close(self, name):
        with self.lock:
            self.outs_open.discard(name)

    def out_is_open(self, name):
        with self.lock:
            return name in self.outs_open

    def out_send(self, name, data):
        with self.lock:
            if name not in self.outs_open:
                raise OSError(f"{name} isn't connected")
            self.got.append((name, bytes(data)))

    def out_sysex(self, name, data):
        """A system exclusive message (a profile's mode switch, a Launchpad's RGB light): recorded like the others."""
        self.out_send(name, data)

    def out_plug(self, name, on=True):
        with self.lock:
            if name not in self.outs and (not on or len(self.outs) >= self.MAX_DEVICES):
                raise ValueError(f"At most {self.MAX_DEVICES} fake devices.") if on else KeyError(name)
            self.outs[name] = on
            if not on:
                self.outs_open.discard(name)


if sys.platform == "win32":
    from ctypes import wintypes

    class MIDIINCAPSW(ctypes.Structure):
        _fields_ = [("wMid", wintypes.WORD), ("wPid", wintypes.WORD), ("vDriverVersion", wintypes.UINT),
                    ("szPname", wintypes.WCHAR * 32), ("dwSupport", wintypes.DWORD)]

    MIDIINPROC = ctypes.WINFUNCTYPE(None, wintypes.HANDLE, wintypes.UINT, ctypes.c_size_t, ctypes.c_size_t,
                                    ctypes.c_size_t)

    class MIDIOUTCAPSW(ctypes.Structure):
        _fields_ = [("wMid", wintypes.WORD), ("wPid", wintypes.WORD), ("vDriverVersion", wintypes.UINT),
                    ("szPname", wintypes.WCHAR * 32), ("wTechnology", wintypes.WORD), ("wVoices", wintypes.WORD),
                    ("wNotes", wintypes.WORD), ("wChannelMask", wintypes.WORD), ("dwSupport", wintypes.DWORD)]
else:                                                    # (other systems: no winmm; the structure for tests)
    class MIDIINCAPSW(ctypes.Structure):
        _fields_ = [("wMid", ctypes.c_uint16), ("wPid", ctypes.c_uint16), ("vDriverVersion", ctypes.c_uint32),
                    ("szPname", ctypes.c_wchar * 32), ("dwSupport", ctypes.c_uint32)]

    MIDIINPROC = None

class MIDIHDR(ctypes.Structure):
    """mmsystem.h's MIDIHDR: a long (sysex) message for midiOutLongMsg."""
    _fields_ = [("lpData", ctypes.c_void_p), ("dwBufferLength", ctypes.c_uint32), ("dwBytesRecorded", ctypes.c_uint32),
                ("dwUser", ctypes.c_size_t), ("dwFlags", ctypes.c_uint32), ("lpNext", ctypes.c_void_p),
                ("reserved", ctypes.c_size_t), ("dwOffset", ctypes.c_uint32), ("dwReserved", ctypes.c_size_t * 8)]


CALLBACK_FUNCTION = 0x00030000
MIM_CLOSE = 0x3C2
MIM_DATA = 0x3C3
MIM_LONGDATA = 0x3C4             # a sysex arrived in one of the buffers given with midiInAddBuffer (MTC full frames)
MIM_LONGERROR = 0x3C6            # a broken sysex in one of them: nothing to read, the buffer goes back all the same
IN_SYSEX_BUFFERS, IN_SYSEX_SIZE = 8, 256   # per input: buffers for incoming sysex (re-added after each, between frames)
MMSYSERR_NOERROR = 0
MHDR_DONE = 0x1
SYSEX_WAIT = 0.5                 # s: a sysex the driver hasn't finished by then is left to it (its buffer kept)
MAX_SYSEX = 512
SYSEX_BATCH = 81                 # lights per batched sysex (a Launchpad's colourspecs: 7 + 81 x 5 + 1 bytes)
SYSEX_RETRY = 30.0               # s: how long an output whose driver didn't finish a sysex gets none
MAX_HELD = 32                    # sysex buffers a driver may still hold per output; past that, no more sysex to it
SYSEX_STALLED = "its driver doesn't finish system exclusive messages (tried again every 30 s)"


def unique_names(names):
    """Device names made unique the way Inputs shows them: a second "nanoKONTROL2" is "nanoKONTROL2 (2)"
    (never a name another device already has)."""
    clean = [" ".join(str(n).split())[:MAX_NAME] or "MIDI device" for n in names]
    reserved, used, out = set(clean), set(), []
    for n in clean:
        if n not in used:
            out.append(n)
            used.add(n)
            continue
        k = 2
        while f"{n} ({k})" in used or f"{n} ({k})" in reserved:
            k += 1
        out.append(f"{n} ({k})")
        used.add(out[-1])
    return out


class WinMMBackend:
    """MIDI input through Windows' winmm.dll (ctypes): devices are listed and opened by name (their numbers
    change when something is plugged in). The callback only appends to a queue; the engine reads it."""

    name = "winmm"

    def __init__(self, dll=None):
        self.dll = dll
        self.lock, self.load = threading.Lock(), threading.Lock()
        self.handles = {}                                # name -> (handle, instance id)
        self.sinks = {}                                  # instance id -> (name, sink)
        self.idents = {}                                 # name -> (index, wMid, wPid) when it was opened
        self.current = {}                                # name -> (index, wMid, wPid) at the last listing
        self.dead = set()                                # instance ids whose device closed (MIM_CLOSE)
        self.count = None                                # devices at the last listing ...
        self.dips = 0                                    # ... and how often a listing found fewer than before
        self.open_dips = {}                              # name -> dips when it was opened
        self.next_id = 1
        self.outs, self.out_now = {}, {}                 # name -> (handle, (index, wMid, wPid), dips); the last listing
        self.out_dips, self.out_ready = 0, False
        self.held = []                                   # (handle, buffer, MIDIHDR) of sysex messages a driver still had
        self.in_bufs, self.raw_sinks = {}, {}            # sysex in: instance id -> {MIDIHDR address: (buffer, MIDIHDR)}; -> (name, sink)
        self.long_done = collections.deque()             # (instance id, MIDIHDR address) filled, for recycle()
        self.rc_log, self.rc_seen = print, set()         # sysex in: a failed winmm call, logged once per (call, code)
        self._cb = MIDIINPROC(self._callback) if MIDIINPROC is not None and dll is None else None   # kept: winmm calls it

    def _winmm(self):
        with self.load:                                  # (inputs and outputs ask from threads of their own)
            return self._load_winmm()

    def _load_winmm(self):
        if self.dll is None:
            d = ctypes.WinDLL("winmm")
            d.midiInGetNumDevs.restype = wintypes.UINT
            d.midiInGetDevCapsW.argtypes = [ctypes.c_size_t, ctypes.POINTER(MIDIINCAPSW), wintypes.UINT]
            d.midiInGetDevCapsW.restype = wintypes.UINT
            d.midiInOpen.argtypes = [ctypes.POINTER(wintypes.HANDLE), wintypes.UINT, MIDIINPROC, ctypes.c_size_t,
                                     wintypes.DWORD]
            d.midiInOpen.restype = wintypes.UINT
            for fn in ("midiInStart", "midiInStop", "midiInReset", "midiInClose"):
                getattr(d, fn).argtypes = [wintypes.HANDLE]
                getattr(d, fn).restype = wintypes.UINT
            d.midiInGetID.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.UINT)]
            d.midiInGetID.restype = wintypes.UINT
            for fn in ("midiInPrepareHeader", "midiInUnprepareHeader", "midiInAddBuffer"):   # (sysex in: MTC)
                getattr(d, fn).argtypes = [wintypes.HANDLE, ctypes.POINTER(MIDIHDR), wintypes.UINT]
                getattr(d, fn).restype = wintypes.UINT
            self.dll = d
        return self.dll

    def _callback(self, handle, msg, instance, p1, p2):
        # winmm's thread: no locks, no calls into the system; data is appended, a close only flagged
        if msg == MIM_DATA:
            hit = self.sinks.get(instance)
            if hit is not None:
                hit[1](hit[0], p1)
        elif msg == MIM_CLOSE:
            self.dead.add(instance)
        elif msg == MIM_LONGDATA:
            self._long_data(instance, p1)
        elif msg == MIM_LONGERROR:
            self._long_data(instance, p1, broken=True)

    # -- sysex in (MTC full frames, timecode.py). Each open input gets IN_SYSEX_BUFFERS prepared buffers. A buffer the
    # driver filled is copied in the callback and handed back by recycle(), which the bus calls between frames
    # (winmm forbids calls into it from its callback). close() resets the input, which returns every buffer, then
    # unprepares them before closing.
    def _long_data(self, instance, p1, broken=False):
        try:
            bufs = self.in_bufs.get(instance)
            if bufs is None or not p1 or p1 not in bufs:
                return
            n = 0 if broken else min(int(MIDIHDR.from_address(p1).dwBytesRecorded), IN_SYSEX_SIZE)
            hit = self.raw_sinks.get(instance)
            if n and hit is not None:
                hit[1](hit[0], ctypes.string_at(bufs[p1][0], n))
            self.long_done.append((instance, p1))
        except Exception:                                # (winmm's thread: never raise into it)
            pass

    def _add_in_buffers(self, h, iid):
        """Prepare and add the sysex buffers of a newly opened input. A driver (or a test's stand-in) without them
        still opens: only full-frame MTC is then missed."""
        d, size = self.dll, ctypes.sizeof(MIDIHDR)
        if not all(hasattr(d, fn) for fn in ("midiInPrepareHeader", "midiInUnprepareHeader", "midiInAddBuffer")):
            return
        bufs = {}
        for _ in range(IN_SYSEX_BUFFERS):
            buf = ctypes.create_string_buffer(IN_SYSEX_SIZE)
            hdr = MIDIHDR()
            hdr.lpData = ctypes.cast(buf, ctypes.c_void_p)
            hdr.dwBufferLength = IN_SYSEX_SIZE
            if self._rc("midiInPrepareHeader", d.midiInPrepareHeader(h, ctypes.byref(hdr), size)):
                break
            bufs[ctypes.addressof(hdr)] = (buf, hdr)
            if self._rc("midiInAddBuffer", d.midiInAddBuffer(h, ctypes.byref(hdr), size)):
                break
        self.in_bufs[iid] = bufs

    def _rc(self, call, rc):
        """True if a winmm call failed; logged once per (call, code)."""
        try:
            rc = int(rc)
        except (TypeError, ValueError):
            return False
        if rc == MMSYSERR_NOERROR:
            return False
        if (call, rc) not in self.rc_seen:
            self.rc_seen.add((call, rc))
            try:
                self.rc_log(f"! MIDI in: {call} error {rc} (MTC full frames from this device may be missed)")
            except Exception:
                pass
        return True

    def recycle(self):
        """Give the filled sysex buffers back to their inputs (the bus, between frames). Cheap when there are none.
        The lock is held through midiInAddBuffer, so close() can't unprepare meanwhile; close() holds it through the
        driver's calls, which can hang while a device is unplugged, so a busy lock leaves the work to the next frame
        (the render thread never waits on a driver)."""
        if not self.long_done or not self.lock.acquire(blocking=False):
            return
        try:
            while self.long_done:
                try:
                    iid, addr = self.long_done.popleft()
                except IndexError:
                    return
                h = next((hh for hh, i in self.handles.values() if i == iid), None)
                item = self.in_bufs.get(iid, {}).get(addr)
                if h is None or item is None:
                    continue
                try:
                    item[1].dwBytesRecorded = 0
                    self._rc("midiInAddBuffer", self.dll.midiInAddBuffer(h, ctypes.byref(item[1]), ctypes.sizeof(MIDIHDR)))
                except Exception:
                    pass
        finally:
            self.lock.release()

    def _drop_in_buffers(self, h, iid):
        bufs = self.in_bufs.pop(iid, None) or {}
        for _buf, hdr in bufs.values():
            try:
                self._rc("midiInUnprepareHeader", self.dll.midiInUnprepareHeader(h, ctypes.byref(hdr), ctypes.sizeof(MIDIHDR)))
            except Exception:
                pass

    def _listing(self):
        """[(name made unique, (index, wMid, wPid))] in winmm's order; remembered for is_open()."""
        d = self._winmm()
        raw, ids = [], []
        for i in range(int(d.midiInGetNumDevs()) & 0xFFFF):
            caps = MIDIINCAPSW()
            if d.midiInGetDevCapsW(i, ctypes.byref(caps), ctypes.sizeof(caps)) == MMSYSERR_NOERROR:
                raw.append(caps.szPname)
                ids.append((i, int(caps.wMid), int(caps.wPid)))
            else:
                raw.append(f"MIDI device {i + 1}")
                ids.append((i, None, None))
        out = list(zip(unique_names(raw), ids))
        with self.lock:
            if self.count is not None and len(out) < self.count:
                self.dips += 1                           # something was unplugged: it may come back at our number
            self.count = len(out)
            self.current = dict(out)
        return out

    def device_names(self):
        """The input devices' names in winmm's order (made unique)."""
        return [n for n, _ in self._listing()]

    def list(self):
        return self.device_names()

    def is_open(self, name):
        """False if its handle went dead (Windows closed it: unplugged), if that name now stands for another
        device number, maker or model, or if a listing since it was opened found fewer devices (a device
        unplugged and plugged back at the same number between two scans). Cheap: one call. (midiInGetID
        alone isn't proof: some winmm versions answer from the handle without asking the driver.)"""
        with self.lock:
            h, iid = self.handles.get(name, (None, None))
            if h is None or iid in self.dead or self.current.get(name) != self.idents.get(name):
                return False
            if self.open_dips.get(name) != self.dips:
                return False
            index = self.idents[name][0]
        try:
            got = wintypes.UINT()
            if self._winmm().midiInGetID(h, ctypes.byref(got)) != MMSYSERR_NOERROR:
                return False
            return int(got.value) == index
        except Exception:
            return False

    def open(self, name, sink):
        d = self._winmm()
        listing = dict(self._listing())
        names = list(listing)
        if name not in names:
            raise OSError(f"{name} isn't connected")
        with self.lock:
            iid, self.next_id = self.next_id, self.next_id + 1
            self.sinks[iid] = (name, lambda n, p1: sink(n, unpack_short(p1)))
        h = wintypes.HANDLE()
        rc = d.midiInOpen(ctypes.byref(h), names.index(name), self._cb, iid, CALLBACK_FUNCTION)
        if rc != MMSYSERR_NOERROR:
            with self.lock:
                self.sinks.pop(iid, None)
            raise OSError(f"Windows couldn't open {name} (midiInOpen error {rc}; is another program using it?)")
        self.raw_sinks[iid] = (name, sink)               # (sysex in: MTC full frames)
        try:
            self._add_in_buffers(h, iid)
        except Exception:
            pass
        rc = d.midiInStart(h)
        if rc != MMSYSERR_NOERROR:
            if self.in_bufs.get(iid):
                d.midiInReset(h)
                self._drop_in_buffers(h, iid)
            d.midiInClose(h)
            with self.lock:
                self.sinks.pop(iid, None)
            self.raw_sinks.pop(iid, None)
            self.in_bufs.pop(iid, None)
            raise OSError(f"Windows couldn't start {name} (midiInStart error {rc})")
        with self.lock:
            self.handles[name] = (h, iid)
            self.idents[name] = listing[name]
            self.open_dips[name] = self.dips

    def close(self, name):
        with self.lock:
            h, iid = self.handles.pop(name, (None, None))
            self.sinks.pop(iid, None)
            self.idents.pop(name, None)
            self.open_dips.pop(name, None)
        self.raw_sinks.pop(iid, None)
        if h is not None:
            d = self._winmm()
            with self.lock:                              # (recycle() holds it through midiInAddBuffer: never mid-close)
                for fn in (d.midiInStop, d.midiInReset, lambda hh: self._drop_in_buffers(hh, iid), d.midiInClose):
                    try:                                 # (the reset hands the sysex buffers back: unprepared, then closed)
                        fn(h)
                    except Exception:
                        pass
        self.in_bufs.pop(iid, None)
        self.dead.discard(iid)

    def shutdown(self):
        for name in list(self.handles):
            self.close(name)
        for name in list(self.outs):
            self.out_close(name)

    # -- outputs (only MidiOut calls these, one thread at a time)
    def _out_dll(self):
        d = self._winmm()
        if not self.out_ready:
            self.out_ready = True
            if isinstance(d, ctypes.CDLL):
                d.midiOutGetNumDevs.restype = wintypes.UINT
                d.midiOutGetDevCapsW.argtypes = [ctypes.c_size_t, ctypes.POINTER(MIDIOUTCAPSW), wintypes.UINT]
                d.midiOutOpen.argtypes = [ctypes.POINTER(wintypes.HANDLE), wintypes.UINT, ctypes.c_size_t, ctypes.c_size_t,
                                          wintypes.DWORD]
                d.midiOutShortMsg.argtypes = [wintypes.HANDLE, wintypes.DWORD]
                d.midiOutClose.argtypes = [wintypes.HANDLE]
                d.midiOutReset.argtypes = [wintypes.HANDLE]
                for fn in ("midiOutPrepareHeader", "midiOutLongMsg", "midiOutUnprepareHeader"):
                    getattr(d, fn).argtypes = [wintypes.HANDLE, ctypes.POINTER(MIDIHDR), wintypes.UINT]
                for fn in ("midiOutGetDevCapsW", "midiOutOpen", "midiOutShortMsg", "midiOutClose", "midiOutReset",
                           "midiOutPrepareHeader", "midiOutLongMsg", "midiOutUnprepareHeader"):
                    getattr(d, fn).restype = wintypes.UINT
        return d

    def out_list(self):
        d = self._out_dll()
        raw, ids = [], []
        for i in range(int(d.midiOutGetNumDevs()) & 0xFFFF):
            caps = MIDIOUTCAPSW()
            ok = d.midiOutGetDevCapsW(i, ctypes.byref(caps), ctypes.sizeof(caps)) == MMSYSERR_NOERROR
            raw.append(caps.szPname if ok else f"MIDI device {i + 1}")
            ids.append((i, int(caps.wMid), int(caps.wPid)) if ok else (i, None, None))
        if len(raw) < len(self.out_now):
            self.out_dips += 1                           # something was unplugged: it may come back at our number
        self.out_now = dict(zip(unique_names(raw), ids))
        return list(self.out_now)

    def out_open(self, name):
        self.out_list()
        if name not in self.out_now:
            raise OSError(f"{name} isn't connected")
        h, ident = wintypes.HANDLE(), self.out_now[name]
        rc = self._out_dll().midiOutOpen(ctypes.byref(h), ident[0], 0, 0, 0)
        if rc != MMSYSERR_NOERROR:
            raise OSError(f"Windows couldn't open {name} (midiOutOpen error {rc}; is another program using it?)")
        self.outs[name] = (h, ident, self.out_dips)

    def out_close(self, name):
        h = self.outs.pop(name, (None,))[0]
        if h is None:
            return
        d = self._out_dll()
        self._unhold(h)
        if any(i[0] == h for i in self.held):            # a sysex the driver still has: midiOutReset hands it back
            d.midiOutReset(h)                            # (only then: it would also end every note of the device)
            self._unhold(h)
        rc = d.midiOutClose(h)
        if rc != MMSYSERR_NOERROR:
            raise OSError(f"Windows couldn't close {name} (midiOutClose error {rc})")
        self.held = [i for i in self.held if i[0] != h]  # (closed: the driver has let go of every buffer)

    def out_is_open(self, name):
        """False if that name now stands for another device, or one was unplugged since it was opened (as is_open)."""
        h, ident, dips = self.outs.get(name, (None, None, None))
        return h is not None and self.out_now.get(name) == ident and dips == self.out_dips

    def out_send(self, name, data):
        h = self.outs.get(name, (None,))[0]
        if h is None:
            raise OSError(f"{name} isn't open")
        rc = self._out_dll().midiOutShortMsg(h, int.from_bytes(data, "little"))
        if rc != MMSYSERR_NOERROR:
            raise OSError(f"Windows couldn't send to {name} (midiOutShortMsg error {rc})")

    def out_sysex(self, name, data):
        """A sysex message (F0 ... F7) through midiOutLongMsg: the header is prepared, sent, waited for (MHDR_DONE, at
        most SYSEX_WAIT) and unprepared. One the driver hasn't finished keeps its buffer until it can be unprepared."""
        h = self.outs.get(name, (None,))[0]
        if h is None:
            raise OSError(f"{name} isn't open")
        data = bytes(data)
        if not 3 <= len(data) <= MAX_SYSEX or data[0] != 0xF0 or data[-1] != 0xF7:
            raise OSError("not a sysex message")
        d = self._out_dll()
        self._unhold(h)
        if sum(i[0] == h for i in self.held) >= MAX_HELD:
            raise OSError(f"{name}: {SYSEX_STALLED}")
        buf = ctypes.create_string_buffer(data, len(data))
        hdr = MIDIHDR()
        hdr.lpData = ctypes.cast(buf, ctypes.c_void_p)
        hdr.dwBufferLength = hdr.dwBytesRecorded = len(data)
        size = ctypes.sizeof(MIDIHDR)
        rc = d.midiOutPrepareHeader(h, ctypes.byref(hdr), size)
        if rc != MMSYSERR_NOERROR:
            raise OSError(f"Windows couldn't prepare a sysex for {name} (midiOutPrepareHeader error {rc})")
        try:
            rc = d.midiOutLongMsg(h, ctypes.byref(hdr), size)
            if rc != MMSYSERR_NOERROR:
                raise OSError(f"Windows couldn't send a sysex to {name} (midiOutLongMsg error {rc})")
            until = time.monotonic() + SYSEX_WAIT
            while not hdr.dwFlags & MHDR_DONE and time.monotonic() < until:
                time.sleep(0.001)
            done = bool(hdr.dwFlags & MHDR_DONE)
        finally:
            if d.midiOutUnprepareHeader(h, ctypes.byref(hdr), size) != MMSYSERR_NOERROR:
                self.held.append((h, buf, hdr))          # still in the driver's hands: freed by a later _unhold
        if not done:
            raise OSError(f"{name}: {SYSEX_STALLED}")

    def _unhold(self, h):
        for item in [i for i in self.held if i[0] == h]:
            if self._out_dll().midiOutUnprepareHeader(h, ctypes.byref(item[2]), ctypes.sizeof(MIDIHDR)) == MMSYSERR_NOERROR:
                self.held.remove(item)


FAKE_DEVICES = ("Fake Faders", "Fake Pads", "APC mini mk2")   # the third is named like a profiled controller (its picture)


def make_backend():
    """The fake backend with ROOMLIGHTS_FAKE_MIDI=1 (the sandbox, tests), winmm on Windows, else none."""
    if os.environ.get("ROOMLIGHTS_FAKE_MIDI") == "1":
        return FakeBackend(FAKE_DEVICES)
    if sys.platform == "win32":
        return WinMMBackend()
    return None


# ------------------------------------------------------------------ MIDI out ----
class _Port:
    """An open output: what it shows now, and the messages waiting for it."""

    def __init__(self, opened):
        self.opened = opened                             # when: a cue from before that is not for it
        self.shown = {}                                  # (status byte, number) -> (value, is a pad, when)
        self.window = collections.deque(maxlen=OUT_RATE)     # when the last messages left
        self.queue = []                                  # cue messages to send: [(since, bytes, what ends it or None)]
        self.ends = []                                   # what ends the ones that were sent: [(due, bytes)], never dropped
        self.mode = False                                # its profile's mode message (init) was sent, not yet undone
        self.stalled = None                              # when its driver didn't finish a sysex (none for SYSEX_RETRY s)


class MidiOut:
    """MIDI outputs on this computer, by name. An output is only opened (or, unless Outputs is looking, listed) once it
    is turned on. The render thread only ever appends to `cues`; everything is sent by step(), on the MIDI-out
    thread. Every call into a driver is made by whoever holds `driver`. A driver that hangs keeps it, and nothing else
    waits for that: not the status, the inputs, or the end of Lightshaders."""

    def __init__(self, backend, log=print, on=(), clock=time.monotonic):
        self.backend = backend if hasattr(backend, "out_list") else None
        self.log, self.clock = log, clock
        self.driver = threading.RLock()
        self.since = None                                # when the call into a driver that is going on started
        self.on = list(on)
        self.online, self.ports, self.errors = set(), {}, {}
        self.sent = {}                                   # name -> deque of when messages left (for the rate shown)
        self.cues = collections.deque(maxlen=256)        # (when, output, bytes, what ends it); output None: the show stopped
        self.echo = collections.deque(maxlen=64)         # [output, bytes, time.time()]
        self.feedback = dict                             # () -> {output: {(status byte, number): (value, is a pad)}}
        #                                                  (value: a velocity, or the whole message as bytes: a sysex light)
        self.init_for = lambda name: ()                  # output -> its profile's mode sysex, sent while feedback is on
        self.exit_for = lambda name: ()                  # output -> the sysex that undoes it (feedback off, before closing)
        self.modes = lambda: True                        # () -> whether the project's feedback is on (the bus)
        self.sent_hook = _noop                           # (output, bytes) after each message
        self._thread = self._helper = None
        self._shut = False

    def _apart(self, fn, wait=1.0):
        """Run fn, which calls drivers, on a thread of its own, and wait for it a moment."""
        last = self._helper                              # (an event: several callers may wait, which join() can't take)
        if last is not None and not last.wait(wait):     # (the last one is stuck in a driver)
            return
        done = threading.Event()
        threading.Thread(target=self._guard, args=(fn, done), daemon=True, name="midi-out-scan").start()
        self._helper = done
        done.wait(wait)

    def _guard(self, fn, done):
        try:
            with self.driver:
                self._timed(fn)
        except Exception as e:
            self.log(f"! MIDI out: {e!r}")
        finally:
            done.set()

    def _timed(self, fn, *args):
        self.since = time.monotonic()
        try:
            fn(*args)
        finally:
            self.since = None

    def rescan(self, look=False):
        """Open the outputs that are on and there; close the ones that went away or were turned off."""
        if self.backend is None or self._shut or not (look or self.on or self.ports):
            return
        self._apart(self._rescan)

    def _rescan(self):
        if self._shut:
            return
        try:
            self.online = set(self.backend.out_list())
            self.errors.pop("list", None)
        except Exception as e:
            if "list" not in self.errors:
                self.log(f"! MIDI: couldn't list the outputs ({e!r})")
            self.errors["list"], self.online = str(e), set()
        for name in list(self.ports):
            if name not in self.online or not self.backend.out_is_open(name):
                self._close(name)
                self.log(f"MIDI out: {name} was unplugged")
            elif name not in self.on:
                self._leave(name)
                self._close(name)
        for name in list(self.on):
            if name in self.online and name not in self.ports:
                try:
                    self.backend.out_open(name)
                except Exception as e:
                    if self.errors.get(name) != str(e):
                        self.log(f"! MIDI: couldn't open the output {name}: {e}")
                    self.errors[name] = str(e)
                else:
                    self.ports[name] = _Port(self.clock())     # (it shows nothing yet: everything is sent once)
                    self.errors.pop(name, None)
                    self.log(f"MIDI out: {name} is on")   # (its mode message goes with the first step: _mode)
        if self.ports and (self._thread is None or not self._thread.is_alive()):
            self._thread = threading.Thread(target=self._run, daemon=True, name="midi-out")
            self._thread.start()

    def _close(self, name):
        self.ports.pop(name, None)
        try:
            self.backend.out_close(name)
        except Exception as e:
            self.log(f"! MIDI: closing the output {name}: {e!r}")

    def _dark(self, name):
        """Lit pads and sounding cue notes off, before the output is closed."""
        p = self.ports[name]
        try:
            self._unlight(name, p)
            for _, data in p.ends:
                self._send(name, p, data)
        except OSError:
            pass

    def _stalled(self, p):
        return p.stalled is not None and self.clock() - p.stalled < SYSEX_RETRY

    def _unlight(self, name, p):
        for (status, number), (v, pad, _) in list(p.shown.items()):
            if pad and v:
                self._send(name, p, bytes([status, number, 0]))
        p.shown.clear()

    def _leave(self, name):
        """Before an output that is still there closes: pads off, then its profile's mode undone."""
        self._dark(name)
        p = self.ports[name]
        if p.mode:
            self._exit(name, p)

    def _exit(self, name, p):
        p.mode = False
        try:
            for data in self.exit_for(name) or ():
                self._send(name, p, data)
        except OSError as e:
            self.log(f"! MIDI out: {name} didn't take the message that ends its mode ({e})")

    def _mode(self, name, p, active):
        """The profile's mode (a Launchpad's Programmer mode) only while the project's feedback is on."""
        if active and not p.mode and not self._stalled(p):
            p.mode = True
            for data in self.init_for(name) or ():
                self._send(name, p, data)
            if self._stalled(p):
                p.mode = False                           # (the driver hung on it: sent again with the next try)
        elif not active and p.mode:
            self._unlight(name, p)
            self._exit(name, p)

    def cue(self, port, message, index):
        """The show reached its cue number `index` (from 0). Only queued; safe in the render thread."""
        n = index if message["number"] == "cue" else message["number"]
        if port not in self.on or port not in self.ports or not 0 <= n <= 127:     # (a 129th cue has no MIDI number)
            return                                       # (an output that isn't there misses its cues)
        ch, now = message["channel"] - 1, self.clock()
        if message["type"] == "program":
            self.cues.append((now, port, bytes([0xC0 | ch, n]), None))
        else:
            st = (0x90 if message["type"] == "note" else 0xB0) | ch
            self.cues.append((now, port, bytes([st, n, 127]), bytes([st, n, 0])))

    def stop_cues(self):
        """The show stopped: a cue message that hasn't left yet is dropped. Safe in the render thread."""
        self.cues.append((None, None, None, None))

    def _run(self):
        while not self._shut:
            try:
                self.step()
            except Exception as e:                       # never let it die
                self.log(f"! MIDI out: {e!r}")
                time.sleep(1)
            with self.driver:
                if not self.ports:
                    self._thread = None                  # (the next output that opens starts a new one)
                    return
            time.sleep(OUT_STEP)

    def step(self):
        """Send what is due: cues first, then pads and faders that changed, the longest unsent first."""
        want, active = self.feedback(), bool(self.modes())   # (the bus's lock, never inside ours)
        with self.driver:
            if not self._shut:
                self._timed(self._steps, want, active)

    def _steps(self, want, active=True):
        now = self.clock()
        while self.cues:
            at, port, data, end = self.cues.popleft()
            if port is None:
                for p in self.ports.values():
                    p.queue.clear()
            elif port in self.ports and at >= self.ports[port].opened:
                self.ports[port].queue.append((at, data, end))
        for name, p in list(self.ports.items()):
            try:
                self._mode(name, p, active)
                self._step(name, p, want.get(name, {}), now)
                if self._stalled(p):
                    self.errors[name] = SYSEX_STALLED
                else:
                    self.errors.pop(name, None)
            except OSError as e:                         # (unplugged: the next rescan closes it)
                if self.errors.get(name) != str(e):
                    self.log(f"! MIDI out: {e}")
                self.errors[name] = str(e)
                p.shown.clear()

    def _step(self, name, p, want, now):
        room = OUT_RATE - sum(now - t < OUT_WINDOW for t in p.window)
        while room > 0 and p.ends and p.ends[0][0] <= now:     # (a note that was sent is always ended)
            self._send(name, p, p.ends[0][1])
            p.ends.pop(0)
            room -= 1
        p.queue = [m for m in p.queue if now - m[0] <= CUE_LATE]     # (far more cues than MIDI can take)
        while room > 0 and p.queue:
            _, data, end = p.queue.pop(0)
            self._send(name, p, data)
            if end is not None:
                p.ends.append((now + CUE_OFF, end))
            room -= 1
        want = {**{k: (0, True) for k, (_, pad, _) in p.shown.items() if pad and k not in want}, **want}
        if self._stalled(p):                             # (a driver that hangs on sysex: the rest still goes out)
            want = {k: x for k, x in want.items() if not isinstance(x[0], bytes)}
        news = [k for k, (v, _) in want.items() if k not in p.shown or p.shown[k][0] != v]
        batches = {}                                     # sysex head -> keys: one message for many lights
        for k in sorted(news, key=lambda k: p.shown[k][2] if k in p.shown else -1.0):
            v, pad = want[k]
            head = getattr(v, "head", 0)
            if head:
                pre = bytes(v[:head])
                if pre not in batches:
                    if room <= 0:
                        continue
                    room -= 1
                    batches[pre] = []
                if len(batches[pre]) < SYSEX_BATCH:
                    batches[pre].append(k)
                continue
            if room <= 0:
                continue
            self._send(name, p, v if isinstance(v, bytes) else bytes([*k, v]))
            p.shown[k] = (v, pad, now)
            room -= 1
        for pre, keys in batches.items():
            self._send(name, p, pre + b"".join(bytes(want[k][0][len(pre):-1]) for k in keys) + b"\xf7")
            for k in keys:
                p.shown[k] = (want[k][0], want[k][1], now)
        for k in [k for k in p.shown if k not in want]:  # (a fader that went away: its place is left as it is)
            del p.shown[k]

    def _send(self, name, p, data):
        if data[0] == 0xF0 and self._stalled(p):
            return                                       # (backed off: not sent, not counted)
        self.echo.append([name, data, time.time()])      # (before it leaves: it may be back at once)
        p.window.append(self.clock())
        if data[0] == 0xF0:
            try:
                self.backend.out_sysex(name, data)
                p.stalled = None
            except OSError as e:
                if SYSEX_STALLED in str(e):              # (backed off: nothing more waits on that driver for a while)
                    if p.stalled is None:
                        self.log(f"! MIDI out: {e}")
                    p.stalled = self.clock()
                    return
                raise
        else:
            self.backend.out_send(name, data)
        self.sent.setdefault(name, collections.deque(maxlen=OUT_RATE)).append(self.clock())
        self.sent_hook(name, data)

    def echoed(self, name, data, t):
        """A message that is one of ours coming back (an output and an input of one virtual cable): without this, a pad
        would press itself for ever."""
        for e in list(self.echo):
            if e[0] == name and e[1] == data and e[2] is not None and -0.005 <= t - e[2] <= ECHO:
                e[2] = None                              # (once)
                return True
        return False

    # -- for the site (these wait for nothing)
    def status(self):
        """[{"name", "on", "status": "ok" | "missing" | "error"}] (an output that is off and connected: ok)"""
        online = self.online
        return [{"name": n, "on": n in self.on, "status": self._state(n)}
                for n in sorted(online | set(self.on), key=lambda n: (n not in online, n.lower()))]

    def _state(self, n):
        since = self.since
        if n in self.errors or (n in self.on and since is not None and time.monotonic() - since > HUNG):
            return "error"
        return "ok" if n in self.ports or (n in self.online and n not in self.on) else "missing"

    def live(self, cue_ports=()):
        """The outputs that are on, or that the project's cue messages use."""
        now = self.clock()
        return [{"port": n, "on": n in self.on, "mps": sum(now - t < 1 for t in list(self.sent.get(n, ()))),
                 "status": self._state(n)} for n in dict.fromkeys([*self.on, *cue_ports])]

    def shutdown(self):
        def bye():
            for name in list(self.ports):
                self._leave(name)
                self._close(name)
        self._shut = True
        if self.ports:
            self._apart(bye)


# ------------------------------------------------------------------ devices ----
class Midi:
    """MIDI devices on this computer: which are turned on (root midi.json), opening and closing them as they
    come and go (hot-plug, by name), and the raw message queue the bus drains every frame."""

    def __init__(self, root, backend=None, log=print):
        self.path = Path(root) / "midi.json"
        self.backend = backend
        self.log = log
        self.lock = threading.RLock()
        self.queue = collections.deque(maxlen=MAX_QUEUE)  # (device, bytes, t): appended from any thread
        self.enabled = self._load()
        self.out = MidiOut(backend, log, self._load("outputs"))
        self.online = set()                              # names the backend listed at the last scan
        self.opened = set()
        self.errors = {}                                 # name -> why it couldn't be opened
        self.last = {}                                   # name -> time.time() of its last message
        self.recent = collections.deque(maxlen=RECENT)
        self.asked_at = None
        self.scanned = False
        self.closed = collections.deque(maxlen=MAX_ENABLED * 4)   # devices closed since the bus last looked
        self.pending = collections.deque()               # parsed messages of a big raw one, for the next frame
        self.seen = {}                                   # device -> OrderedDict((type, channel, number) -> (value, t)):
        self.seen_lock = threading.Lock()                # what each device has sent (the picture in Inputs > Controls)
        self.notes_down = {}                             # device -> {keys of seen whose note is still held}
        self._thread = None
        self._running = False
        self._shut = False

    @property
    def supported(self):
        return self.backend is not None

    def _load(self, key="enabled"):
        try:
            import projects
            d = projects._read(self.path, {})
        except Exception:
            d = {}
        names = d.get(key) if isinstance(d, dict) else None
        return [n for n in names if isinstance(n, str) and 0 < len(n) <= MAX_NAME][:MAX_ENABLED] \
            if isinstance(names, list) else []

    def sink(self, name, data):
        """Where backends deliver a device's bytes (any thread): only appended here."""
        self.queue.append((name, data, time.time()))

    def set_enabled(self, names):
        """Turn devices on (the rest off) and remember it in midi.json. Raises ValueError for odd input."""
        if not isinstance(names, list) or len(names) > MAX_ENABLED:
            raise ValueError(f"Send {{\"enabled\": [device names]}} (at most {MAX_ENABLED}).")
        clean = []
        for n in names:
            if not isinstance(n, str) or not 0 < len(n) <= MAX_NAME or not n.strip():
                raise ValueError(f"A device name must be text of 1 to {MAX_NAME} characters.")
            if n not in clean:
                clean.append(n)
        with self.lock:
            if clean != self.enabled or (not clean and self.path.exists()):
                self._save(clean, self.out.on)
            self.enabled = clean
        self.rescan()

    def _save(self, enabled, outputs):
        """midi.json: "outputs" only when one is on; no file when nothing is."""
        import projects
        if enabled or outputs:
            projects._write(self.path, {"enabled": enabled, **({"outputs": outputs} if outputs else {})})
        else:
            self.path.unlink(missing_ok=True)

    def set_outputs(self, change):
        """{"name": True | False}: turn outputs on or off (the others stay), remembered in midi.json."""
        if not isinstance(change, dict) or not all(isinstance(v, bool) for v in change.values()):
            raise ValueError("Send {\"outputs\": {\"output name\": true or false}}.")
        for n in change:
            if not 0 < len(n) <= MAX_NAME or not n.strip():
                raise ValueError(f"An output's name must be text of 1 to {MAX_NAME} characters.")
        with self.lock:
            on = [n for n in self.out.on if change.get(n, True)]
            on += [n for n, v in change.items() if v and n not in on]
            if len(on) > MAX_ENABLED:
                raise ValueError(f"At most {MAX_ENABLED} outputs can be on.")
            if on != self.out.on:
                self._save(self.enabled, on)
                self.out.on = on
        self.out.rescan(look=True)

    def cue(self, port, message, index):
        self.out.cue(port, message, index)

    def out_status(self, cue_ports=()):
        return self.out.live(cue_ports)

    def asking(self):
        return self.asked_at is not None and time.monotonic() - self.asked_at < ASKED_FOR

    def ask(self):
        """Inputs is looking: list devices now, and keep looking for a while."""
        self.asked_at = time.monotonic()
        self.rescan()

    def rescan(self):
        """List the devices; open the enabled ones that are there, close the ones that went away or were
        turned off. A device that fails to open is logged once and shown offline; nothing raises."""
        if self.backend is None or self._shut:
            return
        self.out.rescan(look=self.asking())
        with self.lock:
            if self._shut:                               # (shut down while this waited for the lock)
                return
            try:
                names = list(self.backend.list())
            except Exception as e:
                if "list" not in self.errors:
                    self.log(f"! MIDI: couldn't list devices ({e!r})")
                self.errors["list"] = str(e)
                names = []
            else:
                self.errors.pop("list", None)
            self.online, self.scanned = set(names), True
            for name in list(self.opened):
                if name not in self.online or name not in self.enabled:
                    self._close(name)
                    if name not in self.online:
                        self.log(f"MIDI: {name} was unplugged")
                elif not self._alive(name):              # unplugged and plugged back between two scans
                    self._close(name)
                    self.log(f"MIDI: {name} was reconnected; opening it again")
            for name in self.enabled:
                if name in self.online and name not in self.opened:
                    try:
                        self.backend.open(name, self.sink)
                    except Exception as e:
                        if self.errors.get(name) != str(e):
                            self.log(f"! MIDI: couldn't open {name}: {e}")
                        self.errors[name] = str(e)
                    else:
                        self.opened.add(name)
                        self.errors.pop(name, None)
                        self.log(f"MIDI: {name} is on")

    def _alive(self, name):
        fn = getattr(self.backend, "is_open", None)
        if fn is None:
            return True
        try:
            return bool(fn(name))
        except Exception:
            return False

    def _close(self, name):
        try:
            self.backend.close(name)
        except Exception as e:
            self.log(f"! MIDI: closing {name}: {e!r}")
        self.opened.discard(name)
        self.closed.append(name)                         # the bus lets go of what it held down

    def take_closed(self):
        out = []
        while self.closed:
            try:
                out.append(self.closed.popleft())
            except IndexError:
                break
        return out

    def start(self):
        """The hot-plug watcher: rescans every RESCAN_ON s while a device is turned on, every RESCAN_EVERY s
        for ASKED_FOR s after Inputs asked; otherwise it lists nothing at all (the office without MIDI)."""
        if self.backend is None or self._thread is not None:
            return
        self._running = True
        self._thread = threading.Thread(target=self._watch, daemon=True, name="midi")
        self._thread.start()

    def _watch(self):
        while self._running:
            try:
                if self.enabled or self.out.on or self.asking():
                    self.rescan()
            except Exception as e:                       # never let the watcher die
                self.log(f"! MIDI watcher: {e!r}")
            time.sleep(RESCAN_ON if self.enabled or self.out.on else RESCAN_EVERY)

    def shutdown(self):
        self._running = False
        self.out.shutdown()
        with self.lock:
            self._shut = True
            for name in list(self.opened):
                self._close(name)
        try:
            if self.backend is not None and hasattr(self.backend, "shutdown"):
                self.backend.shutdown()
        except Exception:
            pass

    def drain(self):
        """[(device, message)] that arrived since the last call (parsed; only from devices turned on): at
        most MAX_EVENTS a frame, the rest wait. Control changes are coalesced (see _coalesce)."""
        out, n = [], 0
        if getattr(self.backend, "long_done", None):     # (MTC: sysex buffers the driver filled go back to it)
            try:
                self.backend.rc_log = self.log
                self.backend.recycle()
            except Exception:
                pass
        while len(out) < MAX_EVENTS:
            if self.pending:
                name, m, t = self.pending.popleft()
                if name in self.opened:
                    out.append((name, m, t))
                continue
            if not self.queue or n >= MAX_DRAIN:
                break
            try:
                name, data, t = self.queue.popleft()
            except IndexError:
                break
            n += 1
            if name not in self.opened or (self.out.echo and self.out.echoed(name, data, t)):
                continue
            if isinstance(data, (bytes, bytearray)) and (0xF1 in data or 0xF0 in data):
                self._timecode(name, data, t)            # MIDI Time Code (timecode.py); parse() skips these bytes
            msgs = parse(data)
            if msgs:
                self.last[name] = t
                self._saw(name, msgs, t)
            self.pending.extend((name, m, t) for m in msgs)
        out = _coalesce(out)
        for name, m, t in out[-RECENT:]:
            self.recent.append({"t": round(t, 3), "device": name, **{k: m[k] for k in ("channel", "type", "number", "value")}})
        return [(name, {**m, "t": t}) for name, m, t in out]

    # -- MIDI Time Code (timecode.py, docs/timeline.md "Timecode"): one parser per device turned on. A message's arrival
    # time is the backend's (time.time() when queued), turned into the hub's monotonic clock, so a frame's delay in
    # draining doesn't shift the position.
    def _timecode(self, name, data, t):
        try:
            import timecode
            parsers = self.__dict__.setdefault("_mtc", {})
            p = parsers.get(name)
            if p is None:
                if len(parsers) >= MAX_ENABLED:
                    parsers.pop(next(iter(parsers)))
                p = parsers[name] = timecode.MTC()
            p.feed(data, at=time.monotonic() - max(0.0, time.time() - t))
            self.last[name] = t
        except Exception as e:                           # (never into the render loop)
            self.log(f"! MIDI timecode: {e!r}")

    def _saw(self, name, msgs, t):
        """Remember what a device sent: its last value and time per (type, channel, number), at most SEEN_KEYS each."""
        with self.seen_lock:
            d = self.seen.get(name)
            if d is None:
                if len(self.seen) >= MAX_ENABLED:
                    old = next(iter(self.seen))
                    del self.seen[old]
                    self.notes_down.pop(old, None)
                d = self.seen[name] = collections.OrderedDict()
            down = self.notes_down.setdefault(name, set())
            for m in msgs:
                k = (m["type"], m["channel"], m["number"])
                v = m["value"] if m["on"] or m["type"] == "cc" else 0
                d[k] = (v, t)
                d.move_to_end(k)
                if k[0] == "note" and v > 0:
                    down.add(k)
                else:
                    down.discard(k)
                if len(d) > SEEN_KEYS:
                    down.discard(d.popitem(last=False)[0])

    def seen_list(self, recent=None, now=None):
        """{device: [[type, channel, number, value, age s], ...]} of the devices that are on, oldest first; recent: only
        what moved within that many seconds, and notes still held (the live feed's highlight, compactly)."""
        now = time.time() if now is None else now
        out = {}
        with self.seen_lock:
            for name, d in self.seen.items():
                if name not in self.enabled:
                    continue
                if recent is None:
                    out[name] = [[k[0], k[1], k[2], v, round(max(0.0, now - t), 2)] for k, (v, t) in d.items()]
                    continue
                down, rows = self.notes_down.get(name) or (), []
                until = 60 if down else recent           # (newest first: only the last MOVED_KEYS that count are read)
                for k in reversed(d):
                    v, t = d[k]
                    if now - t >= until or len(rows) >= MOVED_KEYS:
                        break
                    if now - t < recent or k in down:    # moved lately, or a note still held
                        rows.append([k[0], k[1], k[2], v, round(max(0.0, now - t), 2)])
                if rows:
                    out[name] = rows[::-1]
        return out

    def activity(self, now=None):
        now = time.time() if now is None else now
        return {n: (round(max(0.0, now - self.last[n]), 2) if n in self.last else None) for n in self.enabled}

    def status(self):
        if self.backend is None:
            return {"supported": False, "backend": None, "devices": [], "recent": [], "outputs": []}
        outs = self.out.status()
        with self.lock:
            act = self.activity()
            names = sorted(self.online | set(self.enabled), key=lambda n: (n not in self.online, n.lower()))
            devs = []
            for n in names:
                d = {"name": n, "online": n in self.online and (n not in self.enabled or n in self.opened),
                     "enabled": n in self.enabled, "activity": act.get(n)}
                if self.errors.get(n):
                    d["error"] = self.errors[n]
                d["profile"] = _profiles().device_info(n)   # a known controller: its picture in Inputs > Controls
                d["output"] = _profiles().output_name(n)    # where its lights go
                devs.append(d)
            recent = list(self.recent)
        for o in outs:
            o["profile"] = _profiles().device_info(o["name"])
        return {"supported": True, "backend": self.backend.name, "devices": devs, "recent": recent,
                "outputs": outs, "seen": self.seen_list()}


def _coalesce(events):
    """[(device, message, t)] -> the same, with control changes coalesced: of a knob's run of values in one
    frame only the last is kept, except where it crosses on/off (a CC button's press and release both
    stay). Notes and note-offs are all kept, in order."""
    keep, nxt = [True] * len(events), {}
    for i in range(len(events) - 1, -1, -1):
        name, m, _ = events[i]
        if m["type"] != "cc":
            continue
        key = (name, m["channel"], m["number"])
        j = nxt.get(key)
        if j is not None and events[j][1]["on"] == m["on"]:
            keep[i] = False
        nxt[key] = i
    return [e for e, k in zip(events, keep) if k]


# ------------------------------------------------------------------ the bus ----
def _level_action(st):
    """(network inputs) A control whose action sets a level (the brightness, a layer): a DMX channel's first value applies
    to it, while GO, Back, Stop and pick ignore theirs (a console appearing never steps a show or plays an effect)."""
    return (st.c.get("action") or {}).get("do") in ("brightness", "layer")


def _bind_key(c):
    b = c.get("bind") if isinstance(c, dict) else None
    if not isinstance(b, dict):
        return None
    if b.get("source") == "osc":                         # (network inputs: netin.py)
        return ("osc", "osc", b.get("address"))
    if b.get("source") == "dmx":
        return ("dmx", "dmx", (b.get("universe"), b.get("channel")))
    if b.get("source") == "hand":                        # (hands: read from the hub's snapshot each frame, _hand_tick)
        return None
    return (b.get("source"), b.get("type"), b.get("number"))


class _Control:
    __slots__ = ("c", "val", "bri_pos", "bri_on", "bri_save_at", "who", "dev", "seen", "last", "pick", "lay", "hand", "slot", "flashed")

    def __init__(self, c, val):
        self.c, self.val, self.who, self.dev = c, val, "MIDI", None
        self.seen = (None, 1)                            # (MIDI device, channel) that last drove it: feedback goes there
        self.bri_pos = None                              # brightness action: where the lights are (float %)
        self.bri_on = False                              # ... moving them now
        self.bri_save_at = None
        self.last = None                                 # (raw 0..1, time.time(), source): Inputs' "last value"
        self.pick = None                                 # pick action: [slot played, slot wanted, since (monotonic)]
        self.lay = None                                  # layer action: [level sent, moving?, save at (monotonic) or None]
        self.slot = None                                 # slot_level action: [what it moves (Engine.playback_slots' token), until when
        #                                                  it holds that on its own word, the raw value it last sent]
        self.flashed = False                             # slot_flash action: held now
        self.hand = None                                 # hand source: [held since or None, down, cool until, value, gone since, (x, y)]


class Bus:
    """The controls of the project on the lights, fed by MIDI and the on-screen controller (see the module
    doc). `engine` provides brightness, set_brightness(v, by, quiet), play_fx(id, by), calm, set_calm(on,
    by), show_action(do, by) (a no-op unless a show of the project on the lights plays), night_active(),
    night_level and learned(project, control, bind)."""

    def __init__(self, root, engine=None, backend="auto", log=print, clock=time.monotonic):
        self.engine = engine
        self.log = log
        self.clock = clock
        self.lock = threading.RLock()
        self.midi = Midi(root, make_backend() if backend == "auto" else backend, log)
        self.project = None
        self.controls = {}                               # id -> _Control (order kept)
        self.screen_q = collections.deque(maxlen=MAX_QUEUE)
        self.faders = [0.0] * SCREEN_FADERS
        self.pads = [False] * SCREEN_PADS
        self.index = {}                                  # (source, type, number) -> [_Control] bound to it
        self.midi_vals = collections.OrderedDict()       # (channel or 0, type, number) -> Value
        self.midi_dev = {}                               # ... -> the device that last drove it
        self.learning = None                             # {"project", "control", "started"} (+ "_t" monotonic)
        self.learned = None                              # {"project", "control", "bind", "at"} (+ "_t")
        self.blocked = None                              # {"control", "reason", "at"} (+ "_t"): an action Night stopped
        self.snap = {"controls": {}, "midi": {}}
        self.actions = collections.deque()               # (fn, args) for the worker
        self.blinks = {}                                 # control id -> when its refused press started its pad blinking
        self._level = None
        self._slot_steps = {}                            # slot -> (level, control id, who): the newest, for the worker
        self._worker = None
        self._wake = threading.Event()
        self.feedback = True                             # the project's outputs: "midi": {"feedback"}
        self.midi.out.feedback = self._feedback
        self.midi.out.init_for = lambda name: _profiles().init_messages(name)
        self.midi.out.exit_for = lambda name: _profiles().exit_messages(name)
        self.midi.out.modes = lambda: bool(self.feedback)   # (a profile's mode only while feedback is on)
        # -- network inputs (netin.py): OSC, Art-Net and sACN. Nothing listens until the project on the lights turns
        # one on (set_inputs); the receiver thread only appends to net_q, which tick() drains.
        self.net_q = collections.deque(maxlen=MAX_QUEUE)
        self.net = netin.NetIn(sink=lambda ev: self.net_q.append((time.time(), ev)), log=log)
        self.net_saves = {}                              # "brightness" | ("layer", n) -> [level, who, save at]: OSC sets
        self._layer_steps = {}                           # n -> level: quiet layer moves to apply after this tick
        self.net_pending = {}                            # key -> (fn, args): the latest network action of each kind
        self._net_busy = False                           # a batch of them is on the worker now
        self._net_last = -1e9                            # when the last batch was handed to the worker
        self._osc_down = {}                              # fixed show address -> held (a rising edge acts)
        self._net_logged = {}                            # action name -> when its failure was last logged
        # -- hands (hands.py): the engine hands over the hub's snapshot of the project on the lights before each tick
        # (None: no camera); controls bound to a hand read it in _hand_tick
        self.hand_snap = None
        self.hand_ctls = []

    # -- the project's controls
    def set_controls(self, project, controls):
        """The controls of the project on the lights (clean, from projects.Store.controls). Controls that
        were there already keep their values; new ones start at their default, settled (no ramp)."""
        with self.lock:
            old = self.controls if project == self.project else {}
            if project != self.project:                  # a brightness move cut short is still saved
                for st in self.controls.values():
                    self._save_cut_short(st)
            new = collections.OrderedDict()
            for c in controls or []:
                if not isinstance(c, dict) or not isinstance(c.get("id"), str):
                    continue
                prev = old.get(c["id"])
                if prev is not None and prev.c.get("kind") == c.get("kind"):
                    st = _Control(c, prev.val)
                    st.bri_pos, st.bri_on, st.bri_save_at, st.who = prev.bri_pos, prev.bri_on, prev.bri_save_at, prev.who
                    st.dev, st.seen = prev.dev, prev.seen
                    st.last = prev.last                  # (network inputs: the last value, a pick or layer move under way)
                    st.hand = prev.hand                  # (hands: a gesture held now is released when it ends, not stuck)
                    do = (c.get("action") or {}).get("do")
                    st.pick = prev.pick if do == "pick" else None
                    st.slot = prev.slot if do == "slot_level" else None
                    st.flashed = prev.flashed if do == "slot_flash" else False
                    st.lay = prev.lay if do == "layer" else None
                else:
                    st = _Control(c, Value(_num(c.get("default")) or 0.0))
                new[c["id"]] = st
            for cid, prev in list(self.controls.items()):    # (a flash held by a control that is gone, or does something else)
                if prev.flashed and not (project == self.project and cid in new and new[cid].flashed):
                    self._queue(self._playback, {"do": "slot_flash", "down": False}, prev.who, cid)
                    self._run_actions()
            for cid, prev in old.items():               # a brightness move whose control went away (or
                st = new.get(cid)                        # changed) still saves the level reached
                act = st.c.get("action") if st is not None else None
                if st is None or st.val is not prev.val or not (isinstance(act, dict) and act.get("do") == "brightness"):
                    self._save_cut_short(prev)
                    if st is not None:
                        st.bri_on, st.bri_save_at = False, None
            self.project, self.controls = project, new
            self._reindex()
            self._snapshot()

    def _reindex(self):
        idx = {}
        for st in self.controls.values():
            k = _bind_key(st.c)
            if k is not None:
                idx.setdefault(k, []).append(st)
        self.index = idx
        self.hand_ctls = [st for st in self.controls.values()
                          if isinstance(st.c.get("bind"), dict) and st.c["bind"].get("source") == "hand"]
        for st in self.controls.values():               # (hands: a press held by a hand whose control is bound to
            if st.hand is not None and st not in self.hand_ctls:   # something else now, or nothing: released, not stuck)
                held, st.hand = st.hand[1], None
                if held and st.val.down:
                    self._input(st, 0.0, False, "hand", actions=False)
        self.net.want(osc=[k[2] for k in idx if k[0] == "osc"], dmx=[k[2] for k in idx if k[0] == "dmx"])

    # -- input
    def screen(self, kind, number, value=None, down=None):
        """The on-screen controller: ("fader", 0..7, value 0..1) or ("pad", 0..7, down). Raises ValueError."""
        if kind not in ("fader", "pad"):
            raise ValueError("type must be \"fader\" or \"pad\".")
        if isinstance(number, bool) or not isinstance(number, int) or not 0 <= number < SCREEN_FADERS:
            raise ValueError(f"number must be 0 to {SCREEN_FADERS - 1}.")
        if kind == "fader":
            v = _num(value)
            if v is None or not 0 <= v <= 1:
                raise ValueError("A fader's value must be a number from 0 to 1.")
            self.screen_q.append(("fader", number, v, time.time()))
        else:
            if not isinstance(down, bool):
                raise ValueError("A pad needs \"down\": true or false.")
            self.screen_q.append(("pad", number, down, time.time()))

    def learn(self, project, control):
        with self.lock:
            self.learning = {"project": project, "control": control, "started": round(time.time(), 3),
                             "_t": self.clock()}
            self.learned = None
        self.net.learn(True)                             # (an OSC address or a DMX channel can be learnt too)

    def cancel_learn(self):
        with self.lock:
            self.learning = None
        self.net.learn(False)

    # -- network inputs (netin.py) ------------------------------------------------------------------------------
    def set_inputs(self, project, conf):
        """The inputs of the project on the lights (projects.Store.inputs): OSC, Art-Net and sACN on or off. Only this
        project listens; a project without any turned on opens nothing."""
        self.net.configure(project, conf)

    def _net_events(self, now):
        """Drain what the network inputs brought since the last frame (at most MAX_EVENTS) -> bus events
        (source, device, message) like MIDI's. Fixed OSC addresses are acted on here; a DMX channel's first value
        (listening started, or a console appeared) sets its controls without running their actions."""
        out = []
        while self.net_q and len(out) < MAX_EVENTS:
            try:
                at, ev = self.net_q.popleft()            # (at: when it arrived, for tapping along)
            except IndexError:
                break
            if ev[0] == "osc":
                _, addr, args, ip = ev
                if addr.startswith(netin.FIXED):
                    self._osc_fixed(addr, args, now, at)
                    continue
                num = next((a for a in args if isinstance(a, (int, float)) and not isinstance(a, bool)), None)
                if num is None and args and isinstance(args[0], bool):
                    num = 1.0 if args[0] else 0.0
                if num is None:                          # (a message without a value: a press and its release)
                    out.append(("osc", ip, {"type": "osc", "number": addr, "value": 1.0, "on": True, "t": at}))
                    out.append(("osc", ip, {"type": "osc", "number": addr, "value": 0.0, "on": False, "release": True}))
                    continue
                v = min(1.0, max(0.0, float(num)))
                out.append(("osc", ip, {"type": "osc", "number": addr, "value": v, "on": v >= 0.5, "t": at}))
            elif ev[0] == "dmx":
                _, proto, u, ch, v, first, ip = ev
                out.append(("dmx", proto, {"type": "dmx", "number": (u, ch), "value": v / 255, "on": v >= 128,
                                           "first": first, "t": at}))
            elif ev[0] == "learn-dmx":
                _, proto, u, ch, v, ip = ev
                out.append(("dmx", proto, {"type": "dmx", "number": (u, ch), "value": v / 255, "on": v >= 128,
                                           "learn": True}))
        return out

    def _osc_fixed(self, addr, args, now, at=None):
        """/lightshaders/... (or /roomlights/...): the same rules as the site's controls (nothing while Night is on)."""
        act = netin.fixed_action(addr, args)
        if act is None:
            self.net.count("osc", "unknown")
            return
        what, v = act
        if isinstance(what, tuple) and what[0] == "control":
            st = self.controls.get(what[1])
            if st is None:
                self.net.count("osc", "unknown")
                return
            if v is None:
                self._input(st, 1.0, True, "osc", at=at)
                self._input(st, 0.0, False, "osc")
            else:
                self._input(st, v, v >= 0.5, "osc", at=at)
            return
        why = self._blocked()
        if why is not None:
            self.blocked = {"control": addr, "reason": why, "at": round(time.time(), 3), "_t": self.clock()}
            return
        if what == "brightness":
            for other in self.controls.values():         # (a brightness fader moving now: the last one moved wins)
                if other.bri_on:
                    self._save_cut_short(other)
            self._level = int(round(v * 100))
            self.net_saves["brightness"] = [self._level, "OSC", now + NET_SAVE_AFTER]
        elif isinstance(what, tuple) and what[0] == "playback":
            do = what[1]["do"]
            if do == "slot_level":
                self._net_do(("slot", what[1]["slot"]), self._playback, {**what[1], "level": v}, "OSC")
                return
            if v is not None:                            # (as the show addresses: a number acts when it rises past half)
                down, was = v >= 0.5, self._osc_down.get(addr, False)
                self._osc_down[addr] = down
                if not down or was:
                    return
            self._net_do(tuple(what[1].values()), self._playback, what[1], "OSC")
        elif isinstance(what, tuple) and what[0] == "layer":
            self._layer_steps[what[1]] = v
            self.net_saves[what] = [v, "OSC", now + NET_SAVE_AFTER]
        elif what == "calm":
            self._net_do("calm", self._calm_to, v, "OSC")
        elif what == "play":
            self._net_do("play", self._play_new, v, "OSC")
        else:                                            # show_go | show_back | show_stop: no value, or a rising edge
            if v is not None:                            # past half (per address: held down acts once)
                down, was = v >= 0.5, self._osc_down.get(addr, False)
                self._osc_down[addr] = down
                if not down or was:
                    return
            self._net_do("show", self._show, what, "OSC")

    def _net_do(self, key, fn, *args):
        """(Under the lock) a network action, merged: only the latest of each kind waits (one calm, one play, one show
        step, one save per level), at most NET_PENDING_MAX of them (the oldest dropped and counted)."""
        if key not in self.net_pending and len(self.net_pending) >= NET_PENDING_MAX:
            del self.net_pending[next(iter(self.net_pending))]
            self.net.count("osc", "dropped actions")
        self.net_pending.pop(key, None)
        self.net_pending[key] = (fn, args)

    def _net_dispatch(self, now):
        """(Under the lock, once a frame) hand the waiting network actions to the worker as one batch: never while the
        last batch still runs, and at most every NET_ACT_EVERY seconds, so a flood ends in its latest values."""
        if not self.net_pending or self._net_busy or now - self._net_last < NET_ACT_EVERY:
            return
        batch, self.net_pending = list(self.net_pending.values()), {}
        self._net_busy, self._net_last = True, now
        self._queue(self._net_run, batch)

    def _net_run(self, batch):
        try:
            for fn, args in batch:
                try:
                    fn(*args)
                except Exception as e:
                    self._said(getattr(fn, "__name__", "?"), f"! control action failed: {e!r}")
        finally:
            with self.lock:
                self._net_busy = False

    def _play_new(self, fid, who):
        """Play an effect unless it is the one playing already (an OSC sender repeating itself changes nothing)."""
        now_fx = getattr(self.engine, "_fx_now", None)
        try:
            if now_fx is not None and fid is not None and now_fx() == fid:
                return
        except Exception:
            pass
        self._play(fid, who)

    def _calm_to(self, on, who):
        if bool(self.engine.calm) != bool(on):
            self.engine.set_calm(bool(on), by=who)

    def _net_tick(self, now):
        """Once a frame (under the lock): pick and layer actions, and OSC sets that have rested long enough to save."""
        for key, (level, who, at) in list(self.net_saves.items()):
            if now >= at:
                del self.net_saves[key]
                if key == "brightness":
                    self._net_do("save brightness", self._save_brightness, level, who)
                else:
                    self._net_do(("save layer", key[1]), self._save_layer, key[1], level, who)
        allowed = None
        for st in self.controls.values():
            if st.pick is not None and st.pick[1] != st.pick[0] and now - st.pick[2] >= PICK_SETTLE:
                st.pick[0] = slot = st.pick[1]
                fx = (st.c.get("action") or {}).get("fx") or []
                if slot and slot <= len(fx) and fx[slot - 1]:
                    allowed = self._blocked() is None if allowed is None else allowed
                    if allowed:
                        self._net_do("play", self._play_new, fx[slot - 1], st.who)
            lay = st.lay
            if lay is not None and (lay[1] or lay[2] is not None):
                act = st.c.get("action") or {}
                if act.get("do") != "layer" or not self._actions_allowed():
                    if act.get("do") == "layer" and lay[0] is not None:     # (cut short: the level reached is saved)
                        self._net_do(("save layer", act["layer"]), self._save_layer, act["layer"], lay[0], st.who)
                    st.lay = None
                    continue
                if lay[1]:
                    level = round(st.val.value, 3)
                    if level != lay[0]:
                        lay[0] = level
                        self._layer_steps[act["layer"]] = level
                    if st.val.settled():
                        lay[1], lay[2] = False, now + BRIGHT_SAVE_AFTER
                elif now >= lay[2]:
                    lay[2] = None
                    self._net_do(("save layer", act["layer"]), self._save_layer, act["layer"], lay[0], st.who)
        self._net_dispatch(now)

    def _net_action(self, st, act, raw, actions, src, dev):
        """A fader's pick (choose one of up to 16 effects) or layer (the level of layer n) action. Without actions now
        (a DMX channel's first value, the press that completed a Learn, Night) a pick takes the slot it stands at as
        played, so it never plays later by itself."""
        now = self.clock()
        why = self._blocked() if actions else None
        if why is not None:
            self.blocked = {"control": st.c.get("id"), "reason": why, "at": round(time.time(), 3), "_t": self.clock()}
        go = actions and why is None
        st.who = WHO.get(dev if src == "dmx" else src, src)
        if act["do"] == "pick":
            slot = netin.pick_slot(raw)
            if not go:
                st.pick = [slot, slot, now]
            elif st.pick is None:
                st.pick = [0, slot, now]
            elif slot != st.pick[1]:
                st.pick[1], st.pick[2] = slot, now
        elif go:
            if st.lay is None:
                st.lay = [None, True, None]
            else:
                st.lay[1], st.lay[2] = True, None

    def _save_layer(self, n, level, who):
        fn = getattr(self.engine, "set_layer_level", None)
        if fn is not None and n is not None:
            fn(n, level, by=who)

    def _apply_layers(self):
        """The quiet layer moves of this tick (outside the bus lock: the engine takes its own lock, then ours)."""
        steps, self._layer_steps = self._layer_steps, {}
        fn = getattr(self.engine, "set_layer_level", None)
        if fn is not None:
            for n, level in steps.items():
                try:
                    fn(n, level, quiet=True)
                except Exception as e:
                    self.log(f"! controls: layer {n}: {e!r}")
    # -- (end of network inputs) ----------------------------------------------------------------------------------

    # -- hands (hands.py, docs/inputs.md "Hands") --------------------------------------------------------------------
    def _hand_tick(self, now):
        """(Under the lock, once a frame) the controls bound to a hand. A value (x, y, size, pinch, open, angle) maps lo..hi
        to 0..1 (angle -1..1 is first taken as 0..1) and drives a fader while a hand is seen; it keeps its value when the
        hand leaves. A gesture, a click (pinch above hands.CLICK) or a value past half on a button presses once it has
        been held `hold` s throughout: a gap longer than hands.HOLD_GAP (one dropped message) restarts the hold, and for
        a gesture or click so does the hand moving more than hands.STILL from where the hold began (a hand passing by
        never presses) or being within hands.EDGE of the picture's edge (clamped there while it enters). Once pressed,
        a click lasts down to CLICK_RELEASE, and a press is released only once it has been gone
        hands.RELEASE_GRACE s (a dropped frame, a flipped side or a score dip don't end it); then `cooldown` s before
        the next press."""
        import hands
        snap = self.hand_snap
        slots = snap.get("slots") if isinstance(snap, dict) else None
        seen = [s for s in slots or () if isinstance(s, dict) and s.get("seen")]
        for st in self.hand_ctls:
            b = st.c.get("bind") or {}
            side, what = b.get("hand", "any"), b.get("what")
            mine = [s for s in seen if side == "any" or s.get("hand") == side]
            h = st.hand
            if h is None:                                # [held since, down, cooldown until, value, gone since, (x, y)]
                h = st.hand = [None, False, -1e9, None, None, None]
            v, at = None, None
            if what in hands.VALUES:
                if mine:
                    raw = float(mine[0]["raw"].get(what, 0.0))
                    if what == "angle":
                        raw = (raw + 1) / 2
                    lo, hi = float(b.get("lo", 0.0)), float(b.get("hi", 1.0))
                    v = min(1.0, max(0.0, (raw - lo) / (hi - lo))) if hi != lo else 0.0
                cond = v is not None and v >= 0.5
            elif what == "gesture":
                hit = [s for s in mine if hands.matches(b.get("gesture"), s.get("gesture"), s.get("builtin"))]
                cond, at = bool(hit), hit[0] if hit else None
            elif what == "click":                        # (hysteresis: once pressed it lasts down to CLICK_RELEASE)
                edge = hands.CLICK_RELEASE if h[1] else hands.CLICK
                hit = [s for s in mine if float(s["raw"].get("pinch", 0.0)) > edge]
                cond, at = bool(hit), hit[0] if hit else None
            else:
                continue
            if v is not None and st.c.get("kind") == "fader":
                if h[3] is None or abs(v - h[3]) > 1e-4:  # (a fader follows the value while a hand is seen)
                    h[3] = v
                    self._input(st, v, v >= 0.5, "hand")
                continue
            pos = (float(at["raw"].get("x", 0.0)), float(at["raw"].get("y", 0.0))) if at is not None else None
            if cond and not h[1] and pos is not None and not (
                    hands.EDGE <= pos[0] <= 1 - hands.EDGE and hands.EDGE <= pos[1] <= 1 - hands.EDGE):
                h[0] = h[4] = h[5] = None                # (at the picture's edge: no hold starts or goes on)
                continue
            if cond:
                h[4] = None
                if not h[1] and now >= h[2]:
                    if h[0] is None or (pos is not None and h[5] is not None
                                        and math.hypot(pos[0] - h[5][0], pos[1] - h[5][1]) > hands.STILL):
                        h[0], h[5] = now, pos             # (the hold starts, or starts again where the hand is now)
                    if now - h[0] >= float(b.get("hold", hands.HOLD)) - 1e-9:
                        h[1] = True
                        self._input(st, 1.0, True, "hand")
            else:
                if h[4] is None:
                    h[4] = now
                gone = now - h[4]
                if not h[1]:
                    if gone > hands.HOLD_GAP:            # (before the press the hold needs it throughout)
                        h[0] = h[5] = None
                elif gone >= hands.RELEASE_GRACE - 1e-9:
                    h[0] = h[5] = None
                    h[1], h[2] = False, now + float(b.get("cooldown", 1.0))
                    self._input(st, 0.0, False, "hand")
    # -- (end of hands) -----------------------------------------------------------------------------------------------

    # -- every frame
    def tick(self, dt):
        """Called by the engine once per frame: inputs in, values eased, actions run. Returns the snapshot
        graphs read. Never raises."""
        try:
            return self._tick(max(0.0, min(float(dt), 0.25)))
        except Exception as e:
            try:
                self.log(f"! controls: {e!r}")
            except Exception:
                pass
            return self.snap

    def _tick(self, dt):
        now = self.clock()
        events = []
        while self.screen_q:
            try:
                kind, k, v, at = self.screen_q.popleft()
            except IndexError:
                break
            if kind == "fader":
                self.faders[k] = v
            else:
                self.pads[k] = v
            events.append(("screen", None, {"type": kind, "number": k, "value": v, "t": at}))
        gone = self.midi.take_closed()
        for name, m in self.midi.drain():
            events.append(("midi", name, m))
        self._level = None                               # a brightness step, applied below (never under self.lock:
        with self.lock:                                  # the engine takes its own lock, then ours)
            if self.learning and now - self.learning["_t"] > LEARN_TIMEOUT:
                self.learning = None
                self.net.learn(False)
            if self.learned and now - self.learned["_t"] > LEARNED_FOR:
                self.learned = None
            for name in gone:
                self._release(name)
            if self.net_q:                               # (network inputs: OSC, Art-Net, sACN)
                events += self._net_events(now)
            if self.hand_ctls:                           # (hands: controls bound to a hand, from the hub's snapshot)
                self._hand_tick(now)
            for src, dev, m in events:
                learnt = bool(self.learning) and self._try_learn(src, dev, m, now)
                if src == "midi":
                    self._midi_value(m, dev)
                if m.get("learn"):                       # (a DMX channel that moved while learning: only for Learn)
                    continue
                for st in list(self.index.get((src, m["type"], m["number"]), ())):
                    hit = self._match(st.c, src, dev, m)
                    if hit is not None:                  # (the press that completes a Learn runs no action)
                        if src == "midi":
                            st.seen = (dev, m["channel"])
                        self._input(st, hit[0], hit[1], src, dev,
                                    actions=not learnt and (not m.get("first") or _level_action(st)), at=m.get("t"))
            changed = False
            raw = self.unsmoothed = self._calm_off()     # (Calm per project: off = every source unsmoothed)
            for st in self.controls.values():
                if not st.val.settled():
                    st.val.step(dt, raw)
                    changed = True
                if st.bri_on or st.bri_save_at is not None:
                    self._brightness(st, dt, now)
            if self.net_saves or self._layer_steps or self.net_pending or any(
                    st.pick is not None or st.lay is not None for st in self.controls.values()):
                self._net_tick(now)
            midi_changed = False
            for v in self.midi_vals.values():
                if not v.settled():
                    v.step(dt, raw)
                    midi_changed = True
            if changed or midi_changed or events or gone:
                self._snapshot()
        if self._level is not None:
            self.engine.set_brightness(self._level, quiet=True)
        if self._layer_steps:
            self._apply_layers()
        self.net.retry()                                 # (network inputs: ports in use, sACN groups: tried again now and then)
        self._run_actions()
        return self.snap

    def _snapshot(self):
        self.snap = {"controls": {cid: (st.val.value, st.val.pressed, st.val.raw) for cid, st in self.controls.items()},
                     "midi": {k: (v.value, v.pressed) for k, v in self.midi_vals.items()}}

    def _feedback(self):
        """What each MIDI output should show (the MIDI-out thread): a control bound to a message of input X is shown on
        the output X (Windows' "MIDIIN2 (X)" on "MIDIOUT2 (X)", a profile's own output name). A button: on while
        pressed or while its action is on (Calm on, its effect playing); a fader: where it stands.
        A button on a known controller (midi_profiles) shows its pad colours, "color": {"on", "off"}, as the profile's
        nearest steady colour (or on/off for a single-colour light; nothing where the profile has no light). A fader bound
        to such a pad shows the "on" colour from half way up. Without a profile a button sends 127 / 0 and a fader its
        value, as always, except a value the profile lists as blinking."""
        out = {}
        if not self.feedback:
            return out
        e = self.engine
        try:
            calm, fx = bool(getattr(e, "calm", False)), e._fx_now() if hasattr(e, "_fx_now") else None
        except Exception:
            calm = fx = None                             # (the modes are being rebuilt)
        lib = _profiles()
        now = self.clock()
        with self.lock:                                  # (only a copy under the lock: tick() on the render thread waits on it)
            snap = [(st.c, st.seen, st.val.down, st.val.hold, st.val.raw) for st in self.controls.values()]
            self.blinks = {k: t for k, t in self.blinks.items() if now - t < BLINK_STEP * BLINK_STEPS}
            blinks = dict(self.blinks)
        showing = self._media_showing(snap)
        slots = self._slots()                            # (the cue lists: a fader stands where its list does, a pad says if it plays)
        page = getattr(self.engine, "playback_page", None)
        lit = {}                                         # (output, key) -> a profile light that is on (it wins a tie)
        for c, seen, down, hold, raw in snap:
            b = c.get("bind")
            if not isinstance(b, dict) or b.get("source") != "midi":
                continue
            dev, ch = b.get("device") or seen[0], b.get("channel") or seen[1]
            if dev is None:
                continue
            port = lib.output_name(dev)
            act = c.get("action") if isinstance(c.get("action"), dict) else {}
            button, ready = c.get("kind") == "button", False
            if str(act.get("do")).startswith("slot_") and act["do"] != "slot_level":
                token, _lvl, playing, _by = slots[act["slot"] - 1] if act["slot"] <= len(slots) else (None, 0, False, None)
                down, hold, ready = False, playing, token is not None and not playing
            elif act.get("do") == "slot_level" and act["slot"] <= len(slots):
                raw = slots[act["slot"] - 1][1] if slots[act["slot"] - 1][0] is not None else 0.0
            elif act.get("do") == "page_to":
                down, hold = False, page is not None and page() == act["page"]
            if button:
                on = bool(down or hold or (act.get("do") == "calm" and calm)
                          or (act.get("do") == "play" and fx is not None and act.get("fx") == fx)
                          or (act.get("do") == "scene" and act.get("scene") is not None
                              and showing.get(None, {}).get("scene") == act.get("scene"))
                          or (act.get("do") == "media" and act.get("source") is not None
                              and showing.get(act.get("surface"), {}).get("source") == act.get("source")))
            else:
                on = raw >= 0.5                          # (a fader on a profiled pad: lit from half way, never a raw velocity)
            prof, ctl = lib.control(dev, b["type"], ch, b["number"])
            if ctl is not None and (button or ctl.get("light") is not None):
                if ctl.get("light") is None:
                    continue                             # (an MPD's pads: the profile says nothing can be lit)
                if button and c.get("id") in blinks:     # (a press refused, the show controls the projection: off, on, ...)
                    on = int((now - blinks[c["id"]]) / BLINK_STEP) % 2 == 1
                col = c.get("color") if isinstance(c.get("color"), dict) else {}
                want = col.get("on" if on else "off") or (DEFAULT_PAD_ON if on else DEFAULT_PAD_OFF)
                if ready and not on and not col.get("off"):       # (something to press GO for: its own colour, faint)
                    full = col.get("on") or DEFAULT_PAD_ON
                    want = "#" + "".join(f"{int(full[i:i + 2], 16) // 4:02x}" for i in (1, 3, 5))
                msg = lib.light(prof, ctl, want)
                if msg is None:
                    continue                             # (it would blink: never sent)
                status, number, v = msg
                key = (status, number)
                if (port, key) not in lit or on:
                    out.setdefault(port, {})[key] = (v, True)
                    lit[(port, key)] = on
                continue
            v = (127 if on else 0) if button else int(round(raw * 127))
            key = ((0x90 if b["type"] == "note" else 0xB0) | ch - 1, b["number"])
            if (port, key) in lit:
                continue                                 # (a profile's light already speaks for that pad)
            old = out.get(port, {}).get(key, (0, False))
            v = max(v, old[0])
            if lib.blocked(dev, key[0], key[1], v):
                continue                                 # (a value that would make the profile's light blink: never sent)
            out.setdefault(port, {})[key] = (v, button or b["type"] == "note" or old[1])
        return out

    def _waiting(self):
        """{"waiting": {control: the level it has to reach}, "waiting_slots": {place: where its fader stands}} of the faders that
        stand elsewhere than their playing list."""
        mine = [st for st in self.controls.values() if (st.c.get("action") or {}).get("do") == "slot_level"]
        if not mine:
            return {}
        slots, out, at = self._slots(), {}, {}
        for st in mine:
            n = st.c["action"]["slot"]
            token, level, playing, _by = slots[n - 1] if n <= len(slots) else (None, 0, False, None)
            if token is not None and playing and not self._holds(st, slots) and abs(st.val.raw - level) > CATCH:
                out[st.c["id"]], at[str(n)] = round(level, 3), round(st.val.raw, 3)
        return {"waiting": out, "waiting_slots": at} if out else {}

    def _media_showing(self, snap):
        """{surface (None: for scenes): {"scene", "source"} on top} for the buttons with a scene or media action (a pad
        lights while its scene shows, or its source on its surface; "*": on every visible surface)."""
        fn = getattr(self.engine, "projection_showing", None)
        out = {}
        for c, *_ in snap:
            act = c.get("action") if isinstance(c.get("action"), dict) else {}
            if c.get("kind") != "button" or act.get("do") not in ("scene", "media"):
                continue
            key = act.get("surface") if act.get("do") == "media" else None
            if key in out:
                continue
            try:
                out[key] = (fn(key) if fn is not None else None) or {}
            except Exception:
                out[key] = {}
        return out

    @staticmethod
    def _match(c, src, dev, m):
        """(raw, down) for control c if this input drives it, else None."""
        b = c.get("bind")
        if not isinstance(b, dict) or b.get("source") != src:
            return None
        button = c.get("kind") == "button"
        if src in ("osc", "dmx"):                        # (network inputs: an OSC address, a DMX channel; values 0..1)
            if (b.get("address") if src == "osc" else (b.get("universe"), b.get("channel"))) != m["number"]:
                return None
            return (1.0 if m["on"] else 0.0, m["on"]) if button else (m["value"], m["on"])
        if src == "screen":
            if b.get("type") != m["type"] or b.get("number") != m["number"]:
                return None
            if m["type"] == "fader":
                v = m["value"]
                return (1.0 if v >= 0.5 else 0.0, v >= 0.5) if button else (v, v >= 0.5)
            return (1.0 if m["value"] else 0.0), bool(m["value"])
        if b.get("type") != m["type"] or b.get("number") != m["number"]:
            return None
        if b.get("channel") is not None and b.get("channel") != m["channel"]:
            return None
        if b.get("device") is not None and b.get("device") != dev:
            return None
        if m["type"] == "cc":
            return (1.0 if m["on"] else 0.0, m["on"]) if button else (m["value"] / 127, m["on"])
        return (1.0 if m["on"] else 0.0, m["on"]) if button else (m["value"] / 127 if m["on"] else 0.0, m["on"])

    def _midi_value(self, m, dev=None):
        raw = m["value"] / 127 if m["on"] or m["type"] == "cc" else 0.0
        for key in ((m["channel"], m["type"], m["number"]), (0, m["type"], m["number"])):
            v = self.midi_vals.get(key)
            if v is None:
                if len(self.midi_vals) >= MAX_MIDI_KEYS:
                    old, _ = self.midi_vals.popitem(last=False)
                    self.midi_dev.pop(old, None)
                v = self.midi_vals[key] = Value(0.0, False)
            else:
                self.midi_vals.move_to_end(key)
            v.set(raw, m["on"], latch=m["type"] == "note")
            self.midi_dev[key] = dev

    def _release(self, dev):
        """A device closed (unplugged, turned off): the notes and buttons it held down are let go. A knob
        keeps its value (it is where it was left)."""
        for st in self.controls.values():
            if st.dev != dev:
                continue
            st.dev = None
            if st.flashed:                                       # (the release of a pad that is held never comes now)
                st.flashed = False
                self._queue(self._playback, {"do": "slot_flash", "down": False}, st.who, st.c.get("id"))
            b = st.c.get("bind") if isinstance(st.c.get("bind"), dict) else {}
            if st.c.get("kind") == "button" or b.get("type") == "note":
                st.val.release()
        for key, d in list(self.midi_dev.items()):
            if d == dev:
                del self.midi_dev[key]
                v = self.midi_vals.get(key)
                if v is not None and key[1] == "note":
                    v.release()

    def _try_learn(self, src, dev, m, now):
        if src == "midi":
            if m["type"] == "note" and not m["on"]:
                return                                   # a pad's release doesn't bind; its hit did
            bind = {"source": "midi", "device": dev, "channel": m["channel"], "type": m["type"], "number": m["number"]}
        elif src == "osc":                               # (network inputs: the next OSC address that isn't a fixed one)
            if not m["on"] and m["value"] == 0.0 and m.get("release"):
                return
            bind = {"source": "osc", "address": m["number"]}
        elif src == "dmx":                               # (... or the next DMX channel that moves by 8 steps or more)
            if not m.get("learn"):
                return
            bind = {"source": "dmx", "universe": m["number"][0], "channel": m["number"][1]}
        else:
            if m["type"] == "pad" and not m["value"]:
                return
            bind = {"source": "screen", "type": m["type"], "number": m["number"]}
        lr, self.learning = self.learning, None
        self.net.learn(False)                            # (network inputs: Learn is over, whatever bound it)
        st = self.controls.get(lr["control"]) if lr["project"] == self.project else None
        before = st.c.get("bind") if st is not None else None
        if st is not None:                               # bound at once: this very message already drives it
            st.c = {**st.c, "bind": bind}
            self._reindex()
        self._queue(self._learned, lr["project"], lr["control"], bind, before)
        return True

    def _learned(self, project, control, bind, before=None):
        """(The worker) save a Learn. live() reports it once saved, or with "error" if it couldn't be (the
        binding is then undone)."""
        fn = getattr(self.engine, "learned", None)
        error = None
        if fn is not None:
            try:
                fn(project, control, bind)
            except Exception as e:
                error = str(e) or type(e).__name__
                self.log(f"! Learn: couldn't save the binding ({error})")
        with self.lock:
            if error is not None:
                st = self.controls.get(control) if project == self.project else None
                if st is not None and st.c.get("bind") == bind:
                    st.c = {**st.c, "bind": before}
                    st.val.release()                     # (its release would never arrive now)
                    self._reindex()
            self.learned = {"project": project, "control": control, "bind": bind, "at": round(time.time(), 3),
                            "_t": self.clock(), **({"error": error[:200]} if error is not None else {})}

    def _input(self, st, raw, down, src, dev=None, actions=True, at=None):
        was = st.val.down
        b = st.c.get("bind") if isinstance(st.c.get("bind"), dict) else {}
        st.val.set(raw, down, latch=st.c.get("kind") == "button" or b.get("type") in ("note", "pad"))
        st.dev = dev if src == "midi" else None
        st.last = (raw, time.time(), dev if src == "dmx" else src)
        act = st.c.get("action")
        if isinstance(act, dict) and act.get("do") in ("pick", "layer") and st.c.get("kind") == "fader":
            self._net_action(st, act, raw, actions, src, dev)   # (network inputs: a console's effect and layer levels)
            return
        if st.flashed and not down:                      # (a flash always ends, at Night too)
            st.flashed = False
            self._queue(self._playback, {"do": "slot_flash", "down": False}, st.who, st.c.get("id"))
            return
        if not actions or not isinstance(act, dict):
            return
        if act.get("do") in MEDIA_ACTIONS:               # (projection: not lights, so Night doesn't hold it back)
            if st.c.get("kind") == "button" and down and not was:
                self._queue(self._media, act, WHO.get(dev if src == "dmx" else src, src), st.c.get("id"))
            return
        if act.get("do") in TAP_ACTIONS:                 # (a tempo lights nothing either; at: when the message arrived)
            if st.c.get("kind") == "button" and down and not was:
                self._queue(self._tap, act["do"], time.time() if at is None else at, WHO.get(dev if src == "dmx" else src, src), st.c.get("id"))
            return
        why = self._blocked()
        if why is not None:
            pressed = st.c.get("kind") == "button" and down and not was
            if pressed or (act.get("do") == "brightness" and st.c.get("kind") == "fader"):
                self.blocked = {"control": st.c.get("id"), "reason": why, "at": round(time.time(), 3),
                                "_t": self.clock()}      # live() says why nothing happened
            return
        who = WHO.get(dev if src == "dmx" else src, src)
        if act.get("do") == "brightness" and st.c.get("kind") == "fader":
            for other in self.controls.values():         # two brightness faders: the last one moved wins
                if other is not st and other.bri_on:
                    self._save_cut_short(other)
            if not st.bri_on:
                st.bri_on = True
                st.bri_pos = float(getattr(self.engine, "brightness", 0))
            st.bri_save_at, st.who = None, who
        elif st.c.get("kind") == "button" and down and not was:
            if act.get("do") == "play" and isinstance(act.get("fx"), str):
                self._queue(self._play, act["fx"], who)
            elif act.get("do") == "calm":
                self._queue(self._calm, who)
            elif act.get("do") in SHOW_ACTIONS:
                self._queue(self._show, act["do"], who)
            elif act.get("do") in SLOT_ACTIONS:
                st.who, st.flashed = who, act["do"] == "slot_flash"
                self._queue(self._playback, {**act, "down": True}, who, st.c.get("id"))
        elif act.get("do") == "slot_level" and st.c.get("kind") == "fader":
            self._slot_level(st, act["slot"], raw, who)

    # -- playback (playback.py): the faders and pads of the cue lists on this page
    def _slots(self):
        """[(token, level, playing?, the control that set the level last)] of the 8 places, token None: empty. Memory only."""
        fn = getattr(self.engine, "playback_slots", None)
        try:
            return fn() if fn is not None else []
        except Exception:
            return []

    def _holds(self, st, slots):
        """Does this fader have its list's level in hand? (Not after a change of page, or when somebody else has moved it.)"""
        s = st.slot
        n = (st.c.get("action") or {}).get("slot", 0)
        now = slots[n - 1] if 0 < n <= len(slots) else (None,) * 4
        return s is not None and s[0] is not None and s[0] == now[0] and (now[3] == st.c.get("id") or self.clock() < s[1])

    def _slot_level(self, st, n, raw, who):
        """(Under the lock) the fader has moved. It waits until it passes the level its list has, so nothing jumps; one that
        doesn't play is taken at once, since no light depends on it."""
        slots = self._slots()
        token, level, playing, _by = slots[n - 1] if n <= len(slots) else (None, None, False, None)
        was = st.slot[2] if st.slot is not None else None
        held = self._holds(st, slots)
        if token is None:
            st.slot = [None, 0.0, raw]
            return
        if not held and playing and abs(raw - level) > CATCH and not (was is not None and min(was, raw) <= level <= max(was, raw)):
            st.slot = [None, 0.0, raw]
            return
        st.slot = [token, self.clock() + IN_HAND, raw]
        busy = bool(self._slot_steps)
        self._slot_steps[n] = raw, st.c.get("id"), who, token
        if not busy:
            self._queue(self._slots_moved)

    def _slots_moved(self):
        with self.lock:
            steps, self._slot_steps = self._slot_steps, {}
        for n, (level, cid, who, token) in steps.items():
            self._playback({"do": "slot_level", "slot": n, "level": level, "token": token}, who, cid)

    def _playback(self, act, who, cid=None):
        fn = getattr(self.engine, "playback_action", None)
        if fn is None:
            return
        try:
            fn(act, by=who, control=cid)
        except ValueError as e:                          # (projects.ProjectError: 16 play already, an empty list)
            if isinstance(cid, str):
                with self.lock:
                    self.blinks[cid] = self.clock()
            self._said(("playback", act.get("do"), act.get("slot")), f"! controls: {act.get('do')}: {e}")

    def _said(self, key, text):
        """Logged at most once per key and 10 s: a sender may repeat itself."""
        t = time.monotonic()
        if t - self._net_logged.get(key, -1e9) >= 10:
            self._net_logged[key] = t
            self.log(text)

    def _blocked(self):
        """Why actions can't run now (None: they can). "night": Night is on, or its dimming hasn't faded back
        yet; "Light up for an hour" (the engine's night_until) lets them run at once."""
        e = self.engine
        if e is None:
            return "no_engine"
        try:
            if e.night_active():
                return "night"                           # Night is dimming: controls never light it up
            if _num(getattr(e, "night_until", 0)) and e.night_until > time.time():
                return None                              # lit up on purpose: no waiting for the fade
            if getattr(e, "night_level", 1.0) < 0.99:
                return "night"
        except Exception:
            return "error"
        return None

    def _actions_allowed(self):
        return self._blocked() is None

    # -- Calm per project (docs/inputs.md): with Calm off values arrive unsmoothed, and a flash button lights the room
    unsmoothed = False                                   # set every tick: the Calm of the project on the lights is off

    def _calm_off(self):
        e = self.engine
        try:
            return e is not None and getattr(e, "calm", True) is False
        except Exception:
            return False

    def flash(self):
        """What a held flash button draws over everything now: (colour (r, g, b) 0..1, level 0..1), or None. Only while
        Calm is off and actions may run (not at Night); the last held flash button in the list wins. The render thread."""
        if not self._calm_off() or self._blocked() is not None:
            return None
        found = None
        for st in list(self.controls.values()):
            act = st.c.get("action")
            if st.val.down and isinstance(act, dict) and act.get("do") == "flash" and st.c.get("kind") == "button":
                found = act
        if found is None:
            return None
        c = found.get("color") or "#ffffff"
        try:
            rgb = tuple(int(c[i:i + 2], 16) / 255 for i in (1, 3, 5))
        except (TypeError, ValueError):
            rgb = (1.0, 1.0, 1.0)
        return rgb, min(1.0, max(0.0, _num(found.get("level", 1)) or 0.0))

    def _brightness(self, st, dt, now):
        """A brightness action: the lights follow the fader's eased value, at most BRIGHT_RATE %/s, quietly;
        once settled, the result is saved once and named in the activity line."""
        e = self.engine
        if not self._actions_allowed():                  # Night: stop moving, but keep what was reached
            self._save_cut_short(st)
            return
        if st.bri_on:
            target = round(st.val.value * 100)
            lim = BRIGHT_RATE * dt if not self.unsmoothed else 100.0     # (Calm off: the lights follow at once)
            st.bri_pos += min(lim, max(-lim, target - st.bri_pos))
            if abs(target - st.bri_pos) < 0.5:
                st.bri_pos = float(target)
            level = int(round(st.bri_pos))
            if level != getattr(e, "brightness", None):
                self._level = level
            if st.bri_pos == target and st.val.settled():
                st.bri_on, st.bri_save_at = False, now + BRIGHT_SAVE_AFTER
        elif st.bri_save_at is not None and now >= st.bri_save_at:
            st.bri_save_at = None
            self._queue(self._save_brightness, int(round(st.bri_pos)), st.who)

    def _save_cut_short(self, st):
        """A brightness move stopped before it was saved (Night began, another project, another fader):
        the level the lights reached is saved now."""
        if st.bri_pos is not None and (st.bri_on or st.bri_save_at is not None):
            self._queue(self._save_brightness, int(round(st.bri_pos)), st.who)
        st.bri_on, st.bri_save_at = False, None

    def _save_brightness(self, level, who):
        self.engine.set_brightness(level, by=who)

    def _play(self, fid, who):
        try:
            self.engine.play_fx(fid, by=who)
        except KeyError:
            self.log(f"! controls: no effect {fid!r} to play (deleted?)")

    def _calm(self, who):
        self.engine.set_calm(not self.engine.calm, by=who)

    def _media(self, act, who, cid=None):
        fn = getattr(self.engine, "projection_action", None)
        if fn is None:
            return
        try:
            fn(act, by=who)
        except ValueError as e:                          # (projects.ProjectError: a scene, surface or source that isn't
            if type(e).__name__ == "Busy":               # there, or projection.Busy: the show controls the projection)
                note = getattr(self.engine, "show_ignored", None)
                if note is not None:
                    note(act.get("do"))                  # (live.show.ignored)
                if isinstance(cid, str):
                    with self.lock:                      # (its pad blinks: _feedback)
                        self.blinks[cid] = self.clock()
                return
            self.log(f"! controls: {act.get('do')}: {e}")

    def _tap(self, do, at, who, cid=None):
        fn = getattr(self.engine, "tap_action", None)
        if fn is None:
            return
        try:
            fn(do, at, by=who)
        except ValueError:                               # (nothing tapped yet, or half or double would be out of range)
            with self.lock:
                self.blinks[cid] = self.clock()

    def _show(self, do, who):
        fn = getattr(self.engine, "show_action", None)
        if fn is not None:
            fn(do, by=who)

    # -- actions run on a worker thread (they save state and may rebuild a show: never in the render loop)
    def _queue(self, fn, *args):
        self.actions.append((fn, args))

    def _run_actions(self):
        if not self.actions:
            return
        if self._worker is None or not self._worker.is_alive():
            self._worker = threading.Thread(target=self._work, daemon=True, name="control-actions")
            self._worker.start()
        self._wake.set()

    def _work(self):
        while True:
            self._wake.wait(5.0)
            self._wake.clear()
            if not self.actions:
                return                                   # idle: a new one starts with the next action
            self.run_pending()

    def run_pending(self):
        """Run the queued actions now (the worker does this; tests call it directly)."""
        while self.actions:
            try:
                fn, args = self.actions.popleft()
            except IndexError:
                break
            try:
                fn(*args)
            except Exception as e:
                self.log(f"! control action failed: {e!r}")

    # -- for the site
    def live(self):
        """GET /api/controls and the WebSocket's live.controls."""
        with self.lock:
            now = self.clock()
            lr = self.learning if self.learning and now - self.learning["_t"] <= LEARN_TIMEOUT else None
            ld = self.learned if self.learned and now - self.learned["_t"] <= LEARNED_FOR else None
            bl = self.blocked if self.blocked and now - self.blocked["_t"] <= LEARNED_FOR else None
            return {"project": self.project,
                    "values": {cid: {"value": round(st.val.value, 3), "pressed": round(st.val.pressed, 3)}
                               for cid, st in self.controls.items()},
                    "screen": {"faders": [round(f, 3) for f in self.faders], "pads": list(self.pads)},
                    "learning": {k: v for k, v in lr.items() if not k.startswith("_")} if lr else None,
                    "learned": {k: v for k, v in ld.items() if not k.startswith("_")} if ld else None,
                    "blocked": {k: v for k, v in bl.items() if not k.startswith("_")} if bl else None,
                    **self._waiting(),
                    "midi": {"activity": self.midi.activity(), "moved": self.midi.seen_list(MOVED_FOR)},
                    # (network inputs) each control's last input: [raw 0..1, seconds ago, source], and what listens
                    "last": {cid: [round(st.last[0], 3), round(max(0.0, time.time() - st.last[1]), 1), st.last[2]]
                             for cid, st in self.controls.items() if st.last is not None},
                    "net": self.net.listening()}

    def start(self):
        self.midi.start()

    def shutdown(self):
        self.midi.shutdown()
        self.net.shutdown()                              # (network inputs: sockets closed)
