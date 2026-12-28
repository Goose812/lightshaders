"""A QLC+ workspace (.qxw) as a Lightshaders project file (.roomlights).

    python -s tools/qxw_import.py <workspace.qxw> [-o <out.roomlights>] [--name <project name>]
                                  [--fixtures <folder>]... [--summary-json <file>]

Runs from the repository (the channel rules are fixture_defs.py's, which the site's own fixture files use too). Reads the workspace and the QLC+ fixture definitions (.qxf; by default the installed ones in
C:\\QLC+\\Fixtures or C:\\Program Files\\QLC+\\Fixtures and the user's own in ~/QLC+/Fixtures, plus any --fixtures
folder) and writes a project export that POST /api/projects/import (projects.Store.import_file) accepts. Nothing is
sent anywhere and no project is created: the file is imported by hand.

What is carried over (Lightshaders as of phase 14a: channels with attributes and ranges, universes):
- Fixtures -> DMX fixture devices, one each, with their QLC+ name, universe, address and mode. Each fixture mode's
  channels become a channel profile (docs/outputs.md "DMX fixtures"):
  - intensity and colour channels (dimmer, red, green, blue, white, amber, uv, cyan, magenta, yellow, and their
    16-bit fine channels) are levels the effects drive, as before;
  - the other channels become attribute channels, {"attr", "name", "fine"?, "home"?, "ranges"?}: QLC+'s channel
    preset or group (and, where those say little, the channel's name) gives the attribute (pan, tilt, shutter,
    color_wheel, gobo, ...; one of each per profile), and each QLC+ capability becomes a range whose kind comes from
    its preset or its text (open, closed, strobe, dimmer, slot, rotate, off, none, other) and whose name is its text.
    A colour wheel's or colour macro channel's slot that names one colour gets that colour (QLC+'s Res1, or the older
    Color/Res attributes, or the colour's name);
  - a shutter, or a "Dimmer/strobe" channel, with a closed range and a dimmer range carries the brightness on that
    dimmer range; a dimmer channel with strobe ranges is a dimmer with ranges;
  - a colour macro channel is a color_wheel: on a fixture that can't mix colour it follows the effect's colour, by
    the slots that name one colour; with colour channels it holds its home value;
  - every attribute has a home value, from the definition: its Default, pan and tilt at the centre, a shutter at
    "open" (a range whose text says open before one with only QLC+'s open preset; never a strobe or sound range),
    otherwise the "no function" or "off" range, otherwise 0; a fog channel at "no fog". A channel that gets no
    attribute (a second "effect" channel, an unknown one) is a fixed value chosen the same way;
  - a valve, CO2, flame, spark, pump or power output, and a laser on a fixture that isn't a laser, are held closed or
    off, and so is a fog machine's output where it has no light;
  - a colour channel with strobe, sound, rotation or other running ranges beside the level is held at its dark value:
    a colour level has no ranges, so an effect would pass through them;
  - of several dimmers the master is driven and the others are held at full; with no clear master and no colours the
    first is driven and the others stay at 0 (the summary's notes say so).
  A built-in profile is used when the channels are exactly one; otherwise a custom profile per fixture mode
  (fixtures.json). QLC+'s "Generic" fixtures are dimmer channels: one channel is the built-in Dimmer, several are a
  dimmer pack (a fixture with one cell per channel). A Generic fixture whose name says it is a fog or haze machine
  is a "fog" channel held at 0 (and its other channels fixed at 0), never dimmers.
- Universes -> universes.json: one universe per QLC+ universe the fixtures use, with QLC+'s output for it (DMX USB
  -> USB DMX, ArtNet -> Art-Net, E1.31 -> sACN; none -> an Art-Net output). Every output is without an address or
  port ("address_dropped"), so nothing is sent until someone sets one in Outputs. The interface QLC+ used (plugin,
  name, serial) is kept in the project's "qlcplus" note. Fixtures point at their universe by id.
- Fixture groups -> groups (members are the fixtures' strips; a group with some heads of a multi-cell fixture gets
  those cells).
- Positions: a workspace has no 3D positions, so the fixtures stand on placeholder trusses by type, drawn as short
  lines that Mapping can move. The project's name and its note say so.
- Not carried over, and counted in the summary: functions (scenes, chasers, EFX, collections, sequences, shows,
  scripts, audio, video, RGB matrices), channel groups, the virtual console, input profiles and MIDI feedback, and
  HTP/LTP forcing.
"""

import argparse
import datetime
import hashlib
import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import fixture_view  # noqa: E402
import outputs as _outputs  # noqa: E402
from fixture_defs import (  # noqa: E402,F401  (some for the tests)
    COLOURS, DRIVEN, FOG, QxwError, physical_of, _local, _kids, _kid, _text, _int, clean_name, slug, index_definitions,
    read_definition, profile_of, CANT_GO_DARK, _runs, _layout, HELD, KINDS, COLOUR_WHEELS, _HEX, _is_fog,
    fixed_value, _kind_of, _ranges)
from outputs import MAX_PROFILE_JSON, MAX_PROFILES, MAX_PROFILES_JSON, MAX_RANGES  # noqa: E402,F401
from outputs import MAX_UNIVERSE_LIST as MAX_UNIVERSES  # noqa: E402
from projects import FORMAT, GROUP_COLORS, MAX_FIXTURES, MAX_NAME, VERSION  # noqa: E402,F401

sys.path.pop(0)
STROBE = {"fixed": 0, "name": "Strobe"}
# outputs.BUILTIN's channel lists of phase 9 (tests/test_qxw_import.py checks that each is still there, the same)
BUILTIN = {
    "dimmer": ["dimmer"], "rgb": ["red", "green", "blue"], "rgbw": ["red", "green", "blue", "white"],
    "rgba": ["red", "green", "blue", "amber"], "rgbaw": ["red", "green", "blue", "amber", "white"],
    "rgbwauv": ["red", "green", "blue", "white", "amber", "uv"], "drgb": ["dimmer", "red", "green", "blue"],
    "rgbd": ["red", "green", "blue", "dimmer"], "drgbs": ["dimmer", "red", "green", "blue", STROBE],
    "drgbws": ["dimmer", "red", "green", "blue", "white", STROBE],
    "par7": ["dimmer", "red", "green", "blue", STROBE, {"fixed": 0, "name": "Mode"}, {"fixed": 0, "name": "Speed"}],
    "par8": ["dimmer", "red", "green", "blue", "white", STROBE, {"fixed": 0, "name": "Mode"},
             {"fixed": 0, "name": "Speed"}],
    "cmy": ["cyan", "magenta", "yellow"]}

DEFAULT_DIRS = [Path("C:/QLC+/Fixtures"), Path("C:/Program Files/QLC+/Fixtures"),
                Path("C:/Program Files (x86)/QLC+/Fixtures"), Path.home() / "QLC+" / "Fixtures"]
NET_PLUGINS = ("ArtNet", "E1.31", "OSC", "OS2L", "Loopback")
# Room and placeholder rows: metres, x along the room, y across it, z below the ceiling (down positive; shapes.py)
ROOM_DEPTH, ROOM_HEIGHT = 8.0, 5.0
ROWS = {  # row id -> (label, y, z)
    "front": ("Front truss (placeholder)", 2.0, 1.0),
    "middle": ("Middle truss (placeholder): generic channels", 4.0, 1.0),
    "back": ("Back truss (placeholder)", 6.0, 1.0),
    "floor": ("Floor (placeholder)", 1.0, ROOM_HEIGHT - 0.3)}
FRONT_TYPES = ("Color Changer", "LED Bar (Beams)", "LED Bar (Pixels)", "Dimmer")
FLOOR_TYPES = ("Smoke", "Hazer")
VC_WIDGETS = {"Frame", "SoloFrame", "Button", "Slider", "Knob", "XYPad", "CueList", "SpeedDial", "Label", "Clock",
              "AudioTriggers", "Matrix", "Animation"}
SLOT = 0.7                                       # m between two fixtures in a row (at least)
CELL = 0.15                                      # m between the cells of a multi-cell fixture


# ------------------------------------------------------------------ the workspace ----
def read_workspace(path):
    """-> {"version", "universes": [...], "fixtures": [...], "groups": [...], "functions": {type: n},
    "channel_groups": n, "virtual_console": n, "monitor_positions": n}"""
    try:
        root = ET.parse(str(path)).getroot()
    except (ET.ParseError, OSError) as e:
        raise QxwError(f"Can't read the workspace: {e}") from None
    if _local(root.tag) != "Workspace":
        raise QxwError("That isn't a QLC+ workspace (no <Workspace>).")
    eng = _kid(root, "Engine")
    if eng is None:
        raise QxwError("The workspace has no <Engine>.")
    ws = {"version": _text(_kid(root, "Creator"), "Version"), "universes": [], "fixtures": [], "groups": [],
          "functions": {}, "channel_groups": len(_kids(eng, "ChannelsGroup"))}
    iom = _kid(eng, "InputOutputMap")
    for u in _kids(iom, "Universe") if iom is not None else []:
        out = _kid(u, "Output")
        inp = _kid(u, "Input")
        params = _kid(out, "PluginParameters") if out is not None else None
        ws["universes"].append({
            "id": _int(u.get("ID"), 0), "name": u.get("Name") or "",
            "output": None if out is None else {"plugin": out.get("Plugin") or "", "uid": out.get("UID") or "",
                                                "line": _int(out.get("Line"), 0),
                                                "params": dict(params.attrib) if params is not None else {}},
            "input": None if inp is None or (inp.get("UID") or "None") == "None" else inp.get("Plugin")})
    for f in _kids(eng, "Fixture"):
        ws["fixtures"].append({
            "id": _int(_text(f, "ID"), -1), "manufacturer": _text(f, "Manufacturer"), "model": _text(f, "Model"),
            "mode": _text(f, "Mode"), "name": _text(f, "Name"), "universe": _int(_text(f, "Universe"), 0),
            "address": _int(_text(f, "Address"), 0), "channels": _int(_text(f, "Channels"), 0),
            "forced": [_local(k.tag) for k in f if _local(k.tag) in ("ForcedHTP", "ForcedLTP")]})
    for g in _kids(eng, "FixtureGroup"):
        heads = [(_int(h.get("Fixture"), -1), _int(h.text, 0)) for h in _kids(g, "Head")]
        ws["groups"].append({"id": _int(g.get("ID"), -1), "name": _text(g, "Name") or f"Group {g.get('ID')}",
                             "heads": heads})
    ws["scene_values"] = {}                      # QLC+ fixture id -> {channel index: {values its scenes set}}
    for fn in _kids(eng, "Function"):
        t = fn.get("Type") or "?"
        ws["functions"][t] = ws["functions"].get(t, 0) + 1
        if t != "Scene":
            continue
        for v in _kids(fn, "FixtureVal"):
            xs = [_int(x) for x in (v.text or "").split(",")]
            fid = _int(v.get("ID"), -1)
            for c, val in zip(xs[::2], xs[1::2]):
                if c is not None and val is not None and 0 <= c < 512 and 0 <= val <= 255:
                    ws["scene_values"].setdefault(fid, {}).setdefault(c, set()).add(val)
    vc = _kid(root, "VirtualConsole")
    ws["virtual_console"] = sum(1 for x in vc.iter() if _local(x.tag) in VC_WIDGETS) if vc is not None else 0
    mon = _kid(root, "Monitor") if _kid(root, "Monitor") is not None else _kid(eng, "Monitor")
    ws["monitor_positions"] = len([x for x in mon.iter() if _local(x.tag) == "FxItem"]) if mon is not None else 0
    return ws


def generic_profile(n):
    if n <= 1:
        return {"channels": ["dimmer"], "cells": 1}
    return {"channels": ["dimmer"], "cells": n}


def hold_profile(n):
    """A Generic fixture of several channels that isn't a dimmer pack and has no QLC+ definition: every channel held
    at 0 until a profile is chosen in Outputs › Patch."""
    return {"channels": [{"fixed": 0, "name": f"Channel {i}"} for i in range(1, n + 1)], "cells": 1}


# a Generic fixture driven as a dimmer pack: its name says so
GENERIC_DRIVEN = re.compile(r"(?i)dimm|\bpacks?\b|blinder")
_MAKER_ALIAS = {"adj": "americandj", "chauvet": "chauvetdj"}
# words a model name may be made of that say nothing about which model it is ("Par 36", "LED Wash")
_PLAIN_WORDS = {"led", "par", "wash", "spot", "beam", "strobe", "scan", "scanner", "bar", "flood", "panel", "pin",
                "can", "rgb", "rgbw", "rgba", "rgbwa", "rgbaw", "uv", "mini", "pro", "plus", "moving", "head", "light",
                "dimmer", "laser", "fog", "smoke", "hazer", "blinder", "cob", "zoom", "fx", "effect", "ii", "iii",
                "iv", "mk", "mkii", "w", "ch", "channel", "channels", "dmx", "generic", "the", "x", "s", "xs"}


def _tokens(s):
    return re.findall(r"[a-z]+|\d+", (s or "").lower())


def _compact(s):
    return "".join(_tokens(s))


def library_match(name, n, idx, read):
    """A Generic fixture named like a model of the QLC+ library ("ADJ Freq5 Strobe #1" -> American DJ "FREQ 5 Strobe")
    with a mode of the same channel count. -> ("use", definition, mode) | ("ambiguous", [what it could be], None) |
    (None, None, None). The model's name must be a run of whole words of the fixture's name; a model made only of plain
    words ("Par 36") also needs its manufacturer in the name."""
    toks = _tokens(name)
    runs = {"".join(toks[i:j]) for i in range(len(toks)) for j in range(i + 1, min(len(toks), i + 8) + 1)}
    found = []
    for (maker, model), path in idx.items():
        cm = _compact(model)
        if len(cm) < 3 or cm not in runs:
            continue
        cmaker = _compact(maker)
        maker_ok = cmaker in runs or any(a in runs and b == cmaker for a, b in _MAKER_ALIAS.items())
        if not maker_ok and all(t in _PLAIN_WORDS or t.isdigit() for t in _tokens(model)):
            continue
        try:
            defn = read(path)
        except QxwError:
            continue
        modes = [m for m, x in defn["modes"].items() if len(x["channels"]) == n]
        if modes:
            found.append(((maker_ok, len(cm)), defn, modes))
    if not found:
        return None, None, None
    best = max(f[0] for f in found)
    top = [f for f in found if f[0] == best]
    options = []                                 # (definition, mode, profile json) with distinct profiles
    for _, defn, modes in top:
        for m in modes:
            prof, _, why = profile_of(defn, m)
            if prof is None:
                continue
            key = json.dumps(prof, sort_keys=True)
            if all(o[2] != key for o in options):
                options.append((defn, m, key))
    if len(options) == 1:
        return "use", options[0][0], options[0][1]
    if not options:
        return None, None, None
    return "ambiguous", [f"{d['manufacturer']} {d['model']} ({m})" for d, m, _ in options], None


def _scene_evidence(vals, n):
    """What the workspace's scenes set a fixture's channels to: "ch 1: 0, 255; ch 2: 12 values 0–250"."""
    out = []
    for c in range(n):
        v = sorted((vals or {}).get(c, ()))
        if not v:
            out.append(f"ch {c + 1}: not set")
        elif len(v) <= 6:
            out.append(f"ch {c + 1}: {', '.join(map(str, v))}")
        else:
            out.append(f"ch {c + 1}: {len(v)} values {v[0]}–{v[-1]}")
    return "; ".join(out)


def fog_profile(n):
    """A Generic fixture named as a fog or haze machine: its first channel is "fog", held at 0 (a fog channel can't
    be set from the Patch), the others fixed at 0."""
    chs = [{"attr": "fog", "name": "Fog", "home": 0}] + [{"fixed": 0, "name": f"Channel {i}"} for i in range(2, n + 1)]
    return {"channels": chs, "cells": 1}


def builtin_id(prof):
    if prof["cells"] != 1:
        return None
    return next((i for i, c in BUILTIN.items() if c == prof["channels"]), None)


# ------------------------------------------------------------------ universes ----
def _uid(qxw_name, qid):
    """A universe id for QLC+'s universe qid: the same at every import of the same workspace."""
    return "u-" + hashlib.sha1(f"{qxw_name}\0{qid}".encode("utf-8")).hexdigest()[:8]


def universe_of(u, qid):
    """QLC+'s universe -> (Lightshaders universe outputs [one, without an address], interface note)."""
    out = (u or {}).get("output")
    iface = _interface(out)
    plugin = (out or {}).get("plugin") or ""
    params = (out or {}).get("params") or {}
    if plugin == "DMX USB":
        o = {"protocol": "usbdmx", "port": None, "kind": iface.get("kind") or "opendmx", "universe": 0,
             "address_dropped": True}
    elif plugin == "E1.31":
        n = _int(params.get("outputUni"), qid + 1)
        o = {"protocol": "sacn", "ip": None, "universe": n if 1 <= n <= 63999 else qid + 1,
             "priority": max(1, min(200, _int(params.get("outputPriority"), 100))), "address_dropped": True}
    else:                                        # ArtNet, or none (an Art-Net output to set in Outputs)
        n = _int(params.get("outputUni"), qid)
        o = {"protocol": "artnet", "ip": None, "universe": n if 0 <= n <= 32767 else qid, "address_dropped": True}
    return [o], iface


# ------------------------------------------------------------------ the project ----
def convert(qxw, fixture_dirs=None, name=None, now=None):
    """-> (the project document, a summary dict). Raises QxwError for a file that can't be read."""
    qxw = Path(qxw)
    ws = read_workspace(qxw)
    dirs = list(fixture_dirs) if fixture_dirs else []
    dirs += [d for d in DEFAULT_DIRS if d not in dirs]
    idx = None
    defs = {}
    summary = {"workspace": qxw.name, "qlc_version": ws["version"], "fixtures_in_file": len(ws["fixtures"]),
               "imported": [], "skipped": [], "profiles": [], "groups": [], "groups_skipped": [], "notes": {},
               "universes": [], "functions": dict(sorted(ws["functions"].items())),
               "channel_groups": ws["channel_groups"], "virtual_console_items": ws["virtual_console"], "warnings": []}
    profiles, prof_ids = {}, {}                  # custom: id -> profile; json(channels, cells) -> profile id
    devices, placed = [], []
    by_qlc = {}                                  # QLC+ fixture id -> (device, cells)
    qunis = {u["id"]: u for u in ws["universes"]}
    universes = {}                               # QLC+ universe id -> universe

    for f in sorted(ws["fixtures"], key=lambda x: (x["universe"], x["address"], x["id"])):
        label = f"{f['name']} ({f['manufacturer']} {f['model']}, {f['mode']}; U{f['universe']} @{f['address'] + 1})"
        generic = f["manufacturer"].lower() == "generic" and f["model"].lower() == "generic"
        remarks = []
        defn = None
        if generic:
            n = f["channels"] or _int((re.match(r"\s*(\d+)", f["mode"]) or [None, "1"])[1], 1)
            if FOG.search(f["name"]):
                prof = fog_profile(n)
                notes = [f"Generic, named as a fog or haze machine: Fog -> fog, held at 0 (no fog)"]
                notes += [f"Channel {i} = 0 (fixed)" for i in range(2, n + 1)]
                ptype, pname = "Smoke", f"Generic fog machine, {n} channel{'s' if n > 1 else ''}"
            elif n <= 1 or GENERIC_DRIVEN.search(f["name"]):
                prof, notes = generic_profile(n), [f"Generic: {n} intensity channel{'s' if n > 1 else ''}"]
                ptype, pname = "Generic", (f"Generic dimmer pack, {n} channels" if n > 1 else "Dimmer")
            else:
                if idx is None:
                    idx = index_definitions(dirs)

                def _read(path):
                    if path not in defs:
                        defs[path] = read_definition(path)
                    return defs[path]
                how, a, b = library_match(f["name"], n, idx, _read)
                if how == "use":
                    defn, mode = a, b
                    prof, notes, _ = profile_of(defn, mode)
                    ptype, pname = defn["type"], f"{defn['manufacturer']} {defn['model']} ({mode})"
                    remarks.append(f"Generic in QLC+; its name and {n} channels match the QLC+ library's "
                                   f"{defn['manufacturer']} {defn['model']}, mode “{mode}”: that definition is used")
                    notes = [f"also used for QLC+ Generic fixtures whose name and {n} channels match this model"] + notes
                else:
                    prof = hold_profile(n)
                    ptype, pname = "Generic", f"Generic, {n} channels (choose a profile)"
                    seen = _scene_evidence(ws["scene_values"].get(f["id"]), n)
                    why = ("it could be " + " or ".join(a) if how == "ambiguous"
                           else "no QLC+ library model matches its name with that channel count")
                    remarks.append(f"choose a profile: a Generic of {n} channels whose name isn't a dimmer pack's, "
                                   f"and {why}; every channel is held at 0 until a profile is chosen in Outputs › Patch")
                    remarks.append(f"the workspace's scenes set {seen}")
                    notes = [f"a QLC+ Generic of {n} channels that isn't a dimmer pack: every channel held at 0 "
                             "(choose a profile in Outputs › Patch)"]
        else:
            if idx is None:
                idx = index_definitions(dirs)
            path = idx.get((f["manufacturer"].lower(), f["model"].lower()))
            if path is None:
                summary["skipped"].append({"fixture": label, "why": "no QLC+ fixture definition found for it"})
                continue
            if path not in defs:
                defs[path] = read_definition(path)
            defn = defs[path]
            prof, notes, why = profile_of(defn, f["mode"])
            ptype, pname = defn["type"], f"{defn['manufacturer']} {defn['model']} ({f['mode']})"
            if why:
                summary["skipped"].append({"fixture": label, "type": ptype, "why": why})
                continue
            width = len(_layout(prof))
            if f["channels"] and f["channels"] != width:
                summary["warnings"].append(f"{f['name']}: the workspace says {f['channels']} channels, its mode has "
                                           f"{width}; the mode's are used")
        width = len(_layout(prof))
        if f["address"] < 0 or f["address"] + width > 512:
            summary["skipped"].append({"fixture": label, "why": "its channels don't fit in the universe"})
            continue
        if len(devices) >= MAX_FIXTURES:
            summary["skipped"].append({"fixture": label, "why": f"a project has at most {MAX_FIXTURES} fixtures"})
            continue
        if f["universe"] not in universes and len(universes) >= MAX_UNIVERSES:
            summary["skipped"].append({"fixture": label, "why": f"a project has at most {MAX_UNIVERSES} universes"})
            continue
        key = json.dumps([prof["channels"], prof["cells"]])
        pid = builtin_id(prof)
        if pid is None:
            pid = prof_ids.get(key)
            if pid is None:
                if len(profiles) >= MAX_PROFILES:
                    summary["skipped"].append({"fixture": label, "why": f"more than {MAX_PROFILES} profiles"})
                    continue
                base = "c-" + (slug(pname, 40) or "fixture")
                pid, k = base, 2
                while pid in profiles:
                    pid = f"{base[:38]}-{k}"
                    k += 1
                prof_ids[key] = pid
                # (the first fixture's mode: where it points in the 3D view)
                phys = fixture_view.fit(fixture_view.clean_physical(physical_of(defn, mode if generic else f["mode"]),
                                                                    lenient=True), prof["channels"]) if defn else {}
                profiles[pid] = {"id": pid, "name": clean_name(pname), "channels": prof["channels"],
                                 "cells": prof["cells"], **({"physical": phys} if phys else {})}
                summary["profiles"].append({"id": pid, "name": profiles[pid]["name"], "channels": width,
                                            "cells": prof["cells"], "notes": notes})
        elif pid not in [p["id"] for p in summary["profiles"]]:
            summary["profiles"].append({"id": pid, "name": f"built-in {pid}", "channels": width, "cells": prof["cells"],
                                        "notes": notes})
        if f["universe"] not in universes:
            qu = qunis.get(f["universe"])
            outs, iface = universe_of(qu, f["universe"])
            uname = clean_name(f"{(qu or {}).get('name') or 'Universe ' + str(f['universe'] + 1)} (QLC+)", "Universe")
            universes[f["universe"]] = {"id": _uid(qxw.name, f["universe"]), "name": uname, "outputs": outs}
            summary["universes"].append({"qlc_universe": f["universe"], "id": universes[f["universe"]]["id"],
                                         "name": uname, "output": outs[0], "interface": iface})
        dev = {"mac": f"n-qlc-{f['id']}" if f["id"] >= 0 else f"n-qlc-x{len(devices)}",
               "name": clean_name(f["name"], f"Fixture {f['id']}"), "strips": [prof["cells"]],
               "universe": universes[f["universe"]]["id"], "channel": f["address"] + 1,
               "fixture": {"profile": pid, "channels": prof["channels"], "cells": prof["cells"]},
               "qlcplus": {"id": f["id"], "manufacturer": f["manufacturer"], "model": f["model"], "mode": f["mode"],
                           **({"choose_profile": True} if ptype == "Generic" and prof["channels"]
                              and all(isinstance(c, dict) and "fixed" in c for c in prof["channels"]) else {})}}
        devices.append(dev)
        by_qlc[f["id"]] = (dev, prof["cells"])
        placed.append((dev, ptype, f["id"]))
        drives, holds = _roles(prof["channels"])
        remarks += [n_ for n_ in notes if n_.endswith("on/off only") or CANT_GO_DARK in n_
                    or n_.startswith("outputs.check_safe would refuse")]
        summary["imported"].append({"fixture": label, "profile": pid, "channels": width, "cells": prof["cells"],
                                    "drives": drives, "holds": holds, "remarks": remarks})
        summary["notes"][dev["name"]] = notes

    # groups
    groups, gnames, gids = [], set(), set()
    floor_ids = set()
    for g in ws["groups"]:
        members, heads = [], {}
        for fid, head in g["heads"]:
            heads.setdefault(fid, set()).add(head)
        for fid in heads:                        # (in the group's own order)
            if fid not in by_qlc:
                continue
            dev, cells = by_qlc[fid]
            hs = sorted(h for h in heads[fid] if 0 <= h < cells)
            if cells <= 1 or len(hs) == cells or not hs:
                members.append({"mac": dev["mac"], "output": 1})
            else:
                for a, b in _runs(hs):
                    members.append({"mac": dev["mac"], "output": 1, "from": a, "to": b + 1})
        gone = [fid for fid in heads if fid not in by_qlc]
        if not members:
            summary["groups_skipped"].append({"group": g["name"], "why": "none of its fixtures were imported"})
            continue
        gname, k = clean_name(g["name"], "Group"), 2
        while gname.lower() in gnames:
            gname = clean_name(f"{g['name'][:MAX_NAME - 4]} {k}")
            k += 1
        gnames.add(gname.lower())
        gid, k = slug(gname, 56) or "group", 2
        while gid in gids:
            gid = f"{slug(gname, 52)}-{k}"
            k += 1
        gids.add(gid)
        groups.append({"id": gid, "name": gname, "color": GROUP_COLORS[len(groups) % len(GROUP_COLORS)],
                       "members": members})
        summary["groups"].append({"group": gname, "members": len(members), "left_out": len(gone)})
        if re.search(r"(?i)floor|golv|ground", g["name"]):
            floor_ids.update(fid for fid in heads if fid in by_qlc)

    layout, _ = placeholder_layout(placed, floor_ids)
    unis = [universes[k] for k in sorted(universes)]
    ifaces = [u["interface"] for u in summary["universes"]]
    iface = next((i for i in ifaces if i.get("plugin")), _interface(None))
    title = name or clean_name(f"{qxw.stem[:MAX_NAME - 25]} (placeholder positions)")
    left = len(summary["skipped"])
    nfun = sum(ws["functions"].values())
    choose = [d["name"] for d in devices if d["qlcplus"].get("choose_profile")]
    held_en = (f"{len(choose)} Generic fixture{'s' if len(choose) != 1 else ''} of several channels with no single "
               f"matching QLC+ model ({', '.join(choose[:6])}{', …' if len(choose) > 6 else ''}) "
               f"hold{'s' if len(choose) == 1 else ''} every channel at 0: choose "
               "a profile for each in Outputs › Patch. ") if choose else ""
    many = len(choose) != 1
    held_sv = (f"{len(choose)} generisk{'a' if many else ''} armatur{'er' if many else ''} med flera kanaler och ingen "
               "entydigt matchande QLC+-modell "
               f"({', '.join(choose[:6])}{', …' if len(choose) > 6 else ''}) håller alla kanaler på 0: välj en profil "
               "för var och en i Utgångar › Patch. ") if choose else ""
    outs = ", ".join(f"{u['name']}: {_out_label(u['outputs'][0])}" for u in unis) or "none"
    outs_sv = ", ".join(f"{u['name']}: {_out_label(u['outputs'][0], sv=True)}" for u in unis) or "inga"
    about = (f"Imported from the QLC+ workspace “{qxw.name}” (QLC+ {ws['version'] or '?'}): {len(devices)} of "
             f"{len(ws['fixtures'])} fixtures, {len(groups)} of {len(ws['groups'])} groups. Effects drive each "
             "fixture's dimmer, colour, colour wheel and shutter; pan, tilt, gobos and the other attributes hold the "
             "values the QLC+ definitions give (set them in Outputs › Patch), and fog channels are held at no fog. "
             "Positions are placeholders: the workspace has none, so the fixtures hang on made-up trusses by type "
             "(front: colour changers and LED bars; middle: generic dimmer channels; back: moving heads and effects; "
             "groups named floor: the floor). Move them in Mapping. " + held_en + "Universes: " + outs
             + (f" (QLC+ used {iface['name']}, serial {iface['serial']})" if iface.get("serial") else "")
             + "; no output has an address or port, so nothing is sent until one is set in Outputs. Not imported: "
             + (f"{left} fixture{'s' if left != 1 else ''} (see the import's summary), and " if left else "")
             + f"{nfun} QLC+ functions (scenes, chasers, EFX, collections, sequences).")
    about_sv = (f"Importerat från QLC+-arbetsytan ”{qxw.name}” (QLC+ {ws['version'] or '?'}): {len(devices)} av "
                f"{len(ws['fixtures'])} armaturer, {len(groups)} av {len(ws['groups'])} grupper. Effekterna styr varje "
                "armaturs dimmer, färg, färghjul och shutter; pan, tilt, gobos och övriga attribut håller de värden "
                "som QLC+-definitionerna anger (ändra dem i Utgångar › Patch), och rökkanaler hålls på ingen rök. "
                "Positionerna är platshållare: arbetsytan har inga, så armaturerna hänger på påhittade traverser efter "
                "typ (fram: färgväxlare och LED-ramper; mitten: generiska dimmerkanaler; bak: moving heads och "
                "effekter; grupper som heter golv/floor: golvet). Flytta dem i Placering. " + held_sv + "Universum: "
                + outs_sv
                + (f" (QLC+ använde {iface['name']}, serienummer {iface['serial']})" if iface.get("serial") else "")
                + "; ingen utgång har en adress eller port, så inget skickas förrän en anges i Utgångar. Inte "
                "importerat: "
                + (f"{left} armatur{'er' if left != 1 else ''} (se importens sammanfattning), och " if left else "")
                + f"{nfun} QLC+-funktioner (scener, chasers, EFX, collections, sekvenser).")
    stamp = (now or datetime.datetime.now()).strftime("%Y-%m-%dT%H:%M:%S")
    doc = {"format": FORMAT, "version": VERSION, "name": clean_name(title, "QLC+ import"), "exported": stamp,
           "devices": devices, "layout": layout, "groups": groups,
           **({"fixtures": list(profiles.values())} if profiles else {}),
           **({"universes": unis} if unis else {}),
           "about": about, "about_sv": about_sv,
           "qlcplus": {"workspace": qxw.name, "qlc_version": ws["version"], "converted": stamp,
                       "positions": "placeholders", "output": iface,
                       "universes": [{"qlc_universe": u["qlc_universe"], "id": u["id"], "interface": u["interface"]}
                                     for u in summary["universes"]],
                       "skipped": [s["fixture"] for s in summary["skipped"]],
                       "groups_skipped": [s["group"] for s in summary["groups_skipped"]],
                       "functions": summary["functions"], "channel_groups": ws["channel_groups"]}}
    size = len(json.dumps(list(profiles.values()), ensure_ascii=False).encode("utf-8"))
    for pr in profiles.values():
        one = len(_profile_sig(pr["channels"]))
        if one > MAX_PROFILE_JSON:
            summary["warnings"].append(f"the profile {pr['id']} is {one // 1024} kB, over the {MAX_PROFILE_JSON // 1024} "
                                       "kB a profile may be: the import will be refused")
    if size > MAX_PROFILES_JSON:
        summary["warnings"].append(f"the profiles are {size // 1024} kB, over the {MAX_PROFILES_JSON // 1024} kB a "
                                   "project holds: the import will be refused")
    summary["output"] = iface
    summary["room"] = layout["room"]
    return doc, summary


def _profile_sig(chs):
    """The text whose length outputs.MAX_PROFILE_JSON limits (outputs.profile_sig)."""
    return _outputs.profile_sig(chs)


def _roles(chs):
    """(what follows the effects, what is held) of a profile's channels, for the summary."""
    drives, holds = [], []
    mixes = any(isinstance(c, str) and c.split(":")[-1] in COLOURS for c in chs)
    for c in chs:
        if isinstance(c, str):
            drives.append(c)
        elif "attr" in c and not c.get("fine"):
            held = c["attr"] not in DRIVEN or (c["attr"] == "color_wheel" and mixes)
            (holds if held else drives).append(c["attr"] + (f" {c['home']}" if held and "home" in c else ""))
        elif "fixed" in c:
            holds.append(f"{c.get('name', 'channel')} {c['fixed']}")
    return drives, holds


def _out_label(o, sv=False):
    if o["protocol"] == "usbdmx":
        return "USB DMX" + (" (ingen port)" if sv else " (no port)")
    lab = {"artnet": "Art-Net", "sacn": "sACN"}[o["protocol"]]
    return f"{lab} {o['universe']}" + (" (ingen adress)" if sv else " (no address)")


def _interface(out):
    """QLC+'s output of a universe -> what Lightshaders can use of it."""
    if not out:
        return {"plugin": None}
    uid = out["uid"]
    if out["plugin"] in NET_PLUGINS:             # (its UID is the address of a network card on QLC+'s computer)
        return {"plugin": out["plugin"], "name": out["plugin"], "line": out["line"], "serial": None}
    m = re.search(r"\(S/N:\s*([A-Za-z0-9]{1,16})\)", uid)
    iface = {"plugin": out["plugin"], "name": re.sub(r"\s*\(S/N:.*\)\s*$", "", uid).strip() or uid, "line": out["line"],
             "serial": m[1] if m else None}
    if out["plugin"] == "DMX USB":                # QLC+'s FTDI plugin: Open DMX unless it is an Enttec Pro-type widget
        iface["kind"] = "enttec" if re.search(r"(?i)pro|ultradmx|usb-dmx512", uid) else "opendmx"
    return iface


def _row(ptype, fid, floor_ids):
    if fid in floor_ids or ptype in FLOOR_TYPES:
        return "floor"
    if ptype == "Generic":
        return "middle"
    if ptype in FRONT_TYPES:
        return "front"
    return "back"


def placeholder_layout(placed, floor_ids):
    """Each fixture a short line (its cells) on a placeholder row, in address order, centred in the room."""
    rows = {}
    for dev, ptype, fid in placed:
        rows.setdefault(_row(ptype, fid, floor_ids), []).append(dev)
    lens = {r: [max(0.2, CELL * dev["strips"][0]) for dev in devs] for r, devs in rows.items()}
    span = {r: sum(max(SLOT, l + 0.3) for l in ls) for r, ls in lens.items()}
    width = round(max([8.0] + [s + 2.0 for s in span.values()]), 1)
    tubes = []
    for r in ("front", "middle", "back", "floor"):
        if r not in rows:
            continue
        label, y, z = ROWS[r]
        x = (width - span[r]) / 2
        for dev, ln in zip(rows[r], lens[r]):
            slot = max(SLOT, ln + 0.3)
            cx = x + slot / 2
            tubes.append({"mac": dev["mac"], "output": 1, "leds": dev["strips"][0], "placeholder": label,
                          "shape": {"kind": "line", "a": [round(cx - ln / 2, 3), y, z], "b": [round(cx + ln / 2, 3), y, z]},
                          **({"mount": {"tip": 180}} if r == "floor" and dev["strips"][0] == 1 else {})})
            x += slot
    return {"units": "m", "axes": "x along the room, y across it, z below the ceiling (down = positive)",
            "placeholder": True,
            "note": "Placeholder positions: the QLC+ workspace has none. Rows by fixture type; move them in Mapping.",
            "room": {"size": [width, ROOM_DEPTH], "height": ROOM_HEIGHT}, "tubes": tubes}, width


# ------------------------------------------------------------------ command line ----
def print_summary(s, out=None):
    w = (out or sys.stdout).write
    w(f"QLC+ workspace: {s['workspace']} (QLC+ {s['qlc_version']})\n")
    w(f"Fixtures: {len(s['imported'])} of {s['fixtures_in_file']} imported\n")
    for x in s["imported"]:
        w(f"  + {x['fixture']} -> {x['profile']}, {x['channels']} ch" + (f", {x['cells']} cells" if x["cells"] > 1 else "")
          + "\n")
        w(f"      drives: {', '.join(x['drives']) or 'nothing'}" + (f"; holds: {', '.join(x['holds'])}" if x["holds"]
                                                                     else "") + "\n")
        for r in x.get("remarks", []):
            w(f"      ! {r}\n")
    for x in s["skipped"]:
        w(f"  - {x['fixture']}: {x['why']}\n")
    w(f"Profiles: {len(s['profiles'])} ({sum(1 for p in s['profiles'] if p['id'].startswith('c-'))} custom), "
      "what each channel does and why\n")
    for p in s["profiles"]:
        w(f"  {p['id']}: {p['name']}, {p['channels']} ch" + (f", {p['cells']} cells" if p["cells"] > 1 else "") + "\n")
        for n in p["notes"]:
            w(f"      {n}\n")
    w(f"Groups: {len(s['groups'])} imported\n")
    for g in s["groups"]:
        w(f"  + {g['group']}: {g['members']} member{'s' if g['members'] != 1 else ''}"
          + (f" ({g['left_out']} fixture{'s' if g['left_out'] != 1 else ''} left out)" if g["left_out"] else "") + "\n")
    for g in s["groups_skipped"]:
        w(f"  - {g['group']}: {g['why']}\n")
    w(f"Universes: {len(s['universes'])}\n")
    for u in s["universes"]:
        i = u["interface"]
        w(f"  {u['id']} {u['name']} (QLC+ universe {u['qlc_universe']}): {_out_label(u['output'])}, inert"
          + (f"; QLC+ used {i.get('plugin')} {i.get('name') or ''}" + (f" serial {i['serial']}" if i.get("serial") else "")
             if i.get("plugin") else "; QLC+ had no output for it") + "\n")
    w("Not imported: " + ", ".join(f"{n} {t}" for t, n in s["functions"].items())
      + f", {s['channel_groups']} channel groups, the virtual console ({s['virtual_console_items']} widgets)\n")
    for x in s["warnings"]:
        w(f"Warning: {x}\n")
    w(f"Room (placeholder): {s['room']['size'][0]} x {s['room']['size'][1]} m, {s['room']['height']} m high\n")


def main(argv=None):
    ap = argparse.ArgumentParser(description="A QLC+ workspace (.qxw) as a Lightshaders project file (.roomlights).")
    ap.add_argument("workspace")
    ap.add_argument("-o", "--out", help="the .roomlights file to write (default: next to the workspace)")
    ap.add_argument("--name", help="the project's name (default: the workspace's, with \"placeholder positions\")")
    ap.add_argument("--fixtures", action="append", default=[], help="a folder of .qxf definitions (searched first)")
    ap.add_argument("--summary-json", help="also write the summary as JSON to this file")
    a = ap.parse_args(argv)
    for stream in (sys.stdout, sys.stderr):      # (a console that can't show a character gets a ? for it)
        try:
            stream.reconfigure(errors="replace")
        except (AttributeError, ValueError):
            pass
    try:
        doc, summary = convert(a.workspace, [Path(p) for p in a.fixtures], a.name)
    except QxwError as e:
        print(f"qxw_import: {e}", file=sys.stderr)
        return 1
    out = Path(a.out) if a.out else Path(a.workspace).with_suffix(".roomlights")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding="utf-8")
    if a.summary_json:
        Path(a.summary_json).write_text(json.dumps(summary, ensure_ascii=False, indent=1), encoding="utf-8")
    print_summary(summary)
    print(f"Wrote {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
