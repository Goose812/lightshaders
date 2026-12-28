/* Lightshaders – the projection renderer (phase 13; docs/product/phase-13.md, sections 1, 3 and 4).

   Shared by the output window (output.html) and the editor (projection-editor.js). WebGL2.

   The model: one canvas (canvas.width x canvas.height px). Mappings hold surfaces on the canvas (warp corners and grid
   points in canvas 0..1), each showing a feed (a source) through its crop. Outputs (projectors) show a region of the
   canvas [x, y, w, h] (canvas px), through their own output warp (0..1 of the output), output masks and an edge blend
   (auto from the regions' overlaps, or manual widths in output px).

   Drawing, per frame: each look of the live state (at most two) draws its mapping's surfaces into an offscreen picture
   of this output's region (4x MSAA, stencil masks); the output pass then maps that picture through the output warp,
   adds the looks by their weights, applies the output masks and the edge blend. A test pattern is drawn on the canvas
   instead of the looks, so a grid runs on across two blended projectors.

   window.Projection:
     renderer(canvas, opts) -> r
       opts.output   an output id: draws that projector (region, output warp, masks, blend)   [view 'output']
       opts.view     'output' (default with an output), 'canvas' (the whole canvas, no output stage), or 'source'
       opts.source   the source id for view 'source' (one feed, full frame, no crop)
       opts.waitLive true: black until the first live state (output windows); otherwise, until live() is called, the
                     active mapping with its setup feeds is drawn (the editor)
       opts.maxSize  the picture's longer side at most this many px (previews)
       opts.cameras  false: cameras are not opened (their grid and a line of text instead)
       opts.video    false: videos are not played (their grid and a line of text instead); images still load
       opts.base     URL prefix of the server ('' = this page's origin)
     r.setup(doc)          the projection section {canvas, outputs, sources, mappings, scenes, active}
     r.live(state)         the live state {rev, test, looks, next}; a state with a lower rev than the last is ignored
     r.resetRev()          accept any rev again (after the socket reconnects: the server may have restarted)
     r.clock(offsetMs)     server time minus local time (Projection.clock() measures it)
     r.pattern(name|null)  a test pattern on this renderer only (overrides live.test)
     r.select(id|null)     outlines one surface (canvas and output views)
     r.mediaChanged()      read the media list again now (an upload elsewhere); pending and failed media are retried
     r.draw(now)           draws a frame if something changed or moves; now = local epoch ms (default
                           Projection.localNow()). Returns true when it drew
     r.status()            {output, errors: ["<source>: <message>"], videos: [{source, drift_ms, rate, time, frames}],
                           drawn, held, live}
     r.destroy()
   The live state (section 3): {rev, test: null | pattern | {"<output id>"|"*": pattern},
     looks: [{id, scene, mapping, surfaces: {"<sid>": {source, base, rate, at}}, alpha: [from, to, start, length]}],
     next: [source ids]}. A look's weight is alphaAt(alpha, now); weights add. A layer's media time is
     at + (now - base) * rate (never negative). A surface missing from a look shows its setup feed; source null is black.
   Maths (plain functions; node: require('./web/projection.js')):
     homography(src4, dst4), project(H, x, y), invert3(H), bezierGrid(points, cols, rows, u, v),
     warpPoint(warp, u, v), gridFromQuad(corners, cols, rows), blendWeight(x, width, gamma), alphaAt(alpha, now),
     mediaTime(layer, now), pickOffset(samples), regionOf(output, canvas), canvasToOutput(output, x, y),
     outputToCanvas(output, u, v), autoBlend(doc), blendWidths(output, auto), split(canvas, n, overlapPct),
     syncFrame(ms), syncDigits(frame), testFor(test, outputId), applySet(doc, set) (an edit patch; null: read the doc)
   Projection.clock({base}) -> Promise of the offset in ms (best of 5 round trips to /api/time), or null.

   Geometry: corners and crops are 4 points: top left, top right, bottom right, bottom left. y runs down. A grid warp
   has (cols+1) x (rows+1) points, row by row from the top; it is drawn as bicubic Bezier patches through the points
   (Catmull-Rom tangents), 16 segments per cell, made in the perspective of the grid's four corner points, so the
   evenly spaced points of a quad give that quad back exactly. Masks: a polygon hides what is inside it; with `invert`
   only the inside shows (several inverted masks: inside any of them). */
(function (root) {
  'use strict';

  // ================================================================ maths
  const UNIT = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const PATTERNS = ['grid', 'bars', 'blend', 'numbers', 'sync'];
  const SYNC_MS = 20;                                          // the sync pattern counts frames of 20 ms (50 fps)

  function num(v, d) { return typeof v === 'number' && isFinite(v) ? v : d; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function pt(p) { return Array.isArray(p) && p.length >= 2 ? [num(+p[0], 0), num(+p[1], 0)] : [0, 0]; }

  /* The 3x3 projective map taking src[i] to dst[i], row-major, h[8] = 1; null if three points are on a line. */
  function homography(src, dst) {
    if (!Array.isArray(src) || !Array.isArray(dst) || src.length < 4 || dst.length < 4) return null;
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = pt(src[i]), [X, Y] = pt(dst[i]);
      A.push([x, y, 1, 0, 0, 0, -x * X, -y * X]); b.push(X);
      A.push([0, 0, 0, x, y, 1, -x * Y, -y * Y]); b.push(Y);
    }
    const h = solve(A, b);
    return h ? [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1] : null;
  }
  function solve(A, b) {                                       // Gaussian elimination, partial pivoting
    const n = b.length;
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      if (Math.abs(A[p][c]) < 1e-12) return null;
      if (p !== c) { const t = A[p]; A[p] = A[c]; A[c] = t; const u = b[p]; b[p] = b[c]; b[c] = u; }
      for (let r = c + 1; r < n; r++) {
        const f = A[r][c] / A[c][c];
        if (!f) continue;
        for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
        b[r] -= f * b[c];
      }
    }
    const x = new Array(n);
    for (let r = n - 1; r >= 0; r--) {
      let s = b[r];
      for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k];
      x[r] = s / A[r][r];
    }
    return x.every(isFinite) ? x : null;
  }
  function project(H, x, y) {
    const w = H[6] * x + H[7] * y + H[8];
    return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
  }
  function invert3(m) {
    if (!m) return null;
    const [a, b, c, d, e, f, g, h, i] = m;
    const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
    const det = a * A + b * B + c * C;
    if (!det || !isFinite(det)) return null;
    return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det,
      B / det, (a * i - c * g) / det, -(a * f - c * d) / det,
      C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
  }

  // ---- the Bezier grid
  function bez1(pm, p0, p1, p2, hasPrev, hasNext, out, o, stride) {
    const t0 = hasPrev ? (p1 - pm) / 2 : (p1 - p0);
    const t1 = hasNext ? (p2 - p0) / 2 : (p1 - p0);
    out[o] = p0; out[o + stride] = p0 + t0 / 3; out[o + 2 * stride] = p1 - t1 / 3; out[o + 3 * stride] = p1;
  }
  const ROWS = new Float64Array(32);
  function cellNet(points, cols, rows, ci, cj, net) {          // one cell's 4 x 4 control net, [m*4+k]*2 (+1 for y)
    const W = cols + 1;
    const P = (i, j, c) => points[j * W + i][c];
    for (let rr = 0; rr < 4; rr++) {
      const j = clamp(cj - 1 + rr, 0, rows);
      for (let c = 0; c < 2; c++) {
        bez1(ci > 0 ? P(ci - 1, j, c) : 0, P(ci, j, c), P(ci + 1, j, c), ci + 2 <= cols ? P(ci + 2, j, c) : 0,
          ci > 0, ci + 2 <= cols, ROWS, rr * 8 + c, 2);
      }
    }
    for (let k = 0; k < 4; k++) {
      for (let c = 0; c < 2; c++) {
        const v = (rr) => ROWS[rr * 8 + k * 2 + c];
        bez1(v(0), v(1), v(2), v(3), cj > 0, cj + 2 <= rows, net, k * 2 + c, 8);
      }
    }
    return net;
  }
  const BU = new Float64Array(4), BV = new Float64Array(4), NET = new Float64Array(32);
  function bern(t, out) { const s = 1 - t; out[0] = s * s * s; out[1] = 3 * s * s * t; out[2] = 3 * s * t * t; out[3] = t * t * t; }
  function evalNet(net, s, t, out, o) {
    bern(s, BU); bern(t, BV);
    let x = 0, y = 0;
    for (let m = 0; m < 4; m++) {
      for (let k = 0; k < 4; k++) { const w = BV[m] * BU[k], i = (m * 4 + k) * 2; x += w * net[i]; y += w * net[i + 1]; }
    }
    out[o] = x; out[o + 1] = y;
  }
  function gridOk(points, cols, rows) {
    return Number.isInteger(cols) && Number.isInteger(rows) && cols >= 1 && rows >= 1 && cols <= 16 && rows <= 16
      && Array.isArray(points) && points.length === (cols + 1) * (rows + 1);
  }
  /* The grid's own perspective (the homography of its corner points): the patches are made there, so a flat grid of
     a perspective quad is that quad. -> {H (or null: patches in plain space), Q: the points in that frame}. */
  function gridFrame(points, cols, rows) {
    const W = cols + 1, P = points.map(pt), c = [P[0], P[cols], P[rows * W + cols], P[rows * W]];
    const H = homography(UNIT, c), Hi = invert3(H);
    if (Hi) {
      const Q = new Array(P.length), w0 = Hi[6] * c[0][0] + Hi[7] * c[0][1] + Hi[8];
      let ok = true;
      for (let i = 0; i < P.length; i++) {
        const [x, y] = P[i], w = Hi[6] * x + Hi[7] * y + Hi[8];
        if (!(w * w0 > 1e-12)) { ok = false; break; }
        Q[i] = [(Hi[0] * x + Hi[1] * y + Hi[2]) / w, (Hi[3] * x + Hi[4] * y + Hi[5]) / w];
      }
      if (ok) return { H, Q };
    }
    return { H: null, Q: P };
  }
  /* gridFrame, kept per points array while its values stay the same (an editor asks warpPoint many times for one grid,
     and may change the array in place, so the values are compared, not only the array). */
  const frameCache = typeof WeakMap === 'function' ? new WeakMap() : null;
  function frameOf(points, cols, rows) {
    if (!frameCache) return gridFrame(points, cols, rows);
    const c = frameCache.get(points), n = points.length;
    if (c && c.cols === cols && c.rows === rows && c.flat.length === n * 2) {
      let same = true;
      for (let i = 0; i < n && same; i++) { const p = points[i]; same = !!p && c.flat[2 * i] === +p[0] && c.flat[2 * i + 1] === +p[1]; }
      if (same) return c.F;
    }
    const flat = new Float64Array(n * 2);
    for (let i = 0; i < n; i++) { const p = points[i]; flat[2 * i] = p ? +p[0] : NaN; flat[2 * i + 1] = p ? +p[1] : NaN; }
    const F = gridFrame(points, cols, rows);
    frameCache.set(points, { cols, rows, flat, F });
    return F;
  }
  function toFrame(H, out, o) {
    if (!H) return;
    const x = out[o], y = out[o + 1], w = H[6] * x + H[7] * y + H[8];
    out[o] = (H[0] * x + H[1] * y + H[2]) / w; out[o + 1] = (H[3] * x + H[4] * y + H[5]) / w;
  }
  function bezierGrid(points, cols, rows, u, v) {
    if (!gridOk(points, cols, rows)) return [NaN, NaN];
    const F = frameOf(points, cols, rows);
    const fu = clamp(num(u, 0), 0, 1) * cols, fv = clamp(num(v, 0), 0, 1) * rows;
    const ci = Math.min(Math.floor(fu), cols - 1), cj = Math.min(Math.floor(fv), rows - 1);
    cellNet(F.Q, cols, rows, ci, cj, NET);
    const out = [0, 0];
    evalNet(NET, fu - ci, fv - cj, out, 0);
    toFrame(F.H, out, 0);
    return out;
  }
  function corners4(a) {
    if (!Array.isArray(a) || a.length !== 4) return null;
    return a.map(pt);
  }
  /* A point of a warp ({kind: 'quad'|'grid', corners, cols, rows, points}) at u, v (0..1). */
  function warpPoint(warp, u, v) {
    const w = warp && typeof warp === 'object' ? warp : {};
    if (w.kind === 'grid' && gridOk(w.points, w.cols, w.rows)) return bezierGrid(w.points, w.cols, w.rows, u, v);
    const H = homography(UNIT, corners4(w.corners) || UNIT);
    return H ? project(H, num(u, 0), num(v, 0)) : [NaN, NaN];
  }
  /* The (cols+1) x (rows+1) points of a grid that equals the quad (evenly spaced through its homography). */
  function gridFromQuad(corners, cols, rows) {
    cols = clamp(Math.round(num(cols, 1)), 1, 16); rows = clamp(Math.round(num(rows, 1)), 1, 16);
    const H = homography(UNIT, corners4(corners) || UNIT) || homography(UNIT, UNIT);
    const out = [];
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) out.push(project(H, i / cols, j / rows));
    return out;
  }

  // ---- blends, looks, time
  /* The soft edge: x = distance from the edge, width = the edge's width (same unit). Smoothstep (s(t) + s(1-t) = 1)
     to the power 1/gamma: the pixel value whose light (value ^ gamma) is s, so two overlapping edges sum to even light. */
  function blendWeight(x, width, gamma) {
    width = num(width, 0); x = num(x, 0);
    if (!(width > 0) || x >= width) return 1;
    if (x <= 0) return 0;
    const t = x / width, s = t * t * (3 - 2 * t);
    return Math.pow(s, 1 / clamp(num(gamma, 2.2), 0.1, 10));
  }
  function alphaAt(a, now) {
    if (!Array.isArray(a) || a.length < 4) return 1;
    const from = num(+a[0], 1), to = num(+a[1], 1), start = num(+a[2], 0), len = num(+a[3], 0);
    if (!(len > 0)) return clamp(to, 0, 1);
    return clamp(from + (to - from) * clamp((now - start) / len, 0, 1), 0, 1);
  }
  function mediaTime(layer, now) {
    if (!layer) return 0;
    // before its base a playing item stands at `at` (a clip's first frame until its start); never below 0
    const rate = num(+layer.rate, 1), dt = now - num(+layer.base, 0);
    const t = num(+layer.at, 0) + (rate > 0 && dt < 0 ? 0 : dt * rate);
    return t > 0 ? t : 0;
  }
  function pickOffset(samples) {
    let best = null;
    for (const s of samples || []) {
      if (!s || !isFinite(s.t0) || !isFinite(s.t1) || !isFinite(s.server) || s.t1 < s.t0) continue;
      const rtt = s.t1 - s.t0;
      if (!best || rtt < best.rtt) best = { offset: s.server - (s.t0 + s.t1) / 2, rtt };
    }
    return best;
  }
  function localNow() {
    const p = root.performance;
    return p && p.timeOrigin ? p.timeOrigin + p.now() : Date.now();
  }
  async function clock(opts) {
    const base = (opts && opts.base) || '', n = (opts && opts.samples) || 5, samples = [];
    for (let i = 0; i < n; i++) {
      try {
        const t0 = localNow();
        const res = await fetch(base + '/api/time', { cache: 'no-store' });
        const t1 = localNow();
        const d = await res.json();
        if (res.ok && d && isFinite(d.t)) samples.push({ t0, t1, server: d.t * 1000 });
      } catch (e) { /* the server is away: fewer samples */ }
    }
    const best = pickOffset(samples);
    return best ? best.offset : null;
  }
  /* The sync pattern's frame number: whole 20 ms frames of server time, modulo 1 000 000 (integers only). */
  function syncFrame(ms) {
    const f = Math.floor(num(ms, 0) / SYNC_MS);
    return ((f % 1000000) + 1000000) % 1000000;
  }
  function syncDigits(frame) {
    let f = Math.floor(Math.abs(num(frame, 0))) % 1000000;
    const d = [0, 0, 0, 0, 0, 0];
    for (let k = 5; k >= 0; k--) { d[k] = f % 10; f = Math.floor(f / 10); }
    return d;
  }
  function testFor(test, outputId) {                           // live.test -> this output's pattern or null
    if (typeof test === 'string') return PATTERNS.includes(test) ? test : null;
    if (test && typeof test === 'object') {
      const own = outputId != null && Object.prototype.hasOwnProperty.call(test, outputId) ? test[outputId] : undefined;
      const v = own !== undefined ? own : test['*'];
      return typeof v === 'string' && PATTERNS.includes(v) ? v : null;
    }
    return null;
  }

  // ---- the canvas and the outputs
  function canvasSize(c) {
    const o = c && typeof c === 'object' && !Array.isArray(c) && c.canvas ? c.canvas : c;
    return [clamp(Math.round(num(o && +o.width, 1920)), 16, 32768), clamp(Math.round(num(o && +o.height, 1080)), 16, 32768)];
  }
  /* An output's region of the canvas [x, y, w, h] in canvas px (the whole canvas when it has none). */
  function regionOf(output, canvas) {
    const r = output && Array.isArray(output.region) ? output.region : null;
    if (r && r.length === 4 && r.every((v) => isFinite(+v)) && +r[2] > 0 && +r[3] > 0) return [+r[0], +r[1], +r[2], +r[3]];
    const [w, h] = canvasSize(canvas);
    return [0, 0, w, h];
  }
  function canvasToOutput(output, x, y, canvas) {
    const r = regionOf(output, canvas);
    return [(num(x, 0) - r[0]) / r[2], (num(y, 0) - r[1]) / r[3]];
  }
  function outputToCanvas(output, u, v, canvas) {
    const r = regionOf(output, canvas);
    return [r[0] + num(u, 0) * r[2], r[1] + num(v, 0) * r[3]];
  }
  /* The edge blend widths from overlapping regions, in each output's px: {id: {left, right, top, bottom}}. Two outputs
     side by side whose regions overlap ramp over the same canvas span, so their weights sum to 1 there. Takes the doc
     ({canvas, outputs}) or the outputs. */
  function autoBlend(doc) {
    const outs = (Array.isArray(doc) ? doc : doc && Array.isArray(doc.outputs) ? doc.outputs : []).filter((o) => o && o.id != null);
    const canvas = Array.isArray(doc) ? null : doc;
    const res = {};
    for (const o of outs) {
      const R = regionOf(o, canvas), W = num(+o.width, R[2]), H = num(+o.height, R[3]);
      const b = { left: 0, right: 0, top: 0, bottom: 0 };
      for (const p of outs) {
        if (p === o) continue;
        const Q = regionOf(p, canvas);
        const x0 = Math.max(R[0], Q[0]), x1 = Math.min(R[0] + R[2], Q[0] + Q[2]);
        const y0 = Math.max(R[1], Q[1]), y1 = Math.min(R[1] + R[3], Q[1] + Q[3]);
        const ow = x1 - x0, oh = y1 - y0;
        if (!(ow > 0 && oh > 0)) continue;
        if ((ow >= R[2] - 1e-6 && oh >= R[3] - 1e-6) || (ow >= Q[2] - 1e-6 && oh >= Q[3] - 1e-6)) continue;   // (one inside the other: no edge)
        const rcx = R[0] + R[2] / 2, rcy = R[1] + R[3] / 2, qcx = Q[0] + Q[2] / 2, qcy = Q[1] + Q[3] / 2;
        if (ow <= oh) {                                                     // side by side
          if (qcx > rcx) b.right = Math.max(b.right, (R[0] + R[2] - Q[0]) * W / R[2]);
          else b.left = Math.max(b.left, (Q[0] + Q[2] - R[0]) * W / R[2]);
        } else {                                                            // one above the other
          if (qcy > rcy) b.bottom = Math.max(b.bottom, (R[1] + R[3] - Q[1]) * H / R[3]);
          else b.top = Math.max(b.top, (Q[1] + Q[3] - R[1]) * H / R[3]);
        }
      }
      b.left = clamp(b.left, 0, W); b.right = clamp(b.right, 0, W); b.top = clamp(b.top, 0, H); b.bottom = clamp(b.bottom, 0, H);
      res[String(o.id)] = b;
    }
    return res;
  }
  /* The widths used for an output: auto (from overlaps) unless blend.auto is false; a manual side above 0 overrides. */
  function blendWidths(output, auto) {
    const b = output && output.blend && typeof output.blend === 'object' ? output.blend : {};
    const a = auto || { left: 0, right: 0, top: 0, bottom: 0 }, out = { gamma: clamp(num(+b.gamma, 2.2), 1, 3) };
    for (const k of ['left', 'right', 'top', 'bottom']) {
      const m = Math.max(0, num(+b[k], 0));
      out[k] = b.auto === false ? m : (m > 0 ? m : num(a[k], 0));
    }
    return out;
  }
  /* Regions for n projectors side by side across the canvas, overlapping by overlapPct % of a projector's width. */
  function split(canvas, n, overlapPct) {
    const [W, H] = canvasSize(canvas);
    n = clamp(Math.round(num(+n, 1)), 1, 8);
    const p = clamp(num(+overlapPct, 0), 0, 90) / 100;
    const w = W / (n - (n - 1) * p), step = w * (1 - p), out = [];
    for (let i = 0; i < n; i++) {
      const x = Math.round(i * step), x2 = i === n - 1 ? W : Math.round(i * step + w);
      out.push([x, 0, x2 - x, H]);
    }
    return out;
  }

  // ---- an edit patch (projection_doc with `set`)
  const SET_LISTS = { output: 'outputs', source: 'sources', scene: 'scenes', mapping: 'mappings' };
  function patchList(list, id, value) {                          // a new list: replaced, appended or deleted by id
    const arr = Array.isArray(list) ? list : [];
    const i = arr.findIndex((x) => x && typeof x === 'object' && String(x.id) === id);
    if (value === null) return i < 0 ? arr : arr.slice(0, i).concat(arr.slice(i + 1));
    const out = arr.slice();
    if (i < 0) out.push(value); else out[i] = value;
    return out;
  }
  /* The doc after an edit patch: set = [{kind, mapping?, id, value | null}], kinds canvas, output, source, scene, mapping
     and surface (in `mapping`). A value replaces the item with that id or is appended; null deletes it. Pure: the
     doc is not changed, and objects the patch doesn't touch are the same objects (so the renderer rebuilds only what
     changed). null when the patch can't be applied (an unknown kind, a surface of a missing mapping): read the doc. */
  function applySet(doc, set) {
    if (!doc || typeof doc !== 'object' || !Array.isArray(set)) return null;
    const out = Object.assign({}, doc);
    for (const e of set) {
      if (!e || typeof e !== 'object') return null;
      const value = e.value === undefined ? null : e.value;
      if (value !== null && (typeof value !== 'object' || Array.isArray(value))) return null;
      if (e.kind === 'canvas') { if (!value) return null; out.canvas = value; continue; }
      const id = e.id != null && typeof e.id !== 'object' ? String(e.id) : null;
      if (id === null) return null;
      if (value && value.id != null && String(value.id) !== id) return null;
      if (SET_LISTS[e.kind]) { out[SET_LISTS[e.kind]] = patchList(out[SET_LISTS[e.kind]], id, value); continue; }
      if (e.kind === 'surface') {
        const mid = e.mapping != null ? String(e.mapping) : null;
        const ms = Array.isArray(out.mappings) ? out.mappings : [];
        const i = ms.findIndex((m) => m && typeof m === 'object' && String(m.id) === mid);
        if (i < 0) return null;
        const m = Object.assign({}, ms[i], { surfaces: patchList(ms[i].surfaces, id, value) });
        out.mappings = ms.slice(); out.mappings[i] = m;
        continue;
      }
      return null;
    }
    return out;
  }

  // ================================================================ shaders
  const VS_LOOK = `#version 300 es
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec2 aUV;
uniform int uMode;
uniform vec4 uRegion;        // the drawn part of the canvas, canvas 0..1: x, y, w, h
uniform vec4 uRect;          // mode 4 (a label): its rect, canvas 0..1
uniform float uPoint;
out vec2 vC;
out vec2 vUV;
void main() {
  vec2 c = uMode == 4 ? uRect.xy + aPos * uRect.zw : aPos;
  vC = c;
  vUV = aUV;
  vec2 r = (c - uRegion.xy) / uRegion.zw;
  gl_Position = vec4(r.x * 2.0 - 1.0, 1.0 - r.y * 2.0, 0.0, 1.0);
  gl_PointSize = uPoint;
}`;

  const PATTERN_GLSL = `
float lineAt(float d, float w) { return 1.0 - smoothstep(w * 0.5 - 0.5, w * 0.5 + 0.5, d); }
float segD(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h);
}
// a seven-segment digit in a 0..1 box (y down)
float digit(int d, vec2 p) {
  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) return 0.0;
  int m = d == 0 ? 63 : d == 1 ? 6 : d == 2 ? 91 : d == 3 ? 79 : d == 4 ? 102 : d == 5 ? 109 : d == 6 ? 125 : d == 7 ? 7 : d == 8 ? 127 : 111;
  vec2 q = vec2(p.x * 0.6 + 0.2, p.y);
  float l = 0.25, r = 0.75, t = 0.1, mi = 0.5, bo = 0.9, s = 10.0;
  if ((m & 1) != 0) s = min(s, segD(q, vec2(l, t), vec2(r, t)));
  if ((m & 2) != 0) s = min(s, segD(q, vec2(r, t), vec2(r, mi)));
  if ((m & 4) != 0) s = min(s, segD(q, vec2(r, mi), vec2(r, bo)));
  if ((m & 8) != 0) s = min(s, segD(q, vec2(l, bo), vec2(r, bo)));
  if ((m & 16) != 0) s = min(s, segD(q, vec2(l, mi), vec2(l, bo)));
  if ((m & 32) != 0) s = min(s, segD(q, vec2(l, t), vec2(l, mi)));
  if ((m & 64) != 0) s = min(s, segD(q, vec2(l, mi), vec2(r, mi)));
  return s < 0.045 ? 1.0 : 0.0;
}
vec3 hue(float h) { return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0); }
const int P10[6] = int[6](100000, 10000, 1000, 100, 10, 1);
// p: the point in pattern px, S: the pattern's size in px, pw: pattern px per screen px
vec3 gridP(vec2 p, vec2 S, float pw) {
  float cell = max(4.0, S.y / 12.0);
  vec2 q = (p - S * 0.5) / cell;
  vec2 d = abs(fract(q + 0.5) - 0.5) * cell / pw;
  float g = max(lineAt(d.x, 1.0), lineAt(d.y, 1.0)) * 0.55;
  vec2 c = abs(p - S * 0.5) / pw;
  g = max(g, max(lineAt(c.x, 2.0), lineAt(c.y, 2.0)));
  float e = min(min(p.x, S.x - p.x), min(p.y, S.y - p.y)) / pw;
  g = max(g, lineAt(e, 4.0));
  float len = length(S);
  float d1 = abs(p.x * S.y - p.y * S.x) / len / pw;
  float d2 = abs(p.x * S.y + p.y * S.x - S.x * S.y) / len / pw;
  g = max(g, max(lineAt(d1, 1.0), lineAt(d2, 1.0)) * 0.35);
  float r = min(S.x, S.y) * 0.45;
  g = max(g, lineAt(abs(length(p - S * 0.5) - r) / pw, 2.0) * 0.8);
  return vec3(g);
}
vec3 barsP(vec2 p, vec2 S) {
  vec2 uv = p / S;
  if (uv.y < 0.67) {
    int i = int(floor(uv.x * 7.0));
    vec3 c = i == 0 ? vec3(1.0) : i == 1 ? vec3(1.0, 1.0, 0.0) : i == 2 ? vec3(0.0, 1.0, 1.0) : i == 3 ? vec3(0.0, 1.0, 0.0)
      : i == 4 ? vec3(1.0, 0.0, 1.0) : i == 5 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0);
    return c * 0.75;
  }
  return vec3(floor(clamp(uv.x, 0.0, 0.999) * 11.0) / 10.0);
}
vec3 counter(vec2 p, vec4 box, int frame, float pw) {    // six digits in box (x, y, w, h), and ten tenth boxes under it
  vec2 q = (p - box.xy) / box.zw;
  vec3 c = vec3(0.0);
  if (q.y >= 0.0 && q.y <= 1.0 && q.x >= 0.0 && q.x < 1.0) {
    int k = int(floor(q.x * 6.0));
    int dg = (frame / P10[k]) % 10;
    if (digit(dg, vec2(fract(q.x * 6.0), q.y)) > 0.5) c = vec3(1.0);
  }
  if (q.y > 1.25 && q.y < 1.55 && q.x >= 0.0 && q.x < 1.0) {
    int i = int(floor(q.x * 10.0));
    if (abs(fract(q.x * 10.0) - 0.5) < 0.4) c = i == (frame / 5) % 10 ? vec3(1.0, 0.25, 0.3) : vec3(0.18);
  }
  return c;
}
vec4 counterBox(vec4 r) {                                // a counter box centred in a rect (x, y, w, h)
  float h = min(r.w * 0.2, r.z / 6.0 * 1.3);
  float w = h * 0.62 * 6.0;
  return vec4(r.x + r.z * 0.5 - w * 0.5, r.y + r.w * 0.4 - h * 0.5, w, h);
}
float syncBar(vec2 p, vec2 S, float t, float pw) {
  float x = fract(t / 4.0) * S.x;
  return abs(p.x - x) < max(3.0 * pw, S.x * 0.006) ? 1.0 : 0.0;
}
`;

  const FS_LOOK = `#version 300 es
precision highp float;
precision highp int;
in vec2 vC;
in vec2 vUV;
uniform int uMode;           // 0 surface quad, 1 surface grid, 2 stencil only, 3 point marker, 4 label, 5 canvas pattern
uniform mat3 uInv;           // canvas 0..1 -> surface u, v (quads)
uniform mat3 uCrop;          // surface u, v -> source 0..1
uniform int uKind;           // 0 black, 1 texture, 2 colour, 3 pattern, 4 failed (dim grid)
uniform int uPat;            // 0 grid, 1 bars, 2 blend, 3 numbers, 4 sync
uniform vec3 uCol;
uniform sampler2D uTex;
uniform sampler2D uLabel;
uniform vec4 uLabelSrc;
uniform float uOpacity;
uniform vec2 uSize;          // the feed's virtual size in px (patterns on a surface)
uniform vec2 uCanvas;        // the canvas in px
uniform vec4 uRegions[8];    // the outputs' regions, canvas px
uniform int uRegionN;
uniform float uTime;         // server s modulo 1000
uniform int uFrame;          // syncFrame()
uniform float uIndex;
uniform int uOutline;
uniform vec3 uOutlineCol;
out vec4 frag;
${PATTERN_GLSL}
float regionLines(vec2 p, float pw, float w) {
  float l = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i >= uRegionN) break;
    vec4 r = uRegions[i];
    vec2 a = abs(p - (r.xy + r.zw * 0.5)) - r.zw * 0.5;
    float d = abs(max(a.x, a.y));
    if (a.x <= 1.0 * pw || a.y <= 1.0 * pw) l = max(l, lineAt(d / pw, w));
  }
  return l;
}
vec3 canvasPattern(int k, vec2 p, float pw) {
  vec2 S = uCanvas;
  if (k == 0) return gridP(p, S, pw);
  if (k == 1) return barsP(p, S);
  if (k == 2) return mix(vec3(0.5), vec3(0.25), regionLines(p, pw, 2.0));
  if (k == 3) return max(vec3(0.06), vec3(regionLines(p, pw, 3.0)) * vec3(1.0, 0.3, 0.34));
  vec3 c = vec3(syncBar(p, S, uTime, pw));
  for (int i = 0; i < 8; i++) {
    if (i >= uRegionN) break;
    c = max(c, counter(p, counterBox(uRegions[i]), uFrame, pw));
  }
  return max(c, vec3(regionLines(p, pw, 2.0) * 0.5));
}
vec3 feedPattern(int k, vec2 st, float pw) {
  vec2 p = st * uSize;
  if (k == 0) return gridP(p, uSize, pw);
  if (k == 1) return barsP(p, uSize);
  if (k == 2) return vec3(0.5);
  if (k == 3) {
    float e = min(min(p.x, uSize.x - p.x), min(p.y, uSize.y - p.y)) / pw;
    return mix(hue(fract(uIndex * 0.618034)) * 0.45, vec3(1.0), lineAt(e, 6.0));
  }
  vec3 c = vec3(syncBar(p, uSize, uTime, pw));
  c = max(c, counter(p, counterBox(vec4(0.0, 0.0, uSize)), uFrame, pw));
  return c;
}
void main() {
  if (uMode == 2) { frag = vec4(0.0); return; }
  if (uMode == 3) {                                       // a warp point marker: a ring with a dot
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float a = (d > 0.62 && d < 0.95) || d < 0.22 ? 1.0 : 0.0;
    if (a == 0.0) discard;
    frag = vec4(uOutlineCol, 1.0);
    return;
  }
  if (uMode == 4) {
    vec4 t = texture(uLabel, uLabelSrc.xy + vUV * uLabelSrc.zw);
    frag = vec4(t.rgb * t.a, t.a);
    return;
  }
  if (uMode == 5) {
    vec2 p = vC * uCanvas;
    float pw = max(max(fwidth(p.x), fwidth(p.y)), 1e-4);
    frag = vec4(canvasPattern(uPat, p, pw), 1.0);
    return;
  }
  vec2 uv;
  if (uMode == 0) {
    vec3 h = uInv * vec3(vC, 1.0);
    if (h.z <= 0.0) discard;
    uv = h.xy / h.z;
  } else {
    uv = vUV;
  }
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) discard;
  if (uOutline == 1) {
    vec2 fw = max(fwidth(uv), vec2(1e-6));
    float d = min(min(uv.x, 1.0 - uv.x) / fw.x, min(uv.y, 1.0 - uv.y) / fw.y);
    if (d > 2.0) discard;
    frag = vec4(uOutlineCol, 1.0);
    return;
  }
  vec3 s = uCrop * vec3(uv, 1.0);
  vec2 st = s.xy / s.z;
  vec3 c = vec3(0.0);
  if (uKind == 1) c = texture(uTex, st).rgb;
  else if (uKind == 2) c = uCol;
  else if (uKind == 3 || uKind == 4) {
    vec2 sp = st * uSize;
    float pw = max(max(fwidth(sp.x), fwidth(sp.y)), 1e-4);
    c = uKind == 3 ? feedPattern(uPat, st, pw) : gridP(sp, uSize, pw) * 0.5;
  }
  frag = vec4(c * uOpacity, uOpacity);
}`;

  const VS_OUT = `#version 300 es
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec2 aUV;
out vec2 vO;
out vec2 vUV;
void main() {
  vO = aPos;
  vUV = aUV;
  gl_Position = vec4(aPos.x * 2.0 - 1.0, 1.0 - aPos.y * 2.0, 0.0, 1.0);
}`;

  const FS_OUT = `#version 300 es
precision highp float;
in vec2 vO;
in vec2 vUV;
uniform int uMode;           // 0 quad (region u, v from uInv), 1 grid (from the mesh), 2 stencil only
uniform mat3 uInv;           // output 0..1 -> region u, v
uniform sampler2D uL0;
uniform sampler2D uL1;
uniform vec2 uW;             // the looks' weights
uniform vec4 uBlend;         // soft edge widths, fractions of the region: left, right, top, bottom
uniform float uGamma;
out vec4 frag;
float edge(float x, float w) {
  if (w <= 0.0) return 1.0;
  float t = clamp(x / w, 0.0, 1.0);
  return pow(t * t * (3.0 - 2.0 * t), 1.0 / uGamma);
}
void main() {
  if (uMode == 2) { frag = vec4(0.0); return; }
  vec2 r;
  if (uMode == 0) {
    vec3 h = uInv * vec3(vO, 1.0);
    if (h.z <= 0.0) discard;
    r = h.xy / h.z;
  } else {
    r = vUV;
  }
  if (r.x < 0.0 || r.y < 0.0 || r.x > 1.0 || r.y > 1.0) discard;
  vec2 t = vec2(r.x, 1.0 - r.y);
  vec3 c = texture(uL0, t).rgb * uW.x;
  if (uW.y > 0.0) c += texture(uL1, t).rgb * uW.y;
  float w = edge(r.x, uBlend.x) * edge(1.0 - r.x, uBlend.y) * edge(r.y, uBlend.z) * edge(1.0 - r.y, uBlend.w);
  frag = vec4(min(c, vec3(1.0)) * w, 1.0);
}`;

  // the short form drawn in the picture (the full line is in the window bar and status().errors)
  const SHORT = {
    en: { cam_https: 'Camera needs https', cam_none: 'Camera not found', cam_nocam: 'Camera not found', cam_blocked: 'Camera blocked',
      cam_busy: 'Camera in use', cam_lost: 'Camera disconnected', cam_fail: 'Camera failed', media_gone: 'File not in library',
      media_old: 'File: upload again', media_wait: 'File being prepared', media_codec: 'Format not supported', media_fail: 'File failed to load',
      media_novideo: 'No decodable video', image_fail: 'Image failed to load', source_gone: 'Feed deleted' },
    sv: { cam_https: 'Kameran kräver https', cam_none: 'Kameran hittades inte', cam_nocam: 'Kameran hittades inte', cam_blocked: 'Kameran blockerad',
      cam_busy: 'Kameran används', cam_lost: 'Kameran bortkopplad', cam_fail: 'Kamerafel', media_gone: 'Filen saknas i biblioteket',
      media_old: 'Ladda upp filen igen', media_wait: 'Filen förbereds', media_codec: 'Formatet stöds inte', media_fail: 'Filen gick inte att läsa',
      media_novideo: 'Ingen avkodbar video', image_fail: 'Bilden gick inte att läsa', source_gone: 'Flödet borttaget' },
  };
  const shortCache = new Map();
  function shortOf(msg) {                                       // a full line -> its short form (else the line itself)
    msg = String(msg);
    if (shortCache.has(msg)) return shortCache.get(msg);
    let out = msg;
    for (const l of ['en', 'sv']) {
      for (const k of Object.keys(SHORT[l])) {
        const re = new RegExp('^' + STR[l][k].replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\w+\}/g, '.*') + '$');
        if (re.test(msg)) { out = SHORT[l][k]; break; }
      }
      if (out !== msg) break;
    }
    if (shortCache.size > 64) shortCache.clear();
    shortCache.set(msg, out);
    return out;
  }
  // ================================================================ strings (lines drawn on a surface)
  const STR = {
    en: {
      cam_https: 'Cameras need https or localhost', cam_none: 'No camera named "{l}" on this computer',
      cam_blocked: 'Camera access is blocked in this browser', cam_busy: 'The camera is in use by another program',
      cam_lost: 'The camera was disconnected', cam_nocam: 'No camera on this computer', cam_fail: 'The camera could not be opened', cam_off: 'Camera: {l}',
      media_gone: '{n} is not in this server\'s media library', media_old: 'LEDs only: upload it again for projectors',
      media_wait: 'The file is still being prepared', media_codec: 'This browser cannot play this file ({c})',
      media_fail: 'The file could not be loaded', media_novideo: 'No video track this browser can decode',
      image_fail: 'The image could not be loaded', media_off: 'Video: {n}', source_gone: 'The feed was deleted',
      no_output: 'No projector named {o} in this project', no_mapping: 'No mapping named "{m}" in this project',
      webgl: 'WebGL2 is not available in this browser',
    },
    sv: {
      cam_https: 'Kameror kräver https eller localhost', cam_none: 'Ingen kamera med namnet "{l}" på den här datorn',
      cam_blocked: 'Kameran är blockerad i den här webbläsaren', cam_busy: 'Kameran används av ett annat program',
      cam_lost: 'Kameran kopplades bort', cam_nocam: 'Ingen kamera på den här datorn', cam_fail: 'Kameran gick inte att öppna', cam_off: 'Kamera: {l}',
      media_gone: '{n} finns inte i serverns mediebibliotek', media_old: 'Bara lysdioder: ladda upp den igen för projektorer',
      media_wait: 'Filen förbereds fortfarande', media_codec: 'Webbläsaren kan inte spela upp filen ({c})',
      media_fail: 'Filen gick inte att läsa in', media_novideo: 'Inget videospår som webbläsaren kan avkoda',
      image_fail: 'Bilden gick inte att läsa in', media_off: 'Video: {n}', source_gone: 'Flödet är borttaget',
      no_output: 'Ingen projektor med namnet {o} i projektet', no_mapping: 'Ingen mappning med namnet "{m}" i projektet',
      webgl: 'WebGL2 finns inte i den här webbläsaren',
    },
  };
  function lang() {
    const l = (root.document && root.document.documentElement.lang) || (root.navigator && root.navigator.language) || 'en';
    return /^sv/i.test(l) ? 'sv' : 'en';
  }
  function tr(key, vars) {
    const s = (STR[lang()] || STR.en)[key] || STR.en[key] || key;
    return s.replace(/\{(\w+)\}/g, (m, k) => (vars && vars[k] != null ? String(vars[k]) : ''));
  }

  const IMAGE_EXT = /^(png|jpe?g|webp|gif|bmp|avif|apng)$/i;
  const ANIM_EXT = /^(gif|webp|avif|apng|png)$/i;
  const LABEL_W = 1024, LABEL_H = 96, LABEL_ROWS = 64;
  const HOLD_MAX = 3000;                                       // ms: a cut holds the outgoing picture at most this long
  const HOLD_FADE = 1;                                         // s: (only for changes with a fade up to this)
  const WAIT_MAX = 1000;                                       // ms: a longer fade keeps the outgoing look at full weight
                                                               // until the incoming media has a frame, at most this long
  const MATCH = 0.15;                                          // s: one <video> serves two uses closer than this

  function hexColor(s) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(s || '').trim());
    const v = m ? parseInt(m[1], 16) : 0;
    return new Float32Array([(v >> 16 & 255) / 255, (v >> 8 & 255) / 255, (v & 255) / 255]);
  }
  function setMat(dst, m) {                                    // row-major -> GLSL's column-major
    dst[0] = m[0]; dst[1] = m[3]; dst[2] = m[6];
    dst[3] = m[1]; dst[4] = m[4]; dst[5] = m[7];
    dst[6] = m[2]; dst[7] = m[5]; dst[8] = m[8];
  }

  // ================================================================ the renderer
  function renderer(canvas, opts) {
    opts = opts || {};
    const outputId = opts.output != null ? String(opts.output) : null;
    const view = opts.view === 'canvas' || opts.view === 'source' ? opts.view : (outputId != null ? 'output' : 'canvas');
    const sourceView = opts.source != null ? String(opts.source) : null;
    const base = opts.base || '';
    const allowCam = opts.cameras !== false, allowVideo = opts.video !== false, waitLive = !!opts.waitLive;
    const maxSize = num(opts.maxSize, 0);

    let gl = null, P1 = null, P2 = null, U1 = {}, U2 = {}, blackTex = null, labelTex = null, quadVao = null, quadVbo = null;
    let msaa = null, looksFb = [null, null], fbW = 0, fbH = 0, samples = 4;
    let destroyed = false, lost = false, fatal = null;
    let doc = null, cw = 1920, ch = 1080, output = null, region = [0, 0, 1920, 1080];
    let sourcesById = new Map(), mappingsById = new Map(), colors = new Map(), outputsList = [];
    const surfRecs = new Map();                                // "<mapping>/<surface>" -> geometry and GPU buffers
    let outRec = null;                                         // the output stage's mesh, masks and blend
    let state = null, lastRev = -Infinity, localPattern = null, selected = null;
    let plan = null, held = null, heldSince = 0;
    let offset = 0, dirty = true, anim = false, frameNo = 0, drawn = 0, replan = false;
    const entries = new Map();                                 // key -> video (per source and time line), image, camera
    let entryList = [];
    let mediaInfo = null, mediaAt = 0, mediaBusy = null, mediaSig = null;
    let mediaFails = 0, mediaTried = 0;                                        // failed list reads in a row (the wait doubles, to 32 s)
    const retries = new Map();                                 // "<source>|<media>" -> network retries so far
    const mediaNames = new Map();                              // id -> file name, from every list read (after a delete too)
    const regionsU = new Float32Array(32);
    let regionN = 0;
    const blendU = new Float32Array(4);
    let gammaU = 2.2;
    const regionVec = new Float32Array(4);
    let outlineCol = [1, 0.3, 0.34];
    const labels = [];                                         // this frame's labels (reused slots)
    let labelN = 0;
    const labelRows = new Map();                               // text -> {row, w}
    const labelCanvas = root.document ? root.document.createElement('canvas') : null;
    if (labelCanvas) { labelCanvas.width = LABEL_W; labelCanvas.height = LABEL_H; }
    const lctx = labelCanvas ? labelCanvas.getContext('2d') : null;
    const W2 = new Float32Array(2);

    // ---------------------------------------------------------- GL
    function compile(vs, fs, names) {
      const sh = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s));
        return s;
      };
      const p = gl.createProgram();
      gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
      gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p));
      const U = {};
      for (const n of names) U[n] = gl.getUniformLocation(p, n);
      return [p, U];
    }
    function initGL() {
      gl = canvas.getContext('webgl2', { alpha: false, antialias: true, stencil: true, depth: false,
        premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
      if (!gl) { fatal = tr('webgl'); return false; }
      try {
        [P1, U1] = compile(VS_LOOK, FS_LOOK, ['uMode', 'uRegion', 'uRect', 'uPoint', 'uInv', 'uCrop', 'uKind', 'uPat', 'uCol',
          'uTex', 'uLabel', 'uLabelSrc', 'uOpacity', 'uSize', 'uCanvas', 'uRegions', 'uRegionN', 'uTime', 'uFrame', 'uIndex',
          'uOutline', 'uOutlineCol']);
        [P2, U2] = compile(VS_OUT, FS_OUT, ['uMode', 'uInv', 'uL0', 'uL1', 'uW', 'uBlend', 'uGamma']);
      } catch (e) {
        console.error('projection: shader', e);
        fatal = tr('webgl'); return false;
      }
      gl.useProgram(P1); gl.uniform1i(U1.uTex, 0); gl.uniform1i(U1.uLabel, 2);
      gl.useProgram(P2); gl.uniform1i(U2.uL0, 0); gl.uniform1i(U2.uL1, 1);
      blackTex = makeTex();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
      labelTex = makeTex();
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, LABEL_W, LABEL_H * LABEL_ROWS);
      labelRows.clear();
      quadVao = gl.createVertexArray(); quadVbo = gl.createBuffer();
      gl.bindVertexArray(quadVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, quadVbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 0, 1, 1, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
      gl.bindVertexArray(null);
      msaa = null; looksFb = [null, null]; fbW = fbH = 0;
      return true;
    }
    function makeTex() {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    }
    /* The look pictures: two single-sampled targets (textures for the output pass) and one multisampled target with a
       stencil (drawn into, then resolved into a look's texture). Sized to the picture. */
    function ensureTargets(w, h) {
      if (fbW === w && fbH === h && looksFb[0]) return;
      freeTargets();
      fbW = w; fbH = h;
      for (let i = 0; i < 2; i++) {
        const tex = makeTex();
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
        const fb = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        let st = null;
        if (!samples) {                                      // (no MSAA: draw straight into it, with its own stencil)
          st = gl.createRenderbuffer();
          gl.bindRenderbuffer(gl.RENDERBUFFER, st);
          gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH24_STENCIL8, w, h);
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, st);
        }
        looksFb[i] = { tex, fb, st };
      }
      if (samples) {
        try {
          const max = gl.getParameter(gl.MAX_SAMPLES) || 0;
          const n = Math.min(samples, max);
          if (n < 2) throw new Error('no MSAA');
          const fb = gl.createFramebuffer(), col = gl.createRenderbuffer(), st = gl.createRenderbuffer();
          gl.bindRenderbuffer(gl.RENDERBUFFER, col);
          gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, gl.RGBA8, w, h);
          gl.bindRenderbuffer(gl.RENDERBUFFER, st);
          gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, gl.DEPTH24_STENCIL8, w, h);
          gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, col);
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, st);
          if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('incomplete');
          msaa = { fb, col, st };
        } catch (e) {
          samples = 0; freeTargets(); gl.bindFramebuffer(gl.FRAMEBUFFER, null); ensureTargets(w, h); return;
        }
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    function freeTargets() {
      if (!gl) return;
      for (const t of looksFb) if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); if (t.st) gl.deleteRenderbuffer(t.st); }
      if (msaa) { gl.deleteFramebuffer(msaa.fb); gl.deleteRenderbuffer(msaa.col); gl.deleteRenderbuffer(msaa.st); }
      looksFb = [null, null]; msaa = null; fbW = fbH = 0;
    }
    function onLost(e) { e.preventDefault(); lost = true; }
    function onRestored() {
      lost = false;
      for (const r of surfRecs.values()) dropGeo(r, true);
      if (outRec) dropGeo(outRec, true);
      for (const en of entries.values()) { en.tex = null; en.fresh = true; }
      looksFb = [null, null]; msaa = null; fbW = fbH = 0; samples = 4;
      if (initGL()) { outRec = null; buildOutput(); dirty = true; }
    }
    canvas.addEventListener('webglcontextlost', onLost);
    canvas.addEventListener('webglcontextrestored', onRestored);
    try {
      if (root.theme && typeof root.theme.color === 'function') {
        const c = hexColor(root.theme.color('--stage-accent'));          // outlines and markers: red on the dark stage
        if (c[0] + c[1] + c[2] > 0) outlineCol = [c[0], c[1], c[2]];
      }
    } catch (e) { /* the default */ }
    initGL();

    // ---------------------------------------------------------- geometry (a surface on the canvas, or the output stage)
    /* A warp into a mesh: quads draw their bounding box and map each pixel back through the inverse homography (exact);
       grids are a mesh of 16 segments per cell carrying u, v. Positions in the warp's own 0..1 space. */
    function buildMesh(r, warp, sx, sy, k) {                   // k: picture px per unit of sx, sy
      const w = warp && typeof warp === 'object' ? warp : {};
      const cols = Math.round(num(+w.cols, 0)), rows = Math.round(num(+w.rows, 0));
      let data, index;
      r.ok = true;
      if (w.kind === 'grid' && gridOk(w.points, cols, rows)) {
        r.mode = 1;
        // segments per cell from its size on the picture: ceil(cellPx / 8), 2..16
        let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
        for (const p of w.points) { const q = pt(p); bx0 = Math.min(bx0, q[0]); by0 = Math.min(by0, q[1]); bx1 = Math.max(bx1, q[0]); by1 = Math.max(by1, q[1]); }
        const cellPx = Math.max((bx1 - bx0) * sx / cols, (by1 - by0) * sy / rows) * (num(k, 1) || 1);
        const SEG = clamp(Math.ceil(cellPx / 8), 2, 16), nx = cols * SEG + 1, ny = rows * SEG + 1;
        data = new Float32Array(nx * ny * 4);
        const tmp = [0, 0], F = gridFrame(w.points, cols, rows);
        for (let cj = 0; cj < rows; cj++) {
          for (let ci = 0; ci < cols; ci++) {
            cellNet(F.Q, cols, rows, ci, cj, NET);
            for (let b = (cj ? 1 : 0); b <= SEG; b++) {
              for (let a = (ci ? 1 : 0); a <= SEG; a++) {
                evalNet(NET, a / SEG, b / SEG, tmp, 0);
                toFrame(F.H, tmp, 0);
                const gx = ci * SEG + a, gy = cj * SEG + b, o = (gy * nx + gx) * 4;
                data[o] = tmp[0]; data[o + 1] = tmp[1]; data[o + 2] = gx / (nx - 1); data[o + 3] = gy / (ny - 1);
              }
            }
          }
        }
        index = new Uint32Array((nx - 1) * (ny - 1) * 6);
        let ii = 0;
        for (let y = 0; y < ny - 1; y++) {
          for (let x = 0; x < nx - 1; x++) {
            const i0 = y * nx + x, i1 = i0 + 1, i2 = i0 + nx, i3 = i2 + 1;
            index[ii++] = i0; index[ii++] = i1; index[ii++] = i2; index[ii++] = i1; index[ii++] = i3; index[ii++] = i2;
          }
        }
        r.count = index.length;
        const P = (gx, gy) => { const o = (gy * nx + gx) * 4; return [data[o] * sx, data[o + 1] * sy]; };
        const len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
        r.size[0] = Math.max(1, (len(P(0, 0), P(nx - 1, 0)) + len(P(0, ny - 1), P(nx - 1, ny - 1))) / 2);
        r.size[1] = Math.max(1, (len(P(0, 0), P(0, ny - 1)) + len(P(nx - 1, 0), P(nx - 1, ny - 1))) / 2);
        r.points = w.points.map(pt);
        let cx = 0, cy = 0;
        for (const p of r.points) { cx += p[0]; cy += p[1]; }
        r.centre[0] = cx / r.points.length; r.centre[1] = cy / r.points.length;
      } else {
        r.mode = 0;
        const C = corners4(w.corners) || UNIT;
        const inv = invert3(homography(UNIT, C));
        if (!inv) { r.ok = false; }
        else {
          const cx = (C[0][0] + C[1][0] + C[2][0] + C[3][0]) / 4, cy = (C[0][1] + C[1][1] + C[2][1] + C[3][1]) / 4;
          if (inv[6] * cx + inv[7] * cy + inv[8] < 0) for (let i = 0; i < 9; i++) inv[i] = -inv[i];
          setMat(r.inv, inv);
          r.centre[0] = cx; r.centre[1] = cy;
        }
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const c of C) { x0 = Math.min(x0, c[0]); y0 = Math.min(y0, c[1]); x1 = Math.max(x1, c[0]); y1 = Math.max(y1, c[1]); }
        data = new Float32Array([x0, y0, 0, 0, x1, y0, 0, 0, x0, y1, 0, 0, x1, y1, 0, 0]);
        index = new Uint32Array([0, 1, 2, 1, 3, 2]);
        r.count = r.ok && x1 > x0 && y1 > y0 ? 6 : 0;
        const S = C.map((c) => [c[0] * sx, c[1] * sy]);
        const len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
        r.size[0] = Math.max(1, (len(S[0], S[1]) + len(S[3], S[2])) / 2);
        r.size[1] = Math.max(1, (len(S[0], S[3]) + len(S[1], S[2])) / 2);
        r.points = C;
      }
      if (!r.vao) { r.vao = gl.createVertexArray(); r.vbo = gl.createBuffer(); r.ibo = gl.createBuffer(); }
      gl.bindVertexArray(r.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, r.vbo);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, r.ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      // the warp's points as markers (the grid pattern)
      const pts = new Float32Array(r.points.length * 4);
      r.points.forEach((p, i) => { pts[i * 4] = p[0]; pts[i * 4 + 1] = p[1]; });
      if (!r.pvao) { r.pvao = gl.createVertexArray(); r.pvbo = gl.createBuffer(); }
      gl.bindVertexArray(r.pvao);
      gl.bindBuffer(gl.ARRAY_BUFFER, r.pvbo);
      gl.bufferData(gl.ARRAY_BUFFER, pts, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
      gl.bindVertexArray(null);
      r.pcount = r.points.length;
    }
    function buildMasks(r, masks) {
      for (const m of r.masks) { gl.deleteVertexArray(m.vao); gl.deleteBuffer(m.vbo); }
      r.masks = []; r.maskInvert = false;
      for (const m of Array.isArray(masks) ? masks.slice(0, 8) : []) {
        const p = m && Array.isArray(m.points) ? m.points.slice(0, 64).map(pt) : [];
        if (p.length < 3) continue;
        const arr = new Float32Array(p.length * 4);
        p.forEach((q, i) => { arr[i * 4] = q[0]; arr[i * 4 + 1] = q[1]; });
        const vao = gl.createVertexArray(), vbo = gl.createBuffer();
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
        gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
        gl.bindVertexArray(null);
        r.masks.push({ vao, vbo, count: p.length, invert: !!m.invert });
        if (m.invert) r.maskInvert = true;
      }
    }
    function newGeo() {
      return { ok: false, mode: 0, vao: null, vbo: null, ibo: null, count: 0, pvao: null, pvbo: null, pcount: 0, points: [],
        inv: new Float32Array(9), crop: new Float32Array(9), size: [1, 1], centre: [0.5, 0.5], masks: [], maskInvert: false,
        key: null, s: null, opacity: 1, visible: true, index: 0, cropScale: [1, 1], name: '' };
    }
    function dropGeo(r, ctxGone) {
      if (gl && !ctxGone) {
        if (r.vao) { gl.deleteVertexArray(r.vao); gl.deleteBuffer(r.vbo); gl.deleteBuffer(r.ibo); }
        if (r.pvao) { gl.deleteVertexArray(r.pvao); gl.deleteBuffer(r.pvbo); }
        for (const m of r.masks) { gl.deleteVertexArray(m.vao); gl.deleteBuffer(m.vbo); }
      }
      r.vao = r.vbo = r.ibo = r.pvao = r.pvbo = null; r.masks = []; r.ok = false; r.key = null;
    }
    /* A surface's geometry, built when first drawn and again only when its data changed (an editor drag moves one). */
    function surfGeo(mid, s, index) {
      const id = mid + '/' + s.id;
      let r = surfRecs.get(id);
      if (!r) { r = newGeo(); surfRecs.set(id, r); }
      if (r.s === s && r.vao) return r;
      let key;
      try { key = JSON.stringify([s.warp, s.crop, s.masks, cw, ch, Math.round(pxScale() * 100)]); } catch (e) { key = null; }
      r.s = s; r.index = index; r.name = s.name != null ? String(s.name) : String(s.id);
      r.opacity = clamp(num(+s.opacity, 1), 0, 1); r.visible = s.visible !== false;
      if (key !== null && key === r.key && r.vao) return r;
      r.key = key;
      if (!gl || lost) return r;
      buildMesh(r, s.warp, cw, ch, pxScale());
      buildMasks(r, s.masks);
      const crop = corners4(s.crop) || UNIT;
      setMat(r.crop, homography(UNIT, crop) || homography(UNIT, UNIT));
      let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
      for (const c of crop) { x0 = Math.min(x0, c[0]); y0 = Math.min(y0, c[1]); x1 = Math.max(x1, c[0]); y1 = Math.max(y1, c[1]); }
      r.cropScale[0] = 1 / Math.max(0.01, x1 - x0); r.cropScale[1] = 1 / Math.max(0.01, y1 - y0);
      return r;
    }
    function buildOutput() {
      if (!gl || lost) return;
      if (!outRec) outRec = newGeo();
      if (view !== 'output' || !output) {
        let key = 'id';
        if (outRec.key !== key) { outRec.key = key; buildMesh(outRec, { kind: 'quad', corners: UNIT }, fbW || 1, fbH || 1); buildMasks(outRec, []); }
        blendU.fill(0); gammaU = 2.2;
        return;
      }
      let key;
      try { key = JSON.stringify([output.warp, output.masks, fbW]); } catch (e) { key = null; }
      if (key === null || key !== outRec.key) {
        outRec.key = key;
        buildMesh(outRec, output.warp, num(+output.width, 1920), num(+output.height, 1080), (fbW || 1) / Math.max(1, num(+output.width, 1920)));
        buildMasks(outRec, output.masks);
      }
      const bw = blendWidths(output, autoBlend(doc)[String(output.id)]);
      const ow = Math.max(1, num(+output.width, 1)), oh = Math.max(1, num(+output.height, 1));
      blendU[0] = clamp(bw.left / ow, 0, 1); blendU[1] = clamp(bw.right / ow, 0, 1);
      blendU[2] = clamp(bw.top / oh, 0, 1); blendU[3] = clamp(bw.bottom / oh, 0, 1);
      gammaU = bw.gamma;
    }

    // ---------------------------------------------------------- the section
    function setup(d) {
      doc = d && typeof d === 'object' ? d : {};
      [cw, ch] = canvasSize(doc);
      outputsList = (Array.isArray(doc.outputs) ? doc.outputs : []).filter((o) => o && typeof o === 'object' && o.id != null);
      output = outputId != null ? outputsList.find((o) => String(o.id) === outputId) || null : null;
      sourcesById = new Map(); colors = new Map();
      for (const s of Array.isArray(doc.sources) ? doc.sources : []) {
        if (!s || typeof s !== 'object' || s.id == null) continue;
        sourcesById.set(String(s.id), s);
        if (s.kind === 'color') colors.set(s, hexColor(s.color));
      }
      mappingsById = new Map();
      for (const m of Array.isArray(doc.mappings) ? doc.mappings : []) if (m && typeof m === 'object' && m.id != null) mappingsById.set(String(m.id), m);
      // drop geometry of surfaces that are gone
      const keep = new Set();
      for (const [mid, m] of mappingsById) for (const s of Array.isArray(m.surfaces) ? m.surfaces : []) if (s && s.id != null) keep.add(mid + '/' + s.id);
      for (const [k, r] of surfRecs) if (!keep.has(k)) { dropGeo(r); surfRecs.delete(k); }
      // the picture's size and region
      region = view === 'output' && output ? regionOf(output, doc) : [0, 0, cw, ch];
      let pw, ph;
      if (view === 'output') { pw = output ? num(+output.width, 1920) : 1920; ph = output ? num(+output.height, 1080) : 1080; }
      else if (view === 'canvas') { pw = cw; ph = ch; }
      else { const ms = sourceSize(); pw = ms[0]; ph = ms[1]; }
      const sc = maxSize > 0 ? Math.min(1, maxSize / Math.max(pw, ph)) : 1;
      const W = clamp(Math.round(pw * sc), 1, 8192), H = clamp(Math.round(ph * sc), 1, 8192);
      if (canvas.width !== W) canvas.width = W;
      if (canvas.height !== H) canvas.height = H;
      regionN = 0;
      for (const o of outputsList.slice(0, 8)) {
        const r = regionOf(o, doc);
        regionsU.set(r, regionN * 4); regionN++;
      }
      if (gl && !lost) { ensureTargets(W, H); buildOutput(); }
      rebuild();
    }
    function sourceSize() {
      const s = sourceView != null ? sourcesById.get(sourceView) : null;
      const it = s && s.kind === 'media' && mediaInfo ? mediaInfo.get(String(s.media || '')) : null;
      const o = it && it.original;
      if (o && o.width > 0 && o.height > 0) return [o.width, o.height];
      const en = s ? entries.get('cam|' + s.id) : null;
      if (en && en.el && en.el.videoWidth) return [en.el.videoWidth, en.el.videoHeight];
      return s && (s.kind === 'pattern' || s.kind === 'color') ? [cw, ch] : [1280, 720];
    }

    // ---------------------------------------------------------- the plan: what each look draws, and which elements
    /* Built when the section, the live state or the media list changes (never per frame). Each look gets its mapping
       and per surface an item {geo, src, kind, entry, ...}; media items claim a <video> per source and time line. */
    function rebuild() {
      try { plan = makePlan(); } catch (e) { console.error('projection: plan', e); plan = null; }
      dirty = true;
    }
    function lookList() {
      if (view === 'output' && !output) return [];               // (no such output: no media, no camera, black)
      if (view === 'source') {
        return sourceView != null ? [{ source: true, alpha: null }] : [];
      }
      if (state && Array.isArray(state.looks)) return state.looks.filter((l) => l && typeof l === 'object').slice(-2);
      if (state || waitLive) return [];
      const active = doc && doc.active != null && mappingsById.has(String(doc.active)) ? String(doc.active)
        : mappingsById.size ? mappingsById.keys().next().value : null;
      return active != null ? [{ mapping: active, surfaces: {}, alpha: null }] : [];
    }
    const leads = new Map();                                   // media id -> s: how long before its start play() goes out
    const seenLooks = new Map();                               // look id -> local ms when this renderer first had it
    function lookSeen(L) {
      const id = L && L.id != null ? String(L.id) : null;
      if (id === null) return 0;
      if (!seenLooks.has(id)) {
        if (seenLooks.size > 32) seenLooks.clear();
        seenLooks.set(id, localNow());
      }
      return seenLooks.get(id);
    }
    function makePlan() {
      for (const en of entries.values()) en.claimed = false;
      const now = (localNow() + offset) / 1000;
      const looks = lookList();
      const claims = [];                                       // [{src, tl, item}] media uses to match to elements
      const out = { looks: [], pending: [] };
      for (const L of looks) {
        const pl = { alpha: Array.isArray(L.alpha) ? L.alpha : null, mid: null, items: [], seen: lookSeen(L) };
        if (L.source) {                                         // the source view: one feed, full frame
          const src = sourcesById.get(sourceView);
          const r = surfGeo('#source', { id: sourceView, warp: { kind: 'quad', corners: UNIT }, crop: UNIT }, 0);
          pl.items.push(item(r, src, { source: sourceView, base: 0, rate: 1, at: 0 }, claims));
          out.looks.push(pl);
          continue;
        }
        const mid = L.mapping != null ? String(L.mapping) : null, m = mid != null ? mappingsById.get(mid) : null;
        pl.mid = mid;
        if (m) {
          const ss = Array.isArray(m.surfaces) ? m.surfaces : [];
          const S = L.surfaces && typeof L.surfaces === 'object' ? L.surfaces : {};
          ss.forEach((s, i) => {
            if (!s || typeof s !== 'object' || s.id == null) return;
            const r = surfGeo(mid, s, i);
            if (!r.visible || !inRegion(r)) return;               // (off this projector: no element, no decoding)
            const f = Object.prototype.hasOwnProperty.call(S, s.id) && S[s.id] && typeof S[s.id] === 'object' ? S[s.id]
              : { source: s.source != null ? s.source : null, base: 0, rate: 1, at: 0 };
            const sid = f.source != null ? String(f.source) : null;
            pl.items.push(item(r, sid != null ? sourcesById.get(sid) || { missing: sid } : null, f, claims));
          });
        }
        out.looks.push(pl);
      }
      assign(claims, now, out);
      out.sync = out.looks.some((pl) => pl.items.some((it) => it.kind === 3 && it.pat === 4));   // (a counter: every frame)
      return out;
    }
    /* Whether a surface can show on this picture: its warp points' box (plus 3 % for a bulging grid) meets the region. */
    function inRegion(r) {
      if (view !== 'output' || !r.points.length) return true;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of r.points) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
      const m = r.mode === 1 ? 0.03 : 0.001;
      return x1 + m >= region[0] / cw && x0 - m <= (region[0] + region[2]) / cw && y1 + m >= region[1] / ch && y0 - m <= (region[1] + region[3]) / ch;
    }
    function item(geo, src, tl, claims) {
      const it = { geo, src: src || null, kind: 0, pat: 0, col: null, entry: null, tl, label: null };
      if (!src) { it.kind = 0; return it; }                     // black
      if (src.missing) { it.kind = 4; it.label = '! ' + tr('source_gone'); return it; }
      if (src.kind === 'color') { it.kind = 2; it.col = colors.get(src) || hexColor(src.color); return it; }
      if (src.kind === 'pattern') { it.kind = 3; it.pat = Math.max(0, PATTERNS.indexOf(src.pattern)); return it; }
      if (src.kind === 'camera') { it.kind = 5; it.entry = cameraEntry(src); return it; }
      if (src.kind === 'media') { it.kind = 5; claims.push({ src, tl, item: it }); return it; }
      it.kind = 0;
      return it;
    }
    /* Media uses -> elements. Images: one per source. Videos: one per source and time line: a use shares an element
       already given to a use within MATCH of its media time (same rate), else takes a free element of that source that
       is already at about that time (no seek), else a free one (it seeks), else a new one. The `next` sources keep an
       element paused at their start (preroll), so a cut to them shows a frame at once. */
    function assign(claims, now, out) {
      const bySrc = new Map();
      for (const c of claims) {
        const k = String(c.src.id);
        if (!bySrc.has(k)) bySrc.set(k, []);
        bySrc.get(k).push(c);
      }
      const next = state && Array.isArray(state.next) && !(view === 'output' && !output) ? state.next.map(String).slice(0, 16) : [];
      for (const k of next) {
        const s = sourcesById.get(k);
        if (s && s.kind === 'media' && !bySrc.has(k)) bySrc.set(k, []);
      }
      for (const [sid, list] of bySrc) {
        const src = sourcesById.get(sid);
        const ms = mediaStatus(src);
        if (ms.kind === 'image' && ms.state === 'ok') {
          const en = imageEntry(src, ms);
          for (const c of list) c.item.entry = en;
          en.claimed = true;
          continue;
        }
        if (ms.state !== 'ok' || !allowVideo) {                  // pending, gone, old, not read yet, or off: a stand-in
          if (!list.length) continue;
          const en = statusEntry(src, ms);
          for (const c of list) c.item.entry = en;
          en.claimed = true;
          continue;
        }
        const vids = entryList.filter((e) => e.kind === 'video' && e.sid === sid && e.mid === ms.mid && entries.has(e.key));
        for (const e of vids) {                                 // (the source object may be a new one: loop follows it)
          e.src = src; e.loop = src.loop !== false;
          if (e.el && e.el.loop !== e.loop) e.el.loop = e.loop;
        }
        const given = [];                                       // [element, target]
        const rest = [];
        for (const c of list) {
          const t = mediaTime(c.tl, now), rate = num(+c.tl.rate, 1);
          const g = given.find(([e, gt]) => tdist(gt, t, e) <= MATCH && e.tl.rate === rate);
          if (g) { c.item.entry = g[0]; continue; }
          // first the element already on this very timeline (a standing clip whose play() went out early runs ahead
          // of its claim's media time until its start: it is still the right element, with no seek)
          const same = vids.find((e) => !e.claimed && sameTl(e.tl, c.tl));
          if (same) { claimVideo(same, c, false); given.push([same, t]); continue; }
          let best = null, bd = MATCH;
          for (const e of vids) {
            if (e.claimed) continue;
            const d = tdist(elemTime(e, now), t, e);
            if (d <= bd) { best = e; bd = d; }
          }
          if (best) { claimVideo(best, c, false); given.push([best, t]); } else rest.push([c, t]);
        }
        for (const [c, t] of rest) {
          const rate = num(+c.tl.rate, 1);
          const g = given.find(([e, gt]) => tdist(gt, t, e) <= MATCH && e.tl.rate === rate);
          if (g) { c.item.entry = g[0]; continue; }
          let e = vids.find((x) => !x.claimed);
          if (!e) { e = videoEntry(src, ms); vids.push(e); }
          claimVideo(e, c, true);
          given.push([e, t]);
        }
        if (next.includes(sid) && !given.some(([e, gt]) => tdist(gt, 0, e) <= MATCH)) {
          let e = vids.find((x) => !x.claimed);                 // preroll: an element paused at the start
          if (!e) { e = videoEntry(src, ms); vids.push(e); }
          e.claimed = true; e.unused = 0; e.preroll = true;
          if (e.tl) { e.tl = null; e.needFrame = true; }
        }
      }
      for (const en of entries.values()) {
        if (!en.claimed) { if (!en.unused) { en.unused = Date.now(); pauseEntry(en); } }
        else en.unused = 0;
      }
      entryList = Array.from(entries.values());
      // what the newest look waits for: a cut holds the outgoing picture until these have a frame
      const lastLook = out.looks[out.looks.length - 1];
      if (lastLook) for (const it of lastLook.items) if (it.entry && it.entry.kind !== 'status') out.pending.push(it.entry);
    }
    /* The distance between two media times on an element: around the loop for a looping element of known length
       (currentTime wraps, mediaTime keeps growing), plain otherwise. */
    function tdist(a, b, e) {
      const v = e && e.el, dur = v && isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
      if (!e || !e.loop || !dur) return Math.abs(a - b);
      const d = (((a - b) % dur) + dur) % dur;
      return Math.min(d, dur - d);
    }
    function sameTl(a, b) {
      return !!a && !!b && a.base === num(+b.base, 0) && a.rate === num(+b.rate, 1) && a.at === num(+b.at, 0);
    }
    function startOf(tl) {                                      // when a running timeline's picture starts to move
      return tl && tl.rate > 0 ? (tl.at >= 0 ? tl.base : tl.base - tl.at / tl.rate) : -Infinity;
    }
    function elemTime(e, now) {
      if (!e.el || !e.ready || (e.tl && now < startOf(e.tl))) return e.tl ? mediaTime(e.tl, now) : 0;   // (standing: its frame)
      return e.el.currentTime;
    }
    function claimVideo(e, c, seek) {
      e.claimed = true; e.preroll = false; e.unused = 0;
      e.tl = { base: num(+c.tl.base, 0), rate: num(+c.tl.rate, 1), at: num(+c.tl.at, 0) };
      // handed to a time it isn't at (a free or preroll element): not drawn until a frame near that time is up, so a
      // look never shows a picture from another moment of the video
      if (seek) { e.needFrame = true; e.stale = true; e.staleAt = Date.now(); e.lastSeek = -1e9; }
      c.item.entry = e;
    }

    // ---------------------------------------------------------- media, cameras, images
    function mediaStatus(src) {
      const mid = String(src.media || '');
      if (!mediaInfo) { if (!mediaBusy) mediaList(); return { state: 'loading', kind: 'video', mid }; }
      const it = mediaInfo.get(mid);
      if (!it) return { state: 'gone', kind: 'video', mid };
      const o = it.original;
      const ext = o && o.ext ? String(o.ext).replace(/^\./, '') : '';
      const kind = it.kind === 'image' || IMAGE_EXT.test(ext) ? 'image' : 'video';
      if ((it.state && it.state !== 'ready') || it.probing) return { state: 'wait', kind, mid, item: it };   // (pending, not a codec error)
      if (o === null || o === undefined) return { state: 'old', kind, mid, item: it };
      return { state: 'ok', kind, mid, item: it, ext };
    }
    async function mediaList(force) {
      if (!force && mediaInfo && Date.now() - mediaAt < 4000) return mediaInfo;
      if (mediaBusy) return mediaBusy;
      mediaBusy = (async () => {
        try {
          const ac = typeof AbortController === 'function' ? new AbortController() : null;
          const to = ac ? setTimeout(() => ac.abort(), 5000) : 0;              // (never a list read that hangs)
          let res;
          try { res = await fetch(base + '/api/media?brief=1', { cache: 'no-store', signal: ac ? ac.signal : undefined }); }
          finally { clearTimeout(to); }
          const d = res.ok ? await res.json() : null;
          if (d && Array.isArray(d.media)) {
            const list = d.media.filter((m) => m && m.id);
            const sig = list.map((m) => m.id + ':' + (m.state || '') + ':' + (m.original ? 1 : 0) + (m.probing ? 'p' : '') + (m.original_error ? 'e' : '')).sort().join(',');
            mediaInfo = new Map(list.map((m) => [String(m.id), m])); mediaAt = Date.now();
            for (const m of list) if (m.name && mediaNames.size < 512) mediaNames.set(String(m.id), String(m.name));
            if (sig !== mediaSig) { mediaSig = sig; onMediaChanged(); }
          }
          mediaFails = 0;
        } catch (e) { mediaFails++; /* the server is away: try again later, less often */ }
        mediaBusy = null;
        return mediaInfo;
      })();
      return mediaBusy;
    }
    function onMediaChanged() {                                // retry what was pending, failed or gone
      for (const [k, en] of entries) {
        if (en.kind === 'status' || ((en.kind === 'video' || en.kind === 'image') && en.error)) { releaseEntry(en); entries.delete(k); }
      }
      entryList = Array.from(entries.values());
      if (view === 'source') setup(doc); else rebuild();
    }
    function baseEntry(key, kind, src) {
      return { key, kind, sid: String(src.id), src, el: null, tex: null, ready: false, error: null, off: null, fresh: true,
        unused: 0, claimed: false, tl: null, preroll: false, needFrame: true, lastSeek: -1e9, err: 0, frames: 0,
        playPending: false, rvfc: false, busy: false, stream: null, failedAt: 0, loop: src.loop !== false };
    }
    function statusEntry(src, ms) {
      const key = 'status|' + src.id + '|' + ms.state;
      let en = entries.get(key);
      if (!en) {
        en = baseEntry(key, 'status', src);
        if (!allowVideo && ms.state === 'ok') en.off = tr('media_off', { n: src.name || ms.mid });
        else if (ms.state === 'gone') en.error = tr('media_gone', { n: mediaName(src, ms.mid) });
        else if (ms.state === 'old') en.error = tr('media_old');
        else if (ms.state === 'wait') en.error = tr('media_wait');
        else en.loading = true;                                 // (the list isn't read yet: black, no text)
        entries.set(key, en);
      }
      return en;
    }
    /* A media item's file name for a message: the export manifest's (doc.media, an imported project), else the name it
       had in the library, else the feed's file.name, else the source's name. */
    function mediaName(src, mid) {
      const man = doc && Array.isArray(doc.media) ? doc.media.find((m) => m && m.id === mid) : null;
      const file = src && src.file && typeof src.file === 'object' ? src.file.name : null;   // (the editor keeps it on the feed)
      const n = (man && man.name) || mediaNames.get(mid) || (typeof file === 'string' && file) || (src && src.name) || mid;
      return String(n).slice(0, 80);
    }
    function fileUrl(mid) { return base + '/api/media/' + encodeURIComponent(mid) + '/file'; }
    function imageEntry(src, ms) {
      const key = 'img|' + src.id + '|' + ms.mid;
      let en = entries.get(key);
      if (en) return en;
      en = baseEntry(key, 'image', src);
      entries.set(key, en);
      const url = fileUrl(ms.mid);
      if (ANIM_EXT.test(ms.ext || '') && typeof root.ImageDecoder === 'function') openAnimated(en, url);
      else openImage(en, url);
      return en;
    }
    function openImage(en, url) {
      const img = new Image();
      en.el = img;
      img.decoding = 'async';
      img.onload = () => { if (en.el === img) { en.ready = true; en.fresh = true; en.needFrame = false; en.error = null; dirty = true; } };
      img.onerror = () => { if (en.el === img) fail(en, tr('image_fail')); };
      img.src = url;
    }
    /* An animated GIF, WebP, AVIF or APNG: ImageDecoder, one frame at a time, the frame picked by server time. A still
       image through this path has one frame. */
    async function openAnimated(en, url) {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const type = res.headers.get('content-type') || 'image/gif';
        const dec = new root.ImageDecoder({ data: res.body, type });
        await dec.tracks.ready;
        await dec.completed.catch(() => {});
        if (!entries.has(en.key)) { dec.close(); return; }
        const tr0 = dec.tracks.selectedTrack;
        en.anim = { dec, count: Math.max(1, tr0 ? tr0.frameCount : 1), dur: 0.1, shown: -1, busy: false, frame: null };
        const first = await dec.decode({ frameIndex: 0 });
        en.anim.dur = first.image.duration ? Math.max(0.02, first.image.duration / 1e6) : 0.1;
        setAnimFrame(en, first.image, 0);
        en.ready = true; en.needFrame = false; dirty = true;
      } catch (e) {
        if (en.anim) { try { en.anim.dec.close(); } catch (e2) { /* ignore */ } en.anim = null; }
        openImage(en, url);                                    // (no decoder for it: as a still image)
      }
    }
    function setAnimFrame(en, frame, i) {
      if (!en.anim) { try { frame.close(); } catch (e) { /* ignore */ } return; }
      if (en.anim.frame) { try { en.anim.frame.close(); } catch (e) { /* ignore */ } }
      en.anim.frame = frame; en.anim.shown = i; en.fresh = true;
    }
    function stepAnimated(en, now) {
      const A = en.anim;
      if (!A || A.count < 2 || A.busy) return;
      const tl = { base: 0, rate: 1, at: 0 };
      const i = Math.floor(mediaTime(tl, now) / A.dur) % A.count;
      if (i === A.shown) return;
      A.busy = true;
      A.dec.decode({ frameIndex: i }).then((r) => { A.busy = false; setAnimFrame(en, r.image, i); dirty = true; },
        () => { A.busy = false; });
    }
    function videoEntry(src, ms) {
      let n = 0, key;
      do { key = 'vid|' + src.id + '|' + ms.mid + '|' + (n++); } while (entries.has(key));
      const en = baseEntry(key, 'video', src);
      en.mid = ms.mid;
      entries.set(key, en);
      const v = root.document.createElement('video');
      en.el = v;
      v.muted = true; v.defaultMuted = true; v.playsInline = true; v.setAttribute('playsinline', '');
      v.preload = 'auto'; v.loop = en.loop; v.disableRemotePlayback = true;
      v.addEventListener('loadedmetadata', () => { if (en.el === v && !v.videoWidth) fail(en, tr('media_novideo')); });
      const ok = () => { if (en.el === v && v.videoWidth && v.readyState >= 2) { en.ready = true; en.error = null; en.net = false; en.fresh = true; dirty = true; retries.delete(en.sid + '|' + en.mid); } };
      v.addEventListener('loadeddata', ok);
      v.addEventListener('seeked', () => { en.fresh = true; ok(); });
      v.addEventListener('error', () => {
        if (en.el !== v) return;
        const code = v.error ? v.error.code : 0, asked = Date.now();
        mediaList(true).then((l) => {
          if (en.el !== v) return;
          // the network (error 2, or the list can't be read either: the server is away, whatever the code says):
          // retried with a backoff; a codec error only when the list changes
          en.net = code === 2 || !(mediaAt >= asked);
          if (en.net) { fail(en, tr('media_fail')); return; }
          const it = l ? l.get(ms.mid) : null;
          if (l && !it) fail(en, tr('media_gone', { n: mediaName(en.src, ms.mid) }));
          else if (it && ((it.state && it.state !== 'ready') || it.probing)) fail(en, tr('media_wait'));
          else if (it && !it.original) fail(en, tr('media_old'));
          else if (code === 4 || code === 3) fail(en, tr('media_codec', { c: (it && it.original && (it.original.codec || it.original.ext)) || '?' }));
          else fail(en, tr('media_fail'));
        });
      });
      if (typeof v.requestVideoFrameCallback === 'function') {
        en.rvfc = true;
        const onFrame = () => { if (en.el !== v) return; en.fresh = true; v.requestVideoFrameCallback(onFrame); };
        v.requestVideoFrameCallback(onFrame);
      }
      v.src = fileUrl(ms.mid);
      try { v.load(); } catch (e) { /* the error event follows */ }
      return en;
    }
    function cameraEntry(src) {
      const key = 'cam|' + src.id;
      let en = entries.get(key);
      if (en && en.label !== String(src.camera || '')) { releaseEntry(en); entries.delete(key); en = null; }
      if (!en) {
        en = baseEntry(key, 'camera', src);
        en.label = String(src.camera || '');
        entries.set(key, en);
        if (!allowCam) en.off = tr('cam_off', { l: en.label });
        else openCamera(en);
      } else if (allowCam && !en.stream && !en.busy && !en.off && (!en.error || en.unused)) {
        openCamera(en);                                         // (wanted again within its grace: open it again)
      } else if (en.el && en.el.paused && en.stream) {
        en.el.play().catch(() => {});
      }
      en.claimed = true; en.unused = 0;
      return en;
    }
    function fail(en, msg) {
      if (en.error === msg) return;
      en.error = msg; en.ready = false; en.failedAt = Date.now(); dirty = true;
    }
    function matchLabel(devs, label) {
      const want = String(label || '').trim(), low = want.toLowerCase();
      const cams = devs.filter((d) => d.kind === 'videoinput');
      if (!low) return cams[0] || null;                         // (no name: the first camera)
      return cams.find((d) => d.label === want) || cams.find((d) => d.label.toLowerCase() === low)
        || cams.find((d) => low && d.label.toLowerCase().startsWith(low)) || cams.find((d) => low && d.label.toLowerCase().includes(low)) || null;
    }
    async function openCamera(en) {
      const md = root.navigator && root.navigator.mediaDevices;
      if (!md || !md.getUserMedia || !md.enumerateDevices) { fail(en, tr('cam_https')); return; }
      en.busy = true;
      const label = en.label;
      try {
        let devs = await md.enumerateDevices();
        if (devs.some((d) => d.kind === 'videoinput') && !devs.some((d) => d.kind === 'videoinput' && d.label)) {
          const s0 = await md.getUserMedia({ video: true, audio: false });     // (labels come with the permission)
          s0.getTracks().forEach((t) => t.stop());
          devs = await md.enumerateDevices();
        }
        if (destroyed || entries.get(en.key) !== en || en.unused) { en.busy = false; return; }
        const dev = matchLabel(devs, label);
        if (!dev) { en.busy = false; fail(en, label.trim() ? tr('cam_none', { l: label }) : tr('cam_nocam')); return; }
        const stream = await md.getUserMedia({ audio: false, video: { deviceId: { exact: dev.deviceId },
          width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60 } } });
        if (destroyed || entries.get(en.key) !== en || en.unused) { stream.getTracks().forEach((t) => t.stop()); en.busy = false; return; }
        stopStream(en);
        en.stream = stream;
        const v = en.el || root.document.createElement('video');
        v.muted = true; v.playsInline = true; v.setAttribute('playsinline', '');
        en.el = v;
        v.srcObject = stream;
        v.onloadeddata = () => { if (en.el === v && v.videoWidth) { en.ready = true; en.error = null; en.fresh = true; en.needFrame = false; dirty = true; if (view === 'source') setup(doc); } };
        stream.getVideoTracks().forEach((t) => t.addEventListener('ended', () => { if (en.stream === stream) { en.stream = null; fail(en, tr('cam_lost')); } }));
        if (typeof v.requestVideoFrameCallback === 'function') {
          en.rvfc = true;
          const onFrame = () => { if (en.el !== v || en.stream !== stream) return; en.fresh = true; v.requestVideoFrameCallback(onFrame); };
          v.requestVideoFrameCallback(onFrame);
        }
        v.play().catch(() => {});
        en.busy = false;
      } catch (e) {
        en.busy = false;
        const n = e && e.name;
        fail(en, n === 'NotAllowedError' || n === 'SecurityError' ? tr('cam_blocked')
          : n === 'NotReadableError' || n === 'AbortError' ? tr('cam_busy')
            : n === 'NotFoundError' || n === 'OverconstrainedError' ? (label.trim() ? tr('cam_none', { l: label }) : tr('cam_nocam')) : tr('cam_fail'));
      }
    }
    function stopStream(en) {
      if (en.stream) { try { en.stream.getTracks().forEach((t) => t.stop()); } catch (e) { /* ignore */ } }
      en.stream = null;
    }
    function onDeviceChange() {
      for (const en of entries.values()) if (en.kind === 'camera' && en.error && !en.busy && !en.unused && !en.off) openCamera(en);
    }
    const mdev = root.navigator && root.navigator.mediaDevices;
    if (mdev && mdev.addEventListener) mdev.addEventListener('devicechange', onDeviceChange);
    function pauseEntry(en) {
      if (en.el && en.el.tagName === 'VIDEO' && !en.el.paused) { try { en.el.pause(); } catch (e) { /* ignore */ } }
    }
    function releaseEntry(en) {
      stopStream(en);
      const el = en.el;
      en.el = null; en.ready = false;
      if (el) {
        try {
          if (el.tagName === 'VIDEO') { el.pause(); el.srcObject = null; el.removeAttribute('src'); el.load(); }
          else { el.onload = el.onerror = null; el.src = ''; }
        } catch (e) { /* ignore */ }
      }
      if (en.anim) { try { if (en.anim.frame) en.anim.frame.close(); en.anim.dec.close(); } catch (e) { /* ignore */ } en.anim = null; }
      if (gl && en.tex && !lost) gl.deleteTexture(en.tex);
      en.tex = null;
    }
    /* Videos that failed on the network (error 2, no media list, or stalled 8 s while they should play) are released
       and opened again after 2, 4, 8 .. 30 s; the new element seeks to server time. */
    function retryFailed(all) {
      const now = Date.now();
      let n = 0;
      for (const [k, en] of entries) {
        if (en.unused || !(en.kind === 'video' || en.kind === 'image') || !en.error) continue;
        if (!all) {
          if (!en.net || mediaFails > 0) continue;              // (the server is away: wait until the list reads again)
          const key = en.sid + '|' + (en.mid || ''), tries = retries.get(key) || 0;
          if (now - en.failedAt < Math.min(30000, 2000 * Math.pow(2, tries))) continue;
          retries.set(key, tries + 1);
        }
        releaseEntry(en); entries.delete(k); n++;
      }
      if (n) { entryList = Array.from(entries.values()); rebuild(); }
    }
    function housekeeping() {                                    // once a second
      const now = Date.now();
      let changed = false;
      retryFailed(false);
      const heldSet = held ? held.entries : null;
      for (const [k, en] of entries) {
        if (heldSet && heldSet.has(en)) continue;
        const grace = en.kind === 'camera' ? 3000 : en.kind === 'video' ? 5000 : 60000;
        if (en.unused && now - en.unused > grace) { releaseEntry(en); entries.delete(k); changed = true; }
        else if (en.kind === 'camera' && en.error && !en.off && !en.unused && !en.busy && now - en.failedAt > 5000) openCamera(en);
      }
      if (changed) entryList = Array.from(entries.values());
      // pending, failed or gone media: read the list again until it changes
      let wanting = false;
      for (const en of entries.values()) if (!en.unused && (en.kind === 'status' || ((en.kind === 'video' || en.kind === 'image') && en.error))) wanting = true;
      // and every 10 s while media shows (a deleted item gets its grid and its line)
      let showing = false;
      for (const en of entries.values()) if (!en.unused && (en.kind === 'video' || en.kind === 'image')) showing = true;
      const wait = Math.min(32000, 4000 * Math.pow(2, Math.min(mediaFails, 3)));
      if (!mediaBusy && now - (mediaTried || 0) > wait && ((wanting && now - mediaAt > 4000) || (showing && now - mediaAt > 10000))) { mediaTried = now; mediaList(true); }
    }
    const hk = setInterval(housekeeping, 1000);
    function onVisibility() {                                    // back in view: plain rates, a fresh check of the time
      if (root.document.visibilityState !== 'visible') return;
      for (const en of entries.values()) if (en.kind === 'video' && en.el) { en.el.playbackRate = 1; en.lastSeek = -1e9; }
      dirty = true;
    }
    if (root.document) root.document.addEventListener('visibilitychange', onVisibility);

    // ---------------------------------------------------------- video against the server clock
    function syncVideo(en, now) {
      const v = en.el;
      if (!v || v.readyState < 1 || en.error) return;
      const dur = isFinite(v.duration) && v.duration > 0 ? v.duration : NaN;
      if (!en.tl) {                                            // preroll: paused at the start
        if (!v.paused) v.pause();
        if (v.currentTime > 0.05 && !v.seeking) v.currentTime = 0;
        return;
      }
      const rate = en.tl.rate;
      let target = mediaTime(en.tl, now);
      // a clip standing on its first frame until its start (before base, or while at + (now - base) * rate is below 0):
      // it stands there, and play() goes out the learned start lead (per media item) before the start, so the picture
      // moves on time
      const startAt = startOf(en.tl);
      const leadKey = en.mid || en.sid;
      if (now < startAt) {
        const lead = leads.get(leadKey) || 0.03;
        en.startLearn = startAt;
        let stand = target;
        if (isFinite(dur)) stand = en.loop ? stand % dur : Math.min(stand, Math.max(0, dur - 0.001));
        if (startAt - now > lead || en.error) {
          if (!v.paused) v.pause();
          if (Math.abs(v.currentTime - stand) > 0.02 && !v.seeking) { v.currentTime = stand; en.lastSeek = now; }
        } else if (v.paused && !en.playPending && !v.seeking) {
          if (Math.abs(v.currentTime - stand) > 0.02) v.currentTime = stand;
          v.playbackRate = rate;
          en.playPending = true;
          const p = v.play();
          if (p && p.then) p.then(() => { en.playPending = false; }, () => { en.playPending = false; });
          else en.playPending = false;
        }
        en.lastCT = v.currentTime; en.lastMove = now; en.err = 0;
        return;
      }
      // learn the start lead from where the picture is 0.2-0.6 s after the start (once per start)
      if (en.startLearn && now - en.startLearn >= 0.2) {
        const since = now - en.startLearn;
        en.startLearn = 0;
        if (since < 0.6 && !v.seeking && !v.paused) {
          let e = v.currentTime - (isFinite(dur) && en.loop ? target % dur : target);
          if (isFinite(dur) && en.loop) e = ((e % dur) + dur * 1.5) % dur - dur / 2;
          if (Math.abs(e) < 0.3) {
            leads.set(leadKey, clamp((leads.get(leadKey) || 0.03) - e * 0.8, 0.01, 0.4));
            if (leads.size > 256) leads.clear();
          }
        }
      }
      if (isFinite(dur)) target = en.loop ? target % dur : Math.min(target, Math.max(0, dur - 0.001));
      const playing = rate > 0 && (en.loop || !isFinite(dur) || target < dur - 0.002);
      if (!playing || v.currentTime !== en.lastCT || v.paused || v.seeking) { en.lastCT = v.currentTime; en.lastMove = now; }
      else if (now - (en.lastMove || now) > 8 && !en.error) { en.net = true; fail(en, tr('media_fail')); return; }   // (stalled: the network)
      let err = v.currentTime - target;
      if (en.loop && isFinite(dur)) err = ((err % dur) + dur * 1.5) % dur - dur / 2;
      en.err = err;
      if (!playing) {
        if (!v.paused) v.pause();
        if (Math.abs(err) > 0.02 && !v.seeking) { v.currentTime = target; en.lastSeek = now; }
        return;
      }
      if (v.paused && !en.playPending) {
        en.playPending = true;
        const p = v.play();
        if (p && p.then) p.then(() => { en.playPending = false; }, () => { en.playPending = false; });
        else en.playPending = false;
      }
      if (en.stale && Date.now() - en.staleAt > 2000) en.stale = false;
      if (v.seeking) return;
      if (Math.abs(err) > 0.15) {
        if (now - en.lastSeek > 1) {
          // seek ahead by what the last seek lost (a slow source lands late): the lead learns from each miss
          if (now - en.lastSeek < 4) en.lead = clamp((en.lead || 0.03) - err, 0.03, 2);
          v.currentTime = target + (v.paused ? 0 : (en.lead || 0.03)); en.lastSeek = now; en.needFrame = true;
        }
        return;
      }
      let r = rate;
      if (Math.abs(err) > 0.005) r = rate * (1 - clamp(err, -0.05, 0.05));
      r = Math.round(clamp(r, 0.0625, 16) * 400) / 400;
      if (v.playbackRate !== r) v.playbackRate = r;
    }
    function upload(en) {
      if (en.anim) {
        if (!en.anim.frame || !en.fresh) return;
        if (!en.tex) en.tex = makeTex();
        gl.bindTexture(gl.TEXTURE_2D, en.tex);
        try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, en.anim.frame); en.fresh = false; en.frames++; } catch (e) { /* the next one */ }
        return;
      }
      const el = en.el;
      if (!el || !en.ready) return;
      if (!en.tex) { en.tex = makeTex(); en.fresh = true; }
      if (!en.fresh && (en.kind === 'image' || en.rvfc)) return;
      if (en.kind !== 'image' && (el.readyState < 2 || !el.videoWidth)) return;
      if (en.kind === 'video' && el.seeking) return;
      gl.bindTexture(gl.TEXTURE_2D, en.tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, el);
        en.fresh = false; en.frames++; en.needFrame = false;
        if (en.stale && (Math.abs(num(en.err, 1)) <= 0.5 || Date.now() - en.staleAt > 1000)) en.stale = false;   // (at most 1 s)
      } catch (e) { fail(en, en.kind === 'image' ? tr('image_fail') : tr('media_fail')); }
    }

    // ---------------------------------------------------------- labels (an atlas of text lines)
    function labelFor(text) {
      const key = text;
      let L = labelRows.get(key);
      if (L) return L;
      if (!lctx || !labelTex) return null;
      if (labelRows.size >= LABEL_ROWS) labelRows.clear();
      const row = labelRows.size;
      const c = lctx;
      c.clearRect(0, 0, LABEL_W, LABEL_H);
      c.font = '500 44px "DM Mono", ui-monospace, Consolas, monospace';
      const w = Math.min(LABEL_W, Math.ceil(c.measureText(text).width) + 36);
      c.fillStyle = 'black';
      c.fillRect(0, 0, w, LABEL_H);
      c.textBaseline = 'middle';
      let x = 18;
      if (text.startsWith('! ')) {                              // (an error: the "!" in the stage accent)
        c.fillStyle = '#' + outlineCol.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
        c.fillText('!', x, LABEL_H / 2 + 2);
        x += c.measureText('! ').width;
        text = text.slice(2);
      }
      c.fillStyle = 'white';
      c.fillText(text, x, LABEL_H / 2 + 2, LABEL_W - 18 - x);
      gl.bindTexture(gl.TEXTURE_2D, labelTex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, row * LABEL_H, gl.RGBA, gl.UNSIGNED_BYTE, labelCanvas);
      L = { row, w, src: new Float32Array([0, row / LABEL_ROWS, w / LABEL_W, 1 / LABEL_ROWS]) };
      labelRows.set(key, L);
      return L;
    }
    if (root.document && root.document.fonts && root.document.fonts.ready) {
      root.document.fonts.ready.then(() => { if (gl) { labelRows.clear(); dirty = true; } }).catch(() => {});
    }
    function pushLabel(text, cx, cy, hpx) {                     // a label centred at a canvas 0..1 point, hpx tall
      if (!text) return;
      if (labelN >= labels.length) labels.push({ text: '', cx: 0, cy: 0, h: 0 });
      const L = labels[labelN++];
      L.text = text; L.cx = cx; L.cy = cy; L.h = hpx;
    }
    function drawLabels() {
      if (!labelN) return;
      gl.uniform1i(U1.uMode, 4);
      gl.bindVertexArray(quadVao);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, labelTex);
      const pxPerCanvasX = fbW / (region[2] / cw), pxPerCanvasY = fbH / (region[3] / ch);   // picture px per canvas 0..1
      for (let i = 0; i < labelN; i++) {
        const L = labels[i], A = labelFor(L.text);
        if (!A) continue;
        const h = L.h / pxPerCanvasY, w = L.h * (A.w / LABEL_H) / pxPerCanvasX;
        gl.uniform4f(U1.uRect, L.cx - w / 2, L.cy - h / 2, w, h);
        gl.uniform4fv(U1.uLabelSrc, A.src);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
      labelN = 0;
    }

    // ---------------------------------------------------------- drawing
    function lookWeight(pl, now) { return pl.alpha ? alphaAt(pl.alpha, now) : 1; }
    function patternNow() {
      if (localPattern) return localPattern;
      return state ? testFor(state.test, view === 'output' ? outputId : '*') : null;
    }
    function stencilMasks(r) {
      gl.enable(gl.STENCIL_TEST);
      gl.stencilMask(0xFF);
      gl.clear(gl.STENCIL_BUFFER_BIT);
      gl.colorMask(false, false, false, false);
      for (let k = 0; k < r.masks.length; k++) {
        const m = r.masks[k], bit = m.invert ? 0x40 : 0x80;
        gl.bindVertexArray(m.vao);
        gl.stencilMask(0x01); gl.stencilFunc(gl.ALWAYS, 0, 0xFF); gl.stencilOp(gl.KEEP, gl.KEEP, gl.INVERT);
        gl.drawArrays(gl.TRIANGLE_FAN, 0, m.count);
        gl.stencilMask(bit | 0x01); gl.stencilFunc(gl.EQUAL, bit | 0x01, 0x01); gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
        gl.drawArrays(gl.TRIANGLE_FAN, 0, m.count);
        gl.stencilMask(0x01); gl.stencilFunc(gl.ALWAYS, 0, 0xFF); gl.stencilOp(gl.KEEP, gl.KEEP, gl.ZERO);
        gl.drawArrays(gl.TRIANGLE_FAN, 0, m.count);
      }
      gl.colorMask(true, true, true, true);
      gl.stencilMask(0);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
      if (r.maskInvert) gl.stencilFunc(gl.EQUAL, 0x40, 0xC0); else gl.stencilFunc(gl.EQUAL, 0, 0x80);
    }
    function beginLook(i) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, msaa ? msaa.fb : looksFb[i].fb);
      gl.viewport(0, 0, fbW, fbH);
      gl.clearColor(0, 0, 0, 1);
      gl.stencilMask(0xFF);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
      gl.useProgram(P1);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      regionVec[0] = region[0] / cw; regionVec[1] = region[1] / ch; regionVec[2] = region[2] / cw; regionVec[3] = region[3] / ch;
      gl.uniform4fv(U1.uRegion, regionVec);
      gl.uniform2f(U1.uCanvas, cw, ch);
      gl.uniform4fv(U1.uRegions, regionsU);
      gl.uniform1i(U1.uRegionN, regionN);
      gl.uniform1i(U1.uOutline, 0);
      gl.uniform3f(U1.uOutlineCol, outlineCol[0], outlineCol[1], outlineCol[2]);
      gl.uniform1f(U1.uPoint, 1);
      labelN = 0;
    }
    function endLook(i) {
      gl.disable(gl.STENCIL_TEST);
      drawLabels();
      gl.bindVertexArray(null);
      if (msaa) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, msaa.fb);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, looksFb[i].fb);
        gl.blitFramebuffer(0, 0, fbW, fbH, 0, 0, fbW, fbH, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    const pxScale = () => fbH / (region[3]);                    // picture px per canvas px
    function drawSurface(it, now) {
      const r = it.geo;
      if (!r.ok || !r.count) return;
      let kind = it.kind, tex = null;
      const en = it.entry;
      if (kind === 5) {
        if (en && en.kind !== 'camera' && en.kind !== 'status' && entries.get(en.key) !== en && !(held && held.plan.looks.some((l) => l.items.includes(it)))) { replan = true; kind = 0; }
        else if (!en) kind = 0;
        else if (en.off || en.error) kind = 4;
        else if (en.tex && en.frames > 0 && !en.stale) { kind = 1; tex = en.tex; }
        else kind = 0;                                          // (loading: black)
      }
      if (r.masks.length) { gl.uniform1i(U1.uMode, 2); stencilMasks(r); } else gl.disable(gl.STENCIL_TEST);
      gl.uniform1i(U1.uMode, r.mode);
      gl.uniformMatrix3fv(U1.uInv, false, r.inv);
      gl.uniformMatrix3fv(U1.uCrop, false, r.crop);
      gl.uniform1i(U1.uKind, kind === 5 ? 0 : kind);
      gl.uniform1i(U1.uPat, it.pat);
      if (it.col) gl.uniform3fv(U1.uCol, it.col);
      gl.uniform1f(U1.uOpacity, r.opacity);
      const k = pxScale();
      gl.uniform2f(U1.uSize, r.size[0] * k * r.cropScale[0], r.size[1] * k * r.cropScale[1]);
      gl.uniform1f(U1.uIndex, r.index);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex || blackTex);
      gl.bindVertexArray(r.vao);
      gl.drawElements(gl.TRIANGLES, r.count, gl.UNSIGNED_INT, 0);
      if (it.kind === 3 && it.pat === 4) anim = true;
      if (kind === 4) {
        const t = en ? (en.off || '! ' + shortOf(en.error)) : it.label && it.label.startsWith('! ') ? '! ' + shortOf(it.label.slice(2)) : it.label;
        pushLabel(t, r.centre[0], r.centre[1], labelPx(r, true));
      }
    }
    // a label row is at least 18 output px tall, an error row 32 (its text about 14 px), scaled down with a preview
    function labelPx(r, err) { const s = labelScale(); return clamp(r.size[1] * pxScale() * 0.07, (err ? 32 : 18) * s, 48 * s); }
    function labelScale() {                                     // picture px per output (or canvas) px
      const full = view === 'output' && output ? num(+output.height, fbH) : view === 'canvas' ? ch : fbH;
      return clamp(fbH / Math.max(1, full), 0.05, 1);
    }
    function drawOutline(r) {
      gl.disable(gl.STENCIL_TEST);
      gl.uniform1i(U1.uOutline, 1);
      gl.uniform1i(U1.uMode, r.mode);
      gl.uniformMatrix3fv(U1.uInv, false, r.inv);
      gl.bindVertexArray(r.vao);
      gl.drawElements(gl.TRIANGLES, r.count, gl.UNSIGNED_INT, 0);
      gl.uniform1i(U1.uOutline, 0);
    }
    function drawLook(pl, i, now) {
      beginLook(i);
      for (let k = 0; k < pl.items.length; k++) drawSurface(pl.items[k], now);
      if (selected !== null && pl.mid !== null) {
        for (let k = 0; k < pl.items.length; k++) if (pl.items[k].geo.s && String(pl.items[k].geo.s.id) === selected) drawOutline(pl.items[k].geo);
      }
      endLook(i);
    }
    /* A test pattern on the canvas (instead of the looks): grid marks the shown mapping's warp points, numbers names
       the outputs and the surfaces. */
    function drawPattern(name, pl, now) {
      const k = PATTERNS.indexOf(name);
      beginLook(0);
      gl.disable(gl.STENCIL_TEST);
      gl.uniform1i(U1.uMode, 5);
      gl.uniform1i(U1.uPat, k);
      drawCanvasQuad();
      if (k === 4) anim = true;
      const items = pl ? pl.items : null;
      if (items && (k === 0 || k === 3)) {
        for (let j = 0; j < items.length; j++) {
          const r = items[j].geo;
          if (!r.ok) continue;
          if (k === 0 && r.pvao) {
            gl.uniform1i(U1.uMode, 3);
            gl.uniform1f(U1.uPoint, clamp(fbH / 60, 8, 24));
            gl.bindVertexArray(r.pvao);
            gl.drawArrays(gl.POINTS, 0, r.pcount);
          }
          if (k === 3) { drawOutline(r); pushLabel(r.name, r.centre[0], r.centre[1], labelPx(r)); }
        }
      }
      if (k === 3) {
        for (const o of outputsList.slice(0, 8)) {
          const R = regionOf(o, doc);
          pushLabel(String(o.name != null ? o.name : o.id), (R[0] + R[2] / 2) / cw, (R[1] + R[3] * 0.25) / ch, clamp(fbH * 0.06, 18, 72));
        }
      }
      endLook(0);
    }
    function drawCanvasQuad() {                                 // a quad over the drawn region, in canvas 0..1
      if (!drawCanvasQuad.vao) {
        drawCanvasQuad.vao = gl.createVertexArray(); drawCanvasQuad.vbo = gl.createBuffer();
      }
      const x0 = region[0] / cw, y0 = region[1] / ch, x1 = (region[0] + region[2]) / cw, y1 = (region[1] + region[3]) / ch;
      const key = x0 + ',' + y0 + ',' + x1 + ',' + y1;
      gl.bindVertexArray(drawCanvasQuad.vao);
      if (drawCanvasQuad.key !== key || drawCanvasQuad.gl !== gl) {
        drawCanvasQuad.key = key; drawCanvasQuad.gl = gl;
        gl.bindBuffer(gl.ARRAY_BUFFER, drawCanvasQuad.vbo);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([x0, y0, 0, 0, x1, y0, 1, 0, x0, y1, 0, 1, x1, y1, 1, 1]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
        gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
      }
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    function outputPass(w0, w1) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.disable(gl.BLEND);
      gl.clearColor(0, 0, 0, 1);
      gl.stencilMask(0xFF);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
      if (!outRec || !outRec.ok || !outRec.count) return;
      gl.useProgram(P2);
      if (outRec.masks.length) {
        gl.uniform1i(U2.uMode, 2);
        stencilMasks(outRec);
      } else gl.disable(gl.STENCIL_TEST);
      gl.uniform1i(U2.uMode, outRec.mode);
      gl.uniformMatrix3fv(U2.uInv, false, outRec.inv);
      W2[0] = w0; W2[1] = w1;
      gl.uniform2fv(U2.uW, W2);
      gl.uniform4fv(U2.uBlend, blendU);
      gl.uniform1f(U2.uGamma, gammaU);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, looksFb[0] ? looksFb[0].tex : blackTex);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, looksFb[1] ? looksFb[1].tex : blackTex);
      gl.bindVertexArray(outRec.vao);
      gl.drawElements(gl.TRIANGLES, outRec.count, gl.UNSIGNED_INT, 0);
      gl.bindVertexArray(null);
      gl.disable(gl.STENCIL_TEST);
    }

    function draw(nowLocal) {
      if (destroyed || lost || !gl || fatal) return false;
      if (!looksFb[0]) { ensureTargets(canvas.width, canvas.height); buildOutput(); }
      const tMs = num(nowLocal, localNow()) + offset, now = tMs / 1000;
      frameNo++;
      anim = false;
      // a cut held until the incoming media has a frame (at most HOLD_MAX)
      if (held) {
        let waiting = false;
        if (plan) for (const en of plan.pending) if (!en.error && !en.off && (en.needFrame || en.stale || !en.frames)) waiting = true;
        if (!waiting || tMs - offset - heldSince > HOLD_MAX) { held = null; rebuild(); }
      }
      if (replan) { replan = false; rebuild(); }
      const P = held ? held.plan : plan;
      // videos follow the clock; animated images step
      for (let i = 0; i < entryList.length; i++) {
        const en = entryList[i];
        if (en.kind === 'video' && en.claimed) syncVideo(en, now);
        else if (en.anim && en.claimed) stepAnimated(en, now);
      }
      const pat = view === 'output' && !output ? null : patternNow();
      const none = view === 'output' && !output;                // (no such output: black, the bar says why)
      let w0 = 0, w1 = 0, n = 0;
      if (P && !pat && !none) {
        n = Math.min(2, P.looks.length);
        w0 = n > 0 ? lookWeight(P.looks[0], now) : 0;
        w1 = n > 1 ? lookWeight(P.looks[1], now) : 0;
        // the incoming look's media has no frame yet: the outgoing stays at full weight (its alpha still follows the
        // shared clock), for at most WAIT_MAX after the look arrived, so a fade into a cold video never dips to black
        if (n > 1 && localNow() - P.looks[1].seen < WAIT_MAX && P.pending.some((en) => !en.error && !en.off && (en.needFrame || en.stale || !en.frames))) {
          w0 = 1; anim = true;
        }
        for (let i = 0; i < n; i++) {
          const a = P.looks[i].alpha;
          if (a && num(+a[3], 0) > 0 && now < num(+a[2], 0) + num(+a[3], 0) + 0.05) anim = true;
        }
      }
      for (let i = 0; i < entryList.length; i++) {
        const en = entryList[i];
        if (en.claimed && !en.unused && (en.kind === 'video' || en.kind === 'camera' || en.anim)) {
          // a new frame, or (no requestVideoFrameCallback) a playing element: a paused, held or ended one draws nothing
          if (en.fresh || (!en.rvfc && !en.anim && en.el && !en.el.paused && !en.el.ended)) anim = true;
        }
      }
      if (pat === 'sync' || (!pat && !none && P && P.sync)) anim = true;
      if (!dirty && !anim) return false;
      dirty = false;
      for (let i = 0; i < entryList.length; i++) { const en = entryList[i]; if (en.claimed || (held && held.entries.has(en))) upload(en); }
      gl.useProgram(P1);
      gl.uniform1f(U1.uTime, ((tMs / 1000) % 1000 + 1000) % 1000);
      gl.uniform1i(U1.uFrame, syncFrame(tMs));
      if (pat) {
        drawPattern(pat, P && P.looks.length ? P.looks[P.looks.length - 1] : null, now);
        outputPass(1, 0);
      } else if (P && n) {
        if (w0 > 0 || n === 1) drawLook(P.looks[0], 0, now);
        if (n > 1 && w1 > 0) drawLook(P.looks[1], 1, now);
        outputPass(w0, n > 1 ? w1 : 0);
        if (n > 0 && P.looks[0].items.some((it) => it.kind === 3 && it.pat === 4)) anim = true;
      } else {
        outputPass(0, 0);
      }
      drawn++;
      return true;
    }

    // ---------------------------------------------------------- the API
    function setLive(s) {
      const st = s && typeof s === 'object' ? s : null;
      if (st && isFinite(+st.rev) && +st.rev < lastRev) return;          // (an older state: from a slow GET)
      if (st && isFinite(+st.rev)) lastRev = +st.rev;
      const before = held ? held.plan : plan;
      state = st;
      rebuild();
      // a cut (or a short fade, as Calm makes of a cut) into media without a frame yet: keep the outgoing picture
      if (before && plan && plan.pending.some((en) => !en.error && !en.off && (en.needFrame || en.stale || !en.frames))) {
        const last = plan.looks[plan.looks.length - 1];
        const cut = !last || !last.alpha || !(num(+last.alpha[3], 0) > HOLD_FADE);
        if (cut && before.looks.length) {
          const ents = new Set();
          for (const pl of before.looks) for (const it of pl.items) if (it.entry) ents.add(it.entry);
          if (!held) heldSince = localNow();
          held = { plan: before, entries: ents };
          for (const en of ents) { en.claimed = true; en.unused = 0; }
        }
      }
    }
    return {
      setup(d) { if (destroyed) return; try { setup(d); } catch (e) { console.error('projection: setup', e); } },
      live(s) { if (destroyed) return; try { setLive(s); } catch (e) { console.error('projection: live', e); } },
      resetRev() { lastRev = -Infinity; },
      clock(ms) { if (isFinite(ms)) { offset = +ms; dirty = true; } },
      pattern(name) { localPattern = PATTERNS.includes(name) ? name : null; dirty = true; },
      select(id) { selected = id == null ? null : String(id); dirty = true; },
      mediaChanged() { retryFailed(true); if (entries.size) mediaList(true); },   // (nothing shown: nothing to ask)
      draw(now) {
        try { return draw(now); } catch (e) { console.error('projection: draw', e); dirty = true; return false; }
      },
      status() {
        const errors = [];
        if (fatal) errors.push(fatal);
        if (doc && view === 'output' && !output) errors.push(tr('no_output', { o: outputId }));
        const seenSrc = new Set();
        for (const en of entries.values()) {
          if (en.unused || !(en.error || (en.kind === 'camera' && en.error))) continue;
          const name = en.src && en.src.name ? en.src.name : en.sid;
          if (seenSrc.has(en.sid)) continue;
          seenSrc.add(en.sid);
          errors.push(String(en.error).startsWith(name) ? en.error : name + ': ' + en.error);
        }
        if (plan) for (const pl of plan.looks) for (const it of pl.items) if (it.label && it.src && it.src.missing && !seenSrc.has(it.src.missing)) { seenSrc.add(it.src.missing); errors.push(it.src.missing + ': ' + tr('source_gone')); }
        const videos = [];
        for (const en of entries.values()) {
          if (en.kind === 'video' && !en.unused) videos.push({ source: en.sid, drift_ms: Math.round(num(en.err, 0) * 10000) / 10,
            rate: en.el ? en.el.playbackRate : 0, time: en.el ? Math.round(en.el.currentTime * 1000) / 1000 : 0, frames: en.frames,
            preroll: !en.tl, stale: !!en.stale, target: en.tl ? Math.round(mediaTime(en.tl, (localNow() + offset) / 1000) * 1000) / 1000 : 0 });
        }
        return { output: output ? { id: output.id, name: output.name, width: output.width, height: output.height } : null,
          errors, videos, drawn, held: !!held, live: !!state };
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        try { teardown(); } catch (e) { console.error('projection: destroy', e); }
      },
    };
    function teardown() {
      clearInterval(hk);
      for (const en of entries.values()) releaseEntry(en);
      entries.clear(); entryList = [];
      if (mdev && mdev.removeEventListener) mdev.removeEventListener('devicechange', onDeviceChange);
      if (root.document) root.document.removeEventListener('visibilitychange', onVisibility);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      if (gl && !lost) {
        for (const r of surfRecs.values()) dropGeo(r);
        if (outRec) dropGeo(outRec);
        freeTargets();
        if (labelTex) gl.deleteTexture(labelTex);
        if (blackTex) gl.deleteTexture(blackTex);
        if (quadVao) { gl.deleteVertexArray(quadVao); gl.deleteBuffer(quadVbo); }
        if (P1) gl.deleteProgram(P1);
        if (P2) gl.deleteProgram(P2);
      }
      surfRecs.clear();
      gl = null;
    }
  }

  const api = { renderer, homography, project, invert3, bezierGrid, warpPoint, gridFromQuad, blendWeight, alphaAt,
    mediaTime, pickOffset, clock, localNow, regionOf, canvasToOutput, outputToCanvas, autoBlend, blendWidths, split,
    syncFrame, syncDigits, testFor, applySet, shortOf, PATTERNS, SYNC_MS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Projection = api;
})(typeof window !== 'undefined' ? window : globalThis);
