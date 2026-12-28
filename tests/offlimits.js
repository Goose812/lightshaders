// Setup > Off limits (web/offlimits.js) and the areas in 3D (web/view3d.js) without a page. Run by tests/test_offlimits.py,
// which gives it a file of areas and what the server says of them.   node tests/offlimits.js [cases.json]
const fs = require('fs'), path = require('path');
const web = (f) => fs.readFileSync(path.join(__dirname, '..', 'web', f), 'utf8');
const F = require(path.join(__dirname, '..', 'web', 'offlimits.js'));
let failed = 0;
const eq = (name, a, b) => { const x = JSON.stringify(a), y = JSON.stringify(b); if (x === y) console.log('ok    ' + name); else { failed++; console.log('FAIL  ' + name + ': ' + x + ' instead of ' + y); } };

const sq = [[0, 0], [2, 0], [2, 2], [0, 2]], bow = [[0, 0], [2, 2], [2, 0], [0, 2]], ell = [[0, 0], [4, 0], [4, 1], [1, 1], [1, 3], [0, 3]];
const area = (o) => Object.assign({ id: 'a', name: 'A', points: sq, from: 0, to: 2.2, unplaced: false }, o);
eq('a good area has nothing wrong', F.wrong(area()), {});
eq('sides that cross, and which', [F.wrong(area({ points: bow })), F.crossing(bow)], [{ points: 'bad_cross' }, [0, 2]]);
eq('a corner on another side is a touch', F.outline([[0, 0], [4, 0], [4, 2], [2, 0], [0, 2]]), 'bad_cross');
eq('two corners in one place, a sliver', [F.outline([[0, 0], [0, 0], [1, 1]]), F.outline([[0, 0], [1, 0], [0, 0.01]])], ['bad_same', 'bad_small']);
eq('name and heights', F.wrong(area({ name: '  ', from: 2, to: 2.04 })), { name: 'name_needed', to: 'bad_order' });
eq('5 cm is enough, also in floating point', [[0.1, 0.15], [2.2, 2.25], [0.7, 0.75]].map(([a, b]) => F.wrong(area({ from: a, to: b }))), [{}, {}, {}]);
eq('heights below the floor', F.wrong(area({ from: -1, to: 101 })), { from: 'bad_height', to: 'bad_height' });
eq('as it is sent', F.clean([area({ name: ' Front   rows ', points: [[0.12345, -0.00001], [1, 0], [1, 1]] }), area({ unplaced: true })]),
  [{ id: 'a', name: 'Front rows', points: [[0.123, 0], [1, 0], [1, 1]], from: 0, to: 2.2 }, { id: 'a', name: 'A', points: sq, from: 0, to: 2.2, unplaced: true }]);
eq('inside', [[0.5, 2], [3, 0.5], [3, 2], [-1, 1]].map((q) => F.inside(ell, q)), [true, true, false, false]);
eq('the side under the pointer', [F.side(sq, [1.5, 0.1]).i, F.side(sq, [1.5, 0.1]).at, F.side(sq, [-3, 1]).i], [0, [1.5, 0], 3]);
eq('a new corner: on the grid along a level side, on the line of a slanted one', [F.onSide(sq, 1, [2, 0.987], 0.1), F.onSide([[0, 0], [3, 1], [0, 2]], 0, [1.5, 0.5], 0.4), F.onSide(sq, 1, [2, 0.987], 0)], [[2, 1], [1.5, 0.5], [2, 0.987]]);
eq('the longest side and its middle', [F.longest(ell), F.middle(ell, 0), F.longest(sq)], [0, [2, 0], 0]);
eq('a new area: 2 x 2 m on the grid', F.square([3.03, 1.98], 0.1), [[2, 1], [4, 1], [4, 3], [2, 3]]);
const o = { step: 0.1, near: 0.08, walls: [[0, 6], [0, 4]], corners: [[3.33, 3.33]] };
eq('snapping: the grid, a wall, another corner, off', [F.snap([1.04, 2.27], o), F.snap([5.95, 1.01], o), F.snap([3.3, 3.29], o), F.snap([1.0444, 2.2777], { step: 0, near: -1 })],
  [[1, 2.3], [6, 1], [3.33, 3.33], [1.044, 2.278]]);
eq('a whole area keeps its shape, and stops at a wall', [F.moved(sq, F.shift(sq, [0.52, 1.95], o)), F.moved(sq, F.shift(sq, [3.97, 0.03], o))].map((p) => [p[0], p[2]]), [[[0.5, 2], [2.5, 4]], [[4, 0], [6, 2]]]);
eq('never further than the server takes', F.moved([[999, 0]], [50, -2000]), [[1000, -1000]]);
eq('every text in both languages, with the same places to fill in', Object.keys({ ...F.STR.en, ...F.STR.sv }).filter((k) => {
  const f = (s) => [...new Set(String(s).match(/\{\w+\}/g) || [])].sort().join();
  return !F.STR.en[k] || !F.STR.sv[k] || f(F.STR.en[k]) !== f(F.STR.sv[k]);
}), []);

// the faces in 3D: as many triangles as an outline needs, together its size
const src = web('view3d.js').replace(/\r/g, ''), at = src.indexOf('  function triangles(ps) {');
const triangles = new Function(src.slice(at, src.indexOf('\n  }\n', at) + 4) + '\nreturn triangles;')();
const total = (ps) => triangles(ps).reduce((s, t) => s + Math.abs(F.size(t.map((i) => ps[i]))), 0);
const near = (ps) => Math.abs(total(ps) - Math.abs(F.size(ps))) < 1e-6;
eq('triangles: square, L, both ways round, corners in line', [sq, ell, ell.slice().reverse(), [[0, 0], [1, 0], [2, 0], [2, 2], [0, 2], [0, 1]]].map(near), [true, true, true, true]);
eq('no endless loop for crossing sides', Array.isArray(triangles(bow)), true);

if (process.argv[2]) {
  const cases = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  const off = cases.filter((c) => (Object.keys(F.wrong(Object.assign({ unplaced: false }, c.area))).length === 0) !== c.ok);
  eq('the page and limits.py agree about ' + cases.length + ' areas', off.slice(0, 3), []);
  eq('... and there were enough of both kinds', [cases.filter((c) => c.ok).length > 100, cases.filter((c) => !c.ok).length > 100], [true, true]);
  eq('... whose good ones are filled whole', cases.filter((c) => c.ok && !near(c.area.points)).slice(0, 2), []);
}
console.log(failed ? failed + ' failed' : 'all passed');
process.exit(failed ? 1 : 0);
