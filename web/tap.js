/* Lightshaders – Live's Tap tempo (phase 18; tap.py, docs/inputs.md "Tap tempo"): a button to tap along with, the tempo, half, double
   and Listen again. A tap is the moment of the press on this page's clock, put on the server's (GET /api/tap answers with it), so
   it doesn't matter how long the message takes.

   The first part, Logic, needs no page: tests/tap.js runs it in node.

   Tap.init(host) once, host = { root, lang(), toast(msg, isError), announce(msg), state(), remote(), name(), spaceIsGo() }
   Tap.render() (the state or the language changed), onLive(m) */
(function (root) {
  'use strict';

  // ---------------------------------------------------------------- Logic
  const Logic = {
    // what the line under the button says: the tap state as the server has it (tap.Tap.live), and the seconds since the last tap
    hint(tap, since) {
      if (tap.bpm == null) return tap.taps ? ['more'] : ['start'];
      if (tap.again >= 1 && since < tap.again) return ['again', { n: tap.taps, s: Math.max(1, Math.ceil(tap.again - since)) }];
      return ['tapped', { n: tap.taps }];
    },
    // the mode or effect that is on keeps a tempo of its own (modes_core.ManualMode; the data modes)
    ownTempo(s) {
      if (!s) return false;
      return ['weather', 'aurora', 'price', 'daylight'].includes(s.mode) || (s.mode === 'manual' && !!s.manual && !s.manual.audio && s.manual.scene !== 'graph');
    },
    // the beat's place, 0..1, some seconds after the live message that said it
    phase(beat, bpm, secs) { const p = beat + secs * bpm / 60; return p - Math.floor(p); },
    // the server's clock minus the page's (s), from questions [{sent, got, now}]: the quickest answer says it best
    offset(asked) { const a = asked.slice().sort((x, y) => (x.got - x.sent) - (y.got - y.sent))[0]; return a.now - (a.sent + a.got) / 2; },
  };
  if (typeof module !== 'undefined' && module.exports) { module.exports = Logic; return; }

  const STR = {
    en: {
      title: 'Tap tempo', tap: 'Tap', none: '– BPM', bpm: '{n} BPM', half: 'Half', double: 'Double', listen: 'Listen again',
      start: 'Tap along with the music, 40 to 240 beats a minute. The first tap is the first beat of a bar.', more: 'Go on: the next tap gives a tempo.',
      again: '{n} taps. One more within {s} s makes it more exact.', tapped: '{n} taps. Tap again if the lights drift from the music.',
      own: 'What is on now keeps its own speed. Effects with “React to sound” on, and effects made with nodes, follow the taps.', rec: 'A recording is playing, so the taps change nothing now.',
      cleared: 'The taps are gone. The beat comes from the microphone again, if there is one.', err: 'That didn’t work: {msg}',
    },
    sv: {
      title: 'Tap-tempo', tap: 'Tryck', none: '– BPM', bpm: '{n} BPM', half: 'Halva', double: 'Dubbla', listen: 'Lyssna igen',
      start: 'Tryck i takt med musiken, 40 till 240 slag i minuten. Första trycket är första slaget i en takt.', more: 'Fortsätt: nästa tryck ger ett tempo.',
      again: '{n} tryck. Ett till inom {s} s gör det mer exakt.', tapped: '{n} tryck. Tryck igen om ljuset glider ifrån musiken.',
      own: 'Det som är på nu har sin egen hastighet. Effekter med ”Reagera på ljud” på, och effekter gjorda med noder, följer trycken.', rec: 'En inspelning spelas, så trycken ändrar inget nu.',
      cleared: 'Trycken är borta. Takten kommer från mikrofonen igen, om det finns en.', err: 'Det gick inte: {msg}',
    },
  };
  const REFUSED = [
    [/^There is no tapped tempo/, 'Det finns inget tempo än: tryck minst två gånger.'],
    [/^The tempo must stay/, 'Tempot måste vara mellan 40 och 240 slag i minuten.'],
    [/^at is too far/, 'Datorernas klockor stämmer inte överens. Försök igen.'],
  ];
  const KEEP = 60;                                     // s: how long the difference between the clocks is trusted while nobody taps
  let host = null, R = null, tap = { bpm: null, taps: 0, half: false, double: false, again: null }, live = null, lastAt = 0, drawing = false, saying = 0;
  const clocks = { offset: 0, at: -Infinity, asking: null };
  const clock = () => performance.now() / 1000;
  const T = (k, v) => { let s = (STR[host.lang()] || STR.en)[k]; for (const x in v || {}) s = s.split('{' + x + '}').join(String(v[x])); return s; };
  const bpmText = () => (tap.bpm == null ? T('none') : T('bpm', { n: tap.bpm.toLocaleString(host.lang() === 'sv' ? 'sv-SE' : 'en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) }));
  function el(tag, props, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) { if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v); }
    n.append(...kids);
    return n;
  }
  const say = (n, s) => { if (n.textContent !== s) n.textContent = s; };

  async function ask(body) {
    const res = await fetch('/api/tap', body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign(body, host.name() ? { by: host.name() } : {})) } : { cache: 'no-store' });
    const d = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = d && typeof d.detail === 'string' ? d.detail : String(res.status);
      throw new Error((host.lang() === 'sv' && (REFUSED.find(([re]) => re.test(msg)) || [])[1]) || msg);
    }
    return d;
  }
  // the difference between the clocks, asked for anew when nobody has tapped for a while (a computer that slept stops its own)
  function offset() {
    if (clocks.asking) return clocks.asking;
    if (clock() - clocks.at < KEEP) { clocks.at = clock(); return Promise.resolve(clocks.offset); }
    clocks.asking = (async () => {
      const asked = [];
      for (let i = 0; i < 5; i++) { const sent = clock(), d = await ask(); asked.push({ sent, got: clock(), now: d.now }); }
      clocks.offset = Logic.offset(asked); clocks.at = clock();
      return clocks.offset;
    })().finally(() => { clocks.asking = null; });
    return clocks.asking;
  }
  async function press(stamp) {
    const at = stamp / 1000;
    lastAt = at;
    try { took(await ask({ do: 'tap', at: at + await offset() })); } catch (e) { clocks.at = -Infinity; host.toast(T('err', { msg: e.message }), true); return; }
    clearTimeout(saying);
    saying = setTimeout(() => { if (tap.bpm != null) host.announce(bpmText()); }, 1500);      // (once the tapping rests, not on every tap)
  }
  async function change(what) {
    try { took(await ask({ do: what })); host.announce(what === 'listen' ? T('cleared') : bpmText()); } catch (e) { host.toast(T('err', { msg: e.message }), true); }
  }
  function took(d) { tap = d.tap; render(); }

  function build() {
    R = { title: el('h3', { class: 'layers-title', id: 'tapHeading' }), bpm: el('span', { class: 'tap-bpm', id: 'tapBpm' }), lamp: el('span', { class: 'tap-lamp', 'aria-hidden': 'true' }), word: el('span'),
      hint: el('p', { class: 'hint', id: 'tapHint' }), own: el('p', { class: 'hint' }) };
    R.pad = el('button', { type: 'button', class: 'tap-pad', 'data-help': 'tap.tap', 'aria-describedby': 'tapBpm tapHint' }, R.lamp, R.word);
    // (the press, not the click, which comes when the finger is lifted. The keyboard's place stays where it was: Space may be GO)
    R.pad.addEventListener('pointerdown', (e) => { if (e.button) return; e.preventDefault(); press(e.timeStamp); });
    R.pad.addEventListener('mousedown', (e) => e.preventDefault());
    R.pad.addEventListener('click', (e) => { if (!e.detail) press(e.timeStamp); });            // (a screen reader's press has no pointer)
    const key = (e) => {
      if ((e.key !== ' ' && e.key !== 'Enter') || e.ctrlKey || e.altKey || e.metaKey || (e.key === ' ' && host.spaceIsGo())) return;
      e.preventDefault();                              // (no click of its own)
      if (e.type === 'keydown' && !e.repeat) press(e.timeStamp);
    };
    R.pad.addEventListener('keydown', key); R.pad.addEventListener('keyup', key);
    for (const k of ['half', 'double', 'listen']) R[k] = el('button', { type: 'button', class: 'btn btn-small', 'data-help': 'tap.' + k, onclick: () => { if (R[k].getAttribute('aria-disabled') !== 'true') change(k); } });
    host.root.replaceChildren(el('div', { class: 'layers-head' }, R.title, R.bpm), R.pad, el('div', { class: 'tap-acts' }, R.half, R.double, R.listen), R.hint, R.own);
  }
  function render() {
    if (!host || !host.state()) return;
    if (!R) build();
    host.root.hidden = host.remote();
    say(R.title, T('title')); say(R.word, T('tap')); say(R.bpm, bpmText());
    const can = { half: tap.half, double: tap.double, listen: tap.taps > 0 || tap.bpm != null };
    for (const k of ['half', 'double', 'listen']) { say(R[k], T(k)); R[k].setAttribute('aria-disabled', String(!can[k])); }      // (not disabled: that would drop the focus)
    say(R.hint, T(...Logic.hint(tap, clock() - lastAt)));
    const s = host.state(), own = tap.taps > 0 && (s && s.mode === 'recording' ? 'rec' : Logic.ownTempo(s) && 'own');
    R.own.hidden = !own; if (own) say(R.own, T(own));
    host.root.classList.toggle('is-on', tap.bpm != null);
    if (!drawing && tap.bpm != null) { drawing = true; requestAnimationFrame(draw); }
  }
  // the lamp on the button lights on every beat, so that you see whether it fits (with reduced motion: tap.css hides it)
  function draw() {
    drawing = tap.bpm != null && !host.root.hidden && !!host.root.offsetParent;
    const lit = drawing && !!live && live.bpm > 0 && Logic.phase(live.beat, live.bpm, clock() - live.at) < 0.25;
    R.lamp.classList.toggle('is-lit', lit);
    if (drawing) requestAnimationFrame(draw);
  }
  function onLive(m) {
    if (!host || !m.tap) return;
    live = { beat: m.beat, bpm: m.bpm, at: clock() };
    if (m.tap.taps > tap.taps && clock() - lastAt > 1) lastAt = clock();       // (tapped somewhere else: a pad, another page)
    tap = m.tap;
    render();
  }

  root.Tap = { init(h) { host = h; render(); }, render, onLive, Logic };
  if (root.Tips) root.Tips.add('tap', STR);            // (hover help)
}(typeof window !== 'undefined' ? window : this));
