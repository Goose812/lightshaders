/* Lightshaders – cue lists and what plays (phase 15b; docs/programmer.md is the server's side, playback.py).

   Two parts share this file:
   - Live's Playback box: the places of the page (or, without pages, the cue lists), each with GO, Back, Stop and a level. The one
     used last is the big one.
   - The Programmer's tab Cue lists: the lists, the cues of one, and the pages for faders and pads.

   The first part, Logic, needs no page: tests/playback.js runs it in node.

   Playback.init(host) once, host = { root, lang(), toast(msg, isError), announce(msg), state(), store, remote(), name(),
     said(text), go(view) }. Then onState(), onLive(msg), setLang().
   Playback.editor(ctx) -> { root, render() }: ctx is the Programmer's own helpers. */
(function () {
  'use strict';

  const Logic = (() => {
    const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
    const arr = (x) => (Array.isArray(x) ? x : []);
    const keyOf = (w) => (w.list ? 'q:' + w.list : 'l:' + w.look);
    const whatOf = (key) => (key.startsWith('q:') ? { list: key.slice(2) } : key.startsWith('l:') ? { look: key.slice(2) } : null);

    // what Live shows: a row per place of the page (without pages: per list), then what else plays. seen: the keys of the rows beside
    // the page so far, in the order they came. They keep their place when they stop, so nothing moves under a finger
    function rows(doc, plays, pageId, seen) {
      const lists = new Map(arr(doc.lists).map((x) => [x.id, x])), looks = new Map(arr(doc.looks).map((x) => [x.id, x])), on = new Map(arr(plays).map((p) => [p.key, p]));
      const pages = arr(doc.pages), page = pages.find((x) => x.id === pageId) || pages[0] || null, out = [], had = new Set(), beside = seen || [];
      const row = (w, slot) => {
        const x = w.list ? lists.get(w.list) : looks.get(w.look), key = keyOf(w);
        if (!x || had.has(key)) return false;
        had.add(key);
        out.push(Object.assign({ key, what: w, name: x.name, slot, empty: !!w.list && !arr(x.cues).length }, cueInfo(x, w, on.get(key), looks)));
        return true;
      };
      if (page) page.slots.forEach((w, i) => { if (w) row(w, i + 1); }); else for (const x of lists.values()) row({ list: x.id }, null);
      for (const k of on.keys()) if (whatOf(k) && !had.has(k) && !beside.includes(k)) beside.push(k);
      for (const k of beside) row(whatOf(k), null);
      return { page, pages, rows: out, at: page ? pages.indexOf(page) + 1 : 0 };
    }
    function cueInfo(x, w, play, looks) {
      const name = (c) => c && (c.name || (looks.get(c.look) || {}).name || '');
      if (!w.list) return { on: !!play, level: play ? play.level : null, now: null, next: null, n: 0, of: 0 };
      const cues = arr(x.cues), i = play ? cues.findIndex((c) => c.id === play.cue) : -1;
      const next = i < 0 ? (play ? null : cues[0]) : cues[i + 1] || (x.loop ? cues[0] : null);
      return { on: !!play, level: play ? play.level : null, now: i < 0 ? null : name(cues[i]), next: next ? name(next) : null, n: i + 1, of: cues.length, after: i < 0 ? null : cues[i].after == null ? null : cues[i].after };
    }
    // which one is big: the one that is or was picked, else what plays (the newest), else the first list. It changes only when somebody picks
    // another, or it isn't there any more
    function main(list, last, plays) {
      const has = (k) => list.find((r) => r.key === k);
      return has(last) || arr(plays).slice().reverse().map((p) => has(p.key)).find(Boolean) || list.find((r) => r.what.list && !r.empty) || list[0] || null;
    }
    // what is seen, in a few words: the list that was started last and its cue, or the look; null when none plays (the look that is only
    // tried out has a note of its own), when it can't be seen (at 0 %), or in a mode that nothing lies over or that has a name of its own
    const OWN = ['off', 'music', 'show', 'recording', 'wled'];
    function title(doc, plays, mode) {
      if (OWN.includes(mode)) return null;
      const p = arr(plays).filter((x) => x.key !== 'look' && x.level !== 0).pop(), r = p && rows(doc, plays).rows.find((x) => x.key === p.key);
      return r ? r.name + (r.now ? ' \u00b7 ' + r.now : '') : null;
    }
    // a cue moved in front of the one that is at `to` (list.length: last)
    function moved(cues, from, to) {
      const out = cues.slice(), [c] = out.splice(from, 1);
      out.splice(to > from ? to - 1 : to, 0, c);
      return out;
    }
    // one colour for a strip, from its LEDs ("rrggbb…" as the live feed has them): their mean, as bright as the brightest (playback.cell)
    function cell(hex) {
      const sum = [0, 0, 0];
      let top = 0;
      for (let i = 0; i + 2 <= (hex || '').length; i += 2) { const v = parseInt(hex.substr(i, 2), 16) || 0; sum[(i / 2) % 3] += v; if (v > top) top = v; }
      const most = Math.max(...sum);
      return '#' + sum.map((v) => (most ? Math.round(v / most * top) : 0).toString(16).padStart(2, '0')).join('');
    }
    // a cell as it is drawn: {level 0..1, hue: its colour at full}
    function drawn(color) {
      const v = [1, 3, 5].map((i) => parseInt(String(color).substr(i, 2), 16) || 0), top = Math.max(...v);
      return { level: top / 255, hue: top ? '#' + v.map((x) => Math.round(x / top * 255).toString(16).padStart(2, '0')).join('') : null };
    }
    // [{color, names, from, to}]: the lights of one colour and their levels in percent, for those who can't see the cells. The most
    // lights first; dark (color null) last
    function alike(colors, names, colorName) {
      const by = new Map();
      colors.forEach((c, i) => {
        const d = drawn(c), at = Math.round(d.level * 100), k = at ? colorName(d.hue) : null, g = by.get(k) || { color: k, names: [], from: at, to: at };
        g.names.push(names[i]); g.from = Math.min(g.from, at); g.to = Math.max(g.to, at);
        by.set(k, g);
      });
      return [...by.values()].sort((a, b) => (a.color === null) - (b.color === null) || b.names.length - a.names.length);
    }
    // in how many columns n cells lie in that many px: 100 in a line and three lines at most, but more lines rather than cells
    // under 5 px (and a gap), which don't show their marks; six lines at most
    const columns = (n, px) => Math.ceil(n / Math.max(Math.min(3, Math.max(1, Math.ceil(n / 100))), Math.min(6, px > 0 ? Math.ceil(n / Math.max(1, Math.floor(px / 6))) : 1)));
    return { isObj, arr, keyOf, whatOf, rows, main, title, moved, cell, drawn, alike, columns };
  })();
  if (typeof module === 'object' && module.exports) { module.exports = Logic; return; }

  const { isObj, arr } = Logic;
  const STR = {
    en: {
      title: 'Playback', page: 'Page {n} of {m}', page_next: 'Next page', page_prev: 'Previous page', space: 'Space for GO',
      go: 'GO', back: 'Back', stop: 'Stop', play: 'Play', go_l: 'GO: {name}', back_l: 'Back: {name}', stop_l: 'Stop: {name}', play_l: 'Play: {name}', level: 'Level', level_l: 'Level of {name}',
      cue: 'Cue {n} of {m}: {name}', next: 'Next: {name}', last: 'Last cue', first: 'Not started. First: {name}', off: 'Not playing', plays: 'Playing', no_cues: 'No cues yet', by_itself: 'goes on by itself after {s} s',
      show: 'A show is playing, so it decides level and colour. The cue lists come back when it stops.', recording: 'A recording is playing, so nothing here shows. The cue lists come back when it stops.', lights_off: 'The lights are turned off, so nothing shows now.', night: 'It is Night: the lights are dark.', empty_page: 'Nothing on this page. Fill it in Programmer › Cue lists.',
      make_main: 'Show {name} large', at_end: '{name} is at its last cue.', offline: 'Lightshaders can’t be reached right now.', others: 'All lists and looks here', wait: 'Its fader is at {x} %. Move it to {n} %', wait_r: 'Fader to {n} %', ctl: 'Set up a controller for this…',
      tab_pals: 'Palettes and looks', tab_lists: 'Cue lists', below: 'What is saved',
      lists: 'Cue lists', new_list: 'New', no_lists: 'None yet. A cue list plays looks in order, one GO at a time.', new_list_t: 'Name the cue list', create: 'Create', n_cues: '{n} cues', one_cue: '1 cue', is_on: 'plays',
      cues: 'Cues', cues_of: 'Cues in {name}', make_first: 'Make a cue list first.', add_cue: 'Add a cue…', no_looks: 'Save a look first: cues play looks.', no_cue: 'Add looks in the order they should come.', mix: 'Lies over the others', mix_latest: 'Latest wins', mix_highest: 'Only adds light', loop: 'Repeat',
      fade: 'Fade', after: 'Goes on after', sec: 's', fade_l: 'Fade of cue {n} in seconds', after_l: 'Seconds until cue {n} goes on by itself. Empty: it waits for GO', bad_fade: 'Give a fade of 0 to 60 seconds.', bad_after: 'Give 0 to 3600 seconds, or leave it empty.',
      menu: 'More for {name}', menu_cue: 'More for cue {n}', rename: 'Rename…', rename_t: 'Rename {name}', save: 'Save', copy: 'Copy', copy_of: '{name} copy', del: 'Delete…', del_t: 'Delete {name}?', del_list: 'The looks in it stay.', del_page: 'The cue lists and looks on it stay.', del_go: 'Delete', del_on: '“{name}” is on the lights. Stop it first.', up: 'Move up', down: 'Move down', take_out: 'Take out', here: 'Go to cue {n}: {name}', change: 'Another look…', name_cue: 'Name…', name_cue_t: 'Name cue {n}', no_name: 'Use the look’s name',
      cue_moved: 'Now cue {n}.', pages: 'Faders and pads', page_pick: 'Page', new_page: 'New page', new_page_m: 'New page…', new_page_t: 'Name the page', no_pages: 'A page has 8 places. Fader and pad 1 work place 1, and so on. Without a page, Live shows all cue lists.', slot: 'Place {n}', nothing: 'Nothing', g_lists: 'Cue lists', g_looks: 'Looks', added: 'Added {name} as cue {n}.', only_lit: 'Only a project on the lights can play.',
      ahead: 'Move heads in the dark', now: 'Now', nxt: 'Next', next_none: 'the last cue is on', next_empty: 'no cue to go to', cells_now: 'Now on the lights: {all}.', cells_next: 'After the next GO, cue {n}, {name}: {all}.', cells_end: 'No next cue.', dark: 'dark', darks: 'dark', cell: '{name}: {what}', lit: '{c} {n} %', of_n: '{n} lights',
      way: '{n} on their way', way_1: '1 on its way', there: '{n} in place', turn: '{n} turning back first', turn_l: 'dark while it turns back, then lit', off_n: '{n} off limits', off_l: 'dark: off limits', way_l: 'on its way to its next cue in the dark', there_l: 'in place for its next cue', heads_way: 'On their way in the dark: {names}.', heads_there: 'In place for their next cue: {names}.',
    },
    sv: {
      title: 'Uppspelning', page: 'Sida {n} av {m}', page_next: 'Nästa sida', page_prev: 'Föregående sida', space: 'GO med mellanslag',
      go: 'GO', back: 'Tillbaka', stop: 'Stoppa', play: 'Spela', go_l: 'GO: {name}', back_l: 'Tillbaka: {name}', stop_l: 'Stoppa: {name}', play_l: 'Spela: {name}', level: 'Nivå', level_l: 'Nivå för {name}',
      cue: 'Cue {n} av {m}: {name}', next: 'Nästa: {name}', last: 'Sista cuen', first: 'Inte startad. Först: {name}', off: 'Spelas inte', plays: 'Spelas', no_cues: 'Inga cuer än', by_itself: 'går vidare själv efter {s} s',
      show: 'En show spelas, så den bestämmer nivå och färg. Cuelistorna kommer tillbaka när den slutar.', recording: 'En inspelning spelas, så inget här syns. Cuelistorna kommer tillbaka när den slutar.', lights_off: 'Lamporna är avstängda, så inget syns nu.', night: 'Det är Natt: lamporna är mörka.', empty_page: 'Inget på den här sidan. Fyll den i Programmering › Cuelistor.',
      make_main: 'Visa {name} stort', at_end: '{name} är på sin sista cue.', offline: 'Lightshaders går inte att nå just nu.', others: 'Alla listor och ljuslägen här', wait: 'Reglaget står på {x} %. Dra det till {n} %', wait_r: 'Reglage till {n} %', ctl: 'Ställ in en kontroller för det här…',
      tab_pals: 'Paletter och ljuslägen', tab_lists: 'Cuelistor', below: 'Det som är sparat',
      lists: 'Cuelistor', new_list: 'Ny', no_lists: 'Inga än. En cuelista spelar ljuslägen i ordning, ett GO i taget.', new_list_t: 'Vad ska cuelistan heta?', create: 'Skapa', n_cues: '{n} cuer', one_cue: '1 cue', is_on: 'spelas',
      cues: 'Cuer', cues_of: 'Cuer i {name}', make_first: 'Gör en cuelista först.', add_cue: 'Lägg till en cue…', no_looks: 'Spara ett ljusläge först: cuer spelar ljuslägen.', no_cue: 'Lägg till ljuslägen i den ordning de ska komma.', mix: 'Läggs över de andra', mix_latest: 'Senast vinner', mix_highest: 'Lägger bara till ljus', loop: 'Upprepa',
      fade: 'Toning', after: 'Går vidare efter', sec: 's', fade_l: 'Toning för cue {n} i sekunder', after_l: 'Sekunder tills cue {n} går vidare själv. Tomt: den väntar på GO', bad_fade: 'Ange en toning på 0 till 60 sekunder.', bad_after: 'Ange 0 till 3600 sekunder, eller lämna tomt.',
      menu: 'Mer för {name}', menu_cue: 'Mer för cue {n}', rename: 'Byt namn…', rename_t: 'Byt namn på {name}', save: 'Spara', copy: 'Kopiera', copy_of: '{name} kopia', del: 'Ta bort…', del_t: 'Ta bort {name}?', del_list: 'Ljuslägena i den är kvar.', del_page: 'Cuelistorna och ljuslägena på den är kvar.', del_go: 'Ta bort', del_on: '”{name}” är på lamporna. Stoppa den först.', up: 'Flytta upp', down: 'Flytta ned', take_out: 'Ta ut', here: 'Gå till cue {n}: {name}', change: 'Ett annat ljusläge…', name_cue: 'Namnge…', name_cue_t: 'Vad ska cue {n} heta?', no_name: 'Använd ljuslägets namn',
      cue_moved: 'Nu cue {n}.', pages: 'Reglage och paddar', page_pick: 'Sida', new_page: 'Ny sida', new_page_m: 'Ny sida…', new_page_t: 'Vad ska sidan heta?', no_pages: 'En sida har 8 platser. Reglage och padd 1 styr plats 1, och så vidare. Utan sida visar Live alla cuelistor.', slot: 'Plats {n}', nothing: 'Inget', g_lists: 'Cuelistor', g_looks: 'Ljuslägen', added: 'La till {name} som cue {n}.', only_lit: 'Bara ett projekt på lamporna kan spela.',
      ahead: 'Vrid huvuden i mörkret', now: 'Nu', nxt: 'Nästa', next_none: 'sista cuen är på', next_empty: 'ingen cue att gå till', cells_now: 'Nu på lamporna: {all}.', cells_next: 'Efter nästa GO, cue {n}, {name}: {all}.', cells_end: 'Ingen nästa cue.', dark: 'mörk', darks: 'mörka', cell: '{name}: {what}', lit: '{c} {n} %', of_n: '{n} lampor',
      way: '{n} på väg', way_1: '1 på väg', there: '{n} på plats', turn: '{n} vrider sig tillbaka först', turn_l: 'mörk medan den vrider sig tillbaka, sedan tänds den', off_n: '{n} i spärrat område', off_l: 'mörk: spärrat område', way_l: 'på väg till sin nästa cue i mörkret', there_l: 'på plats för sin nästa cue', heads_way: 'På väg i mörkret: {names}.', heads_there: 'På plats för sin nästa cue: {names}.',
    },
  };
  if (window.Tips) window.Tips.add('playback', STR);
  let host = null;
  const lang = () => (host && host.lang() === 'sv' ? 'sv' : 'en');
  function T(k, v) {
    const s = STR[lang()][k];
    return v && s ? s.replace(/\{(\w+)\}/g, (m, x) => (v[x] == null ? m : String(v[x]))) : s == null ? k : s;
  }
  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : String(v));
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid);
    return e;
  }
  const NS = 'http://www.w3.org/2000/svg';
  function icon(id) { const s = document.createElementNS(NS, 'svg'), u = document.createElementNS(NS, 'use'); s.setAttribute('class', 'ic'); s.setAttribute('aria-hidden', 'true'); u.setAttribute('href', '#i-' + id); s.append(u); return s; }
  const num = (v) => { const s = String(+v.toFixed(2)); return lang() === 'sv' ? s.replace('.', ',') : s; };
  const say = (n, text) => { if (n.textContent !== text) n.textContent = text; };
  const pct = (v) => Math.round(v * 100);

  // ---------------------------------------------------------------- Live
  const B = { doc: null, ver: null, pid: null, plays: null, page: null, last: null, seen: [], seenAt: null, levels: {}, waits: {}, drag: {}, sending: {}, more: {}, reading: false };
  const V = {};
  const S = () => host.state() || {};
  const spaceOn = () => host.store.get('pbSpace') === '1';
  async function call(method, path, body) {
    const by = String(host.name() || '').trim().slice(0, 40), opts = { method, headers: { Accept: 'application/json' }, cache: 'no-store' };
    if (method !== 'GET') { opts.body = JSON.stringify(Object.assign({}, body, by ? { by } : null)); opts.headers['Content-Type'] = 'application/json'; }
    let res, data = null;
    try { res = await fetch('/api/projects/' + encodeURIComponent(B.pid) + path, opts); } catch (e) { throw new Error(T('offline')); }
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) throw new Error(host.said(data && typeof data.detail === 'string' ? data.detail : String(res.status)));
    return data;
  }
  async function run(what, body, r) {
    try {
      const pid = B.pid, got = await call('POST', '/playback/' + what, body);
      if (pid !== B.pid) return;
      B.plays = got.plays; B.page = got.page;
      if (what === 'go' && !got.changed && r) { const p = got.plays.find((x) => x.key === r.key); if (p && p.cue && !p.next) host.toast(T('at_end', { name: p.name })); }
      draw();
      if (what === 'page') { const ps = arr(B.doc && B.doc.pages), i = ps.findIndex((p) => p.id === B.page); if (i >= 0) host.announce(ps[i].name + ', ' + T('page', { n: i + 1, m: ps.length })); }
    } catch (e) { host.toast(e.message, true); }
  }
  const press = (what, r) => run(what, Object.assign({}, r.what), r);
  // a level being dragged: the newest value, 20 times a second at most, and always the last one. Each on its own: two fingers can move two
  function slide(r, v, i) {
    const k = r.key;
    B.drag[k] = { v, i, until: performance.now() + 600 };
    if (B.sending[k]) { B.more[k] = [r, v]; return; }
    B.sending[k] = true;
    run('level', Object.assign({ level: v }, r.what)).then(() => setTimeout(() => { delete B.sending[k]; const m = B.more[k]; delete B.more[k]; if (m && B.drag[k]) slide(m[0], m[1], B.drag[k].i); }, 50));
  }
  const held = (key) => { const d = B.drag[key]; return d && performance.now() < d.until ? d : null; };
  function status(r) {
    if (!r.what.list) return T(r.on ? 'plays' : 'off');
    if (r.empty) return T('no_cues');
    return r.on ? T('cue', { n: r.n, m: r.of, name: r.now || '' }) : T('first', { name: r.next || '' });
  }
  const nextOf = (r) => (!r.on || !r.what.list ? '' : (r.next ? T('next', { name: r.next }) : T('last')) + (r.after != null && r.next ? ' · ' + T('by_itself', { s: num(r.after) }) : ''));
  // the heads that go ahead in the dark for this list's next cue
  function headsOf(r) {
    const all = r.what.list && r.on ? Object.values(B.ahead || {}).filter((m) => m[0] === r.what.list) : [], there = all.filter((m) => m[2]).length, way = all.length - there;
    return [way ? T(way === 1 ? 'way_1' : 'way', { n: way }) : '', there ? T('there', { n: there }) : ''].filter(Boolean).join(', ');
  }
  // the parts of the big one, or of a row. They stay, and only what they say changes: a press or a drag is never cut off by a cue
  function unit(big) {
    const u = { r: null }, btn = (k, cls, id) => el('button', { type: 'button', class: 'btn ' + cls, 'data-help': 'playback.' + k, onclick: () => { if (u.r.on) press(k, u.r); } }, id ? icon(id) : T(k));
    u.name = el(big ? 'h4' : 'span', { class: big ? 'pb-name' : 'pb-rname' }); u.cue = el(big ? 'p' : 'span', { class: big ? 'pb-cue' : 'pb-rcue' }); u.next = big ? el('p', { class: 'pb-next pb-split' }, el('span'), el('span')) : null;
    u.i = el('input', { type: 'range', min: '0', max: '100', step: '1', value: '100', class: 'pb-fader', 'data-help': 'playback.level', 'data-slider': big ? null : 'compact' }); u.out = el('output', { class: 'pb-pct' });
    u.i.addEventListener('input', () => { slide(u.r, Number(u.i.value) / 100, u.i); levels(); });
    u.wait = big ? el('span', { class: 'pb-wait', role: 'status', hidden: true }) : null;
    const level = el('div', { class: 'pb-level' + (big ? ' is-big' : '') }, u.i, u.out);
    u.back = big ? btn('back', '') : null; u.stop = btn('stop', big ? '' : 'pb-ib', big ? null : 'stop');
    u.go = el('button', { type: 'button', class: 'btn pb-go' + (big ? ' btn-primary is-big' : ''), onclick: () => { if (!u.r.empty) press(!u.r.what.list && u.r.on ? 'stop' : 'go', u.r); } });
    if (big) u.el = el('div', { class: 'pb-main' }, el('div', { class: 'pb-what' }, u.name, u.cue, u.next, level), el('div', { class: 'pb-acts' }, u.back, u.stop, u.go), u.wait);
    else {
      u.slot = el('span', { class: 'pb-slot' }); u.pick = el('button', { type: 'button', class: 'pb-pick', onclick: () => { B.last = u.r.key; draw(); } }, u.name, u.cue);
      u.el = el('li', { class: 'pb-row' }, u.slot, u.pick, level, u.stop, u.go);
    }
    return u;
  }
  // a name that may be cut off, and what is said after it, which is cut off last
  function two(n, a, b) { say(n.firstChild, a); say(n.lastChild, b ? (a ? '\u00a0· ' : '') + b : ''); return [a, b].filter(Boolean).join(' · '); }
  const attr = (n, k, v) => { if (n.getAttribute(k) !== v) n.setAttribute(k, v); };
  function fill(u, r, isMain) {
    const list = !!r.what.list, stop = !list && r.on, st = status(r), big = !!u.next;
    u.r = r; say(u.name, r.name); u.name.title = r.name; if (big) say(u.cue, st); u.cue.title = st;
    if (u.next) u.next.title = two(u.next, nextOf(r), headsOf(r));
    say(u.go, T(list ? 'go' : stop ? 'stop' : 'play')); attr(u.go, 'aria-label', T(list ? 'go_l' : stop ? 'stop_l' : 'play_l', { name: r.name })); attr(u.go, 'data-help', 'playback.' + (list ? 'go' : stop ? 'stop' : 'play')); attr(u.go, 'aria-disabled', String(r.empty || (list && r.on && !r.next)));
    for (const k of ['back', 'stop']) if (u[k]) {
      attr(u[k], 'aria-label', T(k + '_l', { name: r.name }));
      attr(u[k], 'aria-disabled', String(!r.on)); hide(u[k], !list);          // (not disabled: that would drop the focus)
    }
    attr(u.i, 'aria-label', T('level_l', { name: r.name }));
    if (u.slot) { say(u.slot, r.slot == null ? '' : String(r.slot)); attr(u.pick, 'aria-label', T('make_main', { name: r.name }) + '. ' + st); attr(u.pick, 'aria-pressed', String(isMain)); u.st = st; u.el.classList.toggle('is-on', r.on); u.el.classList.toggle('is-main', isMain); }
  }
  function build() {
    V.title = el('h3', { class: 'pb-title', id: 'pbHeading', text: T('title') });
    V.pageName = el('strong', { class: 'pb-page' }); V.pageN = el('span', { class: 'pb-pagen' });
    const turn = (step, cls, k) => el('button', { type: 'button', class: 'icon-only ' + cls, 'aria-label': T(k), title: T(k), onclick: () => run('page', { step }) }, icon('up'));
    V.pages = el('div', { class: 'pb-pages', role: 'group', 'aria-label': T('page_pick') }, turn(-1, 'pb-prev', 'page_prev'), turn(1, 'pb-nextpage', 'page_next'), V.pageName, V.pageN);
    V.space = el('button', { type: 'button', class: 'btn btn-toggle btn-small pb-space', 'data-help': 'playback.space', text: T('space'), onclick: () => { host.store.set('pbSpace', spaceOn() ? '0' : '1'); draw(); } });
    V.note = el('p', { class: 'banner pb-note', role: 'status', hidden: true }); V.big = unit(true); V.main = V.big.el; V.none = el('p', { class: 'empty', text: T('empty_page') });
    V.rows = el('ul', { class: 'pb-rows', 'aria-label': T('others') }); V.units = new Map(); V.order = '';
    host.root.replaceChildren(el('div', { class: 'pb-head' }, V.title, V.pages, V.space), V.main, V.none, V.rows, V.note);
  }
  const hide = (n, v) => { if (n.hidden !== v) n.hidden = v; };
  const title = () => { const s = S(); return B.doc && !host.remote() && s.project && s.project.id === B.pid ? Logic.title(B.doc, B.plays, s.mode) : null; };
  let said = null;                                         // (the title over Live's picture: app.js asks for it)
  function draw() {
    const s = S(), doc = B.doc, now = title();
    if (now !== said) { said = now; if (host.titled) host.titled(); }
    const have = !!doc && !host.remote() && !!s.project && s.project.id === B.pid && (arr(doc.lists).length > 0 || arr(doc.pages).length > 0 || arr(B.plays).some((p) => p.key !== 'look'));
    hide(host.root, !have);
    if (!have) return;
    const pageId = B.page || (arr(doc.pages)[0] || {}).id || '';
    if (B.seenAt !== pageId) { B.seenAt = pageId; B.seen = []; }
    const D = Logic.rows(doc, B.plays, B.page, B.seen), m = Logic.main(D.rows, B.last, B.plays);
    B.last = m && m.key;
    hide(V.pages, !D.page);
    if (D.page) { say(V.pageName, D.page.name); V.pageName.title = D.page.name; say(V.pageN, T('page', { n: D.at, m: D.pages.length })); for (const b of V.pages.querySelectorAll('button')) b.disabled = D.pages.length < 2; }
    attr(V.space, 'aria-pressed', String(spaceOn()));
    const why = s.mode === 'off' ? 'lights_off' : s.night && s.night.active ? 'night' : s.mode === 'show' ? 'show' : s.mode === 'recording' ? 'recording' : null;
    hide(V.note, !why); if (why) say(V.note, T(why));
    hide(V.main, !m); hide(V.none, !!m); hide(V.rows, D.rows.length < 2);
    if (m) fill(V.big, m, true);
    const order = JSON.stringify(D.rows.map((r) => r.key));
    for (const r of D.rows) { if (!V.units.has(r.key)) V.units.set(r.key, unit(false)); fill(V.units.get(r.key), r, r === m); }
    if (order !== V.order) { V.order = order; for (const k of [...V.units.keys()]) if (!D.rows.some((r) => r.key === k)) V.units.delete(k); V.rows.replaceChildren(...D.rows.map((r) => V.units.get(r.key).el)); }
    levels();
  }
  const k01 = (v, d) => (v == null ? d : v);
  function levels() {
    for (const u of [V.big, ...V.units.values()]) {
      if (!u.r) continue;
      const k = u.r.key, d = held(k), v = d ? d.v : k in B.levels ? B.levels[k] : u.r.on ? u.r.level : 1, at = pct(v);
      if (!(d && d.i === u.i) && u.i.value !== String(at)) u.i.value = String(at);
      say(u.out, at + ' %'); u.i.classList.toggle('is-idle', !u.r.on); u.out.classList.toggle('is-idle', !u.r.on);
      // its fader on a controller stands somewhere else, and does nothing until it gets there
      const x = u.r.on && u.r.slot != null ? B.waits[u.r.slot] : null, w = x == null ? '' : T('wait', { x: pct(x), n: at });
      if (u.wait) { say(u.wait, w); hide(u.wait, !w || !V.rows.hidden); } else { say(u.cue, w ? T('wait_r', { n: at }) + ' · ' + u.st : u.st); u.cue.title = w ? w + ' ' + u.st : u.st; u.cue.classList.toggle('is-wait', !!w); }
    }
  }
  async function read() {
    const s = S(), pg = s.programmer, pid = s.project && s.project.id;
    if (!pid || !pg || host.remote()) { B.doc = null; B.ver = null; draw(); return; }
    if (pid !== B.pid) Object.assign(B, { pid, doc: null, ver: null, last: null, seen: [], plays: null, page: null, levels: {}, waits: {}, drag: {}, more: {} });
    B.plays = pg.plays || []; if (pg.page) B.page = pg.page;
    const ver = pid + ' ' + pg.looks;
    if (ver === B.ver || B.reading) { draw(); return; }
    B.reading = true;
    let ok = false;                                          // (also when the project changed meanwhile: then the new one's is still to be read)
    try { const doc = await call('GET', '/looks'); if (pid === B.pid) { B.doc = doc; B.ver = ver; } ok = true; } catch (e) { /* (the next state tries again) */ }
    B.reading = false;
    draw();
    const now = S().programmer; if (ok && now && B.pid + ' ' + now.looks !== B.ver) read();
  }
  // Space, when it is switched on: GO, whatever button has the focus (Enter still presses that one)
  function spaceIsGo(e) {
    if (e.key !== ' ' || e.ctrlKey || e.altKey || e.metaKey || !host || host.root.hidden || !host.root.offsetParent || !spaceOn()) return false;
    const t = e.target;
    return !document.querySelector('dialog[open], .cp-back') && !(t && t.closest && t.closest('input:not([type="range"]), textarea, select, summary, [contenteditable], #assistant, [role="menu"]'));
  }
  function onKey(e) {
    if (e.defaultPrevented || !spaceIsGo(e)) return;
    e.preventDefault();
    if (e.type === 'keydown' && !e.repeat && !V.main.hidden) V.big.go.click();
  }

  // ---------------------------------------------------------------- the Programmer's tab
  const ED = { sel: null, page: null, line: Promise.resolve() };
  function editor(c) {
    const E = ED, Q = {};                                    // (the chosen list and page outlive a change of language)
    E.sig = {}; E.drag = null; E.down = false; E.typing = null;
    const lists = () => arr((c.looks() || {}).lists), looks = () => arr((c.looks() || {}).looks), pages = () => arr((c.looks() || {}).pages);
    const cur = () => lists().find((x) => x.id === E.sel) || lists()[0] || null, page = () => pages().find((x) => x.id === E.page) || pages()[0] || null;
    const lookName = (id) => (looks().find((l) => l.id === id) || {}).name || '?', cueName = (q) => q.name || lookName(q.look);
    // one change after another, each made to the list as it is when its turn comes: nothing is dropped because the last one is being
    // saved. What couldn't be saved leaves the page again
    const queue = (fn) => (E.line = E.line.then(async () => {
      for (let i = 0; i < 200 && !c.idle(); i++) await new Promise((r) => setTimeout(r, 25));
      const ok = await c.act(fn);
      if (!ok) { E.sig = {}; c.changed(); }
      return ok;
    }));
    const save = (kind, body) => queue(async () => { const r = await c.req('POST', '/' + kind, body); c.setLooks(r); if (kind === 'lists') E.sel = r.id; else E.page = r.id; });
    const edit = (kind, id, fn) => queue(async () => {
      const x = (kind === 'lists' ? lists() : pages()).find((y) => y.id === id), more = x && fn(x);
      if (more) c.setLooks(await c.req('POST', '/' + kind, Object.assign({ id, rev: x.rev }, more)));
    });
    const cues = (x, fn) => edit('lists', x.id, (now) => { const list = fn(now.cues.slice()); return list && { cues: list }; });
    const bare = (q) => Object.fromEntries(Object.entries(q).filter((e) => e[1] != null));
    const change = (x, q, more) => cues(x, (list) => list.map((z) => (z.id === q.id ? bare(Object.assign({}, z, more)) : z)));
    const named = (title, go, value, fn) => c.askName(title, go, value, async (n) => { c.wrote(); c.setLooks(await fn(n)); c.wrote(); });
    async function add(kind) {
      let id = null;
      await named(T(kind === 'lists' ? 'new_list_t' : 'new_page_t'), T('create'), '', async (name) => { const r = await c.req('POST', '/' + kind, { name }); id = r.id; return r; });
      if (id) { if (kind === 'lists') E.sel = id; else E.page = id; c.changed(); }
    }
    const rename = (kind, x) => named(T('rename_t', { name: x.name }), T('save'), x.name, (name) => c.req('POST', '/' + kind, { id: x.id, rev: x.rev, name }));
    async function remove(kind, x) {
      if (kind === 'lists' && c.lit() && arr((c.state() || {}).plays).some((p) => p.list === x.id)) { c.toast(T('del_on', { name: x.name }), true); return; }
      if (!await c.ask({ title: T('del_t', { name: x.name }), text: T(kind === 'lists' ? 'del_list' : 'del_page'), go: T('del_go'), danger: true })) return;
      queue(async () => c.setLooks(await c.req('DELETE', '/' + kind + '/' + encodeURIComponent(x.id) + '?rev=' + encodeURIComponent(x.rev))));
    }
    function addCue(x, look) {
      let n = 0;
      return cues(x, (list) => { n = list.length + 1; return list.concat([{ look }]); }).then((ok) => { if (ok) c.announce(T('added', { name: lookName(look), n })); return ok; });
    }
    function move(x, q, to) {                                // to: in front of the cue that is there now
      let n = 0;
      cues(x, (list) => {
        const i = list.findIndex((z) => z.id === q.id);
        if (i < 0 || to < 0 || to > list.length || to === i || to === i + 1) return null;
        n = to > i ? to : to + 1;
        return Logic.moved(list, i, to);
      }).then((ok) => { if (!ok || !n) return; c.announce(T('cue_moved', { n })); setTimeout(() => { const b = Q.cues.querySelector('[data-k="cue-' + q.id + '"]'); if (b) b.focus(); }, 30); });
    }
    const mark = () => el('span', { class: 'pb-dot', 'aria-hidden': 'true' });
    const goTo = (x, q) => { if (!c.lit()) { c.toast(T('only_lit'), true); return; } queue(async () => { await c.req('POST', '/playback/go', { list: x.id, to: q.id }); }); };
    Q.lists = el('ul', { class: 'pg-plist' }); Q.cues = el('ol', { class: 'pg-plist pb-cues' }); Q.slots = el('div', { class: 'pb-slots' });
    Q.cueH = el('h2', { class: 'pg-h' }); Q.cueTools = el('div', { class: 'pb-tools' }); Q.pageTools = el('div', { class: 'pb-tools' });
    const col = (cls, label, head, ...body) => el('div', { class: 'pg-col ' + cls, role: 'group', 'aria-label': label }, el('div', { class: 'pg-colhead' }, head), ...body);
    const root = el('section', { class: 'pb-edit', 'aria-label': T('tab_lists') },
      col('pb-c1', T('lists'), [el('h2', { class: 'pg-h', text: T('lists') }), el('button', { type: 'button', class: 'btn btn-small', text: T('new_list'), 'data-k': 'newlist', 'data-help': 'playback.new_list', onclick: () => add('lists') })], Q.lists),
      col('pb-c2', T('cues'), [Q.cueH, Q.cueTools], Q.cues),
      col('pb-c3', T('pages'), [el('h2', { class: 'pg-h', text: T('pages'), 'data-help': 'playback.pages' }), Q.pageTools], Q.slots));
    // now and next: a cell for each light, as full as it is bright. In the line of the tabs, so the cues keep their room
    const strip = (k) => { const s = { k, box: el('div', { class: 'pb-cells', role: 'img', 'data-help': 'playback.cells_' + k }), said: el('span', { class: 'pb-cellnote pb-split' }, el('span'), el('span')), els: [], sig: '' }; s.el = el('div', { class: 'pb-cellrow' }, el('span', { class: 'pb-celltag', text: T(k === 'now' ? 'now' : 'nxt') }), s.box, s.said); return s; };
    Q.now = strip('now'); Q.next = strip('next');
    const cells = el('div', { class: 'pb-now', hidden: true }, Q.now.el, Q.next.el);
    const shownAs = (color) => { const d = Logic.drawn(color); return pct(d.level) ? T('lit', { c: c.colour(d.hue), n: pct(d.level) }) : T('dark'); };
    function paint(s, colors, marks, before, note) {
      const w = s.el.clientWidth, room = window.innerWidth < 900 ? w - 50 : w - (window.innerWidth < 1200 ? 190 : 250);        // (beside the tag, and the note on a wide screen)
      const all = c.lights(), sig = JSON.stringify([colors, marks, before, note, all.length, lang(), room]);
      if (sig === s.sig) return;
      s.sig = sig;
      while (s.els.length < all.length) { const f = el('i'), e = el('span', { class: 'pb-cell' }, f); s.els.push([e, f]); s.box.append(e); }
      while (s.els.length > all.length) s.els.pop()[0].remove();
      const cols = Logic.columns(all.length, room); s.box.style.setProperty('--n', String(cols)); s.box.classList.toggle('is-many', cols < all.length); cells.classList.toggle('is-many', cols < all.length);
      const names = all.map(c.nameOf), first = new Set();
      all.forEach((l, i) => {
        const [e, f] = s.els[i], d = Logic.drawn(colors ? colors[i] : null), m = marks[l.mac] && !first.has(l.mac) ? (typeof marks[l.mac] === 'string' ? marks[l.mac] : marks[l.mac][2] ? 'there' : 'way') : '';
        first.add(l.mac);
        f.style.height = pct(d.level) ? Math.max(15, pct(d.level)) + '%' : '0'; f.style.background = d.hue || 'none';
        attr(e, 'data-ahead', m);
        attr(e, 'title', colors ? T('cell', { name: names[i], what: shownAs(colors[i]) }) + (m ? ', ' + T(m + '_l') : '') : names[i]);
      });
      const said = (list) => (list.length > 3 ? T('of_n', { n: list.length }) : list.join(', '));
      attr(s.box, 'aria-label', colors ? T('cells_' + s.k, Object.assign({ all: Logic.alike(colors, names, c.colour).map((g) => said(g.names) + ': ' + (g.color === null ? T(g.names.length > 1 ? 'darks' : 'dark') : T('lit', { c: g.color, n: g.from === g.to ? g.to : g.from + '–' + g.to }))).join('; ') }, before)) : T('cells_end'));
      two(s.said, note[0], note[1]); attr(s.said, 'title', note[2]);
    }
    function drawNow() {
      const x = cur(), all = c.lights(), show = c.lit() && !!x && all.length > 0;
      hide(cells, !show);
      if (!show) return;
      const at = arr((c.state() || {}).plays).find((p) => p.list === x.id), n = at ? x.cues.findIndex((q) => q.id === at.cue) : -1;
      const strips = c.strips(), nxt = E.next && E.next.list === x.id && E.next.strips && E.next.strips.length === all.length ? E.next : null;
      const off = window.OffLimits ? arr(window.OffLimits.dark()) : [], turn = Object.keys(E.ahead || {}).filter((k) => E.ahead[k][2] === null);
      const is = Object.assign(Object.fromEntries(turn.map((k) => [k, 'turn'])), Object.fromEntries(off.map((k) => [k, 'off']))), first = [turn.length ? T('turn', { n: turn.length }) : '', off.length ? T('off_n', { n: off.length }) : ''].filter(Boolean).join(', ');
      paint(Q.now, all.map((l, i) => Logic.cell(is[l.mac] === 'off' ? '' : strips[i])), is, {}, [n >= 0 ? (n + 1) + '. ' + cueName(x.cues[n]) : T('off'), first, [n >= 0 ? cueName(x.cues[n]) : '', first].filter(Boolean).join(' · ')]);
      const to = nxt ? x.cues.findIndex((q) => q.id === nxt.cue) : -1, marks = Object.fromEntries(Object.entries(E.ahead || {}).filter((m) => m[1][0] === x.id));
      const by = (there) => all.filter((l, i) => marks[l.mac] && marks[l.mac][2] === there && all.findIndex((o) => o.mac === l.mac) === i).map(c.nameOf), way = by(false), there = by(true);
      const heads = [way.length ? (way.length === 1 ? T('way_1') : T('way', { n: way.length })) : '', there.length ? T('there', { n: there.length }) : ''].filter(Boolean).join(', ');
      const what = to >= 0 ? (to + 1) + '. ' + cueName(x.cues[to]) : E.next && E.next.list === x.id ? T(x.cues.length ? 'next_none' : 'next_empty') : '';
      paint(Q.next, nxt && nxt.strips, marks, { n: to + 1, name: to >= 0 ? cueName(x.cues[to]) : '' }, [what, what ? heads : '', [what && what + '.', way.length ? T('heads_way', { names: way.join(', ') }) : '', there.length ? T('heads_there', { names: there.join(', ') }) : ''].filter(Boolean).join(' ')]);
    }
    // what the next GO shows: read again when something here changes, and every 2 s for what plays under it
    async function readNext() {
      const x = cur();
      if (E.asking || !x || !c.lit() || cells.hidden && E.next || document.hidden) return;
      const p = c.state() || {}, key = JSON.stringify([x.id, x.rev, p.looks, arr(p.plays).map((y) => [y.key, y.cue, y.level]), c.lights().length]);
      if (key === E.nextKey && performance.now() - (E.nextAt || 0) < 2000) return;
      E.asking = true; E.nextKey = key; E.nextAt = performance.now();
      try { const got = await c.req('GET', '/lists/' + encodeURIComponent(x.id) + '/next'); E.next = Object.assign({ list: x.id }, got); } catch (e) { E.next = null; }
      E.asking = false;
      if (root.isConnected && !root.hidden) drawNow();
    }
    function live() {
      const t = performance.now();
      if (root.hidden || t - (E.cellsAt || 0) < 190) return;
      E.cellsAt = t; drawNow(); readNext();
    }
    // (from the first key until it is given: by Enter, by leaving the field, or taken back with Escape)
    const typed = () => { if (E.typing) setTimeout(() => { E.typing = null; c.changed(); }, 0); };
    Q.cues.addEventListener('input', (e) => { E.typing = e.target; });
    Q.cues.addEventListener('change', typed);
    Q.cues.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'Escape') typed(); });
    // (nothing is replaced between a press and its click)
    root.addEventListener('pointerdown', () => {
      E.down = true;
      const up = () => { for (const k of ['pointerup', 'pointercancel', 'dragend']) document.removeEventListener(k, up, true); setTimeout(() => { E.down = false; c.changed(); }, 0); };
      for (const k of ['pointerup', 'pointercancel', 'dragend']) document.addEventListener(k, up, true);
    });
    Q.cues.addEventListener('focusout', typed);
    function row(x, sel, on) {
      const items = () => [{ text: T('rename'), run: () => rename('lists', x) }, { text: T('copy'), run: () => save('lists', { name: T('copy_of', { name: x.name }).slice(0, 60), mix: x.mix, loop: x.loop, ahead: !!x.ahead, cues: x.cues.map((q) => Object.assign({}, q, { id: null })) }) }, { text: T('del'), danger: true, run: () => remove('lists', x) }];
      return el('li', { class: on ? 'is-playing' : null }, el('button', { type: 'button', class: 'pg-pick', 'data-k': 'l-' + x.id, 'aria-pressed': String(sel), title: x.name, onclick: () => { E.sel = x.id; c.changed(); } }, on ? mark() : null, el('span', { class: 'pg-pname', text: x.name }), el('span', { class: 'pg-pnote', text: on ? T('is_on') : x.cues.length === 1 ? T('one_cue') : T('n_cues', { n: x.cues.length }) })), c.more(x.id, T('menu', { name: x.name }), items));
    }
    function cueRow(x, q, i) {
      const n = i + 1, f = c.numField({ label: T('fade_l', { n }), k: 'cf-' + q.id, min: 0, max: 60, bad: T('bad_fade'), help: 'playback.fade', empty: true, set: (v) => change(x, q, { fade: v }) });
      const look = looks().find((l) => l.id === q.look);
      f.put(q.fade != null ? num(q.fade) : '', look ? num(look.fade) : '');
      const a = c.numField({ label: T('after_l', { n }), k: 'ca-' + q.id, min: 0, max: 3600, bad: T('bad_after'), help: 'playback.after', empty: true, set: (v) => change(x, q, { after: v }) });
      a.put(q.after == null ? '' : num(q.after), '–');
      const items = (b) => [{ text: T('change'), run: () => c.openMenu(b, looks().map((l) => ({ text: l.name, on: l.id === q.look, run: () => change(x, q, { look: l.id }) }))) }, { text: T('name_cue'), run: () => named(T('name_cue_t', { n }), T('save'), cueName(q), (name) => { const now = lists().find((y) => y.id === x.id) || x; return c.req('POST', '/lists', { id: now.id, rev: now.rev, cues: now.cues.map((z) => (z.id === q.id ? Object.assign({}, z, { name }) : z)) }); }) },
        ...(q.name ? [{ text: T('no_name'), run: () => change(x, q, { name: null }) }] : []),
        { text: T('copy'), run: () => cues(x, (list) => list.flatMap((z) => (z.id === q.id ? [z, Object.assign({}, z, { id: null })] : [z]))) }, ...(i ? [{ text: T('up'), run: () => move(x, q, i - 1) }] : []), ...(n < x.cues.length ? [{ text: T('down'), run: () => move(x, q, i + 2) }] : []), { text: T('take_out'), danger: true, run: () => cues(x, (list) => list.filter((z) => z.id !== q.id)) }];
      const li = el('li', { class: 'pb-cuerow', draggable: 'true', 'data-cue': q.id },
        el('button', { type: 'button', class: 'icon-only icon-small', 'data-k': 'cue-' + q.id, 'data-help': 'playback.here', 'aria-label': T('here', { n, name: cueName(q) }), 'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown', onclick: () => goTo(x, q) }, icon('play')),
        el('span', { class: 'pg-pick pb-cuename', title: cueName(q) }, el('span', { class: 'pb-n', text: String(n) }), mark(), el('span', { class: 'pg-pname', text: cueName(q) }), q.name ? el('span', { class: 'pg-pnote', text: lookName(q.look) }) : null),
        el('label', { class: 'pb-t' }, el('span', { text: T('fade') }), f, el('span', { class: 'pg-unit', text: T('sec') })), el('label', { class: 'pb-t' }, el('span', { text: T('after') }), a, el('span', { class: 'pg-unit', text: T('sec') })), c.more(q.id, T('menu_cue', { n }), items));
      li.addEventListener('keydown', (e) => { if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); move(x, q, e.key === 'ArrowUp' ? i - 1 : i + 2); } });
      li.addEventListener('dragstart', (e) => { if (e.target.closest && e.target.closest('input')) { e.preventDefault(); return; } E.drag = q; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', cueName(q)); li.classList.add('is-dragging'); });
      li.addEventListener('dragend', () => { E.drag = null; li.classList.remove('is-dragging'); for (const o of Q.cues.children) o.classList.remove('is-before', 'is-after'); });
      const after = (e) => { const r = li.getBoundingClientRect(); return e.clientY > r.top + r.height / 2; };
      li.addEventListener('dragover', (e) => { if (E.drag == null) return; e.preventDefault(); const d = after(e); li.classList.toggle('is-after', d); li.classList.toggle('is-before', !d); });
      li.addEventListener('dragleave', () => li.classList.remove('is-before', 'is-after'));
      li.addEventListener('drop', (e) => { if (E.drag == null) return; e.preventDefault(); const from = E.drag; E.drag = null; move(x, from, i + (after(e) ? 1 : 0)); });
      return li;
    }
    // (a time that is being typed, or a cue being dragged, isn't swept away by what somebody else does: a save says so instead)
    function once(k, value, box, fn) { const sig = JSON.stringify([value, lang()]); if (E.sig[k] === sig || E.down || (k === 'cues' && (E.drag != null || (E.typing && E.typing === document.activeElement)))) return; E.sig[k] = sig; c.keepFocus(box, fn); }
    function render() {
      const x = cur(), pg = page(), plays = c.lit() ? arr((c.state() || {}).plays) : [], on = (id) => plays.some((p) => p.list === id), at = x && plays.find((p) => p.list === x.id);
      once('lists', [lists().map((y) => [y.id, y.name, y.cues.length, y.rev, on(y.id)]), x && x.id], Q.lists, () => Q.lists.replaceChildren(...(lists().length ? lists().map((y) => row(y, y === x, on(y.id))) : [el('li', { class: 'empty', text: T('no_lists') })])));
      once('cues', [x, looks().map((l) => [l.id, l.name, l.fade])], Q.cues.parentNode, () => {
        Q.cueH.textContent = x ? T('cues_of', { name: x.name }) : T('cues'); Q.cueH.title = x ? x.name : '';
        const mix = el('select', { class: 'pb-sel', 'aria-label': T('mix'), 'data-k': 'mix', 'data-help': 'playback.mix' }, ['latest', 'highest'].map((m) => el('option', { value: m, text: T('mix_' + m) })));
        if (x) { mix.value = x.mix; mix.addEventListener('change', () => edit('lists', x.id, () => ({ mix: mix.value }))); }
        const loop = el('button', { type: 'button', class: 'btn btn-toggle btn-small', 'data-k': 'loop', 'data-help': 'playback.loop', 'aria-pressed': String(!!(x && x.loop)), text: T('loop'), onclick: () => edit('lists', x.id, (now) => ({ loop: !now.loop })) });
        const ahead = el('button', { type: 'button', class: 'btn btn-toggle btn-small', 'data-k': 'ahead', 'data-help': 'playback.ahead', 'aria-pressed': String(!!(x && x.ahead)), text: T('ahead'), onclick: () => edit('lists', x.id, (now) => ({ ahead: !now.ahead })) });
        const addB = el('button', { type: 'button', class: 'btn btn-small', 'data-k': 'addcue', 'data-help': 'playback.add_cue', 'aria-haspopup': 'menu', 'aria-expanded': 'false', text: T('add_cue'), onclick: () => c.openMenu(addB, looks().map((l) => ({ text: l.name, run: () => addCue(cur(), l.id) }))) });
        Q.cueTools.replaceChildren(...(x ? [ahead, loop, mix] : []));
        Q.cues.replaceChildren(...(x && x.cues.length ? [el('li', { class: 'pb-cuehead', 'aria-hidden': 'true' }, el('span', { text: T('fade') }), el('span', { text: T('after') }))] : []), ...(x && x.cues.length ? x.cues.map((q, i) => cueRow(x, q, i)) : [el('li', { class: 'empty', text: T(!x ? 'make_first' : looks().length ? 'no_cue' : 'no_looks') })]), ...(x && looks().length ? [el('li', { class: 'pb-addrow' }, addB)] : []));
      });
      for (const li of Q.cues.querySelectorAll('[data-cue]')) { const now = !!at && at.cue === li.getAttribute('data-cue'); li.classList.toggle('is-playing', now); if (now) li.setAttribute('aria-current', 'true'); else li.removeAttribute('aria-current'); }
      once('pages', [pages(), pg && pg.id, lists().map((y) => [y.id, y.name]), looks().map((l) => [l.id, l.name])], Q.slots.parentNode, () => {
        const s = el('select', { class: 'pb-sel', 'aria-label': T('page_pick'), 'data-k': 'page' }, pages().map((y) => el('option', { value: y.id, text: y.name })));
        if (pg) s.value = pg.id;
        s.addEventListener('change', () => { E.page = s.value; c.changed(); });
        Q.pageTools.replaceChildren(...[pages().length > 1 ? s : pg ? el('strong', { class: 'pb-one', text: pg.name }) : null, pg ? null : el('button', { type: 'button', class: 'btn btn-small', 'data-k': 'newpage', text: T('new_page'), 'data-help': 'playback.new_page', onclick: () => add('pages') }), pg ? c.more(pg.id, T('menu', { name: pg.name }), () => [{ text: T('new_page_m'), run: () => add('pages') }, { text: T('rename'), run: () => rename('pages', pg) }, { text: T('del'), danger: true, run: () => remove('pages', pg) }]) : null].filter(Boolean));
        Q.slots.replaceChildren(...(pg ? pg.slots.map((w, i) => {
          const o = el('select', { class: 'pb-sel', 'data-k': 'slot-' + i, 'data-help': 'playback.slot' }, el('option', { value: '', text: T('nothing') }), lists().length ? el('optgroup', { label: T('g_lists') }, lists().map((y) => el('option', { value: 'q:' + y.id, text: y.name }))) : null, looks().length ? el('optgroup', { label: T('g_looks') }, looks().map((y) => el('option', { value: 'l:' + y.id, text: y.name }))) : null);
          o.value = w ? Logic.keyOf(w) : '';
          o.addEventListener('change', () => edit('pages', pg.id, (now) => ({ slots: now.slots.map((z, j) => (j === i ? Logic.whatOf(o.value) : z)) })));
          return el('label', { class: 'pb-slotrow' }, el('span', { text: T('slot', { n: i + 1 }) }), o);
        }) : [el('p', { class: 'empty', text: T('no_pages') })]), el('a', { class: 'pb-link', href: '#inputs', text: T('ctl') }));
      });
      drawNow(); readNext();
    }
    return { root, cells, live, ahead: (m) => { E.ahead = m; }, render, addLook: (id) => addCue(cur(), id), current: cur };
  }

  window.Playback = {
    T, editor, title: () => (host ? title() : null),
    init(h) { host = h; build(); document.addEventListener('keydown', onKey); document.addEventListener('keyup', onKey); read(); },
    onState() { if (host) read(); },
    onLive(m) {
      if (!host) return;
      const w = (m.controls && m.controls.waiting_slots) || {}, same = JSON.stringify(w) === JSON.stringify(B.waits);
      if (m.playback) B.levels = m.playback;
      if (m.ahead) { B.ahead = m.ahead; if (V.big && V.big.r && !host.root.hidden) fill(V.big, V.big.r, true); }
      // (said once, when it starts to wait: where it stands changes all the time)
      const fresh = host.root.hidden ? [] : Object.keys(w).filter((k) => !(k in B.waits));
      B.waits = w;
      for (const u of V.units.values()) if (u.r && u.r.on && fresh.includes(String(u.r.slot))) host.announce(u.r.name + ': ' + T('wait_r', { n: pct(k01(B.levels[u.r.key], u.r.level)) }));
      if ((m.playback || !same) && !host.root.hidden) levels();
    },
    setLang() { if (host) { build(); draw(); } },
  };
})();
