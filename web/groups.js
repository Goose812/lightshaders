/* Lightshaders – Setup > Groups (phase 3): named parts of the room ("Bar", "Window wall", "Ring").

   A group is a list of strips, whole or LEDs from..to (the server's "to" is not included; the UI shows the
   last LED instead). Node graphs draw in a group with the Group node or the Output node's group. Edits are a
   local draft; "Save groups" sends them (PUT /api/projects/{id}/groups), which also works for the office
   (its groups get a file of their own). The plan (Mapping's floor plan view, read-only here) and the 3D view
   show the selected group in its colour and everything else dim.

   Groups.init(host) once, host = { root, lang(), toast(msg, isError), ask(opts) -> Promise, store,
     onDirty(), onChange() (the highlight changed: the 3D view takes Groups.frame()), onSaved(groups), goDevices(),
     uses(groupId) -> Promise<what in Outputs uses it, as text>,
     info() -> {onLights (the open project is on the lights), uses: [names of its effects that draw in groups]} }
   Groups.load(pid, layout, {office}), setVisible(bool), setLang(), isDirty(), save() -> Promise<bool>,
   show(id) (select that group, once it is there), onState() (saved elsewhere: groups_rev in the state),
   discard(), frame() (hex RGB per strip, 120 samples, for View3D.setFrame), refresh() (the geometry changed),
   slot() (where the 3D view goes). */
(function () {
  'use strict';

  const STR = {
    en: {
      intro: 'Groups name parts of the room. In Live, a layer plays an effect on one group. In the Editor, an effect draws in a group with the Group node, or with a group picked on the Output node.',
      intro_off: 'Groups name parts of the room. Effects draw in them while this project is on the lights: in Live as layers, and in the Editor with the Group node or a group picked on the Output node.',
      used_by: 'Used by {fx}.', del_title0: 'Delete this group?',
      groups: 'Groups', new_group: 'New group', group_n: 'Group {n}', none: 'No groups yet. Make one, then tick the strips that belong to it.',
      colour_of: 'Colour of {name}', delete_of: 'Delete {name}', select_of: '{name}: {what}',
      del_title: 'Delete the group {name}?', del_text: 'Effects that draw in it light nothing there any more. Nothing is saved until you press Save groups.', del_go: 'Delete',
      sum: '{s} · {l}', sum0: 'empty', n_strips: '{n} strips', n_strip: '1 strip',
      name: 'Name', colour: 'Colour', members: 'Strips in {name}', pick_group: 'Pick a group on the left to choose its strips.',
      whole: 'Whole strip', part: 'Some of its LEDs', leds_from: 'LEDs from', leds_to: 'to', led_count: '{n} LEDs',
      add_range: 'Add a range', remove_range: 'Remove this range', numbering: 'LEDs are numbered from 0.',
      add_picked: 'Add {strip} (picked on the plan)', add_none: 'Click a tube on the plan to pick its strip.',
      add_already: '{strip} is already in this group as a whole strip.',
      plan_label: 'Floor plan: the selected group is lit in its colour, the rest is dim. Click a tube to pick its strip.',
      save: 'Save groups', discard: 'Discard changes', unsaved: 'Unsaved changes', saved: 'All changes saved', saving: 'Saving…',
      nothing_save: 'Nothing to save yet', saved_toast: 'Groups saved.', discarded: 'Changes discarded.',
      discard_title: 'Discard the group changes?', discard_text: 'Every group goes back to how it was saved.', discard_go: 'Discard',
      save_err: 'Not saved: {msg}', fix_first: 'Fix the marked fields first.',
      name_needed: 'Give the group a name.', name_taken: 'Another group is called that.', name_long: 'At most 60 characters.',
      bad_led: 'Give a whole number from 0 to {max}.', bad_order: '“From” must not be after “to”.', overlap: 'These LEDs are already in this group.',
      max_groups: 'A project has at most 64 groups.', max_members: 'At most 512 strips and ranges in all groups together.',
      empty: 'Add a device first: then you can put its strips in groups.', go_devices: 'Go to Devices',
      loading: 'Loading the groups…', view3d: '3D view', plan: 'Floor plan', strip_n: 'Strip {n}',
      phone_note: 'The floor plan needs a bigger screen; the 3D view shows the groups.',
      led_one: '1 LED',
    },
    sv: {
      intro: 'Grupper namnger delar av rummet. I Live spelar ett lager en effekt på en grupp. I Editorn ritar en effekt i en grupp med noden Group, eller med en grupp vald på noden Output.',
      intro_off: 'Grupper namnger delar av rummet. Effekter ritar i dem medan det här projektet är på lamporna: i Live som lager, och i Editorn med noden Group eller en grupp vald på noden Output.',
      used_by: 'Används av {fx}.', del_title0: 'Ta bort den här gruppen?',
      groups: 'Grupper', new_group: 'Ny grupp', group_n: 'Grupp {n}', none: 'Inga grupper än. Gör en och kryssa sedan i slingorna som hör till den.',
      colour_of: 'Färg för {name}', delete_of: 'Ta bort {name}', select_of: '{name}: {what}',
      del_title: 'Ta bort gruppen {name}?', del_text: 'Effekter som ritar i den lyser inte där längre. Inget sparas förrän du trycker på Spara grupperna.', del_go: 'Ta bort',
      sum: '{s} · {l}', sum0: 'tom', n_strips: '{n} slingor', n_strip: '1 slinga',
      name: 'Namn', colour: 'Färg', members: 'Slingor i {name}', pick_group: 'Välj en grupp till vänster för att välja dess slingor.',
      whole: 'Hela slingan', part: 'Några av lysdioderna', leds_from: 'Lysdioder från', leds_to: 'till', led_count: '{n} lysdioder',
      add_range: 'Lägg till ett intervall', remove_range: 'Ta bort intervallet', numbering: 'Lysdioderna numreras från 0.',
      add_picked: 'Lägg till {strip} (vald på planen)', add_none: 'Klicka på ett rör på planen för att välja dess slinga.',
      add_already: '{strip} är redan med i gruppen som hel slinga.',
      plan_label: 'Planritning: den valda gruppen lyser i sin färg, resten är dämpat. Klicka på ett rör för att välja dess slinga.',
      save: 'Spara grupperna', discard: 'Släng ändringarna', unsaved: 'Osparade ändringar', saved: 'Allt är sparat', saving: 'Sparar…',
      nothing_save: 'Inget att spara än', saved_toast: 'Grupperna är sparade.', discarded: 'Ändringarna slängdes.',
      discard_title: 'Slänga ändringarna i grupperna?', discard_text: 'Alla grupper går tillbaka till hur de sparades.', discard_go: 'Släng',
      save_err: 'Inte sparat: {msg}', fix_first: 'Rätta de markerade fälten först.',
      name_needed: 'Ge gruppen ett namn.', name_taken: 'En annan grupp heter så.', name_long: 'Högst 60 tecken.',
      bad_led: 'Ange ett heltal från 0 till {max}.', bad_order: '”Från” får inte vara efter ”till”.', overlap: 'De här lysdioderna är redan med i gruppen.',
      max_groups: 'Ett projekt har högst 64 grupper.', max_members: 'Högst 512 slingor och intervall i alla grupper tillsammans.',
      empty: 'Lägg till en enhet först: sedan kan du lägga dess slingor i grupper.', go_devices: 'Gå till Enheter',
      loading: 'Laddar grupperna…', view3d: '3D-vy', plan: 'Planritning', strip_n: 'Slinga {n}',
      phone_note: 'Planritningen behöver en större skärm; 3D-vyn visar grupperna.',
      led_one: '1 lysdiod',
    },
  };
  const PALETTE = ['#ffb347', '#3dc6ff', '#b6ff3d', '#ff6fb5', '#a78bfa', '#ffd23d', '#4dd6b0', '#ff7a59'];   // colour-ok: group colours (they tint the group's LEDs in the previews)
  const DIM = '#262626';                    // colour-ok: an LED in no group (the 3D preview)

  let host = null;
  const T = (k, vars) => {
    const L = STR[host ? host.lang() : 'en'] || STR.en;
    let s = L[k] != null ? L[k] : (STR.en[k] != null ? STR.en[k] : k);
    if (vars) s = s.replace(/\{(\w+)\}/g, (m, key) => (vars[key] != null ? String(vars[key]) : m));
    return s;
  };
  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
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
  const fmtN = (n) => Number(n || 0).toLocaleString(host.lang() === 'sv' ? 'sv-SE' : 'en-GB');

  const G = {
    pid: null, office: false, loaded: false, strips: [], byKey: {}, groups: [], saved: [], savedSig: '[]', dirty: false,
    sel: null, pick: null, saving: false, saveSeq: 0, saveErr: null, visible: false, colours: null, bad: {},
    rev: null, seen: null, stale: false, looks: 0, baseSig: '[]', want: null,      // (saves.js) the rev read, the state's groups_rev then, a newer version is there; the group to select
  };
  const R = {};
  let plan = null;
  const keyOf = (mac, out) => mac + '|' + out;
  const copy = (gs) => gs.map((g) => ({ id: g.id, name: g.name, color: g.color, members: (g.members || []).map((m) => Object.assign({}, m)) }));
  const clean = (gs) => gs.map((g) => ({ id: g.id, name: g.name.trim(), color: g.color, members: g.members.map((m) => (m.from != null ? { mac: m.mac, output: m.output, from: m.from, to: m.to } : { mac: m.mac, output: m.output })) }));
  const sigOf = (gs) => JSON.stringify(clean(gs));

  // ---------------------------------------------------------------- loading
  function load(pid, lay, opts) {
    const same = pid === G.pid && G.loaded;
    const counts = {};
    (lay.tubes || []).forEach((t) => { counts[t.mac] = (counts[t.mac] || 0) + 1; });
    G.strips = (lay.tubes || []).map((t, ti) => ({ key: keyOf(t.mac, t.output), mac: t.mac, output: t.output, dev: t.name || t.mac, n: t.n, ti, single: counts[t.mac] === 1 }));
    G.byKey = {}; G.strips.forEach((s) => { G.byKey[s.key] = s; });
    G.office = !!(opts && opts.office);
    G.saved = copy(lay.groups || []);
    G.savedSig = sigOf(G.saved);
    if (!(same && G.dirty)) G.baseSig = G.savedSig;      // (what the draft began from: it doesn't move while there are changes)
    if (same && G.dirty) {                              // device changes under unsaved edits: drop what no longer fits
      G.groups.forEach((g) => {
        // like the server: a range that starts past the strip's end goes, one that runs past it ends there
        g.members = g.members.filter((m) => {
          const s = G.byKey[keyOf(m.mac, m.output)];
          return s && (m.from == null || m.badFrom || m.from < s.n);
        }).map((m) => {
          const n = G.byKey[keyOf(m.mac, m.output)].n;
          if (m.from == null || m.badFrom) return m;
          return Object.assign({}, m, { to: Math.min(Math.max(m.to, m.from + 1), n) });
        });
      });
    } else G.groups = copy(G.saved);
    G.pid = pid; G.loaded = true;
    if (!same) { G.rev = null; G.seen = null; G.stale = false; }
    G.gen = (G.gen || 0) + 1;                           // new group/member objects: rebuild the rows (their handlers hold them)
    if (!same) {
      G.sel = G.groups[0] ? G.groups[0].id : null; G.pick = null; G.saveErr = null;
      G.saving = false; G.saveSeq++;                    // a save still on its way belongs to the other project
      if (plan) { plan.fitted = false; plan.userMoved = false; }
    }
    if (G.sel && !G.groups.some((g) => g.id === G.sel)) G.sel = G.groups[0] ? G.groups[0].id : null;
    if (G.pick && !G.byKey[G.pick]) G.pick = null;
    G.bad = {};
    wanted();
    changed(true);
    if (plan && G.visible && (!plan.fitted || !plan.userMoved)) fitPlan();
    look();
  }
  function wanted() { if (G.want && G.groups.some((g) => g.id === G.want)) { G.sel = G.want; G.want = null; } }

  // ---------------------------------------------------------------- saved somewhere else (saves.js)
  const url = (pid) => '/api/projects/' + encodeURIComponent(pid) + '/groups';
  const revNow = () => { const S = host.state ? host.state() : null, r = S && S.groups_rev ? S.groups_rev[G.pid] || 0 : null; return r; };      // null: an older server, saves go without a rev
  async function look() {                               // the groups there now, with their rev
    const pid = G.pid, seen = revNow(), n = ++G.looks;
    if (!pid || G.saving || seen == null) return;
    G.seen = seen;
    let d = null;
    try { const r = await fetch(url(pid), { headers: { Accept: 'application/json' }, cache: 'no-store' }); if (r.ok) d = await r.json(); } catch (e) { G.seen = null; return; }     // (not reached: the next state asks again)
    if (!d || d.rev == null || !Array.isArray(d.groups) || G.pid !== pid || !G.loaded || n !== G.looks) return;
    const there = sigOf(copy(d.groups)), first = G.rev == null;
    const what = window.Saves.news({ rev: G.rev, now: d.rev, equal: there === G.baseSig, agrees: there === sigOf(G.groups), dirty: G.dirty });
    if (what === 'same') return;
    if (what === 'mine') { G.rev = d.rev; if (G.stale) { G.stale = false; renderSave(); } }
    else if (what === 'take') { take(d.groups, d.rev); }
    else { if (first) G.rev = '-'; G.stale = true; renderSave(); }     // a draft: it stays, with the rev it began from, so its save asks
  }
  function take(groups, rev) {
    G.saved = copy(groups); G.savedSig = G.baseSig = sigOf(G.saved);
    G.groups = copy(G.saved); G.gen = (G.gen || 0) + 1;
    G.rev = rev; G.stale = false; G.saveErr = null;
    if (G.sel && !G.groups.some((g) => g.id === G.sel)) G.sel = G.groups[0] ? G.groups[0].id : null;
    wanted();
    changed();
    if (host.onSaved) host.onSaved(groups);
  }
  function reset() {
    G.loaded = false; G.pid = null; G.strips = []; G.groups = []; G.gen = (G.gen || 0) + 1; G.dirty = false;
    G.saving = false; G.saveSeq++; G.saveErr = null; G.rev = null; G.seen = null; G.stale = false;
    render();
  }

  // ---------------------------------------------------------------- the highlight
  function ledColours() {                               // key -> array of n colours (hex) or null (dim)
    if (G.colours) return G.colours;
    const out = {};
    const sel = G.groups.find((g) => g.id === G.sel);
    const list = sel ? [sel] : G.groups;
    for (const s of G.strips) out[s.key] = null;
    for (const g of list) {
      for (const m of g.members) {
        const s = G.byKey[keyOf(m.mac, m.output)];
        if (!s) continue;
        const a = out[s.key] || (out[s.key] = new Array(s.n).fill(null));
        const lo = m.from != null ? Math.max(0, m.from) : 0, hi = m.from != null ? Math.min(s.n, m.to) : s.n;
        for (let i = lo; i < hi; i++) a[i] = g.color;
      }
    }
    G.colours = out;
    return out;
  }
  function frame() {
    const cols = ledColours();
    return G.strips.map((s) => {
      const a = cols[s.key];
      let hex = '';
      for (let p = 0; p < 120; p++) {
        const i = s.n > 1 ? Math.round(p * (s.n - 1) / 119) : 0;
        hex += ((a && a[i]) || DIM).slice(1);
      }
      return hex;
    });
  }
  function planColour(t, i) {
    const a = ledColours()[t.key];
    return (a && a[i]) || 'rgb(58,58,58)';   // colour-ok: an LED in no group (the plan)
  }

  // ---------------------------------------------------------------- changes
  function changed(quiet) {
    G.colours = null;
    validate();
    G.dirty = G.loaded && sigOf(G.groups) !== G.savedSig;
    if (G.stale && !G.dirty) { G.stale = false; look(); }     // nothing of ours left: show the newer version
    render();
    if (plan) plan.invalidate();
    if (host.onChange) host.onChange();
    if (host.onDirty) host.onDirty(quiet);
  }
  function validate() {                                 // field id -> message
    const bad = {};
    const names = {};
    G.groups.forEach((g) => {
      const nm = g.name.trim();
      if (!nm) bad['name:' + g.id] = T('name_needed');
      else if (nm.length > 60) bad['name:' + g.id] = T('name_long');
      else if (names[nm.toLowerCase()]) bad['name:' + g.id] = T('name_taken');
      names[nm.toLowerCase()] = true;
      const spans = {};
      g.members.forEach((m, mi) => {
        const s = G.byKey[keyOf(m.mac, m.output)];
        if (!s) return;
        const k = keyOf(m.mac, m.output);
        if (m.from == null) { (spans[k] = spans[k] || []).push([0, s.n, mi]); return; }
        if (m.badFrom) bad['from:' + g.id + ':' + mi] = T('bad_led', { max: s.n - 1 });
        if (m.badTo) bad['to:' + g.id + ':' + mi] = T('bad_led', { max: s.n - 1 });
        if (m.badFrom || m.badTo) return;
        if (m.to <= m.from) { bad['to:' + g.id + ':' + mi] = T('bad_order'); return; }
        for (const [a, b] of spans[k] || []) if (m.from < b && a < m.to) bad['from:' + g.id + ':' + mi] = T('overlap');
        (spans[k] = spans[k] || []).push([m.from, m.to, mi]);
      });
    });
    G.bad = bad;
  }
  const ledCount = (n) => (String(n) === '1' ? T('led_one') : T('led_count', { n }));
  const selGroup = () => G.groups.find((g) => g.id === G.sel) || null;
  function stripLabel(s) { return s.single ? s.dev : s.dev + ' · ' + T('strip_n', { n: s.output }); }

  function newGroup() {
    if (G.groups.length >= 64) { host.toast(T('max_groups'), true); return; }
    let n = G.groups.length + 1;
    const taken = new Set(G.groups.map((g) => g.name.trim().toLowerCase()));
    while (taken.has(T('group_n', { n }).toLowerCase())) n++;
    const used = new Set(G.groups.map((g) => g.color));
    const color = PALETTE.find((c) => !used.has(c)) || PALETTE[G.groups.length % PALETTE.length];
    let id;
    do { id = 'g-' + Math.random().toString(36).slice(2, 10); } while (G.groups.some((g) => g.id === id));
    G.groups.push({ id, name: T('group_n', { n }), color, members: [] });
    G.sel = id;
    changed();
    const f = R.detail.querySelector('.grp-name-in');
    if (f) { f.focus(); f.select(); }
  }
  let asking = false;
  async function deleteGroup(g) {
    if (asking) return;
    asking = true;
    let extra = '';                                     // the budgets and power switches that use it
    try { extra = host.uses ? await host.uses(g.id) : ''; } catch (e) { extra = ''; }
    asking = false;
    if (!G.groups.includes(g) || !G.visible) return;
    const ok = await host.ask({ title: g.name.trim() ? T('del_title', { name: g.name.trim() }) : T('del_title0'), text: T('del_text'), extra, go: T('del_go'), danger: true });
    if (!ok) return;
    const i = G.groups.indexOf(g);
    if (i < 0) return;
    G.groups.splice(i, 1);
    if (G.sel === g.id) G.sel = G.groups[Math.min(i, G.groups.length - 1)] ? G.groups[Math.min(i, G.groups.length - 1)].id : null;
    changed();
    const next = R.list.querySelector('.grp-pick[aria-pressed="true"]') || R.newBtn;
    next.focus();
  }
  function setWhole(g, s, on) {
    g.members = g.members.filter((m) => keyOf(m.mac, m.output) !== s.key);
    if (on) g.members.push({ mac: s.mac, output: s.output });
    changed();
  }
  function setPart(g, s, part) {
    g.members = g.members.filter((m) => keyOf(m.mac, m.output) !== s.key);
    g.members.push(part ? { mac: s.mac, output: s.output, from: 0, to: s.n } : { mac: s.mac, output: s.output });
    changed();
  }
  function addRange(g, s) {
    const ms = g.members.filter((m) => keyOf(m.mac, m.output) === s.key && m.from != null);
    const end = ms.reduce((a, m) => Math.max(a, m.to || 0), 0);
    const from = Math.min(end, s.n - 1);
    g.members.push({ mac: s.mac, output: s.output, from, to: s.n });
    changed();
  }
  function addPicked() {
    const g = selGroup(), s = G.byKey[G.pick];
    if (!g || !s || G.office && false) return;
    if (g.members.some((m) => keyOf(m.mac, m.output) === s.key && m.from == null)) return;
    if (g.members.length >= 512) { host.toast(T('max_members'), true); return; }
    setWhole(g, s, true);
    const row = R.detail.querySelector('[data-strip="' + CSS.escape(s.key) + '"]');
    if (row) row.scrollIntoView({ block: 'nearest' });
  }

  // ---------------------------------------------------------------- building
  function build(root) {
    R.root = root;
    root.classList.add('grp');
    R.intro = el('p', { class: 'panel-intro grp-intro' });
    R.empty = el('div', { class: 'map-empty', hidden: true }, el('p', { class: 'map-empty-text' }),
      el('button', { type: 'button', class: 'btn btn-small', onclick: () => host.goDevices() }));
    R.loading = el('p', { class: 'hint', hidden: true });
    R.saveState = el('span', { class: 'save-state', 'aria-live': 'polite' });
    R.discardBtn = el('button', { type: 'button', class: 'btn btn-small btn-ghost', onclick: () => askDiscard() });
    R.saveBtn = el('button', { type: 'button', class: 'btn btn-small btn-primary', onclick: () => save() });
    R.saveErr = el('p', { class: 'form-error map-save-err', role: 'alert', hidden: true });
    R.bar = el('div', { class: 'map-bar grp-bar' }, R.intro, el('div', { class: 'map-save' }, R.saveState, R.discardBtn, R.saveBtn));
    R.listTitle = el('h3', { class: 'sub-title', id: 'grpListTitle' });
    R.list = el('ul', { class: 'grp-list', 'aria-labelledby': 'grpListTitle' });
    R.none = el('p', { class: 'hint grp-none', hidden: true });
    R.newBtn = el('button', { type: 'button', class: 'btn btn-small', onclick: newGroup }, svg('i-plus'), ' ', el('span', { class: 'grp-new-text' }));
    R.detail = el('section', { class: 'grp-detail', 'aria-live': 'off' });
    R.left = el('div', { class: 'grp-left' }, R.listTitle, R.list, R.none, R.newBtn, R.detail);
    R.planTitle = el('h3', { class: 'sub-title' });
    R.planBox = el('div', { class: 'plan-box grp-plan' });
    R.v3Title = el('h3', { class: 'sub-title' });
    R.slot = el('div', { class: 'setup-frame grp-frame' });
    R.phone = el('p', { class: 'hint grp-phone' });
    R.right = el('div', { class: 'grp-right' }, el('section', { class: 'grp-plan-sec' }, R.planTitle, R.planBox), R.phone,
      el('section', { class: 'grp-3d' }, R.v3Title, R.slot));
    R.grid = el('div', { class: 'grp-grid' }, R.left, R.right);
    R.saveNote = el('p', { class: 'hint map-save-err', role: 'status', hidden: true });
    R.main = el('div', { class: 'grp-main' }, R.bar, R.saveErr, R.saveNote, R.grid);
    root.append(R.empty, R.loading, R.main);
    plan = window.Mapping.createPlanView(R.planBox, {
      focusable: false, getModel: () => window.Mapping.planModel(), colour: planColour,
      selected: () => G.pick, hovered: () => G.hover,
      onFirstSize: () => fitPlan(),
      onPointer: (type, e, sx, sy) => {
        const model = window.Mapping.planModel();
        if (type === 'down') { const k = plan.hitTube(sx, sy, model); if (k) { G.pick = k; render(); plan.invalidate(); return false; } return 'pan'; }
        if (type === 'hover') { const k = plan.hitTube(sx, sy, model); if (k !== G.hover) { G.hover = k; plan.invalidate(); } plan.setCursor(k ? 'pointer' : 'grab'); }
        if (type === 'leave' && G.hover) { G.hover = null; plan.invalidate(); }
        if (type === 'click-empty' && G.pick) { G.pick = null; render(); plan.invalidate(); }
        return false;
      },
    });
    plan.canvas.setAttribute('role', 'img');
  }
  function fitPlan() {
    if (!plan) return;
    const m = window.Mapping.planModel();
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    const add = (p) => { b[0] = Math.min(b[0], p[0]); b[1] = Math.min(b[1], p[1]); b[2] = Math.max(b[2], p[0]); b[3] = Math.max(b[3], p[1]); };
    if (m.room && m.room.size) { add([0, 0]); add(m.room.size); }
    m.tubes.forEach((t) => { if (t.geom) t.geom.forEach(add); });
    if (!isFinite(b[0])) { add([0, 0]); add([6, 4]); }
    plan.fit(b);
  }

  // ---------------------------------------------------------------- rendering
  function render() {
    if (!R.root) return;
    const has = G.loaded && G.strips.length > 0;
    R.loading.hidden = G.loaded; R.loading.textContent = T('loading');
    R.empty.hidden = !(G.loaded && !G.strips.length);
    R.empty.querySelector('.map-empty-text').textContent = T('empty');
    R.empty.querySelector('button').textContent = T('go_devices');
    R.main.hidden = !has;
    const info = host.info ? host.info() : null;
    R.intro.textContent = (info && !info.onLights ? T('intro_off') : T('intro'))
      + (info && info.uses && info.uses.length ? ' ' + T('used_by', { fx: info.uses.join(', ') }) : '');
    R.listTitle.textContent = T('groups');
    R.newBtn.querySelector('.grp-new-text').textContent = T('new_group');
    R.newBtn.setAttribute('aria-disabled', G.groups.length >= 64 ? 'true' : 'false');
    R.newBtn.title = G.groups.length >= 64 ? T('max_groups') : '';
    R.planTitle.textContent = T('plan');
    R.v3Title.textContent = T('view3d');
    R.phone.textContent = T('phone_note');
    plan.canvas.setAttribute('aria-label', T('plan_label'));
    renderSave();
    renderList();
    renderDetail();
  }
  function renderSave() {
    const invalid = Object.keys(G.bad).length > 0;
    R.saveState.textContent = G.saving ? T('saving') : G.dirty ? T('unsaved') : T('saved');
    R.saveState.title = R.saveState.textContent;
    R.saveState.classList.toggle('is-dirty', G.dirty);
    R.saveBtn.textContent = T('save');
    R.discardBtn.textContent = T('discard');
    const can = G.dirty && !G.saving && !invalid;
    R.saveBtn.setAttribute('aria-disabled', can ? 'false' : 'true');
    R.saveBtn.title = can ? '' : G.saving ? T('saving') : invalid ? T('fix_first') : T('nothing_save');
    R.discardBtn.setAttribute('aria-disabled', G.dirty && !G.saving ? 'false' : 'true');
    R.discardBtn.title = G.dirty ? '' : T('nothing_save');
    R.saveErr.hidden = !G.saveErr;
    R.saveErr.textContent = G.saveErr ? T('save_err', { msg: G.saveErr }) : '';
    R.saveNote.hidden = !(G.stale && G.dirty) || !!G.saveErr;
    R.saveNote.textContent = R.saveNote.hidden ? '' : window.Saves.note(true);
  }
  function summary(g) {
    const keys = new Set(), leds = { n: 0 };
    g.members.forEach((m) => {
      const s = G.byKey[keyOf(m.mac, m.output)];
      if (!s) return;
      keys.add(s.key);
      leds.n += m.from != null ? Math.max(0, Math.min(s.n, m.to) - m.from) : s.n;
    });
    if (!keys.size) return T('sum0');
    return T('sum', { s: keys.size === 1 ? T('n_strip') : T('n_strips', { n: keys.size }), l: ledCount(fmtN(leds.n)) });
  }
  function renderList() {
    const sig = host.lang() + G.gen + JSON.stringify(G.groups.map((g) => [g.id, g.name, g.color, summary(g)])) + G.sel + Object.keys(G.bad).filter((k) => k.startsWith('name:')).join();
    R.none.hidden = G.groups.length > 0;
    R.none.textContent = T('none');
    if (R.list.dataset.sig === sig) return;
    R.list.dataset.sig = sig;
    const fid = document.activeElement && R.list.contains(document.activeElement) ? document.activeElement.dataset.fid : null;
    R.list.replaceChildren(...G.groups.map((g) => {
      const nm = g.name.trim() || '—';
      return el('li', { class: 'grp-row' + (g.id === G.sel ? ' is-sel' : '') },
        el('input', { type: 'color', class: 'grp-color', value: g.color, 'aria-label': T('colour_of', { name: nm }), 'data-fid': 'c:' + g.id,
          oninput: (e) => { g.color = e.target.value.toLowerCase(); G.colours = null; if (plan) plan.invalidate(); if (host.onChange) host.onChange(); },
          onchange: (e) => { g.color = e.target.value.toLowerCase(); changed(); } }),
        el('button', { type: 'button', class: 'grp-pick', 'aria-pressed': String(g.id === G.sel), 'data-fid': 'p:' + g.id,
          'aria-label': T('select_of', { name: nm, what: summary(g) }),
          onclick: () => { G.sel = g.id; changed(true); } },
        el('span', { class: 'grp-name', text: nm }), el('span', { class: 'grp-sum', text: summary(g) })),
        el('button', { type: 'button', class: 'icon-only icon-danger grp-del', 'aria-label': T('delete_of', { name: nm }), title: T('delete_of', { name: nm }),
          'data-fid': 'd:' + g.id, onclick: () => deleteGroup(g) }, svg('i-trash')));
    }));
    if (fid) { const f = R.list.querySelector('[data-fid="' + CSS.escape(fid) + '"]'); if (f) f.focus(); }
  }
  function renderDetail() {
    const g = selGroup();
    const sig = host.lang() + G.gen + (g ? g.id + JSON.stringify(g.members.map((m) => [m.mac, m.output, m.from != null])) : '') + G.pick + JSON.stringify(G.strips.map((s) => [s.key, s.n]));
    if (R.detail.dataset.sig !== sig) {
      R.detail.dataset.sig = sig;
      const fid = document.activeElement && R.detail.contains(document.activeElement) ? document.activeElement.dataset.fid : null;
      buildDetail(g);
      if (fid) { const f = R.detail.querySelector('[data-fid="' + CSS.escape(fid) + '"]'); if (f) f.focus(); }
    }
    updateDetail(g);
  }
  function buildDetail(g) {
    if (!g) { R.detail.replaceChildren(G.groups.length ? el('p', { class: 'hint', text: T('pick_group') }) : ''); return; }
    const nameIn = el('input', { type: 'text', class: 'grp-name-in', maxlength: '60', autocomplete: 'off', value: g.name, 'data-fid': 'name',
      'aria-describedby': 'grpNameErr', oninput: (e) => { g.name = e.target.value; changed(); } });
    const kids = [
      el('label', { class: 'field grp-name-field' }, el('span', { text: T('name') }), nameIn),
      el('p', { class: 'form-error grp-err', id: 'grpNameErr', hidden: true }),
    ];
    const fs = el('fieldset', { class: 'grp-members' }, el('legend', { class: 'mini-title grp-legend' }), el('p', { class: 'hint grp-numbering', text: T('numbering') }));
    let dev = null;
    G.strips.forEach((s) => {
      if (s.mac !== dev) { dev = s.mac; fs.append(el('p', { class: 'strip-dev', text: s.dev })); }
      const ms = g.members.map((m, mi) => ({ m, mi })).filter((x) => keyOf(x.m.mac, x.m.output) === s.key);
      const on = ms.length > 0, part = on && ms[0].m.from != null;
      const cbId = 'grpcb-' + s.ti;
      const row = el('div', { class: 'grp-strip' + (s.key === G.pick ? ' is-picked' : ''), 'data-strip': s.key },
        el('div', { class: 'grp-strip-head' },
          el('input', { type: 'checkbox', id: cbId, checked: on, 'data-fid': 'cb:' + s.key, onchange: (e) => setWhole(g, s, e.target.checked),
            'aria-label': stripLabel(s) + ', ' + ledCount(fmtN(s.n)) }),
          el('label', { for: cbId, class: 'grp-strip-name' }, s.single ? s.dev : T('strip_n', { n: s.output }).replace(/^./, (c) => c.toUpperCase()),
            el('span', { class: 'strip-leds', text: ' · ' + ledCount(fmtN(s.n)) })),
          on ? el('select', { class: 'grp-mode', 'data-fid': 'mode:' + s.key, 'aria-label': stripLabel(s), onchange: (e) => setPart(g, s, e.target.value === 'part') },
            el('option', { value: 'whole', selected: !part, text: T('whole') }), el('option', { value: 'part', selected: part, text: T('part') })) : null));
      if (part) {
        ms.forEach(({ m, mi }, j) => {
          const fromIn = el('input', { type: 'text', inputmode: 'numeric', class: 'num-in grp-led', value: String(m.from), 'data-fid': 'from:' + s.key + ':' + j,
            'aria-label': stripLabel(s) + ', ' + T('leds_from'), 'aria-describedby': 'grperr-f-' + g.id + '-' + mi,
            oninput: (e) => rangeInput(g, s, m, 'from', e.target.value) });
          const toIn = el('input', { type: 'text', inputmode: 'numeric', class: 'num-in grp-led', value: String(m.to - 1), 'data-fid': 'to:' + s.key + ':' + j,
            'aria-label': stripLabel(s) + ', ' + T('leds_to'), 'aria-describedby': 'grperr-t-' + g.id + '-' + mi,
            oninput: (e) => rangeInput(g, s, m, 'to', e.target.value) });
          row.append(el('div', { class: 'grp-range', 'data-mi': String(mi) },
            el('span', { class: 'grp-range-l', text: T('leds_from') }), fromIn, el('span', { class: 'grp-range-l', text: T('leds_to') }), toIn,
            el('span', { class: 'grp-range-n' }),
            ms.length > 1 ? el('button', { type: 'button', class: 'icon-only grp-range-rm', 'aria-label': T('remove_range'), title: T('remove_range'),
              onclick: () => { g.members.splice(g.members.indexOf(m), 1); changed(); } }, svg('i-close')) : null,
            el('p', { class: 'form-error grp-err', id: 'grperr-f-' + g.id + '-' + mi, hidden: true }),
            el('p', { class: 'form-error grp-err', id: 'grperr-t-' + g.id + '-' + mi, hidden: true })));
        });
        row.append(el('button', { type: 'button', class: 'link-btn grp-add-range', 'data-fid': 'addr:' + s.key, onclick: () => addRange(g, s) }, T('add_range')));
      }
      fs.append(row);
    });
    kids.push(fs);
    kids.push(el('div', { class: 'grp-picked' },
      el('button', { type: 'button', class: 'btn btn-small btn-ghost grp-add-picked', 'data-fid': 'addpick', onclick: addPicked }, svg('i-plus'), ' ', el('span', { class: 'grp-add-picked-text' })),
      el('p', { class: 'hint grp-picked-hint' })));
    R.detail.replaceChildren(...kids);
  }
  function rangeInput(g, s, m, which, raw) {
    const t = String(raw).trim();
    const v = /^\d+$/.test(t) ? Number(t) : NaN;
    const okv = isFinite(v) && v >= 0 && v <= s.n - 1;
    if (which === 'from') { m.badFrom = !okv; if (okv) m.from = v; }
    else { m.badTo = !okv; if (okv) m.to = v + 1; }
    changed();
  }
  function updateDetail(g) {
    if (!g) return;
    const nameIn = R.detail.querySelector('.grp-name-in');
    if (nameIn && document.activeElement !== nameIn && nameIn.value !== g.name) nameIn.value = g.name;
    const nerr = R.detail.querySelector('#grpNameErr');
    const nb = G.bad['name:' + g.id];
    if (nerr) { nerr.hidden = !nb; nerr.textContent = nb || ''; }
    if (nameIn) nameIn.setAttribute('aria-invalid', nb ? 'true' : 'false');
    const lg = R.detail.querySelector('.grp-legend');
    if (lg) lg.textContent = T('members', { name: g.name.trim() || '—' });
    R.detail.querySelectorAll('.grp-range').forEach((row) => {
      const mi = Number(row.dataset.mi), m = g.members[mi];
      if (!m) return;
      const [fromIn, toIn] = row.querySelectorAll('input');
      const fb = G.bad['from:' + g.id + ':' + mi], tb = G.bad['to:' + g.id + ':' + mi];
      fromIn.setAttribute('aria-invalid', fb ? 'true' : 'false'); toIn.setAttribute('aria-invalid', tb ? 'true' : 'false');
      const [fe, te] = row.querySelectorAll('.grp-err');
      fe.hidden = !fb; fe.textContent = fb || ''; te.hidden = !tb; te.textContent = tb || '';
      row.querySelector('.grp-range-n').textContent = !m.badFrom && !m.badTo && m.to > m.from ? '(' + ledCount(fmtN(m.to - m.from)) + ')' : '';
    });
    R.detail.querySelectorAll('.grp-strip').forEach((row) => row.classList.toggle('is-picked', row.dataset.strip === G.pick));
    const btn = R.detail.querySelector('.grp-add-picked'), hint = R.detail.querySelector('.grp-picked-hint');
    if (btn) {
      const s = G.byKey[G.pick];
      const already = s && g.members.some((m) => keyOf(m.mac, m.output) === s.key && m.from == null);
      btn.querySelector('.grp-add-picked-text').textContent = T('add_picked', { strip: s ? stripLabel(s) : '…' });
      btn.setAttribute('aria-disabled', s && !already ? 'false' : 'true');
      btn.hidden = !s;
      hint.textContent = !s ? T('add_none') : already ? T('add_already', { strip: stripLabel(s) }) : '';
      hint.hidden = !hint.textContent;
    }
  }

  // ---------------------------------------------------------------- saving
  async function save() {
    if (!G.dirty || G.saving) return !G.dirty;
    if (Object.keys(G.bad).length) { G.saveErr = T('fix_first'); renderSave(); return false; }
    if (G.groups.reduce((a, g) => a + g.members.length, 0) > 512) { G.saveErr = T('max_members'); renderSave(); return false; }
    const pid = G.pid, seq = ++G.saveSeq, sent = sigOf(G.groups);
    G.looks++;                                          // (an answer on its way is older than this save)
    G.saving = true; G.saveErr = null; renderSave();
    const groups = clean(G.groups);
    const send = async (rev, groups) => {
      const res = await fetch(url(pid), {
        method: 'PUT', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, cache: 'no-store',
        body: JSON.stringify(rev == null ? { groups } : { groups, rev }) });
      let data = null;
      try { data = await res.json(); } catch (e) { data = null; }
      if (!res.ok) { const d = data && data.detail; throw Object.assign(new Error(typeof d === 'string' ? d : (d && d.message) || String(res.status)), { status: res.status, data }); }
      return data;
    };
    try {
      const r = await window.Saves.put({ what: 'groups', rev: G.rev, send, now: (d) => (Array.isArray(d.groups) ? d.groups : null), same: (g) => sigOf(copy(g)) === sent,
        base: JSON.parse(G.baseSig), list: groups, norm: (g) => clean(copy(g)) });
      if (G.pid !== pid || seq !== G.saveSeq) return false;
      G.saving = false;
      if (r.kept) { G.stale = true; G.saveErr = window.Saves.kept(); renderSave(); return false; }
      if (r.theirs) { take(r.theirs, r.rev); host.toast(r.asked ? window.Saves.took() : T('saved_toast')); return true; }
      const data = r.data;
      G.rev = data.rev == null ? null : data.rev; G.stale = false;
      G.saved = copy(data.groups || []);
      G.savedSig = G.baseSig = sigOf(G.saved);
      // edits made while the save was on its way stay in the draft (still unsaved); otherwise take the server's version
      if (sigOf(G.groups) === sent) { G.groups = copy(G.saved); G.gen = (G.gen || 0) + 1; }
      else if (r.merged) { G.groups = copy(window.Saves.merge(JSON.parse(sent), clean(G.groups), clean(G.saved)).list); G.gen = (G.gen || 0) + 1; }      // (what came from elsewhere joins them)
      changed();
      host.toast(r.merged ? window.Saves.merged() : T('saved_toast'));
      if (host.onSaved) host.onSaved(data.groups || []);
      return true;
    } catch (ex) {
      if (seq !== G.saveSeq) return false;
      G.saving = false;
      G.saveErr = ex.message || String(ex);
      renderSave();
      return false;
    }
  }
  async function askDiscard() {
    if (!G.dirty || G.saving) return;
    const ok = await host.ask({ title: T('discard_title'), text: T('discard_text'), go: T('discard_go'), danger: true });
    if (ok) { discard(); host.toast(T('discarded')); }
  }
  function discard() {
    G.groups = copy(G.saved); G.gen = (G.gen || 0) + 1;
    G.saveErr = null;
    if (G.sel && !G.groups.some((g) => g.id === G.sel)) G.sel = G.groups[0] ? G.groups[0].id : null;
    changed();
  }

  if (window.Tips) window.Tips.add('groups', STR);      // (hover help)
  window.Groups = {
    init(h) { host = h; build(host.root); render(); },
    load, reset,
    setVisible(v) {
      G.visible = !!v;
      if (v && plan) { plan.resize(); if (!plan.fitted || !plan.userMoved) fitPlan(); plan.invalidate(); }
      if (v) render();
    },
    refresh() { if (plan) plan.invalidate(); },
    onState() { if (host && G.loaded && G.seen !== revNow()) look(); },
    show(id) { G.want = id; wanted(); if (host && G.loaded) changed(true); },
    shown: () => (G.loaded ? G.sel : null),
    setInfo() { render(); },                            // the project on the lights or its effects changed
    setLang() { if (R.list) R.list.dataset.sig = ''; if (R.detail) R.detail.dataset.sig = ''; validate(); render(); },
    isDirty: () => G.loaded && G.dirty,
    save, discard, frame,
    saveError: () => G.saveErr,
    slot: () => R.slot,
  };
})();
