"""Inputs' projection actions (web/inputs.js, phase 13): how the page reads a project's projection setup.
python -s tests\\test_inputs_projection.py

Own runner, no pytest. Needs node.js (skipped without it): web/inputs.js is loaded in a node vm with a stub window and
document, and Inputs._projOf is called on answers of GET /api/projects/{pid}/projection."""

import json
import os
import shutil
import subprocess
import sys
import time
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
INPUTS = os.path.join(HERE, "..", "web", "inputs.js")

HARNESS = r"""
const fs = require('fs'), vm = require('vm');
const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : any()), apply: () => any(), construct: () => any() });
const ctx = { console, setTimeout, clearTimeout, setInterval, clearInterval, document: any(), navigator: {}, location: { origin: '', hash: '' },
  localStorage: any(), matchMedia: () => ({ matches: false, addEventListener() {} }) };
ctx.window = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(process.argv[1], 'utf8'), ctx, { filename: 'inputs.js' });
let s = '';
process.stdin.on('data', (d) => (s += d)).on('end', () => process.stdout.write(JSON.stringify(JSON.parse(s).map((x) => ctx.Inputs._projOf(x)))));
"""

DOC = {
    "canvas": {"width": 3840, "height": 1080},
    "outputs": [{"id": "out-a", "name": "Left", "width": 1920, "height": 1080}],
    "sources": [{"id": "src-1", "name": "Intro", "kind": "media", "media": "m-1"}, {"id": "src-2", "kind": "color", "color": "#ff0000"}],
    "mappings": [
        {"id": "map-1", "name": "Wall", "surfaces": [{"id": "s-1", "name": "Wide", "visible": True}, {"id": "s-2", "name": "Logo", "visible": False}]},
        {"id": "map-2", "name": "Floor", "surfaces": [{"id": "s-3", "name": "Floor"}]},
    ],
    "scenes": [{"id": "sc-1", "name": "Open", "mapping": "map-1", "assign": {"s-1": "src-1"}, "fade": 2},
               {"id": "sc-2", "name": "Dark", "mapping": "map-2", "assign": {}}],
    "active": "map-2",
}
WANT = {
    "sources": [{"id": "src-1", "name": "Intro"}, {"id": "src-2", "name": "src-2"}],
    "mappings": [
        {"id": "map-1", "name": "Wall", "surfaces": [{"id": "s-1", "name": "Wide", "visible": True}, {"id": "s-2", "name": "Logo", "visible": False}]},
        {"id": "map-2", "name": "Floor", "surfaces": [{"id": "s-3", "name": "Floor", "visible": True}]},
    ],
    "scenes": [{"id": "sc-1", "name": "Open", "mapping": "map-1", "fade": 2}, {"id": "sc-2", "name": "Dark", "mapping": "map-2", "fade": None}],
    "active": "map-2",
}


def proj_of(values):
    node = shutil.which("node")
    if not node:
        return None
    r = subprocess.run([node, "-e", HARNESS, INPUTS], input=json.dumps(values), capture_output=True, text=True, timeout=30, encoding="utf-8")
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


def test_unwraps_the_answer():
    """The round 1 blocker: GET .../projection answers {projection, rev}; the scenes, surfaces and feeds are inside."""
    got = proj_of([{"projection": DOC, "rev": 7}])
    if got is None:
        print("        (no node.js: skipped)")
        return
    assert got[0] == WANT, got[0]


def test_load_uses_it():
    """loadProjection reads the answer through projOf (the blocker was reading d.surfaces of the wrapped answer)."""
    src = open(INPUTS, encoding="utf-8").read()
    body = src.split("async function loadProjection()")[1].split("\n  }\n")[0]
    assert "P.data = projOf(d);" in body, body


def test_bare_section_reads_the_same():
    got = proj_of([DOC])
    if got is None:
        return
    assert got[0] == WANT, got[0]


def test_empty_and_hostile_answers():
    got = proj_of([None, {}, {"projection": None, "rev": 1}, {"projection": {"mappings": "x", "scenes": [1, None, {"id": ""}, {"name": "no id"}],
                                                                             "sources": [{"id": 5}], "active": "nope"}}])
    if got is None:
        return
    empty = {"sources": [], "mappings": [], "scenes": [], "active": None}
    for g in got:
        assert g == empty, g


def test_active_falls_back_to_the_first_mapping():
    d = dict(DOC, active="gone")
    got = proj_of([{"projection": d, "rev": 1}])
    if got is None:
        return
    assert got[0]["active"] == "map-1", got[0]


def test_first_build_file_reads_as_one_mapping():
    got = proj_of([{"projection": {"surfaces": [{"id": "s-1", "name": "A"}], "sources": []}, "rev": 1}])
    if got is None:
        return
    assert got[0]["mappings"] == [{"id": "", "name": "", "surfaces": [{"id": "s-1", "name": "A", "visible": True}]}], got[0]


if __name__ == "__main__":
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
