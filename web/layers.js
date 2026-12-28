/* Lightshaders – Live's layers (layers.py, docs/timeline.md "Layers"): effects of the library on groups of the project
   on the lights, on top of whatever Live plays. The list is drawn top layer first (it covers the ones below it); the
   server keeps it bottom first.
   Layers.init(host) once, host = { lang(), toast(msg, isError), state() -> S (S.layers: GET /api/layers' shape),
   remote(), write(method, path, body) -> Promise(state | null), go(view, sub) }.
   Layers.onState() after every state, Layers.onLive(m) with each live message, Layers.available() and
   Layers.playOnGroup(fx, button) for the Library's "Play on a group…". */
'use strict';

(() => {
  const STR = {
    en: {
      layers: 'Layers', hint: 'Effects on groups, on top of what plays. A layer covers the ones below it in proportion to its level.',
      add: 'Add a layer', full: 'At most {n} layers', group: 'Group', effect: 'Effect', level: 'Level', level_of: 'Level of {name}',
      on_of: '{name} on', up: 'Move {name} up', down: 'Move {name} down', remove: 'Remove {name}',
      drag: 'Drag to change the order', row: '{fx} on {group}', top: 'top', bottom: 'bottom',
      missing_group: 'Its group was deleted: this layer shows nothing.', missing_effect: 'Its effect was deleted: this layer shows nothing.',
      missing_both: 'Its group and its effect were deleted: this layer shows nothing.',
      gone_group: 'Deleted group', gone_effect: 'Deleted effect',
      paused_show: 'Paused while the show plays: its tracks decide. The layers come back when it stops.',
      paused_recording: 'Paused while a recording plays: it is played as it was made. The layers come back when it stops.',
      paused_off: 'The lights are off.', paused_wled: 'WLED shows its own look, so no layers are drawn.',
      paused_night: 'Night is on: the layers are dark with the rest of the lights.',
      slow: 'The lights run at {n} frames per second instead of 40. Fewer or lighter layers bring the rate back up.',
      remote: 'Layers can only be changed from the same network as Lightshaders.', error: 'A layer failed: {msg}',
      empty: 'No layers yet.',
      og_yours: 'Yours', og_builtin: 'Built in', og_live: 'Live data',
      play_group: 'Play on a group…', play_group_of: 'Play {name} on a group', pick: 'Play {name} on', close: 'Close',
      added: '{fx} plays on {group} as a layer.',
    },
    sv: {
      layers: 'Lager', hint: 'Effekter på grupper, ovanpå det som spelas. Ett lager täcker de under det i proportion till sin nivå.',
      add: 'Lägg till ett lager', full: 'Högst {n} lager', group: 'Grupp', effect: 'Effekt', level: 'Nivå', level_of: 'Nivå för {name}',
      on_of: '{name} på', up: 'Flytta upp {name}', down: 'Flytta ned {name}', remove: 'Ta bort {name}',
      drag: 'Dra för att ändra ordningen', row: '{fx} på {group}', top: 'överst', bottom: 'underst',
      missing_group: 'Dess grupp är borttagen: lagret visar ingenting.', missing_effect: 'Dess effekt är borttagen: lagret visar ingenting.',
      missing_both: 'Dess grupp och dess effekt är borttagna: lagret visar ingenting.',
      gone_group: 'Borttagen grupp', gone_effect: 'Borttagen effekt',
      paused_show: 'Pausade medan showen spelas: dess spår bestämmer. Lagren kommer tillbaka när den slutar.',
      paused_recording: 'Pausade medan en inspelning spelas: den spelas som den gjordes. Lagren kommer tillbaka när den slutar.',
      paused_off: 'Lamporna är avstängda.', paused_wled: 'WLED visar sitt eget utseende, så inga lager ritas.',
      paused_night: 'Natt är på: lagren är mörka som resten av lamporna.',
      slow: 'Lamporna går i {n} bilder per sekund i stället för 40. Färre eller lättare lager höjer takten igen.',
      remote: 'Lager kan bara ändras från samma nätverk som Lightshaders.', error: 'Ett lager fungerar inte: {msg}',
      empty: 'Inga lager än.',
      og_yours: 'Dina', og_builtin: 'Inbyggda', og_live: 'Livedata',
      play_group: 'Spela på en grupp…', play_group_of: 'Spela {name} på en grupp', pick: 'Spela {name} på', close: 'Stäng',
      added: '{fx} spelas på {group} som ett lager.',
    },
  };

  let host = null;
  // pending: the list (bottom first) as the last edit left it, until the server has answered every PUT; later edits
  // build on it, so quick edits never undo each other. queued: the next body to send (one PUT at a time).
  const L = { sig: null, sliding: false, timer: 0, dragId: null, pop: null, error: null, pending: null, queued: null, sending: false, fps: null };
  const T = (k, vars) => {
    const tb = STR[host ? host.lang() : 'en'] || STR.en;
    let s = tb[k] != null ? tb[k] : (STR.en[k] != null ? STR.en[k] : k);
    if (vars) s = s.replace(/\{(\w+)\}/g, (m, key) => (vars[key] != null ? String(vars[key]) : m));
    return s;
  };
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const arr = (v) => (Array.isArray(v) ? v : []);
  const str = (v) => (typeof v === 'string' ? v : '');
  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k === 'style') e.style.cssText = v;
      else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : String(v));
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid);
    return e;
  }
  const svg = (id) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('class', 'ic'); s.setAttribute('aria-hidden', 'true');
    const u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    u.setAttribute('href', '#' + id); s.append(u);
    return s;
  };

  // ---------------------------------------------------------------- the server's state, checked
  function state() {
    const S = host && host.state();
    const raw = S && isObj(S.layers) ? S.layers : null;
    if (!raw) return null;
    const groups = arr(raw.groups).filter(isObj).map((g) => ({ id: str(g.id), name: str(g.name) || str(g.id), color: /^#[0-9a-f]{6}$/i.test(str(g.color)) ? g.color : '#888888' }))   // colour-ok: a group's colour (light)
      .filter((g) => g.id);
    const items = arr(raw.items).filter(isObj).map((x) => ({
      id: str(x.id), group: str(x.group), fx: str(x.fx), level: typeof x.level === 'number' && isFinite(x.level) ? Math.min(1, Math.max(0, x.level)) : 1,
      on: x.on !== false, name: str(x.name), missing: ['group', 'effect', 'both'].includes(x.missing) ? x.missing : null,
    })).filter((x) => x.id);
    const max = typeof raw.max === 'number' && raw.max > 0 ? Math.min(32, raw.max) : 8;
    const paused = ['show', 'recording', 'off', 'wled', 'night'].includes(raw.paused) ? raw.paused : null;
    const project = str(raw.project);
    let shown = items;
    if (L.pending && L.pending.project === project) {         // edits not answered yet: shown as they will be
      const by = new Map(items.map((x) => [x.id, x]));
      shown = L.pending.items.map((x) => {
        const was = by.get(x.id), same = was && was.group === x.group && was.fx === x.fx;
        return { ...x, name: same ? was.name : '', missing: same ? was.missing : null };
      });
    } else if (L.pending) L.pending = null;                   // (another project on the lights)
    return { project, groups, items: shown, max, paused };
  }
  const fxList = () => { const S = host.state(); return S && Array.isArray(S.fx) ? S.fx : []; };
  const plain = (x) => ({ id: x.id, group: x.group, fx: x.fx, level: Math.round(x.level * 1000) / 1000, on: x.on });

  function available() {
    const st = host ? state() : null;
    return !!(st && st.groups.length && !host.remote());
  }

  // ---------------------------------------------------------------- writing (the whole list, bottom first)
  const newId = () => {
    const b = new Uint8Array(3);
    crypto.getRandomValues(b);
    return 'l-' + Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  };
  function save(items) {
    const st = state();
    if (!st) return Promise.resolve(null);
    const taken = new Set(items.map((x) => x.id).filter(Boolean));
    items = items.map((x) => {                                // ids made here: a later edit can name the new layer
      if (x.id) return x;
      let id = newId();
      while (taken.has(id)) id = newId();
      taken.add(id);
      return { ...x, id };
    });
    L.pending = { project: st.project, items: items.map(plain) };
    L.queued = { project: st.project, layers: L.pending.items };
    L.sig = null;
    render();
    return flush();
  }
  async function flush() {
    if (L.sending || !L.queued) return null;
    const body = L.queued;
    L.queued = null;
    L.sending = true;
    let res = null;
    try { res = await host.write('PUT', '/api/layers', body); } finally { L.sending = false; }
    if (!res) L.queued = null;                                // refused (the toast says why): back to the server's list
    if (L.queued) return flush();
    L.pending = null;
    L.sig = null;                                             // drawn again from what the server has now
    render();
    return res;
  }
  function current() { const st = state(); return st ? st.items.map((x) => ({ ...x })) : []; }

  function change(id, patch) {
    const items = current();
    const it = items.find((x) => x.id === id);
    if (!it) return;
    Object.assign(it, patch);
    save(items);
  }
  function move(id, by) {                           // by: +1 up (towards the top = later in the list), -1 down
    const items = current();
    const i = items.findIndex((x) => x.id === id), j = i + by;
    if (i < 0 || j < 0 || j >= items.length) return;
    [items[i], items[j]] = [items[j], items[i]];
    L.focus = { id, what: by > 0 ? 'up' : 'down' };
    save(items);
  }
  function remove(id) {
    L.focus = { what: 'add' };
    save(current().filter((x) => x.id !== id));
  }
  function defaultFx() {
    const S = host.state(), list = fxList();
    const now = S && S.fx_now && list.find((f) => f.id === S.fx_now);
    return (now || list.find((f) => f.id === 'glow') || list[0] || {}).id || 'glow';
  }
  function add(group, fx) {
    const st = state();
    if (!st || !st.groups.length) return Promise.resolve(null);
    const items = current();
    if (items.length >= st.max) { host.toast(T('full', { n: st.max }), true); return Promise.resolve(null); }
    const used = new Set(items.map((x) => x.group));         // a group without a layer yet, if there is one
    const free = st.groups.find((g) => !used.has(g.id)) || st.groups[0];
    items.push({ group: group || free.id, fx: fx || defaultFx(), level: 1, on: true });
    L.focus = { what: 'new' };
    return save(items);
  }

  // ---------------------------------------------------------------- drawing
  function fxOptions(sel, missing) {
    const list = fxList(), groups = [['og_yours', (f) => !f.builtin], ['og_builtin', (f) => f.builtin && f.kind !== 'ambient'], ['og_live', (f) => f.kind === 'ambient']];
    const out = [];
    if (missing || !list.some((f) => f.id === sel)) out.push(el('option', { value: sel, selected: true, text: T('gone_effect') }));
    for (const [k, test] of groups) {
      const fs = list.filter(test).slice().sort((a, b) => a.name.localeCompare(b.name));
      if (fs.length) out.push(el('optgroup', { label: T(k) }, fs.map((f) => el('option', { value: f.id, selected: f.id === sel, text: f.name }))));
    }
    return out;
  }
  function groupOptions(st, sel, missing) {
    const out = missing || !st.groups.some((g) => g.id === sel) ? [el('option', { value: sel, selected: true, text: T('gone_group') })] : [];
    return out.concat(st.groups.map((g) => el('option', { value: g.id, selected: g.id === sel, text: g.name })));
  }

  function row(st, x, pos, n, ro) {
    const g = st.groups.find((q) => q.id === x.group), f = fxList().find((q) => q.id === x.fx);
    const name = T('row', { fx: (f && f.name) || x.name || x.fx, group: (g && g.name) || x.group });
    const pct = Math.round(x.level * 100);
    const gSel = el('select', { class: 'layer-group', 'aria-label': T('group'), disabled: ro,
      onchange: (e) => change(x.id, { group: e.target.value }) }, groupOptions(st, x.group, x.missing === 'group' || x.missing === 'both'));
    const fSel = el('select', { class: 'layer-fx', 'aria-label': T('effect'), disabled: ro,
      onchange: (e) => change(x.id, { fx: e.target.value }) }, fxOptions(x.fx, x.missing === 'effect' || x.missing === 'both'));
    const out = el('output', { class: 'layer-pct', text: pct + ' %' });
    const range = el('input', { type: 'range', 'data-slider': 'compact', 'data-what': 'level', min: 0, max: 100, step: 1, value: pct, 'aria-label': T('level_of', { name }), disabled: ro,
      style: '--val:' + pct + '%' });
    const send = () => change(x.id, { level: Number(range.value) / 100 });
    range.addEventListener('input', () => {
      L.sliding = true;
      out.textContent = range.value + ' %';          // (slider.js draws the fill)
      clearTimeout(L.timer);
      L.timer = setTimeout(send, 150);              // (a drag sends now and then, not every pixel)
    });
    range.addEventListener('change', () => { clearTimeout(L.timer); L.sliding = false; send(); });
    range.addEventListener('blur', () => { L.sliding = false; });
    const onBtn = el('button', { type: 'button', class: 'layer-on', 'aria-pressed': String(x.on), 'aria-label': T('on_of', { name }), disabled: ro,
      onclick: () => change(x.id, { on: !x.on }) },
    el('span', { class: 'switch', 'aria-hidden': 'true' }, el('span', { class: 'switch-knob' })));
    const btn = (what, ic, label, fn, off) => el('button', { type: 'button', class: 'icon-only' + (what === 'remove' ? ' icon-danger' : ''), 'data-what': what,
      title: label, 'aria-label': label, disabled: ro || off, onclick: fn }, svg(ic));
    const li = el('li', { class: 'layer-row' + (x.on ? '' : ' is-off') + (x.missing ? ' is-missing' : ''), 'data-id': x.id, draggable: ro ? null : 'true' },
      el('span', { class: 'layer-grip', title: T('drag'), 'aria-hidden': 'true' }),
      el('span', { class: 'layer-dot', style: 'background:' + (g ? g.color : 'transparent'), 'aria-hidden': 'true' }),
      gSel, fSel,
      el('span', { class: 'layer-ctrl' },
        el('span', { class: 'layer-level' }, range, out),
        onBtn,
        el('span', { class: 'layer-acts' },
          btn('up', 'i-up', T('up', { name }), () => move(x.id, +1), pos === 0),
          btn('down', 'i-down', T('down', { name }), () => move(x.id, -1), pos === n - 1),
          btn('remove', 'i-trash', T('remove', { name }), () => remove(x.id)))),
      x.missing ? el('p', { class: 'layer-missing', text: T('missing_' + x.missing) }) : null);
    if (!ro) dragging(li, x.id);
    return li;
  }

  function dragging(li, id) {
    li.addEventListener('dragstart', (e) => {
      if (e.target.closest && e.target.closest('select, input, button')) { e.preventDefault(); return; }
      L.dragId = id;
      li.classList.add('is-dragging');
      try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id); } catch (er) { /* old browsers */ }
    });
    li.addEventListener('dragend', () => { L.dragId = null; li.classList.remove('is-dragging'); });
    li.addEventListener('dragover', (e) => { if (L.dragId && L.dragId !== id) { e.preventDefault(); li.classList.add('is-target'); } });
    li.addEventListener('dragleave', () => li.classList.remove('is-target'));
    li.addEventListener('drop', (e) => {
      e.preventDefault();
      li.classList.remove('is-target');
      const from = L.dragId;
      L.dragId = null;
      if (!from || from === id) return;
      const items = current();                       // dropped on a row: takes that row's place (drawn top first)
      const i = items.findIndex((x) => x.id === from), j = items.findIndex((x) => x.id === id);
      if (i < 0 || j < 0) return;
      const [it] = items.splice(i, 1);
      items.splice(j, 0, it);
      save(items);
    });
  }

  function render() {
    const box = document.getElementById('layersBox');
    if (!box || !host) return;
    const st = state();
    if (!st || !st.groups.length) {                  // no groups (the office today): no section
      box.hidden = true; box.replaceChildren(); L.sig = null;
      closePop();
      return;
    }
    const ro = host.remote();
    const sig = JSON.stringify([host.lang(), st, ro, fxList().map((f) => [f.id, f.name, f.builtin, f.kind])]);
    if (sig === L.sig) return;
    if (L.sliding && box.contains(document.activeElement)) return;    // (a level being dragged: after it)
    L.sig = sig;
    const n = st.items.length;
    const shown = st.items.slice().reverse();        // top first
    const note = ro ? T('remote') : st.paused ? T('paused_' + st.paused) : '';
    const keep = document.activeElement && box.contains(document.activeElement) ? focusKey(document.activeElement) : null;
    box.hidden = false;
    box.replaceChildren(...[
      el('div', { class: 'layers-head' },
        el('h3', { class: 'layers-title', id: 'layersHeading', text: T('layers') }),
        n > 1 ? el('span', { class: 'layers-order', text: T('top') + ' → ' + T('bottom') }) : null),
      el('p', { class: 'hint layers-hint', text: T('hint') }),
      note ? el('p', { class: 'layers-note', text: note }) : null,
      el('p', { class: 'layers-error', id: 'layersError', role: 'status', hidden: !L.error, text: L.error ? T('error', { msg: L.error }) : '' }),
      el('p', { class: 'layers-note layers-fps', id: 'layersFps', role: 'status', hidden: L.fps == null, text: L.fps == null ? '' : T('slow', { n: L.fps }) }),
      n ? el('ol', { class: 'layer-list', 'aria-labelledby': 'layersHeading' }, shown.map((x, i) => row(st, x, i, n, ro)))
        : el('p', { class: 'empty layers-empty', text: T('empty') }),
      ro ? null : el('button', { type: 'button', class: 'btn btn-small btn-ghost layers-add', 'data-what': 'add', disabled: n >= st.max,
        title: n >= st.max ? T('full', { n: st.max }) : null, onclick: () => add() }, svg('i-plus'), el('span', { text: n >= st.max ? T('full', { n: st.max }) : T('add') }))].filter(Boolean));
    restoreFocus(box, keep);
  }
  function focusKey(node) {
    const li = node.closest('.layer-row');
    return { id: li ? li.dataset.id : null, what: node.dataset.what || node.className };
  }
  function restoreFocus(box, keep) {
    const want = L.focus || keep;
    L.focus = null;
    if (!want) return;
    let tgt = null;
    if (want.what === 'new') tgt = box.querySelector('.layer-row .layer-group');
    else if (want.what === 'add') tgt = box.querySelector('.layers-add') || box.querySelector('.layer-row .layer-group');
    else if (want.id) {
      const li = box.querySelector('.layer-row[data-id="' + CSS.escape(want.id) + '"]');
      if (li) tgt = li.querySelector('[data-what="' + want.what + '"]:not([disabled])')
        || (want.what === 'up' || want.what === 'down' ? li.querySelector('[data-what="up"]:not([disabled]), [data-what="down"]:not([disabled])') : null)
        || li.querySelector('.' + String(want.what).split(' ')[0]) || li.querySelector('select');
    }
    if (tgt) tgt.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- the Library's "Play on a group…"
  function closePop() {
    if (!L.pop) return;
    const { node, back, off } = L.pop;
    L.pop = null;
    off();
    node.remove();
    if (back && document.contains(back)) back.focus({ preventScroll: true });
  }
  function playOnGroup(fx, button) {
    const st = state();
    if (!st || !st.groups.length || !fx) return;
    closePop();
    const node = el('div', { class: 'layer-pop', role: 'dialog', 'aria-label': T('pick', { name: fx.name }) },
      el('p', { class: 'layer-pop-title', text: T('pick', { name: fx.name }) }),
      el('div', { class: 'layer-pop-list' }, st.groups.map((g) => el('button', { type: 'button', class: 'btn btn-small btn-ghost',
        onclick: async () => {
          closePop();
          const res = await add(g.id, fx.id);
          if (res) host.toast(T('added', { fx: fx.name, group: g.name }));
        } }, el('span', { class: 'layer-dot', style: 'background:' + g.color, 'aria-hidden': 'true' }), g.name))),
      el('button', { type: 'button', class: 'icon-only layer-pop-close', 'aria-label': T('close'), title: T('close'), onclick: () => closePop() }, svg('i-close')));
    document.body.append(node);
    const r = button.getBoundingClientRect(), w = node.offsetWidth, h = node.offsetHeight;
    const x = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w));
    const below = r.bottom + 6 + h <= window.innerHeight - 8;
    node.style.left = x + 'px';
    node.style.top = Math.max(8, below ? r.bottom + 6 : r.top - 6 - h) + 'px';
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); closePop(); } };
    const onDown = (e) => { if (!node.contains(e.target) && e.target !== button && !button.contains(e.target)) closePop(); };
    const onMove = () => closePop();               // (position: fixed: a scroll or resize would leave it behind)
    const onFocus = (e) => { if (!node.contains(e.target)) { L.pop.back = null; closePop(); } };   // Tab out: it closes
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('scroll', onMove, true);
    document.addEventListener('focusin', onFocus, true);
    window.addEventListener('resize', onMove);
    L.pop = { node, back: button, off: () => {
      document.removeEventListener('keydown', onKey, true); document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('scroll', onMove, true); document.removeEventListener('focusin', onFocus, true);
      window.removeEventListener('resize', onMove);
    } };
    const first = node.querySelector('.layer-pop-list button');
    if (first) first.focus();
  }

  // ---------------------------------------------------------------- hooks
  function onLive(m) {
    const lv = m && isObj(m.layers) ? m.layers : null;
    // the frame rate while layers exist: a note once it has stayed under 30 for 3 s (the server smooths it over ~2 s)
    const fps = lv && typeof lv.fps === 'number' && isFinite(lv.fps) ? lv.fps : null;
    const now = Date.now();
    if (fps != null && fps < 30) L.slowSince = L.slowSince || now; else L.slowSince = 0;
    const slow = L.slowSince && now - L.slowSince >= 3000 ? Math.round(fps) : null;
    if (slow !== L.fps) {
      L.fps = slow;
      const q = document.getElementById('layersFps');
      if (q) { q.hidden = slow == null; q.textContent = slow == null ? '' : T('slow', { n: slow }); }
    }
    const err = lv && typeof lv.error === 'string' && lv.error ? lv.error.slice(0, 200) : null;
    if (err === L.error) return;
    L.error = err;
    const p = document.getElementById('layersError');
    if (p) { p.hidden = !err; p.textContent = err ? T('error', { msg: err }) : ''; }
  }

  if (window.Tips) window.Tips.add('layers', STR);      // (hover help)
  window.Layers = {
    init(h) { host = h; render(); },
    onState() { try { render(); } catch (e) { console.error('layers', e); } },
    onLive,
    available,
    playOnGroup,
    label: () => T('play_group'),
    labelOf: (name) => T('play_group_of', { name }),
  };
})();
