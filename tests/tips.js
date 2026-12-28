// The hover help (web/tips.js, web/tips-text.js): every text belongs to a label that exists, in both languages, and every setting
// and pin of every node has one. node tests/tips.js [nodes.json]   (the node list as GET /api/nodes gives it; tests/test_tips.py passes it)
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const web = (f) => fs.readFileSync(path.join(__dirname, '..', 'web', f), 'utf8');

// the object literal that starts at s[i]
function literal(s, i) {
  let depth = 0, quote = null, j = i;
  for (; j < s.length; j++) {
    const c = s[j];
    if (quote) { if (c === '\\') j++; else if (c === quote) quote = null; continue; }
    if (c === '/' && s[j + 1] === '/') { j = s.indexOf('\n', j); continue; }
    if (c === '/' && s[j + 1] === '*') { j = s.indexOf('*/', j) + 1; continue; }
    if (c === "'" || c === '"' || c === '`') { quote = c; continue; }
    if (c === '{') depth++;
    if (c === '}' && --depth === 0) break;
  }
  return vm.runInNewContext('(' + s.slice(i, j + 1) + ')');
}
const table = (s, name) => { const m = new RegExp('const ' + name + ' = \\{').exec(s); assert(m, name + ' not found'); return literal(s, m.index + m[0].length - 1); };
function strings(file, name) {                          // {en, sv}, with what is added to them further down
  const s = web(file), out = table(s, name);
  for (const m of s.matchAll(new RegExp('Object\\.assign\\(' + name + '\\.(en|sv), \\{', 'g'))) Object.assign(out[m[1]], literal(s, m.index + m[0].length - 1));
  return out;
}
const TABLES = {
  app: () => strings('app.js', 'I18N'), projection: () => strings('projection-editor.js', 'STR'),
  view3d: () => ({ en: table(web('view3d.js'), 'STRINGS_EN'), sv: table(web('view3d.js'), 'STRINGS_SV') }),
  studio: () => ({ en: table(web('node-studio.js'), 'S_EN'), sv: table(web('node-studio.js'), 'S_SV') }),
  graph: () => ({ en: table(web('graph.js'), 'STRINGS'), sv: table(web('node-studio.js'), 'GE_SV') }),
};

const ctx = { window: {} };
vm.runInNewContext(web('tips-text.js'), ctx);
const T = ctx.window.TipsText;
let failed = 0;
const test = (name, f) => { try { f(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + String(e.message).slice(0, 1500)); } };
const every = (list) => assert(!list.length, list.length + ': ' + list.slice(0, 40).join(', '));

test('each text is given in English and Swedish, short enough for a glance', () => {
  const bad = [];
  const look = (where, o, node) => { for (const [k, v] of Object.entries(o)) {
    const kind = node && !k.includes('.');                 // (a node itself: its English is the server's)
    if (!Array.isArray(v) || v.length < 2 || !v[1] || (!v[0] && !kind)) bad.push(where + '.' + k + ' (missing)');
    else for (const s of v.slice(0, 2)) if (s.length > 170 || (s && !/[.!?]$/.test(s))) bad.push(where + '.' + k + ' (' + s.length + ')');
  } };
  for (const [m, o] of Object.entries(T.labels)) look(m, o);
  look('nosongs', T.nosongs); look('parts', T.parts); look('params', T.params); look('nodes', T.nodes, true);
  every(bad);
});
test('each text belongs to a label that its page still has', () => {
  const bad = [];
  for (const [m, o] of Object.entries(T.labels)) {
    const s = (TABLES[m] || (() => strings(m + '.js', 'STR')))();
    for (const k of Object.keys(o)) for (const l of ['en', 'sv']) if (typeof s[l][k] !== 'string') bad.push(m + '.' + k + ' ' + l);
  }
  every(bad);
});
test('every data-help in the pages has its text', () => {
  const bad = new Set();
  for (const f of fs.readdirSync(path.join(__dirname, '..', 'web')).filter((x) => /\.(js|html)$/.test(x) && x !== 'tips.js'))
    for (const m of web(f).matchAll(/data-help(?:'\s*:\s*|=)['"]([a-z0-9_]+)\.([a-z0-9_]+)['"](?!\s*\+)/gi)) if (!(T.labels[m[1]] || {})[m[2]]) bad.add(f + ': ' + m[1] + '.' + m[2]);
  every([...bad]);
});
test('a text for an installation without Music sync belongs to a label with a text, and leaves songs out', () => every(Object.entries(T.nosongs)
  .filter(([k, v]) => { const [m, key] = k.split('.'); return !(m === 'params' ? T.params : m === 'nodes' ? T.nodes : T.labels[m] || {})[key] || (key !== 'progress' && /music sync|musiksynk|song|låt/i.test(v.join(' '))); }).map(([k]) => k)));
test('every page with texts hands its labels over', () => {
  const all = fs.readdirSync(path.join(__dirname, '..', 'web')).filter((f) => f.endsWith('.js')).map(web).join('\n');
  every(Object.keys(T.labels).filter((m) => !all.includes("Tips.add('" + m + "'")));
});
test('one label in a page means one thing: two texts never fight over it', () => {
  const bad = [];
  for (const [m, o] of Object.entries(T.labels)) {
    const s = (TABLES[m] || (() => strings(m + '.js', 'STR')))();
    for (const l of ['en', 'sv']) { const by = {}; for (const k of Object.keys(o).filter((x) => !o[x][2])) { const x = s[l][k]; if (by[x] && String(o[by[x]]) !== String(o[k])) bad.push(m + ' ' + l + ' “' + x + '”: ' + by[x] + ' / ' + k); else by[x] = k; } }
  }
  every(bad);
});
test('the parts of index.html are there', () => every(Object.keys(T.parts).filter((css) => !web('index.html').includes('id="' + css.slice(1) + '"'))));
if (process.argv[2]) {
  const nodes = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')).nodes;
  test('every setting and pin of every node has a text', () => {
    const bad = [];
    for (const n of nodes) for (const p of [...n.params.filter((x) => !x.hidden), ...n.inputs, ...n.outputs]) if (!T.nodes[n.type + '.' + p.name] && !T.params[p.name]) bad.push(n.type + '.' + p.name);
    every(bad);
  });
  test('no text for a node, setting or pin that is gone', () => {
    const have = new Set(nodes.flatMap((n) => [n.type, ...[...n.params, ...n.inputs, ...n.outputs].map((p) => n.type + '.' + p.name)]));
    const names = new Set(nodes.flatMap((n) => [...n.params, ...n.inputs, ...n.outputs].map((p) => p.name)));
    every([...Object.keys(T.nodes).filter((k) => !have.has(k)), ...Object.keys(T.params).filter((k) => !names.has(k)), ...nodes.filter((n) => !T.nodes[n.type]).map((n) => n.type + ' (Swedish)')]);
  });
}
test('a node without an English text here is explained by the server', () => assert(/nodeText/.test(web('tips.js'))));
console.log(failed ? failed + ' failed' : 'all passed');
process.exit(failed ? 1 : 0);
