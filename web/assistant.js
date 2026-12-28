/* Lightshaders – the Assistant panel (phase 14c; docs/assistant.md is the interface, docs/product/phase-14c.md the reasons).

   At the right of every page: the switch "Live on the lights", what the assistant read and changed (with Show and Undo), a
   preview of the effect it works on, and a terminal that runs Claude Code. Setup › Assistant has how to connect, the switch
   that enables the terminal, and what is missing for it. Only from the local network, and the terminal only on the lights PC.

   Everything here reads GET /api/assistant again when `assistant.rev` in the state moves. The first part (Logic) needs no page:
   tests/assistant.js runs it in node.

   Assistant.init(host) once, host = { lang(), toast(msg, isError), announce(msg), ask(opts) -> Promise, state(), store, remote(),
     name(), applyRail(), v3Strings(), openId(), nameOf(id), openProject(id) -> Promise<false: the person stayed>,
     route() -> 'setup/groups', item() -> id of the thing open there or '', busy() -> the page must stay as it is,
     place({view, sub, item}) goes there and opens the item }
   Then onState(), onRoute(), setLang(), needsRail() (no room for the full sidebar), there() (this server has an assistant),
   setupVisible(bool). */
(function () {
  'use strict';

  const Logic = (() => {
    const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

    // ---- the list: runs of reads become one row
    function fold(log) {
      const rows = [];
      for (const e of log) {
        const last = rows[rows.length - 1];
        if (e.kind !== 'read' || e.status === 'refused') rows.push({ key: 'e' + e.id, entry: e });
        else if (last && last.reads) { last.reads.push(e); last.key = 'r' + e.id; }     // (the oldest one names the row: new reads don't close it)
        else rows.push({ key: 'r' + e.id, reads: [e] });
      }
      return rows;
    }
    // what an entry's row says: 'read' | 'refused' | 'undone' | 'can' (be undone) | 'changed' (by someone since) | 'gone' (too old) | 'done'
    function stateOf(e) {
      if (e.status === 'refused' || e.status === 'undone') return e.status;
      if (e.kind === 'read') return 'read';
      return e.undo === 'yes' ? 'can' : ['changed', 'removed', 'gone'].includes(e.undo) ? e.undo : 'done';
    }
    // 'changed' by a later line in the list itself?
    const later = (e, log) => log.some((x) => x.id > e.id && x.status === 'done' && x.kind === e.kind && x.project === e.project && x.area === e.area && (e.kind === 'lights' || x.item === e.item) && x.undo === 'yes');
    const newest = (log) => log.reduce((n, e) => Math.max(n, e.id), 0);
    // the menu's mark: something changed that hasn't been on screen
    const marked = (log, seen) => log.some((e) => e.kind !== 'read' && e.status === 'done' && e.id > seen);

    // where an entry's thing is in the app, or null. other: in another project than the one open
    const AREAS = { group: ['setup', 'groups'], control: ['inputs', 'controls'], show: ['timeline', ''], patch: ['outputs', 'patch'], projection: ['setup', 'projection'], programmer: ['programmer', ''], palette: ['programmer', ''], look: ['programmer', ''], list: ['programmer', ''] };
    function place(e, at) {
      const on = e.project === at.lights, p = { project: e.project, other: !!e.project && e.project !== at.open, item: e.item || '' };
      const to = (view, sub) => Object.assign(p, { view, sub });
      if (e.kind === 'lights' || e.area === 'layers') return on ? to('live', '') : null;      // (Live is the project on the lights)
      if (e.area === 'effect') return !e.item ? null : on ? to('editor', 'studio') : to('setup', 'devices');      // the Editor opens effects of the project on the lights; another one's play in Setup's preview
      const a = AREAS[e.area];
      return a ? to(a[0], a[1]) : null;
    }
    // the effect to preview: the last one it made or changed that is still there
    function effectOf(log) {
      const gone = new Set(log.filter((e) => e.area === 'effect' && e.new && e.status === 'undone').map((e) => e.project + '/' + e.item));
      return log.find((e) => e.area === 'effect' && e.kind === 'change' && e.status !== 'refused' && e.item && !gone.has(e.project + '/' + e.item)) || null;
    }

    // ---- Follow: the page goes where the assistant works, until the person goes somewhere themself.
    // where = {route, item, open}; userAt: when the person last pressed something outside the panel (ms, as now).
    // What a page changes by itself (a show that loaded, another project put on the lights) isn't the person leaving.
    function follower() {
      const F = { on: false, why: '', entry: null, cursor: 0, at: null, from: '', movedAt: 0, pending: false };
      const same = (a, b) => a.route === b.route && a.item === b.item && a.open === b.open;
      F.start = (where, id, now) => { Object.assign(F, { on: true, why: '', entry: null, cursor: id, at: where, movedAt: now, pending: false }); };
      F.stop = (why) => { F.on = false; F.why = why || ''; F.entry = null; };
      F.went = (where, now) => { F.from = F.at ? F.at.route : ''; F.at = where; F.movedAt = now; F.pending = true; F.why = ''; F.entry = null; };
      // the log moved -> where to go, or null (then why says what it waits for: 'busy' | 'other', about F.entry)
      F.log = (log, at, busy) => {
        const top = newest(log), from = top < F.cursor ? top : F.cursor;      // (a log that started again)
        const e = log.find((x) => x.id > from && x.kind === 'change' && x.status === 'done' && place(x, at));
        F.cursor = top;
        if (!F.on || !e) return null;
        const p = place(e, at);
        F.why = p.other ? 'other' : busy ? 'busy' : ''; F.entry = F.why ? e : null;
        return F.why ? null : p;
      };
      // is the page still where Follow left it? -> true if it stopped just now
      F.look = (where, userAt, now) => {
        if (!F.on || !F.at) return false;
        if (F.pending) {                                // (the page takes a moment to get there)
          if (where.route === F.at.route) F.pending = false;
          else if (now - F.movedAt < 1500 && (where.route === F.from || userAt <= F.movedAt)) return false;
        }
        if (same(where, F.at)) return false;
        if (!where.item && where.route === F.at.route && where.open === F.at.open) return false;      // (its list isn't there yet, or shows nothing)
        if (where.route !== F.at.route || userAt > F.movedAt) { F.stop('moved'); return true; }
        F.at = where;
        return false;
      };
      return F;
    }

    // ---- the page's room: at least 640 px for the page itself, beside the folded sidebar (64 px)
    const MIN = 300, BESIDE = 1024;                      // narrower windows: the panel covers the page
    const widest = (vw) => Math.max(MIN, vw - 64 - 640);
    const clampWidth = (w, vw) => Math.round(Math.min(widest(vw), Math.max(MIN, Number.isFinite(w) ? w : 380)));
    // the pages lay themselves out by the window's width (@media): with the panel open those limits move by what it takes, so a
    // page beside it looks as it does in a window that much narrower. The limit between phones and desktops (900) stays.
    const shiftMedia = (text, px) => text.replace(/\((min|max)-width:\s*(\d+)px\)/g, (m, k, n) => (+n > 900 ? '(' + k + '-width: ' + (+n + px) + 'px)' : m));

    // ---- the terminal's line to the server: opens, tries again by itself, never starts the program by itself
    function pieces(s, n) {                              // a long paste in parts, never through the middle of an emoji
      const out = [];
      for (let i = 0; i < s.length;) {
        let j = Math.min(s.length, i + n);
        const c = s.charCodeAt(j - 1);
        if (j < s.length && c >= 0xd800 && c < 0xdc00) j--;
        out.push(s.slice(i, j)); i = j;
      }
      return out;
    }
    // the replay in parts, each with the size the program drew it for: [{text, cols, rows}]
    function parts(replay, sizes) {
      const c = Array.from(replay), ok = (Array.isArray(sizes) ? sizes : []).filter((s) => Array.isArray(s) && s.length === 3 && s.every((x) => Number.isInteger(x) && x >= 0) && s[1] && s[2]);
      const out = [];
      if (!ok.length || ok[0][0] > 0) out.push({ text: c.slice(0, ok.length ? ok[0][0] : c.length).join(''), cols: 0, rows: 0 });
      ok.forEach((s, i) => out.push({ text: c.slice(s[0], i + 1 < ok.length ? ok[i + 1][0] : c.length).join(''), cols: s[1], rows: s[2] }));
      return out;
    }
    // o: info() -> Promise<GET /api/assistant/terminal>, socket() -> WebSocket, size() -> {cols, rows}, later(fn, ms), cancel(id),
    //    on: state(name), ready(replay, running, message), data(text), exit(code), error(msg)
    // states: idle, connecting, open, waiting (tries again), elsewhere, off, part, missing, failed
    function line(o) {
      const L = { state: 'idle', running: false, start: false, wanted: false, n: 0, tries: 0, ws: null, timer: null };
      const set = (s) => { L.state = s; o.on.state(s); };
      const drop = () => { const ws = L.ws; L.ws = null; if (ws) { try { ws.close(); } catch (e) { /* gone */ } } };
      const send = (m) => { if (L.ws && L.ws.readyState === 1) L.ws.send(JSON.stringify(m)); };
      const end = (s) => { L.wanted = false; L.start = false; L.running = false; L.n++; drop(); set(s); };
      const again = () => {
        L.ws = null; L.running = false;
        if (!L.wanted) return;
        set('waiting');
        L.timer = o.later(() => open(false), Math.min(10000, 500 * Math.pow(2, L.tries++)));
      };
      async function open(start) {
        if (start) L.start = true;                       // (kept until the server has answered)
        L.wanted = true;
        o.cancel(L.timer);
        const n = ++L.n;
        drop(); set('connecting');
        let v;
        try { v = await o.info(); } catch (e) { if (n === L.n) again(); return; }      // (the token is new after a restart: asked for each time)
        if (n !== L.n) return;
        if (!v || v.here !== true) return void end('elsewhere');
        if (!v.enabled || !v.token) return void end('off');
        if (v.installed === false) return void end('part');
        let ws;
        try { ws = o.socket(); } catch (e) { again(); return; }
        L.ws = ws;
        const mine = () => n === L.n && L.ws === ws;
        ws.onopen = () => { if (mine()) send(Object.assign({ type: 'open', token: v.token, start: L.start }, o.size())); };
        ws.onmessage = (ev) => {
          if (!mine()) return;
          let m = null;
          try { m = JSON.parse(ev.data); } catch (e) { return; }
          if (!isObj(m)) return;
          if (m.type === 'ready') { L.start = false; L.tries = 0; L.running = m.running === true; set('open'); o.on.ready(String(m.replay || ''), L.running, m); }
          else if (m.type === 'data') o.on.data(String(m.data || ''));
          else if (m.type === 'exit') { L.running = false; o.on.exit(m.code); }
          else if (m.type === 'error') { end(m.code === 'disabled' ? 'off' : m.code === 'missing' ? 'missing' : 'failed'); o.on.error(String(m.msg || '')); }
        };
        ws.onclose = () => { if (mine()) again(); };
      }
      return Object.assign(L, {
        open: () => open(false), begin: () => open(true),
        close() { o.cancel(L.timer); end('idle'); },
        input(s) { if (L.state === 'open' && L.running) for (const data of pieces(s, 4000)) send({ type: 'input', data }); },     // (at most 32 kB a message)
        resize(cols, rows) { if (L.state === 'open') send({ type: 'resize', cols, rows }); },
      });
    }
    return { isObj, fold, stateOf, later, newest, marked, place, effectOf, follower, MIN, BESIDE, widest, clampWidth, shiftMedia, pieces, parts, line };
  })();
  if (typeof module === 'object' && module.exports) { module.exports = Logic; return; }

  const STR = {
    en: {
      title: 'Assistant', close: 'Close the panel', resize: 'Width of the Assistant panel', changed_mark: 'it has changed something',
      intro: 'The assistant is Claude, working in Lightshaders: you ask in words, and it makes effects, groups, controls and shows here.',
      live: 'Live on the lights',
      live_off: 'Off: it changes nothing that is on the lights. What it makes shows in the preview here.',
      live_on: 'On: what it makes can play on the lights straight away. Calm applies, and it leaves a running show, Night and lights that are off alone.',
      live_note: 'Off again each time Lightshaders starts.',
      follow: 'Follow', follow_hint: 'The page opens what it works on.',
      follow_moved: 'Stopped following: you went somewhere else.',
      follow_busy: 'You have something unsaved or open here, so the page stays.',
      follow_other: 'It changed something in another project: {project}.',
      preview: 'Preview', preview_of: 'Preview: {name}', preview_label: '3D preview of the effect {name}', no_view: 'This browser can’t show the 3D preview.',
      did: 'What it did', nothing: 'Nothing yet. What it reads and changes shows here.',
      reads: 'Read {n} things', in_terminal: 'the terminal', by: 'for {name}',
      show: 'Show', show_of: 'Show: {what}', undo: 'Undo', undo_of: 'Undo: {what}', undoing: 'Undoing…', undone_say: 'Undone: {what}',
      is_refused: 'Refused', is_undone: 'Undone', is_later: 'It was changed again higher up in this list. Undo that change first.', is_removed: 'It has been removed since.',
      why_other: 'The request couldn’t be carried out. The assistant was told why, and can try another way.', told: 'What it was told', is_changed: 'Someone changed it since, so it can’t be undone here.', is_gone: 'Too old to undo here.',
      load_err: 'Couldn’t read what the assistant did. Trying again.', failed: 'That didn’t work: {msg}', offline: 'Lightshaders can’t be reached right now.',
      what_code: 'Claude Code is a program of its own, from Anthropic. It needs a Claude account of your own: the paid plans include it, the free plan doesn’t.',
      desktop: 'With the Claude desktop app instead: download the extension, open the file with the app, and paste the key in its settings.', get_ext: 'Download the extension',
      only_here: 'This command only works on this computer. For another one, open Lightshaders there and copy the command from its Setup › Assistant.',
      connected_now: 'Claude is connected. What it reads and changes shows here.',
      connect: 'Connect Claude', connect_more: 'Connect another Claude',
      step_key: 'Show the setup key. Whoever has it can change this app’s setup, so give it only to a Claude you trust.',
      show_key: 'Show the key', hide_key: 'Hide the key', new_key: 'Make a new key',
      new_title: 'Make a new key?', new_text: 'The old one stops working at once: every Claude that uses it has to be connected again.', new_term: 'The terminal starts again with the new key, so the conversation in it ends.',
      address: 'Address', key: 'Key', command: 'Command',
      step_command: 'Copy the command into a terminal window on the computer where Claude Code is installed. If Claude Code has Lightshaders already, run “claude mcp remove --scope user room-lights” first.',
      step_ask: 'Start Claude Code and ask for something: “Make the left side blue and the right side red, swapping back and forth.” What it does shows in the Assistant panel.',
      or_terminal: 'On the PC that runs Lightshaders you can use the terminal at the bottom of this panel instead of these steps. It runs Claude Code too.',
      easy: 'The easiest way on this PC: the terminal at the bottom of this panel. It runs Claude Code, already connected.', or_steps: 'Or connect a Claude that runs somewhere else:',
      copy: 'Copy', copy_of: 'Copy: {what}', copied: 'Copied', copy_by_hand: 'Couldn’t copy: select the text and press Ctrl+C.',
      terminal: 'Terminal', start: 'Start', stop: 'Stop', bigger: 'Make the terminal bigger', smaller: 'Make the terminal smaller', try_now: 'Try now',
      term_label: 'Terminal with Claude Code. Press F6 to leave it.',
      term_keys: 'F6 leaves the terminal. Ctrl+C copies marked text, otherwise it interrupts. Ctrl+V pastes.',
      stop_title: 'Stop the terminal?', stop_text: 'Claude Code ends, with whatever it is doing right now. What it has already changed stays.',
      t_loading: 'Opening the terminal…', t_connecting: 'Connecting…', t_waiting: 'No connection. Trying again by itself.', t_open: 'Running', t_ended: 'Not running',
      t_exit: 'Ended', t_exit_code: 'Ended, code {code}',
      t_elsewhere: 'The terminal only works on the PC that runs Lightshaders. Open {url} there.',
      t_off: 'The terminal is turned off.', t_part: 'A component is missing on this PC.', t_missing: 'Claude Code isn’t installed on this PC.', t_failed: 'The terminal couldn’t start: {msg}',
      t_nofile: 'The terminal’s files couldn’t be loaded.', to_setup: 'Open Setup › Assistant',
      link_title: 'Open this address?', link_go: 'Open',
      set_terminal: 'The terminal in the panel', set_about: 'Runs your own Claude Code inside the Assistant panel, signed in as you. It gets Lightshaders’ tools and nothing else on this PC.',
      enable: 'Terminal in the panel', enable_hint: 'Only on this PC. It stays on until you turn it off.',
      bang: 'Claude itself can’t run programs or read files from here. But a line that you type starting with ! runs in Windows’ own command line, with your rights. That is part of Claude Code and can’t be turned off, so turn the terminal on only if everyone who uses this PC may do that.',
      set_elsewhere: 'The terminal only works on the PC that runs Lightshaders. Open {url} on that PC to turn it on. From here you can still connect a Claude of your own, as above.',
      checks: 'Does this PC have what it needs?', check: 'Check again', checking: 'Checking…', c_ok: 'Done', c_bad: 'Missing', c_warn: 'Look at this', c_wait: 'Not yet',
      ck_part: 'The terminal’s component', ck_part_ok: 'pywinpty is installed.',
      ck_part_bad: 'pywinpty is missing. Install it into the Python environment that Lightshaders runs in, then restart Lightshaders:',
      ck_code: 'Claude Code', ck_code_ok: 'Version {v} is installed.', ck_code_bad: 'It isn’t installed. Lightshaders doesn’t install it for you: follow Anthropic’s guide, then press Check again.', ck_guide: 'How to install Claude Code',
      ck_code_new: 'Version {v} is installed. Lightshaders was tested with {t}: it will most likely work, but what this version may do hasn’t been checked.',
      ck_code_wait: 'Not checked yet. Turn the terminal on, or press Check again.',
      ck_sign: 'Signed in', ck_sign_ok: 'Claude Code is signed in.', ck_sign_bad: 'It isn’t signed in. Start the terminal: Claude Code asks you to sign in there. Lightshaders never sees your password.',
      ck_sign_wait: 'Not known yet. Claude Code asks you to sign in when it needs to.',
      ck_run: 'The terminal works', ck_run_ok: 'It is running.', ck_run_wait: 'Open it, then press Start.', ck_run_off: 'Turn on the switch above first.', open_terminal: 'Open the terminal',
      set_old: 'This Lightshaders server doesn’t have the assistant yet: restart it after updating.', loading: 'Loading…',
    },
    sv: {
      title: 'Assistent', close: 'Stäng panelen', resize: 'Assistentpanelens bredd', changed_mark: 'den har ändrat något',
      intro: 'Assistenten är Claude, som arbetar i Lightshaders: du ber med egna ord, och den gör effekter, grupper, kontroller och shower här.',
      live: 'Direkt på lamporna',
      live_off: 'Av: den ändrar inget som är på lamporna. Det den gör syns i förhandsvisningen här.',
      live_on: 'På: det den gör kan spelas på lamporna direkt. Lugnt gäller, och den rör inte en show som spelas, Natt eller lampor som är släckta.',
      live_note: 'Av igen varje gång Lightshaders startar.',
      follow: 'Följ med', follow_hint: 'Sidan öppnar det den arbetar med.',
      follow_moved: 'Slutade följa med: du gick någon annanstans.',
      follow_busy: 'Du har något osparat eller öppet här, så sidan står kvar.',
      follow_other: 'Den ändrade något i ett annat projekt: {project}.',
      preview: 'Förhandsvisning', preview_of: 'Förhandsvisning: {name}', preview_label: '3D-förhandsvisning av effekten {name}', no_view: 'Den här webbläsaren kan inte visa förhandsvisningen i 3D.',
      did: 'Vad den har gjort', nothing: 'Inget än. Det den läser och ändrar visas här.',
      reads: 'Läste {n} saker', in_terminal: 'terminalen', by: 'åt {name}',
      show: 'Visa', show_of: 'Visa: {what}', undo: 'Ångra', undo_of: 'Ångra: {what}', undoing: 'Ångrar…', undone_say: 'Ångrat: {what}',
      is_refused: 'Nekades', is_undone: 'Ångrad', is_later: 'Det ändrades igen längre upp i listan. Ångra den ändringen först.', is_removed: 'Det har tagits bort sedan dess.',
      why_other: 'Begäran gick inte att utföra. Assistenten har fått veta varför och kan försöka på ett annat sätt.', told: 'Vad den fick veta', is_changed: 'Någon har ändrat det sedan dess, så det går inte att ångra här.', is_gone: 'För gammalt för att ångra här.',
      load_err: 'Kunde inte läsa vad assistenten har gjort. Försöker igen.', failed: 'Det gick inte: {msg}', offline: 'Lightshaders går inte att nå just nu.',
      what_code: 'Claude Code är ett eget program från Anthropic. Det behöver ett eget Claude-konto: betalplanerna innehåller det, gratisplanen gör det inte.',
      desktop: 'Med Claudes skrivbordsapp i stället: ladda ner tillägget, öppna filen med appen och klistra in nyckeln i dess inställningar.', get_ext: 'Ladda ner tillägget',
      only_here: 'Det här kommandot fungerar bara på den här datorn. För en annan: öppna Lightshaders där och kopiera kommandot från Rummet › Assistent.',
      connected_now: 'Claude är ansluten. Det den läser och ändrar visas här.',
      connect: 'Anslut Claude', connect_more: 'Anslut en till Claude',
      step_key: 'Visa nyckeln. Den som har den kan ändra appens inställningar, så ge den bara till en Claude du litar på.',
      show_key: 'Visa nyckeln', hide_key: 'Dölj nyckeln', new_key: 'Gör en ny nyckel',
      new_title: 'Göra en ny nyckel?', new_text: 'Den gamla slutar fungera direkt: varje Claude som använder den måste anslutas på nytt.', new_term: 'Terminalen startar om med den nya nyckeln, så samtalet i den avslutas.',
      address: 'Adress', key: 'Nyckel', command: 'Kommando',
      step_command: 'Kopiera in kommandot i ett terminalfönster på datorn där Claude Code finns. Om Claude Code redan har Lightshaders, kör först ”claude mcp remove --scope user room-lights”.',
      step_ask: 'Starta Claude Code och be om något: ”Gör vänstra sidan blå och högra sidan röd, och låt dem byta plats fram och tillbaka.” Det den gör visas i Assistentpanelen.',
      or_terminal: 'På datorn som kör Lightshaders kan du använda terminalen längst ner i panelen i stället för de här stegen. Den kör också Claude Code.',
      easy: 'Enklast på den här datorn: terminalen längst ner i panelen. Den kör Claude Code, redan anslutet.', or_steps: 'Eller anslut en Claude som körs någon annanstans:',
      copy: 'Kopiera', copy_of: 'Kopiera: {what}', copied: 'Kopierat', copy_by_hand: 'Kunde inte kopiera: markera texten och tryck Ctrl+C.',
      terminal: 'Terminal', start: 'Starta', stop: 'Stoppa', bigger: 'Gör terminalen större', smaller: 'Gör terminalen mindre', try_now: 'Försök nu',
      term_label: 'Terminal med Claude Code. Tryck F6 för att lämna den.',
      term_keys: 'F6 lämnar terminalen. Ctrl+C kopierar markerad text, annars avbryter det. Ctrl+V klistrar in.',
      stop_title: 'Stoppa terminalen?', stop_text: 'Claude Code avslutas, med det den håller på med just nu. Det den redan har ändrat finns kvar.',
      t_loading: 'Öppnar terminalen…', t_connecting: 'Ansluter…', t_waiting: 'Ingen anslutning. Försöker igen av sig själv.', t_open: 'Igång', t_ended: 'Inte igång',
      t_exit: 'Avslutad', t_exit_code: 'Avslutad, kod {code}',
      t_elsewhere: 'Terminalen fungerar bara på datorn som kör Lightshaders. Öppna {url} där.',
      t_off: 'Terminalen är avstängd.', t_part: 'En komponent saknas på den här datorn.', t_missing: 'Claude Code är inte installerat på den här datorn.', t_failed: 'Terminalen kunde inte starta: {msg}',
      t_nofile: 'Terminalens filer kunde inte laddas.', to_setup: 'Öppna Rummet › Assistent',
      link_title: 'Öppna den här adressen?', link_go: 'Öppna',
      set_terminal: 'Terminalen i panelen', set_about: 'Kör din egen Claude Code i Assistentpanelen, inloggad som du. Den får Lightshaders verktyg och inget annat på den här datorn.',
      enable: 'Terminal i panelen', enable_hint: 'Bara på den här datorn. Den är på tills du stänger av den.',
      bang: 'Claude själv kan inte köra program eller läsa filer härifrån. Men en rad som du skriver och som börjar med ! körs i Windows egen kommandorad, med dina rättigheter. Det hör till Claude Code och går inte att stänga av, så slå bara på terminalen om alla som använder datorn får göra det.',
      set_elsewhere: 'Terminalen fungerar bara på datorn som kör Lightshaders. Öppna {url} på den datorn för att slå på den. Härifrån kan du ändå ansluta en egen Claude, som ovan.',
      checks: 'Har datorn det som behövs?', check: 'Kontrollera igen', checking: 'Kontrollerar…', c_ok: 'Klart', c_bad: 'Saknas', c_warn: 'Titta på det här', c_wait: 'Inte än',
      ck_part: 'Terminalens komponent', ck_part_ok: 'pywinpty är installerat.',
      ck_part_bad: 'pywinpty saknas. Installera det i den Python-miljö som Lightshaders körs i, och starta sedan om Lightshaders:',
      ck_code: 'Claude Code', ck_code_ok: 'Version {v} är installerad.', ck_code_bad: 'Det är inte installerat. Lightshaders installerar det inte åt dig: följ Anthropics guide och tryck sedan Kontrollera igen.', ck_guide: 'Så installerar du Claude Code',
      ck_code_new: 'Version {v} är installerad. Lightshaders är testat med {t}: det fungerar troligen, men vad den här versionen får göra är inte kontrollerat.',
      ck_code_wait: 'Inte kontrollerat än. Slå på terminalen, eller tryck Kontrollera igen.',
      ck_sign: 'Inloggad', ck_sign_ok: 'Claude Code är inloggat.', ck_sign_bad: 'Det är inte inloggat. Starta terminalen: Claude Code ber dig logga in där. Lightshaders ser aldrig ditt lösenord.',
      ck_sign_wait: 'Inte känt än. Claude Code ber dig logga in när det behövs.',
      ck_run: 'Terminalen fungerar', ck_run_ok: 'Den är igång.', ck_run_wait: 'Öppna den och tryck Starta.', ck_run_off: 'Slå på strömbrytaren ovan först.', open_terminal: 'Öppna terminalen',
      set_old: 'Den här Lightshaders-servern har ingen assistent än: starta om den efter uppdateringen.', loading: 'Laddar…',
    },
  };
  const GUIDE = 'https://code.claude.com/docs/en/setup', PART_CMD = 'python -m pip install pywinpty';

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
  const $ = (id) => document.getElementById(id);
  const text = (n, s) => { if (n.textContent !== s) n.textContent = s; };

  async function req(method, path, body) {
    const opts = { method, headers: { Accept: 'application/json' }, cache: 'no-store' };
    if (method !== 'GET') {
      const by = (host.name() || '').trim().slice(0, 40);
      opts.body = JSON.stringify(Object.assign({}, body, by ? { by } : null)); opts.headers['Content-Type'] = 'application/json';
    }
    let res;
    try { res = await fetch(path, opts); } catch (e) { throw Object.assign(new Error(T('offline')), { status: 0 }); }
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) {
      const d = data && data.detail;                     // {en, sv} (undo), or the server's own words
      const said = Logic.isObj(d) ? d[host.lang()] || d.en || d.message : d;
      throw Object.assign(new Error(typeof said === 'string' && said ? said : String(res.status)), { status: res.status });
    }
    return data;
  }

  // ---------------------------------------------------------------- state
  const A = {
    data: null, sent: 0, taken: 0, asked: null, err: false,      // GET /api/assistant; the rev it was asked for
    there: false, open: false, cover: false, first: true, want: 380, w: 380,
    seen: 0, said: 0, userAt: 0, openRows: new Set(), undoing: new Set(), undoErr: new Map(),
    key: null, keyErr: null, liveBusy: false, liveErr: null,
    undidAt: -1e9,
    term: null, termBusy: false, termErr: null, setup: false,                // GET /api/assistant/terminal, for Setup
  };
  const F = Logic.follower();
  const R = {}, S2 = {};                                 // the panel's parts; Setup › Assistant's
  const now = () => performance.now();
  const log = () => (A.data ? A.data.log : []);
  const at = () => { const S = host.state(); return { open: host.openId(), lights: S && S.project ? S.project.id : null }; };
  const where = () => ({ route: host.route(), item: host.item(), open: host.openId() });
  const say = (e) => (e.what && (e.what[host.lang()] || e.what.en)) || e.tool || '';

  const str = (x) => (typeof x === 'string' ? x : '');
  function normLog(list) {
    return (Array.isArray(list) ? list : []).filter((e) => Logic.isObj(e) && Number.isFinite(e.id)).map((e) => ({
      id: e.id, at: Number.isFinite(e.at) ? e.at : 0, client: e.client === 'terminal' ? 'terminal' : 'other', by: str(e.by), tool: str(e.tool),
      kind: ['read', 'lights'].includes(e.kind) ? e.kind : 'change', status: ['refused', 'undone'].includes(e.status) ? e.status : 'done',
      project: str(e.project), project_name: str(e.project_name), area: str(e.area), item: str(e.item), item_name: str(e.item_name), new: e.new === true,
      what: Logic.isObj(e.what) ? { en: str(e.what.en), sv: str(e.what.sv) } : {}, why: Logic.isObj(e.why) ? { en: str(e.why.en), sv: str(e.why.sv) } : {}, told: str(e.told) || str(e.why), undo: str(e.undo) })).sort((a, b) => b.id - a.id);
  }
  function take(d, n) {
    if (!Logic.isObj(d) || n < A.taken) return;          // (an older answer than the one shown)
    A.taken = n; A.err = false;
    const first = !A.data;
    A.data = { live: d.live === true, connected: Number.isFinite(d.connected) ? d.connected : null, log: normLog(d.log) };
    const top = Logic.newest(A.data.log);
    if (first) {
      const s = parseInt(host.store.get('asstSeen'), 10);
      A.seen = Number.isFinite(s) ? Math.min(s, top) : top; A.said = top; F.cursor = top;
    } else if (top < A.seen) { A.seen = top; A.said = Math.min(A.said, top); }
    const p = F.log(A.data.log, at(), host.busy());
    if (p && A.open) go(p);
    if (A.open) {
      saw();
      const news = A.data.log.filter((e) => e.id > A.said && e.kind !== 'read');
      if (news.length) host.announce(say(news[0]));
    }
    A.said = Math.max(A.said, top);
    render();
  }
  function saw() { A.seen = Logic.newest(log()); host.store.set('asstSeen', String(A.seen)); }
  async function load() {
    const n = ++A.sent;
    try { take(await req('GET', '/api/assistant'), n); } catch (e) { if (n === A.sent) { A.err = true; A.asked = null; render(); setTimeout(() => { if (A.err && A.there) load(); }, 3000); } }
  }

  // ---------------------------------------------------------------- going to a thing
  // Follow moves the page while somebody types in the panel: whatever the new page does, only the person takes the keyboard out of it
  let release = null;
  function hold() {
    const held = document.activeElement;
    if (release) release();
    if (!held || !R.root.contains(held)) return;
    const back = (e) => { if (!R.root.contains(e.target) && held.isConnected) held.focus({ preventScroll: true }); };
    const leave = (e) => { if (e.type === 'pointerdown' || !R.tHost.contains(e.target)) release(); };      // (in the terminal every key but F6 is typed, Tab too)
    const timer = setTimeout(() => release(), 5000);
    release = () => { release = null; clearTimeout(timer); document.removeEventListener('focusin', back, true); for (const t of ['pointerdown', 'keydown']) document.removeEventListener(t, leave, true); };
    document.addEventListener('focusin', back, true);
    for (const t of ['pointerdown', 'keydown']) document.addEventListener(t, leave, true);
  }
  function go(p, person) {
    if (person) { if (release) release(); } else hold();
    host.place(p, !!person);
    if (F.on) F.went({ route: p.view + '/' + p.sub, item: p.item, open: host.openId() }, now());
  }
  async function show(e) {
    const p = Logic.place(e, at());
    if (!p) return;
    if (p.other && p.view !== 'editor' && p.view !== 'live' && !(await host.openProject(p.project))) return;      // (they act on the lights' project)
    if (A.cover) setOpen(false);
    go(p, true);
    render();
  }
  function toSetup() {                                   // the panel's own link: Follow goes on from there
    if (A.cover) setOpen(false);
    if (F.on) F.went({ route: 'setup/assistant', item: '', open: host.openId() }, now());
  }
  function setFollow(on) {
    host.store.set('asstFollow', on ? null : '0');
    if (on) F.start(where(), Logic.newest(log()), now()); else F.stop('');
    render();
  }
  function lookAround() {                                // did the person go somewhere?
    if (!A.open) return;
    if (F.on && !log().some((e) => e.kind !== 'read')) { F.at = where(); return; }      // (nothing to follow yet: looking around, or connecting Claude in Setup, isn't leaving)
    if (!F.look(where(), A.userAt, now())) return;
    host.announce(T('follow_moved'));                    // (not remembered: the panel follows again the next time it opens)
    render();
  }

  async function undo(e, then) {
    if (A.undoing.has(e.id)) return;
    A.undoing.add(e.id); A.undoErr.delete(e.id); A.undidAt = now(); render();
    const n = ++A.sent;
    try { const d = await req('POST', '/api/assistant/undo/' + e.id); A.undoing.delete(e.id); A.undidAt = now(); take(d, n); host.announce(T('undone_say', { what: say(e) })); } catch (x) {
      A.undoing.delete(e.id);
      A.undoErr.set(e.id, x.status === 409 ? x.message : T('failed', { msg: x.message }));
      load();
    }
    render();
    const row = then || R.list.querySelector('[data-row="e' + e.id + '"]');
    const at = document.activeElement;
    if (row && (!at || at === document.body || !at.getClientRects().length)) row.focus({ preventScroll: true });      // (its button is gone)
  }
  async function setLive(on) {
    if (A.liveBusy) return;
    A.liveBusy = true; A.liveErr = null; render();
    const n = ++A.sent;
    try { take(await req('POST', '/api/assistant', { live: on }), n); } catch (e) { A.liveErr = T('failed', { msg: e.message }); }
    A.liveBusy = false; render();
  }

  // ---------------------------------------------------------------- the panel beside the page, or over it
  let layoutSig = '', sheets = null;
  function shiftBreaks(px) {                             // see Logic.shiftMedia
    if (!sheets) {
      sheets = [];
      for (const s of document.styleSheets) {
        let rules = null;
        try { rules = s.href && !s.href.includes('/vendor/') && !s.href.includes('/assistant.css') ? s.cssRules : null; } catch (e) { rules = null; }
        for (const r of rules || []) if (r.media && Logic.shiftMedia(r.media.mediaText, 1) !== r.media.mediaText) sheets.push([r, r.media.mediaText]);
      }
    }
    for (const [r, was] of sheets) { const t = Logic.shiftMedia(was, px); if (r.media.mediaText !== t) r.media.mediaText = t; }
  }
  const needsRail = () => A.open && A.there && !A.cover && window.innerWidth - A.w - 224 < 800;
  function layout() {
    const vw = window.innerWidth, open = A.open && A.there;
    A.cover = vw < Logic.BESIDE;
    A.w = Logic.clampWidth(A.want, vw);
    const rail = document.body.classList.contains('rail');      // (applyRail, below, may change it, and then this runs again: "resize")
    const tight = open && !A.cover && vw - A.w - (rail ? 64 : 224) < 860;
    const sig = [open, A.cover, A.w, needsRail(), rail, tight].join();
    if (sig === layoutSig) return;
    layoutSig = sig;
    document.documentElement.style.setProperty('--asst-w', A.w + 'px');
    document.body.classList.toggle('asst-open', open && !A.cover);
    document.body.classList.toggle('asst-cover', open && A.cover);
    document.body.classList.toggle('asst-tight', tight);
    for (const n of [$('main'), document.querySelector('.sidebar')]) n.inert = open && A.cover;
    R.root.hidden = !open;
    shiftBreaks(open && !A.cover ? A.w : 0);
    R.grip.setAttribute('aria-valuemin', Logic.MIN); R.grip.setAttribute('aria-valuemax', Logic.widest(vw)); R.grip.setAttribute('aria-valuenow', A.w);
    host.applyRail();                                    // (it also tells the pages that their size changed)
  }
  function setWidth(w, keep) {
    A.want = Logic.clampWidth(w, window.innerWidth);
    if (keep) host.store.set('asstW', String(A.want));
    layout();
  }
  function setOpen(on, focus) {
    if (on === A.open) return;
    const had = R.root.contains(document.activeElement);
    A.open = on;
    host.store.set('asstOpen', on ? '1' : null);
    layout();
    if (on) {
      saw(); load();
      if (host.store.get('asstFollow') !== '0') F.start(where(), Logic.newest(log()), now());
      if (host.store.get('asstTerm') === '1') openTerm(false);
    } else { F.stop(''); closeTerm(); }
    render();
    if (on && focus) R.title.focus({ preventScroll: true });
    else if (!on && (had || focus)) (R.btn.offsetParent ? R.btn : $('navMore')).focus({ preventScroll: true });
  }

  function build() {
    R.title = el('h2', { class: 'asst-title', id: 'asstTitle', tabindex: '-1' });
    R.x = el('button', { type: 'button', class: 'icon-only icon-small', onclick: () => setOpen(false, true) }, svg('i-close'));
    R.grip = el('div', { class: 'asst-grip', role: 'separator', 'aria-orientation': 'vertical', 'aria-controls': 'assistant', tabindex: '0', 'data-help': 'assistant.resize' });
    R.live = toggle(() => setLive(!isLive()));
    R.liveErr = el('p', { class: 'form-error', role: 'alert', hidden: true });
    R.follow = toggle(() => setFollow(!F.on));
    R.followSay = el('p', { class: 'asst-say', role: 'status', hidden: true });
    R.prevSum = el('summary', { class: 'asst-sum' });
    R.prevBox = el('div', { class: 'asst-view' });
    R.prevErr = el('p', { class: 'hint', hidden: true });
    R.prev = el('details', { class: 'asst-prev', hidden: true, ontoggle: () => { host.store.set('asstPrev', R.prev.open ? null : '0'); tick(); } }, R.prevSum, R.prevBox, R.prevErr);
    R.prev.open = host.store.get('asstPrev') !== '0';
    R.intro = el('p', { class: 'hint asst-intro' });
    R.connect = el('section', { class: 'asst-connect', 'aria-labelledby': 'asstConnectTitle' });
    R.didTitle = el('h3', { class: 'sub-title', id: 'asstDid' });
    R.err = el('p', { class: 'form-error', role: 'alert', hidden: true });
    R.none = el('p', { class: 'empty', hidden: true });
    R.list = el('ul', { class: 'asst-list', 'aria-labelledby': 'asstDid' });
    R.more = el('a', { class: 'link-btn', href: '#setup/assistant', onclick: toSetup });
    R.body = el('div', { class: 'asst-body' }, R.live.btn, R.liveErr, R.follow.btn, R.followSay, R.prev, R.intro, R.connect, el('section', { class: 'asst-did' }, R.didTitle, R.err, R.none, R.list), R.more);
    buildTerm();
    R.last = el('div', { class: 'asst-last', hidden: true });
    R.root = el('aside', { class: 'asst', id: 'assistant', 'aria-labelledby': 'asstTitle', hidden: true }, R.grip,
      el('div', { class: 'asst-head' }, R.title, R.x), R.body, R.last, R.term);
    document.querySelector('.shell').append(R.root);
    // the page's own shortcuts (Space plays a show, Delete a clip) aren't for what is pressed in here
    R.root.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && A.cover && !e.defaultPrevented) { e.preventDefault(); setOpen(false, true); }
      e.stopPropagation();
    });

    let from = null;
    R.grip.addEventListener('pointerdown', (e) => { if (e.button) return; e.preventDefault(); R.grip.focus({ preventScroll: true }); from = e.clientX + A.w; R.grip.setPointerCapture(e.pointerId); R.root.classList.add('is-sizing'); });
    R.grip.addEventListener('pointermove', (e) => { if (from != null) setWidth(from - e.clientX, false); });
    for (const t of ['pointerup', 'pointercancel']) R.grip.addEventListener(t, () => { if (from == null) return; from = null; R.root.classList.remove('is-sizing'); setWidth(A.w, true); });
    R.grip.addEventListener('dblclick', () => setWidth(380, true));
    R.grip.addEventListener('keydown', (e) => {
      const w = { ArrowLeft: A.w + 20, ArrowRight: A.w - 20, Home: Logic.MIN, End: Infinity }[e.key];
      if (w === undefined) return;
      e.preventDefault(); setWidth(w === Infinity ? Logic.widest(window.innerWidth) : w, true);
    });

    R.btn = $('asstBtn');
    R.btn.addEventListener('click', () => setOpen(!A.open, true));
    R.btn.append(R.mark = el('span', { class: 'dot is-on asst-dot', hidden: true }), R.markSay = el('span', { class: 'sr-only asst-mark-say' }));
    $('navMore').append(R.mark2 = el('span', { class: 'dot is-on asst-dot', hidden: true }));
    window.addEventListener('resize', layout);
    const user = (e) => { if (!R.root.contains(e.target)) { A.userAt = now(); setTimeout(lookAround, 0); setTimeout(lookAround, 250); } };
    document.addEventListener('pointerdown', user, true); document.addEventListener('keydown', user, true);
    document.addEventListener('click', user, true);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  }
  function toggle(onclick) {
    const label = el('span', {}), hint = el('span', { class: 'hint' }), st = el('span', { class: 'switch-state', 'aria-hidden': 'true' });
    const btn = el('button', { type: 'button', class: 'toggle-row', 'aria-pressed': 'false', onclick }, el('span', { class: 'toggle-text' }, label, hint),
      el('span', { class: 'switch', 'aria-hidden': 'true' }, el('span', { class: 'switch-knob' })), st);
    return { btn, set(name, more, on, off) {
      text(label, name); text(hint, more); text(st, host.lang() === 'sv' ? (on ? 'På' : 'Av') : on ? 'On' : 'Off');
      btn.setAttribute('aria-pressed', String(on)); btn.setAttribute('aria-disabled', String(!!off)); btn.setAttribute('aria-label', name); hint.id = hint.id || 'asstH' + Math.random().toString(36).slice(2, 7); btn.setAttribute('aria-describedby', hint.id);
    } };
  }

  // ---------------------------------------------------------------- drawing it
  const isLive = () => { const S = host.state(); return !!(S && S.assistant ? S.assistant.live : A.data && A.data.live); };
  // new rows, with the focus where it was (by data-fid)
  function refill(box, sig, make) {
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    const f = document.activeElement, fid = f && box.contains(f) ? f.dataset.fid || f.dataset.row : null;
    box.replaceChildren(...make().filter(Boolean));
    if (fid) { const n = box.querySelector('[data-fid="' + CSS.escape(fid) + '"]') || box.querySelector('[data-row="' + CSS.escape(fid) + '"]'); if (n) n.focus({ preventScroll: true }); }
  }
  function render() {
    if (!R.root) return;
    const mark = A.there && !A.open && Logic.marked(log(), A.seen);
    R.mark.hidden = R.mark2.hidden = !mark;
    text(R.markSay, mark ? ' (' + T('changed_mark') + ')' : '');
    R.btn.setAttribute('aria-expanded', String(A.open));
    R.btn.classList.toggle('is-open', A.open);
    if (A.setup) renderSetup();
    if (!A.open) return;
    text(R.title, T('title'));
    R.x.setAttribute('aria-label', T('close')); if (!R.x.title || R.x.title !== T('close')) R.x.title = T('close');
    R.grip.setAttribute('aria-label', T('resize'));
    const live = isLive();
    R.live.set(T('live'), (live ? T('live_on') : T('live_off')) + ' ' + T('live_note'), live, A.liveBusy);
    R.liveErr.hidden = !A.liveErr; text(R.liveErr, A.liveErr || '');
    R.follow.set(T('follow'), T('follow_hint'), F.on, false);
    renderFollow();
    renderPreview();
    const fresh = !!A.data && A.data.connected == null && !log().length;      // nobody has connected yet
    R.intro.hidden = R.connect.hidden = !fresh;
    text(R.intro, T('intro'));
    if (fresh) refill(R.connect, connectSig(), () => [el('h3', { class: 'sub-title', id: 'asstConnectTitle', text: T('connect') }), ...connectParts(true)]);
    R.didTitle.parentNode.hidden = fresh;
    text(R.didTitle, T('did'));
    R.err.hidden = !A.err; text(R.err, A.err ? T('load_err') : '');
    R.none.hidden = !A.data || log().length > 0; text(R.none, T(A.data && A.data.connected != null ? 'connected_now' : 'nothing'));
    R.more.hidden = fresh; text(R.more, T('connect_more'));
    renderList();
    renderTerm();
    renderLast();
  }
  function renderLast() {
    const e = log().find((x) => x.kind !== 'read'), on = !!e && e.status !== 'undone' && X.open && !!X.line && X.line.state === 'open';
    R.last.hidden = !on;
    if (!on) return;
    const st = Logic.stateOf(e), busy = A.undoing.has(e.id);
    refill(R.last, JSON.stringify([host.lang(), e.id, st, busy, A.undoErr.get(e.id)]), () => [
      el('p', {}, st === 'refused' ? [el('span', { class: 'tag', text: T('is_refused') }), ' '] : null, say(e), A.undoErr.get(e.id) ? el('span', { class: 'form-error', text: ' ' + A.undoErr.get(e.id) }) : null),
      st === 'can' ? el('button', { type: 'button', class: 'btn btn-small btn-ghost', 'data-fid': 'lu', 'aria-label': T('undo_of', { what: say(e) }), 'aria-disabled': busy ? 'true' : null, onclick: () => undo(e, R.tBtn) }, svg('i-undo'), ' ', T(busy ? 'undoing' : 'undo')) : null]);
  }
  function renderFollow() {
    const why = F.why, e = F.entry;
    R.followSay.hidden = !why;
    refill(R.followSay, [host.lang(), why, e && e.id].join(), () => (!why ? [] : [T('follow_' + why, { project: e ? projectOf(e) : '' }),
      e ? ' ' : null, e ? el('button', { type: 'button', class: 'link-btn', 'data-fid': 'fs', text: T('show'), 'aria-label': T('show_of', { what: say(e) }), onclick: () => show(e) }) : null]));
  }
  const projectOf = (e) => { const n = host.nameOf(e.project); return n && n !== e.project ? n : e.project_name || e.project; };
  function when(t) {
    const d = new Date(t * 1000), loc = host.lang() === 'sv' ? 'sv-SE' : 'en-GB';
    const hm = d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' });
    return d.toDateString() === new Date().toDateString() ? hm : d.toLocaleDateString(loc, { day: 'numeric', month: 'short' }) + ' ' + hm;
  }
  const meta = (e, open) => [when(e.at), e.project && e.project !== open ? projectOf(e) : '', e.client === 'terminal' ? T('in_terminal') : '', e.by ? T('by', { name: e.by }) : ''].filter(Boolean).join(' · ');
  function renderList() {
    const w = at(), rows = Logic.fold(log());
    refill(R.list, JSON.stringify([host.lang(), w, new Date().toDateString(), rows.map((r) => r.entry || r.reads.map((e) => e.id)), [...A.undoing], [...A.undoErr]]), () => rows.map((r) => {
      if (r.reads) return readsRow(r, w);
      const e = r.entry, st = Logic.stateOf(e), what = say(e), p = st === 'refused' || st === 'removed' || (st === 'undone' && e.new) ? null : Logic.place(e, w);
      const err = A.undoErr.get(e.id), busy = A.undoing.has(e.id);
      return el('li', { class: 'asst-row is-' + st, 'data-row': r.key, tabindex: '-1' },
        el('p', { class: 'asst-what', text: what }),
        el('p', { class: 'asst-meta' }, st === 'refused' || st === 'undone' ? el('span', { class: 'tag', text: T('is_' + st) }) : null, meta(e, w.open)),
        st === 'refused' ? el('p', { class: 'asst-why', text: e.why[host.lang()] || e.why.en || T('why_other') }) : null,
        st === 'refused' && e.told ? el('details', { class: 'asst-told', open: A.openRows.has(r.key), ontoggle: (ev) => { if (ev.target.open) A.openRows.add(r.key); else A.openRows.delete(r.key); } },
          el('summary', { class: 'asst-sum', 'data-fid': 'w' + e.id, text: T('told') }), el('p', { class: 'asst-why', lang: 'en', text: e.told })) : null,
        ['changed', 'removed', 'gone'].includes(st) && !err ? el('p', { class: 'asst-why', text: T(st === 'changed' && Logic.later(e, log()) ? 'is_later' : 'is_' + st) }) : null,
        err ? el('p', { class: 'form-error', role: 'alert', text: err }) : null,
        p || st === 'can' ? el('div', { class: 'asst-acts' },
          p ? el('button', { type: 'button', class: 'btn btn-small btn-ghost', 'data-fid': 's' + e.id, 'aria-label': T('show_of', { what }), text: T('show'), onclick: () => show(e) }) : null,
          st === 'can' ? el('button', { type: 'button', class: 'btn btn-small btn-ghost', 'data-fid': 'u' + e.id, 'aria-label': T('undo_of', { what }), 'aria-disabled': busy ? 'true' : null, onclick: () => undo(e) }, svg('i-undo'), ' ', T(busy ? 'undoing' : 'undo')) : null) : null);
    }));
  }
  function readsRow(r, w) {
    const one = r.reads.length === 1, e = r.reads[0];
    if (one) return el('li', { class: 'asst-row is-read', 'data-row': r.key, tabindex: '-1' }, el('p', { class: 'asst-what', text: say(e) }), el('p', { class: 'asst-meta', text: meta(e, w.open) }));
    return el('li', { class: 'asst-row is-read' }, el('details', { open: A.openRows.has(r.key), ontoggle: (ev) => { if (ev.target.open) A.openRows.add(r.key); else A.openRows.delete(r.key); } },
      el('summary', { class: 'asst-sum', 'data-fid': r.key }, T('reads', { n: r.reads.length }), el('span', { class: 'asst-meta', text: when(e.at) })),
      el('ul', { class: 'asst-reads' }, r.reads.map((x) => el('li', {}, say(x), ' ', el('span', { class: 'asst-meta', text: meta(x, w.open) }))))));
  }

  // ---------------------------------------------------------------- the preview: the effect it works on, in 3D (POST /api/projects/{id}/frame; nothing goes to the lights)
  const V = { view: null, pid: null, busy: false, timer: 0, client: 'as-' + Math.random().toString(36).slice(2, 10), n: 0, rev: 0 };
  function dropView() { V.n++; clearTimeout(V.timer); V.timer = 0; if (V.view) V.view.destroy(); V.view = null; V.pid = null; R.prevBox.replaceChildren(); }
  function renderPreview() {
    const e = Logic.effectOf(log());
    R.prev.hidden = !e;
    if (!e) { dropView(); return; }
    text(R.prevSum, T('preview_of', { name: e.item_name || e.item }));
    R.prevBox.setAttribute('role', 'group'); R.prevBox.setAttribute('aria-label', T('preview_label', { name: e.item_name || e.item }));
    if (V.view && V.lang !== host.lang()) { V.lang = host.lang(); V.view.setStrings(host.v3Strings()); }
    if (V.rev !== e.id) { V.rev = e.id; V.missing = false; }          // (changed again: it may play now)
    if (!V.timer && !V.busy) tick();
  }
  async function mountView(pid) {
    const n = ++V.n;
    V.pid = pid;
    if (V.view) V.view.destroy();
    V.view = null; R.prevBox.replaceChildren();
    let lay;
    try { lay = await req('GET', '/api/projects/' + encodeURIComponent(pid) + '/layout'); } catch (e) { if (n === V.n) V.pid = null; return; }
    if (n !== V.n || !A.open) return;
    const box = el('div', { class: 'v3d-host' });
    R.prevBox.append(box);
    let v = null;
    try { v = window.View3D.mount(box, { layout: lay, compact: true, hint: false, settings: { autoOrbit: false, camera: 'map' }, strings: host.v3Strings() }); } catch (e) { v = null; }
    if (!v || !v.supported) { R.prevBox.replaceChildren(el('p', { class: 'hint', text: T('no_view') })); return; }
    V.view = v; V.lang = host.lang();
    setTimeout(() => { if (V.view === v) { v.resize(); v.frameAll(); } }, 60);
  }
  async function tick() {
    clearTimeout(V.timer); V.timer = 0;
    const e = Logic.effectOf(log());
    if (!A.open || !A.there || !e || document.hidden || !R.prev.open) { if (V.view && (!A.open || !R.prev.open)) dropView(); return; }
    if (V.busy) return;
    V.busy = true;
    const t0 = now();
    let wait = 120;
    try {
      if (V.pid !== e.project) await mountView(e.project);
      if (V.view && !V.missing) {
        const d = await req('POST', '/api/projects/' + encodeURIComponent(e.project) + '/frame', { fx: e.item, client: V.client });
        if (V.view && d && Array.isArray(d.tubes)) V.view.setFrame(d.tubes);
        text(R.prevErr, (d && d.error) || '');
      }
      wait = Math.max(120, 3 * (now() - t0));
    } catch (x) { wait = 1500; V.missing = x.status === 404 || x.status === 400;      // (removed since)
      text(R.prevErr, x.message); }
    R.prevErr.hidden = !R.prevErr.textContent;
    V.busy = false;
    V.timer = setTimeout(tick, wait);
  }

  // ---------------------------------------------------------------- how to connect (the panel, and Setup › Assistant)
  const connectSig = () => JSON.stringify([host.lang(), A.key, A.keyErr]);
  const hasTerm = () => { const S = host.state(); return !!(S && S.assistant && S.assistant.terminal === 'running'); };
  async function getKey(fresh) {
    A.keyErr = null;
    if (fresh && !(await host.ask({ title: T('new_title'), text: T('new_text') + (hasTerm() ? ' ' + T('new_term') : ''), go: T('new_key'), danger: true }))) return;
    try { const d = await req('POST', '/api/assistant/key', fresh ? { new: true } : {}); A.key = { key: str(d.key), address: str(d.address), command: str(d.command) }; } catch (e) { A.keyErr = T('failed', { msg: e.message }); }
    render();
  }
  async function copy(s, btn) {
    let ok = false;
    try { if (navigator.clipboard) { await navigator.clipboard.writeText(s); ok = true; } } catch (e) { /* the old way below */ }
    if (!ok) {                                           // (over plain http from another computer there is no clipboard API)
      const was = document.activeElement, ta = el('textarea', { class: 'sr-only', 'aria-hidden': 'true', tabindex: '-1' });
      ta.value = s; document.body.append(ta); ta.select();
      try { ok = document.execCommand('copy'); } catch (e) { /* not allowed */ }
      ta.remove();
      if (was && was.focus) was.focus({ preventScroll: true });
    }
    host.toast(T(ok ? 'copied' : 'copy_by_hand'), !ok);
  }
  const copyRow = (name, value, fid) => el('div', { class: 'asst-copy' }, name ? el('span', { class: 'mini-title', text: name }) : null,
    el('code', { tabindex: '0', text: value }), el('button', { type: 'button', class: 'icon-only icon-small', 'data-fid': fid, title: T('copy'), 'aria-label': T('copy_of', { what: name || value }), onclick: () => copy(value) }, svg('i-copy')));
  const onThisPc = () => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  function connectParts(inPanel) {
    const K = A.key, easy = inPanel && onThisPc();
    return [el('p', { class: 'hint' }, T('what_code'), ' ', el('a', { class: 'link-btn', href: GUIDE, target: '_blank', rel: 'noopener', 'data-fid': 'cw', text: T('ck_guide') })),
      easy ? el('div', { class: 'asst-easy' }, el('p', { text: T('easy') }), el('button', { type: 'button', class: 'btn btn-small', 'data-fid': 'ce', text: T('open_terminal'), onclick: () => openTerm(true) }), el('p', { class: 'hint', text: T('or_steps') })) : null,
      el('ol', { class: 'asst-steps' },
      el('li', {}, el('p', { text: T('step_key') }),
        el('div', { class: 'asst-acts' },
          el('button', { type: 'button', class: 'btn btn-small', 'data-fid': 'k', text: T(K ? 'hide_key' : 'show_key'), onclick: () => { if (K) { A.key = null; render(); } else getKey(false); } }),
          K && !inPanel ? el('button', { type: 'button', class: 'btn btn-small btn-ghost', 'data-fid': 'kn', text: T('new_key'), onclick: () => getKey(true) }) : null),
        A.keyErr ? el('p', { class: 'form-error', role: 'alert', text: A.keyErr }) : null,
        K ? [copyRow(T('address'), K.address, 'ca'), copyRow(T('key'), K.key, 'ck')] : null),
      el('li', {}, el('p', { text: T('step_command') }), K ? copyRow(T('command'), K.command, 'cc') : null, K && onThisPc() ? el('p', { class: 'hint', text: T('only_here') }) : null,
        el('p', { class: 'hint' }, T('desktop'), ' ', el('a', { class: 'link-btn', href: '/room-lights.mcpb', download: 'room-lights.mcpb', 'data-fid': 'cx', text: T('get_ext') }))),
      el('li', {}, el('p', { text: T('step_ask') }))),
    inPanel && !easy ? el('p', { class: 'hint', text: T('or_terminal') }) : null].filter(Boolean);
  }

  // ---------------------------------------------------------------- the terminal (xterm.js, loaded when it is opened)
  const X = { open: false, big: false, term: null, fit: null, line: null, loading: null, noFile: false, quiet: 0, exit: undefined, msg: '', url: '', ro: null, timer: 0 };
  function buildTerm() {
    R.tBtn = el('button', { type: 'button', class: 'asst-term-btn', 'aria-expanded': 'false', 'aria-controls': 'asstTermBox', onclick: () => (X.open ? closeTerm(true) : openTerm(true)) }, svg('i-down'), el('span', {}));
    R.tState = el('span', { class: 'asst-term-state', role: 'status' });
    R.tGo = el('button', { type: 'button', class: 'btn btn-small', onclick: () => tGo() });
    R.tBig = el('button', { type: 'button', class: 'icon-only icon-small', 'aria-pressed': 'false', onclick: () => { X.big = !X.big; render(); fitSoon(); } }, svg('i-fit'));
    R.tHost = el('div', { class: 'asst-xterm' });
    R.tSay = el('div', { class: 'asst-term-say', hidden: true });
    R.tKeys = el('p', { class: 'hint asst-term-keys', id: 'asstKeys' });
    R.tBox = el('div', { class: 'asst-term-box', id: 'asstTermBox', hidden: true }, R.tSay, R.tHost, R.tKeys);
    R.term = el('section', { class: 'asst-term', 'aria-label': 'Terminal' }, el('div', { class: 'asst-term-head' }, R.tBtn, R.tState, R.tGo, R.tBig), R.tBox);
    for (const t of ['keyup', 'keypress']) R.tHost.addEventListener(t, (e) => e.stopPropagation());
  }
  const once = (tag, attrs) => new Promise((ok, no) => { const n = el(tag, attrs); n.onload = ok; n.onerror = () => { n.remove(); no(new Error('load')); }; document.head.append(n); });
  function files() {
    if (!X.loading) {
      X.loading = Promise.all([once('link', { rel: 'stylesheet', href: 'vendor/xterm/xterm.css' }), once('script', { src: 'vendor/xterm/xterm.js' }).then(() => Promise.all(['fit', 'unicode11'].map((x) => once('script', { src: 'vendor/xterm/addon-' + x + '.js' })))),
        document.fonts ? document.fonts.load(window.theme.font('mono', 13)).catch(() => {}) : null]).catch((e) => { X.loading = null; throw e; });
    }
    return X.loading;
  }
  function colours() {
    const c = (n, a) => window.theme.color('--' + n, a), t = { background: c('bg'), foreground: c('text'), cursor: c('accent'), cursorAccent: c('bg'), selectionBackground: c('accent', 0.3) };
    for (const n of ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white']) { t[n] = c('term-' + n); t['bright' + n[0].toUpperCase() + n.slice(1)] = c('term-' + n + '-2'); }
    return t;
  }
  function makeTerm() {
    const term = X.term = new window.Terminal({ fontFamily: window.theme.font('mono', 13).replace(/^.*?px /, ''), fontSize: 13, lineHeight: 1.2, scrollback: 5000, allowProposedApi: true, minimumContrastRatio: 4.5, theme: colours(),
      cursorBlink: !matchMedia('(prefers-reduced-motion: reduce)').matches,
      linkHandler: { activate: (e, uri) => openLink(uri) } });       // (only http and https, and only after a yes: the text of a link can say anything)
    X.fit = new window.FitAddon.FitAddon();
    term.loadAddon(X.fit);
    term.loadAddon(new window.Unicode11Addon.Unicode11Addon()); term.unicode.activeVersion = '11';      // (emoji take two cells, as in Windows)
    term.open(R.tHost);
    term.textarea.setAttribute('aria-describedby', 'asstKeys');
    term.attachCustomKeyEventHandler((e) => {
      if (e.key === 'F6') { if (e.type === 'keydown') { e.preventDefault(); R.tBtn.focus(); } return false; }
      if (e.ctrlKey && !e.altKey && !e.metaKey) {
        const k = e.key.toLowerCase();
        if (k === 'v') return false;                    // the browser's own paste, which xterm takes in: nothing reads the clipboard here
        if (k === 'c' && (term.hasSelection() || e.shiftKey)) return false;      // ... and its own copy
      }
      return true;
    });
    R.tHost.addEventListener('copy', () => { setTimeout(() => term.clearSelection(), 0); });      // (so the next Ctrl+C interrupts)
    term.onData((d) => { if (!X.quiet) X.line.input(d); });
    X.line = Logic.line({
      info: async () => { const d = await req('GET', '/api/assistant/terminal'); A.term = d; if (d.build) term.options.windowsPty = { backend: 'conpty', buildNumber: d.build }; return d; },      // (how this Windows wraps and clears lines)
      socket: () => new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws/assistant'),
      size: () => { fit(); return { cols: term.cols, rows: term.rows }; },
      later: (f, ms) => setTimeout(f, ms), cancel: (id) => clearTimeout(id),
      on: {
        state: () => render(),
        ready: (replay, running, m) => { const clear = running || !X.exitShown; X.exitShown = false; if (running) X.exit = undefined; again(clear, replay, m); if (X.focus && running) { X.focus = false; term.focus(); } render(); },
        data: (s) => { if (X.held) X.held.push(s); else term.write(s); },
        exit: (code) => { X.exit = code == null ? null : code; X.exitShown = true; render(); },
        error: (m) => { X.msg = m; render(); },
      },
    });
    X.ro = new ResizeObserver(fitSoon); X.ro.observe(R.tHost);
    window.addEventListener('themechange', () => { term.options.theme = colours(); });
  }
  // what the program printed before, drawn again with the sizes it was drawn for; what it prints meanwhile waits
  function again(clear, replay, m) {
    const term = X.term, held = X.held = [], list = Logic.parts(replay, m.sizes);
    if (!m.asks) X.quiet++;                              // (it asks the terminal the same questions as the program once did: those answers aren't typed again)
    const next = () => {
      if (X.held === held && list.length) {
        const p = list.shift();
        if (p.cols && (p.cols !== term.cols || p.rows !== term.rows)) term.resize(p.cols, p.rows);
        term.write(p.text, next);
        return;
      }
      if (!m.asks) X.quiet--;
      if (X.held !== held) return;                       // (a newer one has come)
      X.held = null;
      for (const s of held) term.write(s);
      fit(); X.line.resize(term.cols, term.rows);
    };
    term.write('', () => { if (clear) term.reset(); next(); });      // (after what was on its way)
  }
  function fit() { if (X.term && !X.held && R.tHost.clientWidth > 40 && R.tHost.clientHeight > 30) { try { X.fit.fit(); } catch (e) { /* not drawn yet */ } } }
  function fitSoon() {
    clearTimeout(X.timer);
    X.timer = setTimeout(() => { const t = X.term; if (!t || !X.open) return; const c = t.cols, r = t.rows; fit(); if (t.cols !== c || t.rows !== r) X.line.resize(t.cols, t.rows); }, 80);
  }
  async function openLink(uri) {
    let u = null;
    try { u = new URL(uri); } catch (e) { return; }
    if (!/^https?:$/.test(u.protocol) || !(await host.ask({ title: T('link_title'), text: u.href, go: T('link_go'), confirm: true }))) return;
    window.open(u.href, '_blank', 'noopener');
  }
  async function openTerm(focus, start) {
    if (!X.open) { X.open = true; host.store.set('asstTerm', '1'); X.noFile = false; render(); }
    if (!X.term) {
      try { await files(); } catch (e) { X.noFile = true; render(); return; }
      if (!X.open) return;
      if (!X.term) makeTerm();
    }
    X.focus = !!focus;
    render();
    if (start) X.line.begin(); else if (X.line.state !== 'open') X.line.open();
  }
  // person: closed by its button, so it stays closed; otherwise the panel closed around it
  function closeTerm(person) {
    if (!X.open) return;
    X.open = false; X.big = false;
    if (person) host.store.set('asstTerm', null);
    if (X.line) X.line.close();
    render();
  }
  async function tGo() {                                 // Start, Stop or Try now
    const L = X.line;
    if (X.noFile) { X.noFile = false; openTerm(true); return; }
    if (!L) return;
    if (L.state === 'waiting') { L.open(); return; }
    if (!L.running) { X.exit = undefined; X.msg = ''; X.focus = true; L.begin(); return; }
    if (!(await host.ask({ title: T('stop_title'), text: T('stop_text'), go: T('stop'), danger: true }))) return;
    try { await req('POST', '/api/assistant/terminal', { action: 'stop' }); } catch (e) { host.toast(T('failed', { msg: e.message }), true); }
  }
  const here = () => 'http://localhost:' + (location.port || '80');
  function renderTerm() {
    const L = X.line, st = X.noFile ? 'nofile' : !L ? 'loading' : L.state, says = ['elsewhere', 'off', 'part', 'missing', 'failed', 'nofile'].includes(st);
    text(R.tBtn.lastChild, T('terminal'));
    R.tBtn.setAttribute('aria-expanded', String(X.open));
    R.term.classList.toggle('is-open', X.open); R.term.classList.toggle('is-say', says); R.root.classList.toggle('is-big', X.open && X.big && !says);
    R.tBox.hidden = !X.open;
    const running = !!(L && L.running);
    text(R.tState, !X.open || says ? '' : st === 'loading' || st === 'idle' ? T('t_loading') : st === 'connecting' ? T('t_connecting') : st === 'waiting' ? T('t_waiting') : running ? T('t_open')
      : X.exit !== undefined ? (X.exit ? T('t_exit_code', { code: X.exit }) : T('t_exit')) : T('t_ended'));
    const canGo = X.open && (st === 'open' || st === 'waiting' || st === 'failed' || st === 'nofile');
    R.tGo.hidden = !canGo;
    text(R.tGo, T(st === 'waiting' || st === 'nofile' ? 'try_now' : running ? 'stop' : 'start'));
    R.tGo.classList.toggle('btn-primary', st === 'open' && !running);
    R.tBig.hidden = !X.open || says;
    R.tBig.setAttribute('aria-pressed', String(X.big));
    R.tBig.setAttribute('aria-label', T('bigger')); R.tBig.title = T(X.big ? 'smaller' : 'bigger');
    R.tHost.hidden = says; R.tKeys.hidden = says || st === 'loading';
    text(R.tKeys, T('term_keys'));
    if (X.term) X.term.textarea.setAttribute('aria-label', T('term_label'));
    R.tSay.hidden = !says;
    refill(R.tSay, says ? [host.lang(), st, X.msg].join('|') : '', () => (!says ? [] : [el('p', { text: T('t_' + st, { url: here(), msg: X.msg || '?' }) }),
      ['off', 'part', 'missing', 'failed'].includes(st) ? el('a', { class: 'link-btn', href: '#setup/assistant', 'data-fid': 'ts', text: T('to_setup'), onclick: toSetup }) : null]));
  }

  // ---------------------------------------------------------------- Setup › Assistant
  async function loadTerm(body, quiet) {
    A.termBusy = !quiet; A.termErr = null; A.termAt = Date.now(); clearTimeout(A.termSoon); render();
    try { A.term = await req(body ? 'POST' : 'GET', '/api/assistant/terminal', body); } catch (e) { A.termErr = T('failed', { msg: e.message }); }
    A.termBusy = false; render();
    if (A.setup && A.termAgain) { A.termAgain = false; loadTerm(null, true); return; }
    if (A.setup && looking(A.term)) A.termSoon = setTimeout(() => { if (A.setup && !A.termBusy) loadTerm(null, true); }, 1200);
    if (X.open && X.line && A.term && A.term.enabled && ['part', 'missing', 'failed'].includes(X.line.state)) X.line.open();      // (found after all: the panel looks again)
  }
  const looking = (t) => !!(t && t.here && t.enabled && !t.program);      // (the server looks for Claude Code by itself when the terminal is turned on)
  function buildSetup() {
    S2.root = $('setupPanelAssistant');
    if (!S2.root) return;
    S2.intro = el('p', { class: 'panel-intro' });
    S2.connect = el('div', {});
    S2.about = el('p', {}); S2.bang = el('p', { class: 'live-notice' });
    S2.on = toggle(() => { if (A.term && A.term.here && !A.termBusy) loadTerm({ enabled: !A.term.enabled }); });
    S2.err = el('p', { class: 'form-error', role: 'alert', hidden: true });
    S2.away = el('p', { class: 'banner', hidden: true });
    S2.checksTitle = el('h4', { class: 'asst-checks-title' });
    S2.checks = el('ol', { class: 'asst-checks' });
    S2.again = el('button', { type: 'button', class: 'btn', onclick: () => { if (!A.termBusy) loadTerm({ action: 'check' }); } });
    S2.local = el('div', { hidden: true }, S2.about, S2.bang, S2.on.btn, S2.checksTitle, S2.checks, S2.again);
    S2.title1 = el('h3', { class: 'sub-title' }); S2.title2 = el('h3', { class: 'sub-title' });
    S2.old = el('p', { class: 'empty', hidden: true });
    S2.main = el('div', { class: 'asst-setup' }, S2.intro, el('section', {}, S2.title1, S2.connect), el('section', {}, S2.title2, S2.away, S2.err, S2.local));
    S2.root.append(S2.old, S2.main);
  }
  function renderSetup() {
    if (!S2.root) return;
    const S = host.state();
    S2.old.hidden = A.there; S2.main.hidden = !A.there;
    text(S2.old, S ? T('set_old') : T('loading'));
    if (!A.there) return;
    text(S2.intro, T('intro')); text(S2.title1, T('connect')); text(S2.title2, T('set_terminal'));
    refill(S2.connect, connectSig(), () => connectParts(false));
    const t = A.term;
    S2.err.hidden = !A.termErr; text(S2.err, A.termErr || '');
    S2.away.hidden = !(t && t.here !== true); text(S2.away, T('set_elsewhere', { url: here() }));
    S2.local.hidden = !(t && t.here === true);
    if (S2.local.hidden) return;
    text(S2.about, T('set_about')); text(S2.bang, T('bang'));
    S2.on.set(T('enable'), T('enable_hint'), t.enabled === true, A.termBusy);
    text(S2.checksTitle, T('checks'));
    text(S2.again, T(A.termBusy ? 'checking' : 'check')); S2.again.setAttribute('aria-disabled', String(A.termBusy));
    refill(S2.checks, JSON.stringify([host.lang(), t, X.open, isRunning(t)]), () => checks(t));
  }
  const isRunning = (t) => { const S = host.state(), s = S && S.assistant && S.assistant.terminal; return s ? s === 'running' : t.running === true; };
  function checks(t) {
    const p = Logic.isObj(t.program) ? t.program : null, running = isRunning(t);
    const row = (st, name, say2, ...more) => el('li', { class: 'asst-check is-' + st }, el('span', { class: 'asst-check-mark', 'aria-hidden': 'true' }, st === 'ok' ? svg('i-check') : st === 'wait' ? '·' : '!'),
      el('div', {}, el('strong', { text: name }), el('span', { class: 'sr-only', text: ' (' + T('c_' + st) + ') ' }), el('p', { text: say2 }), ...more));
    return [
      t.installed === false ? row('bad', T('ck_part'), T('ck_part_bad'), copyRow('', t.install || PART_CMD, 'cp')) : row('ok', T('ck_part'), T('ck_part_ok')),
      !p ? row('wait', T('ck_code'), T(looking(t) ? 'checking' : 'ck_code_wait')) : !p.found ? row('bad', T('ck_code'), T('ck_code_bad'), el('a', { class: 'link-btn', href: GUIDE, target: '_blank', rel: 'noopener', 'data-fid': 'cg', text: T('ck_guide') }))
        : p.newer ? row('warn', T('ck_code'), T('ck_code_new', { v: p.version || '?', t: p.tested || '?' })) : row('ok', T('ck_code'), T('ck_code_ok', { v: p.version || '?' })),
      p && p.found && p.signed_in === true ? row('ok', T('ck_sign'), T('ck_sign_ok')) : p && p.found && p.signed_in === false ? row('bad', T('ck_sign'), T('ck_sign_bad')) : row('wait', T('ck_sign'), T(looking(t) ? 'checking' : 'ck_sign_wait')),
      running ? row('ok', T('ck_run'), T('ck_run_ok')) : !t.enabled ? row('wait', T('ck_run'), T('ck_run_off'))
        : row('wait', T('ck_run'), T('ck_run_wait'), el('button', { type: 'button', class: 'btn btn-small', 'data-fid': 'co', text: T('open_terminal'), onclick: () => { setOpen(true); openTerm(true); } })),
    ];
  }

  // ---------------------------------------------------------------- hooks
  let lastTerm = null;
  if (window.Tips) window.Tips.add('assistant', STR);     // (hover help)
  window.Assistant = {
    init(h) {
      host = h;
      const w = parseInt(host.store.get('asstW'), 10);
      A.want = Number.isFinite(w) ? w : 380;
      build(); buildSetup();
    },
    onState() {
      if (!host) return;
      const S = host.state(), a = S && S.assistant && !host.remote() ? S.assistant : null, was = A.there;
      A.there = !!a;
      R.btn.hidden = !a;
      if (was !== A.there) {
        layoutSig = ''; layout();
        if (!a) closeTerm();
        else if (A.first) { A.first = false; if (host.store.get('asstOpen') === '1' && window.innerWidth >= Logic.BESIDE && !document.body.classList.contains('is-pop')) setOpen(true); }      // (never over the page by itself)
      }
      if (!a) { if (was) render(); if (A.setup) renderSetup(); return; }
      if (a.rev !== A.asked && !A.err) { A.asked = a.rev; load(); }
      const edits = JSON.stringify([S.groups_rev, S.shows_rev, S.controls_rev, S.projection_rev, S.last_change, S.project && S.project.id]);
      if (edits !== A.edits) {                           // somebody saved something: what can be undone may be another answer now
        if (A.edits && A.open) { clearTimeout(A.soon); A.soon = setTimeout(() => { if (A.open && A.there && !A.err) load(); }, 700); }
        A.edits = edits;
      }
      if (a.terminal !== lastTerm) {                     // enabled, started or stopped, perhaps on another page: ask again
        const L = X.open && X.line, was2 = lastTerm;
        lastTerm = a.terminal;
        if (A.setup) { if (A.termBusy) A.termAgain = true; else loadTerm(); }
        if (L && was2 && ((L.state === 'open' && (a.terminal === 'off' || (a.terminal === 'running' && !L.running))) || (L.state === 'off' && a.terminal !== 'off'))) L.open();
      }
      if (A.setup && A.termErr && !A.termBusy && Date.now() - A.termAt > 2000) loadTerm();      // (it couldn't be read, and the server is back)
      lookAround();
      render();
    },
    onRoute() { if (host && A.open) lookAround(); },
    setLang() { if (host) render(); },
    needsRail,
    there: () => A.there,
    undoing: () => A.undoing.size > 0 || now() - A.undidAt < 1500,      // (the panel says it itself)
    setupVisible(v) {
      if (!host || v === A.setup) return;
      A.setup = v;
      if (v) { renderSetup(); if (A.there) loadTerm(); } else if (A.key && !A.open) A.key = null;      // (the key doesn't stay on screen)
    },
    _debug: { A, F, X, V },
  };
})();
