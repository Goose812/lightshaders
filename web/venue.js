/* Lightshaders – Settings > Strobe limit and Delays (phase 17), of the project that is open, below its Calm.

   Strobe limit: at most N flashes a second reach the lights (strobe.py). GET/PUT /api/projects/{id}/strobe-limit.
   Delays: how late a venue's sound and light are, typed in or measured by tapping along: first to clicks from this
   computer, then to flashes of the lights (delays.py draws them). GET/PUT /api/projects/{id}/delays.

   The first part, Logic, needs no page: tests/delays.js runs it in node.

   Venue.init(host) once, host = { root, lang(), toast(msg, isError), announce(msg), state(), remote(), name(),
     target() -> {id, lights: is it on the lights, name} }
   Venue.render() (the state, the language or the open project changed), refresh() (Settings opened: ask again) */
(function (root) {
  'use strict';

  // ---------------------------------------------------------------- Logic
  const BEAT = 0.6, WARM = 4, TAPS = 16, SPREAD = 0.045, EARLY = 0.25, AHEAD = 0.08;      // (AHEAD: how far before a beat people tap, at most)
  const median = (a) => { const s = a.slice().sort((x, y) => x - y), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
  // Taps (seconds, any clock) along with a beat every `beat` s that starts at t0: how late they are, in seconds.
  // A tap belongs to whichever beat is nearest, so the answer is somewhere in one beat: -0.25 to 0.75 of it.
  // {ok, late, spread, used} or {ok: false, why: 'few' | 'uneven' | 'range', spread}. range: nothing comes before it is sent
  function fit(taps, t0, beat) {
    beat = beat || BEAT;
    const ts = taps.filter((t) => typeof t === 'number' && isFinite(t)).slice(WARM);
    if (ts.length < TAPS) return { ok: false, why: 'few', spread: null };
    const last = ts.slice(-TAPS), ang = last.map((t) => ((t - t0) / beat) * 2 * Math.PI);
    const mid = Math.atan2(ang.reduce((s, a) => s + Math.sin(a), 0), ang.reduce((s, a) => s + Math.cos(a), 0)) / (2 * Math.PI) * beat;
    const near = last.map((t) => { const e = t - t0 - mid; return mid + e - beat * Math.round(e / beat); });      // (each beside the middle, whichever beat it was)
    const m = median(near), spread = 1.4826 * median(near.map((e) => Math.abs(e - m)));
    if (spread > SPREAD) return { ok: false, why: 'uneven', spread };
    const kept = near.filter((e) => Math.abs(e - m) <= Math.max(3 * spread, 0.06));
    if (kept.length < TAPS * 0.7) return { ok: false, why: 'uneven', spread };
    let late = kept.reduce((s, e) => s + e, 0) / kept.length;
    late -= beat * Math.floor(late / beat + EARLY);
    if (late < -AHEAD) return { ok: false, why: 'range', late, spread };
    return { ok: true, late, spread, used: kept.length };
  }
  // the server's clock minus this one, from questions [{sent, got, now}] (s): the quickest answer says it best
  function clockOffset(asked) {
    const best = asked.filter((a) => a.got >= a.sent).sort((a, b) => (a.got - a.sent) - (b.got - b.sent))[0];
    return best ? { offset: best.now - (best.sent + best.got) / 2, error: (best.got - best.sent) / 2 } : null;
  }
  const Logic = { BEAT, WARM, TAPS, SPREAD, EARLY, AHEAD, fit, clockOffset };
  if (typeof module !== 'undefined' && module.exports) { module.exports = Logic; return; }

  // ---------------------------------------------------------------- words
  const STR = {
    en: {
      limit: 'Strobe limit in {project}', delays: 'Delays in {project}', not_lit: '{title} (not on the lights)', on: 'On', off: 'Off',
      limit_label: 'Limit the flashes', limit_hint: 'Neither a single light nor the room as a whole flashes more often than this, whatever plays. The first flash comes at once. One that comes too soon stays dark until its turn, and is left out if it is over by then. Changes of colour that are never dark can come more often.',
      per_second: 'At most, flashes a second', per_3: '3 (usual for photosensitive viewers)', per_n: '{n}',
      limit_not: 'It limits what Lightshaders draws. It doesn’t reach WLED’s own effects, a fixture’s own strobe channel, a projector’s picture or another lighting desk, and it is no guarantee for a sensitive person.',
      limit_now: 'Flashes are being held back now.', limit_saved: 'Strobe limit saved for {name}.',
      delays_hint: 'How long it takes until the sound is heard and the light is seen. Shows on timecode, and the beat from the microphone, are moved so that light and sound meet.',
      sound_ms: 'Sound is late by (ms)', light_ms: 'Light is late by (ms)', save: 'Save delays', delays_saved: 'Delays saved for {name}.',
      sum_ahead: 'Shows on timecode run {n} ms ahead of the code.', sum_behind: 'Shows on timecode run {n} ms behind the code.', sum_none: 'Shows on timecode follow the code as it is.',
      unsaved: 'Not saved yet.', measure: 'Measure…', measure_not: 'Put the project on the lights to measure them.', bad_ms: 'Give whole milliseconds, −500 to 1000.',
      m_title: 'Measure the delays', close: 'Close',
      m_intro: 'Stand where the audience is. Tap in time with the clicks, then in time with the flashes: with the space bar or the big button, 20 taps each.',
      m_sound: '1. Sound', m_sound_text: 'Play the clicks from this computer through the show’s sound system, by cable: Bluetooth adds a delay of its own.',
      m_light: '2. Light', m_light_text: 'All the lights flash white, 1.7 times a second, for at most 40 seconds. Warn anyone who is sensitive to flashes.',
      m_start_sound: 'Start the clicks', m_start_light: 'Start the flashes', m_stop: 'Stop', m_again: 'Measure again',
      m_tap: 'Tap', m_warm: 'Listen first, then tap along', m_warm_light: 'Look first, then tap along', m_count: '{n} of {all}',
      m_got: '{n} ms late, taps within {s} ms.', m_got_early: '{n} ms early, taps within {s} ms.',
      m_range: 'That would be {n} ms early, which can’t be. Either you tapped well ahead of the beat, or it is over 450 ms late: then type the number instead.',
      m_uneven: 'The taps were too uneven to say. Try again, and let the beat settle before you tap.', m_few: 'Stopped before there were enough taps.',
      m_no_sound: 'This browser can’t play the clicks.', m_ended: 'The flashes ended. Start them again to go on.',
      m_note: 'Most people tap a little before a beat, about as much for sound as for light, so the difference between the two is surer than each number. Expect it to be 10 to 30 ms off, then check by eye with a show. It can measure delays up to 450 ms.',
      m_use: 'Save these', m_missing: 'Measure both first, or close this and type the numbers.', err: 'That didn’t work: {msg}',
    },
    sv: {
      limit: 'Stroboskopgräns i {project}', delays: 'Fördröjningar i {project}', not_lit: '{title} (inte på lamporna)', on: 'På', off: 'Av',
      limit_label: 'Begränsa blixtarna', limit_hint: 'Varken en enskild lampa eller rummet som helhet blixtrar oftare än så här, vad som än spelas. Den första blixten kommer direkt. En som kommer för tätt är mörk tills det är dess tur, och utelämnas om den är över då. Färgbyten som aldrig blir mörka kan komma oftare.',
      per_second: 'Som mest, blixtar i sekunden', per_3: '3 (vanlig gräns för ljuskänsliga)', per_n: '{n}',
      limit_not: 'Den begränsar det som Lightshaders ritar. Den når inte WLED:s egna effekter, en armaturs egen stroboskopkanal, en projektors bild eller ett annat ljusbord, och den är ingen garanti för en känslig person.',
      limit_now: 'Blixtar hålls tillbaka nu.', limit_saved: 'Stroboskopgränsen sparad för {name}.',
      delays_hint: 'Hur lång tid det tar innan ljudet hörs och ljuset syns. Shower på tidkod, och takten från mikrofonen, flyttas så att ljus och ljud möts.',
      sound_ms: 'Ljudet är sent med (ms)', light_ms: 'Ljuset är sent med (ms)', save: 'Spara fördröjningarna', delays_saved: 'Fördröjningarna sparade för {name}.',
      sum_ahead: 'Shower på tidkod går {n} ms före koden.', sum_behind: 'Shower på tidkod går {n} ms efter koden.', sum_none: 'Shower på tidkod följer koden som den är.',
      unsaved: 'Inte sparat än.', measure: 'Mät…', measure_not: 'Lägg projektet på lamporna för att mäta dem.', bad_ms: 'Ange hela millisekunder, −500 till 1000.',
      m_title: 'Mät fördröjningarna', close: 'Stäng',
      m_intro: 'Stå där publiken står. Tryck i takt med klicken, och sedan i takt med blixtarna: med mellanslag eller den stora knappen, 20 tryck var.',
      m_sound: '1. Ljud', m_sound_text: 'Spela klicken från den här datorn genom showens ljudanläggning, med kabel: Bluetooth har en egen fördröjning.',
      m_light: '2. Ljus', m_light_text: 'Alla lampor blixtrar vitt, 1,7 gånger i sekunden, i högst 40 sekunder. Varna den som är känslig för blixtar.',
      m_start_sound: 'Starta klicken', m_start_light: 'Starta blixtarna', m_stop: 'Stoppa', m_again: 'Mät igen',
      m_tap: 'Tryck', m_warm: 'Lyssna först, tryck sedan med', m_warm_light: 'Titta först, tryck sedan med', m_count: '{n} av {all}',
      m_got: '{n} ms sent, trycken inom {s} ms.', m_got_early: '{n} ms tidigt, trycken inom {s} ms.',
      m_range: 'Det skulle vara {n} ms för tidigt, och det kan inte stämma. Antingen tryckte du långt före takten, eller så är det över 450 ms sent: skriv in siffran i stället.',
      m_uneven: 'Trycken var för ojämna för att säga något. Försök igen, och låt takten sätta sig innan du trycker.', m_few: 'Stoppad innan det fanns tillräckligt många tryck.',
      m_no_sound: 'Den här webbläsaren kan inte spela klicken.', m_ended: 'Blixtarna tog slut. Starta dem igen för att fortsätta.',
      m_note: 'De flesta trycker lite före takten, ungefär lika mycket för ljud som för ljus, så skillnaden mellan dem är säkrare än varje siffra. Räkna med 10 till 30 ms fel, och kontrollera sedan med ögat med en show. Den kan mäta fördröjningar upp till 450 ms.',
      m_use: 'Spara de här', m_missing: 'Mät båda först, eller stäng och skriv in siffrorna.', err: 'Det gick inte: {msg}',
    },
  };

  // the server's refusals, in the page's language
  const REFUSED = [
    [/^Put it on the lights first/, 'Lägg projektet på lamporna först.'],
    [/^The lights are turned off\./, 'Lamporna är släckta. Tänd dem först för att mäta.'],
    [/^Night is on/, 'Natt är på, så lamporna är mörka. Använd ”Tänd i en timme” först.'],
    [/^The lights are still coming back/, 'Lamporna är på väg tillbaka från Natt. Försök igen om en stund.'],
    [/^The brightness is under/, 'Ljusstyrkan är under 5 %, så blixtarna skulle inte synas. Höj den först.'],
    [/^The strobe limit is 1/, 'Stroboskopgränsen är 1 blixt i sekunden och mätningen behöver 1,7. Ställ den på 2 eller mer medan du mäter.'],
    [/^A project file is busy/, 'En projektfil är upptagen. Försök igen om en stund.'],
    [/^No such project/, 'Projektet finns inte längre.'],
  ];
  const said = (msg) => (host.lang() === 'sv' && (REFUSED.find(([re]) => re.test(msg)) || [])[1]) || msg;
  let host = null, own = null, asking = '', busy = false, R = null, M = null;
  const draft = {};                                    // {pid, sound_ms, light_ms} as typed, not saved
  const T = (k, v) => { let s = (STR[host.lang()] || STR.en)[k]; for (const x in v || {}) s = s.split('{' + x + '}').join(String(v[x])); return s; };
  function el(tag, props, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'text') n.textContent = v; else if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? '' : v);
    }
    n.append(...kids.flat().filter((x) => x != null));
    return n;
  }
  async function ask(method, url, body) {
    const res = await fetch(url, { method, cache: 'no-store', headers: Object.assign({ Accept: 'application/json' }, body ? { 'Content-Type': 'application/json' } : {}),
      body: body ? JSON.stringify(Object.assign(body, host.name() ? { by: host.name() } : {})) : undefined });
    const d = await res.json().catch(() => null);
    if (!res.ok) throw new Error(said(d && typeof d.detail === 'string' ? d.detail : String(res.status)));
    return d;
  }
  const at = (pid, what) => `/api/projects/${encodeURIComponent(pid)}/${what}`;

  // what the target project has: from the state for the one on the lights, else asked for once
  function values() {
    const tg = host.target(), S = host.state();
    if (!S || !tg) return null;
    if (tg.lights) return S.strobe_limit && S.delays ? { tg, limit: S.strobe_limit, delays: S.delays } : null;
    if (own && own.id === tg.id) return own.limit ? { tg, limit: own.limit, delays: own.delays } : { tg, limit: null, err: own.err };
    if (asking !== tg.id && !host.remote()) {
      asking = tg.id;
      Promise.all([ask('GET', at(tg.id, 'strobe-limit')), ask('GET', at(tg.id, 'delays'))])
        .then(([a, b]) => { own = { id: tg.id, limit: a.strobe_limit, delays: b.delays }; })
        .catch((e) => { own = { id: tg.id, limit: null, err: e.message }; })
        .finally(() => { asking = ''; render(); });
    }
    return { tg, limit: null };
  }

  function build() {
    const num = (key) => el('input', { type: 'number', id: 'vn_' + key, min: '-500', max: '1000', step: '1', inputmode: 'numeric', 'data-help': 'venue.' + key,
      oninput: () => { const v = values(); if (v) { if (draft.pid !== v.tg.id) Object.assign(draft, { pid: v.tg.id, sound_ms: R.sound_ms.value, light_ms: R.light_ms.value }); draft[key] = R[key].value; render(); } } });
    R = {
      limitTitle: el('h3', { class: 'sub-title' }), state: el('span', { class: 'switch-state' }), label: el('span'), limitHint: el('span', { class: 'hint' }),
      per: el('select', { id: 'vn_per', 'data-help': 'venue.per_second', onchange: () => saveLimit({ per_second: +R.per.value }) }), perLabel: el('span'),
      now: el('p', { class: 'hint venue-now', 'aria-live': 'polite' }), limitNot: el('p', { class: 'hint' }), limitErr: el('p', { class: 'form-error', role: 'alert', hidden: true }),
      delaysTitle: el('h3', { class: 'sub-title' }), delaysHint: el('p', { class: 'hint' }), soundLabel: el('span'), lightLabel: el('span'), sound_ms: num('sound_ms'), light_ms: num('light_ms'),
      sum: el('p', { class: 'hint', 'aria-live': 'polite' }), delaysErr: el('p', { class: 'form-error', role: 'alert', hidden: true }),
      save: el('button', { type: 'submit', class: 'btn btn-primary' }), measure: el('button', { type: 'button', class: 'btn', 'data-help': 'venue.measure', onclick: openMeasure }), measureNot: el('span', { class: 'hint' }),
    };
    R.toggle = el('button', { type: 'button', class: 'toggle-row', 'data-help': 'venue.limit_label', onclick: () => { const v = values(); if (v && v.limit && !busy) saveLimit({ on: !v.limit.on }); } },
      el('span', { class: 'toggle-text' }, R.label, R.limitHint), el('span', { class: 'switch', 'aria-hidden': 'true' }, el('span', { class: 'switch-knob' })), R.state);
    host.root.replaceChildren(
      el('section', { class: 'group venue-set' }, R.limitTitle, R.toggle, el('label', { class: 'field' }, R.perLabel, R.per), R.now, R.limitErr, R.limitNot),
      el('form', { class: 'group venue-set', novalidate: true, onsubmit: saveDelays }, R.delaysTitle, R.delaysHint,
        el('div', { class: 'field-row' }, el('label', { class: 'field' }, R.soundLabel, R.sound_ms), el('label', { class: 'field' }, R.lightLabel, R.light_ms)), R.sum, R.delaysErr,
        el('div', { class: 'calm-actions' }, R.save, R.measure, R.measureNot)));
  }
  const whole = (s) => (/^\s*[-−]?\d+\s*$/.test(s) ? Number(String(s).replace('−', '-')) : NaN);
  const fine = (n) => n >= -500 && n <= 1000;
  function render() {
    if (!host || !host.state()) return;
    if (!R) build();
    const v = values();
    if (!v) return;
    const tg = v.tg, title = (k) => { const s = T(k, { project: tg.name }); return tg.lights ? s : T('not_lit', { title: s }); }, off = !v.limit || host.remote();      // (while it saves nothing is disabled: the keyboard's place would be lost)
    R.limitTitle.textContent = title('limit'); R.delaysTitle.textContent = title('delays');
    R.label.textContent = T('limit_label'); R.limitHint.textContent = T('limit_hint'); R.limitNot.textContent = T('limit_not'); R.perLabel.textContent = T('per_second');
    const lim = v.limit || { on: false, per_second: 3 }, lang = host.lang();
    R.toggle.setAttribute('aria-pressed', String(lim.on)); R.state.textContent = T(lim.on ? 'on' : 'off'); R.toggle.disabled = off;
    if (R.per.dataset.lang !== lang) { R.per.dataset.lang = lang; R.per.replaceChildren(...Array.from({ length: 10 }, (_, i) => el('option', { value: String(i + 1), text: T(i === 2 ? 'per_3' : 'per_n', { n: i + 1 }) }))); }
    if (document.activeElement !== R.per) R.per.value = String(lim.per_second);
    R.per.disabled = off || !lim.on;
    showHeld();
    if (v.err) { R.limitErr.textContent = T('err', { msg: v.err }); R.limitErr.hidden = false; }
    R.delaysHint.textContent = T('delays_hint'); R.soundLabel.textContent = T('sound_ms'); R.lightLabel.textContent = T('light_ms'); R.save.textContent = T('save'); R.measure.textContent = T('measure');
    if (draft.pid && draft.pid !== tg.id) delete draft.pid;
    const d = v.delays || { sound_ms: 0, light_ms: 0 };
    for (const k of ['sound_ms', 'light_ms']) { if (!draft.pid && document.activeElement !== R[k]) R[k].value = String(d[k]); R[k].disabled = off; }
    const s = whole(R.sound_ms.value), l = whole(R.light_ms.value), ok = fine(s) && fine(l), n = l - s;
    R.sum.textContent = !ok ? '' : T(n > 0 ? 'sum_ahead' : n < 0 ? 'sum_behind' : 'sum_none', { n: Math.abs(n) }) + (draft.pid ? ' ' + T('unsaved') : '');
    if (ok) R.delaysErr.hidden = true;
    R.save.disabled = off;
    R.measure.disabled = off || !tg.lights;
    R.measureNot.textContent = tg.lights || off ? '' : T('measure_not');
    if (M) renderMeasure();
  }
  let held = false;
  function showHeld() { const s = held && host.target().lights ? T('limit_now') : ''; if (R.now.textContent !== s) R.now.textContent = s; }
  async function keep(what, body, done, errAt) {
    if (busy) return false;
    const tg = host.target();
    busy = true; errAt.hidden = true; render();
    try {
      const d = await ask('PUT', at(tg.id, what), body), S = host.state();
      if (tg.lights) { if (d.strobe_limit) S.strobe_limit = d.strobe_limit; if (d.delays) S.delays = d.delays; }      // (the state follows over the WebSocket)
      else if (own && own.id === tg.id) { if (d.strobe_limit) own.limit = d.strobe_limit; if (d.delays) own.delays = d.delays; }
      host.toast(T(done, { name: tg.name }));
      return true;
    } catch (e) { errAt.textContent = T('err', { msg: e.message }); errAt.hidden = false; return false; } finally { busy = false; render(); }
  }
  const saveLimit = (body) => keep('strobe-limit', body, 'limit_saved', R.limitErr);
  async function saveDelays(e) {
    if (e) e.preventDefault();
    const body = { sound_ms: whole(R.sound_ms.value), light_ms: whole(R.light_ms.value) };
    if (!fine(body.sound_ms) || !fine(body.light_ms)) { R.delaysErr.textContent = T('bad_ms'); R.delaysErr.hidden = false; (fine(body.sound_ms) ? R.light_ms : R.sound_ms).focus(); return; }
    if (await keep('delays', body, 'delays_saved', R.delaysErr)) { delete draft.pid; render(); }
  }

  // ---------------------------------------------------------------- measuring
  function openMeasure() {
    if (M) return;
    const part = (k) => ({ k, taps: [], got: null, title: el('h3', { class: 'sub-title' }), text: el('p', { class: 'hint' }), go: el('button', { type: 'button', class: 'btn', onclick: () => (M.on === k ? stop() : start(k)) }), said: el('p', { class: 'venue-said', role: 'status' }) });
    M = { on: null, pid: host.target().id, sound: part('sound'), light: part('light'), intro: el('p', { class: 'proj-dialog-text' }), note: el('p', { class: 'hint' }), title: el('h2', { id: 'vnTitle' }),
      pad: el('button', { type: 'button', class: 'venue-pad' }), use: el('button', { type: 'button', class: 'btn btn-primary', onclick: use }), shut: el('button', { type: 'button', class: 'btn btn-ghost', onclick: () => close() }), missing: el('p', { class: 'hint' }) };
    M.pad.addEventListener('pointerdown', (e) => { e.preventDefault(); tap(e.timeStamp); });
    M.dlg = el('dialog', { class: 'proj-dialog venue-measure', 'aria-labelledby': 'vnTitle', oncancel: (e) => { e.preventDefault(); close(); } },
      M.title, M.intro, ...[M.sound, M.light].map((p) => el('div', { class: 'venue-part' }, p.title, p.text, p.go, p.said)), M.pad, M.note, M.missing, el('div', { class: 'proj-dialog-actions' }, M.shut, M.use));
    M.key = (e) => { if (e.code === 'Space' && M && M.on) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) tap(e.timeStamp); } };
    M.keyUp = (e) => { if (e.code === 'Space' && M && M.on) { e.preventDefault(); e.stopPropagation(); } };      // (or the button in focus is pressed)
    window.addEventListener('keydown', M.key, true); window.addEventListener('keyup', M.keyUp, true);
    document.body.append(M.dlg);
    renderMeasure();
    M.dlg.showModal();
    M.sound.go.focus();
  }
  function close() {
    if (!M) return;
    stop();
    window.removeEventListener('keydown', M.key, true); window.removeEventListener('keyup', M.keyUp, true);
    if (M.ctx) M.ctx.close().catch(() => {});
    M.dlg.close(); M.dlg.remove(); M = null;
    R.measure.focus();
  }
  function renderMeasure() {
    M.title.textContent = T('m_title'); M.intro.textContent = T('m_intro'); M.note.textContent = T('m_note'); M.shut.textContent = T('close'); M.use.textContent = T('m_use');
    for (const p of [M.sound, M.light]) {
      p.title.textContent = T('m_' + p.k); p.text.textContent = T('m_' + p.k + '_text');
      p.go.textContent = T(M.on === p.k ? 'm_stop' : p.got ? 'm_again' : 'm_start_' + p.k);
      p.go.disabled = !!M.wait || (!!M.on && M.on !== p.k);
      const g = p.got;
      p.said.textContent = p.err || (!g ? '' : g.why === 'range' ? T('m_range', { n: Math.round(-g.late * 1000) }) : g.ok ? T(g.late < 0 ? 'm_got_early' : 'm_got', { n: Math.abs(Math.round(g.late * 1000)), s: Math.max(1, Math.round(g.spread * 1000)) }) : T(g.why === 'few' ? 'm_few' : 'm_uneven'));
      p.said.classList.toggle('form-error', !!p.err || !!(g && !g.ok));
    }
    const n = M.on ? M[M.on].taps.length : 0, all = WARM + TAPS;
    M.pad.disabled = !M.on;
    M.pad.textContent = !M.on ? T('m_tap') : n ? T('m_count', { n, all }) : T(M.on === 'light' ? 'm_warm_light' : 'm_warm');
    M.pad.style.setProperty('--done', String(n / all));
    const both = M.sound.got && M.sound.got.ok && M.light.got && M.light.got.ok;
    M.use.disabled = !both || !!M.on; M.missing.textContent = both ? '' : T('m_missing');
  }
  function tap(stamp) {
    if (!M || !M.on || M.wait) return;
    const p = M[M.on], t = stamp / 1000;
    if (p.taps.length && t - p.taps[p.taps.length - 1] < 0.12) return;          // (a finger that bounces)
    p.taps.push(t);
    if (p.taps.length >= WARM + TAPS) {
      // (when a click leaves this computer's sound card: the show's sound has a card of its own)
      const out = M.on === 'sound' && M.ctx && M.ctx.outputLatency > 0 && M.ctx.outputLatency < 0.5 ? M.ctx.outputLatency : 0;
      p.got = fit(p.taps, M.t0 + out, BEAT); stop(true); host.announce(p.said.textContent);
      (!p.got.ok ? p.go : M.use.disabled ? (p.k === 'sound' ? M.light : M.sound).go : M.use).focus();
    } else renderMeasure();
  }
  function stop(done) {
    if (!M || !M.on) return;
    const p = M[M.on];
    M.on = null; clearInterval(M.timer); clearTimeout(M.end);
    if (!done) p.got = p.taps.length ? { ok: false, why: 'few' } : null;
    if (p.k === 'sound') { if (M.gain) { M.gain.disconnect(); M.gain = null; } } else ask('POST', '/api/delays/test', { on: false }).catch(() => {});
    renderMeasure();
  }
  async function start(k) {
    const p = M[k], mine = M;
    if (M.wait) return;
    Object.assign(p, { taps: [], got: null, err: '' }); M.wait = true; renderMeasure();
    try { M.t0 = await (k === 'sound' ? clicks() : flashes()); if (M === mine) M.on = k; } catch (e) { p.err = e.message; }
    if (M !== mine) { if (k === 'light') ask('POST', '/api/delays/test', { on: false }).catch(() => {}); return; }      // (closed meanwhile)
    M.wait = false; renderMeasure();
    if (M.on) M.pad.focus();
  }
  // a click every BEAT, planned ahead on the sound's own clock; -> when the first was handed to the sound card, on the page's clock (s)
  async function clicks() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error(T('m_no_sound'));
    const ctx = M.ctx = M.ctx || new AC({ latencyHint: 'interactive' });
    await ctx.resume();
    let ahead = -Infinity;                             // the sound's clock moves in steps: the furthest it has been ahead of the page's
    for (let i = 0; i < 25; i++) { ahead = Math.max(ahead, ctx.currentTime - performance.now() / 1000); await new Promise((r) => setTimeout(r, 7)); }
    const out = M.gain = ctx.createGain(), first = ctx.currentTime + 0.8;
    out.gain.value = 0.7; out.connect(ctx.destination);
    let n = 0;
    const plan = () => { while (first + n * BEAT < ctx.currentTime + 1.5) {
      const o = ctx.createOscillator(), g = ctx.createGain(), t = first + n++ * BEAT;
      o.frequency.value = 1600; g.gain.setValueAtTime(1, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.03);
      o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.035);
    } };
    plan(); M.timer = setInterval(plan, 300);
    return first - ahead;
  }
  // the lights' flashes; -> the first, on the page's clock (s)
  async function flashes() {
    const asked = [], clock = () => performance.now() / 1000;
    for (let i = 0; i < 9; i++) { const sent = clock(), a = await ask('GET', '/api/delays/clock'); asked.push({ sent, got: clock(), now: a.now }); }
    const d = await ask('POST', '/api/delays/test', { on: true, project: M.pid }), t0 = d.test.t0 - clockOffset(asked).offset, mine = M;
    M.end = setTimeout(() => { if (M === mine && M.on === 'light') { stop(); M.light.got = null; M.light.err = T('m_ended'); renderMeasure(); } }, (d.test.until - d.now) * 1000);
    return t0;
  }
  async function use() {
    const ms = (p) => Math.max(-500, Math.min(1000, Math.round(p.got.late * 1000)));
    const body = { sound_ms: ms(M.sound), light_ms: ms(M.light) };
    M.use.disabled = true;
    const ok = await keep('delays', body, 'delays_saved', R.delaysErr);
    if (ok) { delete draft.pid; close(); render(); } else if (M) { M.missing.textContent = R.delaysErr.textContent; M.use.disabled = false; }
  }

  root.Venue = {
    init(h) { host = h; render(); },
    render, refresh() { own = null; render(); },      // (what is typed and not saved stays, for the same project)
    onLive(m) { held = !!m.strobe_held; if (R) showHeld(); }, Logic,
  };
  if (root.Tips) root.Tips.add('venue', STR);           // (hover help)
}(typeof window !== 'undefined' ? window : this));
