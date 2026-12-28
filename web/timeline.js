/* Lightshaders – the Timeline tab (phase 5): shows of effect clips on tracks, cues and GO.

   A show belongs to a project (shows.json; docs/timeline.md). The tab edits the OPEN project's shows as a
   local draft with undo/redo, saved explicitly (PUT /api/projects/{id}/shows/{sid}), and previews the draft
   on that project's room in 3D (POST /api/projects/{id}/shows/frame, simulated, never the lights).
   The transport drives that preview, or the lights when "On the lights" is picked and the open project is
   the one on the lights (POST /api/show/play|go|back|pause|stop). The live state of the show on the lights
   comes in the WebSocket's "live" message (its "show" key) and /api/state's "show".
   On phones (< 900 px) the tab is an operator remote for the project on the lights instead of the editor.

   Timeline.init(host) once, host = { lang(), toast(msg, isError), announce(msg), state() -> S, store, remote(),
     ask(opts) -> Promise (Projects' dialog), openId(), nameOf(id), runOnLights(id), v3Strings(), go(view, sub) }
   Then Timeline.onState(), onLive(msg), setVisible(bool), setLang(), openChanged().
   The unsaved guard: isDirty(), dirtyNames(), save() -> Promise<bool>, discard(), saveError().
   (The Library's "used in shows" check is the server's: DELETE /api/fx/{id} answers 409 with the shows.) */
(function () {
  'use strict';

  const STR = {
    en: {
      title: 'Timeline', loading: 'Loading…', retry: 'Try again', load_err: 'Couldn’t load the shows: {msg}',
      offline: 'Lightshaders can’t be reached right now.', server_said: '{msg}',
      too_old: 'This Lightshaders server doesn’t know about shows yet: restart it after updating.',
      remote: 'Shows can only be edited and run from the same network as Lightshaders.',
      // shows
      shows: 'Shows', new_show: 'New show', new_title: 'New show', new_text: 'Five minutes long, with one track for the whole room. Then add effects from the Effects list.',
      create: 'Create', created: 'Made {name}.', show_n: 'Show {n}', show_meta: '{len} · {clips}', clips_n: '{n} clips', clips_1: '1 clip', clips_0: 'no clips',
      no_shows: 'No shows in {project} yet.', make_first: 'Make the first one',
      rename: 'Rename…', rename_title: 'Rename {name}', rename_go: 'Rename', renamed: 'Renamed to {name}.',
      duplicate: 'Duplicate…', dup_title: 'Duplicate {name}', dup_text: 'A copy of the saved show.', dup_text_dirty: 'A copy of the saved show: your unsaved changes stay here.',
      dup_go: 'Duplicate', copy_suffix: ' (copy)', delete: 'Delete…', delete_title: 'Delete {name}?',
      delete_text: 'Its tracks, clips and cues are deleted. This can’t be undone.', delete_playing: 'It is playing on the lights: it stops with a 2 s fade.',
      delete_go: 'Delete', deleted: 'Deleted {name}.', name_taken: 'Another show is called that.', max_shows: 'A project has at most 32 shows.',
      shows_of: 'Shows of {project}',
      // effects library
      effects: 'Effects', effects_hint: 'Drag one onto a track, or press it to add it at the playhead.',
      add_fx: 'Add {name} at the playhead on {track}', own_fx: 'This project’s effects', builtin_fx: 'Built-in effects', no_fx: 'No effects in this project.',
      live_data: 'live data',
      // tracks and clips
      tracks: 'Tracks', tracks_hint: 'Upper tracks cover lower ones.', add_track: 'Add a track', track_n: 'Track {n}', max_tracks: 'A show has at most 8 tracks.',
      whole_room: 'Whole room', missing_group: 'Missing group', missing_group_id: 'Missing group: {id}', missing_fx: 'Missing effect', missing_fx_id: 'Missing effect: {id}',
      name_of_track: 'Name of {name}', group_of: 'Group of {name}', mute: 'Mute', mute_of: 'Mute {name}', solo: 'Solo', solo_of: 'Solo {name} in the preview',
      muted: 'muted', track_label: '{name} ({group})', no_tracks: 'No tracks yet.',
      clip_label: '{fx} on {track}, {start} to {end}, fades {fi} and {fo} s, level {lvl} %',
      clip_keys: 'Arrow keys move it by the grid (Shift: ×10), up and down move it to another track, Delete removes it, Enter edits it in the inspector, Space selects it.',
      cue_label: 'Cue “{name}” at {at}{hold}', cue_hold_l: ', hold', cue_keys: 'Arrow keys move it (Shift: ×10), H turns hold on and off, Delete removes it, Enter edits it in the inspector, Space selects it.',
      no_room: 'No room there: a track plays at most two clips at once.', max_clips: 'A show has at most 400 clips.', max_cues: 'A show has at most 200 cues.',
      past_end: 'That’s past the end of the show.', added_clip: 'Added {fx} on {track} at {at}.', removed_clip: 'Removed {fx}. Ctrl+Z brings it back.',
      removed_track: 'Removed {name}. Ctrl+Z brings it back.', removed_cue: 'Removed the cue {name}. Ctrl+Z brings it back.',
      moved_clip: '{fx}: {start} to {end}', moved_track: '{fx} is on {track} now.', moved_cue: '{name} at {at}', cue_n: 'Cue {n}',
      // toolbar
      tools: 'Timeline tools', snap: 'Snap', snap_off: 'Off', snap_s: '{n} s grid', snap_edges: 'To clips and cues',
      zoom_in: 'Zoom in', zoom_out: 'Zoom out', zoom_fit: 'Show the whole show', undo: 'Undo (Ctrl+Z)', redo: 'Redo (Ctrl+Y)',
      nothing_undo: 'Nothing to undo', nothing_redo: 'Nothing to redo', undone: 'Undone.', redone: 'Redone.',
      add_cue: 'Add a cue at the playhead', add_cue_short: 'Cue', ruler: 'Time ruler: click to move the playhead',
      keys: 'Mouse and keys',
      keys_list: 'Space: GO (on a focused clip or cue: selects it)|Escape: stop with a 2 s fade|Ctrl + scroll, + and −: zoom|Drag a clip to move it, its edges to trim, its top corners for the fades|Alt while dragging: no snapping|Arrow keys move the selected clip or cue (Shift: ×10)|Up, Down on a clip: another track|Alt + Left, Right on a clip: change its end|Alt + Up, Down on a track name: move the track|H on a cue: hold on or off|Enter on a clip or cue: edit it in the inspector|Delete: remove it|Ctrl+Z, Ctrl+Y: undo, redo|Home, End: the playhead to the start, the end',
      // inspector
      inspector: 'Inspector', insp_show: 'The show', insp_clip: 'Clip', insp_track: 'Track', insp_cue: 'Cue',
      f_name: 'Name', f_length: 'Length (s)', f_loop: 'Loop at the end', f_loop_off: 'Holds its last frame at the end',
      f_fx: 'Effect', f_start: 'Start (s)', f_end: 'End (s)', f_len: 'Length (s)', f_fi: 'Fade in (s)', f_fo: 'Fade out (s)', f_level: 'Level (%)',
      f_track: 'Track', f_group: 'Group', f_at: 'At (s)', f_hold: 'Hold: wait here for GO', f_fade: 'Crossfade (s)',
      move_up: 'Move up', move_down: 'Move down', del_track: 'Delete the track', del_clip: 'Delete the clip', del_cue: 'Delete the cue',
      play_from: 'Play from here', play_from_at: 'Play from {at}', play_from_lights: 'Play from {at} on the lights',
      insp_none_hint: 'Pick a clip, a track or a cue to change it.', show_counts: '{tracks} · {clips} · {cues}', n_tracks: '{n} tracks', n_track: '1 track',
      n_cues: '{n} cues', n_cue: '1 cue', n_cues0: 'no cues',
      bad_time: 'Give seconds, like 12.5 or 1:30.', bad_len: 'At least 0.5 s.', bad_show_len: 'From 1 s to 4 hours.',
      bad_past: 'It must end by the end of the show ({len}).', bad_fades: 'The fades together can’t be longer than the clip.',
      bad_level: 'From 0 to 100.', bad_fade: 'From 0 to 30 s.', bad_shorter: 'Clips or cues lie after that: move them first.',
      name_needed: 'Give it a name.', name_long: 'At most 60 characters.',
      // save
      save: 'Save show', discard: 'Discard changes', unsaved: 'Unsaved changes', saved: 'All changes saved', saving: 'Saving…',
      nothing_save: 'Nothing to save yet', saved_toast: 'Saved {name}.', discarded: 'Changes discarded.', save_err: 'Not saved: {msg}',
      discard_title: 'Discard the changes to {name}?', discard_text: 'The show goes back to how it was saved.',
      unsaved_title: 'Save {name} first?', unsaved_text: '{name} has changes that aren’t saved yet.', keep_editing: 'Keep editing', save_go: 'Save and go on',
      dirty_name: 'The show {name}',
      // transport
      transport: 'Transport', back: 'Back', back_l: 'Back to the previous cue', play: 'Play', pause: 'Pause', resume_p: 'Resume',
      stop: 'Stop', stop_l: 'Stop, with a 2 s fade', go: 'GO', go_l: 'GO: continue, or go to the next cue',
      time_l: 'Time', cue_resume_l: 'Resume from', target_l: 'New clips go here (when you press an effect in the Effects list)', cue_now: 'Cue', cue_next: 'Next', cue_none: '—', cue_hold: 'hold', end: 'end',
      st_stopped: 'Stopped', st_playing: 'Playing', st_paused: 'Paused', st_holding: 'Holding at {cue}: GO continues', st_ended: 'At the end',
      st_fading: 'Crossfading to {cue}', st_start: 'the start',
      target: 'What the transport drives', t_preview: 'Preview', t_lights: 'On the lights',
      where_preview: 'Preview: the transport plays the show here in 3D, simulated. Nothing reaches the lights.',
      where_lights: 'On the lights: the transport runs the lights of {project}. They play the saved show.',
      where_lights_dirty: 'On the lights: the transport runs the lights of {project}. They play the saved show: save to send your changes.',
      lights_off: '{project} isn’t on the lights.', run_open: 'Run {name} on the lights…',
      lights_need: 'Put {name} on the lights first.', lights_saved_only: 'The lights play the saved show: save to include your changes.',
      other_on: 'Playing now: {show}.', open_it: 'Open it',
      stopped: 'Stopped: {who} {what}.', resume: 'Resume from {cue}', resume_start: 'Resume from the start', someone: 'Someone', you: 'You',
      following: 'The playhead follows the lights.',
      ann_holding: 'Holding at {cue}.', ann_playing: '{show} is playing.', ann_stopped: 'The show stopped.', ann_ended: 'The show reached its end.',
      ann_cue: 'Cue {cue}.',
      // preview
      preview: '3D preview', preview_label: '3D preview of {name} at the playhead', no_preview: 'No lights in this project yet: add a virtual device in Setup.',
      preview_err: 'The preview says: {msg}', preview_lights: 'Showing the lights.', preview_sim: 'Simulated at the playhead.', preview_busy: 'Preview catching up…',
      // remote
      remote_note: 'Shows are edited on a computer.',
      remote_proj: 'On the lights: {project}', remote_show: 'Show of {project}', remote_none: 'No shows in {project} yet. Make one on a computer.',
      remote_go_start: 'GO starts {show} from the beginning.', remote_other: '{show} is playing; GO starts {picked} instead.',
      remote_go_resume: 'GO resumes {show} from {cue}.',
      // round 1
      loading_show: 'Loading the show…', show_err: 'The show couldn’t be loaded: {msg}',
      show_gone_dirty: 'This show was deleted somewhere else. Your unsaved changes stay here: saving brings the show back, discarding lets it go.',
      ignored_go: 'GO ignored: pressed again too soon.', ignored_back: 'Back ignored: pressed again too soon.',
      // timecode (phase 10)
      tc_l: 'Follow timecode', tc_off: 'Off', tc_mtc: 'MIDI (MTC)', tc_artnet: 'Art-Net', tc_offset: 'Offset (hh:mm:ss:ff)',
      tc_fps: 'Frame rate', tc_fps_n: '{n} fps', tc_fps_df: '29.97 fps drop-frame',
      bad_tc_offset: 'Write hh:mm:ss:ff, for example 01:00:00:00: hours 0–23, frames 0–{max}.',
      tc_hint: 'Following starts when the show is played on the lights: press Play with the target On the lights. Until then, incoming code does nothing. On the lights the playhead is the incoming code minus the offset. Outside the show’s length the lights show the mode that ran before the show; with no code for 0.5 s the show holds. GO, Back and Pause do nothing while it follows. The preview plays the show by itself.',
      tc_need_mtc: 'MTC comes from a MIDI device turned on in Inputs.', tc_need_artnet: 'Art-Net timecode needs Art-Net input turned on for the project in Inputs.',
      tc_src_mtc: 'MIDI timecode', tc_src_artnet: 'Art-Net timecode', tc_the_mtc: 'MIDI timecode', tc_the_artnet: 'Art-Net timecode',
      tc_unarmed: 'Not armed: press Play on the lights.', tc_steps: 'This show follows timecode: the code moves its playhead.',
      tc_in: 'Incoming {source}: {code} at {fps}, {dir}', tc_in_stopped: '{source} stopped at {code}', tc_in_none: 'No {source} has arrived.',
      tc_dir_forward: 'running', tc_dir_backward: 'running backwards', tc_dir_still: 'standing',
      st_tc_waiting: 'Waiting for {source}', st_tc_running: 'Following {source}', st_tc_holding: '{the} stopped: the show holds',
      st_tc_outside: '{the} is outside the show', tc_mark: 'TC', tc_mark_l: 'Following timecode',
      night_show: 'Night is on: the lights stay dark until morning, shows too.', night_light: 'Light up for an hour', night_off: 'Turn Night off for {name}', night_is_off: 'Night is off for {name}',
      go_l_resume: 'GO: resume {show} from {cue} on the lights', go_l_start: 'GO: start the show on the lights from the playhead',
      phone_hint: 'On a phone, this tab is a remote for running the shows.',
      hold_on: '{cue} holds for GO.', hold_off: '{cue} no longer holds.', cue_exists: 'A cue is already here: {cue}.',
    },
    sv: {
      title: 'Tidslinje', loading: 'Laddar…', retry: 'Försök igen', load_err: 'Kunde inte ladda showerna: {msg}',
      offline: 'Lightshaders går inte att nå just nu.', server_said: '{msg}',
      too_old: 'Den här Lightshaders-servern känner inte till shower än: starta om den efter uppdateringen.',
      remote: 'Shower kan bara ändras och köras från samma nätverk som Lightshaders.',
      shows: 'Shower', new_show: 'Ny show', new_title: 'Ny show', new_text: 'Fem minuter lång, med ett spår för hela rummet. Lägg sedan till effekter från listan Effekter.',
      create: 'Skapa', created: 'Skapade {name}.', show_n: 'Show {n}', show_meta: '{len} · {clips}', clips_n: '{n} klipp', clips_1: '1 klipp', clips_0: 'inga klipp',
      no_shows: 'Inga shower i {project} än.', make_first: 'Gör den första',
      rename: 'Byt namn…', rename_title: 'Byt namn på {name}', rename_go: 'Byt namn', renamed: 'Heter nu {name}.',
      duplicate: 'Duplicera…', dup_title: 'Duplicera {name}', dup_text: 'En kopia av den sparade showen.', dup_text_dirty: 'En kopia av den sparade showen: dina osparade ändringar stannar här.',
      dup_go: 'Duplicera', copy_suffix: ' (kopia)', delete: 'Ta bort…', delete_title: 'Ta bort {name}?',
      delete_text: 'Dess spår, klipp och cues tas bort. Det går inte att ångra.', delete_playing: 'Den spelas på lamporna: den stannar med en tonad övergång på 2 s.',
      delete_go: 'Ta bort', deleted: 'Tog bort {name}.', name_taken: 'En annan show heter så.', max_shows: 'Ett projekt har högst 32 shower.',
      shows_of: 'Shower i {project}',
      effects: 'Effekter', effects_hint: 'Dra en till ett spår, eller tryck på den för att lägga den vid spelhuvudet.',
      add_fx: 'Lägg {name} vid spelhuvudet på {track}', own_fx: 'Projektets effekter', builtin_fx: 'Inbyggda effekter', no_fx: 'Inga effekter i projektet.',
      live_data: 'livedata',
      tracks: 'Spår', tracks_hint: 'Övre spår täcker de undre.', add_track: 'Lägg till ett spår', track_n: 'Spår {n}', max_tracks: 'En show har högst 8 spår.',
      whole_room: 'Hela rummet', missing_group: 'Gruppen saknas', missing_group_id: 'Gruppen saknas: {id}', missing_fx: 'Effekten saknas', missing_fx_id: 'Effekten saknas: {id}',
      name_of_track: 'Namn på {name}', group_of: 'Grupp för {name}', mute: 'Tysta', mute_of: 'Tysta {name}', solo: 'Solo', solo_of: 'Solo för {name} i förhandsvisningen',
      muted: 'tystat', track_label: '{name} ({group})', no_tracks: 'Inga spår än.',
      clip_label: '{fx} på {track}, {start} till {end}, toningar {fi} och {fo} s, nivå {lvl} %',
      clip_keys: 'Piltangenterna flyttar det ett rutsteg (Skift: ×10), upp och ner flyttar det till ett annat spår, Delete tar bort det, Enter ändrar det i inspektören, mellanslag väljer det.',
      cue_label: 'Cue ”{name}” vid {at}{hold}', cue_hold_l: ', håll', cue_keys: 'Piltangenterna flyttar den (Skift: ×10), H slår av och på håll, Delete tar bort den, Enter ändrar den i inspektören, mellanslag väljer den.',
      no_room: 'Ingen plats där: ett spår spelar högst två klipp samtidigt.', max_clips: 'En show har högst 400 klipp.', max_cues: 'En show har högst 200 cues.',
      past_end: 'Det är efter showens slut.', added_clip: 'La till {fx} på {track} vid {at}.', removed_clip: 'Tog bort {fx}. Ctrl+Z tar tillbaka det.',
      removed_track: 'Tog bort {name}. Ctrl+Z tar tillbaka det.', removed_cue: 'Tog bort cuen {name}. Ctrl+Z tar tillbaka den.',
      moved_clip: '{fx}: {start} till {end}', moved_track: '{fx} ligger på {track} nu.', moved_cue: '{name} vid {at}', cue_n: 'Cue {n}',
      tools: 'Verktyg för tidslinjen', snap: 'Fäst', snap_off: 'Av', snap_s: '{n} s rutnät', snap_edges: 'Mot klipp och cues',
      zoom_in: 'Zooma in', zoom_out: 'Zooma ut', zoom_fit: 'Visa hela showen', undo: 'Ångra (Ctrl+Z)', redo: 'Gör om (Ctrl+Y)',
      nothing_undo: 'Inget att ångra', nothing_redo: 'Inget att göra om', undone: 'Ångrat.', redone: 'Gjort om.',
      add_cue: 'Lägg en cue vid spelhuvudet', add_cue_short: 'Cue', ruler: 'Tidslinjal: klicka för att flytta spelhuvudet',
      keys: 'Mus och tangenter',
      keys_list: 'Mellanslag: GO (på ett fokuserat klipp eller en cue: väljer det)|Escape: stoppa med en tonad övergång på 2 s|Ctrl + scrolla, + och −: zooma|Dra ett klipp för att flytta det, kanterna för att korta, de övre hörnen för toningarna|Alt medan du drar: inget fästande|Piltangenterna flyttar valt klipp eller vald cue (Skift: ×10)|Upp, ner på ett klipp: ett annat spår|Alt + vänster, höger på ett klipp: ändra slutet|Alt + upp, ner på ett spårnamn: flytta spåret|H på en cue: håll på eller av|Enter på ett klipp eller en cue: ändra det i inspektören|Delete: ta bort|Ctrl+Z, Ctrl+Y: ångra, gör om|Home, End: spelhuvudet till början, slutet',
      inspector: 'Inspektör', insp_show: 'Showen', insp_clip: 'Klipp', insp_track: 'Spår', insp_cue: 'Cue',
      f_name: 'Namn', f_length: 'Längd (s)', f_loop: 'Börja om vid slutet', f_loop_off: 'Stannar på sista bilden vid slutet',
      f_fx: 'Effekt', f_start: 'Start (s)', f_end: 'Slut (s)', f_len: 'Längd (s)', f_fi: 'Tona in (s)', f_fo: 'Tona ut (s)', f_level: 'Nivå (%)',
      f_track: 'Spår', f_group: 'Grupp', f_at: 'Vid (s)', f_hold: 'Håll: vänta här på GO', f_fade: 'Övertoning (s)',
      move_up: 'Flytta upp', move_down: 'Flytta ner', del_track: 'Ta bort spåret', del_clip: 'Ta bort klippet', del_cue: 'Ta bort cuen',
      play_from: 'Spela härifrån', play_from_at: 'Spela från {at}', play_from_lights: 'Spela från {at} på lamporna',
      insp_none_hint: 'Välj ett klipp, ett spår eller en cue för att ändra det.', show_counts: '{tracks} · {clips} · {cues}', n_tracks: '{n} spår', n_track: '1 spår',
      n_cues: '{n} cues', n_cue: '1 cue', n_cues0: 'inga cues',
      bad_time: 'Ange sekunder, t.ex. 12,5 eller 1:30.', bad_len: 'Minst 0,5 s.', bad_show_len: 'Från 1 s till 4 timmar.',
      bad_past: 'Det måste sluta senast vid showens slut ({len}).', bad_fades: 'Toningarna tillsammans får inte vara längre än klippet.',
      bad_level: 'Från 0 till 100.', bad_fade: 'Från 0 till 30 s.', bad_shorter: 'Det ligger klipp eller cues efter det: flytta dem först.',
      name_needed: 'Ge den ett namn.', name_long: 'Högst 60 tecken.',
      save: 'Spara showen', discard: 'Släng ändringarna', unsaved: 'Osparade ändringar', saved: 'Allt är sparat', saving: 'Sparar…',
      nothing_save: 'Inget att spara än', saved_toast: 'Sparade {name}.', discarded: 'Ändringarna slängdes.', save_err: 'Inte sparat: {msg}',
      discard_title: 'Slänga ändringarna i {name}?', discard_text: 'Showen går tillbaka till hur den sparades.',
      unsaved_title: 'Spara {name} först?', unsaved_text: '{name} har ändringar som inte är sparade än.', keep_editing: 'Fortsätt ändra', save_go: 'Spara och fortsätt',
      dirty_name: 'Showen {name}',
      transport: 'Uppspelning', back: 'Bakåt', back_l: 'Tillbaka till förra cuen', play: 'Spela', pause: 'Pausa', resume_p: 'Fortsätt',
      stop: 'Stoppa', stop_l: 'Stoppa, med en tonad övergång på 2 s', go: 'GO', go_l: 'GO: fortsätt, eller gå till nästa cue',
      time_l: 'Tid', cue_resume_l: 'Fortsätt från', target_l: 'Nya klipp hamnar här (när du trycker på en effekt i listan Effekter)', cue_now: 'Cue', cue_next: 'Nästa', cue_none: '—', cue_hold: 'håll', end: 'slut',
      st_stopped: 'Stoppad', st_playing: 'Spelar', st_paused: 'Pausad', st_holding: 'Håller vid {cue}: GO fortsätter', st_ended: 'Vid slutet',
      st_fading: 'Tonar över till {cue}', st_start: 'början',
      target: 'Vad uppspelningen styr', t_preview: 'Förhandsvisning', t_lights: 'På lamporna',
      where_preview: 'Förhandsvisning: showen spelas här i 3D, simulerat. Inget når lamporna.',
      where_lights: 'På lamporna: uppspelningen styr lamporna i {project}. De spelar den sparade showen.',
      where_lights_dirty: 'På lamporna: uppspelningen styr lamporna i {project}. De spelar den sparade showen: spara för att skicka dina ändringar.',
      lights_off: '{project} är inte på lamporna.', run_open: 'Kör {name} på lamporna…',
      lights_need: 'Sätt {name} på lamporna först.', lights_saved_only: 'Lamporna spelar den sparade showen: spara för att ta med dina ändringar.',
      other_on: 'Spelas nu: {show}.', open_it: 'Öppna den',
      stopped: 'Stoppad: {who} {what}.', resume: 'Fortsätt från {cue}', resume_start: 'Fortsätt från början', someone: 'Någon', you: 'Du',
      following: 'Spelhuvudet följer lamporna.',
      ann_holding: 'Håller vid {cue}.', ann_playing: '{show} spelas.', ann_stopped: 'Showen stannade.', ann_ended: 'Showen nådde slutet.',
      ann_cue: 'Cue {cue}.',
      preview: '3D-förhandsvisning', preview_label: '3D-förhandsvisning av {name} vid spelhuvudet', no_preview: 'Inga lampor i projektet än: lägg till en virtuell enhet under Rummet.',
      preview_err: 'Förhandsvisningen säger: {msg}', preview_lights: 'Visar lamporna.', preview_sim: 'Simulerat vid spelhuvudet.', preview_busy: 'Förhandsvisningen hinner ikapp…',
      remote_note: 'Shower ändras på en dator.',
      remote_proj: 'På lamporna: {project}', remote_show: 'Show i {project}', remote_none: 'Inga shower i {project} än. Gör en på en dator.',
      remote_go_start: 'GO startar {show} från början.', remote_other: '{show} spelas; GO startar {picked} i stället.',
      remote_go_resume: 'GO fortsätter {show} från {cue}.',
      loading_show: 'Laddar showen…', show_err: 'Showen gick inte att ladda: {msg}',
      show_gone_dirty: 'Showen togs bort någon annanstans. Dina osparade ändringar stannar här: spara så kommer showen tillbaka, släng så försvinner den.',
      ignored_go: 'GO ignorerades: tryckt igen för snabbt.', ignored_back: 'Bakåt ignorerades: tryckt igen för snabbt.',
      // tidkod (fas 10)
      tc_l: 'Följ tidkod', tc_off: 'Av', tc_mtc: 'MIDI (MTC)', tc_artnet: 'Art-Net', tc_offset: 'Förskjutning (tt:mm:ss:bb)',
      tc_fps: 'Bildfrekvens', tc_fps_n: '{n} bilder/s', tc_fps_df: '29,97 bilder/s drop-frame',
      bad_tc_offset: 'Skriv tt:mm:ss:bb, till exempel 01:00:00:00: timmar 0–23, bildrutor 0–{max}.',
      tc_hint: 'Showen börjar följa tidkoden när den spelas på lamporna: tryck på Spela med målet På lamporna. Fram till dess gör inkommande tidkod ingenting. På lamporna är spelhuvudet den inkommande tidkoden minus förskjutningen. Utanför showens längd visar lamporna läget som gick före showen; utan tidkod i 0,5 s står showen still. GO, Bakåt och Pausa gör ingenting medan den följer. Förhandsvisningen spelar showen på egen hand.',
      tc_need_mtc: 'MTC kommer från en MIDI-enhet som är påslagen under Ingångar.', tc_need_artnet: 'Art-Net-tidkod kräver att Art-Net-ingången är påslagen för projektet under Ingångar.',
      tc_src_mtc: 'MIDI-tidkod', tc_src_artnet: 'Art-Net-tidkod', tc_the_mtc: 'MIDI-tidkoden', tc_the_artnet: 'Art-Net-tidkoden',
      tc_unarmed: 'Inte igång: tryck på Spela med målet På lamporna.', tc_steps: 'Showen följer tidkod: tidkoden flyttar spelhuvudet.',
      tc_in: 'Inkommande {source}: {code} med {fps}, {dir}', tc_in_stopped: '{source} stannade på {code}', tc_in_none: 'Ingen {source} har kommit.',
      tc_dir_forward: 'går framåt', tc_dir_backward: 'går bakåt', tc_dir_still: 'står still',
      st_tc_waiting: 'Väntar på {source}', st_tc_running: 'Följer {source}', st_tc_holding: '{the} stannade: showen väntar',
      st_tc_outside: '{the} är utanför showen', tc_mark: 'TC', tc_mark_l: 'Följer tidkod',
      night_show: 'Natten är på: lamporna är mörka till morgonen, även för shower.', night_light: 'Tänd en timme', night_off: 'Stäng av Natt för {name}', night_is_off: 'Natt är av för {name}',
      go_l_resume: 'GO: fortsätt {show} från {cue} på lamporna', go_l_start: 'GO: starta showen på lamporna från spelhuvudet',
      phone_hint: 'På en telefon är den här fliken en fjärrkontroll för att köra showerna.',
      hold_on: '{cue} väntar på GO.', hold_off: '{cue} väntar inte längre.', cue_exists: 'Här finns redan en cue: {cue}.',
    },
  };
  // CO2 jets, drawn in the 3D preview and in films: only in a project with a fixture whose name says so (fixture_view.py)
  Object.assign(STR.en, { film: 'Film…', film_title: 'Make a film of the show, as the preview shows it', film_none: 'There is nothing to film yet: the show needs a room with lights.' });
  Object.assign(STR.sv, { film: 'Filma…', film_title: 'Gör en film av showen, som förhandsvisningen visar den', film_none: 'Det finns inget att filma än: showen behöver ett rum med lampor.' });
  Object.assign(STR.en, { f_jets: 'CO2 jets in the 3D view (s)', jets_hint: 'From 0.1 to 5 s; 0 = none. Only a drawing: it fires nothing. When a real valve may open is decided at the venue.', bad_jets: '0, or from 0.1 to 5 s.' });
  Object.assign(STR.sv, { f_jets: 'CO2-strålar i 3D-vyn (s)', jets_hint: 'Från 0,1 till 5 s; 0 = ingen. Bara en bild: den avfyrar ingenting. När en riktig ventil får öppnas bestäms på plats.', bad_jets: '0, eller från 0,1 till 5 s.' });
  // Calm per project (phase 10): a cue may turn the project's Calm on or off until the show stops
  Object.assign(STR.en, { f_calm: 'Calm from this cue', calm_keep: 'No change', calm_set_on: 'On until the show stops',
    calm_set_off: 'Off until the show stops', calm_cue_hint: 'Off allows strobes and flashes, and a fade of 0 is a cut. A press of Calm takes it back.',
    cue_calm_on_l: ', Calm on', cue_calm_off_l: ', Calm off', calm_tip_on: 'Calm on until the show stops', calm_tip_off: 'Calm off until the show stops' });
  Object.assign(STR.sv, { f_calm: 'Lugnt från den här cuen', calm_keep: 'Ingen ändring', calm_set_on: 'På tills showen stoppas',
    calm_set_off: 'Av tills showen stoppas', calm_cue_hint: 'Av tillåter stroboskop och blixtar, och en toning på 0 är ett klipp. Ett tryck på Lugnt tar tillbaka det.',
    cue_calm_on_l: ', Lugnt på', cue_calm_off_l: ', Lugnt av', calm_tip_on: 'Lugnt på tills showen stoppas', calm_tip_off: 'Lugnt av tills showen stoppas' });
  // the projection track (phase 13): one per show, its clips recall scenes (docs/timeline.md, Docs › Projection)
  Object.assign(STR.en, { add_track_kind: 'Add a track: effect or projection', add_fx_track: 'Effect track', add_proj_track: 'Projection track',
    add_proj_none: 'Projection track: save a scene in Setup › Projection first', add_proj_have: 'Projection track: a show has one',
    proj_old: 'Projection tracks need a Lightshaders server with projection.', proj_err: 'Couldn’t load the projection scenes: {msg}',
    scenes: 'Scenes', scenes_hint: 'Drag one onto the projection track, or press it to add it at the playhead; where a clip already plays, it goes after the track’s last clip.',
    add_scene: 'Add {name} at the playhead on {track}', add_scene_new: 'Add {name} at the playhead on a new projection track',
    no_scenes: 'No scenes in this project yet. Save them in Setup › Projection.', open_projection: 'Open Setup › Projection',
    missing_scene: 'Missing scene', missing_scene_id: 'Missing scene: {id}', scene_in: '{name} · {mapping}',
    f_scene: 'Scene', f_in: 'In point (s)', in_hint: 'The video’s time at the clip’s start. Video time = show time − clip start + in point.',
    insp_proj_track: 'Projection track', insp_scene_clip: 'Scene clip', wrong_kind: 'Effects go on effect tracks, scenes on the projection track.',
    proj_track_hint: 'Recalls its scenes in this project’s projector windows. Overlapping clips crossfade. Clips that touch crossfade too, the fade ending where the next clip starts, with no black between them. A gap between clips is black. A hold at a clip’s start shows that clip.',
    preview_proj: 'Preview also drives this project’s projector windows. The LEDs stay in the 3D preview.',
    calm_min: 'Calm: minimum fade 0.5 s', scene_clip_label: '{fx} on {track}, {start} to {end}, fades {fi} and {fo} s', bad_in: 'From 0 s up, like 12.5 or 1:30.', proj_track_n: 'Projection' });
  Object.assign(STR.sv, { add_track_kind: 'Lägg till ett spår: effekt eller projektion', add_fx_track: 'Effektspår', add_proj_track: 'Projektionsspår',
    add_proj_none: 'Projektionsspår: spara först en scen under Rummet › Projektion', add_proj_have: 'Projektionsspår: en show har ett',
    proj_old: 'Projektionsspår kräver en Lightshaders-server med projektion.', proj_err: 'Projektionens scener gick inte att ladda: {msg}',
    scenes: 'Scener', scenes_hint: 'Dra en till projektionsspåret, eller tryck på den för att lägga den vid spelhuvudet; där ett klipp redan spelar hamnar den efter spårets sista klipp.',
    add_scene: 'Lägg {name} vid spelhuvudet på {track}', add_scene_new: 'Lägg {name} vid spelhuvudet på ett nytt projektionsspår',
    no_scenes: 'Inga scener i projektet än. Spara dem under Rummet › Projektion.', open_projection: 'Öppna Rummet › Projektion',
    missing_scene: 'Scenen saknas', missing_scene_id: 'Scenen saknas: {id}', scene_in: '{name} · {mapping}',
    f_scene: 'Scen', f_in: 'In-punkt (s)', in_hint: 'Videons tid vid klippets start. Videotid = showtid − klippets start + in-punkt.',
    insp_proj_track: 'Projektionsspår', insp_scene_clip: 'Scenklipp', wrong_kind: 'Effekter läggs på effektspår, scener på projektionsspåret.',
    proj_track_hint: 'Tar fram sina scener i projektets projektorfönster. Klipp som överlappar tonar över. Klipp som möts tonar också över, och toningen slutar där nästa klipp börjar, utan svart emellan. Ett glapp mellan klipp är svart. Ett håll i början av ett klipp visar det klippet.',
    preview_proj: 'Förhandsvisningen styr också projektets projektorfönster. Lysdioderna stannar i 3D-förhandsvisningen.',
    calm_min: 'Lugnt: minsta toning 0,5 s', scene_clip_label: '{fx} på {track}, {start} till {end}, toningar {fi} och {fo} s', bad_in: 'Från 0 s och uppåt, t.ex. 12,5 eller 1:30.', proj_track_n: 'Projektion' });

  const LIMITS = { shows: 32, tracks: 8, clips: 400, cues: 200, length: 14400 };
  const TRACK_H = 56, RULER_H = 42, HEAD_W = 168, SNAP_PX = 8, MAX_PPS = 200;
  const DEFAULT_FADE = 2, STOP_FADE = 2, NEW_CLIP = 30;

  let host = null;
  const T = (k, vars) => {
    const L = STR[host ? host.lang() : 'en'] || STR.en;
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
      else if (k === 'style') e.style.cssText = v;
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
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const fin = (v) => typeof v === 'number' && isFinite(v);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const r2 = (v) => Math.round(v * 100) / 100;
  const sv = () => host.lang() === 'sv';
  const fmtNum = (n, d) => Number(n).toLocaleString(sv() ? 'sv-SE' : 'en-GB', { maximumFractionDigits: d == null ? 2 : d, useGrouping: false });
  const parseNum = (s) => { const x = String(s).trim().replace(/−/g, '-').replace(',', '.'); return /^-?\d+(\.\d+)?$|^-?\.\d+$/.test(x) ? Number(x) : NaN; };
  // seconds, "1:30", "1:30.5" or "1:02:03"
  function parseTime(s) {
    const x = String(s).trim().replace(/\s*s$/i, '');
    if (!x) return NaN;
    if (!x.includes(':')) return parseNum(x);
    const parts = x.split(':');
    if (parts.length > 3 || parts.some((p) => p === '')) return NaN;
    let total = 0;
    for (let i = 0; i < parts.length; i++) {
      const v = i === parts.length - 1 ? parseNum(parts[i]) : (/^\d+$/.test(parts[i]) ? Number(parts[i]) : NaN);
      if (!isFinite(v) || v < 0) return NaN;
      total = total * 60 + v;
    }
    return total;
  }
  // 1:02.5 (or 1:02:03.5 past an hour), the decimal sign of the page's language
  function fmtTime(t, dec) {
    const d = dec == null ? 1 : dec, f = Math.pow(10, d);
    let v = Math.round(Math.max(0, fin(t) ? t : 0) * f) / f;
    const h = Math.floor(v / 3600); v -= h * 3600;
    const m = Math.floor(v / 60); v -= m * 60;
    let s = v.toFixed(d);
    if (v < 10) s = '0' + s;
    if (sv()) s = s.replace('.', ',');
    return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + s;
  }
  const fmtSec = (t) => fmtNum(r2(t));
  const stable = (v) => (Array.isArray(v) ? '[' + v.map(stable).join(',') + ']'
    : isObj(v) ? '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}' : JSON.stringify(v === undefined ? null : v));
  const copy = (v) => JSON.parse(JSON.stringify(v));
  const newId = (prefix, taken) => { let id; do { id = prefix + Math.random().toString(36).slice(2, 10); } while (taken.has(id)); return id; };
  const typingIn = (n) => !!n && ((n.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'range'].includes(n.type)) || n.tagName === 'TEXTAREA' || n.tagName === 'SELECT' || n.isContentEditable);
  const dialogOpen = () => !!document.querySelector('dialog[open]');

  // ---------------------------------------------------------------- network
  async function req(method, path, body, signal) {
    const opts = { method, headers: { Accept: 'application/json' }, cache: 'no-store', signal };
    let url = path;
    if (method !== 'GET') {
      const b = Object.assign({}, body || {});
      const by = (host.store.get('name') || '').trim().slice(0, 40);
      if (by && method !== 'DELETE') b.by = by;
      if (by && method === 'DELETE') url += (url.includes('?') ? '&' : '?') + 'by=' + encodeURIComponent(by);
      if (method !== 'DELETE') { opts.body = JSON.stringify(b); opts.headers['Content-Type'] = 'application/json'; }
    }
    let res;
    try { res = await fetch(url, opts); }
    catch (e) { const err = new Error(e && e.name === 'AbortError' ? 'timeout' : T('offline')); err.status = 0; throw err; }
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) {
      const d = data && data.detail;
      const err = new Error(typeof d === 'string' ? d : (d && d.message) || String(res.status));
      err.status = res.status;
      err.missing = res.status === 405 || (res.status === 404 && (!d || d === 'Not Found'));
      err.server = typeof d === 'string' || !!(d && d.message);
      err.data = data;
      throw err;
    }
    return data;
  }
  const errText = (e) => (e && e.server ? T('server_said', { msg: e.message }) : (e && e.message) || '?');
  const pp = (pid, rest) => '/api/projects/' + encodeURIComponent(pid) + '/shows' + (rest || '');

  // ---------------------------------------------------------------- state
  const TL = {
    visible: false, phone: false, pid: null, gen: 0,
    list: { loaded: false, busy: false, err: null, old: false, shows: [], effects: [], groups: [] },
    showId: null, show: { loading: false, err: null },
    saved: null, savedSig: '', draft: null, dirty: false, saving: false, saveSeq: 0, saveErr: null, inflight: null,
    file: null, stale: false, looks: 0, seen: undefined, want: null,      // (saves.js) the rev of the show read, a newer one is there; the state's revs it was read at; the show to open
    undo: [], redo: [], lastTag: '', lastAt: 0,
    sel: null,                       // {kind: 'clip'|'track'|'cue', id}
    pps: 0, fitted: false, gridKey: '1', edges: true,
    solo: new Set(),
    target: 'preview', targetAuto: false,
    pv: { t: 0, playing: false, paused: false, holding: null, ended: false, fade: null, dark: null, last: 0 },
    live: null, liveAt: 0, liveSeen: false, lastStrips: null,
    view: null, viewHost: null, viewRO: null, layout: null, layoutFor: null, layoutErr: null,
    frame: { busy: false, timer: 0, err: null, client: 'tl-' + Math.random().toString(36).slice(2, 10) },
    drag: null, popAt: null, raf: 0, lastShownT: -1, ann: '',
    remote: { pid: null, shows: [], loaded: false, err: null, picked: null, busy: false },
    // the open project's projection setup (GET /api/projects/{pid}/projection): the projection track's clips pick its scenes
    proj: { pid: null, loaded: false, busy: false, missing: false, err: null, stateRev: null, docRev: null, scenes: [], sources: [], mappings: [], calm: null, projMsg: '', projMsgAt: 0 },
    dragScene: null, menu: null,
  };
  const R = {};

  const S_ = () => (host ? host.state() : null);
  const onLights = () => { const S = S_(); return S && S.project ? S.project.id : window.Install ? window.Install.lights() : 'office'; };
  const openId = () => (host.openId ? host.openId() : null) || onLights();
  const nameOf = (id) => (host.nameOf ? host.nameOf(id) : id);
  const isOn = () => TL.pid === onLights();
  const D = () => TL.draft;
  const lightsMode = () => TL.target === 'lights' && isOn() && !host.remote();

  // ---------------------------------------------------------------- normalising what the server sends
  function normShow(s) {
    const o = isObj(s) ? copy(s) : {};
    o.id = String(o.id || '');
    o.name = typeof o.name === 'string' ? o.name : String(o.name || '');
    o.length = fin(o.length) ? o.length : 300;
    o.loop = o.loop === true;
    o.tracks = (Array.isArray(o.tracks) ? o.tracks : []).filter(isObj).map((t) => {
      t.id = String(t.id || ''); t.name = typeof t.name === 'string' ? t.name : String(t.name || '');
      const proj = t.kind === 'projection';        // (an effect track has no kind, or "fx": kept as it came)
      if (!proj) t.group = typeof t.group === 'string' ? t.group : '';
      t.mute = t.mute === true;
      t.clips = (Array.isArray(t.clips) ? t.clips : []).filter(isObj).map((c) => {
        c.id = String(c.id || '');
        if (proj) {                                // a scene clip: no level (a scene shows at full weight)
          c.scene = String(c.scene || '');
          if (c.in != null && !(fin(c.in) && c.in >= 0)) delete c.in;
          delete c.level;
        } else c.fx = String(c.fx || '');
        for (const k of ['start', 'length', 'fade_in', 'fade_out']) c[k] = fin(c[k]) ? c[k] : 0;
        if (!proj) c.level = fin(c.level) ? clamp(c.level, 0, 1) : 1;
        return c;
      });
      return t;
    });
    o.cues = (Array.isArray(o.cues) ? o.cues : []).filter(isObj).map((q) => {
      q.id = String(q.id || ''); q.name = typeof q.name === 'string' ? q.name : String(q.name || '');
      q.at = fin(q.at) ? q.at : 0; q.hold = q.hold === true; q.fade = fin(q.fade) ? q.fade : DEFAULT_FADE;
      if (!(q.jets > 0)) delete q.jets;                         // (CO2 jets in the 3D view, s; absent: none)
      if (typeof q.calm !== 'boolean') delete q.calm;          // (Calm on / off from this cue; absent: no change)
      return q;
    });
    o.cues.sort((a, b) => a.at - b.at);
    return o;
  }
  const sigOf = (s) => (s ? stable(s) : '');
  function normLive(s) {
    if (!isObj(s)) return null;
    const cue = isObj(s.cue) ? s.cue : {};
    const c = (x) => (isObj(x) ? { id: String(x.id || ''), name: String(x.name || ''), at: fin(x.at) ? x.at : 0, hold: x.hold === true } : null);
    const st = isObj(s.stopped) ? { by: String(s.stopped.by || ''), what: String(s.stopped.what || ''), at: fin(s.stopped.at) ? s.stopped.at : 0,
      cue: s.stopped.cue == null ? null : String(s.stopped.cue) } : null;
    return { project: String(s.project || ''), id: String(s.id || ''), name: String(s.name || ''), t: fin(s.t) ? s.t : 0,
      length: fin(s.length) ? s.length : 0, loop: s.loop === true, playing: s.playing === true, paused: s.paused === true,
      holding: s.holding === true, ended: s.ended === true, current: c(cue.current), next: c(cue.next), fading_to: s.fading_to ? String(s.fading_to) : null,
      by: String(s.by || ''), stopped: st, error: typeof s.error === 'string' && s.error ? s.error.slice(0, 300) : null,
      ignored: isObj(s.ignored) && (s.ignored.what === 'go' || s.ignored.what === 'back') ? { what: s.ignored.what, at: fin(s.ignored.at) ? s.ignored.at : 0 } : null,
      timecode: normTc(s.timecode) };
  }
  // live.show.timecode: null, or the show on the lights following timecode (docs/timeline.md "Timecode")
  function normTc(x) {
    if (!isObj(x) || (x.source !== 'mtc' && x.source !== 'artnet')) return null;
    const state = ['waiting', 'running', 'holding', 'outside'].includes(x.state) ? x.state : 'waiting';
    return { source: x.source, state, code: typeof x.code === 'string' ? x.code.slice(0, 12) : null, offset: typeof x.offset === 'string' ? x.offset.slice(0, 12) : '' };
  }

  // ---------------------------------------------------------------- loading
  function openChanged() {
    const id = openId();
    if (id === TL.pid) { if (TL.visible && R.view && !TL.phone) { renderHead(); renderWhere(); renderShows(); } return; }
    TL.pid = id;
    TL.gen++;
    TL.list = { loaded: false, busy: false, err: null, old: false, shows: [], effects: [], groups: [] };
    resetShow(null);
    TL.solo = new Set();
    TL.target = 'preview'; TL.targetAuto = false;
    TL.layout = null; TL.layoutFor = null; TL.layoutErr = null;
    TL.frame.drove = false;                       // (the last project's windows go back after 2 s without frames)
    TL.proj = { pid: null, loaded: false, busy: false, missing: false, err: null, stateRev: null, docRev: null, scenes: [], sources: [], mappings: [], calm: null, projMsg: '', projMsgAt: 0 };
    closeMenu();
    dropView();
    if (TL.visible) loadAll();
    render();
  }
  function resetShow(id) {
    TL.showId = id;
    TL.show = { loading: false, err: null };
    TL.saved = null; TL.savedSig = ''; TL.draft = null; TL.dirty = false; TL.saving = false; TL.saveErr = null; TL.inflight = null;
    TL.file = null; TL.stale = false; TL.looks++;
    TL.saveSeq++;
    TL.undo = []; TL.redo = []; TL.lastTag = '';
    TL.sel = null; TL.fitted = false;
    TL.pv = { t: 0, playing: false, paused: false, holding: null, ended: false, fade: null, dark: null, last: 0 };
  }
  function loadAll() {
    if (host.remote() || !TL.pid) return;               // (no project known yet: the first state brings one)
    if (!TL.list.busy) loadList();
    if (TL.layoutFor !== TL.pid || TL.layout) loadLayout();            // (again when the tab shows: Setup or the Patch may have changed it)
    if (TL.proj.pid !== TL.pid || !TL.proj.loaded) loadProjection();
  }
  const rememberShow = (pid, sid) => {
    let m = {};
    try { m = JSON.parse(host.store.get('tlShow') || '{}') || {}; } catch (e) { m = {}; }
    if (sid) m[pid] = sid; else delete m[pid];
    host.store.set('tlShow', Object.keys(m).length ? JSON.stringify(m) : null);
  };
  const remembered = (pid) => { try { return (JSON.parse(host.store.get('tlShow') || '{}') || {})[pid] || null; } catch (e) { return null; } };

  async function loadList(pick) {
    const pid = TL.pid, gen = TL.gen;
    TL.list.busy = true; TL.seen = revsNow();
    try {
      const d = await req('GET', pp(pid));
      if (gen !== TL.gen) return;
      TL.list.shows = (Array.isArray(d && d.shows) ? d.shows : []).filter(isObj).map((s) => ({
        id: String(s.id || ''), name: String(s.name || s.id || ''), length: fin(s.length) ? s.length : 0, loop: s.loop === true,
        tracks: fin(s.tracks) ? s.tracks : 0, clips: fin(s.clips) ? s.clips : 0, cues: fin(s.cues) ? s.cues : 0 })).filter((s) => s.id);
      TL.list.effects = (Array.isArray(d && d.effects) ? d.effects : []).filter(isObj).map((f) => ({
        id: String(f.id || ''), name: String(f.name || f.id || ''), colors: (Array.isArray(f.colors) ? f.colors : []).filter((c) => /^#[0-9a-f]{6}$/i.test(String(c))).slice(0, 6),
        scene: String(f.scene || ''), builtin: f.builtin === true, live_data: f.live_data === true })).filter((f) => f.id);
      TL.list.groups = (Array.isArray(d && d.groups) ? d.groups : []).filter(isObj).map((g) => ({
        id: String(g.id || ''), name: String(g.name || g.id || ''), color: /^#[0-9a-f]{6}$/i.test(String(g.color)) ? g.color : '#888888' })).filter((g) => g.id);   // colour-ok: a group's colour (data)
      TL.list.loaded = true; TL.list.err = null; TL.list.old = false;
      if (!pick && TL.want && !TL.dirty) { pick = TL.want; TL.want = null; }
      // which show to open: the one asked for, the one open, the one remembered, the one playing on the lights, the first
      const ids = TL.list.shows.map((s) => s.id);
      const ls = TL.live && TL.live.project === pid ? TL.live.id : null;
      let want = [pick, TL.showId, remembered(pid), ls, ids[0]].find((x) => x && ids.includes(x)) || null;
      if (want !== TL.showId || (want && !TL.draft && !TL.show.loading)) {
        if (TL.dirty && want !== TL.showId) want = TL.showId;   // never drop a draft behind the user's back
        if (want !== TL.showId) resetShow(want);
        if (want) loadShow(want);
      } else if (!want) resetShow(null);
      render();
    } catch (e) {
      if (gen !== TL.gen) return;
      if (e.status === 404 && !e.missing) rememberShow(pid, null);    // the project is gone: forget its show
      TL.list.old = !!e.missing;
      TL.list.err = TL.list.old ? null : errText(e);
      render();
    } finally { if (gen === TL.gen) TL.list.busy = false; }
  }
  // the shows or the groups of the open project were saved somewhere (saves.js): the list again, and the show if it is another version now
  function revsNow() {
    const S = S_(), at = (r) => (isObj(r) ? r[TL.pid] || 0 : '');
    return S && (isObj(S.shows_rev) || isObj(S.groups_rev)) ? at(S.shows_rev) + '|' + at(S.groups_rev) : null;
  }
  function revsChanged() {
    const now = revsNow();
    if (now === null || now === TL.seen || TL.list.busy || !TL.list.loaded || !TL.visible || TL.phone || host.remote()) return;     // (shown again: loadAll reads it all)
    loadList();
    lookShow();
  }
  async function lookShow() {
    const pid = TL.pid, gen = TL.gen, sid = TL.showId, n = ++TL.looks;
    if (!sid || !TL.draft || TL.saving) return;
    let d = null;
    try { d = await req('GET', pp(pid, '/' + encodeURIComponent(sid))); } catch (e) {
      if (e.status === 404 && !e.missing && gen === TL.gen && sid === TL.showId && TL.dirty) host.toast(T('show_gone_dirty'), true);
      return;
    }
    if (gen !== TL.gen || sid !== TL.showId || n !== TL.looks || !TL.draft || !d || d.rev == null) return;
    const s = normShow(d.show), there = sigOf(s);
    const what = window.Saves.news({ rev: TL.file, now: d.rev, equal: there === TL.savedSig, agrees: there === sigOf(TL.draft), dirty: TL.dirty });
    if (what === 'mine') { TL.file = d.rev; if (TL.stale) { TL.stale = false; renderHead(); } }
    else if (what === 'take') takeShow(s, d.rev);
    else if (what === 'stale') { TL.stale = true; renderHead(); }        // a draft: it stays, with the rev it began from, so its save asks
  }
  // the show as saved elsewhere; Ctrl+Z brings back what was here
  function takeShow(s, rev) {
    const before = snap();
    TL.saved = s; TL.savedSig = sigOf(s); TL.draft = copy(s); TL.file = rev; TL.stale = false; TL.saveErr = null;
    if (before !== snap()) { TL.undo.push(before); TL.redo = []; TL.lastTag = ''; }
    if (TL.sel && !selObj()) TL.sel = null;
    TL.pv.t = clamp(TL.pv.t, 0, s.length);
    changed();
  }
  async function loadShow(sid) {
    const pid = TL.pid, gen = TL.gen;
    TL.show.loading = true; TL.show.err = null;
    if (!TL.draft) renderTimeline();
    try {
      const d = await req('GET', pp(pid, '/' + encodeURIComponent(sid)));
      if (gen !== TL.gen || sid !== TL.showId) return;
      if (TL.dirty) return;                      // edited meanwhile (a reload of a draft never happens silently)
      const s = normShow(d && d.show);
      TL.saved = s; TL.savedSig = sigOf(s); TL.draft = copy(s); TL.dirty = false;
      TL.file = d && d.rev != null ? d.rev : null; TL.stale = false; TL.looks++;
      if (TL.focusAfterLoad) { TL.focusAfterLoad = false; setTimeout(() => { const b = R.showList && R.showList.querySelector('[data-fid="show:' + CSS.escape(sid) + '"]'); if (b) b.focus(); }, 0); }
      TL.show.loading = false;
      rememberShow(pid, sid);
      if (TL.sel && !selObj()) TL.sel = null;
      TL.pv.t = clamp(TL.pv.t, 0, s.length);
      TL.fitted = false;
      render();
    } catch (e) {
      if (gen !== TL.gen || sid !== TL.showId) return;
      TL.show.loading = false;
      if (e.status === 404 && !e.missing) {
        if (TL.dirty) { host.toast(T('show_gone_dirty'), true); return; }   // never drop a draft behind the user's back
        rememberShow(pid, null); resetShow(null); loadList(); return;
      }
      TL.show.err = errText(e);
      render();
    }
  }
  async function loadLayout() {
    const pid = TL.pid;
    TL.layoutFor = pid;
    try {
      const lay = await req('GET', '/api/projects/' + encodeURIComponent(pid) + '/layout');
      if (pid !== TL.pid) return;
      const was = TL.layout, sig = (l) => JSON.stringify(((l && l.tubes) || []).map((t) => [t.mac, t.output, t.n]));
      if (TL.view && was && JSON.stringify(was) === JSON.stringify(lay)) { if (TL.layoutErr) { TL.layoutErr = null; renderPreviewNote(); } return; }
      TL.layout = lay; TL.layoutErr = null;
      if (TL.view && was && sig(was) === sig(lay)) TL.view.setLayout(lay, { keep: true }); else mountView();   // (moved or turned lights: the camera stays)
      renderPreviewNote();
    } catch (e) { if (pid === TL.pid) { TL.layoutFor = null; TL.layoutErr = errText(e); TL.layoutRev = TL.otherRev = ''; renderPreviewNote(); } }   // (asked for again)
  }
  // a project that isn't on the lights has no live messages: its layout's rev is asked for every 1.5 s
  let otherAt = 0, otherBusy = false;
  function watchOther() {
    if (otherBusy || Date.now() - otherAt < 1500 || document.hidden || host.remote()) return;
    const pid = TL.pid;
    otherBusy = true; otherAt = Date.now();
    req('GET', '/api/projects/' + encodeURIComponent(pid) + '/patch-rev').then((r) => {
      const rev = r && r.layout_rev;
      if (!rev || pid !== TL.pid) return;
      const was = TL.otherFor === pid ? TL.otherRev : null;
      TL.otherFor = pid; TL.otherRev = rev;
      if (was != null && was !== rev) loadLayout();
    }).catch(() => {}).then(() => { otherBusy = false; });
  }
  // the projection setup's scenes (the projection track's clips), its feeds (a scene's thumbnail) and the project's Calm;
  // again when /api/state's projection_rev[pid] moves or /ws says {"type": "projection_doc"} (Timeline.onProjectionDoc)
  const projRev = () => { const S = S_(), r = S && isObj(S.projection_rev) ? S.projection_rev[TL.pid] : null; return fin(r) ? r : null; };
  async function loadProjection() {
    const pid = TL.pid;
    TL.proj.stateRev = projRev();
    if (TL.proj.busy && TL.proj.pid === pid) { TL.proj.again = true; return; }
    TL.proj.busy = true; TL.proj.pid = pid; TL.proj.again = false;
    const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));
    const ids = (xs) => (Array.isArray(xs) ? xs : []).filter(isObj).filter((x) => str(x.id));
    try {
      const d = await req('GET', '/api/projects/' + encodeURIComponent(pid) + '/projection');
      if (pid !== TL.pid) return;
      const p = isObj(d) && isObj(d.projection) ? d.projection : {};   // ({projection, rev})
      if (isObj(d) && fin(d.rev)) TL.proj.docRev = d.rev;
      TL.proj.sources = ids(p.sources).map((x) => ({ id: str(x.id), name: str(x.name) || str(x.id),
        kind: ['media', 'camera', 'pattern', 'color'].includes(x.kind) ? x.kind : 'pattern', media: str(x.media),
        color: /^#[0-9a-f]{6}$/i.test(str(x.color)) ? x.color : '' }));
      TL.proj.mappings = ids(p.mappings).map((m) => ({ id: str(m.id), name: str(m.name) || str(m.id),
        surfaces: ids(m.surfaces).map((x) => ({ id: str(x.id), source: x.source == null ? null : str(x.source), visible: x.visible !== false })) }));
      TL.proj.scenes = ids(p.scenes).map((x) => ({ id: str(x.id), name: str(x.name) || str(x.id), mapping: str(x.mapping),
        assign: isObj(x.assign) ? x.assign : {} }));
      TL.proj.loaded = true; TL.proj.missing = false; TL.proj.err = null;
    } catch (e) {
      if (pid !== TL.pid) return;
      TL.proj.missing = !!e.missing; TL.proj.err = e.missing ? null : errText(e);
      TL.proj.loaded = TL.proj.missing;              // an older server: nothing to wait for (no projection track can be added)
      if (TL.proj.missing) { TL.proj.scenes = []; TL.proj.sources = []; TL.proj.mappings = []; }
    } finally {
      if (pid === TL.pid) {
        TL.proj.busy = false;
        if (R.view && TL.visible && !TL.phone) { renderLibrary(); renderTimeline(); renderInspector(); renderPreviewNote(); }
        if (TL.proj.again) loadProjection();
      }
    }
    loadCalm(pid);
  }
  // the project's Calm now (the scene clips' fade hint): the lights' own state, else GET /api/projects/{pid}/calm
  async function loadCalm(pid) {
    if (pid !== TL.pid || isOn()) return;
    try {
      const d = await req('GET', '/api/projects/' + encodeURIComponent(pid) + '/calm');
      if (pid === TL.pid) { TL.proj.calm = !(isObj(d) && d.now === false); if (R.insp) renderInspector(); }
    } catch (e) { /* (no hint) */ }
  }
  const calmNow = () => (isOn() ? !(S_() && S_().calm === false) : TL.proj.calm === true);

  // ---------------------------------------------------------------- the draft: lookups, limits
  const effectOf = (id) => TL.list.effects.find((f) => f.id === id) || null;
  const groupOf = (id) => TL.list.groups.find((g) => g.id === id) || null;
  const fxName = (id) => { const f = effectOf(id); return f ? f.name : T('missing_fx_id', { id }); };
  const trackName = (t) => (t && String(t.name || '').trim()) || '—';
  const groupMissing = (t) => !!(t.group && TL.list.loaded && !groupOf(t.group));
  const fxMissing = (c) => !!(TL.list.loaded && !effectOf(c.fx));
  // the projection track: kind "projection", at most one per show; its clips have `scene` for `fx`
  const isProj = (t) => !!t && t.kind === 'projection';
  const kindOf = (t) => (isProj(t) ? 'projection' : 'fx');
  const isSceneClip = (c) => !!c && typeof c.scene === 'string' && typeof c.fx !== 'string';
  const sceneOf = (id) => TL.proj.scenes.find((x) => x.id === id) || null;
  const sourceOf = (id) => TL.proj.sources.find((x) => x.id === id) || null;
  const mappingOf = (id) => TL.proj.mappings.find((x) => x.id === id) || null;
  const sceneName = (id) => { const x = sceneOf(id); return x ? x.name : T('missing_scene_id', { id }); };
  const sceneMissing = (c) => !!(TL.proj.loaded && !TL.proj.missing && !sceneOf(c.scene));
  const clipMissing = (c) => (isSceneClip(c) ? sceneMissing(c) : fxMissing(c));
  const clipName = (c) => (isSceneClip(c) ? sceneName(c.scene) : fxName(c.fx));
  const projTrack = () => (D() ? D().tracks.find(isProj) || null : null);
  // a scene's look: the feed of its mapping's first visible surface (as the scene assigns it, else the setup feed)
  function sceneFeed(x) {
    const m = x ? mappingOf(x.mapping) : null, sf = m ? m.surfaces.find((y) => y.visible) || m.surfaces[0] : null;
    if (!sf) return null;
    const v = Object.prototype.hasOwnProperty.call(x.assign, sf.id) ? x.assign[sf.id] : sf.source;
    return v == null ? { kind: 'black' } : sourceOf(String(v));
  }
  const sceneLabel = (x) => { const m = mappingOf(x.mapping); return TL.proj.mappings.length > 1 && m ? T('scene_in', { name: x.name, mapping: m.name }) : x.name; };
  function findClip(id) {
    const s = D(); if (!s) return null;
    for (let ti = 0; ti < s.tracks.length; ti++) {
      const ci = s.tracks[ti].clips.findIndex((c) => c.id === id);
      if (ci >= 0) return { track: s.tracks[ti], clip: s.tracks[ti].clips[ci], ti, ci };
    }
    return null;
  }
  const findTrack = (id) => (D() ? D().tracks.find((t) => t.id === id) || null : null);
  const findCue = (id) => (D() ? D().cues.find((q) => q.id === id) || null : null);
  function selObj() {
    const s = TL.sel; if (!s || !D()) return null;
    if (s.kind === 'clip') return findClip(s.id);
    if (s.kind === 'track') return findTrack(s.id);
    if (s.kind === 'cue') return findCue(s.id);
    return null;
  }
  const allIds = () => {
    const s = D(), ids = new Set();
    if (!s) return ids;
    s.tracks.forEach((t) => { ids.add(t.id); t.clips.forEach((c) => ids.add(c.id)); });
    s.cues.forEach((q) => ids.add(q.id));
    return ids;
  };
  const clipCount = () => (D() ? D().tracks.reduce((n, t) => n + t.clips.length, 0) : 0);
  // at most two clips of a track at once (touching ends don't overlap)
  function overlapOk(clips) {
    const ev = [];
    clips.forEach((c) => { ev.push([c.start, 1]); ev.push([r2(c.start + c.length), -1]); });
    ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let n = 0;
    for (const e of ev) { n += e[1]; if (n > 2) return false; }
    return true;
  }
  const clipOk = (c, len) => c.start >= 0 && c.length >= 0.5 && r2(c.start + c.length) <= len + 1e-9 && c.fade_in >= 0 && c.fade_out >= 0
    && r2(c.fade_in + c.fade_out) <= c.length + 1e-9 && (c.level == null || (c.level >= 0 && c.level <= 1));

  // ---------------------------------------------------------------- undo / redo
  const snap = () => JSON.stringify(D());
  function pushUndo(before, tag) {
    const now = Date.now();
    if (!(tag && tag === TL.lastTag && now - TL.lastAt < 1200)) {
      TL.undo.push(before);
      if (TL.undo.length > 300) TL.undo.shift();
    }
    TL.redo = [];
    TL.lastTag = tag || ''; TL.lastAt = now;
  }
  // a change to the draft: fn mutates it and returns false to cancel (the draft is then restored)
  function edit(tag, fn, opts) {
    if (!D()) return false;
    const before = snap();
    let ok;
    try { ok = fn(D()); } catch (e) { console.error(e); ok = false; }
    if (ok === false) { TL.draft = JSON.parse(before); return false; }
    if (snap() === before) return false;
    pushUndo(before, tag);
    changed(opts);
    return true;
  }
  function undo() {
    if (!TL.undo.length) { say(T('nothing_undo')); return; }
    TL.redo.push(snap()); TL.lastTag = '';
    TL.draft = JSON.parse(TL.undo.pop());
    if (TL.sel && !selObj()) TL.sel = null;
    changed();
    say(T('undone'));
  }
  function redo() {
    if (!TL.redo.length) { say(T('nothing_redo')); return; }
    TL.undo.push(snap()); TL.lastTag = '';
    TL.draft = JSON.parse(TL.redo.pop());
    if (TL.sel && !selObj()) TL.sel = null;
    changed();
    say(T('redone'));
  }
  // after any change: dirty state, then what shows it (opts.quiet: not the lanes, a name is being typed in them)
  function changed(opts) {
    TL.dirty = !!TL.draft && sigOf(TL.draft) !== TL.savedSig;
    if (TL.stale && !TL.dirty) { TL.stale = false; lookShow(); }     // nothing of ours left: show the newer version
    renderHead();
    renderShows();
    renderWhere();
    if (!(opts && opts.quiet)) { renderTimeline(); renderInspector(); }
    else if (!(opts && opts.keepInsp)) renderInspector();
    renderTransport();
  }
  const say = (msg) => { if (msg) host.announce(msg); };

  // ---------------------------------------------------------------- snapping
  const gridStep = () => (TL.gridKey === 'off' ? 0 : Number(TL.gridKey));
  const nudgeStep = () => gridStep() || 0.5;
  function edgeTimes(exclClip, exclCue) {
    const s = D(), out = [0, s.length];
    s.tracks.forEach((t) => t.clips.forEach((c) => { if (c.id !== exclClip) { out.push(c.start); out.push(r2(c.start + c.length)); } }));
    s.cues.forEach((q) => { if (q.id !== exclCue) out.push(q.at); });
    out.push(r2(curT()));
    return out;
  }
  // the nearest clip edge or cue within a few pixels, else the grid
  function snapT(t, o) {
    o = o || {};
    if (o.free) return r2(t);
    if (TL.edges) {
      let best = null, bd = SNAP_PX / TL.pps;
      for (const c of edgeTimes(o.clip, o.cue)) { const d = Math.abs(c - t); if (d < bd) { bd = d; best = c; } }
      if (best != null) return r2(best);
    }
    const g = gridStep();
    return g ? r2(Math.round(t / g) * g) : r2(t);
  }
  // a moved clip snaps by its start or its end, whichever is nearer an edge
  function snapMove(start, len, o) {
    if (o.free) return r2(start);
    if (TL.edges) {
      let best = null, bd = SNAP_PX / TL.pps;
      for (const c of edgeTimes(o.clip, null)) {
        const d1 = Math.abs(c - start), d2 = Math.abs(c - (start + len));
        if (d1 < bd) { bd = d1; best = c; }
        if (d2 < bd) { bd = d2; best = c - len; }
      }
      if (best != null) return r2(best);
    }
    const g = gridStep();
    return g ? r2(Math.round(start / g) * g) : r2(start);
  }

  // ---------------------------------------------------------------- edits
  // where a pressed effect (kind "fx") or scene (kind "projection") goes: the selected track of that kind, else the top one
  function targetTrack(kind) {
    const s = D(); if (!s) return null;
    const k = kind || 'fx';
    const o = TL.sel && TL.sel.kind === 'track' ? findTrack(TL.sel.id) : TL.sel && TL.sel.kind === 'clip' ? (findClip(TL.sel.id) || {}).track : null;
    if (o && kindOf(o) === k) return o;
    for (let i = s.tracks.length - 1; i >= 0; i--) if (kindOf(s.tracks[i]) === k) return s.tracks[i];
    return null;
  }
  // a track still named after its group (or the whole room) follows a new group's name
  function setGroup(d, id, v) {
    const tr = d.tracks.find((x) => x.id === id); if (!tr) return;
    const gname = (g) => { if (!g) return T('whole_room'); const x = TL.list.groups.find((y) => y.id === g); return x ? x.name : null; };
    const old = gname(tr.group), nm = String(tr.name || '').trim().toLowerCase();
    const auto = !nm || (old && nm === old.toLowerCase()) || nm === 'whole room' || nm === 'hela rummet';
    tr.group = v;
    const nn = gname(v);
    if (auto && nn) tr.name = nn;
  }
  // the show's projection track (at most one): named "Projection", on top
  function addProjTrack(focus) {
    const s = D(); if (!s) return null;
    const have = projTrack();
    if (have) return have;
    if (s.tracks.length >= LIMITS.tracks) { host.toast(T('max_tracks'), true); return null; }
    if (!TL.proj.scenes.length) { host.toast(TL.proj.missing ? T('proj_old') : T('add_proj_none'), true); return null; }
    const names = new Set(s.tracks.map((t) => trackName(t).toLowerCase()));
    let name = T('proj_track_n'), n = 2;
    while (names.has(name.toLowerCase())) name = T('proj_track_n') + ' ' + n++;
    const id = newId('t-', allIds());
    edit('', (d) => { d.tracks.push({ id, name, kind: 'projection', mute: false, clips: [] }); });
    TL.sel = { kind: 'track', id };
    renderTimeline(); renderInspector();
    if (focus) focusFid('hname:' + id, true);
    return findTrack(id);
  }
  function addTrack(focus) {
    const s = D(); if (!s) return null;
    if (s.tracks.length >= LIMITS.tracks) { host.toast(T('max_tracks'), true); return null; }
    let n = s.tracks.length + 1;
    const names = new Set(s.tracks.map((t) => trackName(t).toLowerCase()));
    while (names.has(T('track_n', { n }).toLowerCase())) n++;
    // the next group no track uses yet, named after it; else the whole room
    const used = new Set(s.tracks.filter((t) => !isProj(t)).map((t) => t.group));
    const g = TL.list.groups.find((x) => !used.has(x.id) && !names.has(x.name.toLowerCase()));
    const id = newId('t-', allIds());
    edit('', (d) => { d.tracks.push({ id, name: g ? g.name : T('track_n', { n }), group: g ? g.id : '', mute: false, clips: [] }); });
    TL.sel = { kind: 'track', id };
    renderTimeline(); renderInspector();
    if (focus) focusFid('hname:' + id, true);
    return findTrack(id);
  }
  // a new clip of fx at time `at` on a track (made if there is none); its length fits before the end and the clips around it
  // (kind "projection": ref is a scene's id, and the clip goes on the projection track)
  function addClip(fxId, trackId, at, how, kind) {
    const s = D(); if (!s) return false;
    const proj = kind === 'projection';
    if (clipCount() >= LIMITS.clips) { host.toast(T('max_clips'), true); return false; }
    let track = trackId ? findTrack(trackId) : proj ? projTrack() : targetTrack('fx');
    if (track && isProj(track) !== proj) { host.toast(T('wrong_kind'), true); return false; }
    if (!track) { track = proj ? addProjTrack(false) : addTrack(false); if (!track) return false; }
    const tid = track.id;
    let start = r2(clamp(at, 0, s.length));
    // a scene clicked while a clip already covers the playhead: after the last clip of the projection track, touching it
    if (proj && how === 'key' && track.clips.some((c) => c.start <= start + 1e-6 && start < c.start + c.length - 1e-6)) {
      start = r2(Math.max(...track.clips.map((c) => c.start + c.length)));
    }
    if (start > s.length - 0.5) { host.toast(T('past_end'), true); return false; }
    let len = Math.min(NEW_CLIP, r2(s.length - start));
    // shorten it so it doesn't make three clips play at once
    const others = track.clips;
    const fits = (L) => overlapOk(others.concat([{ start, length: L }]));
    while (len >= 0.5 && !fits(len)) len = r2(len >= 2 ? len - 1 : len - 0.5);
    if (len < 0.5) { host.toast(T('no_room'), true); return false; }
    const f = Math.min(DEFAULT_FADE, r2(len / 4));
    const id = newId('k-', allIds());
    const ok = edit('', (d) => {
      const tr = d.tracks.find((x) => x.id === tid);
      tr.clips.push(proj ? { id, scene: fxId, start, length: len, fade_in: f, fade_out: f } : { id, fx: fxId, start, length: len, fade_in: f, fade_out: f, level: 1 });
      tr.clips.sort((a, b) => a.start - b.start);
    });
    if (!ok) return false;
    TL.sel = { kind: 'clip', id };
    renderTimeline(); renderInspector();
    say(T('added_clip', { fx: proj ? sceneName(fxId) : fxName(fxId), track: trackName(findTrack(tid)), at: fmtTime(start) }));
    if (how !== 'drop') focusFid('clip:' + id, false);
    return true;
  }
  function removeClip(id) {
    const f = findClip(id); if (!f) return;
    const name = clipName(f.clip), tid = f.track.id, idx = f.ci;
    edit('', (d) => { const tr = d.tracks.find((x) => x.id === tid); tr.clips = tr.clips.filter((c) => c.id !== id); });
    const tr = findTrack(tid);
    const next = tr && (tr.clips[Math.min(idx, tr.clips.length - 1)]);
    TL.sel = next ? { kind: 'clip', id: next.id } : { kind: 'track', id: tid };
    renderTimeline(); renderInspector();
    focusFid(next ? 'clip:' + next.id : 'hname:' + tid, false);
    say(T('removed_clip', { fx: name }));
  }
  function removeTrack(id) {
    const s = D(), i = s.tracks.findIndex((t) => t.id === id); if (i < 0) return;
    const name = trackName(s.tracks[i]);
    edit('', (d) => { d.tracks.splice(i, 1); });
    TL.solo.delete(id);
    const next = D().tracks[Math.min(i, D().tracks.length - 1)];
    TL.sel = next ? { kind: 'track', id: next.id } : null;
    renderTimeline(); renderInspector();
    if (next) focusFid('hname:' + next.id, false); else if (R.addTrack) R.addTrack.focus();
    host.toast(T('removed_track', { name }));
  }
  // dir +1 = up the screen = later in the list = over the others
  function moveTrack(id, dir) {
    const s = D(), i = s.tracks.findIndex((t) => t.id === id), j = i + dir;
    if (i < 0 || j < 0 || j >= s.tracks.length) return;
    edit('', (d) => { const [t] = d.tracks.splice(i, 1); d.tracks.splice(j, 0, t); });
  }
  function addCue(at) {
    const s = D(); if (!s) return;
    if (s.cues.length >= LIMITS.cues) { host.toast(T('max_cues'), true); return; }
    let n = s.cues.length + 1;
    const names = new Set(s.cues.map((q) => q.name.toLowerCase()));
    while (names.has(T('cue_n', { n }).toLowerCase())) n++;
    const id = newId('q-', allIds());
    const t = r2(clamp(at, 0, s.length));
    const there = s.cues.find((q) => Math.abs(q.at - t) < 0.05);    // one cue per moment: pick the one already here
    if (there) { selectThing({ kind: 'cue', id: there.id }, true); say(T('cue_exists', { cue: there.name })); return; }
    edit('', (d) => { d.cues.push({ id, name: T('cue_n', { n }), at: t, hold: false, fade: DEFAULT_FADE }); d.cues.sort((a, b) => a.at - b.at); });
    TL.sel = { kind: 'cue', id };
    renderTimeline(); renderInspector();
    focusFid('cue:' + id, false);
  }
  function removeCue(id) {
    const q = findCue(id); if (!q) return;
    const i = D().cues.indexOf(q);
    edit('', (d) => { d.cues = d.cues.filter((x) => x.id !== id); });
    const next = D().cues[Math.min(i, D().cues.length - 1)];
    TL.sel = next ? { kind: 'cue', id: next.id } : null;
    renderTimeline(); renderInspector();
    if (next) focusFid('cue:' + next.id, false); else if (R.addCue) R.addCue.focus();
    say(T('removed_cue', { name: q.name }));
  }
  // nudge a clip by dt seconds, or onto another track (dTrack: +1 = the row above)
  function nudgeClip(id, dt, dTrack) {
    const f = findClip(id); if (!f) return;
    const s = D();
    if (dTrack) {
      let j = f.ti + dTrack;                      // the next track of the same kind (effects and scenes don't mix)
      while (j >= 0 && j < s.tracks.length && kindOf(s.tracks[j]) !== kindOf(f.track)) j += dTrack;
      if (j < 0 || j >= s.tracks.length) return;
      const dest = s.tracks[j];
      if (!overlapOk(dest.clips.concat([f.clip]))) { host.toast(T('no_room'), true); return; }
      edit('', (d) => {
        const from = d.tracks[f.ti], to = d.tracks[j], c = from.clips.find((x) => x.id === id);
        from.clips = from.clips.filter((x) => x.id !== id); to.clips.push(c); to.clips.sort((a, b) => a.start - b.start);
      });
      focusFid('clip:' + id, false);
      say(T('moved_track', { fx: clipName(f.clip), track: trackName(findTrack(dest.id)) }));
      return;
    }
    const start = r2(clamp(f.clip.start + dt, 0, s.length - f.clip.length));
    if (start === f.clip.start) return;
    const ok = edit('nudge:' + id, (d) => {
      const tr = d.tracks[f.ti], c = tr.clips.find((x) => x.id === id);
      c.start = start; tr.clips.sort((a, b) => a.start - b.start);
      return overlapOk(tr.clips);
    });
    if (!ok) { host.toast(T('no_room'), true); return; }
    focusFid('clip:' + id, false);
    const c = findClip(id).clip;
    say(T('moved_clip', { fx: clipName(c), start: fmtTime(c.start), end: fmtTime(c.start + c.length) }));
  }
  function nudgeCue(id, dt) {
    const q = findCue(id); if (!q) return;
    const at = r2(clamp(q.at + dt, 0, D().length));
    if (at === q.at) return;
    edit('nudge:' + id, (d) => { const x = d.cues.find((y) => y.id === id); x.at = at; d.cues.sort((a, b) => a.at - b.at); });
    focusFid('cue:' + id, false);
    say(T('moved_cue', { name: q.name, at: fmtTime(at) }));
  }

  // ---------------------------------------------------------------- saving
  function validateDraft() {
    const s = D(); if (!s) return null;
    const nm = String(s.name || '').trim();
    if (!nm) return T('name_needed');
    if (nm.length > 60) return T('name_long');
    if (TL.list.shows.some((x) => x.id !== s.id && x.name.trim().toLowerCase() === nm.toLowerCase())) return T('name_taken');
    return null;
  }
  async function saveShow(quiet) {
    if (TL.saving && TL.inflight) {
      const ok = await TL.inflight;
      if (!ok) return false;
      return TL.dirty ? saveShow(quiet) : true;
    }
    if (!TL.dirty) return true;
    const bad = validateDraft();
    if (bad) { TL.saveErr = bad; renderHead(); return false; }
    TL.inflight = saveNow(quiet);
    return TL.inflight;
  }
  async function saveNow(quiet) {
    const pid = TL.pid, sid = TL.showId, seq = ++TL.saveSeq, sent = sigOf(TL.draft);
    const body = copy(TL.draft);
    body.name = String(body.name || '').trim();
    TL.looks++;                                      // (an answer on its way is older than this save)
    TL.saving = true; TL.saveErr = null; renderHead();
    try {
      const r = await window.Saves.put({ what: 'show', rev: TL.file, now: (x) => (isObj(x.show) ? x.show : null), same: (x) => sigOf(normShow(x)) === sigOf(normShow(body)),
        send: (rev) => req('PUT', pp(pid, '/' + encodeURIComponent(sid)), rev == null ? { show: body } : { show: body, rev }) });
      if (pid !== TL.pid || sid !== TL.showId || seq !== TL.saveSeq) return false;
      TL.saving = false;
      if (r.kept) { TL.stale = true; TL.saveErr = window.Saves.kept(); renderHead(); return false; }
      if (r.theirs) { takeShow(normShow(r.theirs), r.rev); loadList(); if (!quiet) host.toast(r.asked ? window.Saves.took() : T('saved_toast', { name: TL.saved.name })); return true; }
      const d = r.data;
      TL.file = d && d.rev != null ? d.rev : null; TL.stale = false;
      const s = normShow(d && d.show);
      TL.saved = s; TL.savedSig = sigOf(s);
      if (sigOf(TL.draft) === sent) {               // edits made meanwhile stay in the draft
        TL.draft = copy(s);
        if (TL.sel && !selObj()) TL.sel = null;
      }
      const row = TL.list.shows.find((x) => x.id === sid);
      if (row) Object.assign(row, { name: s.name, length: s.length, loop: s.loop, tracks: s.tracks.length,
        clips: s.tracks.reduce((n, t) => n + t.clips.length, 0), cues: s.cues.length });
      changed();
      if (!quiet) host.toast(T('saved_toast', { name: s.name }));
      return true;
    } catch (e) {
      if (seq !== TL.saveSeq) return false;
      TL.saving = false;
      TL.saveErr = errText(e);
      renderHead();
      return false;
    }
  }
  async function askDiscard() {
    if (!TL.dirty || TL.saving) return;
    const ok = await host.ask({ title: T('discard_title', { name: TL.saved ? TL.saved.name : '' }), text: T('discard_text'), go: T('discard'), danger: true });
    if (ok) { discard(); host.toast(T('discarded')); }
  }
  function discard() {
    if (!TL.saved) return;
    const before = snap();
    TL.draft = copy(TL.saved);
    if (before !== snap()) { TL.undo.push(before); TL.redo = []; TL.lastTag = ''; }   // Ctrl+Z still brings the draft back
    TL.saveErr = null;
    if (TL.sel && !selObj()) TL.sel = null;
    changed();
  }
  // switching shows with a draft: save, discard or stay
  function askUnsaved() {
    return new Promise((resolve) => {
      const name = TL.draft ? String(TL.draft.name || '').trim() || (TL.saved && TL.saved.name) || '' : '';
      const err = el('p', { class: 'form-error', role: 'alert', hidden: true });
      const d = el('dialog', { class: 'proj-dialog', 'aria-labelledby': 'tlUnsavedTitle', 'aria-describedby': 'tlUnsavedText' });
      const done = (v) => { d.close(); d.remove(); resolve(v); };
      const keep = el('button', { type: 'button', class: 'btn btn-ghost', text: T('keep_editing'), onclick: () => done(false) });
      const toss = el('button', { type: 'button', class: 'btn btn-danger-ghost', text: T('discard'), onclick: () => { discard(); done(true); } });
      const saveB = el('button', { type: 'button', class: 'btn btn-primary', text: T('save_go'), onclick: async () => {
        if (saveB.getAttribute('aria-disabled') === 'true') return;
        saveB.setAttribute('aria-disabled', 'true');
        if (await saveShow(true)) { done(true); return; }
        err.textContent = T('save_err', { msg: TL.saveErr || '?' }); err.hidden = false; saveB.removeAttribute('aria-disabled');
      } });
      d.append(el('div', { class: 'proj-dialog-body' },
        el('h2', { id: 'tlUnsavedTitle', text: T('unsaved_title', { name }) }),
        el('p', { class: 'proj-dialog-text', id: 'tlUnsavedText', text: T('unsaved_text', { name }) }),
        err, el('div', { class: 'proj-dialog-actions' }, keep, toss, saveB)));
      d.addEventListener('cancel', (e) => { e.preventDefault(); done(false); });
      document.body.append(d);
      d.showModal();
      keep.focus();
    });
  }

  // ---------------------------------------------------------------- the show list
  async function pickShow(id) {
    if (id === TL.showId) return;
    if (TL.dirty && !(await askUnsaved())) return;
    stopPreview(false);
    resetShow(id);
    rememberShow(TL.pid, id);
    render();
    loadShow(id);
  }
  function freeName(base) {
    const taken = new Set(TL.list.shows.map((s) => s.name.trim().toLowerCase()));
    if (!taken.has(base.toLowerCase())) return base;
    let n = 2;
    while (taken.has((base + ' ' + n).toLowerCase())) n++;
    return base + ' ' + n;
  }
  const nameClash = (name, except) => TL.list.shows.some((s) => s.id !== except && s.name.trim().toLowerCase() === name.trim().toLowerCase());
  async function newShow() {
    if (TL.list.shows.length >= LIMITS.shows) { host.toast(T('max_shows'), true); return; }
    if (TL.dirty && !(await askUnsaved())) return;
    let n = TL.list.shows.length + 1;
    while (nameClash(T('show_n', { n }))) n++;
    let then = null;      // focus after the dialog has closed (it gives the focus back to its opener)
    await host.ask({ title: T('new_title'), text: T('new_text'), input: true, value: T('show_n', { n }), go: T('create'), run: async (name) => {
      if (nameClash(name)) throw new Error(T('name_taken'));
      const d = await req('POST', pp(TL.pid), { name });
      const s = normShow(d && d.show);
      host.toast(T('created', { name: s.name }));
      stopPreview(false);
      resetShow(s.id);
      rememberShow(TL.pid, s.id);
      TL.saved = s; TL.savedSig = sigOf(s); TL.draft = copy(s);
      await loadList(s.id);
      then = 'show:' + s.id;
    } }).catch((e) => host.toast(errText(e), true));
    if (then) focusFid(then, true);
  }
  async function renameShow() {
    const cur = TL.list.shows.find((s) => s.id === TL.showId); if (!cur || !TL.saved) return;
    await host.ask({ title: T('rename_title', { name: cur.name }), input: true, value: cur.name, go: T('rename_go'), run: async (name) => {
      if (nameClash(name, cur.id)) throw new Error(T('name_taken'));
      const body = copy(TL.saved); body.name = name;
      const d = await req('PUT', pp(TL.pid, '/' + encodeURIComponent(cur.id)), { show: body });
      const s = normShow(d && d.show);
      const wasDirty = TL.dirty;
      TL.saved = s; TL.savedSig = sigOf(s);
      if (TL.draft && String(TL.draft.name).trim() === cur.name) TL.draft.name = s.name;
      if (!wasDirty) TL.draft = copy(s);
      cur.name = s.name;
      changed();
      host.toast(T('renamed', { name: s.name }));
    } });
  }
  async function duplicateShow() {
    const cur = TL.list.shows.find((s) => s.id === TL.showId); if (!cur) return;
    if (TL.list.shows.length >= LIMITS.shows) { host.toast(T('max_shows'), true); return; }
    let then = null;
    await host.ask({ title: T('dup_title', { name: cur.name }), text: T(TL.dirty ? 'dup_text_dirty' : 'dup_text'), input: true,
      value: freeName(cur.name + T('copy_suffix')), go: T('dup_go'), run: async (name) => {
        if (nameClash(name)) throw new Error(T('name_taken'));
        const d = await req('POST', pp(TL.pid), { duplicate: cur.id, name });
        const s = normShow(d && d.show);
        host.toast(T('created', { name: s.name }));
        if (TL.dirty) { await loadList(); return; }     // the draft stays open; the copy is in the list
        stopPreview(false);
        resetShow(s.id);
        rememberShow(TL.pid, s.id);
        TL.saved = s; TL.savedSig = sigOf(s); TL.draft = copy(s);
        await loadList(s.id);
        then = 'show:' + s.id;
      } });
    if (then) focusFid(then, true);
  }
  async function deleteShow() {
    const cur = TL.list.shows.find((s) => s.id === TL.showId); if (!cur) return;
    const L = TL.live, playing = !!(L && L.playing && L.project === TL.pid && L.id === cur.id);
    let then = null;
    await host.ask({ title: T('delete_title', { name: cur.name }), text: T('delete_text'), extra: playing ? T('delete_playing') : null,
      go: T('delete_go'), danger: true, run: async () => {
        await req('DELETE', pp(TL.pid, '/' + encodeURIComponent(cur.id)));
        host.toast(T('deleted', { name: cur.name }));
        rememberShow(TL.pid, null);
        stopPreview(false);
        resetShow(null);
        await loadList();
        const first = TL.list.shows[0];
        then = first ? 'show:' + first.id : 'newshow';
      } });
    if (then) focusFid(then, true);
  }

  // ---------------------------------------------------------------- the transport
  const cuesOf = () => (D() ? D().cues : []);
  const curT = () => (lightsFollow() ? liveT() : TL.pv.t);
  function liveT() {
    const L = TL.live; if (!L) return 0;
    let t = L.t;
    if (L.playing && !L.paused && !L.holding && !L.ended && !(L.timecode && L.timecode.state !== 'running')) t += (performance.now() - TL.liveAt) / 1000;
    return clamp(t, 0, L.length || t);
  }
  // in lights mode, the selected show playing on the lights: the playhead is theirs
  const lightsFollow = () => lightsMode() && !!TL.live && TL.live.playing && TL.live.project === TL.pid && TL.live.id === TL.showId;
  function cueAt(t) {                                  // the current cue: the last one at or before t
    let cur = null;
    for (const q of cuesOf()) { if (q.at <= t + 0.005) cur = q; else break; }
    return cur;
  }
  const cueAfter = (t) => cuesOf().find((q) => q.at > t + 0.005) || null;
  // the preview reaches these moments: the cues there draw their CO2 jets
  const jetsAt = (from, to) => { if (TL.view) for (const q of cuesOf()) if (q.jets && q.at > from && q.at <= to) TL.view.fireJets(q.jets); };
  const hasJets = () => !!(TL.layout && Array.isArray(TL.layout.tubes) && TL.layout.tubes.some((t) => t.fx && t.fx.jet));

  // the preview's own transport (no server): the same rules as the lights (docs/timeline.md)
  function pvPlay(from) {
    const P = TL.pv, s = D(); if (!s) return;
    if (from != null) P.t = clamp(from, 0, s.length);
    P.playing = true; P.paused = false; P.ended = false; P.dark = null; P.last = performance.now();
    const q = cuesOf().find((x) => x.hold && Math.abs(x.at - P.t) < 0.005);
    P.holding = q ? q.id : null;
    jetsAt(P.t - 0.005, P.t + 0.005);
    ensureFrames();
  }
  function pvJump(to, fade) {
    const P = TL.pv, s = D(); if (!s) return;
    const now = performance.now();
    if (fade > 0 && P.playing) P.fade = { from: P.t, at: now, dur: fade * 1000 };
    P.t = clamp(to, 0, s.length);
    P.ended = false; P.last = now;
    const q = cuesOf().find((x) => x.hold && Math.abs(x.at - P.t) < 0.005);
    P.holding = q && P.playing ? q.id : null;
    if (P.playing) jetsAt(P.t - 0.005, P.t + 0.005);
  }
  function pvGo() {
    const P = TL.pv, s = D();
    if (!P.playing) { pvPlay(); return; }
    P.paused = false; P.last = performance.now();               // GO also ends a pause
    if (P.holding) { P.holding = null; return; }
    if (P.ended) return;                                          // the end of a show that doesn't loop
    const q = cueAfter(P.t) || (s && s.loop ? cuesOf()[0] : null); // looping: after the last cue, the first
    if (!q) return;
    pvJump(q.at, q.fade);
  }
  function pvBack() {
    const P = TL.pv;
    const cur = cueAt(P.t);
    const list = cuesOf();
    const i = cur ? list.indexOf(cur) : -1;
    const prev = i > 0 ? list[i - 1] : null;
    if (!P.playing) { P.t = prev ? prev.at : 0; P.ended = false; P.dark = null; return; }
    pvJump(prev ? prev.at : 0, prev ? prev.fade : DEFAULT_FADE);
  }
  function pvStop(fade) {
    const P = TL.pv;
    if (P.playing && fade) P.dark = { at: performance.now(), dur: fade * 1000 };
    P.playing = false; P.paused = false; P.holding = null; P.ended = false; P.fade = null;
  }
  function stopPreview() { pvStop(0); TL.pv.dark = null; }
  // advance the preview's playhead: holds stop it, the end loops or holds
  function pvTick(now) {
    const P = TL.pv, s = D();
    const dt = Math.min(0.5, Math.max(0, (now - (P.last || now)) / 1000));
    P.last = now;
    if (P.fade && now - P.fade.at >= P.fade.dur) P.fade = null;
    if (!s || !P.playing || P.paused || P.holding || P.ended) return;
    const t0 = P.t, t1 = t0 + dt;
    const hold = cuesOf().find((q) => q.hold && q.at > t0 + 1e-6 && q.at <= t1 + 1e-6);
    jetsAt(t0 + 0.005, hold ? hold.at : Math.min(t1, s.length));
    if (hold) { P.t = hold.at; P.holding = hold.id; say(T('ann_holding', { cue: hold.name })); return; }
    if (t1 >= s.length) {
      if (s.loop) {
        P.fade = { from: Math.min(t1, s.length), at: now, dur: 1000 }; P.t = t1 - s.length; if (P.t >= s.length) P.t = 0;
        jetsAt(-1, P.t + 0.005);
        const h0 = cuesOf().find((q) => q.hold && q.at <= P.t + 1e-6);    // a hold at (or just after) the start holds there
        if (h0) { P.t = h0.at; P.holding = h0.id; say(T('ann_holding', { cue: h0.name })); }
      }
      else { P.t = s.length; P.ended = true; say(T('ann_ended')); }
      return;
    }
    P.t = t1;
  }

  // what the transport buttons do: the preview, or the lights
  async function lightsCall(path, body) {
    try {
      const d = await req('POST', '/api/show/' + path, body || {});
      if (isObj(d) || d === null) { setLive(isObj(d) && isObj(d.show) && d.project == null ? d.show : d); }
      return true;
    } catch (e) { host.toast(errText(e), true); return false; }
  }
  function setLive(raw) {
    const L = normLive(raw);
    TL.live = L; TL.liveAt = performance.now(); TL.liveSeen = true;
    renderTransport(); renderWhere(); renderStopped(); renderShows(); renderIgnored();
    if (TL.remote && R.rRoot) renderRemote();
  }
  // at: seconds, a cue id, or null (the start)
  function lightsPlay(at) {
    if (TL.dirty) host.toast(T('lights_saved_only'));
    return lightsCall('play', { project: TL.pid, show: TL.showId, at: at == null ? null : typeof at === 'string' ? at : r2(at) });
  }
  // the cue the lights can pick up again: this show, stopped (not deleted), at a cue it still has
  function resumeCue() {
    const L = TL.live;
    if (!L || L.playing || !L.stopped || !L.stopped.cue || L.project !== TL.pid || L.id !== TL.showId) return null;
    return findCue(L.stopped.cue) || null;
  }
  function doPlayPause() {
    if (!D()) return;
    if (lightsMode()) {
      const L = TL.live;
      if (L && L.playing && L.project === TL.pid && L.id === TL.showId && !L.ended) { if (!tcBlocked(L)) lightsCall('pause', { paused: !L.paused }); }
      else lightsPlay(L && L.ended && L.id === TL.showId ? 0 : TL.pv.t);
      return;
    }
    const P = TL.pv;
    if (!P.playing || P.ended) pvPlay(P.ended ? 0 : null);
    else { P.paused = !P.paused; P.last = performance.now(); }
    renderTransport();
  }
  function doGo() {
    if (!D() && !(TL.phone && TL.remote.picked)) return;
    if (TL.phone) { remoteGo(); return; }
    if (lightsMode()) {
      const L = TL.live;
      if (L && L.playing && L.project === TL.pid) { if (!tcBlocked(L)) lightsCall('go'); }
      else if (resumeCue()) lightsPlay(resumeCue().id);            // GO picks up where the show was stopped
      else lightsPlay(TL.pv.t);
      return;
    }
    pvGo(); renderTransport();
  }
  function doBack() {
    if (TL.phone) { if (TL.live && TL.live.playing && !tcBlocked(TL.live)) lightsCall('back'); return; }
    if (!D()) return;
    if (lightsMode() && TL.live && TL.live.playing && TL.live.project === TL.pid) { if (!tcBlocked(TL.live)) lightsCall('back'); return; }
    pvBack(); renderTransport(); renderPlayhead(true);
  }
  function doStop() {
    if (TL.phone || lightsMode()) {
      if (TL.live && TL.live.playing) lightsCall('stop', { fade: STOP_FADE });
      if (TL.phone) return;
    }
    pvStop(STOP_FADE); renderTransport();
  }
  function doResume() {
    const L = TL.live; if (!L || !L.stopped) return;
    lightsCall('play', { project: L.project, show: L.id, at: L.stopped.cue || r2(L.t) }).then((ok) => {
      const go = TL.phone ? R.rGo : R.tGo;
      if (ok && go && !go.closest('[hidden]')) go.focus();          // the notice (and its button) goes away
    });
  }
  function playFrom(at) {
    if (lightsMode()) { lightsPlay(at); return; }
    pvPlay(at); renderTransport(); renderPlayhead(true);
  }
  // the playhead moved by hand (the ruler, Home, End)
  function seek(t) {
    const s = D(); if (!s) return;
    if (lightsFollow()) return;
    const P = TL.pv;
    P.t = clamp(r2(t), 0, s.length);
    P.holding = null; P.ended = false; P.dark = null; P.fade = null; P.last = performance.now();
    renderPlayhead(true); renderTransport();
    ensureFrames();
  }
  function setTarget(v) {
    if (v === 'lights' && !isOn()) return;
    TL.target = v;
    if (v === 'preview') TL.lastStrips = null;
    renderTransport(); renderWhere(); renderPreviewNote(); renderPlayhead(true);
    ensureFrames();
  }

  // ---------------------------------------------------------------- the 3D preview
  function dropView() {
    if (TL.viewRO) { TL.viewRO.disconnect(); TL.viewRO = null; }
    if (TL.view) { try { TL.view.destroy(); } catch (e) { /* gone */ } TL.view = null; }
    if (TL.viewHost) { TL.viewHost.remove(); TL.viewHost = null; }
    TL.frame.had = false; TL.frame.busySince = 0; TL.frame.catching = false;   // a new view has no frame to keep yet
  }
  function mountView() {
    if (!window.View3D || !R.previewBox) return;
    const lay = TL.layout;
    if (!lay || !Array.isArray(lay.tubes) || !lay.tubes.length) { dropView(); renderPreviewNote(); return; }
    if (TL.view) { TL.view.setLayout(lay); return; }
    TL.viewHost = el('div', { class: 'v3d-host tl-v3d' });
    R.previewBox.append(TL.viewHost);
    let settings = null;
    try { settings = JSON.parse(host.store.get('tlV3d') || 'null'); } catch (e) { settings = null; }
    let view;
    try {
      view = window.View3D.mount(TL.viewHost, { layout: lay, settings: settings || undefined, strings: host.v3Strings(), hint: false,
        roomHeight: lay.room && lay.room.height ? lay.room.height : undefined,
        onSettingsChange: (st) => host.store.set('tlV3d', JSON.stringify(st)), onLost: () => {} });
    } catch (e) { view = { supported: false }; }
    if (!view.supported) { TL.viewHost.replaceChildren(el('p', { class: 'hint', text: 'WebGL2' })); return; }
    TL.view = view;
    TL.viewHost.setAttribute('role', 'img');
    TL.viewHost.setAttribute('aria-label', T('preview_label', { name: nameOf(TL.pid) }));
    let size = null;
    const fit = () => {
      if (!TL.view || !TL.viewHost) return;
      const r = TL.viewHost.getBoundingClientRect();
      if (r.width < 40 || r.height < 40) return;
      if (size && Math.abs(size[0] - r.width) < 8 && Math.abs(size[1] - r.height) < 8) return;
      const first = !size;
      size = [r.width, r.height];
      TL.view.resize();
      if (first || !(TL.view.interactedAt && TL.view.interactedAt())) TL.view.frameAll();
    };
    if (window.ResizeObserver) { TL.viewRO = new ResizeObserver(fit); TL.viewRO.observe(TL.viewHost); }
    setTimeout(fit, 0);
    renderPreviewNote();
  }
  // Film: the draft as it stands, seen from the preview's camera (web/film.js)
  function openFilm() {
    if (!window.Film || !D()) return;
    if (!TL.view || TL.view.isLost()) { host.toast(T('film_none'), true); return; }
    if (TL.pv.playing && !TL.pv.paused && !lightsMode()) doPlayPause();
    const lay = TL.layout;
    window.Film.open({ project: TL.pid, show: JSON.parse(JSON.stringify(D())), layout: lay, settings: TL.view.getSettings(), pose: TL.view.getPose(), roomHeight: lay.room && lay.room.height ? lay.room.height : undefined,
      strings: host.v3Strings(), name: D().name, lang: host.lang, store: host.store });
  }
  // Recordings (web/recording.js): the open project's, with the show that is open here
  function openRecordings() {
    const s = TL.phone ? null : D();
    window.Recording.open({ project: TL.phone && host.state() && host.state().project ? host.state().project.id : TL.pid,
      save: async () => { if (!(await saveShow(true))) throw new Error(T('save_err', { msg: TL.saveErr || '?' })); },
      show: s ? { id: s.id, name: String(s.name || '').trim() || (TL.saved && TL.saved.name) || '', seconds: s.length, holds: window.Recording.Logic.holds(s), dirty: TL.dirty } : null });
  }
  function renderRecs() {
    const r = window.Recording;
    R.recs.hidden = !r || !r.supported() || host.remote();
    if (R.recs.hidden) return;
    const [text, now] = r.button(), title = now || r.T('button_title'), name = now ? text + ' ' + now : text;       // (a dot, not other words: the head keeps its width)
    if (R.recs.title === title && R.recsWord.textContent === text) return;
    R.recsWord.textContent = text; R.recsDot.hidden = !now; R.recs.title = title; R.recs.setAttribute('aria-label', name);
  }
  // blend two frames (hex strings per strip): a + (b - a) * p, and dim: x * k

  const dimFrame = (f, k) => f.map((s) => (typeof s === 'string' ? s.replace(/[0-9a-f]{2}/gi, (h) => Math.round(parseInt(h, 16) * k).toString(16).padStart(2, '0')) : s));
  const black = (f) => f.map((s) => (typeof s === 'string' ? '0'.repeat(s.length) : s));

  // a projection message from the server (a 409 "The show controls the projection", or the frame's projection.error):
  // a toast, once per message and at most every 10 s
  function projNote(msg) {
    const P = TL.proj;
    if (!msg) { P.projMsg = ''; return; }
    if (msg === P.projMsg && Date.now() - P.projMsgAt < 10000) return;
    P.projMsg = msg; P.projMsgAt = Date.now();
    host.toast(msg, true);
  }
  // one frame request at a time, spaced by at least 3x what the last one took (as Setup's preview): at most ~10/s
  // while playing, ~5/s otherwise; nothing while hidden, on the lights or on a phone
  function ensureFrames() { if (!TL.frame.busy && !TL.frame.timer) frameTick(); }
  function frameTick() {
    clearTimeout(TL.frame.timer); TL.frame.timer = 0;
    if (!TL.visible || TL.phone || document.hidden || host.remote()) return;
    // (no 3D view, as in a project without lights: frames still go while the projection track drives the windows)
    const projOnly = !TL.view && !!D() && !!(projTrack() && TL.pv.playing || TL.frame.drove);
    if (lightsMode() || (!TL.view && !projOnly) || !D() || TL.frame.busy) {
      if (!lightsMode()) TL.frame.timer = setTimeout(frameTick, 250);
      return;
    }
    const pid = TL.pid, P = TL.pv, now = performance.now();
    const solo = TL.solo.size ? Array.from(TL.solo) : undefined;
    const fade = P.fade && now - P.fade.at < P.fade.dur ? P.fade : null;
    const askT = r2(P.t);
    // the projection track renders nothing on the LEDs (the server leaves it out); while the preview plays, is paused or
    // holds, it drives this project's projector windows ("projection": {"drive", "playing"}); one drive:false after that
    // hands them back at once (else the server does after 2 s without frames)
    const body = { show: D(), t: askT, client: TL.frame.client, solo };
    const drive = !!projTrack() && P.playing;
    if (drive || TL.frame.drove) body.projection = { drive, playing: drive && !P.paused && !P.holding && !P.ended };
    // a cue's fade in one request: the server blends the outgoing position (from.t) with t, mix = the weight of t
    if (fade) body.from = { t: r2(Math.min(D().length, fade.from + (now - fade.at) / 1000)), mix: Math.round(clamp((now - fade.at) / fade.dur, 0, 1) * 1000) / 1000 };
    TL.frame.busy = true;
    const t0 = performance.now();
    let wait = 100;
    req('POST', pp(pid, '/frame'), body, AbortSignal.timeout ? AbortSignal.timeout(3000) : undefined).then((a) => {
      wait = Math.max(P.playing && !P.paused ? 100 : 200, 3 * (performance.now() - t0));
      // over the server's time budget it sends its last frame again, with the t it was made for: ask less often
      if (a && typeof a.t === 'number' && Math.abs(a.t - askT) > 0.01) wait = Math.max(wait, 500);
      if (!body.projection || !body.projection.drive) TL.frame.drove = false; else TL.frame.drove = true;
      projNote(a && isObj(a.projection) && typeof a.projection.error === 'string' ? a.projection.error : '');
      if (pid !== TL.pid || lightsMode() || !TL.view) return;
      // "busy": a dark stand-in while the preview's share of the CPU is spent; keep the last frame instead
      const busy = !!(a && a.busy === true);
      if (busy) {
        if (!TL.frame.busySince) TL.frame.busySince = performance.now();
        wait = Math.max(wait, 300);
      } else TL.frame.busySince = 0;
      const catching = busy && TL.frame.had && performance.now() - TL.frame.busySince > 1500;
      if (catching !== !!TL.frame.catching) { TL.frame.catching = catching; renderPreviewNote(); }
      let tubes = a && Array.isArray(a.tubes) ? a.tubes : null;
      if (busy && TL.frame.had) tubes = null;
      if (tubes && P.dark) {
        const k = 1 - clamp((performance.now() - P.dark.at) / P.dark.dur, 0, 1);
        tubes = k <= 0 ? black(tubes) : dimFrame(tubes, k);
      }
      if (tubes) { TL.view.setFrame(tubes); if (!busy) { TL.frame.had = true; TL.simHeads = isObj(a.heads) ? a.heads : null; showHeads(); } }
      const msg = a && a.error ? String(a.error) : null;
      if (msg !== TL.frame.err) { TL.frame.err = msg; renderPreviewNote(); }
    }).catch((e) => {
      wait = 1500;
      if (e.status === 409) projNote(errText(e));                 // ("The show controls the projection")
      const msg = e.status ? errText(e) : T('offline');
      if (msg !== TL.frame.err) { TL.frame.err = msg; renderPreviewNote(); }
    }).finally(() => {
      TL.frame.busy = false;
      if (TL.visible && !TL.phone && !document.hidden) TL.frame.timer = setTimeout(frameTick, wait);
    });
  }

  function showHeads() {                               // where the moving heads point: on the lights, or as the preview's effects aim them
    const heads = (lightsMode() ? TL.heads : TL.simHeads) || null;
    if (TL.headsIn !== heads || TL.headsView !== TL.view) { TL.headsIn = heads; TL.headsView = TL.view; TL.view.setHeads(heads); }
  }

  // ---------------------------------------------------------------- the animation loop: playhead, time, live
  function loop(now) {
    TL.raf = 0;
    if (!TL.visible) return;
    if (!TL.phone) {
      if (!lightsMode()) {
        pvTick(now);
        // a fade ends, a hold or the end is reached between clicks: show it
        const P = TL.pv, sig = [P.playing, P.paused, !!P.holding, P.ended, !!P.fade].join();
        if (sig !== TL.pvSig) { TL.pvSig = sig; renderTransport(); }
      }
      renderPlayhead(false);
      renderClock();
    } else renderRemoteClock();
    TL.raf = requestAnimationFrame(loop);
  }
  const startLoop = () => { if (!TL.raf) TL.raf = requestAnimationFrame(loop); };

  // ---------------------------------------------------------------- building the page
  function build() {
    const v = $('view-timeline');
    R.view = v;
    R.heading = el('h2', { class: 'view-title', id: 'tlHeading' });
    R.sub = el('p', { class: 'editor-sub tl-sub' });
    R.saveState = el('span', { class: 'save-state', 'aria-live': 'polite' });
    R.discard = el('button', { type: 'button', class: 'btn btn-small btn-ghost', onclick: askDiscard });
    R.save = el('button', { type: 'button', class: 'btn btn-small btn-primary', onclick: () => saveShow() });
    R.saveBox = el('div', { class: 'map-save tl-save' }, R.saveState, R.discard, R.save);
    R.saveErr = el('p', { class: 'form-error tl-save-err', role: 'alert', hidden: true });
    R.saveNote = el('p', { class: 'hint tl-save-err', role: 'status', hidden: true });
    R.recs = el('button', { type: 'button', class: 'btn btn-small tl-recs', hidden: true, onclick: openRecordings }, R.recsDot = el('span', { class: 'dot is-on', 'aria-hidden': 'true', hidden: true }), R.recsWord = el('span'));
    R.head = el('header', { class: 'view-head tl-head-bar' }, R.heading, R.sub, R.recs, R.saveBox);
    R.remoteNote = el('p', { class: 'panel-intro tl-remote-note', hidden: true });
    R.old = el('p', { class: 'form-error tl-old', role: 'alert', hidden: true });

    // ---- the editor (desktop)
    R.editor = el('div', { class: 'tl-editor' });
    // transport
    const tbtn = (cls, icon, onclick) => el('button', { type: 'button', class: 'btn tl-tbtn ' + cls, onclick }, svg(icon), el('span', { class: 'tl-tbtn-text' }));
    R.tBack = tbtn('tl-back', 'i-back', doBack);
    R.tPlay = tbtn('tl-play', 'i-play', doPlayPause);
    R.tStop = tbtn('tl-stop', 'i-stop', doStop);
    R.tGo = el('button', { type: 'button', class: 'btn btn-primary tl-go', onclick: doGo }, el('span', { class: 'tl-go-text' }));
    // Space on a transport button is GO (the operator's key), not that button
    R.tIgnored = el('span', { class: 'tl-ignored', role: 'status', 'aria-live': 'polite' });
    R.tTime = el('span', { class: 'tl-time-now' });
    R.tLen = el('span', { class: 'tl-time-len' });
    R.tTc = el('span', { class: 'tag is-on tl-time-tc', hidden: true });         // "TC": the show on the lights follows timecode
    R.tTimeBox = el('div', { class: 'tl-time', role: 'group' }, R.tTime, R.tLen, R.tTc);
    R.tCueNowL = el('span', { class: 'tl-cue-l' }); R.tCueNow = el('span', { class: 'tl-cue-v' });
    R.tCueNextL = el('span', { class: 'tl-cue-l' }); R.tCueNext = el('span', { class: 'tl-cue-v' });
    R.tCueNextHold = el('span', { class: 'tl-cue-v-hold' });          // its own span: only the name gets "…"
    R.tState = el('p', { class: 'tl-state' });
    // a clip that fails (the server retries it): said calmly, never an alert
    R.tErr = el('p', { class: 'tl-state-err', role: 'status' });
    R.tCues = el('div', { class: 'tl-cues' }, el('p', { class: 'tl-cue' }, R.tCueNowL, R.tCueNow), el('p', { class: 'tl-cue' }, R.tCueNextL, R.tCueNext, R.tCueNextHold),
      R.stateRow = el('div', { class: 'tl-state-row' }, R.tState, R.tIgnored, R.tErr));                  // one line: the transport never grows
    R.tgtPreview = el('button', { type: 'button', role: 'radio', 'aria-checked': 'true', onclick: () => setTarget('preview') });
    R.tgtLights = el('button', { type: 'button', role: 'radio', 'aria-checked': 'false', onclick: () => setTarget('lights') });
    R.tgt = el('div', { class: 'seg tl-target', role: 'radiogroup' }, R.tgtPreview, R.tgtLights);
    R.tgt.addEventListener('keydown', (e) => {               // a radio group: the arrows pick
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      const to = TL.target === 'preview' && isOn() ? 'lights' : 'preview';
      setTarget(to); (to === 'lights' ? R.tgtLights : R.tgtPreview).focus();
    });
    R.transport = el('div', { class: 'tl-transport', role: 'group' },
      el('div', { class: 'tl-tbtns' }, R.tBack, R.tPlay, R.tStop), R.tGo, R.tTimeBox, R.tCues, R.tgt);
    // where it goes, and what happened on the lights
    R.whereText = el('span', { class: 'tl-where-text' });
    R.whereRun = el('button', { type: 'button', class: 'link-btn tl-where-run', onclick: runHere });
    R.whereOpen = el('button', { type: 'button', class: 'link-btn tl-where-open', onclick: () => { if (TL.live) pickShow(TL.live.id); } });
    R.where = el('p', { class: 'tl-where' }, R.whereText, ' ', R.whereOpen, ' ', R.whereRun);
    R.stoppedText = el('span', { class: 'tl-stopped-text' });
    R.stoppedBtn = el('button', { type: 'button', class: 'btn btn-small tl-resume', onclick: doResume });
    R.stopped = el('div', { class: 'live-notice tl-stopped', role: 'status', hidden: true }, R.stoppedText, R.stoppedBtn);
    R.nightText = el('span', { class: 'tl-night-text' });
    R.nightBtn = el('button', { type: 'button', class: 'btn btn-small tl-night-btn', onclick: lightUp });
    R.nightOff = el('button', { type: 'button', class: 'btn btn-small', onclick: nightOff });
    R.night = el('div', { class: 'live-notice tl-night', role: 'status', hidden: true }, R.nightText, R.nightBtn, R.nightOff);
    // one row under the transport for all of it, with room kept so a notice doesn't push the editor down
    R.supply = el('p', { class: 'hint tl-supply', hidden: true });      // a power supply its lights wait for
    R.notes = el('div', { class: 'tl-notes' }, R.where, R.supply, R.stopped, R.night);

    // left: shows and effects
    R.showsTitle = el('h3', { class: 'sub-title tl-col-title', id: 'tlShowsTitle' });
    R.newShow = el('button', { type: 'button', class: 'btn btn-small tl-new', 'data-fid': 'newshow', onclick: newShow }, svg('i-plus'), el('span', { class: 'tl-new-text' }));
    R.showList = el('ul', { class: 'tl-shows', 'aria-labelledby': 'tlShowsTitle' });
    R.showsEmpty = el('p', { class: 'hint tl-shows-empty', hidden: true });
    R.showActs = el('div', { class: 'tl-show-acts' },
      el('button', { type: 'button', class: 'link-btn', 'data-act': 'rename', onclick: renameShow }),
      el('button', { type: 'button', class: 'link-btn', 'data-act': 'duplicate', onclick: duplicateShow }),
      el('button', { type: 'button', class: 'link-btn tl-danger', 'data-act': 'delete', onclick: deleteShow }));
    R.listLoading = el('p', { class: 'hint', hidden: true });
    R.phoneHint = el('p', { class: 'hint tl-phone-hint' });
    R.listErr = el('p', { class: 'form-error', role: 'alert', hidden: true }, el('span'), ' ',
      el('button', { type: 'button', class: 'link-btn', onclick: () => { TL.list.err = null; render(); loadList(); } }));
    R.fxTitle = el('h3', { class: 'sub-title tl-col-title', id: 'tlFxTitle' });
    R.fxHint = el('p', { class: 'hint tl-fx-hint', id: 'tlFxHint' });
    R.fxList = el('ul', { class: 'tl-fx', 'aria-labelledby': 'tlFxTitle', 'aria-describedby': 'tlFxHint' });
    // the project's projection scenes, for the projection track (shown once the project has scenes or a projection track)
    R.srcTitle = el('h3', { class: 'sub-title tl-col-title', id: 'tlSrcTitle' });
    R.srcHint = el('p', { class: 'hint tl-fx-hint', id: 'tlSrcHint' });
    R.srcList = el('ul', { class: 'tl-fx tl-src', 'aria-labelledby': 'tlSrcTitle', 'aria-describedby': 'tlSrcHint' });
    R.left = el('div', { class: 'tl-left' },
      el('section', { class: 'tl-shows-sec', 'aria-labelledby': 'tlShowsTitle' },
        el('div', { class: 'tl-col-head' }, R.showsTitle, R.newShow), R.listLoading, R.listErr, R.showList, R.showsEmpty, R.showActs, R.phoneHint),
      el('section', { class: 'tl-fx-sec', 'aria-labelledby': 'tlFxTitle' }, R.fxTitle, R.fxHint, R.fxList),
      R.srcSec = el('section', { class: 'tl-fx-sec tl-src-sec', 'aria-labelledby': 'tlSrcTitle', hidden: true }, R.srcTitle, R.srcHint, R.srcList));

    // centre: tools, ruler, tracks
    R.snapSel = el('select', { class: 'map-snap-sel', id: 'tlSnap', onchange: (e) => { TL.gridKey = e.target.value; host.store.set('tlSnap', TL.gridKey === '1' ? null : TL.gridKey); renderRulerTicks(); } });
    R.snapLab = el('label', { class: 'map-snap-field', for: 'tlSnap' });
    R.edgesIn = el('input', { type: 'checkbox', id: 'tlEdges', checked: true, onchange: (e) => { TL.edges = e.target.checked; host.store.set('tlEdges', TL.edges ? null : '0'); } });
    R.edgesLab = el('label', { class: 'map-check', for: 'tlEdges' });
    R.zoomOut = el('button', { type: 'button', class: 'icon-only map-icon', onclick: () => zoomBy(1 / 1.5) }, el('span', { class: 'tl-zoom-glyph', 'aria-hidden': 'true', text: '−' }));
    R.zoomIn = el('button', { type: 'button', class: 'icon-only map-icon', onclick: () => zoomBy(1.5) }, svg('i-plus'));
    R.zoomFit = el('button', { type: 'button', class: 'icon-only map-icon', onclick: () => { fitZoom(); } }, svg('i-fit'));
    R.undoBtn = el('button', { type: 'button', class: 'icon-only map-icon', onclick: undo }, svg('i-undo'));
    R.redoBtn = el('button', { type: 'button', class: 'icon-only map-icon', onclick: redo }, svg('i-redo'));
    R.addCue = el('button', { type: 'button', class: 'btn tl-addcue', onclick: () => addCue(snapT(curT(), { free: true })) }, svg('i-plus'), el('span'));
    R.keysSum = el('summary', { class: 'icon-only map-icon' }, svg('i-help'));
    R.keysTitle = el('p', { class: 'mini-title map-keys-title' });
    R.keysList = el('ul', { class: 'map-keys-list' });
    R.keys = el('details', { class: 'map-keys' }, R.keysSum, el('div', { class: 'map-keys-pop' }, R.keysTitle, R.keysList));
    R.keys.addEventListener('keydown', (e) => { if (e.key === 'Escape' && R.keys.open) { R.keys.open = false; R.keysSum.focus(); e.stopPropagation(); e.preventDefault(); } });
    R.tools = el('div', { class: 'tl-tools', role: 'toolbar' },
      el('div', { class: 'map-snap' }, R.snapLab, R.snapSel, R.edgesLab),
      el('div', { class: 'tl-tools-r' }, R.addCue,
        el('span', { class: 'map-hist' }, R.zoomOut, R.zoomIn, R.zoomFit),
        el('span', { class: 'map-hist' }, R.undoBtn, R.redoBtn), R.keys));
    R.edgesLab.prepend(R.edgesIn);

    R.corner = el('div', { class: 'tl-corner' });
    R.heads = el('div', { class: 'tl-heads' }, R.corner);
    R.ruler = el('div', { class: 'tl-ruler' });
    R.rulerLabels = el('div', { class: 'tl-ruler-labels', 'aria-hidden': 'true' });
    R.rulerHit = el('div', { class: 'tl-ruler-hit', role: 'slider', tabindex: '0', 'aria-valuemin': '0' });
    R.cueLayer = el('div', { class: 'tl-cue-layer' });
    R.headKnob = el('div', { class: 'tl-knob', 'aria-hidden': 'true' });
    R.ruler.append(R.rulerLabels, R.rulerHit, R.cueLayer, R.headKnob);
    R.lanes = el('div', { class: 'tl-lanes' });
    R.cueLines = el('div', { class: 'tl-cue-lines', 'aria-hidden': 'true' });
    R.playhead = el('div', { class: 'tl-playhead', 'aria-hidden': 'true' });
    R.dropMark = el('div', { class: 'tl-drop', 'aria-hidden': 'true', hidden: true });
    R.body = el('div', { class: 'tl-body' }, R.ruler, R.lanes, R.cueLines, R.playhead, R.dropMark);
    R.inner = el('div', { class: 'tl-inner' }, R.heads, R.body);
    R.scroll = el('div', { class: 'tl-scroll' }, R.inner);
    R.pop = el('button', { type: 'button', class: 'btn btn-small btn-primary tl-pop', hidden: true, onclick: () => { const t = TL.popAt; hidePop(); if (t != null) lightsPlay(t); } });
    R.body.append(R.pop);
    R.tlEmpty = el('div', { class: 'tl-empty', hidden: true }, el('p', { class: 'tl-empty-text' }),
      el('button', { type: 'button', class: 'btn btn-primary', onclick: newShow }));
    R.showStateText = el('p', { class: 'tl-show-state-text' });
    R.showStateRetry = el('button', { type: 'button', class: 'btn btn-small', onclick: () => { if (TL.showId) { TL.show.err = null; TL.focusAfterLoad = true; loadShow(TL.showId); render(); } } });
    R.showState = el('div', { class: 'tl-empty tl-show-state', hidden: true }, R.showStateText, R.showStateRetry);
    R.centre = el('section', { class: 'tl-centre', 'aria-label': 'Timeline' }, R.tools, R.scroll, R.tlEmpty, R.showState);

    // right: preview, inspector
    R.previewTitle = el('h3', { class: 'sub-title tl-col-title' });
    R.film = el('button', { type: 'button', class: 'btn btn-small tl-film', onclick: openFilm });
    R.previewBox = el('div', { class: 'tl-preview' });
    R.previewNote = el('p', { class: 'hint tl-preview-note', role: 'status' });
    R.inspTitle = el('h3', { class: 'sub-title tl-col-title', id: 'tlInspTitle' });
    R.insp = el('div', { class: 'tl-insp' });
    R.right = el('div', { class: 'tl-right' },
      el('section', { class: 'tl-preview-sec' }, el('div', { class: 'tl-col-head tl-preview-head' }, R.previewTitle, R.film), R.previewBox, R.previewNote),
      R.inspSec = el('section', { class: 'tl-insp-sec', 'aria-labelledby': 'tlInspTitle' }, R.inspTitle, R.insp));

    R.grid = el('div', { class: 'tl-grid' }, R.left, R.centre, R.right);
    R.editor.append(R.transport, R.notes, R.saveErr, R.saveNote, R.grid);
    // which transport button the pointer focused (a keyboard focus clears it)
    R.transport.addEventListener('pointerdown', (e) => { TL.ptrFocus = e.target.closest && e.target.closest('button'); TL.ptrAt = performance.now(); }, true);
    R.transport.addEventListener('focusin', (e) => { if (performance.now() - (TL.ptrAt || 0) > 600) TL.ptrFocus = null; else TL.ptrFocus = e.target; });
    R.transport.addEventListener('focusout', () => { if (performance.now() - (TL.ptrAt || 0) > 600) TL.ptrFocus = null; });

    // ---- the remote (phones)
    R.rRoot = el('section', { class: 'tl-remote', hidden: true });
    R.rNote = el('p', { class: 'hint tl-r-note' });
    R.rSel = el('select', { class: 'tl-r-sel', id: 'tlRemoteShow', onchange: (e) => { TL.remote.picked = e.target.value; host.store.set('tlRemote', e.target.value || null); renderRemote(); loadRemoteCues(); } });
    R.rSelLab = el('label', { class: 'field tl-r-field', for: 'tlRemoteShow' }, el('span'), R.rSel);
    R.rTime = el('p', { class: 'tl-r-time' });
    R.rCueNow = el('p', { class: 'tl-r-cue' }); R.rCueNext = el('p', { class: 'tl-r-cue is-next' });
    R.rState = el('p', { class: 'tl-r-state' });
    R.rGo = el('button', { type: 'button', class: 'btn btn-primary tl-go tl-r-go', onclick: doGo }, el('span', { class: 'tl-go-text' }));
    R.rBack = el('button', { type: 'button', class: 'btn tl-r-btn', onclick: doBack }, svg('i-back'), el('span'));
    R.rStop = el('button', { type: 'button', class: 'btn tl-r-btn', onclick: doStop }, svg('i-stop'), el('span'));
    R.rHint = el('p', { class: 'hint tl-r-hint' });
    R.rStopped = el('div', { class: 'live-notice tl-stopped', role: 'status', hidden: true }, el('span', { class: 'tl-stopped-text' }),
      el('button', { type: 'button', class: 'btn btn-small tl-resume', onclick: doResume }));
    R.rEmpty = el('p', { class: 'hint', hidden: true });
    R.rErr = el('p', { class: 'form-error', role: 'alert', hidden: true });
    R.rIgnored = el('p', { class: 'tl-r-ignored', role: 'status', 'aria-live': 'polite' });
    R.rNightText = el('span', { class: 'tl-night-text' });
    R.rNightBtn = el('button', { type: 'button', class: 'btn btn-small tl-night-btn', onclick: lightUp });
    R.rNightOff = el('button', { type: 'button', class: 'btn btn-small', onclick: nightOff });
    R.rNight = el('div', { class: 'live-notice tl-night', role: 'status', hidden: true }, R.rNightText, R.rNightBtn, R.rNightOff);
    // GO, Back and Stop right under the show picker, in the same place whatever else is said (that comes below)
    R.rSlot = el('div', { class: 'tl-r-slot' }, R.rIgnored, R.rStopped);
    R.rBtns = el('div', { class: 'tl-r-btns' }, R.rGo, el('div', { class: 'tl-r-row' }, R.rBack, R.rStop), R.rSlot);
    R.rErrLine = el('p', { class: 'tl-state-err tl-r-err', role: 'status' });
    R.rPanel = el('div', { class: 'tl-r-panel' }, R.rTime, R.rCueNow, R.rCueNext, R.rState, R.rErrLine);
    R.rSupply = el('p', { class: 'hint tl-supply', hidden: true });
    R.rRoot.append(R.rErr, R.rEmpty, R.rSelLab, R.rBtns, R.rPanel, R.rSupply, R.rNight, R.rHint, R.rNote);

    v.append(R.head, R.remoteNote, R.old, R.editor, R.rRoot);
    wireTimeline();
  }

  // ---------------------------------------------------------------- rendering
  function render() {
    if (!R.view) return;
    const remote = host.remote();
    R.heading.textContent = T('title');
    R.remoteNote.hidden = !remote || TL.phone;
    R.remoteNote.textContent = T('remote');
    R.old.hidden = !TL.list.old;
    R.old.textContent = T('too_old');
    R.editor.hidden = remote || TL.phone || TL.list.old;
    R.rRoot.hidden = !TL.phone;
    R.saveBox.hidden = TL.phone || remote || !TL.draft;
    R.sub.hidden = TL.phone;
    renderRecs();
    R.view.classList.toggle('is-phone', TL.phone);
    if (TL.phone) { renderRemote(); return; }
    if (remote) return;
    renderHead();
    renderStatic();
    renderShows();
    renderLibrary();
    renderTransport();
    renderWhere();
    renderStopped();
    renderIgnored();
    renderNight();
    renderTimeline();
    renderInspector();
    renderPreviewNote();
  }
  function renderStatic() {
    R.tBack.querySelector('.tl-tbtn-text').textContent = T('back');
    R.tBack.setAttribute('aria-label', T('back_l')); R.tBack.title = T('back_l');
    R.tStop.querySelector('.tl-tbtn-text').textContent = T('stop');
    R.tStop.setAttribute('aria-label', T('stop_l')); R.tStop.title = T('stop_l') + ' (Esc)';
    R.tGo.querySelector('.tl-go-text').textContent = T('go');

    R.tTimeBox.setAttribute('aria-label', T('time_l'));
    R.tCueNowL.textContent = T('cue_now'); R.tCueNextL.textContent = T('cue_next');
    R.transport.setAttribute('aria-label', T('transport'));
    R.tgt.setAttribute('aria-label', T('target'));
    R.tgtPreview.textContent = T('t_preview'); R.tgtLights.textContent = T('t_lights');
    R.showsTitle.textContent = T('shows');
    R.newShow.querySelector('.tl-new-text').textContent = T('new_show');
    R.listLoading.textContent = T('loading');
    R.listErr.querySelector('button').textContent = T('retry');
    for (const b of R.showActs.querySelectorAll('button')) b.textContent = T(b.dataset.act);
    R.fxTitle.textContent = T('effects');
    R.fxHint.textContent = T('effects_hint');
    R.srcTitle.textContent = T('scenes');
    R.srcHint.textContent = T('scenes_hint');
    R.snapLab.textContent = T('snap');
    const g = TL.gridKey;
    R.snapSel.replaceChildren(...['off', '0.5', '1', '5'].map((k) => el('option', { value: k, selected: k === g, text: k === 'off' ? T('snap_off') : T('snap_s', { n: fmtNum(Number(k)) }) })));
    R.edgesLab.lastChild && R.edgesLab.lastChild.nodeType === 3 ? (R.edgesLab.lastChild.textContent = ' ' + T('snap_edges')) : R.edgesLab.append(' ' + T('snap_edges'));
    R.edgesIn.checked = TL.edges;
    for (const [b, k] of [[R.zoomOut, 'zoom_out'], [R.zoomIn, 'zoom_in'], [R.zoomFit, 'zoom_fit']]) { b.setAttribute('aria-label', T(k)); b.title = T(k); }
    R.addCue.querySelector('span').textContent = T('add_cue_short');
    R.addCue.setAttribute('aria-label', T('add_cue')); R.addCue.title = T('add_cue');
    R.keysSum.setAttribute('aria-label', T('keys')); R.keysSum.title = T('keys');
    R.keysTitle.textContent = T('keys');
    R.keysList.replaceChildren(...T('keys_list').split('|').map((x) => el('li', { text: x })));
    R.tools.setAttribute('aria-label', T('tools'));
    R.centre.setAttribute('aria-label', T('title'));
    R.rulerHit.setAttribute('aria-label', T('ruler'));
    R.previewTitle.textContent = T('preview');
    R.film.textContent = T('film'); R.film.title = T('film_title');
    R.inspTitle.textContent = T('inspector');
    R.tlEmpty.querySelector('button').textContent = T('make_first');
    R.phoneHint.textContent = T('phone_hint');
    R.showStateRetry.textContent = T('retry');
    if ($('tlClipKeys')) $('tlClipKeys').textContent = T('clip_keys');
    if ($('tlCueKeys')) $('tlCueKeys').textContent = T('cue_keys');
  }
  function renderHead() {
    if (!R.view) return;
    const s = TL.draft;
    renderRecs();
    R.sub.textContent = s ? (String(s.name || '').trim() || (TL.saved && TL.saved.name) || '') + ' · ' + nameOf(TL.pid) : nameOf(TL.pid);
    R.saveBox.hidden = TL.phone || host.remote() || !s;
    R.saveState.textContent = TL.saving ? T('saving') : TL.dirty ? T('unsaved') : T('saved');
    R.saveState.classList.toggle('is-dirty', TL.dirty);
    R.save.textContent = T('save'); R.discard.textContent = T('discard');
    const can = TL.dirty && !TL.saving;
    R.save.setAttribute('aria-disabled', can ? 'false' : 'true');
    R.save.title = can ? 'Ctrl+S' : TL.saving ? T('saving') : T('nothing_save');
    R.discard.setAttribute('aria-disabled', can ? 'false' : 'true');
    R.discard.title = can ? '' : T('nothing_save');
    R.saveNote.hidden = !(TL.stale && TL.dirty) || !!TL.saveErr;
    R.saveNote.textContent = R.saveNote.hidden ? '' : window.Saves.note();
    R.saveErr.hidden = !TL.saveErr;
    R.saveErr.textContent = TL.saveErr ? T('save_err', { msg: TL.saveErr }) : '';
    R.undoBtn.setAttribute('aria-label', T('undo')); R.undoBtn.title = TL.undo.length ? T('undo') : T('nothing_undo');
    R.undoBtn.setAttribute('aria-disabled', TL.undo.length ? 'false' : 'true');
    R.redoBtn.setAttribute('aria-label', T('redo')); R.redoBtn.title = TL.redo.length ? T('redo') : T('nothing_redo');
    R.redoBtn.setAttribute('aria-disabled', TL.redo.length ? 'false' : 'true');
  }
  function renderShows() {
    if (!R.showList) return;
    const L = TL.list;
    R.listLoading.hidden = L.loaded || !!L.err;
    R.listErr.hidden = !L.err;
    R.listErr.firstChild.textContent = L.err ? T('load_err', { msg: L.err }) : '';
    R.showsEmpty.hidden = !L.loaded || L.shows.length > 0;
    R.showsEmpty.textContent = T('no_shows', { project: nameOf(TL.pid) });
    R.newShow.setAttribute('aria-disabled', L.shows.length >= LIMITS.shows ? 'true' : 'false');
    R.newShow.title = L.shows.length >= LIMITS.shows ? T('max_shows') : '';
    R.showList.setAttribute('aria-label', T('shows_of', { project: nameOf(TL.pid) }));
    const live = TL.live && TL.live.playing && TL.live.project === TL.pid ? TL.live.id : null;
    const dr = TL.draft, drClips = dr ? dr.tracks.reduce((k, t) => k + t.clips.length, 0) : 0;
    const sig = host.lang() + TL.showId + live + TL.dirty + JSON.stringify(L.shows) + (dr ? dr.name + '|' + dr.length + '|' + drClips : '');
    if (R.showList.dataset.sig !== sig) {
      R.showList.dataset.sig = sig;
      const fid = document.activeElement && R.showList.contains(document.activeElement) ? document.activeElement.dataset.fid : null;
      R.showList.replaceChildren(...L.shows.map((s) => {
        const cur = s.id === TL.showId;
        const nm = cur && TL.draft ? String(TL.draft.name || '').trim() || s.name : s.name;
        const len = cur && dr ? dr.length : s.length, nc = cur && dr ? drClips : s.clips;
        const meta = T('show_meta', { len: fmtTime(len, 0), clips: nc === 1 ? T('clips_1') : nc ? T('clips_n', { n: nc }) : T('clips_0') });
        return el('li', { class: 'tl-show' + (cur ? ' is-cur' : '') },
          el('button', { type: 'button', class: 'tl-show-btn', 'data-fid': 'show:' + s.id, 'aria-current': cur ? 'true' : null, onclick: () => pickShow(s.id) },
            el('span', { class: 'tl-show-name' }, nm, cur && TL.dirty ? el('span', { class: 'tl-dirty-dot', title: T('unsaved') }, el('span', { class: 'sr-only', text: ' (' + T('unsaved').toLowerCase() + ')' })) : null),
            el('span', { class: 'tl-show-meta' }, meta, live === s.id ? el('span', { class: 'proj-tag is-on', text: T('t_lights') }) : null)));
      }));
      if (fid) focusFid(fid, true);
    }
    R.showActs.hidden = !TL.showId || !L.loaded;
  }
  // the effect's colours; without any (most built-ins), a muted hue of its own so clips stay apart
  function fxSwatch(f, cls) {
    let cs = f && f.colors.length ? f.colors : null;
    if (f && !cs) {
      let h = 0;
      for (const ch of f.id) h = (h * 31 + ch.charCodeAt(0)) % 360;
      cs = ['hsl(' + h + ' 38% 40%)', 'hsl(' + ((h + 36) % 360) + ' 38% 30%)'];   // colour-ok: an effect's swatch
    }
    return el('span', { class: cls || 'tl-fx-sw', 'aria-hidden': 'true',
      style: cs ? 'background:linear-gradient(90deg,' + (cs.length > 1 ? cs.join(',') : cs[0] + ',' + cs[0]) + ')' : '' });
  }
  // a scene's look (sceneFeed): a thumbnail of its media, its colour, a mark for a pattern or a camera, or black
  // (a media item's thumbnail as a background: a deleted item just leaves the plain stage, without an error)
  function srcSwatch(x, cls) {
    const style = !x ? null : x.kind === 'color' && x.color ? 'background-color:' + x.color
      : x.kind === 'media' && x.media ? 'background-image:url("/api/media/' + encodeURIComponent(x.media) + '/thumb")' : null;
    return el('span', { class: (cls || 'tl-fx-sw') + ' tl-src-sw is-' + (x ? x.kind : 'missing'), 'aria-hidden': 'true', style });
  }
  function renderScenes() {
    if (!R.srcList) return;
    const P = TL.proj, has = P.scenes.length > 0 || !!projTrack();
    R.srcSec.hidden = !has;
    if (!has) { R.srcList.dataset.sig = ''; return; }
    const tr = projTrack();
    const sig = host.lang() + JSON.stringify([P.scenes, P.mappings, P.sources]) + (tr ? tr.id + trackName(tr) : '') + !!D() + P.missing;
    if (R.srcList.dataset.sig === sig) return;
    R.srcList.dataset.sig = sig;
    const fid = document.activeElement && R.srcList.contains(document.activeElement) ? document.activeElement.dataset.fid : null;
    const item = (x) => {
      const label = sceneLabel(x);
      const b = el('button', { type: 'button', class: 'tl-fx-btn', draggable: 'true', 'data-fid': 'scn:' + x.id, 'data-scene': x.id,
        'aria-label': tr ? T('add_scene', { name: label, track: trackName(tr) }) : T('add_scene_new', { name: label }),
        title: label, 'aria-disabled': D() ? 'false' : 'true',
        onclick: () => { if (D()) addClip(x.id, null, curT(), 'key', 'projection'); } },
      srcSwatch(sceneFeed(x)), el('span', { class: 'tl-fx-name', text: label }));
      b.addEventListener('dragstart', (e) => {
        if (!D()) { e.preventDefault(); return; }
        e.dataTransfer.setData('application/x-roomlights-scene', x.id);
        e.dataTransfer.setData('text/plain', x.name);
        e.dataTransfer.effectAllowed = 'copy';
        TL.dragScene = x.id;
      });
      b.addEventListener('dragend', () => { TL.dragScene = null; R.dropMark.hidden = true; });
      return el('li', null, b);
    };
    R.srcList.replaceChildren(...(P.scenes.length ? P.scenes.map(item)
      : [el('li', { class: 'hint tl-src-none' }, P.missing ? T('proj_old') : P.err ? T('proj_err', { msg: P.err }) : T('no_scenes'), ' ',
        P.missing ? null : el('button', { type: 'button', class: 'link-btn', 'data-fid': 'scn:open', onclick: () => host.go('setup', 'projection') }, T('open_projection')))]));
    if (fid) focusFid(fid, true);
  }
  function renderLibrary() {
    if (!R.fxList) return;
    renderScenes();
    const L = TL.list, tr = targetTrack('fx');
    const tn = tr ? trackName(tr) : T('track_n', { n: 1 });
    const sig = host.lang() + JSON.stringify(L.effects) + tn + !!D();
    if (R.fxList.dataset.sig === sig) return;
    R.fxList.dataset.sig = sig;
    const fid = document.activeElement && R.fxList.contains(document.activeElement) ? document.activeElement.dataset.fid : null;
    const item = (f) => {
      const b = el('button', { type: 'button', class: 'tl-fx-btn', draggable: 'true', 'data-fid': 'fx:' + f.id, 'data-fx': f.id,
        'aria-label': T('add_fx', { name: f.name, track: tn }), 'aria-disabled': D() ? 'false' : 'true',
        onclick: () => { if (D()) addClip(f.id, null, curT(), 'key'); } },
      fxSwatch(f), el('span', { class: 'tl-fx-name', text: f.name }), f.live_data ? el('span', { class: 'tl-fx-tag', text: T('live_data') }) : null);
      b.addEventListener('dragstart', (e) => {
        if (!D()) { e.preventDefault(); return; }
        e.dataTransfer.setData('application/x-roomlights-fx', f.id);
        e.dataTransfer.setData('text/plain', f.name);
        e.dataTransfer.effectAllowed = 'copy';
        TL.dragFx = f.id;
      });
      b.addEventListener('dragend', () => { TL.dragFx = null; R.dropMark.hidden = true; });
      return el('li', null, b);
    };
    const own = L.effects.filter((f) => !f.builtin), bi = L.effects.filter((f) => f.builtin);
    const groups = [['own_fx', own], ['builtin_fx', bi]].filter((g) => g[1].length);
    R.fxList.replaceChildren(...(groups.length ? groups.map((g) => el('li', { class: 'tl-fx-group' },
      el('p', { class: 'mini-title tl-fx-gt', text: T(g[0]) }), el('ul', { class: 'tl-fx-ul' }, g[1].map(item))))
      : (L.loaded ? [el('li', { class: 'hint', text: T('no_fx') })] : [])));
    if (fid) focusFid(fid, true);
  }

  // ---- transport
  function stateNow() {
    if (lightsFollow() || (lightsMode() && TL.live && TL.live.playing && TL.live.project === TL.pid)) {
      const L = TL.live;
      const cueName = (id) => { const q = cuesOf().find((x) => x.id === id); return q ? q.name : id; };
      return { playing: true, paused: L.paused, holding: L.holding, ended: L.ended,
        fadingTo: L.fading_to ? cueName(L.fading_to) : null, current: L.current, next: L.next, lights: true, t: liveT(), other: L.id !== TL.showId };
    }
    const P = TL.pv;
    const t = P.t, cur = cueAt(t), nxt = cueAfter(t) || (D() && D().loop ? cuesOf()[0] || null : null);   // looping: then the first
    return { playing: P.playing, paused: P.paused, holding: !!P.holding, ended: P.ended, fadingTo: P.fade ? (cur ? cur.name : T('st_start')) : null,
      current: cur, next: nxt, lights: false, t };
  }
  function renderTransport() {
    if (!R.tPlay) return;
    const st = stateNow(), has = !!D();
    const running = st.playing && !st.paused && !st.ended && !(st.lights && st.other);
    R.tPlay.querySelector('.tl-tbtn-text').textContent = running ? T('pause') : st.playing && st.paused ? T('resume_p') : T('play');
    R.tPlay.querySelector('use').setAttribute('href', running ? '#i-pause' : '#i-play');
    R.tPlay.setAttribute('aria-label', R.tPlay.querySelector('.tl-tbtn-text').textContent);
    for (const b of [R.tBack, R.tPlay, R.tStop, R.tGo]) b.setAttribute('aria-disabled', has ? 'false' : 'true');
    R.tGo.classList.toggle('is-holding', !!st.holding);
    renderCueLine(st);
    // GO's name says what it does now
    const L = TL.live, lightsIdle = lightsMode() && !(L && L.playing && L.project === TL.pid), rq = lightsIdle ? resumeCue() : null;
    const goL = rq ? T('go_l_resume', { show: (TL.saved && TL.saved.name) || '', cue: rq.name }) : lightsIdle ? T('go_l_start') : T('go_l');
    R.tGo.setAttribute('aria-label', goL); R.tGo.title = goL + ' (' + (sv() ? 'mellanslag' : 'Space') + ')';
    const stTxt = !st.playing ? T('st_stopped') : st.holding ? T('st_holding', { cue: st.current ? st.current.name : '' })
      : st.paused ? T('st_paused') : st.fadingTo ? T('st_fading', { cue: st.fadingTo }) : st.ended ? T('st_ended') : T('st_playing');
    const tcL = st.lights && !st.other && L && L.timecode;           // (following timecode: the code moves the playhead)
    const stShown = tcL ? tcState(tcL) : stTxt;
    const tcOn = !!(lightsMode() && L && L.playing && L.timecode && L.project === TL.pid);
    tcSteps([R.tBack, R.tGo], tcOn);
    tcSteps([R.tPlay], tcOn && (running || (st.playing && st.paused)));   // (Play on another show still plays it)
    R.tState.textContent = stShown; R.tState.title = stShown;
    R.tState.classList.toggle('is-holding', !!st.holding);
    renderClipErr();
    R.transport.classList.toggle('is-lights', lightsMode());
    R.tgtPreview.setAttribute('aria-checked', String(!lightsMode()));
    R.tgtLights.setAttribute('aria-checked', String(lightsMode()));
    R.tgtPreview.tabIndex = lightsMode() ? -1 : 0;
    R.tgtLights.tabIndex = lightsMode() ? 0 : -1;
    R.tgtLights.setAttribute('aria-disabled', isOn() ? 'false' : 'true');
    R.tgtLights.title = isOn() ? '' : T('lights_need', { name: nameOf(TL.pid) });
    // a calm announcement when the state of the show changes (not every tick)
    const key = (st.lights ? 'L' : 'P') + (st.holding ? 'h' + (st.current ? st.current.id : '') : st.ended ? 'e' : st.playing ? (st.paused ? 'p' : 'r') : 's');
    if (key !== TL.ann) {
      const prev = TL.ann; TL.ann = key;
      if (prev && st.holding) say(T('ann_holding', { cue: st.current ? st.current.name : '' }));
      else if (prev && !st.playing && prev.slice(1) !== 's') say(T('ann_stopped'));
    }
    renderClock(true);
  }
  function renderCueLine(st) {
    // On the lights with this show stopped: where GO picks up, not the preview's playhead
    const L = TL.live, rq = lightsMode() && !(L && L.playing && L.project === TL.pid) ? resumeCue() : null;
    const nowL = rq ? T('cue_resume_l') : T('cue_now');
    if (R.tCueNowL.textContent !== nowL) R.tCueNowL.textContent = nowL;
    const nx = rq ? cueAfter(rq.at) : st.next;
    const now = rq ? rq.name : st.current ? st.current.name : T('cue_none');
    const next = nx ? nx.name : T('cue_none'), hold = nx && nx.hold ? '· ' + T('cue_hold') : '';
    if (R.tCueNow.textContent !== now) { R.tCueNow.textContent = now; R.tCueNow.parentNode.title = now; }
    if (R.tCueNext.textContent !== next || R.tCueNextHold.textContent !== hold) {
      R.tCueNext.textContent = next; R.tCueNextHold.textContent = hold; R.tCueNext.parentNode.title = next + (hold ? ' ' + hold : '');
    }
  }
  // the time, and the cue line as the playhead passes cues (from the same source as the transport: stateNow)
  function renderClock(force) {
    if (!R.tTime || !D()) { if (R.tTime) { R.tTime.textContent = fmtTime(0); R.tLen.textContent = ''; } return; }
    const t = curT();
    if (!force && Math.abs(t - TL.lastShownT) < 0.05) return;
    TL.lastShownT = t;
    R.tTime.textContent = fmtTime(t);
    R.tLen.textContent = ' / ' + fmtTime(D().length, 0);
    if (!force) renderCueLine(stateNow());
  }
  // "GO ignored: pressed again too soon" (the server's lockout), for a moment, near GO
  function renderIgnored() {
    // shown for 2 s from when this client first sees it (the server's clock may differ from this one's)
    const L = TL.live, I = L && L.ignored && L.project === onLights() ? L.ignored : null;
    const now = performance.now();
    if (I && I.what + I.at !== TL.ignKey) { TL.ignKey = I.what + I.at; TL.ignUntil = now + 2000; TL.ignWhat = I.what; }
    const fresh = now < (TL.ignUntil || 0);
    const txt = fresh ? T(TL.ignWhat === 'back' ? 'ignored_back' : 'ignored_go') : '';
    for (const n of [R.tIgnored, R.rIgnored]) if (n && n.textContent !== txt) { n.textContent = txt; n.title = txt; }
    clearTimeout(TL.ignTimer);
    if (fresh) TL.ignTimer = setTimeout(renderIgnored, TL.ignUntil - now + 20);
  }
  // Night: the lights stay dark until morning, a show too
  const nightOn = () => { const S = S_(), n = S && S.night; return !!(n && n.active && !(n.lit_until && n.lit_until * 1000 > Date.now())); };
  function renderNight() {
    const on = nightOn() && !host.remote();
    if (R.night) { R.night.hidden = !(on && isOn()); R.nightText.textContent = T('night_show'); R.nightBtn.textContent = T('night_light'); }
    if (R.rNight) { R.rNight.hidden = !on; R.rNightText.textContent = T('night_show'); R.rNightBtn.textContent = T('night_light'); }
    for (const b of [R.nightOff, R.rNightOff]) if (b) { b.hidden = onLights() === 'office'; b.textContent = T('night_off', { name: nameOf(onLights()) }); }      // (the office is meant to go dark)
  }
  async function nightOff() {
    try {
      await req('POST', '/api/settings', { night: { on: false } });
      const S = host.state(); host.toast(T('night_is_off', { name: S && S.project ? S.project.name : '' }));
      if (host.refresh) host.refresh();
    }
    catch (e) { host.toast(errText(e), true); }
  }
  async function lightUp() {
    try { await req('POST', '/api/night/light', { minutes: 60 }); if (host.refresh) host.refresh(); }
    catch (e) { host.toast(errText(e), true); }
  }
  // "Run X on the lights…" from here: after it, the transport drives the lights and focus comes back
  async function runHere() {
    const ok = await host.runOnLights(TL.pid);
    if (!ok) { R.whereRun.focus(); return; }
    if (isOn()) { setTarget('lights'); if (R.tgtLights) R.tgtLights.focus(); }
    else TL.wantLights = true;                       // the state that says so arrives a moment later (onState)
  }
  function renderWhere() {
    if (!R.where) return;
    const on = isOn();
    R.whereRun.hidden = on || host.remote();
    R.whereRun.textContent = T('run_open', { name: nameOf(TL.pid) });
    if (!on && TL.target === 'lights') TL.target = 'preview';
    let txt;
    if (lightsMode()) txt = T(TL.dirty ? 'where_lights_dirty' : 'where_lights', { project: nameOf(TL.pid) });
    else if (!on) txt = T('where_preview') + ' ' + T('lights_off', { project: nameOf(TL.pid) });
    else txt = T('where_preview');
    const L = TL.live;
    const other = on && L && L.playing && L.project === TL.pid && L.id !== TL.showId;
    if (other) txt += ' ' + T('other_on', { show: L.name || L.id });
    R.whereText.textContent = txt;
    R.whereOpen.hidden = !other;
    R.whereOpen.textContent = T('open_it');
    R.where.classList.toggle('is-lights', lightsMode());
  }
  function stoppedText(L) {
    const S = S_(), me = (host.store.get('name') || '').trim();
    const who = L.stopped.by ? (me && L.stopped.by === me ? T('you') : L.stopped.by) : T('someone');
    let what = L.stopped.what || '';
    if (sv()) {
      let m;
      if (/^played a recording$/i.test(what)) what = 'spelade en inspelning';
      else if ((m = /^played (.+) from (?:the )?library$/i.exec(what))) what = 'spelade ' + m[1] + ' från biblioteket';
      else if ((m = /^played (.+) from (?:the )?live$/i.exec(what))) what = 'spelade ' + m[1] + ' från Live';
      else if ((m = /^played (.+)$/i.exec(what))) what = 'spelade ' + m[1];
      else if (/^stopped the show$/i.test(what)) what = 'stoppade showen';
      else if (/^deleted the show$/i.test(what)) what = 'tog bort showen';
      else if ((m = /^switched to (.+)$/i.exec(what))) what = 'bytte till ' + m[1];
    }
    if (what) what = what.charAt(0).toLowerCase() + what.slice(1);
    void S;
    return T('stopped', { who, what: what.replace(/\.$/, '') });
  }
  function renderStopped() {
    const L = TL.live;
    // a show deleted since (stopped.cue null, or gone from the list) has nothing to resume
    const list = TL.phone ? (TL.remote.pid === (L && L.project) ? TL.remote : null) : TL.list;
    const gone = !!(L && ((list && list.loaded && !list.shows.some((x) => x.id === L.id)) || (L.stopped && /^deleted the show$/i.test(L.stopped.what))));
    const show = !!(L && L.stopped && !L.playing && L.project === onLights() && (TL.phone || L.project === TL.pid));
    for (const box of [R.stopped, R.rStopped]) {
      if (!box) continue;
      box.hidden = !show;
      if (!show) continue;
      box.querySelector('.tl-stopped-text').textContent = stoppedText(L);
      const RC = TL.remote.cues && TL.remote.cues.sid === L.id ? TL.remote.cues.list : null;
      const q = !L.stopped.cue ? null : box === R.rStopped ? (RC ? RC.find((x) => x.id === L.stopped.cue) : null) : L.id === TL.showId ? findCue(L.stopped.cue) : null;
      const cueName = q ? q.name : (L.current && L.current.id === L.stopped.cue ? L.current.name : null);
      box.querySelector('.tl-resume').textContent = L.stopped.cue ? T('resume', { cue: cueName || L.stopped.cue }) : T('resume_start');
      box.querySelector('.tl-resume').hidden = gone;
    }
  }
  // the transport's line for a failing clip: the lights' (live.show.error) or the preview's (the frame's error)
  function renderClipErr() {
    if (!R.tErr) return;
    const L = TL.live;
    const txt = lightsMode() ? (L && L.playing && L.project === TL.pid && L.error ? L.error : '') : (D() && TL.frame.err) || '';
    if (R.tErr.textContent !== txt) { R.tErr.textContent = txt; R.tErr.title = txt; }
    if (R.stateRow) R.stateRow.classList.toggle('has-err', !!txt);      // the state then leaves room for it
  }
  function renderPreviewNote() {
    if (!R.previewNote) return;
    let txt = '';
    if (TL.layout && (!Array.isArray(TL.layout.tubes) || !TL.layout.tubes.length)) txt = T('no_preview');
    else if (TL.layoutErr) txt = T('load_err', { msg: TL.layoutErr });
    else if (lightsMode()) txt = T('preview_lights');
    else if (TL.frame.err) txt = T('preview_err', { msg: TL.frame.err });
    else if (TL.frame.catching) txt = T('preview_busy');
    else txt = T('preview_sim');
    if (projTrack() && !lightsMode() && !TL.layoutErr) txt += ' ' + T('preview_proj');
    renderClipErr();
    R.previewNote.textContent = txt;
    if (TL.viewHost) TL.viewHost.setAttribute('aria-label', T('preview_label', { name: nameOf(TL.pid) }));
  }

  // ---- the timeline: zoom, ruler, heads, lanes, clips, cues
  const laneW = () => Math.max(120, (R.scroll ? R.scroll.clientWidth : 800) - HEAD_W - 16);
  const minPps = () => (D() ? Math.max(0.02, laneW() / D().length) : 1);
  function fitZoom() {
    if (!D()) return;
    TL.pps = minPps();
    TL.fitted = true;
    renderTimeline();
    if (R.scroll) R.scroll.scrollLeft = 0;
  }
  function zoomBy(k, anchorX) {
    if (!D() || !R.scroll) return;
    const old = TL.pps || minPps();
    const nu = clamp(old * k, minPps(), Math.min(MAX_PPS, 2e6 / D().length));
    if (Math.abs(nu - old) < 1e-9) return;
    const ax = anchorX != null ? anchorX : (playheadX() - R.scroll.scrollLeft >= 0 && playheadX() - R.scroll.scrollLeft <= laneW() ? playheadX() - R.scroll.scrollLeft : laneW() / 2);
    const tAt = (R.scroll.scrollLeft + ax) / old;
    TL.pps = nu;
    renderTimeline();
    R.scroll.scrollLeft = Math.max(0, tAt * nu - ax);
    renderRulerTicks();
  }
  const playheadX = () => curT() * (TL.pps || 1);
  function tickStep() {
    const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
    return steps.find((s) => s * TL.pps >= 70) || 3600;
  }
  // the ruler's labels for the part in view (a long show at a close zoom has too many to draw them all)
  function renderRulerTicks() {
    if (!R.rulerLabels || !D()) return;
    const st = tickStep(), minor = st >= 60 ? st / 4 : st / 5;
    R.ruler.style.setProperty('--major', st * TL.pps + 'px');
    R.ruler.style.setProperty('--minor', minor * TL.pps + 'px');
    const x0 = Math.max(0, R.scroll.scrollLeft - 200), x1 = R.scroll.scrollLeft + R.scroll.clientWidth + 200;
    const a = Math.floor(x0 / TL.pps / st) * st, b = Math.min(D().length, x1 / TL.pps);
    const kids = [];
    for (let t = a; t <= b + 1e-9 && kids.length < 400; t += st) {
      kids.push(el('span', { class: 'tl-tick', style: 'left:' + Math.round(t * TL.pps) + 'px', text: fmtTime(t, st < 1 ? 1 : 0).replace(/[.,]0$/, '') }));
    }
    R.rulerLabels.replaceChildren(...kids);
  }
  function renderTimeline() {
    if (!R.lanes) return;
    const pj = !!projTrack();                      // (the Preview note says when the preview drives the projector windows)
    if (pj !== !!TL.pjNote) { TL.pjNote = pj; renderPreviewNote(); }
    const s = D();
    const none = !s;
    R.scroll.hidden = none;
    R.tools.hidden = none;
    R.tlEmpty.hidden = !(none && TL.list.loaded && !TL.list.shows.length && !TL.show.loading);
    R.tlEmpty.querySelector('.tl-empty-text').textContent = T('no_shows', { project: nameOf(TL.pid) });
    const st = none && TL.showId && (TL.show.loading || TL.show.err);
    R.showState.hidden = !st;
    if (st) {
      R.showState.setAttribute('role', TL.show.err ? 'alert' : 'status');
      R.showStateText.textContent = TL.show.err ? T('show_err', { msg: TL.show.err }) : T('loading_show');
      R.showStateRetry.hidden = !TL.show.err;
    }
    if (R.inspSec) R.inspSec.hidden = none;
    if (none) { R.lanes.replaceChildren(); return; }
    if (!TL.fitted || !TL.pps) { TL.pps = minPps(); TL.fitted = R.scroll.clientWidth > 0; }   // fitted once it can be measured
    TL.pps = clamp(TL.pps, minPps(), Math.min(MAX_PPS, 2e6 / s.length));
    const W = Math.ceil(s.length * TL.pps);
    R.body.style.width = (W + 24) + 'px';
    R.inner.style.setProperty('--hw', HEAD_W + 'px');
    R.inner.style.setProperty('--th', TRACK_H + 'px');
    R.inner.style.setProperty('--rh', RULER_H + 'px');
    R.ruler.style.width = W + 'px';
    R.rulerHit.setAttribute('aria-valuemax', String(s.length));
    const fid = document.activeElement && (R.inner.contains(document.activeElement)) ? document.activeElement.dataset.fid : null;
    const anySolo = TL.solo.size > 0;
    // heads and lanes: the last track on top
    const order = s.tracks.slice().reverse();
    R.corner.replaceChildren(el('span', { class: 'tl-corner-title', text: T('tracks') }),
      R.addTrack = el('button', { type: 'button', class: 'icon-only tl-addtrack', 'data-fid': 'addtrack', 'aria-label': T('add_track_kind'), title: s.tracks.length >= LIMITS.tracks ? T('max_tracks') : T('add_track_kind'),
        'aria-disabled': s.tracks.length >= LIMITS.tracks ? 'true' : 'false', 'aria-haspopup': 'menu', 'aria-expanded': TL.menu ? 'true' : 'false',
        onclick: () => { if (s.tracks.length >= LIMITS.tracks) { host.toast(T('max_tracks'), true); return; } if (TL.menu) closeMenu(); else openMenu(); } }, svg('i-plus')));
    const heads = order.map((t) => trackHead(t, anySolo));
    R.heads.replaceChildren(R.corner, ...heads, el('div', { class: 'tl-head tl-head-hint' }, el('span', { class: 'hint', text: s.tracks.length ? T('tracks_hint') : T('no_tracks') })));
    R.lanes.replaceChildren(...order.map((t) => lane(t, anySolo)), el('div', { class: 'tl-lane tl-lane-new', 'data-new': '1' }));
    // cues on the ruler, and their lines through the lanes
    R.cueLayer.replaceChildren(...s.cues.map((q, i) => cueMark(q, s.cues[i + 1])));
    R.cueLines.replaceChildren(...s.cues.map((q) => el('div', { class: 'tl-cue-line' + (q.hold ? ' is-hold' : '') + (TL.sel && TL.sel.kind === 'cue' && TL.sel.id === q.id ? ' is-sel' : ''), style: 'left:' + q.at * TL.pps + 'px' })));
    renderRulerTicks();
    renderPlayhead(true);
    renderLibrary();
    if (fid) focusFid(fid, true);
  }
  // "Add a track": an effect track, or the projection track
  function closeMenu(refocus) {
    const m = TL.menu; if (!m) return;
    TL.menu = null;
    m.node.remove();
    document.removeEventListener('pointerdown', m.away, true);
    window.removeEventListener('resize', m.close);
    if (R.scroll) R.scroll.removeEventListener('scroll', m.close);
    if (R.addTrack) R.addTrack.setAttribute('aria-expanded', 'false');
    if (refocus && R.addTrack) R.addTrack.focus();
  }
  function openMenu() {
    closeMenu();
    if (!R.addTrack || !D()) return;
    if (!TL.proj.loaded && !TL.proj.busy) loadProjection();
    const P = TL.proj, have = !!projTrack();
    const pick = (fn) => () => { closeMenu(); fn(); };
    const items = [el('button', { type: 'button', class: 'menu-item', role: 'menuitem', onclick: pick(() => addTrack(true)) }, T('add_fx_track')),
      el('div', { class: 'menu-sep', role: 'separator' })];
    // the projection track: offered when the project has scenes and the show has no projection track yet
    if (have) items.push(el('button', { type: 'button', class: 'menu-item', role: 'menuitem', 'aria-disabled': 'true', onclick: () => {} }, T('add_proj_have')));
    else if (P.scenes.length) items.push(el('button', { type: 'button', class: 'menu-item', role: 'menuitem', onclick: pick(() => addProjTrack(true)) }, T('add_proj_track')));
    else if (P.missing) items.push(el('button', { type: 'button', class: 'menu-item', role: 'menuitem', 'aria-disabled': 'true', onclick: () => {} }, T('proj_old')));
    else items.push(el('button', { type: 'button', class: 'menu-item', role: 'menuitem', onclick: pick(() => host.go('setup', 'projection')) }, T('add_proj_none')));
    const node = el('div', { class: 'menu tl-menu', role: 'menu', 'aria-label': T('add_track_kind') }, items);
    const r = R.addTrack.getBoundingClientRect();
    node.style.left = Math.round(Math.max(8, r.left)) + 'px';
    node.style.top = Math.round(r.bottom + 4) + 'px';
    node.addEventListener('keydown', (e) => {
      const list = Array.from(node.querySelectorAll('[role="menuitem"]')), i = list.indexOf(document.activeElement);
      if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); closeMenu(true); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length].focus(); }
      else if (e.key === 'Home') { e.preventDefault(); list[0].focus(); }
      else if (e.key === 'End') { e.preventDefault(); list[list.length - 1].focus(); }
    });
    const m = { node, close: () => closeMenu(), away: (e) => { if (!node.contains(e.target) && !(R.addTrack && R.addTrack.contains(e.target))) closeMenu(); } };
    TL.menu = m;
    document.body.append(node);
    document.addEventListener('pointerdown', m.away, true);
    window.addEventListener('resize', m.close);
    if (R.scroll) R.scroll.addEventListener('scroll', m.close);
    R.addTrack.setAttribute('aria-expanded', 'true');
    const first = node.querySelector('[role="menuitem"]'); if (first) first.focus();
  }
  function trackHead(t, anySolo) {
    if (isProj(t)) return projHead(t);
    const nm = trackName(t), miss = groupMissing(t);
    const sel = TL.sel && TL.sel.kind === 'track' && TL.sel.id === t.id;
    const tgt = targetTrack();
    const name = el('input', { type: 'text', class: 'tl-hname', maxlength: '60', autocomplete: 'off', value: t.name, 'data-fid': 'hname:' + t.id,
      'aria-label': T('name_of_track', { name: nm }) });
    name.addEventListener('input', () => edit('tname:' + t.id, (d) => { d.tracks.find((x) => x.id === t.id).name = name.value; }, { quiet: true }));
    name.addEventListener('change', () => { changed(); });
    name.addEventListener('focus', () => selectThing({ kind: 'track', id: t.id }, false));
    const grp = el('select', { class: 'tl-hgroup', 'data-fid': 'hgroup:' + t.id, 'aria-label': T('group_of', { name: nm }), 'aria-invalid': miss ? 'true' : 'false',
      onchange: (e) => edit('', (d) => setGroup(d, t.id, e.target.value)) },
    el('option', { value: '', selected: !t.group, text: T('whole_room') }),
    TL.list.groups.map((g) => el('option', { value: g.id, selected: g.id === t.group, text: g.name })),
    miss ? el('option', { value: t.group, selected: true, text: T('missing_group_id', { id: t.group }) }) : null);
    grp.addEventListener('focus', () => selectThing({ kind: 'track', id: t.id }, false));
    const mute = el('button', { type: 'button', class: 'tl-hbtn tl-hmute', 'data-fid': 'hmute:' + t.id, 'aria-pressed': String(t.mute), 'aria-label': T('mute_of', { name: nm }), title: T('mute_of', { name: nm }),
      onclick: () => edit('', (d) => { const x = d.tracks.find((y) => y.id === t.id); x.mute = !x.mute; }) }, 'M');
    const solo = el('button', { type: 'button', class: 'tl-hbtn tl-hsolo', 'data-fid': 'hsolo:' + t.id, 'aria-pressed': String(TL.solo.has(t.id)), 'aria-label': T('solo_of', { name: nm }), title: T('solo_of', { name: nm }),
      onclick: () => { if (TL.solo.has(t.id)) TL.solo.delete(t.id); else TL.solo.add(t.id); renderTimeline(); ensureFrames(); } }, 'S');
    const g = groupOf(t.group);
    return el('div', { class: 'tl-head' + (sel ? ' is-sel' : '') + (tgt && tgt.id === t.id ? ' is-target' : '') + (miss ? ' is-missing' : '') + (t.mute ? ' is-muted' : '') + (anySolo && !TL.solo.has(t.id) ? ' is-unsolo' : ''),
      'data-track': t.id, 'data-kind': 'fx', style: g ? '--gc:' + g.color : '', title: tgt && tgt.id === t.id ? T('target_l') : null, onclick: (e) => { if (e.target === e.currentTarget) selectThing({ kind: 'track', id: t.id }, true); } },
    el('div', { class: 'tl-hrow' }, el('span', { class: 'tl-hcol', 'aria-hidden': 'true' }), name,
      miss ? el('span', { class: 'err tl-hwarn', title: T('missing_group'), text: T('missing_group') }) : null),
    el('div', { class: 'tl-hrow' }, grp, mute, solo));
  }
  // the projection track's head: name and mute (no solo: solo picks what the LED preview plays, and scenes aren't in it)
  function projHead(t) {
    const nm = trackName(t);
    const sel = TL.sel && TL.sel.kind === 'track' && TL.sel.id === t.id;
    const name = el('input', { type: 'text', class: 'tl-hname', maxlength: '60', autocomplete: 'off', value: t.name, 'data-fid': 'hname:' + t.id,
      'aria-label': T('name_of_track', { name: nm }) });
    name.addEventListener('input', () => edit('tname:' + t.id, (d) => { d.tracks.find((x) => x.id === t.id).name = name.value; }, { quiet: true }));
    name.addEventListener('change', () => { changed(); });
    name.addEventListener('focus', () => selectThing({ kind: 'track', id: t.id }, false));
    const mute = el('button', { type: 'button', class: 'tl-hbtn tl-hmute', 'data-fid': 'hmute:' + t.id, 'aria-pressed': String(t.mute), 'aria-label': T('mute_of', { name: nm }), title: T('mute_of', { name: nm }),
      onclick: () => edit('', (d) => { const x = d.tracks.find((y) => y.id === t.id); x.mute = !x.mute; }) }, 'M');
    return el('div', { class: 'tl-head is-proj' + (sel ? ' is-sel' : '') + (t.mute ? ' is-muted' : ''),
      'data-track': t.id, 'data-kind': 'projection', onclick: (e) => { if (e.target === e.currentTarget) selectThing({ kind: 'track', id: t.id }, true); } },
    el('div', { class: 'tl-hrow' }, el('span', { class: 'tl-hcol', 'aria-hidden': 'true' }), name),
    el('div', { class: 'tl-hrow' }, el('span', { class: 'tl-hkind', text: T('insp_proj_track') }), mute));
  }
  function lane(t, anySolo) {
    const miss = isProj(t) ? false : groupMissing(t);
    if (isProj(t)) anySolo = false;                 // (solo is about the LED preview)
    const ln = el('div', { class: 'tl-lane' + (isProj(t) ? ' is-proj' : '') + (miss ? ' is-missing' : '') + (t.mute ? ' is-muted' : '') + (anySolo && !TL.solo.has(t.id) ? ' is-unsolo' : '')
      + (TL.sel && TL.sel.kind === 'track' && TL.sel.id === t.id ? ' is-sel' : ''), 'data-track': t.id, 'data-kind': kindOf(t) });
    const clips = t.clips.slice().sort((a, b) => a.start - b.start);
    // where two clips overlap they crossfade: mark it
    for (let i = 0; i < clips.length; i++) for (let j = i + 1; j < clips.length; j++) {
      const a = clips[i], b = clips[j], s0 = Math.max(a.start, b.start), e0 = Math.min(a.start + a.length, b.start + b.length);
      if (e0 > s0) ln.append(el('div', { class: 'tl-xfade', style: 'left:' + s0 * TL.pps + 'px;width:' + (e0 - s0) * TL.pps + 'px' }));
    }
    // a name stops where the next clip on the track starts
    clips.forEach((c, i) => ln.append(clipEl(c, t, clips[i + 1] ? (clips[i + 1].start - c.start) * TL.pps : 0)));
    return ln;
  }
  function clipEl(c, t, room) {
    const scn = isSceneClip(c), f = scn ? null : effectOf(c.fx), x = scn ? sceneOf(c.scene) : null;
    const miss = clipMissing(c), sel = TL.sel && TL.sel.kind === 'clip' && TL.sel.id === c.id;
    const w = c.length * TL.pps;
    const lbl = T(scn ? 'scene_clip_label' : 'clip_label', { fx: clipName(c), track: trackName(t), start: fmtTime(c.start), end: fmtTime(c.start + c.length),
      fi: fmtSec(c.fade_in), fo: fmtSec(c.fade_out), lvl: Math.round((c.level == null ? 1 : c.level) * 100) });
    const node = el('div', { class: 'tl-clip' + (scn ? ' is-scene' : '') + (sel ? ' is-sel' : '') + (miss ? ' is-missing' : '') + (w < 36 ? ' is-narrow' : ''), 'data-clip': c.id, 'data-fid': 'clip:' + c.id,
      tabindex: '0', role: 'button', 'aria-label': lbl, 'aria-describedby': 'tlClipKeys', 'aria-pressed': sel ? 'true' : 'false',
      style: 'left:' + c.start * TL.pps + 'px;width:' + Math.max(3, w) + 'px' });
    const shown = scn ? (miss ? T('missing_scene') : x ? sceneLabel(x) : c.scene) : (miss ? T('missing_fx') : f ? f.name : c.fx);
    node.append(scn ? srcSwatch(miss ? null : sceneFeed(x), 'tl-clip-bg') : fxSwatch(miss ? null : f, 'tl-clip-bg'), envSvg(c),
      el('span', { class: 'tl-clip-name', text: shown, style: room > 0 && room < w ? 'max-width:' + Math.max(0, room - 8).toFixed(0) + 'px' : null }),
      el('span', { class: 'tl-h tl-h-l', 'data-h': 'l', 'aria-hidden': 'true' }), el('span', { class: 'tl-h tl-h-r', 'data-h': 'r', 'aria-hidden': 'true' }),
      el('span', { class: 'tl-h tl-h-fi', 'data-h': 'fi', 'aria-hidden': 'true', style: 'left:' + c.fade_in * TL.pps + 'px' }),
      el('span', { class: 'tl-h tl-h-fo', 'data-h': 'fo', 'aria-hidden': 'true', style: 'right:' + c.fade_out * TL.pps + 'px' }));
    node.addEventListener('focus', () => selectThing({ kind: 'clip', id: c.id }, false));
    return node;
  }
  // the envelope: fade in, level, fade out, drawn over the clip
  function envSvg(c) {
    const NS = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('class', 'tl-env'); s.setAttribute('aria-hidden', 'true');
    s.setAttribute('viewBox', '0 0 1000 100'); s.setAttribute('preserveAspectRatio', 'none');
    const L = c.length || 1, x1 = 1000 * c.fade_in / L, x2 = 1000 * (1 - c.fade_out / L), y = 100 - 82 * (c.level == null ? 1 : c.level);
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', 'M0,100 L' + x1.toFixed(1) + ',' + y.toFixed(1) + ' L' + x2.toFixed(1) + ',' + y.toFixed(1) + ' L1000,100 Z');
    p.setAttribute('vector-effect', 'non-scaling-stroke');
    s.append(p);
    return s;
  }
  function placeClip(id) {                       // during a drag: only the dragged clip moves on screen
    const f = findClip(id); if (!f) return;
    const n = R.lanes.querySelector('[data-clip="' + CSS.escape(id) + '"]'); if (!n) return;
    const c = f.clip, w = c.length * TL.pps;
    n.style.left = c.start * TL.pps + 'px'; n.style.width = Math.max(3, w) + 'px';
    n.querySelector('.tl-h-fi').style.left = c.fade_in * TL.pps + 'px';
    n.querySelector('.tl-h-fo').style.right = c.fade_out * TL.pps + 'px';
    n.querySelector('.tl-env').replaceWith(envSvg(c));
  }
  function cueMark(q, next) {
    const sel = TL.sel && TL.sel.kind === 'cue' && TL.sel.id === q.id;
    const room = next ? Math.max(12, Math.min(150, (next.at - q.at) * TL.pps - 2)) : 150;
    const n = el('div', { class: 'tl-cue-mark' + (q.hold ? ' is-hold' : '') + (sel ? ' is-sel' : ''), 'data-cue': q.id, 'data-fid': 'cue:' + q.id, tabindex: '0', role: 'button',
      'aria-pressed': sel ? 'true' : 'false', 'aria-describedby': 'tlCueKeys',
      'aria-label': T('cue_label', { name: q.name, at: fmtTime(q.at), hold: (q.hold ? T('cue_hold_l') : '') + (q.calm === true ? T('cue_calm_on_l') : q.calm === false ? T('cue_calm_off_l') : '') }),
      style: 'left:' + q.at * TL.pps + 'px;max-width:' + room.toFixed(0) + 'px' },
    el('span', { class: 'tl-cue-flag', 'aria-hidden': 'true' }, q.hold ? el('span', { class: 'tl-cue-hold', text: '‖' }) : null,
      // a cue that turns Calm on (a moon) or off (a struck-through moon) until the show stops
      typeof q.calm === 'boolean' ? el('span', { class: 'tl-cue-calm' + (q.calm ? '' : ' is-off'), title: T(q.calm ? 'calm_tip_on' : 'calm_tip_off') }, svg('i-moon')) : null,
      q.name));
    n.addEventListener('focus', () => selectThing({ kind: 'cue', id: q.id }, false));
    return n;
  }
  function renderPlayhead(force) {
    if (!R.playhead || !D()) return;
    const x = playheadX();
    R.playhead.style.transform = 'translateX(' + x.toFixed(1) + 'px)';
    R.headKnob.style.transform = 'translateX(' + x.toFixed(1) + 'px)';
    R.playhead.classList.toggle('is-lights', lightsFollow());
    R.headKnob.classList.toggle('is-lights', lightsFollow());
    const tc = lightsFollow() && !!TL.live.timecode;                 // "TC" on the playhead while it follows timecode
    R.playhead.classList.toggle('is-tc', tc);
    if (R.tTc) {                                                   // "TC" after the time in the transport
      if (R.tTc.hidden === tc) R.tTc.hidden = !tc;
      if (tc && R.tTc.title !== T('tc_mark_l')) { R.tTc.textContent = T('tc_mark'); R.tTc.title = T('tc_mark_l'); }
    }
    if (force || Math.abs(Number(R.rulerHit.getAttribute('aria-valuenow') || -1) - curT()) >= 1) {
      R.rulerHit.setAttribute('aria-valuenow', String(r2(curT())));
      R.rulerHit.setAttribute('aria-valuetext', fmtTime(curT()));
    }
    // keep a moving playhead in view (a page at a time, calmly)
    const st = stateNow();
    if (!force && st.playing && !st.paused && !TL.drag && R.scroll) {
      const left = R.scroll.scrollLeft, w = laneW();
      if (x < left || x > left + w - 20) R.scroll.scrollLeft = Math.max(0, x - 40);
    }
  }

  // ---- the inspector
  function numField(fid, label, value, onCommit, opts) {
    const id = 'tlf-' + fid.replace(/[^a-z0-9]/gi, '-');
    const input = el('input', { type: 'text', inputmode: 'decimal', id, class: 'tl-num', autocomplete: 'off', value, 'data-fid': fid, 'aria-describedby': id + '-err' });
    const err = el('p', { class: 'form-error tl-ferr', id: id + '-err', hidden: true });
    const commit = () => {
      const msg = onCommit(input.value);
      if (msg) { input.setAttribute('aria-invalid', 'true'); err.textContent = msg; err.hidden = false; }
      else { input.removeAttribute('aria-invalid'); err.hidden = true; }
    };
    input.addEventListener('change', commit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } });
    return el('div', { class: 'tl-field' + (opts && opts.wide ? ' is-wide' : '') }, el('label', { for: id, class: 'num-label', text: label }), input, err);
  }
  function textField(fid, label, value, onInput) {
    const id = 'tlf-' + fid.replace(/[^a-z0-9]/gi, '-');
    const input = el('input', { type: 'text', id, class: 'tl-text', maxlength: '60', autocomplete: 'off', value, 'data-fid': fid });
    input.addEventListener('input', () => onInput(input.value));
    input.addEventListener('change', () => changed({ keepInsp: true }));
    return el('div', { class: 'tl-field is-wide' }, el('label', { for: id, class: 'num-label', text: label }), input);
  }
  function selField(fid, label, options, value, onChange) {
    const id = 'tlf-' + fid.replace(/[^a-z0-9]/gi, '-');
    const s = el('select', { id, class: 'tl-sel', 'data-fid': fid, onchange: (e) => onChange(e.target.value) },
      options.map((o) => (o.group ? el('optgroup', { label: o.group }, o.items.map((x) => el('option', { value: x.value, selected: x.value === value, text: x.text })))
        : el('option', { value: o.value, selected: o.value === value, text: o.text }))));
    return el('div', { class: 'tl-field is-wide' }, el('label', { for: id, class: 'num-label', text: label }), s);
  }
  function checkField(fid, label, checked, onChange) {
    const id = 'tlf-' + fid.replace(/[^a-z0-9]/gi, '-');
    const input = el('input', { type: 'checkbox', id, 'data-fid': fid, checked: !!checked, onchange: (e) => onChange(e.target.checked) });
    return el('label', { class: 'map-check tl-check', for: id }, input, ' ' + label);
  }
  const timeIn = (raw, lo, hi) => { const v = parseTime(raw); return isFinite(v) && v >= lo && v <= hi ? r2(v) : NaN; };
  function renderInspector() {
    if (!R.insp) return;
    if (!TL.tcPoll && tcOf(D())) tcPoll();                          // (the timecode readout: back after the tab was hidden)
    const s = D();
    if (!s) { R.insp.replaceChildren(); R.insp.dataset.sig = ''; return; }
    const sel = TL.sel, o = selObj();
    const sig = host.lang() + JSON.stringify(sel) + snap() + JSON.stringify(TL.list.effects.map((f) => f.id)) + JSON.stringify(TL.list.groups) + lightsMode()
      + JSON.stringify([TL.proj.scenes, TL.proj.mappings, TL.proj.loaded, TL.proj.missing, calmNow()]);
    if (R.insp.dataset.sig === sig) return;
    R.insp.dataset.sig = sig;
    const fid = document.activeElement && R.insp.contains(document.activeElement) ? document.activeElement.dataset.fid : null;
    let kids;
    if (sel && sel.kind === 'clip' && o) kids = inspClip(o);
    else if (sel && sel.kind === 'track' && o) kids = inspTrack(o);
    else if (sel && sel.kind === 'cue' && o) kids = inspCue(o);
    else kids = inspShow(s);
    R.insp.replaceChildren(...kids.filter(Boolean));
    if (fid) focusFid(fid, true);
  }
  function inspShow(s) {
    const n = s.tracks.length, c = clipCount(), q = s.cues.length;
    const counts = T('show_counts', { tracks: n === 1 ? T('n_track') : T('n_tracks', { n }), clips: c === 1 ? T('clips_1') : c ? T('clips_n', { n: c }) : T('clips_0'),
      cues: q === 1 ? T('n_cue') : q ? T('n_cues', { n: q }) : T('n_cues0') });
    return [el('p', { class: 'insp-kind', text: T('insp_show') }),
      textField('s:name', T('f_name'), s.name, (v) => edit('sname', (d) => { d.name = v; }, { quiet: true, keepInsp: true })),
      numField('s:len', T('f_length'), fmtSec(s.length), (raw) => {
        const v = timeIn(raw, 1, LIMITS.length);
        if (!isFinite(v)) return T('bad_show_len');
        const last = Math.max(0, ...s.tracks.flatMap((t) => t.clips.map((x) => x.start + x.length)), ...s.cues.map((x) => x.at));
        if (v < last - 1e-9) return T('bad_shorter');
        edit('', (d) => { d.length = v; }); TL.fitted = TL.pps <= minPps() + 1e-9 ? false : TL.fitted; renderTimeline(); return null;
      }),
      checkField('s:loop', T('f_loop'), s.loop, (v) => edit('', (d) => { d.loop = v; })),
      ...inspTimecode(s),
      el('p', { class: 'insp-meta', text: counts }),
      el('p', { class: 'hint tl-insp-hint', text: T('insp_none_hint') })];
  }
  // ---- timecode, in the show settings: follow MIDI (MTC) or Art-Net timecode on the lights (docs/timeline.md "Timecode").
  // The readout polls GET /api/timecode twice a second while a show with timecode is open here.
  const TC_FPS = [24, 25, 29.97, 30];
  const tcNominal = (fps) => (fps === 29.97 ? 30 : fps);
  const tcFps = (fps) => (fps === 29.97 ? T('tc_fps_df') : T('tc_fps_n', { n: fps }));
  const tcPad = (parts) => parts.map((x) => String(x).padStart(2, '0')).join(':');
  function tcParts(raw) {
    const m = /^(\d{1,2}):(\d{2}):(\d{2})[:;.](\d{2})$/.exec(String(raw == null ? '' : raw).trim());
    return m ? m.slice(1).map(Number) : null;
  }
  function tcOffsetIn(raw, fps) {
    const p = tcParts(raw);
    if (!p || p[0] > 23 || p[1] > 59 || p[2] > 59 || p[3] >= tcNominal(fps)) return null;
    return tcPad(p);
  }
  function tcOf(s) {
    return s && isObj(s.timecode) && (s.timecode.source === 'mtc' || s.timecode.source === 'artnet') ? s.timecode : null;
  }
  function inspTimecode(s) {
    const tc = tcOf(s), fps = tc && TC_FPS.includes(tc.fps) ? tc.fps : 25;
    const set = (fn) => edit('', (d) => { d.timecode = Object.assign({ offset: '00:00:00:00', fps: 25 }, isObj(d.timecode) ? d.timecode : {}); fn(d.timecode); });
    const out = [selField('s:tc', T('tc_l'), [{ value: '', text: T('tc_off') }, { value: 'mtc', text: T('tc_mtc') }, { value: 'artnet', text: T('tc_artnet') }],
      tc ? tc.source : '', (v) => { if (!v) edit('', (d) => { delete d.timecode; }); else set((t) => { t.source = v; }); })];
    if (!tc) return out;
    const off = numField('s:tcoff', T('tc_offset'), typeof tc.offset === 'string' ? tc.offset : '00:00:00:00', (raw) => {
      const v = tcOffsetIn(raw, fps);
      if (!v) return T('bad_tc_offset', { max: tcNominal(fps) - 1 });
      set((t) => { t.offset = v; }); return null;
    });
    off.querySelector('input').setAttribute('inputmode', 'text');
    out.push(el('div', { class: 'tl-fields' }, off,
      selField('s:tcfps', T('tc_fps'), TC_FPS.map((n) => ({ value: String(n), text: tcFps(n) })), String(fps), (v) => {
        const n = Number(v);
        set((t) => { t.fps = n; const p = tcParts(t.offset); if (p) { p[3] = Math.min(p[3], tcNominal(n) - 1); t.offset = tcPad(p); } });
      })),
      el('p', { class: 'tl-tc-read', text: tcReadout(tc.source) }),
      el('p', { class: 'hint tl-insp-hint', text: T('tc_need_' + tc.source) + ' ' + T('tc_hint') }));
    if (!TL.tcPoll) tcPoll();
    return out;
  }
  function tcReadout(src) {
    const d = TL.tcData, x = d && isObj(d.sources) && isObj(d.sources[src]) ? d.sources[src] : null, name = T('tc_src_' + src);
    if (!x || typeof x.code !== 'string') return T('tc_in_none', { source: name });
    const code = x.code.slice(0, 12);
    const L = TL.live, armed = !!(L && L.playing && L.timecode && L.project === TL.pid && L.id === TL.showId);
    const add = (t) => (armed ? t : t.replace(/[.\s]*$/, '') + '. ' + T('tc_unarmed'));   // (code comes in, but this show isn't following it)
    if (!x.running) return add(T('tc_in_stopped', { source: name, code }));
    return add(T('tc_in', { source: name, code, fps: tcFps(x.fps), dir: T('tc_dir_' + (['forward', 'backward'].includes(x.direction) ? x.direction : 'still')) }));
  }
  // a show following timecode on the lights: its state in words, and GO / Back / Pause dimmed with the reason
  const tcState = (tc) => T('st_tc_' + tc.state, { source: T('tc_src_' + tc.source), the: T('tc_the_' + tc.source) });
  function tcSteps(btns, on) {
    for (const b of btns) {
      if (!b) continue;
      if (on) { b.setAttribute('aria-disabled', 'true'); b.title = T('tc_steps'); }
      else if (b.title === T('tc_steps')) b.title = '';
    }
  }
  const tcBlocked = (L) => { if (!(L && L.playing && L.timecode)) return false; host.toast(T('tc_steps')); return true; };
  function tcPoll() {
    clearTimeout(TL.tcPoll);
    TL.tcPoll = 0;
    if (!TL.visible || TL.phone || document.hidden || host.remote() || !tcOf(D())) return;
    TL.tcPoll = setTimeout(tcPoll, 500);                            // (set first: a render meanwhile doesn't start a second)
    req('GET', '/api/timecode').then((d) => { TL.tcData = isObj(d) ? d : null; }, () => { TL.tcData = null; }).then(() => {
      const p = R.insp && R.insp.querySelector('.tl-tc-read'), tc = tcOf(D());
      if (p && tc) { const txt = tcReadout(tc.source); if (p.textContent !== txt) p.textContent = txt; }
    });
  }
  function inspClip(f) {
    const c = f.clip, s = D(), id = c.id, scn = isSceneClip(c);
    const upd = (fn) => {
      const ok = edit('', (d) => { const fc = findClipIn(d, id); fn(fc.clip); if (!clipOk(fc.clip, d.length)) return false; fc.track.clips.sort((a, b) => a.start - b.start); return overlapOk(fc.track.clips); });
      return ok;
    };
    const fxOpts = [];
    if (scn) {
      // the scenes, by mapping (one mapping: a plain list)
      const ms = TL.proj.mappings;
      if (ms.length > 1) {
        for (const m of ms) {
          const xs = TL.proj.scenes.filter((x) => x.mapping === m.id);
          if (xs.length) fxOpts.push({ group: m.name, items: xs.map((x) => ({ value: x.id, text: x.name })) });
        }
        const rest = TL.proj.scenes.filter((x) => !mappingOf(x.mapping));
        for (const x of rest) fxOpts.push({ value: x.id, text: x.name });
      } else for (const x of TL.proj.scenes) fxOpts.push({ value: x.id, text: x.name });
      if (!sceneOf(c.scene)) fxOpts.unshift({ value: c.scene, text: T('missing_scene_id', { id: c.scene }) });
    } else {
      const own = TL.list.effects.filter((x) => !x.builtin), bi = TL.list.effects.filter((x) => x.builtin);
      if (own.length) fxOpts.push({ group: T('own_fx'), items: own.map((x) => ({ value: x.id, text: x.name })) });
      if (bi.length) fxOpts.push({ group: T('builtin_fx'), items: bi.map((x) => ({ value: x.id, text: x.name })) });
      if (fxMissing(c)) fxOpts.unshift({ value: c.fx, text: T('missing_fx_id', { id: c.fx }) });
    }
    // another track of the same kind (effects and scenes don't mix)
    const trOpts = s.tracks.slice().reverse().filter((t) => kindOf(t) === kindOf(f.track)).map((t) => ({ value: t.id, text: trackName(t) }));
    const len = fmtTime(s.length);
    const scene = scn ? sceneOf(c.scene) : null, mp = scene ? mappingOf(scene.mapping) : null;
    return [el('p', { class: 'insp-kind', text: T(scn ? 'insp_scene_clip' : 'insp_clip') }),
      clipMissing(c) ? el('p', { class: 'form-error tl-miss', text: scn ? T('missing_scene_id', { id: c.scene }) : T('missing_fx_id', { id: c.fx }) }) : null,
      scn ? el('div', { class: 'tl-src-prev' }, srcSwatch(scene ? sceneFeed(scene) : null, 'tl-src-big'), el('span', { class: 'tl-src-prev-kind', text: mp ? mp.name : '' })) : null,
      scn ? selField('c:scene', T('f_scene'), fxOpts, c.scene, (v) => upd((x) => { x.scene = v; }))
        : selField('c:fx', T('f_fx'), fxOpts, c.fx, (v) => upd((x) => { x.fx = v; })),
      scn ? null : selField('c:track', T('f_track'), trOpts, f.track.id, (v) => {
        const dest = findTrack(v); if (!dest || dest.id === f.track.id) return;
        if (!overlapOk(dest.clips.concat([c]))) { host.toast(T('no_room'), true); renderInspector(); return; }
        edit('', (d) => { const a = findClipIn(d, id); a.track.clips = a.track.clips.filter((x) => x.id !== id); const to = d.tracks.find((x) => x.id === v); to.clips.push(a.clip); to.clips.sort((p, q) => p.start - q.start); });
      }),
      el('div', { class: 'tl-fields' },
        numField('c:start', T('f_start'), fmtSec(c.start), (raw) => {
          const v = timeIn(raw, 0, LIMITS.length); if (!isFinite(v)) return T('bad_time');
          if (v + c.length > s.length + 1e-9) return T('bad_past', { len });
          return upd((x) => { x.start = v; }) || v === c.start ? null : T('no_room');
        }),
        numField('c:end', T('f_end'), fmtSec(c.start + c.length), (raw) => {
          const v = timeIn(raw, 0, LIMITS.length); if (!isFinite(v)) return T('bad_time');
          if (v > s.length + 1e-9) return T('bad_past', { len });
          if (v - c.start < 0.5) return T('bad_len');
          if (r2(c.fade_in + c.fade_out) > r2(v - c.start)) return T('bad_fades');
          return upd((x) => { x.length = r2(v - x.start); }) || r2(v - c.start) === c.length ? null : T('no_room');
        }),
        numField('c:len', T('f_len'), fmtSec(c.length), (raw) => {
          const v = timeIn(raw, 0, LIMITS.length); if (!isFinite(v)) return T('bad_time');
          if (v < 0.5) return T('bad_len');
          if (c.start + v > s.length + 1e-9) return T('bad_past', { len });
          if (r2(c.fade_in + c.fade_out) > v) return T('bad_fades');
          return upd((x) => { x.length = v; }) || v === c.length ? null : T('no_room');
        }),
        scn ? null : numField('c:level', T('f_level'), fmtNum(Math.round(c.level * 1000) / 10), (raw) => {
          const v = parseNum(raw); if (!isFinite(v) || v < 0 || v > 100) return T('bad_level');
          upd((x) => { x.level = Math.round(v * 10) / 1000; }); return null;
        }),
        numField('c:fi', T('f_fi'), fmtSec(c.fade_in), (raw) => {
          const v = timeIn(raw, 0, LIMITS.length); if (!isFinite(v)) return T('bad_time');
          if (r2(v + c.fade_out) > c.length) return T('bad_fades');
          upd((x) => { x.fade_in = v; }); return null;
        }),
        numField('c:fo', T('f_fo'), fmtSec(c.fade_out), (raw) => {
          const v = timeIn(raw, 0, LIMITS.length); if (!isFinite(v)) return T('bad_time');
          if (r2(v + c.fade_in) > c.length) return T('bad_fades');
          upd((x) => { x.fade_out = v; }); return null;
        }),
        // the in point: the videos' time at the clip's start (empty = 0)
        scn ? numField('c:in', T('f_in'), c.in != null ? fmtSec(c.in) : '', (raw) => {
          if (!String(raw).trim()) { edit('', (d) => { delete findClipIn(d, id).clip.in; }); return null; }
          const v = timeIn(raw, 0, LIMITS.length); if (!isFinite(v)) return T('bad_in');
          edit('', (d) => { const a = findClipIn(d, id).clip; if (v > 0) a.in = v; else delete a.in; }); return null;
        }) : null),
      scn ? el('p', { class: 'hint tl-media-hint', text: T('in_hint') }) : null,
      scn && calmNow() ? el('p', { class: 'hint tl-media-hint tl-calm-min', text: T('calm_min') }) : null,
      el('div', { class: 'tl-insp-acts' },
        el('button', { type: 'button', class: 'btn btn-small btn-ghost', 'data-fid': 'c:play', onclick: () => playFrom(c.start) }, svg('i-play'), ' ', lightsMode() ? T('play_from_lights', { at: fmtTime(c.start) }) : T('play_from_at', { at: fmtTime(c.start) })),
        el('button', { type: 'button', class: 'btn btn-small btn-danger-ghost', 'data-fid': 'c:del', onclick: () => removeClip(id) }, svg('i-trash'), ' ', T('del_clip')))];
  }
  function findClipIn(d, id) {
    for (const t of d.tracks) { const c = t.clips.find((x) => x.id === id); if (c) return { track: t, clip: c }; }
    return null;
  }
  function inspProjTrack(t) {
    const s = D(), i = s.tracks.indexOf(t), id = t.id;
    return [el('p', { class: 'insp-kind', text: T('insp_proj_track') }),
      TL.proj.missing ? el('p', { class: 'hint', text: T('proj_old') }) : null,
      textField('t:name', T('f_name'), t.name, (v) => edit('tname:' + id, (d) => { d.tracks.find((x) => x.id === id).name = v; }, { quiet: true, keepInsp: true })),
      checkField('t:mute', T('mute'), t.mute, (v) => edit('', (d) => { d.tracks.find((x) => x.id === id).mute = v; })),
      el('p', { class: 'hint tl-media-hint', text: T('proj_track_hint') }),
      el('p', { class: 'hint tl-media-hint', text: T('preview_proj') }),
      el('div', { class: 'tl-insp-acts' },
        el('button', { type: 'button', class: 'btn btn-small btn-ghost', 'data-fid': 't:up', 'aria-disabled': i >= s.tracks.length - 1 ? 'true' : 'false',
          onclick: () => { if (i < s.tracks.length - 1) moveTrack(id, 1); } }, svg('i-up'), ' ', T('move_up')),
        el('button', { type: 'button', class: 'btn btn-small btn-ghost', 'data-fid': 't:down', 'aria-disabled': i <= 0 ? 'true' : 'false',
          onclick: () => { if (i > 0) moveTrack(id, -1); } }, svg('i-down'), ' ', T('move_down')),
        el('button', { type: 'button', class: 'btn btn-small btn-danger-ghost', 'data-fid': 't:del', onclick: () => removeTrack(id) }, svg('i-trash'), ' ', T('del_track')))];
  }
  function inspTrack(t) {
    if (isProj(t)) return inspProjTrack(t);
    const s = D(), i = s.tracks.indexOf(t), id = t.id, miss = groupMissing(t);
    const gOpts = [{ value: '', text: T('whole_room') }].concat(TL.list.groups.map((g) => ({ value: g.id, text: g.name })));
    if (miss) gOpts.push({ value: t.group, text: T('missing_group_id', { id: t.group }) });
    return [el('p', { class: 'insp-kind', text: T('insp_track') }),
      miss ? el('p', { class: 'form-error tl-miss', text: T('missing_group_id', { id: t.group }) }) : null,
      textField('t:name', T('f_name'), t.name, (v) => edit('tname:' + id, (d) => { d.tracks.find((x) => x.id === id).name = v; }, { quiet: true, keepInsp: true })),
      selField('t:group', T('f_group'), gOpts, t.group, (v) => edit('', (d) => setGroup(d, id, v))),
      checkField('t:mute', T('mute'), t.mute, (v) => edit('', (d) => { d.tracks.find((x) => x.id === id).mute = v; })),
      el('div', { class: 'tl-insp-acts' },
        el('button', { type: 'button', class: 'btn btn-small btn-ghost', 'data-fid': 't:up', 'aria-disabled': i >= s.tracks.length - 1 ? 'true' : 'false',
          onclick: () => { if (i < s.tracks.length - 1) moveTrack(id, 1); } }, svg('i-up'), ' ', T('move_up')),
        el('button', { type: 'button', class: 'btn btn-small btn-ghost', 'data-fid': 't:down', 'aria-disabled': i <= 0 ? 'true' : 'false',
          onclick: () => { if (i > 0) moveTrack(id, -1); } }, svg('i-down'), ' ', T('move_down')),
        el('button', { type: 'button', class: 'btn btn-small btn-danger-ghost', 'data-fid': 't:del', onclick: () => removeTrack(id) }, svg('i-trash'), ' ', T('del_track')))];
  }
  function inspCue(q) {
    const s = D(), id = q.id;
    return [el('p', { class: 'insp-kind', text: T('insp_cue') }),
      textField('q:name', T('f_name'), q.name, (v) => edit('qname:' + id, (d) => { d.cues.find((x) => x.id === id).name = v; }, { quiet: true, keepInsp: true })),
      el('div', { class: 'tl-fields' },
        numField('q:at', T('f_at'), fmtSec(q.at), (raw) => {
          const v = timeIn(raw, 0, s.length); if (!isFinite(v)) return T('bad_past', { len: fmtTime(s.length) });
          edit('', (d) => { d.cues.find((x) => x.id === id).at = v; d.cues.sort((a, b) => a.at - b.at); }); return null;
        }),
        numField('q:fade', T('f_fade'), fmtSec(q.fade), (raw) => {
          const v = timeIn(raw, 0, 30); if (!isFinite(v)) return T('bad_fade');
          edit('', (d) => { d.cues.find((x) => x.id === id).fade = v; }); return null;
        })),
      checkField('q:hold', T('f_hold'), q.hold, (v) => edit('', (d) => { d.cues.find((x) => x.id === id).hold = v; })),
      selField('q:calm', T('f_calm'), [{ value: '', text: T('calm_keep') }, { value: 'on', text: T('calm_set_on') }, { value: 'off', text: T('calm_set_off') }],
        q.calm === true ? 'on' : q.calm === false ? 'off' : '', (v) => edit('', (d) => {
          const c = d.cues.find((x) => x.id === id);
          if (v === '') delete c.calm; else c.calm = v === 'on';
        })),
      el('p', { class: 'hint tl-calm-hint', text: T('calm_cue_hint') }),
      hasJets() || q.jets ? numField('q:jets', T('f_jets'), q.jets ? fmtSec(q.jets) : '0', (raw) => {
        const v = timeIn(raw, 0, 5); if (!isFinite(v) || (v > 0 && v < 0.1)) return T('bad_jets');
        edit('', (d) => { const c = d.cues.find((x) => x.id === id); if (v) c.jets = v; else delete c.jets; }); return null;
      }) : null,
      hasJets() || q.jets ? el('p', { class: 'hint tl-calm-hint', text: T('jets_hint') }) : null,
      el('div', { class: 'tl-insp-acts' },
        el('button', { type: 'button', class: 'btn btn-small btn-ghost', 'data-fid': 'q:play', onclick: () => { if (lightsMode()) lightsPlay(q.id); else playFrom(q.at); } }, svg('i-play'), ' ', lightsMode() ? T('play_from_lights', { at: fmtTime(q.at) }) : T('play_from')),
        el('button', { type: 'button', class: 'btn btn-small btn-danger-ghost', 'data-fid': 'q:del', onclick: () => removeCue(id) }, svg('i-trash'), ' ', T('del_cue')))];
  }
  function selectThing(sel, focus) {
    const same = TL.sel && sel && TL.sel.kind === sel.kind && TL.sel.id === sel.id;
    TL.sel = sel;
    if (!same) {
      // only the classes change (a rebuild would steal the focus from the element being focused)
      if (R.inner) {
        for (const n of R.inner.querySelectorAll('.is-sel')) { n.classList.remove('is-sel'); if (n.hasAttribute('aria-pressed') && (n.dataset.clip || n.dataset.cue)) n.setAttribute('aria-pressed', 'false'); }
        const q = sel ? (sel.kind === 'clip' ? '[data-clip="' : sel.kind === 'cue' ? '[data-cue="' : '[data-track="') + CSS.escape(sel.id) + '"]' : null;
        if (q) for (const n of R.inner.querySelectorAll(q)) { n.classList.add('is-sel'); if (n.dataset.clip || n.dataset.cue) n.setAttribute('aria-pressed', 'true'); }
        if (sel && sel.kind === 'cue') { const i = D().cues.findIndex((x) => x.id === sel.id); const ln = R.cueLines.children[i]; if (ln) ln.classList.add('is-sel'); }
        const tg = targetTrack('fx');
        for (const h of R.heads.querySelectorAll('.tl-head[data-track][data-kind="fx"]')) {
          const on = !!tg && h.dataset.track === tg.id;
          h.classList.toggle('is-target', on);
          if (on) h.title = T('target_l'); else h.removeAttribute('title');
        }
      }
      renderInspector();
      renderLibrary();
    }
    if (focus && sel) focusFid((sel.kind === 'track' ? 'hname:' : sel.kind + ':') + sel.id, false);
  }
  // focus right away when the element is there (a hidden tab runs no animation frames), else on the next frame
  function focusFid(fid, quiet) {
    const go = () => {
      const n = R.view && R.view.querySelector('[data-fid="' + CSS.escape(fid) + '"]');
      if (!n) return false;
      if (document.activeElement !== n) n.focus({ preventScroll: !!quiet });
      if (!quiet && R.scroll && R.scroll.contains(n) && n.scrollIntoView) n.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      return true;
    };
    if (!go()) requestAnimationFrame(go);
  }

  // ---------------------------------------------------------------- pointer and keys on the timeline
  const xToT = (clientX) => { const r = R.body.getBoundingClientRect(); return (clientX - r.left) / TL.pps; };
  function laneAt(clientY) {
    for (const ln of R.lanes.children) {
      const r = ln.getBoundingClientRect();
      if (clientY >= r.top && clientY < r.bottom) return ln;
    }
    return null;
  }
  function wireTimeline() {
    // a click selects without the keyboard's focus ring; the next key brings it back
    R.centre.addEventListener('pointerdown', () => R.centre.classList.add('tl-ptr'), true);
    R.centre.addEventListener('keydown', () => R.centre.classList.remove('tl-ptr'), true);
    // clips: move, trim, fades
    R.lanes.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !D()) return;
      const cn = e.target.closest('.tl-clip');
      if (!cn) {
        const ln = e.target.closest('.tl-lane');
        if (ln && ln.dataset.track) selectThing({ kind: 'track', id: ln.dataset.track }, false);
        return;
      }
      const id = cn.dataset.clip, f = findClip(id); if (!f) return;
      e.preventDefault();
      cn.focus({ preventScroll: true });
      selectThing({ kind: 'clip', id }, false);
      const h = e.target.dataset && e.target.dataset.h;
      TL.drag = { kind: h === 'l' ? 'trim-l' : h === 'r' ? 'trim-r' : h === 'fi' ? 'fade-in' : h === 'fo' ? 'fade-out' : 'move', id, x0: e.clientX,
        before: snap(), orig: copy(f.clip), track: f.track.id, moved: false, pointer: e.pointerId };
      try { R.lanes.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
      R.view.classList.add('is-dragging');
    });
    R.lanes.addEventListener('pointermove', (e) => {
      const g = TL.drag; if (!g || g.pointer !== e.pointerId || g.kind === 'cue') return;
      const dt = (e.clientX - g.x0) / TL.pps;
      if (!g.moved && Math.abs(e.clientX - g.x0) < 3 && g.kind !== 'move') return;
      if (!g.moved && Math.abs(e.clientX - g.x0) < 3 && !laneChange(e, g)) return;
      g.moved = true;
      dragClip(g, dt, e);
    });
    const endDrag = (e, cancel) => {
      const g = TL.drag; if (!g || (e && g.pointer !== e.pointerId) || g.kind === 'cue' || g.kind === 'scrub') return;
      TL.drag = null;
      R.view.classList.remove('is-dragging');
      if (cancel && g.moved) { TL.draft = JSON.parse(g.before); changed(); return; }
      if (g.moved && snap() !== g.before) {
        pushUndo(g.before, '');
        changed();
        const c = findClip(g.id);
        if (c) say(T('moved_clip', { fx: clipName(c.clip), start: fmtTime(c.clip.start), end: fmtTime(c.clip.start + c.clip.length) }));
        focusFid('clip:' + g.id, true);
      }
    };
    R.lanes.addEventListener('pointerup', (e) => endDrag(e, false));
    R.lanes.addEventListener('pointercancel', (e) => endDrag(e, true));
    TL.cancelDrag = () => { if (TL.drag) { const g = TL.drag; if (g.kind === 'cue') endCueDrag(null, true); else endDrag(null, true); } };

    // the ruler: scrub the playhead, or (on the lights) offer to play from there
    R.rulerHit.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !D()) return;
      e.preventDefault();
      R.rulerHit.focus({ preventScroll: true });
      const t = snapT(clamp(xToT(e.clientX), 0, D().length), { free: e.altKey });
      if (lightsFollow()) { showPop(t); return; }
      seek(t);
      TL.drag = { kind: 'scrub', pointer: e.pointerId };
      try { R.rulerHit.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
    });
    R.rulerHit.addEventListener('pointermove', (e) => {
      const g = TL.drag; if (!g || g.kind !== 'scrub' || g.pointer !== e.pointerId) return;
      seek(snapT(clamp(xToT(e.clientX), 0, D().length), { free: e.altKey }));
    });
    const endScrub = (e) => { if (TL.drag && TL.drag.kind === 'scrub' && TL.drag.pointer === e.pointerId) TL.drag = null; };
    R.rulerHit.addEventListener('pointerup', endScrub);
    R.rulerHit.addEventListener('pointercancel', endScrub);
    R.rulerHit.addEventListener('keydown', (e) => {
      if (!D()) return;
      const k = e.key, step = nudgeStep() * (e.shiftKey ? 10 : 1);
      let t = null;
      if (k === 'ArrowLeft' || k === 'ArrowDown') t = curT() - step;
      else if (k === 'ArrowRight' || k === 'ArrowUp') t = curT() + step;
      else if (k === 'PageDown') t = curT() - 10 * step; else if (k === 'PageUp') t = curT() + 10 * step;
      if (t == null) return;
      e.preventDefault();
      if (lightsFollow()) { showPop(clamp(t, 0, D().length)); return; }
      seek(t);
    });

    // cues: drag along the ruler
    R.cueLayer.addEventListener('pointerdown', (e) => {
      const n = e.target.closest('.tl-cue-mark'); if (!n || e.button !== 0) return;
      e.preventDefault();
      n.focus({ preventScroll: true });
      selectThing({ kind: 'cue', id: n.dataset.cue }, false);
      const q = findCue(n.dataset.cue); if (!q) return;
      TL.drag = { kind: 'cue', id: q.id, x0: e.clientX, at0: q.at, before: snap(), moved: false, pointer: e.pointerId, node: n };
      try { R.cueLayer.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
    });
    R.cueLayer.addEventListener('pointermove', (e) => {
      const g = TL.drag; if (!g || g.kind !== 'cue' || g.pointer !== e.pointerId) return;
      if (!g.moved && Math.abs(e.clientX - g.x0) < 3) return;
      g.moved = true;
      const q = findCue(g.id); if (!q) return;
      q.at = snapT(clamp(g.at0 + (e.clientX - g.x0) / TL.pps, 0, D().length), { cue: g.id, free: e.altKey });
      g.node.style.left = q.at * TL.pps + 'px';
      const i = D().cues.indexOf(q), ln = R.cueLines.children[i];
      if (ln) ln.style.left = q.at * TL.pps + 'px';
    });
    const endCueDrag = (e, cancel) => {
      const g = TL.drag; if (!g || g.kind !== 'cue' || (e && g.pointer !== e.pointerId)) return;
      TL.drag = null;
      if (cancel && g.moved) { TL.draft = JSON.parse(g.before); changed(); return; }
      if (g.moved) {
        D().cues.sort((a, b) => a.at - b.at);
        if (snap() !== g.before) { pushUndo(g.before, ''); changed(); const q = findCue(g.id); if (q) say(T('moved_cue', { name: q.name, at: fmtTime(q.at) })); }
        focusFid('cue:' + g.id, true);
      }
    };
    R.cueLayer.addEventListener('pointerup', (e) => endCueDrag(e, false));
    R.cueLayer.addEventListener('pointercancel', (e) => endCueDrag(e, true));

    // keys on clips, cues and track heads
    R.inner.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || !D()) return;
      const n = e.target, k = e.key, step = nudgeStep() * (e.shiftKey ? 10 : 1);
      if (n.dataset.clip) {
        const id = n.dataset.clip;
        if (k === 'ArrowLeft' || k === 'ArrowRight') { e.preventDefault(); if (e.altKey) trimEnd(id, k === 'ArrowRight' ? step : -step); else nudgeClip(id, k === 'ArrowRight' ? step : -step, 0); }
        else if (k === 'ArrowUp' || k === 'ArrowDown') { e.preventDefault(); nudgeClip(id, 0, k === 'ArrowUp' ? 1 : -1); }
        else if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); removeClip(id); }
        else if (k === 'Enter') { e.preventDefault(); focusFid('c:start', false); }
        else if (k === ' ' || k === 'Spacebar') { e.preventDefault(); selectThing({ kind: 'clip', id }, false); }
      } else if (n.dataset.cue) {
        const id = n.dataset.cue;
        if (k === 'ArrowLeft' || k === 'ArrowRight') { e.preventDefault(); nudgeCue(id, k === 'ArrowRight' ? step : -step); }
        else if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); removeCue(id); }
        else if (k === 'Enter') { e.preventDefault(); focusFid('q:at', false); }
        else if (k.toLowerCase() === 'h' && !e.altKey) {
          e.preventDefault();
          edit('', (d) => { const q = d.cues.find((x) => x.id === id); q.hold = !q.hold; });
          focusFid('cue:' + id, true);
          const q = findCue(id); if (q) say(T(q.hold ? 'hold_on' : 'hold_off', { cue: q.name }));
        }
        else if (k === ' ' || k === 'Spacebar') { e.preventDefault(); selectThing({ kind: 'cue', id }, false); }
      } else if (e.altKey && (k === 'ArrowUp' || k === 'ArrowDown') && n.closest('.tl-head')) {
        const id = n.closest('.tl-head').dataset.track;
        e.preventDefault(); moveTrack(id, k === 'ArrowUp' ? 1 : -1); focusFid(n.dataset.fid, true);
      }
    });

    // zoom: Ctrl + scroll; the ruler labels follow the scroll
    R.scroll.addEventListener('wheel', (e) => {
      if (!(e.ctrlKey || e.metaKey) || !D()) return;
      e.preventDefault();
      const r = R.scroll.getBoundingClientRect();
      zoomBy(e.deltaY < 0 ? 1.25 : 0.8, Math.max(0, e.clientX - r.left - HEAD_W));
    }, { passive: false });
    let scrollRaf = 0;
    R.scroll.addEventListener('scroll', () => { if (!scrollRaf) scrollRaf = requestAnimationFrame(() => { scrollRaf = 0; renderRulerTicks(); hidePop(); }); });

    // dropping an effect from the list onto a lane (or below the tracks: a new track)
    // (a scene from the Scenes list goes onto the projection track the same way; effects and scenes don't mix)
    const types = (e) => Array.from((e.dataTransfer && e.dataTransfer.types) || []);
    const dragKind = (e) => (TL.dragScene || types(e).includes('application/x-roomlights-scene') ? 'projection'
      : TL.dragFx || types(e).includes('application/x-roomlights-fx') ? 'fx' : null);
    R.lanes.addEventListener('dragover', (e) => {
      const k = dragKind(e);
      if (!k || !D()) return;
      e.preventDefault();
      const ln = laneAt(e.clientY);
      const ok = !ln || !ln.dataset.track || ln.dataset.kind === k;
      e.dataTransfer.dropEffect = ok ? 'copy' : 'none';
      const t = snapT(clamp(xToT(e.clientX), 0, D().length), { free: e.altKey });
      R.dropMark.hidden = !ln || !ok;
      if (ln && ok) { R.dropMark.style.left = t * TL.pps + 'px'; R.dropMark.style.top = (ln.offsetTop + R.lanes.offsetTop) + 'px'; }
    });
    R.lanes.addEventListener('dragleave', (e) => { if (!R.lanes.contains(e.relatedTarget)) R.dropMark.hidden = true; });
    R.lanes.addEventListener('drop', (e) => {
      R.dropMark.hidden = true;
      const src = (e.dataTransfer && e.dataTransfer.getData('application/x-roomlights-scene')) || TL.dragScene;
      const fx = src ? null : (e.dataTransfer && e.dataTransfer.getData('application/x-roomlights-fx')) || TL.dragFx;
      if ((!fx && !src) || !D()) return;
      e.preventDefault();
      const ln = laneAt(e.clientY);
      const t = snapT(clamp(xToT(e.clientX), 0, D().length), { free: e.altKey });
      let tid = ln && ln.dataset.track;
      if (tid && ln.dataset.kind !== (src ? 'projection' : 'fx')) { host.toast(T('wrong_kind'), true); return; }
      if (!tid) { const tr = src ? addProjTrack(false) : addTrack(false); if (!tr) return; tid = tr.id; }
      if (addClip(src || fx, tid, t, 'drop', src ? 'projection' : 'fx')) focusFid('clip:' + TL.sel.id, true);
    });
  }
  function laneChange(e, g) { const ln = laneAt(e.clientY); return !!(ln && ln.dataset.track && ln.dataset.track !== g.track); }
  function dragClip(g, dt, e) {
    const s = D(), f = findClip(g.id); if (!f) return;
    const o = g.orig, free = e.altKey;
    const cand = Object.assign({}, f.clip);
    if (g.kind === 'move') {
      cand.start = clamp(snapMove(clamp(o.start + dt, 0, s.length - o.length), o.length, { clip: g.id, free }), 0, s.length - o.length);
      cand.length = o.length;
    } else if (g.kind === 'trim-l') {
      const end = o.start + o.length;
      let st = snapT(clamp(o.start + dt, 0, end - 0.5), { clip: g.id, free });
      st = clamp(st, 0, r2(end - Math.max(0.5, o.fade_in + o.fade_out)));
      cand.start = r2(st); cand.length = r2(end - st);
    } else if (g.kind === 'trim-r') {
      let end = snapT(clamp(o.start + o.length + dt, o.start + 0.5, s.length), { clip: g.id, free });
      end = clamp(end, r2(o.start + Math.max(0.5, o.fade_in + o.fade_out)), s.length);
      cand.length = r2(end - o.start);
    } else if (g.kind === 'fade-in') {
      cand.fade_in = r2(clamp(free ? o.fade_in + dt : snapT(o.start + o.fade_in + dt, { clip: g.id }) - o.start, 0, o.length - o.fade_out));
    } else if (g.kind === 'fade-out') {
      cand.fade_out = r2(clamp(free ? o.fade_out - dt : (o.start + o.length) - snapT(o.start + o.length - o.fade_out + dt, { clip: g.id }), 0, o.length - o.fade_in));
    }
    // onto another track (a move only), where there is room
    let destId = f.track.id;
    if (g.kind === 'move') { const ln = laneAt(e.clientY); if (ln && ln.dataset.track && ln.dataset.kind === kindOf(f.track)) destId = ln.dataset.track; }
    const dest = findTrack(destId);
    const others = dest.clips.filter((x) => x.id !== g.id);
    if (!clipOk(cand, s.length) || !overlapOk(others.concat([cand]))) return;   // keep the last good place
    Object.assign(f.clip, cand);
    if (destId !== f.track.id) {
      f.track.clips = f.track.clips.filter((x) => x.id !== g.id);
      dest.clips.push(f.clip);
      dest.clips.sort((a, b) => a.start - b.start);
      renderTimeline();
      const n = R.lanes.querySelector('[data-clip="' + CSS.escape(g.id) + '"]');
      if (n) n.focus({ preventScroll: true });
      return;
    }
    placeClip(g.id);
  }
  function trimEnd(id, dt) {
    const f = findClip(id); if (!f) return;
    const c = f.clip, s = D();
    const len = r2(clamp(c.length + dt, Math.max(0.5, c.fade_in + c.fade_out), s.length - c.start));
    if (len === c.length) return;
    const ok = edit('trim:' + id, (d) => { const a = findClipIn(d, id); a.clip.length = len; return overlapOk(a.track.clips); });
    if (!ok) { host.toast(T('no_room'), true); return; }
    focusFid('clip:' + id, true);
    say(T('moved_clip', { fx: clipName(c), start: fmtTime(c.start), end: fmtTime(c.start + len) }));
  }
  function showPop(t) {
    TL.popAt = t;
    R.pop.textContent = T('play_from_lights', { at: fmtTime(t) });
    R.pop.style.left = Math.max(0, t * TL.pps - 20) + 'px';
    R.pop.hidden = false;
    R.pop.focus({ preventScroll: true });
    clearTimeout(TL.popTimer);
    TL.popTimer = setTimeout(hidePop, 6000);
  }
  function hidePop() { if (R.pop && !R.pop.hidden) { R.pop.hidden = true; TL.popAt = null; } }

  // the view's own keys: GO, stop, undo, zoom
  function onKey(e) {
    if (!TL.visible || dialogOpen() || e.defaultPrevented) return;     // a menu or dialog took the key (Escape closes it, no more)
    const n = e.target, typing = typingIn(n), k = e.key;
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      if (TL.phone) return;
      const low = k.toLowerCase();
      if (low === 's') {
        e.preventDefault();
        if (typing) n.dispatchEvent(new Event('change', { bubbles: true }));   // a typed number counts before saving
        saveShow();
        return;
      }
      if (typing) return;
      if (low === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (low === 'y') { e.preventDefault(); redo(); }
      return;
    }
    if (e.altKey) return;
    if (k === ' ' || k === 'Spacebar') {
      if (typing) return;
      // the transport's own buttons give Space to GO (the operator's key); other buttons keep theirs (Mute, Save…)
      // a transport button clicked with the mouse gives Space to GO (the operator's key); one reached with the
      // keyboard keeps its own Space (Tab to Stop, Space stops)
      const tBtn = n.closest && (n.closest('.tl-tbtns button') || n.closest('.tl-go'));
      const byPointer = !!tBtn && TL.ptrFocus === tBtn;
      if (!byPointer && (n.tagName === 'BUTTON' || n.tagName === 'A' || n.tagName === 'SUMMARY' || n.tagName === 'INPUT')) return;
      e.preventDefault();
      if (!e.repeat) doGo();
      return;
    }
    if (k === 'Escape') {
      if (TL.drag) { e.preventDefault(); TL.cancelDrag(); return; }
      if (R.pop && !R.pop.hidden) { e.preventDefault(); hidePop(); R.rulerHit.focus(); return; }
      if (typing) return;
      if (R.keys && R.keys.open) return;
      e.preventDefault();
      doStop();
      return;
    }
    if (typing || TL.phone || !D()) return;
    // zoom and the playhead keys: only in the timeline and the transport (not, say, the brightness slider)
    if (!(n === document.body || (R.centre && R.centre.contains(n)) || (R.transport && R.transport.contains(n)))) return;
    if (k === '+' || k === '=') { e.preventDefault(); zoomBy(1.5); }
    else if (k === '-' || k === '_') { e.preventDefault(); zoomBy(1 / 1.5); }
    else if (k === 'Home' && !(n.closest && n.closest('.tl-left'))) { e.preventDefault(); seek(0); if (R.scroll) R.scroll.scrollLeft = 0; }
    else if (k === 'End' && !(n.closest && n.closest('.tl-left'))) { e.preventDefault(); seek(D().length); }
  }

  // a show of this project plays (or stopped) that the list doesn't know: saved from somewhere else; reload the
  // list, at most once per show every few seconds (not every tick)
  function unknownShow(L) {
    if (!L || !L.id || !TL.visible) return;
    const list = TL.phone ? TL.remote : TL.list, pid = TL.phone ? onLights() : TL.pid;
    if (L.project !== pid || !list.loaded || list.busy || list.shows.some((x) => x.id === L.id)) return;
    const key = pid + '/' + L.id, now = performance.now();
    if (TL.unknownKey === key && now - TL.unknownAt < 5000) return;
    TL.unknownKey = key; TL.unknownAt = now;
    if (TL.phone) loadRemote(); else loadList();
  }

  // ---------------------------------------------------------------- the phone remote
  async function loadRemote() {
    const pid = onLights();
    if (!pid) return;
    TL.remote.pid = pid;
    TL.remote.busy = true;
    try {
      const d = await req('GET', pp(pid));
      if (TL.remote.pid !== pid) return;
      TL.remote.shows = (Array.isArray(d && d.shows) ? d.shows : []).filter(isObj).map((s) => ({ id: String(s.id || ''), name: String(s.name || s.id || ''), length: fin(s.length) ? s.length : 0 })).filter((s) => s.id);
      TL.remote.loaded = true; TL.remote.err = null;
      const ids = TL.remote.shows.map((s) => s.id);
      const L = TL.live && TL.live.project === pid ? TL.live.id : null;
      TL.remote.picked = [L, TL.remote.picked, host.store.get('tlRemote'), ids[0]].find((x) => x && ids.includes(x)) || null;
      TL.remote.cues = null; loadRemoteCues();     // the list was reloaded: so are the cues (a show may have been saved)
    } catch (e) {
      if (TL.remote.pid !== pid) return;
      TL.remote.err = e.missing ? T('too_old') : errText(e);
    } finally { TL.remote.busy = false; renderRemote(); }
  }
  // the picked show's cues (what comes first, where a stop can resume)
  async function loadRemoteCues() {
    const pid = onLights(), sid = TL.remote.picked;
    if (!sid) { TL.remote.cues = null; return; }
    if (TL.remote.cues && TL.remote.cues.sid === sid && TL.remote.cues.pid === pid) return;
    try {
      const d = await req('GET', pp(pid, '/' + encodeURIComponent(sid)));
      if (TL.remote.picked !== sid) return;
      const sh = d && d.show;
      TL.remote.cues = { pid, sid, list: (sh && Array.isArray(sh.cues) ? sh.cues : []).filter(isObj).map((q) => ({ id: String(q.id || ''), name: String(q.name || ''), hold: q.hold === true, at: fin(q.at) ? q.at : 0 })) };
      renderRemote();
    } catch (e) { /* the cue line just says less */ }
  }
  const remoteResume = () => {
    const L = TL.live, pid = onLights(), sid = TL.remote.picked, C = TL.remote.cues;
    if (!L || L.playing || !L.stopped || !L.stopped.cue || L.project !== pid || L.id !== sid) return null;
    const q = C && C.sid === sid ? C.list.find((x) => x.id === L.stopped.cue) : null;
    return { id: L.stopped.cue, name: q ? q.name : L.stopped.cue, at: q ? q.at : null };
  };
  function remoteGo() {
    const L = TL.live, pid = onLights(), sid = TL.remote.picked;
    if (L && L.playing && L.project === pid && L.id === sid) { if (!tcBlocked(L)) lightsCall('go'); return; }
    const rq = remoteResume();
    if (sid) lightsCall('play', { project: pid, show: sid, at: rq ? rq.id : null });
  }
  function renderRemote() {
    if (!R.rRoot || !TL.phone) return;
    const pid = onLights(), RM = TL.remote, L = TL.live && TL.live.project === pid ? TL.live : null, remote = host.remote();
    R.rNote.textContent = T('remote_note');
    R.rErr.hidden = !RM.err && !remote; R.rErr.textContent = remote ? T('remote') : RM.err || '';
    R.rEmpty.hidden = !RM.loaded || RM.shows.length > 0;
    R.rEmpty.textContent = T('remote_none', { project: nameOf(pid) });
    R.rSelLab.hidden = !RM.shows.length;
    R.rSelLab.firstChild.textContent = T('remote_show', { project: nameOf(pid) });
    R.rBtns.hidden = R.rPanel.hidden = !RM.shows.length;
    const sig = JSON.stringify(RM.shows) + RM.picked;
    if (R.rSel.dataset.sig !== sig) {
      R.rSel.dataset.sig = sig;
      R.rSel.replaceChildren(...RM.shows.map((s) => el('option', { value: s.id, selected: s.id === RM.picked, text: s.name })));
    }
    R.rGo.querySelector('.tl-go-text').textContent = T('go');

    R.rBack.querySelector('span').textContent = T('back'); R.rBack.setAttribute('aria-label', T('back_l'));
    R.rStop.querySelector('span').textContent = T('stop'); R.rStop.setAttribute('aria-label', T('stop_l'));
    const can = !remote && !!RM.picked;
    R.rGo.setAttribute('aria-disabled', can ? 'false' : 'true');
    const running = !!(L && L.playing);
    for (const b of [R.rBack, R.rStop]) b.setAttribute('aria-disabled', running && !remote ? 'false' : 'true');
    const picked = RM.shows.find((s) => s.id === RM.picked);
    // stopped, or another show playing: what GO would start with (where it resumes, else the first cue)
    const mine = running && L.id === RM.picked, rq = remoteResume(), C = TL.remote.cues && TL.remote.cues.sid === RM.picked ? TL.remote.cues.list : null;
    // stopped with a cue to resume at: that cue now (as the desktop's "Resume from"), the one after it next
    const ri = rq && C ? C.findIndex((x) => x.id === rq.id) : -1;
    const first = rq ? (ri >= 0 ? C[ri + 1] || null : null) : C && C.length ? C[0] : null;
    const hl = (q) => q.name + (q.hold ? ' · ' + T('cue_hold') : '');
    // (the slot's button already says "Resume from …": here just the cue)
    R.rCueNow.textContent = T('cue_now') + ': ' + (rq && !mine ? rq.name : mine && L.current ? L.current.name : T('cue_none'));
    R.rCueNext.textContent = T('cue_next') + ': ' + (mine ? (L.next ? hl(L.next) : T('cue_none')) : first ? hl(first) : T('cue_none'));
    const stTxt = !running ? T('st_stopped') : L.holding ? T('st_holding', { cue: L.current ? L.current.name : '' }) : L.paused ? T('st_paused')
      : L.fading_to ? T('st_fading', { cue: (L.next && L.next.id === L.fading_to ? L.next.name : L.current ? L.current.name : '') })
      : L.ended ? T('st_ended') : T('st_playing');
    R.rState.textContent = (running ? (L.name || L.id) + ' · ' : '') + (running && L.timecode ? tcState(L.timecode) : stTxt);
    tcSteps([R.rBack], !!(running && L.timecode));
    tcSteps([R.rGo], !!(mine && L.timecode));                       // (GO on another show plays that one)

    R.rState.classList.toggle('is-holding', !!(running && L.holding));
    const rErr = running && L.error ? L.error : '';
    if (R.rErrLine.textContent !== rErr) R.rErrLine.textContent = rErr;
    R.rGo.classList.toggle('is-holding', !!(running && L.holding));
    const rGoL = mine ? T('go_l') : rq && picked ? T('go_l_resume', { show: picked.name, cue: rq.name }) : picked ? T('remote_go_start', { show: picked.name }) : T('go_l');
    R.rGo.setAttribute('aria-label', rGoL);
    R.rHint.textContent = !picked ? '' : !running ? (rq ? T('remote_go_resume', { show: picked.name, cue: rq.name }) : T('remote_go_start', { show: picked.name }))
      : L.id !== picked.id ? T('remote_other', { show: L.name || L.id, picked: picked.name }) : '';
    R.rHint.hidden = !R.rHint.textContent;
    renderStopped();
    renderIgnored();
    renderNight();
    renderRemoteClock(true);
  }
  function renderRemoteClock(force) {
    if (!R.rTime) return;
    const pid = onLights(), L = TL.live && TL.live.project === pid && TL.live.playing ? TL.live : null;
    const rq = L ? null : remoteResume();
    const t = L ? liveT() : rq && rq.at != null ? rq.at : 0;      // stopped: where GO picks up
    if (!force && Math.abs(t - TL.lastShownT) < 0.05) return;
    TL.lastShownT = t;
    const picked = TL.remote.shows.find((s) => s.id === TL.remote.picked);
    const len = L ? L.length : picked ? picked.length : 0;
    R.rTime.replaceChildren(fmtTime(t), el('span', { class: 'tl-r-len', text: len ? ' / ' + fmtTime(len, 0) : '' }));
  }

  // ---------------------------------------------------------------- the host's hooks
  const phoneQuery = window.matchMedia ? window.matchMedia('(max-width: 899px)') : { matches: false, addEventListener() {} };
  function setPhone() {
    const was = TL.phone;
    TL.phone = !!phoneQuery.matches;
    if (was === TL.phone || !host) return;
    if (TL.phone) { TL.cancelDrag && TL.cancelDrag(); loadRemote(); }
    else if (TL.visible) { loadAll(); ensureFrames(); }
    render();
  }
  let lastOn = null, lastFx = '';
  if (window.Tips) window.Tips.add('timeline', STR);      // (hover help)
  window.Timeline = {
    init(h) {
      host = h;
      if (!$('view-timeline')) return;
      TL.gridKey = ['off', '0.5', '1', '5'].includes(host.store.get('tlSnap')) ? host.store.get('tlSnap') : '1';
      TL.edges = host.store.get('tlEdges') !== '0';
      TL.phone = !!phoneQuery.matches;
      TL.pid = openId();
      build();
      // the hidden hints the clips and cues point to for their keys
      R.view.append(el('p', { class: 'sr-only', id: 'tlClipKeys' }), el('p', { class: 'sr-only', id: 'tlCueKeys' }));
      render();
      document.addEventListener('keydown', onKey);
      document.addEventListener('visibilitychange', () => { if (!document.hidden && TL.visible) { ensureFrames(); if (TL.phone) loadRemote(); } });
      if (phoneQuery.addEventListener) phoneQuery.addEventListener('change', setPhone);
      else if (phoneQuery.addListener) phoneQuery.addListener(setPhone);
      window.addEventListener('resize', () => { if (TL.visible && !TL.phone && D() && TL.pps <= minPps() * 1.02) { TL.fitted = false; renderTimeline(); } });
    },
    onState() {
      if (!host || !R.view) return;
      renderRecs();                                    // (it says what plays; on a phone nothing else shows it after the page is loaded)
      const S = S_();
      if (S && S.show !== undefined && (!TL.liveSeen || performance.now() - TL.liveAt > 3000)) {
        const L = normLive(S.show);
        unknownShow(L);
        if (JSON.stringify(L) !== JSON.stringify(TL.live)) { TL.live = L; TL.liveAt = performance.now(); if (TL.visible) { renderTransport(); renderWhere(); renderStopped(); if (TL.phone) renderRemote(); } }
      }
      if (TL.visible) renderNight();
      const on = onLights();
      if (on !== lastOn) {
        lastOn = on;
        if (!isOn() && TL.target === 'lights') TL.target = 'preview';
        if (TL.wantLights && isOn()) { TL.wantLights = false; TL.target = 'lights'; if (R.tgtLights && TL.visible && !TL.phone) setTimeout(() => { setTarget('lights'); R.tgtLights.focus(); }, 0); }
        if (TL.visible) { if (TL.phone) loadRemote(); else { renderTransport(); renderWhere(); renderPreviewNote(); } }
      }
      // the Library changed (an effect made or deleted): the effects a clip can use
      const fxSig = S ? JSON.stringify((S.fx || []).map((f) => [f.id, f.name])) : '';
      if (fxSig !== lastFx) { const first = !lastFx; lastFx = fxSig; if (!first && TL.visible && isOn() && !TL.list.busy) loadList(); }
      openChanged();
      revsChanged();
      // the projection setup was saved (Setup › Projection, here or elsewhere): the scenes the projection track uses
      if (TL.visible && !TL.phone && !host.remote() && TL.proj.pid === TL.pid && projRev() !== TL.proj.stateRev && !TL.proj.missing) loadProjection();
    },
    supply(text) {                                      // from Outputs (app.js passes it on): '' when nothing waits
      for (const n of [R.supply, R.rSupply]) if (n) { n.hidden = !text || !(n === R.rSupply || isOn()); if (n.textContent !== text) n.textContent = text; }
    },
    // /ws {"type": "projection_doc", "pid", "rev"}: the projection setup was saved; its scenes may have changed
    onProjectionDoc(m) {
      if (!host || !isObj(m) || String(m.pid || '') !== String(TL.pid || '')) return;
      if (fin(m.rev) && m.rev === TL.proj.docRev) return;
      if (fin(m.rev)) TL.proj.docRev = m.rev;
      if (TL.visible && !TL.phone && !host.remote() && !TL.proj.missing) loadProjection();
    },
    onLive(m) {
      if (!host || !R.view || !isObj(m)) return;
      renderRecs();
      try { if (Object.prototype.hasOwnProperty.call(m, 'show')) unknownShow(normLive(m.show)); } catch (e) { console.error(e); }
      try {
        if (Object.prototype.hasOwnProperty.call(m, 'show')) {
          const L = normLive(m.show);
          const prev = TL.live;
          TL.live = L; TL.liveAt = performance.now(); TL.liveSeen = true;
          // the first time this project's show is seen playing: drive the lights
          if (!TL.targetAuto && L && L.playing && L.project === TL.pid && isOn()) { TL.targetAuto = true; TL.target = 'lights'; }
          if (TL.visible) {
            const key = (x) => (x ? [x.project, x.id, x.playing, x.paused, x.holding, x.ended, x.fading_to, x.current && x.current.id, x.next && x.next.id, !!x.stopped, x.stopped && x.stopped.what, x.stopped && x.stopped.cue, x.stopped && x.stopped.at, x.ignored && x.ignored.at, x.error, x.timecode && x.timecode.state].join('|') : '');
            if (key(prev) !== key(L)) {
              if (TL.phone) renderRemote(); else { renderTransport(); renderWhere(); renderStopped(); renderShows(); renderInspector(); renderIgnored(); }
              if (L && L.stopped && !(prev && prev.stopped) && L.project === onLights()) say(stoppedText(L));
              // deleted somewhere else: the list follows
              if (L && L.stopped && /^deleted the show$/i.test(L.stopped.what) && !(prev && prev.stopped && prev.stopped.at === L.stopped.at)) {
                if (TL.phone) loadRemote(); else if (L.project === TL.pid && !TL.list.busy) loadList();
              }
            }
          }
        }
        const rev = m.outputs && m.outputs.layout_rev;
        if (rev != null && isOn() && rev !== TL.layoutRev) {
          const was = TL.layoutRev; TL.layoutRev = rev;
          if (was != null && TL.visible && !TL.phone && TL.layout) loadLayout();
        } else if (TL.visible && !TL.phone && TL.layout && TL.pid && !isOn()) watchOther();
        if (m.heads) TL.heads = m.heads;                 // (where the programmer or a look aims them: only beside the lights' picture)
        if (TL.view && !TL.phone) {
          showHeads();
          const dark = lightsMode() && window.OffLimits ? window.OffLimits.dark() : null;      // (heads that would light an area that is off limits)
          if (TL.darkIn !== dark || TL.darkView !== TL.view) { TL.darkIn = dark; TL.darkView = TL.view; TL.view.setDark(dark); }
        }
        if (TL.visible && !TL.phone && lightsMode() && TL.view && Array.isArray(m.strips) && m.strips.length) TL.view.setFrame(m.strips);
      } catch (e) { console.error(e); }
    },
    openChanged() { if (host && R.view) openChanged(); },
    // the assistant's "Show": that show (asks about unsaved changes, as a click in the list does)
    show(id) {
      if (!host || !R.view) return;
      if (TL.visible && TL.list.loaded && TL.list.shows.some((s) => s.id === id)) { pickShow(id); return; }
      TL.want = id;
      if (TL.visible && !TL.list.busy) loadList();
    },
    shown: () => TL.showId,
    setVisible(v) {
      if (!host || !R.view) return;
      const was = TL.visible;
      TL.visible = !!v;
      if (TL.visible) {
        setPhone();
        openChanged();
        if (TL.phone) loadRemote();
        else {
          if (!was) { loadAll(); if (TL.showId && !TL.dirty && !TL.show.loading) loadShow(TL.showId); }
          if (TL.view) requestAnimationFrame(() => { if (TL.view) TL.view.resize(); });
          ensureFrames();
        }
        render();
        startLoop();
      } else {
        TL.cancelDrag && TL.cancelDrag();
        closeMenu();
        clearTimeout(TL.frame.timer); TL.frame.timer = 0;
        if (TL.raf) { cancelAnimationFrame(TL.raf); TL.raf = 0; }
        stopPreview();
        hidePop();
      }
    },
    setLang() {
      if (!R.view) return;
      for (const n of [R.showList, R.fxList, R.srcList, R.insp, R.rSel]) if (n) n.dataset.sig = '';
      closeMenu();
      if (TL.view && TL.view.setStrings) TL.view.setStrings(host.v3Strings());
      TL.ann = '';
      render();
    },
    isDirty: () => !!(TL.draft && TL.dirty),
    dirtyNames: () => (TL.draft && TL.dirty ? [T('dirty_name', { name: String(TL.draft.name || '').trim() || (TL.saved && TL.saved.name) || '' })] : []),
    save: () => saveShow(true),
    saveError: () => TL.saveErr || null,
    discard() { if (TL.dirty) discard(); },
    visible: () => TL.visible,
  };
})();
