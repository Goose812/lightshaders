"""fixture_pose.py: the browser's pose maths, and aiming.   python -s tests/test_fixture_pose.py   (needs node for the parity)"""

import json
import math
import random
import subprocess
import sys
import time
import traceback
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import fixture_pose as F  # noqa: E402

HEAD = {"pan": 0.0, "tilt": 0.0, "beam": 15, "lens": 0.05, "soft": False, "light": True}
WIDE = {"pan": (-270, 270), "tilt": (-135, 135)}


def turned(rnd):
    """A 3 x 4 matrix: any rotation, a place within 30 cm."""
    m = F.mul(F.mul(F.rot_z(rnd.uniform(-180, 180)), F.rot_x(rnd.uniform(-180, 180))), F.rot_z(rnd.uniform(-180, 180)))
    at = [rnd.uniform(-0.3, 0.3) for _ in range(3)]
    return [*m[:3], at[0], *m[4:7], at[1], *m[8:11], at[2]]


def any_fixture(rnd):
    fx = {**HEAD, "pan": rnd.choice([None, rnd.uniform(-300, 300)]), "tilt": rnd.choice([None, rnd.uniform(-150, 150)])}
    if rnd.random() < 0.5:
        fx["head"] = {k: turned(rnd) for k in ("pan", "tilt", "beam") if rnd.random() < 0.9}
    mount = rnd.choice([None, {}, {k: rnd.uniform(-360, 360) for k in ("turn", "tip", "spin") if rnd.random() < 0.7}])
    return fx, mount, [rnd.uniform(-20, 20) for _ in range(3)]


def test_the_browser_and_the_server_agree():
    rnd = random.Random(15)
    cases = [any_fixture(rnd) for _ in range(10000)]
    r = subprocess.run(["node", str(ROOT / "tests" / "fixture3d_dump.js")], input=json.dumps(cases).encode(), capture_output=True, timeout=60)
    assert r.returncode == 0, r.stderr.decode()[:500]
    worst = [0.0, 0.0]
    for (fx, mount, at), (lens, d) in zip(cases, json.loads(r.stdout), strict=True):
        p = F.pose(fx, mount, at)
        worst[0] = max(worst[0], math.dist(p["lens"], lens))
        worst[1] = max(worst[1], F.angle(p["dir"], d) / F.DEG)
    assert worst[0] < 1e-6 and worst[1] < 1e-5, worst


def test_four_heads_meet_in_one_point():
    target = (3.0, 2.0, 2.6)
    for mount, at in (({}, (0, 0, 0.3)), ({"tip": 180}, (6, 4, 3.0)), ({"tip": 90, "turn": -130}, (0, 5, 1.5)), ({"tip": 30, "spin": 70}, (5, 0.5, 0.3))):
        for flip in (False, True):
            a = F.aim(HEAD, mount, at, target, flip=flip, **WIDE)
            assert a["ok"] and a["off"] < 0.001, (mount, a)
            assert F.miss(F.pose({**HEAD, "pan": a["pan"], "tilt": a["tilt"]}, mount, at), target) < 0.001
            vals = [F.to_value(a[k], WIDE[k], 65535) for k in ("pan", "tilt")]      # (as it is sent: 16 bits)
            sent = {**HEAD, "pan": F.to_degrees(vals[0], WIDE["pan"], 65535), "tilt": F.to_degrees(vals[1], WIDE["tilt"], 65535)}
            assert F.miss(F.pose(sent, mount, at), target) < 0.01


def test_any_head_finds_what_it_can_reach():
    """A point on the beam of any pose in the range is reached again, from anywhere, and not by a worse way than that pose."""
    rnd, bad, one, n = random.Random(2), [], [], 2500
    for _ in range(n):
        fx, mount, at = any_fixture(rnd)
        fx = {**fx, "pan": None if fx["pan"] is None else rnd.uniform(-265, 265), "tilt": None if fx["tilt"] is None else rnd.uniform(-130, 130)}
        if fx["pan"] is None and fx["tilt"] is None:
            continue
        p = F.pose(fx, mount, at)
        away = rnd.uniform(2, 15)
        target = [p["lens"][k] + away * p["dir"][k] for k in range(3)]
        now = (rnd.uniform(-270, 270), rnd.uniform(-135, 135))
        a = F.aim(fx, mount, at, target, now=now, **WIDE)
        if not a["ok"] or a["off"] > 0.005:
            (one if None in (fx["pan"], fx["tilt"]) else bad).append((fx, mount, at, target, now, a))
        for k in ("pan", "tilt"):
            assert (a[k] is None) == (fx[k] is None) and (a[k] is None or WIDE[k][0] <= a[k] <= WIDE[k][1]), a
    assert not bad, (len(bad), n, bad[:2])
    assert len(one) <= 3, (len(one), one[:2])       # (one axis only, and a lens that points along it: turning it hardly moves the beam)
    for fx, mount, at, target, now, a in one:
        h = F._Head(fx, mount, at, None, None)
        e = h.e(0.0)
        print(f"      one axis: {math.degrees(math.asin(min(1, math.hypot(e[0], e[1])))):.1f} degrees from it, off by {a['off']*100:.1f} cm")


def test_a_dragged_point_moves_a_head_a_little():
    """Along a straight line past the head, away from its axis: no step turns it more than the point's own angle calls for."""
    rnd = random.Random(4)
    for mount, at, z in (({}, (3, 3, 0.3), 1.7), ({"tip": 180}, (3, 3, 3.0), 1.7), ({"tip": 90}, (3, 0, 1.5), 2.4)):
        now, steps = (0.0, 0.0), []
        a = F.aim(HEAD, mount, at, (0.5, 1.2, z), now=now, **WIDE)
        now = (a["pan"], a["tilt"])
        for i in range(1, 301):
            q = (0.5 + 5 * i / 300, 1.2 + rnd.uniform(-.002, .002), z)
            a = F.aim(HEAD, mount, at, q, now=now, **WIDE)
            assert a["ok"], (mount, q, a)
            steps.append(max(abs(a["pan"] - now[0]), abs(a["tilt"] - now[1])))
            now = (a["pan"], a["tilt"])
        assert max(steps) < 3, (mount, max(steps))


def test_out_of_reach():
    """The nearest the head can do, compared with trying every pose."""
    small = {"pan": (-60, 60), "tilt": (-40, 70)}
    rnd = random.Random(7)
    for _ in range(12):
        target = [rnd.uniform(-6, 6), rnd.uniform(-6, 6), rnd.uniform(0, 3)]
        a = F.aim(HEAD, {}, (0, 0, 0.3), target, **small)

        def err(p, t):
            ps = F.pose({**HEAD, "pan": p, "tilt": t}, {}, (0, 0, 0.3))
            return F.angle(ps["dir"], F._unit([target[k] - ps["lens"][k] for k in range(3)])) / F.DEG
        best = min(err(p, t) for p in range(-60, 61, 3) for t in range(-40, 71, 3))
        mine = err(a["pan"], a["tilt"])
        assert mine <= best + 0.3, (target, a, mine, best)
        assert a["ok"] == (mine <= F.HIT / F.DEG + 1e-9), (a, mine)


def test_odd_places():
    a = F.aim(HEAD, {}, (0, 0, 0), (0, 0, 5), now=(33.0, 10.0), **WIDE)       # straight below: the pan stays
    assert a["ok"] and abs(a["pan"] - 33) < 1e-6 and abs(a["tilt"]) < 1e-6
    lens = F.pose(HEAD, {}, (0, 0, 0))["lens"]
    for t in (lens, (0, 0, 0), (0, 0, 0.26), (0, 0.01, 0.2)):                 # (in the head itself: an answer, no error)
        a = F.aim(HEAD, {}, (0, 0, 0), t, **WIDE)
        assert all(math.isfinite(a[k]) for k in ("pan", "tilt", "off")), a
    a = F.aim({**HEAD, "pan": None, "tilt": None}, {}, (0, 0, 0), (0, 0, 5))
    assert a["ok"] and a["pan"] is None and a["tilt"] is None
    a = F.aim(HEAD, {}, (0, 0, 0), (3, 1, 2), pan=(270, -270), tilt=(135, -135))      # (a range that runs the other way)
    assert a["ok"]
    assert F.to_value(270, (270, -270), 65535) == 0 and F.to_value(-270, (270, -270), 65535) == 65535
    assert F.to_value(999, (0, 0), 255) == 0 and F.to_value(1e9, (-270, 270), 255) == 255


def test_it_is_quick():
    rnd = random.Random(1)
    jobs = [(({"tip": rnd.uniform(0, 180), "turn": rnd.uniform(0, 360)}), [rnd.uniform(0, 20), rnd.uniform(0, 12), rnd.uniform(0, 4)]) for _ in range(512)]
    t0 = time.perf_counter()
    for mount, at in jobs:
        F.aim(HEAD, mount, at, (10, 6, 3), **WIDE)
    took = (time.perf_counter() - t0) * 1000
    print(f"      512 heads: {took:.0f} ms")
    assert took < 600, took


if __name__ == "__main__":
    tests = [(k, v) for k, v in list(globals().items()) if k.startswith("test_") and callable(v) and (len(sys.argv) < 2 or k in sys.argv[1:])]
    bad = 0
    for name, fn in tests:
        try:
            fn()
            print(f"ok    {name}")
        except Exception:
            bad += 1
            print(f"FAIL  {name}")
            traceback.print_exc()
    print(f"{len(tests) - bad}/{len(tests)} passed")
    sys.exit(1 if bad else 0)
