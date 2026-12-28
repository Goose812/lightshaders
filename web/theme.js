/* Lightshaders – light and dark mode (phase 12). Loaded before the other scripts.

   The choice: "system" (follows prefers-color-scheme), "light" or "dark", per browser in localStorage
   ("roomlights.theme"); never sent to the server or a project. The inline script in index.html's <head> applies it
   before the first paint (no flash of the wrong mode); this file keeps it up to date afterwards.

   API, on window.theme (also window.Theme):
     theme.choice()           -> 'system' | 'light' | 'dark'      (what Settings › Appearance shows)
     theme.mode()             -> 'light' | 'dark'                 (what is applied: <html data-theme>)
     theme.set(choice)        stores and applies a choice; fires 'themechange' when the mode or the choice changes
     theme.color(name, alpha) -> a CSS colour string for a token of tokens.css, e.g. theme.color('--line'),
                                 theme.color('--text', 0.4) -> 'rgb(11 11 12 / 0.4)'. For canvases: read it when   (colour-ok)
                                 drawing (cached per mode), and draw again on 'themechange'.
     theme.font(kind, px, weight) -> a canvas font string: kind 'text' | 'head' | 'mono', e.g.
                                 theme.font('mono', 11) -> '400 11px "DM Mono", ui-monospace, ...'
     theme.onChange(fn)       calls fn({mode, choice}) on every change; returns a function that stops it.

   Event: window 'themechange' (CustomEvent, detail {mode, choice}) after <html data-theme> or the choice has changed
   (here, in another tab of this browser, or "System" following the OS setting). Redraw canvases on it.

   ?theme=light or ?theme=dark in the address (the dev pages, screenshots) sets the mode of that page only: it isn't
   stored, and other tabs' changes don't override it.

   The fallbacks below are used only when tokens.css isn't loaded (a dev page); they copy its values. */
(function () {
  'use strict';
  const KEY = 'roomlights.theme';
  const CHOICES = ['system', 'light', 'dark'];
  const root = document.documentElement;
  const media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  const FALLBACK = {                                          // colour-ok: theme.js's fallbacks (tokens.css's values)
    light: { '--bg': '#FFFFFF', '--surface': '#F6F6F7', '--surface-2': '#EDEDEF', '--line': '#E2E3E6', '--text': '#0B0B0C',   // colour-ok
      '--dim': '#5A5D66', '--accent': '#E0182D', '--on-accent': '#FFFFFF', '--line-strong': '#85888F', '--stage': '#0A0A0C', '--stage-accent': '#FF4D57' },   // colour-ok
    dark: { '--bg': '#0B0B0C', '--surface': '#161618', '--surface-2': '#212124', '--line': '#2C2D31', '--text': '#F3F3F4',   // colour-ok
      '--dim': '#A0A2AA', '--accent': '#FF4D57', '--on-accent': '#0B0B0C', '--line-strong': '#6B6E76', '--stage': '#0A0A0C', '--stage-accent': '#FF4D57' },   // colour-ok
  };
  const FONTS = {
    text: '"Inter", system-ui, "Segoe UI", sans-serif',
    head: '"Space Grotesk", system-ui, sans-serif',
    mono: '"DM Mono", ui-monospace, Consolas, monospace',
  };

  function stored() {
    let c = null;
    try { c = window.localStorage.getItem(KEY); } catch (e) { /* storage blocked: System */ }
    return CHOICES.includes(c) ? c : 'system';
  }
  const resolve = (c) => (c === 'light' || c === 'dark' ? c : (media && media.matches ? 'dark' : 'light'));

  const forced = (() => {                                    // ?theme=light|dark: this page only, not stored
    try { const q = new URLSearchParams(window.location.search).get('theme'); return q === 'light' || q === 'dark' ? q : null; } catch (e) { return null; }
  })();
  let choice = forced || stored();
  let cache = {};                                             // token -> value, for the mode applied
  const listeners = new Set();

  let metaFrame = 0;
  function apply(fire) {
    const mode = resolve(choice);
    const was = root.dataset.theme, wasChoice = root.dataset.themeChoice;
    root.dataset.theme = mode;
    root.dataset.themeChoice = choice;
    cache = {};
    // the browser's own bar: the sidebar's tone. Read after the next frame, so the switch itself doesn't wait for a
    // style recalculation of the whole page
    cancelAnimationFrame(metaFrame);
    metaFrame = requestAnimationFrame(() => {
      const meta = document.querySelector('meta[name="theme-color"]');
      if (!meta) return;
      const c = color('--surface');
      if (c && meta.content !== c) meta.content = c;
    });
    if (fire && (was !== mode || wasChoice !== choice)) {
      const detail = { mode, choice };
      for (const fn of listeners) { try { fn(detail); } catch (e) { console.error(e); } }
      window.dispatchEvent(new CustomEvent('themechange', { detail }));
    }
  }

  // '#RRGGBB' / '#RGB' / 'rgb(r g b / a)' / 'rgb(r, g, b)' -> [r, g, b, a]
  function parse(c) {
    let m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c);
    if (m) {
      const h = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1];
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
    }
    m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(c);
    if (m) {
      let a = m[4] == null ? 1 : parseFloat(m[4]);
      if (m[4] && m[4].endsWith('%')) a /= 100;
      return [+m[1], +m[2], +m[3], a];
    }
    return null;
  }

  function color(name, alpha) {
    const key = name + '|' + (alpha == null ? '' : alpha);
    if (key in cache) return cache[key];
    let v = getComputedStyle(root).getPropertyValue(name).trim();
    if (!v) v = (FALLBACK[root.dataset.theme === 'dark' ? 'dark' : 'light'][name]) || '';
    if (alpha != null && v) {
      const p = parse(v);
      if (p) v = 'rgb(' + p[0] + ' ' + p[1] + ' ' + p[2] + ' / ' + Math.round(p[3] * alpha * 1000) / 1000 + ')';   // colour-ok: a token with alpha
    }
    cache[key] = v;
    return v;
  }

  const api = {
    choice: () => choice,
    mode: () => resolve(choice),
    set(c) {
      if (!CHOICES.includes(c)) return;
      choice = c;
      try { if (c === 'system') window.localStorage.removeItem(KEY); else window.localStorage.setItem(KEY, c); } catch (e) { /* not kept */ }
      apply(true);
    },
    color,
    font: (kind, px, weight) => (weight || 400) + ' ' + (px || 13) + 'px ' + (FONTS[kind] || FONTS.text),
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };

  if (media) {
    const follow = () => { if (choice === 'system') apply(true); };
    if (media.addEventListener) media.addEventListener('change', follow); else if (media.addListener) media.addListener(follow);
  }
  window.addEventListener('storage', (e) => {                // another tab of this browser changed it
    if (e.key === KEY && !forced) { choice = stored(); apply(true); }
  });

  apply(false);
  window.theme = api;
  window.Theme = api;
})();
