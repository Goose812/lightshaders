/* Lightshaders – where a DMX fixture points, and its shape. No drawing and no page here: view3d.js draws it, mapping.js
   marks it on the floor plan, tests/fixture3d_math.js tests it in node.

   A fixture of the layout (GET .../layout): {xyz: [x, y, z], fx: {pan, tilt: degrees or null, beam: degrees, lens: m,
   soft, light, head?: {pan, tilt, beam: 12 numbers}}, mount: {turn, tip, spin}}. fixture_view.py says what they mean.

   Layout space: x along the room, y across it (down on the floor plan), z down from the ceiling, metres.
   A fixture's own space (GDTF's): x right, y away from its front, z up; it hangs from its origin and lights along -z.
   A matrix is 12 numbers: 3 rows of 4, the place in the fourth column.

   Fixture3D.pose(fx, mount, at)   -> {at, base, yoke, head: matrices to layout space (yoke: null without pan and tilt),
                                       lens: [x, y, z], dir: the beam's direction, half: half the beam's angle, radians}
   Fixture3D.hit(from, dir, height) -> {plane: 'floor' | 'ceiling' | null, p, d}: where a ray from a point meets the
                                       floor (z = height) or the ceiling (z = 0); d: metres; null: it never does
   Fixture3D.shape(fx, pose)       -> triangles in layout space: [x, y, z, nx, ny, nz, u, v] each vertex
   Fixture3D.floor(layout, height) -> the floor's z: the room's height, never above a fixture */
(function (root) {
  'use strict';

  const DEG = Math.PI / 180;
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
  const down = (z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -z];
  // where the axes and the lens are when the profile doesn't say (a head of about 25 cm; a can of 20 cm)
  const HEAD = { pan: down(0.09), tilt: down(0.17), beam: down(0.13) }, CAN = { beam: down(0.24) };

  function mul(a, b) {
    const o = new Array(12);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) {
      o[4 * r + c] = a[4 * r] * b[c] + a[4 * r + 1] * b[4 + c] + a[4 * r + 2] * b[8 + c] + (c === 3 ? a[4 * r + 3] : 0);
    }
    return o;
  }
  const point = (m, p) => [0, 1, 2].map((r) => m[4 * r] * p[0] + m[4 * r + 1] * p[1] + m[4 * r + 2] * p[2] + m[4 * r + 3]);
  const vector = (m, p) => [0, 1, 2].map((r) => m[4 * r] * p[0] + m[4 * r + 1] * p[1] + m[4 * r + 2] * p[2]);
  const place = (m) => [m[3], m[7], m[11]];
  function rotZ(d) { const c = Math.cos(d * DEG), s = Math.sin(d * DEG); return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0]; }
  function rotX(d) { const c = Math.cos(d * DEG), s = Math.sin(d * DEG); return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0]; }

  const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
  const isMatrix = (m) => Array.isArray(m) && m.length === 12 && m.every((v) => typeof v === 'number' && isFinite(v));

  // the fixture's own space -> layout space, for a fixture mounted at `at`
  function mounted(mount, at) {
    const m = mount || {};
    // spin about its own axis, tip the beam from down through the front to up, turn on the floor plan (clockwise: x to y)
    let o = mul(mul(rotZ(num(m.turn, 0)), rotX(-num(m.tip, 0))), rotZ(num(m.spin, 0)));
    o = mul(o, [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0]);              // (its front, -y, to the plan's +y; up to -z)
    o[3] = at[0]; o[7] = at[1]; o[11] = at[2];
    return o;
  }

  function pose(fx, mount, at) {
    const moves = fx.pan != null || fx.tilt != null, h = fx.head || {};
    const part = (k) => (isMatrix(h[k]) ? h[k] : null);
    // the places of a GDTF file belong together: only those, or only the usual ones
    const own = moves && part('beam') && (fx.pan == null || part('pan')) && (fx.tilt == null || part('tilt'));
    const P = own ? h : moves ? HEAD : CAN;
    const base = mounted(mount, at);
    let m = base, yoke = null;
    if (moves) {
      m = mul(m, mul(own && fx.pan == null ? I : P.pan, rotZ(num(fx.pan, 0))));
      yoke = m;
      m = mul(m, mul(own && fx.tilt == null ? I : P.tilt, rotX(num(fx.tilt, 0))));
    }
    const lens = mul(m, P.beam);
    const dir = vector(lens, [0, 0, -1]), l = Math.hypot(dir[0], dir[1], dir[2]) || 1;
    return { at: at.slice(), base, yoke, head: m, lens: place(lens), dir: dir.map((v) => v / l), half: Math.min(85, Math.max(0.05, num(fx.beam, 15) / 2)) * DEG };
  }

  function hit(from, dir, height) {
    const dz = dir[2];
    if (Math.abs(dz) < 1e-6) return { plane: null, p: null, d: Infinity };
    const plane = dz > 0 ? 'floor' : 'ceiling', d = ((dz > 0 ? height : 0) - from[2]) / dz;
    if (!(d >= 0)) return { plane: null, p: null, d: Infinity };        // (it is already past it)
    return { plane, p: [from[0] + dir[0] * d, from[1] + dir[1] * d, dz > 0 ? height : 0], d };
  }

  function floor(layout, height) {
    const room = layout && layout.room, own = room && num(room.height, 0) > 0 ? room.height : num(height, 2.9);
    let z = Math.min(100, Math.max(1, own));
    ((layout && layout.tubes) || []).forEach((t) => {
      if (t.fx && Array.isArray(t.xyz) && t.xyz.length >= 3) z = Math.max(z, num(t.xyz[2], 0) + 0.02);
    });
    return z;
  }

  // ---------------------------------------------------------------- the shape: boxes and cylinders
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b, k) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = (a) => Math.hypot(a[0], a[1], a[2]);
  const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

  function quad(out, a, b, c, d, n) {
    const put = (p, u, v) => out.push(p[0], p[1], p[2], n[0], n[1], n[2], u, v);
    put(a, 0, 0); put(b, 1, 0); put(c, 1, 1); put(a, 0, 0); put(c, 1, 1); put(d, 0, 1);
  }
  // a box about the line a-b: w along x (made square to the line), t across both
  function box(out, a, b, x, w, t) {
    const z = unit(sub(b, a));
    let ax = add(x, z, -(x[0] * z[0] + x[1] * z[1] + x[2] * z[2]));
    if (len(ax) < 1e-6) ax = Math.abs(z[0]) < 0.9 ? cross(z, [1, 0, 0]) : cross(z, [0, 1, 0]);
    ax = unit(ax);
    const ay = cross(z, ax), c = (p, i, j) => add(add(p, ax, i * w / 2), ay, j * t / 2), neg = (v) => v.map((k) => -k);
    quad(out, c(a, -1, -1), c(a, 1, -1), c(b, 1, -1), c(b, -1, -1), neg(ay));
    quad(out, c(a, 1, 1), c(a, -1, 1), c(b, -1, 1), c(b, 1, 1), ay);
    quad(out, c(a, 1, -1), c(a, 1, 1), c(b, 1, 1), c(b, 1, -1), ax);
    quad(out, c(a, -1, 1), c(a, -1, -1), c(b, -1, -1), c(b, -1, 1), neg(ax));
    quad(out, c(a, -1, 1), c(a, 1, 1), c(a, 1, -1), c(a, -1, -1), neg(z));
    quad(out, c(b, -1, -1), c(b, 1, -1), c(b, 1, 1), c(b, -1, 1), z);
  }
  const SIDES = 14;
  // a tapered cylinder from a (radius ra, closed) to b (radius rb, open: the lens goes there)
  function can(out, a, b, ra, rb) {
    const z = unit(sub(b, a)), ax = unit(Math.abs(z[0]) < 0.9 ? cross(z, [1, 0, 0]) : cross(z, [0, 1, 0])), ay = cross(z, ax);
    const ring = (i) => { const t = i / SIDES * 2 * Math.PI, c = Math.cos(t), s = Math.sin(t); return [ax[0] * c + ay[0] * s, ax[1] * c + ay[1] * s, ax[2] * c + ay[2] * s]; };
    const back = [-z[0], -z[1], -z[2]];
    const push = (p, n) => out.push(p[0], p[1], p[2], n[0], n[1], n[2], 0.5, 0.5);
    for (let i = 0, n0 = ring(0), n1; i < SIDES; i++, n0 = n1) {
      n1 = ring(i + 1);
      const a0 = add(a, n0, ra), a1 = add(a, n1, ra), b0 = add(b, n0, rb), b1 = add(b, n1, rb);
      push(a0, n0); push(a1, n1); push(b1, n1); push(a0, n0); push(b1, n1); push(b0, n0);
      push(a, back); push(a1, back); push(a0, back);
    }
  }

  function shape(fx, ps) {
    const out = [], at = place(ps.base), lens = ps.lens, rim = Math.min(0.4, Math.max(0.035, num(fx.lens, 0.05) * 1.2));
    const X = (m) => vector(m, [1, 0, 0]);
    if (!fx.light && !ps.yoke) {                                        // (a fog machine: a box)
      box(out, at, point(ps.base, [0, 0, -0.18]), X(ps.base), 0.36, 0.22);
      return new Float32Array(out);
    }
    if (ps.yoke) {
      const pan = place(ps.yoke), tilt = place(ps.head), arm = len(sub(tilt, pan)), reach = Math.max(0.05, len(sub(lens, tilt)));
      const w = Math.min(0.9, Math.max(2 * rim + 0.05, 0.16, arm * 0.9));
      if (len(sub(pan, at)) > 0.02) box(out, at, pan, X(ps.base), w * 1.15, w * 0.95);
      if (arm > 0.03) {
        const ax = X(ps.head), along = unit(sub(tilt, pan)), t = Math.min(0.045, w * 0.2);
        box(out, pan, add(pan, along, Math.min(0.03, arm * 0.3)), ax, w + 2 * t, w * 0.5);
        [-1, 1].forEach((s) => { const o = (w / 2 + t / 2) * s; box(out, add(pan, ax, o), add(add(tilt, along, Math.min(0.04, arm * 0.3)), ax, o), ax, t, w * 0.42); });
      }
      can(out, add(tilt, ps.dir, -Math.min(0.75 * reach, arm > 0.03 ? arm * 0.8 : reach)), lens, Math.max(0.05, rim * 0.8), rim);
      return new Float32Array(out);
    }
    const back = add(lens, ps.dir, -0.17), ax = X(ps.base), w = 2 * rim + 0.02, mid = add(lens, ps.dir, -0.1);
    box(out, at, add(at, ps.dir, 0.02), ax, w + 0.03, 0.05);
    [-1, 1].forEach((s) => box(out, add(at, ax, s * (w / 2 + 0.006)), add(mid, ax, s * (w / 2 + 0.006)), ax, 0.012, 0.035));
    can(out, back, lens, rim * 0.8, rim);
    return new Float32Array(out);
  }

  const api = { pose, hit, floor, shape };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Fixture3D = api;
}(typeof window !== 'undefined' ? window : this));
