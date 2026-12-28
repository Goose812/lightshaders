"""Where a DMX fixture's beam goes, and which pan and tilt send it to a point in the room (docs/programmer.md).

pose() is web/fixture3d.js's, line for line (tests/test_fixture_pose.py compares the two). Its words, too: layout space is
x along the room, y across it, z down from the ceiling, metres; a fixture's own space is GDTF's (x right, y away from its
front, z up, the beam along -z); a matrix is 12 numbers, 3 rows of 4, the place in the fourth column.

aim() goes the other way. The beam's direction alone has an exact answer: tilt moves it on a circle, pan turns that circle
about its axis, so there are two pairs of angles for every direction that can be reached. The lens isn't on the axes, so
where the beam starts depends on the answer: a few rounds settle that."""

import math

import fixture_view

DEG = math.pi / 180
I = (1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0)


def _down(z):
    return (1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -z)


HEAD = {"pan": _down(0.09), "tilt": _down(0.17), "beam": _down(0.13)}      # (as in fixture3d.js)
CAN = {"beam": _down(0.24)}
NEAR = 1e-9
ROUNDS = 40                                      # at most; about 5 for a point some metres away
CLOSE = 1e-4                                     # radians: the answer has settled (0.1 mm at 1 m)
HIT = 0.5 * DEG                                  # a beam this near the point's direction reaches it


def mul(a, b):
    # (written out, here and below: 200 heads that follow a dragged point call these some 100,000 times a second)
    a0, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11 = a
    b0, b1, b2, b3, b4, b5, b6, b7, b8, b9, b10, b11 = b
    return (a0 * b0 + a1 * b4 + a2 * b8, a0 * b1 + a1 * b5 + a2 * b9, a0 * b2 + a1 * b6 + a2 * b10, a0 * b3 + a1 * b7 + a2 * b11 + a3,
            a4 * b0 + a5 * b4 + a6 * b8, a4 * b1 + a5 * b5 + a6 * b9, a4 * b2 + a5 * b6 + a6 * b10, a4 * b3 + a5 * b7 + a6 * b11 + a7,
            a8 * b0 + a9 * b4 + a10 * b8, a8 * b1 + a9 * b5 + a10 * b9, a8 * b2 + a9 * b6 + a10 * b10, a8 * b3 + a9 * b7 + a10 * b11 + a11)


def vector(m, p):
    x, y, z = p
    return (m[0] * x + m[1] * y + m[2] * z, m[4] * x + m[5] * y + m[6] * z, m[8] * x + m[9] * y + m[10] * z)


def point(m, p):
    x, y, z = p
    return (m[0] * x + m[1] * y + m[2] * z + m[3], m[4] * x + m[5] * y + m[6] * z + m[7], m[8] * x + m[9] * y + m[10] * z + m[11])


def back(m, v):
    """A vector in layout space, in the space of the matrix (a rotation: its inverse is its transpose)."""
    x, y, z = v
    return (m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z)


def rot_z(d):
    c, s = math.cos(d * DEG), math.sin(d * DEG)
    return (c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0)


def rot_x(d):
    c, s = math.cos(d * DEG), math.sin(d * DEG)
    return (1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0)


def _unit(v):
    n = math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) or 1.0
    return (v[0] / n, v[1] / n, v[2] / n)


def _dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def angle(a, b):
    """Between two directions, radians (exact for small ones, which acos isn't)."""
    x = (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
    return math.atan2(math.sqrt(_dot(x, x)), _dot(a, b))


def mounted(mount, at):
    m = mount or {}
    o = mul(mul(rot_z(m.get("turn") or 0), rot_x(-(m.get("tip") or 0))), rot_z(m.get("spin") or 0))
    o = mul(o, (1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0))
    return (*o[:3], at[0], *o[4:7], at[1], *o[8:11], at[2])


def _joints(fx):
    """The places of the axes and the lens: (before pan, between pan and tilt, from tilt to the lens)."""
    pan, tilt, h = fx.get("pan") is not None, fx.get("tilt") is not None, fx.get("head") or {}
    if not pan and not tilt:
        return I, I, CAN["beam"]
    if h.get("beam") and (not pan or h.get("pan")) and (not tilt or h.get("tilt")):
        return (h["pan"] if pan else I), (h["tilt"] if tilt else I), h["beam"]
    return HEAD["pan"], HEAD["tilt"], HEAD["beam"]


def pose(fx, mount, at):
    """fx: fixture_view.describe's answer. -> {"lens": [x, y, z], "dir": the beam's direction} in layout space."""
    P, T, L = _joints(fx)
    m = mounted(mount, at)
    if fx.get("pan") is not None or fx.get("tilt") is not None:
        m = mul(mul(m, P), rot_z(fx.get("pan") or 0))
        m = mul(mul(m, T), rot_x(fx.get("tilt") or 0))
    lens = mul(m, L)
    return {"lens": (lens[3], lens[7], lens[11]), "dir": _unit(vector(lens, (0, 0, -1)))}


def miss(ps, target):
    """How far the middle of the beam passes from a point, metres (in front of the lens; else the way to the lens)."""
    v = tuple(target[k] - ps["lens"][k] for k in range(3))
    along = max(0.0, _dot(v, ps["dir"]))
    return math.sqrt(sum((v[k] - along * ps["dir"][k]) ** 2 for k in range(3)))


def _within(deg, lo, hi, now):
    """The turns of an angle that lie in the range, the nearest to `now`; None if none does."""
    k = round((now - deg) / 360)
    for j in (k, k - 1, k + 1, k - 2, k + 2):    # (the nearest first; then towards the range)
        if lo - NEAR <= deg + 360 * j <= hi + NEAR:
            return min(max(deg + 360 * j, lo), hi)
    first = math.ceil((lo - NEAR - deg) / 360)
    v = deg + 360 * first
    return min(max(v, lo), hi) if v <= hi + NEAR else None


def _ends(deg, lo, hi):
    """The end of the range that is nearest to an angle, whatever turn it is in."""
    off = lambda e: abs((deg - e + 180) % 360 - 180)
    return lo if off(lo) <= off(hi) else hi


class _Head:
    """One fixture's axes: the direction of the beam for pan and tilt, and back."""

    def __init__(self, fx, mount, at, pan, tilt):
        P, T, L = _joints(fx)
        self.base = mul(mounted(mount, at), P)               # up to the pan axis
        self.T, self.L = T, L
        self.d, self.l = _unit(vector(L, (0, 0, -1))), (L[3], L[7], L[11])     # after the tilt axis
        self.pan, self.tilt = pan, tilt                       # (lo, hi) in degrees, or None: no such channel
        # e(t) = T rot_x(t) d = c0 + c1 cos t + c2 sin t: the beam before pan
        d = self.d
        self.c0 = vector(T, (d[0], 0, 0))
        self.c1 = vector(T, (0, d[1], d[2]))
        self.c2 = vector(T, (0, -d[2], d[1]))

    def e(self, t):
        c, s = math.cos(t * DEG), math.sin(t * DEG)
        a, b, d = self.c0, self.c1, self.c2
        return (a[0] + b[0] * c + d[0] * s, a[1] + b[1] * c + d[1] * s, a[2] + b[2] * c + d[2] * s)

    def ray(self, p, t):
        m = mul(self.base, rot_z(p))
        k = mul(self.T, rot_x(t))
        return point(m, point(k, self.l)), _unit(vector(m, self.e(t)))

    def pan_for(self, u, t, now):
        """The pan that brings the beam nearest to u (in the space of the pan axis) at that tilt."""
        e = self.e(t)
        if math.hypot(e[0], e[1]) < 1e-6 or math.hypot(u[0], u[1]) < 1e-6:
            return now                                        # (along the axis: every pan is as good)
        return (math.atan2(u[1], u[0]) - math.atan2(e[1], e[0])) / DEG

    def tilt_for(self, u, p, now):
        """The tilt that brings the beam nearest to u at that pan."""
        v = back(rot_z(p), u)
        a, b = _dot(self.c1, v), _dot(self.c2, v)
        return math.atan2(b, a) / DEG if math.hypot(a, b) > 1e-9 else now

    def tilts(self, u):
        """The tilts at which the beam can have u's slope against the pan axis: two, or the nearest."""
        a, b, c = self.c1[2], self.c2[2], u[2] - self.c0[2]
        r = math.hypot(a, b)
        if r < 1e-9:
            return [0.0]
        mid, x = math.atan2(b, a) / DEG, max(-1.0, min(1.0, c / r))
        w = math.acos(x) / DEG
        return [mid + w, mid - w] if w > 1e-9 else [mid]

    def answers(self, u, now):
        """[(pan, tilt)] within the ranges whose beams point at u, or as near as they come. u: in the pan axis' space."""
        p0, t0 = now
        if self.pan is None and self.tilt is None:
            return [(0.0, 0.0)]
        if self.pan is None:
            t = self.tilt_for(u, 0.0, t0)
            w = _within(t, *self.tilt, t0)
            return [(0.0, w)] if w is not None else [(0.0, e) for e in self.tilt]
        if self.tilt is None:
            p = self.pan_for(u, 0.0, p0)
            w = _within(p, *self.pan, p0)
            return [(w, 0.0)] if w is not None else [(e, 0.0) for e in self.pan]
        out, ends = [], []
        for t in self.tilts(u):
            tw = _within(t, *self.tilt, t0)
            if tw is not None:
                pw = _within(self.pan_for(u, tw, p0), *self.pan, p0)
                if pw is not None:
                    out.append((pw, tw))
        if out:
            return out
        for t in self.tilt:                                   # out of reach: along the edges of what it can do
            pw = _within(self.pan_for(u, t, p0), *self.pan, p0)
            if pw is not None:
                ends.append((pw, t))
        for p in self.pan:
            tw = _within(self.tilt_for(u, p, t0), *self.tilt, t0)
            ends += [(p, tw)] if tw is not None else [(p, t) for t in self.tilt]
        return ends


def aim(fx, mount, at, target, pan=None, tilt=None, now=None, flip=False):
    """The pan and tilt (degrees) that send the beam through a point.
    fx: fixture_view.describe's answer; pan, tilt: the profile's ranges [at value 0, at the highest]; now: (pan, tilt) where
    the head is (default: fx's); flip: the other of the two answers.
    -> {"pan", "tilt": degrees (None: no such channel), "ok": does the beam reach the point, "off": by how much not, m}."""
    has_p, has_t = fx.get("pan") is not None, fx.get("tilt") is not None
    rp = tuple(sorted(pan or fixture_view.PAN)) if has_p else None
    rt = tuple(sorted(tilt or fixture_view.TILT)) if has_t else None
    now = now or (fx.get("pan") or 0.0, fx.get("tilt") or 0.0)
    h = _Head(fx, mount, at, rp, rt)

    def to(lens):
        """The direction from there to the point, in the space of the pan axis; None from the point itself."""
        v = tuple(target[k] - lens[k] for k in range(3))
        return back(h.base, _unit(v)) if _dot(v, v) > 1e-12 else None

    def off_by(q, u):
        return angle(vector(rot_z(q[0]), h.e(q[1])), u)

    def way(a, b):
        return max(abs(a[0] - b[0]), abs(a[1] - b[1]))

    # (first as if the lens were on the tilt axis: then a point straight below doesn't turn the pan)
    found, u = [], to(point(mul(h.base, rot_z(now[0])), (h.T[3], h.T[7], h.T[11])))
    for q in h.answers(u, now) if u is not None else [now]:
        for _ in range(ROUNDS):                               # (stays with the answer it began with, the nearest one)
            u = to(h.ray(*q)[0])
            if u is None:
                break
            old, qs = q, h.answers(u, q)
            q = min(qs, key=lambda r: (round(off_by(r, u), 4), way(r, old)))
            if way(q, old) * DEG < CLOSE * 0.1:
                break
        u = to(h.ray(*q)[0])
        found.append((*q, 0.0 if u is None else off_by(q, u)))
    good = sorted((f for f in found if f[2] <= HIT), key=lambda f: way(f, now))
    if len(good) > 1 and way(good[0], good[1]) < 0.01:        # (at the edge the two answers are one)
        good = good[:1]
    p, t, _e = good[1 if flip and len(good) > 1 else 0] if good else min(found, key=lambda f: (round(f[2], 4), way(f, now)))
    f2 = {**fx, "pan": p if has_p else None, "tilt": t if has_t else None}
    off = miss(pose(f2, mount, at), target)
    return {"pan": p if has_p else None, "tilt": t if has_t else None, "ok": bool(good), "off": off, "ways": len(good)}


def to_value(deg, pair, top):
    """An angle as a channel's value, 0..top. pair: degrees at 0 and at top."""
    a, b = pair
    return 0 if a == b else min(top, max(0, round((deg - a) / (b - a) * top)))


def to_degrees(value, pair, top):
    return pair[0] + (pair[1] - pair[0]) * value / top
