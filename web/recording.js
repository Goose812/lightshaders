/* Lightshaders – Timeline > Recordings: a show, or what the lights do, as a file that is played back exactly as it was
   (recording.py, docs/recordings.md).

   The first part, Logic, needs no page: tests/recording.js runs it in node.

   Recording.init({ lang, toast, state, remote, name, ask, nameOf, runOnLights, refresh })   once (web/app.js)
   Recording.open({ project, show: {id, name, holds, seconds} or null, save() -> Promise<bool> })   the dialog
   Recording.onState(), Recording.onLive(live.recording)   what plays and what is being made */
(function (root) {
  'use strict';

  // ---------------------------------------------------------------- Logic
  const mmss = (s) => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, t = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${t}` : `${m}:${t}`; };
  const size = (b, sv) => { const mb = b / 1e6, u = mb >= 1000 ? [mb / 1000, 'GB'] : mb >= 0.1 ? [mb, 'MB'] : [b / 1000, 'kB'], t = u[0] < 10 ? u[0].toFixed(1) : String(Math.round(u[0])); return (sv ? t.replace('.', ',') : t) + '\u00a0' + u[1]; };
  // what stands in the way of a recording being played, as a key of the texts, or null
  const problem = (r, on) => (r.error ? 'broken' : r.fits === false ? 'other' : !on ? 'off_lights' : r.rule ? 'row_' + r.rule : null);
  // the time left of something being made, s, or null while that can't be said
  const left = (made, all, ms) => (made < 40 || ms < 1500 ? null : Math.max(1, Math.round((all - made) * ms / made / 1000)));
  const fileName = (name, ext) => (name.replace(/[\\/:*?"<>|\u0000-\u001f\s]+/g, ' ').trim() || 'recording') + ext;
  // the server's refusals ({message, why}) in the page's words: the key, or null
  const refusal = (d) => (d && typeof d.why === 'string' && ['other', 'strobe', 'calm', 'busy', 'off'].includes(d.why) ? d.why : null);
  // where the show waits for GO, as film.py counts them: none on timecode, once for cues at the same time, at 0 as its last cue says
  const holds = (show) => {
    const cues = show.cues || [], first = cues.filter((c) => c.at === 0).pop();
    return show.timecode ? 0 : new Set(cues.filter((c) => c.hold && c.at > 0).map((c) => c.at)).size + (first && first.hold ? 1 : 0);
  };
  const Logic = { holds, mmss, size, problem, left, fileName, refusal };
  if (typeof module !== 'undefined' && module.exports) { module.exports = Logic; return; }

  // ---------------------------------------------------------------- words
  const STR = {
    en: {
      button: 'Recordings…', button_title: 'Record a show or what the lights do, and play it back exactly', title: 'Recordings', intro: 'A recording saves everything sent to the lights, 40 times a second, in a file. It always plays back exactly the same, and needs neither the effects nor the sensors. Sound isn’t recorded.',
      of: '{project}', make: 'New recording', from_show: 'Record the show', from_show_none: 'To record a show, open it on the Timeline on a computer.', from_show_text: '“{name}”, {t}. Nothing is sent to the lights meanwhile.', from_show_save: 'Its latest changes are saved first.',
      hold: 'Seconds at each hold', bad_hold: 'Seconds at each hold: from 0 to 60.', from_lights: 'Record the lights', from_lights_text: 'All that is sent, from when you start until you stop.', from_lights_off: 'Only the project on the lights can be recorded live. {name} isn’t.',
      taking: 'Recording the lights: {t}', stop_taking: 'Stop recording', making: 'Recording “{name}”: {n} of {all}', making_left: 'about {t} left', cancel: 'Cancel', close: 'Close',
      list: 'Saved here', none: 'No recordings yet.', loading: 'Loading…', retry: 'Try again', load_err: 'Couldn’t load the recordings: {msg}',
      play: 'Play', stop: 'Stop', play_of: 'Play {name} on the lights', stop_of: 'Stop {name}', loop: 'Loop', loop_of: 'Loop {name}', playing: 'Playing: {t} of {all}', round: 'round {n}', fault: 'Part of the file is damaged. The lights hold still during that part.', waits: 'It plays again as soon as it can.', file_held: '“{name}” can’t be read right now.', night: 'The lights are dark: it is Night.', dark: 'The lights are dark: the brightness is 0.',
      rename: 'Rename…', file: 'Save as a file', fseq: 'Export as FSEQ', del: 'Delete…', go_rename: 'Rename', go_del: 'Delete', more: 'More', more_of: 'More for {name}', import: 'Import a file…', importing: 'Importing {name}…', imported: 'Imported {name}.',
      rename_title: 'Rename {name}', del_title: 'Delete {name}?', del_text: 'The file is deleted from this computer. This can’t be undone.', show_of: 'from the show {show}', of_lights: 'from the lights', cut: 'Its end is missing: the computer or the program stopped, or the file was cut off.',
      broken: 'The file can’t be read.', other: 'Made for other lights.', others: 'The project’s LEDs or fixtures have changed since some of these were made, so those can’t be played.', off_lights: 'Put {name} on the lights to play it.', put_on: 'Run {name} on the lights…',
      no_strobe: '“{name}” was recorded with a looser strobe limit than the project has now, or none. Record it again.', no_calm: 'Calm is on, and “{name}” was recorded without it. Turn Calm off, or record it again.', row_calm: 'Recorded without Calm, which is on now.', row_strobe: 'Recorded with a looser strobe limit than the project has now, or none.', row_file: 'It can’t be read right now.', no_off: 'That project isn’t on the lights.',
      done: 'Recorded {name}.', stopped: 'The recording of the show was cancelled.', failed: 'The show couldn’t be recorded: {msg}', ended: '“{name}” stopped: {why}', offline: 'Lightshaders can’t be reached right now.', name_lights: 'Lights {when}',
      note: 'The recording “{name}” is playing. It ends when you choose Music sync or an effect.', note_open: 'Open Recordings', taking_note: 'What the lights do is being recorded.',
      now_plays: '{name} is playing.', now_stopped: '{name} stopped.', now_taking: 'What the lights do is being recorded.', now_making: 'The show is being recorded.', button_plays: 'A recording is playing.', button_taking: 'The lights are being recorded.', lost: 'The recording “{name}” can’t be played any more: {msg}', no_other: '“{name}” was made for other lights.', wait_calm: '“{name}” has stopped: it was recorded without Calm, which is on now. It plays again when Calm is off.', file_err: '“{file}”: {msg}', early: 'The recording “{name}” ended by itself: {why}',
    },
    sv: {
      button: 'Inspelningar…', button_title: 'Spela in en show eller det lamporna gör, och spela upp det exakt', title: 'Inspelningar', intro: 'En inspelning sparar allt som skickas till lamporna, 40 gånger i sekunden, i en fil. Den spelas alltid upp exakt likadant och behöver varken effekterna eller sensorerna. Ljud spelas inte in.',
      of: '{project}', make: 'Ny inspelning', from_show: 'Spela in showen', from_show_none: 'Öppna showen på tidslinjen på en dator för att spela in den.', from_show_text: '”{name}”, {t}. Inget skickas till lamporna under tiden.', from_show_save: 'De senaste ändringarna sparas först.',
      hold: 'Sekunder vid varje håll', bad_hold: 'Sekunder vid varje håll: från 0 till 60.', from_lights: 'Spela in lamporna', from_lights_text: 'Allt som skickas, från att du startar tills du stoppar.', from_lights_off: 'Bara projektet på lamporna kan spelas in direkt. {name} är inte det.',
      taking: 'Spelar in lamporna: {t}', stop_taking: 'Stoppa inspelningen', making: 'Spelar in ”{name}”: {n} av {all}', making_left: 'ungefär {t} kvar', cancel: 'Avbryt', close: 'Stäng',
      list: 'Sparade här', none: 'Inga inspelningar än.', loading: 'Laddar…', retry: 'Försök igen', load_err: 'Kunde inte ladda inspelningarna: {msg}',
      play: 'Spela', stop: 'Stoppa', play_of: 'Spela {name} på lamporna', stop_of: 'Stoppa {name}', loop: 'Upprepa', loop_of: 'Upprepa {name}', playing: 'Spelas: {t} av {all}', round: 'varv {n}', fault: 'En del av filen är skadad. Lamporna står stilla under den delen.', waits: 'Den spelas igen så fort det går.', file_held: '”{name}” går inte att läsa just nu.', night: 'Lamporna är mörka: det är natt.', dark: 'Lamporna är mörka: ljusstyrkan är 0.',
      rename: 'Byt namn…', file: 'Spara som fil', fseq: 'Exportera som FSEQ', del: 'Ta bort…', go_rename: 'Byt namn', go_del: 'Ta bort', more: 'Mer', more_of: 'Mer för {name}', import: 'Importera en fil…', importing: 'Importerar {name}…', imported: 'Importerade {name}.',
      rename_title: 'Byt namn på {name}', del_title: 'Ta bort {name}?', del_text: 'Filen tas bort från den här datorn. Det går inte att ångra.', show_of: 'från showen {show}', of_lights: 'från lamporna', cut: 'Slutet saknas: datorn eller programmet stannade, eller så är filen avkortad.',
      broken: 'Filen går inte att läsa.', other: 'Gjord för andra lampor.', others: 'Projektets lysdioder eller armaturer har ändrats sedan några av de här gjordes, så de går inte att spela.', off_lights: 'Lägg {name} på lamporna för att spela den.', put_on: 'Kör {name} på lamporna…',
      no_strobe: '”{name}” spelades in med en mildare stroboskopgräns än projektet har nu, eller ingen. Spela in den igen.', no_calm: 'Lugnt är på, och ”{name}” spelades in utan det. Stäng av Lugnt eller spela in den igen.', row_calm: 'Inspelad utan Lugnt, som är på nu.', row_strobe: 'Inspelad med en mildare stroboskopgräns än projektet har nu, eller ingen.', row_file: 'Den går inte att läsa just nu.', no_off: 'Det projektet är inte på lamporna.',
      done: 'Spelade in {name}.', stopped: 'Inspelningen av showen avbröts.', failed: 'Showen gick inte att spela in: {msg}', ended: '”{name}” stannade: {why}', offline: 'Lightshaders går inte att nå just nu.', name_lights: 'Lamporna {when}',
      note: 'Inspelningen ”{name}” spelas. Den slutar när du väljer Musiksynk eller en effekt.', note_open: 'Öppna Inspelningar', taking_note: 'Det lamporna gör spelas in.',
      now_plays: '{name} spelas.', now_stopped: '{name} stoppades.', now_taking: 'Det lamporna gör spelas in.', now_making: 'Showen spelas in.', button_plays: 'En inspelning spelas.', button_taking: 'Lamporna spelas in.', lost: 'Inspelningen ”{name}” går inte att spela längre: {msg}', no_other: '”{name}” gjordes för andra lampor.', wait_calm: '”{name}” har stannat: den spelades in utan Lugnt, som är på nu. Den spelas igen när Lugnt är av.', file_err: '”{file}”: {msg}', early: 'Inspelningen ”{name}” slutade av sig själv: {why}',
    },
  };
  // the server's plain refusals, in the page's language
  const REFUSED = [
    [/^A recording can be (\d+) hours/, 'En inspelning kan vara högst $1 timmar.'], [/^A recording can be (\d+) GB/, 'En inspelning kan vara högst $1 GB.'], [/^The disk is nearly full/, 'Disken är nästan full.'], [/^That isn't a recording/, 'Det är ingen inspelning, eller så är dess början skadad.'],
    [/^The recording is empty/, 'Inspelningen är tom.'], [/^The recording is damaged at (.+)\./, 'Inspelningen är skadad vid $1.'], [/^The recording was made by a newer/, 'Inspelningen gjordes i en nyare version av Lightshaders.'],
    [/^The file is too big/, 'Filen är för stor.'], [/^This project has no lights/, 'Projektet har inga lampor att spela in.'], [/^Give the recording a name/, 'Ge inspelningen ett namn.'], [/^A name can have (\d+)/, 'Ett namn kan ha högst $1 tecken.'],
    [/^The project's outputs can't be read/, 'Projektets utgångar går inte att läsa, så showen kan inte spelas in. Se Utgångar.'], [/^Some of the areas/, 'Några av de spärrade områdena går inte att läsa. Spara dem igen i Rummet > Spärrade områden först.'],
    [/^The file can't be read/, 'Filen går inte att läsa.'], [/^Its file is gone/, 'Filen finns inte längre.'], [/^There is no such recording/, 'Inspelningen finns inte längre.'], [/^No such show/, 'Showen finns inte längre.'], [/^A project can have (\d+)/, 'Ett projekt kan ha högst $1 inspelningar. Ta bort en först.'],
    [/^An effect in the show stopped: (.*)/, 'En effekt i showen stannade: $1'], [/^The recording couldn't be written/, 'Inspelningen kunde inte skrivas till disken.'], [/^The project's lights were changed/, 'Projektets lampor ändrades, så inspelningen slutade där.'],
    [/^The recording is playing/, 'Inspelningen spelas. Stoppa den först.'], [/^Another show is being recorded/, 'En annan show spelas in. Vänta tills den är klar, eller avbryt den.'],
    [/^Another recording is being made/, 'En annan inspelning pågår. Stoppa den först.'], [/^The recording is in use/, 'Inspelningen används. Stoppa den och försök igen.'],
    [/^Another program holds/, 'Ett annat program håller en fil öppen. Försök igen om en stund.'], [/^Something in the show/, 'Något i showen går inte att spela in (se loggen).'],
  ];

  let host = null, D = null;                          // D: the open dialog
  let live = null;                                    // /api/state's "recording", kept fresh by the live feed
  const sv = () => host.lang() === 'sv';
  const T = (k, v) => { let s = STR[sv() ? 'sv' : 'en'][k]; for (const x in v || {}) s = s.split('{' + x + '}').join(String(v[x])); return s; };
  const said = (msg) => { if (sv()) for (const [re, t] of REFUSED) { const m = re.exec(msg); if (m) return t.replace(/\$1/g, m[1] || ''); } return msg; };
  // why one can't play now, from what the server calls it; and one that waits until it can
  const reason = (why, name) => T({ other: name ? 'no_other' : 'other', file: 'file_held' }[why] || 'no_' + why, { name });
  const waitText = () => (!live || !live.waiting ? '' : live.waiting.why === 'calm' ? T('wait_calm', { name: live.waiting.name }) : reason(live.waiting.why, live.waiting.name) + ' ' + T('waits'));
  const lostText = () => (live && live.ended && live.ended.why === 'lost' ? T('lost', { name: live.ended.name, msg: said(live.ended.error || '') }) : '');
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
  const say = (n, t) => { if (n.textContent !== t) n.textContent = t; };
  const base = (pid) => `/api/projects/${encodeURIComponent(pid)}/recordings`;
  async function ask(method, url, body, raw) {
    let res;
    try { res = await fetch(url, { method, cache: 'no-store', headers: raw ? { 'Content-Type': 'application/octet-stream' } : body ? { 'Content-Type': 'application/json' } : {}, body: raw || (body ? JSON.stringify({ by: host.name() || undefined, ...body }) : undefined) }); } catch (e) { throw new Error(T('offline')); }
    const d = await res.json().catch(() => null);
    if (res.ok) return d;
    const why = refusal(d && d.detail), msg = d && (typeof d.detail === 'string' ? d.detail : d.detail && d.detail.message);
    const r = body && D && D.data && D.data.recordings.find((x) => x.id === body.recording);
    throw new Error(why && why !== 'busy' ? reason(why, r ? r.name : '') : said(msg || String(res.status)));
  }

  // ---------------------------------------------------------------- the dialog
  function open(o) {
    if (D || !host || host.remote()) return;
    let hold = 2;
    try { hold = Number(JSON.parse(host.store.get('rec_hold') || '2')); } catch (e) { /* 2 */ }
    D = { o, pid: o.project, data: null, rows: new Map(), back: document.activeElement, t0: 0, timer: 0 };
    const q = D.q = {
      err: el('p', { class: 'form-error', role: 'alert', hidden: true }), say: el('p', { class: 'hint rec-say', role: 'status', 'aria-live': 'polite' }),
      showText: el('p', { class: 'hint' }), hold: el('input', { type: 'text', inputmode: 'decimal', value: String(Number.isFinite(hold) ? hold : 2), 'data-help': 'recording.hold', id: 'recHold', oninput: () => render() }),
      show: el('button', { type: 'button', class: 'btn btn-primary', 'data-help': 'recording.from_show', onclick: recordShow }),
      lights: el('button', { type: 'button', class: 'btn', 'data-help': 'recording.from_lights', onclick: recordLights }), lightsWord: el('span'), lightsDot: el('span', { class: 'dot is-on', 'aria-hidden': 'true', hidden: true }), lightsText: el('p', { class: 'hint' }), putOn: el('button', { type: 'button', class: 'link-btn', onclick: putOn }),
      bar: el('progress', { max: '1', value: '0', 'aria-labelledby': 'recMade' }), made: el('p', { class: 'hint', id: 'recMade' }), give: el('button', { type: 'button', class: 'btn btn-small', onclick: giveUp }),
      list: el('ul', { class: 'rec-list' }), why: el('p', { class: 'hint rec-why', hidden: true }), none: el('p', { class: 'hint' }), retry: el('button', { type: 'button', class: 'btn btn-small', hidden: true, onclick: load }),
      file: el('input', { type: 'file', accept: '.lsrec', hidden: true, onchange: bring }), bring: el('button', { type: 'button', class: 'btn btn-small', 'data-help': 'recording.import', onclick: () => q.file.click() }),
      shut: el('button', { type: 'button', class: 'btn btn-ghost', onclick: () => D.dlg.close() }),
    };
    q.lights.append(q.lightsDot, q.lightsWord);
    q.holdField = el('label', { class: 'field rec-hold' }, el('span', { text: T('hold') }), q.hold);
    q.making = el('div', { class: 'rec-making', hidden: true }, q.bar, el('div', { class: 'rec-making-row' }, q.made, q.give));
    D.dlg = el('dialog', { class: 'proj-dialog rec-dialog', 'aria-labelledby': 'recTitle', onclose: (e) => { if (e.target === D.dlg) gone(); } },
      el('div', { class: 'rec-in' }, el('h2', { id: 'recTitle', text: T('title') }), el('p', { class: 'proj-dialog-text', text: T('intro') }),
        el('section', { class: 'rec-new', 'aria-label': T('make') },
          q.showWay = el('div', { class: 'rec-way' }, q.show, el('div', { class: 'rec-way-text' }, q.showText, q.holdField)),
          el('div', { class: 'rec-way' }, q.lights, el('div', { class: 'rec-way-text' }, q.lightsText, q.putOn)), q.making),
        q.err, q.say,
        el('section', { class: 'rec-saved', 'aria-labelledby': 'recList' }, el('div', { class: 'rec-list-head' }, el('h3', { class: 'sub-title', id: 'recList', text: T('list') }), q.bring, q.file), q.why, q.none, q.retry, q.list),
        el('div', { class: 'proj-dialog-actions' }, q.shut)));
    D.dlg.addEventListener('scroll', () => { const m = document.querySelector('.rec-more[open]'); if (m) m.open = false; }, true);       // (the list's, or on a phone its own)
    document.body.append(D.dlg);
    render();
    D.dlg.showModal();
    (o.show ? q.show : q.bring).focus();
    D.first = !o.show;                                 // (from Live: to the one that plays)
    load();
  }
  function gone() {
    if (!D) return;
    const { back, dlg, timer } = D;
    clearTimeout(timer);
    D = null;
    dlg.remove();
    if (back && back.isConnected) back.focus();
  }
  function fail(e) { if (!D) return; const msg = e ? e.message || String(e) : ''; D.q.err.textContent = msg; D.q.err.hidden = !msg; if (msg) D.q.err.scrollIntoView({ block: 'nearest' }); }
  const tell = (t) => { if (D) D.q.say.textContent = t; };
  async function load() {
    const me = D;
    try {
      const d = await ask('GET', base(me.pid));
      if (D === me) took(d);
    } catch (e) {
      if (D !== me) return;
      if (me.data) { again(2000); return; }              // (while something is made: asked again)
      say(me.q.none, T('load_err', { msg: e.message })); me.q.none.hidden = false; me.q.retry.hidden = false; me.q.retry.textContent = T('retry');
    }
  }
  const night = () => { const s = host.state(); return s && s.night && s.night.active ? 'night' : s && s.brightness === 0 ? 'dark' : null; };
  function again(ms) { clearTimeout(D.timer); D.timer = setTimeout(load, ms); }
  function took(d) {
    if (!d || !D) return;
    const was = D.data && D.data.making, now = d.making;
    D.data = d; live = d.live || live;
    if (now && now.state === 'working') { if (!was || was.id !== now.id) { D.t0 = performance.now(); D.from = now.made; } again(500); } else again(4000);        // (the patch, Calm or another page may have changed something)
    if (was && was.state === 'working' && (!now || now.state !== 'working')) {
      if (now && now.state === 'done') tell(T('done', { name: now.name }));
      else if (now && now.state === 'failed') fail(new Error(T('failed', { msg: said(now.error || '') })));
    }
    render();
    if (D.first) { D.first = false; const r = d.recordings.find((x) => playing(x) || waiting(x)); if (document.activeElement === D.q.bring) { if (r) { D.rows.get(r.id).li.scrollIntoView({ block: 'nearest' }); D.rows.get(r.id).play.focus({ preventScroll: true }); } else if (live && live.taking && live.taking.project === D.pid) D.q.lights.focus(); } }
  }
  const onLights = () => !!(host.state() && host.state().project && host.state().project.id === D.pid);
  async function act(fn, button) {                    // (aria-disabled, not disabled: that would drop the focus)
    const me = D;
    if (button && button.getAttribute('aria-disabled') === 'true') return null;
    fail(null); tell('');
    if (button) button.setAttribute('aria-disabled', 'true');
    try { const d = await fn(); if (D === me && d && d.recordings) took(d); return d; } catch (e) { if (D === me) { fail(e); again(300); } else host.toast(e.message, true); return null; } finally { if (button) button.removeAttribute('aria-disabled'); if (D === me) render(); }
  }
  function recordShow() {
    const q = D.q, s = D.o.show, hold = s.holds ? Number(q.hold.value.trim().replace(',', '.') || NaN) : 0;
    if (!(hold >= 0 && hold <= 60)) { fail(new Error(T('bad_hold'))); q.hold.focus(); return; }
    if (s.holds) host.store.set('rec_hold', JSON.stringify(hold));
    act(async () => { await D.o.save(); if (D && D.o.show) D.o.show.dirty = false; const d = await ask('POST', base(D.pid), { show: s.id, hold }); tell(T('now_making')); return d; }, q.show);
  }
  function recordLights() {
    const on = !!(live && live.taking), names = new Set(D.data ? D.data.recordings.map((r) => r.name) : []), when = new Date().toLocaleString(sv() ? 'sv-SE' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    let name = T('name_lights', { when });
    for (let i = 2; names.has(name); i++) name = T('name_lights', { when }) + ' (' + i + ')';
    act(async () => {
      const d = await ask('POST', base(D.pid) + '/live', { on: !on, name });
      if (d.done && d.done.error) throw Object.assign(new Error(said(d.done.error)), { d });
      if (on && d.done && d.done.id) { const r = d.recordings.find((x) => x.id === d.done.id); if (r) tell(T('done', { name: r.name })); }
      if (!on) tell(T('now_taking'));
      return d;
    }, D.q.lights).then((d) => { if (!d && D) load(); });
  }
  function giveUp() { act(async () => { const d = await ask('POST', base(D.pid), { stop: true }); tell(T('stopped')); return d; }, D.q.give); }
  async function putOn() { const me = D; if (await host.runOnLights(D.pid) && D === me) load(); }
  function bring() {
    const f = D.q.file.files[0];
    if (!f) return;
    const name = f.name.replace(/\.lsrec$/i, '');
    act(async () => {
      tell(T('importing', { name }));
      try {
        const d = await ask('POST', base(D.pid) + '/import', null, f), r = d.recordings.find((x) => x.id === d.imported);
        tell(T('imported', { name: r ? r.name : name }));
        return d;
      } catch (e) { tell(''); throw new Error(T('file_err', { file: f.name, msg: e.message })); }
    }, D.q.bring);
    D.q.file.value = '';
  }
  const change = (r, body) => ask('PUT', base(D.pid) + '/' + r.id, body);
  function play(r, b) {
    const on = playing(r) || waiting(r);
    act(async () => { live = await ask('POST', '/api/recording/' + (on ? 'stop' : 'play'), on ? {} : { project: D.pid, recording: r.id }); tell(T(on ? 'now_stopped' : 'now_plays', { name: r.name })); if (host.refresh) host.refresh(); return null; }, b);
  }
  const waiting = (r) => !!(live && live.waiting && live.waiting.project === D.pid && live.waiting.id === r.id);
  const playing = (r) => !!(live && live.playing && live.playing.project === D.pid && live.playing.id === r.id);
  function save(r, what) { const a = el('a', { href: `${base(D.pid)}/${r.id}/${what}`, download: fileName(r.name, what === 'fseq' ? '.fseq' : '.lsrec'), hidden: true }); D.dlg.append(a); a.click(); a.remove(); }
  async function rename(r) { await host.ask({ title: T('rename_title', { name: r.name }), input: true, value: r.name, go: T('go_rename'), run: async (name) => { took(await change(r, { name })); } }); }
  async function remove(r) { await host.ask({ title: T('del_title', { name: r.name }), text: T('del_text'), go: T('go_del'), danger: true, run: async () => { took(await ask('DELETE', base(D.pid) + '/' + r.id)); fail(null); tell(''); } }); if (D) D.q.bring.focus(); }

  function row(id) {
    const r = () => D.data.recordings.find((x) => x.id === id);
    const w = { name: el('span'), dot: el('span', { class: 'dot is-on', 'aria-hidden': 'true', hidden: true }), meta: el('span', { class: 'rec-meta hint' }), note: el('span', { class: 'rec-note hint' }), bar: el('progress', { max: '1', value: '0', 'aria-hidden': 'true' }),
      play: el('button', { type: 'button', class: 'btn btn-small rec-play', 'data-help': 'recording.play', onclick: () => play(r(), w.play) }), loop: el('input', { type: 'checkbox', 'data-help': 'recording.loop', onchange: () => act(() => change(r(), { loop: w.loop.checked })) }), loopText: el('span', { text: T('loop') }) };
    const item = (k, fn) => el('button', { type: 'button', role: 'menuitem', class: 'menu-item' + (k === 'del' ? ' danger' : ''), 'data-help': 'recording.' + k, text: T(k), onclick: () => { w.menu.open = false; w.sum.focus(); fn(r()); } });
    w.items = { rename: item('rename', rename), file: item('file', (x) => save(x, 'file')), fseq: item('fseq', (x) => save(x, 'fseq')), del: item('del', remove) };
    w.sum = el('summary', { class: 'btn btn-small btn-ghost', text: T('more'), 'data-help': 'recording.more' });
    const keys = (e) => {
      const all = Object.values(w.items).filter((x) => !x.hidden), i = all.indexOf(document.activeElement);
      const to = { ArrowDown: (i + 1) % all.length, ArrowUp: (i <= 0 ? all.length : i) - 1, Home: 0, End: all.length - 1 }[e.key];
      if (to == null || !w.menu.open) return;
      all[to].focus(); e.preventDefault();
    };
    // under its button, or above it where the window ends (fixed: the list it is in scrolls)
    const place = () => {
      if (!w.menu.open) return;
      const b = w.sum.getBoundingClientRect(), h = w.box.offsetHeight;
      w.box.style.left = Math.max(8, b.right - w.box.offsetWidth) + 'px';
      w.box.style.top = (b.bottom + h + 12 > window.innerHeight ? Math.max(8, b.top - h - 4) : b.bottom + 4) + 'px';
    };
    w.box = el('div', { class: 'menu rec-menu', role: 'menu' }, ...Object.values(w.items));
    w.menu = el('details', { class: 'rec-more', ontoggle: place, onkeydown: (e) => { keys(e); if (e.key === 'Escape' && w.menu.open) { w.menu.open = false; w.sum.focus(); e.stopPropagation(); e.preventDefault(); } }, onfocusout: (e) => { if (!w.menu.contains(e.relatedTarget)) w.menu.open = false; } }, w.sum, w.box);
    w.li = el('li', { class: 'rec-row' }, el('div', { class: 'rec-what' }, el('span', { class: 'rec-name' }, w.dot, w.name), w.meta, w.note), el('div', { class: 'rec-act' }, el('label', { class: 'map-check rec-loop' }, w.loop, w.loopText), w.play, w.menu), w.bar);
    return w;
  }
  function render() {
    if (!D) return;
    const q = D.q, d = D.data, s = D.o.show, on = onLights(), mk = d && d.making && d.making.state === 'working' ? d.making : null, take = live && live.taking && live.taking.project === D.pid ? live.taking : null;
    const had = document.activeElement;
    say(q.show, T('from_show')); q.show.disabled = !s || !!mk; say(q.showText, s ? T('from_show_text', { name: s.name, t: mmss(s.seconds + s.holds * Math.min(60, Math.max(0, Number(q.hold.value.trim().replace(',', '.')) || 0))) }) + (s.dirty ? ' ' + T('from_show_save') : '') : T('from_show_none')); q.holdField.hidden = !(s && s.holds); q.show.hidden = !s; q.showWay.classList.toggle('is-text', !s);
    say(q.lightsWord, T(take ? 'stop_taking' : 'from_lights')); q.lightsDot.hidden = !take; q.lights.disabled = !on && !take;
    say(q.lightsText, take ? T('taking', { t: mmss(take.seconds) }) : on ? T('from_lights_text') : T('from_lights_off', { name: host.nameOf(D.pid) })); q.putOn.hidden = on; say(q.putOn, T('put_on', { name: host.nameOf(D.pid) }));
    q.making.hidden = !mk;
    if (mk) {
      const l = left(mk.made - (D.from || 0), mk.frames - (D.from || 0), performance.now() - D.t0);
      q.bar.value = mk.frames ? mk.made / mk.frames : 0; say(q.give, T('cancel'));
      say(q.made, T('making', { name: mk.name, n: mmss(mk.made / 40), all: mmss(mk.frames / 40) }) + (l ? ', ' + T('making_left', { t: mmss(l) }) : ''));
    }
    if (had === q.show && mk) q.give.focus(); else if (had === q.give && !mk) q.show.focus();
    say(q.bring, T('import')); say(q.shut, T('close'));
    if (!d) { say(q.none, T('loading')); return; }
    q.retry.hidden = true; q.none.hidden = d.recordings.length > 0; say(q.none, T('none'));
    q.why.hidden = !d.recordings.some((r) => problem(r, on) === 'other'); say(q.why, T('others'));
    const ids = d.recordings.map((r) => r.id);
    for (const [id, w] of D.rows) if (!ids.includes(id)) { w.li.remove(); D.rows.delete(id); }
    d.recordings.forEach((r, i) => {
      if (!D.rows.has(r.id)) D.rows.set(r.id, row(r.id));
      const w = D.rows.get(r.id), run = playing(r), waits = waiting(r), why = problem(r, on), P = run ? live.playing : null;
      if (q.list.children[i] !== w.li) q.list.insertBefore(w.li, q.list.children[i] || null);
      say(w.name, r.name);
      const date = r.made ? new Date(r.made).toLocaleDateString(sv() ? 'sv-SE' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
      say(w.meta, r.error ? size(r.bytes, sv()) : [mmss(r.seconds), r.from === 'show' && r.show ? T('show_of', { show: r.show }) : T('of_lights'), date, size(r.bytes, sv())].filter(Boolean).join(' · '));
      const early = live && live.taken && live.taken.id === r.id ? said(live.taken.error || '') : '', dark = run ? night() : null;
      say(w.note, run ? T('playing', { t: mmss(P.t), all: mmss(P.seconds) }) + (P.loop && P.round > 1 ? ', ' + T('round', { n: P.round }) : '') + (dark ? '. ' + T(dark) : '') + (P.fault ? '. ' + T('fault') : '')
        : waits ? T(live.waiting.why === 'other' ? 'other' : 'row_' + live.waiting.why) + ' ' + T('waits') : why ? T(why, { name: host.nameOf(D.pid) }) : early || (r.whole === false ? T('cut') : ''));
      w.note.hidden = !w.note.textContent; w.note.classList.toggle('err', !run && (waits || why === 'broken' || !why && !!early));
      w.dot.hidden = !run; w.bar.hidden = !run; if (run) w.bar.value = P.seconds ? P.t / P.seconds : 0;
      const on_ = run || waits;
      say(w.play, T(on_ ? 'stop' : 'play')); w.play.setAttribute('aria-label', T(on_ ? 'stop_of' : 'play_of', { name: r.name })); w.play.disabled = !on_ && !!why;
      w.loop.checked = r.loop; w.loop.setAttribute('aria-label', T('loop_of', { name: r.name })); w.sum.setAttribute('aria-label', T('more_of', { name: r.name }));
      w.items.file.hidden = w.items.fseq.hidden = !!r.error;
    });
  }

  // ---------------------------------------------------------------- what plays, for the other pages
  let endedAt = null, earlyAt = null;
  function took_live(x) {
    if (!x) return;
    live = x;
    const e = x.ended, at = e ? e.at : 0, t = x.taken, tat = t ? t.at : 0;
    const newEnd = at > (endedAt || 0), newTaken = tat > (earlyAt || 0);       // (an answer from before may come after a newer one: that is no news)
    if (!D && endedAt !== null && newEnd && e.why && e.why !== 'end') host.toast(e.why === 'lost' ? lostText() : waitText() || reason(e.why, e.name), true);
    if (!D && earlyAt !== null && newTaken) host.toast(T('early', { name: t.name, why: said(t.error || '') }), true);
    if (D && (newEnd || newTaken)) { tell(waitText() || lostText()); again(300); }
    endedAt = Math.max(at, endedAt || 0); earlyAt = Math.max(tat, earlyAt || 0);                       // (with the dialog open it stands in the recording's row: a toast would lie behind it)
    if (D) render();
  }
  const api = {
    Logic, open, T,
    init(h) { host = h; },
    onState() { const S = host && host.state(); if (S) took_live(S.recording || { playing: null, taking: null, ended: null }); },
    onLive(x) { if (host && x) { const had = !!(live && live.taking); took_live(x); if (D && had && !x.taking) load(); } },
    playing: () => (live && live.playing) || null, taking: () => (live && live.taking) || null, off: () => !!(live && live.off),
    // Live's line about recordings, or ''
    note() {
      const p = api.playing(), t = api.taking();
      return [p ? T('note', { name: p.name }) : waitText() || lostText(), t ? T('taking_note') : ''].filter(Boolean).join(' ');
    },
    // the Timeline's button: [its text, what goes on now or '']
    button: () => [T('button'), api.taking() ? T('button_taking') : api.playing() ? T('button_plays') : ''],
    supported: () => { const S = host && host.state(); return !!(S && S.recording); },
    setLang() { if (D) D.dlg.close(); },
  };
  root.Recording = api;
  if (root.Tips) root.Tips.add('recording', STR);      // (hover help)
}(typeof window !== 'undefined' ? window : globalThis));
