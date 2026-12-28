// Live's Tap tempo (web/tap.js, Logic): what it says, and the clocks.   node tests/tap.js   (run by tests/test_tap.py)
'use strict';
const path = require('path'), assert = require('assert');
const L = require(path.join(__dirname, '..', 'web', 'tap.js'));
let failed = 0;
const test = (name, f) => { try { f(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + e.message); } };

test('the line under the button follows the taps, and stops promising when the time is out', () => {
  const s = (o) => Object.assign({ bpm: null, taps: 0, again: null }, o);
  assert.deepStrictEqual(L.hint(s({}), 0), ['start']);
  assert.deepStrictEqual(L.hint(s({ taps: 1 }), 0), ['more']);
  assert.deepStrictEqual(L.hint(s({ bpm: 120, taps: 8, again: 11 }), 2.4), ['again', { n: 8, s: 9 }]);
  for (const [again, since] of [[11, 11], [11, 60], [0, 0], [null, 0]]) assert.deepStrictEqual(L.hint(s({ bpm: 120, taps: 8, again }), since), ['tapped', { n: 8 }]);
});
test('what keeps a tempo of its own is told apart', () => {
  for (const s of [{ mode: 'weather' }, { mode: 'manual', manual: { scene: 'glow', audio: false } }]) assert(L.ownTempo(s), JSON.stringify(s));
  for (const s of [null, { mode: 'music' }, { mode: 'show' }, { mode: 'off' }, { mode: 'manual' }, { mode: 'manual', manual: { scene: 'graph', audio: false } }, { mode: 'manual', manual: { scene: 'glow', audio: true } }]) assert(!L.ownTempo(s), JSON.stringify(s));
});
test('the beat goes on between the messages', () => {
  assert(Math.abs(L.phase(0.9, 120, 0.1) - 0.1) < 1e-9 && Math.abs(L.phase(0.2, 60, 3.5) - 0.7) < 1e-9);
});
test('the clocks: the quickest answer counts', () => {
  const asked = [{ sent: 10, got: 10.4, now: 1000.35 }, { sent: 11, got: 11.004, now: 1001.002 }, { sent: 12, got: 12.09, now: 1002.0 }];
  assert(Math.abs(L.offset(asked) - 990) < 1e-9);
});
process.exit(failed ? 1 : 0);
