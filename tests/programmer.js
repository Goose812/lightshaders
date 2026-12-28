// The Programmer page (web/programmer.js) without a page: picking, values laid over the server's, sending. node tests/programmer.js
const path = require('path');
const P = require(path.join(__dirname, '..', 'web', 'programmer.js'));
let bad = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log((ok ? 'ok    ' : 'FAIL  ') + name + (ok ? '' : ': ' + JSON.stringify(got) + ' instead of ' + JSON.stringify(want))); if (!ok) bad++; };

// a room: two strips on one controller, three moving heads, a par
const line = (x, n) => { const o = []; for (let i = 0; i < n; i++) o.push(x + i * 0.1, 1, 0); return o; };
const tube = (mac, output, x, n, o) => Object.assign({ name: 'N' + mac, mac, output, n, mapped: true, xyz: line(x, n) }, o);
const head = (mac, x) => tube(mac, 1, x, 1, { fx: { pan: 0, tilt: 0, beam: 15, light: true } });
const layout = { room: { size: [8, 6], height: 3 }, tubes: [tube('s', 1, 0, 100), tube('s', 2, 0, 20), head('a', 2), head('b', 4), head('c', 6), tube('p', 1, 7, 1, { fx: { light: true } })] };
const wheel = [{ from: 0, to: 7, kind: 'slot', name: 'Open' }, { from: 8, to: 15, kind: 'slot', name: 'Star' }, { from: 16, to: 127, kind: 'strobe', name: 'Shake' }, { from: 128, to: 255, kind: 'rotate', name: 'Turn' }];
const patch = {
  fixtures: [{ mac: 'a', profile: 'spot', profile_name: 'Spot', values: {} }, { mac: 'b', profile: 'spot', profile_name: 'Spot', values: { gobo: 9 } }, { mac: 'c', profile: 'wash', profile_name: 'Wash', values: {} }, { mac: 'p', profile: 'par', profile_name: 'Par', values: {} }],
  builtin: [{ id: 'spot', channels: [] }, { id: 'wash', channels: [], physical: { pan: [-180, 180], tilt: [-90, 90] } }, { id: 'par', channels: [] }], custom: [],
  attrs: {
    spot: [{ attr: 'gobo', name: 'Gobo', fine: false, home: 0, max: 255, held: true, ranges: wheel }, { attr: 'tilt', name: 'Tilt', fine: true, home: 32768, max: 65535, held: true, ranges: [] }, { attr: 'pan', name: 'Pan', fine: true, home: 32768, max: 65535, held: true, ranges: [] }, { attr: 'dimmer', name: 'Dimmer', max: 255, home: 0, held: false, ranges: [] }],
    wash: [{ attr: 'pan', name: 'Pan', fine: true, home: 32768, max: 65535, held: true, ranges: [] }, { attr: 'tilt', name: 'Tilt', fine: true, home: 32768, max: 65535, held: true, ranges: [] }],
    par: [{ attr: 'dimmer', name: 'Dimmer', max: 255, home: 0, held: false, ranges: [] }],
  },
};
const L = P.lights(layout, patch), attrs = P.attrsOf(patch), by = new Map(L.map((l) => [l.mac, l])), W = (i) => P.whole(L[i]);
const keys = (sel) => sel.map(P.keyOf).join(' ');

// ---------------------------------------------------------------- picking
{
  eq('the lights: strips and fixtures', L.map((l) => [l.kind, l.many, l.pts.length]), [['strip', true, 48], ['strip', true, 20], ['f:spot', false, 1], ['f:spot', false, 1], ['f:wash', false, 1], ['f:par', false, 1]]);
  eq('a click takes one, and only that', keys(P.pick([W(0), W(1)], [L[2]], false)), 'a|1');
  eq('beside every light: none', P.pick([W(0)], [], false), []);
  eq('with Shift: one more, and the same one out again', [keys(P.pick([W(2)], [L[3]], true)), keys(P.pick([W(2), W(3)], [L[3]], true))], ['a|1 b|1', 'a|1']);
  eq('a lasso with Shift only adds', keys(P.pick([W(2)], [L[2]], true, true)), 'a|1');
  const g = { members: [{ mac: 's', output: 1, from: 10, to: 20 }, { mac: 's', output: 2, from: 0, to: 20 }, { mac: 'a', output: 1 }, { mac: 'gone', output: 1 }] };
  eq('a group: parts of strips, whole ones by their name, what is gone left out', keys(P.ofGroup(g, L)), 's|1|10|20 s|2 a|1');
  eq('a whole strip takes the place of its part', keys(P.join(P.ofGroup(g, L), [W(0)])), 's|2 a|1 s|1');
  eq('a click with Shift on a strip whose part is picked takes the part out', keys(P.pick(P.ofGroup(g, L), [L[0]], true)), 's|2 a|1');
  eq('the same kind', [keys(P.sameKind([W(2)], L)), keys(P.sameKind([W(1), W(5)], L))], ['a|1 b|1', 's|1 s|2 p|1']);
  const all = L.map(P.whole), one = P.everyOther(null, all, L), two = P.everyOther(one.base, one.sel, L), three = P.everyOther(two.base, two.sel, L);
  eq('every other, then the others, then back', [keys(one.sel), keys(two.sel), keys(three.sel)], ['s|1 a|1 c|1', 's|2 b|1 p|1', 's|1 a|1 c|1']);
  eq('every other of nothing picked: of all', keys(P.everyOther(null, [], L).sel), 's|1 a|1 c|1');
  eq('another selection since starts over', keys(P.everyOther(one.base, [W(3), W(4)], L).sel), 'b|1');
  eq('every other of one stays', keys(P.everyOther([W(2)], [W(2)], L).sel), 'a|1');
  eq('within 1 m of a place on the floor', keys(P.near(L, [6.5, 1], 1)), 's|1 c|1 p|1');
  eq('within nothing near', P.near(L, [2, 5], 1), []);
  eq('a lasso: whatever has a part inside', P.lasso(L, [[1.7, 0], [2.3, 0], [2.3, 2], [1.7, 2]]).map((l) => l.i), [0, 1, 2]);
  eq('two points are no lasso', P.lasso(L, [[0, 0], [9, 9]]), []);
  eq('after the room changed', keys(P.still([{ mac: 's', output: 1, from: 90, to: 120 }, { mac: 's', output: 1, from: 0, to: 9 }, { mac: 'gone', output: 1 }, W(2)], L)), 's|1|0|9 a|1');
}

// ---------------------------------------------------------------- values over the server's
{
  const it = { mac: 'a', output: 1, level: 0.5, color: '#ff0000', values: { gobo: 9, pan: 1, tilt: 2 }, use: { color: 'pc', beam: 'pb', position: 'pp' } };
  eq('a colour by hand lets go of its palette', P.change(it, { color: '#00ff00' }).use, { beam: 'pb', position: 'pp' });
  eq('a colour with its palette', P.change(it, { color: '#00ff00', use: { color: 'x' } }).use, { beam: 'pb', position: 'pp', color: 'x' });
  eq('an aim takes pan and tilt away', [P.change(it, { aim: [1, 2, 3] }).values, P.change(it, { aim: [1, 2, 3] }).use], [{ gobo: 9 }, { color: 'pc', beam: 'pb' }]);
  eq('pan by hand takes the aim away', P.change({ mac: 'a', output: 1, aim: [1, 2, 3], flip: true }, { values: { pan: 5 } }), { mac: 'a', output: 1, values: { pan: 5 } });
  eq('flip only with an aim', [P.change({ mac: 'a', output: 1, aim: [1, 2, 3] }, { flip: true }).flip, 'flip' in P.change({ mac: 'a', output: 1 }, { flip: true })], [true, false]);
  eq('letting go of the last value leaves nothing', P.apply([{ mac: 'a', output: 1, level: 1 }], [P.add(new Map(), [{ mac: 'a', output: 1, level: null }])]), []);
  eq('what was changed last lies on top', P.apply([{ mac: 'a', output: 1, level: 1 }, { mac: 's', output: 1, level: 1 }], [P.add(new Map(), [{ mac: 'a', output: 1, level: 0.5 }])]).map((x) => x.mac), ['s', 'a']);
  // two patches in one are as good as both after another
  const steps = [{ level: 0.2 }, { color: '#0000ff' }, { color: '#00ff00', use: { color: 'x' } }, { values: { gobo: 1 } }, { values: { pan: 7, tilt: 8 } }, { values: { pan: null } }, { aim: [1, 1, 1] }, { aim: null }, { flip: true }, { level: null, color: null },
    { values: { gobo: 3 }, use: { beam: 'y' } }, { aim: [2, 2, 2], use: { position: 'z' } }];
  let same = 0, n = 0;
  const flat = (o) => JSON.stringify(Object.keys(o).sort().map((k) => [k, P.isObj(o[k]) ? Object.keys(o[k]).sort().map((q) => [q, o[k][q]]) : o[k]]));
  for (const a of steps) for (const b of steps) for (const start of [it, { mac: 'a', output: 1 }, { mac: 'a', output: 1, aim: [5, 5, 5], flip: true }]) {
    const m = P.add(P.add(new Map(), [Object.assign({ mac: 'a', output: 1 }, a)]), [Object.assign({ mac: 'a', output: 1 }, b)]);
    if ('flip' in a && !start.aim && b.aim) continue;          // (the page only flips heads that aim)
    n++; if (flat(P.change(P.change(start, a), b)) === flat(P.change(start, m.get('a|1')))) same++; else console.log('      ', JSON.stringify([start, a, b]));
  }
  eq('two changes sent as one', same, n);
  const pals = new Map([['pc', { id: 'pc', kind: 'color', color: '#123456' }], ['pp', { id: 'pp', kind: 'position', aim: [1, 1, 3] }], ['pb', { id: 'pb', kind: 'beam', profiles: { spot: { gobo: 130 } } }]]);
  const r = P.resolve(it, pals, (m) => by.get(m).profile);
  eq('a palette gives its values of now', [r.color, r.aim, r.values], ['#123456', [1, 1, 3], { gobo: 130 }]);
  eq('a palette that is gone leaves the values', P.resolve(it, new Map(), () => 'spot').color, '#ff0000');
}

// ---------------------------------------------------------------- mixed, own, let go
{
  const s = (items, sel, k) => { const x = P.summary(items, sel, k || 'level'); return [x.state, x.value, x.own]; };
  const items = [{ mac: 's', output: 1, level: 0.5 }, { mac: 'a', output: 1, level: 0.5 }, { mac: 'b', output: 1, level: 0.2, color: '#ffffff' }, { mac: 's', output: 2, from: 0, to: 5, level: 0.5 }];
  eq('the same, mixed, none', [s(items, [W(0), W(2)]), s(items, [W(2), W(3)]), s(items, [W(2), W(4)]), s(items, [W(4)])], [['same', 0.5, true], ['mixed', 0.5, true], ['mixed', 0.5, true], ['none', null, false]]);
  eq('some LEDs of a picked strip', s(items, [W(1)]), ['mixed', 0.5, true]);
  eq('a part of a strip that has a value as a whole: shown, not its own', s(items, [{ mac: 's', output: 1, from: 0, to: 5 }]), ['same', 0.5, false]);
  eq('letting go reaches the parts', P.letGo(items, [W(1), W(4)], 'level'), [{ mac: 's', output: 2, from: 0, to: 5, level: null }]);
  eq('what clearing the picked ones takes', P.within(items, [W(1), W(2)]).map(P.keyOf), ['a|1', 's|2|0|5']);
}

// ---------------------------------------------------------------- held attributes
{
  const [pan, tilt, gobo] = attrs.get('spot');
  eq('pan and tilt first, driven ones not at all', [attrs.get('spot').map((d) => d.attr), attrs.get('par')], [['pan', 'tilt', 'gobo'], []]);
  eq('a range that strobes is not offered', [gobo.runs, gobo.ranges.map((r) => r.name)], [[[0, 15], [128, 255]], ['Open', 'Star', 'Turn']]);
  eq('the slider only has the allowed values', [P.sizeOf(gobo.runs), P.valueAt(gobo.runs, 15), P.valueAt(gobo.runs, 16), P.posOf(gobo.runs, 128), P.posOf(gobo.runs, 20), P.posOf(gobo.runs, 120), P.posOf(gobo.runs, 255)], [144, 15, 128, 16, 15, 16, 143]);
  eq('there and back', Array.from({ length: 144 }, (_, i) => P.posOf(gobo.runs, P.valueAt(gobo.runs, i))).every((x, i) => x === i), true);
  eq('the nearest one allowed', [P.nearest(gobo.runs, 60), P.nearest(gobo.runs, 90), P.nearest(gobo.runs, 5)], [15, 128, 5]);
  eq('degrees', [P.fromDeg(0, pan.deg, pan.max), Math.round(P.degOf(65535, pan.deg, pan.max)), P.fromDeg(999, tilt.deg, tilt.max)], [32768, 270, 65535]);
  const rows = P.rowsOf(L, attrs);
  eq('a row for each way of turning: a spot and a wash are two', rows.map((r) => [r.def.attr, r.macs.join('')]), [['pan', 'ab'], ['pan', 'c'], ['tilt', 'ab'], ['tilt', 'c'], ['gobo', 'ab']]);
  const g = rows[4], v = (items, heads) => { const x = P.rowValue(g, by, P.holds(items), heads || {}); return [x.same, x.value, x.from, x.own]; };
  eq('from the Patch, then mixed, then the same', [v([]), v([{ mac: 'a', output: 1, values: { gobo: 9 } }]), v([{ mac: 'a', output: 1, values: { gobo: 9 } }, { mac: 'b', output: 1, values: { gobo: 9 } }])], [[false, 0, 'patch', false], [true, 9, 'mixed', true], [true, 9, 'own', true]]);
  const aimed = [{ mac: 'a', output: 1, aim: [1, 1, 3], flip: true }];
  eq('an aimed head shows its degrees as pan', P.valueOf(pan, by.get('a'), P.holds(aimed).get('a'), { pan: 270, tilt: 0 }), [65535, 'aim']);
  eq('pan by hand keeps the tilt of the aim', P.setHeld({ def: pan, macs: ['a'] }, 5, by, P.holds(aimed), { a: { pan: 0, tilt: 135 } }, attrs), [{ mac: 'a', output: 1, values: { tilt: 65535, pan: 5 } }]);
  eq('one value of a beam palette by hand keeps the others', P.setHeld({ def: gobo, macs: ['a'] }, 5, by, P.holds([{ mac: 'a', output: 1, values: { gobo: 1, zoom: 7 }, use: { beam: 'x' } }]), {}, attrs), [{ mac: 'a', output: 1, values: { gobo: 5, zoom: 7 } }]);
  eq('letting go', P.setHeld({ def: gobo, macs: ['a'] }, null, by, new Map(), {}, attrs), [{ mac: 'a', output: 1, values: { gobo: null } }]);
  const ring = { path: 'circle', at: [2, 3, 2.9], size: [1, 2], time: 8, spread: 1 }, tri = { path: 'points', points: [[0, 0, 1], [4, 0, 1], [2, 3, 1]], time: 6, spread: 0 }, near = { person: 'nearest', to: [1, 1, 0], height: 1.2, lost: 'stay' };
  const two = (a, b) => P.aimOf(['a', 'b'], P.holds([{ mac: 'a', output: 1, aim: a }, { mac: 'b', output: 1, aim: b }]));
  eq('a path for all, whatever order its parts come in', [two(ring, { spread: 1, time: 8, size: [1, 2], at: [2, 3, 2.9], path: 'circle' }), two(ring, tri).state, two(near, near).kind], [{ state: 'moves', point: null, aim: ring, kind: 'path', n: 2 }, 'mixed', 'person']);
  eq('two items with the same path are the same', [P.same({ mac: 'a', output: 1, aim: ring }, { mac: 'a', output: 1, aim: Object.assign({}, ring) }), P.same({ mac: 'a', output: 1, aim: ring }, { mac: 'a', output: 1, aim: Object.assign({}, ring, { time: 9 }) }), P.same({ mac: 'a', output: 1, aim: ring }, { mac: 'a', output: 1, aim: [1, 2, 3] })], [true, false, false]);
  eq('a lap comes back to where it began', [ring, tri].map((a) => { const l = P.lap(a); return Math.hypot(l[0][0] - l[l.length - 1][0], l[0][1] - l[l.length - 1][1]) < 1e-9; }), [true, true]);
  eq('there and back ends at the last point', P.lap(Object.assign({}, tri, { back: true })), tri.points);
  eq('what can be dragged', [ring, tri, near, Object.assign({}, near, { person: 'first' }), Object.assign({}, near, { lost: [5, 5, 2] })].map((a) => P.handles(a).map((h) => h.k)), [['rx', 'ry', 'at'], [0, 1, 2], ['to'], [], ['to', 'lost']]);
  eq('dragging', [P.dragged(ring, 'rx', [5, 9]).size, P.dragged(ring, 'ry', [5, 0]).size, P.dragged(ring, 'at', [0, 0]).at, P.dragged(tri, 1, [9, 9]).points[1], P.dragged(near, 'to', [7, 7]).to], [[3, 2], [1, 3], [0, 0, 2.9], [9, 9, 1], [7, 7, 0]]);
  eq('all of it moves', [P.movedTo(ring, [0, 0]).at, P.movedTo(tri, [2, 2]).points, P.movedTo(near, [3, 4]).to], [[0, 0, 2.9], [[0, 1, 1], [4, 1, 1], [2, 4, 1]], [3, 4, 0]]);
  eq('its height', [P.atHeight(ring, 1.4, 1.5).at, P.atHeight(near, 1.4, 1.5).height, P.zOf(near, 2.9), P.zOf(tri, 2.9)], [[2, 3, 1.4], 1.5, 2.9 - 1.2, 1]);
  eq('from one way to another it stays in its place', [P.madeOf(ring, 'point', null, null, 2.9, 0), P.madeOf(ring, 'path', 'line', null, 2.9, 0), P.madeOf([1, 1, 2], 'person', null, null, 1.7, 1.2), P.madeOf(null, 'path', 'circle', [4, 4, 2.9], 2.9, 0)],
    [[2, 3, 2.9], { path: 'line', points: [[1, 3, 2.9], [3, 3, 2.9]], time: 8, spread: 1 }, { person: 'nearest', to: [1, 1, 1.7], height: 1.2, lost: 'stay' }, { path: 'circle', at: [4, 4, 2.9], size: [1, 1], time: 8, spread: 1 }]);
  eq('one point for all, some, none', [['a'], ['a', 'b'], ['b']].map((m) => P.aimOf(m, P.holds(aimed)).state), ['same', 'mixed', 'none']);
}

// ---------------------------------------------------------------- palettes
{
  const o = (items, idx, heads) => ({ items, sel: idx.map(W), list: idx.map((i) => L[i]), hold: P.holds(items), heads: heads || {}, attrs });
  eq('a colour palette', [P.paletteOf('color', o([{ mac: 's', output: 1, color: '#ff0000' }], [0])), P.paletteOf('color', o([], [0])), P.paletteOf('color', o([{ mac: 's', output: 1, color: '#ff0000' }], [0, 1]))], [{ value: { color: '#ff0000' } }, { no: 'pal_no_color' }, { no: 'pal_mixed_color' }]);
  eq('a position: the point, or each head its own', [P.paletteOf('position', o([{ mac: 'a', output: 1, aim: [1, 1, 3] }, { mac: 'b', output: 1, values: { gobo: 9 } }], [2, 3])), P.paletteOf('position', o([{ mac: 'a', output: 1, values: { pan: 1, tilt: 2 } }, { mac: 'c', output: 1, aim: [1, 1, 1] }], [2, 4], { c: { pan: 180, tilt: -90 } }))],
    [{ value: { aim: [1, 1, 3] } }, { value: { fixtures: { a: { pan: 1, tilt: 2 }, c: { pan: 65535, tilt: 0 } } } }]);
  eq('a beam: a value per profile', [P.paletteOf('beam', o([{ mac: 'a', output: 1, values: { gobo: 9, pan: 3 } }], [2, 3])), P.paletteOf('beam', o([{ mac: 'a', output: 1, values: { gobo: 9 } }, { mac: 'b', output: 1, values: { gobo: 1 } }], [2, 3])), P.paletteOf('beam', o([], []))],
    [{ value: { profiles: { spot: { gobo: 9 } } } }, { no: 'pal_mixed_beam' }, { no: 'pal_pick' }]);
  const use = (p, idx) => P.usePalette(Object.assign({ id: 'q' }, p), idx.map(W), idx.map((i) => L[i]), attrs).map((x) => [x.mac, x.color || x.aim || x.values, x.use]);
  eq('used on what can take it', [use({ kind: 'color', color: '#ffffff' }, [0]), use({ kind: 'position', aim: [1, 1, 1] }, [0, 2, 5]), use({ kind: 'beam', profiles: { spot: { gobo: 9, zoom: 1 } } }, [2, 4])],
    [[['s', '#ffffff', { color: 'q' }]], [['a', [1, 1, 1], { position: 'q' }]], [['a', { gobo: 9 }, { beam: 'q' }]]]);
}

// ---------------------------------------------------------------- the picture
{
  eq('level scales', P.overlay('ff8000ff8000', 2, [{ level: 0.5 }]), '804000804000');
  eq('colour replaces, at its level', [P.overlay('ffffffffffff', 2, [{ color: '#ff0000' }]), P.overlay('ffffffffffff', 2, [{ color: '#ff0000', level: 0.5 }])], ['ff0000ff0000', '800000800000']);
  eq('a part of a strip', P.overlay('ffffff'.repeat(4), 4, [{ from: 1, to: 3, color: '#0000ff' }]), 'ffffff0000ff0000ffffffff');
  eq('a level over a colour under it', P.overlay('ffffff', 1, [{ color: '#ff0000' }, { level: 0.5 }]), '800000');
  eq('nothing of either: the picture as it was', P.overlay('abcdef', 1, [{ values: { pan: 1 } }]), 'abcdef');
  eq('dark', [P.dark({ n: 1 }).length, P.dark({ n: 400 }).length], [6, 720]);
}

// ---------------------------------------------------------------- the server's sentences in Swedish
{
  const src = ['programmer.py', 'playback.py', 'projects.py', 'server.py'].map((f) => require('fs').readFileSync(require('path').join(__dirname, '..', f), 'utf8')).join('\n');
  // each pattern still belongs to a sentence the server has: its longest plain words are in the source
  const words = P.SWEDISH.map(([re]) => re.source.replace(/^\^|\$$/g, '').split(/\(.*\)|\.\*|\\\.|[“”]/).sort((a, b) => b.length - a.length)[0].trim());
  eq('every sentence is one the server says', words.filter((w) => !src.includes(w)), []);
  eq('in Swedish, and as it is', [P.said('Someone changed “Blue” just now. Look at it, then try again.', 'sv'), P.said('There is already one called “A.b”.', 'sv'), P.said('There is already one called “A.b”.', 'en'), P.said('Else.', 'sv')],
    ['Någon ändrade nyss ”Blue”. Titta på den och försök sedan igen.', 'Det finns redan en som heter ”A.b”.', 'There is already one called “A.b”.', 'Else.']);
}

// ---------------------------------------------------------------- undo, also with somebody else at the same lights
{
  const s = (o) => Object.assign({ mac: 's', output: 1 }, o), mid = (o) => s(Object.assign({ from: 10, to: 20 }, o)), set = (items, ...ps) => P.apply(items, [P.add ? P.add(new Map(), ps) : new Map(ps.map((p) => [P.keyOf(p), p]))]);
  const back = (now, was, then) => { const put = P.putBack(now, P.diff(was, then)); if (!put) return null; const by = new Map(now.map((it) => [P.keyOf(it), it])); for (const it of put) { by.delete(P.keyOf(it)); if (Object.keys(it).length > (it.from == null ? 2 : 4)) by.set(P.keyOf(it), it); } return [...by.values()]; };
  const a0 = set(set([], s({ color: 'red' })), mid({ color: 'blue' })), a1 = set(a0, s({ color: 'green' }));
  eq('undo: what lay on top does so again', back(a1, a0, a1), a0);
  const b1 = set(a0, s({ color: 'red' }));
  eq('undo: the same colour again, laid over a part', [P.diff(a0, b1).size, back(b1, a0, b1)], [1, a0]);
  const c1 = set(a0, mid({ color: 'white' })), c2 = set(c1, s({ level: 1 }));
  eq('undo: refused when somebody has laid something over it', back(c2, a0, c1), null);
  const other = s({ from: 50, to: 60, level: 1 });
  eq('undo: what others did beside it stays', P.diff(back(set(c1, other), a0, c1), [...a0, other]).size, 0);
  const d0 = [s({ level: 0.2 })], d1 = [s({ level: 0.5 })], d2 = [s({ level: 0.5, color: 'green' })];
  eq('one drag, and somebody sets the colour during it: only the level goes back', P.carry(d0, d1, d2), [s({ level: 0.2, color: 'green' })]);
  eq('... or on a light that had nothing', P.carry([], [s({ level: 0.5 })], [s({ level: 0.5, color: 'green' })]), [s({ color: 'green' })]);
  eq('... or drags the same thing: theirs', P.carry(d0, d1, [s({ level: 0.9 })]), [s({ level: 0.9 })]);
  eq('... or an aim, and somebody turns the head by hand', P.carry([{ mac: 'a', output: 1, values: { pan: 1, tilt: 2 } }], [{ mac: 'a', output: 1, aim: [1, 2, 3] }], [{ mac: 'a', output: 1, values: { pan: 9 } }]), [{ mac: 'a', output: 1, values: { pan: 9, tilt: 2 } }]);
  const pal = new Map([['p', { id: 'p', kind: 'position', aim: [1, 2, 3] }]]);
  eq('a palette that is deleted leaves its values', P.without({ mac: 'a', output: 1, level: 1, use: { position: 'p' } }, pal, () => 'spot'), { mac: 'a', output: 1, level: 1, values: undefined, aim: [1, 2, 3] });
  // two people, at random, on one strip: undo gives back mine and only mine
  let seed = 7, wrong = 0, refused = 0, done = 0;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  const spots = [{}, { from: 0, to: 30 }, { from: 20, to: 50 }, { from: 60, to: 90 }], leds = (items) => { const o = []; for (let i = 0; i < 100; i += 5) { let l = null, c = null; for (const it of items) if (it.from == null || (it.from <= i && i < it.to)) { if (it.level != null) l = it.level; if (it.color) c = it.color; } o.push(l + '/' + c); } return o; };
  const some = (who) => Object.assign(s(spots[rnd(4)]), rnd(2) ? { level: rnd(5) ? who + rnd(5) / 10 : null } : { color: rnd(5) ? who + 'c' + rnd(5) : null });
  for (let n = 0; n < 4000; n++) {
    let base = []; for (let i = rnd(5); i > 0; i--) base = set(base, some(1));
    const mine = some(2), then = set(base, mine), theirs = rnd(3) ? some(3) : null, now = theirs ? set(then, theirs) : then, nothing = theirs && !P.diff(then, now).size, got = back(now, base, then);
    if (!theirs || nothing) { if (JSON.stringify(leds(got || [{ level: 'x' }])) !== JSON.stringify(leds(base))) wrong++; done++; continue; }
    if (!got) { refused++; if (!P.overlap(mine, theirs)) wrong++; continue; }
    done++;
    if (JSON.stringify(leds(got)) !== JSON.stringify(leds(set(base, theirs)))) wrong++;
  }
  // many steps of one's own, all undone one by one; some of them with somebody else beside it
  let stuck = 0, off = 0, steps = 0;
  for (let n = 0; n < 1500; n++) {
    let now = []; const seen = [], did = [];
    for (let i = 0; i < 6; i++) { const then = set(now, some(1)), d = P.diff(now, then); if (d.size) { seen.push(leds(now)); did.push(d); } now = then; }
    while (did.length) { const put = P.putBack(now, did.pop()), want = seen.pop(); steps++; if (!put) { stuck++; break; } const by = new Map(now.map((it) => [P.keyOf(it), it])); for (const it of put) { by.delete(P.keyOf(it)); if (it.level != null || it.color) by.set(P.keyOf(it), it); } now = [...by.values()]; if (JSON.stringify(leds(now)) !== JSON.stringify(want)) off++; }
  }
  eq('many steps undone one by one: ' + steps, [stuck, off, steps > 4000], [0, 0, true]);
  eq('undo at random: ' + done + ' done, ' + refused + ' refused', [wrong, done > 1500, refused > 300], [0, true, true]);
}

// ---------------------------------------------------------------- sending, with a clock of its own
(async () => {
  const run = (slow, fails) => {
    const S = { t: 0, jobs: [], sent: [], open: 0, most: 0, done: 0, failed: 0 };
    const later = (fn, ms) => { const j = { at: S.t + ms, fn }; S.jobs.push(j); return j; };
    S.q = P.sender({ now: () => S.t, later, cancel: (j) => { S.jobs = S.jobs.filter((x) => x !== j); }, done: () => { S.done++; }, fail: () => { S.failed++; },
      send: (b) => { S.sent.push([S.t, b]); S.open++; S.most = Math.max(S.most, S.open); return new Promise((res, rej) => later(() => { S.open--; if (fails) rej(new Error('no')); else res({}); }, slow)); } });
    S.step = async (ms) => { const end = S.t + ms; for (;;) { const j = S.jobs.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0]; if (!j) break; S.jobs = S.jobs.filter((x) => x !== j); S.t = Math.max(S.t, j.at); j.fn(); for (let i = 0; i < 6; i++) await null; } S.t = end; };
    return S;
  };
  for (const [name, slow, most] of [['a quick server', 5, 10], ['a slow server', 400, 4]]) {
    const S = run(slow);
    for (let i = 0; i <= 100; i++) { S.q.put([{ mac: 'a', output: 1, level: i / 100 }]); await S.step(10); }
    await S.step(2000);
    const gaps = S.sent.slice(1).map((x, i) => x[0] - S.sent[i][0]);
    eq(name + ': a second of dragging', [S.sent.length <= most, S.most, Math.min(...gaps) >= 125, S.sent[S.sent.length - 1][1].set[0].level, S.q.idle(), S.done === S.sent.length], [true, 1, true, 1, true, true]);
  }
  const S = run(50);
  S.q.put([{ mac: 'a', output: 1, level: 1 }], { fade: 2 }); S.q.put([{ mac: 'a', output: 1, color: '#ffffff' }]); S.q.put([{ mac: 'b', output: 1, level: 0 }]);
  eq('at once; what comes meanwhile is laid over', [S.sent.length, S.sent[0][1], P.apply([], S.q.over())], [1, { set: [{ mac: 'a', output: 1, level: 1 }], fade: 2 }, [{ mac: 'a', output: 1, level: 1, color: '#ffffff' }, { mac: 'b', output: 1, level: 0 }]]);
  let flushed = false; S.q.flush().then(() => { flushed = true; });
  await S.step(60); const early = flushed; await S.step(500);
  eq('waiting for all of it', [early, flushed, S.sent.length], [false, true, 2]);
  const F = run(50, true);
  F.q.put([{ mac: 'a', output: 1, level: 1 }]); F.q.put([{ mac: 'a', output: 1, level: 0.5 }]);
  await F.step(1000);
  eq('refused: the rest is dropped, and it says so once', [F.sent.length, F.failed, F.q.idle()], [1, 1, true]);
  console.log(bad ? bad + ' failed' : 'all passed');
  process.exit(bad ? 1 : 0);
})();
