"""Projects: one room or venue each - its light devices, where their LEDs hang, its effects and settings.

The office is a project without moving a file: its data stays where it always was (devices.json,
mapping/layout.json, fx.json, mapping/sensors.json, the settings in state.json) and this store only ever
*reads* those (office groups are the exception: a new file of their own, mapping/groups.json). Every other project is a folder under projects/<id>/ holding the same kinds of files, so the
engine can run any project with the same code it runs the office with:

    projects/<id>/project.json   {"format": "roomlights.project", "version": 1, "name", "created", ...}
    projects/<id>/devices.json   the adopted devices (discovery.Registry's format); virtual ones have
                                 "virtual": true and an id ("v-...") in place of a MAC, and no address
    projects/<id>/layout.json    where each strip's LEDs hang (mapping/layout.json's format; drawn tubes
                                 carry a shape and "mac"/"output", see shapes.py and match_tubes)
    projects/<id>/groups.json    named parts of the room (the office: mapping/groups.json, its own file)
    projects/<id>/fx.json        its effects library and music pool (fx.FXStore's format)
    projects/<id>/settings.json  place, electricity area, night
    projects/<id>/sensors.json   where sensors stand (people.py's format), optional (the office:
                                 mapping/sensors.json, written only when its pose is saved in Inputs)
    projects/<id>/controls.json  named controls: MIDI or on-screen faders and buttons (the office:
                                 mapping/controls.json, a file of its own, only once a control is made)
    projects/<id>/shows.json     its shows: clips on tracks and cues (timeline.py; the office:
                                 mapping/shows.json, only once an office show is saved, deleted when emptied)
    projects/<id>/outputs.json   OSC targets, cue messages, power switches and budgets (outputs.py; the
                                 office: mapping/outputs.json, only once one is saved, deleted when emptied)
    projects/<id>/fixtures.json  its own DMX fixture profiles (outputs.py; the office: mapping/fixtures.json, only
                                 once one is made, deleted when the last goes)
    projects/<id>/universes.json the DMX universes its fixtures are patched into, each sent to 1-4 outputs
                                 (outputs.py; the office: mapping/universes.json, only while there are some)

Art-Net and sACN controllers are devices too ("protocol" and an id "n-..." in place of a MAC), and so are DMX fixtures
("fixture", a "universe" id and a first "channel"). They are the one thing this store writes in the office's
devices.json, and only when someone adds, changes or removes one. Fixtures written by phases 9-13 (their own protocol,
address and universe number) are moved to universes.json once, when the project is read (Store._migrate), with the old
devices.json kept as devices.pre-14a.json; a project without such fixtures (the office) is never written.

A project's export is one JSON document with all of that (a ".roomlights" file); importing one always
makes a new project. See docs/projects.md.
"""

import copy
import errno
import hashlib
import ipaddress
import json
import math
import os
import re
import shutil
import threading
import time
import unicodedata
import uuid
from pathlib import Path

import numpy as np

import paths
import strobe

FORMAT = "roomlights.project"
VERSION = 1
OFFICE = "office"
OFFICE_NAME = "Our office"
RESERVED = {OFFICE, "active", "import"}
ID_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?\Z")
MAX_IMPORT = 5 * 1024 * 1024                     # bytes (a 20,000-LED project is about 1 MB)
MAX_EXTRA = 256 * 1024                           # bytes: sensors and fields from newer versions, together
MAX_NAME = 60
MAX_DEVICES = 64                                 # WLED, virtual devices and pixel controllers ...
MAX_FIXTURES = 512                               # ... and DMX fixtures, counted apart
MAX_STRIPS = 8                                   # per device
MAX_STRIPS_TOTAL = 128                           # per project (keeps previews and the render loop light)
MAX_LEDS_STRIP = 2000
MAX_NET_STRIPS, MAX_NET_LEDS = 64, 4096          # the same two for an Art-Net or sACN controller
MAX_LEDS = 20000                                 # per project
MAX_FX = 500
MAX_DEPTH = 64                                   # nesting levels in a project file
LED_SPACING = 1 / 60                             # m: unmapped strips are drawn as straight lines at 60 LEDs/m
DEFAULT_SETTINGS = {"location": {"name": "Stockholm", "lat": 59.33, "lon": 18.07}, "price_area": "SE3",
                    "night": {"on": True, "start": "22:00", "end": "08:00"}}
EFFECT_SOURCES = ("album", "fixed", "weather", "aurora", "price", "daylight")     # fx.SOURCES
SECTIONS = ("devices", "layout", "fx", "settings", "sensors", "groups", "controls", "shows", "outputs", "fixtures",
            "inputs", "hands", "projection", "universes", "looks")
MAX_GROUPS = 64
MAX_MEMBERS = 512                                # per project, all groups together
GROUP_ID_RE = re.compile(r"^(?!\.+\Z)[A-Za-z0-9_.:-]{1,60}\Z")     # graph.py's "group" param type
DEVICE_ID_RE = re.compile(r"^[0-9a-zA-Z:-]{1,40}\Z")
GROUP_COLORS = ("#ff8a3d", "#3dc6ff", "#b6ff3d", "#ff3d9a", "#ffd23d", "#9a7dff", "#3dffb0", "#ff5e5e")
META_KEYS = ("format", "version", "name", "created", "exported", "example")
MAX_CONTROLS = 64
MAX_CONTROLS_JSON = 64 * 1024                    # bytes: a project's controls, unknown keys included
CONTROL_ID_RE = re.compile(r"^(?!\.+\Z)[A-Za-z0-9_.:-]{1,60}\Z")    # graph.py's "control" param type
FX_ID_RE = re.compile(r"^(?!\.+\Z)[A-Za-z0-9_.:-]{1,60}\Z")
MAX_SENSORS = 8
MAX_SENSORS_JSON = 16 * 1024
SENSOR_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,24}\Z")
SENSOR_KEYS = ("x", "y", "yaw", "look_at", "mirror")
DEVICE_KEYS = ("mac", "name", "strips", "ip", "virtual")
SLOT_ACTIONS = ("slot_go", "slot_back", "slot_stop", "slot_flash")     # ... or a cue list or look (playback.py): place 1 to 8
PAGE_ACTIONS = ("page_next", "page_prev", "page_to")       # ... or the page those places are on
SHOW_ACTIONS = ("show_go", "show_back", "show_stop")      # button actions that step the show on the lights
TAP_ACTIONS = ("tap", "tap_half", "tap_double", "tap_listen")      # ... or the tapped tempo (tap.py)


class Conflict(ValueError):
    """Saved by someone else since it was read; rev: what is saved now."""

    def __init__(self, text, rev):
        super().__init__(text)
        self.rev = rev


class ProjectError(ValueError):
    """Something about a project the user can fix (a readable message, a 400 for the API)."""


class InUse(ProjectError):
    """It can't go: others use it (a universe with fixtures in it; a 409 for the API)."""


class Changed(ProjectError):
    """Somebody else saved it since it was read."""


class NotFound(ProjectError):
    """What it names isn't there (a universe; a 404 for the API)."""


_BROKEN = object()                               # _read's default when "missing" and "broken" must differ


def _bad_constant(name):
    raise ValueError(name)


def _read(path, default):
    """A JSON file, or default if it's missing or broken (NaN/Infinity typed in by hand count as broken). A byte order
    mark, which some Windows editors write, is no part of it."""
    try:
        return json.loads(Path(path).read_text(encoding="utf-8-sig"), parse_constant=_bad_constant)
    except (OSError, ValueError, RecursionError):
        return default


_LOCKED = object()                               # _read_file: the file is there, but can't be read now
_UNREAD = {}                                     # path -> a new object each time _read_file gave _LOCKED for it (unread)


def _read_file(path, default=None):
    """_read, but it says why there is nothing: default if the file isn't there, _BROKEN if it isn't JSON, _LOCKED if it
    can't be read now (held open by a virus scanner or a backup, or being replaced by a save: tried three times). A
    locked file must never be taken for an empty one, nor be remembered as one."""
    for k in range(3):
        try:
            return json.loads(Path(path).read_text(encoding="utf-8-sig"), parse_constant=_bad_constant)
        except FileNotFoundError:
            return default
        except (ValueError, RecursionError):
            return _BROKEN
        except OSError:
            if k < 2:
                time.sleep(0.02)
    _UNREAD[str(path)] = object()
    return _LOCKED


def unread(paths):
    """A token that changes each time devices.json, fixtures.json, universes.json or layout.json of a project couldn't be read
    (_LOCKED). The same before and after a read: what was read is what the files hold. Else it may be older: whoever
    keeps it reads again."""
    return tuple(_UNREAD.get(str(paths[k])) for k in ("devices", "fixtures", "universes", "layout"))


def _as(value, kind, default):
    return value if isinstance(value, kind) else default


def _stamp(path):
    """(mtime, size, file id) of a file, or None if it isn't there: what a cache of it is keyed by (a file
    replaced, as every save here does, gets a new id even within one clock tick)."""
    try:
        st = os.stat(path)
    except OSError:
        return None
    return (st.st_mtime_ns, st.st_size, st.st_ino)


def _replace(tmp, path):
    """os.replace, tried for up to 0.1 s: on Windows it fails while anyone (this server too) reads the old file."""
    for k in range(6):
        try:
            return os.replace(tmp, path)
        except PermissionError:
            if k == 5:
                raise
            time.sleep(0.02)


def _write_text(path, text):
    """Write text atomically (like _write)."""
    path = Path(path)
    tmp = path.with_name(path.name + ".tmp")
    try:
        tmp.write_bytes(text.encode("utf-8"))
        _replace(tmp, path)
    except UnicodeEncodeError:
        tmp.unlink(missing_ok=True)
        raise ProjectError("That holds something that can't be saved (broken text).") from None
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise


BIG_FILE = 1024 * 1024                           # bytes: a file this big is written without indents (see _write)


def _write(path, data):
    """Write a JSON file atomically (a crash mid-write never leaves half a file). Only strict JSON: no NaN
    or Infinity, no broken text. Indented, unless it is over BIG_FILE (512 fixtures of a big profile: Python's
    indented encoder takes seconds for 16 MB, the compact one a fraction of that)."""
    path = Path(path)
    tmp = path.with_name(path.name + ".tmp")
    try:
        text = json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        if len(text) <= BIG_FILE:
            text = json.dumps(data, indent=1, ensure_ascii=False, allow_nan=False)
        tmp.write_bytes(text.encode("utf-8"))
        _replace(tmp, path)
    except (ValueError, UnicodeEncodeError):
        tmp.unlink(missing_ok=True)
        raise ProjectError("That holds something that can't be saved (broken text or a number that isn't finite).") from None
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise


_JSON_STR = re.compile(r'"(?:[^"\\]|\\.)*"')
_DIGITS = str.maketrans("012345678E", "999999999e")   # (then a long number is a run of 9s: str.find, not a regex)
_SURROGATE = re.compile(r"\\u[dD][89a-fA-F]")
_BRACKETS = {ord(c): None for c in "0123456789-+.eE,:truefalsn \t\r\n"}


def check_text_fast(doc, raw):
    """check_text for a document parsed from the JSON text raw (a projection section: tens of thousands of numbers),
    from the text where it can be (regular expressions and numpy, not a walk over every value): the same errors."""
    if _SURROGATE.search(raw):
        return check_text(doc)                     # (the error, worded as check_text words it)
    bare = _JSON_STR.sub('""', raw)
    dig = bare.translate(_DIGITS)
    if "9" * 19 in dig or "e999" in dig or "e+999" in dig:
        return check_text(doc)
    br = bare.translate(_BRACKETS)
    if br:
        a = np.frombuffer(br.encode("ascii", "replace"), np.uint8)
        steps = (a == 91).astype(np.int32) + (a == 123) - (a == 93) - (a == 125)
        if int(np.cumsum(steps).max()) > MAX_DEPTH + 1:
            return check_text(doc)
    return doc


def check_text(doc):
    """Strict JSON only: a value a JSON file can hold (no NaN/Infinity, no lone surrogates in text, not
    nested deeper than MAX_DEPTH)."""
    stack = [(doc, 0)]
    while stack:
        v, depth = stack.pop()
        if depth > MAX_DEPTH:
            raise ProjectError(f"The file is nested too deeply (at most {MAX_DEPTH} levels).")
        if isinstance(v, dict):
            stack.extend((k, depth + 1) for k in v)
            stack.extend((x, depth + 1) for x in v.values())
        elif isinstance(v, list):
            stack.extend((x, depth + 1) for x in v)
        elif isinstance(v, float) and not math.isfinite(v):
            raise ProjectError("The file has a number that is too big (or isn't finite).")
        elif isinstance(v, int) and not isinstance(v, bool) and not -10 ** 18 < v < 10 ** 18:
            raise ProjectError("The file has a number that is too big.")
        elif isinstance(v, str):
            try:
                v.encode("utf-8")
            except UnicodeEncodeError:
                raise ProjectError("The file has broken text in it.") from None
    return doc


def mended(doc):
    """The same with what a JSON file can't hold taken out (check_text's rules, by hand or from before they were asked for): broken
    characters go, a number that isn't finite is None. What is sound stays the very same object."""
    try:
        return check_text(doc)
    except ProjectError:
        pass
    if isinstance(doc, dict):
        return {mended(k): mended(v) for k, v in doc.items()}
    if isinstance(doc, list):
        return [mended(v) for v in doc]
    if isinstance(doc, str):
        return doc.encode("utf-8", "ignore").decode("utf-8")
    return None if isinstance(doc, (int, float)) else doc


def clean_name(name):
    if not isinstance(name, str):
        raise ProjectError("The name must be text.")
    check_text(name)
    name = "".join(c for c in name if unicodedata.category(c) not in ("Cc", "Cf") or c in "\t\n")
    name = " ".join(name.split())
    if not name:
        raise ProjectError("Give it a name.")
    if len(name) > MAX_NAME:
        raise ProjectError(f"The name is too long (at most {MAX_NAME} characters).")
    return name


def slug(name):
    ascii_ = unicodedata.normalize("NFKD", str(name).lower()).encode("ascii", "ignore").decode()   # å -> a, é -> e
    s = re.sub(r"[^a-z0-9]+", "-", ascii_).strip("-")
    return (s[:40].strip("-") or "project")


# ------------------------------------------------------------------ validation ----
def _num(v, what, lo=None, hi=None):
    try:
        ok = not isinstance(v, bool) and isinstance(v, (int, float)) and math.isfinite(float(v))
    except OverflowError:
        ok = False
    if not ok:
        raise ProjectError(f"{what} must be a number.")
    if (lo is not None and v < lo) or (hi is not None and v > hi):
        raise ProjectError(f"{what} must be between {lo} and {hi}.")
    return v


def clean_strips(strips, what="strips", net=False):
    """net: an Art-Net or sACN controller's, which has other limits."""
    most, leds = (MAX_NET_STRIPS, MAX_NET_LEDS) if net else (MAX_STRIPS, MAX_LEDS_STRIP)
    if not isinstance(strips, list) or not strips:
        raise ProjectError(f"{what}: give at least one strip.")
    if len(strips) > most:
        raise ProjectError(f"{what}: at most {most} strips per device.")
    out = []
    for n in strips:
        if isinstance(n, bool) or not isinstance(n, int) or not 1 <= n <= leds:
            raise ProjectError(f"{what}: each strip needs 1 to {leds} LEDs.")
        out.append(n)
    return out


def is_network(d):
    """An Art-Net, sACN or USB DMX device or a DMX fixture (outputs.py), not a WLED device or a virtual one."""
    return isinstance(d, dict) and not d.get("virtual") and (
        d.get("protocol") in ("artnet", "sacn", "usbdmx") or (d.get("protocol") is None and d.get("fixture") is not None))


def _entry(d):
    return json.dumps(d, sort_keys=True, default=str)


def _profile_chosen(d):
    """A fixture whose profile changes: a QLC+ import's "choose_profile" mark (outputs.clean_qlcplus) goes."""
    note = d.get("qlcplus")
    if isinstance(note, dict) and "choose_profile" in note:
        note = {k: v for k, v in note.items() if k != "choose_profile"}
        d = {**d, "qlcplus": note} if note else {k: v for k, v in d.items() if k != "qlcplus"}
    return d


IMPORT_NOTES = 10                                  # an import's notes on fixtures that can't be used: then a count
IMPORT_NO_PROFILE = "its profile isn't in the file."   # (an import note; the API's own error stays NO_PROFILE)


class kept_broken:
    """For clean_devices: the broken fixtures (a file changed by hand) of a stored list, which a save may keep. The
    entries are only written out when a broken one is looked for (512 big fixtures: no 16 MB of JSON per save)."""

    def __init__(self, devices):
        self.devices, self._set = devices or (), None

    def __bool__(self):
        return bool(self.devices)

    def __contains__(self, entry):
        if self._set is None:
            self._set = {_entry(d) for d in self.devices if isinstance(d, dict)}
        return entry in self._set


def clean_devices(devices, keep_broken=False):
    """keep_broken: a fixture that doesn't check out (devices.json changed by hand) stays as it is instead of refusing
    the list: it sends nothing, and the Patch lists it as broken with the reason (outputs.fixture_error), to be
    re-addressed or deleted. True: any such fixture (a stored list, an import); a set from kept_broken: only those
    entries unchanged (an edit never makes a new one)."""
    if not isinstance(devices, list):
        raise ProjectError("devices must be a list.")
    if len(devices) > MAX_DEVICES + MAX_FIXTURES:
        raise ProjectError(f"At most {MAX_DEVICES} devices and {MAX_FIXTURES} DMX fixtures in a project.")
    out, seen, total = [], set(), 0
    for i, d in enumerate(devices):
        if not isinstance(d, dict):
            raise ProjectError(f"Device {i + 1} isn't an object.")
        key = d.get("mac")
        if not isinstance(key, str) or not DEVICE_ID_RE.fullmatch(key):
            raise ProjectError(f"Device {i + 1} needs an id (\"mac\").")
        if key in seen:
            raise ProjectError(f"Two devices have the id {key}.")
        seen.add(key)
        name = clean_name(d.get("name") or key)
        net = (d.get("protocol") is not None or d.get("fixture") is not None) and not d.get("virtual")
        strips = clean_strips(d.get("strips"), f"Device “{name}”", net)
        total += sum(strips)
        dev = {**{k: v for k, v in d.items() if k not in DEVICE_KEYS},     # fields from newer versions stay
               "mac": key, "name": name, "strips": strips}
        if d.get("virtual"):
            dev["virtual"] = True                  # no address: nothing is ever sent to it
        elif net:
            import outputs                         # (late: outputs imports projects)
            try:
                if not key.startswith("n-"):
                    raise ProjectError(f"Device “{name}”: an Art-Net or sACN controller's or a fixture's id starts with n-.")
                dev = {**{k: v for k, v in dev.items() if k not in outputs.NET_KEYS}, **outputs.clean_network(d, name, strips)}
            except (ProjectError, TypeError, KeyError, AttributeError, ValueError):
                if not (outputs.looks_like_fixture(d) and (keep_broken is True or (keep_broken and _entry(d) in keep_broken))):
                    raise
                dev = {**d, "mac": key, "name": name, "strips": strips}    # (broken: kept as it is, sends nothing)
        else:
            ip = d.get("ip")
            if ip is not None:
                try:                               # only addresses on a local network: never probe the internet
                    a = ipaddress.IPv4Address(ip) if isinstance(ip, str) else None
                    ok = bool(a and a.is_private and a not in ipaddress.IPv4Network("192.0.0.0/24") and not (a.is_loopback or a.is_link_local or a.is_multicast
                                                          or a.is_unspecified or a.is_reserved)
                              and a != ipaddress.IPv4Address("255.255.255.255") and not ip.endswith(".255"))
                except ValueError:
                    ok = False
                if not ok:
                    raise ProjectError(f"Device “{name}” has a strange address (a local network address is needed).")
            dev["ip"] = ip
        out.append(dev)
    if total > MAX_LEDS:
        raise ProjectError(f"Too many LEDs ({total}); a project can have at most {MAX_LEDS}.")
    fixtures = sum(1 for d in out if d.get("fixture") is not None)
    if fixtures > MAX_FIXTURES:
        raise ProjectError(f"At most {MAX_FIXTURES} DMX fixtures in a project.")
    if len(out) - fixtures > MAX_DEVICES:
        raise ProjectError(f"At most {MAX_DEVICES} devices in a project (DMX fixtures not counted).")
    if sum(len(d["strips"]) for d in out if d.get("fixture") is None) > MAX_STRIPS_TOTAL:
        raise ProjectError(f"Too many strips; a project can have at most {MAX_STRIPS_TOTAL} (DMX fixtures not counted).")
    return out


def _strip_sizes(devices):
    """{(mac, output): LEDs} for a device list (outputs count from 1)."""
    return {(d["mac"], j + 1): n for d in devices for j, n in enumerate(d["strips"])}


def clean_layout(layout, devices=None, strict=False):
    """A layout in the shape the engine reads: every tube has its LED positions (xyz). A drawn tube also has
    a shape (shapes.py), which is the source: its xyz is always computed from it. A tube with "mac" and
    "output" belongs to that strip (phase 3); one without is matched by order, as the office's is.
    With devices given (saving from Setup), keyed tubes must name one of their strips, and a drawn tube
    gets that strip's LED count. strict (the mapping itself is saved): a mount that isn't valid, or on a strip that isn't
    a DMX fixture, is refused; else (a file changed by hand, a fixture that became a strip) left out."""
    import shapes
    if layout is None:
        return {"units": "m", "tubes": []}
    if not isinstance(layout, dict) or not isinstance(layout.get("tubes", []), list):
        raise ProjectError("layout must be an object with a list of tubes.")
    sizes = _strip_sizes(devices) if devices is not None else None
    fixtures = {d["mac"] for d in devices if d.get("fixture") is not None} if devices is not None else None
    tubes, total, keys = [], 0, set()
    if len(layout.get("tubes", [])) > MAX_STRIPS_TOTAL + MAX_FIXTURES:
        raise ProjectError(f"The layout has too many tubes (at most {MAX_STRIPS_TOTAL + MAX_FIXTURES}).")
    for i, t in enumerate(layout.get("tubes", [])):
        what = f"Layout tube {i + 1}"
        if not isinstance(t, dict):
            raise ProjectError(f"{what} isn't an object.")
        out = {k: v for k, v in t.items() if k not in ("xyz", "shape", "mac", "output", "leds", "adjust", "mount")}
        key = None
        if "mac" in t:
            mac, o = t.get("mac"), t.get("output")
            if not isinstance(mac, str) or not DEVICE_ID_RE.fullmatch(mac):
                raise ProjectError(f"{what} names a strange device.")
            if isinstance(o, bool) or not isinstance(o, int) or not 1 <= o <= MAX_NET_STRIPS:
                raise ProjectError(f"{what}: output must be 1 to {MAX_NET_STRIPS}.")
            key = (mac, o)
            if key in keys:
                raise ProjectError(f"{what}: that strip is mapped twice.")
            keys.add(key)
            if sizes is not None and key not in sizes:
                raise ProjectError(f"{what} is for a strip this project doesn't have.")
            out.update(mac=mac, output=o)
        elif "output" in t:
            out["output"] = t["output"]
        if t.get("mount") is not None:                  # (how a DMX fixture hangs: fixture_view.py)
            import fixture_view
            try:
                mount = fixture_view.clean_mount(t["mount"], what)
                if mount and fixtures is not None and key and key[0] not in fixtures:
                    raise ProjectError(f"{what}: only a DMX fixture has a mount.")
            except ProjectError:
                if strict:
                    raise
                mount = None
            if mount:
                out["mount"] = mount
        if t.get("shape") is not None:
            try:
                shape = shapes.clean(t["shape"])
            except shapes.ShapeError as e:
                raise ProjectError(f"{what}: {e}") from None
            n = sizes[key] if (sizes is not None and key) else t.get("leds")
            if n is None and isinstance(t.get("xyz"), list):
                n = len(t["xyz"])
            if isinstance(n, bool) or not isinstance(n, int) or not 1 <= n <= MAX_NET_LEDS:
                raise ProjectError(f"{what}: give its LED count (1 to {MAX_NET_LEDS}).")
            xyz = np.asarray(shapes.points(shape, n, MAX_NET_LEDS), float)
            out["shape"] = shape
            if t.get("adjust") is not None:
                raise ProjectError(f"{what}: a drawn tube moves by its shape; adjust is only for scanned tubes.")
        else:
            if not isinstance(t.get("xyz"), list):
                raise ProjectError(f"{what} needs its LED positions (xyz) or a shape.")
            if len(t["xyz"]) > MAX_NET_LEDS:
                raise ProjectError(f"{what} has too many LEDs.")
            if not all(isinstance(p_, list) and len(p_) == 3 and all(isinstance(c, (int, float)) and not isinstance(c, bool)
                                                                for c in p_) for p_ in t["xyz"]):
                raise ProjectError(f"{what}: positions must be [x, y, z] numbers.")
            try:
                xyz = np.asarray(t["xyz"], dtype=float)
            except (TypeError, ValueError, OverflowError):
                raise ProjectError(f"{what}: positions must be [x, y, z] numbers.") from None
            if sizes is not None and key and len(xyz) != sizes[key]:
                raise ProjectError(f"{what} has {len(xyz)} positions but its strip has {sizes[key]} LEDs.")
            try:                                    # a small correction of the scan (shapes.py), checked, never applied here
                adj = shapes.clean_adjust(t.get("adjust"))
            except shapes.ShapeError as e:
                raise ProjectError(f"{what}: {e}") from None
            if adj:
                out["adjust"] = adj
                if xyz.ndim == 2 and xyz.shape[1:] == (3,) and np.isfinite(xyz).all()                         and np.abs(shapes.adjusted(xyz, adj)).max(initial=0) > 1000:
                    raise ProjectError(f"{what}: positions must be [x, y, z] in metres.")
        if xyz.ndim != 2 or xyz.shape[1] != 3 or not len(xyz) or not np.isfinite(xyz).all() or np.abs(xyz).max(initial=0) > 1000:
            raise ProjectError(f"{what}: its shape reaches more than 1000 m from the origin." if "shape" in out
                               else f"{what}: positions must be [x, y, z] in metres.")
        total += len(xyz)
        if total > MAX_LEDS:
            raise ProjectError(f"The layout has too many LEDs (at most {MAX_LEDS}).")
        tubes.append({**out, "leds": len(xyz), "xyz": xyz.round(4).tolist()})
    res = {**{k: v for k, v in layout.items() if k not in ("tubes", "room")}, "tubes": tubes}
    room = layout.get("room")
    if room is not None:
        if not isinstance(room, dict):
            raise ProjectError("The room must be an object.")
        size = room.get("size")
        if size is None and "width" in room and "depth" in room:      # phase 2's Demo room wrote it this way
            size = [room.get("width"), room.get("depth")]
        if not isinstance(size, list) or len(size) != 2:
            raise ProjectError("The room's size must be [width, depth] in metres.")
        res["room"] = {"size": [round(float(_num(v, "The room's size", 0.1, 1000)), 3) for v in size]}
        if room.get("height") is not None:
            res["room"]["height"] = round(float(_num(room["height"], "The room's height", 0.1, 100)), 3)
    if "limits" in layout:                              # (areas off limits: limits.py)
        import limits
        res["limits"] = limits.clean_areas(layout["limits"], lenient=not strict)
        if not res["limits"]:
            del res["limits"]
    if "scenery" in layout:                             # (what the 3D view draws besides the lights: scenery.py)
        import scenery
        res["scenery"] = scenery.clean(layout["scenery"])
        if not res["scenery"]:
            del res["scenery"]
    return res


def _with_areas(clean, raw):
    """clean (clean_layout's), with the areas that are off limits as they are in raw if some of them can't be read: only a save in
    Setup > Off limits takes those out. Until then no moving head gives light."""
    import limits
    was = raw.get("limits") if isinstance(raw, dict) else None
    return {**clean, "limits": was} if limits.unread(was) else clean


def clean_groups(groups, devices=None):
    """Named parts of the room: [{"id", "name", "color", "members": [{"mac", "output", "from"?, "to"?}]}].
    A member is a whole strip, or its LEDs from..to (to not included). With devices given (saving from
    Setup, an import), members must name strips the project has, within their LEDs."""
    if groups is None:
        return []
    if not isinstance(groups, list):
        raise ProjectError("groups must be a list.")
    if len(groups) > MAX_GROUPS:
        raise ProjectError(f"At most {MAX_GROUPS} groups in a project.")
    sizes = _strip_sizes(devices) if devices is not None else None
    out, ids, names, members = [], set(), set(), 0
    for i, g in enumerate(groups):
        if not isinstance(g, dict):
            raise ProjectError(f"Group {i + 1} isn't an object.")
        gid = g.get("id")
        if not isinstance(gid, str) or not GROUP_ID_RE.fullmatch(gid):
            raise ProjectError(f"Group {i + 1} needs an id (letters, digits, - _ . :).")
        if gid in ids:
            raise ProjectError(f"Two groups have the id {gid}.")
        ids.add(gid)
        name = clean_name(g.get("name") or gid)
        if name.lower() in names:
            raise ProjectError(f"Two groups are called “{name}”.")
        names.add(name.lower())
        color = g.get("color")
        if not (isinstance(color, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", color)):
            color = GROUP_COLORS[i % len(GROUP_COLORS)]
        ms = g.get("members", [])
        if not isinstance(ms, list):
            raise ProjectError(f"Group “{name}”: members must be a list.")
        members += len(ms)
        if members > MAX_MEMBERS:
            raise ProjectError(f"Too many group members (at most {MAX_MEMBERS} in a project).")
        clean, spans = [], {}
        for m in ms:
            if not isinstance(m, dict):
                raise ProjectError(f"Group “{name}” has a member that isn't an object.")
            mac, o = m.get("mac"), m.get("output", 1)
            if not isinstance(mac, str) or not DEVICE_ID_RE.fullmatch(mac):
                raise ProjectError(f"Group “{name}” names a strange device.")
            if isinstance(o, bool) or not isinstance(o, int) or not 1 <= o <= MAX_NET_STRIPS:
                raise ProjectError(f"Group “{name}”: output must be 1 to {MAX_NET_STRIPS}.")
            n = sizes.get((mac, o)) if sizes is not None else None
            if sizes is not None and n is None:
                raise ProjectError(f"Group “{name}” has a strip this project doesn't have.")
            cm = {"mac": mac, "output": o}
            lo, hi = 0, n if n is not None else MAX_NET_LEDS
            if m.get("from") is not None or m.get("to") is not None:
                lo, hi = m.get("from", 0), m.get("to", n if n is not None else MAX_NET_LEDS)
                for v in (lo, hi):
                    if isinstance(v, bool) or not isinstance(v, int):
                        raise ProjectError(f"Group “{name}”: from and to must be LED numbers.")
                limit = n if n is not None else MAX_NET_LEDS
                if not 0 <= lo < hi <= limit:
                    raise ProjectError(f"Group “{name}”: LEDs {lo}-{hi} don't fit the strip (0-{limit}).")
                cm.update({"from": lo, "to": hi})
            for a, b in spans.get((mac, o), []):
                if lo < b and a < hi:
                    raise ProjectError(f"Group “{name}” has the same LEDs twice.")
            spans.setdefault((mac, o), []).append((lo, hi))
            clean.append(cm)
        out.append({**{k: v for k, v in g.items() if k not in ("id", "name", "color", "members")},
                    "id": gid, "name": name, "color": color.lower(), "members": clean})
    return out


def prune_groups(groups, devices):
    """Groups kept in step with the devices as they are now: members of strips that are gone are dropped and
    ranges are cut to the strip's LEDs (devices can change outside Setup: Settings, or a controller reporting
    new LED counts). Entries that make no sense are dropped too; the rest is validated by clean_groups."""
    sizes = _strip_sizes(devices)
    out = []
    for g in groups if isinstance(groups, list) else []:
        if not isinstance(g, dict):
            continue
        ms = []
        for m in g.get("members") if isinstance(g.get("members"), list) else []:
            if not isinstance(m, dict):
                continue
            o = m.get("output", 1)
            n = sizes.get((m.get("mac"), o)) if isinstance(o, int) and not isinstance(o, bool) and isinstance(m.get("mac"), str) else None
            if n is None:
                continue
            if m.get("from") is not None or m.get("to") is not None:
                lo, hi = m.get("from", 0), m.get("to", n)
                if not (isinstance(lo, int) and isinstance(hi, int)) or isinstance(lo, bool) or isinstance(hi, bool):
                    continue
                lo, hi = max(0, lo), min(hi, n)
                if lo >= hi:
                    continue
                m = {**m, "from": lo, "to": hi}
            ms.append(m)
        out.append({**g, "members": ms})
    return out


def group_masks(devices, groups):
    """{group id: [mask or None per strip, show order]}: 1.0 for a strip's LEDs in the group (graph.py reads
    these from scenes.ROOM["groups"]). None if there are no groups. Members of strips the project doesn't
    have (any more) are ignored."""
    if not groups:
        return None
    strips = [(d["mac"], j + 1, n) for d in devices for j, n in enumerate(d["strips"])]
    out = {}
    for g in groups:
        masks = []
        for mac, o, n in strips:
            m = None
            for mem in g.get("members", []):
                if mem.get("mac") == mac and mem.get("output", 1) == o:
                    if m is None:
                        m = np.zeros(n, np.float32)
                    m[max(0, min(n, mem.get("from", 0))):max(0, min(n, mem.get("to", n)))] = 1.0
            masks.append(m)
        out[g["id"]] = masks
    return out


def builtin_fx_ids():
    """The ids of the effects every library has (fx.FXStore.builtins): the scenes and the live data modes."""
    from scenes import SCENE_INFO
    from fx import AMBIENT
    return set(SCENE_INFO) | {f"live-{a}" for a in AMBIENT}


def _control_bind(b, what):
    if b is None:
        return None
    if not isinstance(b, dict):
        raise ProjectError(f"{what}: bind must be an object or null.")
    src = b.get("source")
    if src == "midi":
        dev = b.get("device")
        if dev is not None:
            if not isinstance(dev, str) or not dev.strip() or len(dev) > 64:
                raise ProjectError(f"{what}: the MIDI device must be a name (at most 64 characters) or null for any.")
            check_text(dev)
            dev = "".join(c for c in dev if unicodedata.category(c) not in ("Cc", "Cf"))
        ch = b.get("channel")
        if ch is not None and (isinstance(ch, bool) or not isinstance(ch, int) or not 1 <= ch <= 16):
            raise ProjectError(f"{what}: the MIDI channel must be 1 to 16 (or null for any).")
        if b.get("type") not in ("cc", "note"):
            raise ProjectError(f"{what}: the MIDI type must be \"cc\" or \"note\".")
        n = b.get("number")
        if isinstance(n, bool) or not isinstance(n, int) or not 0 <= n <= 127:
            raise ProjectError(f"{what}: the MIDI number must be 0 to 127.")
        return {"source": "midi", "device": dev, "channel": ch, "type": b["type"], "number": n}
    if src == "screen":
        if b.get("type") not in ("fader", "pad"):
            raise ProjectError(f"{what}: an on-screen control is a \"fader\" or a \"pad\".")
        n = b.get("number")
        if isinstance(n, bool) or not isinstance(n, int) or not 0 <= n <= 7:
            raise ProjectError(f"{what}: the on-screen fader or pad number must be 0 to 7.")
        return {"source": "screen", "type": b["type"], "number": n}
    if src in ("osc", "dmx") or (src is None and ("osc" in b or "dmx" in b)):
        return _net_bind(b, what)
    if src == "hand":
        return _hand_bind(b, what)
    raise ProjectError(f"{what}: bind needs \"source\": \"midi\", \"screen\", \"osc\", \"dmx\" or \"hand\".")


HAND_WHAT = ("x", "y", "size", "pinch", "open", "angle", "gesture", "click")


def _hand_bind(b, what):
    """(hands.py, phase 11) {"source": "hand", "what": x | y | size | pinch | open | angle | gesture | click, "gesture":
    name (for gesture), "hand": any | left | right, "lo": 0..1, "hi": 0..1, "hold": s, "cooldown": s}."""
    import hands
    w = b.get("what")
    if w not in HAND_WHAT:
        raise ProjectError(f"{what}: a hand binding's \"what\" must be one of {', '.join(HAND_WHAT)}.")
    side = b.get("hand", "any")
    if side is None:
        side = "any"
    if side not in ("any", "left", "right"):
        raise ProjectError(f"{what}: \"hand\" must be any, left or right.")
    out = {"source": "hand", "what": w, "hand": side}
    if w == "gesture":
        g = b.get("gesture")
        if not hands.gesture_ok(g) or g == hands.NONE:
            raise ProjectError(f"{what}: choose the gesture: one of {', '.join(hands.BUILTIN)}, or a trained one "
                               f"(g:<id>).")
        out["gesture"] = g
    lo = b.get("lo", 0)
    hi = b.get("hi", 1)
    lo = 0.0 if lo is None else float(_num(lo, f"{what}: lo", 0, 1))
    hi = 1.0 if hi is None else float(_num(hi, f"{what}: hi", 0, 1))
    if abs(hi - lo) < 0.01:
        raise ProjectError(f"{what}: lo and hi must be at least 0.01 apart (hi below lo turns the range around).")
    hold = b.get("hold", hands.HOLD)
    cool = b.get("cooldown", 1.0)
    hold = hands.HOLD if hold is None else float(_num(hold, f"{what}: hold", 0, 10))
    cool = 1.0 if cool is None else float(_num(cool, f"{what}: cooldown", 0, 30))
    return {**out, "lo": round(lo, 3), "hi": round(hi, 3), "hold": round(hold, 3), "cooldown": round(cool, 3)}


OSC_ADDRESS_RE = re.compile(r"^(?:/[!-~]+)+\Z")
OSC_RESERVED = ("/lightshaders/", "/roomlights/")    # netin.FIXED: the fixed addresses


def _net_bind(b, what):
    """(network inputs, netin.py) {"source": "osc", "address": "/my/fader"} or {"source": "dmx", "universe": 0..63999,
    "channel": 1..512}; the short forms {"osc": "/my/fader"} and {"dmx": {"universe", "channel"}} are taken too."""
    if b.get("source") == "osc" or "osc" in b and b.get("source") is None:
        addr = b.get("address") if b.get("source") == "osc" else b.get("osc")
        if (not isinstance(addr, str) or len(addr) > 128 or not OSC_ADDRESS_RE.fullmatch(addr)
                or any(c in addr for c in " #*,?[]{}") or "//" in addr):
            raise ProjectError(f"{what}: the OSC address must look like /my/fader (at most 128 characters, no spaces "
                               f"and none of # * , ? [ ] {{ }}).")
        if addr.startswith(OSC_RESERVED) or addr.rstrip("/") in ("/lightshaders", "/roomlights"):
            raise ProjectError(f"{what}: addresses under /lightshaders/ and /roomlights/ are Lightshaders' own "
                               f"(they already do something): choose another one.")
        return {"source": "osc", "address": addr}
    d = b if b.get("source") == "dmx" else b.get("dmx")
    if not isinstance(d, dict):
        raise ProjectError(f"{what}: a DMX binding needs a universe and a channel.")
    u, ch = d.get("universe"), d.get("channel")
    if isinstance(u, bool) or not isinstance(u, int) or not 0 <= u <= 63999:
        raise ProjectError(f"{what}: the DMX universe must be 0 to 63999 (Art-Net from 0, sACN from 1).")
    if isinstance(ch, bool) or not isinstance(ch, int) or not 1 <= ch <= 512:
        raise ProjectError(f"{what}: the DMX channel must be 1 to 512.")
    return {"source": "dmx", "universe": u, "channel": ch}


def _control_action(a, kind, what, fx_ids, prune):
    if a is None:
        return None
    if not isinstance(a, dict):
        raise ProjectError(f"{what}: action must be an object or null.")
    do = a.get("do")
    if do == "brightness":
        if kind != "fader":
            raise ProjectError(f"{what}: the brightness action needs a fader.")
        return {"do": "brightness"}
    if do in ("play", "calm") + SHOW_ACTIONS + TAP_ACTIONS and kind != "button":
        raise ProjectError(f"{what}: the {do} action needs a button.")
    if do in ("pick", "layer"):                    # (network inputs: a console's effect select and layer levels)
        return _net_action(a, kind, what, fx_ids, prune)
    if do == "calm" or do in SHOW_ACTIONS + TAP_ACTIONS:
        return {"do": do}
    if do == "play":
        fid = a.get("fx")
        if not isinstance(fid, str) or not FX_ID_RE.fullmatch(fid):
            raise ProjectError(f"{what}: choose the effect it plays.")
        if fx_ids is not None and fid not in fx_ids:
            if prune:
                return None                        # the effect was deleted: the action goes, the control stays
            raise ProjectError(f"{what} plays an effect that isn't in this project's library.")
        return {"do": "play", "fx": fid}
    if do == "flash":                              # (Calm per project: refused while the project's Calm can't be off,
        return _flash_action(a, kind, what)        # Store.set_controls)
    if do in PROJ_ACTIONS:                         # (projection, phase 13)
        return _media_action(a, kind, what)
    if do == "slot_level" or do in SLOT_ACTIONS + PAGE_ACTIONS:      # (playback, phase 15b)
        return _slot_action(a, kind, what)
    raise ProjectError(f"{what}: the action must be brightness, play, calm, show_go, show_back, show_stop, pick, layer, "
                       f"flash, scene, scene_next, projection_black, media, slot_level, slot_go, slot_back, slot_stop, "
                       f"slot_flash, page_next, page_prev, page_to, tap, tap_half, tap_double or tap_listen.")


def _slot_action(a, kind, what):
    """{"do": "slot_level", "slot": 1..8} (a fader: how much of it shows), {"do": "slot_go" | "slot_back" | "slot_stop" |
    "slot_flash", "slot": 1..8}, {"do": "page_next" | "page_prev"}, {"do": "page_to", "page": 1..16} (buttons). The place is a
    number on the page of now, so what is in it isn't checked: an empty one does nothing."""
    do = a["do"]
    if (kind == "fader") != (do == "slot_level"):
        raise ProjectError(f"{what}: the {do} action needs a {'fader' if do == 'slot_level' else 'button'}.")
    k, most = ("page", 16) if do == "page_to" else ("slot", 8)
    if do in ("page_next", "page_prev"):
        return {"do": do}
    if isinstance(a.get(k), bool) or not isinstance(a.get(k), int) or not 1 <= a[k] <= most:
        raise ProjectError(f"{what}: choose the {'page' if k == 'page' else 'place'}, 1 to {most}.")
    return {"do": do, k: a[k]}


MAX_SCENE_NEXT = 64
PROJ_ACTIONS = ("scene", "scene_next", "projection_black", "media")


def _media_action(a, kind, what):
    """(projection, phase 13; buttons only) {"do": "scene", "scene": id, "fade"?: s} recalls a scene (no fade: the
    scene's own); {"do": "scene_next", "scenes"?: [ids] (absent: all the project's scenes, in order), "fade"?: s} the
    next one of the list after the current one; {"do": "projection_black", "fade"?: s} every surface to black;
    {"do": "media", "surface": id | "*", "source": id | null (black), "fade"?: s} that source on that surface (every
    surface of what shows for "*"). The ids aren't checked against the projection setup: one that isn't there (any more)
    does nothing. "fade" is 0 to 30 s (with Calm on at least 0.5)."""
    do = a.get("do")
    if kind != "button":
        raise ProjectError(f"{what}: the {do} action needs a button.")
    out = {"do": do}
    if a.get("fade") is not None:
        out["fade"] = _pfade(a.get("fade"), what, 0)
    if do == "scene":
        sc = a.get("scene")
        if not isinstance(sc, str) or not PROJ_ID_RE.fullmatch(sc):
            raise ProjectError(f"{what}: choose the scene it recalls.")
        return {**out, "scene": sc}
    if do == "scene_next":
        scs = a.get("scenes")
        if scs is not None:
            if not isinstance(scs, list) or not 1 <= len(scs) <= MAX_SCENE_NEXT or not all(
                    isinstance(x, str) and PROJ_ID_RE.fullmatch(x) for x in scs):
                raise ProjectError(f"{what}: the scenes it steps through must be a list of 1 to {MAX_SCENE_NEXT} scene ids.")
            out["scenes"] = list(dict.fromkeys(scs))
        return out
    if do == "projection_black":
        return out
    surf = a.get("surface")
    if not isinstance(surf, str) or not (surf == "*" or PROJ_ID_RE.fullmatch(surf)):
        raise ProjectError(f"{what}: choose the surface it switches (or \"*\" for every surface).")
    src = a.get("source")
    if src is not None and (not isinstance(src, str) or not PROJ_ID_RE.fullmatch(src)):
        raise ProjectError(f"{what}: choose the source it shows (or null for black).")
    return {**out, "surface": surf, "source": src}


def _net_action(a, kind, what, fx_ids, prune):
    """{"do": "pick", "fx": [effect id or null, ...]} (1 to 16: the value chooses one, 0 = no change; netin.pick_slot) or
    {"do": "layer", "layer": 1..8} (the level of that layer, counted from the top as Live lists them). Faders only. An
    effect the library doesn't have (any more) leaves its slot empty when reading, so the other slots keep their
    values."""
    if kind != "fader":
        raise ProjectError(f"{what}: the {a.get('do')} action needs a fader.")
    if a.get("do") == "layer":
        n = a.get("layer")
        if isinstance(n, bool) or not isinstance(n, int) or not 1 <= n <= 8:
            raise ProjectError(f"{what}: choose the layer it sets, 1 to 8.")
        return {"do": "layer", "layer": n}
    fx = a.get("fx")
    if not isinstance(fx, list) or not 1 <= len(fx) <= 16:
        raise ProjectError(f"{what}: give the effects it chooses from: a list of 1 to 16 (null for an empty slot).")
    out = []
    for f in fx:
        if f is None:
            out.append(None)
            continue
        if not isinstance(f, str) or not FX_ID_RE.fullmatch(f):
            raise ProjectError(f"{what}: each effect it chooses from must be an effect id (or null).")
        if fx_ids is not None and f not in fx_ids:
            if not prune:
                raise ProjectError(f"{what} chooses an effect that isn't in this project's library.")
            f = None
        out.append(f)
    return {"do": "pick", "fx": out}


def _flash_action(a, kind, what):
    """{"do": "flash", "color": "#rrggbb" (white), "level": 0..1 (1)}: while the button is held, every LED of the project
    shows that colour at that level, with no fade (only while Calm is off)."""
    if kind != "button":
        raise ProjectError(f"{what}: the flash action needs a button.")
    col = a.get("color", "#ffffff")
    if not isinstance(col, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", col):
        raise ProjectError(f"{what}: the flash colour must look like #ffffff.")
    lv = a.get("level", 1)
    lv = 1 if lv is None else _num(lv, f"{what}: the flash level", 0, 1)
    return {"do": "flash", "color": col.lower(), "level": round(float(lv), 3)}


def _control_color(col, kind, what, prune):
    """A button's pad colours on a known MIDI controller: {"on": "#rrggbb", "off": "#rrggbb"} (midi_profiles.py)."""
    if col is None:
        return None
    if kind != "button":
        if prune:
            return None                            # (a hand-edited file: a fader has no pad colour)
        raise ProjectError(f"{what}: only a button has pad colours.")
    if not isinstance(col, dict) or set(col) != {"on", "off"} or not all(
            isinstance(col[k], str) and re.fullmatch(r"#[0-9a-fA-F]{6}", col[k]) for k in ("on", "off")):
        raise ProjectError(f"{what}: the pad colours must be {{\"on\": \"#rrggbb\", \"off\": \"#rrggbb\"}}.")
    return {"on": col["on"].lower(), "off": col["off"].lower()}


def clean_controls(controls, fx_ids=None, prune=False):
    """A project's controls: [{"id", "name", "kind": "fader" | "button", "bind"?, "action"?, "default"?, "color"?}]
    (docs/inputs.md). fx_ids: the effects a play action may name (None = not checked); prune: an action
    naming another effect is dropped instead of refused (reading, importing). Unknown keys are kept; a
    control without an id gets one made from its name (the same on every read of a hand-written file)."""
    if controls is None:
        return []
    if not isinstance(controls, list):
        raise ProjectError("controls must be a list.")
    if len(controls) > MAX_CONTROLS:
        raise ProjectError(f"At most {MAX_CONTROLS} controls in a project.")
    out, ids, names = [], set(), set()
    given = {c.get("id") for c in controls if isinstance(c, dict) and isinstance(c.get("id"), str)}
    for i, c in enumerate(controls):
        if not isinstance(c, dict):
            raise ProjectError(f"Control {i + 1} isn't an object.")
        cid = c.get("id")
        if cid is None or cid == "":
            seed = c.get("name").strip().lower() if isinstance(c.get("name"), str) and c["name"].strip() else f"#{i}"
            cid, k = "c-" + hashlib.sha1(seed.encode("utf-8", "surrogatepass")).hexdigest()[:8], 1
            while cid in ids or cid in given:
                cid, k = "c-" + hashlib.sha1(f"{seed}|{k}".encode("utf-8", "surrogatepass")).hexdigest()[:8], k + 1
        if not isinstance(cid, str) or not CONTROL_ID_RE.fullmatch(cid):
            raise ProjectError(f"Control {i + 1} has a strange id (letters, digits, - _ . : and at most 60).")
        if cid in ids:
            raise ProjectError(f"Two controls have the id {cid}.")
        ids.add(cid)
        name = clean_name(c.get("name") if c.get("name") not in (None, "") else cid)
        if name.lower() in names:
            raise ProjectError(f"Two controls are called “{name}”.")
        names.add(name.lower())
        kind = c.get("kind")
        if kind not in ("fader", "button"):
            raise ProjectError(f"Control “{name}” must be a \"fader\" or a \"button\".")
        what = f"Control “{name}”"
        d = c.get("default", 0)
        d = 0 if d is None else _num(d, f"{what}: the default", 0, 1)
        color = _control_color(c.get("color"), kind, what, prune)
        out.append({**{k: v for k, v in c.items() if k not in ("id", "name", "kind", "bind", "action", "default", "color")},
                    "id": cid, "name": name, "kind": kind, "bind": _control_bind(c.get("bind"), what),
                    "action": _control_action(c.get("action"), kind, what, fx_ids, prune),
                    "default": float(d), **({"color": color} if color is not None else {})})
    if len(json.dumps(out, ensure_ascii=False)) > MAX_CONTROLS_JSON:
        raise ProjectError(f"The controls are too big (at most {MAX_CONTROLS_JSON // 1024} kB).")
    return out


def clean_inputs(conf):
    """A project's network inputs (netin.clean_inputs) with ProjectError for what can't be used."""
    import netin
    try:
        return netin.clean_inputs(conf)
    except netin.InputError as e:
        raise ProjectError(str(e)) from None


def _inputs_default(conf):
    import netin
    return netin.is_default(netin.lenient(conf))


def clean_hands(doc):
    """A project's hands.json (hands.clean_hands: trained gestures, the room rectangle) with ProjectError."""
    import hands
    try:
        return hands.clean_hands(doc)
    except hands.HandsError as e:
        raise ProjectError(str(e)) from None


def _write_hands(path, clean):
    """hands.json compactly (up to 12 x 120 samples of 63 numbers: indented, it would be several times bigger)."""
    _write_text(path, json.dumps(clean, ensure_ascii=False, separators=(",", ":"), allow_nan=False))


def _write_compact(path, clean):
    _write_text(path, json.dumps(clean, ensure_ascii=False, separators=(",", ":"), allow_nan=False))


def _hands_default(doc):
    import hands
    return hands.is_default(hands.lenient(doc))


# ------------------------------------------------------------------ projection (phase 13) ----
# A project's projection setup (projection.json; the office: mapping/projection.json, only once one is saved), as in
# docs/product/phase-13.md section 1: a canvas cut into outputs (projectors), the feeds (sources), mappings of surfaces
# on the canvas, and scenes (a mapping plus the feed each of its surfaces shows). The server only stores this and says
# what plays where (projection.py); output windows in browsers draw it.
MAX_PROJ_OUTPUTS = 8
MAX_PROJ_SOURCES = 64
MAX_PROJ_MAPPINGS = 16
MAX_PROJ_SURFACES = 32                           # per mapping
MAX_PROJ_SCENES = 64
MAX_PROJ_MASKS = 8                               # per surface or output
MAX_PROJ_MASK_POINTS = 64
MAX_PROJ_GRID = 16                               # cells across and down
MAX_PROJ_JSON = 4 * 1024 * 1024                  # bytes: the whole section, unknown keys included
MAX_PROJ_FADE = 30.0                             # s: a scene's fade, and the fades of switches and actions
PROJ_OUTPUT_PX = (16, 16384)                     # an output's resolution, px
PROJ_CANVAS_PX = (16, 65536)                     # the canvas, px
PROJ_DEFAULT_CANVAS = {"width": 1920, "height": 1080}
PROJ_WARP_RANGE = (-1.0, 2.0)                    # warp corners and grid points may lie off the canvas/output (overscan)
PROJ_KINDS = ("media", "camera", "pattern", "color")
PROJ_PATTERNS = ("grid", "bars", "blend", "numbers", "sync")
PROJ_EDGES = ("left", "right", "top", "bottom")
PROJ_BLEND_GAMMA = 2.2
PROJ_SCENE_FADE = 2.0
PROJ_DEFAULT_CROP = [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]]
PROJ_KEYS = ("canvas", "outputs", "sources", "mappings", "scenes", "active")
PROJ_OUTPUT_KEYS = ("id", "name", "width", "height", "region", "warp", "blend", "masks")
PROJ_SOURCE_KEYS = ("id", "name", "kind", "media", "loop", "camera", "pattern", "color")
PROJ_MAPPING_KEYS = ("id", "name", "surfaces")
PROJ_SURFACE_KEYS = ("id", "name", "source", "crop", "warp", "masks", "opacity", "visible")
PROJ_SCENE_KEYS = ("id", "name", "mapping", "assign", "fade")
PROJ_ID_RE = re.compile(r"^(?!\.+\Z)[A-Za-z0-9_.:-]{1,60}\Z")
MEDIA_ID_RE = re.compile(r"^m-[0-9a-f]{16}\Z")       # (media.ID_RE)
_LENIENT_ERRORS = (ProjectError, TypeError, ValueError, OverflowError, AttributeError, KeyError)


def _pnum(v, what, lo, hi):
    """A finite number within lo..hi, rounded to 6 decimals (1/6000 of a pixel on a 16k output)."""
    return round(float(_num(v, what, lo, hi)), 6) + 0.0


def _pint(v, what, lo, hi):
    if isinstance(v, bool) or not isinstance(v, int) or not lo <= v <= hi:
        raise ProjectError(f"{what} must be a whole number from {lo} to {hi}.")
    return v


_PTS_MEMO = {}                     # (the points, the rules) -> their clean form: a save that drags one corner sends
_PTS_MEMO_MAX = 8192               # every grid and mask again, and only the changed ones are cleaned again


def _ppoints(pts, what, n=None, lo=0.0, hi=1.0, most=None, least=None):
    """[[x, y], ...]: exactly n points (or least..most), each number within lo..hi."""
    key = None
    if isinstance(pts, list) and len(pts) > 8:
        try:                                       # (hashing floats is fast; a point that isn't a list of
            key = (tuple(map(tuple, pts)), n, lo, hi, most, least)   # hashable values isn't remembered)
            hash(key)
        except TypeError:
            key = None
        hit = _PTS_MEMO.get(key) if key is not None else None
        if hit is not None:
            return [[x, y] for x, y in hit]
    out = _ppoints_clean(pts, what, n, lo, hi, most, least)
    if key is not None:
        if len(_PTS_MEMO) >= _PTS_MEMO_MAX:
            _PTS_MEMO.clear()
        _PTS_MEMO[key] = tuple((x, y) for x, y in out)
    return out


def _ppoints_clean(pts, what, n, lo, hi, most, least):
    if not isinstance(pts, list):
        raise ProjectError(f"{what} must be a list of [x, y] points.")
    if n is not None and len(pts) != n:
        raise ProjectError(f"{what} must have {n} points.")
    if most is not None and len(pts) > most:
        raise ProjectError(f"{what} has too many points (at most {most}).")
    if least is not None and len(pts) < least:
        raise ProjectError(f"{what} needs at least {least} points.")
    out = []
    for p in pts:
        if not isinstance(p, list) or len(p) != 2:
            raise ProjectError(f"{what}: each point must be [x, y].")
        out.append([_pnum(p[0], f"{what}: x", lo, hi), _pnum(p[1], f"{what}: y", lo, hi)])
    return out


def _pid(v, what, ids, kind):
    if not isinstance(v, str) or not PROJ_ID_RE.fullmatch(v):
        raise ProjectError(f"{what} needs an id (letters, digits, - _ . : and at most 60).")
    if v in ids:
        raise ProjectError(f"Two {kind} have the id {v}.")
    ids.add(v)
    return v


def _pname(v, default, names, kind):
    name = clean_name(v if isinstance(v, str) and v.strip() else default)
    if name.lower() in names:
        raise ProjectError(f"Two {kind} are called “{name}”.")
    names.add(name.lower())
    return name


def _pobj(v, what, default=None):
    v = default if v is None else v
    if not isinstance(v, dict):
        raise ProjectError(f"{what} must be an object.")
    return v


def _pfade(v, what, default):
    return round(float(_num(default if v is None else v, f"{what}: the fade", 0, MAX_PROJ_FADE)), 2) + 0.0


def _pwarp(w, what):
    """{"kind": "quad"|"grid", "corners": 4 points, "cols", "rows", "points": (cols+1)(rows+1) points}, in 0-1 of what it
    warps on (overscan PROJ_WARP_RANGE)."""
    w = _pobj(w, f"{what}: the warp", {})
    wk = w.get("kind", "quad")
    if wk not in ("quad", "grid"):
        raise ProjectError(f"{what}: the warp is a \"quad\" or a \"grid\".")
    lo, hi = PROJ_WARP_RANGE
    warp = {**{k: v for k, v in w.items() if k not in ("kind", "corners", "cols", "rows", "points")}, "kind": wk,
            "corners": _ppoints(w["corners"], f"{what}: the corners", n=4, lo=lo, hi=hi) if w.get("corners") is not None
            else [list(p) for p in PROJ_DEFAULT_CROP]}
    if wk == "grid" or w.get("points") is not None:
        cr = [_pint(w.get(k), f"{what}: the grid's {k}", 1, MAX_PROJ_GRID) for k in ("cols", "rows")]
        warp.update(cols=cr[0], rows=cr[1], points=_ppoints(w.get("points"), f"{what}: the grid",
                                                            n=(cr[0] + 1) * (cr[1] + 1), lo=lo, hi=hi))
    return warp


def _pmasks(masks, what):
    masks = [] if masks is None else masks
    if not isinstance(masks, list):
        raise ProjectError(f"{what}: masks must be a list.")
    if len(masks) > MAX_PROJ_MASKS:
        raise ProjectError(f"{what}: at most {MAX_PROJ_MASKS} masks.")
    out = []
    for m in masks:
        if not isinstance(m, dict):
            raise ProjectError(f"{what}: a mask isn't an object.")
        inv = m.get("invert", False)
        if not isinstance(inv, bool):
            raise ProjectError(f"{what}: a mask's invert must be true or false.")
        out.append({**{k: v for k, v in m.items() if k not in ("points", "invert")},
                    "points": _ppoints(m.get("points"), f"{what}: a mask", least=3, most=MAX_PROJ_MASK_POINTS),
                    "invert": inv})
    return out


def _proj_canvas(c):
    c = _pobj(c, "projection: the canvas", PROJ_DEFAULT_CANVAS)
    lo, hi = PROJ_CANVAS_PX
    return {**{k: v for k, v in c.items() if k not in ("width", "height")},
            "width": _pint(c.get("width", PROJ_DEFAULT_CANVAS["width"]), "The canvas width (px)", lo, hi),
            "height": _pint(c.get("height", PROJ_DEFAULT_CANVAS["height"]), "The canvas height (px)", lo, hi)}


def _proj_output(o, i, ids, names, canvas):
    if not isinstance(o, dict):
        raise ProjectError(f"Output {i + 1} isn't an object.")
    oid = _pid(o.get("id"), f"Output {i + 1}", ids, "outputs")
    name = _pname(o.get("name"), oid, names, "outputs")
    what = f"Output “{name}”"
    w, h = (_pint(o.get(k), f"{what}: the {k} (px)", *PROJ_OUTPUT_PX) for k in ("width", "height"))
    reg = o.get("region")
    if reg is None:
        reg = [0, 0, canvas["width"], canvas["height"]]
    if not isinstance(reg, list) or len(reg) != 4:
        raise ProjectError(f"{what}: the region is [x, y, width, height] on the canvas, in px.")
    big = PROJ_CANVAS_PX[1]
    region = [_pnum(reg[0], f"{what}: the region's x", -big, big), _pnum(reg[1], f"{what}: the region's y", -big, big),
              _pnum(reg[2], f"{what}: the region's width", 1, big), _pnum(reg[3], f"{what}: the region's height", 1, big)]
    b = _pobj(o.get("blend"), f"{what}: the blend", {})
    auto = b.get("auto", True)
    if not isinstance(auto, bool):
        raise ProjectError(f"{what}: the blend's auto must be true or false.")
    blend = {**{k: v for k, v in b.items() if k not in PROJ_EDGES + ("gamma", "auto")}, "auto": auto}
    for k in PROJ_EDGES:
        blend[k] = _pnum(b.get(k, 0), f"{what}: the {k} blend (px)", 0, w if k in ("left", "right") else h)
    blend["gamma"] = _pnum(b.get("gamma", PROJ_BLEND_GAMMA), f"{what}: the blend gamma", 1, 3)
    return {**{k: v for k, v in o.items() if k not in PROJ_OUTPUT_KEYS}, "id": oid, "name": name, "width": w, "height": h,
            "region": region, "warp": _pwarp(o.get("warp"), what), "blend": blend, "masks": _pmasks(o.get("masks"), what)}


def _proj_source(s, i, ids, names):
    if not isinstance(s, dict):
        raise ProjectError(f"Source {i + 1} isn't an object.")
    sid = _pid(s.get("id"), f"Source {i + 1}", ids, "sources")
    name = _pname(s.get("name"), sid, names, "sources")
    what = f"Source “{name}”"
    kind = s.get("kind")
    if kind not in PROJ_KINDS:
        raise ProjectError(f"{what}: the kind must be one of {', '.join(PROJ_KINDS)}.")
    out = {**{k: v for k, v in s.items() if k not in PROJ_SOURCE_KEYS}, "id": sid, "name": name, "kind": kind}
    if kind == "media":
        mid = s.get("media")
        if not isinstance(mid, str) or not MEDIA_ID_RE.fullmatch(mid):
            raise ProjectError(f"{what}: choose a video or image from the media library (an id like m-0123456789abcdef).")
        loop = s.get("loop", True)
        if not isinstance(loop, bool):
            raise ProjectError(f"{what}: loop must be true or false.")
        out.update(media=mid, loop=loop)
    elif kind == "camera":
        cam = s.get("camera", "")
        if not isinstance(cam, str) or len(cam) > 200:
            raise ProjectError(f"{what}: the camera is its device label (text, at most 200 characters; empty: the first camera).")
        check_text(cam)
        out["camera"] = "".join(c for c in cam if unicodedata.category(c) not in ("Cc", "Cf")).strip()
    elif kind == "pattern":
        pat = s.get("pattern")
        if pat not in PROJ_PATTERNS:
            raise ProjectError(f"{what}: the pattern must be one of {', '.join(PROJ_PATTERNS)}.")
        out["pattern"] = pat
    else:
        col = s.get("color")
        if not isinstance(col, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", col):
            raise ProjectError(f"{what}: the colour must look like #RRGGBB.")
        out["color"] = col.lower()
    return out


def _proj_surface(f, i, ids, names, sources, lenient, mname):
    if not isinstance(f, dict):
        raise ProjectError(f"Surface {i + 1} of mapping “{mname}” isn't an object.")
    fid = _pid(f.get("id"), f"Surface {i + 1} of mapping “{mname}”", ids, f"surfaces in mapping “{mname}”")
    name = _pname(f.get("name"), fid, names, f"surfaces in mapping “{mname}”")
    what = f"Surface “{name}” (mapping “{mname}”)"
    src = f.get("source")
    if src is not None and (not isinstance(src, str) or src not in sources):
        if not lenient:
            raise ProjectError(f"{what} shows a source this project doesn't have (source: a source id or null).")
        src = None
    crop = f.get("crop")
    crop = [list(p) for p in PROJ_DEFAULT_CROP] if crop is None else _ppoints(crop, f"{what}: the crop", n=4)
    op, vis = f.get("opacity", 1), f.get("visible", True)
    if not isinstance(vis, bool):
        raise ProjectError(f"{what}: visible must be true or false.")
    return {**{k: v for k, v in f.items() if k not in PROJ_SURFACE_KEYS}, "id": fid, "name": name, "source": src,
            "crop": crop, "warp": _pwarp(f.get("warp"), what), "masks": _pmasks(f.get("masks"), what),
            "opacity": _pnum(1 if op is None else op, f"{what}: the opacity", 0, 1), "visible": vis}


def _each(items, fn, lenient, *args):
    """fn(item, i, ids, names, *args) for each item; lenient: an item that isn't valid is left out."""
    ids, names, out = set(), set(), []
    for i, x in enumerate(items):
        if not lenient:
            out.append(fn(x, i, ids, names, *args))
            continue
        ids2, names2 = set(ids), set(names)
        try:
            out.append(fn(x, i, ids2, names2, *args))
        except _LENIENT_ERRORS:
            continue
        ids, names = ids2, names2
    return out


def _plist(v, key, most, lenient, what="projection"):
    v = [] if v is None else v
    if not isinstance(v, list):
        if lenient:
            return []
        raise ProjectError(f"{what}: {key} must be a list.")
    if len(v) > most:
        if not lenient:
            raise ProjectError(f"{what}: at most {most} {key}.")
        v = v[:most]
    return v


def _proj_mapping(m, i, ids, names, sources, lenient):
    if not isinstance(m, dict):
        raise ProjectError(f"Mapping {i + 1} isn't an object.")
    mid = _pid(m.get("id"), f"Mapping {i + 1}", ids, "mappings")
    name = _pname(m.get("name"), mid, names, "mappings")
    surfs = _plist(m.get("surfaces"), "surfaces", MAX_PROJ_SURFACES, lenient, f"Mapping “{name}”")
    return {**{k: v for k, v in m.items() if k not in PROJ_MAPPING_KEYS}, "id": mid, "name": name,
            "surfaces": _each(surfs, _proj_surface, lenient, sources, lenient, name)}


def _proj_scene(s, i, ids, names, mappings, sources, lenient):
    if not isinstance(s, dict):
        raise ProjectError(f"Scene {i + 1} isn't an object.")
    sid = _pid(s.get("id"), f"Scene {i + 1}", ids, "scenes")
    name = _pname(s.get("name"), sid, names, "scenes")
    what = f"Scene “{name}”"
    mp = s.get("mapping")
    if not isinstance(mp, str) or mp not in mappings:
        if not lenient:
            raise ProjectError(f"{what}: choose one of this project's mappings.")
        mp = None
    surf_ids = mappings.get(mp, set())
    a = _pobj(s.get("assign"), f"{what}: assign", {})
    if len(a) > MAX_PROJ_SURFACES:
        raise ProjectError(f"{what}: assign has more surfaces than a mapping can have.")
    assign = {}
    for k, v in a.items():
        if k not in surf_ids:
            if lenient:
                continue
            raise ProjectError(f"{what}: assign names a surface its mapping doesn't have ({k}).")
        if v is not None and (not isinstance(v, str) or v not in sources):
            if not lenient:
                raise ProjectError(f"{what}: surface {k} shows a source this project doesn't have.")
            v = None
        assign[k] = v
    return {**{k: v for k, v in s.items() if k not in PROJ_SCENE_KEYS}, "id": sid, "name": name, "mapping": mp,
            "assign": assign, "fade": _pfade(s.get("fade"), what, PROJ_SCENE_FADE)}


def clean_projection(doc, lenient=False, checked=False, text=None):
    """A project's projection section: {"canvas", "outputs", "sources", "mappings", "scenes", "active"}
    (docs/product/phase-13.md section 1), validated with readable ProjectErrors, numbers rounded, unknown keys kept at
    every level. None reads as empty. A reference to an item the section doesn't have (a surface's source, a scene's
    mapping, surface or source, "active") is refused; lenient: it becomes null (a scene's assign drops a surface its
    mapping doesn't have), and an item that isn't valid is left out instead of refused (reading a file changed by hand).
    "active" defaults to the first mapping. checked: doc comes from loads (its values are checked already). text: a list
    that gets the clean section's compact JSON text (made for the size check anyway: the cache and the file use it)."""
    if doc is None:
        doc = {}
    if not isinstance(doc, dict):
        raise ProjectError("projection must be an object: {\"canvas\", \"outputs\", \"sources\", \"mappings\", \"scenes\", "
                           "\"active\"}.")
    if not checked:
        check_text(doc)
    try:
        canvas = _proj_canvas(doc.get("canvas"))
    except _LENIENT_ERRORS:
        if not lenient:
            raise
        canvas = dict(PROJ_DEFAULT_CANVAS)
    outs = _each(_plist(doc.get("outputs"), "outputs", MAX_PROJ_OUTPUTS, lenient), _proj_output, lenient, canvas)
    srcs = _each(_plist(doc.get("sources"), "sources", MAX_PROJ_SOURCES, lenient), _proj_source, lenient)
    sids = {s["id"] for s in srcs}
    maps = _each(_plist(doc.get("mappings"), "mappings", MAX_PROJ_MAPPINGS, lenient), _proj_mapping, lenient, sids, lenient)
    mids = {m["id"]: {f["id"] for f in m["surfaces"]} for m in maps}
    scenes = _each(_plist(doc.get("scenes"), "scenes", MAX_PROJ_SCENES, lenient), _proj_scene, lenient, mids, sids, lenient)
    active = doc.get("active")
    if active is not None and (not isinstance(active, str) or active not in mids):
        if not lenient:
            raise ProjectError("projection: active must be one of the mappings.")
        active = None
    if active is None and maps:
        active = maps[0]["id"]
    res = {**{k: v for k, v in doc.items() if k not in PROJ_KEYS + ("media", "surfaces")},   # (media: an export's list;
           "canvas": canvas, "outputs": outs, "sources": srcs, "mappings": maps, "scenes": scenes,   # surfaces: the first
           "active": active}                                                                    # build's, not kept)
    js = json.dumps(res, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    if len(js) > MAX_PROJ_JSON:
        if lenient:
            return projection_empty()
        raise ProjectError(f"The projection setup is too big (at most {MAX_PROJ_JSON // (1024 * 1024)} MB).")
    if text is not None:
        text.append(js)
    return res


PROJ_PATCH_KINDS = ("canvas", "output", "source", "mapping", "surface", "scene")
MAX_PROJ_PATCH = 16                # items in one PATCH set
PROJ_WRITE_MAX = 5.0               # s: an edit kept in memory is written at the latest this long after it came, also while
#                                    edits keep coming


def _pjs(v):
    return len(json.dumps(v, ensure_ascii=False, separators=(",", ":"), allow_nan=False))


def patch_projection(doc, items):
    """An edit of a few objects of a clean projection section (PATCH): items [{"kind": canvas|output|source|mapping|
    surface|scene, "mapping": id (a surface's), "id": id, "value": object | null}], at most MAX_PROJ_PATCH. A value
    replaces the object with that id (its id is the item's), or is appended when there is none; null deletes it. A
    mapping value without "surfaces" keeps the mapping's surfaces. Each value is cleaned in its context (ids, names,
    limits, references) as clean_projection cleans it, without cleaning the rest again. References a delete leaves
    dangling are set to null (a scene's assign drops a surface that is gone), and a scene whose mapping is gone is deleted;
    the objects that changes are added to the set. The result is a fixed point of clean_projection. doc is never changed.
    Returns (the new section, the set as applied: [{"kind", "mapping"?, "id", "value"}] with clean values, whether
    "active" changed, the change of the section's JSON length)."""
    if not isinstance(items, list) or not 1 <= len(items) <= MAX_PROJ_PATCH:
        raise ProjectError(f"set must be a list of 1 to {MAX_PROJ_PATCH} changes.")
    check_text(items)
    d = dict(doc)
    out, grow = [], 0
    for n, it in enumerate(items):
        where = f"Change {n + 1}"
        if not isinstance(it, dict):
            raise ProjectError(f"{where} isn't an object.")
        kind, oid, value = it.get("kind"), it.get("id"), it.get("value")
        if kind not in PROJ_PATCH_KINDS:
            raise ProjectError(f"{where}: kind must be one of {', '.join(PROJ_PATCH_KINDS)}.")
        if value is not None and not isinstance(value, dict):
            raise ProjectError(f"{where}: value must be an object, or null to delete.")
        if kind == "canvas":
            if value is None:
                raise ProjectError(f"{where}: the canvas can't be deleted.")
            new = _proj_canvas(value)
            grow += _pjs(new) - _pjs(d["canvas"])
            d["canvas"] = new
            out.append({"kind": "canvas", "id": None, "value": new})
            continue
        if not isinstance(oid, str) or not PROJ_ID_RE.fullmatch(oid):
            raise ProjectError(f"{where} needs the id of the object it changes.")
        sids = {x["id"] for x in d["sources"]}
        if kind == "surface":
            mid = it.get("mapping")
            mi = next((i for i, m in enumerate(d["mappings"]) if m["id"] == mid), None) if isinstance(mid, str) else None
            if mi is None:
                raise ProjectError(f"{where}: no such mapping ({mid!r}).")
            m = d["mappings"][mi]
            lst, key, most = m["surfaces"], "surfaces", MAX_PROJ_SURFACES
        else:
            key, most = {"output": ("outputs", MAX_PROJ_OUTPUTS), "source": ("sources", MAX_PROJ_SOURCES),
                         "mapping": ("mappings", MAX_PROJ_MAPPINGS), "scene": ("scenes", MAX_PROJ_SCENES)}[kind]
            lst = d[key]
        idx = next((i for i, x in enumerate(lst) if x["id"] == oid), None)
        if value is None:
            if idx is None:
                raise ProjectError(f"{where}: there is no {kind} {oid} to delete.")
            grow -= _pjs(lst[idx]) + (1 if len(lst) > 1 else 0)          # (and its comma)
            lst = lst[:idx] + lst[idx + 1:]
            new = None
        else:
            if idx is None and len(lst) >= most:
                raise ProjectError(f"{where}: at most {most} {key}.")
            v = {**value, "id": oid}
            others = [x for x in lst if x["id"] != oid]
            ids, names = {x["id"] for x in others}, {x["name"].lower() for x in others}
            i = len(lst) if idx is None else idx
            if kind == "output":
                new = _proj_output(v, i, ids, names, d["canvas"])
            elif kind == "source":
                new = _proj_source(v, i, ids, names)
            elif kind == "mapping":
                if "surfaces" not in v:
                    v["surfaces"] = lst[idx]["surfaces"] if idx is not None else []
                new = _proj_mapping(v, i, ids, names, sids, False)
            elif kind == "surface":
                new = _proj_surface(v, i, ids, names, sids, False, m["name"])
            else:
                mids = {x["id"]: {f["id"] for f in x["surfaces"]} for x in d["mappings"]}
                new = _proj_scene(v, i, ids, names, mids, sids, False)
            grow += _pjs(new) - (_pjs(lst[idx]) if idx is not None else (-1 if lst else 0))
            lst = lst[:idx] + [new] + lst[idx + 1:] if idx is not None else lst + [new]
        if kind == "surface":
            d["mappings"] = d["mappings"][:mi] + [{**m, "surfaces": lst}] + d["mappings"][mi + 1:]
        else:
            d[key] = lst
        out.append({"kind": kind, **({"mapping": it["mapping"]} if kind == "surface" else {}), "id": oid, "value": new})
    # what a delete left dangling: null, as the lenient reader reads it (and sent with the set)
    # (a scene whose mapping is gone is deleted: clean_projection has no scene without a mapping)
    sids = {x["id"] for x in d["sources"]}
    maps = []
    for m in d["mappings"]:
        fs = []
        for f in m["surfaces"]:
            if f["source"] is not None and f["source"] not in sids:
                g = {**f, "source": None}
                grow += _pjs(g) - _pjs(f)
                f = g
                out.append({"kind": "surface", "mapping": m["id"], "id": f["id"], "value": f})
            fs.append(f)
        maps.append(m if all(a is b for a, b in zip(fs, m["surfaces"])) else {**m, "surfaces": fs})
    d["mappings"] = maps
    mids = {m["id"]: {f["id"] for f in m["surfaces"]} for m in maps}
    scenes = []
    for sc in d["scenes"]:
        if sc["mapping"] not in mids:
            grow -= _pjs(sc)
            out.append({"kind": "scene", "id": sc["id"], "value": None})
            continue
        surf = mids[sc["mapping"]]
        assign = {k: (v if v is None or v in sids else None) for k, v in sc["assign"].items() if k in surf}
        if assign != sc["assign"]:
            g = {**sc, "assign": assign}
            grow += _pjs(g) - _pjs(sc)
            sc = g
            out.append({"kind": "scene", "id": sc["id"], "value": sc})
        scenes.append(sc)
    if len(scenes) < len(d["scenes"]):                   # (the commas of the scenes deleted)
        grow -= (len(d["scenes"]) - 1) - max(0, len(scenes) - 1)
    d["scenes"] = scenes
    active = d.get("active") if d.get("active") in mids else (maps[0]["id"] if maps else None)
    changed = active != d.get("active")
    if changed:
        grow += _pjs(active) - _pjs(d.get("active"))
    d["active"] = active
    return d, out, changed, grow


def projection_empty():
    return {"canvas": dict(PROJ_DEFAULT_CANVAS), "outputs": [], "sources": [], "mappings": [], "scenes": [], "active": None}


def lenient_projection(doc):
    """What a projection.json holds, leniently: never raises (a hand-broken file keeps its valid items)."""
    try:
        return clean_projection(doc if isinstance(doc, dict) else None, lenient=True)
    except (ProjectError, TypeError, ValueError, OverflowError, RecursionError):
        return projection_empty()


def projection_default(doc):
    """Nothing set up (no file is written for it): no outputs, sources, mappings or scenes, the default canvas and no
    other keys."""
    return isinstance(doc, dict) and not any(doc.get(k) for k in ("outputs", "sources", "mappings", "scenes")) \
        and doc.get("canvas") in (None, PROJ_DEFAULT_CANVAS) and doc.get("active") is None and set(doc) <= set(PROJ_KEYS)


def projection_media(doc):
    """The media ids a projection section's sources use, in order."""
    out = []
    for s in (doc or {}).get("sources") or []:
        if isinstance(s, dict) and s.get("kind") == "media" and isinstance(s.get("media"), str) and s["media"] not in out:
            out.append(s["media"])
    return out


MANIFEST_KEYS = ("ext", "width", "height", "seconds", "codec", "bytes")


def clean_manifest(m):
    """An export's list of media files ({"id", "name", "kind", "original"}), leniently: at most MAX_PROJ_SOURCES valid
    entries (it is only shown: which files to upload again)."""
    out = []
    for e in m if isinstance(m, list) else []:
        if len(out) >= MAX_PROJ_SOURCES:
            break
        if not isinstance(e, dict) or not isinstance(e.get("id"), str) or not MEDIA_ID_RE.fullmatch(e["id"]):
            continue
        o = e.get("original") if isinstance(e.get("original"), dict) else None
        name = e.get("name") if isinstance(e.get("name"), str) else None
        out.append({"id": e["id"], "name": clean_name(name)[:80] if name and name.strip() else None,
                    "kind": e.get("kind") if e.get("kind") in ("image", "video") else None,
                    "original": {k: o.get(k) for k in MANIFEST_KEYS if isinstance(o.get(k), (str, int, float))
                                 and not isinstance(o.get(k), bool)} if o else None})
    return out


def projection_sources_of(doc, scene=None):
    """The source ids a scene shows (its assign, and its mapping's setup feeds for the surfaces it leaves out)."""
    maps = {m["id"]: m for m in (doc or {}).get("mappings") or []}
    sc = next((s for s in (doc or {}).get("scenes") or [] if s["id"] == scene), None)
    if sc is None or sc.get("mapping") not in maps:
        return []
    out = []
    for f in maps[sc["mapping"]]["surfaces"]:
        src = sc["assign"].get(f["id"], f.get("source")) if f["id"] in sc["assign"] else f.get("source")
        if src is not None and src not in out:
            out.append(src)
    return out


_GEN = [int(time.time() * 1000) << 20]
_GEN_LOCK = threading.Lock()


def _next_gen():
    """A number above every earlier one, also across restarts (it starts at this run's start in ms, shifted): the tag a
    projection cache entry gets."""
    with _GEN_LOCK:
        _GEN[0] += 1
        return _GEN[0]


def _write_bytes(path, data):
    path = Path(path)
    tmp = path.with_name(path.name + ".tmp")
    try:
        tmp.write_bytes(data)
        _replace(tmp, path)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise


def _write_projection(path, clean):
    """projection.json compactly (grids of 17 x 17 points per surface: indented, it would be several times bigger)."""
    _write_text(path, json.dumps(clean, ensure_ascii=False, separators=(",", ":"), allow_nan=False))


def fx_ids_of(fx):
    """The effects a project's controls may play: its own (an fx.json document) and the built-in ones."""
    custom = fx.get("custom") if isinstance(fx, dict) else None
    return builtin_fx_ids() | {f["id"] for f in custom if isinstance(f, dict) and isinstance(f.get("id"), str)} \
        if isinstance(custom, list) else builtin_fx_ids()


def clean_sensors(sensors, old=None):
    """Where a project's sensors stand: {"kinect": {"x", "y", "look_at": [x, y] or "yaw" (degrees), "mirror"}}
    (people.SensorPose reads it). Metres within 1 km. Unknown keys are kept, and so are the unknown keys and
    sources the file had (`old`): saving a pose never loses a note written by hand."""
    if not isinstance(sensors, dict):
        raise ProjectError("sensors must be an object, like {\"kinect\": {\"x\": 0, \"y\": 3.9, \"yaw\": -40}}.")
    old = old if isinstance(old, dict) else {}
    if len(set(sensors) | set(old)) > MAX_SENSORS:
        raise ProjectError(f"At most {MAX_SENSORS} sensors.")
    out = dict(old)
    for sid, pose in sensors.items():
        if not isinstance(sid, str) or not SENSOR_ID_RE.fullmatch(sid):
            raise ProjectError("A sensor's name must be letters, digits, - or _ (at most 24).")
        if not isinstance(pose, dict):
            raise ProjectError(f"Sensor {sid}: its pose must be an object.")
        what = f"Sensor {sid}"
        x, y = _num(pose.get("x"), f"{what}: x", -1000, 1000), _num(pose.get("y"), f"{what}: y", -1000, 1000)
        before = old.get(sid) if isinstance(old.get(sid), dict) else {}
        p = {**{k: v for k, v in before.items() if k not in SENSOR_KEYS},
             **{k: v for k, v in pose.items() if k not in SENSOR_KEYS}, "x": float(x), "y": float(y)}
        la = pose.get("look_at")
        if la is not None:
            if not isinstance(la, list) or len(la) != 2:
                raise ProjectError(f"{what}: look_at must be [x, y] in metres.")
            p["look_at"] = [float(_num(v, f"{what}: look_at", -1000, 1000)) for v in la]
            if math.hypot(p["look_at"][0] - p["x"], p["look_at"][1] - p["y"]) < 1e-6:
                raise ProjectError(f"{what}: it can't look at the point it stands on.")
        elif pose.get("yaw") is not None:
            p["yaw"] = float(_num(pose["yaw"], f"{what}: yaw", -360, 360))
        else:
            raise ProjectError(f"{what}: give look_at [x, y] or yaw (degrees, 0 = +x, 90 = +y).")
        if "mirror" in pose and not isinstance(pose["mirror"], bool):
            raise ProjectError(f"{what}: mirror must be true or false.")
        p["mirror"] = bool(pose.get("mirror", False))
        out[sid] = p
    if len(json.dumps(out, ensure_ascii=False)) > MAX_SENSORS_JSON:
        raise ProjectError(f"The sensors are too big (at most {MAX_SENSORS_JSON // 1024} kB).")
    return out


def clean_imported_sensors(sensors):
    """An imported project's sensors: the limits of clean_sensors (8, 16 kB) so a pose can be saved into
    them later; the "kinect" pose (if it is an object) checked, with what's missing filled in the way
    people.SensorPose reads it (its default position and direction, mirror off); everything else (a
    top-level note, another source) kept as it is."""
    from people import DEFAULT_POSE
    if not isinstance(sensors, dict):
        raise ProjectError("sensors must be an object, like {\"kinect\": {\"x\": 0, \"y\": 3.9, \"yaw\": -40}}.")
    if len(sensors) > MAX_SENSORS:
        raise ProjectError(f"At most {MAX_SENSORS} sensors.")
    if len(json.dumps(sensors, ensure_ascii=False)) > MAX_SENSORS_JSON:
        raise ProjectError(f"The sensors are too big (at most {MAX_SENSORS_JSON // 1024} kB).")
    out = dict(sensors)
    k = sensors.get("kinect")
    if isinstance(k, dict):
        pose = {"x": DEFAULT_POSE["x"], "y": DEFAULT_POSE["y"], **k}
        if pose.get("look_at") is None and pose.get("yaw") is None:
            pose["look_at"] = list(DEFAULT_POSE["look_at"])
            if [pose["x"], pose["y"]] == pose["look_at"]:      # (standing on the default's point: facing +x)
                pose = {**pose, "look_at": None, "yaw": 0}
        out["kinect"] = clean_sensors({"kinect": pose})["kinect"]
    return out


def _sensors_fit(old):
    """A sensors file that a new pose can be saved into (not over the limits)."""
    try:
        return (isinstance(old, dict) and len(old) <= MAX_SENSORS
                and len(json.dumps(old, ensure_ascii=False)) <= MAX_SENSORS_JSON)
    except (TypeError, ValueError):
        return False


def _sensors_fit_or_raise(old):
    if not _sensors_fit(old):
        raise ProjectError("The sensors file is over the limits.")


def clean_effect(f):
    """One of a project's own effects in the shape the effects library (fx.FXStore) and the engine expect,
    whatever a file says: missing fields get defaults, a node graph must hold together."""
    import graph                                   # (late: graph imports scenes)
    from scenes import SCENE_INFO
    name = clean_name(f["name"] or f["id"])
    if not FX_ID_RE.fullmatch(f["id"]):
        raise ProjectError(f"Effect “{name}” has a strange id.")
    scene = f.get("scene")
    if scene == "graph":
        errors = graph.validate(f.get("graph"))
        if errors:
            raise ProjectError(f"The node graph of “{name}” doesn't hold together: {errors[0].get('message')}")
    elif scene not in SCENE_INFO:
        scene = "glow"
    hexes = [c for c in (f.get("colors") or []) if isinstance(c, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", c)][:5]
    def num(v):
        try:
            v = float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None
        except OverflowError:
            v = None
        return int(min(100, max(0, v))) if v is not None and math.isfinite(v) else 50
    words = lambda v: [w.strip()[:24] for w in v if isinstance(w, str) and w.strip()][:12] if isinstance(v, list) else []
    known = {"id", "name", "description", "kind", "scene", "source", "colors", "speed", "energy", "audio",
             "genres", "tags", "builtin", "calm_safe", "graph", "by"}
    return {**{k: v for k, v in f.items() if k not in known},
            "id": f["id"], "name": name, "description": str(f.get("description") or "")[:120], "kind": "music",
            "scene": scene, "source": f.get("source") if f.get("source") in EFFECT_SOURCES else "album",
            "colors": hexes, "speed": num(f.get("speed")), "energy": num(f.get("energy")),
            "audio": bool(f.get("audio")), "genres": words(f.get("genres")), "tags": words(f.get("tags")),
            "builtin": False, "calm_safe": bool(f.get("calm_safe")), "graph": f.get("graph") if scene == "graph" else None,
            "by": str(f["by"])[:40] if isinstance(f.get("by"), str) and f["by"].strip() else None}


def clean_fx(fx):
    if fx is None:
        return {"custom": [], "pool": {}}
    if not isinstance(fx, dict) or not isinstance(fx.get("custom", []), list) or not isinstance(fx.get("pool", {}), dict):
        raise ProjectError("fx must be {custom: [...], pool: {...}}.")
    if len(fx.get("custom", [])) > MAX_FX:
        raise ProjectError(f"At most {MAX_FX} effects in a project.")
    custom, ids = [], set()
    for i, f in enumerate(fx.get("custom", [])):
        if not isinstance(f, dict) or not isinstance(f.get("id"), str) or not isinstance(f.get("name"), str):
            raise ProjectError(f"Effect {i + 1} needs an id and a name.")
        if f["id"] in ids:
            raise ProjectError(f"Two effects have the id {f['id']}.")
        ids.add(f["id"])
        custom.append(clean_effect(f))
    pool = {k: bool(v) for k, v in fx.get("pool", {}).items() if isinstance(k, str)}
    return {"custom": custom, "pool": pool}


def _mended(settings):
    """The project's own settings for a copy or an export: one that is broken by hand as it is read here, so that they can be opened."""
    return {**settings, **{k: lenient_setting(settings, k) for k in OWN_SETTINGS if settings.get(k) is not None}} if isinstance(settings, dict) else settings


def clean_settings(settings, stored=False):
    """stored: read from a project's own file, where one broken by hand never stands in the way (lenient_setting)."""
    if settings is None:
        return {**json.loads(json.dumps(DEFAULT_SETTINGS)), "calm": default_calm()}
    if not isinstance(settings, dict):
        raise ProjectError("settings must be an object.")
    out = {**{k: v for k, v in settings.items() if k not in DEFAULT_SETTINGS}, **json.loads(json.dumps(DEFAULT_SETTINGS))}
    loc = settings.get("location")
    if isinstance(loc, dict):
        out["location"] = {"name": str(loc.get("name", ""))[:MAX_NAME],
                           "lat": _num(loc.get("lat", 0), "Latitude", -90, 90),
                           "lon": _num(loc.get("lon", 0), "Longitude", -180, 180)}
    if isinstance(settings.get("price_area"), str):
        out["price_area"] = settings["price_area"][:8]
    night = settings.get("night")
    if isinstance(night, dict):
        hhmm = re.compile(r"^([01]?\d|2[0-3]):([0-5]\d)$")
        st, en = night.get("start", "22:00"), night.get("end", "08:00")
        if not (isinstance(st, str) and hhmm.match(st) and isinstance(en, str) and hhmm.match(en)):
            raise ProjectError("Night start and end must look like 22:00.")
        out["night"] = {"on": bool(night.get("on", True)), "start": st, "end": en}
    out["calm"] = clean_calm(settings.get("calm"))
    for key, clean in OWN_SETTINGS.items():           # (only where they were set: a project without them is as it was)
        if out.get(key) is not None:
            out[key] = lenient_setting(out, key) if stored else clean(out[key])
        else:
            out.pop(key, None)
    return out


# ------------------------------------------------- the strobe limit and the delays of a project ----
# docs/projects.md, "Strobe limit" and "Delays". In the settings of every project, the office's too (state.json "settings").
MIN_DELAY, MAX_DELAY = -500, 1000                # ms


def _whole(v, what, lo, hi):
    if isinstance(v, bool) or not isinstance(v, (int, float)) or v != v or abs(v) > 1e9 or int(v) != v or not lo <= v <= hi:
        raise ProjectError(f"{what} must be a whole number from {lo} to {hi}.")
    return int(v)


def clean_strobe_limit(v):
    """{"on": bool, "per_second": 1..10}, or ProjectError. None: off, 3."""
    if v is None:
        v = {}
    if not isinstance(v, dict):
        raise ProjectError("strobe_limit must be {\"on\": true or false, \"per_second\": 1 to 10}.")
    on = v.get("on", False)
    if not isinstance(on, bool):
        raise ProjectError("Strobe limit: on must be true or false.")
    return {"on": on, "per_second": _whole(v.get("per_second", strobe.USUAL), "Strobe limit: flashes a second", strobe.LOW, strobe.HIGH)}


def clean_delays(v):
    """{"sound_ms", "light_ms"}: how late the sound and the light of a venue are, or ProjectError. None: both 0."""
    if v is None:
        v = {}
    if not isinstance(v, dict):
        raise ProjectError("delays must be {\"sound_ms\": milliseconds, \"light_ms\": milliseconds}.")
    return {k: _whole(v.get(k, 0), f"Delays: {name}", MIN_DELAY, MAX_DELAY) for k, name in (("sound_ms", "the sound's"), ("light_ms", "the light's"))}


OWN_SETTINGS = {"strobe_limit": clean_strobe_limit, "delays": clean_delays}


def lenient_setting(settings, key):
    """One of OWN_SETTINGS out of a project's settings. One broken by hand never raises: a strobe limit is then on at its
    usual value (the safe side, as Calm), the delays 0."""
    try:
        return OWN_SETTINGS[key]((settings or {}).get(key))
    except (ProjectError, TypeError, ValueError, AttributeError):
        return OWN_SETTINGS[key]({"on": True} if key == "strobe_limit" else None)


# ------------------------------------------------------------------ Calm per project ----
# A project's Calm (docs/projects.md, "Calm"): {"on": bool, "times": [{"from": "HH:MM", "to": "HH:MM", "on": bool}]}.
# The window that covers the current time (local) decides; outside every window `on` does. A window may pass midnight.
# Projects keep it in settings.json, the office in state.json (its old `calm: true/false` reads as {"on": that}).
MAX_CALM_TIMES = 4
_HHMM = re.compile(r"^([01]?\d|2[0-3]):([0-5]\d)$")


def default_calm():
    return {"on": True, "times": []}


def clean_calm(calm):
    """A project's Calm, clean, or ProjectError. None: on, no times; true/false: the old format."""
    if calm is None:
        return default_calm()
    if isinstance(calm, bool):
        return {"on": calm, "times": []}
    if not isinstance(calm, dict):
        raise ProjectError("calm must be {\"on\": true or false, \"times\": [...]}.")
    on = calm.get("on", True)
    if not isinstance(on, bool):
        raise ProjectError("Calm: on must be true or false.")
    times = calm.get("times", [])
    if times is None:
        times = []
    if not isinstance(times, list):
        raise ProjectError("Calm: times must be a list.")
    if len(times) > MAX_CALM_TIMES:
        raise ProjectError(f"Calm: at most {MAX_CALM_TIMES} time windows.")
    out = []
    for i, w in enumerate(times):
        what = f"Calm, time window {i + 1}"
        if not isinstance(w, dict):
            raise ProjectError(f"{what} isn't an object.")
        ends = []
        for k, label in (("from", "From"), ("to", "Until")):
            v = w.get(k)
            m = _HHMM.match(v.strip()) if isinstance(v, str) and len(v) <= 8 else None
            if m is None:
                raise ProjectError(f"{what}: {label} must be a time like 22:00.")
            ends.append(f"{int(m.group(1)):02d}:{m.group(2)}")
        if ends[0] == ends[1]:
            raise ProjectError(f"{what}: it starts and ends at the same time.")
        won = w.get("on")
        if not isinstance(won, bool):
            raise ProjectError(f"{what}: on must be true or false.")
        out.append({"from": ends[0], "to": ends[1], "on": won})
    return {"on": on, "times": out}


def lenient_calm(calm):
    """clean_calm, but a value broken by hand reads as Calm on (the safe side), never an error."""
    try:
        return clean_calm(calm)
    except (ProjectError, TypeError, ValueError, AttributeError):
        return default_calm()


def _minutes(hhmm):
    h, m = hhmm.split(":")
    return int(h) * 60 + int(m)


def _covers(w, now):
    """Does window w cover the local time of epoch `now`? (from..to, passing midnight when to < from)"""
    t = time.localtime(now)
    cur = t.tm_hour * 60 + t.tm_min
    a, b = _minutes(w["from"]), _minutes(w["to"])
    return (a <= cur < b) if a < b else (cur >= a or cur < b)


def calm_window(calm, now=None):
    """The time window of a clean Calm that covers `now` (epoch, local time), or None. The first one listed wins."""
    now = time.time() if now is None else now
    return next((w for w in calm.get("times") or [] if _covers(w, now)), None)


def calm_until(w, now=None):
    """When window w (covering `now`) ends: the epoch of the next `to` after now (local time, DST-safe)."""
    now = time.time() if now is None else now
    t = time.localtime(now)
    h, m = (int(x) for x in w["to"].split(":"))
    for days in (0, 1, 2):
        end = time.mktime((t.tm_year, t.tm_mon, t.tm_mday + days, h, m, 0, 0, 0, -1))
        lt = time.localtime(end)
        if (lt.tm_hour, lt.tm_min) != (h, m):
            # a `to` in the hour skipped when the clocks go forward (02:30 doesn't exist; C libraries read it as 01:30
            # or 03:30): the window ends at the first minute after now outside it, here 03:00
            x = max(now, end - 7200)
            x = x - x % 60 + 60
            while x < end + 7200 and _covers(w, x):
                x += 60
            if x > now:
                return x
        elif end > now:
            return end
    return now + 86400


def calm_now(calm, now=None):
    """(the value in effect, why: "schedule" or "manual") of a clean Calm with no hold and no show."""
    w = calm_window(calm, now)
    return (w["on"], "schedule") if w is not None else (calm["on"], "manual")


def calm_can_be_off(calm, shows=()):
    """Can Calm ever be off in this project: off by hand, a window that turns it off, or a show cue that does? (A
    control's flash action is refused when saved otherwise.)"""
    return (not calm["on"] or any(not w["on"] for w in calm["times"])
            or any(q.get("calm") is False for s in shows for q in s.get("cues") or []))


def migrate(doc):
    """Bring an older project document up to VERSION. Version 1 is the first: nothing to do yet, but every
    import goes through here so later versions only add a step."""
    v = doc.get("version")
    if isinstance(v, bool) or not isinstance(v, int) or v < 1:
        raise ProjectError("This file has no valid version number.")
    if v > VERSION:
        raise ProjectError(f"This project was saved by a newer version of Lightshaders (format version {v}); "
                           f"this one reads up to version {VERSION}. Update Lightshaders to open it.")
    return doc


def validate(doc, pace=None):
    """A project document (an export, or an import) -> its clean parts, or ProjectError."""
    if not isinstance(doc, dict):
        raise ProjectError("That isn't a Lightshaders project (not a JSON object).")
    if doc.get("format") != FORMAT:
        raise ProjectError("That isn't a Lightshaders project file.")
    doc = migrate(doc)
    import outputs
    out = {"name": clean_name(doc.get("name", "")),
           "devices": clean_devices(outputs.expand_profiles(doc.get("devices", []), doc.get("fixtures")),
                                    keep_broken=True),     # (as its export wrote them; fixtures by reference: by_reference)
           "layout": clean_layout(doc.get("layout")),
           "fx": clean_fx(doc.get("fx")),
           "settings": clean_settings(doc.get("settings"))}
    import limits
    if isinstance(doc.get("layout"), dict) and (n := limits.unread(doc["layout"].get("limits"))):
        out["areas_unread"] = n                        # (left out of its layout; import_file says so)
    out["groups"] = clean_groups(doc.get("groups"), out["devices"])
    out["controls"] = clean_controls(doc.get("controls"), fx_ids_of(out["fx"]), prune=True)
    sensors = doc.get("sensors")
    if sensors is not None:
        out["sensors"] = clean_imported_sensors(sensors)
    if doc.get("shows") is not None:                   # (still version 1: older files have no shows)
        import timeline
        out["shows"] = timeline.clean_shows(doc["shows"])
    import outputs
    if doc.get("universes") is not None:               # the fixtures' DMX universes (phase 14a)
        out["universes"] = outputs.clean_universes(doc["universes"])
    # (a fixture whose universe isn't in the file is kept: the Patch lists it without a universe, to be given one)
    outputs.check_universes([], out["devices"], (), out.get("universes", ()))
    if doc.get("outputs") is not None:                 # (the same: older files have none)
        out["outputs"] = outputs.clean_outputs(doc["outputs"])
    if doc.get("fixtures") is not None:                # its own DMX fixture profiles (the same)
        out["fixtures"] = outputs.clean_profiles(doc["fixtures"])
    if doc.get("inputs") is not None:                  # OSC, Art-Net and sACN in (netin.py; the same)
        out["inputs"] = clean_inputs(doc["inputs"])
    if doc.get("hands") is not None:                   # trained gestures and the camera's room rectangle (hands.py)
        out["hands"] = clean_hands(doc["hands"])
    if doc.get("projection") is not None:              # the projection setup (phase 13)
        out["projection"] = clean_projection(doc["projection"])
        if isinstance(doc["projection"], dict) and doc["projection"].get("media") is not None:
            out["projection_media"] = clean_manifest(doc["projection"]["media"])   # (an export's list of media files)
    if doc.get("looks") is not None:                   # the programmer's palettes and looks (phase 15)
        import programmer
        out["looks"] = programmer.clean_doc(doc["looks"], None, pace)
    extra = {k: v for k, v in doc.items() if k not in META_KEYS and k not in SECTIONS}
    if extra:
        out["extra"] = extra                       # fields a newer version of Lightshaders wrote: kept, passed on in exports
    # (one cap for what a phase-3 version of Lightshaders reads as unknown fields, controls included, so it opens this file)
    if len(json.dumps([sensors, extra, doc.get("controls")] + ([doc["outputs"]] if doc.get("outputs") is not None else []),
                      ensure_ascii=False)) > MAX_EXTRA:
        raise ProjectError(f"The sensors, controls and unknown fields are too big (at most {MAX_EXTRA // 1024} kB).")
    return out


def parse(raw, pace=None):
    """Bytes or text of a .roomlights file -> validated parts (or ProjectError)."""
    if isinstance(raw, (bytes, bytearray)):
        if len(raw) > MAX_IMPORT:
            raise ProjectError(f"The file is too big (at most {MAX_IMPORT // (1024 * 1024)} MB).")
        try:
            raw = raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            raise ProjectError("The file isn't text (UTF-8).") from None
    if len(raw) > MAX_IMPORT:
        raise ProjectError(f"The file is too big (at most {MAX_IMPORT // (1024 * 1024)} MB).")
    doc = loads(raw)
    try:
        return validate(doc, pace)
    except ProjectError:
        raise
    except (TypeError, ValueError, OverflowError, AttributeError, KeyError):       # a backstop: never a 500
        raise ProjectError("The file has a value Lightshaders can't read.") from None


def _no_constant(name):
    raise ProjectError(f"The file has a number that isn't finite ({name}).")


def loads(raw):
    """Strict JSON text -> a value, or ProjectError (NaN/Infinity, huge numbers, broken text, deep nesting)."""
    try:
        doc = json.loads(raw, parse_constant=_no_constant)      # numbers are checked in one pass below (fast)
    except ProjectError:
        raise
    except ValueError as e:
        raise ProjectError(f"The file isn't JSON (line {getattr(e, 'lineno', '?')}).") from None
    except RecursionError:
        raise ProjectError(f"The file is nested too deeply (at most {MAX_DEPTH} levels).") from None
    return check_text_fast(doc, raw) if len(raw) > 64 * 1024 else check_text(doc)


# ------------------------------------------------------------------ geometry ----
def scan_points(t):
    """A scanned tube's LED positions (its "xyz") with its "adjust" applied (shapes.py). An adjust that isn't
    valid (a hand-edited file) is left out, so the tube stays where it was scanned. Raises like np.array for a
    tube without usable positions; without an adjust it is exactly np.array(xyz, float)."""
    import shapes
    arr = np.array(t["xyz"], float)
    if t.get("adjust") is None or arr.ndim != 2 or arr.shape[1:] != (3,):
        return arr
    try:
        adj = shapes.clean_adjust(t["adjust"])
    except shapes.ShapeError:
        return arr
    return shapes.adjusted(arr, adj)


def _baked(t):
    """A scanned tube with its adjust applied to its xyz (for an export: what another program reads)."""
    if not isinstance(t, dict) or t.get("shape") is not None or t.get("adjust") is None:
        return t
    try:
        return {**{k: v for k, v in t.items() if k != "adjust"}, "xyz": scan_points(t).round(4).tolist()}
    except (TypeError, ValueError, OverflowError, KeyError):
        return t


def _tube_xyz(t, n):
    """A tube's LED positions for a strip of n LEDs: from its shape if it has a valid one (a drawn tube
    follows a new LED count, e.g. one set in WLED), else its xyz if that has exactly n points; else None."""
    if t.get("shape") is not None:
        import shapes
        try:
            return np.asarray(shapes.points(shapes.clean(t["shape"]), n, MAX_NET_LEDS), float)
        except (shapes.ShapeError, TypeError, ValueError, OverflowError):
            pass
    try:
        arr = np.asarray(t.get("xyz"), dtype=float)
        if arr.shape != (n, 3) or not np.isfinite(arr).all():
            return None
        return scan_points(t) if t.get("adjust") is not None else arr
    except (TypeError, ValueError, OverflowError):
        return None


def match_tubes(devices, layout):
    """Which layout tube each strip uses, in show order (devices in order, their strips in order): a tube
    with "mac"/"output" belongs to that strip; a strip with no such tube takes the tube at its own place in
    the list if that one has no "mac" (the office's layout: the k-th tube is the k-th strip, as always).
    -> [tube dict or None per strip]; None when there's no tube or its LED count differs."""
    raw = layout.get("tubes") if isinstance(layout, dict) else None
    raw = raw if isinstance(raw, list) else []
    keyed = {(t["mac"], t.get("output")): t for t in raw if isinstance(t, dict) and isinstance(t.get("mac"), str)
             and isinstance(t.get("output"), int)}             # (a hand-edited "output": [1] can't break the list)
    out, k = [], 0
    for d in devices:
        for j, n in enumerate(d["strips"]):
            t = keyed.get((d.get("mac"), j + 1))
            if t is None and k < len(raw) and isinstance(raw[k], dict) and "mac" not in raw[k]:
                t = raw[k]
            out.append(t if t is not None and _tube_xyz(t, n) is not None else None)
            k += 1
    return out


def positions(devices, layout):
    """Where every strip's LEDs hang, in show order (match_tubes). A strip without a tube, or whose tube has
    another LED count, gets a straight line of its own instead (so a new or virtual device shows up
    somewhere until it's mapped), one beside the other, 35 cm apart."""
    sizes = [n for d in devices for n in d["strips"]]
    out, unmapped = [], 0
    for n, t in zip(sizes, match_tubes(devices, layout)):
        arr = _tube_xyz(t, n) if t is not None else None
        if arr is not None:
            out.append(arr)
        else:
            y = 0.3 + 0.35 * unmapped
            out.append(np.column_stack([np.arange(n) * LED_SPACING + 0.2, np.full(n, y), np.zeros(n)]))
            unmapped += 1
    return out


def keyed_layout(devices, layout):
    """The layout with every strip's tube bound to it by "mac"/"output" (tubes no strip uses are dropped),
    so reordering or adding devices never moves a mapping. Used before device edits in a project."""
    lay = layout if isinstance(layout, dict) else {"units": "m", "tubes": []}
    tubes = []
    for (mac, o), t in zip([(d["mac"], j + 1) for d in devices for j in range(len(d["strips"]))], match_tubes(devices, lay)):
        if t is not None:
            tubes.append({**t, "mac": mac, "output": o})
    return {**lay, "tubes": tubes}


# ------------------------------------------------------------------ the store ----

OFFICE_BACKUPS = 5                                  # layout.before-*.json copies kept in mapping/ (the newest)
_BACKUP_NAME = re.compile(r"layout\.before-\d{8}-\d{6}(?:-\d+)?\.json")


def _prune_backups(folder, keep):
    """Delete all but the newest `keep` layout.before-<time>.json copies in folder. Only names of exactly that form
    are touched (never layout.json itself)."""
    files = [f for f in Path(folder).iterdir() if f.is_file() and _BACKUP_NAME.fullmatch(f.name)]
    files.sort(key=lambda f: (f.stat().st_mtime, f.name), reverse=True)
    for f in files[keep:]:
        try:
            f.unlink()
        except OSError:
            pass

class Store:
    """All projects: the office (files where they always were, read-only here) and projects/<id>/. office=False: an
    installation without one (paths.py), where "office" is no project."""

    def __init__(self, root, office=True):
        self.root, self.office = Path(root), office
        self.dir = self.root / "projects"
        self.lock = threading.RLock()
        self.written = {}                           # devices.json -> the list last written (for the engine: no second read)
        self._good = {}                             # outputs.json -> its last good content
        self._unlocks = {}                          # the office's mapping: unlock token -> the copy its first save kept
        self._proj = {}                             # pid -> projection cache entry (see _projection_entry)
        self._proj_due = {}                         # pid -> when its edit in memory is written (set_projection defer)
        self._proj_first = {}                       # pid -> when its oldest edit not written yet came
        self._proj_wake = threading.Event()
        self._proj_thread = None
        self.looks_lock = threading.RLock()             # one looks file is read or saved at a time. It takes long, so never
                                                        # inside self.lock (which the state waits for): looks_lock first
        self.pace = lambda: None                        # () -> called before a big section is encoded (engine: between_frames)
        self._sweep()

    def _sweep(self):
        """Leftovers of a create or delete that was cut off (a crash, a file held open on Windows)."""
        if self.dir.is_dir():
            for p in self.dir.iterdir():
                if p.is_dir() and (p.name.startswith(".new-") or p.name.startswith(".deleted-")):
                    shutil.rmtree(p, ignore_errors=True)

    # -- where things are
    def office_paths(self):
        if not self.office:
            raise ProjectError("No such project.")
        r = self.root
        return {"devices": r / "devices.json", "layout": r / "mapping" / "layout.json", "fx": r / "fx.json",
                "sensors": r / "mapping" / "sensors.json", "state": r / "state.json",
                "groups": r / "mapping" / "groups.json", "controls": r / "mapping" / "controls.json",
                "shows": r / "mapping" / "shows.json", "outputs": r / "mapping" / "outputs.json",
                "fixtures": r / "mapping" / "fixtures.json", "inputs": r / "mapping" / "inputs.json",
                "hands": r / "mapping" / "hands.json", "projection": r / "mapping" / "projection.json",
                "universes": r / "mapping" / "universes.json", "looks": r / "mapping" / "looks.json"}

    def _is_office(self, p):
        return self.office and p["devices"] == self.office_paths()["devices"]

    def paths(self, pid):
        """The files a project keeps (what the engine reads and writes when it runs that project)."""
        if pid == OFFICE:
            return self.office_paths()
        d = self._folder(pid)
        return {"devices": d / "devices.json", "layout": d / "layout.json", "fx": d / "fx.json",
                "sensors": d / "sensors.json", "settings": d / "settings.json", "meta": d / "project.json",
                "groups": d / "groups.json", "controls": d / "controls.json", "shows": d / "shows.json",
                "outputs": d / "outputs.json", "fixtures": d / "fixtures.json", "inputs": d / "inputs.json",
                "hands": d / "hands.json", "projection": d / "projection.json", "universes": d / "universes.json",
                "looks": d / "looks.json"}

    def recordings(self, pid):
        """recording.Shelf: the project's recordings (docs/recordings.md). They aren't part of its exported file."""
        import recording
        return recording.Shelf(self.office_paths()["layout"].parent / "recordings" if pid == OFFICE else self._folder(pid) / "recordings")

    def _folder(self, pid):
        if not isinstance(pid, str) or not ID_RE.match(pid) or pid == OFFICE:
            raise ProjectError("No such project.")
        d = (self.dir / pid).resolve()
        if d.parent != self.dir.resolve():          # belt and braces: the id can't leave projects/
            raise ProjectError("No such project.")
        return d

    def exists(self, pid):
        if pid == OFFICE:
            return self.office
        try:
            return (self._folder(pid) / "project.json").is_file()
        except ProjectError:
            return False

    # -- reading
    def meta(self, pid):
        if pid == OFFICE and self.office:
            m = _as(_read(self.dir / "office.json", {}), dict, {})     # only a display name, kept apart from the office's files
            name = m.get("name") if isinstance(m.get("name"), str) and m["name"].strip() else None
            return {"name": (name or OFFICE_NAME)[:MAX_NAME], "created": None, "office": True, "renamed": bool(name)}
        if not self.exists(pid):
            raise ProjectError("No such project.")
        m = _as(_read(self.paths(pid)["meta"], {}), dict, {})
        name = m.get("name")
        name = " ".join(name.split())[:MAX_NAME] if isinstance(name, str) else ""
        v = m.get("version")
        out = {"name": name or pid, "created": m.get("created"), "example": bool(m.get("example")),
               "office": False}
        if isinstance(v, int) and not isinstance(v, bool) and v > VERSION:
            out["newer"] = v                       # made by a newer version of Lightshaders: shown, never written or run
        extra = {k: v for k, v in m.items() if k not in META_KEYS and k not in SECTIONS}
        if extra:
            out["extra"] = extra
        return out

    def read(self, pid):
        """Everything a project holds, leniently: an entry broken by hand is left out of layout, groups, universes and
        the rest, while "devices" are as stored (any dict with a mac and strips), so a broken fixture reaches
        outputs.patch, which lists it as "broken", and the sender, which leaves it out. Writes nothing, with one
        exception: a project that
        still has fixtures of phases 9-13 is converted once (_migrate: universes.json, then devices.json, the old
        one kept as devices.pre-14a.json)."""
        self._warm_looks(pid)
        with self.lock:
            p = self.paths(pid)
            if pid == OFFICE:
                state = _as(_read(p["state"], {}), dict, {})
                settings = {**DEFAULT_SETTINGS, **_as(state.get("settings"), dict, {}),
                            "calm": lenient_calm(state.get("calm"))}          # (the office keeps it apart, in state.json)
            else:
                if not self.exists(pid):
                    raise ProjectError("No such project.")
                settings = _as(_read(p["settings"], None), dict, None)
            # a hand-edited or half-broken file must not break the list: keep what makes sense
            self._migrate(p)                        # (fixtures of phases 9-13 move to universes.json, once)
            devices = self._devices(p)
            layout = self._layout(p)
            if not isinstance(layout.get("tubes"), list):
                layout = {**layout, "tubes": []}
            fx = _as(_read(p["fx"], None), dict, {"custom": [], "pool": {}})
            fx = {**fx, "custom": _as(fx.get("custom"), list, []), "pool": _as(fx.get("pool"), dict, {})}
            groups = [g for g in prune_groups(_as(_read(p["groups"], []), list, []), devices)
                      if isinstance(g.get("id"), str)]
            parts = {"devices": devices, "layout": layout, "fx": fx, "settings": settings, "groups": groups,
                     "controls": self._controls(p, fx), "shows": self._shows(p), "outputs": self._outputs(p),
                     "fixtures": self._fixtures(p), "inputs": self._inputs(p), "hands": self._hands(p),
                     "projection": self._projection_entry(pid, p)["doc"], "universes": self._universes(p),
                     "looks": self._looks(p)}
            sensors = _as(_read(p["sensors"], None), dict, None)
            if sensors is not None:
                parts["sensors"] = sensors
            return {**self.meta(pid), "id": pid, **parts}

    _LAYOUT_READ = {}                                # path -> the text of the last layout.json that could be read

    @classmethod
    def _layout(cls, p):
        """layout.json, leniently. While another program holds it open: as it was last read, never none, or heads would lose
        their places and with them what is off limits to them (not remembered by the caller: unread())."""
        raw = _read_file(p["layout"])
        if raw is _LOCKED:
            raw = cls._LAYOUT_READ.get(str(p["layout"]))
            raw = json.loads(raw) if raw is not None else None
        elif isinstance(raw, dict):
            if len(cls._LAYOUT_READ) > 32:
                cls._LAYOUT_READ.clear()
            cls._LAYOUT_READ[str(p["layout"])] = json.dumps(raw)      # (as text: callers may change what they get)
        else:
            cls._LAYOUT_READ.pop(str(p["layout"]), None)
        return _as(raw, dict, {"units": "m", "tubes": []})

    def _layout_to_change(self, p):
        """layout.json before something of it is replaced: refused while it can't be read, or the rest of it would be lost."""
        raw = _read_file(p["layout"])
        if raw is _LOCKED:
            raise self._locked(p["layout"])
        return raw if isinstance(raw, dict) else None

    def held(self, pid):
        """The files of a project that another program holds open right now, so that they can't be read."""
        out = []
        for path in self.paths(pid).values():
            try:
                with open(path, "rb"):
                    pass
            except FileNotFoundError:
                pass
            except OSError:
                if Path(path).is_file():
                    out.append(Path(path))
        return out

    @staticmethod
    def _read_part(path, kind, default):
        """A project file an edit is about to rewrite: missing -> default; there but unreadable (broken by
        hand) -> ProjectError, so it is never silently replaced."""
        if not Path(path).exists():
            return default
        v = _read(path, _BROKEN)
        if v is _BROKEN or not isinstance(v, kind):
            raise ProjectError(f"{Path(path).name} of this project can't be read (it was changed by hand?): "
                               f"fix or delete it first.")
        return v

    @staticmethod
    def _keep_aside(path, kind, clean):
        """Before Setup saves over a project file: if the one there was broken by hand (not JSON, the wrong
        type, or not valid), a copy is kept next to it as <name>.broken-<time>.json, so nothing is lost."""
        path = Path(path)
        if not path.exists():
            return None
        v = _read(path, _BROKEN)
        try:
            if v is not _BROKEN and isinstance(v, kind):
                clean(v)
                return None
        except ProjectError:
            pass
        stamp = time.strftime("%Y%m%d-%H%M%S")
        dest, n = path.with_name(f"{path.stem}.broken-{stamp}.json"), 1
        while dest.exists():
            n += 1
            dest = path.with_name(f"{path.stem}.broken-{stamp}-{n}.json")
        shutil.copyfile(path, dest)
        return dest

    @staticmethod
    def _controls(p, fx=None):
        """The controls file, leniently (a hand-broken one reads as none; Store.check refuses it), with
        actions that play an effect the library no longer has dropped."""
        if fx is None:
            fx = _as(_read(p["fx"], None), dict, {})
        try:
            return clean_controls(_as(_read(p["controls"], None), list, None), fx_ids_of(fx), prune=True)
        except ProjectError:
            return []

    _PROFILES_READ = {}                              # path -> (stamp, the clean profiles)
    _DEVICES_READ = {}                               # devices.json path -> ((its stamp, the profiles'), devices)
    _UNIVERSES_READ = {}                             # path -> what the file held at the last read of it

    @staticmethod
    def _stamp(path):
        try:
            st = Path(path).stat()
            return st.st_mtime_ns, st.st_size, st.st_ino
        except OSError:
            return None

    @staticmethod
    def _locked(path):
        return ProjectError(f"{Path(path).name} of this project can't be read right now (another program has it open?). "
                            "Nothing was changed: try again in a moment.")

    @classmethod
    def _fixtures(cls, p, sure=False):
        """The project's own fixture profiles, leniently: one broken by hand is left out (its fixtures then can't be
        used: the Patch lists them as broken). Read and checked again only when the file changed (64 profiles of
        32 kB: 2 MB). Each call gets its own list and dicts; the channel lists are shared (never changed in place),
        so the fixtures expanded from them share them too (outputs._key_of). A file that can't be read now gives the
        last profiles read from it, or with sure (a save, which writes them back) ProjectError."""
        profiles, read = cls._fixtures_now(p)
        if sure and not read:
            raise cls._locked(p["fixtures"])
        return profiles

    @classmethod
    def _fixtures_now(cls, p):
        """(_fixtures, could the file be read?)"""
        import outputs
        stamp = cls._stamp(p["fixtures"])
        hit = cls._PROFILES_READ.get(str(p["fixtures"]))
        if stamp is not None and hit is not None and hit[0] == stamp:
            return [dict(x) for x in hit[1]], True
        raw = _read_file(p["fixtures"])
        if raw is _LOCKED:
            return [dict(x) for x in hit[1]] if hit is not None else [], False
        raw = _as(raw, list, [])
        try:
            good = outputs.clean_profiles(raw)
        except (ProjectError, TypeError, ValueError):                 # (any odd value: never a 500)
            good = []
            for x in raw[:outputs.MAX_PROFILES]:
                try:
                    good = outputs.clean_profiles(good + [x])
                except (ProjectError, TypeError, ValueError):
                    pass
        if stamp is not None:
            if len(cls._PROFILES_READ) > 32:
                cls._PROFILES_READ.clear()
            cls._PROFILES_READ[str(p["fixtures"])] = (stamp, good)
        return [dict(x) for x in good], True

    OPEN_ELSEWHERE = "another program has it open?"

    @staticmethod
    def _strict_error(path, clean):
        """What is wrong with a list file of a project (fixtures.json, universes.json), or None: it isn't there, or
        every entry of it is valid."""
        raw = _read_file(path)
        if raw is None and not os.path.lexists(path):
            return None
        if raw is _LOCKED:
            return Store.OPEN_ELSEWHERE
        if raw is _BROKEN or not isinstance(raw, list):
            return "changed by hand?"
        try:
            clean(raw)
        except (ProjectError, TypeError, ValueError) as e:
            return str(e) if isinstance(e, ProjectError) else "changed by hand?"
        return None

    def _strict_patch(self, p):
        """Refuse an export or a copy while devices.json, fixtures.json or universes.json can't be read whole: it would
        leave out the fixtures, profiles or universes that can't, without a word."""
        import outputs
        raw = _read_file(p["devices"], [])
        if raw is _LOCKED:
            raise self._locked(p["devices"])
        if raw is _BROKEN:
            raise ProjectError("devices.json of this project can't be read. Try again in a moment; if it was changed by "
                               "hand, fix it first.")
        for path, clean in ((p["fixtures"], outputs.clean_profiles),
                            (p["universes"], lambda v: outputs.clean_universes(v, derive=True))):
            why = self._strict_error(path, clean)
            if why == self.OPEN_ELSEWHERE:           # (nothing wrong with it: never "delete it")
                raise self._locked(path)
            if why:
                raise ProjectError(f"{path.name} of this project can't be read ({why}). Fix or delete it first.")

    def _outputs_now(self, p):
        """(the project's outputs, what is wrong with the file or None, can the budgets not be trusted?). Without a
        file there are none. A file that can't be read, or isn't valid, never reads as none: the last good outputs
        take over (kept here since the last good read, and in outputs.good.json since the last save)."""
        import outputs
        path = p["outputs"]
        raw = _read(path, _BROKEN)
        if raw is _BROKEN and os.path.lexists(path):     # (held open by a virus scanner or a backup: once more)
            time.sleep(0.02)
            raw = _read(path, _BROKEN)
        if raw is _BROKEN and not os.path.lexists(path):
            self._good.pop(path, None)
            return outputs.clean_outputs(None), None, False
        good = self._good.get(path)
        if good is None:
            try:
                good = outputs.clean_outputs(_as(_read(self._good_copy(path), None), dict, {"osc": 0}))
            except ProjectError:
                good = None
        out, error, capped = outputs.read_outputs(... if raw is _BROKEN else raw, good)
        if error is None:
            self._good[path] = out
        return json.loads(json.dumps(out)), error, capped

    @staticmethod
    def _good_copy(path):
        return path.with_name("outputs.good.json")

    def _outputs(self, p, strict=False):
        """The outputs in use. strict: ProjectError if the file isn't valid as it is."""
        out, error, _ = self._outputs_now(p)
        if strict and error:
            raise ProjectError(f"outputs.json of this project can't be read: {error}")
        return out

    @staticmethod
    def _outputs_rev(p):
        """Changes with every save of the outputs, whoever makes it."""
        try:
            return hashlib.sha1(p["outputs"].read_bytes()).hexdigest()[:12]
        except FileNotFoundError:
            return "none"
        except OSError:
            return "unreadable"

    def _shows(self, p):
        """The shows file, leniently (a hand-broken one keeps its valid shows; Store.check refuses it)."""
        return list(self._show_entry(p)["shows"])

    @classmethod
    def _devices(cls, p, raw=None):
        """devices.json (or raw, read from it), leniently, with its fixtures expanded: devices.json stores a fixture of
        one of the project's own profiles by reference ({"profile", "cells", "values"}, _stored), and an entry of before
        that with its channels in full (both are read; a save writes the first). Read and expanded again only when
        devices.json or fixtures.json changed. Each call gets its own dicts; channel lists are shared."""
        import outputs
        key = None
        if raw is None:
            key = (cls._stamp(p["devices"]), cls._stamp(p["fixtures"]))
            hit = cls._DEVICES_READ.get(str(p["devices"]))
            if key[0] is not None and hit is not None and hit[0] == key:
                return [cls._own(d) for d in hit[1]]
            raw = _read_file(p["devices"], [])
            if raw is _LOCKED:                       # (the last devices read from it, never none; not remembered)
                return [cls._own(d) for d in hit[1]] if hit is not None else []
        out = [d for d in _as(raw, list, [])
               if isinstance(d, dict) and isinstance(d.get("mac"), str) and isinstance(d.get("strips"), list)
               and all(isinstance(n, int) and not isinstance(n, bool) and n > 0 for n in d["strips"])]
        profiles, read = cls._fixtures_now(p)
        out = outputs.expand_profiles(out, profiles)
        if key is not None and key[0] is not None and read:
            if len(cls._DEVICES_READ) > 32:
                cls._DEVICES_READ.clear()
            cls._DEVICES_READ[str(p["devices"])] = (key, out)
        return [cls._own(d) for d in out]

    @staticmethod
    def _own(d):
        """A device the caller may change (its fixture dict too; the channel list is shared)."""
        return {**d, "fixture": dict(d["fixture"])} if isinstance(d.get("fixture"), dict) else dict(d)

    @classmethod
    def _stored(cls, p, devices, profiles=None):
        """devices as devices.json stores them: a fixture whose channels and cells are one of the project's own
        profiles' (profiles, else fixtures.json) by reference (outputs.by_reference), so a 32 kB profile is in the file
        once, not once per fixture. Anything else as it is."""
        import outputs
        return outputs.by_reference(devices, cls._fixtures(p) if profiles is None else profiles)

    def _adopt(self, p, devices):
        """A save's or the conversion's part of outputs.adopt_profiles: fixtures stored with their channels under a
        "c-…" id fixtures.json hasn't got (a project of the first 14a builds, made through the API or by hand) get that
        profile, written to fixtures.json before devices.json, so they keep sending. Never for the office, never on a
        read. A fixtures.json that isn't valid as it is stays as it is, and the fixtures keep their channels in
        devices.json. -> the profiles (None: nothing was made)."""
        import outputs
        if self._is_office(p) or self._strict_error(p["fixtures"], outputs.clean_profiles):
            return None
        have = self._fixtures(p, sure=True)
        if not outputs.orphans(devices, have):
            return None
        profiles, made = outputs.adopt_profiles(devices, have)
        if not made:
            return None
        p["fixtures"].parent.mkdir(exist_ok=True)
        _write(p["fixtures"], profiles)
        return profiles

    _FX_COUNTS = {}                                # fx.json path -> ((mtime, size), count): the list stays quick

    def _effect_count(self, path):
        try:
            st = Path(path).stat()
            stamp = (st.st_mtime_ns, st.st_size)
        except OSError:
            return 0
        hit = self._FX_COUNTS.get(str(path))
        if hit and hit[0] == stamp:
            return hit[1]
        fx = _as(_read(path, None), dict, {})
        n = len(_as(fx.get("custom"), list, []))
        if len(self._FX_COUNTS) > 256:
            self._FX_COUNTS.clear()
        self._FX_COUNTS[str(path)] = (stamp, n)
        return n

    def check(self, pid, start=False):
        """Everything the engine needs to run a project, strictly: raises ProjectError if a file was broken
        by hand (or the folder is from a newer version of Lightshaders), so a broken project never reaches the lights.
        Returns the clean settings. start: it is on the lights already, so a broken outputs.json without a good copy
        doesn't take it off them (its LEDs are then held to 20 %)."""
        if pid == OFFICE:
            return None
        meta = self.meta(pid)
        if meta.get("newer"):
            raise ProjectError(f"“{meta['name']}” was saved by a newer version of Lightshaders (format version {meta['newer']}).")
        p = self.paths(pid)
        self._migrate(p)
        import outputs
        devs = outputs.expand_profiles(_read(p["devices"], []), self._fixtures(p))      # (fixtures by reference: _devices)
        clean_devices(devs, keep_broken=True)       # (a broken fixture sends nothing; the Patch says why)
        lay = _read(p["layout"], _BROKEN) if p["layout"].exists() else None
        if lay is _BROKEN or (lay is not None and not isinstance(lay, dict)):
            raise ProjectError("layout.json of this project can't be read.")
        clean_layout(lay)
        fx = _read(p["fx"], None)
        if fx is not None:
            clean_fx(fx)
        g = _read(p["groups"], _BROKEN) if p["groups"].exists() else None
        if g is _BROKEN or (g is not None and not isinstance(g, list)):
            raise ProjectError("groups.json of this project can't be read.")
        clean_groups(prune_groups(g, clean_devices(devs, keep_broken=True)) if g is not None else None)
        c = _read(p["controls"], _BROKEN) if p["controls"].exists() else None
        if c is _BROKEN or (c is not None and not isinstance(c, list)):
            raise ProjectError("controls.json of this project can't be read.")
        clean_controls(c, fx_ids_of(fx), prune=True)
        with self.lock:
            _, error, capped = self._outputs_now(p)
        if capped and not start:                         # (a broken budget must not run as no budget)
            raise ProjectError(f"outputs.json of this project can't be used: {error}")
        self._strict_shows(p, lights=True)
        return clean_settings(_read(p["settings"], None), stored=True)

    def _strict_shows(self, p, lights=False):
        """Refuse a hand-broken shows.json (not JSON, not a list, a show that isn't valid, or over the limits):
        before a project goes on the lights, and before it is exported or duplicated (which would drop the
        broken shows). lights: a file whose shows are all valid but together over 1 MB (UTF-8 bytes; one that
        was fine counted otherwise) still goes on the lights, with the shows that fit."""
        entry = self._show_entry(p)
        if lights and entry.get("too_big"):
            return                                       # (only over 1 MB in total: the shows that fit play)
        if not entry["strict"]:
            raise ProjectError(entry["error"] or "shows.json of this project can't be read.")

    def _writable(self, pid):
        if self.meta(pid).get("newer"):
            raise ProjectError("This project was saved by a newer version of Lightshaders: update Lightshaders to change it.")

    def summary(self, pid, active=None):
        """For the list: meta, devices and an effects count only (never the layout or sensors)."""
        if not self.exists(pid):
            raise ProjectError("No such project.")
        p, meta = self.paths(pid), self.meta(pid)
        devs = self._devices(p)
        out = {"id": pid, "name": meta["name"], "office": pid == OFFICE, "example": meta.get("example", False),
               "devices": len(devs), "virtual": sum(1 for d in devs if d.get("virtual")),
               "fixtures": sum(1 for d in devs if d.get("fixture") is not None and not d.get("virtual")),
               "leds": sum(sum(d.get("strips", [])) for d in devs),
               "effects": self._effect_count(p["fx"]), "active": pid == (active or self.active())}
        if pid == OFFICE:
            out["renamed"] = meta.get("renamed", False)
        if meta.get("newer"):
            out["newer"] = meta["newer"]
        return out

    def list(self):
        with self.lock:
            ids = [OFFICE] if self.office else []
            if self.dir.is_dir():
                ids += sorted(p.name for p in self.dir.iterdir() if p.is_dir() and ID_RE.match(p.name)
                              and p.name != OFFICE and (p / "project.json").is_file())
            act = self.active()
            return [self.summary(i, act) for i in ids]

    def export(self, pid):
        import outputs
        self._writable(pid)                        # a newer folder is never passed on stamped as version 1
        self._strict_shows(self.paths(pid))        # (a broken shows.json: refused, never silently thinned)
        self._warm_looks(pid)
        with self.lock:
            self._outputs(self.paths(pid), strict=True)
            self._migrate(self.paths(pid))
            self._strict_patch(self.paths(pid))
            self._layout_to_change(self.paths(pid))      # (held open: refused, or what is off limits would be missing without a word)
            data = self.read(pid)
        data["settings"] = _mended(data.get("settings"))
        # (the addresses of network devices, OSC targets and switches stay home)
        data["devices"] = outputs.by_reference([outputs.drop_address(d) if is_network(d) and not outputs.is_fixture(d)
                                                else d for d in data["devices"]], data.get("fixtures"))
        data["universes"] = outputs.universes_without_addresses(data["universes"])
        data["outputs"] = outputs.without_addresses(data["outputs"])
        data["layout"] = {**data["layout"], "tubes": [_baked(t) for t in data["layout"]["tubes"]]}   # (adjusted positions)
        doc = {"format": FORMAT, "version": VERSION, "name": data["name"],
               "exported": time.strftime("%Y-%m-%dT%H:%M:%S"),
               **{k: data[k] for k in SECTIONS if k in data and not (k in ("shows", "fixtures", "universes") and not data[k])
                  and not (k == "outputs" and data[k] == outputs.EMPTY) and not (k == "inputs" and _inputs_default(data[k]))
                  and not (k == "hands" and _hands_default(data[k]))
                  and not (k == "projection" and projection_default(data[k]))
                  and not (k == "looks" and not any(data[k].get(x) for x in ("palettes", "looks", "lists", "pages")))}}
        if "projection" in doc:                    # (which videos and images its sources need: the files stay here, see
            doc["projection"] = {**doc["projection"], "media": self._media_manifest(doc["projection"])}   # media_manifest)
        return {**data.get("extra", {}), **doc}

    def layout_positions(self, pid):
        data = self.read(pid)
        return positions(data["devices"], data["layout"])

    # -- which project the lights run
    def active(self):
        a = self.wanted()
        return a if a is not None and self.exists(a) else self.home()

    def wanted(self):
        """The project active.json names, there or not; None without one (or one that can't be read)."""
        a = _read_file(self.dir / "active.json", {})
        a = a.get("id") if isinstance(a, dict) else None
        return a if isinstance(a, str) else None

    def home(self):
        """The project that runs when none is chosen, or the chosen one is gone: the office, or without one the Demo room (the
        engine makes a new one if it was deleted). Never another room: nobody asked for its lights."""
        return OFFICE if self.office else paths.FIRST

    def new_demo(self, name=None):
        """A fresh Demo room, as it ships: asked for, or nothing else can be run (an installation without an office, whose projects are
        gone or broken). One that is there already stays as it is."""
        with self.lock:
            name = None if name is None else self._unique_name(clean_name(name))
            if not (paths.PROGRAM / paths.FIRST / "project.json").is_file():
                raise ProjectError("The Demo room that comes with Lightshaders is missing. Install Lightshaders again to get it back.")
            if not (self.dir / paths.FIRST).exists():
                return paths.copy_demo(self.dir, name=name)
            i = next(i for i in range(2, 1000) if not (self.dir / f"{paths.FIRST}-{i}").exists())
            return paths.copy_demo(self.dir, f"{paths.FIRST}-{i}", name or self._unique_name("Demo room"))

    def drop_new_demo(self, pid):
        """Takes away a Demo room that new_demo made a moment ago."""
        with self.lock:
            shutil.rmtree(self._folder(pid), ignore_errors=True)

    def set_active(self, pid):
        with self.lock:
            if not self.exists(pid):
                raise ProjectError("No such project.")
            if pid == OFFICE:
                try:
                    (self.dir / "active.json").unlink()
                except FileNotFoundError:
                    pass
            else:
                self.dir.mkdir(exist_ok=True)
                _write(self.dir / "active.json", {"id": pid})

    # -- writing (never the office's own files)
    def _new_id(self, name):
        base = slug(name)
        if base in RESERVED:                       # words the API uses in its paths
            base = f"{base}-project"
        pid, i = base, 2
        lost = self.wanted()                       # (a room deleted by hand while it was on the lights: a new one never takes its place there)
        while self.exists(pid) or (self.dir / pid).exists() or pid == lost:
            pid = f"{base[:36]}-{i}"
            i += 1
        return pid

    def _unique_name(self, name):
        names = {self.meta(i)["name"].lower() for i in [s for s in self._ids()]}
        if name.lower() not in names:
            return name
        i = 2
        while True:
            tail = f" ({i})"
            cand = name[:MAX_NAME - len(tail)].rstrip() + tail     # the number is never cut off
            if cand.lower() not in names:
                return cand
            i += 1

    def _ids(self):
        ids = [OFFICE] if self.office else []
        if self.dir.is_dir():
            ids += [p.name for p in self.dir.iterdir() if p.is_dir() and ID_RE.match(p.name) and p.name != OFFICE
                    and (p / "project.json").is_file()]
        return ids

    def create(self, name, parts=None, example=False):
        """A new project from clean parts (an import, a duplicate) or empty. Returns its id."""
        looks = (parts or {}).get("looks")
        if looks is not None:                          # (megabytes, maybe: before the lock)
            import programmer
            looks = programmer.clean_doc(looks, None, self.pace)
            looks = None if programmer.is_default(looks) else programmer.doc_bytes(looks, self.pace).decode("utf-8")
        with self.lock:
            name = self._unique_name(clean_name(name))
            parts = parts or {}
            pid = self._new_id(name)
            d = self.dir / pid
            tmp = self.dir / f".new-{uuid.uuid4().hex[:8]}"
            tmp.mkdir(parents=True)
            try:
                import outputs
                profs = outputs.clean_profiles(parts.get("fixtures") or [])
                devs = clean_devices(outputs.expand_profiles(parts.get("devices", []), profs), keep_broken=True)
                _write(tmp / "devices.json", outputs.by_reference(devs, profs))
                _write(tmp / "layout.json", _with_areas(clean_layout(parts.get("layout")), parts.get("layout")))
                _write(tmp / "fx.json", clean_fx(parts.get("fx")))
                settings = clean_settings(parts.get("settings"))
                if not (parts.get("settings") or {}).get("night"):
                    settings["night"]["on"] = False    # (only the office is dark from 22:00: elsewhere that is in the middle of a show)
                _write(tmp / "settings.json", settings)
                if parts.get("groups"):
                    _write(tmp / "groups.json", clean_groups(parts["groups"]))
                if parts.get("controls"):
                    _write(tmp / "controls.json", clean_controls(parts["controls"], fx_ids_of(clean_fx(parts.get("fx"))),
                                                                 prune=True))
                if parts.get("sensors") is not None:
                    _write(tmp / "sensors.json", parts["sensors"])
                if parts.get("shows"):  # (one show a line, as the store writes them)
                    import timeline
                    _write_text(tmp / "shows.json", timeline.dumps_shows(timeline.clean_shows(parts["shows"])))
                if parts.get("outputs"):
                    import outputs
                    out = outputs.clean_outputs(parts["outputs"])
                    if out != outputs.EMPTY:
                        _write(tmp / "outputs.json", out)
                        _write(tmp / "outputs.good.json", out)
                if parts.get("fixtures"):
                    import outputs
                    _write(tmp / "fixtures.json", outputs.clean_profiles(parts["fixtures"]))
                if parts.get("universes"):
                    import outputs
                    _write(tmp / "universes.json", outputs.clean_universes(parts["universes"]))
                if parts.get("inputs") is not None and not _inputs_default(parts["inputs"]):
                    _write(tmp / "inputs.json", clean_inputs(parts["inputs"]))
                if parts.get("hands") is not None and not _hands_default(parts["hands"]):
                    _write_hands(tmp / "hands.json", clean_hands(parts["hands"]))
                if looks is not None:
                    _write_text(tmp / "looks.json", looks)
                if parts.get("projection") is not None:
                    pj = clean_projection(parts["projection"])
                    if not projection_default(pj):
                        _write_projection(tmp / "projection.json", pj)
                meta = {"format": FORMAT, "version": VERSION, "name": name, "created": time.strftime("%Y-%m-%dT%H:%M:%S")}
                if example:
                    meta["example"] = True
                meta = {**{k: v for k, v in (parts.get("extra") or {}).items()
                           if k not in META_KEYS and k not in SECTIONS}, **meta}
                _write(tmp / "project.json", meta)
                os.replace(tmp, d)                 # appears whole or not at all
            except BaseException:
                shutil.rmtree(tmp, ignore_errors=True)
                raise
            return pid

    def import_file(self, raw, name=None, report=None):
        """A .roomlights file -> a new project. Real devices lose their addresses: they belong to the
        network the file came from, and Lightshaders finds a device again by its MAC when it's on this one.
        Art-Net and sACN controllers, OSC targets and power switches lose theirs too, until someone sets them."""
        import outputs
        parts = parse(raw, self.pace)
        # fixtures of phases 9-13 (their own protocol, address and universe number) move to universes; then no output
        # keeps an address
        notes = []
        parts["devices"], unis, _ = outputs.migrate_fixtures(parts["devices"], parts.get("universes") or [], notes)
        if unis:
            parts["universes"] = outputs.universes_without_addresses(unis)
        parts["devices"] = [d if d.get("virtual") or outputs.is_fixture(d) else outputs.drop_address(d) if is_network(d)
                            else {**d, "ip": None} for d in parts["devices"]]
        if parts.get("outputs"):
            parts["outputs"] = outputs.without_addresses(parts["outputs"])
        # a fixture stored with its channels under a "c-…" id the file has no profile of (an export of phases 9-13 or
        # of the first 14a builds): those channels become that profile where they check out, so it keeps sending
        try:
            mine = outputs.clean_profiles(parts.get("fixtures") or [])
        except (ProjectError, TypeError, ValueError):
            mine = None                                 # (create says what is wrong with them)
        if mine is not None:
            expanded = outputs.expand_profiles(parts["devices"], mine)
            mine, made = outputs.adopt_profiles(expanded, mine)
            if made:
                parts["fixtures"] = mine
        ids = {x["id"] for x in mine or ()} | {x["id"] for x in outputs.BUILTIN}
        bad = [(d, e) for d in outputs.expand_profiles(parts["devices"], parts.get("fixtures"))
               if isinstance(d, dict) and outputs.looks_like_fixture(d)
               for e in [outputs.fixture_error(d) or (IMPORT_NO_PROFILE if mine is not None and isinstance(d["fixture"], dict)
                                                      and str(d["fixture"].get("profile")).startswith("c-")
                                                      and d["fixture"]["profile"] not in ids else None)] if e]
        for d, e in bad[:IMPORT_NOTES]:                # (kept as broken rows: one note each, then how many more)
            fx = d.get("fixture")
            if isinstance(fx, dict) and str(fx.get("profile")).startswith("c-") and fx["profile"] not in ids:
                e = f"Fixture “{d.get('name') or d.get('mac')}”: {IMPORT_NO_PROFILE}"    # (by reference, not in the file)
            elif e == outputs.BROKEN:
                e = f"Fixture “{d.get('name') or d.get('mac')}”: {e}"
            notes.append(f"{e} It is kept and sends nothing: fix or delete it in Outputs › Patch.")
        if len(bad) > IMPORT_NOTES:
            notes.append(f"{len(bad) - IMPORT_NOTES} more fixtures can't be used either: they are kept and send nothing "
                         "(Outputs › Patch).")
        if parts.get("inputs") is not None:            # (nothing listens on this network until someone turns it on)
            import netin
            parts["inputs"] = netin.all_off(parts["inputs"])
        lost = parts.pop("areas_unread", 0)
        if lost:
            notes.append(f"{lost} of its areas that are off limits for moving heads can’t be read, so {'it isn’t' if lost == 1 else 'they aren’t'} "
                         "in the project: mark what is missing again in Setup › Off limits.")
        media = parts.pop("projection_media", None)
        if media and isinstance(parts.get("projection"), dict):   # (a media feed without its file's name: the manifest's,
            by = {e["id"]: e for e in media}                      # so every browser can say which file to upload again)
            srcs = []
            for x in parts["projection"]["sources"]:
                e = by.get(x.get("media")) if x.get("kind") == "media" else None
                f = x.get("file") if isinstance(x.get("file"), dict) else {}
                if e is not None and e["name"] and not (isinstance(f.get("name"), str) and f["name"].strip()):
                    o = e["original"] or {}
                    x = {**x, "file": {**f, "name": e["name"], **{k: o[k] for k in ("width", "height", "seconds")
                                                                   if k in o and f.get(k) is None}}}
                srcs.append(x)
            parts["projection"] = {**parts["projection"], "sources": srcs}
        if report is not None:                         # (the media files its projection sources show: the caller says
            report["media"] = media or []              # which of them this server's library doesn't have)
            report["notes"] = notes                    # (migrate_fixtures: what the file can't say any more)
        return self.create(name or parts.pop("name"), parts)

    def duplicate(self, pid, name=None):
        self._writable(pid)
        self._strict_shows(self.paths(pid))
        self._warm_looks(pid)
        with self.lock:
            self._outputs(self.paths(pid), strict=True)
            self._migrate(self.paths(pid))
            self._strict_patch(self.paths(pid))
            self._layout_to_change(self.paths(pid))      # (held open: refused, or what is off limits would be missing without a word)
            data = self.read(pid)
        data["settings"] = _mended(data.get("settings"))
        return self.create(name or f"{data['name']} (copy)", {k: data[k] for k in SECTIONS + ("extra",) if k in data})

    def rename(self, pid, name):
        with self.lock:
            name = clean_name(name)
            taken = {self.meta(i)["name"].lower() for i in self._ids() if i != pid}
            if pid != OFFICE and self.office:
                taken |= {OFFICE_NAME.lower(), "vårt kontor"}      # the office's default name, in both languages
            if name.lower() in taken:
                raise ProjectError(f"There is already a project called “{name}”.")
            if pid == OFFICE and self.office:
                self.dir.mkdir(exist_ok=True)
                _write(self.dir / "office.json", {"name": name})
                return
            p = self.paths(pid)
            if not self.exists(pid):
                raise ProjectError("No such project.")
            self._writable(pid)
            meta = _as(_read(p["meta"], {}), dict, {})
            meta["name"] = name
            _write(p["meta"], meta)

    def delete(self, pid):
        with self.lock:
            if not self.exists(pid):
                raise ProjectError("No such project.")
            if pid == OFFICE:
                raise ProjectError("The office can't be deleted.")
            if self.active() == pid:
                raise ProjectError("It's running on the lights: put another project on first.")
            self._proj_due.pop(pid, None)          # (an edit of its projection not written yet: never written now)
            self._proj_first.pop(pid, None)
            self._proj.pop(pid, None)
            self._LAYOUT_READ.pop(str(self.paths(pid)["layout"]), None)      # (a new project may get this id)
            d = self._folder(pid)
            trash = self.dir / f".deleted-{pid}-{int(time.time())}"
            try:
                os.replace(d, trash)               # gone from the list at once; the files go next
            except OSError:
                raise ProjectError("A file of that project is in use; try again in a moment.") from None
            shutil.rmtree(trash, ignore_errors=True)

    # -- Setup: devices, mapping, groups (a project's own files; the office only gets mapping/groups.json)
    def _my_devices(self, p):
        """The device list an edit is about to rewrite (ProjectError if it can't be read: never taken for empty)."""
        self._migrate(p)                            # (fixtures of phases 9-13 move to universes.json first)
        raw = _read_file(p["devices"])
        if raw is _BROKEN or raw is _LOCKED:
            raise ProjectError("devices.json of this project can't be read. Try again in a moment; if it was changed by hand, "
                               "fix it first.")
        self._fixtures(p, sure=True)                # (they give the fixtures their channels)
        return self._devices(p, raw)

    def _editable(self, pid, office_msg="The office's devices and mapping are managed in Settings."):
        if not self.exists(pid):
            raise ProjectError("No such project.")
        if pid == OFFICE:
            raise ProjectError(office_msg)
        self._writable(pid)
        return self.paths(pid)

    def _save_devices(self, p, old, devices, profiles=None):
        """Write a changed device list and keep the mapping and groups with their strips: tubes are bound
        to their strips first (so nothing moves), then tubes and group members of strips that are gone are
        dropped, and drawn tubes follow a new LED count. profiles: the project's own profiles as they will be once
        this save is done (set_fixtures), for _stored. Returns the devices, expanded."""
        devices = clean_devices(devices, kept_broken(old))           # limits for the whole project
        lay = keyed_layout(old, self._read_part(p["layout"], dict, None))
        sizes = _strip_sizes(devices)
        tubes = []
        for t in lay["tubes"]:
            key = (t["mac"], t["output"])
            if key not in sizes:
                continue
            if not t.get("shape") and len(t.get("xyz") or []) != sizes[key]:
                continue                            # a scanned tube that no longer fits: the strip is unmapped
            tubes.append({**t, "leds": sizes[key]} if t.get("shape") else t)
        layout = _with_areas(clean_layout({**lay, "tubes": tubes}, devices), lay)
        groups = prune_groups(self._read_part(p["groups"], list, []), devices)
        groups = clean_groups(groups, devices)
        _write(p["layout"], layout)                 # tubes are keyed, so this also fits the old device list
        if groups or p["groups"].exists():
            _write(p["groups"], groups)
        stored = self._stored(p, devices, profiles if profiles is not None else self._adopt(p, devices))
        _write(p["devices"], stored)                # last: if a write above fails, nothing has moved
        self.written[p["devices"]] = stored
        return devices

    def _save_office_network(self, change, universes=None, profiles=None):
        """Change the Art-Net and sACN controllers and the fixtures in the office's devices.json: change(devices) ->
        devices. Every other entry stays as it is, in discovery.Registry's format; the mapping and groups are not
        touched. universes: the office's universes after the change (for the count of universes)."""
        path = self.office_paths()["devices"]
        import outputs
        # every entry as it is (expanded, never filtered): one clean_devices refuses is refused, as before, not dropped
        old = outputs.expand_profiles(self._read_part(path, list, []), self._fixtures(self.office_paths(), sure=True))
        new = change(old)
        keep = kept_broken(old)
        clean_devices(new, keep)                    # limits for the whole office
        unis = self._universes(self.office_paths(), sure=True)
        outputs.check_universes(clean_devices(old, True), clean_devices(new, keep), unis,
                                unis if universes is None else universes)
        stored = self._stored(self.office_paths(), new, profiles)
        _write_text(path, json.dumps(stored, indent=2).replace("\n", os.linesep))
        self.written[path] = stored
        return new

    def _commit(self, pid, p, change, unis_old, unis_new):
        """Save a change of the devices (change(devices) -> devices) that may need new universes: the devices are checked
        first, then the universes are written, then the devices (a fixture never points at a universe not saved yet)."""
        import outputs
        devices = outputs.expand_profiles(self._read_part(p["devices"], list, []), self._fixtures(p, sure=True)) if pid == OFFICE \
            else self._my_devices(p)
        after = change(devices)
        outputs.check_universes(clean_devices(devices, True), clean_devices(after, kept_broken(devices)), unis_old, unis_new)
        if unis_new != unis_old:
            self._write_universes(p, unis_new)
        if pid == OFFICE:
            return self._save_office_network(change, unis_new)
        return self._save_devices(p, devices, after)

    @staticmethod
    def _old_form(fields):
        """A fixture sent the way phases 9-13 did: its own protocol, address and universe number."""
        u = fields.get("universe")
        return fields.get("protocol") is not None or (isinstance(u, int) and not isinstance(u, bool)) or \
            any(fields.get(k) is not None for k in ("ip", "port", "kind", "priority"))

    def add_network(self, pid, fields):
        """An Art-Net or sACN controller ({"name", "strips", "protocol", "ip"?, "universe"?, ...}: outputs.py), or a DMX
        fixture ({"name", "fixture", "universe": "u-...", "channel"?}; the form of phases 9-13, with "protocol", an address
        and a universe number, finds or makes the universe with exactly that output), added by hand. The office can have
        them too. Returns the new device."""
        import outputs
        with self.lock:
            p = self.office_paths() if pid == OFFICE else self._editable(pid)
            self._my_devices(p)                     # (moves fixtures of phases 9-13 to universes first)
            unis = self._universes(p, sure=True)
            dev = {"mac": "n-" + uuid.uuid4().hex[:8], "name": clean_name(fields.get("name")), "strips": fields.get("strips"),
                   **{k: fields.get(k) for k in outputs.FIELDS}}
            if dev["fixture"] is None:
                del dev["fixture"]
            else:                                   # a DMX fixture: one strip of its cells, unless strips are sent
                dev["fixture"] = fx = self._profile_of(pid, dev["fixture"])
                cells = fx.get("cells", 1) if isinstance(fx, dict) else 1
                if dev["strips"] is None:           # (cells that aren't valid: clean_network says why)
                    dev["strips"] = [cells if isinstance(cells, int) and not isinstance(cells, bool) and 0 < cells <= 4096 else 1]
                if not self._old_form(fields):
                    dev = {k: dev[k] for k in ("mac", "name", "strips", "universe", "channel", "fixture")}
            dev = clean_devices([dev])[0]
            outputs.check_first(dev)
            if dev.get("fixture") is not None:
                outputs.check_safe_new(dev["fixture"], self._fixtures(p, sure=True), f"Fixture “{dev['name']}”")
            new_unis = unis
            if outputs.is_old_fixture(dev):
                [dev], new_unis, _ = outputs.migrate_fixtures([dev], unis)
            elif outputs.is_fixture(dev) and not any(u["id"] == dev["universe"] for u in unis):
                raise NotFound("No such universe: choose one of the project's universes (Outputs › Patch).")
            self._commit(pid, p, lambda devices: devices + [dev], unis, new_unis)
            return dev

    @classmethod
    def _changed_network(cls, dev, name, strips, fields, universes=()):
        """A network device with new values (fields: those of outputs.FIELDS that were sent) -> (it, the universes). A
        fixture moves to another universe by id; the fields of phases 9-13 (protocol, ip or port, kind, priority, a
        universe number) move it to the universe with exactly that output, found or made."""
        import outputs
        unis = list(universes)
        new = {**dev, **fields}
        if name is not None:
            new["name"] = clean_name(name)
        if strips is not None:
            new["strips"] = strips
        pixels = new.get("fixture") is None or (bool(fields.keys() & {"pixel", "footprint"}) and "fixture" not in fields)
        if pixels:                                  # a pixel controller (again)
            new.pop("fixture", None)
            if outputs.is_fixture(dev) and new.get("protocol") is None:
                # a fixture of phase 14a becomes a pixel controller: it sends to its universe's first output that has an
                # address, and writes into that universe's row (outputs.PixelPlan); the universe stays
                u = next((u for u in unis if u["id"] == dev.get("universe")), None)
                if u is None:
                    raise ProjectError("Its universe is gone: send protocol and address with the pixel order.")
                o = next((o for o in u["outputs"] if outputs.sends(o)), None)
                if o is None and not fields.keys() & {"ip", "port"}:
                    raise ProjectError(f"Universe “{u['name']}” has no address yet, so the pixels would send nothing: "
                                       "send the protocol and address (ip, or port for USB DMX) with the pixel order.")
                base = {k: v for k, v in (o or u["outputs"][0]).items() if k in outputs.OUT_KEYS}
                new = {**new, **base, **{k: fields[k] for k in fields if k in outputs.OLD_ADDR or k == "protocol"}}
                if not isinstance(fields.get("universe"), int) or isinstance(fields.get("universe"), bool):
                    new["universe"] = base.get("universe", 0)
                new.setdefault("pixel", "RGB")
            elif isinstance(new.get("universe"), str) and "universe" not in fields:
                new.pop("universe")                 # (a fixture's universe id: a pixel controller has a number)
        else:
            new.pop("pixel", None)
            new.pop("footprint", None)
            raw = fields.get("fixture")
            if isinstance(raw, dict):
                new = _profile_chosen(new)          # (an imported fixture that waited for a profile: it has one now)
            if isinstance(raw, dict):               # a new profile keeps the held values it still has
                if strips is None:
                    cells = raw.get("cells", 1)     # (cells that aren't valid: clean_network says why)
                    new["strips"] = [cells if isinstance(cells, int) and not isinstance(cells, bool) and 0 < cells <= 4096 else 1]
                if "effects" not in raw and isinstance(dev.get("fixture"), dict) and dev["fixture"].get("effects") is True:
                    raw = new["fixture"] = {**raw, "effects": True}
                keep = (dev.get("fixture") or {}).get("values") if isinstance(dev.get("fixture"), dict) else None
                if "values" not in raw and isinstance(keep, dict) and keep:
                    try:
                        table = {t["attr"]: t for t in outputs.attr_table(outputs.clean_fixture(raw)["channels"])}
                    except (ProjectError, TypeError, KeyError):
                        table = {}
                    kept = {k: v for k, v in keep.items() if k in table and table[k]["held"]
                            and isinstance(v, int) and v <= table[k]["max"]}
                    new["fixture"] = {**raw, **({"values": kept} if kept else {})}
            if cls._old_form(fields) and outputs.is_fixture(dev):     # from its universe's output to the one described
                u = next((u for u in unis if u["id"] == dev.get("universe")), None)
                cur = dict(u["outputs"][0]) if u else {"protocol": "artnet", "ip": None, "universe": 0}
                proto = fields.get("protocol") or cur["protocol"]
                addr = "port" if proto == "usbdmx" else "ip"
                if proto != cur["protocol"] and addr not in fields:
                    raise ProjectError("Send the USB interface (port) with the protocol usbdmx." if addr == "port" else
                                       "Send the address (ip) with another protocol. For sACN, null is multicast: "
                                       "usually to every device on the network.")
                base = {k: v for k, v in cur.items() if k in outputs.OUT_KEYS} if proto == cur["protocol"] else {}
                if addr in fields:
                    base.pop("address_dropped", None)
                new = {**{k: v for k, v in new.items() if k not in outputs.OLD_ADDR}, **base,
                       **{k: fields[k] for k in ("protocol", "ip", "port", "kind", "priority") if k in fields},
                       "protocol": proto}
                num = fields.get("universe")
                new["universe"] = num if isinstance(num, int) and not isinstance(num, bool) else base.get("universe")
            elif isinstance(fields.get("universe"), str) and outputs.is_old_fixture(new):
                new = {k: v for k, v in new.items() if k not in outputs.OLD_ADDR}       # (a universe by id: the new form)
        if new.get("protocol") is not None:
            addr = "port" if new["protocol"] == "usbdmx" else "ip"     # (a USB DMX interface's port is its address)
            if dev.get("protocol") is not None and new["protocol"] != dev["protocol"] and addr not in fields:
                raise ProjectError("Send the USB interface (port) with the protocol usbdmx." if addr == "port" else
                                   "Send the address (ip) with another protocol. For sACN, null is multicast: "
                                   "usually to every device on the network.")
            if addr in fields:                      # (also null: sACN to multicast, on purpose)
                new.pop("address_dropped", None)
        elif pixels:                                # (without one it would be a WLED device)
            raise ProjectError("protocol must be \"artnet\", \"sacn\" or \"usbdmx\".")
        if pixels and "pixel" in fields and "footprint" not in fields and dev.get("footprint") == len(dev.get("pixel") or ""):
            new["footprint"] = None                 # (it had no spare channels: the new pixel's own length)
        new = clean_devices([new])[0]
        if fields.keys() & {"channel", "footprint", "pixel", "fixture"}:
            outputs.check_first(new)
        if outputs.is_old_fixture(new):
            [new], unis, _ = outputs.migrate_fixtures([new], unis)
        elif outputs.is_fixture(new) and not any(u["id"] == new["universe"] for u in unis):
            raise NotFound("No such universe: choose one of the project's universes (Outputs › Patch).")
        return new, unis

    NO_PROFILE = "No such fixture profile: save it under Fixtures first."

    def _profile_of(self, pid, fx):
        """A device's "fixture" as sent: a profile of the project's own given by its id alone gets its channels and cells
        (a built-in one gets them in outputs.clean_fixture). A "c-…" id that isn't one of the project's profiles is
        refused, with or without channels: such a fixture would send nothing (state no_profile)."""
        if isinstance(fx, dict) and isinstance(fx.get("profile"), str) and fx["profile"].startswith("c-"):
            prof = next((x for x in self.fixtures(pid) if x["id"] == fx["profile"]), None)
            if prof is None:
                raise ProjectError(self.NO_PROFILE)
            if fx.get("channels") is None:
                return {**fx, "channels": prof["channels"], "cells": fx.get("cells", prof["cells"])}
        return fx

    def add_virtual(self, pid, name, strips):
        """A device added by hand that sends to nothing (simulator). Returns the new device."""
        with self.lock:
            p = self._editable(pid, "Virtual devices go in a project of their own, not the office.")
            devices = self._my_devices(p)
            dev = {"mac": "v-" + uuid.uuid4().hex[:10], "name": clean_name(name), "strips": clean_strips(strips),
                   "virtual": True}
            self._save_devices(p, devices, devices + [dev])
            return dev

    def add_real(self, pid, info):
        """A WLED controller found on the network ({"mac", "name", "ip", "strips"}, from a scan) -> added to
        the project. Returns the new device."""
        with self.lock:
            p = self._editable(pid, "The office's devices are added in Settings.")
            if not isinstance(info, dict):
                raise ProjectError("That isn't a device.")
            mac = info.get("mac")
            if not isinstance(mac, str) or not re.fullmatch(r"[0-9a-f]{12}", mac) :
                raise ProjectError("That device has no MAC address Lightshaders can use.")
            devices = self._my_devices(p)
            if any(d["mac"] == mac for d in devices):
                raise ProjectError("That device is in this project already.")
            dev = {"mac": mac, "name": clean_name(info.get("name") or mac), "ip": info.get("ip"),
                   "strips": clean_strips(info.get("strips"))}
            devices = self._save_devices(p, devices, devices + [dev])
            return next(d for d in devices if d["mac"] == mac)

    def _office_network(self, dev_id):
        """The office's Art-Net or sACN controller with that id; its other devices are changed in Settings."""
        dev = next((d for d in self._my_devices(self.office_paths()) if d["mac"] == dev_id), None)
        if dev is None and str(dev_id).startswith("n-"):
            raise ProjectError("No such device.")
        return dev if is_network(dev) else self._editable(OFFICE)

    def update_device(self, pid, dev_id, name=None, strips=None, fields=None):
        """Rename a device; a virtual device can also get new LED counts (a real one reports its own), and an
        Art-Net or sACN controller or a fixture anything (fields: its protocol, ip, universe ...), in the office too."""
        import outputs
        fields = fields or {}
        with self.lock:
            if fields.get("fixture") is not None:
                fields = {**fields, "fixture": self._profile_of(pid, fields["fixture"])}
            if pid == OFFICE:
                p = self.office_paths()
                dev = self._office_network(dev_id)
                unis = self._universes(p, sure=True)
                new, nu = self._changed_network(dev, name, strips, fields, unis)
                if "fixture" in fields and new.get("fixture") is not None:
                    outputs.check_safe_new(new["fixture"], self._fixtures(p, sure=True), f"Fixture “{new['name']}”")
                self._commit(pid, p, lambda devices: [new if isinstance(d, dict) and d.get("mac") == dev_id else d
                                                      for d in devices], unis, nu)
                return new
            p = self._editable(pid)
            devices = self._my_devices(p)
            dev = next((d for d in devices if d.get("mac") == dev_id), None)
            if dev is None:
                raise ProjectError("No such device.")
            new = dict(dev)
            if is_network(dev):
                unis = self._universes(p, sure=True)
                new, nu = self._changed_network(dev, name, strips, fields, unis)
                if "fixture" in fields and new.get("fixture") is not None:
                    outputs.check_safe_new(new["fixture"], self._fixtures(p, sure=True), f"Fixture “{new['name']}”")
                devices = self._commit(pid, p, lambda ds: [new if d.get("mac") == dev_id else d for d in ds], unis, nu)
                return next(d for d in devices if d["mac"] == dev_id)
            if fields:
                raise ProjectError("Only an Art-Net or sACN controller or a fixture has a protocol, an address and "
                                   "universes to set.")
            if name is not None:
                new["name"] = clean_name(name)
            if strips is not None:
                if not dev.get("virtual"):
                    raise ProjectError("A real device reports its own strips: change them in WLED.")
                new["strips"] = clean_strips(strips)
            devices = self._save_devices(p, devices, [new if d is dev else d for d in devices])
            return next(d for d in devices if d["mac"] == dev_id)

    def move_device(self, pid, dev_id, to):
        """Put a device at another place in the show order (its strips' mapping stays with it)."""
        with self.lock:
            p = self._editable(pid)
            devices = self._my_devices(p)
            dev = next((d for d in devices if d.get("mac") == dev_id), None)
            if dev is None:
                raise ProjectError("No such device.")
            if isinstance(to, bool) or not isinstance(to, int):
                raise ProjectError("Give the new place as a number.")
            rest = [d for d in devices if d is not dev]
            to = max(0, min(len(rest), to))
            self._save_devices(p, devices, rest[:to] + [dev] + rest[to:])

    def remove_device(self, pid, dev_id):
        with self.lock:
            if pid == OFFICE:
                self._office_network(dev_id)
                self._save_office_network(lambda devices: [d for d in devices if not (isinstance(d, dict)
                                                                                      and d.get("mac") == dev_id)])
                return
            p = self._editable(pid)
            devices = self._my_devices(p)
            keep = [d for d in devices if d.get("mac") != dev_id]
            if len(keep) == len(devices):
                raise ProjectError("No such device.")
            self._save_devices(p, devices, keep)

    OFFICE_LOCKED = ("The office's mapping came from a camera scan and is read-only: unlock it in Mapping to move its "
                     "tubes a little, or duplicate the project to edit a copy.")

    def set_layout(self, pid, layout):
        """Save a project's mapping from Setup. Tubes are bound to strips ("mac"/"output"); drawn tubes get
        their strip's LED count. A scanned tube sent without "xyz" keeps the positions it has, with the "adjust"
        sent; a fixture sent without "mount" keeps the one it has ({} or null removes it), so a page or script from
        before mounts existed doesn't lose them. The office: only adjustments of its scanned tubes, with an "unlock" (_adjust_office). Returns the
        clean layout."""
        if pid == OFFICE and isinstance(layout, dict) and "unlock" in layout:
            return self._adjust_office(layout)
        with self.lock:
            p = self._editable(pid, self.OFFICE_LOCKED)
            if not isinstance(layout, dict) or not isinstance(layout.get("tubes"), list):
                raise ProjectError("layout must be an object with a list of tubes.")
            if any(isinstance(t, dict) and "mac" not in t for t in layout["tubes"]):
                raise ProjectError("Every tube needs the strip it belongs to (mac and output).")
            old = self._layout_to_change(p)
            keep = {k: v for k, v in (old if isinstance(old, dict) else {}).items() if k not in ("tubes", "room")}
            mine = {k: layout[k] for k in ("tubes", "room") if layout.get(k) is not None}   # nothing else from the client
            if "scenery" in layout:                         # (null or []: none. Without it: as it was)
                mine["scenery"] = layout["scenery"]
            mine["tubes"] = [{k: v for k, v in t.items() if k in ("mac", "output", "shape", "xyz", "adjust", "mount")}
                             if isinstance(t, dict) else t for t in mine["tubes"]]   # (unknown keys can't pile up in layout.json)
            devices = self._devices(p)
            prev = {(t["mac"], t["output"]): t for t in keyed_layout(devices, old if isinstance(old, dict) else None)["tubes"]}
            fixtures = {d["mac"] for d in devices if d.get("fixture") is not None}
            for i, t in enumerate(mine["tubes"]):           # a scanned tube without positions: the ones it has
                if isinstance(t, dict) and t.get("shape") is None and t.get("xyz") is None and isinstance(t.get("mac"), str) \
                        and isinstance(t.get("output"), int) and not isinstance(t.get("output"), bool):
                    o = prev.get((t["mac"], t["output"]))
                    if o is not None and o.get("shape") is None and isinstance(o.get("xyz"), list):
                        t = mine["tubes"][i] = {**t, "xyz": o["xyz"]}
                if isinstance(t, dict) and "mount" not in t and isinstance(t.get("mac"), str) and t["mac"] in fixtures \
                        and isinstance(t.get("output"), int):
                    import fixture_view
                    try:
                        mount = fixture_view.clean_mount((prev.get((t["mac"], t["output"])) or {}).get("mount"), "")
                    except ProjectError:                   # (broken by hand: it goes)
                        mount = None
                    if mount:
                        mine["tubes"][i] = {**t, "mount": mount}
            clean = clean_layout({**{k: v for k, v in keep.items() if k != "limits"}, **mine}, devices, strict=True)
            if keep.get("limits") not in (None, []):       # (as they are, also those that can't be read: Off limits says so)
                clean["limits"] = keep["limits"]
            self._keep_aside(p["layout"], dict, clean_layout)
            _write(p["layout"], clean)
            return clean

    def areas(self, pid):
        """(the areas of the project that are off limits, clean; the room's height, m; how many areas in the file can't be read). As
        last read while the file can't be."""
        import limits
        p = self.paths(pid)["layout"]
        st, got = _stamp(p), self._areas_read.get(p)
        if got is None or got[0] != st:
            lay = _read(p, _BROKEN)
            if not isinstance(lay, dict):               # (missing: none. Held open or broken: as it was)
                return got[1] if got is not None and st is not None else ([], limits.ROOM_HEIGHT, 0)
            room = lay.get("room") if isinstance(lay.get("room"), dict) else {}
            try:
                h = float(_num(room.get("height"), "The room's height", 0.1, 100))
            except ProjectError:
                h = limits.ROOM_HEIGHT
            got = self._areas_read[p] = (st, (limits.clean_areas(lay.get("limits"), lenient=True), h, limits.unread(lay.get("limits"))))
        return got[1]

    def set_areas(self, pid, areas, was=None):
        """Save the areas that are off limits. was: the ones the page read: refused if someone has changed them since."""
        import limits
        areas = limits.clean_areas(areas)
        with self.lock:
            p = self._editable(pid, self.OFFICE_LOCKED)
            old = self._layout_to_change(p) or {"units": "m", "tubes": []}
            if was is not None and limits.clean_areas(old.get("limits"), lenient=True) != limits.clean_areas(was, lenient=True):
                raise Changed("Someone changed the areas just now. Look at them, then try again.")
            new = {k: v for k, v in old.items() if k != "limits"}
            if areas:
                new["limits"] = areas
            if new != old:
                self._keep_aside(p["layout"], dict, clean_layout)
                _write(p["layout"], new)
            return areas

    def _adjust_office(self, layout):
        """The office's mapping, unlocked in Mapping: only the adjustments of its scanned tubes change
        ({"unlock": token, "tubes": [{"mac", "output", "adjust"}]}; strips left out keep theirs, nothing is drawn
        or unmapped). mapping/layout.json keeps its own form, every other key as it was. The first save of an
        unlock (a new token) copies the file to mapping/layout.before-<time>.json first."""
        import shapes
        with self.lock:
            token = layout.get("unlock")
            if not isinstance(token, str) or not re.fullmatch(r"[A-Za-z0-9_-]{8,64}", token):
                raise ProjectError(self.OFFICE_LOCKED)
            if not isinstance(layout.get("tubes"), list):
                raise ProjectError("layout must be an object with a list of tubes.")
            if layout.get("room") is not None:
                raise ProjectError("The office's room isn't changed here: unlocked, only its scanned tubes move a little.")
            p = self.office_paths()
            raw = _read(p["layout"], _BROKEN)
            if raw is _BROKEN or not isinstance(raw, dict) or not isinstance(raw.get("tubes"), list):
                raise ProjectError("mapping/layout.json can't be read, so nothing is changed.")
            before = json.dumps(raw, sort_keys=True)
            devices = self._devices(p)
            keys = [(d["mac"], j + 1) for d in devices for j in range(len(d["strips"]))]
            by_key = dict(zip(keys, match_tubes(devices, raw)))
            if len(layout["tubes"]) > len(keys):
                raise ProjectError("More tubes than the office has strips.")
            seen, todo = set(), []
            for i, t in enumerate(layout["tubes"]):
                what = f"Layout tube {i + 1}"
                if not isinstance(t, dict):
                    raise ProjectError(f"{what} isn't an object.")
                extra = sorted(str(k)[:40] for k in t if k not in ("mac", "output", "adjust"))
                if extra:
                    raise ProjectError(f"{what}: in the office only small moves of the scanned tubes are saved, as "
                                       f"{{\"mac\", \"output\", \"adjust\"}} (not \"{extra[0]}\").")
                mac, o = t.get("mac"), t.get("output")
                key = (mac, o) if isinstance(mac, str) and isinstance(o, int) and not isinstance(o, bool) else None
                if key not in by_key:
                    raise ProjectError(f"{what} is for a strip the office doesn't have.")
                if key in seen:
                    raise ProjectError(f"{what}: that strip is mapped twice.")
                seen.add(key)
                tube = by_key[key]
                if tube is None:
                    raise ProjectError(f"{what}: that strip of the office isn't mapped, so there is nothing to move.")
                if tube.get("shape") is not None:
                    raise ProjectError(f"{what}: adjust is only for scanned tubes.")
                try:
                    todo.append((tube, shapes.clean_adjust(t.get("adjust"))))
                except shapes.ShapeError as e:
                    raise ProjectError(f"{what}: {e}") from None
            for tube, adj in todo:
                if adj:
                    tube["adjust"] = adj
                else:
                    tube.pop("adjust", None)
            clean = clean_layout(raw)               # the whole file still holds (limits, metres)
            if json.dumps(raw, sort_keys=True) == before:
                return clean                        # nothing moved: nothing written, nothing kept aside
            if token not in self._unlocks:
                stamp = time.strftime("%Y%m%d-%H%M%S")
                dest, n = p["layout"].with_name(f"layout.before-{stamp}.json"), 1
                while dest.exists():
                    n += 1
                    dest = p["layout"].with_name(f"layout.before-{stamp}-{n}.json")
                shutil.copyfile(p["layout"], dest)
                _prune_backups(dest.parent, OFFICE_BACKUPS)
                for old in [k for k, name in self._unlocks.items() if not (dest.parent / name).is_file()]:
                    del self._unlocks[old]          # its copy was pruned: a later save of that unlock keeps a new one
                if len(self._unlocks) >= 64:
                    self._unlocks.pop(next(iter(self._unlocks)))
                self._unlocks[token] = dest.name
            _write_text(p["layout"], json.dumps(raw, separators=(",", ":"), allow_nan=False))
            return clean

    def office_backup(self, token):
        """The copy the first save of that unlock kept (a file name in mapping/), or None (also once it's gone)."""
        name = self._unlocks.get(token) if isinstance(token, str) else None
        return name if name and (self.office_paths()["layout"].parent / name).is_file() else None

    def groups(self, pid):
        """A project's groups, clean and in step with its devices. No files written."""
        with self.lock:
            if not self.exists(pid):
                raise ProjectError("No such project.")
            p = self.paths(pid)
            raw = _as(_read(p["groups"], []), list, [])
            try:
                return clean_groups(prune_groups(raw, self._devices(p)))
            except ProjectError:                       # (broken by hand: shown as none, and kept aside by the next save)
                return []

    def fixtures_of(self, pid):
        """{mac: device} of a project's DMX fixtures, as stored and expanded."""
        import outputs
        with self.lock:
            if not self.exists(pid):
                raise ProjectError("No such project.")
            return {d["mac"]: d for d in self._my_devices(self.paths(pid)) if outputs.is_fixture(d)}

    def placed(self, pid, macs):
        """Whether any of those devices has a place on the plan or is in a group."""
        with self.lock:
            p = self.paths(pid)
            lay = _as(_read(p["layout"], None), dict, {})
            return any(isinstance(t, dict) and t.get("mac") in macs for t in _as(lay.get("tubes"), list, [])) or \
                any(m["mac"] in macs for g in self.groups(pid) for m in g["members"])

    def set_groups(self, pid, groups):
        """Save a project's groups (the office's go in mapping/groups.json, a file of their own). Returns
        them clean."""
        with self.lock:
            if pid != OFFICE:
                self._editable(pid)
            p = self.paths(pid)
            clean = clean_groups(groups, self._devices(p))
            if pid == OFFICE:
                p["groups"].parent.mkdir(exist_ok=True)
            self._keep_aside(p["groups"], list, clean_groups)    # a hand-broken file is kept, not lost
            if not clean and pid == OFFICE:
                p["groups"].unlink(missing_ok=True)    # no groups: the office is back to its files as they were
            else:
                _write(p["groups"], clean)
            return clean

    # -- Inputs: controls and the sensor's pose (the office's go in mapping/controls.json and mapping/sensors.json)
    def controls(self, pid):
        """A project's controls, clean (actions playing a deleted effect dropped). No files written."""
        with self.lock:
            if not self.exists(pid):
                raise ProjectError("No such project.")
            return self._controls(self.paths(pid))

    def set_controls(self, pid, controls):
        """Save a project's controls (the office's: mapping/controls.json, deleted again when emptied).
        A play action must name an effect of the project's library. Returns them clean."""
        with self.lock:
            if pid != OFFICE:
                self._editable(pid)
            p = self.paths(pid)
            fx = _as(_read(p["fx"], None), dict, {})
            clean = clean_controls(controls, fx_ids_of(fx))
            self._flash_allowed(pid, p, clean)
            if pid == OFFICE:
                p["controls"].parent.mkdir(exist_ok=True)
            self._keep_aside(p["controls"], list, lambda v: clean_controls(v, fx_ids_of(fx), prune=True))
            if not clean and pid == OFFICE:
                p["controls"].unlink(missing_ok=True)   # no controls: the office is back to its files as they were
            else:
                _write(p["controls"], clean)
            return clean

    def set_control_bind(self, pid, cid, bind):
        """Learn: bind one control (and save). Returns the controls, clean."""
        with self.lock:
            cur = self.controls(pid)
            if not any(c["id"] == cid for c in cur):
                raise ProjectError("That control is gone.")
            return self.set_controls(pid, [{**c, "bind": bind} if c["id"] == cid else c for c in cur])

    def _flash_allowed(self, pid, p, clean):
        """A flash action that is new or changed is refused while the project's Calm can't be off (calm_can_be_off).
        One saved before Calm was turned back on stays (it does nothing while Calm is on), so other edits still save."""
        old = {c["id"]: c.get("action") for c in self._controls(p)}
        new = [c for c in clean if isinstance(c.get("action"), dict) and c["action"].get("do") == "flash"
               and old.get(c["id"]) != c["action"]]
        if new and not calm_can_be_off(self.calm(pid), self._shows(p)):
            raise ProjectError(f"Control “{new[0]['name']}”: a flash can be saved only where Calm can be off. Calm is on in "
                               f"{self.meta(pid)['name']}: turn it off, or give it a time window that turns it off, in Settings > Calm.")

    # -- Calm (docs/projects.md, "Calm")
    def calm(self, pid):
        """A project's Calm, clean (a value broken by hand reads as on). The office's is in state.json."""
        with self.lock:
            if pid == OFFICE:
                return lenient_calm(_as(_read(self.paths(pid)["state"], {}), dict, {}).get("calm"))
            if not self.exists(pid):
                raise ProjectError("No such project.")
            return lenient_calm(_as(_read(self.paths(pid)["settings"], None), dict, {}).get("calm"))

    def set_calm(self, pid, calm):
        """Save another project's Calm in its settings.json (the office's goes through the engine, into state.json). Returns
        it clean."""
        if pid == OFFICE:
            raise ProjectError("The office's Calm is saved by the engine.")
        calm = clean_calm(calm)
        with self.lock:
            self._editable(pid)
            p = self.paths(pid)
            cur = self._read_part(p["settings"], dict, {})
            _write(p["settings"], clean_settings({**cur, "calm": calm}, stored=True))
            return calm

    # -- the strobe limit and the delays (OWN_SETTINGS), as Calm
    def own_setting(self, pid, key):
        """A project's strobe limit or delays, clean. The office's are the engine's (state.json)."""
        with self.lock:
            if not self.exists(pid):
                raise ProjectError("No such project.")
            return lenient_setting(_as(_read(self.paths(pid)["settings"], None), dict, {}), key)

    def set_own_setting(self, pid, key, value):
        if pid == OFFICE:
            raise ProjectError("The office's settings are saved by the engine.")
        value = OWN_SETTINGS[key](value)
        with self.lock:
            self._editable(pid)
            p = self.paths(pid)
            _write(p["settings"], clean_settings({**self._read_part(p["settings"], dict, {}), key: value}, stored=True))
            return value

    def sensors(self, pid):
        with self.lock:
            if not self.exists(pid):
                raise ProjectError("No such project.")
            return _as(_read(self.paths(pid)["sensors"], None), dict, {})

    def set_sensors(self, pid, sensors):
        """Save where a project's sensors stand (the office: mapping/sensors.json). Returns them clean."""
        with self.lock:
            if pid != OFFICE:
                self._editable(pid)
            p = self.paths(pid)
            old = _read(p["sensors"], _BROKEN) if p["sensors"].exists() else None
            if old is _BROKEN or (old is not None and not _sensors_fit(old)):
                self._keep_aside(p["sensors"], dict, _sensors_fit_or_raise)   # (broken, or over the limits)
                old = None
            clean = clean_sensors(sensors, old)
            if pid == OFFICE:
                p["sensors"].parent.mkdir(exist_ok=True)
            _write(p["sensors"], clean)
            return clean

    # -- Network inputs: OSC, Art-Net and sACN in (netin.py; the office's go in mapping/inputs.json, only once saved)
    @staticmethod
    def _inputs(p):
        """A project's inputs, leniently: a file that can't be used reads as all off (nothing listens)."""
        import netin
        return netin.lenient(_read(p["inputs"], None))

    def inputs(self, pid):
        with self.lock:
            if not self.exists(pid):
                raise ProjectError("No such project.")
            return self._inputs(self.paths(pid))

    def set_inputs(self, pid, conf):
        """Save a project's inputs (the office: mapping/inputs.json, deleted again when they are back to the defaults).
        Returns them clean."""
        with self.lock:
            if pid != OFFICE:
                self._editable(pid)
            p = self.paths(pid)
            clean = clean_inputs(conf)
            self._keep_aside(p["inputs"], dict, clean_inputs)     # a hand-broken file is kept, not lost
            if _inputs_default(clean) and pid == OFFICE:
                p["inputs"].unlink(missing_ok=True)
            else:
                p["inputs"].parent.mkdir(exist_ok=True)
                _write(p["inputs"], clean)
            return clean

    # -- Hands (hands.py, phase 11): trained gestures and the room rectangle (the office's go in mapping/hands.json, only
    # once saved, and it is deleted again when it is back to the defaults)
    @staticmethod
    def _hands(p):
        """A project's hands.json, leniently: a file that can't be used reads as no gestures and the default room."""
        import hands
        return hands.lenient(_read(p["hands"], None))

    def hands(self, pid):
        with self.lock:
            if not self.exists(pid):
                raise ProjectError("No such project.")
            return self._hands(self.paths(pid))

    def set_hands(self, pid, doc):
        """Save a project's trained gestures and room rectangle. Returns them clean."""
        with self.lock:
            if pid != OFFICE:
                self._editable(pid)
            p = self.paths(pid)
            clean = clean_hands(doc)
            self._keep_aside(p["hands"], dict, clean_hands)       # a hand-broken file is kept, not lost
            if _hands_default(clean) and pid == OFFICE:
                p["hands"].unlink(missing_ok=True)
            else:
                p["hands"].parent.mkdir(exist_ok=True)
                _write_hands(p["hands"], clean)
            return clean

    # -- Looks (programmer.py, phase 15): palettes and looks (the office's go in mapping/looks.json, only once saved, and
    # it is deleted again when it is emptied)
    _areas_read = {}                                   # path of a layout -> (its stamp, (areas off limits, the room's height))
    _looks_read = {}                                   # path -> (its time and size, the document)
    _looks_mine = {}                                   # path -> the stamp of the file as it was last saved here
    _looks_none = None                                 # the document of every project without one
    _looks_put = threading.Lock()                      # around a change of the three above, for a moment

    def _looks_known(self, p, stamp, doc, mine=None):
        """Keep what a looks.json was read or saved as. -> the document everybody has for it: theirs, if two read it at once."""
        with Store._looks_put:
            got = self._looks_read.get(p["looks"])
            if got is not None and got[0] == stamp:
                return got[1]
            now = _stamp(p["looks"])
            if now is not None and now[:2] == stamp:       # (not a file that has been saved over meanwhile)
                self._looks_read = {**self._looks_read, p["looks"]: (stamp, doc)}
                if mine:
                    self._looks_mine = {**self._looks_mine, p["looks"]: now}
            return doc

    def _warm_looks(self, pid):
        """Before self.lock is taken for all of a project: its looks, which can take a while."""
        if self.exists(pid):
            self._looks(self.paths(pid))

    def _looks(self, p):
        """A project's looks.json, leniently. Not to be changed: it is kept for the next reader."""
        import programmer
        try:
            st = p["looks"].stat()
            stamp = st.st_mtime_ns, st.st_size
        except OSError:
            if Store._looks_none is None:
                Store._looks_none = programmer.lenient(None)
            return Store._looks_none                   # (the same object, so who keeps what came of it can tell)
        got = self._looks_read.get(p["looks"])
        if got is None or got[0] != stamp:
            self.pace()                                # (it can be megabytes)
            raw = _read_file(p["looks"])
            if raw is _LOCKED:                         # (held open for a moment: what was read last)
                return got[1] if got else programmer.lenient(None)
            doc = programmer.lenient(raw, self.pace)
            return self._looks_known(p, stamp, doc, programmer.all_of(raw, doc))      # (nothing broken in it: a save needn't
        return got[1]                                                                 # check it again)

    def _looks_paths(self, pid, edit=False):
        with self.lock:
            if edit and pid != OFFICE:
                self._editable(pid)
            if not self.exists(pid):
                raise ProjectError("No such project.")
            return self.paths(pid)

    def looks(self, pid):
        """A project's palettes and looks, clean. Not to be changed. At once if the file is as it was last read or saved."""
        p = self._looks_paths(pid)
        st = _stamp(p["looks"])
        got = self._looks_read.get(p["looks"])
        if st is None or got is not None and got[0] == st[:2]:
            return self._looks(p)
        with self.looks_lock:
            return self._looks(p)

    def change_looks(self, pid, change):
        """change(a copy of the document) -> the new one, checked and saved, one at a time. Returns it clean. The copy is of
        the lists, and of each palette and look, but not of what is in them: change gives those new values, never changes
        them. Only what is new is checked and encoded, so one save of many looks doesn't hold the lights."""
        import programmer
        with self.looks_lock:
            p = self._looks_paths(pid, edit=True)
            stamp = _stamp(p["looks"])
            if stamp is not None:                      # (never a save over what can't be read now)
                try:
                    with open(p["looks"], "rb") as f:
                        f.read(1)
                except PermissionError:
                    raise PermissionError(errno.EACCES, "another program holds the looks open", str(p["looks"])) from None
            old = self._looks(p)
            new = change({"version": 1, **{k: [dict(x) for x in old.get(k, ())] for k in programmer.KEYS}})
            clean = programmer.clean_doc(new, old, self.pace)
            if stamp is not None and self._looks_mine.get(p["looks"]) != stamp:      # (not the file as it was saved here)
                self.pace()
                self._keep_aside(p["looks"], dict, lambda v: programmer.clean_doc(v, None, self.pace))      # hand-broken: kept
            text = programmer.doc_bytes(clean, self.pace).decode("utf-8")
            with self.lock:                            # (only for the file itself)
                self._looks_paths(pid, edit=True)      # (deleted meanwhile?)
                if _stamp(p["looks"]) != stamp:
                    raise ProjectError("The file with the looks was changed by another program just now. Try again.")
                if programmer.is_default(clean) and pid == OFFICE:
                    p["looks"].unlink(missing_ok=True)
                    return clean
                p["looks"].parent.mkdir(exist_ok=True)
                _write_text(p["looks"], text)
                st = _stamp(p["looks"])
            # (the same palettes and looks as before, so what is known of them stays)
            return self._looks_known(p, st[:2], clean, True) if st is not None else clean

    # -- Projection (phase 13): the canvas, outputs, sources, mappings and scenes (the office's go in
    # mapping/projection.json, only once one is saved, and it is deleted again when it is emptied). A media item that is
    # deleted stays named by its sources (the windows show it as deleted, the editor marks the source).
    #
    # The section is cached (it can be megabytes: 16 mappings of 32 grid-warped surfaces): one entry per project,
    # {"doc", "stamp" (the file's, or None while an edit in memory isn't written yet), "gen", "json" (bytes, made once),
    # "mine" (the stamp of the file this process wrote: it needs no check before it is saved over)}. The doc in it is
    # shared: callers never change it.
    def _projection_entry(self, pid, p):
        e = self._proj.get(pid)
        if e is not None and pid in self._proj_due:    # (an edit not written yet: memory is newer than the file)
            return e
        st = _stamp(p["projection"])
        if e is not None and e["stamp"] == st and e.get("root") == str(p["projection"]):
            return e
        e = {"doc": lenient_projection(_read(p["projection"], None)), "stamp": st, "gen": _next_gen(), "json": None,
             "mine": e.get("mine") if e is not None else None, "root": str(p["projection"])}
        self._proj[pid] = e
        return e

    def projection(self, pid):
        """A project's projection section, clean (a file that can't be used keeps its valid items, or reads as empty).
        Shared with the cache: never change it."""
        with self.lock:
            if not self.exists(pid):
                raise ProjectError("No such project.")
            return self._projection_entry(pid, self.paths(pid))["doc"]

    def projection_snapshot(self, pid):
        """(the section's JSON bytes or None if not made yet, the doc, its generation), read together: a caller that holds
        the section's save lock reads them with the rev, then encodes outside it (projection_encode)."""
        with self.lock:
            if not self.exists(pid):
                raise ProjectError("No such project.")
            e = self._projection_entry(pid, self.paths(pid))
            return e["json"], e["doc"], e["gen"]

    def projection_encode(self, pid, doc, gen):
        """The compact JSON bytes of a doc projection_snapshot returned (right after a live frame), kept for the next
        reader while its generation is still the current one."""
        self.pace()
        data = json.dumps(doc, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
        with self.lock:
            e = self._proj.get(pid)
            if e is not None and e["gen"] == gen and e["json"] is None:
                e["json"] = data
        return data

    def projection_json(self, pid):
        """(the section as compact JSON bytes, a tag that changes whenever it does): GET serves these without
        encoding the doc again."""
        with self.lock:
            if not self.exists(pid):
                raise ProjectError("No such project.")
            e = self._projection_entry(pid, self.paths(pid))
            if e["json"] is not None:
                return e["json"], e["gen"]
            doc, gen = e["doc"], e["gen"]
        self.pace()                                      # (encoded outside the lock, right after a live frame)
        data = json.dumps(doc, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
        with self.lock:
            e = self._proj.get(pid)
            if e is not None and e["gen"] == gen and e["json"] is None:
                e["json"] = data
        return data, gen

    def projection_stamp(self, pid):
        """What a cache of the section is keyed by: the cache entry's generation (it moves with every save, in memory or
        on disk, and with a file changed by hand), or None."""
        try:
            with self.lock:
                return self._projection_entry(pid, self.paths(pid))["gen"]
        except ProjectError:
            return None

    def set_projection(self, pid, doc, clean=False, defer=0.0, text=None):
        """Save a project's projection section. Returns it clean. clean: doc is already clean_projection's output (not
        cleaned again). defer: seconds; the section is kept in memory (projection() returns it) and written once no
        save has come for that long (the editor saves up to 20 a second while a corner is dragged). text: the clean doc's
        compact JSON text, if clean_projection made it (GET and the file use it)."""
        with self.lock:
            if pid != OFFICE:
                self._editable(pid)
            p = self.paths(pid)
            doc = doc if clean else clean_projection(doc)
            old = self._proj.get(pid)
            self._proj[pid] = {"doc": doc, "stamp": None, "gen": _next_gen(), "root": str(p["projection"]),
                               "json": text.encode("utf-8") if isinstance(text, str) else None,
                               "mine": old.get("mine") if old is not None else None}
            if isinstance(text, str):
                self._proj[pid]["size"] = len(text)
            if defer > 0:
                now = time.monotonic()
                first = self._proj_first.setdefault(pid, now)
                self._proj_due[pid] = min(now + defer, first + PROJ_WRITE_MAX)
                self._proj_writer()
            else:
                self._proj_due.pop(pid, None)
                self._proj_first.pop(pid, None)
                self._write_projection_now(pid, p)
            return doc

    def patch_projection(self, pid, items, defer=0.0):
        """Apply a PATCH set (patch_projection) to the section as it is now, and save it as set_projection does.
        Returns (the new section, the set as applied, whether "active" changed)."""
        with self.lock:
            if pid != OFFICE:
                self._editable(pid)
            p = self.paths(pid)
            e = self._projection_entry(pid, p)
            size = e.get("size")
            if size is None:
                size = len(e["json"].decode("utf-8")) if e["json"] is not None else _pjs(e["doc"])
            new, applied, act, grow = patch_projection(e["doc"], items)
            if size + grow > MAX_PROJ_JSON:
                raise ProjectError(f"The projection setup is too big (at most {MAX_PROJ_JSON // (1024 * 1024)} MB).")
            self.set_projection(pid, new, clean=True, defer=defer)
            self._proj[pid]["size"] = size + grow
            return new, applied, act

    def _write_projection_now(self, pid, p):
        e = self._proj[pid]
        path = p["projection"]
        if _stamp(path) is None or _stamp(path) != e.get("mine"):        # (one this process didn't write: checked)
            self._keep_aside(path, dict, clean_projection)               # a hand-broken file is kept, not lost
        if projection_default(e["doc"]) and pid == OFFICE:
            path.unlink(missing_ok=True)
        else:
            path.parent.mkdir(exist_ok=True)
            if e["json"] is not None:
                _write_bytes(path, e["json"])
            else:
                _write_projection(path, e["doc"])
        e["stamp"] = e["mine"] = _stamp(path)

    def flush_projection(self, pid=None):
        """Write the edits kept in memory now (pid None: every project's): before a shutdown."""
        with self.lock:
            for q in [pid] if pid is not None else list(self._proj_due):
                self._proj_first.pop(q, None)
                if self._proj_due.pop(q, None) is None:
                    continue
                try:
                    if self.exists(q):
                        self._write_projection_now(q, self.paths(q))
                except (OSError, ProjectError) as e:
                    print(f"! projects: the projection of {q} couldn't be written ({e!r})", flush=True)

    def _proj_writer(self):
        self._proj_wake.set()
        if self._proj_thread is not None and self._proj_thread.is_alive():
            return
        def run():
            while True:
                with self.lock:                          # (a section a PATCH changed has no text yet: encoded outside the
                    now = time.monotonic()               # lock, right after a live frame, then written)
                    jobs = [(q, self._proj[q]["gen"], self._proj[q]["doc"]) for q, due in self._proj_due.items()
                            if due <= now and q in self._proj and self._proj[q]["json"] is None]
                for q, gen, doc in jobs:
                    try:
                        self.pace()
                        data = json.dumps(doc, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
                    except (TypeError, ValueError):
                        continue
                    with self.lock:
                        e = self._proj.get(q)
                        if e is not None and e["gen"] == gen and e["json"] is None:
                            e["json"] = data
                with self.lock:
                    now = time.monotonic()
                    for q in [q for q, due in self._proj_due.items() if due <= now]:
                        self.flush_projection(q)
                    wait = min(self._proj_due.values(), default=None)
                if wait is None:
                    self._proj_wake.wait(5.0)
                else:
                    self._proj_wake.wait(max(wait - time.monotonic(), 0.01))
                self._proj_wake.clear()
        self._proj_thread = threading.Thread(target=run, name="projection-writer", daemon=True)
        self._proj_thread.start()

    def projection_uses(self, mid=None):
        """[{"project", "project_name", "source", "name", "media"}] of the projection sources (every project) that show a
        media item (mid None: any)."""
        out = []
        for pid in self._ids():
            try:
                with self.lock:
                    doc = self._projection_entry(pid, self.paths(pid))["doc"]
            except ProjectError:
                continue
            for s in doc["sources"]:
                if s.get("kind") == "media" and (s.get("media") == mid if mid is not None else True):
                    out.append({"project": pid, "project_name": self.meta(pid)["name"], "source": s["id"],
                                "name": s["name"], "media": s["media"]})
        return out

    def _media_manifest(self, doc):
        """An export's list of the videos and images its projection sources show: [{"id", "name", "kind", "original"}].
        The files themselves aren't in the export (a .roomlights file is at most 5 MB); media ids come from the file's
        content, so uploading the same files where it is imported makes them play."""
        out = []
        for mid in projection_media(doc):
            m = _as(_read(self.root / "media" / mid / "meta.json", None), dict, {})
            o = m.get("original") if isinstance(m.get("original"), dict) else None
            if o is not None:                          # (the file's size, as the library lists it)
                try:
                    o = {**o, "bytes": (self.root / "media" / mid / f"original.{o.get('ext')}").stat().st_size}
                except OSError:
                    o = None
            out.append({"id": mid, "name": m.get("name") if isinstance(m.get("name"), str) else None,
                        "kind": m.get("kind") if m.get("kind") in ("image", "video") else None, "original": o})
        return clean_manifest(out)

    def add_desk_patch(self, pid, universe, channel):
        """Inputs' "Add a desk patch at universe U, channel C": 13 controls on consecutive DMX channels (netin.desk_patch),
        appended to the project's controls and saved. Its effect select chooses from the library's first 16 effects
        (the project's own first). Returns the controls, clean."""
        import netin
        with self.lock:
            cur = self.controls(pid)
            fx = _as(_read(self.paths(pid)["fx"], None), dict, {})
            own = [f["id"] for f in _as(fx.get("custom"), list, []) if isinstance(f, dict) and isinstance(f.get("id"), str)]
            try:
                from scenes import SCENE_INFO           # (then the built-in scenes, in the Library's order)
                new = netin.desk_patch(universe, channel, (own + [i for i in SCENE_INFO if i not in own])[:16],
                                       [c["name"] for c in cur])
            except netin.InputError as e:
                raise ProjectError(str(e)) from None
            if len(cur) + len(new) > MAX_CONTROLS:
                raise ProjectError(f"A desk patch adds 13 controls: this project has {len(cur)}, and at most "
                                   f"{MAX_CONTROLS} fit.")
            return self.set_controls(pid, cur + new)

    # -- Outputs (the office's go in mapping/outputs.json, a file of its own, only once there is one)
    def outputs(self, pid):
        """A project's outputs, clean (of a hand-broken file: what is used instead). No files written."""
        return self.outputs_now(pid)["outputs"]

    def outputs_now(self, pid, use=False):
        """{"outputs", "rev", "error", "capped"} (docs/outputs.md). use: they go on the lights, so if the file was changed
        by hand, outputs.good.json follows."""
        with self.lock:
            if not self.exists(pid):
                raise ProjectError("No such project.")
            p = self.paths(pid)
            out, error, capped = self._outputs_now(p)
            if use and error is None and p["outputs"].exists() and _read(self._good_copy(p["outputs"]), None) != out:
                self._keep_good(p["outputs"], out)
            return {"outputs": out, "rev": self._outputs_rev(p), "error": error, "capped": capped,
                    "universes": self._universes(p), "profiles": self._fixtures(p)}

    def never_read(self, pid):
        """Which of fixtures.json, devices.json and universes.json are there but were never read here (when one of them
        then can't be, a patch would show none of what it holds, and a save of what is shown would delete it)."""
        p = self.paths(pid)
        return [p[k] for k, seen in (("fixtures", self._PROFILES_READ), ("devices", self._DEVICES_READ),
                                     ("universes", self._UNIVERSES_READ))
                if str(p[k]) not in seen and os.path.lexists(p[k])]

    def patch_rev(self, pid):
        """A token that changes with every save of the project's universes, fixture profiles or devices (fixtures,
        their addresses and held values), whoever makes it (a tab, the API, an import): Outputs › Patch reloads when it
        moves. Made from the files' times and sizes: compare it for equality only."""
        return self._rev_of(pid, ("devices", "universes", "fixtures"))

    def layout_rev(self, pid):
        """The same for what GET .../layout answers (devices, mapping, fixture profiles): the 3D views follow it."""
        return self._rev_of(pid, ("devices", "layout", "fixtures"))

    def _rev_of(self, pid, files):
        if not self.exists(pid):
            raise NotFound("No such project.")
        p = self.paths(pid)
        parts = []
        for k in files:
            try:
                st = p[k].stat()
                parts.append(f"{st.st_mtime_ns}:{st.st_size}:{st.st_ino}")   # (a save is a new file: a new ino)
            except OSError:
                parts.append("-")
        return hashlib.sha1("|".join(parts).encode("ascii")).hexdigest()[:12]

    def outputs_rev(self, pid):
        with self.lock:                             # (on Windows, reading it would make a save at the same moment fail)
            return self._outputs_rev(self.paths(pid))

    def _keep_good(self, path, clean):
        try:
            _write(self._good_copy(path), clean)
        except OSError:                             # (an old copy would be a wrong one)
            try:
                self._good_copy(path).unlink(missing_ok=True)
            except OSError:
                pass

    def set_outputs(self, pid, new, rev=None):
        """Save a project's outputs (docs/outputs.md). Without any, the file goes. rev: the one they were changed from;
        Conflict if someone saved them since. Returns them clean."""
        import outputs
        with self.lock:
            if pid != OFFICE:
                self._editable(pid)
            p = self.paths(pid)
            now = self._outputs_rev(p)
            if rev is not None and rev != now:
                raise Conflict("The outputs were changed somewhere else. Load them again before saving.", now)
            clean = outputs.clean_outputs(new, self._outputs(p))
            self._keep_aside(p["outputs"], dict, outputs.clean_outputs)     # a hand-broken file is kept, not lost
            if clean == outputs.EMPTY:
                p["outputs"].unlink(missing_ok=True)
                self._good.pop(p["outputs"], None)
                self._good_copy(p["outputs"]).unlink(missing_ok=True)
            else:
                p["outputs"].parent.mkdir(exist_ok=True)
                _write(p["outputs"], clean)
                self._good[p["outputs"]] = clean
                self._keep_good(p["outputs"], clean)
            return json.loads(json.dumps(clean))

    # -- DMX fixture profiles of a project's own (the office's go in mapping/fixtures.json, only while there are some)
    def fixtures(self, pid):
        if not self.exists(pid):
            raise ProjectError("No such project.")
        return self._fixtures(self.paths(pid))

    def set_fixtures(self, pid, raw, rev=None):
        """Save the project's own fixture profiles (all of them). The fixtures that use a changed profile get its channels
        and cells, and keep only the held values it still has; a profile that fixtures use can't be deleted. rev: the
        patch_rev the list was made from; Conflict if the patch was changed since. Returns (the profiles, the fixtures
        changed)."""
        import outputs
        with self.lock:
            p = self.paths(pid) if pid == OFFICE else self._editable(pid)
            now = self.patch_rev(pid)
            if rev is not None and rev != now:
                raise Conflict("The fixtures were changed somewhere else. Load them again before saving.", now)
            devices = self._my_devices(p)           # (first: it may move old fixtures, and make profiles of theirs)
            old, clean = self._fixtures(p, sure=True), outputs.clean_profiles(raw, strict=True)
            was = {x["id"]: [x["channels"], x["cells"]] for x in old}
            for x in clean:                         # (a new or changed one never drives into a strobe range)
                if was.get(x["id"]) != [x["channels"], x["cells"]]:
                    outputs.check_safe(x["channels"], f"Fixture profile “{x['name']}”")
            by_id = {x["id"]: x for x in clean}
            users = {}
            for d in devices:
                fx = d.get("fixture") if is_network(d) else None
                if isinstance(fx, dict) and isinstance(fx.get("profile"), str) and fx["profile"].startswith("c-"):
                    users.setdefault(fx["profile"], []).append(d)
            for pid_, ds in users.items():
                if pid_ not in by_id and any(x["id"] == pid_ for x in old):
                    name = next(x["name"] for x in old if x["id"] == pid_)
                    names = ", ".join(f"“{d.get('name') or d['mac']}”" for d in ds[:5]) + (" …" if len(ds) > 5 else "")
                    who = "that fixture" if len(ds) == 1 else "those fixtures"
                    raise ProjectError(f"The profile “{name}” is used by {names}. Give {who} another profile first.")
            changed = {}
            for pid_, ds in users.items():
                prof = by_id.get(pid_)
                if not prof:
                    continue
                table = {t["attr"]: t for t in outputs.attr_table(prof["channels"])}
                for d in ds:
                    if [d["fixture"].get("channels"), d["fixture"].get("cells", 1)] != [prof["channels"], prof["cells"]]:
                        vals = d["fixture"].get("values") if isinstance(d["fixture"].get("values"), dict) else {}
                        kept = {k: v for k, v in vals.items() if k in table and table[k]["held"]
                                and isinstance(v, int) and not isinstance(v, bool) and 0 <= v <= table[k]["max"]}
                        fx = {k: v for k, v in d["fixture"].items() if k != "values"}
                        new = _profile_chosen({**d, "fixture": {**fx, "channels": prof["channels"], "cells": prof["cells"],
                                                                **({"values": kept} if kept else {})}, "strips": [prof["cells"]]})
                        new = clean_devices([new])[0]
                        outputs.check_first(new)
                        changed[d["mac"]] = new
            before = {f: f.read_bytes() if f.exists() else None for f in (p["devices"], p["layout"], p["groups"])} \
                if changed else {}
            if changed:                             # (the devices first: a fixture that no longer fits stops the save)
                if pid == OFFICE:
                    self._save_office_network(lambda ds: [changed.get(d.get("mac"), d) if isinstance(d, dict) else d
                                                          for d in ds], profiles=clean)
                else:
                    after = [changed.get(d["mac"], d) for d in devices]
                    unis = self._universes(p, sure=True)
                    outputs.check_universes(devices, after, unis, unis)
                    self._save_devices(p, devices, after, clean)
            try:
                self._keep_aside(p["fixtures"], list, outputs.clean_profiles)    # a hand-broken file is kept, not lost
                if clean:
                    p["fixtures"].parent.mkdir(exist_ok=True)
                    _write(p["fixtures"], clean)
                else:
                    p["fixtures"].unlink(missing_ok=True)
            except OSError:                         # (the devices go back: never new cells with the old channels)
                for f, was in before.items():
                    if was is not None and f.read_bytes() != was:
                        _write_text(f, was.decode("utf-8"))
                    elif was is None:
                        f.unlink(missing_ok=True)
                if before:
                    self.written.pop(p["devices"], None)
                raise
            return json.loads(json.dumps(clean)), len(changed)

    def add_fixtures(self, pid, spec):
        """"Add several fixtures" (outputs.bulk): new fixtures of one profile in a universe (by id), unmapped; the form of
        phases 9-13 (protocol, address, universe number) finds or makes their universes. Returns them."""
        import outputs
        with self.lock:
            p = self.paths(pid) if pid == OFFICE else self._editable(pid)
            devices = self._my_devices(p)
            unis = self._universes(p, sure=True)
            new = clean_devices(outputs.bulk(spec, self._fixtures(p, sure=True), [d.get("name") for d in devices], unis))
            n = sum(1 for d in devices if d.get("fixture") is not None and not d.get("virtual")) + len(new)
            if n > MAX_FIXTURES:
                raise ProjectError(f"That would be {n} DMX fixtures: at most {MAX_FIXTURES} in a project.")
            new, nu, _ = outputs.migrate_fixtures(new, unis)
            self._commit(pid, p, lambda ds: ds + new, unis, nu)
            return new

    def set_fixture_values(self, pid, entries):
        """The Patch's held values: [{"mac", "values": {attribute: DMX value or None (back to the home value)}, and/or
        "effects": may effects aim it (true or false)}], merged into each fixture's own values. All or nothing. Returns the fixtures changed."""
        import outputs
        if not isinstance(entries, list):
            raise ProjectError("Send {\"set\": [{\"mac\": \"n-…\", \"values\": {\"pan\": 32768}}]}.")
        if len(entries) > MAX_FIXTURES:
            raise ProjectError(f"At most {MAX_FIXTURES} fixtures at once.")
        with self.lock:
            p = self.office_paths() if pid == OFFICE else self._editable(pid)
            devices = self._my_devices(p)
            by = {d["mac"]: d for d in devices if outputs.is_fixture(d)}
            changed = {}
            for i, e in enumerate(entries, 1):
                if not isinstance(e, dict):
                    raise ProjectError(f"Entry {i} isn't an object.")
                mac = e.get("mac")
                d = changed.get(mac) or by.get(mac) if isinstance(mac, str) else None
                if d is None:
                    raise ProjectError(f"Entry {i}: no such fixture.")
                why = outputs.fixture_error(d) if mac not in changed else None
                if why == outputs.NO_PROFILE:          # (its profile is gone: an address doesn't help)
                    raise ProjectError(f"Entry {i}: “{d.get('name') or mac}”: its profile isn't in this project: choose one.")
                if why:
                    raise ProjectError(f"Entry {i}: “{d.get('name') or mac}” is broken: {why} Give it a universe and "
                                       "channel again, or delete it.")
                vals = e.get("values", {} if "effects" in e else None)
                if not isinstance(e.get("effects", False), bool):
                    raise ProjectError(f"Entry {i}: effects must be true or false.")
                if not isinstance(vals, dict):
                    raise ProjectError(f"Entry {i}: values must be an object, like {{\"pan\": 32768, \"gobo\": null}}.")
                cur = dict(d["fixture"].get("values") or {}) if isinstance(d["fixture"].get("values"), dict) else {}
                for k, v in vals.items():
                    if v is None:
                        cur.pop(k, None)
                    else:
                        cur[k] = v
                fx = outputs.clean_fixture({**d["fixture"], "values": cur, "effects": e.get("effects", d["fixture"].get("effects"))}, f"Fixture “{d.get('name') or mac}”")
                changed[mac] = {**{k: v for k, v in d.items() if k != "fixture"}, "fixture": fx}
            if changed:
                unis = self._universes(p, sure=True)
                self._commit(pid, p, lambda ds: [changed.get(d.get("mac"), d) if isinstance(d, dict) else d for d in ds],
                             unis, unis)
            return list(changed.values())

    def _fixture_list(self, entries, what, limit=MAX_FIXTURES):
        if not isinstance(entries, list):
            raise ProjectError(what)
        if len(entries) > limit:
            raise ProjectError(f"At most {limit} fixtures at once.")

    def set_fixture_addresses(self, pid, entries):
        """Re-address several fixtures at once: [{"mac", "universe"?: "u-...", "channel"?: 1-512}] (what isn't sent stays).
        All or nothing; one save and one reload of the plan. Returns the fixtures changed."""
        import outputs
        self._fixture_list(entries, "Send {\"set\": [{\"mac\": \"n-…\", \"universe\": \"u-…\", \"channel\": 1}]}.")
        with self.lock:
            p = self.office_paths() if pid == OFFICE else self._editable(pid)
            devices = self._my_devices(p)
            unis = self._universes(p, sure=True)
            ids = {u["id"] for u in unis}
            by = {d["mac"]: d for d in devices if outputs.looks_like_fixture(d)}       # (broken ones too: repaired here)
            changed = {}
            for i, e in enumerate(entries, 1):
                if not isinstance(e, dict):
                    raise ProjectError(f"Entry {i} isn't an object.")
                mac = e.get("mac")
                d = by.get(mac) if isinstance(mac, str) else None
                if d is None:
                    raise ProjectError(f"Entry {i}: no such fixture.")
                name = d.get("name") or mac
                if mac in changed:
                    raise ProjectError(f"Entry {i}: “{name}” is there twice.")
                new, why = dict(d), outputs.fixture_error(d)
                if "universe" in e:
                    if not isinstance(e["universe"], str) or e["universe"] not in ids:
                        raise NotFound("No such universe: choose one of the project's universes (Outputs › Patch).")
                    new = {k: v for k, v in new.items() if k not in outputs.OLD_ADDR}     # (a broken old form: the new form)
                    new["universe"] = e["universe"]
                if "channel" in e:
                    if isinstance(e["channel"], bool) or not isinstance(e["channel"], int):
                        raise ProjectError(f"Entry {i}: the first channel must be a whole number from 1 to 512.")
                    new["channel"] = e["channel"]
                try:
                    new = clean_devices([new])[0]       # (the channel: a whole number, 1-512)
                except ProjectError as ex:
                    if why == outputs.NO_PROFILE:
                        raise ProjectError(f"“{name}” can't be moved: its profile isn't in this project. Choose one, or "
                                           "delete it.")
                    if why:
                        raise ProjectError(f"“{name}” can't be moved: {ex} Delete it, or give it a profile again.")
                    raise
                outputs.check_first(new)
                changed[mac] = new
            if changed:
                self._commit(pid, p, lambda ds: [changed.get(d.get("mac"), d) if isinstance(d, dict) else d for d in ds],
                             unis, unis)
            return list(changed.values())

    def remove_fixtures(self, pid, macs):
        """Remove several fixtures at once (their tubes and group places go with them, as for one). All or nothing.
        Returns how many."""
        import outputs
        self._fixture_list(macs, "Send {\"macs\": [\"n-…\", …]}.")
        with self.lock:
            p = self.office_paths() if pid == OFFICE else self._editable(pid)
            devices = self._my_devices(p)
            have = {d["mac"] for d in devices if outputs.looks_like_fixture(d)}       # (broken ones too)
            gone = set()
            for i, mac in enumerate(macs, 1):
                if not isinstance(mac, str) or mac not in have:
                    raise ProjectError(f"Entry {i}: no such fixture.")
                gone.add(mac)
            if not gone:
                return 0
            if pid == OFFICE:
                self._save_office_network(lambda ds: [d for d in ds if not (isinstance(d, dict) and d.get("mac") in gone)])
            else:
                self._save_devices(p, devices, [d for d in devices if d["mac"] not in gone])
            return len(gone)

    # -- Universes (phase 14a): where the fixtures are patched, each sent to 1-4 outputs (the office's go in
    # mapping/universes.json, only while there are some)
    @classmethod
    def _universes(cls, p, sure=False):
        """The universes, leniently: an entry broken by hand is left out (its fixtures then send nothing, and the Patch
        says why). A file that can't be read now gives the last universes read from it, or with sure (a save, which
        writes them back) ProjectError."""
        import outputs
        raw, key = _read_file(p["universes"]), str(p["universes"])
        if raw is _LOCKED:
            if sure:
                raise cls._locked(p["universes"])
            raw = copy.deepcopy(cls._UNIVERSES_READ.get(key))       # (the last universes read from it, never none)
        else:
            if len(cls._UNIVERSES_READ) > 32:
                cls._UNIVERSES_READ.clear()
            cls._UNIVERSES_READ[key] = copy.deepcopy(raw) if isinstance(raw, list) else []
        raw = _as(raw, list, [])
        try:
            return outputs.clean_universes(raw, derive=True)
        except (ProjectError, TypeError, ValueError):                 # (any odd value: never a 500)
            given = {u["id"] for u in raw if isinstance(u, dict) and isinstance(u.get("id"), str)}
            good, ids, size = [], set(), 2                            # (each entry once: linear in the file)
            for i, x in enumerate(raw[:outputs.MAX_UNIVERSE_LIST], 1):
                try:
                    u = outputs.clean_universes([x], derive=True, first=i, given=given | ids)[0]
                except (ProjectError, TypeError, ValueError):
                    continue
                n = len(json.dumps(u, ensure_ascii=False).encode("utf-8")) + 2
                if u["id"] in ids or size + n > outputs.MAX_UNIVERSES_JSON:
                    continue
                good.append(u)
                ids.add(u["id"])
                size += n
            return good

    def _write_universes(self, p, universes):
        import outputs
        self._keep_aside(p["universes"], list, outputs.clean_universes)  # a hand-broken file is kept, not lost
        if universes:
            p["universes"].parent.mkdir(exist_ok=True)
            _write(p["universes"], universes)
        else:
            p["universes"].unlink(missing_ok=True)

    def _migrate(self, p):
        """Fixtures written by phases 9-13 (their own protocol, address and universe number) move to universes.json, once:
        universes.json first, then devices.json, each written atomically; the old devices.json is kept beside it as
        devices.pre-14a.json. A device list without such fixtures (the office) is never written. -> moved any?"""
        import outputs
        raw = _read(p["devices"], None)
        if not isinstance(raw, list) or not any(outputs.is_old_fixture(d) for d in raw):
            return False
        with self.lock:
            raw = _read(p["devices"], None)
            if not isinstance(raw, list) or not any(outputs.is_old_fixture(d) for d in raw):
                return False
            v = _as(_read(p["meta"], {}), dict, {}).get("version") if "meta" in p else None
            if isinstance(v, int) and not isinstance(v, bool) and v > VERSION:
                return False                        # (a newer version's folder: never written)
            try:
                self._fixtures(p, sure=True)
                devices, unis, changed = outputs.migrate_fixtures(raw, self._universes(p, sure=True))
            except ProjectError:
                return False                        # (more universes than a project may have, or a file that can't be
                #                                     read now: left as it is)
            if not changed:
                return False
            try:
                backup = p["devices"].with_name("devices.pre-14a.json")
                if not backup.exists():             # (whole or not at all: a half copy would never be made again)
                    half = backup.with_name(backup.name + ".tmp")
                    shutil.copyfile(p["devices"], half)
                    os.replace(half, backup)
                self._write_universes(p, unis)
                devices = self._stored(p, devices, self._adopt(p, devices))
                if self._is_office(p):
                    _write_text(p["devices"], json.dumps(devices, indent=2).replace("\n", os.linesep))
                else:
                    _write(p["devices"], devices)
            except OSError:
                return False                        # (a file held open: the fixtures run as they are, and move next time)
            self.written[p["devices"]] = devices
            return True

    def migrate(self, pid):
        """_migrate for a project by id (the engine, before it reads the devices of the project it opens)."""
        if not self.exists(pid):
            return False
        return self._migrate(self.paths(pid))

    def universes(self, pid):
        with self.lock:
            if not self.exists(pid):
                raise ProjectError("No such project.")
            p = self.paths(pid)
            self._migrate(p)
            return self._universes(p)

    def set_universes(self, pid, raw):
        """Save all of a project's universes. One that fixtures use can't go (InUse). Returns them."""
        import outputs
        with self.lock:
            p = self.office_paths() if pid == OFFICE else self._editable(pid)
            devices = self._my_devices(p)
            old, clean = self._universes(p, sure=True), outputs.clean_universes(raw)
            ids = {u["id"] for u in clean}
            for u in old:
                if u["id"] not in ids:
                    users = outputs.fixtures_in(devices, u["id"])
                    if users:
                        names = ", ".join(f"“{d.get('name') or d['mac']}”" for d in users[:5]) + \
                            (f" and {len(users) - 5} more" if len(users) > 5 else "")
                        raise InUse(f"The universe “{u['name']}” has fixtures in it: {names}. Move them to another "
                                    "universe first.")
            outputs.check_universes(devices, devices, old, clean)
            self._write_universes(p, clean)
            return json.loads(json.dumps(clean))

    def add_universe(self, pid, body):
        """One new universe ({"name"?, "outputs"}). Returns (all of them, the new one)."""
        if not isinstance(body, dict):
            raise ProjectError("Send the universe as an object: {\"name\", \"outputs\": [...]}.")
        with self.lock:
            p = self.office_paths() if pid == OFFICE else self._editable(pid)
            old = self._universes(p, sure=True)
            out = self.set_universes(pid, old + [{"name": body.get("name"), "outputs": body.get("outputs")}])
            return out, out[-1]

    def update_universe(self, pid, uid, body):
        """A universe's new name or outputs ({"name"?, "outputs"?}). Returns (all of them, that one)."""
        if not isinstance(body, dict):
            raise ProjectError("Send the changes as an object: {\"name\"?, \"outputs\"?}.")
        with self.lock:
            p = self.office_paths() if pid == OFFICE else self._editable(pid)
            old = self._universes(p, sure=True)
            k = next((i for i, u in enumerate(old) if u["id"] == uid), None)
            if k is None:
                raise NotFound("No such universe.")
            u = {**old[k], **{f: body[f] for f in ("name", "outputs") if f in body}}
            out = self.set_universes(pid, old[:k] + [u] + old[k + 1:])
            return out, out[k]

    def delete_universe(self, pid, uid):
        with self.lock:
            p = self.office_paths() if pid == OFFICE else self._editable(pid)
            old = self._universes(p, sure=True)
            if not any(u["id"] == uid for u in old):
                raise NotFound("No such universe.")
            return self.set_universes(pid, [u for u in old if u["id"] != uid])

    # -- Timeline: shows (the office's go in mapping/shows.json, a file of its own, deleted when emptied).
    # A project's shows are read once and kept, clean, with each show's size, until the file changes (its
    # stamp): a save cleans only the show it saves and splices it in, so a 1 MB file never stalls the lights.
    def _show_entry(self, p):
        """{"stamp", "shows" (clean, lenient), "sizes" (bytes per show), "strict" (the file is valid as it is),
        "error"} of a shows file, cached by its stamp."""
        import timeline
        path = p["shows"]
        stamp = _stamp(path)
        cache = self.__dict__.setdefault("_show_cache", {})
        hit = cache.get(str(path))
        if hit is not None and hit["stamp"] == stamp:
            return hit
        entry = {"stamp": stamp, "shows": [], "sizes": [], "strict": True, "error": None, "too_big": False}
        if stamp is not None:
            raw = _read(path, _BROKEN)
            if raw is _BROKEN or not isinstance(raw, list):
                entry.update(strict=False, error="shows.json of this project can't be read.")
            else:
                try:
                    entry["shows"], entry["sizes"] = timeline.clean_shows_sized(raw, timeline.between_frames)
                except ProjectError as e:
                    entry.update(shows=timeline.lenient_shows(raw, timeline.between_frames), strict=False,
                                 error=f"shows.json of this project can't be read: {e}",
                                 too_big="too big together" in str(e))     # (every show valid: only the total)
            if len(entry["sizes"]) != len(entry["shows"]):
                entry["sizes"] = [timeline.show_bytes(s) for s in entry["shows"]]
        if len(cache) > 64:
            cache.clear()
        cache[str(path)] = entry
        return entry

    def shows(self, pid):
        """A project's shows, clean (a hand-broken file keeps its valid shows). No files written. (The shows
        are shared with the cache: never change them in place.)"""
        with self.lock:
            if not self.exists(pid):
                raise ProjectError("No such project.")
            return list(self._show_entry(self.paths(pid))["shows"])

    def show(self, pid, sid):
        s = next((s for s in self.shows(pid) if s["id"] == sid), None) if isinstance(sid, str) else None
        if s is None:
            raise ProjectError("No such show.")
        return s

    def _put_shows(self, pid, shows, sizes):
        """Write clean shows (sizes: their show_bytes) over the project's shows.json, one size check; a
        hand-broken file is kept aside first. The office's file goes when it's emptied."""
        import timeline
        if len(shows) > timeline.MAX_SHOWS:
            raise timeline.ShowError(f"A project can have at most {timeline.MAX_SHOWS} shows.")
        if timeline.list_bytes(sizes) > timeline.MAX_BYTES:
            raise timeline.ShowError(f"The shows are too big together (at most {timeline.MAX_BYTES >> 20} MB).")
        p = self.paths(pid)
        entry = self._show_entry(p)
        if pid == OFFICE:
            p["shows"].parent.mkdir(exist_ok=True)
        if not entry["strict"] and entry["stamp"] is not None:
            self._keep_aside(p["shows"], list, timeline.clean_shows)     # a hand-broken file is kept, not lost
        if not shows and pid == OFFICE:
            p["shows"].unlink(missing_ok=True)     # no shows: the office is back to its files as they were
        else:
            _write_text(p["shows"], timeline.dumps_shows(shows))
        self.__dict__.setdefault("_show_cache", {})[str(p["shows"])] = {
            "stamp": _stamp(p["shows"]), "shows": list(shows), "sizes": list(sizes), "strict": True, "error": None,
            "too_big": False}
        return shows

    def _save_shows(self, pid, shows):
        """Save a whole list of shows (cleaned here). Used by tools and tests; the Timeline saves one."""
        import timeline
        clean = timeline.clean_shows(shows)
        return self._put_shows(pid, clean, [timeline.show_bytes(s) for s in clean])

    def _shows_writable(self, pid):
        if pid != OFFICE:
            self._editable(pid)
        elif not self.exists(pid):
            raise ProjectError("No such project.")

    def _add_show(self, pid, show):
        import timeline
        entry = self._show_entry(self.paths(pid))
        if len(entry["shows"]) >= timeline.MAX_SHOWS:
            raise ProjectError(f"A project can have at most {timeline.MAX_SHOWS} shows.")
        self._put_shows(pid, entry["shows"] + [show], entry["sizes"] + [timeline.show_bytes(show)])
        return show

    def new_show(self, pid, name):
        """A new show (300 s, one whole-room track). Returns it."""
        import timeline
        with self.lock:
            self._shows_writable(pid)
            return self._add_show(pid, timeline.new_show(name, self.shows(pid)))

    def duplicate_show(self, pid, sid, name=None):
        import timeline
        with self.lock:
            self._shows_writable(pid)
            cur = self.shows(pid)
            src = self.show(pid, sid)
            if len(cur) >= timeline.MAX_SHOWS:
                raise ProjectError(f"A project can have at most {timeline.MAX_SHOWS} shows.")
            return self._add_show(pid, timeline.duplicate(src, cur, name))

    def save_show(self, pid, sid, show):
        """Save one show (the id is sid; a new id adds it). Returns it clean. Only this show is cleaned."""
        import timeline
        with self.lock:
            self._shows_writable(pid)
            if not isinstance(sid, str) or not timeline.ID_RE.fullmatch(sid):
                raise ProjectError("No such show.")
            clean = timeline.clean_show(show, sid=sid)
            entry = self._show_entry(self.paths(pid))
            cur, sizes = entry["shows"], entry["sizes"]
            if any(s["id"] != sid and s["name"].lower() == clean["name"].lower() for s in cur):
                raise ProjectError(f"There is already a show called “{clean['name']}”.")
            size = timeline.show_bytes(clean)
            i = next((i for i, s in enumerate(cur) if s["id"] == sid), None)
            if i is None:
                if len(cur) >= timeline.MAX_SHOWS:
                    raise ProjectError(f"A project can have at most {timeline.MAX_SHOWS} shows.")
                self._put_shows(pid, cur + [clean], sizes + [size])
            else:
                self._put_shows(pid, cur[:i] + [clean] + cur[i + 1:], sizes[:i] + [size] + sizes[i + 1:])
            return clean

    def delete_show(self, pid, sid):
        with self.lock:
            self._shows_writable(pid)
            entry = self._show_entry(self.paths(pid))
            i = next((i for i, s in enumerate(entry["shows"]) if s["id"] == sid), None)
            if i is None:
                raise ProjectError("No such show.")
            self._put_shows(pid, entry["shows"][:i] + entry["shows"][i + 1:],
                            entry["sizes"][:i] + entry["sizes"][i + 1:])

    def shows_using(self, pid, fid):
        """[{"id", "name"}] of the project's shows with a clip of that effect."""
        import timeline
        try:
            return timeline.uses(self.shows(pid), fid)
        except ProjectError:
            return []
