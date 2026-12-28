/* Lightshaders – Timeline > Film: the show as a film of the 3D view, an MP4 with H.264 and, if you like, sound.

   The server plays the show frame by frame on a made-up clock (film.py), this page draws each frame with a 3D view of
   its own (View3D.mount with {film: [width, height]}) and the browser encodes them (WebCodecs). The film never leaves
   the computer, and nothing reaches the lights.

   The first part, Logic, needs no page: tests/film.js runs it in node.

   Film.open({ project, show, layout, settings, pose, roomHeight, strings, name, lang, remote })   (web/timeline.js) */
(function (root) {
  'use strict';

  // ---------------------------------------------------------------- Logic: an MP4 of finished H.264, AAC or Opus pieces
  const TICKS = 512;                                   // the video's clock: so many a frame
  const cat = (parts) => { const n = parts.reduce((s, p) => s + p.length, 0), out = new Uint8Array(n); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
  const u8 = (...v) => Uint8Array.from(v.map((x) => x & 255));
  const u16 = (...v) => u8(...v.flatMap((x) => [x >> 8, x]));
  const u32 = (...v) => { const b = new Uint8Array(v.length * 4), d = new DataView(b.buffer); v.forEach((x, i) => d.setUint32(i * 4, x >>> 0)); return b; };
  const s32 = (v) => { const b = new Uint8Array(v.length * 4), d = new DataView(b.buffer); v.forEach((x, i) => d.setInt32(i * 4, x)); return b; };
  const text = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  const box = (type, ...parts) => { const body = cat(parts); return cat([u32(body.length + 8), text(type), body]); };
  const full = (type, version, flags, ...parts) => box(type, u32((version << 24) | flags), ...parts);
  const UNIT = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);
  const runs = (a) => { const out = []; for (const v of a) { const l = out[out.length - 1]; if (l && l[1] === v) l[0]++; else out.push([1, v]); } return out; };
  // an esds with the AAC settings (AudioSpecificConfig)
  function esds(config, rate) {
    const tag = (t, ...p) => { const b = cat(p); return cat([u8(t, 0x80, 0x80, 0x80, b.length), b]); };
    return full('esds', 0, 0, tag(3, u16(1), u8(0), tag(4, u8(0x40, 0x15, 0, 0, 0), u32(rate, rate), tag(5, config)), tag(6, u8(2))));
  }
  // an OpusHead (its numbers lowest byte first) as MP4 has it
  function dops(head) {
    const d = new DataView(head.buffer, head.byteOffset, head.byteLength);
    return box('dOps', u8(0, head[9]), u16(d.getUint16(10, true)), u32(d.getUint32(12, true)), u16(d.getUint16(16, true)), u8(head[18]), head.subarray(19));
  }
  const COLOURS = { primaries: { bt709: 1, bt470bg: 5, smpte170m: 6 }, transfer: { bt709: 1, smpte170m: 6, 'iec61966-2-1': 13 }, matrix: { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6 } };
  function colr(c) {
    if (!c) return new Uint8Array(0);
    const of = (k) => COLOURS[k][c[k]] == null ? 2 : COLOURS[k][c[k]];
    return box('colr', text('nclx'), u16(of('primaries'), of('transfer'), of('matrix')), u8(c.fullRange ? 0x80 : 0));
  }
  // where each piece lies: [{size, key?, n}] of both, shared out a second at a time -> [{track, from, to}] in the file's order
  function order(video, audio, fps) {
    const out = [], rate = audio ? audio.rate : 1;
    let v = 0, a = 0, t = 0;
    const na = audio ? audio.samples.length : 0;
    while (v < video.length || a < na) {
      t++;
      const v0 = v, a0 = a;
      while (v < video.length && v < t * fps) v++;
      while (a < na && (a * audio.per - audio.skip) / rate < t) a++;
      if (v > v0) out.push({ track: 'video', from: v0, to: v });
      if (a > a0) out.push({ track: 'audio', from: a0, to: a });
    }
    return out;
  }
  /* The head of the file (all before the pictures and the sound) and the order they follow in.
     film: {width, height, fps, avcC, colour?, samples: [{size, key, n: which frame it is}]} in the order they were encoded,
     audio?: {codec: 'aac' | 'opus', rate, channels, config, per: samples in a packet, skip: samples before the sound begins,
     samples: [{size}]} */
  function mp4(film) {
    const { width, height, fps } = film, video = film.samples, audio = film.audio && film.audio.samples.length ? film.audio : null;
    const clock = 1000, vScale = fps * TICKS, secs = video.length / fps, plan = order(video, audio, fps);
    const shift = Math.max(0, ...video.map((s, i) => i - s.n));                    // (pictures encoded before earlier ones: shown later by this much)
    const head = (offsets) => {
      const table = (track, samples) => {
        const mine = plan.map((c, i) => [c, offsets[i]]).filter(([c]) => c.track === track), wide = mine.some(([, at]) => at > 0xffffffff);
        const per = runs(mine.map(([c]) => c.to - c.from)), first = [];
        let chunk = 1;
        for (const [n, v] of per) { first.push([chunk, v, 1]); chunk += n; }
        return [full('stsc', 0, 0, u32(first.length, ...first.flat())), full('stsz', 0, 0, u32(0, samples.length), u32(...samples.map((s) => s.size))),
          wide ? full('co64', 0, 0, u32(mine.length, ...mine.flatMap(([, at]) => [Math.floor(at / 4294967296), at]))) : full('stco', 0, 0, u32(mine.length, ...mine.map(([, at]) => at)))];
      };
      const trak = (id, kind, scale, length, lead, entry, times, samples) => box('trak',
        full('tkhd', 0, 3, u32(0, 0, id, 0, Math.round(secs * clock), 0, 0), u16(0, 0, kind === 'soun' ? 0x100 : 0, 0), UNIT, u32(kind === 'vide' ? width * 65536 : 0, kind === 'vide' ? height * 65536 : 0)),
        box('edts', full('elst', 0, 0, u32(1, Math.round(Math.min(secs, (length - lead) / scale) * clock), lead, 0x10000))),
        box('mdia', full('mdhd', 0, 0, u32(0, 0, scale, length), u16(0x55c4, 0)), full('hdlr', 0, 0, u32(0), text(kind), u32(0, 0, 0), text(kind === 'vide' ? 'Video\0' : 'Sound\0')),
          box('minf', kind === 'vide' ? full('vmhd', 0, 1, u16(0, 0, 0, 0)) : full('smhd', 0, 0, u16(0, 0)), box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
            box('stbl', full('stsd', 0, 0, u32(1), entry), ...times, ...table(kind === 'vide' ? 'video' : 'audio', samples)))));
      const cts = runs(video.map((s, i) => (s.n - i + shift) * TICKS)), keys = video.flatMap((s, i) => (s.key ? [i + 1] : []));
      const traks = [trak(1, 'vide', vScale, video.length * TICKS, shift * TICKS,
        box('avc1', u8(0, 0, 0, 0, 0, 0), u16(1, 0, 0), u32(0, 0, 0), u16(width, height), u32(0x480000, 0x480000, 0), u16(1), new Uint8Array(32), u16(24, 0xffff), box('avcC', film.avcC), colr(film.colour), box('pasp', u32(1, 1))),
        [full('stts', 0, 0, u32(1, video.length, TICKS)), ...(cts.length > 1 || cts[0][1] ? [full('ctts', 1, 0, u32(cts.length), s32(cts.flat()))] : []), full('stss', 0, 0, u32(keys.length, ...keys))], video)];
      if (audio) {
        const own = audio.codec === 'aac' ? esds(audio.config, audio.bitrate || 0) : dops(audio.config);
        traks.push(trak(2, 'soun', audio.rate, audio.samples.length * audio.per, audio.skip,
          box(audio.codec === 'aac' ? 'mp4a' : 'Opus', u8(0, 0, 0, 0, 0, 0), u16(1), u32(0, 0), u16(audio.channels, 16, 0, 0), u32(audio.rate * 65536), own), [full('stts', 0, 0, u32(1, audio.samples.length, audio.per))], audio.samples));
      }
      return cat([box('ftyp', text('isom'), u32(512), text('isomiso2avc1mp41')),
        box('moov', full('mvhd', 0, 0, u32(0, 0, clock, Math.round(secs * clock), 0x10000), u16(0x100, 0), u32(0, 0), UNIT, u32(0, 0, 0, 0, 0, 0, traks.length + 1)), ...traks)]);
    };
    const sizes = plan.map((c) => (c.track === 'video' ? video : audio.samples).slice(c.from, c.to).reduce((s, x) => s + x.size, 0));
    const all = sizes.reduce((s, x) => s + x, 0);
    const mdat = all + 8 > 0xffffffff ? cat([u32(1), text('mdat'), u32(Math.floor((all + 16) / 4294967296), all + 16)]) : cat([u32(all + 8), text('mdat')]);
    const at = (start) => { let p = start; return sizes.map((s) => { const o = p; p += s; return o; }); };
    let front = head(at(0)), offsets;                                                 // (its length says where the pictures begin; twice, should the places need 64 bits)
    for (let i = 0; i < 2; i++) { offsets = at(front.length + mdat.length); front = head(offsets); }
    return { head: cat([front, mdat]), plan };
  }
  // frames as the server counts them: which second of the show, how much is left (s) at this pace
  const left = (done, all, ms) => (done < 5 || ms < 1000 ? null : Math.max(1, Math.round((all - done) * ms / done / 1000)));
  const mmss = (s) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;
  const bitrate = (w, h, fps) => Math.round(w * h * Math.pow(fps / 30, 0.6) * 6);     // (dark pictures with soft beams: too few bits show as steps)
  // a measured delay is one of the few that encoders have, or what was measured
  const lead = (n) => { const near = [0, 1024, 2048, 2112].find((x) => Math.abs(x - n) <= 48); return near == null ? Math.min(8192, Math.max(0, n)) : near; };
  const Logic = { lead, mp4, order, esds, dops, colr, left, mmss, bitrate, TICKS };
  if (typeof module !== 'undefined' && module.exports) { module.exports = Logic; return; }

  // ---------------------------------------------------------------- words
  const STR = {
    en: {
      title: 'Film {name}', intro: 'The whole show in the 3D view, seen from where its camera is now, as an MP4. It is made on this computer and nothing is sent to the lights.',
      size: 'Size', size_720: '1280 × 720', size_1080: '1920 × 1080', size_tall: '1080 × 1920 (upright)', fps: 'Frames a second', hold: 'Seconds at each hold', sound: 'Sound',
      sound_none: 'No sound', choose: 'Choose a file…', sound_off: 'Remove', offset: 'The sound starts at (s)', offset_hint: 'Seconds into the film. Less than 0 leaves out the beginning of the sound.',
      length: 'Length: {t}', length_holds: 'Length: {t}, with {n} holds', length_hold: 'Length: {t}, with 1 hold', too_long: 'A film can be 20 minutes at most.', make: 'Make the film', cancel: 'Cancel', close: 'Close', again: 'Change and film again', save: 'Save the film',
      p_sound: 'Reading the sound', p_frames: '{n} of {all} frames', p_left: 'about {t} left', p_finish: 'Putting the film together',
      done: '{t}, {mb} MB', done_silent: 'The sound couldn’t be encoded by this browser, so the film is silent.', stopped: 'The film was stopped.', unsaved: 'The film isn’t saved. Press Close again to throw it away.',
      no_codec: 'This browser can’t make films (it has no H.264 encoder). Chrome, Edge and the Lightshaders app can.', bad_sound: 'That sound file can’t be read here. MP3, WAV, M4A and FLAC work.',
      bad_hold: 'Seconds at each hold: from 0 to 60.', bad_offset: 'Give the sound’s start in seconds, −3600 to 1200.', lost: 'The graphics card dropped the picture. Try again, or in a smaller size.', err: 'That didn’t work: {msg}',
      effect: 'An effect in the show stopped: {msg}', picture: 'The film as it is made',
    },
    sv: {
      title: 'Filma {name}', intro: 'Hela showen i 3D-vyn, sedd därifrån kameran är nu, som en MP4. Den görs på den här datorn och inget skickas till lamporna.',
      size: 'Storlek', size_720: '1280 × 720', size_1080: '1920 × 1080', size_tall: '1080 × 1920 (stående)', fps: 'Bilder i sekunden', hold: 'Sekunder vid varje håll', sound: 'Ljud',
      sound_none: 'Inget ljud', choose: 'Välj en fil…', sound_off: 'Ta bort', offset: 'Ljudet börjar vid (s)', offset_hint: 'Sekunder in i filmen. Under 0 hoppar över början av ljudet.',
      length: 'Längd: {t}', length_holds: 'Längd: {t}, med {n} håll', length_hold: 'Längd: {t}, med 1 håll', too_long: 'En film kan vara högst 20 minuter.', make: 'Gör filmen', cancel: 'Avbryt', close: 'Stäng', again: 'Ändra och filma igen', save: 'Spara filmen',
      p_sound: 'Läser ljudet', p_frames: '{n} av {all} bilder', p_left: 'ungefär {t} kvar', p_finish: 'Sätter ihop filmen',
      done: '{t}, {mb} MB', done_silent: 'Den här webbläsaren kunde inte koda ljudet, så filmen är tyst.', stopped: 'Filmen avbröts.', unsaved: 'Filmen är inte sparad. Tryck på Stäng igen för att slänga den.',
      no_codec: 'Den här webbläsaren kan inte göra filmer (den saknar H.264-kodare). Chrome, Edge och Lightshaders-appen kan.', bad_sound: 'Ljudfilen går inte att läsa här. MP3, WAV, M4A och FLAC fungerar.',
      bad_hold: 'Sekunder vid varje håll: från 0 till 60.', bad_offset: 'Ange ljudets start i sekunder, −3600 till 1200.', lost: 'Grafikkortet tappade bilden. Försök igen, eller i en mindre storlek.', err: 'Det gick inte: {msg}',
      effect: 'En effekt i showen stannade: {msg}', picture: 'Filmen medan den görs',
    },
  };
  const SIZES = { 720: [1280, 720], 1080: [1920, 1080], tall: [1080, 1920] }, MAX = 20 * 60, RATE = 48000;
  // the server's refusals, in the page's language
  const REFUSED = [
    [/^Another film is being made/, 'En annan film görs på den här servern. Vänta på den, eller avbryt den där.'],
    [/^That film isn't being made/, 'Filmen görs inte längre. Börja om.'],
    [/^This project has no lights/, 'Projektet har inga lampor att filma.'],
    [/^This project has too many LEDs/, 'Projektet har för många lysdioder för en film.'],
    [/^A film can be/, 'En film kan vara högst 20 minuter.'],
    [/^A project file is busy/, 'En projektfil är upptagen. Försök igen om en stund.'],
    [/^No such project/, 'Projektet finns inte längre.'],
  ];
  class Stopped extends Error {}
  let F = null;
  const T = (k, v) => { let s = (STR[F.o.lang()] || STR.en)[k]; for (const x in v || {}) s = s.split('{' + x + '}').join(String(v[x])); return s; };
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
  const num = (s) => (/^\s*[-−]?\d+([.,]\d+)?\s*$/.test(s) ? Number(String(s).replace('−', '-').replace(',', '.')) : NaN);
  const holds = () => {                                // (as film.py: none on timecode, once for cues at the same time, at 0 as its last cue says)
    const cues = F.o.show.cues, first = cues.filter((q) => q.at === 0).pop();
    return F.o.show.timecode ? 0 : new Set(cues.filter((q) => q.hold && q.at > 0).map((q) => q.at)).size + (first && first.hold ? 1 : 0);
  };

  // ---------------------------------------------------------------- the dialog
  function open(o) {
    if (F) return;
    const id = (k) => 'film_' + k, field = (k, input, hint) => el('label', { class: 'field' }, el('span', { text: '' }), input, hint || null);
    let last = {};
    try { last = Object(JSON.parse(o.store.get('film') || '{}')); } catch (e) { /* as if nothing was chosen before */ }
    F = { o, job: null, url: null, back: document.activeElement };
    const q = F.q = {
      title: el('h2', { id: 'filmTitle', text: T('title', { name: o.name }) }), intro: el('p', { class: 'proj-dialog-text', text: T('intro') }),
      size: el('select', { id: id('size'), 'data-help': 'film.size' }, ...['720', '1080', 'tall'].map((k) => el('option', { value: k, text: T('size_' + k), selected: k === (last.size || '1080') }))),
      fps: el('select', { id: id('fps'), 'data-help': 'film.fps' }, ...[30, 60].map((k) => el('option', { value: String(k), text: String(k), selected: k === (last.fps || 30) }))),
      hold: el('input', { id: id('hold'), type: 'text', inputmode: 'decimal', value: String(last.hold == null ? 2 : last.hold), 'data-help': 'film.hold', oninput: () => idle() }),
      sound: el('input', { id: id('sound'), type: 'file', accept: 'audio/*,.mp3,.wav,.m4a,.flac,.ogg', hidden: true, onchange: () => idle() }), soundName: el('span', { class: 'film-file' }),
      choose: el('button', { type: 'button', class: 'btn btn-small', text: T('choose'), 'aria-describedby': 'filmSound', 'data-help': 'film.sound', onclick: () => q.sound.click() }),
      soundOff: el('button', { type: 'button', class: 'btn btn-small btn-ghost', text: T('sound_off'), onclick: () => { q.sound.value = ''; idle(); q.choose.focus(); } }),
      offset: el('input', { id: id('offset'), type: 'text', inputmode: 'decimal', value: '0', 'data-help': 'film.offset', oninput: () => idle() }),
      sum: el('p', { class: 'hint', 'aria-live': 'polite' }), err: el('p', { class: 'form-error', role: 'alert', hidden: true }),
      stage: el('div', { class: 'film-stage', role: 'img', 'aria-label': T('picture'), hidden: true }), bar: el('progress', { max: '1', value: '0', 'aria-labelledby': 'filmSaid' }), said: el('p', { class: 'hint', id: 'filmSaid' }),
      video: el('video', { class: 'film-video', controls: true, playsinline: true, hidden: true }),
      shut: el('button', { type: 'button', class: 'btn btn-ghost', onclick: () => (F.job ? F.job.stop() : close()) }), again: el('button', { type: 'button', class: 'btn', hidden: true, onclick: () => { drop(); idle(); q.size.focus(); } }),
      go: el('button', { type: 'submit', class: 'btn btn-primary' }),
    };
    const L = { size: field('size', q.size), fps: field('fps', q.fps), hold: field('hold', q.hold), sound: el('div', { class: 'field' }, el('span', { id: 'filmSound' }), el('div', { class: 'film-sound' }, q.choose, q.soundName, q.soundOff, q.sound)), offset: field('offset', q.offset, el('span', { class: 'hint', text: T('offset_hint') })) };
    for (const k in L) L[k].firstChild.textContent = T(k);
    F.L = L;
    q.form = el('div', { class: 'film-form' }, el('div', { class: 'field-row' }, L.size, L.fps, holds() ? L.hold : null), L.sound, L.offset, q.sum);
    q.run = el('div', { class: 'film-run', hidden: true }, q.bar, q.said);
    F.dlg = el('dialog', { class: 'proj-dialog film-dialog', 'aria-labelledby': 'filmTitle', oncancel: (e) => { if (e.target !== e.currentTarget) return; e.preventDefault(); if (F) { if (F.job) F.job.stop(); else close(); } }, onclose: (e) => { if (F && e.target === F.dlg) gone(); } },      // (Escape pressed twice in a row closes it without asking; the file field has a `cancel` too)
      el('form', { novalidate: true, onsubmit: (e) => { e.preventDefault(); if (F.url) save(); else make(); } }, q.title, q.intro, q.form, q.stage, q.video, q.run, q.err, el('div', { class: 'proj-dialog-actions' }, q.shut, q.again, q.go)));
    document.body.append(F.dlg);
    idle();
    F.dlg.showModal();
    can().then((c) => { if (F && !c) { fail(T('no_codec')); q.go.disabled = true; } });
  }
  const seconds = () => { const h = holds() ? num(F.q.hold.value) : 0; return h >= 0 && h <= 60 ? F.o.show.length + h * holds() : NaN; };
  function fail(msg, plain) { F.q.err.textContent = msg; F.q.err.hidden = !msg; F.q.err.className = plain ? 'hint' : 'form-error'; }
  function show(part) {
    const q = F.q;
    q.form.hidden = q.intro.hidden = part !== 'form'; q.stage.hidden = part !== 'run'; q.run.hidden = part === 'form'; q.bar.hidden = part !== 'run'; q.video.hidden = q.again.hidden = part !== 'done';
    q.shut.textContent = T(part === 'run' ? 'cancel' : 'close'); q.go.hidden = part === 'run'; q.go.textContent = T(part === 'done' ? 'save' : 'make'); q.again.textContent = T('again');
  }
  function idle() {
    const q = F.q, n = holds(), s = seconds(), long = s > MAX;
    show('form'); fail('');
    const file = q.sound.files && q.sound.files[0];
    F.L.offset.hidden = q.soundOff.hidden = !file; q.soundName.textContent = file ? file.name : T('sound_none');
    q.sum.textContent = !isFinite(s) ? '' : long ? T('too_long') : T(n > 1 ? 'length_holds' : n ? 'length_hold' : 'length', { t: mmss(s), n });
    q.go.disabled = long;
  }
  function drop() { F.last = null; F.saved = F.asked = false; if (F.url) { F.q.video.pause(); F.q.video.removeAttribute('src'); F.q.video.load(); URL.revokeObjectURL(F.url); F.url = null; } }
  function close() {
    if (!F || F.job) return;
    if (F.url && !F.saved && !F.asked) { F.asked = true; fail(T('unsaved'), true); return; }
    F.dlg.close();
    gone();
  }
  // the dialog is closed, however that came about: what it was making stops
  function gone() {
    if (!F) return;
    const { back, dlg, job } = F;
    drop();
    F = null;
    if (job) job.stop();
    dlg.remove();
    if (back && back.isConnected) back.focus();
  }
  function save() {
    const a = el('a', { href: F.url, download: (F.o.name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim() || 'show') + '.mp4', hidden: true });
    F.dlg.append(a); a.click(); a.remove();
    F.saved = true; fail('');
  }
  async function make() {
    const q = F.q, hold = holds() ? num(q.hold.value) : 0, file = q.sound.files && q.sound.files[0], offset = file ? num(q.offset.value) : 0, [w, h] = SIZES[q.size.value], fps = +q.fps.value;
    if (!(hold >= 0 && hold <= 60)) { fail(T('bad_hold')); q.hold.focus(); return; }
    if (!(offset >= -3600 && offset <= MAX)) { fail(T('bad_offset')); q.offset.focus(); return; }
    F.o.store.set('film', JSON.stringify({ size: q.size.value, fps, hold: holds() ? hold : 2 }));
    fail(''); q.bar.removeAttribute('value'); q.said.textContent = ''; show('run'); q.shut.focus();
    q.stage.style.aspectRatio = `${w} / ${h}`; q.stage.classList.toggle('is-tall', h > w);
    const job = F.job = { on: true, stop() { this.on = false; if (this.wake) this.wake(); } };
    const t0 = performance.now();
    try {
      const got = await film(job, { w, h, fps, hold, file, offset }, (k, v) => {
        if (k === 'frames') { q.bar.value = v.n / v.all; const s = left(v.n, v.all, performance.now() - v.since); q.said.textContent = T('p_frames', { n: Math.min(v.n, v.all), all: v.all }) + (s ? ', ' + T('p_left', { t: mmss(s) }) : ''); } else q.said.textContent = T('p_' + k);
      });
      if (!F || F.job !== job) return;                  // (closed meanwhile)
      F.job = null;
      F.url = URL.createObjectURL(got.blob); q.video.src = F.url;
      q.said.textContent = T('done', { t: mmss(got.frames / fps), mb: (got.blob.size / 1e6).toFixed(got.blob.size < 1e7 ? 1 : 0).replace('.', F.o.lang() === 'sv' ? ',' : '.') }) + (got.silent ? '. ' + T('done_silent') : '');
      if (got.error) fail(T('effect', { msg: got.error }));
      F.last = Object.assign(got, { ms: performance.now() - t0 });
      show('done'); q.go.focus();
    } catch (e) {
      if (!F || F.job !== job) return;
      F.job = null; idle();
      fail(e instanceof Stopped ? T('stopped') : e.plain ? e.message : T('err', { msg: e.message }), e instanceof Stopped);
      q.go.focus();
    }
  }

  // ---------------------------------------------------------------- making it
  const PROFILES = ['640034', '640033', '64002a', '640028', '4d002a', '4d0028', '42002a', '420028', '42e01f'];
  async function codec(w, h, fps) {
    if (!window.VideoEncoder || !window.VideoFrame) return null;
    for (const p of PROFILES) {
      const c = { codec: 'avc1.' + p, width: w, height: h, framerate: fps, bitrate: bitrate(w, h, fps), bitrateMode: 'variable', latencyMode: 'quality', avc: { format: 'avc' } };
      try { if ((await VideoEncoder.isConfigSupported(c)).supported) return c; } catch (e) { /* the next one */ }
    }
    return null;
  }
  const can = async () => !!(await codec(1280, 720, 30));
  const plain = (msg) => Object.assign(new Error(msg), { plain: true });
  async function ask(of, body) {
    const res = await fetch(`/api/projects/${encodeURIComponent(of.project)}/shows/film`, { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) });
    const d = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = d && typeof d.detail === 'string' ? d.detail : String(res.status), sv = of.lang() === 'sv' && REFUSED.find(([re]) => re.test(msg));
      throw Object.assign(new Error(sv ? sv[1] : msg), { plain: res.status === 409 || !!sv });
    }
    return d;
  }
  const bytes = (c) => { const b = new Uint8Array(c.byteLength); c.copyTo(b); return b; };
  const copy = (d) => (ArrayBuffer.isView(d) ? new Uint8Array(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength)) : new Uint8Array(d.slice(0)));
  // the sound of exactly `secs` seconds, silent where the file has none -> {codec, rate, channels, config, per, skip, samples, data} or null: no encoder
  async function sound(job, file, offset, secs) {
    if (!window.AudioEncoder || !window.AudioData) return null;
    let conf = null;
    for (const c of ['mp4a.40.2', 'opus']) {
      const x = { codec: c, sampleRate: RATE, numberOfChannels: 2, bitrate: 192000 };
      try { if ((await AudioEncoder.isConfigSupported(x)).supported) { conf = x; break; } } catch (e) { /* the next one */ }
    }
    if (!conf) return null;
    let buf;
    try { buf = await new OfflineAudioContext(2, 1, RATE).decodeAudioData(await file.arrayBuffer()); } catch (e) { throw plain(T('bad_sound')); }
    const chans = [0, 1].map((c) => buf.getChannelData(Math.min(c, buf.numberOfChannels - 1))), start = Math.round(offset * RATE), aac = conf.codec !== 'opus';
    const out = { codec: aac ? 'aac' : 'opus', rate: RATE, channels: 2, config: null, per: aac ? 1024 : 960, skip: 0, bitrate: conf.bitrate, samples: [], data: [] };
    let broke = null;
    const enc = new AudioEncoder({ error: (e) => { broke = e; }, output: (chunk, meta) => {
      if (meta && meta.decoderConfig && meta.decoderConfig.description) out.config = copy(meta.decoderConfig.description);
      out.samples.push({ size: chunk.byteLength }); out.data.push(bytes(chunk));
    } });
    enc.configure(conf);
    const all = Math.round(secs * RATE) + 4 * out.per, step = 48 * out.per;       // (a little more: the encoder's own delay is cut from the front)
    for (let at = 0; at < all && !broke; at += step) {
      if (!job.on) { if (enc.state !== 'closed') enc.close(); throw new Stopped(); }
      const n = Math.min(step, all - at), d = new Float32Array(n * 2);
      for (let c = 0; c < 2; c++) for (let i = Math.max(0, start - at); i < n && at + i - start < buf.length; i++) d[c * n + i] = chans[c][at + i - start];
      const a = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(at / RATE * 1e6), data: d });
      enc.encode(a); a.close();
      if (enc.encodeQueueSize > 8) await new Promise((r) => { enc.addEventListener('dequeue', r, { once: true }); });
    }
    try { await enc.flush(); } catch (e) { broke = broke || e; }
    if (enc.state !== 'closed') enc.close();
    if (broke || !out.config) return null;
    out.skip = aac ? await aacDelay(conf) : new DataView(out.config.buffer).getUint16(10, true);
    const keep = Math.ceil((secs * RATE + out.skip) / out.per);
    out.samples.length = out.data.length = Math.min(keep, out.samples.length);
    return out;
  }
  // samples the browser's AAC encoder puts before the sound (0, 1024, 2112: they differ): a tone that begins at a known
  // place is encoded, decoded and looked for
  async function aacDelay(conf) {
    const AT = 9000, n = 24 * 1024, d = new Float32Array(n * 2), got = [];
    for (let i = AT; i < n; i++) d[i] = d[n + i] = 0.5 * Math.sin((i - AT) * 2 * Math.PI * 1000 / RATE);
    try {
      const bad = () => {}, heard = [];
      let dc = null;
      const enc = new AudioEncoder({ error: bad, output: (c, meta) => { if (meta && meta.decoderConfig) dc = meta.decoderConfig; got.push(c); } });
      enc.configure(conf);
      const a = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: n, numberOfChannels: 2, timestamp: 0, data: d });
      enc.encode(a); a.close(); await enc.flush(); enc.close();
      const dec = new AudioDecoder({ error: bad, output: (x) => { const b = new Float32Array(x.numberOfFrames); x.copyTo(b, { planeIndex: 0, format: 'f32-planar' }); heard.push(b); x.close(); } });
      dec.configure(dc); got.forEach((c) => dec.decode(c)); await dec.flush(); dec.close();
      let at = 0;
      for (const b of heard) { const i = b.findIndex((v) => Math.abs(v) > 0.12); if (i >= 0) return lead(at + i - AT); at += b.length; }
    } catch (e) { /* as most encoders do */ }
    return 1024;
  }

  async function film(job, o, said) {
    const of = F.o, stage = F.q.stage, alive = () => { if (!job.on) throw new Stopped(); };
    const conf = await codec(o.w, o.h, o.fps);
    if (!conf) throw plain(T('no_codec'));
    let view = null, enc = null, id = null, broke = null;
    const samples = [], blobs = [], pieces = [];       // (pieces: of the second being made; blobs: the seconds that are ready)
    let avcC = null, colour = null;
    const second = () => { if (pieces.length) { blobs.push({ n: pieces.length, blob: new Blob(pieces) }); pieces.length = 0; } };
    try {
      const start = await ask(of, { show: of.show, fps: o.fps, hold: o.hold });
      id = start.film;
      alive();
      let audio = null;
      if (o.file) { said('sound'); audio = await sound(job, o.file, o.offset, start.seconds + 1); }
      alive();
      stage.replaceChildren();
      view = window.View3D.mount(stage, { layout: of.layout, settings: Object.assign({}, of.settings, { quality: 'high' }), strings: of.strings, hint: false, compact: true, roomHeight: of.roomHeight, film: [o.w, o.h] });
      if (!view.supported) throw plain(T('lost'));
      view.film.pose(of.pose);
      enc = new VideoEncoder({ error: (e) => { broke = e; if (job.wake) job.wake(); }, output: (chunk, meta) => {
        const dc = meta && meta.decoderConfig;
        if (dc && dc.description) { avcC = copy(dc.description); colour = dc.colorSpace || null; }
        samples.push({ size: chunk.byteLength, key: chunk.type === 'key', n: Math.round(chunk.timestamp * o.fps / 1e6) });
        pieces.push(bytes(chunk));
        if (samples.length % o.fps === 0) second();
      } });
      enc.configure(conf);
      const since = performance.now(), all = start.frames;
      let n = 0, error = null, next = ask(of, { film: id, from: 0 });
      for (;;) {
        const d = await next;
        alive();
        error = d.error || error;
        next = d.done ? null : ask(of, { film: id, from: n + d.frames.length });
        if (next) next.catch(() => {});                // (said when it is waited for)
        for (const fr of d.frames) {
          if (view.isLost()) throw plain(T('lost'));
          const canvas = view.film.draw(n / o.fps, 1 / o.fps, fr);
          const f = new VideoFrame(canvas, { timestamp: Math.round(n * 1e6 / o.fps), duration: Math.round(1e6 / o.fps), alpha: 'discard' });
          try { if (broke) throw broke; enc.encode(f, { keyFrame: n % (o.fps * 2) === 0 }); } finally { f.close(); }
          n++;
          while (enc.state === 'configured' && enc.encodeQueueSize > 6 && job.on) await new Promise((r) => { job.wake = r; enc.addEventListener('dequeue', r, { once: true }); });
          if (broke) throw broke;
          alive();
          if (n % 5 === 0) said('frames', { n, all, since });
        }
        if (d.done) break;
      }
      said('finish');
      id = null;
      try { await enc.flush(); } catch (e) { throw broke || e; }
      alive();
      if (broke) throw broke;
      second();
      if (!n || samples.length !== n || !avcC) throw new Error(`${samples.length} / ${n}`);
      if (audio) { const keep = Math.ceil((n / o.fps * RATE + audio.skip) / audio.per); audio.samples.length = audio.data.length = Math.min(keep, audio.data.length); }
      const { head, plan } = mp4({ width: o.w, height: o.h, fps: o.fps, avcC, colour, samples, audio });
      let v = 0;
      const parts = [head, ...plan.flatMap((c) => (c.track === 'video' ? [blobs[v++].blob] : audio.data.slice(c.from, c.to)))];
      return { blob: new Blob(parts, { type: 'video/mp4' }), frames: n, silent: !!o.file && !audio, error, codec: conf.codec, sound: audio && audio.codec };
    } finally {
      if (id) ask(of, { film: id, stop: true }).catch(() => {});
      if (enc && enc.state !== 'closed') enc.close();
      if (view) view.destroy();
    }
  }

  root.Film = { open, can, close, Logic, isOpen: () => !!F, _last: () => F && F.last };
  if (root.Tips) root.Tips.add('film', STR);           // (hover help)
}(typeof window !== 'undefined' ? window : this));
