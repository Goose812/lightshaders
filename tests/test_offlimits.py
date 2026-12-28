"""Tests for Setup > Off limits (web/offlimits.js).   python -s tests/test_offlimits.py

The page marks what is wrong with an area before it is saved. It must say so exactly when the server would refuse it
(limits.clean_areas), so areas by chance are judged by both: tests/offlimits.js does the page's part, in node."""

import json
import os
import random
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import limits  # noqa: E402


def cases(n=1500):
    r = random.Random(15)
    out = []
    for i in range(n):
        # (corners on a coarse grid often touch, meet or lie in line: the hard cases)
        step = r.choice([1, 0.5, 0.001])
        ps = [[round(r.randrange(0, int(4 / step)) * step, 3) for _ in range(2)] for _ in range(r.choice([3, 4, 4, 5, 6]))]
        lo = r.choice([0, 0, 1.4, -1])
        a = {"id": f"a-{i}", "name": r.choice(["Front rows", "Balcony", "Bar", " "] if i % 5 == 0 else ["Bar"]), "points": ps, "from": lo, "to": round(lo + r.choice([2.2, 0.5, 0.05, 0.04, 0.05]), 3)}
        try:
            limits.clean_areas([a])
            ok = True
        except Exception as e:
            if type(e).__name__ != "ProjectError":
                raise
            ok = False
        out.append({"area": a, "ok": ok})
    return out


def main():
    node = shutil.which("node")
    if not node:
        print("FAIL node isn't installed; it runs tests/offlimits.js")
        return 1
    with tempfile.TemporaryDirectory() as d:
        path = os.path.join(d, "cases.json")
        with open(path, "w", encoding="utf-8") as f:
            json.dump(cases(), f)
        return subprocess.run([node, os.path.join(HERE, "offlimits.js"), path], timeout=60).returncode


if __name__ == "__main__":
    sys.exit(main())
