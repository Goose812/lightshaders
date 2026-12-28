/* Lightshaders – the site as an app window (phase 9).

   The server (server.py, run by the "Room Lights" scheduled task) drives the lights; this page is a view onto it.
   Installed from manifest.webmanifest (or opened by open-room-lights.cmd with Edge's --app), it runs in a window
   of its own, without browser bars; `display-mode: standalone` tells the page so (the title then begins with
   "Lightshaders" and the project, app.js setTitle).

   In the desktop app (app/, docs/desktop.md) window.LightshadersApp is its version: a text and nothing more, the page can call
   nothing in it. Files double-clicked there come in through openFiles, once ready().

   Files: the manifest's file_handlers register .roomlights and .ledshader with Windows when the app is installed
   from localhost; a double-clicked file opens the window and arrives through window.launchQueue. A file dragged
   onto the window takes the same path. Both hand the file to the existing imports: Projects.importFile (the
   project menu's Import: a new project, opened in Setup, never put on the lights) and LedShader.importFile (the
   Library's Import: an effect added to the project on the lights, never played).

   AppWindow.init(host) once from app.js, host = { lang(), toast(msg, isError) }.
   AppWindow.standalone() -> bool, AppWindow.openFiles([File]) -> Promise, AppWindow.kindOf(File) -> Promise<kind>. */
(function () {
  'use strict';

  const STR = {
    en: {
      not_ours: '{name} isn’t a Lightshaders file: drop a .roomlights project or a .ledshader effect.',
      too_many: 'Only the first {n} files were opened.',
    },
    sv: {
      not_ours: '{name} är inte en Lightshaders-fil: släpp ett .roomlights-projekt eller en .ledshader-effekt.',
      too_many: 'Bara de första {n} filerna öppnades.',
    },
  };
  const MAX_FILES = 5, MAX_SNIFF = 5 * 1024 * 1024;
  let host = null;
  const T = (k, vars) => {
    const L = STR[host && host.lang() === 'sv' ? 'sv' : 'en'];
    return L[k].replace(/\{(\w+)\}/g, (m, x) => (vars && vars[x] != null ? vars[x] : m));
  };

  const standalone = () => !!window.LightshadersApp || ['standalone', 'window-controls-overlay', 'minimal-ui'].some((m) => matchMedia('(display-mode: ' + m + ')').matches)
    || navigator.standalone === true;

  // 'project' | 'effect' | null: by the extension, a .json file by its "format" field
  async function kindOf(file) {
    const name = String(file && file.name || '').toLowerCase();
    if (name.endsWith('.roomlights')) return 'project';
    if (name.endsWith('.ledshader')) return 'effect';
    if (!name.endsWith('.json') || !(file.size <= MAX_SNIFF)) return null;
    try {
      const doc = JSON.parse(await file.text());
      if (doc && doc.format === 'roomlights.project') return 'project';
      if (doc && (doc.format === 'roomlights.ledshader' || (doc.format == null && doc.effect))) return 'effect';
    } catch (e) { /* not JSON */ }
    return null;
  }

  // one after the other: each import shows its own result (a toast and the project, or the effect's dialog)
  let busy = Promise.resolve();
  function openFiles(files) {
    const list = Array.from(files || []).filter(Boolean);
    if (!list.length) return busy;
    busy = busy.then(async () => {
      if (list.length > MAX_FILES && host) host.toast(T('too_many', { n: MAX_FILES }), true);
      for (const f of list.slice(0, MAX_FILES)) {
        const kind = await kindOf(f);
        if (kind === 'project' && window.Projects && window.Projects.importFile) await window.Projects.importFile(f);
        else if (kind === 'effect' && window.LedShader && window.LedShader.importFile) await window.LedShader.importFile(f);
        else if (host) host.toast(T('not_ours', { name: f.name || '?' }), true);
      }
    }).catch((e) => console.error(e));
    return busy;
  }

  // window.launchQueue: the files the app was opened with (double-click, "Open with")
  async function consume(params) {
    const handles = params && params.files ? Array.from(params.files) : [];
    const files = [];
    for (const h of handles) {
      try { files.push(h && typeof h.getFile === 'function' ? await h.getFile() : h); } catch (e) { /* gone or not allowed */ }
    }
    return openFiles(files);
  }

  // a file dragged onto the page: imported instead of the browser opening it in place of the site.
  // Places with a drop of their own (the node canvas, the Timeline, file inputs) handle it first.
  const hasFiles = (e) => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  const isFileInput = (t) => !!t && t.tagName === 'INPUT' && t.type === 'file';
  function wireDrop() {
    let depth = 0;
    const mark = (on) => document.documentElement.classList.toggle('is-file-over', on);
    window.addEventListener('dragenter', (e) => { if (hasFiles(e)) { depth++; mark(true); } });
    window.addEventListener('dragleave', (e) => { if (hasFiles(e) && --depth <= 0) { depth = 0; mark(false); } });
    window.addEventListener('dragover', (e) => {
      if (!hasFiles(e) || e.defaultPrevented || isFileInput(e.target)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    });
    window.addEventListener('drop', (e) => {
      depth = 0; mark(false);
      if (!hasFiles(e) || e.defaultPrevented || isFileInput(e.target)) return;
      e.preventDefault();
      openFiles(e.dataTransfer.files);
    });
  }

  window.AppWindow = {
    init(h) {
      host = h;
      document.documentElement.classList.toggle('is-app', standalone());
      wireDrop();
      if ('launchQueue' in window && window.launchQueue && typeof window.launchQueue.setConsumer === 'function') {
        window.launchQueue.setConsumer(consume);
      }
    },
    standalone, openFiles, kindOf,
    ready: () => !!host && !!(window.Projects && window.Projects.importFile && window.Projects.openId()),   // the imports can be used
    busy: () => !!host && !!host.busy && !!host.busy(),   // something is being made or typed here: the desktop app leaves the page alone
    _consume: consume,                                  // tests: the launchQueue consumer, called with {files: [File]}
  };
})();
