/* Lightshaders – what the 3D view adds round a DMX rig: people, decor that glows under blue light, and heads that swing
   as fast as real ones. Only the maths, no drawing and no page: view3d.js draws it, tests/stage3d.js tests it in node.

   The view's world space: x along the room, y up (0 = the ceiling), z towards the front; metres. The audience stands in front.

   Stage3D.place(n, stuff, floor, size, things)  -> where up to n people stand: [{x, z, ...how each one is}], the same every time
       stuff: [{p: [x, y, z], light}], the places of the fixtures (light) and along the strips; floor: metres under the ceiling;
       size: the room's [width, depth], or null; things: the layout's scenery (scenery.py): nobody stands in it, and they look at the first person in it
   Stage3D.figures(people, beat, floor, out)  -> PARTS rounded pieces a person: [x, y, z, radius, x, y, z, radius, whose]
   Stage3D.lit(people, lights, floor, out)  -> the light on each, and where they stand: [r, g, b, x, the direction it comes from, z]
       lights: [{at, dir, k: how the beam widens a metre, r: the lens, rgb}]
   Stage3D.decor(stuff, floor, size)  -> [x, y, z, half its width (x, y, z), half its height (x, y, z), shape, colour] each;
                                          the first across the second points into the room
   Stage3D.scenery(things, floor, size)  -> triangles: [x, y, z, normal (x, y, z), across, up (metres; a loudspeaker's front and a deck's top: its widths), look, seen only from
                                          its front] a corner
   Stage3D.onStage(things)  -> the people in it, as place gives them
   Stage3D.uv(rgb)  -> how much that light makes them glow: its blue, less for a colour that has much else in it
   Stage3D.swing(at, speed, goal, top, dt, keen)  -> [at, speed] dt seconds later, degrees
   new Stage3D.Beat()  .hear(bpm or null, phase, t)  .at(t) -> beats since it began */
(function (root) {
  'use strict';

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  function dice(seed) {                                // (mulberry32: a film and its preview show the same people)
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function bounds(stuff) {
    const x = stuff.map((s) => s.p[0]), z = stuff.map((s) => s.p[2]), min = (l) => l.reduce((a, b) => Math.min(a, b), Infinity), max = (l) => l.reduce((a, b) => Math.max(a, b), -Infinity);
    return { x0: min(x), x1: max(x), z0: min(z), z1: max(z) };
  }

  // ---------------------------------------------------------------- where people stand
  const TALL = 2.3;                                    // m: what is higher is above everybody's hands
  const CLEAR = 0.55, APART = 0.9, OFF = 0.1;          // m: to what they must not stand in; between two, before each is moved a little
  const SPAN = 3;                                      // m between two low lights that may share a truss
  function toLine(x, z, a, b) {
    const dx = b[0] - a[0], dz = b[2] - a[2], l = dx * dx + dz * dz, t = l ? clamp(((x - a[0]) * dx + (z - a[2]) * dz) / l, 0, 1) : 0;
    return Math.hypot(x - a[0] - dx * t, z - a[2] - dz * t);
  }
  function toBox(x, z, t) {                            // m on the floor to a box's side; 0 inside it
    const a = (t.turn || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), dx = x - t.at[0], dz = z - t.at[1];
    return Math.hypot(Math.max(0, Math.abs(dx * c + dz * s) - t.size[0] / 2), Math.max(0, Math.abs(dz * c - dx * s) - t.size[1] / 2));
  }
  const onStage = (things) => (things || []).filter((t) => t.kind === 'person').map((t, i) => (
    { x: t.at[0], z: t.at[1], up: t.up || 0, turn: Math.PI + (t.turn || 0) * Math.PI / 180, tall: 1.76, wide: 1, late: 0, big: 0.8, arms: 'bent', side: i % 2 ? -1 : 1 }));
  function place(n, stuff, floor, size, things) {
    // in the way: every light, however high (it may hang on a tower, unless the room says what stands in it), strips within reach, and the line between two low lights
    const boxes = (things || []).filter((t) => t.kind === 'box' && (t.up || 0) < TALL), djs = onStage(things);
    const low = (s) => s.p[1] + floor < TALL, all = stuff.filter((s) => (s.light && !boxes.length) || low(s));
    if (!(n > 0) || !stuff.length || (!all.length && !boxes.length)) return [];
    const lights = all.filter((s) => s.light && low(s)), lines = [];
    lights.forEach((a, i) => lights.slice(i + 1).forEach((b) => { if (lines.length < 4000 && Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2]) < SPAN) lines.push([a.p, b.p]); }));
    const free = (x, z) => all.every((s) => Math.hypot(x - s.p[0], z - s.p[2]) >= CLEAR) && lines.every(([a, b]) => toLine(x, z, a, b) >= CLEAR) && boxes.every((t) => toBox(x, z, t) >= CLEAR);
    const b = bounds(all.length ? all : stuff), wide = size || null, cx = (b.x0 + b.x1) / 2;
    const x0 = wide ? 0.4 : b.x0 - 8, x1 = wide ? wide[0] - 0.4 : b.x1 + 8, z1 = wide ? wide[1] - 0.4 : b.z1 + 14;
    // in front of all of it; a rig that fills its room has no front: then on the floor between
    let from = b.z1 + 1, z0 = from;
    if (z1 - from < 1) { from = Math.max(0.4, (b.z0 + z1) / 2); z0 = wide ? 0.4 : b.z0; }
    const roll = dice(7), spots = [], row = APART * Math.sqrt(3) / 2, sparse = n < 12 ? 1.6 : 1;
    for (let j = 0, z = z0 + OFF; z <= z1 - OFF && j < 60; j++, z += row * sparse) {
      const half = Math.min(60, Math.ceil((x1 - x0) / (APART * sparse)));
      for (let i = -half; i <= half; i++) {
        const x = cx + (i + (j % 2 ? 0.5 : 0)) * APART * sparse + (roll() * 2 - 1) * OFF, zz = z + (roll() * 2 - 1) * OFF, how = roll();
        if (x >= x0 && x <= x1 && zz <= z1 && zz >= z0 && free(x, zz)) spots.push({ x, z: zz, near: Math.hypot((x - cx) / 1.7, zz - from) + how * 0.7 });
      }
    }
    spots.sort((p, q) => p.near - q.near);
    const back = djs.length ? djs[0].z : (b.z0 + b.z1) / 2;
    return spots.slice(0, n).map(({ x, z }) => {
      const to = Math.atan2(clamp((cx - x) * 0.4, -2, 2), Math.max(1.5, z - back)) + (roll() - 0.5) * 0.4, arms = roll();
      return { x, z, turn: to, tall: 1.58 + 0.32 * roll(), wide: 0.92 + 0.2 * roll(), late: (roll() - 0.5) * 0.16, big: 0.55 + 0.45 * roll(), arms: arms < 0.42 ? 'down' : arms < 0.76 || floor < 2.7 ? 'bent' : 'up', side: roll() < 0.5 ? -1 : 1 };
    });
  }

  // ---------------------------------------------------------------- how they move: a small dip on each beat, a sway over two
  const PARTS = 15, SIZE = 9;
  function figures(people, beat, floor, out) {
    out = out && out.length === people.length * PARTS * SIZE ? out : new Float32Array(people.length * PARTS * SIZE);
    let at = 0;
    people.forEach((p, who) => {
      const s = p.tall / 1.75, w = s * p.wide, b = beat + p.late, dip = p.big * 0.045 * (0.5 + 0.5 * Math.cos(2 * Math.PI * b)), sway = p.big * 0.03 * Math.sin(Math.PI * b), nod = 0.5 + 0.5 * Math.cos(2 * Math.PI * (b - 0.08));
      const fx = Math.sin(p.turn), fz = -Math.cos(p.turn), rx = -fz, rz = fx;
      // a place on the body: to its right, up from the floor, forward
      const q = (r, u, f) => [p.x + rx * r + fx * f, u + (p.up || 0) - floor, p.z + rz * r + fz * f];
      const piece = (a, ra, c, rc) => { out[at++] = a[0]; out[at++] = a[1]; out[at++] = a[2]; out[at++] = ra; out[at++] = c[0]; out[at++] = c[1]; out[at++] = c[2]; out[at++] = rc; out[at++] = who; };
      const hip = 0.92 * s - dip, chest = 1.4 * s - dip * 1.05, lean = 0.02 + 0.03 * nod * p.big;
      piece(q(sway * 1.3, 1.6 * s - dip, lean + 0.015), 0.088 * s, q(sway * 1.3, 1.66 * s - dip, lean + 0.01), 0.096 * s);       // head
      piece(q(sway * 1.1, chest, lean * 0.7), 0.055 * s, q(sway * 1.3, 1.56 * s - dip, lean), 0.052 * s);                        // neck
      piece(q(sway - 0.13 * w, chest, lean * 0.6), 0.075 * w, q(sway + 0.13 * w, chest, lean * 0.6), 0.075 * w);                  // shoulders
      piece(q(sway, chest - 0.1 * s, lean * 0.5), 0.125 * w, q(sway, hip + 0.08 * s, 0), 0.115 * w);                              // body
      piece(q(sway - 0.05 * w, hip, 0), 0.1 * w, q(sway + 0.05 * w, hip, 0), 0.1 * w);                                            // hips
      for (const side of [-1, 1]) {
        // the feet stay where they are, and the knee bends forwards
        const foot = 0.11 * w * side, a = [sway + 0.085 * w * side, hip - 0.03 * s, 0], up = 0.075 * s, leg = 0.41 * s;
        const dr = foot - a[0], du = up - a[1], d = Math.hypot(dr, du), h = Math.sqrt(Math.max(0, leg * leg - d * d / 4)), knee = q((foot + a[0]) / 2, (up + a[1]) / 2, h);
        piece(q(a[0], a[1], a[2]), 0.078 * w, knee, 0.052 * w); piece(knee, 0.05 * w, q(foot, up, 0), 0.036 * w);
        piece(q(foot, 0.035 * s, -0.03), 0.035 * s, q(foot + 0.015 * side, 0.03 * s, 0.13 * s), 0.03 * s);
      }
      for (const side of [-1, 1]) {
        const sh = [sway + 0.175 * w * side, chest, lean * 0.6], swing = Math.sin(Math.PI * b) * side * p.big, both = p.big > 0.8 || side === p.side;
        let e, f;
        if (p.arms === 'up' && both) { e = [0.05 * side, 0.2 + 0.03 * nod, 0.12]; f = [-0.02 * side, 0.21 + 0.03 * nod, 0.06]; }
        else if (p.arms === 'bent') { e = [0.05 * side, -0.25, 0.02 + 0.03 * swing]; f = [-0.05 * side, 0.06 + 0.07 * nod, 0.2]; }
        else { e = [0.035 * side, -0.27, 0.02 + 0.05 * swing]; f = [0, -0.23, 0.05 + 0.04 * swing]; }
        const el = q(sh[0] + e[0] * s, sh[1] + e[1] * s, sh[2] + e[2] * s), hand = q(sh[0] + (e[0] + f[0]) * s, sh[1] + (e[1] + f[1]) * s, sh[2] + (e[2] + f[2]) * s);
        piece(q(sh[0], sh[1], sh[2]), 0.052 * w, el, 0.04 * w);
        piece(el, 0.039 * w, hand, 0.036 * w);
      }
    });
    return out;
  }

  // ---------------------------------------------------------------- the light on them: the beams that hit them, and a little from every light
  function lit(people, lights, floor, out) {
    out = out && out.length === people.length * 8 ? out : new Float32Array(people.length * 8);
    out.fill(0);
    const on = lights.filter((l) => Math.max(l.rgb[0], l.rgb[1], l.rgb[2]) > 0.002);
    people.forEach((p, i) => {
      const y = p.tall * 0.75 + (p.up || 0) - floor, o = i * 8;
      out[o + 3] = p.x; out[o + 7] = p.z;
      for (const l of on) {
        const vx = p.x - l.at[0], vy = y - l.at[1], vz = p.z - l.at[2], d2 = vx * vx + vy * vy + vz * vz, d = Math.sqrt(d2) || 1, s = vx * l.dir[0] + vy * l.dir[1] + vz * l.dir[2];
        let e = 0.25 / (4 + d2);
        if (s > 0) {
          const r = l.r + l.k * s, off = Math.sqrt(Math.max(0, d2 - s * s)), into = clamp((r + 0.35 - off) / 0.5, 0, 1);      // (a body is 0.35 m to each side)
          e += 0.6 / (r + 0.2) * into * into * (3 - 2 * into);
        }
        const m = e * Math.max(l.rgb[0], l.rgb[1], l.rgb[2]) / d;
        for (let c = 0; c < 3; c++) out[o + c] += l.rgb[c] * e;
        out[o + 4] -= vx * m; out[o + 5] -= vy * m; out[o + 6] -= vz * m;
      }
      const n = Math.hypot(out[o + 4], out[o + 5], out[o + 6]);
      if (n > 1e-9) for (let c = 4; c < 7; c++) out[o + c] /= n; else out[o + 5] = 1;
    });
    return out;
  }

  // ---------------------------------------------------------------- decor in fluorescent paint, on the floor and three walls (none at the front, where one looks in)
  const SHAPES = 4, COLOURS = 4;
  function decor(stuff, floor, size) {
    if (!stuff.length) return new Float32Array(0);
    const b = bounds(stuff), roll = dice(23), out = [];
    const [x0, x1, z0, z1] = size ? [0, size[0], 0, size[1]] : [b.x0 - 1.5, b.x1 + 1.5, b.z0 - 1.5, b.z1 + 4];
    let n = 0;
    const add = (c, u, v) => { out.push(...c, ...u, ...v, n % SHAPES, (n * 3 + (n >> 2)) % COLOURS); n++; };
    const row = (l, room, make) => { const many = clamp(Math.round(l / room), 1, 14); for (let i = 0; i < many; i++) make((i + 0.5) / many * l, Math.min(l / many * 0.42, 1)); };
    const wall = (l, at, dir) => row(l, 2.4, (s, most) => {
      const r = Math.min(most, floor * 0.3, 0.4 + 0.35 * roll()), h = clamp(floor * (0.4 + 0.22 * roll()), r + 0.05, floor - r - 0.05), p = at(s);
      add([p[0], h - floor, p[1]], [dir[0] * r, 0, dir[1] * r], [0, r, 0]);
    });
    wall(x1 - x0, (s) => [x0 + s, z0 + 0.01], [1, 0]);
    wall(z1 - z0, (s) => [x0 + 0.01, z0 + s], [0, -1]);
    wall(z1 - z0, (s) => [x1 - 0.01, z0 + s], [0, 1]);
    row(z1 - z0, 3, (z, mz) => row(x1 - x0, 3.2, (x, mx) => {
      const r = Math.min(0.8 * mx, 0.8 * mz, 0.45 + 0.4 * roll()), a = roll() * Math.PI, c = Math.cos(a) * r, s = Math.sin(a) * r;
      // (turned about its middle, it stays between the walls)
      add([clamp(x0 + x + (roll() - 0.5) * 0.4, x0 + 1.42 * r, x1 - 1.42 * r), 0.006 - floor, clamp(z0 + z + (roll() - 0.5) * 0.4, z0 + 1.42 * r, z1 - 1.42 * r)], [c, 0, s], [s, 0, -c]);
    }));
    return new Float32Array(out);
  }
  // ---------------------------------------------------------------- scenery: boxes, truss and walls, as triangles
  const LOOKS = ['plain', 'stage', 'desk', 'decks', 'speaker', 'wood', 'metal', 'wall'], CORNER = 10;
  const TRUSS = 0.29, PIPE = 0.05, LACE = 0.02;        // m: its width, its pipes' and the bars' between them
  let last = { key: null, set: null };                 // (a page sends the same room with every small change of its lights)
  function scenery(things, floor, size) {
    const key = JSON.stringify([things, floor, size]);
    if (last.key !== key) last = { key, set: build(things, floor, size) };
    return last.set;
  }
  function build(things, floor, size) {
    const out = [];
    // a face: its middle, half its width and half its height (their cross product points out of it)
    const face = (m, u, v, look, uw, vh, one, mid) => {      // (mid: across is counted from its middle, 0.5 there)
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n) || 1;
      [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]].forEach(([a, b]) => out.push(m[0] + u[0] * a + v[0] * b, m[1] + u[1] * a + v[1] * b, m[2] + u[2] * a + v[2] * b,
        n[0] / l, n[1] / l, n[2] / l, mid ? 0.5 + a / 2 * uw : (a + 1) / 2 * uw, (b + 1) / 2 * vh, look, one ? 1 : 0));
    };
    // a box: its middle and half its three sides, r x u pointing to its front
    const box = (m, r, u, f, look, front, top) => {
      const s = (a, k) => a.map((x) => x * k), at = (a, k) => m.map((x, i) => x + a[i] * k), len = (a) => 2 * Math.hypot(...a);
      const lr = len(r), lu = len(u), lf = len(f);
      const w = Math.min(lr, lu);                      // (a loudspeaker's cones: as wide as its shorter side)
      face(at(f, 1), r, u, front == null ? look : front, front == null ? lr : lr / w, front == null ? lu : lu / w, false, front != null); face(at(f, -1), s(r, -1), u, look, lr, lu);
      face(at(r, 1), s(f, -1), u, look, lf, lu); face(at(r, -1), f, u, look, lf, lu);
      face(at(u, 1), r, s(f, -1), top == null ? look : top, top == null ? lr : 1, top == null ? lf : lf / lr); face(at(u, -1), r, f, look, lr, lf);
    };
    const bar = (a, b, w) => {
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d) || 1, e = d.map((x) => x / l), k = Math.abs(e[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      let p = [e[1] * k[2] - e[2] * k[1], e[2] * k[0] - e[0] * k[2], e[0] * k[1] - e[1] * k[0]];
      const h = Math.hypot(...p); p = p.map((x) => x / h);
      const q = [e[1] * p[2] - e[2] * p[1], e[2] * p[0] - e[0] * p[2], e[0] * p[1] - e[1] * p[0]];
      box(a.map((x, i) => (x + b[i]) / 2), e.map((x) => x * l / 2), p.map((x) => x * w / 2), q.map((x) => x * w / 2), LOOKS.indexOf('metal'));
    };
    (things || []).forEach((t) => {
      if (t.kind === 'box') {
        const a = (t.turn || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), [w, d, h] = t.size, look = Math.max(0, LOOKS.indexOf(t.look || 'plain')), own = t.look === 'speaker' || t.look === 'decks';
        box([t.at[0], (t.up || 0) + h / 2 - floor, t.at[1]], [c * w / 2, 0, s * w / 2], [0, h / 2, 0], [-s * d / 2, 0, c * d / 2], own ? 0 : look, t.look === 'speaker' ? look : null, t.look === 'decks' ? look : null);
      } else if (t.kind === 'truss') {
        const A = [t.a[0], -t.a[2], t.a[1]], B = [t.b[0], -t.b[2], t.b[1]], d = [0, 1, 2].map((i) => B[i] - A[i]), l = Math.hypot(...d), e = d.map((x) => x / l), k = Math.abs(e[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
        let p = [e[1] * k[2] - e[2] * k[1], e[2] * k[0] - e[0] * k[2], e[0] * k[1] - e[1] * k[0]]; const h = Math.hypot(...p); p = p.map((x) => x / h);
        const q = [e[1] * p[2] - e[2] * p[1], e[2] * p[0] - e[0] * p[2], e[0] * p[1] - e[1] * p[0]], r = (TRUSS - PIPE) / 2, steps = Math.max(1, Math.min(60, Math.round(l / 0.5)));
        const on = (s, [i, j]) => [0, 1, 2].map((c) => A[c] + e[c] * l * s + (p[c] * i + q[c] * j) * r), corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
        corners.forEach((c, i) => {
          bar(on(0, c), on(1, c), PIPE);
          const n = corners[(i + 1) % 4];
          for (let s = 0; s < steps; s++) bar(on(s / steps, s % 2 ? n : c), on((s + 1) / steps, s % 2 ? c : n), LACE);
        });
      } else if (t.kind === 'walls' && size) {
        const [w, d] = size, wall = (m, u) => face(m, u, [0, floor / 2, 0], LOOKS.indexOf('wall'), 2 * Math.hypot(...u), floor, true);
        wall([w / 2, -floor / 2, 0], [w / 2, 0, 0]); wall([w / 2, -floor / 2, d], [-w / 2, 0, 0]);
        wall([0, -floor / 2, d / 2], [0, 0, -d / 2]); wall([w, -floor / 2, d / 2], [0, 0, d / 2]);
      }
    });
    return new Float32Array(out);
  }

  const uv = (c) => { const all = c[0] + c[1] + c[2]; return all > 1e-6 ? c[2] * c[2] / all : 0; };

  // ---------------------------------------------------------------- a head's swing on one axis: no faster than its top speed, which it needs RAMP s to
  // reach and to lose. A profile says how fast it turns but not how fast it starts. keen: how hard it closes the last degrees, per second
  const RAMP = 0.3, STEP = 1 / 120;
  function swing(at, speed, goal, top, dt, keen) {
    const most = top / RAMP, brake = most * 0.8, near = brake / (keen * keen), steps = Math.max(1, Math.ceil(dt / STEP - 1e-6)), h = dt / steps;
    if (!(dt > 0)) return [at, speed];
    for (let i = 0; i < steps; i++) {
      const d = goal - at, a = Math.abs(d);
      if (a < 0.02 && Math.abs(speed) < most * STEP) return [goal, 0];
      const want = Math.sign(d) * Math.min(top, a < near ? keen * a : Math.sqrt(2 * brake * (a - near / 2)));
      speed += clamp(want - speed, -most * h, most * h);
      at += speed * h;
    }
    return [at, speed];
  }

  // a strip as three lamps, for what stands in the room: `samples` its places (x, y, z, u; one for every other LED or so), `colours` its
  // colours (four bytes each, as many as the picture of it has). The two are not as many, so each third is taken by its own count.
  function thirds(samples, colours, gamma) {
    const last = samples.length / 4 - 1, n = colours.length / 4, out = [];
    if (last < 1) return out;
    const at = (f) => { const i = Math.round(f * last) * 4; return [samples[i], samples[i + 1], samples[i + 2]]; };
    for (let part = 0; part < 3; part++) {
      const from = Math.round(part * n / 3), to = Math.round((part + 1) * n / 3), a = at(part / 3), b = at((part + 1) / 3), rgb = [0, 0, 0];
      let took = 0;
      for (let k = from; k < to; k += 4, took++) for (let c = 0; c < 3; c++) rgb[c] += Math.pow(colours[k * 4 + c] / 255, gamma);
      out.push({ at: a.map((x, i) => (x + b[i]) / 2), long: Math.min(1.5, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])), rgb: rgb.map((x) => x / took) });
    }
    return out;
  }
  // ---------------------------------------------------------------- the beat they move to: what the lights hear, else its own at the same pace
  class Beat {
    constructor(bpm) { this.bpm = bpm || 110; this.from = 0; this.t = 0; }
    at(t) { return this.from + (t - this.t) * this.bpm / 60; }
    hear(bpm, phase, t) {
      if (!(bpm > 0) || !(phase >= 0 && phase <= 1)) return;
      const now = this.at(t), off = now - phase - Math.round(now - phase);
      this.from = now - clamp(off, -0.05, 0.05);       // (ten times a second: in step within a second, without a jerk)
      this.t = t; this.bpm = bpm;
    }
  }

  root.Stage3D = { thirds, place, onStage, figures, lit, decor, scenery, LOOKS, CORNER, uv, swing, Beat, PARTS, SIZE, CLEAR, TALL, RAMP };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.Stage3D;
}(typeof window !== 'undefined' ? window : this));
