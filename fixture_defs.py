"""Fixture definitions as Lightshaders channel profiles: QLC+'s .qxf files, and the rules that decide what each channel
of a fixture becomes (docs/outputs.md "DMX fixtures").

A definition is {"manufacturer", "model", "type", "channels": {name: {"name", "ftype", "preset", "default", "group",
"byte", "colour", "caps": [{"min", "max", "preset", "text", "colours"}]}}, "modes": {name: {"channels": [names],
"heads": [[channel numbers]]}}}: QLC+'s own form (its channel and capability presets included). profile_of turns one mode
into {"channels", "cells"}: which channels an effect drives and which are held, their ranges, home values and names, and
the safety rules (a strobe, valve, lamp or reset range is never driven; a fixture that can't go dark says so).
A format that says what a channel and a range are (GDTF) states it, in place of the texts being read: a channel's "attrs"
(the attributes it can be, in order; () for none) and "fine_of" (the low byte of that attribute), and a capability's
"kind" (one of KINDS, or absent).

Used by tools/qxw_import.py (a whole QLC+ workspace) and fixture_files.py (one .qxf or GDTF file, which is translated
into this form)."""

import json
import re
import unicodedata
import xml.etree.ElementTree as ET
from pathlib import Path

import outputs as _outputs
from outputs import MAX_RANGES
from projects import MAX_NAME
COLOURS = ("red", "green", "blue", "white", "amber", "uv", "cyan", "magenta", "yellow")     # outputs.COLOURS
# outputs' attributes: the ones the effects drive, and the ones that hold a value
DRIVEN = ("dimmer", "shutter", "color_wheel")
HELD = ("pan", "tilt", "pan_tilt_speed", "color_wheel2", "gobo", "gobo2", "gobo_rotation", "zoom", "focus", "iris",
        "prism", "prism_rotation", "frost", "effect", "effect_speed", "fog", "control")
KINDS = ("dimmer", "open", "closed", "strobe", "slot", "rotate", "off", "none", "other")
WHEELS = ("color_wheel", "color_wheel2", "gobo", "gobo2", "prism")
COLOUR_WHEELS = ("color_wheel", "color_wheel2")
# a fog or haze output: a channel or Generic fixture named so ("Rökmaskin" is Swedish for a fog machine, "dimma" for
# fog); capability texts count only on a fog machine or hazer (a colour macro "Lavender haze" isn't fog)
FOG = re.compile(r"(?i)\bfog|\bsmoke(?!y)|\bsmoking|\bhaze|\bhazer|\br[öo]k(maskin)?\b|\bdimma\b|\bnebel|\bco2\b")
FOG_TYPES = ("smoke", "hazer")


class QxwError(Exception):
    """A workspace or definition can't be read (a readable message)."""


# ------------------------------------------------------------------ XML helpers ----
def _local(tag):
    return tag.rsplit("}", 1)[-1] if isinstance(tag, str) else ""


def _kids(el, name):
    return [c for c in el if _local(c.tag) == name]


def _kid(el, name):
    return next(iter(_kids(el, name)), None)


def _text(el, name, default=""):
    k = _kid(el, name) if el is not None else None
    return (k.text or "").strip() if k is not None and k.text is not None else default


def _int(v, default=None):
    try:
        return int(str(v).strip())
    except (TypeError, ValueError):
        return default


def clean_name(s, default="Fixture"):
    """projects.clean_name's rules: no control characters, single spaces, at most MAX_NAME."""
    s = "".join(c for c in str(s or "") if unicodedata.category(c) not in ("Cc", "Cf"))
    s = " ".join(s.split())[:MAX_NAME].rstrip()
    return s or default


def slug(s, most=40):
    a = unicodedata.normalize("NFKD", str(s).lower()).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", a).strip("-")[:most].strip("-")


# ------------------------------------------------------------------ fixture definitions ----
_HEAD_RE = re.compile(rb"<Manufacturer>(.*?)</Manufacturer>.*?<Model>(.*?)</Model>", re.S)
_HEX = re.compile(r"^#[0-9a-fA-F]{6}$")


def _unxml(b):
    s = b.decode("utf-8", "replace").strip()
    return s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", '"').replace("&apos;", "'").replace("&amp;", "&")


def index_definitions(dirs):
    """{(manufacturer, model) lowercased: path} of every .qxf in the folders (the first folder wins)."""
    idx = {}
    for d in dirs:
        d = Path(d)
        if not d.is_dir():
            continue
        for p in sorted(d.rglob("*.qxf")):
            try:
                with open(p, "rb") as fh:
                    head = fh.read(4096)
            except OSError:
                continue
            m = _HEAD_RE.search(head)
            if m:
                idx.setdefault((_unxml(m[1]).lower(), _unxml(m[2]).lower()), p)
    return idx


def _cap_colours(k):
    """A capability's colour resources: QLC+ 4.12+ writes Res1 (and Res2 for a split colour); older definitions
    Color and Color2, or Res. -> [#rrggbb, ...] (only the ones that are colours, not pictures)."""
    out = []
    for a in ("Res1", "Color", "Res"):
        v = (k.get(a) or "").strip()
        if _HEX.match(v):
            out.append(v.lower())
            break
    for a in ("Res2", "Color2"):
        v = (k.get(a) or "").strip()
        if _HEX.match(v):
            out.append(v.lower())
            break
    return out


def read_definition(path):
    """A .qxf -> {"manufacturer", "model", "type", "channels": {name: {...}}, "modes": {name: {"channels": [names],
    "heads": [[numbers]]}}}"""
    try:
        root = ET.parse(str(path)).getroot()
    except (ET.ParseError, OSError) as e:
        raise QxwError(f"Can't read the fixture definition {Path(path).name}: {e}") from None
    return definition(root)


def definition(root):
    """read_definition's answer from a parsed .qxf."""
    chs, ftype = {}, _text(root, "Type").lower()
    for c in _kids(root, "Channel"):
        grp = _kid(c, "Group")
        cname = (c.get("Name") or "").strip()      # (a mode names its channels by their text, trimmed)
        chs[cname] = {
            "name": cname, "ftype": ftype, "preset": c.get("Preset"), "default": _int(c.get("Default")),
            "group": (grp.text or "").strip() if grp is not None else None,
            "byte": _int(grp.get("Byte"), 0) if grp is not None else 0,
            "colour": _text(c, "Colour") or None,
            "caps": [{"min": _int(k.get("Min"), 0), "max": _int(k.get("Max"), 255), "preset": k.get("Preset"),
                      "text": (k.text or "").strip(), "colours": _cap_colours(k)} for k in _kids(c, "Capability")]}
    modes = {}
    for m in _kids(root, "Mode"):
        order = sorted(((_int(c.get("Number"), 0), (c.text or "").strip()) for c in _kids(m, "Channel")))
        modes[m.get("Name") or ""] = {"channels": [n for _, n in order],
                                      "heads": [[_int(x.text, 0) for x in _kids(h, "Channel")] for h in _kids(m, "Head")]}
    phys = {None: _physical(_kid(root, "Physical"))}
    phys.update({m.get("Name") or "": _physical(_kid(m, "Physical")) for m in _kids(root, "Mode")
                 if _kid(m, "Physical") is not None})
    return {"manufacturer": _text(root, "Manufacturer"), "model": _text(root, "Model"), "type": _text(root, "Type"),
            "channels": chs, "modes": modes, "physical": phys}


def _physical(el):
    """QLC+'s Physical element: {"pan", "tilt": the whole range, "min", "max": the lens' angles}, degrees; 0 = unknown."""
    def deg(name, attr):
        k = _kid(el, name) if el is not None else None
        try:
            v = float(k.get(attr)) if k is not None else 0.0
        except (TypeError, ValueError):
            v = 0.0
        return v if 0 < v < 3600 else 0.0
    return {"pan": deg("Focus", "PanMax"), "tilt": deg("Focus", "TiltMax"),
            "min": deg("Lens", "DegreesMin"), "max": deg("Lens", "DegreesMax")}


def is_machine(defn):
    """A fog, haze, CO2, flame or similar machine: its type or its model's name says so."""
    return defn["type"].lower() in FOG_TYPES or any(rx.search(defn.get("model") or "") for rx in (FOG, _HAZARD, _MACHINE))


_WIDENS = re.compile(r"(?i)\b(small|narrow|min\w*|spot|beam)\b.*(->|→|>|\bto\b|-|–).*\b(big|wide|large|max\w*|flood|wash)\b")
_NARROWS = re.compile(r"(?i)\b(big|wide|large|max\w*|flood|wash)\b.*(->|→|>|\bto\b|-|–).*\b(small|narrow|min\w*|spot|beam)\b")


def zoom_runs(defn, mode_name):
    """1 when the mode's zoom channel goes from narrow to wide, -1 from wide to narrow, 0 when the file doesn't say, None
    without one."""
    chs = [defn["channels"].get(n) or {} for n in defn["modes"].get(mode_name, {}).get("channels", ())]
    ch = next((c for c in chs if c.get("preset") in ("BeamZoomSmallBig", "BeamZoomBigSmall")), None) or \
        next((c for c in chs if re.match(r"(?i)\W*(beam )?zoom\b(?!.*(time|speed|fine))", c.get("name") or "")
              and c.get("byte") != 1), None)
    if ch is None:
        return None
    texts = [c["text"] or "" for c in ch.get("caps", ())] + [ch["name"]]
    for t in texts:                              # (the text wins over the preset, which is often a guess)
        up, down = _WIDENS.search(t[:120]), _NARROWS.search(t[:120])     # (slow on very long texts)
        if bool(up) != bool(down):
            return 1 if up else -1
    return {"BeamZoomSmallBig": 1, "BeamZoomBigSmall": -1}.get(ch.get("preset"), 0)


def physical_of(defn, mode_name):
    """A .qxf mode's physical data in the form of a profile (fixture_view.py): only what the definition knows."""
    ph = defn.get("physical", {})
    ph = ph.get(mode_name) or ph.get(None) or {}
    out = {}
    for a in ("pan", "tilt"):
        if ph.get(a):
            out[a] = [-ph[a] / 2, ph[a] / 2]
    lo, hi = sorted(v or ph.get("max") or ph.get("min") or 0 for v in (ph.get("min", 0), ph.get("max", 0)))
    lo, hi = min(lo, 170.0), min(hi, 170.0)
    if hi >= 0.1:
        lo = max(lo, 0.1)
        out["beam"] = hi if hi == lo else (lo + hi) / 2
        if hi > lo:
            out["zoom"] = [hi, lo] if zoom_runs(defn, mode_name) == -1 else [lo, hi]
    return out


# ------------------------------------------------------------------ levels (the colour and intensity channels) ----
_PRESET_LEVEL = {"IntensityMasterDimmer": "dimmer", "IntensityDimmer": "dimmer", "IntensityRed": "red",
                 "IntensityGreen": "green", "IntensityBlue": "blue", "IntensityWhite": "white",
                 "IntensityAmber": "amber", "IntensityUV": "uv", "IntensityCyan": "cyan",
                 "IntensityMagenta": "magenta", "IntensityYellow": "yellow"}
_COLOUR_LEVEL = {"red": "red", "green": "green", "blue": "blue", "white": "white", "amber": "amber", "uv": "uv",
                 "cyan": "cyan", "magenta": "magenta", "yellow": "yellow"}
_NOT_PLAIN = re.compile(r"(?i)strob|stobe|clos|\bopen|blackout|macro|program|auto|sound|music|random|reset|lamp|pulse")
_AVOID_AT_0 = re.compile(r"(?i)\b(auto|program|sound|music|random|demo|reset|calibrat|strike)|\blamps?\b.{0,20}\b(on|off|douse)\b")
_BENIGN = re.compile(r"(?i)no function|manual|\bdmx\b|static|\boff\b|none|no effect|\bopen\b|\bstop\b|no rotation")
_CLOSED = re.compile(r"(?i)\bclos|blackout")
# an output that isn't light, or a laser beside other light sources: held closed or off, never driven or opened
_HAZARD = re.compile(r"(?i)\bvalves?\b|\bco2\b|\bflames?\b|\bsparks?\b|\bpumps?\b|\bpyro|\bignit|\bgas\b|\bconfetti|"
                     r"\bpower out")
# a machine that is no light, by its model's name (a .gdtf file gives no type; a .qxf file may say "Effect" or "Other")
_MACHINE = re.compile(r"(?i)\bco2|\bcryo|\bsparkular|\bcold ?spark|\bflame ?(jet|projector|machine|thrower)|"
                      r"\b(bubble|snow|foam|confetti) ?(machine|cannon|blower)")
_HAZARD_CAP = re.compile(r"(?i)\bvalve|\bco2\b|\bflames? (on|open)|\bsparks? on|\bpump|\bigniter")
_LASER = re.compile(r"(?i)\blaser|\blazer")
_LASER_CAP = re.compile(r"(?i)\blasers?\b.{0,20}\bon\b")


def _is_fog(ch):
    """A fog or haze output: its name says so, or (on a fog machine or hazer) one of its capabilities does."""
    return bool(FOG.search(ch["name"]) or (ch.get("ftype") in FOG_TYPES
                                           and any(FOG.search(c["text"]) for c in ch["caps"])))


def _is_laser(ch):
    return bool(_LASER.search(ch["name"]) or any(_LASER_CAP.search(c["text"]) for c in ch["caps"]))


def _hazard(ch):
    """A valve, CO2, flame, spark or pump output, a switched power outlet, or (on a fixture that isn't a laser) a
    laser: its name or a capability says so. "output": a fog machine's, set by profile_of."""
    return bool(ch.get("output") or _HAZARD.search(ch["name"]) or any(_HAZARD_CAP.search(c["text"]) for c in ch["caps"])
                or (ch.get("ftype") != "laser" and _is_laser(ch)))


def _shut_value(ch):
    """(value, why) that keeps such an output shut: its default or 0 when that is in a closed, off or no-function
    range, else the first closed, off or no-function range, else 0."""
    caps = sorted(ch["caps"], key=lambda c: c["min"])
    shut = [c for k in ("closed", "off", "none") for c in caps if _kind_of(c, "shutter") == k
            and not re.search(r"(?i)shut\s*down|reset", c["text"])]
    for v in (ch["default"], 0):
        at = next((c for c in shut if v is not None and c["min"] <= v <= c["max"]), None)
        if at:
            return v, f"“{at['text'][:40]}”"
    return (max(0, shut[0]["min"]), f"“{shut[0]['text'][:40]}”") if shut else (0, "0")


def open_value(ch):
    """The value that holds a shutter open: its default when that is in an open or no-function range, else the start of
    the first such range, else its default."""
    caps = [c for k in ("open", "none") for c in ch["caps"] if _kind_of(c, "shutter") == k]
    v = ch["default"]
    if v is None or not any(c["min"] <= v <= c["max"] for c in caps):
        v = caps[0]["min"] if caps else v or 0
    return v


def _plain(caps):
    """A dimmer's capabilities that are nothing but the dimmer (no strobe, shutter or macro range)."""
    if any(c.get("kind") for c in caps):
        return all(c.get("kind") == "dimmer" for c in caps)
    return len(caps) <= 1 or not any(_NOT_PLAIN.search(c["text"] or "") or c["preset"] for c in caps)


def _level(ch):
    """("dimmer" | a colour | "fine:<one of them>", None) if the channel is a plain level; else (None, why or None)."""
    if _is_fog(ch):
        return None, "fog/haze output"
    if _hazard(ch):
        return None, "a laser, valve or similar output"
    p = ch["preset"] or ""
    fine = p.endswith("Fine") or ch["byte"] == 1
    base = p[:-4] if p.endswith("Fine") else p
    if base in _PRESET_LEVEL:
        k = _PRESET_LEVEL[base]
        if k == "dimmer" and not _plain(ch["caps"]):
            return None, "a dimmer with strobe or shutter ranges"
    elif base.startswith("Intensity"):
        return None, f"{base[9:] or 'intensity'} has no Lightshaders channel yet"
    elif (ch["group"] or "").lower() == "intensity":
        col = (ch["colour"] or "").lower()
        if col and col != "generic":
            if col not in _COLOUR_LEVEL:
                return None, f"colour {ch['colour']} has no Lightshaders channel yet"
            k = _COLOUR_LEVEL[col]
        else:                                    # a dimmer only if it is nothing but a dimmer (no strobe or shutter range)
            if not _plain(ch["caps"]):
                return None, "a dimmer with strobe or shutter ranges"
            k = "dimmer"
    else:
        return None, None
    return ("fine:" + k if fine else k), None


# ranges of a colour channel that run by themselves (a strobe, sound, scan, rotation or fade part beside the level)
_K_LEVEL_RUNS = re.compile(r"(?i)strob|stobe|flash|puls|lightning|random|sound|music|audio|\bauto|program|chase|\bscan|"
                           r"\bspin|rotat|scroll|alternat|\bfade (in|out)|rainbow|\bcycl")


def _level_runs(ch):
    """The capabilities of a colour channel that run by themselves: driven over 0..255 it would pass through them (a
    colour channel has no ranges in a profile)."""
    if len(ch["caps"]) < 2:
        return []
    return [c for c in ch["caps"] if c.get("kind") in ("strobe", "rotate")
            or (c["preset"] or "").startswith(("Strobe", "Pulse", "Rotation", "Lightning"))
            and c["preset"] != "RotationStop"
            or _K_LEVEL_RUNS.search(c["text"]) and _kind_of(c, "shutter") not in ("open", "closed", "off", "none")
            and not re.search(r"(?i)\bstop\b", c["text"])]


def _hold_level(ch, runs):
    """(value, why) for a colour channel with such ranges: 0 where that is a still range, else its first still one."""
    caps = sorted(ch["caps"], key=lambda c: c["min"])
    still = [c for c in caps if c not in runs]
    c = next((c for c in still if c["min"] <= 0), still[0] if still else None)
    v = max(0, c["min"]) if c else 0
    r = runs[0]
    return v, (f"held at {'“' + c['text'][:40] + '”' if c else '0'}: “{r['text'][:40]}” ({r['min']}–{r['max']}) runs by "
               "itself, and a colour that follows the effects would pass through it")


LIGHT_PATH = ("dimmer", "shutter", "iris", "gobo", "gobo2", "color_wheel", "color_wheel2")   # closed: the light is shut


def _open_at(ch, attr, at0):
    """(value, why) that opens a channel in the light's path whose 0 is closed, or None: a shutter, iris or wheel, or
    a channel whose name or ranges say so (they dim, strobe or name the light). A steady open range, its text before
    QLC+'s preset; else the open end of a "closed to open" range."""
    caps = sorted(ch["caps"], key=lambda c: c["min"])
    kinds = [_kind_of(c, "shutter") for c in caps]
    ok = [c for c, k in zip(caps, kinds) if k == "open"        # (or a gobo or colour slot named open)
          or k in ("slot", "other") and _SAYS_OPEN.search(c["text"]) and not _K_NOT_OPEN.search(c["text"])
          and not _K_CLOSED.search(c["text"])]
    if attr not in LIGHT_PATH and not {"dimmer", "strobe"} & set(kinds) \
            and not re.search(r"(?i)shutter|\biris|gobo|dimm", ch["name"]) \
            and not any(re.search(r"(?i)\b(light|lamp|shutter|leds?)\b", c["text"]) for c in ok):
        return None
    if attr in ("frost", "prism"):               # (not in the way of the light: 0 is without it)
        return None
    if re.match(r"(?i)\s*(\w+\s+)?open\b", at0["text"]) and at0["preset"] != "ShutterClose":
        return 0, f"open ({at0['text'][:40]})"   # ("Open to closed": 0 is its open end)
    op = next((c for c in ok if _SAYS_OPEN.search(c["text"])), ok[0] if ok else None)
    if op:
        return op["min"], f"open ({op['text'][:40]})"
    up = next((c for c in caps if re.search(r"(?i)\bclos\w*\s*(to|-+>?|–|→|>)\s*open", c["text"])), None)
    return (min(255, up["max"]), f"the open end of “{up['text'][:40]}”") if up else None


def fixed_value(ch, attr=None):
    """(value 0..255, why) for a channel Lightshaders holds still. attr: what the channel is, or would be."""
    caps = sorted(ch["caps"], key=lambda c: c["min"])
    p, name = ch["preset"] or "", ch["name"]
    if _is_fog(ch):
        off = next((c for c in caps if re.search(r"(?i)\bno\b|\boff\b|0 ?%", c["text"])), None)
        return (off["min"] if off else 0), "no fog"
    if _hazard(ch):
        v, why = _shut_value(ch)
        return v, f"held shut: {why}"
    if ch["default"] is not None and 0 <= ch["default"] <= 255:
        return ch["default"], "its default"
    grp = (ch["group"] or "").lower()
    if p in ("PositionPan", "PositionTilt") or (grp in ("pan", "tilt") and ch["byte"] == 0):
        if not caps:
            return 128, "centre"
        # (with capabilities and none that moves the head by itself, the centre as well; else a "Continuous Pan"
        # channel: 128 may be a rotation range, which would spin the head for ever)
        attr = "tilt" if "Tilt" in p or grp == "tilt" else "pan"
        rs = [{"from": c["min"], "to": c["max"], "kind": _kind_of(c, attr), "name": c["text"], "preset": c["preset"]}
              for c in caps if 0 <= c["min"] <= c["max"] <= 255]
        if len(rs) < 2 or not any(_moving(r) for r in rs):
            return 128, "centre"                 # (one capability: what the channel does, not a range of it)
        stop = next((r for r in rs if r["preset"] == "RotationStop" or r["kind"] in ("off", "none")
                     or re.search(r"(?i)\bstop|no (movement|rotation|move)|static", r["name"])), None)
        mv = _moves(rs)
        if stop:
            return (stop["from"] + stop["to"]) // 2, f"“{stop['name'][:40]}”; {mv}"
        pos = next((r for r in rs if _POSITION.search(r["name"]) and not _moving(r)), None) or \
            next((r for r in rs if not _moving(r)), None)
        if pos:
            return (pos["from"] + pos["to"]) // 2, f"the middle of “{pos['name'][:40]}”; {mv}"
        return 128, "centre (every range moves it)"
    if p in ("PositionPanFine", "PositionTiltFine") or grp in ("pan", "tilt"):
        return 0, "centre (fine)"
    at0 = next((c for c in caps if c["min"] <= 0 <= c["max"]), None)
    if at0 is None:
        return 0, "0"
    if at0["preset"] == "ShutterClose" or _CLOSED.search(at0["text"]):
        op = _open_at(ch, attr, at0)
        if op:
            return op
        return 0, f"0 ({at0['text'][:40]})"
    if _AVOID_AT_0.search(at0["text"]):
        ok = next((c for c in caps if _BENIGN.search(c["text"]) and not _AVOID_AT_0.search(c["text"])), None)
        if ok:
            return ok["min"], ok["text"][:40].strip()
    return 0, at0["text"][:40].strip() or "0"


def _fixed(ch, value):
    return {"fixed": value, "name": clean_name(ch["name"], "Channel")}


# ------------------------------------------------------------------ attributes and ranges ----
# a channel preset -> the attributes it can be, in order (a second colour or gobo wheel takes the second)
_PRESET_ATTR = {
    "PositionPan": ("pan",), "PositionTilt": ("tilt",), "PositionXAxis": ("pan",), "PositionYAxis": ("tilt",),
    "ColorMacro": COLOUR_WHEELS, "ColorWheel": COLOUR_WHEELS,
    "GoboWheel": ("gobo", "gobo2"), "GoboIndex": ("gobo_rotation",),
    "ShutterStrobeSlowFast": ("shutter",), "ShutterStrobeFastSlow": ("shutter",),
    "ShutterIrisMinToMax": ("iris",), "ShutterIrisMaxToMin": ("iris",),
    "BeamFocusNearFar": ("focus",), "BeamFocusFarNear": ("focus",),
    "BeamZoomSmallBig": ("zoom",), "BeamZoomBigSmall": ("zoom",),
    "PrismRotationSlowFast": ("prism_rotation",), "PrismRotationFastSlow": ("prism_rotation",)}
_PRESET_FINE = {"PositionPanFine": "pan", "PositionTiltFine": "tilt", "PositionXAxisFine": "pan",
                "PositionYAxisFine": "tilt", "ColorWheelFine": "color_wheel", "GoboWheelFine": "gobo",
                "GoboIndexFine": "gobo_rotation", "ShutterIrisFine": "iris", "BeamFocusFine": "focus",
                "BeamZoomFine": "zoom", "IntensityMasterDimmerFine": "dimmer", "IntensityDimmerFine": "dimmer"}
_NAME_BEAM = (("prism_rotation", re.compile(r"(?i)prism.*(rot|spin|index)")), ("prism", re.compile(r"(?i)prism")),
              ("frost", re.compile(r"(?i)frost|diffus")), ("zoom", re.compile(r"(?i)zoom")),
              ("focus", re.compile(r"(?i)focus")), ("iris", re.compile(r"(?i)\biris")))
_MOVE = re.compile(r"(?i)\bpan\b|\btilt\b|p/t|movement|vector|\bmotors?\b|position")
_STROBE_NAME = re.compile(r"(?i)strob|flash")
_ROTATE_NAME = re.compile(r"(?i)rotat|spin|\bindex")
_CONTROL = re.compile(r"(?i)\breset\b|\blamp\b|\bid\b|maint|special|control|setting|response|curve|display|\bfans?\b|"
                      r"\bfunctions?\b|\bmode\b.*(dimmer|curve)|dmx (mode|address)")
_WHEEL_NAME = re.compile(r"(?i)colou?rs?\b")
_NOT_WHEEL = re.compile(r"(?i)\bmode\b|speed|temperature|\bct[obc]?\b|mix|correction|\bfx\b|program")
_COLOUR_CAPS = ("ColorMacro", "ColorDoubleMacro", "ColorWheelIndex")

# range kinds from QLC+'s capability presets
_CAP_KIND = {"ShutterOpen": "open", "ShutterClose": "closed", "ColorMacro": "slot", "ColorDoubleMacro": "slot",
             "ColorWheelIndex": "slot", "GoboMacro": "slot", "GoboShakeMacro": "slot", "PrismEffectOn": "slot",
             "PrismEffectOff": "off", "RotationStop": "off", "LampOn": "other", "LampOff": "other", "Alias": "other"}
_K_NONE = re.compile(r"(?i)no function|^\s*none\s*$|nothing|no effect|not used|unused|^\s*-\s*$")
_K_CLOSED = re.compile(r"(?i)\bclos|blackout|\bblack[\s-]?out|shutter off")
_K_OPEN = re.compile(r"(?i)\bopen\b|light on|shutter on|^\s*on\s*$")
_K_RUNS = re.compile(r"(?i)sound|music|\bauto|program|macro")    # (a "%" in these is a sensitivity or speed)
_K_STROBE = re.compile(r"(?i)strob|stobe|flash|pulse|random|lightning")
_K_DIMMER = re.compile(r"(?i)dimm|intensity|brightness|\d\s*%")
_K_DOWN = re.compile(r"(?i)100\s*%\s*(->|→|to|-|–|>)\s*0\s*%|bright\w*\s*(->|→|to)\s*dark|decreas")
_K_OFF = re.compile(r"(?i)\boff\b|\bstop|no rotation|no scroll|no fog|no movement|static")
_K_EFFECT = re.compile(r"(?i)effect|rainbow|random|\bauto|sound|program")
_K_ROTATE = re.compile(r"(?i)rotat|scroll|\bc?cw\b|spin|clockwise")
# a strobe that is switched off ("No strobe", "Strobe off (open)", "Stroboscope effect off", "Stop strobe"): tested
# before the strobe words, so the range isn't taken for a strobe
_K_NOSTROBE = re.compile(r"(?i)\b(no|stop|without)\s+(strob\w*|flash\w*)|\b(strob\w*|flash)(\s+(effect|led|engine))?"
                         r"\s+(off|disabled?|disable)\b")
_K_SPEED = re.compile(r"(?i)slow|fast|speed|chase|\bsound|music|\bauto|program|macro|\d")
# "Strobe open", "Shutter closed": a steady state of a shutter, not a strobe
_K_STEADY = re.compile(r"(?i)^\s*(strob\w*|shutter)\s+(open|clos\w*)\s*$")
# "Strobe open", "Stroboscope open", "constantly on": steady, though the text names the strobe
_K_STEADY_OPEN = re.compile(r"(?i)\bstrob\w*\s+open\b|\bconstant(ly)?\s+on\b")
# not a steady open shutter, whatever QLC+'s preset says
_K_NOT_OPEN = re.compile(r"(?i)\bsync|audio|sound|music|\breset|\bfade (in|out)")
# a range that goes from dark to full: "Dimmer 0-100%", "open gradually from black to full open"
_K_RAMP = re.compile(r"(?i)\b0\s*%?\s*(-|–|to|->|→|>)\s*100\s*%|\bfrom (black|dark|closed)\b.*\b(open|full|bright)")
# a text that says the shutter is open, and the wider set that says the light is steadily on
_SAYS_OPEN = re.compile(r"(?i)\bopen")
_SAYS_ON = re.compile(r"(?i)\bopen|\bon\b|\boff\b|\bfull|\bmax|\bno strob|\bdimm|intensity|bright|light up|constant")
# a range of a held channel whose whole text says the light is shut ("Shutter" on the Mojo Spin's effect wheel)
_K_SHUT = re.compile(r"(?i)^\s*(shutter|shutter\s+(clos\w*|off)|clos\w*|black\s*-?out)\s*$")
# colour names a slot's text may be, when its capability has no colour resource
_NAMED = {"white": "#ffffff", "red": "#ff0000", "green": "#00ff00", "blue": "#0000ff", "cyan": "#00ffff",
          "magenta": "#ff00ff", "yellow": "#ffff00", "orange": "#ff8000", "amber": "#ffbf00", "pink": "#ff80c0",
          "purple": "#8000ff", "violet": "#8000ff", "turquoise": "#00ffc0", "lime": "#80ff00", "uv": "#4000ff",
          "lavender": "#c0a0ff", "gold": "#ffcf00"}


def _named_colour(text):
    """#rrggbb when the text is one colour's name ("Red", "Light blue", "Red steady light"), else None."""
    t = re.sub(r"(?i)\(.*?\)|\bsteady( light)?\b|\bcolou?r\b|\d+$", " ", text or "").strip().lower()
    t = " ".join(t.split())
    light = t.startswith("light ")
    t = t[6:] if light else t
    hexv = _NAMED.get(t)
    if not hexv:
        return None
    if light:                                    # halfway to white
        rgb = [int(hexv[i:i + 2], 16) for i in (1, 3, 5)]
        return "#" + "".join(f"{(v + 255) // 2:02x}" for v in rgb)
    return hexv


def _candidates(ch, taken_levels):
    """(attributes the channel can be, in order; strength 3 preset, 2 group, 1 name; fine of which attribute or None)
    for a channel that isn't a plain level. () when none fits (it becomes a fixed value). A channel QLC+ marks as the
    low byte (Byte="1") is the fine channel of the first attribute it could be."""
    attrs, strength, fine = _candidates_of(ch, taken_levels)
    if attrs[:1] == ("shutter",) and {"open", "closed", "strobe"} <= {_kind_of(c, "shutter") for c in ch["caps"]}:
        return attrs, strength, fine             # (its own open, closed and strobe ranges: no low byte of anything)
    if ch["byte"] == 1 and fine is None and attrs and attrs[0] != "fog":
        return (), strength, attrs[0]
    return attrs, strength, fine


_RESETISH = re.compile(r"(?i)reset|\blamp|calibrat|maint|\bfans?\b")


def _steady(caps):
    """A channel that has a steady lit state as a shutter: an open, off, no-function or dimmer range (a channel with
    nothing but strobe ranges would strobe whenever it is lit)."""
    return any(_kind_of(c, "shutter") in ("open", "off", "none", "dimmer") for c in caps)


def _candidates_of(ch, taken_levels):
    attrs, strength, fine = _candidates_raw(ch, taken_levels)
    if attrs != ("fog",) and _hazard(ch):        # (held shut: never an attribute the effects drive)
        attrs = tuple(a for a in attrs if a not in DRIVEN) or ("effect", "effect_speed", "control")
    if "shutter" in attrs and not _steady(ch["caps"]):
        attrs = tuple(a for a in attrs if a != "shutter") or ("effect", "effect_speed")
    return attrs, strength, fine


def _candidates_raw(ch, taken_levels):
    p, g, n, caps = ch["preset"] or "", (ch["group"] or "").lower(), ch["name"], ch["caps"]
    if "attrs" in ch and not (p.startswith(("IntensityMasterDimmer", "IntensityDimmer")) and not ch.get("fine_of")):
        return ch["attrs"], 3, ch.get("fine_of")
    if _is_fog(ch):
        return ("fog",), 3, None
    if p in _PRESET_FINE:
        return (), 3, _PRESET_FINE[p]
    if p in _PRESET_ATTR:
        return _PRESET_ATTR[p], 3, None
    if p.startswith(("SpeedPan", "SpeedTilt")):
        return ("pan_tilt_speed",), 3, None
    if p.startswith("IntensityMasterDimmer") or p.startswith("IntensityDimmer") or (g == "intensity" and (ch["colour"] or "").lower() in ("", "generic")):
        kinds = {_kind_of(c, "shutter") for c in caps}
        if "dimmer" not in kinds and (len(caps) > 1 or any(c.get("kind") for c in caps)):
            # no range that dims (reset, lamp, strobe or other ranges only): held at its fixed value, never the
            # brightness; a shutter if it has an open or closed range
            if kinds & {"open", "closed"}:
                return ("shutter",), 3, None
            if any(_RESETISH.search(c["text"]) for c in caps):
                return ("control",), 3, None
            return ("effect", "effect_speed", "control"), 3, None
        if "closed" in kinds:                    # a "Dimmer/strobe" channel: closed, dimmer, strobe and open ranges
            return ("shutter",), 3, None
        return (("dimmer", "shutter") if "dimmer" not in taken_levels else ("shutter",)), 3, None
    if g in ("pan", "tilt"):
        return ((), 2, g) if ch["byte"] == 1 else ((g,), 2, None)
    for attr, rx in _NAME_BEAM:
        if rx.search(n) and g not in ("intensity", "colour", "color"):
            return (attr,), 2 if g in ("beam", "prism", "shutter") else 1, None
    if g == "shutter":
        return ("shutter",), 2, None
    if g in ("colour", "color"):
        wheel = (any(c["preset"] in _COLOUR_CAPS or c["colours"] for c in caps)
                 or (_WHEEL_NAME.search(n) and not _NOT_WHEEL.search(n)))
        if ch["byte"] == 1:
            return (), 2, "color_wheel"
        return (COLOUR_WHEELS, 2, None) if wheel else (("effect", "effect_speed"), 1, None)
    if g == "gobo":
        if ch["byte"] == 1:
            return (), 2, "gobo"
        return ((("gobo_rotation",), 2, None) if _ROTATE_NAME.search(n) else (("gobo", "gobo2"), 2, None))
    if g == "speed":
        if _MOVE.search(n):
            return ("pan_tilt_speed",), 2, None
        if _STROBE_NAME.search(n):
            return ("shutter",), 1, None
        return ("effect_speed",), 1, None
    if g == "maintenance" or _CONTROL.search(n):
        return ("control",), 1, None
    if g == "effect":
        if _STROBE_NAME.search(n):
            return ("shutter", "effect"), 1, None
        if _ROTATE_NAME.search(n) or re.search(r"(?i)speed", n):
            return ("effect_speed", "effect"), 1, None
        return ("effect", "effect_speed"), 1, None
    if g == "prism":
        return ("prism",), 2, None
    return (), 0, None


def _kind_of(cap, attr):
    """A capability's range kind on a channel of attr."""
    p, t = cap["preset"] or "", cap["text"] or ""
    shutterish = attr in ("dimmer", "shutter")
    if cap.get("kind"):
        k = cap["kind"]
        return "other" if k in ("open", "dimmer") and not shutterish else k
    if p == "ShutterOpen":                       # (the text wins over QLC+'s open preset)
        steady = _K_STEADY_OPEN.search(t) or _K_NOSTROBE.search(t)
        if not steady and _K_STROBE.search(t) and not _K_STEADY.search(t):
            return "strobe"
        if _K_CLOSED.search(t) and not _K_OPEN.search(t):
            return "closed"
        if shutterish and not steady and _K_NOT_OPEN.search(t):
            return "other"
        if shutterish and _K_RAMP.search(t):
            return "dimmer"
    if p in _CAP_KIND:
        k = _CAP_KIND[p]
        return k if k not in ("open", "closed") or shutterish or k == "closed" else "other"
    if p.startswith(("Strobe", "Pulse", "Ramp")):
        return "strobe"
    if p.startswith("Rotation"):
        return "rotate"
    if p.startswith("Reset"):
        return "other"
    if _K_NONE.search(t):
        return "none"
    if not shutterish and _K_SHUT.search(t):
        return "closed"
    steady = _K_STEADY.search(t)
    if shutterish and steady:
        return "open" if steady[2].lower() == "open" else "closed"
    if _K_NOSTROBE.search(t):                    # (before the strobe words: "No strobe" isn't a strobe)
        rest = _K_NOSTROBE.sub(" ", t)
        if _K_STROBE.search(rest) or _K_SPEED.search(rest):
            return "other"                       # ("Chase slow - fast (no strobe)": something else that runs)
        if shutterish and (_K_OPEN.search(rest) or re.search(r"(?i)\bfull\b|maximum|\bmax\b", rest)):
            return "open"
        return "off"
    if shutterish and _K_CLOSED.search(t) and not _K_STROBE.search(t):
        return "closed"
    if shutterish and _K_RAMP.search(t) and not _K_STROBE.search(t) and not _K_RUNS.search(t):
        return "dimmer"
    if shutterish and _K_OPEN.search(t) and not _K_STROBE.search(t) and not _K_NOT_OPEN.search(t):
        return "open"
    if re.search(r"(?i)^\s*(\w+\s+)?off\s*$", t) or (attr not in WHEELS and re.search(r"(?i)^\s*no\s+\w+\s*$", t)):
        return "off"                             # ("Off", "LED off", "No rotation": before the strobe and rotate words)
    if _K_STROBE.search(t):
        return "strobe"
    if shutterish and _K_DIMMER.search(t) and not _K_CLOSED.search(t) and not _K_RUNS.search(t):
        return "other" if _K_DOWN.search(t) else "dimmer"   # (a range that dims downwards isn't driven: backlog)
    if _K_ROTATE.search(t) and not re.search(r"(?i)\bno\b|\bstop", t):
        return "rotate"
    if _K_OFF.search(t):
        return "off"
    if attr in ("gobo", "gobo2", "prism") and _K_EFFECT.search(t):
        return "other"                           # (a rainbow or an effect on a gobo wheel isn't a position to hold)
    if attr in WHEELS:
        return "slot"
    return "other"


_ON = re.compile(r"(?i)\s*((leds?|lights?)\s+(turn(ed)?\s+)?)?on\s*")
_OFF = re.compile(r"(?i)\s*((leds?|lights?)\s+(turn(ed)?\s+)?)?off\s*")


def _ranges(ch, attr, notes):
    """The channel's capabilities as ranges: sorted, inside 0..255, not overlapping (a QLC+ definition that overlaps
    loses the overlap), at most MAX_RANGES."""
    out, last = [], -1
    for c in sorted(ch["caps"], key=lambda c: (c["min"], c["max"])):
        lo, hi = max(0, min(255, c["min"])), max(0, min(255, c["max"]))
        lo = max(lo, last + 1)
        if lo > hi:
            continue
        k = _kind_of(c, attr)
        if k in ("closed", "off") and re.search(r"(?i)shut\s*down", c["text"]):
            k = "other"                          # (a machine's shutdown: nothing to send whenever it is dark)
        r = {"from": lo, "to": hi, "kind": k}
        name = clean_name(c["text"], "")
        if name:
            r["name"] = name
        if attr in ("dimmer", "shutter") and k == "other" and _K_DOWN.search(c["text"] or ""):
            notes.append(f"{ch['name']}: “{c['text'][:40]}” runs from bright to dark, which Lightshaders doesn't drive "
                         "yet, so it isn't used as the dimmer: the channel is on/off only")
        if r["kind"] == "slot" and attr in COLOUR_WHEELS:
            cols = c["colours"]
            if c["preset"] != "ColorDoubleMacro" and len(cols) == 1:
                r["color"] = cols[0]
            elif not cols and c["preset"] != "ColorDoubleMacro":
                named = _named_colour(c["text"])
                if named:
                    r["color"] = named
        out.append(r)
        last = hi
    if attr in ("dimmer", "shutter") and any(_ON.fullmatch(r.get("name", "")) for r in out):
        for r in out:                            # ("LED on" and "LED off" on a shutter: off is the closed shutter)
            if r["kind"] in ("off", "open") and _OFF.fullmatch(r.get("name", "")):
                r["kind"] = "closed"
            elif r["kind"] == "other" and _ON.fullmatch(r.get("name", "")):
                r["kind"] = "open"
    if attr in ("dimmer", "shutter") and "attrs" not in ch:   # (the first open range is the lit value: outputs.Fixture)
        op = [r for r in out if r["kind"] == "open"]
        says = next((r for r in op if _SAYS_OPEN.search(r.get("name", ""))), None)
        for r in op[:op.index(says)] if says else ():
            if not _SAYS_ON.search(r.get("name", "")):
                r["kind"] = "none"               # ("No function" with QLC+'s open preset, before a range named open)
    if len(out) > MAX_RANGES:
        notes.append(f"{ch['name']}: {len(out)} ranges, the first {MAX_RANGES} kept")
        out = out[:MAX_RANGES]
    return out


_POSITION = re.compile(r"(?i)manual|position|fixed|index|location|^\s*(pan|tilt)?\s*movement\b|\bstop\b")
_MOVING = re.compile(r"(?i)\bauto|automatic|speed|shak|cycle|rotat|clockwise|animated|jump|audio|sound|back and forward|"
                     r"\bdto\b|moving|movement effect|\bmove\b")


def _moving(r):
    """A pan or tilt range that moves the head by itself (a rotation, an auto or speed range), not a position."""
    n = r.get("name", "")
    if r["kind"] in ("off", "none") or re.search(r"(?i)\bno\b|\bstop", n):
        return False                             # ("No rotation", "Stop")
    return r["kind"] == "rotate" or (bool(_MOVING.search(n)) and not _POSITION.search(n))


def _moves(ranges):
    """The ranges that move the head by itself, for a note: "128–255 move it"."""
    mv = _runs([x for r in ranges if _moving(r) for x in range(r["from"], r["to"] + 1)])
    return f"{', '.join(f'{a}–{b}' for a, b in mv)} move{'s' if len(mv) == 1 else ''} the head by itself"


def _home(ch, fine_ch, attr, ranges):
    """(home, why): the value held when nothing else sets it (0..255, or 0..65535 with a fine channel)."""
    if attr == "shutter":                        # (lit: open, else off or no function; never inside a strobe range)
        op = next((r for k in ("open", "off", "none") for r in ranges if r["kind"] == k), None)
        v, why = (op["from"], f"“{op['name'][:40]}”" if op.get("name") else op["kind"]) if op else fixed_value(ch, attr)
        at = next((r for r in ranges if r["from"] <= v <= r["to"]), None)
        if not op and at is not None and at["kind"] in ("strobe", "rotate", "closed"):
            dim = next((r for r in ranges if r["kind"] == "dimmer"), None)
            if dim:
                v, why = dim["to"], f"the top of “{dim.get('name', 'dimmer')[:40]}”"
    else:
        v, why = fixed_value(ch, attr)
        if attr in ("pan", "tilt") and len(ranges) > 1:
            at = next((r for r in ranges if r["from"] <= v <= r["to"]), None)
            pos = next((r for r in ranges if _POSITION.search(r.get("name", "")) and not _moving(r)), None) or \
                next((r for r in ranges if not _moving(r) and r["kind"] != "none"), None)
            if at is not None and _moving(at) and pos is not None:
                v = (pos["from"] + pos["to"]) // 2
                why = f"the middle of “{pos.get('name', pos['kind'])[:40]}”; {_moves(ranges)}"
    if fine_ch is None:
        return v, why
    lo = fine_ch["default"] if fine_ch["default"] is not None and 0 <= fine_ch["default"] <= 255 else 0
    return v * 256 + lo, why


def _describe(e):
    """A range for the summary: "Red 32–52"."""
    return f"{e.get('name') or e['kind']} {e['from']}–{e['to']}" if e["from"] != e["to"] else \
        f"{e.get('name') or e['kind']} {e['from']}"


def attribute_channels(chs, kinds):
    """The channels that aren't levels -> {index: entry} (attribute channels and fixed values) and notes. kinds: the
    levels (None where a channel isn't one)."""
    levels = {k for k in kinds if k}
    mixes = any(k.split(":")[-1] in COLOURS for k in levels)
    notes, out, taken = [], {}, set(k for k in levels if not k.startswith("fine:"))
    cand = {}
    for i, ch in enumerate(chs):
        if kinds[i] is None:
            cand[i] = _candidates(ch, levels)
    # strongest first (a preset, then a QLC+ group, then a name), then in DMX order
    attr_of, coarse_at = {}, {}
    def darkens(i):                              # (two shutters: the one that can go dark wins, e.g. a "Dimmer")
        return "shutter" in cand[i][0] and any(_kind_of(c, "shutter") in ("closed", "dimmer") for c in chs[i]["caps"])
    for i in sorted((i for i in cand if cand[i][0]), key=lambda i: (-cand[i][1], not darkens(i), i)):
        a = next((x for x in cand[i][0] if x not in taken), None)
        if a is not None:
            taken.add(a)
            attr_of[i], coarse_at[a] = a, i
    # fine channels: the low byte of an attribute that has its coarse channel (the first without a fine one)
    fine_of = {}
    for i in sorted(i for i in cand if cand[i][2]):
        fam = cand[i][2]
        fam = {"color_wheel": COLOUR_WHEELS, "gobo": ("gobo", "gobo2")}.get(fam, (fam,))
        a = next((x for x in fam if x in coarse_at and x not in fine_of.values() and coarse_at[x] < i), None)
        if a is not None:
            fine_of[i] = a
    for i in sorted(cand):
        ch = chs[i]
        if i in attr_of:
            a = attr_of[i]
            fine_i = next((j for j, x in fine_of.items() if x == a), None)
            ranges = _ranges(ch, a, notes)
            e = {"attr": a, "name": clean_name(ch["name"], "Channel")}
            home, why = _home(ch, chs[fine_i] if fine_i is not None else None, a, ranges)
            if a != "dimmer":
                e["home"] = home
            if ranges:
                e["ranges"] = ranges
            out[i] = e
            notes.append(_note(ch, e, why, mixes, levels))
        elif i in fine_of:
            out[i] = {"attr": fine_of[i], "fine": True, "name": clean_name(ch["name"], "Channel")}
            notes.append(f"{ch['name']} -> {fine_of[i]} (fine): the low byte")
        else:
            v, why = fixed_value(ch, next(iter(cand[i][0]), None))
            if "shutter" in cand[i][0] and not cand[i][2] and _is_laser(ch):
                v, why = _shut_value(ch)         # (a laser's second shutter doesn't follow the light: shut)
            elif "shutter" in cand[i][0] and not cand[i][2]:
                v, why = _home(ch, None, "shutter", _ranges(ch, "shutter", []))
            out[i] = _fixed(ch, v)
            if _is_fog(ch):
                why = "a second fog channel: no fog"
            elif cand[i][0] and not cand[i][2]:
                why += f"; {' or '.join(cand[i][0])} is taken by another channel"
            elif cand[i][2]:
                fam, said = cand[i][2], cand[i][2].replace("_", " ")
                why += (f"; the low byte of {said}, which this mode has no coarse channel for" if fam not in coarse_at
                        else f"; only a low byte after its coarse channel is used, and {said} comes after it" if coarse_at[fam] > i
                        else f"; {said} has its low byte on another channel")
            notes.append(f"{ch['name']} = {v} (fixed: {why})")
    return out, notes


def _note(ch, e, why, mixes, levels):
    a, rs = e["attr"], e.get("ranges", [])
    dim = next((r for r in rs if r["kind"] == "dimmer"), None)
    if a == "shutter":
        closed = next((r for r in rs if r["kind"] == "closed"), None)
        dark = closed["from"] if closed else 0
        if dim and "dimmer" in levels and not any(r["kind"] == "open" for r in rs):
            return (f"{ch['name']} -> shutter: {dim['to']}, the top of “{dim.get('name', 'dimmer')[:40]}”, while lit; the "
                    "dimmer channel sets the brightness")
        if dim and "dimmer" not in levels:
            return (f"{ch['name']} -> shutter: carries the brightness on {dim['from']}–{dim['to']}"
                    f" (“{dim.get('name', '')[:40]}”); dark {dark}")
        if any(r["kind"] == "open" for r in rs):
            if closed:
                return f"{ch['name']} -> shutter: open {e['home']} while lit, {dark} (closed) when dark"
            return (f"{ch['name']} -> shutter: open {e['home']}, also while dark (no closed range: the dimmer or colour "
                    "channels make it dark)")
        if not closed:
            return (f"{ch['name']} -> shutter: {e['home']} ({why}) lit and dark; the file gives it no open or closed "
                    "range")
        if closed["from"] <= e["home"] <= closed["to"]:
            return (f"{ch['name']} -> shutter: held closed at {e['home']} ({why}), so the fixture stays dark: give it an "
                    "open range in its profile (Outputs > Patch)")
        return f"{ch['name']} -> shutter: {e['home']} ({why}) while lit, {dark} when dark"
    if a == "dimmer":
        return (f"{ch['name']} -> dimmer: the brightness on {dim['from']}–{dim['to']}" if dim else
                f"{ch['name']} -> dimmer: the brightness on 0–255") + \
            (f", other ranges: {', '.join(_describe(r) for r in rs if r is not dim)[:120]}" if len(rs) > 1 else "")
    if a == "color_wheel":
        slots = [r for r in rs if r["kind"] == "slot" and r.get("color")]
        if mixes:
            return f"{ch['name']} -> color_wheel, held at {e['home']} ({why}): the colour channels mix the colour"
        if not slots:
            return f"{ch['name']} -> color_wheel, held at {e['home']} ({why}): no slot names one colour"
        return (f"{ch['name']} -> color_wheel: follows the colour with {len(slots)} slots "
                f"({', '.join(r.get('name', '?') for r in slots)[:100]}); home {e['home']} ({why})")
    if a == "fog":
        return f"{ch['name']} -> fog, held at {e['home']} (no fog); the Patch can't change it"
    if a == "control":
        return f"{ch['name']} -> control, held at {e['home']} ({why}); the Patch can't change it"
    shut = next((r for r in rs if r["kind"] == "closed"), None)
    if shut and a not in DRIVEN:
        return (f"{ch['name']} -> {a}, held at {e['home']} ({why}); closed on {shut['from']}–{shut['to']} "
                f"(“{shut.get('name', '')[:40]}”): sent while dark when the fixture has no dimmer, colour or shutter "
                "channel")
    return f"{ch['name']} -> {a}, held at {e['home']} ({why})"


# of a mode's dimmer channels: the names of a master, of a plain dimmer, of a dimmer for one part of the fixture, and of
# channels in QLC+'s intensity group that set no brightness ("Dimmer curve", "Colour temperature", "Speed")
_MASTER = re.compile(r"(?i)\b(master|total|overall|general|global|main|grand)\b")
_PLAIN_DIMMER = re.compile(r"(?i)\s*(dimmer|dimming|dim|intensity|brightness)(\s+(intensity|coarse|channel|0\s*-\s*100\s*%))*\s*")
_PART = re.compile(r"(?i)\d|\b([a-j]|l|r|leds?|pix|pixels?|heads?|zones?|lens|blocks?|left|right|rings?|beam|wash|spot|bar|cob|smd|"
                   r"groups?|segments?|cells?|lamps?|layers?|sets?|sub|cool|warm|cold|shapes?|background|aura|flower|"
                   r"patterns?|scanner|mover|derby|par|red|green|blue|white|amber|rgb\w*|uv|cyan|magenta|yellow|strobe|"
                   r"programs?|effects?|custom|presets?|colou?rs?|halogen|laser|auxiliary|quadrant|plate|side|top|bottom|"
                   r"front|rear|back|cent(er|re)|inner|outer|eyes?)\b")
_NOT_LIGHT = re.compile(r"(?i)speed|sensitiv|\bcurves?\b|temperature|\bct[oc]\b|(?-i:\bID\b)|\bfade\b|cross-?fade|\bmodes?\b|"
                        r"direction|lamp\s*switch|\bpoint\b|\btint\b|\bauto\b|\bmacros?\b|\bpatterns? (select|colou?r|beam)|"
                        r"movement|\bfans?\b|black\s?out|\b32-?bit|response|delay|\b(virtual|custom) colou?r")
_RUNS_PART = re.compile(r"(?i)\b(effects?|chase|program|macros?)\b")


def _names_part(name):
    """Does a dimmer's name name a part of the fixture? ("Master dimmer (8bit)" doesn't: that is its width.)"""
    return bool(_PART.search(re.sub(r"(?i)\(\s*(8|16)[\s-]*bits?\s*\)", " ", name)))


def _sets_brightness(ch):
    """Not a "Dimmer curve", "Speed" or "Colour temperature" in QLC+'s intensity group."""
    return bool(_MASTER.search(ch["name"]) or not _NOT_LIGHT.search(ch["name"]))


def _master(dims, chs):
    """The one of a mode's dimmer channels that dims all of the fixture, or None where that isn't clear: the only one
    named as a master and not for a part ("Master dimmer"; not "Master dimmer head 1"), else the only one with QLC+'s
    master preset and a plain name, else the only plain "Dimmer" while every other one names a part ("LED 1 dimmer")."""
    if len(dims) < 2:
        return None
    name = {i: chs[i]["name"] for i in dims}
    named = [i for i in dims if _MASTER.search(name[i]) and not _names_part(name[i])]
    if named:
        return named[0] if len(named) == 1 else None
    plain = [i for i in dims if _PLAIN_DIMMER.fullmatch(name[i])]
    preset = [i for i in plain if chs[i]["preset"] == "IntensityMasterDimmer"]
    if len(preset) == 1:
        return preset[0]
    rest = [i for i in dims if i not in plain]
    if len(plain) != 1 or not all(_names_part(name[i]) for i in rest):
        return None
    ns = [int(m[1]) for m in (re.fullmatch(r"(?i)\s*" + re.escape(name[plain[0]].strip()) + r"\s*(\d+)\s*", name[i])
                              for i in rest) if m]
    return None if ns and 1 not in ns else plain[0]      # ("Dimmer", "Dimmer 2": the first of two, not a master)


def _fine_for(at, kinds, chs, rng):
    """The low byte of the dimmer at position at: the fine channel with its name, else the one after it and before the
    next dimmer; the only dimmer's may be anywhere."""
    fines = [i for i in rng if kinds[i] == "fine:dimmer"]
    base = chs[at]["name"].lower()
    named = next((i for i in fines if base and chs[i]["name"].lower().startswith(base)), None)
    if named is not None:
        return named
    dims = [i for i in rng if kinds[i] == "dimmer"]
    nxt = next((i for i in dims if i > at), len(kinds))
    return next((i for i in fines if at < i < nxt), fines[0] if fines and len(dims) == 1 else None)


def _coloured(ch):
    """A channel that sets a colour: a colour level, or one in QLC+'s colour group."""
    return ((ch["group"] or "").lower() in ("colour", "color") or (ch["preset"] or "").startswith("Color")
            or (ch["colour"] or "").lower() in _COLOUR_LEVEL
            or (_PRESET_LEVEL.get((ch["preset"] or "").removesuffix("Fine")) or "dimmer") != "dimmer")


def profile_of(defn, mode_name, _as_cells=True):
    """A fixture mode -> ({"channels", "cells"} or None, notes, why it was left out or None)."""
    mode = defn["modes"].get(mode_name)
    if mode is None:
        return None, [], f"mode “{mode_name}” isn't in its definition"
    chs = [defn["channels"].get(n) for n in mode["channels"]]
    if any(c is None for c in chs):
        return None, [], "its definition names a channel it doesn't have"
    if not chs:
        return None, [], f"mode “{mode_name}” has no channels"
    notes, kinds = [], []
    if is_machine(defn) and not any(_coloured(c) for c in chs):
        # (a fog machine or hazer without colours has no light: its "Intensity" or "On-Off" is how much fog it makes)
        chs = [{**c, "output": True} if (c["group"] or "").lower() in ("intensity", "shutter")
               or (c["preset"] or "").startswith(("Intensity", "Shutter")) or c.get("attrs") == ("shutter",) else c
               for c in chs]
        if any(c.get("output") for c in chs):
            notes.append("a fog, CO2 or similar machine, not a light: the channels that set its output are held shut, so no "
                         "effect can start it")
    for ch in chs:
        k, why = _level(ch)
        kinds.append(k)
        if why and why.endswith("no Lightshaders channel yet"):
            notes.append(f"{ch['name']}: {why}")
    # a colour saved with QLC+'s fine preset by mistake: no coarse channel of it in the mode, and no "fine" in its name
    coarse = set(kinds)
    kinds = [k[5:] if k and k.startswith("fine:") and k[5:] in COLOURS and k[5:] not in coarse and chs[i]["byte"] != 1
             and not re.search(r"(?i)fine|lsb|\blow|16", chs[i]["name"]) else k for i, k in enumerate(kinds)]
    held = {}                                    # a colour channel with strobe, sound or other running parts: held
    for i, k in enumerate(kinds):
        runs = _level_runs(chs[i]) if k and k.split(":")[-1] in COLOURS else []
        if runs:
            held[i] = _hold_level(chs[i], runs)
            kinds[i] = None
    # several heads with the same colours, one after the other: cells (an LED bar)
    cells, tpl = 1, None
    heads = [sorted(h) for h in mode["heads"] if h]
    if len(heads) > 1 and _as_cells:
        tpl = _cells(kinds, heads)
        if tpl is not None:
            cells = len(heads)
        else:
            notes.append(f"{len(heads)} heads that can't be cells: only the first channel of each kind follows the effects")
    rng = list(range(len(chs))) if tpl is None else tpl
    # the levels the profile keeps (a second channel of one kind isn't a level: it is held)
    keep, seen = {}, set()
    dims = [i for i in rng if kinds[i] == "dimmer"]
    bright = [i for i in dims if _sets_brightness(chs[i])] or \
        [i for i in dims if re.search(r"(?i)\bdim|intensity|bright", chs[i]["name"])
         or not any(k and k.split(":")[-1] in COLOURS for k in kinds)]   # (else the colours carry the brightness)
    master = _master(bright, chs)
    drive = master if master is not None else next(iter(bright), None)
    drive_fine = _fine_for(drive, kinds, chs, rng) if drive is not None else None
    for i in rng:
        k = kinds[i]
        if k == "dimmer" and i != drive or k == "fine:dimmer" and i != drive_fine:
            continue
        if k is not None and k not in seen and (not k.startswith("fine:") or k[5:] in kinds):
            seen.add(k)
            keep[i] = k
    # a fine level whose coarse channel isn't kept: held at 0
    for i, k in list(keep.items()):
        if k.startswith("fine:") and k[5:] not in keep.values():
            del keep[i]
    sub = [chs[i] for i in rng]
    sub_kinds = [keep.get(i) for i in rng]
    extra = {}
    mixes = any(x.split(":")[-1] in COLOURS for x in keep.values())
    for j, i in enumerate(rng):                  # a second level channel of a kind kept: a fixed value
        if i in held:
            v, why = held[i]
        elif kinds[i] is not None and i not in keep:
            v, why = 0, f"a second {kinds[i]} channel"
            if kinds[i] == "dimmer":
                n = chs[i]["name"]
                if i not in bright:              # (a curve, colour temperature or speed: not a level to hold at full)
                    v = 255 if mixes and re.search(r"(?i)cross-?fade", n) else fixed_value(chs[i])[0]
                    why += ", which sets no brightness"
                elif mixes:
                    v = 255
                elif master is not None and not _RUNS_PART.search(n):
                    v, why = 255, f"{why}; “{chs[master]['name'][:40]}” dims the whole fixture"
                elif master is None:
                    why += "; no channel is clearly a master for all of them, so this part stays dark"
        else:
            continue
        extra[j] = {"fixed": v, "name": clean_name(chs[i]["name"], "Channel")}
        notes.append(f"{chs[i]['name']} = {v} (fixed: {why})")
        sub_kinds[j] = "-"
    attrs, anotes = attribute_channels(sub, [None if k is None else (k if k != "-" else "x") for k in sub_kinds])
    notes += anotes
    out = []
    for j in range(len(rng)):
        out.append(extra[j] if j in extra else sub_kinds[j] if sub_kinds[j] is not None else attrs[j])
    levels = [x for x in out if isinstance(x, str)]
    if levels:
        notes.insert(0, f"levels the effects drive: {', '.join(levels)}")
    if not levels and not any(isinstance(x, dict) and x.get("attr") in DRIVEN for x in out):
        notes.append("no channel follows the effects: every channel holds its value (set them in Outputs › Patch)")
    notes = _make_safe(out, notes)
    rep = _repeated(out)
    if cells > 1 and rep and rep[-1] - rep[0] + 1 != len(rep):
        p1, n1, w1 = profile_of(defn, mode_name, _as_cells=False)   # (a head's colours with another channel between)
        if p1 is not None:
            n1.append(f"{len(heads)} heads whose colour channels don't follow each other: only the first channel of "
                      "each kind follows the effects")
        return p1, n1, w1
    if cells > 1 and len(_layout({"channels": out, "cells": cells})) != len(chs):
        p1, n1, w1 = profile_of(defn, mode_name, _as_cells=False)   # (never a profile narrower or wider than the mode)
        if p1 is not None:
            n1.append(f"{len(heads)} heads that as cells don't fill the mode's {len(chs)} channels: only the first "
                      "channel of each kind follows the effects")
        return p1, n1, w1
    return {"channels": out, "cells": cells}, _dedupe(notes), None


CANT_GO_DARK = "can't go dark over DMX; stays lit through Turn off"


def _unsafe(chs):
    """outputs.check_safe's verdict on a profile ("" when it would save as a new profile), and whether the shutter is
    what it refuses."""
    try:
        _outputs.check_safe(chs, "profile")
        return "", False
    except _outputs.ProjectError as e:
        table = _outputs.attr_table(chs)
        alone = "dimmer" not in {t["attr"] for t in table} and not any(isinstance(c, str) for c in chs)
        sh = [t for t in table if t["attr"] == "shutter"]
        return str(e), bool(sh and _outputs.unsafe_carrier(sh[0], alone))


def _make_safe(out, notes):
    """A profile outputs.check_safe would refuse because of its shutter (the fixture's only brightness channel, with no
    closed or dimmer range): that channel becomes a held effect channel at the same value, so the profile can be saved
    and sends the same bytes. -> the notes (changed in place in out)."""
    why, shutter = _unsafe(out)
    if why and shutter:
        i = next(i for i, c in enumerate(out) if isinstance(c, dict) and c.get("attr") == "shutter" and not c.get("fine"))
        sh = out[i]
        used = {c.get("attr") for c in out if isinstance(c, dict)}
        free = next((a for a in ("effect", "effect_speed", "control") if a not in used), None)
        if free:
            out[i] = {"attr": free, "name": sh["name"], "home": sh["home"], **({"ranges": sh["ranges"]} if sh.get("ranges") else {})}
        else:
            out[i] = {"fixed": sh["home"] // 256 if sh["home"] > 255 else sh["home"], "name": sh["name"]}
        for j, c in enumerate(out):              # (its fine channel follows it)
            if isinstance(c, dict) and c.get("attr") == "shutter" and c.get("fine"):
                out[j] = {"attr": free, "fine": True, "name": c["name"]} if free else {"fixed": 0, "name": c["name"]}
        held = f"{free}, held at {sh['home']}" if free else f"fixed at {out[i]['fixed']}"
        notes = [n for n in notes if not n.startswith(f"{sh['name']} -> shutter")]
        notes.append(f"{sh['name']} -> {held}: {CANT_GO_DARK} (it is the only channel that carries the light, with no "
                     "closed or dimmer range)")
        why, shutter = _unsafe(out)
    if why:
        notes.append(f"outputs.check_safe would refuse it as a new profile: {why}")
    return notes


def _dedupe(xs):
    seen, out = set(), []
    for x in xs:
        if x not in seen:
            seen.add(x)
            out.append(x)
    return out


def _cells(kinds, heads):
    """The channel positions of a one-cell template (before, the first head, after) when the heads are the same
    colour channels one after the other, or a dimmer each; else None."""
    first = [kinds[i] for i in heads[0]]
    if any(k is None for k in first) or len(set(first)) != len(first):
        return None
    has_colour = any(k.split(":")[-1] in COLOURS for k in first)
    if has_colour and any(k.split(":")[-1] == "dimmer" for k in first):
        return None                              # (a dimmer per head and colours: Lightshaders repeats only the colours)
    w = len(first)
    start = heads[0][0]
    for n, h in enumerate(heads):
        if h != list(range(start + n * w, start + (n + 1) * w)) or [kinds[i] for i in h] != first:
            return None
    end = start + len(heads) * w
    rest = [k for i, k in enumerate(kinds) if not start <= i < end]
    if any(k is not None and k.split(":")[-1] in COLOURS for k in rest):
        return None
    if not has_colour and any(k is not None and k.split(":")[-1] == "dimmer" for k in rest):
        return None
    return list(range(start)) + list(heads[0]) + list(range(end, len(kinds)))


def _runs(xs):
    out = []
    for x in xs:
        if out and x == out[-1][1] + 1:
            out[-1][1] = x
        else:
            out.append([x, x])
    return [tuple(r) for r in out]


def _repeated(chs):
    idx = [i for i, k in enumerate(chs) if isinstance(k, str) and k.split(":")[-1] in COLOURS]
    return idx or [i for i, k in enumerate(chs) if isinstance(k, str) and k.split(":")[-1] == "dimmer"]


def _layout(prof):
    """outputs.fixture_layout's length: the channels with the colour block (or the dimmer) once per cell."""
    chs, cells = prof["channels"], prof["cells"]
    idx = _repeated(chs)
    if cells <= 1 or not idx:
        return chs
    a, b = idx[0], idx[-1] + 1
    return chs[:a] + chs[a:b] * cells + chs[b:]
