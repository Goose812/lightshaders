/* Lightshaders – the Code node's text (graph.js): its pins, its colours and the box it's written in.

     Hlsl.signature(source) -> {inputs: [{name, type, default, auto}], outputs: [{name, type}]}, or null while main's
       first line can't be read. The same answer as the server's compiler (hlsl.py) for code that compiles;
       tests/test_hlsl.py checks that.
     Hlsl.editor({value, label, onInput(text), onPause(text)}) -> an element with .setValue(text), .setError(line | 0),
       .focusCode() and .flush(). onUndo(redo): Ctrl+Z or Ctrl+Y in a text not typed in since it was set. Tab indents (Shift+Tab takes it back), Enter keeps the indent, Esc leaves (graph.js). */
'use strict';

(() => {
  const TOKEN = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|((?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?[fFhH]?)|([A-Za-z_][A-Za-z0-9_]*)|(\s+)|([\s\S])/g;
  const TYPE = /^(?:float|half|int|bool)[1-4]?$|^void$/;
  const WORDS = new Set(('if else for while do return break continue static const in out inout void true false struct switch discard '
    + 'cbuffer uniform uint double').split(' '));
  const BUILTINS = { pos: 3, uv: 2, time: 1, beats: 1, index: 1, leds: 1, tube: 1, tubes: 1 };
  const VALUES = new Set([...Object.keys(BUILTINS), 'PI', 'TAU']);
  const FUNCTIONS = new Set(('abs acos all any asin atan atan2 ceil clamp cos cosh cross degrees distance dot exp exp2 floor fmod frac hsv length lerp '
    + 'log log10 log2 mad max min noise normalize palette pow radians rcp reflect round rsqrt saturate sign sin sinh smoothstep sqrt step tan '
    + 'tanh trunc').split(' '));
  const PIN = ['', 'float', 'vec2', 'vec3'];
  const MAX_INPUTS = 12, MAX_OUTPUTS = 4, MAX_TEXT = 200000, MAX_LEVELS = 30;

  function tokens(src) {                                  // [kind, text], without spaces and comments
    const out = [];
    for (const m of String(src).matchAll(TOKEN)) {
      if (m[2] !== undefined) out.push(['num', m[2]]);
      else if (m[3] !== undefined) out.push(['name', m[3]]);
      else if (m[5] !== undefined) out.push(['op', m[5]]);
    }
    return out;
  }

  // a default: plain numbers, like 1.5, -2 or float3(1, 0, 0). -> number, [numbers] or null
  function literal(tk, n) {
    let i = 0, level = 0;
    const text = () => (tk[i] ? tk[i][1] : '');
    function one() {
      if (++level > MAX_LEVELS) return null;
      if (text() === '-') { i++; const v = one(); return v === null ? null : -v; }
      if (text() === '+') { i++; return one(); }
      if (text() === '(') { i++; const v = one(); if (text() !== ')') return null; i++; return v; }
      if (!tk[i] || tk[i][0] !== 'num') return null;
      const v = parseFloat(tk[i++][1]);
      return Math.abs(v) <= 1e9 ? v : null;
    }
    let vals;
    const vector = n > 1 && tk.findIndex((x) => x[1] === 'float' + n || x[1] === 'half' + n);
    if (n > 1 && vector >= 0) {
      if (vector > MAX_LEVELS) return null;
      while (i < vector) if (text() === '(') i++; else return null;
      i++;
      if (text() !== '(') return null;
      vals = [];
      do { i++; level = 0; const v = one(); if (v === null) return null; vals.push(v); } while (text() === ',');
      for (let k = 0; k <= vector; k++) { if (text() !== ')') return null; i++; }
    } else vals = [one()];
    if (i !== tk.length || vals[0] === null) return null;
    if (vals.length === 1) while (vals.length < n) vals.push(vals[0]);
    return vals.length !== n ? null : n > 1 ? vals : vals[0];
  }

  function signature(src) {
    const tk = tokens(src);
    let depth = 0, at = -1;
    for (let i = 1; i < tk.length && at < 0; i++) {
      const s = tk[i][1];
      if (s === '{' || s === '(') depth++;
      else if (s === '}' || s === ')') depth--;
      else if (s === 'main' && depth === 0 && tk[i + 1] && tk[i + 1][1] === '(') at = i;
    }
    if (at < 0) return null;
    const size = (type) => { const m = /^(?:float|half)([1-3]?)$/.exec(type); return m ? +(m[1] || 1) : 0; };
    const inputs = [], outputs = [], names = new Set();
    const ret = tk[at - 1][1];
    if (ret !== 'void') {
      if (!size(ret)) return null;
      outputs.push({ name: 'result', type: size(ret) === 3 ? 'color' : PIN[size(ret)] });
    }
    const parts = [[]];
    let end = -1;
    for (let i = at + 2, d = 0; i < tk.length; i++) {
      const s = tk[i][1];
      if (s === '{' || s === ';') return null;
      if (s === ')' && d === 0) { end = i; break; }
      if (s === '(') d++;
      if (s === ')') d--;
      if (s === ',' && d === 0) parts.push([]); else parts[parts.length - 1].push(tk[i]);
    }
    if (end < 0) return null;
    if (parts.length === 1 && (!parts[0].length || (parts[0].length === 1 && parts[0][0][1] === 'void'))) parts.length = 0;
    for (const p of parts) {
      let way = 'in', i = 0;
      while (p[i] && ['in', 'out', 'inout', 'const'].includes(p[i][1])) { if (p[i][1] !== 'const') way = p[i][1]; i++; }
      const n = p[i] ? size(p[i][1]) : 0, nm = p[i + 1];
      if (!n || way === 'inout' || !nm || nm[0] !== 'name' || WORDS.has(nm[1]) || TYPE.test(nm[1]) || nm[1].length > 32
        || nm[1][0] === '_' || nm[1] === 'source' || nm[1] === 'result' || names.has(nm[1])) return null;
      names.add(nm[1]);
      const rest = p.slice(i + 2);
      if (rest.length && rest[0][1] !== '=') return null;
      if (way === 'out') { outputs.push({ name: nm[1], type: n === 3 ? 'color' : PIN[n] }); continue; }
      const def = rest.length ? literal(rest.slice(1), n) : n > 1 ? Array(n).fill(0) : 0;
      if (def === null) return null;
      inputs.push({ name: nm[1], type: PIN[n], default: def, auto: !rest.length && Object.hasOwn(BUILTINS, nm[1]) && BUILTINS[nm[1]] === n });
    }
    return outputs.length && inputs.length <= MAX_INPUTS && outputs.length <= MAX_OUTPUTS ? { inputs, outputs } : null;
  }

  // the code as coloured spans (textContent only: the text can come from anyone)
  function paint(el, src) {
    const frag = document.createDocumentFragment();
    let plain = '';
    const flush = () => { if (plain) { frag.append(plain); plain = ''; } };
    for (const m of src.matchAll(TOKEN)) {
      const s = m[0];
      const cls = m[1] !== undefined ? 'c' : m[2] !== undefined ? 'n'
        : m[3] === undefined ? '' : TYPE.test(s) ? 't' : WORDS.has(s) ? 'k' : FUNCTIONS.has(s) ? 'f' : VALUES.has(s) ? 'v' : '';
      if (!cls) { plain += s; continue; }
      flush();
      const span = document.createElement('span');
      span.className = 'hl-' + cls;
      span.textContent = s;
      frag.append(span);
    }
    flush();
    frag.append('\n');
    el.replaceChildren(frag);
  }

  function editor(o) {
    const mk = (tag, cls) => { const e = document.createElement(tag); e.className = cls; return e; };
    const box = mk('div', 'hl-box'), nums = mk('div', 'hl-nums'), view = mk('div', 'hl-view'), mark = mk('div', 'hl-mark'), pre = mk('pre', 'hl-pre'),
      ta = mk('textarea', 'hl-text');
    nums.setAttribute('aria-hidden', 'true'); pre.setAttribute('aria-hidden', 'true');
    mark.hidden = true;
    ta.setAttribute('aria-label', o.label || 'HLSL');
    ta.maxLength = MAX_TEXT;                              // (over 8,000 the server says so: nothing is cut off silently)
    ta.spellcheck = false; ta.wrap = 'off';
    for (const a of ['autocomplete', 'autocorrect', 'autocapitalize']) ta.setAttribute(a, 'off');
    view.append(mark, pre, ta);
    box.append(nums, view);
    let timer = 0, errLine = 0, lines = 0, touched = false;
    const scroll = () => {
      pre.style.transform = `translate(${-ta.scrollLeft}px, ${-ta.scrollTop}px)`;
      mark.style.transform = nums.style.transform = `translateY(${-ta.scrollTop}px)`;
    };
    function showError() {
      const at = Math.min(errLine, lines);
      mark.hidden = !at;
      mark.style.setProperty('--hl-at', String(at - 1));
      for (let i = 0; i < nums.children.length; i++) nums.children[i].classList.toggle('is-bad', i === at - 1);
    }
    function draw() {
      paint(pre, ta.value);
      const n = ta.value.split('\n').length;
      if (n !== lines) {
        nums.replaceChildren(...Array.from({ length: n }, (_, i) => { const d = document.createElement('div'); d.textContent = i + 1; return d; }));
        lines = n;
        box.style.setProperty('--hl-lines', String(n));
      }
      showError();
      scroll();
    }
    function pause() { if (!timer) return; clearTimeout(timer); timer = 0; if (o.onPause) o.onPause(ta.value); }
    function typed() {
      touched = true;
      draw();
      clearTimeout(timer);
      timer = setTimeout(pause, 700);
      if (o.onInput) o.onInput(ta.value);
    }
    // through the browser's own editing, so its undo (Ctrl+Z while typing) knows about it
    function put(text, from, to) {
      if (!text && from === to) return;
      ta.setSelectionRange(from, to);
      if (!document.execCommand(text ? 'insertText' : 'delete', false, text)) { ta.setRangeText(text, from, to, 'end'); typed(); }
    }
    ta.addEventListener('input', typed);
    ta.addEventListener('scroll', scroll);
    ta.addEventListener('blur', pause);
    ta.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !touched && o.onUndo && (k === 'z' || k === 'y')) {
        e.preventDefault();
        o.onUndo(k === 'y' || e.shiftKey);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      const a = ta.selectionStart, b = ta.selectionEnd, v = ta.value;
      const start = a ? v.lastIndexOf('\n', a - 1) + 1 : 0;
      if (e.key === 'Tab') {
        e.preventDefault();
        if (!e.shiftKey && a === b) { put(' '.repeat(4 - (a - start) % 4), a, b); return; }
        let end = b > a && v[b - 1] === '\n' ? b - 1 : b;    // a selection ending at a line's start leaves that line
        if (e.shiftKey) { const nl = v.indexOf('\n', end); end = nl < 0 ? v.length : nl; }
        const old = v.slice(start, end);
        const now = old.split('\n').map((l) => (e.shiftKey ? l.replace(/^(?: {1,4}|\t)/, '') : l && '    ' + l)).join('\n');
        if (now === old) return;
        put(now, start, end);
        if (a === b) { const c = Math.max(start, a + now.length - old.length); ta.setSelectionRange(c, c); } else ta.setSelectionRange(start, start + now.length);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const indent = /^[ \t]*/.exec(v.slice(start, a))[0], open = v[a - 1] === '{', close = open && v[b] === '}';
        put('\n' + indent + (open ? '    ' : '') + (close ? '\n' + indent : ''), a, b);
        if (close) { const c = ta.selectionStart - indent.length - 1; ta.setSelectionRange(c, c); }
      } else if (e.key === '}' && a === b && a > start && !v.slice(start, a).trim()) {
        e.preventDefault();
        put('}', Math.max(start, a - 4), b);
      }
    });
    ta.value = o.value || '';
    draw();
    box.setValue = (v) => { if (v.replace(/\r\n?/g, '\n') === ta.value) return; clearTimeout(timer); timer = 0; touched = false; ta.value = v; draw(); };
    box.setError = (line) => { errLine = line || 0; showError(); };
    box.focusCode = () => ta.focus({ preventScroll: true });
    box.flush = pause;
    return box;
  }

  const api = { signature, editor, paint };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.Hlsl = api;
})();
