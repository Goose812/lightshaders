/* Lightshaders – the Inputs tab (phase 4): everything that drives the lights besides the effect itself.

   Sections (routes #inputs, #inputs/midi, #inputs/people, #inputs/music):
     - Controls: the OPEN project's named faders and buttons (controls.json), edited as a local draft and
       saved explicitly (PUT /api/projects/{id}/controls). Learn binds one to the next MIDI message or
       on-screen fader/pad (POST/DELETE /api/controls/learn). Beside it the on-screen controller: 8 faders and
       8 pads (POST /api/controls/screen), usable with a mouse, a finger or the keyboard.
     - MIDI devices: GET/PUT /api/midi (on/off per device, remembered per computer), an activity light per
       device (a calm fade) and the last messages.
     - People: the sensor's last report (GET /api/people/sensor), and the open project's camera pose on a small
       floor plan (Mapping's plan view) with a form, saved explicitly (PUT /api/projects/{id}/sensors).
     - Music: the microphone level, tempo and source (read-only, from the live feed and the state).
   Live values come in the WebSocket's "live" message (its "controls" key, docs: the phase 4 contract) and
   belong to the project ON THE LIGHTS; the page says so when another project is open.

   Inputs.init(host) once, host = { lang(), toast(msg, isError), announce(msg), state() -> S, store, remote(),
     ask(opts) -> Promise (Projects' dialog), openId() -> the open project, nameOf(id), go(view, sub) }
   Then Inputs.onState(), Inputs.onLive(msg), Inputs.setVisible(bool, sub), Inputs.setLang(), Inputs.openChanged().
   The unsaved guard: Inputs.isDirty(), save() -> Promise<bool>, discard(), dirtyNames() -> [section names]. */
(function () {
  'use strict';

  const STR = {
    en: {
      title: 'Inputs', sections: 'Inputs sections', sec_controls: 'Controls', sec_midi: 'MIDI', sec_people: 'People', sec_music: 'Music',
      loading: 'Loading…', retry: 'Try again', load_err: 'Couldn’t load this: {msg}', offline: 'Lightshaders can’t be reached right now.',
      too_old: 'This Lightshaders server doesn’t know about inputs yet: restart it after updating.',
      remote: 'Inputs can only be set up from the same network as Lightshaders. The music level is below.',
      not_on: 'Live values and actions belong to the project on the lights: {on}. You are editing the controls of {open}; they work once it runs on the lights.',
      not_on_people: 'People are placed in the project on the lights: {on}. You are setting where the camera stands in {open}; it is used once that project runs on the lights.',
      not_on_short: 'Live values: {on} (on the lights)',
      // controls
      intro_controls: 'Controls are this project’s named faders and buttons. Effects use them with the Control node, and a control can also set the brightness, play or choose an effect, set a layer’s level, turn Calm on and off, flash a colour, or step a show or a cue list. Bind each one to a MIDI fader or pad, the on-screen controller, an OSC address, a DMX channel or a hand in front of a camera.',
      list_title: 'This project’s controls', none: 'No controls yet. Make one, then press Learn and move a fader. For cue lists: Set up this controller, by its picture below.',
      new_control: 'New control', control_n: 'Control {n}', name: 'Name', name_of: 'Name of {name}',
      kind_of: 'Kind of {name}', fader: 'Fader', button: 'Button',
      delete_of: 'Delete {name}', del_title: 'Delete the control {name}?', del_title0: 'Delete this control?',
      del_text: 'Effects that use it get its default value instead. Nothing is saved until you press Save controls.', del_go: 'Delete',
      bind_none: 'Not bound yet', bind_midi: 'MIDI: {dev} · {ch} · {what}', any_dev: 'any device', ch_n: 'channel {n}', any_ch: 'any channel',
      cc_n: 'CC {n}', note_n: 'note {n}', bind_fader: 'On-screen fader {n}', bind_pad: 'On-screen pad {n}',
      bind_fader_l: 'on-screen fader {n}', bind_pad_l: 'on-screen pad {n}',
      learn: 'Learn', learn_of: 'Learn {name}: then move a fader or hit a pad', cancel: 'Cancel', cancel_learn_of: 'Stop learning {name}',
      unbind: 'Unbind', unbind_of: 'Unbind {name}',
      listening: 'Listening: move a fader or hit a pad on a MIDI device that is on or on the on-screen controller, or send OSC or DMX to an input that is on. It stops by itself after 30 s. For a hand in front of a camera, use Hand… › Learn from the hand.',
      learned: 'Bound {name} to {bind}.', learn_stopped: 'Learn stopped: nothing was moved within 30 s.',
      learn_save_title: 'Save your control changes first?', learn_save_text: 'Learn binds a control that is saved, so the changes you made to the controls are saved first.', learn_save_go: 'Save and learn',
      learn_failed: 'Couldn’t bind {name}: {msg}',
      unbind_save_title: 'Save your control changes first?', unbind_save_text: 'Unbind saves at once, like Learn, so the changes you made to the controls are saved too.', unbind_save_go: 'Save and unbind',
      unbound: 'Unbound {name}.', blocked: 'Night is on: {name} didn’t change the lights.', blocked_now: 'Just now: {name} didn’t change them.',
      night_block: 'Night is on: controls can’t change the lights until morning.', night_light: 'Light up for an hour', night_off: 'Turn Night off for {name}', night_is_off: 'Night is off for {name}',
      learn_err: 'Couldn’t start Learn: {msg}',
      action_of: 'What {name} does', act_none: 'Only used in effects', act_brightness: 'Sets the brightness', act_play: 'Plays an effect', act_calm: 'Turns Calm on and off',
      act_show_go: 'Steps the show on (GO)', act_show_back: 'Steps the show back', act_show_stop: 'Stops the show',
      og_yours: 'Your effects', og_builtin: 'Built in',
      play_fx_of: 'Effect that {name} plays', pick_fx: 'Pick an effect…', fx_missing: 'Missing: {id}',
      act_note: 'Actions work while the project is on the lights. While Night is on they don’t change the lights until morning, unless you light up for an hour. The show actions only act while a show of this project plays.',
      value_of: '{name}: {v} %',
      save: 'Save controls', discard: 'Discard changes', unsaved: 'Unsaved changes', saved: 'All changes saved', saving: 'Saving…',
      nothing_save: 'Nothing to save yet', saved_toast: 'Controls saved.', discarded: 'Changes discarded.',
      discard_title: 'Discard the control changes?', discard_text: 'Every control goes back to how it was saved.', discard_go: 'Discard',
      save_err: 'Not saved: {msg}', fix_first: 'Fix the marked fields first.', server_said: '{msg}',
      name_needed: 'A control needs a name.', name_taken: 'Another control is called that.', name_long: 'At most 60 characters.',
      max_controls: 'A project has at most 64 controls.', fx_needed: 'Pick the effect it plays.',
      midi_on_0: 'No MIDI device is on.', midi_on_1: '1 MIDI device is on.', midi_on_n: '{n} MIDI devices are on.', midi_link: 'MIDI devices',
      // controllers: pictures of the MIDI devices that are on (midi_profiles.py)
      pics_title: 'Controllers',
      pics_intro: 'The MIDI devices that are on. Devices with a known profile are drawn with their controls; each control shows the name of the control bound to it and lights up while it moves. Select one to bind it, and on a pad with lights to set its colours. A device without a profile lists the messages it has sent.',
      pics_none: 'No MIDI device is on.', pic_loading: 'Loading the picture…', pic_err: 'Couldn’t load the picture: {msg}',
      unconfirmed: 'Unconfirmed', sources: 'Sources: {list}', src_pages: 'pages {p}', on_ports: 'Ports: {list}',
      pic_label: 'Picture of {name}. Arrow keys move between its controls; Enter or Space selects one.',
      ctl_bound: 'bound to {names}', ctl_free: 'not bound', ctl_nonum: 'its MIDI number isn’t known', ctl_nomsg: 'sends no MIDI message', ctl_away: 'its port is off',
      port_off: 'The faint controls come in on {port}: turn on “{dev}” under MIDI devices to use them.',
      port_missing: 'The faint controls come in on {port}, which this computer doesn’t list.',
      sel_none: 'Select a control in the picture to bind it.', sel_seen: 'Select a message to bind it.', panel_label: 'The selected control',
      sel_msg: '{what} · {ch}',
      no_msg: 'It sends no MIDI message of its own (it acts on the device itself, or is only a light).',
      num_unknown: 'Its MIDI number isn’t in the maker’s documents for this preset. Move it: its message appears under Other messages, where it can be bound.',
      ctl_unverified: 'This number isn’t confirmed by the maker’s documents.',
      bound_to_l: 'Bound to', bind_of: 'Control bound to {label}', opt_none: 'Not bound', opt_new: 'New control “{name}”',
      also_bound: 'Also bound here: {names}.', pic_new: 'New control {name}, bound to {what}.',
      pad_on: 'Colour when on', pad_off: 'Colour when off', shows_as: 'shows as', pad_default: 'Default colours',
      pad_on_of: 'Pad colour of {name} when on', pad_off_of: 'Pad colour of {name} when off', shows_of: 'The pad shows {hex}',
      padc_hint: 'The pad shows its nearest steady colour. Without colours of its own: lime when on, dark when off.',
      pad_bind_first: 'Bind a button here to set its pad colours.', pad_button_only: 'Pad colours belong to buttons; the control bound here is a fader.',
      pad_out_off: 'The pad colours are sent to the pads while the output “{name}” is on under', pad_out_link: 'Outputs › MIDI',
      pad_row: 'Pad on {dev}:',
      other_title: 'Other messages', other_intro: 'Messages from this device that the profile doesn’t list (a changed preset, or a number the documents don’t give).',
      seen_intro: 'Lightshaders has no profile for this model: these are the messages it has sent. Move a control on the device to add it.',
      seen_none: 'Nothing received from it yet: move a fader or hit a pad.',
      // on-screen controller
      screen: 'On-screen controller',
      screen_intro: 'Eight faders and eight pads. They drive the controls bound to them in the project on the lights, and Learn listens to them too.',
      faders: 'Faders', pads: 'Pads', fader_n: 'On-screen fader {n}', pad_n: 'On-screen pad {n}',
      pad_hint: 'Hold a pad down with the mouse, a finger, or Space or Enter.', pad_hint_touch: 'Hold a pad down with a finger.', screen_err: 'The on-screen controller needs a newer Lightshaders server.',
      // MIDI
      intro_midi: 'MIDI controllers plugged into this computer. A device is only used while it is on here; this computer remembers the choice.',
      midi_unsupported: 'MIDI devices work when Lightshaders runs on Windows; this computer’s system isn’t supported yet. The on-screen controller works everywhere.',
      midi_none: 'No MIDI devices found. Plug one in: it shows up here within a few seconds.',
      devices: 'Devices', use_dev: 'Use {name}', dev_plugged: '{name} is connected.', dev_unplugged: '{name} was unplugged.', dev_gone: '{name} is gone from the list.', dev_error: 'It reports: {msg}', dev_online: 'Connected', dev_offline: 'Not connected', on: 'On', off: 'Off',
      backend_fake: 'Test devices: this server uses simulated MIDI devices.',
      recent: 'Last messages', recent_none: 'Nothing received yet from the devices that are on.',
      col_time: 'Time', col_dev: 'Device', col_ch: 'Channel', col_msg: 'Message', col_val: 'Value',
      midi_err: 'Couldn’t change the MIDI devices: {msg}',
      // people
      intro_people: 'A Kinect or a Shelly presence sensor sends where people stand, and the Person node uses them. Here you say where the Kinect stands in this room and where it looks. The Shelly sensor’s position is set in the project’s sensor data.',
      sensor: 'The sensor', sensor_none: 'No sensor has reported yet.', sensor_age: 'Last report {ago}.',
      s_now: 'just now', s_sec: '{n} s ago', s_min: '{n} min ago', s_h: '{n} h ago',
      sensor_stale: 'The sender seems to have stopped.', people_0: 'Nobody seen.', people_1: '1 person seen.', people_n: '{n} people seen.',
      people_0_last: 'Nobody at the last report.', people_1_last: '1 person at the last report.', people_n_last: '{n} people at the last report.',
      sensor_where: 'Reports go to the project on the lights ({on}) and are placed with the sensor’s position in it.',
      download: 'Download the sender (kinect_sender.py)', download_hint: 'Run it on the PC the Kinect is plugged into: it already has this server’s address.',
      pose: 'Where the camera stands', pos_x: 'x (m)', pos_y: 'y (m)', looks: 'Where it looks', look_at: 'At a point', look_yaw: 'In a direction',
      look_x: 'Looks at x (m)', look_y: 'Looks at y (m)', yaw: 'Direction (degrees: 0 = along x, 90 = along y)',
      mirror: 'Mirrored (people move the wrong way sideways)',
      pose_save: 'Save the pose', pose_saved: 'Pose saved.', pose_default: 'This is the default position: Lightshaders places people with it until you save one.', pose_discard_title: 'Discard the pose changes?', pose_discard_text: 'The camera goes back to where it was saved.',
      pose_not_saved: 'Not saved yet', pose_discard_default: 'The camera goes back to the default position.',
      bad_num: 'Give a number of metres from −100 to 100, like 2.5.', bad_yaw: 'Give degrees from −360 to 360.',
      same_point: 'The point it looks at must not be where it stands.',
      plan: 'Floor plan', plan_label: 'Floor plan of {name}: the room’s tubes faintly, the camera and what it sees, and the people. Drag the camera or the point it looks at.',
      plan_empty: 'No tubes are placed in this room yet; the plan shows the camera on its own.',
      dots_other: 'People show on the plan while this project is on the lights.', cam: 'Kinect', looks_here: 'looks here',
      // music
      intro_music: 'What the room’s microphone hears right now. Sound nodes with Listen set to mic use it, and so do effects with React to sound on when you play them. The beat in Music sync doesn’t come from here: it is calculated from the song’s tempo. Nothing here changes anything.',
      level: 'Microphone level', level_v: '{n} %', tempo: 'Tempo', bpm: '{n} BPM', bpm_none: 'No steady beat yet', source: 'Source',
      src_song: 'The room’s microphone. Music sync is playing {song}, with the beat from the song’s tempo.', src_listening: 'The room’s microphone. Music sync is on and waiting for a song.', src_mic: 'The room’s microphone (Music sync is off).',
      intro_far: 'What the microphone hears right now. It is chosen from the same network as Lightshaders, and until one is chosen the level stays empty.',
      intro_mic: 'What the microphone chosen here hears right now. Effects made with sound nodes follow it, like Bass Tide in the Demo room, and so do effects with React to sound on when you play them. The sound isn’t recorded or sent anywhere: only its level and tempo are used.',
      mic: 'Microphone', mic_none: 'None', mic_gone: '{name} (not connected)', mic_first: 'No microphone is chosen, so nothing is heard.', mic_empty: 'The computer that runs Lightshaders has no microphone. Connect one to it, and it shows up here.',
      mic_err: 'Couldn’t change the microphone: {msg}', mic_list_err: 'Couldn’t read the list of microphones: {msg}',
      dirty_controls: 'Controls', dirty_pose: 'People (the camera pose)',
    },
    sv: {
      title: 'Ingångar', sections: 'Delar av Ingångar', sec_controls: 'Kontroller', sec_midi: 'MIDI', sec_people: 'Personer', sec_music: 'Musik',
      loading: 'Laddar…', retry: 'Försök igen', load_err: 'Kunde inte ladda: {msg}', offline: 'Lightshaders går inte att nå just nu.',
      too_old: 'Den här Lightshaders-servern känner inte till ingångar än: starta om den efter uppdateringen.',
      remote: 'Ingångar kan bara ställas in från samma nätverk som Lightshaders. Musiknivån finns nedan.',
      not_on: 'Livevärden och åtgärder hör till projektet på lamporna: {on}. Du ändrar kontrollerna i {open}; de fungerar när det körs på lamporna.',
      not_on_people: 'Folk placeras i projektet på lamporna: {on}. Du ställer in var kameran står i {open}; den används när det projektet körs på lamporna.',
      not_on_short: 'Livevärden: {on} (på lamporna)',
      intro_controls: 'Kontroller är projektets namngivna reglage och knappar. Effekter använder dem med noden Control, och en kontroll kan också ställa ljusstyrkan, spela eller välja en effekt, ställa ett lagers nivå, slå av och på Lugnt, blixtra en färg eller stega en show eller en cuelista. Koppla var och en till ett MIDI-reglage eller en pad, kontrollpanelen på skärmen, en OSC-adress, en DMX-kanal eller en hand framför en kamera.',
      list_title: 'Projektets kontroller', none: 'Inga kontroller än. Gör en, tryck sedan på Lär in och rör ett reglage. För cuelistor: Ställ in kontrollern, vid dess bild nedanför.',
      new_control: 'Ny kontroll', control_n: 'Kontroll {n}', name: 'Namn', name_of: 'Namn på {name}',
      kind_of: 'Typ för {name}', fader: 'Reglage', button: 'Knapp',
      delete_of: 'Ta bort {name}', del_title: 'Ta bort kontrollen {name}?', del_title0: 'Ta bort den här kontrollen?',
      del_text: 'Effekter som använder den får dess standardvärde i stället. Inget sparas förrän du trycker på Spara kontrollerna.', del_go: 'Ta bort',
      bind_none: 'Inte kopplad än', bind_midi: 'MIDI: {dev} · {ch} · {what}', any_dev: 'valfri enhet', ch_n: 'kanal {n}', any_ch: 'valfri kanal',
      cc_n: 'CC {n}', note_n: 'ton {n}', bind_fader: 'Skärmreglage {n}', bind_pad: 'Skärmpad {n}',
      bind_fader_l: 'skärmreglage {n}', bind_pad_l: 'skärmpad {n}',
      learn: 'Lär in', learn_of: 'Lär in {name}: rör sedan ett reglage eller tryck på en pad', cancel: 'Avbryt', cancel_learn_of: 'Sluta lära in {name}',
      unbind: 'Koppla loss', unbind_of: 'Koppla loss {name}',
      listening: 'Lyssnar: rör ett reglage eller tryck på en pad på en MIDI-enhet som är på eller på kontrollpanelen på skärmen, eller skicka OSC eller DMX till en ingång som är på. Det slutar av sig självt efter 30 s. För en hand framför en kamera: Hand… › Lär in från handen.',
      learned: 'Kopplade {name} till {bind}.', learn_stopped: 'Inlärningen slutade: inget rördes inom 30 s.',
      learn_save_title: 'Spara ändringarna i kontrollerna först?', learn_save_text: 'Lär in kopplar en sparad kontroll, så ändringarna du gjort i kontrollerna sparas först.', learn_save_go: 'Spara och lär in',
      learn_failed: 'Kunde inte koppla {name}: {msg}',
      unbind_save_title: 'Spara ändringarna i kontrollerna först?', unbind_save_text: 'Koppla loss sparar direkt, som Lär in, så ändringarna du gjort i kontrollerna sparas också.', unbind_save_go: 'Spara och koppla loss',
      unbound: 'Kopplade loss {name}.', blocked: 'Natten är på: {name} ändrade inte lamporna.', blocked_now: 'Nyss: {name} ändrade dem inte.',
      night_block: 'Natten är på: kontrollerna kan inte ändra lamporna förrän på morgonen.', night_light: 'Tänd en timme', night_off: 'Stäng av Natt för {name}', night_is_off: 'Natt är av för {name}',
      learn_err: 'Kunde inte börja lära in: {msg}',
      action_of: 'Vad {name} gör', act_none: 'Används bara i effekter', act_brightness: 'Ställer ljusstyrkan', act_play: 'Spelar en effekt', act_calm: 'Slår av och på Lugnt',
      act_show_go: 'Stegar showen framåt (GO)', act_show_back: 'Stegar showen bakåt', act_show_stop: 'Stoppar showen',
      og_yours: 'Dina effekter', og_builtin: 'Inbyggda',
      play_fx_of: 'Effekt som {name} spelar', pick_fx: 'Välj en effekt…', fx_missing: 'Saknas: {id}',
      act_note: 'Åtgärder fungerar medan projektet är på lamporna. Medan natten är på ändrar de inte lamporna förrän på morgonen, om du inte tänder en timme. Showåtgärderna gör bara något medan en show i projektet spelas.',
      value_of: '{name}: {v} %',
      save: 'Spara kontrollerna', discard: 'Släng ändringarna', unsaved: 'Osparade ändringar', saved: 'Allt är sparat', saving: 'Sparar…',
      nothing_save: 'Inget att spara än', saved_toast: 'Kontrollerna är sparade.', discarded: 'Ändringarna slängdes.',
      discard_title: 'Slänga ändringarna i kontrollerna?', discard_text: 'Alla kontroller går tillbaka till hur de sparades.', discard_go: 'Släng',
      save_err: 'Inte sparat: {msg}', fix_first: 'Rätta de markerade fälten först.', server_said: '{msg}',
      name_needed: 'En kontroll behöver ett namn.', name_taken: 'En annan kontroll heter så.', name_long: 'Högst 60 tecken.',
      max_controls: 'Ett projekt har högst 64 kontroller.', fx_needed: 'Välj effekten den spelar.',
      midi_on_0: 'Ingen MIDI-enhet är på.', midi_on_1: '1 MIDI-enhet är på.', midi_on_n: '{n} MIDI-enheter är på.', midi_link: 'MIDI-enheter',
      pics_title: 'Kontrollerenheter',
      pics_intro: 'MIDI-enheterna som är på. Enheter med en känd profil ritas med sina kontroller; varje kontroll visar namnet på kontrollen som är kopplad till den och lyser upp medan den rörs. Välj en för att koppla den, och på en pad med lampor för att ställa in dess färger. En enhet utan profil listar meddelandena den har skickat.',
      pics_none: 'Ingen MIDI-enhet är på.', pic_loading: 'Laddar bilden…', pic_err: 'Kunde inte ladda bilden: {msg}',
      unconfirmed: 'Obekräftad', sources: 'Källor: {list}', src_pages: 'sidor {p}', on_ports: 'Portar: {list}',
      pic_label: 'Bild av {name}. Piltangenterna flyttar mellan kontrollerna; Enter eller mellanslag väljer en.',
      ctl_bound: 'kopplad till {names}', ctl_free: 'inte kopplad', ctl_nonum: 'dess MIDI-nummer är okänt', ctl_nomsg: 'skickar inget MIDI-meddelande', ctl_away: 'dess port är av',
      port_off: 'De svaga kontrollerna kommer in på {port}: slå på ”{dev}” under MIDI-enheter för att använda dem.',
      port_missing: 'De svaga kontrollerna kommer in på {port}, som den här datorn inte listar.',
      sel_none: 'Välj en kontroll i bilden för att koppla den.', sel_seen: 'Välj ett meddelande för att koppla det.', panel_label: 'Den valda kontrollen',
      sel_msg: '{what} · {ch}',
      no_msg: 'Den skickar inget eget MIDI-meddelande (den verkar på enheten själv, eller är bara en lampa).',
      num_unknown: 'Dess MIDI-nummer finns inte i tillverkarens dokument för den här förinställningen. Rör den: meddelandet syns under Andra meddelanden, där det kan kopplas.',
      ctl_unverified: 'Det här numret är inte bekräftat av tillverkarens dokument.',
      bound_to_l: 'Kopplad till', bind_of: 'Kontroll kopplad till {label}', opt_none: 'Inte kopplad', opt_new: 'Ny kontroll ”{name}”',
      also_bound: 'Också kopplade hit: {names}.', pic_new: 'Ny kontroll {name}, kopplad till {what}.',
      pad_on: 'Färg när på', pad_off: 'Färg när av', shows_as: 'visas som', pad_default: 'Standardfärger',
      pad_on_of: 'Padfärg för {name} när på', pad_off_of: 'Padfärg för {name} när av', shows_of: 'Padden visar {hex}',
      padc_hint: 'Padden visar sin närmaste fasta färg. Utan egna färger: lime när på, mörk när av.',
      pad_bind_first: 'Koppla en knapp hit för att ställa in dess padfärger.', pad_button_only: 'Padfärger hör till knappar; kontrollen som är kopplad hit är ett reglage.',
      pad_out_off: 'Padfärgerna skickas medan utgången ”{name}” är på under', pad_out_link: 'Utgångar › MIDI',
      pad_row: 'Pad på {dev}:',
      other_title: 'Andra meddelanden', other_intro: 'Meddelanden från enheten som profilen inte listar (en ändrad förinställning, eller ett nummer dokumenten inte anger).',
      seen_intro: 'Lightshaders har ingen profil för den här modellen: det här är meddelandena den har skickat. Rör en kontroll på enheten för att lägga till den.',
      seen_none: 'Inget mottaget från den än: rör ett reglage eller tryck på en pad.',
      screen: 'Kontrollpanel på skärmen',
      screen_intro: 'Åtta reglage och åtta paddar. De styr kontrollerna som är kopplade till dem i projektet på lamporna, och Lär in lyssnar på dem också.',
      faders: 'Reglage', pads: 'Paddar', fader_n: 'Skärmreglage {n}', pad_n: 'Skärmpad {n}',
      pad_hint: 'Håll inne en pad med musen, ett finger eller mellanslag eller Enter.', pad_hint_touch: 'Håll inne en pad med ett finger.', screen_err: 'Kontrollpanelen behöver en nyare Lightshaders-server.',
      intro_midi: 'MIDI-kontroller som är inkopplade i den här datorn. En enhet används bara medan den är på här; datorn kommer ihåg valet.',
      midi_unsupported: 'MIDI-enheter fungerar när Lightshaders körs på Windows; den här datorns system stöds inte än. Kontrollpanelen på skärmen fungerar överallt.',
      midi_none: 'Inga MIDI-enheter hittades. Koppla in en: den syns här inom några sekunder.',
      devices: 'Enheter', use_dev: 'Använd {name}', dev_plugged: '{name} är ansluten.', dev_unplugged: '{name} kopplades ur.', dev_gone: '{name} finns inte längre i listan.', dev_error: 'Det rapporterar: {msg}', dev_online: 'Ansluten', dev_offline: 'Inte ansluten', on: 'På', off: 'Av',
      backend_fake: 'Testenheter: servern använder låtsade MIDI-enheter.',
      recent: 'Senaste meddelandena', recent_none: 'Inget mottaget än från enheterna som är på.',
      col_time: 'Tid', col_dev: 'Enhet', col_ch: 'Kanal', col_msg: 'Meddelande', col_val: 'Värde',
      midi_err: 'Kunde inte ändra MIDI-enheterna: {msg}',
      intro_people: 'En Kinect eller en närvarosensor från Shelly skickar var folk står, och noden Person använder dem. Här anger du var Kinecten står i rummet och vart den tittar. Shellysensorns position ställs in i projektets sensordata.',
      sensor: 'Sensorn', sensor_none: 'Ingen sensor har rapporterat än.', sensor_age: 'Senaste rapporten {ago}.',
      s_now: 'nyss', s_sec: 'för {n} s sedan', s_min: 'för {n} min sedan', s_h: 'för {n} tim sedan',
      sensor_stale: 'Sändaren verkar ha slutat.', people_0: 'Ingen syns.', people_1: '1 person syns.', people_n: '{n} personer syns.',
      people_0_last: 'Ingen vid senaste rapporten.', people_1_last: '1 person vid senaste rapporten.', people_n_last: '{n} personer vid senaste rapporten.',
      sensor_where: 'Rapporterna går till projektet på lamporna ({on}) och placeras med sensorns position i det.',
      download: 'Ladda ner sändaren (kinect_sender.py)', download_hint: 'Kör den på datorn som Kinecten är inkopplad i: den har redan den här serverns adress.',
      pose: 'Var kameran står', pos_x: 'x (m)', pos_y: 'y (m)', looks: 'Vart den tittar', look_at: 'Mot en punkt', look_yaw: 'I en riktning',
      look_x: 'Tittar mot x (m)', look_y: 'Tittar mot y (m)', yaw: 'Riktning (grader: 0 = längs x, 90 = längs y)',
      mirror: 'Spegelvänd (folk rör sig åt fel håll i sidled)',
      pose_save: 'Spara positionen', pose_saved: 'Positionen är sparad.', pose_default: 'Det här är standardpositionen: Lightshaders placerar folk med den tills du sparar en.', pose_discard_title: 'Slänga ändringarna i positionen?', pose_discard_text: 'Kameran går tillbaka dit den sparades.',
      pose_not_saved: 'Inte sparad än', pose_discard_default: 'Kameran går tillbaka till standardpositionen.',
      bad_num: 'Ange ett antal meter från −100 till 100, t.ex. 2,5.', bad_yaw: 'Ange grader från −360 till 360.',
      same_point: 'Punkten den tittar mot får inte vara där den står.',
      plan: 'Planritning', plan_label: 'Planritning av {name}: rummets rör svagt, kameran och vad den ser, och personerna. Dra kameran eller punkten den tittar mot.',
      plan_empty: 'Inga rör är placerade i rummet än; planen visar bara kameran.',
      dots_other: 'Personer visas på planen medan projektet är på lamporna.', cam: 'Kinect', looks_here: 'tittar hit',
      intro_music: 'Vad rummets mikrofon hör just nu. Det används av ljudnoder där Listen är mic, och av effekter med Reagera på ljud på när du spelar dem. Musiksynkens takt kommer inte härifrån: den räknas fram ur låtens tempo. Inget här ändrar något.',
      level: 'Mikrofonnivå', level_v: '{n} %', tempo: 'Tempo', bpm: '{n} BPM', bpm_none: 'Ingen jämn takt än', source: 'Källa',
      src_song: 'Rummets mikrofon. Musiksynken spelar {song}, med takten från låtens tempo.', src_listening: 'Rummets mikrofon. Musiksynken är på och väntar på en låt.', src_mic: 'Rummets mikrofon (musiksynken är av).',
      intro_far: 'Vad mikrofonen hör just nu. Den väljs från samma nätverk som Lightshaders, och tills en är vald är nivån tom.',
      intro_mic: 'Vad mikrofonen som är vald här hör just nu. Effekter gjorda med ljudnoder följer den, som Bass Tide i Demo room, och det gör även effekter med Reagera på ljud på när du spelar dem. Ljudet spelas inte in och skickas ingenstans: bara nivån och tempot används.',
      mic: 'Mikrofon', mic_none: 'Ingen', mic_gone: '{name} (inte ansluten)', mic_first: 'Ingen mikrofon är vald, så inget hörs.', mic_empty: 'Datorn som kör Lightshaders har ingen mikrofon. Anslut en till den, så syns den här.',
      mic_err: 'Kunde inte byta mikrofon: {msg}', mic_list_err: 'Kunde inte läsa listan över mikrofoner: {msg}',
      dirty_controls: 'Kontroller', dirty_pose: 'Personer (kamerans position)',
    },
  };
  // ---- the flash action (phase 10, Calm per project): a colour over everything while a button is held, Calm off only
  Object.assign(STR.en, {
    act_flash: 'Flashes a colour while held', flash_color_of: 'Flash colour of {name}', flash_level_of: 'Flash level of {name}, in %',
    flash_level: 'Level %', flash_hint: 'While held, the colour covers every light with no fade. It can be saved only where Calm can be off (Settings > Calm: off, or a time window that turns it off; or a show cue that turns it off) and does nothing while Calm is on.',
    flash_calm_on: 'Calm is on in {project} now, so this button does nothing.',
    e_flash_calm: 'Control “{name}”: a flash can be saved only where Calm can be off. Calm is on in {project}: turn it off, or give it a time window that turns it off, in Settings > Calm.',
  });
  Object.assign(STR.sv, {
    act_flash: 'Blixtrar en färg medan den hålls', flash_color_of: 'Blixtfärg för {name}', flash_level_of: 'Blixtnivå för {name}, i %',
    flash_level: 'Nivå %', flash_hint: 'Medan den hålls täcker färgen alla lampor utan toning. Den kan bara sparas där Lugnt kan vara av (Inställningar > Lugnt: av, eller ett tidsfönster som stänger av det; eller en cue i en show som stänger av det) och gör inget medan Lugnt är på.',
    flash_calm_on: 'Lugnt är på i {project} nu, så knappen gör ingenting.',
    e_flash_calm: 'Kontrollen ”{name}”: en blixt kan bara sparas där Lugnt kan vara av. Lugnt är på i {project}: stäng av det, eller ge det ett tidsfönster som stänger av det, under Inställningar > Lugnt.',
  });
  // ---- tap tempo (phase 18, tap.py)
  Object.assign(STR.en, {
    og_tap: 'Tap tempo', act_tap: 'Taps the tempo, once a beat', act_tap_half: 'Halves the tapped tempo', act_tap_double: 'Doubles the tapped tempo',
    act_tap_listen: 'Listens to the microphone again', bpm_tapped: '{n} BPM, tapped',
  });
  Object.assign(STR.sv, {
    og_tap: 'Tap-tempo', act_tap: 'Trycker fram tempot, ett tryck per slag', act_tap_half: 'Halverar tempot', act_tap_double: 'Dubblar tempot',
    act_tap_listen: 'Lyssnar på mikrofonen igen', bpm_tapped: '{n} BPM, från trycken',
  });
  // ---- cue lists (phase 15b, playback.py): a control works place 1 to 8 of the page that is on now
  Object.assign(STR.en, {
    og_show: 'Show', og_lists: 'Cue lists', og_projection: 'Projection',
    act_slot_level: 'Sets how much of a cue list shows', act_slot_go: 'Steps a cue list on (GO)', act_slot_back: 'Steps a cue list back',
    act_slot_stop: 'Stops a cue list', act_slot_flash: 'Shows a cue list while held',
    act_page_next: 'Goes to the next page', act_page_prev: 'Goes to the previous page', act_page_to: 'Goes to a page',
    act_at_place: '{act}, place {n}', act_at_page: '{act}, page {n}',
    place_n: 'Place {n}', place_of: 'Place that {name} works', pick_place: 'Pick a place…', place_needed: 'Pick the place, 1 to 8.',
    page_n: 'Page {n}', page_of: 'Page that {name} goes to', pick_page: 'Pick a page…', page_needed: 'Pick the page, 1 to 16.',
    wait_to: 'Move to {n} % to take over',
    setup_btn: 'Set up this controller', setup_title: 'Set up {name} for cue lists',
    setup_intro: 'Faders set how much of places 1 to 8 shows, a row of eight pads is their GO, and two more buttons change page, as far as the controller has them. Nothing is saved until you press Save controls.',
    setup_have: 'Controls you already have', setup_new: 'New controls',
    setup_row: '{label}: {act}', setup_add: '“{name}” has no action yet and gets this one.',
    setup_replace: '“{name}” has an action already: {act}. Tick to replace it.', setup_off: 'Bound to {names} now. If you tick this, that binding goes.',
    setup_done_1: '1 control is set up like this already.', setup_done_n: '{n} controls are set up like this already.',
    setup_full: 'That would be {n} controls. A project has at most 64: untick some.',
    setup_go: 'Change {n} controls', setup_go_1: 'Change 1 control', setup_none: 'Nothing chosen', setup_made: 'The controls are changed but not saved yet: press Save controls.',
    name_level: 'Place {n} level', name_go: 'Place {n} GO', name_next: 'Next page', name_prev: 'Previous page',
  });
  Object.assign(STR.sv, {
    og_show: 'Show', og_lists: 'Cuelistor', og_projection: 'Projektion',
    act_slot_level: 'Ställer hur mycket av en cuelista som syns', act_slot_go: 'Stegar en cuelista framåt (GO)', act_slot_back: 'Stegar en cuelista bakåt',
    act_slot_stop: 'Stoppar en cuelista', act_slot_flash: 'Visar en cuelista medan den hålls',
    act_page_next: 'Går till nästa sida', act_page_prev: 'Går till föregående sida', act_page_to: 'Går till en viss sida',
    act_at_place: '{act}, plats {n}', act_at_page: '{act}, sida {n}',
    place_n: 'Plats {n}', place_of: 'Plats som {name} styr', pick_place: 'Välj en plats…', place_needed: 'Välj platsen, 1 till 8.',
    page_n: 'Sida {n}', page_of: 'Sida som {name} går till', pick_page: 'Välj en sida…', page_needed: 'Välj sidan, 1 till 16.',
    wait_to: 'Dra till {n} % för att ta över',
    setup_btn: 'Ställ in kontrollern', setup_title: 'Ställ in {name} för cuelistor',
    setup_intro: 'Reglagen ställer hur mycket av plats 1 till 8 som syns, en rad med åtta paddar är deras GO och två knappar till byter sida, i den mån kontrollern har dem. Inget sparas förrän du trycker på Spara kontrollerna.',
    setup_have: 'Kontroller du redan har', setup_new: 'Nya kontroller',
    setup_row: '{label}: {act}', setup_add: '”{name}” har ingen åtgärd än och får den här.',
    setup_replace: '”{name}” har redan en åtgärd: {act}. Bocka för att ersätta den.', setup_off: 'Kopplad till {names} nu. Bockar du för den här försvinner den kopplingen.',
    setup_done_1: '1 kontroll är redan inställd så här.', setup_done_n: '{n} kontroller är redan inställda så här.',
    setup_full: 'Det skulle bli {n} kontroller. Ett projekt har högst 64: bocka ur några.',
    setup_go: 'Ändra {n} kontroller', setup_go_1: 'Ändra 1 kontroll', setup_none: 'Inget valt', setup_made: 'Kontrollerna är ändrade men inte sparade än: tryck på Spara kontrollerna.',
    name_level: 'Plats {n} nivå', name_go: 'Plats {n} GO', name_next: 'Nästa sida', name_prev: 'Föregående sida',
  });
  // ---- network inputs (phase 10: OSC, Art-Net and sACN in, netin.py)
  Object.assign(STR.en, {
    sec_network: 'OSC and DMX',
    intro_net: 'Other gear can drive this project over the network: OSC from TouchDesigner, QLab or a tablet app, and DMX over Art-Net or sACN from a lighting console. Each input stays off until it is turned on here, and only the project on the lights listens. Packets are taken only from this computer and from private addresses (10.x, 172.16–31.x, 192.168.x, 169.254.x).',
    net_unicast: 'On WiFi, set the sender’s Art-Net or sACN output to unicast, to this PC’s address: broadcast and multicast flood a WiFi network, and WLED controllers on it can freeze.',
    net_unicast_link: 'Troubleshooting',
    net_title: 'Inputs of this project', net_osc: 'OSC', net_port: 'UDP port', net_artnet: 'Art-Net (UDP 6454)', net_sacn: 'sACN (UDP 5568)',
    net_unis: 'Universes', net_unis_hint: 'Up to 16, separated by commas, for example 1, 2.',
    net_save: 'Save inputs', net_saved: 'Inputs saved.', net_dirty: 'Inputs (OSC and DMX)',
    net_discard_title: 'Discard the input changes?', net_discard_text: 'The inputs go back to how they were saved.',
    bad_port: 'A port from 1024 to 65535 (not 6454 or 5568).', bad_unis: '1 to 16 universes, each 1 to 63999.',
    st_title: 'Now', st_for: 'For the project on the lights: {on}.',
    st_wait: 'On: listens while this project is on the lights', st_listening: 'Listening on UDP {port}', st_error: 'Not listening: {msg}',
    err_in_use: 'UDP port {port} is in use by another program (tried again every few seconds)', err_open: 'UDP port {port} can’t be opened ({msg})',
    st_counts: 'Packets: {p} · malformed: {bad} · refused (not a private address): {r}', st_dropped: ' · dropped (too many per second): {n}', st_merged: ' · merged into a newer value (too many per second): {n}',
    st_last: 'Last from {ip}, {ago}',
    sacn_quiet: 'No sACN packets yet. Port 5568 is shared: when another program on this PC listens to sACN too, a unicast packet reaches only one of them.',
    osc_recent: 'Last OSC messages', osc_none: 'No OSC messages yet.', col_addr: 'Address', col_args: 'Values', col_from: 'From',
    tc_title: 'Art-Net timecode', tc_v: '{code} at {fps} fps, {ago}',
    sacn_title: 'sACN sources', sacn_none: 'No sACN source right now.', sacn_row: 'Universe {u}: {name} ({ip}), priority {prio}',
    unheard_title: 'Universes no input receives',
    unheard_artnet: 'Universe {u}: only Art-Net has a universe 0, and Art-Net is off.',
    unheard_none: 'Universe {u}: Art-Net and sACN are both off.',
    unheard_sacn: 'Universe {u}: sACN listens to {list}, and Art-Net is off.',
    unheard_add: 'Listen to universe {u} with sACN', unheard_add_title: 'Turns sACN on with universe {u} added and saves the inputs at once', unheard_added: 'sACN listens to universe {u} now (inputs saved).',
    unheard_row: 'Universe {u} isn’t received by any input that is on:',
    desk_title: 'Desk patch',
    desk_intro: 'Adds 13 controls on 13 DMX channels in a row, so a lighting console runs this project as one fixture. On the console, make a 13-channel fixture: channels 1 and 3–10 as intensity (dimmer) channels; channels 2 and 11–13 as non-intensity channels that are LTP, snap without fading, and aren’t scaled by the grand master. A generic dimmer won’t do: the grand master would scale GO below its threshold and fades would sweep through the effects. The effect channel chooses from the project’s first 16 effects, 16 DMX steps each; at 0 the effect stays as it is. GO, Back and Stop act when their channel rises above 50 %: put them on flash buttons.',
    desk_qxf: 'Fixture definition for QLC+ (.qxf)',
    desk_u: 'Universe', desk_c: 'First channel', desk_go: 'Add the desk patch',
    desk_ch: 'Channel', desk_does: 'Control',
    desk_rows: ['Intensity (brightness)', 'Effect (16 steps each, 0 = no change)', 'Layer 1 level', 'Layer 2 level', 'Layer 3 level', 'Layer 4 level',
      'Layer 5 level', 'Layer 6 level', 'Layer 7 level', 'Layer 8 level', 'GO', 'Back', 'Stop'],
    desk_done: 'Added 13 desk controls on universe {u}, channels {a}–{b}.', desk_err: 'Couldn’t add the desk patch: {msg}',
    desk_bad: 'Universe 0 to 32767 and a first channel from 1 to 500.',
    desk_save_title: 'Save your control changes first?', desk_save_text: 'The desk patch is added to the saved controls, so the changes made to the controls are saved first.', desk_save_go: 'Save and add',
    desk_unheard_title: 'No input receives universe {u} yet', desk_unheard_text: 'The desk patch is added, but its channels do nothing until Art-Net or sACN receives universe {u} (OSC and DMX).', desk_unheard_go: 'Add anyway',
    bind_osc: 'OSC: {addr}', bind_dmx: 'DMX: universe {u}, channel {ch}', bind_unsaved: 'not saved yet',
    bind_type: 'OSC or DMX…', bind_type_of: 'Bind {name} to an OSC address or a DMX channel', bind_src_of: 'Source for {name}',
    bind_src_osc: 'OSC address', bind_src_dmx: 'DMX channel', bind_addr_of: 'OSC address for {name}', bind_u_of: 'DMX universe for {name}', bind_ch_of: 'DMX channel for {name}',
    bind_src: 'Source', bind_addr: 'Address', bind_u: 'Universe', bind_ch: 'Channel', bind_hint: 'Bind changes the draft: it is saved with Save controls.',
    bind_set: 'Bind', bind_close: 'Close',
    bad_osc: 'An address like /my/fader: no spaces or # * , ? [ ] { }, and not under /lightshaders/ or /roomlights/.',
    bad_dmx: 'Universe 0 to 63999 (Art-Net counts from 0, sACN from 1) and channel 1 to 512.',
    act_pick: 'Chooses an effect (up to 16)', act_layer: 'Sets the level of a layer',
    layer_of: 'Layer that {name} sets', layer_n: 'Layer {n} from the top',
    pick_slot_of: 'Effect {n} of {name}', pick_range: '{a}–{b} · {p} %', pick_empty: '— nothing —', pick_add: 'Add an effect', pick_remove: 'Remove the last one',
    pick_note: 'The fader’s range is split into 16 equal steps: the DMX values of each step and the fader level at its middle are shown. At 0 the effect stays as it is.',
    last_v: 'Last value: {v} % from {src}, {ago}', src_osc: 'OSC', src_artnet: 'Art-Net', src_sacn: 'sACN', src_midi: 'MIDI', src_screen: 'the screen',
    net_stale_title: 'The inputs were changed elsewhere', net_stale_text: 'Since you started editing, the inputs of this project were saved from somewhere else (another browser, the API). Saving now replaces those settings with yours.',
    stale_title: 'The controls were changed elsewhere', stale_text: 'Since you started editing, the controls of this project were saved from somewhere else (another browser, a Learn, the desk patch). Saving now replaces those changes with yours.', stale_go: 'Save mine anyway',
  });
  Object.assign(STR.sv, {
    sec_network: 'OSC och DMX',
    intro_net: 'Annan utrustning kan styra projektet över nätverket: OSC från TouchDesigner, QLab eller en surfplatteapp, och DMX över Art-Net eller sACN från ett ljusbord. Varje ingång är av tills den slås på här, och bara projektet på lamporna lyssnar. Paket tas bara emot från den här datorn och från privata adresser (10.x, 172.16–31.x, 192.168.x, 169.254.x).',
    net_unicast: 'På WiFi: ställ avsändarens Art-Net- eller sACN-utgång på unicast, till den här datorns adress. Broadcast och multicast fyller ett WiFi-nät, och WLED-styrenheter på det kan frysa.',
    net_unicast_link: 'Felsökning',
    net_title: 'Projektets ingångar', net_osc: 'OSC', net_port: 'UDP-port', net_artnet: 'Art-Net (UDP 6454)', net_sacn: 'sACN (UDP 5568)',
    net_unis: 'Universum', net_unis_hint: 'Upp till 16, med komma emellan, till exempel 1, 2.',
    net_save: 'Spara ingångar', net_saved: 'Ingångarna sparades.', net_dirty: 'Ingångar (OSC och DMX)',
    net_discard_title: 'Släng ändringarna av ingångarna?', net_discard_text: 'Ingångarna går tillbaka till hur de sparades.',
    bad_port: 'En port från 1024 till 65535 (inte 6454 eller 5568).', bad_unis: '1 till 16 universum, vart och ett 1 till 63999.',
    st_title: 'Just nu', st_for: 'För projektet på lamporna: {on}.',
    st_wait: 'På: lyssnar medan projektet är på lamporna', st_listening: 'Lyssnar på UDP {port}', st_error: 'Lyssnar inte: {msg}',
    err_in_use: 'UDP-port {port} används av ett annat program (provas igen med några sekunders mellanrum)', err_open: 'UDP-port {port} kan inte öppnas ({msg})',
    st_counts: 'Paket: {p} · felaktiga: {bad} · avvisade (inte en privat adress): {r}', st_dropped: ' · släppta (för många per sekund): {n}', st_merged: ' · sammanslagna med ett nyare värde (för många per sekund): {n}',
    st_last: 'Senast från {ip}, {ago}',
    sacn_quiet: 'Inga sACN-paket än. Port 5568 delas: när ett annat program på datorn också lyssnar på sACN når ett unicast-paket bara ett av dem.',
    osc_recent: 'Senaste OSC-meddelanden', osc_none: 'Inga OSC-meddelanden än.', col_addr: 'Adress', col_args: 'Värden', col_from: 'Från',
    tc_title: 'Art-Net-tidkod', tc_v: '{code} i {fps} bilder/s, {ago}',
    sacn_title: 'sACN-källor', sacn_none: 'Ingen sACN-källa just nu.', sacn_row: 'Universum {u}: {name} ({ip}), prioritet {prio}',
    unheard_title: 'Universum som ingen ingång tar emot',
    unheard_artnet: 'Universum {u}: bara Art-Net har ett universum 0, och Art-Net är av.',
    unheard_none: 'Universum {u}: både Art-Net och sACN är av.',
    unheard_sacn: 'Universum {u}: sACN lyssnar på {list}, och Art-Net är av.',
    unheard_add: 'Lyssna på universum {u} med sACN', unheard_add_title: 'Slår på sACN med universum {u} tillagt och sparar ingångarna direkt', unheard_added: 'sACN lyssnar på universum {u} nu (ingångarna sparades).',
    unheard_row: 'Universum {u} tas inte emot av någon ingång som är på:',
    desk_title: 'Ljusbordspatch',
    desk_intro: 'Lägger till 13 kontroller på 13 DMX-kanaler i rad, så att ett ljusbord kör projektet som en enda armatur. Gör en armatur med 13 kanaler på ljusbordet: kanal 1 och 3–10 som intensitetskanaler (dimmer); kanal 2 och 11–13 som kanaler utan intensitet, som är LTP, hoppar utan toning och inte skalas av grand master. En generisk dimmer duger inte: grand master skulle skala ner GO under tröskeln och toningar skulle svepa genom effekterna. Effektkanalen väljer bland projektets 16 första effekter, 16 DMX-steg var; på 0 står effekten kvar. GO, Bakåt och Stoppa utlöses när deras kanal går över 50 %: lägg dem på flash-knappar.',
    desk_qxf: 'Armaturdefinition för QLC+ (.qxf)',
    desk_u: 'Universum', desk_c: 'Första kanal', desk_go: 'Lägg till ljusbordspatchen',
    desk_ch: 'Kanal', desk_does: 'Kontroll',
    desk_rows: ['Intensitet (ljusstyrka)', 'Effekt (16 steg var, 0 = ingen ändring)', 'Nivå lager 1', 'Nivå lager 2', 'Nivå lager 3', 'Nivå lager 4',
      'Nivå lager 5', 'Nivå lager 6', 'Nivå lager 7', 'Nivå lager 8', 'GO', 'Bakåt', 'Stoppa'],
    desk_done: 'La till 13 ljusbordskontroller på universum {u}, kanal {a}–{b}.', desk_err: 'Kunde inte lägga till ljusbordspatchen: {msg}',
    desk_bad: 'Universum 0 till 32767 och en första kanal från 1 till 500.',
    desk_save_title: 'Spara ändringarna av kontrollerna först?', desk_save_text: 'Ljusbordspatchen läggs till de sparade kontrollerna, så ändringarna av kontrollerna sparas först.', desk_save_go: 'Spara och lägg till',
    desk_unheard_title: 'Ingen ingång tar emot universum {u} än', desk_unheard_text: 'Ljusbordspatchen läggs till, men dess kanaler gör inget förrän Art-Net eller sACN tar emot universum {u} (OSC och DMX).', desk_unheard_go: 'Lägg till ändå',
    bind_osc: 'OSC: {addr}', bind_dmx: 'DMX: universum {u}, kanal {ch}', bind_unsaved: 'inte sparad än',
    bind_type: 'OSC eller DMX…', bind_type_of: 'Koppla {name} till en OSC-adress eller en DMX-kanal', bind_src_of: 'Källa för {name}',
    bind_src_osc: 'OSC-adress', bind_src_dmx: 'DMX-kanal', bind_addr_of: 'OSC-adress för {name}', bind_u_of: 'DMX-universum för {name}', bind_ch_of: 'DMX-kanal för {name}',
    bind_src: 'Källa', bind_addr: 'Adress', bind_u: 'Universum', bind_ch: 'Kanal', bind_hint: 'Koppla ändrar utkastet: det sparas med Spara kontrollerna.',
    bind_set: 'Koppla', bind_close: 'Stäng',
    bad_osc: 'En adress som /mitt/reglage: inga mellanslag eller # * , ? [ ] { }, och inte under /lightshaders/ eller /roomlights/.',
    bad_dmx: 'Universum 0 till 63999 (Art-Net räknar från 0, sACN från 1) och kanal 1 till 512.',
    act_pick: 'Väljer en effekt (upp till 16)', act_layer: 'Ställer nivån på ett lager',
    layer_of: 'Lager som {name} ställer', layer_n: 'Lager {n} uppifrån',
    pick_slot_of: 'Effekt {n} för {name}', pick_range: '{a}–{b} · {p} %', pick_empty: '— ingen —', pick_add: 'Lägg till en effekt', pick_remove: 'Ta bort den sista',
    pick_note: 'Reglagets omfång delas i 16 lika steg: varje stegs DMX-värden och reglagets nivå mitt i steget visas. På 0 står effekten kvar.',
    last_v: 'Senaste värde: {v} % från {src}, {ago}', src_osc: 'OSC', src_artnet: 'Art-Net', src_sacn: 'sACN', src_midi: 'MIDI', src_screen: 'skärmen',
    net_stale_title: 'Ingångarna ändrades någon annanstans', net_stale_text: 'Sedan du började ändra har projektets ingångar sparats någon annanstans (en annan webbläsare, API:et). Sparar du nu ersätts de inställningarna med dina.',
    stale_title: 'Kontrollerna ändrades någon annanstans', stale_text: 'Sedan du började ändra har projektets kontroller sparats någon annanstans (en annan webbläsare, en inlärning, ljusbordspatchen). Sparar du nu ersätts de ändringarna med dina.', stale_go: 'Spara mina ändå',
  });
  // ---- projection (phase 13): a button recalls a scene, steps through scenes, fades to black or switches one surface
  // (projects._projection_action, controls.py; docs/product/phase-13.md section 5)
  Object.assign(STR.en, {
    act_scene: 'Recalls a projection scene', act_scene_next: 'Steps to the next projection scene',
    act_projection_black: 'Fades the projection to black', act_media: 'Shows a feed on a surface',
    scene_of: 'Scene that {name} recalls', pick_scene: 'Pick a scene…', scene_in: '{scene} · {mapping}',
    steps_of: 'Scenes that {name} steps through', steps_all: 'All scenes, in order', steps_some: 'The scenes ticked below',
    step_scene_of: '{scene} in the scenes {name} steps through',
    media_surface_of: 'Surface that {name} switches', media_source_of: 'Feed that {name} shows', media_fade_of: 'Fade of {name}, in seconds',
    media_all: 'All surfaces', media_pick_surface: 'Pick a surface…', media_pick_source: 'Pick a feed…', media_black: 'Black', media_fade: 'Fade (s)',
    media_missing: 'Missing: {id}', media_surface_needed: 'Pick the surface it switches.', media_source_needed: 'Pick the feed it shows, or Black.',
    media_surface_gone: 'That surface is no longer in Setup › Projection.', media_source_gone: 'That feed is no longer in Setup › Projection.',
    scene_needed: 'Pick the scene it recalls.', scene_gone: 'That scene is no longer in Setup › Projection.',
    steps_needed: 'Tick at least one scene, or step through all of them.', steps_gone: 'A scene it steps through is no longer in Setup › Projection.',
    media_none: 'Add a surface in Setup › Projection first.', scene_none: 'Save a scene in Setup › Projection first.',
    media_go: 'Setup › Projection', media_old: 'This Lightshaders server has no projection yet: restart it after updating.',
    scene_next_hint: 'Each press recalls the next scene of the list after the one showing; after the last it starts again at the first.',
    fade_calm: 'With Calm on, the fade is at least 0.5 s.',
    scene_live: '{name}: its scene is showing now', media_live: '{name}: its feed is on its surface now', black_live: '{name}: the projection is black now',
    show_owns: 'The show controls the projection: {name} changed nothing.',
  });
  Object.assign(STR.sv, {
    act_scene: 'Tar fram en projektionsscen', act_scene_next: 'Stegar till nästa projektionsscen',
    act_projection_black: 'Tonar projektionen till svart', act_media: 'Visar en källa på en yta',
    scene_of: 'Scen som {name} tar fram', pick_scene: 'Välj en scen…', scene_in: '{scene} · {mapping}',
    steps_of: 'Scener som {name} stegar genom', steps_all: 'Alla scener, i ordning', steps_some: 'Scenerna som är ikryssade nedan',
    step_scene_of: '{scene} bland scenerna som {name} stegar genom',
    media_surface_of: 'Yta som {name} byter', media_source_of: 'Källa som {name} visar', media_fade_of: 'Toning för {name}, i sekunder',
    media_all: 'Alla ytor', media_pick_surface: 'Välj en yta…', media_pick_source: 'Välj en källa…', media_black: 'Svart', media_fade: 'Toning (s)',
    media_missing: 'Saknas: {id}', media_surface_needed: 'Välj ytan den byter.', media_source_needed: 'Välj källan den visar, eller Svart.',
    media_surface_gone: 'Den ytan finns inte längre under Rummet › Projektion.', media_source_gone: 'Den källan finns inte längre under Rummet › Projektion.',
    scene_needed: 'Välj scenen den tar fram.', scene_gone: 'Den scenen finns inte längre under Rummet › Projektion.',
    steps_needed: 'Kryssa i minst en scen, eller stega genom alla.', steps_gone: 'En scen den stegar genom finns inte längre under Rummet › Projektion.',
    media_none: 'Lägg till en yta under Rummet › Projektion först.', scene_none: 'Spara en scen under Rummet › Projektion först.',
    media_go: 'Rummet › Projektion', media_old: 'Den här Lightshaders-servern har ingen projektion än: starta om den efter uppdateringen.',
    scene_next_hint: 'Varje tryck tar fram nästa scen i listan efter den som visas; efter den sista börjar den om från den första.',
    fade_calm: 'Med Lugnt på är toningen minst 0,5 s.',
    scene_live: '{name}: dess scen visas nu', media_live: '{name}: dess källa visas på ytan nu', black_live: '{name}: projektionen är svart nu',
    show_owns: 'Showen styr projektionen: {name} ändrade ingenting.',
  });
  const PROJ_ACTS = ['scene', 'scene_next', 'projection_black', 'media'];
  // the action picker: [group (null: before the groups), actions]
  const ACTS = {
    fader: [[null, ['', 'brightness', 'pick', 'layer']], ['og_lists', ['slot_level']]],
    button: [[null, ['', 'play', 'calm', 'flash']], ['og_show', ['show_go', 'show_back', 'show_stop']],
      ['og_lists', ['slot_go', 'slot_back', 'slot_stop', 'slot_flash', 'page_next', 'page_prev', 'page_to']], ['og_projection', PROJ_ACTS],
      ['og_tap', ['tap', 'tap_half', 'tap_double', 'tap_listen']]],
  };
  // the number a cue-list action carries: its key, the highest, and the start of its texts' keys (null: none)
  const numOf = (what) => (what === 'page_to' ? { key: 'page', most: 16 } : /^slot_/.test(what || '') ? { key: 'slot', most: 8, text: 'place' } : null);
  const numOk = (a, N) => Number.isInteger(a[N.key]) && a[N.key] >= 1 && a[N.key] <= N.most;
  const MAX_STEPS = 16;                             // (scene_next: at most 16 scenes in its own list)
  const SUBS = ['controls', 'midi', 'network', 'camera', 'people', 'music'];   // (camera: hands, phase 11)
  const PAD_LIME = '#cafe03';                       // colour-ok: a pad's own LED when on (what the device shows)
  // canvases (the people plan's overlay, the camera's empty field): colours and fonts from the tokens (theme.js), read
  // when drawing; the plan view and the camera's loop draw again on their own. LED and pad colours stay their own.
  const tc = (name, a) => (window.theme ? window.theme.color(name, a) : '');
  const tf = (kind, px, w) => (window.theme ? window.theme.font(kind, px, w) : (w || 400) + ' ' + px + 'px sans-serif');
  const ACC = (a) => tc('--stage-accent', a) || tc('--accent', a);   // red drawn on the stage (--stage-accent, the same in both modes)
  const TAU = Math.PI * 2;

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
  const fmtNum = (n, d) => Number(n).toLocaleString(host.lang() === 'sv' ? 'sv-SE' : 'en-GB', { maximumFractionDigits: d == null ? 2 : d });
  const parseNum = (s) => { const t = String(s).trim().replace(/−/g, '-').replace(',', '.'); return /^-?\d+(\.\d+)?$|^-?\.\d+$/.test(t) ? Number(t) : NaN; };
  // a key-sorted JSON (for comparing drafts with what was saved, whatever order the server wrote the keys in)
  const stable = (v) => (Array.isArray(v) ? '[' + v.map(stable).join(',') + ']'
    : isObj(v) ? '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}' : JSON.stringify(v === undefined ? null : v));

  // the parts of a project's projection setup the projection actions pick from, from GET .../projection's answer
  // ({projection, rev}; a bare section is read too): {sources: [{id, name}], mappings: [{id, name, surfaces: [{id, name,
  // visible}]}], scenes: [{id, name, mapping, fade}], active}. Entries without an id are left out.
  function projOf(d) {
    const doc = isObj(d) && isObj(d.projection) ? d.projection : isObj(d) ? d : {};
    const named = (x) => ({ id: String(x.id), name: String(x.name == null || x.name === '' ? x.id : x.name) });
    const list = (a) => (Array.isArray(a) ? a : []).filter((x) => isObj(x) && typeof x.id === 'string' && x.id);
    const surfaces = (a) => list(a).map((x) => Object.assign(named(x), { visible: x.visible !== false }));
    let mappings = list(doc.mappings).map((m) => Object.assign(named(m), { surfaces: surfaces(m.surfaces) }));
    if (!mappings.length && Array.isArray(doc.surfaces)) mappings = [{ id: '', name: '', surfaces: surfaces(doc.surfaces) }];   // (a first-build file)
    const scenes = list(doc.scenes).map((x) => Object.assign(named(x), { mapping: typeof x.mapping === 'string' ? x.mapping : '', fade: fin(x.fade) ? x.fade : null }));
    const active = typeof doc.active === 'string' && mappings.some((m) => m.id === doc.active) ? doc.active : mappings.length ? mappings[0].id : null;
    return { sources: list(doc.sources).map(named), mappings, scenes, active };
  }

  // ---------------------------------------------------------------- network (own fetches: app.js's api() would take any answer for a state)
  async function req(method, path, body) {
    const opts = { method, headers: { Accept: 'application/json' }, cache: 'no-store' };
    if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
    let res;
    try { res = await fetch(path, opts); }
    catch (e) { const err = new Error(T('offline')); err.status = 0; throw err; }
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) {
      const d = data && data.detail;
      const err = new Error(typeof d === 'string' ? d : (d && d.message) || String(res.status));
      err.status = res.status;
      // FastAPI answers a route it doesn't have with a bare "Not Found": that is an older server
      err.missing = res.status === 405 || (res.status === 404 && (!d || d === 'Not Found'));
      err.server = typeof d === 'string' || !!(d && d.message);   // the server's own words (English)
      err.data = data;
      throw err;
    }
    return data;
  }
  // an error for the page: the server's words framed in the page's language ("servern svarade …" in Swedish)
  const errText = (e) => {
    const f = /^Control “(.+)”: a flash can be saved only where Calm can be off\. Calm is on in (.+): turn it off, or give it a time window that turns it off, in Settings > Calm\.$/.exec(String((e && e.message) || ''));
    if (f) return T('e_flash_calm', { name: f[1], project: f[2] });      // (projects.Store.set_controls, in the page's language)
    return e && e.server ? T('server_said', { msg: e.message }) : (e && e.message) || '?';
  };
  const pidPath = (pid, what) => '/api/projects/' + encodeURIComponent(pid) + '/' + what;

  // ---------------------------------------------------------------- state
  const I = {
    visible: false, sub: 'controls', pid: null, gen: 0,
    // phase 13: the open project's projection setup (surfaces and sources the media actions pick), and the live
    // projection state of the project on the lights (which source each surface shows: the pads light by it)
    proj: { pid: null, data: null, old: false, busy: false, rev: null, live: null, livePid: null },
    ctl: { loaded: false, err: null, old: false, saved: [], savedSig: '[]', baseSig: '[]', list: [], dirty: false, saving: false, saveSeq: 0, saveErr: null, bad: {}, gen: 0,
      tried: false, touched: {}, inflight: null, file: null, stale: false, looks: 0 },      // file: the saved list's rev (saves.js)
    live: null, level: 0, bpm: null,
    learnFor: null,               // {project, control} we asked to learn (until the live feed says it ended)
    learnedAt: null, flash: {},   // control id -> until (ms): the calm "learned" highlight
    midi: { data: null, err: null, old: false, busy: false, timer: 0 },
    sensor: { data: null, err: null, timer: 0 },
    // network inputs (phase 10): the open project's settings (a draft like the controls), the live status, the desk patch form
    net: { loaded: false, busy: false, err: null, old: false, saved: null, draft: null, dirty: false, saving: false, saveErr: null, bad: {},
      seq: 0, text: { port: '', unis: '' }, status: null, statusOld: false, timer: 0, desk: { u: '0', c: '1', busy: false, err: null } },
    bindOpen: {},                 // control id -> {src, addr, u, ch, err}: the typed OSC or DMX binding being entered
    pose: { loaded: false, err: null, old: false, sensors: {}, saved: null, draft: null, dirty: false, saving: false, saveSeq: 0, saveErr: null, bad: {} },
    layout: null, layoutFor: null, effects: null, effectsFor: null,
    screen: { faders: [0, 0, 0, 0, 0, 0, 0, 0], pads: [false, false, false, false, false, false, false, false], local: [0, 0, 0, 0, 0, 0, 0, 0],
      pending: [], inflight: [], lastSent: [0, 0, 0, 0, 0, 0, 0, 0], timers: [], padChain: [], old: false },
  };
  const R = {};
  let plan = null;

  const onLights = () => { const S = host.state(); return S && S.project ? S.project.id : window.Install ? window.Install.lights() : 'office'; };
  const openId = () => (host.openId ? host.openId() : null) || onLights();
  const isOn = () => openId() === onLights();
  const nameOf = (id) => (host.nameOf ? host.nameOf(id) : id);

  // ---------------------------------------------------------------- loading the open project's data
  function openChanged() {
    const id = openId();
    if (id === I.pid) return;
    I.pid = id;
    I.gen++;
    I.ctl = Object.assign(I.ctl, { loaded: false, busy: false, err: null, old: false, saved: [], savedSig: '[]', baseSig: '[]', list: [], dirty: false, saving: false, saveErr: null, bad: {}, gen: I.ctl.gen + 1,
      tried: false, touched: {}, inflight: null, file: null, stale: false });
    I.ctl.saveSeq++;
    I.pose = Object.assign(I.pose, { loaded: false, busy: false, err: null, old: false, sensors: {}, saved: null, draft: null, dirty: false, saving: false, saveErr: null, bad: {},
      isDefault: false, inflight: null });
    I.pose.saveSeq++;
    I.layout = null; I.layoutFor = null; I.effects = null; I.effectsFor = null;
    Object.assign(I.net, { loaded: false, busy: false, err: null, old: false, saved: null, draft: null, dirty: false, saving: false, saveErr: null, bad: {} });
    I.net.seq = (I.net.seq || 0) + 1; I.bindOpen = {};
    camProjectChanged();                            // (hands: the open project's hands.json)
    I.proj.pid = null; I.proj.data = null; I.proj.old = false;   // (projection: the open project's surfaces and sources)
    if (plan) { plan.fitted = false; plan.userMoved = false; }
    if (I.visible) loadAll();
    render();
  }
  function loadAll() {
    if (host.remote() || !I.pid) return;            // (no project known yet: the first state brings one)
    if (!I.ctl.loaded && !I.ctl.busy) loadControls();
    if (!I.pose.loaded && !I.pose.busy) loadSensors();
    if (I.layoutFor !== I.pid) loadLayout();
    if (I.effectsFor !== I.pid + '|' + onLights()) loadEffects();
    if (!I.net.loaded && !I.net.busy) loadNet();
    if (!I.cam.hj.loaded && !I.cam.hj.busy) loadHands();   // (hands)
    if ((I.proj.pid !== I.pid || projRev() !== I.proj.rev) && !I.proj.busy) loadProjection();
    if (I.proj.livePid !== onLights()) loadProjectionLive();
  }
  // ---- projection (phase 13): GET /api/projects/{pid}/projection, again when state.projection_rev[pid] moves
  const projRev = () => { const S = host.state(); const r = S && isObj(S.projection_rev) ? S.projection_rev[I.pid] : null; return fin(r) ? r : 0; };
  async function loadProjection() {
    const P = I.proj, pid = I.pid;
    P.busy = true;
    P.rev = projRev();
    try {
      const d = await req('GET', pidPath(pid, 'projection'));
      if (pid !== I.pid) return;
      P.data = projOf(d);
      P.old = false;
    } catch (e) {
      if (pid !== I.pid) return;
      P.data = null;
      P.old = !!e.missing;
    } finally {
      P.busy = false;
      if (pid === I.pid) { P.pid = pid; validate(); renderControls(); }
      else if (I.visible) loadProjection();
    }
  }
  function projRevChanged() {
    if (!I.visible || I.proj.busy || I.proj.pid !== I.pid) return;
    if (projRev() !== I.proj.rev) loadProjection();
  }
  async function loadProjectionLive() {               // (the pads' light: which scene and feeds show now)
    const pid = onLights();
    if (!pid) return;
    I.proj.livePid = pid;
    try {
      const d = await req('GET', pidPath(pid, 'projection') + '/live');
      if (pid === onLights() && isObj(d)) { I.proj.live = isObj(d.live) ? d.live : d; paintPadLive(); }
    } catch (e) { if (pid === onLights()) { I.proj.live = null; paintPadLive(); } }
  }
  // the look that shows now: the last one (the one fading in, or the only one)
  function topLook() {
    const L = I.proj.live;
    const looks = L && Array.isArray(L.looks) ? L.looks.filter(isObj) : [];
    return looks.length ? looks[looks.length - 1] : null;
  }
  const lookSource = (look, sid) => {                 // the feed id on that surface, null for black, undefined when unknown
    const st = isObj(look.surfaces) ? look.surfaces[sid] : null;
    return isObj(st) ? (st.source == null ? null : String(st.source)) : undefined;
  };
  // the visible surfaces of the look's mapping (Setup › Projection's), else every surface the look names
  function lookSurfaces(look) {
    const m = I.proj.data ? I.proj.data.mappings.find((x) => x.id === look.mapping) : null;
    if (m) return m.surfaces.filter((x) => x.visible).map((x) => x.id);
    return isObj(look.surfaces) ? Object.keys(look.surfaces) : [];
  }
  // a button's projection action shows now: its scene is the top look's (scene_next: any of its scenes); its feed is on
  // its surface ("*": on every visible surface); black: every visible surface black
  function projLive(c) {
    const a = c && c.action, look = topLook();
    if (!a || !look) return '';
    if (a.do === 'scene') return a.scene && look.scene === a.scene ? 'scene_live' : '';
    if (a.do === 'scene_next') {
      if (!look.scene) return '';
      const list = Array.isArray(a.scenes) && a.scenes.length ? a.scenes : null;
      return !list || list.includes(look.scene) ? 'scene_live' : '';
    }
    const want = a.do === 'projection_black' ? null : a.do === 'media' ? a.source : undefined;
    if (want === undefined || want === '') return '';
    const ids = a.do === 'media' && a.surface !== '*' ? [a.surface] : lookSurfaces(look);
    if (!ids.length || !ids.every((sid) => lookSource(look, sid) === want)) return '';
    return want === null ? 'black_live' : 'media_live';
  }
  function paintPadLive() {                           // an on-screen pad bound to a projection button: a red dot while it shows
    if (!R.pads) return;
    const on = isOn() && I.proj.livePid === I.pid;
    for (let i = 0; i < 8; i++) {
      let c = null, k = '';
      if (on) {
        for (const x of I.ctl.list) {
          if (x.kind !== 'button' || !x.bind || x.bind.source !== 'screen' || x.bind.type !== 'pad' || Number(x.bind.number) !== i) continue;
          k = projLive(x);
          if (k) { c = x; break; }
        }
      }
      R.pads[i].classList.toggle('is-live', !!c);
      if (c) R.pads[i].title = T(k, { name: ctlName(c) }); else R.pads[i].removeAttribute('title');
    }
  }
  const copyCtl = (list) => (Array.isArray(list) ? list : []).filter(isObj).map((c) => {
    const o = JSON.parse(JSON.stringify(c));
    o.id = String(o.id || ''); o.name = typeof o.name === 'string' ? o.name : String(o.name || '');
    o.kind = o.kind === 'button' ? 'button' : 'fader';
    if (!isObj(o.bind)) o.bind = null;
    if (!isObj(o.action)) o.action = null;
    if (o.color !== undefined && !isObj(o.color)) delete o.color;
    return o;
  });
  const cleanCtl = (list) => list.map((c) => {
    const o = Object.assign({}, c);
    delete o._new;
    o.name = String(c.name || '').trim();
    o.bind = c.bind || null;
    o.action = c.action || null;
    if (o.kind !== 'button' || !isObj(o.color)) delete o.color;   // (pad colours belong to buttons)
    return o;
  });
  const sigCtl = (list) => stable(cleanCtl(list));

  async function loadControls() {
    const pid = I.pid, gen = I.gen;
    I.ctl.busy = true;
    try {
      const d = await req('GET', pidPath(pid, 'controls'));
      if (gen !== I.gen) return;
      takeControls(d && d.controls, d && d.rev);
      I.ctl.loaded = true; I.ctl.err = null; I.ctl.old = false;
      I.ctl.rev = ctlRev();
      ctlChanged(true);
      wantedCtl();
    } catch (e) {
      if (gen !== I.gen) return;
      I.ctl.old = e.missing;
      I.ctl.err = I.ctl.old ? null : errText(e);
      render();
    } finally { if (gen === I.gen) I.ctl.busy = false; }
  }
  // the controls as the server has them; file: their rev (saves.js), null with an older server
  function takeControls(list, file) {
    const C = I.ctl;
    C.saved = copyCtl(list); C.savedSig = C.baseSig = sigCtl(C.saved); C.list = copyCtl(C.saved);
    C.file = file == null ? null : file; C.stale = false; C.saveErr = null; C.tried = false; C.touched = {}; C.gen++;
  }
  // saved somewhere: here (then only the rev moved), by a Learn or the desk patch, or by someone else
  async function lookControls() {
    const C = I.ctl, pid = I.pid, gen = I.gen, n = ++C.looks;
    let d = null;
    try { d = await req('GET', pidPath(pid, 'controls')); } catch (e) { return; }
    if (gen !== I.gen || n !== C.looks || C.saving || !C.loaded || !d || d.rev == null) return;
    const there = sigCtl(copyCtl(d.controls));
    const what = window.Saves.news({ rev: C.file, now: d.rev, equal: there === C.baseSig, agrees: there === sigCtl(C.list), dirty: C.dirty });
    if (what === 'mine') { C.file = d.rev; if (C.stale) { C.stale = false; renderCtlSave(); } }
    else if (what === 'take') { takeControls(d.controls, d.rev); ctlChanged(true); wantedCtl(); }
    else if (what === 'stale') { C.stale = true; renderCtlSave(); }      // a draft: it stays, with the rev it began from, so its save asks
  }
  // the assistant's "Show": this control, once it is in the list
  function wantedCtl() {
    const id = I.wantCtl;
    if (!id || !I.visible || I.sub !== 'controls' || !I.ctl.list.some((c) => c.id === id)) return;
    I.wantCtl = null;
    const row = () => R.ctlList.querySelector('.inp-ctl[data-id="' + CSS.escape(id) + '"]');
    I.showId = id;
    requestAnimationFrame(() => { const li = row(); if (li) { li.classList.add('is-shown'); li.scrollIntoView({ block: 'center' }); } });
    setTimeout(() => { if (I.showId === id) I.showId = null; const li = row(); if (li && I.showId !== id) li.classList.remove('is-shown'); }, 2500);
  }
  async function loadSensors() {
    const pid = I.pid, gen = I.gen;
    I.pose.busy = true;
    try {
      const d = await req('GET', pidPath(pid, 'sensors'));
      if (gen !== I.gen) return;
      I.pose.sensors = isObj(d && d.sensors) ? d.sensors : {};
      // no pose saved yet: the server's default (the pose it really uses), marked as not saved yet
      I.pose.isDefault = !isObj(I.pose.sensors.kinect);
      I.pose.saved = poseFrom(I.pose.isDefault && isObj(d && d.pose) ? d.pose : I.pose.sensors.kinect);
      I.pose.draft = copyPose(I.pose.saved);
      I.pose.loaded = true; I.pose.err = null; I.pose.old = false;
      poseChanged(true, true);
    } catch (e) {
      if (gen !== I.gen) return;
      I.pose.old = e.missing;
      I.pose.err = I.pose.old ? null : errText(e);
      render();
    } finally { if (gen === I.gen) I.pose.busy = false; }
  }
  async function loadLayout() {
    const pid = I.pid;
    I.layoutFor = pid;
    try {
      const lay = await req('GET', pidPath(pid, 'layout'));
      if (pid !== I.pid) return;
      I.layout = lay;
      if (plan) { plan.fitted = false; if (I.visible && I.sub === 'people') fitPlan(); plan.invalidate(); }
      renderPeople();
    } catch (e) { if (pid === I.pid) I.layoutFor = null; }
  }
  // the effects a "play" action can pick: the project on the lights' (with the built-in ones) from the state,
  // another project's own ones from its summary
  async function loadEffects() {
    const pid = I.pid, key = pid + '|' + onLights();
    I.effectsFor = key;
    if (pid === onLights()) { I.effects = null; renderControls(); return; }
    try {
      const d = await req('GET', '/api/projects/' + encodeURIComponent(pid));
      if (I.effectsFor !== key) return;
      I.effects = (Array.isArray(d && d.effects) ? d.effects : []).filter(isObj).map((f) => ({ id: String(f.id), name: String(f.name || f.id) }));
      renderControls();
    } catch (e) { if (I.effectsFor === key) I.effectsFor = null; }
  }
  function effectList() {
    if (isOn()) {
      const S = host.state();
      return ((S && S.fx) || []).map((f) => ({ id: f.id, name: f.name, builtin: !!f.builtin }));
    }
    const own = I.effects || [];
    const S = host.state();
    const builtin = ((S && S.fx) || []).filter((f) => f.builtin).map((f) => ({ id: f.id, name: f.name, builtin: true }));
    return own.concat(builtin.filter((b) => !own.some((o) => o.id === b.id)));
  }

  // ---------------------------------------------------------------- controls: the draft
  function validate() {
    const bad = {}, names = {};
    I.ctl.list.forEach((c) => {
      const nm = String(c.name || '').trim();
      if (!nm) bad['name:' + c.id] = T('name_needed');
      else if (nm.length > 60) bad['name:' + c.id] = T('name_long');
      else if (names[nm.toLowerCase()]) bad['name:' + c.id] = T('name_taken');
      names[nm.toLowerCase()] = true;
      if (c.action && c.action.do === 'play' && !c.action.fx) bad['fx:' + c.id] = T('fx_needed');
      if (c.action && PROJ_ACTS.includes(c.action.do)) {   // (phase 13; the server checks them too)
        const e = projActionError(c.action, I.proj.data);
        if (e) bad['fx:' + c.id] = T(e);
      }
      const N = c.action && numOf(c.action.do);
      if (N && !numOk(c.action, N)) bad['fx:' + c.id] = T((N.text || N.key) + '_needed');
    });
    I.ctl.bad = bad;
  }
  // what is wrong with a projection action, as a STR key ('' when fine). P: the open project's setup (projOf), or null
  // while it isn't loaded (then only what is missing is said)
  function projActionError(a, P) {
    const scene = (id) => !P || P.scenes.some((x) => x.id === id);
    if (a.do === 'scene') return !a.scene ? 'scene_needed' : !scene(a.scene) ? 'scene_gone' : '';
    if (a.do === 'scene_next') {
      if (Array.isArray(a.scenes) && !a.scenes.length) return 'steps_needed';
      if (Array.isArray(a.scenes) && !a.scenes.every(scene)) return 'steps_gone';
      return P && !P.scenes.length ? 'scene_needed' : '';
    }
    if (a.do === 'media') {
      if (!a.surface) return 'media_surface_needed';
      if (a.surface !== '*' && P && !P.mappings.some((m) => m.surfaces.some((x) => x.id === a.surface))) return 'media_surface_gone';
      if (a.source === '' || a.source === undefined) return 'media_source_needed';
      if (a.source !== null && P && !P.sources.some((x) => x.id === a.source)) return 'media_source_gone';
    }
    return '';
  }
  function ctlChanged(quiet) {
    validate();
    I.ctl.dirty = I.ctl.loaded && sigCtl(I.ctl.list) !== I.ctl.savedSig;
    if (!I.ctl.dirty && I.ctl.stale) {               // (network inputs: saved elsewhere meanwhile; see onState)
      I.ctl.stale = false;
      if (I.ctl.file != null) lookControls();         // nothing of ours left: show the newer version
    }
    renderControls();
    renderUnheard();
    renderScreenLabels();
    if (host.onDirty) host.onDirty(quiet);
  }
  const ctlName = (c) => String(c.name || '').trim() || '—';
  function newControl() {
    if (I.ctl.list.length >= 64) { host.toast(T('max_controls'), true); return; }
    let n = I.ctl.list.length + 1;
    const taken = new Set(I.ctl.list.map((c) => String(c.name || '').trim().toLowerCase()));
    while (taken.has(T('control_n', { n }).toLowerCase())) n++;
    let id;
    do { id = 'c-' + Math.random().toString(36).slice(2, 10); } while (I.ctl.list.some((c) => c.id === id));
    I.ctl.list.push({ id, name: T('control_n', { n }), kind: 'fader', bind: null, action: null, default: 0, _new: true });
    ctlChanged();
    const f = R.ctlList.querySelector('[data-fid="n:' + CSS.escape(id) + '"]');
    if (f) { f.focus(); f.select(); }
  }
  async function deleteControl(c) {
    const nm = String(c.name || '').trim();
    const ok = await host.ask({ title: nm ? T('del_title', { name: nm }) : T('del_title0'), text: T('del_text'), go: T('del_go'), danger: true });
    if (!ok) return;
    const i = I.ctl.list.indexOf(c);
    if (i < 0) return;
    I.ctl.list.splice(i, 1);
    ctlChanged();
    const next = I.ctl.list[Math.min(i, I.ctl.list.length - 1)];
    const f = next ? R.ctlList.querySelector('[data-fid="n:' + CSS.escape(next.id) + '"]') : null;
    (f || R.newBtn).focus();
  }
  const FADER_ACTS = ['brightness', 'pick', 'layer', 'slot_level'];   // (pick and layer: network inputs, phase 10)
  function setKind(c, kind) {
    c.kind = kind === 'button' ? 'button' : 'fader';
    if (c.kind !== 'button') delete c.color;
    if (c.action && ((c.kind === 'fader' && !FADER_ACTS.includes(c.action.do)) || (c.kind === 'button' && FADER_ACTS.includes(c.action.do)))) c.action = null;
    ctlChanged();
  }
  function setAction(c, what) {
    if (!what) c.action = null;
    else if (what === 'play') c.action = { do: 'play', fx: c.action && c.action.do === 'play' ? c.action.fx || '' : '' };
    else if (what === 'pick') c.action = { do: 'pick', fx: [null] };          // (network inputs: netin.pick_slot)
    else if (what === 'layer') c.action = { do: 'layer', layer: 1 };
    else if (what === 'flash') c.action = { do: 'flash', color: '#ffffff', level: 1 };   // colour-ok: the flash's light colour
    else if (numOf(what)) {                          // (cue lists) the place it had, else the first that no other control has for this
      const N = numOf(what), was = isObj(c.action) && numOk(c.action, N) ? c.action[N.key] : 0;
      const taken = new Set(I.ctl.list.filter((x) => x !== c && x.action && x.action.do === what).map((x) => x.action[N.key]));
      let n = 1;
      while (n < N.most && taken.has(n)) n++;
      c.action = { do: what, [N.key]: was || (taken.has(n) ? 1 : n) };
    } else if (PROJ_ACTS.includes(what)) {          // (phase 13) the fade it had; the only scene or surface there is
      const P = I.proj.data, was = isObj(c.action) ? c.action : {};
      const scenes = P ? P.scenes : [], surfaces = P ? activeSurfaces(P) : [];
      const sc = scenes.length === 1 ? scenes[0] : null;
      const fade = fin(was.fade) ? was.fade : what === 'scene' && sc && fin(sc.fade) ? sc.fade : 1;
      if (what === 'scene') c.action = { do: 'scene', scene: sc ? sc.id : '', fade };
      else if (what === 'scene_next') c.action = { do: 'scene_next', fade };
      else if (what === 'projection_black') c.action = { do: 'projection_black', fade };
      else c.action = { do: 'media', surface: was.surface || (surfaces.length === 1 ? surfaces[0].id : ''), source: was.do === 'media' && was.source !== undefined ? was.source : '', fade };
    } else c.action = { do: what };
    ctlChanged();
  }
  function actText(a) {                             // what an action does, in a line
    if (!isObj(a)) return T('act_none');
    const N = numOf(a.do), act = T('act_' + a.do);
    return N && numOk(a, N) ? T('act_at_' + (N.text || N.key), { act, n: a[N.key] }) : act;
  }
  function bindText(b, inSentence) {               // inSentence: "Bound Dim to on-screen fader 3." (no capital mid-sentence)
    if (!isObj(b)) return T('bind_none');
    if (b.source === 'screen') return T((b.type === 'pad' ? 'bind_pad' : 'bind_fader') + (inSentence ? '_l' : ''), { n: (Number(b.number) || 0) + 1 });
    if (b.source === 'midi') {
      return T('bind_midi', {
        dev: b.device ? String(b.device) : T('any_dev'),
        ch: b.channel ? T('ch_n', { n: b.channel }) : T('any_ch'),
        what: T(b.type === 'note' ? 'note_n' : 'cc_n', { n: b.number }),
      });
    }
    if (b.source === 'osc') return T('bind_osc', { addr: String(b.address || '') });               // (network inputs)
    if (b.source === 'dmx') return T('bind_dmx', { u: b.universe, ch: b.channel });
    if (b.source === 'hand') return handText(b, inSentence);                                        // (hands)
    return T('bind_none');
  }

  // one save at a time: a second call (the unsaved guard's "Save and go on", Unbind) waits for the one in flight,
  // then saves what changed meanwhile
  async function saveControls(quiet) {
    const C = I.ctl;
    if (C.saving && C.inflight) {
      const ok = await C.inflight;
      if (!ok) return false;
      return C.dirty ? saveControls(quiet) : true;
    }
    if (!C.dirty) return true;
    if (Object.keys(C.bad).length) { C.tried = true; C.saveErr = T('fix_first'); renderControls(); return false; }
    if (C.stale && C.file == null) {                // saved elsewhere since this draft began: never overwrite it unasked (with a rev the server says so: saves.js)
      const ok = await host.ask({ title: T('stale_title'), text: T('stale_text'), go: T('stale_go'), danger: true });
      if (!ok) return false;
      C.stale = false;
    }
    C.inflight = saveControlsNow(quiet);
    return C.inflight;
  }
  async function saveControlsNow(quiet) {
    const C = I.ctl;
    const pid = I.pid, seq = ++C.saveSeq, sent = sigCtl(C.list);
    C.looks++;                                       // (an answer on its way is older than this save)
    C.saving = true; C.saveErr = null; renderCtlSave();
    const controls = cleanCtl(C.list);
    try {
      const r = await window.Saves.put({ what: 'controls', rev: C.file, now: (x) => (Array.isArray(x.controls) ? x.controls : null), same: (l) => sigCtl(copyCtl(l)) === sent,
        base: JSON.parse(C.baseSig), list: controls, norm: (l) => cleanCtl(copyCtl(l)),
        send: (rev, controls) => req('PUT', pidPath(pid, 'controls'), rev == null ? { controls } : { controls, rev }) });
      if (pid !== I.pid || seq !== C.saveSeq) return false;
      C.saving = false;
      if (r.kept) { C.stale = true; C.saveErr = window.Saves.kept(); renderCtlSave(); return false; }
      C.ownSave = Date.now();                        // (the revision this save makes is ours: onState adopts it)
      if (r.theirs) { takeControls(r.theirs, r.rev); ctlChanged(); host.toast(r.asked ? window.Saves.took() : T('saved_toast')); return true; }
      const d = r.data;
      C.file = d && d.rev != null ? d.rev : null; C.stale = false;
      C.saved = copyCtl(d && d.controls);
      C.savedSig = C.baseSig = sigCtl(C.saved);
      if (sigCtl(C.list) === sent) { C.list = copyCtl(C.saved); C.gen++; C.tried = false; C.touched = {}; }   // edits made meanwhile stay in the draft
      else if (r.merged) { C.list = copyCtl(window.Saves.merge(JSON.parse(sent), cleanCtl(C.list), cleanCtl(C.saved)).list); C.gen++; }      // (what came from elsewhere joins them)
      ctlChanged();
      if (!quiet || r.merged) host.toast(r.merged ? window.Saves.merged() : T('saved_toast'));
      return true;
    } catch (e) {
      if (seq !== C.saveSeq) return false;
      C.saving = false;
      C.saveErr = errText(e);
      renderCtlSave();
      return false;
    }
  }
  async function askDiscardControls() {
    if (!I.ctl.dirty || I.ctl.saving) return;
    const ok = await host.ask({ title: T('discard_title'), text: T('discard_text'), go: T('discard_go'), danger: true });
    if (ok) { discardControls(); host.toast(T('discarded')); }
  }
  function discardControls() {
    const stale = I.ctl.stale && I.ctl.file == null;  // (network inputs: saved elsewhere meanwhile, so the server's is newer)
    I.ctl.list = copyCtl(I.ctl.saved); I.ctl.gen++; I.ctl.saveErr = null; I.ctl.tried = false; I.ctl.touched = {}; ctlChanged();
    if (stale) loadControls();
  }

  // ---------------------------------------------------------------- Learn
  const learning = () => (I.live && isObj(I.live.learning) ? I.live.learning : null);
  function learningThis(c) {
    const L = learning();
    if (L && L.project === I.pid && L.control === c.id) return true;
    return !!(I.learnFor && I.learnFor.project === I.pid && I.learnFor.control === c.id && !I.learnFor.seen);
  }
  async function startLearn(c) {
    if (I.ctl.dirty || c._new) {
      const ok = await host.ask({ title: T('learn_save_title'), text: T('learn_save_text'), go: T('learn_save_go'), confirm: true });
      if (!ok) return;
      if (!(await saveControls())) return;
      c = I.ctl.list.find((x) => x.id === c.id) || c;
    }
    // ours until the live feed shows another Learn (another control, or the same one started again elsewhere)
    I.learnFor = { project: I.pid, control: c.id, seen: false, started: null, at: Date.now() };
    renderControls();
    try {
      await req('POST', '/api/controls/learn', { project: I.pid, control: c.id });
    } catch (e) {
      I.learnFor = null;
      host.toast(T('learn_err', { msg: errText(e) }), true);
      renderControls();
    }
  }
  async function cancelLearn() {
    I.learnFor = null;
    renderControls();
    try { await req('DELETE', '/api/controls/learn'); } catch (e) { /* it times out by itself */ }
  }
  // live.controls.learned: {project, control, bind, at[, error]}, for 5 s after a Learn ended with a press. The
  // server has saved the bind by then (or undone it: error). Only the Learn this tab started is told about; any
  // learned event for the open project refreshes the saved controls (another tab or browser may have learned).
  function onLearned(L) {
    if (!isObj(L) || L.at == null) { if (I.learnedAt === null) I.learnedAt = ''; return; }   // none now: the next one is news
    const key = String(L.project) + '|' + String(L.control) + '|' + String(L.at);
    if (key === I.learnedAt) return;
    const first = I.learnedAt === null;              // already there when the page loaded: old news
    I.learnedAt = key;
    const F = I.learnFor;
    // ours: same project and control, and not older than the Learn we started (server times, both)
    const mine = !!(F && F.project === L.project && F.control === L.control
      && !(fin(+L.at) && fin(+F.started) && +L.at < +F.started));
    if (mine) I.learnFor = null;
    if (first && !mine) return;
    const failed = typeof L.error === 'string' && L.error;
    const c = I.ctl.list.find((x) => x.id === L.control);
    const nm = c ? ctlName(c) : String(L.control);
    if (mine && failed) host.toast(T('learn_failed', { name: nm, msg: T('server_said', { msg: L.error }) }), true);
    // told once the saved controls (fetched again) still carry that bind; the toast is a live region: said once
    const tell = mine && !failed ? () => {
      I.flash[L.control] = Date.now() + 1400;
      setTimeout(() => updateRows(), 1450);
      host.toast(T('learned', { name: nm, bind: bindText(L.bind, true) }));
    } : null;
    if (L.project === I.pid && I.ctl.loaded && !failed) refreshSaved(L.control, tell ? { bind: L.bind, tell } : null);
    else { if (tell) tell(); renderControls(); }
  }
  // the server changed the saved controls (a Learn): fetch them again. The draft keeps its own edits and takes the
  // new binds of controls whose bind it hadn't changed (and always the one just learned)
  async function refreshSaved(learned, told) {
    const pid = I.pid, gen = I.gen, seq = I.ctl.saveSeq;
    I.ctl.looks++;                                   // (this answer is the one to use, not a look on its way)
    let d;
    try { d = await req('GET', pidPath(pid, 'controls')); } catch (e) { return; }
    // a save of ours started meanwhile: its answer is newer than this one
    if (gen !== I.gen || !I.ctl.loaded || seq !== I.ctl.saveSeq || I.ctl.saving) return;
    const server = copyCtl(d && d.controls);
    if (told) {
      const sc = server.find((x) => x.id === learned);
      if (sc && stable(sc.bind || null) === stable(told.bind || null)) told.tell();
    }
    const before = new Map(I.ctl.saved.map((c) => [c.id, c]));
    const wasDirty = I.ctl.dirty;
    const bare = (l) => sigCtl(copyCtl(l).map((c) => Object.assign(c, { bind: null })));
    // more than a bind moved, now or at an earlier Learn: someone else's change is in there too, so the draft keeps the rev it began from
    const others = wasDirty && ((I.ctl.stale && I.ctl.file != null) || bare(server) !== bare(I.ctl.saved));
    if (!others) I.ctl.file = d && d.rev != null ? d.rev : null;
    I.ctl.saved = server;
    I.ctl.savedSig = sigCtl(server);
    if (!others) I.ctl.baseSig = I.ctl.savedSig;
    if (!wasDirty) I.ctl.list = copyCtl(server);
    else {
      const base = JSON.parse(I.ctl.baseSig);
      for (const c of I.ctl.list) {
        const sc = server.find((x) => x.id === c.id);
        if (!sc) continue;
        const old = before.get(c.id);
        if (c.id === learned || (old && stable(old.bind) === stable(c.bind))) {
          c.bind = sc.bind ? JSON.parse(JSON.stringify(sc.bind)) : null;
          const b = base.find((x) => x.id === c.id);
          if (b) b.bind = c.bind;                        // (not a change of this draft: it is saved already)
        }
      }
      I.ctl.baseSig = stable(base);
    }
    I.ctl.gen++;
    I.ctl.stale = others && I.ctl.file != null; I.ctl.ownSave = Date.now();  // (network inputs: a Learn's save is merged here, not a stranger's)
    ctlChanged(true);
  }
  // Unbind saves at once, like Learn (with the same question first when other changes aren't saved yet)
  async function unbind(c) {
    if (!c.bind) return;
    if (I.ctl.saving) return;
    const others = I.ctl.dirty || c._new;
    if (others) {
      const ok = await host.ask({ title: T('unbind_save_title'), text: T('unbind_save_text'), go: T('unbind_save_go'), confirm: true });
      if (!ok) return;
    }
    const nm = ctlName(c);
    c.bind = null;
    ctlChanged();
    const f = R.ctlList.querySelector('[data-fid="learn:' + CSS.escape(c.id) + '"]');
    if (f) f.focus();
    if (await saveControls(true)) host.toast(T('unbound', { name: nm }));
  }

  // ---------------------------------------------------------------- the on-screen controller
  function faderInput(i, v, final) {
    const s = I.screen;
    s.faders[i] = v;
    s.local[i] = Date.now() + 900;               // the live feed mustn't move the thumb under the pointer
    paintFader(i);
    s.pending[i] = v;
    if (final) { clearTimeout(s.timers[i]); s.timers[i] = 0; sendFader(i); return; }
    if (s.timers[i]) return;
    const wait = Math.max(0, 50 - (Date.now() - s.lastSent[i]));   // about 20 a second while dragging
    s.timers[i] = setTimeout(() => { s.timers[i] = 0; sendFader(i); }, wait);
  }
  async function sendFader(i) {
    const s = I.screen;
    if (s.inflight[i]) return;                   // its answer sends whatever came meanwhile (the last value always goes)
    if (s.pending[i] == null) return;
    const v = s.pending[i];
    s.pending[i] = null;
    s.inflight[i] = true;
    s.lastSent[i] = Date.now();
    try { await req('POST', '/api/controls/screen', { type: 'fader', number: i, value: Math.round(v) / 100 }); s.old = false; }
    catch (e) { if (e.missing) { s.old = true; renderScreenNote(); } }
    finally {
      s.inflight[i] = false;
      if (s.pending[i] != null && !s.timers[i]) {
        const wait = Math.max(0, 50 - (Date.now() - s.lastSent[i]));
        s.timers[i] = setTimeout(() => { s.timers[i] = 0; sendFader(i); }, wait);
      }
    }
  }
  function padSet(i, down) {
    const s = I.screen;
    if (s.pads[i] === down) return;
    s.pads[i] = down;
    s.local[i + 8] = Date.now() + 600;
    paintPad(i);
    s.padChain[i] = (s.padChain[i] || Promise.resolve()).then(() => req('POST', '/api/controls/screen', { type: 'pad', number: i, down })
      .then(() => { s.old = false; })
      .catch((e) => { if (e.missing) { s.old = true; renderScreenNote(); } else if (e.status === 409 && down) host.toast(errText(e), true); }));
  }
  function paintFader(i) {
    const inp = R.faders && R.faders[i];
    if (!inp) return;
    const v = Math.round(I.screen.faders[i]);
    if (document.activeElement !== inp || Number(inp.value) !== v) inp.value = String(v);
    inp.style.setProperty('--val', v + '%');
    inp.setAttribute('aria-valuetext', v + ' %');
    const out = R.faderOuts[i];
    if (out) out.textContent = String(v);
  }
  function paintPad(i) {
    const b = R.pads && R.pads[i];
    if (!b) return;
    b.setAttribute('aria-pressed', String(!!I.screen.pads[i]));
  }

  // ---------------------------------------------------------------- MIDI devices
  async function loadMidi() {
    if (host.remote()) return;
    try {
      const d = await req('GET', '/api/midi');
      I.midi.data = isObj(d) ? d : null; I.midi.err = null; I.midi.old = false;
      if (isObj(d) && isObj(d.seen)) for (const [dev, rows] of Object.entries(d.seen)) noteSeen(dev, rows);
    } catch (e) {
      I.midi.old = e.missing;
      I.midi.err = I.midi.old ? null : (e.status ? errText(e) : null);
    }
    renderMidi();
    renderMidiSummary();
    renderControls();                              // (the pictures, and pad colours in the list once a profile is known)
  }
  function pollMidi() {
    clearTimeout(I.midi.timer);
    // any sub-tab: GET /api/midi also keeps the server's hot-plug watch going while Inputs is open
    if (!I.visible || document.hidden || host.remote()) return;
    loadMidi().finally(() => { I.midi.timer = setTimeout(pollMidi, I.sub === 'midi' ? 1500 : 5000); });
  }
  async function toggleDevice(name) {
    const d = I.midi.data;
    if (!d || I.midi.busy) return;
    const on = new Set((d.devices || []).filter((x) => x && x.enabled).map((x) => String(x.name)));
    if (on.has(name)) on.delete(name); else on.add(name);
    I.midi.busy = true;
    const dev = (d.devices || []).find((x) => x && x.name === name);
    if (dev) dev.enabled = on.has(name);           // shown at once; the answer corrects it
    renderMidi();
    try {
      const r = await req('PUT', '/api/midi', { enabled: Array.from(on) });
      if (isObj(r)) I.midi.data = r;
    } catch (e) {
      host.toast(T('midi_err', { msg: errText(e) }), true);
      await loadMidi();
    } finally { I.midi.busy = false; renderMidi(); renderMidiSummary(); }
  }

  // ---------------------------------------------------------------- People: the sensor and the pose
  function poseFrom(k) {
    const p = isObj(k) ? k : {};
    const la = Array.isArray(p.look_at) && p.look_at.length === 2 && fin(+p.look_at[0]) && fin(+p.look_at[1]) ? [+p.look_at[0], +p.look_at[1]] : null;
    const x = fin(+p.x) ? +p.x : 0, y = fin(+p.y) ? +p.y : 0;
    const yaw = fin(+p.yaw) ? +p.yaw : 0;
    const mode = la ? 'at' : (p.yaw != null ? 'yaw' : 'at');
    const look = la || [x + Math.cos(yaw * Math.PI / 180), y + Math.sin(yaw * Math.PI / 180)];
    return { x, y, mode, lx: look[0], ly: look[1], yaw, mirror: !!p.mirror,
      tx: { x: String(round2(x)), y: String(round2(y)), lx: String(round2(look[0])), ly: String(round2(look[1])), yaw: String(round2(yaw)) } };
  }
  const round2 = (v) => Math.round(v * 100) / 100;
  const copyPose = (p) => Object.assign({}, p, { tx: Object.assign({}, p.tx) });   // never share tx with the saved copy
  const poseSig = (p) => (p ? JSON.stringify([round2(p.x), round2(p.y), p.mode, p.mode === 'at' ? [round2(p.lx), round2(p.ly)] : round2(p.yaw), p.mirror]) : '');
  function poseYaw(p) { return p.mode === 'at' ? Math.atan2(p.ly - p.y, p.lx - p.x) : p.yaw * Math.PI / 180; }
  function validatePose() {
    const p = I.pose.draft, bad = {};
    if (!p) { I.pose.bad = bad; return; }
    for (const k of ['x', 'y', 'lx', 'ly']) {
      if (k[0] === 'l' && p.mode !== 'at') continue;
      const v = parseNum(p.tx[k]);
      if (!fin(v) || Math.abs(v) > 100) bad[k] = T('bad_num');
    }
    if (p.mode === 'yaw') { const v = parseNum(p.tx.yaw); if (!fin(v) || Math.abs(v) > 360) bad.yaw = T('bad_yaw'); }
    if (p.mode === 'at' && !bad.lx && !bad.ly && !bad.x && !bad.y && Math.hypot(p.lx - p.x, p.ly - p.y) < 0.01) bad.lx = T('same_point');
    I.pose.bad = bad;
  }
  function poseChanged(quiet, rebuild) {
    validatePose();
    // a field that isn't a number yet counts as a change too (else it would say "Nothing to save")
    I.pose.dirty = I.pose.loaded && (poseSig(I.pose.draft) !== poseSig(I.pose.saved) || Object.keys(I.pose.bad).length > 0);
    renderPose(rebuild);
    if (plan) plan.invalidate();
    if (host.onDirty) host.onDirty(quiet);
  }
  function poseField(k, raw) {
    const p = I.pose.draft;
    if (!p) return;
    p.tx[k] = raw;
    const v = parseNum(raw);
    if (fin(v)) p[k] = v;
    poseChanged();
  }
  function poseMove(k, x, y) {                     // a drag on the plan
    const p = I.pose.draft;
    if (!p) return;
    x = round2(clamp(x, -100, 100)); y = round2(clamp(y, -100, 100));
    if (k === 'cam') { p.x = x; p.y = y; p.tx.x = String(x); p.tx.y = String(y); }
    else { p.lx = x; p.ly = y; p.tx.lx = String(x); p.tx.ly = String(y); }
    poseChanged(false, true);
  }
  async function savePose() {
    const P = I.pose;
    if (P.saving && P.inflight) {
      const ok = await P.inflight;
      if (!ok) return false;
      return P.dirty ? savePose() : true;
    }
    if (!P.dirty && !P.isDefault) return true;      // (the default pose can be saved as it is: it's then written down)
    if (Object.keys(P.bad).length) { P.saveErr = T('fix_first'); renderPose(); return false; }
    P.inflight = savePoseNow();
    return P.inflight;
  }
  async function savePoseNow() {
    const P = I.pose;
    const d = P.draft;
    const kin = Object.assign({}, isObj(P.sensors.kinect) ? P.sensors.kinect : {});
    delete kin.look_at; delete kin.yaw;
    Object.assign(kin, { x: round2(d.x), y: round2(d.y), mirror: !!d.mirror });
    if (d.mode === 'at') kin.look_at = [round2(d.lx), round2(d.ly)]; else kin.yaw = round2(d.yaw);
    const sensors = Object.assign({}, P.sensors, { kinect: kin });
    const pid = I.pid, seq = ++P.saveSeq, sent = poseSig(d);
    P.saving = true; P.saveErr = null; renderPose();
    try {
      const r = await req('PUT', pidPath(pid, 'sensors'), { sensors });
      if (pid !== I.pid || seq !== P.saveSeq) return false;
      P.saving = false;
      P.sensors = isObj(r && r.sensors) ? r.sensors : sensors;
      P.saved = poseFrom(P.sensors.kinect);
      P.isDefault = false;
      if (poseSig(P.draft) === sent) P.draft = copyPose(P.saved);
      poseChanged(false, true);
      host.toast(T('pose_saved'));
      return true;
    } catch (e) {
      if (seq !== P.saveSeq) return false;
      P.saving = false;
      P.saveErr = errText(e);
      renderPose();
      return false;
    }
  }
  async function askDiscardPose() {
    if (!I.pose.dirty || I.pose.saving) return;
    const ok = await host.ask({ title: T('pose_discard_title'), text: T(I.pose.isDefault ? 'pose_discard_default' : 'pose_discard_text'), go: T('discard_go'), danger: true });
    if (ok) { discardPose(); host.toast(T('discarded')); }
  }
  function discardPose() {
    const P = I.pose;
    if (!P.saved) return;
    P.draft = copyPose(P.saved);
    P.saveErr = null;
    poseChanged(false, true);
  }
  async function loadSensor() {
    try { I.sensor.data = await req('GET', '/api/people/sensor'); I.sensor.at = Date.now(); I.sensor.err = null; }
    catch (e) { I.sensor.err = e.status ? errText(e) : null; }
    renderSensor();
    if (plan) plan.invalidate();
  }
  function pollSensor() {
    clearTimeout(I.sensor.timer);
    if (!I.visible || document.hidden || I.sub !== 'people' || host.remote()) return;
    loadSensor().finally(() => { I.sensor.timer = setTimeout(pollSensor, 1000); });
  }

  // the plan: the open project's tubes (its saved layout) faintly, the camera, what it looks at, the people
  function planModel() {
    const lay = I.layout;
    const tubes = [];
    const counts = {};
    ((lay && lay.tubes) || []).forEach((t) => { if (t && t.name) counts[t.name] = (counts[t.name] || 0) + 1; });
    ((lay && lay.tubes) || []).forEach((t, ti) => {
      if (!t || !Array.isArray(t.xyz) || !t.n) return;
      const n = Math.min(t.n, Math.floor(t.xyz.length / 3));
      if (n < 1) return;
      const pts = [];
      for (let i = 0; i < n; i++) pts.push([+t.xyz[i * 3] || 0, +t.xyz[i * 3 + 1] || 0]);
      const step = Math.max(1, Math.floor(n / 48));
      const geom = [];
      for (let i = 0; i < n; i += step) geom.push(pts[i]);
      if (geom[geom.length - 1] !== pts[n - 1]) geom.push(pts[n - 1]);
      let len = 0;
      for (let i = 1; i < geom.length; i++) len += Math.hypot(geom[i][0] - geom[i - 1][0], geom[i][1] - geom[i - 1][1]);
      const label = (t.name || '') + (counts[t.name] > 1 ? ' · ' + t.output : '');
      tubes.push({ key: String(ti), ti, label, n, pts, geom, len: len || 0.01 });
    });
    const room = lay && isObj(lay.room) && Array.isArray(lay.room.size) ? lay.room : null;
    return { room, tubes };
  }
  function fitPlan() {
    if (!plan) return;
    const m = planModel();
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    const add = (p) => { b[0] = Math.min(b[0], p[0]); b[1] = Math.min(b[1], p[1]); b[2] = Math.max(b[2], p[0]); b[3] = Math.max(b[3], p[1]); };
    if (m.room && m.room.size) { add([0, 0]); add(m.room.size); }
    m.tubes.forEach((t) => t.geom.forEach(add));
    const p = I.pose.draft;
    if (p) { add([p.x, p.y]); if (p.mode === 'at') add([p.lx, p.ly]); }
    if (!isFinite(b[0])) { add([0, 0]); add([5, 4]); }
    plan.fit(b);
  }
  function paintPlan(ctx, view) {
    // the room and its tubes stay in the background here: dim what the plan view drew before us
    ctx.fillStyle = tc('--stage', 0.5); ctx.fillRect(0, 0, view.v.w, view.v.h);
    const p = I.pose.draft;
    const labels = [];                               // drawn last, on a dark backing, clear of each other
    if (p) {
      const yaw = poseYaw(p), c = view.toS([p.x, p.y]);
      const reach = 4.5 * view.v.s, half = 37.5 * Math.PI / 180;    // about what an Azure Kinect sees (narrow mode)
      // the wedge stays inside the room (plus a little): it says what the camera covers here, not beyond the walls
      ctx.save();
      const rb = roomBounds(p);
      if (rb) { const a = view.toS([rb[0], rb[1]]), b = view.toS([rb[2], rb[3]]); ctx.beginPath(); ctx.rect(a[0], a[1], b[0] - a[0], b[1] - a[1]); ctx.clip(); }
      ctx.beginPath(); ctx.moveTo(c[0], c[1]);
      ctx.arc(c[0], c[1], reach, yaw - half, yaw + half);
      ctx.closePath();
      ctx.fillStyle = ACC(0.1); ctx.fill();
      ctx.strokeStyle = ACC(0.5); ctx.lineWidth = 1; ctx.stroke();
      ctx.restore();
      if (p.mode === 'at') {
        const q = view.toS([p.lx, p.ly]);
        ctx.setLineDash([4, 4]); ctx.strokeStyle = ACC(0.8); ctx.beginPath(); ctx.moveTo(c[0], c[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); ctx.setLineDash([]);
        ctx.strokeStyle = ACC(); ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(q[0], q[1], 7, 0, TAU); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(q[0] - 3, q[1]); ctx.lineTo(q[0] + 3, q[1]); ctx.moveTo(q[0], q[1] - 3); ctx.lineTo(q[0], q[1] + 3); ctx.stroke();
        labels.push([T('looks_here'), q[0] + 11, q[1] + 12, ACC()]);
      } else {
        const q = [c[0] + Math.cos(yaw) * 40, c[1] + Math.sin(yaw) * 40];
        ctx.strokeStyle = ACC(); ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(c[0], c[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(q[0], q[1]);
        ctx.lineTo(q[0] - Math.cos(yaw - 0.45) * 9, q[1] - Math.sin(yaw - 0.45) * 9);
        ctx.lineTo(q[0] - Math.cos(yaw + 0.45) * 9, q[1] - Math.sin(yaw + 0.45) * 9);
        ctx.closePath(); ctx.fillStyle = ACC(); ctx.fill();
      }
      // the camera: a red square, turned the way it looks
      ctx.save(); ctx.translate(c[0], c[1]); ctx.rotate(yaw);
      ctx.fillStyle = ACC(); ctx.fillRect(-7, -7, 14, 14);
      ctx.fillStyle = tc('--stage'); ctx.fillRect(2, -3, 4, 6);
      ctx.restore();
      labels.unshift([T('cam') + (p.mirror ? ' ⇋' : ''), c[0] + 12, c[1] - 12, ACC()]);
    }
    // the people the sensor sees (only meaningful while this project is on the lights)
    // a report older than about 1.5 s fades out over a second: those people may have gone
    const S = I.sensor.data;
    const age = isObj(S) && fin(+S.age) ? +S.age + (Date.now() - (I.sensor.at || Date.now())) / 1000 : 0;
    const alpha = age <= 1.5 ? 1 : Math.max(0, 1 - (age - 1.5));
    if (isOn() && isObj(S) && Array.isArray(S.people) && alpha > 0) {
      for (const q of S.people) {
        if (!q || !fin(+q.x) || !fin(+q.y)) continue;
        const s = view.toS([+q.x, +q.y]);
        ctx.fillStyle = tc('--stage-text', 0.9 * alpha); ctx.beginPath(); ctx.arc(s[0], s[1], 6, 0, TAU); ctx.fill();
        ctx.strokeStyle = tc('--stage', alpha); ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(s[0], s[1], 6, 0, TAU); ctx.stroke();
      }
    }
    const boxes = [];
    for (const [text, x, y, colour] of labels) boxes.push(label(ctx, view, text, x, y, colour, boxes));
  }
  // the room (or the tubes, with the camera) plus half a metre: where the wedge may be drawn
  function roomBounds(p) {
    const m = planModel(), b = [Infinity, Infinity, -Infinity, -Infinity];
    const add = (q) => { b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[0]); b[3] = Math.max(b[3], q[1]); };
    if (m.room && m.room.size) { add([0, 0]); add(m.room.size); }
    m.tubes.forEach((t) => t.geom.forEach(add));
    if (!isFinite(b[0])) return null;
    if (p) add([p.x, p.y]);
    return [b[0] - 0.5, b[1] - 0.5, b[2] + 0.5, b[3] + 0.5];
  }
  // a label on a dark backing (it sits over the tube names); moved down past labels already drawn -> its box
  function label(ctx, view, text, x, y, colour, others) {
    ctx.font = tf('text', 13, 600); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    const w = ctx.measureText(text).width, h = 16;
    x = clamp(x, 4, Math.max(4, view.v.w - w - 8)); y = clamp(y, 10, Math.max(10, view.v.h - 10));
    const hit = (yy) => (others || []).some((o) => x - 3 < o[0] + o[2] && x + w + 3 > o[0] && yy - h / 2 < o[1] + o[3] && yy + h / 2 > o[1]);
    for (let k = 0; k < 4 && hit(y); k++) y = clamp(y + h + 2, 10, Math.max(10, view.v.h - 10));
    ctx.fillStyle = tc('--stage', 0.82); ctx.fillRect(x - 3, y - h / 2, w + 6, h);
    ctx.fillStyle = colour; ctx.fillText(text, x, y);
    return [x - 3, y - h / 2, w + 6, h];
  }
  let drag = null;
  function planPointer(type, e, sx, sy) {
    const p = I.pose.draft;
    if (type === 'down') {
      if (!p || host.remote()) return 'pan';
      const c = plan.toS([p.x, p.y]);
      const q = p.mode === 'at' ? plan.toS([p.lx, p.ly]) : null;
      if (Math.hypot(sx - c[0], sy - c[1]) < 14) { drag = 'cam'; return true; }
      if (q && Math.hypot(sx - q[0], sy - q[1]) < 14) { drag = 'look'; return true; }
      return 'pan';
    }
    if (type === 'move' && drag) { const w = plan.toW(sx, sy); poseMove(drag, w[0], w[1]); return false; }
    if (type === 'up') { drag = null; return false; }
    if (type === 'hover' && p) {
      const c = plan.toS([p.x, p.y]);
      const q = p.mode === 'at' ? plan.toS([p.lx, p.ly]) : null;
      const over = Math.hypot(sx - c[0], sy - c[1]) < 14 || (q && Math.hypot(sx - q[0], sy - q[1]) < 14);
      plan.setCursor(over ? 'move' : 'grab');
    }
    return false;
  }

  // ---------------------------------------------------------------- building
  function build() {
    const v = $('view-inputs');
    R.view = v;
    R.heading = el('h2', { class: 'view-title', id: 'inpHeading' });
    R.subs = el('div', { class: 'seg view-switch', role: 'group', id: 'inpSubs' },
      SUBS.map((s) => el('a', { class: 'seg-link', href: s === 'controls' ? '#inputs' : '#inputs/' + s, 'data-sub': s },
        el('span', { class: 'seg-text' }), el('span', { class: 'seg-dirty', hidden: true }))));
    R.remote = el('p', { class: 'panel-intro', hidden: true });
    R.notOn = el('p', { class: 'banner inp-noton', hidden: true });
    R.old = el('p', { class: 'form-error inp-old', role: 'alert', hidden: true });
    // Night: actions can't change the lights (the server says so per press: live.controls.blocked)
    R.nightText = el('span', { class: 'inp-night-text' });
    R.nightBtn = el('button', { type: 'button', class: 'btn btn-small inp-night-btn', onclick: lightUp });
    R.night = el('div', { class: 'live-notice inp-night', role: 'status', hidden: true }, R.nightText, R.nightBtn,
      R.nightOff = el('button', { type: 'button', class: 'btn btn-small', onclick: nightOff }));
    v.append(el('header', { class: 'view-head' }, R.heading, R.subs), R.remote, R.notOn, R.night, R.old);
    buildCam();                                     // (hands: Inputs › Camera, and the "camera is on" notice)
    v.append(R.camAway);

    // ---- Controls
    R.ctlIntro = el('p', { class: 'panel-intro inp-intro' });
    R.ctlState = el('span', { class: 'save-state', 'aria-live': 'polite' });
    R.ctlDiscard = el('button', { type: 'button', class: 'btn btn-small btn-ghost', onclick: askDiscardControls });
    R.ctlSave = el('button', { type: 'button', class: 'btn btn-small btn-primary', onclick: () => saveControls() });
    R.ctlSaveErr = el('p', { class: 'form-error map-save-err', role: 'alert', hidden: true });
    R.ctlSaveNote = el('p', { class: 'hint map-save-err', role: 'status', hidden: true });
    R.ctlTitle = el('h3', { class: 'sub-title', id: 'inpCtlTitle' });
    R.ctlLoading = el('p', { class: 'hint', hidden: true });
    R.ctlErr = el('p', { class: 'form-error', role: 'alert', hidden: true }, el('span'), ' ',
      el('button', { type: 'button', class: 'link-btn', onclick: () => { I.ctl.err = null; render(); loadControls(); } }));
    R.ctlList = el('ul', { class: 'inp-ctl-list', 'aria-labelledby': 'inpCtlTitle' });
    R.ctlNone = el('p', { class: 'hint', hidden: true });
    R.newBtn = el('button', { type: 'button', class: 'btn btn-small', onclick: newControl }, svg('i-plus'), ' ', el('span', { class: 'inp-new-text' }));
    R.actNote = el('p', { class: 'hint inp-act-note' });
    R.midiSum = el('p', { class: 'hint inp-midi-sum' }, el('span'), ' ', el('a', { href: '#inputs/midi', class: 'inp-link' }));
    R.screenTitle = el('h3', { class: 'sub-title', id: 'inpScreenTitle' });
    R.screenIntro = el('p', { class: 'hint' });
    R.screenNote = el('p', { class: 'form-error', role: 'alert', hidden: true });
    R.fadersTitle = el('h4', { class: 'mini-title', id: 'inpFadersTitle' });
    R.padsTitle = el('h4', { class: 'mini-title', id: 'inpPadsTitle' });
    R.faders = []; R.faderOuts = []; R.faderLabels = []; R.pads = []; R.padLabels = [];
    const faderBox = el('div', { class: 'inp-faders', role: 'group', 'aria-labelledby': 'inpFadersTitle' });
    for (let i = 0; i < 8; i++) {
      const inp = el('input', { type: 'range', class: 'inp-fader', 'data-slider': 'fader', min: '0', max: '100', step: '1', value: '0', id: 'inpFader' + i });
      inp.addEventListener('input', () => faderInput(i, Number(inp.value), false));
      inp.addEventListener('change', () => faderInput(i, Number(inp.value), true));
      const out = el('output', { class: 'inp-fader-val', for: 'inpFader' + i, text: '0' });
      const lab = el('span', { class: 'inp-screen-label' });
      R.faders.push(inp); R.faderOuts.push(out); R.faderLabels.push(lab);
      faderBox.append(el('div', { class: 'inp-fader-col' }, out, inp, el('span', { class: 'inp-screen-n', 'aria-hidden': 'true', text: String(i + 1) }), lab));
    }
    const padBox = el('div', { class: 'inp-pads', role: 'group', 'aria-labelledby': 'inpPadsTitle', 'aria-describedby': 'inpPadHint' });
    for (let i = 0; i < 8; i++) {
      const lab = el('span', { class: 'inp-screen-label' });
      const b = el('button', { type: 'button', class: 'inp-pad', 'aria-pressed': 'false' }, el('span', { class: 'inp-pad-n', text: String(i + 1) }), lab);
      b.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; e.preventDefault(); b.focus({ preventScroll: true }); try { b.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ } padSet(i, true); });
      const up = () => padSet(i, false);
      b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', up);
      b.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.ctrlKey && !e.altKey && !e.metaKey) { e.preventDefault(); if (!e.repeat) padSet(i, true); } });
      b.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); padSet(i, false); } });
      b.addEventListener('blur', up);
      b.addEventListener('click', (e) => e.preventDefault());
      b.addEventListener('contextmenu', (e) => e.preventDefault());
      R.pads.push(b); R.padLabels.push(lab);
      padBox.append(b);
    }
    R.padHint = el('p', { class: 'hint', id: 'inpPadHint' });
    R.picsTitle = el('h3', { class: 'sub-title', id: 'inpPicsTitle' });
    R.picsIntro = el('p', { class: 'hint mp-intro' });
    R.picsNone = el('p', { class: 'hint', hidden: true }, el('span'), el('a', { href: '#inputs/midi', class: 'inp-link' }));
    R.picList = el('div', { class: 'mp-list' });
    R.pics = el('section', { class: 'mp', 'aria-labelledby': 'inpPicsTitle', hidden: true }, R.picsTitle, R.picsIntro, R.picsNone, R.picList);
    R.secControls = el('section', { class: 'inp-sec inp-controls', 'data-sec': 'controls' },
      el('div', { class: 'map-bar inp-bar' }, R.ctlIntro, el('div', { class: 'map-save' }, R.ctlState, R.ctlDiscard, R.ctlSave)),
      R.ctlSaveErr, R.ctlSaveNote,
      el('div', { class: 'inp-grid' },
        el('div', { class: 'inp-left' }, R.ctlTitle, R.ctlLoading, R.ctlErr, R.ctlList, R.ctlNone, R.newBtn, R.actNote, R.midiSum),
        el('section', { class: 'inp-screen', 'aria-labelledby': 'inpScreenTitle' }, R.screenTitle, R.screenIntro, R.screenNote,
          R.fadersTitle, faderBox, R.padsTitle, padBox, R.padHint)),
      R.pics);

    // ---- MIDI
    R.midiIntro = el('p', { class: 'panel-intro' });
    R.midiNote = el('p', { class: 'hint inp-midi-note', hidden: true });
    R.midiErr = el('p', { class: 'form-error', role: 'alert', hidden: true });
    R.midiDevTitle = el('h3', { class: 'sub-title', id: 'inpDevTitle' });
    R.midiDevs = el('ul', { class: 'devices inp-devs', 'aria-labelledby': 'inpDevTitle' });
    R.midiRecentTitle = el('h3', { class: 'sub-title', id: 'inpRecentTitle' });
    R.midiRecent = el('div', { class: 'inp-recent' });
    R.secMidi = el('section', { class: 'inp-sec inp-midi', 'data-sec': 'midi' }, R.midiIntro, R.midiNote, R.midiErr,
      el('div', { class: 'inp-midi-grid' },
        el('div', null, R.midiDevTitle, R.midiDevs),
        el('div', null, R.midiRecentTitle, R.midiRecent)));

    // ---- People
    R.pplIntro = el('p', { class: 'panel-intro' });
    R.sensorTitle = el('h3', { class: 'sub-title' });
    R.sensorText = el('p', { class: 'inp-sensor-text', 'aria-live': 'off' });
    R.sensorInfo = el('dl', { class: 'facts inp-sensor-info' });
    R.sensorWhere = el('p', { class: 'hint' });
    R.download = el('a', { class: 'btn btn-small btn-ghost inp-download', href: '/kinect_sender.py', download: 'kinect_sender.py' });
    R.downloadHint = el('p', { class: 'hint' });
    R.poseTitle = el('h3', { class: 'sub-title', id: 'inpPoseTitle' });
    R.poseState = el('span', { class: 'save-state', 'aria-live': 'polite' });
    R.poseDiscard = el('button', { type: 'button', class: 'btn btn-small btn-ghost', onclick: askDiscardPose });
    R.poseSave = el('button', { type: 'button', class: 'btn btn-small btn-primary', onclick: () => savePose() });
    R.poseSaveErr = el('p', { class: 'form-error', role: 'alert', hidden: true });
    R.poseDefault = el('p', { class: 'hint inp-pose-default', hidden: true });
    R.poseForm = el('div', { class: 'inp-pose-form' });
    R.poseLoading = el('p', { class: 'hint', hidden: true });
    R.planTitle = el('h3', { class: 'sub-title' });
    R.planBox = el('div', { class: 'plan-box inp-plan' });
    R.planNote = el('p', { class: 'hint' });
    R.secPeople = el('section', { class: 'inp-sec inp-people', 'data-sec': 'people' }, R.pplIntro,
      el('div', { class: 'inp-ppl-grid' },
        el('div', { class: 'inp-ppl-left' },
          el('section', { class: 'inp-sensor' }, R.sensorTitle, R.sensorText, R.sensorInfo, R.sensorWhere, R.download, R.downloadHint),
          el('section', { class: 'inp-pose', 'aria-labelledby': 'inpPoseTitle' }, R.poseTitle, R.poseLoading, R.poseForm,
            R.poseSaveErr, R.poseDefault, el('div', { class: 'map-save inp-pose-save' }, R.poseState, R.poseDiscard, R.poseSave))),
        el('section', { class: 'inp-ppl-plan' }, R.planTitle, R.planBox, R.planNote)));

    // ---- Music
    R.musIntro = el('p', { class: 'panel-intro' });
    R.levelLabel = el('span', { class: 'inp-mus-label', id: 'inpLevelLabel' });
    R.levelFill = el('span', { class: 'inp-level-fill' });
    // a meter screen readers can read (its value in steps of 5 %, so it isn't rewritten ten times a second)
    R.levelBar = el('span', { class: 'inp-level', role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0', 'aria-valuetext': T('level_v', { n: 0 }), 'aria-labelledby': 'inpLevelLabel' }, R.levelFill);
    R.tempoLabel = el('span', { class: 'inp-mus-label' });
    R.tempo = el('span', { class: 'inp-mus-value' });
    R.sourceLabel = el('span', { class: 'inp-mus-label' });
    R.source = el('span', { class: 'inp-mus-value' });
    // which microphone (GET /api/sound); not in an installation that hears through its light cube
    R.micLabel = el('label', { class: 'inp-mus-label', for: 'inpMic' });
    R.mic = el('select', { id: 'inpMic', class: 'inp-mic', 'aria-describedby': 'inpMicNote inpMicErr', onchange: (e) => chooseMic(e.target.value || null) });
    R.micNote = el('p', { class: 'hint', id: 'inpMicNote', hidden: true });
    R.micErr = el('p', { class: 'form-error', id: 'inpMicErr', role: 'alert', hidden: true });
    R.levelNone = el('span', { class: 'hint', hidden: true });
    R.secMusic = el('section', { class: 'inp-sec inp-music', 'data-sec': 'music' }, R.musIntro,
      el('dl', { class: 'inp-mus' },
        R.micRow = el('div', { class: 'inp-mus-row', hidden: true }, el('dt', null, R.micLabel), el('dd', null, R.mic, R.micNote, R.micErr)),
        el('div', { class: 'inp-mus-row' }, el('dt', null, R.levelLabel), el('dd', null, R.levelBar, R.levelNone)),
        R.tempoRow = el('div', { class: 'inp-mus-row' }, el('dt', null, R.tempoLabel), el('dd', null, R.tempo)),
        R.sourceRow = el('div', { class: 'inp-mus-row' }, el('dt', null, R.sourceLabel), el('dd', null, R.source))));

    buildNet();                                     // (network inputs)
    v.append(R.secControls, R.secMidi, R.secNet, R.secCam, R.secPeople, R.secMusic);

    if (window.Mapping && window.Mapping.createPlanView) {
      plan = window.Mapping.createPlanView(R.planBox, {
        focusable: false, getModel: planModel, colour: () => tc('--stage-text', 0.28),
        paint: paintPlan, onFirstSize: () => fitPlan(), onPointer: planPointer,
      });
      plan.canvas.setAttribute('role', 'img');
    }
  }

  // ---------------------------------------------------------------- rendering
  function render() {
    if (!R.view) return;
    R.heading.textContent = T('title');
    renderSubs();
    const remote = host.remote();
    R.remote.hidden = !remote;
    R.remote.textContent = T('remote');
    R.subs.hidden = remote;
    const sub = remote ? 'music' : I.sub;
    R.secControls.hidden = sub !== 'controls';
    R.secMidi.hidden = sub !== 'midi';
    R.secNet.hidden = sub !== 'network';
    R.secPeople.hidden = sub !== 'people';
    R.secCam.hidden = sub !== 'camera';
    R.secMusic.hidden = sub !== 'music';
    R.view.dataset.sub = sub;
    const other = !remote && !isOn() && (sub === 'controls' || sub === 'people');
    R.notOn.hidden = !other;
    if (other) R.notOn.textContent = T(sub === 'people' ? 'not_on_people' : 'not_on', { on: nameOf(onLights()), open: nameOf(openId()) });
    renderNight();
    const old = !remote && ((sub === 'controls' && I.ctl.old) || (sub === 'midi' && I.midi.old) || (sub === 'people' && I.pose.old) || (sub === 'network' && I.net.old) || (sub === 'camera' && I.cam.hj.old));
    R.old.hidden = !old;
    R.old.textContent = T('too_old');
    renderControls();
    renderScreen();
    renderMidi();
    renderMidiSummary();
    renderNet();
    renderCam();
    renderCamAway();
    renderPeople();
    renderMusic();
  }
  function renderSubs() {
    R.subs.setAttribute('aria-label', T('sections'));
    const dirty = { controls: I.ctl.dirty, people: I.pose.dirty, network: I.net.dirty, camera: I.cam.room.dirty };
    for (const a of R.subs.querySelectorAll('.seg-link')) {
      a.querySelector('.seg-text').textContent = T('sec_' + a.dataset.sub);
      const dm = a.querySelector('.seg-dirty');
      dm.hidden = !dirty[a.dataset.sub];
      dm.title = T('unsaved');
      dm.replaceChildren(el('span', { class: 'sr-only', text: ' (' + T('unsaved').toLowerCase() + ')' }));
      if (a.dataset.sub === I.sub) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    }
    subsScroll();
  }
  // narrow windows: the tabs scroll sideways; the current one is brought into view and a fade marks more on the right
  function subsScroll() {
    const nav = R.subs;
    if (!nav.dataset.scroll) { nav.dataset.scroll = '1'; nav.addEventListener('scroll', subsMore, { passive: true }); window.addEventListener('resize', subsMore); }
    const cur = nav.querySelector('[aria-current="page"]');
    if (cur && nav.scrollWidth > nav.clientWidth + 1 && nav.offsetParent) {
      const a = cur.offsetLeft - nav.offsetLeft, b = a + cur.offsetWidth;   // (scrolls only the bar, never the page)
      if (a < nav.scrollLeft) nav.scrollLeft = a;
      else if (b > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = b - nav.clientWidth;
    }
    subsMore();
  }
  function subsMore() {
    const nav = R.subs, right = nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 2, left = nav.scrollLeft > 2;
    nav.classList.toggle('is-more', right && !left); nav.classList.toggle('is-less', left && !right); nav.classList.toggle('is-both', left && right);
  }

  // ---- Controls
  function renderCtlSave() {
    const C = I.ctl, invalid = Object.keys(C.bad).length > 0;
    R.ctlState.textContent = C.saving ? T('saving') : C.dirty ? T('unsaved') : T('saved');
    R.ctlState.classList.toggle('is-dirty', C.dirty);
    R.ctlSave.textContent = T('save');
    R.ctlDiscard.textContent = T('discard');
    const can = C.dirty && !C.saving && !invalid;
    R.ctlSave.setAttribute('aria-disabled', can ? 'false' : 'true');
    R.ctlSave.title = can ? '' : C.saving ? T('saving') : invalid ? T('fix_first') : T('nothing_save');
    R.ctlDiscard.setAttribute('aria-disabled', C.dirty && !C.saving ? 'false' : 'true');
    R.ctlDiscard.title = C.dirty ? '' : T('nothing_save');
    R.ctlSaveErr.hidden = !C.saveErr;
    R.ctlSaveErr.textContent = C.saveErr ? T('save_err', { msg: C.saveErr }) : '';
    R.ctlSaveNote.hidden = !(C.stale && C.dirty) || !!C.saveErr;
    R.ctlSaveNote.textContent = R.ctlSaveNote.hidden ? '' : window.Saves.note(true);
    R.ctlState.closest('.map-save').hidden = !C.loaded;
    renderSubs();
  }
  function renderControls() {
    if (!R.view) return;
    const C = I.ctl;
    R.ctlIntro.textContent = T('intro_controls');
    R.ctlTitle.textContent = T('list_title');
    R.ctlLoading.hidden = C.loaded || !!C.err || C.old;
    R.ctlLoading.textContent = T('loading');
    R.ctlErr.hidden = !C.err;
    R.ctlErr.firstChild.textContent = C.err ? T('load_err', { msg: C.err }) : '';
    R.ctlErr.querySelector('button').textContent = T('retry');
    R.ctlNone.hidden = !C.loaded || C.list.length > 0;
    R.ctlNone.textContent = T('none');
    R.newBtn.hidden = !C.loaded;
    R.newBtn.querySelector('.inp-new-text').textContent = T('new_control');
    R.newBtn.setAttribute('aria-disabled', C.list.length >= 64 ? 'true' : 'false');
    R.newBtn.title = C.list.length >= 64 ? T('max_controls') : '';
    R.actNote.textContent = T('act_note');
    R.actNote.hidden = !C.list.some((c) => c.action);
    renderCtlSave();
    const fx = effectList();
    const L = learning();
    // what the rows are built from (errors, names, the highlight and live values are updated in place, so a
    // tick of the live feed never rebuilds a row under the keyboard)
    const sig = host.lang() + C.gen + JSON.stringify(C.list.map((c) => [c.id, c.kind, c.action, c.bind, learningThis(c), !!padLightOf(c)]))
      + JSON.stringify(fx) + JSON.stringify(Object.keys(I.bindOpen).map((k) => [k, I.bindOpen[k].src, I.bindOpen[k].err || '']))
      + C.savedSig + stable(I.net.saved)             // (network inputs: "not saved yet", universes no input hears)
      + JSON.stringify(Object.keys(I.handOpen).map((k) => [k, I.handOpen[k].what, I.handOpen[k].what === 'gesture' ? I.handOpen[k].gesture : '', I.handOpen[k].err || '', !!(I.handLearn && I.handLearn.cid === k)]))
      + JSON.stringify(I.cam.hj.saved.gestures.map((g) => [g.id, g.name]))   // (hands: the form, Learn, trained names)
      + JSON.stringify([I.proj.data, I.proj.old]);   // (projection: the scenes, surfaces and feeds the actions pick)
    if (R.ctlList.dataset.sig !== sig) {
      R.ctlList.dataset.sig = sig;
      const fid = document.activeElement && R.ctlList.contains(document.activeElement) ? document.activeElement.dataset.fid : null;
      R.ctlList.replaceChildren(...C.list.map((c) => ctlRow(c, fx)));
      if (fid) {
        const f = R.ctlList.querySelector('[data-fid="' + CSS.escape(fid) + '"]')
          || R.ctlList.querySelector('[data-fid="' + CSS.escape(fid.replace(/^(cancel|learn):/, (m, a) => (a === 'cancel' ? 'learn:' : 'cancel:'))) + '"]');
        if (f) f.focus({ preventScroll: true });
      }
    }
    updateRows();
    paintMeters();
    renderPics();
    paintPadLive();
  }
  function ctlRow(c, fx) {
    const nm = ctlName(c);
    const id = c.id;
    const nameErr = I.ctl.bad['name:' + id], fxErr = shownErr('fx:' + id);
    const lt = learningThis(c);
    const flash = (I.flash[id] || 0) > Date.now();
    const nameIn = el('input', { type: 'text', class: 'inp-name', maxlength: '60', autocomplete: 'off', value: c.name, 'data-fid': 'n:' + id,
      'aria-label': T('name_of', { name: nm }), 'aria-invalid': nameErr ? 'true' : 'false', 'aria-describedby': 'inpErrN-' + id,
      oninput: (e) => { c.name = e.target.value; validate(); I.ctl.dirty = sigCtl(I.ctl.list) !== I.ctl.savedSig; updateRows(); renderCtlSave(); renderScreenLabels(); } });
    nameIn.addEventListener('change', () => ctlChanged());
    const kind = el('select', { class: 'inp-kind', 'data-fid': 'k:' + id, 'aria-label': T('kind_of', { name: nm }), onchange: (e) => setKind(c, e.target.value) },
      el('option', { value: 'fader', selected: c.kind === 'fader', text: T('fader') }), el('option', { value: 'button', selected: c.kind === 'button', text: T('button') }));
    const meter = el('span', { class: 'inp-meter', 'aria-hidden': 'true', 'data-meter': id }, el('span', { class: 'inp-meter-fill' }));
    const del = el('button', { type: 'button', class: 'icon-only icon-danger inp-del', 'data-fid': 'd:' + id, 'aria-label': T('delete_of', { name: nm }), title: T('delete_of', { name: nm }),
      onclick: () => deleteControl(c) }, svg('i-trash'));
    const groups = ACTS[c.kind === 'fader' ? 'fader' : 'button'];
    const cur = c.action ? c.action.do : '';
    const actSel = el('select', { class: 'inp-act', 'data-fid': 'a:' + id, 'aria-label': T('action_of', { name: nm }), onchange: (e) => setAction(c, e.target.value) },
      groups.map(([label, acts]) => {
        const opts = acts.map((a) => el('option', { value: a, selected: a === cur, text: T('act_' + (a || 'none')) }));
        return label ? [el('optgroup', { label: T(label) }, opts)] : opts;
      }).flat(),
      cur && !groups.some((g) => g[1].includes(cur)) ? el('option', { value: cur, selected: true, text: cur }) : null);
    let fxSel = null;
    if (cur === 'play') {
      const want = c.action.fx || '';
      const known = fx.some((f) => f.id === want);
      fxSel = el('select', { class: 'inp-fx', 'data-fid': 'f:' + id, 'aria-label': T('play_fx_of', { name: nm }), 'aria-invalid': fxErr ? 'true' : 'false',
        'aria-describedby': 'inpErrF-' + id, onchange: (e) => { c.action = { do: 'play', fx: e.target.value }; ctlChanged(); } },
      el('option', { value: '', selected: !want, text: T('pick_fx') }),
      // the project's own effects, then the built-in ones
      [['og_yours', fx.filter((f) => !f.builtin)], ['og_builtin', fx.filter((f) => f.builtin)]].filter((g) => g[1].length).map((g) =>
        el('optgroup', { label: T(g[0]) }, g[1].map((f) => el('option', { value: f.id, selected: f.id === want, text: f.name })))),
      want && !known ? el('option', { value: want, selected: true, text: T('fx_missing', { id: want }) }) : null);
      // its error shows once you leave it empty (or press Save), not the moment Plays an effect is picked
      fxSel.addEventListener('blur', () => { if (I.ctl.bad['fx:' + id]) { I.ctl.touched['fx:' + id] = true; updateRows(); } });
    }
    const learnBtn = lt
      ? el('button', { type: 'button', class: 'btn btn-small btn-primary inp-learn', 'data-fid': 'cancel:' + id, 'aria-label': T('cancel_learn_of', { name: nm }), onclick: cancelLearn }, T('cancel'))
      : el('button', { type: 'button', class: 'btn btn-small inp-learn', 'data-fid': 'learn:' + id, 'aria-label': T('learn_of', { name: nm }), onclick: () => startLearn(c) }, T('learn'));
    const unbindBtn = c.bind ? el('button', { type: 'button', class: 'link-btn inp-unbind', 'data-fid': 'u:' + id, 'aria-label': T('unbind_of', { name: nm }),
      onclick: () => unbind(c) }, T('unbind')) : null;
    const typeBtn = el('button', { type: 'button', class: 'link-btn inp-unbind inp-type', 'data-fid': 'ty:' + id, 'aria-expanded': I.bindOpen[id] ? 'true' : 'false',
      'aria-label': T('bind_type_of', { name: nm }), onclick: () => toggleBindForm(c) }, T('bind_type'));   // (network inputs)
    const handBtn = el('button', { type: 'button', class: 'link-btn inp-unbind inp-type', 'data-fid': 'hb:' + id, 'aria-expanded': I.handOpen[id] ? 'true' : 'false',
      'aria-label': T('bind_hand_of', { name: nm }), onclick: () => toggleHandForm(c) }, T('bind_hand_btn'));   // (hands)
    const handLearning = !!(I.handLearn && I.handLearn.cid === id);      // (Learn from the hand marks it the same way)
    return el('li', { class: 'inp-ctl' + (lt || handLearning ? ' is-learning' : '') + (flash ? ' is-learned' : '') + (I.showId === id ? ' is-shown' : ''), 'data-id': id },
      el('div', { class: 'inp-ctl-main' }, nameIn, kind, meter, del),
      el('p', { class: 'form-error inp-err', id: 'inpErrN-' + id, hidden: !nameErr, text: nameErr || '' }),
      // Learn last, so it stays put whether Unbind is there or not
      el('div', { class: 'inp-ctl-bind' }, el('span', { class: 'inp-bind-text' + (c.bind ? '' : ' is-none'), text: bindText(c.bind) }),
        el('span', { class: 'inp-bind-btns' }, typeBtn, handBtn, unbindBtn, learnBtn)),
      bindExtras(c),
      I.bindOpen[id] ? bindForm(c, nm) : null,
      I.handOpen[id] ? handForm(c, nm) : null,
      el('p', { class: 'inp-last', 'data-last': id, hidden: true }),
      (() => {                                      // Night stopped this control a moment ago (live.controls.blocked)
        const on = !!I.blocked && String(I.blocked.control) === id;
        return el('p', { class: 'inp-blocked', 'data-blocked': id, hidden: !on, text: on ? T(I.blocked.reason === 'show' ? 'show_owns' : 'blocked', { name: nm }) : '' });
      })(),
      lt ? el('p', { class: 'inp-listening', role: 'status', text: T('listening') }) : null,
      cur === 'slot_level' ? el('p', { class: 'inp-wait', 'data-wait': id, 'data-help': 'inputs.wait_to', hidden: true }) : null,   // (live.controls.waiting)
      el('div', { class: 'inp-ctl-act' }, actSel, fxSel, cur === 'layer' ? layerSelect(c, nm) : null, cur === 'flash' ? flashFields(c, nm) : null,
        numOf(cur) ? placeSelect(c, nm, fxErr) : null, PROJ_ACTS.includes(cur) ? projFields(c, nm) : null),
      PROJ_ACTS.includes(cur) ? projNote(c) : null,
      cur === 'scene_next' ? stepsEditor(c, nm) : null,
      cur === 'flash' ? el('p', { class: 'hint inp-flash-hint', text: T('flash_hint') }) : null,
      cur === 'flash' ? el('p', { class: 'inp-flash-idle', hidden: !flashIdle(), text: flashIdle() ? T('flash_calm_on', { project: flashIdle() }) : '' }) : null,
      cur === 'pick' ? pickEditor(c, fx, nm) : null,
      fxSel || numOf(cur) || PROJ_ACTS.includes(cur) ? el('p', { class: 'form-error inp-err', id: 'inpErrF-' + id, hidden: !fxErr, text: fxErr || '' }) : null,
      (() => {                                      // a pad with lights on a known controller: its colours
        const pl = padLightOf(c);
        return pl ? el('div', { class: 'inp-ctl-pad' }, el('span', { class: 'inp-pad-on', text: T('pad_row', { dev: pl.p.name }) }), colourFields(c, pl.light, 'row:', true)) : null;
      })());
  }
  // the place or page of a cue-list action (projects._slot_action)
  function placeSelect(c, nm, err) {
    const N = numOf(c.action.do), t = N.text || N.key, ok = numOk(c.action, N);
    return el('select', { class: 'inp-act inp-place', 'data-fid': 'pl:' + c.id, 'aria-label': T(t + '_of', { name: nm }), 'aria-invalid': err ? 'true' : 'false', 'aria-describedby': 'inpErrF-' + c.id,
      onchange: (e) => { c.action = { do: c.action.do, [N.key]: Number(e.target.value) }; I.ctl.touched['fx:' + c.id] = true; ctlChanged(); } },
    ok ? null : el('option', { value: '', selected: true, text: T('pick_' + t) }),
    Array.from({ length: N.most }, (_, i) => el('option', { value: String(i + 1), selected: ok && c.action[N.key] === i + 1, text: T(t + '_n', { n: i + 1 }) })));
  }
  // the flash action's colour and level (projects._flash_action checks them; saved only where Calm can be off)
  // the project on the lights, by name, when it is this one and its Calm is on (its flash buttons do nothing now)
  function flashIdle() {
    const S = host.state();
    return S && S.project && S.project.id === I.pid && S.calm !== false ? (S.project.name || S.project.id) : '';
  }
  function syncFlashIdle() {                        // (onState: Calm or the project on the lights changed; in place)
    const who = flashIdle();
    for (const n of document.querySelectorAll('.inp-flash-idle')) {
      n.hidden = !who;
      n.textContent = who ? T('flash_calm_on', { project: who }) : '';
    }
  }
  function flashFields(c, nm) {
    const a = c.action;
    const col = /^#[0-9a-f]{6}$/i.test(String(a.color || '')) ? String(a.color).toLowerCase() : '#ffffff';   // colour-ok: the flash's light colour
    const lvl = Number.isFinite(a.level) ? Math.round(Math.min(1, Math.max(0, a.level)) * 100) : 100;
    return el('span', { class: 'inp-flash' },
      el('input', { type: 'color', class: 'inp-flash-col', value: col, 'data-fid': 'fc:' + c.id, 'aria-label': T('flash_color_of', { name: nm }),
        onchange: (e) => { c.action = Object.assign({}, c.action, { color: e.target.value.toLowerCase() }); ctlChanged(); } }),
      el('label', { class: 'inp-flash-lvl' }, el('span', { text: T('flash_level') }),
        el('input', { type: 'number', class: 'inp-num', min: '0', max: '100', step: '1', value: String(lvl), inputmode: 'numeric', 'data-fid': 'fl:' + c.id,
          'aria-label': T('flash_level_of', { name: nm }),
          onchange: (e) => {
            const v = Math.round(Number(e.target.value));
            const ok = Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 100;
            e.target.value = String(ok);
            c.action = Object.assign({}, c.action, { level: ok / 100 }); ctlChanged();
          } })));
  }
  // a field error shows at once for names; for the effect to play once the field was left empty or Save pressed
  function shownErr(k) {
    const e = I.ctl.bad[k];
    if (!e) return '';
    return k.startsWith('fx:') && !I.ctl.tried && !I.ctl.touched[k] ? '' : e;
  }
  function updateRows() {                          // names typed: errors and labels, without rebuilding the row under the cursor
    for (const li of R.ctlList.children) {
      const c = I.ctl.list.find((x) => x.id === li.dataset.id);
      if (!c) continue;
      const nm = ctlName(c), err = I.ctl.bad['name:' + c.id];
      const nameIn = li.querySelector('.inp-name');
      if (nameIn && document.activeElement !== nameIn && nameIn.value !== c.name) nameIn.value = c.name;
      if (nameIn) { nameIn.setAttribute('aria-invalid', err ? 'true' : 'false'); nameIn.setAttribute('aria-label', T('name_of', { name: nm })); }
      const pe = li.querySelector('#inpErrN-' + CSS.escape(c.id));
      if (pe) { pe.hidden = !err; pe.textContent = err || ''; }
      const fe = shownErr('fx:' + c.id), fp = li.querySelector('#inpErrF-' + CSS.escape(c.id)), fs = li.querySelector('.inp-fx');
      if (fp) { fp.hidden = !fe; fp.textContent = fe; }
      if (fs) fs.setAttribute('aria-invalid', fe ? 'true' : 'false');
      const fm = I.ctl.bad['fx:' + c.id], surfErr = fm === T('media_surface_needed') || fm === T('media_surface_gone');
      for (const ms of li.querySelectorAll('.inp-media-sel')) {   // (projection: the select the error is about)
        const f = ms.dataset.fid;
        ms.setAttribute('aria-invalid', fe && (f.startsWith('ms:') ? surfErr : !surfErr) ? 'true' : 'false');
      }
      for (const n of li.querySelectorAll('.inp-calm-fade')) n.hidden = !(c.action && fin(c.action.fade) && c.action.fade < 0.5);
      const set = (sel, k) => { const n = li.querySelector(sel); if (n) { n.setAttribute('aria-label', T(k, { name: nm })); if (n.title) n.title = T(k, { name: nm }); } };
      set('.inp-kind', 'kind_of'); set('.inp-del', 'delete_of'); set('.inp-act[data-fid^="a:"]', 'action_of'); set('.inp-fx[data-fid^="f:"]', 'play_fx_of');
      set('.inp-media-sel[data-fid^="ms:"]', 'media_surface_of'); set('.inp-media-sel[data-fid^="mo:"]', 'media_source_of'); set('.inp-media-sel[data-fid^="sc:"]', 'scene_of');
      set('.inp-media-sel[data-fid^="st:"]', 'steps_of'); set('.inp-media-fade input', 'media_fade_of');
      set('.inp-unbind[data-fid^="u:"]', 'unbind_of');   // (by data-fid: the OSC/DMX form and the pick editor use these classes too)
      li.classList.toggle('is-learned', (I.flash[c.id] || 0) > Date.now());   // the calm highlight after Learn (a CSS fade)
      const lb = li.querySelector('.inp-learn');
      if (lb) lb.setAttribute('aria-label', T(learningThis(c) ? 'cancel_learn_of' : 'learn_of', { name: nm }));
      for (const inp of li.querySelectorAll('input[data-cc]')) inp.setAttribute('aria-label', T(inp.dataset.cc.endsWith(':on') ? 'pad_on_of' : 'pad_off_of', { name: nm }));
    }
    paintPics();
  }
  function paintMeters() {
    const on = isOn() && I.live && I.live.project === I.pid;
    const vals = on && isObj(I.live.values) ? I.live.values : {};
    R.ctlList.classList.toggle('no-live', !on);
    for (const m of R.ctlList.querySelectorAll('[data-meter]')) {
      const c = I.ctl.list.find((x) => x.id === m.dataset.meter);
      const v = vals[m.dataset.meter];
      let x = 0;
      if (isObj(v)) x = c && c.kind === 'button' ? (fin(v.pressed) ? v.pressed : 0) : (fin(v.value) ? v.value : 0);
      x = clamp(x, 0, 1);
      m.firstChild.style.transform = 'scaleX(' + x.toFixed(3) + ')';
      m.title = on ? T('value_of', { name: c ? ctlName(c) : '', v: Math.round(x * 100) }) : T('not_on_short', { on: nameOf(onLights()) });
    }
    paintLast(on);
    paintWait(on);
  }
  function paintWait(on) {                          // live.controls.waiting: {id: 0..1}, the level a fader must reach before it moves its list
    const wait = on && isObj(I.live.waiting) ? I.live.waiting : {};
    for (const p of R.ctlList.querySelectorAll('[data-wait]')) {
      const v = wait[p.dataset.wait];
      p.hidden = !fin(v);
      const txt = fin(v) ? T('wait_to', { n: Math.round(clamp(v, 0, 1) * 100) }) : '';
      if (p.textContent !== txt) p.textContent = txt;
    }
  }

  function renderScreen() {
    if (!R.view) return;
    R.screenTitle.textContent = T('screen');
    R.screenIntro.textContent = T('screen_intro');
    R.fadersTitle.textContent = T('faders');
    R.padsTitle.textContent = T('pads');
    R.padHint.textContent = T(window.matchMedia && window.matchMedia('(pointer: coarse)').matches && !window.matchMedia('(pointer: fine)').matches ? 'pad_hint_touch' : 'pad_hint');
    for (let i = 0; i < 8; i++) {
      R.faders[i].setAttribute('aria-label', T('fader_n', { n: i + 1 }));
      R.pads[i].setAttribute('aria-label', T('pad_n', { n: i + 1 }));
      paintFader(i); paintPad(i);
    }
    renderScreenNote();
    renderScreenLabels();
  }
  function renderScreenNote() { if (R.screenNote) { R.screenNote.hidden = !I.screen.old; R.screenNote.textContent = T('screen_err'); } }
  // the names of the open project's controls bound to each fader and pad. The controller drives the project on
  // the lights, so the names only show while the open project is that one (else they'd name the wrong controls)
  function renderScreenLabels() {
    if (!R.faderLabels) return;
    const on = isOn();
    const names = (type, n) => !on ? '' : I.ctl.list.filter((c) => c.bind && c.bind.source === 'screen' && c.bind.type === type && Number(c.bind.number) === n).map(ctlName).join(', ');
    for (let i = 0; i < 8; i++) {
      const f = names('fader', i), p = names('pad', i);
      R.faderLabels[i].textContent = f; R.faderLabels[i].title = f;
      R.padLabels[i].textContent = p;
      R.faders[i].setAttribute('aria-label', T('fader_n', { n: i + 1 }) + (f ? ': ' + f : ''));
      // with the project on the lights open, a fader or pad nothing is bound to is dimmed (it still works for Learn)
      R.faders[i].classList.toggle('is-unbound', on && !f);
      R.pads[i].classList.toggle('is-unbound', on && !p);
      R.pads[i].setAttribute('aria-label', T('pad_n', { n: i + 1 }) + (p ? ': ' + p : ''));
    }
  }
  function renderMidiSummary() {
    if (!R.midiSum) return;
    const d = I.midi.data;
    const show = !!d && d.supported !== false && !I.midi.old;
    R.midiSum.hidden = !show;
    if (!show) return;
    const n = (d.devices || []).filter((x) => x && x.enabled).length;
    R.midiSum.firstChild.textContent = n === 0 ? T('midi_on_0') : n === 1 ? T('midi_on_1') : T('midi_on_n', { n });
    R.midiSum.querySelector('a').textContent = T('midi_link');
  }

  // ---- MIDI
  function renderMidi() {
    if (!R.view) return;
    R.midiIntro.textContent = T('intro_midi');
    R.midiDevTitle.textContent = T('devices');
    R.midiRecentTitle.textContent = T('recent');
    const d = I.midi.data;
    R.midiErr.hidden = !I.midi.err;
    R.midiErr.textContent = I.midi.err ? T('load_err', { msg: I.midi.err }) : '';
    const unsupported = !!d && d.supported === false;
    R.midiNote.hidden = !(unsupported || (d && d.backend === 'fake'));
    R.midiNote.textContent = unsupported ? T('midi_unsupported') : T('backend_fake');
    R.midiNote.classList.toggle('is-strong', unsupported);
    // sorted by name, so unplugging one doesn't reorder the rest; rows are updated in place (keyboard focus stays)
    const devs = (d && Array.isArray(d.devices) ? d.devices.filter((x) => x && typeof x.name === 'string') : [])
      .slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    R.secMidi.querySelector('.inp-midi-grid').hidden = !d || unsupported || I.midi.old;
    const errOf = (x) => (typeof x.error === 'string' && x.error ? x.error.slice(0, 200) : '');
    announceDevices(devs);
    const empty = R.midiDevs.querySelector('.empty-row');
    if (!devs.length) { if (!empty) R.midiDevs.replaceChildren(el('li', { class: 'empty-row' })); R.midiDevs.querySelector('.empty-row').textContent = T('midi_none'); }
    else {
      if (empty) empty.remove();
      const rows = new Map([...R.midiDevs.querySelectorAll('li[data-dev-row]')].map((li) => [li.dataset.devRow, li]));
      let prev = null;
      for (const x of devs) {
        let li = rows.get(x.name);
        if (!li) {
          li = el('li', { class: 'device inp-dev', 'data-dev-row': x.name },
            el('span', { class: 'inp-activity', 'aria-hidden': 'true', 'data-act': x.name }),
            el('span', { class: 'device-info' }, el('span', { class: 'device-name', text: x.name }), el('span', { class: 'device-meta inp-dev-state' }),
              el('span', { class: 'device-meta inp-dev-err', hidden: true })),
            el('button', { type: 'button', class: 'pool-toggle inp-dev-toggle', 'data-dev': x.name, onclick: () => toggleDevice(x.name) },
              el('span', { class: 'switch', 'aria-hidden': 'true' }, el('span', { class: 'switch-knob' })), el('span', { class: 'pool-text switch-state' })));
        }
        rows.delete(x.name);
        const err = errOf(x), online = !!x.online && !err;
        li.classList.toggle('is-offline', !online);
        li.querySelector('.inp-dev-state').textContent = online ? T('dev_online') : T('dev_offline');
        const ep = li.querySelector('.inp-dev-err');
        ep.hidden = !err; ep.textContent = err ? T('dev_error', { msg: err }) : '';
        const b = li.querySelector('.inp-dev-toggle');
        b.setAttribute('aria-pressed', String(!!x.enabled));
        b.setAttribute('aria-label', T('use_dev', { name: x.name }));
        b.setAttribute('aria-disabled', I.midi.busy ? 'true' : 'false');
        b.querySelector('.pool-text').textContent = x.enabled ? T('on') : T('off');
        // keep the order without moving the row that has focus (moving a node loses focus)
        const want = prev ? prev.nextElementSibling : R.midiDevs.firstElementChild;
        if (want !== li) {
          if (li.contains(document.activeElement)) { if (want) li.after(want); }
          else if (prev) prev.after(li); else R.midiDevs.prepend(li);
        }
        prev = li;
      }
      for (const li of rows.values()) {             // gone from the list: focus moves to the list's next switch
        const had = li.contains(document.activeElement);
        li.remove();
        if (had) { const b = R.midiDevs.querySelector('.inp-dev-toggle'); if (b) b.focus({ preventScroll: true }); }
      }
    }
    paintActivity();
    const recent = d && Array.isArray(d.recent) ? d.recent.filter(isObj).slice(-20).reverse() : [];
    const rsig = host.lang() + JSON.stringify(recent);
    if (R.midiRecent.dataset.sig !== rsig) {
      R.midiRecent.dataset.sig = rsig;
      if (!recent.length) R.midiRecent.replaceChildren(el('p', { class: 'hint', text: T('recent_none') }));
      else {
        const loc = host.lang() === 'sv' ? 'sv-SE' : 'en-GB';
        const time = (t) => (fin(+t) ? new Date(+t * 1000).toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '');
        R.midiRecent.replaceChildren(el('table', { class: 'inp-table' },
          el('thead', null, el('tr', null, ['col_time', 'col_dev', 'col_ch', 'col_msg', 'col_val'].map((k) => el('th', { scope: 'col', text: T(k) })))),
          el('tbody', null, recent.map((m) => el('tr', null,
            el('td', { text: time(m.t) }), el('td', { text: String(m.device || '') }), el('td', { text: m.channel != null ? String(m.channel) : '' }),
            el('td', { text: T(m.type === 'note' ? 'note_n' : 'cc_n', { n: m.number }) }), el('td', { text: m.value != null ? String(m.value) : '' }))))));
      }
    }
  }
  // a device plugged in or out while the list is open is said to screen readers (not on the first look)
  let lastDevs = null;
  function announceDevices(devs) {
    const now = new Map(devs.map((x) => [x.name, !!x.online && !(typeof x.error === 'string' && x.error)]));
    if (lastDevs && I.visible && I.sub === 'midi') {
      const said = [];
      for (const [n, on] of now) { if (!lastDevs.has(n) || lastDevs.get(n) !== on) said.push(T(on ? 'dev_plugged' : 'dev_unplugged', { name: n })); }
      for (const n of lastDevs.keys()) if (!now.has(n)) said.push(T('dev_gone', { name: n }));
      if (said.length) host.announce(said.join(' '));
    }
    lastDevs = now;
  }
  // the activity light: bright at a message, then a calm fade over about a second (never a flash)
  function paintActivity() {
    const act = I.live && isObj(I.live.midi) && isObj(I.live.midi.activity) ? I.live.midi.activity : {};
    for (const n of R.midiDevs.querySelectorAll('[data-act]')) {
      const age = act[n.dataset.act];
      const a = fin(age) && age >= 0 ? Math.exp(-age / 0.45) : 0;
      n.style.opacity = (0.12 + 0.88 * a).toFixed(2);
    }
  }

  // ---- People
  function renderPeople() {
    if (!R.view) return;
    R.pplIntro.textContent = T('intro_people');
    R.sensorTitle.textContent = T('sensor');
    R.download.textContent = T('download');
    R.downloadHint.textContent = T('download_hint');
    R.poseTitle.textContent = T('pose');
    R.planTitle.textContent = T('plan');
    if (plan) plan.canvas.setAttribute('aria-label', T('plan_label', { name: nameOf(openId()) }));
    const empty = !planModel().tubes.length && I.layoutFor === I.pid && !!I.layout;
    R.planNote.textContent = [empty ? T('plan_empty') : '', isOn() ? '' : T('dots_other')].filter(Boolean).join(' ');
    R.planNote.hidden = !R.planNote.textContent;
    renderSensor();
    renderPose();
    if (plan) plan.invalidate();
  }
  function agoText(s) {
    if (!fin(s) || s < 2) return T('s_now');
    if (s < 90) return T('s_sec', { n: Math.round(s) });
    if (s < 5400) return T('s_min', { n: Math.round(s / 60) });
    return T('s_h', { n: Math.round(s / 3600) });
  }
  function renderSensor() {
    if (!R.view) return;
    const s = I.sensor.data;
    const has = isObj(s) && fin(+s.age);
    let text;
    if (!has) text = T('sensor_none');
    else {
      const n = Array.isArray(s.people) ? s.people.length : 0;
      // older than 1.5 s (the dots fade then): the count is from the last report, not now
      const quiet = +s.age + (Date.now() - (I.sensor.at || Date.now())) / 1000 > 1.5, x = quiet ? '_last' : '';
      text = T('sensor_age', { ago: agoText(+s.age) }) + ' ' + (+s.age > 10 ? T('sensor_stale') : T((n === 0 ? 'people_0' : n === 1 ? 'people_1' : 'people_n') + x, { n }));
    }
    if (R.sensorText.textContent !== text) R.sensorText.textContent = text;
    const info = has && isObj(s.info) ? Object.entries(s.info).slice(0, 8) : [];
    const isig = JSON.stringify(info);
    if (R.sensorInfo.dataset.sig !== isig) {
      R.sensorInfo.dataset.sig = isig;
      R.sensorInfo.replaceChildren(...info.map(([k, v]) => el('div', { class: 'fact' }, el('dt', { text: String(k).slice(0, 40) }),
        el('dd', { text: (isObj(v) || Array.isArray(v) ? JSON.stringify(v) : String(v)).slice(0, 80) }))));
    }
    R.sensorInfo.hidden = !info.length;
    R.sensorWhere.textContent = T('sensor_where', { on: nameOf(onLights()) });
  }
  function renderPose(rebuild) {
    if (!R.view) return;
    const P = I.pose;
    R.poseLoading.hidden = P.loaded || !!P.err || P.old;
    R.poseLoading.textContent = P.err ? T('load_err', { msg: P.err }) : T('loading');
    R.poseLoading.classList.toggle('form-error', !!P.err);
    if (!P.loaded) { R.poseForm.replaceChildren(); R.poseForm.dataset.sig = ''; }
    else {
      const sig = host.lang() + P.draft.mode + I.pid;
      if (rebuild || R.poseForm.dataset.sig !== sig) {
        const fid = document.activeElement && R.poseForm.contains(document.activeElement) ? document.activeElement.dataset.fid : null;
        R.poseForm.dataset.sig = sig;
        buildPoseForm();
        if (fid) { const f = R.poseForm.querySelector('[data-fid="' + fid + '"]'); if (f) f.focus({ preventScroll: true }); }
      }
      updatePoseForm();
    }
    const invalid = Object.keys(P.bad).length > 0;
    R.poseState.textContent = P.saving ? T('saving') : invalid ? T('fix_first') : P.dirty ? T('unsaved') : P.isDefault ? T('pose_not_saved') : T('saved');
    R.poseDefault.hidden = !(P.loaded && P.isDefault);
    R.poseDefault.textContent = T('pose_default');
    R.poseState.classList.toggle('is-dirty', P.dirty || !!P.isDefault);
    R.poseSave.textContent = T('pose_save');
    R.poseDiscard.textContent = T('discard');
    const can = (P.dirty || !!P.isDefault) && !P.saving && !invalid;   // the default can be saved as it is
    R.poseSave.setAttribute('aria-disabled', can ? 'false' : 'true');
    R.poseSave.title = can ? '' : P.saving ? T('saving') : invalid ? T('fix_first') : T('nothing_save');
    R.poseDiscard.setAttribute('aria-disabled', P.dirty && !P.saving ? 'false' : 'true');
    R.poseSaveErr.hidden = !P.saveErr;
    R.poseSaveErr.textContent = P.saveErr ? T('save_err', { msg: P.saveErr }) : '';
    R.poseState.closest('.map-save').hidden = !P.loaded;
    renderSubs();
  }
  function numField(k, labelKey) {
    const p = I.pose.draft;
    const inp = el('input', { type: 'text', inputmode: 'decimal', class: 'num-in num-input', autocomplete: 'off', 'data-fid': k, id: 'inpPose-' + k, value: p.tx[k],
      'aria-describedby': 'inpPoseErr-' + k, oninput: (e) => poseField(k, e.target.value) });
    return el('label', { class: 'field inp-num' }, el('span', { text: T(labelKey) }), inp,
      el('span', { class: 'form-error inp-err', id: 'inpPoseErr-' + k, hidden: true }));
  }
  function buildPoseForm() {
    const p = I.pose.draft;
    const radio = (mode, key) => el('label', { class: 'inp-radio' },
      el('input', { type: 'radio', name: 'inpLook', value: mode, checked: p.mode === mode, 'data-fid': 'mode-' + mode,
        onchange: () => {
          if (p.mode === mode) return;
          const yaw = poseYaw(p);
          p.mode = mode;
          if (mode === 'yaw') { p.yaw = round2(yaw * 180 / Math.PI); p.tx.yaw = String(p.yaw); }
          else { p.lx = round2(p.x + Math.cos(yaw) * 2); p.ly = round2(p.y + Math.sin(yaw) * 2); p.tx.lx = String(p.lx); p.tx.ly = String(p.ly); }
          poseChanged(false, true);
        } }), el('span', { text: T(key) }));
    const kids = [
      el('div', { class: 'field-row' }, numField('x', 'pos_x'), numField('y', 'pos_y')),
      el('fieldset', { class: 'inp-looks' }, el('legend', { class: 'mini-title', text: T('looks') }), radio('at', 'look_at'), radio('yaw', 'look_yaw')),
      p.mode === 'at' ? el('div', { class: 'field-row' }, numField('lx', 'look_x'), numField('ly', 'look_y')) : numField('yaw', 'yaw'),
      el('label', { class: 'inp-check' }, el('input', { type: 'checkbox', checked: p.mirror, 'data-fid': 'mirror',
        onchange: (e) => { p.mirror = e.target.checked; poseChanged(); } }), el('span', { text: T('mirror') })),
    ];
    R.poseForm.replaceChildren(...kids);
  }
  function updatePoseForm() {
    const p = I.pose.draft, bad = I.pose.bad;
    for (const k of ['x', 'y', 'lx', 'ly', 'yaw']) {
      const inp = R.poseForm.querySelector('#inpPose-' + k);
      if (!inp) continue;
      if (document.activeElement !== inp && inp.value !== p.tx[k]) inp.value = p.tx[k];
      inp.setAttribute('aria-invalid', bad[k] ? 'true' : 'false');
      const e = R.poseForm.querySelector('#inpPoseErr-' + k);
      if (e) { e.hidden = !bad[k]; e.textContent = bad[k] || ''; }
    }
    const m = R.poseForm.querySelector('[data-fid="mirror"]');
    if (m) m.checked = !!p.mirror;
  }

  // ---- Music
  // The microphone of an installation without the light cube: GET /api/sound -> {choose, mic, mics, error}. Read when the
  // section shows, when the window gets the focus back, when another computer changed it, and every 5 s while it is away
  const SND = { data: null, busy: false, saving: false, err: null, list: false, seq: 0, at: null, timer: 0 };
  const chooses = () => (SND.data ? SND.data.choose : !!window.Install && window.Install.known() && !window.Install.office());
  const both = (d) => (isObj(d) && typeof d.en === 'string' ? (host.lang() === 'sv' && d.sv) || d.en : null);     // the server's {en, sv}
  const soundOf = (d) => ({ choose: d.choose === true, mic: typeof d.mic === 'string' && d.mic ? d.mic : null,
    mics: (Array.isArray(d.mics) ? d.mics : []).filter((x) => typeof x === 'string' && x), error: isObj(d.error) ? d.error : null });
  const soundShown = () => I.visible && I.sub === 'music' && !host.remote();
  async function loadSound() {
    clearTimeout(SND.timer);
    if (!soundShown() || SND.busy || SND.saving) return;
    const seq = SND.seq;
    SND.busy = true;
    try {
      const d = await req('GET', '/api/sound');
      if (seq === SND.seq && isObj(d)) { SND.data = soundOf(d); if (SND.list) { SND.err = null; SND.list = false; } }
    } catch (e) {
      if (e.missing) SND.data = { choose: false, mic: null, mics: [], error: null };       // (an older server: as in the office)
      else if (seq === SND.seq) { SND.err = e; SND.list = true; }
    } finally { SND.busy = false; }
    renderMusic();
    if (soundShown() && (SND.list || (SND.data && SND.data.error))) SND.timer = setTimeout(loadSound, 5000);
  }
  async function chooseMic(mic) {
    const seq = ++SND.seq, was = SND.data;
    SND.saving = true; SND.err = null; SND.list = false;
    if (SND.data) SND.data = Object.assign({}, SND.data, { mic, error: null });
    renderMusic();
    try {
      const by = host.name ? host.name() : '';
      const d = await req('POST', '/api/sound', by ? { mic, by } : { mic });
      if (seq === SND.seq && isObj(d)) SND.data = soundOf(d);
    } catch (e) { if (seq === SND.seq) SND.err = e; }
    if (seq !== SND.seq) return;                       // (chosen again meanwhile: that answer counts)
    SND.saving = false;
    if (SND.err) { const kept = SND.err; SND.data = was; await loadSound(); SND.err = kept; SND.list = false; }       // the select shows what is really chosen
    renderMusic();
    if (SND.data && SND.data.error) SND.timer = setTimeout(loadSound, 5000);
  }
  function soundChanged() {                            // (state.last_change: chosen on another computer)
    const S = host.state(), c = S && S.last_change;
    if (!c || c.at === SND.at) return;
    SND.at = c.at;
    if (/microphone/.test(c.what)) loadSound();
  }
  function renderMic() {
    const on = chooses() && !host.remote(), d = SND.data, mic = d ? d.mic : null;
    R.micRow.hidden = !on;
    R.sourceRow.hidden = chooses();
    if (!on) return;
    R.micLabel.textContent = T('mic');
    const names = d ? d.mics.slice() : [], sig = JSON.stringify([host.lang(), mic, names]);
    if (R.mic.dataset.sig !== sig) {
      R.mic.dataset.sig = sig;
      R.mic.replaceChildren(el('option', { value: '', text: T('mic_none') }), ...names.map((n) => el('option', { value: n, text: n })),
        ...(mic && !names.includes(mic) ? [el('option', { value: mic, text: T('mic_gone', { name: mic }) })] : []));
    }
    R.mic.value = mic || '';
    R.mic.disabled = !d;
    const empty = !!d && !names.length && !mic && !SND.err;
    R.micNote.hidden = !empty; R.micNote.textContent = empty ? T('mic_empty') : '';
    const e = SND.err, msg = e ? T(SND.list ? 'mic_list_err' : 'mic_err', { msg: both(e.data && e.data.detail) || errText(e) }) : (d && both(d.error)) || '';
    R.micErr.hidden = !msg;
    if (R.micErr.textContent !== msg) R.micErr.textContent = msg;
    R.mic.setAttribute('aria-invalid', String(!!msg));
  }
  function renderMusic() {
    if (!R.view) return;
    R.musIntro.textContent = T(!chooses() ? 'intro_music' : host.remote() ? 'intro_far' : 'intro_mic');
    renderMic();
    const none = !!SND.data && SND.data.choose && !SND.data.mic && !host.remote();
    R.levelBar.hidden = none; R.levelNone.hidden = !none; R.tempoRow.hidden = none;
    R.levelNone.textContent = none ? T('mic_first') : '';
    R.levelLabel.textContent = T('level');
    R.tempoLabel.textContent = T('tempo');
    R.sourceLabel.textContent = T('source');
    paintMusic();
    const S = host.state();
    let src = T('src_mic');
    if (S && S.mode === 'music') {
      // a song comes with its palette; "nothing playing yet" has a title but no colours
      const st = S.status || {};
      const song = st.title && Array.isArray(st.colors) && st.colors.length ? st.title : '';
      src = song ? T('src_song', { song }) : T('src_listening');
    }
    if (R.source.textContent !== src) R.source.textContent = src;
  }
  function paintMusic() {
    if (!R.levelFill) return;
    const lv = clamp(I.level || 0, 0, 1);
    R.levelFill.style.transform = 'scaleX(' + lv.toFixed(3) + ')';
    const step = String(Math.round(lv * 20) * 5);
    if (R.levelBar.getAttribute('aria-valuenow') !== step) { R.levelBar.setAttribute('aria-valuenow', step); R.levelBar.setAttribute('aria-valuetext', T('level_v', { n: step })); }
    const t = fin(I.bpm) && I.bpm > 0 ? T(I.tapped ? 'bpm_tapped' : 'bpm', { n: Math.round(I.bpm) }) : T('bpm_none');
    if (R.tempo.textContent !== t) R.tempo.textContent = t;
  }

  // ---------------------------------------------------------------- Controllers: pictures of the MIDI devices that are on
  // GET /api/midi gives each device's profile match ({id, name, port}) and what each device has sent ("seen"); the
  // live feed's controls.midi.moved what moved within the last second (and notes still held), 10 times a second.
  // GET /api/midi/profiles/{id} gives the drawing: every control with its place, MIDI type, channel and number, and
  // the lights. Binding edits the draft (saved with Save controls), like the list.
  const MP = { profiles: {}, loading: {}, failed: {}, seen: {}, pick: null, focus: {}, setup: null };   // setup: {gid, ticks: {profile control: ticked}} while its panel is open
  const SVGNS = 'http://www.w3.org/2000/svg';
  const sv = (tag, attrs) => {
    const e = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v != null) e.setAttribute(k, String(v));
    return e;
  };
  const mkey = (type, ch, num) => type + ':' + ch + ':' + num;
  const isHex = (h) => typeof h === 'string' && /^#[0-9a-fA-F]{6}$/.test(h);
  const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(String(h).slice(i, i + 2), 16) || 0);
  const rgbHex = (c) => '#' + c.map((x) => clamp(Math.round(x), 0, 255).toString(16).padStart(2, '0')).join('');
  function cdist(a, b) {                           // the server's "redmean" distance (midi_profiles.distance)
    const rm = (a[0] + b[0]) / 2, dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2];
    return (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
  }
  function nearestHex(rgb, list) {
    let best = '#000000', bd = Infinity;   // colour-ok: pad LED colours
    for (const h of list) { const d = cdist(rgb, hexRgb(h)); if (d < bd) { bd = d; best = h; } }
    return best;
  }
  // the colour a light shows for a wanted colour (as midi_profiles.Library.light picks it)
  function shownAs(light, hex) {
    if (!isObj(light)) return null;
    const rgb = hexRgb(hex), dark = Math.max(...rgb) < 24;
    if (light.kind === 'rgb') return nearestHex(rgb, Array.isArray(light.colours) ? light.colours : []);
    if (light.kind === 'palette') return dark ? '#000000' : nearestHex(rgb, Array.isArray(light.colours) ? light.colours : []);   // colour-ok: pad LED colours
    if (light.kind === 'single') return dark ? '#000000' : String(light.colour || '#ffffff');   // colour-ok: pad LED colours
    return rgbHex(rgb.map((x) => Math.round(x * 127 / 255) * 255 / 127));   // rgb-sysex: 0..127 per colour
  }
  const PAD_ON = PAD_LIME, PAD_OFF = '#000000';   // colour-ok: pad LED colours
  const padColour = (c, which) => (c && isObj(c.color) && isHex(c.color[which]) ? c.color[which].toLowerCase() : which === 'on' ? PAD_ON : PAD_OFF);

  function loadProfile(pid) {
    if (!pid || MP.profiles[pid] || MP.loading[pid] || MP.failed[pid]) return;
    MP.loading[pid] = true;
    req('GET', '/api/midi/profiles/' + encodeURIComponent(pid)).then((p) => {
      if (!isObj(p) || !Array.isArray(p.controls) || !Array.isArray(p.size)) { MP.failed[pid] = '?'; return; }
      p.index = {}; p.byId = {};
      for (const c of p.controls) {
        if (!isObj(c) || typeof c.id !== 'string') continue;
        p.byId[c.id] = c;
        if (c.type && c.number != null && c.channel != null) p.index[c.port + '|' + mkey(c.type, c.channel, c.number)] = c;
      }
      if (!isObj(p.lights)) p.lights = {};
      MP.profiles[pid] = p;
    }).catch((e) => { MP.failed[pid] = errText(e); }).finally(() => { MP.loading[pid] = false; renderControls(); });
  }
  const midiDevs = () => (I.midi.data && Array.isArray(I.midi.data.devices) ? I.midi.data.devices.filter((x) => isObj(x) && typeof x.name === 'string') : []);
  const profOf = (x) => (x && isObj(x.profile) && typeof x.profile.id === 'string' ? x.profile : null);
  const devProfile = (name) => profOf(midiDevs().find((x) => x.name === name));
  // the devices that are on, by controller: one picture per known model (its ports together), a list per unknown one
  // a second identical controller ("2- APC mini mk2") is its own picture: the profile id plus Windows' instance number
  const gkey = (pr) => pr.id + (typeof pr.instance === 'string' && pr.instance ? '#' + pr.instance : '');
  function picGroups() {
    const known = new Map(), unknown = [];
    const devs = midiDevs();
    for (const x of devs) {
      if (!x.enabled) continue;
      const pr = profOf(x);
      if (!pr) unknown.push(x.name);
      else if (!known.has(gkey(pr))) known.set(gkey(pr), { gid: 'p:' + gkey(pr), pid: pr.id, name: String(pr.name || pr.id), ports: {}, all: {} });
    }
    for (const x of devs) {                        // which device is which port (the one that is on first)
      const pr = profOf(x), g = pr && known.get(gkey(pr));
      if (!g) continue;
      if (x.enabled && !(pr.port in g.ports)) { g.ports[pr.port] = x.name; g.all[pr.port] = x.name; }
      else if (!(pr.port in g.all)) g.all[pr.port] = x.name;
    }
    const byName = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' });
    return { known: [...known.values()].sort((a, b) => byName(a.name, b.name) || a.gid.length - b.gid.length || byName(a.gid, b.gid)),
      unknown: unknown.sort(byName) };   // (the first of two identical controllers first)
  }
  const boundTo = (dev, type, ch, num) => I.ctl.list.filter((c) => isObj(c.bind) && c.bind.source === 'midi'
    && (c.bind.device == null || c.bind.device === dev) && c.bind.type === type
    && (c.bind.channel == null || c.bind.channel === ch) && c.bind.number === num);
  // what each device has sent: from GET /api/midi ("seen") and the live feed ("moved"); true if something new came
  function noteSeen(dev, rows) {
    if (!Array.isArray(rows)) return false;
    const m = MP.seen[dev] || (MP.seen[dev] = new Map());
    let added = false;
    for (const r of rows) {
      if (!Array.isArray(r) || (r[0] !== 'cc' && r[0] !== 'note') || !fin(r[1]) || !fin(r[2])) continue;
      const k = mkey(r[0], r[1], r[2]);
      if (!m.has(k)) { added = true; if (m.size >= 256) m.delete(m.keys().next().value); }
      m.set(k, { type: r[0], ch: r[1], num: r[2], value: fin(r[3]) ? clamp(r[3], 0, 127) : 0 });
    }
    return added;
  }
  function newName(label) {
    const base = String(label || '').trim().slice(0, 60) || T('control_n', { n: I.ctl.list.length + 1 });
    const taken = new Set(I.ctl.list.map((c) => String(c.name || '').trim().toLowerCase()));
    if (!taken.has(base.toLowerCase())) return base;
    for (let n = 2; ; n++) { const s = base.slice(0, 56) + ' ' + n; if (!taken.has(s.toLowerCase())) return s; }
  }
  const msgText = (type, ch, num) => T('sel_msg', { what: T(type === 'note' ? 'note_n' : 'cc_n', { n: num }), ch: T('ch_n', { n: ch }) });
  // a selectable thing: a profile's control ("c:" id) or a message a device sent ("s:" device "|" key)
  function targetOf(gid, id) {
    if (typeof id !== 'string') return null;
    if (id.startsWith('c:') && gid.startsWith('p:')) {
      const g = picGroups().known.find((x) => x.gid === gid);
      const p = g && MP.profiles[g.pid], c = p && p.byId[id.slice(2)];
      if (!c) return null;
      return { dev: g ? g.ports[c.port] || null : null, type: c.type || null, ch: c.channel, num: c.number, label: c.label, ctl: c, p,
        kind: ['fader', 'knob', 'encoder'].includes(c.kind) ? 'fader' : 'button', light: c.light ? p.lights[c.light] || null : null };
    }
    if (id.startsWith('s:')) {
      const bar = id.lastIndexOf('|'), dev = id.slice(2, bar), s = MP.seen[dev] && MP.seen[dev].get(id.slice(bar + 1));
      if (!s) return null;
      return { dev, type: s.type, ch: s.ch, num: s.num, label: T(s.type === 'note' ? 'note_n' : 'cc_n', { n: s.num }).replace(/^./, (x) => x.toUpperCase()),
        kind: s.type === 'cc' ? 'fader' : 'button', light: null, ctl: null };
    }
    return null;
  }
  function bindPick(t, v) {
    if (!t || !t.dev || !t.type) return;
    const bound = boundTo(t.dev, t.type, t.ch, t.num);
    const bind = { source: 'midi', device: t.dev, channel: t.ch, type: t.type, number: t.num };
    let msg = '';
    if (v === '+new') {
      if (I.ctl.list.length >= 64) { host.toast(T('max_controls'), true); renderPics(); return; }
      let id;
      do { id = 'c-' + Math.random().toString(36).slice(2, 10); } while (I.ctl.list.some((c) => c.id === id));
      const name = newName(t.label);
      for (const c of bound) c.bind = null;
      I.ctl.list.push({ id, name, kind: t.kind, bind, action: null, default: 0, _new: true });
      msg = T('pic_new', { name, what: t.label });
    } else if (!v) {
      for (const c of bound) c.bind = null;
      if (bound.length) msg = T('unbound', { name: bound.map(ctlName).join(', ') });
    } else {
      const c = I.ctl.list.find((x) => x.id === v);
      if (!c) return;
      for (const o of bound) if (o !== c) o.bind = null;
      c.bind = bind;
      msg = T('learned', { name: ctlName(c), bind: t.label });
    }
    ctlChanged();
    if (msg) host.announce(msg);
  }
  function setPadColour(c, which, v, final) {
    if (!isHex(v)) return;
    c.color = { on: padColour(c, 'on'), off: padColour(c, 'off') };
    c.color[which] = v.toLowerCase();
    if (final) { ctlChanged(); return; }
    I.ctl.dirty = I.ctl.loaded && sigCtl(I.ctl.list) !== I.ctl.savedSig;   // (while the picker moves: no rebuild)
    renderCtlSave();
    paintPics();
  }
  // a button bound to a profiled pad with a light: its profile, control and light (the row's colour fields)
  function padLightOf(c) {
    const b = c && c.bind;
    if (!c || c.kind !== 'button' || !isObj(b) || b.source !== 'midi' || !b.device || b.channel == null) return null;
    const pr = devProfile(b.device);
    if (!pr) return null;
    const p = MP.profiles[pr.id];
    if (!p) { loadProfile(pr.id); return null; }
    const ctl = p.index[pr.port + '|' + mkey(b.type, b.channel, b.number)];
    return ctl && ctl.light && p.lights[ctl.light] ? { p, ctl, light: p.lights[ctl.light] } : null;
  }
  function colourFields(c, light, where, compact) {
    const nm = ctlName(c);
    const one = (which) => {
      const inp = el('input', { type: 'color', class: 'mp-colour', value: padColour(c, which), 'data-cc': c.id + ':' + which,
        'data-fid': where + which + ':' + c.id, 'aria-label': T(which === 'on' ? 'pad_on_of' : 'pad_off_of', { name: nm }) });
      inp.addEventListener('input', () => setPadColour(c, which, inp.value, false));
      inp.addEventListener('change', () => setPadColour(c, which, inp.value, true));
      const sw = el('span', { class: 'mp-swatch', 'data-sw': c.id + ':' + which });
      sw._light = light;
      return el('span', { class: 'mp-colour-field' }, el('span', { class: 'mp-field-label', 'aria-hidden': 'true', text: T(which === 'on' ? 'pad_on' : 'pad_off') }),
        inp, el('span', { class: 'mp-shows' }, el('span', { class: 'mp-shows-text', 'aria-hidden': 'true', text: T('shows_as') }), sw));
    };
    return el('div', { class: 'mp-colours' + (compact ? ' is-compact' : '') }, one('on'), one('off'),
      !compact && isObj(c.color) ? el('button', { type: 'button', class: 'link-btn mp-default', 'data-fid': where + 'def:' + c.id,
        onclick: () => { delete c.color; ctlChanged(); } }, T('pad_default')) : null);
  }

  // ---- building
  function knownArticle(g) {
    const p = MP.profiles[g.pid], lang = host.lang();
    const tid = 'mpT-' + g.gid.slice(2).replace(/[^A-Za-z0-9_-]/g, '_');
    const a = el('article', { class: 'mp-dev', 'aria-labelledby': tid });
    const names = Object.values(g.ports).map((n) => {
      const x = midiDevs().find((d) => d.name === n);
      return x && !x.online ? n + ' (' + T('dev_offline').toLowerCase() + ')' : n;
    });
    a.append(el('header', { class: 'mp-head' }, el('h4', { class: 'mini-title', id: tid, text: p ? (p.maker ? p.maker + ' ' : '') + p.name : g.name }),
      p && !p.verified ? el('span', { class: 'mp-badge', text: T('unconfirmed') }) : null,
      el('span', { class: 'device-meta mp-devnames', text: names.join(' · ') }),
      p && setupPlan(g).length ? el('button', { type: 'button', class: 'btn btn-small mp-setup-btn', 'aria-expanded': 'false', onclick: () => toggleSetup(g.gid) }, T('setup_btn')) : null),
    el('div', { class: 'mp-setup', hidden: true }));
    if (!p) {
      const err = MP.failed[g.pid];
      a.append(el('p', { class: err ? 'form-error' : 'hint', text: err ? T('pic_err', { msg: err }) : T('pic_loading') },
        err ? ' ' : null, err ? el('button', { type: 'button', class: 'link-btn', onclick: () => { delete MP.failed[g.pid]; renderPics(); } }, T('retry')) : null));
      return a;
    }
    const txt = (o) => (isObj(o) ? String(o[lang] || o.en || '') : '');
    a.append(el('p', { class: 'hint mp-note' + (p.verified ? '' : ' is-unconfirmed'), text: txt(p.note) }));
    if (txt(p.factory)) a.append(el('p', { class: 'hint mp-note', text: txt(p.factory) }));
    for (const q of Array.isArray(p.ports) ? p.ports : []) {
      if (g.ports[q.id] || !p.controls.some((c) => c.port === q.id && c.type)) continue;
      a.append(el('p', { class: 'hint mp-port-note', text: g.all[q.id] ? T('port_off', { port: q.label, dev: g.all[q.id] }) : T('port_missing', { port: q.label }) }));
    }
    const [W, H] = p.size;
    const s = sv('svg', { class: 'mp-svg', viewBox: '0 0 ' + W + ' ' + H, role: 'group', 'aria-label': T('pic_label', { name: p.name }) });
    s.style.maxWidth = Math.round(Math.min(620, W * 2.6)) + 'px';
    s.append(sv('rect', { class: 'mp-body', x: 0.5, y: 0.5, width: W - 1, height: H - 1 }));
    // (the model's printed name isn't drawn: the heading above names it, in the same place for every controller)
    const order = p.controls.slice().sort((x, y) => (x.kind === 'key' && x.black ? 1 : 0) - (y.kind === 'key' && y.black ? 1 : 0));
    if (!MP.focus[g.gid] || !p.byId[MP.focus[g.gid]]) MP.focus[g.gid] = order.length ? order[0].id : null;
    for (const c of order) s.append(ctlShape(c, g));
    s.addEventListener('click', (e) => { const n = e.target.closest('.mp-ctl'); if (n) pickIt(g.gid, 'c:' + n.dataset.cid, n); });
    s.addEventListener('keydown', (e) => picKey(e, g, p));
    s.addEventListener('focusin', (e) => { const n = e.target.closest('.mp-ctl'); if (n) setRoving(s, g.gid, n.dataset.cid); });
    const panel = el('div', { class: 'mp-panel', role: 'group', 'aria-label': T('panel_label') });
    a.append(el('div', { class: 'mp-body-grid' }, el('div', { class: 'mp-pic' }, s), panel),
      el('div', { class: 'mp-seen-wrap' }));
    const src = (Array.isArray(p.sources) ? p.sources : []).filter((x) => isObj(x) && /^https:\/\//.test(String(x.url)));
    if (src.length) {
      const list = el('span');
      src.forEach((x, i) => list.append(i ? '; ' : '', el('a', { href: x.url, target: '_blank', rel: 'noopener noreferrer', class: 'inp-link', text: String(x.title) }),
        x.pages ? ' (' + T('src_pages', { p: x.pages }) + ')' : ''));
      const [pre, post] = T('sources', { list: '\u0000' }).split('\u0000');
      a.append(el('p', { class: 'hint mp-src' }, pre, list, post || ''));
    }
    return a;
  }
  // ---- "Set up this controller": cue-list actions for a controller with a profile. It fills in the draft, never saves
  // the parts it uses: [[the profile's control, the action, a name]]: up to eight faders, the row of eight pads (else buttons)
  // nearest above them, and two buttons for the pages (those with arrows, else the first two in a row that nothing else is bound to)
  function setupParts(p, on) {
    const usable = p.controls.filter((c) => c.type && c.number != null && c.channel != null && on(c));
    const rows = (kind) => {                         // top to bottom, each left to right
      const by = new Map();
      for (const c of usable) if (c.kind === kind) { const k = c.port + '|' + c.y; if (!by.has(k)) by.set(k, []); by.get(k).push(c); }
      return [...by.values()].map((r) => r.sort((a, b) => a.x - b.x)).sort((a, b) => a[0].y - b[0].y);
    };
    const faders = rows('fader').reduce((a, r) => (r.length > a.length ? r : a), []).slice(0, 8);
    const eights = (kind) => rows(kind).filter((r) => r.length >= 8);
    const wide = eights('pad').length ? eights('pad') : eights('button');
    const above = faders.length ? wide.filter((r) => r[0].y < faders[0].y) : [];
    const pads = ((faders.length ? above[above.length - 1] || wide[wide.length - 1] : wide[0]) || []).slice(0, 8);
    const rest = rows('button').map((r) => r.filter((c) => !pads.includes(c) && !/shift/i.test(c.label))).filter((r) => r.length > 1);
    let turn = null;
    for (const r of rest) {
      const i = r.findIndex((c, k) => /◀/.test(c.label) && r[k + 1] && /▶/.test(r[k + 1].label));
      if (i >= 0) { turn = [r[i], r[i + 1]]; break; }
    }
    if (!turn) {
      const free = rest.map((r) => r.filter((c) => boundTo(on(c), c.type, c.channel, c.number).every((x) => x.action && /^page_(prev|next)$/.test(x.action.do)))).find((r) => r.length > 1);
      if (free) turn = free.slice(0, 2);
    }
    return [...faders.map((c, i) => [c, { do: 'slot_level', slot: i + 1 }, T('name_level', { n: i + 1 })]),
      ...pads.map((c, i) => [c, { do: 'slot_go', slot: i + 1 }, T('name_go', { n: i + 1 })]),
      ...(turn && (faders.length || pads.length) ? [[turn[0], { do: 'page_prev' }, T('name_prev')], [turn[1], { do: 'page_next' }, T('name_next')]] : [])];
  }
  // what it would do to the draft: [{key, t, action, name, state, c, off}]. state: 'new' (a new control), 'add' (c has no action
  // and gets one), 'replace' (c's action goes), 'move' (what is bound there is of the other kind), 'done'. off: controls unbound
  // from it. Only 'new' and 'add' are ticked from the start: an action somebody has set goes only when they tick it
  function setupPlan(g) {
    const p = MP.profiles[g.pid];
    return setupParts(p, (c) => g.ports[c.port]).map(([ctl, action, name]) => {
      const t = targetOf(g.gid, 'c:' + ctl.id), bound = boundTo(t.dev, t.type, t.ch, t.num);
      const row = { key: ctl.id, t, action, name, c: null, off: [], state: 'new' };
      if (!bound.length) return row;
      if (bound.some((c) => stable(c.action) === stable(action))) return Object.assign(row, { state: 'done' });
      const acting = bound.filter((c) => c.action), own = bound.filter((c) => c.kind === t.kind);
      row.c = own.find((c) => c.action) || own[0] || null;
      row.off = row.c ? acting.filter((c) => c !== row.c) : bound;
      row.state = !row.c ? 'move' : acting.length ? 'replace' : 'add';
      return row;
    });
  }
  const setupTicked = (r) => (r.key in MP.setup.ticks ? MP.setup.ticks[r.key] : r.state === 'new' || r.state === 'add');
  function toggleSetup(gid) {
    const open = MP.setup && MP.setup.gid === gid;
    MP.setup = open ? null : { gid, ticks: {} };
    renderPics();
    const a = [...R.picList.children].find((x) => x.dataset.gid === gid), f = a && a.querySelector(open ? '.mp-setup-btn' : '.mp-setup-title');
    if (f) f.focus();
  }
  function renderSetup(a, g) {
    const box = a.querySelector('.mp-setup'), btn = a.querySelector('.mp-setup-btn');
    if (!box || !btn) return;
    const open = !!MP.setup && MP.setup.gid === g.gid;
    btn.setAttribute('aria-expanded', String(open));
    box.hidden = !open;
    if (!open) { box.dataset.sig = ''; box.replaceChildren(); return; }
    const plan = I.ctl.loaded ? setupPlan(g) : [];
    const sig = host.lang() + I.ctl.loaded + I.ctl.list.length + JSON.stringify([MP.setup.ticks, plan.map((r) => [r.key, r.state, r.c && [ctlName(r.c), r.c.action], r.off.map(ctlName)])]);
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    const fid = document.activeElement && box.contains(document.activeElement) ? document.activeElement.dataset.fid : null;
    const tid = 'mpSetup-' + g.gid.slice(2).replace(/[^A-Za-z0-9_-]/g, '_');
    const row = (r) => {
      const names = r.off.map((c) => (host.lang() === 'sv' ? '”' : '“') + ctlName(c) + '”').join(', ');
      const why = [r.state === 'add' ? T('setup_add', { name: ctlName(r.c) }) : r.state === 'replace' && r.c.action ? T('setup_replace', { name: ctlName(r.c), act: actText(r.c.action) }) : '',
        names ? T('setup_off', { names }) : ''].filter(Boolean).join(' ');
      return el('li', null, el('label', { class: 'mp-setup-row' },
        el('input', { type: 'checkbox', checked: setupTicked(r), 'data-fid': 'su:' + r.key, onchange: (e) => { MP.setup.ticks[r.key] = e.target.checked; renderPics(); } }),
        el('span', null, el('span', { text: T('setup_row', { label: r.t.label, act: actText(r.action) }) }), why ? el('span', { class: 'hint mp-setup-why', text: why }) : null)));
    };
    const have = plan.filter((r) => r.c || r.off.length), fresh = plan.filter((r) => r.state === 'new'), done = plan.filter((r) => r.state === 'done').length;
    const chosen = plan.filter((r) => r.state !== 'done' && setupTicked(r));
    const total = I.ctl.list.length + chosen.filter((r) => !r.c).length, full = total > 64, can = chosen.length > 0 && !full;
    const go = el('button', { type: 'button', class: 'btn btn-small btn-primary', 'data-fid': 'su-go', 'aria-disabled': can ? 'false' : 'true',
      onclick: () => { if (can) applySetup(g, chosen); } }, chosen.length === 1 ? T('setup_go_1') : chosen.length ? T('setup_go', { n: chosen.length }) : T('setup_none'));
    box.setAttribute('role', 'group'); box.setAttribute('aria-labelledby', tid);
    box.replaceChildren(...[el('h5', { class: 'mp-sub mp-setup-title', id: tid, tabindex: '-1', text: T('setup_title', { name: g.name }) }),
      el('p', { class: 'hint', text: I.ctl.loaded ? T('setup_intro') : T('loading') }),
      ...[['setup_have', have], ['setup_new', fresh]].filter((x) => x[1].length).map(([k, list]) => el('div', null, el('h6', { class: 'mp-field-label mp-setup-sub', text: T(k) }), el('ul', { class: 'mp-setup-list' }, list.map(row)))),
      done ? el('p', { class: 'hint', text: done === 1 ? T('setup_done_1') : T('setup_done_n', { n: done }) }) : null,
      full ? el('p', { class: 'form-error', text: T('setup_full', { n: total }) }) : null,
      el('div', { class: 'mp-setup-btns' }, go, el('button', { type: 'button', class: 'btn btn-small', 'data-fid': 'su-no', onclick: () => toggleSetup(g.gid) }, T('cancel')))].filter(Boolean));
    if (fid) { const f = box.querySelector('[data-fid="' + CSS.escape(fid) + '"]'); if (f) f.focus({ preventScroll: true }); }
  }
  function applySetup(g, rows) {
    for (const r of rows) {
      for (const c of r.off) c.bind = null;
      if (r.c) { r.c.action = r.action; continue; }
      let id;
      do { id = 'c-' + Math.random().toString(36).slice(2, 10); } while (I.ctl.list.some((c) => c.id === id));
      I.ctl.list.push({ id, name: newName(r.name), kind: r.t.kind, bind: { source: 'midi', device: r.t.dev, channel: r.t.ch, type: r.t.type, number: r.t.num }, action: r.action, default: 0, _new: true });
    }
    toggleSetup(g.gid);
    ctlChanged();
    host.toast(T('setup_made'));
  }
  function ctlShape(c, g) {
    const { x, y, w, h } = c;
    const n = sv('g', { class: 'mp-ctl mp-' + c.kind + (c.kind === 'key' && c.black ? ' is-black' : '') + (g.ports[c.port] ? '' : ' is-away')
      + (!c.type ? ' is-none' : c.number == null || c.channel == null ? ' is-unknown' : ''),
      'data-cid': c.id, role: 'button', tabindex: MP.focus[g.gid] === c.id ? '0' : '-1' });
    const cx = x + w / 2, cy = y + h / 2;
    if (c.kind === 'fader') {
      n.append(sv('rect', { class: 'mp-slot', x: cx - 0.7, y, width: 1.4, height: h }), sv('rect', { class: 'mp-shape mp-cap', x, y: y + h - 5, width: w, height: 5 }));
    } else if (c.kind === 'knob' || c.kind === 'encoder' || c.kind === 'jack') {
      const r = Math.min(w, h) / 2;
      n.append(sv('circle', { class: 'mp-shape', cx, cy, r: c.kind === 'jack' ? r * 0.7 : r }));
      if (c.kind === 'knob') n.append(sv('line', { class: 'mp-pointer', x1: cx, y1: cy, x2: cx, y2: cy - r * 0.85 }));
    } else n.append(sv('rect', { class: 'mp-shape', x, y, width: w, height: h }));
    const tall = c.kind === 'fader' || h > w * 2.2;
    const fs = clamp((tall ? w : Math.min(w, h)) * (c.kind === 'fader' ? 0.55 : 0.34), 2.4, 4.4);
    const t = sv('text', { class: 'mp-name', x: cx, y: cy, 'font-size': fs.toFixed(2), 'text-anchor': 'middle', 'dominant-baseline': 'central',
      transform: tall ? 'rotate(-90 ' + cx + ' ' + cy + ')' : null });
    t.dataset.max = String(Math.max(2, Math.floor((tall ? h - 2 : w - 1) / (fs * 0.58))));
    n.append(t, sv('title'));
    return n;
  }
  function setRoving(s, gid, cid) {
    MP.focus[gid] = cid;
    for (const n of s.querySelectorAll('.mp-ctl')) n.setAttribute('tabindex', n.dataset.cid === cid ? '0' : '-1');
  }
  function picKey(e, g, p) {
    const n = e.target.closest('.mp-ctl');
    if (!n) return;
    const c = p.byId[n.dataset.cid];
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickIt(g.gid, 'c:' + c.id, n); return; }
    const dirs = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] };
    let next = null;
    if (e.key === 'Home' || e.key === 'End') { const all = p.controls; next = e.key === 'Home' ? all[0] : all[all.length - 1]; }
    else if (dirs[e.key]) {
      const [dx, dy] = dirs[e.key], ax = c.x + c.w / 2, ay = c.y + c.h / 2;
      let best = Infinity;
      for (const o of p.controls) {
        if (o === c) continue;
        const ox = o.x + o.w / 2 - ax, oy = o.y + o.h / 2 - ay;
        const along = ox * dx + oy * dy, across = Math.abs(ox * dy) + Math.abs(oy * dx);
        if (along <= 0.5) continue;
        const score = along + 2.5 * across;
        if (score < best) { best = score; next = o; }
      }
    } else return;
    e.preventDefault();
    if (!next) return;
    const s = n.ownerSVGElement, m = s.querySelector('[data-cid="' + CSS.escape(next.id) + '"]');
    if (m) { setRoving(s, g.gid, next.id); m.focus(); }
  }
  function pickIt(gid, id, node) {
    MP.pick = { gid, id };
    renderPics();
    if (node && node.isConnected && document.activeElement !== node) node.focus({ preventScroll: true });
  }
  function unknownArticle(dev) {
    const tid = 'mpT-u-' + Math.random().toString(36).slice(2, 8);
    return el('article', { class: 'mp-dev mp-unknown', 'aria-labelledby': tid },
      el('header', { class: 'mp-head' }, el('h4', { class: 'mini-title', id: tid, text: dev })),
      el('p', { class: 'hint mp-note', text: T('seen_intro') }),
      el('div', { class: 'mp-body-grid' }, el('div', { class: 'mp-seen-wrap' }), el('div', { class: 'mp-panel', role: 'group', 'aria-label': T('panel_label') })));
  }
  // the messages to list: all of an unknown device's, the ones a profile doesn't have for a known one
  function seenRows(w) {
    const rows = [];
    const add = (dev, skip) => {
      const m = MP.seen[dev];
      if (!m) return;
      for (const [k, s] of m) if (!skip || !skip(s)) rows.push(Object.assign({ dev, k }, s));
    };
    if (w.dev) add(w.dev, null);
    else {
      const p = MP.profiles[w.g.pid];
      if (!p) return rows;
      for (const [port, dev] of Object.entries(w.g.ports)) add(dev, (s) => !!p.index[port + '|' + mkey(s.type, s.ch, s.num)]);
    }
    return rows.sort((a, b) => (a.dev < b.dev ? -1 : a.dev > b.dev ? 1 : 0) || (a.type < b.type ? -1 : a.type > b.type ? 1 : 0) || a.ch - b.ch || a.num - b.num).slice(0, 96);
  }
  function renderSeen(a, w) {
    const box = a.querySelector('.mp-seen-wrap');
    if (!box) return;
    const rows = seenRows(w);
    const sig = host.lang() + JSON.stringify(rows.map((r) => r.dev + '|' + r.k));
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    const fid = document.activeElement && box.contains(document.activeElement) ? document.activeElement.dataset.sid : null;
    const kids = [];
    if (!w.dev && rows.length) kids.push(el('h5', { class: 'mp-sub', text: T('other_title') }), el('p', { class: 'hint', text: T('other_intro') }));
    if (w.dev && !rows.length) kids.push(el('p', { class: 'hint', text: T('seen_none') }));
    if (rows.length) {
      kids.push(el('ul', { class: 'mp-seen' }, rows.map((r) => {
        const id = 's:' + r.dev + '|' + r.k;
        return el('li', null, el('button', { type: 'button', class: 'mp-cell', 'data-sid': id, 'aria-pressed': 'false', onclick: (e) => pickIt(w.gid, id, e.currentTarget) },
          el('span', { class: 'mp-cell-msg', text: msgText(r.type, r.ch, r.num) }), el('span', { class: 'mp-cell-name' }),
          el('span', { class: 'mp-cell-bar', 'aria-hidden': 'true' }, el('span'))));
      })));
    }
    box.replaceChildren(...kids);
    if (fid) { const b = box.querySelector('[data-sid="' + CSS.escape(fid) + '"]'); if (b) b.focus({ preventScroll: true }); }
  }
  function renderPanel(a, w) {
    const box = a.querySelector('.mp-panel');
    if (!box) return;
    const t = MP.pick && MP.pick.gid === w.gid ? targetOf(w.gid, MP.pick.id) : null;
    const bound = t && t.dev && t.type && t.num != null && t.ch != null ? boundTo(t.dev, t.type, t.ch, t.num) : [];
    const outName = t && t.dev ? (midiDevs().find((x) => x.name === t.dev) || {}).output || t.dev : '';
    const outs = I.midi.data && Array.isArray(I.midi.data.outputs) ? I.midi.data.outputs : [];
    const outOn = outs.some((o) => isObj(o) && o.name === outName && o.on);
    const sig = host.lang() + JSON.stringify([MP.pick, !!t, I.ctl.loaded, bound.map((c) => [c.id, c.kind, !!c.color]),
      I.ctl.list.map((c) => [c.id, c.name]), outOn, t && t.dev]);
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    const fid = document.activeElement && box.contains(document.activeElement) ? document.activeElement.dataset.fid : null;
    const kids = [];
    if (!t) kids.push(el('p', { class: 'hint', text: T(w.dev ? 'sel_seen' : 'sel_none') }));
    else {
      kids.push(el('h5', { class: 'mp-sub mp-sel-title', text: t.label }));
      if (t.type && t.num != null && t.ch != null) kids.push(el('p', { class: 'mp-sel-msg', text: msgText(t.type, t.ch, t.num) }));
      if (t.ctl && t.p && Array.isArray(t.p.ports) && t.p.ports.length > 1) {
        const q = t.p.ports.find((x) => x.id === t.ctl.port);
        if (q) kids.push(el('p', { class: 'hint', text: q.label }));
      }
      if (!t.type) kids.push(el('p', { class: 'hint', text: T('no_msg') }));
      else if (t.num == null || t.ch == null) kids.push(el('p', { class: 'hint', text: T('num_unknown') }));
      else if (!t.dev) kids.push(el('p', { class: 'hint', text: T('ctl_away') }));
      else {
        if (t.ctl && t.ctl.verified === false) kids.push(el('p', { class: 'hint mp-unverified', text: T('ctl_unverified') }));
        if (!I.ctl.loaded) kids.push(el('p', { class: 'hint', text: T('loading') }));
        else {
          const lab = T('bind_of', { label: t.label });
          kids.push(el('label', { class: 'mp-field' }, el('span', { class: 'mp-field-label', text: T('bound_to_l') }),
            el('select', { class: 'inp-kind mp-bind', 'data-fid': 'mpb:' + w.gid, 'aria-label': lab, onchange: (e) => bindPick(t, e.target.value) },
              el('option', { value: '', selected: !bound.length, text: T('opt_none') }),
              I.ctl.list.map((c) => el('option', { value: c.id, selected: !!bound[0] && bound[0].id === c.id, text: ctlName(c) })),
              I.ctl.list.length < 64 ? el('option', { value: '+new', text: T('opt_new', { name: newName(t.label) }) }) : null)));
          if (bound.length > 1) kids.push(el('p', { class: 'hint', text: T('also_bound', { names: bound.slice(1).map(ctlName).join(', ') }) }));
          if (t.light) {
            const b0 = bound[0];
            if (b0 && b0.kind === 'button') kids.push(colourFields(b0, t.light, 'mpc:', false), el('p', { class: 'hint', text: T('padc_hint') }));
            else kids.push(el('p', { class: 'hint', text: T(b0 ? 'pad_button_only' : 'pad_bind_first') }));
            if (!outOn) kids.push(el('p', { class: 'hint mp-out' }, T('pad_out_off', { name: outName }) + ' ', el('a', { href: '#outputs/midi', class: 'inp-link', text: T('pad_out_link') }), '.'));
          }
        }
      }
    }
    box.replaceChildren(...kids);
    if (fid) { const f = box.querySelector('[data-fid="' + CSS.escape(fid) + '"]'); if (f) f.focus({ preventScroll: true }); }
  }
  function renderPics() {
    if (!R.pics) return;
    const d = I.midi.data;
    const show = !host.remote() && !!d && d.supported !== false && !I.midi.old;
    R.pics.hidden = !show;
    if (!show) return;
    R.picsTitle.textContent = T('pics_title');
    R.picsIntro.textContent = T('pics_intro');
    const G = picGroups();
    const want = [...G.known.map((g) => ({ gid: g.gid, g })), ...G.unknown.map((dev) => ({ gid: 'u:' + dev, dev }))];
    R.picsNone.hidden = want.length > 0;
    R.picsNone.firstChild.textContent = T('pics_none') + ' ';
    R.picsNone.querySelector('a').textContent = T('midi_link');
    const have = new Map([...R.picList.children].map((a) => [a.dataset.gid, a]));
    let prev = null;
    for (const w of want) {
      if (w.g) loadProfile(w.g.pid);
      let a = have.get(w.gid);
      have.delete(w.gid);
      const sig = host.lang() + (w.g ? JSON.stringify([w.g.ports, w.g.all, !!MP.profiles[w.g.pid], MP.failed[w.g.pid] || '',
        Object.values(w.g.ports).map((n) => !!(midiDevs().find((d) => d.name === n) || {}).online)]) : '');
      if (!a || a.dataset.sig !== sig) {
        const had = a && a.contains(document.activeElement);
        const n = w.g ? knownArticle(w.g) : unknownArticle(w.dev);
        n.dataset.sig = sig; n.dataset.gid = w.gid;
        if (a) a.replaceWith(n);
        a = n;
        if (had) { const f = a.querySelector('.mp-ctl[tabindex="0"]'); if (f) f.focus({ preventScroll: true }); }
      }
      if (prev ? prev.nextElementSibling !== a : R.picList.firstElementChild !== a) { if (prev) prev.after(a); else R.picList.prepend(a); }
      prev = a;
      renderSeen(a, w);
      renderPanel(a, w);
      if (w.g) renderSetup(a, w.g);
    }
    for (const a of have.values()) a.remove();
    if (MP.pick && !want.some((w) => w.gid === MP.pick.gid)) MP.pick = null;
    paintPics();
  }

  // ---- painting: names, colours and what moves (in place; the live feed calls paintMoved ten times a second)
  function paintPics() {
    if (!R.view) return;
    const ctlById = new Map(I.ctl.list.map((c) => [c.id, c]));
    for (const inp of R.view.querySelectorAll('input[data-cc]')) {
      const [cid, which] = inp.dataset.cc.split(':'), c = ctlById.get(cid);
      if (c && inp !== document.activeElement && inp.value !== padColour(c, which)) inp.value = padColour(c, which);
    }
    for (const sw of R.view.querySelectorAll('[data-sw]')) {
      const [cid, which] = sw.dataset.sw.split(':'), c = ctlById.get(cid), h = c ? shownAs(sw._light, padColour(c, which)) : null;
      if (!h) continue;
      sw.style.background = h;
      sw.title = T('shows_of', { hex: h });
    }
    if (!R.pics || R.pics.hidden) return;
    const G = picGroups(), byGid = new Map(G.known.map((g) => [g.gid, g]));
    for (const a of R.picList.children) {
      const g = byGid.get(a.dataset.gid), p = g && MP.profiles[g.pid];
      if (p) {
        for (const n of a.querySelectorAll('.mp-ctl')) {
          const c = p.byId[n.dataset.cid];
          if (!c) continue;
          const dev = g.ports[c.port];
          const bound = dev && c.type && c.number != null && c.channel != null ? boundTo(dev, c.type, c.channel, c.number) : [];
          const names = bound.map(ctlName).join(', ');
          const t = n.querySelector('.mp-name'), max = Number(t.dataset.max) || 4;
          const show = names.length > max ? names.slice(0, Math.max(1, max - 1)) + '…' : names;
          if (t.textContent !== show) t.textContent = show;
          const state = !c.type ? T('ctl_nomsg') : c.number == null || c.channel == null ? T('ctl_nonum') : !dev ? T('ctl_away')
            : names ? T('ctl_bound', { names }) : T('ctl_free');
          const label = c.label + ': ' + state;
          if (n.getAttribute('aria-label') !== label) { n.setAttribute('aria-label', label); n.lastChild.textContent = label; }
          n.classList.toggle('is-bound', bound.length > 0);
          n.classList.toggle('is-selected', !!MP.pick && MP.pick.gid === g.gid && MP.pick.id === 'c:' + c.id);
          const b0 = bound[0], light = c.light ? p.lights[c.light] : null;
          n._fill = light && b0 && b0.kind === 'button' ? [shownAs(light, padColour(b0, 'off')), shownAs(light, padColour(b0, 'on'))] : null;
        }
      }
      for (const b of a.querySelectorAll('.mp-cell')) {
        const id = b.dataset.sid, bar = id.lastIndexOf('|'), dev = id.slice(2, bar), s = MP.seen[dev] && MP.seen[dev].get(id.slice(bar + 1));
        if (!s) continue;
        const names = boundTo(dev, s.type, s.ch, s.num).map(ctlName).join(', ');
        const nm = b.querySelector('.mp-cell-name');
        if (nm.textContent !== (names || T('ctl_free'))) nm.textContent = names || T('ctl_free');
        nm.classList.toggle('is-none', !names);
        b.setAttribute('aria-pressed', String(!!MP.pick && MP.pick.id === id));
      }
    }
    paintMoved();
  }
  function paintMoved() {
    if (!R.pics || R.pics.hidden) return;
    const moved = I.live && isObj(I.live.midi) && isObj(I.live.midi.moved) ? I.live.midi.moved : {};
    const hot = {};                                 // device -> Set(keys that moved, or notes held)
    for (const [dev, rows] of Object.entries(moved)) {
      if (!Array.isArray(rows)) continue;
      const set = hot[dev] = new Map();
      for (const r of rows) if (Array.isArray(r)) set.set(mkey(r[0], r[1], r[2]), fin(r[3]) ? r[3] : 0);
    }
    const G = picGroups(), byGid = new Map(G.known.map((g) => [g.gid, g]));
    for (const a of R.picList.children) {
      const g = byGid.get(a.dataset.gid), p = g && MP.profiles[g.pid];
      if (p) {
        for (const n of a.querySelectorAll('.mp-ctl')) {
          const c = p.byId[n.dataset.cid], dev = c && g.ports[c.port];
          if (!dev || !c.type) continue;
          const k = mkey(c.type, c.channel, c.number), h = hot[dev], on = !!h && h.has(k);
          n.classList.toggle('is-moved', on);
          const s = MP.seen[dev] && MP.seen[dev].get(k), v = s ? s.value / 127 : 0;
          const shape = n.querySelector('.mp-shape');
          if (n._fill) shape.style.fill = n._fill[on && (c.type === 'cc' || h.get(k) > 0) ? 1 : 0];
          else if (shape.style.fill) shape.style.fill = '';
          if (c.kind === 'fader') shape.setAttribute('y', (c.y + (c.h - 5) * (1 - v)).toFixed(2));
          else if (c.kind === 'knob') {
            const ptr = n.querySelector('.mp-pointer');
            if (ptr) ptr.setAttribute('transform', 'rotate(' + (-135 + 270 * v).toFixed(1) + ' ' + (c.x + c.w / 2) + ' ' + (c.y + c.h / 2) + ')');
          }
        }
      }
      for (const b of a.querySelectorAll('.mp-cell')) {
        const id = b.dataset.sid, bar = id.lastIndexOf('|'), dev = id.slice(2, bar), k = id.slice(bar + 1);
        b.classList.toggle('is-moved', !!hot[dev] && hot[dev].has(k));
        const s = MP.seen[dev] && MP.seen[dev].get(k);
        b.querySelector('.mp-cell-bar > span').style.transform = 'scaleX(' + (s ? s.value / 127 : 0).toFixed(3) + ')';
      }
    }
  }
  function liveMoved() {                            // the live feed: remember the values, redraw lists that got a new message
    const moved = I.live && isObj(I.live.midi) && isObj(I.live.midi.moved) ? I.live.midi.moved : null;
    let added = false;
    if (moved) for (const [dev, rows] of Object.entries(moved)) if (noteSeen(dev, rows)) added = true;
    if (added) renderPics(); else paintMoved();
  }

  // ---------------------------------------------------------------- live feed
  function onLive(m) {
    if (!isObj(m)) return;
    I.level = fin(m.level) ? m.level : 0;
    I.bpm = fin(m.bpm) ? m.bpm : null;
    I.tapped = !!m.tap && m.tap.bpm != null;
    const prevL = learning();
    if (isObj(m.controls)) I.live = m.controls;
    const c = I.live;
    if (c) {
      // the screen controller follows the bus (another browser may move it), except what is under the pointer
      const now = Date.now();
      if (isObj(c.screen)) {
        const fs = Array.isArray(c.screen.faders) ? c.screen.faders : [];
        const ps = Array.isArray(c.screen.pads) ? c.screen.pads : [];
        for (let i = 0; i < 8; i++) {
          if (I.screen.local[i] < now && fin(fs[i]) && R.faders && document.activeElement !== R.faders[i]) {
            const v = clamp(Math.round(fs[i] * 100), 0, 100);
            if (v !== Math.round(I.screen.faders[i])) { I.screen.faders[i] = v; paintFader(i); }
          }
          if (I.screen.local[i + 8] < now && typeof ps[i] === 'boolean' && R.pads && document.activeElement !== R.pads[i] && ps[i] !== I.screen.pads[i]) {
            I.screen.pads[i] = ps[i]; paintPad(i);
          }
        }
      }
      const L = learning();
      const F = I.learnFor;
      if (F && L && L.project === F.project && L.control === F.control) {
        F.ended = 0;
        if (!F.seen) { F.seen = true; F.started = L.started != null ? L.started : null; }
        else if (F.started != null && L.started != null && L.started !== F.started) I.learnFor = null;   // restarted elsewhere: theirs now
      } else if (F && L && (F.seen || Date.now() - F.at > 3000)) I.learnFor = null;   // another Learn replaced ours
      onLearned(c.learned);                          // (a bind ends ours, with its own message)
      if (I.learnFor && I.learnFor.seen && !L) {     // it ended: a bind comes as "learned" once the server saved it
        const E = I.learnFor;
        if (!E.ended) E.ended = Date.now();
        else if (Date.now() - E.ended > 2500) {      // no bind came: it timed out (told only in this tab) or was cancelled
          I.learnFor = null;
          if (Date.now() - E.at > 25000) host.toast(T('learn_stopped'));
        }
      } else if (I.learnFor && !I.learnFor.seen && !L && Date.now() - I.learnFor.at > 3000) I.learnFor = null;   // never saw it start
      if (JSON.stringify(prevL) !== JSON.stringify(L)) renderControls();
      onBlocked(c.blocked);
    }
    if (!I.visible) return;
    if (I.sub === 'controls') { paintMeters(); liveMoved(); }
    else if (I.sub === 'midi' && R.midiDevs) paintActivity();
    else if (I.sub === 'music') paintMusic();
  }

  // ---------------------------------------------------------------- Night: actions wait for the morning
  const nightOn = () => {
    const S = host.state(), n = S && S.night;
    return !!(n && n.active && !(n.lit_until && n.lit_until * 1000 > Date.now()));
  };
  function onBlocked(B) {
    const b = isObj(B) && (B.reason === 'night' || B.reason === 'show') && B.control && isOn() && I.live && I.live.project === I.pid ? B : null;
    const key = b ? String(b.control) + '|' + String(b.at) : '';
    if (key === (I.blockedKey || '')) return;
    I.blockedKey = key;
    I.blocked = b;
    if (R.ctlList) for (const p of R.ctlList.querySelectorAll('[data-blocked]')) {
      const on = !!b && p.dataset.blocked === String(b.control);
      const c = on ? I.ctl.list.find((x) => x.id === b.control) : null;
      p.hidden = !on;
      p.textContent = on ? T(b.reason === 'show' ? 'show_owns' : 'blocked', { name: c ? ctlName(c) : String(b.control) }) : '';
    }
    renderNight();
  }
  function renderNight() {
    if (!R.night) return;
    const show = !host.remote() && I.sub === 'controls' && (nightOn() || !!(I.blocked && I.blocked.reason === 'night'));
    R.night.hidden = !show;
    if (!show) return;
    const b = I.blocked && I.blocked.reason === 'night' ? I.blocked : null, c = b ? I.ctl.list.find((x) => x.id === b.control) : null;
    const txt = T('night_block') + (b ? ' ' + T('blocked_now', { name: c ? ctlName(c) : String(b.control) }) : '');
    if (R.nightText.textContent !== txt) R.nightText.textContent = txt;
    R.nightBtn.textContent = T('night_light');
    const p = (host.state() || {}).project;
    R.nightOff.hidden = !p || p.id === 'office';     // (the office is meant to go dark)
    if (p) R.nightOff.textContent = T('night_off', { name: p.name });
  }
  async function nightOff() {
    try {
      await req('POST', '/api/settings', { night: { on: false } });
      const S = host.state(); host.toast(T('night_is_off', { name: S && S.project ? S.project.name : '' }));
      if (host.refresh) host.refresh();
    }
    catch (e) { host.toast(T('save_err', { msg: errText(e) }), true); }
  }
  async function lightUp() {                        // "Light up for an hour": actions run again at once
    try { await req('POST', '/api/night/light', { minutes: 60 }); if (host.refresh) host.refresh(); }
    catch (e) { host.toast(T('save_err', { msg: errText(e) }), true); }
  }

  // ---------------------------------------------------------------- network inputs (phase 10: OSC, Art-Net and sACN in, netin.py)
  // The open project's settings are a draft with its own Save (like the controls); the status is the project on the
  // lights' (GET /api/inputs, polled while the section is open). Controls bind to an OSC address or a DMX channel
  // here as well (typed, or with Learn), and faders get the pick and layer actions.
  const NET_KINDS = ['osc', 'artnet', 'sacn'];
  const NET_DEFAULT = { osc: { on: false, port: 9000 }, artnet: { on: false }, sacn: { on: false, universes: [1] } };
  const copyNet = (c) => {
    const o = JSON.parse(JSON.stringify(isObj(c) ? c : {}));
    for (const k of NET_KINDS) o[k] = Object.assign({}, NET_DEFAULT[k], isObj(o[k]) ? o[k] : {});
    return o;
  };
  const OSC_OK = /^(\/[!-~]+)+$/;
  function oscProblem(a) {
    const s = String(a || '').trim();
    if (!s || s.length > 128 || !OSC_OK.test(s) || /[ #*,?[\]{}]/.test(s) || s.includes('//')) return T('bad_osc');
    if (/^\/(lightshaders|roomlights)(\/|$)/.test(s)) return T('bad_osc');
    return '';
  }
  const wholeIn = (t, a, b) => (/^\d+$/.test(String(t).trim()) && +t >= a && +t <= b ? +t : null);
  function parseUnis(t) {
    const parts = String(t).split(/[\s,;]+/).filter(Boolean);
    const out = [];
    for (const p of parts) {
      const u = wholeIn(p, 1, 63999);
      if (u == null) return null;
      if (!out.includes(u)) out.push(u);
    }
    return out.length >= 1 && out.length <= 16 ? out : null;
  }
  function netConf() {                              // the draft as the server takes it (as typed where it doesn't parse)
    const N = I.net, o = copyNet(N.draft);
    const port = wholeIn(N.text.port, 1024, 65535);
    o.osc.port = port != null ? port : N.text.port;
    const u = parseUnis(N.text.unis);
    o.sacn.universes = u || N.text.unis;
    return o;
  }
  function validateNet() {
    const N = I.net, bad = {};
    const port = wholeIn(N.text.port, 1024, 65535);
    if (port == null || port === 6454 || port === 5568) bad.port = T('bad_port');
    if (!parseUnis(N.text.unis)) bad.unis = T('bad_unis');
    N.bad = bad;
  }
  function netReset(quiet) {
    const N = I.net;
    N.draft = copyNet(N.saved);
    N.text = { port: String(N.draft.osc.port), unis: (Array.isArray(N.draft.sacn.universes) ? N.draft.sacn.universes : [1]).join(', ') };
    N.saveErr = null;
    netChanged(quiet !== false);
  }
  function netChanged(quiet) {
    const N = I.net;
    validateNet();
    N.dirty = N.loaded && !!N.saved && stable(netConf()) !== stable(copyNet(N.saved));
    renderNet();
    renderSubs();
    if (host.onDirty) host.onDirty(quiet);
  }
  async function loadNet() {
    if (host.remote()) return;
    const N = I.net, pid = I.pid, seq = N.seq;
    N.busy = true;
    try {
      const d = await req('GET', pidPath(pid, 'inputs'));
      if (seq !== N.seq) return;
      N.saved = copyNet(d && d.inputs);
      N.loaded = true; N.err = null; N.old = false;
      N.rev = netRev(); N.stale = false;
      netReset(true);
    } catch (e) {
      if (seq !== N.seq) return;
      N.old = !!e.missing;
      N.err = N.old ? null : errText(e);
      render();
    } finally { if (seq === N.seq) N.busy = false; }
  }
  async function saveNet(quiet) {
    const N = I.net;
    if (N.saving) return false;
    if (!N.dirty) return true;
    if (Object.keys(N.bad).length) { N.saveErr = T('fix_first'); renderNet(); return false; }
    if (N.stale) {                                  // saved elsewhere since this draft began: never overwrite it unasked
      const ok = await host.ask({ title: T('net_stale_title'), text: T('net_stale_text'), go: T('stale_go'), danger: true });
      if (!ok) return false;
      N.stale = false;
    }
    const pid = I.pid, seq = N.seq, sent = stable(netConf());
    N.saving = true; N.saveErr = null; renderNet();
    try {
      const d = await req('PUT', pidPath(pid, 'inputs'), { inputs: netConf() });
      if (seq !== N.seq) return false;
      N.saving = false;
      N.ownSave = Date.now();                        // (the revision this save makes is ours: netRevChanged adopts it)
      N.saved = copyNet(d && d.inputs);
      if (isObj(d && d.status)) N.status = d.status;
      if (stable(netConf()) === sent) netReset(false); else netChanged(false);   // edits made meanwhile stay in the draft
      if (!quiet) host.toast(T('net_saved'));
      return true;
    } catch (e) {
      if (seq !== N.seq) return false;
      N.saving = false;
      N.saveErr = errText(e);
      renderNet();
      return false;
    }
  }
  async function askDiscardNet() {
    if (!I.net.dirty || I.net.saving) return;
    const ok = await host.ask({ title: T('net_discard_title'), text: T('net_discard_text'), go: T('discard_go'), danger: true });
    if (ok) {
      const stale = I.net.stale;
      netReset(false); host.toast(T('discarded'));
      if (stale) { I.net.stale = false; loadNet(); }   // (saved elsewhere meanwhile: the server's is newer)
    }
  }
  // ---- inputs saved elsewhere (another browser, the API, a colleague's Claude): state.inputs_rev, as controls_rev
  const netRev = () => { const S = host.state(); const r = S && isObj(S.inputs_rev) ? S.inputs_rev[I.pid] : null; return fin(r) ? r : 0; };
  function netRevChanged() {
    const N = I.net;
    if (!N.loaded || N.busy) return;
    const rev = netRev();
    if (rev === N.rev) return;
    N.rev = rev;
    if (N.saving || (N.ownSave && Date.now() - N.ownSave < 3000)) { N.ownSave = 0; return; }   // (our own save)
    if (!N.dirty) loadNet();                                  // nothing of ours to lose: show what was saved
    else { N.stale = true; renderNet(); }                     // a draft: Save asks before replacing theirs
  }
  async function loadNetStatus() {
    try {
      const d = await req('GET', '/api/inputs');
      I.net.status = isObj(d) ? d : null; I.net.statusOld = false;
    } catch (e) { I.net.statusOld = !!e.missing; }
    paintNet();
  }
  function pollNet() {
    clearTimeout(I.net.timer);
    if (!I.visible || document.hidden || host.remote() || I.sub !== 'network') return;
    loadNetStatus().finally(() => { I.net.timer = setTimeout(pollNet, 1000); });
  }

  // ---- the controls saved elsewhere (another browser, Learn, the desk patch through the API): state.controls_rev
  const ctlRev = () => { const S = host.state(); const r = S && isObj(S.controls_rev) ? S.controls_rev[I.pid] : null; return fin(r) ? r : 0; };
  function ctlRevChanged() {
    const C = I.ctl;
    if (!C.loaded || C.busy) return;
    const rev = ctlRev();
    if (rev === C.rev) return;
    if (C.file != null) { if (C.saving) return; C.rev = rev; lookControls(); return; }      // (after the save this looks once more)
    C.rev = rev;
    if (C.saving || (C.ownSave && Date.now() - C.ownSave < 3000)) { C.ownSave = 0; return; }   // (our own save)
    if (!C.dirty) loadControls();                             // nothing of ours to lose: show what was saved
    else { C.stale = true; renderCtlSave(); }                 // a draft: Save asks before replacing theirs
  }

  // ---- universes no input hears (Art-Net hears 0..32767 when on; sACN only the universes listed)
  function unheard(u) {                             // -> null (heard) or the reason's text key, by the saved settings
    const c = I.net.saved;
    if (!c || !fin(u)) return null;
    if (c.artnet.on && u <= 32767) return null;
    const unis = Array.isArray(c.sacn.universes) ? c.sacn.universes : [];
    if (c.sacn.on && unis.includes(u)) return null;
    if (u === 0) return 'unheard_artnet';
    return c.sacn.on ? 'unheard_sacn' : 'unheard_none';
  }
  const boundUnis = () => [...new Set(I.ctl.list.filter((c) => isObj(c.bind) && c.bind.source === 'dmx' && fin(c.bind.universe)).map((c) => c.bind.universe))].sort((a, b) => a - b);
  async function listenTo(u) {                      // sACN on, with u added to its universes, saved at once
    const N = I.net;
    if (!N.loaded || N.saving || !fin(u) || u < 1 || u > 63999) return;
    const unis = parseUnis(N.text.unis) || [];
    if (unis.length >= 16 && !unis.includes(u)) { host.toast(T('bad_unis'), true); return; }
    if (!unis.includes(u)) unis.push(u);
    N.draft.sacn.on = true;
    N.text.unis = unis.join(', ');
    netChanged();
    if (await saveNet() !== false && !N.dirty) host.toast(T('unheard_added', { u }));
  }
  function unheardText(u) {
    const k = unheard(u);
    if (!k) return '';
    const unis = I.net.saved && Array.isArray(I.net.saved.sacn.universes) ? I.net.saved.sacn.universes : [];
    return T(k, { u, list: unis.join(', ') });
  }

  // ---- the desk patch: 13 controls on consecutive DMX channels (netin.desk_patch), added to the saved controls
  async function addDesk() {
    const D = I.net.desk;
    if (D.busy) return;
    const u = wholeIn(D.u, 0, 32767), c = wholeIn(D.c, 1, 500);
    if (u == null || c == null) { D.err = T('desk_bad'); renderNet(); return; }
    if (I.ctl.dirty) {
      const ok = await host.ask({ title: T('desk_save_title'), text: T('desk_save_text'), go: T('desk_save_go'), confirm: true });
      if (!ok || !(await saveControls(true))) return;
    }
    if (unheard(u)) {                               // (its channels would do nothing yet: say so before adding)
      const ok = await host.ask({ title: T('desk_unheard_title', { u }), text: unheardText(u) + ' ' + T('desk_unheard_text', { u }), go: T('desk_unheard_go'), confirm: true });
      if (!ok) return;
    }
    const pid = I.pid;
    D.busy = true; D.err = null; renderNet();
    try {
      const d = await req('POST', pidPath(pid, 'controls/desk'), { universe: u, channel: c });
      if (pid === I.pid) {
        I.ctl.saved = copyCtl(d && d.controls); I.ctl.savedSig = I.ctl.baseSig = sigCtl(I.ctl.saved);
        I.ctl.list = copyCtl(I.ctl.saved); I.ctl.loaded = true; I.ctl.gen++;
        I.ctl.ownSave = Date.now(); I.ctl.stale = false; if (d && d.rev != null) I.ctl.file = d.rev;
        ctlChanged(true);
      }
      host.toast(T('desk_done', { u, a: c, b: c + 12 }));
    } catch (e) { D.err = T('desk_err', { msg: errText(e) }); }
    finally { D.busy = false; renderNet(); }
  }

  // ---- the section
  function buildNet() {
    const N = R.net = {};
    N.intro = el('p', { class: 'panel-intro inp-intro' });
    N.state = el('span', { class: 'save-state', 'aria-live': 'polite' });
    N.discard = el('button', { type: 'button', class: 'btn btn-small btn-ghost', onclick: askDiscardNet });
    N.save = el('button', { type: 'button', class: 'btn btn-small btn-primary', onclick: () => saveNet() });
    N.saveBar = el('div', { class: 'map-save' }, N.state, N.discard, N.save);
    N.saveErr = el('p', { class: 'form-error map-save-err', role: 'alert', hidden: true });
    N.loading = el('p', { class: 'hint', hidden: true });
    N.err = el('p', { class: 'form-error', role: 'alert', hidden: true });
    N.title = el('h3', { class: 'sub-title', id: 'inpNetTitle' });
    N.rows = {};
    for (const k of NET_KINDS) {
      const r = N.rows[k] = {};
      r.name = el('span', { class: 'device-name' });
      r.state = el('span', { class: 'device-meta inp-net-state' });
      r.counts = el('span', { class: 'device-meta inp-net-counts' });
      r.dot = el('span', { class: 'inp-activity', 'aria-hidden': 'true' });
      r.toggle = el('button', { type: 'button', class: 'pool-toggle inp-net-toggle', 'data-net': k, 'aria-pressed': 'false',
        onclick: () => { if (!I.net.draft || I.net.saving) return; I.net.draft[k].on = !I.net.draft[k].on; netChanged(); } },
      el('span', { class: 'switch', 'aria-hidden': 'true' }, el('span', { class: 'switch-knob' })), el('span', { class: 'pool-text switch-state' }));
      r.li = el('li', { class: 'device inp-net-row', 'data-net-row': k }, r.dot, el('span', { class: 'device-info' }, r.name, r.state, r.counts), r.toggle);
    }
    const field = (id, key, hint) => {
      const inp = el('input', { type: 'text', class: 'inp-num', id, autocomplete: 'off', spellcheck: 'false', 'aria-describedby': id + 'Err' + (hint ? ' ' + id + 'Hint' : ''),
        oninput: (e) => { I.net.text[key] = e.target.value; netChanged(); } });
      const err = el('p', { class: 'form-error inp-err', id: id + 'Err', hidden: true });
      const h = hint ? el('p', { class: 'hint inp-net-hint', id: id + 'Hint' }) : null;
      const label = el('label', { for: id, class: 'inp-net-label' });
      return { inp, err, hint: h, label, box: el('div', { class: 'inp-net-field' }, label, inp, h, err) };
    };
    N.port = field('inpNetPort', 'port', false);
    N.port.inp.setAttribute('inputmode', 'numeric'); N.port.inp.setAttribute('maxlength', '5');
    N.unis = field('inpNetUnis', 'unis', true);
    N.unis.inp.setAttribute('maxlength', '120');
    N.rows.osc.li.append(N.port.box);
    N.rows.sacn.li.append(N.unis.box);
    N.list = el('ul', { class: 'devices inp-net-list', 'aria-labelledby': 'inpNetTitle' }, NET_KINDS.map((k) => N.rows[k].li));
    // the desk patch
    N.deskTitle = el('h3', { class: 'sub-title', id: 'inpDeskTitle' });
    N.deskIntro = el('p', { class: 'hint' });
    const D = I.net.desk;
    N.deskU = el('input', { type: 'text', class: 'inp-num', id: 'inpDeskU', inputmode: 'numeric', maxlength: '5', autocomplete: 'off', value: D.u,
      oninput: (e) => { D.u = e.target.value; D.err = null; renderDesk(); } });
    N.deskC = el('input', { type: 'text', class: 'inp-num', id: 'inpDeskC', inputmode: 'numeric', maxlength: '3', autocomplete: 'off', value: D.c,
      oninput: (e) => { D.c = e.target.value; D.err = null; renderDesk(); } });
    N.deskULabel = el('label', { for: 'inpDeskU', class: 'inp-net-label' });
    N.deskCLabel = el('label', { for: 'inpDeskC', class: 'inp-net-label' });
    N.deskGo = el('button', { type: 'button', class: 'btn btn-small', onclick: addDesk });
    N.deskErr = el('p', { class: 'form-error', role: 'alert', hidden: true });
    N.deskTable = el('div', { class: 'inp-recent' });
    N.qxf = el('a', { class: 'inp-link inp-qxf', href: '/lightshaders-desk.qxf', download: 'lightshaders-desk.qxf' });
    N.deskWarn = el('p', { class: 'inp-warn', hidden: true });
    N.desk = el('section', { class: 'inp-desk', 'aria-labelledby': 'inpDeskTitle' }, N.deskTitle, N.deskIntro, el('p', { class: 'hint' }, N.qxf), N.deskWarn,
      el('div', { class: 'inp-desk-form' },
        el('div', { class: 'inp-net-field' }, N.deskULabel, N.deskU),
        el('div', { class: 'inp-net-field' }, N.deskCLabel, N.deskC), N.deskGo),
      N.deskErr, N.deskTable);
    // what comes in now (the project on the lights)
    N.stTitle = el('h3', { class: 'sub-title', id: 'inpNetStTitle' });
    N.stFor = el('p', { class: 'hint', hidden: true });
    N.unicast = el('p', { class: 'inp-warn inp-unicast' }, el('span'), ' ', el('a', { class: 'inp-link', href: '#docs/troubleshooting/the-lights-have-frozen-or-are-jerky' }));
    N.unheardTitle = el('h4', { class: 'mini-title' });
    N.unheardList = el('ul', { class: 'inp-unheard' });
    N.unheard = el('div', { hidden: true }, N.unheardTitle, N.unheardList);
    N.sacnQuiet = el('p', { class: 'hint inp-net-hint', hidden: true });
    N.rows.sacn.li.append(N.sacnQuiet);
    N.tcTitle = el('h4', { class: 'mini-title' });
    N.tc = el('p', { class: 'inp-net-tc' });
    N.sacnTitle = el('h4', { class: 'mini-title' });
    N.sacn = el('ul', { class: 'inp-net-sources' });
    N.recentTitle = el('h4', { class: 'mini-title' });
    N.recent = el('div', { class: 'inp-recent' });
    R.secNet = el('section', { class: 'inp-sec inp-net', 'data-sec': 'network' },
      el('div', { class: 'map-bar inp-bar' }, N.intro, N.saveBar), N.unicast, N.saveErr, N.loading, N.err,
      el('div', { class: 'inp-net-grid' },
        el('div', { class: 'inp-net-left' }, N.title, N.list, N.unheard, N.desk),
        el('section', { class: 'inp-net-now', 'aria-labelledby': 'inpNetStTitle' }, N.stTitle, N.stFor, N.tcTitle, N.tc, N.sacnTitle, N.sacn, N.recentTitle, N.recent)));
  }
  function renderNet() {
    const N = R.net;
    if (!N) return;
    const S = I.net;
    N.intro.textContent = T('intro_net');
    N.unicast.hidden = !(S.draft && (S.draft.artnet.on || S.draft.sacn.on)) && !(S.saved && (S.saved.artnet.on || S.saved.sacn.on));
    N.title.textContent = T('net_title');
    N.loading.hidden = S.loaded || !!S.err || S.old;
    N.loading.textContent = T('loading');
    N.err.hidden = !S.err;
    N.err.textContent = S.err ? T('load_err', { msg: S.err }) : '';
    N.list.hidden = !S.loaded;
    N.saveBar.hidden = !S.loaded;
    const invalid = Object.keys(S.bad).length > 0;
    N.state.textContent = S.saving ? T('saving') : S.dirty ? T('unsaved') : T('saved');
    N.state.classList.toggle('is-dirty', S.dirty);
    N.save.textContent = T('net_save');
    N.discard.textContent = T('discard');
    const can = S.dirty && !S.saving && !invalid;
    N.save.setAttribute('aria-disabled', can ? 'false' : 'true');
    N.save.title = can ? '' : S.saving ? T('saving') : invalid ? T('fix_first') : T('nothing_save');
    N.discard.setAttribute('aria-disabled', S.dirty && !S.saving ? 'false' : 'true');
    N.saveErr.hidden = !S.saveErr;
    N.saveErr.textContent = S.saveErr ? T('save_err', { msg: S.saveErr }) : '';
    const names = { osc: T('net_osc'), artnet: T('net_artnet'), sacn: T('net_sacn') };
    for (const k of NET_KINDS) {
      const r = N.rows[k], on = !!(S.draft && S.draft[k].on);
      r.name.textContent = names[k];
      r.toggle.setAttribute('aria-pressed', String(on));
      r.toggle.setAttribute('aria-label', names[k]);
      r.toggle.setAttribute('aria-disabled', S.saving ? 'true' : 'false');
      r.toggle.querySelector('.pool-text').textContent = on ? T('on') : T('off');
    }
    for (const [f, key, lab, bad] of [[N.port, 'port', 'net_port', S.bad.port], [N.unis, 'unis', 'net_unis', S.bad.unis]]) {
      f.label.textContent = T(lab);
      if (document.activeElement !== f.inp && f.inp.value !== S.text[key]) f.inp.value = S.text[key];
      f.inp.setAttribute('aria-invalid', bad ? 'true' : 'false');
      f.err.hidden = !bad; f.err.textContent = bad || '';
      if (f.hint) f.hint.textContent = T('net_unis_hint');
    }
    N.deskTitle.textContent = T('desk_title');
    N.deskIntro.textContent = T('desk_intro');
    N.deskULabel.textContent = T('desk_u');
    N.deskCLabel.textContent = T('desk_c');
    N.stTitle.textContent = T('st_title');
    N.tcTitle.textContent = T('tc_title');
    N.sacnTitle.textContent = T('sacn_title');
    N.recentTitle.textContent = T('osc_recent');
    N.unicast.firstChild.textContent = T('net_unicast');
    N.unicast.lastChild.textContent = T('net_unicast_link');
    N.qxf.textContent = T('desk_qxf');
    N.unheardTitle.textContent = T('unheard_title');
    renderUnheard();
    renderDesk();
    paintNet();
  }
  function renderDesk() {
    const N = R.net, D = I.net.desk;
    if (!N) return;
    if (document.activeElement !== N.deskU && N.deskU.value !== D.u) N.deskU.value = D.u;
    if (document.activeElement !== N.deskC && N.deskC.value !== D.c) N.deskC.value = D.c;
    N.deskGo.textContent = T('desk_go');
    N.deskGo.setAttribute('aria-disabled', D.busy ? 'true' : 'false');
    N.deskErr.hidden = !D.err; N.deskErr.textContent = D.err || '';
    const u = wholeIn(D.u, 0, 32767), c = wholeIn(D.c, 1, 500);
    const warn = u != null && I.net.loaded ? unheardText(u) : '';
    N.deskWarn.hidden = !warn; N.deskWarn.textContent = warn;
    const rows = (STR[host.lang()] || STR.en).desk_rows || STR.en.desk_rows;
    const sig = host.lang() + '|' + u + '|' + c;
    if (N.deskTable.dataset.sig === sig) return;
    N.deskTable.dataset.sig = sig;
    N.deskTable.replaceChildren(el('table', { class: 'inp-table inp-desk-table' },
      el('thead', null, el('tr', null, el('th', { scope: 'col', text: T('desk_ch') }), el('th', { scope: 'col', text: T('desk_does') }))),
      el('tbody', null, rows.map((txt, i) => el('tr', null,
        el('td', { text: c != null ? (u != null ? u + '.' : '') + String(c + i).padStart(3, '0') : '+' + i }), el('td', { text: txt }))))));
  }
  function paintNet() {
    const N = R.net;
    if (!N || !I.visible || I.sub !== 'network') return;
    const S = I.net, st = isObj(S.status) ? S.status : null;
    const mine = !!st && isOn() && st.project === I.pid;
    N.stFor.hidden = isOn();
    N.stFor.textContent = T('st_for', { on: nameOf(onLights()) });
    for (const k of NET_KINDS) {
      const r = N.rows[k], s = mine && isObj(st[k]) ? st[k] : null, on = !!(S.saved && S.saved[k].on);
      // (off: the switch says so; nothing more)
      const text = s ? (s.state === 'listening' ? T('st_listening', { port: s.port }) : s.state === 'error' ? T('st_error', { msg: errMsg(s.error) }) : '')
        : on ? T('st_wait') : '';
      if (r.state.textContent !== text) r.state.textContent = text;
      r.state.hidden = !text;
      r.li.classList.toggle('is-error', !!s && s.state === 'error');
      r.li.classList.toggle('is-offline', !s || s.state !== 'listening');
      const c = s && isObj(s.counts) ? s.counts : null;
      const ct = c && s.state !== 'off' && (c.packets || 0) > 0 ? T('st_counts', { p: c.packets || 0, bad: c.malformed || 0, r: c.refused || 0 })
        + (c.merged ? T('st_merged', { n: c.merged }) : '') + (c.dropped ? T('st_dropped', { n: c.dropped }) : '')
        + (s.last_from ? ' · ' + T('st_last', { ip: s.last_from, ago: agoText(+s.last_age) }) : '') : '';
      if (k === 'sacn') {                           // listening a while with nothing in: the shared port may be why
        if (s && s.state === 'listening') { if (!S.sacnSince) S.sacnSince = Date.now(); } else S.sacnSince = 0;
        const quiet = !!s && s.state === 'listening' && !(c && c.packets) && Date.now() - S.sacnSince > 20000;
        N.sacnQuiet.hidden = !quiet;
        if (quiet) N.sacnQuiet.textContent = T('sacn_quiet');
      }
      if (r.counts.textContent !== ct) r.counts.textContent = ct;
      r.counts.hidden = !ct;
      r.dot.style.opacity = s && fin(s.last_age) && s.last_age < 1.5 ? '1' : '';
    }
    const tc = st && isObj(st.artnet) && isObj(st.artnet.timecode) ? st.artnet.timecode : null;
    const tct = tc ? T('tc_v', { code: String(tc.code), fps: tc.fps, ago: agoText(+tc.age) }) : '—';
    if (N.tc.textContent !== tct) N.tc.textContent = tct;
    const srcs = [];
    if (st && isObj(st.sacn) && isObj(st.sacn.sources)) {
      for (const [u, list] of Object.entries(st.sacn.sources)) for (const x of (Array.isArray(list) ? list : [])) if (isObj(x)) srcs.push([u, x]);
    }
    const ssig = host.lang() + JSON.stringify(srcs);
    if (N.sacn.dataset.sig !== ssig) {
      N.sacn.dataset.sig = ssig;
      N.sacn.replaceChildren(...(srcs.length ? srcs.map(([u, x]) => el('li', { text: T('sacn_row', { u, name: String(x.name || '?').slice(0, 64), ip: String(x.ip || ''), prio: x.priority }) }))
        : [el('li', { class: 'hint', text: T('sacn_none') })]));
    }
    const recent = st && isObj(st.osc) && Array.isArray(st.osc.recent) ? st.osc.recent.filter(isObj).slice(-20).reverse() : [];
    const rsig = host.lang() + JSON.stringify(recent);
    if (N.recent.dataset.sig !== rsig) {
      N.recent.dataset.sig = rsig;
      if (!recent.length) N.recent.replaceChildren(el('p', { class: 'hint', text: T('osc_none') }));
      else {
        const loc = host.lang() === 'sv' ? 'sv-SE' : 'en-GB';
        const time = (t) => (fin(+t) ? new Date(+t * 1000).toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '');
        const val = (a) => (fin(a) ? fmtNum(a, 4) : a === null ? 'nil' : String(a));
        N.recent.replaceChildren(el('table', { class: 'inp-table inp-osc-table' },
          el('thead', null, el('tr', null, ['col_time', 'col_addr', 'col_args', 'col_from'].map((k) => el('th', { scope: 'col', text: T(k) })))),
          el('tbody', null, recent.map((m) => el('tr', null,
            el('td', { text: time(m.t) }), el('td', { class: 'inp-addr', title: String(m.address || '').slice(0, 128), text: String(m.address || '').slice(0, 128) }),
            el('td', { text: (Array.isArray(m.args) ? m.args : []).map(val).join(', ') }), el('td', { text: String(m.from || '') }))))));
      }
    }
  }

  // ---- in the controls list: a typed OSC or DMX binding, the pick and layer actions, the last value
  function toggleBindForm(c) {
    if (I.bindOpen[c.id]) delete I.bindOpen[c.id];
    else {
      const b = isObj(c.bind) ? c.bind : {};
      I.bindOpen[c.id] = { src: b.source === 'dmx' ? 'dmx' : 'osc', addr: b.source === 'osc' ? String(b.address || '') : '',
        u: b.source === 'dmx' ? String(b.universe) : '0', ch: b.source === 'dmx' ? String(b.channel) : '1', err: '' };
    }
    renderControls();
    const f = R.ctlList.querySelector('[data-fid="' + CSS.escape((I.bindOpen[c.id] ? (I.bindOpen[c.id].src === 'dmx' ? 'bu:' : 'ba:') : 'ty:') + c.id) + '"]');
    if (f) f.focus();
  }
  function bindForm(c, nm) {
    const F = I.bindOpen[c.id], id = c.id;
    const keys = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); applyBind(c); }
      else if (e.key === 'Escape') { e.preventDefault(); toggleBindForm(c); }
    };
    const src = el('select', { class: 'inp-act', 'data-fid': 'bs:' + id, 'aria-label': T('bind_src_of', { name: nm }),
      onchange: (e) => { F.src = e.target.value === 'dmx' ? 'dmx' : 'osc'; F.err = ''; renderControls(); } },
    el('option', { value: 'osc', selected: F.src === 'osc', text: T('bind_src_osc') }), el('option', { value: 'dmx', selected: F.src === 'dmx', text: T('bind_src_dmx') }));
    const inv = F.err ? 'true' : 'false', desc = 'inpErrB-' + id;
    const labelled = (key, fid, input) => el('label', { class: 'inp-bind-field' }, el('span', { class: 'inp-net-label', text: T(key) }), input);
    const fields0 = F.src === 'osc'
      ? [el('input', { type: 'text', class: 'inp-name inp-osc-addr', 'data-fid': 'ba:' + id, value: F.addr, placeholder: '/my/fader', maxlength: '128', autocomplete: 'off',
        spellcheck: 'false', 'aria-label': T('bind_addr_of', { name: nm }), 'aria-invalid': inv, 'aria-describedby': desc, oninput: (e) => { F.addr = e.target.value; }, onkeydown: keys })]
      : [el('input', { type: 'text', class: 'inp-num', 'data-fid': 'bu:' + id, value: F.u, inputmode: 'numeric', maxlength: '5', autocomplete: 'off',
        'aria-label': T('bind_u_of', { name: nm }), 'aria-invalid': inv, 'aria-describedby': desc, oninput: (e) => { F.u = e.target.value; }, onkeydown: keys }),
      el('input', { type: 'text', class: 'inp-num', 'data-fid': 'bc:' + id, value: F.ch, inputmode: 'numeric', maxlength: '3', autocomplete: 'off',
        'aria-label': T('bind_ch_of', { name: nm }), 'aria-invalid': inv, 'aria-describedby': desc, oninput: (e) => { F.ch = e.target.value; }, onkeydown: keys })];
    const fields = F.src === 'osc' ? [labelled('bind_addr', 'ba', fields0[0])] : [labelled('bind_u', 'bu', fields0[0]), labelled('bind_ch', 'bc', fields0[1])];
    return el('div', { class: 'inp-bind-form' }, el('label', { class: 'inp-bind-field' }, el('span', { class: 'inp-net-label', text: T('bind_src') }), src), fields,
      el('button', { type: 'button', class: 'btn btn-small', 'data-fid': 'bset:' + id, onclick: () => applyBind(c) }, T('bind_set')),
      el('button', { type: 'button', class: 'link-btn inp-unbind', 'data-fid': 'bx:' + id, onclick: () => toggleBindForm(c) }, T('bind_close')),
      el('p', { class: 'form-error inp-err inp-bind-err', id: desc, hidden: !F.err, text: F.err || '' }),
      el('p', { class: 'hint inp-bind-hint', text: T('bind_hint') }));
  }
  // under a control's binding: "not saved yet" for a typed one, and a DMX universe no input hears
  function bindExtras(c) {
    const saved = I.ctl.saved.find((x) => x.id === c.id);
    const unsaved = !!c.bind && (!saved || stable(saved.bind || null) !== stable(c.bind));
    const b = isObj(c.bind) && c.bind.source === 'dmx' ? c.bind : null;
    const warn = b && I.net.loaded && unheard(b.universe) ? T('unheard_row', { u: b.universe }) : '';
    return [unsaved ? el('p', { class: 'inp-unsaved', text: T('bind_unsaved') }) : null,
      warn ? el('p', { class: 'inp-warn', text: warn }, ' ', el('a', { class: 'inp-link', href: '#inputs/network' }, T('sec_network'))) : null];
  }
  // the server's reasons (netin.py, English) in the page's language
  function errMsg(e) {
    const t = String(e || '');
    let m;
    if ((m = /^UDP port (\d+) is in use by another program/.exec(t))) return T('err_in_use', { port: m[1] });
    if ((m = /^UDP port (\d+) can't be opened \((.*)\)$/.exec(t))) return T('err_open', { port: m[1], msg: m[2] });
    return t;
  }
  function renderUnheard() {                        // the network section: bound universes nobody hears, with a fix
    const N = R.net;
    if (!N) return;
    const list = I.net.loaded && I.ctl.loaded ? boundUnis().filter((u) => unheard(u)) : [];
    const sig = host.lang() + JSON.stringify(list) + stable(I.net.saved);
    if (N.unheardList.dataset.sig === sig) return;
    N.unheardList.dataset.sig = sig;
    N.unheard.hidden = !list.length;
    N.unheardList.replaceChildren(...list.map((u) => el('li', { class: 'inp-warn' }, el('span', { text: unheardText(u) }), ' ',
      u >= 1 ? el('button', { type: 'button', class: 'link-btn', title: T('unheard_add_title', { u }), onclick: () => listenTo(u) }, T('unheard_add', { u })) : null)));
  }
  function applyBind(c) {
    const F = I.bindOpen[c.id];
    if (!F) return;
    let b = null;
    if (F.src === 'osc') {
      const err = oscProblem(F.addr);
      if (!err) b = { source: 'osc', address: String(F.addr).trim() }; else F.err = err;
    } else {
      const u = wholeIn(F.u, 0, 63999), ch = wholeIn(F.ch, 1, 512);
      if (u != null && ch != null) b = { source: 'dmx', universe: u, channel: ch }; else F.err = T('bad_dmx');
    }
    if (!b) {
      renderControls();
      const f = R.ctlList.querySelector('[data-fid="' + CSS.escape((F.src === 'dmx' ? 'bu:' : 'ba:') + c.id) + '"]');
      if (f) f.focus();
      return;
    }
    delete I.bindOpen[c.id];
    c.bind = b;
    ctlChanged();                                   // a draft change: saved with Save controls
    const f = R.ctlList.querySelector('[data-fid="ty:' + CSS.escape(c.id) + '"]');
    if (f) f.focus();
  }
  // phase 13: a button's projection action. scene: the scene and the fade; scene_next: all scenes or its own list (the
  // ticks: stepsEditor) and the fade; projection_black: the fade; media: the surface (or all of them), the feed (or
  // black) and the fade
  const BLACK = '\u0000black';                     // (the feed select's value for black: source null)
  function activeSurfaces(P) {
    const m = P.mappings.find((x) => x.id === P.active) || P.mappings[0];
    return m ? m.surfaces : [];
  }
  function sceneLabel(P, sc) {
    const m = P.mappings.find((x) => x.id === sc.mapping);
    return P.mappings.length > 1 && m ? T('scene_in', { scene: sc.name, mapping: m.name }) : sc.name;
  }
  function projFields(c, nm) {
    const a = c.action, P = I.proj.data, id = c.id;
    const opt = (v, text, want) => el('option', { value: v, selected: v === want, text });
    const set = (patch) => { c.action = Object.assign({}, c.action, patch); I.ctl.touched['fx:' + id] = true; ctlChanged(); };
    const sel = (fid, label, onchange, ...kids) => el('select', { class: 'inp-act inp-media-sel', 'data-fid': fid + id, 'aria-label': T(label, { name: nm }), 'aria-describedby': 'inpErrF-' + id, onchange }, ...kids);
    const kids = [];
    if (a.do === 'scene') {
      const scenes = P ? P.scenes : [];
      kids.push(sel('sc:', 'scene_of', (e) => {
        const sc = scenes.find((x) => x.id === e.target.value);
        set(Object.assign({ scene: e.target.value }, sc && fin(sc.fade) && !I.ctl.touched['fade:' + id] ? { fade: sc.fade } : {}));
      }, opt('', T('pick_scene'), a.scene || ''), scenes.map((x) => opt(x.id, sceneLabel(P, x), a.scene)),
      a.scene && !scenes.some((x) => x.id === a.scene) ? opt(a.scene, T('media_missing', { id: a.scene }), a.scene) : null));
    } else if (a.do === 'scene_next') {
      const some = Array.isArray(a.scenes);
      kids.push(sel('st:', 'steps_of', (e) => {
        if (e.target.value === 'some') { const P2 = I.proj.data; set({ scenes: P2 ? P2.scenes.slice(0, MAX_STEPS).map((x) => x.id) : [] }); }
        else { const n = Object.assign({}, c.action); delete n.scenes; c.action = n; I.ctl.touched['fx:' + id] = true; ctlChanged(); }
      }, opt('all', T('steps_all'), some ? 'some' : 'all'), opt('some', T('steps_some'), some ? 'some' : 'all')));
    } else if (a.do === 'media') {
      const surfaces = P ? activeSurfaces(P) : [], sources = P ? P.sources : [];
      // a surface of another mapping it was set to: still listed (with its mapping), so the select shows the truth
      let other = null;
      if (a.surface && a.surface !== '*' && P && !surfaces.some((x) => x.id === a.surface)) {
        for (const m of P.mappings) { const x = m.surfaces.find((y) => y.id === a.surface); if (x) { other = opt(x.id, T('scene_in', { scene: x.name, mapping: m.name }), a.surface); break; } }
      }
      kids.push(sel('ms:', 'media_surface_of', (e) => set({ surface: e.target.value }),
        opt('', T('media_pick_surface'), a.surface || ''), surfaces.length > 1 || a.surface === '*' ? opt('*', T('media_all'), a.surface) : null,
        surfaces.map((x) => opt(x.id, x.name, a.surface)), other,
        a.surface && a.surface !== '*' && !other && !surfaces.some((x) => x.id === a.surface) ? opt(a.surface, T('media_missing', { id: a.surface }), a.surface) : null));
      const want = a.source === null ? BLACK : a.source || '';
      kids.push(sel('mo:', 'media_source_of', (e) => set({ source: e.target.value === BLACK ? null : e.target.value }),
        opt('', T('media_pick_source'), want), opt(BLACK, T('media_black'), want), sources.map((x) => opt(x.id, x.name, want)),
        want && want !== BLACK && !sources.some((x) => x.id === want) ? opt(want, T('media_missing', { id: want }), want) : null));
    }
    const fade = fin(a.fade) ? clamp(a.fade, 0, 30) : 1;
    kids.push(el('label', { class: 'inp-flash-lvl inp-media-fade' }, el('span', { text: T('media_fade') }),
      el('input', { type: 'number', class: 'inp-num', min: '0', max: '30', step: '0.1', value: String(fade), inputmode: 'decimal', 'data-fid': 'mf:' + id,
        'aria-label': T('media_fade_of', { name: nm }), 'aria-describedby': 'inpCalmF-' + id,
        onchange: (e) => {
          const v = parseNum(e.target.value);
          const ok = Number.isFinite(v) ? Math.round(clamp(v, 0, 30) * 10) / 10 : 1;
          e.target.value = String(ok);
          I.ctl.touched['fade:' + id] = true;
          set({ fade: ok });
        } })));
    return el('span', { class: 'inp-media' }, kids);
  }
  // scene_next with its own list: a tick per scene, in Setup › Projection's order (at most MAX_STEPS ticked)
  function stepsEditor(c, nm) {
    const a = c.action, P = I.proj.data;
    if (!Array.isArray(a.scenes) || !P) return null;
    const on = new Set(a.scenes);
    const gone = a.scenes.filter((x) => !P.scenes.some((y) => y.id === x));
    const toggle = (sid, yes) => {
      const want = new Set(c.action.scenes || []);
      if (yes) want.add(sid); else want.delete(sid);
      // Setup's order, then any it had that are gone (so they still show as missing)
      const list = P.scenes.map((x) => x.id).filter((x) => want.has(x)).concat([...want].filter((x) => !P.scenes.some((y) => y.id === x)));
      c.action = Object.assign({}, c.action, { scenes: list.slice(0, MAX_STEPS) }); I.ctl.touched['fx:' + c.id] = true; ctlChanged();
    };
    const full = on.size >= MAX_STEPS;
    return el('ul', { class: 'inp-steps' },
      P.scenes.map((x) => el('li', null, el('label', { class: 'inp-step' },
        el('input', { type: 'checkbox', checked: on.has(x.id), disabled: !on.has(x.id) && full ? true : null, 'data-fid': 'sx:' + x.id + ':' + c.id,
          'aria-label': T('step_scene_of', { scene: sceneLabel(P, x), name: nm }), onchange: (e) => toggle(x.id, e.target.checked) }),
        el('span', { text: sceneLabel(P, x) })))),
      gone.map((x) => el('li', null, el('label', { class: 'inp-step' },
        el('input', { type: 'checkbox', checked: true, 'data-fid': 'sx:' + x + ':' + c.id, 'aria-label': T('step_scene_of', { scene: T('media_missing', { id: x }), name: nm }), onchange: (e) => toggle(x, e.target.checked) }),
        el('span', { text: T('media_missing', { id: x }) })))));
  }
  function projNote(c) {                            // nothing to pick yet (or an older server): where to make it; the hints
    const P = I.proj, a = c.action, id = c.id;
    const calm = el('p', { class: 'hint inp-calm-fade', id: 'inpCalmF-' + id, hidden: !(fin(a.fade) && a.fade < 0.5), text: T('fade_calm') });
    if (P.old) return el('p', { class: 'hint inp-media-note', text: T('media_old') });
    const go = (k) => el('p', { class: 'hint inp-media-note' }, T(k), ' ', el('a', { href: '#setup/projection', class: 'link-btn', text: T('media_go') }));
    if (P.data && a.do === 'media' && !activeSurfaces(P.data).length) return el('div', null, go('media_none'), calm);
    if (P.data && (a.do === 'scene' || a.do === 'scene_next') && !P.data.scenes.length) return el('div', null, go('scene_none'), calm);
    return el('div', null, a.do === 'scene_next' ? el('p', { class: 'hint inp-media-note', text: T('scene_next_hint') }) : null, calm);
  }
  function layerSelect(c, nm) {
    const n = c.action && Number(c.action.layer) >= 1 ? Number(c.action.layer) : 1;
    return el('select', { class: 'inp-act inp-layer', 'data-fid': 'ly:' + c.id, 'aria-label': T('layer_of', { name: nm }),
      onchange: (e) => { c.action = { do: 'layer', layer: clamp(Number(e.target.value) || 1, 1, 8) }; ctlChanged(); } },
    [1, 2, 3, 4, 5, 6, 7, 8].map((i) => el('option', { value: String(i), selected: i === n, text: T('layer_n', { n: i }) })));
  }
  function pickEditor(c, fx, nm) {
    const slots = Array.isArray(c.action.fx) && c.action.fx.length ? c.action.fx.slice(0, 16) : [null];
    const set = (a) => { c.action = { do: 'pick', fx: a }; ctlChanged(); };
    const opts = (want) => [el('option', { value: '', selected: !want, text: T('pick_empty') }),
      ...[['og_yours', fx.filter((f) => !f.builtin)], ['og_builtin', fx.filter((f) => f.builtin)]].filter((g) => g[1].length).map((g) =>
        el('optgroup', { label: T(g[0]) }, g[1].map((f) => el('option', { value: f.id, selected: f.id === want, text: f.name })))),
      want && !fx.some((f) => f.id === want) ? el('option', { value: want, selected: true, text: T('fx_missing', { id: want }) }) : null];
    const range = (i) => {                          // the DMX values of slot i+1 and the fader level at its middle
      const a = i * 16 + 1, b = i === 15 ? 255 : i * 16 + 16;
      return T('pick_range', { a, b, p: fmtNum(((a + b) / 2) / 255 * 100, 1) });
    };
    const rows = slots.map((want, i) => el('li', { class: 'inp-pick-slot' },
      el('span', { class: 'inp-pick-range', 'aria-hidden': 'true', text: range(i) }),
      el('select', { class: 'inp-pick-fx', 'data-fid': 'pk' + i + ':' + c.id, 'aria-label': T('pick_slot_of', { n: i + 1, name: nm }) + ' (DMX ' + range(i) + ')',
        onchange: (e) => { const a = slots.slice(); a[i] = e.target.value || null; set(a); } }, opts(want))));
    return el('div', { class: 'inp-pick' }, el('ol', { class: 'inp-pick-list' }, rows),
      el('div', { class: 'inp-pick-btns' },
        el('button', { type: 'button', class: 'link-btn inp-unbind', 'data-fid': 'pka:' + c.id, 'aria-disabled': slots.length >= 16 ? 'true' : 'false',
          onclick: () => { if (slots.length < 16) set(slots.concat([null])); } }, T('pick_add')),
        slots.length > 1 ? el('button', { type: 'button', class: 'link-btn inp-unbind', 'data-fid': 'pkr:' + c.id, onclick: () => set(slots.slice(0, -1)) }, T('pick_remove')) : null),
      el('p', { class: 'hint inp-pick-note', text: T('pick_note') }));
  }
  function paintLast(on) {                          // live.controls.last: {id: [value 0..1, seconds ago, source]}
    if (!R.ctlList) return;
    const last = on && I.live && isObj(I.live.last) ? I.live.last : {};
    for (const p of R.ctlList.querySelectorAll('[data-last]')) {
      const v = last[p.dataset.last];
      const show = Array.isArray(v) && fin(v[0]);
      p.hidden = !show;
      if (!show) continue;
      const src = String(v[2] || '');
      const txt = T('last_v', { v: Math.round(clamp(v[0], 0, 1) * 100), src: STR.en['src_' + src] ? T('src_' + src) : src, ago: agoText(fin(v[1]) ? v[1] : 0) });
      if (p.textContent !== txt) p.textContent = txt;
    }
  }

  // ---------------------------------------------------------------- the camera: hands as an input (phase 11, web/hands.js)
  // Inputs › Camera: a camera of this browser (or the fake camera of ?fakehands=<scenario>, or a hand moved with the
  // mouse) is tracked here by MediaPipe; the numbers per hand go to /ws/hands for the open project. The camera is off
  // until turned on, and stops when Inputs is left or the page is hidden (it starts again when the page is shown while
  // Inputs › Camera is open, unless another device took the project's camera meanwhile). The fake camera and the
  // simulated hand keep running when Inputs is left (so the Hand node and Learn can be tried), pause while the page is
  // hidden, and show a Stop button wherever the app is. The project's trained gestures and room rectangle are its
  // hands.json.
  Object.assign(STR.en, {
    sec_camera: 'Camera',
    intro_cam: 'A webcam turns hands into values: where a hand is, how far it pinches and how open it is, and gestures. Bind them to controls (Hand… in Controls), or read them in an effect with the Hand node. The camera can be on the computer that runs Lightshaders (opened as localhost) or on a device that opens it over https; one camera at a time per project.',
    privacy: 'The picture stays in this browser and is never sent or stored. Per hand, its position, size, pinch, openness, roll and gesture name go to Lightshaders, about 30 times a second.',
    cam_pick: 'Camera', cam_res: 'Resolution', cam_default: 'Default camera', cam_n: 'Camera {n}',
    cam_on: 'Turn the camera on', cam_off: 'Turn the camera off', fake_on: 'Start the fake camera', fake_off: 'Stop the fake camera',
    sim_on: 'Simulate a hand', sim_off: 'Stop the simulated hand',
    sim_pose: 'Pose', sim_hand: 'Hand',
    st_off: 'The camera is off.', st_loading: 'Starting the camera and the hand model…',
    st_cam: '{fps} frames a second at {w} × {h}, tracking {ms} ms a frame on the {dev}.', st_fake: 'Fake camera, scenario “{s}”: {fps} frames a second.',
    st_sim: 'Simulated hand: {fps} frames a second.', st_send: 'Sending {n} messages a second for {project}.', st_send_wait: 'Connecting to Lightshaders…',
    st_gpu: 'GPU', st_cpu: 'CPU',
    sim_hint: 'Move the mouse over the picture to move the hand; hold the mouse button to pinch. The wheel changes its distance, Shift and the wheel its roll. With the keyboard: the arrow keys move it, Space pinches.',
    fake_note: 'Fake camera (?fakehands={s}): generated hands go through the same tracking code as a camera’s.',
    slow: 'Tracking takes {ms} ms a frame, more than 50 ms: choose a smaller resolution.',
    hidden_note: 'Keep this tab open and in front. Browsers slow down hidden tabs, so tracking stops while the tab is hidden and starts again when it is shown.',
    e_insecure: 'Browsers offer a camera only to a secure page: https, or localhost on the computer that runs Lightshaders. This page is plain http, so its camera can’t be used; the simulated hand works.',
    stage_off: 'The camera is off. Its picture shows here, in this browser only.',
    e_denied: 'Camera access was refused. Allow it in the browser’s site settings (the camera symbol in the address bar), then turn the camera on again.',
    e_notfound: 'No camera was found.', e_busy: 'The camera can’t be opened: another program may be using it.',
    e_model: 'The hand model couldn’t be loaded: {msg}', e_other: 'The camera couldn’t be started: {msg}',
    r_taken: '{device} took over this project’s camera. Press “{btn}” to take it back.',
    r_taken_away: '{device} took over this project’s camera. Press “{btn}” in Inputs › Camera to take it back.',
    r_lost: 'The camera stopped (unplugged, or taken by another program).', r_hidden: 'Paused while the page was hidden.',
    r_project: 'Stopped: another project was opened. The camera is turned on per project; turn it on again here.',
    r_closed: 'The camera stopped when you left Inputs.',
    sock_retry: 'Lightshaders can’t be reached: trying again.', srv_err: 'Lightshaders refused the hands: {msg}',
    cam_away: 'The camera is on (Inputs › Camera). It stops when you leave Inputs.', cam_away_off: 'Turn it off',
    cam_away_sim: 'The simulated hand is on (Inputs › Camera). It keeps running when you leave Inputs, until you stop it.',
    cam_away_fake: 'The fake camera is on (Inputs › Camera). It keeps running when you leave Inputs, until you stop it.', cam_away_stop: 'Stop it',
    pill_sim: 'Simulated hand on for {project}', pill_fake: 'Fake camera on for {project}', pill_stop: 'Stop',
    not_on_cam: 'The hands go to {open}, the project open here. They drive the lights while {open} is on the lights; {on} is on them now.',
    preview: 'The camera picture with the hands found in it', preview_sim: 'The simulated hand. Move it with the mouse or the arrow keys; hold the button or Space to pinch.',
    values: 'Hands now', no_hands: 'No hand in the picture.', cam_idle: 'Turn the camera on to see the values.',
    hand_left: 'Left hand', hand_right: 'Right hand',
    v_x: 'Across (x)', v_y: 'Height (y)', v_size: 'Distance (size)', v_pinch: 'Pinch', v_open: 'Open', v_angle: 'Roll (angle)',
    v_gesture: 'Gesture', g_none: 'none', g_score: '{g} ({p} %)', g_both: '{t} ({p} %), also {b}', pose_rest: 'Relaxed hand', q: '“{n}”', g_builtin: 'Built-in gestures',
    g_open_palm: 'Open palm', g_closed_fist: 'Closed fist', g_pointing_up: 'Pointing up', g_thumb_up: 'Thumb up', g_thumb_down: 'Thumb down',
    g_victory: 'Victory', g_iloveyou: 'I love you', g_missing: 'Missing gesture ({id})',
    // trained gestures
    tg_title: 'Trained gestures',
    tg_intro: 'Gestures of your own for this project, up to 12. Hold the pose in front of the camera: about 30 samples are recorded in 2 seconds. Turning the hand a little while recording helps, and more can be recorded later with Add samples. A trained gesture is recognised tilted up to about 45° either way, and no longer from about 65°; turned further, it counts as another pose. Distance doesn’t matter.',
    tg_name: 'Name of the new gesture', tg_teach: 'Record a gesture', tg_none: 'No trained gestures yet.', tg_wait: 'Loading the trained gestures…',
    tg_samples: '{n} samples', tg_add: 'Add samples', tg_retrain: 'Record again', tg_delete: 'Delete', tg_rename_of: 'Name of the gesture {name}',
    tg_add_of: 'Add samples to {name}', tg_retrain_of: 'Record {name} again', tg_delete_of: 'Delete {name}',
    tg_gone: '“{name}” was deleted elsewhere meanwhile, so the recording wasn’t saved.',
    tg_need_cam: 'Turn the camera (or the simulated hand) on first.', tg_max: 'A project has at most 12 trained gestures.', tg_full: '{name} already has 120 samples: retrain it instead.',
    tg_get_ready: 'Get ready to hold “{name}”: recording starts in {n} s.', tg_recording: 'Recording “{name}”: hold the pose ({n} of about 30).',
    tg_few: 'Only {n} samples came in: keep exactly one hand in the picture while recording, and try again.',
    tg_done: 'Recorded {n} samples of “{name}”.', tg_also: ' The built-in recognizer reads this pose as {g} too: controls bound to {g} keep reacting to it, and controls bound to “{name}” react only to this trained pose.',
    tg_close: 'Too close to “{other}”: {p} % of its samples could be taken for it. Retrain one of them with a clearer pose.',
    tg_del_title: 'Delete the gesture “{name}”?', tg_del_text: 'Its samples are deleted. Controls bound to it stay bound and do nothing until a gesture is bound again.',
    tg_cancel: 'Stop recording', tg_saving: 'Saving…', tg_err: 'Not saved: {msg}', tg_load_err: 'Couldn’t load the trained gestures: {msg}',
    tg_name_need: 'Give the gesture a name.', tg_name_taken: 'Another gesture is called that.', tg_name_long: 'At most 40 characters.',
    tg_live: 'seen now',
    // the room rectangle
    room_title: 'Where the picture is in the room',
    room_intro: 'The Hand node places the hand in the room: the camera picture is laid on a rectangle of the floor plan at a height, so moving a hand across the picture moves its position along the tubes.',
    room_auto: 'The layout’s bounds, 1.5 m below the ceiling', room_auto_hint: 'The rectangle around every LED of the layout.',
    room_x0: 'Picture left (x, m)', room_x1: 'Picture right (x, m)', room_y0: 'Picture top (y, m)', room_y1: 'Picture bottom (y, m)', room_z: 'Height (z, m below the ceiling)',
    room_bounds: 'The layout’s LEDs span x {a} to {b} m and y {c} to {d} m.', room_fill: 'Use the layout’s bounds',
    room_save: 'Save the rectangle', room_saved: 'Room rectangle saved.', room_bad: 'A number of metres from −1000 to 1000.', room_small: 'At least 0.1 m wide and deep.',
    room_dirty: 'Camera (the room rectangle)', room_discard_title: 'Discard the rectangle changes?', room_discard_text: 'The rectangle goes back to how it was saved.',
    // the hand source in Controls
    bind_hand: 'Hand: {what}{g} · {hand}{range}', bind_hand_btn: 'Hand…', bind_hand_of: 'Bind {name} to a hand',
    hw_x: 'position across', hw_y: 'height in the picture', hw_size: 'distance', hw_pinch: 'pinch', hw_open: 'open hand', hw_angle: 'roll',
    hw_gesture: 'gesture', hw_click: 'pinch as a click',
    hh_any: 'any hand', hh_left: 'left hand', hh_right: 'right hand',
    hf_what: 'Value', hf_gesture: 'Gesture', hf_hand: 'Hand', hf_lo: 'From %', hf_hi: 'To %', hf_hold: 'Hold (s)', hf_cool: 'Cooldown (s)',
    hf_what_of: 'Hand value for {name}', hf_gesture_of: 'Gesture for {name}', hf_hand_of: 'Hand for {name}', hf_lo_of: 'Range start for {name}, in %', hf_hi_of: 'Range end for {name}, in %',
    hf_hold_of: 'Hold time for {name}, in seconds', hf_cool_of: 'Cooldown for {name}, in seconds',
    hf_range_hint: 'The range of the value that moves the control from 0 to 100 %; roll runs from −90° (0 %) to 90° (100 %).',
    hf_btn_hint: 'Pressed once the gesture has been held still for the hold time; released when it ends, then it waits the cooldown before it can press again.',
    hf_accident: 'An open palm and a fist also happen by accident (reaching for something, scratching your head): drive values such as Open with them instead, and use the other gestures for buttons such as GO.',
    hf_note_trained: 'The trained gesture {name} matches this pose too. Controls bound to {g} still react to it: the browser with the camera sends both names.',
    hf_learn: 'Learn from the hand', hf_learn_stop: 'Stop learning',
    hf_listen_btn: 'Learning: make the gesture and hold it, or pinch and hold. It stops after 15 s.',
    hf_listen_fader: 'Learning: move the hand the way it should drive this control (across, up and down, nearer, pinch, open or roll). It stops after 15 s.',
    hf_no_src: 'No camera sends hands for this project: turn one on in Inputs › Camera (here or on another device).',
    hf_no_hand: 'Learning: no hand in the picture.', hf_settle: 'Learning: hand seen, starting…',
    hf_seen_wait: 'Seen: {g}, held {s} s. Keep holding ({n} s).',
    hf_seen_ok: 'Seen: {g}, held {s} s. Bound at {take} s, or let go now to bind it.',
    hf_seen_after: '{g} held {s} s: bound in 1 s unless another gesture is held longer.',
    hf_seen_fader: 'Moving: {what}, {lo}–{hi} %. Keep moving over the whole range, then hold still for half a second.',
    hf_seen_small: 'Moving: {what}, only {lo}–{hi} %. Move over a wider range.',
    hf_learned: 'Bound {name} to {bind}. Save controls to keep it.',
    hf_timeout_btn: 'Learn stopped after 15 s: no gesture was held for 0.6 s and no pinch for 0.4 s.',
    hf_timeout_fader: 'Learn stopped after 15 s: no value moved over at least a quarter of its range (roll: 30°).',
    hf_bad_pct: '{f}: a whole number from 0 to 100.', hf_same: 'From % and To % must differ.', hf_bad_hold: '{f}: 0 to 10 seconds.', hf_bad_cool: '{f}: 0 to 30 seconds.',
    hf_pick_gesture: 'Pick a gesture.',
    bg_title: 'Gestures bound to controls', bg_none: 'No control is bound to a gesture yet: use Hand… beside a control in Controls.',
    bg_hint: 'Worked out from the hands in this browser, by the same rules as the controls (hold still, cooldown).',
    bg_held: 'held {a} of {b} s', bg_pressed: 'pressed', bg_cool: 'cooling down', bg_click: 'Pinch (click)',
    src_hand: 'the camera',
  });
  Object.assign(STR.sv, {
    sec_camera: 'Kamera',
    intro_cam: 'En webbkamera gör händer till värden: var en hand är, hur mycket den nyper och hur öppen den är, och gester. Koppla dem till kontroller (Hand… under Kontroller), eller läs dem i en effekt med noden Hand. Kameran kan sitta på datorn som kör Lightshaders (öppnad som localhost) eller på en enhet som öppnar den över https; en kamera i taget per projekt.',
    privacy: 'Bilden stannar i den här webbläsaren och skickas eller sparas aldrig. Per hand går position, storlek, nyp, öppenhet, vridning och gestens namn till Lightshaders, ungefär 30 gånger per sekund.',
    cam_pick: 'Kamera', cam_res: 'Upplösning', cam_default: 'Standardkameran', cam_n: 'Kamera {n}',
    cam_on: 'Slå på kameran', cam_off: 'Stäng av kameran', fake_on: 'Starta den låtsade kameran', fake_off: 'Stoppa den låtsade kameran',
    sim_on: 'Simulera en hand', sim_off: 'Stoppa den simulerade handen',
    sim_pose: 'Ställning', sim_hand: 'Hand',
    st_off: 'Kameran är av.', st_loading: 'Startar kameran och handmodellen…',
    st_cam: '{fps} bilder per sekund i {w} × {h}, spårning {ms} ms per bild på {dev}.', st_fake: 'Låtsad kamera, scenario ”{s}”: {fps} bilder per sekund.',
    st_sim: 'Simulerad hand: {fps} bilder per sekund.', st_send: 'Skickar {n} meddelanden per sekund för {project}.', st_send_wait: 'Ansluter till Lightshaders…',
    st_gpu: 'grafikkortet', st_cpu: 'processorn',
    sim_hint: 'För musen över bilden för att flytta handen; håll ned musknappen för att nypa. Hjulet ändrar avståndet, Skift och hjulet vridningen. Med tangentbordet: piltangenterna flyttar den, mellanslag nyper.',
    fake_note: 'Låtsad kamera (?fakehands={s}): genererade händer går genom samma spårningskod som en kameras.',
    slow: 'Spårningen tar {ms} ms per bild, mer än 50 ms: välj en lägre upplösning.',
    hidden_note: 'Håll fliken öppen och framme. Webbläsare saktar ner dolda flikar, så spårningen stannar medan fliken är dold och startar igen när den visas.',
    e_insecure: 'Webbläsare ger bara en säker sida tillgång till kameran: https, eller localhost på datorn som kör Lightshaders. Den här sidan är vanlig http, så dess kamera går inte att använda; den simulerade handen fungerar.',
    stage_off: 'Kameran är av. Dess bild visas här, bara i den här webbläsaren.',
    e_denied: 'Kameran nekades. Tillåt den i webbläsarens webbplatsinställningar (kamerasymbolen i adressfältet) och slå sedan på kameran igen.',
    e_notfound: 'Ingen kamera hittades.', e_busy: 'Kameran går inte att öppna: ett annat program använder den kanske.',
    e_model: 'Handmodellen kunde inte laddas: {msg}', e_other: 'Kameran kunde inte startas: {msg}',
    r_taken: '{device} tog över projektets kamera. Tryck på ”{btn}” för att ta tillbaka den.',
    r_taken_away: '{device} tog över projektets kamera. Tryck på ”{btn}” under Ingångar › Kamera för att ta tillbaka den.',
    r_lost: 'Kameran stannade (urkopplad, eller tagen av ett annat program).', r_hidden: 'Pausad medan sidan var dold.',
    r_project: 'Stoppad: ett annat projekt öppnades. Kameran slås på per projekt; slå på den igen här.',
    r_closed: 'Kameran stängdes av när du lämnade Ingångar.',
    sock_retry: 'Lightshaders går inte att nå: försöker igen.', srv_err: 'Lightshaders avvisade händerna: {msg}',
    cam_away: 'Kameran är på (Ingångar › Kamera). Den stängs av när du lämnar Ingångar.', cam_away_off: 'Stäng av den',
    cam_away_sim: 'Den simulerade handen är på (Ingångar › Kamera). Den fortsätter när du lämnar Ingångar, tills du stoppar den.',
    cam_away_fake: 'Den låtsade kameran är på (Ingångar › Kamera). Den fortsätter när du lämnar Ingångar, tills du stoppar den.', cam_away_stop: 'Stoppa den',
    pill_sim: 'Simulerad hand på för {project}', pill_fake: 'Låtsad kamera på för {project}', pill_stop: 'Stoppa',
    not_on_cam: 'Händerna går till {open}, projektet som är öppet här. De styr lamporna medan {open} är på lamporna; nu är {on} det.',
    preview: 'Kamerabilden med händerna som hittats i den', preview_sim: 'Den simulerade handen. Flytta den med musen eller piltangenterna; håll ned knappen eller mellanslag för att nypa.',
    values: 'Händerna nu', no_hands: 'Ingen hand i bilden.', cam_idle: 'Slå på kameran för att se värdena.',
    hand_left: 'Vänster hand', hand_right: 'Höger hand',
    v_x: 'I sidled (x)', v_y: 'Höjd (y)', v_size: 'Avstånd (size)', v_pinch: 'Nyp', v_open: 'Öppen', v_angle: 'Vridning (angle)',
    v_gesture: 'Gest', g_none: 'ingen', g_score: '{g} ({p} %)', g_both: '{t} ({p} %), även {b}', pose_rest: 'Avslappnad hand', q: '”{n}”', g_builtin: 'Inbyggda gester',
    g_open_palm: 'Öppen hand', g_closed_fist: 'Knuten näve', g_pointing_up: 'Pekar uppåt', g_thumb_up: 'Tummen upp', g_thumb_down: 'Tummen ner',
    g_victory: 'V-tecken', g_iloveyou: 'I love you', g_missing: 'Saknad gest ({id})',
    tg_title: 'Inlärda gester',
    tg_intro: 'Egna gester för projektet, upp till 12. Håll ställningen framför kameran: ungefär 30 prov spelas in på 2 sekunder. Det hjälper att vrida handen lite under inspelningen, och mer kan spelas in senare med Lägg till prov. En inlärd gest känns igen lutad upp till ungefär 45° åt båda hållen, och inte längre från ungefär 65°; vriden längre räknas den som en annan ställning. Avståndet spelar ingen roll.',
    tg_name: 'Namn på den nya gesten', tg_teach: 'Spela in en gest', tg_none: 'Inga inlärda gester än.', tg_wait: 'Laddar de inlärda gesterna…',
    tg_samples: '{n} prov', tg_add: 'Lägg till prov', tg_retrain: 'Spela in igen', tg_delete: 'Ta bort', tg_rename_of: 'Namn på gesten {name}',
    tg_add_of: 'Lägg till prov för {name}', tg_retrain_of: 'Spela in {name} igen', tg_delete_of: 'Ta bort {name}',
    tg_gone: '”{name}” togs bort någon annanstans under tiden, så inspelningen sparades inte.',
    tg_need_cam: 'Slå på kameran (eller den simulerade handen) först.', tg_max: 'Ett projekt har högst 12 inlärda gester.', tg_full: '{name} har redan 120 prov: lär om den i stället.',
    tg_get_ready: 'Gör dig redo att hålla ”{name}”: inspelningen börjar om {n} s.', tg_recording: 'Spelar in ”{name}”: håll ställningen ({n} av ungefär 30).',
    tg_few: 'Bara {n} prov kom in: håll exakt en hand i bilden under inspelningen och försök igen.',
    tg_done: 'Spelade in {n} prov av ”{name}”.', tg_also: ' Den inbyggda igenkänningen läser också ställningen som {g}: kontroller kopplade till {g} reagerar fortfarande på den, och kontroller kopplade till ”{name}” reagerar bara på den här inlärda ställningen.',
    tg_close: 'För lik ”{other}”: {p} % av proven kan tas för den. Lär om en av dem med en tydligare ställning.',
    tg_del_title: 'Ta bort gesten ”{name}”?', tg_del_text: 'Dess prov tas bort. Kontroller kopplade till den förblir kopplade och gör inget förrän en gest kopplas igen.',
    tg_cancel: 'Sluta spela in', tg_saving: 'Sparar…', tg_err: 'Inte sparat: {msg}', tg_load_err: 'Kunde inte ladda de inlärda gesterna: {msg}',
    tg_name_need: 'Ge gesten ett namn.', tg_name_taken: 'En annan gest heter så.', tg_name_long: 'Högst 40 tecken.',
    tg_live: 'syns nu',
    room_title: 'Var bilden är i rummet',
    room_intro: 'Noden Hand placerar handen i rummet: kamerabilden läggs på en rektangel i planritningen på en viss höjd, så att en hand som rör sig över bilden flyttar sin position längs rören.',
    room_auto: 'Layoutens gränser, 1,5 m under taket', room_auto_hint: 'Rektangeln runt alla lysdioder i layouten.',
    room_x0: 'Bildens vänsterkant (x, m)', room_x1: 'Bildens högerkant (x, m)', room_y0: 'Bildens överkant (y, m)', room_y1: 'Bildens nederkant (y, m)', room_z: 'Höjd (z, m under taket)',
    room_bounds: 'Layoutens lysdioder sträcker sig x {a} till {b} m och y {c} till {d} m.', room_fill: 'Använd layoutens gränser',
    room_save: 'Spara rektangeln', room_saved: 'Rektangeln är sparad.', room_bad: 'Ett antal meter från −1000 till 1000.', room_small: 'Minst 0,1 m bred och djup.',
    room_dirty: 'Kamera (rektangeln i rummet)', room_discard_title: 'Slänga ändringarna i rektangeln?', room_discard_text: 'Rektangeln går tillbaka till hur den sparades.',
    bind_hand: 'Hand: {what}{g} · {hand}{range}', bind_hand_btn: 'Hand…', bind_hand_of: 'Koppla {name} till en hand',
    hw_x: 'position i sidled', hw_y: 'höjd i bilden', hw_size: 'avstånd', hw_pinch: 'nyp', hw_open: 'öppen hand', hw_angle: 'vridning',
    hw_gesture: 'gest', hw_click: 'nyp som klick',
    hh_any: 'valfri hand', hh_left: 'vänster hand', hh_right: 'höger hand',
    hf_what: 'Värde', hf_gesture: 'Gest', hf_hand: 'Hand', hf_lo: 'Från %', hf_hi: 'Till %', hf_hold: 'Håll (s)', hf_cool: 'Vila (s)',
    hf_what_of: 'Handvärde för {name}', hf_gesture_of: 'Gest för {name}', hf_hand_of: 'Hand för {name}', hf_lo_of: 'Början av omfånget för {name}, i %', hf_hi_of: 'Slutet av omfånget för {name}, i %',
    hf_hold_of: 'Hålltid för {name}, i sekunder', hf_cool_of: 'Vilotid för {name}, i sekunder',
    hf_range_hint: 'Den del av värdet som för kontrollen från 0 till 100 %; vridningen går från −90° (0 %) till 90° (100 %).',
    hf_btn_hint: 'Trycks ned när gesten har hållits stilla i hålltiden; släpps när den slutar, och väntar sedan vilotiden innan den kan tryckas igen.',
    hf_accident: 'En öppen hand och en knuten näve uppstår också av misstag (när man sträcker sig efter något eller kliar sig i huvudet): styr hellre värden som Öppen med dem, och använd de andra gesterna för knappar som GO.',
    hf_note_trained: 'Den inlärda gesten {name} stämmer också med den här ställningen. Kontroller kopplade till {g} reagerar ändå på den: webbläsaren med kameran skickar båda namnen.',
    hf_learn: 'Lär in från handen', hf_learn_stop: 'Sluta lära in',
    hf_listen_btn: 'Lär in: gör gesten och håll den, eller nyp och håll. Det slutar efter 15 s.',
    hf_listen_fader: 'Lär in: rör handen så som den ska styra kontrollen (i sidled, upp och ned, närmare, nyp, öppna eller vrid). Det slutar efter 15 s.',
    hf_no_src: 'Ingen kamera skickar händer för projektet: slå på en under Ingångar › Kamera (här eller på en annan enhet).',
    hf_no_hand: 'Lär in: ingen hand i bilden.', hf_settle: 'Lär in: handen syns, börjar…',
    hf_seen_wait: 'Syns: {g}, hållen {s} s. Håll kvar ({n} s).',
    hf_seen_ok: 'Syns: {g}, hållen {s} s. Kopplas vid {take} s, eller släpp nu för att koppla den.',
    hf_seen_after: '{g} hölls {s} s: kopplas om 1 s om ingen annan gest hålls längre.',
    hf_seen_fader: 'Rör sig: {what}, {lo}–{hi} %. Fortsätt röra över hela omfånget och håll sedan still en halv sekund.',
    hf_seen_small: 'Rör sig: {what}, bara {lo}–{hi} %. Rör över ett större omfång.',
    hf_learned: 'Kopplade {name} till {bind}. Spara kontrollerna för att behålla det.',
    hf_timeout_btn: 'Inlärningen slutade efter 15 s: ingen gest hölls i 0,6 s och inget nyp i 0,4 s.',
    hf_timeout_fader: 'Inlärningen slutade efter 15 s: inget värde rörde sig över minst en fjärdedel av sitt omfång (vridning: 30°).',
    hf_bad_pct: '{f}: ett heltal från 0 till 100.', hf_same: 'Från % och Till % måste skilja sig.', hf_bad_hold: '{f}: 0 till 10 sekunder.', hf_bad_cool: '{f}: 0 till 30 sekunder.',
    hf_pick_gesture: 'Välj en gest.',
    bg_title: 'Gester kopplade till kontroller', bg_none: 'Ingen kontroll är kopplad till en gest än: använd Hand… bredvid en kontroll under Kontroller.',
    bg_hint: 'Räknat fram ur händerna i den här webbläsaren, med samma regler som kontrollerna (håll still, vilotid).',
    bg_held: 'hållen {a} av {b} s', bg_pressed: 'nedtryckt', bg_cool: 'vilar', bg_click: 'Nyp (klick)',
    src_hand: 'kameran',
  });
  const HW = ['x', 'y', 'size', 'pinch', 'open', 'angle', 'gesture', 'click'];
  const HVALS = ['x', 'y', 'size', 'pinch', 'open', 'angle'];
  const CAM_RES = [[320, 240], [640, 480], [1280, 720]];
  const LS_CAM = 'lightshaders.handsCamera', LS_RES = 'lightshaders.handsResolution';
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } };
  const fakeScenario = (() => { try { const v = new URLSearchParams(location.search).get('fakehands'); return v == null ? null : (v || 'figure8'); } catch (e) { return null; } })();
  const clientId = (() => {
    let id = null;
    try { id = sessionStorage.getItem('lightshaders.handsClient'); } catch (e) { /* none */ }
    if (!id || !/^[a-z0-9]{8,32}$/.test(id)) {
      id = Array.from({ length: 16 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('');
      try { sessionStorage.setItem('lightshaders.handsClient', id); } catch (e) { /* none */ }
    }
    return id;
  })();
  I.cam = {
    tracker: null, st: { state: 'off' }, stats: {}, hands: [], resume: null, devices: [], deviceId: lsGet(LS_CAM) || '',
    res: Math.max(0, CAM_RES.findIndex((r) => r.join('x') === lsGet(LS_RES))), source: null,
    sim: { x: 0.5, y: 0.5, down: false, pinch: 0, pose: 'open', hand: 'right', size: 0.2, roll: 0, at: 0 },
    hj: { loaded: false, busy: false, err: null, old: false, saved: { gestures: [], room: null }, rev: 0, saving: false, saveErr: null, seq: 0, warn: [], stale: false, overlap: {} },
    bstate: {}, seenWith: {},                       // (the bound gestures' hold state; built-in -> trained gestures seen on the same pose)
    room: { auto: true, t: { x0: '', y0: '', x1: '', y1: '', z: '1.5' }, dirty: false, bad: {}, saveErr: null },
    teach: null, newName: '',
  };
  if (CAM_RES[I.cam.res] == null || lsGet(LS_RES) == null) I.cam.res = 1;
  I.handOpen = {};                                   // control id -> the hand binding being edited
  I.handLearn = null;                                // {cid, kind, until, ...}: Learn from the hand
  const H = () => window.Hands || null;

  // ---- tracking
  function tracker() {
    const C = I.cam;
    if (C.tracker || !H()) return C.tracker;
    C.tracker = H().Tracker({
      project: () => I.pid, client: clientId, device: H().deviceLabel(), video: R.cam ? R.cam.video : null,
      onHands: (hands, stats) => { C.hands = hands; C.stats = stats; onHandsFrame(); },
      onStatus: (st) => { const was = C.st; C.st = st; onCamStatus(was, st); },
    });
    C.tracker.setGestures(C.hj.saved.gestures);
    return C.tracker;
  }
  const camOn = () => !!(I.cam.tracker && I.cam.tracker.on());
  // browsers give getUserMedia only to a secure page (https, or localhost)
  const camAllowed = () => !!(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  const synthetic = () => camOn() && I.cam.source !== 'camera';
  function camStart(source) {
    const C = I.cam, tr = tracker();
    if (!tr) return;
    if (source === 'camera' && !camAllowed()) { renderCam(); return; }
    C.resume = null;
    C.source = source;
    if (source === 'sim') { C.sim.at = performance.now(); tr.startSim(simSpec); }
    else if (source === 'fake') tr.startFake(fakeScenario);
    else tr.startCamera(C.deviceId || null, CAM_RES[C.res]);
    renderCam();
  }
  function camStop(reason) {
    const C = I.cam;
    if (C.teach) teachEnd(null);
    if (C.tracker && C.tracker.on()) C.tracker.stop(reason || null);
    renderCam();
  }
  const takenText = (st) => T('r_taken', { device: st.takenBy || '?', btn: T(st.source === 'sim' ? 'sim_on' : st.source === 'fake' ? 'fake_on' : 'cam_on') });
  function onCamStatus(was, st) {
    if (st.state === 'on' && was.state !== 'on' && st.source === 'camera') listCameras();   // (labels once allowed)
    // taken over while Camera isn't showing (a simulated hand left running elsewhere): the floating bar goes, so say why
    if (st.reason === 'taken' && was.state === 'on' && !(I.visible && I.sub === 'camera')) host.toast(T('r_taken_away', { device: st.takenBy || '?', btn: T(st.source === 'sim' ? 'sim_on' : st.source === 'fake' ? 'fake_on' : 'cam_on') }), true);
    renderCam();
    renderCamAway();
    renderPill();
  }
  // the simulated hand: the pointer over the preview, the pinch eased in and out over 0.15 s
  function simSpec() {
    const s = I.cam.sim, t = performance.now(), dt = Math.min(0.1, (t - s.at) / 1000);
    s.at = t;
    s.pinch = clamp(s.pinch + (s.down ? 1 : -1) * dt / 0.15, 0, 1);
    const pose = s.pose === 'pinch' ? 'pinch' : s.pose;
    return { hand: s.hand, pose, x: s.x, y: s.y, size: s.size, roll: s.roll, pinch: s.pose === 'pinch' ? Math.max(0.5, s.pinch) : s.pinch, noise: 0.001,
      gesture: s.pinch > 0.5 ? 'None' : undefined };
  }
  async function listCameras() {
    const md = navigator.mediaDevices;
    if (!md || !md.enumerateDevices) return;
    try {
      const all = await md.enumerateDevices();            // (lists without asking; names only once the camera is allowed)
      I.cam.devices = all.filter((d) => d.kind === 'videoinput').map((d, i) => ({ id: d.deviceId, label: d.label || T('cam_n', { n: i + 1 }) }));
    } catch (e) { I.cam.devices = []; }
    renderCamPick();
  }

  // ---- each frame (30 a second or the camera's rate): the preview, the values, the recording, Learn
  function onHandsFrame() {
    const C = I.cam;
    if (C.teach && C.teach.phase === 'rec') teachTake();
    if (I.handLearn && I.handLearn.local) handLearnFeed(C.hands);
    for (const h of C.hands) if (h.gesture.startsWith('g:') && h.builtin && h.builtin !== 'none') (C.seenWith[h.builtin] = C.seenWith[h.builtin] || new Set()).add(h.gesture);
    if (!I.visible || I.sub !== 'camera' || !R.cam) return;
    paintPreview();
    paintValues();
    paintLiveGestures();
    paintBound();
    const t = performance.now();
    if (!C.statAt || t - C.statAt > 500) { C.statAt = t; paintCamStatus(); }
  }
  function paintPreview() {
    const K = R.cam, C = I.cam, cv = K.canvas;
    const box = K.stage.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(box.width * dpr)), h = Math.max(1, Math.round(box.height * dpr));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    const synthetic = C.st.state === 'on' && C.st.source !== 'camera';
    if (synthetic) {                                     // no picture: a dark field with a faint grid
      ctx.fillStyle = tc('--stage'); ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = tc('--stage-grid'); ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 1; i < 8; i++) { ctx.moveTo(i * w / 8, 0); ctx.lineTo(i * w / 8, h); }
      for (let i = 1; i < 6; i++) { ctx.moveTo(0, i * h / 6); ctx.lineTo(w, i * h / 6); }
      ctx.stroke();
    }
    if (C.st.state === 'on') H().drawHands(ctx, C.hands, w, h, { bone: tc('--stage-text', 0.85), joint: ACC() });
    K.stageHint.hidden = C.st.state === 'on' || C.st.state === 'loading';
  }
  function paintValues() {
    const K = R.cam, C = I.cam;
    const on = C.st.state === 'on';
    const hands = on ? C.hands.slice().sort((a, b) => a.x - b.x) : [];
    K.valNone.hidden = hands.length > 0;
    K.valNone.textContent = on ? T('no_hands') : T('cam_idle');
    K.idle.hidden = on;
    K.cards.forEach((card, i) => {
      const h = hands[i];
      card.box.hidden = !h;
      if (!h) return;
      const title = T(h.hand === 'left' ? 'hand_left' : 'hand_right');
      if (card.title.textContent !== title) card.title.textContent = title;
      for (const k of HVALS) {
        const v = h[k], bar = card.bars[k];
        if (k === 'angle') { bar.fill.style.left = (50 + Math.min(0, v) * 50) + '%'; bar.fill.style.width = (Math.abs(v) * 50) + '%'; }
        else bar.fill.style.width = (v * 100).toFixed(1) + '%';
        const txt = k === 'angle' ? fmtDeg(v * 90) : Math.round(v * 100) + ' %';
        if (bar.out.textContent !== txt) bar.out.textContent = txt;
      }
      // (a trained gesture with the built-in pose that is sent alongside it: "“Wave”, also Open palm")
      const p = Math.round(h.score * 100);
      const g = h.gesture === 'none' ? T('g_none') : h.builtin && h.builtin !== 'none' && h.builtin !== h.gesture
        ? T('g_both', { t: gestureLabel(h.gesture), p, b: gestureLabel(h.builtin) }) : T('g_score', { g: gestureLabel(h.gesture), p });
      if (card.gesture.textContent !== g) card.gesture.textContent = g;
      card.box.classList.toggle('has-gesture', h.gesture !== 'none');
      card.gesture.classList.toggle('is-none', h.gesture === 'none');
    });
  }
  function gestureLabel(g) {
    if (typeof g !== 'string' || !g || g === 'none') return T('g_none');
    if (g.startsWith('g:')) {
      const t = I.cam.hj.saved.gestures.find((x) => 'g:' + x.id === g);
      return t ? T('q', { n: t.name }) : T('g_missing', { id: g.slice(2) });
    }
    return STR.en['g_' + g] ? T('g_' + g) : g;
  }
  const fmtDeg = (d) => { const r = Math.round(d); return (r < 0 ? '−' : '') + Math.abs(r) + '°'; };
  function paintLiveGestures() {
    if (!R.cam) return;
    const live = new Set(I.cam.st.state === 'on' ? I.cam.hands.map((h) => h.gesture) : []);
    for (const li of R.cam.tgList.children) li.classList.toggle('is-live', live.has('g:' + li.dataset.id));
  }
  // the controls bound to a gesture (or a pinch click), and what they do; their hold and cooldown worked out from this
  // browser's hands by the controls' rules: held still (the palm within 0.1 of the picture) for the hold time, then
  // pressed until the gesture ends, then the cooldown
  const boundGestures = () => I.ctl.list.filter((c) => isObj(c.bind) && c.bind.source === 'hand' && (c.bind.what === 'gesture' || c.bind.what === 'click'));
  function handMatches(b, h) {
    if ((b.hand === 'left' || b.hand === 'right') && h.hand !== b.hand) return false;
    if (b.what === 'click') return h.pinch > 0.8;
    const g = String(b.gesture || '');
    return h.gesture === g || (!g.startsWith('g:') && h.builtin === g);
  }
  function paintBound() {
    const K = R.cam, C = I.cam;
    if (!K) return;
    const list = boundGestures();
    const sig = host.lang() + JSON.stringify(list.map((c) => [c.id, ctlName(c), c.bind, c.action])) + JSON.stringify(C.hj.saved.gestures.map((g) => [g.id, g.name]));
    if (K.boundList.dataset.sig !== sig) {
      K.boundList.dataset.sig = sig;
      K.boundRows = {};
      K.boundList.replaceChildren(...list.map((c) => {
        const what = c.bind.what === 'click' ? T('bg_click') : gestureLabel(c.bind.gesture);
        const row = { fill: el('span', { class: 'cam-bar-fill' }), state: el('span', { class: 'cam-bound-s' }) };
        K.boundRows[c.id] = row;
        return el('li', { class: 'cam-bound-row' }, el('span', { class: 'cam-bound-t', text: what + ' → ' + ctlName(c) + ': ' + actText(c.action) }),
          el('span', { class: 'cam-bar', 'aria-hidden': 'true' }, row.fill), row.state);
      }));
    }
    K.boundNone.hidden = list.length > 0; K.boundHint.hidden = !list.length;
    const t = performance.now() / 1000, on = C.st.state === 'on';
    for (const c of list) {
      const S = C.bstate[c.id] || (C.bstate[c.id] = { start: 0, at: null, pressed: false, cool: 0 });
      const hold = fin(c.bind.hold) ? c.bind.hold : 0.4, cool = fin(c.bind.cooldown) ? c.bind.cooldown : 1;
      const h = on ? C.hands.find((x) => handMatches(c.bind, x)) : null;
      if (h) {
        if (t < S.cool || !S.start || (!S.pressed && S.at && Math.hypot(h.x - S.at[0], h.y - S.at[1]) > 0.1)) { S.start = t; S.at = [h.x, h.y]; }
        if (!S.pressed && t >= S.cool && t - S.start >= hold) S.pressed = true;
      } else {
        if (S.pressed) S.cool = t + cool;
        S.pressed = false; S.start = 0; S.at = null;
      }
      const row = K.boundRows[c.id];
      if (!row) continue;
      const txt = S.pressed ? T('bg_pressed') : t < S.cool ? T('bg_cool') : S.start ? T('bg_held', { a: fmtNum(Math.round((t - S.start) * 10) / 10), b: fmtNum(hold) }) : '';
      if (row.state.textContent !== txt) row.state.textContent = txt;
      row.fill.style.width = (S.pressed ? 100 : S.start && t >= S.cool ? Math.min(100, (t - S.start) / Math.max(0.01, hold) * 100) : 0) + '%';
    }
  }

  // ---- the page hidden or shown, Inputs left
  // (the fake camera and the simulated hand pause too: a hidden tab's timers run once a second, so the hand would
  // blink on the lights; they come back wherever the app is, the camera only while Inputs › Camera shows)
  function camVisibility() {
    const C = I.cam;
    if (document.hidden) {
      if (camOn()) { C.resume = C.source; camStop('hidden'); }
    } else if (C.resume && (C.resume !== 'camera' || (I.visible && I.sub === 'camera'))) {
      const s = C.resume;
      C.resume = null;
      camResume(s);
    }
  }
  // back after the page was hidden: not when another device took this project's camera meanwhile
  async function camResume(s) {
    const pid = I.pid;
    try {
      const d = await req('GET', '/api/hands?project=' + encodeURIComponent(pid));
      if (pid !== I.pid) return;
      if (d && d.on) {
        I.cam.st = Object.assign({}, I.cam.st, { state: 'off', source: s, reason: 'taken', takenBy: String(d.device || '?') });
        renderCam(); renderCamAway(); renderPill();
        return;
      }
    } catch (e) { /* not known: start */ }
    if (pid !== I.pid || camOn()) return;
    // (the page may have been hidden again, or Inputs › Camera left, during the request: the real camera starts only
    //  where it can be seen. Inputs left: it stays off, as leaving Inputs turns it off; hidden again or another Inputs
    //  tab showing: it waits to be resumed the same way as before)
    if (s === 'camera' && !I.visible) return;
    if (document.hidden || (s === 'camera' && I.sub !== 'camera')) { I.cam.resume = s; return; }
    camStart(s);
  }

  // ---- hands.json: the trained gestures and the room rectangle
  const handsRev = () => { const S = host.state(); const r = S && isObj(S.hands_rev) ? S.hands_rev[I.pid] : null; return fin(r) ? r : 0; };
  async function loadHands() {
    if (host.remote()) return;
    const J = I.cam.hj, pid = I.pid, seq = ++J.seq;
    J.busy = true;
    renderCam();                                             // (recording and the row buttons wait for it)
    try {
      const rev = handsRev();
      const d = await req('GET', pidPath(pid, 'hands'));
      if (seq !== J.seq) return;
      adoptHands(d && d.hands);
      J.loaded = true; J.err = null; J.old = false; J.rev = rev; J.stale = false;
      if (!I.cam.room.dirty) roomReset();                     // (a rectangle being edited stays as it is)
    } catch (e) {
      if (seq !== J.seq) return;
      J.old = !!e.missing; J.err = J.old ? null : errText(e);
    } finally { if (seq === J.seq) J.busy = false; }
    renderCam();
    renderControls();
  }
  function adoptHands(doc) {
    const J = I.cam.hj;
    const d = isObj(doc) ? doc : {};
    J.saved = { gestures: (Array.isArray(d.gestures) ? d.gestures : []).filter((g) => isObj(g) && typeof g.id === 'string' && Array.isArray(g.samples)),
      room: isObj(d.room) ? d.room : null };
    if (I.cam.tracker) I.cam.tracker.setGestures(J.saved.gestures);
    I.cam.seenWith = {};
    analyseLater();
  }
  // the checks over every pair of samples (up to 12 × 120: a few hundred ms) run in steps when the browser is idle, and only
  // when the samples changed (a rename doesn't): close gestures get a warning, and built-in poses (the fake hand's)
  // that a trained gesture also matches are noted in the Hand… form
  let analyseSig = '', analyseJob = 0;
  function analyseLater() {
    const J = I.cam.hj, list = J.saved.gestures;
    const sig = JSON.stringify(list.map((g) => [g.id, g.samples.length, g.samples[0] && g.samples[0][27], g.samples.length && g.samples[g.samples.length - 1][28]]));
    if (sig === analyseSig) return;
    analyseSig = sig;
    const idle = window.requestIdleCallback ? (fn) => window.requestIdleCallback(fn, { timeout: 2000 }) : (fn) => setTimeout(fn, 200);
    const job = ++analyseJob;
    let a = null, now = null;
    // one gesture against all the others per step (up to 120 × 1320 comparisons, some 30 ms), as many steps as fit
    // in each idle moment (at least one), then the next idle moment
    const work = (deadline) => {
      if (job !== analyseJob || !H()) return;
      if (!a) { now = J.saved.gestures; a = H().analyser(now); }   // (as they are now: a reload with the same samples may have come)
      let done = false;
      do done = a.step(); while (!done && deadline && deadline.timeRemaining && deadline.timeRemaining() > 30);
      if (!done) { idle(work); return; }
      J.warn = a.result;
      J.overlap = {};
      if (now.length) {
        const m = new (H().Model)(now);
        for (const g of H().GESTURES) for (const hand of ['right', 'left']) {
          const r = H().fake.result([{ hand, pose: g, x: 0.5, y: 0.5, size: 0.2, noise: 0 }], 4 / 3, null);
          const t = m.classify(H().normalise(r.landmarks[0], r.handedness[0][0].categoryName, 4 / 3));
          if (t.id !== 'none' && t.score >= H().MIN_SCORE) (J.overlap[g] = J.overlap[g] || new Set()).add(t.id);
        }
      }
      renderCam();
      if (I.visible && I.sub === 'controls' && Object.keys(I.handOpen).length) renderControls();
    };
    idle(work);
  }
  // one save at a time, of one part: {gestures} (saved at once) or {room} (with its own button); the server keeps the
  // other part as it is stored. Never before hands.json has loaded: an empty list would delete the gestures.
  async function saveHands(part) {
    const J = I.cam.hj, pid = I.pid, seq = J.seq;
    if (J.saving || !J.loaded || J.err || J.busy || J.old) return false;
    J.saving = true; J.saveErr = null; renderCam();
    try {
      const d = await req('PUT', pidPath(pid, 'hands'), { hands: part });
      if (seq !== J.seq) return false;
      // each save that changes something moves hands_rev by exactly 1: that many moves are this page's own (a save
      // that changed nothing moves nothing, so the count is only trusted for a few seconds)
      if (!d || d.changed !== false) {                         // (the reply says whether it changed anything; not said: it did)
        J.ownRevs = (J.ownSave && Date.now() - J.ownSave < 5000 ? J.ownRevs || 0 : 0) + 1;
        J.ownSave = Date.now();
      }
      adoptHands(d && d.hands);
      return true;
    } catch (e) {
      if (seq === J.seq) J.saveErr = T('tg_err', { msg: errText(e) });
      return false;
    } finally {
      if (seq === J.seq) { J.saving = false; renderCam(); renderControls(); handsRevChanged(); }
    }
  }
  // hands.json saved elsewhere (another browser, the API): state.hands_rev; a rectangle being edited stays
  function handsRevChanged() {
    const J = I.cam.hj;
    if (!J.loaded || J.busy) return;
    const rev = handsRev();
    if (rev === J.rev || J.saving) return;                   // (while saving: looked at again when the save is back)
    const own = J.ownSave && Date.now() - J.ownSave < 5000 ? J.ownRevs || 0 : 0;
    if (rev > J.rev && rev - J.rev <= own) { J.ownRevs = own - (rev - J.rev); J.rev = rev; return; }   // (only its own saves)
    J.ownRevs = 0;
    J.stale = true;
    loadHands();
  }
  // before a change to the gestures: the list as saved now (it may have changed elsewhere since it loaded)
  async function freshHands() {
    const J = I.cam.hj;
    if (J.stale || handsRev() !== J.rev) await loadHands();
    return J.loaded && !J.err && !J.busy;
  }
  // a name as the server keeps it
  // (as the server's hands._text: control, format, surrogate, private-use and unassigned characters dropped, spaces collapsed)
  const cleanName = (v) => String(v || '').replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}]/gu, '').split(/\s+/).filter(Boolean).join(' ');
  const newGestureId = () => {
    let id;
    do { id = Math.random().toString(36).slice(2, 10); } while (!id || I.cam.hj.saved.gestures.some((g) => g.id === id));
    return id;
  };
  function nameProblem(name, exceptId) {
    const n = cleanName(name);
    if (!n) return T('tg_name_need');
    if (n.length > 40) return T('tg_name_long');
    if (I.cam.hj.saved.gestures.some((g) => g.id !== exceptId && cleanName(g.name).toLowerCase() === n.toLowerCase())) return T('tg_name_taken');
    return '';
  }

  // ---- teaching: 2 s to get ready, then about 30 samples over 2 s of exactly one hand
  function teachStart(mode, g) {
    const C = I.cam, J = C.hj;
    if (C.teach || J.saving || !J.loaded || J.err || J.busy || J.old) return;      // (not before the gestures have loaded)
    if (!camOn() || C.st.state !== 'on') { host.toast(T('tg_need_cam'), true); return; }
    let name = g ? g.name : cleanName(C.newName);
    if (mode === 'new') {
      if (C.hj.saved.gestures.length >= 12) { host.toast(T('tg_max'), true); return; }
      const bad = nameProblem(name);
      if (bad) { C.nameErr = bad; renderCam(); if (R.cam) R.cam.tgName.focus(); return; }
    }
    if (mode === 'add' && g.samples.length >= 120) { host.toast(T('tg_full', { name }), true); return; }
    C.nameErr = '';
    C.teach = { mode, id: g ? g.id : null, name, phase: 'ready', until: performance.now() + 2000, samples: [], builtin: {}, last: 0 };
    C.teach.timer = setInterval(teachTick, 100);
    renderCam();
  }
  function teachTick() {
    const X = I.cam.teach;
    if (!X) return;
    const t = performance.now();
    if (X.phase === 'ready' && t >= X.until) { X.phase = 'rec'; X.until = t + 2000; }
    else if (X.phase === 'rec' && (t >= X.until || X.samples.length >= 30)) { teachEnd(true); return; }
    paintTeach();
  }
  function teachTake() {
    const X = I.cam.teach, hands = I.cam.hands, t = performance.now();
    if (hands.length !== 1 || t - X.last < 60 || X.samples.length >= 30) return;
    const h = hands[0];
    const s = H().normalise(h.lms, h.label, h.aspect);
    if (!s) return;
    X.last = t;
    X.samples.push(s);
    X.builtin[h.builtin] = (X.builtin[h.builtin] || 0) + 1;
  }
  async function teachEnd(save) {
    const C = I.cam, X = C.teach;
    if (!X) return;
    clearInterval(X.timer);
    C.teach = null;
    renderCam();
    if (!save) return;
    if (X.samples.length < 10) { host.toast(T('tg_few', { n: X.samples.length }), true); return; }
    if (!(await freshHands())) { host.toast(T('tg_err', { msg: C.hj.err || '?' }), true); return; }
    const list = C.hj.saved.gestures.map((g) => Object.assign({}, g));
    if (X.mode === 'new') {
      if (nameProblem(X.name)) { host.toast(nameProblem(X.name), true); return; }      // (taken elsewhere meanwhile)
      if (list.length >= 12) { host.toast(T('tg_max'), true); return; }
      list.push({ id: newGestureId(), name: X.name, samples: X.samples });
    } else {
      const g = list.find((x) => x.id === X.id);
      if (!g) { host.toast(T('tg_gone', { name: X.name }), true); return; }
      g.samples = X.mode === 'add' ? g.samples.concat(X.samples).slice(-120) : X.samples;
    }
    const ok = await saveHands({ gestures: list });
    if (!ok) { host.toast(C.hj.saveErr || T('tg_err', { msg: '?' }), true); return; }
    if (X.mode === 'new') { C.newName = ''; if (R.cam) R.cam.tgName.value = ''; }
    const top = Object.entries(X.builtin).filter(([k]) => k !== 'none').sort((a, b) => b[1] - a[1])[0];
    const also = top && top[1] >= X.samples.length * 0.6 ? T('tg_also', { g: T('g_' + top[0]), name: X.name }) : '';
    host.toast(T('tg_done', { n: X.samples.length, name: X.name }) + also);
  }
  async function renameGesture(g, name) {
    const bad = nameProblem(name, g.id);
    if (bad) { host.toast(bad, true); renderCam(true); return; }
    const n = cleanName(name);
    if (n === g.name) { renderCam(true); return; }
    if (!(await freshHands())) return;
    if (!I.cam.hj.saved.gestures.some((x) => x.id === g.id)) { renderCam(true); return; }
    const list = I.cam.hj.saved.gestures.map((x) => (x.id === g.id ? Object.assign({}, x, { name: n }) : x));
    if (!(await saveHands({ gestures: list }))) { host.toast(I.cam.hj.saveErr || '', true); renderCam(true); }
  }
  async function deleteGesture(g) {
    const ok = await host.ask({ title: T('tg_del_title', { name: g.name }), text: T('tg_del_text'), go: T('tg_delete'), danger: true });
    if (!ok || !(await freshHands())) return;
    const list = I.cam.hj.saved.gestures.filter((x) => x.id !== g.id);
    if (list.length === I.cam.hj.saved.gestures.length) return;          // (already deleted elsewhere)
    if (!(await saveHands({ gestures: list }))) host.toast(I.cam.hj.saveErr || '', true);
  }

  // ---- the room rectangle (a draft with its own Save)
  const ROOM_KEYS = ['x0', 'x1', 'y0', 'y1', 'z'];
  function layoutBounds() {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const t of planModel().tubes) for (const p of t.pts) { b[0] = Math.min(b[0], p[0]); b[1] = Math.min(b[1], p[1]); b[2] = Math.max(b[2], p[0]); b[3] = Math.max(b[3], p[1]); }
    return isFinite(b[0]) ? b : null;
  }
  const fmtM = (v) => String(Math.round(v * 100) / 100);
  // the layout's rectangle as a starting point, at least 1 m each way (a layout of one straight tube is a line)
  function roomOfLayout() {
    const b = layoutBounds();
    if (!b) return null;
    const grow = (a, z) => { const m = (a + z) / 2, h = Math.max(0.5, (z - a) / 2); return [fmtM(m - h), fmtM(m + h)]; };
    const [x0, x1] = grow(b[0], b[2]), [y0, y1] = grow(b[1], b[3]);
    return { x0, y0, x1, y1 };
  }
  function roomReset() {
    const Rm = I.cam.room, r = I.cam.hj.saved.room;
    Rm.auto = !r;
    const b = roomOfLayout();
    Rm.t = r ? { x0: fmtM(r.x0), y0: fmtM(r.y0), x1: fmtM(r.x1), y1: fmtM(r.y1), z: fmtM(fin(r.z) ? r.z : 1.5) }
      : b ? Object.assign(b, { z: '1.5' }) : { x0: '0', y0: '0', x1: '5', y1: '4', z: '1.5' };
    Rm.dirty = false; Rm.bad = {}; Rm.saveErr = null;
    renderRoom(true);
  }
  function roomDraft() {
    const Rm = I.cam.room;
    if (Rm.auto) return null;
    const o = {};
    for (const k of ROOM_KEYS) o[k] = parseNum(Rm.t[k]);
    return o;
  }
  function roomChanged() {
    const Rm = I.cam.room, d = roomDraft(), bad = {};
    if (d) {
      for (const k of ROOM_KEYS) if (!fin(d[k]) || Math.abs(d[k]) > 1000) bad[k] = T('room_bad');
      if (!bad.x0 && !bad.x1 && Math.abs(d.x1 - d.x0) < 0.1) bad.x1 = T('room_small');
      if (!bad.y0 && !bad.y1 && Math.abs(d.y1 - d.y0) < 0.1) bad.y1 = T('room_small');
    }
    Rm.bad = bad;
    const s = I.cam.hj.saved.room;
    Rm.dirty = I.cam.hj.loaded && (d ? !s || ROOM_KEYS.some((k) => !fin(d[k]) || Math.abs(d[k] - (fin(s[k]) ? s[k] : 1.5)) > 1e-4) : !!s);
    renderRoom(false);
    renderSubs();
    if (host.onDirty) host.onDirty(true);
  }
  async function saveRoom(quiet) {
    const Rm = I.cam.room;
    if (!Rm.dirty) return true;
    if (Object.keys(Rm.bad).length) { Rm.saveErr = T('fix_first'); renderRoom(false); return false; }
    const ok = await saveHands({ room: roomDraft() });
    if (ok) { roomReset(); renderSubs(); if (!quiet) host.toast(T('room_saved')); if (host.onDirty) host.onDirty(true); }
    else { Rm.saveErr = I.cam.hj.saveErr; renderRoom(false); }
    return ok;
  }
  async function askDiscardRoom() {
    if (!I.cam.room.dirty) return;
    const ok = await host.ask({ title: T('room_discard_title'), text: T('room_discard_text'), go: T('discard_go'), danger: true });
    if (ok) { roomReset(); renderSubs(); host.toast(T('discarded')); }
  }

  // ---- the section
  function buildCam() {
    const K = R.cam = {};
    K.intro = el('p', { class: 'panel-intro inp-intro' });
    K.privacy = el('p', { class: 'cam-privacy' }, el('span'));
    K.notOn = el('p', { class: 'banner inp-noton', hidden: true });
    K.err = el('p', { class: 'form-error', role: 'alert', hidden: true });
    // the stage: the video (mirrored) under a canvas with the hands
    K.video = el('video', { class: 'cam-video', muted: true, playsinline: true, 'aria-hidden': 'true' });
    K.canvas = el('canvas', { class: 'cam-canvas', role: 'img' });
    K.stageHint = el('p', { class: 'cam-stage-hint' });
    K.stage = el('div', { class: 'cam-stage', tabindex: '-1' }, K.video, K.canvas, K.stageHint);
    K.insecure = el('p', { class: 'inp-warn cam-insecure', hidden: true });
    K.pickLabel = el('label', { for: 'camPick', class: 'inp-net-label' });
    K.pick = el('select', { id: 'camPick', class: 'inp-act', onchange: (e) => { I.cam.deviceId = e.target.value; lsSet(LS_CAM, e.target.value); if (camOn() && I.cam.source === 'camera') camStart('camera'); } });
    K.resLabel = el('label', { for: 'camRes', class: 'inp-net-label' });
    K.res = el('select', { id: 'camRes', class: 'inp-act', onchange: (e) => { I.cam.res = clamp(Number(e.target.value) || 0, 0, CAM_RES.length - 1); lsSet(LS_RES, CAM_RES[I.cam.res].join('x')); if (camOn() && I.cam.source === 'camera') camStart('camera'); } },
      CAM_RES.map((r, i) => el('option', { value: String(i), text: r[0] + ' × ' + r[1] })));
    K.onBtn = el('button', { type: 'button', class: 'btn btn-small btn-primary', onclick: () => {
      const src = fakeScenario ? 'fake' : 'camera';
      if (camOn() && I.cam.source === src) camStop(); else camStart(src);
    } });
    K.simBtn = el('button', { type: 'button', class: 'btn btn-small', 'aria-pressed': 'false', onclick: () => { if (camOn() && I.cam.source === 'sim') camStop(); else camStart('sim'); } });
    K.simPoseLabel = el('label', { for: 'camSimPose', class: 'inp-net-label' });
    K.simPose = el('select', { id: 'camSimPose', class: 'inp-act', onchange: (e) => { I.cam.sim.pose = e.target.value; } });
    K.simHandLabel = el('label', { for: 'camSimHand', class: 'inp-net-label' });
    K.simHand = el('select', { id: 'camSimHand', class: 'inp-act', onchange: (e) => { I.cam.sim.hand = e.target.value === 'left' ? 'left' : 'right'; } });
    K.simBox = el('div', { class: 'cam-sim', hidden: true },
      el('div', { class: 'inp-net-field' }, K.simPoseLabel, K.simPose), el('div', { class: 'inp-net-field' }, K.simHandLabel, K.simHand));
    K.simHint = el('p', { class: 'hint', hidden: true });
    K.fakeNote = el('p', { class: 'hint', hidden: !fakeScenario });
    K.status = el('p', { class: 'cam-status', role: 'status' });
    K.send = el('p', { class: 'hint cam-send' });
    K.slow = el('p', { class: 'inp-warn', hidden: true });
    K.hiddenNote = el('p', { class: 'hint' });
    K.camFields = el('div', { class: 'cam-fields' }, el('div', { class: 'inp-net-field' }, K.pickLabel, K.pick), el('div', { class: 'inp-net-field' }, K.resLabel, K.res));
    // the values per hand
    K.valTitle = el('h3', { class: 'sub-title', id: 'camValTitle' });
    K.valNone = el('p', { class: 'hint' });
    K.idleTitle = el('h4', { class: 'mini-title' });
    K.idleList = el('ul', { class: 'cam-builtins' });
    K.idle = el('div', { class: 'cam-idle' }, K.idleTitle, K.idleList);
    K.boundTitle = el('h4', { class: 'mini-title' });
    K.boundHint = el('p', { class: 'hint' });
    K.boundList = el('ul', { class: 'cam-bound' });
    K.boundNone = el('p', { class: 'hint' });
    K.boundRows = {};
    K.cards = [0, 1].map(() => {
      const c = { title: el('h4', { class: 'mini-title' }), gesture: el('span', { class: 'cam-gesture-v' }), gLabel: el('span', { class: 'cam-gesture-l' }), bars: {}, labels: {} };
      const rows = HVALS.map((k) => {
        const fill = el('span', { class: 'cam-bar-fill' });
        const out = el('span', { class: 'cam-bar-v' });
        c.labels[k] = el('span', { class: 'cam-bar-l' });
        c.bars[k] = { fill, out };
        return el('div', { class: 'cam-bar-row' + (k === 'angle' ? ' is-signed' : '') }, c.labels[k], el('span', { class: 'cam-bar', 'aria-hidden': 'true' }, fill), out);
      });
      c.box = el('section', { class: 'cam-hand', hidden: true }, c.title, el('p', { class: 'cam-gesture' }, c.gLabel, ' ', c.gesture), rows);
      return c;
    });
    // trained gestures
    K.tgTitle = el('h3', { class: 'sub-title', id: 'camTgTitle' });
    K.tgIntro = el('p', { class: 'hint' });
    K.tgName = el('input', { type: 'text', class: 'inp-name', id: 'camTgName', maxlength: '40', autocomplete: 'off', 'aria-describedby': 'camTgNameErr',
      oninput: (e) => { I.cam.newName = e.target.value; if (I.cam.nameErr) { I.cam.nameErr = ''; renderCam(); } },
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); teachStart('new'); } } });
    K.tgNameLabel = el('label', { for: 'camTgName', class: 'inp-net-label' });
    K.tgTeach = el('button', { type: 'button', class: 'btn btn-small', onclick: () => teachStart('new') });
    K.tgNameErr = el('p', { class: 'form-error inp-err', id: 'camTgNameErr', hidden: true });
    K.teach = el('div', { class: 'cam-teach', role: 'status', hidden: true }, el('span', { class: 'cam-teach-text' }), el('span', { class: 'cam-teach-bar' }, el('span')),
      el('button', { type: 'button', class: 'link-btn', onclick: () => teachEnd(false) }));
    K.tgList = el('ul', { class: 'cam-tg-list', 'aria-labelledby': 'camTgTitle' });
    K.tgNone = el('p', { class: 'hint', hidden: true });
    K.tgErr = el('p', { class: 'form-error', role: 'alert', hidden: true });
    // the room rectangle
    K.roomTitle = el('h3', { class: 'sub-title', id: 'camRoomTitle' });
    K.roomIntro = el('p', { class: 'hint' });
    K.roomAuto = el('input', { type: 'checkbox', id: 'camRoomAuto', onchange: (e) => {
      I.cam.room.auto = e.target.checked;
      // unticked over values that can't be used (a line-shaped layout): start from the layout's rectangle, 1 m at least
      const t = I.cam.room.t, b = roomOfLayout(), w = (a, z) => Math.abs(parseNum(z) - parseNum(a));
      if (!I.cam.room.auto && b && !(w(t.x0, t.x1) >= 0.1 && w(t.y0, t.y1) >= 0.1)) { Object.assign(t, b); renderRoom(true); }
      roomChanged();
    } });
    K.roomAutoText = el('span');
    K.roomAutoHint = el('p', { class: 'hint cam-room-hint' });
    K.roomFields = {};
    const rf = ROOM_KEYS.map((k) => {
      const inp = el('input', { type: 'text', class: 'inp-num', id: 'camRoom' + k, inputmode: 'decimal', maxlength: '9', autocomplete: 'off', 'aria-describedby': 'camRoomErr' + k,
        oninput: (e) => { I.cam.room.t[k] = e.target.value; roomChanged(); } });
      const label = el('label', { for: 'camRoom' + k, class: 'inp-net-label' });
      const err = el('p', { class: 'form-error inp-err', id: 'camRoomErr' + k, hidden: true });
      K.roomFields[k] = { inp, label, err };
      return el('div', { class: 'inp-net-field' }, label, inp, err);
    });
    K.roomGrid = el('div', { class: 'cam-room-grid' }, rf);
    K.roomBounds = el('p', { class: 'hint' }, el('span'), ' ', el('button', { type: 'button', class: 'link-btn', onclick: () => {
      const b = roomOfLayout();
      if (!b) return;
      Object.assign(I.cam.room.t, b);
      renderRoom(true); roomChanged();
    } }));
    K.roomState = el('span', { class: 'save-state', 'aria-live': 'polite' });
    K.roomDiscard = el('button', { type: 'button', class: 'btn btn-small btn-ghost', onclick: askDiscardRoom });
    K.roomSave = el('button', { type: 'button', class: 'btn btn-small btn-primary', onclick: () => saveRoom() });
    K.roomErr = el('p', { class: 'form-error', role: 'alert', hidden: true });
    R.secCam = el('section', { class: 'inp-sec inp-cam', 'data-sec': 'camera' },
      el('div', { class: 'cam-head' }, K.intro, K.privacy), K.notOn, K.err,
      el('div', { class: 'cam-grid' },
        el('div', { class: 'cam-left' }, K.stage, K.insecure,
          el('div', { class: 'cam-ctl' }, K.camFields, el('div', { class: 'cam-btns' }, K.onBtn, K.simBtn)), K.simBox, K.simHint, K.fakeNote,
          K.status, K.send, K.slow, K.hiddenNote),
        el('section', { class: 'cam-right', 'aria-labelledby': 'camValTitle' }, K.valTitle, K.valNone, K.idle, K.cards.map((c) => c.box),
          el('div', { class: 'cam-bound-box' }, K.boundTitle, K.boundHint, K.boundList, K.boundNone))),
      el('div', { class: 'cam-grid cam-lower' },
        el('section', { class: 'cam-tg', 'aria-labelledby': 'camTgTitle' }, K.tgTitle, K.tgIntro,
          el('div', { class: 'cam-tg-new' }, el('div', { class: 'inp-net-field cam-tg-field' }, K.tgNameLabel, K.tgName), K.tgTeach), K.tgNameErr, K.teach, K.tgErr, K.tgList, K.tgNone),
        el('section', { class: 'cam-room', 'aria-labelledby': 'camRoomTitle' }, K.roomTitle, K.roomIntro,
          el('label', { class: 'inp-check cam-room-auto' }, K.roomAuto, K.roomAutoText), K.roomAutoHint, K.roomGrid, K.roomBounds, K.roomErr,
          el('div', { class: 'map-save' }, K.roomState, K.roomDiscard, K.roomSave))));
    // the simulated hand: the pointer (and the keyboard) over the stage
    const at = (e) => { const b = K.stage.getBoundingClientRect(); I.cam.sim.x = clamp((e.clientX - b.left) / b.width, 0, 1); I.cam.sim.y = clamp((e.clientY - b.top) / b.height, 0, 1); };
    const simming = () => camOn() && I.cam.source === 'sim';
    K.stage.addEventListener('pointermove', (e) => { if (simming()) at(e); });
    K.stage.addEventListener('pointerdown', (e) => {
      if (!simming() || e.button !== 0) return;
      e.preventDefault(); at(e); I.cam.sim.down = true; K.stage.focus({ preventScroll: true });
      try { K.stage.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
    });
    const up = () => { I.cam.sim.down = false; };
    K.stage.addEventListener('pointerup', up); K.stage.addEventListener('pointercancel', up); K.stage.addEventListener('lostpointercapture', up);
    K.stage.addEventListener('wheel', (e) => {
      if (!simming()) return;
      e.preventDefault();
      const d = Math.sign(e.deltaY || e.deltaX);
      if (e.shiftKey) I.cam.sim.roll = clamp(I.cam.sim.roll - d * 6, -150, 150);
      else I.cam.sim.size = clamp(I.cam.sim.size * (d > 0 ? 0.92 : 1.08), 0.06, 0.45);
    }, { passive: false });
    K.stage.addEventListener('keydown', (e) => {
      if (!simming() || e.ctrlKey || e.altKey || e.metaKey) return;
      const s = I.cam.sim, step = e.shiftKey ? 0.1 : 0.03;
      const mv = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (mv) { e.preventDefault(); s.x = clamp(s.x + mv[0], 0, 1); s.y = clamp(s.y + mv[1], 0, 1); }
      else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); s.down = true; }
    });
    K.stage.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') I.cam.sim.down = false; });
    K.stage.addEventListener('blur', up);
    // "the camera is on" while another part of Inputs shows
    R.camAway = el('div', { class: 'live-notice inp-night cam-away', role: 'status', hidden: true },
      el('span', { class: 'inp-night-text' }), el('button', { type: 'button', class: 'btn btn-small inp-night-btn', onclick: () => camStop() }));
    // the fake camera or the simulated hand running while Inputs isn't shown: a Stop row in the dock, under Calm and
    // Turn off (the sidebar's foot on a desktop, the bar above the tabs on a phone), so it covers nothing on any page
    // (the button: "Stop" beside the text; in a short window only the button shows, then with the whole name)
    R.camPill = el('div', { class: 'cam-pill', role: 'status', hidden: true },
      el('span', { class: 'cam-pill-text' }), el('button', { type: 'button', class: 'btn btn-small', onclick: () => camStop() },
        el('span', { class: 'cam-pill-short' }), el('span', { class: 'cam-pill-long' })));
    (document.querySelector('.sidebar .dock') || document.body).append(R.camPill);
    // its height (a long project name wraps) -> --cam-pill-h, which the page's bottom padding is made from on a phone
    const measure = () => { if (!R.camPill.hidden) document.documentElement.style.setProperty('--cam-pill-h', R.camPill.offsetHeight + 'px'); };
    if ('ResizeObserver' in window) new ResizeObserver(measure).observe(R.camPill);
    R.camPill.measure = measure;
  }
  function renderCam(rebuildList) {
    const K = R.cam;
    if (!K) return;
    const C = I.cam, J = C.hj;
    K.intro.textContent = T('intro_cam');
    K.privacy.lastChild.textContent = T('privacy');
    const fakeP = !!fakeScenario, blocked = !fakeP && !camAllowed();
    K.insecure.hidden = !blocked; K.insecure.textContent = blocked ? T('e_insecure') : '';
    K.onBtn.disabled = blocked;
    K.stageHint.textContent = T('stage_off');
    const other = !host.remote() && !isOn();
    K.notOn.hidden = !other;
    if (other) K.notOn.textContent = T('not_on_cam', { open: nameOf(openId()), on: nameOf(onLights()) });
    K.pickLabel.textContent = T('cam_pick'); K.resLabel.textContent = T('cam_res');
    const on = camOn(), src = on ? C.source : null;
    const fake = !!fakeScenario;
    K.camFields.hidden = fake || blocked;
    K.onBtn.textContent = fake ? T(src === 'fake' ? 'fake_off' : 'fake_on') : T(src === 'camera' ? 'cam_off' : 'cam_on');
    K.onBtn.classList.toggle('btn-primary', src !== (fake ? 'fake' : 'camera'));
    K.simBtn.textContent = T(src === 'sim' ? 'sim_off' : 'sim_on');
    K.simBtn.setAttribute('aria-pressed', String(src === 'sim'));
    K.simBox.hidden = src !== 'sim'; K.simHint.hidden = src !== 'sim';
    K.simHint.textContent = T('sim_hint');
    K.simPoseLabel.textContent = T('sim_pose'); K.simHandLabel.textContent = T('sim_hand');
    const poses = ['open', 'rest', 'pinch', 'fist'].concat(H() ? H().GESTURES.filter((g) => g !== 'open_palm' && g !== 'closed_fist') : []);
    const poseSig = host.lang() + poses.join();
    if (K.simPose.dataset.sig !== poseSig) {
      K.simPose.dataset.sig = poseSig;
      const name = (p) => ({ open: T('g_open_palm'), fist: T('g_closed_fist'), rest: T('pose_rest'), pinch: T('v_pinch') })[p] || T('g_' + p);
      K.simPose.replaceChildren(...poses.map((p) => el('option', { value: p, selected: p === C.sim.pose, text: name(p) })));
      K.simHand.replaceChildren(el('option', { value: 'right', selected: C.sim.hand === 'right', text: T('hand_right') }), el('option', { value: 'left', selected: C.sim.hand === 'left', text: T('hand_left') }));
    }
    K.fakeNote.textContent = T('fake_note', { s: fakeScenario || '' });
    K.hiddenNote.textContent = T('hidden_note');
    K.stage.classList.toggle('is-camera', src === 'camera');
    K.stage.classList.toggle('is-sim', src === 'sim');
    K.stage.tabIndex = src === 'sim' ? 0 : -1;
    K.canvas.setAttribute('aria-label', T(src === 'sim' ? 'preview_sim' : 'preview'));
    const w = C.stats.w || 640, h = C.stats.h || 480;
    K.stage.style.aspectRatio = src === 'camera' ? w + ' / ' + h : '4 / 3';
    K.valTitle.textContent = T('values');
    K.idleTitle.textContent = T('g_builtin');
    const idleSig = host.lang();
    if (K.idleList.dataset.sig !== idleSig) { K.idleList.dataset.sig = idleSig; K.idleList.replaceChildren(...(H() ? H().GESTURES : []).map((g) => el('li', { text: T('g_' + g) }))); }
    K.boundTitle.textContent = T('bg_title'); K.boundHint.textContent = T('bg_hint'); K.boundNone.textContent = T('bg_none');
    for (const c of K.cards) { for (const k of HVALS) c.labels[k].textContent = T('v_' + k); c.gLabel.textContent = T('v_gesture') + ':'; }
    renderCamPick();
    paintCamStatus();
    paintValues();
    paintBound();
    if (C.st.state !== 'on') paintPreview();
    // trained gestures
    K.tgTitle.textContent = T('tg_title'); K.tgIntro.textContent = T('tg_intro');
    K.tgNameLabel.textContent = T('tg_name');
    K.tgTeach.textContent = T('tg_teach');
    const full = J.saved.gestures.length >= 12, notReady = !J.loaded || !!J.err || J.busy || J.old;
    K.tgTeach.disabled = notReady || J.saving || !!C.teach;
    K.tgTeach.setAttribute('aria-disabled', full ? 'true' : 'false');
    K.tgTeach.title = notReady ? T('tg_wait') : full ? T('tg_max') : !on ? T('tg_need_cam') : '';
    K.tgNameErr.hidden = !C.nameErr; K.tgNameErr.textContent = C.nameErr || '';
    K.tgName.setAttribute('aria-invalid', C.nameErr ? 'true' : 'false');
    K.tgErr.hidden = !(J.err || J.saveErr); K.tgErr.textContent = J.err ? T('tg_load_err', { msg: J.err }) : J.saveErr || '';
    K.tgNone.hidden = !J.loaded || J.saved.gestures.length > 0; K.tgNone.textContent = T('tg_none');
    const sig = host.lang() + JSON.stringify(J.saved.gestures.map((g) => [g.id, g.name, g.samples.length])) + JSON.stringify(J.warn) + J.saving + J.busy + J.loaded + !!J.err + !!C.teach + (rebuildList ? Math.random() : '');
    if (K.tgList.dataset.sig !== sig) {
      K.tgList.dataset.sig = sig;
      K.tgList.replaceChildren(...J.saved.gestures.map((g) => tgRow(g)));
    }
    paintTeach();
    paintLiveGestures();
    renderRoom(false);
  }
  function tgRow(g) {
    const J = I.cam.hj, busy = J.saving || !!I.cam.teach || !J.loaded || J.busy || !!J.err;
    const warn = I.cam.hj.warn.filter((w) => w.id === g.id).map((w) => {
      const o = I.cam.hj.saved.gestures.find((x) => x.id === w.other);
      return T('tg_close', { other: o ? o.name : w.other, p: Math.round(w.share * 100) });
    });
    const name = el('input', { type: 'text', class: 'inp-name', maxlength: '40', autocomplete: 'off', value: g.name, 'aria-label': T('tg_rename_of', { name: g.name }) });
    name.addEventListener('change', () => renameGesture(g, name.value));
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); name.blur(); } });
    const btn = (key, of, fn, cls) => el('button', { type: 'button', class: cls || 'link-btn', 'aria-disabled': busy ? 'true' : 'false', 'aria-label': T(of, { name: g.name }),
      onclick: () => { if (!busy) fn(); } }, T(key));
    return el('li', { class: 'cam-tg-row', 'data-id': g.id },
      el('div', { class: 'cam-tg-main' }, name, el('span', { class: 'cam-tg-n' }, T('tg_samples', { n: g.samples.length })), el('span', { class: 'cam-tg-live' }, T('tg_live'))),
      el('div', { class: 'cam-tg-btns' }, btn('tg_add', 'tg_add_of', () => teachStart('add', g)), btn('tg_retrain', 'tg_retrain_of', () => teachStart('retrain', g)),
        btn('tg_delete', 'tg_delete_of', () => deleteGesture(g), 'link-btn cam-tg-del')),
      warn.map((w) => el('p', { class: 'inp-warn', text: w })));
  }
  function paintTeach() {
    const K = R.cam, X = I.cam.teach;
    if (!K) return;
    K.teach.hidden = !X;
    if (!X) return;
    const t = performance.now();
    const txt = X.phase === 'ready' ? T('tg_get_ready', { name: X.name, n: Math.max(1, Math.ceil((X.until - t) / 1000)) })
      : T('tg_recording', { name: X.name, n: X.samples.length });
    const span = K.teach.firstChild;
    if (span.textContent !== txt) span.textContent = txt;
    K.teach.classList.toggle('is-rec', X.phase === 'rec');
    K.teach.children[1].firstChild.style.width = X.phase === 'rec' ? Math.min(100, X.samples.length / 30 * 100) + '%' : '0%';
    K.teach.lastChild.textContent = T('tg_cancel');
  }
  function renderCamPick() {
    const K = R.cam;
    if (!K) return;
    const C = I.cam;
    const sig = host.lang() + JSON.stringify(C.devices) + C.deviceId;
    if (K.pick.dataset.sig !== sig) {
      K.pick.dataset.sig = sig;
      K.pick.replaceChildren(el('option', { value: '', selected: !C.deviceId, text: T('cam_default') }),
        ...C.devices.filter((d) => d.id).map((d) => el('option', { value: d.id, selected: d.id === C.deviceId, text: d.label })));
    }
    K.res.value = String(C.res);
  }
  function paintCamStatus() {
    const K = R.cam;
    if (!K) return;
    const C = I.cam, st = C.st, s = C.stats || {};
    let txt = T('st_off'), err = '';
    if (st.state === 'loading') txt = T('st_loading');
    else if (st.state === 'on') {
      txt = st.source === 'fake' ? T('st_fake', { s: fakeScenario, fps: s.fps || '…' }) : st.source === 'sim' ? T('st_sim', { fps: s.fps || '…' })
        : T('st_cam', { fps: s.fps || '…', w: s.w || '?', h: s.h || '?', ms: Math.round(s.ms || 0), dev: T(st.delegate === 'CPU' ? 'st_cpu' : 'st_gpu') });
    } else if (st.state === 'error') {
      const n = st.errName;
      err = n === 'insecure' ? T('e_insecure') : n === 'NotAllowedError' || n === 'SecurityError' ? T('e_denied') : n === 'NotFoundError' || n === 'OverconstrainedError' ? T('e_notfound')
        : n === 'NotReadableError' || n === 'AbortError' ? T('e_busy') : n === 'TypeError' && /import|module|fetch/i.test(st.err || '') ? T('e_model', { msg: st.err }) : T('e_other', { msg: st.err || n });
      txt = T('st_off');
    } else if (st.reason === 'taken') txt = takenText(st);
    else if (st.reason === 'lost') txt = T('r_lost');
    else if (st.reason === 'hidden') txt = T('r_hidden');
    else if (st.reason === 'project') txt = T('r_project');
    else if (st.reason === 'closed') txt = T('r_closed');
    if (K.status.textContent !== txt) K.status.textContent = txt;
    K.status.classList.toggle('is-on', st.state === 'on');
    K.err.hidden = !err; if (K.err.textContent !== err) K.err.textContent = err;
    let send = '';
    if (st.state === 'on') {
      if (st.err && st.errName === 'server') send = T('srv_err', { msg: st.err });
      else if (st.socket === 'open') send = T('st_send', { n: s.sent || 0, project: nameOf(I.pid) });
      else if (st.socket === 'connecting' && !C.sockFailed) send = T('st_send_wait');
      else send = T('sock_retry');
      if (st.socket === 'closed') C.sockFailed = true; else if (st.socket === 'open') C.sockFailed = false;
    }
    if (K.send.textContent !== send) K.send.textContent = send;
    K.send.hidden = !send;
    const slow = st.state === 'on' && st.source === 'camera' && (s.ms || 0) > 50;
    K.slow.hidden = !slow;
    if (slow) K.slow.textContent = T('slow', { ms: Math.round(s.ms) });
  }
  function renderRoom(fill) {
    const K = R.cam;
    if (!K) return;
    const Rm = I.cam.room, J = I.cam.hj;
    K.roomTitle.textContent = T('room_title'); K.roomIntro.textContent = T('room_intro');
    K.roomAuto.checked = Rm.auto;
    K.roomAutoText.textContent = T('room_auto'); K.roomAutoHint.textContent = T('room_auto_hint');
    K.roomGrid.hidden = Rm.auto;
    for (const k of ROOM_KEYS) {
      const f = K.roomFields[k];
      f.label.textContent = T('room_' + k);
      if ((fill || document.activeElement !== f.inp) && f.inp.value !== Rm.t[k]) f.inp.value = Rm.t[k];
      f.inp.setAttribute('aria-invalid', Rm.bad[k] ? 'true' : 'false');
      f.err.hidden = !Rm.bad[k]; f.err.textContent = Rm.bad[k] || '';
    }
    const b = layoutBounds();
    K.roomBounds.hidden = !b;
    if (b) { K.roomBounds.firstChild.textContent = T('room_bounds', { a: fmtNum(b[0]), b: fmtNum(b[2]), c: fmtNum(b[1]), d: fmtNum(b[3]) }); K.roomBounds.lastChild.textContent = T('room_fill'); K.roomBounds.lastChild.hidden = Rm.auto; }
    K.roomState.textContent = J.saving ? T('saving') : Rm.dirty ? T('unsaved') : T('saved');
    K.roomState.classList.toggle('is-dirty', Rm.dirty);
    K.roomSave.textContent = T('room_save'); K.roomDiscard.textContent = T('discard');
    const invalid = Object.keys(Rm.bad).length > 0, can = Rm.dirty && !J.saving && !invalid;
    K.roomSave.setAttribute('aria-disabled', can ? 'false' : 'true');
    K.roomSave.title = can ? '' : J.saving ? T('saving') : invalid ? T('fix_first') : T('nothing_save');
    K.roomDiscard.setAttribute('aria-disabled', Rm.dirty && !J.saving ? 'false' : 'true');
    K.roomErr.hidden = !Rm.saveErr; K.roomErr.textContent = Rm.saveErr ? T('save_err', { msg: Rm.saveErr }) : '';
    K.roomState.closest('.map-save').hidden = !J.loaded;
  }
  function camProjectChanged() {                   // (openChanged: another project is open)
    const C = I.cam;
    if (C.teach) teachEnd(null);
    C.resume = null;                                // the camera, simulated hand or fake camera never follows into
    if (camOn()) camStop('project');                // another project (the office, say): it stops
    C.hj.seq++;
    Object.assign(C.hj, { loaded: false, busy: false, err: null, old: false, saved: { gestures: [], room: null }, saving: false, saveErr: null, warn: [], stale: false, overlap: {} });
    C.room.dirty = false; C.room.bad = {}; C.room.saveErr = null;
    if (C.tracker) C.tracker.setGestures([]);
    C.bstate = {}; C.seenWith = {}; analyseSig = ''; analyseJob++;
    I.handOpen = {}; handLearnStop();
    renderPill();
  }
  function renderCamAway() {
    if (!R.camAway) return;
    const show = I.visible && I.sub !== 'camera' && camOn();
    R.camAway.hidden = !show;
    if (!show) return;
    const src = I.cam.source;
    R.camAway.firstChild.textContent = T(src === 'sim' ? 'cam_away_sim' : src === 'fake' ? 'cam_away_fake' : 'cam_away');
    R.camAway.lastChild.textContent = T(src === 'camera' ? 'cam_away_off' : 'cam_away_stop');
  }
  function renderPill() {
    if (!R.camPill) return;
    const show = !I.visible && synthetic();
    R.camPill.hidden = !show;
    document.documentElement.classList.toggle('cam-pill-on', show);   // (the page's padding makes room for it)
    if (!show) return;
    R.camPill.firstChild.textContent = T(I.cam.source === 'sim' ? 'pill_sim' : 'pill_fake', { project: nameOf(I.pid) });
    const long = T(I.cam.source === 'sim' ? 'sim_off' : 'fake_off');
    R.camPill.lastChild.firstChild.textContent = T('pill_stop');
    R.camPill.lastChild.lastChild.textContent = long;
    R.camPill.lastChild.setAttribute('aria-label', long);
    if (R.camPill.measure) R.camPill.measure();
  }

  // ---------------------------------------------------------------- the hand source in Controls (a typed binding, and Learn from the hand)
  // (thumb up as the default gesture: an open palm and a fist also happen by accident)
  const HAND_DEFAULT = (c) => ({ what: c.kind === 'button' ? 'gesture' : 'pinch', gesture: 'thumb_up', hand: 'any', lo: '0', hi: '100', hold: '0.4', cool: '1', err: '', errs: {} });
  function handText(b, inSentence) {
    const what = HW.includes(b.what) ? T('hw_' + b.what) : String(b.what || '?');
    const g = b.what === 'gesture' ? ' ' + gestureLabel(b.gesture) : '';
    const hand = T('hh_' + (['left', 'right'].includes(b.hand) ? b.hand : 'any'));
    const lo = fin(b.lo) ? b.lo : 0, hi = fin(b.hi) ? b.hi : 1;
    const range = HVALS.includes(b.what) && (lo !== 0 || hi !== 1) ? ' · ' + Math.round(lo * 100) + '–' + Math.round(hi * 100) + ' %' : '';
    const s = T('bind_hand', { what, g, hand, range });
    return inSentence ? s.charAt(0).toLowerCase() + s.slice(1) : s;
  }
  function toggleHandForm(c) {
    if (I.handOpen[c.id]) { delete I.handOpen[c.id]; if (I.handLearn && I.handLearn.cid === c.id) handLearnStop(); }
    else {
      const b = isObj(c.bind) && c.bind.source === 'hand' ? c.bind : null;
      const F = I.handOpen[c.id] = HAND_DEFAULT(c);
      if (b) {
        if (HW.includes(b.what)) F.what = b.what;
        if (typeof b.gesture === 'string' && b.gesture) F.gesture = b.gesture;
        if (['left', 'right', 'any'].includes(b.hand)) F.hand = b.hand;
        if (fin(b.lo)) F.lo = String(Math.round(b.lo * 100));
        if (fin(b.hi)) F.hi = String(Math.round(b.hi * 100));
        if (fin(b.hold)) F.hold = String(b.hold);
        if (fin(b.cooldown)) F.cool = String(b.cooldown);
      }
    }
    renderControls();
    const f = R.ctlList.querySelector('[data-fid="' + CSS.escape((I.handOpen[c.id] ? 'hw:' : 'hb:') + c.id) + '"]');
    if (f) f.focus();
  }
  function handGestures() {                          // [value, label]: the built-in gestures, then the trained ones
    const builtin = (H() ? H().GESTURES : []).map((g) => [g, T('g_' + g)]);
    return builtin.concat(I.cam.hj.saved.gestures.map((g) => ['g:' + g.id, T('q', { n: g.name })]));
  }
  function handForm(c, nm) {
    const F = I.handOpen[c.id], id = c.id;
    const L = I.handLearn && I.handLearn.cid === id ? I.handLearn : null;
    const keys = (e) => { if (e.key === 'Enter') { e.preventDefault(); applyHand(c); } else if (e.key === 'Escape') { e.preventDefault(); toggleHandForm(c); } };
    const field = (key, input) => el('label', { class: 'inp-bind-field' }, el('span', { class: 'inp-net-label', text: T(key) }), input);
    const what = el('select', { class: 'inp-act', 'data-fid': 'hw:' + id, 'aria-label': T('hf_what_of', { name: nm }),
      onchange: (e) => { F.what = e.target.value; F.err = ''; renderControls(); } },
    HW.map((w) => el('option', { value: w, selected: w === F.what, text: T('hw_' + w).charAt(0).toUpperCase() + T('hw_' + w).slice(1) })));
    const gl = handGestures();
    const gest = F.what === 'gesture' ? el('select', { class: 'inp-act', 'data-fid': 'hg:' + id, 'aria-label': T('hf_gesture_of', { name: nm }), onchange: (e) => { F.gesture = e.target.value; } },
      gl.map(([v, t]) => el('option', { value: v, selected: v === F.gesture, text: t })),
      gl.some(([v]) => v === F.gesture) ? null : el('option', { value: F.gesture, selected: true, text: gestureLabel(F.gesture) })) : null;
    if (gest) gest.addEventListener('change', () => renderControls());
    // a trained gesture that also matches the chosen built-in pose (in the fake hand's shape, or seen on this camera)
    const J = I.cam.hj, over = F.what === 'gesture' && !String(F.gesture).startsWith('g:')
      ? [...new Set([...(J.overlap[F.gesture] || []), ...(I.cam.seenWith[F.gesture] || [])])].filter((g) => J.saved.gestures.some((x) => 'g:' + x.id === g)) : [];
    const note = over.length ? T('hf_note_trained', { name: over.map(gestureLabel).join(', '), g: gestureLabel(F.gesture) }) : '';
    const hand = el('select', { class: 'inp-act', 'data-fid': 'hh:' + id, 'aria-label': T('hf_hand_of', { name: nm }), onchange: (e) => { F.hand = e.target.value; } },
      ['any', 'left', 'right'].map((h) => el('option', { value: h, selected: h === F.hand, text: T('hh_' + h).charAt(0).toUpperCase() + T('hh_' + h).slice(1) })));
    const num = (k, labelKey, of, max) => el('input', { type: 'text', class: 'inp-num', 'data-fid': 'h' + k + ':' + id, value: F[k], inputmode: 'decimal', maxlength: String(max), autocomplete: 'off',
      'aria-label': T(of, { name: nm }), 'aria-invalid': F.errs && F.errs[k] ? 'true' : 'false', 'aria-describedby': 'inpErrH-' + id, oninput: (e) => { F[k] = e.target.value; }, onkeydown: keys });
    const value = HVALS.includes(F.what);
    return el('div', { class: 'inp-bind-form inp-hand-form' },
      field('hf_what', what), gest ? field('hf_gesture', gest) : null, field('hf_hand', hand),
      value ? [field('hf_lo', num('lo', 'hf_lo', 'hf_lo_of', 3)), field('hf_hi', num('hi', 'hf_hi', 'hf_hi_of', 3))]
        : [field('hf_hold', num('hold', 'hf_hold', 'hf_hold_of', 4)), field('hf_cool', num('cool', 'hf_cool', 'hf_cool_of', 4))],
      el('button', { type: 'button', class: 'btn btn-small', 'data-fid': 'hset:' + id, onclick: () => applyHand(c) }, T('bind_set')),
      el('button', { type: 'button', class: 'btn btn-small' + (L ? ' btn-primary' : ''), 'data-fid': 'hl:' + id, onclick: () => (L ? handLearnStop() : handLearnStart(c)) }, T(L ? 'hf_learn_stop' : 'hf_learn')),
      el('button', { type: 'button', class: 'link-btn inp-unbind', 'data-fid': 'hx:' + id, onclick: () => toggleHandForm(c) }, T('bind_close')),
      L ? el('p', { class: 'inp-listening', role: 'status', 'data-hand-learn': id, text: L.msg || T(L.kind === 'button' ? 'hf_listen_btn' : 'hf_listen_fader') }) : null,
      el('p', { class: 'form-error inp-err inp-bind-err', id: 'inpErrH-' + id, hidden: !F.err, text: F.err || '' }),
      note ? el('p', { class: 'hint inp-bind-hint', text: note }) : null,
      el('p', { class: 'hint inp-bind-hint', text: (value ? T('hf_range_hint') : T('hf_btn_hint') + (F.what === 'gesture' ? ' ' + T('hf_accident') : '')) + ' ' + T('bind_hint') }));
  }
  // -> {b} or {errs: {field: message}} (a message per field)
  function handBindOf(F) {
    const b = { source: 'hand', what: F.what, hand: F.hand }, errs = {};
    if (F.what === 'gesture') { if (!F.gesture) return { errs: { gesture: T('hf_pick_gesture') } }; b.gesture = F.gesture; }
    if (HVALS.includes(F.what)) {
      const lo = parseNum(F.lo), hi = parseNum(F.hi);
      if (!(lo >= 0 && lo <= 100)) errs.lo = T('hf_bad_pct', { f: T('hf_lo') });
      if (!(hi >= 0 && hi <= 100)) errs.hi = T('hf_bad_pct', { f: T('hf_hi') });
      if (!errs.lo && !errs.hi && Math.round(lo) === Math.round(hi)) errs.hi = T('hf_same');
      b.lo = Math.round(lo) / 100; b.hi = Math.round(hi) / 100;
    } else {
      const hold = parseNum(F.hold), cool = parseNum(F.cool);
      if (!(hold >= 0 && hold <= 10)) errs.hold = T('hf_bad_hold', { f: T('hf_hold') });
      if (!(cool >= 0 && cool <= 30)) errs.cool = T('hf_bad_cool', { f: T('hf_cool') });
      b.hold = Math.round(hold * 100) / 100; b.cooldown = Math.round(cool * 100) / 100;
    }
    return Object.keys(errs).length ? { errs } : { b };
  }
  function applyHand(c) {
    const F = I.handOpen[c.id];
    if (!F) return;
    const r = handBindOf(F);
    F.errs = r.errs || {};
    F.err = Object.values(F.errs).join(' ');
    if (r.errs) {
      renderControls();
      const first = Object.keys(r.errs)[0];
      const f = R.ctlList.querySelector('[data-fid="' + CSS.escape((first === 'gesture' ? 'hg:' : first === 'lo' || first === 'hi' || first === 'hold' || first === 'cool' ? 'h' + first + ':' : 'hw:') + c.id) + '"]')
        || R.ctlList.querySelector('[data-fid="' + CSS.escape('hw:' + c.id) + '"]');
      if (f) f.focus();
      return;
    }
    delete I.handOpen[c.id];
    if (I.handLearn && I.handLearn.cid === c.id) handLearnStop();
    c.bind = r.b;
    ctlChanged();                                   // a draft change: saved with Save controls
    const f = R.ctlList.querySelector('[data-fid="hb:' + CSS.escape(c.id) + '"]');
    if (f) f.focus();
    return r.b;
  }
  // Learn from the hand: this browser's own tracking when it runs, else the project's camera on another device
  // (GET /api/hands?project=). Only the hand chosen in the form counts (any: every hand for a button; for a fader the
  // first hand seen, followed until it leaves).
  // A button: the first 0.5 s after a hand appears are skipped (it is still coming into the picture). A gesture held
  // 0.6 s, or a pinch held 0.4 s (a click), is a candidate; the candidate held longest is taken once one has been held
  // 1.5 s, or 1 s after a candidate was let go with no gesture held since (while one is held, it waits for it), or
  // when the hand leaves, or at the end of the 15 s.
  // A fader: recording starts when the hand starts to move. The value whose middle 80 % of readings (10th to 90th
  // percentile) spans at least a quarter of its range (roll: 30°, a sixth), and 1.4 times more than any other value's, is the candidate;
  // the range keeps widening while the hand moves, and is taken once the hand holds still for 0.5 s or leaves the
  // picture (or at the end of the 15 s): from the 5th to the 95th percentile of its readings, rounded to 5 %.
  const LEARN_SETTLE = 500, LEARN_TAKE = 1500, LEARN_STILL = 500, LEARN_AFTER = 1000;
  const learnNeed = (k) => (k === 'click' ? 400 : 600);
  const learnSpan = (k) => (k === 'angle' ? 1 / 6 : 0.25);   // (roll: 30°, a quarter of everything else)
  function handLearnStart(c) {
    handLearnStop();
    const L = I.handLearn = { cid: c.id, kind: c.kind, until: Date.now() + 15000, local: camOn(), seenAt: 0, held: {}, best: {},
      follow: null, hist: [], rec: null, cand: null, msg: '' };
    if (!L.local) handLearnPoll(L);
    L.timer = setInterval(() => {
      if (I.handLearn !== L || Date.now() <= L.until) return;
      if (!handLearnFinish(L)) { handLearnStop(); host.toast(T(L.kind === 'button' ? 'hf_timeout_btn' : 'hf_timeout_fader'), true); }
    }, 250);
    renderControls();
  }
  async function handLearnPoll(L) {
    while (I.handLearn === L) {
      try {
        const d = await req('GET', '/api/hands?project=' + encodeURIComponent(I.pid));
        if (I.handLearn !== L) return;
        if (!d || !d.on) learnMsg(L, T('hf_no_src'));
        else handLearnFeed((Array.isArray(d.hands) ? d.hands : []).filter((h) => isObj(h) && (!fin(h.present) || h.present > 0.5))
          .sort((a, b) => (fin(a.slot) ? a.slot : 0) - (fin(b.slot) ? b.slot : 0)));
      } catch (e) { /* tried again */ }
      await new Promise((ok) => setTimeout(ok, 100));
    }
  }
  function learnMsg(L, msg) {
    if (L.msg === msg) return;
    L.msg = msg;
    paintHandLearn(L);
  }
  function paintHandLearn(L) {
    const p = R.ctlList && R.ctlList.querySelector('[data-hand-learn="' + CSS.escape(L.cid) + '"]');
    if (p) p.textContent = L.msg || T(L.kind === 'button' ? 'hf_listen_btn' : 'hf_listen_fader');
  }
  function handLearnStop() {
    const L = I.handLearn;
    if (!L) return;
    clearInterval(L.timer);
    I.handLearn = null;
    renderControls();
  }
  function handLearnFeed(hands) {
    const L = I.handLearn;
    if (!L) return;
    const F = I.handOpen[L.cid];
    const want = F && (F.hand === 'left' || F.hand === 'right') ? F.hand : null;
    let mine = hands.filter((h) => !want || h.hand === want);
    const t = Date.now();
    if (L.kind !== 'button' && L.follow && !mine.some((h) => h.hand === L.follow)) {
      if (L.cand) { handLearnFinish(L); return; }                // the hand left: what it did counts
      L.follow = null; L.hist = []; L.rec = null; L.small = null;
    }
    if (!mine.length) {
      L.seenAt = 0; L.held = {};
      if (L.kind === 'button' && handLearnFinish(L)) return;
      learnMsg(L, T('hf_no_hand'));
      return;
    }
    if (!L.seenAt) L.seenAt = t;
    if (L.kind === 'button') {
      if (t - L.seenAt < LEARN_SETTLE) { learnMsg(L, T('hf_settle')); return; }
      const now = {};
      for (const h of mine) {
        if (h.gesture && h.gesture !== 'none') now['g|' + h.gesture] = true;
        if (h.pinch > 0.8) now.click = true;
      }
      for (const k of Object.keys(L.held)) if (!now[k]) {        // it ended: once it counted, wait LEARN_AFTER more
        if (t - L.held[k] >= learnNeed(k)) L.endAt = t;          // (a gesture held while the hand came up is not
        delete L.held[k];                                        //  taken before the one that follows it)
      }
      for (const k of Object.keys(now)) if (!L.held[k]) L.held[k] = t;
      for (const [k, s0] of Object.entries(L.held)) L.best[k] = Math.max(L.best[k] || 0, t - s0);
      const top = Object.keys(L.held).sort((a, b) => L.held[a] - L.held[b])[0];      // held longest right now
      if (top && t - L.held[top] >= LEARN_TAKE) { handLearnFinish(L); return; }
      const name = (k) => (k === 'click' ? T('bg_click') : gestureLabel(k.slice(2)));
      const sec = (ms) => fmtNum(Math.floor(ms / 100) / 10);            // (down: 0.55 s is not yet the 0.6 s it needs)
      if (top) {
        const len = t - L.held[top];
        const other = Math.max(0, ...Object.keys(L.best).filter((k) => k !== top).map((k) => L.best[k]));
        const need = Math.max(learnNeed(top), other);             // (to be taken it must count, and beat the longest)
        learnMsg(L, T(len >= need ? 'hf_seen_ok' : 'hf_seen_wait', { g: name(top), s: sec(len), n: fmtNum(Math.ceil(need / 100) / 10), take: sec(LEARN_TAKE) }));
        return;
      }
      if (L.endAt) {
        if (t - L.endAt >= LEARN_AFTER) { handLearnFinish(L); return; }
        const lead = Object.keys(L.best).filter((k) => L.best[k] >= learnNeed(k)).sort((a, b) => L.best[b] - L.best[a])[0];
        learnMsg(L, lead ? T('hf_seen_after', { g: name(lead), s: sec(L.best[lead]) }) : '');
        return;
      }
      learnMsg(L, '');
      return;
    }
    // a fader: one hand
    const h = (L.follow && mine.find((x) => x.hand === L.follow)) || mine[0];
    L.follow = h.hand;
    const v = {};
    for (const k of HVALS) { const x = fin(h[k]) ? h[k] : 0; v[k] = k === 'angle' ? (x + 1) / 2 : x; }
    L.hist.push({ t, v });
    while (L.hist.length > 1 && t - L.hist[0].t > LEARN_STILL) L.hist.shift();
    const win = (k) => { let a = Infinity, b = -Infinity; for (const e of L.hist) { a = Math.min(a, e.v[k]); b = Math.max(b, e.v[k]); } return b - a; };
    const moving = HVALS.some((k) => win(k) > 0.05);
    const still = L.hist.length > 2 && t - L.hist[0].t >= LEARN_STILL * 0.9 && HVALS.every((k) => win(k) < 0.03);
    if (!L.rec) {
      if (!moving) { learnMsg(L, ''); return; }
      L.rec = L.hist.map((e) => e.v);                            // it moves: recorded from the last 0.5 s on
    } else L.rec.push(v);
    const pct = (a, q) => a[Math.min(a.length - 1, Math.max(0, Math.round(q * (a.length - 1))))];
    const spans = HVALS.map((k) => { const a = L.rec.map((e) => e[k]).sort((x, y) => x - y); return [k, pct(a, 0.9) - pct(a, 0.1), a]; })
      .sort((a, b) => b[1] - a[1]);
    const a = spans[0][2], r5 = (x) => Math.round(x * 20) * 5;
    const top = { what: spans[0][0], lo: r5(pct(a, 0.05)), hi: r5(pct(a, 0.95)) };
    if (spans[0][1] >= learnSpan(spans[0][0]) && spans[0][1] >= spans[1][1] * 1.4) L.cand = top;
    if (spans[0][1] >= 0.08) L.small = top;                      // (moved, but not far enough yet: said until it is)
    if (L.cand && still) { handLearnFinish(L); return; }
    learnMsg(L, L.cand ? T('hf_seen_fader', { what: T('hw_' + L.cand.what), lo: L.cand.lo, hi: L.cand.hi })
      : L.small ? T('hf_seen_small', { what: T('hw_' + L.small.what), lo: L.small.lo, hi: L.small.hi }) : '');
  }
  // binds what Learn heard (into the draft, with the form's hand choice kept) -> true, or false when nothing qualified
  function handLearnFinish(L) {
    let found = null;
    if (L.kind === 'button') {
      const ok = Object.keys(L.best).filter((k) => L.best[k] >= learnNeed(k)).sort((a, b) => L.best[b] - L.best[a]);
      if (ok[0]) found = ok[0] === 'click' ? { what: 'click' } : { what: 'gesture', gesture: ok[0].slice(2) };
    } else if (L.cand && L.cand.lo !== L.cand.hi) found = L.cand;
    if (!found) return false;
    const c = I.ctl.list.find((x) => x.id === L.cid);
    const F = I.handOpen[L.cid];
    handLearnStop();
    if (!c || !F) return true;
    F.what = found.what;
    if (found.gesture) F.gesture = found.gesture;
    if (found.lo != null) { F.lo = String(found.lo); F.hi = String(found.hi); }
    const b = applyHand(c);
    if (b) host.toast(T('hf_learned', { name: ctlName(c), bind: handText(b, true) }));
    return true;
  }

  // ---------------------------------------------------------------- the host's hooks
  let lastOn = null, lastFx = '';
  if (window.Tips) window.Tips.add('inputs', STR);      // (hover help)
  window.Inputs = {
    show(id) { I.wantCtl = id; if (I.ctl.loaded) wantedCtl(); },
    init(h) {
      host = h;
      if (!$('view-inputs')) return;
      I.pid = openId();
      build();
      render();
      document.addEventListener('visibilitychange', () => { camVisibility(); if (!document.hidden && I.visible) { pollMidi(); pollSensor(); pollNet(); } });
      window.addEventListener('focus', () => loadSound());   // (a microphone may have been plugged in)
      window.addEventListener('pagehide', () => camStop());   // (hands: the socket says the camera is off)
    },
    onState() {
      if (!host || !R.view) return;
      const on = onLights();
      if (on !== lastOn) { lastOn = on; I.effectsFor = null; if (I.visible) loadEffects(); render(); }
      const S = host.state();
      const fxSig = S ? JSON.stringify((S.fx || []).map((f) => [f.id, f.name])) : '';
      if (fxSig !== lastFx) { lastFx = fxSig; if (I.visible) renderControls(); }
      if (I.visible && I.sub === 'music') { renderMusic(); soundChanged(); }
      if (I.visible) renderNight();
      syncFlashIdle();
      openChanged();
      ctlRevChanged();
      netRevChanged();
      handsRevChanged();
      projRevChanged();
      if (I.visible && I.proj.livePid !== on) loadProjectionLive();
    },
    onLive(m) { try { onLive(m); } catch (e) { console.error(e); } },
    // phase 13: the WebSocket's {"type": "projection", "pid", "live"} (which source each surface shows): the pads
    onProjection(m) {
      if (!host || !R.view || !isObj(m) || !isObj(m.live) || String(m.pid || '') !== onLights()) return;
      I.proj.live = m.live; I.proj.livePid = onLights();
      paintPadLive();
    },
    _projOf: (d) => projOf(d),                      // (tests/test_inputs_projection.py)
    openChanged() { if (host && R.view) openChanged(); },
    setVisible(v, sub) {
      if (!host || !R.view) return;
      const was = I.visible;
      I.visible = !!v;
      if (I.visible) {
        I.sub = SUBS.includes(sub) ? sub : 'controls';
        openChanged();
        loadAll();
        render();
        wantedCtl();
        if (plan && I.sub === 'people') { plan.resize(); if (!plan.fitted || !plan.userMoved) fitPlan(); plan.invalidate(); }
        pollMidi();
        pollSensor();
        pollNet();
        loadSound();
        if (I.sub === 'network' && I.net.loaded && !I.net.dirty && !I.net.busy && !I.net.saving) loadNet();   // (shown again: re-read)
        if (!was) for (let i = 0; i < 8; i++) paintFader(i);
        if (I.sub === 'camera') { listCameras(); if (I.cam.resume && !document.hidden) { const s = I.cam.resume; I.cam.resume = null; camResume(s); } }   // (hands)
        renderCamAway();
        renderPill();
      } else {
        clearTimeout(I.midi.timer); clearTimeout(I.sensor.timer); clearTimeout(I.net.timer); clearTimeout(SND.timer);
        if (camOn() && I.cam.source === 'camera') camStop('closed');   // (hands: leaving Inputs turns the camera off;
        if (I.cam.resume === 'camera') I.cam.resume = null;            //  the fake camera and the simulated hand go on)
        handLearnStop();
        renderPill();
        for (let i = 0; i < 8; i++) if (I.screen.pads[i]) padSet(i, false);   // never leave a pad held down
      }
    },
    setLang() {
      if (!R.view) return;
      if (R.ctlList) R.ctlList.dataset.sig = '';
      if (R.midiDevs) R.midiDevs.dataset.sig = '';
      if (R.midiRecent) R.midiRecent.dataset.sig = '';
      if (R.poseForm) R.poseForm.dataset.sig = '';
      if (R.cam) { R.cam.tgList.dataset.sig = ''; R.cam.pick.dataset.sig = ''; R.cam.simPose.dataset.sig = ''; R.cam.boundList.dataset.sig = ''; R.cam.idleList.dataset.sig = ''; }
      renderPill();
      if (R.picList) for (const n of R.picList.querySelectorAll('[data-sig]')) n.dataset.sig = '';
      validate(); validatePose();
      render();
    },
    isDirty: () => !!((I.ctl.loaded && I.ctl.dirty) || (I.pose.loaded && I.pose.dirty) || (I.net.loaded && I.net.dirty) || (I.cam.hj.loaded && I.cam.room.dirty)),
    dirtyNames: () => [I.ctl.loaded && I.ctl.dirty ? T('dirty_controls') : null, I.pose.loaded && I.pose.dirty ? T('dirty_pose') : null,
      I.net.loaded && I.net.dirty ? T('net_dirty') : null, I.cam.hj.loaded && I.cam.room.dirty ? T('room_dirty') : null].filter(Boolean),
    async save() {
      const a = !I.ctl.dirty || await saveControls();
      const b = a && (!I.pose.dirty || await savePose());
      const n = b && (!I.net.dirty || await saveNet(true));
      const r = n && (!I.cam.room.dirty || await saveRoom(true));
      return !!(a && b && n && r);
    },
    saveError: () => I.ctl.saveErr || I.pose.saveErr || I.net.saveErr || I.cam.room.saveErr || null,
    discard() { if (I.ctl.dirty) discardControls(); if (I.pose.dirty) discardPose(); if (I.net.dirty) netReset(false); if (I.cam.room.dirty) { roomReset(); renderSubs(); } },
    visible: () => I.visible,
  };
})();
