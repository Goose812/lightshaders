// Undo in Mapping after someone else saved: rebase() of web/mapping.js, run as it is in the page. node tests/mapping_undo.js
const fs = require('fs'), path = require('path');
const src = fs.readFileSync(process.argv[2] || path.join(__dirname, '..', 'web', 'mapping.js'), 'utf8').replace(/\r/g, '');
const from = src.indexOf('  const roomSig ='), to = src.indexOf('  function load(', from);
if (from < 0 || to < 0) throw new Error('rebase() not found in mapping.js');
const make = new Function('M', 'E', 'drag3', 'entrySig', src.slice(from, to) + '; return rebase;');
const rebase = (M, E, drag3, was, now, roomWas, room) => make(M, E, drag3, JSON.stringify)(was, now, roomWas || null, room || null);
const A = { x: 1 }, A2 = { x: 2 }, B1 = { b: 1 }, B9 = { b: 9 }, C = { c: 1 };
let bad = 0;
const test = (name, ok) => { console.log((ok ? 'ok    ' : 'FAIL  ') + name); if (!ok) bad++; };
{
  const M = { undo: [{ entries: { A: A2, B: B1 } }], redo: [] };
  rebase(M, {}, null, { A, B: B1 }, { A: { x: 7 }, B: B9 });
  test("what someone else moved follows in every step", M.undo[0].entries.B === B9);
  test("a strip this page had moved keeps this page's value", M.undo[0].entries.A === A2);
}
{
  const E = { editSnap: { entries: { A, B: B1 } }, drag: { snap: { entries: { A, B: B1 } } } }, d3 = { snap: { entries: { A, B: B1 } } };
  rebase({ undo: [], redo: [] }, E, d3, { A, B: B1 }, { A, B: B9 });
  test('so do an open field, a drag and a drag in 3D', [E.editSnap, E.drag.snap, d3.snap].every((s) => s.entries.B === B9 && s.entries.A === A));
}
{
  const M = { undo: [{ entries: { A } }], redo: [{ entries: { A } }] };
  rebase(M, {}, null, { A }, { A, C });
  test('a strip added later is in every step', M.undo[0].entries.C === C && M.redo[0].entries.C === C);
}
{
  const M = { undo: [{ entries: { A }, room: { h: 3 } }], redo: [] }, room = { h: 4 };
  rebase(M, {}, null, { A }, { A }, { h: 3 }, room);
  test("someone else's room follows", M.undo[0].room === room);
}
{
  const M = { undo: [{ entries: { A, B: B1 }, room: { h: 3 } }], redo: [], sent: { entries: { A: A2, B: B1 }, room: { h: 4 } } };
  rebase(M, {}, null, { A, B: B1 }, { A: { x: 2 }, B: B9 }, { h: 3 }, { h: 4 });
  test("this page's own save, read back before its answer, leaves Undo as it was", M.undo[0].entries.A === A && M.undo[0].room.h === 3);
  test("someone else's change in the same answer still follows", M.undo[0].entries.B === B9);
}
// Undo names the strip it changed, also after a reload that made new objects of the untouched ones (stepTo())
{
  const a = src.indexOf('  function stepTo('), b = src.indexOf('  function undo()', a);
  if (a < 0 || b < 0) throw new Error('stepTo() not found in mapping.js');
  const tubes = [{ key: 'A', label: 'Spot 1' }, { key: 'B', label: 'Wash 3' }];
  const run = (now, was, sel) => {
    const M = { tubes, entries: now, room: { h: 3 }, undo: [{ entries: was, room: { h: 3 } }], redo: [] }, E = { sel }, out = { toast: '' };
    const f = new Function('M', 'E', 'entrySig', 'roomSig', 'NONE', 'canMove', 'snapshot', 'restore', 'select', 'tubeOf', 'host', 'T', 'say', 'describeSel', src.slice(a, b) + '; return stepTo;')(
      M, E, JSON.stringify, JSON.stringify, null, () => true, () => ({ entries: M.entries, room: M.room }), () => {}, (k) => { E.sel = k; }, (k) => tubes.find((t) => t.key === k),
      { toast: (s) => { out.toast = s; } }, (k, o) => (o ? k + ':' + o.what : k), () => {}, () => '');
    f(M.undo, M.redo, 'undone');
    return Object.assign(out, { sel: E.sel });
  };
  const r = run({ A: { x: 1 }, B: { b: 9 } }, { A: { x: 1 }, B: { b: 1 } }, 'A');
  test('undo selects and names only the strip it changed', r.sel === 'B' && r.toast === 'undone_what:Wash 3');
  const q = run({ A: { x: 2 }, B: { b: 1 } }, { A: { x: 1 }, B: { b: 1 } }, 'A');
  test('and stays quiet when that strip is the selected one', q.sel === 'A' && !q.toast);
}
process.exit(bad ? 1 : 0);
