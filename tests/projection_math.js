// The projection renderer's maths (phase 13: web/projection.js), run with node:   node tests/projection_math.js
// homography (the corners map exactly), the Bezier grid (a flat grid gives the quad back), blend weights (two
// overlapping edges sum to 1 after gamma), the layers' weights and media time, and the clock offset (the sample
// with the shortest round trip). Own runner, no test framework.
'use strict';
const assert = require('assert');
const path = require('path');
const P = require(path.join(__dirname, '..', 'web', 'projection.js'));

const UNIT = [[0, 0], [1, 0], [1, 1], [0, 1]];
const close = (a, b, eps, what) => assert.ok(Math.abs(a - b) <= eps, `${what || ''} ${a} != ${b} (±${eps})`);
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// a small deterministic random
let seed = 12345;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

test('homography maps the four corners exactly', () => {
  const quads = [
    [[0.1, 0.2], [0.9, 0.1], [0.8, 0.9], [0.2, 0.7]],
    [[0, 0], [1920, 0], [1920, 1080], [0, 1080]],
    [[0.45, 0.4], [0.55, 0.41], [0.56, 0.6], [0.44, 0.58]],
    [[-0.2, -0.1], [1.3, 0.05], [1.1, 1.2], [0.05, 0.95]],
  ];
  for (let i = 0; i < 20; i++) {
    const cx = rnd(), cy = rnd();
    quads.push([[cx - 0.3 - rnd() * 0.1, cy - 0.3], [cx + 0.3, cy - 0.3 - rnd() * 0.1], [cx + 0.3 + rnd() * 0.1, cy + 0.3], [cx - 0.3, cy + 0.3 + rnd() * 0.1]]);
  }
  for (const q of quads) {
    const H = P.homography(UNIT, q);
    assert.ok(H && H.length === 9);
    for (let k = 0; k < 4; k++) {
      const [x, y] = P.project(H, UNIT[k][0], UNIT[k][1]);
      const tol = 1e-9 * Math.max(1, Math.abs(q[k][0]), Math.abs(q[k][1]));
      close(x, q[k][0], tol, 'x'); close(y, q[k][1], tol, 'y');
    }
    // and back: the inverse maps the quad's corners to the unit square
    const Hi = P.invert3(H);
    for (let k = 0; k < 4; k++) {
      const [u, v] = P.project(Hi, q[k][0], q[k][1]);
      close(u, UNIT[k][0], 1e-9); close(v, UNIT[k][1], 1e-9);
    }
  }
  // quad to quad (crop to warp)
  const a = [[0.1, 0.1], [0.6, 0.15], [0.7, 0.8], [0.05, 0.6]], b = [[0.3, 0.2], [0.9, 0.3], [0.8, 0.95], [0.2, 0.9]];
  const H = P.homography(a, b);
  for (let k = 0; k < 4; k++) { const [x, y] = P.project(H, a[k][0], a[k][1]); close(x, b[k][0], 1e-9); close(y, b[k][1], 1e-9); }
});

test('homography of a degenerate quad is null, never NaN', () => {
  assert.strictEqual(P.homography(UNIT, [[0, 0], [0.5, 0.5], [1, 1], [0.2, 0.2]]), null);
  assert.strictEqual(P.homography(UNIT, [[0, 0], [0, 0], [0, 0], [0, 0]]), null);
  assert.strictEqual(P.homography(UNIT, [null, 'x', [1], {}]), null);
});

test('a flat Bezier grid equals the quad', () => {
  // the evenly spaced points of a quad (a rectangle, a parallelogram, a perspective quad): the grid is that quad,
  // everywhere, not only at the points
  const quads = [UNIT, [[0.1, 0.1], [0.7, 0.2], [0.9, 0.8], [0.3, 0.7]], [[0, 0], [1920, 0], [1920, 1080], [0, 1080]],
    [[0.1, 0.2], [0.9, 0.1], [0.8, 0.9], [0.2, 0.7]], [[0.3, 0.3], [0.7, 0.25], [0.95, 0.9], [0.05, 0.85]]];
  for (const q of quads) {
    const H = P.homography(UNIT, q);
    for (const [cols, rows] of [[1, 1], [2, 3], [4, 4], [16, 16], [7, 2]]) {
      const pts = [];
      for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) pts.push(P.project(H, i / cols, j / rows));
      for (let k = 0; k < 200; k++) {
        const u = k === 0 ? 0 : k === 1 ? 1 : rnd(), v = k === 0 ? 0 : k === 1 ? 1 : rnd();
        const [x, y] = P.bezierGrid(pts, cols, rows, u, v);
        const [X, Y] = P.project(H, u, v);
        const tol = 1e-9 * Math.max(1, Math.abs(X), Math.abs(Y));
        close(x, X, tol, `grid ${cols}x${rows} x at ${u},${v}`); close(y, Y, tol, `y at ${u},${v}`);
      }
    }
  }
});

test('a Bezier grid passes through its points, moved or not; a moved point changes only its neighbourhood', () => {
  const q = [[0.1, 0.2], [0.9, 0.1], [0.8, 0.9], [0.2, 0.7]];
  const H = P.homography(UNIT, q);
  const cols = 4, rows = 3, pts = [];
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) pts.push(P.project(H, i / cols, j / rows));
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const [x, y] = P.bezierGrid(pts, cols, rows, i / cols, j / rows);
      close(x, pts[j * (cols + 1) + i][0], 1e-12); close(y, pts[j * (cols + 1) + i][1], 1e-12);
    }
  }
  // an inner point moved: the grid still passes through every point; cells two away don't move
  const moved = pts.map((p) => p.slice());
  moved[1 * (cols + 1) + 1] = [moved[6][0] + 0.03, moved[6][1] - 0.02];
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const [x, y] = P.bezierGrid(moved, cols, rows, i / cols, j / rows);
      close(x, moved[j * (cols + 1) + i][0], 1e-12); close(y, moved[j * (cols + 1) + i][1], 1e-12);
    }
  }
  const far = P.bezierGrid(moved, cols, rows, 0.95, 0.95), farWas = P.bezierGrid(pts, cols, rows, 0.95, 0.95);
  close(far[0], farWas[0], 1e-12); close(far[1], farWas[1], 1e-12);
  const near = P.bezierGrid(moved, cols, rows, 0.3, 0.3), nearWas = P.bezierGrid(pts, cols, rows, 0.3, 0.3);
  assert.ok(Math.hypot(near[0] - nearWas[0], near[1] - nearWas[1]) > 1e-3);
  // a corner point dragged far (a fold): still finite, still through the points
  const wild = pts.map((p) => p.slice());
  wild[0] = [1.5, 1.4];
  for (const [u, v] of [[0, 0], [0.5, 0.5], [1, 1], [0.1, 0.9]]) {
    const r = P.bezierGrid(wild, cols, rows, u, v);
    assert.ok(isFinite(r[0]) && isFinite(r[1]), `${u},${v}: ${r}`);
  }
  const c0 = P.bezierGrid(wild, cols, rows, 0, 0);
  close(c0[0], 1.5, 1e-9); close(c0[1], 1.4, 1e-9);
});

test('a bad grid gives NaN, never throws', () => {
  assert.ok(Number.isNaN(P.bezierGrid([[0, 0]], 2, 2, 0.5, 0.5)[0]));
  assert.ok(Number.isNaN(P.bezierGrid(null, 1, 1, 0.5, 0.5)[0]));
  assert.ok(Number.isNaN(P.bezierGrid(new Array(18 * 18).fill([0, 0]), 17, 17, 0.5, 0.5)[0]));
  const ok = P.bezierGrid([[0, 0], [1, 0], [0, 1], [1, 1]], 1, 1, -3, 7);     // u, v are clamped
  assert.deepStrictEqual(ok, [0, 1]);
});

test('two blend edges sum to 1 after gamma', () => {
  for (const gamma of [1, 1.8, 2.2, 2.6, 3]) {
    for (const width of [0.05, 0.2, 0.5]) {
      for (let k = 0; k <= 100; k++) {
        const x = width * k / 100;
        const a = P.blendWeight(x, width, gamma), b = P.blendWeight(width - x, width, gamma);
        assert.ok(a >= 0 && a <= 1 && b >= 0 && b <= 1);
        close(Math.pow(a, gamma) + Math.pow(b, gamma), 1, 1e-12, `gamma ${gamma} width ${width} x ${x}`);
      }
    }
  }
  // the edge itself is 0, past the edge zone 1, no zone at all 1; it rises monotonically
  assert.strictEqual(P.blendWeight(0, 0.2, 2.2), 0);
  assert.strictEqual(P.blendWeight(0.2, 0.2, 2.2), 1);
  assert.strictEqual(P.blendWeight(0.3, 0.2, 2.2), 1);
  assert.strictEqual(P.blendWeight(0.1, 0, 2.2), 1);
  let last = -1;
  for (let k = 0; k <= 50; k++) { const w = P.blendWeight(k / 250, 0.2, 2.2); assert.ok(w >= last); last = w; }
});

test('layer weights: a fade, a cut, and a crossfade that adds up to 1', () => {
  close(P.alphaAt([0, 1, 100, 2], 99), 0, 0);
  close(P.alphaAt([0, 1, 100, 2], 101), 0.5, 1e-12);
  close(P.alphaAt([0, 1, 100, 2], 103), 1, 0);
  close(P.alphaAt([0, 0.8, 100, 0], 50), 0.8, 0);            // length 0: `to`
  close(P.alphaAt(undefined, 50), 1, 0);
  for (let t = 99; t <= 104; t += 0.25) close(P.alphaAt([1, 0, 100, 3], t) + P.alphaAt([0, 1, 100, 3], t), 1, 1e-12);
});

test('media time: at + (now - base) * rate, frozen at rate 0, never negative', () => {
  close(P.mediaTime({ base: 1000, rate: 1 }, 1012.5), 12.5, 1e-9);
  close(P.mediaTime({ base: 1000, rate: 1, at: 3 }, 1010), 13, 1e-9);
  close(P.mediaTime({ base: 1000, rate: 0, at: 42 }, 5000), 42, 0);
  close(P.mediaTime({ base: 1000, rate: 1 }, 990), 0, 0);    // a start in the future: the first frame
  close(P.mediaTime({ base: 1000, rate: 1, at: 3 }, 990), 3, 0);   // (its first frame is its in point)
  close(P.mediaTime({ base: 1000, rate: 1, at: -2 }, 1001), 0, 0);  // (below 0 until 1002)
  close(P.mediaTime({ base: 1000, rate: 0.5 }, 1010), 5, 1e-9);
});

test('the clock offset comes from the sample with the shortest round trip', () => {
  const samples = [
    { t0: 1000, t1: 1080, server: 6060 },            // rtt 80 -> offset 5020
    { t0: 2000, t1: 2004, server: 7007 },            // rtt 4 -> offset 5005
    { t0: 3000, t1: 3030, server: 8000 },            // rtt 30
    { t0: 4000, t1: 4010, server: 9100 },            // rtt 10
    { t0: 5000, t1: 5200, server: 10100 },           // rtt 200
  ];
  const best = P.pickOffset(samples);
  assert.strictEqual(best.rtt, 4);
  close(best.offset, 5005, 1e-9);
  // order doesn't matter, junk is skipped, nothing usable is null
  assert.strictEqual(P.pickOffset(samples.slice().reverse()).rtt, 4);
  assert.strictEqual(P.pickOffset([null, { t0: 5, t1: 1, server: 3 }, { t0: 'a' }, samples[3]]).rtt, 10);
  assert.strictEqual(P.pickOffset([]), null);
  assert.strictEqual(P.pickOffset(undefined), null);
});

test('auto blend widths come from the regions\' overlaps, in output px', () => {
  const canvas = { width: 3840, height: 1080 };
  const regions = P.split(canvas, 2, 20);
  // two projectors side by side, 20 % of a projector's width overlapping, ending exactly at the canvas edges
  assert.deepStrictEqual(regions[0].slice(0, 2), [0, 0]);
  assert.strictEqual(regions[1][0] + regions[1][2], 3840);
  const ov = regions[0][0] + regions[0][2] - regions[1][0];
  close(ov / regions[0][2], 0.2, 0.002);
  const doc = { canvas, outputs: regions.map((r, i) => ({ id: 'p' + i, width: 1920, height: 1080, region: r })) };
  const A = P.autoBlend(doc);
  close(A.p0.right, ov * 1920 / regions[0][2], 1e-9);
  close(A.p1.left, ov * 1920 / regions[1][2], 1e-9);
  assert.strictEqual(A.p0.left + A.p0.top + A.p0.bottom + A.p1.right + A.p1.top + A.p1.bottom, 0);
  // three in a row: the middle one blends on both sides; one above another blends top and bottom
  const three = P.split(canvas, 3, 10).map((r, i) => ({ id: 'q' + i, width: 1280, height: 1080, region: r }));
  const B = P.autoBlend({ canvas, outputs: three });
  assert.ok(B.q1.left > 0 && B.q1.right > 0 && B.q0.left === 0 && B.q2.right === 0);
  const V = P.autoBlend({ canvas: { width: 1920, height: 2000 }, outputs: [
    { id: 'a', width: 1920, height: 1080, region: [0, 0, 1920, 1080] }, { id: 'b', width: 1920, height: 1080, region: [0, 920, 1920, 1080] }] });
  close(V.a.bottom, 160, 1e-9); close(V.b.top, 160, 1e-9); assert.strictEqual(V.a.left + V.a.right, 0);
  // apart, or one inside the other: no blend
  const C = P.autoBlend({ canvas, outputs: [{ id: 'x', width: 100, height: 100, region: [0, 0, 100, 100] },
    { id: 'y', width: 100, height: 100, region: [200, 0, 100, 100] }, { id: 'z', width: 10, height: 10, region: [10, 10, 10, 10] }] });
  for (const k of ['x', 'y', 'z']) assert.deepStrictEqual(C[k], { left: 0, right: 0, top: 0, bottom: 0 });
  // manual widths override (a side above 0, or all of them with auto off)
  assert.deepStrictEqual(P.blendWidths({ blend: { auto: true, left: 50 } }, A.p1), { gamma: 2.2, left: 50, right: 0, top: 0, bottom: 0 });
  assert.strictEqual(P.blendWidths({ blend: { auto: false } }, A.p0).right, 0);
  close(P.blendWidths({ blend: {} }, A.p0).right, A.p0.right, 0);
});

test('two auto-blended projectors give even light over their overlap', () => {
  const canvas = { width: 3840, height: 1080 };
  const outs = P.split(canvas, 2, 20).map((r, i) => ({ id: 'p' + i, width: 1920, height: 1080, region: r, blend: { gamma: 2.2 } }));
  const A = P.autoBlend({ canvas, outputs: outs });
  const [a, b] = outs, wa = P.blendWidths(a, A.p0), wb = P.blendWidths(b, A.p1);
  for (let x = 0; x < 3840; x += 7) {
    let light = 0;
    for (const [o, w] of [[a, wa], [b, wb]]) {
      const [u] = P.canvasToOutput(o, x, 0);
      if (u < 0 || u > 1) continue;
      const px = u * o.width;                              // output px from the left
      const v = P.blendWeight(px, w.left, w.gamma) * P.blendWeight(o.width - px, w.right, w.gamma);
      light += Math.pow(v, w.gamma);
    }
    close(light, 1, 1e-9);
  }
});

test('canvas px <-> output 0..1 through the region', () => {
  const o = { region: [1707, 100, 2133, 900] };
  close(P.canvasToOutput(o, 1707, 100)[0], 0, 1e-12);
  close(P.canvasToOutput(o, 3840, 1000)[1], 1, 1e-12);
  for (const [u, v] of [[0.25, 0.75], [0, 1], [0.5, 0.5]]) {
    const [x, y] = P.outputToCanvas(o, u, v), back = P.canvasToOutput(o, x, y);
    close(back[0], u, 1e-12); close(back[1], v, 1e-12);
  }
  // no region: the whole canvas
  assert.deepStrictEqual(P.regionOf({}, { width: 800, height: 600 }), [0, 0, 800, 600]);
  assert.deepStrictEqual(P.regionOf({ region: [0, 0, -5, 3] }, { canvas: { width: 800, height: 600 } }), [0, 0, 800, 600]);
});

test('a grid made from a quad equals it, and warpPoint follows quads and grids alike', () => {
  const q = [[0.1, 0.05], [0.95, 0.12], [0.88, 0.9], [0.02, 0.97]];
  const pts = P.gridFromQuad(q, 4, 3);
  assert.strictEqual(pts.length, 5 * 4);
  const H = P.homography([[0, 0], [1, 0], [1, 1], [0, 1]], q);
  for (const [u, v] of [[0, 0], [0.3, 0.6], [1, 1], [0.77, 0.21]]) {
    const a = P.warpPoint({ kind: 'quad', corners: q }, u, v), b = P.warpPoint({ kind: 'grid', cols: 4, rows: 3, points: pts }, u, v);
    const c = P.project(H, u, v);
    close(a[0], c[0], 1e-9); close(a[1], c[1], 1e-9);
    close(b[0], c[0], 1e-6); close(b[1], c[1], 1e-6);
  }
  // no warp: the unit square
  const d = P.warpPoint(null, 0.4, 0.6); close(d[0], 0.4, 1e-12); close(d[1], 0.6, 1e-12);
});

test('look weights: two crossfading looks add up to 1 at every moment', () => {
  const out = [1, 0, 50, 2], inn = [0, 1, 50, 2];
  for (let t = 49; t <= 53; t += 0.1) close(P.alphaAt(out, t) + P.alphaAt(inn, t), 1, 1e-12);
  // a change during a fade: the server folds the old looks into one at the current weight (0.5) and fades it out
  // while the new look fades in from 0.5 less: the total stays 1 and never dips
  const folded = [1, 0, 51, 1], next = [0, 1, 51, 1];
  for (let t = 50.5; t <= 52.5; t += 0.05) close(P.alphaAt(folded, t) + P.alphaAt(next, t), 1, 1e-12);
  // a cut (length 0) is the target at once; a look past its fade keeps its end weight
  assert.strictEqual(P.alphaAt([0, 1, 60, 0], 59), 1);
  assert.strictEqual(P.alphaAt([1, 0, 50, 2], 99), 0);
});

test('the sync digits: integer frames of 20 ms, six digits', () => {
  assert.strictEqual(P.SYNC_MS, 20);
  assert.strictEqual(P.syncFrame(0), 0);
  assert.strictEqual(P.syncFrame(19.999), 0);
  assert.strictEqual(P.syncFrame(20), 1);
  assert.strictEqual(P.syncFrame(1.7e12), (1.7e12 / 20) % 1000000);
  assert.strictEqual(P.syncFrame(-20), 999999);
  assert.deepStrictEqual(P.syncDigits(123456), [1, 2, 3, 4, 5, 6]);
  assert.deepStrictEqual(P.syncDigits(7), [0, 0, 0, 0, 0, 7]);
  assert.deepStrictEqual(P.syncDigits(1999999), [9, 9, 9, 9, 9, 9]);
  // the shader's digit k is floor(frame / 10^(5-k)) % 10, the same integer maths
  for (const f of [0, 9, 10, 99999, 100000, 543210, 999999]) {
    const d = P.syncDigits(f);
    for (let k = 0; k < 6; k++) assert.strictEqual(d[k], Math.floor(f / Math.pow(10, 5 - k)) % 10);
  }
  // a second of server time is exactly 50 frames, wherever it starts (no float drift at epoch-sized times)
  for (const ms of [1.7e12, 1.7e12 + 13, 1765432109876]) assert.strictEqual((P.syncFrame(ms + 1000) - P.syncFrame(ms) + 1000000) % 1000000, 50);
});

test('per-output test patterns: an output id wins over "*", a name applies to all', () => {
  assert.strictEqual(P.testFor('grid', 'a'), 'grid');
  assert.strictEqual(P.testFor('nope', 'a'), null);
  assert.strictEqual(P.testFor(null, 'a'), null);
  assert.strictEqual(P.testFor({ a: 'blend', '*': 'grid' }, 'a'), 'blend');
  assert.strictEqual(P.testFor({ a: 'blend', '*': 'grid' }, 'b'), 'grid');
  assert.strictEqual(P.testFor({ a: null, '*': 'grid' }, 'a'), null);   // (cleared for this one output)
  assert.strictEqual(P.testFor({ a: 'blend' }, 'b'), null);
});

/* A WebGL2 stand-in: every method is a no-op that returns a fresh object, every CONSTANT a number; enough for the
   renderer's JavaScript (plans, meshes, masks, patterns, looks) to run without a GPU. */
function stubGL() {
  const consts = new Map();
  const target = {
    getShaderParameter: () => true, getProgramParameter: () => true, isContextLost: () => false,
    getParameter: () => 4, getShaderInfoLog: () => '', getProgramInfoLog: () => '',
    getUniformLocation: (p, n) => ({ n }), calls: 0,
  };
  const gl = new Proxy(target, {
    get(t, k) {
      if (k in t) return t[k];
      if (typeof k === 'string' && /^[A-Z0-9_]+$/.test(k)) { if (!consts.has(k)) consts.set(k, consts.size + 1); return consts.get(k); }
      if (k === 'checkFramebufferStatus') return () => gl.FRAMEBUFFER_COMPLETE;
      return () => { t.calls++; return {}; };
    },
  });
  return gl;
}
function stubCanvas() {
  const gl = stubGL();
  return { width: 300, height: 150, gl, getContext: (kind) => (kind === 'webgl2' ? gl : null), addEventListener() {}, removeEventListener() {} };
}

test('the renderer builds and draws grid warps, output warps, masks, looks and every pattern without throwing', () => {
  const errors = [], origError = console.error;
  console.error = (...a) => errors.push(a.map((x) => (x && x.stack) || String(x)).join(' '));
  const renderers = [];
  try {
    const Q = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    const gridPts = P.gridFromQuad([[0.05, 0.1], [0.5, 0.05], [0.55, 0.9], [0.02, 0.95]], 3, 2);
    gridPts[5] = [gridPts[5][0] + 0.02, gridPts[5][1] - 0.03];        // (a moved inner point: a real Bezier mesh)
    const doc = {
      canvas: { width: 3840, height: 1080 },
      outputs: [
        { id: 'L', name: 'Left', width: 1920, height: 1080, region: [0, 0, 2133, 1080],
          warp: { kind: 'grid', cols: 2, rows: 2, points: P.gridFromQuad([[0.02, 0], [1, 0.03], [0.97, 1], [0, 0.96]], 2, 2) },
          blend: { auto: true, gamma: 2.2 }, masks: [{ points: [[0, 0], [0.1, 0], [0, 0.1]], invert: false }] },
        { id: 'R', name: 'Right', width: 1920, height: 1080, region: [1707, 0, 2133, 1080],
          warp: { kind: 'quad', corners: Q(0, 0, 1, 1) }, blend: { auto: true }, masks: [{ points: [[0.2, 0.2], [0.8, 0.2], [0.5, 0.9]], invert: true }] }],
      sources: [{ id: 'grid', name: 'Grid', kind: 'pattern', pattern: 'grid' }, { id: 'sync', name: 'Sync', kind: 'pattern', pattern: 'sync' },
        { id: 'grey', name: 'Grey', kind: 'color', color: '#808080' }, { id: 'cam', name: 'Camera', kind: 'camera', camera: '' }],
      mappings: [
        { id: 'm1', name: 'One', surfaces: [
          { id: 'g', name: 'Grid surface', source: 'grid', crop: Q(0, 0, 1, 1), warp: { kind: 'grid', cols: 3, rows: 2, points: gridPts },
            masks: [{ points: [[0.2, 0.3], [0.3, 0.3], [0.25, 0.5]], invert: false }], opacity: 0.8 },
          { id: 'q', name: 'Quad surface', source: 'sync', crop: Q(0.1, 0.1, 0.8, 0.8), warp: { kind: 'quad', corners: Q(0.6, 0.1, 0.35, 0.8) } }] },
        { id: 'm2', name: 'Two', surfaces: [{ id: 'w', name: 'Wide', source: 'grey', crop: Q(0, 0, 1, 1), warp: { kind: 'quad', corners: Q(0, 0, 1, 1) } }] }],
      scenes: [], active: 'm1',
    };
    const now = Date.now() / 1000;
    const live = (rev, test) => ({ rev, test, next: [], looks: [
      { id: 'a', mapping: 'm2', surfaces: { w: { source: 'grey', base: now, rate: 1, at: 0 } }, alpha: [1, 0, now, 5] },
      { id: 'b', mapping: 'm1', surfaces: { g: { source: 'grid', base: now, rate: 1, at: 0 }, q: { source: null, base: now, rate: 1, at: 0 } }, alpha: [0, 1, now, 5] }] });
    for (const opts of [{ output: 'L', waitLive: true }, { output: 'R' }, { output: 'nope' }, { view: 'canvas', maxSize: 640 }, { view: 'source', source: 'grid' }]) {
      const c = stubCanvas(), r = P.renderer(c, { cameras: false, video: false, ...opts });
      renderers.push(r);
      r.setup(doc);
      r.draw();                                                   // (no live state yet)
      r.live(live(1, null));
      assert.ok(c.gl.calls > 0);
      r.select('g');
      r.draw(Date.now() + 2500);                                    // (mid crossfade)
      for (const pat of [...P.PATTERNS, { L: 'blend', '*': 'numbers' }]) { r.live(live(2, pat)); r.draw(); }
      r.pattern('sync'); r.draw(); r.pattern(null);
      r.setup(JSON.parse(JSON.stringify(doc)));                      // (an edit with nothing changed: no rebuild)
      doc.mappings[0].surfaces[0].warp.points[4] = [0.3, 0.45];      // (a drag)
      r.setup(JSON.parse(JSON.stringify(doc)));
      r.draw();
      const st = r.status();
      assert.ok(Array.isArray(st.errors) && typeof st.drawn === 'number');
      if (opts.output === 'nope') assert.strictEqual(st.output, null);
    }
  } finally {
    for (const r of renderers) r.destroy();
    console.error = origError;
  }
  assert.deepStrictEqual(errors, []);
});

test('an edit patch replaces, appends and deletes by id, in order, without touching the doc or untouched objects', () => {
  const doc = {
    canvas: { width: 1920, height: 1080 },
    outputs: [{ id: 'L', width: 1920 }, { id: 'R', width: 1920 }],
    sources: [{ id: 's1' }, { id: 's2' }],
    mappings: [{ id: 'm1', surfaces: [{ id: 'a', source: 's1' }, { id: 'b', source: 's2' }] }, { id: 'm2', surfaces: [] }],
    scenes: [{ id: 'sc', mapping: 'm1', assign: { a: 's2' } }],
    active: 'm1',
  };
  const before = JSON.stringify(doc);
  const out = P.applySet(doc, [
    { kind: 'surface', mapping: 'm1', id: 'a', value: { id: 'a', source: 's1', opacity: 0.5 } },     // replaced in place
    { kind: 'surface', mapping: 'm1', id: 'c', value: { id: 'c', source: null } },                   // appended
    { kind: 'source', id: 's2', value: null },                                                       // deleted ...
    { kind: 'surface', mapping: 'm1', id: 'b', value: { id: 'b', source: null } },                   // ... and the server's follow-ups
    { kind: 'scene', id: 'sc', value: { id: 'sc', mapping: 'm1', assign: {} } },
    { kind: 'output', id: 'R', value: { id: 'R', width: 1280 } },
    { kind: 'canvas', id: null, value: { width: 3840, height: 1080 } },
    { kind: 'mapping', id: 'm3', value: { id: 'm3', surfaces: [{ id: 'z' }] } },
  ]);
  assert.strictEqual(JSON.stringify(doc), before);                                                  // (pure)
  assert.deepStrictEqual(out.mappings[0].surfaces.map((x) => x.id), ['a', 'b', 'c']);
  assert.strictEqual(out.mappings[0].surfaces[0].opacity, 0.5);
  assert.strictEqual(out.mappings[0].surfaces[1].source, null);
  assert.deepStrictEqual(out.sources.map((x) => x.id), ['s1']);
  assert.deepStrictEqual(out.scenes[0].assign, {});
  assert.strictEqual(out.outputs[1].width, 1280);
  assert.strictEqual(out.outputs[0], doc.outputs[0]);                                               // untouched: same object
  assert.strictEqual(out.mappings[1], doc.mappings[1]);
  assert.deepStrictEqual(out.mappings.map((m) => m.id), ['m1', 'm2', 'm3']);
  assert.deepStrictEqual(out.canvas, { width: 3840, height: 1080 });
  assert.strictEqual(out.active, 'm1');
  // one surface changed: every other surface is the same object (the renderer rebuilds only that mesh)
  const one = P.applySet(doc, [{ kind: 'surface', mapping: 'm1', id: 'b', value: { id: 'b', source: 's1' } }]);
  assert.strictEqual(one.mappings[0].surfaces[0], doc.mappings[0].surfaces[0]);
  assert.notStrictEqual(one.mappings[0].surfaces[1], doc.mappings[0].surfaces[1]);
  // in order: a later entry sees an earlier one
  const seq = P.applySet(doc, [{ kind: 'mapping', id: 'm2', value: null }, { kind: 'mapping', id: 'm2', value: { id: 'm2', surfaces: [{ id: 'n' }] } }]);
  assert.deepStrictEqual(seq.mappings.map((m) => m.id), ['m1', 'm2']);
  // deleting what isn't there changes nothing
  assert.deepStrictEqual(P.applySet(doc, [{ kind: 'scene', id: 'nope', value: null }]).scenes, doc.scenes);
  // can't be applied: null (the window reads the doc instead)
  for (const bad of [
    [{ kind: 'active', id: 'm2', value: 'm2' }],
    [{ kind: 'surface', mapping: 'gone', id: 'a', value: { id: 'a' } }],
    [{ kind: 'source', id: 's1', value: { id: 'other' } }],
    [{ kind: 'source', id: { x: 1 }, value: null }],
    [{ kind: 'source', id: 's1', value: [1] }],
    [{ kind: 'canvas', id: null, value: null }],
    [null], 'x',
  ]) assert.strictEqual(P.applySet(doc, bad), null, JSON.stringify(bad));
  assert.strictEqual(P.applySet(null, []), null);
  assert.deepStrictEqual(P.applySet(doc, []), doc);
});

test('a patched doc rebuilds only the changed surface in the renderer', () => {
  const Q = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const pts = P.gridFromQuad(Q, 4, 4);
  const doc = { canvas: { width: 1920, height: 1080 }, outputs: [{ id: 'P', width: 1920, height: 1080, region: [0, 0, 1920, 1080] }],
    sources: [{ id: 'g', kind: 'pattern', pattern: 'grid' }],
    mappings: [{ id: 'm', surfaces: Array.from({ length: 8 }, (_, i) => ({ id: 's' + i, source: 'g', crop: Q, warp: { kind: 'grid', cols: 4, rows: 4, points: pts } })) }],
    scenes: [], active: 'm' };
  const c = stubCanvas(), r = P.renderer(c, { output: 'P' });
  try {
    r.setup(doc); r.draw();
    const calls0 = c.gl.calls;
    const moved = pts.map((p) => p.slice()); moved[6] = [0.3, 0.2];
    const next = P.applySet(doc, [{ kind: 'surface', mapping: 'm', id: 's3', value: Object.assign({}, doc.mappings[0].surfaces[3], { warp: { kind: 'grid', cols: 4, rows: 4, points: moved } }) }]);
    r.setup(next);
    const one = c.gl.calls - calls0;
    const calls1 = c.gl.calls;
    r.setup(JSON.parse(JSON.stringify(next)));                     // (new objects, same content: keys match, no mesh built)
    const none = c.gl.calls - calls1;
    const calls2 = c.gl.calls;
    r.setup(JSON.parse(JSON.stringify(doc)).mappings && Object.assign({}, next, { canvas: { width: 1280, height: 720 } }));   // (canvas changed: all)
    const all = c.gl.calls - calls2;
    assert.ok(one > none && all > 4 * one, `one ${one}, none ${none}, all ${all}`);
  } finally { r.destroy(); }
});

test('a window for an unknown output opens no media and asks for no media list; a known one does', () => {
  const realFetch = globalThis.fetch, urls = [];
  globalThis.fetch = (u) => { urls.push(String(u)); return new Promise(() => {}); };     // (never answers)
  const Q = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const doc = { canvas: { width: 1920, height: 1080 }, outputs: [{ id: 'P', width: 1920, height: 1080, region: [0, 0, 1920, 1080] }],
    sources: [{ id: 'v', kind: 'media', media: 'm-0123456789abcdef' }, { id: 'c', kind: 'camera', camera: '' }],
    mappings: [{ id: 'm', surfaces: [{ id: 'a', source: 'v', crop: Q, warp: { kind: 'grid', cols: 2, rows: 2, points: P.gridFromQuad(Q, 2, 2) } },
      { id: 'b', source: 'c', crop: Q, warp: { kind: 'quad', corners: Q } }] }], scenes: [], active: 'm' };
  const live = { rev: 1, test: null, next: ['v'], looks: [{ id: 'x', mapping: 'm', surfaces: {}, alpha: [0, 1, 0, 0] }] };
  const rs = [];
  try {
    const nope = P.renderer(stubCanvas(), { output: 'nope', waitLive: true }); rs.push(nope);
    nope.setup(doc); nope.live(live); nope.draw();
    assert.deepStrictEqual(urls, []);
    assert.strictEqual(nope.status().videos.length, 0);
    const known = P.renderer(stubCanvas(), { output: 'P', waitLive: true, cameras: false }); rs.push(known);
    known.setup(doc); known.live(live); known.draw();
    assert.ok(urls.some((u) => u.includes('/api/media')), urls.join(' '));
  } finally {
    for (const r of rs) r.destroy();
    globalThis.fetch = realFetch;
  }
});

test('warpPoint on a grid gives the same point with the frame cached, and follows an edit made in place', () => {
  const g = P.gridFromQuad([[0, 0], [1, 0], [1, 1], [0, 1]], 16, 16), w = { kind: 'grid', cols: 16, rows: 16, points: g };
  const a = P.warpPoint(w, 0.3, 0.7), again = P.warpPoint(w, 0.3, 0.7);
  assert.deepStrictEqual(a, again);
  g[11 * 17 + 4][0] += 0.01;                                    // (a corner of the cell 0.3, 0.7 is in)
  const b = P.warpPoint(w, 0.3, 0.7), fresh = P.warpPoint({ kind: 'grid', cols: 16, rows: 16, points: g.map((p) => p.slice()) }, 0.3, 0.7);
  assert.notDeepStrictEqual(a, b);
  assert.deepStrictEqual(b, fresh);
});

test('error lines have a short form for the picture, in both languages; other text stays as it is', () => {
  assert.strictEqual(P.shortOf('No camera named "Logi" on this computer'), 'Camera not found');
  assert.strictEqual(P.shortOf('No camera on this computer'), 'Camera not found');
  assert.strictEqual(P.shortOf("clip.mp4 is not in this server's media library"), 'File not in library');
  assert.strictEqual(P.shortOf('This browser cannot play this file (hevc)'), 'Format not supported');
  assert.strictEqual(P.shortOf('Ingen kamera med namnet "Logi" på den här datorn'), 'Kameran hittades inte');
  assert.strictEqual(P.shortOf('clip.mp4 finns inte i serverns mediebibliotek'), 'Filen saknas i biblioteket');
  assert.strictEqual(P.shortOf('Something else'), 'Something else');
  for (const t of ['Camera not found', 'File not in library', 'Filen saknas i biblioteket', 'Bilden gick inte att läsa']) assert.ok(t.length <= 26, t);
});

/* A document with <video> stand-ins (enough for the renderer's media code) and a media list served by a stub fetch. */
function fakeMediaWorld(media) {
  const videos = [];
  const ctx2d = new Proxy({}, { get: (t, k) => (k === 'measureText' ? () => ({ width: 10 }) : k in t ? t[k] : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
  const doc = {
    documentElement: { lang: 'en' }, visibilityState: 'visible', addEventListener() {}, removeEventListener() {},
    createElement(tag) {
      if (tag === 'canvas') return { width: 0, height: 0, getContext: () => ctx2d };
      const v = { tagName: 'VIDEO', paused: true, readyState: 0, videoWidth: 0, duration: NaN, seeking: false, playbackRate: 1,
        handlers: {}, seeks: 0, plays: 0, _t: 0, style: {},
        get currentTime() { return this._t; }, set currentTime(x) { this._t = x; this.seeks++; },
        addEventListener(k, f) { (this.handlers[k] = this.handlers[k] || []).push(f); },
        fire(k) { for (const f of this.handlers[k] || []) f(); },
        setAttribute() {}, removeAttribute() {}, load() {},
        play() { this.paused = false; this.plays++; return Promise.resolve(); }, pause() { this.paused = true; } };
      videos.push(v);
      return v;
    },
  };
  const fetch = async () => ({ ok: true, json: async () => ({ media }) });
  return { videos, doc, fetch };
}

test('a standing clip whose play() went out early keeps its element through a rebuild, with no seek', async () => {
  const W = fakeMediaWorld([{ id: 'm1', name: 'clip.mp4', kind: 'video', state: 'ready', original: { ext: 'mp4' } }]);
  const saved = { document: globalThis.document, fetch: globalThis.fetch };
  globalThis.document = W.doc; globalThis.fetch = W.fetch;
  let R = null;
  try {
    const Q = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const doc = { canvas: { width: 1920, height: 1080 }, outputs: [{ id: 'P', width: 1920, height: 1080, region: [0, 0, 1920, 1080] }],
      sources: [{ id: 'v', kind: 'media', media: 'm1', loop: true }],
      mappings: [{ id: 'm', surfaces: [{ id: 's', source: 'v', crop: Q, warp: { kind: 'quad', corners: Q } }] }], scenes: [], active: 'm' };
    const base = P.localNow() / 1000 + 30;                       // (the clip starts in 30 s, from its in point 5)
    const live = (rev) => ({ rev, test: null, next: [], looks: [{ id: 'a', mapping: 'm', alpha: [1, 1, 0, 0],
      surfaces: { s: { source: 'v', base, rate: 1, at: 5 } } }] });
    R = P.renderer(stubCanvas(), { output: 'P', waitLive: true, cameras: false });
    R.setup(doc); R.live(live(1));
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));   // (the media list arrives: a rebuild)
    assert.strictEqual(W.videos.length, 1);
    const v = W.videos[0];
    v.readyState = 4; v.videoWidth = 640; v.duration = 100; v.fire('loadeddata');
    R.draw(base * 1000 - 10);                                    // 10 ms before the start: inside the lead, play() goes out
    assert.strictEqual(v.plays, 1);
    v._t = 5.25;                                                 // (it runs ahead of its claim, which stands at 5)
    const seeks = v.seeks;
    R.live(live(2));                                             // a rebuild (a resent look) before the start
    const st = R.status().videos;                                // (right after the rebuild, before a frame is drawn)
    R.draw(base * 1000 - 5);
    assert.strictEqual(W.videos.length, 1, 'no second element');
    assert.strictEqual(st.length, 1);
    assert.strictEqual(st[0].stale, false, 'the element was handed over as stale (re-claimed with a seek)');
    assert.strictEqual(v.seeks, seeks, 'no seek');
    assert.strictEqual(v.paused, false);
  } finally {
    if (R) R.destroy();
    globalThis.document = saved.document; globalThis.fetch = saved.fetch;
  }
});

(async () => {                                                 // (one at a time; a test may be async)
  let failed = 0;
  for (const [name, fn] of tests) {
    try { await fn(); console.log(`ok    ${name}`); } catch (e) { failed++; console.log(`FAIL  ${name}\n${e && e.stack || e}`); }
  }
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
