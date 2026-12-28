/* Lightshaders – the node studio: a full-screen overlay around GraphEditor (graph.js) for building an
   effect from scratch. Contract: ../docs/node-graph.md.

     NodeStudio.open({ host, fx })     fx: a saved graph FX to edit (or copy: {copy: true}), or nothing
     host = { lang(): 'en'|'sv', toast(msg, isError), write(method, path, body) -> Promise<state|null>,
              colors(): ['#hex', ...] (the colours on show, for a new FX), onClose(),
              project(): {id, name} of the project on the lights }
     The returned api's onState() is called on every new state: when another project goes on the lights,
     a saved effect of the old one closes (no unsaved edits) or its draft stays open with "Save as new in
     <project>", since saving changes would otherwise write into the other project's library.

   Validation and previews talk to the server directly; saving and "show on the ceiling" go through
   host.write so the site's state follows. The draft is kept in localStorage until saved or discarded.
   The project's groups (GET /api/groups -> {groups: [{id, name, color}]}) fill the Group node's and the
   Output's group selects: fetched when the studio opens, again when the window gets focus or the
   embedded studio shows again (groups are edited in Setup). No endpoint: the editor shows a text field.
   The controls of the project on the lights (GET /api/projects/{pid}/controls) fill the Control node's select
   the same way (they are edited in Inputs). host.exportFx({id, name}) / host.importFx() (ledshader.js), when
   given, add Export and Import buttons. */
'use strict';

(() => {
  // How big the 3D preview is (no page needed: tests/studio_view.js runs it in node). Docked it lies in the canvas's lower left
  // corner; stacked (narrow) it lies above the canvas, full width, and only its height changes. want = what the person chose,
  // {w, h} in px, nothing where they chose nothing; room = {w, h}: docked the canvas, stacked the canvas and the preview together.
  const ViewSize = (() => {
    const MIN_W = 280, MIN_H = 160, STEP = 20;           // (the smallest its own buttons fit in; an arrow key's step)
    const SIDE = 12, BELOW = 40, ABOVE = 60;             // docked: beside it, the canvas's hint under it, the canvas's toolbar over it
    const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
    const px = (x) => (typeof x === 'number' && isFinite(x) && x > 0 ? Math.min(10000, Math.round(x)) : null);
    // the canvas's edges always hold, then what the buttons need, then a piece of the canvas to work in
    const span = (hard, need, keep) => { const top = Math.max(0, Math.floor(hard)), min = Math.min(need, top); return { min, max: Math.max(min, top - keep) }; };
    function limits(stacked, room) {
      return stacked ? { w: { min: room.w, max: room.w }, h: span(room.h - 80, MIN_H, 100) }
        : { w: span(room.w - 2 * SIDE, MIN_W, 140), h: span(room.h - BELOW - SIDE, MIN_H, ABOVE - SIDE) };
    }
    const into = (v, l) => Math.min(l.max, Math.max(l.min, Math.round(v)));
    function fit(want, stacked, room, windowW) {         // -> the size it gets now, and its limits
      const lim = limits(stacked, room), usual = Math.min(600, Math.max(MIN_W, windowW * 0.34));
      return { w: stacked ? room.w : into(want.w || usual, lim.w), h: into(want.h || (stacked ? room.h * 0.34 : usual * 10 / 16), lim.h), lim };
    }
    // edge: n (top), e (right), ne (the corner), s (bottom, stacked). now = {w, h} when the drag began, or the key was pressed
    const across = (edge) => edge.includes('e');
    const upDown = (edge) => edge !== 'e';
    function drag(want, now, edge, dx, dy, lim) {
      const out = { w: want.w, h: want.h };              // (the side that isn't dragged keeps what was chosen for it, though it may not fit now)
      if (across(edge)) out.w = into(now.w + dx, lim.w);
      if (upDown(edge)) out.h = into(now.h + (edge === 's' ? dy : -dy), lim.h);
      return out;
    }
    function key(want, now, edge, name, lim) {           // -> as drag, or null: not a key for this edge
      if (name === 'Home' || name === 'End') { const d = name === 'Home' ? -1e5 : 1e5; return drag(want, now, edge, d, edge === 's' ? d : -d, lim); }
      const [dx, dy] = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] }[name] || [0, 0];
      return (dx && across(edge)) || (dy && upDown(edge)) ? drag(want, now, edge, dx, dy, lim) : null;
    }
    // what is kept in the browser: {docked: {w, h, min}, stacked: {h, min}}; anything else in there is left out
    function read(text) {
      let o = null;
      try { o = JSON.parse(text); } catch (e) { /* not ours */ }
      const d = obj(obj(o).docked), s = obj(obj(o).stacked);
      return { docked: { w: px(d.w), h: px(d.h), min: d.min === true }, stacked: { w: null, h: px(s.h), min: s.min === true } };
    }
    return { MIN_W, MIN_H, limits, fit, drag, key, read };
  })();
  if (typeof module !== 'undefined' && module.exports) { module.exports = ViewSize; return; }

  const DRAFT_KEY = 'roomlights.nodeDraft';

  const S_EN = {
    title: 'Node studio', close: 'Close', name_ph: 'Name your effect', examples: 'Start from…',
    ex_blank: 'Empty graph (just Output)', ex_current: 'Your draft', ex_flashes: '{name} (flashes: only with Calm off)',
    live: 'Show on the lights', live_hint: 'The lights show this graph while you build it.',
    calm_safe: 'Calm-safe', calm_hint: 'Soft and slow, no flashes: Music sync may pick it with Calm on.', calm_hint_nosongs: 'Marks the effect as calm: soft and slow, no flashes.',
    pool: 'Music sync can pick it', pool_hint: 'Music sync may choose this effect. It has no genres, so it takes turns with the other effects in the pool for every song.',
    pool_hint_g: 'Music sync may choose this effect for songs in its genres: {g}.',
    live_paused: 'paused on the lights', colours_note: 'Album Colour nodes use the song’s colours in Music sync, otherwise the colours on show when you save.',
    colours_note_nosongs: 'Album Colour nodes use the colours on show when you save.',
    save: 'Save to library', save_changes: 'Save changes', saving: 'Saving…',
    saved: 'Saved “{name}”', name_required: 'Give it a name first',
    ok_s: 'OK', errors_s: '{n} errors', one_error_s: '1 error', offline_s: 'Offline',      // the status where the bar is short of room
    ok: 'Graph is fine', n_errors: '{n} problems: see the red nodes', one_error: '1 problem: see the red node', checking: 'Checking…', offline: 'Can’t reach Lightshaders', too_big: 'The file is too big (at most {n} MB)', office_only: 'Only from the same network as Lightshaders',
    loading: 'Loading the nodes…', load_failed: 'Couldn’t load the node list. Try again in a moment.',
    media_leds_only: 'LEDs only: upload again for projectors',      // (phase 13: an item uploaded before originals were kept)
    editing: 'Editing “{name}”', new_fx: 'New effect',
    view3d: '3D preview', view3d_hint: 'The whole room, live, as your graph would light it (nothing changes on the real lights).',
    view_min: 'Minimize the 3D preview', view_restore: 'Show the 3D preview again', view_h: 'Height of the 3D preview', view_w: 'Width of the 3D preview', view_wh: 'Size of the 3D preview',
    view_unsupported: 'This browser can’t show the 3D preview (no WebGL2).', view_failed: 'Couldn’t start the 3D preview.',
    no_heads: 'Aim points no heads yet: turn on “Effects may aim this head” for them in Outputs › Patch.',
    view_restart: 'The 3D preview needs a newer Lightshaders server (restart it).', options: 'Options',
    restored_new: 'Continuing your unsaved new effect. For a blank one: Start from… › Empty graph.',
    save_hint: 'Save it in the library. ', live_short: 'Live',
    restored: 'Brought back your unsaved changes', draft_kept: 'Your unsaved changes are kept for next time',
    changed_elsewhere: '“{name}” was changed somewhere else. Your unsaved version is still here; saving it replaces the other one.',
    still_live: 'The lights are still showing your draft. Pick something in the library to change it.',
    people_add: 'Add a person', people_add_hint: 'A simulated person for the Person node: drag them across the floor in the 3D preview',
    people_walk: 'Walk around', people_walk_hint: 'One more person walks a slow loop round the room by itself',
    people_clear: 'Remove everyone', people_full: 'Four people is the most', people_group: 'Simulated people', people_add_b: '+ Person', people_walk_b: 'Walk', people_clear_b: 'Clear',
    groups_none: 'No groups in {project} yet: make them in Setup while it is open.',
    save_new_in: 'Save as new in {project}', belongs: 'This effect belongs to {project}.',
    closed_other: 'Closed “{name}”: it belongs to {project}, and {now} is on the lights now.',
    controls_none: 'No controls in {project} yet: make them in Inputs.', bad_graph_n: 'The server refused this graph (error {n}).', name_example: 'Give it a name of your own first: “{name}” is the example’s name.',
    export: 'Export', export_hint: 'Save this effect as a .ledshader file, to use it in another project or on another Lightshaders server.',
    import: 'Import…', import_hint: 'Add an effect from a .ledshader file to the library of the project on the lights.',
  };
  const S_SV = {
    title: 'Nodstudion', close: 'Stäng', name_ph: 'Namnge effekten', examples: 'Börja från…',
    ex_blank: 'Tom graf (bara Output)', ex_current: 'Ditt utkast', ex_flashes: '{name} (blixtrar: bara med Lugnt av)',
    live: 'Visa på lamporna', live_hint: 'Lamporna visar grafen medan du bygger den.',
    calm_safe: 'Lugnt', calm_hint: 'Mjuk och långsam, inga blixtar: Musiksynk får välja den när Lugnt är på.', calm_hint_nosongs: 'Märker effekten som lugn: mjuk och långsam, inga blixtar.',
    pool: 'Musiksynk får välja den', pool_hint: 'Musiksynken får välja effekten. Den har inga genrer och turas därför om med de andra effekterna i poolen till alla låtar.',
    pool_hint_g: 'Musiksynken får välja effekten till låtar i dess genrer: {g}.',
    live_paused: 'pausad på lamporna', colours_note: 'Album Colour-noder använder låtens färger i musiksynken, annars färgerna som visas när du sparar.',
    colours_note_nosongs: 'Album Colour-noder använder färgerna som visas när du sparar.',
    save: 'Spara i biblioteket', save_changes: 'Spara ändringar', saving: 'Sparar…',
    saved: 'Sparade ”{name}”', name_required: 'Ge den ett namn först',
    ok_s: 'OK', errors_s: '{n} fel', one_error_s: '1 fel', offline_s: 'Offline',
    ok: 'Grafen fungerar', n_errors: '{n} problem: se de röda noderna', one_error: '1 problem: se den röda noden', checking: 'Kollar…', offline: 'Får inte kontakt med Lightshaders', too_big: 'Filen är för stor (högst {n} MB)', office_only: 'Bara från samma nätverk som Lightshaders',
    loading: 'Laddar noderna…', load_failed: 'Kunde inte ladda nodlistan. Försök igen om en stund.',
    media_leds_only: 'Bara lysdioder: ladda upp igen för projektorer',
    editing: 'Redigerar ”{name}”', new_fx: 'Ny effekt',
    view3d: '3D-förhandsvisning', view3d_hint: 'Hela rummet, live, som din graf skulle lysa (inget ändras på de riktiga lamporna).',
    view_min: 'Minimera 3D-förhandsvisningen', view_restore: 'Visa 3D-förhandsvisningen igen', view_h: '3D-förhandsvisningens höjd', view_w: '3D-förhandsvisningens bredd', view_wh: '3D-förhandsvisningens storlek',
    view_unsupported: 'Den här webbläsaren kan inte visa 3D (ingen WebGL2).', view_failed: 'Kunde inte starta 3D-förhandsvisningen.',
    no_heads: 'Aim riktar inga huvuden än: slå på ”Effekter får rikta den” för dem i Utgångar › Patch.',
    view_restart: '3D-förhandsvisningen behöver en nyare Lightshaders-server (starta om den).', options: 'Alternativ',
    restored_new: 'Fortsätter på din osparade nya effekt. För en tom: Börja från… › Tom graf.',
    save_hint: 'Spara den i biblioteket. ', live_short: 'Live',
    restored: 'Tog tillbaka dina osparade ändringar', draft_kept: 'Dina osparade ändringar finns kvar till nästa gång',
    changed_elsewhere: '”{name}” ändrades någon annanstans. Din osparade version finns kvar här; sparar du den ersätter den den andra.',
    still_live: 'Lamporna visar fortfarande ditt utkast. Välj något i biblioteket för att byta.',
    people_add: 'Lägg till en person', people_add_hint: 'En låtsasperson för Person-noden: dra den över golvet i 3D-förhandsvisningen',
    people_walk: 'Gå runt', people_walk_hint: 'En person till går en långsam runda i rummet själv',
    people_clear: 'Ta bort alla', people_full: 'Fyra personer är max', people_group: 'Låtsaspersoner', people_add_b: '+ Person', people_walk_b: 'Gå runt', people_clear_b: 'Rensa',
    groups_none: 'Inga grupper i {project} än: gör dem under Rummet medan det är öppet.',
    save_new_in: 'Spara som ny i {project}', belongs: 'Effekten hör till {project}.',
    closed_other: 'Stängde ”{name}”: den hör till {project}, och {now} är på lamporna nu.',
    controls_none: 'Inga kontroller i {project} än: gör dem under Ingångar.', bad_graph_n: 'Servern tog inte emot grafen (fel {n}).', name_example: 'Ge den ett eget namn först: ”{name}” är exemplets namn.',
    export: 'Exportera', export_hint: 'Spara effekten som en .ledshader-fil, för att använda den i ett annat projekt eller på en annan Lightshaders-server.',
    import: 'Importera…', import_hint: 'Lägg till en effekt från en .ledshader-fil i biblioteket i projektet på lamporna.',
  };
  // Swedish for the editor itself (graph.js STRINGS); node titles come from the server and stay English,
  // like Unreal's own node names.
  const GE_SV = {
    editor_label: 'Nodeditor', search_ph: 'Sök noder…', no_match: 'Inget matchar ”{q}”.', fits_pin: 'Noder som passar {pin}',
    add_node: 'Lägg till nod', frame_all: 'Visa allt, eller det markerade (F)', undo: 'Ångra (Ctrl+Z)', redo: 'Gör om (Ctrl+Y)',
    delete_sel: 'Ta bort markerade (Del)', toggle_panel: 'Detaljpanel',
    hint: 'Högerklick eller Tab: lägg till nod · Dra från en pinne för att koppla · Alt-klick: koppla loss · F: visa allt eller markerat',
    zoom_reset: 'Zoom {z} %. Klicka för 100 %',
    empty_title: 'Börja från Output', empty_body: 'Högerklicka eller tryck Tab för att lägga till en nod och koppla den till Output.',
    graph: 'Graf', graph_title: 'Inställningar', graph_sub: 'För hela effekten. Markera en nod för att ändra den.',
    space: 'Rum', space_uv: 'UV', space_world: 'Världen',
    space_uv_help: 'Position längs varje rör: u går från 0 till 1 från början till slutet. Alla rör visar samma mönster längs sin längd.',
    space_world_help: 'Där varje LED faktiskt hänger, i meter från origo. Mönster rör sig genom rummet som en bild.',
    space_note: 'Coordinates-noden följer det här. TexCoord och World Position ger alltid sina egna.',
    origin: 'Origo', 'origin_room-centre': 'Rummets mitt', origin_custom: 'Egen', origin_xyz: 'Punkt (rummets m)',
    origin_help: 'Rummets mitt är mitten av rummet, i taket. Ett eget origo är en punkt i meter: x och y som på planen, z nedåt från taket.',
    code_edit: 'Ändra koden', code_label: 'Kod', code_wider: 'Bredare', code_narrower: 'Smalare', code_help: 'Det här kan du använda',
    code_help_pins: 'Pinnar: varje parameter i main är en ingång (float, float2, float3). Returvärdet är utgången result, och out-parametrar är fler utgångar. Ett standardvärde, som float speed = 1.0, gäller när inget är kopplat.',
    code_help_values: 'Värden: pos (meter, eller UV enligt Output), uv (0–1 längs röret, och röret 0–1), time (sekunder), beats, index, leds, tube, tubes, PI, TAU.',
    code_help_fns: 'Funktioner: HLSL:s egna (sin, lerp, smoothstep, frac, length…), noise(p) från 0 till 1, palette(x) för låtens färger, hsv(h, s, v).',
    code_help_not: 'Stöds inte: texturer, arrayer, matriser, structar och #define. Antalet varv i en loop måste vara fast, högst 64.',
    auto_time: 'tid', auto_distance: 'avstånd', auto_title: 'Okopplad: använder {v}',
    stats: '{n} noder · {l} kopplingar', limits: 'Högst {n} noder och {l} kopplingar.',
    params: 'Inställningar', inputs: 'Ingångar', outputs: 'Utgångar', preview: 'Förhandsvisning',
    not_connected: 'Inte kopplad', from_input: 'Styrs av den kopplade ingången', uses_coords: 'koordinater', default_is: 'Standard {v}',
    stateful: 'Minns förra bildrutan',
    selection: 'Markering', n_selected: '{n} noder', n_selected_sub: 'Markerade tillsammans. Dra en för att flytta alla.',
    duplicate: 'Duplicera', delete: 'Ta bort', show_preview: 'Visa förhandsvisning', hide_preview: 'Dölj förhandsvisning',
    unknown_node: 'Okänd: {type}', unknown_help: 'Den här nodtypen finns inte i listan. Den sparas som den är.',
    bad_type: '{a} kan inte kopplas till {b}', bad_mix: '{a} och {b} går inte ihop här',
    loop: 'Det skulle bli en loop', same_node: 'En nod kan inte mata sig själv',
    too_many_nodes: 'En graf kan ha högst {n} noder', too_many_links: 'En graf kan ha högst {n} kopplingar',
    output_stays: 'Output finns alltid kvar', keys: 'Tangenter',
    key_add: 'Lägg till nod', key_wire: 'Koppla', key_break: 'Koppla loss', key_move_links: 'Flytta kopplingar',
    key_frame: 'Visa allt, eller det markerade', key_pan: 'Panorera', key_zoom: 'Zooma', key_box: 'Rutmarkera',
    key_dup: 'Duplicera', key_undo: 'Ångra / gör om', key_nav: 'Nästa / förra noden',
    k_rmb: 'Högerklick', k_tab: 'Tab', k_drag_pin: 'Dra en pinne', k_alt: 'Alt-klick', k_ctrl_drag: 'Ctrl-dra en pinne',
    k_f: 'F', k_pan: 'Höger-/mittdrag, mellanslag-drag', k_wheel: 'Hjul', k_box: 'Dra på tom yta',
    k_dup: 'Ctrl+D', k_undo: 'Ctrl+Z / Ctrl+Y', k_nav: '[ och ]',
    key_spawn: 'Placera noden', k_spawn: 'Håll en tangent + klicka', key_menu: 'Nod-/pinnmeny', k_rclick: 'Högerklicka en nod',
    key_reroute: 'Omdirigering', k_dblwire: 'Dubbelklicka en koppling', key_comment: 'Kommentar', k_c: 'C',
    key_straighten: 'Räta ut', k_q: 'Q', key_align: 'Linjera kanter', k_align: 'Skift+W/A/S/D',
    key_bypass: 'Ta bort, behåll kopplingar', k_bypass: 'Ctrl+Del', hotkeys: 'Håll + klicka', recent: 'Senaste',
    spawn_tip: 'Klicka för att placera {title}', adds_pin: 'Lägger till en pinne', add_pin: 'Lägg till pinne',
    remove_pin: 'Ta bort pinne', remove_last_pin: 'Ta bort sista pinnen', copy: 'Kopiera',
    delete_keep: 'Ta bort, behåll kopplingar', break_all: 'Koppla loss allt', break_links: 'Koppla loss',
    break_n_links: 'Koppla loss {n} kopplingar', swap_inputs: 'Byt plats på ingångarna', straighten: 'Räta ut',
    insert_reroute: 'Lägg in omdirigering', insert_node: 'Lägg in nod…', fits_wire: 'Läggs in i kabeln {a} → {b}', comment_sel: 'Kommentar runt markeringen', comment: 'Kommentar',
    comment_default: 'Kommentar', comment_rename: 'Byt namn', comment_delete: 'Ta bort kommentaren',
    comment_select: 'Markera noderna inuti', comment_text: 'Text', comment_color: 'Färg',
    comment_sub: 'Dra i titeln för att flytta den med noderna inuti. Dra i hörnet för att ändra storlek.',
    ignored_unlinked: 'Ignoreras när den inte är kopplad', range: 'Omfång {a} … {b}', uniform: 'Samma på varje LED',
    graph_errors: 'Problem', took_output: 'Tog Output-inställningarna från kopian',
    group_all: 'Alla LED', group_missing: 'Saknas: {id}', group_missing_tip: 'Saknas: {id} (finns inte i projektet)', group_missing_named: 'Inte på lamporna: {name}', group_id_ph: 'Gruppens id (tomt = alla LED)',
    out_group: 'Vilka LED', out_group_help: 'Alla LED, eller bara en grupps: resten är släckt. Grupper skapas under Rummet.',
    type_cc: 'CC', type_note: 'Not',
    ndi_none: 'Ingen källa', ndi_gone: '{name} (hittas inte nu)', ndi_searching: 'Letar efter NDI-källor…', ndi_empty: 'Inga NDI-källor på nätverket', ndi_missing: 'NDI är inte installerat på Lightshaders-datorn', office_only: 'Bara från samma nätverk som Lightshaders',
    media_none: 'Inget valt', media_missing: 'Finns inte på den här Lightshaders-servern', media_upload: 'Ladda upp en video eller bild', media_sending: 'Laddar upp {p} %',
    media_working: '{name} (förbereds {p} %)', media_failed: '{name}: {message}', media_delete: 'Ta bort ur biblioteket', media_delete_q: 'Ta bort ”{name}” ur biblioteket?',
    media_delete_used: 'Ta bort ”{name}”? De här effekterna använder den och blir utan bild: {used}.', media_trimmed: 'Bara de första {s} s används', media_seconds: '{s} s', media_wire: 'Koppla dess Color till Output för att se den', media_one: 'En fil i taget: tog {name}',
    control_none: 'Ingen kontroll', control_missing: 'Saknas: {id}', control_missing_tip: 'Saknas: {id} (finns inte i projektet)', control_missing_named: 'Inte på lamporna: {name}', control_id_ph: 'Kontrollens id (tomt = ingen)',
    gesture_none: 'Ingen gest', gesture_missing: 'Saknas: {id}', gesture_trained: 'Inlärda i projektet',
    gesture_open_palm: 'Öppen hand', gesture_closed_fist: 'Knuten näve', gesture_pointing_up: 'Pekar uppåt', gesture_thumb_up: 'Tummen upp',
    gesture_thumb_down: 'Tummen ner', gesture_victory: 'V-tecken', gesture_iloveyou: 'I love you',
  };

  // Drafts are kept per project and effect: roomlights.nodeDraft.<projectId>.<draft> (<draft>: "new",
  // "copy:<id>" or the effect's id), since a duplicated project keeps its effects' ids. Project ids have no
  // dots, so the first dot after the prefix ends the project. Older drafts had no project: before projects
  // there was only the office, so they move to it (once, marked by nodeDraftV2).
  try {
    const old = localStorage.getItem(DRAFT_KEY);         // the first version kept one shared draft
    if (old) { if (!localStorage.getItem(DRAFT_KEY + '.new')) localStorage.setItem(DRAFT_KEY + '.new', old); localStorage.removeItem(DRAFT_KEY); }
    if (!localStorage.getItem(DRAFT_KEY + 'V2')) {
      const keys = [];
      for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(DRAFT_KEY + '.')) keys.push(k); }
      for (const k of keys) {
        const to = DRAFT_KEY + '.office.' + k.slice(DRAFT_KEY.length + 1);
        if (!localStorage.getItem(to)) localStorage.setItem(to, localStorage.getItem(k));
        localStorage.removeItem(k);
      }
      localStorage.setItem(DRAFT_KEY + 'V2', '1');
    }
  } catch (e) { /* private mode */ }

  let schemaCache = null, examplesCache = null;
  let open = null;                     // the one studio that's open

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
  // an icon from the page's sprite (index.html); a plain character where there is none
  function icon(id, plain) {
    if (!document.getElementById(id)) return el('span', { 'aria-hidden': 'true', text: plain });
    const NS = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('class', 'ic'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('focusable', 'false');
    const u = document.createElementNS(NS, 'use');
    u.setAttribute('href', '#' + id);
    s.append(u);
    return s;
  }
  async function post(path, body) {
    const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body), cache: 'no-store' });
    let data = null;
    try { data = await r.json(); } catch (e) { data = null; }
    return { ok: r.ok, status: r.status, data };
  }
  async function getJSON(path) {
    const r = await fetch(path, { cache: 'no-store', headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error(String(r.status));
    return r.json();
  }
  // the project's groups: {groups: array, project: id}; null = no such endpoint or a bad answer (the editor
  // then shows a text field); undefined = couldn't ask (offline: keep what we had)
  async function fetchGroups() {
    const ac = window.AbortController ? new AbortController() : null;
    const timer = setTimeout(() => { if (ac) ac.abort(); }, 4000);   // never hold up the studio for long
    try {
      let r;
      try { r = await fetch('/api/groups', { cache: 'no-store', headers: { Accept: 'application/json' }, signal: ac ? ac.signal : undefined }); } catch (e) { return undefined; }
      if (!r.ok) return null;
      try { const d = await r.json(); return d && Array.isArray(d.groups) ? { groups: d.groups, project: d.project } : null; } catch (e) { return undefined; }
    } finally { clearTimeout(timer); }
  }
  // the controls of the project on the lights (GET /api/projects/{pid}/controls): {controls, project}; null = no
  // such endpoint (an older server: the editor shows a text field); undefined = couldn't ask (keep what we had)
  async function fetchControls(pid) {
    if (!pid) return undefined;
    const ac = window.AbortController ? new AbortController() : null;
    const timer = setTimeout(() => { if (ac) ac.abort(); }, 4000);
    try {
      let r;
      try { r = await fetch('/api/projects/' + encodeURIComponent(pid) + '/controls', { cache: 'no-store', headers: { Accept: 'application/json' }, signal: ac ? ac.signal : undefined }); } catch (e) { return undefined; }
      if (!r.ok) return null;
      try { const d = await r.json(); return d && Array.isArray(d.controls) ? { controls: d.controls, project: d.project || pid } : null; } catch (e) { return undefined; }
    } finally { clearTimeout(timer); }
  }
  // the trained gestures of a project (GET /api/projects/{pid}/hands) for the Hand node's gesture picker:
  // [{id: "g:<id>", name}]; null = not available (an older server, or from another network)
  async function fetchGestures(pid) {
    if (!pid) return null;
    try {
      const r = await fetch('/api/projects/' + encodeURIComponent(pid) + '/hands', { cache: 'no-store', headers: { Accept: 'application/json' } });
      if (!r.ok) return null;
      const d = await r.json();
      const list = d && d.hands && Array.isArray(d.hands.gestures) ? d.hands.gestures : null;
      return list ? list.filter((g) => g && typeof g.id === 'string').map((g) => ({ id: 'g:' + g.id, name: g.name })) : null;
    } catch (e) { return null; }
  }
  // one draft per effect: "new", "copy:<id>" or the saved effect's id, so drafts never overwrite each other
  const readDraft = (k) => { try { return JSON.parse(localStorage.getItem(DRAFT_KEY + '.' + k) || 'null'); } catch (e) { return null; } };
  const lightsId = () => (window.Install && !window.Install.office() ? window.Install.lights() : 'office');      // (before the first state)
  const draftOf = (pid, base) => String(pid || lightsId()).replace(/\./g, '_') + '.' + base;
  const writeDraft = (k, d) => { try { if (d) localStorage.setItem(DRAFT_KEY + '.' + k, JSON.stringify(d)); else localStorage.removeItem(DRAFT_KEY + '.' + k); } catch (e) { /* private mode */ } };

  function studio(opts) {
    const host = opts.host;
    const sv = host.lang() === 'sv';
    const T = (k, vars) => {
      let s = (sv ? S_SV : S_EN)[k] || S_EN[k] || k;
      if (vars) s = s.replace(/\{(\w+)\}/g, (m, n) => (vars[n] != null ? String(vars[n]) : m));
      return s;
    };
    let fx = opts.fx || null;
    const copy = !!opts.copy;
    const pid0 = host.project && host.project() ? host.project().id : lightsId();
    const songs = !window.Install || window.Install.songs();      // (without Music sync there is no pool)
    let draftKey = draftOf(pid0, !fx ? 'new' : (copy ? 'copy:' + fx.id : fx.id));
    let draft = readDraft(draftKey);
    if (draft && draft.project && draft.project !== pid0) draft = null;   // (never another project's draft)
    const st = {
      id: fx && !copy ? fx.id : null,
      name: fx ? (copy ? fx.name + (sv ? ' (min)' : ' (mine)') : fx.name) : '',
      graph: fx ? fx.graph : null,
      calm: fx ? !!fx.calm_safe : false,
      pool: fx && !copy ? !!fx.pool : false,   // a new effect or a copy starts outside the pool
      genres: fx ? fx.genres || [] : [],
      good: (opts.handoff && opts.handoff.good) || (fx && fx.graph) || null,      // the last graph that holds together: what the previews show
      live: !!(opts.handoff && opts.handoff.live), dirty: false, errors: [], saving: false,
    };
    if (draft && draft.graph) {      // unsaved work from last time wins
      Object.assign(st, { name: draft.name || st.name, graph: draft.graph, calm: !!draft.calm, pool: 'pool' in draft ? !!draft.pool : st.pool, dirty: true });
      if (opts.focus !== false && !opts.handoff) setTimeout(() => host.toast(T(fx ? 'restored' : 'restored_new')), 300);   // asked for it: say it's the draft
    }
    let editor = null, vTimer = 0, vSeq = 0, lastExample = '', edits = 0;
    // the effect saved elsewhere (another browser, the assistant): shown at once, unless there are changes here. "Show on
    // the ceiling" doesn't pass it on to the lights (holdPush): only what is edited here goes there
    const sigFx = (f) => (f ? JSON.stringify([f.name, f.graph, !!f.calm_safe]) : '');
    let savedSig = st.id ? sigFx(fx) : '';
    function checkSaved() {
      const f = st.id && !foreign && host.saved ? host.saved(st.id) : null, sig = sigFx(f);
      if (!f || !f.graph || st.saving || !editor || sig === savedSig) return;
      savedSig = sig;
      if (st.dirty) { host.toast(T('changed_elsewhere', { name: f.name })); return; }
      const redraw = JSON.stringify(f.graph) !== JSON.stringify(st.graph0 || (fx && fx.graph));
      fx = f;
      Object.assign(st, { name: f.name, graph: f.graph, graph0: f.graph, calm: !!f.calm_safe, pool: !!f.pool, genres: f.genres || [] });
      nameIn.value = f.name;
      calmBtn.setAttribute('aria-pressed', String(st.calm)); poolBtn.setAttribute('aria-pressed', String(st.pool));
      if (redraw) { holdPush = true; unchecked = true; editor.setGraph(JSON.parse(JSON.stringify(f.graph))); validate(); }
      saveLabel();
    }
    let groups = null, groupsProject = null, groupsSeq = 0;   // the project's groups (see fetchGroups)
    // names of groups seen (this project's or, for an effect from another one, that one's): a group id the
    // project on the lights doesn't have shows as "Ring (not on the lights)" instead of a bare id
    const groupNames = Object.assign({}, draft && draft.groupNames && typeof draft.groupNames === 'object' ? draft.groupNames : {});
    const groupName = (id) => (Object.prototype.hasOwnProperty.call(groupNames, id) ? groupNames[id] : null);
    // said in the group selects while the project on the lights has no groups
    function groupsHint() {
      if (!groupsProject) return '';
      const P = window.Projects;
      const cur = host.project ? host.project() : null;
      const name = P && P.nameOf ? P.nameOf(groupsProject) : cur && cur.id === groupsProject ? cur.name : groupsProject;
      return T('groups_none', { project: name });
    }
    function takeGroups(g) {
      groups = g ? g.groups : null; groupsProject = g ? g.project || null : null;
      if (groups && groupsProject === home0()) for (const x of groups) if (x && x.id && x.name) groupNames[x.id] = String(x.name);
    }
    const home0 = () => (foreign ? foreign.pid : home ? home.id : pid0);   // the project the open effect belongs to
    async function refreshGroups() {
      const seq = ++groupsSeq;
      const g = await fetchGroups();
      if (seq !== groupsSeq || open !== api || g === undefined) return;
      takeGroups(g);
      if (editor && editor.setGroups) editor.setGroups(groups, groupsHint());
    }
    // the same for controls (the Control node's select): the controls of the project on the lights
    let controls = null, controlsProject = null, controlsSeq = 0;
    const controlNames = Object.assign({}, draft && draft.controlNames && typeof draft.controlNames === 'object' ? draft.controlNames : {});
    const controlName = (id) => (Object.prototype.hasOwnProperty.call(controlNames, id) ? controlNames[id] : null);
    function controlsHint() {
      if (!controlsProject) return '';
      const P = window.Projects;
      const cur = host.project ? host.project() : null;
      const name = P && P.nameOf ? P.nameOf(controlsProject) : cur && cur.id === controlsProject ? cur.name : controlsProject;
      return T('controls_none', { project: name });
    }
    function takeControls(c) {
      controls = c ? c.controls : null; controlsProject = c ? c.project || null : null;
      if (controls && controlsProject === home0()) for (const x of controls) if (x && x.id && x.name) controlNames[x.id] = String(x.name);
    }
    // names the effect itself carries for refs (an imported effect: from its .ledshader file, see app.js normRefs)
    const refNames = (() => {
      const src = (fx && fx.refs) || (draft && draft.refNames) || null;
      const pick = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.assign({}, o) : {});
      return { groups: pick(src && src.groups), controls: pick(src && src.controls) };
    })();
    const refName = (kind, id) => (refNames[kind] && Object.prototype.hasOwnProperty.call(refNames[kind], id) ? refNames[kind][id] : null);
    const litNow = () => { const cur = host.project ? host.project() : null; return cur ? cur.id : pid0; };
    async function refreshControls() {
      const seq = ++controlsSeq;
      const c = await fetchControls(litNow());
      if (seq !== controlsSeq || open !== api || c === undefined) return;
      takeControls(c);
      if (editor && editor.setControls) editor.setControls(controls, controlsHint());
      refreshGestures();
    }
    let gesturesSeq = 0;
    async function refreshGestures() {             // the Hand node's trained gestures, of the project on the lights
      const seq = ++gesturesSeq;
      const g = await fetchGestures(litNow());
      if (seq === gesturesSeq && open === api && editor && editor.setGestures) editor.setGestures(g);
    }
    // the Video / Image node's library (GET /api/media): null = not available (older server, or from outside the
    // office). While something is being prepared it's asked for again every second.
    let mediaTimer = 0, mediaMax = 500 * 1048576, mediaWorking = false;
    async function refreshMedia() {
      clearTimeout(mediaTimer);
      let list = null, why = '';
      try {
        const r = await fetch('/api/media', { cache: 'no-store', headers: { Accept: 'application/json' } });
        if (r.ok) { const d = await r.json(); list = d.media; mediaMax = d.max_bytes || mediaMax; } else if (r.status === 403) why = T('office_only');
      } catch (e) { list = undefined; }
      if (open !== api) return;
      clearTimeout(mediaTimer);
      if (list !== undefined) {
        if (editor && editor.setMedia) editor.setMedia(list, why);
        mediaWorking = Array.isArray(list) && list.some((m) => m.state === 'working');
      }
      if (mediaWorking) mediaTimer = setTimeout(refreshMedia, 1000);   // (also after a failed request)
    }
    // the library's text for a ready item (phase 13, GET /api/media's "original"): name · W×H · length · codec, or
    // name · LEDs only for an item uploaded before originals were kept; null leaves the editor's own text (an older
    // server sends no "original" key, and items being prepared or failed keep theirs)
    const CODECS = { h264: 'H.264', avc: 'H.264', avc1: 'H.264', hevc: 'HEVC', h265: 'HEVC', vp8: 'VP8', vp9: 'VP9', av1: 'AV1', prores: 'ProRes', mjpeg: 'MJPEG' };
    const mediaLength = (sec) => {
      const t = Math.round(sec);
      if (t < 60) return t + ' s';
      const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = String(t % 60).padStart(2, '0');
      return h ? h + ':' + String(m).padStart(2, '0') + ':' + x : m + ':' + x;
    };
    const mediaText = (m) => {
      if (!m || m.state !== 'ready' || !Object.prototype.hasOwnProperty.call(m, 'original')) return null;
      const o = m.original, parts = [String(m.name || m.id || '')];
      if (!o || typeof o !== 'object') {
        if (m.kind === 'video' && Number(m.seconds) > 0) parts.push(mediaLength(Number(m.seconds)));
        parts.push(T('media_leds_only'));
        return parts.join(' · ');
      }
      if (Number(o.width) > 0 && Number(o.height) > 0) parts.push(Math.round(o.width) + '×' + Math.round(o.height));
      if (Number(o.seconds) > 0) parts.push(mediaLength(Number(o.seconds)));
      const codec = String(o.codec || '').trim(), ext = String(o.ext || '').replace(/^\./, '').trim();
      if (codec) parts.push(CODECS[codec.toLowerCase()] || codec.slice(0, 24));
      else if (ext) parts.push(ext.toUpperCase().slice(0, 8));
      return parts.join(' · ');
    };
    const checkMedia = (file) => (file.size > mediaMax ? T('too_big', { n: Math.round(mediaMax / 1048576) }) : null);
    const uploadMedia = (file, onProgress) => new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();                    // (fetch can't tell how far an upload has come)
      x.open('POST', '/api/media?name=' + encodeURIComponent(file.name || ''));
      x.responseType = 'json';
      x.setRequestHeader('Content-Type', 'application/octet-stream');
      x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
      x.onerror = () => reject(new Error(T('offline')));
      x.onload = () => {
        const d = x.response;
        if (x.status !== 200 || !d || !d.id) { reject(new Error((d && typeof d.detail === 'string' && d.detail) || T('offline'))); return; }
        resolve(d);
        mediaWorking = true;
        setTimeout(refreshMedia, 300);
      };
      x.send(file);
    });
    async function deleteMedia(id, force) {
      const r = await fetch('/api/media/' + encodeURIComponent(id) + (force ? '?force=true' : ''), { method: 'DELETE' });
      if (r.status === 409) return (await r.json()).detail.used_by;
      if (!r.ok && r.status !== 404) throw new Error(T('offline'));      // (404: someone else just did)
      await refreshMedia();
      return null;
    }
    const onWinFocus = () => { if (shown && editor) { refreshGroups(); refreshControls(); refreshMedia(); } };
    window.addEventListener('focus', onWinFocus);
    const prevFocus = document.activeElement;
    const wide = window.innerWidth >= 900;

    // ---- chrome
    const toggle = (key, label, title, on) => {
      const b = el('button', { type: 'button', class: 'btn btn-small ns-toggle', 'aria-pressed': String(!!on), title }, el('span', { class: 'ns-dot', 'aria-hidden': 'true' }), el('span', { text: label }));
      b.dataset.key = key;
      return b;
    };
    const nameIn = el('input', { type: 'text', class: 'input ns-name', maxlength: 40, autocomplete: 'off', placeholder: T('name_ph'), 'aria-label': T('name_ph') });
    nameIn.value = st.name;
    const exSel = el('select', { class: 'input ns-select', 'aria-label': T('examples') });
    const viewPref = (() => { try { return localStorage.getItem('roomlights.nsView'); } catch (e) { return null; } })();
    st.view = viewPref ? viewPref === '1' : wide;
    const viewBtn = toggle('view', T('view3d'), T('view3d_hint'), st.view);
    const liveBtn = toggle('live', T('live'), T('live_hint'), !!(opts.handoff && opts.handoff.live));
    const calmBtn = toggle('calm', T('calm_safe'), T(songs ? 'calm_hint' : 'calm_hint_nosongs'), st.calm);
    const poolBtn = toggle('pool', T('pool'), st.genres.length ? T('pool_hint_g', { g: st.genres.join(', ') }) : T('pool_hint'), st.pool);
    // .ledshader files (ledshader.js): export the saved effect, import another into the library
    const expBtn = host.exportFx ? el('button', { type: 'button', class: 'btn btn-small ns-toggle ns-file', title: T('export_hint'), text: T('export') }) : null;
    const impBtn = host.importFx ? el('button', { type: 'button', class: 'btn btn-small ns-toggle ns-file', title: T('import_hint'), text: T('import') }) : null;
    const optsBtn = el('button', { type: 'button', class: 'btn ns-btn ns-opts-btn', 'aria-expanded': 'false', text: T('options') });
    const saveBtn = el('button', { type: 'button', class: 'btn btn-primary ns-btn ns-primary', text: st.id ? T('save_changes') : T('save'), title: T('save_hint') + T(songs ? 'colours_note' : 'colours_note_nosongs') });
    const closeBtn = el('button', { type: 'button', class: 'icon-only ns-icon', 'aria-label': T('close'), title: T('close') }, icon('i-close', '✕'));
    // screen readers get the full text; on screen a short form takes its place when the bar is short of room (fitStatus)
    const statusAll = el('span', { class: 'sr-only' }), statusSee = el('span', { 'aria-hidden': 'true' });
    const status = el('p', { class: 'ns-status', role: 'status', 'aria-live': 'polite' }, statusAll, statusSee);
    const sub = el('p', { class: 'ns-sub', text: st.id ? T('editing', { name: st.name }) : T('new_fx') });
    const tellTitle = () => { if (host.onTitle) host.onTitle(sub.textContent); };
    const edBox = el('div', { class: 'ns-editor' }, el('p', { class: 'ns-loading', text: T('loading') }));
    const viewBox = el('div', { class: 'ns-view', id: 'nsView', role: 'group', 'aria-label': T('view3d'), hidden: !st.view });
    const viewNote = el('p', { class: 'ns-view-note', hidden: true });
    // minimize and restore are one button, so the focus stays on it: a chevron in the preview's top bar, or the whole small bar
    const minBtn = el('button', { type: 'button', class: 'btn btn-small ns-view-min' });
    const line = (e, dir, key, help) => el('div', { class: 'ns-grip ns-grip-' + e, 'data-edge': e, role: 'separator', 'aria-orientation': dir, 'aria-controls': 'nsView', 'aria-label': T(key), 'data-help': help, tabindex: '0' });
    const grips = [line('n', 'horizontal', 'view_h', 'studio.view_h'), line('e', 'vertical', 'view_w', 'studio.view_w'),
      el('div', { class: 'ns-grip ns-grip-ne', 'data-edge': 'ne', role: 'slider', 'aria-controls': 'nsView', 'aria-label': T('view_wh'), 'data-help': 'studio.view_wh', tabindex: '0' }),
      line('s', 'horizontal', 'view_h', 'studio.view_h')];
    viewBox.append(viewNote, minBtn, ...grips);
    const body = el('div', { class: 'ns-body' }, edBox, viewBox);
    const mountIn = opts.mount || null;               // embedded in the page (the Editor tab) instead of an overlay
    const root = el('div', mountIn ? { class: 'ns ns-embedded', role: 'region', 'aria-label': T('title') }
      : { class: 'ns', role: 'dialog', 'aria-modal': 'true', 'aria-label': T('title') },
      el('header', { class: 'ns-bar' },
        el('div', { class: 'ns-title' }, el('h2', { text: T('title') }), sub),
        nameIn, exSel, optsBtn,
        el('div', { class: 'ns-toggles' }, viewBtn, liveBtn, calmBtn, songs ? poolBtn : null, expBtn, impBtn),
        el('div', { class: 'ns-end' }, status, saveBtn, closeBtn)),
      body);
    for (const k of ['dragover', 'drop']) {              // a file dropped beside the canvas must not open in the browser
      root.addEventListener(k, (e) => { if (!e.defaultPrevented && e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; } });
    }
    const madeInert = [];
    if (mountIn) {
      mountIn.append(root);
    } else {
      for (const kid of document.body.children) {        // keyboard and screen readers stay inside the studio
        if (kid === root || kid.id === 'toast' || kid.inert) continue;
        kid.inert = true; madeInert.push(kid);
      }
      document.body.append(root);
      document.documentElement.classList.add('ns-open');
    }
    let shown = true, mountedHidden = false;
    // reopened with "Show on the ceiling" on (language switch): nothing is sent until the user edits, so the
    // reopen can't take the ceiling back from whatever is on it now
    let holdPush = !!(opts.handoff && opts.handoff.live);

    let statusShort = '';
    function say(text, short, more) {
      if (statusAll.textContent !== text) statusAll.textContent = text;
      statusShort = short;
      status.title = [text, ...(more || []).filter((m) => m !== text)].join('\n');
      fitStatus();
    }
    function fitStatus() {                              // never cut: all of it, or the short form
      statusSee.textContent = statusAll.textContent;
      if (status.scrollWidth > status.clientWidth + 1 || nameIn.offsetWidth < 150) statusSee.textContent = statusShort;
    }
    if (window.ResizeObserver) { const ro = new ResizeObserver(fitStatus); for (const x of [root.querySelector('.ns-bar'), saveBtn, optsBtn]) ro.observe(x); }
    function setStatus() {
      const n = st.errors.length, general = st.errors.find((e) => e && e.node == null);
      status.dataset.state = n ? 'bad' : 'ok';
      let text = n ? (general ? general.message : T(n === 1 ? 'one_error' : 'n_errors', { n })) : (editor ? T('ok') : '');
      if (n && st.live) text += ' · ' + T('live_paused');
      optsBtn.textContent = T('options') + (st.live ? ' · ' + T('live_short') : '');   // folded toggles: still show it's live
      if (st.live) optsBtn.prepend(el('span', { class: 'dot is-on', 'aria-hidden': 'true' }));   // live: a red dot, the text stays --text
      optsBtn.classList.toggle('is-live', !!st.live);
      say(text, n ? T(n === 1 ? 'one_error_s' : 'errors_s', { n }) : text && T('ok_s'), st.errors.map((e) => e.message));
    }
    function keepDraft() {
      writeDraft(draftKey, { name: nameIn.value, graph: editor ? editor.getGraph() : st.graph, calm: st.calm, pool: st.pool,
        project: draftKey.slice(0, draftKey.indexOf('.')), groupNames, controlNames, refNames });
    }
    function changed() {
      holdPush = false;                                 // the user edited: live edits reach the ceiling again
      st.dirty = true; edits++;
      keepDraft();
      clearTimeout(vTimer);
      unchecked = true;
      vTimer = setTimeout(validate, 300);
    }
    // validate, then (only with a clean answer for the graph as it is now) push it to the ceiling
    let unchecked = true;                               // not checked by the server since the last edit (or since it opened)
    async function validate() {
      if (!editor) return;
      const seq = ++vSeq;
      const g = editor.getGraph();
      try {
        const r = await post('/api/graph/validate', { graph: g });
        if (seq !== vSeq || !editor) return;
        // a 400 (e.g. a graph version this server doesn't know, params that aren't an object): the server's
        // words become a graph-wide error, so the graph doesn't count as fine
        const detail = r.data && (typeof r.data.detail === 'string' ? r.data.detail : r.data.detail && r.data.detail.message);
        st.errors = (r.data && Array.isArray(r.data.errors)) ? r.data.errors
          : !r.ok ? [{ node: null, message: detail || T('bad_graph_n', { n: r.status }) }] : [];
        editor.setErrors(st.errors);
        setStatus();
        if (!st.errors.length) { st.good = g; if (st.live && !holdPush) pushLive(g); }
      } catch (e) { status.dataset.state = 'bad'; say(T('offline'), T('offline_s')); }
      if (seq === vSeq) unchecked = false;
    }
    function pushLive(g) {
      host.write('POST', '/api/manual', { scene: 'graph', graph: g, name: nameIn.value.trim() || T('new_fx') });
    }

    // ---- the project on the lights: an effect is saved into that project's library
    let home = host.project ? host.project() : null;    // where the open effect lives
    let foreign = null;                                 // {id, name}: a saved effect of a project that left the lights
    function saveLabel() {
      const cur = host.project ? host.project() : null;
      saveBtn.textContent = st.saving ? T('saving') : foreign ? T('save_new_in', { project: cur ? cur.name : '?' }) : st.id ? T('save_changes') : T('save');
      sub.textContent = foreign ? T('belongs', { project: foreign.name }) : st.id ? T('editing', { name: nameIn.value.trim() || st.name }) : T('new_fx');
      tellTitle();
    }
    function checkProject() {
      const cur = host.project ? host.project() : null;
      if (!cur) return;
      if (!home) { home = cur; return; }
      if (st.saving) return;                            // looked at again once the save is done
      if (cur.id === home.id) {                         // back on the lights: it's that effect again
        home = cur;                                     // (its name may have arrived since)
        if (foreign) { st.id = foreign.id; api.fx = st.id; foreign = null; saveLabel(); }
        return;
      }
      if (!st.id && !foreign) {                        // a new effect (or a copy) goes where the lights are: so does its draft
        const nk = draftOf(cur.id, draftKey.slice(draftKey.indexOf('.') + 1));
        if (nk !== draftKey) { const had = st.dirty; writeDraft(draftKey, null); draftKey = nk; if (had) keepDraft(); }
        home = cur; groupsChanged(); return;
      }
      if (!foreign && !st.dirty) {
        const why = T('closed_other', { name: nameIn.value.trim() || st.name, project: home.name, now: cur.name });
        host.toast(why);
        if (host.onClosedFor) host.onClosedFor(why);    // also said in the empty studio: the toast may be gone by then
        close({ quiet: true });
        return;
      }
      if (!foreign) {
        foreign = { id: st.id, name: home.name, pid: home.id }; st.id = null;
        api.fx = '' + foreign.id;                   // the Library's effect with that id (if any) is another one
        host.toast(T('belongs', { project: home.name }));
      }
      saveLabel();
      groupsChanged();
    }
    function groupsChanged() { if (editor) { refreshGroups(); refreshControls(); } }

    // ---- toggles and buttons
    const flip = (btn, key) => { st[key] = !st[key]; btn.setAttribute('aria-pressed', String(st[key])); keepDraft(); };
    liveBtn.addEventListener('click', () => { holdPush = false; flip(liveBtn, 'live'); setStatus(); if (st.live) validate(); });
    calmBtn.addEventListener('click', () => flip(calmBtn, 'calm'));
    poolBtn.addEventListener('click', () => flip(poolBtn, 'pool'));
    viewBtn.addEventListener('click', () => {
      flip(viewBtn, 'view');
      try { localStorage.setItem('roomlights.nsView', st.view ? '1' : '0'); } catch (e) { /* private mode */ }
      viewBox.hidden = !st.view;
      placeView();
      if (st.view) startView(); else stopView();
    });
    optsBtn.addEventListener('click', () => {
      const on = !root.classList.contains('ns-opts-open');
      root.classList.toggle('ns-opts-open', on);
      optsBtn.setAttribute('aria-expanded', String(on));
    });
    nameIn.addEventListener('input', () => { st.dirty = true; edits++; keepDraft(); });
    saveBtn.addEventListener('click', save);
    if (expBtn) expBtn.addEventListener('click', () => {
      if (!st.id || foreign) { host.toast(window.LedShader ? window.LedShader.str('export_unsaved') : '', true); return; }
      if (st.dirty && window.LedShader) host.toast(window.LedShader.str('saved_only'));
      host.exportFx({ id: st.id, name: nameIn.value.trim() || st.name });
    });
    if (impBtn) impBtn.addEventListener('click', () => host.importFx());
    closeBtn.addEventListener('click', () => close());
    root.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !e.defaultPrevented && e.target === nameIn && editor) { e.preventDefault(); editor.focus(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
    });

    let savingP = null;
    function save() { if (!savingP) savingP = doSave().finally(() => { savingP = null; }); return savingP; }
    async function doSave() {
      if (st.saving || !editor) return;
      checkProject();                                   // never save changes into a project that isn't this effect's
      if (open !== api) return;
      const name = nameIn.value.trim();
      if (!name) { host.toast(T('name_required'), true); nameIn.focus(); return; }
      // a new effect still called like the example it started from: ask for a name of its own first
      const exName = !st.id && (examplesCache || []).some((x) => x && x.name && x.name.trim().toLowerCase() === name.toLowerCase());
      if (exName) { host.toast(T('name_example', { name }), true); nameIn.focus(); nameIn.select(); return; }
      st.saving = true; saveBtn.disabled = true; closeBtn.disabled = true; saveBtn.textContent = T('saving');
      try {
        clearTimeout(vTimer);
        await validate();
        if (st.errors.length) { host.toast(T(st.errors.length === 1 ? 'one_error' : 'n_errors', { n: st.errors.length }), true); return; }
        const stamp = edits;
        const keep = fx && !copy && st.id === fx.id;      // editing a saved effect: keep what the studio has no field for
        const body = { name, scene: 'graph', graph: editor.getGraph(), calm_safe: st.calm, pool: st.pool, genres: st.genres,
          source: keep && fx.source ? fx.source : 'album', colors: keep && fx.colors && fx.colors.length ? fx.colors : host.colors(),
          speed: keep && Number.isFinite(fx.speed) ? fx.speed : 50, energy: keep && Number.isFinite(fx.energy) ? fx.energy : 50, audio: !!(keep && fx.audio) };
        if (keep && fx.description) body.description = fx.description;
        if (st.id) body.id = st.id;
        const before = new Set(host.fxIds ? host.fxIds() : []);
        const res = await host.write('POST', '/api/fx', body);
        if (!res) return;
        let id = res.saved_id || st.id;
        if (!id) {                                       // older server: the one id that wasn't there before
          const fresh = (res.fx || []).filter((f) => !f.builtin && !before.has(f.id));
          if (fresh.length === 1) id = fresh[0].id;
        }
        if (open !== api) { if (edits === stamp) writeDraft(draftKey, null); return; }   // closed meanwhile: only tidy its draft
        writeDraft(draftKey, null);
        if (id) { st.id = id; draftKey = draftOf(foreign ? (host.project() || {}).id : home0(), id); }
        if (foreign) { foreign = null; home = host.project ? host.project() : home; }   // saved as new: it lives here now
        if (edits === stamp) st.dirty = false; else keepDraft();   // edited while saving: keep those edits
        sub.textContent = T('editing', { name });
        tellTitle();
        if (st.id) { api.fx = st.id; api.copy = false; if (host.onSaved) host.onSaved(st.id); }   // it's this effect now
        host.toast(T('saved', { name }));
      } finally {
        st.saving = false; saveBtn.disabled = false; closeBtn.disabled = false;
        const now = st.id && host.saved ? host.saved(st.id) : null;
        if (now && !st.dirty) { savedSig = sigFx(now); st.graph0 = now.graph; }      // (ours: nothing to take)
        if (open === api) { saveLabel(); checkProject(); }
      }
    }

    // ---- live 3D preview of the draft (POST /api/graph/frame: every tube, 120 samples)
    let view = null, viewTimer = 0, viewBusy = false, layoutP = null, layoutSig = '', layoutKey = host.layoutKey ? host.layoutKey() : '';
    // another project on the lights, its devices changed, or the studio shows again (Setup may have moved
    // tubes): fetch the layout again and give it to the view if it differs
    async function refreshLayout() {
      layoutP = null;
      if (!view || st.min) return;                      // (minimized: asked for when it is brought back)
      const v = view;
      try {
        layoutP = getJSON('/api/layout');
        const layout = await layoutP;
        const sig = JSON.stringify(layout);
        if (view !== v || sig === layoutSig) return;
        let was = null;
        try { was = JSON.parse(layoutSig); } catch (e) { /* the first one */ }
        const same = was && was.tubes.length === layout.tubes.length && was.tubes.every((x, i) => x.mac === layout.tubes[i].mac && x.output === layout.tubes[i].output && x.n === layout.tubes[i].n);
        layoutSig = sig;
        if (same) { v.setLayout(layout, { keep: true }); return; }   // (a fixture turned, a tube moved: the camera stays)
        v.setLayout(layout);
        setTimeout(() => { if (view === v) v.frameAll(); }, 30);
      } catch (e) { layoutP = null; }
    }
    function checkLayout() {
      const k = host.layoutKey ? host.layoutKey() : '';
      if (k === layoutKey) return;
      layoutKey = k;
      refreshLayout();
    }
    const client = 'ns' + Math.random().toString(36).slice(2, 10);
    function note(text) {
      viewNote.textContent = text || ''; viewNote.hidden = !text;
      const bar = viewBox.querySelector('.ns-people');      // (its buttons may need two rows)
      viewNote.style.bottom = bar && !bar.hidden ? bar.offsetHeight + 16 + 'px' : '';
    }
    async function startView() {
      if (!shown || st.min) return;                     // hidden behind another tab: setVisible starts it; minimized: setMin
      if (view || !window.View3D || !st.view) { if (view) loopView(); return; }
      try {
        layoutP = layoutP || getJSON('/api/layout');
        const layout = await layoutP;
        if (!st.view || view || open !== api || !shown || st.min) return;
        layoutSig = JSON.stringify(layout);
        let settings = null;
        try { settings = JSON.parse(localStorage.getItem('roomlights.v3dStudio') || 'null'); } catch (e) { settings = null; }
        const S3 = window.View3D.strings || {};
        const v = window.View3D.mount(viewBox, {
          layout, compact: true, hint: false, settings: settings || { autoOrbit: false, camera: 'map' },   // top-down reads best for room-wide effects
          strings: (sv ? S3.sv : S3.en) || undefined,
          onSettingsChange: (s2) => { try { localStorage.setItem('roomlights.v3dStudio', JSON.stringify(s2)); } catch (e) { /* private */ } },
          onPersonDrag,
        });
        if (!v.supported) { note(T('view_unsupported')); return; }
        view = v;
        peopleBar.hidden = false;
        getJSON('/api/people').then(syncPeople).catch(() => { peopleBar.hidden = true; });   // older server: no people
        setTimeout(() => { if (view === v) { v.resize(); v.frameAll(); } }, 60);
        loopView();
      } catch (e) { layoutP = null; note(T('view_failed')); }   // a blip at the first show: try again next time
    }
    function loopView() {
      clearInterval(viewTimer);
      if (st.min) return;
      viewTimer = setInterval(tickView, 80);           // ~12 fps: plenty for calm effects
    }
    let aimed = false;
    async function tickView() {
      if (!view || st.min || viewBusy || document.hidden || !st.good) return;
      viewBusy = true;
      const g = st.good;
      try {
        const r = await post('/api/graph/frame', { graph: g, client });
        if (r.ok && r.data && Array.isArray(r.data.tubes)) {
          view.setFrame(r.data.tubes); note(r.data.error || (r.data.heads && !Object.keys(r.data.heads).length ? T('no_heads') : ''));
          if (r.data.heads || aimed) { aimed = !!r.data.heads; view.setHeads(r.data.heads || {}); }      // (the node Aim)
          if (Array.isArray(r.data.people)) view.setPeople(r.data.people);   // where the graph sees them now
        }
        else if (r.status === 400 && st.good === g) st.good = null;       // a saved effect that doesn't hold together: stop asking
        else if (r.status === 403) note(T('office_only'));
        else if (r.status === 404 || r.status === 405) { note(T('view_restart')); clearInterval(viewTimer); }
      } catch (e) { /* offline: try again next tick */ } finally { viewBusy = false; }
    }
    function stopView() {
      clearInterval(viewTimer);
      peopleBar.hidden = true;
      if (view) { try { view.destroy(); } catch (e) { /* ignore */ } view = null; }
    }

    // ---- its size, and minimized (ViewSize; .ns-view in node-studio.css): kept in this browser, apart for docked and stacked
    const SIZE_KEY = 'roomlights.nsViewSize';
    const size = { kept: ViewSize.read((() => { try { return localStorage.getItem(SIZE_KEY); } catch (e) { return null; } })()), mode: '', now: { w: 0, h: 0 }, lim: null };
    const keepSize = () => { try { localStorage.setItem(SIZE_KEY, JSON.stringify(size.kept)); } catch (e) { /* private mode */ } };
    // whenever the room for it may have changed, or what is wanted. The size chosen is kept though there is no room for it now
    function placeView() {
      if (!body.clientWidth || !body.clientHeight) return;      // (behind another tab)
      const stacked = getComputedStyle(viewBox).position !== 'absolute', mode = stacked ? 'stacked' : 'docked';
      if (mode !== size.mode) { size.mode = mode; size.now = { w: 0, h: 0 }; viewBox.classList.toggle('is-stacked', stacked); setMin(size.kept[mode].min); }
      const cv = stacked ? null : edBox.querySelector('.ge-canvas');       // (not there yet while the nodes load)
      const f = ViewSize.fit(size.kept[mode], stacked, { w: cv ? cv.clientWidth : body.clientWidth, h: body.clientHeight }, window.innerWidth);
      size.lim = f.lim;
      for (const g of grips) {
        const k = g.dataset.edge.includes('e') ? 'w' : 'h';
        g.setAttribute('aria-valuemin', f.lim[k].min); g.setAttribute('aria-valuemax', f.lim[k].max); g.setAttribute('aria-valuenow', f[k]);
        g.setAttribute('aria-valuetext', g.dataset.edge === 'ne' ? f.w + ' × ' + f.h + ' px' : f[k] + ' px');
      }
      if (f.w === size.now.w && f.h === size.now.h) return;
      size.now = { w: f.w, h: f.h };
      if (stacked) viewBox.style.setProperty('--ns-view-tall', f.h + 'px');
      else { viewBox.style.setProperty('--ns-view-w', f.w + 'px'); viewBox.style.setProperty('--ns-view-h', f.h + 'px'); }
      resized();
    }
    function resized() {
      if (!view || st.min || !st.view) return;
      view.resize();                                    // (now, not when the view notices: its picture would be blank for a frame)
      if (!(view.interactedAt() > 0)) view.frameAll();  // the whole room stays in it, until the camera is moved by hand
      if (!viewNote.hidden) note(viewNote.textContent);
    }
    function setSize(want, keep) { Object.assign(size.kept[size.mode], want); if (keep) keepSize(); placeView(); }
    function setMin(on) {
      st.min = on;
      viewBox.classList.toggle('is-min', on);
      const name = T(on ? 'view_restore' : 'view_min'), up = on !== (size.mode === 'stacked');
      minBtn.setAttribute('aria-label', name); minBtn.title = name;
      minBtn.replaceChildren(...(on ? [el('span', { text: T('view3d') })] : []), icon(up ? 'i-up' : 'i-down', up ? '▴' : '▾'));
      if (on) { clearInterval(viewTimer); return; }     // (the view is kept, with its camera; out of sight it doesn't draw)
      if (view) { refreshLayout(); resized(); if (shown) loopView(); } else if (size.lim) startView();      // (the first time the studio starts it itself)
    }
    minBtn.addEventListener('click', () => { size.kept[size.mode].min = !st.min; keepSize(); setMin(!st.min); minBtn.focus({ preventScroll: true }); });
    for (const g of grips) {
      const edge = g.dataset.edge;
      let from = null;                                  // the drag: where it began, and the size then
      g.addEventListener('pointerdown', (e) => {
        if (e.button || from) return;
        e.preventDefault(); g.focus({ preventScroll: true });
        from = { id: e.pointerId, x: e.clientX, y: e.clientY, now: size.now, mode: size.mode, moved: false };
        g.setPointerCapture(e.pointerId); g.classList.add('is-sizing');
      });
      g.addEventListener('pointermove', (e) => {
        if (!from || e.pointerId !== from.id || from.mode !== size.mode || (!from.moved && e.clientX === from.x && e.clientY === from.y)) return;
        from.moved = true;
        setSize(ViewSize.drag(size.kept[size.mode], from.now, edge, e.clientX - from.x, e.clientY - from.y, size.lim), false);
      });
      for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) g.addEventListener(t, (e) => {
        if (!from || e.pointerId !== from.id) return;
        if (from.moved) keepSize();
        from = null; g.classList.remove('is-sizing');
      });
      g.addEventListener('dblclick', () => setSize({ w: null, h: null }, true));
      g.addEventListener('keydown', (e) => {
        if (e.ctrlKey || e.altKey || e.metaKey) return;
        const want = ViewSize.key(size.kept[size.mode], size.now, edge, e.key, size.lim);
        if (want) { e.preventDefault(); setSize(want, true); }
      });
    }
    const roomSeen = window.ResizeObserver ? new ResizeObserver(() => placeView()) : null;
    if (roomSeen) roomSeen.observe(body); else window.addEventListener('resize', placeView);

    // ---- simulated people for the Person node (POST /api/people/sim: the server smooths and fades them,
    // and the graph - preview and ceiling - sees them). Handles in the 3D view drag them across the floor.
    const ppl = { list: [], walk: false, bounds: [[0, 0], [4.8, 3.9]], dragging: null, sending: false, again: false, timer: 0, any: !!(opts.handoff && opts.handoff.peopleAny), ver: 0, walkSlot: null };
    const addBtn = el('button', { type: 'button', class: 'btn btn-small ns-btn ns-people-btn', title: T('people_add') + ': ' + T('people_add_hint'), 'aria-label': T('people_add'), text: T('people_add_b') });
    const walkBtn = el('button', { type: 'button', class: 'btn btn-small btn-toggle ns-btn ns-people-btn', 'aria-pressed': 'false', title: T('people_walk_hint'), 'aria-label': T('people_walk'), text: T('people_walk_b') });
    const clearBtn = el('button', { type: 'button', class: 'btn btn-small ns-btn ns-people-btn', title: T('people_clear'), 'aria-label': T('people_clear'), text: T('people_clear_b') });
    const peopleBar = el('div', { class: 'ns-people', role: 'group', 'aria-label': T('people_group'), hidden: true }, addBtn, walkBtn, clearBtn);
    viewBox.append(peopleBar);
    placeView();
    const peopleCount = () => ppl.list.length + (ppl.walk ? 1 : 0);
    function touched() { ppl.ver++; paintPeople(); }   // a change made here (newer than any reply in flight)
    function paintPeople() {
      walkBtn.setAttribute('aria-pressed', String(ppl.walk));
      addBtn.disabled = peopleCount() >= 4;
      clearBtn.disabled = !peopleCount();
    }
    function syncPeople(s, stale) {
      if (!s || !Array.isArray(s.people)) return;
      if (view) view.setPeople(s.people);
      const w = s.people.find((p) => p.walker);
      ppl.walkSlot = w ? w.slot : null;
      if (stale) {   // changed here since that request: keep ours, only learn the slots the server gave new people
        const used = new Set(ppl.list.map((p) => p.slot));
        for (const p of ppl.list) {
          if (p.slot != null) continue;
          const q = s.people.find((r) => r.here && !r.walker && (r.src || 'sim') === 'sim' && !used.has(r.slot) && Math.abs(r.tx - p.x) < 0.01 && Math.abs(r.ty - p.y) < 0.01);
          if (q) { p.slot = q.slot; used.add(q.slot); }
        }
        return;
      }
      ppl.walk = !!s.walk;
      if (Array.isArray(s.bounds) && s.bounds.length === 2) ppl.bounds = s.bounds;
      const mine = ppl.dragging != null ? ppl.list.find((p) => p.slot === ppl.dragging) : null;
      ppl.list = s.people.filter((p) => p.here && !p.walker && (p.src || 'sim') === 'sim')
        .map((p) => (mine && p.slot === mine.slot ? mine : { slot: p.slot, x: isFinite(p.tx) ? p.tx : p.x, y: isFinite(p.ty) ? p.ty : p.y }));
      paintPeople();
    }
    async function sendPeople() {
      clearTimeout(ppl.timer); ppl.timer = 0;
      if (ppl.sending) { ppl.again = true; return; }
      ppl.sending = true;
      try {
        do {
          ppl.again = false;
          const ver = ppl.ver;
          ppl.any = true;
          const r = await post('/api/people/sim', { people: ppl.list, walk: ppl.walk });
          if (r.ok) syncPeople(r.data, ver !== ppl.ver || ppl.again);
        } while (ppl.again);
      } catch (e) { /* offline: the next change tries again */ } finally { ppl.sending = false; }
    }
    function onPersonDrag(slot, x, y, phase) {
      if (phase === 'remove') {
        ppl.list = ppl.list.filter((p) => p.slot !== slot);
        if (slot === ppl.walkSlot) ppl.walk = false;
        touched(); sendPeople();
        return;
      }
      if (phase === 'start') {
        ppl.dragging = slot;
        if (slot === ppl.walkSlot) ppl.walk = false;      // grabbing the walker takes over (the server stops it there)
      }
      const p = ppl.list.find((q) => q.slot === slot);
      if (p) { p.x = x; p.y = y; } else ppl.list.push({ slot, x, y });
      if (phase === 'end') { ppl.dragging = null; sendPeople(); }
      else if (!ppl.timer) ppl.timer = setTimeout(sendPeople, 70);   // ~14 updates a second while dragging
      touched();
    }
    addBtn.addEventListener('click', () => {
      if (peopleCount() >= 4) { host.toast(T('people_full'), true); return; }
      const [[x0, y0], [x1, y1]] = ppl.bounds, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      const taken = (x, y) => ppl.list.some((p) => Math.hypot(p.x - x, p.y - y) < 0.5);
      const spots = [[0, 0], [0.8, 0], [-0.8, 0], [0, 0.8], [0, -0.8], [0.8, 0.8], [-0.8, -0.8]];
      const [dx, dy] = spots.find(([a, b]) => !taken(cx + a, cy + b)) || [0, 0];
      ppl.list.push({ x: cx + dx, y: cy + dy });         // no slot: the server gives the lowest free one
      touched(); sendPeople();
    });
    walkBtn.addEventListener('click', () => { ppl.walk = !ppl.walk; touched(); sendPeople(); });
    clearBtn.addEventListener('click', () => { ppl.list = []; ppl.walk = false; touched(); sendPeople(); });

    // how.handoff: closed only to reopen right away (language switch): no toasts, people stay
    function close(how) {
      const handoff = !!(how && how.handoff);
      if (handoff || (how && how.quiet)) { /* the reopened studio carries on / the caller said why */ }
      else if (st.live) host.toast(T('still_live'));
      else if (st.dirty) host.toast(T('draft_kept'));
      clearTimeout(vTimer); stopView();
      if (roomSeen) roomSeen.disconnect(); else window.removeEventListener('resize', placeView);
      clearTimeout(ppl.timer);
      clearTimeout(mediaTimer);
      window.removeEventListener('focus', onWinFocus);
      if (ppl.any && !handoff) post('/api/people/sim', { people: [], walk: false }).catch(() => {});   // no phantom people left on the ceiling
      if (editor) { try { editor.destroy(); } catch (e) { /* ignore */ } editor = null; }
      root.remove();
      for (const kid of madeInert) kid.inert = false;
      if (!mountIn) document.documentElement.classList.remove('ns-open');
      open = null;
      if (!mountIn && prevFocus && prevFocus.focus) prevFocus.focus({ preventScroll: true });
      if (host.onClose) host.onClose();
    }

    // ---- examples picker
    function fillExamples(list) {
      exSel.replaceChildren(el('option', { value: '', text: T('examples') }), el('option', { value: '__blank', text: T('ex_blank') }),
        ...list.map((x) => el('option', { value: x.id, text: x.flashes ? T('ex_flashes', { name: x.name }) : x.name, title: x.description || '' })));
      exSel.value = '';
    }
    exSel.addEventListener('change', () => {
      const v = exSel.value;
      exSel.value = '';
      if (!v || !editor) return;
      const ex = v === '__blank' ? null : (examplesCache || []).find((x) => x.id === v);
      editor.setGraph(ex ? JSON.parse(JSON.stringify(ex.graph)) : null, { keepHistory: true });   // Ctrl+Z brings yours back
      const cur = nameIn.value.trim();
      if (!cur || cur === lastExample) { nameIn.value = ex ? ex.name : ''; nameIn.placeholder = T('name_ph'); }
      lastExample = ex ? ex.name : '';
      if (ex && ex.description) host.toast(ex.description);
      setTimeout(() => editor && editor.frameAll(), 30);
      changed();
    });

    // ---- load the schema and examples, then mount the editor
    (async () => {
      try {
        const gSeq = ++groupsSeq, cSeq = ++controlsSeq;
        const [schema, examples, g0, c0] = await Promise.all([schemaCache || getJSON('/api/nodes'), examplesCache || getJSON('/api/graph/examples').catch(() => []), fetchGroups(), fetchControls(litNow())]);
        schemaCache = schema; examplesCache = Array.isArray(examples) ? examples : [];
        if (gSeq === groupsSeq) takeGroups(g0);         // (a focus refetch meanwhile already set them)
        if (cSeq === controlsSeq && c0 !== undefined) takeControls(c0);
        if (open !== api) return;
        fillExamples(examplesCache);
        edBox.replaceChildren();
        let start = st.graph;
        if (!start) {   // a first-timer gets a small working example instead of an empty canvas
          const ex = examplesCache.find((x) => x.id === 'cells') || examplesCache[0];
          if (ex) { start = JSON.parse(JSON.stringify(ex.graph)); if (!nameIn.value) { nameIn.value = ex.name; lastExample = ex.name; } }
        }
        editor = window.GraphEditor.mount(edBox, {
          schema, graph: start, strings: sv ? GE_SV : undefined, previewInterval: 500, panel: edBox.clientWidth >= 760, groups, groupsHint: groupsHint(), groupName,
          controls, controlsHint: controlsHint(), controlName, refName, media: null, mediaText, uploadMedia, checkMedia, deleteMedia,
          listNdi: () => getJSON('/api/ndi').catch((e) => (e.message === '403' ? { remote: true, available: false, sources: [] } : null)),
          // keep framing and freshly placed nodes clear of the docked 3D viewport (bottom-left, wide layouts only)
          insets: (cv) => {                                   // cv = the canvas size (without the details panel)
            if (!st.view || viewBox.hidden || getComputedStyle(viewBox).position !== 'absolute') return {};   // stacked above, not docked
            const vw = viewBox.offsetWidth + 24, vh = viewBox.offsetHeight + 52;   // the corner it covers
            return cv.width * vh <= cv.height * vw ? { bottom: vh } : { left: vw };   // give up the smaller strip
          },
          onChange: changed,
          requestPreviews: async (g) => {                     // the last graph that holds together, like the 3D view
            for (let i = 0; i < 20 && unchecked; i++) await new Promise((ok) => setTimeout(ok, 50));
            if (st.errors.length && !st.good) return {};
            const sent = st.good || g;
            try {
              const r = await post('/api/graph/previews', { graph: sent, samples: 48 });
              if (r.status === 400 && st.good === sent) st.good = null;
              return r.ok ? r.data : {};
            } catch (e) { return {}; }
          },
        });
        if (roomSeen) roomSeen.observe(edBox.querySelector('.ge-canvas'));      // (its details panel opens and closes)
        placeView();
        refreshMedia();
        refreshGestures();
        mountedHidden = !shown;                          // built behind another tab: frame it again once it shows
        setTimeout(() => { if (editor) { editor.frameAll(); if (opts.focus !== false && shown) editor.focus(); validate(); } }, 30);
        if (st.view) startView();
      } catch (e) {
        edBox.replaceChildren(el('p', { class: 'ns-loading', text: T('load_failed') }));
      }
    })();

    // embedded: the page hides the studio while another tab is showing; the 3D preview stops meanwhile
    // (the graph editor pauses its own previews while hidden)
    // (the 3D view is kept, only its frame requests stop: its own render loop pauses while it's not on screen)
    function setVisible(v) {
      v = !!v;
      if (v === shown) return;
      shown = v;
      if (!v) { clearInterval(viewTimer); return; }
      placeView();
      if (editor) { refreshGroups(); refreshControls(); refreshMedia(); }   // back from Setup or Inputs: groups or controls may have changed
      if (view) refreshLayout();                         // ... and its tubes
      if (view) { loopView(); view.resize(); } else if (st.view) startView();
      if (editor && mountedHidden) { mountedHidden = false; setTimeout(() => editor && editor.frameAll(), 30); }
    }
    const api = { close, fx: fx ? fx.id : null, copy, setVisible, embedded: !!mountIn, onState: () => { checkProject(); checkLayout(); if (open === api) checkSaved(); },
      dirty: () => st.dirty, saving: () => st.saving, idle: () => savingP || Promise.resolve(),
      handoff: () => { const h = { live: st.live, peopleAny: ppl.any, good: st.good }; close({ handoff: true }); return h; } };
    tellTitle();
    return api;
  }

  if (window.Tips) { window.Tips.add('studio', { en: S_EN, sv: S_SV }); window.Tips.add('graph', { en: window.GraphEditor ? window.GraphEditor.strings : {}, sv: GE_SV }); }      // (hover help)
  window.NodeStudio = {
    open(opts) {
      opts = opts || {};
      if (!window.GraphEditor) return null;
      if (open) {
        const same = (opts.fx ? opts.fx.id : null) === open.fx && !!opts.copy === open.copy;
        if (same) return open;
        open.close();                                    // its draft is kept
      }
      open = studio(opts);
      return open;
    },
    isOpen: () => !!open,
  };
})();
