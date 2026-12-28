"""Off limits: areas of the room that no moving head may light (docs/programmer.md, "Off limits").

A head whose beam may touch an area is dark, whatever asks it to point there: the check is on the pan and tilt that are sent,
in the outputs thread, after everything else (outputs.PixelPlan.fill). It is for glare and comfort, not a safety function: it
believes the mounting and the profile, and that the fixture does as it is told.

Three things make it more than a test of one direction:

- **A head is slower than its values.** For each axis there is an interval it may be in right now. A new value widens it at
  once; it narrows no faster than a slow head turns (SPEED), after a moment for the head to react (REACT). So a head that has
  been told to go from one side to the other is dark until it can have passed. At the start it may be anywhere.
- **It goes dark at once, and comes back calmly.** Only when the beam has been clear of the area for CLEAR seconds, with MORE
  degrees to spare (or SURE seconds without), and then it fades up. So a head at an area's edge doesn't flash.
- **The beam is a cone.** It touches an area if the smallest angle between its middle and the area is at most half its width.
  That angle has an exact answer for each edge, and is 0 when the middle goes through a face.

Per head there is a map of its whole range in steps of CELL degrees: which angles touch an area. "Does anything in this interval
touch" is then four look-ups. Where the map says yes, the exact answer is worked out if there is time, so that a beam beside an area
isn't dark because its cell is.

The maps take seconds for hundreds of heads, minutes with many corners. A guard holds from its first moment all the same: a head
without a map is measured against a ball round each area, and exactly if there is time. So it may be dark too often, never too seldom.

Layout space: x along the room, y across it, z down from the ceiling, metres. An area's heights are above the floor."""

import math
import threading
import time

import numpy as np

import fixture_pose
import fixture_view
from projects import ProjectError, _num

MAX_AREAS, MAX_CORNERS = 16, 24
ROOM_HEIGHT = 2.9                                # m, for a room that doesn't say (as in web/view3d.js)
CELL = 4.0                                       # degrees: the map's steps
SPEED = (120.0, 80.0)                            # degrees a second: a slow head's pan and tilt
ZOOM_SPEED = 15.0                                # degrees a second of beam width
OWN = 0.7                                        # of the top speed that a profile gives: it needs time to start and stop
SLOWED = 0.2                                     # of SPEED, for a head whose own pan/tilt speed channel is in use
REACT = 0.25                                     # s before a head begins to follow
SAFE = 2.0                                       # degrees beside the beam
SOFT = 1.25                                      # a wash gives light outside its beam angle
CLOSE = 0.05                                     # m: a lens this near an area (and 5 cm that it moves as it turns) is always in it
CLEAR, MORE, SURE = 1.0, 1.5, 3.0                # it is lit again after s clear by that many degrees more, or after s just clear
FADE = (0.5, 2.0)                                # s: how long it takes to come back, and with Calm on
PRISM, FROST = 15.0, 10.0                        # degrees that a prism and a frost filter make the beam wider
ZOOM = 45.0                                      # degrees: the beam of a head with a zoom whose profile doesn't say how wide it goes
WIDTHS = (2, 3, 4.5, 6.5, 9, 13, 18, 25, 35, 50, 70, 95)       # half the beam with its margins, degrees: one map each
LATELY = 5                                       # parts of REACT that the values of the last REACT s are kept in
FINE, PARTS = 2.0, 5                             # degrees: where a head may be is looked at in pieces of this size, at most so many each way
PAUSE = 1.5                                      # s without a frame after which a head may be anywhere: others may have sent to it, or its node let go
WORK = 30000                                     # heads x edges worked out exactly in one frame at most; the map answers for the rest
DEG = math.pi / 180


# ------------------------------------------------------------------ what a project saves (layout.json, "limits") ----
def _cross(o, a, b):
    return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])


def _crosses(p):
    """Do two sides of the outline cross, or lie on each other?"""
    n = len(p)
    on = lambda a, b, q: min(a[0], b[0]) <= q[0] <= max(a[0], b[0]) and min(a[1], b[1]) <= q[1] <= max(a[1], b[1])
    for i in range(n):
        a, b = p[i], p[(i + 1) % n]
        for j in range(i + 1, n):
            if j == i or (j + 1) % n == i or (i + 1) % n == j:
                continue
            c, d = p[j], p[(j + 1) % n]
            s1, s2, s3, s4 = _cross(a, b, c), _cross(a, b, d), _cross(c, d, a), _cross(c, d, b)
            if (s1 > 0) != (s2 > 0) and (s3 > 0) != (s4 > 0) and s1 and s2 and s3 and s4:
                return True
            if not s1 and on(a, b, c) or not s2 and on(a, b, d) or not s3 and on(c, d, a) or not s4 and on(c, d, b):
                return True
    return False


def clean_areas(raw, lenient=False):
    """[{"id", "name", "points": [[x, y], ...], "from", "to", "unplaced"?}], checked. lenient (a file changed by hand): one that
    isn't valid is left out. from, to: metres above the floor. unplaced: heads whose place isn't known are kept dark, too."""
    from programmer import _doc_id, _name
    if raw is None:
        return []
    if not isinstance(raw, list):
        if lenient:
            return []
        raise ProjectError("The areas must be a list.")
    out, seen = [], set()
    if len(raw) > MAX_AREAS and not lenient:
        raise ProjectError(f"At most {MAX_AREAS} areas can be off limits.")
    for i, a in enumerate(raw[:MAX_AREAS], 1):
        what = f"Area {i}"
        try:
            if not isinstance(a, dict):
                raise ProjectError(f"{what} must be an object.")
            x = {"id": _doc_id(a.get("id"), f"{what}: id"), "name": _name(a.get("name"), what)}
            if x["id"] in seen:
                raise ProjectError("Two areas have the same id.")
            ps = a.get("points")
            if not isinstance(ps, list) or not 3 <= len(ps) <= MAX_CORNERS or not all(isinstance(p, (list, tuple)) and len(p) == 2 for p in ps):
                raise ProjectError(f"{what} needs 3 to {MAX_CORNERS} corners, [x, y] in metres.")
            x["points"] = [[round(float(_num(v, f"{what}: a corner", -1000, 1000)), 3) for v in p] for p in ps]
            if any(x["points"][k] == x["points"][k - 1] for k in range(len(ps))) or _crosses(x["points"]):
                raise ProjectError(f"{what}: its sides cross each other.")
            size = sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(x["points"], x["points"][1:] + x["points"][:1])) / 2
            if abs(size) < 0.01:
                raise ProjectError(f"{what} is too small.")
            x["from"], x["to"] = (round(float(_num(a.get(k, d), f"{what}: {k}", 0, 100)), 3) for k, d in (("from", 0.0), ("to", 2.2)))
            if x["to"] - x["from"] < 0.05:
                raise ProjectError(f"{what} must reach higher than it begins.")
            if a.get("unplaced") is not None and not isinstance(a["unplaced"], bool):
                raise ProjectError(f"{what}: unplaced must be true or false.")
            if a.get("unplaced"):
                x["unplaced"] = True
        except ProjectError:
            if lenient:
                continue
            raise
        seen.add(x["id"])
        out.append(x)
    return out


def unread(raw):
    """How many of the areas in a file can't be read (changed by hand). While there are any, no moving head gives light: nobody
    knows where they were."""
    return 0 if raw is None else len(raw) - len(clean_areas(raw, lenient=True)) if isinstance(raw, list) else 1


# ------------------------------------------------------------------ the shapes ----
class Areas:
    """All areas as edges and faces, for many beams at once."""

    def __init__(self, areas, height, low=None):
        """height: the room's. low: how far below the ceiling the pages draw the floor, if a fixture hangs below the room's: an
        area then reaches from there up to its height over the room's floor. Nobody has to know which of the two is right."""
        self.areas, low_floor = areas, max(height, low or 0.0)
        a, b, self.solid = [], [], []
        for x in areas:
            p = np.array(x["points"], float)
            top, low = height - x["to"], low_floor - x["from"]            # (z goes down)
            q = np.roll(p, -1, axis=0)
            at = lambda xy, z: np.column_stack([xy, np.full(len(xy), z)])
            a += [at(p, top), at(p, low), at(p, top)]
            b += [at(q, top), at(q, low), at(p, low)]
            self.solid.append((p, q, top, low))
        self.a = np.concatenate(a) if a else np.zeros((0, 3))
        self.v = (np.concatenate(b) if b else np.zeros((0, 3))) - self.a
        self.edges = len(self.a)
        self.aa, self.av, self.vv = (self.a ** 2).sum(1), (self.a * self.v).sum(1), (self.v ** 2).sum(1)
        balls = []                                            # (a ball round each area: its middle, its radius)
        for p, q, top, low in self.solid:
            c = np.array([*(p.min(0) + p.max(0)) / 2, (top + low) / 2])
            balls.append((c, math.hypot(np.linalg.norm(p - c[:2], axis=1).max(), (low - top) / 2)))
        self.balls = balls
        self.each = [Areas([x], height, low_floor) for x in areas] if len(areas) > 1 else [self]

    @staticmethod
    def _in(p, q, x, y):
        """Which points lie inside an outline (its corners p, the next ones q)."""
        x, y = x[:, None], y[:, None]
        up = (p[:, 1] > y) != (q[:, 1] > y)
        with np.errstate(divide="ignore", invalid="ignore"):
            at = p[:, 0] + (y - p[:, 1]) / (q[:, 1] - p[:, 1]) * (q[:, 0] - p[:, 0])
        return (np.where(up, x < at, False).sum(1) & 1).astype(bool)

    def hit(self, lens, d):
        """Does the middle of the beam go through an area, or start in one?"""
        out = np.zeros(len(lens), bool)
        for p, q, top, low in self.solid:
            x, y, z = lens.T
            out |= (z >= top) & (z <= low) & self._in(p, q, x, y)
            with np.errstate(divide="ignore", invalid="ignore"):
                for h in (top, low):
                    k = (h - z) / d[:, 2]
                    ok = np.isfinite(k) & (k >= 0)
                    if ok.any():
                        got = np.zeros(len(lens), bool)
                        got[ok] = self._in(p, q, (x + k * d[:, 0])[ok], (y + k * d[:, 1])[ok])
                        out |= got
                s = q - p                                     # (the sides: lens + k d = p + u s, in the plan)
                det = d[:, :1] * s[:, 1] - d[:, 1:2] * s[:, 0]
                wx, wy = p[:, 0] - x[:, None], p[:, 1] - y[:, None]
                k, u = (wx * s[:, 1] - wy * s[:, 0]) / det, (wx * d[:, 1:2] - wy * d[:, :1]) / det
                at = z[:, None] + k * d[:, 2:]
                out |= ((k >= 0) & (u >= 0) & (u <= 1) & (at >= top) & (at <= low)).any(1)
        return out

    def angle(self, lens, d):
        """The smallest angle between each beam's middle and anything in the areas, radians (0: it goes through one)."""
        if not self.edges:
            return np.full(len(lens), math.pi)
        # (a point of an edge, seen from the lens: A + s v; everything about it is made of these products, beams x edges)
        a1, at = d @ self.v.T, lens @ self.v.T
        a0 = d @ self.a.T - (d * lens).sum(1)[:, None]
        b0 = self.aa - 2 * (lens @ self.a.T) + (lens ** 2).sum(1)[:, None]
        b1, b2 = self.av - at, self.vv
        with np.errstate(divide="ignore", invalid="ignore"):
            s = (a1 * b0 - a0 * b1) / (a0 * b2 - a1 * b1)     # (where the cosine along the edge has its top)
        s = np.clip(np.nan_to_num(s, nan=0.0, posinf=1.0, neginf=0.0), 0.0, 1.0)
        best = np.full(len(lens), -1.0)
        for k in (0.0, 1.0, s):
            far = np.sqrt(np.maximum(b0 + 2 * k * b1 + k * k * b2, 1e-18))
            best = np.maximum(best, ((a0 + k * a1) / far).max(1))
        out = np.arccos(np.clip(best, -1.0, 1.0))
        out[self.hit(lens, d)] = 0.0
        return out

    def at_least(self, lens, d):
        """An angle that angle() is never below, much quicker."""
        out = np.full(len(lens), math.pi)
        for c, r in self.balls:
            v = c - lens
            far = np.linalg.norm(v, axis=1)
            with np.errstate(divide="ignore", invalid="ignore"):
                a = np.arccos(np.clip((v * d).sum(1) / far, -1.0, 1.0)) - np.arcsin(np.clip(r / far, 0.0, 1.0))
            out = np.minimum(out, np.where(far > r, np.maximum(a, 0.0), 0.0))
        return out

    def near(self, lens):
        """How far each lens is from the nearest area, metres (0 inside)."""
        out = np.full(len(lens), np.inf)
        for p, q, top, low in self.solid:
            x, y, z = lens.T
            dz = np.maximum(np.maximum(top - z, z - low), 0.0)
            s = q - p
            w = np.stack([x[:, None] - p[:, 0], y[:, None] - p[:, 1]], -1)
            k = np.clip((w * s).sum(-1) / np.maximum((s ** 2).sum(-1), 1e-12), 0.0, 1.0)
            flat = np.sqrt(((w - k[..., None] * s) ** 2).sum(-1)).min(1)
            flat[self._in(p, q, x, y)] = 0.0
            out = np.minimum(out, np.hypot(flat, dz))
        return out


# ------------------------------------------------------------------ the heads ----
class Heads:
    """Moving heads as arrays, for fixture_pose's maths on all of them at once."""

    def __init__(self, heads):
        """heads: [{"fx": fixture_view.describe's, "mount", "at", "pan", "tilt": the ranges, "zoom": [a, b] or None, "beam"}]."""
        hs = [fixture_pose._Head(h["fx"], h["mount"], h["at"], None, None) for h in heads]
        arr = lambda f, *shape: np.array([f(h) for h in hs], float).reshape(len(hs), *shape)
        self.base, self.T = arr(lambda h: h.base, 3, 4), arr(lambda h: h.T, 3, 4)
        self.l, self.d = arr(lambda h: h.l, 3), arr(lambda h: h.d, 3)

    def ray(self, rows, pan, tilt):
        """-> (lens (n, 3), direction (n, 3)) of those heads at those angles, degrees."""
        def turned_x(p, c, s):
            return np.stack([p[:, 0], p[:, 1] * c - p[:, 2] * s, p[:, 1] * s + p[:, 2] * c], 1)

        def turned_z(p, c, s):
            return np.stack([p[:, 0] * c - p[:, 1] * s, p[:, 0] * s + p[:, 1] * c, p[:, 2]], 1)
        ct, st, cp, sp = np.cos(tilt * DEG), np.sin(tilt * DEG), np.cos(pan * DEG), np.sin(pan * DEG)
        T, B = self.T[rows], self.base[rows]
        lens, d = turned_x(self.l[rows], ct, st), turned_x(self.d[rows], ct, st)
        lens, d = np.einsum("nij,nj->ni", T[:, :, :3], lens) + T[:, :, 3], np.einsum("nij,nj->ni", T[:, :, :3], d)
        lens, d = turned_z(lens, cp, sp), turned_z(d, cp, sp)
        lens, d = np.einsum("nij,nj->ni", B[:, :, :3], lens) + B[:, :, 3], np.einsum("nij,nj->ni", B[:, :, :3], d)
        return lens, d / np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-12)


    def axes(self, pan, tilt):
        """All of them at once -> lens, direction, and the axes that pan and tilt turn about, each (n, 3), in the room."""
        n, B, T = len(self.base), self.base[:, :, :3], self.T[:, :, :3]
        ct, st, cp, sp = np.cos(tilt * DEG), np.sin(tilt * DEG), np.cos(pan * DEG), np.sin(pan * DEG)
        X, Z = np.zeros((n, 3, 3)), np.zeros((n, 3, 3))
        X[:, 0, 0], X[:, 1, 1], X[:, 1, 2], X[:, 2, 1], X[:, 2, 2] = 1.0, ct, -st, st, ct
        Z[:, 0, 0], Z[:, 0, 1], Z[:, 1, 0], Z[:, 1, 1], Z[:, 2, 2] = cp, -sp, sp, cp, 1.0
        M = B @ Z
        K = M @ T
        R = K @ X
        mul = lambda m, v: (m @ v[:, :, None])[:, :, 0]
        lens = mul(R, self.l) + mul(M, self.T[:, :, 3]) + self.base[:, :, 3]
        return lens, mul(R, self.d), B[:, :, 2], K[:, :, 0]


def head_of(room, mac):
    """What Guard needs to know of a fixture of programmer.Room, or None: it isn't a moving head, or can't be read."""
    h = room.head(mac)
    if h is None or "pan" not in h["table"] and "tilt" not in h["table"]:
        return None
    ph, fx, wide = h["physical"], h["fx"], "zoom" in h["table"] and "zoom" not in h["physical"]
    beam = ph.get("beam") or fixture_view.BEAM_HEAD
    return {"mac": mac, "name": h["name"], "fx": fx, "mount": h["mount"], "at": h["at"], "pan": h["pan"], "tilt": h["tilt"],
            "speed": ph.get("speed"), "zoom": tuple(ph["zoom"]) if "zoom" in ph and "zoom" in h["table"] else None,
            "beam": max(beam, ZOOM) if wide else beam, "wide": wide, "dims": h.get("dims", True),
            "spread": PRISM * ("prism" in h["table"]) + FROST * ("frost" in h["table"]), "lens": (fx or {}).get("lens", fixture_view.LENS), "soft": bool((fx or {}).get("soft"))}


def floor_of(height):
    return min(100.0, max(1.0, height))


def floor(room, height):
    """How far below the ceiling the floor is, as the pages draw it (web/fixture3d.js, floor): never above a fixture."""
    z = floor_of(height)
    for h in (room.head(m) for m in room.heads):
        if h is not None and h["at"] is not None and h["fx"] is not None:
            z = max(z, h["at"][2] + 0.02)
    return z


class Guard:
    """Which heads must be dark now. Made for a project's areas and heads (some seconds for hundreds: a thread of its own),
    then asked by the outputs thread, once a frame for each batch of fixtures (dark)."""

    def __init__(self, areas, height, heads, old=None, stop=lambda: False, low=None, maps=None, rough=False):
        """heads: [head_of's]. old: the guard this one replaces: where its heads may be is still true. stop: asked now and
        then: this one isn't wanted any more. low: Areas'. maps: {mac: its map} made before, that this one takes from and adds to.
        rough: it can be used before its maps are made, which finish() does."""
        self.areas, self.height, self.low, self.fault, self.calm = areas, height, low, None, False
        self.shape = Areas(areas, height, low)
        self.strict = any(a.get("unplaced") for a in areas)
        self.unknown = [h["mac"] for h in heads if h["fx"] is None or h["at"] is None]
        known = [h for h in heads if h["fx"] is not None and h["at"] is not None]
        self.key = {h["mac"]: self.sign(h) for h in heads}
        self.names = {h["mac"]: h["name"] for h in heads}
        self.bare = {h["mac"] for h in heads if not h.get("dims", True)}
        self.row = {h["mac"]: i for i, h in enumerate(known)}
        self.heads, self.n = Heads(known), len(known)
        self.has = np.array([[h["fx"].get("pan") is not None, h["fx"].get("tilt") is not None] for h in known], bool).reshape(-1, 2)
        ends = lambda h, k: sorted(h[("pan", "tilt")[k]]) if h["fx"].get(("pan", "tilt")[k]) is not None else [0.0, 0.0]
        self.lo = np.array([[ends(h, k)[0] for k in (0, 1)] for h in known], float).reshape(-1, 2)
        self.hi = np.array([[ends(h, k)[1] for k in (0, 1)] for h in known], float).reshape(-1, 2)
        self.pair = np.array([[h["pan"], h["tilt"]] for h in known], float).reshape(-1, 2, 2)
        self.zoom = np.array([h["zoom"] or (h["beam"], h["beam"]) for h in known], float).reshape(-1, 2)
        self.soft = np.array([SOFT if h["soft"] else 1.0 for h in known], float)
        self.spread = np.array([h.get("spread", 0.0) for h in known], float)
        self.dims = np.array([h.get("dims", True) for h in known], bool)       # (one without can't be made dark: the pages say so)
        self.speed = np.array([[OWN * v for v in h["speed"]] if h.get("speed") else SPEED for h in known], float).reshape(-1, 2)
        self.maps = maps if maps is not None else dict(old.maps) if old is not None else {}      # mac -> (what its map depends on, the map)
        self._sizes()
        self.known, self.next = known, None      # (next: maps that the outputs thread takes up, _light)
        self.mine = {}                           # {mac: its map}: the maps are shared with guards that are still at work, this isn't
        for h in known:
            got = self.maps.get(h["mac"])
            if got is not None and got[0] == (self.where, self.key[h["mac"]]):
                self.mine[h["mac"]] = got[1]
        self.turn = 0
        if rough:
            self._take(self._tables(self._nearly()))
        else:
            self.finish(stop)
            self._take(self.next)
        # where each head may be: anywhere, until it can have followed the values it gets
        self.at_lo, self.at_hi, self.wide = self.lo.copy(), self.hi.copy(), self.zoom.max(1) if self.n else np.zeros(0)
        self.seen = np.empty((2, LATELY + 1, self.n, 2))      # (lowest, minus the highest) value in each part of the last REACT s: any, before the first
        self.seen[0], self.seen[1] = self.lo, -self.hi
        self.window = self.seen.min(1)                        # ... of all of it, one frame ago
        self.turned, self.when = -np.inf, np.full(self.n, -np.inf)
        self.last, self.answer = np.full((self.n, 5), np.nan), np.zeros((self.n, 2), bool)       # (it touches; so does MORE)
        self.is_dark, self.gain = np.ones(self.n, bool), np.zeros(self.n)
        self.hit_at = np.full((self.n, 2), -np.inf)          # when it last did
        self.stale = frozenset()                 # heads that have been moved in the layout: dark until the next guard is there
        self.made, self.sent = {}, {}            # (sent: where each head's channels go)
        if old is not None:
            sent = old.sent                      # (first: a head whose address changes just now is then looked at again by _moved)
            for mac, i in self.row.items():
                j = old.row.get(mac)
                if j is not None and np.array_equal(old.lo[j], self.lo[i]) and np.array_equal(old.hi[j], self.hi[i]):
                    self.at_lo[i], self.at_hi[i], self.wide[i], self.when[i] = old.at_lo[j], old.at_hi[j], old.wide[j], old.when[j]
                    self.is_dark[i], self.gain[i], self.hit_at[i] = old.is_dark[j], old.gain[j], old.hit_at[j]
                    self.seen[:, :, i], self.window[:, i] = old.seen[:, :, j], old.window[:, j]
            self.turned, self.calm, self.sent = old.turned, old.calm, dict(sent)

    def check(self, mac, pan, tilt, width=None):
        """Would this head's beam, standing still at those angles, touch an area? None: that isn't known. (For the pages.)"""
        i = self.row.get(mac)
        if i is None:
            return None
        if self.always[i] or self.never[i]:
            return bool(self.always[i])
        r = np.array([i])
        lens, d = self.heads.ray(r, np.array([pan or 0.0]), np.array([tilt or 0.0]))
        return bool(self.shape.angle(lens, d)[0] / DEG <= self._half(i, width or self.zoom[i, 0]) + self.extra[i])

    @staticmethod
    def sign(h):
        """What the map of a head depends on (kept in h: repr of hundreds takes a while)."""
        if "sign" in h:
            return h["sign"]
        fx = h["fx"] and {k: v is not None if k in ("pan", "tilt") else v for k, v in h["fx"].items() if k != "beam"}       # (not where it points)
        h["sign"] = repr((fx, h["mount"], h["at"], h["pan"], h["tilt"], h["zoom"], h["beam"], h["lens"], h["soft"], h.get("spread")))
        return h["sign"]

    # -- the maps
    def _half(self, rows, width):
        """Half the beam with its margins, degrees, without what the lens' own size adds."""
        return width / 2 * self.soft[rows] + SAFE

    def _sizes(self):
        self.cells = np.maximum(1, np.ceil((self.hi - self.lo) / CELL - 1e-9)).astype(np.int64)
        self.size = np.where(self.hi > self.lo, (self.hi - self.lo) / self.cells, 1.0)
        self.where = repr(([(a["points"], a["from"], a["to"]) for a in self.areas], self.height, self.low))

    def _nearly(self):
        """For each head what _map_of gives, without a map and never less careful: how near its lens can come is taken from a ball
        round all the places it can be."""
        if not self.n:
            return {}
        k = np.repeat(np.arange(self.n), 49)
        at = np.tile(np.stack(np.meshgrid(np.linspace(0, 1, 7), np.linspace(0, 1, 7), indexing="ij"), -1).reshape(-1, 2), (self.n, 1))
        angle = np.where(self.has[k], self.lo[k] + at * (self.hi - self.lo)[k], 0.0)
        lens = self.heads.ray(k, angle[:, 0], angle[:, 1])[0].reshape(self.n, 49, 3)
        mid = lens.mean(1)
        arm = np.linalg.norm(lens - mid[:, None], axis=2).max(1) * 1.2 + 0.01         # (the places between those looked at)
        near = self.shape.near(mid) - arm - 0.05
        out = {}
        for i, h in enumerate(self.known):
            if near[i] < CLOSE:                               # (it may be: until its map says better)
                out[i] = (False, True, 0.0, 0.0, {})
            else:
                out[i] = (False, False, math.atan2(h["lens"], near[i]) / DEG, float(arm[i] / near[i]), {})
        return out

    def _tables(self, nearly=None):
        """All that the frame needs of the maps there are, as arrays. nearly: _nearly's, for the heads that have none yet."""
        n = self.n
        never, always, rough = np.ones(n, bool), np.zeros(n, bool), np.zeros(n, bool)
        arm = np.zeros(n)                                     # how far the lens moves for each radian of a turn, against that distance
        extra = np.zeros(n)                                   # degrees the lens' own radius adds, seen from the nearest area
        start = np.full((n, len(WIDTHS)), -1, np.int64)       # where each width's table begins in sums
        tables, used = [], 0
        for i, h in enumerate(self.known):
            got = self.mine.get(h["mac"])
            rough[i] = got is None
            never[i], always[i], extra[i], arm[i], own = nearly[i] if got is None else got
            for c, t in own.items():
                start[i, c] = used
                tables.append(t)
                used += t.size
        return never, always, extra, arm, start, np.concatenate(tables) if tables else np.zeros(1, np.int32), rough

    def _take(self, tables):
        self.never, self.always, self.extra, self.arm, self.start, self.sums, self.rough = tables
        self.any_rough = bool(self.rough.any())

    def finish(self, stop=lambda: False, every=1.0):
        """Make the maps that are missing (any thread). The outputs thread takes them up each second, and when all are there."""
        nearly, at = None, time.monotonic()
        for i, h in enumerate(self.known):
            if stop():
                raise InterruptedError
            if h["mac"] in self.mine:
                continue
            self.mine[h["mac"]] = got = self._map_of(i, h["lens"])
            self.maps[h["mac"]] = ((self.where, self.key[h["mac"]]), got)
            time.sleep(0)                                     # (the lights' threads go first)
            if hasattr(self, "rough") and time.monotonic() - at > every:
                nearly = nearly or self._nearly()
                self.next, at = self._tables(nearly), time.monotonic()
        self.next = self._tables()

    def _map_of(self, i, lens_r):
        """(never touches, always does, the lens' part, its arm, {width's number: how many cells touch up to each corner of the map})."""
        if not self.shape.edges:
            return True, False, 0.0, 0.0, {}
        p, t = ((np.arange(self.cells[i, k]) + 0.5) * self.size[i, k] + self.lo[i, k] if self.has[i, k] else np.zeros(1) for k in (0, 1))
        pp, tt = (x.ravel() for x in np.meshgrid(p, t, indexing="ij"))
        lens, d = self.heads.ray(np.full(len(pp), i), pp, tt)
        near = float(self.shape.near(lens[:: max(1, len(lens) // 64)]).min()) - 0.05           # (the lens moves some cm as it turns)
        if near < CLOSE:
            return False, True, 0.0, 0.0, {}
        extra = math.atan2(lens_r, near) / DEG
        half = np.hypot(*(self.size[i] * self.has[i] / 2))                     # (from a cell's middle to its corner,
        arm = float(np.linalg.norm(lens - lens.mean(0), axis=1).max())         # and what the lens moves in that time)
        half += math.atan2(arm * half * DEG, near) / DEG
        widest, lowest = float(self._half(i, max(self.zoom[i]) + self.spread[i])) + MORE, float(self._half(i, min(self.zoom[i])))
        ang = np.full(len(lens), 180.0)                       # (each area only for the angles that its ball doesn't rule out)
        for one in self.shape.each:
            k = np.flatnonzero(one.at_least(lens, d) / DEG - half - extra <= widest)
            for a in range(0, len(k), 2048):
                j = k[a:a + 2048]
                ang[j] = np.minimum(ang[j], one.angle(lens[j], d[j]) / DEG - half - extra)
        if ang.min() > widest:
            return True, False, extra, arm / near, {}
        grid, out = ang.reshape(len(p), len(t)), {}
        for c, w in enumerate(WIDTHS):
            if w >= lowest and not (c and WIDTHS[c - 1] >= widest):
                s = np.zeros((len(p) + 1, len(t) + 1), np.int32)
                s[1:, 1:] = (grid <= w).cumsum(0).cumsum(1)
                out[c] = s.ravel()
        return False, False, extra, arm / near, out

    def _touches(self, rows, lo, hi, half):
        """Does the map have a cell in this interval that touches, for beams of that half width?"""
        c = np.searchsorted(np.array(WIDTHS, float), half - 1e-9)
        start = self.start[rows, np.minimum(c, len(WIDTHS) - 1)]
        k = np.stack([(lo - self.lo[rows]) / self.size[rows], (hi - self.lo[rows]) / self.size[rows]])
        cells = self.cells[rows]
        a = np.clip(np.floor(k[0] - 1e-6), 0, cells - 1).astype(np.int64)
        b = np.clip(np.floor(k[1] + 1e-6), 0, cells - 1).astype(np.int64) + 1
        w = cells[:, 1] + 1
        at = lambda i, j: self.sums[np.where(start < 0, 0, start + i * w + j)]
        some = at(b[:, 0], b[:, 1]) - at(a[:, 0], b[:, 1]) - at(b[:, 0], a[:, 1]) + at(a[:, 0], a[:, 1]) > 0
        return np.where((start < 0) | (c >= len(WIDTHS)), True, some)

    def _exact(self, rows, lo, hi, half):
        """Do beams of that half width touch, wherever in the interval the heads are (n, 2: so near; within MORE)? In one piece, and
        those that this doesn't settle in several: each piece's middle, and everything the beam can turn from there. At most
        _room() heads at once."""
        n = len(rows)
        mid, far = self._pieces(rows, lo, hi, half, np.ones((n, 2), np.int64))
        out = np.column_stack([far <= 0, far <= MORE])
        k = np.flatnonzero((mid > 0) & out[:, 0] | (mid > MORE) & out[:, 1])
        for most in range(PARTS, 1, -1):
            parts = np.clip(np.ceil((hi[k] - lo[k]) / FINE - 1e-9), 1, most).astype(np.int64)
            if parts.prod(1).sum() * self.shape.edges <= WORK - n * self.shape.edges:
                if len(k):
                    _mid, far = self._pieces(rows[k], lo[k], hi[k], half[k], parts)
                    out[k] = np.column_stack([far <= 0, far <= MORE])
                break
        return out

    def _balls(self, rows, lo, hi, half):
        """As _exact, for heads without a map: quick, and yes too often."""
        turn = np.hypot(*((hi - lo) / 2).T)
        turn = turn + np.arctan(self.arm[rows] * turn * DEG) / DEG
        far = self.shape.at_least(*self.heads.ray(rows, *((lo + hi) / 2).T)) / DEG - half - self.extra[rows] - turn
        return np.column_stack([far <= 0, far <= MORE])

    def _room(self):
        """How many heads there is time for in one frame."""
        return max(1, WORK // max(1, self.shape.edges))

    def _pieces(self, rows, lo, hi, half, parts):
        """How far each beam is from touching, degrees, looked at in parts[k] pieces: (from the pieces' middles, at least)."""
        many = parts.prod(1)
        of = np.repeat(np.arange(len(rows)), many)
        j = np.arange(len(of)) - np.repeat(np.cumsum(many) - many, many)
        piece = (hi - lo)[of] / parts[of]
        at = lo[of] + (np.stack([j // parts[of, 1], j % parts[of, 1]], 1) + 0.5) * piece
        turn = np.hypot(*(piece / 2).T)
        turn = turn + np.arctan(self.arm[rows[of]] * turn * DEG) / DEG
        a = self.shape.angle(*self.heads.ray(rows[of], at[:, 0], at[:, 1])) / DEG - half[of] - self.extra[rows[of]]
        mid, far = np.full(len(rows), np.inf), np.full(len(rows), np.inf)
        np.minimum.at(mid, of, a)
        np.minimum.at(far, of, a - turn)
        return mid, far

    # -- the outputs thread
    def _compile(self, plan):
        got = self.made.get(id(plan))
        if got is not None and got[0] is plan:
            return got[1]
        out, unknown = [], set(self.unknown)
        self._moved(plan)
        for b in plan.batches:
            fx = b["fx"]
            if "pan" not in fx.table and "tilt" not in fx.table:
                out.append(None)
                continue
            pairs = [(r, self.row[m]) for r, macs in enumerate(b["twins"]) for m in macs if m in self.row]
            lost = np.array([any(m not in self.row and (m not in unknown or self.strict) for m in macs) for macs in b["twins"]], bool)
            col = {a: (fx.pos[(a, False)], fx.pos[(a, True)] if fx.table[a]["fine"] else None, float(fx.table[a]["max"])) for a in ("pan", "tilt", "zoom", "pan_tilt_speed", "prism", "frost") if a in fx.table}
            out.append((np.array([p[0] for p in pairs], np.intp), np.array([p[1] for p in pairs], np.intp), col, lost, b["twins"]))
        self.made = {id(plan): (plan, out)}
        return out

    def _moved(self, plan):
        """A head on another address, in another order or behind another node, or back after it wasn't sent: whatever stands there got
        other values until now, so it may point anywhere."""
        to, devs = {}, {dev["d"].get("mac"): dev for dev in getattr(plan, "devices", ()) if dev["fx"] is not None and dev["idx"] is not None}
        for b in plan.batches:
            for mac in (m for macs in b["twins"] for m in macs if m in devs and m in self.row):
                dev = devs[mac]
                to[mac] = (tuple(dev["keys"]), int(dev["idx"][0, 0]) % 512, tuple(sorted(dev["fx"].pos.items())))
        for mac, i in self.row.items():
            if devs and mac in self.sent and self.sent[mac] != to.get(mac):
                self._anywhere(i)
        self.sent = {**{m: None for m in self.sent}, **to}

    def _anywhere(self, i):
        """That head may point anywhere: dark until it can have come where it is told from now on."""
        self.at_lo[i], self.at_hi[i], self.wide[i] = self.lo[i], self.hi[i], self.zoom[i].max()
        self.seen[0, :, i], self.seen[1, :, i], self.window[0, i], self.window[1, i] = self.lo[i], -self.hi[i], self.lo[i], -self.hi[i]
        self.is_dark[i], self.gain[i], self.when[i], self.last[i] = True, 0.0, -np.inf, np.nan

    def dark(self, plan, i, base, now):
        """Which fixtures of batch i give no light in this frame: (rows,) bool, or None for none (light)."""
        got = self.light(plan, i, base, now)
        return None if got is None or not (got <= 0).any() else got <= 0

    def light(self, plan, i, base, now):
        """How much of its light each fixture of batch i may give in this frame: (rows,) 0 to 1, or None: all of it. base: their
        channels with the values that are sent. A fault here must never stop the outputs, nor let light through: then its heads
        are dark."""
        try:
            got = self._compile(plan)[i]
            return None if got is None else self._light(got, base, now)
        except Exception as e:
            self.fault = repr(e)                 # (Keeper.tick logs it)
            fx = plan.batches[i]["fx"]
            return np.zeros(len(base)) if "pan" in fx.table or "tilt" in fx.table else None

    def _light(self, got, base, now):
        at, rows, col, lost, twins = got
        new, self.next = self.next, None
        if new is not None:                                   # (better maps: every answer again)
            self._take(new)
            self.last[:] = np.nan
        out = np.where(lost, 0.0, 1.0)
        if self.stale:
            out[np.array([any(m in self.stale for m in macs) for macs in twins], bool)] = 0.0
        if not len(rows):
            return out if (out < 1).any() else None
        share = {}
        for a, (hi, lo, top) in col.items():
            v = base[at, hi].astype(float)
            share[a] = (v * 256 + base[at, lo] if lo is not None else v) / top
        none = np.zeros(len(rows))
        v = np.stack([self.pair[rows, k, 0] + (self.pair[rows, k, 1] - self.pair[rows, k, 0]) * share[a] if a in share else none
                      for k, a in enumerate(("pan", "tilt"))], 1)
        v = np.where(self.has[rows], v, 0.0)
        width = self.zoom[rows, 0] + (self.zoom[rows, 1] - self.zoom[rows, 0]) * share.get("zoom", none)
        for a, more in (("prism", PRISM), ("frost", FROST)):
            if a in share:                                    # (its first few values are nearly always "open")
                width = width + more * (share[a] > 0.03)
        gone = now - self.when[rows]
        for i in rows[(gone > PAUSE) & np.isfinite(gone)]:
            self._anywhere(i)
        dt = np.clip(now - self.when[rows], 0.0, 60.0)
        dt = np.where(np.isfinite(self.when[rows]), dt, 0.0)
        self.when[rows] = now
        if now - self.turned >= REACT / LATELY:               # (the values of the last REACT s, and a part)
            self.seen = np.roll(self.seen, 1, axis=1)
            self.seen[:, 0] = np.inf
            self.turned = now
        self.seen[0, 0, rows], self.seen[1, 0, rows] = np.minimum(self.seen[0, 0, rows], v), np.minimum(self.seen[1, 0, rows], -v)
        near = self.seen[:, :, rows].min(1)
        both = np.minimum(near, self.window[:, rows])         # (what it could follow at any time since the frame before, however long that took)
        self.window[:, rows] = near
        wlo, whi = both[0], -both[1]
        go = self.speed[rows] * dt[:, None]
        if "pan_tilt_speed" in share:                         # (0 is as fast as it can on nearly all; what the rest means isn't known)
            go = np.where(share["pan_tilt_speed"][:, None] > 0, go * SLOWED, go)
        lo, hi = np.minimum(self.at_lo[rows] + go, wlo), np.maximum(self.at_hi[rows] - go, whi)
        self.at_lo[rows], self.at_hi[rows] = lo, hi
        self.wide[rows] = wide = np.maximum(self.wide[rows] - ZOOM_SPEED * dt, width)
        # (a head that stands still, with nothing changed since: the answer of before)
        now_is = np.column_stack([lo, hi, wide])
        todo = ~(now_is == self.last[rows]).all(1) & ~self.never[rows] & ~self.always[rows]
        self.last[rows] = np.nan                              # (if this goes wrong, the next frame doesn't take the answer of before)
        ans = self.answer[rows]
        ans[self.always[rows]], ans[self.never[rows]] = True, False
        if todo.any():
            k = np.flatnonzero(todo)
            r = rows[k]
            half = self._half(r, wide[k])
            yes = np.column_stack([self._touches(r, lo[k], hi[k], half), self._touches(r, lo[k], hi[k], half + MORE)])
            if self.any_rough:                                # (no map yet: is it clear of the balls round the areas?)
                f = np.flatnonzero(self.rough[r])
                yes[f] = self._balls(r[f], lo[k][f], hi[k][f], half[f])
            f = np.flatnonzero(yes[:, 1])                     # the map is coarse: where it says so, the beams themselves are looked at
            if len(f) > self._room():                         # more than there is time for: some now, dark meanwhile the others, which
                f = np.roll(f, -(self.turn % len(f)))         # are looked at in the next frames, also if they stand still
                self.turn += self._room()
                f, rest = f[:self._room()], f[self._room():]
                now_is[k[rest]] = np.nan
            if len(f):
                yes[f] &= self._exact(r[f], lo[k][f], hi[k][f], half[f])
            ans[k] = yes
        self.answer[rows], self.last[rows] = ans, now_is
        # at once dark; lit again when it has been clear for a while, and then faded up
        hit = self.hit_at[rows] = np.where(ans, now, self.hit_at[rows])
        dark = ans[:, 0] | self.is_dark[rows] & (now - hit[:, 1] < CLEAR) & (now - hit[:, 0] < SURE)
        gain = np.where(dark, 0.0, np.where(self.never[rows], 1.0, np.minimum(self.gain[rows] + dt / FADE[bool(self.calm)], 1.0)))
        self.is_dark[rows], self.gain[rows] = dark, gain
        np.minimum.at(out, at, gain)
        return out if (out < 1).any() else None

    def state(self):
        """{mac: why it is dark} of the heads that are, for the pages: "area" | "close" (so near an area that it always is) |
        "place" (where it is isn't known) | "lit": it should be, but it has nothing that can make it dark. (Waiting's: "unread".)"""
        out = {m: "lit" if not self.dims[i] else "close" if self.always[i] else "area" for m, i in self.row.items() if self.is_dark[i]}
        return {**out, **({m: "lit" if m in self.bare else "place" for m in self.unknown} if self.strict else {})}


class Waiting:
    """Until a project's first guard has been worked out, or while areas in its file can't be read: all its moving heads are dark."""
    stale, fault, unknown, areas = frozenset(), None, [], []

    def __init__(self, unread=0, heads=()):
        self.unread, self.heads = unread, heads

    def light(self, plan, i, base, now):
        table = plan.batches[i]["fx"].table
        return np.zeros(len(base)) if "pan" in table or "tilt" in table else None

    def state(self):
        return {h["mac"]: "unread" if h.get("dims", True) else "lit" for h in self.heads} if self.unread else {}


class Keeper:
    """The guard of the project on the lights: made again, in a thread of its own, when its areas, places or profiles change.
    outs: outputs.Outputs, whose `limit` it sets. room(pid): programmer.Desk.room's. areas(pid): the project's, clean. calm(): is
    Calm on?"""

    def __init__(self, outs, room, areas, log=print, calm=lambda: False):
        self.outs, self.read, self.areas, self.log, self.calm = outs, room, areas, log, calm
        self.lock, self.pid, self.room, self.want = threading.Lock(), None, None, 0
        self.maps = {}                           # (kept when a guard isn't wanted any more: the next one goes on from there)
        self.failing = None                      # since when _tick fails (time.monotonic)
        self.again = None                        # when to try again what went wrong (time.monotonic)
        self.read_of = (None, None, 2.9)         # (a room, its moving heads as head_of gives them, its lowest fixture)
        self.thread, self.working, self._said, self.had, self.asked, self.used = None, False, None, None, 0, 0

    def first(self, pid):
        """The project goes on the lights (under the engine's lock, before its first frame)."""
        with self.lock:                          # (what was being worked out for the project before isn't wanted any more)
            self.pid, self.room, self.want, self.working = pid, None, self.want + 1, False
        try:
            areas, _height, unread = self.areas(pid)
            return Waiting(unread) if areas or unread else None
        except Exception as e:                   # (a layout that can't be read says it elsewhere: its heads have no places either)
            self.log(f"! off limits: the areas of {pid} can't be read ({e!r})")
            return None

    def tick(self, pid):
        """Once a second, and after the layout or the patch was saved (any thread): _tick. If it fails while nothing holds the
        project's areas yet, or for 5 s (what holds may be out of date), all moving heads are dark until it works."""
        try:
            self._tick(pid)
            self.failing = None
        except Exception as e:
            if repr(e) != self._said:
                self._said = repr(e)
                self.log(f"! off limits: {e!r}. It is tried again.")
            since = self.failing = self.failing or time.monotonic()
            areas, _height, unread = self.areas(pid)
            with self.lock:
                if pid == self.pid and (areas or unread) and (self.outs.limit is None or time.monotonic() - since > 5):
                    self.outs.limit = Waiting(unread)
                    self.outs.limit.fault = repr(e)

    def _tick(self, pid):
        """Has anything changed? A head that has been
        moved is dark until the next guard is there; an area that has been changed holds as it was until then. Both are moments."""
        now = self.outs.limit
        if now is not None and now.fault and now.fault != self._said:
            self._said = now.fault
            self.log(f"! off limits: {now.fault}. The heads it is about stay dark.")
        if isinstance(now, Guard):
            now.calm = bool(self.calm())
            if now.fault and self.again is None:
                self.again = time.monotonic() + 5            # (then a new one is made)
        if pid != self.pid:                      # (between two projects)
            return
        with self.lock:
            self.asked += 1
            mine = self.asked                    # (whoever began to read last knows best)
        room = self.read(pid)[0]                 # first the room, then the areas: a save in between makes the next look see a new room
        areas, height, unread = had = self.areas(pid)
        if not areas or unread:
            heads = self._heads(room)[0] if unread else ()
            with self.lock:
                if pid != self.pid or mine < self.used:
                    return
                self.used, now = mine, self.outs.limit
                if unread and unread != getattr(now, "unread", 0):
                    self.log(f"! off limits: {unread} of the areas of {pid} can't be read. Its moving heads stay dark until the areas are saved again.")
                if now is not None or unread or self.working:
                    self.want, self.room, self.had, self.working = self.want + 1, None, had, False
                    self.outs.limit = Waiting(unread, heads) if unread else None
            return
        same = lambda: room is self.room and had == self.had and (self.working or (
            isinstance(self.outs.limit, Guard) if self.again is None else time.monotonic() < self.again))
        if same():
            return
        heads, low = self._heads(room)
        with self.lock:
            if same() or pid != self.pid or mine < self.used:
                return
            now = self.outs.limit
            self.room, self.had, self.used, self.want, self.working, self.again = room, had, mine, self.want + 1, True, None
            low = max(low, floor_of(height))
            if isinstance(now, Guard):
                now.stale = frozenset(h["mac"] for h in heads if now.key.get(h["mac"]) != Guard.sign(h))
            t = threading.Thread(target=self._make, args=(self.want, pid, areas, height, low, heads), daemon=True, name="limits")
            self.thread = t
        try:
            t.start()
        except RuntimeError:                     # (no more threads just now: the next look tries again)
            with self.lock:
                self.room, self.working = None, False
            raise

    def _heads(self, room):
        """(room's moving heads, how low its lowest fixture is). Read once for a room, and with pauses: the lights' threads go first."""
        was, heads, low = self.read_of
        if was is not room:
            heads = []
            for k, m in enumerate(room.heads):
                h = head_of(room, m)
                if h is not None:
                    Guard.sign(h)
                    heads.append(h)
                if k % 4 == 3:
                    time.sleep(0)
            low = floor(room, 0.0)
            self.read_of = (room, heads, low)
        return heads, low

    def _make(self, want, pid, areas, height, low, heads):
        old, new, gone = self.outs.limit, None, lambda: want != self.want
        try:
            new = Guard(areas, height, heads, old if isinstance(old, Guard) else None, gone, low, self.maps, rough=True)
            new.calm = bool(self.calm())
            with self.lock:
                if gone():
                    return
                self.outs.limit = new            # (it holds from here on; what follows makes it exact)
            new.finish(gone)
        except InterruptedError:
            return
        except Exception as e:
            if repr(e) != self._said:
                self._said = repr(e)
                self.log(f"! off limits: {e!r}. {'Heads may be dark too often' if new else 'The moving heads stay dark'}; it is tried again.")
            if new is None:                      # (else it holds as it is: careful, without all its maps)
                new = Waiting()
                new.fault = repr(e)
            self.again = time.monotonic() + 5
        with self.lock:
            if want == self.want:
                self.outs.limit, self.working = new, False
                macs = {h["mac"] for h in heads}
                for m in [m for m in list(self.maps) if m not in macs]:
                    self.maps.pop(m, None)

    def state(self):
        """What the pages show of it, or None: nothing is off limits in the project on the lights."""
        g = self.outs.limit
        if g is None and not self.working:
            return None
        return {"dark": g.state() if g is not None else {}, "unknown": list(g.unknown) if g is not None else [], "working": self.working or isinstance(g, Waiting) and not g.unread, "unread": getattr(g, "unread", 0),
                "fault": bool(g is not None and g.fault)}
