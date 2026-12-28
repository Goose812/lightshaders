// Lightshaders – a name used before its own line. `node --check` accepts a function that reads x and declares its own
// `const x` further down, although every run of it stops there (it once kept the whole app from starting when the page was
// opened in the Editor). Looks for a const or let that hides one of the script's own names, and is used above its line.
//   node tests/shadow.js
'use strict';
const fs = require('fs'), path = require('path');
const DIR = path.join(__dirname, '..', 'web');

function early(text) {
  const lines = text.split(/\r?\n/), indent = (s) => s.length - s.trimStart().length, out = [];
  const own = new Set();                                // the script's own names (two spaces in: inside its function)
  for (const l of lines) { const m = /^ {2}(?:const|let|var|(?:async )?function\*?) +([A-Za-z_$][\w$]*)/.exec(l); if (m) own.add(m[1]); }
  lines.forEach((l, i) => {
    const m = /^( {4,})(?:const|let) +([A-Za-z_$][\w$]*)/.exec(l);
    if (!m || !own.has(m[2])) return;
    const use = new RegExp('(?<![\\w$.\'"`-])' + m[2].replace(/\$/g, '\\$') + '(?![\\w$\'"`-]|\\s*:)');
    for (let k = i - 1; k >= 0 && (!lines[k].trim() || indent(lines[k]) >= m[1].length); k--) {
      if (indent(lines[k]) === m[1].length && use.test(lines[k].replace(/\/\/.*$/, ''))) out.push(`${i + 1}: ${m[2]} is used on line ${k + 1}`);
    }
  });
  return out;
}

const bad = [];
if (early('  const a = 1;\n  function f() {\n    g(a);\n    const a = 2;\n  }').length !== 1) bad.push('the check itself finds nothing');
if (early('  const a = 1;\n  function f() {\n    g(1);\n    const a = 2;\n    g(a);\n  }').length) bad.push('the check itself finds too much');
for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith('.js'))) for (const b of early(fs.readFileSync(path.join(DIR, f), 'utf8'))) bad.push(f + ':' + b);
console.log(bad.length ? 'FAIL\n' + bad.join('\n') : 'ok   no name is used before its own line');
process.exit(bad.length ? 1 : 0);
