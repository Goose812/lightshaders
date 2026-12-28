// Live's Playback box and the cue list editor (web/playback.js) without a page. node tests/playback.js
const path = require('path');
const P = require(path.join(__dirname, '..', 'web', 'playback.js'));
let failed = 0;
const eq = (name, a, b) => { const x = JSON.stringify(a), y = JSON.stringify(b); if (x === y) console.log('ok    ' + name); else { failed++; console.log('FAIL  ' + name + ': ' + x + ' instead of ' + y); } };

const doc = {
  looks: [{ id: 'l-1', name: 'Red' }, { id: 'l-2', name: 'Green' }],
  lists: [{ id: 'q-1', name: 'Band', loop: false, cues: [{ id: 'c-1', look: 'l-1' }, { id: 'c-2', look: 'l-2', name: 'Chorus', after: 4 }, { id: 'c-3', look: 'l-1' }] }, { id: 'q-2', name: 'Bar', loop: true, cues: [{ id: 'c-1', look: 'l-2' }] }, { id: 'q-3', name: 'Empty', cues: [] }],
  pages: [{ id: 'g-1', name: 'One', slots: [{ list: 'q-1' }, null, { look: 'l-2' }, { list: 'gone' }, null, null, null, null] }, { id: 'g-2', name: 'Two', slots: [null, null, null, null, null, null, null, { list: 'q-2' }] }],
};
const brief = (d) => d.rows.map((r) => [r.key, r.slot, r.on, r.n, r.now, r.next]);
eq('the places of the page', brief(P.rows(doc, [], 'g-1')), [['q:q-1', 1, false, 0, null, 'Red'], ['l:l-2', 3, false, 0, null, null]]);
eq('a page that is gone: the first', P.rows(doc, [], 'g-9').at, 1);
eq('without pages: every list', brief(P.rows({ ...doc, pages: [] }, [])).map((r) => r[0]), ['q:q-1', 'q:q-2', 'q:q-3']);
const plays = [{ key: 'q:q-2', list: 'q-2', cue: 'c-1', level: 0.5 }, { key: 'look', look: 'l-1', level: 1 }, { key: 'q:q-1', list: 'q-1', cue: 'c-2', level: 1 }];
eq('what else plays comes after', brief(P.rows(doc, plays, 'g-1')), [['q:q-1', 1, true, 2, 'Chorus', 'Red'], ['l:l-2', 3, false, 0, null, null], ['q:q-2', null, true, 1, 'Green', 'Green']]);
const seen = [], keys = (pl) => P.rows(doc, pl, 'g-1', seen).rows.map((r) => r.key);
const bar = plays[0], other = { key: 'l:l-1', look: 'l-1', level: 1 };
eq('a row beside the page keeps its place, whatever is the latest, also when it stops', [keys([bar, other]), keys([other, bar]), keys([other])], Array(3).fill(['q:q-1', 'l:l-2', 'q:q-2', 'l:l-1']));
eq('the last cue has none after it', P.rows(doc, [{ key: 'q:q-1', list: 'q-1', cue: 'c-3', level: 1 }], 'g-1').rows[0].next, null);
eq('the title over Live: what was started last', [P.title(doc, plays), P.title(doc, [plays[2], plays[0]]), P.title(doc, [plays[1]]), P.title(doc, []), P.title(doc, [{ key: 'l:l-1', look: 'l-1', level: 1 }])], ['Band \u00b7 Chorus', P.title(doc, [plays[0]]), null, null, 'Red']);
eq('no title of it when something else is seen', ['off', 'music', 'show', 'recording', 'wled', 'fx'].map((m) => P.title(doc, [plays[2]], m)), [null, null, null, null, null, 'Band \u00b7 Chorus']);
eq('nor at 0 %', P.title(doc, [plays[2], { ...plays[0], level: 0 }], 'fx'), 'Band \u00b7 Chorus');
eq('a cue that is gone', brief(P.rows(doc, [{ key: 'q:q-1', list: 'q-1', cue: 'c-9', level: 1 }], 'g-1'))[0], ['q:q-1', 1, true, 0, null, null]);
const rows = P.rows(doc, plays, 'g-1').rows, key = (r) => r && r.key;
eq('the big one', [key(P.main(rows, 'l:l-2', plays)), key(P.main(rows, 'q:gone', plays)), key(P.main(rows, null, [])), P.main([], null, [])], ['l:l-2', 'q:q-1', 'q:q-1', null]);
eq('an empty list isn’t the big one', key(P.main(P.rows({ ...doc, pages: [], lists: doc.lists.slice().reverse() }, []).rows, null, [])), 'q:q-2');
eq('a cue moved', [P.moved([0, 1, 2, 3], 0, 2), P.moved([0, 1, 2, 3], 3, 0), P.moved([0, 1, 2, 3], 1, 4), P.moved([0, 1, 2, 3], 2, 1)], [[1, 0, 2, 3], [3, 0, 1, 2], [0, 2, 3, 1], [0, 2, 1, 3]]);
eq('keys and back', [P.whatOf('q:q-1'), P.whatOf('l:x'), P.whatOf('look'), P.whatOf(''), P.keyOf({ look: 'x' })], [{ list: 'q-1' }, { look: 'x' }, null, null, 'l:x']);
eq('a strip as one colour: its mean, as bright as its brightest LED', [P.cell('ff0000000000'), P.cell('ff00000000ff'), P.cell('102030'), P.cell('000000'), P.cell(''), P.cell(null)], ['#ff0000', '#ff00ff', '#102030', '#000000', '#000000', '#000000']);
eq('how a cell is drawn', [P.drawn('#800000'), P.drawn('#000000'), P.drawn(null)], [{ level: 128 / 255, hue: '#ff0000' }, { level: 0, hue: null }, { level: 0, hue: null }]);
eq('lights of a colour are said together, dark last', P.alike(['#000000', '#800000', '#000000', '#000000', '#ff0000', '#0000ff'], ['a', 'b', 'c', 'd', 'e', 'f'], (c) => c), [{ color: '#ff0000', names: ['b', 'e'], from: 50, to: 100 }, { color: '#0000ff', names: ['f'], from: 100, to: 100 }, { color: null, names: ['a', 'c', 'd'], from: 0, to: 0 }]);
eq('cells in lines of 100', [1, 34, 100, 101, 200, 512].map((n) => P.columns(n, 900)), [1, 34, 100, 51, 100, 128]);
eq('... and in more lines where there is little room', [[8, 300], [100, 300], [100, 0], [512, 300]].map((x) => P.columns(...x)), [8, 50, 100, 86]);
console.log(failed ? failed + ' failed' : 'all passed');
process.exit(failed ? 1 : 0);
