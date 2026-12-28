/* Tube shapes and the LED positions derived from them: the browser's twin of shapes.py.
 *
 * Same kinds, rules, messages and formula (LED i of n at fraction (i + 0.5) / n of the length).
 * tests/shapes_parity.js checks this file against values shapes.py writes (tests/shapes_fixture.json).
 * No dependencies. window.Shapes in the browser, module.exports under node. */
(function () {
  'use strict';

  var KINDS = ['line', 'path', 'arc'];
  var MAX_COORD = 1000, MIN_LENGTH = 0.01, MIN_RADIUS = 0.01, MAX_RADIUS = 500;
  var MIN_SWEEP = 0.001, MAX_SWEEP = 1, MIN_POINTS = 2, MAX_POINTS = 256, MAX_LEDS = 2000;
  var EPS = 1e-9;
  var AXES = ['x', 'y', 'z'];

  function fail(msg) { throw new Error(msg); }

  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined; }

  // 4 decimals, half away from zero on the exact binary value (as Python's ROUND_HALF_UP on Decimal(v)); -0 -> 0
  function round4(v) { return Number(v.toFixed(4)) + 0; }

  function number(v, label) {
    if (typeof v !== 'number') fail(label + ' must be a number.');
    if (!isFinite(v)) fail(label + ' must be a finite number.');
    return round4(v);
  }

  function point(p, label) {
    if (!Array.isArray(p) || p.length !== 3) fail(label + ' must be a list of three numbers [x, y, z].');
    var out = [];
    for (var j = 0; j < 3; j++) {
      var f = number(p[j], label + ': ' + AXES[j]);
      if (Math.abs(f) > MAX_COORD) fail(label + ': ' + AXES[j] + ' must be between -1000 and 1000 m.');
      out.push(f);
    }
    return out;
  }

  function dist(p, q) {
    var dx = q[0] - p[0], dy = q[1] - p[1], dz = q[2] - p[2];
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  function pathCum(pts) {
    var cum = [0];
    for (var k = 0; k < pts.length - 1; k++) cum.push(cum[k] + dist(pts[k], pts[k + 1]));
    return cum;
  }

  function clean(shape) {
    if (typeof shape !== 'object' || shape === null || Array.isArray(shape)) fail('A shape must be an object.');
    var kind = own(shape, 'kind');
    if (typeof kind !== 'string') fail('A shape needs a kind: "line", "path" or "arc".');
    if (KINDS.indexOf(kind) < 0) fail('Unknown shape kind "' + kind.slice(0, 40) + '"; use "line", "path" or "arc".');
    var out;
    if (kind === 'line') {
      var a = point(own(shape, 'a'), 'Line point a');
      var b = point(own(shape, 'b'), 'Line point b');
      if (dist(a, b) < MIN_LENGTH - EPS) fail('A line must be at least 1 cm long.');
      out = { kind: 'line', a: a, b: b };
    } else if (kind === 'path') {
      var raw = own(shape, 'points');
      if (!Array.isArray(raw)) fail('Path points must be a list of points [x, y, z].');
      if (raw.length < MIN_POINTS || raw.length > MAX_POINTS) {
        fail('A path needs 2 to 256 points; this one has ' + raw.length + '.');
      }
      var pts = raw.map(function (p, i) { return point(p, 'Path point ' + (i + 1)); });
      var cum = pathCum(pts);
      if (cum[cum.length - 1] < MIN_LENGTH - EPS) fail('A path must be at least 1 cm long in total.');
      out = { kind: 'path', points: pts };
    } else {
      var centre = point(own(shape, 'centre'), 'Arc centre');
      var radius = number(own(shape, 'radius'), 'Arc radius');
      if (!(radius >= MIN_RADIUS && radius <= MAX_RADIUS)) fail('Arc radius must be between 0.01 and 500 m.');
      var start = number(own(shape, 'start'), 'Arc start');
      var sweep = number(own(shape, 'sweep'), 'Arc sweep');
      if (Math.abs(sweep) > MAX_SWEEP) fail('Arc sweep must be between -1 and 1 turn.');
      if (Math.abs(sweep) < MIN_SWEEP) fail('Arc sweep must be at least 0.001 turn either way.');
      out = { kind: 'arc', centre: centre, radius: radius, start: start, sweep: sweep };
    }
    if (Object.prototype.hasOwnProperty.call(shape, 'reverse')) {
      if (typeof shape.reverse !== 'boolean') fail('Shape reverse must be true or false.');
      if (shape.reverse) out.reverse = true;
    }
    return out;
  }

  function length(shape) {
    if (shape.kind === 'line') return dist(shape.a, shape.b);
    if (shape.kind === 'path') { var c = pathCum(shape.points); return c[c.length - 1]; }
    return Math.abs(shape.sweep) * 2 * Math.PI * shape.radius;
  }

  // most: 2000 unless given; a strip of an Art-Net or sACN controller can have 4096 (as in shapes.py)
  function points(shape, n, most) {
    if (most === undefined) most = MAX_LEDS;
    if (!Number.isInteger(n) || n < 1 || n > most) fail('LED count must be a whole number from 1 to ' + most + '.');
    var out = new Array(n), i, f;
    if (shape.kind === 'line') {
      var a = shape.a, b = shape.b;
      for (i = 0; i < n; i++) {
        f = (i + 0.5) / n;
        out[i] = [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1]), a[2] + f * (b[2] - a[2])];
      }
    } else if (shape.kind === 'path') {
      var pts = shape.points, cum = pathCum(pts), nseg = pts.length - 1, total = cum[nseg];
      for (i = 0; i < n; i++) {
        var s = ((i + 0.5) / n) * total;
        // the segment k with cum[k] <= s < cum[k + 1] (upper bound - 1); steps over zero-length segments
        var lo = 0, hi = cum.length;
        while (lo < hi) { var mid = (lo + hi) >> 1; if (cum[mid] <= s) lo = mid + 1; else hi = mid; }
        var k = Math.min(Math.max(lo - 1, 0), nseg - 1);
        var seg = cum[k + 1] - cum[k];
        var t = seg > 0 ? (s - cum[k]) / seg : 0;
        var p = pts[k], q = pts[k + 1];
        out[i] = [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1]), p[2] + t * (q[2] - p[2])];
      }
    } else {
      var c0 = shape.centre, r = shape.radius, t0 = shape.start - Math.floor(shape.start);
      for (i = 0; i < n; i++) {
        f = (i + 0.5) / n;
        var ang = 2 * Math.PI * (t0 + f * shape.sweep);
        out[i] = [c0[0] + r * Math.cos(ang), c0[1] + r * Math.sin(ang), c0[2]];
      }
    }
    if (shape.reverse) out.reverse();
    return out;
  }

  // a scanned tube's small correction {move: [dx, dy, dz], turn: degrees} (shapes.py: clean_adjust, adjusted)
  var MAX_MOVE = 1, MAX_TURN = 45;
  function cleanAdjust(adj) {
    if (adj === null || adj === undefined) return null;
    if (typeof adj !== 'object' || Array.isArray(adj)) fail('An adjustment must be an object {"move": [dx, dy, dz], "turn": degrees}.');
    var move = own(adj, 'move');
    var mv = point(move === null || move === undefined ? [0, 0, 0] : move, 'Adjust move');
    if (dist([0, 0, 0], mv) > MAX_MOVE + EPS) fail('An adjustment moves a tube at most 1 m.');
    var turn = own(adj, 'turn');
    turn = number(turn === null || turn === undefined ? 0 : turn, 'Adjust turn');
    if (Math.abs(turn) > MAX_TURN) fail('An adjustment turns a tube at most 45° either way.');
    if (!mv[0] && !mv[1] && !mv[2] && !turn) return null;
    return { move: mv, turn: turn };
  }
  function centre(pts) {
    var c = [0, 0, 0], n = pts.length || 1;
    for (var i = 0; i < pts.length; i++) { c[0] += pts[i][0]; c[1] += pts[i][1]; c[2] += pts[i][2]; }
    return [c[0] / n, c[1] / n, c[2] / n];
  }
  // turned around their mean in the horizontal plane (from +x towards +y), then moved; no adjustment: a copy
  function adjusted(pts, adj) {
    if (!adj || !pts.length) return pts.map(function (p) { return [p[0], p[1], p[2]]; });
    var c = centre(pts), a = adj.turn * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), m = adj.move;
    return pts.map(function (p) {
      var dx = p[0] - c[0], dy = p[1] - c[1];
      return [c[0] + ca * dx - sa * dy + m[0], c[1] + sa * dx + ca * dy + m[1], p[2] + m[2]];
    });
  }
  // the positions before the adjustment, from the adjusted ones (the mean moves with the move, the turn keeps it)
  function unadjusted(pts, adj) {
    if (!adj || !pts.length) return pts.map(function (p) { return [p[0], p[1], p[2]]; });
    var m = adj.move;
    var q = pts.map(function (p) { return [p[0] - m[0], p[1] - m[1], p[2] - m[2]]; });
    var c = centre(q), a = -adj.turn * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
    return q.map(function (p) {
      var dx = p[0] - c[0], dy = p[1] - c[1];
      return [c[0] + ca * dx - sa * dy, c[1] + sa * dx + ca * dy, p[2]];
    });
  }

  var Shapes = { clean: clean, length: length, points: points, KINDS: KINDS.slice(),
    cleanAdjust: cleanAdjust, adjusted: adjusted, unadjusted: unadjusted, centre: centre, MAX_MOVE: MAX_MOVE, MAX_TURN: MAX_TURN };
  if (typeof window !== 'undefined') window.Shapes = Shapes;
  if (typeof module !== 'undefined') module.exports = Shapes;
})();
