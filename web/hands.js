/* Lightshaders – hands as an input, the browser side (phase 11, docs/product/phase-11.md).

   MediaPipe's Gesture Recognizer (web/vendor/mediapipe/, run on this browser's GPU, or its CPU) finds up to two hands
   in the camera picture: 21 landmarks each, the handedness and one of 7 built-in gestures. This file turns them into
   a few numbers per hand and sends those to Lightshaders over /ws/hands, at most 30 times a second. The picture never
   leaves the browser.

   - features(landmarks, label, aspect) -> {hand, x, y, size, pinch, open, angle}
   - normalise(landmarks, label, aspect) -> 63 numbers (wrist-relative, divided by the palm's length, left hands
     mirrored): one sample of a trained gesture, and what the classifier compares
   - Model(gestures).classify(sample) -> {id, score}: nearest neighbours (k = 5); analyse(gestures) -> overlap warnings
   - fake: a parametric hand that produces MediaPipe-shaped results (21 points with handedness and a gesture), for
     ?fakehands=<scenario> and the mouse-driven simulated hand. Both go through the same process() as the camera.
   - Tracker (browser only): the camera, the fake or the simulated hand -> process() -> the socket.

   Coordinates: MediaPipe gives x, y in 0..1 of the camera picture as the camera sees it (not mirrored), y down, and z
   (depth from the wrist, about the scale of x). Its handedness label assumes a mirrored (selfie) picture, so for the
   unmirrored picture we give it the label is the other hand. All features are taken in the mirrored "view" (what the
   user sees, as in a mirror), in units of the picture's height: X = (1 - x) * aspect, Y = y, Z = z * aspect.

   Loads in a page (window.Hands) and in node.js (module.exports, tests/hands_features.js). */
(function (root, factory) {
  const H = factory();
  if (typeof module === 'object' && module.exports) module.exports = H;
  else root.Hands = H;
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const GESTURES = ['open_palm', 'closed_fist', 'pointing_up', 'thumb_up', 'thumb_down', 'victory', 'iloveyou'];
  const MIN_SCORE = 0.6;              // a gesture below this score is "none" (the brief)
  const HOLD_SCORE = 0.45;            // ...but one already seen on this hand stays until its score drops below this
  const SEND_HZ = 30;                 // the contract: at most 30 messages a second
  // the vendored MediaPipe (web/vendor/mediapipe/README.md): every URL of it carries ?v=<this>, so an upgrade (change
  // it here with the files) never meets a copy a browser cached before
  const MEDIAPIPE = '1.4.0';
  const LABEL_SWAPPED = true;         // MediaPipe's handedness assumes a mirrored picture; ours isn't
  // feature ranges, in palm lengths (wrist to the middle finger's base knuckle)
  const PINCH_NEAR = 0.25, PINCH_FAR = 1.0;     // thumb tip to index tip: touching .. apart
  const OPEN_FIST = 0.45, OPEN_FLAT = 1.15;      // mean fingertip distance from the palm centre: fist .. flat hand
  const INDEX_CURLED = 0.55, INDEX_OUT = 0.75;   // index tip from the palm centre: in a fist .. reaching for the thumb
  const SIZE_SCALE = 2.5;             // size 1 = a palm 0.4 of the picture's height long (the hand about 30 cm away)
  // the classifier: root-mean-square distance per point, in palm lengths
  const K = 5, NEAR = 0.15, FAR = 0.3;           // full score up to NEAR, none from FAR
  const Z_WEIGHT = 0.5;                          // depth is noisier than x and y
  const ROLL_Q = 0.19;                           // roll difference (radians, squared) added to the shape distance:
                                                 // 30° costs 0.05, 45° 0.12 (still a full score), 60° 0.21 (the
                                                 // MIN_SCORE edge; a gesture already shown stays to about 65°, HOLD_SCORE),
                                                 // 90° 0.47 (past FAR: turned that far is another pose)
  const MAX_GESTURES = 12, MAX_SAMPLES = 120;

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const clamp01 = (v) => clamp(v, 0, 1);
  const fin = (v) => typeof v === 'number' && isFinite(v);
  const r3 = (v) => Math.round(v * 1000) / 1000;

  // MediaPipe's names (Open_Palm, Thumb_Up, ILoveYou, None) -> ours (open_palm, thumb_up, iloveyou, none)
  function gestureName(cat) {
    const n = String(cat || '').toLowerCase();
    return GESTURES.includes(n) ? n : 'none';
  }
  // which hand the label means, for the picture as the camera gives it
  function handOf(label) {
    const l = String(label || '').toLowerCase() === 'left';
    return (l !== LABEL_SWAPPED) ? 'left' : 'right';
  }

  // ---------------------------------------------------------------- features
  function toView(lms, aspect) {
    const a = fin(aspect) && aspect > 0 ? aspect : 4 / 3;
    return lms.map((p) => [(1 - p.x) * a, p.y, (fin(p.z) ? p.z : 0) * a]);
  }
  const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  const PALM = [0, 5, 9, 13, 17];
  const TIPS = [8, 12, 16, 20];
  function palmOf(P) {
    const c = [0, 0, 0];
    for (const i of PALM) { c[0] += P[i][0] / 5; c[1] += P[i][1] / 5; c[2] += P[i][2] / 5; }
    return { c, len: Math.max(1e-4, dist(P[0], P[9])) };
  }
  function valid(lms) {
    return Array.isArray(lms) && lms.length === 21 && lms.every((p) => p && fin(p.x) && fin(p.y));
  }
  // prevAngle: this hand's angle in the last frame. Past 90° the roll stays at -1 or 1 on the side the hand turned to,
  // so a hand that turns on through upside down doesn't jump from 1 to -1
  function features(lms, label, aspect, prevAngle) {
    if (!valid(lms)) return null;
    const a = fin(aspect) && aspect > 0 ? aspect : 4 / 3;
    const P = toView(lms, a);
    const { c, len } = palmOf(P);
    const pinchD = dist(P[4], P[8]) / len;
    // in a fist the thumb lies on the curled index finger, its tip close to the index tip: that isn't a pinch, so the
    // index finger must reach out from the palm for the closeness to count
    const reach = clamp01((dist(P[8], c) / len - INDEX_CURLED) / (INDEX_OUT - INDEX_CURLED));
    let open = 0;
    for (const t of TIPS) open += dist(P[t], c) / len / TIPS.length;
    // roll: the wrist -> middle finger direction against straight up; positive = tilted to the right (clockwise)
    const vx = P[9][0] - P[0][0], vy = P[9][1] - P[0][1];
    const roll = Math.atan2(vx, -vy);
    let angle = roll / (Math.PI / 2);
    if (Math.abs(angle) > 1) angle = fin(prevAngle) && prevAngle !== 0 ? Math.sign(prevAngle) : Math.sign(angle);
    return {
      hand: handOf(label),
      x: r3(clamp01(c[0] / a)), y: r3(clamp01(c[1])),
      size: r3(clamp01(len * SIZE_SCALE)),
      pinch: r3(clamp01((PINCH_FAR - pinchD) / (PINCH_FAR - PINCH_NEAR)) * reach),
      open: r3(clamp01((open - OPEN_FIST) / (OPEN_FLAT - OPEN_FIST))),
      angle: r3(clamp(angle, -1, 1)),
    };
  }
  // a trained gesture's sample: 21 points relative to the wrist, in palm lengths, as a right hand (left ones mirrored)
  function normalise(lms, label, aspect) {
    if (!valid(lms)) return null;
    const P = toView(lms, aspect);
    const len = palmOf(P).len;
    const flip = handOf(label) === 'left' ? -1 : 1;
    const out = new Array(63);
    for (let i = 0; i < 21; i++) {
      out[i * 3] = Math.round(flip * (P[i][0] - P[0][0]) / len * 1e4) / 1e4;
      out[i * 3 + 1] = Math.round((P[i][1] - P[0][1]) / len * 1e4) / 1e4;
      out[i * 3 + 2] = Math.round((P[i][2] - P[0][2]) / len * 1e4) / 1e4;
    }
    return out;
  }

  // ---------------------------------------------------------------- the classifier (k nearest neighbours)
  function sampleDist2(a, ai, b, bi) {               // mean square per point, z weighted down
    let s = 0;
    for (let j = 0; j < 63; j += 3) {
      const dx = a[ai + j] - b[bi + j], dy = a[ai + j + 1] - b[bi + j + 1], dz = (a[ai + j + 2] - b[bi + j + 2]) * Z_WEIGHT;
      s += dx * dx + dy * dy + dz * dz;
    }
    return s / 21;
  }
  const goodSample = (s) => (Array.isArray(s) || s instanceof Float32Array) && s.length === 63 && Array.prototype.every.call(s, fin);
  // a sample turned about the wrist so the wrist -> middle knuckle line points up, and the roll it was turned by
  // (radians, + = clockwise): the shape is compared upright and the roll separately, so a trained pose is recognised
  // tilted, while a pose turned upside down (thumb up, thumb down) stays another pose
  function upright(s) {
    const roll = Math.atan2(s[27], -s[28]);
    const c = Math.cos(roll), si = Math.sin(roll), out = new Float32Array(63);
    for (let j = 0; j < 63; j += 3) {
      const x = s[j], y = s[j + 1];
      out[j] = x * c + y * si; out[j + 1] = -x * si + y * c; out[j + 2] = s[j + 2];
    }
    return { shape: out, roll: fin(roll) ? roll : 0 };
  }
  function rollDiff(a, b) {
    let d = Math.abs(a - b) % (2 * Math.PI);
    if (d > Math.PI) d = 2 * Math.PI - d;
    return ROLL_Q * d * d;
  }
  // (the stored samples are turned upright once, when the Model is made; per frame only the live hand is)
  const poseDist = (A, B, bi, broll) => { const r = rollDiff(A.roll, broll); return Math.sqrt(sampleDist2(A.shape, 0, B, bi) + r * r); };
  class Model {
    constructor(gestures) {
      const list = (Array.isArray(gestures) ? gestures : []).filter((g) => g && typeof g.id === 'string' && Array.isArray(g.samples));
      let n = 0;
      for (const g of list) n += g.samples.filter(goodSample).length;
      this.data = new Float32Array(n * 63);
      this.owner = new Int32Array(n);
      this.roll = new Float32Array(n);
      this.ids = list.map((g) => g.id);
      let r = 0;
      list.forEach((g, gi) => {
        for (const s of g.samples) {
          if (!goodSample(s)) continue;
          const u = upright(s);
          this.data.set(u.shape, r * 63); this.roll[r] = u.roll; this.owner[r] = gi; r++;
        }
      });
      this.n = r;
    }
    // -> {id: 'g:<id>' | 'none', score, d}: the majority of the k nearest samples, scored by their votes and distance
    classify(sample) {
      if (!this.n || !goodSample(sample)) return { id: 'none', score: 0, d: Infinity };
      const k = Math.min(K, this.n), A = upright(sample);
      const bestD = new Array(k).fill(Infinity), bestG = new Array(k).fill(-1);
      for (let r = 0; r < this.n; r++) {
        const d = poseDist(A, this.data, r * 63, this.roll[r]);
        if (d >= bestD[k - 1]) continue;
        let i = k - 1;
        while (i > 0 && bestD[i - 1] > d) { bestD[i] = bestD[i - 1]; bestG[i] = bestG[i - 1]; i--; }
        bestD[i] = d; bestG[i] = this.owner[r];
      }
      const votes = {}, sum = {};
      for (let i = 0; i < k; i++) { if (bestG[i] < 0) continue; votes[bestG[i]] = (votes[bestG[i]] || 0) + 1; sum[bestG[i]] = (sum[bestG[i]] || 0) + bestD[i]; }
      let win = -1;
      for (const g of Object.keys(votes)) if (win < 0 || votes[g] > votes[win] || (votes[g] === votes[win] && sum[g] < sum[win])) win = +g;
      if (win < 0) return { id: 'none', score: 0, d: Infinity };
      const d = sum[win] / votes[win];
      const score = (votes[win] / k) * clamp01((FAR - d) / (FAR - NEAR));
      return { id: 'g:' + this.ids[win], score: r3(score), d };
    }
  }
  // samples of one gesture that are nearer to another gesture's samples than to the edge of the classifier's reach:
  // -> [{id, other, share}] for gestures where more than a fifth of the samples could be taken for the other one
  // analyser(): the same in steps of one gesture each (step() -> true once done, then .result), so a page can spread
  // the work (up to 12 × 120 samples against all the others) over idle moments
  function analyser(gestures) {
    const list = (Array.isArray(gestures) ? gestures : []).filter((g) => g && typeof g.id === 'string' && Array.isArray(g.samples));
    const out = [], up = new Map(list.map((g) => [g, g.samples.filter(goodSample).map(upright)]));
    let i = 0;
    return {
      result: out,
      step() {
        if (i >= list.length) return true;
        const g = list[i++], own = up.get(g);
        if (own.length) {
          const hits = {};
          for (const s of own) {
            let best = Infinity, who = null;
            for (const o of list) {
              if (o === g) continue;
              for (const t of up.get(o)) { const d = poseDist(s, t.shape, 0, t.roll); if (d < best) { best = d; who = o.id; } }
            }
            if (who && best < (NEAR + FAR) / 2) hits[who] = (hits[who] || 0) + 1;
          }
          for (const [other, n] of Object.entries(hits)) if (n / own.length > 0.2) out.push({ id: g.id, other, share: r3(n / own.length) });
        }
        return i >= list.length;
      },
    };
  }
  function analyse(gestures) {
    const a = analyser(gestures);
    while (!a.step()) { /* next gesture */ }
    return a.result;
  }

  // ---------------------------------------------------------------- a whole result -> the hands to send
  // res: MediaPipe's GestureRecognizerResult (or the fake's, shaped the same); model: a Model or null; prev: memo() of
  // the last frame's hands. A gesture counts from a score of 0.6 and, on a hand that already shows it, until below 0.45.
  function process(res, aspect, model, prev) {
    const out = [];
    if (!res || !Array.isArray(res.landmarks)) return out;
    const hd = res.handedness || res.handednesses || [];
    const pv = prev && typeof prev === 'object' ? prev : {};
    for (let i = 0; i < res.landmarks.length && out.length < 2; i++) {
      const lms = res.landmarks[i];
      const cat = Array.isArray(hd[i]) && hd[i][0] ? hd[i][0] : null;
      const was = pv[handOf(cat ? cat.categoryName : 'Right')] || {};
      const f = features(lms, cat ? cat.categoryName : 'Right', aspect, was.angle);
      if (!f) continue;
      const gc = Array.isArray(res.gestures) && Array.isArray(res.gestures[i]) && res.gestures[i][0] ? res.gestures[i][0] : null;
      let gesture = gc ? gestureName(gc.categoryName) : 'none';
      let score = gc && fin(gc.score) ? gc.score : 0;
      if (gesture === 'none' || score < (was.builtin === gesture ? HOLD_SCORE : MIN_SCORE)) { gesture = 'none'; score = 0; }
      const builtin = gesture;
      if (model && model.n) {                      // a trained gesture that matches well wins over the built-in one
        const t = model.classify(normalise(lms, cat ? cat.categoryName : 'Right', aspect));
        if (t.id !== 'none' && t.score >= (was.gesture === t.id ? HOLD_SCORE : MIN_SCORE)) { gesture = t.id; score = t.score; }
      }
      // (lms, label and aspect stay in this browser: the preview and the samples of a trained gesture use them)
      out.push(Object.assign(f, { gesture, score: r3(clamp01(score)), builtin, lms, label: cat ? cat.categoryName : 'Right', aspect }));
    }
    return out;
  }
  // what process() needs of this frame for the next one, per hand: the gestures shown and the angle
  const memo = (hands) => Object.fromEntries((hands || []).map((h) => [h.hand, { gesture: h.gesture, builtin: h.builtin, angle: h.angle }]));
  // the message for /ws/hands (the contract): numbers only, no landmarks. gesture: the trained gesture when one
  // matches, else the built-in one; builtin: the built-in recognizer's gesture either way
  function message(project, client, device, hands) {
    return {
      project, client, device,
      hands: hands.slice(0, 2).map((h) => ({ hand: h.hand, x: h.x, y: h.y, size: h.size, pinch: h.pinch, open: h.open, angle: h.angle,
        gesture: h.gesture, builtin: typeof h.builtin === 'string' ? h.builtin : 'none', score: h.score })),
    };
  }

  // ---------------------------------------------------------------- MediaPipe's usage reports, refused
  // vision_bundle.mjs posts usage statistics (task, OS, version, timings) to odml.pa.googleapis.com every 60 s while a
  // recognizer exists. Before the bundle is imported, fetch (and sendBeacon) to *.googleapis.com is answered here with
  // a 403 that never leaves the browser; the bundle's logger then stops its timer. Other requests pass unchanged.
  function telemetryUrl(u, base) {
    try { const h = new URL(String(u), base).hostname.toLowerCase(); return h === 'googleapis.com' || h.endsWith('.googleapis.com'); } catch (e) { return false; }
  }
  function blockTelemetry(g) {
    const G = g || (typeof globalThis !== 'undefined' ? globalThis : null);
    if (!G || G.__lightshadersNoTelemetry) return false;
    const base = G.location && G.location.href ? G.location.href : 'http://localhost/';
    if (typeof G.fetch === 'function') {
      const f = G.fetch;
      G.fetch = function (input, init) {
        const u = typeof input === 'string' ? input : input && typeof input.url === 'string' ? input.url : String(input);
        if (telemetryUrl(u, base)) return Promise.resolve(new G.Response(null, { status: 403, statusText: 'Refused by Lightshaders' }));
        return f.call(G, input, init);
      };
    }
    const nav = G.navigator;
    if (nav && typeof nav.sendBeacon === 'function') {
      const b = nav.sendBeacon;
      try { nav.sendBeacon = function (u, d) { return telemetryUrl(u, base) ? false : b.call(nav, u, d); }; } catch (e) { /* read-only: the bundle doesn't use it */ }
    }
    G.__lightshadersNoTelemetry = true;
    return true;
  }

  // ---------------------------------------------------------------- the fake hand: a parametric model
  // Hand space for a right hand with its palm to the camera, as the user sees it (mirrored): u to the right, v up,
  // w towards the camera; the wrist at 0 and the middle finger's base knuckle at (0, 1). Lengths in palm lengths.
  const FINGERS = [                    // base knuckle u, v; spread (degrees); bone lengths
    [-0.30, 0.95, -9, [0.45, 0.27, 0.22]],
    [0.00, 1.00, 0, [0.50, 0.30, 0.23]],
    [0.25, 0.93, 7, [0.46, 0.28, 0.22]],
    [0.46, 0.80, 15, [0.36, 0.21, 0.20]],
  ];
  const FLEX = [80, 100, 70];          // degrees per joint at full curl
  const THUMB_CMC = [-0.20, 0.22, 0.02];
  const THUMB = {                      // MCP, IP, tip
    out: [[-0.47, 0.45, 0.05], [-0.66, 0.62, 0.08], [-0.80, 0.78, 0.10]],
    across: [[-0.36, 0.42, 0.20], [-0.22, 0.60, 0.34], [-0.04, 0.68, 0.40]],
    up: [[-0.48, 0.36, 0.10], [-0.73, 0.42, 0.12], [-0.95, 0.47, 0.13]],
  };
  // poses: curl per finger (index, middle, ring, little), the thumb (a key above, or [key, key, t]), spread factor,
  // pinch (thumb tip to the index tip), roll offset (degrees, + = clockwise) and what MediaPipe would call it
  const POSES = {
    rest: { curl: [0.4, 0.45, 0.5, 0.55], thumb: ['out', 'across', 0.3], spread: 0.6, gesture: 'None' },
    open: { curl: [0, 0, 0, 0], thumb: 'out', spread: 1, gesture: 'Open_Palm' },
    fist: { curl: [1, 1, 1, 1], thumb: 'across', spread: 0.3, gesture: 'Closed_Fist' },
    pinch: { curl: [0.38, 0.15, 0.2, 0.25], thumb: 'out', spread: 0.7, pinch: 1, gesture: 'None' },
    open_palm: { curl: [0, 0, 0, 0], thumb: 'out', spread: 1, gesture: 'Open_Palm' },
    closed_fist: { curl: [1, 1, 1, 1], thumb: 'across', spread: 0.3, gesture: 'Closed_Fist' },
    pointing_up: { curl: [0, 1, 1, 1], thumb: 'across', spread: 0.5, gesture: 'Pointing_Up' },
    thumb_up: { curl: [1, 1, 1, 1], thumb: 'up', spread: 0.3, roll: 90, gesture: 'Thumb_Up' },
    thumb_down: { curl: [1, 1, 1, 1], thumb: 'up', spread: 0.3, roll: -90, gesture: 'Thumb_Down' },
    victory: { curl: [0, 0, 1, 1], thumb: 'across', spread: 1.8, gesture: 'Victory' },
    iloveyou: { curl: [0, 1, 1, 0], thumb: 'out', spread: 1.2, gesture: 'ILoveYou' },
  };
  const lerp = (a, b, t) => a + (b - a) * t;
  const lerp3 = (p, q, t) => [lerp(p[0], q[0], t), lerp(p[1], q[1], t), lerp(p[2], q[2], t)];
  function thumbOf(spec) {
    if (typeof spec === 'string') return THUMB[spec] || THUMB.out;
    const [a, b, t] = spec;
    return THUMB[a].map((p, i) => lerp3(p, THUMB[b][i], t));
  }
  // a pose blended from two (for transitions): numbers mix, the thumb mixes, the label is the nearer one's
  function blendPose(a, b, t) {
    const A = POSES[a] || POSES.rest, B = POSES[b] || POSES.rest;
    const ta = thumbOf(A.thumb), tb = thumbOf(B.thumb);
    return {
      curl: A.curl.map((c, i) => lerp(c, B.curl[i], t)),
      thumbPts: ta.map((p, i) => lerp3(p, tb[i], t)),
      spread: lerp(A.spread, B.spread, t), pinch: lerp(A.pinch || 0, B.pinch || 0, t), roll: lerp(A.roll || 0, B.roll || 0, t),
      gesture: t < 0.15 ? A.gesture : t > 0.85 ? B.gesture : 'None',
    };
  }
  // the 21 points in hand space for a pose (from POSES or blendPose), with pinch overriding the thumb
  function handPoints(pose, pinch) {
    const P = new Array(21);
    P[0] = [0, 0, 0];
    FINGERS.forEach(([u, v, sp, L], f) => {
      const s = sp * (pose.spread != null ? pose.spread : 1) * Math.PI / 180, c = clamp01(pose.curl[f]);
      let p = [u, v, 0], th = 0;
      P[5 + f * 4] = p;
      for (let j = 0; j < 3; j++) {
        th += c * FLEX[j] * Math.PI / 180;
        p = [p[0] + L[j] * Math.sin(s) * Math.cos(th), p[1] + L[j] * Math.cos(s) * Math.cos(th), p[2] + L[j] * Math.sin(th)];
        P[6 + f * 4 + j] = p;
      }
    });
    let T = pose.thumbPts || thumbOf(pose.thumb || 'out');
    const pn = clamp01(pinch != null ? pinch : pose.pinch || 0);
    if (pn > 0) {                      // the thumb reaches for the index tip
      const tip = P[8];
      const goal = [lerp3(T[0], [tip[0] - 0.12, tip[1] - 0.42, tip[2] * 0.5 + 0.1], pn), lerp3(T[1], [tip[0] - 0.1, tip[1] - 0.2, tip[2] * 0.8 + 0.06], pn), lerp3(T[2], [tip[0] - 0.04, tip[1] - 0.06, tip[2]], pn)];
      T = goal;
    }
    P[1] = THUMB_CMC; P[2] = T[0]; P[3] = T[1]; P[4] = T[2];
    return P;
  }
  // a fake hand in the picture: spec = {hand: 'left'|'right', x, y (0..1 in the mirrored view), size (palm length in
  // picture heights), roll (degrees, + = clockwise), pose (a POSES name or a blended pose), pinch, gesture, score}
  // -> {landmarks: [21 {x, y, z}] as the camera sees them, label, gesture category}
  function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
  function fakeLandmarks(spec, aspect, noise, rand) {
    const a = fin(aspect) && aspect > 0 ? aspect : 4 / 3;
    const pose = typeof spec.pose === 'string' ? Object.assign({ thumbPts: null }, POSES[spec.pose] || POSES.rest) : (spec.pose || POSES.rest);
    const P = handPoints(pose, spec.pinch);
    const left = spec.hand === 'left';
    // (a pose's own roll turns a left hand the other way: its thumb points up in thumb_up too)
    const roll = ((spec.roll || 0) + (pose.roll || 0) * (left ? -1 : 1)) * Math.PI / 180;
    const cr = Math.cos(-roll), sr = Math.sin(-roll);      // (counter-clockwise rotation by -roll in a y-up frame)
    const size = fin(spec.size) ? spec.size : 0.2;
    // place the palm centre (the mean of the wrist and the 4 base knuckles, as features() takes it) at x, y
    const cu = (0 - 0.30 + 0 + 0.25 + 0.46) / 5 * (left ? -1 : 1), cv = (0 + 0.95 + 1 + 0.93 + 0.80) / 5;
    const ccu = cu * cr - cv * sr, ccv = cu * sr + cv * cr;
    const X0 = spec.x * a - ccu * size, Y0 = spec.y + ccv * size;
    const n = noise == null ? 0.0015 : noise;
    return P.map(([u0, v, w]) => {
      const u = left ? -u0 : u0;
      const ru = u * cr - v * sr, rv = u * sr + v * cr;
      const X = X0 + ru * size, Y = Y0 - rv * size;
      const jx = rand ? (rand() - 0.5) * 2 * n : 0, jy = rand ? (rand() - 0.5) * 2 * n : 0;
      return { x: 1 - X / a + jx, y: Y + jy, z: -w * size / a, visibility: 0, presence: 0 };
    });
  }
  // a MediaPipe-shaped result from hand specs; the label is the one MediaPipe gives for an unmirrored picture
  function fakeResult(specs, aspect, rand) {
    const res = { landmarks: [], worldLandmarks: [], handedness: [], gestures: [] };
    specs.slice(0, 2).forEach((s, i) => {
      const lms = fakeLandmarks(s, aspect, s.noise, rand);
      const label = (s.hand === 'left') !== LABEL_SWAPPED ? 'Left' : 'Right';
      const pose = typeof s.pose === 'string' ? POSES[s.pose] || POSES.rest : s.pose || POSES.rest;
      const g = s.gesture || pose.gesture || 'None';
      res.landmarks.push(lms);
      res.worldLandmarks.push(lms.map((p) => ({ x: (p.x - 0.5) * 0.1, y: (p.y - 0.5) * 0.1, z: p.z * 0.1, visibility: 0 })));
      res.handedness.push([{ score: 0.97, index: label === 'Left' ? 0 : 1, categoryName: label, displayName: label }]);
      res.gestures.push([{ score: s.score != null ? s.score : (g === 'None' ? 0.7 : 0.86), index: -1, categoryName: g, displayName: '' }]);
    });
    return res;
  }
  // ?fakehands=<scenario>: hands over time t (seconds)
  const CYCLE = ['rest', 'open_palm', 'closed_fist', 'pointing_up', 'thumb_up', 'thumb_down', 'victory', 'iloveyou', 'pinch'];
  const SCENARIOS = ['figure8', 'cycle', 'two', 'passby', 'none', 'rest', 'open', 'fist', 'pinch'].concat(GESTURES.filter((g) => !['open', 'fist'].includes(g)));
  function scenario(name, t) {
    const sway = (k) => 0.015 * Math.sin(t * 1.3 + k);
    if (name === 'none') return [];
    if (name === 'figure8') {
      const w = Math.PI * 2 / 8;
      return [{ hand: 'right', pose: 'open', x: 0.5 + 0.28 * Math.sin(w * t), y: 0.5 + 0.17 * Math.sin(2 * w * t), size: 0.19 + 0.03 * Math.sin(w * t * 0.5), roll: 12 * Math.sin(w * t) }];
    }
    if (name === 'cycle') {
      const step = 2.5, i = Math.floor(t / step), f = t / step - i;
      const a = CYCLE[i % CYCLE.length], b = CYCLE[(i + 1) % CYCLE.length];
      const k = f < 0.85 ? 0 : (f - 0.85) / 0.15;              // hold, then a short change to the next pose
      return [{ hand: 'right', pose: blendPose(a, b, k), x: 0.6 + sway(0), y: 0.5 + sway(1), size: 0.21 }];
    }
    if (name === 'two') {
      return [{ hand: 'left', pose: 'fist', x: 0.28 + sway(2), y: 0.55 + sway(3), size: 0.18 },
        { hand: 'right', pose: 'open', x: 0.7 + 0.1 * Math.sin(t * 0.8), y: 0.45 + 0.1 * Math.cos(t * 0.8), size: 0.2 }];
    }
    if (name === 'passby') {                    // a hand crossing the picture in 0.6 s every 4 s (false triggers)
      const p = (t % 4) / 0.6;
      return p > 1 ? [] : [{ hand: 'right', pose: 'open', x: -0.1 + 1.2 * p, y: 0.45, size: 0.2, roll: 25 }];
    }
    const pose = POSES[name] ? name : 'open';
    return [{ hand: 'right', pose, x: 0.6 + sway(0), y: 0.5 + sway(1), size: 0.21 }];
  }

  // ---------------------------------------------------------------- drawing (the preview's skeleton)
  const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
    [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20]];
  // draws the hands on a canvas that shows the mirrored view (w x h device pixels)
  function drawHands(ctx, hands, w, h, opts) {
    const o = opts || {};
    const lw = Math.max(1.5, w / 320);
    hands.forEach((hd) => {
      const pts = hd.lms.map((p) => [(1 - p.x) * w, p.y * h]);
      ctx.lineWidth = lw * 1.6; ctx.lineCap = 'round';
      ctx.strokeStyle = o.bone || 'rgba(255,255,255,0.85)';   // colour-ok: the default skeleton (inputs.js passes the tokens)
      ctx.beginPath();
      for (const [a, b] of BONES) { ctx.moveTo(pts[a][0], pts[a][1]); ctx.lineTo(pts[b][0], pts[b][1]); }
      ctx.stroke();
      ctx.fillStyle = o.joint || '#ff4d57';   // colour-ok: the default skeleton
      for (const [x, y] of pts) { ctx.beginPath(); ctx.arc(x, y, lw * 1.7, 0, Math.PI * 2); ctx.fill(); }
      // the palm centre, where x and y are read
      ctx.strokeStyle = o.joint || '#ff4d57'; ctx.lineWidth = lw;   // colour-ok: the default skeleton
      ctx.beginPath(); ctx.arc(hd.x * w, hd.y * h, lw * 5, 0, Math.PI * 2); ctx.stroke();
    });
  }

  // ---------------------------------------------------------------- the tracker (browser only)
  // opts: { project() -> id, device, client, onHands(hands, stats), onStatus(status), base (URL of web/) }
  // status: {state: 'off'|'loading'|'on'|'error', source: 'camera'|'fake'|'sim', err, errName, delegate, active, takenBy,
  //   socket: 'open'|'closed'|'connecting', reason}
  function Tracker(opts) {
    const o = opts || {};
    const S = { state: 'off', source: null, err: null, delegate: null, active: null, takenBy: null, socket: 'closed', reason: null };
    const stats = { fps: 0, ms: 0, sent: 0, w: 0, h: 0 };
    let model = null, stream = null, video = null, recognizer = null, recognizing = null, raf = 0, vfc = 0, timer = 0, gen = 0;
    let sock = null, sockTimer = 0, sockTries = 0, lastSent = 0, sendTimer = 0, pending = null, sentEmpty = true;
    let frames = 0, sends = 0, rateAt = 0, startedAt = 0, scen = null, sim = null, rand = rng(7), lastHands = [], prev = {};
    const status = (patch) => { Object.assign(S, patch); if (o.onStatus) o.onStatus(Object.assign({}, S)); };
    const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

    // ---- the socket (opened while tracking runs; closed with it)
    function openSocket() {
      if (sock || S.state === 'off') return;
      const url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws/hands';
      let s;
      try { s = new WebSocket(url); } catch (e) { retrySocket(); return; }
      sock = s;
      status({ socket: 'connecting' });
      s.onopen = () => { if (sock !== s) return; sockTries = 0; status({ socket: 'open' }); sentEmpty = false; flush(true); };
      s.onmessage = (ev) => {
        if (sock !== s) return;
        let m = null;
        try { m = JSON.parse(ev.data); } catch (e) { return; }
        if (!m || typeof m !== 'object') return;
        if (m.type === 'hands') {
          const taken = m.active === false && m.taken_by != null;
          status({ active: m.active === true, takenBy: taken ? String(m.taken_by) : null });
          if (taken) stop('taken');                 // another client is this project's camera now
        } else if (m.type === 'error') status({ err: String(m.msg || ''), errName: 'server' });
      };
      s.onclose = () => { if (sock !== s) return; sock = null; status({ socket: 'closed', active: null }); retrySocket(); };
      s.onerror = () => { /* onclose follows */ };
    }
    function retrySocket() {
      clearTimeout(sockTimer);
      if (S.state === 'off') return;
      sockTries++;
      sockTimer = setTimeout(openSocket, Math.min(5000, 500 * sockTries));
    }
    function closeSocket(sayOff) {
      clearTimeout(sockTimer); clearTimeout(sendTimer); sendTimer = 0; pending = null;
      const s = sock;
      sock = null;
      if (s) {
        try { if (sayOff && s.readyState === 1) s.send(JSON.stringify({ off: true })); } catch (e) { /* closing anyway */ }
        try { s.close(); } catch (e) { /* closed */ }
      }
      status({ socket: 'closed', active: null });
    }
    // at most SEND_HZ a second, the latest values; no hands: one empty message, then nothing until a hand comes back.
    // While the socket still holds unsent data (a slow or stalled network) nothing more is sent: only the newest
    // message waits, so no backlog builds up that would arrive as a flood.
    function queue(hands) {
      if (!hands.length) { if (sentEmpty) return; }
      pending = hands;
      flush(false);
    }
    function flush(force) {
      if (!sock || sock.readyState !== 1) return;
      if (!pending && force) pending = lastHands;
      if (!pending) return;
      const wait = Math.max(1000 / SEND_HZ - (now() - lastSent), sock.bufferedAmount > 0 ? 1000 / SEND_HZ : 0);
      if (wait > 0) { if (!sendTimer) sendTimer = setTimeout(() => { sendTimer = 0; flush(false); }, wait + 1); return; }
      const hands = pending;
      pending = null;
      if (!hands.length && sentEmpty) return;
      try { sock.send(JSON.stringify(message(o.project(), o.client, o.device, hands))); } catch (e) { return; }
      lastSent = now(); sends++;
      sentEmpty = !hands.length;
    }

    // ---- results
    function take(res, aspect, ms) {
      const hands = process(res, aspect, model, prev);
      lastHands = hands;
      prev = memo(hands);
      frames++;
      const t = now();
      if (ms != null) stats.ms = stats.ms ? stats.ms * 0.9 + ms * 0.1 : ms;
      if (t - rateAt >= 1000) {
        const dt = (t - rateAt) / 1000;
        if (rateAt) { stats.fps = Math.round(frames / dt); stats.sent = Math.round(sends / dt); }
        frames = 0; sends = 0; rateAt = t;
      }
      queue(hands);
      if (o.onHands) o.onHands(hands, Object.assign({}, stats));
    }

    // ---- MediaPipe
    async function loadRecognizer() {
      if (recognizer) return recognizer;
      if (recognizing) return recognizing;
      recognizing = (async () => {
        const base = o.base || new URL('vendor/mediapipe/', document.baseURI).href;
        blockTelemetry();                          // (before the bundle runs: its usage reports are refused)
        const v = '?v=' + MEDIAPIPE;
        const vision = await import(base + 'vision_bundle.mjs' + v);
        // (the fileset FilesetResolver.forVisionTasks would give, with the version on each file)
        const files = { wasmLoaderPath: base + 'wasm/vision_wasm_internal.js' + v, wasmBinaryPath: base + 'wasm/vision_wasm_internal.wasm' + v };
        const make = (delegate) => vision.GestureRecognizer.createFromOptions(files, {
          baseOptions: { modelAssetPath: base + 'models/gesture_recognizer.task' + v, delegate },
          runningMode: 'VIDEO', numHands: 2,
          minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.6, minTrackingConfidence: 0.5,
        });
        // The wasm prints its start-up notes through console.error ("INFO: Created TensorFlow Lite XNNPACK delegate
        // for CPU."): while it starts, lines that begin with "INFO:" go to console.info instead
        const err = console.error;
        console.error = function (...a) { if (typeof a[0] === 'string' && /^INFO:/.test(a[0])) console.info(...a); else err.apply(console, a); };
        try {
          let r = null, delegate = 'GPU';
          try { r = await make('GPU'); } catch (e) { delegate = 'CPU'; r = await make('CPU'); }
          // the first frame compiles the GPU programs (seconds): done here, so the camera starts smoothly
          const c = document.createElement('canvas'); c.width = 320; c.height = 240;
          c.getContext('2d').fillRect(0, 0, 320, 240);
          try { r.recognizeForVideo(c, 1); } catch (e) { /* a later frame tries again */ }
          recognizer = r;
          S.delegate = delegate;
          return r;
        } finally { console.error = err; }
      })();
      try { return await recognizing; } finally { recognizing = null; }
    }
    // the recognizer is closed whenever tracking stops (its wasm, GPU memory and timers go with it) and made again on start
    function closeRecognizer() {
      const r = recognizer;
      recognizer = null;
      if (r) { try { r.close(); } catch (e) { /* closed */ } }
    }

    // ---- sources
    async function startCamera(deviceId, res) {
      stop(null, true, true);                       // (a restart with another camera or size keeps the recognizer)
      const my = ++gen;
      status({ state: 'loading', source: 'camera', err: null, errName: null, takenBy: null, reason: null });
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { status({ state: 'error', errName: 'insecure' }); return; }
      const [w, h] = res || [640, 480];
      try {
        const v = { width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30 } };
        if (deviceId) v.deviceId = { exact: deviceId };
        const st = await navigator.mediaDevices.getUserMedia({ video: v, audio: false });
        if (my !== gen) { st.getTracks().forEach((tr) => tr.stop()); return; }
        stream = st;
        st.getVideoTracks().forEach((tr) => tr.addEventListener('ended', () => { if (stream === st) stop('lost'); }));
        await loadRecognizer();
        if (my !== gen) { if (!(S.state === 'loading' && S.source === 'camera')) closeRecognizer(); return; }
        video = o.video || document.createElement('video');
        video.muted = true; video.playsInline = true; video.setAttribute('playsinline', '');
        video.srcObject = st;
        await video.play();
        if (my !== gen) return;
        stats.w = video.videoWidth; stats.h = video.videoHeight;
        startedAt = now(); rateAt = 0; frames = 0; sends = 0; stats.ms = 0;
        status({ state: 'on', delegate: S.delegate });
        openSocket();
        loopVideo(my);
      } catch (e) {
        if (my !== gen) return;
        const name = e && e.name ? e.name : 'Error';
        stop(null, true);
        status({ state: 'error', errName: name, err: e && e.message ? String(e.message) : String(e) });
      }
    }
    function loopVideo(my) {
      let lastT = -1;
      const step = () => {
        if (my !== gen || !video) return;
        if (video.readyState >= 2 && video.currentTime !== lastT) {
          lastT = video.currentTime;
          const t0 = now();
          let r = null;
          try { r = recognizer.recognizeForVideo(video, t0); } catch (e) { r = null; }
          const ms = now() - t0;
          stats.w = video.videoWidth; stats.h = video.videoHeight;
          take(r, video.videoWidth / Math.max(1, video.videoHeight), ms);
        }
        if (video.requestVideoFrameCallback) vfc = video.requestVideoFrameCallback(step);
        else raf = requestAnimationFrame(step);
      };
      if (video.requestVideoFrameCallback) vfc = video.requestVideoFrameCallback(step);
      else raf = requestAnimationFrame(step);
    }
    // the fake camera and the simulated hand: 30 frames a second through the same process()
    function startSynthetic(source, fn) {
      stop(null, true);
      const my = ++gen;
      stats.w = 640; stats.h = 480;
      startedAt = now(); rateAt = 0; frames = 0; sends = 0; stats.ms = 0;
      status({ state: 'on', source, err: null, errName: null, takenBy: null, reason: null, delegate: null });
      openSocket();
      const tick = () => {
        if (my !== gen) return;
        const t0 = now();
        const res = fakeResult(fn((t0 - startedAt) / 1000), 4 / 3, rand);
        take(res, 4 / 3, now() - t0);
        timer = setTimeout(tick, 1000 / 30);
      };
      tick();
    }
    function startFake(name) { scen = SCENARIOS.includes(name) ? name : 'figure8'; startSynthetic('fake', (t) => scenario(scen, t)); }
    function startSim(getSpec) { sim = getSpec; startSynthetic('sim', () => { const s = sim && sim(); return s ? [s] : []; }); }

    function stop(reason, quiet, keepModel) {
      gen++;
      if (!keepModel) closeRecognizer();
      clearTimeout(timer); timer = 0;
      if (raf) cancelAnimationFrame(raf); raf = 0;
      if (vfc && video && video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(vfc); vfc = 0;
      if (stream) { stream.getTracks().forEach((tr) => tr.stop()); stream = null; }
      if (video) { try { video.pause(); } catch (e) { /* gone */ } video.srcObject = null; }
      const was = S.state !== 'off';
      closeSocket(was);
      lastHands = []; prev = {}; sentEmpty = true; stats.fps = 0; stats.sent = 0;
      if (o.onHands && was) o.onHands([], Object.assign({}, stats));
      if (!quiet || was) status({ state: 'off', reason: reason || null, active: null });
    }

    return {
      startCamera, startFake, startSim, stop,
      setGestures(list) { model = new Model(list); },
      status: () => Object.assign({}, S),
      stats: () => Object.assign({}, stats),
      hands: () => lastHands,
      on: () => S.state === 'on' || S.state === 'loading',
      loadRecognizer,
      recognizer: () => recognizer,
    };
  }

  // "Edge on Windows": a short label for the device that is the camera
  function deviceLabel(ua) {
    const u = String(ua || (typeof navigator !== 'undefined' ? navigator.userAgent : ''));
    const b = /Edg\//.test(u) ? 'Edge' : /OPR\//.test(u) ? 'Opera' : /Firefox\//.test(u) ? 'Firefox' : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : 'Browser';
    const s = /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android' : /Windows/.test(u) ? 'Windows'
      : /Mac OS X|Macintosh/.test(u) ? 'macOS' : /CrOS/.test(u) ? 'ChromeOS' : /Linux/.test(u) ? 'Linux' : '';
    return s ? b + ' on ' + s : b;
  }

  return {
    MEDIAPIPE, GESTURES, MIN_SCORE, HOLD_SCORE, SEND_HZ, MAX_GESTURES, MAX_SAMPLES, SCENARIOS, POSES: Object.keys(POSES), CYCLE,
    gestureName, handOf, features, normalise, upright, Model, analyse, analyser, process, memo, message, blockTelemetry, telemetryUrl,
    fake: { result: fakeResult, landmarks: fakeLandmarks, scenario, blendPose, rng },
    drawHands, Tracker, deviceLabel,
  };
}));
