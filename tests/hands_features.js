// Hand features and the trained-gesture classifier of web/hands.js (phase 11).   node tests/hands_features.js
//
// Generated hands (the fake camera's parametric model, MediaPipe-shaped: 21 points with handedness and a gesture) go
// through the same process() as the camera. Checks: position and mirroring, the handedness swap, size, pinch, open,
// angle, gesture names and the 0.6 threshold, the message (contract, size), normalisation (left = mirrored right),
// the classifier (k = 5) on new samples, its "none" for untrained poses, its speed, and the overlap warning.
// Exits 1 on any failure.
'use strict';

const path = require('path');
const H = require(path.join(__dirname, '..', 'web', 'hands.js'));

let passed = 0;
const failures = [];
const pending = [];
function check(name, fn) {
  const done = (err) => { if (err) failures.push(name + ': ' + err); else passed++; };
  const threw = (e) => failures.push(name + ': threw ' + (e && e.stack || e));
  try {
    const r = fn();
    if (r && typeof r.then === 'function') pending.push(r.then(done, threw)); else done(r);
  } catch (e) { threw(e); }
}
const A = 4 / 3;
function one(spec, aspect, model) {
  const res = H.fake.result([Object.assign({ noise: 0 }, spec)], aspect || A);
  return H.process(res, aspect || A, model || null)[0];
}
const near = (v, want, tol) => Math.abs(v - want) <= tol;

// ---- the result shape the fake gives is MediaPipe's
check('fake result is MediaPipe-shaped', () => {
  const r = H.fake.result([{ hand: 'right', pose: 'open', x: 0.5, y: 0.5, size: 0.2 }, { hand: 'left', pose: 'fist', x: 0.3, y: 0.5, size: 0.2 }], A, H.fake.rng(1));
  if (r.landmarks.length !== 2 || r.landmarks[0].length !== 21) return 'landmarks';
  if (!r.landmarks[0].every((p) => ['x', 'y', 'z'].every((k) => Number.isFinite(p[k])))) return 'points';
  if (r.handedness[0][0].categoryName !== 'Left' || r.handedness[1][0].categoryName !== 'Right') return 'labels (MediaPipe names the user\'s right hand "Left" in an unmirrored picture): ' + r.handedness.map((h) => h[0].categoryName);
  if (r.gestures[0][0].categoryName !== 'Open_Palm' || r.gestures[1][0].categoryName !== 'Closed_Fist') return 'gestures';
  if (r.worldLandmarks.length !== 2) return 'worldLandmarks';
  return null;
});

// ---- position and mirroring: x is mirrored (0 = the user's left), y = 0 at the top
check('x, y follow the palm centre, mirrored', () => {
  for (const [x, y] of [[0.2, 0.3], [0.8, 0.7], [0.5, 0.5]]) {
    const h = one({ hand: 'right', pose: 'open', x, y, size: 0.2 });
    if (!near(h.x, x, 0.002) || !near(h.y, y, 0.002)) return `want ${x},${y} got ${h.x},${h.y}`;
  }
  const r = H.fake.result([{ hand: 'right', pose: 'open', x: 0.8, y: 0.5, size: 0.2, noise: 0 }], A);
  const raw = r.landmarks[0].reduce((s, p) => s + p.x, 0) / 21;
  if (raw > 0.5) return 'the camera picture (unmirrored) should have this hand on its left, raw mean x ' + raw.toFixed(3);
  return null;
});
check('handedness: the label swap', () => {
  if (H.handOf('Left') !== 'right' || H.handOf('Right') !== 'left') return 'labels for an unmirrored picture are swapped';
  for (const hand of ['left', 'right']) for (const pose of ['open', 'fist', 'victory']) {
    const h = one({ hand, pose, x: 0.5, y: 0.5, size: 0.2 });
    if (h.hand !== hand) return `${hand} ${pose} came out ${h.hand}`;
  }
  return null;
});
check('aspect: 16:9 and 4:3 give the same features', () => {
  const a = one({ hand: 'right', pose: 'pinch', x: 0.4, y: 0.6, size: 0.2, roll: 20 }, 4 / 3);
  const b = one({ hand: 'right', pose: 'pinch', x: 0.4, y: 0.6, size: 0.2, roll: 20 }, 16 / 9);
  for (const k of ['x', 'y', 'size', 'pinch', 'open', 'angle']) if (!near(a[k], b[k], 0.01)) return `${k}: ${a[k]} vs ${b[k]}`;
  return null;
});

// ---- size
check('size grows with the palm in the picture', () => {
  const s = [0.08, 0.16, 0.3].map((size) => one({ hand: 'right', pose: 'open', x: 0.5, y: 0.5, size }).size);
  if (!(s[0] < s[1] && s[1] < s[2])) return s.join(' ');
  if (!near(s[1], 0.4, 0.02)) return 'a palm 0.16 of the picture high should be size 0.4, is ' + s[1];
  if (one({ hand: 'right', pose: 'open', x: 0.5, y: 0.5, size: 0.6 }).size !== 1) return 'clamped to 1';
  return null;
});

// ---- pinch
check('pinch: 1 touching, 0 apart, 0 in a fist', () => {
  const p = one({ hand: 'right', pose: 'pinch', x: 0.5, y: 0.5, size: 0.2 }).pinch;
  const o = one({ hand: 'right', pose: 'open', x: 0.5, y: 0.5, size: 0.2 }).pinch;
  const f = one({ hand: 'right', pose: 'fist', x: 0.5, y: 0.5, size: 0.2 }).pinch;
  const t = one({ hand: 'right', pose: 'thumb_up', x: 0.5, y: 0.5, size: 0.2 }).pinch;
  if (p < 0.9) return 'pinch pose ' + p;
  if (o > 0.05) return 'open hand ' + o;
  if (f > 0.1) return 'fist (the thumb lies on the curled index finger) ' + f;
  if (t > 0.1) return 'thumb up ' + t;
  return null;
});
check('pinch rises steadily as the thumb closes', () => {
  let prev = -1;
  for (let k = 0; k <= 10; k++) {
    const v = one({ hand: 'right', pose: 'pinch', pinch: k / 10, x: 0.5, y: 0.5, size: 0.2 }).pinch;
    if (v < prev - 1e-9) return `fell at ${k / 10}: ${prev} -> ${v}`;
    prev = v;
  }
  return prev > 0.9 ? null : 'ends at ' + prev;
});
check('pinch and open don\'t depend on distance, position or hand', () => {
  const base = one({ hand: 'right', pose: 'pinch', pinch: 0.5, x: 0.5, y: 0.5, size: 0.2 });
  for (const spec of [{ size: 0.08 }, { size: 0.35 }, { x: 0.15, y: 0.8 }, { hand: 'left' }, { roll: 40 }]) {
    const h = one(Object.assign({ hand: 'right', pose: 'pinch', pinch: 0.5, x: 0.5, y: 0.5, size: 0.2 }, spec));
    if (!near(h.pinch, base.pinch, 0.02)) return `pinch ${JSON.stringify(spec)}: ${h.pinch} vs ${base.pinch}`;
    if (!near(h.open, base.open, 0.02)) return `open ${JSON.stringify(spec)}: ${h.open} vs ${base.open}`;
  }
  return null;
});

// ---- open
check('open: 0 for a fist, 1 for a flat hand, between when relaxed', () => {
  const f = one({ hand: 'right', pose: 'fist', x: 0.5, y: 0.5, size: 0.2 }).open;
  const o = one({ hand: 'right', pose: 'open', x: 0.5, y: 0.5, size: 0.2 }).open;
  const r = one({ hand: 'right', pose: 'rest', x: 0.5, y: 0.5, size: 0.2 }).open;
  if (f > 0.05) return 'fist ' + f;
  if (o < 0.95) return 'open ' + o;
  if (!(r > 0.3 && r < 0.9)) return 'rest ' + r;
  return null;
});

// ---- angle
check('angle: the roll, -1..1 for -90..90 degrees, + = clockwise, the same for both hands', () => {
  for (const hand of ['right', 'left']) for (const [roll, want] of [[0, 0], [45, 0.5], [-45, -0.5], [90, 1], [-90, -1], [150, 1], [-150, -1]]) {
    const h = one({ hand, pose: 'open', x: 0.5, y: 0.5, size: 0.2, roll });
    if (!near(h.angle, want, 0.01)) return `${hand} roll ${roll}: ${h.angle}, want ${want}`;
  }
  return null;
});

check('angle: past 90 degrees it stays on the side the hand turned to (no jump at upside down)', () => {
  for (const hand of ['right', 'left']) for (const dir of [1, -1]) {
    let prev = {}, last = 0;
    const path = [];
    for (let r = 0; r <= 200; r += 10) path.push(r);
    for (let r = 190; r >= 120; r -= 10) path.push(r);
    for (const r of path) {
      const res = H.fake.result([{ hand, pose: 'open', x: 0.5, y: 0.5, size: 0.2, roll: dir * r }], A, null);
      const h = H.process(res, A, null, prev)[0];
      if (Math.abs(h.angle - last) > 0.2) return `${hand} ${dir * r}°: ${last} -> ${h.angle}`;
      last = h.angle; prev = H.memo([h]);
    }
    if (last !== dir) return `${hand} ends at ${last}`;
  }
  return null;
});

// ---- gestures
check('gesture names: MediaPipe -> ours', () => {
  const want = { Open_Palm: 'open_palm', Closed_Fist: 'closed_fist', Pointing_Up: 'pointing_up', Thumb_Up: 'thumb_up', Thumb_Down: 'thumb_down',
    Victory: 'victory', ILoveYou: 'iloveyou', None: 'none', '': 'none', Wave: 'none' };
  for (const [k, v] of Object.entries(want)) if (H.gestureName(k) !== v) return `${k} -> ${H.gestureName(k)}`;
  return null;
});
check('every built-in gesture comes through, below 0.6 is none', () => {
  for (const g of H.GESTURES) {
    const h = one({ hand: 'right', pose: g, x: 0.5, y: 0.5, size: 0.2 });
    if (h.gesture !== g || !(h.score >= 0.6)) return `${g}: ${h.gesture} ${h.score}`;
  }
  const low = one({ hand: 'right', pose: 'victory', x: 0.5, y: 0.5, size: 0.2, score: 0.55 });
  if (low.gesture !== 'none' || low.score !== 0) return 'score 0.55: ' + low.gesture + ' ' + low.score;
  return null;
});

check('gesture hysteresis: from 0.6 on, kept down to 0.45 on the same hand', () => {
  const at = (score, prev) => H.process(H.fake.result([{ hand: 'right', pose: 'victory', x: 0.5, y: 0.5, size: 0.2, score }], A, null), A, null, prev)[0];
  if (at(0.5).gesture !== 'none') return 'a new gesture at 0.5 counted';
  const on = at(0.7);
  if (on.gesture !== 'victory') return 'not on at 0.7';
  const kept = at(0.5, H.memo([on]));
  if (kept.gesture !== 'victory' || kept.builtin !== 'victory') return 'not kept at 0.5: ' + kept.gesture;
  if (at(0.4, H.memo([kept])).gesture !== 'none') return 'kept at 0.4';
  const other = H.memo([Object.assign({}, on, { hand: 'left' })]);
  return at(0.5, other).gesture === 'none' ? null : 'kept for the other hand';
});

// ---- the message
check('message: the contract\'s keys, ranges, at most 2 hands, under 2 KB', () => {
  const r = H.fake.result([{ hand: 'right', pose: 'pinch', x: 0.9, y: 0.1, size: 0.5 }, { hand: 'left', pose: 'victory', x: 0.1, y: 0.9, size: 0.1, roll: 130 }], A, H.fake.rng(3));
  const hands = H.process(r, A, null);
  const m = H.message('office', 'abcdef12', 'Edge on Windows', hands.concat(hands));
  if (m.hands.length !== 2) return 'hands ' + m.hands.length;
  const keys = 'hand,x,y,size,pinch,open,angle,gesture,builtin,score';
  for (const h of m.hands) {
    if (Object.keys(h).join(',') !== keys) return 'keys ' + Object.keys(h);
    for (const k of ['x', 'y', 'size', 'pinch', 'open', 'score']) if (!(h[k] >= 0 && h[k] <= 1)) return k + ' ' + h[k];
    if (!(h.angle >= -1 && h.angle <= 1)) return 'angle';
    if (!['left', 'right'].includes(h.hand)) return 'hand';
    if (!H.GESTURES.concat('none').includes(h.builtin)) return 'builtin ' + h.builtin;
  }
  const n = Buffer.byteLength(JSON.stringify(m));
  if (n > 2048) return n + ' bytes';
  if ('lms' in m.hands[0] || 'label' in m.hands[0] || 'aspect' in m.hands[0]) return 'landmarks must not be sent';
  return null;
});
check('process: garbage in gives no hands, not an exception', () => {
  const bad = [null, {}, { landmarks: 'x' }, { landmarks: [[{ x: 1 }]] }, { landmarks: [new Array(21).fill({ x: NaN, y: 0 })] }];
  for (const b of bad) if (H.process(b, A, null).length) return JSON.stringify(b).slice(0, 60);
  return null;
});
check('device label', () => {
  const ua = {
    'Edge on Windows': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
    'Safari on iPhone': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    'Chrome on Android': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    'Firefox on macOS': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.5; rv:133.0) Gecko/20100101 Firefox/133.0',
  };
  for (const [want, u] of Object.entries(ua)) if (H.deviceLabel(u) !== want) return `${want}: ${H.deviceLabel(u)}`;
  return null;
});

// ---- normalisation
check('normalise: 63 numbers, wrist at 0, palm length 1, left = mirrored right', () => {
  const r = H.fake.result([{ hand: 'right', pose: 'iloveyou', x: 0.3, y: 0.4, size: 0.25, noise: 0 }, { hand: 'left', pose: 'iloveyou', x: 0.7, y: 0.6, size: 0.12, noise: 0 }], A);
  const a = H.normalise(r.landmarks[0], r.handedness[0][0].categoryName, A);
  const b = H.normalise(r.landmarks[1], r.handedness[1][0].categoryName, A);
  if (a.length !== 63 || !a.every(Number.isFinite)) return 'shape';
  if (a[0] !== 0 || a[1] !== 0 || a[2] !== 0) return 'wrist';
  const len = Math.hypot(a[27], a[28], a[29]);
  if (!near(len, 1, 1e-3)) return 'palm length ' + len;
  let worst = 0;
  for (let i = 0; i < 63; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
  return worst < 0.01 ? null : 'left vs right differ by ' + worst;
});

// ---- the classifier
// samples as a person makes them: the pose with small changes in finger curl, roll, distance and position
function samples(pose, n, seed, hand) {
  const rand = H.fake.rng(seed);
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = H.fake.blendPose(pose, pose, 0);
    p.curl = p.curl.map((c) => Math.min(1, Math.max(0, c + (rand() - 0.5) * 0.12)));
    const spec = { hand: hand || 'right', pose: p, x: 0.3 + rand() * 0.4, y: 0.3 + rand() * 0.4, size: 0.14 + rand() * 0.1, roll: (rand() - 0.5) * 14, noise: 0.002 };
    const r = H.fake.result([spec], A, rand);
    out.push({ lms: r.landmarks[0], label: r.handedness[0][0].categoryName, sample: H.normalise(r.landmarks[0], r.handedness[0][0].categoryName, A) });
  }
  return out;
}
const TRAIN = ['victory', 'closed_fist', 'iloveyou', 'pinch'];
const gestures = TRAIN.map((g, i) => ({ id: 'g' + i, name: g, samples: samples(g, 30, 100 + i).map((s) => s.sample) }));
const model = new H.Model(gestures);
check('classifier: new samples of trained poses are recognised (both hands)', () => {
  let ok = 0, n = 0;
  const wrong = [];
  TRAIN.forEach((g, i) => {
    for (const hand of ['right', 'left']) for (const s of samples(g, 20, 500 + i * 7 + (hand === 'left' ? 1 : 0), hand)) {
      const t = model.classify(s.sample);
      n++;
      if (t.id === 'g:g' + i && t.score >= H.MIN_SCORE) ok++; else wrong.push(`${g}/${hand}->${t.id}@${t.score}`);
    }
  });
  return ok / n >= 0.95 ? null : `${ok}/${n}: ${wrong.slice(0, 5).join(', ')}`;
});
check('classifier: untrained poses give none', () => {
  const bad = [];
  for (const g of ['open_palm', 'pointing_up', 'thumb_up', 'thumb_down', 'rest']) for (const s of samples(g, 15, 900 + g.length)) {
    const t = model.classify(s.sample);
    if (t.id !== 'none' && t.score >= H.MIN_SCORE) bad.push(`${g}->${t.id}@${t.score}`);
  }
  return bad.length <= 1 ? null : bad.length + ' false: ' + bad.slice(0, 5).join(', ');
});
check('classifier: well under 1 ms a hand with 12 gestures of 120 samples', () => {
  const big = [];
  for (let i = 0; i < 12; i++) big.push({ id: 'b' + i, name: 'b' + i, samples: samples(H.CYCLE[i % H.CYCLE.length], 120, 40 + i).map((s) => s.sample) });
  const m = new H.Model(big);
  const probe = samples('victory', 50, 77).map((s) => s.sample);
  for (const s of probe) m.classify(s);                 // warm up
  const t0 = process.hrtime.bigint();
  const runs = 400;
  for (let i = 0; i < runs; i++) m.classify(probe[i % probe.length]);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6 / runs;
  return ms < 0.5 ? null : ms.toFixed(3) + ' ms';
});
check('classifier: process() reports the trained gesture as g:<id>, over the built-in one', () => {
  const s = samples('victory', 1, 4242)[0];
  const res = { landmarks: [s.lms], handedness: [[{ categoryName: s.label, score: 0.9 }]], gestures: [[{ categoryName: 'Victory', score: 0.9 }]] };
  const h = H.process(res, A, model)[0];
  if (h.gesture !== 'g:g0') return 'got ' + h.gesture;
  if (h.builtin !== 'victory') return 'builtin ' + h.builtin;
  const none = H.process(res, A, new H.Model([]))[0];
  return none.gesture === 'victory' ? null : 'without training ' + none.gesture;
});
check('classifier: bad samples are skipped, an empty model says none', () => {
  const m = new H.Model([{ id: 'x', name: 'x', samples: [[1, 2, 3], null, new Array(63).fill(NaN)] }, { id: 7 }, null]);
  if (m.n !== 0) return 'n ' + m.n;
  const t = m.classify(samples('victory', 1, 1)[0].sample);
  return t.id === 'none' && t.score === 0 ? null : JSON.stringify(t);
});
check('classifier: 30 still samples of a pose are recognised tilted 20 and 45 degrees, not 75 or 90, both hands', () => {
  const still = (hand, roll, seed) => {
    const rand = H.fake.rng(seed);
    const r = H.fake.result([{ hand, pose: 'iloveyou', x: 0.5 + (rand() - 0.5) * 0.02, y: 0.5, size: 0.2, roll, noise: 0.002 }], A, rand);
    return H.normalise(r.landmarks[0], r.handedness[0][0].categoryName, A);
  };
  const m = new H.Model([{ id: 'rock', name: 'rock', samples: Array.from({ length: 30 }, (_, i) => still('right', 0, 10 + i)) },
    { id: 'v', name: 'v', samples: samples('victory', 30, 5).map((s) => s.sample) }]);
  for (const hand of ['right', 'left']) for (const roll of [20, -20, 45, -45]) {
    const t = m.classify(still(hand, roll, 99 + roll));
    if (t.id !== 'g:rock' || t.score < H.MIN_SCORE) return `${hand} ${roll}°: ${t.id} ${t.score}`;
  }
  for (const hand of ['right', 'left']) for (const roll of [75, -75, 90, -90]) {   // (turned that far: another pose)
    const t = m.classify(still(hand, roll, 199 + roll));
    if (t.id === 'g:rock' && t.score >= H.MIN_SCORE) return `${hand} ${roll}°: still recognised, score ${t.score}`;
  }
  return null;
});
check('classifier: the 7 built-in poses trained as gestures stay apart (thumb up and down too)', () => {
  const all = H.GESTURES.map((g, i) => ({ id: g, name: g, samples: samples(g, 30, 700 + i).map((s) => s.sample) }));
  const m = new H.Model(all);
  let ok = 0, n = 0;
  const wrong = [];
  H.GESTURES.forEach((g, i) => {
    for (const s of samples(g, 20, 800 + i)) { const t = m.classify(s.sample); n++; if (t.id === 'g:' + g && t.score >= H.MIN_SCORE) ok++; else wrong.push(`${g}->${t.id}@${t.score}`); }
  });
  if (ok / n < 0.95) return `${ok}/${n}: ${wrong.slice(0, 5).join(', ')}`;
  const w = H.analyse(all);
  return w.length ? 'flagged as close: ' + JSON.stringify(w) : null;
});
check('classifier: stored samples from before the upright change still match', () => {
  // (normalise() has always stored the hand as seen, relative to the wrist; the model turns them upright itself)
  const t = model.classify(samples('victory', 1, 31337)[0].sample);
  return t.id === 'g:g0' && t.score >= H.MIN_SCORE ? null : JSON.stringify(t);
});
check('analyse: a gesture trained twice under two names is flagged, distinct ones are not', () => {
  const clean = H.analyse(gestures);
  if (clean.length) return 'distinct gestures flagged: ' + JSON.stringify(clean);
  const dup = gestures.concat([{ id: 'dup', name: 'victory again', samples: samples('victory', 30, 321).map((s) => s.sample) }]);
  const w = H.analyse(dup);
  const hit = w.find((x) => x.id === 'dup' && x.other === 'g0');
  return hit ? null : 'not flagged: ' + JSON.stringify(w);
});

// ---- MediaPipe's usage reports
check('telemetry: fetch and sendBeacon to googleapis.com are refused, everything else passes', async () => {
  const calls = [], beacons = [];
  class Resp { constructor(body, o) { this.status = o.status; this.ok = o.status >= 200 && o.status < 300; } }
  const g = { location: { href: 'http://localhost:8099/#inputs/camera' }, Response: Resp,
    fetch(u) { calls.push(String(u.url || u)); return Promise.resolve(new Resp(null, { status: 200 })); },
    navigator: { sendBeacon(u) { beacons.push(String(u)); return true; } } };
  if (!H.blockTelemetry(g)) return 'not installed';
  if (H.blockTelemetry(g)) return 'installed twice';
  const r = await g.fetch('https://odml.pa.googleapis.com/v1/log', { method: 'POST' });
  if (r.status !== 403 || r.ok) return 'odml not refused: ' + r.status;
  const r2 = await g.fetch({ url: 'https://ODML.pa.googleapis.com/v1/log?x=1' });
  if (r2.status !== 403) return 'Request object not refused';
  for (const u of ['vendor/mediapipe/wasm/vision_wasm_internal.wasm', '/api/hands', 'http://localhost:8099/vendor/mediapipe/models/gesture_recognizer.task'])
    if ((await g.fetch(u)).status !== 200) return u + ' refused';
  if (calls.some((u) => /googleapis/i.test(u))) return 'reached the network: ' + calls;
  if (g.navigator.sendBeacon('https://odml.pa.googleapis.com/v1/log', 'x') !== false || beacons.length) return 'beacon passed';
  if (g.navigator.sendBeacon('/api/x', 'y') !== true) return 'own beacon refused';
  for (const u of ['https://googleapis.com.evil.example/', 'https://example.com/odml.pa.googleapis.com']) if (H.telemetryUrl(u, 'http://localhost/')) return 'over-matched ' + u;
  return null;
});

check('analyser: in steps of one gesture, the same warnings as analyse(), and one step per gesture', () => {
  const close = [{ id: 'a', name: 'a', samples: samples('victory', 30, 31).map((s) => s.sample) },
    { id: 'b', name: 'b', samples: samples('victory', 30, 32).map((s) => s.sample) },
    { id: 'c', name: 'c', samples: samples('thumb_up', 30, 33).map((s) => s.sample) }];
  const whole = H.analyse(close);
  const a = H.analyser(close);
  let steps = 0;
  while (!a.step()) steps++;
  steps++;
  if (steps !== 3) return `${steps} steps for 3 gestures`;
  if (JSON.stringify(a.result) !== JSON.stringify(whole)) return `${JSON.stringify(a.result)} vs ${JSON.stringify(whole)}`;
  if (!whole.some((w) => w.id === 'a' && w.other === 'b')) return 'two victory gestures not warned: ' + JSON.stringify(whole);
  if (whole.some((w) => w.id === 'c' || w.other === 'c')) return 'thumb up warned: ' + JSON.stringify(whole);
  return H.analyser([]).step() === true ? null : 'an empty list is not done at once';
});

// ---- the socket: a stalled network builds no backlog
check('socket: while data waits unsent nothing more is sent; afterwards one message, the newest', async () => {
  const sockets = [];
  class FakeWS {
    constructor(url) { this.url = url; this.readyState = 1; this.bufferedAmount = 0; this.sent = []; sockets.push(this); setTimeout(() => this.onopen && this.onopen(), 0); }
    send(d) { this.sent.push({ d: JSON.parse(d), newest: tr.hands()[0] ? tr.hands()[0].x : null, at: Date.now() }); }
    close() { this.readyState = 3; }
  }
  const g = global;
  const saved = { WebSocket: g.WebSocket, location: g.location };
  g.WebSocket = FakeWS; g.location = { protocol: 'http:', host: 'test' };
  let x = 0.1;
  const tr = H.Tracker({ project: () => 'office', client: 'test1234', device: 'Test' });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    tr.startSim(() => { x = Math.min(0.9, x + 0.004); return { hand: 'right', pose: 'open', x, y: 0.5, size: 0.2 }; });
    await wait(300);
    const ws = sockets[0];
    if (!ws || !ws.sent.length) return 'nothing sent before the stall';
    ws.bufferedAmount = 4096;                            // the network stalls
    const before = ws.sent.length;
    await wait(600);
    if (ws.sent.length !== before) return `${ws.sent.length - before} sent during the stall`;
    ws.bufferedAmount = 0;                               // it drains
    const t0 = Date.now();
    for (let i = 0; i < 100 && ws.sent.length === before; i++) await wait(2);   // (the first one; the next is a send interval, 33 ms, later)
    const after = ws.sent.filter((m) => m.at >= t0);
    if (after.length !== 1) return `${after.length} messages right after the stall, want 1`;
    if (after.length === 1 && Math.abs(after[0].d.hands[0].x - after[0].newest) > 1e-9) return `not the newest: ${after[0].d.hands[0].x} vs ${after[0].newest}`;
    await wait(300);
    const rate = ws.sent.filter((m) => m.at >= t0).length;
    if (rate > 12) return `${rate} in 325 ms after the stall (a backlog)`;
    return null;
  } finally {
    tr.stop();
    g.WebSocket = saved.WebSocket; g.location = saved.location;
  }
});

// ---- the fake scenarios
check('scenarios: each gives 0-2 valid hands for a minute of time', () => {
  for (const name of H.SCENARIOS) for (let t = 0; t < 60; t += 0.37) {
    const specs = H.fake.scenario(name, t);
    if (!Array.isArray(specs) || specs.length > 2) return name + ' count';
    const hands = H.process(H.fake.result(specs, A, H.fake.rng(5)), A, null);
    if (hands.length !== specs.length && name !== 'passby') return `${name} at ${t}: ${hands.length} of ${specs.length}`;
    for (const h of hands) for (const k of ['x', 'y', 'size', 'pinch', 'open']) if (!(h[k] >= 0 && h[k] <= 1)) return `${name} ${k}=${h[k]}`;
  }
  return null;
});
check('scenario cycle: every gesture of the cycle is reported in turn', () => {
  const seen = new Set();
  for (let t = 0; t < H.CYCLE.length * 2.5; t += 0.1) {
    const h = H.process(H.fake.result(H.fake.scenario('cycle', t), A, null), A, null)[0];
    if (h && h.gesture !== 'none') seen.add(h.gesture);
  }
  const want = H.GESTURES.filter((g) => H.CYCLE.includes(g));
  const missing = want.filter((g) => !seen.has(g));
  return missing.length ? 'missing ' + missing : null;
});

Promise.all(pending).then(() => {
  console.log(`hands_features: ${passed} passed, ${failures.length} failed`);
  for (const f of failures) console.log('  FAIL ' + f);
  process.exit(failures.length ? 1 : 0);
});
