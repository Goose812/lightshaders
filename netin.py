"""Input from other gear: OSC, Art-Net and sACN (docs/inputs.md, "Input from other gear").

Per project, beside its controls, `inputs.json` (the office: mapping/inputs.json, only once someone saves one):

    {"osc": {"on": false, "port": 9000}, "artnet": {"on": false}, "sacn": {"on": false, "universes": [1]}}

All are off by default, and only the project on the lights listens (controls.Bus.set_inputs). Nothing here opens a
socket until a project turns an input on; the office has none on.

- OSC 1.0 over UDP: messages and bundles (`#bundle`, a timetag that is read and not waited for, nested bundles), the
  types i f s b and the common extras (h d t c r m S T F N I; array brackets are skipped). Fixed addresses under
  /lightshaders/ and /roomlights/ (brightness, calm, play, show/go|back|stop, layer/<n>/level, control/<id>), and any
  other address a control is bound to.
- Art-Net 4 (UDP 6454): OpDmx (0x5000) gives channel values; OpTimeCode (0x9700) goes to the timecode hub
  (timecode.HUB.feed, timecode.py). Every other OpCode (ArtPoll and so on) is ignored: this receiver never answers.
- sACN, E1.31 (UDP 5568): one multicast group per listed universe (239.255.hi.lo), unicast too. Only start code 0;
  preview packets are skipped; sources are kept per universe by CID, the highest priority among those heard within
  the last 2.5 s wins, a source that sends "stream terminated" is dropped at once, and packets that arrive out of
  order (sequence) are dropped. Our own sACN output (its CID) never comes back in.
- Only packets from loopback, private (RFC 1918) and link-local addresses are taken; others are counted as refused.
  Malformed packets are dropped and counted. A port that is in use gives a readable status, never a crash.
- Only DMX channels a control uses are read (and, while a control learns, any channel that moves).

The receiver thread only parses and appends events to the bus's queue; the bus (controls.py) acts on them in its tick,
once a frame, where the rules of the site apply (no actions while Night is on)."""

import collections
import ipaddress
import json
import math
import os
import select
import socket
import struct
import threading
import time

FIXED = ("/lightshaders/", "/roomlights/")      # the fixed OSC addresses live under both
PORTS = {"artnet": 6454, "sacn": 5568}
KINDS = ("osc", "artnet", "sacn")
OSC_PORT = 9000
MAX_SACN_UNIVERSES = 16
SACN_RANGE = (1, 63999)
ARTNET_RANGE = (0, 32767)
MAX_PACKET = 65535
MAX_MESSAGES = 256              # OSC messages taken from one packet (a bundle) at most
MAX_DEPTH = 8                   # nested OSC bundles
MAX_TEXT = 1024                 # bytes in one OSC string (an address, a string argument)
MAX_ADDRESS = 256
MAX_READS = 256                 # datagrams read from one socket per wake-up (the others get their turn)
MAX_SOURCES = 16                # sACN sources kept per universe
SACN_TIMEOUT = 2.5              # s: E1.31's network data loss time: a source not heard for this long is gone
FRESH_AFTER = 10.0              # s without a packet in a universe: its next values are "first" again (no actions)
LEARN_STEP = 8                  # DMX steps a channel must move by to be learnt (a flickering channel isn't)
RECENT = 20                     # OSC messages kept for Inputs
# The budget protects the frame rate from hostile volume, per input (a token bucket each, refilled continuously). Past
# it, the latest value of each OSC address and each DMX universe is kept and handed on as the bucket refills (older
# ones are replaced, counted as "merged"); far past it, OSC packets are dropped unread (counted as "dropped").
# Measured (round 2): plain OSC at 20-50k messages/s left the render loop at 39 fps; TouchDesigner sends ~6k.
RATES = {"osc": (20000.0, 4000.0),              # messages/s, burst: OSC (parsing is what costs)
         "artnet": (5000.0, 1000.0),            # DMX packets/s of universes a control uses (others cost nothing)
         "sacn": (5000.0, 1000.0)}
HELD_MAX = 1024                 # values waiting per input past the budget (more: the oldest dropped)
RETRY_PORT = 5.0                # s: an input whose port was in use is tried again this often
RETRY_GROUP = 30.0              # s: an sACN multicast group that couldn't be joined is tried again this often
JSON_MAX = 4096                 # bytes: a project's inputs, unknown keys included
DEFAULTS = {"osc": {"on": False, "port": OSC_PORT}, "artnet": {"on": False}, "sacn": {"on": False, "universes": [1]}}
TC_FPS = {0: 24, 1: 25, 2: 29.97, 3: 30}        # Art-Net OpTimeCode "Type"
LABELS = {"osc": "OSC", "artnet": "Art-Net", "sacn": "sACN"}
_ACN_ID = b"ASC-E1.17\0\0\0"
_NETS = [ipaddress.ip_network(n) for n in ("127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16",
                                           "169.254.0.0/16", "::1/128", "fe80::/10", "fc00::/7")]


class InputError(ValueError):
    """Settings that can't be used (a readable message; projects.py turns it into a ProjectError)."""


# ------------------------------------------------------------------ settings ----
def _bool(v, what):
    if not isinstance(v, bool):
        raise InputError(f"{what} must be true or false.")
    return v


def _int(v, what, lo, hi):
    if isinstance(v, bool) or not isinstance(v, int) or not lo <= v <= hi:
        raise InputError(f"{what} must be a whole number from {lo} to {hi}.")
    return v


def clean_inputs(raw):
    """A project's inputs -> the clean dict (defaults for what is missing). Unknown keys are kept (a newer version's).
    InputError for anything else."""
    if raw is None:
        raw = {}
    if not isinstance(raw, dict):
        raise InputError("inputs must be an object.")
    out = {k: v for k, v in raw.items() if k not in KINDS}
    for k in KINDS:
        part = raw.get(k, {})
        if part is None:
            part = {}
        if not isinstance(part, dict):
            raise InputError(f"inputs.{k} must be an object.")
        out[k] = {**{x: v for x, v in part.items() if x not in DEFAULTS[k]}, **DEFAULTS[k]}
        out[k]["on"] = _bool(part.get("on", False), f"{LABELS[k]} in: on")
    port = raw.get("osc", {}).get("port", OSC_PORT) if isinstance(raw.get("osc"), dict) else OSC_PORT
    out["osc"]["port"] = _int(port, "The OSC port", 1024, 65535)
    if out["osc"]["port"] in PORTS.values():
        raise InputError(f"The OSC port can't be {out['osc']['port']}: Art-Net uses 6454 and sACN 5568.")
    unis = raw.get("sacn", {}).get("universes", [1]) if isinstance(raw.get("sacn"), dict) else [1]
    if not isinstance(unis, list) or not 1 <= len(unis) <= MAX_SACN_UNIVERSES:
        raise InputError(f"sACN in listens to 1 to {MAX_SACN_UNIVERSES} universes: give them as a list, like [1, 2].")
    clean = []
    for u in unis:
        u = _int(u, "An sACN universe", *SACN_RANGE)
        if u not in clean:
            clean.append(u)
    out["sacn"]["universes"] = clean
    try:
        if len(json.dumps(out, ensure_ascii=False, allow_nan=False)) > JSON_MAX:
            raise InputError(f"The inputs are too big (at most {JSON_MAX // 1024} kB).")
    except (TypeError, ValueError) as e:
        if isinstance(e, InputError):
            raise
        raise InputError("The inputs hold a value that isn't JSON.") from None
    return out


def lenient(raw):
    """The inputs as read from a file: a file that can't be used reads as all off (nothing listens)."""
    try:
        return clean_inputs(raw)
    except (InputError, TypeError, ValueError, AttributeError):
        return clean_inputs(None)


def is_default(conf):
    return clean_inputs(conf) == clean_inputs(None)


def all_off(conf):
    """The same settings with every input off (an imported project: a network it came from isn't this one)."""
    c = lenient(conf)
    return {**c, **{k: {**c[k], "on": False} for k in KINDS}}


def allowed(host):
    """A sender we take packets from: loopback, private (RFC 1918) or link-local (and their IPv6 counterparts)."""
    try:
        ip = ipaddress.ip_address(str(host).split("%")[0])
    except ValueError:
        return False
    if ip.version == 6 and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return any(ip.version == n.version and ip in n for n in _NETS)


# ------------------------------------------------------------------ OSC ----
class OscError(ValueError):
    pass


def _osc_str(data, i):
    end = data.find(b"\0", i)
    if end < 0 or end - i > MAX_TEXT:
        raise OscError("a string without its end")
    j = (end + 4) & ~3
    if j > len(data):
        raise OscError("a string without its padding")
    try:
        return data[i:end].decode("utf-8"), j
    except UnicodeDecodeError:
        raise OscError("a string that isn't UTF-8") from None


def _take(data, i, n):
    if i + n > len(data):
        raise OscError("an argument runs past the end")
    return data[i:i + n], i + n


def _osc_message(data, slash=True):
    addr, i = _osc_str(data, 0)
    if not slash:
        addr = "/" + addr
    if not addr.startswith("/") or len(addr) > MAX_ADDRESS or any(c < " " for c in addr):
        raise OscError("not an OSC address")
    if i >= len(data):
        return addr, []                                  # (OSC 1.0: a message without a type tag string)
    tags, i = _osc_str(data, i)
    if not tags.startswith(","):
        raise OscError("no type tag string")
    args = []
    for t in tags[1:]:
        if t == "i":
            b, i = _take(data, i, 4)
            args.append(struct.unpack(">i", b)[0])
        elif t == "f":
            b, i = _take(data, i, 4)
            v = struct.unpack(">f", b)[0]
            if not math.isfinite(v):
                raise OscError("a float that isn't a number")
            args.append(v)
        elif t in "sS":
            s, i = _osc_str(data, i)
            args.append(s)
        elif t == "b":
            b, i = _take(data, i, 4)
            n = struct.unpack(">i", b)[0]
            if n < 0:
                raise OscError("a blob of negative size")
            b, i = _take(data, i, n)
            i = (i + 3) & ~3
            if i > len(data):
                raise OscError("a blob without its padding")
            args.append(bytes(b))
        elif t == "h":
            b, i = _take(data, i, 8)
            args.append(struct.unpack(">q", b)[0])
        elif t == "d":
            b, i = _take(data, i, 8)
            v = struct.unpack(">d", b)[0]
            if not math.isfinite(v):
                raise OscError("a double that isn't a number")
            args.append(v)
        elif t == "t":
            b, i = _take(data, i, 8)
            args.append(struct.unpack(">Q", b)[0])
        elif t == "c":
            b, i = _take(data, i, 4)
            args.append(chr(struct.unpack(">I", b)[0] & 0x10FFFF))
        elif t in "rm":
            b, i = _take(data, i, 4)
            args.append(bytes(b))
        elif t == "T":
            args.append(True)
        elif t == "F":
            args.append(False)
        elif t in "NI":
            args.append(None)
        elif t in "[]":
            continue                                     # (arrays: their items are read in a flat list)
        else:
            raise OscError(f"an unknown type tag {t!r}")
    if i != len(data):
        raise OscError("bytes left after the arguments")
    return addr, args


def parse_osc(data, depth=0, out=None):
    """One OSC packet (a message or a bundle) -> [(address, [arguments])], in order. A bundle's timetag is read and
    not waited for: everything in it runs on arrival. Raises OscError for anything malformed (the whole packet is
    dropped then)."""
    out = [] if out is None else out
    data = bytes(data)
    if len(data) % 4 or not data:
        raise OscError("an OSC packet is a multiple of 4 bytes")
    if data.startswith(b"#bundle\0"):
        if depth >= MAX_DEPTH:
            raise OscError("bundles nested too deep")
        if len(data) < 16:
            raise OscError("a bundle without its timetag")
        i = 16
        while i < len(data):
            b, i = _take(data, i, 4)
            n = struct.unpack(">i", b)[0]
            if n <= 0 or n % 4 or i + n > len(data):
                raise OscError("a bundle element of a wrong size")
            parse_osc(data[i:i + n], depth + 1, out)
            i += n
        return out
    slash = data[:1] == b"/"
    if not slash and not 0x21 <= data[0] <= 0x7E:      # (an address without its "/": taken, with one put in front)
        raise OscError("neither a message nor a bundle")
    if len(out) >= MAX_MESSAGES:
        raise OscError("too many messages in one packet")
    out.append(_osc_message(data, slash))
    return out


def _pad(b):
    return b + b"\0" * (4 - len(b) % 4)


def osc_message(address, *args):
    """An OSC message (for tests and examples): int -> i, float -> f, str -> s, bytes -> b, bool -> T/F, None -> N."""
    tags, body = ",", b""
    for a in args:
        if isinstance(a, bool):
            tags += "T" if a else "F"
        elif isinstance(a, int):
            tags, body = tags + "i", body + struct.pack(">i", a)
        elif isinstance(a, float):
            tags, body = tags + "f", body + struct.pack(">f", a)
        elif isinstance(a, str):
            tags, body = tags + "s", body + _pad(a.encode())
        elif isinstance(a, (bytes, bytearray)):
            n = len(a)
            tags, body = tags + "b", body + struct.pack(">i", n) + bytes(a) + b"\0" * (-n % 4)
        elif a is None:
            tags += "N"
        else:
            raise TypeError(f"no OSC type for {a!r}")
    return _pad(address.encode()) + _pad(tags.encode()) + body


def osc_bundle(*elements, timetag=1):
    """An OSC bundle of messages or bundles (bytes); timetag 1 means "now"."""
    return b"#bundle\0" + struct.pack(">Q", timetag) + b"".join(struct.pack(">i", len(e)) + e for e in elements)


def fixed_action(address, args):
    """A fixed address (under /lightshaders/ or /roomlights/) -> (what, value) or None when it isn't one or its
    argument doesn't fit. what: "brightness" (0..1), "calm" (bool), "play" (effect id), "show_go" | "show_back" |
    "show_stop" (None), ("layer", n) (0..1), ("playback", action) (0..1 or None), ("control", id) (0..1, or None for a message without a value)."""
    for pre in FIXED:
        if address.startswith(pre):
            rest = address[len(pre):]
            break
    else:
        return None
    num = next((a for a in args if isinstance(a, (int, float)) and not isinstance(a, bool)), None)
    if num is None and args and isinstance(args[0], bool):
        num = 1.0 if args[0] else 0.0
    if rest == "brightness":
        return ("brightness", _unit(num)) if num is not None else None
    if rest == "calm":
        return ("calm", bool(num)) if num is not None else None
    if rest == "play":
        s = next((a for a in args if isinstance(a, str)), None)
        return ("play", s) if s and len(s) <= 60 else None
    if rest in ("show/go", "show/back", "show/stop"):
        # no argument: a trigger (acts each time); a number: acts on a rising edge past 0.5 (the bus keeps the edge)
        if not args:
            return ("show_" + rest[5:], None)
        return ("show_" + rest[5:], _unit(num)) if num is not None else None
    parts = rest.split("/")
    if parts[0] in ("slot", "page") and (got := _playback_action(parts)) is not None:      # (cue lists, phase 15b)
        if got["do"] == "slot_level":
            return (("playback", got), _unit(num)) if num is not None else None
        return (("playback", got), _unit(num) if num is not None else None) if num is not None or not args else None
    if len(parts) == 3 and parts[0] == "layer" and parts[2] == "level" and parts[1].isdigit():
        n = int(parts[1])
        return (("layer", n), _unit(num)) if 1 <= n <= 8 and num is not None else None
    if len(parts) == 2 and parts[0] == "control" and parts[1]:
        return (("control", parts[1]), None if num is None else _unit(num))
    return None


def _playback_action(parts):
    """slot/<1-8>/go|back|stop|level, page/next|prev, page/<1-16> -> the action a control would have (projects._slot_action)."""
    def n(s, most):
        return int(s) if len(s) <= 2 and s.isdigit() and s.isascii() and 1 <= int(s) <= most else None
    if parts[0] == "slot" and len(parts) == 3 and parts[2] in ("go", "back", "stop", "level") and n(parts[1], 8):
        return {"do": "slot_" + parts[2], "slot": n(parts[1], 8)}
    if parts[0] == "page" and len(parts) == 2:
        return {"do": "page_" + parts[1]} if parts[1] in ("next", "prev") else {"do": "page_to", "page": n(parts[1], 16)} if n(parts[1], 16) else None
    return None


def _unit(v):
    return min(1.0, max(0.0, float(v)))


# ------------------------------------------------------------------ Art-Net and sACN ----
def parse_artnet(data):
    """An Art-Net packet -> ("dmx", universe 0..32767, sequence, bytes) | ("timecode", h, m, s, f, fps) |
    ("other", opcode) | None (malformed)."""
    data = bytes(data)
    if len(data) < 12 or data[:8] != b"Art-Net\0":
        return None
    op = data[8] | data[9] << 8
    if op == 0x5000:                                     # OpDmx
        if len(data) < 18 or (data[10] << 8 | data[11]) < 14:
            return None
        n = data[16] << 8 | data[17]
        if not 1 <= n <= 512 or len(data) < 18 + n:
            return None
        return ("dmx", (data[15] & 0x7F) << 8 | data[14], data[12], data[18:18 + n])
    if op == 0x9700:                                     # OpTimeCode
        if len(data) < 19:
            return None
        f, s, m, h, kind = data[14], data[15], data[16], data[17], data[18]
        fps = TC_FPS.get(kind)
        if fps is None or h > 23 or m > 59 or s > 59 or f >= math.ceil(fps):
            return None
        return ("timecode", h, m, s, f, fps)
    return ("other", op)


def parse_sacn(data):
    """An E1.31 data packet -> {"universe", "priority", "seq", "options", "cid", "name", "data"} | "skip" (a packet
    of another kind, another start code, or preview data) | None (malformed)."""
    data = bytes(data)
    if len(data) < 22 or data[4:16] != _ACN_ID:
        return None
    if len(data) < 38 or data[0:4] != b"\x00\x10\x00\x00":
        return None
    root = struct.unpack(">I", data[18:22])[0]
    if root != 4:
        return "skip" if root == 8 else None            # (8: E1.31 extended: sync and discovery)
    if len(data) < 126:
        return None
    if struct.unpack(">I", data[40:44])[0] != 2:
        return None
    prio, seq, opts = data[108], data[111], data[112]
    uni = data[113] << 8 | data[114]
    if prio > 200 or not SACN_RANGE[0] <= uni <= SACN_RANGE[1]:
        return None
    if data[117] != 2 or data[118] != 0xA1 or data[119:121] != b"\0\0" or data[121:123] != b"\0\x01":
        return None
    count = data[123] << 8 | data[124]
    if not 1 <= count <= 513 or len(data) < 125 + count:
        return None
    if data[125] != 0 or opts & 0x80:                    # another start code, or preview data: not for live output
        return "skip"
    name = data[44:108].split(b"\0")[0].decode("utf-8", "replace")[:63]
    return {"universe": uni, "priority": prio, "seq": seq, "options": opts, "cid": data[22:38], "name": name,
            "data": data[126:125 + count]}


def _own_cid():
    try:
        import outputs
        return outputs.CID
    except Exception:
        return None


def desk_patch(universe, channel, effects=(), taken=()):
    """The desk patch: 13 controls on consecutive DMX channels from (universe, channel), so any console runs the
    project as a 13-channel fixture. effects: the effect ids the "pick" channel chooses from (the first 16);
    taken: names the project's controls have (the new ones get " (2)" and so on where they would clash)."""
    universe = _int(universe, "The universe", *ARTNET_RANGE)
    channel = _int(channel, "The first channel", 1, 500)
    used = {str(n).strip().lower() for n in taken}

    def name(n):
        k, out = 2, n
        while out.lower() in used:
            out, k = f"{n} ({k})", k + 1
        used.add(out.lower())
        return out
    rows = [("Desk intensity", "fader", {"do": "brightness"}),
            ("Desk effect", "fader", {"do": "pick", "fx": [f for f in effects][:16] or [None]}),
            *[(f"Desk layer {n}", "fader", {"do": "layer", "layer": n}) for n in range(1, 9)],
            ("Desk GO", "button", {"do": "show_go"}), ("Desk Back", "button", {"do": "show_back"}),
            ("Desk Stop", "button", {"do": "show_stop"})]
    out = []
    for i, (n, kind, act) in enumerate(rows):
        out.append({"name": name(n), "kind": kind, "bind": {"source": "dmx", "universe": universe, "channel": channel + i},
                    "action": act, "default": 0})
    return out


def pick_slot(raw):
    """A pick control's value 0..1 -> the effect it chooses: 0 = no change, else 1..16 (DMX 1-16 the first, 17-32 the
    second, ..., 241-255 the sixteenth: 16 steps each, whatever the list's length)."""
    v = int(round(min(1.0, max(0.0, raw)) * 255))
    return 0 if v == 0 else min(16, (v + 15) // 16)


# ------------------------------------------------------------------ the receiver ----
class NetIn:
    """The network inputs of the project on the lights. configure() opens and closes sockets as its settings say;
    one thread (only while a socket is open) reads them and hands events to sink():

        ("osc", address, [args], ip)
        ("dmx", protocol, universe, channel 1..512, value 0..255, first, ip)   (first: no action for this one)
        ("learn-dmx", protocol, universe, channel, value, ip)                  (while learning: a channel moved)
    """

    def __init__(self, sink=None, log=print, bind=None, ports=None, clock=time.monotonic):
        self.sink = sink or (lambda ev: None)
        self.log, self.clock = log, clock
        self.bind = bind if bind is not None else os.environ.get("ROOMLIGHTS_NETIN_BIND", "0.0.0.0")
        self.ports = {**PORTS, **(ports or {})}
        self.lock = threading.RLock()
        self.project, self.conf = None, clean_inputs(None)
        self.socks = {}                                  # kind -> (socket, port)
        self.groups = set()                              # sACN universes joined
        self.errors = {}                                 # kind -> why it doesn't listen
        self.counts = {k: collections.Counter() for k in KINDS}
        self.last = {}                                   # kind -> (ip, time.time())
        self.want_dmx = {}                               # universe -> sorted channels used by controls
        self.want_osc = set()                            # addresses controls are bound to
        self.learning = False
        self.learn_base = {}                             # universe -> bytes when learning started
        self.values = {}                                 # (universe, channel) -> (value, time.time(), protocol, ip)
        self.seen_at = {}                                # (protocol, universe) -> monotonic time of its last packet
        self.sources = {}                                # sACN universe -> {cid: {"priority", "at", "seq", "name", "ip"}}
        self.recent = collections.deque(maxlen=RECENT)   # OSC messages: {"t", "from", "address", "args"}
        self.timecode = None                             # the last Art-Net timecode: (h, m, s, f, fps, time.time())
        self.own_cid = _own_cid()
        self._thread = None
        self._running = False
        self._bucket = {k: [RATES[k][1], None] for k in KINDS}   # kind -> [tokens, monotonic of the last refill]
        self.held = {k: {} for k in KINDS}               # past the budget: OSC address / (protocol, universe) -> latest
        self._retry_at = 0.0                             # monotonic: when inputs in error are tried again
        self._retrying = False                           # a retry runs (on its own short thread)
        self.group_fail = {}                             # sACN universe -> monotonic time to try joining again
        self._group_at = float("inf")                    # the soonest of those (read without the lock)
        self._ifaces = None                              # the interfaces sACN groups were joined on
        self._ifaces_at = 0.0

    # -- settings
    def configure(self, project, conf):
        """The project on the lights and its inputs (clean). Opens what is on, closes what is off. Never raises."""
        conf = lenient(conf)
        with self.lock:
            if project != self.project:
                self.values.clear()
                self.sources.clear()
                self.seen_at.clear()
                self.recent.clear()
                self.timecode = None
                for c in self.counts.values():
                    c.clear()
                self.last.clear()
            self.project, self.conf = project, conf
            want = {"osc": conf["osc"]["port"] if conf["osc"]["on"] else None,
                    "artnet": self.ports["artnet"] if conf["artnet"]["on"] else None,
                    "sacn": self.ports["sacn"] if conf["sacn"]["on"] else None}
            for kind in KINDS:
                have = self.socks.get(kind)
                if have is not None and have[1] != want[kind]:
                    self._close(kind)
                if want[kind] is None:
                    self.errors.pop(kind, None)
                elif kind not in self.socks:
                    self._open(kind, want[kind])
            self._groups(conf["sacn"]["universes"] if "sacn" in self.socks else [])
            self._ensure_thread()

    def _ensure_thread(self):
        """(Under the lock) a reader thread while any socket is open, none otherwise. The thread decides to stop under
        the same lock (and clears _thread then), so turning an input off and on again never leaves it deaf."""
        if self.socks:
            self._running = True
            if self._thread is None or not self._thread.is_alive():
                self._thread = threading.Thread(target=self._run, daemon=True, name="netin")
                self._thread.start()
        else:
            self._running = False

    def count(self, kind, key, n=1):
        """A counter shown in Inputs (callers outside the reader thread: the bus)."""
        with self.lock:
            self.counts[kind][key] += n

    def retry(self):
        """(The bus, once a frame; cheap, never takes the lock when nothing is due) re-open inputs whose port was in
        use every RETRY_PORT seconds, re-join sACN groups that failed every RETRY_GROUP seconds, and join them again
        when this PC's interfaces change. The work (sockets, gethostbyname) runs on a short thread of its own."""
        now = self.clock()
        due = ((self.errors and now >= self._retry_at) or now >= self._group_at
               or ("sacn" in self.socks and self.bind in ("", "0.0.0.0") and now - self._ifaces_at >= RETRY_GROUP))
        if self._retrying or not due:
            return
        self._retrying = True
        threading.Thread(target=self._retry_now, args=(now,), daemon=True, name="netin-retry").start()

    def _retry_now(self, now):
        try:
            self._retry_work(now)
        except Exception as e:                           # (never kills anything: tried again later)
            self.log(f"! network inputs: {e!r}")
        finally:
            self._retrying = False

    def _retry_work(self, now):
        ifaces = None
        if "sacn" in self.socks and now - self._ifaces_at >= RETRY_GROUP and self.bind in ("", "0.0.0.0"):
            ifaces = _interfaces(self.bind)              # (outside the lock: it can take a while)
        with self.lock:
            if ifaces is not None:
                self._ifaces_at = now
                if self._ifaces is not None and ifaces != self._ifaces and "sacn" in self.socks:
                    self.log("sACN in: the network changed: joining the multicast groups again")
                    self._groups([])                     # (leave on the old interfaces)
                    self._ifaces = ifaces
                    self._groups(self.conf["sacn"]["universes"])
                self._ifaces = ifaces
            if now >= self._retry_at:
                self._retry_at = now + RETRY_PORT
                for kind in [k for k in self.errors if k not in self.socks and self.conf[k]["on"]]:
                    port = self.conf["osc"]["port"] if kind == "osc" else self.ports[kind]
                    self._open(kind, port)
                    if kind == "sacn" and kind in self.socks:
                        self._groups(self.conf["sacn"]["universes"])
                self._ensure_thread()
            for u in [u for u in self.group_fail if u not in self.conf["sacn"]["universes"]]:
                del self.group_fail[u]                   # (no longer listened to: nothing to retry)
            due = [u for u, at in self.group_fail.items() if now >= at]
            if due and "sacn" in self.socks:
                for u in due:
                    self.groups.discard(u)
                self._groups(self.conf["sacn"]["universes"])
            elif due and "sacn" not in self.socks:
                self.group_fail.clear()
            self._group_at = min(self.group_fail.values(), default=float("inf"))

    def _open(self, kind, port):
        s = None
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            if kind == "sacn":                           # (multicast receivers share their port, as is usual)
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            elif hasattr(socket, "SO_EXCLUSIVEADDRUSE"):  # (Windows: no one can take over the port, nor share it)
                s.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            try:
                s.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 1 << 20)
            except OSError:
                pass
            s.bind((self.bind, port))
            s.setblocking(False)
        except OSError as e:
            if s is not None:
                s.close()
            why = (f"UDP port {port} is in use by another program" if _in_use(e)
                   else f"UDP port {port} can't be opened ({e.strerror or e})")
            if self.errors.get(kind) != why:
                self.log(f"! {LABELS[kind]} in: {why}")
                self.counts[kind].clear()                # (what came before isn't this input's now)
                self.last.pop(kind, None)
            self.errors[kind] = why
            return
        self.socks[kind] = (s, port)
        self.errors.pop(kind, None)
        self.log(f"{LABELS[kind]} in: listening on UDP port {port}")

    def _close(self, kind):
        s, port = self.socks.pop(kind)
        if kind == "sacn":
            self.groups.clear()
            self.group_fail.clear()
            self._group_at = float("inf")
        self.held[kind].clear()
        try:
            s.close()
        except OSError:
            pass
        self.log(f"{LABELS[kind]} in: off (UDP port {port})")

    def _groups(self, universes):
        """Join the multicast group of each listed universe (on every private interface), leave the others."""
        s = self.socks.get("sacn", (None,))[0]
        if s is None:
            self.groups.clear()
            return
        if self._ifaces is None:
            self._ifaces, self._ifaces_at = _interfaces(self.bind), self.clock()
        ifaces = self._ifaces
        for u in sorted(self.groups - set(universes)):
            for ip in ifaces:
                try:
                    s.setsockopt(socket.IPPROTO_IP, socket.IP_DROP_MEMBERSHIP, _mreq(u, ip))
                except OSError:
                    pass
            self.groups.discard(u)
            self.group_fail.pop(u, None)
        for u in universes:
            if u in self.groups:
                continue
            ok = False
            for ip in ifaces:
                try:
                    s.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, _mreq(u, ip))
                    ok = True
                except OSError:
                    pass
            if ok:
                self.group_fail.pop(u, None)
            else:                                        # (no network yet, or none of them took it: tried again later)
                if u not in self.group_fail:
                    self.log(f"! sACN in: couldn't join the multicast group of universe {u} (unicast still arrives; "
                             f"tried again every {int(RETRY_GROUP)} s)")
                self.group_fail[u] = self.clock() + RETRY_GROUP
            self.groups.add(u)
        self._group_at = min(self.group_fail.values(), default=float("inf"))

    def want(self, osc=(), dmx=()):
        """What the controls of the project on the lights are bound to: OSC addresses, (universe, channel) pairs."""
        by = {}
        for u, ch in dmx:
            by.setdefault(u, set()).add(ch)
        with self.lock:
            self.want_osc = set(osc)
            self.want_dmx = {u: sorted(chs) for u, chs in by.items()}
            gone = [k for k in self.values if k[1] not in self.want_dmx.get(k[0], ())]
            for k in gone:
                del self.values[k]

    def learn(self, on):
        with self.lock:
            self.learning = bool(on)
            self.learn_base = {}

    # -- the thread
    def _run(self):
        while True:
            with self.lock:
                socks = [(k, s) for k, (s, _) in self.socks.items()]
                if not self._running or not socks:       # (decided under the lock configure() takes: see _ensure_thread)
                    if self._thread is threading.current_thread():
                        self._thread = None
                    return
            try:
                wait = 0.01 if any(self.held.values()) else 0.25
                ready, _, _ = select.select([s for _, s in socks], [], [], wait)
            except (OSError, ValueError):                # (a socket closed meanwhile)
                time.sleep(0.05)
                continue
            for kind, s in socks:
                if s not in ready:
                    continue
                for _ in range(MAX_READS):
                    try:
                        data, addr = s.recvfrom(MAX_PACKET)
                    except (BlockingIOError, InterruptedError):
                        break
                    except OSError:                      # (closed, or a stray ICMP report on Windows)
                        break
                    try:
                        self.packet(kind, data, addr[0])
                    except Exception as e:               # never let the thread die
                        self.log(f"! {LABELS[kind]} in: {e!r}")
            if any(self.held.values()):
                try:
                    self.flush()
                except Exception as e:
                    self.log(f"! network inputs: {e!r}")
            time.sleep(0.001)                            # (a flood never holds the GIL against the render loop)

    def packet(self, kind, data, ip):
        """One datagram from ip (the thread; tests call it directly)."""
        now = time.time()
        with self.lock:
            c = self.counts[kind]
            c["packets"] += 1
            if not allowed(ip):
                c["refused"] += 1
                return
            self.last[kind] = (ip, now)
            if self.held[kind]:
                self._flush(kind)
            if kind == "osc":
                self._osc(data, ip, now)
            elif kind == "artnet":
                self._artnet(data, ip)
            elif kind == "sacn":
                self._sacn(data, ip)

    def _osc(self, data, ip, now):
        c, b = self.counts["osc"], self._refill("osc")
        if b[0] <= -RATES["osc"][1]:                     # far past the budget: not even read
            c["dropped"] += 1
            return
        try:
            msgs = parse_osc(data)
        except (OscError, struct.error):
            c["malformed"] += 1
            return
        b[0] = max(-RATES["osc"][1], b[0] - len(msgs))   # (parsing is what costs; never below -burst: back within 0.2 s)
        held = self.held["osc"]
        for addr, args in msgs:
            c["messages"] += 1
            self.recent.append({"t": round(now, 3), "from": ip, "address": addr, "args": [_show(a) for a in args[:8]]})
            if not (addr.startswith(FIXED) or addr in self.want_osc or self.learning):
                c["unbound"] += 1
            elif b[0] >= 0 and not held:
                self.sink(("osc", addr, args, ip))
            else:                                        # past the budget: the latest per address waits
                self._hold("osc", addr, (args, ip))

    def _artnet(self, data, ip):
        p = parse_artnet(data)
        c = self.counts["artnet"]
        if p is None:
            c["malformed"] += 1
        elif p[0] == "dmx":
            c["dmx"] += 1
            self._dmx("artnet", p[1], p[3], ip)
        elif p[0] == "timecode":
            c["timecode"] += 1
            self.timecode = (*p[1:], time.time())
            try:
                import timecode                          # (timecode.py: the hub shows can follow)
                timecode.HUB.feed("artnet", *p[1:])
            except ImportError:
                pass
        else:
            c["ignored"] += 1

    def _sacn(self, data, ip):
        p = parse_sacn(data)
        c = self.counts["sacn"]
        if p is None:
            c["malformed"] += 1
            return
        if p == "skip" or (self.own_cid is not None and p["cid"] == self.own_cid):
            c["ignored"] += 1
            return
        u = p["universe"]
        if u not in self.conf["sacn"]["universes"]:
            c["ignored"] += 1
            return
        now = self.clock()
        srcs = self.sources.setdefault(u, {})
        for cid in [k for k, s in srcs.items() if now - s["at"] > SACN_TIMEOUT]:
            del srcs[cid]
        cid = p["cid"]
        if p["options"] & 0x40:                          # stream terminated: that source is gone now
            srcs.pop(cid, None)
            return
        s = srcs.get(cid)
        if s is not None:
            d = ((p["seq"] - s["seq"] + 128) & 0xFF) - 128
            if -20 < d <= 0:                             # (E1.31 6.7.2: out of order or a duplicate)
                c["late"] += 1
                return
        elif len(srcs) >= MAX_SOURCES:
            c["ignored"] += 1
            return
        srcs[cid] = {"priority": p["priority"], "at": now, "seq": p["seq"], "name": p["name"], "ip": ip, "data": p["data"]}
        top = max(x["priority"] for x in srcs.values())
        if p["priority"] < top:
            c["lower"] += 1                              # a source of higher priority is sending this universe
            return
        c["dmx"] += 1
        same = [x["data"] for x in srcs.values() if x["priority"] == top]
        data = p["data"] if len(same) == 1 else _htp(same)   # (equal priority: the highest level per channel wins)
        self._dmx("sacn", u, data, ip)

    def _dmx(self, proto, u, data, ip):
        if u not in self.want_dmx and not self.learning:
            return                                       # (a universe no control uses: nothing kept about it, no cost)
        b = self._refill(proto)
        if b[0] < 0 or self.held[proto]:                 # past the budget: the latest frame per universe waits (unpaid:
            self._hold(proto, u, (data, ip))             # only what is handed on costs, so the bucket always recovers)
            return
        b[0] -= 1
        self._dmx_now(proto, u, data, ip)

    def _dmx_now(self, proto, u, data, ip):
        now, wall = self.clock(), time.time()
        fresh = now - self.seen_at.get((proto, u), -1e9) > FRESH_AFTER
        self.seen_at[(proto, u)] = now
        for ch in self.want_dmx.get(u, ()):
            if ch > len(data):
                continue                                 # (a short packet: channels past its end are left as they are)
            v = data[ch - 1]
            old = self.values.get((u, ch))
            first = fresh or old is None
            self.values[(u, ch)] = (v, wall, proto, ip)
            if first or old[0] != v:
                self.sink(("dmx", proto, u, ch, v, first, ip))
        if self.learning:
            base = self.learn_base.get((proto, u))
            if base is None:
                self.learn_base[(proto, u)] = bytes(data)
                return
            for i in range(min(len(base), len(data))):
                if abs(data[i] - base[i]) >= LEARN_STEP:
                    self.learning = False
                    self.sink(("learn-dmx", proto, u, i + 1, data[i], ip))
                    break

    def _refill(self, kind):
        """(Under the lock) the input's token bucket, refilled for the time since: [tokens, at]."""
        rate, burst = RATES[kind]
        b, now = self._bucket[kind], self.clock()
        b[0] = burst if b[1] is None else max(-burst, min(burst, b[0] + (now - b[1]) * rate))   # (never below -burst)
        b[1] = now
        return b

    def _hold(self, kind, key, val):
        """(Under the lock) past the budget: keep the latest value per key, in the order keys last changed."""
        held, c = self.held[kind], self.counts[kind]
        if held.pop(key, None) is not None:
            c["merged"] += 1                             # (replaced by a newer one before it was handed on)
        elif len(held) >= HELD_MAX:
            del held[next(iter(held))]
            c["dropped"] += 1
        held[key] = val

    def flush(self):
        """Hand on what waits past the budget as the buckets refill (the thread, after each batch; tests)."""
        with self.lock:
            for kind in KINDS:
                if self.held[kind]:
                    self._flush(kind)

    def _flush(self, kind):
        held, b = self.held[kind], self._refill(kind)
        while held and b[0] >= 0:
            key = next(iter(held))
            val = held.pop(key)
            if kind == "osc":                            # (OSC was paid for when it was read)
                self.sink(("osc", key, val[0], val[1]))
            else:
                self._dmx_now(kind, key, val[0], val[1])
                b[0] -= 1

    # -- for the site
    def status(self):
        """GET /api/inputs: per input its settings, state ("off" | "listening" | "error") and counters, the last OSC
        messages, the last Art-Net timecode and the sACN sources."""
        now, mono = time.time(), self.clock()
        with self.lock:
            out = {"project": self.project, "bind": self.bind}
            for k in KINDS:
                on = self.conf[k]["on"]
                st = "listening" if k in self.socks else "error" if on and k in self.errors else "off"
                last = self.last.get(k)
                out[k] = {**self.conf[k], "state": st, "error": self.errors.get(k) if on else None,
                          "port": self.socks[k][1] if k in self.socks else (self.conf["osc"]["port"] if k == "osc" else self.ports[k]),
                          "counts": dict(self.counts[k]),
                          "last_from": last[0] if last else None,
                          "last_age": round(max(0.0, now - last[1]), 2) if last else None}
            out["osc"]["recent"] = list(self.recent)
            tc = self.timecode
            out["artnet"]["timecode"] = ({"code": "%02d:%02d:%02d:%02d" % tc[:4], "fps": tc[4],
                                          "age": round(max(0.0, now - tc[5]), 2)} if tc else None)
            out["sacn"]["sources"] = {str(u): [{"name": s["name"], "priority": s["priority"], "ip": s["ip"]}
                                               for s in srcs.values() if mono - s["at"] <= SACN_TIMEOUT]
                                      for u, srcs in self.sources.items()}
            out["dmx"] = {f"{u}:{ch}": {"value": v, "age": round(max(0.0, now - t), 2), "protocol": p}
                          for (u, ch), (v, t, p, _) in self.values.items()}
        return out

    def listening(self):
        with self.lock:
            return sorted(self.socks)

    def shutdown(self):
        with self.lock:
            self._running = False
            for kind in list(self.socks):
                self._close(kind)


def _htp(frames):
    """Highest takes precedence, per channel, over DMX frames of different lengths."""
    n = max(len(f) for f in frames)
    return bytes(max(f[i] if i < len(f) else 0 for f in frames) for i in range(n))


def _show(a):
    """An OSC argument as Inputs lists it."""
    if isinstance(a, float):
        return round(a, 4)
    if isinstance(a, (bytes, bytearray)):
        return f"<{len(a)} bytes>"
    if isinstance(a, str):
        return a[:64]
    return a


def _in_use(e):
    return getattr(e, "winerror", None) in (10048, 10013) or getattr(e, "errno", None) in (98, 48, 10048)


def _mreq(u, iface):
    return socket.inet_aton(f"239.255.{u >> 8}.{u & 255}") + socket.inet_aton(iface)


def _interfaces(bind):
    """The IPv4 interfaces to join sACN groups on: the bound one, or every private address this computer has (the
    default route's first), else any."""
    if bind not in ("", "0.0.0.0"):
        return [bind]
    out = []
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
            probe.connect(("10.255.255.255", 1))         # (no packet is sent; as outputs.py does)
            out.append(probe.getsockname()[0])
    except OSError:
        pass
    try:
        out += socket.gethostbyname_ex(socket.gethostname())[2]
    except OSError:
        pass
    out = [ip for ip in dict.fromkeys(out) if allowed(ip) and not ip.startswith("127.")]
    return out or ["0.0.0.0"]
