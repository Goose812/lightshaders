"""MIDI controller profiles (docs/inputs.md, "Controller profiles").

A profile describes one known controller model: where each physical control sits (for the picture in Inputs >
Controls), what it sends in the factory setup (MIDI type, channel, number) and how its lights take a colour. The data
lives in midi_profiles/*.json (one file per model, plus palettes.json); every file names the maker's documents it was
taken from, and a profile or control whose numbers aren't confirmed by those documents says "verified": false.

Light kinds (a control's "light" names one of its profile's "lights"):
  rgb        velocity = the index of the nearest colour in a palette (palettes.json), sent on a fixed steady channel
             (the APC mini mk2 uses the channel for brightness: 7 = 100 %)
  palette    a few fixed colours, each a velocity (the APC mini mk1: green, red, yellow); black = "off"
  single     one colour, on or off (a colour darker than OFF_BELOW is off)
  rgb-sysex  the exact colour as 0..127 per channel in one sysex message (Novation's documented LED lighting sysex)
Blinking and pulsing values are listed per light ("blink_values", "blink_channels") so they can be checked and are
never sent. Only steady colours leave Lightshaders.

A device matches a profile by its Windows name (the regular expressions of the profile's "ports", case-insensitive).
Windows names a USB device's second port "MIDIIN2 (Name)" and its output "MIDIOUT2 (Name)": output_name() gives the
output a control's light goes to.
"""

import json
import re
import threading
from pathlib import Path

DIR = Path(__file__).resolve().parent / "midi_profiles"
FORMAT = "roomlights.midi-profile"
KINDS = ("pad", "button", "fader", "knob", "encoder", "key", "jack")
LIGHT_KINDS = ("rgb", "palette", "single", "rgb-sysex")
ID_RE = re.compile(r"[a-z0-9][a-z0-9-]{0,59}")
HEX_RE = re.compile(r"#[0-9a-fA-F]{6}")
MAX_CONTROLS = 400
MAX_SIZE = 2000
OFF_BELOW = 24                   # a single-colour light is lit for a colour whose brightest channel reaches this (0..255)
DEFAULT_ON, DEFAULT_OFF = "#cafe03", "#000000"   # a button without its own pad colours: lime while on, dark while off
_SECOND = re.compile(r"^MIDI(IN|OUT)(\d+) \((.*)\)$", re.I)
_DUP_PREFIX = re.compile(r"^(\d{1,2})- ")        # Windows' second identical device: "2- APC mini mk2"
_DUP_SUFFIX = re.compile(r" \((\d{1,2})\)$")      # controls.unique_names' second one: "APC mini mk2 (2)"


def split_instance(name):
    """A device name without what tells two identical devices apart -> (base name, instance or ""):
    "2- APC mini mk2", "APC mini mk2 (2)" and "MIDIIN2 (2- APC Key 25 mk2)" are the profile's names with instance "2"."""
    inst = []
    m = _DUP_SUFFIX.search(name)
    if m:
        inst.append(m[1]); name = name[:m.start()]
    m = _DUP_PREFIX.match(name)
    if m:
        inst.append(m[1]); name = name[m.end():]
    s = _SECOND.match(name)
    if s:
        inner = s[3]
        m = _DUP_PREFIX.match(inner)
        if m:
            inst.append(m[1]); inner = inner[m.end():]
        m = _DUP_SUFFIX.search(inner)
        if m:
            inst.append(m[1]); inner = inner[:m.start()]
        name = f"MIDI{s[1]}{s[2]} ({inner})"
    return name, "-".join(inst)
NOTE_NAMES = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")


class ProfileError(ValueError):
    pass


def hex_rgb(h):
    """"#rrggbb" -> (r, g, b) 0..255."""
    return int(h[1:3], 16), int(h[3:5], 16), int(h[5:7], 16)


def distance(a, b):
    """How different two colours look ("redmean": a weighted RGB distance, cheap and close to perception)."""
    rm = (a[0] + b[0]) / 2
    dr, dg, db = a[0] - b[0], a[1] - b[1], a[2] - b[2]
    return (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db


def nearest(rgb, choices):
    """choices: [(value, (r, g, b))] -> the value whose colour is closest (the first of equals)."""
    best, bd = None, None
    for v, c in choices:
        d = distance(rgb, c)
        if bd is None or d < bd:
            best, bd = v, d
    return best


class Sysex(bytes):
    """A light's whole sysex message; `head` bytes of it are the header that several lights can share: MIDI out sends
    the colourspecs of many lights in one message (Novation: up to 81 after one header)."""
    head = 0

    def __new__(cls, data, head=0):
        o = super().__new__(cls, data)
        o.head = head
        return o


MEMO = 8192                                      # cached light messages per library (cleared when full)


# ------------------------------------------------------------------ loading and checking ----
def _num(v, what, lo, hi, integer=False, null=False):
    if v is None and null:
        return None
    if isinstance(v, bool) or not isinstance(v, (int, float)) or (integer and not isinstance(v, int)) or not lo <= v <= hi:
        raise ProfileError(f"{what} must be {'an integer' if integer else 'a number'} from {lo} to {hi}.")
    return v


def _text(v, what, n=4000):
    if not isinstance(v, str) or not v.strip() or len(v) > n:
        raise ProfileError(f"{what} must be text (at most {n} characters).")
    return v


def _bilingual(v, what):
    if v is None:
        return None
    if not isinstance(v, dict) or set(v) != {"en", "sv"}:
        raise ProfileError(f"{what} must be {{\"en\", \"sv\"}}.")
    return {k: _text(v[k], f"{what}.{k}") for k in ("en", "sv")}


def _palettes(doc):
    if not isinstance(doc, dict) or not isinstance(doc.get("palettes"), dict):
        raise ProfileError("palettes.json: \"palettes\" must be an object.")
    out = {}
    for pid, p in doc["palettes"].items():
        cols = p.get("colours") if isinstance(p, dict) else None
        if not isinstance(cols, list) or not 1 <= len(cols) <= 128 or not all(isinstance(c, str) and HEX_RE.fullmatch(c) for c in cols):
            raise ProfileError(f"palette {pid}: colours must be 1 to 128 \"#rrggbb\".")
        if not p.get("sources"):
            raise ProfileError(f"palette {pid}: name its sources.")
        out[pid] = [c.lower() for c in cols]
    return out


def _light(name, s, palettes):
    what = f"light {name}"
    if not isinstance(s, dict) or s.get("kind") not in LIGHT_KINDS:
        raise ProfileError(f"{what}: kind must be one of {', '.join(LIGHT_KINDS)}.")
    k = s["kind"]
    blink_v = s.get("blink_values", [])
    blink_c = s.get("blink_channels", [])
    for lst, lo, hi in ((blink_v, 0, 127), (blink_c, 1, 16)):
        if not isinstance(lst, list) or not all(isinstance(x, int) and not isinstance(x, bool) and lo <= x <= hi for x in lst):
            raise ProfileError(f"{what}: blink_values / blink_channels must be lists of MIDI values.")
    out = {"kind": k, "verified": s.get("verified", True) is not False, "blink_values": blink_v, "blink_channels": blink_c}
    if k == "rgb":
        if s.get("palette") not in palettes:
            raise ProfileError(f"{what}: unknown palette {s.get('palette')!r}.")
        out["palette"] = s["palette"]
        out["channel"] = _num(s.get("channel"), f"{what}: channel", 1, 16, True, null=True)
        if out["channel"] in blink_c:
            raise ProfileError(f"{what}: channel {out['channel']} blinks or pulses.")
    elif k == "palette":
        cols = s.get("colours")
        if not isinstance(cols, list) or not cols or not all(isinstance(c, list) and len(c) == 2 for c in cols):
            raise ProfileError(f"{what}: colours must be [[velocity, \"#rrggbb\"], ...].")
        out["colours"] = [[_num(v, f"{what}: velocity", 1, 127, True), c.lower() if isinstance(c, str) and HEX_RE.fullmatch(c)
                           else _text(None, f"{what}: colour")] for v, c in cols]
        out["off"] = _num(s.get("off", 0), f"{what}: off", 0, 127, True)
        if any(v in blink_v for v, _ in out["colours"]) or out["off"] in blink_v:
            raise ProfileError(f"{what}: a blinking value is used.")
    elif k == "single":
        c = s.get("colour")
        if not isinstance(c, str) or not HEX_RE.fullmatch(c):
            raise ProfileError(f"{what}: colour must be \"#rrggbb\" (what the LED looks like).")
        out["colour"] = c.lower()
        out["on"] = _num(s.get("on"), f"{what}: on", 0, 127, True)
        out["off"] = _num(s.get("off", 0), f"{what}: off", 0, 127, True)
        if out["on"] in blink_v or out["off"] in blink_v:
            raise ProfileError(f"{what}: a blinking value is used.")
    else:
        h = s.get("header")
        if not isinstance(h, list) or not 2 <= len(h) <= 16 or h[0] != 0xF0 or not all(
                isinstance(b, int) and not isinstance(b, bool) and 0 <= b <= 127 for b in h[1:]):
            raise ProfileError(f"{what}: header must be the sysex bytes before the colour (F0 ...).")
        out["header"] = list(h)
    return out


def _note_name(n):
    return f"{NOTE_NAMES[n % 12]}{n // 12 - 1} ({n})"


def _expand(run, i0):
    """One entry of "controls" -> [control]: a single control, a run of them (numbers, channels or count, each
    placed dx, dy further), or a keyboard ("keys")."""
    if not isinstance(run, dict):
        raise ProfileError(f"control {i0 + 1} isn't an object.")
    base = {k: run.get(k) for k in ("type", "channel", "port", "light")}
    verified = run.get("verified", True) is not False
    if run.get("keys"):
        first = _num(run.get("first"), "keys: first", 0, 127, True)
        count = _num(run.get("count"), "keys: count", 1, 88, True)
        if first + count > 128:
            raise ProfileError("keys: past note 127.")
        x, y, w, h = (_num(run.get(k), f"keys: {k}", 0, MAX_SIZE) for k in ("x", "y", "w", "h"))
        out, white = [], 0
        for n in range(first, first + count):
            black = n % 12 in (1, 3, 6, 8, 10)
            if black:
                c = {"kind": "key", "black": True, "x": x + white * w - w * 0.3, "y": y, "w": w * 0.6, "h": h * 0.62}
            else:
                c = {"kind": "key", "black": False, "x": x + white * w, "y": y, "w": w, "h": h}
                white += 1
            out.append({**base, **c, "number": n, "label": "Key " + _note_name(n), "verified": verified})
        return out
    lists = {k: run[k] for k in ("numbers", "channels", "labels") if k in run}
    for k, v in lists.items():
        if not isinstance(v, list) or not 1 <= len(v) <= 128:
            raise ProfileError(f"control {i0 + 1}: {k} must be a list of 1 to 128.")
    n = len(run["numbers"]) if "numbers" in run else len(run["channels"]) if "channels" in run else \
        _num(run.get("count", 1), f"control {i0 + 1}: count", 1, 128, True)
    if any(len(v) != n for v in lists.values()):
        raise ProfileError(f"control {i0 + 1}: numbers, channels and labels must be equally long.")
    x, y, w, h = (_num(run.get(k), f"control {i0 + 1}: {k}", 0, MAX_SIZE) for k in ("x", "y", "w", "h"))
    dx, dy = (_num(run.get(k, 0), f"control {i0 + 1}: {k}", -MAX_SIZE, MAX_SIZE) for k in ("dx", "dy"))
    out = []
    for i in range(n):
        num = run["numbers"][i] if "numbers" in run else run.get("number")
        ch = run["channels"][i] if "channels" in run else run.get("channel")
        if "labels" in run:
            label = run["labels"][i]
        elif isinstance(run.get("label"), str):
            try:                                     # (a pad: the maker's grid label, or its note number unchanged)
                label = run["label"].format(i=i + 1, number=num, ch=ch)
            except (KeyError, IndexError, ValueError):
                raise ProfileError(f"control {i0 + 1}: a label may use {{i}}, {{number}} and {{ch}} only.") from None
        else:
            label = f"{'CC' if run.get('type') == 'cc' else 'Note'} {num}" if num is not None else f"Control {i0 + i + 1}"
        out.append({**base, "kind": run.get("kind"), "number": num, "channel": ch, "label": label,
                    "x": x + i * dx, "y": y + i * dy, "w": w, "h": h, "verified": verified})
    return out


def check(doc, palettes, source="profile"):
    """A profile file -> the profile, expanded and checked. Raises ProfileError with the reason."""
    if not isinstance(doc, dict) or doc.get("format") != FORMAT or doc.get("version") != 1:
        raise ProfileError(f"{source}: not a {FORMAT} version 1 file.")
    pid = doc.get("id")
    if not isinstance(pid, str) or not ID_RE.fullmatch(pid):
        raise ProfileError(f"{source}: id must be lower-case letters, digits and -.")
    try:
        prof = _check(doc, palettes, pid)
    except ProfileError as e:
        raise ProfileError(f"{source} ({pid}): {e}") from None
    return prof


def _check(doc, palettes, pid):
    if not isinstance(doc.get("verified"), bool):
        raise ProfileError("verified must be true or false.")
    srcs = doc.get("sources")
    if not isinstance(srcs, list) or not srcs or not all(
            isinstance(s, dict) and isinstance(s.get("title"), str) and isinstance(s.get("url"), str)
            and s["url"].startswith("https://") for s in srcs):
        raise ProfileError("sources must name each document (title and https url).")
    ports = doc.get("ports")
    if not isinstance(ports, list) or not 1 <= len(ports) <= 8:
        raise ProfileError("ports must be a list of 1 to 8.")
    pclean = []
    for p in ports:
        if not isinstance(p, dict) or not isinstance(p.get("id"), str) or not isinstance(p.get("match"), list) or not p["match"]:
            raise ProfileError("each port needs an id and a list of name patterns (match).")
        try:
            pats = [re.compile(m, re.I) for m in p["match"]]
            outs = [(re.compile(a, re.I), b) for a, b in p.get("out", [])]
        except (re.error, TypeError, ValueError) as e:
            raise ProfileError(f"port {p['id']}: a bad pattern ({e}).")
        pclean.append({"id": p["id"], "label": _text(p.get("label", p["id"]), "port label", 120), "match": pats, "out": outs})
    port_ids = [p["id"] for p in pclean]
    if len(set(port_ids)) != len(port_ids):
        raise ProfileError("two ports have the same id.")
    size = doc.get("size")
    if not isinstance(size, list) or len(size) != 2:
        raise ProfileError("size must be [width, height].")
    W, H = (_num(v, "size", 10, MAX_SIZE) for v in size)
    lights = doc.get("lights", {})
    if not isinstance(lights, dict):
        raise ProfileError("lights must be an object.")
    lights = {k: _light(k, v, palettes) for k, v in lights.items()}
    modes = {}
    for key in ("init", "exit"):                 # the documented mode switch when the output opens, and back before it closes
        lst = doc.get(key, [])
        if not isinstance(lst, list) or len(lst) > 4 or not all(
                isinstance(m, list) and 3 <= len(m) <= 64 and m[0] == 0xF0 and m[-1] == 0xF7
                and all(isinstance(b, int) and not isinstance(b, bool) and 0 <= b <= 127 for b in m[1:-1]) for m in lst):
            raise ProfileError(f"{key} must be at most 4 complete sysex messages (F0 ... F7).")
        modes[key] = [bytes(m) for m in lst]
    if modes["init"] and not modes["exit"]:
        raise ProfileError("a profile with init messages needs the exit messages that undo them.")
    controls, seen, ids = [], set(), set()
    for i, run in enumerate(doc.get("controls") or []):
        for c in _expand(run, i):
            what = f"control {c['label']!r}"
            if c["kind"] not in KINDS:
                raise ProfileError(f"{what}: kind must be one of {', '.join(KINDS)}.")
            if c["type"] not in ("note", "cc", None):
                raise ProfileError(f"{what}: type must be note, cc or null (sends nothing Lightshaders uses).")
            c["channel"] = _num(c["channel"], f"{what}: channel", 1, 16, True, null=True)
            c["number"] = _num(c["number"], f"{what}: number", 0, 127, True, null=True)
            c["port"] = c["port"] if c["port"] is not None else port_ids[0]
            if c["port"] not in port_ids:
                raise ProfileError(f"{what}: unknown port {c['port']!r}.")
            if c["light"] is not None and c["light"] not in lights:
                raise ProfileError(f"{what}: unknown light {c['light']!r}.")
            if c["light"] is not None and (c["type"] is None or c["number"] is None or c["channel"] is None):
                raise ProfileError(f"{what}: a light needs the control's type, channel and number.")
            if c["x"] + c["w"] > W + 0.01 or c["y"] + c["h"] > H + 0.01:
                raise ProfileError(f"{what}: outside the drawing ({W} x {H}).")
            _text(c["label"], f"{what}: label", 80)
            if c["type"] is not None and c["number"] is not None and c["channel"] is not None:
                key = (c["port"], c["type"], c["channel"], c["number"])
                if key in seen:
                    raise ProfileError(f"{what}: {c['type']} {c['number']} on channel {c['channel']} is there twice.")
                seen.add(key)
                c["id"] = f"{c['port']}:{c['type']}{c['channel']}-{c['number']}"
            else:
                c["id"] = f"{c['port']}:x{len(controls)}"
            if c["id"] in ids:
                raise ProfileError(f"{what}: id {c['id']} is there twice.")
            ids.add(c["id"])
            if not doc["verified"]:
                c["verified"] = False
            controls.append(c)
    if not controls or len(controls) > MAX_CONTROLS:
        raise ProfileError(f"a profile has 1 to {MAX_CONTROLS} controls.")
    labels = doc.get("labels", [])
    if not isinstance(labels, list) or not all(isinstance(t, dict) and isinstance(t.get("text"), str) for t in labels):
        raise ProfileError("labels must be [{\"text\", \"x\", \"y\"}].")
    for t in labels:
        _num(t.get("x"), "label x", 0, W)
        _num(t.get("y"), "label y", 0, H)
    return {"id": pid, "name": _text(doc.get("name"), "name", 60), "maker": _text(doc.get("maker"), "maker", 40),
            "verified": doc["verified"], "note": _bilingual(doc.get("note"), "note"),
            "factory": _bilingual(doc.get("factory"), "factory"), "sources": srcs, "ports": pclean,
            "size": [W, H], "lights": lights, "init": modes["init"], "exit": modes["exit"], "labels": labels, "controls": controls,
            "index": {(c["port"], c["type"], c["channel"], c["number"]): c for c in controls
                      if c["type"] is not None and c["number"] is not None and c["channel"] is not None}}


class Library:
    """The profiles of a folder (default: midi_profiles/ next to this file). A file that doesn't check out is left
    out and named in `errors` (tests load strictly)."""

    def __init__(self, directory=DIR, strict=False):
        self.dir = Path(directory)
        self.errors = {}
        self.palettes, self.profiles = {}, {}
        self._names = {}
        self._memo, self._rgb = {}, {}           # light()/blocked() answers; palette and light colours as RGB tuples
        self._lock = threading.Lock()
        try:
            self.palettes = _palettes(json.loads((self.dir / "palettes.json").read_text("utf-8")))
        except (OSError, ValueError) as e:
            if strict:
                raise ProfileError(f"palettes.json: {e}")
            self.errors["palettes.json"] = str(e)
        for f in sorted(self.dir.glob("*.json")):
            if f.name == "palettes.json":
                continue
            try:
                p = check(json.loads(f.read_text("utf-8")), self.palettes, f.name)
                if p["id"] in self.profiles:
                    raise ProfileError(f"{f.name}: the id {p['id']} is already used.")
                self.profiles[p["id"]] = p
            except (OSError, ValueError) as e:
                if strict:
                    raise ProfileError(str(e)) from None
                self.errors[f.name] = str(e)
        for name, pal in self.palettes.items():
            self._rgb[name] = [(i, hex_rgb(c)) for i, c in enumerate(pal)]
        for p in self.profiles.values():
            for k, s in p["lights"].items():
                if s["kind"] == "palette":
                    self._rgb[(p["id"], k)] = [(vel, hex_rgb(c)) for vel, c in s["colours"]]

    def _remember(self, key, value):
        with self._lock:
            if len(self._memo) >= MEMO:
                self._memo.clear()
            self._memo[key] = value
        return value

    def match(self, name):
        """A device's (or output's) Windows name -> (profile, port) or (None, None)."""
        if not isinstance(name, str):
            return None, None
        with self._lock:
            hit = self._names.get(name)
        if hit is not None:
            return hit
        base = split_instance(name)[0]              # (a second identical controller is the same model)
        m = _SECOND.match(base)
        key = f"MIDIIN{m[2]} ({m[3]})" if m else base     # an output "MIDIOUT2 (X)" is the input "MIDIIN2 (X)"'s partner
        hit = (None, None)
        for p in self.profiles.values():
            for port in p["ports"]:
                if any(pat.search(base) or pat.search(key) for pat in port["match"]):
                    hit = (p, port)
                    break
            if hit[0] is not None:
                break
        with self._lock:
            if len(self._names) >= 256:
                self._names.clear()
            self._names[name] = hit
        return hit

    def output_name(self, name):
        """The output a device's lights go to: the profile's own rule ("nanoKONTROL2 1 SLIDER/KNOB" -> "... CTRL"),
        else Windows' "MIDIIN2 (X)" -> "MIDIOUT2 (X)", else the same name."""
        p, port = self.match(name)
        if port is not None:
            for pat, rep in port["out"]:
                if pat.search(name):
                    return pat.sub(rep, name)
        m = _SECOND.match(name)
        if m and m[1].upper() == "IN":
            return f"MIDIOUT{m[2]} ({m[3]})"
        return name

    def init_messages(self, output):
        """The sysex an output gets when it opens (a Launchpad's Programmer mode): only for the port with the controls."""
        p, port = self.match(output)
        if p is None or not any(c["port"] == port["id"] for c in p["controls"]):
            return []
        return list(p["init"])

    def exit_messages(self, output):
        """The sysex that undoes init_messages before the output closes (a Launchpad back to Live mode)."""
        p, port = self.match(output)
        if p is None or not any(c["port"] == port["id"] for c in p["controls"]):
            return []
        return list(p["exit"])

    def blocked(self, device, status, number, value):
        """True if a plain message (status, number, value) to this device's output would make one of its profile's
        lights blink or pulse (a blink channel, or a blink value on the light's own channel): never sent."""
        key = ("blocked", device, status, number, value)
        try:
            hit = self._memo.get(key)
        except TypeError:                        # (an unhashable device name)
            return False
        if hit is None:
            hit = self._remember(key, self._blocked(device, status, number, value))
        return hit

    def _blocked(self, device, status, number, value):
        p, port = self.match(device)
        if p is None or not 0x80 <= status <= 0xBF:
            return False
        type_ = "cc" if status >> 4 == 0xB else "note"
        ch = (status & 0x0F) + 1
        for c in p["controls"]:
            if c["port"] != port["id"] or c["type"] != type_ or c["number"] != number or c["light"] is None:
                continue
            s = p["lights"][c["light"]]
            own = (s.get("channel") or c["channel"]) if s["kind"] == "rgb" else c["channel"]
            if ch in s["blink_channels"] or (ch == own and value in s["blink_values"]):
                return True
        return False

    def control(self, device, type_, channel, number):
        """(profile, control) for a message of this device, or (profile, None) / (None, None)."""
        p, port = self.match(device)
        if p is None:
            return None, None
        return p, p["index"].get((port["id"], type_, channel, number))

    def light(self, profile, control, colour):
        """(status, number, value) to show `colour` ("#rrggbb") on a control's light: value is a velocity, or the whole
        message (bytes) for rgb-sysex. None when it has no light, or (a safety net: the checks at loading already
        refuse it) when the value or channel would blink. Answers are remembered (the MIDI-out thread asks 40 times a
        second for every pad)."""
        if control is None or control.get("light") is None:
            return None
        key = (profile["id"], control["port"], control["type"], control["channel"], control["number"], colour)
        try:
            hit = self._memo.get(key, self)
        except TypeError:                        # (a colour that isn't a string)
            hit, key = self, None
        if hit is not self:
            return hit
        r = self._checked(profile, control, colour)
        return r if key is None else self._remember(key, r)

    def _checked(self, profile, control, colour):
        r = self._light_msg(profile, control, colour)
        if r is None or isinstance(r[2], bytes):
            return r
        s = profile["lights"][control["light"]]
        if (r[0] & 0x0F) + 1 in s["blink_channels"] or r[2] in s["blink_values"]:
            return None
        return r

    def _light_msg(self, profile, control, colour):
        if control is None or control.get("light") is None:
            return None
        s = profile["lights"][control["light"]]
        rgb = hex_rgb(colour) if isinstance(colour, str) and HEX_RE.fullmatch(colour) else (0, 0, 0)
        base = 0x90 if control["type"] == "note" else 0xB0
        status = base | (control["channel"] - 1)
        k = s["kind"]
        if k == "rgb":
            v = nearest(rgb, self._rgb[s["palette"]])
            return base | ((s["channel"] or control["channel"]) - 1), control["number"], v
        if k == "palette":
            # a colour that isn't dark takes the nearest of the LED's colours (blue on green/red/yellow: never off)
            v = nearest(rgb, self._rgb[(profile["id"], control["light"])]) if max(rgb) >= OFF_BELOW else s["off"]
            return status, control["number"], v
        if k == "single":
            return status, control["number"], s["on"] if max(rgb) >= OFF_BELOW else s["off"]
        r, g, b = (round(x * 127 / 255) for x in rgb)
        return status, control["number"], Sysex(s["header"] + [3, control["number"], r, g, b, 0xF7], len(s["header"]))

    def public(self, pid):
        """A profile as the site draws it (GET /api/midi/profiles/{id}), or None."""
        p = self.profiles.get(pid)
        if p is None:
            return None
        lights = {}
        for k, s in p["lights"].items():
            o = {"kind": s["kind"], "verified": s["verified"]}
            if s["kind"] == "rgb":
                o["colours"] = self.palettes[s["palette"]]
            elif s["kind"] == "palette":
                o["colours"] = [c for _, c in s["colours"]]
            elif s["kind"] == "single":
                o["colour"] = s["colour"]
            lights[k] = o
        return {**self.summary(p), "note": p["note"], "factory": p["factory"], "sources": p["sources"],
                "ports": [{"id": q["id"], "label": q["label"]} for q in p["ports"]],
                "size": p["size"], "labels": p["labels"], "lights": lights, "init": bool(p["init"]),
                "controls": [{k: v for k, v in c.items()} for c in p["controls"]]}

    @staticmethod
    def summary(p):
        return {"id": p["id"], "name": p["name"], "maker": p["maker"], "verified": p["verified"]}

    def summaries(self):
        return [self.summary(p) for p in sorted(self.profiles.values(), key=lambda p: (p["maker"], p["name"].lower()))]

    def device_info(self, name):
        """{"id", "name", "maker", "verified", "port", "port_label", "controls": bool} for GET /api/midi, or None."""
        p, port = self.match(name)
        if p is None:
            return None
        return {**self.summary(p), "port": port["id"], "port_label": port["label"],
                "controls": any(c["port"] == port["id"] for c in p["controls"]), "instance": split_instance(name)[1]}


_lib, _lib_lock = None, threading.Lock()


def library():
    """The shared library (loaded once)."""
    global _lib
    if _lib is None:
        with _lib_lock:
            if _lib is None:
                _lib = Library()
                for f, e in _lib.errors.items():
                    print(f"! MIDI profiles: {f} left out: {e}")
    return _lib
