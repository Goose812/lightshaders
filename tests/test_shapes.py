"""Tests for shapes.py (tube shapes -> LED positions).   python -s tests/test_shapes.py

Plain asserts, no pytest needed: every test_* function runs; the script exits 1 if any fails.
`python -s tests/test_shapes.py --write-fixture` rewrites tests/shapes_fixture.json, the values
tests/shapes_parity.js checks web/shapes.js against."""

import json
import math
import os
import random
import sys
import time
import traceback

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

import shapes  # noqa: E402
from shapes import ShapeError  # noqa: E402

FIXTURE = os.path.join(HERE, "shapes_fixture.json")
NAN, INF = float("nan"), float("inf")

# The parity cases: raw input (extra keys, unrounded numbers are fine), and an LED count.
CASES = [
    ("line along x", {"kind": "line", "a": [0, 0, 0], "b": [2, 0, 0]}, 8),
    ("line sloping", {"kind": "line", "a": [1.5, -0.25, 0.1], "b": [3.25, 2.0, 1.4]}, 7),
    ("line reversed", {"kind": "line", "a": [0, 0, 0.2], "b": [1, 1, 0.2], "reverse": True}, 5),
    ("line one LED", {"kind": "line", "a": [0, 0, 0], "b": [0, 0, 1]}, 1),
    ("line unrounded, extra keys", {"kind": "line", "a": [0.123456789, 1.00004999, 0], "b": [2.71828, -0.00001, 0.5],
                                    "colour": "red", "reverse": False}, 3),
    ("path L", {"kind": "path", "points": [[0, 0, 0], [1, 0, 0], [1, 1, 0]]}, 4),
    ("path zigzag odd", {"kind": "path", "points": [[0, 0, 0], [0.5, 0.3, 0], [1.0, 0.0, 0.2], [1.5, 0.4, 0.2],
                                                    [2.2, 0.1, 0.0]]}, 13),
    ("path duplicate points", {"kind": "path", "points": [[0, 0, 0], [0, 0, 0], [1, 0, 0], [1, 0, 0], [1, 2, 0],
                                                          [1, 2, 0]]}, 9),
    ("path reversed", {"kind": "path", "points": [[0, 0, 0], [3, 0, 0], [3, 0, 1.5]], "reverse": True}, 6),
    ("path one LED", {"kind": "path", "points": [[0, 0, 0], [1, 0, 0], [1, 3, 0]]}, 1),
    ("arc full ring", {"kind": "arc", "centre": [2, 1, 0.3], "radius": 0.5, "start": 0, "sweep": 1}, 12),
    ("arc quarter", {"kind": "arc", "centre": [0, 0, 0], "radius": 1, "start": 0.25, "sweep": 0.25}, 5),
    ("arc clockwise reversed", {"kind": "arc", "centre": [1, 1, 0.1], "radius": 0.75, "start": -0.1, "sweep": -0.6,
                                "reverse": True}, 9),
    ("arc large start", {"kind": "arc", "centre": [0, 0, 0], "radius": 2.5, "start": 12345.375, "sweep": -1}, 11),
    ("arc one LED", {"kind": "arc", "centre": [0, 0, 0], "radius": 1, "start": 0, "sweep": 0.5}, 1),
    ("long line, a tube's 481 LEDs", {"kind": "line", "a": [-500, 3, 0], "b": [500, -3, 2]}, 481),
]

# Shapes both cleaners must reject, with the exact message.
BAD = [
    ("not an object", [0, 0, 0], "A shape must be an object."),
    ("null", None, "A shape must be an object."),
    ("string", "line", "A shape must be an object."),
    ("no kind", {"a": [0, 0, 0], "b": [1, 0, 0]}, 'A shape needs a kind: "line", "path" or "arc".'),
    ("kind not a string", {"kind": 3}, 'A shape needs a kind: "line", "path" or "arc".'),
    ("unknown kind", {"kind": "circle"}, 'Unknown shape kind "circle"; use "line", "path" or "arc".'),
    ("line missing b", {"kind": "line", "a": [0, 0, 0]}, "Line point b must be a list of three numbers [x, y, z]."),
    ("line point too short", {"kind": "line", "a": [0, 0], "b": [1, 0, 0]},
     "Line point a must be a list of three numbers [x, y, z]."),
    ("line point too long", {"kind": "line", "a": [0, 0, 0, 0], "b": [1, 0, 0]},
     "Line point a must be a list of three numbers [x, y, z]."),
    ("point as object", {"kind": "line", "a": {"x": 0}, "b": [1, 0, 0]},
     "Line point a must be a list of three numbers [x, y, z]."),
    ("string coordinate", {"kind": "line", "a": [0, "1", 0], "b": [1, 0, 0]}, "Line point a: y must be a number."),
    ("bool coordinate", {"kind": "line", "a": [0, 0, 0], "b": [True, 0, 0]}, "Line point b: x must be a number."),
    ("null coordinate", {"kind": "line", "a": [0, 0, None], "b": [1, 0, 0]}, "Line point a: z must be a number."),
    ("NaN coordinate", {"kind": "line", "a": [NAN, 0, 0], "b": [1, 0, 0]}, "Line point a: x must be a finite number."),
    ("inf coordinate", {"kind": "line", "a": [0, 0, 0], "b": [1, -INF, 0]},
     "Line point b: y must be a finite number."),
    ("huge coordinate", {"kind": "line", "a": [0, 0, 0], "b": [1000.1, 0, 0]},
     "Line point b: x must be between -1000 and 1000 m."),
    ("huge negative coordinate", {"kind": "line", "a": [0, 0, -1e9], "b": [1, 0, 0]},
     "Line point a: z must be between -1000 and 1000 m."),
    ("line too short", {"kind": "line", "a": [0, 0, 0], "b": [0.005, 0.005, 0]}, "A line must be at least 1 cm long."),
    ("line zero length", {"kind": "line", "a": [1, 1, 1], "b": [1, 1, 1]}, "A line must be at least 1 cm long."),
    ("line just under 1 cm", {"kind": "line", "a": [0, 0, 0], "b": [0.00994, 0, 0]},
     "A line must be at least 1 cm long."),
    ("path points not a list", {"kind": "path", "points": "0,0,0"}, "Path points must be a list of points [x, y, z]."),
    ("path missing points", {"kind": "path"}, "Path points must be a list of points [x, y, z]."),
    ("path one point", {"kind": "path", "points": [[0, 0, 0]]}, "A path needs 2 to 256 points; this one has 1."),
    ("path empty", {"kind": "path", "points": []}, "A path needs 2 to 256 points; this one has 0."),
    ("path too many points", {"kind": "path", "points": [[i * 0.01, 0, 0] for i in range(257)]},
     "A path needs 2 to 256 points; this one has 257."),
    ("path bad point", {"kind": "path", "points": [[0, 0, 0], [1, 0, 0], [1, 1]]},
     "Path point 3 must be a list of three numbers [x, y, z]."),
    ("path NaN", {"kind": "path", "points": [[0, 0, 0], [1, NAN, 0]]}, "Path point 2: y must be a finite number."),
    ("path all one point", {"kind": "path", "points": [[2, 2, 0], [2, 2, 0], [2, 2, 0]]},
     "A path must be at least 1 cm long in total."),
    ("path too short", {"kind": "path", "points": [[0, 0, 0], [0.004, 0, 0], [0.004, 0.004, 0]]},
     "A path must be at least 1 cm long in total."),
    ("arc missing centre", {"kind": "arc", "radius": 1, "start": 0, "sweep": 1},
     "Arc centre must be a list of three numbers [x, y, z]."),
    ("arc missing radius", {"kind": "arc", "centre": [0, 0, 0], "start": 0, "sweep": 1}, "Arc radius must be a number."),
    ("arc radius string", {"kind": "arc", "centre": [0, 0, 0], "radius": "1", "start": 0, "sweep": 1},
     "Arc radius must be a number."),
    ("arc radius bool", {"kind": "arc", "centre": [0, 0, 0], "radius": True, "start": 0, "sweep": 1},
     "Arc radius must be a number."),
    ("arc radius zero", {"kind": "arc", "centre": [0, 0, 0], "radius": 0, "start": 0, "sweep": 1},
     "Arc radius must be between 0.01 and 500 m."),
    ("arc radius negative", {"kind": "arc", "centre": [0, 0, 0], "radius": -1, "start": 0, "sweep": 1},
     "Arc radius must be between 0.01 and 500 m."),
    ("arc radius too big", {"kind": "arc", "centre": [0, 0, 0], "radius": 500.01, "start": 0, "sweep": 1},
     "Arc radius must be between 0.01 and 500 m."),
    ("arc radius inf", {"kind": "arc", "centre": [0, 0, 0], "radius": INF, "start": 0, "sweep": 1},
     "Arc radius must be a finite number."),
    ("arc start NaN", {"kind": "arc", "centre": [0, 0, 0], "radius": 1, "start": NAN, "sweep": 1},
     "Arc start must be a finite number."),
    ("arc start missing", {"kind": "arc", "centre": [0, 0, 0], "radius": 1, "sweep": 1}, "Arc start must be a number."),
    ("arc sweep missing", {"kind": "arc", "centre": [0, 0, 0], "radius": 1, "start": 0}, "Arc sweep must be a number."),
    ("arc sweep too big", {"kind": "arc", "centre": [0, 0, 0], "radius": 1, "start": 0, "sweep": 1.5},
     "Arc sweep must be between -1 and 1 turn."),
    ("arc sweep too negative", {"kind": "arc", "centre": [0, 0, 0], "radius": 1, "start": 0, "sweep": -1.0001},
     "Arc sweep must be between -1 and 1 turn."),
    ("arc sweep zero", {"kind": "arc", "centre": [0, 0, 0], "radius": 1, "start": 0, "sweep": 0},
     "Arc sweep must be at least 0.001 turn either way."),
    ("arc sweep tiny", {"kind": "arc", "centre": [0, 0, 0], "radius": 1, "start": 0, "sweep": -0.0009},
     "Arc sweep must be at least 0.001 turn either way."),
    ("arc sweep -inf", {"kind": "arc", "centre": [0, 0, 0], "radius": 1, "start": 0, "sweep": -INF},
     "Arc sweep must be a finite number."),
    ("arc centre huge", {"kind": "arc", "centre": [0, 2000, 0], "radius": 1, "start": 0, "sweep": 1},
     "Arc centre: y must be between -1000 and 1000 m."),
    ("reverse not a bool", {"kind": "line", "a": [0, 0, 0], "b": [1, 0, 0], "reverse": 1},
     "Shape reverse must be true or false."),
    ("reverse string", {"kind": "line", "a": [0, 0, 0], "b": [1, 0, 0], "reverse": "true"},
     "Shape reverse must be true or false."),
    ("reverse null", {"kind": "arc", "centre": [0, 0, 0], "radius": 1, "start": 0, "sweep": 1, "reverse": None},
     "Shape reverse must be true or false."),
]

# Adjustments of scanned tubes (clean_adjust, adjusted): raw input and the scanned positions it applies to.
_SCAN = [[0.1, 0.2, 0.0], [0.6, 0.25, 0.05], [1.1, 0.35, 0.12], [1.6, 0.3, 0.2], [2.05, 0.2, 0.31]]
ADJUST = [
    ("move only", {"move": [0.05, -0.02, 0.01]}, _SCAN),
    ("turn only", {"turn": 12.5}, _SCAN),
    ("move and turn, unrounded", {"move": [0.123456, 0.3, -0.25], "turn": -44.99999, "note": "x"}, _SCAN),
    ("full metre", {"move": [0.6, 0.8, 0], "turn": 45}, _SCAN),
    ("nothing", {"move": [0, 0, 0], "turn": 0}, _SCAN),
    ("null parts", {"move": None, "turn": None}, _SCAN),
    ("one LED", {"move": [0, 0, 0.1], "turn": 30}, [[1.0, 2.0, 0.5]]),
]
BAD_ADJUST = [
    ("not an object", [0, 0, 0], 'An adjustment must be an object {"move": [dx, dy, dz], "turn": degrees}.'),
    ("move too short", {"move": [0, 0]}, "Adjust move must be a list of three numbers [x, y, z]."),
    ("move string", {"move": [0, "1", 0]}, "Adjust move: y must be a number."),
    ("move NaN", {"move": [NAN, 0, 0]}, "Adjust move: x must be a finite number."),
    ("move over 1 m", {"move": [0.8, 0.6, 0.01]}, "An adjustment moves a tube at most 1 m."),
    ("move huge", {"move": [0, 0, 5000]}, "Adjust move: z must be between -1000 and 1000 m."),
    ("turn bool", {"turn": True}, "Adjust turn must be a number."),
    ("turn string", {"turn": "5"}, "Adjust turn must be a number."),
    ("turn inf", {"turn": INF}, "Adjust turn must be a finite number."),
    ("turn over 45", {"turn": 45.001}, "An adjustment turns a tube at most 45° either way."),
    ("turn under -45", {"turn": -90}, "An adjustment turns a tube at most 45° either way."),
]


# ---------------------------------------------------------------- fixture I/O (NaN/inf as {"$float": ...})

def _encode(v):
    if isinstance(v, float) and not math.isfinite(v):
        return {"$float": "nan" if v != v else ("inf" if v > 0 else "-inf")}
    if isinstance(v, dict):
        return {k: _encode(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [_encode(x) for x in v]
    return v


def _decode(v):
    if isinstance(v, dict):
        if set(v) == {"$float"}:
            return float(v["$float"])
        return {k: _decode(x) for k, x in v.items()}
    if isinstance(v, list):
        return [_decode(x) for x in v]
    return v


def build_fixture():
    cases = []
    for name, shape, n in CASES:
        c = shapes.clean(shape)
        cases.append({"name": name, "shape": shape, "clean": c, "n": n, "length": shapes.length(c),
                      "points": shapes.points(c, n).tolist()})
    bad = [{"name": name, "shape": _encode(shape), "error": msg} for name, shape, msg in BAD]
    adjust = []
    for name, adj, xyz in ADJUST:
        c = shapes.clean_adjust(adj)
        adjust.append({"name": name, "adjust": adj, "clean": c, "xyz": xyz, "points": shapes.adjusted(xyz, c).tolist()})
    bad_adjust = [{"name": name, "adjust": _encode(adj), "error": msg} for name, adj, msg in BAD_ADJUST]
    return {"about": "Written by python -s tests/test_shapes.py --write-fixture; checked by tests/shapes_parity.js. "
                     "Non-finite numbers are {\"$float\": \"nan\" | \"inf\" | \"-inf\"}.",
            "tolerance": 1e-6, "cases": cases, "bad": bad, "adjust": adjust, "bad_adjust": bad_adjust}


def write_fixture():
    with open(FIXTURE, "w", encoding="utf-8", newline="\n") as fh:
        fx = build_fixture()

        def row(v):                                     # one case per line keeps the file readable
            return json.dumps(v, allow_nan=False)

        fh.write("{\n")
        fh.write(f' "about": {row(fx["about"])},\n "tolerance": {row(fx["tolerance"])},\n')
        fh.write(' "cases": [\n  ' + ",\n  ".join(row(c) for c in fx["cases"]) + "\n ],\n")
        fh.write(' "bad": [\n  ' + ",\n  ".join(row(b) for b in fx["bad"]) + "\n ],\n")
        fh.write(' "adjust": [\n  ' + ",\n  ".join(row(a) for a in fx["adjust"]) + "\n ],\n")
        fh.write(' "bad_adjust": [\n  ' + ",\n  ".join(row(b) for b in fx["bad_adjust"]) + "\n ]\n}\n")


def load_fixture():
    with open(FIXTURE, encoding="utf-8") as fh:
        return _decode(json.load(fh))


def rejects(shape, msg=None):
    try:
        shapes.clean(shape)
    except ShapeError as e:
        assert msg is None or str(e) == msg, f"wrong message: {e!s} (wanted {msg})"
        return str(e)
    raise AssertionError(f"accepted {shape!r}")


def close(a, b, tol=1e-9):
    return np.allclose(np.asarray(a, dtype=float), np.asarray(b, dtype=float), atol=tol, rtol=0)


# ---------------------------------------------------------------- clean

def test_clean_line():
    c = shapes.clean({"kind": "line", "a": [0, 0, 0], "b": [1, 2, 3], "junk": 1})
    assert c == {"kind": "line", "a": [0.0, 0.0, 0.0], "b": [1.0, 2.0, 3.0]}
    assert all(isinstance(v, float) for v in c["a"] + c["b"])


def test_clean_path_and_tuples():
    c = shapes.clean({"kind": "path", "points": ((0, 0, 0), (1, 0, 0.5))})
    assert c == {"kind": "path", "points": [[0.0, 0.0, 0.0], [1.0, 0.0, 0.5]]}


def test_clean_arc_keeps_start_as_given():
    c = shapes.clean({"kind": "arc", "centre": [1, 2, 0.3], "radius": 0.5, "start": 3.75, "sweep": -0.5,
                      "name": "x"})
    assert c == {"kind": "arc", "centre": [1.0, 2.0, 0.3], "radius": 0.5, "start": 3.75, "sweep": -0.5}
    assert shapes.clean({"kind": "arc", "centre": [0, 0, 0], "radius": 1, "start": -7.1, "sweep": 1})["start"] == -7.1


def test_clean_rounds_to_4_decimals():
    c = shapes.clean({"kind": "line", "a": [0.123456, -0.00004, 1.00005], "b": [2.99999, 0, 0]})
    assert c["a"] == [0.1235, 0.0, 1.0001] and c["b"] == [3.0, 0.0, 0.0], c
    assert math.copysign(1, c["a"][1]) == 1, "-0 must be cleaned to 0"
    assert shapes.clean(c) == c, "clean is idempotent"


def test_clean_reverse_kept_only_when_true():
    base = {"kind": "line", "a": [0, 0, 0], "b": [1, 0, 0]}
    assert "reverse" not in shapes.clean(dict(base, reverse=False))
    assert shapes.clean(dict(base, reverse=True))["reverse"] is True


def test_clean_limits_accepted_at_the_edge():
    shapes.clean({"kind": "line", "a": [-1000, 1000, 0], "b": [1000, -1000, 1000]})
    shapes.clean({"kind": "line", "a": [0, 0, 0], "b": [0.01, 0, 0]})
    shapes.clean({"kind": "line", "a": [0, 0, 0], "b": [0.00996, 0, 0]})        # rounds up to 0.01
    shapes.clean({"kind": "path", "points": [[i * 0.01, 0, 0] for i in range(256)]})
    for r in (0.01, 500):
        shapes.clean({"kind": "arc", "centre": [0, 0, 0], "radius": r, "start": 0, "sweep": 1})
    for w in (1, -1, 0.001, -0.001):
        shapes.clean({"kind": "arc", "centre": [0, 0, 0], "radius": 1, "start": 0, "sweep": w})
    shapes.clean({"kind": "arc", "centre": [0, 0, 0], "radius": 1, "start": 1e300, "sweep": 1})


def test_clean_numpy_numbers():
    c = shapes.clean({"kind": "line", "a": [np.float64(0.5), np.int64(1), 0], "b": [2, 0, 0], "reverse": np.bool_(True)})
    assert c["a"] == [0.5, 1.0, 0.0] and c["reverse"] is True
    rejects({"kind": "line", "a": [np.bool_(True), 0, 0], "b": [1, 0, 0]}, "Line point a: x must be a number.")


def test_clean_huge_python_int():
    rejects({"kind": "line", "a": [10 ** 400, 0, 0], "b": [1, 0, 0]}, "Line point a: x must be a finite number.")


def test_every_rejection_has_its_message():
    for name, shape, msg in BAD:
        try:
            rejects(shape, msg)
        except AssertionError as e:
            raise AssertionError(f"{name}: {e}") from None


def test_errors_are_value_errors_with_sentences():
    try:
        shapes.clean({"kind": "blob"})
    except ValueError as e:
        assert isinstance(e, ShapeError) and str(e)[0].isupper() and str(e).endswith(".")
    else:
        raise AssertionError("accepted")


def test_long_kind_is_cut_in_the_message():
    msg = rejects({"kind": "x" * 500})
    assert len(msg) < 120 and "x" * 40 in msg and "x" * 41 not in msg


# ---------------------------------------------------------------- length and points

def test_length_of_every_kind():
    assert abs(shapes.length(shapes.clean({"kind": "line", "a": [0, 0, 0], "b": [3, 4, 0]})) - 5) < 1e-12
    assert abs(shapes.length(shapes.clean({"kind": "path", "points": [[0, 0, 0], [1, 0, 0], [1, 0, 0], [1, 2, 0]]}))
               - 3) < 1e-12
    ring = shapes.clean({"kind": "arc", "centre": [0, 0, 0], "radius": 0.5, "start": 0, "sweep": -1})
    assert abs(shapes.length(ring) - math.pi) < 1e-12
    half = shapes.clean({"kind": "arc", "centre": [0, 0, 0], "radius": 2, "start": 0.3, "sweep": 0.5})
    assert abs(shapes.length(half) - 2 * math.pi) < 1e-12


def test_line_points_equal_steps_and_half_step_ends():
    c = shapes.clean({"kind": "line", "a": [1, 2, 0.5], "b": [4, 6, 0.5]})     # length 5
    n = 10
    p = shapes.points(c, n)
    assert p.shape == (n, 3) and p.dtype == float
    steps = np.linalg.norm(np.diff(p, axis=0), axis=1)
    assert np.allclose(steps, 0.5), steps
    assert abs(np.linalg.norm(p[0] - c["a"]) - 0.25) < 1e-12
    assert abs(np.linalg.norm(p[-1] - c["b"]) - 0.25) < 1e-12


def test_one_led_sits_in_the_middle():
    assert close(shapes.points(shapes.clean({"kind": "line", "a": [0, 0, 0], "b": [2, 4, 6]}), 1), [[1, 2, 3]])
    assert close(shapes.points(shapes.clean({"kind": "path", "points": [[0, 0, 0], [1, 0, 0], [1, 1, 0]]}), 1),
                 [[1, 0, 0]])
    assert close(shapes.points(shapes.clean({"kind": "arc", "centre": [0, 0, 0], "radius": 1, "start": 0,
                                             "sweep": 0.5}), 1), [[0, 1, 0]])


def test_path_points_follow_arc_length():
    c = shapes.clean({"kind": "path", "points": [[0, 0, 0], [1, 0, 0], [1, 1, 0]]})
    assert close(shapes.points(c, 4), [[0.25, 0, 0], [0.75, 0, 0], [1, 0.25, 0], [1, 0.75, 0]])


def test_path_collinear_segments_space_evenly():
    c = shapes.clean({"kind": "path", "points": [[0, 0, 0], [0.3, 0, 0], [1.1, 0, 0], [2, 0, 0]]})
    p = shapes.points(c, 20)
    assert np.allclose(np.diff(p[:, 0]), 0.1) and abs(p[0, 0] - 0.05) < 1e-12 and abs(p[-1, 0] - 1.95) < 1e-12


def test_path_with_duplicate_points():
    dup = shapes.clean({"kind": "path", "points": [[0, 0, 0], [0, 0, 0], [1, 0, 0], [1, 0, 0], [1, 0, 0], [1, 1, 0],
                                                   [1, 1, 0]]})
    plain = shapes.clean({"kind": "path", "points": [[0, 0, 0], [1, 0, 0], [1, 1, 0]]})
    for n in (1, 2, 3, 4, 7, 50):
        assert close(shapes.points(dup, n), shapes.points(plain, n)), n
    assert abs(shapes.length(dup) - 2) < 1e-12


def test_path_corner_exactly_on_an_led():
    c = shapes.clean({"kind": "path", "points": [[0, 0, 0], [0.5, 0, 0], [0.5, 0, 0], [0.5, 1.5, 0]]})
    p = shapes.points(c, 2)                       # s = 0.5 and 1.5: the first lands exactly on the corner
    assert close(p, [[0.5, 0, 0], [0.5, 1, 0]])


def test_arc_points_on_the_circle_at_the_centre_height():
    c = shapes.clean({"kind": "arc", "centre": [2, -1, 0.4], "radius": 0.75, "start": 0.1, "sweep": 0.7})
    p = shapes.points(c, 33)
    r = np.hypot(p[:, 0] - 2, p[:, 1] + 1)
    assert np.allclose(r, 0.75) and np.allclose(p[:, 2], 0.4)
    chords = np.linalg.norm(np.diff(p, axis=0), axis=1)
    assert np.allclose(chords, chords[0])


def test_arc_direction_and_start():
    ccw = shapes.points(shapes.clean({"kind": "arc", "centre": [0, 0, 0], "radius": 1, "start": 0, "sweep": 0.25}), 2)
    assert ccw[0, 1] > 0 and ccw[1, 1] > ccw[0, 1], "positive sweep turns from +x toward +y"
    cw = shapes.points(shapes.clean({"kind": "arc", "centre": [0, 0, 0], "radius": 1, "start": 0, "sweep": -0.25}), 2)
    assert cw[0, 1] < 0 and cw[1, 1] < cw[0, 1]
    up = shapes.points(shapes.clean({"kind": "arc", "centre": [0, 0, 0], "radius": 1, "start": 0.25, "sweep": 0.001}), 1)
    assert abs(up[0, 0]) < 0.01 and abs(up[0, 1] - 1) < 1e-4, "start 0.25 is +y"


def test_full_ring_closes_evenly():
    for sweep in (1, -1):
        c = shapes.clean({"kind": "arc", "centre": [1, 1, 0], "radius": 0.5, "start": 0.125, "sweep": sweep})
        n = 24
        p = shapes.points(c, n)
        loop = np.vstack([p, p[:1]])
        chords = np.linalg.norm(np.diff(loop, axis=0), axis=1)
        assert np.allclose(chords, chords[0], atol=1e-12), "the gap from the last LED to the first is one step"
        assert abs(chords[0] - 2 * 0.5 * math.sin(math.pi / n)) < 1e-12
        assert np.max(np.abs(p.mean(axis=0) - [1, 1, 0])) < 1e-12


def test_large_start_equals_its_fraction():
    a = shapes.clean({"kind": "arc", "centre": [0, 0, 0], "radius": 1, "start": 12345.375, "sweep": 0.5})
    b = dict(a, start=0.375)
    assert close(shapes.points(a, 9), shapes.points(b, 9), 1e-12)
    neg = dict(a, start=-0.625)
    assert close(shapes.points(neg, 9), shapes.points(b, 9), 1e-12)


def test_reverse_flips_every_kind():
    for _, shape, n in CASES:
        c = shapes.clean(dict(shape, reverse=False))
        r = dict(c, reverse=True)
        assert np.array_equal(shapes.points(r, n), shapes.points(c, n)[::-1]), shape
    line = shapes.clean({"kind": "line", "a": [0, 0, 0], "b": [1, 0, 0], "reverse": True})
    p = shapes.points(line, 4)
    assert close(p[0], [0.875, 0, 0]) and close(p[-1], [0.125, 0, 0]), "LED 0 sits at the b end"


def test_points_rejects_bad_counts():
    c = shapes.clean({"kind": "line", "a": [0, 0, 0], "b": [1, 0, 0]})
    for n in (0, -1, 2001, 1.0, 2.5, True, "3", None):
        try:
            shapes.points(c, n)
        except ShapeError as e:
            assert str(e) == "LED count must be a whole number from 1 to 2000."
        else:
            raise AssertionError(f"accepted n={n!r}")
    assert shapes.points(c, np.int64(3)).shape == (3, 3)
    assert shapes.points(c, 2000).shape == (2000, 3)


def _random_shape(rng):
    def num():
        r = rng.random()
        if r < 0.05:
            return rng.choice([0, 1000, -1000, 999.99995, 0.00004, -0.00005, 1e-12])
        if r < 0.1:
            return rng.uniform(-1e4, 1e4)
        if r < 0.5:
            return rng.uniform(-3, 3)
        return round(rng.uniform(-20, 20), rng.choice([0, 1, 2, 3, 5]))

    def pt(base=None):
        if base is not None and rng.random() < 0.4:      # near or equal to the last point
            return [b + rng.choice([0, 0, 0.001, -0.002, 0.004]) for b in base]
        return [num(), num(), num()]

    kind = rng.choice(["line", "path", "arc"])
    if kind == "line":
        a = pt()
        s = {"kind": "line", "a": a, "b": pt(a)}
    elif kind == "path":
        pts = [pt()]
        for _ in range(rng.choice([1, 2, 3, 10, 60, 255, 256])):
            pts.append(pt(pts[-1]))
        s = {"kind": "path", "points": pts}
    else:
        s = {"kind": "arc", "centre": pt(), "radius": rng.choice([0.01, 0.0099, 500, rng.uniform(0, 600), 1]),
             "start": rng.choice([0, 0.25, rng.uniform(-1e6, 1e6), 1e300, -1e15 + 0.5]),
             "sweep": rng.choice([1, -1, 0.001, -0.00099, rng.uniform(-1.2, 1.2)])}
    if rng.random() < 0.3:
        s["reverse"] = rng.random() < 0.5
    return s


def test_points_never_raise_for_cleaned_shapes_fuzz():
    rng = random.Random(20261203)
    accepted = rejected = 0
    for _ in range(1500):
        s = _random_shape(rng)
        try:
            c = shapes.clean(s)
        except ShapeError:
            rejected += 1
            continue
        accepted += 1
        assert shapes.clean(c) == c, "clean is idempotent"
        L = shapes.length(c)
        assert math.isfinite(L) and L > 0
        if c["kind"] != "arc":                      # arcs are bounded by radius and sweep instead
            assert L >= shapes.MIN_LENGTH - 1e-9
        for n in (1, rng.randint(2, 40), rng.choice([2000, 481, 7])):
            p = shapes.points(c, n)
            assert p.shape == (n, 3) and np.all(np.isfinite(p)), (c, n)
    assert accepted > 300 and rejected > 100, (accepted, rejected)


# ---------------------------------------------------------------- parity fixture

def test_fixture_is_current_and_python_reproduces_it():
    fx = load_fixture()
    tol = fx["tolerance"]
    assert [c["name"] for c in fx["cases"]] == [c[0] for c in CASES], "fixture out of date: run --write-fixture"
    for case, (name, shape, n) in zip(fx["cases"], CASES):
        assert case["shape"] == shape and case["n"] == n, f"{name}: fixture out of date: run --write-fixture"
        c = shapes.clean(case["shape"])
        assert c == case["clean"], f"{name}: clean differs"
        assert abs(shapes.length(c) - case["length"]) <= tol, name
        got = shapes.points(c, case["n"])
        want = np.asarray(case["points"], dtype=float)
        assert got.shape == want.shape and np.max(np.abs(got - want)) <= tol, f"{name}: points differ"


def test_fixture_bad_shapes_rejected_with_the_same_messages():
    fx = load_fixture()
    assert [b["name"] for b in fx["bad"]] == [b[0] for b in BAD], "fixture out of date: run --write-fixture"
    for b in fx["bad"]:
        try:
            rejects(b["shape"], b["error"])
        except AssertionError as e:
            raise AssertionError(f"{b['name']}: {e}") from None


def test_fixture_covers_what_it_should():
    fx = load_fixture()
    kinds = {c["clean"]["kind"] for c in fx["cases"]}
    assert kinds == {"line", "path", "arc"}
    assert any(c["clean"].get("reverse") for c in fx["cases"])
    assert any(c["n"] == 1 for c in fx["cases"]) and any(c["n"] % 2 for c in fx["cases"] if c["n"] > 1)
    assert any(isinstance(b["shape"], dict) and any(isinstance(v, list) and any(isinstance(x, float) and x != x
               for x in v) for v in b["shape"].values()) for b in fx["bad"]), "NaN survives the fixture round trip"


# ---------------------------------------------------------------- adjustments of scanned tubes

def test_clean_adjust():
    assert shapes.clean_adjust(None) is None and shapes.clean_adjust({}) is None
    assert shapes.clean_adjust({"move": [0, 0, 0], "turn": 0}) is None
    assert shapes.clean_adjust({"move": [0.123456, 0, 0]}) == {"move": [0.1235, 0.0, 0.0], "turn": 0.0}
    assert shapes.clean_adjust({"turn": -45, "x": 1}) == {"move": [0.0, 0.0, 0.0], "turn": -45.0}
    assert shapes.clean_adjust({"move": [0.6, 0.8, 0]})["move"] == [0.6, 0.8, 0.0]       # exactly 1 m
    for _, adj, msg in BAD_ADJUST:
        try:
            shapes.clean_adjust(adj)
        except ShapeError as e:
            assert str(e) == msg, (adj, str(e))
        else:
            raise AssertionError(f"accepted {adj!r}")


def test_adjusted_turns_around_the_centre_then_moves():
    xyz = np.array([[0.0, 0, 0.1], [2.0, 0, 0.3]])
    assert shapes.adjusted(xyz, None) is not None and np.array_equal(shapes.adjusted(xyz, None), xyz)
    out = shapes.adjusted(xyz, {"move": [0.5, 0, 0.2], "turn": 90})
    assert close(out, [[1.5, -1, 0.3], [1.5, 1, 0.5]]), out          # +90°: +x turns to +y
    assert close(out.mean(axis=0)[:2], xyz.mean(axis=0)[:2] + [0.5, 0])
    one = shapes.adjusted([[1, 2, 3]], {"move": [0, 0, 0], "turn": 30})
    assert close(one, [[1, 2, 3]])


def test_fixture_adjustments():
    fx = load_fixture()
    tol = fx["tolerance"]
    assert [a["name"] for a in fx["adjust"]] == [a[0] for a in ADJUST], "fixture out of date: run --write-fixture"
    assert [b["name"] for b in fx["bad_adjust"]] == [b[0] for b in BAD_ADJUST], "fixture out of date: run --write-fixture"
    for a, (name, adj, xyz) in zip(fx["adjust"], ADJUST):
        assert a["adjust"] == adj and a["xyz"] == xyz, f"{name}: fixture out of date"
        c = shapes.clean_adjust(adj)
        assert c == a["clean"], name
        assert np.max(np.abs(shapes.adjusted(xyz, c) - np.asarray(a["points"]))) <= tol, name


if __name__ == "__main__":
    if "--write-fixture" in sys.argv:
        write_fixture()
        print(f"wrote {os.path.relpath(FIXTURE, ROOT)}")
    tests = [(k, v) for k, v in list(globals().items()) if k.startswith("test_") and callable(v)]
    failed = 0
    for name, fn in tests:
        t0 = time.perf_counter()
        try:
            fn()
            print(f"ok    {name}  ({(time.perf_counter() - t0) * 1000:.0f} ms)")
        except Exception:
            failed += 1
            print(f"FAIL  {name}")
            traceback.print_exc()
    print(f"\n{len(tests) - failed}/{len(tests)} passed")
    sys.exit(1 if failed else 0)
