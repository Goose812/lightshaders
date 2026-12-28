// How big the Editor's 3D preview may be (ViewSize in web/node-studio.js).   node tests/studio_view.js   (tests/test_studio_view.py runs it)
'use strict';
const path = require('path'), assert = require('assert');
const V = require(path.join(__dirname, '..', 'web', 'node-studio.js'));

let failed = 0;
const test = (name, f) => { try { f(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + String(e.stack).slice(0, 900)); } };
const none = { w: null, h: null }, BIG = { w: 9000, h: 9000 };
const docked = (want, w, h, vw) => V.fit(want, false, { w, h }, vw || 1440), stacked = (want, w, h) => V.fit(want, true, { w, h }, w);
const size = (f) => [f.w, f.h];

test('nothing chosen: the usual size, a third of the window and 16 to 10', () => {
  assert.deepStrictEqual(size(docked(none, 870, 760)), [490, 306]);
  assert.deepStrictEqual(size(docked(none, 1900, 1300, 2560)), [600, 375]);
  assert.deepStrictEqual(size(stacked(none, 375, 600)), [375, 204]);
});
test('whatever was chosen, it stays inside the canvas and leaves some of it', () => {
  for (const want of [none, BIG, { w: 1, h: 1 }, { w: 9000, h: null }]) for (let w = 0; w <= 2600; w += 37) for (let h = 0; h <= 1500; h += 41) {
    const d = docked(want, w, h), s = stacked(want, w, h);
    assert(d.w >= 0 && d.w + 24 <= Math.max(24, w) && d.h >= 0 && d.h + 52 <= Math.max(52, h), `docked ${w} x ${h}: ${size(d)}`);
    assert(s.w === w && s.h >= 0 && s.h + 80 <= Math.max(80, h), `stacked ${w} x ${h}: ${size(s)}`);
    if (w >= 444 && h >= 260) assert(w - d.w >= 160 && h - d.h >= 100, `no canvas left: ${w} x ${h}: ${size(d)}`);
    if (h >= 340) assert(h - s.h >= 180, `no canvas left: ${h}: ${s.h}`);
  }
});
test('it never gets smaller than its buttons need where there is room for them', () => {
  assert.deepStrictEqual(size(docked({ w: 1, h: 1 }, 870, 760)), [V.MIN_W, V.MIN_H]);
  assert.strictEqual(stacked({ w: null, h: 1 }, 375, 600).h, V.MIN_H);
  assert.deepStrictEqual(size(docked(none, 310, 240)), [280, 160]);        // (room before a piece of the canvas)
});
test('a smaller window makes it smaller, and a larger one gives the chosen size back', () => {
  const want = { w: 900, h: 600 };
  assert.deepStrictEqual(size(docked(want, 1400, 1000)), [900, 600]);
  assert.deepStrictEqual(size(docked(want, 700, 500)), [536, 400]);
  assert.deepStrictEqual(size(docked(want, 1400, 1000)), [900, 600]);
});
test('dragging: each edge changes its own side, the corner both, and the pointer can go too far and come back', () => {
  const f = docked(none, 870, 760), d = (e, x, y) => V.drag(none, f, e, x, y, f.lim);
  assert.deepStrictEqual(d('n', 50, -40), { w: null, h: 346 });
  assert.deepStrictEqual(d('e', 50, -40), { w: 540, h: null });
  assert.deepStrictEqual(d('ne', 50, -40), { w: 540, h: 346 });
  assert.deepStrictEqual(d('ne', 5000, -5000), { w: f.lim.w.max, h: f.lim.h.max });
  assert.deepStrictEqual(d('ne', -5000, 5000), { w: V.MIN_W, h: V.MIN_H });
  assert.deepStrictEqual(size(docked(d('e', 50, 0), 870, 760)), [540, 306]);   // (the height stays as it was)
  const s = stacked(none, 375, 600);
  assert.deepStrictEqual(V.drag(none, s, 's', 30, 60, s.lim), { w: null, h: 264 });      // (down is larger there)
});
test('dragging one edge keeps what was chosen for the other, though it does not fit now', () => {
  const want = { w: 900, h: 300 }, f = docked(want, 700, 700);
  assert.deepStrictEqual(V.drag(want, f, 'n', 0, -20, f.lim), { w: 900, h: 320 });
});
test('the arrow keys, Home and End', () => {
  const f = docked(none, 870, 760), k = (e, n) => V.key(none, f, e, n, f.lim);
  assert.deepStrictEqual(k('n', 'ArrowUp'), { w: null, h: 326 });
  assert.deepStrictEqual(k('n', 'ArrowDown'), { w: null, h: 286 });
  assert.deepStrictEqual(k('e', 'ArrowRight'), { w: 510, h: null });
  assert.deepStrictEqual(k('ne', 'ArrowLeft'), { w: 470, h: 306 });
  assert.deepStrictEqual(k('ne', 'End'), { w: f.lim.w.max, h: f.lim.h.max });
  assert.deepStrictEqual(k('ne', 'Home'), { w: V.MIN_W, h: V.MIN_H });
  for (const [e, n] of [['n', 'ArrowLeft'], ['e', 'ArrowUp'], ['s', 'ArrowRight'], ['ne', 'Tab'], ['ne', 'Escape'], ['e', 'a']]) assert.strictEqual(k(e, n), null, e + ' ' + n);
  const s = stacked(none, 375, 600), ks = (n) => V.key(none, s, 's', n, s.lim).h;
  assert.deepStrictEqual([ks('ArrowDown'), ks('ArrowUp'), ks('End'), ks('Home')], [224, 184, s.lim.h.max, V.MIN_H]);
});
test('what the browser kept is read again; anything odd in there is left out', () => {
  const kept = { docked: { w: 640, h: 400, min: true }, stacked: { w: null, h: 300, min: false } };
  assert.deepStrictEqual(V.read(JSON.stringify(kept)), kept);
  const fresh = { docked: { w: null, h: null, min: false }, stacked: { w: null, h: null, min: false } };
  for (const x of [null, '', 'x', '[]', '7', 'null', '{"docked":7,"stacked":[1]}', '{"docked":{"w":"640","h":-4,"min":"yes"},"stacked":{"h":null}}', '{"docked":{"w":1e999}}']) assert.deepStrictEqual(V.read(x), fresh, String(x));
  assert.strictEqual(V.read('{"docked":{"w":1e300}}').docked.w, 10000);
});
console.log(failed ? failed + ' failed' : 'all passed');
process.exit(failed ? 1 : 0);
