/* Lightshaders – the site's own colour picker (phase 9). Replaces the browser's colour dialog (on Windows the
   "Colour" dialog with Basic/Custom colours) for every <input type="color"> on the page, the ones made later too.

   How: capturing click and keydown handlers on the document catch the activation of a colour input before the
   browser's default action, cancel it (so the native dialog never opens) and open this popover instead. The
   picker writes the value back to the input and dispatches the same events the native dialog does: `input`
   while a value changes (coalesced to one per frame), `change` when a gesture ends (pointer released, a key
   released, a field committed, a swatch picked). So the code that owns the input (Quick effect, node colour
   parameters, group colours, pad colours) needs no change. Escape restores the value the input had when the
   picker opened (with `input`, and `change` if a change had been committed); Enter, the OK button or a press
   outside keep the current value. Owners that re-render while the picker is open are followed: a detached
   input is looked up again by its id, data-fid, data-focus-key or label.

   Desktop: a popover next to the input, kept inside the visible viewport (at any zoom). Narrow screens and
   short touch screens: a bottom sheet. The last 12 colours used are kept in localStorage.
   window.ColorPicker = { open(input), close(keep), isOpen() } for tests and other scripts. */
(function () {
  'use strict';

  const STR = {
    en: {
      title: 'Colour', title_of: 'Colour: {name}', sv: 'Saturation and value', sv_text: 'Saturation {s} %, value {v} %',
      sv_help: 'Left and right arrows change the saturation, up and down the value. Shift: steps of 10.',
      hue: 'Hue', hue_text: 'Hue {h} degrees', hex: 'Hex', r: 'Red', g: 'Green', b: 'Blue', h: 'Hue (degrees)', s: 'Saturation (%)', v: 'Value (%)',
      before: 'Before', after: 'After', before_btn: 'Back to the colour before: {hex}', after_lbl: 'The new colour: {hex}',
      led: 'LED colours', recent: 'Recent', recent_none: 'Colours you pick appear here.',
      cancel: 'Cancel', ok: 'OK', close: 'Close',
      names: ['Warm white', 'Amber', 'Red', 'Magenta', 'Violet', 'Blue', 'Cyan', 'Green', 'Lime'],
    },
    sv: {
      title: 'Färg', title_of: 'Färg: {name}', sv: 'Mättnad och ljushet', sv_text: 'Mättnad {s} %, ljushet {v} %',
      sv_help: 'Vänster- och högerpil ändrar mättnaden, upp- och nedpil ljusheten. Skift: steg om 10.',
      hue: 'Nyans', hue_text: 'Nyans {h} grader', hex: 'Hex', r: 'Röd', g: 'Grön', b: 'Blå', h: 'Nyans (grader)', s: 'Mättnad (%)', v: 'Ljushet (%)',
      before: 'Före', after: 'Efter', before_btn: 'Tillbaka till färgen före: {hex}', after_lbl: 'Den nya färgen: {hex}',
      led: 'LED-färger', recent: 'Senaste', recent_none: 'Färger du väljer hamnar här.',
      cancel: 'Avbryt', ok: 'OK', close: 'Stäng',
      names: ['Varmvitt', 'Bärnsten', 'Röd', 'Magenta', 'Violett', 'Blå', 'Cyan', 'Grön', 'Lime'],
    },
  };
  // saturated primaries and mixes render cleanly on RGB LEDs; warm white keeps blue low (RGB white looks cold)
  const LED = ['#ffb46b', '#ff9000', '#ff0000', '#ff00ff', '#7a00ff', '#0000ff', '#00ffff', '#00ff00', '#cafe03'];   // colour-ok: LED colours
  const RECENT_KEY = 'roomlights.colours.recent', RECENT_MAX = 12;
  const SHEET_MQ = '(max-width: 560px), (pointer: coarse) and (max-height: 500px)';

  const lang = () => (/^sv\b/i.test(document.documentElement.lang || '') ? 'sv' : 'en');
  let L = STR.en;
  const T = (k, vars) => String(L[k] != null ? L[k] : STR.en[k]).replace(/\{(\w+)\}/g, (m, x) => (vars && vars[x] != null ? vars[x] : m));

  // ---------------------------------------------------------------- colour maths (h 0..360, s and v 0..1)
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const hex2 = (n) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0');
  const rgbHex = (r, g, b) => '#' + hex2(r) + hex2(g) + hex2(b);
  function parseHex(s) {
    let m = /^\s*#?([0-9a-f]{6})\s*$/i.exec(String(s || ''));
    if (m) return '#' + m[1].toLowerCase();
    m = /^\s*#?([0-9a-f])([0-9a-f])([0-9a-f])\s*$/i.exec(String(s || ''));
    return m ? ('#' + m[1] + m[1] + m[2] + m[2] + m[3] + m[3]).toLowerCase() : null;
  }
  const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  function hsvRgb(h, s, v) {
    const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
    return [f(5) * 255, f(3) * 255, f(1) * 255];
  }
  function rgbHsv(r, g, b, keep) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = keep ? keep.h : 0;
    if (d > 0) {
      h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
      h = (h * 60 + 360) % 360;
    }
    // greys keep their hue, black keeps hue and saturation: moving back out of a corner restores the colour
    const s = mx > 0 ? (d > 0 ? d / mx : 0) : keep ? keep.s : 0;
    return { h, s, v: mx };
  }

  // ---------------------------------------------------------------- recent colours
  function recent() {
    try {
      const a = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
      return Array.isArray(a) ? a.map(parseHex).filter(Boolean).slice(0, RECENT_MAX) : [];
    } catch (e) { return []; }
  }
  function remember(hex) {
    const a = [hex].concat(recent().filter((x) => x !== hex)).slice(0, RECENT_MAX);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(a)); } catch (e) { /* private mode: not kept */ }
  }

  // ---------------------------------------------------------------- DOM helper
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
  // the close icon from the page's sprite (index.html); a plain × where there is none (graph-dev.html)
  function closeIcon() {
    if (!document.getElementById('i-close')) return '×';
    const NS = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('class', 'ic'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('focusable', 'false');
    const u = document.createElementNS(NS, 'use');
    u.setAttribute('href', '#i-close');
    s.append(u);
    return s;
  }
  let uid = 0;

  // the accessible name of an input: aria-label, aria-labelledby, a <label>, or its title
  function labelOf(inp) {
    const a = inp.getAttribute('aria-label');
    if (a && a.trim()) return a.trim();
    const by = inp.getAttribute('aria-labelledby');
    if (by) {
      const t = by.split(/\s+/).map((id) => { const n = document.getElementById(id); return n ? n.textContent.trim() : ''; }).filter(Boolean).join(' ');
      if (t) return t;
    }
    const lb = (inp.labels && inp.labels[0]) || null;
    if (lb && lb.textContent.trim()) return lb.textContent.trim();
    return (inp.title || '').trim();
  }
  // the heading: the input's label when it already names the colour ("Colour of Beams", "Pad colour when on",
  // "Färg på Ring"), "Colour: <label>" otherwise, plain "Colour" for a bare "Color"; English in the site's spelling
  function titleFor(name) {
    let n = String(name || '').trim().replace(/\s+/g, ' ');
    if (lang() === 'en') n = n.replace(/\b([Cc])olor/g, '$1olour');
    if (!n || /^(colou?r|färg)$/i.test(n)) return T('title');
    if (/(^|[^a-zåäö])(colou?r|färg)/i.test(n)) return n;
    return T('title_of', { name: n });
  }
  // how to find the same input again after its owner re-rendered it
  function finderOf(inp) {
    const sel = [];
    if (inp.id) sel.push('#' + CSS.escape(inp.id));
    for (const a of ['data-fid', 'data-focus-key', 'aria-label']) {
      const v = inp.getAttribute(a);
      if (v) sel.push('input[type="color"][' + a + '="' + CSS.escape(v) + '"]');
    }
    return sel;
  }

  // ---------------------------------------------------------------- the open picker
  let P = null;          // { input, finder, orig, h, s, v, sent, committed, root, ... }

  const isColour = (t) => !!t && t.tagName === 'INPUT' && String(t.type).toLowerCase() === 'color';
  const hexNow = () => rgbHex(...hsvRgb(P.h, P.s, P.v));

  function target() {
    if (P.input.isConnected) return P.input;
    for (const s of P.finder) {
      let n = null;
      try { n = document.querySelector(s); } catch (e) { n = null; }
      if (isColour(n)) { P.input = n; return n; }
    }
    return P.input;
  }
  function fire(type, hex) {
    const inp = target();
    inp.value = hex;
    inp.dispatchEvent(new Event(type, { bubbles: true }));
  }
  // `input` at most once per frame while dragging; `change` at the end of a gesture
  function sendInput() {
    if (!P || P.raf) return;
    P.raf = requestAnimationFrame(flush);
  }
  function flush() {
    if (!P) return;
    if (P.raf) { cancelAnimationFrame(P.raf); P.raf = 0; }
    const hex = hexNow();
    if (hex !== P.sent) { P.sent = hex; P.told = true; fire('input', hex); }
  }
  function commit() {
    if (!P) return;
    flush();
    if (P.sent !== P.committed) { P.committed = P.sent; fire('change', P.sent); }
  }

  function open(inp) {
    if (!isColour(inp) || inp.disabled) return;
    if (P) close(true, false);
    L = STR[lang()];
    const orig = parseHex(inp.value) || '#000000';   // colour-ok: an LED colour (off)
    const [r, g, b] = hexRgb(orig);
    P = Object.assign({ input: inp, finder: finderOf(inp), orig, sent: orig, committed: orig, raf: 0 }, rgbHsv(r, g, b));
    build();
    const host = inp.closest('dialog[open]') || document.body;     // inside a modal dialog: in it, or it'd be inert
    host.append(P.back, P.root);
    update();
    place();
    requestAnimationFrame(() => { if (P) { P.root.classList.add('is-in'); P.back.classList.add('is-in'); } });
    P.sv.focus({ preventScroll: true });
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('keydown', onDocKey, true);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, { capture: true, passive: true });
    window.addEventListener('hashchange', onGone);
    window.addEventListener('popstate', onGone);
    if (window.visualViewport) { visualViewport.addEventListener('resize', place); visualViewport.addEventListener('scroll', place); }
    P.watch = setInterval(() => { if (P && !anchored()) onGone(); }, 300);   // the input went away without a scroll or resize
  }
  // the input is still on the page and shown (an opacity-0 input over a swatch counts as shown)
  function anchored() {
    const inp = target();
    return inp.isConnected && inp.getClientRects().length > 0 && !inp.closest('[hidden], [inert]');
  }
  // another page (a route change, Back) or the input is gone: nothing to edit any more, so back to the value before
  function onGone() { if (P) close(false, false); }
  // Escape with the focus outside the picker (after a click on the page) closes the picker first, not what's under it
  function onDocKey(e) {
    if (!P || e.key !== 'Escape' || P.root.contains(e.target)) return;    // inside: onKey has it
    e.preventDefault(); e.stopPropagation();
    close(false);
  }

  // OK: the colour shown, also when it is the one the picker opened with ("colorok": for a page where that was only a guess)
  function ok() { const inp = P && target(); close(true); if (inp) inp.dispatchEvent(new CustomEvent('colorok')); }

  // keep: true = the current value stays (OK, Enter, outside), false = back to the value before (Escape, Cancel)
  function close(keep, refocus) {
    if (!P) return;
    const p = P;
    if (keep) {
      commit();
      if (p.committed !== p.orig) remember(p.committed);
    } else if (p.told && !target().dispatchEvent(new CustomEvent('colorcancel', { cancelable: true }))) {
      if (p.raf) cancelAnimationFrame(p.raf);
      target().value = p.orig;                                  // (the page puts back what was there itself: programmer.js)
    } else {
      if (p.raf) { cancelAnimationFrame(p.raf); p.raf = 0; }
      if (p.sent !== p.orig) { p.sent = p.orig; fire('input', p.orig); }
      if (p.committed !== p.orig) { p.committed = p.orig; fire('change', p.orig); }
    }
    const inp = target();
    P = null;
    clearInterval(p.watch);
    document.removeEventListener('pointerdown', onOutside, true);
    document.removeEventListener('keydown', onDocKey, true);
    window.removeEventListener('resize', place);
    window.removeEventListener('scroll', place, { capture: true });
    window.removeEventListener('hashchange', onGone);
    window.removeEventListener('popstate', onGone);
    if (window.visualViewport) { visualViewport.removeEventListener('resize', place); visualViewport.removeEventListener('scroll', place); }
    p.root.remove(); p.back.remove();
    if (refocus !== false && inp && inp.isConnected) inp.focus({ preventScroll: true });
  }

  function onOutside(e) {
    if (!P) return;
    const t = e.target;
    if (P.root.contains(t)) return;
    if (t === P.back) return;                                // the sheet's dim layer: its own click closes, so the tap can't land on the page below
    if (t === target()) return;                              // the input itself: its click toggles
    close(true, false);                                      // a press elsewhere keeps the colour; the press goes on
  }

  // ---------------------------------------------------------------- building
  function build() {
    const id = 'cp' + (++uid);
    const name = labelOf(P.input);
    P.back = el('div', { class: 'cp-back', 'aria-hidden': 'true', onclick: () => close(true) });
    const knob = el('span', { class: 'cp-sv-knob' });
    P.sv = el('div', { class: 'cp-sv', tabindex: '0', role: 'slider', 'aria-label': T('sv'), 'aria-describedby': id + 'help',
      'aria-valuemin': '0', 'aria-valuemax': '100' }, el('span', { class: 'cp-sv-w' }), el('span', { class: 'cp-sv-k' }), knob);
    P.svKnob = knob;
    const hk = el('span', { class: 'cp-hue-knob' });
    P.hue = el('div', { class: 'cp-hue', tabindex: '0', role: 'slider', 'aria-label': T('hue'), 'aria-valuemin': '0', 'aria-valuemax': '360' }, hk);
    P.hueKnob = hk;
    drag(P.sv, (x, y) => { P.s = x; P.v = 1 - y; });
    drag(P.hue, (x) => { P.h = Math.min(359.9, x * 360); });
    P.sv.addEventListener('keydown', (e) => arrows(e, (dx, dy) => { P.s = clamp(P.s + dx / 100, 0, 1); P.v = clamp(P.v - dy / 100, 0, 1); }));
    P.hue.addEventListener('keydown', (e) => arrows(e, (dx, dy, abs) => { P.h = abs != null ? abs : clamp(P.h + dx - dy, 0, 359.9); }, true));
    for (const n of [P.sv, P.hue]) n.addEventListener('keyup', (e) => { if (/^(Arrow|Page|Home|End)/.test(e.key)) commit(); });

    P.before = el('button', { type: 'button', class: 'cp-before', onclick: () => { setHex(P.orig); commit(); update(); } },
      el('span', { class: 'cp-cmp-lbl', text: T('before') }));
    P.after = el('span', { class: 'cp-after', role: 'img' }, el('span', { class: 'cp-cmp-lbl', text: T('after') }));
    P.hex = field('hex', T('hex'), 'text', { maxlength: '7', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off' });
    const num = (k, max) => field(k, T(k), 'number', { min: '0', max: String(max), step: '1', inputmode: 'numeric' });
    P.f = { r: num('r', 255), g: num('g', 255), b: num('b', 255), h: num('h', 360), s: num('s', 100), v: num('v', 100) };

    const sw = (hex, nm) => el('button', { type: 'button', class: 'cp-sw', style: '--c:' + hex, 'data-hex': hex,
      'aria-label': nm ? nm + ', ' + hex : hex, title: nm ? nm + ' · ' + hex : hex,
      onclick: () => { setHex(hex); commit(); update(); } });
    const rec = recent();
    P.root = el('div', { class: 'cp', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': id + 'title', onkeydown: onKey },
      el('div', { class: 'cp-head' },
        el('span', { class: 'cp-title', id: id + 'title', text: titleFor(name) }),
        el('button', { type: 'button', class: 'icon-only cp-x', 'aria-label': T('close'), title: T('close'), onclick: () => close(true) }, closeIcon())),
      P.sv,
      el('span', { class: 'cp-sr', id: id + 'help', text: T('sv_help') }),
      P.hue,
      el('div', { class: 'cp-row' },
        el('div', { class: 'cp-cmp' }, P.before, P.after),
        P.hex.wrap),
      el('div', { class: 'cp-nums' }, P.f.r.wrap, P.f.g.wrap, P.f.b.wrap),
      el('div', { class: 'cp-nums' }, P.f.h.wrap, P.f.s.wrap, P.f.v.wrap),
      el('div', { class: 'cp-group', role: 'group', 'aria-label': T('led') },
        el('span', { class: 'cp-lbl', 'aria-hidden': 'true', text: T('led') }),
        el('div', { class: 'cp-sws' }, LED.map((hx, i) => sw(hx, L.names[i])))),
      el('div', { class: 'cp-group', role: 'group', 'aria-label': T('recent') },
        el('span', { class: 'cp-lbl', 'aria-hidden': 'true', text: T('recent') }),
        rec.length ? el('div', { class: 'cp-sws cp-sws-recent' }, rec.map((hx) => sw(hx))) : el('span', { class: 'cp-none', text: T('recent_none') })),
      el('div', { class: 'cp-actions' },
        el('button', { type: 'button', class: 'btn cp-btn', onclick: () => close(false), text: T('cancel') }),
        el('button', { type: 'button', class: 'btn btn-primary cp-btn cp-btn-ok', onclick: ok, text: T('ok') })));
    P.root.style.setProperty('--orig', P.orig);
  }

  function field(key, label, type, attrs) {
    const inp = el('input', Object.assign({ type, class: 'cp-in', 'aria-label': label, 'data-k': key }, attrs));
    const wrap = el('label', { class: 'cp-field cp-field-' + key }, el('span', { class: 'cp-lbl', 'aria-hidden': 'true', text: key === 'hex' ? '#' : key.toUpperCase() }), inp);
    // (a focused field blurs while the picker is taken down: its late change finds P gone and does nothing)
    inp.addEventListener('input', () => { if (P && fromField(key, inp.value)) { update(key); sendInput(); } });
    inp.addEventListener('change', () => { if (!P) return; fromField(key, inp.value); commit(); update(); });
    inp.addEventListener('focus', () => inp.select());
    return { inp, wrap };
  }
  // a typed value -> the colour; false while it isn't a value yet (half a hex code, an empty field)
  function fromField(key, raw) {
    if (key === 'hex') { const h = parseHex(raw); if (!h) return false; setHex(h); return true; }
    if (String(raw).trim() === '' || !isFinite(+raw)) return false;
    const n = +raw;
    if ('rgb'.includes(key)) {
      const c = hsvRgb(P.h, P.s, P.v).map(Math.round);
      c['rgb'.indexOf(key)] = clamp(Math.round(n), 0, 255);
      Object.assign(P, rgbHsv(c[0], c[1], c[2], P));
    } else if (key === 'h') P.h = clamp(n, 0, 360) % 360;
    else P[key] = clamp(n, 0, 100) / 100;
    return true;
  }
  function setHex(hex) {
    const [r, g, b] = hexRgb(hex);
    Object.assign(P, rgbHsv(r, g, b, P));
  }

  // pointer drags on the square and the hue bar: x, y in 0..1
  function drag(node, set) {
    node.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      node.focus({ preventScroll: true });
      try { node.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
      const at = (ev) => {
        const r = node.getBoundingClientRect();
        set(clamp((ev.clientX - r.left) / r.width, 0, 1), clamp((ev.clientY - r.top) / r.height, 0, 1));
        update(); sendInput();
      };
      at(e);
      const move = (ev) => { if (ev.pointerId === e.pointerId) at(ev); };
      const up = (ev) => {
        if (ev.pointerId !== e.pointerId) return;
        node.removeEventListener('pointermove', move); node.removeEventListener('pointerup', up); node.removeEventListener('pointercancel', up);
        commit();
      };
      node.addEventListener('pointermove', move); node.addEventListener('pointerup', up); node.addEventListener('pointercancel', up);
    });
  }
  function arrows(e, step, isHue) {
    const big = e.shiftKey ? 10 : 1;
    const k = e.key;
    if (k === 'ArrowLeft') step(-big, 0);
    else if (k === 'ArrowRight') step(big, 0);
    else if (k === 'ArrowUp') step(0, -big);
    else if (k === 'ArrowDown') step(0, big);
    else if (k === 'PageUp') step(0, -10);
    else if (k === 'PageDown') step(0, 10);
    else if (isHue && k === 'Home') step(0, 0, 0);
    else if (isHue && k === 'End') step(0, 0, 359);
    else return;
    e.preventDefault();
    update(); sendInput();
  }

  function onKey(e) {
    e.stopPropagation();                                     // the page's own shortcuts stay out of it
    if (e.key === 'Escape') { e.preventDefault(); close(false); return; }
    if (e.key === 'Enter' && !e.isComposing) {
      if (e.target.tagName === 'BUTTON') return;             // Enter on a button presses it
      e.preventDefault();
      if (e.target.classList.contains('cp-in')) fromField(e.target.dataset.k, e.target.value);
      ok();
      return;
    }
    if (e.key === 'Tab') {                                   // focus stays inside while it's open
      const f = Array.from(P.root.querySelectorAll('button, input, [tabindex="0"]')).filter((n) => !n.disabled && n.offsetParent !== null);
      if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
    }
  }

  // ---------------------------------------------------------------- showing the state
  function update(except) {
    if (!P) return;
    const rgb = hsvRgb(P.h, P.s, P.v).map(Math.round), hex = rgbHex(...rgb);
    const pure = rgbHex(...hsvRgb(P.h, 1, 1));
    P.root.style.setProperty('--hue', pure);
    P.root.style.setProperty('--cur', hex);
    P.svKnob.style.left = (P.s * 100) + '%';
    P.svKnob.style.top = ((1 - P.v) * 100) + '%';
    P.hueKnob.style.left = (P.h / 360 * 100) + '%';
    const sp = Math.round(P.s * 100), vp = Math.round(P.v * 100), hd = Math.round(P.h) % 360;
    P.sv.setAttribute('aria-valuenow', String(sp));
    P.sv.setAttribute('aria-valuetext', T('sv_text', { s: sp, v: vp }));
    P.hue.setAttribute('aria-valuenow', String(hd));
    P.hue.setAttribute('aria-valuetext', T('hue_text', { h: hd }));
    P.before.setAttribute('aria-label', T('before_btn', { hex: P.orig }));
    P.before.title = T('before_btn', { hex: P.orig });
    P.after.setAttribute('aria-label', T('after_lbl', { hex }));
    const vals = { hex: hex.slice(1), r: rgb[0], g: rgb[1], b: rgb[2], h: hd, s: sp, v: vp };
    for (const [k, v] of Object.entries(vals)) {
      if (k === except) continue;
      const inp = k === 'hex' ? P.hex.inp : P.f[k].inp;
      if (inp.value !== String(v)) inp.value = String(v);
    }
    P.root.querySelectorAll('.cp-sw').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.hex === hex)));
  }

  // the input with what's drawn next to it in its own small wrapper (a swatch and hex, a label and its preview)
  function anchorRect(inp) {
    const a = inp.getBoundingClientRect(), par = inp.parentElement;
    const pr = par ? par.getBoundingClientRect() : null;
    if (pr && pr.width <= 380 && pr.height <= 90 && pr.width >= a.width && pr.height >= a.height) return pr;
    return a.width && a.height ? a : pr || a;
  }
  // next to the input, inside the visible viewport; a bottom sheet on phones
  function place() {
    if (!P) return;
    if (!anchored()) { onGone(); return; }
    const sheet = matchMedia(SHEET_MQ).matches;
    P.root.classList.toggle('is-sheet', sheet);
    P.back.classList.toggle('is-sheet', sheet);
    const st = P.root.style;
    if (sheet) { st.left = st.top = st.maxHeight = ''; return; }
    const vv = window.visualViewport;
    const vx = vv ? vv.offsetLeft : 0, vy = vv ? vv.offsetTop : 0;
    const vw = vv ? vv.width : document.documentElement.clientWidth, vh = vv ? vv.height : window.innerHeight;
    const m = 8;
    st.maxHeight = Math.max(160, vh - 2 * m) + 'px';
    const w = P.root.offsetWidth, h = Math.min(P.root.scrollHeight, vh - 2 * m);
    const a = anchorRect(target());
    // beside the input first (its own swatch or "shows as" preview stays visible), then below, then above
    const right = vx + vw - a.right - m, leftRoom = a.left - vx - m, below = vy + vh - a.bottom - m, above = a.top - vy - m;
    let top, left;
    if (right >= w + 8 || leftRoom >= w + 8) {
      left = right >= w + 8 ? a.right + 8 : a.left - w - 8;
      top = a.top - 12;                                      // the title level with the input, moved up if it runs off
    } else if (below >= h + 6) { top = a.bottom + 6; left = a.left; }
    else if (above >= h + 6) { top = a.top - h - 6; left = a.left; }
    else { top = below >= above ? vy + vh - m - h : vy + m; left = a.left; }
    top = clamp(top, vy + m, Math.max(vy + m, vy + vh - m - h));
    left = clamp(left, vx + m, Math.max(vx + m, vx + vw - m - w));
    st.left = Math.round(left) + 'px';
    st.top = Math.round(top) + 'px';
  }

  // ---------------------------------------------------------------- catching the colour inputs
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (!isColour(t)) return;
    e.preventDefault();                                      // no native dialog
    if (P && P.input === t) { if (e.detail > 0) close(true); return; }   // a second press closes; a key's click is ignored
    open(t);
  }, true);
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (!isColour(t) || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (!e.repeat) open(t); }
  }, true);

  if (window.Tips) window.Tips.add('colorpicker', STR);      // (hover help)
  window.ColorPicker = {
    open,
    close: (keep) => close(keep !== false),
    isOpen: () => !!P,
    _test: { parseHex, hsvRgb, rgbHsv, rgbHex, titleFor: (name) => { L = STR[lang()]; return titleFor(name); } },
  };
})();
