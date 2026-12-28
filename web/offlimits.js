/* Lightshaders – Setup > Off limits (phase 15c): areas of the room that no moving head may light (limits.py checks them).

   An area is an outline on the floor plan with 3 to 24 corners, and the heights it reaches between, in metres above the
   floor. Edits are a local draft with undo; "Save areas" sends all of them (PUT /api/projects/{id}/limits) with the areas as
   they were read, so a save never overwrites somebody else's (saves.js asks). The floor plan is Mapping's plan view; the 3D
   view shows the draft (View3D.setAreas) and, for the project on the lights, the lights as they are now.

   The first part, Logic, needs no page: tests/test_offlimits.py runs it in node beside limits.py.

   OffLimits.init(host) once, host = { root, lang(), toast(msg, isError), announce(msg), ask(opts) -> Promise, store,
     onDirty(), onChange() (the draft or the choice changed: the 3D view), onSaved(areas), goMapping(mac), goFixtures(),
     officeName(), live() (the open project is on the lights), text(serverSentence) -> it in the page's language }
   OffLimits.load(pid, layout, {office}), reset(), setVisible(bool), setLang(), setInfo() (what is on the lights changed), refresh()
     (the geometry changed), isDirty(), save() -> Promise<bool>, saveError(), discard(), slot() (where the 3D view goes),
     areas() (the draft, or null: nothing loaded), pid(), chosen() (the id of the area being edited)
   What the live feed says about the project on the lights (m.limits), for every page:
   OffLimits.onLive(m), forget() (the connection was gone), dark() -> [mac] (the same list until it changes, for View3D.setDark),
     held() -> Map of mac -> 'area' | 'close' | 'place' | 'unread' | 'lit' (limits.py, state), calm enough to show in words, fault() -> is it impossible to work out, so that all are dark, said(nameOf) ->
     Live's line {text: short, or '' (nothing is off limits there), long: in full, wrap: it needs all its lines} */
(function (root) {
  'use strict';

  const MAX = 16, CORNERS = 24;
  const STR = {
    en: {
      intro: 'Mark the parts of the room that moving heads (lamps that turn) must not light, such as the audience’s seats. A head whose beam would touch an area goes dark at once, whatever asks it to point there, and comes back softly a second or more after it has left.',
      safety: 'This is against glare and for comfort. It is not a safety function: it only works when the heads are placed right in Mapping. Lasers, and anything else that can hurt someone, need their own protection.',
      areas: 'Areas', new_area: 'New area', area_n: 'Area {n}', none: 'No areas yet. Press New area: you get a square of 2 × 2 m. Then move it to the right place.',
      sum: '{a} to {b} m above the floor', select_of: '{name}: {what}', marked: 'needs fixing',
      name: 'Name', heights: 'Height above the floor', from: 'From', to: 'Up to',
      height_hint: '0 to 2.2 m covers people who stand; 1.4 m is enough for people who sit. The floor is taken as {h} m below the ceiling: that is the room’s height in Mapping.',
      unplaced: 'Also keep heads dark that can’t be checked', unplaced_hint: 'A head can’t be checked while its place in the room isn’t known. With this on, such a head gives no light at all.',
      corners: 'Corners', corner_n: 'Corner {n}', corner_x: 'Corner {n}, x', corner_y: 'Corner {n}, y', corners_hint: 'In metres. Seen from above, x goes to the right and y goes down.',
      add_corner: 'Add a corner', rm_corner: 'Remove corner {n}', min_corners: 'An area has at least 3 corners.', max_corners: 'An area has at most 24 corners.',
      del: 'Delete this area', deleted: '{name} is deleted. Undo brings it back.', max_areas: 'A project has at most 16 areas.',
      plan: 'Floor plan', view3d: '3D view', snap: 'Snap', snap_off: 'Off', undo: 'Undo', redo: 'Redo', undo_k: 'Undo (Ctrl+Z)', redo_k: 'Redo (Ctrl+Y)', nothing_undo: 'Nothing to undo', nothing_redo: 'Nothing to redo',
      fit: 'Fit', fit_k: 'Show the whole room (F)',
      help_none: 'The room from above. Areas show up here.', help_area: 'Drag the area to move it, or one of its corners to change its shape. Double-click a side for one more corner.',
      help_corner: 'Corner {n}: drag it, or move it with the arrow keys (Shift: ten steps). Delete removes it.',
      plan_label: 'Floor plan seen from above: x goes to the right, y goes down, in metres. The arrow keys move the chosen area. Tab picks its next corner: the arrow keys then move that, Delete removes it and Escape lets go of it.',
      at: '{what}: x {x}, y {y}.', removed: 'Removed corner {n}.', undone: 'Undone.', redone: 'Redone.',
      live_view: 'The lights as they are now. Your changes count when you have saved them.', sim_view: 'A preview: this project isn’t on the lights. Heads go dark for an area when it is.',
      phone_note: 'The floor plan needs a bigger screen. Here you set the corners with numbers, and see the areas in 3D.',
      save: 'Save areas', discard: 'Discard changes', unsaved: 'Unsaved changes', saved: 'All changes saved', look: 'Look through them, then save', saving: 'Saving…', nothing_save: 'Nothing to save yet',
      saved_toast: 'Areas saved.', discarded: 'Changes discarded.', discard_title: 'Discard the changes to the areas?', discard_text: 'Every area goes back to how it was saved.', discard_go: 'Discard',
      save_err: 'Not saved: {msg}', fix_first: 'Fix what is marked first.', loading: 'Loading the areas…', load_err: 'The areas can’t be read just now: {msg}', retry: 'Try again',
      name_needed: 'Give the area a name.', bad_num: 'Type a number.', bad_height: 'Give 0 to 100 m.', bad_order: '“Up to” must be at least 5 cm above “From”.', bad_coord: 'Give −1000 to 1000 m.',
      bad_cross: 'Two of its sides cross or touch. Move a corner so that they don’t.', bad_same: 'Two corners next to each other are in the same place.', bad_small: 'The area is too small.',
      e_changed: 'someone changed the areas just now. Try again.', e_busy: 'the project’s file is busy. Try again in a moment.',
      unknown_1: 'One moving head can’t be checked, because its place in the room isn’t known: {names}.', unknown_n: '{n} moving heads can’t be checked, because their place in the room isn’t known: {names}.',
      cells: 'Heads with several light cells can’t be checked yet: {names}.',
      may_light: 'They can light an area.', may_light_1: 'It can light an area.', kept_dark: 'They are kept dark, as an area says.', kept_dark_1: 'It is kept dark, as an area says.',
      place_them: 'Place them in Mapping', place_it: 'Place it in Mapping', more: '{names} and {n} more',
      no_heads: 'There are no moving heads in this project', no_heads_text: 'Here you mark parts of the room, such as the audience’s seats, that no moving head (a lamp that turns) may light. Other lights aren’t affected. Add moving heads in Outputs, under Patch, and then come back.',
      no_heads_now: 'This project has no moving heads now, so the areas do nothing.', go_patch: 'Go to the Patch',
      office: 'Nothing to mark here', office_text: '{office} is locked, because its lights were measured with a camera, and it has no moving heads that could shine on anyone. Open another project to mark areas in it.',
      dark_1: 'One moving head is dark, because its beam would touch an area that is off limits: {names}.', dark_n: '{n} moving heads are dark, because their beams would touch an area that is off limits: {names}.',
      lost_1: 'One moving head is kept dark, because its place in the room isn’t known: {names}.', lost_n: '{n} moving heads are kept dark, because their place in the room isn’t known: {names}.',
      close_1: 'One moving head is always dark, because it is in or right beside an area that is off limits: {names}.', close_n: '{n} moving heads are always dark, because they are in or right beside an area that is off limits: {names}.',
      lit_1: 'One moving head may be lighting an area that is off limits, because nothing on it can make it dark: {names}.', lit_n: '{n} moving heads may be lighting an area that is off limits, because nothing on them can make them dark: {names}.',
      s_none: 'Off limits: no head is dark now.', s_working: 'Off limits: working out which heads must be dark.', s_dark: 'Off limits: {n} dark ({names}).', s_lit: 'Off limits, but can’t be made dark: {names}.',
      stuck: 'Can light an area, because nothing in the profile can make it dark (no dimmer, no colours, no shutter that closes): {names}.', wide: 'The zoom’s width isn’t known for these heads, so 45° is used: {names}. Give the beam’s width in their profile, in the Patch.',
      low: 'A fixture is placed {d} m below the room’s floor. Areas reach from there up to their height in the room. Check the room’s height in Mapping.',
      unread_1: 'One area in the project’s file can’t be read, so all moving heads are kept dark. Look through the areas here, mark what is missing, and save them.', unread_n: '{n} areas in the project’s file can’t be read, so all moving heads are kept dark. Look through the areas here, mark what is missing, and save them.',
      unread_live: 'Areas that are off limits can’t be read from the project’s file, so all moving heads are kept dark. Look at them in Setup, and save them.',
      working: 'Working out which moving heads would light an area that is off limits. They can be dark until that is done.',
      fault: 'The check of the areas that are off limits doesn’t work right now, so the moving heads it is about stay dark. It is tried again every few seconds. If this stays, restart Lightshaders.',
      open: 'Show the areas', badge: 'Dark: off limits', badge_not: 'Can’t go dark', badge_unread: 'It gives no light now, because areas that are off limits can’t be read from the project’s file (Setup > Off limits).', badge_close: 'It is always dark, because it is in or right beside an area that is off limits (Setup > Off limits).', badge_lit: 'Its beam may touch an area that is off limits, but nothing on it can make it dark (Setup > Off limits).', badge_area: 'It gives no light now, because its beam would touch an area that is off limits (Setup > Off limits).', badge_place: 'It is kept dark, because its place in the room isn’t known (Setup > Off limits).',
    },
    sv: {
      intro: 'Märk ut de delar av rummet som rörliga huvuden (lampor som kan vrida sig) inte får lysa på, till exempel publikens platser. Ett huvud vars stråle skulle träffa ett område släcks direkt, vad som än ber det att peka dit, och tänds mjukt igen någon sekund eller mer efter att den har lämnat området.',
      safety: 'Det här är mot bländning och för trivsel. Det är ingen säkerhetsfunktion: det fungerar bara om huvudena är rätt placerade under Placering. Lasrar, och annat som kan skada någon, behöver ett eget skydd.',
      areas: 'Områden', new_area: 'Nytt område', area_n: 'Område {n}', none: 'Inga områden än. Tryck på Nytt område: du får en kvadrat på 2 × 2 m. Flytta den sedan till rätt plats.',
      sum: '{a} till {b} m över golvet', select_of: '{name}: {what}', marked: 'behöver rättas',
      name: 'Namn', heights: 'Höjd över golvet', from: 'Från', to: 'Upp till',
      height_hint: '0 till 2,2 m täcker människor som står; 1,4 m räcker för dem som sitter. Golvet räknas som {h} m under taket: det är rummets höjd under Placering.',
      unplaced: 'Håll även huvuden släckta som inte kan kontrolleras', unplaced_hint: 'Ett huvud kan inte kontrolleras så länge dess plats i rummet är okänd. Med det här på ger ett sådant huvud inget ljus alls.',
      corners: 'Hörn', corner_n: 'Hörn {n}', corner_x: 'Hörn {n}, x', corner_y: 'Hörn {n}, y', corners_hint: 'I meter. Uppifrån sett går x åt höger och y nedåt.',
      add_corner: 'Lägg till ett hörn', rm_corner: 'Ta bort hörn {n}', min_corners: 'Ett område har minst 3 hörn.', max_corners: 'Ett område har högst 24 hörn.',
      del: 'Ta bort området', deleted: '{name} är borttaget. Ångra tar tillbaka det.', max_areas: 'Ett projekt har högst 16 områden.',
      plan: 'Planritning', view3d: '3D-vy', snap: 'Fäst', snap_off: 'Av', undo: 'Ångra', redo: 'Gör om', undo_k: 'Ångra (Ctrl+Z)', redo_k: 'Gör om (Ctrl+Y)', nothing_undo: 'Inget att ångra', nothing_redo: 'Inget att göra om',
      fit: 'Anpassa', fit_k: 'Visa hela rummet (F)',
      help_none: 'Rummet uppifrån. Områdena syns här.', help_area: 'Dra i området för att flytta det, eller i ett hörn för att ändra formen. Dubbelklicka på en sida för ett hörn till.',
      help_corner: 'Hörn {n}: dra i det, eller flytta det med piltangenterna (Skift: tio steg). Delete tar bort det.',
      plan_label: 'Planritning sedd uppifrån: x går åt höger, y nedåt, i meter. Piltangenterna flyttar det valda området. Tab väljer nästa hörn: då flyttar piltangenterna det, Delete tar bort det och Escape släpper det.',
      at: '{what}: x {x}, y {y}.', removed: 'Tog bort hörn {n}.', undone: 'Ångrat.', redone: 'Gjort om.',
      live_view: 'Lamporna som de är nu. Dina ändringar gäller när du har sparat dem.', sim_view: 'En förhandsvisning: projektet är inte på lamporna. Huvuden släcks för ett område när det är det.',
      phone_note: 'Planritningen behöver en större skärm. Här anger du hörnen med siffror, och ser områdena i 3D.',
      save: 'Spara områdena', discard: 'Släng ändringarna', unsaved: 'Osparade ändringar', saved: 'Allt är sparat', look: 'Gå igenom dem och spara', saving: 'Sparar…', nothing_save: 'Inget att spara än',
      saved_toast: 'Områdena är sparade.', discarded: 'Ändringarna slängdes.', discard_title: 'Slänga ändringarna i områdena?', discard_text: 'Alla områden går tillbaka till hur de sparades.', discard_go: 'Släng',
      save_err: 'Inte sparat: {msg}', fix_first: 'Rätta det som är markerat först.', loading: 'Laddar områdena…', load_err: 'Områdena kan inte läsas just nu: {msg}', retry: 'Försök igen',
      name_needed: 'Ge området ett namn.', bad_num: 'Skriv ett tal.', bad_height: 'Ange 0 till 100 m.', bad_order: '”Upp till” måste vara minst 5 cm över ”Från”.', bad_coord: 'Ange −1000 till 1000 m.',
      bad_cross: 'Två av sidorna korsar eller rör varandra. Flytta ett hörn så att de inte gör det.', bad_same: 'Två hörn bredvid varandra ligger på samma ställe.', bad_small: 'Området är för litet.',
      e_changed: 'någon ändrade områdena nyss. Försök igen.', e_busy: 'projektets fil är upptagen. Försök igen om en stund.',
      unknown_1: 'Ett rörligt huvud kan inte kontrolleras, eftersom dess plats i rummet är okänd: {names}.', unknown_n: '{n} rörliga huvuden kan inte kontrolleras, eftersom deras plats i rummet är okänd: {names}.',
      cells: 'Huvuden med flera ljusceller kan inte kontrolleras än: {names}.',
      may_light: 'De kan lysa på ett område.', may_light_1: 'Det kan lysa på ett område.', kept_dark: 'De hålls släckta, enligt inställningen för ett område.', kept_dark_1: 'Det hålls släckt, enligt inställningen för ett område.',
      place_them: 'Placera dem under Placering', place_it: 'Placera det under Placering', more: '{names} och {n} till',
      no_heads: 'Det finns inga rörliga huvuden i projektet', no_heads_text: 'Här märker du ut delar av rummet, till exempel publikens platser, som inget rörligt huvud (en lampa som kan vrida sig) får lysa på. Andra lampor påverkas inte. Lägg till rörliga huvuden i Utgångar, under Patch, och kom sedan tillbaka.',
      no_heads_now: 'Projektet har inga rörliga huvuden nu, så områdena gör ingenting.', go_patch: 'Gå till Patch',
      office: 'Inget att märka ut här', office_text: '{office} är låst, eftersom dess lampor mättes in med en kamera, och har inga rörliga huvuden som kan lysa på någon. Öppna ett annat projekt för att märka ut områden i det.',
      dark_1: 'Ett rörligt huvud är släckt, eftersom strålen skulle träffa ett spärrat område: {names}.', dark_n: '{n} rörliga huvuden är släckta, eftersom strålarna skulle träffa ett spärrat område: {names}.',
      lost_1: 'Ett rörligt huvud hålls släckt, eftersom dess plats i rummet är okänd: {names}.', lost_n: '{n} rörliga huvuden hålls släckta, eftersom deras plats i rummet är okänd: {names}.',
      close_1: 'Ett rörligt huvud är alltid släckt, eftersom det sitter i eller alldeles intill ett spärrat område: {names}.', close_n: '{n} rörliga huvuden är alltid släckta, eftersom de sitter i eller alldeles intill ett spärrat område: {names}.',
      lit_1: 'Ett rörligt huvud kan lysa på ett spärrat område, eftersom inget på det kan släcka det: {names}.', lit_n: '{n} rörliga huvuden kan lysa på ett spärrat område, eftersom inget på dem kan släcka dem: {names}.',
      s_none: 'Spärrade områden: inget huvud är släckt nu.', s_working: 'Spärrade områden: räknar ut vilka huvuden som ska vara släckta.', s_dark: 'Spärrade områden: {n} släckta ({names}).', s_lit: 'Spärrat, men går inte att släcka: {names}.',
      stuck: 'Kan lysa på ett område, eftersom inget i profilen kan släcka ljuset (ingen dimmer, inga färger, ingen slutare som stänger): {names}.', wide: 'Zoomens bredd är okänd för de här huvudena, så 45° används: {names}. Ange strålens bredd i deras profil, i Patch.',
      low: 'En armatur är placerad {d} m under rummets golv. Områdena når därifrån upp till sin höjd i rummet. Kontrollera rummets höjd under Placering.',
      unread_1: 'Ett område i projektets fil går inte att läsa, så alla rörliga huvuden hålls släckta. Gå igenom områdena här, märk ut det som saknas och spara dem.', unread_n: '{n} områden i projektets fil går inte att läsa, så alla rörliga huvuden hålls släckta. Gå igenom områdena här, märk ut det som saknas och spara dem.',
      unread_live: 'Spärrade områden i projektets fil går inte att läsa, så alla rörliga huvuden hålls släckta. Titta på dem i Rummet och spara dem.',
      working: 'Räknar ut vilka rörliga huvuden som skulle lysa på ett spärrat område. De kan vara släckta tills det är klart.',
      fault: 'Kontrollen av de spärrade områdena fungerar inte just nu, så de rörliga huvuden det gäller hålls släckta. Ett nytt försök görs med några sekunders mellanrum. Om det här står kvar, starta om Lightshaders.',
      open: 'Visa områdena', badge: 'Släckt: spärrat', badge_not: 'Går inte att släcka', badge_unread: 'Den ger inget ljus nu, eftersom spärrade områden i projektets fil inte går att läsa (Rummet > Spärrade områden).', badge_close: 'Den är alltid släckt, eftersom den sitter i eller alldeles intill ett spärrat område (Rummet > Spärrade områden).', badge_lit: 'Strålen kan träffa ett spärrat område, men inget på den kan släcka den (Rummet > Spärrade områden).', badge_area: 'Den ger inget ljus nu, eftersom strålen skulle träffa ett spärrat område (Rummet > Spärrade områden).', badge_place: 'Den hålls släckt, eftersom dess plats i rummet är okänd (Rummet > Spärrade områden).',
    },
  };

  // ================================================================ Logic: outlines, checks and snapping, without a page
  const r3 = (v) => { const x = Math.round(v * 1000) / 1000; return x === 0 ? 0 : x; };      // (never -0)
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const Logic = {
    // the sides (side i: corner i to the next) that cross another one, or lie on it: as limits.py's _crosses
    crossing(p) {
      const n = p.length, bad = new Set();
      const on = (a, b, q) => Math.min(a[0], b[0]) <= q[0] && q[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= q[1] && q[1] <= Math.max(a[1], b[1]);
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        if ((j + 1) % n === i || (i + 1) % n === j) continue;
        const a = p[i], b = p[(i + 1) % n], c = p[j], d = p[(j + 1) % n];
        const s1 = cross(a, b, c), s2 = cross(a, b, d), s3 = cross(c, d, a), s4 = cross(c, d, b);
        if ((s1 > 0 !== s2 > 0 && s3 > 0 !== s4 > 0 && s1 && s2 && s3 && s4)
          || (!s1 && on(a, b, c)) || (!s2 && on(a, b, d)) || (!s3 && on(c, d, a)) || (!s4 && on(c, d, b))) { bad.add(i); bad.add(j); }
      }
      return [...bad].sort((x, y) => x - y);
    },
    size: (p) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2,
    // what is wrong with an outline: the key of its text, or ''
    outline(p) {
      if (p.some((a, i) => { const b = p[(i + 1) % p.length]; return a[0] === b[0] && a[1] === b[1]; })) return 'bad_same';
      if (Logic.crossing(p).length) return 'bad_cross';
      return Math.abs(Logic.size(p)) < 0.01 ? 'bad_small' : '';
    },
    // {field: key of its text}: name, from, to, points
    wrong(a) {
      const out = {}, h = (v) => v >= 0 && v <= 100, line = Logic.outline(a.points);
      if (!a.name.trim()) out.name = 'name_needed';
      if (!h(a.from)) out.from = 'bad_height';
      if (!h(a.to)) out.to = 'bad_height'; else if (h(a.from) && r3(a.to - a.from) < 0.05) out.to = 'bad_order';
      if (line) out.points = line;
      return out;
    },
    clean: (list) => list.map((a) => Object.assign({ id: a.id, name: a.name.split(/\s+/).filter(Boolean).join(' '), points: a.points.map((p) => p.map(r3)), from: r3(a.from), to: r3(a.to) }, a.unplaced ? { unplaced: true } : {})),
    inside(p, q) {
      let got = false;
      p.forEach((a, i) => { const b = p[(i + 1) % p.length]; if (a[1] > q[1] !== b[1] > q[1] && q[0] < a[0] + (q[1] - a[1]) / (b[1] - a[1]) * (b[0] - a[0])) got = !got; });
      return got;
    },
    // the side nearest a point: {i, d: how far, at: the place on it}
    side(p, q) {
      let best = { i: 0, d: Infinity, at: p[0] };
      p.forEach((a, i) => {
        const b = p[(i + 1) % p.length], dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy, k = L ? Math.min(1, Math.max(0, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / L)) : 0;
        const at = [a[0] + k * dx, a[1] + k * dy], d = Math.hypot(at[0] - q[0], at[1] - q[1]);
        if (d < best.d) best = { i, d, at };
      });
      return best;
    },
    // a new corner on side i, near q: on the grid where the side meets it (level and upright sides), else exactly on the side
    onSide(p, i, q, step) {
      const g = step ? q.map((v) => r3(Math.round(v / step) * step)) : q, s = Logic.side([p[i], p[(i + 1) % p.length]], g);
      return s.d < 1e-6 && s.at.every((v, k) => Math.abs(v - g[k]) < 1e-6) ? g : q.map(r3);
    },
    longest: (p) => p.map((a, i) => { const b = p[(i + 1) % p.length]; return Math.hypot(b[0] - a[0], b[1] - a[1]); }).reduce((m, d, i, all) => (d > all[m] + 1e-9 ? i : m), 0),
    middle: (p, i) => { const a = p[i], b = p[(i + 1) % p.length]; return [r3((a[0] + b[0]) / 2), r3((a[1] + b[1]) / 2)]; },
    square: (c, step) => { const s = step || 0.1, x = r3(Math.round((c[0] - 1) / s) * s), y = r3(Math.round((c[1] - 1) / s) * s); return [[x, y], [r3(x + 2), y], [r3(x + 2), r3(y + 2)], [x, r3(y + 2)]]; },
    // a corner goes to another area's corner or a wall within `near` metres, else to the grid. o: {step, near, walls: [[x...], [y...]], corners}
    snap(q, o) {
      const got = (o.corners || []).map((c) => [Math.hypot(c[0] - q[0], c[1] - q[1]), c]).filter((c) => c[0] <= o.near).sort((a, b) => a[0] - b[0])[0];
      if (got) return got[1].slice();
      return q.map((v, k) => { const w = Logic.wall(v, o.walls && o.walls[k], o.near); return r3(w != null ? w : o.step ? Math.round(v / o.step) * o.step : v); });
    },
    wall: (v, list, near) => (list || []).map((w) => [Math.abs(w - v), w]).filter((w) => w[0] <= near).sort((a, b) => a[0] - b[0]).map((w) => w[1])[0],
    // how far a whole area goes for a drag of d: its edges to the walls, else its left and top one to the grid (its shape is kept)
    shift(p, d, o) {
      return d.map((v, k) => {
        const lo = Math.min(...p.map((c) => c[k])), hi = Math.max(...p.map((c) => c[k])), walls = o.walls && o.walls[k];
        const a = Logic.wall(lo + v, walls, o.near), b = Logic.wall(hi + v, walls, o.near);
        if (a != null || b != null) return a != null ? a - lo : b - hi;
        return o.step ? Math.round((lo + v) / o.step) * o.step - lo : v;
      });
    },
    moved: (p, d) => { const lim = (v) => Math.min(1000, Math.max(-1000, v)); return p.map((c) => [r3(lim(c[0] + d[0])), r3(lim(c[1] + d[1]))]); },
  };
  if (typeof module === 'object' && module.exports) { module.exports = Object.assign({ STR }, Logic); return; }

  // ================================================================ the page
  const window = root, document = root.document;
  let host = null;
  const T = (k, vars) => {
    const L = STR[/^sv/i.test(document.documentElement.lang) ? 'sv' : 'en'];
    let s = L[k] != null ? L[k] : k;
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
  const setText = (n, s) => { if (n.textContent !== s) n.textContent = s; };
  const dec = () => (host && host.lang() === 'sv' ? ',' : '.');
  const fmt = (v) => String(r3(v)).replace('-', '−').replace('.', dec());
  function parseNum(s) {
    const t = String(s).trim().replace(/−/g, '-').replace(',', '.');
    return /^[-+]?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : null;
  }
  const some = (names) => (names.length > 3 ? T('more', { names: names.slice(0, 3).join(', '), n: names.length - 3 }) : names.join(', '));

  // ---------------------------------------------------------------- what the live feed says (the project on the lights)
  const HOLD = 2000;                                   // ms a head stays in the words after it has light again: one that sweeps past would flicker
  const Live = { now: null, dark: [], until: new Map() };
  function setLive(v) {
    Live.now = v && typeof v === 'object' ? v : null;
    const list = Live.now ? Object.keys(Live.now.dark || {}).filter((m) => Live.now.dark[m] !== 'lit').sort() : [];
    if (list.join() !== Live.dark.join()) Live.dark = list;
    if (!Live.now) Live.until.clear();
  }
  function held() {
    const t = performance.now(), out = new Map();
    if (Live.now) for (const m of Object.keys(Live.now.dark || {})) Live.until.set(m, [t + HOLD, Live.now.dark[m]]);
    for (const [m, [end, why]] of Live.until) if (end > t) out.set(m, why); else Live.until.delete(m);
    return out;
  }
  const fault = () => !!(Live.now && Live.now.fault);
  function said(nameOf) {
    if (!Live.now) return { text: '', long: '' };
    const all = (k) => ({ text: T(k), long: T(k), wrap: true });
    if (Live.now.fault) return all('fault');
    const got = [...held()], of = (whys) => got.filter((x) => whys.includes(x[1])).map((x) => nameOf(x[0]) || x[0]).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const long = [['dark', 'area'], ['close', 'close'], ['lost', 'place'], ['lit', 'lit']].map(([k, why]) => { const n = of([why]); return n.length ? T(k + (n.length === 1 ? '_1' : '_n'), { n: n.length, names: some(n) }) : ''; });
    const dark = of(['area', 'close', 'place']), lit = of(['lit']);
    if (Live.now.unread) { const s = [T('unread_live'), lit.length ? T(lit.length === 1 ? 'lit_1' : 'lit_n', { n: lit.length, names: some(lit) }) : ''].filter(Boolean).join(' '); return { text: s, long: s, wrap: true }; }
    // one short line that is always there while the project has areas: nothing below it ever moves
    const text = [lit.length ? T('s_lit', { names: some(lit) }) : '', dark.length ? T('s_dark', { n: dark.length, names: some(dark) }) : ''].filter(Boolean).join(' ') || T(Live.now.working ? 's_working' : 's_none');
    return { text, long: long.concat(Live.now.working ? T('working') : '').filter(Boolean).join(' ') || text };
  }

  // ---------------------------------------------------------------- the draft
  const G = {
    pid: null, office: false, loaded: false, areas: [], saved: [], base: '[]', dirty: false, sel: null, corner: null, bad: {}, typed: {},
    rev: null, stale: false, looks: 0, saving: false, saveSeq: 0, saveErr: null, visible: false, gen: 0,
    heads: null, unknown: [], stuck: [], wide: [], unread: 0, low: 0, height: 2.9, loadErr: null, cells: new Set(), undo: [], redo: [], tag: '', tagAt: 0, snap: 0.1,
  };
  const R = {};
  let plan = null, drag = null, hover = null;
  const copy = (list) => (Array.isArray(list) ? list : []).map((a) => ({ id: a.id, name: a.name, points: a.points.map((p) => p.slice()), from: a.from, to: a.to, unplaced: !!a.unplaced }));
  const sigOf = (list) => JSON.stringify(Logic.clean(list));
  const chosen = () => G.areas.find((a) => a.id === G.sel) || null;

  function load(pid, lay, opts) {
    const same = pid === G.pid && G.loaded;
    G.cells = new Set((lay.tubes || []).filter((t) => !t.fx && t.n > 1).map((t) => t.mac));      // (drawn as strips: heads with several light cells)
    G.office = !!(opts && opts.office);
    if (!same) {
      reset(true);
      G.pid = pid; G.loaded = true;
      begin(copy(lay.limits));
      G.sel = G.areas[0] ? G.areas[0].id : null;
      if (plan) { plan.fitted = false; plan.userMoved = false; }
    }
    changed(true);
    if (plan && G.visible && !plan.userMoved) fitPlan();
    look();
  }
  function reset(quiet) {
    Object.assign(G, { loaded: false, pid: null, areas: [], saved: [], base: '[]', dirty: false, sel: null, corner: null, bad: {}, typed: {}, rev: null, stale: false, saving: false, saveErr: null,
      heads: null, unknown: [], stuck: [], wide: [], unread: 0, low: 0, loadErr: null, undo: [], redo: [], tag: '' });
    G.gen++; G.saveSeq++; G.looks++; drag = null;       // (a save or an answer on its way belongs to the other project)
    if (!quiet) render();
  }
  function begin(list) {                               // these are the saved areas, and the draft starts from them
    G.saved = copy(list); G.base = G.rev = sigOf(G.saved);
    G.areas = copy(G.saved); G.typed = {}; G.gen++; G.stale = false; G.saveErr = null;
    keepChoice();
  }
  function keepChoice() {
    const a = chosen() || G.areas[0] || null;
    if (!a || a.id !== G.sel) { G.sel = a ? a.id : null; G.corner = null; }
    if (a && G.corner != null && G.corner >= a.points.length) G.corner = null;
  }

  // the areas there now, and the heads (saves.js: what the page does when somebody else has saved)
  const url = (pid) => '/api/projects/' + encodeURIComponent(pid) + '/limits';
  async function read(pid) {
    const r = await fetch(url(pid), { headers: { Accept: 'application/json' }, cache: 'no-store' });
    let d = null;
    try { d = await r.json(); } catch (e) { d = null; }
    if (!r.ok || !d || !Array.isArray(d.areas)) throw new Error(d && typeof d.detail === 'string' ? host.text(d.detail) : String(r.status));
    return d;
  }
  async function look() {
    const pid = G.pid, n = ++G.looks;
    if (!pid || G.saving) return;
    let d;
    try { d = await read(pid); } catch (e) { if (n === G.looks) { G.loadErr = e.message || String(e); render(); } return; }
    if (n !== G.looks || G.pid !== pid || G.saving) return;
    about(d);
    const there = sigOf(copy(d.areas));
    const what = window.Saves.news({ rev: G.rev, now: there, equal: there === G.base, agrees: there === sigOf(G.areas), dirty: G.dirty });
    if (what === 'take') { take(d.areas); return; }
    G.stale = what === 'stale';                        // a draft: it stays, with what it began from, so its save asks
    render();
  }
  function about(d) { G.loadErr = null; G.heads = Number(d.heads) || 0; for (const k of ['unknown', 'stuck', 'wide']) G[k] = Array.isArray(d[k]) ? d[k] : []; G.unread = Number(d.unread) || 0; G.low = Number(d.low) || 0; if (d.height > 0) G.height = d.height; }
  function take(list) {
    begin(copy(list)); G.undo = []; G.redo = [];
    changed();
    host.onSaved(Logic.clean(G.saved));
  }

  // ---------------------------------------------------------------- changes and undo
  const shot = () => JSON.stringify([G.areas, G.sel, G.corner]);
  function remember(tag) {                             // before a change; tag: the same thing again within a second is one step
    const t = performance.now(), again = tag && tag === G.tag && t - G.tagAt < 1000;
    G.tag = tag || ''; G.tagAt = t;
    if (again) return;
    G.undo.push(shot()); if (G.undo.length > 100) G.undo.shift();
    G.redo = [];
  }
  function travel(from, to, word) {
    if (!from.length || drag) return;
    to.push(shot());
    [G.areas, G.sel, G.corner] = JSON.parse(from.pop());
    G.typed = {}; G.gen++; G.tag = '';
    keepChoice(); changed();
    host.announce(T(word));
  }
  const undo = () => travel(G.undo, G.redo, 'undone'), redo = () => travel(G.redo, G.undo, 'redone');
  function changed(quiet) {
    G.bad = {};
    G.areas.forEach((a) => { for (const [f, k] of Object.entries(Logic.wrong(a))) G.bad[f + ':' + a.id] = T(k); });
    Object.assign(G.bad, G.typed);
    G.dirty = G.loaded && (sigOf(G.areas) !== G.base || Object.keys(G.typed).length > 0);
    if (G.stale && !G.dirty) { G.stale = false; look(); }        // nothing of ours left: show the newer version
    render();
    if (plan) plan.invalidate();
    host.onChange();
    host.onDirty(quiet);
  }
  function pick(id, corner) {
    if (id === G.sel && corner === G.corner) return;
    if (id !== G.sel) G.typed = {};
    G.sel = id; G.corner = corner;
    changed(true);
  }
  const isBad = (a) => Object.keys(G.bad).some((k) => k.split(':')[1] === a.id);

  function newArea() {
    if (G.areas.length >= MAX) { host.toast(T('max_areas'), true); return; }
    let n = G.areas.length + 1, id;
    const names = new Set(G.areas.map((a) => a.name.trim().toLowerCase()));
    while (names.has(T('area_n', { n }).toLowerCase())) n++;
    do { id = 'z-' + Math.random().toString(36).slice(2, 10); } while (G.areas.some((a) => a.id === id));
    let c = planShown() ? plan.toW(plan.v.w / 2, plan.v.h / 2) : null;
    if (!c) { const b = bounds(); c = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; }
    let p = Logic.square(c, G.snap);
    while (G.areas.some((a) => a.points[0][0] === p[0][0] && a.points[0][1] === p[0][1])) p = Logic.moved(p, [0.5, 0.5]);      // (never exactly on another one)
    remember();
    G.areas.push({ id, name: T('area_n', { n }), points: p, from: 0, to: 2.2, unplaced: false });
    G.sel = id; G.corner = null; G.typed = {};
    changed();
    const f = R.detail.querySelector('.off-name');
    if (f) { f.focus(); f.select(); }
  }
  function deleteArea() {
    const a = chosen(), i = G.areas.indexOf(a);
    if (!a) return;
    remember();
    G.areas.splice(i, 1); G.typed = {}; G.corner = null;
    G.sel = G.areas.length ? G.areas[Math.min(i, G.areas.length - 1)].id : null;
    changed();
    host.toast(T('deleted', { name: a.name.trim() || T('area_n', { n: i + 1 }) }));
    (R.list.querySelector('.grp-pick[aria-pressed="true"]') || R.newBtn).focus();
  }
  function addCorner(i, at) {                          // a corner on side i (after corner i)
    const a = chosen();
    if (!a) return;
    if (a.points.length >= CORNERS) { host.toast(T('max_corners'), true); return; }
    remember();
    a.points.splice(i + 1, 0, at.map(r3)); G.corner = i + 1; dropTyped(a);
    changed(); tell();
  }
  function removeCorner(i) {
    const a = chosen();
    if (!a || i == null) return;
    if (a.points.length <= 3) { host.toast(T('min_corners'), true); return; }
    remember();
    a.points.splice(i, 1); G.corner = G.corner == null ? null : Math.min(i, a.points.length - 1); dropTyped(a);
    changed();
    host.announce(T('removed', { n: i + 1 }));
  }
  const dropTyped = (a) => { for (const k of Object.keys(G.typed)) if (/^[xy]:/.test(k) && k.split(':')[1] === a.id) delete G.typed[k]; };
  function tell() {                                    // where the chosen corner, or the area, is now: for screen readers
    const a = chosen();
    if (!a) return;
    const p = a.points[G.corner == null ? 0 : G.corner], what = G.corner == null ? a.name : T('corner_n', { n: G.corner + 1 });
    host.announce(T('at', { what, x: fmt(p[0]), y: fmt(p[1]) }));
  }

  // ---------------------------------------------------------------- the floor plan
  const tc = (name, a) => (window.theme ? window.theme.color(name, a) : '');
  const RED = (a) => tc('--stage-accent', a), INK = (a) => tc('--stage-text', a);
  const planShown = () => !!(plan && plan.v.w && R.planSec.offsetParent);
  function bounds() {
    const m = window.Mapping.planModel(), b = [Infinity, Infinity, -Infinity, -Infinity];
    const add = (p) => { b[0] = Math.min(b[0], p[0]); b[1] = Math.min(b[1], p[1]); b[2] = Math.max(b[2], p[0]); b[3] = Math.max(b[3], p[1]); };
    if (m.room && m.room.size) { add([0, 0]); add(m.room.size); }
    m.tubes.forEach((t) => { if (t.geom) t.geom.forEach(add); });
    G.areas.forEach((a) => a.points.forEach(add));
    if (!isFinite(b[0])) { add([0, 0]); add([6, 4]); }
    return b;
  }
  const fitPlan = () => { if (plan) plan.fit(bounds()); };
  const paint = (ctx, view) => paintAreas(ctx, view, G.areas.filter((a) => a.id !== G.sel).concat(chosen() || []), G.sel, isBad);
  // areas in a plan (Mapping.createPlanView), the chosen one with its corners. The programmer's plan has them too
  function paintAreas(ctx, view, list, sel, isBad) {
    const last = [];
    for (const a of list) {
      const on = a.id === sel, col = on ? RED : INK, S = a.points.map(view.toS), bad = new Set(Logic.crossing(a.points)), n = S.length;
      const path = () => { ctx.beginPath(); S.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.closePath(); };
      ctx.save();
      path(); ctx.fillStyle = col(hover === a.id && !on ? 0.16 : 0.1); ctx.fill(); ctx.clip();
      const xs = S.map((q) => q[0]), ys = S.map((q) => q[1]);         // the same hatching as on the floor in 3D
      const x0 = Math.max(0, Math.min(...xs)), x1 = Math.min(view.v.w, Math.max(...xs)), y0 = Math.max(0, Math.min(...ys)), y1 = Math.min(view.v.h, Math.max(...ys));
      ctx.strokeStyle = col(0.3); ctx.lineWidth = 1; ctx.beginPath();
      for (let k = Math.ceil((x0 + y0) / 12) * 12; k < x1 + y1; k += 12) { ctx.moveTo(k - y0, y0); ctx.lineTo(k - y1, y1); }
      ctx.stroke(); ctx.restore();
      ctx.lineJoin = 'round'; ctx.lineWidth = on ? 2 : 1.5; ctx.strokeStyle = col(on ? 1 : 0.75);
      if (isBad && isBad(a)) ctx.setLineDash([6, 5]);
      path(); ctx.stroke(); ctx.setLineDash([]);
      if (bad.size) { ctx.lineWidth = 4; ctx.strokeStyle = RED(); ctx.beginPath(); for (const i of bad) { const p = S[i], q = S[(i + 1) % n]; ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); } ctx.stroke(); }
      const nm = a.name.trim(), font = (px, w) => (window.theme ? window.theme.font('text', px, w) : px + 'px sans-serif');
      if (nm) {                                        // as much of it as the area is wide; in full, over everything, for the one that is meant
        let cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2, all = on || hover === a.id, room = all ? view.v.w - 16 : Math.max(...xs) - Math.min(...xs) - 12;
        ctx.font = font(13, 600);
        let s = nm;
        if (ctx.measureText(s).width > room) { while (s && ctx.measureText(s + '…').width > room) s = s.slice(0, -1).trimEnd(); s = s.length > 2 ? s + '…' : ''; }
        if (all && x1 > x0) { const w = ctx.measureText(s).width / 2 + 8; cx = Math.max(w, Math.min(view.v.w - w, cx)); }       // (inside the plan)
        const write = () => {
          ctx.font = font(13, 600); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
          ctx.lineWidth = 4; ctx.strokeStyle = tc('--stage'); ctx.strokeText(s, cx, cy); ctx.fillStyle = on ? RED() : INK(0.9); ctx.fillText(s, cx, cy);
        };
        if (s && Math.max(...ys) - Math.min(...ys) > 16 || all) { if (all) last.push(write); else write(); }
      }
      if (!on) continue;
      S.forEach((q, i) => {
        const pickd = i === G.corner;
        ctx.lineWidth = 2; ctx.fillStyle = pickd ? RED() : tc('--stage'); ctx.strokeStyle = pickd || hover === i ? RED() : INK();
        ctx.fillRect(q[0] - 5.5, q[1] - 5.5, 11, 11); ctx.strokeRect(q[0] - 5.5, q[1] - 5.5, 11, 11);
        if (pickd || hover === i) {
          ctx.font = font(12, 600); ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
          ctx.lineWidth = 3; ctx.strokeStyle = tc('--stage'); ctx.strokeText(String(i + 1), q[0] + 9, q[1] - 7); ctx.fillStyle = RED(); ctx.fillText(String(i + 1), q[0] + 9, q[1] - 7);
        }
      });
    }
    last.forEach((write) => write());
  }
  const reach = (e) => (e && e.pointerType === 'touch' ? 22 : 10);     // px
  function cornerAt(sx, sy, tol) {
    const a = chosen();
    let best = null, bd = tol;
    if (a) a.points.forEach((p, i) => { const q = plan.toS(p), d = Math.hypot(q[0] - sx, q[1] - sy); if (d <= bd) { bd = d; best = i; } });
    return best;
  }
  function areaAt(sx, sy, tol) {                       // the smallest one there, so that one inside another can be taken
    const w = plan.toW(sx, sy);
    return G.areas.filter((a) => Logic.inside(a.points, w) || Logic.side(a.points, w).d * plan.v.s <= tol)
      .sort((a, b) => Math.abs(Logic.size(a.points)) - Math.abs(Logic.size(b.points)))[0] || null;
  }
  const snapTo = (e, not) => {
    if (e && e.altKey) return { step: 0, near: -1 };
    const room = window.Mapping.planModel().room, size = room && room.size;
    return { step: G.snap, near: G.snap ? 9 / plan.v.s : -1, walls: size ? [[0, size[0]], [0, size[1]]] : null, corners: G.areas.filter((a) => a !== not).flatMap((a) => a.points) };
  };
  function onPointer(type, e, sx, sy) {
    if (type === 'leave') { if (hover != null) { hover = null; plan.invalidate(); } return false; }
    if (type === 'hover') {
      const c = cornerAt(sx, sy, reach(e)), a = c == null ? areaAt(sx, sy, 6) : null, h = c != null ? c : a ? a.id : null;
      if (h !== hover) { hover = h; plan.invalidate(); }
      plan.setCursor(c != null ? 'pointer' : a ? 'move' : 'grab');
      return false;
    }
    if (type === 'down') {
      const c = cornerAt(sx, sy, reach(e)), a = c == null ? areaAt(sx, sy, 6) : chosen();
      if (!a) return 'pan';
      pick(a.id, c);
      drag = { a, c, sx, sy, at: plan.toW(sx, sy), from: a.points.map((p) => p.slice()), on: false };
      return true;
    }
    if (type === 'move' && drag) {
      if (!drag.on) {
        if (Math.hypot(sx - drag.sx, sy - drag.sy) < (e.pointerType === 'touch' ? 8 : 4)) return false;
        drag.on = true; remember(); dropTyped(drag.a);
      }
      const w = plan.toW(sx, sy), d = [w[0] - drag.at[0], w[1] - drag.at[1]], o = snapTo(e, drag.a);
      if (drag.c != null) { const p = drag.from[drag.c]; drag.a.points[drag.c] = Logic.moved([Logic.snap([p[0] + d[0], p[1] + d[1]], o)], [0, 0])[0]; }
      else drag.a.points = Logic.moved(drag.from, Logic.shift(drag.from, d, o));
      changed();
      return false;
    }
    if (type === 'up') { const was = drag; drag = null; if (was && was.on) { render(); tell(); } return false; }
    if (type === 'click-empty') { pick(G.sel, null); return false; }
    if (type === 'dbl') {
      if (cornerAt(sx, sy, reach(e)) != null) return false;
      const w = plan.toW(sx, sy), near = [chosen()].concat(G.areas).filter(Boolean).find((a) => Logic.side(a.points, w).d * plan.v.s <= reach(e));
      if (near) { pick(near.id, null); const s = Logic.side(near.points, w); addCorner(s.i, Logic.onSide(near.points, s.i, s.at, e.altKey ? 0 : G.snap)); }
    }
    return false;
  }
  function nudge(dx, dy, tag) {
    const a = chosen();
    if (!a) return;
    remember(tag); dropTyped(a);
    if (G.corner != null) a.points[G.corner] = Logic.moved([a.points[G.corner]], [dx, dy])[0]; else a.points = Logic.moved(a.points, [dx, dy]);
    changed(); tell();
  }
  function onKey(e) {
    const k = e.key, a = chosen();
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const done = () => { e.preventDefault(); return true; };
    if (k === 'Tab') {                                 // the chosen area's corners, one after another, then on to the next control
      const n = a ? a.points.length : 0, next = e.shiftKey ? (G.corner == null ? -1 : G.corner - 1) : (G.corner == null ? 0 : G.corner + 1);
      if (next < 0 || next >= n) { if (G.corner != null) pick(G.sel, null); return false; }
      pick(G.sel, next); tell();
      return done();
    }
    if (k === 'Escape' && G.corner != null) { pick(G.sel, null); return done(); }
    if ((k === 'Delete' || k === 'Backspace') && G.corner != null) { removeCorner(G.corner); return done(); }
    if (/^Arrow/.test(k)) {
      const s = (G.snap || 0.01) * (e.shiftKey ? 10 : 1), d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[k];
      if (a) nudge(d[0] * s, d[1] * s, k + G.sel + G.corner); else plan.panBy(-d[0] * 40, -d[1] * 40);
      return done();
    }
    if (k.toLowerCase() === 'f') { fitPlan(); return done(); }
    return false;
  }

  // ---------------------------------------------------------------- building
  function build(box) {
    R.root = box;
    box.classList.add('grp', 'off');
    R.card = el('div', { class: 'map-empty off-card', hidden: true }, el('h3', { class: 'sub-title' }), el('p', { class: 'map-empty-text' }),
      el('button', { type: 'button', class: 'btn btn-small', 'data-help': 'offlimits.go_patch', onclick: () => host.goFixtures() }));
    R.loading = el('p', { class: 'hint', hidden: true });
    R.intro = el('p', { class: 'panel-intro grp-intro' });
    R.undoBtn = el('button', { type: 'button', class: 'icon-only', 'data-help': 'offlimits.undo', onclick: undo }, svg('i-undo'));
    R.redoBtn = el('button', { type: 'button', class: 'icon-only', 'data-help': 'offlimits.redo', onclick: redo }, svg('i-redo'));
    R.saveState = el('span', { class: 'save-state', 'aria-live': 'polite' });
    R.discardBtn = el('button', { type: 'button', class: 'btn btn-small btn-ghost', onclick: askDiscard });
    R.saveBtn = el('button', { type: 'button', class: 'btn btn-small btn-primary', onclick: () => save() });
    R.bar = el('div', { class: 'map-bar grp-bar' }, R.intro, el('div', { class: 'map-save' }, R.saveState, el('span', { class: 'map-hist' }, R.undoBtn, R.redoBtn), R.discardBtn, R.saveBtn));
    R.saveErr = el('p', { class: 'form-error map-save-err', role: 'alert', hidden: true });
    R.saveNote = el('p', { class: 'hint map-save-err', role: 'status', hidden: true });
    R.readErr = el('p', { class: 'form-error off-read-err', role: 'alert', hidden: true }, el('span'), ' ', el('button', { type: 'button', class: 'link-btn', onclick: () => look() }));
    R.safety = el('p', { class: 'banner off-safety' });
    R.noHeads = el('p', { class: 'banner', hidden: true });
    R.unknown = el('p', { class: 'banner off-unknown', hidden: true }, el('span'), ' ', el('button', { type: 'button', class: 'link-btn', 'data-help': 'offlimits.place_them', onclick: () => host.goMapping(placeable()[0] && placeable()[0].mac) }));
    R.unread = el('p', { class: 'form-error off-read-err', role: 'alert', hidden: true });
    R.stuck = el('p', { class: 'banner off-stuck', hidden: true });
    R.wide = el('p', { class: 'banner', hidden: true });
    R.low = el('p', { class: 'banner', hidden: true });
    R.listTitle = el('h3', { class: 'sub-title', id: 'offListTitle' });
    R.list = el('ul', { class: 'grp-list off-list', 'aria-labelledby': 'offListTitle' });
    R.none = el('p', { class: 'hint grp-none', hidden: true });
    R.newBtn = el('button', { type: 'button', class: 'btn btn-small', onclick: newArea }, svg('i-plus'), ' ', el('span', { class: 'off-new-text' }));
    R.detail = el('section', { class: 'grp-detail off-detail' });
    R.left = el('div', { class: 'grp-left' }, R.listTitle, R.list, R.none, R.newBtn, R.detail);
    R.planTitle = el('h3', { class: 'sub-title' });
    R.snapText = el('span');
    R.snapSel = el('select', { class: 'map-snap-sel', onchange: (e) => { G.snap = Number(e.target.value); host.store.set('offSnap', e.target.value); } }, [0, 0.05, 0.1, 0.25, 0.5].map((v) => el('option', { value: String(v) })));
    R.fitBtn = el('button', { type: 'button', class: 'btn btn-small btn-ghost off-fit', onclick: fitPlan }, svg('i-fit'), ' ', el('span'));
    R.tools = el('div', { class: 'off-tools' }, el('label', { class: 'map-snap-field' }, R.snapText, R.snapSel), R.fitBtn);
    R.help = el('p', { class: 'hint off-help' });
    R.planBox = el('div', { class: 'plan-box grp-plan' });
    R.planSec = el('section', { class: 'grp-plan-sec' }, el('div', { class: 'off-plan-head' }, R.planTitle, R.tools), R.help, R.planBox);
    R.phone = el('p', { class: 'hint grp-phone' });
    R.v3Title = el('h3', { class: 'sub-title' });
    R.v3Note = el('p', { class: 'hint off-v3-note' });
    R.slot = el('div', { class: 'setup-frame grp-frame' });
    R.right = el('div', { class: 'grp-right' }, R.planSec, R.phone, el('section', { class: 'grp-3d' }, R.v3Title, R.v3Note, R.slot));
    R.main = el('div', { class: 'grp-main' }, R.bar, R.saveErr, R.saveNote, R.readErr, R.unread, R.safety, R.noHeads, R.unknown, R.stuck, R.wide, R.low, el('div', { class: 'grp-grid' }, R.left, R.right));
    box.append(R.card, R.loading, R.main);
    const s = Number(host.store.get('offSnap'));
    if (host.store.get('offSnap') != null && [0, 0.05, 0.1, 0.25, 0.5].includes(s)) G.snap = s;
    plan = window.Mapping.createPlanView(R.planBox, { focusable: true, getModel: () => window.Mapping.planModel(), onFirstSize: () => fitPlan(), onPointer, onKey, paint });
    plan.canvas.tabIndex = 0;
    plan.canvas.setAttribute('role', 'application');
    box.addEventListener('keydown', (e) => {
      const typing = e.target.matches('input:not([type="checkbox"]), textarea, select');
      if (!(e.ctrlKey || e.metaKey) || e.altKey || typing || R.main.hidden) return;
      const k = e.key.toLowerCase();
      if (k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); } else if (k === 'y') { e.preventDefault(); redo(); }
    });
  }

  // ---------------------------------------------------------------- rendering
  const placeable = () => G.unknown.filter((h) => !G.cells.has(h.mac));
  function render() {
    if (!R.root) return;
    const none = G.heads === 0 && !G.areas.length && !G.unread && !G.dirty && !G.undo.length, card = G.loaded && (G.office || none);
    const wait = !G.loaded || (!card && G.heads == null && !G.loadErr && !G.areas.length);
    R.card.hidden = !card; R.loading.hidden = !wait; R.main.hidden = card || wait;
    setText(R.loading, T('loading'));
    const [h, p, b] = R.card.children;
    setText(h, T(G.office ? 'office' : 'no_heads')); setText(p, G.office ? T('office_text', { office: host.officeName() }) : T('no_heads_text')); setText(b, T('go_patch')); b.hidden = G.office;
    if (R.main.hidden) return;
    setText(R.intro, T('intro')); setText(R.safety, T('safety'));
    R.readErr.hidden = !G.loadErr; setText(R.readErr.firstChild, G.loadErr ? T('load_err', { msg: G.loadErr }) : ''); setText(R.readErr.lastChild, T('retry'));
    R.noHeads.hidden = G.heads !== 0; setText(R.noHeads, T('no_heads_now'));
    renderUnknown();
    for (const k of ['stuck', 'wide']) { R[k].hidden = !G[k].length || !G.areas.length; setText(R[k], R[k].hidden ? '' : T(k, { names: some(G[k].map((x) => x.name)) })); }
    R.low.hidden = !(G.low - G.height > 0.05 && G.areas.length && G.heads); setText(R.low, R.low.hidden ? '' : T('low', { d: fmt(Math.round((G.low - 0.02 - G.height) * 100) / 100) }));
    R.unread.hidden = !G.unread; setText(R.unread, G.unread ? T(G.unread === 1 ? 'unread_1' : 'unread_n', { n: G.unread }) : '');
    setText(R.listTitle, T('areas')); setText(R.newBtn.lastChild, T('new_area'));
    R.newBtn.setAttribute('aria-disabled', String(G.areas.length >= MAX)); R.newBtn.title = G.areas.length >= MAX ? T('max_areas') : '';
    setText(R.planTitle, T('plan')); setText(R.v3Title, T('view3d')); setText(R.phone, T('phone_note')); setText(R.v3Note, T(host.live() ? 'live_view' : 'sim_view'));
    setText(R.snapText, T('snap'));
    [...R.snapSel.options].forEach((o) => setText(o, Number(o.value) ? (Number(o.value) < 1 ? Math.round(o.value * 100) + ' cm' : o.value + ' m') : T('snap_off')));
    R.snapSel.value = String(G.snap);
    setText(R.fitBtn.lastChild, T('fit')); R.fitBtn.title = T('fit_k');
    setText(R.help, !chosen() ? T('help_none') : G.corner != null ? T('help_corner', { n: G.corner + 1 }) : T('help_area'));
    plan.canvas.setAttribute('aria-label', T('plan_label'));
    renderSave(); renderList(); renderDetail();
  }
  function renderUnknown() {
    const names = (l) => some(l.map((x) => x.name)), lost = placeable(), cells = G.unknown.filter((x) => G.cells.has(x.mac)), one = G.unknown.length === 1;
    R.unknown.hidden = !G.unknown.length;
    if (!G.unknown.length) return;
    const strict = G.areas.some((a) => a.unplaced);
    setText(R.unknown.firstChild, [lost.length ? T(lost.length === 1 ? 'unknown_1' : 'unknown_n', { n: lost.length, names: names(lost) }) : '', cells.length ? T('cells', { names: names(cells) }) : '',
      T((strict ? 'kept_dark' : 'may_light') + (one ? '_1' : ''))].filter(Boolean).join(' '));
    R.unknown.lastChild.hidden = !lost.length; setText(R.unknown.lastChild, T(lost.length === 1 ? 'place_it' : 'place_them'));
  }
  function renderSave() {
    const invalid = Object.keys(G.bad).length > 0, can = (G.dirty || G.unread > 0) && !G.saving && !invalid;
    setText(R.saveState, G.saving ? T('saving') : G.dirty ? T('unsaved') : T(G.unread ? 'look' : 'saved'));
    R.saveState.classList.toggle('is-dirty', G.dirty);
    setText(R.saveBtn, T('save')); setText(R.discardBtn, T('discard'));
    R.saveBtn.setAttribute('aria-disabled', String(!can)); R.saveBtn.title = can ? '' : G.saving ? T('saving') : invalid ? T('fix_first') : T('nothing_save');
    R.discardBtn.setAttribute('aria-disabled', String(!G.dirty || G.saving)); R.discardBtn.title = G.dirty ? '' : T('nothing_save');
    for (const [b, list, k] of [[R.undoBtn, G.undo, 'undo'], [R.redoBtn, G.redo, 'redo']]) {
      b.setAttribute('aria-disabled', String(!list.length)); b.title = T(list.length ? k + '_k' : 'nothing_' + k); b.setAttribute('aria-label', T(k));
    }
    R.saveErr.hidden = !G.saveErr; setText(R.saveErr, G.saveErr ? T('save_err', { msg: G.saveErr }) : '');
    R.saveNote.hidden = !(G.stale && G.dirty) || !!G.saveErr; setText(R.saveNote, R.saveNote.hidden ? '' : window.Saves.note(true));
  }
  // rows and fields are kept while they are the same: a drag, or the live feed, never takes the keyboard's place
  function again(box, sig, make) {
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    const at = document.activeElement, fid = at && box.contains(at) ? at.dataset.fid : null;
    box.replaceChildren(...make());
    const f = fid && box.querySelector('[data-fid="' + CSS.escape(fid) + '"]');
    if (f) f.focus();
  }
  function renderList() {
    const what = (a) => T('sum', { a: fmt(a.from), b: fmt(a.to) }) + (isBad(a) ? ' · ' + T('marked') : ''), nm = (a) => a.name.trim() || '–';
    R.none.hidden = G.areas.length > 0; setText(R.none, T('none')); R.list.hidden = !G.areas.length;
    again(R.list, JSON.stringify([host.lang(), G.sel, G.areas.map((a) => [a.id, nm(a), what(a)])]), () => G.areas.map((a) => el('li', { class: 'grp-row off-row' + (a.id === G.sel ? ' is-sel' : '') },
      el('button', { type: 'button', class: 'grp-pick', 'aria-pressed': String(a.id === G.sel), 'data-fid': a.id, 'aria-label': T('select_of', { name: nm(a), what: what(a) }), onclick: () => pick(a.id, null) },
        el('span', { class: 'grp-name', text: nm(a) }), el('span', { class: 'grp-sum' + (isBad(a) ? ' is-bad' : ''), text: what(a) })))));
  }
  const cur = () => chosen();                          // (handlers ask for the area each time: undo makes new objects)
  function numField(key, o) {                          // key: "from" | "to" | "x" | "y", o: {label, aria, i (corner)}
    const id = key + (o.i == null ? '' : '-' + o.i), errId = 'offErr-' + id, name = (a) => key + ':' + a.id + (o.i == null ? '' : ':' + o.i);
    const get = (a) => (o.i == null ? a[key] : a.points[o.i][key === 'x' ? 0 : 1]);
    const apply = (raw) => {
      const a = cur(), v = parseNum(raw), k = name(a), out = v == null ? 'bad_num' : o.i == null ? (v < 0 || v > 100 ? 'bad_height' : '') : Math.abs(v) > 1000 ? 'bad_coord' : '';
      if (out) { G.typed[k] = T(out); changed(); return; }
      delete G.typed[k];
      if (r3(v) !== get(a)) { remember('f' + k); if (o.i == null) a[key] = r3(v); else a.points[o.i][key === 'x' ? 0 : 1] = r3(v); }
      changed();
    };
    const input = el('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', spellcheck: 'false', class: 'num-in', 'aria-label': o.aria || null, 'aria-describedby': errId, 'data-fid': id, 'data-num': id,
      'data-help': 'offlimits.' + (o.i == null ? key : 'corner_' + key), oninput: (e) => apply(e.target.value), onfocus: () => { if (o.i != null) pick(G.sel, o.i); }, onblur: () => update(),
      onkeydown: (e) => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        const v = parseNum(e.target.value);
        e.preventDefault();
        if (v == null) return;
        const w = r3(v + (e.key === 'ArrowUp' ? 1 : -1) * (G.snap || 0.01) * (e.shiftKey ? 10 : 1));
        e.target.value = fmt(o.i == null ? Math.min(100, Math.max(0, w)) : w); apply(e.target.value);
      } });
    return el('label', { class: 'num' }, el('span', { class: 'num-label', text: o.label }), el('span', { class: 'num-box' }, input, el('span', { class: 'num-unit', 'aria-hidden': 'true', text: 'm' })), el('span', { class: 'num-err', id: errId, 'data-err': id, hidden: true }));
  }
  function renderDetail() {
    const a = chosen();
    again(R.detail, a ? [host.lang(), a.id, a.points.length].join('|') : '', () => (a ? [
      el('label', { class: 'field grp-name-field' }, el('span', { text: T('name') }), el('input', { type: 'text', class: 'off-name', maxlength: '60', autocomplete: 'off', 'data-fid': 'name', 'aria-describedby': 'offNameErr',
        oninput: (e) => { remember('name' + G.sel); cur().name = e.target.value; changed(); }, onblur: () => update() })),
      el('p', { class: 'form-error grp-err', id: 'offNameErr', hidden: true }),
      el('fieldset', { class: 'insp-pt off-set' }, el('legend', { text: T('heights') }), el('div', { class: 'num-row off-two' }, numField('from', { label: T('from') }), numField('to', { label: T('to') })), el('p', { class: 'hint off-h-hint' })),
      el('label', { class: 'off-check', 'data-help': 'offlimits.unplaced' }, el('input', { type: 'checkbox', 'data-fid': 'unplaced', 'aria-describedby': 'offUnplacedHint', onchange: (e) => { remember(); cur().unplaced = e.target.checked; changed(); } }), el('span', { text: T('unplaced') })),
      el('p', { class: 'hint off-check-hint', id: 'offUnplacedHint', text: T('unplaced_hint') }),
      el('fieldset', { class: 'insp-pt off-set' }, el('legend', { text: T('corners') }), el('p', { class: 'hint', text: T('corners_hint') }), el('p', { class: 'form-error off-line-err', role: 'alert', hidden: true }),
        el('ol', { class: 'off-corners' }, a.points.map((p, i) => el('li', { class: 'off-corner', 'data-i': String(i) }, el('span', { class: 'off-num', 'aria-hidden': 'true', text: String(i + 1) }),
          numField('x', { i, label: 'x', aria: T('corner_x', { n: i + 1 }) }), numField('y', { i, label: 'y', aria: T('corner_y', { n: i + 1 }) }),
          el('button', { type: 'button', class: 'icon-only', 'data-fid': 'rm-' + i, 'data-help': 'offlimits.rm_corner', 'aria-label': T('rm_corner', { n: i + 1 }), onclick: () => removeCorner(i) }, svg('i-close'))))),
        el('button', { type: 'button', class: 'btn btn-small', 'data-fid': 'addc', onclick: () => { const c = cur(), i = G.corner != null ? G.corner : Logic.longest(c.points); addCorner(i, Logic.middle(c.points, i)); const f = R.detail.querySelector('[data-num="x-' + (i + 1) + '"]'); if (f) { f.focus(); f.select(); } } },
          svg('i-plus'), ' ', T('add_corner'))),
      el('button', { type: 'button', class: 'btn btn-small btn-danger-ghost off-del', 'data-fid': 'del', onclick: deleteArea }, svg('i-trash'), ' ', T('del')),
    ] : []));
    update();
  }
  function update() {                                  // the values and the marks, in place
    const a = chosen(), D = R.detail;
    if (!a || !D.firstChild) return;
    const mine = document.activeElement, put = (n, v) => { if (n !== mine && n.value !== v) n.value = v; };
    const nameIn = D.querySelector('.off-name'), nerr = D.querySelector('#offNameErr'), nb = G.bad['name:' + a.id];
    put(nameIn, a.name); nameIn.setAttribute('aria-invalid', String(!!nb)); nerr.hidden = !nb; setText(nerr, nb || '');
    D.querySelectorAll('[data-num]').forEach((n) => {
      const [key, i] = n.dataset.num.split('-'), k = key + ':' + a.id + (i == null ? '' : ':' + i), bad = G.bad[k], err = D.querySelector('[data-err="' + n.dataset.num + '"]'), v = i == null ? a[key] : a.points[i][key === 'x' ? 0 : 1];
      if (!G.typed[k] && !(n === mine && parseNum(n.value) === v)) { const s = fmt(v); if (n.value !== s) n.value = s; }
      n.setAttribute('aria-invalid', String(!!bad)); err.hidden = !bad; setText(err, bad || '');
    });
    const le = D.querySelector('.off-line-err'), lb = G.bad['points:' + a.id];
    le.hidden = !lb; setText(le, lb || '');
    const cross = new Set(Logic.crossing(a.points));
    D.querySelectorAll('.off-corner').forEach((li, i) => { li.classList.toggle('is-on', i === G.corner); li.classList.toggle('is-bad', cross.has(i)); });
    D.querySelectorAll('.off-corner .icon-only').forEach((b, i) => { const few = a.points.length <= 3; b.setAttribute('aria-disabled', String(few)); b.title = few ? T('min_corners') : T('rm_corner', { n: i + 1 }); });
    D.querySelector('input[type="checkbox"]').checked = a.unplaced;
    setText(D.querySelector('.off-h-hint'), T('height_hint', { h: fmt(G.height) }));
  }

  // ---------------------------------------------------------------- saving
  async function save() {
    if (!(G.dirty || G.unread) || G.saving) return !G.dirty;
    if (Object.keys(G.bad).length) {
      G.saveErr = T('fix_first');
      const a = G.areas.find(isBad);
      if (a) pick(a.id, G.sel === a.id ? G.corner : null);
      renderSave();
      return false;
    }
    const pid = G.pid, seq = ++G.saveSeq, sent = sigOf(G.areas);
    G.looks++;                                         // (an answer on its way is older than this save)
    G.saving = true; G.saveErr = null; renderSave();
    // the server compares the areas as they were read; saves.js calls that the rev
    const send = async (rev, list) => {
      const res = await fetch(url(pid), { method: 'PUT', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, cache: 'no-store', body: JSON.stringify({ areas: list, was: JSON.parse(rev) }) });
      let d = null;
      try { d = await res.json(); } catch (e) { d = null; }
      if (res.ok) return d;
      const err = Object.assign(new Error(why(d && d.detail, res.status)), { status: res.status });
      if (res.status === 409) {                        // who else changed them, and to what: only then is it about that
        try { const now = await read(pid), sig = sigOf(copy(now.areas)); if (sig !== rev) err.data = { rev: sig, areas: now.areas }; } catch (e) { /* the 409's own words, then */ }
      }
      throw err;
    };
    try {
      const r = await window.Saves.put({ what: 'areas', rev: G.rev, send, now: (d) => d.areas, same: (l) => sigOf(copy(l)) === sent, base: JSON.parse(G.base), list: Logic.clean(G.areas), norm: (l) => Logic.clean(copy(l)) });
      if (G.pid !== pid || seq !== G.saveSeq) return false;
      G.saving = false;
      if (r.kept) { G.stale = true; G.saveErr = window.Saves.kept(); renderSave(); return false; }
      if (r.theirs) { take(r.theirs); host.toast(r.asked ? window.Saves.took() : T('saved_toast')); look(); return true; }
      about(r.data);
      const now = copy(r.data.areas), mine = sigOf(G.areas) === sent;
      G.saved = now; G.base = G.rev = sigOf(now); G.stale = false;
      if (mine) { if (sigOf(G.areas) !== G.base) { G.areas = copy(now); G.gen++; } }
      else if (r.merged) G.areas = copy(window.Saves.merge(JSON.parse(sent), Logic.clean(G.areas), Logic.clean(now)).list);      // (edits made meanwhile stay, still unsaved)
      if (r.merged) { G.undo = []; G.redo = []; }      // (a step back would take what came from elsewhere away again)
      keepChoice(); changed();
      host.toast(r.merged ? window.Saves.merged() : T('saved_toast'));
      host.onSaved(Logic.clean(now));
      return true;
    } catch (ex) {
      if (seq !== G.saveSeq) return false;
      G.saving = false; G.saveErr = ex.message || String(ex);
      renderSave();
      return false;
    }
  }
  function why(detail, status) {                       // the server's sentence in the page's language (what the page checks itself never comes back)
    const s = typeof detail === 'string' ? detail : String(status);
    return /^Someone changed the areas/.test(s) ? T('e_changed') : /file is busy/.test(s) ? T('e_busy') : host.text(s);
  }
  async function askDiscard() {
    if (!G.dirty || G.saving) return;
    if (await host.ask({ title: T('discard_title'), text: T('discard_text'), go: T('discard_go'), danger: true })) { discard(); host.toast(T('discarded')); }
  }
  function discard() {
    const saved = G.saved, stale = G.stale;
    begin(saved); G.undo = []; G.redo = [];
    changed();
    if (stale) look();
  }

  if (window.Tips) window.Tips.add('offlimits', STR);  // (hover help)
  window.OffLimits = {
    init(h) { host = h; build(host.root); render(); },
    load, reset: () => reset(), save, discard,
    paint: (ctx, view, areas) => { ctx.save(); paintAreas(ctx, view, areas, null); ctx.restore(); },
    setVisible(v) {
      const was = G.visible;
      G.visible = !!v;
      if (!v) return;
      render();
      if (plan) { plan.resize(); if (!plan.fitted || !plan.userMoved) fitPlan(); plan.invalidate(); }
      if (!was && G.loaded) look();                    // (heads may have been placed or patched since)
    },
    setLang() { if (host) { G.typed = {}; changed(true); } },
    setInfo() { if (host && G.visible) render(); },
    refresh() { if (plan) plan.invalidate(); },
    isDirty: () => G.loaded && G.dirty,
    saveError: () => G.saveErr,
    slot: () => R.slot,
    pid: () => (G.loaded ? G.pid : null), areas: () => (G.loaded ? G.areas : null), chosen: () => G.sel,
    onLive(m) { if (Object.prototype.hasOwnProperty.call(m, 'limits')) setLive(m.limits); },
    forget: () => setLive(null),
    dark: () => Live.dark, held, fault, said, T,
  };
}(typeof window !== 'undefined' ? window : this));
