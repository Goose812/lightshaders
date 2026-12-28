/* Lightshaders – Setup › Projection (phase 13, docs/product/phase-13.md section 6): the projection workspace, laid out
   like MadMapper; and Live's Projection panel (section 5).

   The open project's projection section ({canvas, outputs, sources, mappings, scenes, active}; projects.clean_projection)
   is edited here as a local copy with undo and redo. Every edit is sent at once, at most 20 times a second (PUT
   /api/projects/{pid}/projection, which the server saves), so open projector windows follow a dragged corner.

   The workspace:
     the bar       mapping tabs (the active mapping is the one edited and shown by default), the mode (Surfaces or
                   Projectors), the test pattern, "Show this mapping", undo and redo
     left          the mode's list: the mapping's surfaces, or the projectors with their projector windows
     middle        two views drawn by Projection.renderer (web/projection.js) with an SVG overlay of handles:
                   Surfaces: Input (the selected surface's feed with its crop) and Canvas (every surface, warp handles,
                   the projectors' regions drawn faintly); Projectors: Canvas (the regions, dragged) and Output (the
                   selected projector: output warp, masks, edge blend)
     right         the inspector for the selection, then the scenes
     bottom        the feeds: click one (or drag it onto a surface) to make it the surface's setup feed
   Handles move with the mouse and the arrow keys (1 px, Shift 10 px; Alt: no snapping); each view is one tab stop, and
   [ and ] step through its handles. Phones get the scene buttons, Black and the feeds; no handles.

   window.ProjectionEditor: init(host) once, host = { root, lang(), toast(msg, isError), announce(msg), ask(opts) ->
     Promise, store, openId(), state() -> S, remote(), go(view, sub), onDirty() }. Then setVisible(bool), setLang(),
     onState(), onDoc(msg) (/ws projection_doc), onLive(msg) (/ws projection), onReconnect(), and the unsaved guard:
     isDirty(), dirtyNames(), save() -> Promise<bool>, discard(), saveError().
   window.ProjectionLive: Live's Projection panel (scene buttons, Black, Setup, a fade), for the open project when it has
     a projection setup. init(host) with host = { root, lang(), toast, announce, openId(), nameOf(id), state(), remote(),
     go(view, sub) }; setVisible(bool), setLang(), onState(), onDoc(msg), onLive(msg), onReconnect(). */
(function () {
  'use strict';

  const STR = {
    en: {
      title: 'Projection', loading: 'Loading the projection setup…', retry: 'Try again',
      load_err: 'The projection setup couldn’t be loaded: {msg}', offline: 'The server can’t be reached. Check the connection, then try again.',
      too_old: 'This server has no projection yet. It needs the Lightshaders version with projection mapping.',
      remote: 'Projection can only be set up from the same network as Lightshaders.',
      intro: 'Start with the feeds at the bottom: a video or image, a camera, a pattern or a colour. Then add projectors (Projectors) and surfaces (Surfaces), and give each surface a feed.',
      // the bar
      mappings: 'Mappings', add_mapping: 'Add a mapping', mapping_n: 'Mapping {n}', mode: 'Mode', m_surfaces: 'Surfaces', m_projectors: 'Projectors',
      undo: 'Undo', redo: 'Redo', nothing_undo: 'Nothing to undo', nothing_redo: 'Nothing to redo',
      test_pick: 'Test pattern', test_btn: 'Test pattern', back_content: 'Back to content',
      test_on_all: 'Test pattern “{p}” on every projector. The projector windows show it instead of the content until you go back to content.',
      test_on_some: 'Test pattern on {list}. The projector windows show it instead of the content until you go back to content.',
      test_set: 'Test pattern “{p}” is on.', test_off: 'Back to content.', need_projector: 'Add a projector first.',
      pat_grid: 'Grid', pat_bars: 'Colour bars', pat_blend: 'Blend check', pat_numbers: 'Numbers', pat_sync: 'Sync',
      show_mapping: 'Show this mapping', show_mapping_tip: 'The projector windows show this mapping with its setup feeds', shown_mapping: '{name} is showing, with its setup feeds.',
      saved: 'All changes saved', saving: 'Saving…', unsaved: 'Unsaved changes', save_err: 'Not saved: {msg}', save_refused: '{msg} The server refused these edits also after reading its current setup. Reload the page to continue from that setup; edits since the last save are then lost.', save_offline: 'Not saved: offline',
      lost_win: 'The projector window of {name} closed, is hidden, or lost its connection.',
      chk_title: 'Getting started', chk_feeds: 'Feeds', chk_projectors: 'Projectors', chk_surfaces: 'Surfaces', chk_scenes: 'A scene', chk_done: '{item}: done', chk_todo: '{item}: to do',
      chk_next_feeds: 'Next: add a feed under Feeds: a video or image, a camera, a pattern or a colour.',
      chk_next_projectors: 'Next: in Projectors, add a projector and open its projector window.',
      chk_next_surfaces: 'Next: in Surfaces, add a surface and give it a feed.',
      chk_next_scenes: 'Next: press Save as scene under Scenes to store what the surfaces show.',
      // views
      v_input: 'Input', v_canvas: 'Canvas', v_output: 'Output', enlarge: 'Enlarge', enlarge_of: 'Enlarge the {view} view', enlarge_tip: 'this view over the whole width; Esc goes back',
      v_input_of: 'Input: {name}', v_output_of: 'Output: {name} · {w} × {h} px', v_canvas_size: 'Canvas · {w} × {h} px',
      no_surface_sel: 'Select a surface to see its feed and crop.', no_feed: 'This surface has no feed. Click a feed below to give it one.',
      no_proj_sel: 'Select a projector to see its output.',
      cam_note: 'The editor doesn’t open cameras: the crop applies to the camera’s picture in the projector windows.',
      lbl_input: 'Crop of {name}. Tab here, then [ and ] to step through the corners and the arrow keys to move one.',
      lbl_canvas: 'Canvas with the surfaces. Tab here, then [ and ] to step through the selected surface’s handles and the arrow keys to move one (Shift: 10 px).',
      lbl_regions: 'Canvas with the projectors’ regions. Tab here, then [ and ] to step through the selected region’s corners; the arrow keys move it.',
      lbl_output: 'Output of {name}. Tab here, then [ and ] to step through the warp, mask and blend handles; the arrow keys move one.',
      keys: 'Drag a handle, or drag inside the selection to move all of it. Arrow keys: 1 px, Shift: 10 px; [ and ]: the next handle; Alt: no snapping. Ctrl+Z / Ctrl+Y: undo, redo.',
      readout: '{what}: x {x} · y {y} px', readout_pc: '{what}: x {x} · y {y} %',
      h_corner: ['Top left corner', 'Top right corner', 'Bottom right corner', 'Bottom left corner'],
      h_crop: ['Crop top left', 'Crop top right', 'Crop bottom right', 'Crop bottom left'],
      h_region: ['Region top left', 'Region top right', 'Region bottom right', 'Region bottom left'],
      h_point: 'Grid point {c}, {r}', h_mask: 'Mask {m}, point {p}', h_blend: 'Edge blend, {edge}',
      h_of: '{what} of {name}: x {x}, y {y}',
      edge_left: 'left', edge_right: 'right', edge_top: 'top', edge_bottom: 'bottom',
      // surfaces
      surfaces: 'Surfaces', add_surface: 'Add a surface', surface_n: 'Surface {n}', no_surfaces: 'No surfaces in this mapping yet.', max_surfaces: 'A mapping has at most 32 surfaces.',
      mapping: 'Mapping', mapping_name: 'Mapping name', dup_mapping: 'Duplicate the mapping', del_mapping: 'Delete the mapping', max_mappings: 'A project has at most 16 mappings.',
      del_map_title: 'Delete the mapping {name}?', del_map_text: 'Its surfaces go with it, and so do its scenes ({n}). Undo brings them back.',
      visible_of: '{name} visible', move_up_of: 'Move {name} up', move_down_of: 'Move {name} down', dup_of: 'Duplicate {name}', copy_of: '{name} copy',
      shows_now: 'Now: {name}', shows_black: 'Now: black', feed_of: 'Feed: {name}', no_feed_short: 'No feed',
      del_surf_title: 'Delete the surface {name}?', del_surf_text: 'Its warp, crop and masks go with it. Undo brings it back.',
      // projectors
      projectors: 'Projectors', add_projector: 'Add a projector', projector_n: 'Projector {n}', no_projectors: 'No projectors yet. A projector is a browser window showing part of the canvas full screen.',
      max_projectors: 'A project has at most 8 projectors.', out_size: '{w} × {h} px',
      windows_0: 'No window open', windows_1: '1 window open', windows_n: '{n} windows open',
      win_line: '{w} × {h} · {fps} fps · clock {off}', win_screen: 'on {screen}', win_size: 'The window is {ww} × {wh} px; the projector is set to {w} × {h} px. Put the window in full screen on the projector.',
      win_hidden: 'Hidden (minimised or behind another tab)', windows_hidden: '{n} hidden', stretch_short: 'Stretched: the region is {ra}:1, the projector {a}:1.',
      open_window: 'Open projector window', open_window_of: 'Open the projector window of {name}', popup_blocked: 'The browser blocked the new window. Allow pop-ups for this page, or open {url}.',
      kiosk: 'Copy kiosk command', kiosk_of: 'Copy the kiosk command of {name}', kiosk_done: 'Kiosk command copied, at the position of the display this projector’s window was last on. Run it in Command Prompt (cmd), not PowerShell.', kiosk_done_pos: 'Kiosk command copied; run it in Command Prompt (cmd). Set --window-position to the top left corner of this projector’s display, for example 1920,0.',
      kiosk_pos_known: 'Each projector runs its own Edge, with its own profile folder. Position {pos}: the display this projector’s window last reported.',
      kiosk_pos: 'Each projector runs its own Edge, with its own profile folder, at its own display position. Unknown position: 0,0. Open the projector window on the projector’s display once and the command uses that display’s position.',
      kiosk_manual: 'Copy this command:',
      del_out_title: 'Delete the projector {name}?', del_out_text: 'Its region, output warp, masks and blend go with it. Undo brings it back.',
      // the inspector
      insp: 'Inspector', pick_surface: 'Select a surface, or add one.', pick_projector: 'Select a projector, or add one.',
      name: 'Name', feed: 'Feed', feed_none: 'None (black)', visible: 'Visible', opacity: 'Opacity',
      warp: 'Warp', quad: 'Quad', grid: 'Grid', cols: 'Columns', rows: 'Rows',
      grid_hint: 'A grid bends the picture through its points (up to 16 × 16 cells), as smooth curves between them. Back to a quad keeps the four corners.',
      handle: 'Handle', handle_none: 'Focus a handle in a view to type its position.', h_x: 'X (px)', h_y: 'Y (px)', h_xp: 'X (%)', h_yp: 'Y (%)',
      reset_warp: 'Reset the warp', reset_crop: 'Reset the crop', dup: 'Duplicate', delete: 'Delete', delete_of: 'Delete {name}', del_go: 'Delete',
      masks: 'Masks', add_mask: 'Add a mask', no_masks: 'No masks.', mask_n: 'Mask {n}', invert: 'Show only inside', mask_pts: '{n} points', add_point: 'Add a point',
      mask_hint: 'A mask hides what is inside it; with “Show only inside” only the inside shows. Double-click a mask’s edge to add a point; Delete removes the focused point.',
      max_masks: 'At most 8 masks.', max_points: 'A mask has at most 64 points.', min_points: 'A mask needs at least 3 points.',
      canvas: 'Canvas', c_width: 'Width (px)', c_height: 'Height (px)', canvas_hint: 'The shared picture the surfaces are placed on. Each projector shows a region of it.',
      split: 'Split the canvas across projectors', split_n: 'Projectors', split_ov: 'Overlap (%)', split_go: 'Split',
      split_hint: 'Sets the canvas to the projectors side by side, at the first projector’s height H. Each region is H high and as wide as its projector’s aspect ratio gives (W); each overlaps the one before by the overlap × its W. For equal projectors: width = N × W − (N − 1) × overlap × W. Two 1920 × 1080 projectors at 20 % give 3456 × 1080. The edge blend over each overlap follows automatically. Missing projectors are added at the first one’s resolution.',
      split_size: 'The canvas becomes {w} × {h} px.',
      split_done: 'The canvas is {w} × {h} px, split across {n} projectors.',
      resolution: 'Resolution', width: 'Width (px)', height: 'Height (px)', region: 'Region on the canvas', r_x: 'X (px)', r_y: 'Y (px)', r_w: 'Width (px)', r_h: 'Height (px)',
      stretch: 'The region is {rw} × {rh} px ({ra}:1) and the projector {w} × {h} px ({a}:1): the picture is stretched.', fit_region: 'Fit the region to the projector', fit_regions: 'Fit the regions to the projectors',
      fit_hint: 'Keeps each region’s height and sets its width to the projector’s aspect ratio. Projectors in a row overlap by the Overlap (%) above, as Split does, and the canvas width follows them.',
      fit_done: 'The regions match the projectors; the canvas is {w} × {h} px.', fit_done_row: 'The regions match the projectors, overlapping by {ov} % as set under Split; the canvas is {w} × {h} px.',
      blend: 'Edge blend', blend_auto: 'Automatic from the overlaps', gamma: 'Gamma', b_left: 'Left (px)', b_right: 'Right (px)', b_top: 'Top (px)', b_bottom: 'Bottom (px)',
      blend_auto_is: 'Automatic: left {l} · right {r} · top {t} · bottom {b} px.', blend_hint: 'A width set here replaces the automatic one on that side; 0 keeps it automatic. The dashed lines in the Output view mark the blends; drag their handles to set a width.',
      blend_manual_hint: 'The widths set here are used as they are. The dashed lines in the Output view mark them; drag their handles to change one.',
      out_warp: 'Output warp', out_warp_hint: 'Corrects the projector’s keystone or a curved screen after everything else.',
      test_here: 'Test pattern on this projector only', test_here_off: 'Back to content on this projector',
      bad_num: 'Give a number from {a} to {b}.', bad_int: 'Give a whole number from {a} to {b}.',
      // feeds
      feeds_all: 'Show all', feeds_row: 'One row',
      feeds: 'Feeds', no_feeds: 'No feeds yet. Add a video or image, a camera, a pattern or a colour.', max_feeds: 'A project has at most 64 feeds.',
      add_media: 'Video or image', add_camera: 'Camera', add_pattern: 'Pattern', add_color: 'Colour', upload: 'Upload', upload_of: 'Upload a video or image',
      k_media: 'Video or image', k_camera: 'Camera', k_pattern: 'Pattern', k_color: 'Colour',
      feed_hint_sel: 'Click a feed to show it on {name} in setup, or drag it onto a surface in the Canvas view.', feed_hint: 'Select a surface, then click a feed to give it that feed; or drag a feed onto a surface in the Canvas view.',
      feed_set: '{surface} shows {feed} in setup.', edit_feed: 'Edit {name}', done: 'Done',
      library: 'From the media library', lib_none: 'The media library is empty. Upload a video or image.', lib_off: 'The media library can only be used from the same network as Lightshaders.',
      lib_pick: 'Choose a file', add: 'Add',
      uploading: 'Uploading {name}: {p} %', upload_err: 'Upload failed: {msg}', too_big: 'Files can be at most {n} GB.', upload_relinked: '{feed} now uses the uploaded file.',
      leds_only: 'LEDs only: upload it again for projectors', working: 'Being prepared {p} %', failed: 'Failed: {msg}',
      media_info: '{w} × {h} · {len} · {codec}', media_still: '{w} × {h} · {codec}',
      missing: 'not in this server’s media library', missing_file: '{file} is not in this server’s media library', missing_up: 'Upload {file}',
      cam_label: 'Camera (its device label)', cam_hint: 'Matched by label on each PC; empty: the first camera. NDI Webcam and SpoutCam appear here as cameras. Cameras need https or localhost, and the projector window asks for permission once.',
      loop: 'Loop', pattern: 'Pattern', colour: 'Colour',
      del_feed_title: 'Delete the feed {name}?', del_feed_text: 'Surfaces that show it in setup, and scenes that use it, show black instead. Undo brings it back.',
      name_needed: 'Give every projector, feed, mapping, surface and scene a name.', name_long: 'Names have at most 60 characters.',
      name_taken: 'Two {what} are called “{name}”.', w_outputs: 'projectors', w_sources: 'feeds', w_mappings: 'mappings', w_scenes: 'scenes', w_surfaces: 'surfaces in “{m}”',
      // scenes
      scenes: 'Scenes', save_scene: 'Save as scene', scene_n: 'Scene {n}', no_scenes: 'No scenes yet. “Save as scene” stores the feed of every surface in this mapping.',
      no_scenes_live: 'No scenes yet. Save them in Setup › Projection.', max_scenes: 'A project has at most 64 scenes.', scene_saved: 'Saved as {name}.',
      recall_of: 'Show {name}', recalled: '{name} is showing.', current: 'Showing', scene_meta: '{map} · {fade} s', scene_fade: '{fade} s',
      edit_scene: 'Edit {name}', fade: 'Fade (s)', assign_setup: 'Setup feed ({name})', assign_setup_none: 'Setup feed (black)', black_opt: 'Black',
      del_scene_title: 'Delete the scene {name}?', del_scene_text: 'Timeline clips and controls that recall it show it as missing.',
      black: 'Black', black_done: 'Every surface goes to black.', setup_btn: 'Setup', setup_tip: 'The active mapping with its setup feeds', setup_done: 'Back to the setup feeds.',
      calm_hint: 'Calm is on: every change fades over at least 0.5 s.', show_busy: 'The show controls the projection now. Stop it to change what shows.',
      acts_fade: 'Black / Setup fade (s)',
      live_title: 'Projection', live_proj: 'Projection · {name}', live_fade_hint: 'Scenes fade over their own time; Black and Setup use this one.', live_open: 'Setup › Projection',
      phone: 'Lining up surfaces needs a bigger screen. Here: the scenes, Black and the feeds.',
    },
    sv: {
      title: 'Projektion', loading: 'Laddar projektionen…', retry: 'Försök igen',
      load_err: 'Projektionen gick inte att ladda: {msg}', offline: 'Servern går inte att nå. Kontrollera anslutningen och försök igen.',
      too_old: 'Den här servern har ingen projektion än. Den behöver Lightshaders-versionen med projektionsmappning.',
      remote: 'Projektion kan bara ställas in från samma nätverk som Lightshaders.',
      intro: 'Börja med källorna längst ner: en video eller bild, en kamera, ett mönster eller en färg. Lägg sedan till projektorer (Projektorer) och ytor (Ytor), och ge varje yta en källa.',
      mappings: 'Mappningar', add_mapping: 'Lägg till en mappning', mapping_n: 'Mappning {n}', mode: 'Läge', m_surfaces: 'Ytor', m_projectors: 'Projektorer',
      undo: 'Ångra', redo: 'Gör om', nothing_undo: 'Inget att ångra', nothing_redo: 'Inget att göra om',
      test_pick: 'Testbild', test_btn: 'Testbild', back_content: 'Tillbaka till innehållet',
      test_on_all: 'Testbilden ”{p}” på alla projektorer. Projektorfönstren visar den i stället för innehållet tills du går tillbaka till innehållet.',
      test_on_some: 'Testbild på {list}. Projektorfönstren visar den i stället för innehållet tills du går tillbaka till innehållet.',
      test_set: 'Testbilden ”{p}” är på.', test_off: 'Tillbaka till innehållet.', need_projector: 'Lägg till en projektor först.',
      pat_grid: 'Rutnät', pat_bars: 'Färgstaplar', pat_blend: 'Blandningskontroll', pat_numbers: 'Nummer', pat_sync: 'Synk',
      show_mapping: 'Visa den här mappningen', show_mapping_tip: 'Projektorfönstren visar mappningen med dess inställningskällor', shown_mapping: '{name} visas, med sina inställningskällor.',
      saved: 'Allt är sparat', saving: 'Sparar…', unsaved: 'Osparade ändringar', save_err: 'Inte sparat: {msg}', save_refused: '{msg} Servern tog inte emot ändringarna, inte heller efter att ha läst sin aktuella inställning. Ladda om sidan för att fortsätta från den; ändringar sedan senaste sparningen går då förlorade.', save_offline: 'Inte sparat: ingen anslutning',
      lost_win: 'Projektorfönstret för {name} stängdes, är dolt eller tappade anslutningen.',
      chk_title: 'Kom igång', chk_feeds: 'Källor', chk_projectors: 'Projektorer', chk_surfaces: 'Ytor', chk_scenes: 'En scen', chk_done: '{item}: klart', chk_todo: '{item}: kvar',
      chk_next_feeds: 'Nästa steg: lägg till en källa under Källor: en video eller bild, en kamera, ett mönster eller en färg.',
      chk_next_projectors: 'Nästa steg: lägg till en projektor under Projektorer och öppna dess projektorfönster.',
      chk_next_surfaces: 'Nästa steg: lägg till en yta under Ytor och ge den en källa.',
      chk_next_scenes: 'Nästa steg: tryck på Spara som scen under Scener för att spara det ytorna visar.',
      v_input: 'Indata', v_canvas: 'Duk', v_output: 'Utgång', enlarge: 'Förstora', enlarge_of: 'Förstora vyn {view}', enlarge_tip: 'den här vyn över hela bredden; Esc går tillbaka',
      v_input_of: 'Indata: {name}', v_output_of: 'Utgång: {name} · {w} × {h} px', v_canvas_size: 'Duk · {w} × {h} px',
      no_surface_sel: 'Välj en yta för att se dess källa och beskärning.', no_feed: 'Ytan har ingen källa. Klicka på en källa nedan för att ge den en.',
      no_proj_sel: 'Välj en projektor för att se dess utgång.',
      cam_note: 'Editorn öppnar inga kameror: beskärningen gäller kamerans bild i projektorfönstren.',
      lbl_input: 'Beskärning av {name}. Tabba hit, använd sedan [ och ] för att gå mellan hörnen och piltangenterna för att flytta ett.',
      lbl_canvas: 'Duken med ytorna. Tabba hit, använd sedan [ och ] för att gå mellan den valda ytans handtag och piltangenterna för att flytta ett (Skift: 10 px).',
      lbl_regions: 'Duken med projektorernas områden. Tabba hit, använd sedan [ och ] för att gå mellan det valda områdets hörn; piltangenterna flyttar det.',
      lbl_output: 'Utgången för {name}. Tabba hit, använd sedan [ och ] för att gå mellan förvrängnings-, mask- och blandningshandtagen; piltangenterna flyttar ett.',
      keys: 'Dra i ett handtag, eller dra inuti markeringen för att flytta hela. Piltangenter: 1 px, Skift: 10 px; [ och ]: nästa handtag; Alt: utan fästning. Ctrl+Z / Ctrl+Y: ångra, gör om.',
      readout: '{what}: x {x} · y {y} px', readout_pc: '{what}: x {x} · y {y} %',
      h_corner: ['Övre vänstra hörnet', 'Övre högra hörnet', 'Nedre högra hörnet', 'Nedre vänstra hörnet'],
      h_crop: ['Beskärning uppe till vänster', 'Beskärning uppe till höger', 'Beskärning nere till höger', 'Beskärning nere till vänster'],
      h_region: ['Området uppe till vänster', 'Området uppe till höger', 'Området nere till höger', 'Området nere till vänster'],
      h_point: 'Rutnätspunkt {c}, {r}', h_mask: 'Mask {m}, punkt {p}', h_blend: 'Kantblandning, {edge}',
      h_of: '{what} på {name}: x {x}, y {y}',
      edge_left: 'vänster', edge_right: 'höger', edge_top: 'överkant', edge_bottom: 'nederkant',
      surfaces: 'Ytor', add_surface: 'Lägg till en yta', surface_n: 'Yta {n}', no_surfaces: 'Inga ytor i den här mappningen än.', max_surfaces: 'En mappning har högst 32 ytor.',
      mapping: 'Mappning', mapping_name: 'Mappningens namn', dup_mapping: 'Duplicera mappningen', del_mapping: 'Ta bort mappningen', max_mappings: 'Ett projekt har högst 16 mappningar.',
      del_map_title: 'Ta bort mappningen {name}?', del_map_text: 'Dess ytor försvinner med den, och likaså dess scener ({n}). Ångra tar tillbaka dem.',
      visible_of: '{name} synlig', move_up_of: 'Flytta upp {name}', move_down_of: 'Flytta ner {name}', dup_of: 'Duplicera {name}', copy_of: '{name} kopia',
      shows_now: 'Nu: {name}', shows_black: 'Nu: svart', feed_of: 'Källa: {name}', no_feed_short: 'Ingen källa',
      del_surf_title: 'Ta bort ytan {name}?', del_surf_text: 'Dess förvrängning, beskärning och masker försvinner med den. Ångra tar tillbaka den.',
      projectors: 'Projektorer', add_projector: 'Lägg till en projektor', projector_n: 'Projektor {n}', no_projectors: 'Inga projektorer än. En projektor är ett webbläsarfönster som visar en del av duken i helskärm.',
      max_projectors: 'Ett projekt har högst 8 projektorer.', out_size: '{w} × {h} px',
      windows_0: 'Inget fönster öppet', windows_1: '1 fönster öppet', windows_n: '{n} fönster öppna',
      win_line: '{w} × {h} · {fps} fps · klocka {off}', win_screen: 'på {screen}', win_size: 'Fönstret är {ww} × {wh} px; projektorn är inställd på {w} × {h} px. Sätt fönstret i helskärm på projektorn.',
      win_hidden: 'Dolt (minimerat eller bakom en annan flik)', windows_hidden: '{n} dolda', stretch_short: 'Utsträckt: området är {ra}:1, projektorn {a}:1.',
      open_window: 'Öppna projektorfönstret', open_window_of: 'Öppna projektorfönstret för {name}', popup_blocked: 'Webbläsaren stoppade det nya fönstret. Tillåt popup-fönster för sidan, eller öppna {url}.',
      kiosk: 'Kopiera kioskkommandot', kiosk_of: 'Kopiera kioskkommandot för {name}', kiosk_done: 'Kioskkommandot är kopierat, med läget för skärmen som projektorns fönster senast var på. Kör det i Kommandotolken (cmd), inte PowerShell.', kiosk_done_pos: 'Kioskkommandot är kopierat; kör det i Kommandotolken (cmd). Ställ --window-position på det övre vänstra hörnet av projektorns skärm, till exempel 1920,0.',
      kiosk_pos_known: 'Varje projektor kör en egen Edge, med en egen profilmapp. Läge {pos}: skärmen som projektorns fönster senast rapporterade.',
      kiosk_pos: 'Varje projektor kör en egen Edge, med en egen profilmapp, på sitt eget skärmläge. Okänt läge: 0,0. Öppna projektorfönstret på projektorns skärm en gång, så använder kommandot den skärmens läge.',
      kiosk_manual: 'Kopiera det här kommandot:',
      del_out_title: 'Ta bort projektorn {name}?', del_out_text: 'Dess område, utgångsförvrängning, masker och blandning försvinner med den. Ångra tar tillbaka den.',
      insp: 'Inspektör', pick_surface: 'Välj en yta, eller lägg till en.', pick_projector: 'Välj en projektor, eller lägg till en.',
      name: 'Namn', feed: 'Källa', feed_none: 'Ingen (svart)', visible: 'Synlig', opacity: 'Opacitet',
      warp: 'Förvrängning', quad: 'Fyrhörning', grid: 'Rutnät', cols: 'Kolumner', rows: 'Rader',
      grid_hint: 'Ett rutnät böjer bilden genom sina punkter (upp till 16 × 16 rutor), som mjuka kurvor mellan dem. Tillbaka till fyrhörning behåller de fyra hörnen.',
      handle: 'Handtag', handle_none: 'Fokusera ett handtag i en vy för att skriva in dess läge.', h_x: 'X (px)', h_y: 'Y (px)', h_xp: 'X (%)', h_yp: 'Y (%)',
      reset_warp: 'Återställ förvrängningen', reset_crop: 'Återställ beskärningen', dup: 'Duplicera', delete: 'Ta bort', delete_of: 'Ta bort {name}', del_go: 'Ta bort',
      masks: 'Masker', add_mask: 'Lägg till en mask', no_masks: 'Inga masker.', mask_n: 'Mask {n}', invert: 'Visa bara innanför', mask_pts: '{n} punkter', add_point: 'Lägg till en punkt',
      mask_hint: 'En mask döljer det som är innanför; med ”Visa bara innanför” syns bara insidan. Dubbelklicka på en maskkant för att lägga till en punkt; Delete tar bort den fokuserade punkten.',
      max_masks: 'Högst 8 masker.', max_points: 'En mask har högst 64 punkter.', min_points: 'En mask behöver minst 3 punkter.',
      canvas: 'Duk', c_width: 'Bredd (px)', c_height: 'Höjd (px)', canvas_hint: 'Den gemensamma bilden som ytorna placeras på. Varje projektor visar ett område av den.',
      split: 'Dela duken mellan projektorer', split_n: 'Projektorer', split_ov: 'Överlapp (%)', split_go: 'Dela',
      split_hint: 'Ställer in duken efter projektorerna sida vid sida, med den första projektorns höjd H. Varje område är H högt och så brett som projektorns bildförhållande ger (B); vart och ett överlappar det före med överlapp × sitt B. För lika projektorer: bredd = N × B − (N − 1) × överlapp × B. Två projektorer på 1920 × 1080 med 20 % ger 3456 × 1080. Kantblandningen över varje överlapp följer automatiskt. Projektorer som saknas läggs till med den första projektorns upplösning.',
      split_size: 'Duken blir {w} × {h} px.',
      split_done: 'Duken är {w} × {h} px, delad mellan {n} projektorer.',
      resolution: 'Upplösning', width: 'Bredd (px)', height: 'Höjd (px)', region: 'Område på duken', r_x: 'X (px)', r_y: 'Y (px)', r_w: 'Bredd (px)', r_h: 'Höjd (px)',
      stretch: 'Området är {rw} × {rh} px ({ra}:1) och projektorn {w} × {h} px ({a}:1): bilden sträcks ut.', fit_region: 'Anpassa området till projektorn', fit_regions: 'Anpassa områdena till projektorerna',
      fit_hint: 'Behåller varje områdes höjd och ställer in bredden efter projektorns bildförhållande. Projektorer i en rad överlappar med Överlapp (%) ovan, som Dela gör, och dukens bredd följer dem.',
      fit_done: 'Områdena motsvarar projektorerna; duken är {w} × {h} px.', fit_done_row: 'Områdena motsvarar projektorerna och överlappar med {ov} % enligt Dela; duken är {w} × {h} px.',
      blend: 'Kantblandning', blend_auto: 'Automatisk från överlappen', gamma: 'Gamma', b_left: 'Vänster (px)', b_right: 'Höger (px)', b_top: 'Överkant (px)', b_bottom: 'Nederkant (px)',
      blend_auto_is: 'Automatisk: vänster {l} · höger {r} · överkant {t} · nederkant {b} px.', blend_hint: 'En bredd som anges här ersätter den automatiska på den sidan; 0 behåller den automatisk. De streckade linjerna i vyn Utgång visar blandningarna; dra i deras handtag för att ange en bredd.',
      blend_manual_hint: 'Bredderna som anges här används som de är. De streckade linjerna i vyn Utgång visar dem; dra i deras handtag för att ändra en.',
      out_warp: 'Utgångsförvrängning', out_warp_hint: 'Rättar projektorns keystone eller en böjd duk efter allt annat.',
      test_here: 'Testbild bara på den här projektorn', test_here_off: 'Tillbaka till innehållet på den här projektorn',
      bad_num: 'Ange ett tal från {a} till {b}.', bad_int: 'Ange ett heltal från {a} till {b}.',
      feeds_all: 'Visa alla', feeds_row: 'En rad',
      feeds: 'Källor', no_feeds: 'Inga källor än. Lägg till en video eller bild, en kamera, ett mönster eller en färg.', max_feeds: 'Ett projekt har högst 64 källor.',
      add_media: 'Video eller bild', add_camera: 'Kamera', add_pattern: 'Mönster', add_color: 'Färg', upload: 'Ladda upp', upload_of: 'Ladda upp en video eller bild',
      k_media: 'Video eller bild', k_camera: 'Kamera', k_pattern: 'Mönster', k_color: 'Färg',
      feed_hint_sel: 'Klicka på en källa för att visa den på {name} i inställningen, eller dra den till en yta i vyn Duk.', feed_hint: 'Välj en yta och klicka sedan på en källa för att ge den källan; eller dra en källa till en yta i vyn Duk.',
      feed_set: '{surface} visar {feed} i inställningen.', edit_feed: 'Ändra {name}', done: 'Klar',
      library: 'Från mediebiblioteket', lib_none: 'Mediebiblioteket är tomt. Ladda upp en video eller bild.', lib_off: 'Mediebiblioteket kan bara användas från samma nätverk som Lightshaders.',
      lib_pick: 'Välj en fil', add: 'Lägg till',
      uploading: 'Laddar upp {name}: {p} %', upload_err: 'Uppladdningen misslyckades: {msg}', too_big: 'Filer får vara högst {n} GB.', upload_relinked: '{feed} använder nu den uppladdade filen.',
      leds_only: 'Bara LED: ladda upp den igen för projektorer', working: 'Förbereds {p} %', failed: 'Misslyckades: {msg}',
      media_info: '{w} × {h} · {len} · {codec}', media_still: '{w} × {h} · {codec}',
      missing: 'finns inte i serverns mediebibliotek', missing_file: '{file} finns inte i serverns mediebibliotek', missing_up: 'Ladda upp {file}',
      cam_label: 'Kamera (enhetens namn)', cam_hint: 'Matchas på namnet på varje dator; tomt: första kameran. NDI Webcam och SpoutCam syns här som kameror. Kameror kräver https eller localhost, och projektorfönstret ber om lov en gång.',
      loop: 'Upprepa', pattern: 'Mönster', colour: 'Färg',
      del_feed_title: 'Ta bort källan {name}?', del_feed_text: 'Ytor som visar den i inställningen, och scener som använder den, visar svart i stället. Ångra tar tillbaka den.',
      name_needed: 'Ge alla projektorer, källor, mappningar, ytor och scener ett namn.', name_long: 'Namn har högst 60 tecken.',
      name_taken: 'Två {what} heter ”{name}”.', w_outputs: 'projektorer', w_sources: 'källor', w_mappings: 'mappningar', w_scenes: 'scener', w_surfaces: 'ytor i ”{m}”',
      scenes: 'Scener', save_scene: 'Spara som scen', scene_n: 'Scen {n}', no_scenes: 'Inga scener än. ”Spara som scen” sparar källan för varje yta i den här mappningen.',
      no_scenes_live: 'Inga scener än. Spara dem i Rummet › Projektion.', max_scenes: 'Ett projekt har högst 64 scener.', scene_saved: 'Sparad som {name}.',
      recall_of: 'Visa {name}', recalled: '{name} visas.', current: 'Visas', scene_meta: '{map} · {fade} s', scene_fade: '{fade} s',
      edit_scene: 'Ändra {name}', fade: 'Toning (s)', assign_setup: 'Inställningskälla ({name})', assign_setup_none: 'Inställningskälla (svart)', black_opt: 'Svart',
      del_scene_title: 'Ta bort scenen {name}?', del_scene_text: 'Tidslinjeklipp och kontroller som tar fram den visar den som saknad.',
      black: 'Svart', black_done: 'Alla ytor går till svart.', setup_btn: 'Grundbild', setup_tip: 'Den aktiva mappningen med sina inställningskällor', setup_done: 'Tillbaka till grundbilden.',
      calm_hint: 'Lugnt är på: varje ändring tonas över minst 0,5 s.', show_busy: 'Showen styr projektionen nu. Stoppa den för att ändra vad som visas.',
      acts_fade: 'Toning för Svart / Grundbild (s)',
      live_title: 'Projektion', live_proj: 'Projektion · {name}', live_fade_hint: 'Scener tonas över sin egen tid; Svart och Grundbild använder den här.', live_open: 'Rummet › Projektion',
      phone: 'Att passa in ytor kräver en större skärm. Här finns scenerna, Svart och källorna.',
    },
  };
  const LIM = { outputs: 8, sources: 64, mappings: 16, surfaces: 32, scenes: 64, masks: 8, maskPts: 64, grid: 16 };
  const PATTERNS = ['grid', 'bars', 'blend', 'numbers', 'sync'];
  const EDGES = ['left', 'right', 'top', 'bottom'];
  const UNIT = () => [[0, 0], [1, 0], [1, 1], [0, 1]];
  const SEND_MS = 50, SAVE_MS = 1000, WIN_MS = 2000, UNDO_MAX = 100;
  const SNAP_PX = 8, HANDLE_PX = 11, VIEW_M = 0.05;
  const W_LO = -1, W_HI = 2;
  const MAX_UPLOAD = 4 * 1024 * 1024 * 1024;

  let host = null, liveHost = null;
  const langOf = () => (host && host.lang ? host.lang() : liveHost && liveHost.lang ? liveHost.lang() : 'en');
  const T = (k, vars) => {
    const L = STR[langOf()] || STR.en;
    let s = L[k] != null ? L[k] : (STR.en[k] != null ? STR.en[k] : k);
    if (vars && typeof s === 'string') s = s.replace(/\{(\w+)\}/g, (m, key) => (vars[key] != null ? String(vars[key]) : m));
    return s;
  };
  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k === 'value' && (tag === 'input' || tag === 'select' || tag === 'textarea')) e.value = v;
      else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : String(v));
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid);
    return e;
  }
  const NS = 'http://www.w3.org/2000/svg';
  function sv(tag, attrs) {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v != null && v !== false) e.setAttribute(k, String(v));
    return e;
  }
  const icon = (id) => {
    const s = sv('svg', { class: 'ic', 'aria-hidden': 'true' });
    const u = sv('use'); u.setAttribute('href', '#' + id); s.append(u);
    return s;
  };
  const fill = (box, ...kids) => box.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));
  const isObj = (x) => x != null && typeof x === 'object' && !Array.isArray(x);
  const fin = (x) => typeof x === 'number' && isFinite(x);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const r6 = (v) => Math.round(v * 1e6) / 1e6;
  const r2 = (v) => Math.round(v * 100) / 100;
  const copy = (x) => JSON.parse(JSON.stringify(x));
  const locale = () => (langOf() === 'sv' ? 'sv-SE' : 'en-GB');
  const NF = new Map();                                  // one number format per (locale, digits): toLocaleString builds a new one each call
  const fmt = (n, d) => {                               // (no thousands separators: pixel sizes read as 1920 everywhere)
    const key = locale() + '|' + (d || 0);
    let f = NF.get(key);
    if (!f) { f = new Intl.NumberFormat(locale(), { maximumFractionDigits: d || 0, minimumFractionDigits: 0, useGrouping: false }); NF.set(key, f); }
    return f.format(Number(n || 0));
  };
  const uid = (p) => p + '-' + Math.random().toString(36).slice(2, 8);

  const PJ = () => window.Projection || {};
  const projQ = (pid) => '/api/projects/' + encodeURIComponent(pid) + '/projection';

  async function req(method, path, body) {
    const opts = { method, headers: { Accept: 'application/json' }, cache: 'no-store' };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = typeof body === 'string' ? body : JSON.stringify(body); }
    let res;
    try { res = await fetch(path, opts); } catch (e) { const er = new Error(T('offline')); er.offline = true; throw er; }
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) {
      const det = data && data.detail;
      const msg = typeof det === 'string' ? det : det && typeof det.message === 'string' ? det.message
        : res.status >= 500 || res.status === 0 ? T('offline') : res.status + ' ' + (res.statusText || '');
      const er = new Error(msg); er.status = res.status; er.missing = res.status === 404 && !(typeof det === 'string' && det && det !== 'Not Found');
      er.busy = res.status === 409 && !(data && fin(data.rev)); er.stale = res.status === 409 && !!(data && fin(data.rev)); er.data = data;
      throw er;
    }
    return data;
  }
  const errText = (e) => (e && e.message ? e.message : e && e.busy ? T('show_busy') : T('offline'));

  // ---------------------------------------------------------------- the model, read leniently
  const PJKEYS = ['outputs', 'sources', 'mappings', 'scenes'];
  function normWarp(w, def) {
    w = isObj(w) ? copy(w) : {};
    if (!Array.isArray(w.corners) || w.corners.length !== 4) w.corners = def ? def() : UNIT();
    if (w.kind === 'grid' && !(Array.isArray(w.points) && fin(w.cols) && fin(w.rows) && w.points.length === (w.cols + 1) * (w.rows + 1))) w.kind = 'quad';
    if (w.kind !== 'grid') { w.kind = 'quad'; delete w.points; delete w.cols; delete w.rows; }
    return w;
  }
  function normDoc(d) {
    const o = isObj(d) ? copy(d) : {};
    if (!isObj(o.canvas) || !fin(o.canvas.width) || !fin(o.canvas.height)) o.canvas = { width: 1920, height: 1080 };
    for (const k of PJKEYS) o[k] = Array.isArray(o[k]) ? o[k].filter(isObj) : [];
    for (const x of o.outputs) {
      if (!Array.isArray(x.region) || x.region.length !== 4) x.region = [0, 0, o.canvas.width, o.canvas.height];
      x.warp = normWarp(x.warp);
      if (!isObj(x.blend)) x.blend = {};
      if (typeof x.blend.auto !== 'boolean') x.blend.auto = true;
      for (const e of EDGES) if (!fin(x.blend[e])) x.blend[e] = 0;
      if (!fin(x.blend.gamma)) x.blend.gamma = 2.2;
      if (!Array.isArray(x.masks)) x.masks = [];
    }
    for (const m of o.mappings) {
      m.surfaces = Array.isArray(m.surfaces) ? m.surfaces.filter(isObj) : [];
      for (const s of m.surfaces) {
        if (!Array.isArray(s.crop) || s.crop.length !== 4) s.crop = UNIT();
        s.warp = normWarp(s.warp);
        if (!Array.isArray(s.masks)) s.masks = [];
        if (!fin(s.opacity)) s.opacity = 1;
        if (typeof s.visible !== 'boolean') s.visible = true;
        if (s.source === undefined) s.source = null;
      }
    }
    for (const s of o.scenes) { if (!isObj(s.assign)) s.assign = {}; if (!fin(s.fade)) s.fade = 2; }
    if (!o.mappings.some((m) => m.id === o.active)) o.active = o.mappings[0] ? o.mappings[0].id : null;
    return o;
  }
  const hasSetup = (d) => isObj(d) && PJKEYS.some((k) => Array.isArray(d[k]) && d[k].length);
  // the look that is coming in (the last), its scene and what one surface shows in it
  function topLook(live) { const ls = isObj(live) && Array.isArray(live.looks) ? live.looks.filter(isObj) : []; return ls.length ? ls[ls.length - 1] : null; }
  function testList(live) {                              // [[output id | '*', pattern]]
    const t = isObj(live) ? live.test : null;
    if (typeof t === 'string') return PATTERNS.includes(t) ? [['*', t]] : [];
    if (isObj(t)) return Object.entries(t).filter(([, p]) => PATTERNS.includes(p));
    return [];
  }
  function sceneMeta(d, sc) {
    const m = d.mappings.find((x) => x.id === sc.mapping);
    return d.mappings.length > 1 && m ? T('scene_meta', { map: m.name, fade: fmt(sc.fade, 1) }) : T('scene_fade', { fade: fmt(sc.fade, 1) });
  }
  function calmOn(state, pid) {                          // the project's Calm, when the state says (the lit project)
    const S = state || {};
    if (isObj(S.calm_of) && typeof S.calm_of[pid] === 'boolean') return S.calm_of[pid];
    if (isObj(S.project) && S.project.id === pid && typeof S.calm === 'boolean') return S.calm;
    return false;
  }

  // ---------------------------------------------------------------- live actions (the editor and Live's panel)
  function liveOf(r) { return isObj(r) ? (isObj(r.live) ? r.live : r) : null; }
  async function act(pid, what, body) {
    return liveOf(await req('POST', projQ(pid) + '/' + what, body));
  }
  // the fade field: 0..30 s; empty or wrong: null (the server's default)
  function fadeField(value, onSet, cls, label) {
    label = label || T('fade');
    const inp = el('input', { type: 'number', min: '0', max: '30', step: '0.1', inputmode: 'decimal', value: fin(value) ? String(value) : '', 'aria-label': label });
    inp.addEventListener('change', () => {
      const v = Number(inp.value);
      if (inp.value !== '' && isFinite(v) && v >= 0 && v <= 30) onSet(v); else inp.value = fin(value) ? String(value) : '';
    });
    return el('label', { class: 'field pj-f-small' + (cls ? ' ' + cls : '') }, el('span', { text: label }), inp);
  }
  // the scene buttons, Black and Setup: ctx = {pid, doc, live, fade, setFade(v), toast, announce, onLive(live), calm}
  function liveControls(ctx) {
    const d = ctx.doc, top = topLook(ctx.live), cur = top ? top.scene : null;
    const blackNow = !!top && top.scene == null && isObj(top.surfaces) && Object.keys(top.surfaces).length > 0 && Object.values(top.surfaces).every((x) => isObj(x) && x.source == null);
    const run = async (what, body, said) => {
      try { const l = await act(ctx.pid, what, body); if (l) ctx.onLive(l); if (ctx.announce && said) ctx.announce(said); } catch (e) { ctx.toast(errText(e), true); }
    };
    const btns = d.scenes.map((sc) => {
      const on = cur === sc.id;
      return el('li', null, el('button', { type: 'button', class: 'pj-scene-btn' + (on ? ' is-on' : ''), 'aria-current': on ? 'true' : null,
        'aria-label': T('recall_of', { name: sc.name }) + (on ? ' (' + T('current') + ')' : ''), onclick: () => run('scene', { scene: sc.id }, T('recalled', { name: sc.name })) },
        el('span', { class: 'pj-scene-name', text: sc.name }), el('span', { class: 'pj-scene-meta num', title: sceneMeta(d, sc), text: on ? T('current') : sceneMeta(d, sc) })));
    });
    const fade = fin(ctx.fade) ? ctx.fade : 2;
    return [
      d.scenes.length ? el('ul', { class: 'pj-scene-btns' }, btns) : el('p', { class: 'hint', text: ctx.emptyText || T('no_scenes') }),
      el('div', { class: 'pj-live-acts' },
        el('button', { type: 'button', class: 'btn btn-small btn-toggle', 'aria-pressed': blackNow ? 'true' : 'false', onclick: () => run('black', { fade }, T('black_done')) }, T('black')),
        el('button', { type: 'button', class: 'btn btn-small', title: T('setup_tip'), onclick: () => run('setup', { fade }, T('setup_done')) }, T('setup_btn')),
        fadeField(fade, ctx.setFade, 'pj-f-acts', T('acts_fade'))),
      el('p', { class: 'hint pj-live-hint', text: T('live_fade_hint') + (ctx.calm ? ' ' + T('calm_hint') : '') }),
    ];
  }

  // ================================================================ the workspace
  const E = {
    visible: false, pid: null, gen: 0, loaded: false, loading: false, loadErr: null, offline: false, old: false, stale: false,
    doc: null, editN: 0, sentN: 0, savedN: 0, loadedText: '', dirty: false, saveErr: null, inflight: null, sendTimer: 0, saveTimer: 0, lastSend: 0,
    lastPutAt: 0, rev: null, myRev: null, staleRev: -Infinity,
    mode: 'surfaces', surf: null, out: null, src: null, scene: null, focus: null,
    undo: [], redo: [], lastTag: '', lastAt: 0,
    live: null, liveRev: -Infinity, windows: [], winTimer: 0, hadWin: {}, winOld: false,
    media: null, mediaWhy: '', mediaTimer: 0, upload: null, adding: null, libPick: '',
    testPick: 'grid', snap: true, fade: 2, drag: null, raf: 0, clockAt: 0, offset: 0, splitN: 2, splitOv: 20, feedsAll: false, saveOffline: false, big: null, kioskPos: {}, base: null, hint: null, hintAll: false, forcePut: false,
  };
  const R = {};
  const V = {};                                          // the two views: V.a (Input | Canvas of regions), V.b (Canvas | Output)
  const D = () => E.doc;
  const pidQ = () => projQ(E.pid);
  const curMap = () => (D() ? D().mappings.find((m) => m.id === D().active) || null : null);
  const surfs = () => (curMap() ? curMap().surfaces : []);
  const surfOf = (id) => surfs().find((s) => s.id === id) || null;
  const outOf = (id) => (D() ? D().outputs.find((o) => o.id === id) || null : null);
  const srcOf = (id) => (D() && id != null ? D().sources.find((s) => s.id === id) || null : null);
  const sceneOf = (id) => (D() ? D().scenes.find((s) => s.id === id) || null : null);
  const curSurf = () => surfOf(E.surf);
  const curOut = () => outOf(E.out);
  const phone = () => window.matchMedia && window.matchMedia('(max-width: 899px)').matches;

  // ---------------------------------------------------------------- loading
  function syncPid() {
    const id = host.openId ? host.openId() : null;
    if (id === E.pid) return false;
    clearTimeout(E.sendTimer); E.sendTimer = 0; clearTimeout(E.saveTimer);
    if (E.pid && D() && E.loaded && E.editN !== E.savedN && !problem(D())) putAway(E.pid, JSON.stringify({ projection: D() }));
    E.pid = id; E.gen++;
    Object.assign(E, { loaded: false, loadErr: null, offline: false, old: false, stale: false, doc: null, dirty: false, saveErr: null, inflight: null,
      undo: [], redo: [], surf: null, out: null, src: null, scene: null, focus: null, live: null, liveRev: -Infinity, windows: [], hadWin: {}, rev: null, myRev: null, winOld: false, base: null, hint: null, hintAll: false, forcePut: false, retries: 0, put400: false, put400b: false });
    dropRenderers();
    return true;
  }
  async function load(quietly) {
    if (!E.pid || (host.remote && host.remote())) return;
    const pid = E.pid, gen = E.gen;
    if (!quietly) { E.loading = true; render(); }
    try {
      const d = await req('GET', pidQ());
      if (gen !== E.gen) return;
      E.loading = false; E.loadErr = null; E.offline = false; E.old = false;
      if (E.dirty || E.inflight || E.drag) { E.stale = true; E.staleRev = Infinity; return; }   // edited meanwhile: read again when idle
      const doc = normDoc(isObj(d) && isObj(d.projection) ? d.projection : d);
      if (isObj(d) && fin(d.rev)) E.rev = d.rev;
      E.stale = false;
      const text = JSON.stringify(doc);                // (the same as what this page sent last: nothing to redraw)
      if (E.loaded && text === E.loadedText) { render(); return; }
      E.doc = doc; E.loadedText = text; E.editN = E.sentN = E.savedN = 0; E.loaded = true;
      E.base = takeSnap(doc); E.hint = null; E.hintAll = false;
      pickDefaults();
      render();
    } catch (e) {
      if (gen !== E.gen) return;
      E.loading = false;
      if (e.missing) E.old = true; else { E.loadErr = e.message; E.offline = !!e.offline; }
      render();
    }
    if (pid === E.pid) { loadLive(); loadWindows(); }
  }
  async function loadLive() {
    const gen = E.gen;
    try {
      const d = await req('GET', pidQ() + '/live');
      if (gen !== E.gen) return;
      setLive(liveOf(d));
    } catch (e) { /* (no live state yet) */ }
  }
  function setLive(l) {
    if (!isObj(l)) return;
    if (fin(l.rev) && l.rev < E.liveRev) return;          // an older state (an HTTP answer after a newer /ws one)
    if (fin(l.rev)) E.liveRev = l.rev;
    E.live = l;
    for (const v of Object.values(V)) if (v.r && v.role === 'ov') { try { v.r.pattern((PJ().testFor || (() => null))(l.test, E.out)); } catch (e) { /* (old renderer) */ } }
    renderLiveBits();
  }
  async function loadWindows() {
    clearTimeout(E.winTimer);
    if (!E.visible || !E.pid || E.old) return;
    const gen = E.gen;
    try {
      const d = await req('GET', pidQ() + '/windows');
      if (gen !== E.gen) return;
      E.windows = (Array.isArray(d) ? d : isObj(d) && Array.isArray(d.windows) ? d.windows : []).filter(isObj);
      for (const w of E.windows) E.hadWin[String(w.output)] = true;
      E.winOld = false;
      if (E.mode === 'projectors') renderLeft();
      renderLiveBits();
    } catch (e) { if (e.status === 404 || e.status === 405) E.winOld = true; }
    if (gen === E.gen && E.visible) E.winTimer = setTimeout(loadWindows, WIN_MS);
  }
  async function loadMedia() {
    clearTimeout(E.mediaTimer);
    try {
      const r = await fetch('/api/media', { cache: 'no-store', headers: { Accept: 'application/json' } });
      if (r.ok) { const d = await r.json(); E.media = Array.isArray(d && d.media) ? d.media.filter(isObj) : []; E.mediaWhy = ''; }
      else if (r.status === 403) { E.media = null; E.mediaWhy = T('lib_off'); }
    } catch (e) { /* keep what is shown */ }
    for (const v of Object.values(V)) if (v.r && v.r.mediaChanged) { try { v.r.mediaChanged(); } catch (e) { /* (old renderer) */ } }
    if (E.visible && D()) { renderFeeds(); renderViews(); }
    if (E.visible && Array.isArray(E.media) && E.media.some((m) => m.state === 'working')) E.mediaTimer = setTimeout(loadMedia, 1000);
  }
  function pickDefaults() {
    const d = D(); if (!d) return;
    if (!d.outputs.some((o) => o.id === E.out)) E.out = d.outputs[0] ? d.outputs[0].id : null;
    if (!surfOf(E.surf)) E.surf = surfs()[0] ? surfs()[0].id : null;
    if (E.src && !srcOf(E.src)) E.src = null;
    if (E.scene && !sceneOf(E.scene)) E.scene = null;
    if (E.focus && !hGet(E.focus.role, E.focus.key)) E.focus = null;
  }

  // ---------------------------------------------------------------- edits: undo, sending
  function edit(tag, fn, opts) {
    if (!D()) return;
    const before = JSON.stringify(D());
    const now = Date.now();
    const merge = tag && tag === E.lastTag && now - E.lastAt < 1000;
    fn(D());
    const after = JSON.stringify(D());
    if (after === before) return;
    if (!merge) { E.undo.push(before); if (E.undo.length > UNDO_MAX) E.undo.shift(); E.redo = []; }
    E.lastTag = tag || ''; E.lastAt = now;
    changed(opts);
  }
  function undo() {
    if (!E.undo.length) { host.toast(T('nothing_undo')); return; }
    E.redo.push(JSON.stringify(D())); E.doc = JSON.parse(E.undo.pop()); E.lastTag = '';
    pickDefaults(); changed();
  }
  function redo() {
    if (!E.redo.length) { host.toast(T('nothing_redo')); return; }
    E.undo.push(JSON.stringify(D())); E.doc = JSON.parse(E.redo.pop()); E.lastTag = '';
    pickDefaults(); changed();
  }
  function changed(opts) {
    E.hintAll = true;                                    // (an edit of unknown reach: the next send compares the objects)
    opts = opts || {};
    E.editN++;
    E.dirty = true;
    setupRenderers();
    E.saveErr = null;
    queueSend();
    if (opts.overlayOnly) { renderOverlays(); renderHandleFields(); renderSaveState(); return; }
    render(opts);
    if (host.onDirty) host.onDirty();
  }
  function queueSend() {
    clearTimeout(E.saveTimer);
    E.saveTimer = setTimeout(() => send(false), SAVE_MS);
    if (E.sendTimer) return;
    const wait = Math.max(0, E.lastSend + SEND_MS - performance.now());
    E.sendTimer = setTimeout(() => { E.sendTimer = 0; send(true); }, wait);
  }
  // what the server would refuse, said here instead (projects.clean_projection)
  function problem(d) {
    const key = (n) => String(n || '').split(/\s+/).filter(Boolean).join(' ').toLowerCase();
    const lists = [[d.outputs, T('w_outputs')], [d.sources, T('w_sources')], [d.mappings, T('w_mappings')], [d.scenes, T('w_scenes')]]
      .concat(d.mappings.map((m) => [m.surfaces, T('w_surfaces', { m: m.name })]));
    for (const [list, what] of lists) {
      const seen = new Set();
      for (const x of list) {
        const k = key(x.name);
        if (!k) return T('name_needed');
        if (k.length > 60) return T('name_long');
        if (seen.has(k)) return T('name_taken', { what, name: String(x.name).trim() });
        seen.add(k);
      }
    }
    return null;
  }
  // ---- edit patches: PATCH {rev, set} with the objects changed since the last save; structure changes go as a PUT
  const SNAP_KINDS = [['source', 'sources'], ['output', 'outputs'], ['mapping', 'mappings'], ['scene', 'scenes']];
  const TOP_LISTS = ['canvas', 'outputs', 'sources', 'scenes', 'mappings'];
  function objStr(kind, x) {
    if (kind !== 'mapping') return JSON.stringify(x);
    const o = {}; for (const k of Object.keys(x)) if (k !== 'surfaces') o[k] = x[k];
    return JSON.stringify(o);
  }
  function takeSnap(d) {                                // per object its text, per list its ids: what the server has
    const S = { canvas: JSON.stringify(d.canvas), top: '', ids: {}, objs: new Map() };
    const o = {}; for (const k of Object.keys(d)) if (!TOP_LISTS.includes(k)) o[k] = d[k];
    S.top = JSON.stringify(o);
    for (const [kind, list] of SNAP_KINDS) { S.ids[kind] = d[list].map((x) => String(x.id)); for (const x of d[list]) S.objs.set(kind + '||' + x.id, objStr(kind, x)); }
    for (const m of d.mappings) { S.ids['s|' + m.id] = m.surfaces.map((x) => String(x.id)); for (const x of m.surfaces) S.objs.set('surface|' + m.id + '|' + x.id, JSON.stringify(x)); }
    return S;
  }
  function listDelta(old, cur) {                        // {added, removed}, or null when the order changed (a PUT then)
    const os = new Set(old), cs = new Set(cur), J = (a) => a.join('\u0001');
    const added = cur.filter((i) => !os.has(i)), removed = old.filter((i) => !cs.has(i));
    if (J(cur.filter((i) => os.has(i))) !== J(old.filter((i) => cs.has(i)))) return null;
    if (added.length && J(cur.slice(cur.length - added.length)) !== J(added)) return null;   // (the server appends new ones)
    return { added, removed };
  }
  function touch(key) { if (!E.hintAll) (E.hint || (E.hint = new Set())).add(key); }
  function patchObj(d, key) {
    const [kind, mid, id] = key.split('|');
    if (kind === 'surface') { const m = d.mappings.find((x) => String(x.id) === mid); return m ? m.surfaces.find((x) => String(x.id) === id) || null : null; }
    const L = SNAP_KINDS.find(([k]) => k === kind);
    return L ? d[L[1]].find((x) => String(x.id) === id) || null : null;
  }
  function hintSet(d) {                                 // a drag's objects only: {set, done(S)}
    const set = [], texts = [];
    for (const key of E.hint) {
      const x = patchObj(d, key); if (!x) return null;
      const [kind, mid, id] = key.split('|'), t = JSON.stringify(x);
      if (E.base.objs.get(key) === t) continue;
      set.push(kind === 'surface' ? { kind, mapping: mid, id, value: x } : { kind, id, value: x }); texts.push([key, t]);
    }
    return { set, done: (S) => { for (const [k, t] of texts) S.objs.set(k, t); return S; } };
  }
  function diffSet(d, S) {                              // every changed object: {set, snap}, or null for a PUT
    const N = takeSnap(d);
    if (N.top !== S.top) return null;
    const add = [], del = [], newMaps = new Set();
    if (N.canvas !== S.canvas) add.push({ kind: 'canvas', value: d.canvas });
    const one = (kind, list, mid) => {
      const old = S.ids[mid != null ? 's|' + mid : kind], cur = N.ids[mid != null ? 's|' + mid : kind];
      const dl = listDelta(old || [], cur);
      if (!dl) return false;
      for (const id of dl.removed) del.push(mid != null ? { kind, mapping: mid, id, value: null } : { kind, id, value: null });
      for (const x of list) {
        const key = kind + '|' + (mid != null ? mid : '') + '|' + x.id, isNew = !S.objs.has(key);
        if (!isNew && N.objs.get(key) === S.objs.get(key)) continue;
        let value = x;
        if (kind === 'mapping') { if (isNew) newMaps.add(String(x.id)); else { value = {}; for (const k of Object.keys(x)) if (k !== 'surfaces') value[k] = x[k]; } }
        add.push(mid != null ? { kind, mapping: mid, id: String(x.id), value } : { kind, id: String(x.id), value });
      }
      return true;
    };
    for (const [kind, list] of SNAP_KINDS.slice(0, 3)) if (!one(kind, d[list])) return null;          // sources, outputs, mappings
    for (const m of d.mappings) if (!newMaps.has(String(m.id)) && !one('surface', m.surfaces, String(m.id))) return null;
    if (!one('scene', d.scenes)) return null;
    const order = { scene: 0, surface: 1, mapping: 2, output: 3, source: 4 };                    // (deletions: references first)
    del.sort((a, b) => order[a.kind] - order[b.kind]);
    return { set: del.concat(add), snap: N };            // (deletions before additions: a deleted name can be added again)
  }
  function listPut(L, id, v) { const i = L.indexOf(id); if (v === null) { if (i >= 0) L.splice(i, 1); } else if (i < 0) L.push(id); }
  function snapApply(S, set) {                          // the snapshot after an edit set, as the server applied it (as applySet does)
    for (const e of set) {
      const v = e && e.value !== undefined ? e.value : null;
      if (!e || (v !== null && !isObj(v))) return false;
      if (e.kind === 'canvas') { if (!v) return false; S.canvas = JSON.stringify(v); continue; }
      const id = String(e.id);
      if (e.kind === 'surface') {
        const mid = String(e.mapping), L = S.ids['s|' + mid], key = 'surface|' + mid + '|' + id;
        if (!L) return false;
        listPut(L, id, v);
        if (v) S.objs.set(key, JSON.stringify(v)); else S.objs.delete(key);
        continue;
      }
      if (!S.ids[e.kind]) return false;
      const key = e.kind + '||' + id;
      listPut(S.ids[e.kind], id, v);
      if (e.kind === 'mapping' && (!v || Array.isArray(v.surfaces))) {   // (deleted, or sent with its surfaces: they replace)
        for (const x of S.ids['s|' + id] || []) S.objs.delete('surface|' + id + '|' + x);
        delete S.ids['s|' + id];
        if (v) { S.ids['s|' + id] = v.surfaces.map((x) => String(x.id)); for (const x of v.surfaces) S.objs.set('surface|' + id + '|' + x.id, JSON.stringify(x)); }
      }
      if (e.kind === 'mapping' && v && !S.ids['s|' + id]) S.ids['s|' + id] = [];
      if (v) S.objs.set(key, objStr(e.kind, v)); else S.objs.delete(key);
    }
    return true;
  }
  const setKey = (e) => (e.kind === 'canvas' ? 'canvas' : e.kind === 'surface' ? 'surface|' + e.mapping + '|' + e.id : e.kind + '||' + e.id);
  function laySet(set) {                                 // applied entries the doc lacks (others' saves, the server's cleanup): into the doc and the base
    const P = PJ(), S = E.base, d = D();
    if (!P.applySet || !S || !d) return false;
    const localOf = (e) => {                             // (an edit made here after this send, not in the base yet: it stays, and goes next)
      if (e.kind === 'canvas') return [JSON.stringify(d.canvas), S.canvas];
      const key = e.kind === 'surface' ? 'surface|' + e.mapping + '|' + e.id : e.kind + '||' + e.id, x = patchObj(d, key);
      return [x ? objStr(e.kind === 'surface' ? 'surface' : e.kind, x) : undefined, S.objs.get(key)];
    };
    const theirs = set.filter((e) => { const [a, b] = localOf(e); return a === b; });
    const next = P.applySet(d, theirs);
    if (!next || !snapApply(S, set)) return false;
    E.doc = next; E.loadedText = '';
    pickDefaults(); setupRenderers(); render({ keepInsp: !!E.drag });
    return true;
  }
  function layActive(active) {                          // the server's active mapping into the base, and into the doc unless changed here
    const S = E.base, d = D();
    if (!S || !d) return;
    let top; try { top = JSON.parse(S.top); } catch (e) { return; }
    if ((top.active === undefined ? null : top.active) === active) return;
    if ((d.active === undefined ? null : d.active) === (top.active === undefined ? null : top.active)) {
      d.active = active; pickDefaults(); setupRenderers(); render({ keepInsp: !!E.drag });
    }
    top.active = active; S.top = JSON.stringify(top);
  }
  async function resync(set) {                           // a stale base (409): read theirs, lay our changes over it, send again
    try {
      const d = await req('GET', pidQ());
      const theirs = normDoc(isObj(d) && isObj(d.projection) ? d.projection : d);
      const mine = diffSet(D(), E.base), P = PJ();
      const merged = mine && P.applySet ? P.applySet(theirs, mine.set) : null;
      E.rev = fin(d.rev) ? d.rev : E.rev;
      E.base = takeSnap(theirs);
      if (merged) { E.doc = normDoc(merged); setupRenderers(); render({ keepInsp: !!E.drag }); }
      else E.forcePut = true;                            // (ours can't be laid over theirs as a patch: ours whole, as a PUT)
      E.hintAll = true;
      return true;
    } catch (e) { return false; }
  }
  async function send(live) {
    if (!D() || !E.pid) return true;
    const bad = problem(D());
    if (bad) {
      E.saveErr = bad; E.dirty = true; clearTimeout(E.saveTimer);
      renderSaveState(); if (host.onDirty) host.onDirty();
      return false;
    }
    if (E.inflight) {                                    // one at a time: the next goes when this one is back
      const pidW = E.pid;
      try { await E.inflight; } catch (e) { /* (said below) */ }
      if (pidW !== E.pid) return true;                  // (another project opened meanwhile: syncPid put these edits away)
      if (E.inflight) return send(live);
    }
    const n = E.editN;                                   // (edits are counted: no comparing whole documents per frame)
    if (live && n === E.sentN) return true;
    if (!live && n === E.savedN && !E.dirty) return true;
    const pid = E.pid, gen = E.gen, url = pidQ(), d0 = D(), sentBase = E.rev;
    let method = 'PUT', body = null, after = null;      // after(): the snapshot once the server has it
    const hinted = !E.hintAll && E.hint && E.hint.size && E.base;
    const plan = E.base && fin(E.rev) && !E.forcePut ? (hinted ? hintSet(d0) : diffSet(d0, E.base)) : null;
    E.hint = null; E.hintAll = false; E.forcePut = false;
    if (plan && plan.set.length <= 16) {
      const b = JSON.stringify({ rev: E.rev, set: plan.set });
      if (b.length < 200000) { method = 'PATCH'; body = b; after = plan.done ? () => plan.done(E.base) : () => plan.snap; }
    }
    if (!body) { body = JSON.stringify({ projection: d0 }); const S = takeSnap(d0); after = () => S; }
    E.lastSend = performance.now();
    let ok = true;
    E.inflight = (async () => {
      try {
        const d = (method === 'PATCH' && plan.set.length === 0) ? { rev: E.rev } : await req(method, url, body);
        if (gen !== E.gen) return;
        E.sentN = n; E.savedN = n; E.lastPutAt = Date.now();   // (the server saves every PUT and PATCH; it answers {rev}, not the document)
        E.base = after(); E.retries = 0; E.put400 = false; E.put400b = false;
        if (isObj(d) && fin(d.rev)) {
          // a PUT replaced the whole setup: saves before it are gone. A PATCH on a stale base the server accepted (none of
          // its objects changed since) is laid after the saves between; their changes come back as `between`
          let covered = method === 'PUT' || plan.set.length === 0 || !fin(sentBase) || d.rev === sentBase + 1;
          if (!covered && Array.isArray(d.between) && (!fin(d.base_rev) || d.base_rev === sentBase)) covered = laySet(d.between);
          // the server's cleanup of our set (a deleted feed nulled on surfaces, assignments dropped, scenes of a deleted
          // mapping deleted): the applied entries our own set doesn't hold, after `between`
          if (method === 'PATCH' && Array.isArray(d.set)) {
            const ours = new Set(plan.set.map(setKey)), extra = d.set.filter((x) => x && !ours.has(setKey(x)));
            if (extra.length && !laySet(extra)) covered = false;
          }
          if (method === 'PATCH' && 'active' in d) layActive(d.active === undefined ? null : d.active);   // (a deleted active mapping moves it)
          E.rev = d.rev; E.myRev = d.rev;
          if (!covered) { E.stale = true; E.staleRev = Math.max(E.stale ? E.staleRev : -Infinity, d.rev); }   // (read theirs when idle)
          else if (E.stale && E.staleRev <= d.rev) E.stale = false;
        }
        E.saveErr = null;
      } catch (e) {
        ok = false;
        if (gen !== E.gen) return;
        E.hintAll = true;                                 // (the next send compares everything again)
        const again = () => { ok = true; E.sendTimer = setTimeout(() => { E.sendTimer = 0; send(live); }, 0); };
        // a stale base (a PATCH after someone's save, or a PUT the server replaced with a newer one): 409 {rev}
        if (e && e.stale && (E.retries = (E.retries || 0) + 1) <= 3 && await resync()) { again(); return; }
        // a patch the server refuses (400): once more as the whole setup, which the server checks as a whole
        if (e && e.status === 400 && method === 'PATCH' && !E.put400) { E.put400 = true; E.forcePut = true; again(); return; }
        // the whole setup refused too: read the server's, lay our changes over it once, and send that
        if (e && e.status === 400 && method === 'PUT' && E.put400 && !E.put400b) {
          E.put400b = true; E.put400 = false;
          if (await resync()) { again(); return; }
        }
        if (e && e.status === 400 && E.put400b) e.message = T('save_refused', { msg: e.message });
        E.retries = 0;
        E.saveErr = errText(e); E.saveOffline = !!(e && e.offline);
        clearTimeout(E.saveTimer);
      }
    })();
    try { await E.inflight; } finally { E.inflight = null; }
    if (gen === E.gen && pid === E.pid) {
      E.dirty = E.editN !== E.savedN || !!E.saveErr;
      renderSaveState();
      if (host.onDirty) host.onDirty();
      if (E.stale && !E.dirty && !E.drag) load(true);   // someone else saved meanwhile: read theirs once ours is in
    }
    return ok;
  }
  function putAway(pid, doc) {                           // the last edits of a project that is no longer open
    return req('PUT', projQ(pid), doc).then(() => true, (e) => { host.toast(T('save_err', { msg: errText(e) }), true); return false; });
  }
  function flush() {
    if (!D() || !E.pid) return Promise.resolve(true);
    clearTimeout(E.sendTimer); E.sendTimer = 0; clearTimeout(E.saveTimer);
    if (!E.dirty && !E.saveErr) return Promise.resolve(true);
    return send(false);
  }

  // ---------------------------------------------------------------- geometry of the four roles
  // in: the selected surface's feed (crop, feed px) · cv: the canvas with the surfaces (warp, masks, canvas px)
  // rg: the canvas with the projectors' regions (canvas px) · ov: the selected projector's output (output px)
  const rolesOf = (mode) => (mode === 'projectors' ? ['rg', 'ov'] : ['in', 'cv']);
  const canvasWH = () => { const c = D() ? D().canvas : null; return c ? [c.width, c.height] : [1920, 1080]; };
  function mediaOf(mid) { return Array.isArray(E.media) ? E.media.find((m) => m.id === mid) || null : null; }
  function feedWH(x, v) {                                // the picture size of a feed (projection.js view 'source' uses the same)
    if (x && x.kind === 'media') {
      const m = mediaOf(x.media), o = m && isObj(m.original) ? m.original : null;
      if (o && o.width > 0 && o.height > 0) return [o.width, o.height];
      if (isObj(x.file) && x.file.width > 0 && x.file.height > 0) return [x.file.width, x.file.height];
    }
    if (x && (x.kind === 'pattern' || x.kind === 'color')) return canvasWH();
    if (v && v.canvas && v.canvas.width > 0 && v.canvas.height > 0 && v.r) return [1280, Math.round(1280 * v.canvas.height / v.canvas.width)];
    return [1280, 720];
  }
  function contentWH(role, v) {
    if (role === 'in') { const s = curSurf(); return feedWH(s ? srcOf(s.source) : null, v); }
    if (role === 'ov') { const o = curOut(); return o ? [o.width, o.height] : [1920, 1080]; }
    return canvasWH();
  }
  const warpPts = (w) => (w.kind === 'grid' ? w.points : w.corners);
  function cornersOf(w) {
    if (w.kind === 'grid') { const c = w.cols, r = w.rows, P = w.points; return [P[0], P[c], P[(c + 1) * (r + 1) - 1], P[(c + 1) * r]]; }
    return w.corners;
  }
  function syncCorners(w) { if (w.kind === 'grid') w.corners = cornersOf(w).map((p) => p.slice()); }
  function warpAt(w, u, v) { const f = PJ().warpPoint; const p = f ? f(w, u, v) : null; return p && isFinite(p[0]) && isFinite(p[1]) ? p : [u, v]; }
  const OUTL = new WeakMap();                           // warp -> {sig, n -> points}: a drag recomputes only the warp that moved
  function outline(w, n) {                               // a warp's edge, n segments a side, 0..1
    const sig = w.kind === 'grid' ? 'g' + w.cols + 'x' + w.rows + JSON.stringify(w.points) : 'q' + JSON.stringify(w.corners);
    let c = OUTL.get(w);
    if (!c || c.sig !== sig) { c = { sig, by: {} }; OUTL.set(w, c); }
    return c.by[n] || (c.by[n] = outlineOf(w, n));
  }
  function outlineOf(w, n) {
    const pts = [];
    for (let i = 0; i < n; i++) pts.push(warpAt(w, i / n, 0));
    for (let i = 0; i < n; i++) pts.push(warpAt(w, 1, i / n));
    for (let i = n; i > 0; i--) pts.push(warpAt(w, i / n, 1));
    for (let i = n; i > 0; i--) pts.push(warpAt(w, 0, i / n));
    return pts;
  }
  function inPoly(q, x, y) {
    let inside = false;
    for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
      const [xi, yi] = q[i], [xj, yj] = q[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  const regionPts = (o) => { const [x, y, w, h] = o.region; return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]; };
  function blendNow(o) {
    const P = PJ(), auto = P.autoBlend ? (P.autoBlend(D()) || {})[o.id] : null;
    return P.blendWidths ? P.blendWidths(o, auto) : Object.assign({ gamma: o.blend.gamma }, ...EDGES.map((e) => ({ [e]: o.blend[e] || 0 })));
  }
  const BLEND_AT = { left: (b, W, H) => [b / W, 0.42], right: (b, W, H) => [1 - b / W, 0.58], top: (b, W, H) => [0.42, b / H], bottom: (b, W, H) => [0.58, 1 - b / H] };

  // the handles of a role: [{key, p: [x, y] content px, cls, what}]
  function handles(role) {
    const out = [];
    if (role === 'in' || role === 'cv') {
      const s = curSurf(); if (!s) return out;
      const [W, H] = contentWH(role, V[role === 'in' ? 'a' : 'b']);
      if (role === 'in') { s.crop.forEach((p, i) => out.push({ key: 'k:' + i, p: [p[0] * W, p[1] * H], cls: 'pj-h-corner', what: T('h_crop')[i] })); return out; }
      warpHandles(s.warp, W, H, out);
      s.masks.forEach((m, j) => m.points.forEach((p, i) => out.push({ key: 'm:' + j + ':' + i, p: [p[0] * W, p[1] * H], cls: 'pj-h-mask', small: true, what: T('h_mask', { m: j + 1, p: i + 1 }) })));
      return out;
    }
    const o = curOut(); if (!o) return out;
    if (role === 'rg') { regionPts(o).forEach((p, i) => out.push({ key: 'r:' + i, p, cls: 'pj-h-corner', what: T('h_region')[i] })); return out; }
    const W = o.width, H = o.height;
    warpHandles(o.warp, W, H, out);
    o.masks.forEach((m, j) => m.points.forEach((p, i) => out.push({ key: 'm:' + j + ':' + i, p: [p[0] * W, p[1] * H], cls: 'pj-h-mask', small: true, what: T('h_mask', { m: j + 1, p: i + 1 }) })));
    const bw = blendNow(o);
    for (const e of EDGES) {
      const q = warpAt(o.warp, ...BLEND_AT[e](bw[e] || 0, W, H));
      out.push({ key: 'b:' + e, p: [q[0] * W, q[1] * H], cls: 'pj-h-blend', small: true, what: T('h_blend', { edge: T('edge_' + e) }), val: bw[e] || 0 });
    }
    return out;
  }
  function warpHandles(w, W, H, out) {
    if (w.kind === 'grid') {
      w.points.forEach((p, i) => {
        const c = i % (w.cols + 1), r = Math.floor(i / (w.cols + 1)), corner = (c === 0 || c === w.cols) && (r === 0 || r === w.rows);
        out.push({ key: 'g:' + i, p: [p[0] * W, p[1] * H], cls: corner ? 'pj-h-corner' : 'pj-h-point', small: !corner, what: T('h_point', { c: c + 1, r: r + 1 }) });
      });
    } else w.corners.forEach((p, i) => out.push({ key: 'c:' + i, p: [p[0] * W, p[1] * H], cls: 'pj-h-corner', what: T('h_corner')[i] }));
  }
  function handleAt(role, key) {                        // one handle, without building all of them (a drag asks every move)
    if (!key) return null;
    const [t, a, b] = key.split(':'), i = +a;
    const warpH = (w, W, H) => {
      if (t === 'c' && w.kind !== 'grid') { const p = w.corners[i]; return p ? { key, p: [p[0] * W, p[1] * H], cls: 'pj-h-corner', what: T('h_corner')[i] } : null; }
      if (t === 'g' && w.kind === 'grid') {
        const p = w.points[i]; if (!p) return null;
        const c = i % (w.cols + 1), r = Math.floor(i / (w.cols + 1)), corner = (c === 0 || c === w.cols) && (r === 0 || r === w.rows);
        return { key, p: [p[0] * W, p[1] * H], cls: corner ? 'pj-h-corner' : 'pj-h-point', small: !corner, what: T('h_point', { c: c + 1, r: r + 1 }) };
      }
      return null;
    };
    const maskH = (obj, W, H) => { const m = obj.masks[i], p = m && m.points[+b]; return p ? { key, p: [p[0] * W, p[1] * H], cls: 'pj-h-mask', small: true, what: T('h_mask', { m: i + 1, p: +b + 1 }) } : null; };
    if (role === 'in' || role === 'cv') {
      const s = curSurf(); if (!s) return null;
      const [W, H] = contentWH(role, V[role === 'in' ? 'a' : 'b']);
      if (role === 'in') { const p = t === 'k' && s.crop[i]; return p ? { key, p: [p[0] * W, p[1] * H], cls: 'pj-h-corner', what: T('h_crop')[i] } : null; }
      return t === 'm' ? maskH(s, W, H) : warpH(s.warp, W, H);
    }
    const o = curOut(); if (!o) return null;
    if (role === 'rg') { const p = t === 'r' && regionPts(o)[i]; return p ? { key, p, cls: 'pj-h-corner', what: T('h_region')[i] } : null; }
    if (t === 'b') return handles(role).find((x) => x.key === key) || null;
    return t === 'm' ? maskH(o, o.width, o.height) : warpH(o.warp, o.width, o.height);
  }
  function hGet(role, key) { const h = handleAt(role, key); return h ? h.p : null; }
  function hSet(role, key, p) {
    const [t, a, b] = key.split(':');
    const lim = (v) => r6(clamp(v, W_LO, W_HI)), lim01 = (v) => r6(clamp(v, 0, 1));
    if (role === 'rg') {
      const o = curOut(); if (!o || t !== 'r') return;
      const q = regionPts(o), opp = q[(+a + 2) % 4];
      const x0 = Math.min(p[0], opp[0]), x1 = Math.max(p[0], opp[0]), y0 = Math.min(p[1], opp[1]), y1 = Math.max(p[1], opp[1]);
      o.region = [Math.round(x0), Math.round(y0), Math.max(16, Math.round(x1 - x0)), Math.max(16, Math.round(y1 - y0))];
      return;
    }
    const obj = role === 'ov' ? curOut() : curSurf(); if (!obj) return;
    const [W, H] = contentWH(role, V[role === 'in' || role === 'rg' ? 'a' : 'b']);
    const u = p[0] / W, v = p[1] / H;
    if (t === 'k') obj.crop[+a] = [lim01(u), lim01(v)];
    else if (t === 'c') obj.warp.corners[+a] = [lim(u), lim(v)];
    else if (t === 'g') { obj.warp.points[+a] = [lim(u), lim(v)]; syncCorners(obj.warp); }
    else if (t === 'm') { const m = obj.masks[+a]; if (m && m.points[+b]) m.points[+b] = [lim01(u), lim01(v)]; }
    else if (t === 'b') {
      const P = PJ(), Hm = P.homography ? P.homography(cornersOf(obj.warp), UNIT()) : null;
      if (!Hm) return;
      const [pu, pv] = P.project(Hm, u, v);
      const px = a === 'left' ? pu * W : a === 'right' ? (1 - pu) * W : a === 'top' ? pv * H : (1 - pv) * H;
      obj.blend[a] = Math.round(clamp(px, 0, (a === 'left' || a === 'right' ? W : H) / 2));
    }
  }
  // what a drag of the body moves: a list of [x, y] in content px, and how to put them back
  function bodyOf(role) {
    if (role === 'rg') { const o = curOut(); return o ? { pts: [[o.region[0], o.region[1]]], all: regionPts(o) } : null; }
    const s = curSurf(); if (!s || role === 'ov') return null;
    const [W, H] = contentWH(role, V[role === 'in' ? 'a' : 'b']);
    if (role === 'in') return { all: s.crop.map((p) => [p[0] * W, p[1] * H]) };
    return { all: cornersOf(s.warp).map((p) => [p[0] * W, p[1] * H]) };
  }
  function moveBody(role, g, dx, dy) {                   // g: the drag (its copy of the start)
    if (role === 'rg') { const o = curOut(); o.region = [Math.round(g.start.region[0] + dx), Math.round(g.start.region[1] + dy), o.region[2], o.region[3]]; return; }
    const s = curSurf(); if (!s) return;
    const [W, H] = contentWH(role, V[role === 'in' ? 'a' : 'b']);
    const du = dx / W, dv = dy / H;
    if (role === 'in') {
      const c0 = g.start.crop;
      const mx = Math.min(...c0.map((c) => c[0])), Mx = Math.max(...c0.map((c) => c[0])), my = Math.min(...c0.map((c) => c[1])), My = Math.max(...c0.map((c) => c[1]));
      const ux = clamp(du, -mx, 1 - Mx), uy = clamp(dv, -my, 1 - My);
      s.crop = c0.map((c) => [r6(c[0] + ux), r6(c[1] + uy)]);
      return;
    }
    const w0 = g.start.warp, lim = (q) => [r6(clamp(q[0] + du, W_LO, W_HI)), r6(clamp(q[1] + dv, W_LO, W_HI))];
    s.warp.corners = w0.corners.map(lim);
    if (w0.points) s.warp.points = w0.points.map(lim);
    s.masks = g.start.masks.map((m) => Object.assign({}, m, { points: m.points.map((q) => [r6(clamp(q[0] + du, 0, 1)), r6(clamp(q[1] + dv, 0, 1))]) }));
  }
  // snapping: {xs, ys, pts} in content px
  function snapTargets(role) {
    const [W, H] = contentWH(role, V[role === 'in' || role === 'rg' ? 'a' : 'b']);
    const t = { xs: [0, W / 2, W], ys: [0, H / 2, H], pts: [] };
    const d = D();
    if (role === 'in') {
      const s = curSurf();
      for (const m of d.mappings) for (const x of m.surfaces) if (x !== s && s && x.source === s.source) for (const c of x.crop) { t.xs.push(c[0] * W); t.ys.push(c[1] * H); t.pts.push([c[0] * W, c[1] * H]); }
    } else if (role === 'cv') {
      for (const x of surfs()) if (x.id !== E.surf) for (const c of cornersOf(x.warp)) t.pts.push([c[0] * W, c[1] * H]);
      for (const o of d.outputs) { t.xs.push(o.region[0], o.region[0] + o.region[2]); t.ys.push(o.region[1], o.region[1] + o.region[3]); }
    } else if (role === 'rg') {
      for (const o of d.outputs) if (o.id !== E.out) { t.xs.push(o.region[0], o.region[0] + o.region[2]); t.ys.push(o.region[1], o.region[1] + o.region[3]); }
    }
    return t;
  }
  function snapPoint(t, p, thr) {
    let best = null, bd = thr;
    for (const q of t.pts) { const dd = Math.hypot(q[0] - p[0], q[1] - p[1]); if (dd < bd) { bd = dd; best = q; } }
    if (best) return { p: best.slice(), gx: best[0], gy: best[1] };
    const near = (vals, v) => { let b = null, bdd = thr; for (const x of vals) { const dd = Math.abs(x - v); if (dd < bdd) { bdd = dd; b = x; } } return b; };
    const sx = near(t.xs, p[0]), sy = near(t.ys, p[1]);
    return { p: [sx != null ? sx : p[0], sy != null ? sy : p[1]], gx: sx, gy: sy };
  }
  function snapSet(t, pts, dx, dy, thr) {                 // the smallest shift that puts one of pts on a target, per axis
    let bx = null, by = null;
    for (const c of pts) {
      const r = snapPoint(t, [c[0] + dx, c[1] + dy], thr);
      if (r.gx != null) { const a = r.p[0] - c[0] - dx; if (bx == null || Math.abs(a) < Math.abs(bx.a)) bx = { a, g: r.gx }; }
      if (r.gy != null) { const a = r.p[1] - c[1] - dy; if (by == null || Math.abs(a) < Math.abs(by.a)) by = { a, g: r.gy }; }
    }
    return { dx: dx + (bx ? bx.a : 0), dy: dy + (by ? by.a : 0), gx: bx ? bx.g : null, gy: by ? by.g : null };
  }

  // ---------------------------------------------------------------- the views
  function makeView(slot) {
    const v = { slot, role: null, rkey: null, r: null, vb: [0, 0, 1, 1], cw: 0, ch: 0 };
    v.title = el('h3', { class: 'mini-title pj-view-title' });
    v.big = el('button', { type: 'button', class: 'icon-only icon-small pj-big', 'aria-pressed': 'false', onclick: () => setBig(E.big === slot ? null : slot) }, icon('i-fit'));
    v.head = el('div', { class: 'pj-view-head' }, v.title, v.big);
    v.canvas = el('canvas', { class: 'pj-canvas', 'aria-hidden': 'true' });
    v.frame = el('div', { class: 'pj-frame' }, v.canvas);
    v.svg = sv('svg', { class: 'pj-svg', tabindex: '0', role: 'application' });
    v.stage = el('div', { class: 'pj-stage' }, v.frame, v.svg);
    v.stageBox = el('div', { class: 'pj-stage-box' }, v.stage);
    v.note = el('p', { class: 'hint pj-view-note', hidden: true });
    v.readout = el('p', { class: 'pj-readout num', 'aria-live': 'off', hidden: true });
    v.box = el('section', { class: 'pj-view pj-view-' + slot }, v.head, v.stageBox, v.readout, v.note);
    return v;
  }
  function dropRenderer(v) {
    if (v.r) { try { v.r.destroy(); } catch (e) { /* gone */ } }
    v.r = null; v.rkey = null;
    const c = el('canvas', { class: 'pj-canvas', 'aria-hidden': 'true' });
    v.canvas.replaceWith(c); v.canvas = c;
  }
  function dropRenderers() { for (const v of Object.values(V)) dropRenderer(v); if (E.raf) { cancelAnimationFrame(E.raf); E.raf = 0; } }
  function wantKey(v) {
    if (!E.visible || !D() || phone()) return null;
    if (v.role === 'in') { const s = curSurf(), x = s ? srcOf(s.source) : null; return x ? 'src:' + x.id : null; }
    if (v.role === 'ov') { const o = curOut(); return o ? 'out:' + o.id : null; }
    return 'canvas';
  }
  function ensureRenderer(v) {
    const key = wantKey(v);
    if (key === v.rkey) return;
    dropRenderer(v);
    if (!key) return;
    const P = PJ();
    if (!P.renderer) return;
    const opts = { maxSize: 960, cameras: false };
    if (key.startsWith('src:')) Object.assign(opts, { view: 'source', source: key.slice(4) });
    else if (key.startsWith('out:')) Object.assign(opts, { output: key.slice(4) });
    else opts.view = 'canvas';
    try { v.r = P.renderer(v.canvas, opts); } catch (e) { console.error(e); v.r = null; }
    if (!v.r) return;
    v.rkey = key;
    try {
      v.r.setup(D());
      if (v.role === 'cv') v.r.select(E.surf);
      if (v.role === 'ov' && P.testFor) v.r.pattern(P.testFor(E.live ? E.live.test : null, E.out));
      if (E.offset) v.r.clock(E.offset);
    } catch (e) { console.error(e); }
    measureClock();
    if (!E.raf) E.raf = requestAnimationFrame(tick);
  }
  function setupRenderers() {
    for (const v of Object.values(V)) if (v.r) { try { v.r.setup(D()); if (v.role === 'cv') v.r.select(E.surf); } catch (e) { console.error(e); } }
  }
  function tick() {
    E.raf = 0;
    if (!E.visible) return;
    let any = false;
    for (const v of Object.values(V)) {
      if (!v.r) continue;
      any = true;
      try { v.r.draw(); } catch (e) { console.error(e); }
      if (v.role === 'in' && (v.canvas.width !== v.cw || v.canvas.height !== v.ch)) { v.cw = v.canvas.width; v.ch = v.canvas.height; layoutView(v); renderOverlay(v); }
    }
    if (Date.now() - E.clockAt > 30000) measureClock();
    if (any) E.raf = requestAnimationFrame(tick);
  }
  async function measureClock() {
    if (Date.now() - E.clockAt < 5000 && E.clockAt) return;
    E.clockAt = Date.now();
    const P = PJ();
    if (!P.clock) return;
    try { const ms = await P.clock(); if (fin(ms)) { E.offset = ms; for (const v of Object.values(V)) if (v.r) v.r.clock(ms); } } catch (e) { /* later */ }
  }
  // the viewBox: the content and every handle (overscan), with a margin; kept while a drag runs in the view
  function layoutView(v) {
    if (!v.role || phone()) return;
    const [W, H] = contentWH(v.role, v);
    if (!(E.drag && E.drag.v === v)) {
      let x0 = 0, y0 = 0, x1 = W, y1 = H;
      const add = (p) => { if (isFinite(p[0]) && isFinite(p[1])) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); } };
      handles(v.role).forEach((h) => add(h.p));
      if (v.role === 'cv') for (const s of surfs()) for (const c of cornersOf(s.warp)) add([c[0] * W, c[1] * H]);
      if (v.role === 'cv' || v.role === 'rg') for (const o of D().outputs) regionPts(o).forEach(add);
      const m = VIEW_M * Math.max(x1 - x0, y1 - y0);
      v.vb = [x0 - m, y0 - m, x1 - x0 + 2 * m, y1 - y0 + 2 * m];
    }
    const [bx, by, bw, bh] = v.vb;
    const boxW = v.stageBox.clientWidth || 600, maxH = v.maxH || clamp(window.innerHeight * 0.5, 150, 640);
    let w = boxW, h = w * bh / bw;
    if (h > maxH) { h = maxH; w = h * bw / bh; }
    v.stage.style.width = Math.floor(w) + 'px'; v.stage.style.height = Math.floor(h) + 'px';
    const f = v.frame.style;
    f.left = ((0 - bx) / bw * 100) + '%'; f.top = ((0 - by) / bh * 100) + '%';
    f.width = (W / bw * 100) + '%'; f.height = (H / bh * 100) + '%';
    v.svg.setAttribute('viewBox', v.vb.join(' '));
  }
  const unitsPerPx = (v) => v.vb[2] / (v.svg.clientWidth || v.svg.getBoundingClientRect().width || 1);
  function pathOf(pts, W, H, close) { return pts.map((p, i) => (i ? 'L' : 'M') + (p[0] * W).toFixed(2) + ' ' + (p[1] * H).toFixed(2)).join(' ') + (close ? ' Z' : ''); }
  function regionLabel(x, k, full, cls) {               // a region's name inside its top left, cut to the room before the next region
    const [rx, ry, rw, rh] = x.region;
    let room = rw;
    for (const y of D().outputs) {
      if (y === x) continue;
      const [ox, oy, , oh] = y.region;
      if (ox > rx && ox < rx + room && oy < ry + 34 * k && oy + oh > ry) room = ox - rx;
    }
    const IN = 8 * k;                                    // (clear of the corner handles, which reach about 5 px into the region)
    const per = 6.8 * k, pad = 10 * k + 2 * IN, fits = (t) => (t.length * per + pad) <= room;
    let t = full && fits(full) ? full : x.name;
    if (!fits(t)) { const n = Math.max(1, Math.floor((room - pad) / per) - 1); t = n >= t.length ? t : t.slice(0, n) + '…'; }
    if ((room - pad) / per < 2 || rh < 18 * k + 2 * IN) return [];
    const w = Math.min(room - 2 * IN, t.length * per + 10 * k);
    return [sv('rect', { x: rx + IN, y: ry + IN, width: w, height: 18 * k, class: 'pj-label-bg' }), text(rx + IN + 5 * k, ry + IN + 13 * k, k, t, cls)];
  }
  function text(x, y, k, s, cls) { const t = sv('text', { x, y, class: 'pj-svg-label' + (cls ? ' ' + cls : ''), 'font-size': 12 * k }); t.textContent = s; return t; }
  function gridLines(w, W, H) {
    const lines = [];
    for (let j = 0; j <= w.rows; j++) { const row = []; for (let i = 0; i <= w.cols; i++) row.push(w.points[j * (w.cols + 1) + i]); lines.push(pathOf(row, W, H)); }
    for (let i = 0; i <= w.cols; i++) { const col = []; for (let j = 0; j <= w.rows; j++) col.push(w.points[j * (w.cols + 1) + i]); lines.push(pathOf(col, W, H)); }
    return sv('path', { d: lines.join(' '), class: 'pj-gridline' });
  }
  function renderOverlay(v) {
    if (!v.role || !E.visible || !D() || phone()) return;
    const g = v.svg, role = v.role, k = unitsPerPx(v);
    const [W, H] = contentWH(role, v);
    const hadFocus = document.activeElement && g.contains(document.activeElement) && document.activeElement !== g ? document.activeElement.getAttribute('data-h') : null;
    const kids = [sv('rect', { x: 0, y: 0, width: W, height: H, class: 'pj-edge' })];
    const d = D(), s = curSurf(), o = curOut();
    let name = '';
    if (role === 'in') {
      if (s && srcOf(s.source)) {
        name = s.name;
        kids.push(sv('path', { d: pathOf(UNIT(), W, H, true) + ' ' + pathOf(s.crop.slice().reverse(), W, H, true), class: 'pj-shade', 'fill-rule': 'evenodd' }));
        kids.push(sv('path', { d: pathOf(s.crop, W, H, true), class: 'pj-surf is-sel', 'data-body': '1' }));
      }
    } else if (role === 'cv') {
      for (const x of d.outputs) { const [rx, ry, rw, rh] = x.region; kids.push(sv('rect', { x: rx, y: ry, width: rw, height: rh, class: 'pj-region is-faint' })); }
      for (const x of d.outputs) kids.push(...regionLabel(x, k, '', 'is-faint'));
      for (const x of surfs()) {
        if (x.id === E.surf) continue;
        kids.push(sv('path', { d: pathOf(outline(x.warp, 6), W, H, true), class: 'pj-surf' + (x.visible ? '' : ' is-hidden'), 'data-surf': x.id }));
      }
      if (s) {
        name = s.name;
        kids.push(sv('path', { d: pathOf(outline(s.warp, 12), W, H, true), class: 'pj-surf is-sel', 'data-body': '1', 'data-surf': s.id }));
        if (s.warp.kind === 'grid') kids.push(gridLines(s.warp, W, H));
        s.masks.forEach((m, j) => kids.push(sv('path', { d: pathOf(m.points, W, H, true), class: 'pj-mask-line' + (m.invert ? ' is-inv' : ''), 'data-mask': j })));
      }
    } else if (role === 'rg') {
      for (const x of surfs()) kids.push(sv('path', { d: pathOf(outline(x.warp, 6), W, H, true), class: 'pj-surf is-faint' }));
      const P = PJ(), auto = P.autoBlend ? P.autoBlend(d) || {} : {};
      for (const x of d.outputs) {
        const [rx, ry, rw, rh] = x.region, sel = x.id === E.out;
        kids.push(sv('rect', { x: rx, y: ry, width: rw, height: rh, class: 'pj-region' + (sel ? ' is-sel' : ''), 'data-region': x.id, 'data-body': sel ? '1' : null }));
        const b = auto[x.id];                              // the automatic blends: the overlaps, shaded
        if (b) {
          const sx = rw / x.width, sy = rh / x.height;
          if (b.left) kids.push(sv('rect', { x: rx, y: ry, width: b.left * sx, height: rh, class: 'pj-overlap' }));
          if (b.right) kids.push(sv('rect', { x: rx + rw - b.right * sx, y: ry, width: b.right * sx, height: rh, class: 'pj-overlap' }));
          if (b.top) kids.push(sv('rect', { x: rx, y: ry, width: rw, height: b.top * sy, class: 'pj-overlap' }));
          if (b.bottom) kids.push(sv('rect', { x: rx, y: ry + rh - b.bottom * sy, width: rw, height: b.bottom * sy, class: 'pj-overlap' }));
        }
      }
      for (const x of d.outputs) kids.push(...regionLabel(x, k, x.name + ' · ' + fmt(x.region[2]) + ' × ' + fmt(x.region[3]), x.id === E.out ? 'is-sel' : ''));
      if (o) name = o.name;
    } else if (role === 'ov' && o) {
      name = o.name;
      kids.push(sv('path', { d: pathOf(outline(o.warp, 12), W, H, true), class: 'pj-surf is-sel' }));
      if (o.warp.kind === 'grid') kids.push(gridLines(o.warp, W, H));
      o.masks.forEach((m, j) => kids.push(sv('path', { d: pathOf(m.points, W, H, true), class: 'pj-mask-line' + (m.invert ? ' is-inv' : ''), 'data-mask': j })));
      const bw = blendNow(o);
      for (const e of EDGES) {
        const b = bw[e] || 0; if (b <= 0) continue;
        const pts = [];
        for (let i = 0; i <= 16; i++) { const t = i / 16; pts.push(warpAt(o.warp, ...(e === 'left' ? [b / W, t] : e === 'right' ? [1 - b / W, t] : e === 'top' ? [t, b / H] : [t, 1 - b / H]))); }
        kids.push(sv('path', { d: pathOf(pts, W, H), class: 'pj-blendline' }));
      }
    }
    // handles (blend handles last: on top)
    const hs = handles(role).sort((a, b) => (a.cls === 'pj-h-blend') - (b.cls === 'pj-h-blend'));
    for (const h of hs) {
      const z = HANDLE_PX * k * (h.small ? 0.8 : 1);
      const r = sv('rect', { x: h.p[0] - z / 2, y: h.p[1] - z / 2, width: z, height: z, class: 'pj-h ' + h.cls, 'data-h': h.key, tabindex: '-1', role: 'button' });
      if (!E.drag) r.setAttribute('aria-label', handleLabel(h, role, W, H, name));   // (a drag sets them when it ends)
      if (E.focus && E.focus.role === role && E.focus.key === h.key) r.classList.add('is-focus');
      kids.push(r);
    }
    if (E.drag && E.drag.v === v) {
      if (E.drag.gx != null) kids.push(sv('line', { x1: E.drag.gx, x2: E.drag.gx, y1: v.vb[1], y2: v.vb[1] + v.vb[3], class: 'pj-guide' }));
      if (E.drag.gy != null) kids.push(sv('line', { y1: E.drag.gy, y2: E.drag.gy, x1: v.vb[0], x2: v.vb[0] + v.vb[2], class: 'pj-guide' }));
    }
    g.replaceChildren(...kids);
    if (hadFocus) { const n = g.querySelector('[data-h="' + CSS.escape(hadFocus) + '"]'); if (n) n.focus({ preventScroll: true }); }
  }
  function handleLabel(h, role, W, H, name) {
    const xs = role === 'in' ? fmt(h.p[0] / W * 100, 1) + ' %' : fmt(h.p[0], 1), ys = role === 'in' ? fmt(h.p[1] / H * 100, 1) + ' %' : fmt(h.p[1], 1);
    return h.key.startsWith('b:') ? h.what + ': ' + fmt(h.val, 0) + ' px' : T('h_of', { what: h.what, name, x: xs, y: ys });
  }
  function fastOverlay(v, key) {                        // a handle drag: move that handle and redraw only the paths it changes
    const g = v.svg, t = key[0], r = g.querySelector('[data-h="' + CSS.escape(key) + '"]'), h = handleAt(v.role, key);
    if (!r || !h || !'ckgm'.includes(t)) return false;
    const obj = v.role === 'ov' ? curOut() : curSurf();
    if (!obj) return false;
    if (v.role === 'ov' && t !== 'm' && EDGES.some((e) => (blendNow(obj)[e] || 0) > 0)) return false;   // (the blend lines follow the warp)
    const [W, H] = contentWH(v.role, v), z = +r.getAttribute('width');
    r.setAttribute('x', h.p[0] - z / 2); r.setAttribute('y', h.p[1] - z / 2);
    const set = (sel, d) => { const n = g.querySelector(sel); if (n) n.setAttribute('d', d); };
    if (t === 'k') {
      set('.pj-surf.is-sel', pathOf(obj.crop, W, H, true));
      set('.pj-shade', pathOf(UNIT(), W, H, true) + ' ' + pathOf(obj.crop.slice().reverse(), W, H, true));
    } else if (t === 'm') {
      const j = +key.split(':')[1];
      if (obj.masks[j]) set('[data-mask="' + j + '"]', pathOf(obj.masks[j].points, W, H, true));
    } else {
      set('.pj-surf.is-sel', pathOf(outline(obj.warp, 12), W, H, true));
      if (obj.warp.kind === 'grid') { const n = g.querySelector('.pj-gridline'); if (n) n.replaceWith(gridLines(obj.warp, W, H)); }
    }
    for (const n of g.querySelectorAll('.pj-guide')) n.remove();
    const d = E.drag;
    if (d && d.gx != null) g.appendChild(sv('line', { x1: d.gx, x2: d.gx, y1: v.vb[1], y2: v.vb[1] + v.vb[3], class: 'pj-guide' }));
    if (d && d.gy != null) g.appendChild(sv('line', { y1: d.gy, y2: d.gy, x1: v.vb[0], x2: v.vb[0] + v.vb[2], class: 'pj-guide' }));
    return true;
  }
  function renderOverlays() { for (const v of Object.values(V)) { layoutView(v); renderOverlay(v); } renderReadouts(); }
  function renderReadouts() {
    for (const v of Object.values(V)) {
      if (!v.role) continue;
      const f = E.focus && E.focus.role === v.role ? E.focus : null;
      const h = f ? handleAt(v.role, f.key) : null;
      v.readout.hidden = !h;
      if (!h) { v.readout.textContent = ''; continue; }
      const [W, H] = contentWH(v.role, v);
      v.readout.textContent = h.key.startsWith('b:') ? h.what + ': ' + fmt(h.val, 0) + ' px'
        : v.role === 'in' ? T('readout_pc', { what: h.what, x: fmt(h.p[0] / W * 100, 2), y: fmt(h.p[1] / H * 100, 2) })
          : T('readout', { what: h.what, x: fmt(h.p[0], 1), y: fmt(h.p[1], 1) });
    }
  }
  function setBig(slot) {                                // one view over the whole views column (dense grids), or both again
    E.big = slot;
    renderViews();
    const v = slot ? V[slot] : null;
    if (v) v.big.focus({ preventScroll: true });
  }
  function arrangeViews() {                             // side by side or stacked, sized from the viewport; the canvas/output view larger
    const row = R.viewsRow;
    if (!row || phone()) return;
    for (const v of [V.a, V.b]) {
      const on = E.big === v.slot;
      v.box.hidden = !!E.big && !on;
      v.big.setAttribute('aria-pressed', on ? 'true' : 'false');
      const what = v.role === 'in' ? T('v_input') : v.role === 'ov' ? T('v_output') : T('v_canvas');
      v.big.setAttribute('aria-label', T('enlarge_of', { view: what })); v.big.title = T('enlarge') + ': ' + T('enlarge_tip');
    }
    row.classList.toggle('is-big', !!E.big);
    if (E.big) {
      row.classList.remove('is-stacked'); row.style.gridTemplateColumns = '';
      V[E.big].maxH = clamp(window.innerHeight - 150, 240, 2000);
      return;
    }
    const Wt = R.views.clientWidth || 800, gap = 16;
    const asp = (v) => { const [w, h] = contentWH(v.role, v); return clamp(h / Math.max(1, w), 0.05, 4) * (1 + 2 * VIEW_M); };
    const aa = asp(V.a), ab = asp(V.b);
    const avail = clamp(window.innerHeight - 190, 220, 1600);
    const fb = clamp(aa / (aa + ab), 0.55, 0.72);                   // (equal heights when the aspects allow)
    const stA = Math.min(Wt * aa, avail * 0.38);
    const stacked = Wt < 520 || window.innerHeight >= 880;   // (one rule per window size, the same in both modes: tall windows stack)
    row.classList.toggle('is-stacked', stacked);
    row.style.gridTemplateColumns = stacked ? '' : 'minmax(0, ' + (1 - fb).toFixed(3) + 'fr) minmax(0, ' + fb.toFixed(3) + 'fr)';
    V.a.maxH = stacked ? avail * 0.38 : avail * 0.85;
    V.b.maxH = stacked ? Math.max(160, avail - stA - 70) : avail * 0.85;
  }
  function renderViews() {
    if (!R.main || !E.visible || !D()) return;
    const roles = rolesOf(E.mode), s = curSurf(), o = curOut(), x = s ? srcOf(s.source) : null;
    [V.a.role, V.b.role] = roles;
    for (const v of [V.a, V.b]) ensureRenderer(v);
    arrangeViews();
    for (const v of [V.a, V.b]) {
      let title = '', note = '', label = '';
      const [cw, ch] = canvasWH();
      if (v.role === 'in') {
        title = x ? T('v_input_of', { name: x.name }) : T('v_input');
        note = !s ? T('no_surface_sel') : !x ? T('no_feed') : x.kind === 'camera' ? T('cam_note') : x.kind === 'media' && !mediaOf(x.media) && Array.isArray(E.media) ? missingText(x) : '';
        label = s ? T('lbl_input', { name: s.name }) : T('no_surface_sel');
      } else if (v.role === 'cv') { title = T('v_canvas_size', { w: fmt(cw), h: fmt(ch) }); label = T('lbl_canvas'); }
      else if (v.role === 'rg') { title = T('v_canvas_size', { w: fmt(cw), h: fmt(ch) }); label = T('lbl_regions'); }
      else { title = o ? T('v_output_of', { name: o.name, w: fmt(o.width), h: fmt(o.height) }) : T('v_output'); note = o ? '' : T('no_proj_sel'); label = o ? T('lbl_output', { name: o.name }) : T('no_proj_sel'); }
      v.title.textContent = title;
      v.note.textContent = note; v.note.hidden = !note;
      v.svg.setAttribute('aria-label', label);
      v.stage.classList.toggle('is-off', (v.role === 'in' && !x) || (v.role === 'ov' && !o));
      layoutView(v);
      renderOverlay(v);
    }
    R.keys.textContent = T('keys');
    renderReadouts();
  }

  // ---------------------------------------------------------------- pointer, keys, drop
  function toLocal(v, e) {
    const pt = v.svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    const m = v.svg.getScreenCTM();
    if (!m) return [0, 0];
    const q = pt.matrixTransform(m.inverse());
    return [q.x, q.y];
  }
  function surfaceAt(p) {                                // the top surface under a canvas point (the selected one first)
    const [W, H] = canvasWH(), u = p[0] / W, w = p[1] / H;
    const s = curSurf();
    if (s && inPoly(outline(s.warp, 8), u, w)) return s;
    return surfs().filter((x) => inPoly(outline(x.warp, 8), u, w)).pop() || null;
  }
  function regionAt(p) {
    const o = curOut(), hit = (x) => p[0] >= x.region[0] && p[0] <= x.region[0] + x.region[2] && p[1] >= x.region[1] && p[1] <= x.region[1] + x.region[3];
    if (o && hit(o)) return o;
    return D().outputs.filter(hit).pop() || null;
  }
  function focusHandle(v, key) {
    E.focus = key ? { role: v.role, key } : null;
    const n = key ? v.svg.querySelector('[data-h="' + CSS.escape(key) + '"]') : null;
    for (const x of v.svg.querySelectorAll('.pj-h.is-focus')) x.classList.remove('is-focus');
    if (n) { n.classList.add('is-focus'); n.focus({ preventScroll: true }); } else v.svg.focus({ preventScroll: true });
    renderReadouts(); renderHandleFields();
  }
  function wireView(v) {
    v.svg.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !D() || !v.role) return;
      const p = toLocal(v, e);
      const hk = e.target.getAttribute && e.target.getAttribute('data-h');
      let body = false;
      if (!hk) {
        if (v.role === 'cv') {
          const hit = surfaceAt(p);
          if (!hit) return;
          if (hit.id !== E.surf) selectSurface(hit.id);
          body = true;
        } else if (v.role === 'rg') {
          const hit = regionAt(p);
          if (!hit) return;
          if (hit.id !== E.out) selectOutput(hit.id);
          body = true;
        } else if (v.role === 'in') {
          const s = curSurf();
          if (!s || !srcOf(s.source) || !inPoly(s.crop.map((c) => { const [W, H] = contentWH('in', v); return [c[0] * W, c[1] * H]; }), p[0], p[1])) return;
          body = true;
        } else return;
      }
      e.preventDefault();
      v.svg.setPointerCapture(e.pointerId);
      const s = curSurf(), o = curOut();
      E.drag = { v, role: v.role, key: hk || 'body', p0: p, before: JSON.stringify(D()), moved: false, pointer: e.pointerId,
        orig: hk ? (hGet(v.role, hk) || [0, 0]).slice() : null,
        start: { crop: s ? copy(s.crop) : null, warp: s ? copy(s.warp) : null, masks: s ? copy(s.masks) : [], region: o ? o.region.slice() : null },
        body: body ? bodyOf(v.role) : null, t: snapTargets(v.role), gx: null, gy: null };
      focusHandle(v, hk || null);
    });
    v.svg.addEventListener('pointermove', (e) => {
      const g = E.drag;
      if (!g || g.v !== v || g.pointer !== e.pointerId) return;
      const p = toLocal(v, e);
      let dx = p[0] - g.p0[0], dy = p[1] - g.p0[1];
      const k = unitsPerPx(v);
      if (!g.moved && Math.hypot(dx, dy) < 2 * k) return;
      g.moved = true;
      const thr = E.snap && !e.altKey ? SNAP_PX * k : 0;
      if (g.key === 'body') {
        const r = thr && g.body ? snapSet(g.t, g.body.all, dx, dy, thr) : { dx, dy, gx: null, gy: null };
        g.gx = r.gx; g.gy = r.gy;
        moveBody(v.role, g, r.dx, r.dy);
      } else {
        let q = [g.orig[0] + dx, g.orig[1] + dy];
        g.gx = g.gy = null;
        if (thr && !g.key.startsWith('b:') && !g.key.startsWith('m:')) { const r = snapPoint(g.t, q, thr); q = r.p; g.gx = r.gx; g.gy = r.gy; }
        hSet(v.role, g.key, q);
      }
      liveEdit();
    });
    const up = (e) => {
      const g = E.drag;
      if (!g || g.v !== v || (e && g.pointer !== e.pointerId)) return;
      E.drag = null;
      if (g.moved && JSON.stringify(D()) !== g.before) {
        E.undo.push(g.before); if (E.undo.length > UNDO_MAX) E.undo.shift(); E.redo = []; E.lastTag = '';
        changed({ keepFocus: true });
      } else renderOverlays();
    };
    v.svg.addEventListener('pointerup', up);
    v.svg.addEventListener('pointercancel', up);
    v.svg.addEventListener('lostpointercapture', up);
    v.svg.addEventListener('keydown', (e) => onKey(v, e));
    v.svg.addEventListener('focus', (e) => {
      const key = e.target.getAttribute && e.target.getAttribute('data-h');
      if (key && !(E.focus && E.focus.role === v.role && E.focus.key === key)) { E.focus = { role: v.role, key }; renderReadouts(); renderHandleFields(); }
    }, true);
    v.svg.addEventListener('dblclick', (e) => {        // a double click on a mask's edge adds a point there
      if (v.role !== 'cv' && v.role !== 'ov') return;
      const obj = v.role === 'ov' ? curOut() : curSurf();
      if (!obj) return;
      const [W, H] = contentWH(v.role, v), p = toLocal(v, e);
      let best = null;
      obj.masks.forEach((m, j) => m.points.forEach((a, i) => {
        const b = m.points[(i + 1) % m.points.length];
        const dd = segDist(p, [a[0] * W, a[1] * H], [b[0] * W, b[1] * H]);
        if (!best || dd < best.d) best = { d: dd, j, i };
      }));
      if (best && best.d < 10 * unitsPerPx(v)) addMaskPoint(v.role, best.j, best.i, [p[0] / W, p[1] / H]);
    });
    // a feed dragged from the strip onto a surface
    v.svg.addEventListener('dragover', (e) => {
      if (!e.dataTransfer || ![...e.dataTransfer.types].includes('text/x-pj-feed') || (v.role !== 'cv' && v.role !== 'in')) return;
      e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
    });
    v.svg.addEventListener('drop', (e) => {
      const id = e.dataTransfer && e.dataTransfer.getData('text/x-pj-feed');
      if (!id || !srcOf(id)) return;
      e.preventDefault();
      const s = v.role === 'cv' ? surfaceAt(toLocal(v, e)) : curSurf();
      if (s) { E.surf = s.id; setFeed(s.id, id); }
    });
  }
  function segDist(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy || 1;
    const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l, 0, 1);
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  }
  function liveEdit() {                                  // a drag: send, redraw the overlays, keep the lists
    E.editN++; E.dirty = true;
    const dg = E.drag, m = curMap();                     // (what the drag changes: one surface or one projector, sent as a patch)
    if (dg && (dg.role === 'in' || dg.role === 'cv') && m && E.surf) touch('surface|' + m.id + '|' + E.surf);
    else if (dg && (dg.role === 'rg' || dg.role === 'ov') && E.out) touch('output||' + E.out);
    else E.hintAll = true;
    setupRenderers();
    queueSend();
    const g = E.drag;
    if (!(g && g.key !== 'body' && fastOverlay(g.v, g.key))) for (const v of Object.values(V)) { layoutView(v); renderOverlay(v); }
    renderReadouts(); renderHandleFields(); renderSaveState();
  }
  function onKey(v, e) {
    if (!D() || !v.role) return;
    const key = e.target.getAttribute && e.target.getAttribute('data-h');
    if (e.key === '[' || e.key === ']') {               // step through the handles (the view stays one tab stop)
      const hs = handles(v.role);
      if (!hs.length) return;
      e.preventDefault();
      const i = hs.findIndex((h) => h.key === key);
      const j = i < 0 ? (e.key === ']' ? 0 : hs.length - 1) : (i + (e.key === ']' ? 1 : -1) + hs.length) % hs.length;
      focusHandle(v, hs[j].key);
      return;
    }
    if (e.key === 'Escape' && key) { e.preventDefault(); focusHandle(v, null); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && key && key.startsWith('m:')) {
      e.preventDefault();
      const obj = v.role === 'ov' ? curOut() : curSurf();
      const [, j, i] = key.split(':').map(Number);
      const m = obj && obj.masks[j];
      if (!m) return;
      if (m.points.length <= 3) { host.toast(T('min_points')); return; }
      E.focus = { role: v.role, key: 'm:' + j + ':' + Math.max(0, i - 1) };
      edit('', () => { m.points.splice(i, 1); }, { overlayOnly: true });
      return;
    }
    const dirs = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const d = dirs[e.key];
    if (!d || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    if (key) {
      const p = hGet(v.role, key);
      if (!p) return;
      edit('key:' + v.role + key, () => hSet(v.role, key, [p[0] + d[0] * step, p[1] + d[1] * step]), { overlayOnly: true });
    } else if (v.role !== 'ov') {                       // the view itself: move the selection
      const s = curSurf(), o = curOut();
      if (v.role === 'rg' ? !o : !s) return;
      const g = { start: { crop: s ? copy(s.crop) : null, warp: s ? copy(s.warp) : null, masks: s ? copy(s.masks) : [], region: o ? o.region.slice() : null } };
      edit('key:' + v.role + 'body', () => moveBody(v.role, g, d[0] * step, d[1] * step), { overlayOnly: true });
    }
  }

  // ---------------------------------------------------------------- build
  function build() {
    const root = host.root;
    root.classList.add('pj');
    R.statusText = el('p', { class: 'hint' });
    R.retry = el('button', { type: 'button', class: 'btn btn-small', onclick: () => { E.loadErr = null; load(); } });
    R.status = el('div', { class: 'pj-status', role: 'status' }, R.statusText, R.retry);
    // the bar
    R.tabs = el('div', { class: 'seg pj-tabs', role: 'group' });
    R.addMap = el('button', { type: 'button', class: 'icon-only', onclick: addMapping }, icon('i-plus'));
    R.modeSeg = el('div', { class: 'seg pj-modeseg', role: 'group' },
      ['surfaces', 'projectors'].map((m) => el('button', { type: 'button', 'data-mode': m, onclick: () => setMode(m) })));
    R.testSel = el('select', { class: 'pj-testsel', onchange: (e) => { E.testPick = e.target.value; } });
    R.testBtn = el('button', { type: 'button', class: 'btn btn-small', onclick: () => setTest(E.testPick) });
    R.showMap = el('button', { type: 'button', class: 'btn btn-small', onclick: showMapping });
    R.undo = el('button', { type: 'button', class: 'icon-only', onclick: undo }, icon('i-undo'));
    R.redo = el('button', { type: 'button', class: 'icon-only', onclick: redo }, icon('i-redo'));
    R.saveState = el('span', { class: 'save-state pj-save', role: 'status' });
    R.bar = el('div', { class: 'pj-bar' },
      el('div', { class: 'pj-bar-l' }, el('div', { class: 'pj-maps' }, R.tabs, R.addMap), R.modeSeg),
      el('div', { class: 'pj-bar-r' },
        el('span', { class: 'pj-testpick' }, R.testSel, R.testBtn), R.showMap,
        el('span', { class: 'pj-hist' }, R.undo, R.redo), R.saveState));
    R.saveErr = el('p', { class: 'form-error pj-save-err', role: 'alert', hidden: true });
    R.testText = el('span', { class: 'pj-test-text' });
    R.testBack = el('button', { type: 'button', class: 'btn btn-primary btn-small pj-test-back', onclick: () => setTest(null) });
    R.testNote = el('div', { class: 'live-notice pj-test-note', role: 'status', hidden: true }, R.testText, R.testBack);
    R.lostNote = el('p', { class: 'banner pj-lost', role: 'status', hidden: true });
    R.intro = el('div', { class: 'pj-intro', hidden: true });
    R.phoneNote = el('p', { class: 'hint pj-phone' });
    // the views
    V.a = makeView('a'); V.b = makeView('b');
    wireView(V.a); wireView(V.b);
    R.keys = el('p', { class: 'hint pj-keys' });
    R.viewsRow = el('div', { class: 'pj-views-row' }, V.a.box, V.b.box);
    R.views = el('div', { class: 'pj-views' }, R.viewsRow, R.keys);
    R.left = el('section', { class: 'pj-left' });
    R.insp = el('section', { class: 'pj-insp' });
    R.scenes = el('section', { class: 'pj-scenes' });
    R.feeds = el('section', { class: 'pj-feeds' });
    R.side = el('div', { class: 'pj-side' }, R.left, R.insp);
    R.work = el('div', { class: 'pj-work' }, R.side, R.views, R.feeds, R.scenes);
    R.file = el('input', { type: 'file', accept: 'video/*,image/*', hidden: true, onchange: (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; const x = R.file._for; R.file._for = null; if (f) upload(f, x); } });
    R.main = el('div', { class: 'pj-main', hidden: true }, R.bar, R.saveErr, R.testNote, R.lostNote, R.intro, R.phoneNote, R.work, R.file);
    root.replaceChildren(R.status, R.main);
    if (window.ResizeObserver) { R.ro = new ResizeObserver(() => { if (E.visible && D()) renderOverlays(); }); R.ro.observe(R.views); }
    window.addEventListener('resize', () => { if (E.visible && D()) { if (phone()) dropRenderers(); renderViews(); } });
    root.addEventListener('keydown', (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); } else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); redo(); }
    });
  }

  // ---------------------------------------------------------------- render
  function render(opts) {
    opts = opts || {};
    if (!R.main || !E.visible) return;
    const remote = host.remote && host.remote();
    const d = D();
    const status = remote ? T('remote') : E.old ? T('too_old') : E.loadErr ? (E.offline ? T('offline') : T('load_err', { msg: E.loadErr })) : (E.loading && !d) ? T('loading') : '';
    R.status.hidden = !status;
    R.statusText.textContent = status;
    R.statusText.classList.toggle('form-error', !!E.loadErr && !remote);
    R.retry.hidden = !(E.loadErr && !remote);
    R.retry.textContent = T('retry');
    const show = !!d && !remote && !E.old;
    R.main.hidden = !show;
    R.main.dataset.mode = E.mode;
    if (!show) { dropRenderers(); return; }
    renderChecklist(d);
    R.phoneNote.textContent = T('phone');
    renderBar();
    renderLeft();
    if (!opts.keepInsp) renderInsp(); else renderHandleFields();
    renderStretch();
    renderScenes();
    renderFeeds();
    renderViews();
    renderLiveBits();
  }
  function renderBar() {
    const d = D();
    R.tabs.setAttribute('aria-label', T('mappings'));
    R.tabs.replaceChildren(...d.mappings.map((m) => el('button', { type: 'button', 'aria-pressed': m.id === d.active ? 'true' : 'false', title: m.name, onclick: () => selectMapping(m.id) }, m.name)));
    R.tabs.hidden = !d.mappings.length;
    const fullM = d.mappings.length >= LIM.mappings;
    R.addMap.setAttribute('aria-label', T('add_mapping')); R.addMap.title = fullM ? T('max_mappings') : T('add_mapping');
    R.addMap.className = d.mappings.length ? 'icon-only' : 'btn btn-small';           // (no mapping yet: say what + does)
    R.addMap.replaceChildren(icon('i-plus'), ...(d.mappings.length ? [] : [' ', T('add_mapping')]));
    R.addMap.setAttribute('aria-disabled', fullM ? 'true' : 'false');
    R.modeSeg.setAttribute('aria-label', T('mode'));
    for (const b of R.modeSeg.children) { b.textContent = T('m_' + b.dataset.mode); b.setAttribute('aria-pressed', E.mode === b.dataset.mode ? 'true' : 'false'); }
    R.testSel.setAttribute('aria-label', T('test_pick'));
    R.testSel.replaceChildren(...PATTERNS.map((p) => el('option', { value: p, text: T('pat_' + p) })));
    R.testSel.value = E.testPick;
    const noOut = !d.outputs.length;
    R.testBtn.textContent = T('test_btn');
    R.testBtn.setAttribute('aria-disabled', noOut ? 'true' : 'false'); R.testBtn.title = noOut ? T('need_projector') : '';
    R.showMap.textContent = T('show_mapping');
    const noMap = !curMap() || noOut;
    R.showMap.setAttribute('aria-disabled', noMap ? 'true' : 'false'); R.showMap.title = noOut ? T('need_projector') : T('show_mapping_tip');
    R.undo.setAttribute('aria-label', T('undo')); R.undo.title = T('undo') + ' (Ctrl+Z)'; R.undo.setAttribute('aria-disabled', E.undo.length ? 'false' : 'true');
    R.redo.setAttribute('aria-label', T('redo')); R.redo.title = T('redo') + ' (Ctrl+Y)'; R.redo.setAttribute('aria-disabled', E.redo.length ? 'false' : 'true');
    R.testBack.textContent = T('back_content');
    renderSaveState();
  }
  function renderChecklist(d) {                          // until the first scene: what is set up, and the next step
    const anySurf = d.mappings.some((m) => m.surfaces.length);
    const items = [['feeds', d.sources.length > 0], ['projectors', d.outputs.length > 0], ['surfaces', anySurf], ['scenes', d.scenes.length > 0]];
    R.intro.hidden = d.scenes.length > 0;
    if (!R.intro.hidden) {
      const next = items.find(([, ok]) => !ok);
      fill(R.intro,
        el('span', { class: 'mini-title pj-chk-title', text: T('chk_title') }),
        el('ul', { class: 'pj-chk' }, items.map(([k, ok]) => el('li', { class: ok ? 'is-done' : '', 'aria-label': T(ok ? 'chk_done' : 'chk_todo', { item: T('chk_' + k) }) },
          ok ? icon('i-check') : el('span', { class: 'pj-chk-box', 'aria-hidden': 'true' }), el('span', { 'aria-hidden': 'true', text: T('chk_' + k) })))),
        next ? el('span', { class: 'hint pj-chk-next', text: T('chk_next_' + next[0]) }) : null);
    }
  }
  function renderSaveState() {
    if (!R.saveState) return;
    const busy = !!E.inflight || !!E.sendTimer;
    R.saveState.textContent = E.saveErr ? (E.saveOffline ? T('save_offline') : T('unsaved')) : E.dirty ? (busy ? T('saving') : T('unsaved')) : T('saved');
    R.saveState.classList.toggle('is-dirty', !!E.saveErr || (E.dirty && !busy));
    R.saveErr.hidden = !E.saveErr;
    R.saveErr.textContent = E.saveErr ? T('save_err', { msg: E.saveErr }) : '';
    if (R.undo) { R.undo.setAttribute('aria-disabled', E.undo.length ? 'false' : 'true'); R.redo.setAttribute('aria-disabled', E.redo.length ? 'false' : 'true'); }
  }
  function nowSource(sid) {                              // what a surface of the active mapping shows now (undefined: not showing)
    const top = topLook(E.live), m = curMap();
    if (!top || !m || top.mapping !== m.id) return undefined;
    const st = isObj(top.surfaces) ? top.surfaces[sid] : undefined;
    if (isObj(st)) return st.source == null ? null : String(st.source);
    const s = surfOf(sid);
    return s ? s.source : undefined;
  }
  function renderLiveBits() {
    if (!R.main || !E.visible || !D()) return;
    const tests = testList(E.live);
    R.testNote.hidden = !tests.length;
    if (tests.length) {
      const all = tests.find(([o]) => o === '*');
      R.testText.textContent = all && tests.length === 1 ? T('test_on_all', { p: T('pat_' + all[1]) })
        : T('test_on_some', { list: tests.map(([o, p]) => (o === '*' ? T('m_projectors') : (outOf(o) || { name: o }).name) + ' (' + T('pat_' + p) + ')').join(', ') });
    }
    const lost = D().outputs.filter((o) => E.hadWin[o.id] && !winsOf(o.id).length);
    R.lostNote.hidden = !lost.length || E.winOld;
    R.lostNote.textContent = lost.map((o) => T('lost_win', { name: o.name })).join(' ');
    for (const n of R.left.querySelectorAll('[data-now]')) {
      const src = nowSource(n.dataset.now), su = surfOf(n.dataset.now);
      n.textContent = src === undefined || (su && src === su.source) ? '' : src ? T('shows_now', { name: (srcOf(src) || { name: src }).name }) : T('shows_black');
      n.hidden = !n.textContent;
    }
    renderScenes();
  }
  // a list rebuilt under the user keeps the focus on the "same" control; never rebuilt while they type in it
  function keepFocus(box, fn) {
    const a = document.activeElement;
    const inside = a && box.contains(a);
    if (inside && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && a.type !== 'checkbox' && a.type !== 'range'))) return;
    const sel = 'button, input, select, textarea';
    const ctl = inside ? [...box.querySelectorAll(sel)].indexOf(a) : -1;
    fn();
    if (ctl >= 0) { const n = box.querySelectorAll(sel)[ctl]; if (n) n.focus({ preventScroll: true }); }
  }
  function numField(label, value, lo, hi, step, onCommit, opts) {
    opts = opts || {};
    const inp = el('input', { type: 'number', min: String(lo), max: String(hi), step: String(step), value: String(value), inputmode: 'decimal', disabled: opts.disabled });
    const err = el('span', { class: 'form-error', hidden: true });
    inp.addEventListener('change', () => {
      const v = Number(inp.value), whole = step >= 1 && Number.isInteger(step);
      if (inp.value === '' || !isFinite(v) || v < lo || v > hi || (whole && !Number.isInteger(v))) {
        err.textContent = T(whole ? 'bad_int' : 'bad_num', { a: fmt(lo, 2), b: fmt(hi, 2) }); err.hidden = false; inp.setAttribute('aria-invalid', 'true'); return;
      }
      err.hidden = true; inp.removeAttribute('aria-invalid');
      onCommit(v);
    });
    return el('label', { class: 'field' + (opts.cls ? ' ' + opts.cls : '') }, el('span', { text: label }), inp, err);
  }
  function textField(label, value, tag, onInput) {
    return el('label', { class: 'field' }, el('span', { text: label }),
      el('input', { type: 'text', maxlength: '60', value, autocomplete: 'off', oninput: (e) => onInput(e.target.value) }));
  }
  const iconBtn = (id, label, onclick, disabled, cls) => el('button', { type: 'button', class: 'icon-only icon-small' + (cls ? ' ' + cls : ''), 'aria-label': label, title: label, 'aria-disabled': disabled ? 'true' : 'false', onclick: (e) => { if (!disabled) onclick(e); } }, icon(id));

  // the left list
  function winsOf(oid) { return E.windows.filter((w) => String(w.output) === oid); }
  function renderLeft() {
    if (!R.left || !D()) return;
    keepFocus(R.left, () => (E.mode === 'projectors' ? fill(R.left, projectorsList()) : fill(R.left, surfacesList())));
  }
  function surfacesList() {
    const m = curMap(), list = surfs(), n = list.length;
    const items = list.map((s, i) => {
      const sel = s.id === E.surf, x = srcOf(s.source);
      return el('li', { class: 'pj-row' + (sel ? ' is-sel' : '') + (s.visible ? '' : ' is-hidden'), 'data-id': s.id },
        el('div', { class: 'pj-row-line' },
          el('input', { type: 'checkbox', checked: s.visible, 'aria-label': T('visible_of', { name: s.name }), onchange: (e) => edit('', () => { s.visible = e.target.checked; }) }),
          el('button', { type: 'button', class: 'pj-row-main', 'aria-pressed': sel ? 'true' : 'false', onclick: () => selectSurface(s.id) },
            el('span', { class: 'pj-row-name', text: s.name }),
            el('span', { class: 'pj-row-meta', text: x ? T('feed_of', { name: x.name }) : T('no_feed_short') }),
            el('span', { class: 'pj-row-meta pj-now', 'data-now': s.id })),
          el('span', { class: 'pj-row-btns pj-edit' },
            iconBtn('i-up', T('move_up_of', { name: s.name }), () => moveSurface(s.id, -1), i === 0),
            iconBtn('i-down', T('move_down_of', { name: s.name }), () => moveSurface(s.id, 1), i === n - 1),
            iconBtn('i-copy', T('dup_of', { name: s.name }), () => duplicateSurface(s.id), n >= LIM.surfaces))));
    });
    const full = n >= LIM.surfaces;
    return [
      m ? el('div', { class: 'pj-mapping' },
        el('h3', { class: 'sub-title', text: T('mapping') }),
        textField(T('mapping_name'), m.name, 'mname:' + m.id, (v) => edit('mname:' + m.id, () => { m.name = v; }, { keepInsp: true, keepLeft: true })),
        el('div', { class: 'pj-row-acts' },
          el('button', { type: 'button', class: 'btn btn-small btn-ghost', 'aria-disabled': D().mappings.length >= LIM.mappings ? 'true' : 'false', onclick: duplicateMapping }, icon('i-copy'), ' ', T('dup_mapping')),
          el('button', { type: 'button', class: 'btn btn-small btn-danger-ghost', onclick: deleteMapping }, icon('i-trash'), ' ', T('del_mapping')))) : null,
      el('h3', { class: 'sub-title', text: T('surfaces') }),
      n ? el('ul', { class: 'pj-list' }, items) : el('p', { class: 'hint', text: T('no_surfaces') }),
      el('button', { type: 'button', class: 'btn btn-small pj-add', 'aria-disabled': full ? 'true' : 'false', title: full ? T('max_surfaces') : null, onclick: addSurface }, icon('i-plus'), ' ', T('add_surface')),
    ];
  }
  function kioskPos(o) {                                // the display a window of this projector last reported (left, top), or null
    const w = winsOf(o.id).find((x) => fin(x.left) && fin(x.top));
    if (w) E.kioskPos[o.id] = [Math.round(w.left), Math.round(w.top)];
    return E.kioskPos[o.id] || null;
  }
  function kioskCmd(o) {                                // its own profile (a second Edge, not a tab of the first) at its own position
    const url = location.origin + '/output.html?project=' + encodeURIComponent(E.pid) + '&output=' + encodeURIComponent(o.id);
    const pos = kioskPos(o) || [0, 0], dir = String(o.id).replace(/[^A-Za-z0-9_-]/g, '_');
    // (start "": cmd finds msedge through the App Paths registry, which PATH doesn't list, and expands %LOCALAPPDATA%)
    return 'start "" msedge --kiosk "' + url + '" --edge-kiosk-type=fullscreen --user-data-dir="%LOCALAPPDATA%\\Lightshaders\\kiosk-' + dir + '"'
      + ' --autoplay-policy=no-user-gesture-required --window-position=' + pos[0] + ',' + pos[1];
  }
  function projectorsList() {
    const d = D();
    const items = d.outputs.map((o) => {
      const sel = o.id === E.out, ws = winsOf(o.id);
      const warn = ws.filter((w) => fin(w.width) && fin(w.height) && (w.width !== o.width || w.height !== o.height))
        .map((w) => el('p', { class: 'form-error pj-win-err', text: T('win_size', { ww: w.width, wh: w.height, w: o.width, h: o.height }) }));
      const lost = E.hadWin[o.id] && !ws.length && !E.winOld;
      const winLines = ws.map((w) => {
        const off = fin(w.offset_ms) ? (w.offset_ms >= 0 ? '+' : '−') + fmt(Math.abs(w.offset_ms), 1) + ' ms' : '—';
        const errs = (Array.isArray(w.errors) ? w.errors : []).map((x) => (typeof x === 'string' ? x : isObj(x) ? String(x.text || x.state || '') : '')).filter(Boolean).slice(0, 4);
        return el('li', { class: 'pj-win' },
          el('span', { class: 'num', text: T('win_line', { w: fin(w.width) ? w.width : '?', h: fin(w.height) ? w.height : '?', fps: fin(w.fps) ? fmt(w.fps) : '?', off }) }),
          w.screen ? el('span', { class: 'hint', text: T('win_screen', { screen: String(w.screen).slice(0, 80) }) }) : null,
          w.hidden ? el('span', { class: 'pj-warn pj-win-hid', text: T('win_hidden') }) : null,
          errs.map((x) => el('span', { class: 'form-error pj-win-err', text: x.slice(0, 200) })));
      });
      return el('li', { class: 'pj-row' + (sel ? ' is-sel' : ''), 'data-id': o.id },
        el('button', { type: 'button', class: 'pj-row-main', 'aria-pressed': sel ? 'true' : 'false', onclick: () => selectOutput(o.id) },
          el('span', { class: 'pj-row-name', text: o.name }),
          el('span', { class: 'pj-row-meta num', text: T('out_size', { w: o.width, h: o.height }) }),
          el('span', { class: 'pj-win-state' + (ws.some((w) => !w.hidden) ? ' is-on' : '') }, el('span', { class: 'pj-dot', 'aria-hidden': 'true' }),
            (ws.length === 0 ? T('windows_0') : ws.length === 1 ? T('windows_1') : T('windows_n', { n: ws.length }))
              + (ws.some((w) => w.hidden) ? ' · ' + T('windows_hidden', { n: ws.filter((w) => w.hidden).length }) : ''))),
        lost ? el('p', { class: 'form-error pj-win-err', text: T('lost_win', { name: o.name }) }) : null,
        stretchedOut(o) ? el('p', { class: 'form-error pj-win-err', text: T('stretch_short', { ra: fmt(o.region[2] / o.region[3], 2), a: fmt(o.width / o.height, 2) }) }) : null,
        warn,
        sel ? el('div', { class: 'pj-row-body' },
          winLines.length ? el('ul', { class: 'pj-wins' }, winLines) : null,
          el('div', { class: 'pj-row-acts' },
            el('button', { type: 'button', class: 'btn btn-small', 'aria-label': T('open_window_of', { name: o.name }), onclick: () => openWindow(o) }, T('open_window')),
            el('button', { type: 'button', class: 'btn btn-small btn-ghost', 'aria-label': T('kiosk_of', { name: o.name }), onclick: () => copyKiosk(o) }, icon('i-copy'), ' ', T('kiosk'))),
          R.kioskShow === o.id ? el('label', { class: 'field' }, el('span', { text: T('kiosk_manual') }), el('input', { type: 'text', readonly: true, value: kioskCmd(o), class: 'num', onfocus: (e) => e.target.select() })) : null,
          el('p', { class: 'hint pj-kiosk-hint', text: kioskPos(o) ? T('kiosk_pos_known', { pos: kioskPos(o).join(',') }) : T('kiosk_pos') })) : null);
    });
    const full = d.outputs.length >= LIM.outputs;
    return [
      el('h3', { class: 'sub-title', text: T('projectors') }),
      d.outputs.length ? el('ul', { class: 'pj-list' }, items) : el('p', { class: 'hint', text: T('no_projectors') }),
      el('button', { type: 'button', class: 'btn btn-small pj-add', 'aria-disabled': full ? 'true' : 'false', title: full ? T('max_projectors') : null, onclick: addOutput }, icon('i-plus'), ' ', T('add_projector')),
    ];
  }

  // ---------------------------------------------------------------- the inspector
  function seg(label, opts, value, onPick) {
    return el('div', { class: 'seg', role: 'group', 'aria-label': label },
      opts.map(([v, t]) => el('button', { type: 'button', 'aria-pressed': v === value ? 'true' : 'false', onclick: () => onPick(v) }, t)));
  }
  function warpSection(w, role, tagp) {               // quad/grid, columns, rows
    return el('div', { class: 'pj-edit' },
      el('div', { class: 'pj-insp-row' },
        seg(T('warp'), [['quad', T('quad')], ['grid', T('grid')]], w.kind, (k) => setWarpKind(role, k)),
        w.kind === 'grid' ? numField(T('cols'), w.cols, 1, LIM.grid, 1, (v) => setGrid(role, v, w.rows), { cls: 'pj-f-small' }) : null,
        w.kind === 'grid' ? numField(T('rows'), w.rows, 1, LIM.grid, 1, (v) => setGrid(role, w.cols, v), { cls: 'pj-f-small' }) : null),
      el('p', { class: 'hint', text: T('grid_hint') }));
  }
  function masksSection(obj, role) {
    const items = obj.masks.map((m, j) => el('li', { class: 'pj-mask' },
      el('span', { class: 'pj-row-name', text: T('mask_n', { n: j + 1 }) }),
      el('span', { class: 'pj-row-meta num', text: T('mask_pts', { n: m.points.length }) }),
      el('label', { class: 'pj-check' }, el('input', { type: 'checkbox', checked: !!m.invert, onchange: (e) => edit('', () => { m.invert = e.target.checked; }) }), el('span', { text: T('invert') })),
      el('button', { type: 'button', class: 'link-btn', 'aria-disabled': m.points.length >= LIM.maskPts ? 'true' : 'false', onclick: () => addMaskPoint(role, j, null) }, T('add_point')),
      iconBtn('i-trash', T('delete_of', { name: T('mask_n', { n: j + 1 }) }), () => edit('', () => { obj.masks.splice(j, 1); E.focus = null; }), false, 'icon-danger')));
    const full = obj.masks.length >= LIM.masks;
    return el('div', { class: 'pj-edit' },
      el('h4', { class: 'mini-title', text: T('masks') }),
      obj.masks.length ? el('ul', { class: 'pj-masks' }, items) : el('p', { class: 'hint', text: T('no_masks') }),
      el('button', { type: 'button', class: 'btn btn-small', 'aria-disabled': full ? 'true' : 'false', title: full ? T('max_masks') : null, onclick: () => addMask(role) }, icon('i-plus'), ' ', T('add_mask')),
      el('p', { class: 'hint', text: T('mask_hint') }));
  }
  function renderInsp() {
    if (!R.insp || !D()) return;
    keepFocus(R.insp, () => fill(R.insp, E.mode === 'projectors' ? projectorInsp() : surfaceInsp()));
    renderHandleFields();
  }
  function surfaceInsp() {
    const s = curSurf();
    const head = el('h3', { class: 'sub-title', text: s ? s.name : T('insp') });
    if (!s) return [head, el('p', { class: 'hint', text: T('pick_surface') })];
    const d = D();
    const op = el('input', { type: 'range', min: '0', max: '100', step: '1', value: String(Math.round(s.opacity * 100)), 'data-slider': 'compact', 'aria-label': T('opacity') });
    const opOut = el('output', { class: 'num', text: Math.round(s.opacity * 100) + ' %' });
    op.addEventListener('input', () => { opOut.textContent = op.value + ' %'; edit('op:' + s.id, () => { s.opacity = Number(op.value) / 100; }, { keepInsp: true }); });
    return [head,
      textField(T('name'), s.name, '', (v) => edit('sname:' + s.id, () => { s.name = v; }, { keepInsp: true })),
      el('label', { class: 'field' }, el('span', { text: T('feed') }),
        el('select', { onchange: (e) => setFeed(s.id, e.target.value || null) },
          el('option', { value: '', text: T('feed_none'), selected: !s.source }),
          d.sources.map((x) => el('option', { value: x.id, text: x.name, selected: x.id === s.source })))),
      el('div', { class: 'pj-insp-row' },
        el('label', { class: 'pj-check' }, el('input', { type: 'checkbox', checked: s.visible, onchange: (e) => edit('', () => { s.visible = e.target.checked; }) }), el('span', { text: T('visible') })),
        el('span', { class: 'pj-op' }, el('span', { class: 'pj-op-l', text: T('opacity') }), op, opOut)),
      el('h4', { class: 'mini-title pj-edit', text: T('warp') }),
      warpSection(s.warp, 'cv'),
      R.hf = el('div', { class: 'pj-hf pj-edit' }),
      masksSection(s, 'cv'),
      el('div', { class: 'pj-row-acts pj-insp-end' },
        el('button', { type: 'button', class: 'btn btn-small btn-ghost pj-edit', onclick: () => edit('', () => { s.warp = { kind: 'quad', corners: defaultCorners() }; E.focus = null; }) }, T('reset_warp')),
        el('button', { type: 'button', class: 'btn btn-small btn-ghost pj-edit', onclick: () => edit('', () => { s.crop = UNIT(); E.focus = null; }) }, T('reset_crop')),
        el('button', { type: 'button', class: 'btn btn-small btn-ghost', 'aria-disabled': surfs().length >= LIM.surfaces ? 'true' : 'false', onclick: () => duplicateSurface(s.id) }, icon('i-copy'), ' ', T('dup')),
        el('button', { type: 'button', class: 'btn btn-small btn-danger-ghost', onclick: () => deleteSurface(s.id) }, icon('i-trash'), ' ', T('delete'))),
    ];
  }
  function projectorInsp() {
    const d = D(), o = curOut(), [cw, ch] = canvasWH();
    const canvas = [
      el('h3', { class: 'sub-title', text: T('canvas') }),
      el('div', { class: 'field-row' },
        numField(T('c_width'), cw, 16, 65536, 1, (v) => edit('', () => { d.canvas.width = v; })),
        numField(T('c_height'), ch, 16, 65536, 1, (v) => edit('', () => { d.canvas.height = v; }))),
      el('p', { class: 'hint', text: T('canvas_hint') }),
      el('h4', { class: 'mini-title', text: T('split') }),
      el('div', { class: 'pj-insp-row' },
        numField(T('split_n'), E.splitN, 1, LIM.outputs, 1, (v) => { E.splitN = v; renderSplitSize(); }, { cls: 'pj-f-small' }),
        numField(T('split_ov'), E.splitOv, 0, 50, 0.5, (v) => { E.splitOv = v; renderSplitSize(); }, { cls: 'pj-f-small' }),
        el('button', { type: 'button', class: 'btn btn-small', onclick: splitCanvas }, T('split_go'))),
      el('p', { class: 'hint num pj-split-size', text: T('split_size', { w: splitPlan().cw, h: splitPlan().ch }) }),
      el('p', { class: 'hint', text: T('split_hint') }),
    ];
    if (!o) return canvas.concat([el('h3', { class: 'sub-title pj-insp-sep', text: T('insp') }), el('p', { class: 'hint', text: T('pick_projector') })]);
    const [rx, ry, rw, rh] = o.region;
    const bw = blendNow(o), P = PJ(), auto = P.autoBlend ? (P.autoBlend(d) || {})[o.id] || {} : {};
    const tests = testList(E.live), mine = tests.find(([id]) => id === o.id);
    return canvas.concat([
      el('h3', { class: 'sub-title pj-insp-sep', text: o.name }),
      textField(T('name'), o.name, '', (v) => edit('oname:' + o.id, () => { o.name = v; }, { keepInsp: true })),
      el('h4', { class: 'mini-title', text: T('resolution') }),
      el('div', { class: 'field-row' },
        numField(T('width'), o.width, 16, 16384, 1, (v) => edit('', () => { o.width = v; })),
        numField(T('height'), o.height, 16, 16384, 1, (v) => edit('', () => { o.height = v; }))),
      el('h4', { class: 'mini-title', text: T('region') }),
      el('div', { class: 'pj-insp-row pj-region-f' },
        numField(T('r_x'), rx, -65536, 65536, 1, (v) => edit('', () => { o.region[0] = v; }), { cls: 'pj-f-small' }),
        numField(T('r_y'), ry, -65536, 65536, 1, (v) => edit('', () => { o.region[1] = v; }), { cls: 'pj-f-small' }),
        numField(T('r_w'), rw, 16, 65536, 1, (v) => edit('', () => { o.region[2] = v; }), { cls: 'pj-f-small' }),
        numField(T('r_h'), rh, 16, 65536, 1, (v) => edit('', () => { o.region[3] = v; }), { cls: 'pj-f-small' })),
      R.stretch = el('div', { class: 'pj-stretch' }, stretchBits(o)),
      el('h4', { class: 'mini-title', text: T('blend') }),
      el('label', { class: 'pj-check' }, el('input', { type: 'checkbox', checked: o.blend.auto, onchange: (e) => edit('', () => { o.blend.auto = e.target.checked; }) }), el('span', { text: T('blend_auto') })),
      o.blend.auto ? el('p', { class: 'hint num', text: T('blend_auto_is', { l: fmt(auto.left), r: fmt(auto.right), t: fmt(auto.top), b: fmt(auto.bottom) }) }) : null,
      el('div', { class: 'pj-blend' },
        EDGES.map((e) => numField(T('b_' + e), Math.round(o.blend[e] || 0), 0, e === 'left' || e === 'right' ? o.width : o.height, 1, (v) => edit('', () => { o.blend[e] = v; }), { cls: 'pj-f-small' })),
        numField(T('gamma'), o.blend.gamma, 1, 3, 0.1, (v) => edit('', () => { o.blend.gamma = r2(v); }), { cls: 'pj-f-small' })),
      el('p', { class: 'hint', text: o.blend.auto ? T('blend_hint') : T('blend_manual_hint') }),
      el('h4', { class: 'mini-title pj-edit', text: T('out_warp') }),
      el('p', { class: 'hint pj-edit', text: T('out_warp_hint') }),
      warpSection(o.warp, 'ov'),
      R.hf = el('div', { class: 'pj-hf pj-edit' }),
      masksSection(o, 'ov'),
      el('div', { class: 'pj-row-acts pj-insp-end' },
        el('button', { type: 'button', class: 'btn btn-small btn-ghost pj-edit', onclick: () => edit('', () => { o.warp = { kind: 'quad', corners: UNIT() }; E.focus = null; }) }, T('reset_warp')),
        el('button', { type: 'button', class: 'btn btn-small', onclick: () => setTest(mine ? null : E.testPick, o.id) }, mine ? T('test_here_off') : T('test_here')),
        el('button', { type: 'button', class: 'btn btn-small btn-danger-ghost', onclick: () => deleteOutput(o) }, icon('i-trash'), ' ', T('delete'))),
    ]);
  }
  // the focused handle's position, as numbers
  function renderHandleFields() {
    const box = R.hf;
    if (!box || !box.isConnected) return;
    const a = document.activeElement;
    if (a && box.contains(a) && a.tagName === 'INPUT') return;   // (typing in it)
    const f = E.focus && rolesOf(E.mode).includes(E.focus.role) ? E.focus : null;
    const h = f ? handleAt(f.role, f.key) : null;
    if (!h || h.key.startsWith('b:')) { box.dataset.key = ''; fill(box, el('h4', { class: 'mini-title', text: T('handle') }), el('p', { class: 'hint', text: T('handle_none') })); return; }
    const v = f.role === 'in' || f.role === 'rg' ? V.a : V.b;
    const [W, H] = contentWH(f.role, v), pc = f.role === 'in';
    const lo = pc ? 0 : f.role === 'rg' ? -65536 : W_LO * Math.max(W, H), hi = pc ? 100 : f.role === 'rg' ? 65536 : W_HI * Math.max(W, H);
    const x = pc ? r2(h.p[0] / W * 100) : r2(h.p[0]), y = pc ? r2(h.p[1] / H * 100) : r2(h.p[1]);
    const ins = box.querySelectorAll('input');
    if (box.dataset.key === f.role + '|' + f.key + '|' + langOf() && ins.length === 2) { ins[0].value = String(x); ins[1].value = String(y); return; }   // (a drag: the values only)
    box.dataset.key = f.role + '|' + f.key + '|' + langOf();
    const cur = () => { const q = handleAt(f.role, f.key); return q ? (pc ? [r2(q.p[0] / W * 100), r2(q.p[1] / H * 100)] : [r2(q.p[0]), r2(q.p[1])]) : [x, y]; };
    const put = (nx, ny) => edit('', () => hSet(f.role, f.key, pc ? [nx / 100 * W, ny / 100 * H] : [nx, ny]), { overlayOnly: true });
    fill(box, el('h4', { class: 'mini-title', text: T('handle') + ': ' + h.what }),
      el('div', { class: 'pj-insp-row' },
        numField(pc ? T('h_xp') : T('h_x'), x, lo, hi, 0.1, (n) => put(n, cur()[1]), { cls: 'pj-f-small' }),
        numField(pc ? T('h_yp') : T('h_y'), y, lo, hi, 0.1, (n) => put(cur()[0], n), { cls: 'pj-f-small' })));
  }

  // ---------------------------------------------------------------- scenes
  function renderScenes() {
    if (!R.scenes || !D() || !E.visible) return;
    const d = D(), top = topLook(E.live), cur = top ? top.scene : null, n = d.scenes.length;
    const S = host.state ? host.state() : null;
    const ctx = { pid: E.pid, doc: d, live: E.live, fade: E.fade, setFade: (v) => { E.fade = v; }, toast: host.toast, announce: host.announce, onLive: setLive, calm: calmOn(S, E.pid) };
    const [, acts, hint] = liveControls(ctx);
    const rows = d.scenes.map((sc, i) => {
      const on = cur === sc.id, open = E.scene === sc.id;
      return el('li', { class: 'pj-row pj-scene' + (open ? ' is-sel' : '') },
        el('div', { class: 'pj-row-line' },
          el('button', { type: 'button', class: 'pj-scene-btn' + (on ? ' is-on' : ''), 'aria-current': on ? 'true' : null,
            'aria-label': T('recall_of', { name: sc.name }) + (on ? ' (' + T('current') + ')' : ''), onclick: () => recall(sc) },
            el('span', { class: 'pj-scene-name', text: sc.name }), el('span', { class: 'pj-scene-meta num', title: sceneMeta(d, sc), text: on ? T('current') : sceneMeta(d, sc) })),
          el('span', { class: 'pj-row-btns' },
            iconBtn('i-edit', T('edit_scene', { name: sc.name }), () => { E.scene = open ? null : sc.id; renderScenes(); }, false),
            iconBtn('i-up', T('move_up_of', { name: sc.name }), () => moveScene(sc.id, -1), i === 0, 'pj-edit'),
            iconBtn('i-down', T('move_down_of', { name: sc.name }), () => moveScene(sc.id, 1), i === n - 1, 'pj-edit'))),
        open ? sceneEditor(sc) : null);
    });
    const full = n >= LIM.scenes, noMap = !curMap() || !surfs().length;
    keepFocus(R.scenes, () => fill(R.scenes,
      el('div', { class: 'pj-head' },
        el('h3', { class: 'sub-title', text: T('scenes') }),
        el('button', { type: 'button', class: 'btn btn-small', 'aria-disabled': full || noMap ? 'true' : 'false', title: full ? T('max_scenes') : noMap ? T('pick_surface') : null, onclick: saveScene }, icon('i-plus'), ' ', T('save_scene'))),
      n ? el('ul', { class: 'pj-list pj-scene-list' }, rows) : el('p', { class: 'hint', text: T('no_scenes') }),
      acts, hint));
  }
  function sceneEditor(sc) {
    const d = D(), m = d.mappings.find((x) => x.id === sc.mapping);
    const assigns = (m ? m.surfaces : []).map((s) => {
      const has = Object.prototype.hasOwnProperty.call(sc.assign, s.id), v = has ? (sc.assign[s.id] == null ? '__black' : sc.assign[s.id]) : '';
      const setup = srcOf(s.source);
      return el('label', { class: 'field' }, el('span', { text: s.name }),
        el('select', { onchange: (e) => edit('', () => { const x = e.target.value; if (!x) delete sc.assign[s.id]; else sc.assign[s.id] = x === '__black' ? null : x; }, { keepInsp: true }) },
          el('option', { value: '', text: setup ? T('assign_setup', { name: setup.name }) : T('assign_setup_none'), selected: v === '' }),
          d.sources.map((x) => el('option', { value: x.id, text: x.name, selected: v === x.id })),
          el('option', { value: '__black', text: T('black_opt'), selected: v === '__black' })));
    });
    return el('div', { class: 'pj-row-body' },
      textField(T('name'), sc.name, '', (v) => edit('scname:' + sc.id, () => { sc.name = v; }, { keepInsp: true })),
      el('div', { class: 'pj-insp-row' }, numField(T('fade'), sc.fade, 0, 30, 0.1, (v) => edit('', () => { sc.fade = r2(v); }, { keepInsp: true }), { cls: 'pj-f-small' })),
      m && d.mappings.length > 1 ? el('p', { class: 'hint', text: T('mapping') + ': ' + m.name }) : null,
      assigns,
      el('div', { class: 'pj-row-acts' },
        el('button', { type: 'button', class: 'btn btn-small btn-ghost', onclick: () => { E.scene = null; renderScenes(); } }, T('done')),
        el('button', { type: 'button', class: 'btn btn-small btn-danger-ghost', 'aria-label': T('delete_of', { name: sc.name }), onclick: () => deleteScene(sc) }, icon('i-trash'), ' ', T('delete'))));
  }

  // ---------------------------------------------------------------- feeds
  function codecName(c) {
    const s = String(c || '').toLowerCase();
    return { h264: 'H.264', avc1: 'H.264', avc: 'H.264', hevc: 'HEVC', h265: 'HEVC', hvc1: 'HEVC', vp9: 'VP9', vp8: 'VP8', av1: 'AV1' }[s] || String(c || '').toUpperCase();
  }
  function lenText(sec) {
    sec = Math.max(0, Math.round(sec || 0));
    const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(s).padStart(2, '0');
  }
  function fileName(x) {                                 // a missing file's name: the feed's note, or an import's manifest
    if (isObj(x.file) && typeof x.file.name === 'string' && x.file.name) return x.file.name;
    try { const n = host && host.store ? host.store.get('pjFile:' + x.media) : null; if (n) return n; } catch (e) { /* none */ }
    return x.media;
  }
  const missingText = (x) => T('missing_file', { file: fileName(x) });
  function mediaDetail(m) {
    if (m.state === 'working') return T('working', { p: Math.round((m.progress || 0) * 100) });
    if (m.state === 'failed') return T('failed', { msg: m.message || '' });
    if (m.probing) return T('working', { p: Math.round((m.progress || 0) * 100) });
    if (m.original_error) return T('failed', { msg: String(m.original_error) });
    if (m.original === null) return T('leds_only');
    const o = isObj(m.original) ? m.original : null;
    if (!o) return m.w && m.h ? m.w + ' × ' + m.h : '';
    const codec = codecName(o.codec || o.ext);
    return fin(o.seconds) && o.seconds > 0 ? T('media_info', { w: o.width, h: o.height, len: lenText(o.seconds), codec }) : T('media_still', { w: o.width, h: o.height, codec });
  }
  function feedDetail(x) {
    if (x.kind === 'media') { const m = mediaOf(x.media); return m ? mediaDetail(m) : Array.isArray(E.media) ? missingText(x) : ''; }
    if (x.kind === 'camera') return x.camera ? T('k_camera') + ': ' + x.camera : T('k_camera');
    if (x.kind === 'pattern') return T('k_pattern') + ': ' + T('pat_' + x.pattern);
    return T('k_color') + ' ' + String(x.color || '').toUpperCase();
  }
  function thumb(x) {
    if (x.kind === 'media') {
      const m = mediaOf(x.media);
      return m && m.state === 'ready' ? el('img', { class: 'pj-thumb', alt: '', src: '/api/media/' + encodeURIComponent(x.media) + '/thumb', draggable: 'false' })
        : el('span', { class: 'pj-thumb is-empty' + (m ? '' : ' is-missing'), 'aria-hidden': 'true' });
    }
    if (x.kind === 'color') { const s = el('span', { class: 'pj-thumb pj-thumb-color', 'aria-hidden': 'true' }); s.style.setProperty('--pj-swatch', x.color); return s; }
    return el('span', { class: 'pj-thumb pj-thumb-' + x.kind, 'aria-hidden': 'true' });
  }
  function renderFeeds() {
    if (!R.feeds || !D() || !E.visible) return;
    const d = D(), s = curSurf(), full = d.sources.length >= LIM.sources;
    const cards = d.sources.map((x) => {
      const on = !!s && s.source === x.id, missing = x.kind === 'media' && Array.isArray(E.media) && !mediaOf(x.media);
      return el('li', { class: 'pj-feed' + (on ? ' is-on' : '') + (E.src === x.id ? ' is-edit' : '') + (missing ? ' is-missing' : '') },
        el('button', { type: 'button', class: 'pj-feed-main', draggable: 'true', 'aria-pressed': s ? (on ? 'true' : 'false') : null,
          ondragstart: (e) => { e.dataTransfer.setData('text/x-pj-feed', x.id); e.dataTransfer.effectAllowed = 'copy'; },
          onclick: () => { if (s) setFeed(s.id, x.id); else { E.src = E.src === x.id ? null : x.id; renderFeeds(); } } },
          thumb(x),
          el('span', { class: 'pj-feed-text' }, el('span', { class: 'pj-row-name', title: x.name }, el('span', { class: 'pj-ell', text: x.name })), el('span', { class: 'pj-row-meta' + (missing ? ' pj-warn' : ''), text: feedDetail(x) }))),
        iconBtn('i-edit', T('edit_feed', { name: x.name }), () => { E.src = E.src === x.id ? null : x.id; renderFeeds(); }, false));
    });
    const add = (kind, label) => el('button', { type: 'button', class: 'btn btn-small', 'aria-disabled': full ? 'true' : 'false', title: full ? T('max_feeds') : null,
      'aria-expanded': kind === 'media' ? (E.adding === 'media' ? 'true' : 'false') : null, onclick: () => (kind === 'media' ? toggleAddMedia() : addSource(kind)) }, icon('i-plus'), ' ', label);
    const up = E.upload, editing = srcOf(E.src);
    keepFocus(R.feeds, () => fill(R.feeds,
      el('div', { class: 'pj-head' },
        el('h3', { class: 'sub-title', text: T('feeds') }),
        el('div', { class: 'pj-row-acts' },
          add('media', T('add_media')), add('camera', T('add_camera')), add('pattern', T('add_pattern')), add('color', T('add_color')),
          el('button', { type: 'button', class: 'btn btn-small', 'aria-disabled': full || up ? 'true' : 'false', 'aria-label': T('upload_of'), onclick: () => { if (!full && !E.upload) { R.file._for = null; R.file.click(); } } }, icon('i-upload'), ' ', T('upload')),
          d.sources.length > 3 ? el('button', { type: 'button', class: 'link-btn pj-feeds-all', 'aria-expanded': E.feedsAll ? 'true' : 'false', onclick: () => { E.feedsAll = !E.feedsAll; renderFeeds(); } }, E.feedsAll ? T('feeds_row') : T('feeds_all')) : null)),
      E.adding === 'media' ? addMediaPanel() : null,
      up ? el('p', { class: 'hint pj-upload', role: 'status', text: T('uploading', { name: up.name, p: Math.round(up.p * 100) }) }) : null,
      E.mediaWhy ? el('p', { class: 'hint', text: E.mediaWhy }) : null,
      d.sources.length ? el('p', { class: 'hint pj-feed-hint', text: s ? T('feed_hint_sel', { name: s.name }) : T('feed_hint') }) : null,
      d.sources.length ? el('ul', { class: 'pj-feed-list' + (E.feedsAll ? '' : ' is-row') }, cards) : el('p', { class: 'hint', text: T('no_feeds') }),
      editing ? feedEditor(editing) : null));
  }
  function libList() { return Array.isArray(E.media) ? E.media.filter((m) => m.state !== 'failed') : []; }
  function addMediaPanel() {
    const list = libList();
    if (!list.length) return el('div', { class: 'pj-add-media' }, el('p', { class: 'hint', text: E.mediaWhy || T('lib_none') }));
    if (!list.some((m) => m.id === E.libPick)) E.libPick = list[0].id;
    return el('div', { class: 'pj-add-media' },
      el('label', { class: 'field' }, el('span', { text: T('library') }),
        el('select', { onfocus: loadMedia, onchange: (e) => { E.libPick = e.target.value; } },
          list.map((m) => el('option', { value: m.id, selected: m.id === E.libPick, text: m.name + (m.original === null ? ' · ' + T('leds_only') : '') })))),
      el('button', { type: 'button', class: 'btn btn-small btn-primary', onclick: () => { addSource('media', E.libPick); E.adding = null; renderFeeds(); } }, T('add')));
  }
  function toggleAddMedia() {
    E.adding = E.adding === 'media' ? null : 'media';
    renderFeeds();
    if (E.adding) loadMedia();                           // (uploads made elsewhere since)
  }
  function feedEditor(x) {
    const field = (label, input) => el('label', { class: 'field' }, el('span', { text: label }), input);
    const kids = [el('h4', { class: 'mini-title', text: T('edit_feed', { name: x.name }) }),
      textField(T('name'), x.name, '', (v) => edit('xname:' + x.id, () => { x.name = v; }, { keepInsp: true }))];
    if (x.kind === 'media') {
      const list = libList(), known = list.some((m) => m.id === x.media);
      kids.push(field(T('library'), el('select', { onfocus: loadMedia, onchange: (e) => changeFeed(x, () => { x.media = e.target.value; noteFile(x); }) },
        list.map((m) => el('option', { value: m.id, selected: m.id === x.media, text: m.name + (m.original === null ? ' · ' + T('leds_only') : '') })),
        !known ? el('option', { value: x.media, selected: true, text: fileName(x) + ' · ' + T('missing') }) : null)));
      if (!known && Array.isArray(E.media)) {
        kids.push(el('p', { class: 'form-error', text: missingText(x) }),
          el('button', { type: 'button', class: 'btn btn-small', 'aria-disabled': E.upload ? 'true' : 'false', onclick: () => { if (!E.upload) { R.file._for = x.id; R.file.click(); } } }, icon('i-upload'), ' ', T('missing_up', { file: fileName(x) })));
      }
      kids.push(el('label', { class: 'pj-check' }, el('input', { type: 'checkbox', checked: x.loop !== false, onchange: (e) => edit('', () => { x.loop = e.target.checked; }) }), el('span', { text: T('loop') })));
    } else if (x.kind === 'camera') {
      const dl = el('datalist', { id: 'pjCams-' + x.id });
      listCameras().then((labels) => dl.replaceChildren(...labels.map((l) => el('option', { value: l }))));
      kids.push(field(T('cam_label'), el('input', { type: 'text', maxlength: '200', value: x.camera || '', list: 'pjCams-' + x.id, autocomplete: 'off',
        oninput: (e) => changeFeed(x, () => { x.camera = e.target.value; }, 'xcam:' + x.id) })), dl, el('p', { class: 'hint', text: T('cam_hint') }));
    } else if (x.kind === 'pattern') {
      kids.push(field(T('pattern'), el('select', { onchange: (e) => changeFeed(x, () => { x.pattern = e.target.value; }) },
        PATTERNS.map((p) => el('option', { value: p, selected: p === x.pattern, text: T('pat_' + p) })))));
    } else {
      kids.push(field(T('colour'), el('input', { type: 'color', value: x.color || '#ffffff', onchange: (e) => changeFeed(x, () => { x.color = e.target.value; }) })));   // colour-ok: the default light colour
    }
    kids.push(el('div', { class: 'pj-row-acts' },
      el('button', { type: 'button', class: 'btn btn-small btn-ghost', onclick: () => { E.src = null; renderFeeds(); } }, T('done')),
      el('button', { type: 'button', class: 'btn btn-small btn-danger-ghost', 'aria-label': T('delete_of', { name: x.name }), onclick: () => deleteSource(x.id) }, icon('i-trash'), ' ', T('delete'))));
    return el('div', { class: 'pj-feed-edit' }, kids);
  }
  async function listCameras() {
    try {
      const ds = navigator.mediaDevices && navigator.mediaDevices.enumerateDevices ? await navigator.mediaDevices.enumerateDevices() : [];
      return [...new Set(ds.filter((x) => x.kind === 'videoinput' && x.label).map((x) => x.label))];
    } catch (e) { return []; }
  }
  // the automatic name of a feed (in either language): kept in step while the user hasn't renamed it
  function autoName(x, lang) {
    const L = STR[lang] || STR.en;
    if (x.kind === 'media') { const m = mediaOf(x.media); const n = m ? String(m.name || '') : isObj(x.file) ? String(x.file.name || '') : ''; return n.replace(/\.[a-z0-9]{2,5}$/i, '').slice(0, 60); }
    if (x.kind === 'camera') return x.camera ? String(x.camera).slice(0, 60) : L.k_camera;
    if (x.kind === 'pattern') return L['pat_' + x.pattern] || '';
    return L.k_color;
  }
  const autoNames = (x) => ['en', 'sv'].map((l) => autoName(x, l)).filter(Boolean);
  function uniqueName(list, base, self) {
    const names = new Set(list.filter((y) => y !== self).map((y) => String(y.name || '').toLowerCase()));
    let nm = String(base || '').slice(0, 60), n = 2;
    while (names.has(nm.toLowerCase())) nm = base.slice(0, 55) + ' ' + n++;
    return nm;
  }
  function changeFeed(x, fn, tag) {
    const cur = String(x.name || '').toLowerCase().replace(/ \d+$/, '');
    const wasAuto = autoNames(x).some((n) => n.toLowerCase() === cur || n.toLowerCase() === String(x.name || '').toLowerCase());
    edit(tag || '', () => {
      fn();
      if (wasAuto) x.name = uniqueName(D().sources, autoName(x, langOf()) || x.name, x);
    }, { keepInsp: true });
  }
  function noteFile(x) {                                 // what a media feed's file is, kept with it (shown if it goes missing)
    const m = mediaOf(x.media), o = m && isObj(m.original) ? m.original : null;
    if (!m) return;
    x.file = { name: String(m.name || ''), width: o ? o.width : m.w || null, height: o ? o.height : m.h || null, seconds: o && fin(o.seconds) ? o.seconds : null };
  }

  // ---------------------------------------------------------------- actions
  function setMode(m) {
    if (E.mode === m) return;
    E.mode = m; E.focus = null;
    try { host.store.set('pjMode', m === 'surfaces' ? null : m); } catch (e) { /* (no store) */ }
    render();
  }
  function nextName(list, key) {
    const names = new Set(list.map((x) => String(x.name || '').toLowerCase()));
    for (let n = list.length + 1; ; n++) { const nm = T(key, { n }); if (!names.has(nm.toLowerCase())) return nm; }
  }
  function freeId(list, p) { let id; do { id = uid(p); } while (list.some((x) => x.id === id)); return id; }
  function copyName(list, name) {
    const names = new Set(list.map((x) => String(x.name || '').toLowerCase()));
    let nm = T('copy_of', { name }).slice(0, 60), n = 2;
    while (names.has(nm.toLowerCase())) nm = (T('copy_of', { name }).slice(0, 55) + ' ' + n++);
    return nm;
  }
  function selectMapping(id) {
    const d = D(); if (!d || d.active === id) return;
    edit('', () => { d.active = id; });
    E.surf = surfs()[0] ? surfs()[0].id : null; E.focus = null;
    render();
  }
  function newMapping(d) {
    const m = { id: freeId(d.mappings, 'map'), name: nextName(d.mappings, 'mapping_n'), surfaces: [] };
    d.mappings.push(m); d.active = m.id;
    return m;
  }
  function addMapping() {
    const d = D(); if (!d) return;
    if (d.mappings.length >= LIM.mappings) { host.toast(T('max_mappings'), true); return; }
    edit('', () => { newMapping(d); });
    E.surf = null; E.focus = null; E.mode = 'surfaces';
    render();
  }
  function duplicateMapping() {
    const d = D(), m = curMap(); if (!m) return;
    if (d.mappings.length >= LIM.mappings) { host.toast(T('max_mappings'), true); return; }
    const c = copy(m);
    c.id = freeId(d.mappings, 'map'); c.name = copyName(d.mappings, m.name);
    edit('', () => { d.mappings.splice(d.mappings.indexOf(m) + 1, 0, c); d.active = c.id; });
    render();
  }
  async function deleteMapping() {
    const d = D(), m = curMap(); if (!m) return;
    const n = d.scenes.filter((s) => s.mapping === m.id).length;
    const ok = await host.ask({ title: T('del_map_title', { name: m.name }), text: T('del_map_text', { n }), go: T('del_go'), danger: true });
    if (!ok) return;
    edit('', () => {
      d.mappings = d.mappings.filter((x) => x.id !== m.id);
      d.scenes = d.scenes.filter((s) => s.mapping !== m.id);
      d.active = d.mappings[0] ? d.mappings[0].id : null;
    });
    E.surf = null; pickDefaults(); render();
  }
  function selectSurface(id) {
    if (!surfOf(id)) return;
    E.surf = id; E.focus = null;
    for (const v of Object.values(V)) if (v.r && v.role === 'cv') v.r.select(id);
    render();
  }
  function selectOutput(id) {
    if (!outOf(id) || E.out === id) return;
    E.out = id; E.focus = null;
    render();
  }
  function addOutput() {
    const d = D(); if (!d) return;
    if (d.outputs.length >= LIM.outputs) { host.toast(T('max_projectors'), true); return; }
    const id = freeId(d.outputs, 'out');
    edit('', () => {
      d.outputs.push({ id, name: nextName(d.outputs, 'projector_n'), width: 1920, height: 1080, region: [0, 0, d.canvas.width, d.canvas.height],
        warp: { kind: 'quad', corners: UNIT() }, blend: { auto: true, left: 0, right: 0, top: 0, bottom: 0, gamma: 2.2 }, masks: [] });
    });
    E.out = id; E.mode = 'projectors'; E.focus = null;
    render();
  }
  async function deleteOutput(o) {
    const ok = await host.ask({ title: T('del_out_title', { name: o.name }), text: T('del_out_text'), go: T('del_go'), danger: true });
    if (!ok) return;
    edit('', (d) => { d.outputs = d.outputs.filter((x) => x.id !== o.id); });
    E.focus = null; pickDefaults(); render();
  }
  function openWindow(o) {
    const url = 'output.html?project=' + encodeURIComponent(E.pid) + '&output=' + encodeURIComponent(o.id);
    const w = window.open(url, 'lightshaders-output-' + E.pid + '-' + o.id);
    if (!w && !window.LightshadersApp) host.toast(T('popup_blocked', { url: location.origin + '/' + url }), true);
    setTimeout(loadWindows, 2500);
  }
  async function copyKiosk(o) {
    try {
      if (!navigator.clipboard || !navigator.clipboard.writeText) throw new Error('no clipboard');
      await navigator.clipboard.writeText(kioskCmd(o));
      host.toast(kioskPos(o) ? T('kiosk_done') : T('kiosk_done_pos'));
      R.kioskShow = null;
    } catch (e) { R.kioskShow = o.id; }                  // (no clipboard here: the command to select and copy)
    renderLeft();
  }
  function defaultCorners() {
    const n = surfs().length % 5, a = 0.25 + n * 0.04, b = 0.75 + n * 0.04;
    return [[a, a], [b, a], [b, b], [a, b]].map((p) => p.map(r6));
  }
  function addSurface() {
    const d = D(); if (!d) return;
    if (surfs().length >= LIM.surfaces) { host.toast(T('max_surfaces'), true); return; }
    if (!curMap() && d.mappings.length >= LIM.mappings) { host.toast(T('max_mappings'), true); return; }
    let id = null;
    edit('', () => {
      const m = curMap() || newMapping(d);
      id = freeId(m.surfaces, 'surf');
      const src = srcOf(E.src) ? E.src : (curSurf() && curSurf().source) || (d.sources[0] ? d.sources[0].id : null);
      m.surfaces.push({ id, name: nextName(m.surfaces, 'surface_n'), source: src, crop: UNIT(), warp: { kind: 'quad', corners: defaultCorners() }, masks: [], opacity: 1, visible: true });
    });
    E.mode = 'surfaces';
    selectSurface(id);
  }
  function duplicateSurface(sid) {
    const m = curMap(), s = surfOf(sid); if (!s) return;
    if (m.surfaces.length >= LIM.surfaces) { host.toast(T('max_surfaces'), true); return; }
    const c = copy(s);
    c.id = freeId(m.surfaces, 'surf'); c.name = copyName(m.surfaces, s.name);
    const off = (p) => [r6(clamp(p[0] + 0.03, W_LO, W_HI)), r6(clamp(p[1] + 0.03, W_LO, W_HI))];
    c.warp.corners = c.warp.corners.map(off);
    if (c.warp.points) c.warp.points = c.warp.points.map(off);
    c.masks.forEach((x) => { x.points = x.points.map((p) => [r6(clamp(p[0] + 0.03, 0, 1)), r6(clamp(p[1] + 0.03, 0, 1))]); });
    edit('', () => { m.surfaces.splice(m.surfaces.indexOf(s) + 1, 0, c); });
    selectSurface(c.id);
  }
  function moveSurface(sid, dir) {
    const m = curMap(); if (!m) return;
    const i = m.surfaces.findIndex((x) => x.id === sid), j = i + dir;
    if (i < 0 || j < 0 || j >= m.surfaces.length) return;
    edit('', () => { const [x] = m.surfaces.splice(i, 1); m.surfaces.splice(j, 0, x); });
  }
  async function deleteSurface(sid) {
    const m = curMap(), s = surfOf(sid); if (!s) return;
    const ok = await host.ask({ title: T('del_surf_title', { name: s.name }), text: T('del_surf_text'), go: T('del_go'), danger: true });
    if (!ok) return;
    edit('', (d) => {
      m.surfaces = m.surfaces.filter((x) => x.id !== sid);
      for (const sc of d.scenes) if (sc.mapping === m.id) delete sc.assign[sid];
    });
    E.surf = null; E.focus = null; pickDefaults(); render();
  }
  function setFeed(sid, fid) {
    const s = surfOf(sid); if (!s) return;
    edit('', () => { s.source = fid && srcOf(fid) ? fid : null; });
    const x = srcOf(fid);
    if (host.announce && x) host.announce(T('feed_set', { surface: s.name, feed: x.name }));
  }
  const objOf = (role) => (role === 'ov' ? curOut() : curSurf());
  const lim = (p) => [r6(clamp(p[0], W_LO, W_HI)), r6(clamp(p[1], W_LO, W_HI))];
  function setWarpKind(role, kind) {
    const obj = objOf(role); if (!obj || obj.warp.kind === kind) return;
    edit('', () => {
      if (kind === 'grid') {
        const P = PJ(), pts = P.gridFromQuad ? P.gridFromQuad(obj.warp.corners, 4, 4) : null;
        if (!pts) return;
        obj.warp = Object.assign({}, obj.warp, { kind: 'grid', cols: 4, rows: 4, points: pts.map(lim) });
        syncCorners(obj.warp);
      } else {
        const w = Object.assign({}, obj.warp, { kind: 'quad', corners: cornersOf(obj.warp).map((p) => p.slice()) });
        delete w.cols; delete w.rows; delete w.points;
        obj.warp = w;
      }
    });
    E.focus = null; renderOverlays(); renderHandleFields();
  }
  function setGrid(role, cols, rows) {
    const obj = objOf(role); if (!obj || obj.warp.kind !== 'grid') return;
    cols = clamp(Math.round(cols), 1, LIM.grid); rows = clamp(Math.round(rows), 1, LIM.grid);
    if (cols === obj.warp.cols && rows === obj.warp.rows) return;
    const pts = [];
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) pts.push(lim(warpAt(obj.warp, i / cols, j / rows)));
    edit('', () => { obj.warp.cols = cols; obj.warp.rows = rows; obj.warp.points = pts; syncCorners(obj.warp); });
    E.focus = null;
  }
  function addMask(role) {
    const obj = objOf(role); if (!obj) return;
    if (obj.masks.length >= LIM.masks) { host.toast(T('max_masks'), true); return; }
    const pts = [[0.35, 0.35], [0.65, 0.35], [0.65, 0.65], [0.35, 0.65]].map(([u, v]) => (role === 'ov' ? [u, v] : warpAt(obj.warp, u, v))).map((p) => [r6(clamp(p[0], 0, 1)), r6(clamp(p[1], 0, 1))]);
    edit('', () => { obj.masks.push({ points: pts, invert: false }); });
  }
  function addMaskPoint(role, j, after, at) {
    const obj = objOf(role); if (!obj || !obj.masks[j]) return;
    const m = obj.masks[j];
    if (m.points.length >= LIM.maskPts) { host.toast(T('max_points'), true); return; }
    let i = after;
    if (i == null) {                                    // the middle of the longest edge
      let bl = -1;
      m.points.forEach((a, k) => { const b = m.points[(k + 1) % m.points.length]; const l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > bl) { bl = l; i = k; } });
    }
    const a = m.points[i], b = m.points[(i + 1) % m.points.length];
    const p = at ? [r6(clamp(at[0], 0, 1)), r6(clamp(at[1], 0, 1))] : [r6((a[0] + b[0]) / 2), r6((a[1] + b[1]) / 2)];
    E.focus = { role, key: 'm:' + j + ':' + (i + 1) };
    edit('', () => { m.points.splice(i + 1, 0, p); });
  }
  function addSource(kind, media) {
    const d = D(); if (!d) return null;
    if (d.sources.length >= LIM.sources) { host.toast(T('max_feeds'), true); return null; }
    const id = freeId(d.sources, 'src');
    const x = { id, name: '', kind };
    if (kind === 'media') {
      const ready = libList().filter((m) => m.state === 'ready');
      const m = media ? (mediaOf(media) || { id: media, name: '' }) : ready.find((y) => isObj(y.original)) || ready[0];
      if (!m) { host.toast(T('lib_none')); R.file._for = null; R.file.click(); return null; }
      x.media = m.id; x.loop = true; noteFile(x);
    } else if (kind === 'camera') x.camera = '';
    else if (kind === 'pattern') x.pattern = 'grid';
    else x.color = '#ffffff';                            // colour-ok: a colour feed's default light
    x.name = uniqueName(d.sources, autoName(x, langOf()) || T('k_' + kind), x);
    const s = curSurf();
    edit('', () => { d.sources.push(x); if (s && !s.source) s.source = id; });
    if (kind === 'camera') E.src = id;                   // (its label is typed next)
    render();
    return id;
  }
  async function deleteSource(id) {
    const x = srcOf(id); if (!x) return;
    const ok = await host.ask({ title: T('del_feed_title', { name: x.name }), text: T('del_feed_text'), go: T('del_go'), danger: true });
    if (!ok) return;
    edit('', (d) => {
      d.sources = d.sources.filter((y) => y.id !== id);
      for (const m of d.mappings) for (const s of m.surfaces) if (s.source === id) s.source = null;
      for (const sc of d.scenes) for (const k of Object.keys(sc.assign)) if (sc.assign[k] === id) sc.assign[k] = null;
    });
    E.src = null; render();
  }
  function upload(file, forFeed) {
    if (file.size > MAX_UPLOAD) { host.toast(T('too_big', { n: 4 }), true); return; }
    E.upload = { p: 0, name: file.name || '' };
    renderFeeds();
    const x = new XMLHttpRequest();
    x.open('POST', '/api/media?name=' + encodeURIComponent(file.name || ''));
    x.responseType = 'json';
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.upload.onprogress = (e) => { if (e.lengthComputable && E.upload) { E.upload.p = e.loaded / e.total; const n = R.feeds.querySelector('.pj-upload'); if (n) n.textContent = T('uploading', { name: E.upload.name, p: Math.round(E.upload.p * 100) }); } };
    const fail = (msg) => { E.upload = null; host.toast(T('upload_err', { msg }), true); renderFeeds(); };
    x.onerror = () => fail(T('offline'));
    x.onload = async () => {
      const r = x.response;
      if (x.status !== 200 || !r || !r.id) { fail((r && typeof r.detail === 'string' && r.detail) || String(x.status)); return; }
      E.upload = null;
      try { host.store.set('pjFile:' + r.id, String(file.name || '').slice(0, 120)); } catch (e) { /* (no store) */ }
      await loadMedia();
      if (!mediaOf(r.id)) E.media = (E.media || []).concat([r]);
      const f = srcOf(forFeed);
      if (f) {
        if (f.media !== r.id) { changeFeed(f, () => { f.media = r.id; noteFile(f); }); host.toast(T('upload_relinked', { feed: f.name })); }
        else renderFeeds();
      } else addSource('media', r.id);
    };
    x.send(file);
  }
  function saveScene() {
    const d = D(), m = curMap();
    if (!m || !m.surfaces.length) { host.toast(T('pick_surface')); return; }
    if (d.scenes.length >= LIM.scenes) { host.toast(T('max_scenes'), true); return; }
    const sc = { id: freeId(d.scenes, 'scene'), name: nextName(d.scenes, 'scene_n'), mapping: m.id, assign: {}, fade: 2 };
    for (const s of m.surfaces) sc.assign[s.id] = s.source && srcOf(s.source) ? s.source : null;
    edit('', () => { d.scenes.push(sc); });
    host.toast(T('scene_saved', { name: sc.name }));
  }
  function moveScene(id, dir) {
    const d = D(), i = d.scenes.findIndex((x) => x.id === id), j = i + dir;
    if (i < 0 || j < 0 || j >= d.scenes.length) return;
    edit('', () => { const [x] = d.scenes.splice(i, 1); d.scenes.splice(j, 0, x); });
  }
  async function deleteScene(sc) {
    const ok = await host.ask({ title: T('del_scene_title', { name: sc.name }), text: T('del_scene_text'), go: T('del_go'), danger: true });
    if (!ok) return;
    edit('', (d) => { d.scenes = d.scenes.filter((x) => x.id !== sc.id); });
    E.scene = null; render();
  }
  async function recall(sc) {
    await flush();                                       // (the server recalls what it has: send edits first)
    try { setLive(await act(E.pid, 'scene', { scene: sc.id })); if (host.announce) host.announce(T('recalled', { name: sc.name })); }
    catch (e) { host.toast(errText(e), true); }
  }
  async function showMapping() {
    const m = curMap();
    if (!m || !D().outputs.length) { host.toast(T('need_projector')); return; }
    await flush();
    try { setLive(await act(E.pid, 'setup', { fade: E.fade })); if (host.announce) host.announce(T('shown_mapping', { name: m.name })); }
    catch (e) { host.toast(errText(e), true); }
  }
  async function setTest(pattern, output) {
    if (!E.pid) return;
    if (pattern && !D().outputs.length) { host.toast(T('need_projector')); return; }
    await flush();
    const body = { pattern };
    if (output) body.output = output;
    try {
      setLive(await act(E.pid, 'test', body));
      host.toast(pattern ? T('test_set', { p: T('pat_' + pattern) }) : T('test_off'));
      if (!pattern && !output && R.testBtn) R.testBtn.focus();
      if (E.mode === 'projectors') renderInsp();
    } catch (e) { host.toast(errText(e), true); }
  }
  function rowRegions(aspects, x0, y, h, p) {           // side by side, each h high and as wide as its aspect; each overlaps the one before by p × its width
    const out = []; let x = x0;
    for (const a of aspects) { const w = Math.max(16, Math.round(h * a)); out.push([Math.round(x), y, w, h]); x += w * (1 - p); }
    return out;
  }
  function splitPlan() {                                // the canvas that fits N projectors side by side, from the first one's resolution
    const d = D(), n = clamp(Math.round(E.splitN), 1, LIM.outputs), p = clamp(E.splitOv, 0, 50) / 100, o0 = d && d.outputs[0];
    const W = o0 ? o0.width : 1920, H = clamp(o0 ? o0.height : 1080, 16, 65536);
    const regs = rowRegions(Array.from({ length: n }, (_, i) => { const o = d && d.outputs[i]; return o ? o.width / o.height : W / H; }), 0, 0, H, p);
    return { n, W, H, regs, cw: clamp(Math.max(...regs.map((r) => r[0] + r[2])), 16, 65536), ch: H };
  }
  function renderSplitSize() {
    const n = R.insp && R.insp.querySelector('.pj-split-size'), q = splitPlan();
    if (n) n.textContent = T('split_size', { w: q.cw, h: q.ch });
  }
  function splitCanvas() {
    const d = D();
    const { n, W, H, cw, ch } = splitPlan();
    edit('', () => {
      d.canvas.width = cw; d.canvas.height = ch;
      while (d.outputs.length < n) {
        d.outputs.push({ id: freeId(d.outputs, 'out'), name: nextName(d.outputs, 'projector_n'), width: W, height: H, region: [0, 0, 1, 1],
          warp: { kind: 'quad', corners: UNIT() }, blend: { auto: true, left: 0, right: 0, top: 0, bottom: 0, gamma: 2.2 }, masks: [] });
      }
      splitPlan().regs.forEach((r, i) => { const o = d.outputs[i]; o.region = r; o.blend = Object.assign({}, o.blend, { auto: true, left: 0, right: 0, top: 0, bottom: 0 }); });
    });
    if (!outOf(E.out)) E.out = d.outputs[0].id;
    host.toast(T('split_done', { n, w: cw, h: ch }));
    render();
  }
  function stretchBits(o) {                             // the stretch warning and Fit, for the inspector (kept current while typing)
    if (!stretchedOut(o)) return [];
    const [, , rw, rh] = o.region, ra = rw / rh, a = o.width / o.height;
    return [el('p', { class: 'hint pj-warn', text: T('stretch', { rw: fmt(rw), rh: fmt(rh), ra: fmt(ra, 2), w: fmt(o.width), h: fmt(o.height), a: fmt(a, 2) }) }),
      el('button', { type: 'button', class: 'btn btn-small', onclick: fitRegions }, D().outputs.length > 1 ? T('fit_regions') : T('fit_region')),
      el('p', { class: 'hint', text: T('fit_hint') })];
  }
  function renderStretch() {                            // in place: the inspector isn't rebuilt while one of its fields has focus
    const o = curOut();
    if (!R.stretch || !R.stretch.isConnected || !o || E.mode !== 'projectors') return;
    const sig = stretchedOut(o) ? o.region.join(',') + '|' + o.width + 'x' + o.height + '|' + langOf() + '|' + D().outputs.length : '';
    if (R.stretch.dataset.sig === sig) return;
    R.stretch.dataset.sig = sig;
    keepFocus(R.stretch, () => fill(R.stretch, stretchBits(o)));
  }
  function stretchedOut(o) {
    const rw = o.region[2], rh = o.region[3];
    return rw > 0 && rh > 0 && o.width > 0 && o.height > 0 && Math.abs((rw / rh) / (o.width / o.height) - 1) > 0.01;
  }
  function fitRegions() {                               // keep the heights, fit the widths; a row keeps its overlaps, the canvas follows
    const d = D();
    if (!d.outputs.some(stretchedOut)) return;
    let rowFit = false;
    edit('', () => {
      const outs = d.outputs.slice().sort((a, b) => a.region[0] - b.region[0] || a.region[1] - b.region[1]);
      const cw0 = d.canvas.width, last = outs[outs.length - 1];
      const row = outs.length > 1 && outs.every((o) => Math.abs(o.region[1] - outs[0].region[1]) <= 1 && Math.abs(o.region[3] - outs[0].region[3]) <= 1);
      const fitW = (o) => Math.max(16, Math.round(o.region[3] * o.width / o.height));
      if (row) {
        const spanned = Math.abs(last.region[0] + last.region[2] - cw0) <= 2;
        const regs = rowRegions(outs.map((o) => o.width / o.height), outs[0].region[0], outs[0].region[1], outs[0].region[3], clamp(E.splitOv, 0, 50) / 100);
        outs.forEach((o, i) => { o.region = regs[i]; });   // (the overlap of Split: hand-made gaps would lose the blend)
        rowFit = true;
        const right = Math.max(...outs.map((o) => o.region[0] + o.region[2]));
        if (spanned || right > cw0) d.canvas.width = clamp(right, 16, 65536);
      } else {
        for (const o of outs) if (stretchedOut(o)) o.region[2] = fitW(o);
        const right = Math.max(...outs.map((o) => o.region[0] + o.region[2]));
        if (right > cw0) d.canvas.width = clamp(right, 16, 65536);
      }
    });
    host.toast(rowFit ? T('fit_done_row', { ov: fmt(clamp(E.splitOv, 0, 50), 1), w: d.canvas.width, h: d.canvas.height }) : T('fit_done', { w: d.canvas.width, h: d.canvas.height }));
  }

  // ---------------------------------------------------------------- the host's hooks
  if (window.Tips) window.Tips.add('projection', STR);      // (hover help)
  window.ProjectionEditor = {
    show(id) { E.scene = id; if (E.visible && E.loaded) renderScenes(); },      // the assistant's "Show": that scene's fields open
    init(h) {
      host = h;
      try { E.snap = host.store.get('pjSnap') !== '0'; E.mode = host.store.get('pjMode') === 'projectors' ? 'projectors' : 'surfaces'; } catch (e) { /* (no store) */ }
      build();
      const pending = () => !!D() && !!E.pid && (E.dirty || !!E.sendTimer || !!E.inflight);
      document.addEventListener('keydown', (e) => {     // Esc: the enlarged view back to two views
        if (e.key !== 'Escape' || !E.big || !E.visible || E.drag || e.defaultPrevented) return;
        const t = e.target; if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
        e.preventDefault(); setBig(null);
      });
      document.addEventListener('visibilitychange', () => {   // a hidden tab may be closed next: send now, with a normal request
        if (document.visibilityState === 'hidden' && pending() && !problem(D())) flush().catch(() => {});
      });
      window.addEventListener('beforeunload', (e) => {   // the browser asks before leaving while an edit isn't saved yet
        if (!pending()) return;
        e.preventDefault(); e.returnValue = '';
      });
      window.addEventListener('pagehide', () => {         // a reload or a closed tab with an edit not yet sent
        if (!pending() || problem(D())) return;
        const body = JSON.stringify({ projection: D() });
        if (body.length > 60000) return;                  // (keepalive bodies end at 64 KiB: visibilitychange sent it already)
        try { fetch(pidQ(), { method: 'PUT', keepalive: true, headers: { 'Content-Type': 'application/json' }, body }).catch(() => {}); } catch (e) { /* gone */ }
      });
    },
    setVisible(v) {
      const was = E.visible;
      E.visible = !!v;
      if (E.visible) {
        syncPid();
        if (!was || !E.loaded) { load(); loadMedia(); }
        render();
        loadWindows();
      } else {
        clearTimeout(E.winTimer); clearTimeout(E.mediaTimer);
        flush();
        dropRenderers();
      }
    },
    setLang() { if (E.visible) render(); },
    onState() {
      if (!host) return;
      if (syncPid() && E.visible) { load(); render(); return; }
      const S = host.state ? host.state() : null;
      const revs = S && isObj(S.projection_rev) ? S.projection_rev : {};
      if (fin(revs[E.pid])) this.onDoc({ pid: E.pid, rev: revs[E.pid] });
    },
    // the setup was saved (here, in another tab, by an import or the API): read it again unless it was this page
    onDoc(m) {
      if (!host || !isObj(m) || String(m.pid || '') !== String(E.pid || '') || !fin(m.rev)) return;
      if (m.rev === E.rev || m.rev === E.myRev) return;
      if (fin(E.rev) && m.rev < E.rev) return;            // (older than what this page has: a save our accepted patch was laid after)
      const idle = !(E.dirty || E.inflight || E.drag || E.sendTimer);
      if (idle && E.visible && E.loaded && Array.isArray(m.set) && m.base === E.rev && PJ().applySet) {   // someone's patch on ours: apply it
        const next = PJ().applySet(E.doc, m.set);
        if (next) { E.doc = next; E.rev = m.rev; E.base = takeSnap(next); E.loadedText = ''; pickDefaults(); setupRenderers(); render(); return; }
      }
      if (!E.visible || !E.loaded) { E.loaded = E.loaded && E.visible; return; }
      // editing: keep our base rev, so our next patch meets a 409 and lays our changes over theirs (resync)
      if (!idle) { E.stale = true; E.staleRev = Math.max(E.stale ? E.staleRev : -Infinity, m.rev); return; }
      load(true);
    },
    onLive(m) {
      if (!isObj(m) || String(m.pid || '') !== String(E.pid || '')) return;
      setLive(m.live);
    },
    onReconnect() {                                      // the server may have restarted: any rev goes, read everything again
      E.liveRev = -Infinity;
      for (const v of Object.values(V)) if (v.r && v.r.resetRev) { try { v.r.resetRev(); } catch (e) { /* old renderer */ } }
      if (!E.visible || !E.pid) { E.loaded = false; return; }
      if (E.dirty || E.inflight || E.drag) { E.stale = true; E.staleRev = Infinity; } else load(true);
      loadLive();
      loadMedia();
    },
    isDirty() { return !!(E.loaded && E.saveErr); },        // (edits are sent as they are made; leaving sends what waits)
    dirtyNames() { return [T('title')]; },
    save() { return flush(); },
    discard() {
      clearTimeout(E.sendTimer); E.sendTimer = 0; clearTimeout(E.saveTimer);
      E.dirty = false; E.saveErr = null; E.loaded = false; E.undo = []; E.redo = []; E.base = null;
      load(true);
    },
    saveError() { return E.saveErr || ''; },
    _debug: E,
  };

  // ================================================================ Live's Projection panel
  const LV = { visible: false, pid: null, gen: 0, doc: null, rev: null, live: null, liveRev: -Infinity, fade: 2, windows: [], hadWin: {}, winTimer: 0, winOff: false };
  function lvSync() {
    const id = liveHost.openId ? liveHost.openId() : null;
    if (id === LV.pid) return false;
    Object.assign(LV, { pid: id, doc: null, rev: null, live: null, liveRev: -Infinity, windows: [], hadWin: {}, winOff: false });
    LV.gen++;
    return true;
  }
  async function lvLoad() {
    if (!LV.pid || (liveHost.remote && liveHost.remote())) { LV.doc = null; lvRender(); return; }
    const gen = LV.gen, pid = LV.pid;
    try {
      const d = await req('GET', projQ(pid));
      if (gen !== LV.gen) return;
      LV.doc = normDoc(isObj(d) && isObj(d.projection) ? d.projection : d);
      if (isObj(d) && fin(d.rev)) LV.rev = d.rev;
    } catch (e) { if (gen === LV.gen) LV.doc = null; }
    lvRender();
    if (gen !== LV.gen || !LV.doc || !hasSetup(LV.doc)) return;
    try { const l = liveOf(await req('GET', projQ(pid) + '/live')); if (gen === LV.gen) lvSetLive(l); } catch (e) { /* (later, by /ws) */ }
    lvWindows();
  }
  function lvSetLive(l) {
    if (!isObj(l) || (fin(l.rev) && l.rev < LV.liveRev)) return;
    if (fin(l.rev)) LV.liveRev = l.rev;
    LV.live = l;
    lvRender();
  }
  async function lvWindows() {
    clearTimeout(LV.winTimer);
    if (!LV.visible || !LV.doc || !LV.doc.outputs.length || LV.winOff) return;
    const gen = LV.gen;
    try {
      const d = await req('GET', projQ(LV.pid) + '/windows');
      if (gen !== LV.gen) return;
      LV.windows = (isObj(d) && Array.isArray(d.windows) ? d.windows : []).filter(isObj);
      for (const w of LV.windows) LV.hadWin[String(w.output)] = true;
      lvRender();
    } catch (e) { if (e.status === 403 || e.status === 404 || e.status === 405) LV.winOff = true; }
    if (gen === LV.gen && LV.visible) LV.winTimer = setTimeout(lvWindows, 4000);
  }
  function lvRender() {
    const root = liveHost && liveHost.root;
    if (!root) return;
    const d = LV.doc;
    const show = LV.visible && !!d && hasSetup(d) && (d.scenes.length > 0 || d.outputs.length > 0);
    root.hidden = !show;
    if (!show) { root.replaceChildren(); return; }
    const S = liveHost.state ? liveHost.state() : null;
    const nm = liveHost.nameOf ? liveHost.nameOf(LV.pid) : null, name = nm && nm !== LV.pid ? nm : '';   // (the id is no name: the plain title until the list is in)
    const ctx = { pid: LV.pid, doc: d, live: LV.live, fade: LV.fade, setFade: (v) => { LV.fade = v; }, toast: liveHost.toast, announce: liveHost.announce,
      onLive: lvSetLive, calm: calmOn(S, LV.pid), emptyText: T('no_scenes_live') };
    const lost = d.outputs.filter((o) => LV.hadWin[o.id] && !LV.windows.some((w) => String(w.output) === o.id));
    const tests = testList(LV.live);
    keepFocus(root, () => fill(root,
      el('div', { class: 'pj-head' },
        el('h3', { class: 'sub-title', id: 'pjLiveHeading', text: name ? T('live_proj', { name }) : T('live_title') }),
        el('button', { type: 'button', class: 'link-btn', onclick: () => liveHost.go('setup', 'projection') }, T('live_open'))),
      tests.length ? el('p', { class: 'live-notice' }, T('test_on_some', { list: tests.map(([o, p]) => (o === '*' ? T('m_projectors') : (d.outputs.find((x) => x.id === o) || { name: o }).name) + ' (' + T('pat_' + p) + ')').join(', ') })) : null,
      lost.length ? el('p', { class: 'banner', role: 'status', text: lost.map((o) => T('lost_win', { name: o.name })).join(' ') }) : null,
      liveControls(ctx)));
    root.setAttribute('aria-labelledby', 'pjLiveHeading');
  }
  window.ProjectionLive = {
    init(h) { liveHost = h; },
    setVisible(v) {
      LV.visible = !!v;
      if (!liveHost) return;
      if (LV.visible) { lvSync(); lvLoad(); } else { clearTimeout(LV.winTimer); lvRender(); }
    },
    setLang() { lvRender(); },
    onState() { if (liveHost && LV.visible && lvSync()) lvLoad(); else if (liveHost && LV.visible) lvRender(); },
    onDoc(m) {
      if (!liveHost || !isObj(m) || String(m.pid || '') !== String(LV.pid || '') || m.rev === LV.rev) return;
      LV.rev = m.rev;
      if (LV.visible) lvLoad(); else LV.doc = null;
    },
    onLive(m) { if (isObj(m) && String(m.pid || '') === String(LV.pid || '')) lvSetLive(m.live); },
    onReconnect() { LV.liveRev = -Infinity; if (LV.visible) lvLoad(); },
  };
})();
