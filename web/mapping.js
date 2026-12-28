/* Lightshaders – Setup > Mapping (phase 3): where every strip hangs, drawn on a floor plan.

   The plan is a top view of the room: x to the right, y down, metres; z (below the ceiling) is typed in the
   inspector. Each strip gets a shape (shapes.js, the same maths as the server's shapes.py): a line, a path
   with bends or a ring/arc. Edits are a local draft with undo/redo; "Save mapping" sends it
   (PUT /api/projects/{id}/layout). Camera-scanned tubes (points without a shape) keep their points; moving or
   turning one stores an "adjust" ({move: [dx, dy, dz], turn: degrees}, at most 1 m and 45°, shapes.js) applied
   around the tube's centre. The office's mapping is read-only until "Unlock to adjust": then only those small
   moves of its scanned tubes, saved with {unlock: token} (the server keeps a copy of the file before the first).
   The 3D view (View3D) is bound with bindView(view): click a tube to select it, drag an arrow or use the keys.

   Mapping.init(host) once, host = {
     root (the panel element), lang(), announce(msg), toast(msg, isError), store {get, set},
     onChange() (the draft geometry changed: redraw the 3D view), onDirty() (saved/unsaved changed),
     onSaved(layout) (the server's layout after a save), duplicate() (the office: the duplicate flow),
     goDevices(), ask(opts) -> Promise }
   Mapping.load(pid, layout, {office}), setVisible(bool), setColours(hex tubes | null), setLang(),
   isDirty(), save() -> Promise<bool>, discard(), viewLayout() (the draft as a layout for View3D),
   planModel() and createPlanView(box, opts) for the Groups panel, slot() (where the 3D view goes), bindView(view),
   select(key) (another panel picks a strip), unlocked().
   host.locateButton(mac, output) -> a Locate button kept up to date by projects.js.
   A DMX fixture of one pixel is placed at a point and has a mounting (turn, tip, spin: fixture3d.js); the plan shows
   where its beam goes. host.goPatch(mac): its pan and tilt are held in Outputs › Patch. */
(function () {
  'use strict';

  const STR = {
    en: {
      tools: 'Drawing tools', t_select: 'Select', t_line: 'Line', t_path: 'Path', t_ring: 'Ring',
      t_select_k: 'Select and move points (V)', t_line_k: 'Draw a straight line (L)',
      t_path_k: 'Draw a path with bends (P)', t_ring_k: 'Draw a ring or an arc (R)',
      pick_first: 'Pick a strip on the left first: drawing places the selected strip.',
      snap: 'Snap', snap_off: 'Off', snap_ends: 'Snap to tube ends', snap_ends_k: 'Points jump onto the ends of other tubes',
      undo: 'Undo', redo: 'Redo', undo_k: 'Undo (Ctrl+Z)', redo_k: 'Redo (Ctrl+Y)',
      nothing_undo: 'Nothing to undo', nothing_redo: 'Nothing to redo',
      fit: 'Fit', fit_k: 'Show the whole room (F)',
      strips: 'Strips', n_mapped: '{m} of {n} strips placed', strip_n: 'Strip {n}', leds: '{n} LEDs',
      st_drawn: 'Drawn', st_scanned: 'Scanned', st_none: 'Not mapped', st_edited: 'changed, not saved yet',
      plan_label: 'Floor plan, seen from above: x runs to the right, y runs down, in metres. Arrow keys move the selection, Tab picks the next point.',
      axis_x: 'x', axis_y: 'y', metres: 'm',
      help_none: 'Pick a strip on the left, then draw where it hangs with Line, Path, Ring or Vertical.',
      help_unmapped: '{strip} isn’t placed yet: choose Line, Path, Ring or Vertical above, then click on the plan.',
      help_drawn: 'Drag the points, or drag the tube to move it. Tab picks the next point, arrow keys move it. Delete removes a path point; on a line (or a path of two points) it unmaps the strip. In the 3D view, drag an arrow to move the whole tube in x, y or z.',
      hint3d: 'Click a tube, drag an arrow · arrow keys, PgUp/PgDn, [ ]',
      hint3d_keys: 'Click a tube to select it. Drag an arrow to move it in 1 cm steps (Shift: 10 cm, Alt: no steps). Arrow keys move it 1 cm, PageUp and PageDown move it up and down, [ and ] turn it 1° (Shift: 10 cm and 5°). Ctrl+Z undoes.',
      help_scanned: '{strip} was placed by a camera scan. Drag it, or use the arrow keys (1 cm, Shift 10 cm) and [ ] to turn it (1°, Shift 5°); drawing replaces it.',
      help_line0: 'Line for {strip}: click where LED 0 is, then where the line ends (or drag).',
      help_line1: 'Now click where the line ends. Esc cancels.',
      help_path0: 'Path for {strip}: click at each corner, starting where LED 0 is.',
      help_path1_1: '1 point. Click the next corner; double-click or Enter finishes, Backspace takes back a point, Esc cancels.',
      help_path1: '{n} points. Click the next corner; double-click or Enter finishes, Backspace takes back a point, Esc cancels.',
      help_ring0: 'Ring for {strip}: click the centre.',
      help_ring1: 'Now click a point on the ring: LED 0 starts there. Esc cancels.',
      help_replace: 'This replaces its current shape.',
      help_office: 'Click a tube to see which strip it is.',
      office_note: 'Mapped with a camera scan and read-only. Unlock it to move a tube that sits slightly wrong, by up to 1 m and 45°; drawing and unmapping stay off. To change more, duplicate the project and edit the copy.', duplicate: 'Duplicate…',
      unlock: 'Unlock to adjust', lock: 'Lock',
      office_unlocked: 'Unlocked: drag a tube on the plan, or select it and use the arrow keys (1 cm, Shift 10 cm) and [ ] (turn 1°, Shift 5°). In the 3D view, drag the arrows. At most 1 m and 45° from where the scan put it. The first save keeps a copy of the scan’s file.',
      lock_title: 'Lock the mapping again?', lock_text: 'The changes that aren’t saved go back.', lock_go: 'Discard and lock',
      office_save_title: 'Save the office’s mapping?', office_save_text: 'The tubes you moved are saved in mapping/layout.json, and the ceiling follows if Our office is on the lights. The file as it is now is kept as mapping/layout.before-<date>.json first.', office_save_go: 'Save',
      office_saved: 'Saved. The scan before the change is kept as mapping/{file}.',
      limit: 'A scanned tube moves at most 1 m and turns at most 45° from where the scan put it.',
      adjust: 'Moved from the scan', adj_turn: 'Turn', adjust_hint: 'How far the tube was moved and turned (around its centre, clockwise on the plan) from where the scan put it. At most 1 m and 45°.',
      adjust_reset: 'Back to the scan', bad_turn: 'Give −45° to 45°.', bad_move: 'At most 1 m in all.',
      help_unlocked: '{strip}: drag it, or use the arrow keys (1 cm, Shift 10 cm) and [ ] to turn it (1°, Shift 5°).',
      no_sel: 'Nothing selected. Pick a strip in the list or click a tube on the plan.',
      help_none_fx: 'Pick a fixture or a strip on the left. A fixture is placed with Place and one click; a strip is drawn with Line, Path, Ring or Vertical.',
      no_sel_fx: 'Nothing selected. Pick a fixture or a strip in the list, or click it on the plan.', strips_fx: 'Strips and fixtures', n_placed: '{m} of {n} placed',
      leds_virtual: 'Change the LED count in Devices.', leds_real: 'The controller reports the LED count.',
      k_line: 'Line', k_path: 'Path', k_arc: 'Ring / arc', k_scanned: 'Scanned points', k_none: 'Not mapped',
      none_text: 'Choose Line, Path, Ring or Vertical in the toolbar and click on the plan. Or start from a shape and type its numbers:',
      start_line: 'Start with a line', start_path: 'Start with a path', start_ring: 'Start with a ring',
      scanned_text: 'Points from a camera scan. Moving or turning the tube keeps them and stores how far it moved; drawing replaces them.',
      pt_a: 'Point A', pt_b: 'Point B', pt_n: 'Point {n}', centre: 'Centre', radius: 'Radius', start: 'Start', sweep: 'Sweep',
      led0_at: 'LED 0 is at {p}.', led0_a: 'point A', led0_b: 'point B', led0_first: 'point 1', led0_last: 'the last point',
      led0_arc: 'LED 0 is at the start angle; the LEDs run with the sweep.', led0_arc_rev: 'Reversed: LED 0 is at the end of the sweep.',
      sweep_hint: '360° is a full ring. Positive goes clockwise on the plan.',
      height: 'Height below the ceiling', height_all: 'For every point', mixed: 'mixed',
      length: '{len} m long, {gap} cm between LEDs',
      reverse: 'Reverse', reverse_on: 'Reversed: the data runs from the other end.', reverse_off: 'Flip it if the LEDs run the wrong way.',
      add_point: 'Add a point', remove_point: 'Remove point', unmap: 'Unmap', unmap_k: 'Unmap (Delete)',
      room: 'Room', room_w: 'Width (x)', room_d: 'Depth (y)', room_h: 'Height', room_hint: 'Floor to ceiling. Width and depth draw the walls on the plan.',
      room_both: 'Give both the width and the depth.', room_range: 'Give 0.1 to 1000 m.', room_hrange: 'Give 0.1 to 100 m.',
      save: 'Save mapping', discard: 'Discard changes', unsaved: 'Unsaved changes', saved: 'All changes saved',
      saving: 'Saving…', nothing_save: 'Nothing to save yet', saved_toast: 'Mapping saved.', discarded: 'Changes discarded.',
      discard_title: 'Discard the mapping changes?', discard_text: 'Everything you changed since the last save goes back.', discard_go: 'Discard',
      phone: 'The mapping is edited on a computer: the floor plan needs a bigger screen. Here you can see which strips are placed, and the room in 3D.',
      empty: 'Add a device first: its strips show up here, ready to place on the plan.', go_devices: 'Go to Devices',
      sel_none: 'No strip selected.', sel: 'Selected: {strip}, {what}.', sel_pt: '{pt} at x {x}, y {y}, z {z} m.',
      drawn: 'Placed {strip}.', unmapped: '{strip} is no longer mapped. Ctrl+Z brings it back.', removed_pt: 'Removed a point.',
      undone: 'Undone.', redone: 'Redone.', undone_what: 'Undid: {what}', redone_what: 'Redid: {what}', snap_end: 'end of {name}', loading: 'Loading the mapping…', view3d: '3D view',
      bad_num: 'Type a number.', bad_coord: 'Give −1000 to 1000 m.', bad_radius: 'Give 0.01 to 500 m.',
      bad_sweep: 'Give −360° to 360°, at least 0.4° either way.', bad_short: 'A tube must be at least 1 cm long.',
      too_short: 'Too short: a tube must be at least 1 cm long. Try again.',
      x: 'x', y: 'y', z: 'z', save_err: 'Not saved: {msg}', points_max: 'A path has at most 256 points.',
      t_vertical: 'Vertical', t_vertical_k: 'Place a vertical strip: click where it hangs (U)',
      help_vertical0: 'Vertical strip for {strip}: click where it hangs. Then set its top and bottom heights on the right.',
      start_vertical: 'Start with a vertical strip', vertical_done: 'Placed {strip} upright. Set the heights of point A (top) and point B (bottom) on the right.',
      vertical_note: 'Vertical: A and B share x and y. Their heights (z) set where it starts and ends; drag it on the plan to move it.',
      inspector: 'Details', pane_insp: 'Details', pane_3d: '3D view', panes: 'Beside the plan',
      above: '= {h} m above the floor', rm_pick: 'Pick a point first (a path needs at least two)',
      start_this: 'start of this path', keys: 'Mouse and keys', keys_list: 'Ctrl + scroll (or pinch): zoom|Space + drag, or drag with the middle button: pan|Alt while placing a point: no snapping|F: show the whole room|V, L, P, R, U: the tools|Tab or [ ]: next point; arrow keys move it (Shift: ×10)|A scanned tube: arrow keys move it 1 cm, [ ] turn it 1° (Shift: 10 cm, 5°)|A DMX fixture: arrow keys move it, [ ] turn it 1° (Shift: ×10, 5°)|Delete: remove a point|Ctrl+Z, Ctrl+Y: undo, redo|3D view: click a tube to select it, drag an arrow to move it (Shift: 10 cm, Alt: no steps)|3D view, a tube selected: arrow keys move it 1 cm, PageUp and PageDown up and down, [ ] turn it 1° (Shift: ×10 and 5°)',
      wheel_hint: 'Ctrl + scroll to zoom', save_short: 'Save', discard_short: 'Discard', unsaved_short: 'Unsaved', saved_short: 'Saved',
      help_one: '{strip} is one pixel and isn’t placed yet: choose Vertical above and click once on the plan.', one_text: 'One pixel: choose Vertical in the toolbar and click once on the plan.', leds_1: '1 LED', one_len: 'One pixel, in the middle of the line.',
      fx: 'DMX fixture', fx_all: 'DMX fixtures', st_placed: 'Placed', t_place: 'Place', t_place_k: 'Place the fixture: click where it is mounted (U)', fx_tool_no: 'A fixture is a point: use Place',
      help_place0: 'Place {strip}: click where it is mounted.', help_fixture: 'Drag the fixture to move it; [ and ] turn it. Set how it hangs and which way it faces on the right. The line on the plan runs to where the middle of its beam lands.',
      help_unplaced: '{strip} isn’t placed yet: choose Place above and click on the plan.', place_text: 'Choose Place in the toolbar and click on the plan, or:', start_place: 'Place it in the middle of the plan',
      fx_placed: 'Placed {strip}. Set its height and mounting on the right.', pos: 'Position', mount: 'Mounting', m_turn: 'Turn', m_tip: 'Tip', m_spin: 'Spin', hanging: 'Hanging', standing: 'Standing',
      mount_hint: 'Turn: around the vertical, clockwise on the plan. Tip: 0° hanging, 90° with the beam level towards its front, 180° standing. Spin: around its own axis. The front is the side the beam tips towards when tilt is below 0°. Hanging with Turn at 0° it faces the bottom of the plan; standing it faces the top.',
      bad_angle: 'Give −360° to 360°.', aim: 'Where it points', aim_held: 'Pan {p}, tilt {t}: held in the Patch, or the profile’s home values.', aim_pan: 'Pan {p}: held in the Patch, or the profile’s home value.', aim_tilt: 'Tilt {t}: held in the Patch, or the profile’s home value.',
      aim_static: 'It has no pan or tilt.', aim_floor: 'The middle of its beam ({b}) lands on the floor at x {x}, y {y}, {d} m from the lens.', aim_ceiling: 'The middle of its beam ({b}) lands on the ceiling at x {x}, y {y}, {d} m from the lens.',
      aim_never: 'Its beam ({b}) is close to level: it lands on neither the floor nor the ceiling within 30 m.',
      aim_above: 'Its beam ({b}) points up, but its lens is at the ceiling or above it. A fixture standing on the floor has z = {h}: z is the height below the ceiling.',
      aim_below: 'Its beam ({b}) points down, but its lens is at the floor or below it. z is the height below the ceiling, and the floor is at {h}.',
      aim_out: 'That is outside the room: the 3D view has no walls that stop a beam.', aim_room: 'The floor is taken as {h} m below the ceiling. Give the room’s height below to change that.', go_patch: 'Change in the Patch',
      same_mount: 'Use this mounting for all {n} with this profile', same_hang: 'Use this mounting for the {n} hanging ones with this profile', same_stand: 'Use this mounting for the {n} standing ones with this profile', same_done: 'The mounting is now the same on {n} fixtures.', sel_fx: 'Selected: {strip}, DMX fixture at x {x}, y {y}, z {z} m, turn {a}, tip {b}, spin {c}.',
    },
    sv: {
      tools: 'Ritverktyg', t_select: 'Välj', t_line: 'Linje', t_path: 'Bana', t_ring: 'Ring',
      t_select_k: 'Välj och flytta punkter (V)', t_line_k: 'Rita en rak linje (L)',
      t_path_k: 'Rita en bana med knyckar (P)', t_ring_k: 'Rita en ring eller en båge (R)',
      pick_first: 'Välj en slinga till vänster först: det du ritar placerar den valda slingan.',
      snap: 'Fäst', snap_off: 'Av', snap_ends: 'Fäst mot rörändar', snap_ends_k: 'Punkter hoppar till ändarna på andra rör',
      undo: 'Ångra', redo: 'Gör om', undo_k: 'Ångra (Ctrl+Z)', redo_k: 'Gör om (Ctrl+Y)',
      nothing_undo: 'Inget att ångra', nothing_redo: 'Inget att göra om',
      fit: 'Anpassa', fit_k: 'Visa hela rummet (F)',
      strips: 'Slingor', n_mapped: '{m} av {n} slingor placerade', strip_n: 'Slinga {n}', leds: '{n} lysdioder',
      st_drawn: 'Ritad', st_scanned: 'Skannad', st_none: 'Inte placerad', st_edited: 'ändrad, inte sparad än',
      plan_label: 'Planritning sedd ovanifrån: x går åt höger, y nedåt, i meter. Piltangenterna flyttar det valda, Tab väljer nästa punkt.',
      axis_x: 'x', axis_y: 'y', metres: 'm',
      help_none: 'Välj en slinga till vänster och rita sedan var den hänger med Linje, Bana, Ring eller Lodrät.',
      help_unmapped: '{strip} är inte placerad än: välj Linje, Bana, Ring eller Lodrät ovan och klicka sedan på planen.',
      help_drawn: 'Dra i punkterna, eller dra i röret för att flytta det. Tab väljer nästa punkt, piltangenterna flyttar den. Delete tar bort en punkt på en bana; på en linje (eller en bana med två punkter) tar den bort placeringen. I 3D-vyn flyttar du hela röret i x, y eller z genom att dra i en pil.',
      hint3d: 'Klicka på ett rör, dra i en pil · piltangenter, PgUp/PgDn, [ ]',
      hint3d_keys: 'Klicka på ett rör för att välja det. Dra i en pil för att flytta det i steg om 1 cm (Skift: 10 cm, Alt: utan steg). Piltangenterna flyttar det 1 cm, PageUp och PageDown flyttar det upp och ned, [ och ] vrider det 1° (Skift: 10 cm och 5°). Ctrl+Z ångrar.',
      help_scanned: '{strip} placerades med en kameraskanning. Dra den, eller använd piltangenterna (1 cm, Skift 10 cm) och [ ] för att vrida den (1°, Skift 5°); att rita ersätter den.',
      help_line0: 'Linje för {strip}: klicka där lysdiod 0 sitter och sedan där linjen slutar (eller dra).',
      help_line1: 'Klicka nu där linjen slutar. Esc avbryter.',
      help_path0: 'Bana för {strip}: klicka i varje hörn, med början där lysdiod 0 sitter.',
      help_path1_1: '1 punkt. Klicka i nästa hörn; dubbelklicka eller tryck Enter för att bli klar, Backsteg tar tillbaka en punkt, Esc avbryter.',
      help_path1: '{n} punkter. Klicka i nästa hörn; dubbelklicka eller tryck Enter för att bli klar, Backsteg tar tillbaka en punkt, Esc avbryter.',
      help_ring0: 'Ring för {strip}: klicka i mitten.',
      help_ring1: 'Klicka nu på en punkt på ringen: lysdiod 0 börjar där. Esc avbryter.',
      help_replace: 'Det ersätter formen den har nu.',
      help_office: 'Klicka på ett rör för att se vilken slinga det är.',
      office_note: 'Placerat med en kameraskanning och skrivskyddat. Lås upp för att flytta ett rör som sitter lite fel, upp till 1 m och 45°; att rita och ta bort placeringar går inte. För att ändra mer, duplicera projektet och ändra i kopian.', duplicate: 'Duplicera…',
      unlock: 'Lås upp för att justera', lock: 'Lås',
      office_unlocked: 'Upplåst: dra ett rör på planen, eller välj det och använd piltangenterna (1 cm, Skift 10 cm) och [ ] (vrid 1°, Skift 5°). I 3D-vyn drar du i pilarna. Högst 1 m och 45° från där skanningen satte det. Första sparningen behåller en kopia av skanningens fil.',
      lock_title: 'Låsa placeringen igen?', lock_text: 'Ändringarna som inte är sparade går tillbaka.', lock_go: 'Släng och lås',
      office_save_title: 'Spara kontorets placering?', office_save_text: 'Rören du flyttat sparas i mapping/layout.json, och taket följer med om Vårt kontor är på lamporna. Filen som den är nu sparas först som mapping/layout.before-<datum>.json.', office_save_go: 'Spara',
      office_saved: 'Sparat. Skanningen från före ändringen finns kvar som mapping/{file}.',
      limit: 'Ett skannat rör flyttas högst 1 m och vrids högst 45° från där skanningen satte det.',
      adjust: 'Flyttat från skanningen', adj_turn: 'Vridning', adjust_hint: 'Hur långt röret flyttats och vridits (runt sin mitt, medurs på planen) från där skanningen satte det. Högst 1 m och 45°.',
      adjust_reset: 'Tillbaka till skanningen', bad_turn: 'Ange −45° till 45°.', bad_move: 'Högst 1 m sammanlagt.',
      help_unlocked: '{strip}: dra den, eller använd piltangenterna (1 cm, Skift 10 cm) och [ ] för att vrida den (1°, Skift 5°).',
      no_sel: 'Inget valt. Välj en slinga i listan eller klicka på ett rör på planen.',
      help_none_fx: 'Välj en armatur eller en slinga till vänster. En armatur placeras med Placera och ett klick; en slinga ritas med Linje, Bana, Ring eller Lodrät.',
      no_sel_fx: 'Inget valt. Välj en armatur eller en slinga i listan, eller klicka på den på planen.', strips_fx: 'Slingor och armaturer', n_placed: '{m} av {n} placerade',
      leds_virtual: 'Ändra antalet lysdioder under Enheter.', leds_real: 'Styrenheten anger antalet lysdioder.',
      k_line: 'Linje', k_path: 'Bana', k_arc: 'Ring / båge', k_scanned: 'Skannade punkter', k_none: 'Inte placerad',
      none_text: 'Välj Linje, Bana, Ring eller Lodrät i verktygsraden och klicka på planen. Eller börja med en form och skriv in dess mått:',
      start_line: 'Börja med en linje', start_path: 'Börja med en bana', start_ring: 'Börja med en ring',
      scanned_text: 'Punkter från en kameraskanning. Att flytta eller vrida röret behåller dem och sparar hur långt det flyttats; att rita ersätter dem.',
      pt_a: 'Punkt A', pt_b: 'Punkt B', pt_n: 'Punkt {n}', centre: 'Mitt', radius: 'Radie', start: 'Start', sweep: 'Vinkel',
      led0_at: 'Lysdiod 0 sitter vid {p}.', led0_a: 'punkt A', led0_b: 'punkt B', led0_first: 'punkt 1', led0_last: 'sista punkten',
      led0_arc: 'Lysdiod 0 sitter vid startvinkeln; lysdioderna följer vinkeln.', led0_arc_rev: 'Omvänd: lysdiod 0 sitter i slutet av vinkeln.',
      sweep_hint: '360° är en hel ring. Positiv går medurs på planen.',
      height: 'Höjd under taket', height_all: 'För alla punkter', mixed: 'olika',
      length: '{len} m lång, {gap} cm mellan lysdioderna',
      reverse: 'Vänd', reverse_on: 'Omvänd: datan går från andra änden.', reverse_off: 'Vänd den om lysdioderna går åt fel håll.',
      add_point: 'Lägg till en punkt', remove_point: 'Ta bort punkten', unmap: 'Ta bort placeringen', unmap_k: 'Ta bort placeringen (Delete)',
      room: 'Rummet', room_w: 'Bredd (x)', room_d: 'Djup (y)', room_h: 'Höjd', room_hint: 'Golv till tak. Bredd och djup ritar väggarna på planen.',
      room_both: 'Ange både bredd och djup.', room_range: 'Ange 0,1 till 1000 m.', room_hrange: 'Ange 0,1 till 100 m.',
      save: 'Spara placeringen', discard: 'Släng ändringarna', unsaved: 'Osparade ändringar', saved: 'Allt är sparat',
      saving: 'Sparar…', nothing_save: 'Inget att spara än', saved_toast: 'Placeringen är sparad.', discarded: 'Ändringarna slängdes.',
      discard_title: 'Slänga ändringarna i placeringen?', discard_text: 'Allt du ändrat sedan du sparade senast går tillbaka.', discard_go: 'Släng',
      phone: 'Placeringen ändras på en dator: planritningen behöver en större skärm. Här ser du vilka slingor som är placerade, och rummet i 3D.',
      empty: 'Lägg till en enhet först: dess slingor dyker upp här, redo att placeras på planen.', go_devices: 'Gå till Enheter',
      sel_none: 'Ingen slinga vald.', sel: 'Vald: {strip}, {what}.', sel_pt: '{pt} vid x {x}, y {y}, z {z} m.',
      drawn: 'Placerade {strip}.', unmapped: '{strip} är inte placerad längre. Ctrl+Z tar tillbaka den.', removed_pt: 'Tog bort en punkt.',
      undone: 'Ångrat.', redone: 'Gjort om.', undone_what: 'Ångrade: {what}', redone_what: 'Gjorde om: {what}', snap_end: 'änden av {name}', loading: 'Laddar placeringen…', view3d: '3D-vy',
      bad_num: 'Skriv ett tal.', bad_coord: 'Ange −1000 till 1000 m.', bad_radius: 'Ange 0,01 till 500 m.',
      bad_sweep: 'Ange −360° till 360°, minst 0,4° åt något håll.', bad_short: 'Ett rör måste vara minst 1 cm långt.',
      too_short: 'För kort: ett rör måste vara minst 1 cm långt. Försök igen.',
      x: 'x', y: 'y', z: 'z', save_err: 'Inte sparat: {msg}', points_max: 'En bana har högst 256 punkter.',
      t_vertical: 'Lodrät', t_vertical_k: 'Placera en lodrät slinga: klicka där den hänger (U)',
      help_vertical0: 'Lodrät slinga för {strip}: klicka där den hänger. Ställ sedan in dess övre och nedre höjd till höger.',
      start_vertical: 'Börja med en lodrät slinga', vertical_done: 'Placerade {strip} lodrätt. Ställ in höjden för punkt A (överst) och punkt B (nederst) till höger.',
      vertical_note: 'Lodrät: A och B har samma x och y. Deras höjder (z) anger var den börjar och slutar; dra den på planen för att flytta den.',
      inspector: 'Detaljer', pane_insp: 'Detaljer', pane_3d: '3D-vy', panes: 'Bredvid planen',
      above: '= {h} m över golvet', rm_pick: 'Välj en punkt först (en bana behöver minst två)',
      start_this: 'början av den här banan', keys: 'Mus och tangenter', keys_list: 'Ctrl + scroll (eller nyp): zooma|Mellanslag + dra, eller dra med mittenknappen: panorera|Alt när du sätter en punkt: utan att fästa|F: visa hela rummet|V, L, P, R, U: verktygen|Tab eller [ ]: nästa punkt; piltangenterna flyttar den (Skift: ×10)|Ett skannat rör: piltangenterna flyttar det 1 cm, [ ] vrider det 1° (Skift: 10 cm, 5°)|En DMX-armatur: piltangenterna flyttar den, [ ] vrider den 1° (Skift: ×10, 5°)|Delete: ta bort en punkt|Ctrl+Z, Ctrl+Y: ångra, gör om|3D-vyn: klicka på ett rör för att välja det, dra i en pil för att flytta det (Skift: 10 cm, Alt: utan steg)|3D-vyn, ett rör valt: piltangenterna flyttar det 1 cm, PageUp och PageDown upp och ned, [ ] vrider det 1° (Skift: ×10 och 5°)',
      wheel_hint: 'Ctrl + scroll för att zooma', save_short: 'Spara', discard_short: 'Släng', unsaved_short: 'Osparat', saved_short: 'Sparat',
      help_one: '{strip} är en pixel och är inte placerad än: välj Lodrät ovan och klicka en gång på planen.', one_text: 'En pixel: välj Lodrät i verktygsraden och klicka en gång på planen.', leds_1: '1 lysdiod', one_len: 'En pixel, mitt på linjen.',
      fx: 'DMX-armatur', fx_all: 'DMX-armaturer', st_placed: 'Placerad', t_place: 'Placera', t_place_k: 'Placera armaturen: klicka där den är monterad (U)', fx_tool_no: 'En armatur är en punkt: använd Placera',
      help_place0: 'Placera {strip}: klicka där den är monterad.', help_fixture: 'Dra armaturen för att flytta den; [ och ] vrider den. Ställ in hur den hänger och åt vilket håll den är vänd till höger. Linjen på planen går dit mitten av strålen träffar.',
      help_unplaced: '{strip} är inte placerad än: välj Placera ovan och klicka på planen.', place_text: 'Välj Placera i verktygsraden och klicka på planen, eller:', start_place: 'Placera den mitt på planen',
      fx_placed: 'Placerade {strip}. Ställ in höjd och montering till höger.', pos: 'Position', mount: 'Montering', m_turn: 'Vridning', m_tip: 'Lutning', m_spin: 'Rotation', hanging: 'Hängande', standing: 'Stående',
      mount_hint: 'Vridning: runt lodlinjen, medurs på planen. Lutning: 0° hängande, 90° med strålen vågrätt framåt, 180° stående. Rotation: runt sin egen axel. Framsidan är sidan strålen lutar mot när tilt är under 0°. Hängande med Vridning 0° är den vänd mot planens nederkant, stående mot överkanten.',
      bad_angle: 'Ange −360° till 360°.', aim: 'Vart den pekar', aim_held: 'Pan {p}, tilt {t}: hålls i Patchen, eller profilens hemvärden.', aim_pan: 'Pan {p}: hålls i Patchen, eller profilens hemvärde.', aim_tilt: 'Tilt {t}: hålls i Patchen, eller profilens hemvärde.',
      aim_static: 'Den har varken pan eller tilt.', aim_floor: 'Mitten av strålen ({b}) träffar golvet vid x {x}, y {y}, {d} m från linsen.', aim_ceiling: 'Mitten av strålen ({b}) träffar taket vid x {x}, y {y}, {d} m från linsen.',
      aim_never: 'Strålen ({b}) är nästan vågrät: den träffar varken golvet eller taket inom 30 m.',
      aim_above: 'Strålen ({b}) pekar uppåt, men linsen sitter vid taket eller ovanför det. En armatur som står på golvet har z = {h}: z är höjden under taket.',
      aim_below: 'Strålen ({b}) pekar nedåt, men linsen sitter vid golvet eller under det. z är höjden under taket, och golvet ligger på {h}.',
      aim_out: 'Det är utanför rummet: 3D-vyn har inga väggar som stoppar en stråle.', aim_room: 'Golvet antas ligga {h} m under taket. Ange rummets höjd nedan för att ändra det.', go_patch: 'Ändra i Patchen',
      same_mount: 'Använd monteringen för alla {n} med den här profilen', same_hang: 'Använd monteringen för de {n} hängande med den här profilen', same_stand: 'Använd monteringen för de {n} stående med den här profilen', same_done: 'Monteringen är nu densamma på {n} armaturer.', sel_fx: 'Vald: {strip}, DMX-armatur vid x {x}, y {y}, z {z} m, vridning {a}, lutning {b}, rotation {c}.',
    },
  };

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

  // ---------------------------------------------------------------- numbers
  const TAU = Math.PI * 2;
  const r4 = (v) => Number(v.toFixed(4)) + 0;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const dec = () => (host && host.lang() === 'sv' ? ',' : '.');
  function fmt(v, d) {                                  // up to d decimals (default 3), trailing zeros dropped
    if (!isFinite(v)) return '';
    const p = Math.pow(10, d == null ? 3 : d);
    let s = String(Math.round(v * p) / p + 0);
    if (/e/.test(s)) s = v.toFixed(d == null ? 3 : d);
    return s.replace('.', dec());
  }
  const fmtFixed = (v, d) => v.toFixed(d).replace('.', dec());
  function parseNum(s) {
    const t = String(s).trim().replace(/−/g, '-').replace(',', '.');
    if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(t)) return null;
    const v = Number(t);
    return isFinite(v) ? v : null;
  }
  const d2 = (p, q) => Math.hypot(q[0] - p[0], q[1] - p[1]);
  const d3 = (p, q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);

  // ---------------------------------------------------------------- shapes
  const arcAt = (sh, turns) => [sh.centre[0] + sh.radius * Math.cos(TAU * turns), sh.centre[1] + sh.radius * Math.sin(TAU * turns), sh.centre[2]];
  function geomOf(sh) {                                 // the drawn line of a shape
    if (sh.kind === 'line') return [sh.a, sh.b];
    if (sh.kind === 'path') return sh.points;
    const k = Math.max(12, Math.ceil(Math.abs(sh.sweep) * 120)), out = [];
    for (let i = 0; i <= k; i++) out.push(arcAt(sh, sh.start + sh.sweep * (i / k)));
    return out;
  }
  function endsOf(sh) {                                 // the geometric ends (snap targets)
    if (sh.kind === 'line') return [sh.a, sh.b];
    if (sh.kind === 'path') return [sh.points[0], sh.points[sh.points.length - 1]];
    return Math.abs(sh.sweep) >= 0.999 ? [arcAt(sh, sh.start)] : [arcAt(sh, sh.start), arcAt(sh, sh.start + sh.sweep)];
  }
  function handlesOf(sh) {
    if (sh.kind === 'line') return [{ id: 'a', p: sh.a }, { id: 'b', p: sh.b }];
    if (sh.kind === 'path') return sh.points.map((p, i) => ({ id: i, p }));
    const h = [{ id: 'centre', p: sh.centre }, { id: 'radius', p: arcAt(sh, sh.start) }];
    if (Math.abs(sh.sweep) < 0.999) h.push({ id: 'sweep', p: arcAt(sh, sh.start + sh.sweep) });
    return h;
  }
  function withReverse(base, sh) { if (sh.reverse) base.reverse = true; return base; }
  function moveHandle(sh, id, p) {                      // a new shape with handle id at p ([x, y, z])
    const q = [r4(p[0]), r4(p[1]), r4(p[2])];
    if (sh.kind === 'line') return withReverse({ kind: 'line', a: id === 'a' ? q : sh.a, b: id === 'b' ? q : sh.b }, sh);
    if (sh.kind === 'path') return withReverse({ kind: 'path', points: sh.points.map((o, i) => (i === id ? q : o)) }, sh);
    if (id === 'centre') return withReverse({ kind: 'arc', centre: q, radius: sh.radius, start: sh.start, sweep: sh.sweep }, sh);
    const ang = Math.atan2(q[1] - sh.centre[1], q[0] - sh.centre[0]) / TAU;
    if (id === 'radius') {
      const start = r4(((ang % 1) + 1) % 1);
      return withReverse({ kind: 'arc', centre: sh.centre, radius: r4(Math.max(0.01, d2(sh.centre, q))), start, sweep: sh.sweep }, sh);
    }
    let d = (((ang - sh.start) % 1) + 1) % 1;            // 0..1 from the start
    if (sh.sweep < 0) d -= 1;
    if (Math.abs(d) < 0.001) d = sh.sweep < 0 ? -0.001 : 0.001;
    return withReverse({ kind: 'arc', centre: sh.centre, radius: sh.radius, start: sh.start, sweep: r4(d) }, sh);
  }
  function translate(sh, dx, dy, dz) {
    const m = (p) => [r4(p[0] + dx), r4(p[1] + dy), r4(p[2] + (dz || 0))];
    if (sh.kind === 'line') return withReverse({ kind: 'line', a: m(sh.a), b: m(sh.b) }, sh);
    if (sh.kind === 'path') return withReverse({ kind: 'path', points: sh.points.map(m) }, sh);
    return withReverse({ kind: 'arc', centre: m(sh.centre), radius: sh.radius, start: sh.start, sweep: sh.sweep }, sh);
  }
  function setAllZ(sh, z) {
    const m = (p) => [p[0], p[1], r4(z)];
    if (sh.kind === 'line') return withReverse({ kind: 'line', a: m(sh.a), b: m(sh.b) }, sh);
    if (sh.kind === 'path') return withReverse({ kind: 'path', points: sh.points.map(m) }, sh);
    return withReverse({ kind: 'arc', centre: m(sh.centre), radius: sh.radius, start: sh.start, sweep: sh.sweep }, sh);
  }
  function zOf(sh) {                                    // one height for the whole shape, or null if mixed
    if (!sh) return null;
    const zs = sh.kind === 'line' ? [sh.a[2], sh.b[2]] : sh.kind === 'path' ? sh.points.map((p) => p[2]) : [sh.centre[2]];
    return zs.every((z) => Math.abs(z - zs[0]) < 1e-9) ? zs[0] : null;
  }
  function validShape(sh) { try { return window.Shapes.clean(sh); } catch (e) { return null; } }
  function turnShape(sh, deg) {                         // around its centre in the horizontal plane, clockwise on the plan
    const a = deg * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
    const pts = sh.kind === 'line' ? [sh.a, sh.b] : sh.kind === 'path' ? sh.points : [sh.centre];
    const c = [0, 0];
    pts.forEach((p) => { c[0] += p[0] / pts.length; c[1] += p[1] / pts.length; });
    const m = (p) => [r4(c[0] + ca * (p[0] - c[0]) - sa * (p[1] - c[1])), r4(c[1] + sa * (p[0] - c[0]) + ca * (p[1] - c[1])), p[2]];
    if (sh.kind === 'line') return withReverse({ kind: 'line', a: m(sh.a), b: m(sh.b) }, sh);
    if (sh.kind === 'path') return withReverse({ kind: 'path', points: sh.points.map(m) }, sh);
    return withReverse({ kind: 'arc', centre: sh.centre, radius: sh.radius, start: r4((((sh.start + deg / 360) % 1) + 1) % 1), sweep: sh.sweep }, sh);
  }

  // ---------------------------------------------------------------- the model
  // entries are immutable: {k: 'drawn', shape} | {k: 'none'} | (a DMX fixture's also has fix: true, and mount when it isn't all 0)
  // {k: 'scanned', raw: [[x, y, z]...] (the scan), adjust: {move, turn} | null, xyz: raw with the adjust (as shown), id, baked}
  // (baked: raw is no longer the server's, a move past the limits outside the office: sent as xyz)
  const NONE = { k: 'none' };
  const M = {
    pid: null, office: false, unlocked: false, unlock: null, unlockSaved: false, loaded: false, server: null, tubes: [], byKey: {}, entries: {}, room: null,
    saved: {}, savedSig: '', dirty: false, undo: [], redo: [], lastTag: '', lastAt: 0, saving: false, sent: null, saveSeq: 0, saveErr: null, colours: null,
  };
  const keyOf = (mac, out) => mac + '|' + out;
  let nextId = 1;
  const entrySig = (e) => (!e || e.k === 'none' ? '-' : (e.k === 'drawn' ? JSON.stringify(e.shape) : 'S' + (e.baked ? e.id : '') + JSON.stringify(e.adjust))
    + (e.mount ? 'M' + ANGLES.map((k) => e.mount[k] || 0).join() : ''));
  const ANGLES = ['turn', 'tip', 'spin'];
  function cleanMount(m) {                              // as the server keeps it: no zeros, null when all are 0
    const o = {};
    for (const k of ANGLES) { const v = Math.round((Number(m && m[k]) || 0) * 100) / 100; if (v) o[k] = v; }
    return Object.keys(o).length ? o : null;
  }
  const mounted = (e, m) => { const o = Object.assign({}, e), c = cleanMount(m); delete o.mount; if (c) o.mount = c; return o; };
  // the same strip with another shape (or scan): a fixture keeps its mounting
  const again = (en, e) => (en && en.fix ? mounted(Object.assign(e, { fix: true }), en.mount) : e);
  const drawn = (en, shape) => again(en, { k: 'drawn', shape });
  const isFix = (t) => !!(t && t.fx);
  const wrapDeg = (v) => { const w = ((((v + 180) % 360) + 360) % 360) - 180; return w === -180 ? 180 : w; };
  const canDraw = () => !M.office;                      // tools, unmapping, the room
  const canMove = () => !M.office || M.unlocked;        // moving what is placed (the office: its scanned tubes, a little)
  // an adjustment as the server stores it: 4 decimals, null when it changes nothing
  function adjOf(move, turn) {
    const m = [r4(move[0]), r4(move[1]), r4(move[2])], t = r4(turn);
    return m[0] || m[1] || m[2] || t ? { move: m, turn: t } : null;
  }
  function scannedEntry(raw, adjust, baked) {
    return { k: 'scanned', raw, adjust: adjust || null, xyz: adjust ? window.Shapes.adjusted(raw, adjust) : raw, id: nextId++, baked: !!baked };
  }
  const withinLimits = (a) => !a || (Math.hypot(a.move[0], a.move[1], a.move[2]) <= 1 + 1e-9 && Math.abs(a.turn) <= 45 + 1e-9);
  const fullSig = (entries, room) => JSON.stringify([room === undefined ? M.room : room, M.tubes.map((t) => entrySig((entries || M.entries)[t.key]))]);
  const roomOf = (lay) => (lay && lay.room && Array.isArray(lay.room.size)
    ? Object.assign({ size: lay.room.size.slice(0, 2) }, lay.room.height ? { height: lay.room.height } : {}) : null);
  const cache = new WeakMap();
  function infoOf(t, e) {                               // LED positions, drawn line and length of a strip's entry
    let c = cache.get(e);
    if (c && c.n === t.n) return c;
    if (e.k === 'drawn') {
      const pts = window.Shapes.points(e.shape, t.n, 4096);   // (a network device's strip; others stop at 2000 on the server)
      c = { n: t.n, pts, geom: geomOf(e.shape), len: window.Shapes.length(e.shape) };
    } else if (e.k === 'scanned') {
      let len = 0;
      for (let i = 1; i < e.xyz.length; i++) len += d3(e.xyz[i - 1], e.xyz[i]);
      c = { n: t.n, pts: e.xyz, geom: e.xyz, len };
    } else return null;
    cache.set(e, c);
    return c;
  }
  const tubeOf = (key) => (key ? M.byKey[key] || null : null);
  const entryOf = (key) => M.entries[key] || NONE;

  const E = {                                           // the editor's state
    tool: 'select', sel: null, handle: null, hover: null, hoverHandle: null, drawing: null, drag: null,
    snap: 0.05, snapEnds: true, hint: null, visible: false, editSnap: null, editPushed: false, err: null, lastZ: null, pane: 'insp',
  };
  const R = {};                                         // DOM refs
  let plan = null;

  function stripLabel(t) { return t ? (t.single ? t.dev : t.dev + ' · ' + T('strip_n', { n: t.output })) : ''; }

  // ---------------------------------------------------------------- loading
  function fromServer(lay) {
    const tubes = [], byKey = {}, entries = {};
    const counts = {};
    (lay.tubes || []).forEach((t) => { counts[t.mac] = (counts[t.mac] || 0) + 1; });
    (lay.tubes || []).forEach((t) => {
      const key = keyOf(t.mac, t.output);
      const tube = { key, mac: t.mac, output: t.output, dev: t.name || t.mac, virtual: !!t.virtual, n: t.n, single: counts[t.mac] === 1, fx: t.n === 1 && t.fx ? t.fx : null };
      tube.label = stripLabel(tube);
      tubes.push(tube); byKey[key] = tube;
      const mark = (e) => (tube.fx && e.k !== 'none' ? mounted(Object.assign(e, { fix: true }), t.mount) : e);
      if (!t.mapped) entries[key] = NONE;
      else if (t.shape) { const sh = validShape(t.shape); entries[key] = sh ? mark({ k: 'drawn', shape: sh }) : NONE; }
      else {                                            // (xyz comes adjusted: the scan is what the adjust undoes)
        const xyz = [];
        for (let i = 0; i + 2 < t.xyz.length; i += 3) xyz.push([t.xyz[i], t.xyz[i + 1], t.xyz[i + 2]]);
        let a = null;
        try { a = t.adjust ? window.Shapes.cleanAdjust(t.adjust) : null; } catch (e) { a = null; }
        const e = scannedEntry(a ? window.Shapes.unadjusted(xyz, a) : xyz, a, false);
        if (a) e.xyz = xyz;                             // (shown exactly where the server has it)
        entries[key] = mark(e);
      }
    });
    return { tubes, byKey, entries };
  }

  const roomSig = (r) => JSON.stringify(r || null);
  // someone else saved: in every undo step (and the one a drag or an open field is about to make), a strip that was as
  // saved becomes as they left it, so Undo doesn't take their change back, and a strip they added is in it. A step where
  // this page had another value for that strip keeps it: undoing one's own move goes back to where it was.
  function rebase(was, now, roomWas, room) {
    // (this page's own save, read back before its answer came, is nobody else's change)
    const own = (k) => !!(M.sent && M.sent.entries[k] && entrySig(M.sent.entries[k]) === entrySig(now[k]));
    const moved = Object.keys(now).filter((k) => was[k] && entrySig(was[k]) !== entrySig(now[k]) && !own(k));
    const added = Object.keys(now).filter((k) => !was[k]);
    const newRoom = roomSig(roomWas) !== roomSig(room) && !(M.sent && roomSig(M.sent.room) === roomSig(room));
    if (!moved.length && !added.length && !newRoom) return;
    const open = [E.editSnap, E.drag && E.drag.snap, drag3 && drag3.snap].filter(Boolean);
    M.undo.concat(M.redo, open).forEach((x) => {
      moved.forEach((k) => { if (x.entries[k] && entrySig(x.entries[k]) === entrySig(was[k])) x.entries[k] = now[k]; });
      added.forEach((k) => { if (!x.entries[k]) x.entries[k] = now[k]; });
      if (newRoom && roomSig(x.room) === roomSig(roomWas)) x.room = room;
    });
  }

  function load(pid, lay, opts) {
    const same = pid === M.pid && M.loaded;
    const s = fromServer(lay || { tubes: [] });
    const keepDraft = same && M.dirty, was = M.saved || {}, roomWas = same ? roomOf(M.server) : null;
    if (same) rebase(was, s.entries, roomWas, roomOf(lay));
    M.server = lay; M.office = !!(opts && opts.office);
    if (!same || !M.office) { M.unlocked = false; M.unlock = null; M.unlockSaved = false; }
    M.tubes = s.tubes; M.byKey = s.byKey; M.saved = s.entries;
    const room = roomOf(lay);
    if (keepDraft) {                                    // device changes under an unsaved draft: keep the draft per strip
      const next = {};
      for (const t of M.tubes) {
        const d = M.entries[t.key], mine = d && !(was[t.key] && entrySig(d) === entrySig(was[t.key]));   // (not touched here: the server's)
        next[t.key] = mine ? (d.k === 'scanned' && d.xyz.length !== t.n ? NONE : d) : s.entries[t.key];
      }
      M.entries = next;
      if (roomSig(M.room) === roomSig(roomWas)) M.room = room;
    } else {
      M.entries = Object.assign({}, s.entries);
      M.room = room;
      if (!same) { M.undo = []; M.redo = []; }
    }
    M.pid = pid;
    M.savedSig = fullSig(s.entries, room);
    M.loaded = true;
    if (!same) {
      E.sel = null; E.handle = null; E.drawing = null; E.drag = null; E.tool = 'select'; M.saveErr = null; M.colours = null;
      M.saving = false; M.sent = null; M.saveSeq++;     // a save still on its way belongs to the other project
      if (plan) { plan.fitted = false; plan.userMoved = false; }
    } else if (E.sel && !M.byKey[E.sel]) { E.sel = null; E.handle = null; }
    validateHandle();
    afterChange(true);
    // (the plan stays where it is under the pointer: what is in it changed, not where a beam lands)
    if (plan && (!plan.fitted || (!plan.userMoved && !E.drag && fitSig() !== M.fitSig))) fitPlan();
  }

  // ---------------------------------------------------------------- undo
  const snapshot = () => ({ entries: Object.assign({}, M.entries), room: M.room });
  function pushUndo(tag, snap) {
    const now = performance.now();
    if (tag && tag === M.lastTag && now - M.lastAt < 900) { M.lastAt = now; return; }   // a held arrow key: one step
    M.lastTag = tag || ''; M.lastAt = now;
    M.undo.push(snap || snapshot());
    if (M.undo.length > 200) M.undo.shift();
    M.redo = [];
  }
  function restore(s) {
    const next = {};
    for (const t of M.tubes) next[t.key] = s.entries[t.key] || NONE;
    M.entries = next; M.room = s.room;
    E.drawing = null; E.drag = null;
    validateHandle();
    afterChange();
  }
  // Undo and redo select the strip they changed, so a step never changes a strip out of sight; when that strip
  // wasn't the selected one, a toast names it ("Undid: Par 3").
  function stepTo(from, to, word) {
    if (!canMove() || !from.length) return;
    const cur = snapshot(), s = from.pop();
    to.push(cur); M.lastTag = '';
    const keys = M.tubes.filter((t) => entrySig(cur.entries[t.key]) !== entrySig(s.entries[t.key])).map((t) => t.key);   // (by content: a reload makes new objects)
    const away = keys.length > 0 && !keys.includes(E.sel);
    restore(s);
    if (away) select(keys[0], { force: true });
    const names = keys.slice(0, 2).map((k) => (tubeOf(k) || {}).label).filter(Boolean).join(', ') + (keys.length > 2 ? ', …' : '');
    const what = names || (roomSig(cur.room) !== roomSig(s.room) ? T('room') : '');
    if (away) host.toast(T(word + '_what', { what }));
    say(T(word) + ' ' + describeSel());
  }
  function undo() { stepTo(M.undo, M.redo, 'undone'); }
  function redo() { stepTo(M.redo, M.undo, 'redone'); }
  function setEntry(key, entry, tag) {
    if (!canMove()) return;
    pushUndo(tag);
    M.entries = Object.assign({}, M.entries, { [key]: entry });
    validateHandle();
    afterChange();
  }

  // ---------------------------------------------------------------- after a change
  let viewTimer = 0;
  function afterChange(quiet) {
    M.dirty = M.loaded && fullSig() !== M.savedSig;
    renderAll();
    if (plan) plan.invalidate();
    notifyGeometry();
    if (host && host.onDirty) host.onDirty(quiet);
  }
  function refreshLight() {                             // during a drag: the plan, the inspector values, the 3D (throttled)
    if (plan) plan.invalidate();
    updateInspectorValues();
    notifyGeometry();
    const d = M.loaded && fullSig() !== M.savedSig;
    if (d !== M.dirty) { M.dirty = d; renderSave(); if (host && host.onDirty) host.onDirty(); }
  }
  function notifyGeometry() {
    if (viewTimer) return;
    viewTimer = setTimeout(() => { viewTimer = 0; if (host && host.onChange) host.onChange(); }, 120);
  }

  // ---------------------------------------------------------------- moving what is placed
  // An entry moved by d = [dx, dy, dz] metres and turned by deg (around its centre, clockwise on the plan), or null
  // when that isn't allowed. A scanned tube changes its adjust; past the limits it is baked into new points outside
  // the office (sent as positions), and refused in the office.
  function movedEntry(en, d, deg) {
    if (!en || en.k === 'none') return null;
    if (en.k === 'drawn') {
      if (M.office) return null;
      let sh = d[0] || d[1] || d[2] ? translate(en.shape, d[0], d[1], d[2]) : en.shape;
      if (deg && en.fix) { const m = Object.assign({}, en.mount); m.turn = wrapDeg((m.turn || 0) + deg); return mounted(drawn(en, sh), m); }
      if (deg) sh = turnShape(sh, deg);
      sh = validShape(sh);
      return sh ? drawn(en, sh) : null;
    }
    if (deg && en.fix) {                                // (a fixture turns in its mounting, also one placed by a scan)
      const m = Object.assign({}, en.mount); m.turn = wrapDeg((m.turn || 0) + deg);
      const at = d[0] || d[1] || d[2] ? movedEntry(en, d, 0) : en;
      return at && mounted(Object.assign({}, at), m);
    }
    const a = en.adjust || { move: [0, 0, 0], turn: 0 };
    const next = adjOf([a.move[0] + d[0], a.move[1] + d[1], a.move[2] + d[2]], a.turn + deg);
    if (withinLimits(next)) return again(en, scannedEntry(en.raw, next, en.baked));
    if (M.office) return null;
    const pts = window.Shapes.adjusted(en.xyz, { move: d, turn: deg }).map((p) => [r4(p[0]), r4(p[1]), r4(p[2])]);
    return again(en, scannedEntry(pts, null, true));
  }
  const movable = (key) => { const e = entryOf(key); return e.k !== 'none' && canMove() && (canDraw() || e.k === 'scanned'); };
  // a step from the keys (the plan and the 3D view): one undo step per held key
  function moveSel(d, deg, tag) {
    const t = tubeOf(E.sel);
    if (!t || !movable(t.key)) return false;
    const next = movedEntry(entryOf(t.key), d, deg);
    if (!next) { help(T('limit'), true); return true; }
    setEntry(t.key, next, tag + ':' + t.key);
    say(describeSel());
    return true;
  }
  // the 3D view: select, drag an arrow, keys (view3d.js setEditor)
  let view3 = null, drag3 = null;
  const editor3 = {
    pick(i) { const t = M.tubes[i]; if (t && t.key !== E.sel) select(t.key); },
    move(d, phase, mods) {
      if (phase === 'start') {
        drag3 = movable(E.sel) ? { key: E.sel, entry: entryOf(E.sel), snap: snapshot(), changed: false, last: '' } : null;
        return !!drag3;
      }
      if (!drag3) return false;
      if (phase === 'end') {
        const g = drag3; drag3 = null;
        if (g.changed) { M.undo.push(g.snap); if (M.undo.length > 200) M.undo.shift(); M.redo = []; M.lastTag = ''; afterChange(); say(describeSel()); }
        return true;
      }
      const q = (v) => (mods && mods.alt ? r4(v) : mods && mods.shift ? r4(Math.round(v / 0.1) * 0.1) : r4(Math.round(v / 0.01) * 0.01));
      const dd = d.map(q), sig = dd.join(',');
      if (sig === drag3.last) return true;
      const next = movedEntry(drag3.entry, dd, 0);
      if (!next) { help(T('limit'), true); return true; }
      drag3.last = sig; drag3.changed = sig !== '0,0,0';
      M.entries = Object.assign({}, M.entries, { [drag3.key]: next });
      refreshLight();
      return true;
    },
    nudge(dir, big) { const s = big ? 0.1 : 0.01; return moveSel(dir.map((v) => r4(v * s)), 0, 'nudge3:' + dir.join(',')); },
    turn(sign, big) { return moveSel([0, 0, 0], sign * (big ? 5 : 1), 'turn'); },
    hint() { return M.loaded && canMove() && M.tubes.length ? { short: T('hint3d'), keys: T('hint3d_keys') } : null; },
  };
  function syncView() {
    if (!view3 || !view3.setSelection) return;
    const i = M.tubes.findIndex((t) => t.key === E.sel);
    view3.setSelection(i, i >= 0 && movable(E.sel));
  }
  function bindView(v) {
    if (view3 && view3 !== v && view3.setEditor) view3.setEditor(null);
    view3 = v || null;
    if (view3 && view3.setEditor) view3.setEditor(editor3);
    syncView();
  }

  // ---------------------------------------------------------------- the draft as a layout
  function viewLayout() {
    if (!M.loaded) return null;
    let k = 0;
    const tubes = M.tubes.map((t) => {
      const e = entryOf(t.key), c = e.k !== 'none' ? infoOf(t, e) : null;
      const xyz = new Array(t.n * 3);
      if (c) for (let i = 0; i < t.n; i++) { const p = c.pts[i]; xyz[i * 3] = p[0]; xyz[i * 3 + 1] = p[1]; xyz[i * 3 + 2] = p[2]; }
      else {                                            // the server's placeholder: a line of its own, 35 cm apart
        const y = 0.3 + 0.35 * k++;
        for (let i = 0; i < t.n; i++) { xyz[i * 3] = i / 60 + 0.2; xyz[i * 3 + 1] = y; xyz[i * 3 + 2] = 0; }
      }
      return Object.assign({ name: t.dev, mac: t.mac, output: t.output, n: t.n, xyz }, t.fx ? { fx: t.fx, mount: e.mount || {} } : {});
    });
    const s = M.server || {};
    return { beams: s.beams, cube: s.cube, room: M.room, scenery: s.scenery, tubes };
  }
  // where a fixture points: {pose, hit, floor} (fixture3d.js), as the 3D view draws it
  function floorOf() {
    const F = window.Fixture3D;
    return F ? F.floor({ room: M.room, tubes: M.tubes.filter((t) => t.fx && entryOf(t.key).k !== 'none').map((t) => ({ fx: t.fx, xyz: infoOf(t, entryOf(t.key)).pts[0] })) }, 2.9) : 2.9;
  }
  function aimOf(t, floor) {
    const e = entryOf(t.key), F = window.Fixture3D;
    if (!t.fx || e.k === 'none' || !F) return null;
    const pose = F.pose(t.fx, e.mount, infoOf(t, e).pts[0]), h = F.hit(pose.lens, pose.dir, floor);
    return { pose, hit: h.plane && h.d <= 30 ? h : null, floor };
  }
  // a beam that can't land because the fixture's height is wrong, in words ('' when it is fine)
  function aimWrong(t) {
    const a = isFix(t) && t.fx.light !== false ? aimOf(t, floorOf()) : null;
    if (!a || a.hit) return '';
    const z = a.pose.lens[2], dz = a.pose.dir[2], up = dz < -1e-6 && z <= 0, down = dz > 1e-6 && z >= a.floor;
    return up || down ? T(up ? 'aim_above' : 'aim_below', { b: fmt(t.fx.beam, 1) + '°', h: fmt(a.floor, 2) }) : '';
  }
  function planModel() {
    return {
      room: M.room,
      tubes: M.tubes.map((t, ti) => {
        const e = entryOf(t.key), c = e.k !== 'none' ? infoOf(t, e) : null;
        return c ? { key: t.key, ti, label: t.label, n: t.n, pts: c.pts, geom: c.geom, len: c.len, kind: e.k, shape: e.shape || null, fx: !!t.fx }
          : { key: t.key, ti, label: t.label, n: t.n, pts: null };
      }),
    };
  }

  // ---------------------------------------------------------------- the plan view (also used by Groups)
  // The plan is a stage, dark in both modes (it shows light, like the 3D view beside it). Its chrome colours and
  // fonts come from the tokens through theme.js: read when drawing (theme.js caches them per mode), drawn again on
  // 'themechange'. LED colours stay their own.
  const tc = (name, a) => (window.theme ? window.theme.color(name, a) : '');
  const tf = (kind, px, w) => (window.theme ? window.theme.font(kind, px, w) : (w || 400) + ' ' + px + 'px sans-serif');
  const ACC = (a) => tc('--stage-accent', a) || tc('--accent', a);   // red on the stage (--stage-accent, the same in both modes): the selection, handles, the shape being drawn
  const INK = (a) => tc('--stage-text', a);         // lines and labels on the stage
  const HALO = () => tc('--stage');                 // the backing stroke behind a label
  function createPlanView(box, opts) {
    const wrap = el('div', { class: 'plan-wrap' });
    const canvas = el('canvas', { class: 'plan-canvas' });
    const readout = el('div', { class: 'plan-readout', 'aria-hidden': 'true', hidden: true });
    wrap.append(canvas, readout);
    box.append(wrap);
    const ctx = canvas.getContext('2d');
    const v = { s: 80, ox: 40, oy: 40, w: 0, h: 0, dpr: 1 };
    let raf = 0, pan = null, space = false, cap = false, hintTimer = 0;
    const view = {
      canvas, wrap, v, fitted: false, userMoved: false,
      toS: (p) => [p[0] * v.s + v.ox, p[1] * v.s + v.oy],
      toW: (sx, sy) => [(sx - v.ox) / v.s, (sy - v.oy) / v.s],
      invalidate() { if (!raf) raf = requestAnimationFrame(draw); },
      fit(b) {
        if (!v.w || !v.h) return false;
        const pad = 44, bw = Math.max(0.5, b[2] - b[0]), bh = Math.max(0.5, b[3] - b[1]);
        v.s = clamp(Math.min((v.w - 2 * pad) / bw, (v.h - 2 * pad) / bh), 4, 2000);
        v.ox = (v.w - bw * v.s) / 2 - b[0] * v.s;
        v.oy = (v.h - bh * v.s) / 2 - b[1] * v.s;
        view.fitted = true; view.userMoved = false;
        view.invalidate();
        return true;
      },
      zoomAt(sx, sy, f) {
        const s2 = clamp(v.s * f, 4, 2000), k = s2 / v.s;
        v.ox = sx - (sx - v.ox) * k; v.oy = sy - (sy - v.oy) * k; v.s = s2;
        view.userMoved = true;
        view.invalidate();
      },
      panBy(dx, dy) { v.ox += dx; v.oy += dy; view.userMoved = true; view.invalidate(); },
      setCursor(c) { if (canvas.style.cursor !== c) canvas.style.cursor = c; },
      hitTube(sx, sy, model, tol) {
        let best = null, bd = tol || 8;
        model.tubes.forEach((t) => {
          if (!t.geom) return;
          const g = t.geom.map(view.toS);
          for (let i = 0; i < g.length; i++) {
            const d = i ? segDist(sx, sy, g[i - 1], g[i]) : Math.hypot(sx - g[0][0], sy - g[0][1]);
            if (d < bd) { bd = d; best = t.key; }
          }
        });
        return best;
      },
      isPanning: () => !!pan,
      spaceHeld: () => space,
    };
    function local(ev) { const r = canvas.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; }
    function size() {
      const w = wrap.clientWidth, h = wrap.clientHeight, dpr = window.devicePixelRatio || 1;
      if (!w || !h) return;
      if (w === v.w && h === v.h && dpr === v.dpr) return;
      const ow = v.w, oh = v.h;
      v.w = w; v.h = h; v.dpr = dpr;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      // not moved by hand since the last fit: fit again; otherwise keep what was in the middle in the middle
      if ((!view.fitted || !view.userMoved) && opts.onFirstSize) opts.onFirstSize();
      else if (ow && oh) { v.ox += (w - ow) / 2; v.oy += (h - oh) / 2; }
      view.invalidate();
    }
    const ro = window.ResizeObserver ? new ResizeObserver(size) : null;
    if (ro) ro.observe(wrap); else window.addEventListener('resize', size);

    canvas.addEventListener('pointerdown', (e) => {
      if (opts.focusable) canvas.focus({ preventScroll: true });
      const [sx, sy] = local(e);
      if (e.button === 1 || (e.button === 0 && space)) { startPan(e, sx, sy, false); e.preventDefault(); return; }
      if (e.button !== 0) return;
      const r = opts.onPointer ? opts.onPointer('down', e, sx, sy) : 'pan';
      if (r === 'pan') startPan(e, sx, sy, true);
      else if (r) { cap = true; canvas.setPointerCapture(e.pointerId); }
      e.preventDefault();
    });
    function startPan(e, sx, sy, click) {
      pan = { sx, sy, ox: v.ox, oy: v.oy, click, moved: false };
      canvas.setPointerCapture(e.pointerId);
      wrap.classList.add('is-panning');
    }
    canvas.addEventListener('pointermove', (e) => {
      const [sx, sy] = local(e);
      const w = view.toW(sx, sy);
      readout.hidden = false;
      readout.textContent = 'x ' + fmtFixed(w[0], 2) + '   y ' + fmtFixed(w[1], 2) + ' m';
      if (pan) {
        if (Math.hypot(sx - pan.sx, sy - pan.sy) > 3) { pan.moved = true; view.userMoved = true; }
        v.ox = pan.ox + sx - pan.sx; v.oy = pan.oy + sy - pan.sy; view.invalidate();
      } else if (cap) { if (opts.onPointer) opts.onPointer('move', e, sx, sy); }
      else if (opts.onPointer) opts.onPointer('hover', e, sx, sy);
    });
    const up = (e) => {
      const [sx, sy] = local(e);
      if (pan) {
        const p = pan; pan = null; wrap.classList.remove('is-panning');
        if (p.click && !p.moved && opts.onPointer) opts.onPointer('click-empty', e, sx, sy);
      } else if (cap) { cap = false; if (opts.onPointer) opts.onPointer('up', e, sx, sy); }
    };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('pointerleave', () => { readout.hidden = true; if (!pan && !cap && opts.onPointer) opts.onPointer('leave'); });
    canvas.addEventListener('dblclick', (e) => { const [sx, sy] = local(e); if (opts.onPointer) opts.onPointer('dbl', e, sx, sy); });
    canvas.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey) {                     // a plain wheel scrolls the page, like the 3D view
        readout.hidden = false; readout.textContent = T('wheel_hint');
        clearTimeout(hintTimer); hintTimer = setTimeout(() => { readout.hidden = true; }, 1400);
        return;
      }
      e.preventDefault();
      const [sx, sy] = local(e);
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      view.zoomAt(sx, sy, Math.exp(-dy * (Math.abs(dy) < 50 ? 0.01 : 0.002)));
    }, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    if (opts.focusable) {
      canvas.addEventListener('keydown', (e) => {
        if (e.key === ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) { space = true; wrap.classList.add('is-space'); e.preventDefault(); return; }
        if (opts.onKey && opts.onKey(e)) return;
        if ((e.key === '+' || e.key === '=') && !e.ctrlKey && !e.metaKey) { view.zoomAt(v.w / 2, v.h / 2, 1.25); e.preventDefault(); }
        else if ((e.key === '-' || e.key === '_') && !e.ctrlKey && !e.metaKey) { view.zoomAt(v.w / 2, v.h / 2, 0.8); e.preventDefault(); }
      });
      canvas.addEventListener('keyup', (e) => { if (e.key === ' ') { space = false; wrap.classList.remove('is-space'); } });
      canvas.addEventListener('blur', () => { space = false; wrap.classList.remove('is-space'); });
    }

    // ---- drawing
    function steps() {
      const C = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200];
      const major = C.find((c) => c * v.s >= 64) || 200;
      const minor = [major / 10, major / 5, major / 2].find((c) => c * v.s >= 9) || 0;
      return { major, minor };
    }
    function gridLines(step, style) {
      if (!step) return;
      const [x0, y0] = view.toW(0, 0), [x1, y1] = view.toW(v.w, v.h);
      if ((x1 - x0) / step > 1500 || (y1 - y0) / step > 1500) return;
      const D = v.dpr;
      ctx.strokeStyle = style; ctx.lineWidth = 1; ctx.beginPath();
      for (let i = Math.ceil(x0 / step); i <= Math.floor(x1 / step); i++) {
        const sx = Math.round((i * step * v.s + v.ox) * D) + 0.5; ctx.moveTo(sx, 0); ctx.lineTo(sx, v.h * D);
      }
      for (let i = Math.ceil(y0 / step); i <= Math.floor(y1 / step); i++) {
        const sy = Math.round((i * step * v.s + v.oy) * D) + 0.5; ctx.moveTo(0, sy); ctx.lineTo(v.w * D, sy);
      }
      ctx.stroke();
    }
    function draw() {
      raf = 0;
      if (!v.w || !v.h) return;
      const D = v.dpr;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = tc('--stage'); ctx.fillRect(0, 0, canvas.width, canvas.height);
      const st = steps();
      gridLines(st.minor, INK(0.05));
      gridLines(st.major, INK(0.11));
      if (st.major < 1) gridLines(1, INK(0.2));
      // the axes through 0
      ctx.strokeStyle = INK(0.32); ctx.beginPath();
      const zx = Math.round(v.ox * D) + 0.5, zy = Math.round(v.oy * D) + 0.5;
      ctx.moveTo(zx, 0); ctx.lineTo(zx, v.h * D); ctx.moveTo(0, zy); ctx.lineTo(v.w * D, zy); ctx.stroke();
      ctx.setTransform(D, 0, 0, D, 0, 0);
      const model = opts.getModel();
      if (model.room && model.room.size) {
        const a = view.toS([0, 0]), b = view.toS(model.room.size);
        ctx.fillStyle = INK(0.03); ctx.fillRect(a[0], a[1], b[0] - a[0], b[1] - a[1]);
        ctx.strokeStyle = INK(0.62); ctx.lineWidth = 2; ctx.strokeRect(a[0], a[1], b[0] - a[0], b[1] - a[1]);
        ctx.font = tf('mono', 12); ctx.fillStyle = INK(0.55); ctx.textAlign = 'right'; ctx.textBaseline = 'top';
        ctx.fillText(fmt(model.room.size[0], 2) + ' × ' + fmt(model.room.size[1], 2) + ' m', b[0] - 6, b[1] + 6);
      }
      drawTubes(model);
      if (opts.paint) opts.paint(ctx, view, model);
      labels(st.major);
    }
    function drawTubes(model) {
      const sel = opts.selected ? opts.selected() : null, hov = opts.hovered ? opts.hovered() : null;
      const names = [], taken = [];                     // the fixtures' names, last: the ones there is room for
      // a strip's name: written at once, or in a room with fixtures after all of them. Where they stand doesn't depend on what is hovered: a
      // name that was left out is then shown over the others, and the ones it would cover aren't
      const strips = [], hot = [];
      const write = (n) => { ctx.font = tf('text', 13, n.isSel ? 600 : 400); ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.lineWidth = 3; ctx.strokeStyle = HALO(); ctx.strokeText(n.t.label, n.x, n.y); ctx.fillStyle = n.isSel ? ACC() : INK(0.66); ctx.fillText(n.t.label, n.x, n.y); };
      const many = model.tubes.some((t) => t.fx);        // (in a room with fixtures the strips' names too)
      const rings = many ? model.tubes.filter((t) => t.fx && t.pts).map((t) => view.toS(t.geom[0])) : [];
      const clear = (a, y, b) => !rings.some((r) => (r[0] > a - 9 && r[0] < b + 9 && Math.abs(r[1] - y) < 15) || (r[0] > a - 28 && r[0] < b + 28 && Math.abs(r[1] - 17 - y) < 15));      // (a fixture's ring, and its name over it)
      const room = (a, y, b) => !taken.some((r) => a < r[2] + 8 && b > r[0] - 8 && Math.abs(y - r[1]) < 15);
      model.tubes.forEach((t) => {
        if (!t.pts) return;
        const isSel = t.key === sel, isHov = t.key === hov;
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const p of t.geom) { const q = view.toS(p); x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); }
        if (t.fx || Math.max(x1 - x0, y1 - y0) < 4) {   // seen from above it is a dot (a vertical tube, a DMX fixture): a ring and a dot
          const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
          const col = isSel ? ACC() : (opts.colour && opts.colour(t, Math.floor(t.n / 2))) || INK(0.8);
          ctx.lineWidth = isSel ? 2.5 : 2;
          ctx.strokeStyle = isSel ? ACC() : isHov ? INK(0.85) : INK(0.5);
          ctx.beginPath(); ctx.arc(cx, cy, 7, 0, TAU); ctx.stroke();
          ctx.fillStyle = col; ctx.beginPath(); ctx.arc(cx, cy, 3, 0, TAU); ctx.fill();
          if (t.fx) names.push({ t, cx, cy, isSel, first: isSel ? 0 : isHov ? 1 : 2 });
          else if (isSel || v.s >= 45) {
            ctx.font = tf('text', 13, isSel ? 600 : 400); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
            const tw = ctx.measureText(t.label).width;    // kept inside the canvas: left of the ring near the right edge
            const lx = cx + 12 + tw > v.w - 4 ? Math.max(4, cx - 12 - tw) : cx + 12, ly = clamp(cy - 12, 9, v.h - 9);
            strips.push({ t, isSel, isHov, tw, at: [[lx, ly]] });
          }
          return;
        }
        ctx.beginPath();
        t.geom.forEach((p, i) => { const q = view.toS(p); if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); });
        ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        ctx.strokeStyle = isSel ? ACC() : isHov ? INK(0.7) : INK(0.45);
        ctx.lineWidth = isSel ? 3 : isHov ? 2.5 : 2;
        ctx.stroke();
        const gap = t.n > 1 ? (t.len / t.n) * v.s : 6;
        const r = clamp(gap * 0.32, 0.9, 3.2);
        for (let i = 0; i < t.n; i++) {
          const q = view.toS(t.pts[i]);
          if (q[0] < -5 || q[1] < -5 || q[0] > v.w + 5 || q[1] > v.h + 5) continue;
          ctx.fillStyle = (opts.colour && opts.colour(t, i)) || INK(0.78);
          if (r < 1.7) ctx.fillRect(q[0] - r, q[1] - r, 2 * r, 2 * r);
          else { ctx.beginPath(); ctx.arc(q[0], q[1], r, 0, TAU); ctx.fill(); }
        }
        if (isSel || v.s >= 45) {                       // its name beside the middle
          const m = t.geom[Math.floor((t.geom.length - 1) / 2)], m2 = t.geom[Math.min(t.geom.length - 1, Math.floor((t.geom.length - 1) / 2) + 1)];
          const a = view.toS(m), b = view.toS(m2);
          let nx = -(b[1] - a[1]), ny = b[0] - a[0];
          const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
          if (ny > 0) { nx = -nx; ny = -ny; }
          ctx.font = tf('text', 13, isSel ? 600 : 400);
          const tw = ctx.measureText(t.label).width, hw = tw / 2 + 4;   // the whole name inside the canvas
          const at = (d) => [clamp((a[0] + b[0]) / 2 + nx * d, hw, Math.max(hw, v.w - hw)) - tw / 2, clamp((a[1] + b[1]) / 2 + ny * d, 9, Math.max(9, v.h - 9))];
          strips.push({ t, isSel, isHov, tw, line: true, at: many ? [at(12), at(-12)] : [at(12)] });      // (or on its other side)
        }
      });
      for (const n of strips) {
        const free = many ? n.at.find(([x, y]) => room(x, y, x + n.tw) && (!n.line || clear(x, y, x + n.tw))) : n.at[0];
        [n.x, n.y] = free || n.at[0]; n.shown = !!free;
        if (free) taken.push([n.x, n.y, n.x + n.tw, n]);
        if (n.isSel || n.isHov) hot.push(n);
      }
      const under = (n) => many && !hot.includes(n) && hot.some((h) => !h.shown && n.x < h.x + h.tw + 8 && n.x + n.tw > h.x - 8 && Math.abs(n.y - h.y) < 15);
      strips.filter((n) => (n.shown && !under(n)) || hot.includes(n)).sort((a, b) => hot.includes(a) - hot.includes(b) || a.isSel - b.isSel).forEach(write);
      hot.forEach((n) => { if (!n.shown) taken.push([n.x, n.y, n.x + n.tw]); });
      for (const { t, cx, cy, isSel, first } of names.sort((a, b) => a.first - b.first || a.cy - b.cy || a.cx - b.cx)) {
        ctx.font = tf('text', 13, isSel ? 600 : 400); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        const tw = ctx.measureText(t.label).width, lx = clamp(cx - tw / 2, 4, Math.max(4, v.w - 4 - tw)), ly = clamp(cy - 17, 9, v.h - 9);
        if (first === 2 && !room(lx, ly, lx + tw)) continue;
        taken.push([lx, ly, lx + tw]);
        ctx.lineWidth = 3; ctx.strokeStyle = HALO(); ctx.strokeText(t.label, lx, ly);
        ctx.fillStyle = isSel ? ACC() : INK(first === 1 ? 0.9 : 0.66); ctx.fillText(t.label, lx, ly);
      }
    }
    function labels(major) {
      const [x0, y0] = view.toW(0, 0), [x1, y1] = view.toW(v.w, v.h);
      ctx.font = tf('mono', 12, 500); ctx.lineWidth = 3; ctx.strokeStyle = HALO(); ctx.fillStyle = INK(0.8);
      const d = major >= 1 ? 0 : major >= 0.1 ? 1 : 2;
      const tick = (val) => (d ? fmtFixed(val, d) : String(Math.round(val)));
      ctx.textBaseline = 'top'; ctx.textAlign = 'left';
      for (let i = Math.ceil(x0 / major); i <= Math.floor(x1 / major); i++) {
        const sx = i * major * v.s + v.ox; if (sx < 26 || sx > v.w - 40) continue;
        const s = tick(i * major); ctx.strokeText(s, sx + 3, 4); ctx.fillText(s, sx + 3, 4);
      }
      ctx.textBaseline = 'bottom';
      for (let i = Math.ceil(y0 / major); i <= Math.floor(y1 / major); i++) {
        const sy = i * major * v.s + v.oy; if (sy < 22 || sy > v.h - 64) continue;
        const s = tick(i * major); ctx.strokeText(s, 4, sy - 2); ctx.fillText(s, 4, sy - 2);
      }
      // the axes legend, bottom left: x to the right, y down
      const ox = 16, oy = v.h - 52;
      ctx.strokeStyle = INK(0.75); ctx.fillStyle = INK(0.75); ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(ox + 34, oy); ctx.moveTo(ox, oy); ctx.lineTo(ox, oy + 34); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(ox + 40, oy); ctx.lineTo(ox + 32, oy - 4); ctx.lineTo(ox + 32, oy + 4); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.moveTo(ox, oy + 40); ctx.lineTo(ox - 4, oy + 32); ctx.lineTo(ox + 4, oy + 32); ctx.closePath(); ctx.fill();
      ctx.font = tf('mono', 12, 500); ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      ctx.fillText('x', ox + 44, oy); ctx.fillText('y', ox + 7, oy + 38);
      ctx.font = tf('mono', 11); ctx.fillStyle = INK(0.5);
      ctx.fillText(T('metres'), ox + 10, oy + 12);
    }
    const onTheme = () => view.invalidate();       // light or dark: the accent changes
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (wrap.isConnected) view.invalidate(); });   // labels in the loaded fonts
    window.addEventListener('themechange', onTheme);
    view.destroy = () => { if (ro) ro.disconnect(); cancelAnimationFrame(raf); window.removeEventListener('themechange', onTheme); wrap.remove(); };
    view.resize = size;
    return view;
  }
  function segDist(px, py, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
    let t = L ? ((px - a[0]) * dx + (py - a[1]) * dy) / L : 0;
    t = clamp(t, 0, 1);
    return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
  }

  // ---------------------------------------------------------------- colours (the Setup preview's frames)
  function setColours(tubes) {
    if (!Array.isArray(tubes)) { M.colours = null; if (plan) plan.invalidate(); return; }
    M.colours = tubes.map((s) => {
      if (typeof s !== 'string' || s.length < 6) return null;
      const k = Math.floor(s.length / 6), a = new Array(k);
      for (let i = 0; i < k; i++) {
        const r = parseInt(s.substr(i * 6, 2), 16), g = parseInt(s.substr(i * 6 + 2, 2), 16), b = parseInt(s.substr(i * 6 + 4, 2), 16);
        a[i] = r + g + b < 90 ? 'rgb(112,112,112)' : 'rgb(' + r + ',' + g + ',' + b + ')';   // colour-ok: LED colours (a dark one grey, to show on the stage)
      }
      return a;
    });
    if (plan && E.visible) plan.invalidate();
  }
  function colourAt(t, i) {
    const c = M.colours && M.colours[t.ti];
    if (!c) return null;
    const p = t.n > 1 ? Math.round(i * (c.length - 1) / (t.n - 1)) : 0;
    return c[p];
  }

  // ---------------------------------------------------------------- snapping
  function snapPoint(sx, sy, e, exclude, extra) {
    const w = plan.toW(sx, sy);
    if (e && e.altKey) return { p: [r4(w[0]), r4(w[1])], z: null, hint: null };
    if (E.snapEnds) {
      let best = null, bd = 11;
      for (const x of extra || []) {                    // e.g. a path's own first point: close the loop
        const s = plan.toS(x.q), d = Math.hypot(s[0] - sx, s[1] - sy);
        if (d < bd) { bd = d; best = { q: x.q, t: { label: x.label }, own: true }; }
      }
      for (const t of M.tubes) {
        if (t.key === exclude) continue;
        const en = entryOf(t.key);
        const ends = en.fix ? [infoOf(t, en).pts[0]] : en.k === 'drawn' ? endsOf(en.shape) : en.k === 'scanned' ? [en.xyz[0], en.xyz[en.xyz.length - 1]] : [];
        for (const q of ends) {
          const s = plan.toS(q), d = Math.hypot(s[0] - sx, s[1] - sy);
          if (d < bd) { bd = d; best = { q, t }; }
        }
      }
      if (best) return { p: [r4(best.q[0]), r4(best.q[1])], z: r4(best.q[2]), hint: { p: best.q, end: true, label: best.own ? best.t.label : T('snap_end', { name: best.t.label }) } };
    }
    if (E.snap > 0) {
      const p = [r4(Math.round(w[0] / E.snap) * E.snap), r4(Math.round(w[1] / E.snap) * E.snap)];
      return { p, z: null, hint: { p: [p[0], p[1], 0], end: false } };
    }
    return { p: [r4(w[0]), r4(w[1])], z: null, hint: null };
  }
  const step = () => (E.snap > 0 ? E.snap : 0.01);

  // ---------------------------------------------------------------- selection
  function select(key, opts) {
    if (key === E.sel && !(opts && opts.force)) return;
    if (E.drawing) cancelDraw();
    E.sel = key; E.handle = null;
    if (isFix(tubeOf(key)) && E.tool !== 'select' && E.tool !== 'vertical') setTool('select', true);   // (a fixture is never drawn)
    renderAll();
    syncView();
    if (plan) plan.invalidate();
    say(describeSel());
    if (!(opts && opts.quiet) && key) {
      const o = R.list && R.list.querySelector('[data-key="' + CSS.escape(key) + '"]');
      if (o) o.scrollIntoView({ block: 'nearest' });
    }
  }
  function validateHandle() {
    if (E.sel && !M.byKey[E.sel]) E.sel = null;
    const e = entryOf(E.sel);
    if (E.handle == null) return;
    if (e.k !== 'drawn' || e.fix || !handlesOf(e.shape).some((h) => h.id === E.handle)) E.handle = null;
  }
  function currentHandles() { const e = entryOf(E.sel); return e.k === 'drawn' && !e.fix ? handlesOf(e.shape) : []; }   // (a fixture is a point: it moves whole)
  function handleName(id, sh) {
    if (id === 'a') return T('pt_a');
    if (id === 'b') return T('pt_b');
    if (id === 'centre') return T('centre');
    if (id === 'radius') return T('radius');
    if (id === 'sweep') return T('sweep');
    return T('pt_n', { n: id + 1 }) + (sh && sh.kind === 'path' ? '' : '');
  }
  function describeSel() {
    const t = tubeOf(E.sel);
    if (!t) return T('sel_none');
    const e = entryOf(t.key);
    let what;
    if (e.fix) {
      const p = infoOf(t, e).pts[0], m = e.mount || {}, a = (k) => fmt(m[k] || 0, 1) + '°';
      return T('sel_fx', { strip: t.label, x: fmt(p[0]), y: fmt(p[1]), z: fmt(p[2]), a: a('turn'), b: a('tip'), c: a('spin') });
    }
    if (e.k === 'drawn') {
      const c = infoOf(t, e);
      what = T('k_' + (e.shape.kind === 'arc' ? 'arc' : e.shape.kind)).toLowerCase() + ', ' + fmt(c.len, 2) + ' m, ' + ledsText(t.n);
    } else what = (e.k === 'scanned' ? T('st_scanned') : T('st_none')).toLowerCase() + ', ' + ledsText(t.n);
    let s = T('sel', { strip: t.label, what });
    const h = currentHandles().find((x) => x.id === E.handle);
    if (h) s += ' ' + T('sel_pt', { pt: handleName(h.id), x: fmt(h.p[0]), y: fmt(h.p[1]), z: fmt(h.p[2]) });
    return s;
  }
  let sayTimer = 0;
  function say(msg) {
    if (!R.live) return;
    clearTimeout(sayTimer);
    // (a new warning about the beam goes last: what the same edit says next would replace it)
    sayTimer = setTimeout(() => { R.live.textContent = [msg, E.aimNew].filter(Boolean).join(' '); E.aimNew = ''; }, 60);
  }

  // ---------------------------------------------------------------- tools
  function setTool(tool, fromKey) {
    if (M.office) return;
    if (tool !== 'select' && !E.sel) { help(T('pick_first'), true); if (R.list) focusList(); return; }
    if (isFix(tubeOf(E.sel)) && (tool === 'line' || tool === 'path' || tool === 'ring')) { help(T('fx_tool_no'), true); return; }
    if (E.drawing) cancelDraw();
    E.tool = tool;
    renderTools(); renderHelp();
    if (plan) { plan.wrap.classList.toggle('is-drawing', tool !== 'select'); plan.invalidate(); }
    if (tool !== 'select' && !fromKey && plan) plan.canvas.focus({ preventScroll: true });
  }
  function defaultZ() {
    const e = entryOf(E.sel);
    if (e.k === 'drawn') { const z = zOf(e.shape); if (z != null) return z; }
    if (e.k === 'scanned' && e.xyz.length) return r4(e.xyz[0][2]);
    return E.lastZ != null ? E.lastZ : 0;
  }
  // a point's height: a snapped end's, else the previous point's (a chain stays level), else the strip's own
  const drawZ = (sp, d) => (sp.z != null ? sp.z : d && d.pts.length ? d.pts[d.pts.length - 1][2] : defaultZ());
  const ledsText = (n) => (n === 1 ? T('leds_1') : T('leds', { n }));
  const ownStart = (d) => (d && d.kind === 'path' && d.pts.length >= 2 ? [{ q: d.pts[0], label: T('start_this') }] : null);
  // an upright strip hangs from the ceiling (or a snapped end) at its natural length (60 LEDs a metre); if that
  // would pass the floor it moves up rather than squashing its LEDs, and only a strip longer than the room is
  // cut short. Used by the Vertical tool and by "Start with a vertical strip".
  function verticalSpan(t, top0) {
    const L = clamp(r4(Math.round((t.n / 60) / 0.05) * 0.05), 0.2, 6);
    const H = M.room && M.room.height ? M.room.height : null;
    let top = top0 != null ? top0 : 0;
    if (H != null && top + L > H) top = Math.max(0, H - L);
    let bottom = r4(top + L);
    if (H != null && bottom > H) bottom = r4(Math.max(top + 0.05, H));
    return [r4(top), bottom];
  }
  // a fixture is a point: kept as the shortest line there is (1 cm, upright), with its one pixel in the middle
  const pointShape = (p) => validShape({ kind: 'line', a: [r4(p[0]), r4(p[1]), r4(p[2] - 0.005)], b: [r4(p[0]), r4(p[1]), r4(p[2] + 0.005)] });
  function placeFixture(p) {
    const t = tubeOf(E.sel), en = entryOf(t.key), sh = pointShape(p);
    if (!sh) return;
    E.lastZ = r4(p[2]);
    setEntry(t.key, mounted({ k: 'drawn', shape: sh, fix: true }, en.mount));
    E.tool = 'select'; E.handle = null; E.hint = null;
    if (plan) plan.wrap.classList.remove('is-drawing');
    renderTools(); renderInspector(); if (plan) plan.invalidate();
    help(T('fx_placed', { strip: t.label }), false);
    say(T('fx_placed', { strip: t.label }) + ' ' + describeSel());
    focusInsp('.insp-pos .num-in', 2);                   // the height is typed
  }
  function placeVertical(sx, sy, e) {                  // one click: a line straight down from that spot
    const t = tubeOf(E.sel);
    const sp = snapPoint(sx, sy, e, E.sel);
    if (isFix(t)) { const p = entryOf(t.key).k !== 'none' ? infoOf(t, entryOf(t.key)).pts[0] : null; placeFixture([sp.p[0], sp.p[1], sp.z != null ? sp.z : p ? p[2] : defaultZ()]); return; }
    const [top, bottom] = verticalSpan(t, sp.z);
    const clean = validShape({ kind: 'line', a: [sp.p[0], sp.p[1], top], b: [sp.p[0], sp.p[1], bottom] });
    if (!clean) { help(T('too_short'), true); return; }
    E.lastZ = r4(top);
    commitShape(clean);
    E.tool = 'select'; E.handle = 'a'; E.hint = null;
    if (plan) plan.wrap.classList.remove('is-drawing');
    renderTools(); renderInspector(); plan.invalidate();
    help(T('vertical_done', { strip: t.label }), false);
    say(T('vertical_done', { strip: t.label }));
    focusInsp('[data-handle="a"] .num-in', 2);           // the heights are typed: start at point A's z
  }
  function drawDown(sx, sy, e) {
    if (E.tool === 'vertical') { placeVertical(sx, sy, e); return; }
    const sp = snapPoint(sx, sy, e, E.sel, ownStart(E.drawing));
    const pt = [sp.p[0], sp.p[1], drawZ(sp, E.drawing)];
    if (!E.drawing) E.drawing = { kind: E.tool, pts: [], cursor: pt, down: [sx, sy] };
    const d = E.drawing;
    d.down = [sx, sy];
    const last = d.pts[d.pts.length - 1];
    if (last) { const ls = plan.toS(last); if (Math.hypot(ls[0] - sx, ls[1] - sy) < 4) return; }   // the second click of a double-click
    if (d.kind === 'path' && d.pts.length >= 256) { help(T('points_max'), true); return; }
    d.pts.push(pt); d.cursor = pt;
    if ((d.kind === 'line' || d.kind === 'ring') && d.pts.length === 2) { finishDraw(); return; }
    E.hint = sp.hint;
    renderHelp(); plan.invalidate();
  }
  function drawMove(sx, sy, e) {
    const sp = snapPoint(sx, sy, e, E.sel, ownStart(E.drawing));
    E.drawing.cursor = [sp.p[0], sp.p[1], drawZ(sp, E.drawing)];
    E.hint = sp.hint;
    plan.invalidate();
  }
  function drawUp(sx, sy) {
    const d = E.drawing;
    if (!d) return;
    if ((d.kind === 'line' || d.kind === 'ring') && d.pts.length === 1 && Math.hypot(sx - d.down[0], sy - d.down[1]) > 6) {
      d.pts.push(d.cursor); finishDraw();               // drag to draw
    }
  }
  function cancelDraw() { E.drawing = null; E.hint = null; renderHelp(); if (plan) plan.invalidate(); }
  function finishDraw() {
    const d = E.drawing;
    E.drawing = null; E.hint = null;
    if (!d || !E.sel) return;
    let shape = null;
    if (d.kind === 'line' && d.pts.length >= 2) shape = { kind: 'line', a: d.pts[0], b: d.pts[1] };
    else if (d.kind === 'path' && d.pts.length >= 2) shape = { kind: 'path', points: d.pts.slice() };
    else if (d.kind === 'ring' && d.pts.length >= 2) {
      const c = d.pts[0], p = d.pts[1], ang = Math.atan2(p[1] - c[1], p[0] - c[0]) / TAU;
      shape = { kind: 'arc', centre: c, radius: r4(d2(c, p)), start: r4(((ang % 1) + 1) % 1), sweep: 1 };
    }
    const clean = shape && validShape(shape);
    if (!clean) { help(T('too_short'), true); plan.invalidate(); return; }
    E.lastZ = d.pts[0][2];
    commitShape(clean);
    E.tool = 'select'; E.handle = null;
    if (plan) plan.wrap.classList.remove('is-drawing');
    renderTools(); renderHelp();
    say(T('drawn', { strip: stripLabel(tubeOf(E.sel)) }) + ' ' + describeSel());
  }
  function commitShape(shape, tag) { setEntry(E.sel, drawn(entryOf(E.sel), shape), tag); }   // a fresh drawing: not reversed
  function startShape(kind) {                           // a default shape near the middle of the view, sized by the LEDs
    if (M.office || !E.sel) return;
    const t = tubeOf(E.sel);
    const v = plan && plan.v.w ? plan.toW(plan.v.w / 2, plan.v.h / 2) : [1, 1];
    const g = E.snap > 0 ? E.snap : 0.01;
    const c = [r4(Math.round(v[0] / g) * g), r4(Math.round(v[1] / g) * g), defaultZ()];
    if (isFix(t)) { placeFixture(c); return; }
    const L = clamp(r4(Math.round((t.n / 60) / 0.05) * 0.05), 0.2, 6);
    let sh;
    if (kind === 'line') sh = { kind: 'line', a: [r4(c[0] - L / 2), c[1], c[2]], b: [r4(c[0] + L / 2), c[1], c[2]] };
    else if (kind === 'path') sh = { kind: 'path', points: [[r4(c[0] - L / 4), r4(c[1] - L / 4), c[2]], [r4(c[0] - L / 4), r4(c[1] + L / 4), c[2]], [r4(c[0] + L / 4), r4(c[1] + L / 4), c[2]]] };
    else if (kind === 'vertical') {
      const [top, bottom] = verticalSpan(t, null);     // like the Vertical tool: from the ceiling, full length
      sh = { kind: 'line', a: [c[0], c[1], top], b: [c[0], c[1], bottom] };
    } else sh = { kind: 'arc', centre: c, radius: clamp(r4(Math.round((t.n / 60) / TAU / 0.05) * 0.05), 0.1, 5), start: 0, sweep: 1 };
    const clean = validShape(sh);
    if (!clean) return;
    commitShape(clean);
    E.handle = kind === 'ring' ? 'centre' : kind === 'path' ? 0 : 'a';
    renderInspector(); if (plan) plan.invalidate();
    say((kind === 'vertical' ? T('vertical_done', { strip: t.label }) : T('drawn', { strip: t.label })) + ' ' + describeSel());
    focusInsp('.insp-pt .num-in', kind === 'vertical' ? 2 : 0);
  }
  function focusInsp(sel, idx) {                        // after the inspector was rebuilt: put focus where the work goes on
    requestAnimationFrame(() => {
      const all = R.insp ? R.insp.querySelectorAll(sel) : [];
      const f = all[idx || 0] || all[0];
      if (!f) return;
      f.focus({ preventScroll: true }); if (f.select) f.select();
      const box = R.insp;                               // centred in the inspector: the title and point heading stay in view
      if (box && box.scrollHeight > box.clientHeight) {
        const y = f.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
        box.scrollTop = Math.max(0, y - box.clientHeight / 2);
      }
    });
  }

  // ---------------------------------------------------------------- dragging
  function hitHandle(sx, sy) {
    let best = null, bd = 9;
    const hs = currentHandles();
    for (const h of hs) {
      const s = plan.toS(h.p), d = Math.hypot(s[0] - sx, s[1] - sy);
      if (d < bd) { bd = d; best = h; }
    }
    if (best) {                                         // other handles on the same spot
      const b = plan.toS(best.p);
      const same = hs.filter((h) => h !== best && Math.hypot(plan.toS(h.p)[0] - b[0], plan.toS(h.p)[1] - b[1]) < 3);
      const en = entryOf(E.sel), sh = en.k === 'drawn' ? en.shape : null;
      const last = sh && sh.kind === 'path' ? sh.points.length - 1 : -1;
      // a vertical line (A over B): the tube moves; a closed loop's shared corner: both ends move together
      const coincide = !!(sh && sh.kind === 'line' && same.length && (best.id === 'a' || best.id === 'b'));
      const pair = last > 1 && same.length && [best.id, ...same.map((h) => h.id)].includes(0) && [best.id, ...same.map((h) => h.id)].includes(last)
        && (best.id === 0 || best.id === last) ? (best.id === 0 ? last : 0) : null;
      best = Object.assign({ coincide, pair }, best);
    }
    return best;
  }
  function onPointer(type, e, sx, sy) {
    const model = planModel();
    if (type === 'down') {
      if (M.office && !M.unlocked) { const k = plan.hitTube(sx, sy, model); if (k) { select(k); return false; } return 'pan'; }
      if (E.tool === 'select') {
        const h0 = hitHandle(sx, sy);
        const h = h0 && !h0.coincide ? h0 : null;
        if (h) {
          E.handle = h.id;
          E.drag = { type: 'handle', id: h.id, pair: h.pair, snap: snapshot(), changed: false, down: [sx, sy], downC: [e.clientX, e.clientY] };
          renderInspector(); plan.invalidate(); say(describeSel());
          return true;
        }
        const k = h0 ? E.sel : plan.hitTube(sx, sy, model);
        if (k) {
          if (k !== E.sel) select(k, { quiet: false });
          else if (E.handle != null) { E.handle = null; renderInspector(); plan.invalidate(); }
          if (!movable(k)) return false;
          const en = entryOf(k);
          E.drag = { type: 'move', key: k, snap: snapshot(), changed: false, down: [sx, sy], downC: [e.clientX, e.clientY], entry: en,
            anchor: en.fix ? infoOf(tubeOf(k), en).pts[0] : en.k === 'drawn' ? endsOf(en.shape)[0] : en.xyz[0], w0: plan.toW(sx, sy) };
          return true;
        }
        return 'pan';
      }
      if (!E.sel) { help(T('pick_first'), true); return 'pan'; }
      drawDown(sx, sy, e);
      return true;
    }
    if (type === 'move') {
      if (E.drag) dragMove(sx, sy, e);
      else if (E.drawing) drawMove(sx, sy, e);
      return;
    }
    if (type === 'up') {
      if (E.drag) dragEnd();
      else if (E.drawing) drawUp(sx, sy);
      return;
    }
    if (type === 'hover') {
      if (E.drawing || (E.tool !== 'select' && !M.office)) {
        if (E.drawing) drawMove(sx, sy, e);
        else { const sp = snapPoint(sx, sy, e, E.sel); E.hint = sp.hint; plan.invalidate(); }
        plan.setCursor('crosshair');
        return;
      }
      const h0 = !M.office && hitHandle(sx, sy);
      const h = h0 && !h0.coincide ? h0 : null;
      const k = h0 ? E.sel : plan.hitTube(sx, sy, model);
      const hh = h ? h.id : null;
      if (k !== E.hover || hh !== E.hoverHandle) { E.hover = k; E.hoverHandle = hh; plan.invalidate(); }
      plan.setCursor(plan.spaceHeld() ? 'grab' : h ? 'move' : k ? (movable(k) ? 'grab' : 'pointer') : 'default');
      return;
    }
    if (type === 'leave') {
      if (E.hover || E.hoverHandle != null || (E.hint && !E.drawing)) { E.hover = null; E.hoverHandle = null; if (!E.drawing) E.hint = null; plan.invalidate(); }
      return;
    }
    if (type === 'click-empty') {
      if (E.handle != null) { E.handle = null; renderInspector(); plan.invalidate(); say(describeSel()); }
      return;
    }
    if (type === 'dbl') {
      if (E.drawing && E.drawing.kind === 'path') { if (E.drawing.pts.length >= 2) finishDraw(); return; }
      if (E.tool === 'select' && !M.office) {
        const en = entryOf(E.sel);
        if (en.k === 'drawn' && !en.fix && en.shape.kind !== 'arc') insertPointAt(sx, sy, e);
      }
    }
  }
  function dragMove(sx, sy, e) {
    const d = E.drag;
    // the threshold is measured on the screen: the canvas itself may move under the pointer (a help line wraps)
    if (!d.changed && (d.downC ? Math.hypot(e.clientX - d.downC[0], e.clientY - d.downC[1]) : Math.hypot(sx - d.down[0], sy - d.down[1])) < 4) return;
    if (d.type === 'handle') {
      const en = entryOf(E.sel);
      if (en.k !== 'drawn') return;
      const h = handlesOf(en.shape).find((x) => x.id === d.id);
      if (!h) return;
      const pts = en.shape.kind === 'path' ? en.shape.points : null;
      const other = pts && pts.length >= 3 && d.pair == null && (d.id === 0 || d.id === pts.length - 1) ? [{ q: pts[d.id === 0 ? pts.length - 1 : 0], label: T('start_this') }] : null;
      const sp = snapPoint(sx, sy, e, E.sel, other);
      const np = [sp.p[0], sp.p[1], sp.z != null && (d.id !== 'radius' && d.id !== 'sweep') ? sp.z : h.p[2]];
      let moved = moveHandle(en.shape, d.id, np);
      if (d.pair != null) moved = moveHandle(moved, d.pair, np);    // a closed loop stays closed
      const next = validShape(moved);
      E.hint = sp.hint;
      if (!next) { plan.invalidate(); return; }
      M.entries = Object.assign({}, M.entries, { [E.sel]: drawn(en, next) });
    } else {
      const w = plan.toW(sx, sy);
      const en = d.entry;
      let dx, dy;
      if (en.k === 'scanned') {                         // a scan moves by steps of 1 cm (Shift 10 cm, Alt free), not onto a grid
        const g = e.altKey ? 0 : e.shiftKey ? 0.1 : 0.01;
        const q = (v) => (g ? r4(Math.round(v / g) * g) : r4(v));
        dx = q(w[0] - d.w0[0]); dy = q(w[1] - d.w0[1]);
        E.hint = null;
      } else {
        const target = [d.anchor[0] + w[0] - d.w0[0], d.anchor[1] + w[1] - d.w0[1]];
        const ts = plan.toS(target);
        const sp = snapPoint(ts[0], ts[1], e, d.key);
        dx = sp.p[0] - d.anchor[0]; dy = sp.p[1] - d.anchor[1];
        E.hint = sp.hint;
      }
      const next = movedEntry(en, [dx, dy, 0], 0);
      if (!next) { help(T('limit'), true); plan.invalidate(); return; }
      M.entries = Object.assign({}, M.entries, { [d.key]: next });
      plan.setCursor('grabbing');
    }
    d.changed = true;
    refreshLight();
  }
  function dragEnd() {
    const d = E.drag;
    E.drag = null; E.hint = null;
    if (d && d.changed) {
      M.undo.push(d.snap); if (M.undo.length > 200) M.undo.shift();
      M.redo = []; M.lastTag = '';
      afterChange();
      say(describeSel());
    }
    if (plan) plan.invalidate();
  }
  function insertPointAt(sx, sy, e) {
    const en = entryOf(E.sel), sh = en.shape;
    const pts = sh.kind === 'line' ? [sh.a, sh.b] : sh.points;
    if (pts.length >= 256) { help(T('points_max'), true); return; }
    let bi = -1, bd = 10;
    for (let i = 1; i < pts.length; i++) {
      const d = segDist(sx, sy, plan.toS(pts[i - 1]), plan.toS(pts[i]));
      if (d < bd) { bd = d; bi = i; }
    }
    if (bi < 0) return;
    const sp = snapPoint(sx, sy, e, E.sel);
    const z = (pts[bi - 1][2] + pts[bi][2]) / 2;
    const np = pts.slice(); np.splice(bi, 0, [sp.p[0], sp.p[1], r4(z)]);
    const next = validShape(withReverse({ kind: 'path', points: np }, sh));
    if (!next) return;
    setEntry(E.sel, drawn(en, next));
    E.handle = bi;
    renderInspector(); plan.invalidate(); say(describeSel());
  }
  function addPoint() {                                 // the inspector's "Add a point": halfway along the next segment
    const en = entryOf(E.sel);
    if (en.k !== 'drawn' || en.shape.kind === 'arc') return;
    const sh = en.shape, pts = sh.kind === 'line' ? [sh.a, sh.b] : sh.points;
    if (pts.length >= 256) { help(T('points_max'), true); return; }
    let i = typeof E.handle === 'number' ? E.handle : E.handle === 'b' ? 1 : 0;
    if (i >= pts.length - 1) i = pts.length - 2;
    const a = pts[i], b = pts[i + 1];
    const mid = [r4((a[0] + b[0]) / 2), r4((a[1] + b[1]) / 2), r4((a[2] + b[2]) / 2)];
    const np = pts.slice(); np.splice(i + 1, 0, mid);
    const next = validShape(withReverse({ kind: 'path', points: np }, sh));
    if (!next) return;
    setEntry(E.sel, drawn(en, next));
    E.handle = i + 1;
    renderInspector(); plan.invalidate(); say(describeSel());
  }
  function removePoint() {
    const en = entryOf(E.sel);
    if (en.k !== 'drawn' || en.shape.kind !== 'path' || typeof E.handle !== 'number') return false;
    const pts = en.shape.points;
    if (pts.length <= 2) return false;
    const np = pts.filter((p, i) => i !== E.handle);
    const next = validShape(withReverse({ kind: 'path', points: np }, en.shape));
    if (!next) return false;
    const h = Math.min(E.handle, np.length - 1);
    setEntry(E.sel, drawn(en, next));
    E.handle = h;
    renderInspector(); plan.invalidate();
    say(T('removed_pt') + ' ' + describeSel());
    return true;
  }
  function unmap() {
    const t = tubeOf(E.sel);
    if (!t || M.office || entryOf(t.key).k === 'none') return;
    setEntry(t.key, NONE);
    E.handle = null;
    renderAll();
    say(T('unmapped', { strip: t.label }));
  }
  function deleteSel() { if (!removePoint()) unmap(); }
  function toggleReverse() {
    const en = entryOf(E.sel);
    if (en.k !== 'drawn' || M.office) return;
    const sh = Object.assign({}, en.shape);
    if (sh.reverse) delete sh.reverse; else sh.reverse = true;
    setEntry(E.sel, drawn(en, sh));
    say(sh.reverse ? T('reverse_on') : T('reverse_off'));
  }
  function nudge(dx, dy) {
    const t = tubeOf(E.sel);
    if (!t || !movable(t.key)) return;
    const en = entryOf(t.key);
    if (en.k === 'none') return;
    let next;
    if (en.k === 'scanned') { moveSel([dx, dy, 0], 0, 'nudge:' + dx + ',' + dy); return; }
    else if (E.handle != null) {
      const h = handlesOf(en.shape).find((x) => x.id === E.handle);
      const sh = h && validShape(moveHandle(en.shape, E.handle, [h.p[0] + dx, h.p[1] + dy, h.p[2]]));
      if (!sh) return;
      next = drawn(en, sh);
    } else next = drawn(en, translate(en.shape, dx, dy, 0));
    setEntry(t.key, next, 'nudge:' + t.key + ':' + E.handle);
    say(describeSel());
  }
  function cycleHandle(dir, wrap) {
    const hs = currentHandles();
    if (!hs.length) return false;
    let i = hs.findIndex((h) => h.id === E.handle);
    if (i < 0) i = dir > 0 ? 0 : hs.length - 1;
    else {
      i += dir;
      if (i < 0 || i >= hs.length) {
        if (!wrap) { E.handle = null; renderInspector(); plan.invalidate(); return false; }
        i = (i + hs.length) % hs.length;
      }
    }
    E.handle = hs[i].id;
    renderInspector(); plan.invalidate(); say(describeSel());
    return true;
  }

  // ---------------------------------------------------------------- keys
  function onPlanKey(e) {
    const k = e.key;
    if ((k === '[' || k === ']' || k === '{' || k === '}') && !e.metaKey && e.ctrlKey === e.altKey) {   // (AltGr: Ctrl+Alt)
      const dir = k === ']' || k === '}' ? 1 : -1;
      if (!cycleHandle(dir, true) && (entryOf(E.sel).k === 'scanned' || entryOf(E.sel).fix)) moveSel([0, 0, 0], dir * (e.shiftKey || k === '{' || k === '}' ? 5 : 1), 'turn');
      e.preventDefault(); return true;
    }
    if (e.ctrlKey || e.metaKey) return false;
    if (k === 'Escape') {
      if (E.drawing) cancelDraw();
      else if (E.tool !== 'select') setTool('select', true);
      else if (E.handle != null) { E.handle = null; renderInspector(); plan.invalidate(); say(describeSel()); }
      else return false;
      e.preventDefault(); return true;
    }
    if (k === 'Enter' && E.drawing && E.drawing.kind === 'path') { if (E.drawing.pts.length >= 2) finishDraw(); e.preventDefault(); return true; }
    if (k === 'Backspace' && E.drawing) {
      E.drawing.pts.pop();
      if (!E.drawing.pts.length) cancelDraw(); else { renderHelp(); plan.invalidate(); }
      e.preventDefault(); return true;
    }
    if ((k === 'Delete' || k === 'Backspace') && !M.office) { if (E.sel) { deleteSel(); e.preventDefault(); return true; } return false; }
    if (k === 'Tab' && !e.altKey) { if (!E.drawing && cycleHandle(e.shiftKey ? -1 : 1, false)) { e.preventDefault(); return true; } return false; }
    if (k.startsWith('Arrow') && !e.altKey) {
      const m = e.shiftKey ? 10 : 1;
      const dx = k === 'ArrowLeft' ? -1 : k === 'ArrowRight' ? 1 : 0, dy = k === 'ArrowUp' ? -1 : k === 'ArrowDown' ? 1 : 0;
      const st = entryOf(E.sel).k === 'scanned' ? 0.01 : step();     // a scan moves by 1 cm, a drawing by the snap
      if (E.sel && movable(E.sel)) nudge(r4(dx * st * m), r4(dy * st * m));
      else plan.panBy(-dx * 40 * m, -dy * 40 * m);
      e.preventDefault(); return true;
    }
    if (e.altKey) return false;
    const low = k.toLowerCase();
    if (low === 'f') { fitPlan(); e.preventDefault(); return true; }
    if (!M.office) {
      const tool = { v: 'select', l: 'line', p: 'path', r: 'ring', u: 'vertical' }[low];
      if (tool) { setTool(tool, true); e.preventDefault(); return true; }
    }
    return false;
  }
  function onRootKey(e) {
    const tg = e.target, tag = tg.tagName;
    const typing = (tag === 'INPUT' && tg.type !== 'checkbox' && tg.type !== 'button') || tag === 'TEXTAREA' || tag === 'SELECT';
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !typing) {
      const low = e.key.toLowerCase();
      if (low === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (low === 'y') { e.preventDefault(); redo(); }
    }
  }

  const fitSig = () => JSON.stringify([M.pid, M.tubes.map((t) => t.key), M.room && M.room.size]);
  function fitPlan() {
    if (!plan) return;
    M.fitSig = fitSig();
    const floor = floorOf();
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    const add = (p) => { b[0] = Math.min(b[0], p[0]); b[1] = Math.min(b[1], p[1]); b[2] = Math.max(b[2], p[0]); b[3] = Math.max(b[3], p[1]); };
    if (M.room && M.room.size) { add([0, 0]); add(M.room.size); }
    planModel().tubes.forEach((t) => { if (t.geom) t.geom.forEach(add); });
    M.tubes.forEach((t) => {                            // where the beams land too, up to 3 m from the fixture
      const a = t.fx && aimOf(t, floor);
      if (!a || !a.hit) return;
      const o = a.pose.lens, dx = a.hit.p[0] - o[0], dy = a.hit.p[1] - o[1], k = Math.min(1, 3 / (Math.hypot(dx, dy) || 1));
      add([o[0] + dx * k, o[1] + dy * k]);
    });
    if (!isFinite(b[0])) { add([0, 0]); add([6, 4]); }
    plan.fit(b);
  }

  // ---------------------------------------------------------------- overlay: handles, the shape being drawn, snap hints
  function paint(ctx, view, model) {
    const fixtures = M.tubes.filter((x) => x.fx && entryOf(x.key).k !== 'none');
    if (fixtures.length) {                              // where each fixture's beam goes: a line to where its middle lands
      const floor = floorOf();
      for (const x of fixtures) {
        if (x.fx.light === false) continue;
        const a = aimOf(x, floor), on = x.key === E.sel;
        if (!a) continue;
        const p = view.toS(a.pose.at), far = a.hit ? a.hit.p : a.pose.lens.map((c, i) => c + a.pose.dir[i] * 30), q = view.toS(far), L = Math.hypot(q[0] - p[0], q[1] - p[1]);
        ctx.strokeStyle = on ? ACC() : INK(0.35); ctx.lineWidth = on ? 2 : 1;
        if (L > 3) { ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); }
        if (a.hit) { ctx.beginPath(); ctx.arc(q[0], q[1], on ? 4 : 3, 0, TAU); if (a.hit.plane === 'floor') { ctx.fillStyle = ctx.strokeStyle; ctx.fill(); } else ctx.stroke(); }   // (a ring: the ceiling)
      }
    }
    const t = model.tubes.find((x) => x.key === E.sel);
    if (t && t.pts && t.n > 1) {                         // where the data starts and which way it runs
      const p0 = view.toS(t.pts[0]), p1 = view.toS(t.pts[Math.min(t.n - 1, Math.max(1, Math.round(t.n / 12)))]);
      ctx.strokeStyle = ACC(); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(p0[0], p0[1], 7, 0, TAU); ctx.stroke();
      const dx = p1[0] - p0[0], dy = p1[1] - p0[1], L = Math.hypot(dx, dy);
      if (L > 14) {
        const ux = dx / L, uy = dy / L, ax = p0[0] + ux * 22, ay = p0[1] + uy * 22;
        ctx.fillStyle = ACC(); ctx.beginPath();
        ctx.moveTo(ax + ux * 7, ay + uy * 7); ctx.lineTo(ax - uy * 5, ay + ux * 5); ctx.lineTo(ax + uy * 5, ay - ux * 5); ctx.closePath(); ctx.fill();
      }
      ctx.font = tf('mono', 11, 500); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 3; ctx.strokeStyle = HALO(); ctx.strokeText('0', p0[0] + 9, p0[1] + 12); ctx.fillStyle = ACC(); ctx.fillText('0', p0[0] + 9, p0[1] + 12);
    }
    if (!M.office && !E.drawing) {
      const en = entryOf(E.sel);
      if (en.k === 'drawn' && !en.fix) {
        if (en.shape.kind === 'arc') {                   // radius guide
          const c = view.toS(en.shape.centre), r = view.toS(arcAt(en.shape, en.shape.start));
          ctx.setLineDash([4, 4]); ctx.strokeStyle = ACC(0.55); ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(c[0], c[1]); ctx.lineTo(r[0], r[1]); ctx.stroke(); ctx.setLineDash([]);
        }
        for (const h of handlesOf(en.shape)) {
          const s = view.toS(h.p), on = h.id === E.handle, hov = h.id === E.hoverHandle;
          ctx.lineWidth = 2;
          ctx.fillStyle = on ? ACC() : tc('--stage'); ctx.strokeStyle = on || hov ? ACC() : INK();
          if (h.id === 'centre') {
            ctx.beginPath(); ctx.arc(s[0], s[1], 6.5, 0, TAU); ctx.fill(); ctx.stroke();
            ctx.strokeStyle = on ? tc('--stage') : INK(); ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.moveTo(s[0] - 3.5, s[1]); ctx.lineTo(s[0] + 3.5, s[1]); ctx.moveTo(s[0], s[1] - 3.5); ctx.lineTo(s[0], s[1] + 3.5); ctx.stroke();
          } else if (h.id === 'radius' || h.id === 'sweep') {
            ctx.beginPath(); ctx.moveTo(s[0], s[1] - 7); ctx.lineTo(s[0] + 7, s[1]); ctx.lineTo(s[0], s[1] + 7); ctx.lineTo(s[0] - 7, s[1]); ctx.closePath(); ctx.fill(); ctx.stroke();
          } else { ctx.fillRect(s[0] - 5.5, s[1] - 5.5, 11, 11); ctx.strokeRect(s[0] - 5.5, s[1] - 5.5, 11, 11); }
          if (on || hov) {
            ctx.font = tf('mono', 11, 500); ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
            const lab = typeof h.id === 'number' ? String(h.id + 1) : h.id === 'a' ? 'A' : h.id === 'b' ? 'B' : '';
            if (lab) { ctx.lineWidth = 3; ctx.strokeStyle = HALO(); ctx.strokeText(lab, s[0] + 9, s[1] - 7); ctx.fillStyle = ACC(); ctx.fillText(lab, s[0] + 9, s[1] - 7); }
          }
        }
      }
    }
    if (E.drawing) {                                    // the shape being drawn, dashed
      const d = E.drawing, pts = d.pts.concat([d.cursor]);
      ctx.setLineDash([6, 5]); ctx.strokeStyle = ACC(); ctx.lineWidth = 2;
      if (d.kind === 'ring' && pts.length >= 2) {
        const c = view.toS(pts[0]), r = Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]) * view.v.s;
        ctx.beginPath(); ctx.arc(c[0], c[1], r, 0, TAU); ctx.stroke();
        const q = view.toS(pts[1]); ctx.beginPath(); ctx.moveTo(c[0], c[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
      } else {
        ctx.beginPath(); pts.forEach((p, i) => { const q = view.toS(p); if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); }); ctx.stroke();
      }
      ctx.setLineDash([]);
      d.pts.forEach((p) => { const q = view.toS(p); ctx.fillStyle = ACC(); ctx.fillRect(q[0] - 4, q[1] - 4, 8, 8); });
      if (d.pts.length) {                               // the length so far
        const a = d.pts[d.pts.length - 1], b = d.cursor, q = view.toS(b);
        const len = d.kind === 'ring' ? Math.hypot(b[0] - a[0], b[1] - a[1]) : Math.hypot(b[0] - a[0], b[1] - a[1]);
        const txt = (d.kind === 'ring' ? 'r ' : '') + fmtFixed(len, 2) + ' m';
        ctx.font = tf('mono', 12, 500); ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.lineWidth = 3; ctx.strokeStyle = HALO(); ctx.strokeText(txt, q[0] + 12, q[1] + 10); ctx.fillStyle = ACC(); ctx.fillText(txt, q[0] + 12, q[1] + 10);
      }
    }
    if (E.hint && (E.drawing || E.drag || E.tool !== 'select')) {
      const s = view.toS(E.hint.p);
      ctx.strokeStyle = ACC(); ctx.lineWidth = 1.5;
      if (E.hint.end) {
        ctx.beginPath(); ctx.arc(s[0], s[1], 10, 0, TAU); ctx.stroke();
        ctx.font = tf('text', 13); ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
        ctx.lineWidth = 3; ctx.strokeStyle = HALO(); ctx.strokeText(E.hint.label, s[0] + 13, s[1] - 8);
        ctx.fillStyle = ACC(); ctx.fillText(E.hint.label, s[0] + 13, s[1] - 8);
      } else {
        ctx.beginPath(); ctx.moveTo(s[0] - 6, s[1]); ctx.lineTo(s[0] + 6, s[1]); ctx.moveTo(s[0], s[1] - 6); ctx.lineTo(s[0], s[1] + 6); ctx.stroke();
      }
    }
  }

  // ---------------------------------------------------------------- building the panel
  function build(root) {
    R.root = root;
    root.classList.add('map');
    R.unlockBtn = el('button', { type: 'button', class: 'btn btn-small map-unlock', onclick: () => setUnlocked(!M.unlocked) });
    R.dupBtn = el('button', { type: 'button', class: 'btn btn-small btn-ghost map-dup', onclick: () => host.duplicate() });
    R.office = el('div', { class: 'banner map-office', hidden: true },
      el('span', { class: 'map-office-text' }), el('span', { class: 'map-office-acts' }, R.unlockBtn, R.dupBtn));
    R.empty = el('div', { class: 'map-empty', hidden: true },
      el('p', { class: 'map-empty-text' }),
      el('button', { type: 'button', class: 'btn btn-small', onclick: () => host.goDevices() }));
    R.loading = el('p', { class: 'hint map-loading', hidden: true });
    R.phone = el('p', { class: 'banner map-phone' });
    // toolbar
    const toolBtn = (id, icon) => el('button', { type: 'button', class: 'map-tool', 'data-tool': id, 'aria-pressed': 'false',
      onclick: () => setTool(id) }, svg(icon), el('span', { class: 'map-tool-text' }));
    R.tools = el('div', { class: 'map-tools', role: 'group' },
      toolBtn('select', 'i-cursor'), toolBtn('line', 'i-line'), toolBtn('path', 'i-path'), toolBtn('ring', 'i-ring'), toolBtn('vertical', 'i-vertical'));
    R.snapSel = el('select', { class: 'map-snap-sel', onchange: (e) => { E.snap = Number(e.target.value); host.store.set('mapSnap', String(E.snap)); renderInspector(); } },
      ...[0, 0.01, 0.05, 0.1, 0.5].map((v) => el('option', { value: String(v) })));
    R.snapEnds = el('input', { type: 'checkbox', class: 'map-ends-cb', onchange: (e) => { E.snapEnds = e.target.checked; host.store.set('mapEnds', E.snapEnds ? '1' : '0'); } });
    R.undoBtn = el('button', { type: 'button', class: 'icon-only map-icon', onclick: undo }, svg('i-undo'));
    R.redoBtn = el('button', { type: 'button', class: 'icon-only map-icon', onclick: redo }, svg('i-redo'));
    R.fitBtn = el('button', { type: 'button', class: 'btn btn-small btn-ghost map-fit', onclick: () => { fitPlan(); } }, svg('i-fit'), el('span', { class: 'map-fit-text' }));
    R.snapLabel = el('span', { class: 'map-snap-label' });
    R.endsLabel = el('span', {});
    R.keysSum = el('summary', { class: 'icon-only map-icon' }, svg('i-help'), el('span', { class: 'sr-only map-keys-name' }));
    R.keysList = el('ul', { class: 'map-keys-list' });
    R.keys = el('details', { class: 'map-keys' }, R.keysSum, el('div', { class: 'map-keys-pop' }, el('p', { class: 'mini-title map-keys-title' }), R.keysList));
    R.keys.addEventListener('keydown', (e) => { if (e.key === 'Escape' && R.keys.open) { R.keys.open = false; R.keysSum.focus(); e.stopPropagation(); } });
    R.edit = el('div', { class: 'map-edit' },
      R.tools,
      el('div', { class: 'map-snap' }, el('label', { class: 'map-snap-field' }, R.snapLabel, R.snapSel),
        el('label', { class: 'map-check' }, R.snapEnds, R.endsLabel)),
      el('div', { class: 'map-hist' }, R.undoBtn, R.redoBtn),
      R.fitBtn, R.keys);
    // save
    R.saveState = el('span', { class: 'save-state', 'aria-live': 'polite' });
    const two = (cls) => [el('span', { class: 'lbl-long ' + cls }), el('span', { class: 'lbl-short', 'aria-hidden': 'true' })];
    R.discardBtn = el('button', { type: 'button', class: 'btn btn-small btn-ghost', onclick: () => askDiscard() }, ...two(''));
    R.saveBtn = el('button', { type: 'button', class: 'btn btn-small btn-primary', onclick: () => save() }, ...two(''));
    R.saveErr = el('p', { class: 'form-error map-save-err', role: 'alert', hidden: true });
    R.save = el('div', { class: 'map-save' }, R.saveState, R.discardBtn, R.saveBtn);
    R.bar = el('div', { class: 'map-bar' }, R.edit, R.save);
    // strips
    R.stripsTitle = el('h3', { class: 'sub-title', id: 'mapStripsTitle' });
    R.count = el('p', { class: 'map-count' });
    R.list = el('div', { class: 'strip-list', role: 'listbox', 'aria-labelledby': 'mapStripsTitle', onkeydown: listKeys });
    R.strips = el('aside', { class: 'map-strips' }, R.stripsTitle, R.count, R.list);
    // plan
    R.help = el('p', { class: 'map-help', id: 'mapHelp' });
    R.planBox = el('div', { class: 'plan-box' });
    R.centre = el('div', { class: 'map-centre' }, R.help, R.planBox);
    // the right column: the details of the selection and the 3D view (both on wide screens, one at a time below)
    R.insp = el('section', { class: 'map-insp' });
    const paneBtn = (id) => el('button', { type: 'button', class: 'map-pane', 'data-pane': id, 'aria-pressed': 'false',
      onclick: () => {
        E.pane = id; host.store.set('mapPane', id); renderTools();
        if (id === '3d' && window.Projects && window.Projects.viewShown) window.Projects.viewShown();
      } });
    R.panes = el('div', { class: 'map-panes', role: 'group' }, paneBtn('insp'), paneBtn('3d'));
    R.v3Title = el('h3', { class: 'sub-title' });
    R.slot = el('div', { class: 'setup-frame map-frame' });
    R.v3 = el('section', { class: 'map-3d' }, R.v3Title, R.slot);
    R.side = el('div', { class: 'map-side', 'data-pane': 'insp' }, R.panes, R.insp, R.v3);
    R.grid = el('div', { class: 'map-grid' }, R.strips, R.centre, R.side);
    R.live = el('p', { class: 'sr-only', 'aria-live': 'polite' });
    R.main = el('div', { class: 'map-main' }, R.bar, R.saveErr, R.grid);
    root.append(R.office, R.empty, R.loading, R.phone, R.main, R.live);
    root.addEventListener('keydown', onRootKey);
    window.addEventListener('resize', () => { if (E.visible) sizeGrid(); });

    plan = createPlanView(R.planBox, {
      focusable: true, getModel: planModel, paint, onPointer, onKey: onPlanKey,
      selected: () => E.sel, hovered: () => E.hover, colour: colourAt,
      onFirstSize: () => { if (M.loaded) fitPlan(); },
    });
    plan.canvas.setAttribute('tabindex', '0');
    plan.canvas.setAttribute('role', 'application');
    plan.canvas.setAttribute('aria-describedby', 'mapHelp');
    plan.canvas.addEventListener('focus', () => { if (!E.sel && M.tubes.length && !M.office) { /* say how to start */ say(T('help_none')); } });
  }

  // ---------------------------------------------------------------- rendering
  function renderAll() {
    if (!R.root) return;
    const has = M.loaded && M.tubes.length > 0;
    R.loading.hidden = M.loaded;
    R.loading.textContent = T('loading');
    R.empty.hidden = !(M.loaded && !M.tubes.length);
    R.empty.querySelector('.map-empty-text').textContent = T('empty');
    R.empty.querySelector('button').textContent = T('go_devices');
    R.main.hidden = !(has || (M.loaded && !M.office));   // (no strips yet: the plan and the room fields still show)
    R.phone.hidden = !has;
    R.phone.textContent = T('phone');
    R.office.hidden = !(M.loaded && M.office);
    R.office.querySelector('.map-office-text').textContent = T(M.unlocked ? 'office_unlocked' : 'office_note');
    R.office.classList.toggle('is-unlocked', M.unlocked);
    R.unlockBtn.textContent = T(M.unlocked ? 'lock' : 'unlock');
    R.dupBtn.textContent = T('duplicate');
    R.root.classList.toggle('is-office', M.office);
    R.root.classList.toggle('is-unlocked', M.office && M.unlocked);
    syncView();
    renderTools();
    if (E.visible) requestAnimationFrame(sizeGrid);
    renderSave();
    renderList();
    renderHelp();
    renderInspector();
  }

  function renderTools() {
    if (!R.tools) return;
    R.tools.setAttribute('aria-label', T('tools'));
    R.edit.hidden = !canMove();                         // the office unlocked: undo, redo, Fit and the keys; no tools
    R.save.hidden = !canMove();
    R.tools.hidden = !canDraw();
    R.snapSel.closest('.map-snap').hidden = !canDraw();
    const fix = isFix(tubeOf(E.sel));
    for (const b of R.tools.querySelectorAll('.map-tool')) {
      const id = b.dataset.tool, as = fix && id === 'vertical' ? 'place' : id, no = fix && as !== 'place' && id !== 'select';
      b.querySelector('.map-tool-text').textContent = T('t_' + as);
      const off = id !== 'select' && !E.sel;
      b.setAttribute('aria-pressed', String(E.tool === id));
      b.setAttribute('aria-disabled', off || no ? 'true' : 'false');
      b.title = off ? T('pick_first') : no ? T('fx_tool_no') : T('t_' + as + '_k');
      b.setAttribute('aria-keyshortcuts', { select: 'V', line: 'L', path: 'P', ring: 'R', vertical: 'U' }[id]);
    }
    R.insp.setAttribute('aria-label', T('inspector'));
    R.panes.setAttribute('aria-label', T('panes'));
    for (const b of R.panes.querySelectorAll('.map-pane')) {
      b.textContent = T(b.dataset.pane === '3d' ? 'pane_3d' : 'pane_insp');
      b.setAttribute('aria-pressed', String(E.pane === b.dataset.pane));
    }
    R.side.dataset.pane = E.pane;
    R.keysSum.title = T('keys');
    R.keysSum.querySelector('.map-keys-name').textContent = T('keys');
    R.keys.querySelector('.map-keys-title').textContent = T('keys');
    const kl = T('keys_list').split('|');
    if (R.keysList.dataset.sig !== kl.join('|')) { R.keysList.dataset.sig = kl.join('|'); R.keysList.replaceChildren(...kl.map((x) => el('li', { text: x }))); }
    R.snapLabel.textContent = T('snap');
    const opts = R.snapSel.options;
    [T('snap_off'), '1 cm', '5 cm', '10 cm', '50 cm'].forEach((s, i) => { opts[i].textContent = s; });
    R.snapSel.value = String(E.snap);
    R.endsLabel.textContent = T('snap_ends');
    R.snapEnds.checked = E.snapEnds;
    R.snapEnds.closest('label').title = T('snap_ends_k');
    const can = (b, ok, k, off) => { b.setAttribute('aria-disabled', ok ? 'false' : 'true'); b.setAttribute('aria-label', T(k)); b.title = ok ? T(k + '_k') : T(off); };
    can(R.undoBtn, M.undo.length > 0, 'undo', 'nothing_undo');
    can(R.redoBtn, M.redo.length > 0, 'redo', 'nothing_redo');
    R.undoBtn.setAttribute('aria-keyshortcuts', 'Control+Z');
    R.redoBtn.setAttribute('aria-keyshortcuts', 'Control+Y Control+Shift+Z');
    R.fitBtn.querySelector('.map-fit-text').textContent = T('fit');
    R.fitBtn.title = T('fit_k');
    R.v3Title.textContent = T('view3d');
    if (plan) plan.canvas.setAttribute('aria-label', T('plan_label'));
    if (plan) plan.wrap.classList.toggle('is-drawing', E.tool !== 'select' && !M.office);
  }

  function renderSave() {
    if (!R.save) return;
    const stLong = M.saving ? T('saving') : M.dirty ? T('unsaved') : T('saved');   // narrow windows: one short word
    if (R.saveState.dataset.s !== stLong) {             // (a live region: only a real change is announced)
      R.saveState.dataset.s = stLong;
      R.saveState.replaceChildren(el('span', { class: 'lbl-long', text: stLong }),
        el('span', { class: 'lbl-short', 'aria-hidden': 'true', text: M.saving ? T('saving') : M.dirty ? T('unsaved_short') : T('saved_short') }));
    }
    R.saveState.title = stLong;
    R.saveState.classList.toggle('is-dirty', M.dirty);
    R.saveBtn.querySelector('.lbl-long').textContent = T('save');
    R.saveBtn.querySelector('.lbl-short').textContent = T('save_short');
    R.discardBtn.querySelector('.lbl-long').textContent = T('discard');
    R.discardBtn.querySelector('.lbl-short').textContent = T('discard_short');
    const can = M.dirty && !M.saving;
    R.saveBtn.setAttribute('aria-disabled', can ? 'false' : 'true');
    R.discardBtn.setAttribute('aria-disabled', can ? 'false' : 'true');
    R.saveBtn.title = can ? '' : M.saving ? T('saving') : T('nothing_save');
    R.discardBtn.title = can ? '' : T('nothing_save');
    R.saveErr.hidden = !M.saveErr;
    R.saveErr.textContent = M.saveErr ? T('save_err', { msg: M.saveErr }) : '';
  }

  function statusOf(t) {
    const e = entryOf(t.key);
    return e.k === 'drawn' ? 'drawn' : e.k === 'scanned' ? 'scanned' : 'none';
  }
  function renderList() {
    if (!R.list) return;
    const nFx = M.tubes.filter((t) => t.fx).length, allFx = nFx > 0 && nFx === M.tubes.length;
    R.stripsTitle.textContent = T(allFx ? 'fx_all' : nFx ? 'strips_fx' : 'strips');
    const mapped = M.tubes.filter((t) => entryOf(t.key).k !== 'none').length;
    R.count.textContent = M.tubes.length ? T(nFx ? 'n_placed' : 'n_mapped', { m: mapped, n: M.tubes.length }) : '';
    const sig = host.lang() + JSON.stringify(M.tubes.map((t) => [t.key, t.label, t.n, !!t.fx, statusOf(t), entrySig(entryOf(t.key)) !== entrySig(M.saved[t.key])])) + E.sel + M.office + M.pid;
    if (R.list.dataset.sig === sig) return;
    R.list.dataset.sig = sig;
    const had = R.list.contains(document.activeElement);
    const groups = [];
    M.tubes.forEach((t) => { const g = t.fx ? groups.find((x) => x.fx) : groups[groups.length - 1]; if (g && (g.mac === t.mac || t.fx)) g.tubes.push(t); else groups.push({ mac: t.mac, dev: t.fx ? T('fx_all') : t.dev, fx: !!t.fx, tubes: [t] }); });   // (fixtures: one heading, their names in the rows)
    const focusKey = E.sel || (M.tubes[0] && M.tubes[0].key);
    R.list.replaceChildren(...groups.map((g, gi) => el('div', { class: 'strip-group', role: 'group', 'aria-labelledby': 'mapDev' + gi },
      el('div', { class: 'strip-dev' + (allFx ? ' sr-only' : ''), id: 'mapDev' + gi, text: g.dev }),   // (only fixtures: the title says it)
      g.tubes.map((t) => {
        const st = statusOf(t), edited = entrySig(entryOf(t.key)) !== entrySig(M.saved[t.key]);
        return el('div', { class: 'strip-opt', role: 'option', 'aria-selected': String(t.key === E.sel), tabindex: t.key === focusKey ? '0' : '-1',
          'data-key': t.key, onclick: () => select(t.key, { quiet: true }), ondblclick: () => { if (plan && !isPhone()) plan.canvas.focus(); } },
        el('span', { class: 'strip-name', text: t.fx ? t.label : t.single ? T('strip_n', { n: 1 }).replace(/^./, (c) => c.toUpperCase()) : T('strip_n', { n: t.output }).replace(/^./, (c) => c.toUpperCase()) }),
        t.fx ? null : el('span', { class: 'strip-leds', text: ledsText(t.n) }),
        el('span', { class: 'strip-st is-' + st, text: T('st_' + (t.fx && st === 'drawn' ? 'placed' : st)) }),
        edited ? el('span', { class: 'strip-edited', title: T('st_edited') }, el('span', { class: 'sr-only', text: ', ' + T('st_edited') })) : null,
        locateBtn(t, true));
      }))));
    if (had) focusList();
  }
  // Locate: projects.js makes the button and keeps it up to date (on the lights or not, what is lit now). In the
  // list it is left out of the tab order (the row is the option); the inspector has the same button.
  function locateBtn(t, inList) {
    if (!host.locateButton || !M.pid) return null;
    const b = host.locateButton(M.pid, t.mac, t.output, { small: true, label: t.label });
    if (!b) return null;
    if (inList) {
      b.tabIndex = -1;
      b.addEventListener('click', (e) => e.stopPropagation());
      b.addEventListener('dblclick', (e) => e.stopPropagation());
    }
    return b;
  }
  function focusList() {
    const o = R.list.querySelector('[tabindex="0"]') || R.list.querySelector('[role="option"]');
    if (o) o.focus();
  }
  function listKeys(e) {
    const opts = Array.from(R.list.querySelectorAll('[role="option"]'));
    const i = opts.indexOf(document.activeElement);
    if (i < 0) return;
    if ('[]{}'.includes(e.key) && plan && E.sel === opts[i].dataset.key) { onPlanKey(e); return; }   // (turn it, or its next point: as on the plan)
    let j = -1;
    if (e.key === 'ArrowDown') j = Math.min(opts.length - 1, i + 1);
    else if (e.key === 'ArrowUp') j = Math.max(0, i - 1);
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = opts.length - 1;
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(opts[i].dataset.key, { quiet: true }); if (e.key === 'Enter' && plan && !isPhone()) plan.canvas.focus(); return; }
    else if ((e.key === 'Delete') && !M.office) { e.preventDefault(); select(opts[i].dataset.key, { quiet: true }); unmap(); return; }
    if (j < 0) return;
    e.preventDefault();
    select(opts[j].dataset.key, { quiet: true });
    const o = R.list.querySelector('[data-key="' + CSS.escape(opts[j].dataset.key) + '"]');
    if (o) { o.focus(); o.scrollIntoView({ block: 'nearest' }); }
  }
  const isPhone = () => window.matchMedia('(max-width: 767px)').matches;

  function help(msg, isErr) {
    E.err = isErr ? msg : null;
    if (R.help) { R.help.textContent = msg; R.help.classList.toggle('is-err', !!isErr); }
    if (isErr) say(msg);
  }
  const hasFx = () => M.tubes.some((x) => x.fx);
  function renderHelp() {
    if (!R.help) return;
    fitHelp();                                          // (cached per width and language)
    const t = tubeOf(E.sel), name = t ? t.label : '';
    let s;
    if (M.office && !(M.unlocked && t && entryOf(t.key).k === 'scanned')) s = T('help_office');
    else if (M.office) s = T('help_unlocked', { strip: name });
    else if (E.drawing) {
      const d = E.drawing;
      s = d.kind === 'line' ? T('help_line1') : d.kind === 'ring' ? T('help_ring1') : d.pts.length === 1 ? T('help_path1_1') : T('help_path1', { n: d.pts.length });
    } else if (E.tool !== 'select' && t) {
      s = T('help_' + (isFix(t) ? 'place' : E.tool) + '0', { strip: name }) + (isFix(t) ? '' : entryOf(t.key).k !== 'none' ? ' ' + T('help_replace') : '');
    } else if (!t) s = T(hasFx() ? 'help_none_fx' : 'help_none');
    else {
      const k = entryOf(t.key).k;
      s = isFix(t) && k !== 'scanned' ? T(k === 'none' ? 'help_unplaced' : 'help_fixture', { strip: name }) : k === 'drawn' ? T('help_drawn') : k === 'scanned' ? T('help_scanned', { strip: name }) : T(t.n === 1 ? 'help_one' : 'help_unmapped', { strip: name });
    }
    const w = !E.drawing && E.tool === 'select' && t && aimWrong(t);
    help(w || s, false);
    if (R.help) R.help.classList.toggle('is-err', !!w);
    const fresh = w && w !== E.aimSaid;                 // (said once: the details' own line is below the fold)
    if (fresh || !w) E.aimNew = w || '';
    E.aimSaid = w || '';
    if (fresh) say('');
  }

  // ---------------------------------------------------------------- the inspector
  const I = { sig: '', fields: [], aboves: [] };
  let numSeq = 0;
  const DEC = (f) => (f.deg ? 1 : 4);                   // what is stored: 4 decimals of a metre, 0.1 degree
  function numField(label, get, apply, opts) {
    const o = opts || {};
    const errId = 'mapNumErr' + (++numSeq);
    const input = el('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', spellcheck: 'false', class: 'num-in',
      'aria-label': o.aria || null, readonly: canMove() ? null : true, 'aria-describedby': errId });
    const err = el('span', { class: 'num-err', id: errId, hidden: true });
    const f = { input, get, apply, err, unit: o.unit || 'm', deg: !!o.deg, handle: o.handle, step: o.step, commit: o.commit || null };
    input.addEventListener('focus', () => {
      E.editSnap = snapshot(); E.editPushed = false;
      if (f.handle != null && E.handle !== f.handle) { E.handle = f.handle; if (plan) plan.invalidate(); updateInspectorValues(); say(describeSel()); }
    });
    input.addEventListener('input', () => { if (!f.commit) fieldInput(f); });
    input.addEventListener('change', () => (f.commit ? f.commit() : fieldDone(f)));
    input.addEventListener('blur', () => { if (!f.commit) fieldDone(f); });
    input.addEventListener('keydown', (e) => {
      if (!canMove()) return;
      if (f.commit) { if (e.key === 'Enter') f.commit(); return; }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const v = parseNum(input.value);
        if (v == null) return;
        const st = (f.deg ? (f.step || 1) : (f.step || step())) * (e.shiftKey ? 10 : 1);
        input.value = fmt(v + (e.key === 'ArrowUp' ? st : -st), DEC(f));
        fieldInput(f); e.preventDefault();
      } else if (e.key === 'Enter') { fieldDone(f); }
      else if (e.key === 'Escape') { input.value = fmt(get(), DEC(f)); setInvalid(f, null); input.blur(); }
    });
    I.fields.push(f);
    const lab = el('label', { class: 'num' }, el('span', { class: 'num-label', text: label }),
      el('span', { class: 'num-box' }, input, el('span', { class: 'num-unit', 'aria-hidden': 'true', text: f.unit })), err);
    return lab;
  }
  function fieldInput(f) {
    if (!canMove()) return;
    const v = parseNum(f.input.value);
    let msg = null, next = null;
    if (v == null) msg = f.input.value.trim() === '' && f.allowEmpty ? null : T('bad_num');
    else { try { next = f.apply(v); } catch (ex) { msg = ex.message; } }
    setInvalid(f, msg);
    if (msg || next == null) return;
    if (!E.editPushed) { pushUndo('', E.editSnap || snapshot()); E.editPushed = true; }
    next();
    refreshLight();
  }
  function setInvalid(f, msg) {
    f.input.setAttribute('aria-invalid', msg ? 'true' : 'false');
    f.err.hidden = !msg; f.err.textContent = msg || '';
  }
  function fieldDone(f) {
    if (E.editPushed) { E.editPushed = false; E.editSnap = snapshot(); afterChange(); say(describeSel()); }
    if (!f.input.isConnected) return;                   // the inspector was rebuilt meanwhile: this field is gone
    if (f.input.getAttribute('aria-invalid') !== 'true' && document.activeElement !== f.input) {
      let v = NaN;
      try { v = f.get(); } catch (e) { v = NaN; }
      f.input.value = isFinite(v) ? fmt(v, DEC(f)) : '';
    }
  }
  const fail = (k) => { throw new Error(T(k)); };
  const coord = (v) => { if (Math.abs(v) > 1000) fail('bad_coord'); return r4(v); };
  function shapeApply(make) {                           // a field edit -> a validated new shape, applied when valid
    return (v) => {
      const en = entryOf(E.sel);
      if (en.k !== 'drawn') return null;
      const sh = make(en.shape, v);
      let clean;
      try { clean = window.Shapes.clean(sh); } catch (ex) {
        if (/1 cm/.test(ex.message)) fail('bad_short');
        throw ex;
      }
      const key = E.sel;
      return () => { M.entries = Object.assign({}, M.entries, { [key]: drawn(en, clean) }); };
    };
  }
  function aboveLine(getZ) {                             // "= 2.7 m above the floor", when the room's height is known
    const p = el('p', { class: 'insp-above', hidden: true });
    I.aboves.push({ el: p, getZ });
    return p;
  }
  function pointFields(title, id, getP) {
    const ax = ['x', 'y', 'z'];
    return el('fieldset', { class: 'insp-pt', 'data-handle': String(id) }, el('legend', { text: title }),
      el('div', { class: 'num-row' }, ax.map((a, j) => numField(T(a), () => { const p = getP(); return p ? p[j] : NaN; },
        shapeApply((sh, v) => {
          const p = getP().slice(); p[j] = coord(v);
          if (j === 2 && id !== 'b') E.lastZ = p[2];      // the next strip's height: from a start, never a lamp's bottom
          // a vertical tube (A and B on one spot): x or y moves both, it stays upright
          if (j < 2 && sh.kind === 'line' && Math.abs(sh.a[0] - sh.b[0]) < 1e-6 && Math.abs(sh.a[1] - sh.b[1]) < 1e-6) {
            const a = sh.a.slice(), b = sh.b.slice(); a[j] = p[j]; b[j] = p[j];
            return withReverse({ kind: 'line', a, b }, sh);
          }
          return moveHandle(sh, id, p);
        }),
        { handle: id, aria: title + ', ' + (j === 2 ? T('z') + ' (' + T('height').toLowerCase() + ')' : T(a)) }))),
      aboveLine(() => { const p = getP(); return p ? p[2] : NaN; }));
  }
  // a scanned tube's adjustment: move x, y, z and turn, each checked against the limits as a whole
  function adjustApply(j) {
    return (v) => {
      const en = entryOf(E.sel);
      if (en.k !== 'scanned') return null;
      const a = en.adjust || { move: [0, 0, 0], turn: 0 };
      const mv = a.move.slice(); let turn = a.turn;
      if (j < 3) mv[j] = v; else turn = v;
      if (j === 3 && Math.abs(v) > 45) fail('bad_turn');
      const next = adjOf(mv, turn);
      if (!withinLimits(next)) fail('bad_move');
      const key = E.sel, raw = en.raw, baked = en.baked;
      return () => { M.entries = Object.assign({}, M.entries, { [key]: again(en, scannedEntry(raw, next, baked)) }); };
    };
  }
  function adjustFields() {
    const cur = () => { const en = entryOf(E.sel); return en.k === 'scanned' && en.adjust ? en.adjust : { move: [0, 0, 0], turn: 0 }; };
    const reset = el('button', { type: 'button', class: 'btn btn-small btn-ghost insp-adj-reset', onclick: () => {
      const en = entryOf(E.sel);
      if (en.k !== 'scanned' || !en.adjust) return;
      setEntry(E.sel, again(en, scannedEntry(en.raw, null, en.baked)));
      say(describeSel());
    } }, T('adjust_reset'));
    return el('fieldset', { class: 'insp-adj' }, el('legend', { text: T('adjust') }),
      el('div', { class: 'num-row num-row-4' },
        ['x', 'y', 'z'].map((a, j) => numField(T(a), () => cur().move[j], adjustApply(j), { aria: T('adjust') + ', ' + T(a), step: 0.01 })),
        numField(T('adj_turn'), () => cur().turn, adjustApply(3), { unit: '°', deg: true, step: 1, aria: T('adjust') + ', ' + T('adj_turn') })),
      el('p', { class: 'hint', text: T('adjust_hint') }), reset);
  }
  // a DMX fixture: where it is, how it hangs, and where that points it
  function posFields() {
    const at = () => { const t = tubeOf(E.sel), e = entryOf(E.sel); return t && e.k === 'drawn' ? infoOf(t, e).pts[0] : null; };
    return el('fieldset', { class: 'insp-z insp-pos' }, el('legend', { text: T('pos') }),
      el('div', { class: 'num-row' }, ['x', 'y', 'z'].map((a, j) => numField(T(a), () => { const p = at(); return p ? p[j] : NaN; },
        shapeApply((sh, v) => { const p = at(), d = [0, 0, 0]; d[j] = coord(v) - p[j]; if (j === 2) E.lastZ = r4(v); return translate(sh, d[0], d[1], d[2]); }),
        { aria: T('pos') + ', ' + (j === 2 ? T('z') + ' (' + T('height').toLowerCase() + ')' : T(a)) }))),
      aboveLine(() => { const p = at(); return p ? p[2] : NaN; }));
  }
  function mountFields() {
    const cur = () => entryOf(E.sel).mount || {};
    const set = (m) => { const en = entryOf(E.sel); if (en.fix && canDraw()) { setEntry(E.sel, mounted(en, m)); say(describeSel()); } };
    const apply = (k) => (v) => {
      if (!canDraw()) return null;
      if (Math.abs(v) > 360) fail('bad_angle');
      const key = E.sel, next = mounted(entryOf(key), Object.assign({}, cur(), { [k]: v }));
      return () => { M.entries = Object.assign({}, M.entries, { [key]: next }); };
    };
    const quick = (name, tip) => el('button', { type: 'button', class: 'btn btn-small btn-ghost insp-tip', 'data-tip': String(tip), onclick: () => set(Object.assign({}, cur(), { tip })) }, T(name));
    return el('fieldset', { class: 'insp-z insp-mount' }, el('legend', { text: T('mount') }),
      canDraw() ? el('div', { class: 'insp-acts' }, quick('hanging', 0), quick('standing', 180)) : null,
      el('div', { class: 'num-row' }, ANGLES.map((k) => numField(T('m_' + k), () => cur()[k] || 0, apply(k), { unit: '°', deg: true, step: 1, aria: T('mount') + ', ' + T('m_' + k) }))),
      el('p', { class: 'hint', text: T('mount_hint') }),
      ...(canDraw() ? [true, false] : []).map((like) => el('button', { type: 'button', class: 'btn btn-small btn-ghost insp-same', 'data-like': like ? '1' : null, hidden: true, onclick: () => {
        const all = sameProfile(like), m = entryOf(E.sel).mount, next = Object.assign({}, M.entries);
        pushUndo();
        all.forEach((t) => { next[t.key] = mounted(entryOf(t.key), m); });
        M.entries = next;
        afterChange();
        host.toast(T('same_done', { n: all.length }));
        focusInsp('.insp-mount .num-in', 0);
      } })));
  }
  // the placed fixtures with the selected one's profile; like: only those that hang, or stand, as it does
  const stands = (key) => { const a = Math.abs((entryOf(key).mount || {}).tip || 0) % 360; return a > 90 && a < 270; };
  const sameProfile = (like) => {
    const p = (tubeOf(E.sel) || { fx: {} }).fx.profile;
    return p ? M.tubes.filter((t) => t.fx && t.fx.profile === p && entryOf(t.key).k !== 'none' && (!like || stands(t.key) === stands(E.sel))) : [];
  };
  function updateFixture(t) {
    const e = entryOf(t.key), m = e.mount || {}, deg = (v) => fmt(v, 1) + '°';
    R.insp.querySelectorAll('.insp-tip').forEach((b) => b.setAttribute('aria-pressed', String(Math.abs(m.tip || 0) === Number(b.dataset.tip))));
    const every = sameProfile(false), sig = (x) => JSON.stringify(entryOf(x.key).mount || {});
    R.insp.querySelectorAll('.insp-same').forEach((b) => {   // (some hang and some stand: a button for those like this one as well)
      const like = b.dataset.like === '1', all = like ? sameProfile(true) : every;
      b.hidden = all.length < 2 || all.every((x) => sig(x) === sig(t)) || (like && all.length === every.length);
      b.textContent = T(!like ? 'same_mount' : stands(t.key) ? 'same_stand' : 'same_hang', { n: all.length });
    });
    const box = R.insp.querySelector('.insp-aim-t'), a = aimOf(t, floorOf());
    if (!box || !a) return;
    const f = t.fx, h = a.hit, b = deg(f.beam);
    const lines = [f.pan != null && f.tilt != null ? T('aim_held', { p: deg(f.pan), t: deg(f.tilt) }) : f.pan != null ? T('aim_pan', { p: deg(f.pan) }) : f.tilt != null ? T('aim_tilt', { t: deg(f.tilt) }) : T('aim_static')];
    const z = a.pose.lens[2], up = a.pose.dir[2] < -1e-6, room = M.room && M.room.size;
    if (f.light !== false) {
      lines.push(h ? T('aim_' + h.plane, { b, x: fmt(h.p[0], 2), y: fmt(h.p[1], 2), d: fmt(h.d, 2) })
        : T(up && z <= 0 ? 'aim_above' : a.pose.dir[2] > 1e-6 && z >= a.floor ? 'aim_below' : 'aim_never', { b, h: fmt(a.floor, 2) }));
      if (h && room && (h.p[0] < 0 || h.p[1] < 0 || h.p[0] > room[0] || h.p[1] > room[1])) lines.push(T('aim_out'));
    }
    if (!(M.room && M.room.height)) lines.push(T('aim_room', { h: fmt(a.floor, 2) }));
    if (box.dataset.t !== lines.join('|')) { box.dataset.t = lines.join('|'); box.replaceChildren(...lines.map((x) => el('p', { class: 'hint', text: x }))); }
  }
  function buildInspector() {
    I.fields = []; I.aboves = [];
    const box = R.insp;
    const t = tubeOf(E.sel), e = entryOf(E.sel);
    const kids = [];
    if (!t) kids.push(el('p', { class: 'hint insp-none', text: T(hasFx() ? 'no_sel_fx' : 'no_sel') }));
    else {
      kids.push(el('h3', { class: 'sub-title insp-title', text: t.label }));
      const lb = locateBtn(t, false);
      if (lb) kids.push(el('div', { class: 'insp-locate' }, lb));
      if (t.fx) kids.push(el('p', { class: 'insp-meta' }, el('strong', { text: T('fx') })));
      else kids.push(el('p', { class: 'insp-meta' }, el('strong', { text: ledsText(t.n) }), M.office ? null : ' · ' + (t.virtual || /^n-/.test(t.mac) ? T('leds_virtual') : T('leds_real'))));
      if (!e.fix || e.k !== 'drawn') kids.push(el('p', { class: 'insp-kind', text: e.k === 'drawn' ? T('k_' + (e.shape.kind === 'arc' ? 'arc' : e.shape.kind)) : e.k === 'scanned' ? T('k_scanned') : T('k_none') }));
      if (e.k === 'none') {
        kids.push(el('p', { class: 'hint', text: T(t.fx ? 'place_text' : t.n === 1 ? 'one_text' : 'none_text') }));
        if (!M.office) kids.push(el('div', { class: 'insp-starts' }, (t.n === 1 ? ['vertical'] : ['line', 'path', 'ring', 'vertical']).map((k) => el('button', { type: 'button', class: 'btn btn-small btn-ghost', onclick: () => startShape(k) }, T('start_' + (t.fx ? 'place' : k))))));
      } else if (e.k === 'scanned') {
        if (!M.office) kids.push(el('p', { class: 'hint', text: T('scanned_text') }));
        kids.push(el('p', { class: 'insp-len' }));
        if (canMove()) kids.push(adjustFields());
      } else if (e.fix) kids.push(posFields());
      else {
        const sh = e.shape;
        const cur = () => entryOf(E.sel).shape;
        if (sh.kind === 'line') {
          kids.push(pointFields(T('pt_a'), 'a', () => cur() && cur().a));
          kids.push(pointFields(T('pt_b'), 'b', () => cur() && cur().b));
          kids.push(el('p', { class: 'hint insp-vert', hidden: true }));
        } else if (sh.kind === 'path') {
          kids.push(el('div', { class: 'insp-pts' }, sh.points.map((p, i) => pointFields(T('pt_n', { n: i + 1 }), i, () => cur() && cur().points && cur().points[i]))));
        } else {
          kids.push(pointFields(T('centre'), 'centre', () => cur() && cur().centre));
          kids.push(el('div', { class: 'num-row num-row-3' },
            numField(T('radius'), () => cur().radius, shapeApply((s, v) => { if (!(v >= 0.01 && v <= 500)) fail('bad_radius'); return withReverse({ kind: 'arc', centre: s.centre, radius: r4(v), start: s.start, sweep: s.sweep }, s); }), { handle: 'radius' }),
            numField(T('start'), () => ((cur().start % 1) + 1) % 1 * 360, shapeApply((s, v) => withReverse({ kind: 'arc', centre: s.centre, radius: s.radius, start: r4(v / 360), sweep: s.sweep }, s)), { unit: '°', deg: true, step: 5 }),
            numField(T('sweep'), () => cur().sweep * 360, shapeApply((s, v) => { if (!(Math.abs(v) <= 360 && Math.abs(v) >= 0.36)) fail('bad_sweep'); return withReverse({ kind: 'arc', centre: s.centre, radius: s.radius, start: s.start, sweep: r4(v / 360) }, s); }), { unit: '°', deg: true, step: 5, handle: 'sweep' })));
          kids.push(el('p', { class: 'hint insp-sweep', text: T('sweep_hint') }));
        }
        const zf = numField(T('height_all'), () => { const c = cur(); const z = c ? zOf(c) : null; return z == null ? NaN : z; },
          shapeApply((s, v) => { const z = coord(v); E.lastZ = z; return setAllZ(s, z); }), { aria: T('height') + ', ' + T('height_all') });
        kids.push(el('fieldset', { class: 'insp-z' }, el('legend', { text: T('height') }), zf, aboveLine(() => { const c = cur(); const z = c ? zOf(c) : null; return z == null ? NaN : z; })));
        kids.push(el('p', { class: 'insp-len' }));
        kids.push(el('p', { class: 'hint insp-led0' }));
        if (sh.kind !== 'arc' && !M.office) {
          kids.push(el('div', { class: 'insp-acts' },
            el('button', { type: 'button', class: 'btn btn-small btn-ghost', onclick: addPoint }, svg('i-plus'), ' ', T('add_point')),
            sh.kind === 'path' ? el('button', { type: 'button', class: 'btn btn-small btn-ghost insp-rm', onclick: () => removePoint() }, T('remove_point')) : null));
        }
        if (!M.office) {
          kids.push(el('button', { type: 'button', class: 'toggle-row insp-rev', 'aria-pressed': String(!!sh.reverse), onclick: toggleReverse },
            el('span', { class: 'toggle-text' }, el('span', { text: T('reverse') }), el('span', { class: 'hint insp-rev-hint' })),
            el('span', { class: 'switch', 'aria-hidden': 'true' }, el('span', { class: 'switch-knob' }))));
        }
      }
      if (e.fix) {
        kids.push(mountFields());
        kids.push(el('fieldset', { class: 'insp-z insp-aim' }, el('legend', { text: T('aim') }), el('div', { class: 'insp-aim-t' }),
          host.goPatch && !isPhone() && (t.fx.pan != null || t.fx.tilt != null) ? el('button', { type: 'button', class: 'link-btn', onclick: () => host.goPatch(t.mac) }, T('go_patch')) : null));
      }
      if (e.k !== 'none' && !M.office) kids.push(el('button', { type: 'button', class: 'btn btn-small btn-danger-ghost insp-unmap', title: T('unmap_k'),
        onclick: () => { unmap(); focusInsp('.insp-starts button', 0); } }, T('unmap')));
    }
    // the room
    const room = () => M.room;
    const roomField = (k, idx) => {
      const lab = numField(T(k), () => { const r = room(); return !r ? NaN : idx < 2 ? r.size[idx] : (r.height != null ? r.height : NaN); }, null, { commit: roomCommit });
      const f = I.fields[I.fields.length - 1];
      f.room = true; f.idx = idx;
      return lab;
    };
    R.roomErr = el('p', { class: 'form-error room-err', role: 'alert', hidden: true });
    if (M.office && !M.room) { box.replaceChildren(...kids); return; }   // read-only and no room given: nothing to show
    kids.push(el('fieldset', { class: 'insp-room' }, el('legend', { class: 'sub-title', text: T('room') }),
      el('div', { class: 'num-row num-row-3' }, roomField('room_w', 0), roomField('room_d', 1), roomField('room_h', 2)),
      el('p', { class: 'hint', text: T('room_hint') }), R.roomErr));
    box.replaceChildren(...kids);                       // (the room commits on change, not while typing "12")
  }
  function roomCommit() {
    if (M.office) return;
    const vals = I.fields.filter((f) => f.room).sort((a, b) => a.idx - b.idx).map((f) => f.input.value.trim());
    const nums = vals.map((v) => (v === '' ? null : parseNum(v)));
    let msg = null;
    if (vals.some((v, i) => v !== '' && nums[i] == null)) msg = T('bad_num');
    else if ((nums[0] == null) !== (nums[1] == null) || (nums[2] != null && nums[0] == null)) msg = T('room_both');
    else if ((nums[0] != null && !(nums[0] >= 0.1 && nums[0] <= 1000)) || (nums[1] != null && !(nums[1] >= 0.1 && nums[1] <= 1000))) msg = T('room_range');
    else if (nums[2] != null && !(nums[2] >= 0.1 && nums[2] <= 100)) msg = T('room_hrange');
    R.roomErr.hidden = !msg; R.roomErr.textContent = msg || '';
    if (msg) return;
    const next = nums[0] == null ? null : Object.assign({ size: [r4(nums[0]), r4(nums[1])] }, nums[2] != null ? { height: r4(nums[2]) } : {});
    if (JSON.stringify(next) === JSON.stringify(M.room)) return;
    const first = !M.room;
    pushUndo();
    M.room = next;
    afterChange();
    if (plan && next && first) fitPlan();
  }
  function renderInspector() {
    if (!R.insp) return;
    const t = tubeOf(E.sel), e = entryOf(E.sel);
    const sig = [host.lang(), M.office, M.unlocked, M.pid, t ? t.key : '', t ? t.n : '', e.k, isFix(t), !!e.fix, e.k === 'drawn' ? e.shape.kind + ':' + (e.shape.points ? e.shape.points.length : '') : ''].join('|');
    const focusIn = R.insp.contains(document.activeElement);
    if (sig !== I.sig) {
      const roomIdx = focusIn ? I.fields.findIndex((f) => f.room && f.input === document.activeElement) : -1;
      const roomF = roomIdx >= 0 ? I.fields[roomIdx] : null;
      buildInspector();
      I.sig = sig;
      if (roomF) { const f = I.fields.find((x) => x.room && x.idx === roomF.idx); if (f) f.input.focus(); }
    }
    updateInspectorValues();
  }
  function updateInspectorValues() {
    if (!R.insp) return;
    const t = tubeOf(E.sel), e = entryOf(E.sel);
    for (const f of I.fields) {
      if (document.activeElement === f.input) continue;
      if (f.room) {
        const r = M.room;
        f.input.value = !r ? '' : f.idx < 2 ? fmt(r.size[f.idx]) : (r.height != null ? fmt(r.height) : '');
        f.input.readOnly = M.office;
        continue;
      }
      if (f.input.getAttribute('aria-invalid') === 'true') setInvalid(f, null);   // left with a bad value: back to what is stored
      let v = NaN;
      try { v = f.get(); } catch (ex) { v = NaN; }        // (a field of a shape that changed kind: rebuilt next)
      f.input.value = isFinite(v) ? fmt(v, DEC(f)) : '';
      f.input.placeholder = isFinite(v) ? '' : T('mixed');
    }
    const H = M.room && M.room.height != null ? M.room.height : null;
    for (const a of I.aboves) {
      let z = NaN;
      try { z = a.getZ(); } catch (ex) { z = NaN; }
      a.el.hidden = !(H != null && isFinite(z));
      if (!a.el.hidden) a.el.textContent = T('above', { h: fmt(H - z, 2) });
    }
    if (e.fix) updateFixture(t);
    const vt = R.insp.querySelector('.insp-vert');
    if (vt && e.k === 'drawn' && e.shape.kind === 'line') {
      const sh = e.shape, up = Math.abs(sh.a[0] - sh.b[0]) < 1e-6 && Math.abs(sh.a[1] - sh.b[1]) < 1e-6;
      vt.hidden = !up; vt.textContent = up ? T('vertical_note') : '';
    }
    R.insp.querySelectorAll('.insp-pt').forEach((fs) => fs.classList.toggle('is-on', fs.dataset.handle === String(E.handle)));
    const lenEl = R.insp.querySelector('.insp-len');
    if (t && lenEl && e.k !== 'none') {
      const c = infoOf(t, e);
      lenEl.textContent = t.n === 1 ? (e.k === 'drawn' && e.shape.kind === 'line' ? T('one_len') : '') : T('length', { len: fmt(c.len, 2), gap: fmt(t.n > 1 ? (c.len / t.n) * 100 : 0, 1) });
    }
    const l0 = R.insp.querySelector('.insp-led0');
    if (l0 && t && t.n === 1) l0.textContent = '';      // (one pixel: nothing runs in any direction)
    else if (l0 && e.k === 'drawn') {
      const sh = e.shape;
      l0.textContent = sh.kind === 'arc' ? (sh.reverse ? T('led0_arc_rev') : T('led0_arc'))
        : T('led0_at', { p: sh.kind === 'line' ? (sh.reverse ? T('led0_b') : T('led0_a')) : (sh.reverse ? T('led0_last') : T('led0_first')) });
    }
    const rev = R.insp.querySelector('.insp-rev');
    if (rev && e.k === 'drawn') {
      rev.setAttribute('aria-pressed', String(!!e.shape.reverse));
      rev.querySelector('.insp-rev-hint').textContent = e.shape.reverse ? T('reverse_on') : T('reverse_off');
    }
    const ar = R.insp.querySelector('.insp-adj-reset');
    if (ar) { const ok = e.k === 'scanned' && !!e.adjust; ar.setAttribute('aria-disabled', ok ? 'false' : 'true'); }
    const rm = R.insp.querySelector('.insp-rm');
    if (rm) {
      const ok = typeof E.handle === 'number' && e.k === 'drawn' && e.shape.kind === 'path' && e.shape.points.length > 2;
      rm.setAttribute('aria-disabled', ok ? 'false' : 'true');
      rm.title = ok ? '' : T('rm_pick');
    }
  }

  // ---------------------------------------------------------------- saving
  async function save() {
    if (!canMove() || !M.dirty || M.saving) return !M.dirty;
    const pid = M.pid, office = M.office;
    const tubes = [];
    for (const t of M.tubes) {
      const e = entryOf(t.key);
      const m = t.fx ? { mount: e.mount || {} } : {};   // ({} removes it: one left out is kept)
      if (e.k === 'drawn') tubes.push(Object.assign({ mac: t.mac, output: t.output, shape: e.shape }, m));
      else if (e.k === 'scanned' && office) tubes.push({ mac: t.mac, output: t.output, adjust: e.adjust });
      else if (e.k === 'scanned') tubes.push(Object.assign({ mac: t.mac, output: t.output, adjust: e.adjust }, e.baked ? { xyz: e.raw } : {}, m));
    }
    const body = { tubes };
    if (office) {                                       // the office: the first save of an unlock is confirmed
      if (!M.unlockSaved) {
        const ok = await host.ask({ title: T('office_save_title'), text: T('office_save_text'), go: T('office_save_go') });
        if (!ok || !M.unlocked || M.pid !== pid) return false;
      }
      body.unlock = M.unlock;
    } else if (M.room) body.room = M.room;
    const sent = fullSig(), seq = ++M.saveSeq;
    M.saving = true; M.saveErr = null; renderSave();
    M.sent = { entries: M.entries, room: M.room };        // (rebase: what comes back meanwhile may be this)
    try {
      const res = await fetch('/api/projects/' + encodeURIComponent(pid) + '/layout', {
        method: 'PUT', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, cache: 'no-store', body: JSON.stringify(body) });
      let data = null;
      try { data = await res.json(); } catch (e) { data = null; }
      if (!res.ok) {
        const d = data && data.detail;
        throw new Error(typeof d === 'string' ? d : (d && d.message) || String(res.status));
      }
      if (seq !== M.saveSeq || M.pid !== pid) return false;   // another project was opened meanwhile
      M.server = data;
      const s = fromServer(data);
      M.saved = s.entries;
      M.savedSig = fullSig(s.entries, roomOf(data));
      M.saving = false;
      // nothing edited while it saved, but the server rounded something: take its version. Edits made
      // meanwhile stay as they are (and stay unsaved).
      if (fullSig() === sent && M.savedSig !== sent) { M.entries = Object.assign({}, s.entries); M.room = roomOf(data); }
      afterChange();
      if (office && data.backup && !M.unlockSaved) host.toast(T('office_saved', { file: data.backup }));
      else host.toast(T('saved_toast'));
      if (office) M.unlockSaved = true;
      if (host.onSaved) host.onSaved(data);
      return true;
    } catch (ex) {
      if (seq !== M.saveSeq) return false;
      M.saving = false;
      M.saveErr = ex.message || String(ex);
      renderSave();
      return false;
    } finally {
      if (seq === M.saveSeq) M.sent = null;
    }
  }
  // The help line above the plan keeps one height, that of its longest text at this width: a selection that
  // changes the text never moves the plan (a press would otherwise jump and drag the tube it selected).
  let helpFor = '';
  function fitHelp() {
    if (!R.help) return;
    const w = R.help.clientWidth;
    if (!w || isPhone()) { R.help.style.height = ''; helpFor = ''; return; }
    const key = host.lang() + '|' + w;
    if (key === helpFor) return;
    helpFor = key;
    const probe = R.help.cloneNode(false);
    probe.removeAttribute('id'); probe.removeAttribute('aria-live'); probe.removeAttribute('role');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText = 'position:absolute;visibility:hidden;left:-9999px;top:0;height:auto;min-height:0;width:' + w + 'px';
    R.help.parentNode.append(probe);
    const L = STR[host.lang()] || STR.en, name = 'Bar tubes · ' + T('strip_n', { n: 8 });
    let max = 0;
    for (const k of Object.keys(L)) {
      if (!/^help_|^vertical_done$|^aim_(above|below)$/.test(k)) continue;
      probe.textContent = T(k, { strip: name, n: 128, b: '25,5°', h: '3,25' }) + (/0$/.test(k) ? ' ' + T('help_replace') : '');
      max = Math.max(max, probe.offsetHeight);
    }
    probe.remove();
    R.help.style.height = max ? max + 'px' : '';
  }
  function sizeGrid() {                                 // the plan fills the window from where it starts
    fitHelp();
    if (!R.grid || R.main.hidden || isPhone()) return;
    const top = R.grid.getBoundingClientRect().top + window.scrollY;
    if (!top) return;
    const h = Math.round(clamp(window.innerHeight - top - 22, 380, 980));
    if (R.root.style.getPropertyValue('--map-h') !== h + 'px') R.root.style.setProperty('--map-h', h + 'px');
  }
  // The office: unlocked for small moves until locked again or the page reloads (never remembered)
  async function setUnlocked(on) {
    if (!M.office || on === M.unlocked || M.saving) return;
    if (!on && M.dirty) {
      const ok = await host.ask({ title: T('lock_title'), text: T('lock_text'), go: T('lock_go'), danger: true });
      if (!ok) return;
      discard();
    }
    const tok = new Uint8Array(12);
    (window.crypto || window.msCrypto).getRandomValues(tok);
    M.unlocked = on;
    M.unlock = on ? 'u' + Array.from(tok, (b) => b.toString(16).padStart(2, '0')).join('') : null;
    M.unlockSaved = false;
    M.undo = []; M.redo = []; M.lastTag = '';
    E.drag = null; drag3 = null;
    renderAll();
    if (plan) plan.invalidate();
    R.unlockBtn.focus({ preventScroll: true });
    say(T(on ? 'office_unlocked' : 'office_note'));
  }
  async function askDiscard() {
    if (!M.dirty || M.saving) return;
    const ok = await host.ask({ title: T('discard_title'), text: T('discard_text'), go: T('discard_go'), danger: true });
    if (ok) { discard(); host.toast(T('discarded')); }
  }
  function discard() {
    if (!M.dirty) return;
    pushUndo();                                         // a discard can be undone too
    const next = {};
    for (const t of M.tubes) next[t.key] = M.saved[t.key] || NONE;
    M.entries = next;
    M.room = roomOf(M.server);
    M.saveErr = null;
    E.drawing = null; E.drag = null;
    validateHandle();
    afterChange();
  }

  // ---------------------------------------------------------------- the host's hooks
  if (window.Tips) window.Tips.add('mapping', STR);      // (hover help)
  window.Mapping = {
    init(h) {
      host = h;
      const s = Number(host.store.get('mapSnap'));
      if ([0, 0.01, 0.05, 0.1, 0.5].includes(s) && host.store.get('mapSnap') != null) E.snap = s;
      E.snapEnds = host.store.get('mapEnds') !== '0';
      E.pane = host.store.get('mapPane') === '3d' ? '3d' : 'insp';
      build(host.root);
      renderAll();
    },
    load,
    reset() { M.loaded = false; M.pid = null; M.tubes = []; M.byKey = {}; M.entries = {}; M.dirty = false; M.undo = []; M.redo = []; M.saving = false; M.sent = null; M.saveSeq++; renderAll(); },
    setVisible(v) {
      E.visible = !!v;
      if (v) sizeGrid();
      if (v && plan) { plan.resize(); if ((!plan.fitted || !plan.userMoved) && M.loaded) fitPlan(); plan.invalidate(); }
      if (!v && E.drawing) cancelDraw();
    },
    setColours,
    setLang() { I.sig = ''; if (R.list) R.list.dataset.sig = ''; M.tubes.forEach((t) => { t.label = stripLabel(t); }); renderAll(); if (plan) plan.invalidate(); },
    isDirty: () => M.loaded && M.dirty,
    isSaving: () => M.saving,
    interacting: () => !!E.drag,
    saveError: () => M.saveErr,
    save, discard, viewLayout, planModel, createPlanView, colourAt,
    slot: () => R.slot,
    selected: () => E.sel,
    stripLabel: (key) => { const t = tubeOf(key); return t ? t.label : ''; },
    loaded: () => M.loaded,
    pid: () => M.pid,
    bindView,
    unlocked: () => M.office && M.unlocked,
    select(key) { if (M.byKey[key]) { select(key, { force: true }); if (plan && !isPhone()) plan.canvas.focus({ preventScroll: true }); } },
    // the room's width field in the details (the checklist's "Set the room size"): false when there is none to show
    focusRoom(tries) {
      if (!M.loaded || M.office) return false;
      if (E.pane !== 'insp') { E.pane = 'insp'; host.store.set('mapPane', 'insp'); renderTools(); }
      const f = I.fields.find((x) => x.room && x.idx === 0);
      if (!f) return false;
      f.input.scrollIntoView({ block: 'center' });
      f.input.focus({ preventScroll: true });
      // the details are rebuilt once more while Mapping settles after a section change: land on the new field
      const left = tries == null ? 4 : tries;
      if (left > 0) setTimeout(() => {
        const a = document.activeElement;
        if (I.fields.some((x) => x.room && x.input === a) || (a && a.matches && a.matches('input, select, textarea'))) return;   // (there, or typing elsewhere)
        window.Mapping.focusRoom(left - 1);
      }, 250);
      return true;
    },
  };
})();
