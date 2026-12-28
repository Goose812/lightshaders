/* Lightshaders – projects (phase 2): the project switcher in the sidebar and the Setup tab.

   A project is one room or venue: its devices, where their LEDs hang, its effects, its settings
   (projects.py, docs/projects.md). Two ideas the UI keeps apart:
     - the project you have OPEN: what the switcher shows and the Setup tab is about. Opening one never
       changes the lights; its 3D preview is simulated (POST /api/projects/{id}/frame).
     - the project ON THE LIGHTS: what Live, Library and Editor control. Changing it is a confirmed action
       (POST /api/projects/active); putting the office back is one click.

   Projects.init(host) once, with host = {
     lang() -> 'en'|'sv', toast(msg, isError), announce(msg), write(method, path, body) (app.js's api: applies
     the state it returns), state() -> S (S.project = the project on the lights), remote() -> bool,
     go(view), v3Strings() -> View3D strings, store {get, set} }
   Then Projects.onState() after every state, Projects.setVisible(bool) when the Setup tab shows or hides,
   Projects.setLang() after a language switch. */
(function () {
  'use strict';

  const STR = {
    en: {
      project: 'Project', projects: 'Projects', on_lights: 'On the lights', simulator: 'Simulator',
      switch_label: 'Project: {name}. Open another project', menu_label: 'Projects',
      example: 'example', new_project: 'New project…', new_demo: 'New Demo room', import: 'Import a project file…', export: 'Export to a file',
      duplicate: 'Duplicate', rename: 'Rename…', delete: 'Delete…',
      lights_other: '{name} is on the lights.', office_back: 'Put {office} back',
      lights_label: 'On the lights:', lights_open: 'Open it',
      elsewhere: 'Live, Library and Editor control the lights: {on}. {open} is only previewed in Setup.',
      elsewhere_editor: 'The editor works on the effects of the project on the lights: {on}. {open} is only open in Setup and Inputs.',
      run_open: 'Run {name} on the lights…',
      import_failed: 'That file couldn’t be opened as a project.', renamed: 'Renamed to {name}.',
      name_needed: 'Give it a name.', strips_range: 'Strips: give 1 to 8.', leds_range: 'LEDs per strip: give 1 to 2000.',
      load_failed: 'Couldn’t load this project: {msg}', retry: 'Try again',
      sim_note_on: 'Preview only: the effect you pick here doesn’t change the lights. They are playing {fx}; change that in Live or the Library.',
      fx_unknown: 'something else', offline: 'Lightshaders can’t be reached right now; the preview resumes by itself.',
      run_empty: '{name} has no devices yet, so no light will show anything.',
      run_text_other: 'Lightshaders stops running {current}. The lights of {office} keep their own built-in look until you put {office} back.',
      office_back_done: '{office} is back on the lights.',
      setup: 'Setup', setup_intro_office: 'The office’s light controllers are found and added in Settings (scan, add, identify).',
      setup_intro: 'Everything about this room: its lights and how effects look on them.',
      meta: '{devices} · {leds} LEDs · {effects}', n_devices: '{n} devices', n_device: '1 device', n_devices0: 'no devices',
      meta_fx: '{devices} · {fixtures} · {leds} LEDs · {effects}', n_fixtures: '{n} DMX fixtures', n_fixture: '1 DMX fixture', n_fixtures0: 'no DMX fixtures',
      n_effects: '{n} effects', n_effect: '1 effect', n_effects0: 'no effects of its own',
      state_on: 'On the lights', state_sim: 'Not on the lights',
      sim_note: 'This is a simulation: nothing you do here reaches the lights.',
      run: 'Run on the lights…', run_title: 'Run {name} on the lights?',
      run_text: 'The lights of {current} stop following Lightshaders until you put {current} back: meanwhile they show their own built-in look.',
      run_text_none: 'Lightshaders stops running {current}, which has no lights yet.',
      run_text_made: 'Lightshaders stops running {current}, whose lamps are made up.',
      run_virtual: '{name} only has virtual devices, so no real light will show anything.',
      run_go: 'Run on the lights', run_done: '{name} is on the lights.',
      preview: 'Simulated preview', preview_label: '3D preview of {name}', effect: 'Effect',
      own_effects: 'This project’s effects', builtin_effects: 'Built-in animations', no_preview: 'No lights to show yet: add a virtual device.',
      devices: 'Devices', virtual: 'virtual', real: 'real', strips: 'strips', strip: 'strip', no_ip: 'not found yet',
      dev_meta: '{strips} · {leds}', remove: 'Remove', remove_title: 'Remove {name}?',
      remove_text_office: 'It disappears from the office with its strips and goes dark. The office’s show is rebuilt. If the office is on the lights, its effect starts over.',
      remove_text: 'It disappears from this project with its strips, where they are drawn in Mapping and its place in groups. You can add it again, but not those.',
      no_devices: 'No devices yet. Add a virtual one to try effects without hardware.',
      add_virtual: 'Add a virtual device', add_hint: 'A light that exists only here (it sends to nothing). Place its strips in Mapping.',
      dev_name: 'Name', dev_name_ph: 'e.g. Bar tubes', dev_strips: 'Strips', dev_leds: 'LEDs per strip', add: 'Add',
      added: 'Added {name}.', office_devices: 'Open Settings',
      new_title: 'New project', new_text: 'An empty room: add virtual devices to try effects, or import a project file.',
      name: 'Name', create: 'Create', created: 'Created {name}.',
      dup_title: 'Duplicate {name}', dup_text: 'A copy with the same devices, layout, groups, effects, shows and settings.', duplicate_of: 'Duplicate {name}', dup_go: 'Duplicate',
      rename_title: 'Rename {name}', rename_go: 'Rename',
      delete_title: 'Delete {name}?', delete_text: 'Its devices, layout, groups, effects, shows, controls, outputs, sensor position and settings are deleted. Export it first to keep a copy.', export_failed: 'The project couldn’t be exported.',
      delete_go: 'Delete', deleted: 'Deleted {name}.', delete_running: 'Put another project on the lights first.',
      imported: 'Imported {name}.', imp_notes_title: 'Check the patch ({n})', imp_notes_text: 'The file leaves these open:', imp_notes_more: '… and {n} more.', imp_notes_go: 'Open Outputs › Patch', cancel: 'Cancel', close: 'Close',
      imp_media_title: 'Upload the projection’s files ({n})', imp_media_text: 'The projection uses videos and images that aren’t in this server’s media library: {files}. Upload them in Setup › Projection: feeds marked “not in this server’s media library” have an Upload button. The same file gets the same id, so it plays where it was used.', imp_media_go: 'Open Setup › Projection',
      remote: 'Projects can only be opened and changed from the same network as Lightshaders.',
      error: 'Couldn’t do that: {msg}', loading: 'Loading…',
      sections: 'Setup sections', sec_devices: 'Devices', sec_mapping: 'Mapping', sec_groups: 'Groups', sec_limits: 'Off limits', sec_projection: 'Projection', sec_assistant: 'Assistant',
      rename_dev: 'Rename', rename_of: 'Rename {name}', save_name: 'Save', name_of: 'Name of {name}',
      move_up: 'Move {name} up', move_down: 'Move {name} down', move_hint: 'Move (Alt+↑ / Alt+↓)',
      moved: '{name} is now number {n} of {total}.', fx_line_1: '1 DMX fixture is patched in Outputs.', fx_line: '{n} DMX fixtures are patched in Outputs.', fx_line_go: 'Open the Patch', fx_line_phone: 'See the Patch status', leds_edit: 'LEDs…', leds_of: 'Change the LEDs of {name}',
      leds_title: 'LEDs per strip', strip_k: 'Strip {n}', add_strip: 'Add a strip', remove_strip: 'Remove the last strip',
      leds_note: 'Drawn strips keep their shape; their LEDs spread along it again.', save_leds: 'Save LEDs',
      leds_saved: '{name} has {n} LEDs now.', renamed_dev: 'Renamed to {name}.',
      dev_err: 'Couldn’t change the device: {msg}', in_wled: 'The controller reports its own strips: change them in WLED.',
      find_title: 'Real controllers', find_hint: 'Finds WLED controllers on this network. Nothing changes until you press Add.',
      find: 'Find devices on the network', finding: 'This takes a few seconds.', finding_btn: 'Looking…', find_again: 'Look again',
      found_n: 'Found {n} controllers.', found_1: 'Found 1 controller.',
      found_0: 'No controllers found. Check that they are switched on and on the same network as this computer, then look again.',
      find_err: 'Couldn’t look for devices: {msg}', in_project: 'In this project', in_office: 'Also in {office}',
      add_found: 'Add', add_found_of: 'Add {name} to this project', added_real: 'Added {name}.',
      found_meta: '{ip} · {strips} · {leds} LEDs',
      no_devices2: 'No devices yet. Find real controllers on the network, or add a virtual one to try effects without hardware.',
      office_ro: 'The office’s WLED controllers are managed in Settings (scan, add, identify).',
      unsaved_title: 'Save your changes first?', unsaved_text: '{what} has changes that aren’t saved yet.', unsaved_both: 'Mapping and Groups have changes that aren’t saved yet.',
      unsaved_many: '{list} and {last} have changes that aren’t saved yet.',
      run_unsaved: 'Unsaved changes in {what} aren’t included: save them first to see them on the lights.',
      keep_editing: 'Keep editing', discard_go: 'Discard changes', save_go: 'Save and go on',
      unsaved_err: 'Not saved: {msg}', busy_dev: 'One moment: the last change is still being saved.',
      office: 'Our office', copy_suffix: ' (copy)', unsaved_tip: 'Unsaved changes',
      run_text_office: 'Lightshaders stops running {current} and controls the lights of {office} again.', and: 'and',
      dup_text_out: 'A copy with the same devices, layout, groups, effects, shows, outputs and settings.', leds_1: '1 LED', leds_n: '{n} LEDs',
      // Locate and "Set up a space" (phase 9)
      locate: 'Locate', locate_strip: 'Locate strip {n}', locate_k: 'Light {name} on the lights for 20 s, the rest of the project dimmed',
      locate_off: 'Locate works for the project on the lights. Run {project} on the lights first.',
      locate_on: 'Stop locating', locate_on_k: '{name} is lit on the lights now: press to stop', locate_failed: 'Not located: {msg}', locate_done: '{name} is lit on the lights for 20 seconds.',
      locate_stopped: '{name} is no longer lit.', c_fixtures: 'Add DMX fixtures…',
      check_title: 'Set up a space', check_progress: '{done} of {n} done', check_label: 'Steps to set up this space',
      c_done: 'Done', c_todo: 'To do', c_optional: 'optional',
      c_room: 'Room size', c_room_text: 'Give the room’s width, depth and height (floor to ceiling) in Mapping, in metres. The floor plan draws the walls from them.', c_room_go: 'Set the room size',
      c_dev: 'Devices', c_dev_text: 'Add the lights: WLED controllers found on the network, an Art-Net, sACN or USB DMX pixel controller, DMX fixtures (in Outputs > Patch), or a virtual device for a room that isn’t built yet.',
      c_find: 'Find WLED controllers', c_net: 'Add a pixel controller', c_virtual: 'Add a virtual device',
      c_map: 'Map every strip', c_map_text: 'Draw where each strip hangs on the floor plan. Locate lights a strip on the lights for 20 seconds, to see which strip it is and where LED 0 sits.',
      c_map_n: '{m} of {n} strips mapped', c_draw: 'Draw it', c_redraw: 'Open it', c_mapped: 'Mapped', c_unmapped: 'Not mapped', c_map_more: '{n} more in Mapping',
      c_groups: 'Groups', c_groups_text: 'Name the parts of the room that effects, shows and outputs control on their own.', c_groups_go: 'Make groups',
      c_try: 'Try an effect', c_try_text: 'Pick an effect above the simulated preview and check that it runs the way the room is laid out. Nothing reaches the lights.', c_try_go: 'Show the preview',
      c_run: 'Run it on the lights', c_run_text: 'Put the project on the real lights. While it runs, the lights of other projects get nothing from Lightshaders.', c_run_go: 'Run on the lights…',
    },
    sv: {
      project: 'Projekt', projects: 'Projekt', on_lights: 'På lamporna', simulator: 'Simulator',
      switch_label: 'Projekt: {name}. Öppna ett annat projekt', menu_label: 'Projekt',
      example: 'exempel', new_project: 'Nytt projekt…', new_demo: 'Nytt Demo room', import: 'Importera en projektfil…', export: 'Exportera till en fil',
      duplicate: 'Duplicera', rename: 'Byt namn…', delete: 'Ta bort…',
      lights_other: '{name} är på lamporna.', office_back: 'Sätt tillbaka {office}',
      lights_label: 'På lamporna:', lights_open: 'Öppna det',
      elsewhere: 'Live, Bibliotek och Editor styr lamporna: {on}. {open} förhandsvisas bara under Rummet.',
      elsewhere_editor: 'Editorn arbetar med effekterna i projektet på lamporna: {on}. {open} är bara öppet under Rummet och Ingångar.',
      run_open: 'Kör {name} på lamporna…',
      import_failed: 'Filen gick inte att öppna som projekt.', renamed: 'Bytte namn till {name}.',
      name_needed: 'Ge det ett namn.', strips_range: 'Slingor: ange 1 till 8.', leds_range: 'Lysdioder per slinga: ange 1 till 2000.',
      load_failed: 'Kunde inte ladda projektet: {msg}', retry: 'Försök igen',
      sim_note_on: 'Bara förhandsvisning: effekten du väljer här ändrar inte lamporna. De spelar {fx}; ändra det under Live eller Bibliotek.',
      fx_unknown: 'något annat', offline: 'Lightshaders går inte att nå just nu; förhandsvisningen fortsätter av sig själv.',
      run_empty: '{name} har inga enheter än, så ingen lampa kommer att visa något.',
      run_text_other: 'Lightshaders slutar köra {current}. Lamporna i {office} behåller sitt eget inbyggda läge tills du sätter tillbaka {office}.',
      office_back_done: '{office} är tillbaka på lamporna.',
      setup: 'Rummet', setup_intro_office: 'Kontorets styrenheter hittas och läggs till i Inställningar (sök, lägg till, identifiera).',
      setup_intro: 'Allt om det här rummet: dess lampor och hur effekter ser ut på dem.',
      meta: '{devices} · {leds} lysdioder · {effects}', n_devices: '{n} enheter', n_device: '1 enhet', n_devices0: 'inga enheter',
      meta_fx: '{devices} · {fixtures} · {leds} lysdioder · {effects}', n_fixtures: '{n} DMX-armaturer', n_fixture: '1 DMX-armatur', n_fixtures0: 'inga DMX-armaturer',
      n_effects: '{n} effekter', n_effect: '1 effekt', n_effects0: 'inga egna effekter',
      state_on: 'På lamporna', state_sim: 'Inte på lamporna',
      sim_note: 'Det här är en simulering: inget du gör här når lamporna.',
      run: 'Kör på lamporna…', run_title: 'Köra {name} på lamporna?',
      run_text: 'Lamporna i {current} slutar följa Lightshaders tills du sätter tillbaka {current}: under tiden visar de sitt eget inbyggda läge.',
      run_text_none: 'Lightshaders slutar köra {current}, som inte har några lampor än.',
      run_text_made: 'Lightshaders slutar köra {current}, vars lampor är påhittade.',
      run_virtual: '{name} har bara virtuella enheter, så ingen riktig lampa kommer att visa något.',
      run_go: 'Kör på lamporna', run_done: '{name} är på lamporna.',
      preview: 'Simulerad förhandsvisning', preview_label: '3D-förhandsvisning av {name}', effect: 'Effekt',
      own_effects: 'Projektets effekter', builtin_effects: 'Inbyggda animationer', no_preview: 'Inga lampor att visa än: lägg till en virtuell enhet.',
      devices: 'Enheter', virtual: 'virtuell', real: 'riktig', strips: 'slingor', strip: 'slinga', no_ip: 'inte hittad än',
      dev_meta: '{strips} · {leds}', remove: 'Ta bort', remove_title: 'Ta bort {name}?',
      remove_text_office: 'Den försvinner från kontoret med sina slingor och slocknar. Kontorets show byggs om. Om kontoret är på lamporna börjar effekten om.',
      remove_text: 'Den försvinner från projektet med sina slingor, deras placering under Placering och sin plats i grupper. Du kan lägga till den igen, men inte det.',
      no_devices: 'Inga enheter än. Lägg till en virtuell för att prova effekter utan hårdvara.',
      add_virtual: 'Lägg till en virtuell enhet', add_hint: 'En lampa som bara finns här (den skickar inget). Placera dess slingor under Placering.',
      dev_name: 'Namn', dev_name_ph: 't.ex. Bardiskens rör', dev_strips: 'Slingor', dev_leds: 'Lysdioder per slinga', add: 'Lägg till',
      added: 'La till {name}.', office_devices: 'Öppna Inställningar',
      new_title: 'Nytt projekt', new_text: 'Ett tomt rum: lägg till virtuella enheter för att prova effekter, eller importera en projektfil.',
      name: 'Namn', create: 'Skapa', created: 'Skapade {name}.',
      dup_title: 'Duplicera {name}', dup_text: 'En kopia med samma enheter, layout, grupper, effekter, shower och inställningar.', duplicate_of: 'Duplicera {name}', dup_go: 'Duplicera',
      rename_title: 'Byt namn på {name}', rename_go: 'Byt namn',
      delete_title: 'Ta bort {name}?', delete_text: 'Enheterna, layouten, grupperna, effekterna, showerna, kontrollerna, utgångarna, sensorns placering och inställningarna tas bort. Exportera först för att spara en kopia.', export_failed: 'Projektet gick inte att exportera.',
      delete_go: 'Ta bort', deleted: 'Tog bort {name}.', delete_running: 'Sätt ett annat projekt på lamporna först.',
      imported: 'Importerade {name}.', imp_notes_title: 'Kontrollera patchen ({n})', imp_notes_text: 'Filen lämnar det här öppet:', imp_notes_more: '… och {n} till.', imp_notes_go: 'Öppna Utgångar › Patch', cancel: 'Avbryt', close: 'Stäng',
      imp_media_title: 'Ladda upp projektionens filer ({n})', imp_media_text: 'Projektionen använder videor och bilder som inte finns i den här serverns mediebibliotek: {files}. Ladda upp dem i Rummet › Projektion: källor märkta ”finns inte i serverns mediebibliotek” har en uppladdningsknapp. Samma fil får samma id, så den spelas där den användes.', imp_media_go: 'Öppna Rummet › Projektion',
      remote: 'Projekt kan bara öppnas och ändras från samma nätverk som Lightshaders.',
      error: 'Det gick inte: {msg}', loading: 'Laddar…',
      sections: 'Delar av Rummet', sec_devices: 'Enheter', sec_mapping: 'Placering', sec_groups: 'Grupper', sec_limits: 'Spärrade områden', sec_projection: 'Projektion', sec_assistant: 'Assistent',
      rename_dev: 'Byt namn', rename_of: 'Byt namn på {name}', save_name: 'Spara', name_of: 'Namn på {name}',
      move_up: 'Flytta upp {name}', move_down: 'Flytta ner {name}', move_hint: 'Flytta (Alt+↑ / Alt+↓)',
      moved: '{name} är nu nummer {n} av {total}.', fx_line_1: '1 DMX-armatur är patchad under Utgångar.', fx_line: '{n} DMX-armaturer är patchade under Utgångar.', fx_line_go: 'Öppna Patch', fx_line_phone: 'Se patchens status', leds_edit: 'Lysdioder…', leds_of: 'Ändra lysdioderna för {name}',
      leds_title: 'Lysdioder per slinga', strip_k: 'Slinga {n}', add_strip: 'Lägg till en slinga', remove_strip: 'Ta bort sista slingan',
      leds_note: 'Ritade slingor behåller sin form; lysdioderna sprids ut längs den igen.', save_leds: 'Spara lysdioderna',
      leds_saved: '{name} har {n} lysdioder nu.', renamed_dev: 'Bytte namn till {name}.',
      dev_err: 'Kunde inte ändra enheten: {msg}', in_wled: 'Styrenheten anger sina egna slingor: ändra dem i WLED.',
      find_title: 'Riktiga styrenheter', find_hint: 'Letar efter WLED-styrenheter på det här nätverket. Inget ändras förrän du trycker på Lägg till.',
      find: 'Hitta enheter på nätverket', finding: 'Det tar några sekunder.', finding_btn: 'Letar…', find_again: 'Leta igen',
      found_n: 'Hittade {n} styrenheter.', found_1: 'Hittade 1 styrenhet.',
      found_0: 'Inga styrenheter hittades. Kolla att de är påslagna och på samma nätverk som den här datorn, och leta sedan igen.',
      find_err: 'Kunde inte leta efter enheter: {msg}', in_project: 'Finns i projektet', in_office: 'Finns också i {office}',
      add_found: 'Lägg till', add_found_of: 'Lägg till {name} i projektet', added_real: 'La till {name}.',
      found_meta: '{ip} · {strips} · {leds} lysdioder',
      no_devices2: 'Inga enheter än. Hitta riktiga styrenheter på nätverket, eller lägg till en virtuell för att prova effekter utan hårdvara.',
      office_ro: 'Kontorets WLED-styrenheter sköts i Inställningar (sök, lägg till, identifiera).',
      unsaved_title: 'Spara ändringarna först?', unsaved_text: '{what} har ändringar som inte är sparade än.', unsaved_both: 'Placering och Grupper har ändringar som inte är sparade än.',
      unsaved_many: '{list} och {last} har ändringar som inte är sparade än.',
      run_unsaved: 'Osparade ändringar i {what} är inte med: spara dem först för att se dem på lamporna.',
      keep_editing: 'Fortsätt ändra', discard_go: 'Släng ändringarna', save_go: 'Spara och gå vidare',
      unsaved_err: 'Inte sparat: {msg}', busy_dev: 'Ett ögonblick: den senaste ändringen sparas fortfarande.',
      office: 'Vårt kontor', copy_suffix: ' (kopia)', unsaved_tip: 'Osparade ändringar',
      run_text_office: 'Lightshaders slutar köra {current} och styr lamporna i {office} igen.', and: 'och',
      dup_text_out: 'En kopia med samma enheter, layout, grupper, effekter, shower, utgångar och inställningar.', leds_1: '1 lysdiod', leds_n: '{n} lysdioder',
      locate: 'Peka ut', locate_strip: 'Peka ut slinga {n}', locate_k: 'Tänd {name} på lamporna i 20 s, resten av projektet dämpat',
      locate_off: 'Peka ut fungerar för projektet på lamporna. Kör {project} på lamporna först.',
      locate_on: 'Sluta peka ut', locate_on_k: '{name} lyser på lamporna nu: tryck för att sluta', locate_failed: 'Inte utpekad: {msg}', locate_done: '{name} lyser på lamporna i 20 sekunder.',
      locate_stopped: '{name} lyser inte längre.', c_fixtures: 'Lägg till DMX-armaturer…',
      check_title: 'Sätt upp ett rum', check_progress: '{done} av {n} klara', check_label: 'Steg för att sätta upp rummet',
      c_done: 'Klart', c_todo: 'Kvar', c_optional: 'valfritt',
      c_room: 'Rummets storlek', c_room_text: 'Ange rummets bredd, djup och höjd (golv till tak) under Placering, i meter. Planritningen ritar väggarna efter dem.', c_room_go: 'Ange rummets storlek',
      c_dev: 'Enheter', c_dev_text: 'Lägg till lamporna: WLED-styrenheter på nätverket, en Art-Net-, sACN- eller USB-DMX-pixelstyrenhet, DMX-armaturer (i Utgångar > Patch), eller en virtuell enhet för ett rum som inte är byggt än.',
      c_find: 'Hitta WLED-styrenheter', c_net: 'Lägg till en pixelstyrenhet', c_virtual: 'Lägg till en virtuell enhet',
      c_map: 'Placera alla slingor', c_map_text: 'Rita var varje slinga hänger på planritningen. Knappen Peka ut tänder en slinga på lamporna i 20 sekunder, så att du ser vilken slinga det är och var lysdiod 0 sitter.',
      c_map_n: '{m} av {n} slingor placerade', c_draw: 'Rita den', c_redraw: 'Öppna den', c_mapped: 'Placerad', c_unmapped: 'Inte placerad', c_map_more: '{n} till under Placering',
      c_groups: 'Grupper', c_groups_text: 'Namnge de delar av rummet som effekter, shower och utgångar styr var för sig.', c_groups_go: 'Skapa grupper',
      c_try: 'Prova en effekt', c_try_text: 'Välj en effekt ovanför den simulerade förhandsvisningen och se att den går som rummet är uppbyggt. Inget når lamporna.', c_try_go: 'Visa förhandsvisningen',
      c_run: 'Kör det på lamporna', c_run_text: 'Sätt projektet på de riktiga lamporna. Medan det körs får lamporna i andra projekt inget från Lightshaders.', c_run_go: 'Kör på lamporna…',
    },
  };

  let host = null;
  // the office's own installation: there the office is the project to come back to (install.js). Elsewhere all projects are alike
  const home = () => !window.Install || window.Install.office();
  const P = {
    list: [], onLights: window.Install ? window.Install.lights() : 'office', open: null, data: null, layoutFor: null, visible: false,
    view: null, viewHost: null, fx: null, client: 'sim-' + Math.random().toString(36).slice(2, 10), busy: false, timer: 0, err: null,
    sub: 'devices', devEdit: null, devBusy: false, devErr: null, devFocus: null, scan: { state: 'idle', found: [], pid: null },
    tried: {}, tryArmed: {}, wantStrip: null, wantRoom: false,
  };

  const T = (k, vars) => {
    const L = STR[host.lang()] || STR.en;
    let s = L[k] != null ? L[k] : (STR.en[k] != null ? STR.en[k] : k);
    if (vars) s = s.replace(/\{(\w+)\}/g, (m, key) => (vars[key] != null ? String(vars[key]) : m));
    return s;
  };
  const $ = (id) => document.getElementById(id);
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
  const plural = (n, k) => (n === 0 ? T(k + '0') : n === 1 ? T(k.replace(/s$/, '')) : T(k, { n }));
  const fmt = (n) => Number(n || 0).toLocaleString(host.lang() === 'sv' ? 'sv-SE' : 'en-GB');

  // ---------------------------------------------------------------- network
  // a server sentence in the page's language, where Outputs knows it (the files that can't be read, fixtures, profiles)
  const srvText = (m) => (window.Outputs && window.Outputs.errText ? window.Outputs.errText(m) : m);
  async function req(method, path, body, raw, signal) {
    const opts = { method, headers: { Accept: 'application/json' }, cache: 'no-store', signal };
    if (raw != null) { opts.body = raw; opts.headers['Content-Type'] = 'application/json'; }
    else if (body) { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
    const res = await fetch(path, opts);
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) {
      const d = data && data.detail;
      const msg = typeof d === 'string' ? d : (d && d.message) || String(res.status);
      const err = new Error(srvText(msg)); err.status = res.status;
      throw err;
    }
    return data;
  }
  const fail = (e) => host.toast(T('error', { msg: e && e.message ? e.message : '?' }), true);

  function rememberOpen(id) { P.open = id; host.store.set('project', id && id !== P.onLights ? id : null); }

  async function refreshList() {
    if (host.remote()) { P.list = []; renderSwitcher(); renderSetup(); return; }
    try {
      const d = await req('GET', '/api/projects');
      P.list = Array.isArray(d.projects) ? d.projects : [];
      P.onLights = typeof d.on_lights === 'string' ? d.on_lights : home() ? 'office' : P.list.length ? P.list[0].id : P.onLights;
      if (!P.open || !P.list.some((p) => p.id === P.open)) P.open = P.onLights;
      renderSwitcher();
      if (P.visible) loadOpen();
    } catch (e) { /* offline: the next state brings it back */ }
  }

  async function loadOpen(force) {
    const id = P.open;
    if (!id) return;
    try {
      const d = await req('GET', '/api/projects/' + encodeURIComponent(id));
      if (P.open !== id) return;
      P.data = d;
      if (P.devEdit && !(d.devices || []).some((x) => x.mac === P.devEdit.mac)) P.devEdit = null;   // (removed elsewhere)
      if (force || P.layoutFor !== id + '|' + layoutSig(d)) await loadLayout(id, d);
      P.loadErr = null;
      renderSetup();
    } catch (e) {
      if (e.status === 404 && P.open === id) { rememberOpen(P.onLights); refreshList(); }
      else if (P.open === id && e.status) { P.loadErr = e.message || String(e.status); renderSetup(); }
      else if (P.open === id && P.data && P.data.layout_rev) { P.data.layout_rev = '-'; revLive = null; }   // (no answer: watchLayout asks again)
    }
  }
  const layoutSig = (d) => (d.layout_rev || '') + JSON.stringify((d.devices || []).map((x) => [x.mac, x.strips]));
  // the open project's lights changed elsewhere (held values, a profile, the mapping): live.outputs has the rev of the project
  // on the lights once a second; another project's is asked for every 1.5 s
  let revLive = null, revAt = 0, revBusy = false;
  function checkLayoutRev(rev) {
    if (rev && P.visible && !P.devBusy && P.data && P.data.layout_rev && rev !== P.data.layout_rev && P.data.id === (P.open || P.onLights)) loadOpen();
  }
  function watchLayout(m) {
    const id = P.open || P.onLights;
    if (!P.visible || document.hidden || !P.data || !P.data.layout_rev) return;
    if (id === P.onLights) {                            // (live lags a save by a second: only a new value counts)
      const rev = m && m.outputs && m.outputs.layout_rev;
      if (rev && rev !== revLive) { revLive = rev; checkLayoutRev(rev); }
      return;
    }
    revLive = null;
    if (revBusy || Date.now() - revAt < 1500 || host.remote()) return;
    revBusy = true; revAt = Date.now();
    req('GET', '/api/projects/' + encodeURIComponent(id) + '/patch-rev').then((r) => { if (id === (P.open || P.onLights)) checkLayoutRev(r && r.layout_rev); }).catch(() => {}).then(() => { revBusy = false; });
  }

  async function loadLayout(id, d) {
    try {
      const lay = await req('GET', '/api/projects/' + encodeURIComponent(id) + '/layout');
      if (P.open !== id && !(P.open == null && id === P.onLights)) return;
      const first = !P.layoutFor || !P.layoutFor.startsWith(id + '|');
      P.layout = lay;
      P.layoutFor = id + '|' + layoutSig(d);
      const office = !!(d && (d.office || d.id === 'office')) || id === 'office';
      if (window.Mapping) window.Mapping.load(id, lay, { office });
      if (window.Groups) window.Groups.load(id, lay, { office });
      if (window.OffLimits) window.OffLimits.load(id, lay, { office });
      mountView(first);
      pendingStrip();
      renderCheck(P.data && P.data.id === id ? P.data : null);
    } catch (e) {                                       // keep the old view; say so if there is nothing to show
      if (P.open === id && e.status && !P.layout) { P.loadErr = e.message || String(e.status); renderSetup(); }
    }
  }

  // ---------------------------------------------------------------- the switcher
  let menuOpen = false;
  function buildSwitcher() {
    const box = el('div', { class: 'proj', id: 'projBox' },
      el('button', { type: 'button', class: 'proj-btn', id: 'projBtn', 'aria-haspopup': 'menu', 'aria-expanded': 'false',
        'aria-controls': 'projMenu', onclick: () => toggleMenu(),
        onkeydown: (e) => { if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !menuOpen) { e.preventDefault(); openMenu(e.key === 'ArrowUp'); } } },
      el('span', { class: 'proj-eyebrow', id: 'projEyebrow' }),
      el('span', { class: 'proj-name', id: 'projName' }),
      el('span', { class: 'proj-state', id: 'projState' }),
      el('span', { class: 'proj-caret', 'aria-hidden': 'true', text: '▾' }),
      el('span', { class: 'proj-mono', id: 'projMono', 'aria-hidden': 'true' })),
      el('p', { class: 'proj-lights', id: 'projLights', hidden: true },
        el('span', { class: 'proj-lights-label', id: 'projLightsLabel' }), ' ',
        el('strong', { id: 'projLightsName' }), ' ',
        el('button', { type: 'button', class: 'link-btn', id: 'projBack', onclick: officeBack }),
        el('button', { type: 'button', class: 'link-btn', id: 'projGoLights', onclick: () => { openProject(P.onLights); requestAnimationFrame(focusSetupName); } })));
    const brand = document.querySelector('.sidebar .brand');
    brand.after(box);
    // the menu lives on <body>: the sidebar is its own stacking context and scrolls, either would hide it
    const menu = el('div', { class: 'proj-menu', id: 'projMenu', role: 'menu', hidden: true, onkeydown: menuKeys });
    document.body.append(menu);
    document.addEventListener('pointerdown', (e) => { if (menuOpen && !box.contains(e.target) && !menu.contains(e.target)) closeMenu(false); });
    window.addEventListener('resize', () => { if (menuOpen) closeMenu(false); });
    document.addEventListener('scroll', (e) => {          // the sidebar or the page scrolled: follow the button
      if (menuOpen && !$('projMenu').contains(e.target)) placeMenu();
    }, true);
    const file = el('input', { type: 'file', id: 'projFile', accept: '.roomlights,.json,application/json', hidden: true,
      onchange: importFile });
    document.body.append(file);
  }

  const monogram = (name) => {
    const w = String(name || '?').trim().split(/\s+/).filter(Boolean);
    const ch = (s) => Array.from(s || '');                // (whole characters: an emoji or other surrogate pair stays one)
    return ((ch(w[0])[0] || '?') + (w[1] ? ch(w[1])[0] : ch(w[0]).slice(1, 2).join(''))).toUpperCase();
  };
  const nameOf = (id) => {
    if (id === 'office') return officeName();
    const p = P.list.find((x) => x.id === id);
    if (p) return p.name;
    const S = host && host.state();                     // the list isn't loaded yet (just after a reload): the state knows the one on the lights
    return S && S.project && S.project.id === id && S.project.name ? S.project.name : id;
  };
  function officeName() {
    const o = P.list.find((x) => x.id === 'office');
    if (o && o.renamed) return o.name;
    return T('office');
  }

  function renderSwitcher() {
    if (!$('projBox')) return;
    const remote = host.remote();
    const other = home() && P.onLights !== 'office';     // another project than the office runs in the office
    $('projBtn').hidden = remote;                       // from another network: no switcher, but still say what runs
    if (remote) {
      $('projLights').hidden = !other;
      $('projLightsLabel').textContent = T('lights_label');
      $('projLightsName').textContent = other ? nameOf(P.onLights) : '';
      $('projBack').hidden = true; $('projGoLights').hidden = true;
      if (menuOpen) closeMenu(false);
      renderElsewhere();
      if (host.titled) host.titled();
      return;
    }
    const open = P.open || P.onLights;
    const on = open === P.onLights;
    $('projEyebrow').textContent = T('project');
    const shown = nameOf(open);
    const known = shown !== open || P.list.length > 0;   // never flash a bare id while the list is loading
    $('projName').textContent = known ? shown : '…';
    $('projMono').textContent = known ? monogram(shown) : '';
    $('projBox').classList.toggle('is-other', other);
    const st = $('projState');
    st.textContent = on ? T('on_lights') : T('simulator');
    st.className = 'proj-state ' + (on ? 'is-on' : 'is-sim');
    $('projBtn').setAttribute('aria-label', T('switch_label', { name: nameOf(open) }) + ' (' + st.textContent + ')');
    $('projMenu').setAttribute('aria-label', T('menu_label'));
    // say what is on the lights whenever it isn't the project you have open, or isn't the office
    $('projLights').hidden = on && !other;
    $('projLightsLabel').textContent = T('lights_label');
    $('projLightsName').textContent = nameOf(P.onLights);
    $('projBack').hidden = !other;
    $('projBack').textContent = T('office_back', { office: officeName() });
    $('projGoLights').hidden = other || on;
    $('projLights').classList.toggle('is-other', other);      // another project runs: never hidden
    $('projGoLights').textContent = T('lights_open');
    $('projGoLights').setAttribute('aria-label', T('lights_open') + ': ' + nameOf(P.onLights));
    if (menuOpen) buildMenu();
    renderElsewhere();
    if (window.Inputs && window.Inputs.openChanged) window.Inputs.openChanged();   // Inputs follows the open project
    if (window.Timeline && window.Timeline.openChanged) window.Timeline.openChanged();   // and so does the Timeline
    if (window.Outputs) window.Outputs.openChanged();          // and Outputs
    if (window.Programmer) window.Programmer.openChanged();    // and the Programmer
    if (host.titled) host.titled();                            // an app window's title names the open project
  }

  // Live, Library and Editor control the project on the lights: say so when another one is open
  function renderElsewhere() {
    const open = P.open || P.onLights;
    const show = !host.remote() && open !== P.onLights;
    for (const v of ['live', 'library', 'editor']) {
      const sec = $('view-' + v);
      if (!sec) continue;
      let n = $('projElse-' + v);
      if (!n) {
        const head = sec.querySelector(':scope > .view-head') || sec.querySelector(':scope > h2');   // Live has only a hidden h2
        if (!head) continue;
        // the sentence, then one click to put the open project on the lights instead (it still asks first)
        n = el('p', { class: 'live-notice proj-else', id: 'projElse-' + v, hidden: true },
          el('span', { class: 'proj-else-text' }), ' ',
          el('button', { type: 'button', class: 'link-btn proj-else-run', onclick: () => runOnLights(P.open || P.onLights) }));
        head.after(n);
      }
      n.hidden = !show;
      if (show) {
        n.querySelector('.proj-else-text').textContent = T(v === 'editor' ? 'elsewhere_editor' : 'elsewhere', { on: nameOf(P.onLights), open: nameOf(open) });
        n.querySelector('.proj-else-run').textContent = T('run_open', { name: nameOf(open) });
      }
    }
    document.body.classList.toggle('proj-elsewhere', show);    // phones: then the sidebar's own line stays out
  }

  function buildMenu() {
    const m = $('projMenu');
    const open = P.open || P.onLights;
    const sig = host.lang() + open + P.onLights + JSON.stringify(P.list.map((p) => [p.id, p.name, p.example, p.renamed]));
    if (m.dataset.sig === sig && m.childElementCount) return;    // unchanged: nothing moves under the pointer
    m.dataset.sig = sig;
    const had = m.contains(document.activeElement) ? document.activeElement.dataset.key : null;
    const items = P.list.map((p) => el('button', { type: 'button', role: 'menuitemradio', class: 'proj-item',
      'aria-checked': String(p.id === open), tabindex: '-1', 'data-key': 'p:' + p.id, title: nameOf(p.id),
      onclick: () => { closeMenu(true); openProject(p.id); } },
    el('span', { class: 'proj-item-name', text: nameOf(p.id) }),
    p.id === P.onLights ? el('span', { class: 'proj-tag is-on', text: T('on_lights') }) : null,
    p.example ? el('span', { class: 'proj-tag', text: T('example') }) : null));
    const cur = P.list.find((p) => p.id === open);
    const act = (key, fn, opts) => el('button', { type: 'button', role: 'menuitem', class: 'proj-act' + (opts && opts.danger ? ' danger' : ''),
      tabindex: '-1', 'data-key': 'a:' + key, 'aria-disabled': opts && opts.disabled ? 'true' : null,
      onclick: () => { if (opts && opts.disabled) return; closeMenu(true); fn(); } }, opts && opts.label ? opts.label : T(key));
    m.replaceChildren(...[
      el('div', { class: 'proj-group', role: 'group', 'aria-label': T('projects') }, items),
      el('div', { class: 'proj-sep', role: 'separator' }),
      act('new_project', newProject), act('new_demo', newDemo), act('import', () => $('projFile').click()),
      cur ? act('export', () => exportProject(cur)) : null,
      cur ? act('duplicate', () => duplicateProject(cur), { label: T('duplicate_of', { name: nameOf(cur.id) }) }) : null,
      cur ? act('rename', () => renameProject(cur)) : null,
      cur && !cur.office ? act('delete', () => deleteProject(cur), { danger: true }) : null].filter(Boolean));
    if (had) {                                          // a rebuild while open keeps the keyboard where it was
      const again = m.querySelector('[data-key="' + CSS.escape(had) + '"]') || m.querySelector('[aria-checked="true"]');
      if (again) again.focus();
    }
  }

  function toggleMenu() { if (menuOpen) closeMenu(true); else openMenu(); }
  // The menu is a fixed popover under the button: the sidebar scrolls (overflow), which would clip it
  function placeMenu() {
    const m = $('projMenu'), r = $('projBtn').getBoundingClientRect();
    const left = Math.max(8, r.left), width = Math.min(Math.max(r.width, 340), window.innerWidth - left - 8);
    m.style.left = left + 'px';
    m.style.top = (r.bottom + 4) + 'px';
    m.style.width = width + 'px';
    m.style.maxHeight = Math.max(160, Math.min(520, window.innerHeight - r.bottom - 16)) + 'px';
  }
  function openMenu(last) {
    menuOpen = true;
    buildMenu();
    placeMenu();
    $('projMenu').hidden = false;
    $('projBtn').setAttribute('aria-expanded', 'true');
    const btns = $('projMenu').querySelectorAll('button');
    const first = last ? btns[btns.length - 1] : ($('projMenu').querySelector('[aria-checked="true"]') || btns[0]);
    if (first) first.focus();
    refreshList();
  }
  function closeMenu(focusBack) {
    menuOpen = false;
    $('projMenu').hidden = true;
    $('projBtn').setAttribute('aria-expanded', 'false');
    if (focusBack) $('projBtn').focus();
  }
  function menuKeys(e) {
    const btns = Array.from($('projMenu').querySelectorAll('button'));
    const i = btns.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(true); }   // not also the Timeline's Stop
    else if (e.key === 'ArrowDown') { e.preventDefault(); btns[(i + 1) % btns.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); btns[(i - 1 + btns.length) % btns.length].focus(); }
    else if (e.key === 'Home') { e.preventDefault(); btns[0].focus(); }
    else if (e.key === 'End') { e.preventDefault(); btns[btns.length - 1].focus(); }
    else if (e.key === 'Tab') { e.preventDefault(); closeMenu(true); }   // (it lives on <body>: back to its button)
  }

  // Opening another project with unsaved mapping or group changes asks first (save, discard or stay)
  async function openProject(id, opts) {
    const cur = P.open || P.onLights;
    if (id !== cur && unsaved() && !(opts && opts.force) && !(await askUnsaved())) return false;
    if (id !== cur && !(opts && opts.force) && !(await formOk())) return false;
    if (id !== cur) {
      dropView();
      if (window.Mapping) window.Mapping.reset();
      if (window.Groups) window.Groups.reset();
      if (window.OffLimits) window.OffLimits.reset();
      P.devEdit = null; P.devErr = null; P.scan = { state: 'idle', found: [], pid: null };
    }
    rememberOpen(id);
    P.data = null; P.fx = null; P.layout = null; P.layoutFor = null; P.loadErr = null;
    renderSwitcher();
    // Inputs, Outputs and the Timeline edit the open project too: stay there
    if (!P.visible && !(window.Outputs && window.Outputs.visible()) && !(window.Inputs && window.Inputs.visible && window.Inputs.visible()) && !(window.Timeline && window.Timeline.visible && window.Timeline.visible()) && !(window.Programmer && window.Programmer.visible())) host.go('setup');
    renderSetup();
    loadOpen(true);
    return true;
  }

  // ---------------------------------------------------------------- dialogs
  function ask(opts) {
    return new Promise((resolve) => {
      const input = opts.input ? el('input', { type: 'text', id: 'projAskInput', maxlength: '60', autocomplete: 'off', value: opts.value || '',
        'aria-describedby': 'projAskErr' }) : null;
      const err = el('p', { class: 'form-error', id: 'projAskErr', role: 'alert', hidden: true });
      const d = el('dialog', { class: 'proj-dialog', 'aria-labelledby': 'projAskTitle' });
      const done = (v) => { d.close(); d.remove(); resolve(v); };
      const go = el('button', { type: 'submit', class: 'btn ' + (opts.danger ? 'btn-danger' : 'btn-primary'), text: opts.go });
      const form = el('form', { method: 'dialog', novalidate: true, onsubmit: async (e) => {
        e.preventDefault();
        if (go.disabled) return;
        const v = input ? input.value.trim() : true;
        if (input && !v) { err.textContent = opts.needed || T('name_needed'); err.hidden = false; input.setAttribute('aria-invalid', 'true'); input.focus(); return; }
        if (!opts.run) { done(v); return; }
        go.disabled = true;
        try { await opts.run(v); done(v); } catch (ex) { err.textContent = ex.message || String(ex); err.hidden = false; go.disabled = false; if (input) input.focus(); }
      } },
      el('h2', { id: 'projAskTitle', text: opts.title }),
      opts.text ? el('p', { class: 'proj-dialog-text', text: opts.text }) : null,
      opts.list ? el('ul', { class: 'proj-dialog-text' }, opts.list.map((t) => el('li', { text: t }))) : null,   // (the import's notes, one per line)
      opts.extra ? el('p', { class: 'proj-dialog-text proj-dialog-note', text: opts.extra }) : null,
      input ? el('label', { class: 'field' }, el('span', { text: opts.label || T('name') }), input) : null,       // (label, needed: when it isn't a name)
      err);
      const cancel = el('button', { type: 'button', class: 'btn btn-ghost', text: opts.cancel || T('cancel'), onclick: () => done(null) });
      form.append(el('div', { class: 'proj-dialog-actions' }, cancel, go));
      d.append(form);
      d.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
      document.body.append(d);
      d.showModal();
      (input || (opts.danger || opts.confirm ? cancel : go)).focus();     // Enter, Enter never runs or deletes
      if (input) input.select();
    });
  }

  async function newProject() {
    await ask({ title: T('new_title'), text: T('new_text'), input: true, go: T('create'), run: async (name) => {
      const d = await req('POST', '/api/projects', { name });
      P.list = d.projects; host.toast(T('created', { name: nameOf(d.id) }));
      openProject(d.id);
    } });
  }
  async function newDemo() {                            // as it ships with this version: an older one, or one that was changed, stays as it is
    try {
      const d = await req('POST', '/api/projects', { demo: true });
      P.list = d.projects; host.toast(T('created', { name: nameOf(d.id) }));
      openProject(d.id);
    } catch (ex) { host.toast(ex.message || String(ex), true); }
  }
  async function duplicateProject(p) {
    await ask({ title: T('dup_title', { name: p.name }), text: T(window.Outputs && window.Outputs.supported() ? 'dup_text_out' : 'dup_text'), input: true,
      value: p.name + T('copy_suffix'), go: T('dup_go'), run: async (name) => {
        const d = await req('POST', '/api/projects', { name, from: p.id });
        P.list = d.projects; host.toast(T('created', { name: nameOf(d.id) }));
        openProject(d.id);
      } });
  }
  async function renameProject(p) {
    await ask({ title: T('rename_title', { name: p.name }), input: true, value: p.name, go: T('rename_go'), run: async (name) => {
      const d = await req('PATCH', '/api/projects/' + encodeURIComponent(p.id), { name });
      P.list = d.projects; renderSwitcher(); loadOpen();
      host.toast(T('renamed', { name: nameOf(p.id) }));
    } });
  }
  async function deleteProject(p) {
    if (p.id === P.onLights) { host.toast(T('delete_running'), true); return; }
    await ask({ title: T('delete_title', { name: p.name }), text: T('delete_text'), go: T('delete_go'), danger: true, run: async () => {
      const d = await req('DELETE', '/api/projects/' + encodeURIComponent(p.id));
      P.list = d.projects;
      host.toast(T('deleted', { name: p.name }));
      if (P.open === p.id) openProject(P.onLights, { force: true }); else renderSwitcher();
    } });
  }
  // fetched first, so a refusal (e.g. a hand-broken shows.json) reads as a message instead of a downloaded error
  async function exportProject(p) {
    try {
      const res = await fetch('/api/projects/' + encodeURIComponent(p.id) + '/export', { cache: 'no-store' });
      if (!res.ok) {
        let msg = '';
        try { const d = (await res.json()).detail; msg = typeof d === 'string' ? d : (d && d.message) || ''; } catch (e) { msg = ''; }
        host.toast(T('export_failed') + (msg ? ' ' + srvText(msg) : ''), true);
        return;
      }
      const blob = await res.blob();
      const cd = res.headers.get('Content-Disposition') || '';
      const m = /filename\*=UTF-8''([^;]+)/i.exec(cd) || /filename="?([^";]+)"?/i.exec(cd);
      let name = p.id + '.json';
      if (m) { try { name = decodeURIComponent(m[1]); } catch (e) { name = m[1]; } }
      const href = URL.createObjectURL(blob);
      const a = el('a', { href, download: name });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 30000);
    } catch (e) { host.toast(T('export_failed'), true); }
  }
  async function importFile(e) {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (f) await importBlob(f);
  }
  // also for a file dropped on the window or opened with the installed app (appwindow.js)
  async function importBlob(f) {
    try {
      const d = await req('POST', '/api/projects/import', null, await f.arrayBuffer());
      P.list = d.projects;
      host.toast(T('imported', { name: nameOf(d.id) }));
      openProject(d.id);
      // phase 13: the projection's video and image files travel apart from the project file; say which to upload here
      const files = Array.isArray(d.media) ? d.media.filter((m) => m && typeof m.id === 'string') : [];
      for (const m of files) if (typeof m.name === 'string' && m.name) { try { host.store.set('pjFile:' + m.id, m.name.slice(0, 120)); } catch (er) { /* (no store) */ } }
      // phase 14a: what the file couldn't say (e.g. two fixtures on the same channels, from an export without addresses)
      const notes = Array.isArray(d.notes) ? d.notes.filter((n) => typeof n === 'string' && n) : [];
      if (notes.length) {
        const list = notes.slice(0, 6).map(srvText).concat(notes.length > 6 ? [T('imp_notes_more', { n: notes.length - 6 })] : []);
        const go = await ask({ title: T('imp_notes_title', { n: notes.length }), text: T('imp_notes_text'), list, go: T('imp_notes_go'), cancel: T('close') });
        if (go) host.go('outputs', 'patch');
      }
      const missing = Array.isArray(d.media_missing) ? d.media_missing.filter((m) => m && typeof m.id === 'string') : [];
      if (missing.length) {
        const names = missing.slice(0, 12).map((m) => (typeof m.name === 'string' && m.name ? m.name : m.id)).join(', ') + (missing.length > 12 ? ', …' : '');
        const go = await ask({ title: T('imp_media_title', { n: missing.length }), text: T('imp_media_text', { files: names }), go: T('imp_media_go'), cancel: T('close') });
        if (go) host.go('setup', 'projection');
      }
    } catch (ex) { host.toast(T('import_failed') + (ex && ex.message ? ' ' + ex.message : ''), true); }
  }

  // opts.keepFocus: the caller (the Timeline) moves the focus itself. Resolves true when it ran.
  async function runOnLights(id, opts) {
    const name = nameOf(id);
    const proj = P.list.find((p) => p.id === id);
    const allVirtual = proj && proj.devices > 0 && proj.virtual === proj.devices;
    const bare = !home() && !((host.state() || {}).devices || []).length;
    const runText = bare ? T('run_text_none', { current: nameOf(P.onLights) }) : !home() && host.madeUp && host.madeUp() ? T('run_text_made', { current: nameOf(P.onLights) }) : id === 'office' ? T('run_text_office', { current: nameOf(P.onLights), office: officeName() }) : P.onLights === 'office' || !home() ? T('run_text', { current: nameOf(P.onLights) })
      : T('run_text_other', { current: nameOf(P.onLights), office: officeName() });
    const extras = [proj && !proj.devices ? T('run_empty', { name }) : allVirtual ? T('run_virtual', { name }) : null,
      id === (P.open || P.onLights) && unsaved() ? T('run_unsaved', { what: dirtyList() }) : null].filter(Boolean);
    const ok = await ask({ title: T('run_title', { name }), text: runText,
      extra: extras.length ? extras.join(' ') : null,
      go: T('run_go'), confirm: true });
    if (!ok) return false;
    const res = await host.write('POST', '/api/projects/active', { id, confirm: true });
    if (res) { host.toast(T('run_done', { name })); refreshList(); if (!(opts && opts.keepFocus)) focusSetupName(); }
    return !!res;
  }
  async function officeBack() {                      // (it ends what plays now, so it asks, as every other way to change projects)
    if (!await ask({ title: T('run_title', { name: officeName() }), text: T('run_text_office', { current: nameOf(P.onLights), office: officeName() }),
      go: T('run_go'), confirm: true })) return;
    const res = await host.write('POST', '/api/projects/active', { id: 'office', confirm: true });
    if (res) {
      host.toast(T('office_back_done', { office: officeName() }));
      refreshList();
      if (P.visible && (P.open || P.onLights) === 'office') focusSetupName(); else $('projBtn').focus();
    }
  }
  function focusSetupName() { const n = $('setupName'); if (n && P.visible) n.focus(); else $('projBtn').focus(); }

  // ---------------------------------------------------------------- the Setup tab: Devices / Mapping / Groups / Off limits / Projection
  const SUBS = ['devices', 'mapping', 'groups', 'limits', 'projection', 'assistant'];
  function buildSetup() {
    const v = $('view-setup');
    v.append(
      el('header', { class: 'view-head' },
        el('h2', { class: 'view-title', id: 'setupHeading' }),
        el('div', { class: 'seg view-switch', role: 'group', id: 'setupSubs' },
          SUBS.map((s) => el('a', { class: 'seg-link', href: s === 'devices' ? '#setup' : '#setup/' + s, 'data-sub': s },
            el('span', { class: 'seg-text' }), el('span', { class: 'seg-dirty', hidden: true })))),
        el('div', { class: 'head-actions', id: 'setupActions' })),
      el('p', { class: 'panel-intro setup-remote', id: 'setupRemote', hidden: true }),
      el('div', { class: 'setup', id: 'setupBody' },
        el('details', { class: 'setup-check', id: 'setupCheck', hidden: true,
          ontoggle: (e) => { const id = P.open || P.onLights; if (id) host.store.set('setupCheck:' + id, e.target.open ? null : '0'); } },
          el('summary', { class: 'setup-check-sum' }, el('span', { class: 'setup-check-title', id: 'setupCheckTitle' }),
            el('span', { class: 'setup-check-prog', id: 'setupCheckProg' })),
          el('ol', { class: 'setup-check-list', id: 'setupCheckList' })),
        el('section', { class: 'setup-card', id: 'setupCard', 'aria-labelledby': 'setupName' },
          el('div', { class: 'setup-title' },
            el('h3', { class: 'setup-name', id: 'setupName', tabindex: '-1' }),
            el('span', { class: 'setup-state tag', id: 'setupState' }),
            el('span', { class: 'setup-meta', id: 'setupMeta' }),
            el('label', { class: 'setup-fx' }, el('span', { id: 'setupFxLabel' }),
              el('select', { id: 'setupFx', onchange: (e) => { P.fx = e.target.value; host.store.set('simFx', P.fx); P.err = null; P.tryArmed[P.open || P.onLights] = true; } }))),
          el('p', { class: 'setup-about', id: 'setupAbout' }),
          el('p', { class: 'banner sim-notice', id: 'setupSim', hidden: true }),
          el('p', { class: 'form-error setup-load-err', id: 'setupLoadErr', role: 'alert', hidden: true },
            el('span', { id: 'setupLoadErrText' }), ' ',
            el('button', { type: 'button', class: 'link-btn', id: 'setupRetry', onclick: () => { P.loadErr = null; renderSetup(); loadOpen(true); } }))),
        el('div', { class: 'setup-panel', id: 'setupPanelDevices' },
          el('div', { class: 'setup-grid' },
            el('section', { class: 'setup-preview', 'aria-labelledby': 'setupPrevTitle' },
              el('h3', { class: 'sub-title', id: 'setupPrevTitle' }),
              el('div', { class: 'setup-frame', id: 'setupFrame' }),
              el('p', { class: 'hint setup-err', id: 'setupErr', hidden: true })),
            el('section', { class: 'setup-devices', 'aria-labelledby': 'setupDevTitle' },
              el('h3', { class: 'sub-title', id: 'setupDevTitle', tabindex: '-1' }),
              el('ul', { class: 'devices', id: 'setupDevList' }),
              el('p', { class: 'form-error', id: 'devError', role: 'alert', hidden: true }),
              el('p', { class: 'sr-only', id: 'devLive', 'aria-live': 'polite' }),
              el('div', { class: 'setup-office-dev', id: 'setupOfficeDev', hidden: true },
                el('p', { class: 'hint', id: 'setupOfficeText' }),
                el('button', { type: 'button', class: 'btn btn-small', id: 'setupOfficeBtn', onclick: () => { const b = $('settingsBtn'); if (b) b.click(); } })),
              el('section', { class: 'group dev-find', id: 'devFind', 'aria-labelledby': 'findTitle' },
                el('h4', { class: 'mini-title', id: 'findTitle' }),
                el('p', { class: 'hint', id: 'findHint' }),
                el('div', { class: 'scan-row' },
                  el('button', { type: 'button', class: 'btn', id: 'findBtn', 'aria-describedby': 'findStatus', onclick: findDevices },
                    svg('i-search'), ' ', el('span', { id: 'findBtnText' })),
                  el('p', { class: 'hint scan-status', id: 'findStatus', 'aria-live': 'polite' })),
                el('ul', { class: 'devices found-list', id: 'foundList2', hidden: true })),
              el('form', { class: 'group add-virtual', id: 'addVirtual', novalidate: true, onsubmit: addVirtual },
                el('h4', { class: 'mini-title', id: 'addTitle' }),
                el('p', { class: 'hint', id: 'addHint' }),
                el('label', { class: 'field' }, el('span', { id: 'lblDevName' }),
                  el('input', { type: 'text', id: 'devName', maxlength: '60', autocomplete: 'off', required: true })),
                el('div', { class: 'field-row' },
                  el('label', { class: 'field' }, el('span', { id: 'lblDevStrips' }),
                    el('input', { type: 'number', id: 'devStrips', min: '1', max: '8', step: '1', value: '1', inputmode: 'numeric' })),
                  el('label', { class: 'field' }, el('span', { id: 'lblDevLeds' }),
                    el('input', { type: 'number', id: 'devLeds', min: '1', max: '2000', step: '1', value: '300', inputmode: 'numeric' }))),
                el('p', { class: 'form-error', id: 'addError', role: 'alert', hidden: true }),
                el('button', { type: 'submit', class: 'btn btn-primary', id: 'addBtn' }, svg('i-plus'), ' ', el('span', { id: 'addBtnText' }))),
              el('div', { id: 'addNet', hidden: true })))),
        el('div', { class: 'setup-panel', id: 'setupPanelMapping', hidden: true }),
        el('div', { class: 'setup-panel', id: 'setupPanelGroups', hidden: true }),
        el('div', { class: 'setup-panel', id: 'setupPanelLimits', hidden: true }),
        el('div', { class: 'setup-panel', id: 'setupPanelProjection', hidden: true }),
        el('div', { class: 'setup-panel', id: 'setupPanelAssistant', hidden: true })));

    const goDevices = () => {                           // the Devices heading takes the focus (the button that was pressed goes away)
      location.hash = '#setup';
      requestAnimationFrame(() => { const t = $('setupDevTitle'); if (t) t.focus(); });
    };
    if (window.Mapping) {
      window.Mapping.init({
        root: $('setupPanelMapping'), lang: host.lang, announce: host.announce, toast: host.toast, store: host.store, ask,
        onChange: geometryChanged, onDirty: () => renderSubs(),
        onSaved: (lay) => { if (P.layout) { P.layout = Object.assign({}, lay, { groups: P.layout.groups, limits: P.layout.limits }); } },
        duplicate: () => { const cur = P.list.find((p) => p.id === (P.open || P.onLights)); if (cur) duplicateProject(cur); },
        goDevices, goPatch, locateButton,
      });
    }
    if (window.Groups) {
      window.Groups.init({
        root: $('setupPanelGroups'), lang: host.lang, toast: host.toast, store: host.store, ask,
        onChange: applyGroupFrame, onDirty: () => renderSubs(),
        onSaved: (groups) => { if (P.layout) P.layout.groups = groups; }, state: host.state,
        info: groupInfo, uses: (id) => (window.Outputs && window.Outputs.groupUses ? window.Outputs.groupUses(id) : Promise.resolve('')),
        goDevices,
      });
    }
    if (window.OffLimits) {                            // (phase 15c: areas no moving head may light)
      window.OffLimits.init({
        root: $('setupPanelLimits'), lang: host.lang, toast: host.toast, announce: host.announce, store: host.store, ask, text: srvText,
        onChange: showAreas, onDirty: () => renderSubs(), onSaved: (areas) => { if (P.layout) P.layout.limits = areas; },
        goMapping: (mac) => {                           // (its first strip is picked there)
          const t = ((P.layout && P.layout.tubes) || []).find((x) => x.mac === mac);
          if (t) drawStrip(t.mac + '|' + t.output); else host.go('setup', 'mapping');
        },
        goFixtures, officeName, live: () => (P.open || P.onLights) === P.onLights,
      });
    }
    if (window.ProjectionEditor) {                     // (phase 13: its own copy, sent as it is edited)
      window.ProjectionEditor.init({
        root: $('setupPanelProjection'), lang: host.lang, toast: host.toast, announce: host.announce, store: host.store, ask,
        openId: () => P.open || P.onLights, state: host.state, remote: host.remote, go: host.go, onDirty: () => renderSubs(),
      });
    }
  }

  function renderSubs() {
    const box = $('setupSubs');
    if (!box) return;
    box.querySelector('[data-sub="assistant"]').hidden = !(window.Assistant && window.Assistant.there());      // (an older server has none)
    box.setAttribute('aria-label', T('sections'));
    const dirty = { mapping: window.Mapping && window.Mapping.isDirty(), groups: window.Groups && window.Groups.isDirty(), limits: LMd(), projection: PEd() };
    for (const a of box.querySelectorAll('.seg-link')) {
      a.querySelector('.seg-text').textContent = T('sec_' + a.dataset.sub);
      const dm = a.querySelector('.seg-dirty');
      dm.hidden = !dirty[a.dataset.sub];
      dm.textContent = '';
      dm.setAttribute('title', T('unsaved_tip'));
      dm.replaceChildren(el('span', { class: 'sr-only', text: ' (' + T('unsaved_tip').toLowerCase() + ')' }));
    }
  }

  function renderSetup() {
    if (!$('setupHeading')) return;
    $('setupHeading').textContent = T('setup');
    renderSubs();
    const remote = host.remote();
    $('setupRemote').hidden = !remote;
    $('setupRemote').textContent = T('remote');
    $('setupBody').hidden = remote;
    $('setupSubs').hidden = remote;
    if (remote) { $('setupActions').replaceChildren(); return; }
    const id = P.open || P.onLights;
    const d = P.data && P.data.id === id ? P.data : null;
    const sum = P.list.find((p) => p.id === id) || {};
    const on = id === P.onLights;
    $('setupName').textContent = id === 'office' ? officeName() : (d && d.name) || sum.name || T('loading');
    const st = $('setupState');
    st.textContent = on ? T('state_on') : T('state_sim');
    st.className = 'setup-state tag ' + (on ? 'is-on' : 'is-sim');
    const devs = d ? d.devices : [];
    const leds = devs.reduce((a, x) => a + (x.strips || []).reduce((b, n) => b + n, 0), 0);
    const nFx = devs.filter(isFixture).length;                         // (DMX fixtures are counted apart: Outputs > Patch lists them)
    $('setupMeta').textContent = d ? T(nFx ? 'meta_fx' : 'meta', { devices: plural(devs.length - nFx, 'n_devices'), fixtures: plural(nFx, 'n_fixtures'), leds: fmt(leds),
      effects: plural((d.effects || []).length, 'n_effects') }) : '';
    const about = d && typeof (host.lang() === 'sv' && d.about_sv ? d.about_sv : d.about) === 'string'
      ? (host.lang() === 'sv' && d.about_sv ? d.about_sv : d.about) : '';
    $('setupAbout').textContent = d ? (about || T('setup_intro')) : '';
    $('setupAbout').hidden = P.sub !== 'devices';
    $('setupSim').hidden = P.sub === 'projection' || followsLights() || (P.sub === 'limits' && id === 'office');      // the preview never controls the lights: always say so (Projection has no LED preview, Off limits shows the lights themselves)
    $('setupSim').textContent = on ? T('sim_note_on', { fx: fxNowName() }) : T('sim_note');
    $('setupLoadErr').hidden = !P.loadErr;
    $('setupLoadErrText').textContent = P.loadErr ? T('load_failed', { msg: P.loadErr }) : '';
    $('setupRetry').textContent = T('retry');
    // actions: run on the lights / put the office back
    const acts = [];
    if (!on && id === 'office') acts.push(el('button', { type: 'button', class: 'btn btn-small btn-primary', onclick: officeBack }, T('office_back', { office: officeName() })));
    else if (!on) acts.push(el('button', { type: 'button', class: 'btn btn-small', onclick: () => runOnLights(id) }, T('run')));
    $('setupActions').replaceChildren(...acts);
    // the sections
    $('setupPanelDevices').hidden = P.sub !== 'devices';
    $('setupPanelMapping').hidden = P.sub !== 'mapping';
    $('setupPanelGroups').hidden = P.sub !== 'groups';
    $('setupPanelLimits').hidden = P.sub !== 'limits';
    $('setupPanelProjection').hidden = P.sub !== 'projection';
    $('view-setup').dataset.sub = P.sub;

    $('setupPrevTitle').textContent = T('preview');
    $('setupFxLabel').textContent = T('effect');
    renderFxPicker(d);
    $('setupDevTitle').textContent = T('devices');
    renderDevices(d);
    const office = id === 'office';
    $('addVirtual').hidden = office;
    $('devFind').hidden = office;
    $('setupOfficeDev').hidden = !office;
    renderAddNet();
    $('setupOfficeText').textContent = T('office_ro');
    $('setupOfficeBtn').textContent = T('office_devices');
    $('addTitle').textContent = T('add_virtual');
    $('addHint').textContent = T('add_hint');
    $('lblDevName').textContent = T('dev_name');
    $('devName').placeholder = T('dev_name_ph');
    $('lblDevStrips').textContent = T('dev_strips');
    $('lblDevLeds').textContent = T('dev_leds');
    $('addBtnText').textContent = T('add');
    $('devError').hidden = !P.devErr;
    $('devError').textContent = P.devErr || '';
    renderFind();
    const empty = !!d && !(P.layout && P.layout.tubes && P.layout.tubes.length);
    $('setupErr').hidden = !(P.err || empty);
    $('setupErr').textContent = empty ? T('no_preview') : (P.err || '');
    $('setupErr').classList.toggle('is-empty', empty);          // the same framed empty state as Live
    if (P.view && P.view.setStrings) P.view.setStrings(host.v3Strings());
    if (P.viewHost) { P.viewHost.setAttribute('role', 'group'); P.viewHost.setAttribute('aria-label', T('preview_label', { name: nameOf(id) })); }   // (not img: the view inside is interactive)
    $('setupFx').closest('.setup-fx').hidden = empty || P.sub === 'groups' || P.sub === 'projection' || followsLights() || (P.sub === 'limits' && id === 'office');
    renderCheck(d);
    syncLocate();
    // Assistant is about this app, not about the open project: none of the project's parts there
    $('setupPanelAssistant').hidden = P.sub !== 'assistant';
    $('setupCard').hidden = P.sub === 'assistant';
    if (P.sub === 'assistant') $('setupActions').replaceChildren();
  }

  // "Add an Art-Net or sACN controller" (the form is in outputs.js). Only with a server that has outputs: an older
  // one would add a virtual device instead
  const isNet = (x) => x.protocol === 'artnet' || x.protocol === 'sacn' || x.protocol === 'usbdmx';
  const isFixture = (x) => !!x && typeof x.fixture === 'object' && x.fixture !== null && !Array.isArray(x.fixture);   // a DMX fixture: listed in Outputs > Patch (phase 14a)
  const listed = (devs) => (devs || []).filter((x) => !isFixture(x));
  const phoneMq = window.matchMedia('(max-width: 899px)');            // (as outputs.js: a phone shows Outputs' status page)
  const officeOpen = () => (P.open || P.onLights) === 'office';
  function renderAddNet() {
    const box = $('addNet'), ok = !!(window.Outputs && window.Outputs.supported());
    box.hidden = !ok;
    if (ok && box.firstChild) box.firstChild.refresh();          // (another project may be open now)
    if (!ok || box.firstChild) return;
    box.append(window.Outputs.netForm({ office: officeOpen, devices: netDevs, limit: netMax, submit: async (body) => {
      const r = await devCall('POST', '/devices', body);
      if (!r.ok) throw new Error(r.err || T('busy_dev'));
      renderSetup();
    } }));
  }
  const netDevs = () => (P.data ? P.data.devices : []);
  const netMax = () => (P.data && P.data.universes ? P.data.universes.max : 0);      // (0: the server doesn't say)
  // a changed controller form is about to be replaced or dropped: true when it may be
  async function formOk() {
    const ed = P.devEdit;
    if (!ed || !ed.form || !ed.form.isDirty()) return true;
    const x = netDevs().find((d) => d.mac === ed.mac);
    return !!(await window.Outputs.askForm((x && x.name) || ed.mac));
  }
  function netEditForm(x) {
    return window.Outputs.netForm({ device: x, office: officeOpen, devices: netDevs, limit: netMax, cancel: () => cancelEdit(x, 'net'), submit: async (body) => {
      const r = await devCall('PATCH', '/devices/' + encodeURIComponent(x.mac), body);
      if (!r.ok) throw new Error(r.err || T('busy_dev'));
      P.devEdit = null; P.devFocus = { mac: x.mac, act: 'net' };
      renderSetup();
    } });
  }
  async function editWanted() {                               // Outputs' "Edit" and "Set the address": open that device's form
    const x = P.wantEdit && P.data && P.data.id === (P.open || P.onLights) ? P.data.devices.find((d) => d.mac === P.wantEdit) : null;
    if (!x || !P.visible) return;
    P.wantEdit = null;
    await startEdit(x, 'net');
    const f = P.devEdit && P.devEdit.form;
    if (f) f.scrollIntoView({ block: 'center' });
  }
  function fxNowName() {
    const S = host.state();
    const id = S && S.fx_now;
    const f = id && (S.fx || []).find((x) => x.id === id);
    if (f) return f.name;
    if (S && S.mode === 'manual' && S.status && S.status.title) return S.status.title;   // own light: the scene, as Live says
    const m = S && (S.modes || []).find((x) => x.id === S.mode);   // nothing from the library: the mode's name
    return m ? (host.modeName && host.modeName(m.id)) || m.name : T('fx_unknown');
  }

  function renderFxPicker(d) {
    const sel = $('setupFx');
    const own = d ? (d.effects || []) : [];
    const builtins = (host.state() && host.state().fx || []).filter((f) => f.builtin && f.kind === 'music');
    const sig = host.lang() + JSON.stringify([own.map((f) => [f.id, f.name]), builtins.map((f) => f.id)]);
    if (sel.dataset.sig !== sig) {
      sel.dataset.sig = sig;
      sel.replaceChildren(...[
        own.length ? el('optgroup', { label: T('own_effects') }, own.map((f) => el('option', { value: f.id, text: f.name || f.id }))) : null,
        el('optgroup', { label: T('builtin_effects') }, builtins.map((f) => el('option', { value: f.id, text: f.name || f.id })))].filter(Boolean));
    }
    const ids = own.map((f) => f.id).concat(builtins.map((f) => f.id));
    if (!d) return;                                     // pick once the project's own effects are known
    if (P.wantFx && ids.includes(P.wantFx)) { P.fx = P.wantFx; P.wantFx = null; }      // (the assistant's "Show")
    if (!P.fx || !ids.includes(P.fx)) {
      const saved = host.store.get('simFx');
      P.fx = ids.includes(saved) && own.some((f) => f.id === saved) ? saved : (own[0] ? own[0].id : (ids.includes('ripples') ? 'ripples' : ids[0]));
    }
    if (P.fx) sel.value = P.fx;
  }

  // ---------------------------------------------------------------- Locate (POST /api/locate, docs/projects.md "Locate")
  // A Locate button lights one strip of the project on the lights for 20 s. Every button carries its project, mac and
  // output; syncLocate() keeps them all current: disabled with the reason when the open project isn't on the lights,
  // marked while live.locate is that strip.
  // A lit button is a toggle: pressing it again ends the locate (DELETE /api/locate). The reason a button is off is
  // one sentence in a shared hidden element (#locateWhy), referenced by aria-describedby.
  let liveLocate = null, locateSeq = 0;
  function locateWhy() {
    let w = $('locateWhy');
    if (!w) { w = el('span', { id: 'locateWhy', class: 'sr-only' }); document.body.append(w); }
    return w;
  }
  function locateButton(pid, mac, output, opts) {
    const o = opts || {};
    const b = el('button', { type: 'button', class: 'btn btn-small btn-ghost locate-btn' + (o.small ? ' is-small' : ''), 'data-pid': pid, 'data-mac': mac,
      'data-output': String(output), 'data-name': o.label || '', id: 'loc' + (++locateSeq), onclick: (e) => { e.stopPropagation(); locateNow(b); } },
    svg('i-target'), el('span', { class: 'locate-text' }));
    b.dataset.text = o.text || '';
    syncOne(b);
    return b;
  }
  function devLocate(pid, x) {
    const n = (x.strips || []).length;
    if (!n) return null;
    return el('span', { class: 'dev-locate' }, (x.strips || []).map((_, k) => locateButton(pid, x.mac, k + 1,
      { small: true, label: (x.name || x.mac) + (n > 1 ? ' · ' + T('strip_k', { n: k + 1 }) : ''), text: n > 1 ? T('locate_strip', { n: k + 1 }) : '' })));
  }
  function locatedNow() {
    const L = liveLocate;
    return L && typeof L.until === 'number' && L.until * 1000 > Date.now() - 1500 ? L : null;
  }
  function syncOne(b) {
    const pid = b.dataset.pid, mac = b.dataset.mac, out = +b.dataset.output, name = b.dataset.name || mac;
    const can = !host.remote() && pid === P.onLights;
    const L = locatedNow(), on = !!(L && L.project === pid && L.mac === mac && L.output === out);
    const text = on ? T('locate_on') : b.dataset.text || T('locate');
    const tx = b.querySelector('.locate-text');
    if (tx.textContent !== text) tx.textContent = text;
    b.setAttribute('aria-disabled', can ? 'false' : 'true');
    b.classList.toggle('is-on', on);
    const why = T('locate_off', { project: nameOf(pid) });
    if (!can) { const w = locateWhy(); if (w.textContent !== why) w.textContent = why; b.setAttribute('aria-describedby', 'locateWhy'); }
    else b.removeAttribute('aria-describedby');
    const tip = !can ? why : on ? T('locate_on_k', { name }) : T('locate_k', { name });
    if (b.title !== tip) b.title = tip;
    b.setAttribute('aria-label', (on ? T('locate_on') : b.dataset.text || T('locate')) + ': ' + name);
  }
  function syncLocate() { document.querySelectorAll('.locate-btn').forEach(syncOne); }
  async function locateNow(b) {
    const pid = b.dataset.pid, name = b.dataset.name || b.dataset.mac;
    if (b.getAttribute('aria-disabled') === 'true') { host.toast(T('locate_off', { project: nameOf(pid) })); return; }
    if (b.classList.contains('is-on')) {               // lit: the same button ends it
      try {
        const r = await req('DELETE', '/api/locate');
        liveLocate = r && r.locate !== undefined ? r.locate : null;
        syncLocate();
        host.announce(T('locate_stopped', { name }));
      } catch (e) {
        host.toast(T('locate_failed', { msg: e && e.message ? e.message : '?' }), true);
      }
      return;
    }
    try {
      const r = await req('POST', '/api/locate', { project: pid, mac: b.dataset.mac, output: +b.dataset.output });
      if (r && r.locate) liveLocate = r.locate;
      syncLocate();
      host.announce(T('locate_done', { name }));
    } catch (e) {
      host.toast(T('locate_failed', { msg: e && e.message ? e.message : '?' }), true);
    }
  }

  // ---------------------------------------------------------------- "Set up a space": the steps, from the open project
  // Shown at the top of Setup (Devices, the section Setup opens on) while a strip of the open project isn't mapped;
  // it can be folded away (per project). "Draw it" opens Mapping with that strip selected.
  function stripsOf(lay) {
    const tubes = (lay && lay.tubes) || [], count = {};
    tubes.forEach((t) => { count[t.mac] = (count[t.mac] || 0) + 1; });
    return tubes.map((t) => ({ key: t.mac + '|' + t.output, mac: t.mac, output: t.output, mapped: !!t.mapped,
      label: (t.name || t.mac) + (count[t.mac] > 1 ? ' · ' + T('strip_k', { n: t.output }) : '') }));
  }
  function drawStrip(key) {
    P.wantStrip = key;
    if (P.sub !== 'mapping') location.hash = '#setup/mapping'; else pendingStrip();
  }
  function pendingStrip() {
    const M = window.Mapping, key = P.wantStrip, id = P.open || P.onLights;
    if (P.wantRoom && M && P.sub === 'mapping' && M.loaded() && M.pid() === id) {
      P.wantRoom = false;
      setTimeout(() => M.focusRoom(), 0);              // (not rAF: it waits while the page is in the background)
    }
    if (!key || !M || P.sub !== 'mapping' || !M.loaded() || M.pid() !== id) return;
    P.wantStrip = null;
    setTimeout(() => { M.select(key); const m = $('setupPanelMapping'); if (m) m.scrollIntoView({ block: 'start' }); }, 0);
  }
  function goRoom() {                                  // Mapping's details hold the room fields, strips or not
    P.wantRoom = true;
    if (P.sub !== 'mapping') location.hash = '#setup/mapping'; else pendingStrip();
  }
  function goFixtures() {                              // Outputs > Patch: "Add fixtures", or "Add a universe" while there is none
    if (window.Outputs && window.Outputs.wantAdd) window.Outputs.wantAdd();
    location.hash = '#outputs/patch';
  }
  function goPatch(mac) {                              // Mapping: a fixture's pan and tilt are held in the Patch
    if (window.Outputs && window.Outputs.wantFixture) window.Outputs.wantFixture(mac);
    location.hash = '#outputs/patch';
  }
  function goSection(sub, focusId) {
    location.hash = sub === 'devices' ? '#setup' : '#setup/' + sub;
    if (focusId) setTimeout(() => { const box = $(focusId), t = box && !box.matches('input, button, select, [tabindex]') ? box.querySelector('input, button, select') || box : box; if (t) { t.scrollIntoView({ block: 'center' }); t.focus({ preventScroll: true }); } }, 60);
  }
  function renderCheck(d) {
    const box = $('setupCheck');
    if (!box) return;
    const id = P.open || P.onLights, lay = P.layout && P.layoutFor && P.layoutFor.startsWith(id + '|') ? P.layout : null;
    const strips = stripsOf(lay), mapped = strips.filter((t) => t.mapped).length;
    const show = !!(d && lay) && (!strips.length || mapped < strips.length) && P.sub === 'devices';   // (Mapping has its own list)
    box.hidden = !show;
    if (!show) return;
    const room = !!(lay.room && Array.isArray(lay.room.size));
    const steps = [                                     // (devices first: Mapping shows the room fields with or without strips)
      { k: 'dev', done: d.devices.length > 0, acts: d.id === 'office' ? [] : [[T('c_find'), () => goSection('devices', 'findBtn')],
        [T('c_net'), () => goSection('devices', 'addNet')], [T('c_virtual'), () => goSection('devices', 'devName')], [T('c_fixtures'), goFixtures]] },
      { k: 'room', done: room, acts: [[T('c_room_go'), goRoom]] },
      { k: 'map', done: strips.length > 0 && mapped === strips.length, acts: [] },
      { k: 'groups', done: !!(lay.groups && lay.groups.length), optional: true, acts: [[T('c_groups_go'), () => goSection('groups')]] },
      { k: 'try', done: !!P.tried[id], acts: [[T('c_try_go'), () => { P.tryArmed[id] = true; goSection('devices', 'setupFx'); }]] },
      { k: 'run', done: id === P.onLights, acts: [[T('c_run_go'), () => runOnLights(id)]] },
    ];
    const done = steps.filter((x) => x.done && !x.optional).length, total = steps.filter((x) => !x.optional).length;
    const sig = host.lang() + id + JSON.stringify(steps.map((x) => x.done)) + JSON.stringify(strips) + P.onLights + P.sub;
    $('setupCheckTitle').textContent = T('check_title');
    $('setupCheckProg').textContent = T('check_progress', { done, n: total });
    if (box.dataset.for !== id) {                       // folded: as the user left it, or by default once more than half is done
      const kept = host.store.get('setupCheck:' + id);
      box.dataset.for = id; box.open = kept != null ? kept !== '0' : done * 2 <= total;
    }
    const list = $('setupCheckList');
    list.setAttribute('aria-label', T('check_label'));
    if (list.dataset.sig === sig) return;
    list.dataset.sig = sig;
    const had = list.contains(document.activeElement) ? document.activeElement : null;
    const hadKey = had && had.closest('[data-step]') ? had.closest('[data-step]').dataset.step + '|' + (had.dataset.act || '') : null;
    const MAX = 12;
    list.replaceChildren(...steps.map((x) => el('li', { class: 'check-step' + (x.done ? ' is-done' : ''), 'data-step': x.k },
      el('span', { class: 'check-mark', 'aria-hidden': 'true' }, x.done ? svg('i-check') : null),
      el('div', { class: 'check-body' },
        el('p', { class: 'check-name' }, el('strong', { text: T('c_' + x.k) }), x.optional ? el('span', { class: 'check-opt', text: ' · ' + T('c_optional') }) : null,
          el('span', { class: 'sr-only', text: ', ' + T(x.done ? 'c_done' : 'c_todo') })),
        el('p', { class: 'hint check-text', text: T('c_' + x.k + '_text') }),
        x.k === 'map' && strips.length ? el('div', { class: 'check-strips' },
          el('p', { class: 'check-count', text: T('c_map_n', { m: mapped, n: strips.length }) }),
          el('ul', { class: 'check-strip-list' }, strips.slice().sort((a, b) => a.mapped - b.mapped).slice(0, MAX).map((t) => el('li', { class: 'check-strip' + (t.mapped ? ' is-mapped' : '') },
            el('span', { class: 'check-strip-name', text: t.label }),
            el('span', { class: 'check-strip-st', text: T(t.mapped ? 'c_mapped' : 'c_unmapped') }),
            locateButton(id, t.mac, t.output, { small: true, label: t.label }),
            el('button', { type: 'button', class: 'btn btn-small', 'data-act': 'draw-' + t.key, onclick: () => drawStrip(t.key) }, T(t.mapped ? 'c_redraw' : 'c_draw'))))),
          strips.length > MAX ? el('p', { class: 'hint', text: T('c_map_more', { n: strips.length - MAX }) }) : null) : null,
        x.acts.length ? el('div', { class: 'check-acts' }, x.acts.map(([label, fn], j) => el('button', { type: 'button', class: 'btn btn-small btn-ghost', 'data-act': 'a' + j, onclick: fn }, label))) : null))));
    if (hadKey) {
      const [k, a] = hadKey.split('|');
      const t = list.querySelector('[data-step="' + k + '"] [data-act="' + CSS.escape(a) + '"]');
      if (t) t.focus({ preventScroll: true });
    }
  }

  // ---------------------------------------------------------------- Devices
  function stripsText(x) {
    const n = (x.strips || []).length;
    return n + ' ' + (n === 1 ? T('strip') : T('strips')) + (n > 1 ? ' (' + x.strips.join(' + ') + ')' : '');
  }
  function renderDevices(d) {
    const list = $('setupDevList');
    if (!d) {                                           // still loading: don't claim it has no devices
      list.dataset.sig = '';
      list.replaceChildren(el('li', { class: 'empty-row', text: T('loading') }));
      return;
    }
    const devs = listed(d.devices), nFx = (d.devices || []).length - devs.length;   // DMX fixtures: one line, to the Patch
    const office = d.office || d.id === 'office';
    const ed = P.devEdit, typing = ed && ed.form && ed.form.contains(document.activeElement) ? document.activeElement : null;
    const sig = host.lang() + JSON.stringify(devs) + nFx + office + P.devBusy + (ed ? JSON.stringify([ed.mac, ed.what, ed.values ? ed.values.length : 0, ed.err]) : '');
    if (list.dataset.sig === sig) return;
    list.dataset.sig = sig;
    const busy = P.devBusy;
    list.replaceChildren(...(devs.length ? devs.map((x, i) => {
      const leds = (x.strips || []).reduce((a, b) => a + b, 0);
      const nm = x.name || x.mac;
      const net = isNet(x) && window.Outputs ? window.Outputs.netText(x) : null;
      const meta = T('dev_meta', { strips: stripsText(x), leds: leds === 1 ? T('leds_1') : T('leds_n', { n: fmt(leds) }) }) + (x.virtual ? '' : net ? [net.addr, net.uni].filter(Boolean).map((s) => ' · ' + s).join('') : ' · ' + (x.ip || T('no_ip')));
      const kind = el('span', { class: 'device-kind' + (x.virtual ? ' is-virtual' : ''), text: x.virtual ? T('virtual') : net ? net.kind : T('real') });
      if (office && !net) {
        return el('li', { class: 'device' }, el('div', { class: 'device-info' }, el('span', { class: 'device-name', text: nm }),
          el('span', { class: 'device-meta', text: meta }), devLocate(d.id, x)), kind);
      }
      const editName = ed && ed.mac === x.mac && ed.what === 'name';
      const editStrips = ed && ed.mac === x.mac && ed.what === 'strips';
      const editNet = ed && ed.mac === x.mac && ed.what === 'net';
      const mv = (dir) => {
        const off = busy || (dir < 0 ? i === 0 : i === devs.length - 1);
        return el('button', { type: 'button', class: 'icon-only dev-mv', 'data-act': dir < 0 ? 'up' : 'down',
          'aria-label': T(dir < 0 ? 'move_up' : 'move_down', { name: nm }), title: T('move_hint'),
          'aria-keyshortcuts': dir < 0 ? 'Alt+ArrowUp' : 'Alt+ArrowDown', 'aria-disabled': off ? 'true' : 'false',
          onclick: () => moveDev(x, dir) }, svg(dir < 0 ? 'i-up' : 'i-down'));
      };
      const nameBox = editName
        ? el('form', { class: 'dev-name-form', novalidate: true, onsubmit: (e) => { e.preventDefault(); saveName(x); } },
          el('input', { type: 'text', class: 'dev-name-in', 'data-act': 'name-in', maxlength: '60', autocomplete: 'off', value: ed.value,
            'aria-label': T('name_of', { name: nm }), 'aria-describedby': 'devEditErr', 'aria-invalid': ed.err ? 'true' : 'false',
            oninput: (e) => { ed.value = e.target.value; },
            onkeydown: (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelEdit(x, 'rename'); } } }),
          el('button', { type: 'submit', class: 'btn btn-small btn-primary' }, T('save_name')),
          el('button', { type: 'button', class: 'btn btn-small btn-ghost', onclick: () => cancelEdit(x, 'rename') }, T('cancel')),
          ed.err ? el('p', { class: 'form-error', id: 'devEditErr', role: 'alert', text: ed.err }) : null)
        : el('span', { class: 'device-name', text: nm });
      return el('li', { class: 'device dev-row' + (editName || editStrips || editNet ? ' is-editing' : ''), 'data-mac': x.mac,
        onkeydown: (e) => {
          if (!office && e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !(e.target.matches && e.target.matches('input'))) {
            e.preventDefault(); moveDev(x, e.key === 'ArrowUp' ? -1 : 1);
          }
        } },
      office ? null : el('div', { class: 'dev-move' }, mv(-1), mv(1)),
      el('div', { class: 'device-info' }, nameBox, el('span', { class: 'device-meta', text: meta }),
        net && net.needs && !editNet ? el('button', { type: 'button', class: 'link-btn dev-set-addr', 'aria-label': net.needs + ': ' + nm, onclick: () => startEdit(x, 'net', 'ip') }, net.needs) : null,
        devLocate(d.id, x)),
      kind,
      el('div', { class: 'dev-acts' },
        editName || net ? null : el('button', { type: 'button', class: 'icon-only', 'data-act': 'rename', 'aria-label': T('rename_of', { name: nm }), title: T('rename_dev'),
          onclick: () => startEdit(x, 'name') }, svg('i-edit')),
        net ? el('button', { type: 'button', class: 'btn btn-ghost dev-leds', 'data-act': 'net', 'aria-expanded': String(!!editNet),
          'aria-label': net.edit + ': ' + nm, onclick: () => (editNet ? cancelEdit(x, 'net') : startEdit(x, 'net')) }, net.edit) : null,
        x.virtual ? el('button', { type: 'button', class: 'btn btn-ghost dev-leds', 'data-act': 'leds', 'aria-expanded': String(!!editStrips),
          'aria-label': T('leds_of', { name: nm }), onclick: () => (editStrips ? cancelEdit(x, 'leds') : startEdit(x, 'strips')) }, T('leds_edit')) : null,
        el('button', { type: 'button', class: 'icon-only icon-danger', 'data-act': 'remove', 'aria-label': T('remove') + ': ' + nm, title: T('remove'),
          onclick: () => removeDevice(x) }, svg('i-trash'))),
      editStrips ? stripsForm(x, ed) : editNet ? ed.form : null);
    }) : nFx ? [] : [el('li', { class: 'empty-row', text: T('no_devices2') })]),
    nFx ? el('li', { class: 'empty-row dev-fx-line' }, T(nFx === 1 ? 'fx_line_1' : 'fx_line', { n: fmt(nFx) }) + ' ', phoneMq.matches ? el('a', { href: '#outputs', text: T('fx_line_phone') }) : el('a', { href: '#outputs/patch', text: T('fx_line_go') })) : '');   // (a phone has the Patch's status, not the Patch)
    restoreDevFocus();
    if (typing && typing.isConnected) typing.focus({ preventScroll: true });   // the list was rebuilt around the form
  }
  function stripsForm(x, ed) {
    const n = ed.values.length;
    return el('form', { class: 'dev-strips-form', novalidate: true, onsubmit: (e) => { e.preventDefault(); saveStrips(x); } },
      el('p', { class: 'mini-title', text: T('leds_title') }),
      el('div', { class: 'dev-strip-ins' }, ed.values.map((v, k) => el('label', { class: 'field' }, el('span', { text: T('strip_k', { n: k + 1 }) }),
        el('input', { type: 'number', min: '1', max: '2000', step: '1', inputmode: 'numeric', value: String(v), 'data-act': 'strip-' + k,
          'aria-describedby': 'devStripsErr', 'aria-invalid': ed.err && (ed.errAt == null || ed.errAt === k) ? 'true' : 'false',
          oninput: (e) => { ed.values[k] = e.target.value; },
          onkeydown: (e) => { if (e.key === 'Escape') { e.preventDefault(); cancelEdit(x, 'leds'); } } })))),
      el('div', { class: 'dev-strip-btns' },
        el('button', { type: 'button', class: 'link-btn', 'data-act': 'add-strip', 'aria-disabled': n >= 8 ? 'true' : 'false', title: n >= 8 ? T('strips_range') : null,
          onclick: () => { if (n >= 8) return; ed.values.push(ed.values[n - 1] || 300); P.devFocus = { mac: x.mac, act: 'strip-' + n }; renderDevices(P.data); } }, T('add_strip')),
        el('button', { type: 'button', class: 'link-btn', 'data-act': 'rm-strip', 'aria-disabled': n <= 1 ? 'true' : 'false',
          onclick: () => { if (n <= 1) return; ed.values.pop(); P.devFocus = { mac: x.mac, act: 'rm-strip' }; renderDevices(P.data); } }, T('remove_strip'))),
      el('p', { class: 'hint', text: T('leds_note') }),
      ed.err ? el('p', { class: 'form-error', id: 'devStripsErr', role: 'alert', text: ed.err }) : null,
      el('div', { class: 'dev-form-acts' },
        el('button', { type: 'submit', class: 'btn btn-small btn-primary' }, T('save_leds')),
        el('button', { type: 'button', class: 'btn btn-small btn-ghost', onclick: () => cancelEdit(x, 'leds') }, T('cancel'))));
  }
  function restoreDevFocus() {
    const f = P.devFocus;
    if (!f) return;
    const row = $('setupDevList').querySelector('[data-mac="' + CSS.escape(f.mac) + '"]');
    if (!row) return;
    let b = row.querySelector('[data-act="' + f.act + '"]');
    if (b && b.getAttribute('aria-disabled') === 'true' && (f.act === 'up' || f.act === 'down')) b = row.querySelector('[data-act="' + (f.act === 'up' ? 'down' : 'up') + '"]');
    if (b) { b.focus(); if (b.select && f.act === 'name-in') b.select(); }
    P.devFocus = null;
  }
  async function startEdit(x, what, field) {
    if (P.devBusy) return;
    if (P.devEdit && P.devEdit.form) {
      if (P.devEdit.mac === x.mac && what === 'net') return;           // (already open: Outputs asked for it again)
      if (!(await formOk()) || P.devBusy) return;
    }
    if (what === 'net') {                               // the form keeps its own values and focus
      P.devEdit = { mac: x.mac, what, form: netEditForm(x) };
      renderDevices(P.data);
      const usb = x.protocol === 'usbdmx', addr = usb ? 'port' : 'ip';     // (a USB DMX interface: its port is the address)
      if (field === 'ip') field = addr;
      const f = P.devEdit.form.querySelector('[data-k="' + (field || ((usb ? x.port : x.ip) || x.protocol === 'sacn' && !x.address_dropped ? 'name' : addr)) + '"]');
      if (f) f.focus();
      return;
    }
    P.devEdit = what === 'name' ? { mac: x.mac, what, value: x.name || '' } : { mac: x.mac, what, values: (x.strips || [300]).slice() };
    P.devFocus = { mac: x.mac, act: what === 'name' ? 'name-in' : 'strip-0' };
    renderDevices(P.data);
  }
  function cancelEdit(x, act) {
    P.devEdit = null;
    P.devFocus = { mac: x.mac, act };
    renderDevices(P.data);
  }
  // one device change at a time; the project comes back, then its layout (the mapping follows its strips)
  async function devCall(method, path, body) {
    const id = P.open || P.onLights;
    if (P.devBusy) { P.devErr = T('busy_dev'); renderSetup(); return { ok: false }; }
    P.devBusy = true; P.devErr = null;
    const live = $('devLive'); if (live) live.textContent = '';   // an old "moved" line doesn't outlive the next action
    try {
      const d = await req(method, '/api/projects/' + encodeURIComponent(id) + path, body);
      if (P.open === id || (P.open == null && id === P.onLights)) { P.data = d; await loadLayout(id, d); }
      refreshList();
      return { ok: true, d };
    } catch (ex) {
      return { ok: false, err: ex.message || String(ex) };
    } finally { P.devBusy = false; }
  }
  async function moveDev(x, dir) {
    // the list leaves the DMX fixtures out: the move goes to the next listed device's place in the whole list
    const all = P.data ? P.data.devices : [], devs = listed(all);
    const i = devs.findIndex((d) => d.mac === x.mac), j = i + dir;
    if (i < 0 || j < 0 || j >= devs.length || P.devBusy) return;
    const to = all.findIndex((d) => d.mac === devs[j].mac);
    if (to < 0) return;
    P.devFocus = { mac: x.mac, act: dir < 0 ? 'up' : 'down' };
    const r = await devCall('POST', '/devices/' + encodeURIComponent(x.mac) + '/move', { to });
    if (!r.ok) P.devErr = r.err ? T('dev_err', { msg: r.err }) : P.devErr;
    else $('devLive').textContent = T('moved', { name: x.name || x.mac, n: j + 1, total: devs.length });
    P.devFocus = P.devFocus || { mac: x.mac, act: dir < 0 ? 'up' : 'down' };
    renderSetup();
  }
  async function saveName(x) {
    const ed = P.devEdit;
    if (!ed) return;
    const name = ed.value.trim();
    if (!name) { ed.err = T('name_needed'); P.devFocus = { mac: x.mac, act: 'name-in' }; renderDevices(P.data); return; }
    if (name === x.name) { cancelEdit(x, 'rename'); return; }
    const r = await devCall('PATCH', '/devices/' + encodeURIComponent(x.mac), { name });
    if (r.ok) {
      P.devEdit = null; P.devFocus = { mac: x.mac, act: 'rename' };
      const nd = r.d.devices.find((d) => d.mac === x.mac);
      host.toast(T('renamed_dev', { name: nd ? nd.name : name }));
    } else { if (P.devEdit) P.devEdit.err = r.err || T('busy_dev'); P.devFocus = { mac: x.mac, act: 'name-in' }; }
    renderSetup();
  }
  async function saveStrips(x) {
    const ed = P.devEdit;
    if (!ed) return;
    const vals = ed.values.map((v) => Number(v));
    const bad = vals.findIndex((v) => !(Number.isInteger(v) && v >= 1 && v <= 2000));
    if (bad >= 0) { ed.err = T('leds_range'); ed.errAt = bad; P.devFocus = { mac: x.mac, act: 'strip-' + bad }; renderDevices(P.data); return; }
    if (!(vals.length >= 1 && vals.length <= 8)) { ed.err = T('strips_range'); ed.errAt = null; renderDevices(P.data); return; }
    const r = await devCall('PATCH', '/devices/' + encodeURIComponent(x.mac), { strips: vals });
    if (r.ok) {
      P.devEdit = null; P.devFocus = { mac: x.mac, act: 'leds' };
      host.toast(T('leds_saved', { name: x.name || x.mac, n: fmt(vals.reduce((a, b) => a + b, 0)) }));
    } else { if (P.devEdit) { P.devEdit.err = r.err || T('busy_dev'); P.devEdit.errAt = null; } P.devFocus = { mac: x.mac, act: 'strip-0' }; }
    renderSetup();
  }

  async function addVirtual(e) {
    e.preventDefault();
    const id = P.open || P.onLights;
    const name = $('devName').value.trim();
    const n = Math.round(Number($('devStrips').value)), leds = Math.round(Number($('devLeds').value));
    const err = $('addError');
    const fields = { devName: !name, devStrips: !(n >= 1 && n <= 8), devLeds: !(leds >= 1 && leds <= 2000) };
    for (const [f, isBad] of Object.entries(fields)) {
      $(f).setAttribute('aria-describedby', 'addError');
      if (isBad) $(f).setAttribute('aria-invalid', 'true'); else $(f).removeAttribute('aria-invalid');
    }
    const badField = Object.keys(fields).find((f) => fields[f]);
    if (badField) {
      err.textContent = T({ devName: 'name_needed', devStrips: 'strips_range', devLeds: 'leds_range' }[badField]);
      err.hidden = false; $(badField).focus(); return;
    }
    err.hidden = true;
    if ($('devLive')) $('devLive').textContent = '';
    if (P.adding) return;                               // busy, but the button keeps the focus (no disabled)
    P.adding = true;
    $('addBtn').setAttribute('aria-disabled', 'true');
    try {
      const d = await req('POST', '/api/projects/' + encodeURIComponent(id) + '/devices', { name, strips: Array(n).fill(leds) });
      $('devName').value = '';
      host.toast(T('added', { name: d.device.name }));   // the toast is a live region: announced once
      if (P.open === id) { P.data = d; await loadLayout(id, d); renderSetup(); }
      refreshList();
      $('devName').focus();
    } catch (ex) { err.textContent = ex.message; err.hidden = false; } finally { P.adding = false; $('addBtn').removeAttribute('aria-disabled'); }
  }

  async function removeDevice(x) {
    const id = P.open || P.onLights;
    const ok = await ask({ title: T('remove_title', { name: x.name || x.mac }), text: T(id === 'office' ? 'remove_text_office' : 'remove_text'), go: T('remove'), danger: true });
    if (!ok) return;
    const macs = [...$('setupDevList').querySelectorAll('.dev-row')].map((r) => r.dataset.mac);
    const at = macs.indexOf(x.mac);
    const r = await devCall('DELETE', '/devices/' + encodeURIComponent(x.mac));
    if (!r.ok) { P.devErr = r.err ? T('dev_err', { msg: r.err }) : P.devErr; renderSetup(); return; }
    (P.scan.found || []).forEach((f) => { if (f.mac === x.mac && P.scan.pid === id) f.in_project = false; });
    if (P.devEdit && P.devEdit.mac === x.mac) P.devEdit = null;
    renderSetup();
    // focus stays where the row was: the next device's remove button, else the one before, else the add form
    const rows = [...$('setupDevList').querySelectorAll('.dev-row')];
    const near = rows[Math.min(Math.max(at, 0), rows.length - 1)];
    const b = near && near.querySelector('[data-act="remove"]');
    (b || (id === 'office' ? $('addNet').querySelector('input') : $('devName')) || $('setupDevTitle')).focus();
  }

  // ---- "Find devices on the network": a read-only LAN scan, then Add per controller
  async function findDevices() {
    const id = P.open || P.onLights;
    if (P.scan.state === 'busy' || id === 'office') return;
    P.scan = { state: 'busy', found: [], err: null, pid: id };
    renderFind();
    try {
      const d = await req('POST', '/api/projects/' + encodeURIComponent(id) + '/devices/scan');
      if ((P.open || P.onLights) !== id) return;
      P.scan = { state: 'done', found: Array.isArray(d.found) ? d.found : [], pid: id };
    } catch (ex) {
      if ((P.open || P.onLights) !== id) return;
      P.scan = { state: 'error', found: [], err: ex.message || String(ex), pid: id };
    }
    renderFind();
  }
  function renderFind() {
    if (!$('findBtn')) return;
    const sc = P.scan, id = P.open || P.onLights;
    const mine = sc.pid === id;
    const state = mine ? sc.state : 'idle';
    $('findTitle').textContent = T('find_title');
    $('findHint').textContent = T('find_hint');
    $('findBtnText').textContent = state === 'busy' ? T('finding_btn') : state === 'idle' ? T('find') : T('find_again');
    $('findBtn').setAttribute('aria-disabled', state === 'busy' ? 'true' : 'false');
    $('findBtn').classList.toggle('is-busy', state === 'busy');
    const status = $('findStatus');
    const n = mine ? sc.found.length : 0;
    status.classList.toggle('form-error', state === 'error');
    status.textContent = state === 'busy' ? T('finding') : state === 'error' ? T('find_err', { msg: sc.err })
      : state === 'done' ? (n === 0 ? T('found_0') : n === 1 ? T('found_1') : T('found_n', { n })) : '';
    const list = $('foundList2');
    list.hidden = !(state === 'done' && n);
    const sig = host.lang() + JSON.stringify(mine ? sc.found.map((f) => [f.mac, f.name, f.ip, f.strips, f.in_project, f.in_office, f.adding, f.err]) : []);
    if (list.dataset.sig === sig) return;
    list.dataset.sig = sig;
    const had = list.contains(document.activeElement) ? document.activeElement.dataset.mac : null;
    list.replaceChildren(...(state === 'done' ? sc.found.map((f) => {
      const nm = f.name || f.mac;
      const off = f.in_project || f.adding;
      return el('li', { class: 'device found' },
        el('div', { class: 'device-info' },
          el('span', { class: 'device-name', text: nm }),
          el('span', { class: 'device-meta', text: T('found_meta', { ip: f.ip || T('no_ip'), strips: stripsText(f), leds: fmt(f.leds || 0) }) }),
          f.in_office ? el('span', { class: 'found-tag', text: T('in_office', { office: officeName() }) }) : null,
          f.err ? el('span', { class: 'form-error', role: 'alert', text: f.err }) : null),
        el('button', { type: 'button', class: 'btn btn-small' + (f.in_project ? ' btn-ghost' : ''), 'data-mac': f.mac,
          'aria-disabled': off ? 'true' : 'false', 'aria-label': f.in_project ? nm + ': ' + T('in_project') : T('add_found_of', { name: nm }),
          onclick: () => { if (!off) addFound(f); } }, f.in_project ? T('in_project') : f.adding ? T('loading') : T('add_found')));
    }) : []));
    if (had) { const b = list.querySelector('[data-mac="' + CSS.escape(had) + '"]'); if (b) b.focus(); }
  }
  async function addFound(f) {
    const id = P.open || P.onLights;
    f.adding = true; f.err = null; renderFind();
    try {
      const d = await req('POST', '/api/projects/' + encodeURIComponent(id) + '/devices/real', { mac: f.mac });
      f.in_project = true;
      host.toast(T('added_real', { name: (d.device && d.device.name) || f.name || f.mac }));
      if (P.open === id || (P.open == null && id === P.onLights)) { P.data = d; await loadLayout(id, d); renderSetup(); }
      refreshList();
    } catch (ex) { f.err = ex.message || String(ex); }
    finally { f.adding = false; renderFind(); }
  }

  // ---------------------------------------------------------------- unsaved changes
  const TLd = () => !!(window.Timeline && window.Timeline.isDirty && window.Timeline.isDirty());
  const OUd = () => !!(window.Outputs && window.Outputs.isDirty());
  const PEd = () => !!(window.ProjectionEditor && window.ProjectionEditor.isDirty());
  const LMd = () => !!(window.OffLimits && window.OffLimits.isDirty());
  function unsaved() { return !!(PEd() || LMd() || (window.Mapping && window.Mapping.isDirty()) || (window.Groups && window.Groups.isDirty()) || (window.Inputs && window.Inputs.isDirty && window.Inputs.isDirty()) || OUd() || TLd()); }
  function dirtyNames() {
    const of = (M) => (M && M.isDirty && M.isDirty() ? M.dirtyNames() : []);
    return [window.Mapping && window.Mapping.isDirty() ? T('sec_mapping') : null, window.Groups && window.Groups.isDirty() ? T('sec_groups') : null, LMd() ? T('sec_limits') : null].filter(Boolean)
      .concat(of(window.ProjectionEditor), of(window.Inputs), of(window.Outputs), of(window.Timeline));
  }
  function dirtyList() { const n = dirtyNames(); return n.length < 2 ? n.join('') : n.slice(0, -1).join(', ') + ' ' + T('and') + ' ' + n[n.length - 1]; }
  function askUnsaved() {
    return new Promise((resolve) => {
      const m = window.Mapping && window.Mapping.isDirty(), g = window.Groups && window.Groups.isDirty();
      const inp = (PEd() ? window.ProjectionEditor.dirtyNames() : []).concat(window.Inputs && window.Inputs.isDirty && window.Inputs.isDirty() ? window.Inputs.dirtyNames() : [])
        .concat(OUd() ? window.Outputs.dirtyNames() : [], TLd() ? window.Timeline.dirtyNames() : []);
      const names = [m ? T('sec_mapping') : null, g ? T('sec_groups') : null, LMd() ? T('sec_limits') : null].concat(inp).filter(Boolean);
      const text = m && g && names.length === 2 ? T('unsaved_both') : names.length > 1
        ? T('unsaved_many', { list: names.slice(0, -1).join(', '), last: names[names.length - 1] }) : T('unsaved_text', { what: names[0] || T('sec_mapping') });
      const err = el('p', { class: 'form-error', role: 'alert', hidden: true });
      const d = el('dialog', { class: 'proj-dialog', 'aria-labelledby': 'projUnsavedTitle', 'aria-describedby': 'projUnsavedText' });
      const done = (v) => { d.close(); d.remove(); resolve(v); };
      const keep = el('button', { type: 'button', class: 'btn btn-ghost', text: T('keep_editing'), onclick: () => done(false) });
      const toss = el('button', { type: 'button', class: 'btn btn-danger-ghost', text: T('discard_go'),
        onclick: () => { if (window.Mapping) window.Mapping.discard(); if (window.Groups) window.Groups.discard(); if (LMd()) window.OffLimits.discard(); if (window.Inputs && window.Inputs.discard) window.Inputs.discard(); if (PEd()) window.ProjectionEditor.discard(); if (OUd()) window.Outputs.discard(); if (window.Timeline && window.Timeline.discard) window.Timeline.discard(); done(true); } });
      const saveB = el('button', { type: 'button', class: 'btn btn-primary', text: T('save_go'), onclick: async () => {
        if (saveB.getAttribute('aria-disabled') === 'true') return;
        saveB.setAttribute('aria-disabled', 'true');
        const okP = !PEd() || await window.ProjectionEditor.save();
        const okM = okP && (!window.Mapping || !window.Mapping.isDirty() || await window.Mapping.save());
        const okG = okM && (!window.Groups || !window.Groups.isDirty() || await window.Groups.save());
        const okL = okG && (!LMd() || await window.OffLimits.save());
        const okI = okL && (!window.Inputs || !window.Inputs.isDirty || !window.Inputs.isDirty() || await window.Inputs.save());
        const okO = okI && (!OUd() || await window.Outputs.save());
        const okT = okO && (!TLd() || await window.Timeline.save());
        if (okP && okM && okG && okL && okI && okO && okT) { done(true); return; }
        const msg = (!okP && window.ProjectionEditor.saveError()) || (!okM && window.Mapping.saveError()) || (!okG && window.Groups && window.Groups.saveError()) || (!okL && window.OffLimits && window.OffLimits.saveError()) || (!okI && window.Inputs && window.Inputs.saveError && window.Inputs.saveError())
          || (okI && !okO && window.Outputs.saveError()) || (window.Timeline && window.Timeline.saveError && window.Timeline.saveError()) || '?';
        err.textContent = T('unsaved_err', { msg }); err.hidden = false; saveB.removeAttribute('aria-disabled');
      } });
      d.append(el('div', { class: 'proj-dialog-body' },
        el('h2', { id: 'projUnsavedTitle', text: T('unsaved_title') }),
        el('p', { class: 'proj-dialog-text', id: 'projUnsavedText', text }),
        err,
        el('div', { class: 'proj-dialog-actions' }, keep, toss, saveB)));
      d.addEventListener('cancel', (e) => { e.preventDefault(); done(false); });
      document.body.append(d);
      d.showModal();
      keep.focus();
    });
  }

  // ---------------------------------------------------------------- the 3D view (one, moved between the sections)
  function currentLayout() {
    const id = P.open || P.onLights;
    const M = window.Mapping, F = window.OffLimits;
    const lay = (M && M.loaded() && M.pid() === id && M.viewLayout()) || P.layout;
    return lay && F && F.pid() === id && F.areas().length ? Object.assign({}, lay, { limits: F.areas() }) : lay;     // (the draft's areas)
  }
  function placeView() {
    if (window.Mapping && window.Mapping.bindView) window.Mapping.bindView(P.view && P.sub === 'mapping' ? P.view : null);   // (select and move tubes there)
    if (!P.viewHost) { pendingStrip(); return; }          // (no view yet, a project without strips: the room fields still wait)
    const slot = P.sub === 'mapping' && window.Mapping ? window.Mapping.slot() : P.sub === 'groups' && window.Groups ? window.Groups.slot() : P.sub === 'limits' && window.OffLimits ? window.OffLimits.slot() : $('setupFrame');
    if (slot && P.viewHost.parentNode !== slot) {
      slot.append(P.viewHost);
      requestAnimationFrame(() => { if (P.view) P.view.resize(); });
    }
    pendingStrip();
  }
  function dropView() {
    if (window.Mapping && window.Mapping.bindView) window.Mapping.bindView(null);
    if (P.viewRO) { P.viewRO.disconnect(); P.viewRO = null; }
    if (P.view) { P.view.destroy(); P.view = null; }
    if (P.viewHost) { P.viewHost.remove(); P.viewHost = null; }
  }
  // a new layout without moving the camera (View3D.setLayout re-frames; keep what the user looked at)
  // ... unless the lights now take up a quite different part of the room (a first strip far away, most of them
  // gone): then frame them again, or they could be off screen
  function layoutBox(lay) {
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (const t of lay.tubes || []) {
      const p = Array.isArray(t.xyz) ? t.xyz : [];
      for (let i = 0; i + 2 < p.length; i += 3) for (let a = 0; a < 3; a++) { const v = +p[i + a] || 0; if (v < mn[a]) mn[a] = v; if (v > mx[a]) mx[a] = v; }
    }
    if (!isFinite(mn[0])) return null;
    const c = mn.map((v, a) => (v + mx[a]) / 2);
    return { c, d: Math.max(0.5, Math.hypot(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2])) };
  }
  function movedFar(a, b) {
    if (!a || !b) return !!(a || b);
    const r = b.d / a.d;
    return r > 1.5 || r < 1 / 1.5 || Math.hypot(b.c[0] - a.c[0], b.c[1] - a.c[1], b.c[2] - a.c[2]) > 0.5 * Math.max(a.d, b.d);
  }
  function setLayoutKeep(lay, reframe) {
    const box = layoutBox(lay);
    if (!reframe && movedFar(P.frameBox, box)) reframe = true;
    if (reframe) { P.frameBox = box; P.framedAt = performance.now(); }
    const dbg = P.view && P.view._debug;
    const cam = !reframe && dbg && dbg.cam ? Object.assign({}, dbg.cam) : null;
    P.view.setLayout(lay);
    showAreas();                                        // (the draft's, and the chosen one)
    if (cam) { Object.assign(dbg.cam, cam); Object.assign(dbg.goal, cam); }
    if (P.sub === 'groups') applyGroupFrame();
  }
  function mountView(reframe) {
    if (!window.View3D) return;
    const lay = currentLayout();
    if (!lay || !lay.tubes || !lay.tubes.length) { dropView(); renderSetup(); return; }
    if (P.view) { setLayoutKeep(lay, reframe); placeView(); return; }
    if (P.viewHost) P.viewHost.remove();
    P.viewHost = el('div', { class: 'v3d-host' });
    placeView();
    let settings = null;
    try { settings = JSON.parse(host.store.get('v3dSim') || 'null'); } catch (e) { settings = null; }
    let view;
    try {
      view = window.View3D.mount(P.viewHost, { layout: lay, settings: settings || undefined, strings: host.v3Strings(), hint: true,
        roomHeight: lay.room && lay.room.height ? lay.room.height : undefined,
        onSettingsChange: (s) => host.store.set('v3dSim', JSON.stringify(s)), onLost: () => {} });
    } catch (e) { view = { supported: false }; }
    if (!view.supported) { P.viewHost.replaceChildren(el('p', { class: 'hint', text: 'WebGL2' })); return; }
    P.view = view;
    if (window.Mapping && window.Mapping.bindView && P.sub === 'mapping') window.Mapping.bindView(view);
    P.frameBox = layoutBox(lay);
    P.framedAt = performance.now(); P.hostSize = null;
    if (window.ResizeObserver) { P.viewRO = new ResizeObserver(hostResized); P.viewRO.observe(P.viewHost); }
    setTimeout(hostResized, 0);                         // also without the observer (it pauses in background tabs)
    P.viewHost.setAttribute('role', 'group');
    P.viewHost.setAttribute('aria-label', T('preview_label', { name: nameOf(P.open || P.onLights) }));
    if (P.sub === 'groups') applyGroupFrame();
    showAreas();
  }
  // The view's box changed shape (the Mapping 3D tab shown, a narrow side pane, a window resize): frame the
  // lights again, unless the user moved the camera since the last framing (then it stays theirs)
  function hostResized() {
    if (!P.view || !P.viewHost) return;
    const r = P.viewHost.getBoundingClientRect();
    if (r.width < 40 || r.height < 40) return;          // hidden: wait until it shows
    const prev = P.hostSize;
    P.hostSize = [r.width, r.height];
    if (prev && Math.abs(r.width - prev[0]) < prev[0] * 0.12 && Math.abs(r.height - prev[1]) < prev[1] * 0.12) return;
    const moved = P.view.interactedAt ? P.view.interactedAt() : 0;
    if (moved > (P.framedAt || 0)) return;
    P.view.resize();
    P.view.frameAll();
    P.framedAt = performance.now();
  }
  let geoTimer = 0;
  function geometryChanged() {                          // the mapping draft moved something: the 3D view follows
    if (window.Groups) window.Groups.refresh();
    if (window.OffLimits) window.OffLimits.refresh();
    clearTimeout(geoTimer);
    geoTimer = setTimeout(() => {
      const lay = currentLayout();
      if (!lay || !lay.tubes || !lay.tubes.length) return;
      if (P.view) setLayoutKeep(lay, false); else mountView(true);
    }, 30);
  }
  // Off limits: the draft's areas in the 3D view; for the project on the lights it shows them as they are now, with the heads
  // that are dark (elsewhere in Setup the view is a preview of an effect, and no head is)
  const followsLights = () => P.sub === 'limits' && (P.open || P.onLights) === P.onLights && P.onLights !== 'office';
  function showAreas() {
    const F = window.OffLimits, here = P.sub === 'limits';
    if (P.view && F && F.pid() === (P.open || P.onLights)) P.view.setAreas(F.areas(), here ? F.chosen() : null);
  }
  function followLights(m) {
    if (!P.view || !window.OffLimits) return;
    const on = P.visible && followsLights();
    if (m && m.heads) P.heads = m.heads;
    const heads = on ? P.heads || null : null, dark = on ? window.OffLimits.dark() : null;
    if (P.headsIn !== heads || P.darkIn !== dark || P.followed !== P.view) {
      const was = P.followed === P.view;
      if (heads || (was && P.headsIn)) P.view.setHeads(heads);
      if (dark || (was && P.darkIn)) P.view.setDark(dark);
      P.headsIn = heads; P.darkIn = dark; P.followed = P.view;
    }
    if (on && m && Array.isArray(m.strips) && m.strips.length) P.view.setFrame(m.strips);
  }
  function applyGroupFrame() {
    syncGroupMode();
    if (P.view && P.sub === 'groups' && window.Groups) P.view.setFrame(window.Groups.frame());
  }
  // Groups shows the groups' colours: a view mode that hides colours (Structure, LED index, heat) is swapped
  // for Lit while there, without saving it; the chosen mode comes back in the other sections
  function syncGroupMode() {
    if (!P.view || !P.view.setMode || !P.view.getSettings) return;
    const m = P.view.getSettings().mode;
    if (P.sub === 'groups' && P.visible) { if (m !== 'lit' && m !== 'flat') { P.modeBefore = m; P.view.setMode('lit'); } }
    else if (P.modeBefore) { if (m === 'lit') P.view.setMode(P.modeBefore); P.modeBefore = null; }
  }

  // One frame request at a time, spaced by at least 3x what the last one took (a big project previews
  // slower instead of crowding the lights' own render loop), at most 3 s each, backing off to 1.5 s while
  // the server can't be reached. The Groups section shows the groups' colours instead (no requests).
  function tick() {
    clearTimeout(P.timer);
    if (!P.visible || document.hidden) return;
    const id = P.open || P.onLights;
    if (P.sub === 'groups' || P.sub === 'projection' || P.sub === 'assistant' || followsLights() || (P.sub === 'limits' && id === 'office')) { P.timer = setTimeout(tick, 400); return; }   // (no simulated frames there)
    // while a tube is dragged on the plan, frames wait: the drag gets the whole of the page's time
    if (P.sub === 'mapping' && window.Mapping && window.Mapping.interacting && window.Mapping.interacting()) { P.timer = setTimeout(tick, 250); return; }
    if (P.busy || !(P.view || P.sub === 'mapping') || !P.fx || host.remote() || !P.layoutFor || !P.layoutFor.startsWith(id + '|')) {
      P.timer = setTimeout(tick, 100);
      return;
    }
    P.busy = true;
    const t0 = performance.now();
    const ctl = new AbortController();
    const kill = setTimeout(() => ctl.abort(), 3000);
    let wait = 100;
    req('POST', '/api/projects/' + encodeURIComponent(id) + '/frame', { fx: P.fx, client: P.client }, null, ctl.signal)
      .then((d) => {
        wait = Math.max(100, 3 * (performance.now() - t0));
        if (P.open !== id && !(P.open == null && id === P.onLights)) return;
        if (d && Array.isArray(d.tubes) && P.sub !== 'groups' && !followsLights()) {
          if (P.view) P.view.setFrame(d.tubes);
          if (P.view && P.tryArmed[id] && !P.tried[id] && !d.error) { P.tried[id] = true; renderCheck(P.data && P.data.id === id ? P.data : null); }
          if (window.Mapping && P.sub === 'mapping') window.Mapping.setColours(d.tubes);
        }
        const msg = d && d.error ? d.error : null;
        if (msg !== P.err) { P.err = msg; renderSetup(); }
      })
      .catch((e) => {
        wait = 1500;
        const msg = e.status ? (e.message || String(e.status)) : T('offline');      // no status: not reached
        if (msg !== P.err) { P.err = msg; renderSetup(); }
      })
      .finally(() => {
        clearTimeout(kill);
        P.busy = false;
        if (P.visible && !document.hidden) P.timer = setTimeout(tick, wait);
      });
  }

  // ---------------------------------------------------------------- what the Groups section says about effects
  // Which of the open project's effects draw in groups (a Group node, or the Output node's group): for the
  // project on the lights from /api/state, for another one from its export (fetched once per effect list).
  const usesGroups = (g) => !!(g && Array.isArray(g.nodes) && g.nodes.some((n) => n && (n.type === 'group' || n.type === 'output') && n.params && n.params.group));
  const groupFx = { key: null, names: [], busy: false };
  function groupInfo() {
    const id = P.open || P.onLights;
    const onLights = id === P.onLights;
    let uses = [];
    if (onLights) {
      const S = host.state();
      uses = ((S && S.fx) || []).filter((f) => f && !f.builtin && f.scene === 'graph' && usesGroups(f.graph)).map((f) => f.name);
    } else {
      const graphs = ((P.data && P.data.id === id && P.data.effects) || []).filter((f) => f.scene === 'graph');
      const key = id + '|' + graphs.map((f) => f.id).join(',');
      if (!graphs.length) uses = [];
      else if (groupFx.key === key) uses = groupFx.names;
      else if (!groupFx.busy) {
        groupFx.busy = true;
        req('GET', '/api/projects/' + encodeURIComponent(id) + '/export')
          .then((doc) => {
            const custom = (doc && doc.fx && doc.fx.custom) || [];
            groupFx.key = key;
            groupFx.names = custom.filter((f) => f && f.scene === 'graph' && usesGroups(f.graph)).map((f) => f.name);
          })
          .catch(() => { groupFx.key = key; groupFx.names = []; })
          .finally(() => { groupFx.busy = false; if (window.Groups && window.Groups.setInfo) window.Groups.setInfo(); });
      }
    }
    return { onLights, uses };
  }
  function groupInfoSig() {
    const S = host.state();
    const fx = ((S && S.fx) || []).filter((f) => f && !f.builtin && f.scene === 'graph').map((f) => f.id + ':' + usesGroups(f.graph));
    return (P.open || P.onLights) + '|' + P.onLights + '|' + fx.join(',');
  }

  // ---------------------------------------------------------------- the host's hooks
  let lastOnLights = null, lastDevs = null;
  if (window.Tips) window.Tips.add('projects', STR);      // (hover help)
  window.Projects = {
    viewShown() { hostResized(); },                   // the Mapping 3D tab was just shown: frame it if it changed shape
    init(h) {
      host = h;
      P.open = (host.pop && host.pop.project) || host.store.get('project') || null;     // (a window of its own keeps the project it was opened for)
      buildSwitcher();
      buildSetup();
      renderSwitcher();
      renderSetup();
      document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
      window.addEventListener('beforeunload', (e) => { if (unsaved() || (P.devEdit && P.devEdit.form && P.devEdit.form.isDirty())) { e.preventDefault(); e.returnValue = ''; } });
    },
    onState() {
      const S = host.state();
      const on = S && S.project && S.project.id ? S.project.id : home() ? 'office' : P.onLights;
      const known = P.list.find((p) => p.id === on);
      if (on !== lastOnLights || (S && S.project && known && on !== 'office' && known.name !== S.project.name)) {
        lastOnLights = on;
        P.onLights = on;
        refreshList();
      }
      renderSwitcher();
      // a device of the project on the lights was added, removed or changed elsewhere (Settings, another computer)
      const devs = on + '|' + JSON.stringify(((S && S.devices) || []).filter((x) => x.adopted).map((x) => [x.mac, x.name, x.strips, x.leds]));
      if (devs !== lastDevs) { const was = lastDevs; lastDevs = devs; if (was && P.visible && !P.devBusy && P.open === on) loadOpen(); }
      if (P.visible) renderSetup();
      if (window.OffLimits) { window.OffLimits.setInfo(); followLights(null); }
      if (window.ProjectionEditor) window.ProjectionEditor.onState();
      if (window.Groups) window.Groups.onState();
      if (P.visible && P.sub === 'groups' && window.Groups && window.Groups.setInfo) {
        const sig = groupInfoSig();
        if (sig !== P.groupInfoSig) { P.groupInfoSig = sig; window.Groups.setInfo(); }
      }
    },
    setVisible(v, sub) {
      const was = P.visible;
      P.visible = !!v;
      if (P.visible) {
        P.sub = SUBS.includes(sub) ? sub : 'devices';
        renderSetup();
        if (window.Mapping) window.Mapping.setVisible(P.sub === 'mapping');
        if (window.Groups) window.Groups.setVisible(P.sub === 'groups');
        if (window.OffLimits) window.OffLimits.setVisible(P.sub === 'limits');
        if (window.ProjectionEditor) window.ProjectionEditor.setVisible(P.sub === 'projection');
        if (window.Assistant) window.Assistant.setupVisible(P.sub === 'assistant');
        placeView();
        if (P.sub === 'groups') applyGroupFrame(); else syncGroupMode();
        showAreas(); followLights(null);
        if (!was) { if (P.view) P.view.resize(); loadOpen().then(editWanted); if (window.Outputs) window.Outputs.probe().then((ok) => { if (ok) renderAddNet(); }); }
        tick();
      } else {
        clearTimeout(P.timer);
        if (window.Mapping) window.Mapping.setVisible(false);
        if (window.Groups) window.Groups.setVisible(false);
        if (window.OffLimits) window.OffLimits.setVisible(false);
        if (window.ProjectionEditor) window.ProjectionEditor.setVisible(false);
        if (window.Assistant) window.Assistant.setupVisible(false);
      }
    },
    setLang() {
      renderSwitcher();
      const sel = $('setupFx'); if (sel) sel.dataset.sig = '';
      const l = $('setupDevList'); if (l) l.dataset.sig = '';
      const f = $('foundList2'); if (f) f.dataset.sig = '';
      for (const n of [$('addNet') && $('addNet').firstChild, P.devEdit && P.devEdit.form]) if (n) n.relabel();
      if (window.Mapping) window.Mapping.setLang();
      if (window.Groups) window.Groups.setLang();
      if (window.OffLimits) window.OffLimits.setLang();
      if (window.ProjectionEditor) window.ProjectionEditor.setLang();
      renderSetup();
    },
    onLive(m) {                                       // live.locate: which strip is lit now
      const L = m && m.locate !== undefined ? m.locate : liveLocate;
      const sig = JSON.stringify(L) + Math.floor(Date.now() / 1000 / 5);
      liveLocate = L && typeof L === 'object' ? L : null;
      if (sig !== P.locSig) { P.locSig = sig; syncLocate(); }
      watchLayout(m);
      followLights(m);
    },
    unsaved,
    confirmLeave: askUnsaved,
    busy: () => unsaved() || !!(P.devEdit && P.devEdit.form && P.devEdit.form.isDirty()),
    openProject: (id) => openProject(id),             // asks about unsaved changes first; false: the person stayed
    previewFx(id) { P.wantFx = id; if (P.visible) loadOpen(); },      // that effect in the preview of Setup › Devices
    ask: (opts) => ask(opts),                         // the house dialog (Inputs uses it too)
    listed() { return P.list.length > 0; },                     // the open project is known to exist (a remembered one may be deleted)
    openId() { return P.open || P.onLights; },
    // (Outputs: after "Add fixtures" the list's device counts are stale; the Patch uses the house Locate button)
    refresh: () => (host ? refreshList() : Promise.resolve()),
    locateButton: (pid, mac, output, opts) => locateButton(pid, mac, output, opts),
    editDevice(mac) { P.wantEdit = mac; host.go('setup'); },
    runOnLights: (id, opts) => runOnLights(id, opts),             // asks first (the house dialog), like the switcher's own button
    openName() { return nameOf(P.open || P.onLights); },
    nameOf(id) { return host ? nameOf(id) : id; },
    officeName() { return host ? officeName() : 'Our office'; },
    importFile: (file) => (host ? importBlob(file) : Promise.resolve()),   // a .roomlights File: the menu's Import, without the picker
  };
})();
