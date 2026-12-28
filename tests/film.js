// The MP4 that web/film.js writes (its Logic): read back box by box.   node tests/film.js
'use strict';
const path = require('path'), assert = require('assert');
const L = require(path.join(__dirname, '..', 'web', 'film.js'));

const HOLDS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'dinf']);
function read(b, from = 0, to = b.length, at = '') {        // -> {path: [bytes of the box's body, ...]}, and where each begins
  const out = {}, d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  while (from < to) {
    let size = d.getUint32(from), head = 8;
    const type = String.fromCharCode(...b.subarray(from + 4, from + 8));
    if (size === 1) { size = d.getUint32(from + 8) * 4294967296 + d.getUint32(from + 12); head = 16; }
    assert(size >= head, `${at}/${type}: ${size}`);
    if (type === 'mdat') { (out.mdat = out.mdat || []).push({ from: from + head, size: size - head }); break; }
    assert(from + size <= to, `${at}/${type} is longer than what holds it`);
    const k = at + '/' + type;
    (out[k] = out[k] || []).push(b.subarray(from + head, from + size));
    if (HOLDS.has(type)) for (const [p, v] of Object.entries(read(b, from + head, from + size, k))) out[p] = (out[p] || []).concat(v);
    from += size;
  }
  return out;
}
const words = (b) => { const d = new DataView(b.buffer, b.byteOffset, b.byteLength); return Array.from({ length: b.length >> 2 }, (_, i) => d.getUint32(i * 4)); };
const S = '/moov/trak/mdia/minf/stbl/';
// where every sample of a track lies in the file, from stsc, stsz and stco or co64
function places(f, i) {
  const [, , nc, ...sc] = [0, ...words(f[S + 'stsc'][i])], sizes = words(f[S + 'stsz'][i]).slice(3), wide = f[S + 'co64'];
  const at = wide ? (() => { const w = words(wide[i]).slice(2), o = []; for (let k = 0; k < w.length; k += 2) o.push(w[k] * 4294967296 + w[k + 1]); return o; })() : words(f[S + 'stco'][i]).slice(2);
  const out = [];
  let n = 0;
  for (let c = 1; c <= at.length; c++) {
    let per = 0;
    for (let k = 0; k < nc; k++) if (sc[k * 3] <= c) per = sc[k * 3 + 1];
    let p = at[c - 1];
    for (let k = 0; k < per; k++) { out.push([p, sizes[n]]); p += sizes[n++]; }
  }
  assert.strictEqual(n, sizes.length);
  return out;
}
const avcC = Uint8Array.from([1, 0x64, 0, 0x28, 0xff, 0xe1, 0, 0]);
const frames = (n, size = (i) => 100 + i) => Array.from({ length: n }, (_, i) => ({ size: size(i), key: i % 60 === 0, n: i }));
const aac = (n) => ({ codec: 'aac', rate: 48000, channels: 2, config: Uint8Array.from([0x11, 0x90]), per: 1024, skip: 1024, bitrate: 192000, samples: Array.from({ length: n }, (_, i) => ({ size: 300 + i % 7 })) });

const tests = {
  'every picture and every piece of sound is where the file says'() {
    const video = frames(95), audio = aac(150);
    const { head, plan } = L.mp4({ width: 1920, height: 1080, fps: 30, avcC, samples: video, audio });
    const f = read(head), sum = (a) => a.reduce((s, x) => s + x.size, 0);
    assert.strictEqual(f.mdat[0].from, head.length); assert.strictEqual(f.mdat[0].size, sum(video) + sum(audio.samples));
    let at = head.length;
    const real = { video: [], audio: [] };
    for (const c of plan) for (let i = c.from; i < c.to; i++) { const s = (c.track === 'video' ? video : audio.samples)[i].size; real[c.track].push([at, s]); at += s; }
    assert.deepStrictEqual(places(f, 0), real.video); assert.deepStrictEqual(places(f, 1), real.audio);
    assert.deepStrictEqual(words(f[S + 'stss'][0]).slice(1), [2, 1, 61]);
  },
  'the length is the frames times the time of one'() {
    for (const fps of [24, 25, 30, 50, 60]) {
      const f = read(L.mp4({ width: 1280, height: 720, fps, avcC, samples: frames(20 * fps) }).head);
      assert.deepStrictEqual(words(f['/moov/mvhd'][0]).slice(3, 5), [1000, 20000]);
      assert.deepStrictEqual(words(f['/moov/trak/mdia/mdhd'][0]).slice(3, 5), [fps * L.TICKS, 20 * fps * L.TICKS]);
      assert.deepStrictEqual(words(f[S + 'stts'][0]), [0, 1, 20 * fps, L.TICKS]);
      assert(!f[S + 'ctts'] && f['/moov/trak'].length === 1);
    }
  },
  'the sound begins with the picture: the encoder’s own start is cut'() {
    const f = read(L.mp4({ width: 1280, height: 720, fps: 30, avcC, samples: frames(60), audio: aac(95) }).head);
    const [v, a] = f['/moov/trak/edts/elst'].map(words);
    assert.deepStrictEqual(v, [0, 1, 2000, 0, 0x10000]); assert.deepStrictEqual(a, [0, 1, 2000, 1024, 0x10000]);
  },
  'pictures that were encoded out of order are shown in order'() {
    const s = [0, 3, 1, 2, 6, 4, 5].map((n, i) => ({ size: 10, key: !i, n })), f = read(L.mp4({ width: 64, height: 64, fps: 30, avcC, samples: s }).head);
    const w = words(f[S + 'ctts'][0]), cts = [];
    for (let k = 2; k < w.length; k += 2) for (let i = 0; i < w[k]; i++) cts.push(w[k + 1] | 0);
    const lead = words(f['/moov/trak/edts/elst'][0])[3];
    assert.deepStrictEqual(cts.map((c, i) => (i * L.TICKS + c - lead) / L.TICKS), s.map((x) => x.n)); assert(cts.every((c) => c >= 0));
  },
  'a film over 4 GB'() {
    const video = frames(300, () => 2e7), { head, plan } = L.mp4({ width: 1920, height: 1080, fps: 30, avcC, samples: video }), f = read(head);
    assert.strictEqual(f.mdat[0].size, 6e9); assert.strictEqual(f.mdat[0].from, head.length);
    const p = places(f, 0);
    assert.deepStrictEqual([p[0][0], p[299][0]], [head.length, head.length + 299 * 2e7]); assert(plan.length === 10);
  },
  'what each encoder says about itself'() {
    const e = L.esds(Uint8Array.from([0x11, 0x90]), 192000);
    assert.strictEqual(String.fromCharCode(...e.subarray(4, 8)), 'esds'); assert(Buffer.from(e).includes(Buffer.from([5, 0x80, 0x80, 0x80, 2, 0x11, 0x90])));
    const head = Uint8Array.from([...'OpusHead'].map((c) => c.charCodeAt(0)).concat([1, 2, 0x38, 1, 0x80, 0xbb, 0, 0, 0, 0, 0])), d = L.dops(head);
    assert.deepStrictEqual([...d.subarray(8)], [0, 2, 1, 0x38, 0, 0, 0xbb, 0x80, 0, 0, 0]);
    assert.deepStrictEqual([...L.colr({ primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false }).subarray(8)], [110, 99, 108, 120, 0, 1, 0, 1, 0, 1, 0]);
  },
  'the time that is left, and how it is written'() {
    assert.strictEqual(L.left(2, 100, 5000), null); assert.strictEqual(L.left(50, 100, 5000), 5);
    assert.deepStrictEqual([0, 59.6, 61, 1200].map(L.mmss), ['0:00', '1:00', '1:01', '20:00']);
    assert.deepStrictEqual([3, 1030, 2100, 700, -9, -200, 1e6].map(L.lead), [0, 1024, 2112, 700, 0, 0, 8192]);
    assert(L.bitrate(1920, 1080, 60) < 2.2e7 && L.bitrate(1920, 1080, 30) > 1e7 && L.bitrate(1920, 1080, 60) * 1200 / 8 < 4e9);
  },
};
let bad = 0;
for (const [name, fn] of Object.entries(tests)) { try { fn(); console.log('ok    ' + name); } catch (e) { bad++; console.log('FAIL  ' + name + '\n' + e.stack); } }
console.log(`\n${Object.keys(tests).length - bad}/${Object.keys(tests).length} passed`);
process.exit(bad ? 1 : 0);
