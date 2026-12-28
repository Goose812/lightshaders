// The Assistant panel (web/assistant.js) and saves that met a newer version (web/saves.js), without a page. node tests/assistant.js
const path = require('path');
const A = require(path.join(__dirname, '..', 'web', 'assistant.js')), Saves = require(path.join(__dirname, '..', 'web', 'saves.js'));
let bad = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log((ok ? 'ok    ' : 'FAIL  ') + name + (ok ? '' : ': ' + JSON.stringify(got) + ' instead of ' + JSON.stringify(want))); if (!ok) bad++; };
const entry = (id, o) => Object.assign({ id, at: id, kind: 'change', status: 'done', project: 'a', area: 'group', item: 'g' + id, new: false, undo: 'yes' }, o);
const read = (id, o) => entry(id, Object.assign({ kind: 'read', area: null, item: null, undo: 'no' }, o));

// ---------------------------------------------------------------- the list
{
  const rows = (log) => A.fold(log).map((r) => (r.reads ? r.key + ':' + r.reads.length : r.key));
  eq('reads in a row are one row, changes their own', rows([read(6), read(5), entry(4), read(3), entry(2), entry(1)]), ['r5:2', 'e4', 'r3:1', 'e2', 'e1']);
  eq('a refused read is not folded away', rows([read(3), read(2, { status: 'refused' }), read(1)]), ['r3:1', 'e2', 'r1:1']);
  eq('a new read keeps the name of the row it joins, so an open one stays open', [rows([read(2), read(1)]), rows([read(3), read(2), read(1)])], [['r1:2'], ['r1:3']]);
  eq('nothing done yet', rows([]), []);
  const st = (o) => A.stateOf(entry(1, o));
  eq('the states of a change', [st({}), st({ undo: 'changed' }), st({ undo: 'gone' }), st({ undo: 'no' }), st({ status: 'undone', undo: 'no' }), st({ status: 'refused', undo: 'no' })], ['can', 'changed', 'gone', 'done', 'undone', 'refused']);
  eq('a read, and an undo word from a newer server', [st({ kind: 'read', undo: 'no' }), st({ undo: 'later' })], ['read', 'done']);
  eq('the menu is marked for a change since, not for reads, refusals or what was undone',
    [A.marked([entry(5)], 4), A.marked([entry(5)], 5), A.marked([read(5)], 4), A.marked([entry(5, { status: 'refused' })], 4), A.marked([entry(5, { status: 'undone' })], 4)], [true, false, false, false, false]);
  const fx = (id, o) => entry(id, Object.assign({ area: 'effect', item: 'fx' + id }, o));
  eq('the preview: the newest effect that is still there', [A.effectOf([entry(9), fx(8, { status: 'refused' }), fx(7)]).id, A.effectOf([fx(8, { new: true, status: 'undone' }), fx(7)]).id, A.effectOf([fx(8, { status: 'undone' })]).id, A.effectOf([entry(1)])], [7, 7, 8, null]);
}

// ---------------------------------------------------------------- where a thing is
{
  const at = { open: 'a', lights: 'a' }, p = (o, w) => { const r = A.place(entry(1, o), w || at); return r && [r.view + '/' + r.sub, r.item, r.other]; };
  eq('each kind of thing has its page', ['group', 'control', 'show', 'patch', 'projection', 'effect', 'layers', 'programmer', 'palette', 'look', 'list'].map((area) => p({ area, item: 'x' })[0]),
    ['setup/groups', 'inputs/controls', 'timeline/', 'outputs/patch', 'setup/projection', 'editor/studio', 'live/', 'programmer/', 'programmer/', 'programmer/', 'programmer/']);
  eq('what plays is on Live', p({ kind: 'lights', area: null, item: null }), ['live/', '', false]);
  eq('another project than the open one', p({ project: 'b' }), ['setup/groups', 'g1', true]);
  eq('an effect of a project that isn’t on the lights plays in Setup', p({ area: 'effect', project: 'b' }, { open: 'b', lights: 'a' }), ['setup/devices', 'g1', false]);
  eq('layers of a project that isn’t on the lights have no page', p({ area: 'layers', project: 'b' }), null);
  eq('an area this page doesn’t know', p({ area: 'moon' }), null);
}

// ---------------------------------------------------------------- Follow
{
  const at = { open: 'a', lights: 'a' }, W = (route, item, open) => ({ route, item: item || '', open: open || 'a' });
  eq('undo the later change first: only when that can be done', [A.later(entry(1, { item: 'g' }), [entry(2, { item: 'g' })]), A.later(entry(1, { item: 'g' }), [entry(2, { item: 'g', undo: 'changed' })])], [true, false]);
  const start = () => { const f = A.follower(); f.start(W('live/'), 10, 0); return f; };
  const goes = (f, log, now, busy) => { const p = f.log(log, at, busy); if (p) f.went(W(p.view + '/' + p.sub, p.item), now); return p && p.view + '/' + p.sub; };
  let f = start();
  eq('it opens the newest change', goes(f, [read(13), entry(12, { area: 'show' }), entry(11)], 100), 'timeline/');
  eq('and each change once', goes(f, [read(13), entry(12, { area: 'show' }), entry(11)], 200), null);
  f = start();
  eq('not what was there before, refusals, reads or what only plays', goes(f, [entry(14, { kind: 'lights' }), entry(13, { status: 'refused' }), read(12), entry(9)], 100), null);
  f = start();
  goes(f, [entry(11)], 1000);
  eq('on its way there it has not stopped', [f.look(W('live/'), 900, 1010), f.on], [false, true]);
  eq('there', [f.look(W('setup/groups', 'g11'), 900, 1300), f.on], [false, true]);
  eq('the page that picks another thing by itself is not the person', [f.look(W('setup/groups', 'g2'), 900, 3000), f.on], [false, true]);
  { const g = start(); goes(g, [entry(11)], 1000);
    eq('a list that is still on its way, and a click meanwhile, stop nothing', [g.look(W('setup/groups', ''), 1100, 1200), g.look(W('setup/groups', 'g11'), 1100, 3000), g.on], [false, false, true]);
    eq('another project does', [g.look(W('setup/groups', '', 'b'), 1100, 3100), g.on], [true, false]); }
  eq('a scroll or a click that goes nowhere either', [f.look(W('setup/groups', 'g2'), 4000, 4001), f.on], [false, true]);
  eq('the person picks another group: it stops, once, and says why', [f.look(W('setup/groups', 'g3'), 5000, 5001), f.on, f.why, f.look(W('live/'), 6000, 6001)], [true, false, 'moved', false]);
  eq('stopped, it goes nowhere', goes(f, [entry(12), entry(11)], 7000), null);
  f = start();
  eq('another page: it stops, also without a click (Back, a link)', [f.look(W('library/'), 0, 50), f.on], [true, false]);
  f = start(); goes(f, [entry(11)], 1000);
  eq('the person goes elsewhere before it got there', [f.look(W('library/'), 1200, 1201), f.on], [true, false]);
  f = start(); goes(f, [entry(11)], 1000);
  eq('it never got there (the page said no)', [f.look(W('live/'), 900, 4000), f.on], [true, false]);
  f = start();
  eq('unsaved changes: the page stays, and it says so', [goes(f, [entry(11)], 100, true), f.why, f.entry.id, f.on], [null, 'busy', 11, true]);
  eq('saved after that: the same change doesn’t move the page', goes(f, [entry(11)], 200, false), null);
  eq('the next one does', [goes(f, [entry(12), entry(11)], 300, false), f.why], ['setup/groups', '']);
  f = start();
  eq('another project is offered, not opened', [goes(f, [entry(11, { project: 'b' })], 100), f.why, f.entry.id], [null, 'other', 11]);
  eq('the person opens that project: that is going somewhere', [f.look(W('live/', '', 'b'), 500, 501), f.on], [true, false]);
  f = start();
  eq('a log that began again (a new file) is followed too', [goes(f, [entry(2)], 100), goes(f, [entry(3), entry(2)], 200)], [null, 'setup/groups']);
  f = start(); f.stop('');
  eq('turned off by the person: nothing to say', [f.on, f.why], [false, '']);
}

// ---------------------------------------------------------------- the width
eq('the page keeps 640 px beside the panel', [A.clampWidth(9999, 1440), A.clampWidth(9999, 1024), A.clampWidth(10, 1440), A.clampWidth(NaN, 1440)], [736, 320, 300, 380]);
eq('the pages’ limits move with the panel, the phone’s doesn’t', A.shiftMedia('(min-width: 900px) and (max-width: 1400px)', 380), '(min-width: 900px) and (max-width: 1780px)');
eq('phones and heights stay', A.shiftMedia('(max-width: 899px) and (max-height: 1200px)', 380), '(max-width: 899px) and (max-height: 1200px)');

// ---------------------------------------------------------------- the terminal's line
eq('a long paste goes in parts, never through an emoji', [A.pieces('abcdefg', 3), A.pieces('ab\u{1F4A1}cd', 3), A.pieces('', 3)], [['abc', 'def', 'g'], ['ab', '\u{1F4A1}c', 'd'], []]);
const tick = () => new Promise((r) => setImmediate(r));
function line(info) {                                     // a server that answers info() and sockets that the test plays
  const R = { said: [], socks: [], timers: [], asked: 0 };
  R.line = A.line({
    info: async () => { R.asked++; const v = info(R.asked); if (v instanceof Error) throw v; return v; },
    socket: () => { const s = { readyState: 1, sent: [], send(x) { s.sent.push(JSON.parse(x)); }, close() { s.readyState = 3; s.shut = true; } }; R.socks.push(s); return s; },
    size: () => ({ cols: 80, rows: 24 }), later: (f, ms) => R.timers.push({ f, ms }), cancel: () => {},
    on: { state: (s) => R.said.push(s), ready: (t, r) => R.said.push('ready ' + t + ' ' + r), data: (t) => R.said.push('data ' + t), exit: (c) => R.said.push('exit ' + c), error: (m) => R.said.push('error ' + m) },
  });
  R.last = () => R.socks[R.socks.length - 1];
  R.say = (m, s) => (s || R.last()).onmessage({ data: JSON.stringify(m) });
  R.up = async (running) => { await tick(); R.last().onopen(); R.say({ type: 'ready', running, replay: 'old' }); };
  return R;
}
eq('the replay in parts, each with its size', A.parts('ab😀cd', [[0, 80, 24], [3, 40, 10]]), [{ text: 'ab😀', cols: 80, rows: 24 }, { text: 'cd', cols: 40, rows: 10 }]);
eq('... and without sizes, or with broken ones', [A.parts('abc'), A.parts('abc', [[1, 80, 24]]), A.parts('abc', [['x', 1, 2], [0, 0, 5], 7])],
  [[{ text: 'abc', cols: 0, rows: 0 }], [{ text: 'a', cols: 0, rows: 0 }, { text: 'bc', cols: 80, rows: 24 }], [{ text: 'abc', cols: 0, rows: 0 }]]);
const HERE = (n) => ({ here: true, enabled: true, installed: true, token: 't' + n, running: false });
(async () => {
  {
    const R = line(HERE); R.line.open(); await R.up(false);
    eq('opening the panel looks, and starts nothing', R.last().sent, [{ type: 'open', token: 't1', start: false, cols: 80, rows: 24 }]);
    R.line.input('x');
    eq('nothing is typed into a terminal that doesn’t run', R.last().sent.length, 1);
    R.line.begin(); await R.up(true);
    eq('Start starts it', [R.last().sent[0].start, R.line.running, R.socks.length], [true, true, 2]);
    R.line.input('hej'); R.line.resize(90, 20);
    eq('typing and resizing', R.last().sent.slice(1), [{ type: 'input', data: 'hej' }, { type: 'resize', cols: 90, rows: 20 }]);
    R.said.length = 0; R.last().onclose();
    eq('the line breaks: it waits half a second', [R.line.state, R.timers[0].ms, R.line.running], ['waiting', 500, false]);
    R.line.input('lost');
    R.timers[0].f(); await R.up(true);
    eq('it comes back with a new token and the replay, without starting anything', [R.last().sent, R.said], [[{ type: 'open', token: 't3', start: false, cols: 80, rows: 24 }], ['waiting', 'connecting', 'open', 'ready old true']]);
    R.say({ type: 'data', data: 'late' }, R.socks[0]);
    eq('an old socket says nothing any more', R.said.includes('data late'), false);
    R.say({ type: 'exit', code: 0 }); R.line.input('x');
    eq('it ended: still connected, nothing is typed', [R.line.state, R.line.running, R.said[R.said.length - 1], R.last().sent.length], ['open', false, 'exit 0', 1]);
    R.line.close(); R.last().onclose && R.last().onclose();
    eq('closed: it doesn’t try again', [R.line.state, R.timers.length, R.last().shut], ['idle', 1, true]);
  }
  {
    const R = line(() => new Error('down')); R.line.open(); await tick();
    for (let i = 0; i < 7; i++) { R.timers[i].f(); await tick(); }
    eq('a server that is gone: longer and longer, at most ten seconds', R.timers.map((t) => t.ms), [500, 1000, 2000, 4000, 8000, 10000, 10000, 10000]);
  }
  {
    const R = line((n) => (n === 1 ? new Error('down') : HERE(n))); R.line.begin(); await tick(); R.timers[0].f(); await R.up(true);
    eq('Start pressed while the server was gone counts when it is back', R.last().sent[0].start, true);
    R.last().onclose(); R.timers[1].f(); await R.up(false);
    eq('but only once', R.last().sent[0].start, false);
  }
  for (const [name, v, want] of [['another computer', { here: false }, 'elsewhere'], ['an odd answer', null, 'elsewhere'], ['turned off', { here: true, enabled: false, token: null }, 'off'], ['no pywinpty', Object.assign(HERE(1), { installed: false }), 'part']]) {
    const R = line(() => v); R.line.begin(); await tick();
    eq(name + ': says so, and opens no line', [R.line.state, R.socks.length, R.timers.length], [want, 0, 0]);
  }
  for (const [code, want] of [['disabled', 'off'], ['missing', 'missing'], ['failed', 'failed']]) {
    const R = line(HERE); R.line.begin(); await tick(); R.last().onopen(); R.say({ type: 'error', code, msg: 'why' });
    const s = R.last(); if (s.onclose) s.onclose();
    eq('the server says ' + code + ': no trying again', [R.line.state, R.said[R.said.length - 1], R.timers.length], [want, 'error why', 0]);
  }
  {
    const R = line(HERE); R.line.open(); R.line.close(); await tick();
    eq('closed before the server answered', [R.line.state, R.socks.length], ['idle', 0]);
    R.line.open(); await tick(); R.last().onmessage({ data: 'not json' }); R.last().onmessage({ data: 'null' });
    eq('nonsense on the line is ignored', R.line.state, 'connecting');
  }

  // -------------------------------------------------------------- a save that met a newer version
  const conflict = (rev, now) => Object.assign(new Error('changed'), { status: 409, data: { detail: 'changed', rev, now } });
  const put = async (server, pick, same) => {              // server: {rev, now}; pick: what the person answers, in turn
    const sent = [], asked = [];
    let r;
    try {
      r = await Saves.put({ what: 'groups', rev: 'r1', now: (d) => d.now, same: same || (() => false),
        send: async (rev) => { sent.push(rev); if (server.odd) throw server.odd; if (server.moves > 0 && sent.length > 1) { server.moves--; server.rev += '+'; } if (rev !== server.rev) throw conflict(server.rev, server.now); return { rev: 'new' }; },
        ask: async (w) => { asked.push(w); return pick.shift(); } });
    } catch (e) { r = e.message; }
    return [r, sent, asked.length];
  };
  eq('nobody else saved', await put({ rev: 'r1' }, []), [{ data: { rev: 'new' } }, ['r1'], 0]);
  eq('mine: saved over the version the person was told about', await put({ rev: 'r2', now: ['x'] }, ['mine']), [{ data: { rev: 'new' } }, ['r1', 'r2'], 1]);
  eq('mine, and a third version came meanwhile: asked again', await put({ rev: 'r2', now: ['x'], moves: 1 }, ['mine', 'mine']), [{ data: { rev: 'new' } }, ['r1', 'r2', 'r2+'], 2]);
  eq('theirs', await put({ rev: 'r2', now: ['x'] }, ['theirs']), [{ theirs: ['x'], rev: 'r2', asked: true }, ['r1'], 1]);
  eq('keep editing: nothing is saved', await put({ rev: 'r2', now: ['x'] }, [null]), [{ kept: true }, ['r1'], 1]);
  eq('they saved the same: no question', await put({ rev: 'r2', now: ['x'] }, [], () => true), [{ theirs: ['x'], rev: 'r2', asked: false }, ['r1'], 0]);
  eq('another error stays an error', await put({ odd: Object.assign(new Error('full'), { status: 507 }) }, []), ['full', ['r1'], 0]);
  eq('a 409 about something else too', await put({ odd: Object.assign(new Error('busy'), { status: 409, data: { detail: 'busy' } }) }, []), ['busy', ['r1'], 0]);
  const news = (o) => Saves.news(Object.assign({ rev: 'r1', now: 'r2', equal: false, agrees: false, dirty: false }, o));
  eq('news of a save: unsaved changes are never replaced', [news({}), news({ dirty: true }), news({ dirty: true, agrees: true }), news({ now: 'r1' }), news({ now: null }), news({ equal: true, dirty: true })], ['take', 'stale', 'take', 'same', 'same', 'mine']);
  eq('the words are there in both languages', Object.keys(Saves.strings.en).join(), Object.keys(Saves.strings.sv).join());

  // lists: what only one side changed is kept from both
  const it = (id, v) => ({ id, name: id.toUpperCase(), v }), base = [it('a', 1), it('b', 1), it('c', 1)];
  const merge = (mine, theirs) => { const m = Saves.merge(base, mine, theirs); return [m.list.map((x) => x.id + x.v).join(' '), m.both.join()]; };
  eq('merge: a change here, a change and a new one there', merge([it('a', 2), it('b', 1), it('c', 1)], [it('a', 1), it('b', 3), it('c', 1), it('d', 1)]), ['a2 b3 c1 d1', '']);
  eq('merge: removed here or there, and otherwise untouched', merge([it('b', 1), it('c', 1)], [it('a', 1), it('b', 1)]), ['b1', '']);
  eq('merge: new here, in the order it has here', merge([it('c', 1), it('n', 1), it('a', 1), it('b', 1)], base), ['c1 n1 a1 b1', '']);
  eq('merge: both changed one', merge([it('a', 2), it('b', 1), it('c', 1)], [it('a', 3), it('b', 1), it('c', 1), it('d', 1)]), ['a2 b1 c1 d1', 'A']);
  eq('merge: the same change twice is none', merge([it('a', 2), it('b', 1), it('c', 1)], [it('a', 2), it('b', 1), it('c', 1)]), ['a2 b1 c1', '']);
  eq('merge: removed here, changed there', merge([it('b', 1), it('c', 1)], [it('a', 5), it('b', 1), it('c', 1)]), ['b1 c1', 'A']);
  eq('merge: changed here, removed there', merge([it('a', 5), it('b', 1), it('c', 1)], [it('b', 1), it('c', 1)]), ['a5 b1 c1', 'A']);
  eq('merge: a key without a value is no change', Saves.merge([{ id: 'a', x: null }], [{ id: 'a' }], [{ id: 'a', x: undefined, y: 1 }]), { list: [{ id: 'a', x: undefined, y: 1 }], both: [] });
  const lists = async (mine, theirs, pick) => {
    const sent = [], asked = [];
    const r = await Saves.put({ what: 'groups', rev: 'r1', base, list: mine, norm: (l) => l, now: (d) => d.now, same: () => false,
      send: async (rev, list) => { sent.push(list.map((x) => x.id + x.v).join(' ')); if (rev !== 'r2') throw conflict('r2', theirs); return {}; },
      ask: async (w, both) => { asked.push(both.join()); return pick; } });
    return [Object.keys(r).join(), sent, asked];
  };
  eq('a list saved over another change: both are kept, nobody is asked', await lists([it('a', 2), it('b', 1), it('c', 1)], [...base, it('d', 1)]), ['data,merged', ['a2 b1 c1', 'a2 b1 c1 d1'], []]);
  eq('both changed one: asked, and mine keeps the rest of theirs', await lists([it('a', 2), it('b', 1), it('c', 1)], [it('a', 3), it('b', 4), it('c', 1)], 'mine'), ['data,merged', ['a2 b1 c1', 'a2 b4 c1'], ['A']]);
  eq('changed by a later line of the list', [A.Logic || A].map((L) => [L.later({ id: 1, kind: 'change', project: 'p', area: 'control', item: 'c' }, [{ id: 2, status: 'done', kind: 'change', project: 'p', area: 'control', item: 'c', undo: 'yes' }]),
    L.later({ id: 1, kind: 'change', project: 'p', area: 'control', item: 'c' }, [{ id: 2, status: 'undone', kind: 'change', project: 'p', area: 'control', item: 'c' }])])[0], [true, false]);

  console.log('assistant: ' + (bad ? bad + ' failed' : 'all passed'));
  process.exit(bad ? 1 : 0);
})();
