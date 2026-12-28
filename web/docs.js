/* Lightshaders – the Docs tab (phase 8): the pages in web/docs/, search, the node reference and "connect your Claude".

   Files: docs/index.json ({"sections": [{"title": {en, sv}, "pages": [{"id", "title": {en, sv}, "summary": {en, sv}, "find"}]}]}),
   docs/en/<id>.md, docs/sv/<id>.md and docs/img/. The page title comes from index.json.
   "find" (optional): {"<heading id, or "" for the top of the page>": {en, sv}}, words people search for that the text doesn't use.
   Routes: #docs (the first page; from another tab: the page last read), #docs/<page>, #docs/<page>/<heading>, and #docs/nodes/<node type>.

   The format (anything else shows as text; tests/test_docs.py checks every page with this parser):
     ## and ### headings, paragraphs, - and 1. lists (indented content belongs to the item), | tables | with a |---| row,
     ``` fenced code, **bold**, `code`, [text](link), ![alt](img/name.png) on a line of its own, a backslash before * [ ] ` | \
     > **Note:** and > **Warning:** boxes, {{nodes}} and {{connect}} on a line of their own.
   Links: https, mailto and the site's own # addresses. Page text only ever becomes text nodes, never HTML.

   A heading's id comes from the English page (lower case, no apostrophes, everything else that isn't a-z or 0-9 becomes one
   hyphen; the second heading with the same text gets -2). The Swedish page has the same headings in the same order and
   takes its ids from there, so one link works in both languages.

   Docs.init(host) once, host = { lang(), remote(), announce(msg), titled() }
   Then Docs.setVisible(bool, 'page/heading'), setLang(), onState(), title().
   In node.js (the test): require('docs.js') -> {parse, headingIds, slug, entries, search}. */
(function () {
  'use strict';

  // ================================================================ Markdown -> blocks (plain data, no DOM)
  const ESC = /[*[\]`|\\]/;
  const ITEM = /^( *)(?:([-*])|(\d{1,3})\.) +(.*)$/;
  const IMG = /^!\[([^\]]*)\]\((?:\.\.\/)?img\/([A-Za-z0-9][\w.-]*\.(?:png|jpe?g|webp|svg|gif))\)$/;
  const BOX = /^\*\*(Note|Obs|Notera|Warning|Varning):\*\* ?/;
  const RULE = /^\|?(?: *:?-+:? *\|)+(?: *:?-+:?)?$/;

  function slug(text) {
    return text.normalize('NFD').toLowerCase().replace(/[̀-ͯ'’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  }

  function linkKind(href) {
    if (/^#[a-z][a-z0-9/_-]*$/.test(href)) return 'hash';
    if (/^mailto:[^\s?]+@[^\s?]+$/.test(href)) return 'mail';
    if (/^https:\/\/[^\s/@]+(?:\/\S*)?$/.test(href)) return 'web';
    return '';
  }

  // -> [{t: 'text'|'code', text}, {t: 'b', kids}, {t: 'a', kind, href, kids}, {t: 'bad', text}]
  function inline(s) {
    const out = [];
    let buf = '', i = 0;
    const flush = () => { if (buf) { out.push({ t: 'text', text: buf }); buf = ''; } };
    while (i < s.length) {
      const c = s[i];
      if (c === '\\' && i + 1 < s.length && ESC.test(s[i + 1])) { buf += s[i + 1]; i += 2; continue; }
      if (c === '`') {
        const run = /^`+/.exec(s.slice(i))[0], end = s.indexOf(run, i + run.length);
        if (end > 0) { flush(); out.push({ t: 'code', text: s.slice(i + run.length, end).replace(/^ (.*) $/, '$1') }); i = end + run.length; continue; }
        buf += run; i += run.length; continue;
      }
      if (c === '*' && s[i + 1] === '*') {
        const end = closing(s, i + 2, '**');
        if (end > i + 2) { flush(); out.push({ t: 'b', kids: inline(s.slice(i + 2, end)) }); i = end + 2; continue; }
      }
      if (c === '[') {
        const mid = closing(s, i + 1, ']');
        const m = mid > i + 1 && /^\]\(([^()\s]*(?:\([^()\s]*\)[^()\s]*)*)\)/.exec(s.slice(mid));
        if (m) {
          const end = mid + m[0].length, kind = s[i - 1] === '!' ? '' : linkKind(m[1]);
          flush();
          if (kind) out.push({ t: 'a', kind, href: m[1], kids: inline(s.slice(i + 1, mid)) });
          else out.push({ t: 'bad', text: s.slice(i, end) });
          i = end;
          continue;
        }
      }
      buf += c; i++;
    }
    flush();
    return out;
  }
  function closing(s, from, mark) {                       // where mark ends it, skipping code and escapes; -1 if nowhere
    for (let i = from; i < s.length; i++) {
      if (s[i] === '\\') { i++; continue; }
      if (s[i] === '`') { const run = /^`+/.exec(s.slice(i))[0], end = s.indexOf(run, i + run.length); i = (end > 0 ? end : i) + run.length - 1; continue; }
      if (s.startsWith(mark, i)) return i;
    }
    return -1;
  }

  function cells(line) {
    const out = [], s = line.trim().replace(/^\|/, '');
    let cur = '';
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '\\' && s[i + 1] === '|') { cur += '|'; i++; } else if (s[i] === '|') { out.push(cur.trim()); cur = ''; } else cur += s[i];
    }
    if (cur.trim()) out.push(cur.trim());
    return out.map(inline);
  }

  const indent = (l) => l.length - l.trimStart().length;
  // lines that end a paragraph
  const starts = (l) => /^ *(?:#{1,6} |```|>|\||!\[|\{\{|<\/?[a-z!]|(?:---+|\*\*\*+|___+) *$|(?:[-*]|1\.) +\S)/i.test(l);

  function blocks(lines, depth) {
    const out = [];
    let i = 0;
    const raw = (text) => out.push({ t: 'raw', text });
    while (i < lines.length) {
      const line = lines[i], s = line.trim();
      if (!s) { i++; continue; }
      if (depth > 5) { raw(lines.slice(i).join('\n')); break; }
      let m;
      if ((m = /^```([\w-]*)$/.exec(s))) {
        const pad = indent(line);
        let j = i + 1;
        while (j < lines.length && lines[j].trim() !== '```') j++;
        if (j >= lines.length) { raw(lines.slice(i).join('\n')); break; }
        out.push({ t: 'code', lang: m[1], text: lines.slice(i + 1, j).map((l) => l.slice(Math.min(pad, indent(l)))).join('\n') });
        i = j + 1;
        continue;
      }
      if (!depth && (m = /^(##|###) +(.+)$/.exec(s))) { out.push({ t: 'h', level: m[1].length, kids: inline(m[2]) }); i++; continue; }
      if (!depth && (m = /^\{\{(nodes|connect)\}\}$/.exec(s))) { out.push({ t: 'gen', name: m[1] }); i++; continue; }
      if ((m = IMG.exec(s))) { out.push({ t: 'img', alt: m[1], src: m[2] }); i++; continue; }
      if (s[0] === '>') {
        const q = [];
        while (i < lines.length && lines[i].trim()[0] === '>') q.push(lines[i++].trim().replace(/^> ?/, ''));
        m = BOX.exec(q[0]);
        if (m) out.push({ t: 'box', kind: /^[WV]/.test(m[1]) ? 'warning' : 'note', blocks: blocks([q[0].slice(m[0].length), ...q.slice(1)], depth + 1) });
        else raw(q.join('\n'));
        continue;
      }
      if (s[0] === '|' && i + 1 < lines.length && RULE.test(lines[i + 1].trim())) {
        const tb = { t: 'table', head: cells(s), rows: [] };
        for (i += 2; i < lines.length && lines[i].trim()[0] === '|'; i++) tb.rows.push(cells(lines[i]));
        out.push(tb);
        continue;
      }
      if ((m = ITEM.exec(line))) {
        const base = m[1].length, ordered = !m[2], list = { t: 'list', ordered, start: ordered ? +m[3] : 1, items: [] };
        const item = (l) => { const x = l === undefined ? null : ITEM.exec(l); return x && x[1].length <= base + 1 && !x[2] === ordered ? x : null; };
        const next = () => { let j = i; while (j < lines.length && !lines[j].trim()) j++; return j; };
        while ((m = item(lines[i]))) {
          const own = [m[4]], pad = lines[i].length - m[4].length;
          for (i++; i < lines.length; i++) {
            const l = lines[i];
            if (!l.trim()) {                                // a blank line: the item goes on if the next text is indented
              const j = next();
              if (j >= lines.length || indent(lines[j]) < base + 2) break;
              own.push('');
            } else if (indent(l) < base + 2 && (starts(l) || ITEM.test(l) || !own[own.length - 1])) break;      // else: a wrapped line
            else own.push(l.slice(Math.min(indent(l), pad)));
          }
          list.items.push(blocks(own, depth + 1));
          if (item(lines[next()])) i = next();              // blank lines between two items
        }
        out.push(list);
        continue;
      }
      if (starts(s)) { raw(s); i++; continue; }            // a block we don't have: # title, a rule, HTML, a stray table row
      const para = [s];
      for (i++; i < lines.length && lines[i].trim() && !starts(lines[i]); i++) para.push(lines[i].trim());
      out.push({ t: 'p', kids: inline(para.join(' ')) });
    }
    return out;
  }
  const parse = (md) => blocks(String(md).replace(/^﻿/, '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n'), 0);

  const plain = (kids) => kids.map((k) => (k.kids ? plain(k.kids) : k.text)).join('');
  function headingIds(bl) {
    const seen = new Set();
    return bl.filter((b) => b.t === 'h').map((b) => {
      const s = slug(plain(b.kids)) || 'section';
      let id = s;
      for (let n = 2; seen.has(id); n++) id = s + '-' + n;
      seen.add(id);
      return id;
    });
  }
  function blockText(b) {
    switch (b.t) {
      case 'p': case 'h': return plain(b.kids);
      case 'code': case 'raw': return b.text;
      case 'img': return b.alt;
      case 'box': return b.blocks.map(blockText).join(' ');
      case 'list': return b.items.map((x) => x.map(blockText).join(' ')).join(' · ');
      case 'table': return [b.head, ...b.rows].map((r) => r.map(plain).join(', ')).join(' · ');
      default: return '';
    }
  }

  // ================================================================ search (plain data, no DOM)
  const fold = (s) => Array.from(String(s), (c) => (c.length > 1 ? c : c.normalize('NFD')[0].toLowerCase()[0])).join('');   // same length as s; a finds å
  const WORD = /[\p{L}\p{N}_]+/gu;
  const words = (s) => fold(s).match(WORD) || [];
  // words that say nothing about what is searched for (folded, English and Swedish)
  const FILLER = new Set(('a an the and or of to in on for with is are was were be been it its this that these those i me my we our us you your do does did '
    + 'how why what when where which who can could should would will there from at by as so if go goes get gets got went want need please only just while don doesn isn won '
    + 'och eller en ett den det de dem dess som att pa av till med om ar vara blir blev bli jag mig min mina mitt vi var vara vart du dig din dina ditt man '
    + 'hur varfor vad nar vilken vilket vilka vem kan ska skulle vill fran vid gor gora har hade far fa sa bara inte medan').split(' '));
  const ENDINGS = ['ornas', 'arnas', 'ernas', 'orna', 'arna', 'erna', 'ande', 'ings', 'ing', 'ade', 'ely', 'ly', 'ed', 'es', 'or', 'ar', 'er', 'en', 'et', 'an', 'na', 'a', 's', 'e', 'n', 't'];
  const stems = new Map();
  function stem(w) {                                        // lights, lighting -> light; lampa, lamporna -> lamp; colours, color -> color
    let s = stems.get(w);
    if (s !== undefined) return s;
    s = w.replace('colour', 'color').replace('centre', 'center').replace(/^grey/, 'gray');
    for (let e = true; e;) {
      e = ENDINGS.find((x) => s.endsWith(x) && s.length - x.length >= (x === 'a' || x === 's' ? 3 : 4));
      if (e) s = s.slice(0, -e.length);
    }
    s = s.replace(/([bdfgklmnprst])\1$/, '$1');
    stems.set(w, s);
    return s;
  }
  // pages: index.json's, docs: for each page {blocks, ids} or null, nodes: the node types for the page that lists them
  // -> one entry for the top of every page, for every heading and for every node
  function entries(pages, docs, lg, nodes) {
    const list = [], say = (o) => (o && (o[lg] || o.en)) || '';
    pages.forEach((page, i) => {
      const d = docs[i], find = page.find || {};
      const add = (id, head, body, more) => list.push({ page, id, head, body: body.replace(/\s+/g, ' ').trim(), more: say(find[id]) + ' ' + (more || '') });
      let id = '', head = '', body = [say(page.summary)], n = 0;
      for (const b of d ? d.blocks : []) {
        if (b.t === 'h') { add(id, head, body.join(' ')); id = d.ids[n++]; head = plain(b.kids); body = []; } else body.push(blockText(b));
      }
      add(id, head, body.join(' '));
      if (d && generates(d, 'nodes')) for (const x of nodes) add(x.type, x.title, x.description.replace(/`/g, ''), x.type + ' ' + x.keywords.join(' '));
    });
    const field = (s) => { const text = fold(s), w = text.match(WORD) || []; return { text, whole: w.join(' '), stems: new Set(w.map(stem)) }; };
    for (const x of list) x.f = { page: field(say(x.page.title)), head: field(x.head), more: field(x.more), body: field(x.body) };
    return list;
  }
  const generates = (d, name) => d.blocks.some((b) => b.t === 'gen' && b.name === name);
  function hit(f, w) {                                      // 0 no, 1 inside a word, 2 where a word begins, 1.7 another form of it
    let best = 0;
    for (let i = f.text.indexOf(w); i >= 0 && best < 2; i = f.text.indexOf(w, i + 1)) best = i && /[\p{L}\p{N}]/u.test(f.text[i - 1]) ? (w.length > 2 ? 1 : best) : 2;
    return best < 2 && f.stems.has(stem(w)) ? 1.7 : best;
  }
  function terms(q) {
    const all = [...new Set(words(q))], own = all.filter((w) => !FILLER.has(w)), long = own.filter((w) => w.length > 1);
    return long.length ? long : own.length ? own : all;
  }
  // -> {hits, all}: the sections with every word (and better ones without a common word), or (all: false) the ones that come closest. A rare word counts more than a common one
  function search(list, q) {
    const ws = terms(q), whole = words(q).join(' '), rows = [], df = ws.map(() => 0);
    if (!ws.length) return { hits: [], all: true };
    for (const x of list) {
      let own = false;
      const got = ws.map((w, i) => {
        const p = hit(x.f.page, w), in_ = Math.max(hit(x.f.head, w) * 4, hit(x.f.more, w) * 3, hit(x.f.body, w));
        if (in_ || (p && !x.id)) own = true;                // not every section of a page because of the page's title
        if (p || in_) df[i]++;
        return Math.max(p * (x.id ? 1 : 6), in_);
      });
      if (own) rows.push({ x, got });
    }
    const rare = df.map((n) => Math.log(1 + list.length / (1 + n))), sum = (v) => v.reduce((a, b) => a + b, 0), full = sum(rare);
    for (const r of rows) {
      r.part = sum(r.got.map((g, i) => (g ? rare[i] : 0))) / full;
      r.score = sum(r.got.map((g, i) => g * rare[i])) / full * r.part;
      const { page, head, more, body } = r.x.f;
      if (head.whole === whole || (!r.x.id && page.whole === whole)) r.score += 14;
      else if (whole.includes(' ')) r.score += head.whole.includes(whole) ? 10 : more.whole.includes(whole) ? 6 : body.whole.includes(whole) ? 3 : 0;
    }
    const best = Math.max(0, ...rows.map((r) => r.part)), all = best > 0.999;
    rows.sort((a, b) => b.score - a.score);
    const is = (r) => r.part > 0.999, floor = Math.max(0, ...rows.filter(is).map((r) => r.score));       // with a common word missing, a heading can still beat them all
    const hits = rows.filter((r) => (all ? is(r) || r.score > floor : r.part > best * 0.7));
    if (all && hits.length < 3) hits.push(...rows.filter((r) => r.part > 0.4 && !hits.includes(r)).slice(0, 8 - hits.length));      // few have every word: the closest after them
    return { all, hits: hits.map((r) => r.x) };
  }

  if (typeof module !== 'undefined' && module.exports) { module.exports = { parse, headingIds, slug, entries, search }; return; }

  // ================================================================ texts
  const STR = {
    en: {
      pages: 'Pages', all_pages: 'All pages', on_page: 'On this page', print: 'Print this page', pager: 'Previous and next page',
      search: 'Search the docs', search_key: 'Press / to search', clear: 'Clear', results: '{n} results', results_1: '1 result', no_results: 'Nothing found for “{q}”.', closest: 'No section has all of “{q}”. The closest:', first_n: 'The first {n} of {all} results',
      loading: 'Loading…', retry: 'Try again', load_err: 'The docs couldn’t be loaded. Lightshaders may be restarting, or the connection is down.',
      missing: 'This page isn’t written yet.', only_en: 'This page isn’t translated yet, so it’s shown in English.', unknown: 'There is no page called “{id}”.', to_start: 'Go to the first page',
      next: 'Next', prev: 'Previous', link_to: 'Link to “{name}”', note: 'Note', warning: 'Warning',
      copy: 'Copy', copied: 'Copied', copy_err: 'Couldn’t copy: select the text instead', open_img: 'Open the image: {alt}', img_missing: 'The image is missing: {alt}', close: 'Close', img_size: 'Full size', img_fit: 'Fit to window',
      n_filter: 'Filter the nodes', n_count: '{n} nodes', n_count_1: '1 node', n_none: 'No node matches “{q}”.', n_err: 'The list of nodes couldn’t be loaded.',
      n_name: 'Name', n_kind: 'Kind', n_type: 'Type', n_default: 'Default', n_range: 'Range or choices', k_in: 'Input', k_both: 'Input and setting', k_set: 'Setting', k_out: 'Output',
      n_key: 'Key in the editor: {k}', n_state: 'Keeps values between frames', n_pins: 'Shows {min} to {max} inputs, changed with + and − on the node', auto: 'automatic: {v}', empty: 'empty', yes: 'on', no: 'off', default_code: 'the code below', from_to: '{a} to {b}',
      c_addr: 'Address', c_code: 'Claude Code', c_code_text: 'Run this once in a terminal:', c_desk: 'Claude desktop app', c_desk_text: 'Download the extension and open the file with the Claude desktop app. The address is already filled in.', c_get: 'Download the extension',
      c_phone: 'Claude on a phone can’t connect to Lightshaders. It works with Claude Code or the Claude desktop app, on a computer on the same network as Lightshaders.', c_page: 'Open this page on the computer', c_phone_get: 'The extension is downloaded from this page on the computer.',
      c_net: 'The connection works from a computer on the same network as Lightshaders.',
      c_remote: 'This page is open over the internet, where Claude can’t connect to Lightshaders. The address on Lightshaders’ own network is shown here instead. It works from a computer on that network.',
      c_remote_none: 'This page is open over the internet, where Claude can’t connect to Lightshaders. Open it on a computer on the same network as Lightshaders to see how.',
      c_remote_get: 'The extension can only be downloaded on that network. Open this page there:',
      c_local: 'This page is open with an address that only works on this computer. The one that works for others on the network is shown here instead.',
      c_local_none: 'This page is open with an address that only works on this computer.',
      c_old: 'This Lightshaders server doesn’t have the Claude connection yet. The command works, and the download appears here, after Lightshaders has been restarted.',
      c_check: 'Checking the download…', c_fail: 'Lightshaders didn’t answer, so the download couldn’t be checked.',
    },
    sv: {
      pages: 'Sidor', all_pages: 'Alla sidor', on_page: 'På den här sidan', print: 'Skriv ut sidan', pager: 'Föregående och nästa sida',
      search: 'Sök i sidorna', search_key: 'Tryck / för att söka', clear: 'Rensa', results: '{n} träffar', results_1: '1 träff', no_results: 'Inga träffar på ”{q}”.', closest: 'Inget avsnitt har hela ”{q}”. Närmast:', first_n: 'De första {n} av {all} träffar',
      loading: 'Laddar…', retry: 'Försök igen', load_err: 'Dokumentationen kunde inte laddas. Lightshaders kanske startar om, eller så är anslutningen nere.',
      missing: 'Sidan är inte skriven än.', only_en: 'Sidan är inte översatt än och visas därför på engelska.', unknown: 'Det finns ingen sida som heter ”{id}”.', to_start: 'Till första sidan',
      next: 'Nästa', prev: 'Föregående', link_to: 'Länk till ”{name}”', note: 'Obs', warning: 'Varning',
      copy: 'Kopiera', copied: 'Kopierat', copy_err: 'Kunde inte kopiera: markera texten i stället', open_img: 'Öppna bilden: {alt}', img_missing: 'Bilden saknas: {alt}', close: 'Stäng', img_size: 'Full storlek', img_fit: 'Anpassa till fönstret',
      n_filter: 'Filtrera noderna', n_count: '{n} noder', n_count_1: '1 nod', n_none: 'Ingen nod matchar ”{q}”.', n_err: 'Listan med noder kunde inte laddas.',
      n_name: 'Namn', n_kind: 'Slag', n_type: 'Typ', n_default: 'Standard', n_range: 'Gränser eller val', k_in: 'Ingång', k_both: 'Ingång och inställning', k_set: 'Inställning', k_out: 'Utgång',
      n_key: 'Tangent i editorn: {k}', n_state: 'Sparar värden mellan bildrutor', n_pins: 'Visar {min} till {max} ingångar, ändras med + och − på noden', auto: 'automatiskt: {v}', empty: 'tomt', yes: 'på', no: 'av', default_code: 'koden nedan', from_to: '{a} till {b}',
      c_addr: 'Adress', c_code: 'Claude Code', c_code_text: 'Kör det här en gång i en terminal:', c_desk: 'Claudes skrivbordsapp', c_desk_text: 'Ladda ner tillägget och öppna filen med Claudes skrivbordsapp. Adressen är redan ifylld.', c_get: 'Ladda ner tillägget',
      c_phone: 'Claude på en telefon kan inte ansluta till Lightshaders. Det fungerar med Claude Code eller Claudes skrivbordsapp, på en dator på samma nätverk som Lightshaders.', c_page: 'Öppna sidan på datorn', c_phone_get: 'Tillägget laddas ner från den här sidan på datorn.',
      c_net: 'Anslutningen fungerar från en dator på samma nätverk som Lightshaders.',
      c_remote: 'Sidan är öppnad över internet, och därifrån kan Claude inte ansluta till Lightshaders. Här visas i stället adressen på Lightshaders eget nätverk. Den fungerar från en dator på det nätverket.',
      c_remote_none: 'Sidan är öppnad över internet, och därifrån kan Claude inte ansluta till Lightshaders. Öppna den på en dator på samma nätverk som Lightshaders, så ser du hur man gör.',
      c_remote_get: 'Tillägget kan bara laddas ner på det nätverket. Öppna sidan där:',
      c_local: 'Sidan är öppnad med en adress som bara fungerar på den här datorn. Här visas i stället den som fungerar för andra på nätverket.',
      c_local_none: 'Sidan är öppnad med en adress som bara fungerar på den här datorn.',
      c_old: 'Den här Lightshaders-servern har inte Claude-anslutningen än. Kommandot fungerar, och nedladdningen visas här, när Lightshaders har startats om.',
      c_check: 'Kontrollerar nedladdningen…', c_fail: 'Lightshaders svarade inte, så nedladdningen kunde inte kontrolleras.',
    },
  };

  let host = null;
  const D = { on: false, built: false, route: null, index: null, pages: [], schema: null, texts: new Map(), seq: 0, busy: false, focus: false, shown: null, settle: null, reveal: null };
  const lang = () => (host && host.lang() === 'sv' ? 'sv' : 'en');
  const t = (k, v) => String(STR[lang()][k]).replace(/\{(\w+)\}/g, (m, n) => (v && n in v ? v[n] : m));
  const count = (k, n) => t(n === 1 ? k + '_1' : k, { n });
  const $ = (id) => document.getElementById(id);
  const tr = (o) => (o && (o[lang()] || o.en)) || '';

  function el(tag, props, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    }
    n.append(...kids.filter((x) => x !== null && x !== undefined));
    return n;
  }
  function icon(id) {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    s.setAttribute('class', 'ic');
    s.setAttribute('aria-hidden', 'true');
    u.setAttribute('href', '#' + id);
    s.append(u);
    return s;
  }

  // ================================================================ loading
  async function get(path, json) {
    const r = await fetch(path, { cache: 'no-cache' });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(String(r.status));
    return json ? r.json() : r.text();
  }
  async function loadIndex() {
    if (D.index) return;
    const x = await get('docs/index.json', true);
    if (!x) throw new Error('404');
    D.pages = x.sections.flatMap((s) => s.pages.map((p) => ({ ...p, section: s })));
    D.index = x.sections;
  }
  function text(lg, id) {                                   // -> Promise of the page's blocks, null if it doesn't exist
    const key = lg + '/' + id;
    if (!D.texts.has(key)) {
      D.texts.set(key, get('docs/' + key + '.md').then((md) => { if (md !== null) return parse(md); D.texts.delete(key); return null; }).catch((e) => { D.texts.delete(key); throw e; }));
    }
    return D.texts.get(key);
  }
  async function load(lg, id) {                             // -> {blocks, ids, lang}: the ids are the English page's
    const [en, own] = await Promise.all([text('en', id), lg === 'en' ? null : text(lg, id)]);
    const bl = own || en;
    if (!bl) return null;
    const base = en ? headingIds(en) : [];
    return { blocks: bl, ids: headingIds(bl).map((x, i) => base[i] || x), lang: own ? lg : 'en' };
  }
  async function schema() {
    if (!D.schema) D.schema = await get('/api/nodes', true);
    return D.schema;
  }

  // ================================================================ blocks -> DOM
  function inl(kids) {
    return kids.map((k) => {
      if (k.t === 'code') return el('code', {}, ...(k.text.match(/[^/]+\/?|\//g) || []).flatMap((x, i) => (i ? [el('wbr'), x] : [x])));      // a long address breaks after a /
      if (k.t === 'b') return el('strong', {}, ...inl(k.kids));
      if (k.t === 'a') return el('a', k.kind === 'web' ? { href: k.href, target: '_blank', rel: 'noopener noreferrer' } : { href: k.href }, ...inl(k.kids));
      return document.createTextNode(k.text);
    });
  }
  function codeBox(code, label) {
    const say = el('span', { text: t('copy') }), first = code.slice(0, code.search(/$/m));       // Copy covers the end of the first line only
    let timer = 0;
    const btn = el('button', { type: 'button', class: 'btn btn-small docs-copy', 'aria-label': label ? t('copy') + ': ' + label : null, onclick: async () => {
      say.textContent = t(await copy(code) ? 'copied' : 'copy_err');
      host.announce(say.textContent);
      clearTimeout(timer);
      timer = setTimeout(() => { say.textContent = t('copy'); }, 2500);
    } }, say);
    return el('div', { class: 'docs-code' }, el('pre', { tabindex: '0' }, el('code', {}, first, el('span', { class: 'docs-room' }), code.slice(first.length))), btn);
  }
  async function copy(s) {
    try { if (navigator.clipboard) { await navigator.clipboard.writeText(s); return true; } } catch { /* the old way below */ }
    const was = document.activeElement;                     // over plain http (the address on the network) there is no clipboard API
    const ta = el('textarea', { class: 'sr-only', 'aria-hidden': 'true', tabindex: '-1' });
    ta.value = s;
    document.body.append(ta);
    ta.focus({ preventScroll: true });
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* not allowed */ }
    ta.remove();
    if (was && was.focus) was.focus({ preventScroll: true });
    return ok;
  }
  function table(head, rows, cls) {
    return el('div', { class: 'docs-table' + (cls ? ' ' + cls : '') }, el('table', {},
      el('thead', {}, el('tr', {}, ...head.map((c) => el('th', { scope: 'col' }, ...c)))),
      el('tbody', {}, ...rows.map((r) => el('tr', {}, ...r.map((c) => el('td', {}, ...c)))))));
  }
  const headLink = (page, id, name) => el('a', { class: 'docs-anchor', href: '#docs/' + page + '/' + id, 'aria-label': t('link_to', { name }), text: '#' });
  function block(b, ctx) {
    switch (b.t) {
      case 'h': {
        const id = ctx.ids[ctx.n++], name = plain(b.kids);
        ctx.toc.push({ id, name, level: b.level });
        return el(b.level === 2 ? 'h4' : 'h5', { id: 'doc-' + id, class: 'docs-h' + b.level, tabindex: '-1', 'data-anchor': id }, ...inl(b.kids), ' ', headLink(ctx.page, id, name));
      }
      case 'p': return el('p', {}, ...inl(b.kids));
      case 'code': return codeBox(b.text);
      case 'img': return picture(b);
      case 'box': return el('div', { class: 'docs-box docs-' + b.kind, role: 'note' }, el('p', { class: 'docs-box-label', text: t(b.kind) }), ...b.blocks.map((x) => block(x, ctx)));
      case 'list': return el(b.ordered ? 'ol' : 'ul', b.ordered && b.start !== 1 ? { start: b.start } : {},
        ...b.items.map((it) => el('li', {}, ...it.flatMap((x, i) => (!i && x.t === 'p' ? inl(x.kids) : [block(x, ctx)])))));
      case 'table': return table(b.head.map(inl), b.rows.map((r) => b.head.map((_, i) => inl(r[i] || []))));
      case 'gen': return b.name === 'nodes' ? nodeRef(ctx) : el('div', { class: 'docs-connect', 'data-connect': true });
      default: return el('p', { class: 'docs-raw', text: b.text });
    }
  }
  function picture(b) {
    const src = 'docs/img/' + b.src;
    const btn = el('button', { type: 'button', class: 'docs-img', 'aria-label': t('open_img', { alt: b.alt }), onclick: () => openImage(src, b.alt) });
    btn.append(el('img', { src, alt: b.alt, onerror: () => btn.replaceWith(el('p', { class: 'docs-raw', text: t('img_missing', { alt: b.alt }) })) }));
    return btn;
  }
  function openImage(src, alt) {
    const img = el('img', { src, alt });
    const zoom = () => { size.textContent = t(dlg.classList.toggle('is-full') ? 'img_fit' : 'img_size'); };
    const size = el('button', { type: 'button', class: 'btn btn-ghost btn-small', text: t('img_size'), onclick: zoom });
    const box = el('div', { class: 'docs-zoom', tabindex: '0', onclick: (e) => { if (e.target === box || size.hidden) dlg.close(); else zoom(); } }, img);
    const dlg = el('dialog', { class: 'docs-dialog', 'aria-label': alt, onclose: () => dlg.remove() },
      el('div', { class: 'docs-dialog-bar' }, el('p', { text: alt }), size,
        el('button', { type: 'button', class: 'icon-only', 'aria-label': t('close'), title: t('close'), onclick: () => dlg.close() }, icon('i-close'))), box);
    document.body.append(dlg);
    dlg.showModal();
    const fits = () => { size.hidden = img.naturalWidth <= box.clientWidth && img.naturalHeight <= box.clientHeight; };       // nothing more to see
    if (img.complete) fits(); else img.addEventListener('load', fits);
  }

  // ================================================================ {{nodes}}
  const num = (v) => String(Math.round(v * 1e4) / 1e4);
  function value(v, type) {
    if (v === null || v === undefined) return '–';
    if (v === '') return t('empty');
    if (typeof v === 'boolean') return t(v ? 'yes' : 'no');
    if (type === 'code') return t('default_code');
    if (Array.isArray(v)) return v.map(num).join(', ');
    return typeof v === 'number' ? num(v) : String(v);
  }
  function range(p) {
    if (!p) return '';
    if (p.options) return p.options.join(', ');
    const a = p.min, b = p.max;
    if (a !== undefined && b !== undefined) return t('from_to', { a: num(a), b: num(b) });
    return a !== undefined ? '≥ ' + num(a) : b !== undefined ? '≤ ' + num(b) : '';
  }
  // one row per pin and setting; an input with a setting of the same name uses it while nothing is connected
  function nodeRows(n) {
    const set = new Map(n.params.filter((p) => !p.hidden).map((p) => [p.name, p]));
    const rows = n.inputs.map((x) => {
      const p = set.get(x.name);
      set.delete(x.name);
      const auto = x.auto || (x.default === 'coords' ? x.default : '');     // what it reads while nothing is connected
      return [x.name, t(p ? 'k_both' : 'k_in'), x.type, auto ? t('auto', { v: auto }) : value(p ? p.default : x.default, x.type), range(p)];
    });
    for (const p of set.values()) rows.push([p.name, t('k_set'), p.type, value(p.default, p.type), range(p)]);
    for (const o of n.outputs) rows.push([o.name, t('k_out'), o.type, '', '']);
    return rows;
  }
  function nodeRef(ctx) {
    const s = D.schema;
    if (!s) return el('p', { class: 'docs-raw', text: t('n_err') });
    const type = (name) => {
      const dot = el('span', { class: 'docs-dot', 'aria-hidden': 'true' }), c = s.types[name];
      if (c && /^#[0-9a-f]{6}$/i.test(c.color)) dot.style.background = c.color;
      return [el('span', { class: 'docs-type' }, dot, name)];
    };
    const all = [], groups = [];
    for (const c of new Set([...s.categories, ...s.nodes.map((n) => n.category)])) {
      const list = s.nodes.filter((n) => n.category === c), id = 'category-' + slug(c);
      if (!list.length) continue;
      ctx.toc.push({ id, name: c, level: 2 });
      const sec = el('section', { class: 'docs-cat' }, el('h4', { id: 'doc-' + id, class: 'docs-h2', tabindex: '-1', 'data-anchor': id, lang: 'en' }, c, ' ', headLink(ctx.page, id, c)));
      for (const n of list) {
        const code = n.params.find((p) => p.type === 'code');
        const more = [n.hotkey && t('n_key', { k: n.hotkey.toUpperCase() }), n.variadic && t('n_pins', n.variadic), n.stateful && t('n_state')].filter(Boolean).join(' · ');
        const art = el('article', { class: 'docs-node', id: 'doc-' + n.type, tabindex: '-1', 'data-anchor': n.type, 'aria-label': n.title },
          el('h5', { class: 'docs-node-title', lang: 'en' }, n.title, ' ', el('code', { text: n.type }), ' ', headLink(ctx.page, n.type, n.title)),
          el('p', { lang: 'en' }, ...n.description.split('`').map((x, i) => (i % 2 ? el('code', { text: x }) : x))), more ? el('p', { class: 'docs-node-more', text: more }) : null,
          table(['n_name', 'n_kind', 'n_type', 'n_default', 'n_range'].map((k) => [t(k)]),
            nodeRows(n).map((r) => [[el('code', { text: r[0] })], [r[1]], type(r[2]), [r[3]], [r[4]]]), 'docs-pins'),
          code ? codeBox(code.default.trimEnd(), n.title) : null);
        sec.append(art);
        all.push({ art, find: fold([n.title, n.type, n.category, ...n.keywords, n.description, ...n.inputs.map((x) => x.name), ...n.params.map((x) => x.name)].join(' ')) });
      }
      groups.push(sec);
    }
    const out = el('p', { class: 'docs-count', role: 'status', text: count('n_count', all.length) });
    const box = el('input', { type: 'search', id: 'docsNodeFilter', placeholder: t('n_filter'), 'aria-label': t('n_filter'), autocomplete: 'off', spellcheck: 'false', oninput: () => { run(); toFirst(); } });
    function run() {
      const q = fold(box.value).split(/\s+/).filter(Boolean);
      let n = 0;
      for (const x of all) { x.art.hidden = !q.every((w) => x.find.includes(w)); if (!x.art.hidden) n++; }
      for (const g of groups) g.hidden = !g.querySelector('.docs-node:not([hidden])');
      out.textContent = n ? count('n_count', n) : t('n_none', { q: box.value.trim() });
    }
    function toFirst() {                                    // the first match just under the filter, wherever the page was scrolled
      wrap.classList.toggle('is-filtered', !!box.value);    // (tall enough for that with one match too)
      const top = wrap.getBoundingClientRect().top - bar();
      if (top < 0 || top > window.innerHeight / 3) window.scrollTo(0, window.scrollY + top);
    }
    ctx.reveal = () => { box.value = ''; wrap.classList.remove('is-filtered'); run(); };
    const wrap = el('div', { class: 'docs-nodes' }, el('div', { class: 'docs-filter' }, box, out), ...groups);
    return wrap;
  }

  // ================================================================ {{connect}}
  // how the page is open: 'net' (its address works for others here), 'local' (only for this computer) or 'remote'
  function place() {
    if (host.remote()) return 'remote';
    const h = location.hostname.replace(/^\[|\]$/g, '');
    if (h === 'localhost' || h === '::1' || /^127\./.test(h) || h.endsWith('.localhost')) return 'local';
    const ip = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
    if (ip) return +ip[1] === 100 && +ip[2] >= 64 && +ip[2] < 128 ? 'local' : 'net';     // the 100.64 range: a private tunnel
    return h.endsWith('.local') || !h.includes('.') ? 'net' : 'remote';
  }
  let hasExtension = null;                                  // null: not asked yet, undefined: no answer
  async function probe() {                                  // the list of endpoints answers 200 either way: no 404 in the console
    try {
      const r = await fetch('/openapi.json', { cache: 'no-cache' });
      hasExtension = r.ok ? '/room-lights.mcpb' in (await r.json()).paths : undefined;
    } catch { hasExtension = undefined; }
  }
  async function fillConnect() {
    const draw = () => document.querySelectorAll('#docsArticle [data-connect]').forEach((b) => b.replaceChildren(...connect(place())));
    if (!document.querySelector('#docsArticle [data-connect]')) return;
    draw();
    if (place() === 'remote' || hasExtension) return;
    await probe();
    draw();
  }
  function connect(at) {
    const known = at === 'net' ? location.origin : window.Install ? window.Install.address() : null;      // (what others on the network open)
    if (at === 'remote' && !known) return [el('p', { class: 'docs-connect-note', text: t('c_remote_none') })];
    const addr = known || location.origin, phone = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
    const cmd = 'claude mcp add --transport http --scope user room-lights ' + addr + '/mcp';
    let get;
    if (phone) get = [el('p', { text: t('c_phone_get') })];
    else if (at === 'remote') get = [el('p', { text: t('c_remote_get') }), codeBox(addr + '/#docs/' + D.route.page, t('c_desk'))];
    else if (hasExtension) get = [el('p', { text: t('c_desk_text') }), el('a', { class: 'btn docs-get', href: addr + '/room-lights.mcpb', download: 'room-lights.mcpb' }, icon('i-download'), t('c_get'))];
    else get = [el('p', { text: t(hasExtension === null ? 'c_check' : hasExtension === undefined ? 'c_fail' : 'c_old') })];
    const part = (label, ...kids) => el('div', { class: 'docs-connect-part' }, el('p', { class: 'docs-connect-label', text: label }), ...kids);
    return [el('p', { class: 'docs-connect-note', text: t(phone ? 'c_phone' : 'c_' + at + (known ? '' : '_none')) }),
      phone ? part(t('c_page'), codeBox(addr + '/#docs/' + D.route.page, t('c_page'))) : part(t('c_addr'), codeBox(addr, t('c_addr'))),
      part(t('c_code'), el('p', { text: t('c_code_text') }), codeBox(cmd, t('c_code'))), part(t('c_desk'), ...get)];
  }

  // ================================================================ search
  const S = { lang: '', list: null, hits: [], at: -1, loading: null };
  const MAX_HITS = 20;

  function searchIndex() {                                  // -> Promise; every section of every page in this language
    const lg = lang();
    if (S.lang === lg && (S.list || S.loading)) return S.loading;
    S.lang = lg;
    S.list = null;
    const work = (async () => {
      await loadIndex();
      const [pages] = await Promise.all([Promise.all(D.pages.map((p) => load(lg, p.id).catch(() => undefined))), schema().catch(() => null)]);
      if (S.lang !== lg) return;
      S.list = entries(D.pages, pages, lg, D.schema ? D.schema.nodes : []);
      if (pages.includes(undefined)) S.lang = '';           // something didn't load: try again the next time
    })().catch(() => { if (S.lang === lg) S.lang = ''; }).finally(() => { if (S.loading === work) S.loading = null; });
    S.loading = work;
    return work;
  }
  // where the words are in a text: [from, to], the word as typed or another form of it
  function spots(s, ws) {
    const out = [];
    for (const m of fold(s).matchAll(WORD)) {
      const w = ws.filter((x) => m[0].includes(x) && (x.length > 2 || m[0].startsWith(x))).sort((a, b) => b.length - a.length)[0];
      if (w) out.push([m.index + m[0].indexOf(w), m.index + m[0].indexOf(w) + w.length]);
      else if (ws.some((x) => stem(x) === stem(m[0]))) out.push([m.index, m.index + m[0].length]);
    }
    return out;
  }
  function marked(s, ws) {                                  // the text with the words in <mark>
    const out = [];
    let i = 0;
    for (const [a, b] of spots(s, ws)) { out.push(s.slice(i, a), el('mark', { text: s.slice(a, b) })); i = b; }
    return [...out, s.slice(i)].filter(Boolean);
  }
  function snippet(x, ws) {
    const at = (spots(x.body, ws)[0] || [0])[0];
    let a = at < 60 ? 0 : x.body.lastIndexOf(' ', at - 40) + 1;
    if (a && at - a > 90) a = at;
    let b = Math.min(x.body.length, a + 170);
    if (b < x.body.length) { const k = x.body.lastIndexOf(' ', b); if (k > a + 80) b = k; }
    return [a ? '… ' : '', ...marked(x.body.slice(a, b), ws), b < x.body.length ? ' …' : ''];
  }
  async function runSearch() {
    const q = $('docsSearch').value, ws = terms(q);
    $('docsClear').hidden = !q;
    if (!ws.length) { closeSearch(); return; }
    if (!S.list) {
      hits([], t('loading'));
      await searchIndex();
      if ($('docsSearch').value !== q || $('docsPop').hidden) return;
    }
    if (!S.list) { hits([], t('load_err')); return; }
    const { hits: found, all } = search(S.list, q), n = Math.min(found.length, all ? MAX_HITS : 8);
    const option = (tag, props, ...kids) => el(tag, { class: 'docs-hit', role: 'option', tabindex: '-1', 'aria-selected': 'false', ...props }, ...kids);
    if (!n) {
      const help = D.pages.find((p) => p.id === 'troubleshooting');
      hits([...(help ? [option('a', { href: '#docs/' + help.id }, el('span', { class: 'docs-hit-head', text: tr(help.title) }), el('span', { class: 'docs-hit-text', text: tr(help.summary) }))] : []),
        option('button', { type: 'button', onclick: listPages }, el('span', { class: 'docs-hit-head', text: t('all_pages') }))], t('no_results', { q: q.trim() }));
      return;
    }
    hits(found.slice(0, n).map((x) => option('a', { href: '#docs/' + x.page.id + (x.id ? '/' + x.id : '') },
      el('span', { class: 'docs-hit-page', text: tr(x.id ? x.page.title : x.page.section.title) }),
      el('span', { class: 'docs-hit-head' }, ...marked(x.head || tr(x.page.title), ws)),
      el('span', { class: 'docs-hit-text' }, ...snippet(x, ws)))),
    !all ? t('closest', { q: q.trim() }) : found.length > n ? t('first_n', { n, all: found.length }) : count('results', n));
  }
  function listPages() {                                    // from an empty search to the list of pages
    closeSearch();
    showPages(true);
    const a = $('docsPages').querySelector('a');
    if (a) a.focus();
  }
  function hits(list, status) {
    list.forEach((a, i) => { a.id = 'docsHit' + i; });
    S.hits = list;
    S.at = -1;
    $('docsHits').replaceChildren(...list);
    $('docsHits').scrollTop = 0;
    $('docsHitStatus').textContent = status;
    $('docsPop').hidden = false;
    $('docsSearch').setAttribute('aria-expanded', 'true');
    pick(list.length ? 0 : -1);
  }
  function pick(i) {
    if (S.hits[S.at]) S.hits[S.at].setAttribute('aria-selected', 'false');
    S.at = i;
    const a = S.hits[i], box = $('docsHits');
    if (!a) { $('docsSearch').removeAttribute('aria-activedescendant'); return; }
    a.setAttribute('aria-selected', 'true');
    $('docsSearch').setAttribute('aria-activedescendant', a.id);
    inView(box, a, 0);                                      // (scrollIntoView would move the page too)
  }
  function inView(box, n, more) {                           // scrolls only the box
    const b = box.getBoundingClientRect(), c = n.getBoundingClientRect();
    if (c.bottom > b.bottom) box.scrollTop += c.bottom - b.bottom + more; else if (c.top < b.top) box.scrollTop -= b.top - c.top + more;
  }
  function closeSearch() {
    $('docsPop').hidden = true;
    $('docsSearch').setAttribute('aria-expanded', 'false');
    $('docsSearch').removeAttribute('aria-activedescendant');
  }
  function searchKey(e) {
    const open = !$('docsPop').hidden, n = S.hits.length;
    if (e.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (open) closeSearch(); else if (e.target.value) { e.target.value = ''; runSearch(); } else e.target.blur();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) runSearch(); else if (n) pick((S.at + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (open && S.hits[S.at]) S.hits[S.at].click(); else runSearch();
    }
  }

  // ================================================================ the tab
  function build() {
    const root = $('docsRoot');
    if (D.built || !root) return;
    D.built = true;
    root.append(
      el('div', { class: 'docs-side' },
        el('div', { class: 'docs-search', role: 'search', onfocusout: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) closeSearch(); } },
          icon('i-search'),
          el('input', { type: 'search', id: 'docsSearch', role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': 'docsHits', autocomplete: 'off', spellcheck: 'false',
            oninput: () => runSearch(), onfocus: (e) => { searchIndex(); if (e.target.value) runSearch(); }, onkeydown: searchKey }),
          el('button', { type: 'button', class: 'docs-clear', id: 'docsClear', hidden: true, onclick: () => { $('docsSearch').value = ''; runSearch(); $('docsSearch').focus(); } }, icon('i-close')),
          el('div', { class: 'docs-pop', id: 'docsPop', hidden: true, onmousedown: (e) => { if (!e.target.closest('a')) e.preventDefault(); } },
            el('p', { class: 'docs-hit-status', id: 'docsHitStatus', role: 'status' }), el('div', { class: 'docs-hits', id: 'docsHits', role: 'listbox' }))),
        el('button', { type: 'button', class: 'btn btn-ghost docs-pages-btn', id: 'docsPagesBtn', 'aria-expanded': 'false', 'aria-controls': 'docsPages', onclick: () => showPages(!$('docsPages').classList.contains('is-open')) }),
        el('nav', { class: 'docs-pages', id: 'docsPages' })),
      el('div', { class: 'docs-article', id: 'docsArticle' }),
      el('nav', { class: 'docs-toc', id: 'docsToc' }));
    root.addEventListener('click', (e) => {
      const a = e.target.closest('a[href^="#docs"]');
      if (!a || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      save();
      closeSearch();
      showPages(false);
      if (a.hash === location.hash) { e.preventDefault(); reach(D.route.head, true); } else D.focus = true;
    });
    $('docsPrint').addEventListener('click', () => window.print());
    const tab = document.querySelector('.nav-link[data-route="docs"]');       // Docs while in Docs: the top of the first page
    if (tab) tab.addEventListener('click', () => { if (D.on) { save(); if (location.hash === '#docs') reach(''); } });
    document.addEventListener('pointerdown', (e) => { if (!e.target.closest || !e.target.closest('.docs-side')) showPages(false); });
    root.querySelector('.docs-side').addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || !bar() || !$('docsPages').classList.contains('is-open')) return;
      showPages(false);
      $('docsPagesBtn').focus();
    });
    window.addEventListener('popstate', () => clearTimeout(saveTimer));
    for (const ev of ['wheel', 'touchstart', 'pointerdown', 'keydown']) window.addEventListener(ev, () => { D.settle = null; }, { passive: true, capture: true });
    document.addEventListener('keydown', (e) => {
      if (!D.on || e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || document.querySelector('dialog[open]')) return;
      if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return;
      e.preventDefault();
      $('docsSearch').focus();
      $('docsSearch').select();
    });
    labels();
  }
  function labels() {
    const s = $('docsSearch');
    s.placeholder = t('search');
    s.setAttribute('aria-label', t('search'));
    s.title = t('search_key');
    $('docsHits').setAttribute('aria-label', t('search'));
    $('docsClear').setAttribute('aria-label', t('clear'));
    $('docsPagesBtn').textContent = t('all_pages');
    $('docsPages').setAttribute('aria-label', t('pages'));
    $('docsToc').setAttribute('aria-label', t('on_page'));
    $('docsPrint').textContent = t('print');
  }
  function showPages(open) {
    $('docsPages').classList.toggle('is-open', open);
    $('docsPagesBtn').setAttribute('aria-expanded', String(open));
  }
  function pageList() {
    const box = $('docsPages'), was = box.scrollTop;
    box.replaceChildren(...D.index.map((s) => el('div', { class: 'docs-sec' }, el('p', { class: 'docs-sec-title', text: tr(s.title) }),
      el('ul', {}, ...s.pages.map((p) => el('li', {}, el('a', { href: '#docs/' + p.id, 'aria-current': D.route.page === p.id ? 'page' : null, text: tr(p.title) })))))));
    box.scrollTop = was;
    const cur = box.querySelector('[aria-current]');
    if (cur) inView(box, cur, 40);
  }
  const tocList = (toc) => el('ul', {}, ...toc.map((h) => el('li', { class: 'docs-toc-' + h.level }, el('a', { href: '#docs/' + D.route.page + '/' + h.id, 'data-toc': h.id, text: h.name }))));
  function message(say, btn, run) {
    $('docsToc').replaceChildren();
    $('docsArticle').replaceChildren(el('div', { class: 'docs-msg', role: 'status' }, el('p', { text: say }), btn ? el('button', { type: 'button', class: 'btn btn-ghost', text: btn, onclick: run }) : null));
  }

  // how: {y} back to this scroll position, {keep} the same place in the text (a new language), {focus}; else to the heading or the top
  async function show(how) {
    const seq = ++D.seq, r = D.route, lg = lang();
    D.busy = true;
    D.settle = null;
    if (!$('docsArticle').firstChild) message(t('loading'));
    let d = null;
    try {
      await loadIndex();
      if (seq !== D.seq) return;
      if (!r.page) r.page = D.pages[0].id;
      r.meta = D.pages.find((p) => p.id === r.page);
      pageList();
      if (r.meta) {
        d = await load(lg, r.page);
        if (d && generates(d, 'nodes')) await schema().catch(() => null);
      }
    } catch {
      if (seq !== D.seq) return;
      D.busy = false;
      D.shown = null;
      message(t('load_err'), t('retry'), () => show(how));
      return;
    }
    if (seq !== D.seq) return;
    const spot = how.keep ? where() : null;
    D.shown = d ? r.page : null;
    D.shownLang = lg;
    if (r.meta) article(r, d, lg); else message(t('unknown', { id: r.page }), t('to_start'), () => { location.hash = '#docs'; });
    fillConnect();
    host.titled();
    arrive(() => { if (spot) back(spot); else if (typeof how.y === 'number') window.scrollTo(0, how.y); else reach(r.head); }, how.focus);
  }
  function arrive(go, focus) {
    const seq = D.seq;
    D.busy = true;
    go();
    if (focus) focusAt(D.route.head);
    D.settle = go;                                          // images change the height as they load: go there again, until someone scrolls
    for (const x of $('docsArticle').querySelectorAll('img')) if (!x.complete) for (const ev of ['load', 'error']) x.addEventListener(ev, () => { if (D.settle === go) go(); });
    D.y = window.scrollY;
    requestAnimationFrame(() => {                           // after the browser's own try at restoring the scroll position
      if (seq !== D.seq) return;
      if (D.settle === go) go();
      D.busy = false;
      D.y = window.scrollY;
      fit();
      spy();
    });
  }
  function article(r, d, lg) {
    const at = D.pages.indexOf(r.meta), ctx = { page: r.page, ids: d ? d.ids : [], n: 0, toc: [], reveal: null };
    const body = el('div', { class: 'docs-text', lang: d && d.lang !== lg ? d.lang : null }, ...(d ? d.blocks.map((b) => block(b, ctx)) : [el('p', { class: 'docs-missing', text: t('missing') })]));
    D.reveal = ctx.reveal;
    const side = (p, key) => (p ? el('a', { class: 'docs-' + key, href: '#docs/' + p.id }, el('span', { text: t(key) }), el('strong', { text: tr(p.title) })) : el('span'));
    const toc = ctx.toc.length > 1;
    $('docsArticle').replaceChildren(
      el('header', { class: 'docs-head' }, el('p', { class: 'eyebrow', text: tr(r.meta.section.title) }), el('h3', { class: 'docs-title', id: 'docsTitle', tabindex: '-1', text: tr(r.meta.title) }), el('p', { class: 'docs-lead', text: tr(r.meta.summary) })),
      ...(d && d.lang !== lg ? [el('p', { class: 'docs-missing', text: t('only_en') })] : []),
      ...(toc ? [el('details', { class: 'docs-toc-in' }, el('summary', { text: t('on_page') }), tocList(ctx.toc))] : []),
      body, el('nav', { class: 'docs-pager', 'aria-label': t('pager') }, side(D.pages[at - 1], 'prev'), side(D.pages[at + 1], 'next')));
    $('docsToc').replaceChildren(...(toc ? [el('p', { class: 'docs-sec-title', text: t('on_page') }), tocList(ctx.toc)] : []));
  }

  // ---------------------------------------------------------------- places in the page
  const target = (id) => (id ? document.getElementById('doc-' + id) : null);
  const bar = () => ($('docsPagesBtn').offsetParent ? document.querySelector('.docs-side').offsetHeight : 0);    // one column: search and All pages stay at the top
  function gap(n) {                                         // above a heading; a node's own line goes under the filter's
    const f = n.closest('.docs-nodes') && $('docsNodeFilter').parentNode.offsetHeight;
    return bar() + (!f ? 24 : n.matches('.docs-node') ? f - 1 : f + 17);
  }
  function reach(id, focus) {                               // to a heading or node, or to the top
    const n = target(id);
    if (n && n.closest('[hidden]') && D.reveal) D.reveal();  // filtered away
    window.scrollTo(0, n ? window.scrollY + n.getBoundingClientRect().top - gap(n) : 0);
    if (focus) focusAt(id);
  }
  function focusAt(id) { const n = target(id) || $('docsTitle'); if (n) n.focus({ preventScroll: true }); }
  const anchors = () => [...$('docsArticle').querySelectorAll('[data-anchor]')].filter((n) => n.offsetParent);
  function where() {                                        // the heading being read, and how far into its section
    const list = anchors(), tops = list.map((n) => n.getBoundingClientRect().top);
    let i = -1;
    while (i + 1 < tops.length && tops[i + 1] <= gap(list[i + 1]) + 36) i++;
    if (i < 0) return { y: window.scrollY };
    const end = i + 1 < tops.length ? tops[i + 1] : $('docsArticle').getBoundingClientRect().bottom;
    return { id: list[i].dataset.anchor, part: (gap(list[i]) - tops[i]) / Math.max(1, end - tops[i]) };
  }
  function back(spot) {
    const list = anchors(), i = list.findIndex((n) => n.dataset.anchor === spot.id);
    if (i < 0) { window.scrollTo(0, spot.y || 0); return; }
    const top = list[i].getBoundingClientRect().top, end = i + 1 < list.length ? list[i + 1].getBoundingClientRect().top : $('docsArticle').getBoundingClientRect().bottom;
    window.scrollTo(0, window.scrollY + top - gap(list[i]) + Math.max(0, spot.part) * (end - top));
  }
  function fit() {                                          // the list of pages ends above the window's edge (a phone: the tab bar), also before the page is scrolled
    if (!D.built) return;
    const s = document.querySelector('.docs-side'), nav = document.querySelector('.sidebar .nav');
    const low = window.innerWidth < 900 && nav.offsetParent ? nav.getBoundingClientRect().top - 12 : window.innerHeight - 24;
    const h = bar() ? '' : Math.max(120, Math.round(low - s.getBoundingClientRect().top)) + 'px';
    if (s.style.maxHeight !== h) s.style.maxHeight = h;
  }
  function spy() {                                          // the contents list follows the text
    const box = $('docsToc');
    if (!D.on || !box.offsetParent) return;
    const links = [...box.querySelectorAll('[data-toc]')];
    let cur = null;
    for (const a of links) { const n = target(a.dataset.toc); if (n && n.offsetParent && n.getBoundingClientRect().top <= 90) cur = a; }
    if (window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) {
      const want = links.find((a) => a.dataset.toc === D.route.head);        // the last sections can be too short to reach the top
      if (want && links.indexOf(want) > links.indexOf(cur)) cur = want;
    }
    for (const a of links) if (a === cur) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
    if (cur) inView(box, cur, 40);
  }
  // the scroll position is kept in the history entry, so Back, Forward and reload return to it
  let saveTimer = 0, spyFrame = 0, outside = {};            // outside: where the last other tab was scrolled, to come back to
  function save() {
    clearTimeout(saveTimer);
    if (D.on && !D.busy && /^#\/?docs/.test(location.hash)) history.replaceState({ ...history.state, docsY: Math.round(window.scrollY) }, '');
  }
  function onScroll() {
    if (!D.on) outside = { hash: location.hash, y: window.scrollY };
    if (!D.on) return;
    D.y = window.scrollY;
    fit();
    if (D.busy) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 150);
    if (!spyFrame) spyFrame = requestAnimationFrame(() => { spyFrame = 0; spy(); });
  }

  const last = {                                            // the page last read, for coming back from another tab (or after a reload there)
    get() { try { return JSON.parse(sessionStorage.getItem('roomlights.docs')); } catch { return null; } },
    set(x) { try { sessionStorage.setItem('roomlights.docs', JSON.stringify(x)); } catch { /* not kept */ } },
  };

  // ---------------------------------------------------------------- for app.js
  function setVisible(on, sub) {
    clearTimeout(saveTimer);
    if (!on) {
      if (D.on) { if (!D.busy && D.route.meta) last.set({ sub: D.route.page + (D.route.head ? '/' + D.route.head : ''), y: D.y, lang: lang() }); D.on = D.busy = D.focus = false; D.seq++; D.settle = null; closeSearch(); window.scrollTo(0, outside.hash === location.hash ? outside.y : 0); }
      return;
    }
    build();
    if (!D.built) return;
    const fresh = !D.on, focus = D.focus && !fresh;
    let y = history.state ? history.state.docsY : null;
    D.focus = false;
    if (!fresh && D.route && D.route.sub === sub) return;    // the same place: app.js routes again after a language change
    closeSearch();
    showPages(false);
    const was = fresh && !sub && typeof y !== 'number' ? last.get() : null;
    if (was && /^[a-z][a-z0-9/_-]*$/.test(was.sub)) {        // the Docs tab, from another tab
      sub = was.sub;
      y = was.lang === lang() && typeof was.y === 'number' ? was.y : null;
      history.replaceState(y === null ? null : { docsY: y }, '', '#docs/' + sub);
    }
    D.on = true;
    const [page, ...rest] = String(sub || '').split('/'), head = rest.join('/');
    D.route = { page, head, sub };
    const id = page || (D.pages[0] && D.pages[0].id), meta = D.pages.find((p) => p.id === id);
    if (meta && D.shown === id && D.shownLang === lang()) {  // this page is already here: another heading, or back from another tab
      Object.assign(D.route, { page: id, meta });
      D.seq++;
      if (fresh) { pageList(); fillConnect(); host.titled(); }
      arrive(() => { if (typeof y === 'number') window.scrollTo(0, y); else reach(head); }, focus);
      return;
    }
    show({ y, focus });
  }
  function setLang() {
    if (!D.built) return;
    labels();
    closeSearch();
    S.list = null;
    S.lang = '';
    if (D.on) show({ keep: true });
  }
  let drawnFor = null;
  function onState() {
    const now = host.remote() + ' ' + (window.Install ? window.Install.address() : '');
    if (!D.on || drawnFor === now) return;
    drawnFor = now;
    fillConnect();
  }

  window.Docs = {
    init(h) { host = h; window.addEventListener('scroll', onScroll, { passive: true }); window.addEventListener('resize', () => { if (D.on) fit(); }); }, setVisible, setLang, onState,
    title: () => (D.on && D.route && D.route.meta ? tr(D.route.meta.title) : ''),
  };
})();
