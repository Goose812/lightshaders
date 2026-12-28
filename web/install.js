/* Lightshaders – what this installation has (state.install, docs/projects.md "The office").

   The office's own has the project "office", its light cube and Music sync. Any other has none of them, and starts with the
   Demo room. A server that doesn't say (an older one) is the office's.
   What the last state said is kept in this browser, so that a page never begins with the other one's buttons. Before the
   very first state nothing is known: then nothing of the office's shows, and lights() is ''.

   window.Install = {
     take(state) -> true when something changed (app.js, for every state; an answer that leaves it out changes nothing),
     known(), office(), songs() (Music sync), cube() (state.cube: it has a microphone, and follows the lights),
     address() (what other computers here open, or null), lights() (the id of the project on the lights) } */
(function () {
  'use strict';

  const KEY = 'roomlights.install', isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const OFFICES = { office: true, songs: true, cube: true, address: null, lights: 'office' };
  let now = null, said = false;                         // said: a state has come since the page was opened
  try { const x = JSON.parse(localStorage.getItem(KEY) || 'null'); if (isObj(x)) now = x; } catch (e) { /* private mode, or not ours */ }

  function take(state) {
    if (!isObj(state)) return false;
    const was = said && now ? now : OFFICES, i = isObj(state.install) ? state.install : null, p = isObj(state.project) ? state.project.id : null;
    const office = i ? i.office !== false : was.office;
    const next = {
      office,
      songs: i ? i.songs !== false : was.songs,
      cube: 'cube' in state ? isObj(state.cube) : was.cube,
      address: i ? (typeof i.address === 'string' && /^https?:\/\/[^/]+$/.test(i.address) ? i.address : null) : was.address,
      lights: typeof p === 'string' && p ? p : office || was.lights !== 'office' ? was.lights : '',
    };
    const text = JSON.stringify(next), same = now && JSON.stringify(Object.assign({}, next, { lights: now.lights })) === JSON.stringify(now);
    const kept = JSON.stringify(now) === text;
    now = next; said = true;
    if (!kept) { try { localStorage.setItem(KEY, text); } catch (e) { /* private mode */ } }
    return !same;                                       // (another project on the lights isn't another installation)
  }

  const has = (k) => !!now && now[k] === true;
  window.Install = { take, known: () => !!now, office: () => has('office'), songs: () => has('songs'), cube: () => has('cube'),
    address: () => (now && typeof now.address === 'string' ? now.address : null), lights: () => (now && typeof now.lights === 'string' ? now.lights : '') };
})();
