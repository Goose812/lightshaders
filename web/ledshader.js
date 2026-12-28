/* Lightshaders – .ledshader files (phase 4): one effect in one JSON file, to share between projects.

   Export: GET /api/fx/{id}/ledshader (an effect of the project on the lights), saved as a download.
   Import: POST /api/fx/import with the file's text; the answer {fx, unmatched: {groups, controls}} is told in
   plain words in a small dialog, then the new effect is shown. Import adds to the library of the project on
   the lights and never plays anything.

   LedShader.init(host) once, host = { lang(), toast(msg, isError), refresh() (fetch the state again),
     projectName() -> the name of the project on the lights, onImported(fx, how) (how: 'studio' | 'library' | 'show'),
     openOther() -> {id, name} of the project open in Setup when it isn't the one on the lights, else null,
     runOnLights(id) (asks first) }
   LedShader.exportFx({id, name}) -> Promise<bool>, LedShader.pickImport(), LedShader.importFile(File), LedShader.str(key, vars). */
(function () {
  'use strict';

  const STR = {
    en: {
      export: 'Export as .ledshader', export_short: 'Export', export_of: 'Export {name} as a .ledshader file',
      import: 'Import an effect…', import_short: 'Import…',
      import_hint: 'Adds an effect from a .ledshader file to the library of the project on the lights ({project}). Nothing plays.',
      exported: 'Exported {name}.', export_failed: 'Couldn’t export {name}: {msg}',
      import_failed: 'Couldn’t import that file: {msg}', importing: 'Importing…',
      too_big: 'the file is bigger than 256 kB, so it can’t be an effect.', not_json: 'it isn’t a .ledshader file (it can’t be read as JSON).',
      not_shader: 'it isn’t a .ledshader effect file.', unreadable: 'the file couldn’t be read.', offline: 'Lightshaders can’t be reached right now.',
      too_old: 'this Lightshaders server can’t import effects yet: restart it after updating.',
      imported_title: 'Imported “{name}”', imported_text: 'It is in the library of {project}. It doesn’t play until you pick it.',
      un_groups: 'These groups aren’t in {project}: {list}.', un_controls: 'These controls aren’t in {project}: {list}.',
      un_after: 'The effect still refers to them, and the node studio marks them “Missing: …”: pick this project’s own there, or make them first and import again.',
      matched: 'Its groups and controls were matched to this project’s by name.',
      open_studio: 'Open in the node studio', show_lib: 'Show it in the Library', close: 'Close',
      other_open: 'You have {open} open, but effects always go to the project on the lights. To have it in {open}, run {open} on the lights and import it again.',
      run_open: 'Run {open} on the lights…',
      server_said: '{msg}', http_n: 'the server answered with error {n}.',
      saved_only: 'Exports the saved version of this effect: save first to include your latest changes.',
      export_unsaved: 'Save the effect first: only saved effects can be exported.',
    },
    sv: {
      export: 'Exportera som .ledshader', export_short: 'Exportera', export_of: 'Exportera {name} som .ledshader-fil',
      import: 'Importera en effekt…', import_short: 'Importera…',
      import_hint: 'Lägger till en effekt från en .ledshader-fil i biblioteket i projektet på lamporna ({project}). Inget spelas.',
      exported: 'Exporterade {name}.', export_failed: 'Kunde inte exportera {name}: {msg}',
      import_failed: 'Kunde inte importera filen: {msg}', importing: 'Importerar…',
      too_big: 'filen är större än 256 kB, så den kan inte vara en effekt.', not_json: 'det är ingen .ledshader-fil (den går inte att läsa som JSON).',
      not_shader: 'det är ingen .ledshader-effektfil.', unreadable: 'filen gick inte att läsa.', offline: 'Lightshaders går inte att nå just nu.',
      too_old: 'den här Lightshaders-servern kan inte importera effekter än: starta om den efter uppdateringen.',
      imported_title: 'Importerade ”{name}”', imported_text: 'Den finns i biblioteket i {project}. Den spelar inte förrän du väljer den.',
      un_groups: 'De här grupperna finns inte i {project}: {list}.', un_controls: 'De här kontrollerna finns inte i {project}: {list}.',
      un_after: 'Effekten hänvisar fortfarande till dem, och nodstudion märker dem ”Saknas: …”: välj projektets egna där, eller gör dem först och importera igen.',
      matched: 'Dess grupper och kontroller matchades mot projektets efter namn.',
      open_studio: 'Öppna i nodstudion', show_lib: 'Visa den i biblioteket', close: 'Stäng',
      other_open: 'Du har {open} öppet, men effekter hamnar alltid i projektet på lamporna. För att få den i {open}: kör {open} på lamporna och importera igen.',
      run_open: 'Kör {open} på lamporna…',
      server_said: '{msg}', http_n: 'servern svarade med fel {n}.',
      saved_only: 'Exporterar den sparade versionen av effekten: spara först för att få med dina senaste ändringar.',
      export_unsaved: 'Spara effekten först: bara sparade effekter kan exporteras.',
    },
  };
  const MAX = 256 * 1024;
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
  // FastAPI answers a route it doesn't have with a bare "Not Found": that is an older server
  const missing = (res, data) => res.status === 405 || (res.status === 404 && (!data || !data.detail || data.detail === 'Not Found'));
  // the server's own words (English), framed in the page's language
  const detailOf = (data, status) => {
    const d = data && data.detail;
    const msg = typeof d === 'string' ? d : (d && d.message) || '';
    return msg ? T('server_said', { msg }) : T('http_n', { n: status });
  };

  // ---------------------------------------------------------------- export
  function fileName(res, name) {
    const cd = res.headers.get('Content-Disposition') || '';
    const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
    if (m) { try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; } }
    const slug = String(name || 'effect').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'effect';
    return slug + '.ledshader';
  }
  async function exportFx(f) {
    if (!f || !f.id) return false;
    const name = f.name || f.id;
    let res;
    try { res = await fetch('/api/fx/' + encodeURIComponent(f.id) + '/ledshader', { cache: 'no-store' }); }
    catch (e) { host.toast(T('export_failed', { name, msg: T('offline') }), true); return false; }
    if (!res.ok) {
      let data = null;
      try { data = await res.json(); } catch (e) { data = null; }
      host.toast(T('export_failed', { name, msg: missing(res, data) ? T('too_old') : detailOf(data, res.status) }), true);
      return false;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: fileName(res, name), hidden: true });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    host.toast(T('exported', { name }));
    return true;
  }

  // ---------------------------------------------------------------- import
  let input = null;
  function pickImport(opts) {
    if (!input) {
      input = el('input', { type: 'file', accept: '.ledshader,.json,application/json', hidden: true, id: 'ledshaderFile' });
      input.addEventListener('change', () => {
        const f = input.files && input.files[0];
        input.value = '';
        if (f) importFile(f, input._opts || {});
      });
      document.body.append(input);
    }
    input._opts = opts || {};
    input.click();
  }
  async function importFile(file, opts) {
    const fail = (msg) => { host.toast(T('import_failed', { msg }), true); return null; };
    if (file.size > MAX) return fail(T('too_big'));
    let text;
    try { text = await file.text(); } catch (e) { return fail(T('unreadable')); }
    let doc;
    try { doc = JSON.parse(text); } catch (e) { return fail(T('not_json')); }
    if (!doc || typeof doc !== 'object' || Array.isArray(doc) || (doc.format != null && doc.format !== 'roomlights.ledshader') || !doc.effect) return fail(T('not_shader'));
    let res, data = null;
    try {
      res = await fetch('/api/fx/import', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: text });
    } catch (e) { return fail(T('offline')); }
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) return fail(missing(res, data) ? T('too_old') : detailOf(data, res.status));
    const fx = data && data.fx && typeof data.fx === 'object' ? data.fx : null;
    if (host.refresh) host.refresh();
    if (!fx) return null;
    const how = await told(fx, data.unmatched, doc);
    if (host.onImported) host.onImported(fx, how);
    return fx;
  }
  // the dialog: what came in, what didn't match, and where to go next
  function told(fx, unmatched, doc) {
    return new Promise((resolve) => {
      const project = host.projectName ? host.projectName() : '';
      const list = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string' && x).slice(0, 20) : []);
      const ug = list(unmatched && unmatched.groups), uc = list(unmatched && unmatched.controls);
      const had = (Array.isArray(doc.groups) && doc.groups.length) || (Array.isArray(doc.controls) && doc.controls.length);
      const name = String(fx.name || doc.name || fx.id);
      const isGraph = fx.scene === 'graph' || !!(fx.graph && Array.isArray(fx.graph.nodes));
      const d = el('dialog', { class: 'proj-dialog ls-dialog', 'aria-labelledby': 'lsTitle', 'aria-describedby': 'lsText' });
      const done = (v) => { d.close(); d.remove(); resolve(v); };
      const close = el('button', { type: 'button', class: 'btn btn-ghost', text: T('close'), onclick: () => done('library') });
      const go = isGraph
        ? el('button', { type: 'button', class: 'btn btn-primary', text: T('open_studio'), onclick: () => done('studio') })
        : el('button', { type: 'button', class: 'btn btn-primary', text: T('show_lib'), onclick: () => done('show') });
      // one line each: the groups, the controls, then what that means
      const lines = [];
      if (ug.length) lines.push(T('un_groups', { project, list: ug.join(', ') }));
      if (uc.length) lines.push(T('un_controls', { project, list: uc.join(', ') }));
      const unmatchedAny = lines.length > 0;
      if (unmatchedAny) lines.push(T('un_after'));
      else if (had) lines.push(T('matched'));
      // another project is open (Setup, Inputs): say where the effect went instead, and offer to switch
      const other = host.openOther ? host.openOther() : null;
      const runBtn = other && host.runOnLights
        ? el('button', { type: 'button', class: 'link-btn ls-run', text: T('run_open', { open: other.name }), onclick: () => { done('library'); host.runOnLights(other.id); } })
        : null;
      d.append(el('div', { class: 'proj-dialog-body' },
        el('h2', { id: 'lsTitle', text: T('imported_title', { name }) }),
        el('p', { class: 'proj-dialog-text', id: 'lsText', text: T('imported_text', { project }) }),
        lines.length ? el('div', { class: 'proj-dialog-note' + (unmatchedAny ? ' ls-unmatched' : '') },
          lines.map((x) => el('p', { class: 'proj-dialog-text', text: x }))) : null,
        other ? el('p', { class: 'proj-dialog-text ls-other' }, T('other_open', { open: other.name }), runBtn ? ' ' : null, runBtn) : null,
        el('div', { class: 'proj-dialog-actions' }, close, go)));
      d.addEventListener('cancel', (e) => { e.preventDefault(); done('library'); });
      document.body.append(d);
      d.showModal();
      go.focus();
    });
  }

  if (window.Tips) window.Tips.add('ledshader', STR);      // (hover help)
  window.LedShader = {
    init(h) { host = h; },
    exportFx, pickImport,
    importFile: (file) => (host ? importFile(file, {}) : Promise.resolve(null)),   // a dropped or launched .ledshader File
    str: (k, vars) => T(k, vars),
  };
})();
