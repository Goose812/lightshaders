/* Tests for web/stage3d.js: the people, the decor and the heads' swing in the 3D view.   node tests/stage3d.js */
'use strict';
const assert = require('assert'), path = require('path');
const S = require(path.join(__dirname, '..', 'web', 'stage3d.js'));

let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok    ' + name); };
const light = (x, y, z) => ({ p: [x, y, z], light: true }), led = (x, y, z) => ({ p: [x, y, z], light: false });
const FLOOR = 5;
// a stage: lights on a truss 4 m up at the back, two towers, four on the floor, and an LED strip along the edge
const STAGE = [...Array.from({ length: 10 }, (_, i) => light(1 + i, -1, 1)), ...[0.5, 11].flatMap((x) => [-1.5, -2.5, -3.5].map((y) => light(x, y, 2))), ...[3, 5, 7, 9].map((x) => light(x, -4.8, 2)),
  ...Array.from({ length: 40 }, (_, i) => led(1 + i / 4, -4.9, 3))];
const FULL = [];                                        // a rig that fills its room: posts all over it, and strips under the ceiling
for (let x = 0; x <= 12; x += 3) for (let z = 0; z <= 10; z += 2.5) FULL.push(light(x, -4.7, z), led(x + 1, -0.1, z));
const pieces = (f) => Array.from({ length: f.length / S.SIZE }, (_, i) => Array.from(f.subarray(i * S.SIZE, (i + 1) * S.SIZE)));
const BEATS = [0, 0.13, 0.5, 0.77, 1, 1.5, 2.25, 31.4];

// how near two rounded pieces come to each other, looked at in steps along both
function gap(a, b) {
  const far = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) - Math.hypot(a[4] - a[0], a[5] - a[1], a[6] - a[2]) - Math.hypot(b[4] - b[0], b[5] - b[1], b[6] - b[2]) - a[3] - a[7] - b[3] - b[7];
  if (far > 0) return far;                              // (at least so far: no need to look closer)
  let least = Infinity;
  for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
    const at = (q, t) => [0, 1, 2, 3].map((k) => q[k] + (q[k + 4] - q[k]) * t), p = at(a, i / 4), q = at(b, j / 4);
    least = Math.min(least, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) - p[3] - q[3]);
  }
  return least;
}

test('they stand in front of the rig, a few or a crowd, the same every time', () => {
  for (const size of [null, [12, 16]]) for (const many of [7, 48]) {
    const who = S.place(many, STAGE, FLOOR, size);
    assert.strictEqual(who.length, many);
    who.forEach((p) => { assert.ok(p.z >= 3 + 0.9, `${p.z} isn't in front`); if (size) assert.ok(p.x >= 0.4 && p.x <= 11.6 && p.z <= 15.6); });
    assert.deepStrictEqual(S.place(many, STAGE, FLOOR, size), who);
    who.forEach((p) => assert.ok(Math.cos(p.turn) > 0.5, 'looks away'));
  }
});

test('never in a light, a strip, a truss between low lights, or each other', () => {
  for (const [rig, size] of [[STAGE, null], [STAGE, [12, 16]], [STAGE, [12, 4]], [FULL, [12.5, 10.5]], [FULL, null], [[light(3, -0.2, 2)], [6, 4]]]) {
    const who = S.place(48, rig, FLOOR, size);
    assert.ok(who.length > 3, `only ${who.length}`);
    for (const beat of BEATS) {
      const all = pieces(S.figures(who, beat, FLOOR)), of = who.map((_, i) => all.filter((q) => q[8] === i));
      const solid = rig.map((s) => [...s.p, 0.15, ...s.p, 0.15]);
      all.forEach((q) => solid.forEach((s) => assert.ok(gap(q, s) > 0, `in a light at ${s}`)));
      who.forEach((a, i) => who.slice(i + 1).forEach((b, j) => {
        const d = Math.hypot(a.x - b.x, a.z - b.z);
        assert.ok(d > 0.6, `${d} m apart`);
        if (d < 1) of[i].forEach((p) => of[i + 1 + j].forEach((q) => assert.ok(gap(p, q) > 0, 'in each other')));
      }));
    }
  }
  const pair = [light(2, -4.5, 3), light(4.4, -4.5, 3)];                // (a bar between two low lights)
  S.place(48, pair, FLOOR, [6, 4.6]).forEach((p) => assert.ok(Math.abs(p.z - 3) > 0.5 || p.x < 1.5 || p.x > 4.9, 'in the bar'));
});

test('a room with a stage and only high lights has people too', () => {
  const high = [2, 4, 6, 8].map((x) => ({ p: [x, -0.7, 2.5], light: true })), stage = { kind: 'box', at: [5, 1], size: [6, 2, 0.4], look: 'stage' };
  const who = S.place(47, high, 3.6, [10, 8], [stage]);
  assert.ok(who.length > 20, `${who.length} people`); who.forEach((p) => assert.ok(p.z > 2 + S.CLEAR - 0.01));
});
// the made-up club's kind of room: a stage with a desk and a DJ, a turned loudspeaker, a bar, truss, walls
const THINGS = [{ kind: 'walls' }, { kind: 'box', at: [5, 1.2], size: [5.8, 2, 0.4], look: 'stage' }, { kind: 'box', at: [5, 1.55], size: [2.4, 0.7, 0.95], up: 0.4, look: 'desk' },
  { kind: 'box', at: [5, 1.55], size: [0.32, 0.4, 0.1], up: 1.35, look: 'decks' }, { kind: 'person', at: [5, 0.95], up: 0.4 }, { kind: 'box', at: [2, 5], size: [1.6, 0.8, 1.5], turn: 40, look: 'speaker' },
  { kind: 'box', at: [8.75, 6.2], size: [0.5, 2.6, 1.08], look: 'wood' }, { kind: 'box', at: [6, 6], size: [1, 1, 0.4], up: 3.1 }, { kind: 'truss', a: [1.4, 2.5, 0.4], b: [8.6, 2.5, 0.4] }];
const CLUB = [light(2, -0.7, 2.5), light(8, -0.7, 2.5), light(2, -0.7, 5.3), light(8, -0.7, 5.3), light(0.5, -3.5, 4)], H = 3.6;
test('nobody stands in the scenery, and they look at whoever plays there', () => {
  const who = S.place(47, CLUB, H, [10, 8], THINGS), dj = S.onStage(THINGS);
  assert.ok(who.length > 20, `only ${who.length}`);
  assert.deepStrictEqual(S.place(47, CLUB, H, [10, 8], THINGS), who);
  const inside = (x, z, t, m) => { const a = (t.turn || 0) * Math.PI / 180, dx = x - t.at[0], dz = z - t.at[1]; return Math.abs(dx * Math.cos(a) + dz * Math.sin(a)) < t.size[0] / 2 + m && Math.abs(dz * Math.cos(a) - dx * Math.sin(a)) < t.size[1] / 2 + m; };
  who.forEach((p) => {
    THINGS.filter((t) => t.kind === 'box' && !(t.up > 2)).forEach((t) => assert.ok(!inside(p.x, p.z, t, 0.2), `${p.x}, ${p.z} in ${t.look}`));
    assert.ok(p.z > 2.2, 'behind the stage');
  });
  assert.ok(who.some((p) => inside(p.x, p.z, THINGS[7], 0.4)), 'nobody under what hangs high');
  assert.strictEqual(dj.length, 1);
  const f = pieces(S.figures(dj, 0, H)), low = Math.min(...f.map((q) => Math.min(q[1] - q[3], q[5] - q[7])));
  assert.ok(Math.abs(low - (0.4 - H)) < 0.12, `feet at ${low + H}`);                       // (on the stage)
  assert.ok(Math.cos(dj[0].turn) < -0.99, 'turned from the floor');                        // (people's own turn: 0 looks at the stage)
  assert.deepStrictEqual(S.onStage(null), []); assert.deepStrictEqual(S.place(7, STAGE, FLOOR, null, null), S.place(7, STAGE, FLOOR, null));
});
test('a strip lights the scenery by thirds, however many LEDs it has', () => {
  for (const leds of [30, 96, 300]) {
    const k = Math.max(2, Math.round(leds / 2)), s = Float32Array.from({ length: k * 4 }, (_, i) => (i % 4 === 0 ? 3 * (i >> 2) / (k - 1) : 0));       // 3 m along x
    const c = Uint8Array.from({ length: 120 * 4 }, (_, i) => (i % 4 === Math.floor((i >> 2) / 40) ? 255 : 0));                                // red, green, blue
    const t = S.thirds(s, c, 2.2);
    assert.strictEqual(t.length, 3);
    t.forEach((r, i) => { assert.ok(Math.abs(r.at[0] - (i + 0.5)) < 0.12, `${leds}: ${r.at}`); assert.ok(Math.abs(r.long - 1) < 0.2); assert.deepStrictEqual(r.rgb, [0, 1, 2].map((x) => +(x === i))); });
  }
  assert.strictEqual(S.thirds(new Float32Array(4), new Uint8Array(480), 1).length, 0);
});
test('scenery: closed shapes with their faces out, where the layout has them', () => {
  const n = S.CORNER, corners = (v) => Array.from({ length: v.length / n }, (_, i) => Array.from(v.subarray(i * n, i * n + n)));
  for (const t of THINGS.filter((x) => x.kind !== 'person')) {
    const v = S.scenery([t], H, [10, 8]), c = corners(v);
    assert.ok(v.length && v.length % (3 * n) === 0 && v.every(Number.isFinite), t.kind);
    let volume = 0;
    for (let i = 0; i < c.length; i += 3) {
      const [a, b, d] = [c[i], c[i + 1], c[i + 2]], u = [0, 1, 2].map((k) => b[k] - a[k]), w = [0, 1, 2].map((k) => d[k] - a[k]);
      const x = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      assert.ok(x[0] * a[3] + x[1] * a[4] + x[2] * a[5] > 0, 'its normal is the other way'); assert.ok(Math.abs(Math.hypot(a[3], a[4], a[5]) - 1) < 1e-5);
      volume += (a[0] * x[0] + a[1] * x[1] + a[2] * x[2]) / 6;
    }
    if (t.kind === 'box') {
      assert.ok(Math.abs(volume - t.size[0] * t.size[1] * t.size[2]) < 1e-3, `${t.look}: ${volume}`);
      const ys = c.map((q) => q[1]); assert.ok(Math.abs(Math.min(...ys) - ((t.up || 0) - H)) < 1e-4 && Math.abs(Math.max(...ys) - ((t.up || 0) + t.size[2] - H)) < 1e-4);
    }
    if (t.kind === 'walls') c.forEach((q) => { assert.ok(q[3] * (5 - q[0]) + q[5] * (4 - q[2]) > 0, 'faces out'); assert.strictEqual(q[9], 1); });
    if (t.kind === 'truss') c.forEach((q) => assert.ok(Math.abs(q[1] + 0.4) < 0.2 && Math.abs(q[2] - 2.5) < 0.2 && q[0] > 1.3 && q[0] < 8.7));
  }
  assert.strictEqual(S.scenery(null, H, [10, 8]).length, 0); assert.strictEqual(S.scenery([{ kind: 'walls' }], H, null).length, 0);
  assert.strictEqual(S.scenery([{ kind: 'person', at: [1, 1] }, { kind: 'later' }], H, null).length, 0);
});

test('no room, no people', () => {
  assert.deepStrictEqual(S.place(48, [light(0.5, -1, 0.5)], FLOOR, [1, 1]), []);
  assert.deepStrictEqual(S.place(48, [], FLOOR, null), []); assert.deepStrictEqual(S.place(0, STAGE, FLOOR, null), []);
  assert.strictEqual(S.figures([], 1, FLOOR).length, 0);
});

test('they stand on the floor, as tall as people, and only move a little', () => {
  const who = S.place(48, STAGE, FLOOR, null), still = S.figures(who, 0, FLOOR);
  for (const beat of BEATS) {
    const f = S.figures(who, beat, FLOOR), all = pieces(f);
    assert.ok(f.every(Number.isFinite)); assert.strictEqual(all.length, 48 * S.PARTS);
    who.forEach((p, i) => {
      const mine = all.filter((q) => q[8] === i), low = Math.min(...mine.flatMap((q) => [q[1] - q[3], q[5] - q[7]])), head = mine[0][5] + mine[0][7];
      assert.ok(Math.abs(low + FLOOR) < 0.01, `feet at ${low + FLOOR}`); assert.ok(head + FLOOR > 1.45 && head + FLOOR < 2, `${head + FLOOR} m`);
    });
    f.forEach((v, i) => assert.ok(Math.abs(v - still[i]) < 0.25));
  }
  // the same after two beats; the feet never move
  const a = S.figures(who, 3.2, FLOOR), b = S.figures(who, 5.2, FLOOR);
  a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-4));
  const feet = (f) => pieces(f).filter((_, i) => i % S.PARTS === 7 || i % S.PARTS === 10);
  assert.deepStrictEqual(feet(a), feet(still));
});

test('a low room: nobody lifts their hands into the ceiling', () => {
  for (const floor of [2.3, 2.5, 2.75]) for (const beat of BEATS) pieces(S.figures(S.place(48, [light(2, -0.1, 0)], floor, null), beat, floor)).forEach((q) => assert.ok(Math.max(q[1] + q[3], q[5] + q[7]) < 0));
});

test('a beam lights those it hits, from where it comes', () => {
  const who = [{ x: 0, z: 0, tall: 1.75 }, { x: 5, z: 0, tall: 1.75 }], down = { at: [0, 0, 0], dir: [0, -1, 0], k: 0.1, r: 0.05, rgb: [1, 0, 0] };
  const v = S.lit(who, [down], FLOOR);
  assert.ok(v[0] > 20 * v[8] && v[8] > 0); assert.strictEqual(v[1], 0); assert.ok(v[5] > 0.99);
  assert.ok(v[12] < -0.5 && Math.abs(Math.hypot(v[12], v[13], v[14]) - 1) < 1e-5);
  assert.deepStrictEqual(Array.from(S.lit(who, [{ ...down, rgb: [0, 0, 0] }], FLOOR)).slice(0, 8), [0, 0, 0, 0, 0, 1, 0, 0]);
  assert.ok(S.lit(who, [{ ...down, dir: [0, 1, 0] }], FLOOR)[0] < v[0] / 20);        // (it shines the other way)
});

test('the decor lies on the floor and the walls, inside the room', () => {
  for (const [w, d, h] of [[12, 16, 5], [6, 4, 2.4], [1, 1, 2], [60, 40, 12]]) {
    const v = S.decor(STAGE, h, [w, d]), rows = Array.from({ length: v.length / 11 }, (_, i) => Array.from(v.subarray(i * 11, i * 11 + 11)));
    assert.ok(rows.length >= 4 && rows.length < 300);
    let floor = 0;
    rows.forEach((r) => {
      assert.ok(r.every(Number.isFinite) && r[9] < 4 && r[10] < 4);
      for (const a of [-1, 1]) for (const b of [-1, 1]) {
        const p = [0, 1, 2].map((c) => r[c] + a * r[3 + c] + b * r[6 + c]);
        assert.ok(p[0] > -1e-3 && p[0] < w + 1e-3 && p[2] > -1e-3 && p[2] < d + 1e-3 && p[1] < 1e-3 && p[1] > -h - 1e-3, `${p} in ${[w, d, h]}`);
      }
      const [, , , a, b, c, d2, e, f] = r, n = [b * f - c * e, c * d2 - a * f, a * e - b * d2], mid = [w / 2, -h / 2, d / 2];
      assert.ok(n.reduce((s, v, i) => s + v * (mid[i] - r[i]), 0) > 0, 'faces out');
      if (Math.abs(r[4]) + Math.abs(r[7]) < 1e-9) floor++; else assert.ok(Math.min(r[0], r[2], w - r[0]) < 0.02);
    });
    assert.ok(floor && floor < rows.length);
  }
  assert.strictEqual(S.decor([], 5, null).length, 0); assert.ok(S.decor(STAGE, 5, null).length > 0);
});

test('blue makes it glow, white a little, red not at all', () => {
  assert.strictEqual(S.uv([0, 0, 1]), 1); assert.strictEqual(S.uv([1, 0, 0]), 0); assert.strictEqual(S.uv([0, 0, 0]), 0);
  assert.ok(Math.abs(S.uv([1, 1, 1]) - 1 / 3) < 1e-9); assert.ok(S.uv([0.5, 0, 1]) > 0.6);
});

function run(goal, top, fps, keen, from = 0) {
  let at = from, v = 0, t = 0, fastest = 0, jerk = 0, past = 0;
  while (t < 30 && !(at === goal && v === 0)) {
    const was = v;
    [at, v] = S.swing(at, v, goal, top, 1 / fps, keen);
    t += 1 / fps; fastest = Math.max(fastest, Math.abs(v)); jerk = Math.max(jerk, Math.abs(v - was) * fps); past = Math.max(past, (at - goal) * Math.sign(goal - from));
  }
  return { t, fastest, jerk, past };
}
test('a head swings no faster than it can, starts and stops, and never past its place', () => {
  for (const [goal, top] of [[180, 250], [-400, 300], [90, 60], [5, 250], [0.5, 100]]) for (const fps of [10, 24, 30, 60, 144]) for (const keen of [16, 30]) {
    const r = run(goal, top, fps, keen), least = Math.abs(goal) / top;
    assert.ok(r.fastest <= top + 1e-9 && r.jerk <= top / S.RAMP + 1e-6, `${JSON.stringify(r)}`); assert.ok(r.past < 0.05, `past by ${r.past}`);
    assert.ok(r.t >= least && r.t < least + 1.1, `${goal} at ${top}: ${r.t} s`);
  }
  assert.ok(Math.abs(run(180, 250, 60, 16).t - (180 / 250 + S.RAMP)) < 0.35);
});
test('the same swing at any frame rate, and the same every time', () => {
  const at = (fps) => { let p = [0, 0]; for (let i = 0; i < fps * 0.5; i++) p = S.swing(p[0], p[1], 180, 250, 1 / fps, 30); return p[0]; };
  assert.ok(Math.abs(at(30) - at(60)) < 1e-6); assert.ok(Math.abs(at(24) - at(60)) < 1); assert.strictEqual(at(30), at(30));
  assert.deepStrictEqual(S.swing(3, 5, 90, 100, 0, 16), [3, 5]);
});
test('a new place in the middle of a swing: it slows down first and turns back', () => {
  let p = [0, 0];
  for (let i = 0; i < 24; i++) p = S.swing(p[0], p[1], 300, 250, 1 / 60, 16);
  const was = p; assert.ok(was[1] > 200);
  p = S.swing(p[0], p[1], 0, 250, 1 / 60, 16); assert.ok(p[1] > 150 && p[0] > was[0]);
  for (let i = 0; i < 300; i++) p = S.swing(p[0], p[1], 0, 250, 1 / 60, 16);
  assert.deepStrictEqual(p, [0, 0]);
});

test('the beat: its own, then the one that is heard, never backwards', () => {
  const b = new S.Beat(); assert.ok(Math.abs(b.at(60) - 110) < 1e-9);
  let last = b.at(60);
  for (let i = 0; i < 100; i++) { const t = 60 + i / 10; b.hear(128, (t * 128 / 60 + 0.4) % 1, t); assert.ok(b.at(t) >= last - 1e-9); last = b.at(t); }
  const off = b.at(70) - (70 * 128 / 60 + 0.4); assert.ok(Math.abs(off - Math.round(off)) < 0.01);
  const was = b.at(80); b.hear(null, 0, 80); b.hear(0, 0.5, 80); b.hear(120, NaN, 80); assert.strictEqual(b.at(80), was);
});

console.log(`\n${n}/${n} passed`);
