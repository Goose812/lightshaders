"""Tube shapes and the LED positions derived from them.

A drawn tube stores its shape; the LED positions (`xyz`) are always computed from it. Coordinates are
metres: x along the room, y across, z below the ceiling (down positive). The kinds:

    {"kind": "line", "a": [x, y, z], "b": [x, y, z]}
    {"kind": "path", "points": [[x, y, z], ...]}                       2 to 256 points, a polyline
    {"kind": "arc", "centre": [x, y, z], "radius": r, "start": s, "sweep": w}

An arc lies in the horizontal plane at the centre's z. `start` and `sweep` are in turns (0 = +x, 0.25 = +y);
a full ring is sweep 1 (or -1). Any kind may carry `"reverse": true`: the data runs from the other end.

LED i of n sits at fraction (i + 0.5) / n of the total length (by arc length). `web/shapes.js` is the
browser's twin of this file; `tests/shapes_parity.js` keeps the two equal. numpy only, no project imports.

A scanned tube (positions without a shape) can carry a small correction instead, `adjust`:

    {"move": [dx, dy, dz], "turn": degrees}

The tube is turned around its centre (the mean of its LED positions) in the horizontal plane, positive from
+x towards +y (clockwise on the floor plan, whose y runs down), then moved. At most 1 m and 45° either way:
it corrects a scan, it doesn't replace one. The scanned positions themselves stay as they are.
"""

import math
import numbers
from decimal import ROUND_HALF_UP, Decimal, localcontext

import numpy as np

KINDS = ("line", "path", "arc")
MAX_COORD = 1000.0
MIN_LENGTH = 0.01
MIN_RADIUS, MAX_RADIUS = 0.01, 500.0
MIN_SWEEP, MAX_SWEEP = 0.001, 1.0
MIN_POINTS, MAX_POINTS = 2, 256
MAX_LEDS = 2000
MAX_MOVE, MAX_TURN = 1.0, 45.0      # an adjustment of a scanned tube: metres, degrees
_EPS = 1e-9         # length comparisons forgive float noise (sqrt of rounded coordinates)
_AXES = ("x", "y", "z")


class ShapeError(ValueError):
    """A shape that can't be used; the message is a readable sentence."""


def _round4(v):
    """Round to 4 decimals, half away from zero on the exact binary value (what JS toFixed(4) does), so
    the Python and JS cleaners give the same numbers. -0 becomes 0."""
    with localcontext() as ctx:
        ctx.prec = 400
        r = float(Decimal(v).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP))
    return r + 0.0


def _is_num(v):
    return isinstance(v, numbers.Real) and not isinstance(v, (bool, np.bool_))


def _number(v, label):
    """A finite number, rounded. `label` starts the message, e.g. "Arc radius"."""
    if not _is_num(v):
        raise ShapeError(f"{label} must be a number.")
    try:
        f = float(v)
    except (OverflowError, ValueError):
        raise ShapeError(f"{label} must be a finite number.") from None
    if not math.isfinite(f):
        raise ShapeError(f"{label} must be a finite number.")
    return _round4(f)


def _point(p, label):
    if not isinstance(p, (list, tuple)) or len(p) != 3:
        raise ShapeError(f"{label} must be a list of three numbers [x, y, z].")
    out = []
    for axis, v in zip(_AXES, p):
        f = _number(v, f"{label}: {axis}")
        if abs(f) > MAX_COORD:
            raise ShapeError(f"{label}: {axis} must be between -1000 and 1000 m.")
        out.append(f)
    return out


def _dist(p, q):
    dx, dy, dz = q[0] - p[0], q[1] - p[1], q[2] - p[2]
    return math.sqrt(dx * dx + dy * dy + dz * dz)


def clean(shape):
    """Validate a shape and return a cleaned copy: known keys only, numbers rounded to 4 decimals,
    `reverse` kept only when true. Raises ShapeError with a readable sentence."""
    if not isinstance(shape, dict):
        raise ShapeError("A shape must be an object.")
    kind = shape.get("kind")
    if not isinstance(kind, str):
        raise ShapeError('A shape needs a kind: "line", "path" or "arc".')
    if kind not in KINDS:
        raise ShapeError(f'Unknown shape kind "{kind[:40]}"; use "line", "path" or "arc".')

    if kind == "line":
        a = _point(shape.get("a"), "Line point a")
        b = _point(shape.get("b"), "Line point b")
        if _dist(a, b) < MIN_LENGTH - _EPS:
            raise ShapeError("A line must be at least 1 cm long.")
        out = {"kind": "line", "a": a, "b": b}
    elif kind == "path":
        pts = shape.get("points")
        if not isinstance(pts, (list, tuple)):
            raise ShapeError("Path points must be a list of points [x, y, z].")
        if not MIN_POINTS <= len(pts) <= MAX_POINTS:
            raise ShapeError(f"A path needs 2 to 256 points; this one has {len(pts)}.")
        pts = [_point(p, f"Path point {i + 1}") for i, p in enumerate(pts)]
        total = 0.0
        for k in range(len(pts) - 1):
            total += _dist(pts[k], pts[k + 1])
        if total < MIN_LENGTH - _EPS:
            raise ShapeError("A path must be at least 1 cm long in total.")
        out = {"kind": "path", "points": pts}
    else:
        centre = _point(shape.get("centre"), "Arc centre")
        radius = _number(shape.get("radius"), "Arc radius")
        if not MIN_RADIUS <= radius <= MAX_RADIUS:
            raise ShapeError("Arc radius must be between 0.01 and 500 m.")
        start = _number(shape.get("start"), "Arc start")
        sweep = _number(shape.get("sweep"), "Arc sweep")
        if abs(sweep) > MAX_SWEEP:
            raise ShapeError("Arc sweep must be between -1 and 1 turn.")
        if abs(sweep) < MIN_SWEEP:
            raise ShapeError("Arc sweep must be at least 0.001 turn either way.")
        out = {"kind": "arc", "centre": centre, "radius": radius, "start": start, "sweep": sweep}

    if "reverse" in shape:
        rev = shape["reverse"]
        if not isinstance(rev, (bool, np.bool_)):
            raise ShapeError("Shape reverse must be true or false.")
        if rev:
            out["reverse"] = True
    return out


def _path_cum(pts):
    """Cumulative arc length at each point of a path (plain floats, same order of operations as JS)."""
    cum = [0.0]
    for k in range(len(pts) - 1):
        cum.append(cum[-1] + _dist(pts[k], pts[k + 1]))
    return cum


def length(shape):
    """Total length of a cleaned shape, in metres."""
    kind = shape["kind"]
    if kind == "line":
        return _dist(shape["a"], shape["b"])
    if kind == "path":
        return _path_cum(shape["points"])[-1]
    return abs(shape["sweep"]) * 2.0 * math.pi * shape["radius"]


def points(shape, n, most=MAX_LEDS):
    """LED positions of a cleaned shape: an (n, 3) float array, LED i at fraction (i + 0.5) / n of the
    length; with `reverse`, LED 0 is at the other end. 1 <= n <= most (2000; a strip of an Art-Net or sACN
    controller can have 4096: projects.py)."""
    if not (isinstance(n, numbers.Integral) and not isinstance(n, (bool, np.bool_))) or not 1 <= n <= most:
        raise ShapeError(f"LED count must be a whole number from 1 to {most}.")
    n = int(n)
    f = (np.arange(n, dtype=float) + 0.5) / n
    kind = shape["kind"]
    if kind == "line":
        a = np.asarray(shape["a"], dtype=float)
        b = np.asarray(shape["b"], dtype=float)
        out = a[None, :] + f[:, None] * (b - a)[None, :]
    elif kind == "path":
        pts = np.asarray(shape["points"], dtype=float)
        cum = np.asarray(_path_cum(shape["points"]))
        nseg = len(pts) - 1
        s = f * cum[-1]
        # the segment k with cum[k] <= s < cum[k + 1]; side="right" steps over zero-length segments
        k = np.clip(np.searchsorted(cum, s, side="right") - 1, 0, nseg - 1)
        seg = cum[k + 1] - cum[k]
        t = np.where(seg > 0, (s - cum[k]) / np.where(seg > 0, seg, 1.0), 0.0)
        out = pts[k] + t[:, None] * (pts[k + 1] - pts[k])
    else:
        cx, cy, cz = shape["centre"]
        r = shape["radius"]
        start = shape["start"]
        t0 = start - math.floor(start)          # exact; keeps precision for large start values
        ang = 2.0 * math.pi * (t0 + f * shape["sweep"])
        out = np.column_stack([cx + r * np.cos(ang), cy + r * np.sin(ang), np.full(n, float(cz))])
    if shape.get("reverse"):
        out = out[::-1]
    return np.ascontiguousarray(out, dtype=float)


def clean_adjust(adj):
    """Validate a scanned tube's adjustment and return a cleaned copy ({"move": [dx, dy, dz], "turn": deg},
    numbers rounded to 4 decimals), or None when it changes nothing (null, or no move and no turn). A missing
    move or turn is none. Raises ShapeError with a readable sentence."""
    if adj is None:
        return None
    if not isinstance(adj, dict):
        raise ShapeError('An adjustment must be an object {"move": [dx, dy, dz], "turn": degrees}.')
    move = adj.get("move")
    move = [0, 0, 0] if move is None else move
    mv = _point(move, "Adjust move")
    if _dist([0.0, 0.0, 0.0], mv) > MAX_MOVE + _EPS:
        raise ShapeError("An adjustment moves a tube at most 1 m.")
    turn = adj.get("turn")
    turn = _number(0 if turn is None else turn, "Adjust turn")
    if abs(turn) > MAX_TURN:
        raise ShapeError("An adjustment turns a tube at most 45° either way.")
    if not any(mv) and not turn:
        return None
    return {"move": mv, "turn": turn}


def adjusted(xyz, adj):
    """LED positions (n, 3) with a cleaned adjustment applied: turned around their mean in the horizontal plane
    (degrees, from +x towards +y), then moved. Without one, the positions as they are (the same array)."""
    pts = np.asarray(xyz, dtype=float)
    if not adj or not len(pts):
        return pts
    c = pts.mean(axis=0)
    a = math.radians(adj["turn"])
    ca, sa = math.cos(a), math.sin(a)
    dx, dy = pts[:, 0] - c[0], pts[:, 1] - c[1]
    m = adj["move"]
    return np.column_stack([c[0] + ca * dx - sa * dy + m[0], c[1] + sa * dx + ca * dy + m[1], pts[:, 2] + m[2]])
