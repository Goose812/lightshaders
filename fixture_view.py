"""Where a DMX fixture points: the physical data of its profile, its mounting, and what the 3D view draws of it
(docs/outputs.md "Fixtures in 3D"). Nothing here changes what is sent.

A profile's "physical" (all optional, DEFAULTS fill in):
    pan, tilt   [a, b]: degrees at the channel's value 0 and at its highest
    beam        the beam's full angle, degrees
    zoom        [a, b]: the beam's full angle at the zoom channel's value 0 and at its highest
    lens        the lens' radius, m
    soft        a soft edge (a wash) or a hard one (a spot)
    speed       [pan, tilt]: degrees a second at most
    head        {"pan", "tilt", "beam"}: a 3 x 4 matrix each (12 numbers, row by row, metres), the axis' or the lens'
                place relative to the one before it (the base, the pan axis, the tilt axis), in GDTF's axes: x right,
                y away from the front, z up, the beam along -z

A layout tube's "mount": {"turn", "tip", "spin"}, degrees. All 0: hanging, the beam straight down with pan and tilt at 0
degrees, the front towards +y (the bottom of the floor plan). spin turns the fixture about its own axis, then tip raises
the beam from down (0) through the front (90) to up (180, standing), then turn turns it about the vertical, clockwise on
the floor plan. web/fixture3d.js computes the pose."""

import hashlib
import re

import outputs
from projects import ProjectError, _num

PAN, TILT = (-270.0, 270.0), (-135.0, 135.0)
BEAM_HEAD, BEAM_STATIC = 15.0, 30.0
LENS = 0.05
KEYS = ("pan", "tilt", "beam", "zoom", "lens", "soft", "speed", "head")
JOINTS = ("pan", "tilt", "beam")
TURNS = ("turn", "tip", "spin")
ANGLE = (0.1, 170.0)                             # a beam's full angle, degrees
COLOURED = outputs.COLOURS


def _r(v, n=4):
    return round(float(v), n) + 0.0


def _pair(v, what, lo, hi):
    if not isinstance(v, (list, tuple)) or len(v) != 2:
        raise ProjectError(f"{what} must be two numbers, at the channel's lowest and highest value.")
    return [_r(_num(x, what, lo, hi)) for x in v]


def clean_physical(ph, what="The profile", lenient=False):
    """A profile's physical data, checked: {} when there is none. lenient (a file changed by hand, an import): a value
    that isn't valid is left out in place of refusing all of it."""
    if ph is None:
        return {}
    if not isinstance(ph, dict):
        if lenient:
            return {}
        raise ProjectError(f"{what}: physical must be an object, like {{\"pan\": [-270, 270], \"beam\": 15}}.")
    extra = [str(k)[:40] for k in ph if k not in KEYS]
    if extra and not lenient:
        raise ProjectError(f"{what}: physical has {', '.join(KEYS)}, not {', '.join(sorted(extra))}.")
    out = {}
    for k in KEYS:
        if ph.get(k) is None:
            continue
        try:
            out[k] = _clean_one(k, ph[k], f"{what}: physical {k}")
        except (ProjectError, TypeError, ValueError, OverflowError) as e:
            if not lenient:
                raise e if isinstance(e, ProjectError) else ProjectError(f"{what}: physical {k} isn't valid.")
    return out


def _clean_one(k, v, what):
    if k in ("pan", "tilt"):
        return _pair(v, what, -3600, 3600)
    if k == "zoom":
        return _pair(v, what, *ANGLE)
    if k == "speed":                             # (degrees a second at most: pan, tilt)
        return _pair(v, what, 1, 2000)
    if k == "beam":
        return _r(_num(v, what, *ANGLE))
    if k == "lens":
        return _r(_num(v, what, 0.001, 1))
    if k == "soft":
        if not isinstance(v, bool):
            raise ProjectError(f"{what} must be true or false.")
        return v
    if not isinstance(v, dict) or any(j not in JOINTS for j in v):
        raise ProjectError(f"{what} must be an object with pan, tilt and beam.")
    out = {}
    for j in JOINTS:
        m = v.get(j)
        if m is None:
            continue
        if not isinstance(m, list) or len(m) != 12:
            raise ProjectError(f"{what}: {j} must be 12 numbers, a 3 x 4 matrix.")
        m = [_r(_num(x, f"{what}: {j}", -10, 10), 5) for x in m]
        for r in range(3):                       # (a rotation: rows of length 1, square to each other)
            for s in range(r, 3):
                d = sum(m[4 * r + c] * m[4 * s + c] for c in range(3))
                if abs(d - (r == s)) > 0.02:
                    raise ProjectError(f"{what}: {j}'s first three columns must be a rotation.")
        out[j] = m
    return out


def fit(ph, channels):
    """The part of a physical that a profile with these channels uses."""
    have = {c.get("attr") for c in channels if isinstance(c, dict)}
    drop = {k for k in ("pan", "tilt", "zoom") if k not in have} | ({"head", "speed"} if not have & {"pan", "tilt"} else set())
    return {k: v for k, v in ph.items() if k not in drop}


def clean_mount(m, what):
    """A tube's mounting, checked: a dict with the angles that aren't 0, or None when it hangs as it is."""
    if m is None:
        return None
    if not isinstance(m, dict) or any(k not in TURNS for k in m):
        raise ProjectError(f"{what}: mount must be an object with turn, tip and spin, in degrees.")
    out = {}
    for k in TURNS:
        if m.get(k) is not None:
            v = _r(_num(m[k], f"{what}: mount {k}", -360, 360), 2)
            if v:
                out[k] = v
    return out or None


def _at(pair, v, top):
    return pair[0] + (pair[1] - pair[0]) * v / top


JET = re.compile(r"(?i)\bco[2₂](?![a-z0-9])|\bcryo|\bjets?\b")
_SEEN = {}                                       # {digest of the fixture and physical: describe's answer}


def is_jet(dev, model=None):
    """Is it a CO2 jet, by its own name or its profile's (model)?"""
    return JET.search(f"{dev.get('name') or ''} {model or ''}") is not None


def describe(dev, physical=None, model=None):
    """_describe, remembered: a rig's layout is read again at every change, with most of its fixtures as they were."""
    if not outputs.is_fixture(dev):
        return None
    key = hashlib.blake2b(repr((dev["fixture"], physical)).encode("utf-8", "replace"), digest_size=16).digest()
    got = _SEEN.get(key)
    if got is None:
        got = _describe(dev, physical)
        if got is None:
            return None
        if len(_SEEN) >= 4096:
            _SEEN.clear()
        _SEEN[key] = got
    # a CO2 jet, by its own name or its profile's: the 3D view can draw its gas (web/view3d.js); nothing is ever sent for it
    if is_jet(dev, model):
        return {**got, "jet": True}
    return dict(got)


def _describe(dev, physical=None):
    """What the 3D view draws of a fixture of one cell: {"pan", "tilt": degrees or None (no such channel), "beam":
    degrees, "lens", "soft", "light": does it give light, "head"?, "speed"?}. None for a bar of several cells (drawn as a strip)
    and for a fixture that can't be used."""
    if not outputs.is_fixture(dev):
        return None
    try:
        fx = outputs.clean_fixture(dev["fixture"])
        table = {t["attr"]: t for t in outputs.attr_table(fx["channels"])}
    except (ProjectError, TypeError, ValueError, KeyError):
        return None
    if fx["cells"] != 1:
        return None
    ph, vals = clean_physical(physical, lenient=True), fx.get("values") or {}
    held = {a: (vals.get(a, t["home"]), t["max"]) for a, t in table.items()}
    mixes = any(isinstance(c, str) and c in COLOURED for c in fx["channels"])
    moves, gobo = "pan" in table or "tilt" in table, "gobo" in table or "gobo2" in table
    beam = ph.get("beam") or (BEAM_HEAD if moves or gobo else BEAM_STATIC)
    if "zoom" in ph and "zoom" in held:
        beam = _at(ph["zoom"], *held["zoom"])
    return {"pan": _r(_at(ph.get("pan", PAN), *held["pan"]), 2) if "pan" in held else None,
            "tilt": _r(_at(ph.get("tilt", TILT), *held["tilt"]), 2) if "tilt" in held else None,
            "beam": _r(beam, 2), "lens": ph.get("lens", LENS), "soft": ph.get("soft", mixes and not gobo),
            "light": any(isinstance(c, str) for c in fx["channels"])
            or any(t["driven"] for t in table.values()),
            **({"head": ph["head"]} if ph.get("head") else {}), **({"speed": ph["speed"]} if ph.get("speed") and moves else {})}
