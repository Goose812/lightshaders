"""Heads that move by themselves: along a path, after a person, or where an effect points (docs/programmer.md, "Aim").

An item's `aim` (programmer.py) is a point, or one of:

  {"path": "circle", "at": [x, y, z], "size": [rx, ry], "time": s, "spread": 0..1}
  {"path": "line", "points": [a, b], ...}               to and fro, soft at the ends
  {"path": "points", "points": [2 to 16 places], ...}   round and round at one speed; "back": true: to and fro
  {"person": "nearest" | "first", "to": [x, y, z], "height": m above the floor, "lost": "stay" | [x, y, z]}

A Crew is the heads that do so now. It is worked out in the outputs thread, once a frame, for all of them together: each head's
pan and tilt are led after its point from where they were (so it stays with the nearest of its two answers), and what is sent
follows with a top speed. Layout space as everywhere: metres, z down from the ceiling."""

import json
import math

import numpy as np

import fixture_pose
from limits import Heads
from projects import ProjectError, _num

FAR = 1000
PATHS, PEOPLE = ("circle", "line", "points"), ("nearest", "first")
MAX_POINTS, TIME = 16, (0.5, 600.0)
SPEED = (180.0, 90.0)                            # degrees a second at most, pan and tilt, for a profile that doesn't say
CALM = 1 / 3                                     # of that, with Calm on
LOST = 4.0                                       # s a head stays where the person was last seen
WALK = 3.0                                       # m/s: nobody is thought to go faster
GLIDE = 5.0                                      # m/s: how fast the point goes from one person to another, or to its place
NEARER = 0.5                                     # m: how much nearer somebody else must be to be followed instead
AHEAD = 1.2                                      # s at most that a person is thought to go on between two reports
CLOSE = 0.5                                      # degrees: a head this far from its answer for AGAIN s looks for another
AGAIN = 0.3
DEG = math.pi / 180


# ------------------------------------------------------------------ what is saved ----
def _point(v, what):
    if not isinstance(v, (list, tuple)) or len(v) != 3:
        raise ProjectError(f"{what} must be a point in the room: [x, y, z] in metres.")
    return [round(_num(x, what, -FAR, FAR), 4) for x in v]


def clean_aim(v, what):
    """A point, a path or a person (see above), checked."""
    if not isinstance(v, dict):
        return _point(v, f"{what}: aim")
    what = f"{what}: aim"
    if v.get("path") in PATHS and "person" not in v:
        out = {"path": v["path"]}
        if v["path"] == "circle":
            size = v.get("size", 1)
            size = size if isinstance(size, (list, tuple)) else [size, size]
            if len(size) != 2:
                raise ProjectError(f"{what}: size must be [radius along x, radius along y] in metres.")
            out["at"], out["size"] = _point(v.get("at"), f"{what}: at"), [round(_num(s, f"{what}: size", 0, FAR), 3) for s in size]
        else:
            ps, most = v.get("points"), 2 if v["path"] == "line" else MAX_POINTS
            if not isinstance(ps, (list, tuple)) or not 2 <= len(ps) <= most:
                raise ProjectError(f"{what}: points must be {'two points' if most == 2 else f'2 to {most} points'}, each [x, y, z] in metres.")
            out["points"] = [_point(p, f"{what}: point {i}") for i, p in enumerate(ps, 1)]
            if most > 2 and v.get("back"):
                out["back"] = True
        out["time"] = round(_num(v.get("time", 8), f"{what}: time (seconds a lap)", *TIME), 2)
        out["spread"] = round(_num(v.get("spread", 1), f"{what}: spread", 0, 1), 3)
        return out
    if v.get("person") in PEOPLE and "path" not in v:
        out = {"person": v["person"], "to": _point(v.get("to", [0, 0, 0]), f"{what}: to"),
               "height": round(_num(v.get("height", 1.2), f"{what}: height (metres above the floor)", 0, 10), 2)}
        lost = v.get("lost", "stay")
        out["lost"] = "stay" if lost == "stay" else _point(lost, f"{what}: lost")
        return out
    raise ProjectError(f"{what} must be a point [x, y, z], a path ({', '.join(PATHS)}) or a person ({', '.join(PEOPLE)}).")


def key_of(aim):
    return json.dumps(aim, sort_keys=True)


# ------------------------------------------------------------------ paths ----
class Path:
    """Where on a path one is, for how far round it: 0 to 1 is a lap."""

    def __init__(self, aim):
        self.aim, self.kind = aim, aim["path"]
        if self.kind == "circle":
            self.mid, self.size = np.array(aim["at"], float), aim["size"]
            u = np.linspace(0, 1, 361)                        # (an oval at one speed all the way round)
            far = np.concatenate([[0.0], np.cumsum(np.hypot(*(s * np.diff(g(2 * np.pi * u)) for s, g in zip(self.size, (np.cos, np.sin)))))])
            self.turn = (far / far[-1], u) if far[-1] > 1e-9 and self.size[0] != self.size[1] else None
        elif self.kind == "line":
            self.a, self.b = (np.array(p, float) for p in aim["points"])
        else:
            ps = np.array(aim["points"], float)
            self.ps = np.concatenate([ps, ps[-2::-1] if aim.get("back") else ps[:1]])
            self.far = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(self.ps, axis=0), axis=1))])

    def __call__(self, u):
        u = np.asarray(u, float) % 1.0
        if self.kind == "circle":
            u = np.interp(u, *self.turn) if self.turn is not None else u
            return self.mid + np.stack([self.size[0] * np.cos(2 * np.pi * u), self.size[1] * np.sin(2 * np.pi * u), 0 * u], -1)
        if self.kind == "line":
            return self.a + (self.b - self.a) * (0.5 - 0.5 * np.cos(2 * np.pi * u))[..., None]
        if self.far[-1] < 1e-9:
            return np.broadcast_to(self.ps[0], (*u.shape, 3)).copy()
        return np.stack([np.interp(u * self.far[-1], self.far, self.ps[:, k]) for k in range(3)], -1)


def start(aim, i=0, n=1, floor=2.9):
    """The point where head i of n begins: what a page shows while nothing moves (Blind), and the answer it starts from."""
    if not isinstance(aim, dict):
        return aim
    if "path" in aim:
        return Path(aim)(np.array([aim["spread"] * i / max(n, 1)]))[0].tolist()
    if aim["lost"] != "stay":
        return aim["lost"]
    return [aim["to"][0], aim["to"][1], floor - aim["height"]]


# ------------------------------------------------------------------ people ----
class Follow:
    """Where each person is between the sensor's reports: led by their speed, so a beam isn't always a step behind, and even
    when the sensor jumps or says something once a second."""

    def __init__(self):
        self.who, self.at = {}, None             # id -> {"x", "v": as last reported; "n", "at": which report; "gap"; "p": as shown}

    def step(self, seen, now):
        """seen: people.People.tracked()'s. -> {id: (x, y)} of those who are here."""
        dt, self.at = min(max(now - self.at, 0.0), 0.5) if self.at is not None else 0.0, now
        out = {}
        for who, x, y, n, at in seen:
            m, q = np.array([x, y], float), self.who.get(who)
            if q is None:
                q = self.who[who] = {"x": m, "v": np.zeros(2), "n": n, "at": at, "gap": 0.1, "p": m.copy()}
            elif n != q["n"]:
                gap = min(max(at - q["at"], 1e-3), 5.0)
                guess = q["x"] + q["v"] * min(gap, AHEAD)
                g, h = 1 - math.exp(-gap / 0.1), 1 - math.exp(-gap / 0.45)
                q["x"], q["v"] = guess + (m - guess) * g, q["v"] + (m - guess) * h / gap
                fast = float(np.hypot(*q["v"]))
                if fast > WALK:
                    q["v"] *= WALK / fast
                q["n"], q["at"], q["gap"] = n, at, q["gap"] + (gap - q["gap"]) * 0.3
            on = min(max(now - q["at"], 0.0), min(AHEAD, 1.5 * q["gap"] + 0.05))
            step = (q["x"] + q["v"] * on - q["p"]) * (1 - math.exp(-dt / 0.08))
            far, most = float(np.hypot(*step)), (WALK + 1.0) * dt
            q["p"] = q["p"] + (step if far <= most else step * (most / far))
            out[who] = q["p"]
        self.who = {k: q for k, q in self.who.items() if k in out}
        return out


class Person:
    """The point that one aim after a person gives."""

    def __init__(self, aim, floor):
        self.aim, self.z = aim, floor - aim["height"]
        self.at, self.id, self.gone = np.array(start(aim, floor=floor), float), None, None

    def step(self, people, now, dt):
        """people: Follow.step's, in the order they came."""
        if people:
            if self.aim["person"] == "first":
                best = next(iter(people))
            else:
                to = np.array(self.aim["to"][:2], float)
                far = {k: float(np.hypot(*(p - to))) for k, p in people.items()}
                best = min(far, key=far.get)
                if self.id in far and far[self.id] < far[best] + NEARER:
                    best = self.id
            self.id, self.gone = best, None
            goal = np.array([*people[best], self.z])
        else:
            self.gone = now if self.gone is None else self.gone
            lost = self.aim["lost"]
            goal = self.at if lost == "stay" or self.id is not None and now - self.gone < LOST else np.array(lost, float)
        way = goal - self.at
        far = float(np.linalg.norm(way))
        self.at = goal if far <= GLIDE * dt else self.at + way * (GLIDE * dt / far)
        return self.at


# ------------------------------------------------------------------ the heads that move ----
class Crew:
    """Never changed by others once made; its state is the outputs thread's. The next one takes over from it (old)."""

    def __init__(self, rows, floor, people=None, effect=None, calm=lambda: False, old=None, now=0.0, fresh=()):
        """rows: [{"mac", "head": programmer.Room.head's, "aim": clean, or None: an effect's, "i", "n": which of how many on its
        path, "from": (pan, tilt), "at": (pan, tilt) that answers its first point, "fade": s, "home": (pan, tilt)}]. fresh: the
        heads that aren't where `old` had them, but at "from"."""
        self.rows, self.floor, self.people, self.effect, self.calm = rows, floor, people, effect, calm
        self.macs = {r["mac"]: k for k, r in enumerate(rows)}
        hs, n = [r["head"] for r in rows], len(rows)
        self.heads = Heads([{"fx": h["fx"], "mount": h["mount"], "at": h["at"]} for h in hs])
        self.has = np.array([[h["fx"].get(a) is not None for a in ("pan", "tilt")] for h in hs], bool).reshape(n, 2)
        self.pair = np.array([[h["pan"], h["tilt"]] for h in hs], float).reshape(n, 2, 2)
        self.lo, self.hi = np.where(self.has, self.pair.min(2), 0.0), np.where(self.has, self.pair.max(2), 0.0)
        self.top = np.array([h["physical"].get("speed") or SPEED for h in hs], float).reshape(n, 2)
        self.sol, self.pos = (np.array([r[k] for r in rows], float).reshape(n, 2) for k in ("at", "from"))
        self.home = np.array([r["home"] for r in rows], float).reshape(n, 2)
        self.frm, self.t0 = self.pos.copy(), np.full(n, now)
        self.fade = np.array([max(r["fade"], 1e-3) for r in rows], float)
        self.bad, self.amount, self.want = np.full(n, np.inf), np.zeros(n), np.zeros((n, 3))
        self.is_effect = np.array([r["aim"] is None for r in rows], bool)
        self.eff = np.flatnonzero(self.is_effect)
        self.seen, self.when, self.moved, self.follow = False, None, now, old.follow if old is not None else Follow()
        # one Path or Person for each aim: a head that joins one that goes on falls in with it
        groups = {}
        for k, r in enumerate(rows):
            if r["aim"] is not None:
                groups.setdefault(key_of(r["aim"]), []).append(k)
        self.groups = []
        for key, ks in groups.items():
            aim, was = rows[ks[0]]["aim"], next((g for g in old.groups if g[0] == key), None) if old is not None else None
            if "path" in aim:
                src, began = Path(aim), was[3] if was is not None else now
            else:
                src, began = was[2] if was is not None and was[2].z == floor - aim["height"] else Person(aim, floor), now
            self.groups.append((key, np.array(ks, np.intp), src, began, np.array([aim.get("spread", 0) * rows[k]["i"] / max(rows[k]["n"], 1) for k in ks])))
        if old is not None:
            for r, k in self.macs.items():
                j = old.macs.get(r)
                if j is None:
                    continue
                self.when = old.when
                if r in fresh:
                    continue
                self.pos[k] = old.pos[j]
                a, b = old.rows[j], rows[k]
                if a["aim"] == b["aim"] and np.array_equal(old.lo[j], self.lo[k]) and np.array_equal(old.hi[j], self.hi[k]):       # (it goes on)
                    self.sol[k], self.frm[k], self.t0[k], self.fade[k], self.amount[k] = old.sol[j], old.frm[j], old.t0[j], old.fade[j], old.amount[j]
                else:
                    self.frm[k] = old.pos[j]

    def step(self, now):
        """All heads' pan and tilt for the frame at `now` (once for each: its batches ask one after the other)."""
        if now == self.when:
            return self.pos
        dt = 0.0 if self.when is None else min(max(now - self.when, 0.0), 0.25)
        self.when = now
        if any(isinstance(g[2], Person) for g in self.groups):
            people = self.follow.step(self.people() if self.people is not None else [], now)
        for _key, ks, src, began, off in self.groups:
            self.want[ks] = src((now - began) / src.aim["time"] + off) if isinstance(src, Path) else src.step(people, now, dt)
        if len(self.eff):
            self._effects(dt)
        self._lead(now)
        goal = self.sol
        if len(self.eff):
            a = np.where(self.is_effect, self.amount, 1.0)[:, None]
            goal = self.home + (goal - self.home) * a
        k = np.clip((now - self.t0) / self.fade, 0.0, 1.0)[:, None]
        goal = self.frm + (goal - self.frm) * k
        most = self.top * ((CALM if self.calm() else 1.0) * dt)
        step = np.clip(goal - self.pos, -most, most)
        if (np.abs(step) > 1e-3).any():
            self.moved = now
        self.pos = np.clip(self.pos + step, self.lo, self.hi)         # (a new array: the pages read it from other threads)
        return self.pos

    def _effects(self, dt):
        got = self.effect() if self.effect is not None else None      # ({mac: (x, y, z, amount)}, or None: it aims nothing)
        for k in self.eff.tolist():
            p = got.get(self.rows[k]["mac"]) if got else None
            if p is not None:
                self.want[k] = p[:3]
            to = p[3] if p is not None else 0.0
            self.amount[k] += min(max(to - self.amount[k], -2.0 * dt), 2.0 * dt)       # (half a second from nothing to all)

    def _lead(self, now):
        """Each answer a step nearer to its point: Gauss-Newton on the direction, twice a frame."""
        h, todo = self.heads, ~self.is_effect | (self.amount > 0)
        for _ in range(2):
            lens, d, ap, at = h.axes(self.sol[:, 0], self.sol[:, 1])
            v = self.want - lens
            far = np.linalg.norm(v, axis=1, keepdims=True)
            r = np.where(far > 0.05, v / np.maximum(far, 1e-9), d) - d            # (from the point itself: stay)
            jp, jt = np.cross(ap, d) * self.has[:, :1], np.cross(at, d) * self.has[:, 1:]
            a, b, c = (jp * jp).sum(1) + 1e-5, (jp * jt).sum(1), (jt * jt).sum(1) + 1e-5
            rp, rt = (jp * r).sum(1), (jt * r).sum(1)
            det = np.maximum(a * c - b * b, 1e-12)
            by = np.clip(np.stack([(c * rp - b * rt) / det, (a * rt - b * rp) / det], 1) / DEG, -15.0, 15.0)
            self.sol = np.clip(self.sol + by * todo[:, None], self.lo, self.hi)
        off = np.linalg.norm(r, axis=1) > CLOSE * DEG
        off &= todo
        self.bad = np.where(off, np.minimum(self.bad, now), np.inf)
        stuck = np.flatnonzero(now - self.bad > AGAIN)
        for k in stuck[np.argsort(self.bad[stuck])][:2].tolist():              # (the end of its range: is there another way?)
            hd = self.rows[k]["head"]
            got = fixture_pose.aim(hd["fx"], hd["mount"], hd["at"], tuple(self.want[k].tolist()), pan=hd["pan"], tilt=hd["tilt"], now=tuple(self.sol[k].tolist()))
            self.sol[k] = [got["pan"] or 0.0, got["tilt"] or 0.0]
            self.bad[k] = now + (0.0 if got["ok"] else 1.0)

    def value(self, k, a):
        """Head k's pan (a 0) or tilt (1) in steps of its channel, as last sent, or None."""
        r = self.rows[k]["head"]
        t = r["table"].get(("pan", "tilt")[a])
        return None if t is None else float(fixture_pose.to_value(float(self.pos[k, a]), r[("pan", "tilt")[a]], t["max"]))

    def still(self, now):
        """Nothing has turned for a moment (for the pages: nothing new to tell)."""
        return now - self.moved > 0.5
