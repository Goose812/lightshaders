// Measuring a venue's delays by tapping (web/venue.js, Logic): made-up delays are found, and bad tapping is refused.   node tests/delays.js
'use strict';
const path = require('path'), assert = require('assert');
const V = require(path.join(__dirname, '..', 'web', 'venue.js'));
let failed = 0;
const test = (name, f) => { try { f(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + e.message); } };
let seed = 1;
const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
// 20 taps `late` s after the beats, scattered by `s`; the first four as someone finding the beat
const tapping = (late, s, t0 = 1000) => Array.from({ length: 20 }, (_, i) => t0 + i * V.BEAT + late + s * gauss() + (i < 4 ? 0.12 * (rnd() - 0.5) : 0));

test('made-up delays from -50 to 430 ms, scattered by 20 ms with two stray taps, are found; 1 try in 100 may be refused', () => {
  const off = [];
  let no = 0;
  for (let ms = -50; ms <= 430; ms += 10) for (let k = 0; k < 20; k++) {
    const taps = tapping(ms / 1000, 0.02);
    taps[7] += 0.21; taps[13] -= 0.17;
    const r = V.fit(taps, 1000);
    if (r.ok) off.push(r.late * 1000 - ms); else no++;
  }
  const worst = Math.max(...off.map(Math.abs)), mean = off.reduce((a, b) => a + b, 0) / off.length;
  console.log(`     worst ${worst.toFixed(1)} ms, on average ${mean.toFixed(2)} ms, ${no} of ${off.length + no} refused`);
  assert(no <= (off.length + no) / 100, no + ' refused');
  assert(worst < 25 && Math.abs(mean) < 1, `${worst} ${mean}`);
  assert(off.filter((e) => Math.abs(e) > 15).length < off.length * 0.01);
});
test('what would be well before the beat is refused: nothing comes before it is sent', () => {
  for (const late of [-0.14, -0.1, 0.48, 0.5]) assert.strictEqual(V.fit(tapping(late, 0.005), 1000).why, 'range', late);
});
test('exact taps give the exact delay, and a beat left out changes nothing', () => {
  for (const ms of [-149, -60, 0, 33, 200, 449]) {
    const taps = Array.from({ length: 24 }, (_, i) => 5 + i * V.BEAT + ms / 1000);
    assert(Math.abs(V.fit(taps, 5).late * 1000 - ms) < 0.01, ms);
    assert(Math.abs(V.fit(taps.filter((_, i) => i !== 9 && i !== 10), 5).late * 1000 - ms) < 0.01, ms);
  }
});
test('random tapping, another tempo and too few taps are refused', () => {
  let let_in = 0;
  for (let k = 0; k < 500; k++) { let t = 3; if (V.fit(Array.from({ length: 20 }, () => (t += 0.3 + 0.6 * rnd())), 0).ok) let_in++; }
  assert(let_in <= 1, let_in + ' of 500');
  assert.strictEqual(V.fit(Array.from({ length: 20 }, (_, i) => i * 0.5), 0).why, 'uneven');
  assert.strictEqual(V.fit(tapping(0.1, 0.01).slice(0, 19), 1000).why, 'few');
  assert.strictEqual(V.fit([], 0).why, 'few');
  assert.strictEqual(V.fit(Array(20).fill(NaN), 0).why, 'few');
});
test('a person who taps 40 ms early both times gets the right difference', () => {
  const a = V.fit(tapping(0.03 - 0.04, 0.012), 1000), b = V.fit(tapping(0.15 - 0.04, 0.012), 1000);
  assert(Math.abs((b.late - a.late) * 1000 - 120) < 12);
});
test('the other clock is read from the quickest answer', () => {
  const asked = [{ sent: 1, got: 1.2, now: 501.19 }, { sent: 2, got: 2.004, now: 502.002 }, { sent: 3, got: 3.05, now: 503.001 }];
  const r = V.clockOffset(asked);
  assert(Math.abs(r.offset - 500) < 1e-9 && Math.abs(r.error - 0.002) < 1e-9);
  assert.strictEqual(V.clockOffset([]), null);
});
process.exit(failed ? 1 : 0);
