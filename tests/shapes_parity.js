// Parity of web/shapes.js with shapes.py.   node tests/shapes_parity.js
//
// tests/shapes_fixture.json is written by `python -s tests/test_shapes.py --write-fixture`. For every case the
// JS clean() must give the same cleaned shape, and length()/points() the same values to the fixture's
// tolerance; every shape in `bad` must be rejected with the same message. Exits 1 on any failure.
'use strict';

const fs = require('fs');
const path = require('path');
const Shapes = require(path.join(__dirname, '..', 'web', 'shapes.js'));

const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'shapes_fixture.json'), 'utf8'), (k, v) => {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const keys = Object.keys(v);
    if (keys.length === 1 && keys[0] === '$float') return Number({ nan: NaN, inf: Infinity, '-inf': -Infinity }[v.$float]);
  }
  return v;
});
const tol = fixture.tolerance;

let passed = 0;
const failures = [];
function check(name, fn) {
  try {
    const err = fn();
    if (err) failures.push(name + ': ' + err); else passed++;
  } catch (e) {
    failures.push(name + ': threw ' + (e && e.message));
  }
}

// deep equality of cleaned shapes (numbers to the tolerance, same keys)
function diff(a, b, where) {
  if (typeof a === 'number' && typeof b === 'number') {
    return Math.abs(a - b) <= tol ? null : where + ': ' + a + ' != ' + b;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return where + ': array shape differs';
    for (let i = 0; i < a.length; i++) { const d = diff(a[i], b[i], where + '[' + i + ']'); if (d) return d; }
    return null;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
    if (ka.join() !== kb.join()) return where + ': keys ' + ka.join() + ' != ' + kb.join();
    for (const k of ka) { const d = diff(a[k], b[k], where + '.' + k); if (d) return d; }
    return null;
  }
  return a === b ? null : where + ': ' + JSON.stringify(a) + ' != ' + JSON.stringify(b);
}

for (const c of fixture.cases) {
  check('case "' + c.name + '"', () => {
    const cleaned = Shapes.clean(c.shape);
    const d = diff(cleaned, c.clean, 'clean');
    if (d) return d;
    const again = diff(Shapes.clean(cleaned), cleaned, 'clean twice');
    if (again) return again;
    const L = Shapes.length(cleaned);
    if (!(Math.abs(L - c.length) <= tol)) return 'length ' + L + ' != ' + c.length;
    const pts = Shapes.points(cleaned, c.n);
    if (!Array.isArray(pts) || pts.length !== c.n) return 'points: got ' + (pts && pts.length) + ' rows, want ' + c.n;
    let worst = 0;
    for (let i = 0; i < c.n; i++) {
      if (!Array.isArray(pts[i]) || pts[i].length !== 3) return 'points[' + i + '] is not [x, y, z]';
      for (let j = 0; j < 3; j++) worst = Math.max(worst, Math.abs(pts[i][j] - c.points[i][j]));
    }
    return worst <= tol && Number.isFinite(worst) ? null : 'points differ by ' + worst;
  });
}

for (const b of fixture.bad) {
  check('bad "' + b.name + '"', () => {
    let msg = null;
    try { Shapes.clean(b.shape); } catch (e) { msg = e.message; }
    if (msg === null) return 'accepted';
    return msg === b.error ? null : 'message "' + msg + '", want "' + b.error + '"';
  });
}

// adjustments of scanned tubes: the same cleaned value, the same positions, the same messages; unadjusted() undoes it
for (const a of fixture.adjust || []) {
  check('adjust "' + a.name + '"', () => {
    const c = Shapes.cleanAdjust(a.adjust);
    const d = diff(c, a.clean, 'cleanAdjust');
    if (d) return d;
    const pts = Shapes.adjusted(a.xyz, c);
    let worst = 0;
    for (let i = 0; i < pts.length; i++) for (let j = 0; j < 3; j++) worst = Math.max(worst, Math.abs(pts[i][j] - a.points[i][j]));
    if (!(worst <= tol)) return 'points differ by ' + worst;
    const back = Shapes.unadjusted(pts, c);
    for (let i = 0; i < back.length; i++) for (let j = 0; j < 3; j++) worst = Math.max(worst, Math.abs(back[i][j] - a.xyz[i][j]));
    return worst <= tol ? null : 'unadjusted differs by ' + worst;
  });
}
for (const b of fixture.bad_adjust || []) {
  check('bad adjust "' + b.name + '"', () => {
    let msg = null;
    try { Shapes.cleanAdjust(b.adjust); } catch (e) { msg = e.message; }
    if (msg === null) return 'accepted';
    return msg === b.error ? null : 'message "' + msg + '", want "' + b.error + '"';
  });
}

const line = Shapes.clean({ kind: 'line', a: [0, 0, 0], b: [1, 0, 0] });
for (const n of [0, -1, 2001, 2.5, true, '3', null, undefined, NaN]) {
  check('points rejects n=' + String(n), () => {
    try { Shapes.points(line, n); } catch (e) {
      return e.message === 'LED count must be a whole number from 1 to 2000.' ? null : 'message "' + e.message + '"';
    }
    return 'accepted';
  });
}

const total = passed + failures.length;
for (const f of failures) console.log('FAIL  ' + f);
console.log(`shapes parity: ${passed}/${total} passed (${fixture.cases.length} cases, ${fixture.bad.length} bad shapes)`);
process.exit(failures.length ? 1 : 0);
