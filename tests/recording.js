// Timeline > Recordings (web/recording.js, its Logic).   node tests/recording.js
const path = require('path');
const assert = require('assert');
const L = require(path.join(__dirname, '..', 'web', 'recording.js'));

assert.deepStrictEqual([0, 59.6, 61, 3599, 3600, 7325].map(L.mmss), ['0:00', '1:00', '1:01', '59:59', '1:00:00', '2:02:05']);
assert.strictEqual(L.size(85769, false), '86\u00a0kB');
assert.strictEqual(L.size(3.44e6, true), '3,4\u00a0MB');
assert.strictEqual(L.size(4.2e9, false), '4.2\u00a0GB');
// the holds of a show, as film.py counts them
const cue = (at, hold) => ({ at, hold });
assert.strictEqual(L.holds({ cues: [] }), 0);
assert.strictEqual(L.holds({ cues: [cue(5, true), cue(5, true), cue(9, false), cue(12, true)] }), 2);
assert.strictEqual(L.holds({ cues: [cue(0, true), cue(0, false)] }), 0);
assert.strictEqual(L.holds({ cues: [cue(0, false), cue(0, true)] }), 1);
assert.strictEqual(L.holds({ cues: [cue(5, true)], timecode: { on: true } }), 0);
// what stands in the way of Play, the worst first
assert.strictEqual(L.problem({ fits: true }, true), null);
assert.strictEqual(L.problem({ fits: null }, true), null);
assert.strictEqual(L.problem({ fits: true, rule: 'calm' }, true), 'row_calm');
assert.strictEqual(L.problem({ fits: true, rule: 'calm' }, false), 'off_lights');
assert.strictEqual(L.problem({ fits: true }, false), 'off_lights');
assert.strictEqual(L.problem({ fits: false }, false), 'other');
assert.strictEqual(L.problem({ error: 'x', fits: null }, true), 'broken');
assert.strictEqual(L.refusal({ message: 'm', why: 'calm' }), 'calm');
assert.strictEqual(L.refusal('text'), null);
assert.strictEqual(L.refusal({ why: 'constructor' }), null);
assert.strictEqual(L.left(10, 100, 5000), null);
assert.strictEqual(L.left(100, 400, 5000), 15);
assert.strictEqual(L.fileName('A/B: "x"', '.lsrec'), 'A B x.lsrec');
assert.strictEqual(L.fileName('***', '.fseq'), 'recording.fseq');
console.log('ok   recording.js');
