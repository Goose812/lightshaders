/* Lightshaders – the shared slider (phase 12; docs/product/ui-style.md, "Sliders"). Loaded before every script
   that makes range inputs; the look is in controls.css.

   How it is applied: automatically. When this file runs it sets up every <input type="range"> in the page, and a
   MutationObserver sets up every range input added later, by any module, in markup or from a JS template. Nothing
   needs to be called. Slider.setup(input) and Slider.update(input) exist for code that wants to be explicit.

   What it does to an input:
   - keeps `--val` (the fill, 0%..100%) on the input and `--frac` (0..1) on its wrapper in step with its value:
     on 'input' and 'change', when its value, min or max attribute changes, and when a script sets input.value or
     input.valueAsNumber (the instance's setters are wrapped);
   - full form (the default): wraps the input in <span class="rng">, with the value tag above the thumb
     (<span class="rng-tag">) and the scale marks below (<span class="rng-marks">, at 0-25-50-75-100 % of the range).
     Both are aria-hidden: the input keeps its own name and value. Ids, classes and listeners stay on the input.

   Variants, by data-slider on the input (set before it is added to the page):
     (none) / "full"  the wrapper, the tag and the marks
     "compact"        the fill only, no wrapper: the node studio's cards, dense rows (show the number beside it)
     "vertical"       the fill only, upright (bottom = min): writing-mode is set by controls.css
     "fader"          as "vertical", with a wide thumb for a finger (the on-screen controller)
   Options for the full form:
     data-marks="off"            no marks (the tag stays; the wrapper gets .no-marks and is lower)
     data-marks="0,½,1"          own labels, spread evenly from min to max
     data-unit=" %"              appended to the tag's number, and to what a screen reader says (aria-valuetext)
   The marks fall on values the slider can take: 0-25-50-75-100 % of the range, each rounded to the step; if that
   doesn't give five different, evenly spaced marks, the two ends and the middle (rounded the same way).

   A full slider made by a script: the wrapper goes round it when the input is added to the page (the observer runs
   after the script's own task, before the next paint). Until then input.parentNode is the place the script put it.
   Code that needs the final structure right away (a sibling's position, a grid on the parent) sets data-slider
   before adding it (the compact, vertical and fader forms have no wrapper) or calls Slider.setup(input) straight
   after adding it.

   The number stays visible next to the label too ("Brightness 75 %"): that is the page's own <output>. */
(function () {
  'use strict';
  const SEL = 'input[type="range"]';
  const wraps = new WeakMap();                     // input -> { w: its .rng wrapper, tag, mk } (full form)
  const ownVT = new WeakSet();                     // inputs whose aria-valuetext this file wrote
  const ready = new WeakSet();                     // inputs set up
  const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  const descN = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'valueAsNumber');

  const kindOf = (input) => {
    const k = input.dataset.slider;
    return k === 'compact' || k === 'vertical' || k === 'fader' ? k : 'full';
  };
  const numAttr = (input, name, dflt) => {
    const v = parseFloat(input.getAttribute(name));
    return isFinite(v) ? v : dflt;
  };
  function decimals(input) {
    const st = input.getAttribute('step');
    if (!st || st === 'any') {
      const span = Math.abs(numAttr(input, 'max', 100) - numAttr(input, 'min', 0));
      return span <= 2 ? 2 : span <= 20 ? 1 : 0;
    }
    const s = String(parseFloat(st));
    return s.includes('.') ? Math.min(3, s.split('.')[1].length) : 0;
  }
  function fmt(input, v) {
    const d = decimals(input);
    const s = d ? v.toFixed(d).replace(/\.?0+$/, '') : String(Math.round(v));
    return s === '-0' ? '0' : s;
  }

  // the values of the default marks: 0-25-50-75-100 % of the range rounded to the step, or (when that doesn't give five
  // different, evenly spaced values) the ends and the middle
  function markValues(input, lo, hi) {
    const st = parseFloat(input.getAttribute('step'));
    const step = isFinite(st) && st > 0 ? st : 0;
    const snap = (v) => (step ? Math.min(hi, lo + Math.round((v - lo) / step) * step) : v);
    const at = (fs) => fs.map((f) => snap(lo + (hi - lo) * f));
    const five = at([0, 0.25, 0.5, 0.75, 1]);
    const even = five.every((v, i) => Math.abs(v - (lo + (hi - lo) * i / 4)) < 1e-9);
    if (even) return five;
    return at([0, 0.5, 1]).filter((v, i, a) => a.indexOf(v) === i);
  }
  function marks(input, w, box) {
    const lo = numAttr(input, 'min', 0), hi = numAttr(input, 'max', 100);
    const own = input.dataset.marks;
    const sig = [lo, hi, input.getAttribute('step') || '', own || ''].join('|');
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    box.replaceChildren();
    const off = own === 'off';
    box.hidden = off;
    w.classList.toggle('no-marks', off);
    if (off) return;
    const items = own
      ? own.split(',').map((x, i, a) => ({ text: x.trim(), at: a.length > 1 ? i / (a.length - 1) : 0 }))
      : markValues(input, lo, hi).map((v) => ({ text: fmt(input, v), at: hi > lo ? (v - lo) / (hi - lo) : 0 }));
    for (const it of items) {
      const m = document.createElement('span');
      m.className = 'rng-mark';
      m.style.setProperty('--at', String(Math.round(it.at * 10000) / 10000));
      m.textContent = it.text;
      box.append(m);
    }
  }

  function update(input) {
    if (!input) return;
    const lo = numAttr(input, 'min', 0), hi = numAttr(input, 'max', 100);
    const v = parseFloat(desc.get.call(input));
    const f = hi > lo && isFinite(v) ? Math.min(1, Math.max(0, (v - lo) / (hi - lo))) : 0;
    const pct = Math.round(f * 10000) / 100 + '%';
    if (input.style.getPropertyValue('--val') !== pct) input.style.setProperty('--val', pct);
    const unit = input.dataset.unit;
    if (unit && isFinite(v)) {                     // what a screen reader says: the number and its unit ("75 %")
      const vt = fmt(input, v) + unit;
      if (input.getAttribute('aria-valuetext') !== vt) input.setAttribute('aria-valuetext', vt);
      ownVT.add(input);
    } else if (ownVT.has(input)) { input.removeAttribute('aria-valuetext'); ownVT.delete(input); }
    const r = wraps.get(input);
    if (!r || input.parentNode !== r.w) return;
    r.w.style.setProperty('--frac', String(f));
    r.w.classList.toggle('is-disabled', input.disabled);
    const text = isFinite(v) ? fmt(input, v) + (unit || '') : '';
    if (r.tag.textContent !== text) r.tag.textContent = text;
    marks(input, r.w, r.mk);
  }

  function hook(input) {                           // programmatic value changes redraw too
    Object.defineProperty(input, 'value', {
      configurable: true, enumerable: true,
      get() { return desc.get.call(this); },
      set(x) { desc.set.call(this, x); update(this); },
    });
    if (descN) {
      Object.defineProperty(input, 'valueAsNumber', {
        configurable: true, enumerable: true,
        get() { return descN.get.call(this); },
        set(x) { descN.set.call(this, x); update(this); },
      });
    }
  }

  function wrap(input) {
    let r = wraps.get(input);
    if (!r) {
      const w = document.createElement('span');
      w.className = 'rng';
      const tag = document.createElement('span');
      tag.className = 'rng-tag';
      tag.setAttribute('aria-hidden', 'true');
      const mk = document.createElement('span');
      mk.className = 'rng-marks';
      mk.setAttribute('aria-hidden', 'true');
      w.append(tag, mk);
      r = { w, tag, mk };
      wraps.set(input, r);
    }
    const w = r.w;
    if (input.parentNode && input.parentNode !== w) {
      input.parentNode.insertBefore(w, input);
      w.insertBefore(input, w.firstChild);
    }
  }

  function setup(input) {
    if (!input || input.type !== 'range') return;
    if (!ready.has(input)) { ready.add(input); hook(input); }
    if (kindOf(input) === 'full') wrap(input);
    else {                                         // switched to a form without the wrapper: take it out again
      const r = wraps.get(input);
      if (r && input.parentNode === r.w) { r.w.parentNode.insertBefore(input, r.w); r.w.remove(); }
    }
    update(input);
  }
  function setupIn(node) {
    if (!(node instanceof HTMLElement)) return;    // text, comments and SVG (the 3D view's HUD redraws often) hold no inputs
    if (node.matches(SEL)) setup(node);
    else if (node.firstElementChild) node.querySelectorAll(SEL).forEach(setup);
  }

  // user input (also inputs not set up yet: set them up on first use)
  const onInput = (e) => { const t = e.target; if (t && t.type === 'range') { if (!ready.has(t)) setup(t); else update(t); } };
  document.addEventListener('input', onInput, true);
  document.addEventListener('change', onInput, true);

  const mo = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'childList') { if (m.target instanceof HTMLElement) m.addedNodes.forEach(setupIn); }
      else if (m.target.type === 'range' && m.target.tagName === 'INPUT') {
        if (m.attributeName === 'data-slider' || !ready.has(m.target)) setup(m.target); else update(m.target);
      }
    }
  });
  mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true,
    attributeFilter: ['value', 'min', 'max', 'step', 'disabled', 'data-slider', 'data-marks', 'data-unit'] });
  document.querySelectorAll(SEL).forEach(setup);

  window.Slider = { setup, update, setupAll: (root) => setupIn(root || document.documentElement) };
})();
