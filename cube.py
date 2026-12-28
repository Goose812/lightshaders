"""The light cube (Dig-Octa) follows the room's colours.

The cube runs its own WLED "Heart" (preset 4) on the board: Pacifica caustics, a slowly drifting
Multiply tint, and Puddles that answer the cube's own microphone. Its sound reaction and motion stay
on the board; Lightshaders only repaints those layers with the colours the control site is showing
(album cover in Music sync, the chosen colours in Customise, ...), and follows Off, WLED's own and
the brightness slider. Nothing is streamed to it, so it is never adopted as a strip controller.

Heart layout (WLED 16 keeps segment ids gap-free; see octa-designer/tools/heart.py):
    0-4    Caustics   Pacifica, palette "Color Gradient" of colours 1-3
    8-12   Tint       Palette effect, blend Multiply (keeps Pacifica's whitecaps from going white)
    13-17  Voice      Puddles on sound, blend Stencil

While it follows the room the caustics become Lake (slow water ripples) and the tint goes off:
Pacifica is an ocean look - a blue base, four wave layers added together and blue-weighted
whitecaps - so album colours came out mixed and blue-white. The frosted acrylic averages every
colour in the cube, so the cube is led by the room's main colour drifting towards its nearest
neighbour, and the sound reaction is the room colour that stands out most (never an invented one).
"""

import colorsys
import threading
import time

import requests

from ours import CUBE_IP, CUBE_MAC

HEART = 4                           # the cube's own look (boot preset)
CAUSTICS, TINT, VOICE = range(0, 5), range(8, 13), range(13, 18)
BRI_AT_FULL = 150                   # cube brightness at 100 % on the site (Heart was tuned at 120-150)
LAKE, LAKE_SPEED, LAKE_BRI = 75, 60, 200   # Lake's dark troughs need more segment brightness than Pacifica's 150
FADE = 20                           # WLED transition, tenths of a second
CHECK_EVERY = 1.0
PING_EVERY = 10


def _rgb(h):
    h = h.lstrip("#")
    return [int(h[i:i + 2], 16) for i in (0, 2, 4)]


def _led(c):
    """Screen colour -> WLED value: WLED applies gamma 2.8 on output, the cover was made for ~2.2."""
    return [round(255 * (v / 255) ** (2.2 / 2.8)) for v in c]


def _full(c):
    """Same hue and saturation at full value: a dark colour would leave the cube dim."""
    h, s, _ = colorsys.rgb_to_hsv(*(v / 255 for v in c))
    return [round(v * 255) for v in colorsys.hsv_to_rgb(h, s, 1.0)]


def _hue_gap(a, b):
    ha, sa, _ = colorsys.rgb_to_hsv(*(v / 255 for v in a))
    hb, sb, _ = colorsys.rgb_to_hsv(*(v / 255 for v in b))
    d = abs(ha - hb)
    return min(d, 1 - d) * min(sa, sb) + abs(sa - sb) * 0.3


def _mix(a, b, k):
    return [round(x + (y - x) * k) for x, y in zip(a, b)]


def look_for(colors):
    """Hex colours (the room's, main colour first) -> (caustics [3], voice) as WLED values."""
    cols = [_full(_rgb(c)) for c in colors][:5]
    vivid = [c for c in cols if colorsys.rgb_to_hsv(*(v / 255 for v in c))[1] >= 0.2]
    if vivid:
        cols = vivid            # white/grey on a cover washes the frosted cube out (and quadruples the current)
    main, others = cols[0], cols[1:]
    voice = max(others, key=lambda c: _hue_gap(c, main), default=None)
    if voice is None or _hue_gap(voice, main) < 0.12:
        voice = _mix(main, [255, 255, 255], 0.6)       # nothing stands out: a pale flash of the main colour
    rest = [c for c in others if c is not voice]
    near = min(rest, key=lambda c: _hue_gap(c, main), default=_mix(main, [255, 255, 255], 0.25))
    return [_led(c) for c in (main, near, main)], _led(voice)


class Cube:
    def __init__(self, engine, log):
        self.engine, self.log = engine, log
        self.ip = CUBE_IP
        self.online = False
        self.uptime = 0
        self.sent = None                # what the cube shows now, as last sent
        self.colors = []
        self._last_ping = 0.0

    def status(self):
        return {"online": self.online, "ip": self.ip, "colors": self.colors}

    # ----------------------------------------------------------- network ----
    def _post(self, state):
        requests.post(f"http://{self.ip}/json/state", json=state, timeout=3).raise_for_status()

    def _ping(self):
        """Online? Rebooted (it then boots into the blue/orange Heart, so repaint)? Moved?"""
        seen = self.engine.registry.find(CUBE_MAC)
        if seen and seen.get("ip"):
            self.ip = seen["ip"]
        try:
            info = requests.get(f"http://{self.ip}/json/info", timeout=2).json()
            ok = info.get("mac", "").lower().replace(":", "") == CUBE_MAC
        except (requests.RequestException, ValueError):
            ok, info = False, {}
        if ok and (not self.online or info.get("uptime", 0) < self.uptime):
            self.sent = None
        if ok != self.online:
            self.log(f"Cube is {'online at ' + self.ip if ok else 'offline'}")
        self.online, self.uptime = ok, info.get("uptime", 0) if ok else 0

    # ------------------------------------------------------------ follow ----
    def _target(self):
        e = self.engine
        with e.lock:
            mode, status, bri = e.mode_id, e.mode.status() or {}, e.brightness
        if mode == "off" or bri == 0 or e.night_active():
            return ("off",)                             # off, or the night window (see Engine.night_active)
        cols = [c for c in status.get("colors") or [] if isinstance(c, str) and len(c.lstrip("#")) == 6]
        bri = max(1, round(BRI_AT_FULL * bri / 100))
        if mode == "wled" or not cols:
            return ("own", bri)                 # nothing to follow: the cube's own blue/orange Heart
        return ("room", bri, tuple(cols))

    def _apply(self, target):
        kind = target[0]
        if kind == "off":
            self._post({"on": False, "transition": FADE})
            self.colors = []
            return
        if self.sent is None or self.sent[0] != kind:
            self._post({"ps": HEART})           # the Heart layers in place before repainting them
            time.sleep(0.8)
        if kind == "own":
            self._post({"on": True, "bri": target[1], "transition": FADE})
            self.colors = []
            return
        caustics, voice = look_for(target[2])
        seg = ([{"id": i, "fx": LAKE, "sx": LAKE_SPEED, "bri": LAKE_BRI, "pal": 4, "col": caustics} for i in CAUSTICS]
               + [{"id": i, "on": False} for i in TINT]
               + [{"id": i, "col": [voice, [0, 0, 0], [0, 0, 0]]} for i in VOICE])
        self._post({"on": True, "bri": target[1], "transition": FADE, "seg": seg})
        self.colors = list(target[2])

    def run(self, stop_flag):
        while not stop_flag():
            now = time.time()
            if now - self._last_ping > (PING_EVERY if self.online else 30):
                self._last_ping = now
                self._ping()
            if self.online:
                target = self._target()
                if target != self.sent:
                    try:
                        self._apply(target)
                        self.sent = target
                    except requests.RequestException as e:
                        self.log(f"! cube: {e!r}")
                        self.online = False
            time.sleep(CHECK_EVERY)
