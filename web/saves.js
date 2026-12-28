/* Lightshaders – saves that don't overwrite someone else's (phase 14c; docs/assistant.md has the server's side).

   Setup › Groups, Inputs › Controls and the Timeline each hold a draft of a list that others can save too: a colleague in
   another browser, or the assistant. Each keeps the "rev" it read and sends it with its save. (Setup › Off limits too: there the "rev" is the areas as they were.)

   Saves.put(o) -> Promise<{data} | {theirs, rev, asked} | {kept: true}>, or the save's own error
     o.send(rev) -> Promise<answer>   the PUT; rev is null with a server that has none (it saves as before)
     o.rev, o.now(answer) -> what the 409 says is there now (null: nothing readable), o.same(theirs) -> bool, o.what
     a list of things with ids also gives o.base (what the draft began from), o.list (the draft, as it is sent) and o.norm(theirs)
       -> the same form; then send(rev, list) gets the list to send
   A 409 for a list: what only one side changed is kept from both, without a question ({data, merged: true}). When both changed the
   same thing, or for a show, the person is asked: save mine, take the saved version, or keep editing (then the draft and its old
   rev stay, so the next save asks again). If theirs is the same as mine, nobody is asked.
   Saves.merge(base, mine, theirs) -> {list, both: [names of what both changed; the list has mine]}
   Saves.news(o) -> 'same' | 'mine' | 'take' | 'stale'   what a page does when the list was saved somewhere:
     o.rev / o.now: the rev it holds and the one there now; o.equal: what is there equals what it loaded; o.agrees: ... equals its
     draft; o.dirty. 'mine': only the rev moved (the page's own save, a Learn): take the rev. */
(function (root, factory) {
  'use strict';
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.Saves = api; if (root.Tips) root.Tips.add('saves', api.strings); }      // (hover help)
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  const STR = {
    en: {
      title_groups: 'The groups were changed while you edited them', title_controls: 'The controls were changed while you edited them',
      title_show: 'This show was changed while you edited it', title_areas: 'The areas were changed while you edited them',
      text: 'Someone else, or the assistant, saved a newer version after you opened this page. “Save mine” replaces it with yours. “Use theirs” drops your unsaved changes.',
      text_both: 'You and someone else, or the assistant, both changed: {names}. “Save mine” keeps your version of that, and everything else from both. “Use theirs” drops all your unsaved changes.',
      keep: 'Keep editing', theirs: 'Use theirs', mine: 'Save mine',
      note: 'A newer version was saved somewhere else. When you save, you choose which one to keep.',
      note_list: 'Someone else, or the assistant, saved changes here meanwhile. Saving keeps both, and asks if you changed the same thing.',
      merged: 'Saved, together with what was changed somewhere else meanwhile.',
      kept: 'someone else saved a newer version meanwhile. Your changes are still here.',
      took: 'Now showing the newer version, saved somewhere else.',
    },
    sv: {
      title_groups: 'Grupperna ändrades medan du redigerade dem', title_controls: 'Kontrollerna ändrades medan du redigerade dem',
      title_show: 'Showen ändrades medan du redigerade den', title_areas: 'Områdena ändrades medan du redigerade dem',
      text: 'Någon annan, eller assistenten, sparade en nyare version efter att du öppnade sidan. ”Spara min” ersätter den med din. ”Använd deras” tar bort dina osparade ändringar.',
      text_both: 'Både du och någon annan, eller assistenten, har ändrat: {names}. ”Spara min” behåller din version av det, och allt annat från er båda. ”Använd deras” tar bort alla dina osparade ändringar.',
      keep: 'Fortsätt redigera', theirs: 'Använd deras', mine: 'Spara min',
      note: 'En nyare version har sparats någon annanstans. När du sparar väljer du vilken som ska gälla.',
      note_list: 'Någon annan, eller assistenten, har sparat ändringar här under tiden. När du sparar behålls båda, och du får frågan om ni har ändrat samma sak.',
      merged: 'Sparat, tillsammans med det som ändrades någon annanstans under tiden.',
      kept: 'någon annan sparade en nyare version under tiden. Dina ändringar finns kvar här.',
      took: 'Nu visas den nyare versionen, som sparades någon annanstans.',
    },
  };
  const T = (k) => { const L = /^sv/i.test(root.document ? root.document.documentElement.lang : 'en') ? STR.sv : STR.en; return L[k] != null ? L[k] : k; };

  // -> 'mine' | 'theirs' | null. Keep editing has the focus: a second Enter never picks a version
  function dialog(what, both) {
    const doc = root.document;
    return new Promise((resolve) => {
      const mk = (tag, cls, text) => { const n = doc.createElement(tag); n.className = cls; n.textContent = text || ''; return n; };
      const d = mk('dialog', 'proj-dialog'), body = mk('div', 'proj-dialog-body'), acts = mk('div', 'proj-dialog-actions');
      const h = mk('h2', '', T('title_' + what)), some = (both || []).slice(0, 5).join(', ') + (both && both.length > 5 ? ' …' : '');
      const p = mk('p', 'proj-dialog-text', some ? T('text_both').replace('{names}', () => some) : T('text'));
      h.id = 'savesTitle'; p.id = 'savesText';
      d.setAttribute('aria-labelledby', h.id); d.setAttribute('aria-describedby', p.id);
      const done = (v) => { d.close(); d.remove(); resolve(v); };
      const btn = (cls, k, v) => { const b = mk('button', 'btn ' + cls, T(k)); b.type = 'button'; b.dataset.help = 'saves.' + k; b.addEventListener('click', () => done(v)); acts.append(b); return b; };
      const keep = btn('btn-ghost', 'keep', null);
      btn('', 'theirs', 'theirs'); btn('btn-primary', 'mine', 'mine');
      body.append(h, p, acts); d.append(body);
      d.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
      doc.body.append(d);
      d.showModal();
      keep.focus();
    });
  }

  // (null, undefined and a missing key are the same)
  const sig = (v) => (Array.isArray(v) ? '[' + v.map(sig).join(',') + ']'
    : v && typeof v === 'object' ? '{' + Object.keys(v).filter((k) => v[k] != null).sort().map((k) => JSON.stringify(k) + ':' + sig(v[k])).join(',') + '}' : JSON.stringify(v == null ? null : v));
  function merge(base, mine, theirs) {
    const by = (l) => new Map(l.map((x) => [x.id, x])), B = by(base), M = by(mine), W = by(theirs), list = [], both = [];
    const eq = (a, b) => (!a || !b ? !a && !b : sig(a) === sig(b)), name = (x) => String(x.name || x.id);
    for (const m of mine) {
      const b = B.get(m.id), t = W.get(m.id);
      if (eq(m, b) && !eq(t, b)) { if (t) list.push(t); }        // only they changed it, or removed it
      else { list.push(m); if (!eq(t, b) && !eq(t, m)) both.push(name(m)); }
    }
    for (const t of theirs) {
      if (M.has(t.id)) continue;
      const b = B.get(t.id);
      if (!b) list.push(t);                             // new
      else if (!eq(t, b)) both.push(name(t));           // (removed here, changed there)
    }
    return { list, both };
  }

  async function put(o) {
    let rev = o.rev == null ? null : o.rev, base = o.base, list = o.list, merged = false;
    for (;;) {
      try { const data = await o.send(rev, list); return merged ? { data, merged } : { data }; } catch (e) {
        const d = e && e.status === 409 && e.data && e.data.rev != null ? e.data : null;
        const theirs = d ? o.now(d) : null;
        if (theirs == null) throw e;                    // (some other 409, or an error like any other)
        if (o.same(theirs)) return { theirs, rev: d.rev, asked: false };
        const both = base ? o.norm(theirs) : null, m = both && merge(base, list, both);
        const pick = m && !m.both.length ? 'mine' : await (o.ask || dialog)(o.what, m ? m.both : null);
        if (pick === 'theirs') return { theirs, rev: d.rev, asked: true };
        if (pick !== 'mine') return { kept: true };
        if (m) { base = both; list = m.list; merged = true; }
        rev = d.rev;                                    // over the version the person was just told about; a third one asks again
      }
    }
  }
  function news(o) {
    if (o.now == null || o.now === o.rev) return 'same';
    if (o.equal) return 'mine';
    return !o.dirty || o.agrees ? 'take' : 'stale';
  }
  return { put, news, merge, dialog, strings: STR, note: (list) => T(list ? 'note_list' : 'note'), merged: () => T('merged'), kept: () => T('kept'), took: () => T('took') };
});
