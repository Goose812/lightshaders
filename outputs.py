"""Outputs: what Lightshaders sends besides WLED's DDP frames (docs/outputs.md).

- Pixel controllers and DMX fixtures over Art-Net and sACN (E1.31): devices with a "protocol" in devices.json.
- OSC messages (the beat, the show's cues, control values, each group's colour, the state) to other software.
- Cue messages to MIDI outputs (the MIDI side is in controls.py).
- Power switches (Shelly, Tasmota, plain HTTP) that cut the LED supplies while the lights are dark.
- Power budgets: the LEDs of a group, or the room, never ask their supply for more than it can give.

Everything but the devices is in a project's outputs.json (the office's mapping/outputs.json, only once someone
saves an output). Only the project on the lights sends. The engine's render thread calls Outputs.frame() once a
frame: it limits the frame (budgets, a supply warming up) and hands it over. Packets leave from a thread of their
own ("outputs"), names are looked up and switches are called on others, so nothing on the network can hold up a
frame. Without outputs (the office) Outputs.plan is None: no thread, no socket, and not a byte changes.

Addresses: only private, loopback and link-local IPv4 addresses, names that lead to one (checked at every
lookup; packets go to the address that was checked, never to the name), and sACN's own multicast groups.
"""

import collections
import hashlib
import http.client
import ipaddress
import functools
import json
import re
import socket
import struct
import threading
import time
import unicodedata
import uuid
from urllib.parse import quote, urlsplit

import numpy as np

import projects
import usbdmx
from projects import ProjectError
from scenes import GAMMA, to_leds

PROTOCOLS = ("artnet", "sacn", "usbdmx")         # usbdmx: one universe out of a USB interface (usbdmx.py)
LABELS = {"artnet": "Art-Net", "sacn": "sACN", "usbdmx": "USB DMX"}
PIXELS = ("RGB", "RBG", "GRB", "GBR", "BRG", "BGR", "RGBW", "GRBW", "DRGB", "DRGBW")
UNIVERSES = {"artnet": (0, 32767), "sacn": (1, 63999), "usbdmx": (0, 0)}
PORTS = {"artnet": 6454, "sacn": 5568}
NET_KEYS = ("protocol", "ip", "universe", "channel", "pixel", "footprint", "priority", "fixture", "address_dropped",
            "universes", "width", "port", "kind")
FIELDS = NET_KEYS[:8] + ("port", "kind")         # what a POST or PATCH of a network device may set
SOURCE_NAME = "Room Lights"                      # sACN's source name
SEND = ("beat", "show", "controls", "groups", "state")
KINDS = ("shelly1", "shelly2", "tasmota", "http")
MAX_OSC, MAX_CUES, MAX_POWER, MAX_BUDGET = 16, 32, 16, 32
MAX_JSON = 64 * 1024                             # bytes: a project's outputs, unknown keys included
MAX_URL = 500
OSC_RATE = 200                                   # messages to one target in any second ...
OSC_VALUES, OSC_BURST = 170, 8                   # ... values that change, spread over the second, leave room for beats and cues
OSC_GROUPS = 160                                 # ... and the group colours leave more
OSC_WINDOW = 1.05                                # s (a little over one, for packets that bunch up on the way)
GROUP_RATE = 20                                  # rounds of group colours per second
GROUP_GAP = 0.045                                # s between two rounds (every other frame at 40 fps)
SWITCH_GAP = 60.0                                # s from a switch's last change to an Off (a press in Outputs excepted) ...
ON_GAP = 5.0                                     # ... and from an Off to the next On: one cycle a minute, never long in the dark
RETRY = (10.0, 30.0, 60.0)                       # s after a failed call, then every 60 s
PRESS_TRIES = 4                                  # calls for one press of Switch on / off, then it is forgotten
LEAVE_TRIES = 30                                 # calls for a switch whose project left the lights
HOLD_MAX = 5.0                                   # s: the lights wait at most this long, dark, for a switch's answer
FADE_IN = 1.0                                    # s, after the warm-up
CALM = 1.0                                       # s: a budget waits this long after a peak ...
RELEASE = 1.0                                    # ... and then lets the brightness back up over this
CAP = 51                                         # the most an LED gets (of 255) while the budgets can't be read: 20 %
MAX_UNIVERSES = 256                              # per project (1 Mbit/s each, and multicast goes to everyone)
GOODBYE = 0.025                                  # s between the last packets of a universe
HTTP_TIMEOUT, HTTP_TOTAL, HTTP_BYTES = 3.0, 6.0, 16 * 1024
LOOKUP_OK, LOOKUP_FAILED, LOOKUP_KEEP = 60.0, 10.0, 600.0     # s: look a name up again; keep one that stopped answering
ID_RE = re.compile(r"^(?!\.+\Z)[A-Za-z0-9_.:-]{1,60}\Z")
NAME_RE = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.local)?", re.I)
LOCAL_NETS = [ipaddress.IPv4Network(n) for n in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.0/8",
                                                 "169.254.0.0/16")]
SACN_NET = ipaddress.IPv4Network("239.255.0.0/16")


# ------------------------------------------------------------------ addresses ----
def is_ip(host):
    try:
        ipaddress.IPv4Address(host)
        return True
    except ValueError:
        return False


def allowed_ip(ip):
    """A private, loopback or link-local IPv4 address of one host (never a broadcast or network address)."""
    if not is_ip(ip):
        return False
    a = ipaddress.IPv4Address(ip)
    return any(a in n for n in LOCAL_NETS) and a.packed[3] not in (0, 255)


def is_sacn_group(ip):
    return is_ip(ip) and ipaddress.IPv4Address(ip) in SACN_NET


def clean_host(host, what):
    """An address as typed: an IPv4 address on the local network, or a name ("kitchen-node.local", "studio-pc").
    Names are looked up when something is sent, and refused then if they lead off the local network."""
    if not isinstance(host, str) or not host.strip():
        raise ProjectError(f"{what}: give its address, like 192.168.1.60 or node.local.")
    h = host.strip()
    if is_ip(h):
        if not allowed_ip(h):
            raise ProjectError(f"{what}: {h} isn't the address of a device on the local network "
                               "(192.168.x.x, 10.x.x.x, 172.16-31.x.x, 169.254.x.x or 127.0.0.1).")
        return h
    # (only digits, or 0x...: the system would read it as an address in another notation)
    if not NAME_RE.fullmatch(h) or not re.search("[A-Za-z]", h) or re.fullmatch(r"0[xX][0-9a-fA-F]*", h):
        raise ProjectError(f"{what}: the address must be one on the local network, like 192.168.1.60, or a name "
                           "like node.local.")
    return h.lower()


def clean_url(url, what):
    """An http switch's address: http://, a host on the local network, no user name or password."""
    if not isinstance(url, str) or not url.strip():
        raise ProjectError(f"{what}: give two addresses (http://...), one that switches on and one that switches off.")
    u = url.strip()
    if len(u) > MAX_URL or not all(33 <= ord(c) < 127 for c in u) or "\\" in u:
        raise ProjectError(f"{what}: an http address has no spaces or special letters and at most {MAX_URL} characters.")
    try:
        p = urlsplit(u)
        port = p.port
    except ValueError:
        raise ProjectError(f"{what}: that http address can't be read.") from None
    if p.scheme.lower() != "http":
        raise ProjectError(f"{what}: the address must start with http://.")
    if "@" in p.netloc:
        raise ProjectError(f"{what}: no user name or password in the address.")
    if port == 0:
        raise ProjectError(f"{what}: the port must be 1 to 65535.")
    host = clean_host(p.hostname, what)
    return f"http://{host}{f':{port}' if port else ''}{p.path or '/'}{'?' + p.query if p.query else ''}"


class Names:
    """Names -> addresses, off the render thread. get() never blocks: it gives what is known now and has the name
    looked up again in the background. Only an allowed address is ever given out, and a name whose answer
    changes to another network stops working with that lookup."""

    def __init__(self, lookup=None, clock=time.monotonic):
        self.lookup = lookup or self._system
        self.clock = clock
        self.lock = threading.Lock()
        self.known = {}                          # name -> {"ip", "error", "at" (last lookup), "good" (last found), "busy"}

    @staticmethod
    def _system(name):
        return [r[4][0] for r in socket.getaddrinfo(name, None, socket.AF_INET, socket.SOCK_DGRAM)]

    def _entry(self, host):
        return self.known.setdefault(host, {"ip": None, "error": None, "at": None, "good": None, "busy": False})

    def resolve(self, host):
        """(address or None, error), looked up now: for worker threads."""
        if is_ip(host):
            return (host, None) if allowed_ip(host) else (None, f"{host} isn't on the local network.")
        try:
            found = list(self.lookup(host))
        except (OSError, UnicodeError):
            found = []
        with self.lock:
            now = self.clock()
            for h in [h for h, e in self.known.items() if e["at"] is not None and now - e["at"] > 3600]:
                del self.known[h]                # (one in use is looked up every minute)
            e = self._entry(host)
            ok = [ip for ip in found if allowed_ip(ip)]
            if ok:
                e.update(ip=e["ip"] if e["ip"] in ok else ok[0], error=None, good=now)
            elif found:
                e.update(ip=None, error=f"{host} leads to {found[0]}, which isn't on the local network: nothing is sent.")
            elif e["ip"] is None or now - e["good"] > LOOKUP_KEEP:     # (a name that drops out for a moment is kept)
                e.update(ip=None, error=f"{host} wasn't found on the network.")
            e.update(at=now, busy=False)
            return e["ip"], e["error"]

    def get(self, host):
        """(address or None, error) without waiting."""
        if is_ip(host):
            return self.resolve(host)
        with self.lock:
            e = self._entry(host)
            if not e["busy"] and (e["at"] is None or self.clock() - e["at"] > (LOOKUP_OK if e["ip"] else LOOKUP_FAILED)):
                e["busy"] = True
                threading.Thread(target=self.resolve, args=(host,), daemon=True, name="lookup").start()
            return e["ip"], e["error"]


# ------------------------------------------------------------------ the sender ----
class Sender:
    """The way out for Art-Net, sACN, OSC and HTTP. Checks every address once more before anything leaves."""

    sandbox = False

    def __init__(self, names=None, usb=None):
        self.names = names or Names()
        self.usb = usb or usbdmx.Hub()           # (USB DMX interfaces: nothing is loaded or opened before one is used)
        self.lock = threading.Lock()
        self.sock = None
        self.ok = set()                          # addresses that passed the check
        self.multicast_at = None

    def _socket(self):
        with self.lock:
            if self.sock is None:                # (never bound by us and never read: nothing listens)
                s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
                s.setblocking(False)
                s.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, 1 << 20)     # a frame of 118 universes at once
                s.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 1)
                self.sock = s
            return self.sock

    def udp(self, kind, data, addr, what=""):
        """One datagram (kind: artnet, sacn or osc) to (ip, port). Raises OSError (BlockingIOError: dropped, the
        network is too busy)."""
        ip = addr[0]
        group = kind == "sacn" and is_sacn_group(ip)
        if ip not in self.ok:
            if not (group or allowed_ip(ip)):
                raise OSError(f"{ip} isn't on the local network")
            if len(self.ok) > 4096:
                self.ok.clear()
            if not group:
                self.ok.add(ip)
        s = self._socket()
        if group:
            self._interface(s)
        try:
            s.sendto(data, addr)
        except ConnectionResetError:             # (Windows: nobody listened to the packet before this one)
            s.sendto(data, addr)

    def _interface(self, s):
        """Multicast leaves on the network with the default route (not a VPN's), looked up once a minute."""
        now = time.monotonic()
        if self.multicast_at is not None and now - self.multicast_at < 60:
            return
        self.multicast_at = now
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
                probe.connect(("10.255.255.255", 1))                # (no packet is sent; as discovery.py does)
                s.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton(probe.getsockname()[0]))
        except OSError:
            pass

    def http(self, url):
        """GET -> (status, body) from the address that was checked: no proxy, no redirects, at most HTTP_TOTAL s
        once connected. Raises OSError."""
        p = urlsplit(url)
        ip, error = self.names.resolve(p.hostname)
        if ip is None:
            raise OSError(error)
        conn = http.client.HTTPConnection(ip, p.port or 80, timeout=HTTP_TIMEOUT)
        timer = None
        try:
            conn.connect()
            sock = conn.sock

            def cut():                           # an answer that drips in byte by byte
                try:
                    sock.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
            timer = threading.Timer(HTTP_TOTAL, cut)
            timer.daemon = True
            timer.start()
            conn.putrequest("GET", f"{p.path or '/'}{'?' + p.query if p.query else ''}", skip_host=True,
                            skip_accept_encoding=True)
            conn.putheader("Host", p.netloc)
            conn.putheader("Connection", "close")
            conn.endheaders()
            r = conn.getresponse()
            return r.status, r.read(HTTP_BYTES)
        except http.client.HTTPException as e:
            raise OSError(f"not an HTTP answer ({type(e).__name__})") from None
        finally:
            if timer is not None:
                timer.cancel()
            conn.close()

    def midi(self, port, data):
        """controls.py sent this to a MIDI output (the recorder keeps it)."""

    def close(self):
        self.usb.shutdown()                      # (each USB interface sends its last, dark frames and is closed)
        with self.lock:
            if self.sock is not None:
                self.sock.close()
                self.sock = None


class Recorder(Sender):
    """The sandbox's sender: nothing leaves the computer, not even a name lookup. It keeps what would have been sent
    (GET /api/outputs/sent): the last 1000 pixel packets, the last 1000 OSC messages and the last 1000 of everything
    else. Switches answer as real ones do, so the whole flow can be tried. USB DMX goes to the fake backend, always
    (usbdmx.fake_backend): what its interfaces are given is kept here too, so no real USB device is ever opened."""

    sandbox = True
    PIXELS = ("ddp", "artnet", "sacn", "usbdmx")

    def __init__(self):
        super().__init__(names=self, usb=usbdmx.Hub(usbdmx.fake_backend(self._usb_sent)))
        self.rings = tuple(collections.deque(maxlen=1000) for _ in range(3))
        self.counts = {k: 0 for k in ("ddp", "artnet", "sacn", "usbdmx", "osc", "http", "midi")}
        self.relays = {}

    def _usb_sent(self, port, data):             # (the fake interfaces' threads: the bytes on the wire, or to the widget)
        self._keep("usbdmx", port, "USB DMX, Enttec Pro packet (label 6)" if data[:1] == b"\x7e" else
                   "USB DMX, Open DMX frame (start code 0)", data)

    def get(self, host):                         # (Names' interface: a name stands for itself)
        return host, None

    def resolve(self, host):
        return host, None

    def _keep(self, kind, to, what, data):
        self.counts[kind] += 1
        self.rings[0 if kind in self.PIXELS else 1 if kind == "osc" else 2].append((time.time(), kind, to, what, bytes(data)))

    def udp(self, kind, data, addr, what=""):
        ip = addr[0]
        if not (allowed_ip(ip) or (kind == "sacn" and is_sacn_group(ip)) or (not is_ip(ip) and NAME_RE.fullmatch(ip))):
            raise OSError(f"{ip} isn't on the local network")
        self._keep(kind, f"{ip}:{addr[1]}", what, data)

    def sendto(self, data, addr):                # (as the engine's DDP socket)
        self._keep("ddp", f"{addr[0]}:{addr[1]}", f"DDP, from byte {struct.unpack('>I', data[4:8])[0]}", data)
        return len(data)

    def http(self, url):
        p, low = urlsplit(url), url.lower()
        self._keep("http", p.netloc, f"GET {url}", b"")
        ch = re.search(r"(?:relay/|id=|power)(\d)", low)
        key = (p.netloc, ch and ch[1])
        was = self.relays.get(key, False)
        if re.search(r"turn=on|on=true|%20on\b", low):
            self.relays[key] = True
        elif re.search(r"turn=off|on=false|%20off\b", low):
            self.relays[key] = False
        now = self.relays.get(key, False)
        return 200, json.dumps({"ison": now, "output": now, "was_on": was, "POWER": "ON" if now else "OFF"}).encode()

    def midi(self, port, data):
        self._keep("midi", port, " ".join(f"{b:02x}" for b in data), data)

    def sent(self, limit=200, kind=None):
        rows = sorted((r for ring in self.rings for r in list(ring) if kind is None or r[1] == kind), key=lambda r: r[0])
        out, full = [], collections.Counter()
        for at, k, to, what, data in reversed(rows[max(0, len(rows) - limit):]):
            row = {"at": round(at, 3), "kind": k if k in ("http", "midi") else "usb" if k == "usbdmx" else "udp", "proto": k,
                   "to": to, "what": what, **({"bytes": data[:64].hex()} if data else {}), "size": len(data)}
            if k in PROTOCOLS:                       # (the channel values of each universe's two newest packets)
                row["universe"] = 0 if k == "usbdmx" else data[14] | data[15] << 8 if k == "artnet" else data[113] << 8 | data[114]
                full[to, row["universe"]] += 1
                if full[to, row["universe"]] <= 2:   # (USB: after the start code; an Enttec packet's 4-byte header too)
                    at_ = (5 if data[:1] == b"\x7e" else 1) if k == "usbdmx" else 18 if k == "artnet" else 126
                    row["dmx"] = data[at_:at_ + 512].hex()
            out.append(row)
        return {"sent": out[::-1], "counts": dict(self.counts)}


class Rate:
    """Events per second, over the last full second."""

    def __init__(self, clock=time.monotonic):
        self.clock, self.bins = clock, collections.deque(maxlen=6)     # quarters of a second

    def add(self, n=1):
        k = int(self.clock() * 4)
        if self.bins and self.bins[-1][0] == k:
            self.bins[-1][1] += n
        else:
            self.bins.append([k, n])

    def get(self):
        k = int(self.clock() * 4)
        return sum(n for b, n in list(self.bins) if k - 4 <= b < k)


# ------------------------------------------------------------------ pixel controllers ----
def clean_network(d, name, strips):
    """The fields of an Art-Net, sACN or USB DMX device (devices.json), checked; a fixture's (its universe by id, its
    first channel and its profile) in the form of phase 14a, and still in the form of phases 9-13 (its own protocol,
    address and universe number: migrate_fixtures moves those to universes)."""
    what = f"{'Fixture' if d.get('fixture') is not None else 'Device'} “{name}”"
    proto, pixel = d.get("protocol"), d.get("pixel")
    if is_fixture(d):
        uid = d.get("universe")
        if not isinstance(uid, str) or not U_ID_RE.fullmatch(uid):
            raise ProjectError(f"{what}: give the fixture's universe (its id, u-…).")
        out = {"universe": uid, "channel": _whole(d.get("channel"), f"{what}: the first channel", 1, 512, 1),
               "fixture": clean_fixture(d["fixture"], what)}
        n = out["fixture"]["cells"]
        if list(strips) != [n]:
            raise ProjectError(f"{what}: a fixture is one strip of {n} LED{'s' if n > 1 else ''} (its cells).")
        if out["channel"] + width(out) - 1 > 512:
            raise ProjectError(f"{what}: its {width(out)} channels don't fit from channel {out['channel']} to 512. Start at "
                               f"channel {513 - width(out)} or lower.")
        note = clean_qlcplus(d.get("qlcplus"))
        if note:
            out["qlcplus"] = note
        return out
    if not isinstance(proto, str) or proto not in PROTOCOLS:
        raise ProjectError(f"{what}: protocol must be \"artnet\", \"sacn\" or \"usbdmx\".")
    lo, hi = UNIVERSES[proto]
    if proto == "usbdmx":                        # one universe out of a USB interface: its port in place of an address
        out = {"protocol": proto, **_usb_fields(d, what), "universe": 0}
    else:
        out = {"protocol": proto, "ip": clean_host(d["ip"], what) if d.get("ip") not in (None, "") else None,
               "universe": _whole(d.get("universe"), f"{what}: the {LABELS[proto]} universe", lo, hi, lo)}
    out["channel"] = _whole(d.get("channel"), f"{what}: the first channel", 1, 512, 1)
    if d.get("fixture") is not None:             # a DMX fixture with a channel profile: no pixel or footprint
        out["fixture"] = clean_fixture(d["fixture"], what)
        if list(strips) != [out["fixture"]["cells"]]:
            n = out["fixture"]["cells"]
            raise ProjectError(f"{what}: a fixture is one strip of {n} LED{'s' if n > 1 else ''} (its cells).")
    else:
        pixel = "RGB" if pixel is None else pixel
        if not isinstance(pixel, str) or pixel not in PIXELS:
            raise ProjectError(f"{what}: pixel must be one of {', '.join(PIXELS)}.")
        out.update(pixel=pixel, footprint=_whole(d.get("footprint"), f"{what}: channels per pixel (footprint) for {pixel}",
                                                 len(pixel), 512, len(pixel)))
    if proto != "usbdmx":                        # (a USB interface has no priority)
        out["priority"] = _whole(d.get("priority"), f"{what}: the sACN priority" if out["protocol"] == "sacn" else
                                 f"{what}: the priority (only sACN uses it)", 1, 200, 100)
    if not sum(strips):
        raise ProjectError(f"{what}: give at least one strip.")
    if "fixture" in out and out["channel"] + width(out) - 1 > 512:
        raise ProjectError(f"{what}: its {width(out)} channels don't fit from channel {out['channel']} to 512. Start at "
                           f"channel {513 - width(out)} or lower.")
    last = universe_range(out, sum(strips))[1]
    if last > hi and proto == "usbdmx":
        raise ProjectError(f"{what}: its pixels need {last + 1} universes, but a USB DMX interface sends one (512 "
                           "channels).")
    if last > hi:
        raise ProjectError(f"{what}: its pixels run on to universe {last}, but {LABELS[proto]} ends at {hi}.")
    if d.get("address_dropped") is True and host_of(out) is None:
        out["address_dropped"] = True            # imported: nothing is sent until someone sets the address
    return out


def clean_qlcplus(note):
    """A fixture's note from a QLC+ import (tools/qxw_import.py): its QLC+ id, manufacturer, model and mode, and
    "choose_profile": true when it was a Generic fixture with no matching profile (every channel held at 0 until
    someone chooses one). Kept as far as it reads; anything else is dropped (never an error)."""
    if not isinstance(note, dict):
        return None
    out = {}
    if type(note.get("id")) is int and 0 <= note["id"] < 1 << 31:
        out["id"] = note["id"]
    for k in ("manufacturer", "model", "mode"):
        if isinstance(note.get(k), str) and len(note[k]) <= 200:
            out[k] = note[k]
    if note.get("choose_profile") is True:
        out["choose_profile"] = True
    return out or None


def _usb_fields(d, what):
    """A USB DMX device's {"port", "kind"}, checked; its universe must be 0 or left out (it sends one)."""
    kind = "opendmx" if d.get("kind") in (None, "") else d["kind"]
    if not isinstance(kind, str) or kind not in usbdmx.KINDS:
        raise ProjectError(f"{what}: kind must be \"opendmx\" (an FTDI interface such as the SH-RS09B) or \"enttec\" "
                           "(an Enttec DMX USB Pro or compatible).")
    if d.get("universe") not in (None, 0) or isinstance(d.get("universe"), bool):
        raise ProjectError(f"{what}: a USB DMX interface sends one universe, 0.")
    try:
        port = usbdmx.clean_port(d["port"], kind, what) if d.get("port") not in (None, "") else None
    except ValueError as e:
        raise ProjectError(str(e)) from None
    return {"port": port, "kind": kind}


is_network = projects.is_network


def host_of(d):
    """Where a device's universes go: its address (None: none, or sACN multicast), or a USB DMX interface's port."""
    return d.get("port") if d.get("protocol") == "usbdmx" else d.get("ip")


def drop_address(d):
    """A network device for an export or import: its address belongs to another network. An sACN device without one
    sends to multicast, so it is marked too: an imported project never sends on its own. A USB DMX device's port
    belongs to another computer's interface: it is dropped the same way, so an imported project opens no device."""
    if d.get("protocol") == "usbdmx":
        return {**d, "port": None, "address_dropped": True}
    return {**d, "ip": None, "address_dropped": True}


def spread(n, channel, footprint):
    """Pixels 0..n-1 -> (universe, counted from the device's first; first channel, counted from 0). A pixel never
    straddles two universes: one that doesn't fit moves to the next."""
    first, per = (513 - channel) // footprint, 512 // footprint
    i = np.arange(n)
    return (np.where(i < first, 0, 1 + (i - first) // per),
            np.where(i < first, channel - 1 + i * footprint, (i - first) % per * footprint))


def width(d):
    """Channels per pixel: the footprint, or all of a fixture's channels (a fixture is one block, however many cells)."""
    return len(fixture_layout(d["fixture"])) if d.get("fixture") else d["footprint"]


def units(d, n):
    """Blocks of width(d) channels for a device with n LEDs: a fixture is one."""
    return 1 if d.get("fixture") else n


def universe_range(d, n):
    """[first, last] universe of a network device with n pixels."""
    u = spread(units(d, n), d["channel"], width(d))[0]
    return [d["universe"] + int(u[0]), d["universe"] + int(u[-1])]


def universe_keys(d):
    """The universes a network device sends, as {(protocol, address, universe)}: devices that share one count it once."""
    first, last = universe_range(d, sum(d["strips"]))
    return {(d["protocol"], host_of(d), u) for u in range(first, last + 1)}


def count_universes(devices, universes=()):
    """The (protocol, address, universe) a project sends to: its pixel controllers' and its universes' outputs."""
    used = {output_key(o) for u in universes or () for o in u["outputs"]}
    for d in devices:
        if is_network(d) and not is_fixture(d):
            try:
                used |= universe_keys({**d, **clean_network(d, d.get("name"), d["strips"])})
            except (ProjectError, TypeError, KeyError):              # (changed by hand: nothing is sent for it)
                pass
    return len(used)


def check_universes(old, new, old_universes=(), new_universes=()):
    """A project can't grow past MAX_UNIVERSES (a footprint of 512 typed by mistake is a universe per pixel)."""
    n = count_universes(new, new_universes)
    if n > MAX_UNIVERSES and n > count_universes(old, old_universes):
        raise ProjectError(f"That would be {n} universes: at most {MAX_UNIVERSES} in a project. Check the channels per "
                           "pixel and the number of pixels.")


def check_first(d):
    """A first channel with no room for one pixel would quietly move every pixel to the next universe."""
    if 513 - d["channel"] < width(d):
        raise ProjectError(f"Device “{d['name']}”: no pixel of {width(d)} channels fits from channel {d['channel']} "
                           f"to 512. Start at channel {513 - width(d)} or lower.")


def channels(px, pixel):
    """(n, 3) RGB bytes -> (n, channels) in the pixel's own order. W is the white part, taken out of the colour; D
    is a fixture's dimmer, always full (the brightness is in the colours, as for every other pixel)."""
    src = {"R": px[:, 0], "G": px[:, 1], "B": px[:, 2], "D": 255}
    if "W" in pixel:
        w = px.min(axis=1)
        src = {"R": px[:, 0] - w, "G": px[:, 1] - w, "B": px[:, 2] - w, "W": w, "D": 255}
    out = np.empty((len(px), len(pixel)), np.uint8)
    for k, c in enumerate(pixel):
        out[:, k] = src[c]
    return out


# ------------------------------------------------------------------ DMX fixtures with a channel profile ----
# A fixture is a device with "fixture": {"profile", "channels", "cells", "values"?}, a "universe" (the id of an entry of
# universes.json) and a first "channel" (docs/outputs.md "DMX fixtures"). Its channels are listed in DMX order, each:
# - a level the effect drives: "dimmer", a colour, or "fine:<level>" (the low byte of a 16-bit one);
# - a fixed value: {"fixed": 0..255, "name"};
# - an attribute: {"attr", "name"?, "home"?, "ranges"?}, or {"attr", "fine": true} for its low byte. The effect drives
#   "dimmer", "shutter" and (without colour channels) "color_wheel"; every other attribute holds the fixture's own value
#   ("values") or the profile's home value.
# With cells (an LED bar), the colour channels repeat once per cell and the fixture is a strip of that many LEDs; the
# dimmer, the fixed values and the attributes are there once (a fixture without colour channels, a dimmer pack or a
# white-only bar, repeats its "dimmer" per cell instead). The conversion is in levels() and Fixture.
COLOURS = ("red", "green", "blue", "white", "amber", "uv", "cyan", "magenta", "yellow")
LEVELS = ("dimmer",) + COLOURS
DRIVEN = ("dimmer", "shutter", "color_wheel")    # attributes the effect drives (color_wheel: without colour channels)
HELD = ("pan", "tilt", "pan_tilt_speed", "color_wheel2", "gobo", "gobo2", "gobo_rotation", "zoom", "focus", "iris",
        "prism", "prism_rotation", "frost", "effect", "effect_speed", "fog", "control")
HOME_ONLY = ("control", "fog")                   # always their home value: a fixture's own values can't set them
ATTRS = DRIVEN + HELD
ATTR_LABELS = {"dimmer": "Dimmer", "shutter": "Shutter", "color_wheel": "Colour wheel", "pan": "Pan", "tilt": "Tilt",
               "pan_tilt_speed": "Pan/tilt speed", "color_wheel2": "Colour wheel 2", "gobo": "Gobo wheel",
               "gobo2": "Gobo wheel 2", "gobo_rotation": "Gobo rotation", "zoom": "Zoom", "focus": "Focus", "iris": "Iris",
               "prism": "Prism", "prism_rotation": "Prism rotation", "frost": "Frost", "effect": "Effect",
               "effect_speed": "Effect speed", "fog": "Fog", "control": "Control"}
RANGE_KINDS = ("dimmer", "open", "closed", "strobe", "slot", "rotate", "off", "none", "other")
HOME_KINDS = ("open", "slot", "off", "none")     # the default home value: the start of the first such range
WHEELS = ("color_wheel", "color_wheel2")
MAX_RANGES = 64                                  # per channel
WHEEL_MARGIN = 0.15                              # a colour wheel moves only to a slot this much closer (normalised RGB) ...
WHEEL_GAP = 1.0                                  # ... decided over this many seconds, at most one move in them ...
WHEEL_GAP_CALM = 3.0                             # (... or this many while the project's Calm is on) ...
WHEEL_LIT = 0.1                                  # ... from the frames where the fixture is at least this bright:
WHEEL_LIT_OUT = WHEEL_LIT ** GAMMA               # (the level as the eye sees it, 0.1; the frame's values are gamma'd)
WHEEL_SETTLE = 0.25                              # s: from its home value and after a long dark, in place of the gap;
#                                                  and the least lit time any other move is decided from ...
WHEEL_LEAD = 2                                   # ... to a slot nearest for more than this many times as long as its own
WHEEL_STEP = 0.1                                 # s: the most one frame counts for (after a stall)
COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}\Z")
STROBE = {"fixed": 0, "name": "Strobe"}          # (0 is "open", no strobe, on generic fixtures)


def _slots(*names):
    """Wheel ranges of 16 values each from 0, as (name, colour or None)."""
    return [{"from": 16 * k if names[0][1] else 8 * k, "to": 16 * k + 15 if names[0][1] else 8 * k + 7, "kind": "slot",
             "name": n, **({"color": c} if c else {})} for k, (n, c) in enumerate(names)]


DIMSTROBE = [{"attr": "dimmer", "name": "Dimmer/strobe",
              "ranges": [{"from": 0, "to": 127, "kind": "dimmer", "name": "Dimmer"},
                         {"from": 128, "to": 255, "kind": "strobe", "name": "Strobe, slow to fast"}]},
             "red", "green", "blue"]
# (no channel names where the attribute says it: the page shows the attribute's own name, in its language)
SPOT8 = [{"attr": "pan"}, {"attr": "pan", "fine": True}, {"attr": "tilt"}, {"attr": "tilt", "fine": True},
         {"attr": "color_wheel",
          "ranges": _slots(("White", "#ffffff"), ("Red", "#ff0000"), ("Orange", "#ff8000"), ("Yellow", "#ffff00"),
                           ("Green", "#00ff00"), ("Blue", "#0000ff"))
          + [{"from": 128, "to": 255, "kind": "rotate", "name": "Rainbow, slow to fast"}]},
         {"attr": "gobo",
          "ranges": _slots(("Open", None), ("Gobo 1", None), ("Gobo 2", None), ("Gobo 3", None), ("Gobo 4", None),
                           ("Gobo 5", None))
          + [{"from": 128, "to": 255, "kind": "rotate", "name": "Gobo scroll, slow to fast"}]},
         {"attr": "shutter",
          "ranges": [{"from": 0, "to": 7, "kind": "closed", "name": "Closed"},
                     {"from": 8, "to": 15, "kind": "open", "name": "Open"},
                     {"from": 16, "to": 255, "kind": "strobe", "name": "Strobe, slow to fast"}]},
         {"attr": "dimmer"}]
BUILTIN = [{"id": i, "name": n, "channels": c, "cells": 1} for i, n, c in (
    ("dimmer", "Dimmer", ["dimmer"]),
    ("rgb", "RGB", ["red", "green", "blue"]),
    ("rgbw", "RGBW", ["red", "green", "blue", "white"]),
    ("rgba", "RGBA", ["red", "green", "blue", "amber"]),
    ("rgbaw", "RGBAW", ["red", "green", "blue", "amber", "white"]),
    ("rgbwauv", "RGBWAUV", ["red", "green", "blue", "white", "amber", "uv"]),
    ("drgb", "Dimmer + RGB", ["dimmer", "red", "green", "blue"]),
    ("rgbd", "RGB + Dimmer", ["red", "green", "blue", "dimmer"]),
    ("drgbs", "Dimmer + RGB + Strobe", ["dimmer", "red", "green", "blue", STROBE]),
    ("drgbws", "Dimmer + RGBW + Strobe", ["dimmer", "red", "green", "blue", "white", STROBE]),
    # the default 7- and 8-channel modes of most low-cost LED pars: the program and its speed fixed at 0 (no program)
    ("par7", "Dimmer + RGB + Strobe, Mode, Speed (7 ch)", ["dimmer", "red", "green", "blue", STROBE,
                                                           {"fixed": 0, "name": "Mode"}, {"fixed": 0, "name": "Speed"}]),
    ("par8", "Dimmer + RGBW + Strobe, Mode, Speed (8 ch)", ["dimmer", "red", "green", "blue", "white", STROBE,
                                                            {"fixed": 0, "name": "Mode"}, {"fixed": 0, "name": "Speed"}]),
    ("cmy", "CMY", ["cyan", "magenta", "yellow"]),
    # examples of attribute channels (phase 14a): a dimmer and a strobe on one channel; a moving spot
    ("dimstrobe", "Dimmer/strobe + RGB (4 ch)", DIMSTROBE),
    ("spot8", "Moving spot (8 ch)", SPOT8))]
MAX_PROFILES = 64                                # a project's own, in fixtures.json
MAX_PROFILES_JSON = 2 * 1024 * 1024              # all of them (64 at MAX_PROFILE_JSON; QLC+'s 64 largest: 1.04 MB)
CUSTOM_RE = re.compile(r"^c-[A-Za-z0-9_-]{1,40}\Z")


def _is_colour(k):
    return isinstance(k, str) and k.split(":")[-1] in COLOURS


def _repeated(chs):
    """The positions of the channels that repeat once per cell: the colours, or (a fixture without colour channels:
    a dimmer pack, a white-only bar) the dimmer."""
    idx = [i for i, k in enumerate(chs) if _is_colour(k)]
    return idx or [i for i, k in enumerate(chs) if isinstance(k, str) and k.split(":")[-1] == "dimmer"]


def _is_level(c):
    return isinstance(c, str) and (c in LEVELS or (c.startswith("fine:") and c[5:] in LEVELS))


def _clean_ranges(raw, attr, w):
    """An attribute channel's ranges, checked and sorted by their start."""
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise ProjectError(f"{w}: ranges must be a list, like [{{\"from\": 0, \"to\": 127, \"kind\": \"dimmer\"}}].")
    if len(raw) > MAX_RANGES:
        raise ProjectError(f"{w}: at most {MAX_RANGES} ranges.")
    out = []
    for k, r in enumerate(raw, 1):
        rw = f"{w}, range {k}"
        if not isinstance(r, dict):
            raise ProjectError(f"{rw} isn't an object.")
        extra = [str(x)[:40] for x in r if x not in ("from", "to", "kind", "name", "color")]
        if extra:
            raise ProjectError(f"{rw}: a range has from, to, kind, name and color, not {', '.join(sorted(extra))}.")
        lo = _whole(r.get("from"), f"{rw}: from", 0, 255)
        hi = _whole(r.get("to"), f"{rw}: to", 0, 255)
        if lo > hi:
            raise ProjectError(f"{rw}: from ({lo}) comes after to ({hi}).")
        kind = r.get("kind")
        if not isinstance(kind, str) or kind not in RANGE_KINDS:
            raise ProjectError(f"{rw}: kind must be one of {', '.join(RANGE_KINDS)}.")
        x = {"from": lo, "to": hi, "kind": kind}
        if r.get("name") not in (None, ""):
            x["name"] = projects.clean_name(r["name"] if isinstance(r["name"], str) else 0)
        col = r.get("color")
        if col not in (None, ""):
            if kind != "slot" or attr not in WHEELS:
                raise ProjectError(f"{rw}: only a slot of a colour wheel has a colour.")
            if not isinstance(col, str) or not COLOR_RE.fullmatch(col):
                raise ProjectError(f"{rw}: the colour must be #rrggbb.")
            x["color"] = col.lower()
        out.append(x)
    out.sort(key=lambda r: (r["from"], r["to"]))
    for p, q in zip(out, out[1:]):
        if q["from"] <= p["to"]:
            raise ProjectError(f"{w}: the ranges {p['from']}-{p['to']} and {q['from']}-{q['to']} overlap.")
    return out


def _clean_attr(c, i, what):
    """An attribute channel: {"attr", "name"?, "home"?, "ranges"?}, or {"attr", "fine": true, "name"?}."""
    w = f"{what}: channel {i}"
    extra = [str(x)[:40] for x in c if x not in ("attr", "name", "fine", "home", "ranges")]
    if extra:
        raise ProjectError(f"{w}: an attribute channel has attr, name, fine, home and ranges, not {', '.join(sorted(extra))}.")
    a = c.get("attr")
    if not isinstance(a, str) or a not in ATTRS:
        raise ProjectError(f"{w}: attr must be one of {', '.join(ATTRS)}.")
    fine = False if c.get("fine") is None else c["fine"]
    if not isinstance(fine, bool):
        raise ProjectError(f"{w}: fine must be true or false.")
    out = {"attr": a}
    if c.get("name") not in (None, ""):
        out["name"] = projects.clean_name(c["name"] if isinstance(c["name"], str) else 0)
    if fine:
        if c.get("home") is not None or c.get("ranges") not in (None, []):
            raise ProjectError(f"{w}: the fine {a} channel is only its low byte. Give home and ranges on the {a} channel.")
        out["fine"] = True
        return out
    if c.get("home") is not None:
        out["home"] = _whole(c["home"], f"{w}: the home value of {a}", 0, 65535)
    ranges = _clean_ranges(c.get("ranges"), a, w)
    if ranges:
        out["ranges"] = ranges
    return out


def clean_channels(chs, cells, what):
    """A fixture's channel list, checked (the order is the DMX order)."""
    if not isinstance(chs, list) or not chs:
        raise ProjectError(f"{what}: give its channels in DMX order, like [\"dimmer\", \"red\", \"green\", \"blue\"].")
    if len(chs) > 512:
        raise ProjectError(f"{what}: at most 512 channels.")
    out, seen, attrs = [], set(), {}             # attrs: (attribute, fine) -> position in out
    for i, c in enumerate(chs, 1):
        if _is_level(c):
            if c in seen:
                raise ProjectError(f"{what}: {c} is there twice. A fixture with several cells (an LED bar) has its colours "
                                   "once, and the number of cells.")
            seen.add(c)
            out.append(c)
        elif isinstance(c, dict) and "attr" in c:
            a = _clean_attr(c, i, what)
            key = (a["attr"], bool(a.get("fine")))
            if key in attrs:
                raise ProjectError(f"{what}: {'the fine channel of ' if key[1] else ''}{a['attr']} is there twice.")
            attrs[key] = len(out)
            out.append(a)
        elif isinstance(c, dict) and c.keys() <= {"fixed", "name"}:
            v = _whole(c.get("fixed"), f"{what}: the fixed value of channel {i}", 0, 255)
            name = c.get("name")
            if name not in (None, ""):
                name = projects.clean_name(name if isinstance(name, str) else 0)
            out.append({"fixed": v, **({"name": name} if name not in (None, "") else {})})
        else:
            raise ProjectError(f"{what}: channel {i} must be one of {', '.join(LEVELS)}, fine:<one of them> (the low byte "
                               "of a 16-bit value), a fixed value, {\"fixed\": 0-255, \"name\": \"Strobe\"}, or an "
                               "attribute, {\"attr\": \"pan\", \"home\": 128, \"ranges\": [...]}.")
    for c in sorted(seen):
        if c.startswith("fine:") and c[5:] not in seen:
            raise ProjectError(f"{what}: {c} is the low byte of {c[5:]}, so it needs a {c[5:]} channel too.")
    for a, fine in attrs:
        if fine and (a, False) not in attrs:
            raise ProjectError(f"{what}: the fine {a} channel is the low byte of {a}, so it needs a {{\"attr\": \"{a}\"}} "
                               "channel too.")
    if ("dimmer", False) in attrs and seen & {"dimmer", "fine:dimmer"}:
        raise ProjectError(f"{what}: the dimmer is there twice (\"dimmer\" and {{\"attr\": \"dimmer\"}}). Give one; its fine "
                           "channel is then {\"attr\": \"dimmer\", \"fine\": true}.")
    for (a, fine), at in attrs.items():
        top = 65535 if (a, True) in attrs else 255
        if not fine and out[at].get("home", 0) > top:
            raise ProjectError(f"{what}: the home value of {a} must be a whole number from 0 to {top}.")
    if cells > 1:
        idx = _repeated(out)
        if not idx:
            raise ProjectError(f"{what}: cells repeat the colour channels (or the dimmer), and this profile has none. Give "
                               "it one cell.")
        if idx[-1] - idx[0] + 1 != len(idx):
            raise ProjectError(f"{what}: with cells, the colour channels must follow each other (or, without colours, the "
                               "dimmer and its fine channel). The other channels go before or after them.")
    return out


def attr_table(chs):
    """Every attribute of a clean channel list, in DMX order: [{"attr", "name", "fine", "home", "max", "driven",
    "held", "ranges"}]. held: a fixture's own value may set it (not driven, not control or fog)."""
    mix = any(_is_colour(k) for k in chs)
    fines = {c["attr"] for c in chs if isinstance(c, dict) and c.get("fine") and "attr" in c}
    out = []
    for c in chs:
        if not isinstance(c, dict) or "attr" not in c or c.get("fine"):
            continue
        a, rs = c["attr"], c.get("ranges") or []
        fine = a in fines
        home = c.get("home")
        if home is None:
            r = next((r for r in rs if r["kind"] in HOME_KINDS), None)
            home = r["from"] * (256 if fine else 1) if r else (32768 if fine else 128) if a in ("pan", "tilt") else 0
        driven = a in ("dimmer", "shutter") or (a == "color_wheel" and not mix)
        out.append({"attr": a, "name": c.get("name") or ATTR_LABELS[a], "fine": fine, "home": home,
                    "max": 65535 if fine else 255, "driven": driven, "held": not driven and a not in HOME_ONLY,
                    "ranges": rs})
    return out


UNSAFE = ("strobe", "rotate", "other")           # ranges an effect never drives a dimmer or shutter into (strobe,
#                                                  rotation, reset, lamp, sound…)


def unsafe_carrier(t, alone=True):
    """Why an effect can't drive this dimmer or shutter (an attr_table entry) without sending a value in one of its
    strobe, rotate or other ranges (UNSAFE), or None. alone: the shutter is the fixture's only way to go dark (no dimmer, no colour or
    level channels); with another one, a shutter without a closed range holds its lit value while dark."""
    rs, kinds = t["ranges"], {r["kind"] for r in t["ranges"]}
    if t["attr"] == "dimmer" and rs and "dimmer" not in kinds and kinds & set(UNSAFE):
        return "it has strobe, rotate or other ranges but no dimmer range, so an effect would drive it through them. " \
               "Give it a dimmer range (the values that set the brightness), or use another attribute for this channel"
    if t["attr"] == "shutter":
        h = t["home"] // (256 if t["fine"] else 1)
        if not kinds & {"open", "dimmer"} and any(r["kind"] in UNSAFE and r["from"] <= h <= r["to"] for r in rs):
            return f"it has no open or dimmer range and its home value ({h}) is in a strobe, rotate or other range, so " \
                   "it would strobe while lit. Give it an open range"
        if alone and rs and not kinds & {"closed", "dimmer"}:
            return "it is the fixture's only way to go dark but has no closed range (and no dimmer range), so it would " \
                   "stay lit. Give it a closed range"
    return None


def check_safe_new(fx, custom, what):
    """check_safe for a fixture's channels unless they are a stored profile's (built in, or the project's own in
    custom: checked when it was saved, or imported as it is)."""
    prof = next((p for p in list(BUILTIN) + list(custom or ()) if p["id"] == fx.get("profile")), None)
    if prof is None or [prof["channels"], prof.get("cells", 1)] != [fx["channels"], fx.get("cells", 1)]:
        check_safe(fx["channels"], what)


def check_safe(chs, what):
    """A new or changed profile: ProjectError if an effect would drive its dimmer or shutter into a strobe or other
    range (unsafe_carrier). Profiles stored before keep working: Fixture never drives such a channel (it holds it)."""
    alone = "dimmer" not in {t["attr"] for t in attr_table(chs)} and not any(isinstance(c, str) for c in chs)
    # (a level channel, "dimmer" or a colour, goes to 0 while dark)
    for t in attr_table(chs):
        why = unsafe_carrier(t, alone)
        if why:
            at = next(i for i, c in enumerate(chs, 1) if isinstance(c, dict) and c.get("attr") == t["attr"]
                      and not c.get("fine"))
            raise ProjectError(f"{what}: channel {at} ({t['name']}): {why}.")


def clean_values(values, chs, what, table=None):
    """A fixture's own held values, {attribute: DMX value}, checked against its channels. table: attr_table(chs) by
    attribute, if the caller has it."""
    if values is None:
        return {}
    if not isinstance(values, dict):
        raise ProjectError(f"{what}: values must be an object, like {{\"pan\": 32768, \"gobo\": 20}}.")
    table = table if table is not None else {t["attr"]: t for t in attr_table(chs)}
    out = {}
    for k, v in values.items():
        t = table.get(k)
        if t is None:
            raise ProjectError(f"{what}: its profile has no {str(k)[:40]} channel to hold a value for.")
        if not t["held"]:
            raise ProjectError(f"{what}: {k} is always sent at its home value." if k in HOME_ONLY else
                               f"{what}: {k} follows the effect, so it has no value of its own.")
        out[k] = _whole(v, f"{what}: the value of {k}", 0, t["max"])
    return {k: out[k] for k in table if k in out}


MAX_PROFILE_JSON = 32 * 1024                     # bytes: one profile's channels (QLC+'s largest is about 20 kB)
_CLEAN_PROFILES = collections.OrderedDict()      # _key -> (given clean already?, clean as JSON, attr_table, the list)
_FIXTURES = collections.OrderedDict()            # _key of clean channels -> Fixture
_BY_LIST = collections.OrderedDict()             # id of a channel list -> (the list, cells, its _key)
CACHED = 256                                     # profiles kept in each, the least recently used dropped first


def profile_sig(chs, cells=1):
    """The JSON text of a profile's channels whose size MAX_PROFILE_JSON limits (as _key writes it)."""
    return json.dumps(chs, ensure_ascii=False, allow_nan=False)


def _key(chs, cells):
    """The cache key of a profile: its channels as JSON text (exact: 1, 1.0 and true differ) and its cells, or None."""
    try:
        return json.dumps(chs, ensure_ascii=False, allow_nan=False), cells
    except (TypeError, ValueError):
        return None


def _lru_get(cache, key):
    hit = cache.get(key)
    if hit is not None:
        try:
            cache.move_to_end(key)
        except KeyError:                         # (another thread dropped it since: the value is still right)
            pass
    return hit


def _lru_put(cache, key, value):
    cache[key] = value
    cache.move_to_end(key)
    while len(cache) > CACHED:
        cache.popitem(last=False)


def _key_of(chs, cells):
    """_key, found by the list's identity first: the fixtures of one profile share its channel list (Store._devices
    expands them from fixtures.json), so 512 of them cost one JSON text, not 512. (A channel list is never changed in
    place, and the cache holds the list, so its id stays its own.)"""
    hit = _lru_get(_BY_LIST, id(chs))
    if hit is not None and hit[0] is chs and hit[1] == cells:
        return hit[2]
    key = _key(chs, cells)
    if key is not None and isinstance(chs, list):
        _lru_put(_BY_LIST, id(chs), (chs, cells, key))
    return key


def profile_id(chs, cells):
    """What two clean fixtures share exactly when their channels and cells are the same (a key for a dict): the
    channels' JSON text, made once per profile (_key_of), not once per fixture."""
    key = _key_of(chs, cells)
    return key if key is not None else (id(chs), cells)


def _clean_profile(chs, cells, what):
    """(clean channels, attr_table by attribute): checked once per profile (_key). Channels that are clean already
    (as devices.json holds them) come back as the one list kept for that profile, shared by every fixture of it (never
    change it in place); others as a fresh copy, so a caller may change what it gets."""
    key = _key_of(chs, cells) if type(cells) is int else None
    hit = _lru_get(_CLEAN_PROFILES, key) if key is not None else None
    if hit is not None:
        return (hit[3] if hit[0] else json.loads(hit[1])), hit[2]
    size = len(key[0]) if key is not None else None
    if size is not None and size > MAX_PROFILE_JSON:
        raise ProjectError(f"{what}: its channels take {-(-size // 1024)} kB, at most {MAX_PROFILE_JSON // 1024} kB "
                           "(the ranges' names count).")
    out = clean_channels(chs, cells, what)
    n = len(fixture_layout({"channels": out, "cells": cells}))
    if n > 512:
        raise ProjectError(f"{what}: {n} channels with {cells} cells, at most 512.")
    text = json.dumps(out, ensure_ascii=False)
    table = {t["attr"]: t for t in attr_table(out)}
    if key is not None:
        _lru_put(_CLEAN_PROFILES, key, (text == key[0], text, table, chs))   # (clean already: the same text)
    return json.loads(text), table


def fixture_of(fx):
    """The Fixture of a clean fixture: one per profile (_key; it holds nothing of a single fixture's)."""
    key = _key_of(fx["channels"], fx.get("cells") or 1)
    f = _lru_get(_FIXTURES, key) if key is not None else None
    if f is None:
        f = Fixture(fx)
        if key is not None:
            _lru_put(_FIXTURES, key, f)
    return f


def clean_fixture(fx, what="The fixture"):
    """A device's "fixture": a built-in profile by its id alone, or a profile id with its channels and cells; and the
    fixture's own held values. 512 fixtures share a few profiles: a profile that checked out before is not checked
    again (_clean_profile). Channels given in their clean form (as devices.json holds them) come back as the one list
    kept for that profile, not a copy (512 fixtures of a 32 kB profile: no 16 MB of copies per read, and one JSON text
    per profile for the caches); nothing in the server changes a channel list in place. Others come back as a fresh
    copy."""
    return _clean_fixture(fx, what)


def _clean_fixture(fx, what):
    if not isinstance(fx, dict):
        raise ProjectError(f"{what}: fixture must be an object, like {{\"profile\": \"drgb\"}}.")
    prof = fx.get("profile")
    if not isinstance(prof, str) or not ID_RE.fullmatch(prof):
        raise ProjectError(f"{what}: give the fixture's profile (its id).")
    known = next((p for p in BUILTIN if p["id"] == prof), None)
    chs = fx.get("channels")
    if chs is None:
        if known is None and prof.startswith("c-"):     # (one of the project's own, by reference: it isn't there)
            raise ProjectError(NO_PROFILE)
        if known is None:
            raise ProjectError(f"{what}: “{prof}” isn't a built-in profile, so give its channels too.")
        chs = known["channels"]
    cells = _whole(fx.get("cells"), f"{what}: cells", 1, 512, 1)
    chs, table = _clean_profile(chs, cells, what)
    out = {**_extra(fx, ("profile", "channels", "cells", "values", "effects")), "profile": prof, "channels": chs, "cells": cells}
    if fx.get("effects") not in (None, False):          # (effects may aim it: graph.py's node Aim)
        if fx["effects"] is not True:
            raise ProjectError(f"{what}: effects must be true or false.")
        out["effects"] = True
    values = clean_values(fx.get("values"), out["channels"], what, table)
    if values:
        out["values"] = values
    return out


def fixture_layout(fx):
    """[(channel, cell or None)] in DMX order: the colour channels (without colours: the dimmer) once per cell, the
    others (None) once."""
    chs, cells = fx["channels"], fx.get("cells") or 1
    idx = _repeated(chs)
    if cells <= 1 or not idx:
        return [(k, 0 if i in idx else None) for i, k in enumerate(chs)]
    a, b = idx[0], idx[-1] + 1
    return [(k, None) for k in chs[:a]] + [(k, c) for c in range(cells) for k in chs[a:b]] + [(k, None) for k in chs[b:]]


def channel_labels(fx):
    """A label per channel of a fixture, in DMX order (the universe monitor): a channel's name, else its id; with
    cells, the cell's number after a colour."""
    out, cells = [], fx.get("cells") or 1
    for k, cell in fixture_layout(fx):
        if isinstance(k, str):
            out.append(f"{k} {cell + 1}" if cells > 1 and cell is not None else k)
        elif "fixed" in k:
            out.append(k.get("name") or "fixed")
        else:
            out.append(k.get("name") or ATTR_LABELS[k["attr"]] + (" fine" if k.get("fine") else ""))
    return out


def clean_profiles(raw, strict=False):
    """fixtures.json: a project's own fixture profiles, [{"id": "c-...", "name", "channels", "cells", "physical"?}].
    strict (a save): physical data that isn't valid is refused; else (a file changed by hand, an import) left out."""
    import fixture_view
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise ProjectError("Fixture profiles: send a list.")
    if len(raw) > MAX_PROFILES:
        raise ProjectError(f"Fixture profiles: at most {MAX_PROFILES} in a project.")
    out, ids = [], set()
    for i, p in enumerate(raw, 1):
        if not isinstance(p, dict):
            raise ProjectError(f"Fixture profile {i} isn't an object.")
        pid = p.get("id")
        if pid is None or pid == "":
            pid = "c-" + uuid.uuid4().hex[:8]
            while pid in ids:
                pid = "c-" + uuid.uuid4().hex[:8]
        elif not isinstance(pid, str) or not CUSTOM_RE.fullmatch(pid):        # (a list or an object too: a 400)
            raise ProjectError(f"Fixture profile {i}: its id starts with c- and has letters, digits, _ and - (at most 42).")
        if pid in ids:
            raise ProjectError(f"Two fixture profiles have the id {pid}.")
        ids.add(pid)
        if p.get("name") in (None, ""):
            raise ProjectError(f"Fixture profile {i}: give it a name.")
        name = projects.clean_name(p["name"])
        fx = clean_fixture({"profile": pid, "channels": p.get("channels"), "cells": p.get("cells")},
                           f"Fixture profile “{name}”")
        ph = fixture_view.clean_physical(p.get("physical"), f"Fixture profile “{name}”", lenient=not strict)
        out.append({**_extra(p, ("id", "name", "channels", "cells", "physical")), "id": pid, "name": name,
                    "channels": fx["channels"], "cells": fx["cells"], **({"physical": ph} if ph else {})})
    projects.check_text(out)
    if len(json.dumps(out, ensure_ascii=False).encode("utf-8")) > MAX_PROFILES_JSON:
        raise ProjectError(f"The fixture profiles are too big (at most {MAX_PROFILES_JSON // (1024 * 1024)} MB).")
    return out


def by_reference(devices, custom=()):
    """For an export: a fixture whose channels and cells are one of the project's own profiles' (custom) carries the
    profile's id, its cells and its held values, not the channels; expand_profiles puts them back. 512 fixtures of a
    32 kB profile then take a few kB, not 16 MB. A built-in profile's fixtures keep their channels in full: the file
    then says what was sent even where another build's built-in profile of that id is different."""
    profs = {p["id"]: [p["channels"], p.get("cells", 1)] for p in custom or ()}
    out = []
    for d in devices:
        fx = d.get("fixture") if isinstance(d, dict) else None
        if isinstance(fx, dict) and profs.get(fx.get("profile")) == [fx.get("channels"), fx.get("cells", 1)]:
            d = {**d, "fixture": {k: v for k, v in fx.items() if k != "channels"}}
        out.append(d)
    return out


def orphans(devices, custom=()):
    """The fixtures stored with their channels under a "c-…" id that isn't one of custom (a project of phases 9-13 or
    of the first 14a builds, made through the API or by hand): they send nothing until it is."""
    have = {p["id"] for p in custom or ()}
    return [d for d in devices or () if isinstance(d, dict) and isinstance(d.get("fixture"), dict)
            and str(d["fixture"].get("profile")).startswith("c-") and d["fixture"]["profile"] not in have
            and d["fixture"].get("channels") is not None]


def adopt_profiles(devices, custom=()):
    """custom with a profile made from each orphan's channels, under its id (named after the id), where they check
    out (clean, check_safe, the limits of a project's profiles), so it keeps sending: -> (the profiles, the ids made).
    The first fixture of an id gives the channels; one of the same id with other channels keeps its own. An id that a
    fixture stored by reference also names isn't made (its channels were another profile's: it stays no_profile). For
    the one-time conversion, a save and an import; never on a plain read."""
    out, made = list(custom or ()), []
    refs = {d["fixture"].get("profile") for d in devices or () if isinstance(d, dict) and isinstance(d.get("fixture"), dict)
            and d["fixture"].get("channels") is None}
    for d in orphans(devices, custom):
        fx = d["fixture"]
        if fx["profile"] in made or fx["profile"] in refs:
            continue
        try:
            cf = clean_fixture({k: fx[k] for k in ("profile", "channels", "cells") if k in fx})
            check_safe(cf["channels"], f"Fixture profile “{fx['profile'][2:]}”")
            out = clean_profiles(out + [{"id": fx["profile"], "name": fx["profile"][2:], "channels": cf["channels"],
                                         "cells": cf["cells"]}])
        except (ProjectError, TypeError, KeyError, AttributeError, ValueError):
            continue                             # (it stays no_profile; an import notes it)
        made.append(fx["profile"])
    return out, made


def _odd_profile(d):
    fx = d.get("fixture") if isinstance(d, dict) else None
    return isinstance(fx, dict) and not isinstance(fx.get("profile", ""), str)


def expand_profiles(devices, custom=None):
    """by_reference's inverse, for an import and for every read of devices.json (which stores fixtures that way): a
    fixture without channels whose profile is one of custom gets that profile's channels (the profile's own list,
    shared by all its fixtures: never change it in place) and its cells (a built-in one gets its own in
    clean_fixture)."""
    profs = {p["id"]: p for p in custom if isinstance(p, dict) and isinstance(p.get("id"), str)} \
        if isinstance(custom, list) else {}
    if not isinstance(devices, list):
        return devices
    if any(_odd_profile(d) for d in devices):    # (a list or an object there, by hand: a profile nobody has)
        devices = [{**d, "fixture": {**d["fixture"], "profile": "unknown"}} if _odd_profile(d) else d for d in devices]
    if not profs:
        return devices
    out = []
    for d in devices:
        fx = d.get("fixture") if isinstance(d, dict) else None
        p = profs.get(fx.get("profile")) if isinstance(fx, dict) and "channels" not in fx else None
        if p is not None:
            d = {**d, "fixture": {**fx, "channels": p.get("channels"), "cells": fx.get("cells", p.get("cells", 1))}}
        out.append(d)
    return out


def find_profile(prof, custom=()):
    """A profile by its id: built in, or one of the project's own."""
    hit = next((p for p in list(BUILTIN) + list(custom or ()) if isinstance(prof, str) and p["id"] == prof), None)
    if hit is None:
        raise ProjectError("No such fixture profile." if isinstance(prof, str) else "Give the fixture profile (its id).")
    return hit


def levels(rgb, kinds=LEVELS, per_cell=False):
    """A fixture's levels from its LEDs' colours. rgb: (cells, 3), or (fixtures, cells, 3) for several of one profile
    at once; 0..1, with the gamma and the brightness applied (what a pixel gets). -> {level: (..., cells) 0..1;
    "dimmer": (..., 1)}. In this order (docs/outputs.md):
    - dimmer = the brightest of all the cells' channels; the colours are divided by it, so the dimmer carries the
      brightness and the colour channels the hue (a dimmer + RGB fixture fades on its dimmer, with the hue held).
      per_cell (a fixture without colour channels that repeats its dimmer): each cell's brightest channel, (..., cells)
    - uv = b - 4 g - 2 max(0, r - b/2), clipped: only blue to violet (green or more red than violet turn it off)
    - cyan, magenta, yellow = 1 - r, 1 - g, 1 - b (no dimmer: black is all three full)
    - white = min(r, g, b), taken out of r, g and b
    - amber = min(r, 2 g) of what is left, taken out as red a and green a/2: amber is RGB (1, 0.5, 0)
    - red, green, blue = what is left"""
    rgb = np.clip(np.asarray(rgb, float), 0.0, 1.0)
    lv = {}
    if "dimmer" in kinds:
        peak = rgb.max(axis=-1, keepdims=True) if per_cell else rgb.max(axis=(-2, -1), keepdims=True)
        lv["dimmer"] = peak[..., 0]
        rgb = np.divide(rgb, peak, out=np.zeros_like(rgb), where=peak > 0)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    if "uv" in kinds:
        lv["uv"] = b - 4 * g - 2 * np.maximum(0.0, r - b / 2)
    lv["cyan"], lv["magenta"], lv["yellow"] = 1 - r, 1 - g, 1 - b
    if "white" in kinds:
        w = np.minimum(np.minimum(r, g), b)
        r, g, b, lv["white"] = r - w, g - w, b - w, w
    if "amber" in kinds:
        a = np.minimum(r, 2 * g)
        r, g, lv["amber"] = r - a, g - a / 2, a
    lv["red"], lv["green"], lv["blue"] = r, g, b
    return {k: np.clip(v, 0.0, 1.0) for k, v in lv.items()}


class Fixture:
    """A profile's channels from its LEDs' colours (the outputs thread, every frame), for all the fixtures of that
    profile at once (stack()): index arrays made once, no loop per channel or per fixture."""

    def __init__(self, fx):
        lay = fixture_layout(fx)
        names = {k for k, _ in lay if isinstance(k, str)}
        self.cells, self.width = fx.get("cells") or 1, len(lay)
        self.kinds = {k.split(":")[-1] for k in names}
        self.per_cell = bool(self.kinds) and not (self.kinds & set(COLOURS))     # (a dimmer pack: one dimmer a cell)
        wide = {k[5:] for k in names if k.startswith("fine:")}    # levels sent as 16 bits
        self.order = sorted(self.kinds)
        slots = [(i, self.order.index(k.split(":")[-1]), cell or 0,
                  "lo" if k.startswith("fine:") else "hi" if k in wide else "8")
                 for i, (k, cell) in enumerate(lay) if isinstance(k, str)]
        self.parts = {}                          # "8" | "hi" | "lo" -> (channel positions, level, cell)
        for part in ("8", "hi", "lo"):
            sel = [x for x in slots if x[3] == part]
            if sel:
                self.parts[part] = tuple(np.array([x[j] for x in sel], np.intp) for j in range(3))
        # attribute channels: where each one's coarse and fine bytes are, and what it holds
        self.table = {t["attr"]: t for t in attr_table(fx["channels"])}
        self.pos = {(k["attr"], bool(k.get("fine"))): i for i, (k, _) in enumerate(lay) if isinstance(k, dict) and "attr" in k}
        self.fixed = np.array([k["fixed"] if isinstance(k, dict) and "fixed" in k else 0 for k, _ in lay], np.uint8)
        for a, t in self.table.items():
            self._put(self.fixed, a, t["home"])
        dim, sh, wheel = (self.table.get(a) for a in DRIVEN)
        if dim is not None and unsafe_carrier(dim):
            dim = None                           # (a profile from before check_safe: held at its home value, never driven)
        self.dimmer = dim                        # a dimmer channel with ranges: carries the brightness
        self.shutter = sh
        # a shutter with a dimmer range carries the brightness when nothing else does (ClubSpot, TMH-8: "Dimmer/strobe")
        self.sh_dims = sh is not None and dim is None and "dimmer" not in self.kinds and \
            any(r["kind"] == "dimmer" for r in sh["ranges"])
        self.lkinds = self.kinds | ({"dimmer"} if dim is not None or self.sh_dims else set())
        self.held_closed = False                 # a stored shutter with no safe value to open to (HELD_CLOSED)
        if sh is not None:
            f = 256 if sh["fine"] else 1
            op = next((r for r in sh["ranges"] if r["kind"] == "open"), None)
            cl = next((r for r in sh["ranges"] if r["kind"] == "closed"), None)
            dr = next((r for r in sh["ranges"] if r["kind"] == "dimmer"), None)
            # open while lit: the first open range's start; without one, a dimmer range at full; else its home value
            self.sh_open = op["from"] * f if op else dr["to"] * f + (f - 1) if dr else sh["home"]
            inside = lambda v: any(r["kind"] in UNSAFE and r["from"] * f <= v <= r["to"] * f + f - 1
                                   for r in sh["ranges"])
            if inside(self.sh_open):             # (a profile from before check_safe: never a value in a strobe range)
                safe = next((r["from"] * f for r in sh["ranges"] if r["kind"] not in UNSAFE + ("closed",)), None)
                self.held_closed = safe is None  # (then closed while lit too: the Patch says so)
                self.sh_open = safe if safe is not None else \
                    next((r["from"] * f for r in sh["ranges"] if r["kind"] == "closed"), 0)
            # dark: the closed range's start; a shutter that dims: its dimmer range's start (level 0); without either
            # it holds its lit value (never 0 inside a strobe range) and the dimmer or the colours make it dark
            self.sh_closed = cl["from"] * f if cl else dr["from"] * f if dr and self.sh_dims else self.sh_open
        self.wheel = None                        # a colour wheel the effect drives: its slots' colours and middles
        if wheel is not None and wheel["driven"]:
            sl = [r for r in wheel["ranges"] if r["kind"] == "slot" and r.get("color")]
            if sl:
                rgb = np.array([[int(r["color"][k:k + 2], 16) for k in (1, 3, 5)] for r in sl], float)
                peak = rgb.max(axis=1, keepdims=True)
                self.wheel_rgb = np.divide(rgb, peak, out=np.zeros_like(rgb), where=peak > 0)
                self.wheel_mid = np.array([(r["from"] * 256 + r["to"] * 256 + 255) // 2 if wheel["fine"] else
                                           (r["from"] + r["to"]) // 2 for r in sl], np.int64)
                self.wheel = wheel
        self.driven_attrs = dim is not None or sh is not None or self.wheel is not None
        # no brightness carrier (no dimmer, shutter or colour mixing): a held attribute with a closed (else an off)
        # range goes to its start whenever the fixture's LED is black (dark: Turn off, Night, the end of a stream; or
        # the effect's black), so such a fixture can go dark
        self.on_off = sh is not None and dim is None and not self.sh_dims and not self.order     # (no level at all)
        self.dark_hold = []
        if not self.order and "dimmer" not in self.table and "shutter" not in self.table:
            for a, t in self.table.items():
                r = next((r for k in ("closed", "off") for r in t["ranges"] if r["kind"] == k), None)
                if t["held"] and r is not None:
                    self.dark_hold.append((a, r["from"] * (256 if t["fine"] else 1)))
        self.fine = bool(wide) or any(t is not None and t["fine"] for t in (dim, sh if self.sh_dims else None))

    def _put(self, out, a, v):
        """An attribute's value (0..255, or 0..65535 with a fine channel) into its byte(s). out: (width,) or (n, width)."""
        if self.table[a]["fine"]:
            v = np.asarray(v, np.int64)
            out[..., self.pos[(a, False)]] = v >> 8
            out[..., self.pos[(a, True)]] = v & 255
        else:
            out[..., self.pos[(a, False)]] = v

    def base(self, values=None):
        """The channels before the effect: the fixed values, each attribute's home value, and the fixture's own held
        values (clean ones: clean_values)."""
        out = self.fixed.copy()
        for a, v in (values or {}).items():
            t = self.table.get(a)
            if t is not None and t["held"]:
                self._put(out, a, v)
        return out

    def _level(self, t, ranges, bright):
        """A level 0..1 onto the first dimmer range (all of the channel without one), linearly; 16 bits with fine."""
        r = next((r for r in ranges if r["kind"] == "dimmer"), None)
        lo, hi = (r["from"], r["to"]) if r else (0, 255)
        if t["fine"]:
            lo, hi = lo * 256, hi * 256 + 255
        return lo + (bright * (hi - lo) + 0.5).astype(np.int64)

    def wheel_state0(self, n):
        """The state of n wheels at their home value (wheel_values): (slot or -1, when it moved, since when the dwell
        runs (inf: it doesn't), for how many lit seconds of it each slot was the nearest (n, slots), when it was last
        lit, how long this dwell is, when the last frame was)."""
        return (np.full(n, -1, np.int64), np.full(n, -np.inf), np.full(n, np.inf),
                np.zeros((n, len(self.wheel_mid))), np.full(n, -np.inf), np.zeros(n), np.full(n, -np.inf))

    def wheel_values(self, rgb, lit, state=None, now=0.0, gap=WHEEL_GAP, off=None):
        """The colour wheel's value per fixture: the slot nearest each fixture's colour (normalised RGB, as the eye sees
        it: the frame's gamma'd colour is taken back by 1/GAMMA, as the slots' hex colours are written), as the middle
        of its range. lit: does its colour count (at least WHEEL_LIT bright to the eye). off: the lights are off (Turn
        off, Night). state: wheel_state0(), changed in place.
        The slot it is on is acceptable while no slot is WHEEL_MARGIN closer. The first lit frame where it isn't starts a
        dwell of gap s (WHEEL_GAP, WHEEL_GAP_CALM under Calm). Over it, each lit frame's time counts for the wheel's own
        slot if that is acceptable, else for the nearest one; the dwell runs on through frames that aren't lit, so pulses
        shorter than it are followed too. Once it is over, with at least WHEEL_SETTLE s of lit time counted, the wheel
        moves to the slot with the most time if that is more than WHEEL_LEAD times its own slot's, else the dwell ends
        without a move. It moves in a lit frame whose nearest slot that is, or in one that isn't lit, never while off; at
        most once every gap s.
        A lit frame after gap s without light (fresh) is taken for a new look: its dwell is WHEEL_SETTLE s. Time counted
        before it is kept only if it was for the slot nearest now (the same colour flashing again); else it is dropped,
        so different colours that flash in turn, shorter than WHEEL_SETTLE, don't work the wheel. From its home value
        the dwell is WHEEL_SETTLE s with any lit time. Without state: the nearest slot at once."""
        col = np.clip(rgb.sum(axis=1), 0.0, None) ** (1 / GAMMA)      # (fixtures, 3): its cells' light, to the eye
        peak = col.max(axis=1, keepdims=True)
        norm = np.divide(col, peak, out=np.zeros_like(col), where=peak > 0)
        d = np.sqrt(((norm[:, None, :] - self.wheel_rgb[None]) ** 2).sum(axis=2))
        best = d.argmin(axis=1)
        if state is None:
            cur = np.where(lit, best, -1)
        else:
            cur, when, since, seen, lit_at, wait, last = state
            r = np.arange(len(cur))
            step = np.clip(now - last, 0.0, WHEEL_STEP)
            last[:] = now
            now_d = np.where(cur >= 0, d[r, np.maximum(cur, 0)], np.inf)
            want = lit & ((cur < 0) | (now_d - d[r, best] >= WHEEL_MARGIN - 1e-9))     # (its slot isn't acceptable)
            leads = seen[r, best] >= seen.max(axis=1) - 1e-9          # (the slot nearest now has the most time so far)
            fresh = lit & (now - lit_at >= gap - 1e-9)
            since[fresh & ~(want & leads)] = np.inf
            start = want & ~np.isfinite(since)
            if start.any():
                since[start], seen[start] = now, 0
                wait[start] = np.where((cur[start] < 0) | fresh[start], WHEEL_SETTLE, gap)
            lit_at[lit] = now
            runs = np.isfinite(since)
            if runs.any():
                n = runs & lit
                seen[r[n], np.where(want, best, cur)[n]] += step[n]
                over = runs & (now - since >= wait - 1e-9) & (now - when >= gap - 1e-9) & \
                    ((cur < 0) | (seen.sum(axis=1) >= WHEEL_SETTLE - 1e-9))
                if over.any():
                    own = np.where(cur >= 0, seen[r, np.maximum(cur, 0)], 0)
                    top = seen.max(axis=1)
                    ahead = top > WHEEL_LEAD * own
                    since[over & ~ahead] = np.inf
                    rest = ~lit if off is None else ~lit & ~off
                    move = over & ahead & ((want & (seen[r, best] >= top - 1e-9)) | rest)
                    if move.any():
                        cur[move] = np.where(want, best, seen.argmax(axis=1))[move]     # (a tie: the nearest now)
                        when[move], since[move] = now, np.inf
        return np.where(cur >= 0, self.wheel_mid[np.maximum(cur, 0)], self.wheel["home"])

    @staticmethod
    def hold_values(black, lit, dark, state, now=0.0, gap=WHEEL_GAP):
        """dark_hold with the colour wheel's dwell, so a held attribute (a gobo wheel's Blackout) doesn't flap with the
        effect: -> closed (fixtures,) bool. black: the LED is black; lit: at least WHEEL_LIT bright to the eye; dark:
        Turn off, Night, the end of a stream. state: (closed, when it last changed, closed by dark, since when the other
        state has been asked for), changed in place. Dark closes at once; black closes once it has lasted gap s; lit
        reopens, gap s after it closed at the earliest (pulses shorter than gap open it too), and at once if dark closed
        it. Between the two nothing changes."""
        closed, when, forced, since = state
        want = np.where(dark | black, 1, np.where(lit, 0, closed))          # (dim but not black: as it is)
        other = want != closed
        since[~other] = np.inf
        start = other & ~np.isfinite(since)
        since[start] = now
        go = other & ((dark & (want == 1)) | (forced.astype(bool) & (want == 0)) |
                      ((now - when >= gap - 1e-9) & ((want == 0) | (now - since >= gap - 1e-9))))
        if go.any():
            closed[go], when[go], since[go] = want[go], now, np.inf
            forced[go] = 0
        forced[dark & (closed == 1)] = 1
        return closed.astype(bool)

    def values(self, rgb, dark=False, values=None):
        """rgb: (cells, 3), 0..1 -> the channel bytes (one fixture)."""
        return self.stack(np.asarray(rgb, float)[None], dark, None if values is None else self.base(values)[None])[0]

    def stack(self, rgb, dark=False, base=None, wheel=None, now=0.0, choose=None, gap=WHEEL_GAP, hold=None, wheel_off=None,
              apart=None):
        """rgb: (fixtures, cells, 3), 0..1 -> (fixtures, width) bytes. dark (Turn off, Night, WLED's own look): True for
        all, or a mask (fixtures,). A dark fixture gets the levels of black (dimmer and colours 0, or a dimmer range's
        start; a CMY fixture without a dimmer its filters full, 255; a shutter closed) and keeps its fixed and held
        values: a pan, tilt or gobo stays where it is, and so does a colour wheel. base: (fixtures, width), the held
        values per fixture (Fixture.base); wheel: the colour wheel's state (wheel_values). choose: the colours the wheel's
        slot is chosen from, if finer than rgb (16 bits: PixelPlan.fill), (fixtures, cells, 3). hold: the state of
        dark_hold, or of a shutter that only opens and closes (hold_values; None: closed exactly while black).
        wheel_off: dark, for the colour wheel alone: one that is dark because of what is off limits turns to its colour meanwhile.
        apart: (when each last opened, s): a shutter that only opens and closes makes a full flash of a small rise, so under
        a strobe limit it opens again s after it did, at the earliest."""
        rgb, off = np.asarray(rgb, float), np.asarray(dark, bool)
        if off.ndim == 0:
            if off:
                rgb = np.zeros_like(rgb)
        elif off.any():
            rgb = np.where(off[:, None, None], 0.0, rgb)
        out = np.repeat(self.fixed[None], len(rgb), axis=0) if base is None else base.copy()
        if self.order:
            lv = levels(rgb, self.lkinds, self.per_cell)
            m = np.stack([np.broadcast_to(lv[k], rgb.shape[:2]) for k in self.order], axis=1)  # (fixtures, level, cell)
            for part, (at, k, c) in self.parts.items():
                v = m[:, k, c]
                if part == "8":
                    out[:, at] = (v * 255 + 0.5).astype(np.uint8)
                else:                            # 16 bits: the coarse channel the high byte, fine:<level> the low byte
                    w = (v * 65535 + 0.5).astype(np.int64)
                    out[:, at] = (w >> 8) if part == "hi" else (w & 255)
        if self.driven_attrs:
            bright = np.clip(rgb.max(axis=(1, 2)), 0.0, 1.0) if rgb.size else np.zeros(len(rgb))
            lit = bright > 0
            if self.dimmer is not None:
                self._put(out, "dimmer", self._level(self.dimmer, self.dimmer["ranges"], bright))
            sh = self.shutter
            if self.on_off and hold is not None:     # (its shutter is all it has: open from 10 %, closed at black)
                shut = hold[0] == 1
                lit = ~self.hold_values(~lit, bright >= WHEEL_LIT_OUT, np.broadcast_to(off, lit.shape), hold, now, 0.0)
                if apart is not None:
                    opened, least = apart
                    opens = lit & shut
                    soon = opens & (now - opened < least)
                    opened[opens & ~soon] = now
                    hold[0][soon], lit = 1, lit & ~soon
            if sh is not None:
                on = self._level(sh, sh["ranges"], bright) if self.sh_dims else self.sh_open
                self._put(out, "shutter", np.where(lit, on, self.sh_closed))
            if self.wheel is not None:
                away = off if wheel_off is None else np.asarray(wheel_off, bool)
                src = rgb if choose is None else np.where(away[..., None, None], 0.0, choose) if away.ndim else \
                    (np.zeros_like(choose) if away else choose)
                at = np.clip(src.max(axis=(1, 2)), 0.0, 1.0) if src.size else np.zeros(len(src))
                self._put(out, "color_wheel", self.wheel_values(src, at >= WHEEL_LIT_OUT, wheel, now, gap,
                                                                np.broadcast_to(away, at.shape)))
        if self.dark_hold:
            black = (rgb.max(axis=(1, 2)) <= 0) if rgb.size else np.ones(len(rgb), bool)
            if hold is not None:
                bright = np.clip(rgb.max(axis=(1, 2)), 0.0, 1.0) if rgb.size else np.zeros(len(rgb))
                black = self.hold_values(black, bright >= WHEEL_LIT_OUT, np.broadcast_to(off, black.shape), hold, now,
                                         gap)
            if black.any():
                sub = out[black]
                for a, v in self.dark_hold:
                    self._put(sub, a, v)
                out[black] = sub
        return out


def goes_dark(fx):
    """Has a fixture of these clean channels anything that can make it dark? (A head with only pan, tilt and gobo hasn't; nor has the
    colour wheel that the effect drives, which only stands elsewhere.)"""
    return _goes_dark(json.dumps(fx["channels"], sort_keys=True, default=str), fx.get("cells") or 1)


@functools.lru_cache(maxsize=512)                # (every head of a room is asked whenever the room is read: once per profile is enough)
def _goes_dark(channels, cells):
    f = Fixture({"channels": json.loads(channels), "cells": cells})
    one = np.ones((1, f.cells, 3))
    differs = (f.stack(one) != f.stack(one, True))[0]
    if f.wheel is not None:
        differs[[at for (a, _fine), at in f.pos.items() if a == "color_wheel"]] = False
    return bool(differs.any())


# ------------------------------------------------------------------ universes ----
# universes.json (the office: mapping/universes.json, only while there are some): [{"id": "u-...", "name", "outputs":
# [{"protocol", "ip" | "port" and "kind", "universe", "priority"?}]}]. A fixture names its universe by id; the universe
# is filled once a frame and its 512 channels go to each of its outputs. Pixel controllers keep their own addressing.
U_ID_RE = re.compile(r"^u-[A-Za-z0-9_-]{1,40}\Z")
MAX_UNIVERSE_LIST = 256                          # universes in a project's list
MAX_OUTPUTS = 4                                  # outputs per universe
MAX_UNIVERSES_JSON = 256 * 1024
OUT_KEYS = ("protocol", "ip", "port", "kind", "universe", "priority", "address_dropped")
OLD_ADDR = ("protocol", "ip", "port", "kind", "priority", "address_dropped", "universes", "width", "pixel", "footprint")


def is_fixture(d):
    """A fixture in the form of phase 14a: a universe by id, no protocol of its own."""
    return isinstance(d, dict) and d.get("fixture") is not None and d.get("protocol") is None and not d.get("virtual")


def looks_like_fixture(d):
    """A fixture in either form, or one broken by hand: an entry with a "fixture", not virtual."""
    return isinstance(d, dict) and d.get("fixture") is not None and not d.get("virtual")


BROKEN = "Its entry in devices.json can't be read (changed by hand?)."


def fixture_error(d):
    """Why a fixture can't be used (devices.json changed by hand), or None. Such a fixture sends nothing."""
    try:
        clean_network(d, d.get("name") or d.get("mac"), d.get("strips"))
        return None
    except ProjectError as e:
        return str(e)
    except (TypeError, KeyError, AttributeError, ValueError):
        return BROKEN


def is_old_fixture(d):
    """A fixture as phases 9-13 wrote it: its own protocol, address and universe number."""
    return isinstance(d, dict) and d.get("fixture") is not None and d.get("protocol") is not None and not d.get("virtual")


def clean_output(o, what):
    """One output of a universe: {"protocol", "ip" (Art-Net, sACN) or "port" and "kind" (USB DMX), "universe",
    "priority" (sACN)}."""
    if not isinstance(o, dict):
        raise ProjectError(f"{what} isn't an object.")
    proto = o.get("protocol")
    if not isinstance(proto, str) or proto not in PROTOCOLS:
        raise ProjectError(f"{what}: protocol must be \"artnet\", \"sacn\" or \"usbdmx\".")
    lo, hi = UNIVERSES[proto]
    out = {**_extra(o, OUT_KEYS), "protocol": proto}
    if proto == "usbdmx":
        out.update(_usb_fields(o, what))
        out["universe"] = 0
    else:
        out["ip"] = clean_host(o["ip"], what) if o.get("ip") not in (None, "") else None
        out["universe"] = _whole(o.get("universe"), f"{what}: the {LABELS[proto]} universe", lo, hi, lo)
    if proto == "sacn":
        out["priority"] = _whole(o.get("priority"), f"{what}: the sACN priority", 1, 200, 100)
    if o.get("address_dropped") is True and host_of(out) is None:
        out["address_dropped"] = True            # imported: nothing is sent until someone sets the address
    return out


def output_key(o):
    return o["protocol"], host_of(o), o["universe"]


def key_text(key):
    """(protocol, address or port, universe) -> "artnet:192.168.1.70:0" (no address: "sacn::1")."""
    return f"{key[0]}:{key[1] or ''}:{key[2]}"


def parse_key(text):
    """key_text's inverse, or None."""
    if not isinstance(text, str) or len(text) > 300:
        return None
    proto, _, rest = text.partition(":")
    host, _, n = rest.rpartition(":")
    if proto not in PROTOCOLS or not n.isdigit() or len(n) > 6:
        return None
    return proto, host or None, int(n)


def sends(o):
    """Does this output have somewhere to send (sACN without an address: multicast)?"""
    return not o.get("address_dropped") and (host_of(o) is not None or o["protocol"] == "sacn")


BOTH = "Universe {} is sent both to an address and by multicast: a controller that gets both may flicker."


def output_name(o):
    """A universe's name made from its first output: "Art-Net 0 · 192.168.1.70"."""
    p, h = o["protocol"], host_of(o)
    if p == "usbdmx":
        name = f"USB DMX · {h or 'no port'}"
    else:
        name = f"{LABELS[p]} {o['universe']} · {h or ('multicast' if sends(o) else 'no address')}"
    return name[:projects.MAX_NAME]


def new_universe_id(taken):
    uid = "u-" + uuid.uuid4().hex[:8]
    while uid in taken:
        uid = "u-" + uuid.uuid4().hex[:8]
    return uid


def derived_universe_id(u, at, taken):
    """The id of a universe written without one (a file edited by hand): from its place and contents, so every read
    of the same file gives it the same id (its fixtures can point at it)."""
    body = json.dumps([at, {k: v for k, v in u.items() if k != "id"}], sort_keys=True, default=str)
    k = 0
    while True:
        uid = "u-" + hashlib.sha1(f"{body}|{k}".encode("utf-8")).hexdigest()[:8]
        if uid not in taken:
            return uid
        k += 1


def clean_universes(raw, derive=False, first=1, given=None):
    """universes.json, checked: at most 256 universes, 1-4 outputs each. A universe without an id gets one (derive: a
    stable one, derived_universe_id, for a file read from disk; else a new one), and one without a name gets its
    first output's. first: the first one's number (in messages, and its place for derive); given: the ids taken."""
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise ProjectError("Universes: send a list.")
    if len(raw) > MAX_UNIVERSE_LIST:
        raise ProjectError(f"At most {MAX_UNIVERSE_LIST} universes in a project.")
    if given is None:
        given = {u["id"] for u in raw if isinstance(u, dict) and isinstance(u.get("id"), str)}
    out, ids = [], set()
    for i, u in enumerate(raw, first):
        if not isinstance(u, dict):
            raise ProjectError(f"Universe {i} isn't an object.")
        uid = u.get("id")
        if uid in (None, ""):
            uid = derived_universe_id(u, i, given | ids) if derive else new_universe_id(given | ids)
        elif not isinstance(uid, str) or not U_ID_RE.fullmatch(uid):
            raise ProjectError(f"Universe {i}: its id starts with u- and has letters, digits, _ and - (at most 42).")
        if uid in ids:
            raise ProjectError(f"Two universes have the id {uid}.")
        ids.add(uid)
        name = projects.clean_name(u["name"]) if u.get("name") not in (None, "") else None
        w = f"Universe “{name}”" if name else f"Universe {i}"
        outs = u.get("outputs")
        if not isinstance(outs, list) or not outs or len(outs) > MAX_OUTPUTS:
            raise ProjectError(f"{w}: give it 1 to {MAX_OUTPUTS} outputs, like [{{\"protocol\": \"artnet\", \"ip\": "
                               "\"192.168.1.70\", \"universe\": 0}].")
        outs = [clean_output(o, f"{w}, output {k}") for k, o in enumerate(outs, 1)]
        keys = [output_key(o) for o in outs if sends(o)]
        if len(set(keys)) < len(keys):
            dup = next(o for o in outs if sends(o) and keys.count(output_key(o)) > 1)
            raise ProjectError(f"{w}: two of its outputs send to the same universe ({output_name(dup)}).")
        out.append({**_extra(u, ("id", "name", "outputs")), "id": uid, "name": name or output_name(outs[0]),
                    "outputs": outs})
    projects.check_text(out)
    if len(json.dumps(out, ensure_ascii=False).encode("utf-8")) > MAX_UNIVERSES_JSON:
        raise ProjectError(f"The universes are too big (at most {MAX_UNIVERSES_JSON // 1024} kB).")
    return out


_ADDRESS_IN_NAME = re.compile(r"(\d{1,3}(\.\d{1,3}){3}|COM\d{1,3}|[A-Za-z0-9-]+\.local)\Z")


def universes_without_addresses(universes):
    """For an export or an import: every output loses its address or port (drop_address), and a name that is its
    first output's made-up one with the address in it ("Art-Net 3 · 10.254.0.40", "USB DMX · COM3") loses the
    address too ("Art-Net 3", "USB DMX"; " (2)"… if taken). A name someone typed stays."""
    out = []
    for u in universes:
        name, o = u.get("name"), (u.get("outputs") or [None])[0]
        if isinstance(name, str) and isinstance(o, dict) and o.get("protocol") in LABELS:
            base = LABELS["usbdmx"] if o["protocol"] == "usbdmx" else f"{LABELS[o['protocol']]} {o.get('universe')}"
            rest = name[len(base) + 3:] if name.startswith(base + " · ") else None
            if rest is not None and (name == output_name(o) if host_of(o) else _ADDRESS_IN_NAME.match(rest)):
                name = unique_name(base, out + [x for x in universes if x is not u])
        out.append({**u, "name": name, "outputs": [drop_address(o) for o in u["outputs"]]})
    return out


def _same_output(a, b):
    return output_key(a) == output_key(b) and a.get("kind") == b.get("kind") and \
        bool(a.get("address_dropped")) == bool(b.get("address_dropped"))


def find_universe(universes, o):
    """(the first universe with o among its outputs (protocol, address or port, number, kind), that output), or
    (None, None)."""
    for u in universes:
        for x in u["outputs"]:
            if _same_output(x, o):
                return u, x
    return None, None


NO_PROFILE = "Its profile isn't in this project: choose one."
HELD_CLOSED = "Its shutter is held closed, so it stays dark: the shutter's home value is in a strobe range. Give the " \
              "shutter an open range."


def unique_name(name, universes):
    """name, or "name (2)", "name (3)"… if a universe has it already."""
    taken, k, out = {u.get("name") for u in universes}, 1, name
    while out in taken:
        k += 1
        tail = f" ({k})"
        out = name[:projects.MAX_NAME - len(tail)] + tail
    return out


def old_output(c):
    """The output an old-style fixture (clean_network's form with a protocol) sent to."""
    if c["protocol"] == "usbdmx":
        o = {"protocol": "usbdmx", "port": c.get("port"), "kind": c.get("kind") or "opendmx", "universe": 0}
    else:
        o = {"protocol": c["protocol"], "ip": c.get("ip"), "universe": c["universe"]}
    if c["protocol"] == "sacn":
        o["priority"] = c.get("priority", 100)
    if c.get("address_dropped"):
        o["address_dropped"] = True
    return o


def migrate_fixtures(devices, universes, notes=None):
    """Fixtures as phases 9-13 wrote them (their own protocol, address and universe number) -> the form of phase 14a:
    each one points at the first universe that has what it sent to among its outputs, found or made (one per distinct
    protocol, address or port, number and kind, named after it, "… (2)" if that name is taken); for sACN that output
    takes the higher priority, which is what was sent. A fixture broken by hand is left as it is (it sends nothing
    either way). notes: a list that gets a sentence for each two fixtures of an export (no addresses) that now share
    channels in one universe: they may have been on two nodes, which the file no longer says (phases 9-13 allowed
    twins on one node, so they aren't split). -> (devices, universes, changed)."""
    us = [{**u, "outputs": [dict(o) for o in u["outputs"]]} for u in universes]
    out, changed = [], False
    spans = {}                                   # universe id -> [(first, last channel, name)] of address-less fixtures
    for d in devices:
        if not is_old_fixture(d):
            out.append(d)
            continue
        try:
            c = clean_network(d, d.get("name") or d.get("mac"), d["strips"])
        except (ProjectError, TypeError, KeyError, AttributeError):
            out.append(d)
            continue
        o = old_output(c)
        u, x = find_universe(us, o)
        if u is None:
            if len(us) >= MAX_UNIVERSE_LIST:
                raise ProjectError(f"At most {MAX_UNIVERSE_LIST} universes in a project.")
            u = {"id": new_universe_id({x["id"] for x in us}), "name": unique_name(output_name(o), us), "outputs": [o]}
            us.append(u)
        elif o["protocol"] == "sacn" and o["priority"] > x.get("priority", 100):
            x["priority"] = o["priority"]
        if notes is not None and o.get("address_dropped"):
            a, b, name = c["channel"], c["channel"] + width(c) - 1, c.get("name") or d.get("name") or d.get("mac")
            have = spans.setdefault(u["id"], [])
            hit = next((h for h in have if h[0] <= b and a <= h[1]), None)
            if hit is not None and len(notes) < 32:
                where = "interface" if o["protocol"] == "usbdmx" else "node"
                notes.append(f"“{hit[2]}” and “{name}” use the same channels of {u['name']}. The file has no addresses, "
                             f"so it doesn't say whether they were on one {where}: if not, give one of them a universe "
                             "of its own (Outputs › Patch).")
            have.append((a, b, name))
        out.append({**{k: v for k, v in d.items() if k not in OLD_ADDR}, "universe": u["id"], "channel": c["channel"],
                    "fixture": c["fixture"]})
        changed = True
    return out, us, changed


def fixtures_in(devices, uid):
    return [d for d in devices if is_fixture(d) and d.get("universe") == uid]


def patch(devices, universes=(), custom=()):
    """The patch view (Outputs › Patch). -> {"universes": [{"id", "name", "outputs": [{..., "key", "error"}], "used",
    "fixtures", "parts"}], "pixels": [{"key", "protocol", "ip" (USB: "port"), "universe", "used", "clash", "parts"}],
    "fixtures": [{"mac", "name", "profile", "profile_name", "universe", "universe_name", "channel", "to", "width",
    "cells", "values", "state", "error", "shared", "overlaps"}]}; a part is {"mac", "name", "from", "to", "fixture",
    "cells", "shared", "overlaps"}. Fixtures in one universe with the same first channel, channel list, cells and values
    are "shared" (they get the same values: one fixture run as two), whatever their profiles are called; any other two
    whose channels meet "overlap". The errors are the sender's (PixelPlan): one rule for both. A fixture that can't be
    read (devices.json changed by hand) is a row with state "broken", the reason in "error" and null for what can't be
    read, after all the others; it sends nothing (one stored by reference whose profile is gone from fixtures.json
    is such a row with state "no_profile"). state: "no_universe", "no_profile" (sends nothing), "overlap", "choose_profile" (a QLC+ import's
    fixture with no matching profile: its channels held at 0), "no_output", "shared", "ok" or "broken", the first that
    applies; "error" also says why a choose_profile fixture's universe sends nothing. "warning": HELD_CLOSED (a
    profile stored before check_safe whose shutter has nothing safe to open to), else null."""
    net, off, broken = [], 0, []
    for d in devices:
        strips = d.get("strips") if isinstance(d, dict) else None
        ok = isinstance(strips, list) and all(isinstance(n, int) and not isinstance(n, bool) for n in strips)
        if is_network(d) and ok:
            name = d.get("name") or d.get("mac")
            try:
                net.append(({**d, **clean_network(d, name, strips), "name": name}, off))
            except (ProjectError, TypeError, KeyError, AttributeError, ValueError) as e:    # (changed by hand: sends nothing)
                if looks_like_fixture(d):
                    broken.append((d, str(e) if isinstance(e, ProjectError) else BROKEN))
        elif looks_like_fixture(d) and isinstance(d.get("mac"), str):
            broken.append((d, fixture_error(d) or BROKEN))
        off += sum(strips) if ok else 0
    plan = PixelPlan(net, universes, profiles=[p["id"] for p in custom or ()])
    rows = {}
    for dev in plan.devices:
        c, fx, fp = dev["d"], dev["d"].get("fixture"), dev["fp"]
        same = (profile_id(fx["channels"], fx["cells"]), json.dumps(fx.get("values") or {})) if fx else None   # (_twins)

        def part(a, b):
            return {"mac": c["mac"], "name": c["name"], "from": a, "to": b, "fixture": fx["profile"] if fx else None,
                    "cells": fx["cells"] if fx else None, "same": same, "shared": [], "overlaps": []}
        if dev["uid"] is not None:
            if dev["idx"] is not None:
                dev["part"] = part(c["channel"], c["channel"] + fp - 1)
                rows.setdefault(("u", dev["uid"]), []).append(dev["part"])
            continue
        u, ch = spread(units(c, dev["n"]), c["channel"], fp)
        for k in np.unique(u).tolist():
            at, key = ch[u == k], (c["protocol"], host_of(c), c["universe"] + k)
            rows.setdefault(("u", plan.ukey[key]) if key in plan.ukey else ("k", key), []).append(
                part(int(at.min()) + 1, int(at.max()) + fp))
    used = {}
    for rid, parts in rows.items():
        parts.sort(key=lambda p: (p["from"], p["to"]))
        for i, a in enumerate(parts):
            for b in parts[i + 1:]:
                if b["from"] > a["to"]:
                    break
                twin = a["same"] is not None and a["same"] == b["same"] and a["from"] == b["from"]
                a["shared" if twin else "overlaps"].append(b["name"])
                b["shared" if twin else "overlaps"].append(a["name"])
        taken = set()
        for p in parts:
            taken.update(range(p["from"], p["to"] + 1))
            p.pop("same")
        used[rid] = len(taken)
    out_u = []
    for ent in plan.unis:
        u, parts = ent["u"], rows.get(("u", ent["u"]["id"]), [])
        out_u.append({**u, "outputs": [{**o, "key": key_text(output_key(o)), "name": output_name(o), "error": e,
                                        "warning": w} for o, e, w in zip(u["outputs"], ent["errors"], ent["warnings"])],
                      "used": used.get(("u", u["id"]), 0), "fixtures": sum(p["fixture"] is not None for p in parts),
                      "parts": parts})
    out_p = []
    for (_, key), parts in sorted(((r, p) for r, p in rows.items() if r[0] == "k"),
                                  key=lambda r: (r[0][1][0], r[0][1][1] or "", r[0][1][2])):
        usb = key[0] == "usbdmx"
        out_p.append({"key": key_text(key), "protocol": key[0], "ip": None if usb else key[1],
                      **({"port": key[1]} if usb else {}), "universe": key[2], "used": used[("k", key)],
                      "clash": plan.uowner.get(key), "parts": parts})
    names = {p["id"]: p["name"] for p in list(BUILTIN) + list(custom or ())}
    order = {u["id"]: k for k, u in enumerate(universes)}
    fixtures = []
    for dev in plan.devices:
        if dev["uid"] is None:
            continue
        c, ent, p = dev["d"], plan.uni.get(dev["uid"]), dev.get("part") or {}
        fx = c["fixture"]
        if ent is None:
            state = "no_universe"
        elif dev.get("no_profile"):
            state = "no_profile"                 # (its profile was deleted by hand, or an import left it out)
        elif p.get("overlaps"):
            state = "overlap"
        elif (c.get("qlcplus") or {}).get("choose_profile"):
            state = "choose_profile"             # (imported, no matching profile: its channels held at 0; a universe
        elif not ent["keys"]:                    # without an address stays in "error")
            state = "no_output"
        else:
            state = "shared" if p.get("shared") else "ok"
        error = dev["error"] or (f"Shares channels with {', '.join(p['overlaps'])}." if p.get("overlaps") else None)
        fixtures.append({"mac": c["mac"], "name": c["name"], "profile": fx["profile"], "profile_name": names.get(fx["profile"]),
                         "universe": dev["uid"], "universe_name": ent["u"]["name"] if ent else None,
                         "channel": c["channel"], "to": c["channel"] + dev["fp"] - 1, "width": dev["fp"],
                         "cells": fx["cells"], "values": dict(fx.get("values") or {}), "effects": fx.get("effects") is True,
                         "state": state, "error": error,
                         "shared": list(p.get("shared") or []), "overlaps": list(p.get("overlaps") or []),
                         "warning": HELD_CLOSED if dev["fx"] is not None and dev["fx"].held_closed else None})
    fixtures.sort(key=lambda f: (order.get(f["universe"], len(order)), f["channel"], f["name"]))
    for d, error in broken:                      # (last: what can be read of them, the rest null)
        fx, ch = d.get("fixture"), d.get("channel")
        prof = fx.get("profile") if isinstance(fx, dict) and isinstance(fx.get("profile"), str) else None
        uid = d.get("universe") if isinstance(d.get("universe"), str) and d.get("universe") in plan.uni else None
        ch = ch if isinstance(ch, int) and not isinstance(ch, bool) and 1 <= ch <= 512 else None
        w = cells = None                         # (its width: from its own channels, else from its profile's)
        pr = next((x for x in list(BUILTIN) + list(custom or ()) if x["id"] == prof), None)
        for src in (fx, {"profile": prof, "channels": pr["channels"], "cells": pr.get("cells", 1)} if pr else None):
            try:
                cf = clean_fixture(src)
                w, cells = width({"fixture": cf}), cf["cells"]
                break
            except (ProjectError, TypeError, KeyError, AttributeError, ValueError):
                continue
        fits = ch is not None and w is not None and ch + w - 1 <= 512
        gone = pr is None and isinstance(fx, dict) and "channels" not in fx and str(prof).startswith("c-")
        if gone:                                 # (stored by reference, its profile deleted from fixtures.json by hand)
            error = NO_PROFILE
        fixtures.append({"mac": d["mac"], "name": str(d.get("name") or d["mac"]), "profile": prof,
                         "profile_name": names.get(prof), "universe": uid,
                         "universe_name": plan.uni[uid]["u"]["name"] if uid else None,
                         "channel": ch, "to": ch + w - 1 if fits else None, "width": w, "cells": cells, "values": {},
                         "state": "no_profile" if gone else "broken", "error": error, "shared": [], "overlaps": [],
                         "warning": None})
    return {"universes": out_u, "pixels": out_p, "fixtures": fixtures}


def bulk(spec, custom=(), names=(), universes=()):
    """"Add several fixtures": {"profile", "count", "universe": "u-...", "channel"?, "step"?, "name"?} -> new devices,
    named "<name> 1..N" (numbered on from the highest such name there is), each a strip of one LED (or its cells), one
    after the other from the first address in steps of "step" channels (the profile's width unless given). One that
    doesn't fit in the rest of a universe starts at channel 1 of the next universe of the list.
    The form of phases 9-13 still works: "protocol"?, "ip"? (USB DMX: "port" and "kind"), "universe" as a number,
    "priority"? (the next universe is the next number); the store moves those fixtures to their universes."""
    if not isinstance(spec, dict):
        raise ProjectError("Send the fixtures as an object: {\"profile\", \"count\", \"universe\", \"channel\"}.")
    prof = find_profile(spec.get("profile"), custom)
    count = _whole(spec.get("count"), "How many fixtures", 1, projects.MAX_FIXTURES)
    fx = clean_fixture({"profile": prof["id"], "channels": prof["channels"], "cells": prof.get("cells", 1)},
                       f"The profile “{prof['name']}”")
    w = width({"fixture": fx})
    ch = _whole(spec.get("channel"), "The first address", 1, 512, 1)
    step = _whole(spec.get("step"), "The step between two fixtures", 0, 512, w)
    if ch + w - 1 > 512:
        raise ProjectError(f"The first fixture's {w} channels don't fit from channel {ch} to 512. Start at channel "
                           f"{513 - w} or lower.")
    base = projects.clean_name(spec["name"] if spec.get("name") not in (None, "") else "Par")
    base = base[:projects.MAX_NAME - 5].rstrip()
    pat = re.compile(re.escape(base) + r" (\d{1,4})\Z", re.I)
    first = 1 + max([int(m[1]) for m in (pat.match(str(n)) for n in names) if m] + [0])
    out = []
    if isinstance(spec.get("universe"), str) and spec.get("protocol") is None:
        ids = [u["id"] for u in universes]
        if spec["universe"] not in ids:
            raise projects.NotFound("No such universe: choose one of the project's universes (Outputs › Patch).")
        k = ids.index(spec["universe"])
        for i in range(count):
            if ch + w - 1 > 512:
                k, ch = k + 1, 1
                if k >= len(ids):
                    raise ProjectError(f"The fixtures don't fit in the universes from “{universes[ids.index(spec['universe'])]['name']}” "
                                       f"on: {i} of {count} do. Add a universe after it, or start lower.")
            out.append({"mac": "n-" + uuid.uuid4().hex[:8], "name": f"{base} {first + i}", "strips": [fx["cells"]],
                        "universe": ids[k], "channel": ch, "fixture": dict(fx)})
            ch += step
        return out
    proto = spec.get("protocol", "artnet")
    if not isinstance(proto, str) or proto not in PROTOCOLS:
        raise ProjectError("protocol must be \"artnet\", \"sacn\" or \"usbdmx\".")
    lo, hi = UNIVERSES[proto]
    usb = _usb_fields(spec, "The fixtures") if proto == "usbdmx" else None
    uni = _whole(spec.get("universe"), f"The {LABELS[proto]} universe", lo, hi, lo)
    ip = clean_host(spec["ip"], "The fixtures") if spec.get("ip") not in (None, "") else None
    for i in range(count):
        if ch + w - 1 > 512:
            uni, ch = uni + 1, 1
        if uni > hi and usb:
            raise ProjectError(f"The fixtures don't fit in the 512 channels of the USB DMX interface: {i} of {count} do.")
        if uni > hi:
            raise ProjectError(f"The fixtures run past universe {hi}, where {LABELS[proto]} ends.")
        out.append({"mac": "n-" + uuid.uuid4().hex[:8], "name": f"{base} {first + i}", "strips": [fx["cells"]],
                    "protocol": proto, **(usb or {"ip": ip}), "universe": uni, "channel": ch, "fixture": dict(fx),
                    **({"priority": spec["priority"]} if spec.get("priority") is not None and not usb else {})})
        ch += step
    return out


def artdmx(universe, seq, data):
    """An ArtDmx packet (protocol version 14); seq 1..255 (0 would mean "no sequence")."""
    return (b"Art-Net\0" + struct.pack("<H", 0x5000)
            + struct.pack(">HBBBBH", 14, seq, 0, universe & 0xFF, universe >> 8 & 0x7F, len(data)) + data)


CID = uuid.uuid5(uuid.NAMESPACE_DNS, f"roomlights.{socket.gethostname().lower()}").bytes     # the same at every start


def e131(universe, seq, data, priority=100, terminated=False, cid=CID, name=SOURCE_NAME):
    """An E1.31 (sACN) data packet: the root, framing and DMP layers."""
    n = 126 + len(data)
    return b"".join((
        struct.pack(">HH12sHI16s", 0x10, 0, b"ASC-E1.17\0\0\0", 0x7000 | n - 16, 4, cid),
        struct.pack(">HI64sBHBBH", 0x7000 | n - 38, 2, name.encode()[:63], priority, 0, seq, 0x40 if terminated else 0, universe),
        struct.pack(">HBBHHHB", 0x7000 | n - 115, 2, 0xA1, 0, 1, 1 + len(data), 0), data))


def multicast(universe):
    return f"239.255.{universe >> 8}.{universe & 255}"


class PixelPlan:
    """The Art-Net, sACN and USB DMX output of the project on the lights as whole universes: one row of 512 channels per
    universe of universes.json (its fixtures; the row goes to each of its outputs), and one per (protocol, address,
    universe) of the pixel controllers. Devices that share such a universe (several behind a node) go in one packet:
    two would overwrite each other. A pixel controller that sends to one of a universe's outputs writes into that
    universe's row (as fixtures and pixels on one address always did); only channels that two of them use are an
    error, named on both. Two universes that send to the same (protocol, address, universe) clash: the one that comes
    first in the list sends, the other gets an error naming it. A universe that nothing writes into (no fixtures,
    no pixels) sends nothing."""

    def __init__(self, devices, universes=(), old=None, profiles=None):
        """devices: [(device, its first LED in the room)], clean (clean_network); universes: clean_universes;
        profiles: the ids of the project's own fixture profiles (a fixture whose profile is neither one of them nor
        built in sends nothing: NO_PROFILE), or None not to check."""
        self.known = None if profiles is None else {p["id"] for p in BUILTIN} | set(profiles)
        self.devices, self.rows, self.priority = [], {}, {}      # rows: (protocol, host, universe) -> row of buf
        self.kinds = {}                          # a USB DMX universe (protocol, port, 0) -> its interface's kind
        self.unis, self.uni, self.uowner = [], {}, {}            # the universes; by id; key -> the universe that sends it
        self.ukey = {}                           # key -> the id of the universe that sends it
        self.last_fill = None                    # (time.monotonic of the last fill: the universe monitor's "live")
        self.filled = None                       # a copy of buf after the last whole fill (the monitor reads this)
        self.wheel_gap = WHEEL_GAP               # a colour wheel's least time on a slot (Outputs.frame: Calm)
        self.apart = 0.0                         # s between two openings of an open-and-close shutter (the strobe limit)
        n_rows = 0
        for u in universes:
            ent = {"u": u, "row": n_rows, "keys": [], "errors": []}
            n_rows += 1
            for o in u["outputs"]:
                key, err = output_key(o), None
                usb = o["protocol"] == "usbdmx"
                if not sends(o):
                    err = "Set the port." if usb else "Set the address."
                elif key in self.uowner:
                    err = (f"“{u['name']}” and “{self.uowner[key]}” both send to {output_name(o)}: this output of "
                           f"“{u['name']}” sends nothing.") if not usb else \
                        (f"“{u['name']}” and “{self.uowner[key]}” both use the USB interface on {host_of(o)}: this "
                         f"output of “{u['name']}” sends nothing.")
                elif usb and self.kinds.get(key, o["kind"]) != o["kind"]:
                    err = "The same USB interface is set up as another kind: give both the same kind."
                elif len(self.rows) >= MAX_UNIVERSES:
                    err = f"The project uses more than {MAX_UNIVERSES} universes: this output sends nothing."
                else:
                    self.rows[key], self.uowner[key], self.ukey[key] = ent["row"], u["name"], u["id"]
                    self.priority[key] = o.get("priority", 100)
                    ent["keys"].append(key)
                    if usb:
                        self.kinds[key] = o["kind"]
                ent["errors"].append(err)
            self.unis.append(ent)
            self.uni[u["id"]] = ent
        for d, off in devices:
            n = sum(d["strips"])
            fx = fixture_of(d["fixture"]) if d.get("fixture") else None
            new = is_fixture(d)
            dev = {"d": d, "off": off, "n": n, "error": None, "idx": None, "keys": [], "fx": fx, "fp": width(d),
                   "merge": False, "shared": None, "uid": d["universe"] if new else None,
                   "universes": None if new else universe_range(d, n)}
            self.devices.append(dev)
            if new:                              # a fixture: its universe's row, sent to the universe's outputs
                ent = self.uni.get(d["universe"])
                if ent is None:
                    dev["error"] = "Its universe is gone (the file was changed by hand?). Choose another universe."
                    continue
                if self.known is not None and d["fixture"]["profile"] not in self.known:
                    dev["error"], dev["no_profile"] = NO_PROFILE, True
                    continue
                dev["keys"] = list(ent["keys"])
                if not ent["keys"]:
                    why = next((e for e in ent["errors"] if e), "")
                    dev["error"] = f"Universe “{ent['u']['name']}” sends nothing: {why[:1].lower()}{why[1:]}"
                dev["idx"] = (ent["row"] * 512 + d["channel"] - 1 + np.arange(dev["fp"]))[None]
                continue
            host, usb = host_of(d), d["protocol"] == "usbdmx"
            if d.get("address_dropped") or (host is None and d["protocol"] in ("artnet", "usbdmx")):
                dev["error"] = "Set the port." if usb else "Set the address."
                continue
            if usb and self.kinds.get((d["protocol"], host, 0), d["kind"]) != d["kind"]:
                other = next((x["d"]["name"] for x in self.devices if x["keys"] == [(d["protocol"], host, 0)]), None)
                dev["error"] = (f"Sent to the same USB interface as {other}, as another kind: give both the same kind."
                                if other else "The same USB interface is set up as another kind: give both the same kind.")
                continue
            keys = universe_keys(d)                # (one of a universe's: into its row)
            if len(self.rows.keys() | keys) > MAX_UNIVERSES:
                dev["error"] = f"The project uses more than {MAX_UNIVERSES} universes: nothing is sent to this device."
                continue
            u, c = spread(units(d, n), d["channel"], dev["fp"])
            rows = np.zeros(int(u[-1]) + 1, np.int64)
            for k in range(int(u[0]), int(u[-1]) + 1):
                key = (d["protocol"], host, d["universe"] + k)
                if key not in self.rows:
                    self.rows[key], n_rows = n_rows, n_rows + 1
                rows[k] = self.rows[key]
                self.priority[key] = max(self.priority.get(key, 0), d.get("priority", 100))
                dev["keys"].append(key)
                if usb:
                    self.kinds[key] = d["kind"]
            dev["idx"] = (rows[u] * 512 + c)[:, None] + np.arange(dev["fp"] if fx else len(d["pixel"]))
        used = {r for dev in self.devices if dev["idx"] is not None for r in
                {int(i) // 512 for i in dev["idx"][:, 0].tolist()}}
        for key in [k for k, r in self.rows.items() if k in self.ukey and r not in used]:
            del self.rows[key]                   # (a universe without fixtures or pixels: nothing to send)
            self.priority.pop(key, None)
        taken = np.full(n_rows * 512, -1, np.int32)
        both = {k[2] for k in self.rows if k[0] == "sacn" and k[1] is None}
        both &= {k[2] for k in self.rows if k[0] == "sacn" and k[1] is not None}
        for ent in self.unis:                    # (on the universe's output that takes part, not on its fixtures)
            ent["warnings"] = [BOTH.format(o["universe"]) if o["protocol"] == "sacn" and o["universe"] in both
                               and output_key(o) in self.rows else None for o in ent["u"]["outputs"]]
        for k, dev in enumerate(self.devices):
            dev["lead"] = k
            if dev["idx"] is not None:           # (a fixture's unused channels are its own too)
                own = dev["idx"][:, :1] + np.arange(dev["fp"])
                others = [o for o in np.unique(taken[own]).tolist() if o >= 0]
                twins = [o for o in others if self._twins(self.devices[o], dev)]
                other = max(set(others) - set(twins), default=-1)
                twice = sorted(both & {u for p, _, u in dev["keys"] if p == "sacn"})
                if other >= 0:
                    dev["error"] = (f"Uses the same channels as {self.devices[other]['d']['name']}: "
                                    "change its universe or channel.")
                    if self.devices[other]["error"] is None:      # (named on both)
                        self.devices[other]["error"] = (f"Uses the same channels as {dev['d']['name']}: "
                                                        "change its universe or channel.")
                elif twice and dev["uid"] is None:      # (a pixel controller; a universe's output says it itself)
                    dev["error"] = BOTH.format(twice[0])
                if twins and other < 0:          # one fixture run as two: the highest colour of each LED wins (HTP)
                    dev["merge"], dev["shared"] = True, self.devices[twins[0]]["d"]["name"]
                    dev["lead"] = self.devices[twins[0]]["lead"]
                taken[own] = k
        self.buf = np.zeros((n_rows, 512), np.uint8)
        self.fine = any(dev["fx"] is not None and (dev["fx"].fine or dev["fx"].wheel is not None) and dev["idx"] is not None
                        for dev in self.devices)        # (16-bit colours wanted: fine channels, or a wheel to choose)
        self._batch(old)

    def _batch(self, old=None):
        """The fixtures by channel list and cells, so fill() converts each such group in one go. Twins are one row:
        their LEDs' colours merge first (the highest of each), then convert once, so a dimmer or a CMY or 16-bit
        channel is never the maximum of two converted values. base: each row's held values; wheel: a driven colour
        wheel's state per row (kept from the old plan by MAC). rest: what each universe gets when its stream ends."""
        groups = {}
        for dev in self.devices:
            if dev["fx"] is None or dev["idx"] is None:
                continue
            fx = dev["d"]["fixture"]
            g = groups.setdefault(profile_id(fx["channels"], fx["cells"]), {"fx": dev["fx"], "rows": {}, "macs": {}})
            g["rows"].setdefault(dev["lead"], []).append(dev["off"])
            g["macs"].setdefault(dev["lead"], []).append(dev["d"]["mac"])
        was, opened = (old.wheel_state(), old.openings()) if old is not None else ({}, {})
        self.batches, fine = [], []
        for sig, g in groups.items():
            fx, leads = g["fx"], list(g["rows"])
            cell = np.arange(fx.cells)
            offs = [g["rows"][k] for k in leads]
            b = {"fx": fx, "offs": offs, "idx": np.stack([self.devices[k]["idx"][0] for k in leads]),
                 "leds": np.array([o[0] for o in offs], np.intp)[:, None] + cell,
                 "twin_row": np.array([r for r, o in enumerate(offs) for _ in o[1:]], np.intp),
                 "twin_leds": np.array([t for o in offs for t in o[1:]], np.intp).reshape(-1, 1) + cell,
                 "base": np.stack([fx.base(self.devices[k]["d"]["fixture"].get("values")) for k in leads]),
                 "macs": [self.devices[k]["d"]["mac"] for k in leads], "twins": [g["macs"][k] for k in leads], "sig": sig, "wheel": None, "hold": None}
            if fx.wheel is not None:
                b["wheel"] = fx.wheel_state0(len(b["macs"]))
                for r, m in enumerate(b["macs"]):
                    for arr, v in zip(b["wheel"], was.get((m, sig), ())):
                        arr[r] = v
                b["wheel_at"] = [fx.pos[("color_wheel", False)]] + ([fx.pos[("color_wheel", True)]] if fx.wheel["fine"] else [])
            if fx.dark_hold or fx.on_off:
                b["hold"] = self._state([was.get((m, sig, "hold"), self.HOLD0) for m in b["macs"]])
            if opened and fx.on_off:
                b["opened"] = self._opened(b, opened)
            if fx.fine or fx.wheel is not None:  # (a wheel chooses its slot from the 16-bit colour)
                fine += [b["leds"].ravel(), b["twin_leds"].ravel()]
            self.batches.append(b)
        self.hi_leds = np.unique(np.concatenate(fine)) if fine else np.zeros(0, np.intp)    # (Outputs._hi's LEDs)
        for b in self.batches:
            if b["fx"].fine or b["fx"].wheel is not None:
                b["hi"], b["twin_hi"] = (np.searchsorted(self.hi_leds, b[k]) for k in ("leds", "twin_leds"))
        self.rest = np.zeros_like(self.buf)
        flat = self.rest.reshape(-1)
        for b in self.batches:
            flat[b["idx"]] = b["fx"].stack(np.zeros((len(b["idx"]), b["fx"].cells, 3)), True, b["base"], b["wheel"])
        self.rested = bool(self.rest.any()) or any(b["wheel"] is not None for b in self.batches)

    moves = None                                   # programmer.Moves: values in place of fixtures' own (Outputs.frame)
    limit = None                                   # limits.Guard: which moving heads must be dark (Outputs.frame)
    HOLD0 = (1, -np.inf, 1, np.inf)                # held closed as if dark: lit reopens at once (Fixture.hold_values)

    @staticmethod
    def _state(rows):
        return tuple(np.array([r[k] for r in rows], float if k % 2 else np.int64) for k in range(4))

    def keep_wheels(self, old):
        """Each driven colour wheel's and held-only fixture's state from old (the plan this one replaces), by MAC and
        profile."""
        was = old.wheel_state()
        opened = old.openings()
        for b in self.batches:
            if opened and b["fx"].on_off:
                b["opened"] = self._opened(b, opened)
            for kind, extra in (("wheel", ()), ("hold", ("hold",))):
                if b[kind] is not None:
                    for r, m in enumerate(b["macs"]):
                        st = was.get((m, b["sig"]) + extra)
                        if st is not None:
                            for arr, v in zip(b[kind], st):
                                arr[r] = v

    def openings(self):
        """{(mac, channel list and cells): when each open-and-close shutter last opened}, under a strobe limit."""
        return {(m, b["sig"]): b["opened"][r] for b in self.batches if b.get("opened") is not None
                for r, macs in enumerate(b["twins"]) for m in macs}

    @staticmethod
    def _opened(b, opened):
        return np.array([opened.get((m, b["sig"]), -np.inf) for m in b["macs"]])

    def wheel_state(self):
        """{(mac, channel list and cells): the wheel's state (Fixture.wheel_values)} of every driven colour wheel, and
        {(mac, channel list and cells, "hold"): Fixture.hold_values' state} of every held-only fixture. Twins (one row)
        each have it, so it stays when the first of them goes."""
        out = {}
        for b in self.batches:
            for kind, extra in (("wheel", ()), ("hold", ("hold",))):
                if b[kind] is not None:
                    for r, macs in enumerate(b["twins"]):
                        for m in macs:
                            out[(m, b["sig"]) + extra] = tuple(a[r].copy() if a.ndim > 1 else a[r].item()
                                                               for a in b[kind])
        return out

    @staticmethod
    def _twins(a, b):
        """Two fixtures with the same address, channel list, cells and values (the patch view's "shared")."""
        fa, fb = a["d"].get("fixture"), b["d"].get("fixture")
        return bool(fa and fb and a["idx"] is not None and np.array_equal(a["idx"], b["idx"])
                    and [fa["channels"], fa["cells"], fa.get("values") or {}] == [fb["channels"], fb["cells"],
                                                                                   fb.get("values") or {}])

    def fill(self, px, dark=False, hi=None, awake=(), now=None, raw=None):
        """px: every LED's bytes, (n, 3). dark: the lights are off (Turn off, Night, WLED's own look): fixtures send the
        levels of black and keep their fixed and held values (Fixture.stack). awake: the first LEDs of devices that
        Identify lights now, which aren't dark. hi: the colours of the LEDs in hi_leds in 16 bits (Outputs._hi), for
        fixtures with fine channels. now: time.monotonic() (a colour wheel moves at most every wheel_gap s). raw: a recording's
        universes (recording.py), (n, 512) bytes, and whether the fixtures get them as they are. If not (it fades, or the lights
        are dark), and where Identify lights one, their colours come from px, and everything else from it."""
        raw, exact = raw if raw is not None else (None, False)
        now = time.monotonic() if now is None else now
        flat = self.buf.reshape(-1)              # (channels no pixel uses stay 0)
        for dev in self.devices:
            if dev["idx"] is not None and dev["fx"] is None:
                a = dev["off"]
                flat[dev["idx"]] = channels(px[a:a + dev["n"]], dev["d"]["pixel"])
        rest, moves, limit, last = self.rest.reshape(-1), self.moves, self.limit, []         # (the same limit for the whole frame)
        for i, b in enumerate(self.batches):
            fx = b["fx"]
            row = raw.reshape(-1)[b["idx"]] if raw is not None and int(b["idx"].max()) < raw.size else None
            keep = None                          # the rows of a recording that stay as they are, where Identify lights others of them
            if row is not None and exact and not dark:
                self._replay(i, b, row, now, flat, rest, last)
                keep = np.array([not any(o in awake for o in offs) for offs in b["offs"]]) if awake else None
                if keep is None or keep.all():
                    continue
            if fx.fine and hi is not None:
                rgb = hi[b["hi"]] / 65535.0
                twin = hi[b["twin_hi"]] / 65535.0 if len(b["twin_row"]) else None
            else:
                rgb = px[b["leds"]] / 255.0
                twin = px[b["twin_leds"]] / 255.0 if len(b["twin_row"]) else None
            if twin is not None:
                np.maximum.at(rgb, b["twin_row"], twin)
            choose = None
            if fx.wheel is not None and hi is not None:
                choose = hi[b["hi"]] / 65535.0
                if len(b["twin_row"]):
                    np.maximum.at(choose, b["twin_row"], hi[b["twin_hi"]] / 65535.0)
            off = dark
            if dark and awake:
                off = np.array([not any(o in awake for o in offs) for offs in b["offs"]])
            base = row if row is not None else b["base"] if moves is None else moves.base(self, i, now)
            away = off
            ahead = moves.ahead if moves is not None else None
            if ahead is not None and row is None:              # (ahead.py: heads that go to their next cue in the dark; never a recording's)
                base, rgb, off, choose = ahead.step(self, i, moves, base, rgb, off, choose, awake, now)
            if limit is not None:                # (off limits: checked last, on what is sent; nothing lights such a head)
                may = limit.light(self, i, base, now)
                if may is not None:
                    choose = rgb if choose is None and fx.wheel is not None else choose      # (its colour stays as it fades up)
                    off, rgb = (may <= 0) | off, rgb * may[:, None, None]
            if self.apart and fx.on_off and b.get("opened") is None:
                b["opened"] = np.full(len(b["macs"]), -np.inf)
            out = fx.stack(rgb, off, base, b["wheel"], now, choose, self.wheel_gap, b["hold"], away,
                           (b["opened"], self.apart) if self.apart and fx.on_off else None)
            if keep is not None:
                out[keep] = row[keep]
            flat[b["idx"]] = out
            if limit is not None and may is not None and (may <= 0).any():
                last.append((b["idx"][may <= 0], out[may <= 0]))
            if b["wheel"] is not None:           # (a stream that ends leaves the wheel where it is)
                at = b["wheel_at"]
                rest[b["idx"][:, at]] = out[:, at]
        for idx, out in last:                    # (another fixture patched on the same channels can't light a head that must be dark)
            flat[idx] = out
        self.filled = self.buf.copy()            # (never a row half-way through a fill)
        self.last_fill = time.monotonic()

    def _replay(self, i, b, out, now, flat, rest, last):
        """Batch i as a recording has it. out: its channels, a copy. What is off limits now is dark, wherever it points."""
        may = self.limit.light(self, i, out, now) if self.limit is not None else None
        if may is not None and (away := may <= 0).any():
            dark = b["fx"].stack(np.zeros((int(away.sum()), b["fx"].cells, 3)), True, out[away])
            if b["wheel"] is not None:           # (its colour wheel goes on as recorded)
                dark[:, b["wheel_at"]] = out[away][:, b["wheel_at"]]
            out[away] = dark
            last.append((b["idx"][away], dark))
        flat[b["idx"]] = out
        if b["wheel"] is not None:
            rest[b["idx"][:, b["wheel_at"]]] = out[:, b["wheel_at"]]


class PixelOut:
    """Sends the universes (the outputs thread)."""

    def __init__(self, sender, ports=None):
        self.sender, self.ports = sender, {**PORTS, **(ports or {})}
        self.seq = {}                            # (protocol, address, universe) -> the last sequence number
        self.live = {}                           # the universes being sent: (protocol, address, universe) -> (priority, host)
        self.last = []                           # the last packets of those that aren't any more: [(when, key, priority, end)]
        self.errors = {}                         # host -> (message, when)
        self.rates = {}                          # mac -> Rate
        self.key_rates = {}                      # (protocol, address, universe) -> Rate (a universe's outputs)
        self.rest = {}                           # (protocol, address, universe) -> what its last packets carry, if not 0s
        self.usb = getattr(sender, "usb", None)  # USB DMX interfaces (usbdmx.Hub): each one's thread sends its universe
        self.kinds = {}                          # (usbdmx, port, 0) -> "opendmx" | "enttec"

    def _send(self, key, host, data, priority, terminated=False):
        proto, ip, universe = key
        if proto == "usbdmx":                    # the newest frame for the interface's thread, which repeats it at 40 Hz
            if self.usb is None:
                self.errors[host] = ("USB DMX isn't available here.", time.monotonic())
                return False
            self.usb.send(ip, self.kinds.get(key, "opendmx"), data)
            return True
        if proto == "artnet":
            self.seq[key] = s = self.seq.get(key, 0) % 255 + 1
            packet = artdmx(universe, s, data)
        else:
            self.seq[key] = s = (self.seq.get(key, -1) + 1) & 255
            packet = e131(universe, s, data, priority, terminated)
        try:
            self.sender.udp(proto, packet, (ip, self.ports[proto]),
                            f"{LABELS[proto]} universe {universe}{', end of stream' if terminated else ''}")
            return True
        except BlockingIOError:
            self.errors[host] = ("The network is too busy: some packets were dropped.", time.monotonic())
        except OSError as e:
            self.errors[host] = (f"Couldn't send: {e.strerror or e}", time.monotonic())
        return False

    def frame(self, plan, px, dark=False, hi=None, awake=(), raw=None):
        plan.fill(px, dark, hi, awake, raw=raw)
        ips, out = {}, {}
        if plan.kinds:
            self.kinds.update(plan.kinds)
        for key, row in plan.rows.items():
            proto, host, universe = key
            if proto == "usbdmx":                # (a port, not a name to look up)
                out.setdefault(key, []).append((key, row))
                continue
            if host is not None and host not in ips:
                ips[host], error = self.sender.names.get(host)
                if error:
                    self.errors[host] = (error, time.monotonic())
            ip = multicast(universe) if host is None else ips[host]
            if ip is not None:                   # (a name and an address that lead to one node: one packet, one stream)
                out.setdefault((proto, ip, universe), []).append((key, row))
        for key in [k for k in self.live if k not in out]:     # (a name that leads nowhere we may send: not a packet more)
            self.finish([key], goodbye=ips.get(self.live[key][1], "") is not None)
        if self.last:
            self.last = [x for x in self.last if x[1] not in out]
        ok = set()
        for to, parts in out.items():
            data = plan.buf[parts[0][1]] if len(parts) == 1 else plan.buf[[r for _, r in parts]].max(axis=0)
            priority, host = max(plan.priority[k] for k, _ in parts), parts[0][0][1]
            self.live[to] = (priority, host)
            if plan.rested:                      # fixtures: their dark values (CMY full, fixed values) when it ends
                rest = plan.rest[parts[0][1]] if len(parts) == 1 else plan.rest[[r for _, r in parts]].max(axis=0)
                self.rest[to] = rest.tobytes()
            elif self.rest:
                self.rest.pop(to, None)
            if self._send(to, host, data.tobytes(), priority):
                ok.update(k for k, _ in parts)
        for dev in plan.devices:
            n = sum(k in ok for k in dev["keys"])
            if n:
                self.rates.setdefault(dev["d"]["mac"], Rate()).add(n)
        if plan.uowner:
            for k in ok:
                if k in plan.uowner:
                    r = self.key_rates.get(k)
                    if r is None:
                        r = self.key_rates[k] = Rate()
                    r.add()

    def prune(self, macs, keys=()):
        """Forget what belongs to devices, universes' outputs and addresses that are gone."""
        now = time.monotonic()
        self.rates = {m: r for m, r in self.rates.items() if m in macs}
        self.key_rates = {k: r for k, r in self.key_rates.items() if k in keys}
        self.errors = {h: e for h, e in self.errors.items() if now - e[1] < 5}

    def finish(self, keys, goodbye=True):
        """These universes are no longer ours: dark (a controller keeps the last frame it got), and for sACN three
        packets that end the stream, so another source can take over at once. step() sends them, spaced out, so
        that one burst of loss doesn't take all three. goodbye=False: nothing more may be sent to that address.
        Dark is 0 on every channel, except where fixtures sit: their dark values (PixelPlan.rest), so a CMY fixture
        closes its filters and a fixed pan or tilt stays."""
        now = time.monotonic()
        for key in keys:
            priority, _ = self.live.pop(key)
            if goodbye:
                self.last += [(now + k * GOODBYE, key, priority, k >= 3) for k in range(6 if key[0] == "sacn" else 3)]
            else:
                self.seq.pop(key, None)
                self.rest.pop(key, None)
                if key[0] == "usbdmx" and self.usb is not None:
                    self.usb.close(key[1])
        self.last.sort(key=lambda x: x[0])

    def step(self):
        """Send the last packets that are due."""
        while self.last and self.last[0][0] <= time.monotonic():
            _, key, priority, end = self.last.pop(0)
            self._send(key, key[1], self.rest.get(key, bytes(512)), priority, end)
            if not any(x[1] == key for x in self.last):
                self.seq.pop(key, None)
                if key not in self.live:
                    self.rest.pop(key, None)
                    if key[0] == "usbdmx" and self.usb is not None:
                        self.usb.close(key[1])       # (its dark frame goes out a few more times, then it is closed)

    def drain(self):
        while self.last:
            self.step()
            time.sleep(0.005)

    def error(self, host):
        e = self.errors.get(host)
        return e[0] if e and time.monotonic() - e[1] < 5 else None


# ------------------------------------------------------------------ OSC ----
def osc_string(s):
    b = s.replace("\0", "").encode("utf-8", "replace") + b"\0"
    return b + b"\0" * (-len(b) % 4)


def osc(address, *args):
    """An OSC 1.0 message (no bundle): str -> s, int -> i, float -> f. Text is UTF-8 (so ASCII where it can be)."""
    tags, data = ",", b""
    for a in args:
        if isinstance(a, str):
            tags, data = tags + "s", data + osc_string(a)
        elif isinstance(a, int):
            tags, data = tags + "i", data + struct.pack(">i", a)
        else:
            tags, data = tags + "f", data + struct.pack(">f", a)
    return osc_string(address) + osc_string(tags) + data


LETTERS = str.maketrans({"ø": "o", "Ø": "O", "æ": "ae", "Æ": "AE", "œ": "oe", "Œ": "OE", "ß": "ss", "ł": "l", "Ł": "L",
                         "đ": "d", "Đ": "D", "ð": "d", "Ð": "D", "þ": "th", "Þ": "Th", "ı": "i"})     # (no accent to drop)


def osc_names(pairs, taken=()):
    """[(id, name)] -> {id: the name as a part of an OSC address}: accents dropped, anything an address can't hold
    becomes "-", and the second of two equal names gets "-2"."""
    out, used = {}, set(taken)
    for cid, name in pairs:
        a = unicodedata.normalize("NFKD", name.translate(LETTERS)).encode("ascii", "ignore").decode()
        a = re.sub(r"[^A-Za-z0-9_.:-]+", "-", a)
        base, k = a.strip("-") or cid, 2
        a = base
        while a in used:
            a, k = f"{base}-{k}", k + 1
        used.add(a)
        out[cid] = a
    return out


class Target:
    def __init__(self, conf):
        self.conf = conf
        self.sent = {}                           # address -> the arguments last sent
        self.at = {}                             # address -> when a value last left (the longest unsent goes first)
        self.free, self.free_at = float(OSC_BURST), None     # values that may leave now (OSC_VALUES a second)
        self.queue = collections.deque(maxlen=64)            # beats and cues in order: (when, address, args)
        self.window = collections.deque(maxlen=OSC_RATE)     # when the last messages left
        self.turn = 0                            # which group is next
        self.rate, self.error = Rate(), None


class OscOut:
    """Who gets what, and how much (the outputs thread). Every target gets at most OSC_RATE messages in any second:
    beats and cues first, then values that changed, at most OSC_VALUES, evenly; the group colours share what is
    left."""

    def __init__(self, sender, clock=time.monotonic):
        self.sender, self.clock = sender, clock
        self.targets = []
        self.rounds = collections.deque(maxlen=GROUP_RATE)
        self.beat = None

    def configure(self, confs):
        old, new = {t.conf["id"]: t for t in self.targets}, []
        for c in confs:
            t = old.get(c["id"])
            if t is None or any(t.conf[k] != c[k] for k in ("host", "port", "send", "on")):
                t = Target(c)                    # (a new address gets every value once)
            t.conf = c
            new.append(t)
        self.targets = new

    @staticmethod
    def _room(t, now, limit):
        """How many messages may leave now without a second holding more than `limit`."""
        return limit - sum(now - at < OSC_WINDOW for at in t.window)

    def _send(self, t, address, args, now):
        ip, error = self.sender.names.get(t.conf["host"])
        if ip is None:
            t.error = error or t.error
            return False
        t.window.append(now)                     # (one that fails counts too)
        try:
            self.sender.udp("osc", osc(address, *args), (ip, t.conf["port"]),
                            " ".join([address] + [f"{a:.3f}" if isinstance(a, float) else str(a) for a in args]))
        except OSError as e:
            t.error = f"Couldn't send: {e.strerror or e}"
            return False
        t.error = None
        t.rate.add()
        return True

    def step(self, s, px, cues, plan):
        """One frame. s: Outputs._state; px: the LEDs as sent (or None); cues: names of the cues reached."""
        now = self.clock()
        beat, self.beat = s["beat"] if self.beat not in (None, s["beat"]) else None, s["beat"]
        live = [t for t in self.targets if t.conf["on"] and t.conf["host"]]
        colours = self._colours(px, plan, now) if any("groups" in t.conf["send"] for t in live) else []
        for t in live:
            send, want = t.conf["send"], []
            if "beat" in send:
                if beat is not None:
                    t.queue.append((now, "/roomlights/beat", (beat,)))
                if s["bpm"]:
                    want.append(("/roomlights/bpm", (s["bpm"],)))
            if "show" in send:
                for name in cues:                # (the same cue again, in a loop, is news too)
                    t.queue.append((now, "/roomlights/show/cue", (name,)))
                    t.sent["/roomlights/show/cue"] = (name,)
                if s["cue"] is not None:
                    want.append(("/roomlights/show/cue", (s["cue"],)))
                want.append(("/roomlights/show/state", (s["show"],)))
            if "state" in send:
                want += [(f"/roomlights/{k}", (s[k],)) for k in ("brightness", "mode", "calm")]
            if "controls" in send:
                want += [(f"/roomlights/control/{plan.control_names[c]}", (v,)) for c, v in s["controls"].items()
                         if c in plan.control_names]
            room = self._room(t, now, OSC_RATE)
            while t.queue and room > 0:
                at, address, args = t.queue.popleft()
                if now - at < 0.5 or address != "/roomlights/beat":     # (a beat that comes late is a wrong one)
                    self._send(t, address, args, now)
                    room -= 1
            t.free = min(float(OSC_BURST), t.free + (now - t.free_at) * OSC_VALUES) if t.free_at is not None else t.free
            t.free_at = now
            news = [w for w in want if t.sent.get(w[0]) != w[1]]
            for address, args in sorted(news, key=lambda w: t.at.get(w[0], -1.0)):
                if room < 1 or t.free < 1:
                    break
                if self._send(t, address, args, now):
                    t.sent[address] = args
                t.at[address] = now
                room, t.free = room - 1, t.free - 1
            if colours and "groups" in send:
                self._groups(t, colours, now)

    def _colours(self, px, plan, now):
        """[(group, (r, g, b))], GROUP_RATE times a second at most: the mean light of the group's LEDs as sent, as a
        screen would show it (the LEDs' gamma undone)."""
        if px is None or (self.rounds and (now - self.rounds[-1] < GROUP_GAP or (
                len(self.rounds) == GROUP_RATE and now - self.rounds[0] < OSC_WINDOW - 0.04))):
            return []
        self.rounds.append(now)
        out = []
        for name, idx in plan.osc_groups:
            part = px if idx is None else px[idx]
            mean = part.mean(axis=0) / 255 if len(part) else np.zeros(3)
            out.append((name, tuple(round(float(v), 4) for v in mean ** (1 / GAMMA))))
        return out

    def _groups(self, t, colours, now):
        room, n = min(self._room(t, now, OSC_GROUPS), OSC_GROUPS // GROUP_RATE), len(colours)     # (spread over the second)
        start = t.turn % n
        for k in range(n):
            if room < 2:
                return
            name, rgb = colours[(start + k) % n]
            address, level = f"/roomlights/group/{name}/rgb", f"/roomlights/group/{name}/level"
            old = t.sent.get(address)
            if old is not None and max(abs(a - b) for a, b in zip(old, rgb)) < 1 / 255 and (any(rgb) or not any(old)):
                continue
            t.turn = start + k + 1
            for a, args in ((address, rgb), (level, (max(rgb),))):
                if t.sent.get(a) != args:
                    if self._send(t, a, args, now):
                        t.sent[a] = args
                    room -= 1


# ------------------------------------------------------------------ power switches ----
def switch_urls(c, on):
    """(the call that switches, the call that reads the state back or None)"""
    if c["kind"] == "http":
        return c["on_url" if on else "off_url"], None
    base, ch = f"http://{c['host']}", c["channel"]
    if c["kind"] == "shelly1":
        return f"{base}/relay/{ch}?turn={'on' if on else 'off'}", None
    if c["kind"] == "shelly2":                   # (Switch.Set only answers what it was before)
        return f"{base}/rpc/Switch.Set?id={ch}&on={'true' if on else 'false'}", f"{base}/rpc/Switch.GetStatus?id={ch}"
    return f"{base}/cm?cmnd={quote(f'Power{ch} ' + ('On' if on else 'Off'))}", None


def told_state(c, body):
    """"on" or "off" as the switch's own answer says; None if it doesn't (a plain HTTP switch never does)."""
    try:
        a = json.loads(body)
    except (ValueError, RecursionError):
        return None
    if not isinstance(a, dict) or c["kind"] == "http":
        return None
    if c["kind"] == "tasmota":                   # (Power0: all its relays, which must agree)
        said = [a.get(f"POWER{c['channel']}", a.get("POWER"))] if c["channel"] else \
            [v for k, v in a.items() if re.fullmatch(r"POWER\d*", k)]
        return said[0].lower() if said and said[0] in ("ON", "OFF") and all(v == said[0] for v in said) else None
    v = a.get("ison" if c["kind"] == "shelly1" else "output")
    return ("on" if v else "off") if isinstance(v, bool) else None


def relay_key(c):
    """Which relay a switch is: (its host, the relay counted from 0). None: all of them (Tasmota's 0); a text: an
    http address that isn't a Shelly's or Tasmota's own."""
    if c["kind"] != "http":
        return c["host"], c["channel"] - 1 if c["kind"] == "tasmota" and c["channel"] else \
            None if c["kind"] == "tasmota" else c["channel"]
    p = urlsplit(c["on_url"] or "")
    host, rest = (p.netloc[:-3] if p.netloc.endswith(":80") else p.netloc), f"{p.path}?{p.query}"
    m = re.match(r"/relay/(\d)\?", rest, re.I) or re.match(r"/rpc/switch\.(?:set|toggle)\?(?:.*&)?id=(\d)", rest, re.I)
    if m:
        return host, int(m[1])
    m = re.match(r"/cm\?(?:.*&)?cmnd=power(\d?)(?:%20|\+)", rest, re.I)
    return (host, rest) if not m else (host, int(m[1] or 1) - 1 if m[1] != "0" else None)


def covers(a, b):
    """Switching relay a switches relay b."""
    return a[0] == b[0] and (a[1] is None or a[1] == b[1]) and not (a[1] is None and isinstance(b[1], str))


def same_relay(a, b):
    return covers(a, b) or covers(b, a)


def has_address(c):
    return bool(c["on_url"] and c["off_url"]) if c["kind"] == "http" else bool(c["host"])


class Relay:
    """One physical relay: what it told us and what was sent to it. It outlives a save and a change of project, so
    neither gets around the pacing."""

    def __init__(self, key):
        self.key = key
        self.state = "unknown"
        self.sent = None                         # the last command that got through (all a plain HTTP switch has)
        self.told_at = self.changed = None       # the last answer; the last change
        self.last = self.last_at = None          # the last command tried, and when that was over
        self.busy = False
        self.fails, self.retry_at, self.error = 0, None, None


GONE_POWER = "The groups it feeds are gone, so it switches nothing by itself. Choose others."
EMPTY_POWER = "The groups it feeds have no LEDs, so it switches nothing by itself. Choose others, or add LEDs to them."


class Switch:
    def __init__(self, conf, relay, fresh):
        self.conf, self.conf_key, self.relay = conf, relay.key, relay
        self.fresh = fresh                       # added while its project is on the lights: waits for a change
        self.lit = None                          # were the lights on at the last frame?
        self.want = self.due = None              # "on" | "off", and from when
        self.manual, self.tries = False, 0
        self.hold = self.open = None             # dark since (waiting for the switch) | answered at (warming up)
        self.blind = False                       # the lights came on without its "on": they don't go dark for it again
        self.by_hand = False                     # switched off in Outputs, until the lights next go off or on
        self.feeds = frozenset()                 # the devices it feeds (Plan.feeds)
        self.covers, self.why = True, None       # False: the groups it feeds are gone or empty; it does nothing by itself
        self.done = threading.Event()

    def known(self):
        return self.relay.sent if self.conf["kind"] == "http" else self.relay.state

    def set(self, want, due, manual=False):
        self.want, self.due, self.manual, self.tries = want, due, manual, 0

    def drop(self):
        self.set(None, None)


class Power:
    """Switches the LED supplies: on when the lights come on, off a while after they went dark.

    observe() runs in the render thread (so the very first lit frame is held dark), tick() in the outputs thread,
    and every call to a switch in a thread of its own. The lock is never held during a call."""

    def __init__(self, sender, log=print, clock=time.monotonic, spawn=None):
        self.sender, self.log, self.clock = sender, log, clock
        self.spawn = spawn or (lambda fn: threading.Thread(target=fn, daemon=True, name="power-switch").start())
        self.lock = threading.RLock()
        self.pid = None
        self.switches = {}                       # id -> Switch of the project on the lights
        self.leaving = {}                        # (project, id) -> Switch of one that left them, until it is off
        self.relays = {}                         # relay_key -> Relay
        self.room = frozenset()                  # the devices of the project on the lights
        self.lit = self.show = False
        self.token = None                        # the Plan the switches belong to
        self.warm = {}                           # what observe() last said
        self.wake = lambda: None

    # -- one relay under several names
    def _ip(self, host):
        """(its address, or the name while that isn't known; is it known?) without waiting."""
        name, _, port = str(host).partition(":")
        names = getattr(self.sender, "names", None)
        ip = name if is_ip(name) else names.get(name)[0] if names is not None and NAME_RE.fullmatch(name) else None
        return (ip or name) + (f":{port}" if port else ""), ip is not None

    def _key(self, key):
        return self._ip(key[0])[0], key[1]

    def _near(self, r):
        """Every Relay that is (partly) the same one: another name for it, or Tasmota's "all relays"."""
        if len(self.relays) < 2:
            return [r]
        k = self._key(r.key)
        return [r] + [q for q in self.relays.values() if q is not r and same_relay(k, self._key(q.key))]

    def _in_use(self, sw):
        """May the Off of a switch whose project left the lights not go out now? Not while the project on them has a
        switch for that relay (it decides), or a device the switch feeds, or a lit switch whose name isn't
        looked up yet, and not while a show plays."""
        k, known = self._key(sw.conf_key), self._ip(sw.conf_key[0])[1]
        mine = [s for s in self.switches.values() if s.covers and has_address(s.conf)]
        return self.show or any(same_relay(k, self._key(s.conf_key)) for s in mine) \
            or bool({self._feed(f) for f in sw.feeds} & {self._feed(f) for f in self.room}) \
            or (self.lit and any(not (known and self._ip(s.conf_key[0])[1]) for s in mine))

    def _feed(self, f):
        return (f[0], self._ip(f[1])[0]) if f[0] == "host" else f

    # -- which switches there are
    def configure(self, pid, confs, covers, feeds=None, room=(), token=None):
        """The switches of the project on the lights; covers: id -> False (the groups it feeds are gone) or why it has no
        LEDs; feeds and room: the devices each of them feeds, and all the project's (Plan.feeds); token: the Plan they
        are for."""
        with self.lock:
            now, moved = self.clock(), pid != self.pid
            self.token, self.room = token, frozenset(room)
            if moved:
                self.show = self.lit = False
                for sid, sw in self.switches.items():
                    self._leave(sid, sw, now)
            old, new = {} if moved else self.switches, {}
            for c in confs:
                sw, key = old.get(c["id"]), relay_key(c)
                if moved and (pid, c["id"]) in self.leaving:     # back before it was switched off
                    sw = self.leaving.pop((pid, c["id"]))
                    sw.lit, sw.fresh = None, False
                    sw.drop()
                if sw is None or sw.conf_key != key or sw.conf["kind"] != c["kind"]:
                    if key not in self.relays:
                        self.relays[key] = Relay(key)
                    sw = Switch(c, self.relays[key], fresh=not moved)
                elif sw.want == "off" and not sw.manual:
                    sw.due = max(now, sw.due + c["off_after"] - sw.conf["off_after"])
                had, sw.conf, sw.conf_key = sw.covers, c, key
                cov, sw.feeds = covers.get(c["id"], True), frozenset((feeds or {}).get(c["id"], ()))
                sw.covers, sw.why = cov is True, cov or GONE_POWER
                if not sw.covers:
                    sw.hold = sw.open = None             # (nothing of the room waits for it)
                    if not sw.manual:
                        sw.drop()
                elif not had:
                    sw.lit, sw.fresh = None, False       # (its group is back: as if the lights had just changed)
                new[c["id"]] = sw
            self.pid, self.switches = pid, new
            used = {id(s.relay) for s in [*new.values(), *self.leaving.values()]}
            self.relays = {k: r for k, r in self.relays.items() if id(r) in used or r.busy
                           or (r.last_at is not None and now - r.last_at < SWITCH_GAP)}

    def _leave(self, sid, sw, now):
        """Its project left the lights: they went dark now."""
        if not sw.covers or not has_address(sw.conf) or (sw.known() == "off" and not sw.relay.busy):
            return
        due = now + sw.conf["off_after"]
        sw.set("off", min(due, sw.due) if sw.want == "off" and not sw.manual else due)
        sw.hold = sw.open = None
        self.leaving[(self.pid, sid)] = sw

    def saved_elsewhere(self, pid, confs):
        """A project that is no longer on the lights was saved: a switch it doesn't have any more is let go."""
        with self.lock:
            keys = {c["id"]: relay_key(c) for c in confs}
            self.leaving = {k: s for k, s in self.leaving.items() if k[0] != pid or keys.get(k[1]) == s.conf_key}

    # -- the lights
    def observe(self, lit, show, token=None):
        """Every frame. lit: the lights are on (not Turn off, not a night that has gone dark); show: a show plays.
        -> {switch id: 0..1} for the supplies that are warming up. A frame of the plan before this one (token)
        says nothing about these switches: it gets what the last one got."""
        with self.lock:
            if token is not self.token:
                return dict(self.warm)
            now, out = self.clock(), {}
            self.lit, self.show = lit, show
            for sid, sw in self.switches.items():
                news = sw.lit != lit and not (sw.lit is None and sw.fresh)
                sw.lit = lit
                if news and sw.covers and has_address(sw.conf):
                    sw.hold, sw.open, sw.by_hand = None, None, False
                    if lit:
                        sw.set("on", now)
                        if sw.known() != "on":
                            sw.hold = now
                    else:
                        self._darken(sw, now)
                k = self._level(sw, now)
                if k < 1:
                    out[sid] = k
            self.warm = out
            return dict(out)

    @staticmethod
    def _darken(sw, now):
        """The lights are off: so is the supply, after a while."""
        if sw.known() == "off" and not sw.relay.busy:
            sw.drop()
        else:
            sw.set("off", now + sw.conf["off_after"])

    @staticmethod
    def _level(sw, now):
        if sw.hold is not None:
            if sw.known() == "off" or now - sw.hold < HOLD_MAX:
                return 0.0
            sw.hold, sw.open, sw.blind = None, now, True     # no answer, and it may well be on: they don't wait for ever
        if sw.open is None:
            return 1.0
        x = (now - sw.open - sw.conf["warm_up"]) / FADE_IN
        if x >= 1:
            sw.open = None
            return 1.0
        x = max(0.0, x)
        return (x * x * (3 - 2 * x)) ** GAMMA        # (even to the eye)

    # -- the calls
    def _when(self, sw):
        """When its next call may go out (None: not while a show plays)."""
        if sw.want == "off" and not sw.manual and self.show:
            return None
        r, t = sw.relay, sw.due
        for q in self._near(r) if not sw.manual else ():
            if q.last is not None and q.last != sw.want:
                t = max(t, q.last_at + (SWITCH_GAP if sw.want == "off" else ON_GAP))
        return t if r.retry_at is None else max(t, r.retry_at)

    @staticmethod
    def _needed(sw, now):
        """Not so already? (One that said "on" over a minute ago is told again when the lights come on: someone may
        have switched it off by hand since.)"""
        return sw.manual or sw.known() != sw.want or (sw.want == "on" and now - sw.relay.told_at > SWITCH_GAP)

    def tick(self):
        """Start the calls that are due."""
        with self.lock:
            now = self.clock()
            for key, sw in [*[(None, s) for s in self.switches.values()], *self.leaving.items()]:
                if key is not None and sw.want and self._in_use(sw):
                    sw.due = now + sw.conf["off_after"]          # (counted from when nothing needs it any more)
                    continue
                at = self._when(sw) if sw.want and not any(q.busy for q in self._near(sw.relay)) else None
                if at is not None and now >= at:
                    if self._needed(sw, now):
                        if sw.want == "on" and sw.lit and sw.hold is None and sw.known() == "off" and not sw.blind:
                            sw.hold, sw.open = now, None         # (it has no power now: it fades in, too)
                        sw.relay.busy = True
                        sw.tries += 1
                        self.spawn(lambda sw=sw, want=sw.want: self._call(sw, want))
                    else:
                        sw.drop()
                if key is not None and (not sw.want or (sw.tries >= LEAVE_TRIES and not sw.relay.busy)):
                    self.leaving.pop(key, None)

    def _call(self, sw, want):
        c, state, error = sw.conf, None, None
        try:
            url, ask = switch_urls(c, want == "on")
            host, names = urlsplit(url).hostname, getattr(self.sender, "names", None)
            if names is not None and not is_ip(host):    # (a lookup can take seconds)
                names.resolve(host)
            with self.lock:
                if sw.want != want or (want == "off" and not sw.manual and (
                        self.show or (any(s is sw for s in self.leaving.values()) and self._in_use(sw)))):
                    sw.relay.busy = False                # the lights changed meanwhile: tick() decides anew
                    self.wake()
                    return
            status, body = self.sender.http(url)
            if status in (401, 403):
                raise OSError("it asks for a password, which Lightshaders can't give")
            if not 200 <= status < 300:
                raise OSError(f"it answered {status}")
            if ask is not None:
                status, body = self.sender.http(ask)
            state = told_state(c, body) if 200 <= status < 300 else None
            if state is None and c["kind"] != "http":
                error = "It didn't say whether it is on or off."
            elif state is not None and state != want:
                error = f"It was told to switch {want}, but says it is {state}."
        except TimeoutError:
            error = "It didn't answer."
        except ConnectionRefusedError:
            error = "It refused the connection."
        except OSError as e:
            error = f"The call failed: {str(e.strerror or e).rstrip('.')}."
        except Exception as e:                       # (never a thread that dies and leaves the relay busy)
            error = f"The call failed: {type(e).__name__}."
        self._result(sw, want, state, error)

    def _result(self, sw, want, state, error):
        with self.lock:
            r, now, before = sw.relay, self.clock(), sw.known()
            r.busy, r.last, r.last_at, r.error = False, want, now, error
            r.state = state or "unknown"             # (a command without an answer may or may not have worked)
            if state is not None or error is None:
                r.told_at = now
            if error is None:
                r.sent, r.fails, r.retry_at = want, 0, None
                if sw.want == want:
                    pressed = sw.manual
                    sw.drop()
                    if pressed and want == "on" and sw.lit is False and sw.covers:
                        self._darken(sw, now)        # (switched on in the dark: for as long as the dark lights leave it on)
                text = f"Power switch {sw.conf['name']}: switched {want}"
            else:
                r.sent = None
                r.retry_at = now + RETRY[min(r.fails, len(RETRY) - 1)]
                r.fails += 1
                if sw.manual and sw.tries >= PRESS_TRIES:      # (a press from long ago must not act out of the blue)
                    sw.drop()
                    if sw.covers and sw.lit is False:          # ... but what the lights need goes on
                        self._darken(sw, now)
                    elif sw.covers and sw.lit and want == "on":
                        sw.set("on", now)
                text = f"! Power switch {sw.conf['name']} ({want}): {error}"
            if sw.known() != before and sw.known() in ("on", "off"):
                r.changed = now
            same, k = [r], self._key(r.key)
            for q in self._near(r)[1:]:              # the same relay under another name knows it too ...
                if covers(k, self._key(q.key)):
                    q.state, q.sent, q.told_at, q.changed = r.state, r.sent, r.told_at, r.changed
                    same.append(q)
                else:                                # ... and "all relays" isn't known any more
                    q.state, q.sent = "unknown", None
            for s in self.switches.values():
                if s.relay in same:
                    if want == "on" and s.hold is not None:    # answered, or failed: the lights go on after the warm-up
                        s.hold, s.open, s.blind = None, now, error is not None
                    elif want == "on" and s.blind and error is None:
                        s.blind = False
                        if before == "off" and s.lit:          # (it had said "off", and now it is on: a fade-in, once)
                            s.open = now
                    if error is None:
                        s.blind = False
        self.log(text)
        sw.done.set()
        self.wake()

    def press(self, sid, on, wait=HTTP_TOTAL + 1, pid=None):
        """Switch on / Switch off in Outputs: skips the pacing, not the pause after a failed call. Waits
        for the switch's answer (not for a pause). pid: the project it was pressed for."""
        with self.lock:
            sw = self.switches.get(sid) if isinstance(sid, str) and pid in (None, self.pid) else None
            if sw is None:
                raise ProjectError("No such switch (save it first).")
            if not has_address(sw.conf):
                raise ProjectError("Set the switch's address first.")
            now = self.clock()
            sw.set("on" if on else "off", now, manual=True)
            sw.by_hand = not on
            if not on:
                sw.hold = sw.open = None
            paced = sw.relay.retry_at is not None and sw.relay.retry_at > now
            sw.done.clear()
        self.tick()
        if not paced:
            sw.done.wait(wait)
        now = self.status(sid)
        if not now:                                  # (removed, or its project left the lights, while it answered)
            raise ProjectError("The switch isn't on the lights any more.")
        return now[0]

    def busy(self):
        return bool(self.switches or self.leaving)

    def status(self, sid=None):
        with self.lock:
            now, wall, out = self.clock(), time.time(), []

            def epoch(t):
                return None if t is None else round(wall + t - now, 1)
            for k, sw in self.switches.items():
                if sid is None or k == sid:
                    r, at = sw.relay, self._when(sw) if sw.want and self._needed(sw, now) else None
                    out.append({"id": k, "name": sw.conf["name"], "state": r.state,
                                "pending": {"to": sw.want, "at": epoch(max(at, now))} if at is not None else None,
                                "error": "Set the address." if not has_address(sw.conf) else r.error if sw.covers else sw.why,
                                "lit": sw.lit, "by_hand": sw.by_hand, "waiting": self.warm.get(k, 1.0) == 0,
                                "retry_at": epoch(r.retry_at) if at is not None else None,
                                "last_change": epoch(r.changed)})
            return out


# ------------------------------------------------------------------ the power budget ----
class Budget:
    """One supply: the current its LEDs ask for, and the factor that keeps it within the limit."""

    def __init__(self, conf, idx, n, error=None):
        self.conf, self.idx, self.n = conf, idx, n   # idx: its LEDs (None: all of them)
        self.error = error                           # its group is gone
        self.wled = False                            # it has LEDs that show WLED's own look in that mode
        self.k = self.low = 1.0                      # the factor now, and where it was when it last had to limit
        self.t, self.needs = 0.0, collections.deque()    # the lowest factors of the last CALM seconds: rising (t, factor)
        self.amps = 0.0

    def total(self, sums):
        return int((sums if self.idx is None else sums[self.idx]).sum())

    def current(self, total):
        """mA for a sum of 8-bit colour values."""
        return total / 765 * self.conf["ma_per_led"] + self.n * self.conf["idle_ma"]

    def step(self, total, dt):
        """The factor for a frame whose values add up to `total`: down at once, and back up over RELEASE seconds to
        the lowest factor of the last CALM seconds, so flashes that repeat get one steady factor."""
        light = total / 765 * self.conf["ma_per_led"]
        left = max(0.0, self.conf["amps"] * 1000 - self.n * self.conf["idle_ma"])
        need = 1.0 if light <= left else left / light * (1 - 1e-9)
        self.t += dt
        while self.needs and self.needs[-1][1] >= need:
            self.needs.pop()
        self.needs.append((self.t, need))
        while self.needs[0][0] < self.t - CALM:
            self.needs.popleft()
        if need < self.k:
            self.k = self.low = need
        else:
            self.k = min(self.needs[0][1], self.k + (1 - self.low) * dt / RELEASE)
        return self.k


# ------------------------------------------------------------------ outputs.json ----
def _whole(v, what, lo, hi, default=None):
    v = default if v is None else v
    if isinstance(v, bool) or not isinstance(v, int) or not lo <= v <= hi:
        raise ProjectError(f"{what} must be a whole number from {lo} to {hi}.")
    return v


def _real(v, what, lo, hi, default=None):
    return projects._num(default if v is None else v, what, lo, hi)


def _flag(v, what):
    if not isinstance(v, (bool, type(None))):
        raise ProjectError(f"{what} must be true or false.")
    return v is not False


def _items(raw, what, most, prefix):
    """One of the lists of outputs.json: yields (number from 1, id, entry); an entry without an id gets one."""
    raw, title, seen = [] if raw is None else raw, what[0].upper() + what[1:], set()
    if not isinstance(raw, list):
        raise ProjectError(f"{title}: send a list.")
    if len(raw) > most:
        raise ProjectError(f"{title}: at most {most} in a project.")
    given = {d["id"] for d in raw if isinstance(d, dict) and isinstance(d.get("id"), str)}
    for i, d in enumerate(raw, 1):
        if not isinstance(d, dict):
            raise ProjectError(f"{title} {i} isn't an object.")
        oid = d.get("id")
        while oid in (None, "") or (d.get("id") in (None, "") and oid in given | seen):
            oid = f"{prefix}-{uuid.uuid4().hex[:8]}"
        if not isinstance(oid, str) or not ID_RE.fullmatch(oid):
            raise ProjectError(f"{title} {i} has a strange id (letters, digits, - _ . : and at most 60).")
        if oid in seen:
            raise ProjectError(f"{title}: two have the id {oid}.")
        seen.add(oid)
        yield i, oid, d


def _extra(d, known):
    return {k: v for k, v in d.items() if k not in known}


def _group_id(g, what):
    if not isinstance(g, str) or not ID_RE.fullmatch(g):
        raise ProjectError(f"{what}: a group is given by its id.")
    return g


def _clean_target(i, oid, d, may_lack):
    name = projects.clean_name(d.get("name") if d.get("name") not in (None, "") else f"OSC {i}")
    what, host = f"OSC target “{name}”", d.get("host")
    send = list(SEND) if d.get("send") is None else d["send"]
    if not isinstance(send, list) or not all(isinstance(s, str) and s in SEND for s in send):
        raise ProjectError(f"{what}: send must be some of {', '.join(SEND)}.")
    lacks = host in (None, "") and may_lack
    return {**_extra(d, ("id", "name", "host", "port", "send", "on", "address_dropped")), "id": oid, "name": name,
            "host": None if lacks else clean_host(host, what), "port": _whole(d.get("port"), f"{what}: the port", 1, 65535),
            "send": [s for s in SEND if s in send], "on": _flag(d.get("on"), f"{what}: on"),
            **({"address_dropped": True} if lacks else {})}


def _clean_cue(i, oid, d):
    what, port, m = f"Cue message {i}", d.get("port"), d.get("message")
    if not isinstance(port, str) or not port.strip() or len(port) > 64:
        raise ProjectError(f"{what}: choose its MIDI output (a name of at most 64 characters).")
    if d.get("event") not in (None, "cue"):
        raise ProjectError(f"{what}: event must be \"cue\".")
    if not isinstance(m, dict) or m.get("type") not in ("note", "program", "cc"):
        raise ProjectError(f"{what}: the message's type must be note, program or cc.")
    number = m.get("number")
    return {**_extra(d, ("id", "port", "event", "message")), "id": oid, "port": port, "event": "cue",
            "message": {**_extra(m, ("type", "channel", "number")), "type": m["type"], "channel": _whole(m.get("channel"), f"{what}: the channel", 1, 16, 1),
                        "number": number if number == "cue" else _whole(number, f"{what}: the number (or \"cue\")", 0, 127)}}


def _clean_switch(i, oid, d, may_lack):
    name = projects.clean_name(d.get("name") if d.get("name") not in (None, "") else f"Switch {i}")
    what, kind, groups = f"Switch “{name}”", d.get("kind"), d.get("groups")
    if not isinstance(kind, str) or kind not in KINDS:
        raise ProjectError(f"{what}: kind must be one of {', '.join(KINDS)}.")
    groups = [] if groups is None else groups
    if not isinstance(groups, list) or len(groups) > projects.MAX_GROUPS:
        raise ProjectError(f"{what}: groups must be a list of at most {projects.MAX_GROUPS} group ids.")
    web, host, on_url, off_url = kind == "http", d.get("host"), d.get("on_url"), d.get("off_url")
    lacks = may_lack and not ((on_url or off_url) if web else host)
    return {**_extra(d, ("id", "name", "kind", "host", "channel", "on_url", "off_url", "groups", "off_after", "warm_up",
                         "address_dropped")),
            "id": oid, "name": name, "kind": kind, "host": None if web or lacks else clean_host(host, what),
            "channel": _whole(d.get("channel"), f"{what}: the relay", 0, 8 if kind == "tasmota" else 7, 0),
            "on_url": clean_url(on_url, what) if web and not lacks else None,
            "off_url": clean_url(off_url, what) if web and not lacks else None,
            "groups": list(dict.fromkeys(_group_id(g, what) for g in groups)),
            "off_after": _real(d.get("off_after"), f"{what}: off after (seconds)", 30, 86400, 300),
            "warm_up": _real(d.get("warm_up"), f"{what}: warm-up (seconds)", 0, 30, 1.5),
            **({"address_dropped": True} if lacks else {})}


def _clean_budget(i, oid, d):
    name = projects.clean_name(d.get("name") if d.get("name") not in (None, "") else f"Budget {i}")
    what, g = f"Budget “{name}”", d.get("group")
    return {**_extra(d, ("id", "name", "group", "volts", "amps", "ma_per_led", "idle_ma")), "id": oid, "name": name,
            "group": "" if g in (None, "") else _group_id(g, what), "volts": _real(d.get("volts"), f"{what}: volts", 1, 48, 5),
            "amps": _real(d.get("amps"), f"{what}: amps", 0.1, 1000),
            "ma_per_led": _real(d.get("ma_per_led"), f"{what}: mA per LED", 1, 200, 60),
            "idle_ma": _real(d.get("idle_ma"), f"{what}: idle mA per LED", 0, 10, 1)}


def clean_outputs(o, old=None):
    """A project's outputs in the shape of docs/outputs.md, or ProjectError. old: the clean outputs saved before (an
    address that an import dropped may go on missing). Unknown keys are kept."""
    o, old = {} if o is None else o, old or EMPTY
    if not isinstance(o, dict):
        raise ProjectError("outputs must be an object with osc, midi, power and budget.")
    midi = {} if o.get("midi") is None else o["midi"]
    if not isinstance(midi, dict):
        raise ProjectError("midi must be an object with feedback and cues.")
    open_ = {d["id"] for d in old["osc"] + old["power"] if d.get("address_dropped")}
    power = []
    for i, oid, d in _items(o.get("power"), "power switches", MAX_POWER, "p"):
        c = _clean_switch(i, oid, d, d.get("address_dropped") is True or oid in open_)
        twin = next((s for s in power if has_address(s) and same_relay(relay_key(s), relay_key(c))), None) \
            if has_address(c) else None
        if twin is not None:
            raise ProjectError(f"“{twin['name']}” and “{c['name']}” are the same relay: use one switch for both.")
        power.append(c)
    out = {**_extra(o, EMPTY),
           "osc": [_clean_target(i, oid, d, d.get("address_dropped") is True or oid in open_)
                   for i, oid, d in _items(o.get("osc"), "OSC targets", MAX_OSC, "o")],
           "midi": {**_extra(midi, EMPTY["midi"]), "feedback": _flag(midi.get("feedback"), "MIDI feedback"),
                    "cues": [_clean_cue(i, oid, d) for i, oid, d in _items(midi.get("cues"), "cue messages", MAX_CUES, "m")]},
           "power": power,
           "budget": [_clean_budget(i, oid, d) for i, oid, d in _items(o.get("budget"), "budgets", MAX_BUDGET, "b")]}
    projects.check_text(out)
    if len(json.dumps(out, ensure_ascii=False).encode("utf-8")) > MAX_JSON:
        raise ProjectError(f"The outputs are too big (at most {MAX_JSON // 1024} kB).")
    return out


EMPTY = {"osc": [], "midi": {"feedback": True, "cues": []}, "power": [], "budget": []}


def read_outputs(raw, good=None):
    """outputs.json as it was read -> (clean outputs, what is wrong or None, may nothing be trusted as a limit?). One bad
    entry never takes the others with it. Switches and budgets that aren't valid come from `good`, the last good
    outputs; a budget without that means every LED is held to CAP. raw ...: the file can't be read."""
    try:
        if raw is ...:
            raise ProjectError("not JSON.")
        return clean_outputs(raw), None, False
    except ProjectError as e:
        why = str(e)
    whole = (good, "The outputs file can't be read. The last saved outputs are used.", False) if good is not None else \
        (clean_outputs(None), "The outputs file can't be read, and there is no copy of it. The lights are held to about 20 % "
                              "until the outputs are saved again.", True)
    if not isinstance(raw, dict):
        return whole

    def valid(wrap, entries):
        kept, all_ok = [], isinstance(entries, (list, type(None)))
        for d in (entries or [])[:200] if all_ok else []:
            try:
                clean_outputs(wrap(kept + [d]))
                kept.append(d)
            except ProjectError:
                all_ok = False
        return kept, all_ok and len(kept) == len(entries or [])
    midi = raw.get("midi") if isinstance(raw.get("midi"), dict) else {}
    out = {"osc": valid(lambda x: {"osc": x}, raw.get("osc"))[0],
           "midi": {"feedback": midi.get("feedback") is not False,
                    "cues": valid(lambda x: {"midi": {"cues": x}}, midi.get("cues"))[0]}}
    text, capped = f"Part of the outputs file isn't valid and isn't used: {why}", False
    for key in ("power", "budget"):
        out[key], ok = valid(lambda x: {key: x}, raw.get(key))
        if not ok and good is not None:
            out[key], text = good[key], f"Part of the outputs file isn't valid. The last saved outputs are used there: {why}"
        elif not ok and key == "budget":
            capped, text = True, ("A budget in the outputs file isn't valid, and there is no copy of it. The lights are "
                                  f"held to about 20 % until the outputs are saved again: {why}")
    try:
        return clean_outputs(out), text, capped
    except ProjectError:                         # (every list is valid, but together they are too big)
        return whole


def group_uses(o):
    """{group id: [{"kind": "budget" | "power", "id", "name"}]}: what stops working when a group is deleted."""
    out = {}
    for kind in ("budget", "power"):
        for d in o[kind]:
            for g in [d["group"]] if kind == "budget" else d["groups"]:
                if g:
                    out.setdefault(g, []).append({"kind": kind, "id": d["id"], "name": d["name"]})
    return out


def without_addresses(o):
    """For an export or an import: no address of another network, marked so that the page says "Set the address"."""
    gone = {"address_dropped": True}
    return {**o, "osc": [{**t, "host": None, **gone} for t in o["osc"]],
            "power": [{**s, "host": None, "on_url": None, "off_url": None, **gone} for s in o["power"]]}


def missing_groups(o, ids):
    used = [g for s in o["power"] for g in s["groups"]] + [b["group"] for b in o["budget"] if b["group"]]
    return [g for g in dict.fromkeys(used) if g not in ids]


# ------------------------------------------------------------------ the engine's side ----
class Plan:
    """What the project on the lights sends, worked out once per change of its devices, groups or outputs."""

    GONE = "Its group is gone, so it limits nothing. Choose another group."
    EMPTY = "Its group has no LEDs, so it limits nothing. Choose another group, or add LEDs to it."
    KEPT = "Its group is gone. The limit stays on the LEDs it had until Lightshaders restarts. Choose another group."

    def __init__(self, layout, devices, groups, controls, conf, old=None, capped=False, bad_groups=False, universes=(),
                 profiles=None):
        """layout: the engine's [(mac, ip, online, strips)]; devices: the same ones as devices.json has them; old: the
        project's Plan before the change; capped: the budgets can't be read, so every LED is held to CAP;
        bad_groups: groups.json can't be read (a budget whose LEDs aren't known any other way means the same);
        universes: universes.json, clean (the fixtures' universes); profiles: the project's own fixture profiles (its
        fixtures.json, clean): devices.json names them by id (expand_profiles), or None (an older caller: not checked)."""
        sizes = [n for *_, strips in layout for n in strips]
        self.macs = [mac for mac, *_ in layout]
        self.why = ("The groups file can't be read, so a budget doesn't know its LEDs. The lights are held to about 20 % "
                    "until the groups are saved again.") if bad_groups else \
            "The outputs can't be used (see the log). The lights are held to about 20 %."
        self.leds, self.slices, self.bad = sum(sizes), [], {}
        if profiles is not None:
            devices = expand_profiles(devices, profiles)
        by_mac, net, off = {d["mac"]: d for d in devices}, [], 0
        for mac, _, _, strips in layout:
            n, d = sum(strips), by_mac.get(mac)
            if is_network(d):
                name = d.get("name") or mac
                try:
                    net.append(({**clean_network(d, name, strips), "mac": mac, "name": name, "strips": strips}, off))
                except (ProjectError, TypeError, KeyError, AttributeError, ValueError) as e:    # (a file changed by hand)
                    fx = d.get("fixture")
                    gone = isinstance(fx, dict) and "channels" not in fx and str(fx.get("profile")).startswith("c-")
                    self.bad[mac] = NO_PROFILE if gone else str(e) if isinstance(e, ProjectError) else BROKEN
            self.slices.append((off, off + n))
            off += n
        self.pixels = PixelPlan(net, universes, old.pixels if old is not None else None,
                                None if profiles is None else [x["id"] for x in profiles])
        self.osc, self.cues = conf["osc"], conf["midi"]["cues"]
        none = np.zeros(0, np.int64)
        masks = projects.group_masks([{"mac": m, "strips": st} for m, _, _, st in layout], groups) if sizes else None
        self.idx = {g["id"]: np.flatnonzero(np.concatenate(
            [np.zeros(n, np.float32) if m is None else m for m, n in zip(masks[g["id"]], sizes)])) if masks else none
            for g in groups}
        names = osc_names([(g["id"], g["id"]) for g in groups], taken=("room",))
        self.osc_groups = [("room", None)] + [(names[g["id"]], self.idx[g["id"]]) for g in groups]
        self.control_names = osc_names([(c["id"], c["name"]) for c in controls])
        self.power, self.covers = {}, {}             # switch id -> its LEDs (None: the whole room)
        feeds = [self._feeds(by_mac.get(m) or {"mac": m}, ip) for m, ip, *_ in layout]
        self.room, self.feeds = frozenset().union(*feeds), {}    # which devices there are, and which a switch feeds
        for s in conf["power"]:
            have = [self.idx[g] for g in s["groups"] if g in self.idx]
            self.covers[s["id"]] = not s["groups"] or any(len(i) for i in have) or (EMPTY_POWER if have else False)
            self.power[s["id"]] = idx = None if not s["groups"] else np.unique(np.concatenate([none, *have]))
            self.feeds[s["id"]] = self.room if idx is None else frozenset().union(
                *[f for f, (a, b) in zip(feeds, self.slices) if np.searchsorted(idx, a) < np.searchsorted(idx, b)])
        wled = np.zeros(self.leds, bool)
        for m, (a, b) in zip(self.macs, self.slices):
            wled[a:b] = not is_network(by_mac.get(m)) and not (by_mac.get(m) or {}).get("virtual")
        self.budgets, was = [], {b.conf["id"]: b for b in old.budgets} if old is not None else {}
        for c in conf["budget"]:
            prev, idx, error = was.get(c["id"]), None, None
            if c["group"]:
                idx = self.idx.get(c["group"])
                if idx is None:                      # its group was deleted: the supply is as small as before
                    keep = prev is not None and prev.conf == c and prev.n
                    idx = self._moved(old, prev.idx) if keep else none
                    error = self.KEPT if len(idx) else self.GONE
                    capped |= bad_groups and not len(idx)
                elif not len(idx):
                    error = self.EMPTY
            b = Budget(c, idx, self.leds if idx is None else len(idx), error)
            b.wled = bool((wled if idx is None else wled[idx]).any())
            if prev is not None and b.n:             # (a save never makes limited lights jump up)
                b.k, b.low, b.t, b.needs = prev.k, prev.low, prev.t, prev.needs.copy()
            self.budgets.append(b)
        self.capped = capped
        self.needed = bool(net or self.bad or self.osc or self.cues or self.power or self.budgets or capped)
        self.universes = universes
        self.want_px = bool(net or self.power or self.budgets or capped or any("groups" in t["send"] for t in self.osc))

    @staticmethod
    def _feeds(d, ip):
        """What tells a device from another one, in any project: its MAC, the address it is sent to, and for multicast
        its universes. A virtual device has no supply."""
        if d.get("virtual"):
            return frozenset()
        out = {("mac", d["mac"])} | ({("host", ip)} if ip else set())
        if is_network(d) and not ip and not d.get("address_dropped") and d.get("protocol") == "sacn":
            try:
                out |= universe_keys({**d, **clean_network(d, d["mac"], d["strips"])})
            except ProjectError:
                pass
        return frozenset(out)

    def _moved(self, old, idx):
        """LEDs of the old plan where they are now (the devices may have moved or changed)."""
        new = [np.zeros(0, np.int64)]
        for mac, (a, b) in zip(old.macs, old.slices):
            if mac in self.macs:
                start, end = self.slices[self.macs.index(mac)]
                part = idx[(idx >= a) & (idx < b)] - a + start
                new.append(part[part < end])
        return np.sort(np.concatenate(new))

    def same_leds(self, layout):
        ends = np.cumsum([0] + [sum(st) for *_, st in layout]).tolist()
        return self.macs == [m for m, *_ in layout] and self.slices == list(zip(ends, ends[1:]))


class Outputs:
    """The outputs of the project on the lights: configure() after a change (under the engine's lock), frame() from
    the render thread. What leaves the computer does so from the outputs thread, started by the first frame
    that needs it."""

    def __init__(self, sender=None, log=print, ports=None, clock=time.monotonic):
        self.sender, self.log = sender or Sender(), log
        self.moves = None                            # programmer.Moves (the engine sets it)
        self.limit = None                            # limits.Guard (limits.Keeper sets it): heads that must be dark
        self.first_limit = lambda pid: None          # ... and the first one of another project (Keeper.first)
        self.pid = self.plan = None                  # plan None: nothing but DDP (the office)
        self.calm = False                            # the project's Calm is on (the engine sets it): WHEEL_GAP_CALM
        self.flashes = None                          # the project's strobe limit, flashes a second (the engine sets it)
        self.pixels = PixelOut(self.sender, ports)
        self.osc = OscOut(self.sender, clock)
        self.power = Power(self.sender, log, clock)
        self._wake = threading.Event()
        self.power.wake = self._wake.set
        self.midi = None                             # controls.Midi, for the cue messages
        self.ddp = {}                                # mac -> Rate
        self.beats, self._beat = 0, None             # beats counted here; (which counter, its value) last frame
        self._cue_n = None                           # the last of the show's cue events seen
        self._cues = collections.deque(maxlen=64)    # cues reached, for OSC
        self._job = self._thread = None
        self.raw = None                              # a recording's (universes, sent as they are?) for this frame: PixelPlan.fill
        self.tape = self.tag = None                  # recording.Live, and which of its frames this is (the engine sets them)
        self._closing = False
        self._logged = None
        self._show = "stopped"
        self.wled = False                            # the mode is WLED's own

    def prepare(self, pid, layout, devices, groups, controls, conf, capped=False, bad_groups=False, universes=(),
                profiles=None):
        """The Plan for configure(), built without the engine's lock (the frames go on meanwhile). profiles: the
        project's own fixture profiles (Plan)."""
        old = self.plan
        return Plan(layout, devices, groups, controls, conf, old if pid == self.pid else None, capped, bad_groups,
                    universes, profiles)

    def configure(self, pid, layout, devices, groups, controls, conf, capped=False, bad_groups=False, universes=(),
                  plan=None, profiles=None):
        """plan: prepare()'s, for the same arguments (only the swap then happens under the engine's lock)."""
        if plan is None:
            plan = self.prepare(pid, layout, devices, groups, controls, conf, capped, bad_groups, universes, profiles)
        elif pid == self.pid and self.plan is not None:
            plan.pixels.keep_wheels(self.plan.pixels)       # (the wheels' moves while it was built)
        self.power.configure(pid, conf["power"], plan.covers, plan.feeds, plan.room, plan if plan.needed else None)
        self._use(pid, plan if plan.needed else None)

    def _use(self, pid, plan):
        if self.plan is None or plan is None:        # (the show went on meanwhile: no burst of old cues and beats)
            self._cue_n = self._beat = None
            self._cues.clear()
            if plan is None and self.midi is not None and self.plan is not None:
                self.midi.out.stop_cues()
        self.ddp = {m: r for m, r in self.ddp.items() if plan is None or m in plan.macs}
        if pid != self.pid:
            self.limit = self.first_limit(pid)
        self.pid, self.plan = pid, plan
        self._wake.set()

    def disable(self, pid, layout=(), limit=False):
        """The project's outputs can't be used. limit: it has some, so its budgets are kept as they are, or every LED is
        held to CAP; no switch is touched. Without any: nothing but DDP."""
        if limit and pid == self.pid and self.plan is not None and self.plan.same_leds(layout):
            return
        plan = Plan(layout, [], [], [], EMPTY, capped=True) if limit else None
        with self.power.lock:
            if pid == self.pid and limit:
                self.power.token = plan
            else:
                self.power.configure(pid, [], {}, None, plan.room if limit else (), plan)
        self._use(pid, plan)

    def idle(self, lit, show):
        """A frame of a project without outputs, while a switch of one that left the lights waits for its Off."""
        with self.power.lock:
            if self.power.token is None:
                self.power.lit, self.power.show = lit, show

    def saved_elsewhere(self, pid, conf):
        self.power.saved_elsewhere(pid, conf["power"])

    # -- the render thread
    def frame(self, plan, frames, gain, flashes, dt, lit, show, state):
        """One frame -> (px, scale). px: every LED's bytes, (n, 3), with warm-ups and budgets applied (None if no
        output needs them); scale: the factor per LED, for the live preview, or None. frames None: WLED shows its
        own look (an Art-Net or sACN device has none: dark). flashes: {device number: its Identify pixels}.
        state: for OSC and the cues (Engine._outputs_state), or a function that gives it."""
        warm = self.power.observe(lit, show, plan)
        px = scale = None
        self.wled = frames is None
        if plan.want_px:
            if not frames:
                px = np.zeros((plan.leds, 3), np.uint8)
            elif len({fr.dtype for fr in frames}) == 1:     # (row by row: one call over all strips gives the same bytes)
                px = to_leds(np.concatenate(frames) if len(frames) > 1 else frames[0], gain)
            else:
                px = np.concatenate([to_leds(fr, gain) for fr in frames])
            if len(px) != plan.leds:
                raise ValueError("the strips are changing")
            for k, flash in flashes.items():
                a, b = plan.slices[k]
                px[a:b] = flash
            for sid, k in warm.items():
                if sid in plan.power:
                    scale = self._lower(scale, plan.leds, plan.power[sid], k)
            if scale is not None:
                px = (px * scale[:, None]).astype(np.uint8)
            if plan.capped:
                cap = np.minimum(1.0, CAP / np.maximum(px.max(axis=1), 1)) if len(px) else np.ones(0)
                px, scale = (px * cap[:, None]).astype(np.uint8), cap if scale is None else scale * cap
            if plan.budgets:
                px, scale = self._limit(plan, px, scale, dt)
        fixtures = (frames is None or not lit, self._hi(plan, frames, gain, scale, px) if plan.pixels.fine else None,
                    {plan.slices[k][0] for k in flashes}, self.raw)  # (Identify lights a fixture in the dark too)
        plan.pixels.wheel_gap = WHEEL_GAP_CALM if self.calm else WHEEL_GAP
        plan.pixels.apart = 1.0 / self.flashes if self.flashes else 0.0
        plan.pixels.moves, plan.pixels.limit = self.moves, self.limit
        try:                                         # (OSC and cues: a fault there never costs the lights a frame)
            told = self._state(plan, state() if callable(state) else state)
        except Exception as e:
            told = None
            self._complain(e)
        self._job = (plan, px, told, fixtures, self.tape, self.tag)
        if self._thread is None and not self._closing:
            self._thread = threading.Thread(target=self._run, daemon=True, name="outputs")
            self._thread.start()
        self._wake.set()
        return px, scale

    @staticmethod
    def _hi(plan, frames, gain, scale, px):
        """The colours of the LEDs of fixtures with fine channels (plan.pixels.hi_leds, in that order) in 16 bits: the
        same gamma, brightness and limits as px. Where px was changed after the look (Identify, a locate), it is px's
        value, as 16 bits. Only those LEDs: the rest of the room costs nothing here."""
        leds = plan.pixels.hi_leds
        if px is None or not frames or not len(leds):
            return None
        f = np.concatenate(frames)[leds] if len(frames) > 1 else np.asarray(frames[0])[leds]
        f = f / np.maximum(f.max(axis=1, keepdims=True), 1.0)              # (as scenes.to_leds: overdriven keeps its hue)
        hi = np.clip(f * gain, 0, 1) ** GAMMA * 65535
        if scale is not None:
            hi = hi * scale[leds][:, None]
        hi = (hi + 0.5).astype(np.uint16)
        p = px[leds]
        off = np.abs(hi.astype(np.int32) - p.astype(np.int32) * 257).max(axis=1) > 771      # (3 of 255: rounding, limits)
        hi[off] = p[off].astype(np.uint16) * 257
        return hi

    @staticmethod
    def _lower(scale, n, idx, k):
        scale = np.ones(n) if scale is None else scale
        if idx is None:
            return np.minimum(scale, k)
        scale[idx] = np.minimum(scale[idx], k)
        return scale

    def _limit(self, plan, px, scale, dt):
        sums, limit = px.sum(axis=1, dtype=np.int64), None
        for b in plan.budgets:
            k = b.step(b.total(sums), dt)
            if k < 1:
                limit = self._lower(limit, plan.leds, b.idx, k)
        if limit is not None:
            px = (px * limit[:, None]).astype(np.uint8)      # (rounded down: never over)
            sums = px.sum(axis=1, dtype=np.int64)
            scale = limit if scale is None else scale * limit
        for b in plan.budgets:
            b.amps = b.current(b.total(sums)) / 1000
        return px, scale

    def _state(self, plan, s):
        """Beats and cues are counted here, every frame, so none is lost if the outputs thread skips one."""
        f, n = s["f"], s["f"].get("beats")
        if isinstance(n, (int, np.integer)):
            if self._beat is not None and self._beat[0] == s["mode"] and n > self._beat[1]:
                self.beats = (self.beats + 1) & 0x7FFFFFFF
            self._beat = (s["mode"], n)
        if self._cue_n is not None and s["show"] != "stopped":
            for c in s["cue_log"]:
                if c["n"] > self._cue_n:
                    self._cues.append(c["name"])
                    for rule in plan.cues if self.midi is not None else ():
                        self.midi.cue(rule["port"], rule["message"], c["index"])      # (only queued)
        self._cue_n = s["cue_n"]
        if s["show"] == "stopped" != self._show and self.midi is not None:
            self.midi.out.stop_cues()
        self._show = s["show"]
        return {**{k: s[k] for k in ("mode", "brightness", "calm", "show", "cue", "controls")},
                "beat": self.beats, "bpm": float(f["bpm"]) if f.get("bpm") else None}

    # -- the outputs thread
    def _run(self):
        plan = None
        while True:
            self._wake.wait(0.01 if self.pixels.last else 0.1 if self.power.busy() else None)
            self._wake.clear()
            try:
                if self._closing:
                    self.pixels.finish(list(self.pixels.live))
                    self.pixels.drain()
                    return
                if self.plan is not plan:
                    plan = self.plan
                    if plan is None or not plan.pixels.rows:     # (else frame() ends the ones that went)
                        self.pixels.finish(list(self.pixels.live))
                    self.pixels.prune({d["d"]["mac"] for d in plan.pixels.devices} if plan is not None else (),
                                      plan.pixels.uowner if plan is not None else ())
                    self.osc.configure(plan.osc if plan is not None else [])
                job, self._job = self._job, None
                if job is not None and job[0] is plan:
                    if plan.pixels.rows:
                        self.pixels.frame(plan.pixels, job[1], *job[3])
                    if job[4] is not None:
                        job[4].rows(job[5], plan.pixels.filled if plan.pixels.rows else np.zeros_like(plan.pixels.buf))
                    cues = [self._cues.popleft() for _ in range(len(self._cues))]
                    if plan.osc and job[2] is not None:
                        self.osc.step(job[2], job[1], cues, plan)
                self.pixels.step()
                self.power.tick()
            except Exception as e:                   # the outputs go on
                self._complain(e)
                if self._closing:
                    return

    def _complain(self, e):
        """(every 10 s at most)"""
        if self._logged is None or time.monotonic() - self._logged > 10:
            self._logged = time.monotonic()
            self.log(f"! outputs: {e!r}")

    def close(self):
        """Lightshaders stops: the network pixels go dark and the sACN streams end."""
        self._closing = True
        self._wake.set()
        if self._thread is not None:
            self._thread.join(2)
        self.sender.close()

    # -- for the site
    def test(self, oid, pid=None):
        """"Send a test message" to one OSC target (of project pid)."""
        plan = self.plan if pid in (None, self.pid) else None
        conf = next((t for t in plan.osc if t["id"] == oid), None) if plan is not None else None
        if conf is None:
            raise ProjectError("No such OSC target (save it first).")
        if not conf["host"]:
            raise ProjectError("Set the target's address first.")
        ip, error = self.sender.names.resolve(conf["host"])
        if ip is None:
            raise ProjectError(error)
        try:
            self.sender.udp("osc", osc("/roomlights/test", SOURCE_NAME), (ip, conf["port"]), f"/roomlights/test {SOURCE_NAME}")
        except OSError as e:
            raise ProjectError(f"Couldn't send: {e.strerror or e}") from None
        for t in self.osc.targets:
            if t.conf["id"] == oid:
                t.rate.add()
        return "/roomlights/test"

    def _budget_status(self, b):
        free = self.wled and b.wled
        return {"id": b.conf["id"], "name": b.conf["name"], "limit": b.conf["amps"], "error": b.error,
                "amps": None if free or b.error in (Plan.GONE, Plan.EMPTY) else round(b.amps, 2), "factor": round(b.k, 3),
                "limiting": b.k < 0.9995 and not free, "unlimited": "wled" if free else None}

    def output_live(self, o):
        """(packets per second, why it can't send or None) of an output of a universe of the project on the lights."""
        if o["protocol"] == "usbdmx":                # (what its interface's thread writes, and why it can't)
            usb = self.pixels.usb.status(o["port"]) if self.pixels.usb and o.get("port") else None
            return (usb or {}).get("fps", 0), (usb or {}).get("error")
        key = output_key(o)
        r = self.pixels.key_rates.get(key)
        return (r.get() if r else 0), (self.pixels.error(key[1]) if key[1] is not None else None)

    def count_ddp(self, mac, n):
        if mac not in self.ddp:
            self.ddp[mac] = Rate()
        self.ddp[mac].add(n)

    def stays(self):
        """What is sent to this same computer only, or nowhere (the Demo room's; imported, without an address yet): {mac}."""
        plan = self.plan
        if plan is None:
            return set()
        stay = lambda o: not sends(o) or str(host_of(o)).startswith("127.")  # noqa: E731
        own = {ent["u"]["id"] for ent in plan.pixels.unis if ent["u"]["outputs"] and all(stay(o) for o in ent["u"]["outputs"])}
        return {x["d"]["mac"] for x in plan.pixels.devices if (x["uid"] in own if x.get("uid") else x["d"].get("protocol") is not None and stay(x["d"]))}

    def status(self, layout, devices):
        """GET /api/outputs/status and the WebSocket's live.outputs."""
        plan, by_mac = self.plan, {d["mac"]: d for d in devices}
        net = {x["d"]["mac"]: x for x in plan.pixels.devices} if plan is not None else {}
        targets = {t.conf["id"]: t for t in self.osc.targets}
        pixels, osc_ = [], []
        for mac, ip, online, _ in layout:
            d = by_mac.get(mac) or {}
            # (a fixture is "dmx", also one that can't be read; only an old-form fixture that runs as it is, not moved to
            # a universe, keeps its own protocol)
            fixture = is_fixture(d) or (looks_like_fixture(d) and mac not in net)
            proto = "virtual" if d.get("virtual") else "dmx" if fixture else d.get("protocol") or "ddp" if is_network(d) \
                else "ddp"
            rate = self.pixels.rates.get(mac) if proto in PROTOCOLS + ("dmx",) else self.ddp.get(mac)
            row = {"mac": mac, "name": d.get("name") or mac, "protocol": proto, "to": None if proto == "virtual" else ip,
                   "universes": None, "pps": rate.get() if rate else 0, "error": None}
            if proto == "ddp" and not online:
                row["error"] = "Not found on the network."
            elif mac in net and proto == "dmx":   # a fixture: its universe's name; the outputs are in "universes"
                x = net[mac]
                ent = plan.pixels.uni.get(x["uid"])
                row.update(to=ent["u"]["name"] if ent else None, universe=x["uid"])
                row["error"] = x["error"] or next((self.pixels.error(k[1]) for k in x["keys"] if k[0] != "usbdmx"
                                                   and self.pixels.error(k[1])), None)
            elif mac in net:
                x = net[mac]
                first, last = row["universes"] = x["universes"]
                if proto == "usbdmx":            # what its thread really writes, and why it can't (missing, in use, lost)
                    row["to"] = x["d"]["port"]
                    usb = self.pixels.usb.status(x["d"]["port"]) if x["keys"] and self.pixels.usb else None
                    row["pps"], row["error"] = (usb or {}).get("fps", 0), x["error"] or (usb or {}).get("error")
                else:
                    row["error"] = x["error"] or self.pixels.error(x["d"]["ip"])
                if x["keys"] and proto == "sacn" and x["d"]["ip"] is None:
                    row["to"] = multicast(first) + ("…" if last > first else "")
            elif plan is not None:
                row["error"] = plan.bad.get(mac)
            pixels.append(row)
        for c in plan.osc if plan is not None else []:
            t = targets.get(c["id"])
            osc_.append({"id": c["id"], "name": c["name"], "mps": t.rate.get() if t else 0, "on": c["on"],
                         "last_error": "Set the address." if not c["host"] else t.error if t else None})
        unis = []
        for ent in plan.pixels.unis if plan is not None else []:
            outs = []
            for o, err, warn in zip(ent["u"]["outputs"], ent["errors"], ent.get("warnings") or [None] * len(ent["errors"])):
                key = output_key(o)
                pps, live = self.output_live(o) if err is None else (0, None)
                to = key[1] if key[1] is not None else multicast(key[2]) if sends(o) else None
                outs.append({"key": key_text(key), "name": output_name(o), "protocol": o["protocol"], "to": to, "pps": pps,
                             "error": err or live, "warning": warn})
            unis.append({"id": ent["u"]["id"], "name": ent["u"]["name"], "outputs": outs})
        return {"project": self.pid, "pixels": pixels, "osc": osc_, "universes": unis,
                "midi": self.midi.out_status([c["port"] for c in plan.cues] if plan is not None else [])
                if self.midi is not None else [],
                "power": self.power.status(),
                "budget": [self._budget_status(b) for b in (plan.budgets if plan is not None else [])],
                "capped": plan is not None and plan.capped, "error": plan.why if plan is not None and plan.capped else None,
                "sandbox": self.sender.sandbox}
