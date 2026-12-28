"""A fixture's own file as Lightshaders profiles: GDTF (.gdtf, DIN SPEC 15800, versions 1.0 to 1.2) and QLC+ definitions
(.qxf). read(bytes) -> {"format", "manufacturer", "name", "modes": [{"name", "channels", "cells", "profile", "notes"} or
{"name", "channels", "error"}]}. Nothing is saved (docs/outputs.md "Fixture files").

A GDTF mode is translated into fixture_defs.py's definition form, with each channel's attribute and each range's kind
stated, and goes through the same rules as a QLC+ definition: what an effect may drive, and what is held.

The file comes from anywhere: only description.xml is read from the archive, by its exact name, to a limit; no entity
declarations; no path in it is used."""

import bz2
import io
import json
import re
import struct
import sys
import unicodedata
import zipfile
import zlib
import xml.etree.ElementTree as ET
from pathlib import Path

import fixture_defs as D
import fixture_view
import jobproc
import outputs
from projects import ProjectError

MAX_FILE = 64 * 1024 * 1024                      # bytes: some GDTF files hold large 3D models
MAX_XML = 16 * 1024 * 1024                       # bytes of description.xml, unpacked
MAX_TAGS = 1_000_000                             # "<" in it
MAX_MODES, MAX_CHANNELS, MAX_INSTANCES, MAX_LIGHTS = 100, 512, 4096, 16384
MAX_DEPTH = 64                                   # geometries inside each other
TIME = 30                                        # s: reading one file
MEMORY = 1 << 30                                 # bytes: what reading one may use
ENCODINGS = {"utf-8": "utf-8", "utf8": "utf-8", "us-ascii": "utf-8", "ascii": "utf-8", "iso-8859-1": "cp1252",
             "latin-1": "cp1252", "latin1": "cp1252", "windows-1252": "cp1252",
             "utf-16": "utf-8"}                  # (without UTF-16's byte order mark it isn't: some programs say so anyway)
NOT_THIS = "That isn't a fixture file: choose a GDTF file (.gdtf) or a QLC+ definition (.qxf)."
ODD = (TypeError, ValueError, KeyError, IndexError, AttributeError, OverflowError, RecursionError)
NOT_VALID = "This mode can't be read: its description isn't valid."


class FixtureFileError(ProjectError):
    """The file can't be read (a readable message)."""


# ------------------------------------------------------------------ the file ----
def read(data):
    """The file's modes as profiles (the module's own text). Raises FixtureFileError. A big file takes seconds: the
    server reads it in a process of its own (read_apart)."""
    if data[:4] == b"PK\x03\x04":
        root = _parse(_description(data))
        if D._local(root.tag) != "GDTF":
            raise FixtureFileError(NOT_THIS)
        return _gdtf(root)
    if not data[:4096].lstrip(b"\xef\xbb\xbf\xff\xfe\0 \t\r\n").startswith(b"<"):
        raise FixtureFileError(NOT_THIS)
    root = _parse(data)
    kind = D._local(root.tag)
    if kind == "GDTF":                           # (a description.xml taken out of its archive)
        return _gdtf(root)
    if kind != "FixtureDefinition":
        raise FixtureFileError(NOT_THIS)
    return _qxf(root)


def _description(data):
    """description.xml out of a GDTF archive, at most MAX_XML bytes of it whatever the archive says its size is."""
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            name = next((n for n in ("description.xml", "Description.xml") if n in z.NameToInfo), None)
            if name is None:
                raise FixtureFileError("That isn't a GDTF file: it has no description.xml.")
            # (stored and deflate are GDTF's own; some files have bzip2. zipfile bounds what one read unpacks for deflate
            # only: a bzip2 or LZMA entry of 600 bytes can ask for gigabytes)
            i = z.getinfo(name)
            if i.compress_type == zipfile.ZIP_BZIP2 and not i.flag_bits & 1:
                at = i.header_offset + 30 + sum(struct.unpack("<HH", data[i.header_offset + 26:i.header_offset + 30]))
                out = bz2.BZ2Decompressor().decompress(data[at:at + i.compress_size], MAX_XML + 1)
                if len(out) > MAX_XML:
                    raise FixtureFileError(f"The GDTF file's description.xml is too big (at most {MAX_XML >> 20} MB).")
                return out
            if i.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
                raise FixtureFileError("The GDTF file is packed with a method that isn't supported: save it as a normal zip.")
            out = bytearray()
            with z.open(name) as f:
                while True:
                    part = f.read(1 << 18)
                    if not part:
                        return bytes(out)
                    out += part
                    if len(out) > MAX_XML:
                        raise FixtureFileError(f"The GDTF file's description.xml is too big (at most {MAX_XML >> 20} MB).")
    except FixtureFileError:
        raise
    except (zipfile.BadZipFile, zlib.error, struct.error, EOFError, OSError, RuntimeError, MemoryError, *ODD) as e:
        # (broken, encrypted, or packed with a method Python doesn't have)
        raise FixtureFileError("The GDTF file can't be unpacked: it is damaged or encrypted.") from e


def _parse(data):
    """The XML's root element. No entity declarations, and only encodings whose text can be checked for them."""
    if len(data) > MAX_XML:
        raise FixtureFileError(f"The file is too big (at most {MAX_XML >> 20} MB of XML).")
    enc = "utf-16" if data[:2] in (b"\xff\xfe", b"\xfe\xff") else "utf-8"
    head = data[:400].decode("latin-1")
    m = re.match(r"\s*(?:\xef\xbb\xbf)?<\?xml[^>]*?encoding\s*=\s*[\"']([\w.:-]{1,40})[\"']", head)
    if m and enc == "utf-8":
        enc = ENCODINGS.get(m[1].lower())
        if enc is None:
            raise FixtureFileError(f"The file's text encoding ({m[1]}) isn't supported: save it as UTF-8.")
    try:
        text = data.decode(enc).lstrip("﻿ \t\r\n")
    except UnicodeError:
        raise FixtureFileError(f"The file's text can't be read: it isn't valid {enc.upper()}.") from None
    if "\0" in text:                             # (UTF-16 without its mark: the parser would find it out by itself, past
        raise FixtureFileError("The file's text can't be read: it isn't valid UTF-8.")     # the checks below)
    text = re.sub(r"\A<\?xml[^>]{0,400}\?>", "", text, count=1)
    if text.count("<") > MAX_TAGS:
        raise FixtureFileError("The file has too many elements.")
    # (QLC+ writes a plain <!DOCTYPE FixtureDefinition>. Every one in the text, also one after a comment that has one)
    plain = re.compile(r"<!DOCTYPE\s{1,20}[\w:.-]{1,60}\s{0,20}>")
    if any(not plain.match(text, m.start()) for m in re.finditer("<!DOCTYPE", text)) or \
            re.search("<!(ENTITY|ATTLIST|ELEMENT|NOTATION)", text):
        raise FixtureFileError("The file declares its own document type, which isn't read.")
    parser = ET.XMLParser(encoding="utf-8")
    try:
        parser.feed(text.encode("utf-8"))
        return parser.close()
    except (ET.ParseError, ValueError) as e:     # (UnicodeError is a ValueError)
        line, col = getattr(e, "position", (0, 0))
        raise FixtureFileError(f"The file's XML is broken at line {line}, column {col + 1}.") from None


def read_apart(data):
    """read() in a process of its own, below normal priority: a file's parsing and garbage collection would hold up the
    live frames, and a hostile one can't take the server or the PC's memory with it. -> the answer as JSON (bytes)."""
    if len(data) > MAX_FILE:
        raise FixtureFileError(f"The file is too big (at most {MAX_FILE >> 20} MB).")
    code, out = jobproc.run([sys.executable, "-s", str(Path(__file__).resolve())], data, TIME, MEMORY)
    if code == jobproc.TOO_LONG:
        raise FixtureFileError(f"The file takes too long to read (over {TIME} s).")
    if code == 0:
        return out
    raise FixtureFileError(out.decode("utf-8", "replace")[:400] if code == REFUSED and out else
                           "The file can't be read: its contents aren't valid.")


REFUSED = 3                                      # the process' exit code for a FixtureFileError (its text on stdout)


def _main():
    try:
        out, code = json.dumps(read(sys.stdin.buffer.read()), ensure_ascii=False, allow_nan=False).encode("utf-8"), 0
    except ProjectError as e:
        out, code = str(e).encode("utf-8", "replace"), REFUSED
    sys.stdout.buffer.write(out)
    sys.stdout.buffer.flush()
    return code


# ------------------------------------------------------------------ a mode's answer ----
_ROUTINE = re.compile(r".* -> \w+ \(fine\): the low byte|.* -> \w+, held at \d+ \((its default|centre|0)\)|"
                      r".* = \d+ \(fixed: (its default|0)\)|.* -> shutter: open \d+ while lit, \d+ \(closed\) when dark")


# the notes' code names -> the names the page uses
_READ = {a: a.replace("_", " ").replace("color", "colour") for a in outputs.ATTRS} | {
    "gobo": "gobo wheel", "gobo2": "gobo wheel 2", "color_wheel2": "colour wheel 2", "pan_tilt_speed": "pan/tilt speed",
    "effect_speed": "effect speed"}


def _readable(note):
    note = "".join(c for c in note if unicodedata.category(c) not in ("Cc", "Cf"))   # (the file's text is in it)
    note = re.sub(r"\bfine:(\w+)", r"\1 fine", note)
    note = re.sub(r"( -> |low byte of |[(;] )(\w+)", lambda m: m[1] + _READ.get(m[2], m[2]), note)
    return re.sub(r"\b(\w+) or (\w+)(?: or (\w+))? is taken by another",
                  lambda m: " or ".join(_READ.get(x, x) for x in m.groups() if x) + " is taken by another", note).replace(
        " -> ", " → ")


def _sorted_notes(notes):
    """What drives the light first, then what was held, dropped or assumed, then the channels with nothing to say."""
    return [_readable(n) for n in sorted(notes, key=lambda n: 0 if n.startswith("levels the effects drive")
                                         else 2 if _ROUTINE.fullmatch(n) else 1)]


def _answer(fmt, defn):
    maker, model = D.clean_name(defn["manufacturer"], ""), D.clean_name(defn["model"], "")
    title = " ".join(x for x in (maker, model) if x) or "Fixture"
    modes, names = [], list(defn["modes"])
    for name in names[:MAX_MODES]:
        mode = defn["modes"][name]
        shown = D.clean_name(name, "Mode")
        out = {"name": shown, "channels": len(mode["channels"])}
        try:
            if mode.get("error"):
                raise ProjectError(mode["error"])
            if not mode["channels"]:
                raise ProjectError("It has no channels.")
            if len(mode["channels"]) > MAX_CHANNELS:
                raise ProjectError(f"It has {len(mode['channels'])} channels; a universe has {MAX_CHANNELS}.")
            prof, notes, why = D.profile_of(defn, name)
            if prof is None:
                raise ProjectError(why[:1].upper() + why[1:] + ".")
            label = f" ({shown})"
            prof = {"name": D.clean_name(title[:max(8, D.MAX_NAME - len(label))].rstrip() + label), **prof}
            ph = fixture_view.fit(fixture_view.clean_physical(mode.get("physical"), lenient=True), prof["channels"])
            if ph:
                prof["physical"] = ph
            have = {c.get("attr") for c in prof["channels"] if isinstance(c, dict)}
            for a, (lo, hi) in (("pan", fixture_view.PAN), ("tilt", fixture_view.TILT)):
                if a in have and a not in (ph or {}):
                    notes.append(f"{a.capitalize()}: the file gives no range; the 3D view uses {hi - lo:g}° (change that "
                                 "under “In the 3D view”)")
            clean = outputs.clean_profiles([prof])[0]
            outputs.check_safe(clean["channels"], "This mode")
            clean.pop("id", None)
            out.update(cells=clean["cells"], profile=clean,
                       notes=[str(n)[:300] for n in _sorted_notes(mode.get("notes", []) + notes)][:MAX_CHANNELS])
        except ProjectError as e:
            out["error"] = str(e)[:300]
        except ODD:
            out["error"] = NOT_VALID
        modes.append(out)
    if not modes:
        raise FixtureFileError("The file has no DMX modes.")
    return {"format": fmt, "manufacturer": maker, "name": model, "modes": modes,
            **({"left_out": len(names) - MAX_MODES} if len(names) > MAX_MODES else {})}


def _qxf(root):
    defn = D.definition(root)
    for name, m in defn["modes"].items():
        m["physical"] = D.physical_of(defn, name)
        if "zoom" in m["physical"] and D.zoom_runs(defn, name) == 0:
            m["notes"] = ["Zoom: the file doesn't say which way it goes; the 3D view draws it narrow at 0 (change that "
                          "under “In the 3D view”)"]
    return _answer("qxf", defn)


# ------------------------------------------------------------------ GDTF: values ----
def _num(v, default=0.0):
    try:
        x = float(str(v).strip())
        return x if -1e9 < x < 1e9 else default
    except ValueError:
        return default


def _whole(v, default=None):
    m = re.fullmatch(r"\s*(-?\d{1,9})\s*", str(v))
    return int(m[1]) if m else default


def dmx_value(s, n, default=None):
    """A GDTF DMXValue for a channel of n bytes: "128/1" (of 1 byte; in more bytes its value is repeated: 255/1 is the
    highest value of any width), "255/1s" (shifted: the lower bytes are 0), "255" (read as one byte)."""
    m = re.fullmatch(r"\s*(\d{1,20})\s*(?:/\s*([1-9])\s*(s?))?\s*", str(s or ""))
    if not m:
        return default
    v, b = int(m[1]), int(m[2] or 1)
    v = min(v, 256 ** b - 1)
    if b >= n:
        return v >> 8 * (b - n)
    if m[3]:
        return v << 8 * (n - b)
    return round(v * (256 ** n - 1) / (256 ** b - 1)) if n % b else sum(v << 8 * b * k for k in range(n // b))


IDENTITY = (1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0)


def matrix(s):
    """A GDTF Matrix "{a,b,c,d}{..}{..}{0,0,0,1}" -> 12 numbers (3 rows of 4, the place in the fourth column, m)."""
    rows = re.findall(r"\{([^{}]*)\}", str(s or "")[:2000])
    try:
        m = [[float(x) for x in r.split(",")] for r in rows[:3]]
    except ValueError:
        return list(IDENTITY)
    if len(m) != 3 or any(len(r) != 4 for r in m) or not all(-1e4 < x < 1e4 for r in m for x in r):
        return list(IDENTITY)
    return [x for r in m for x in r]


def _mul(a, b):
    return [sum(a[4 * r + k] * b[4 * k + c] for k in range(3)) + (a[4 * r + 3] if c == 3 else 0.0)
            for r in range(3) for c in range(4)]


def colour(s):
    """A GDTF ColorCIE "x,y,Y" -> #rrggbb at full brightness (a slot's hue; Y, its transmission, isn't used), or None."""
    try:
        x, y = (float(v) for v in str(s or "").split(",")[:2])
    except ValueError:
        return None
    if not (0 <= x <= 1 and 0.0001 < y <= 1 and x + y <= 1.001):
        return None
    X, Z = x / y, max(0.0, 1 - x - y) / y
    rgb = [3.2406 * X - 1.5372 - 0.4986 * Z, -0.9689 * X + 1.8758 + 0.0415 * Z, 0.0557 * X - 0.2040 + 1.0570 * Z]
    top = max(rgb)
    if top <= 0:
        return None
    rgb = [max(0.0, v / top) for v in rgb]
    rgb = [12.92 * v if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055 for v in rgb]
    return "#" + "".join(f"{round(255 * min(1.0, v)):02x}" for v in rgb)


# ------------------------------------------------------------------ GDTF: attributes ----
_LEVELS = {"Dimmer": "IntensityMasterDimmer", "ColorAdd_R": "IntensityRed", "ColorAdd_G": "IntensityGreen",
           "ColorAdd_B": "IntensityBlue", "ColorAdd_W": "IntensityWhite", "ColorAdd_WW": "IntensityWhite",
           "ColorAdd_CW": "IntensityWhite", "ColorAdd_RY": "IntensityAmber", "ColorAdd_UV": "IntensityUV",
           "ColorSub_C": "IntensityCyan", "ColorSub_M": "IntensityMagenta", "ColorSub_Y": "IntensityYellow",
           "ColorRGB_Red": "IntensityRed", "ColorRGB_Green": "IntensityGreen", "ColorRGB_Blue": "IntensityBlue"}
_RUNNING = ("effect", "effect_speed")
# an attribute (its numbers as "#") -> the attributes a channel of it can be; the first pattern that matches
_ATTRS = [(re.compile(p), a) for p, a in (
    (r"Pan(Rotate)?", ("pan",)), (r"Tilt(Rotate)?", ("tilt",)),
    (r"Position(MSpeed|Effect.*)|(Pan|Tilt|XYZ).*Speed", ("pan_tilt_speed",)),
    (r"Shutter#.*|Strobe.*", ("shutter",)),
    (r"Color#(Wheel.*)?", D.COLOUR_WHEELS), (r"ColorMacro#", ("macro",)),
    (r"Gobo#Pos(Rotate|Shake)?", ("gobo_rotation",)), (r"Gobo#((Select|Wheel).*)?", ("gobo", "gobo2")),
    (r"Prism#Pos(Rotate)?", ("prism_rotation",)), (r"Prism#(SelectSpin|Macro)?", ("prism",)),
    (r"Zoom", ("zoom",)), (r"Focus#", ("focus",)), (r"Iris", ("iris",)), (r"Frost#.*", ("frost",)),
    (r"(Fog|Haze)#", ("fog",)),
    (r"Effects.*(Rate|Fade|Adjust.*|Pos|PosRotate|Speed)", ("effect_speed", "effect")),
    (r"Effects.*|Animation.*|Iris.+|Zoom.+|Blade.*|Shaper.*|Media.*|Video.*", _RUNNING),
    (r"Control#|Function|Lamp.*|.*(Reset|Calibration).*|Fans?|Fan#.*|.*Mode|.*MSpeed|Reserved.*|DisplayIntensity|"
     r"DMXInput|Pixel.*|Black[oO]ut.*|Dummy.*", ("control",)))]
# readable names where splitting the attribute's own doesn't make one
_NAMES = {"ColorAdd_R": "Red", "ColorAdd_G": "Green", "ColorAdd_B": "Blue", "ColorAdd_W": "White",
          "ColorAdd_C": "Cyan LED", "ColorAdd_M": "Magenta LED", "ColorAdd_Y": "Yellow LED", "ColorAdd_RY": "Amber",
          "ColorAdd_GY": "Lime", "ColorAdd_GC": "Blue green", "ColorAdd_BC": "Light blue", "ColorAdd_BM": "Purple",
          "ColorAdd_RM": "Pink", "ColorAdd_WW": "Warm white", "ColorAdd_CW": "Cool white", "ColorAdd_UV": "UV",
          "ColorSub_C": "Cyan", "ColorSub_M": "Magenta", "ColorSub_Y": "Yellow", "ColorRGB_Red": "Red",
          "ColorRGB_Green": "Green", "ColorRGB_Blue": "Blue", "CTO": "CTO", "CTB": "CTB", "CTC": "Colour temperature",
          "NoFeature": "No function", "PositionMSpeed": "Pan/tilt speed"}


def _plain_attr(a):
    """"Gobo2PosRotate", "Gobo(2)PosRotate" and "Gobo(n)PosRotate" -> "Gobo#PosRotate"."""
    p = re.sub(r"\((n|m|\d+)\)|\d+", "#", a or "")
    return p + "#" if p in ("Shutter", "Color", "Gobo", "Focus", "Frost", "Prism", "Fog", "Haze", "Control") else p


def _attrs_of(a):
    """The attributes a channel with GDTF attribute a can be, () when none fits."""
    p = _plain_attr(a)
    return next((t for rx, t in _ATTRS if rx.fullmatch(p)), ())


def _title(a):
    """A channel's name from its attribute: "Gobo1PosRotate" -> "Gobo 1 pos rotate"."""
    if a in _NAMES:
        return _NAMES[a]
    s = re.sub(r"[_\s]+", " ", str(a or "")[:80]).strip()
    s = re.sub(r"(?<=[a-z])(?=[A-Z\d])|(?<=\d)(?=[A-Z][a-z])", " ", s)
    words = [w if w.isupper() and len(w) > 1 or any(c.isdigit() for c in w) else w.lower() for w in s.split()]
    s = " ".join("colour" if w == "color" else w for w in words)
    return s[:1].upper() + s[1:]


_RE_OFF = re.compile(r"(?i)\s*(off|open|none|no \w+|empty|out|disabled?)\s*")
_RE_OPEN = re.compile(r"(?i)\bopen\b|\bno strobe|\bstrobe off")
_RE_CLOSED = re.compile(r"(?i)\bclos|black\s*-?out")
_RE_RUNS = re.compile(r"(?i)strob\w*\s+\d|puls|random|fast|slow|hz")


# a range that puts the lamp out or moves the head for seconds, and a channel for nothing else
_LAMP_RESET = re.compile(r"Lamp.*|.*(Reset|Calibration).*")
_RE_IDLE = re.compile(r"(?i)\b(disabled?|safe|reserved|unused|idle|no action|not used|empty)\b")
# a channel that controls the fixture and not its light, and a range named so on any channel: never a value to hold as
# "off" ("Lamp off" puts the lamp out, "Pan/tilt reset" moves the head)
_COMMAND = re.compile(r"Lamp.*|.*(Reset|Calibration).*|Control#.*|Function|Fans?|Fan#.*|DisplayIntensity|DMXInput")
_RE_COMMAND = re.compile(r"(?i)\blamps?\b.*\b(on|off|strike|douse)\b|\bstrike\b|\breset|calibrat|\bshut\s*down")


def _kind(attr, name, p0, p1, slot, whole):
    """A range's kind (fixture_defs.KINDS), or None to let its text say. slot: a wheel's slot (0: none); whole: it is a
    function's whole range, not one of its sets."""
    p = _plain_attr(attr)
    if name and _RE_COMMAND.search(name):
        return "other"
    if p == "NoFeature":
        return "none"
    if _COMMAND.fullmatch(p):
        return "none" if name and D._K_NONE.search(name) else "other"
    if p == "Dimmer":
        return "dimmer" if p1 >= p0 else "other"
    says_open = name and _RE_OPEN.search(name) and not _RE_CLOSED.search(name)
    says_shut = name and _RE_CLOSED.search(name) and not _RE_OPEN.search(name)
    if p == "Shutter#":
        if says_open or says_shut:
            return "open" if says_open else "closed"
        if p0 == p1:
            return "open" if p0 >= 0.5 else "closed"
        return "dimmer" if whole and p1 > p0 else "other"
    if p.startswith(("Shutter", "Strobe")):
        if (says_open or says_shut) and not _RE_RUNS.search(name):
            return "open" if says_open else "closed"
        return "strobe"
    if p in ("Color#", "ColorMacro#", "Gobo#", "Gobo#SelectShake", "Gobo#SelectSpin") or p.endswith("WheelIndex"):
        if slot:
            return "slot"
        return None if name else "other" if whole else "none"
    if re.search(r"(Spin|Rotate|Random|Audio|Shake)$", p):
        return "off" if name and re.search(r"(?i)\bstop|\boff\b|no rotation", name) else "rotate"
    if p == "Prism#":
        return "off" if name and _RE_OFF.fullmatch(name) else "slot" if name or whole else "none"
    return None


# ------------------------------------------------------------------ GDTF: the file's parts ----
def _or_empty(el):
    return el if el is not None else ET.Element("none")


def _wheels(ft):
    return {w.get("Name") or "": [(D.clean_name(s.get("Name"), ""), colour(s.get("Color"))) for s in D._kids(w, "Slot")]
            for w in D._kids(_or_empty(D._kid(ft, "Wheels")), "Wheel")}


def _is_geometry(el):
    return D._local(el.tag) not in ("Break", "Pin", "PinPatch", "SubDevice", "none") and el.get("Name") is not None


class _Tree:
    """A mode's geometries: at, {name: (element, its parent's name)}, and refs, {template: the references to it}."""

    def __init__(self, tops, root):
        self.tops, self.at, self.refs, self.count, self._nodes, self._inside = tops, {}, {}, 0, None, {}
        if root is not None:
            self._walk(root, None, 0)

    def _walk(self, el, parent, depth):
        name = el.get("Name") or ""
        self.count += 1
        if depth > MAX_DEPTH or self.count > MAX_INSTANCES:
            raise ProjectError("Its geometries are nested too deeply, or there are too many of them.")
        self.at.setdefault(name, (el, parent))
        if D._local(el.tag) == "GeometryReference":
            self.refs.setdefault(el.get("Geometry") or "", []).append(el)
        for k in el:
            if _is_geometry(k):
                self._walk(k, name, depth + 1)

    def inside(self, top):
        """A template's geometries (and other parts), itself first."""
        if top not in self._inside:
            out, todo = [], [(self.tops.get(top), 0)]
            while todo:
                el, depth = todo.pop()
                if depth > MAX_DEPTH:
                    raise ProjectError("Its geometries are nested too deeply, or there are too many of them.")
                if el is not None:
                    out.append(el)
                    todo += [(k, depth + 1) for k in reversed(el)]
            self._inside[top] = out
        return self._inside[top]

    def templates(self):
        """{geometry name: (template, the references it is used through)} for every geometry of a referenced one."""
        out = {}
        for top, refs in self.refs.items():
            for x in self.inside(top):
                if x.get("Name"):
                    out.setdefault(x.get("Name"), (top, refs))
        return out

    def nodes(self):
        """{geometry name: (its element, the names of what holds it, the names of what it holds)}, also inside
        templates, whose top is held by every reference to it."""
        if self._nodes is None:
            self._nodes = {n: (el, [p] if p is not None else [], []) for n, (el, p) in self.at.items()}
            for top, refs in self.refs.items():
                parents = {c.get("Name"): p.get("Name") for p in self.inside(top) for c in p if _is_geometry(c)}
                for x in self.inside(top):
                    n = x.get("Name")
                    if n and _is_geometry(x):
                        up = [r.get("Name") or "" for r in refs] if n == top else [parents.get(n) or ""]
                        self._nodes.setdefault(n, (x, up, []))
            for n, (_, up, _) in self._nodes.items():
                for p in up:
                    if p in self._nodes:
                        self._nodes[p][2].append(n)
        return self._nodes

    def _reach(self, names, way):
        nodes, out, todo = self.nodes(), set(), list(names)
        while todo:
            n = todo.pop()
            if n in nodes and n not in out:
                out.add(n)
                todo += nodes[n][way]
        return out

    def up(self, names):
        """These geometries and all that hold them."""
        return self._reach(names, 1)

    def down(self, names):
        """These geometries and all they hold."""
        return self._reach(names, 2)

    def sources(self):
        """A function: geometry name -> what light it is for: "laser", "light", "both" (it holds a laser and another
        light) or "" (no light source in or around it, or the file doesn't have it). A light source is a laser by its
        type, by its name, or by the name of a part that holds it (not the whole fixture's: "Laser Wash 7")."""
        nodes = self.nodes()
        tag = {n: D._local(el.tag) for n, (el, _, _) in nodes.items()}
        real = {n for n, t in tag.items() if t == "Laser"}
        mixed = self.up(real)                    # (a part named so around a real laser says nothing of its other lights)
        named = {n for n in nodes if _LASER_NAME.search(n) and n not in mixed and not (n in self.at and self.at[n][1] is None)}
        lasers = self.down(real | named)
        beams = {n for n, t in tag.items() if t == "Beam"}
        ups = self.up(real | named | beams & lasers), self.up(beams - lasers)
        lights = self.down(beams - lasers)

        def of(name):
            holds = name in ups[0], name in ups[1]
            if any(holds):
                return "both" if all(holds) else "laser" if holds[0] else "light"
            return "laser" if name in lasers else "light" if name in lights else ""
        return of

    def placed(self):
        """Every light source once per place: [(its name, which reference to its template or None, the names of the
        geometries that hold it, itself included)]."""
        nodes, out = self.nodes(), []

        def path(n):                             # (up to the mode's root, or the template's top)
            got = []
            while n in nodes and n not in got:
                got.append(n)
                n = nodes[n][1][0] if nodes[n][1] and (n in self.at or n not in self.refs) else None
            return got
        for n, (el, _, _) in nodes.items():
            if D._local(el.tag) in ("Beam", "Laser"):
                up = path(n)
                refs = [None] if n in self.at else [r.get("Name") or "" for r in self.refs.get(up[-1], ())]
                if len(out) + len(refs) > MAX_LIGHTS:
                    raise ProjectError(f"It has more than {MAX_LIGHTS} light sources.")
                out += [(n, r, up if r is None else up + path(r)) for r in refs]
        return out

    def chain(self, name):
        """The geometries from the mode's root to name: [(name, element), ...]."""
        out = []
        while name in self.at and len(out) <= MAX_DEPTH:
            el, parent = self.at[name]
            out.append((name, el))
            name = parent
        return out[::-1]


def _dmx_address(s, default=1):
    """A GDTF DMXAddress: a number, or "universe.channel"."""
    m = re.fullmatch(r"\s*(\d{1,6})(?:\.(\d{1,6}))?\s*", str(s or ""))
    if not m:
        return default
    return int(m[1]) if m[2] is None else (int(m[1]) - 1) * 512 + int(m[2])


def _places(ch, tree, templates):
    """Where a channel is in the DMX footprint: [(break, its offset, which copy or None), ...], and the address of each
    of its bytes. ([], []) for a virtual channel."""
    offs = [_whole(x) for x in str(ch.get("Offset") or "")[:200].split(",")]
    if not any(offs):                            # (files before GDTF 1.0 named the bytes)
        offs = [_whole(ch.get(k)) for k in ("Coarse", "Fine", "Ultra", "Uber")]
    offs = [x for x in offs if x is not None and 1 <= x <= 1 << 16][:8]
    if not offs:
        return [], []
    brk, geo = ch.get("DMXBreak"), ch.get("Geometry") or ""
    if geo in tree.at or geo not in templates:
        return [(_whole(brk, 1), 0, None)], offs
    top, refs = templates[geo]
    out = []
    for i, r in enumerate(refs):
        breaks = [(_whole(b.get("DMXBreak"), 1), _dmx_address(b.get("DMXOffset"))) for b in D._kids(r, "Break")]
        if (brk or "").strip().lower() == "overwrite":
            b, off = breaks[-1] if breaks else (1, 1)
        else:
            b = _whole(brk, 1)
            off = next((o for n, o in breaks if n == b), 1)
        out.append((b, off - 1, (top, i)))
    return out, offs


def _functions(ch):
    """A channel's functions: [(attribute, element), ...]."""
    return [(f.get("Attribute") or lc.get("Attribute") or "", f) for lc in D._kids(ch, "LogicalChannel")
            for f in D._kids(lc, "ChannelFunction")]


def _first_default(ch, fns, n):
    """The channel's default value: of its initial function, else (older files) of the channel; None if not given."""
    want = (ch.get("InitialFunction") or "").split(".")[-1].strip()
    first = next((f for _, f in fns if want and f.get("Name") == want), fns[0][1] if fns else None)
    for el in (first, ch):
        v = dmx_value(el.get("Default"), n) if el is not None else None
        if v is not None:
            return v
    return None


def _applies(f, defaults):
    """Does a function apply while the channel it depends on is at its default? defaults: {channel: (value, bytes)}."""
    link = (f.get("ModeMaster") or "").strip().split(".")[0]
    if link not in defaults:
        return True
    v, n = defaults[link]
    return dmx_value(f.get("ModeFrom"), n, 0) <= v <= dmx_value(f.get("ModeTo"), n, 0)


def _cap(lo, hi, shift, text, kind, col=None):
    """The values lo to hi (of the channel's width) as a range of its high byte. "128/1" is 0x8080 in 16 bits: the byte
    128 is shared, and what is before it ends at 127. A range whose start is sent (from * 256: an open, closed, off or
    dimmer range) then starts at 129, or is None when no byte is left; every other one starts at 128, so a strobe range
    has all bytes that can reach it, and a named point ("Home") keeps its place."""
    a, b = lo >> shift, max(lo >> shift, ((hi + 1) >> shift) - 1)
    if a << shift < lo:                          # (it starts inside the byte)
        if kind in ("open", "closed", "dimmer", "none"):
            a += 1
        elif a < b and (kind == "off" or kind is None and (_RE_CLOSED.search(text) or _RE_OFF.fullmatch(text))):
            a += 1
    return {"min": a, "max": b, "preset": None, "text": text, "colours": [col] if col else [],
            **({"kind": kind} if kind else {})} if a <= b else None


def _spans(fns, n):
    """[(from, to, attribute, element)] of the functions in DMX order: each ends where the next one starts."""
    top = 256 ** n - 1
    at = {}
    for a, f in fns:                             # (two over the same values: the first that does something)
        v = dmx_value(f.get("DMXFrom"), n, 0)
        if v not in at or (at[v][0] in ("", "NoFeature") and a not in ("", "NoFeature")):
            at[v] = (a, f)
    starts = sorted(at)
    return [(lo, (starts[i + 1] - 1 if i + 1 < len(starts) else top), *at[lo]) for i, lo in enumerate(starts)]


DOWN = " 100% to 0%"                             # ends the text of a dimmer that runs downwards


def _caps(fns, n, wheels, exact=False):
    """The channel's functions and their sets as capabilities of its high byte (exact: of its whole width)."""
    shift, out = 0 if exact else 8 * (n - 1), []
    for lo, hi, attr, f in _spans(fns, n):
        p0, p1 = _num(f.get("PhysicalFrom"), 0.0), _num(f.get("PhysicalTo"), 1.0)
        fname = D.clean_name(f.get("Name"), "")
        if not fname or re.fullmatch(re.escape(attr) + r"(\s*\d+)?", fname):
            fname = _title(attr)
        slots = wheels.get(f.get("Wheel") or "", [])
        at = {}
        for s in D._kids(f, "ChannelSet"):
            v = dmx_value(s.get("DMXFrom"), n, lo)
            if lo <= v <= hi and (v not in at or s.get("Name")):
                at[v] = s
        starts = sorted(at)
        if attr == "Dimmer" or not any(s.get("Name") or _whole(s.get("WheelSlotIndex"), 0) for s in at.values()):
            k = _kind(attr, "", p0, p1, 0, True)
            out.append(_cap(lo, hi, shift, fname + DOWN if attr == "Dimmer" and k == "other" else fname, k))
            continue
        if starts[0] > lo:
            out.append(_cap(lo, starts[0] - 1, shift, fname, _kind(attr, "", p0, p1, 0, False)))
        for j, a in enumerate(starts):
            b, s = starts[j + 1] - 1 if j + 1 < len(starts) else hi, at[a]
            slot = _whole(s.get("WheelSlotIndex"), 0)
            sname, col = slots[slot - 1] if 0 < slot <= len(slots) else ("", None)
            name = D.clean_name(s.get("Name"), "")
            if slot and col is None and re.match(r"(?i)\s*(open|white|no colou?r)\b", name or sname):
                col = "#ffffff"                  # (the open slot of a wheel, often saved without a colour)
            per = (p1 - p0) / max(1, hi - lo)
            s0 = _num(s.get("PhysicalFrom"), p0 + per * (a - lo))
            s1 = _num(s.get("PhysicalTo"), p0 + per * (b - lo))
            k = _kind(attr, name, s0, s1, slot, False)
            out.append(_cap(a, b, shift, name or sname or ("" if k == "none" else fname), k, col if k == "slot" else None))
    return [c for c in out if c]


def _open_default(default, caps, exact):
    """The value a shutter channel is held at where none of its ranges is open: the exact start of an open range too
    narrow for a whole high byte ("255/1" in 16 bits is 0xFFFF only)."""
    if any(c.get("kind") == "open" for c in caps):
        return default
    return next((c["min"] for c in exact if c.get("kind") == "open"), default)


def _steady(default, fns, n, exact):
    """The default, or where a lamp, reset or calibration range is the default (or the 0 that stands in for one that is
    missing): the start of the first range that isn't one and doesn't run anything, else of one that does nothing by its
    name, else of any that isn't lamp, reset or calibration. Unchanged when there is none."""
    v = default or 0
    attr_at = [(lo, _plain_attr(a)) for lo, _, a, _ in _spans(fns, n)]

    def of(c):
        return next((a for lo, a in reversed(attr_at) if lo <= c["min"]), "")

    def harms(c):
        return bool(_RE_COMMAND.search(c["text"]) or _LAMP_RESET.fullmatch(of(c)))

    def command(c):
        a = of(c)
        return bool(_RE_COMMAND.search(c["text"]) or _COMMAND.fullmatch(a) and not D._K_NONE.search(c["text"]))
    at = next((c for c in exact if c["min"] <= v <= c["max"]), None)
    if at is None or not command(at):
        return default
    ok = [c for c in exact if not command(c) and c.get("kind") not in ("strobe", "rotate", "other")]
    if not ok and harms(at):
        rest = [c for c in exact if not harms(c) and c.get("kind") not in ("strobe", "rotate")]
        ok = [c for c in rest if _RE_IDLE.search(c["text"])] or rest
    return min(ok, key=lambda c: c["min"])["min"] if ok else default


_LASER_NAME = re.compile(r"(?i)laser|(?<![a-z])lazer")     # (a geometry's name: also "Beam_Laser"; not "Blazer")
_NOT_ALONE = re.compile(r"(?i)\b(leds?|all|master|and|och)\b|[&+/]")     # ("Master LED + laser": not the laser's alone)
_LIGHT_ATTR = re.compile(r"Dimmer|Color|HSB|CIE|Shutter|Strobe")         # attributes that make or colour the light
_LASER_ATTR = re.compile(r"Dimmer|Color|HSB|CIE|Shutter|Strobe|Effects|Gobo|Laser|Video")      # and those that can start a laser


def _lasers(table, tree):
    """({places in table of the channels that can open a laser}, is there another light beside it?)."""
    of, laser, others = tree.sources(), set(), False
    for i, (ch, places, _, fns) in enumerate(table):
        a = _family(fns)[0]
        if not places or not _LASER_ATTR.match(a):
            continue
        kind = of(ch.get("Geometry") or "")
        if kind != "laser":                      # (its functions' names say it where the geometry doesn't: all of them
            names = [f.get("Name") for x, f in fns if x not in ("", "NoFeature") and f.get("Name")]    # beside a light)
            hits = [bool(D._LASER.search(n)) and not _NOT_ALONE.search(n) for n in names]
            if any(hits) and (all(hits) or not kind):
                kind = "laser"
        if kind == "laser":
            laser.add(i)
        elif _LIGHT_ATTR.match(a) or kind == "light" and a.startswith("Effects"):
            others = True
    return laser, others


def _bits(n):
    return bin(n).count("1")


class _Lights:
    """Which light sources a geometry's channels work on, as the bits of a number."""

    def __init__(self, tree, geos):
        self.tree, self.nodes = tree, tree.nodes()
        placed = tree.placed()
        self.at, self.of, self.copies = {}, {}, {}       # geometry -> bits; source -> bits; (geometry, reference) -> bits
        for k, (name, ref, up) in enumerate(placed):
            self._add(1 << k, name, ref, up)
        self.count, self.real = len(placed), (1 << len(placed)) - 1
        # dimmers and shutters on parts with no light source in or around them: each stands for a light of its own, but
        # a single one is the whole fixture's
        self.whole = set()
        bare = [g for g in dict.fromkeys(geos) if g in self.nodes and not self.get(g)]
        if placed and len(geos) == 1:
            self.whole = set(bare)
        else:
            for g in bare:
                if not any(g in tree.up([x]) for x in bare if x != g):
                    self._add(1 << self.count, g, None, tree.up([g]))
                    self.count += 1

    def _add(self, bit, name, ref, up):
        self.of[name] = self.of.get(name, 0) | bit
        for g in up:
            self.at[g] = self.at.get(g, 0) | bit
            if ref is not None:
                self.copies[g, ref] = self.copies.get((g, ref), 0) | bit

    def get(self, geo, copy=None):
        """The sources it holds, else the one it is inside; every one for a geometry the file doesn't have. copy: only
        those of that copy of a template."""
        if geo not in self.nodes or geo in self.whole:
            return (1 << self.count) - 1
        if copy:
            ref = self.tree.refs[copy[0]][copy[1]].get("Name") or ""
            if (geo, ref) in self.copies:
                return self.copies[geo, ref]
        if geo in self.at:
            return self.at[geo]
        out = 0
        for g in self.tree.up([geo]):
            out |= self.of.get(g, 0)
        return out


def _in_a_row(heads):
    """Do these [[address, ...], ...] follow each other, as many in each? (cells, as fixture_defs has them)"""
    heads = sorted(sorted(x) for x in heads)
    flat = [a for x in heads for a in x]
    return len({len(x) for x in heads}) == 1 and flat == list(range(flat[0], flat[0] + len(flat)))


def _colours_driven(rows, table, at):
    """({kind: bits}, the rows driven) of the colour levels an effect drives when only these rows are left: every one when
    they are cells, else the first channel of each kind. rows: {place in table: (kind, geometry)}."""
    heads = {}
    for i, (kind, geo) in rows.items():
        for _, off, copy in table[i][1]:
            heads.setdefault(copy or geo, []).append((off + table[i][2][0], kind, i, copy, off))
    each = [sorted(x, key=lambda r: r[0]) for x in heads.values()]
    kinds = [[r[1] for r in x] for x in each]
    cells = len(each) > 1 and all(k == kinds[0] and len(set(k)) == len(k) for k in kinds) and \
        _in_a_row([[off + o for _, _, i, _, off in x for o in table[i][2]] for x in each])
    out, seen, used = {}, set(), set()
    for _, kind, i, copy, _ in sorted((x for h in each for x in h), key=lambda r: r[0]):
        if cells or kind not in seen:
            seen.add(kind)
            used.add(i)
            out[kind] = out.get(kind, 0) | at.get(rows[i][1], copy)
    return out, used


def _held(table, tree, skip):
    """The channels no effect drives, and how they are held: {place in table: "dark" | "full" | "shut" | "open", and
    "first" for a driven one in a template whose other copies are held}.
    A fixture can have several light sources (a strobe tube beside an LED plate, a spot with an RGB ring), each with its
    own dimmer, shutter and colours, and an effect drives one dimmer, one shutter and, unless they are cells, one set of
    colours. The geometry says which channel works on which source. With a dimmer driven the colours stay at full and
    the dimmer fades, so only the lights under it follow the effect, and every other one has to be dark; with none driven
    red, green and blue fade by themselves, and every light without them has to be dark. This picks what lets the most
    lights follow: first those of a colour wheel or of cyan, magenta and yellow (the main light of a head with a ring)."""
    dims, shutters, colours, wheels = {}, {}, {}, []
    for i, (ch, places, offs, fns) in enumerate(table):
        if places and i not in skip:
            (a, attrs), geo = _family(fns), ch.get("Geometry") or ""
            if a == "Dimmer":
                dims[i] = geo
            elif "shutter" in attrs:
                if any(D._kind_of(c, "shutter") in ("closed", "open", "dimmer") for c in _caps(fns, len(offs), {})):
                    shutters[i] = geo            # (not a strobe's rate: a setting, held at its default)
            elif a in _LEVELS:
                colours[i] = (a, geo)
            elif set(attrs) & set(D.COLOUR_WHEELS) or a.startswith("ColorMacro"):
                wheels.append((places[0][1] + offs[0], a, geo))
    if not dims and not shutters and not any(a.startswith("ColorSub_") for a, _ in colours.values()):
        return {}
    if len(dims) + len(shutters) > 2 * MAX_CHANNELS or len(colours) > 8 * MAX_CHANNELS:
        raise ProjectError(f"It has more than {2 * MAX_CHANNELS} dimmers and shutters, or {8 * MAX_CHANNELS} colours.")
    at = _Lights(tree, list(dims.values()) or list(shutters.values()))
    if not at.count:                             # (a file that doesn't describe its parts: one light)
        return {}
    works = {i: at.get(g) for i, g in {**dims, **shutters}.items()}
    first = {i: at.get(g, table[i][1][0][2]) for i, g in shutters.items()}
    if len(shutters) == 1 and not any(works[i] for i in shutters):
        i = next(iter(shutters))                 # (a single one on a part beside the light: the whole fixture's)
        works[i] = first[i] = (1 << at.count) - 1
    # a colour on a part beside its light (a filter): the first dimmer's light that has no colour
    some, lost = 0, {}
    for geo in dict.fromkeys([g for _, g in colours.values()] + [g for _, _, g in wheels]):
        some |= at.get(geo)
        if not at.get(geo):
            lost[geo] = 0
    for geo in lost:
        lost[geo] = next((works[i] & ~some for i in dims if works[i] & ~some), some or (1 << at.count) - 1)

    known = {}

    def lights(geo):
        if geo not in known:
            known[geo] = lost.get(geo) or at.get(geo)
        return known[geo]
    for geo, bits in lost.items():
        at.at[geo] = bits
    additive = {i for i, (a, _) in colours.items() if not a.startswith("ColorSub_")}
    wheel = lights(min(wheels)[2]) if wheels else 0      # (one wheel is driven: the first)
    main = 0                                     # the lights of a colour wheel or cyan, magenta and yellow
    for geo in {g for i, (_, g) in colours.items() if i not in additive} | {g for _, a, g in wheels if a.startswith("Color") and "Macro" not in a}:
        main |= lights(geo)
    every, dimmed = 0, 0
    for i, bits in works.items():
        dimmed |= bits if i in dims else 0
        every |= bits
    for geo in [g for _, g in colours.values()] + [g for _, _, g in wheels]:
        every |= lights(geo)
    out = {}
    if not colours and dims:                     # (dimmers side by side, one for each light, are cells: each is driven)
        heads = {}
        for i, geo in dims.items():
            for _, off, copy in table[i][1]:
                heads.setdefault(copy or geo, []).append([off + o for o in table[i][2]])
        if all(len(x) == 1 for x in heads.values()) and _in_a_row([x[0] for x in heads.values()]):
            return _shutters(shutters, works, first, every & ~dimmed, dimmed)
    best = None
    down = {i for i in dims if any(c["text"].endswith(DOWN) for c in _caps(table[i][3], len(table[i][2]), {}))}
    choices = [i for i in dims if i not in down or len(down) == len(dims)] + ([None] if additive else [])   # (no effect drives those)
    tried = set()
    for d in choices:
        if d is not None and (dims[d], len(table[d][1])) in tried:
            continue                             # (a second dimmer on the same part changes nothing)
        if d is not None:
            tried.add((dims[d], len(table[d][1])))
        under = every if d is None else at.get(dims[d], table[d][1][0][2])
        rows = {i: v for i, v in colours.items() if lights(v[1]) & under and (d is not None or i in additive)}
        got, used = _colours_driven(rows, table, at)
        add, sub = 0, 0
        for kind, bits in got.items():
            if kind.startswith("ColorSub_"):
                sub |= bits
            else:
                add |= bits
        held = {i for i in additive if i not in rows or not lights(colours[i][1]) & (add | sub)}
        # an additive light whose colours aren't driven is dark by itself: they are held at 0
        by_colour = 0
        for i in additive:
            if i in held or i in rows:
                by_colour |= lights(colours[i][1])
        by_colour &= ~add
        coloured = add if d is None else under & (add | sub | wheel)
        must = every & ~by_colour & ~(add if d is None else under)
        want = under & ~coloured & ~by_colour if coloured else 0
        off = by_colour
        copies = works[d] & ~at.get(dims[d], table[d][1][0][2]) & ~off if d is not None else 0
        off |= copies                            # (a template's other copies: they don't follow the first)
        order = sorted((j for j in dims if j != d), key=lambda j: _bits(works[j] & coloured))
        for j in order:                          # (first the dimmers that put out nothing that follows)
            if works[j] & (must | want) & ~off and (not works[j] & coloured or works[j] & must & ~off):
                held.add(j)
                off |= works[j]
        follow = (add if d is None else under) & ~off
        shut, driven = 0, 0                      # what the shutters can still keep dark: those held shut, and the driven one
        for j in shutters:
            shut |= works[j] if not works[j] & follow else 0
        own = _own_shutter(shutters, works, first, must & ~off, follow)
        if own is not None:
            driven = first[own] & must & ~off & ~shut
            shut |= works[own]                   # (a template's other copies of it are held shut)
        lit = follow & coloured
        plain, partly = _bits(follow & ~coloured), 0         # partly: lit by some of its colours only (white, but no red)
        for i in rows:
            if i in additive and i not in used:
                partly |= lights(rows[i][1]) & lit
        # (black is dark, it lights at all, nothing only switches on and off beside what fades)
        score = (-_bits(must & ~off & ~shut), bool(follow), -_bits(driven), _bits(lit & main), _bits(lit & ~partly), -_bits(partly), len(got), 0 if coloured else _bits(follow & at.real), -plain if coloured else plain, d is not None)
        if best is None or score > best[0]:
            best = score, d, held, used, sub, lit, copies, must & ~off, follow
    if best is None:
        got, used = _colours_driven(colours, table, at)      # (only cyan, magenta and yellow, shutters or neither)
        for bits in got.values():
            main &= ~bits
        out = {i: "first" if i in used else "dark" for i, (_, g) in colours.items() if lights(g) & main}
        out.update(_shutters(shutters, works, first, every, every))
        return out
    _, d, held, used, sub, lit, copies, left, follow = best
    for i in dims:
        if i != d:
            out[i] = "dark" if i in held else "full"
    if copies:
        out[d] = "first"
    out.update((i, "dark") for i in held if i in colours)
    for i, (_, geo) in colours.items():          # (cyan, magenta and yellow at full: as dark as they get)
        if i in used and i not in additive and lights(geo) & ~sub:
            out[i] = "first"
        elif i not in used and i not in additive and (lights(geo) & left or not lights(geo) & lit):
            out[i] = "dark"
    out.update(_shutters(shutters, works, first, left, follow))
    return out


def _own_shutter(shutters, works, first, left, follow):
    """The shutter to drive: the one of a light that follows the effect that also keeps the most others dark, or None."""
    return max((i for i in shutters if works[i] & follow), default=None,
               key=lambda i: (_bits(first[i] & left), _bits(first[i] & follow)))


def _shutters(shutters, works, first, left, follow):
    """The same for the shutters. first: what each reaches in the first copy of a template; left: lights that nothing else
    keeps dark; follow: those that follow the effect (a light that can't, with a shutter of its own, is held dark)."""
    driven = _own_shutter(shutters, works, first, left, follow)
    own = driven is not None
    reach = first[driven] if own else 0
    rest = left & ~works[driven] if own else left        # (its other copies are held shut below)
    out = {i: "shut" if works[i] & rest or works[i] & left and not works[i] & follow else "open"      # (it can't fade)
           for i in shutters if i != driven}
    if own and works[driven] & left & ~reach:
        out[driven] = "first"
    return out


def _family(fns, logical=""):
    """(the GDTF attribute that says what the channel is, the attributes it can be). logical: its LogicalChannel's."""
    named = [a for a, f in fns if a and a != "NoFeature"
             and not (a == "Dimmer" and _num(f.get("PhysicalFrom"), 0.0) == _num(f.get("PhysicalTo"), 1.0) == 0.0)]
    if not named:
        return (fns[0][0] if fns else ""), ()
    a = named[0]
    if logical and _COMMAND.fullmatch(_plain_attr(a)) and not _COMMAND.fullmatch(_plain_attr(logical)):
        a = next((x for x in named if not _COMMAND.fullmatch(_plain_attr(x)) and _attrs_of(x)), a)   # ("Lamp off" first)
    if logical and a != logical and a.startswith(logical) and _attrs_of(logical):
        a = logical                              # (Prism1 whose first function is Prism1PosRotate: it chooses the prism)
    if a != "Dimmer" and "Dimmer" in named and _attrs_of(a) == ("shutter",):
        a = "Dimmer"                             # (a strobe and dimmer channel: its ranges say which)
    return a, _attrs_of(a)


def _bytes(ch, fns, offs, wheels):
    """A DMX channel as (its GDTF attribute, definition channels: one per byte)."""
    n = len(offs)
    attr, attrs = _family(fns, next((lc.get("Attribute") or "" for lc in D._kids(ch, "LogicalChannel")), ""))
    name = D.clean_name(_title(attr), "Channel")
    default, caps = _first_default(ch, fns, n), _caps(fns, n, wheels)
    level = _LEVELS.get(attr)
    if attrs == ("macro",):                      # (a colour macro is a colour wheel where its sets have colours)
        attrs = D.COLOUR_WHEELS if any(c["colours"] for c in caps) else _RUNNING
    exact = _caps(fns, n, wheels, exact=True) if n > 1 else caps
    if default is not None or attrs not in (("pan",), ("tilt",)):    # (without a default those are held in the centre)
        default = _steady(default, fns, n, exact)
    if attrs == ("shutter",):
        default = _open_default(default, caps, exact)
    if attr.startswith("ColorAdd_") and not level:
        default = 0                              # (an emitter no effect drives stays dark)
    texts = " ".join([attr] + [str(f.get("Name") or "")[:80] for _, f in fns]).replace("_", " ")
    hazard = bool(D._HAZARD.search(texts) or D._MACHINE.search(texts) or D.FOG.search(texts) and attrs != ("fog",))
    part = [(default >> 8 * (n - 1 - i)) & 255 if default is not None else None for i in range(n)]
    base = {"ftype": "", "group": None, "byte": 0, "colour": None}
    out = [{**base, "name": name, "preset": level, "default": part[0], "caps": caps, "attrs": attrs,
            **({"group": attrs[0]} if attrs in (("pan",), ("tilt",)) else {}),   # (without a default: held in the centre)
            **({"output": True} if hazard else {})}]
    for i in range(1, n):
        c = {**base, "name": f"{name} fine" if i == 1 else f"{name} byte {i + 1}", "preset": None, "default": part[i] or 0,
             "caps": [], "attrs": ()}
        if i == 1 and not hazard and level:
            c.update(preset=level + "Fine", fine_of="dimmer" if attr == "Dimmer" else None)
        elif i == 1 and not hazard and attrs and attrs != ("fog",):
            c["fine_of"] = attrs[0]
        out.append(c)
    return attr, out


# ------------------------------------------------------------------ GDTF: a mode ----
def _gdtf(root):
    ft = D._kid(root, "FixtureType")
    if ft is None:
        raise FixtureFileError("The GDTF file has no fixture type.")
    wheels = _wheels(ft)
    tops = {g.get("Name"): g for g in _or_empty(D._kid(ft, "Geometries")) if _is_geometry(g)}
    modes, chans = {}, {}
    for m in D._kids(_or_empty(D._kid(ft, "DMXModes")), "DMXMode"):
        base = name = D.clean_name(m.get("Name"), "Mode")
        k = 2
        while name in modes:
            name, k = f"{base[:50]} {k}", k + 1
        if len(modes) < MAX_MODES:
            try:
                modes[name] = _mode(m, name, tops, wheels, chans)
                continue
            except ProjectError as e:
                why = str(e)
            except ODD:
                why = NOT_VALID
        else:
            why = "left out"                     # (counted, not read)
        modes[name] = {"channels": [], "heads": [], "error": why}
        if len(modes) >= 4 * MAX_MODES:
            break
    maker = " ".join((ft.get("Manufacturer") or "").split())
    model = " ".join((ft.get("LongName") or ft.get("Name") or ft.get("ShortName") or "").split())
    if maker and model.lower().startswith(maker.lower() + " "):
        model = model[len(maker) + 1:]
    return _answer("gdtf", {"manufacturer": maker, "model": model, "type": "", "channels": chans, "modes": modes})


def _hold(parts, attr, geo, why):
    """Hold a channel no effect drives (_held). Returns what it is ("red"), or None where it is only at full or open.
    Dark is 0, but the top for a dimmer that runs downwards and for a colour that takes light away. A laser's shutter,
    wheel or effect keeps its ranges, and its closed or off range is chosen (fixture_defs)."""
    first = parts[0]
    down = any(c["text"].endswith(DOWN) for c in first["caps"])
    at_top = attr.startswith("ColorSub_") or down != (why == "full")
    what = "dimmer" if attr == "Dimmer" else first["name"].lower()
    name = f"Laser {what}" if why == "laser" else what.capitalize()
    if why not in ("full", "open"):
        name = D.clean_name(f"{name} ({geo})", "Dimmer")
    if why in ("shut", "open"):
        v = D._shut_value(first)[0] if why == "shut" else D.open_value(first)
        new = [{"attrs": (), "caps": [], "default": v if k == 0 or v == 255 else 0} for k in range(len(parts))]   # (65535 is 255, 255)
    elif attr in _LEVELS:
        off = {"min": 255, "max": 255, "preset": None, "text": "Off", "colours": [], "kind": "closed"}
        new = [{"attrs": (), "caps": [off] if at_top and why == "laser" else [], "default": 255 if at_top else 0} for _ in parts]
    else:
        new = [{} for _ in parts]
    for k, p in enumerate(parts):
        p.update(new[k], name=name if k == 0 else D.clean_name(f"{name} fine", "Dimmer fine"), preset=None)
        p.pop("fine_of", None)
    return what if why in ("laser", "dark", "shut") else None


def _dark_notes(dark):
    """One note for each light held dark. dark: {(its geometry, "laser", "copies" or ""): [what is held, ...]}."""
    out = []
    for (geo, how), what in dark.items():
        what = list(dict.fromkeys(what))
        which = " and ".join([", ".join(what[:-1])] * (len(what) > 1) + what[-1:])
        if how == "laser":
            out.append(f"{geo}: a laser beside other lights. No effect drives it, so it is held shut ({which})")
        else:
            out.append(f"{geo}{' (its copies after the first)' if how else ''}: held dark, because an effect fades only one "
                       f"light. To light it, set its {which} in the profile")
    return out


def _mode(m, mode_name, tops, wheels, chans):
    """A DMXMode as a definition's mode; its channels go into chans, one per address."""
    tree = _Tree(tops, tops.get(m.get("Geometry") or ""))
    templates = tree.templates()
    table, defaults = [], {}                     # table: (channel, its places, the address of each byte, its functions)
    for ch in D._kids(_or_empty(D._kid(m, "DMXChannels")), "DMXChannel"):
        places, offs = _places(ch, tree, templates)
        fns, n = _functions(ch), max(1, len(offs))
        lc = D._kid(ch, "LogicalChannel")
        attr = (lc.get("Attribute") if lc is not None else "") or ""
        for key in (ch.get("Name"), f"{ch.get('Geometry') or ''}_{attr}"):
            if key:
                defaults.setdefault(key, (_first_default(ch, fns, n) or 0, n))
        table.append((ch, places, offs, fns))
    breaks = {b for _, places, _, _ in table for b, _, _ in places}
    if len(breaks) > 1:
        raise ProjectError(f"It is patched at {len(breaks)} separate addresses (DMX breaks), which Lightshaders doesn't "
                           "support: choose a mode with one address.")
    notes, at, info, count = [], {}, [], 0       # at: address -> the key in chans
    laser, others = _lasers(table, tree)
    held = _held(table, tree, laser if others else ())
    if others:                                   # (a laser that is the only light is the fixture's light)
        held.update(dict.fromkeys(laser, "laser"))
    dark = {}
    colours, dimmers = {}, {}                    # which part of the fixture -> its channels' places in the mode
    for row, (ch, places, offs, fns) in enumerate(table):
        if not places:
            continue
        fns = [x for x in fns if _applies(x[1], defaults)] or fns
        attr, parts = _bytes(ch, fns, offs, wheels)
        if row in laser and not others:
            for p in parts:
                p["ftype"] = "laser"             # (then "Laser on" is its shutter, and no hazard)
        rest, geo = parts, ch.get("Geometry") or "second light"      # rest: for a template's copies after the first
        if held.get(row) == "first":
            rest = [dict(p) for p in parts]
            dark.setdefault((geo, "copies"), []).append(_hold(rest, attr, geo, "dark" if attr == "Dimmer" or attr in _LEVELS else "shut"))
        elif row in held:
            why = _hold(parts, attr, geo, held[row])
            if why:
                dark.setdefault((geo, "laser" if held[row] == "laser" else ""), []).append(why)
        info.append((attr, ch, fns, len(offs)))
        if any(c["text"].endswith(DOWN) for c in parts[0]["caps"]):
            notes.append(f"{parts[0]['name']}: it dims downwards (100% at its lowest value), which Lightshaders doesn't "
                         "drive yet: it is held at its default")
        count += len(offs) * len(places)
        if count > 8 * MAX_CHANNELS:
            raise ProjectError(f"It has more than {8 * MAX_CHANNELS} channels; a universe has {MAX_CHANNELS}.")
        for _, off, copy in places:
            for o, part in zip(offs, rest if copy and copy[1] else parts):
                a = off + o
                if a < 1:
                    raise ProjectError("A part of it is placed before the fixture's first DMX address (a DMXOffset below 1): "
                                       "the file isn't valid.")
                if a in at:
                    notes.append(f"channel {a}: “{chans[at[a]]['name']}” and “{part['name']}” share it; the first is used")
                    continue
                at[a] = f"{mode_name}\0{a}"
                chans[at[a]] = part
                if part["preset"]:
                    (dimmers if attr == "Dimmer" else colours).setdefault(copy or ch.get("Geometry") or "", []).append(a - 1)
    notes += _dark_notes(dark)
    width = max(at, default=0)
    if width > MAX_CHANNELS:
        raise ProjectError(f"It has {width} channels; a universe has {MAX_CHANNELS}.")
    for a in range(1, width + 1):
        if a not in at:
            at[a] = f"{mode_name}\0{a}"
            chans[at[a]] = {"name": "Unused", "ftype": "", "preset": None, "default": 0, "group": None, "byte": 0,
                            "colour": None, "caps": [], "attrs": ()}
    if len(info) > 3 and all(re.fullmatch(r"Dimmer\d+", a) for a, *_ in info):
        notes.append(f"the file only numbers its {len(info)} channels and doesn't say what they do, so nothing follows the "
                     "effects: use the manufacturer's own file, or set the channels up by hand")
    heads = sorted(sorted(x) for x in (colours or dimmers).values())
    return {"channels": [at[a] for a in range(1, width + 1)], "heads": heads if len(heads) > 1 else [], "notes": notes,
            "physical": _physical(info, tree)}


# ------------------------------------------------------------------ GDTF: where it points ----
_SOFT = ("wash", "fresnel", "pc", "glow")


def _degrees(info, attr):
    """[a, b]: the attribute's physical value at DMX 0 and at the highest, from the function that sets it, or None."""
    for _, _, fns, n in info:
        for lo, hi, a, f in _spans(fns, n):
            if a != attr or f.get("PhysicalFrom") is None or f.get("PhysicalTo") is None:
                continue
            p0, p1 = _num(f.get("PhysicalFrom")), _num(f.get("PhysicalTo"))
            if hi > lo and p0 != p1 and {p0, p1} != {0.0, 1.0}:     # (0 to 1: nothing was filled in)
                k = (p1 - p0) / (hi - lo)
                return [p0 - k * lo, p0 + k * (256 ** n - 1 - lo)]
    return None


def _physical(info, tree):
    out = {}
    for a, key in (("Pan", "pan"), ("Tilt", "tilt")):
        d = _degrees(info, a)
        if d and max(map(abs, d)) <= 3600:
            out[key] = d
    beams = [(n, el) for n, (el, _) in tree.at.items() if D._local(el.tag) == "Beam"]
    # (in a template: at the place of the first reference to it)
    beams += [(refs[0].get("Name") or "", el) for top, refs in tree.refs.items() for el in tree.inside(top)
              if D._local(el.tag) == "Beam"]
    name, el = next(((n, el) for n, el in beams if (el.get("BeamType") or "Wash").lower() != "none"), ("", None))
    lo, hi = fixture_view.ANGLE
    if el is not None:
        angle, lens = _num(el.get("BeamAngle"), 25.0), _num(el.get("BeamRadius"), 0.05)
        kind = (el.get("BeamType") or "Wash").lower()
        # (a wash is drawn to where its light ends, the field angle; the beam angle is where it is half as bright)
        field = _num(el.get("FieldAngle"), 0.0)
        wide = min(3.0, field / angle) if kind in _SOFT and 0 < angle < field else 1.0
        if lo <= angle <= hi:
            out["beam"] = min(hi, angle * wide)
        if 0.001 <= lens <= 1:
            out["lens"] = lens
        out["soft"] = kind in _SOFT
    zoom = _degrees(info, "Zoom")
    if zoom:
        out["zoom"] = [min(hi, max(lo, z)) for z in zoom]     # (as given: the field angle belongs to one place of it)
    head = _head(info, tree, name)
    if head:
        out["head"] = head
    return out


def _head(info, tree, beam):
    """The places of the pan axis, the tilt axis and the lens, each relative to the one before, or None."""
    axis = {}
    for a, ch, _, _ in info:
        if a in ("Pan", "Tilt"):
            axis.setdefault(ch.get("Geometry") or "", a.lower())
    if not axis or len(set(axis.values())) != len(axis):
        return None
    chain = tree.chain(beam or next((g for g, a in axis.items() if a == "tilt"), next(iter(axis))))
    order = [axis[n] for n, _ in chain if n in axis]
    if len(order) != len(axis) or order == ["tilt", "pan"]:
        return None
    out, m = {}, list(IDENTITY)
    for n, el in chain:
        m = _mul(m, matrix(el.get("Position")))
        if n in axis:
            out[axis[n]], m = m, list(IDENTITY)
    if beam:
        out["beam"] = m
    return out


if __name__ == "__main__":
    sys.exit(_main())
