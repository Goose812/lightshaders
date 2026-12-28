"""What stands in a room besides its lights: walls, a stage, a booth, loudspeakers, truss, somebody behind the decks. Only for the 3D view
(web/stage3d.js draws it): nothing here changes what is sent, or what is off limits. In the layout file (docs/projects.md, "Scenery"):

"scenery": [{"kind": "walls"},
            {"kind": "box", "at": [x, y], "size": [w, d, h], "up"?: m above the floor, "turn"?: degrees, "look"?: LOOKS},
            {"kind": "truss", "a": [x, y, z], "b": [x, y, z]},              z: metres below the ceiling, as everywhere in a layout
            {"kind": "person", "at": [x, y], "up"?, "turn"?}]               turn 0: a box's front and a face look towards +y

It is a drawing, so what isn't valid is left out and never stands in the way of the lights."""

import math

MOST = 200                                       # things in one room
PEOPLE = 8                                       # of them, at most
TRUSS = 400                      # metres of truss in a room: a browser draws every bar in it
FAR = 1000.0                                     # m
LOOKS = ("plain", "stage", "desk", "decks", "speaker", "wood", "metal")


def _numbers(v, n, lo, hi):
    if not isinstance(v, (list, tuple)) or len(v) != n:
        return None
    return None if any(_number(x, lo, hi) is None for x in v) else [round(float(x), 3) + 0.0 for x in v]


def _number(v, lo, hi):
    ok = isinstance(v, (int, float)) and not isinstance(v, bool) and lo <= v <= hi and math.isfinite(v)
    return round(float(v), 3) + 0.0 if ok else None


def _clean_one(raw):
    kind = raw.get("kind") if isinstance(raw, dict) else None
    if kind == "walls":
        return {"kind": kind}
    if kind == "truss":
        a, b = _numbers(raw.get("a"), 3, -FAR, FAR), _numbers(raw.get("b"), 3, -FAR, FAR)
        return {"kind": kind, "a": a, "b": b} if a and b and 0.1 <= math.dist(a, b) <= 100 else None
    if kind not in ("box", "person"):
        return None
    at, up, turn = _numbers(raw.get("at"), 2, -FAR, FAR), _number(raw.get("up", 0), 0, 100), _number(raw.get("turn", 0), -360, 360)
    if at is None or up is None or turn is None:
        return None
    out = {"kind": kind, "at": at, **({"up": up} if up else {}), **({"turn": turn} if turn else {})}
    if kind == "person":
        return out
    size, look = _numbers(raw.get("size"), 3, 0.01, 100), raw.get("look", "plain")
    if size is None or look not in LOOKS:
        return None
    return {**out, "size": size, **({"look": look} if look != "plain" else {})}


def clean(raw):
    """The scenery of a layout as it is drawn: a list, empty without any."""
    out, people, walls, truss = [], 0, False, 0.0
    for x in raw[:MOST] if isinstance(raw, list) else []:
        x = _clean_one(x)
        if x is None or (x["kind"] == "walls" and walls) or (x["kind"] == "person" and people >= PEOPLE):
            continue
        if x["kind"] == "truss":
            long = math.dist(x["a"], x["b"])
            if truss + long > TRUSS:
                continue
            truss += long
        walls, people = walls or x["kind"] == "walls", people + (x["kind"] == "person")
        out.append(x)
    return out
