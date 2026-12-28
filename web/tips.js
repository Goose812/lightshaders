/* Lightshaders – hover help: a small box that says what the thing under the pointer does (tips-text.js has the texts).

   One listener on the document finds the help for whatever is pointed at (or reached with Tab), so the pages need no code
   of their own:
     1. data-help="<module>.<key>" on the element or around it: that text;
     2. its label. Each module hands over its table of strings once (Tips.add('timeline', STR)); tips-text.js names a
        text by the key of the label it explains, so a label can be reworded or translated and keeps its help. Labels with
        {placeholders} match whatever stands there;
     3. a css selector, for the parts of index.html;
     4. a node's setting or pin in the node editor: data-node-help="<type>.<name>".
   An element's own title goes into the same box, above the help; the browser's slow one is held back meanwhile.

   Escape, a press, a key or scrolling puts the box away. It never takes the pointer. Settings > Hover help turns it off
   (kept in this browser); titles are then the browser's own again. A touch screen has no hover: nothing shows there.
   window.Tips = { add(module, strings), helpFor(element) -> {title, text} | null, on(), set(bool), hide() } */
(function () {
  'use strict';

  const WAIT = 450, AGAIN = 700, GAP = 8, STORE = 'roomlights.tips';      // ms before the first box; ms in which the next one comes at once; px
  const TEXT = () => window.TipsText || {};
  const lang = () => (/^sv/i.test(document.documentElement.lang) ? 'sv' : 'en');
  const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const isStr = (v) => typeof v === 'string' && v !== '';

  // ---------------------------------------------------------------- which text
  const strings = {}, index = {};                       // module -> its strings; module + language -> {exact: Map, like: [[regex, key]]}
  const add = (module, table) => { strings[module] = table; for (const k of Object.keys(index)) if (k.startsWith(module + '/')) delete index[k]; };
  const pick = (pair) => (Array.isArray(pair) ? pair[lang() === 'sv' ? 1 : 0] : '');
  const quiet = (key) => window.Install && window.Install.known() && !window.Install.songs() && (TEXT().nosongs || {})[key];      // (no Music sync here: another text)
  const textOf = (module, key) => pick(quiet(module + '.' + key) || ((TEXT().labels || {})[module] || {})[key]);
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function labels(module) {
    const id = module + '/' + lang();
    if (index[id]) return index[id];
    const out = { exact: new Map(), like: [] }, own = (TEXT().labels || {})[module] || {}, table = strings[module];
    if (!table) return out;                             // (not kept: the module may still hand its strings over)
    const str = Object.assign({}, table.en, table[lang()]);
    for (const key of Object.keys(own)) {
      const s = norm(str[key]);
      if (!s) continue;
      if (/\{\w+\}/.test(s)) out.like.push([new RegExp('^' + s.split(/\{\w+\}/).map(escRe).join('.+') + '$'), key]);
      else out.exact.set(s, (out.exact.get(s) || []).concat(key).sort((a, b) => (own[b][2] ? 1 : 0) - (own[a][2] ? 1 : 0)));     // (those with a place first)
    }
    return (index[id] = out);
  }
  function byLabel(module, text, n) {
    const s = norm(text);
    if (!s || s.length > 120) return '';
    const L = labels(module), own = (TEXT().labels || {})[module] || {}, here = (key) => !own[key][2] || !!n.closest(own[key][2]);
    let key = (L.exact.get(s) || []).find(here);
    if (key === undefined) { const hit = L.like.find(([re, k]) => re.test(s) && here(k)); key = hit && hit[1]; }
    return key === undefined ? '' : textOf(module, key);
  }

  // the modules whose labels can stand where n is, nearest first
  const PARTS = [['.v3d', 'view3d'], ['.cp, .cp-pop, .colorpicker', 'colorpicker'], ['.ge', 'graph'], ['.ns', 'studio'], ['#playbackBox, .pb-edit, .pg-lowtabs', 'playback'], ['#layersBox', 'layers'], ['#pjLiveBox', 'projection'],
    ['#assistant', 'assistant'], ['#setupPanelAssistant', 'assistant'], ['#setupPanelGroups', 'groups'], ['#setupPanelLimits', 'offlimits'], ['#setupPanelProjection', 'projection'], ['#setupPanelMapping', 'mapping'], ['.venue-set, .venue-measure', 'venue'], ['.film-dialog', 'film']];
  const ALONE = ['playback', 'view3d', 'groups', 'offlimits', 'projection', 'assistant', 'venue', 'film'];      // their words mean their own things (“Brightness” is a way to look, “Duplicate” is a surface)
  const VIEWS = { live: ['app'], library: ['app', 'ledshader'], editor: ['studio', 'graph', 'app'], timeline: ['timeline'], programmer: ['programmer'], inputs: ['inputs'], outputs: ['outputs'],
    setup: ['projects', 'outputs'] };
  function modulesAt(n) {
    const out = PARTS.filter(([css]) => n.closest(css)).map(([, m]) => m), v = n.closest('.view[data-view]');
    if (ALONE.includes(out[0])) return [out[0]];
    if (v) out.push(...(VIEWS[v.dataset.view] || []));
    else out.push('app', 'projects', ...((VIEWS[(document.querySelector('.view[data-view]:not([hidden])') || { dataset: {} }).dataset.view]) || []));   // a dialog, the rail
    return [...new Set(out)];
  }

  // what n is called: its spoken name, the text it shows, and the first part of that (a label around its field and a hint)
  function namesOf(n) {
    const out = [n.getAttribute('aria-label'), n.dataset.tipLabel];
    const lab = n.labels && n.labels[0];
    for (const x of lab ? [lab, n] : [n]) {
      if (x.matches('input, select, textarea')) continue;
      const own = Array.from(x.childNodes).filter((c) => c.nodeType === 3).map((c) => c.nodeValue).join(' ');
      const first = Array.from(x.children).find((c) => c.matches('span, b, strong') && norm(c.textContent) && !c.matches('.sr-only, [aria-hidden="true"]'));
      const deep = first && first.querySelector('span:not(.hint)');
      out.push(x.textContent, own, first && first.textContent, deep && deep.textContent);
    }
    const all = out.map(norm).filter(Boolean);
    return [...new Set([...all, ...all.map((s) => s.replace(/ [·(] ?.*$|, .*$|:( .*)?$/, ''))])];     // (“Canvas · 1920 × 1080 px”, “From, range 2”, “View mode: Lit”)
  }

  const ASKS = 'button, a, input, select, textarea, label, legend, summary, h2, h3, h4, h5, th, dt, output, .num, .field-label, .tl-corner-title, .pt-ch-head > span, .pt-ch-head > span > span, [data-tip-label]';
  const ROLES = ['button', 'tab', 'switch', 'slider', 'spinbutton', 'radio', 'checkbox', 'option', 'combobox', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'heading', 'columnheader'];     // (not a panel or region: it often has its tab's name)
  function helpAt(n) {
    const T = TEXT();
    if (n.dataset.help) { const [m, k] = n.dataset.help.split(/\.(.*)/); return textOf(m, k); }
    if (n.dataset.nodeHelp && n.matches('.ge-far .ge-node *') && !n.matches('.ge-title')) return '';      // (zoomed out only the title shows: the node's own help)
    if (n.dataset.nodeHelp) { const [type, name] = n.dataset.nodeHelp.split('.'); return pick((T.nodes || {})[n.dataset.nodeHelp] || (name && quiet('params.' + name)) || (T.params || {})[name]) || (name ? '' : pick(quiet('nodes.' + type) || (T.nodes || {})[type]) || norm(n.dataset.nodeText)); }
    for (const css of Object.keys(T.parts || {})) if (n.matches(css)) return pick(T.parts[css]);
    if (!n.matches(ASKS) && !ROLES.includes(n.getAttribute('role')) && !(n.tagName === 'SPAN' && n.parentElement && n.parentElement.matches('.field, .num, .field-row, label'))) return '';
    const mods = modulesAt(n), names = namesOf(n);
    for (const name of names) for (const m of mods) { const s = byLabel(m, name, n); if (s) return s; }
    return '';
  }

  // the nearest thing with something to say: {el, title, text}
  function find(start) {
    let title = '', titled = null;
    for (let n = start, i = 0; n && n.nodeType === 1 && n !== document.body && i < 9; n = n.parentElement, i++) {
      if (!n.dataset || n.matches('dialog, main, section, form, ul, table')) break;
      const own = n === held.el ? held.title : n.getAttribute('title');
      if (!titled && isStr(own)) { title = norm(own); titled = n; }
      const text = helpAt(n);
      if (text) return { el: titled || n, title: title && title !== text ? title : '', text };
      if (titled && n.matches('button, a, input, select, textarea')) break;
    }
    return titled ? { el: titled, title, text: '' } : null;
  }

  // ---------------------------------------------------------------- the box
  let box = null, timer = 0, now = null, gone = 0, last = null;
  const held = { el: null, title: '' };                 // the element whose title is held back while the pointer is on it
  const watch = new MutationObserver(() => {            // the page gave it a new title meanwhile: that one goes in the box
    const s = held.el && held.el.getAttribute('title');
    if (!isStr(s)) return;
    held.title = s; held.el.removeAttribute('title');
    if (now && box && !box.hidden) { const f = find(last); if (f) show(f); }
  });
  function hold(el) {
    if (held.el === el) return;
    release();
    const s = el && el.getAttribute('title');
    if (!isStr(s)) return;
    held.el = el; held.title = s;
    el.removeAttribute('title');
    watch.observe(el, { attributes: true, attributeFilter: ['title'] });
  }
  function release() {
    if (!held.el) return;
    watch.disconnect();
    if (!held.el.hasAttribute('title')) held.el.setAttribute('title', held.title);
    held.el = null; held.title = '';
  }

  function hide() {
    clearTimeout(timer); timer = 0;
    if (now) gone = performance.now();
    now = null;
    if (!box || box.hidden) return;
    if (box.hidePopover && box.matches(':popover-open')) box.hidePopover();
    box.hidden = true;
  }
  function show(f) {
    if (!f.el.isConnected) return hide();
    if (!box) {
      box = document.createElement('div');
      box.className = 'tip'; box.id = 'tip'; box.hidden = true;
      box.setAttribute('aria-hidden', 'true');          // (a screen reader gets the same text as the element's description)
      if ('popover' in box) box.setAttribute('popover', 'manual');     // above open dialogs and full-screen views
    }
    const host = 'popover' in box ? document.body : f.el.closest('dialog') || document.body;
    if (box.parentNode !== host) host.append(box);
    box.replaceChildren();
    for (const [cls, s] of [['tip-title', f.title], ['tip-text', f.text]]) if (s) { const p = document.createElement('p'); p.className = cls; p.textContent = s; box.append(p); }
    if (f.title && f.text) box.classList.add('is-both'); else box.classList.remove('is-both');
    box.hidden = false;
    if (box.showPopover && !box.matches(':popover-open')) box.showPopover();
    now = f;
    place(f.el);
  }
  // under the element, or above it when there is no room; never outside the window
  function place(el) {
    const lab = el.closest('label'), field = lab && lab.control, a = el.getBoundingClientRect(), b = field && field.getBoundingClientRect();
    const r = b && b.width > 1 ? { left: Math.min(a.left, b.left), right: Math.max(a.right, b.right), top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom) } : a;      // (a label: not over its field)
    if (r !== a) { r.width = r.right - r.left; r.height = r.bottom - r.top; }
    const W = document.documentElement.clientWidth, H = window.innerHeight, w = box.offsetWidth, h = box.offsetHeight;
    if (!r.width && !r.height) return hide();
    const below = r.bottom + GAP + h <= H - 4, above = r.top - GAP - h >= 4;
    const wide = r.width > 360 && at;                     // (a wide row: at the pointer, not at its far left)
    const x = wide ? at.x - w / 2 : r.width < 60 ? r.left + r.width / 2 - w / 2 : r.left;
    const y = below ? r.bottom + GAP : above ? r.top - GAP - h : at && !focused ? (at.y + 20 + h <= H ? at.y + 20 : Math.max(4, at.y - h - 12)) : Math.max(4, H - h - 4);
    box.style.left = Math.round(Math.max(4, Math.min(x, W - w - 4))) + 'px';
    box.style.top = Math.round(y) + 'px';
  }

  // ---------------------------------------------------------------- when
  let enabled = true, at = null, focused = false;
  try { enabled = localStorage.getItem(STORE) !== 'off'; } catch (e) { /* private mode */ }

  function point(target, byKey) {
    last = target;
    const f = target ? find(target) : null;
    if (!byKey) hold(f && (f.el.hasAttribute('title') || f.el === held.el) ? f.el : null);
    if (!f) return hide();
    if (now && now.el === f.el && now.text === f.text && now.title === f.title) return;
    const soon = now || performance.now() - gone < AGAIN;
    hide();
    timer = setTimeout(() => { timer = 0; const g = find(target); if (g) show(g); }, soon ? 60 : byKey ? 700 : WAIT);
  }

  document.addEventListener('pointerover', (e) => {
    if (!enabled || e.pointerType === 'touch') return;
    at = { x: e.clientX, y: e.clientY }; focused = false;
    if (e.buttons) return;                              // (dragging)
    point(e.target.nodeType === 1 ? e.target : null, false);
  }, { passive: true });
  document.addEventListener('pointermove', (e) => { if (e.pointerType !== 'touch') at = { x: e.clientX, y: e.clientY }; }, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => { release(); hide(); });
  document.addEventListener('pointerdown', hide, { capture: true, passive: true });
  document.addEventListener('keydown', hide, true);      // (Escape too: whatever else it does still happens)
  document.addEventListener('scroll', hide, { capture: true, passive: true });
  window.addEventListener('blur', () => { release(); hide(); });
  document.addEventListener('focusin', (e) => {
    const n = e.target;
    if (!enabled || !n.matches) return;
    const f = find(n);
    if (f && f.text && (n.dataset.tipDesc !== undefined || !n.hasAttribute('aria-description'))) { n.setAttribute('aria-description', f.text); n.dataset.tipDesc = ''; }
    if (!n.matches(':focus-visible') || n.matches('input:not([type=range]):not([type=checkbox]):not([type=radio]), textarea, [contenteditable]')) return;   // (not over what is being typed)
    focused = true;
    point(n, true);
  });
  document.addEventListener('focusout', () => { if (focused) { focused = false; hide(); } });

  function set(on) {
    enabled = !!on;
    try { if (enabled) localStorage.removeItem(STORE); else localStorage.setItem(STORE, 'off'); } catch (e) { /* private mode */ }
    if (!enabled) { release(); hide(); }
  }
  window.Tips = { add, helpFor: (el) => { const f = find(el); return f ? { title: f.title, text: f.text } : null; }, on: () => enabled, set, hide };
})();
