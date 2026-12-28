/* Tests for web/fixture3d.js: where a fixture's beam goes, against trigonometry done by hand.   node tests/fixture3d_math.js */
'use strict';
const assert = require('assert');
const path = require('path');
const F = require(path.join(__dirname, '..', 'web', 'fixture3d.js'));

const near = (a, b, e = 1e-6, what = '') => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= e, `${what}: ${a} is not ${b}`));
const HEAD = { pan: null, tilt: null, beam: 15, lens: 0.05, soft: false, light: true };
const fx = (pan, tilt, more) => Object.assign({}, HEAD, { pan, tilt }, more);
const dir = (f, m) => F.pose(f, m, [0, 0, 0]).dir;
const S = Math.SQRT1_2;
let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok    ' + name); };

test('the mounting: down, level to the front, up', () => {
  const p = fx(0, 0);
  near(dir(p, {}), [0, 0, 1]); near(dir(p, null), [0, 0, 1]);
  near(dir(p, { tip: 90 }), [0, 1, 0]); near(dir(p, { tip: 180 }), [0, 0, -1]); near(dir(p, { tip: 45 }), [0, S, S]);
  // turned clockwise on the plan (x to y): a front towards +y goes to -x
  near(dir(p, { tip: 90, turn: 90 }), [-1, 0, 0]); near(dir(p, { tip: 90, turn: 180 }), [0, -1, 0]);
  near(dir(p, { tip: 90, turn: -90 }), [1, 0, 0]);
  near(dir(p, { spin: 77 }), [0, 0, 1]); near(dir(p, { spin: 77, tip: 90 }), [0, 1, 0]);
});

test('pan and tilt', () => {
  // tilt turns the beam away from the front (GDTF: about x, counter-clockwise seen from +x)
  near(dir(fx(0, 45), {}), [0, -S, S]); near(dir(fx(0, -45), {}), [0, S, S]); near(dir(fx(0, 90), {}), [0, -1, 0]);
  // pan, about z: counter-clockwise from above in the fixture's own space, so clockwise from -y on the plan's...
  near(dir(fx(180, 45), {}), [0, S, S]);
  near(dir(fx(90, 90), {}), [-1, 0, 0]);
  near(dir(fx(90, 0), {}), [0, 0, 1]);
  // a spin does the same as a pan of the opposite sign, and a turn too while it hangs
  for (const a of [30, 90, -120]) {
    near(dir(fx(0, 50), { spin: a }), dir(fx(-a, 50), {}), 1e-9, 'spin'); near(dir(fx(0, 50), { turn: a }), dir(fx(-a, 50), {}), 1e-9, 'turn');
  }
  // standing: tilt 0 is up, and pan turns about the vertical
  near(dir(fx(0, 0), { tip: 180 }), [0, 0, -1]);
  const q = dir(fx(90, 45), { tip: 180 }); assert.ok(Math.abs(q[2] + S) < 1e-9 && Math.abs(Math.abs(q[0]) - S) < 1e-9);
});

test('the floor, against trigonometry (within 1 cm)', () => {
  // hanging at z 0.5 over a floor at 5 m: the usual head's axes are 0.09 + 0.17 below its clamp and the lens 0.13 further
  const at = [2, 3, 0.5], H = 5, tiltZ = 0.5 + 0.26;
  let p = F.pose(fx(0, 0), {}, at), h = F.hit(p.lens, p.dir, H);
  near(h.p, [2, 3, 5]); assert.strictEqual(h.plane, 'floor'); near([h.d], [5 - tiltZ - 0.13]);
  p = F.pose(fx(0, 45), {}, at); h = F.hit(p.lens, p.dir, H);
  near(h.p, [2, 3 - (5 - tiltZ), 5], 0.01);
  p = F.pose(fx(90, 45), {}, at); h = F.hit(p.lens, p.dir, H);
  near(h.p, [2 - (5 - tiltZ), 3, 5], 0.01);
  p = F.pose(fx(90, 45), { turn: 90 }, at); h = F.hit(p.lens, p.dir, H);
  near(h.p, [2, 3 - (5 - tiltZ), 5], 0.01);
  p = F.pose(fx(0, 30), { tip: 180 }, [2, 3, 5]); h = F.hit(p.lens, p.dir, H);     // (standing on the floor: the ceiling)
  assert.strictEqual(h.plane, 'ceiling'); near([h.p[2]], [0]); near([Math.abs(h.p[1] - 3)], [(5 - 0.26) * Math.tan(Math.PI / 6)], 0.01);
  assert.strictEqual(F.hit([0, 0, 1], [1, 0, 0], 5).plane, null);                  // (level)
  assert.strictEqual(F.hit([0, 0, 6], [0, 0, 1], 5).plane, null);                  // (already under the floor)
});

test('the places of a GDTF file', () => {
  const m = (z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, z];
  const head = { pan: m(-0.2), tilt: m(-0.3), beam: m(-0.1) };
  near(F.pose(fx(0, 0, { head }), {}, [0, 0, 1]).lens, [0, 0, 1.6]);
  near(F.pose(fx(0, 90, { head }), {}, [0, 0, 1]).lens, [0, -0.1, 1.5]);
  // a yoke turned a quarter in the file, and the head turned back
  const q = { pan: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, -0.2], tilt: [0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, -0.3], beam: m(-0.1) };
  near(dir(fx(0, 40, { head: q }), {}), dir(fx(0, 40), {}), 1e-9);
  // part of one, or a broken one: the usual places
  near(F.pose(fx(0, 0, { head: { pan: m(-5) } }), {}, [0, 0, 0]).lens, F.pose(fx(0, 0), {}, [0, 0, 0]).lens);
  near(F.pose(fx(0, 0, { head: { pan: 'x', tilt: [], beam: [NaN] } }), {}, [0, 0, 0]).lens, F.pose(fx(0, 0), {}, [0, 0, 0]).lens);
  // tilt only
  near(F.pose(fx(null, 90, { head: { tilt: m(-0.3), beam: m(-0.1) } }), {}, [0, 0, 0]).lens, [0, -0.1, 0.3]);
});

test('the shape: finite triangles around the fixture', () => {
  for (const f of [fx(0, 0), fx(20, -100), fx(null, 45), fx(10, null), HEAD, Object.assign({}, HEAD, { light: false }), fx(0, 0, { lens: 1 })]) {
    for (const mount of [{}, { tip: 180 }, { tip: 90, turn: 33, spin: 5 }]) {
      const p = F.pose(f, mount, [1, 2, 3]), v = F.shape(f, p);
      assert.ok(v.length % 24 === 0 && v.length > 0);
      for (let i = 0; i < v.length; i += 8) {
        assert.ok(Math.hypot(v[i] - 1, v[i + 1] - 2, v[i + 2] - 3) < 1.6, 'far away');
        assert.ok(Math.abs(Math.hypot(v[i + 3], v[i + 4], v[i + 5]) - 1) < 1e-5, 'a normal');
      }
    }
  }
});

test('the floor is never above a fixture', () => {
  assert.strictEqual(F.floor({ tubes: [] }), 2.9); assert.strictEqual(F.floor({ room: { height: 6 }, tubes: [] }), 6);
  assert.ok(F.floor({ room: { height: 3 }, tubes: [{ fx: HEAD, xyz: [0, 0, 4] }] }) > 4);
  assert.strictEqual(F.floor({ room: { height: 3 }, tubes: [{ xyz: [0, 0, 4] }] }), 3);
  assert.strictEqual(F.floor(null, 4), 4);
});

console.log(`\n${n}/${n} passed`);
