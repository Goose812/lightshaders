/* Lightshaders – the Outputs tab (phase 6): everything that leaves the computer, and its live status.

   Sections (routes #outputs, #outputs/osc, /midi, /power, /budget, and /sent in the sandbox):
     - Pixels: the open project's devices with protocol, address, universes and packets a second. Read-only:
       they are edited in Setup (the controller form itself is here: Outputs.netForm, used by projects.js).
     - OSC targets, MIDI cue messages and feedback, power switches, budgets: the OPEN project's outputs.json, one
       local draft saved explicitly (PUT /api/projects/{id}/outputs). MIDI ports are per computer (PUT /api/midi).
     - Sent: what the sandbox recorded instead of sending (GET /api/outputs/sent).
   Live status comes in the WebSocket's "live" message (its "outputs" key, about once a second) and belongs to the
   project ON THE LIGHTS, like the test, identify and switch buttons; those act on what is saved, not on the draft.
   Below 900 px the tab is a read-only status view of the project on the lights.

   Outputs.init(host) once, host = { lang(), toast(msg, isError), announce(msg), state() -> S, remote(), ask(opts),
     openId(), listed(), nameOf(id), runOnLights(id), editDevice(mac) }
   Then Outputs.onState(), onLive(msg), setVisible(bool, sub), setLang(), openChanged().
   The unsaved guard: isDirty(), save() -> Promise<bool>, discard(), dirtyNames(), saveError().
   For Setup: supported() (the server has the outputs endpoints), probe(), netForm(opts), netText(device). */
(function () {
  'use strict';

  const STR = {
    en: {
      title: 'Outputs', sections: 'Outputs sections', sec_pixels: 'Pixels', sec_osc: 'OSC', sec_midi: 'MIDI', sec_power: 'Power', sec_budget: 'Budget', sec_sent: 'Sent',
      loading: 'Loading…', retry: 'Try again', load_err: 'Couldn’t load the outputs: {msg}', offline: 'Lightshaders can’t be reached right now.',
      too_old: 'This Lightshaders server doesn’t have outputs yet. They appear here after it has been restarted.',
      remote: 'Outputs can only be seen and changed from the same network as Lightshaders.',
      not_on: 'Only the project on the lights sends: {on}. You are editing the outputs of {open}. Live status, test and switch buttons work once it runs on the lights.',
      run_open: 'Run {name} on the lights…',
      save: 'Save outputs', discard: 'Discard changes', unsaved: 'Unsaved changes', saved: 'All changes saved', saving: 'Saving…', nothing_save: 'Nothing to save yet',
      saved_toast: 'Outputs saved.', discarded: 'Changes discarded.',
      discard_title: 'Discard the output changes', discard_text: 'OSC, MIDI, Power and Budget go back to how they were saved.', discard_go: 'Discard',
      save_err: 'Not saved: {msg}', fix_first: 'Fix the marked fields first.', save_first: 'Save outputs first', run_first: 'Only for the project on the lights', no_live: 'No live status right now.',
      name: 'Name', remove_of: 'Remove {name}', removed_note: 'Removed {name}. Save outputs to keep the change.', address: 'Address', set_address: 'Set the address',
      dropped: 'Imported without its address: nothing is sent until it is saved.',
      name_needed: 'A name is needed.', addr_needed: 'An address is needed.',
      addr_bad: 'Use an IPv4 address like 192.168.1.20, a plain name, or a name ending in .local.',
      addr_public: 'Only local network addresses: 10.x, 172.16–31.x, 192.168.x, 169.254.x or 127.x.',
      addr_one: 'An address ending in .0 or .255 isn’t one device.',
      url_bad: 'Use a full address starting with http://.', url_cred: 'No user name or password in the address.',
      int_range: 'A whole number from {a} to {b}.', num_range: 'A number from {a} to {b}.', max_rows: 'At most {n}', missing: 'Missing: {id}', room: 'Whole room', on: 'On', off: 'Off',
      e_lost: 'Not found on the network.', e_refused: 'It refused the connection.',
      dirty_outputs: 'Outputs', and: 'and', actions: 'Actions',
      // pixels
      intro_pixels: 'The controllers in this project that light data is sent to, up to 40 frames a second. Add and edit them in Setup; DMX fixtures are in Patch. Art-Net and sACN controllers don’t answer, so “Sending” doesn’t confirm that they receive. A USB DMX interface reports when it is unplugged, but the fixtures behind it don’t answer either.',       open_setup: 'Open Setup', px_none: 'No devices in this project. Add a controller in Setup.',
      col_dev: 'Name', col_proto: 'Protocol', col_addr: 'Address', col_uni: 'Universes', col_leds: 'LEDs', col_live: 'Live',
      p_ddp: 'WLED over DDP', p_artnet: 'Art-Net', p_sacn: 'sACN (E1.31)', p_virtual: 'Virtual', multicast: 'Multicast', no_addr: 'No address',
      pps: 'Sending, {n} packets/s', pps_0: 'Not sending', px_virtual: 'Simulated, nothing is sent', edit: 'Edit', edit_of: 'Edit {name} in Setup',
      identify: 'Identify', identify_of: 'Identify {name}: a lime pulse for 3 seconds', identified: '{name} pulses lime for 3 seconds.',
      // osc
      intro_osc: 'OSC messages over UDP to software such as Resolume, TouchDesigner or QLab. Values are sent when they change, at most 200 messages a second per target.',
      osc_none: 'No OSC targets. Add one with the address and port the receiving software listens on.', osc_add: 'Add an OSC target', osc_new: 'OSC target {n}',
      port: 'UDP port', sends: 'Sends', use_of: 'Send to {name}',
      beat: 'Beat', show: 'Show', controls: 'Controls', groups: 'Groups', state: 'State',
      mps: '{n} messages/s', osc_off: 'Off, nothing is sent', osc_nosend: 'No messages selected', last_err: 'Last error: {msg}',
      test: 'Send a test message', test_of: 'Send a test message to {name}', test_ok: 'Sent {what} to {name}.',
      ref: 'Messages', r_beat: 'beat count on each beat; tempo when it changes', r_show: 'cue name; playing, holding or stopped', r_controls: 'each control, 0 to 1',
      r_groups: 'each group’s colour and level, 0 to 1, at most 20 a second; the id room is the whole room', r_state: 'brightness, mode and Calm',
      // midi
      intro_midi: 'MIDI from Lightshaders to controllers and software on this computer.',
      ports: 'Output ports', ports_note: 'A port is only opened while it is on here. This computer remembers the choice, and it applies at once.',
      ports_none: 'No MIDI outputs found on this computer. A connected device appears within a few seconds.', midi_unsupported: 'MIDI outputs need Lightshaders to run on Windows.',
      use_port: 'Use the output {name}', port_ok: 'Connected', port_missing: 'Not connected', port_error: 'Can’t be opened', midi_err: 'Couldn’t change the MIDI output: {msg}',
      feedback: 'MIDI controller feedback', feedback_note: 'A control bound to a MIDI note or CC sends its state back to the output with the same name as the input, so pad lights and motor faders follow.',
      cues: 'Cue messages', cues_note: 'Sent each time a show reaches a cue.', cue_none: 'No cue messages.', cue_add: 'Add a cue message', cue_noport: 'Needs a MIDI output on this computer', cue_n: 'Cue message {n}',
      m_port: 'Port', m_type: 'Message', note: 'Note', program: 'Program change', cc: 'CC', m_channel: 'MIDI channel', m_number: 'Number', num_cue: 'Cue’s position (first = 0)', num_fixed: 'Fixed number', m_value: 'Value',
      port_gone: '{name} (missing)', port_is_off: 'The port is off: turn it on under Output ports.', port_is_missing: 'The port isn’t connected to this computer.', port_needed: 'A port is needed.',
      // power
      intro_power: 'Relays that cut the LED power supplies while the lights are off. By itself a switch goes on at the earliest 5 seconds after it went off, and off at the earliest 60 seconds after its last change. It never goes off while a show plays.',
      pw_none: 'No power switches. Add the relay that feeds an LED power supply.', pw_add: 'Add a power switch', pw_new: 'Switch {n}',
      kind: 'Type', shelly1: 'Shelly Gen 1', shelly2: 'Shelly Gen 2 or later', tasmota: 'Tasmota', http: 'HTTP addresses',
      relay: 'Relay', on_url: 'Address for on', off_url: 'Address for off', feeds: 'Feeds', some_groups: 'Groups', groups_needed: 'Tick at least one group.',
      no_groups: 'This project has no groups. They are made in Setup.', off_after: 'Switch off when the lights have been off for', warm_up: 'Warm-up before fade-in', sec: 's', is_min: '= {n} min',
      st_on: 'On', st_off: 'Off', st_unknown: 'Unknown', pend_off: 'Off in {t}', pend_on: 'On in {t}', retry_in: 'Next try in {t}', changed_at: 'Last change {t}',
      sw_on: 'Switch on', sw_off: 'Switch off', sw_on_of: 'Switch on {name}', sw_off_of: 'Switch off {name}', sw_title: 'Switch off {name}',
      sw_text: 'The lights on {groups} lose power.', sw_room: 'All lights in the room lose power.', sw_nothing: 'Its groups no longer exist in this project. Whatever the relay feeds loses power.',
      sw_state: '{name}: {state}', pw_missing: 'A group it feeds no longer exists: {ids}.',
      pw_http: 'HTTP addresses don’t report a state back.', pw_tasmota: 'Tasmota counts relays from 1. 0 is all of them.',
      // budget
      intro_budget: 'The current a power supply can give. When a frame needs more, the LEDs in the budget are dimmed in that same frame, then return over about a second. The current is calculated from the values per LED, not measured. It doesn’t replace a fuse.',
      bg_none: 'No budgets, so nothing is limited.', bg_add: 'Add a budget', bg_new: 'Budget {n}',
      covers: 'Covers', volts: 'Voltage', amps: 'Limit', ma: 'LED at full white', idle: 'LED at black',
      full: '{leds}. At full white, black current included: {a} A, {w} W.', full_0: 'Covers no LEDs.', bg_missing: 'This group no longer exists, so the budget limits nothing. Choose another group.',
      bg_idle: 'Black LEDs alone draw {a} A, more than the limit. The LEDs in the budget are kept black, and the limit is still exceeded.', over_black: 'Black, limit still exceeded',
      amps_of: '≈ {a} A of {b} A', limited: 'Limited to {n} % in the last 10 s', not_limited: 'Not limiting',
      // sent
      intro_sent: 'This is a sandbox: nothing leaves the computer. Below is what would have been sent, newest first.', sent_none: 'Nothing recorded for this selection.', sent_gone: 'No longer in the record: newer messages have replaced them.',
      pause: 'Pause', resume: 'Resume', show_kind: 'Show', k_all: 'Everything',
      col_time: 'Time', col_kind: 'Kind', col_to: 'To', col_what: 'What', col_size: 'Bytes', col_hex: 'Channel:value, or first bytes (hex)',
      // phone
      phone_on: 'On the lights: {name}', phone_note: 'Status only. Outputs are edited on a wider screen.', none: 'None',
      // the controller form (Setup)
      net_title: 'Add an Art-Net, sACN or USB DMX pixel controller', net_hint: 'A pixel controller on the network or on a USB DMX interface. Place its strips in Mapping.',       net_hint_office: 'A pixel controller on the network or on a USB DMX interface.',       net_office_add: 'In the office its strips get a straight line that can’t be mapped. Adding it rebuilds the office’s show. If the office is on the lights, its effect starts over.',
      net_office_edit: 'Changing the pixels per strip rebuilds the office’s show. If the office is on the lights, its effect starts over.',
      net_multi: 'Multicast usually goes to every device on the network and slows WiFi down. An address avoids that.',
      net_dropped: 'Imported without its address: nothing is sent until the controller is saved here. An empty address means multicast.',
      net_name_ph: 'e.g. Bar node', net_add: 'Add controller', net_save: 'Save controller', cancel: 'Cancel', net_proto: 'Protocol',
      net_addr_artnet: 'IP address or name', net_addr_sacn: 'IP address (empty = multicast)', net_noaddr: 'Nothing is sent until an address is saved.',
      net_uni: 'First universe', net_ch: 'First DMX channel', net_pixel: 'Channel order', net_fp: 'Channels per pixel', net_prio: 'Priority (1–200)',
      net_strips: 'Pixels per strip', net_strips_hint: 'One number per strip, separated by commas: 170, 170, 60.', dim_first: '{p} (dimmer first)',
      strips_bad: 'Whole numbers from 1 to 4096, separated by commas.', strips_many: 'At most 64 strips.', uni_1: 'Universe {a}', uni_n: 'Universes {a}–{b}',
      range: '{uni}, ending at channel {ch}. {strips}, {px}.', strip_1: '1 strip', strip_n: '{n} strips', range_bad: 'The universe range appears when the fields are filled in.',
      uni_over: 'The pixels run past universe {max}.', ch_room: 'One pixel doesn’t fit between channel {ch} and channel 512.',
      saved_net: '{name} saved.', added_net: 'Added {name}.', net_meta_1: 'universe {a}', net_meta_n: 'universes {a}–{b}',
      // live status, errors
      err_mark: 'Error', not_saved: 'Not saved yet.', px_wled: 'Not sending: the mode is WLED’s own', px_black: 'Sending black: the mode is WLED’s own',
      led_1: '1 LED', led_n: '{n} LEDs', px_1: '1 pixel', px_n: '{n} pixels',
      st_off_lit: 'Off while the lights are on', by_hand: 'Switched off by hand, until the lights next go off and on',
      sup_in: 'Power supply {name}: on in {t}. Its lights are dark until then.', sup_now: 'Power supply {name}: switching on. Its lights are dark until then.',
      sup_hand: 'Power supply {name} was switched off by hand. It stays off until the lights next go off and on.', sup_off: 'Power supply {name} is off while the lights are on.',
      bg_wled: 'Not limited: WLED’s own look', bg_pick: 'Choose what it covers', bg_pick_needed: 'Choose the room or a group.', bg_strip: 'One strip: make a group in Setup > Groups',
      e_noanswer: 'It didn’t answer.', e_nostate: 'It didn’t say whether it is on or off.', e_told: 'It was told to switch {a}, but says it is {b}.', w_on: 'on', w_off: 'off',
      e_password: 'It asks for a password, which Lightshaders can’t give.', e_status: 'The call failed: it answered {a}.', e_call: 'The call failed: {a}.',
      e_overlap: 'Uses the same channels as {a}: change its universe or channel.', e_fx_stuck: '“{a}” can’t be moved: {b} Delete it, or give it a profile again.', e_both_send: '“{a}” and “{b}” both send to {c}: this output of “{d}” sends nothing.', e_both_usb: '“{a}” and “{b}” both use the USB interface on {c}: this output of “{d}” sends nothing.', set_port: 'Set the port', e_two_outs: '{a}: two of its outputs send to the same universe ({b}).', e_uni_noaddr: 'Universe “{a}” sends nothing: set the address.', e_uni_noport: 'Universe “{a}” sends nothing: set the port.', e_no_uni: 'No such universe: choose one of the project’s universes (Outputs › Patch).', e_entry_ch: 'Entry {a}: the first channel must be a whole number from 1 to 512.', e_entry_broken: 'Entry {a}: “{b}” is broken: {c} Give it a universe and channel again, or delete it.', e_dev_unread: 'Its entry in devices.json can’t be read (changed by hand?).', e_px_noaddr: 'Universe “{a}” has no address yet, so the pixels would send nothing: send the protocol and address (ip, or port for USB DMX) with the pixel order.', e_rng_nodim: '{a}: channel {b} ({c}): it has strobe, rotate or other ranges but no dimmer range, so an effect would drive it through them. Give it a dimmer range (the values that set the brightness), or use another attribute for this channel.', e_rng_home: '{a}: channel {b} ({c}): it has no open or dimmer range and its home value ({d}) is in a strobe, rotate or other range, so it would strobe while lit. Give it an open range.', e_rng_dark: '{a}: channel {b} ({c}): it is the fixture’s only way to go dark but has no closed range (and no dimmer range), so it would stay lit. Give it a closed range.', e_prof_kb: '{a}: its channels take {b} kB, at most 32 kB (the ranges’ names count).', e_prof_big: 'The fixture profiles are too big (at most 2 MB).', e_imp_same: '“{a}” and “{b}” use the same channels of {c}. The file has no addresses, so it doesn’t say whether they were on one {d}: if not, give one of them a universe of its own (Outputs › Patch).', w_node: 'node', w_interface: 'interface', w_fprof: 'Fixture profile “{a}”', w_prof: 'The profile “{a}”', w_fx: 'Fixture “{a}”', e_send: 'Couldn’t send: {a}', e_public: '{a} isn’t on the local network.',
      e_leads: '{a} leads to {b}, which isn’t on the local network: nothing is sent.', e_name: '{a} wasn’t found on the network.',
      e_bg_gone: 'Its group is gone, so it limits nothing. Choose another group.', e_bg_stays: 'Its group is gone. The limit stays on the LEDs it had until Lightshaders restarts. Choose another group.',
      e_pw_gone: 'The groups it feeds are gone, so it switches nothing by itself. Choose others.', e_uni: 'The project uses more than 256 universes: nothing is sent to this device.',
      e_same: 'Sent to the same device as {a}, at another address: give both the same address.',
      e_file: 'The outputs file can’t be read. The last saved outputs are used.', e_file_cap: 'The outputs file can’t be read, and there is no copy of it. The lights are held to about 20 % until the outputs are saved again.',
      e_part: 'Part of the outputs file isn’t valid and isn’t used: {a}', e_part_last: 'Part of the outputs file isn’t valid. The last saved outputs are used there: {a}',
      e_part_cap: 'A budget in the outputs file isn’t valid, and there is no copy of it. The lights are held to about 20 % until the outputs are saved again: {a}',
      e_no_osc: 'No such OSC target (save it first).', e_no_sw: 'No such switch (save it first).',
      e_both: 'Universe {a} is sent both to an address and by multicast: a controller that gets both may flicker.', e_sw_left: 'The switch isn’t on the lights any more.',
      e_groups_cap: 'The groups file can’t be read, so a budget doesn’t know its LEDs. The lights are held to about 20 % until the groups are saved again.',
      e_use_cap: 'The outputs can’t be used (see the log). The lights are held to about 20 %.',
      // saved somewhere else
      conflict: 'The outputs were saved somewhere else, in another tab or on another computer. Your changes can’t be saved over them. Loading the saved outputs replaces your changes.',
      conflict_go: 'Load the saved outputs', conflict_loaded: 'The saved outputs are loaded.', file_save: 'Saving replaces the file',
      // midi feedback
      fb_1: 'Turn the controller’s input on in {link}.', fb_1l: 'Inputs > MIDI', fb_2: 'Turn the output with the same name on under Output ports.', fb_3: 'Bind a control to the pad or fader with Learn in {link}.', fb_3l: 'Inputs > Controls',
      all_zero: 'All channels 0',
      // the controller form
      net_spare: 'The first {n} of the {fp} channels carry the pixel. The others are sent as 0, so a fixture with a dimmer after its colours stays dark. DRGB is for a dimmer first.',
      net_used: '{n} of {max} universes used in this project.', net_many: 'The project would use {n} universes. At most {max}.', net_ch_meta: 'channel {n}',
      ask_form: 'Discard the changes to {name}?', ask_form_text: 'The controller form has changes that aren’t saved.',
      use_budget: 'the budget {name}', use_power: 'the power switch {name}', uses: 'In Outputs it is used by {list}.',
      uses_budget: 'A budget without its group limits nothing after Lightshaders restarts.', uses_power: 'A switch whose groups are all gone switches nothing by itself.',
      mps_1: '1 message/s',
      e_bg_none: 'Its group has no LEDs, so it limits nothing. Choose another group, or add LEDs to it.', e_pw_none: 'The groups it feeds have no LEDs, so it switches nothing by itself. Choose others, or add LEDs to them.',
      not_kept: 'values not kept',
      // DMX fixtures: the patch, profiles, adding several (phase 9)
      sec_patch: 'Patch',
      intro_patch: 'The project’s DMX fixtures and the universes they are sent in. The effect sets each fixture’s dimmer, colour channels, shutter and colour wheel from the colour at its place in the room (Setup > Mapping). Every other attribute (pan, tilt, gobo, zoom …) holds the value set here, or else the profile’s home value.',             pt_used: '{n} of 512 channels used', pt_noaddr: 'no address', pt_noport: 'no port', re_same_1: 'It is there already.', st_broken: 'Broken', e_entry_noprof: 'Entry {a}: “{b}”: its profile isn’t in this project: choose one.', e_move_noprof: '“{a}” can’t be moved: its profile isn’t in this project. Choose one, or delete it.', add_ask_none_1: 'No universe has room for it: add a universe for it.', add_next_none_1: 'none in this universe (add a universe)', no_addr_l: 'no address', add_ask_next_1: 'The first free place is {uni}, channel {ch}.', fxe_title: 'Fixtures', fxe_1: '1 fixture: {what}', fxe_n: '{n} fixtures: {what}', fxe_no_universe: 'no such universe', fxe_no_universe_n: 'no such universe', fxe_no_profile: 'profile missing', fxe_no_profile_n: 'profile missing', fxe_overlap: 'overlapping channels', fxe_overlap_n: 'overlapping channels', fxe_broken: 'broken', fxe_broken_n: 'broken', fx_del_t1: '{list}. It disappears from this project with where it is drawn in Mapping and its place in groups. This can’t be undone.', add_ask_th1: 'They would use channels that {list} uses already, and the fixture on those channels would be marked as overlapping. {next}', add_ask_t1: 'It would use channels that {list} use already, and the fixtures on those channels would be marked as overlapping. {next}', add_ask_t1h1: 'It would use channels that {list} uses already, and the fixture on those channels would be marked as overlapping. {next}', e_no_fprof: 'No such fixture profile: save it under Fixtures first.', r_uni: 'give the fixture’s universe (its id, u-…).', r_first: 'the first channel must be a whole number from 1 to 512.', r_cells: 'a fixture is one strip of {a} LEDs (its cells).', r_cells_1: 'a fixture is one strip of 1 LED (its cells).', r_fit: 'its {a} channels don’t fit from channel {b} to 512. Start at channel {c} or lower.', r_noprof_file: 'its profile isn’t in the file.', e_json_now: '{a} of this project can’t be read right now (another program has it open?). Nothing was changed: try again in a moment.', e_json_dev: 'devices.json of this project can’t be read. Try again in a moment; if it was changed by hand, fix it first.', e_json_bad: '{a} of this project can’t be read ({b}). Fix or delete it first.', e_json: '{a} of this project can’t be read.', w_json_open: 'another program has it open?', w_json_hand: 'changed by hand?', r_prof: 'give the fixture’s profile (its id).', r_prof_chans: '“{a}” isn’t a built-in profile, so give its channels too.', e_fx_why: 'Fixture “{a}”: {b}', st_dark: 'Stays dark', e_areas_lost: '{a} of its areas that are off limits for moving heads can’t be read: mark what is missing again in Setup › Off limits.', e_kept: '{a} It is kept and sends nothing: fix or delete it in Outputs › Patch.', e_kept_more: '{a} more fixtures can’t be used either: they are kept and send nothing (Outputs › Patch).', w_shut_closed: 'Its shutter is held closed, so it stays dark: the shutter’s home value is in a strobe range. Give the shutter an open range.', val_noprof: 'Held values come with a profile.', st_noprof: 'Profile missing', pt_noprof: 'Its profile isn’t in this project: choose one.', uni_users: 'Used by {n} fixtures: move them first', uni_users_1: 'Used by 1 fixture: move it first', fx_w_1: '1 channel', prof_width_1: '1 channel in all.', prof_users_1: 'Used by 1 fixture', fx_room_1: 'The fixture’s channel doesn’t fit between channel {ch} and channel 512.', re_room_1: '{name} doesn’t fit: its channel {ch} is past 512.', add_overlap_1: 'A step of 0 makes the fixtures share their channel.', st_choose: 'Choose a profile', pt_choose: 'Its channels are held at 0 until a profile is chosen.', pf_none: 'No profile', re_pack: 'Without a step, each fixture starts right after the one before.', add_ask_q1: 'Add a fixture that shares channels?', add_ask_q: 'Add {n} fixtures that share channels?', add_ask_t: 'They would use channels that {list} use already, and the fixtures on those channels would be marked as overlapping. {next}', add_ask_next: 'The first free place for all of them is {uni}, channel {ch}.', add_ask_none: 'No universe has room for all of them in one run: add a universe for them, or add fewer.', add_ask_go: 'Add anyway', val_gone: 'A fixture in the selection was deleted elsewhere. The table shows the current patch again.', fx_kbd: 'In the table: the arrow keys move, Space selects, Shift with an arrow extends, Ctrl+A selects all, Enter goes to the selection.', uni_more: 'Show all {n} universes', uni_less: 'Show the first {n}', prof_view: 'View', prof_view_of: 'View {name}', prof_close: 'Close', prof_view_t: 'Built in: it can’t be changed here. Copy it to make a version of your own.', ph_ch: 'Channel', ph_type: 'Type', ph_home: 'Home or value', ph_name: 'Name', rng_btn_of: 'Ranges of {name}, {n}', rng_view: 'Ranges', add_uni_hint: 'Fixtures are added to a universe: add one above first.', out_dropped_note: 'Imported without its address, so it sends nothing until this form is saved. Saved, it sends to the address given here; sACN without one sends by multicast.', uni_changed: 'The patch was changed elsewhere and is shown as it is now.', st_shared: 'Shared', st_overlap: 'Overlap', st_nouni: 'No universe', st_noout: 'Not sent', st_err: 'Error', pt_multi: 'multicast',
      pt_bar: 'Channels 1 to 512 of {uni}: {list}',       col_profile: 'Profile', col_state: 'State', pt_cells: '{name}, {n} cells',
      pt_shared: 'Shared with {list}: the same universe, first channel, channels, cells and values, so they run as one fixture (the higher of each colour wins).',       pt_leg: 'Key', pt_leg_fx: 'Fixture', pt_leg_px: 'Pixel controller', pt_leg_over: 'Channels used twice',
      pt_overlap: 'Shares channels with {list}. Change the universe or the first channel.', pt_ok: 'OK',
      pt_old: 'This Lightshaders server has no fixture profiles yet.', pt_err: 'The patch can’t be loaded: {msg}',
      add_title: 'Add fixtures', add_hint: 'Fixtures of one profile, one after the other from the first channel, named {name} 1, {name} 2 and so on, unmapped. One that doesn’t fit in the rest of the universe goes to channel 1 of the next universe in the list. Set every fixture to the DMX mode the profile describes (7-channel mode for a 7-channel profile).',             add_hits: 'Shares channels with {list}. The first free place: {next}.', add_next: 'channel {ch}', add_next_none: 'none in this universe for all of them (add a universe, or add fewer)',       add_profile: 'Profile', add_count: 'How many', add_step: 'Step (channels)', add_name: 'Name', add_go: 'Add fixtures', add_busy: 'Adding …',
      add_range: '{first} to {last}: {uni}, {chs}.', add_range_1: '{first}: {uni}, {chs}.', chs: 'channels {a} to {b}', chs_one: 'channel {a}', add_range_n: '{first} to {last}: {u1} channel {a} to {u2} channel {b}.',       add_overlap: 'A step smaller than the profile’s {n} channels makes the fixtures share channels.', add_zero: 'Step 0: every fixture on the same address (shared).',
      add_done: 'Added {n} fixtures.', add_done_1: 'Added 1 fixture.', add_many: 'At most {n} more fixtures fit in this project ({max} in all).', add_full: 'The project has {n} fixtures, the most there can be.',       add_count_bad: 'A whole number from 1 to {n}.', add_step_bad: 'A whole number from 0 to 512.', add_step_ph: '{n}',       prof_title: 'Fixture profiles', prof_hint: 'The built-in profiles are generic. Check the channel list in the fixture’s manual, for the DMX mode it is set to. A profile of this project’s own lists every channel in DMX order; changing it changes the fixtures that use it. Copy makes an own profile from any of them.',       prof_builtin: 'Built in', prof_own: 'This project’s own', prof_none: 'None yet.', prof_add: 'New profile', prof_edit: 'Edit', prof_edit_of: 'Edit the profile {name}',
      prof_del: 'Delete', prof_del_of: 'Delete the profile {name}', prof_del_q: 'Delete the profile {name}?', prof_del_t: 'No fixture uses it. Deleting it can’t be undone.',
      prof_saved: 'Profile {name} saved.', prof_saved_n: 'Profile {name} saved. {n} fixtures changed with it.', prof_saved_1: 'Profile {name} saved. 1 fixture changed with it.', prof_deleted: 'Profile {name} deleted.', prof_used_1: 'The profile {name} is used by {list}. Give that fixture another profile first.', prof_used: 'The profile {name} is used by {list}. Give those fixtures another profile first.',
      prof_new: 'Profile {n}', prof_name: 'Name', prof_cells: 'Cells', prof_cells_hint: 'An LED bar with several cells repeats its colour channels once per cell; its dimmer and fixed values are there once. Without colour channels (a dimmer pack, a white-only bar) the dimmer repeats once per cell.',
      prof_chans: 'Channels in DMX order', prof_ch_add: 'Add a channel', prof_ch: 'Channel {n}', prof_val: 'Value', prof_label: 'Label', prof_up: 'Move channel {n} up', prof_down: 'Move channel {n} down',
      prof_rm: 'Remove channel {n}', prof_save: 'Save profile', prof_width: '{n} channels in all.', prof_max: 'At most {n} profiles.', prof_val_bad: '0 to 255.', prof_cells_bad: 'A whole number from 1 to 512.',
      prof_twice: '{x} is there twice.', prof_wide: 'At most 512 channels in all.', prof_fine: 'A fine channel needs its {x} channel too.',
      prof_apart: 'With cells, the colour channels come one after the other (without colours: the dimmer and its fine channel).',
      ch_fixed: 'Fixed value', ch_fine: '{x} fine', ch_fixed_v: 'Fixed {v}', ch_fixed_nv: '{name} {v}',
      lv_dimmer: 'Dimmer', lv_red: 'Red', lv_green: 'Green', lv_blue: 'Blue', lv_white: 'White', lv_amber: 'Amber', lv_uv: 'UV', lv_cyan: 'Cyan', lv_magenta: 'Magenta', lv_yellow: 'Yellow',
      pf_dimmer: 'Dimmer', pf_rgb: 'RGB', pf_rgbw: 'RGBW', pf_rgba: 'RGBA', pf_rgbaw: 'RGBAW', pf_rgbwauv: 'RGBWAUV', pf_drgb: 'Dimmer + RGB', pf_rgbd: 'RGB + Dimmer',
      pf_drgbs: 'Dimmer + RGB + Strobe', pf_drgbws: 'Dimmer + RGBW + Strobe', pf_cmy: 'CMY', pf_gone: 'Profile {id} (not there)',
      pf_par7: 'Dimmer + RGB + Strobe, Mode, Speed (7 ch)', pf_par8: 'Dimmer + RGBW + Strobe, Mode, Speed (8 ch)',
      // the controller form: pixels or a fixture
      net_profile: 'Profile',       fx_room: 'The fixture’s {n} channels don’t fit between channel {ch} and channel 512.',       net_fx_meta: '{profile}, channel {n}',
      net_fix_save: 'Save fixture',             // USB DMX (phase 10): one universe out of a USB interface
      p_usbdmx: 'USB DMX', set_port: 'Choose the interface', net_usbkind: 'Interface', net_port_ftdi: 'FTDI serial number', net_port_com: 'COM port',
      k_opendmx: 'Open DMX (FTDI)', k_enttec: 'Enttec DMX USB Pro or compatible', usb_uni: 'One universe: 512 channels, start code 0.',
      usb_found: 'Connected: {list}.', usb_none_ftdi: 'No FTDI interface found on this computer.', usb_none_com: 'No COM port found on this computer.',
      usb_in_use: '{name}, in use by another program', usb_ours: '{name}, in use by Lightshaders', usb_again: 'Look again', usb_docs: 'USB DMX in Docs',
      usb_fake: 'Sandbox: these interfaces are simulated.', usb_loading: 'Looking for USB interfaces…', usb_err: 'The USB interfaces can’t be listed: {msg}',
      usb_port_needed: 'Choose the interface.', usb_serial_bad: 'An FTDI serial number has 1 to 16 letters and digits.', usb_com_bad: 'A COM port from COM1 to COM256.',
      usb_serial_com: 'Open DMX is opened by its FTDI serial number, not by a COM port.', net_usb_dropped: 'Imported without its interface: nothing is sent until one is chosen and saved here.',
      usb_fps: 'Sending, {n} DMX frames/s',
      k_opendmx_s: 'Open DMX', k_enttec_s: 'Enttec Pro', usb_room: 'The pixels need more than one universe, and a USB DMX interface sends one (512 channels).',       e_usb_driver: 'FTDI’s D2XX driver isn’t installed. Installing it: Docs > Outputs > USB DMX.', e_usb_win: 'USB DMX needs Lightshaders to run on Windows.',
      e_usb_missing: '{a} isn’t connected. Lightshaders tries again every {b} s.', e_usb_busy: '{a} is in use by another program. Lightshaders tries again every {b} s.',
      e_usb_lost: '{a} was lost (unplugged?). Lightshaders tries again every {b} s.', e_usb_kind: 'Sent to the same USB interface as {a}, as another interface type: give both the same type.',
      // the Patch (phase 14a): universes, the fixture table, held values, the monitor, attribute channels
      uni_title: 'Universes', uni_hint: 'A universe is 512 DMX channels. Each frame it is filled once and sent to each of its outputs (1 to 4): Art-Net, sACN or a USB DMX interface. Its name opens its monitor.',
      uni_none: 'No universes yet. Add one, then add fixtures to it.', uni_add: 'Add a universe', uni_add_go: 'Add universe', uni_save: 'Save universe', uni_new: 'Universe {n}',
      uni_edit_of: 'Edit {name}', uni_del_of: 'Delete the universe {name}', uni_used: 'Used by {n} fixtures: move them first',
      uni_used_1: 'The universe {name} is used by {list}. Move that fixture to another universe first.', uni_used_n: 'The universe {name} is used by {list}. Move those fixtures to another universe first.',
      uni_del_q: 'Delete the universe {name}?', uni_del_t: 'No fixture uses it. Its outputs stop sending.', uni_deleted: '{name} deleted.', uni_saved: '{name} saved.', uni_added: 'Added the universe {name}.',
      uni_noout: 'No outputs: nothing is sent.', uni_px: 'Pixel controller', uni_clash: 'Sends nothing: the universe {name} sends to the same address and universe number.',
      uni_same_name: 'Another universe has this name.', uni_fx_1: '1 fixture', uni_fx_n: '{n} fixtures', uni_gone: '{id} (missing)',
      uni_outs: 'Outputs', uni_outs_hint: 'Every output gets the same 512 channels. sACN without an address is sent by multicast.',
      out_n: 'Output {n}', out_rm: 'Remove output {n}', out_add: 'Add an output', out_uni: 'Universe number', out_twice: 'Output {n} already sends here.', out_clash: 'The universe {name} sends here already.',
      out_noaddr: 'No address: this output sends nothing.', out_noport: 'No port: this output sends nothing.', out_dropped: 'Imported without its address: it sends nothing until one is set.', out_dropped_usb: 'Imported without its interface: it sends nothing until one is chosen.',
      pt_bar_n: '{n} devices', pt_nouni: 'Its universe {id} doesn’t exist: nothing is sent for it.', pt_noout: 'Its universe has no output with an address: nothing is sent.', and_more: 'and {n} more',
      mon: 'Monitor', mon_open_of: 'Monitor of {name}', mon_title: 'Monitor: {name}', mon_close: 'Close the monitor', mon_own: 'Open the monitor in a window of its own', mon_grid: 'DMX channels 1 to 512 of {name}',
      mon_help: 'Point at a channel for its value, owner and attribute. With the keyboard: select the grid, then the arrow keys.', mon_live: 'Live', mon_off: 'Not on the lights',
      mon_nothing: 'Nothing is patched in this universe.', mon_info: 'Channel {ch}: {v}', mon_free: 'free', mon_cell: 'cell {n}', mon_px: 'pixel {n}, {c}', mon_old: 'This Lightshaders server has no universe monitor yet.',
      fx_title: 'Fixtures', fx_filter: 'Filter the fixtures', fx_filter_ph: 'Filter: name, profile, universe, value',
      fx_count_1: '1 fixture', fx_count: '{n} fixtures', fx_count_f: '{n} of {all} fixtures', fx_sel: '{n} selected', fx_sel_1: '1 selected', fx_sel_all: 'Select all', fx_sel_none: 'Select none',
      fx_sel_col: 'Selected', fx_sel_of: 'Select {name}', fx_sort_by: 'Sort by {col}', fx_none: 'No fixtures yet. Add them below.', fx_none_uni: 'No fixtures yet. Add a universe, then fixtures below.',
      fx_nohit: 'No fixture matches the filter.', fx_page: '{r} of {n}', fx_prev: 'Previous', fx_next: 'Next', fx_home: 'Home',
      fx_sel_n: '{n} fixtures selected', fx_sel_clear: 'Clear the selection', fx_w: '{n} channels', fx_profs_n: '{n} profiles', fx_unis_n: '{n} universes',
      fx_del_1: 'Delete fixture', fx_del: 'Delete {n} fixtures', fx_del_q1: 'Delete {name}?', fx_del_q: 'Delete {n} fixtures?',
      fx_del_t: '{list}. Each disappears from this project with where it is drawn in Mapping and its place in groups. This can’t be undone.',
      fx_deleted_1: 'Deleted {name}.', fx_deleted: 'Deleted {n} fixtures.', del_busy: 'Deleting …',
      col_uni_addr: 'Address', col_values: 'Held values',
      fx_line_1: '1 DMX fixture is patched in Outputs.', fx_line: '{n} DMX fixtures are patched in Outputs.', fx_line_go: 'Open the Patch', px_none_fx: 'No pixel controllers in this project.',
      re_title_1: 'Address', re_title: 'Re-address', re_uni: 'Universe', re_first: 'First channel', re_uni_pick: 'Choose a universe', re_uni_needed: 'Choose a universe.',
      re_room: '{name} doesn’t fit: its {n} channels from channel {ch} run past 512.', re_range_1: '{first}: {uni}, {chs}.',
      re_range: '{first} to {last}, in the table’s order: {uni}, {chs}.', re_self: 'Fixtures in the selection would overlap: {list}.', re_hits: 'Shares channels with {list}.', re_same: 'They are there already.',
      re_go_1: 'Move', re_go: 'Re-address', re_busy: 'Moving …', re_done_1: 'Moved 1 fixture.', re_done: 'Moved {n} fixtures.',
      eff: 'Effects may aim this head', eff_n: 'Effects may aim these heads', eff_on: 'Effects may aim: {n}', eff_off: 'Effects no longer aim: {n}',
      val_title: 'Held values', val_hint: 'Pan, tilt, gobo and the other held attributes send this value in every frame, also while the lights are dark. Home is the profile’s value, used while a fixture has none of its own. The programmer, a look or an effect that aims takes over while it is on.',
      val_none_1: 'This profile has no held attributes (pan, tilt, gobo and so on).', val_none: 'These profiles have no held attributes (pan, tilt, gobo and so on).', val_none_home: 'Nothing to set here. Always sent at the home value: {list}.',
      val_some: '({n} of {all})', val_mixed: 'Mixed', val_num: '{name}, DMX value from 0 to {max}', val_bad: '{name}: a whole number from 0 to {max}.',
      val_menu: '{name}: a range', val_between: 'Between ranges', val_home: 'Home {v}', val_home_of: 'Back to the home value of {name}, {v}', val_set: '{name} set to {v}.', val_set_home: '{name} is back at its home value.',
      add_no_uni: 'Only {n} fit before the last universe in the list is full. Add a universe for the rest.', add_uni_first: 'Add a universe first.', add_uni_none: 'No universes',
      prof_first: 'Save or cancel the profile you’re editing first.', imp_btn: 'Import a fixture file', imp_hint: 'A manufacturer’s GDTF file (.gdtf), for example from gdtf-share.com (free account), or a QLC+ definition (.qxf), which open-fixture-library.org can make. The file is read on this computer; nothing is saved until you add a profile.', imp_link: 'Import a profile from a fixture file',
      imp_busy: 'Reading {file} …', imp_mode: 'Mode', imp_mode_o: '{name} · {n} channels', imp_mode_1: '{name} · 1 channel', imp_mode_bad: '{name} (can’t be used)', imp_gdtf: 'GDTF file', imp_qxf: 'QLC+ definition',
      imp_modes_n: '{n} modes', imp_modes_1: '1 mode', imp_left: 'The file has {n} more modes, which aren’t listed.', imp_none: 'None of its modes can be used.', imp_why: 'This mode can’t be used: {why}',
      imp_notes: 'What was translated, channel by channel ({n})', imp_en: 'In English, as the file reader writes it.', imp_add: 'Add this profile', imp_other: 'Choose another file', imp_close: 'Close',
      imp_done: 'Profile {name} added. It is chosen under Add fixtures; a fixture that is patched already gets it under Profile in its own row.', imp_cells: 'One group of cell channels, repeated for {n} cells.', imp_big: 'The file is too big (at most 64 MB).', imp_empty: 'The file is empty.',
      ph3_title: 'Movement and beam', ph3_hint: 'Used to draw the fixture in the 3D view, to aim it, and for Off limits. Leave a field empty for the value shown in it (–: not known).',
      ph3_pan0: 'Pan at 0', ph3_pan1: 'Pan at full', ph3_tilt0: 'Tilt at 0', ph3_tilt1: 'Tilt at full', ph3_zoom0: 'Beam at zoom 0', ph3_zoom1: 'Beam at full zoom', ph3_beam: 'Beam angle', ph3_speed0: 'Pan speed', ph3_speed1: 'Tilt speed', ph3_bad_s: 'Degrees a second, from {a} to {b}.', ph3_unknown: '–',
      ph3_bad: 'Degrees from {a} to {b}.', ph3_both: 'Give both ends, or neither.', ph3_both_s: 'Give both speeds, or neither.', ph3_head: 'The places of its axes and lens come from the fixture file.',
      ph3_pan: 'pan {a}° to {b}°', ph3_tilt: 'tilt {a}° to {b}°', ph3_zoom: 'beam {a}° to {b}°', ph3_beam_s: 'beam {a}°', ph3_sum: 'Movement and beam: {list}.',
      e_ff_not: 'That isn’t a fixture file: choose a GDTF file (.gdtf) or a QLC+ definition (.qxf).', e_ff_nodesc: 'That isn’t a GDTF file: it has no description.xml.', e_ff_zip: 'The GDTF file can’t be unpacked: it is damaged or encrypted.',
      e_ff_big: 'The file’s description is too big to read ({a} MB at most).', e_ff_enc: 'The file’s text encoding ({a}) isn’t supported: save it as UTF-8.', e_ff_text: 'The file’s text can’t be read: it isn’t valid UTF-8.', e_ff_many: 'The file has too many elements.',
      e_ff_dtd: 'The file declares its own document type, which isn’t read.', e_ff_xml: 'The file’s XML is broken at line {a}, column {b}.', e_fm_none: 'it has no channels.', e_fm_valid: 'its description isn’t valid.', w_mode: 'the mode', e_fm_many: 'it has too many channels ({a}); a universe has {b}.',
      e_fm_breaks: 'it is patched at {a} separate addresses (DMX breaks), which Lightshaders doesn’t support. Choose a mode with one address.', e_fm_deep: 'the file describes its parts too deeply, or too many of them.', e_fm_chan: 'the file names a channel that isn’t in it.', e_ff_slow: 'The file takes too long to read (over {a} s).', e_ff_valid: 'The file can’t be read: its contents aren’t valid.',
      e_ff_modes: 'The file has no DMX modes.', e_ff_type: 'The GDTF file has no fixture type.',
      prof_copy: 'Copy', prof_copy_of: 'Copy the profile {name}', prof_copy_name: '{name} (copy)', prof_users: 'Used by {n} fixtures', prof_empty: 'Add at least one channel.',
      prof_home: 'Home value', prof_home_ph: 'home {v}', prof_home_bad: 'Home: a whole number from 0 to {max}.', prof_ranges_max: 'At most {n} ranges on {x}.',
      prof_attr_hint: 'Dimmer and colours are levels from the effect. An attribute channel has a home value and named DMX ranges: dimmer, shutter and colour wheel follow the effect, the others hold a value set per fixture (fog and control stay at home). A fine channel is the low byte of the same attribute; home and held values are then 0 to 65535.',
      kg_levels: 'Levels from the effect', kg_driven: 'Attributes driven by the effect', kg_held: 'Held attributes', kg_fine: 'Fine channels (low byte)', kg_other: 'Other', fine_tag: 'fine',
      rng_n: 'Ranges ({n})', rng_of: 'Ranges of {name}', rng_none: 'No ranges yet.', rng_add: 'Add a range', rng_rm: 'Remove range {n}', rng_row: 'range {n}',
      rng_from: 'From', rng_to: 'To', rng_kind: 'Kind', rng_name: 'Name', rng_color: 'Colour', rng_order: '“To” is below “From”.', rng_overlap: 'Starts inside the range before it (to {n}).', rng_color_bad: 'A colour such as #ff8000.',   // colour-ok (an example in the text)
      rk_dimmer: 'Dimmer', rk_open: 'Open', rk_closed: 'Closed', rk_strobe: 'Strobe', rk_slot: 'Slot', rk_rotate: 'Rotation', rk_off: 'Off', rk_none: 'None', rk_other: 'Other',
      at_dimmer: 'Dimmer', at_shutter: 'Shutter', at_color_wheel: 'Colour wheel', at_pan: 'Pan', at_tilt: 'Tilt', at_pan_tilt_speed: 'Pan/tilt speed', at_color_wheel2: 'Colour wheel 2',
      at_gobo: 'Gobo wheel', at_gobo2: 'Gobo wheel 2', at_gobo_rotation: 'Gobo rotation', at_zoom: 'Zoom', at_focus: 'Focus', at_iris: 'Iris', at_prism: 'Prism', at_prism_rotation: 'Prism rotation',
      at_frost: 'Frost', at_effect: 'Effect', at_effect_speed: 'Effect speed', at_fog: 'Fog', at_control: 'Control (lamp, reset)',
      pf_dimstrobe: 'Dimmer/strobe + RGB (4 ch)', pf_spot8: 'Moving spot (8 ch)', net_fx_where: 'DMX fixtures (pars, bars, moving heads, fog) are added in', net_fx_go: 'Outputs > Patch',
    },
    sv: {
      title: 'Utgångar', sections: 'Delar av Utgångar', sec_pixels: 'Pixlar', sec_osc: 'OSC', sec_midi: 'MIDI', sec_power: 'Ström', sec_budget: 'Budget', sec_sent: 'Skickat',
      loading: 'Laddar…', retry: 'Försök igen', load_err: 'Kunde inte ladda utgångarna: {msg}', offline: 'Lightshaders går inte att nå just nu.',
      too_old: 'Den här Lightshaders-servern har inte utgångar än. De visas här när den har startats om.',
      remote: 'Utgångar kan bara ses och ändras från samma nätverk som Lightshaders.',
      not_on: 'Bara projektet på lamporna skickar: {on}. Du ändrar utgångarna i {open}. Livestatus, testknappar och strömknappar fungerar när det körs på lamporna.',
      run_open: 'Kör {name} på lamporna…',
      save: 'Spara utgångarna', discard: 'Släng ändringarna', unsaved: 'Osparade ändringar', saved: 'Allt är sparat', saving: 'Sparar…', nothing_save: 'Inget att spara än',
      saved_toast: 'Utgångarna är sparade.', discarded: 'Ändringarna slängdes.',
      discard_title: 'Släng ändringarna i utgångarna', discard_text: 'OSC, MIDI, Ström och Budget går tillbaka till hur de sparades.', discard_go: 'Släng',
      save_err: 'Inte sparat: {msg}', fix_first: 'Rätta de markerade fälten först.', save_first: 'Spara utgångarna först', run_first: 'Bara för projektet på lamporna', no_live: 'Ingen livestatus just nu.',
      name: 'Namn', remove_of: 'Ta bort {name}', removed_note: 'Tog bort {name}. Spara utgångarna för att behålla ändringen.', address: 'Adress', set_address: 'Ange adressen',
      dropped: 'Importerad utan adress: inget skickas förrän den är sparad.',
      name_needed: 'Ett namn behövs.', addr_needed: 'En adress behövs.',
      addr_bad: 'Ange en IPv4-adress som 192.168.1.20, ett enkelt namn eller ett namn som slutar på .local.',
      addr_public: 'Bara adresser på det lokala nätverket: 10.x, 172.16–31.x, 192.168.x, 169.254.x eller 127.x.',
      url_bad: 'Ange en hel adress som börjar med http://.', url_cred: 'Inget användarnamn eller lösenord i adressen.',
      int_range: 'Ett heltal från {a} till {b}.', num_range: 'Ett tal från {a} till {b}.', max_rows: 'Högst {n}', missing: 'Saknas: {id}', room: 'Hela rummet', on: 'På', off: 'Av',
      dirty_outputs: 'Utgångar', and: 'och', actions: 'Åtgärder',
      intro_pixels: 'Styrenheterna i projektet som ljusdata skickas till, upp till 40 bilder i sekunden. De läggs till och ändras under Rummet; DMX-armaturer finns under Patch. Art-Net- och sACN-styrenheter svarar inte, så ”Skickar” bekräftar inte att de tar emot. Ett USB-DMX-gränssnitt meddelar när det kopplas ur, men armaturerna bakom det svarar inte heller.',       open_setup: 'Öppna Rummet', px_none: 'Inga enheter i projektet. Lägg till en styrenhet under Rummet.',
      col_dev: 'Namn', col_proto: 'Protokoll', col_addr: 'Adress', col_uni: 'Universum', col_leds: 'Lysdioder', col_live: 'Live',
      p_ddp: 'WLED över DDP', p_artnet: 'Art-Net', p_sacn: 'sACN (E1.31)', p_virtual: 'Virtuell', multicast: 'Multicast', no_addr: 'Ingen adress',
      pps: 'Skickar, {n} paket/s', pps_0: 'Skickar inte', px_virtual: 'Simulerad, inget skickas', edit: 'Ändra', edit_of: 'Ändra {name} under Rummet',
      identify: 'Identifiera', identify_of: 'Identifiera {name}: en limegrön puls i 3 sekunder', identified: '{name} pulserar limegrönt i 3 sekunder.',
      intro_osc: 'OSC-meddelanden över UDP till program som Resolume, TouchDesigner eller QLab. Värden skickas när de ändras, högst 200 meddelanden i sekunden per mål.',
      osc_none: 'Inga OSC-mål. Lägg till ett med adressen och porten som det mottagande programmet lyssnar på.', osc_add: 'Lägg till ett OSC-mål', osc_new: 'OSC-mål {n}',
      port: 'UDP-port', sends: 'Skickar', use_of: 'Skicka till {name}',
      beat: 'Taktslag', show: 'Show', controls: 'Kontroller', groups: 'Grupper', state: 'Läge',
      mps: '{n} meddelanden/s', osc_off: 'Av, inget skickas', osc_nosend: 'Inga meddelanden valda', last_err: 'Senaste felet: {msg}',
      test: 'Skicka ett testmeddelande', test_of: 'Skicka ett testmeddelande till {name}', test_ok: 'Skickade {what} till {name}.',
      ref: 'Meddelanden', r_beat: 'taktslagets nummer vid varje slag; tempot när det ändras', r_show: 'cuens namn; playing, holding eller stopped', r_controls: 'varje kontroll, 0 till 1',
      r_groups: 'varje grupps färg och nivå, 0 till 1, högst 20 i sekunden; id:t room är hela rummet', r_state: 'ljusstyrka, läge och Lugnt',
      intro_midi: 'MIDI från Lightshaders till kontroller och program på den här datorn.',
      ports: 'Utportar', ports_note: 'En port öppnas bara medan den är på här. Datorn kommer ihåg valet, och det gäller direkt.',
      ports_none: 'Inga MIDI-utgångar hittades på den här datorn. En ansluten enhet visas inom några sekunder.', midi_unsupported: 'MIDI-utgångar kräver att Lightshaders körs på Windows.',
      use_port: 'Använd utgången {name}', port_ok: 'Ansluten', port_missing: 'Inte ansluten', port_error: 'Kan inte öppnas', midi_err: 'Kunde inte ändra MIDI-utgången: {msg}',
      feedback: 'Återkoppling till MIDI-kontroller', feedback_note: 'En kontroll som är kopplad till en MIDI-ton eller CC skickar tillbaka sitt läge till utgången med samma namn som ingången, så att padlampor och motorreglage följer med.',
      cues: 'Cuemeddelanden', cues_note: 'Skickas varje gång en show når en cue.', cue_none: 'Inga cuemeddelanden.', cue_add: 'Lägg till ett cuemeddelande', cue_noport: 'Kräver en MIDI-utgång på den här datorn', cue_n: 'Cuemeddelande {n}',
      m_port: 'Port', m_type: 'Meddelande', note: 'Ton', program: 'Programbyte', cc: 'CC', m_channel: 'MIDI-kanal', m_number: 'Nummer', num_cue: 'Cuens plats (första = 0)', num_fixed: 'Fast nummer', m_value: 'Värde',
      port_gone: '{name} (saknas)', port_is_off: 'Porten är av: slå på den under Utportar.', port_is_missing: 'Porten är inte ansluten till den här datorn.', port_needed: 'En port behövs.',
      intro_power: 'Reläer som bryter strömmen till lysdiodernas nätaggregat medan lamporna är släckta. Av sig själv slås en strömbrytare på tidigast 5 sekunder efter att den slogs av, och av tidigast 60 sekunder efter sin senaste ändring. Den slås aldrig av medan en show spelas.',
      pw_none: 'Inga strömbrytare. Lägg till reläet som matar ett nätaggregat.', pw_add: 'Lägg till en strömbrytare', pw_new: 'Strömbrytare {n}',
      kind: 'Typ', shelly1: 'Shelly Gen 1', shelly2: 'Shelly Gen 2 eller senare', tasmota: 'Tasmota', http: 'HTTP-adresser',
      relay: 'Relä', on_url: 'Adress för på', off_url: 'Adress för av', feeds: 'Matar', some_groups: 'Grupper', groups_needed: 'Markera minst en grupp.',
      no_groups: 'Projektet har inga grupper. De görs under Rummet.', off_after: 'Bryt strömmen när lamporna har varit släckta i', warm_up: 'Uppvärmning före intoning', sec: 's', is_min: '= {n} min',
      st_on: 'På', st_off: 'Av', st_unknown: 'Okänt', pend_off: 'Av om {t}', pend_on: 'På om {t}', retry_in: 'Nästa försök om {t}', changed_at: 'Senaste ändring {t}',
      sw_on: 'Slå på', sw_off: 'Slå av', sw_on_of: 'Slå på {name}', sw_off_of: 'Slå av {name}', sw_title: 'Slå av {name}',
      sw_text: 'Lamporna i {groups} blir strömlösa.', sw_room: 'Alla lampor i rummet blir strömlösa.', sw_nothing: 'Dess grupper finns inte längre i projektet. Det som reläet matar blir strömlöst.',
      sw_state: '{name}: {state}', pw_missing: 'En grupp som den matar finns inte längre: {ids}.',
      pw_http: 'HTTP-adresser svarar inte med något läge.', pw_tasmota: 'Tasmota räknar reläer från 1. 0 är alla.',
      addr_one: 'En adress som slutar på .0 eller .255 är inte en enskild enhet.', e_lost: 'Hittas inte på nätverket.', e_refused: 'Den avvisade anslutningen.',
      intro_budget: 'Strömmen som ett nätaggregat kan ge. När en bild kräver mer dämpas budgetens lysdioder i samma bild, och går sedan tillbaka på ungefär en sekund. Strömmen beräknas från värdena per lysdiod, den mäts inte. Det ersätter inte en säkring.',
      bg_none: 'Inga budgetar, så inget begränsas.', bg_add: 'Lägg till en budget', bg_new: 'Budget {n}',
      covers: 'Omfattar', volts: 'Spänning', amps: 'Gräns', ma: 'Lysdiod, fullt vitt', idle: 'Lysdiod, svart',
      full: '{leds}. Vid fullt vitt, strömmen vid svart inräknad: {a} A, {w} W.', full_0: 'Omfattar inga lysdioder.', bg_missing: 'Gruppen finns inte längre, så budgeten begränsar inget. Välj en annan grupp.',
      bg_idle: 'Svarta lysdioder drar ensamma {a} A, mer än gränsen. Budgetens lysdioder hålls svarta, och gränsen överskrids ändå.', over_black: 'Svart, gränsen överskrids ändå',
      amps_of: '≈ {a} A av {b} A', limited: 'Begränsad till {n} % de senaste 10 s', not_limited: 'Begränsar inte',
      intro_sent: 'Det här är en sandlåda: inget lämnar datorn. Nedan står vad som skulle ha skickats, nyast först.', sent_none: 'Inget inspelat för det här urvalet.', sent_gone: 'Inte kvar i inspelningen: nyare meddelanden har ersatt dem.',
      pause: 'Pausa', resume: 'Fortsätt', show_kind: 'Visa', k_all: 'Allt',
      col_time: 'Tid', col_kind: 'Typ', col_to: 'Till', col_what: 'Vad', col_size: 'Byte', col_hex: 'Kanal:värde, eller första byten (hex)',
      phone_on: 'På lamporna: {name}', phone_note: 'Bara status. Utgångar ändras på en bredare skärm.', none: 'Inga',
      net_title: 'Lägg till en Art-Net-, sACN- eller USB-DMX-pixelstyrenhet', net_hint: 'En pixelstyrenhet på nätverket eller på ett USB-DMX-gränssnitt. Placera slingorna under Placering.',       net_hint_office: 'En pixelstyrenhet på nätverket eller på ett USB-DMX-gränssnitt.',       net_office_add: 'På kontoret får slingorna en rak linje som inte går att placera om. När styrenheten läggs till byggs kontorets show om. Om kontoret är på lamporna börjar effekten om.',
      net_office_edit: 'När pixlarna per slinga ändras byggs kontorets show om. Om kontoret är på lamporna börjar effekten om.',
      net_multi: 'Multicast går oftast till alla enheter på nätverket och gör WiFi långsammare. Med en adress undviks det.',
      net_dropped: 'Importerad utan sin adress: inget skickas förrän styrenheten sparas här. Tom adress betyder multicast.',
      net_name_ph: 't.ex. Barens nod', net_add: 'Lägg till styrenheten', net_save: 'Spara styrenheten', cancel: 'Avbryt', net_proto: 'Protokoll',
      net_addr_artnet: 'IP-adress eller namn', net_addr_sacn: 'IP-adress (tomt = multicast)', net_noaddr: 'Inget skickas förrän en adress är sparad.',
      net_uni: 'Första universum', net_ch: 'Första DMX-kanal', net_pixel: 'Kanalordning', net_fp: 'Kanaler per pixel', net_prio: 'Prioritet (1–200)',
      net_strips: 'Pixlar per slinga', net_strips_hint: 'Ett tal per slinga, med kommatecken emellan: 170, 170, 60.', dim_first: '{p} (dimmer först)',
      strips_bad: 'Heltal från 1 till 4096, med kommatecken emellan.', strips_many: 'Högst 64 slingor.', uni_1: 'Universum {a}', uni_n: 'Universum {a}–{b}',
      range: '{uni}, slutar på kanal {ch}. {strips}, {px}.', strip_1: '1 slinga', strip_n: '{n} slingor', range_bad: 'Universumen visas när fälten är ifyllda.',
      uni_over: 'Pixlarna går förbi universum {max}.', ch_room: 'En pixel får inte plats mellan kanal {ch} och kanal 512.',
      saved_net: '{name} är sparad.', added_net: 'La till {name}.', net_meta_1: 'universum {a}', net_meta_n: 'universum {a}–{b}',
      err_mark: 'Fel', not_saved: 'Inte sparad än.', px_wled: 'Skickar inte: läget är WLED:s eget', px_black: 'Skickar svart: läget är WLED:s eget',
      led_1: '1 lysdiod', led_n: '{n} lysdioder', px_1: '1 pixel', px_n: '{n} pixlar',
      st_off_lit: 'Av medan lamporna är tända', by_hand: 'Avslagen för hand, tills lamporna släcks och tänds nästa gång',
      sup_in: 'Nätaggregat {name}: på om {t}. Dess lampor är mörka till dess.', sup_now: 'Nätaggregat {name}: slås på. Dess lampor är mörka till dess.',
      sup_hand: 'Nätaggregat {name} slogs av för hand. Det är av tills lamporna släcks och tänds nästa gång.', sup_off: 'Nätaggregat {name} är av medan lamporna är tända.',
      bg_wled: 'Begränsas inte: WLED:s eget läge', bg_pick: 'Välj vad den omfattar', bg_pick_needed: 'Välj rummet eller en grupp.', bg_strip: 'En enda slinga: gör en grupp under Rummet > Grupper',
      e_noanswer: 'Den svarade inte.', e_nostate: 'Den svarade inte om den är på eller av.', e_told: 'Den skulle slås {a}, men svarar att den är {b}.', w_on: 'på', w_off: 'av',
      e_password: 'Den kräver ett lösenord, och det kan Lightshaders inte ange.', e_status: 'Anropet misslyckades: den svarade {a}.', e_call: 'Anropet misslyckades: {a}.',
      e_overlap: 'Använder samma kanaler som {a}: ändra universum eller kanal.', e_fx_stuck: '”{a}” kan inte flyttas: {b} Ta bort den, eller ge den en profil igen.', e_both_send: '”{a}” och ”{b}” skickar båda till {c}: den här utgången från ”{d}” skickar inget.', e_both_usb: '”{a}” och ”{b}” använder båda USB-gränssnittet på {c}: den här utgången från ”{d}” skickar inget.', set_port: 'Ange porten', e_two_outs: '{a}: två av dess utgångar skickar till samma universum ({b}).', e_uni_noaddr: 'Universumet ”{a}” skickar inget: ange adressen.', e_uni_noport: 'Universumet ”{a}” skickar inget: ange porten.', e_no_uni: 'Universumet finns inte: välj ett av projektets universum (Utgångar › Patch).', e_entry_ch: 'Post {a}: första kanalen måste vara ett heltal från 1 till 512.', e_entry_broken: 'Post {a}: ”{b}” är trasig: {c} Ge den ett universum och en kanal igen, eller ta bort den.', e_dev_unread: 'Dess post i devices.json kan inte läsas (ändrad för hand?).', e_px_noaddr: 'Universumet ”{a}” har ingen adress än, så pixlarna skulle inte skicka något: skicka protokoll och adress (ip, eller port för USB DMX) med pixelordningen.', e_rng_nodim: '{a}: kanal {b} ({c}): den har strobe-, rotations- eller andra intervall men inget dimmerintervall, så en effekt skulle köra den genom dem. Ge den ett dimmerintervall (värdena som ställer ljusstyrkan), eller använd ett annat attribut för kanalen.', e_rng_home: '{a}: kanal {b} ({c}): den har varken öppet intervall eller dimmerintervall, och dess hemvärde ({d}) ligger i ett strobe-, rotations- eller annat intervall, så den skulle blinka medan den lyser. Ge den ett öppet intervall.', e_rng_dark: '{a}: kanal {b} ({c}): den är armaturens enda sätt att bli mörk men har inget stängt intervall (och inget dimmerintervall), så den skulle fortsätta lysa. Ge den ett stängt intervall.', e_prof_kb: '{a}: dess kanaler tar {b} kB, högst 32 kB (intervallens namn räknas).', e_prof_big: 'Armaturprofilerna är för stora (högst 2 MB).', e_imp_same: '”{a}” och ”{b}” använder samma kanaler i {c}. Filen har inga adresser, så den säger inte om de satt på samma {d}: om inte, ge en av dem ett eget universum (Utgångar › Patch).', w_node: 'nod', w_interface: 'gränssnitt', w_fprof: 'Armaturprofilen ”{a}”', w_prof: 'Profilen ”{a}”', w_fx: 'Armaturen ”{a}”', e_send: 'Kunde inte skicka: {a}', e_public: '{a} är inte på det lokala nätverket.',
      e_leads: '{a} leder till {b}, som inte är på det lokala nätverket: inget skickas.', e_name: '{a} hittades inte på nätverket.',
      e_bg_gone: 'Gruppen finns inte längre, så budgeten begränsar inget. Välj en annan grupp.', e_bg_stays: 'Gruppen finns inte längre. Gränsen gäller lysdioderna den hade tills Lightshaders startas om. Välj en annan grupp.',
      e_pw_gone: 'Grupperna som den matar finns inte längre, så den slår inte av eller på något av sig själv. Välj andra.', e_uni: 'Projektet använder fler än 256 universum: inget skickas till den här enheten.',
      e_same: 'Skickas till samma enhet som {a}, på en annan adress: ge båda samma adress.',
      e_file: 'Filen med utgångarna går inte att läsa. De senast sparade utgångarna används.', e_file_cap: 'Filen med utgångarna går inte att läsa, och det finns ingen kopia. Lamporna hålls på ungefär 20 % tills utgångarna sparas igen.',
      e_part: 'En del av filen med utgångarna är ogiltig och används inte: {a}', e_part_last: 'En del av filen med utgångarna är ogiltig. Där används de senast sparade utgångarna: {a}',
      e_part_cap: 'En budget i filen med utgångarna är ogiltig, och det finns ingen kopia. Lamporna hålls på ungefär 20 % tills utgångarna sparas igen: {a}',
      e_no_osc: 'OSC-målet finns inte (spara det först).', e_no_sw: 'Strömbrytaren finns inte (spara den först).',
      e_both: 'Universum {a} skickas både till en adress och med multicast: en styrenhet som får båda kan flimra.', e_sw_left: 'Strömbrytaren är inte på lamporna längre.',
      e_groups_cap: 'Filen med grupperna går inte att läsa, så en budget vet inte vilka lysdioder den gäller. Lamporna hålls på ungefär 20 % tills grupperna sparas igen.',
      e_use_cap: 'Utgångarna går inte att använda (se loggen). Lamporna hålls på ungefär 20 %.',
      conflict: 'Utgångarna har sparats någon annanstans, i en annan flik eller på en annan dator. Dina ändringar kan inte sparas över dem. När de sparade utgångarna laddas ersätts dina ändringar.',
      conflict_go: 'Ladda de sparade utgångarna', conflict_loaded: 'De sparade utgångarna är laddade.', file_save: 'När du sparar ersätts filen',
      fb_1: 'Slå på kontrollerns ingång under {link}.', fb_1l: 'Ingångar > MIDI', fb_2: 'Slå på utgången med samma namn under Utportar.', fb_3: 'Koppla en kontroll till padden eller reglaget med Lär in under {link}.', fb_3l: 'Ingångar > Kontroller',
      all_zero: 'Alla kanaler 0',
      net_spare: 'De första {n} av de {fp} kanalerna styr pixeln. De andra skickas som 0, så en armatur med dimmern efter färgerna förblir mörk. DRGB är för en dimmer först.',
      net_used: '{n} av {max} universum används i projektet.', net_many: 'Projektet skulle använda {n} universum. Högst {max}.', net_ch_meta: 'kanal {n}',
      ask_form: 'Släng ändringarna i {name}?', ask_form_text: 'Styrenhetens formulär har ändringar som inte är sparade.',
      use_budget: 'budgeten {name}', use_power: 'strömbrytaren {name}', uses: 'Under Utgångar används den av {list}.',
      uses_budget: 'En budget utan sin grupp begränsar inget när Lightshaders har startats om.', uses_power: 'En strömbrytare vars alla grupper är borta slår inte av eller på något av sig själv.',
      mps_1: '1 meddelande/s',
      e_bg_none: 'Gruppen har inga lysdioder, så budgeten begränsar inget. Välj en annan grupp eller lägg till lysdioder i den.', e_pw_none: 'Grupperna som den matar har inga lysdioder, så den slår inte av eller på något av sig själv. Välj andra eller lägg till lysdioder i dem.',
      not_kept: 'värdena finns inte kvar',
      // DMX-armaturer: patchen, profiler, flera på en gång (fas 9)
      sec_patch: 'Patch',
      intro_patch: 'Projektets DMX-armaturer och universumen de skickas i. Effekten styr varje armaturs dimmer, färgkanaler, slutare och färghjul från färgen där den sitter i rummet (Rummet > Placering). Alla andra attribut (pan, tilt, gobo, zoom …) håller värdet som ställs här, annars profilens hemvärde.',             pt_used: '{n} av 512 kanaler används', pt_noaddr: 'ingen adress', pt_noport: 'ingen port', re_same_1: 'Den ligger redan där.', st_broken: 'Trasig', e_entry_noprof: 'Post {a}: ”{b}”: dess profil finns inte i projektet: välj en.', e_move_noprof: '”{a}” kan inte flyttas: dess profil finns inte i projektet. Välj en, eller ta bort den.', add_ask_none_1: 'Inget universum har plats för den: lägg till ett universum för den.', add_next_none_1: 'ingen i det här universumet (lägg till ett universum)', no_addr_l: 'ingen adress', add_ask_next_1: 'Första lediga plats är {uni}, kanal {ch}.', fxe_title: 'Armaturer', fxe_1: '1 armatur: {what}', fxe_n: '{n} armaturer: {what}', fxe_no_universe: 'universumet finns inte', fxe_no_universe_n: 'universumet finns inte', fxe_no_profile: 'profilen saknas', fxe_no_profile_n: 'profilen saknas', fxe_overlap: 'överlappande kanaler', fxe_overlap_n: 'överlappande kanaler', fxe_broken: 'trasig', fxe_broken_n: 'trasiga', fx_del_t1: '{list}. Den försvinner från projektet med sin placering under Placering och sin plats i grupper. Det går inte att ångra.', add_ask_th1: 'De skulle använda kanaler som {list} redan använder, och armaturen på de kanalerna markeras som överlappande. {next}', add_ask_t1: 'Den skulle använda kanaler som {list} redan använder, och armaturerna på de kanalerna markeras som överlappande. {next}', add_ask_t1h1: 'Den skulle använda kanaler som {list} redan använder, och armaturen på de kanalerna markeras som överlappande. {next}', e_no_fprof: 'Ingen sådan armaturprofil: spara den under Armaturer först.', r_uni: 'ange armaturens universum (dess id, u-…).', r_first: 'den första kanalen måste vara ett heltal från 1 till 512.', r_cells: 'en armatur är en slinga med {a} lysdioder (dess celler).', r_cells_1: 'en armatur är en slinga med 1 lysdiod (dess celler).', r_fit: 'dess {a} kanaler får inte plats från kanal {b} till 512. Börja på kanal {c} eller lägre.', r_noprof_file: 'dess profil finns inte i filen.', e_json_now: 'Projektets {a} går inte att läsa just nu (har ett annat program den öppen?). Inget ändrades: försök igen om en stund.', e_json_dev: 'Projektets devices.json går inte att läsa. Försök igen om en stund; om den har ändrats för hand, rätta den först.', e_json_bad: 'Projektets {a} går inte att läsa ({b}). Rätta eller ta bort den först.', e_json: 'Projektets {a} går inte att läsa.', w_json_open: 'har ett annat program den öppen?', w_json_hand: 'ändrad för hand?', r_prof: 'ange armaturens profil (dess id).', r_prof_chans: '”{a}” är inte en inbyggd profil, så ange också dess kanaler.', e_fx_why: 'Armaturen ”{a}”: {b}', st_dark: 'Förblir mörk', e_areas_lost: '{a} av projektets spärrade områden går inte att läsa: märk ut det som saknas igen i Rummet › Spärrade områden.', e_kept: '{a} Den behålls och skickar inget: laga eller ta bort den i Utgångar › Patch.', e_kept_more: '{a} armaturer till kan inte heller användas: de behålls och skickar inget (Utgångar › Patch).', w_shut_closed: 'Dess slutare hålls stängd, så den förblir mörk: slutarens hemvärde ligger i ett strobeintervall. Ge slutaren ett öppet intervall.', val_noprof: 'Hållna värden finns när en profil är vald.', st_noprof: 'Profilen saknas', pt_noprof: 'Dess profil finns inte i projektet: välj en.', uni_users: 'Används av {n} armaturer: flytta dem först', uni_users_1: 'Används av 1 armatur: flytta den först', fx_w_1: '1 kanal', prof_width_1: '1 kanal totalt.', prof_users_1: 'Används av 1 armatur', fx_room_1: 'Armaturens kanal får inte plats mellan kanal {ch} och kanal 512.', re_room_1: '{name} får inte plats: dess kanal {ch} ligger efter 512.', add_overlap_1: 'Steg 0 gör att armaturerna delar sin kanal.', st_choose: 'Välj en profil', pt_choose: 'Dess kanaler hålls på 0 tills en profil väljs.', pf_none: 'Ingen profil', re_pack: 'Utan steg börjar varje armatur direkt efter den förra.', add_ask_q1: 'Lägga till en armatur som delar kanaler?', add_ask_q: 'Lägga till {n} armaturer som delar kanaler?', add_ask_t: 'De skulle använda kanaler som {list} redan använder, och armaturerna på de kanalerna markeras som överlappande. {next}', add_ask_next: 'Första lediga plats för alla är {uni}, kanal {ch}.', add_ask_none: 'Inget universum har plats för alla i en följd: lägg till ett universum för dem, eller lägg till färre.', add_ask_go: 'Lägg till ändå', val_gone: 'En armatur i urvalet togs bort någon annanstans. Tabellen visar patchen som den är nu.', fx_kbd: 'I tabellen: piltangenterna flyttar, mellanslag markerar, Skift med en pil utökar, Ctrl+A markerar alla, Enter går till urvalet.', uni_more: 'Visa alla {n} universum', uni_less: 'Visa de första {n}', prof_view: 'Visa', prof_view_of: 'Visa {name}', prof_close: 'Stäng', prof_view_t: 'Inbyggd: den kan inte ändras här. Kopiera den för att göra en egen version.', ph_ch: 'Kanal', ph_type: 'Typ', ph_home: 'Hem/värde', ph_name: 'Namn', rng_btn_of: 'Intervall för {name}, {n}', rng_view: 'Intervall', add_uni_hint: 'Armaturer läggs till i ett universum: lägg till ett ovan först.', out_dropped_note: 'Importerad utan adress, så den skickar inget förrän formuläret sparas. Sparad skickar den till adressen som anges här; sACN utan adress skickar med multicast.', uni_changed: 'Patchen ändrades någon annanstans och visas som den är nu.', st_shared: 'Delad', st_overlap: 'Överlapp', st_nouni: 'Inget universum', st_noout: 'Skickas inte', st_err: 'Fel', pt_multi: 'multicast',
      pt_bar: 'Kanal 1 till 512 i {uni}: {list}',       col_profile: 'Profil', col_state: 'Läge', pt_cells: '{name}, {n} celler',
      pt_shared: 'Delad med {list}: samma universum, första kanal, kanaler, celler och värden, så de körs som en armatur (den högsta av varje färg gäller).',       pt_overlap: 'Delar kanaler med {list}. Ändra universum eller första kanal.', pt_ok: 'OK',
      pt_leg: 'Förklaring', pt_leg_fx: 'Armatur', pt_leg_px: 'Pixelstyrenhet', pt_leg_over: 'Kanaler som används två gånger',
      pt_old: 'Den här Lightshaders-servern har inga armaturprofiler än.', pt_err: 'Patchen kan inte laddas: {msg}',
      add_title: 'Lägg till armaturer', add_hint: 'Armaturer med samma profil, en efter en från första kanalen, med namnen {name} 1, {name} 2 och så vidare, utan placering. En som inte får plats i resten av universumet hamnar på kanal 1 i nästa universum i listan. Ställ varje armatur i det DMX-läge profilen beskriver (7-kanalsläge för en profil med 7 kanaler).',             add_hits: 'Delar kanaler med {list}. Första lediga plats: {next}.', add_next: 'kanal {ch}', add_next_none: 'ingen i det här universumet för alla (lägg till ett universum, eller lägg till färre armaturer)',       add_profile: 'Profil', add_count: 'Antal', add_step: 'Steg (kanaler)', add_name: 'Namn', add_go: 'Lägg till armaturer', add_busy: 'Lägger till …',
      add_range: '{first} till {last}: {uni}, {chs}.', add_range_1: '{first}: {uni}, {chs}.', chs: 'kanal {a} till {b}', chs_one: 'kanal {a}', add_range_n: '{first} till {last}: {u1} kanal {a} till {u2} kanal {b}.',       add_overlap: 'Ett steg mindre än profilens {n} kanaler gör att armaturerna delar kanaler.', add_zero: 'Steg 0: alla armaturer på samma adress (delade).',
      add_done: '{n} armaturer tillagda.', add_done_1: '1 armatur tillagd.', add_many: 'Högst {n} armaturer till får plats i projektet ({max} totalt).', add_full: 'Projektet har {n} armaturer, det högsta antalet.',       add_count_bad: 'Ett heltal från 1 till {n}.', add_step_bad: 'Ett heltal från 0 till 512.', add_step_ph: '{n}',       prof_title: 'Armaturprofiler', prof_hint: 'De inbyggda profilerna är generiska. Kontrollera kanallistan i armaturens manual, för det DMX-läge den är inställd på. En egen profil i projektet listar varje kanal i DMX-ordning; ändras den ändras armaturerna som använder den. Kopiera gör en egen profil av vilken som helst av dem.',       prof_builtin: 'Inbyggda', prof_own: 'Projektets egna', prof_none: 'Inga än.', prof_add: 'Ny profil', prof_edit: 'Ändra', prof_edit_of: 'Ändra profilen {name}',
      prof_del: 'Ta bort', prof_del_of: 'Ta bort profilen {name}', prof_del_q: 'Ta bort profilen {name}?', prof_del_t: 'Ingen armatur använder den. Det går inte att ångra.',
      prof_saved: 'Profilen {name} sparad.', prof_saved_n: 'Profilen {name} sparad. {n} armaturer ändrades med den.', prof_saved_1: 'Profilen {name} sparad. 1 armatur ändrades med den.', prof_deleted: 'Profilen {name} borttagen.', prof_used_1: 'Profilen {name} används av {list}. Ge den armaturen en annan profil först.', prof_used: 'Profilen {name} används av {list}. Ge de armaturerna en annan profil först.',
      prof_new: 'Profil {n}', prof_name: 'Namn', prof_cells: 'Celler', prof_cells_hint: 'En LED-ramp med flera celler upprepar sina färgkanaler en gång per cell; dimmern och fasta värden finns en gång. Utan färgkanaler (ett dimmerpack, en ramp med bara vitt) upprepas dimmern en gång per cell.',
      prof_chans: 'Kanaler i DMX-ordning', prof_ch_add: 'Lägg till en kanal', prof_ch: 'Kanal {n}', prof_val: 'Värde', prof_label: 'Etikett', prof_up: 'Flytta kanal {n} uppåt', prof_down: 'Flytta kanal {n} nedåt',
      prof_rm: 'Ta bort kanal {n}', prof_save: 'Spara profilen', prof_width: '{n} kanaler totalt.', prof_max: 'Högst {n} profiler.', prof_val_bad: '0 till 255.', prof_cells_bad: 'Ett heltal från 1 till 512.',
      prof_twice: '{x} finns två gånger.', prof_wide: 'Högst 512 kanaler totalt.', prof_fine: 'En finkanal behöver också sin kanal för {x}.',
      prof_apart: 'Med celler kommer färgkanalerna direkt efter varandra (utan färger: dimmern och dess finkanal).',
      ch_fixed: 'Fast värde', ch_fine: '{x} fin', ch_fixed_v: 'Fast {v}', ch_fixed_nv: '{name} {v}',
      lv_dimmer: 'Dimmer', lv_red: 'Röd', lv_green: 'Grön', lv_blue: 'Blå', lv_white: 'Vit', lv_amber: 'Bärnsten', lv_uv: 'UV', lv_cyan: 'Cyan', lv_magenta: 'Magenta', lv_yellow: 'Gul',
      pf_dimmer: 'Dimmer', pf_rgb: 'RGB', pf_rgbw: 'RGBW', pf_rgba: 'RGBA', pf_rgbaw: 'RGBAW', pf_rgbwauv: 'RGBWAUV', pf_drgb: 'Dimmer + RGB', pf_rgbd: 'RGB + dimmer',
      pf_drgbs: 'Dimmer + RGB + strobe', pf_drgbws: 'Dimmer + RGBW + strobe', pf_cmy: 'CMY', pf_gone: 'Profilen {id} (finns inte)',
      pf_par7: 'Dimmer + RGB + strobe, läge, hastighet (7 kan.)', pf_par8: 'Dimmer + RGBW + strobe, läge, hastighet (8 kan.)',
      // styrenhetsformuläret: pixlar eller en armatur
      net_profile: 'Profil',       fx_room: 'Armaturens {n} kanaler får inte plats mellan kanal {ch} och kanal 512.',       net_fx_meta: '{profile}, kanal {n}',
      net_fix_save: 'Spara armaturen',             // USB DMX (fas 10): ett universum ut genom ett USB-gränssnitt
      p_usbdmx: 'USB DMX', set_port: 'Välj gränssnittet', net_usbkind: 'Gränssnitt', net_port_ftdi: 'FTDI-serienummer', net_port_com: 'COM-port',
      k_opendmx: 'Open DMX (FTDI)', k_enttec: 'Enttec DMX USB Pro eller kompatibel', usb_uni: 'Ett universum: 512 kanaler, startkod 0.',
      usb_found: 'Anslutna: {list}.', usb_none_ftdi: 'Inget FTDI-gränssnitt hittades på den här datorn.', usb_none_com: 'Ingen COM-port hittades på den här datorn.',
      usb_in_use: '{name}, används av ett annat program', usb_ours: '{name}, används av Lightshaders', usb_again: 'Leta igen', usb_docs: 'USB DMX i dokumentationen',
      usb_fake: 'Sandlåda: gränssnitten är simulerade.', usb_loading: 'Letar efter USB-gränssnitt…', usb_err: 'USB-gränssnitten går inte att lista: {msg}',
      usb_port_needed: 'Välj gränssnittet.', usb_serial_bad: 'Ett FTDI-serienummer har 1 till 16 bokstäver och siffror.', usb_com_bad: 'En COM-port från COM1 till COM256.',
      usb_serial_com: 'Open DMX öppnas med sitt FTDI-serienummer, inte med en COM-port.', net_usb_dropped: 'Importerad utan gränssnitt: inget skickas förrän ett är valt och sparat här.',
      usb_fps: 'Skickar, {n} DMX-bilder/s',
      k_opendmx_s: 'Open DMX', k_enttec_s: 'Enttec Pro', usb_room: 'Pixlarna behöver mer än ett universum, och ett USB-DMX-gränssnitt skickar ett (512 kanaler).',       e_usb_driver: 'FTDI:s D2XX-drivrutin är inte installerad. Så installeras den: Dokumentation > Utgångar > USB DMX.', e_usb_win: 'USB DMX kräver att Lightshaders körs på Windows.',
      e_usb_missing: '{a} är inte ansluten. Lightshaders försöker igen var {b}:e sekund.', e_usb_busy: '{a} används av ett annat program. Lightshaders försöker igen var {b}:e sekund.',
      e_usb_lost: '{a} försvann (urkopplad?). Lightshaders försöker igen var {b}:e sekund.', e_usb_kind: 'Skickas till samma USB-gränssnitt som {a}, som en annan gränssnittstyp: ge båda samma typ.',
      // Patch (fas 14a): universum, armaturtabellen, hållna värden, monitorn, attributkanaler
      uni_title: 'Universum', uni_hint: 'Ett universum är 512 DMX-kanaler. Varje bild fylls det en gång och skickas till var och en av dess utgångar (1 till 4): Art-Net, sACN eller ett USB-DMX-gränssnitt. Namnet öppnar dess monitor.',
      uni_none: 'Inga universum än. Lägg till ett, och sedan armaturer i det.', uni_add: 'Lägg till ett universum', uni_add_go: 'Lägg till universumet', uni_save: 'Spara universumet', uni_new: 'Universum {n}',
      uni_edit_of: 'Ändra {name}', uni_del_of: 'Ta bort universumet {name}', uni_used: 'Används av {n} armaturer: flytta dem först',
      uni_used_1: 'Universumet {name} används av {list}. Flytta den armaturen till ett annat universum först.', uni_used_n: 'Universumet {name} används av {list}. Flytta de armaturerna till ett annat universum först.',
      uni_del_q: 'Ta bort universumet {name}?', uni_del_t: 'Ingen armatur använder det. Dess utgångar slutar skicka.', uni_deleted: '{name} borttaget.', uni_saved: '{name} sparat.', uni_added: 'La till universumet {name}.',
      uni_noout: 'Inga utgångar: inget skickas.', uni_px: 'Pixelstyrenhet', uni_clash: 'Skickar inget: universumet {name} skickar till samma adress och universumnummer.',
      uni_same_name: 'Ett annat universum har det här namnet.', uni_fx_1: '1 armatur', uni_fx_n: '{n} armaturer', uni_gone: '{id} (saknas)',
      uni_outs: 'Utgångar', uni_outs_hint: 'Varje utgång får samma 512 kanaler. sACN utan adress skickas med multicast.',
      out_n: 'Utgång {n}', out_rm: 'Ta bort utgång {n}', out_add: 'Lägg till en utgång', out_uni: 'Universumnummer', out_twice: 'Utgång {n} skickar redan hit.', out_clash: 'Universumet {name} skickar redan hit.',
      out_noaddr: 'Ingen adress: utgången skickar inget.', out_noport: 'Ingen port: utgången skickar inget.', out_dropped: 'Importerad utan adress: den skickar inget förrän en adress är angiven.', out_dropped_usb: 'Importerad utan gränssnitt: den skickar inget förrän ett är valt.',
      pt_bar_n: '{n} enheter', pt_nouni: 'Dess universum {id} finns inte: inget skickas för den.', pt_noout: 'Dess universum har ingen utgång med adress: inget skickas.', and_more: 'och {n} till',
      mon: 'Monitor', mon_open_of: 'Monitor för {name}', mon_title: 'Monitor: {name}', mon_close: 'Stäng monitorn', mon_own: 'Öppna monitorn i ett eget fönster', mon_grid: 'DMX-kanal 1 till 512 i {name}',
      mon_help: 'Peka på en kanal för att se dess värde, ägare och attribut. Med tangentbordet: välj rutnätet och använd piltangenterna.', mon_live: 'Live', mon_off: 'Inte på lamporna',
      mon_nothing: 'Inget är patchat i det här universumet.', mon_info: 'Kanal {ch}: {v}', mon_free: 'ledig', mon_cell: 'cell {n}', mon_px: 'pixel {n}, {c}', mon_old: 'Den här Lightshaders-servern har ingen universummonitor än.',
      fx_title: 'Armaturer', fx_filter: 'Filtrera armaturerna', fx_filter_ph: 'Filtrera: namn, profil, universum, värde',
      fx_count_1: '1 armatur', fx_count: '{n} armaturer', fx_count_f: '{n} av {all} armaturer', fx_sel: '{n} valda', fx_sel_1: '1 vald', fx_sel_all: 'Välj alla', fx_sel_none: 'Välj ingen',
      fx_sel_col: 'Vald', fx_sel_of: 'Välj {name}', fx_sort_by: 'Sortera efter {col}', fx_none: 'Inga armaturer än. Lägg till dem nedan.', fx_none_uni: 'Inga armaturer än. Lägg till ett universum, och sedan armaturer nedan.',
      fx_nohit: 'Ingen armatur matchar filtret.', fx_page: '{r} av {n}', fx_prev: 'Föregående', fx_next: 'Nästa', fx_home: 'Hem',
      fx_sel_n: '{n} armaturer valda', fx_sel_clear: 'Töm urvalet', fx_w: '{n} kanaler', fx_profs_n: '{n} profiler', fx_unis_n: '{n} universum',
      fx_del_1: 'Ta bort armaturen', fx_del: 'Ta bort {n} armaturer', fx_del_q1: 'Ta bort {name}?', fx_del_q: 'Ta bort {n} armaturer?',
      fx_del_t: '{list}. Var och en försvinner från projektet med sin placering under Placering och sin plats i grupper. Det går inte att ångra.',
      fx_deleted_1: 'Tog bort {name}.', fx_deleted: 'Tog bort {n} armaturer.', del_busy: 'Tar bort …',
      col_uni_addr: 'Adress', col_values: 'Hållna värden',
      fx_line_1: '1 DMX-armatur är patchad under Utgångar.', fx_line: '{n} DMX-armaturer är patchade under Utgångar.', fx_line_go: 'Öppna Patch', px_none_fx: 'Inga pixelstyrenheter i projektet.',
      re_title_1: 'Adress', re_title: 'Adressera om', re_uni: 'Universum', re_first: 'Första kanal', re_uni_pick: 'Välj ett universum', re_uni_needed: 'Välj ett universum.',
      re_room: '{name} får inte plats: dess {n} kanaler från kanal {ch} går förbi 512.', re_range_1: '{first}: {uni}, {chs}.',
      re_range: '{first} till {last}, i tabellens ordning: {uni}, {chs}.', re_self: 'Armaturer i urvalet skulle överlappa varandra: {list}.', re_hits: 'Delar kanaler med {list}.', re_same: 'De ligger redan där.',
      re_go_1: 'Flytta', re_go: 'Adressera om', re_busy: 'Flyttar …', re_done_1: '1 armatur flyttad.', re_done: '{n} armaturer flyttade.',
      eff: 'Effekter får rikta den', eff_n: 'Effekter får rikta dem', eff_on: 'Effekter får rikta: {n}', eff_off: 'Effekter riktar inte längre: {n}',
      val_title: 'Hållna värden', val_hint: 'Pan, tilt, gobo och de andra hållna attributen skickar det här värdet i varje bild, även när lamporna är släckta. Hem är profilens värde, som gäller så länge en armatur inte har ett eget. Programmeringen, ett ljusläge eller en effekt som riktar tar över så länge den är på.',
      val_none_1: 'Profilen har inga hållna attribut (pan, tilt, gobo och så vidare).', val_none: 'Profilerna har inga hållna attribut (pan, tilt, gobo och så vidare).', val_none_home: 'Inget att ställa in här. Skickas alltid med sitt hemvärde: {list}.',
      val_some: '({n} av {all})', val_mixed: 'Blandat', val_num: '{name}, DMX-värde från 0 till {max}', val_bad: '{name}: ett heltal från 0 till {max}.',
      val_menu: '{name}: ett intervall', val_between: 'Mellan intervallen', val_home: 'Hem {v}', val_home_of: 'Tillbaka till hemvärdet för {name}, {v}', val_set: '{name} satt till {v}.', val_set_home: '{name} är tillbaka på sitt hemvärde.',
      add_no_uni: 'Bara {n} får plats innan det sista universumet i listan är fullt. Lägg till ett universum för resten.', add_uni_first: 'Lägg till ett universum först.', add_uni_none: 'Inga universum',
      prof_first: 'Spara eller avbryt profilen du redigerar först.', imp_btn: 'Importera en armaturfil', imp_hint: 'Tillverkarens GDTF-fil (.gdtf), till exempel från gdtf-share.com (gratis konto), eller en QLC+-definition (.qxf), som open-fixture-library.org kan göra. Filen läses på den här datorn; inget sparas förrän du lägger till en profil.', imp_link: 'Importera en profil från en armaturfil',
      imp_busy: 'Läser {file} …', imp_mode: 'Läge', imp_mode_o: '{name} · {n} kanaler', imp_mode_1: '{name} · 1 kanal', imp_mode_bad: '{name} (går inte att använda)', imp_gdtf: 'GDTF-fil', imp_qxf: 'QLC+-definition',
      imp_modes_n: '{n} lägen', imp_modes_1: '1 läge', imp_left: 'Filen har {n} lägen till, som inte visas.', imp_none: 'Inget av lägena går att använda.', imp_why: 'Läget går inte att använda: {why}',
      imp_notes: 'Vad som översattes, kanal för kanal ({n})', imp_en: 'På engelska, som filläsaren skriver det.', imp_add: 'Lägg till profilen', imp_other: 'Välj en annan fil', imp_close: 'Stäng',
      imp_done: 'Profilen {name} tillagd. Den är vald under Lägg till armaturer; en armatur som redan är patchad får den under Profil på sin egen rad.', imp_cells: 'En grupp cellkanaler, upprepad för {n} celler.', imp_big: 'Filen är för stor (högst 64 MB).', imp_empty: 'Filen är tom.',
      ph3_title: 'Rörelse och stråle', ph3_hint: 'Används för att rita armaturen i 3D-vyn, för att rikta den och för spärrade områden. Lämna ett fält tomt för värdet som visas i det (–: okänt).',
      ph3_pan0: 'Pan vid 0', ph3_pan1: 'Pan vid max', ph3_tilt0: 'Tilt vid 0', ph3_tilt1: 'Tilt vid max', ph3_zoom0: 'Stråle vid zoom 0', ph3_zoom1: 'Stråle vid max zoom', ph3_beam: 'Strålvinkel', ph3_speed0: 'Panhastighet', ph3_speed1: 'Tilthastighet', ph3_bad_s: 'Grader i sekunden, från {a} till {b}.', ph3_unknown: '–',
      ph3_bad: 'Grader från {a} till {b}.', ph3_both: 'Ange båda ändarna, eller ingen.', ph3_both_s: 'Ange båda hastigheterna, eller ingen.', ph3_head: 'Axlarnas och linsens platser kommer från armaturfilen.',
      ph3_pan: 'pan {a}° till {b}°', ph3_tilt: 'tilt {a}° till {b}°', ph3_zoom: 'stråle {a}° till {b}°', ph3_beam_s: 'stråle {a}°', ph3_sum: 'Rörelse och stråle: {list}.',
      e_ff_not: 'Det är ingen armaturfil: välj en GDTF-fil (.gdtf) eller en QLC+-definition (.qxf).', e_ff_nodesc: 'Det är ingen GDTF-fil: den saknar description.xml.', e_ff_zip: 'GDTF-filen går inte att packa upp: den är skadad eller krypterad.',
      e_ff_big: 'Filens beskrivning är för stor att läsa (högst {a} MB).', e_ff_enc: 'Filens teckenkodning ({a}) stöds inte: spara den som UTF-8.', e_ff_text: 'Filens text går inte att läsa: den är inte giltig UTF-8.', e_ff_many: 'Filen har för många element.',
      e_ff_dtd: 'Filen deklarerar en egen dokumenttyp, som inte läses.', e_ff_xml: 'Filens XML är trasig på rad {a}, kolumn {b}.', e_fm_none: 'det har inga kanaler.', e_fm_valid: 'beskrivningen av det är inte giltig.', w_mode: 'läget', e_fm_many: 'det har för många kanaler ({a}); ett universum har {b}.',
      e_fm_breaks: 'det patchas på {a} skilda adresser (DMX breaks), vilket Lightshaders inte stöder. Välj ett läge med en adress.', e_fm_deep: 'filen beskriver armaturens delar i för många nivåer, eller för många delar.', e_fm_chan: 'filen nämner en kanal som inte finns i den.', e_ff_slow: 'Filen tar för lång tid att läsa (över {a} s).', e_ff_valid: 'Filen går inte att läsa: innehållet är inte giltigt.',
      e_ff_modes: 'Filen har inga DMX-lägen.', e_ff_type: 'GDTF-filen har ingen armaturtyp.',
      prof_copy: 'Kopiera', prof_copy_of: 'Kopiera profilen {name}', prof_copy_name: '{name} (kopia)', prof_users: 'Används av {n} armaturer', prof_empty: 'Lägg till minst en kanal.',
      prof_home: 'Hemvärde', prof_home_ph: 'hem {v}', prof_home_bad: 'Hem: ett heltal från 0 till {max}.', prof_ranges_max: 'Högst {n} intervall på {x}.',
      prof_attr_hint: 'Dimmer och färger är nivåer från effekten. En attributkanal har ett hemvärde och namngivna DMX-intervall: dimmer, slutare och färghjul följer effekten, de andra håller ett värde som ställs per armatur (rök och kontroll stannar på hemvärdet). En finkanal är den låga byten av samma attribut; hemvärde och hållna värden är då 0 till 65535.',
      kg_levels: 'Nivåer från effekten', kg_driven: 'Attribut som effekten styr', kg_held: 'Hållna attribut', kg_fine: 'Finkanaler (låg byte)', kg_other: 'Annat', fine_tag: 'fin',
      rng_n: 'Intervall ({n})', rng_of: 'Intervall för {name}', rng_none: 'Inga intervall än.', rng_add: 'Lägg till ett intervall', rng_rm: 'Ta bort intervall {n}', rng_row: 'intervall {n}',
      rng_from: 'Från', rng_to: 'Till', rng_kind: 'Typ', rng_name: 'Namn', rng_color: 'Färg', rng_order: '”Till” är lägre än ”Från”.', rng_overlap: 'Börjar inne i intervallet före (till {n}).', rng_color_bad: 'En färg som #ff8000.',   // colour-ok (an example in the text)
      rk_dimmer: 'Dimmer', rk_open: 'Öppen', rk_closed: 'Stängd', rk_strobe: 'Strobe', rk_slot: 'Position', rk_rotate: 'Rotation', rk_off: 'Av', rk_none: 'Ingen', rk_other: 'Annat',
      at_dimmer: 'Dimmer', at_shutter: 'Slutare', at_color_wheel: 'Färghjul', at_pan: 'Pan', at_tilt: 'Tilt', at_pan_tilt_speed: 'Pan/tilt-hastighet', at_color_wheel2: 'Färghjul 2',
      at_gobo: 'Gobohjul', at_gobo2: 'Gobohjul 2', at_gobo_rotation: 'Goborotation', at_zoom: 'Zoom', at_focus: 'Fokus', at_iris: 'Iris', at_prism: 'Prisma', at_prism_rotation: 'Prismarotation',
      at_frost: 'Frost', at_effect: 'Effekt', at_effect_speed: 'Effekthastighet', at_fog: 'Rök', at_control: 'Kontroll (lampa, återställning)',
      pf_dimstrobe: 'Dimmer/strobe + RGB (4 kan.)', pf_spot8: 'Rörlig spot (8 kan.)', net_fx_where: 'DMX-armaturer (par, ramper, rörliga huvuden, rök) läggs till under', net_fx_go: 'Utgångar > Patch',
    },
  };
  const SUBS = ['pixels', 'patch', 'osc', 'midi', 'power', 'budget', 'sent'];
  const LISTS = ['osc', 'cue', 'power', 'budget'];                     // the draft's lists ("cue" lives under MIDI)
  const SUB_OF = { osc: 'osc', cue: 'midi', power: 'power', budget: 'budget' };
  const MAX = { osc: 16, cue: 32, power: 16, budget: 32 };
  const SENDS = ['beat', 'show', 'controls', 'groups', 'state'];
  const KINDS = ['shelly2', 'shelly1', 'tasmota', 'http'];
  const PIXELS = ['RGB', 'RBG', 'GRB', 'GBR', 'BRG', 'BGR', 'RGBW', 'GRBW', 'DRGB', 'DRGBW'];
  const NUM = {                                                        // number fields: [from, to, whole numbers only]
    osc: { port: [1, 65535, true] },
    cue: { channel: [1, 16, true], number: [0, 127, true] },
    power: { channel: [0, 7, true],                                    // (0–8 for Tasmota: rangeOf)
      off_after: [30, 86400, false], warm_up: [0, 30, false] },
    budget: { volts: [1, 48, false], amps: [0.1, 1000, false], ma_per_led: [1, 200, false], idle_ma: [0, 10, false] },
  };

  const rangeOf = (sec, f, k) => (sec === 'power' && k === 'channel' && f.kind === 'tasmota' ? [0, 8, true] : NUM[sec][k]);
  const PICK = '?';                                                    // a new budget's group, until someone chooses

  let host = null;
  const lang = () => (host ? host.lang() : 'en');
  const T = (k, vars) => {
    const L = STR[lang()] || STR.en;
    if (vars && (vars.n === 1 || vars.n === '1') && STR.en[k + '_1'] != null) k = k + '_1';   // (the singular, where there is one: "1 channel")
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
    for (const kid of kids.flat(3)) if (kid != null && kid !== false) e.append(kid);
    return e;
  }
  const svg = (id) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('class', 'ic'); s.setAttribute('aria-hidden', 'true');
    const u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    u.setAttribute('href', '#' + id); s.append(u);
    return s;
  };
  const setText = (n, s) => { if (n && n.textContent !== s) n.textContent = s; };
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const arr = (v) => (Array.isArray(v) ? v : []);
  const fin = (v) => typeof v === 'number' && isFinite(v);
  const str = (v, d) => (v == null ? String(d == null ? '' : d) : String(v));
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const sum = (a) => arr(a).reduce((x, n) => x + (Number(n) || 0), 0);
  const fmt = (n, d) => Number(n).toLocaleString(lang() === 'sv' ? 'sv-SE' : 'en-GB', { maximumFractionDigits: d || 0 });
  const parseNum = (s) => { const t = String(s).trim().replace(/−/g, '-').replace(',', '.'); return /^-?\d+(\.\d+)?$|^-?\.\d+$/.test(t) ? Number(t) : NaN; };
  // a decimal in a field: a comma in Swedish, a point in English (both are read)
  const locNum = (s) => (lang() === 'sv' ? String(s).replace('.', ',') : String(s).replace(',', '.'));
  // a key-sorted JSON, for comparing the draft with what was saved
  const stable = (v) => (Array.isArray(v) ? '[' + v.map(stable).join(',') + ']'
    : isObj(v) ? '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}' : JSON.stringify(v === undefined ? null : v));
  const andList = (a) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' ' + T('and') + ' ' + a[a.length - 1]);
  const someOf = (a, k) => (a.length > k ? a.slice(0, k).join(', ') + ' ' + T('and_more', { n: a.length - k }) : andList(a));   // the first k names, then how many more

  // ---------------------------------------------------------------- addresses (the server's rule; names are looked up when something is sent)
  function addrErr(s) {
    s = String(s || '').trim();
    if (!s) return '';
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
    if (m) {
      const [a, b, c, d] = m.slice(1).map(Number);
      if ([a, b, c, d].some((x) => x > 255)) return T('addr_bad');
      const ok = a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
      return !ok ? T('addr_public') : d === 0 || d === 255 ? T('addr_one') : '';
    }
    return /^(?=.*[a-z])(?!0x[0-9a-f]*$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.local)?$/i.test(s) ? '' : T('addr_bad');
  }
  function urlErr(s) {
    s = String(s || '').trim();
    if (!s) return T('addr_needed');
    let u;
    try { u = new URL(s); } catch (e) { return T('url_bad'); }
    if (u.protocol !== 'http:' || !/^http:\/\//i.test(s)) return T('url_bad');
    if (u.username || u.password) return T('url_cred');
    return addrErr(u.hostname);
  }

  // ---------------------------------------------------------------- universes (a pixel never straddles two)
  function universes(first, channel, footprint, pixels) {
    const cap0 = Math.floor((512 - (channel - 1)) / footprint), cap = Math.floor(512 / footprint);
    if (cap0 < 1 || cap < 1) return null;
    if (pixels <= cap0) return { first, last: first, end: channel - 1 + pixels * footprint };
    const rest = pixels - cap0, more = Math.ceil(rest / cap);
    return { first, last: first + more, end: (rest - (more - 1) * cap) * footprint };
  }
  const uniText = (u, k) => (!Array.isArray(u) || u.length < 2 ? '' : u[0] === u[1] ? T(k + '_1', { a: u[0] }) : T(k + '_n', { a: u[0], b: u[1] }));

  // ---------------------------------------------------------------- network
  let skew = 0;                                                        // the server's clock minus this browser's (s)
  const now = () => Date.now() / 1000 + skew;
  async function req(method, path, body) {
    const opts = { method, headers: { Accept: 'application/json' }, cache: 'no-store' };
    if (body instanceof Blob) { opts.body = body; opts.headers['Content-Type'] = 'application/octet-stream'; }   // (a fixture file)
    else if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
    let res;
    try { res = await fetch(path, opts); }
    catch (e) { const err = new Error(T('offline')); err.status = 0; throw err; }
    const at = Date.parse(res.headers.get('Date') || '');
    if (fin(at)) { const d = (at - Date.now()) / 1000; skew = Math.abs(d) > 2 ? d : 0; }
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) {
      const d = data && data.detail;
      const err = new Error(typeof d === 'string' ? d : (d && d.message) || String(res.status));
      err.status = res.status;
      err.missing = res.status === 405 || (res.status === 404 && (!d || d === 'Not Found'));   // a route the server doesn't have
      throw err;
    }
    return data;
  }
  const pidPath = (pid, what) => '/api/projects/' + encodeURIComponent(pid) + (what ? '/' + what : '');

  // ---------------------------------------------------------------- state
  const fresh = () => ({ loaded: false, busy: false, err: null, groups: [], devices: [], leds: 0, saved: null, d: null, dirty: false, dirtyIn: {},
    rev: null, raw: null, fileErr: null, capped: false, conflict: false, odd: 0, oddKey: null, savedAt: 0,
    saving: false, inflight: null, saveErr: null, bad: {}, touched: {}, tried: false, rowErr: {} });
  const O = Object.assign({
    visible: false, sub: 'pixels', phone: false, pid: null, gen: 0, ver: 0, devVer: 0,           // devVer: counts changes of O.devices
    old: false, known: false,                                          // the server lacks / has the outputs endpoints
    ports: [], midi: null, midiBusy: false, midiErr: null, midiTimer: 0,
    live: null, liveAt: 0, states: {}, low: {}, flash: {}, acting: {}, tick: 0,
    sent: { list: null, counts: {}, kind: 'all', paused: false, err: null, timer: 0 },
  }, fresh());
  const R = { lists: {}, secs: {} };
  const onLights = () => { const S = host.state(); return S && S.project ? S.project.id : window.Install ? window.Install.lights() : 'office'; };
  const openId = () => host.openId() || onLights();
  const isOn = () => openId() === onLights();
  // the live status: null when it's old (the connection dropped); live() also when another project is open
  const anyLive = () => (O.live && Date.now() - O.liveAt < 5000 ? O.live : null);
  const live = () => { const L = anyLive(); return L && isOn() && L.project === O.pid ? L : null; };
  const sandbox = () => !!(O.live && O.live.sandbox);

  // ---------------------------------------------------------------- the draft: typed fields (f) over the saved object (o), so unknown keys stay
  const TO = {
    osc: (o) => ({ name: str(o.name), host: str(o.host), port: str(o.port, 7000), send: SENDS.filter((s) => arr(o.send).includes(s)), on: o.on !== false }),
    cue: (o) => {
      const m = isObj(o.message) ? o.message : {};
      return { port: str(o.port), type: ['note', 'program', 'cc'].includes(m.type) ? m.type : 'note', channel: str(m.channel, 1),
        mode: m.number === 'cue' || m.number == null ? 'cue' : 'fixed', number: m.number === 'cue' ? '0' : str(m.number, 0) };
    },
    power: (o) => ({ name: str(o.name), kind: KINDS.includes(o.kind) ? o.kind : 'shelly2', host: str(o.host), channel: str(o.channel, 0), on_url: str(o.on_url), off_url: str(o.off_url),
      scope: arr(o.groups).length ? 'groups' : 'room', groups: arr(o.groups).map(String), off_after: str(o.off_after, 300), warm_up: str(o.warm_up, 1.5) }),
    budget: (o) => ({ name: str(o.name), group: str(o.group), volts: str(o.volts, 5), amps: str(o.amps, 10), ma_per_led: str(o.ma_per_led, 60), idle_ma: str(o.idle_ma, 1) }),
  };
  const val = (s) => { const n = parseNum(s); return fin(n) ? n : String(s); };   // (what isn't a number yet still counts as a change)
  const FROM = {
    osc: (f) => ({ name: f.name.trim(), host: f.host.trim() || null, port: val(f.port), send: SENDS.filter((s) => f.send.includes(s)), on: f.on }),
    cue: (f, o) => ({ port: f.port, event: o.event || 'cue', message: Object.assign({}, o.message, { type: f.type, channel: val(f.channel), number: f.mode === 'cue' ? 'cue' : val(f.number) }) }),
    power: (f) => ({ name: f.name.trim(), kind: f.kind, host: f.kind === 'http' ? null : f.host.trim() || null, channel: val(f.channel),
      on_url: f.kind === 'http' ? f.on_url.trim() || null : null, off_url: f.kind === 'http' ? f.off_url.trim() || null : null,
      groups: f.scope === 'groups' ? f.groups.slice() : [], off_after: val(f.off_after), warm_up: val(f.warm_up) }),
    budget: (f) => ({ name: f.name.trim(), group: f.group, volts: val(f.volts), amps: val(f.amps), ma_per_led: val(f.ma_per_led), idle_ma: val(f.idle_ma) }),
  };
  const hasAddr = (sec, v) => (sec === 'power' && v.kind === 'http' ? !!(v.on_url && v.off_url) : !!v.host);
  function outOf(sec, r) {
    const v = Object.assign({}, r.o, FROM[sec](r.f, r.o), { id: r.id });
    if ((sec === 'osc' || sec === 'power') && hasAddr(sec, v)) delete v.address_dropped;
    return v;
  }
  function newId(sec) {
    let id;
    do { id = { osc: 'o-', cue: 'm-', power: 'p-', budget: 'b-' }[sec] + Math.random().toString(36).slice(2, 10); } while (O.d[sec].some((r) => r.id === id));
    return id;
  }
  function draftOf(outputs) {
    const x = isObj(outputs) ? clone(outputs) : {}, m = isObj(x.midi) ? x.midi : {};
    const rows = (sec, list) => arr(list).filter(isObj).map((o) => ({ id: str(o.id), o, f: TO[sec](o) }));
    return { o: x, m, feedback: m.feedback !== false, osc: rows('osc', x.osc), cue: rows('cue', m.cues), power: rows('power', x.power), budget: rows('budget', x.budget) };
  }
  function outputsOf(d) {
    const list = (sec) => d[sec].map((r) => outOf(sec, r));
    return Object.assign({}, d.o, { osc: list('osc'), midi: Object.assign({}, d.m, { feedback: d.feedback, cues: list('cue') }), power: list('power'), budget: list('budget') });
  }
  const sigIn = (d) => { const x = outputsOf(d); return { osc: stable(x.osc), midi: stable(x.midi), power: stable(x.power), budget: stable(x.budget) }; };
  const savedRow = (sec, id) => (O.saved ? O.saved[sec].find((r) => r.id === id) : null);
  const rowDirty = (sec, r) => { const s = savedRow(sec, r.id); return !s || stable(outOf(sec, s)) !== stable(outOf(sec, r)); };
  const rowName = (sec, r) => (sec === 'cue' ? T('cue_n', { n: O.d.cue.indexOf(r) + 1 }) : r.f.name.trim() || '—');
  const groupName = (id) => { const g = O.groups.find((x) => x.id === id); return g ? g.name : null; };
  // saved without an address (an import drops them): allowed to stay so, it then sends nothing
  const lacksAddr = (sec, id) => { const s = savedRow(sec, id); return !!s && !hasAddr(sec, outOf(sec, s)); };

  function validate() {
    const bad = {};
    for (const sec of LISTS) for (const r of O.d ? O.d[sec] : []) {
      const f = r.f, put = (k, msg) => { if (msg) bad[sec + ':' + r.id + ':' + k] = msg; };
      if (sec !== 'cue' && !f.name.trim()) put('name', T('name_needed'));
      for (const k of Object.keys(NUM[sec])) {
        const [a, b, whole] = rangeOf(sec, f, k);
        if (sec === 'cue' && k === 'number' && f.mode === 'cue') continue;
        if (sec === 'power' && k === 'channel' && f.kind === 'http') continue;
        const n = parseNum(f[k]);
        if (!fin(n) || n < a || n > b || (whole && !Number.isInteger(n))) put(k, T(whole ? 'int_range' : 'num_range', { a: locNum(a), b }));
      }
      const s = savedRow(sec, r.id), mayLack = lacksAddr(sec, r.id) && s.f.kind === f.kind;
      if (sec === 'osc' || (sec === 'power' && f.kind !== 'http')) put('host', f.host.trim() ? addrErr(f.host) : mayLack ? '' : T('addr_needed'));
      if (sec === 'power' && f.kind === 'http' && !(mayLack && !f.on_url.trim() && !f.off_url.trim())) { put('on_url', urlErr(f.on_url)); put('off_url', urlErr(f.off_url)); }
      if (sec === 'power' && f.scope === 'groups' && !f.groups.length) put('groups', T('groups_needed'));
      if (sec === 'budget' && f.group === PICK) put('group', T('bg_pick_needed'));
      if (sec === 'cue' && !f.port) put('port', T('port_needed'));
    }
    O.bad = bad;
  }
  function changed(rebuild) {
    validate();
    const a = O.d && O.saved ? sigIn(O.d) : {}, b = O.d && O.saved ? sigIn(O.saved) : {};
    O.dirtyIn = {};
    for (const k of Object.keys(a)) O.dirtyIn[k] = a[k] !== b[k];
    O.dirty = Object.values(O.dirtyIn).some(Boolean);
    if (rebuild) O.ver++;
    renderBar(); renderSubs(); renderLists();
  }
  function edited(sec, r, k, v, rebuild) {
    if (sec === 'power' && k === 'kind') {                             // Tasmota's first relay is 1, Shelly's 0
      const ch = r.f.channel.trim();
      if (v === 'tasmota' && ch === '0') r.f.channel = '1'; else if (r.f.kind === 'tasmota' && v !== 'tasmota' && ch === '1') r.f.channel = '0';
    }
    r.f[k] = v;
    delete O.rowErr[sec + ':' + r.id]; changed(rebuild);
  }

  // ---------------------------------------------------------------- loading and saving
  function openChanged() {
    const id = openId();
    if (id === O.pid) { if (O.visible && !O.loaded && !O.err && !O.old) load(); return; }
    O.pid = id; O.gen++;
    Object.assign(O, fresh());
    if (O.visible) load();
    render();
  }
  function take(r) {
    O.groups = arr(r && r.groups).filter(isObj).map((g) => ({ id: str(g.id), name: str(g.name, g.id), leds: Number(g.leds) || 0 }));
    O.ports = arr(r && r.ports).filter(isObj).map((p) => ({ name: str(p.name), on: !!p.on }));
    O.saved = draftOf(r && r.outputs);
    O.raw = stable(r && r.outputs);
    O.rev = str(r && r.rev) || null; O.fileErr = str(r && r.error) || null; O.capped = !!(r && r.capped);
    O.conflict = false; O.odd = 0;
  }
  // force: the saved outputs replace unsaved changes (the person chose that)
  async function load(force) {
    if (O.busy || host.remote() || (host.listed && !host.listed())) return;             // (openChanged comes back when the list is in)
    const pid = O.pid, gen = O.gen;
    O.busy = true;
    try {
      const r = await req('GET', pidPath(pid, 'outputs'));
      const p = await req('GET', pidPath(pid));
      if (gen !== O.gen) return;
      O.old = false; O.known = true; O.err = null;
      const devs = arr(p && p.devices).filter(isObj);
      if (stable(devs) !== stable(O.devices)) { O.devices = devs; O.devVer++; }
      O.leds = O.devices.reduce((a, x) => a + sum(x.strips), 0);
      if (O.saving) return;
      if (O.dirty && force !== true) {
        if (O.rev && r && r.rev && r.rev !== O.rev) { O.conflict = true; renderBar(); }
        return;
      }
      const same = O.loaded && !O.dirty && O.raw === stable(r && r.outputs);   // nothing new: the rows stay as they are under the keyboard
      take(r);
      if (!same) { O.d = draftOf(r && r.outputs); O.loaded = true; O.rowErr = {}; O.tried = false; O.touched = {}; O.saveErr = null; }
      changed(!same);
      return;
    } catch (e) {
      if (gen !== O.gen) return;
      O.old = !!e.missing;
      O.err = e.missing ? null : e.message;
    } finally { if (gen === O.gen) { O.busy = false; render(); pollMidi(); } }
  }
  const recheck = () => { if (O.visible && O.loaded && !O.old && !document.hidden) load(); };   // back in this tab or window: someone may have saved
  async function loadTheirs() { await load(true); if (!O.conflict && !O.err) { host.toast(T('conflict_loaded')); R.heading.focus(); } }
  // the live feed says the saved outputs aren't the ones shown here (twice in a row: one message may be older than our own save)
  function watchRev() {
    const L = live();
    if (!L || !L.rev || !O.rev || !O.loaded || O.saving || O.busy) return;
    const k = L.rev + '|' + str(L.error);
    if (k === O.rev + '|' + str(O.fileErr)) { O.odd = 0; return; }
    if (++O.odd < 2 || k === O.oddKey) return;
    if (!O.dirty) { O.oddKey = k; O.odd = 0; load(); } else if (L.rev !== O.rev && !O.conflict) { O.conflict = true; renderBar(); }
  }
  // Setup asks once whether the server has outputs (an older one would add a controller as a virtual device)
  let probing = null;
  function probe() {
    if (!host || O.known || O.old || host.remote()) return Promise.resolve(O.known);
    const pid = onLights();
    if (!pid) return Promise.resolve(false);            // (no state yet: asked again when Setup draws)
    probing = probing || req('GET', pidPath(pid, 'outputs')).then(() => { O.known = true; }, (e) => { if (e.missing) O.old = true; else if (e.status === 404) O.known = true; }).then(() => { probing = null; return O.known; });
    return probing;
  }
  async function save() {                                              // one at a time: a second call waits, then saves what changed meanwhile
    if (O.saving && O.inflight) { const ok = await O.inflight; return ok && O.dirty ? save() : ok; }
    if (!O.dirty && !O.fileErr) return true;                           // (a broken file is replaced by a save)
    const first = Object.keys(O.bad)[0];
    if (first) {
      O.tried = true; O.saveErr = T('fix_first');
      changed();
      const p = first.split(':');
      focusField(p[0], p.slice(1, -1).join(':'), p[p.length - 1]);
      return false;
    }
    O.inflight = saveNow();
    return O.inflight;
  }
  async function saveNow() {
    const gen = O.gen, body = outputsOf(O.d), sent = stable(body);
    O.saving = true; O.saveErr = null; O.rowErr = {};
    renderBar(); updateRows();
    try {
      const r = await req('PUT', pidPath(O.pid, 'outputs'), O.rev ? { outputs: body, rev: O.rev } : { outputs: body });
      if (gen !== O.gen) return false;
      O.saving = false; O.savedAt = Date.now();
      take(r);
      if (stable(outputsOf(O.d)) === sent) { O.d = draftOf(r && r.outputs); O.tried = false; O.touched = {}; }   // edits made meanwhile stay
      changed(true);
      host.toast(T('saved_toast'));
      return true;
    } catch (e) {
      if (gen !== O.gen) return false;
      O.saving = false; O.conflict = O.conflict || e.status === 409;
      O.saveErr = e.missing ? T('too_old') : e.status === 409 ? T('conflict') : e.message;
      const at = rowOfError(e.message);
      if (at) { O.rowErr[at.sec + ':' + at.r.id] = e.message; focusField(at.sec, at.r.id, null); }
      changed();
      if (e.status === 409 && !document.querySelector('dialog[open]')) R.conflict.focus();   // (the notice, not its button: Enter twice must not drop the changes)
      return false;
    }
  }
  // the server names the target, switch or budget in its sentence: show it on that row too
  function rowOfError(msg) {
    const m = /^(OSC target|Switch|Budget|Cue message)? ?(?:(\d+)|“(.+?)”)(?: and “(.+?)” are the same relay|:)/.exec(String(msg));
    if (!m) return null;
    const sec = { 'OSC target': 'osc', Budget: 'budget', 'Cue message': 'cue' }[m[1]] || 'power';
    if (sec === 'cue') { const r = O.d.cue[m[2] - 1]; return r ? { sec, r } : null; }
    const hits = O.d[sec].filter((r) => r.f.name.trim() === (m[4] || m[3]));      // (two for one relay: the later one)
    return hits.length ? { sec, r: hits[hits.length - 1] } : null;
  }
  function focusField(sec, id, k) {
    if (!O.visible || O.phone) return;
    if (O.sub !== SUB_OF[sec]) location.hash = '#outputs/' + SUB_OF[sec];
    setTimeout(() => {
      if (document.querySelector('dialog[open]')) return;              // the unsaved question is up: it keeps the focus
      const li = R.lists[sec].querySelector('[data-id="' + CSS.escape(id) + '"]');
      const f = li && ((k && li.querySelector('[data-fid="' + CSS.escape(sec + ':' + id + ':' + k) + '"]')) || li.querySelector('input, select'));
      if (f) f.focus();
    }, 60);
  }
  function discard() {
    if (!O.saved) return;
    O.d = draftOf(outputsOf(O.saved));
    O.saveErr = null; O.tried = false; O.touched = {}; O.rowErr = {};
    const stale = O.conflict;
    O.conflict = false;
    changed(true);
    if (stale) load();
  }
  async function askDiscard() {
    if (!O.dirty || O.saving) return;
    if (await host.ask({ title: T('discard_title'), text: T('discard_text'), go: T('discard_go'), danger: true })) { discard(); host.toast(T('discarded')); }
  }
  function addRow(sec) {
    if (O.d[sec].length >= MAX[sec] || (sec === 'cue' && !portNames().length)) return;
    const nameAt = (i) => T({ osc: 'osc_new', power: 'pw_new', budget: 'bg_new' }[sec], { n: i });
    let k = O.d[sec].length + 1;
    while (sec !== 'cue' && O.d[sec].some((r) => r.f.name === nameAt(k))) k++;
    const r = { id: newId(sec), o: {}, f: TO[sec](sec === 'cue' ? { port: portNames()[0] } : { name: nameAt(k), send: SENDS, group: PICK }) };
    O.d[sec].push(r);
    changed(true);
    const f = R.lists[sec].lastElementChild.querySelector('input, select');
    f.focus();
    if (f.select) f.select();
  }
  function removeRow(sec, r) {                                         // no question: it's a draft, and Discard brings it back
    const i = O.d[sec].indexOf(r), name = rowName(sec, r);
    if (i < 0) return;
    O.d[sec].splice(i, 1);
    changed(true);
    host.toast(T('removed_note', { name }));
    const next = R.lists[sec].children[Math.min(i, O.d[sec].length - 1)];
    (next ? next.querySelector('.out-del') : R['add_' + sec]).focus();
  }

  // ---------------------------------------------------------------- MIDI ports (per computer, applied at once)
  // GET /api/midi also keeps the server's hot-plug watch going, so it's only asked while the MIDI section shows
  async function loadMidi() {
    try { const r = await req('GET', '/api/midi'); if (!O.midiBusy) O.midi = r; O.midiErr = null; } catch (e) { if (e.status) O.midiErr = e.message; }
    if (!O.midiBusy) renderMidi();
  }
  function pollMidi() {
    clearTimeout(O.midiTimer);
    if (!O.visible || O.phone || O.sub !== 'midi' || !O.loaded || document.hidden || host.remote()) return;
    loadMidi().finally(() => { clearTimeout(O.midiTimer); O.midiTimer = setTimeout(pollMidi, 2000); });
  }
  function portList() {
    const outs = O.midi && Array.isArray(O.midi.outputs) ? O.midi.outputs.filter(isObj).map((p) => ({ name: str(p.name), on: !!p.on, status: str(p.status) }))
      : O.ports.map((p) => ({ name: p.name, on: p.on, status: '' }));
    return outs.sort((a, b) => a.name.localeCompare(b.name));
  }
  const portNames = () => portList().map((p) => p.name);
  async function togglePort(name) {
    const p = portList().find((x) => x.name === name);
    if (!p || O.midiBusy) return;
    O.midiBusy = true;
    try {
      const r = await req('PUT', '/api/midi', { outputs: { [name]: !p.on } });
      if (isObj(r)) O.midi = r;
      O.midiErr = null;
    } catch (e) { O.midiErr = T('midi_err', { msg: e.message }); }
    finally { O.midiBusy = false; renderMidi(); }
  }

  // ---------------------------------------------------------------- actions on the lights (the saved outputs, never the draft)
  async function act(key, fn) {
    if (O.acting[key]) return;
    O.acting[key] = true; delete O.rowErr[key]; updateRows();
    try { await fn(); } catch (e) { O.rowErr[key] = errText(e.message); } finally { delete O.acting[key]; updateRows(); }
  }
  const actBlock = (sec, r) => (lacksAddr(sec, r.id) ? T('set_address') : !isOn() ? T('run_first') : rowDirty(sec, r) ? T('save_first') : '');
  function testOsc(r) {
    act('osc:' + r.id, async () => {
      const x = await req('POST', '/api/outputs/test', { osc: r.id, project: O.pid });
      host.toast(T('test_ok', { what: str(x && x.sent, '/roomlights/test'), name: rowName('osc', r) }));
    });
  }
  async function switchPower(r, on) {
    if (!on) {
      const groups = outOf('power', r).groups, names = groups.map(groupName).filter(Boolean);
      const text = !groups.length ? T('sw_room') : names.length ? T('sw_text', { groups: andList(names) }) : T('sw_nothing');
      if (!(await host.ask({ title: T('sw_title', { name: rowName('power', r) }), text, go: T('sw_off'), danger: true }))) return;
      if (actBlock('power', r)) return;                                // another project went on the lights meanwhile
    }
    act('power:' + r.id, async () => {
      const x = await req('POST', '/api/outputs/power/' + encodeURIComponent(r.id), { on, project: O.pid });
      if (isObj(x) && O.live) O.live.power = arr(O.live.power).map((p) => (p && p.id === r.id ? Object.assign({}, p, x) : p));
    });
  }
  async function identify(x) {
    if (!isOn() || O.flash[x.mac] > Date.now()) return;
    O.flash[x.mac] = Date.now() + 3000;
    try { await req('POST', '/api/devices/' + encodeURIComponent(x.mac) + '/identify', {}); host.toast(T('identified', { name: x.name || x.mac })); }
    catch (e) { delete O.flash[x.mac]; host.toast(e.message, true); }
  }

  // ---------------------------------------------------------------- live status as text
  function clock(s) {
    s = Math.max(0, Math.round(s));
    const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0');
  }
  const timeOf = (t) => new Date((t - skew) * 1000).toLocaleTimeString(lang() === 'sv' ? 'sv-SE' : 'en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const dayOf = (t) => new Date((t - skew) * 1000).toDateString();
  const when = (t) => (dayOf(t) === new Date().toDateString() ? '' : new Date((t - skew) * 1000).toLocaleDateString(lang() === 'sv' ? 'sv-SE' : 'en-GB', { day: 'numeric', month: 'short' }).replace(/ /g, ' ') + ' ') + timeOf(t);
  // the server's sentences, in the page's language; what the operating system says stays as it is
  const ERR = [
    [/^Set the address\.$/, 'set_address'], [/^Not found on the network\.$/, 'e_lost'], [/^It refused the connection\.$/, 'e_refused'], [/^It didn't answer\.$/, 'e_noanswer'],
    [/^It didn't say whether it is on or off\.$/, 'e_nostate'], [/^It was told to switch (on|off), but says it is (on|off)\.$/, 'e_told'],
    [/^The call failed: it asks for a password, which Lightshaders can't give\.$/, 'e_password'], [/^The call failed: it answered (\d+)\.$/, 'e_status'], [/^The call failed: (.+)\.$/, 'e_call'],
    [/^Uses the same channels as (.+): change its universe or channel\.$/, 'e_overlap'], [/^Sent to the same device as (.+), at another address: give both the same address\.$/, 'e_same'],
    [/^The project uses more than 256 universes: nothing is sent to this device\.$/, 'e_uni'], [/^Couldn't send: (.+)$/, 'e_send'],
    [/^(.+) leads to (\S+), which isn't on the local network: nothing is sent\.$/, 'e_leads'], [/^(\S+) isn't on the local network\.?$/, 'e_public'], [/^(\S+) wasn't found on the network\.$/, 'e_name'],
    [/^Its group is gone, so it limits nothing\. Choose another group\.$/, 'e_bg_gone'], [/^Its group is gone\. The limit stays /, 'e_bg_stays'], [/^The groups it feeds are gone, /, 'e_pw_gone'],
    [/^The outputs file can't be read\. The last /, 'e_file'], [/^The outputs file can't be read, and there is no copy/, 'e_file_cap'],
    [/^Part of the outputs file isn't valid and isn't used: (.+)$/, 'e_part'], [/^Part of the outputs file isn't valid\. The last saved outputs are used there: (.+)$/, 'e_part_last'],
    [/^A budget in the outputs file isn't valid, .+ saved again: (.+)$/, 'e_part_cap'],
    [/^Its group has no LEDs, /, 'e_bg_none'], [/^The groups it feeds have no LEDs, /, 'e_pw_none'],
    [/^Universe (\d+) is sent both /, 'e_both'], [/^The switch isn't on the lights any more/, 'e_sw_left'],
    [/^The groups file can't be read, /, 'e_groups_cap'], [/^The outputs can't be used /, 'e_use_cap'],
    [/^No such OSC target/, 'e_no_osc'], [/^No such switch/, 'e_no_sw'], [/^Set the (target|switch)'s address first\.$/, 'set_address'],
    // USB DMX (usbdmx.py): why an interface isn't sending; it is tried again every few seconds
    [/^FTDI's D2XX driver isn't installed\./, 'e_usb_driver'], [/^USB DMX needs Lightshaders to run on Windows\./, 'e_usb_win'],
    [/^(\S+) isn't connected\. Trying again every (\S+) s\.$/, 'e_usb_missing'], [/^(\S+) is in use by another program\. Trying again every (\S+) s\.$/, 'e_usb_busy'],
    [/^(\S+) can't be opened: another program may have it .* Trying again every (\S+) s\.$/, 'e_usb_busy'],
    // phase 14a (server sentences: the patch, universes, profiles, the import)
    [/^[“"](.+)[”"] and [“"](.+)[”"] both send to (.+): this output of [“"](.+)[”"] sends nothing\.$/, 'e_both_send'],
    [/^[“"](.+)[”"] and [“"](.+)[”"] both use the USB interface on (.+): this output of [“"](.+)[”"] sends nothing\.$/, 'e_both_usb'],
    [/^[Ss]et the port\.$/, 'set_port'], [/^(.+): two of its outputs send to the same universe \((.+)\)\.$/, 'e_two_outs'],
    [/^Universe [“"](.+)[”"] sends nothing: [Ss]et the address\.$/, 'e_uni_noaddr'], [/^Universe [“"](.+)[”"] sends nothing: [Ss]et the port\.$/, 'e_uni_noport'], [/^No such universe: choose one of the project's universes/, 'e_no_uni'],
    [/^Entry (\d+): the first channel must be a whole number from 1 to 512\.$/, 'e_entry_ch'],
    [/^Entry (\d+): [“"](.+)[”"] is broken: (.+) Give it a universe and channel again, or delete it\.$/, 'e_entry_broken'],
    [/^Its entry in devices\.json can't be read \(changed by hand\?\)\.$/, 'e_dev_unread'],
    [/^Universe [“"](.+)[”"] has no address yet, so the pixels would send nothing: /, 'e_px_noaddr'],
    [/^(\d+) of its areas that are off limits for moving heads can’t be read, so /, 'e_areas_lost'],
    [/^(.+) It is kept and sends nothing: fix or delete it in Outputs › Patch\.$/, 'e_kept'],
    [/^(\d+) more fixtures can't be used either: they are kept and send nothing \(Outputs › Patch\)\.$/, 'e_kept_more'],
    [/^Its profile isn't in this project: choose one\.$/, 'pt_noprof'], [/^No such fixture profile: save it under Fixtures first\.$/, 'e_no_fprof'],
    [/^Its shutter is held closed, so it stays dark: the shutter's home value is in a strobe range\. Give the shutter an open range\.$/, 'w_shut_closed'],
    [/^(.+): channel (\d+) \((.*)\): it has strobe(?:, rotate)? or other ranges but no dimmer range, /, 'e_rng_nodim'],
    [/^(.+): channel (\d+) \((.*)\): it has no open or dimmer range and its home value \((\d+)\) is in a strobe(?:, rotate)? or other range/, 'e_rng_home'],
    [/^(.+): channel (\d+) \((.*)\): it is the fixture's only way to go dark but has no closed range/, 'e_rng_dark'],
    [/^(.+): its channels take (\S+) kB, at most 32 kB/, 'e_prof_kb'], [/^The fixture profiles are too big \(at most 2 MB\)\.$/, 'e_prof_big'],
    [/^[“"](.+)[”"] and [“"](.+)[”"] use the same channels of (.+)\. The file has no addresses, so it doesn't say whether they were on one (node|interface): /, 'e_imp_same'],
    // a project file that can't be read (a save, an export, a copy)
    [/^(\S+\.json) of this project can't be read right now \(.+\)\. Nothing was changed: try again in a moment\.$/, 'e_json_now'],
    [/^devices\.json of this project can't be read\. Try again in a moment; /, 'e_json_dev'],
    [/^(\S+\.json) of this project can't be read \((.+)\)(?:\. Fix|: fix) or delete it first\.$/, 'e_json_bad'], [/^(\S+\.json) of this project can't be read\.$/, 'e_json'],
    // a fixture the server can't read (phase 14a): moving it needs a profile
    [/^Entry (\d+): [“"](.+)[”"]: its profile isn't in this project: choose one\.$/, 'e_entry_noprof'],
    [/^[“"](.+)[”"] can't be moved: its profile isn't in this project\. Choose one, or delete it\.$/, 'e_move_noprof'],
    [/^[“"](.+)[”"] can't be moved: (.+) Delete it, or give it a profile again\.$/, 'e_fx_stuck'],
    [/^(\S+) was lost \(.*\)\. Trying again every (\S+) s\.$/, 'e_usb_lost'], [/^Sent to the same USB interface as (.+), as another kind: /, 'e_usb_kind'],
    // phase 14b (fixture_files.py)
    [/^That isn't a fixture file: /, 'e_ff_not'], [/^That isn't a GDTF file: /, 'e_ff_nodesc'], [/^The GDTF file can't be unpacked: /, 'e_ff_zip'],
    [/^The (?:GDTF file's description\.xml|file) is too big \(at most (\d+) MB(?: of XML)?\)\.$/, 'e_ff_big'], [/^The file's text encoding \((.+)\) isn't supported/, 'e_ff_enc'],
    [/^The file's text can't be read: /, 'e_ff_text'], [/^The file has too many elements\.$/, 'e_ff_many'], [/^The file declares its own document type/, 'e_ff_dtd'],
    [/^The file's XML is broken at line (\d+), column (\d+)\.$/, 'e_ff_xml'],
    // (why one of its modes can't be used)
    [/^This mode can't be read: /, 'e_fm_valid'], [/^It has no channels\.$/, 'e_fm_none'], [/^It has (\d+|more than \d+) channels; a universe has (\d+)\.$/, 'e_fm_many'],
    [/^It is patched at (\d+) separate addresses \(DMX breaks\)/, 'e_fm_breaks'], [/^Its geometries are nested too deeply/, 'e_fm_deep'],
    [/^Its definition names a channel it doesn't have\.$/, 'e_fm_chan'], [/^The file takes too long to read \(over (\d+) s\)\.$/, 'e_ff_slow'], [/^The file can't be read: its contents aren't valid\.$/, 'e_ff_valid'],
    [/^The file has no DMX modes\.$/, 'e_ff_modes'], [/^The GDTF file has no fixture type\.$/, 'e_ff_type'],
    [/^Fixture [“"]([^”"]+)[”"]: (.+)$/, 'e_fx_why'],   // (last: any other reason after a fixture's name)
  ];
  // an output's name inside a server sentence ("USB DMX · no port"): its English ending in the page's language
  const outLabel = (x) => String(x).replace(/ · no address$/, ' · ' + T('pt_noaddr')).replace(/ · no port$/, ' · ' + T('pt_noport')).replace(/ · multicast$/, ' · ' + T('pt_multi'));
  function whatText(w) {                                               // "Fixture profile “X”", "The profile “X”", "Fixture “X”"
    if (w === 'This mode') return T('w_mode');
    const m = /^(Fixture profile|The profile|Fixture) [“"](.+)[”"]$/.exec(w);
    return m ? T({ 'Fixture profile': 'w_fprof', 'The profile': 'w_prof', Fixture: 'w_fx' }[m[1]], { a: m[2] }) : w;
  }
  // why a fixture can't be used, after "Fixture “X”: " (lower case): one of these, else any sentence errText knows
  const REASONS = [
    [/^give the fixture's universe \(its id, u-…\)\.$/, 'r_uni'],
    [/^the first channel must be a whole number from 1 to 512\.$/, 'r_first'],
    [/^a fixture is one strip of (\d+) LEDs? \(its cells\)\.$/, 'r_cells'],
    [/^its (\d+) channels don't fit from channel (\d+) to 512\. Start at channel (\d+) or lower\.$/, 'r_fit'],
    [/^its profile isn't in the file\.$/, 'r_noprof_file'],
    [/^give the fixture's profile \(its id\)\.$/, 'r_prof'],
    [/^[“"](.+)[”"] isn't a built-in profile, so give its channels too\.$/, 'r_prof_chans'],
  ];
  function reasonText(r) {
    const s = str(r).replace(/’/g, "'");
    for (const [re, k] of REASONS) { const m = re.exec(s); if (m) return T(k, { a: m[1], b: m[2], c: m[3], n: Number(m[1]) }); }
    const up = s.charAt(0).toUpperCase() + s.slice(1), t = errText(up);     // ("Its entry in devices.json can't be read …")
    return t !== up ? t : str(r);
  }
  // a channel's name in a server sentence, "channel 1 (Shutter)": a nameless one has its attribute's English label there
  // (outputs.ATTR_LABELS), shown in the page's language; a name typed in the editor stays as it is
  function chLabel(n, name) {
    const c = FX.edit && FX.edit.channels[Number(n) - 1];
    if (isAttr(c) && str(c.name).trim()) return name;
    const a = name === 'Control' ? 'control' : ATTRS.find((x) => STR.en['at_' + x] === name);
    return a ? attrName(a) : name;
  }
  // why a project file can't be read, inside the brackets: one of two short reasons, or a server sentence without its full stop
  function jsonWhy(x) {
    if (/another program has it open\?$/.test(x)) return T('w_json_open');
    if (/changed by hand\?$/.test(x)) return T('w_json_hand');
    return reasonText(/[.?]$/.test(x) ? x : x + '.').replace(/\.$/, '');
  }
  function errText(e) {
    const s = str(e).replace(/’/g, "'");
    for (const [re, k] of ERR) {
      const m = re.exec(s);
      if (!m) continue;
      const word = (x) => (k === 'e_told' ? T('w_' + x) : k === 'e_fx_stuck' && x === m[2] ? errText(x) : (k === 'e_call' || k === 'e_send') && / isn't on the local network$/.test(x) ? errText(x).replace(/\.$/, '') : x);
      if (/^e_(both_send|both_usb|two_outs|entry_broken|rng_|prof_kb|imp_same|kept$|fx_why)/.test(k)) {     // (more parts: a reason is a sentence of its own, {what} a profile or a fixture)
        const v = m.slice(1).map((x) => (x == null ? '' : outLabel(x)));
        if (k === 'e_entry_broken') v[2] = errText(v[2]);
        if (k === 'e_kept') v[0] = errText(v[0]);
        if (k === 'e_fx_why') v[1] = reasonText(v[1]);
        if (/^e_(rng_|prof_kb)/.test(k)) v[0] = whatText(v[0]);
        if (/^e_rng_/.test(k)) v[2] = chLabel(v[1], v[2]);
        if (k === 'e_imp_same') v[3] = T('w_' + v[3]);
        return T(k, { a: v[0], b: v[1], c: v[2], d: v[3] });
      }
      if (k === 'e_json_bad') return T(k, { a: m[1], b: jsonWhy(m[2]) });
      return T(k, { a: m[1] && outLabel(word(m[1])), b: m[2] && outLabel(word(m[2])) });
    }
    return str(e);
  }
  const ownLook = () => { const S = host.state(); return !!S && S.mode === 'wled'; };
  const pxText = (p) => (p.protocol === 'virtual' ? T('px_virtual') : ownLook() ? T(p.protocol === 'ddp' ? 'px_wled' : p.pps > 0 ? 'px_black' : 'pps_0') : p.pps > 0 ? T(p.protocol === 'usbdmx' ? 'usb_fps' : 'pps', { n: fmt(p.pps) }) : T('pps_0'));
  const mpsText = (s) => { const n = fmt(s.mps || 0, 1); return n === '1' ? T('mps_1') : T('mps', { n }); };
  const oscText = (s) => {
    const r = O.live && O.live.project === O.pid ? savedRow('osc', s.id) : null;
    return s.on === false ? T('osc_off') : r && !r.f.send.length ? T('osc_nosend') : mpsText(s);
  };
  const pwState = (s) => T(s.state === 'on' ? 'st_on' : s.state === 'off' ? (s.lit && !s.waiting ? 'st_off_lit' : 'st_off') : 'st_unknown');
  const pwMore = (s) => {
    const retry = fin(s.retry_at) && s.retry_at > now();                // one countdown: the retry is when the change is tried
    return [s.by_hand ? T('by_hand') : '',
      retry ? T('retry_in', { t: clock(s.retry_at - now()) }) : isObj(s.pending) && fin(s.pending.at) ? T(s.pending.to === 'on' ? 'pend_on' : 'pend_off', { t: clock(s.pending.at - now()) }) : '',
      fin(s.last_change) ? T('changed_at', { t: when(s.last_change) }) : ''].filter(Boolean).join(' · ');
  };
  const pwErr = (s) => (s.error && s.error !== 'Set the address.' ? errText(s.error) : '');
  // Live and the Timeline: the lights are held to about 20 %, or a supply keeps lights dark that should be on
  const waitFrom = {};
  function supplyNote() {
    const L = anyLive();
    return [L && L.capped ? (L.error ? errText(L.error) : T('e_use_cap')) : '', supplyText(L)].filter(Boolean).join(' ');
  }
  function supplyText(L) {
    for (const s of L ? arr(L.power).filter(isObj) : []) {
      if (!s.lit || !(s.waiting || s.state === 'off')) { delete waitFrom[s.id]; continue; }
      const at = isObj(s.pending) && s.pending.to === 'on' && fin(s.pending.at) ? s.pending.at - now() : 0;
      waitFrom[s.id] = waitFrom[s.id] || Date.now();
      if (at >= 1) return T('sup_in', { name: s.name, t: clock(at) });
      if (s.waiting || at > 0) { if (Date.now() - waitFrom[s.id] > 1500) return T('sup_now', { name: s.name }); continue; }   // (an ordinary start takes less)
      return T(s.by_hand ? 'sup_hand' : 'sup_off', { name: s.name });
    }
    return '';
  }
  // a budget under a moving effect limits every few frames: its status holds the lowest factor of the last 10 s
  const HOLD = 10000;
  function noteLow() {
    const t = Date.now(), seen = {};
    for (const s of arr(O.live.budget).filter(isObj)) {
      const k = O.live.project + '|' + s.id + '|' + s.limit, was = arr(O.low[k]).filter((x) => t - x.t < HOLD);
      if (s.limiting && !s.unlimited) was.push({ t, k: fin(s.factor) ? s.factor : 1 });
      seen[k] = was;
    }
    O.low = seen;
  }
  const bgLow = (s) => { const a = arr(O.low[O.live.project + '|' + s.id + '|' + s.limit]).filter((x) => Date.now() - x.t < HOLD); return a.length && !s.unlimited ? Math.min(...a.map((x) => x.k)) : null; };
  const bgText = (s) => (s.unlimited === 'wled' ? T('bg_wled') : !fin(s.amps) ? (s.error ? '' : T('full_0')) : T('amps_of', { a: fmt(s.amps, s.amps < 10 ? 1 : 0), b: fmt(s.limit || 0, 1) }));
  const bgOver = (s) => fin(s.amps) && s.amps > s.limit + 0.05;      // what black LEDs draw is already too much
  const bgMore = (s) => { const k = bgLow(s); return s.unlimited || !fin(s.amps) ? '' : bgOver(s) ? T('over_black') : k != null ? T('limited', { n: Math.floor(k * 100) }) : T('not_limited'); };
  const bgErr = (s) => (s.error ? errText(s.error) : '');
  const meter = () => el('span', { class: 'out-meter', 'aria-hidden': 'true' }, el('span', { class: 'out-meter-fill' }));
  function paintMeter(m, s) {
    const x = s && s.limit > 0 ? Math.min(1, (s.amps || 0) / s.limit) : 0;
    m.firstChild.style.transform = 'scaleX(' + x.toFixed(3) + ')';
    m.classList.toggle('is-limiting', !!(s && bgLow(s) != null && !bgOver(s)));
    m.classList.toggle('is-over', !!(s && bgOver(s)));
  }
  // the sections with a live error, marked on their tabs
  // fixtures in an error state, by state: the open project's patch when it is loaded, else the server's count (live.outputs or
  // patch-rev: fixture_errors, local only), else none
  const FX_ERR = ['no_universe', 'no_profile', 'overlap', 'broken'];
  function fxErrors(pid) {
    if (FX.data && FX.pid === pid && pid === openId()) {
      const c = {};
      for (const f of arr(FX.data.fixtures)) if (isObj(f) && FX_ERR.includes(f.state)) c[f.state] = (c[f.state] || 0) + 1;
      return c;
    }
    const L = anyLive(), c = L && L.project === pid && isObj(L.fixture_errors) ? L.fixture_errors : FX.errs && FX.errs.pid === pid ? FX.errs.c : {};
    const out = {};
    for (const k of FX_ERR) if (fin(c[k]) && c[k] > 0) out[k] = c[k];
    return out;
  }
  // a server without fixture_errors: the open project's patch is loaded once per change of its devices, for the marks
  function wantErrs() {
    const L = anyLive(), pid = openId();
    if (fxShown() || (L && L.project === pid && isObj(L.fixture_errors))) return;   // (the Patch on screen loads its own)
    if (FX.errs && FX.errs.pid === pid) return;
    if (!O.devices.some((x) => isObj(x.fixture)) || FX.busy) return;
    const sig = pid + '|' + O.devVer;
    if (FX.errSig === sig || (FX.data && FX.pid === pid && FX.devSig === sig)) return;
    FX.errSig = sig;
    loadFx().then(() => { if (O.phone) renderPhone(); else renderSubs(); });
  }
  const fxErrText = (c) => FX_ERR.filter((k) => c[k]).map((k) => T(c[k] === 1 ? 'fxe_1' : 'fxe_n', { n: fmt(c[k]), what: T('fxe_' + k + (c[k] === 1 ? '' : '_n')) })).join(' · ');
  function errIn() {
    const L = live(), E = {};
    E.patch = Object.keys(fxErrors(O.pid)).length > 0;                // (the project's own data: also off the lights)
    if (!L) return E;
    E.patch = E.patch || arr(L.universes).some((u) => isObj(u) && arr(u.outputs).some((o) => isObj(o) && o.error));
    const any = (k, fn) => arr(L[k]).some((x) => isObj(x) && fn(x));
    E.pixels = any('pixels', (x) => x.protocol !== 'dmx' && x.error); E.osc = any('osc', (x) => x.on !== false && x.last_error); E.power = any('power', (x) => x.error);
    E.budget = any('budget', (x) => x.error || bgOver(x));
    E.midi = any('midi', (x) => x.status === 'error' || (x.status === 'missing' && O.saved && O.saved.cue.some((r) => r.f.port === x.port)));
    return E;
  }

  // ---------------------------------------------------------------- building
  function build() {
    const v = $('view-outputs');
    R.view = v;
    R.heading = el('h2', { class: 'view-title', id: 'outHeading', tabindex: '-1' });
    R.subs = el('div', { class: 'seg view-switch', role: 'group', id: 'outSubs' }, SUBS.map((s) => el('a', { class: 'seg-link', href: s === 'pixels' ? '#outputs' : '#outputs/' + s, 'data-sub': s },
      el('span', { class: 'seg-text' }), el('span', { class: 'seg-dirty', hidden: true }), el('span', { class: 'seg-err', hidden: true }))));
    R.note = el('p', { class: 'banner out-note', role: 'status', hidden: true });
    R.err = el('p', { class: 'form-error out-load-err', role: 'alert', hidden: true }, el('span'), ' ', el('button', { type: 'button', class: 'link-btn', onclick: () => { O.err = null; render(); load(); } }));
    R.notOnText = el('span');
    R.notOnRun = el('button', { type: 'button', class: 'link-btn proj-else-run', onclick: () => host.runOnLights(O.pid) });
    R.notOn = el('p', { class: 'banner out-note', hidden: true }, R.notOnText, ' ', R.notOnRun);
    R.intro = el('p', { class: 'panel-intro out-intro' });
    R.state = el('span', { class: 'save-state', 'aria-live': 'polite' });
    R.discard = el('button', { type: 'button', class: 'btn btn-small btn-ghost', onclick: askDiscard });
    R.save = el('button', { type: 'button', class: 'btn btn-small btn-primary', onclick: () => save() });
    R.saveBox = el('div', { class: 'map-save' }, R.state, R.discard, R.save);
    R.saveErr = el('p', { class: 'form-error map-save-err out-save-err', role: 'alert', hidden: true });
    R.fileErr = el('p', { class: 'form-error out-file-err', role: 'alert', hidden: true });
    R.conflictText = el('span');
    R.conflictGo = el('button', { type: 'button', class: 'btn btn-small', onclick: loadTheirs });
    R.conflict = el('div', { class: 'live-notice out-conflict', role: 'alert', tabindex: '-1', hidden: true }, R.conflictText, R.conflictGo);
    R.bar = el('div', { class: 'map-bar out-bar' }, R.saveBox, R.saveErr, R.conflict);
    R.loading = el('p', { class: 'hint' });
    R.phone = el('div', { class: 'out-phone', hidden: true });
    const sec = (s, ...kids) => { R.secs[s] = el('section', { class: 'out-sec', 'data-sec': s, hidden: true }, kids); return R.secs[s]; };
    const listOf = (s) => {
      R.lists[s] = el('ul', { class: 'out-list' });
      R['none_' + s] = el('p', { class: 'hint out-none' });
      R['add_' + s] = el('button', { type: 'button', class: 'btn btn-small out-add', onclick: () => addRow(s) }, svg('i-plus'), ' ', el('span', { class: 'out-add-text' }));
      R['why_' + s] = el('span', { class: 'hint out-add-why' });
      return [R.lists[s], R['none_' + s], el('div', { class: 'out-add-row' }, R['add_' + s], R['why_' + s])];
    };
    R.px = el('div', { class: 'out-table-wrap' });
    R.setupLink = el('a', { class: 'btn btn-small btn-ghost out-setup', href: '#setup' });
    R.ref = el('section', { class: 'out-ref' });
    R.portsTitle = el('h3', { class: 'sub-title', id: 'outPortsTitle' });
    R.portsNote = el('p', { class: 'hint' });
    R.portsErr = el('p', { class: 'form-error', role: 'alert', hidden: true });
    R.portList = el('ul', { class: 'devices', 'aria-labelledby': 'outPortsTitle' });
    R.fb = el('input', { type: 'checkbox', 'aria-describedby': 'outFeedbackNote', onchange: (e) => { if (O.d) { O.d.feedback = e.target.checked; changed(); } } });
    R.fbText = el('span');
    R.fbNote = el('p', { class: 'hint', id: 'outFeedbackNote' });
    R.fbSteps = el('ol', { class: 'hint out-steps' });
    R.cuesTitle = el('h3', { class: 'sub-title' });
    R.cuesNote = el('p', { class: 'hint' });
    R.strip = el('a', { class: 'link-btn out-strip', href: '#setup/groups' });
    R.sentCounts = el('p', { class: 'out-counts' });
    R.sentKindText = el('span');
    R.sentKind = el('select', { onchange: (e) => { O.sent.kind = e.target.value; O.sent.list = null; renderSent(); loadSent(); } });
    R.sentPause = el('button', { type: 'button', class: 'btn btn-small btn-ghost', onclick: () => { O.sent.paused = !O.sent.paused; renderSent(); pollSent(); } });
    R.sentErr = el('p', { class: 'form-error', hidden: true });
    R.sentTable = el('div', { class: 'out-table-wrap' });
    // the Patch (DMX fixtures): universes, the monitor, the fixture table with the selection beside it, adding, profiles
    R.ptMsg = el('p', { class: 'hint pt-msg', hidden: true });
    R.ptUniTitle = el('h3', { class: 'sub-title', id: 'ptUniTitle' });
    R.ptUniHint = el('p', { class: 'hint pt-uni-hint' });
    R.ptUnis = el('div', { class: 'pt-unis' });
    R.ptMonTitle = el('h4', { class: 'pt-mon-title', id: 'ptMonTitle' });
    R.ptMonState = el('span', { class: 'mon-state' });
    R.ptMonOwn = el('button', { type: 'button', class: 'icon-only pt-mon-own', onclick: () => {
      const q = new URLSearchParams({ window: '1', monitor: MON.key, project: O.pid });
      window.open('/?' + q + '#outputs/patch', 'lightshaders-monitor-' + MON.key, 'popup,width=1100,height=620');
    } }, svg('i-window'), el('span', { class: 'sr-only' }));
    R.ptMonClose = el('button', { type: 'button', class: 'icon-only', onclick: () => {
      const k = MON.key; monClose(); renderUnis(); renderMon(); popMon();
      const b = k && R.ptUnis.querySelector('[data-k="' + CSS.escape(k) + ':mon"]'); if (b) b.focus();
    } }, svg('i-close'), el('span', { class: 'sr-only' }));
    // (role application, as the Mapping plan: a screen reader passes the arrow keys on; monKey announces the channel)
    R.ptMonGrid = el('div', { class: 'mon-grid', tabindex: '0', role: 'application', 'aria-describedby': 'ptMonHelp', 'data-k': 'mon-grid', onmousemove: monHover, onmouseleave: () => { R.ptMonTip.hidden = true; }, onkeydown: monKey,
      onclick: (e) => { const ch = monCellAt(e); if (ch) { MON.cur = ch; paintMon(); } } });
    R.ptMonTip = el('div', { class: 'mon-tip', 'aria-hidden': 'true', hidden: true });
    R.ptMonWrap = el('div', { class: 'mon-wrap' }, R.ptMonGrid, R.ptMonTip);
    R.ptMonInfo = el('p', { class: 'mon-info' });
    R.ptMonNone = el('p', { class: 'hint', hidden: true });
    R.ptMonHelp = el('p', { class: 'hint mon-help', id: 'ptMonHelp' });
    R.ptMon = el('section', { class: 'pt-mon', id: 'ptMon', 'aria-labelledby': 'ptMonTitle', hidden: true },
      el('div', { class: 'pt-mon-head' }, R.ptMonTitle, R.ptMonState, R.ptMonOwn, R.ptMonClose), R.ptMonNone, R.ptMonWrap, R.ptMonInfo, R.ptMonHelp);
    R.ptFxTitle = el('h3', { class: 'sub-title', id: 'ptFxTitle' });
    R.ptFilter = el('input', { type: 'search', class: 'pt-filter', autocomplete: 'off', spellcheck: 'false', maxlength: '80',
      oninput: (e) => { FX.filter = e.target.value; FX.page = 0; renderTable(); },
      onkeydown: (e) => { if (e.key === 'Escape' && FX.filter) { e.preventDefault(); e.stopPropagation(); e.target.value = ''; FX.filter = ''; FX.page = 0; renderTable(); } } });
    R.ptCount = el('span', { class: 'pt-count', 'aria-live': 'polite' });
    R.ptSelAll = el('button', { type: 'button', class: 'btn btn-small btn-ghost pt-selall', onclick: () => {
      if (allSel()) FX.sel = new Set(); else selectView();
      FX.anchor = null; selChanged();
    } });
    const pageBtn = (d, top) => el('button', { type: 'button', class: 'btn btn-small btn-ghost' + (top ? ' icon-only pt-page-btn' : ''), onclick: (e) => {
      if (e.currentTarget.getAttribute('aria-disabled') === 'true') return;
      FX.page += d; FX.cur = null; renderTable(); const tr = R.ptTbody.firstElementChild;
      if (!top) R.ptFxTitle.scrollIntoView({ block: 'start' });
      if (tr && !top) tr.focus({ preventScroll: true });
    } }, top ? el('span', { 'aria-hidden': 'true', class: 'pt-page-arrow', text: d < 0 ? '‹' : '›' }) : null, el('span', { class: top ? 'sr-only' : null }));
    R.ptPrev = pageBtn(-1); R.ptNext = pageBtn(1); R.ptPrev2 = pageBtn(-1, true); R.ptNext2 = pageBtn(1, true);
    R.ptPageText = el('span', { class: 'pt-page-text', 'aria-live': 'polite' });
    R.ptPageText2 = el('span', { class: 'pt-page-text' });
    R.ptPager = el('div', { class: 'pt-pager', hidden: true }, R.ptPrev, R.ptPageText, R.ptNext);
    R.ptPager2 = el('div', { class: 'pt-pager pt-pager-top', hidden: true }, R.ptPrev2, R.ptPageText2, R.ptNext2);   // (the same, by the filter)
    R.ptTools = el('div', { class: 'pt-tools' }, el('span', { class: 'pt-search' }, svg('i-search'), R.ptFilter), R.ptCount, R.ptPager2, R.ptSelAll);
    R.ptThead = el('thead');
    R.ptTbody = el('tbody');
    R.ptKbd = el('p', { class: 'hint pt-kbd', id: 'ptKbd' });
    R.ptTable = el('table', { class: 'inp-table out-table pt-fx-table', 'aria-labelledby': 'ptFxTitle', 'aria-describedby': 'ptKbd' }, R.ptThead, R.ptTbody);
    R.ptTable.addEventListener('click', onTableClick);
    R.ptTable.addEventListener('keydown', onTableKey);
    R.ptTable.addEventListener('focusin', (e) => { const tr = e.target.closest && e.target.closest('tr[data-mac]'); if (tr && FX.cur !== tr.dataset.mac) { FX.cur = tr.dataset.mac; paintRove(); } });
    R.ptTableWrap = el('div', { class: 'out-table-wrap pt-table-wrap' }, R.ptTable);
    if (window.ResizeObserver) { let w = 0; new ResizeObserver(() => { const x = R.ptTableWrap.clientWidth; if (x && x !== w) { w = x; fitNames(); } }).observe(R.ptTableWrap); }   // (the columns' widths changed)
    R.ptNone = el('p', { class: 'hint out-none', hidden: true });
    R.ptNoHit = el('p', { class: 'hint', hidden: true });
    R.ptSel = el('section', { class: 'pt-sel', 'aria-labelledby': 'ptSelTitle', hidden: true });
    R.ptSel.addEventListener('keydown', (e) => {                       // Escape: back to the table's row
      if (e.key !== 'Escape' || e.defaultPrevented || e.target.matches('select')) return;
      const tr = R.ptTbody.querySelector('tr[tabindex="0"]'); if (tr) { e.preventDefault(); tr.focus(); }
    });
    R.ptLayout = el('div', { class: 'pt-layout' }, el('div', { class: 'pt-main' }, R.ptTools, R.ptNone, R.ptNoHit, R.ptTableWrap, R.ptPager, R.ptKbd), R.ptSel);
    R.ptAddTitle = el('h3', { class: 'sub-title', id: 'ptAddTitle', tabindex: '-1' });
    R.ptAdd = el('form', { class: 'group pt-add', novalidate: true, 'aria-labelledby': 'ptAddTitle', onsubmit: submitAdd });
    R.ptAddNone = el('p', { class: 'hint', hidden: true });              // (no universe yet: the form waits for one)
    R.ptAddBox = el('section', { class: 'pt-add-box' }, R.ptAddTitle, R.ptAddNone, R.ptAdd);
    R.ptProfTitle = el('h3', { class: 'sub-title' });
    R.ptProfHint = el('p', { class: 'hint' });
    R.ptProfList = el('div', { class: 'pt-prof-list' });
    R.ptProf = el('section', { class: 'pt-prof' }, R.ptProfTitle, R.ptProfHint, R.ptProfList);
    R.ptBody = el('div', { class: 'pt-body', hidden: true },
      el('section', { class: 'pt-uni-box', 'aria-labelledby': 'ptUniTitle' }, R.ptUniTitle, R.ptUniHint, R.ptUnis),
      el('section', { class: 'pt-fx-box', 'aria-labelledby': 'ptFxTitle' }, R.ptFxTitle, R.ptLayout), R.ptAddBox, R.ptProf);
    v.append(el('header', { class: 'view-head' }, R.heading, R.subs), R.note, R.err, R.notOn, R.fileErr, R.intro, R.bar, R.loading, R.phone,
      sec('pixels', R.px, R.setupLink),
      sec('patch', R.ptMsg, R.ptBody),
      sec('osc', listOf('osc'), R.ref),
      sec('midi', el('div', { class: 'out-midi' },
        el('div', null, R.portsTitle, R.portsNote, R.portsErr, R.portList),
        el('div', null, R.cuesTitle, R.cuesNote, listOf('cue'), el('div', { class: 'out-fb' }, el('label', { class: 'inp-check' }, R.fb, R.fbText), R.fbNote, R.fbSteps)))),
      sec('power', listOf('power')),
      sec('budget', listOf('budget'), R.strip),
      sec('sent', R.sentCounts, el('div', { class: 'out-sent-bar' }, el('label', { class: 'out-inline' }, R.sentKindText, R.sentKind), R.sentPause), R.sentErr, R.sentTable));
  }

  // a labelled field with its unit, and its error under it
  function field(sec, r, k, labelKey, o) {
    o = o || {};
    const fid = sec + ':' + r.id + ':' + k, id = 'out-' + fid;
    const inp = el('input', { type: 'text', id, class: NUM[sec][k] ? 'num-input' : null, 'data-fid': fid, autocomplete: 'off', spellcheck: 'false', maxlength: o.max || '60', inputmode: NUM[sec][k] ? 'decimal' : null, placeholder: o.ph,
      value: NUM[sec][k] ? locNum(r.f[k]) : r.f[k], 'aria-describedby': id + '-e', oninput: (e) => edited(sec, r, k, e.target.value), onblur: () => { O.touched[fid] = true; updateRows(); } });
    return el('div', { class: 'field out-field f-' + k + ' ' + (o.cls || '') }, el('label', { for: id, text: T(labelKey) + (o.unit ? ' ' : '') }, o.unit ? el('span', { class: 'sr-only', text: '(' + o.unit + ')' }) : null),
      el('span', { class: 'out-in' }, inp, o.unit ? el('span', { class: 'out-unit', 'aria-hidden': 'true', text: o.unit }) : null, o.after),
      el('span', { class: 'form-error out-err', id: id + '-e', 'data-err': fid, hidden: true }));
  }
  function pick(sec, r, k, labelKey, opts, cls) {
    const fid = sec + ':' + r.id + ':' + k, id = 'out-' + fid;
    return el('div', { class: 'field out-field f-' + k + ' ' + (cls || '') }, el('label', { for: id, text: T(labelKey) }),
      el('select', { id, 'data-fid': fid, 'aria-describedby': id + '-e', onchange: (e) => edited(sec, r, k, e.target.value, true) }, opts.map(([v, text]) => el('option', { value: v, selected: v === r.f[k], text }))),
      el('span', { class: 'form-error out-err', id: id + '-e', 'data-err': fid, hidden: true }));
  }
  const check = (fid, text, on, fn) => el('label', { class: 'inp-check out-check' }, el('input', { type: 'checkbox', 'data-fid': fid, checked: on, onchange: (e) => fn(e.target.checked) }), el('span', { text }));
  // a button that can't act right now stays focusable and says why in its title (and .out-why under it)
  const btn = (key, label, cls, fn) => el('button', { type: 'button', class: 'btn btn-small btn-ghost ' + cls, 'data-label': label, 'data-fid': key, onclick: (e) => { if (e.currentTarget.getAttribute('aria-disabled') !== 'true') fn(); } });
  const toggle = (attrs) => el('button', Object.assign({ type: 'button' }, attrs), el('span', { class: 'switch', 'aria-hidden': 'true' }, el('span', { class: 'switch-knob' })), el('span', { class: 'pool-text switch-state' }));
  function row(sec, r, fields, side) {
    return el('li', { class: 'out-row row-' + sec, 'data-id': r.id }, el('div', { class: 'out-fields' }, fields),
      el('div', { class: 'out-side' }, side, el('p', { class: 'out-warn', hidden: true }), el('p', { class: 'form-error out-row-err', role: 'alert', hidden: true })),
      el('button', { type: 'button', class: 'icon-only icon-danger out-del', 'data-fid': sec + ':' + r.id + ':del', 'data-label': 'remove_of', onclick: () => removeRow(sec, r) }, svg('i-trash')));
  }
  const statusBox = () => [el('p', { class: 'out-status' }), el('p', { class: 'form-error out-live-err', hidden: true }), el('p', { class: 'out-more' })];
  const toggleIn = (list, v, on) => (on ? (list.includes(v) ? list : list.concat(v)) : list.filter((x) => x !== v));
  const ROWS = {
    osc: (r) => row('osc', r, [
      field('osc', r, 'name', 'name', { cls: 'w-name' }), field('osc', r, 'host', 'address', { cls: 'w-addr', max: '253', ph: '192.168.1.20' }), field('osc', r, 'port', 'port', { cls: 'w-num' }),
      el('fieldset', { class: 'out-set' }, el('legend', { text: T('sends') }),
        SENDS.map((s) => check('osc:' + r.id + ':' + s, T(s), r.f.send.includes(s), (on) => edited('osc', r, 'send', toggleIn(r.f.send, s, on)))))],
    [toggle({ class: 'pool-toggle out-on', 'data-fid': 'osc:' + r.id + ':on', 'data-label': 'use_of', onclick: () => edited('osc', r, 'on', !r.f.on) }),
      statusBox(), btn('osc:' + r.id + ':test', 'test_of', 'out-test', () => testOsc(r)), el('p', { class: 'out-why' })]),
    cue: (r) => {
      const names = portNames(), ports = names.map((n) => [n, n]);
      if (r.f.port && !names.includes(r.f.port)) ports.push([r.f.port, T('port_gone', { name: r.f.port })]);
      return row('cue', r, [pick('cue', r, 'port', 'm_port', ports, 'w-name'), pick('cue', r, 'type', 'm_type', ['note', 'program', 'cc'].map((t) => [t, T(t)])),
        field('cue', r, 'channel', 'm_channel', { cls: 'w-num' }), pick('cue', r, 'mode', 'm_number', [['cue', T('num_cue')], ['fixed', T('num_fixed')]], 'w-addr'),
        r.f.mode === 'fixed' ? field('cue', r, 'number', 'm_value', { cls: 'w-num' }) : null], null);
    },
    power: (r) => {
      const f = r.f, gone = f.groups.filter((g) => !groupName(g));
      const radio = (v, key) => el('label', { class: 'inp-radio' }, el('input', { type: 'radio', name: 'out-scope-' + r.id, 'data-fid': 'power:' + r.id + ':scope-' + v, checked: f.scope === v, onchange: () => edited('power', r, 'scope', v, true) }), el('span', { text: T(key) }));
      const group = (id, text) => check('power:' + r.id + ':g-' + id, text, f.groups.includes(id), (on) => edited('power', r, 'groups', toggleIn(r.f.groups, id, on)));
      return row('power', r, [
        field('power', r, 'name', 'name', { cls: 'w-name' }), pick('power', r, 'kind', 'kind', KINDS.map((k) => [k, T(k)]), 'w-addr'),
        f.kind === 'http' ? [field('power', r, 'on_url', 'on_url', { cls: 'w-url', max: '500', ph: 'http://192.168.1.70/on' }), field('power', r, 'off_url', 'off_url', { cls: 'w-url', max: '500', ph: 'http://192.168.1.70/off' })]
          : [field('power', r, 'host', 'address', { cls: 'w-addr', max: '253', ph: '192.168.1.70' }), field('power', r, 'channel', 'relay', { cls: 'w-num' })],
        f.kind === 'tasmota' ? el('p', { class: 'hint out-full', text: T('pw_tasmota') }) : null,
        field('power', r, 'off_after', 'off_after', { cls: 'w-unit', unit: T('sec'), after: el('span', { class: 'out-after' }) }), field('power', r, 'warm_up', 'warm_up', { cls: 'w-unit', unit: T('sec') }),
        el('fieldset', { class: 'out-set' }, el('legend', { text: T('feeds') }), radio('room', 'room'), O.groups.length || f.groups.length ? radio('groups', 'some_groups') : el('span', { class: 'hint', text: T('no_groups') }),
          f.scope === 'groups' ? el('span', { class: 'out-groups' }, O.groups.map((g) => group(g.id, g.name)), gone.map((g) => group(g, T('missing', { id: g })))) : null,
          el('span', { class: 'form-error out-err', 'data-err': 'power:' + r.id + ':groups', hidden: true }))],
      [statusBox(), el('div', { class: 'out-btns' }, btn('power:' + r.id + ':son', 'sw_on_of', 'out-sw-on', () => switchPower(r, true)), btn('power:' + r.id + ':soff', 'sw_off_of', 'out-sw-off', () => switchPower(r, false))), el('p', { class: 'out-why' })]);
    },
    budget: (r) => {
      const gs = (r.f.group === PICK ? [[PICK, T('bg_pick')]] : []).concat([['', T('room')]], O.groups.map((g) => [g.id, g.name]));
      if (r.f.group && r.f.group !== PICK && !groupName(r.f.group)) gs.push([r.f.group, T('missing', { id: r.f.group })]);
      return row('budget', r, [
        field('budget', r, 'name', 'name', { cls: 'w-name' }), pick('budget', r, 'group', 'covers', gs, 'w-addr'),
        field('budget', r, 'amps', 'amps', { cls: 'w-unit', unit: 'A' }), field('budget', r, 'volts', 'volts', { cls: 'w-unit', unit: 'V' }),
        field('budget', r, 'ma_per_led', 'ma', { cls: 'w-unit', unit: 'mA' }), field('budget', r, 'idle_ma', 'idle', { cls: 'w-unit', unit: 'mA' }),
        el('p', { class: 'hint out-full' })],
      [statusBox(), meter()]);
    },
  };

  // ---------------------------------------------------------------- rendering
  function render() {
    if (!R.view) return;
    const remote = host.remote(), phone = O.phone && !remote;
    if (O.sub === 'sent' && O.live && !sandbox()) O.sub = 'pixels';
    setText(R.heading, T('title'));
    const note = remote ? T('remote') : O.old ? T('too_old') : '';
    R.note.hidden = !note; setText(R.note, note);
    R.err.hidden = remote || !O.err;
    setText(R.err.firstChild, O.err ? T('load_err', { msg: O.err }) : '');
    setText(R.err.querySelector('button'), T('retry'));
    const body = !note && !phone && O.loaded;
    R.subs.hidden = !!note || phone;
    R.loading.hidden = !!note || O.loaded || !!O.err || phone;
    setText(R.loading, T('loading'));
    R.notOn.hidden = !body || isOn() || O.sub === 'sent';
    setText(R.notOnText, T('not_on', { on: host.nameOf(onLights()), open: host.nameOf(O.pid) }));
    setText(R.notOnRun, T('run_open', { name: host.nameOf(O.pid) }));
    for (const s of SUBS) R.secs[s].hidden = !body || s !== O.sub;
    R.phone.hidden = !!note || !phone;
    setText(R.intro, T('intro_' + O.sub));
    setText(R.setupLink, T('open_setup')); setText(R.strip, T('bg_strip'));
    renderSubs(); renderBar();
    if (phone) { renderPhone(); return; }
    if (!body) return;
    renderPixels(); renderRef(); renderLists(); renderMidi(); renderSent();
    if (O.sub === 'patch') { wantPatch(); renderPatch(); }
  }
  function renderSubs() {
    if (!R.view) return;
    R.subs.setAttribute('aria-label', T('sections'));
    const bad = errIn();
    for (const a of R.subs.querySelectorAll('.seg-link')) {
      const s = a.dataset.sub, dm = a.querySelector('.seg-dirty');
      a.hidden = s === 'sent' && !sandbox();
      setText(a.querySelector('.seg-text'), T('sec_' + s));
      dm.hidden = !O.dirtyIn[s];
      dm.title = T('unsaved');
      dm.replaceChildren(el('span', { class: 'sr-only', text: ' (' + T('unsaved').toLowerCase() + ')' }));
      const em = a.querySelector('.seg-err');
      em.hidden = !bad[s]; em.title = T('err_mark');
      if (em.dataset.sig !== lang()) { em.dataset.sig = lang(); em.replaceChildren(el('span', { 'aria-hidden': 'true', text: '!' }), el('span', { class: 'sr-only', text: ' (' + T('err_mark').toLowerCase() + ')' })); }
      if (s === O.sub) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    }
  }
  function renderBar() {
    if (!R.view) return;
    if (!O.dirty || (O.saveErr === T('fix_first') && !Object.keys(O.bad).length)) O.saveErr = null;
    R.bar.hidden = host.remote() || O.old || !O.loaded || (O.phone && !O.dirty);   // (a window made narrow with unsaved changes can still save them)
    R.intro.hidden = O.phone || R.bar.hidden;
    setText(R.fileErr, O.fileErr ? errText(O.fileErr) : ''); R.fileErr.hidden = R.intro.hidden || !O.fileErr;   // (the phone view has its own)
    const need = O.dirty || !!O.fileErr;                               // a broken outputs file is replaced by saving it
    R.saveBox.hidden = !need && (O.sub === 'pixels' || O.sub === 'patch' || O.sub === 'sent');       // nothing to save there
    setText(R.state, O.saving ? T('saving') : O.dirty ? T('unsaved') : T(O.fileErr ? 'file_save' : 'saved'));
    R.state.classList.toggle('is-dirty', O.dirty);
    R.bar.classList.toggle('is-dirty', O.dirty); R.bar.classList.toggle('is-empty', R.saveBox.hidden);
    setText(R.save, T('save')); setText(R.discard, T('discard'));
    for (const b of [R.save, R.discard]) {
      const can = (b === R.save ? need : O.dirty) && !O.saving;
      b.setAttribute('aria-disabled', can ? 'false' : 'true'); b.title = can ? '' : O.saving ? T('saving') : T('nothing_save');
    }
    R.conflict.hidden = !O.conflict; setText(R.conflictText, T('conflict')); setText(R.conflictGo, T('conflict_go'));
    R.saveErr.hidden = !O.saveErr || O.conflict;
    setText(R.saveErr, O.saveErr ? T('save_err', { msg: O.saveErr }) : '');
  }
  function renderLists() {
    if (!R.view || !O.d || O.phone) return;
    for (const sec of LISTS) {
      const list = R.lists[sec], rows = O.d[sec];
      const sig = lang() + '|' + O.ver + '|' + O.gen + stable(O.groups) + (sec === 'cue' ? portNames().join('|') : '');
      if (list.dataset.sig !== sig) {
        list.dataset.sig = sig;
        const fid = list.contains(document.activeElement) ? document.activeElement.dataset.fid : null;
        list.replaceChildren(...rows.map((r) => ROWS[sec](r)));
        if (fid) { const f = list.querySelector('[data-fid="' + CSS.escape(fid) + '"]'); if (f) f.focus({ preventScroll: true }); }
      }
      list.hidden = !rows.length;
      R['none_' + sec].hidden = rows.length > 0;
      if (sec === 'budget' && O.fileErr) R.none_budget.hidden = true;        // (what the file said isn't known)
      setText(R['none_' + sec], T({ osc: 'osc_none', cue: 'cue_none', power: 'pw_none', budget: 'bg_none' }[sec]));
      const add = R['add_' + sec], noPort = sec === 'cue' && !portNames().length, full = rows.length >= MAX[sec];
      setText(add.querySelector('.out-add-text'), T({ osc: 'osc_add', cue: 'cue_add', power: 'pw_add', budget: 'bg_add' }[sec]));
      add.setAttribute('aria-disabled', noPort || full ? 'true' : 'false');
      setText(R['why_' + sec], noPort ? T('cue_noport') : full ? T('max_rows', { n: MAX[sec] }) : '');
    }
    R.fb.checked = O.d.feedback;
    updateRows();
  }
  // errors, labels and live values, in place: a tick of the live feed never rebuilds a row under the keyboard
  function updateRows() {
    if (!R.view || !O.d || O.phone) return;
    const L = live();
    for (const sec of LISTS) for (const li of R.lists[sec].children) {
      const r = O.d[sec].find((x) => x.id === li.dataset.id);
      if (!r) continue;
      const name = rowName(sec, r), key = sec + ':' + r.id, f = r.f;
      for (const e of li.querySelectorAll('[data-err]')) {
        const k = e.dataset.err, msg = O.bad[k] && (O.tried || O.touched[k]) ? O.bad[k] : '';
        e.hidden = !msg; setText(e, msg);
        const inp = li.querySelector('[data-fid="' + CSS.escape(k) + '"]');
        if (inp) inp.setAttribute('aria-invalid', msg ? 'true' : 'false');
      }
      for (const n of li.querySelectorAll('.w-name input, .w-name select')) if (n.title !== n.value) n.title = n.value;   // (a long name)
      for (const b of li.querySelectorAll('[data-label]')) {
        const t = T(b.dataset.label, { name });
        if (b.getAttribute('aria-label') !== t) b.setAttribute('aria-label', t);
        if (b.classList.contains('out-del')) b.title = t;
      }
      const err = li.querySelector('.out-row-err');
      err.hidden = !O.rowErr[key]; setText(err, O.rowErr[key] || '');
      const st = li.querySelector('.out-status'), more = li.querySelector('.out-more'), isSaved = !!savedRow(sec, r.id);
      const s = L && sec !== 'cue' && isSaved ? arr(L[sec]).find((x) => x && x.id === r.id) : null;
      const noAddr = (sec === 'osc' || sec === 'power') && lacksAddr(sec, r.id);
      const warn = [noAddr ? T('dropped') : ''], red = (text) => { const e = li.querySelector('.out-live-err'); setText(e, text); e.hidden = !text; };
      const why = li.querySelector('.out-why');
      if (why) setText(why, !noAddr && isOn() && rowDirty(sec, r) ? T('not_saved') : '');   // (the other reasons are said above)
      const gate = (sel, text) => { const b = li.querySelector(sel), why = actBlock(sec, r); setText(b, text); b.setAttribute('aria-disabled', why || O.acting[key] ? 'true' : 'false'); b.title = why; };
      const status = (text) => setText(st, noAddr ? T('set_address') : s ? text() : isSaved && isOn() && Date.now() - O.savedAt > 3000 ? T('no_live') : '');
      if (sec === 'osc') {
        const t = li.querySelector('.out-on');
        t.setAttribute('aria-pressed', String(f.on)); setText(t.querySelector('.pool-text'), f.on ? T('on') : T('off'));
        status(() => oscText(s));
        red(s && s.last_error && !noAddr ? T('last_err', { msg: errText(s.last_error) }) : '');
        gate('.out-test', T('test'));
      } else if (sec === 'cue') {
        const p = portList().find((x) => x.name === f.port);
        warn.push(!f.port ? '' : !p || p.status === 'missing' ? T('port_is_missing') : !p.on ? T('port_is_off') : '');
      } else if (sec === 'power') {
        status(() => pwState(s));
        st.dataset.state = s && !noAddr ? s.state : '';
        setText(more, s ? pwMore(s) : '');
        red(s && !noAddr ? pwErr(s) : '');
        gate('.out-sw-on', T('sw_on')); gate('.out-sw-off', T('sw_off'));
        const gone = f.scope === 'groups' ? f.groups.filter((g) => !groupName(g)) : [], n = parseNum(f.off_after);
        warn.push(f.kind === 'http' ? T('pw_http') : '', gone.length && !(s && /^The groups it feeds are gone/.test(s.error)) ? T('pw_missing', { ids: gone.join(', ') }) : '');
        setText(li.querySelector('.out-after'), fin(n) && n >= 60 ? T('is_min', { n: fmt(n / 60, 1) }) : '');
      } else {
        status(() => bgText(s));
        red(s ? bgErr(s) : '');
        setText(more, s ? bgMore(s) : '');
        more.classList.toggle('is-limiting', !!(s && bgLow(s) != null && !bgOver(s)));
        more.classList.toggle('is-err', !!(s && bgOver(s)));
        const m = li.querySelector('.out-meter'); m.hidden = !s || !fin(s.amps) || !!s.unlimited; paintMeter(m, s);
        const g = O.groups.find((x) => x.id === f.group), pickG = f.group === PICK, gone = f.group && !g && !pickG, leds = f.group ? (g ? g.leds : 0) : O.leds;
        const a = leds * (parseNum(f.ma_per_led) + parseNum(f.idle_ma)) / 1000, watts = a * parseNum(f.volts);
        const idle = leds * parseNum(f.idle_ma) / 1000;
        warn.push(pickG ? '' : gone ? (s && s.error ? '' : T('bg_missing')) : idle > parseNum(f.amps) ? T('bg_idle', { a: fmt(idle, 1) }) : '');
        setText(li.querySelector('.out-full'), gone || pickG || !fin(watts) ? '' : leds ? T('full', { leds: leds === 1 ? T('led_1') : T('led_n', { n: fmt(leds) }), a: fmt(a, 1), w: fmt(watts) }) : T('full_0'));
      }
      const w = li.querySelector('.out-warn'), text = warn.filter(Boolean).join('\n');
      w.hidden = !text; setText(w, text);
    }
  }

  // ---- Pixels
  const isNet = (x) => x.protocol === 'artnet' || x.protocol === 'sacn' || x.protocol === 'usbdmx';
  const protoOf = (x) => (x.virtual ? 'virtual' : isNet(x) ? x.protocol : 'ddp');
  const addrOf = (x) => (x.protocol === 'usbdmx' ? x.port : x.ip);     // (a USB DMX interface's port is its address; also a patch row's)
  const uniMax = (proto) => (proto === 'sacn' ? 63999 : proto === 'usbdmx' ? 0 : 32767);   // (outputs.UNIVERSES)
  const needsAddr = (x) => isNet(x) && !addrOf(x) && (x.protocol !== 'sacn' || !!x.address_dropped);
  const table = (cols, rows) => el('table', { class: 'inp-table out-table' }, el('thead', null, el('tr', null, cols.map((k) => el('th', { scope: 'col' }, k === 'actions' ? el('span', { class: 'sr-only', text: T(k) }) : T(k))))), el('tbody', null, rows));
  function renderPixels() {
    const sig = lang() + isOn() + O.devVer;
    if (R.px.dataset.sig !== sig) {
      R.px.dataset.sig = sig;
      const cell = (label, text, fn) => el('button', { type: 'button', class: 'link-btn out-cell-btn', 'aria-label': label, text, onclick: fn });
      const devs = O.devices.filter((x) => !isObj(x.fixture)), nfx = O.devices.length - devs.length;   // (DMX fixtures: the Patch)
      const fxLine = nfx ? el('p', { class: 'out-fx-line' }, T(nfx === 1 ? 'fx_line_1' : 'fx_line', { n: fmt(nfx) }) + ' ', el('a', { class: 'link-btn', href: '#outputs/patch', text: T('fx_line_go') })) : '';
      R.px.replaceChildren(devs.length ? table(['col_dev', 'col_proto', 'col_addr', 'col_uni', 'col_leds', 'col_live', 'actions'], devs.map((x) => {
        const p = protoOf(x), name = x.name || x.mac, u = x.universes;
        return el('tr', { 'data-mac': x.mac }, el('th', { scope: 'row', text: name }), el('td', { text: T('p_' + p) }),
          el('td', null, needsAddr(x) ? cell(T(p === 'usbdmx' ? 'set_port' : 'set_address') + ': ' + name, T(p === 'usbdmx' ? 'set_port' : 'set_address'), () => host.editDevice(x.mac))
            : addrOf(x) || (p === 'sacn' ? T('multicast') : p === 'virtual' ? '–' : T('no_addr'))),
          el('td', { text: !Array.isArray(u) || p === 'usbdmx' ? '–' : u[0] === u[1] ? String(u[0]) : u[0] + '–' + u[1] }),
          el('td', { text: fmt(sum(x.strips)) }), el('td', { class: 'out-px-live' }),
          el('td', { class: 'out-px-acts' }, isNet(x) ? [isOn() && !needsAddr(x) ? cell(T('identify_of', { name }), T('identify'), () => identify(x)) : null, cell(T('edit_of', { name }), T('edit'), () => host.editDevice(x.mac))] : null));
      })) : el('p', { class: 'hint', text: T(nfx ? 'px_none_fx' : 'px_none') }), fxLine);
    }
    paintPixels();
  }
  function paintPixels() {
    const L = live();
    for (const tr of R.px.querySelectorAll('tr[data-mac]')) {
      const p = L && arr(L.pixels).find((x) => x && x.mac === tr.dataset.mac), td = tr.querySelector('.out-px-live');
      const err = p && p.error !== 'Set the address.' ? p.error : null;   // (that one is said in the Address column)
      setText(td, p ? (err ? errText(err) : pxText(p)) : isOn() ? T('no_live') : '–');
      td.classList.toggle('is-err', !!err);
      td.classList.toggle('is-live', !!(p && !err && p.pps > 0));
    }
  }

  // ---- OSC: what each category sends
  function renderRef() {
    if (R.ref.dataset.sig === lang()) return;
    R.ref.dataset.sig = lang();
    const A = { beat: ['/roomlights/beat i', '/roomlights/bpm f'], show: ['/roomlights/show/cue s', '/roomlights/show/state s'], controls: ['/roomlights/control/<name> f'],
      groups: ['/roomlights/group/<id>/rgb f f f', '/roomlights/group/<id>/level f'], state: ['/roomlights/brightness f', '/roomlights/mode s', '/roomlights/calm i'] };
    R.ref.replaceChildren(el('h3', { class: 'sub-title', text: T('ref') }), el('dl', { class: 'out-ref-list' },
      SENDS.map((s) => el('div', null, el('dt', { text: T(s) }), el('dd', null, A[s].map((x) => el('code', { text: x })), el('span', { class: 'hint', text: T('r_' + s) }))))));
  }

  // ---- MIDI
  function renderMidi() {
    if (!R.view || !O.loaded || O.phone || O.sub !== 'midi') return;
    for (const [n, k] of [[R.portsTitle, 'ports'], [R.portsNote, 'ports_note'], [R.fbText, 'feedback'], [R.fbNote, 'feedback_note'], [R.cuesTitle, 'cues'], [R.cuesNote, 'cues_note']]) setText(n, T(k));
    if (R.fbSteps.dataset.sig !== lang()) {
      R.fbSteps.dataset.sig = lang();
      const step = (k, href) => { const [a, b] = T(k).split('{link}'); return el('li', null, a, href ? el('a', { class: 'link-btn', href, text: T(k + 'l') }) : null, b || null); };
      R.fbSteps.replaceChildren(step('fb_1', '#inputs/midi'), step('fb_2'), step('fb_3', '#inputs'));
    }
    R.portsErr.hidden = !O.midiErr; setText(R.portsErr, O.midiErr || '');
    const list = portList(), L = anyLive(), none = O.midi && O.midi.supported === false ? 'midi_unsupported' : 'ports_none';
    const sig = lang() + none + list.map((p) => p.name).join('|');
    if (R.portList.dataset.sig !== sig) {
      R.portList.dataset.sig = sig;
      const had = R.portList.contains(document.activeElement) ? document.activeElement.dataset.fid : null;
      R.portList.replaceChildren(...(list.length ? list.map((p) => el('li', { class: 'device', 'data-port': p.name },
        el('span', { class: 'device-info' }, el('span', { class: 'device-name', text: p.name }), el('span', { class: 'device-meta' })),
        toggle({ class: 'pool-toggle', 'data-fid': 'port:' + p.name, 'aria-label': T('use_port', { name: p.name }), onclick: () => togglePort(p.name) }))) : [el('li', { class: 'empty-row', text: T(none) })]));
      if (had) { const b = R.portList.querySelector('[data-fid="' + CSS.escape(had) + '"]'); if (b) b.focus({ preventScroll: true }); }
    }
    for (const li of R.portList.querySelectorAll('[data-port]')) {
      const p = list.find((x) => x.name === li.dataset.port), s = L && arr(L.midi).find((x) => x && x.port === p.name), meta = li.querySelector('.device-meta');
      const st = p.status || (s && s.status) || 'ok';
      setText(meta, T(st === 'missing' ? 'port_missing' : st === 'error' ? 'port_error' : 'port_ok') + (p.on && s ? ' · ' + mpsText(s) : ''));
      meta.classList.toggle('is-err', st === 'error');
      li.querySelector('.pool-toggle').setAttribute('aria-pressed', String(p.on));
      setText(li.querySelector('.pool-text'), p.on ? T('on') : T('off'));
    }
    renderLists();
  }

  // ---------------------------------------------------------------- the sandbox's record
  const SENT = { ddp: 'DDP', artnet: 'Art-Net', sacn: 'sACN', usbdmx: 'USB DMX', osc: 'OSC', http: 'HTTP', midi: 'MIDI' };
  const kindOf = (x) => SENT[x.proto] || SENT[x.kind] || (/^(DDP|Art-Net|sACN)\b/.exec(str(x.what)) || ['', 'OSC'])[1];
  const hex = (s) => str(s).slice(0, 32).replace(/(..)(?=.)/g, '$1 ');
  function dmxText(h) {                                                // the first channels that aren't 0
    const out = [];
    for (let i = 0; i < h.length && out.length < 13; i += 2) { const v = parseInt(h.substr(i, 2), 16); if (v) out.push((i / 2 + 1) + ':' + v); }
    return !out.length ? T('all_zero') : out.slice(0, 12).join(' ') + (out.length > 12 ? ' …' : '');
  }
  const bytesOf = (x) => { const k = x.proto || x.kind; return x.dmx ? dmxText(str(x.dmx)) : k === 'artnet' || k === 'sacn' || k === 'usbdmx' ? T('not_kept') : hex(x.bytes); };   // (older rows keep no channels, and a header says nothing)
  async function loadSent() {
    const k = O.sent.kind;
    try {
      const r = await req('GET', '/api/outputs/sent?limit=100' + (k === 'all' ? '' : '&kind=' + k));
      if (k !== O.sent.kind) return;
      O.sent.list = arr(r && r.sent).filter(isObj).reverse();
      O.sent.counts = isObj(r && r.counts) ? r.counts : {}; O.sent.err = null;
    } catch (e) { O.sent.err = e.message; }
    renderSent();
  }
  function pollSent() {
    clearTimeout(O.sent.timer);
    if (!O.visible || O.phone || O.sub !== 'sent' || !sandbox() || O.sent.paused || document.hidden) return;
    loadSent().finally(() => { clearTimeout(O.sent.timer); O.sent.timer = setTimeout(pollSent, 2000); });
  }
  function renderSent() {
    if (!R.view || O.sub !== 'sent') return;
    const s = O.sent;
    setText(R.sentCounts, Object.entries(s.counts).map(([k, n]) => (SENT[k] || k) + ' ' + fmt(n)).join(' · '));
    setText(R.sentKindText, T('show_kind')); setText(R.sentPause, T(s.paused ? 'resume' : 'pause'));
    if (R.sentKind.dataset.sig !== lang()) { R.sentKind.dataset.sig = lang(); R.sentKind.replaceChildren(...['all'].concat(Object.keys(SENT)).map((k) => el('option', { value: k, selected: k === s.kind, text: SENT[k] || T('k_all') }))); }
    R.sentErr.hidden = !s.err; setText(R.sentErr, s.err || '');
    R.sentTable.replaceChildren(!s.list ? el('p', { class: 'hint', text: T('loading') }) : !s.list.length ? el('p', { class: 'hint', text: T(s.counts[s.kind] > 0 ? 'sent_gone' : 'sent_none') })
      : table(['col_time', 'col_kind', 'col_to', 'col_what', 'col_size', 'col_hex'], s.list.map((x) => el('tr', null,
        el('td', { text: fin(x.at) ? timeOf(x.at) : '' }), el('td', { text: kindOf(x) }), el('td', { text: str(x.to) }), el('td', { class: 'out-what', text: str(x.what) }),
        el('td', { text: x.size == null ? '' : fmt(x.size) }), el('td', null, el('code', { title: str(x.bytes), text: bytesOf(x) }))))));
  }

  // ---------------------------------------------------------------- phones: read-only, the project on the lights
  // a status row's output as the desktop names it ("Art-Net 3 · 192.168.1.70"): the server's name, else read from its key
  function statusOutName(o) {
    if (o.name && lang() === 'en') return str(o.name);                 // (the server's name; its "no address" and "no port" are English)
    const m = /^(artnet|sacn):([^:]*):(\d+)$/.exec(str(o.key));
    if (m) return outName({ protocol: m[1], ip: m[2], universe: Number(m[3]) });
    if (o.protocol === 'usbdmx') return outName({ protocol: 'usbdmx', port: str(o.to) });
    return [PROTO(o.protocol), str(o.to)].filter(Boolean).join(' ');
  }
  function renderPhone() {
    if (!R.view || !O.phone || R.phone.hidden) return;
    const L = anyLive(), item = (id, name, main, more, err, o) => Object.assign({ id: str(id), name: str(name), main, more, err }, o);
    const midi = (s) => (s.status === 'missing' ? T('port_missing') : s.status === 'error' ? T('port_error') : s.on ? mpsText(s) : T('off'));
    const groups = !L ? [] : [
      ['pixels', arr(L.pixels).filter((p) => isObj(p) && p.protocol !== 'dmx' && !isObj(p.fixture) && !(L.project === O.pid && O.devices.some((x) => x.mac === p.mac && isObj(x.fixture)))).map((p) => item(p.mac, p.name || p.mac, p.error ? '' : pxText(p), [STR.en['p_' + p.protocol] ? T('p_' + p.protocol) : str(p.protocol),
        p.to || (p.protocol === 'virtual' ? '' : T('no_addr_l')), p.protocol === 'usbdmx' ? '' : uniText(p.universes, 'net_meta')].filter(Boolean).join(' · '), errText(p.error),
        { live: !p.error && p.pps > 0 }))],
      // the DMX universes (phase 14a): sending while any output sends; each output's protocol and address below
      ['patch', (Object.keys(fxErrors(L.project)).length ? [item('fx-errors', T('fxe_title'), '', '', fxErrText(fxErrors(L.project)))] : []).concat(arr(L.universes).filter(isObj).map((u) => {
        const outs = arr(u.outputs).filter(isObj), ok = outs.filter((o) => !o.error), best = ok.reduce((a, o) => (a && a.pps >= (o.pps || 0) ? a : o), null);
        return item(u.id, str(u.name, u.id), best ? pxText(best) : outs.length ? '' : T('uni_noout'),
          outs.map(statusOutName).join(' · '), errText((outs.find((o) => o.error) || {}).error), { live: !!best && best.pps > 0 });
      }))],
      ['osc', arr(L.osc).map((s) => item(s.id, s.name, oscText(s), '', errText(s.last_error)))],
      ['midi', arr(L.midi).map((s) => item(s.port, s.port, midi(s), '', ''))],
      ['power', arr(L.power).map((s) => item(s.id, s.name, pwState(s), pwMore(s), errText(s.error), { state: s.state }))],
      ['budget', arr(L.budget).map((s) => item(s.id, s.name, bgText(s), bgMore(s), bgErr(s), { m: s, lime: bgLow(s) != null && !bgOver(s), over: bgOver(s) }))]];
    const file = L && L.error ? errText(L.error) : '';
    const sig = lang() + host.nameOf(onLights()) + isOn() + !!L + JSON.stringify(groups.map(([s, items]) => [s, items.map((x) => [x.id, x.name])]));
    if (R.phone.dataset.sig !== sig) {                                  // (new rows; a tick only changes their text, so a meter glides)
      R.phone.dataset.sig = sig;
      R.phone.replaceChildren(isOn() ? '' : el('p', { class: 'out-phone-on', text: T('phone_on', { name: host.nameOf(L ? L.project : onLights()) }) }), el('p', { class: 'hint', text: T('phone_note') }),
        el('p', { class: 'form-error out-phone-file' }), L ? '' : el('p', { text: T('no_live') }),
        ...groups.map(([s, items]) => el('section', null, el('h3', { class: 'sub-title', text: T('sec_' + s) }), items.length ? el('ul', { class: 'out-phone-list' }, items.map((x) =>
          el('li', { 'data-id': s + ':' + x.id }, el('span', { class: 'out-phone-name', text: x.name }), el('span', { class: 'out-phone-main' }), el('span', { class: 'form-error' }), el('span', { class: 'device-meta out-more' }), x.m ? meter() : null))) : el('p', { class: 'hint', text: T('none') }))));
    }
    const fe = R.phone.querySelector('.out-phone-file');
    setText(fe, file); fe.hidden = !file;
    const lis = {};
    for (const li of R.phone.querySelectorAll('li[data-id]')) lis[li.dataset.id] = li;
    for (const [s, items] of groups) for (const x of items) {
      const li = lis[s + ':' + x.id];
      if (!li) continue;
      const [, main, err, more, m] = li.children;
      setText(main, x.main); setText(err, x.err); setText(more, x.more);
      err.hidden = !x.err; more.hidden = !x.more;
      if (s === 'power') { main.classList.add('out-status'); main.dataset.state = x.state; }
      main.classList.toggle('is-live', !!x.live);                 // sending: a red dot in front (outputs.css)
      more.classList.toggle('is-limiting', !!x.lime); more.classList.toggle('is-err', !!x.over);
      if (m) { m.hidden = !fin(x.m.amps) || !!x.m.unlimited; paintMeter(m, x.m); }
    }
  }

  // ---------------------------------------------------------------- live feed
  // Pixels and Patch follow the project's devices when they change elsewhere (Setup, another tab, the API): on a state
  // message (every change the server announces) and every 5 s while one of them shows
  let devTick = 0, devBusy = false, lastChange = null;
  async function refreshDevices() {
    if (devBusy || O.busy || !O.loaded || host.remote() || (host.listed && !host.listed())) return;
    const pid = O.pid, gen = O.gen;
    devBusy = true;
    try {
      const p = await req('GET', pidPath(pid));
      const devs = arr(p && p.devices).filter(isObj);
      if (gen !== O.gen || stable(devs) === stable(O.devices)) return;
      O.devices = devs; O.devVer++; O.leds = devs.reduce((a, x) => a + sum(x.strips), 0);
      render();
    } catch (e) { /* offline: the next try */ } finally { devBusy = false; }
  }
  const devViews = () => O.visible && !document.hidden && (O.sub === 'pixels' || O.sub === 'patch');
  function paintLive() {                                               // once a second while the tab shows (countdowns too)
    if (!O.visible || document.hidden) return;
    watchPatch(); wantErrs();                                                      // (the open project's rev, and changes that waited for a field)
    if (devViews() && ++devTick % 5 === 0) refreshDevices();
    if (!O.phone && O.loaded) renderSubs();                            // the error markers
    if (O.phone) renderPhone();
    else if (!O.loaded) return;
    else if (O.sub === 'pixels') paintPixels();
    else if (O.sub === 'patch') { if (FX.data && R.ptBody && !R.ptBody.hidden) { paintUnis(); renderTable(); } }
    else if (O.sub === 'midi') renderMidi();
    else updateRows();
  }
  function onLive(m) {
    if (!isObj(m) || !isObj(m.outputs)) return;
    const was = sandbox(), first = !anyLive();
    O.live = m.outputs; O.liveAt = Date.now(); O.known = true;
    noteLow(); watchRev(); watchPatch();
    for (const s of arr(O.live.power).filter(isObj)) {                  // a switch that changed is said to screen readers
      const k = O.live.project + '|' + s.id;
      if (O.visible && O.states[k] && O.states[k] !== s.state) host.announce(T('sw_state', { name: s.name, state: pwState(s) }));
      O.states[k] = s.state;
    }
    if (O.old) { O.old = false; if (O.visible) load(); }                // the server was restarted with outputs
    if (first || was !== sandbox()) { render(); pollSent(); }
  }

  // ---------------------------------------------------------------- DMX fixtures: universes, the fixture table, held values, profiles, the monitor
  // (outputs.py, docs/outputs.md "DMX fixtures", phase 14a). GET /fixtures sends the profiles (built in and the project's
  // own), the universes and the patch; the fixtures themselves are the project's devices with "fixture" set.
  const COLOURS = ['red', 'green', 'blue', 'white', 'amber', 'uv', 'cyan', 'magenta', 'yellow'];
  const LEVELS = ['dimmer'].concat(COLOURS);
  const DRIVEN = ['dimmer', 'shutter', 'color_wheel'];                 // set by the effect (outputs.py "What is sent")
  const HELD = ['pan', 'tilt', 'pan_tilt_speed', 'color_wheel2', 'gobo', 'gobo2', 'gobo_rotation', 'zoom', 'focus', 'iris', 'prism', 'prism_rotation',
    'frost', 'effect', 'effect_speed', 'fog', 'control'];
  const ATTRS = DRIVEN.concat(HELD);
  const HOME_ONLY = ['control', 'fog'];                                // only ever at home: a typo can't reset a head or start the fog
  const RKINDS = ['dimmer', 'open', 'closed', 'strobe', 'slot', 'rotate', 'off', 'none', 'other'];
  const WHEELS = ['color_wheel', 'color_wheel2'];                      // (a colour only on their slot ranges)
  const HOME_KINDS = ['open', 'slot', 'off', 'none'];
  const MAX_DEV = 64, MAX_FX = 512, MAX_UNI = 256, MAX_OUTS = 4, MAX_RANGES = 64, PAGE = 100;
  const STROBE = { fixed: 0, name: 'Strobe' };
  // (the server's list, outputs.BUILTIN, replaces this one when GET /fixtures has answered: it has dimstrobe and spot8)
  let BUILTIN = [['dimmer', ['dimmer']], ['rgb', ['red', 'green', 'blue']], ['rgbw', ['red', 'green', 'blue', 'white']], ['rgba', ['red', 'green', 'blue', 'amber']],
    ['rgbaw', ['red', 'green', 'blue', 'amber', 'white']], ['rgbwauv', ['red', 'green', 'blue', 'white', 'amber', 'uv']], ['drgb', ['dimmer', 'red', 'green', 'blue']],
    ['rgbd', ['red', 'green', 'blue', 'dimmer']], ['drgbs', ['dimmer', 'red', 'green', 'blue', STROBE]], ['drgbws', ['dimmer', 'red', 'green', 'blue', 'white', STROBE]],
    ['par7', ['dimmer', 'red', 'green', 'blue', STROBE, { fixed: 0, name: 'Mode' }, { fixed: 0, name: 'Speed' }]],
    ['par8', ['dimmer', 'red', 'green', 'blue', 'white', STROBE, { fixed: 0, name: 'Mode' }, { fixed: 0, name: 'Speed' }]],
    ['cmy', ['cyan', 'magenta', 'yellow']]].map(([id, channels]) => ({ id, channels, cells: 1 }));
  const isAttr = (c) => isObj(c) && typeof c.attr === 'string';
  const isFixedCh = (c) => isObj(c) && !isAttr(c);
  const isColour = (c) => typeof c === 'string' && COLOURS.includes(c.replace(/^fine:/, ''));
  const isDimmer = (c) => c === 'dimmer' || c === 'fine:dimmer';
  const chFine = (c) => (isAttr(c) ? !!c.fine : typeof c === 'string' && /^fine:/.test(c));
  // the positions of the channels repeated once per cell: the colours, or (no colour channels) the dimmer (outputs._repeated)
  const repeated = (chs) => { const a = arr(chs), c = a.map((x, k) => (isColour(x) ? k : -1)).filter((k) => k >= 0); return c.length ? c : a.map((x, k) => (isDimmer(x) ? k : -1)).filter((k) => k >= 0); };
  const fxWidth = (chs, cells) => arr(chs).length + repeated(chs).length * Math.max(0, (Number(cells) || 1) - 1);
  const attrName = (a) => (STR.en['at_' + a] != null ? T('at_' + a) : a);
  const chName = (c) => (isAttr(c) ? (str(c.name).trim() || attrName(c.attr) + (c.fine ? ' ' + T('fine_tag') : ''))   // (a fine channel's own name says so already)
    : isObj(c) ? (c.name ? T('ch_fixed_nv', { name: c.name, v: c.fixed }) : T('ch_fixed_v', { v: c.fixed }))
      : /^fine:/.test(c) ? T('ch_fine', { x: T('lv_' + c.slice(5)) }) : T('lv_' + c));
  // [channel] in DMX order, cells expanded (outputs.fixture_layout), each {c, cell}
  function layoutOf(chs, cells) {
    const a = arr(chs), idx = repeated(a), n = Math.max(1, Number(cells) || 1);
    if (n <= 1 || !idx.length) return a.map((c) => ({ c, cell: null }));
    const i = idx[0], j = idx[idx.length - 1] + 1, out = a.slice(0, i).map((c) => ({ c, cell: null }));
    for (let k = 0; k < n; k++) for (const c of a.slice(i, j)) out.push({ c, cell: k });
    return out.concat(a.slice(j).map((c) => ({ c, cell: null })));
  }
  // the profile's default home for an attribute channel (outputs.py): the start of its first open, slot, off or none
  // range, else 0; pan and tilt the middle
  function homeOf(c, fine) {
    if (fin(c.home)) return c.home;
    const r = arr(c.ranges).filter(isObj).find((x) => HOME_KINDS.includes(x.kind));
    if (r) return fine ? r.from * 256 : r.from;
    return c.attr === 'pan' || c.attr === 'tilt' ? (fine ? 32768 : 128) : 0;
  }
  // the attributes a fixture's own values can set: held ones (not control or fog), and a colour wheel next to colour-mixing channels
  function heldOf(prof) {
    const chs = arr(prof && prof.channels), mix = chs.some(isColour), out = [];
    for (const c of chs) {
      if (!isAttr(c) || c.fine || HOME_ONLY.includes(c.attr) || out.some((h) => h.attr === c.attr)) continue;
      if (!HELD.includes(c.attr) && !(c.attr === 'color_wheel' && mix)) continue;
      const fine = chs.some((x) => isAttr(x) && x.fine && x.attr === c.attr);
      out.push({ attr: c.attr, name: str(c.name).trim() || attrName(c.attr), fine, max: fine ? 65535 : 255, home: homeOf(c, fine), ranges: arr(c.ranges).filter(isObj) });
    }
    return out;
  }
  // the held attributes of a profile: the server's list (GET /fixtures "attrs", with the computed home), else worked out here
  function heldFor(id, prof) {
    const a = FX.data && isObj(FX.data.attrs) ? FX.data.attrs[id] : null;
    if (!Array.isArray(a)) return prof ? heldOf(prof) : [];
    const p = prof || fxProfile(id), chs = arr(p && p.channels).filter((c) => isObj(c) && isAttr(c) && !c.fine);
    // (the server names a nameless channel by its English label: the label comes from here, in the page's language)
    const label = (h) => { const c = chs.find((x) => x.attr === h.attr); return c ? str(c.name).trim() || attrName(h.attr) : str(h.name).trim() || attrName(h.attr); };
    return a.filter((h) => isObj(h) && h.held && typeof h.attr === 'string' && !HOME_ONLY.includes(h.attr)).map((h) => ({ attr: h.attr, name: label(h),
      fine: !!h.fine, max: Number(h.max) || (h.fine ? 65535 : 255), home: fin(h.home) ? h.home : 0, ranges: arr(h.ranges).filter(isObj) }));
  }
  const rangeMid = (r, fine) => { const m = Math.floor((r.from + r.to) / 2); return fine ? m * 256 : m; };
  const rangeAt = (h, v) => { const b = h.fine ? Math.floor(v / 256) : v; return h.ranges.find((r) => b >= r.from && b <= r.to) || null; };
  const rangeName = (r) => str(r.name).trim() || T('rk_' + r.kind);
  // DMX values without grouping, everywhere ("32768", not "32 768")
  const valText = (h, v) => { const r = rangeAt(h, v); return r && str(r.name).trim() && !saysNothing(h, r) ? String(v) + ' · ' + str(r.name).trim() : String(v); };
  // one range over the whole channel that only repeats its name ("Pan (0–255)") says nothing
  const saysNothing = (h, r) => h.ranges.length === 1 && r.from <= 0 && r.to >= 255 && [h.name, attrName(h.attr), T('rk_' + r.kind)].some((s) => s && s.toLowerCase() === rangeName(r).toLowerCase());
  const valRange = (h, v) => { const r = rangeAt(h, v); return r && !saysNothing(h, r) ? rangeName(r) : ''; };   // (beside the number field: the range only)

  // a held pan, tilt or zoom value in degrees, as the 3D view draws it ('' for other attributes, or profiles that differ)
  function valDeg(h, v) {
    if (!['pan', 'tilt', 'zoom'].includes(h.attr) || !arr(h.rows).length) return '';
    const of = (r) => { const ph = r.prof && isObj(r.prof.physical) ? r.prof.physical : {}; return ph[h.attr] || (h.attr === 'zoom' ? null : PH3[h.attr]); };
    const a = of(h.rows[0]);
    if (!a || h.rows.some((r) => { const b = of(r); return !b || b[0] !== a[0] || b[1] !== a[1]; })) return '';
    return fmt(a[0] + (a[1] - a[0]) * v / h.max, 1) + '°';
  }
  const valShown = (h, v) => [valRange(h, v), valDeg(h, v)].filter(Boolean).join(' · ');

  const FX = { pid: null, data: null, unis: null, err: null, old: false, busy: null, gen: 0, devSig: null, edit: null, editErr: null, editTried: false, saving: false,
    adding: false, addErr: null, add: null, addTouched: {}, addTried: false, ver: 0,
    filter: '', sort: 'addr', page: 0, sel: new Set(), anchor: null, ue: null, ueErr: null, ueTried: false, uBusy: false,
    re: null, reErr: null, reBusy: false, valBusy: false, valErr: null, delBusy: false, focusMac: null, focusBy: 0, focusHow: '', showMac: null, focusAdd: false };
  const fxCustom = () => (FX.data && FX.pid === openId() ? arr(FX.data.custom).filter(isObj) : []);
  const fxProfile = (id) => BUILTIN.find((p) => p.id === id) || fxCustom().find((p) => p.id === id) || null;
  const isBuiltin = (p) => BUILTIN.includes(p);
  const profName = (id) => { const p = BUILTIN.find((q) => q.id === id); return p ? (STR.en['pf_' + id] != null ? T('pf_' + id) : str(p.name, id)) : (fxCustom().find((q) => q.id === id) || {}).name || T('pf_gone', { id }); };
  const profOptions = () => BUILTIN.map((p) => [p.id, profName(p.id)]).concat(fxCustom().map((p) => [p.id, str(p.name, p.id)]));
  const unis = () => (FX.pid === openId() ? arr(FX.unis).filter(isObj) : []);
  const uniOf = (id) => unis().find((u) => u.id === id) || null;
  const uniName = (id) => { const u = uniOf(id); return u ? str(u.name, id) : T('uni_gone', { id: str(id, '?') }); };
  function loadFx(force) {
    const pid = openId();
    if (FX.busy && FX.pid === pid && !force) return FX.busy;
    const gen = ++FX.gen;
    if (FX.pid !== pid) { FX.data = null; FX.unis = null; FX.edit = null; FX.imp = null; FX.add = null; FX.sel = new Set(); FX.anchor = null; FX.ue = null; FX.re = null; FX.page = 0; monClose(); }
    FX.pid = pid;
    const p = (async () => {
      try {
        const d = await req('GET', pidPath(pid, 'fixtures'));
        if (!isObj(d) || !Array.isArray(d.universes) || !Array.isArray(d.fixtures)) { const e = new Error('old'); e.missing = true; throw e; }   // (a server before phase 14a)
        if (gen === FX.gen) { takeFx(d); FX.gen = gen; }
      } catch (e) { if (gen === FX.gen) { FX.old = !!e.missing; FX.err = e.missing ? null : errText(e.message); } }
      finally { if (gen === FX.gen) FX.busy = null; }
    })();
    FX.busy = p;
    return p;
  }
  const fxShown = () => !!R.view && O.visible && !O.phone && O.loaded && O.sub === 'patch';
  function wantPatch() {                                               // the patch follows the project's devices
    const sig = O.pid + '|' + O.devVer;
    if (FX.devSig === sig && FX.pid === O.pid && (FX.data || FX.busy || FX.err || FX.old)) return;
    if (FX.data && FX.pid === O.pid && patchBusy()) { FX.devWait = true; return; }   // (a field has the focus, or a change is on its way: later)
    FX.devSig = sig; FX.devWait = false;
    refreshPatch();
  }
  // reload the patch and show it again; the focus stays where it was: a field (by id or data-k) or a table row (by mac)
  function refreshPatch() {
    return loadFx(true).then(() => {
      if (!fxShown()) return;
      const a = document.activeElement, inside = !!a && !!R.ptBody && R.ptBody.contains(a) && a !== document.body;
      const keep = inside ? { el: a, id: a.id, k: a.dataset && a.dataset.k, mac: a.tagName === 'TR' ? a.dataset.mac : null,
        sel: typeof a.selectionStart === 'number' ? [a.selectionStart, a.selectionEnd] : null } : null;
      renderPatch();
      if (!keep || keep.el.isConnected && document.activeElement === keep.el) return;
      const q = (sel) => { try { return R.ptBody.querySelector(sel); } catch (e) { return null; } };
      const b = (keep.id && document.getElementById(keep.id)) || (keep.mac && q('tr[data-mac="' + CSS.escape(keep.mac) + '"]')) || (keep.k && q('[data-k="' + CSS.escape(keep.k) + '"]'));
      if (!b || !R.ptBody.contains(b)) return;
      if (b.tagName === 'TR') b.tabIndex = 0;                          // (the table's one tab stop: the row it was on)
      b.focus({ preventScroll: true });
      if (keep.sel && typeof b.setSelectionRange === 'function') try { b.setSelectionRange(keep.sel[0], keep.sel[1]); } catch (e) { /* (a field without a caret) */ }
    });
  }
  // Locate: Setup's own button (projects.js: disabled with the reason, a toggle while lit), so it reads the same everywhere
  const locateBtn = (mac, name) => (window.Projects && window.Projects.locateButton ? window.Projects.locateButton(O.pid, mac, 1, { small: true, label: name }) : null);

  // ---- the fixtures, as table rows (made again when the devices, profiles or universes change)
  let rowsCache = { key: null, rows: [] };
  function stateOf(f) {                                                // GET /fixtures' state, in the page's language
    const k = str(f.state);
    // short: the table's cell; text: its title and the selection's note
    if (f.warning && (k === 'ok' || k === 'shared')) return { k: 'warn', short: T('st_dark'), text: errText(f.warning) };   // (sent, but a stored profile holds it dark)
    if (k === 'ok') return { k: 'ok', short: T('pt_ok'), text: T('pt_ok') };
    if (k === 'shared') return { k: 'shared', short: T('st_shared'), text: T('pt_shared', { list: andList(arr(f.shared).map(String)) }) };
    if (k === 'overlap') return { k: 'err', short: T('st_overlap'), text: T('pt_overlap', { list: andList(arr(f.overlaps).map(String)) }) };
    if (k === 'no_universe') return { k: 'err', short: T('st_nouni'), text: T('pt_nouni', { id: str(f.universe, '?') }) };
    if (k === 'no_output') return { k: 'warn', short: T('st_noout'), text: T('pt_noout') };
    if (k === 'no_profile') return { k: 'err', short: T('st_noprof'), text: T('pt_noprof') };          // (its profile isn't in the project: it sends nothing)
    if (k === 'choose_profile') return { k: 'choose', short: T('st_choose'), text: T('pt_choose') + (f.error ? ' ' + errText(f.error) : '') };   // (an imported fixture no profile matched: not an error)
    if (k === 'broken') return { k: 'err', short: T('st_broken'), text: f.error ? errText(f.error) : T('st_broken') };   // (read from a hand-edited file: delete it, or move it to repair it)
    return { k: 'err', short: T('st_err'), text: f.error ? errText(f.error) : k || '?' };
  }
  function fxRows() {
    const key = FX.ver + '|' + lang();
    if (rowsCache.key === key) return rowsCache.rows;
    const order = new Map(unis().map((u, i) => [u.id, i]));
    const rows = [];
    for (const f of arr(FX.data && FX.data.fixtures)) {
      if (!isObj(f) || !f.mac) continue;
      const prof = f.profile ? fxProfile(f.profile) : null, cells = Number(f.cells) || 1;
      const w = Number(f.width) || (prof ? fxWidth(prof.channels, cells) : 1), ch = Number(f.channel) > 0 ? Number(f.channel) : null, uid = str(f.universe) || null;
      const u = uid ? uniOf(uid) : null, vals = isObj(f.values) ? f.values : {};
      const held = heldFor(f.profile, prof);
      const valList = held.filter((h) => fin(vals[h.attr])).map((h) => h.name + ' ' + valText(h, vals[h.attr]));
      const name = str(f.name, f.mac), pn = prof ? profName(f.profile) : !f.profile ? T('pf_none') : str(f.profile_name) || T('pf_gone', { id: str(f.profile) });
      const pname = prof && cells > 1 && !(prof.cells > 1) ? T('pt_cells', { name: pn, n: cells }) : pn;
      const uname = u ? str(u.name, uid) : uid ? T('uni_gone', { id: uid }) : '';
      const to = ch == null ? null : Number(f.to) || ch + w - 1;
      rows.push({ mac: f.mac, name, f, prof, profile: str(f.profile), pname, cells, w, uid, u, uord: order.has(uid) ? order.get(uid) : 1e6 + (f.state === 'broken' ? 1 : 0), uname,
        from: ch, to, ch: ch == null ? '–' : ch === to ? String(ch) : ch + '–' + to, vals, held, valText: valList.join(' · '), state: stateOf(f),
        hay: [name, pname, uname, String(ch || ''), valList.join(' ')].join(' ').toLowerCase() });
      const last = rows[rows.length - 1]; if (last.state.k !== 'ok') last.hay += ' ' + last.state.short.toLowerCase();   // ("overlap" finds them)
    }
    rowsCache = { key, rows };
    return rows;
  }
  function mergeRows(list) {                                           // rows the server sent after a change (PATCH fixtures/values)
    if (!FX.data || !Array.isArray(list)) return false;
    const by = new Map(list.filter((f) => isObj(f) && f.mac).map((f) => [f.mac, f]));
    if (!by.size) return false;
    FX.data = Object.assign({}, FX.data, { fixtures: arr(FX.data.fixtures).map((f) => (isObj(f) && by.has(f.mac) ? by.get(f.mac) : f)) });
    FX.ver++;
    return true;
  }
  const ST_RANK = { err: 0, warn: 1, choose: 2, shared: 3, ok: 4 };
  const SORTS = {
    addr: (a, b) => a.uord - b.uord || str(a.uid).localeCompare(str(b.uid)) || (a.from || 0) - (b.from || 0) || a.name.localeCompare(b.name, undefined, { numeric: true }),
    name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) || SORTS.addr(a, b),
    profile: (a, b) => a.pname.localeCompare(b.pname) || SORTS.addr(a, b),
    state: (a, b) => (ST_RANK[a.state.k] ?? 9) - (ST_RANK[b.state.k] ?? 9) || SORTS.addr(a, b),
  };
  let viewCache = { key: null, list: [] };
  function fxView() {                                                  // filtered and sorted
    const all = fxRows(), key = rowsCache.key + '|' + FX.filter + '|' + FX.sort;
    if (viewCache.key === key) return viewCache.list;
    const words = FX.filter.toLowerCase().split(/\s+/).filter(Boolean);
    const list = (words.length ? all.filter((r) => words.every((w) => r.hay.includes(w))) : all.slice()).sort((a, b) => (a.f.state === 'broken') - (b.f.state === 'broken') || (SORTS[FX.sort] || SORTS.addr)(a, b));   // (broken ones last, in every order)
    viewCache = { key, list };
    return list;
  }
  // "Select all" and Ctrl+A: exactly the rows the filter shows (a row it hides leaves the selection)
  const allSel = () => { const view = fxView(); return !!view.length && view.length === FX.sel.size && view.every((r) => FX.sel.has(r.mac)); };
  const selectView = () => { FX.sel = new Set(fxView().map((r) => r.mac)); };
  const selRows = () => { const all = fxRows(); return fxView().filter((r) => FX.sel.has(r.mac)).concat(all.filter((r) => FX.sel.has(r.mac) && !fxView().includes(r))); };
  function pruneSel() {                                                // fixtures that are gone leave the selection
    const have = new Set(fxRows().map((r) => r.mac));
    for (const m of [...FX.sel]) if (!have.has(m)) FX.sel.delete(m);
    if (FX.anchor && !have.has(FX.anchor)) FX.anchor = null;
  }
  // the channels of a universe used by others than the devices in `skip`: [{from, to, name, mac}]
  function usedIn(uid, skip) {                                         // the channels taken in a universe: the patch's parts, and broken or profile-less fixtures whose address can be read
    const out = partsOfUni(uid).filter((q) => !(skip && skip.has(q.mac))).map((q) => ({ from: q.from, to: q.to, name: str(q.name, q.mac), mac: q.mac }));
    const seen = new Set(out.map((q) => q.mac));
    for (const r of fxRows()) if ((r.f.state === 'broken' || r.f.state === 'no_profile') && r.uid === uid && r.from && r.to && !seen.has(r.mac) && !(skip && skip.has(r.mac))) out.push({ from: r.from, to: r.to, name: r.name, mac: r.mac });
    return out;
  }
  function freeFrom(uid, w, skip, start) {                             // the first channel from which w channels are free, or 0
    const taken = new Array(514).fill(false);
    for (const p of usedIn(uid, skip)) for (let c = Math.max(1, p.from); c <= Math.min(512, p.to); c++) taken[c] = true;
    for (let c = Math.max(1, start || 1), run = 0; c <= 512; c++) { run = taken[c] ? 0 : run + 1; if (run >= w) return c - w + 1; }
    return 0;
  }

  // ---- rendering the Patch
  function renderPatch() {
    if (!R.view || O.sub !== 'patch') return;
    const d = FX.data;
    for (const [n, k] of [[R.ptUniTitle, 'uni_title'], [R.ptFxTitle, 'fx_title'], [R.ptAddTitle, 'add_title'], [R.ptProfTitle, 'prof_title'], [R.ptProfHint, 'prof_hint'], [R.ptUniHint, 'uni_hint']]) setText(n, T(k));
    const msg = FX.old ? T('pt_old') : FX.err ? T('pt_err', { msg: FX.err }) : !d ? T('loading') : '';
    R.ptMsg.hidden = !msg; setText(R.ptMsg, msg); R.ptMsg.classList.toggle('form-error', !!FX.err); R.ptMsg.setAttribute('role', FX.err ? 'alert' : 'status');
    R.ptBody.hidden = !d;
    if (!d) return;
    pruneSel();
    renderUnis(); renderMon(); renderTable(); renderSel(); renderAdd(); renderProfiles();
    popMon();
    if (FX.focusMac && FX.focusHow === 'look' && R.ptSel.contains(document.activeElement)) FX.focusMac = null;      // (somebody works on another one)
    if (FX.focusMac) {                                                 // after "Add fixtures": the first new row
      const mac = FX.focusMac; FX.focusMac = null;
      const i = fxView().findIndex((r) => r.mac === mac);
      if (i >= 0) { FX.page = Math.floor(i / PAGE); FX.sel = new Set([mac]); FX.anchor = mac; renderTable(); renderSel(); FX.focusBy = 0;
        const v = FX.focusHow === 'value' && (R.ptSel.querySelector('[data-k="v-pan"]') || R.ptSel.querySelector('[data-k="v-tilt"]'));      // (Mapping's "Change in the Patch": its pan)
        const tr = v || R.ptTbody.querySelector('tr[data-mac="' + CSS.escape(mac) + '"]');
        if (tr) { if (FX.focusHow !== 'look') tr.focus(); tr.scrollIntoView({ block: 'center' }); }
        FX.focusHow = '';
      } else if (performance.now() < FX.focusBy) FX.focusMac = mac;     // (an older list was still shown: the next one has it)
      else FX.focusHow = '';
    }
    if (FX.showMac) {
      const i = fxView().findIndex((r) => r.mac === FX.showMac); FX.showMac = null;
      if (i >= 0 && Math.floor(i / PAGE) !== FX.page) { FX.page = Math.floor(i / PAGE); renderTable(); }
    }
    if (FX.focusAdd) {                                                 // from Setup: the add form, or (no universe yet) "Add a universe"
      FX.focusAdd = false;
      setTimeout(() => {
        const b = !unis().length && R.ptUnis.querySelector('[data-k="uni-add"]');
        (b || R.ptAddTitle).focus({ preventScroll: true }); (b || R.ptAddBox).scrollIntoView({ block: b ? 'center' : 'start' });
      }, 0);
    }
  }

  // ---- universes: one row each, with its outputs, the channels used and a bar of the patch
  const PROTO = (p) => T(p === 'sacn' ? 'p_sacn' : p === 'usbdmx' ? 'p_usbdmx' : 'p_artnet');
  // an output as the server names it: "Art-Net 3 · 192.168.1.70", "sACN 7 · multicast", "USB DMX · COM3" (the USB kind apart)
  function outName(o) {
    if (!isObj(o)) return '?';
    if (o.protocol === 'usbdmx') return PROTO('usbdmx') + ' · ' + (o.port ? str(o.port) : T('pt_noport'));
    return (o.protocol === 'sacn' ? 'sACN' : PROTO(o.protocol)) + ' ' + str(o.universe, 0) + ' · ' + (o.ip ? o.ip : o.protocol === 'sacn' ? T('pt_multi') : T('pt_noaddr'));
  }
  const outText = (o) => outName(o) + (isObj(o) && o.protocol === 'usbdmx' ? ' (' + T(o.kind === 'enttec' ? 'k_enttec_s' : 'k_opendmx_s') + ')' : '');
  function outEl(o) {                                                 // the name in mono; a missing address or port in words (Inter)
    const t = outText(o), w = [T('pt_noaddr'), T('pt_noport'), T('pt_multi')].find((x) => t.includes(' · ' + x));
    if (!w) return el('span', { class: 'pt-out-addr', text: t });
    const i = t.indexOf(' · ' + w) + 3;
    return el('span', { class: 'pt-out-addr' }, t.slice(0, i), el('span', { class: 'pt-out-word', text: t.slice(i) }));   // (“no port (Open DMX)”: words)
  }
  const outSends = (o) => isObj(o) && !o.address_dropped && (o.protocol === 'sacn' || (o.protocol === 'usbdmx' ? !!o.port : !!o.ip));
  function uniLive(u, o, i) {                                          // the status of one output: {text, live, err, warn}
    if (!outSends(o)) return { text: T(o.address_dropped ? (o.protocol === 'usbdmx' ? 'out_dropped_usb' : 'out_dropped') : o.protocol === 'usbdmx' ? 'out_noport' : 'out_noaddr'), warn: true };
    const L = live(), s = L && arr(L.universes).find((x) => isObj(x) && x.id === u.id);
    const so = s ? arr(s.outputs).find((q) => isObj(q) && q.key && q.key === o.key) || arr(s.outputs)[i] : null;
    const err = isObj(so) ? so.error : o.error;                        // (the saved patch's own errors, a clash for one, also off the lights)
    if (err && err !== 'Set the address.' && err !== 'Set the port.') return { text: errText(err), err: true };
    const warn = (isObj(so) && so.warning) || o.warning;               // (it sends: unicast and multicast of one universe, for one)
    if (warn) return { text: errText(warn), warn: true, live: isObj(so) && so.pps > 0 };
    if (isObj(so) && fin(so.pps)) return so.pps > 0 ? { text: T(o.protocol === 'usbdmx' ? 'usb_fps' : 'pps', { n: fmt(so.pps) }), live: true } : { text: T('pps_0') };
    return { text: '' };
  }
  const partsOfUni = (uid) => { const u = uniOf(uid); return u ? arr(u.parts).filter(isObj) : []; };   // [{from, to, name, mac, fixture}]
  // what the server added to a universe or an output (GET /fixtures): not sent back, since unknown keys are kept
  const cleanOut = (o) => { const x = Object.assign({}, o); delete x.key; delete x.error; delete x.pps; return x; };
  function overRuns(parts) {                                           // [from, to] of the channels two parts use (twins once)
    const n = new Array(514).fill(0), seen = new Set();
    for (const p of parts) {
      const twin = arr(p.shared).length ? [p.from, p.to, JSON.stringify([str(p.name, p.mac)].concat(arr(p.shared)).sort())].join('|') : null;
      if (twin && seen.has(twin)) continue;
      if (twin) seen.add(twin);
      for (let c = Math.max(1, p.from); c <= Math.min(512, p.to); c++) n[c]++;
    }
    const out = [];
    for (let c = 1; c <= 512; c++) if (n[c] > 1) { const a = c; while (c < 512 && n[c + 1] > 1) c++; out.push([a, c]); }
    return out;
  }
  function patchBar(label, parts) {
    const name = (p) => str(p.name, p.mac);
    return el('div', { class: 'pt-bar', role: 'img', 'aria-label': T('pt_bar', { uni: label, list: parts.length > 40 ? T('pt_bar_n', { n: parts.length }) : parts.map((p) => name(p) + ' ' + p.from + '–' + p.to).join(', ') || T('none') }) },
      parts.map((p) => el('span', { class: 'pt-seg' + (p.fixture ? '' : ' is-px'), title: name(p) + ': ' + (p.from === p.to ? p.from : p.from + '–' + p.to),
        style: 'left:' + ((p.from - 1) / 512 * 100) + '%;width:' + ((p.to - p.from + 1) / 512 * 100) + '%' }, el('span', { class: 'pt-seg-name', text: name(p) })))
        .concat(overRuns(parts).map(([a, b]) => el('span', { class: 'pt-over', title: T('pt_leg_over') + ': ' + (a === b ? a : a + '–' + b),
          style: 'left:' + ((a - 1) / 512 * 100) + '%;width:' + ((b - a + 1) / 512 * 100) + '%' }))));
  }
  const usedOf = (parts) => { const t = new Set(); for (const p of parts) for (let c = Math.max(1, p.from); c <= Math.min(512, p.to); c++) t.add(c); return t.size; };
  function renderUnis() {
    const list = unis(), px = arr(FX.data && FX.data.pixels).filter((r) => isObj(r) && r.key);
    if (MON.key && FX.data && (MON.uid ? !uniOf(MON.uid) : !px.some((r) => r.key === MON.output))) monClose();   // (its universe or output is gone: deleted elsewhere)
    const sig = [lang(), FX.ver, isOn(), stable(FX.ue ? { id: FX.ue.id, n: FX.ue.n } : null), FX.uBusy, MON.key, FX.unisAll].join('|');
    if (R.ptUnis.dataset.sig !== sig) {
      R.ptUnis.dataset.sig = sig;
      const had = R.ptUnis.contains(document.activeElement) ? document.activeElement.dataset.k : null;
      const legend = el('ul', { class: 'pt-legend', 'aria-label': T('pt_leg') }, [['', 'pt_leg_fx'], ['is-px', 'pt_leg_px'], ['is-over', 'pt_leg_over']].map(([c, k]) => el('li', null, el('span', { class: 'pt-key ' + c, 'aria-hidden': 'true' }), T(k))));
      // more than FOLD rows: the first FOLD and a button for the rest (the open or edited one always shows)
      const keys = list.map((u) => 'u:' + u.id).concat(px.map((r) => 'o:' + str(r.key))), n = keys.length;
      const must = Math.max(keys.indexOf(MON.key), FX.ue && FX.ue.id ? keys.indexOf('u:' + FX.ue.id) : -1);
      const fold = n > FOLD + 1 && !FX.unisAll && must < FOLD;
      if (!MON.key) R.ptMon.remove();                                  // (the monitor sits under its universe's row while it is open)
      const rows = list.map((u) => uniRow(u)).concat(px.map((r) => pxUniRow(r))).slice(0, fold ? FOLD : n);
      const more = n > FOLD + 1 && must < FOLD ? el('button', { type: 'button', class: 'btn btn-small btn-ghost pt-uni-more', 'data-k': 'uni-more', 'aria-expanded': String(!fold),
        onclick: () => { FX.unisAll = !FX.unisAll; renderUnis(); } }, T(fold ? 'uni_more' : 'uni_less', { n: fold ? n : FOLD })) : '';
      R.ptUnis.replaceChildren(...(rows.length ? [legend, el('ul', { class: 'pt-uni-list' }, rows), more] : [el('p', { class: 'hint out-none', text: T('uni_none') })]),
        FX.ue && !FX.ue.id ? uniForm() : '',
        el('div', { class: 'out-add-row' }, FX.ue && !FX.ue.id ? null : el('button', { type: 'button', class: 'btn btn-small out-add', 'data-k': 'uni-add', 'aria-disabled': String(list.length >= MAX_UNI),
          title: list.length >= MAX_UNI ? T('max_rows', { n: MAX_UNI }) : null, onclick: (e) => { if (e.currentTarget.getAttribute('aria-disabled') !== 'true') editUni(null); } }, svg('i-plus'), ' ', T('uni_add'))));
      if (had) { const b = R.ptUnis.querySelector('[data-k="' + CSS.escape(had) + '"]'); if (b) b.focus({ preventScroll: true }); }
      if (FX.ue && FX.ue.focus) { const f = R.ptUnis.querySelector(FX.ue.focus); FX.ue.focus = null; if (f) { f.focus(); if (f.select) f.select(); } }
    }
    paintUnis();
  }
  function uniRow(u) {
    const parts = partsOfUni(u.id), outs = arr(u.outputs).filter(isObj), open = MON.uid === u.id, k = 'u:' + u.id;
    const users = fxRows().filter((r) => r.uid === u.id).length;
    if (FX.ue && FX.ue.id === u.id) return el('li', { class: 'pt-uni is-editing', 'data-uid': u.id }, uniForm());
    // one line (name, fixtures, outputs and their state, channels used, buttons) and the bar; the monitor under it while open
    return el('li', { class: 'pt-uni' + (open ? ' is-open' : ''), 'data-uid': u.id },
      el('div', { class: 'pt-uni-head' },
        el('h4', { class: 'pt-head' }, el('button', { type: 'button', class: 'pt-uni-name link-btn', 'data-k': k + ':mon', 'aria-expanded': String(open), 'aria-controls': 'ptMon', title: T('mon_open_of', { name: u.name }),
          text: str(u.name, u.id), onclick: () => monToggle({ uid: u.id, name: str(u.name, u.id) }) }), el('span', { class: 'pt-addr', text: T(users === 1 ? 'uni_fx_1' : 'uni_fx_n', { n: fmt(users) }) })),
        el('ul', { class: 'pt-outs' }, outs.length ? outs.map((o, i) => el('li', { class: 'pt-out', 'data-i': i }, outEl(o), el('span', { class: 'pt-out-st' })))
          : el('li', { class: 'pt-out is-warn', text: T('uni_noout') })),
        el('span', { class: 'pt-used', text: T('pt_used', { n: fin(u.used) ? u.used : usedOf(parts) }) }),
        el('span', { class: 'pt-uni-acts' },
          el('button', { type: 'button', class: 'btn btn-small btn-ghost', 'data-k': k + ':mon2', 'aria-pressed': String(open), 'aria-label': T('mon_open_of', { name: u.name }), onclick: () => monToggle({ uid: u.id, name: str(u.name, u.id) }) }, T('mon')),
          el('button', { type: 'button', class: 'btn btn-small btn-ghost', 'data-k': k + ':edit', 'aria-label': T('uni_edit_of', { name: u.name }), onclick: () => editUni(u) }, T('edit')),
          el('button', { type: 'button', class: 'icon-only icon-small icon-danger', 'data-k': k + ':del', 'aria-label': T('uni_del_of', { name: u.name }), title: users ? T('uni_users', { n: users }) : T('uni_del_of', { name: u.name }),
            onclick: () => deleteUni(u) }, svg('i-trash')))),
      patchBar(str(u.name, u.id), parts), open ? R.ptMon : '');
  }
  function pxUniRow(r) {                                               // a pixel controller's universe: shown here, edited in Setup
    const parts = arr(r.parts).filter(isObj), key = str(r.key), open = MON.output === key;
    const label = outName({ protocol: r.protocol, ip: r.ip, port: r.port, universe: r.universe });
    const clash = r.clash ? (uniOf(r.clash) ? uniOf(r.clash).name : str(r.clash)) : '';
    return el('li', { class: 'pt-uni is-px' + (open ? ' is-open' : ''), 'data-out': key },
      el('div', { class: 'pt-uni-head' },
        el('h4', { class: 'pt-head' }, el('button', { type: 'button', class: 'pt-uni-name link-btn', 'data-k': 'o:' + key + ':mon', 'aria-expanded': String(open), 'aria-controls': 'ptMon', text: label,
          title: T('mon_open_of', { name: label }), onclick: () => monToggle({ output: key, name: label }) }), el('span', { class: 'pt-addr', text: T('uni_px') })),
        el('span', { class: 'pt-used', text: T('pt_used', { n: fin(r.used) ? r.used : usedOf(parts) }) }),
        el('span', { class: 'pt-uni-acts' },
          el('button', { type: 'button', class: 'btn btn-small btn-ghost', 'data-k': 'o:' + key + ':mon2', 'aria-pressed': String(open), 'aria-label': T('mon_open_of', { name: label }), onclick: () => monToggle({ output: key, name: label }) }, T('mon')),
          el('a', { class: 'btn btn-small btn-ghost', href: '#setup', 'data-k': 'o:' + key + ':setup' }, T('open_setup')))),
      clash ? el('p', { class: 'form-error pt-clash', text: T('uni_clash', { name: clash }) }) : null,
      patchBar(label, parts), open ? R.ptMon : '');
  }
  function paintUnis() {                                               // the outputs' live status, in place (once a second)
    for (const li of R.ptUnis.querySelectorAll('li.pt-uni[data-uid]')) {
      const u = uniOf(li.dataset.uid);
      if (!u) continue;
      for (const o of li.querySelectorAll('.pt-out[data-i]')) {
        const i = Number(o.dataset.i), s = uniLive(u, arr(u.outputs)[i], i), st = o.querySelector('.pt-out-st');
        setText(st, s.text); st.classList.toggle('is-live', !!s.live); st.classList.toggle('is-err', !!s.err); o.classList.toggle('is-warn', !!s.warn);
      }
    }
  }

  // ---- the universe form: name and 1 to 4 outputs
  let ueN = 0;
  const outBlank = (protocol, n) => ({ protocol: protocol || 'artnet', ip: '', port: '', kind: 'opendmx', universe: String(n == null ? (protocol === 'sacn' ? 1 : 0) : n), priority: '100', o: {} });
  function nextUniNumber(protocol) {                                   // one past the highest number this protocol uses
    let n = protocol === 'sacn' ? 0 : -1;
    for (const u of unis()) for (const o of arr(u.outputs)) if (isObj(o) && o.protocol === protocol && fin(o.universe)) n = Math.max(n, o.universe);
    return n + 1;
  }
  function editUni(u) {
    if (u) FX.ue = { id: u.id, name: str(u.name), outs: arr(u.outputs).filter(isObj).map((o) => ({ protocol: ['sacn', 'usbdmx'].includes(o.protocol) ? o.protocol : 'artnet', ip: str(o.ip), port: str(o.port),
      kind: o.kind === 'enttec' ? 'enttec' : 'opendmx', universe: str(o.universe, 0), priority: str(o.priority, 100), o })), n: ++ueN, extra: u, focus: '#ptUeName' };
    else {
      let k = unis().length + 1;
      while (unis().some((x) => x.name === T('uni_new', { n: k }))) k++;
      FX.ue = { id: null, name: T('uni_new', { n: k }), outs: [outBlank('artnet', nextUniNumber('artnet'))], n: ++ueN, extra: {}, focus: '#ptUeName' };
    }
    FX.ueErr = null; FX.ueTried = false;
    R.ptUnis.dataset.sig = ''; renderUnis();
  }
  function ueCheck() {
    const e = FX.ue, bad = {}, keys = {};
    if (!e.name.trim()) bad.name = T('name_needed');
    else if (unis().some((u) => u.id !== e.id && str(u.name).trim().toLowerCase() === e.name.trim().toLowerCase())) bad.name = T('uni_same_name');
    if (!e.outs.length) bad.outs = T('uni_noout');
    const body = { name: e.name.trim(), outputs: e.outs.map((o, i) => {
      const at = (k, msg) => { if (msg && !bad[i + ':' + k]) bad[i + ':' + k] = msg; };
      const int = (k, a, b) => { const n = /^\d+$/.test(str(o[k]).trim()) ? Number(o[k]) : NaN; if (!(n >= a && n <= b)) at(k, T('int_range', { a, b })); return n; };
      let x;
      if (o.protocol === 'usbdmx') {
        const p = usbPort(o.kind, o.port);
        if (p && usbPortErr(o.kind, p)) at('port', usbPortErr(o.kind, p));
        x = Object.assign(cleanOut(o.o), { protocol: 'usbdmx', port: p || null, kind: o.kind, universe: 0 });
        delete x.ip; delete x.priority;
        delete x.address_dropped;                                     // (saved by hand: the import's note is answered)
      } else {
        if (o.ip.trim()) at('ip', addrErr(o.ip));
        const u = int('universe', o.protocol === 'sacn' ? 1 : 0, uniMax(o.protocol));
        x = Object.assign(cleanOut(o.o), { protocol: o.protocol, ip: o.ip.trim() || null, universe: u });
        delete x.port; delete x.kind;
        if (o.protocol === 'sacn') x.priority = int('priority', 1, 200); else delete x.priority;
        delete x.address_dropped;
      }
      const key = o.protocol === 'usbdmx' ? (x.port ? 'usbdmx|' + x.port.toLowerCase() : '') : x.ip || o.protocol === 'sacn' ? o.protocol + '|' + str(x.ip).toLowerCase() + '|' + x.universe : '';
      if (key && keys[key] != null) at(o.protocol === 'usbdmx' ? 'port' : 'universe', T('out_twice', { n: keys[key] + 1 }));
      if (key) keys[key] = i;
      if (key && !bad[i + ':universe'] && !bad[i + ':port']) {                     // another universe sends there already
        const other = unis().find((u) => u.id !== e.id && arr(u.outputs).some((q) => isObj(q) && outKey(q) === key));
        if (other) at(o.protocol === 'usbdmx' ? 'port' : 'universe', T('out_clash', { name: other.name }));
      }
      return x;
    }) };
    return { bad, body };
  }
  const outKey = (q) => (q.protocol === 'usbdmx' ? (q.port ? 'usbdmx|' + str(q.port).toLowerCase() : '') : q.ip || q.protocol === 'sacn' ? q.protocol + '|' + str(q.ip).toLowerCase() + '|' + q.universe : '');
  function uniForm() {
    const e = FX.ue, id = (k) => 'ptUe' + e.n + '-' + k;
    const redo = (sel) => { e.focus = sel; R.ptUnis.dataset.sig = ''; renderUnis(); };
    const err = (k) => el('span', { class: 'form-error out-err', 'data-err': k, id: id(k) + '-e', hidden: true });
    const inp = (o, i, k, label, x) => el('div', { class: 'field out-field' }, el('label', { for: id(i + k), text: T(label) }),
      el('input', { type: 'text', id: id(i + k), class: x && x.num ? 'num-input' : null, 'data-k': i + ':' + k, value: o[k], maxlength: x && x.max || '16', autocomplete: 'off', spellcheck: 'false', inputmode: x && x.num ? 'numeric' : null,
        placeholder: x && x.ph, list: x && x.list, 'aria-describedby': id(i + k) + '-e', oninput: (ev) => { o[k] = ev.target.value; FX.ueErr = null; ueUpdate(); }, onblur: () => { e.touched = Object.assign(e.touched || {}, { [i + ':' + k]: true }); ueUpdate(); } }),
      err(i + ':' + k));
    const sel = (o, i, k, label, opts, fn) => el('div', { class: 'field out-field' }, el('label', { for: id(i + k), text: T(label) }),
      el('select', { id: id(i + k), 'data-k': i + ':' + k, onchange: (ev) => { fn(ev.target.value); FX.ueErr = null; redo('#' + id(i + k)); } }, opts.map(([v, t]) => el('option', { value: v, selected: v === o[k], text: t }))));
    const outRow = (o, i) => {
      const usb = o.protocol === 'usbdmx', sacn = o.protocol === 'sacn';
      if (usb && !USB.data && !USB.busy) usbList().then(() => { if (FX.ue === e) ueUpdate(); });
      return el('li', { class: 'pt-ue-out' },
        el('span', { class: 'pt-ue-n', text: T('out_n', { n: i + 1 }) }),
        el('div', { class: 'pt-ue-fields' },
          sel(o, i, 'protocol', 'net_proto', [['artnet', T('p_artnet')], ['sacn', T('p_sacn')], ['usbdmx', T('p_usbdmx')]], (v) => {
            const was = o.protocol; o.protocol = v;
            if (v === 'sacn' && was !== 'sacn' && o.universe.trim() === '0') o.universe = '1';
            if (v === 'artnet' && was === 'sacn' && o.universe.trim() === '1') o.universe = '0';
          }),
          usb ? [sel(o, i, 'kind', 'net_usbkind', [['opendmx', T('k_opendmx')], ['enttec', T('k_enttec')]], (v) => { o.kind = v; if (usbPortErr(v, o.port)) o.port = ''; }),
            inp(o, i, 'port', o.kind === 'enttec' ? 'net_port_com' : 'net_port_ftdi', { max: '16', ph: o.kind === 'enttec' ? 'COM3' : 'A10KX5ZN', list: id(i + 'dl') }),
            el('datalist', { id: id(i + 'dl') }, usbChoices(o.kind).map(([v, t]) => el('option', { value: v, label: t })))]
            : [inp(o, i, 'ip', sacn ? 'net_addr_sacn' : 'net_addr_artnet', { max: '253', ph: '192.168.1.70' }), inp(o, i, 'universe', 'out_uni', { num: true, max: '5' }),
              sacn ? inp(o, i, 'priority', 'net_prio', { num: true, max: '3' }) : null]),
        el('p', { class: 'hint pt-ue-note', 'data-note': i }),
        el('button', { type: 'button', class: 'icon-only icon-danger pt-ue-rm', 'aria-label': T('out_rm', { n: i + 1 }), title: T('out_rm', { n: i + 1 }), disabled: e.outs.length <= 1,
          onclick: () => { e.outs.splice(i, 1); FX.ueErr = null; redo('#' + id(Math.max(0, i - 1) + 'protocol')); } }, svg('i-trash')));
    };
    const close = () => { const was = e.id; FX.ue = null; FX.ueErr = null; R.ptUnis.dataset.sig = ''; renderUnis(); const b = R.ptUnis.querySelector(was ? '[data-k="u:' + CSS.escape(was) + ':edit"]' : '[data-k="uni-add"]'); if (b) b.focus(); };
    const form = el('form', { class: 'group pt-ue', novalidate: true, 'aria-labelledby': id('t'), onsubmit: (ev) => { ev.preventDefault(); saveUni(); } },
      el('h4', { class: 'mini-title', id: id('t'), text: e.id ? T('uni_edit_of', { name: e.extra.name }) : T('uni_add') }),
      el('div', { class: 'field out-field pt-ue-name' }, el('label', { for: 'ptUeName', text: T('name') }),
        el('input', { type: 'text', id: 'ptUeName', 'data-k': 'name', maxlength: '60', value: e.name, autocomplete: 'off', 'aria-describedby': 'ptUeName-e', oninput: (ev) => { e.name = ev.target.value; FX.ueErr = null; ueUpdate(); } }),
        el('span', { class: 'form-error out-err', 'data-err': 'name', id: 'ptUeName-e', hidden: true })),
      el('h5', { class: 'pt-chans-title', text: T('uni_outs') }), el('p', { class: 'hint', text: T('uni_outs_hint') }),
      el('ol', { class: 'pt-ue-outs' }, e.outs.map(outRow)),
      el('button', { type: 'button', class: 'btn btn-small btn-ghost', 'aria-disabled': String(e.outs.length >= MAX_OUTS), title: e.outs.length >= MAX_OUTS ? T('max_rows', { n: MAX_OUTS }) : null,
        onclick: () => { if (e.outs.length >= MAX_OUTS) return; const last = e.outs[e.outs.length - 1]; e.outs.push(outBlank(last && last.protocol === 'artnet' ? 'sacn' : 'artnet', null)); redo('#' + id((e.outs.length - 1) + 'protocol')); } }, svg('i-plus'), ' ', T('out_add')),
      el('p', { class: 'form-error pt-ue-err', role: 'alert', hidden: true }),
      el('div', { class: 'dev-form-acts' }, el('button', { type: 'submit', class: 'btn btn-primary btn-small', text: T(e.id ? 'uni_save' : 'uni_add_go') }),
        el('button', { type: 'button', class: 'btn btn-small btn-ghost', text: T('cancel'), onclick: close })));
    form.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); close(); } });
    setTimeout(ueUpdate, 0);
    return form;
  }
  function ueUpdate() {
    const e = FX.ue, form = R.ptUnis.querySelector('.pt-ue');
    if (!e || !form) return null;
    const c = ueCheck(), t = e.touched || {};
    for (const s of form.querySelectorAll('[data-err]')) {
      const k = s.dataset.err, msg = ((FX.ueTried || t[k]) && c.bad[k]) || '';
      s.hidden = !msg; setText(s, msg);
      const ctl = form.querySelector('[data-k="' + CSS.escape(k) + '"]'); if (ctl) ctl.setAttribute('aria-invalid', msg ? 'true' : 'false');
    }
    e.outs.forEach((o, i) => {
      const n = form.querySelector('[data-note="' + i + '"]');
      if (!n) return;
      const usb = o.protocol === 'usbdmx';
      const dropped = isObj(o.o) && !!o.o.address_dropped;
      setText(n, usb ? [usbStatus(o.kind), o.port.trim() ? '' : T(dropped ? 'net_usb_dropped' : 'out_noport')].filter(Boolean).join(' ')
        : dropped ? T('out_dropped_note') : !o.ip.trim() ? (o.protocol === 'sacn' ? T('net_multi') : T('out_noaddr')) : '');
      const dl = form.querySelector('datalist#' + CSS.escape('ptUe' + e.n + '-' + i + 'dl'));
      if (dl) { const ch = usbChoices(o.kind), sig = stable(ch); if (dl.dataset.sig !== sig) { dl.dataset.sig = sig; dl.replaceChildren(...ch.map(([v, tx]) => el('option', { value: v, label: tx }))); } }
    });
    const err = form.querySelector('.pt-ue-err'), msg = FX.ueErr || (FX.ueTried && c.bad.outs) || '';
    err.hidden = !msg; setText(err, msg);
    form.querySelector('[type="submit"]').setAttribute('aria-disabled', String(FX.uBusy));
    return c;
  }
  async function saveUni() {
    if (FX.uBusy || !FX.ue) return;
    FX.ueTried = true; FX.ueErr = null;
    const c = ueUpdate(), first = Object.keys(c.bad)[0];
    if (first) { const ctl = R.ptUnis.querySelector('.pt-ue [data-k="' + CSS.escape(first) + '"]'); if (ctl) ctl.focus(); return; }
    const e = FX.ue, pid = O.pid;
    FX.uBusy = true; ueUpdate();
    try {
      const r = await req(e.id ? 'PATCH' : 'POST', pidPath(pid, 'universes' + (e.id ? '/' + encodeURIComponent(e.id) : '')), c.body);
      host.toast(T(e.id ? 'uni_saved' : 'uni_added', { name: c.body.name }));
      if (pid === O.pid) { takeUnis(r); FX.ue = null; }
      await loadFx(true);
    } catch (ex) { FX.ueErr = errText(ex.message); staleCheck(ex); }
    finally {
      FX.uBusy = false;
      if (fxShown()) { R.ptUnis.dataset.sig = ''; renderPatch(); if (FX.ueErr) ueUpdate(); else { const b = R.ptUnis.querySelector('[data-k="' + (e.id ? 'u:' + CSS.escape(e.id) + ':edit' : 'uni-add') + '"]'); if (b) b.focus(); } }
    }
  }
  function takeUnis(r) {                                               // a reply with the universes: in place, until GET /fixtures has answered
    const u = isObj(r) && Array.isArray(r.universes) ? r.universes : Array.isArray(r) ? r : null;
    if (u) { FX.unis = u.filter(isObj); FX.ver++; }
    if (FX.data && isObj(r) && r.rev != null) FX.data.rev = r.rev;
  }
  // the patch changed elsewhere (another tab, the API, an import): live.outputs.patch_rev differs from the rev of what is
  // shown, twice in a row (one message may be older than our own change), and nothing is being saved here: load it again
  // Changes made elsewhere (another tab, the API, an import) reach an open Patch. The project on the lights: its patch_rev comes
  // with every live message. Any other open project: its rev is asked for every 2 s (one small GET). Nothing is rebuilt while
  // the rev is the same, while a change of this page is on its way, or while a field of the Patch has the focus (it waits).
  function watchPatch() {
    if (fxShown() && !FX.data && FX.err && !FX.busy && FX.pid === openId() && Date.now() - (FX.errAt || 0) > 3000) {
      FX.errAt = Date.now(); refreshPatch(); return;                    // (a file was held open by another program: ask again)
    }
    if (!fxShown() || !FX.data || FX.pid !== openId()) return;
    if (FX.devWait && !patchBusy()) wantPatch();                         // (devices changed while a field had the focus)
    if (FX.data.rev == null) return;
    const L = live();                                                  // (null unless the open project is the one on the lights)
    if (L) { if (L.patch_rev != null) checkRev(String(L.patch_rev), 2); return; }
    pollRev();
  }
  const editingPatch = () => {
    const a = document.activeElement;
    return !!a && !!R.ptBody && R.ptBody.contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && a.type !== 'checkbox';
  };
  const patchBusy = () => !!(FX.busy || FX.reBusy || FX.valBusy || FX.delBusy || FX.adding || FX.uBusy || FX.saving) || editingPatch() || !!document.querySelector('dialog[open]');
  function checkRev(rev, need) {                                       // need: how many times in a row it must differ (live: 2, as it lags a write)
    if (rev === String(FX.data.rev)) { FX.revOdd = 0; return; }
    if (++FX.revOdd < need) return;
    if (patchBusy()) return;
    FX.revOdd = 0;
    refreshPatch();
  }
  async function pollRev() {
    const now = Date.now(), pid = FX.pid;
    if (FX.revAsk || FX.revNone === pid || now - (FX.revAt || 0) < 2000) return;
    FX.revAsk = true; FX.revAt = now;
    try {
      // the rev alone; a server without that route: the universes' reply, which carries it too
      const r = FX.revOld === pid ? await req('GET', pidPath(pid, 'universes')) : await req('GET', pidPath(pid, 'patch-rev'));
      if (pid === FX.pid && isObj(r) && isObj(r.fixture_errors)) FX.errs = { pid, c: r.fixture_errors };
      if (pid === FX.pid && FX.data && isObj(r) && r.rev != null) checkRev(String(r.rev), 1);
    } catch (ex) {
      if (ex && ex.missing && pid === FX.pid) { if (FX.revOld === pid) FX.revNone = pid; else { FX.revOld = pid; FX.revAt = 0; } }
    } finally { FX.revAsk = false; }
  }
  function staleCheck(ex) {                                            // "No such universe" (deleted elsewhere): show the patch as it is
    if (!ex || !(ex.status === 404 || /no such universe/i.test(str(ex.message)))) return;
    refreshPatch();
  }
  async function deleteUni(u) {
    const users = fxRows().filter((r) => r.uid === u.id);
    if (users.length) {
      host.toast(T(users.length === 1 ? 'uni_used_1' : 'uni_used_n', { name: u.name, list: someOf(users.map((r) => r.name), 6) }), true);
      return;
    }
    if (!(await host.ask({ title: T('uni_del_q', { name: u.name }), text: T('uni_del_t'), go: T('prof_del'), danger: true }))) return;
    try {
      const r = await req('DELETE', pidPath(O.pid, 'universes/' + encodeURIComponent(u.id)));
      takeUnis(r);
      if (MON.uid === u.id) monClose();
      host.toast(T('uni_deleted', { name: u.name }));
      await loadFx(true);
    } catch (ex) { host.toast(errText(ex.message), true); staleCheck(ex); }
    if (fxShown()) renderPatch();
  }

  // ---- the universe monitor: 512 cells (32 x 16), polled at most 10 times a second while it shows
  const FOLD = 6;                                                      // universe rows shown before "Show all"
  const MON = { uid: null, output: null, name: '', key: null, data: null, err: null, timer: 0, busy: false, cur: 0, at: 0, built: false };
  // a monitor in a window of its own (?window=1&monitor=u:<universe> or o:<output>): opened once, then alone on the page
  let monPop = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('monitor');
  function popMon() {
    if (monPop) {
      const k = monPop, id = k.slice(2), u = k.startsWith('u:') ? uniOf(id) : null, r = k.startsWith('o:') ? arr(FX.data.pixels).find((x) => isObj(x) && str(x.key) === id) : null;
      monPop = null;
      if (u) monToggle({ uid: u.id, name: str(u.name, u.id) });
      else if (r) monToggle({ output: id, name: outName({ protocol: r.protocol, ip: r.ip, port: r.port, universe: r.universe }) });
      if (MON.key) document.body.classList.add('is-mon');
    }
    if (!MON.key) document.body.classList.remove('is-mon');            // (closed, or its universe is gone: the Patch is under it)
    if (O.fit) setTimeout(O.fit, 0);
    if (host.titled) host.titled();
  }
  function monToggle(t) {
    const key = t.uid ? 'u:' + t.uid : 'o:' + t.output;
    if (MON.key === key) { monClose(); renderUnis(); renderMon(); return; }
    Object.assign(MON, { uid: t.uid || null, output: t.output || null, name: t.name, key, data: null, err: null, cur: 0 });
    renderUnis(); renderMon();
    pollMon();
    setTimeout(() => { if (R.ptMon && !R.ptMon.hidden) { R.ptMon.scrollIntoView({ block: 'nearest' }); R.ptMonGrid.focus({ preventScroll: true }); } }, 0);
  }
  function monClose() {
    clearTimeout(MON.timer); MON.timer = 0;
    const was = MON.key;
    Object.assign(MON, { uid: null, output: null, key: null, data: null, err: null });
    if (was && R.ptUnis) { R.ptUnis.dataset.sig = ''; }
  }
  const monWanted = () => !!MON.key && fxShown() && !document.hidden;
  async function pollMon() {
    clearTimeout(MON.timer); MON.timer = 0;
    if (!monWanted() || MON.busy) return;
    const key = MON.key, pid = O.pid, t0 = Date.now();
    MON.busy = true;
    try {
      const path = MON.uid ? pidPath(pid, 'universes/' + encodeURIComponent(MON.uid) + '/levels') : pidPath(pid, 'universes/output/levels') + '?output=' + encodeURIComponent(MON.output);
      const d = await req('GET', path);
      if (MON.key === key && pid === O.pid) { MON.data = isObj(d) ? d : null; MON.err = null; MON.at = Date.now(); }
    } catch (e) { if (MON.key === key) MON.err = e.missing ? T('mon_old') : e.message; if (e && e.status === 404 && !e.missing && MON.key === key) { MON.busy = false; monClose(); staleCheck(e); return; } }
    finally { MON.busy = false; }
    if (MON.key !== key) return;
    paintMon();
    if (monWanted()) MON.timer = setTimeout(pollMon, MON.err ? 2000 : Math.max(0, 100 - (Date.now() - t0)));   // (one at a time, at most 10 a second)
  }
  // who uses the channels: the server's owners (with labels), else the patch's parts (so they show off the lights too)
  function monOwners() {
    const own = arr(MON.data && MON.data.owners).filter(isObj);
    if (own.length) return own;
    if (MON.uid) return partsOfUni(MON.uid);
    const r = arr(FX.data && FX.data.pixels).find((x) => isObj(x) && x.key === MON.output);
    return r ? arr(r.parts).filter(isObj) : [];
  }
  // who owns a channel, and which of its channels it is: "Par 3 · Red", "Spot 1 · Pan fine", "Bar node · pixel 12, G"
  function monOwner(ch) {
    const owners = monOwners().filter((o) => o.from <= ch && o.to >= ch);
    return owners.map((o) => {
      const dev = O.devices.find((x) => x.mac === o.mac), name = str(o.name, o.mac), lab = arr(o.channels)[ch - o.from];
      if (dev && isObj(dev.fixture)) {                                 // the profile's channel in the page's language (a nameless one: its attribute)
        const prof = fxProfile(dev.fixture.profile), cells = Number(dev.fixture.cells) || (prof && prof.cells) || 1;
        const lay = prof ? layoutOf(prof.channels, cells) : [], at = lay[ch - o.from];
        if (at) return { name, what: chName(at.c) + (at.cell != null && cells > 1 ? ' · ' + T('mon_cell', { n: at.cell + 1 }) : '') };
      }
      if (typeof lab === 'string' && lab) return { name, what: lab };    // (else the server's label: the channel's name, else its id)
      if (dev) {
        const order = str(dev.pixel, 'RGB'), fp = Number(dev.footprint) || order.length, k = ch - o.from;
        return { name, what: T('mon_px', { n: Math.floor(k / fp) + 1, c: order[k % fp] || '–' }) };
      }
      return { name, what: '' };
    });
  }
  function monInfo(ch) {
    const v = MON.data ? Number(arr(MON.data.values)[ch - 1]) || 0 : null, own = monOwner(ch);
    return T('mon_info', { ch, v: v == null ? '–' : v }) + ' · ' + (own.length ? own.map((o) => o.name + (o.what ? ', ' + o.what : '')).join('; ') : T('mon_free'));
  }
  function renderMon() {
    const open = !!MON.key;
    R.ptMon.hidden = !open;
    if (!open) return;
    if (!MON.timer && !MON.busy && monWanted()) setTimeout(pollMon, 0);   // (back on the Patch, or in this tab again)
    setText(R.ptMonTitle, T('mon_title', { name: MON.name })); setText(R.ptMonClose.querySelector('.sr-only'), T('mon_close'));
    R.ptMonClose.title = T('mon_close');
    setText(R.ptMonOwn.querySelector('.sr-only'), T('mon_own')); R.ptMonOwn.title = T('mon_own');
    if (!MON.built) {                                                  // 16 rows of 32 (32 of 16 in a narrow card), each led by its first channel's number
      MON.built = true;
      const kids = [];
      MON.cells = [];
      for (let c = 1; c <= 512; c++) {
        if ((c - 1) % 16 === 0) kids.push(el('span', { class: 'mon-row' + ((c - 1) % 32 ? ' is-half' : ''), 'aria-hidden': 'true', text: String(c) }));   // (is-half: shown when the grid is 16 wide)
        const cell = el('span', { class: 'mon-cell', 'data-ch': c, 'aria-hidden': 'true' }, el('span', { class: 'mon-fill' }), el('span', { class: 'mon-v', text: '0' }));
        MON.cells.push(cell); kids.push(cell);
      }
      R.ptMonGrid.replaceChildren(...kids);
    }
    R.ptMonGrid.setAttribute('aria-label', T('mon_grid', { name: MON.name }));
    setText(R.ptMonHelp, T('mon_help'));
    paintMon();
  }
  function paintMon() {
    if (!MON.key || R.ptMon.hidden) return;
    const d = MON.data, vals = d ? arr(d.values) : [], liveNow = !!(d && d.live);
    const owned = new Uint8Array(513);                                 // 1: used, 2: a fixture's first channel (a line on its left)
    for (const o of monOwners()) { for (let c = Math.max(1, o.from); c <= Math.min(512, o.to); c++) owned[c] = owned[c] || 1; if (o.from >= 1 && o.from <= 512) owned[o.from] = 2; }
    const kids = MON.cells;
    for (let i = 0; i < 512; i++) {
      const v = Math.max(0, Math.min(255, Number(vals[i]) || 0)), cell = kids[i];
      if (cell._v !== v) { cell._v = v; cell.firstChild.style.transform = 'scaleY(' + (v / 255).toFixed(3) + ')'; cell.lastChild.textContent = String(v); }
      const own = owned[i + 1];
      if (cell._o !== own) { cell._o = own; cell.classList.toggle('is-owned', own > 0); cell.classList.toggle('is-first', own === 2); }
      cell.classList.toggle('is-cur', i + 1 === MON.cur);
    }
    R.ptMonState.classList.toggle('is-live', liveNow);
    setText(R.ptMonState, MON.err ? MON.err : !d ? T('loading') : liveNow ? T('mon_live') : T('mon_off'));
    R.ptMonState.classList.toggle('is-err', !!MON.err);
    const none = d && !monOwners().length && !liveNow ? T('mon_nothing') : '';
    setText(R.ptMonNone, none); R.ptMonNone.hidden = !none;
    setText(R.ptMonInfo, MON.cur ? monInfo(MON.cur) : '');             // (cleared when another universe opens)
  }
  function monCellAt(e) { const c = e.target.closest && e.target.closest('.mon-cell'); return c ? Number(c.dataset.ch) : 0; }
  function monHover(e) {
    const ch = monCellAt(e), tip = R.ptMonTip;
    if (!ch) { tip.hidden = true; return; }
    setText(tip, monInfo(ch));
    tip.hidden = false;
    const wrap = R.ptMonWrap, cell = MON.cells[ch - 1], box = wrap.getBoundingClientRect(), r = cell.getBoundingClientRect();
    tip.style.left = wrap.scrollLeft + 'px';                            // (measured at the left edge, so it isn't squeezed)
    const w = tip.offsetWidth, sl = wrap.scrollLeft;                    // (the grid scrolls sideways in a narrow window)
    const x = Math.min(Math.max(sl, sl + r.left - box.left + r.width / 2 - w / 2), sl + box.width - w);
    tip.style.left = x + 'px'; tip.style.top = (r.top - box.top - tip.offsetHeight - 6) + 'px';
  }
  function monKey(e) {                                                 // the grid is one tab stop: the arrows move through the channels
    const cols = getComputedStyle(R.ptMonGrid).gridTemplateColumns.split(' ').length - 1 === 16 ? 16 : 32;   // (a narrow card: 32 rows of 16)
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols, Home: -1e3, End: 1e3, PageUp: -4 * cols, PageDown: 4 * cols }[e.key];
    if (!step) return;
    e.preventDefault();
    MON.cur = Math.max(1, Math.min(512, (MON.cur || 1) + (MON.cur ? step : 0)));
    paintMon(); setText(R.ptMonInfo, monInfo(MON.cur));
    clearTimeout(MON.say); MON.say = setTimeout(() => { if (MON.cur && document.activeElement === R.ptMonGrid) host.announce(monInfo(MON.cur)); }, 250);   // (once the keys rest, not at the poll rate)
  }

  // ---- the fixture table: filter, sort, pages of 100, selection by click, shift-click and ctrl-click
  const COLS = [['name', 'col_dev', 'pt-c-name'], ['profile', 'col_profile', 'pt-c-prof'], ['addr', 'col_uni_addr', 'pt-c-addr'], [null, 'col_values', 'pt-c-vals'], ['state', 'col_state', 'pt-c-state']];
  function renderTable() {
    const all = fxRows(), view = fxView(), pages = Math.max(1, Math.ceil(view.length / PAGE));
    FX.page = Math.max(0, Math.min(FX.page, pages - 1));
    const at = FX.page * PAGE, page = view.slice(at, at + PAGE);
    R.ptFilter.placeholder = T('fx_filter_ph'); R.ptFilter.setAttribute('aria-label', T('fx_filter'));
    if (R.ptFilter.value !== FX.filter && document.activeElement !== R.ptFilter) R.ptFilter.value = FX.filter;
    setText(R.ptCount, !all.length ? '' : (view.length === all.length ? T(all.length === 1 ? 'fx_count_1' : 'fx_count', { n: fmt(all.length) }) : T('fx_count_f', { n: fmt(view.length), all: fmt(all.length) }))
      + (FX.sel.size ? ' · ' + T('fx_sel', { n: fmt(FX.sel.size) }) : ''));
    setText(R.ptSelAll, T(allSel() ? 'fx_sel_none' : 'fx_sel_all'));
    R.ptSelAll.hidden = !view.length;
    R.ptTools.hidden = !all.length;
    R.ptTableWrap.hidden = !all.length;
    R.ptNone.hidden = !!all.length; setText(R.ptNone, T(unis().length ? 'fx_none' : 'fx_none_uni'));
    R.ptNoHit.hidden = !all.length || !!view.length; setText(R.ptNoHit, T('fx_nohit'));
    const sig = [rowsCache.key, FX.filter, FX.sort, FX.page, isOn()].join('|');
    if (R.ptTable.dataset.sig !== sig) {
      R.ptTable.dataset.sig = sig;
      R.ptThead.replaceChildren(el('tr', null, el('th', { scope: 'col', class: 'pt-c-sel' }, el('span', { class: 'sr-only', text: T('fx_sel_col') })),
        COLS.map(([k, label, c]) => el('th', { scope: 'col', class: c, 'aria-sort': k && FX.sort === k ? 'ascending' : null }, k ? el('button', { type: 'button', class: 'pt-sort' + (FX.sort === k ? ' is-on' : ''), 'data-sort': k, text: T(label),
          title: T('fx_sort_by', { col: T(label) }) }) : T(label))), el('th', { scope: 'col', class: 'pt-c-acts' }, el('span', { class: 'sr-only', text: T('actions') }))));
      // the universe's name only where it tells something: not with one universe, not when every row has the same one, and
      // sorted by address only on the first row of each universe on the page (screen readers get it on every row)
      const one = unis().length <= 1 || view.every((r) => r.uid === view[0].uid);
      const frag = document.createDocumentFragment();
      page.forEach((r, i) => frag.append(fxTr(r, !!r.uname && !(one && r.u) && !(FX.sort === 'addr' && i > 0 && page[i - 1].uid === r.uid))));
      R.ptTbody.replaceChildren(frag);
      fitNames();
      FX.darkSig = null;
    }
    paintDark(); paintSel();
    const pg = pages > 1;
    R.ptPager.hidden = !pg; R.ptPager2.hidden = !pg;
    if (pg) {
      const a = at + 1, b = Math.min(view.length, at + PAGE), t = T('fx_page', { r: fmt(a) + (a === b ? '' : '–' + fmt(b)), n: fmt(view.length) });
      setText(R.ptPageText, t); setText(R.ptPageText2, t);
      for (const [b, k, off] of [[R.ptPrev, 'fx_prev', FX.page === 0], [R.ptPrev2, 'fx_prev', FX.page === 0], [R.ptNext, 'fx_next', FX.page >= pages - 1], [R.ptNext2, 'fx_next', FX.page >= pages - 1]]) {
        b.setAttribute('aria-disabled', String(off)); setText(b.querySelector('span:not([aria-hidden])'), T(k)); if (b.classList.contains('icon-only')) b.title = T(k);
      }
    }
    setText(R.ptKbd, all.length ? T('fx_kbd') : ''); R.ptKbd.hidden = !all.length;
  }
  // a name longer than its two lines keeps its number: "Long fixture name … 12" (data-num, written after it by .is-cut)
  const nameNum = (s) => (/\s(\S{0,8}\d\S{0,2})$/.exec(s) || /\D(\d{1,6})$/.exec(s) || [])[1] || null;
  function fitNames() {
    const names = [...R.ptTbody.querySelectorAll('.pt-name[data-num]')];
    for (const n of names) n.classList.remove('is-cut');
    const cut = names.filter((n) => n.firstChild.scrollHeight > n.firstChild.clientHeight + 1);
    for (const n of cut) n.classList.add('is-cut');
  }
  // a moving head that gives no light because of an area that is off limits (offlimits.js): "OK" makes room for the badge
  function paintDark() {
    const F = window.OffLimits, held = F && isOn() ? F.held() : null, sig = held ? [...held].join() : '';
    if (sig === FX.darkSig) return;
    FX.darkSig = sig;
    for (const tr of R.ptTbody.children) {
      const why = held && held.get(tr.dataset.mac), td = tr.querySelector('.pt-c-state'), had = td.querySelector('.pt-off');
      if (had) { had.remove(); td.classList.remove('has-off'); }
      if (why) { td.append(el('span', { class: 'badge pt-off', title: F.T('badge_' + why), text: F.T(why === 'lit' ? 'badge_not' : 'badge') })); td.classList.add('has-off'); }
    }
  }
  function fxTr(r, showUni) {
    const loc = locateBtn(r.mac, r.name);
    if (loc) for (const b of loc.matches('button, a') ? [loc] : loc.querySelectorAll('button, a')) b.tabIndex = -1;   // (the table is one tab stop: Locate is in the selection too)
    return el('tr', { 'data-mac': r.mac, tabindex: '-1', class: r.state.k === 'err' ? 'is-over' : null },
      el('td', { class: 'pt-c-sel' }, el('input', { type: 'checkbox', class: 'pt-check', tabindex: '-1', 'aria-label': T('fx_sel_of', { name: r.name }) })),
      el('th', { scope: 'row', class: 'pt-c-name', title: r.name }, el('span', { class: 'pt-name', 'data-num': nameNum(r.name) }, el('span', { class: 'pt-name-t', text: r.name }))),
      el('td', { class: 'pt-c-prof', title: r.pname, text: r.pname.replace(/(\d)-(?=\p{L})/gu, '$1\u2011') }),   // (“8‑channel” stays on one line; other hyphens may break)
      el('td', { class: 'pt-c-addr', title: r.uname ? r.ch + ' · ' + r.uname : null }, el('span', { class: 'pt-addr-in' }, el('span', null, el('span', { class: 'pt-ch', text: r.ch }),
        r.uname ? el('span', { class: showUni ? 'pt-c-uni' : 'sr-only', text: ' · ' + r.uname }) : null))),
      el('td', { class: 'pt-c-vals', title: r.valText || null, text: r.valText || (r.held.length ? T('fx_home') : '–') }),
      el('td', { class: 'pt-c-state', title: r.state.k === 'ok' ? null : r.state.text }, r.state.k === 'err' ? el('span', { class: 'pt-bang', 'aria-hidden': 'true', text: '!' }) : el('span', { class: 'pt-dot is-' + r.state.k, 'aria-hidden': 'true' }), el('span', { class: 'pt-state-t', text: r.state.short })),
      el('td', { class: 'pt-c-acts out-px-acts' }, loc));
  }
  function paintSel() {
    for (const tr of R.ptTbody.children) {
      const on = FX.sel.has(tr.dataset.mac);
      if (tr._on !== on) { tr._on = on; tr.classList.toggle('is-sel', on); tr.firstChild.firstChild.checked = on; }
    }
    paintRove();
  }
  function paintRove() {                                               // one row of the page takes Tab (the current one, else the first)
    const trs = R.ptTbody.children;
    let cur = null;
    for (const tr of trs) if (tr.dataset.mac === FX.cur) cur = tr;
    cur = cur || trs[0] || null;
    for (const tr of trs) { const t = tr === cur ? 0 : -1; if (tr.tabIndex !== t) tr.tabIndex = t; }
  }
  function selectAt(mac, e, viaBox) {                                  // click: only this one; ctrl/cmd or the box: toggle; shift: the range from the anchor
    const view = fxView();
    if (e.shiftKey && FX.anchor) {
      const a = view.findIndex((r) => r.mac === FX.anchor), b = view.findIndex((r) => r.mac === mac);
      if (a >= 0 && b >= 0) {
        if (!(e.ctrlKey || e.metaKey)) FX.sel = new Set();
        for (let i = Math.min(a, b); i <= Math.max(a, b); i++) FX.sel.add(view[i].mac);
      }
    } else if (e.ctrlKey || e.metaKey || viaBox) {
      if (FX.sel.has(mac)) FX.sel.delete(mac); else FX.sel.add(mac);
      FX.anchor = mac;
    } else {
      FX.sel = FX.sel.size === 1 && FX.sel.has(mac) ? new Set() : new Set([mac]);
      FX.anchor = mac;
    }
    keepRow(mac, selChanged);
  }
  function selChanged() {
    if (!FX.re || FX.re.sig !== selRows().map((r) => r.mac).join(',')) { FX.re = null; FX.reErr = null; FX.valErr = null; }   // (the same fixtures again: the form stays as typed)
    paintSel(); renderTable(); renderSel();
  }
  // the selection's panel changes the table's width (beside it) or covers the window's bottom (below 1440 px): the row that
  // was clicked stays where it was on the screen, and is moved clear of the panel if that lies over it
  function keepRow(mac, fn) {
    const row = () => R.ptTbody.querySelector('tr[data-mac="' + CSS.escape(mac) + '"]');
    const a = row(), y = a ? a.getBoundingClientRect().top : null;
    fn();
    const b = row();
    if (y == null || !b) return;
    const by = (d) => { if (Math.abs(d) >= 1) window.scrollBy({ top: d, behavior: 'instant' }); };
    by(b.getBoundingClientRect().top - y);
    if (R.ptSel.hidden) return;
    const r = b.getBoundingClientRect(), p = R.ptSel.getBoundingClientRect();
    if (p.left < r.right && p.top < r.bottom + 4 && p.bottom > r.top) by(r.bottom + 4 - p.top);
  }
  function onTableClick(e) {
    const sortB = e.target.closest('.pt-sort');
    if (sortB) { FX.sort = sortB.dataset.sort; FX.page = 0; renderTable(); reUpdate(); const b = R.ptThead.querySelector('[data-sort="' + FX.sort + '"]'); if (b) b.focus(); return; }
    const tr = e.target.closest('tr[data-mac]');
    if (!tr || e.target.closest('button, a, .locate-btn')) return;
    const box = e.target.classList.contains('pt-check');
    if (e.shiftKey) { const s = window.getSelection && window.getSelection(); if (s && s.removeAllRanges) s.removeAllRanges(); }
    FX.cur = tr.dataset.mac;
    selectAt(tr.dataset.mac, e, box);
    const again = R.ptTbody.querySelector('tr[data-mac="' + CSS.escape(FX.cur) + '"]'); if (again) again.focus({ preventScroll: true });
  }
  // the table is one tab stop (fx_kbd): the arrows, Home/End and Page Up/Down move, Space selects, Shift extends, Ctrl+A selects
  // all that the filter shows, Enter goes to the selection's title, Escape there comes back
  function onTableKey(e) {
    const tr = e.target.closest && e.target.closest('tr[data-mac]');
    if (!tr) return;
    if (e.target !== tr && !e.target.classList.contains('pt-check')) return;   // (Locate, clicked: its own keys)
    const mac = tr.dataset.mac, rowsOnPage = [...R.ptTbody.children];
    const go = (to, extend) => { if (!to) return; FX.cur = to.dataset.mac; paintRove(); to.focus(); if (extend) selectAt(to.dataset.mac, { shiftKey: true }, false); };
    const page = (d, first) => {
      const pages = Math.max(1, Math.ceil(fxView().length / PAGE)), p = FX.page + d;
      if (p < 0 || p >= pages) return;
      FX.page = p; FX.cur = null; renderTable();
      const kids = R.ptTbody.children; go(first ? kids[0] : kids[kids.length - 1]);
    };
    const k = e.key;
    if (k === ' ') { e.preventDefault(); selectAt(mac, { ctrlKey: !e.shiftKey, shiftKey: e.shiftKey }, !e.shiftKey); return; }
    if (k === 'Enter') {
      e.preventDefault();
      if (!FX.sel.has(mac)) selectAt(mac, {}, false);
      const t = R.ptSel.querySelector('#ptSelTitle'); if (t) { R.ptSel.scrollIntoView({ block: 'nearest' }); t.focus(); }
      return;
    }
    if ((k === 'a' || k === 'A') && (e.ctrlKey || e.metaKey)) { e.preventDefault(); selectView(); FX.anchor = null; selChanged(); return; }
    if (k === 'Escape' && FX.sel.size) { e.preventDefault(); FX.sel = new Set(); selChanged(); return; }
    const i = rowsOnPage.indexOf(tr);
    if (k === 'ArrowUp' || k === 'ArrowDown') {
      e.preventDefault();
      const next = rowsOnPage[i + (k === 'ArrowUp' ? -1 : 1)];
      if (next) go(next, e.shiftKey); else if (!e.shiftKey) page(k === 'ArrowUp' ? -1 : 1, k === 'ArrowDown');
      return;
    }
    if (k === 'Home' || k === 'End') { e.preventDefault(); go(rowsOnPage[k === 'Home' ? 0 : rowsOnPage.length - 1], e.shiftKey); return; }
    if (k === 'PageUp' || k === 'PageDown') { e.preventDefault(); page(k === 'PageUp' ? -1 : 1, true); }
  }

  // ---- the selection: re-addressing, name and profile, held values, delete
  function renderSel() {
    const rows = selRows(), n = rows.length;
    R.ptSel.hidden = !n;
    R.ptLayout.classList.toggle('has-sel', !!n);
    if (!n) { R.ptSel.dataset.sig = ''; return; }
    const one = n === 1 ? rows[0] : null;
    const sig = [lang(), rowsCache.key, rows.map((r) => r.mac).join(','), FX.reBusy, FX.valBusy, FX.delBusy, isOn()].join('|');
    if (R.ptSel.dataset.sig === sig && FX.re) { reUpdate(); return; }
    R.ptSel.dataset.sig = sig;
    const had = R.ptSel.contains(document.activeElement) ? document.activeElement.dataset.k : null;
    if (!FX.re || FX.re.sig !== rows.map((r) => r.mac).join(',')) FX.re = reBlank(rows);
    R.ptSel.replaceChildren(
      el('div', { class: 'pt-sel-head' }, el('h4', { class: 'pt-sel-title', id: 'ptSelTitle', tabindex: '-1', text: one ? one.name : T('fx_sel_n', { n: fmt(n) }) }),
        el('button', { type: 'button', class: 'icon-only', 'data-k': 'sel-x', 'aria-label': T('fx_sel_clear'), title: T('fx_sel_clear'), onclick: () => { FX.sel = new Set(); selChanged(); R.ptFilter.focus(); } }, svg('i-close'))),
      one ? el('p', { class: 'hint pt-sel-sub', text: [one.pname, (one.prof || Number(one.f.width) > 0) ? T('fx_w', { n: one.w }) : '', one.from ? one.ch + (one.uname ? ' · ' + one.uname : '') : ''].filter(Boolean).join(' · ') }) : el('p', { class: 'hint pt-sel-sub', text: selSummary(rows) }),
      one && one.state.k !== 'ok' ? el('p', { class: 'pt-sel-state' + (one.state.k === 'err' ? ' form-error' : ' hint'), text: one.state.text }) : '',
      one ? oneForm(one) : '',                                          // (replaceChildren writes null as text)
      reForm(rows),
      valForm(rows),
      el('div', { class: 'pt-sel-acts' }, one ? locateBtn(one.mac, one.name) : null,
        el('button', { type: 'button', class: 'btn btn-small btn-ghost pt-del', 'data-k': 'del', 'aria-disabled': String(FX.delBusy), onclick: () => deleteSel(rows) }, T(FX.delBusy ? 'del_busy' : n === 1 ? 'fx_del_1' : 'fx_del', { n: fmt(n) }))));
    reUpdate();
    if (had) { const b = R.ptSel.querySelector('[data-k="' + CSS.escape(had) + '"]'); if (b) b.focus({ preventScroll: true }); }
  }
  function selSummary(rows) {
    const profs = [...new Set(rows.map((r) => r.pname))], us = [...new Set(rows.map((r) => r.uname).filter(Boolean))];
    return (profs.length <= 2 ? profs.join(', ') : T('fx_profs_n', { n: profs.length })) + ' · ' + (us.length <= 2 ? us.join(', ') : T('fx_unis_n', { n: us.length }));
  }
  // one fixture: its name and profile (PATCH /devices/{mac})
  function oneForm(r) {
    const f = { name: r.name, profile: r.profile };
    const opts = profOptions();
    if (!opts.some((o) => o[0] === r.profile)) opts.push([r.profile, profName(r.profile)]);
    const err = el('p', { class: 'form-error', role: 'alert', hidden: true });
    const form = el('form', { class: 'pt-one', novalidate: true, onsubmit: async (ev) => {
      ev.preventDefault();
      const body = {};
      if (f.name.trim() && f.name.trim() !== r.name) body.name = f.name.trim();
      if (!f.name.trim()) { err.hidden = false; setText(err, T('name_needed')); return; }
      if (f.profile !== r.profile) {                                   // (the values it still holds stay: PATCH /devices)
        const p = fxProfile(f.profile);
        body.fixture = { profile: f.profile };
        if (p && isBuiltin(p) && r.cells > 1 && repeated(p.channels).length) body.fixture.cells = r.cells;
      }
      if (!Object.keys(body).length) return;
      try { await devPatch(r.mac, body); host.toast(T('saved_net', { name: body.name || r.name })); }
      catch (ex) { err.hidden = false; setText(err, errText(ex.message)); }
    } },
    el('div', { class: 'pt-one-fields' },
      el('div', { class: 'field out-field' }, el('label', { for: 'ptOneName', text: T('name') }), el('input', { type: 'text', id: 'ptOneName', 'data-k': 'one-name', maxlength: '60', value: f.name, autocomplete: 'off', oninput: (ev) => { f.name = ev.target.value; err.hidden = true; } })),
      el('div', { class: 'field out-field' }, el('label', { for: 'ptOneProf', text: T('net_profile') }), el('select', { id: 'ptOneProf', 'data-k': 'one-prof', onchange: (ev) => { f.profile = ev.target.value; err.hidden = true; } },
        opts.map(([v, t]) => el('option', { value: v, selected: v === r.profile, text: t }))))),
    err, el('div', { class: 'dev-form-acts' }, el('button', { type: 'submit', class: 'btn btn-small', 'data-k': 'one-save', text: T('net_fix_save') })));
    return form;
  }
  async function devPatch(mac, body) {
    const r = await req('PATCH', pidPath(O.pid, 'devices/' + encodeURIComponent(mac)), body);
    gotProject(r);
    return r;
  }
  function gotProject(r) {                                             // a reply with the project's devices: shown at once, then the patch again
    if (r && Array.isArray(r.devices)) { O.devices = r.devices.filter(isObj); O.devVer++; O.leds = O.devices.reduce((a, x) => a + sum(x.strips), 0); }
    if (window.Projects && window.Projects.refresh) window.Projects.refresh();
    return loadFx(true).then(() => { FX.devSig = O.pid + '|' + O.devVer; if (fxShown()) renderPatch(); });
  }
  function takeFx(d) {                                                 // a whole GET /fixtures answer (the bulk endpoints reply with one)
    if (!isObj(d) || !Array.isArray(d.universes) || !Array.isArray(d.fixtures)) return false;
    FX.gen++; FX.busy = null;                                          // (a load still on its way is older than this)
    FX.data = d; FX.unis = d.universes.filter(isObj); FX.err = null; FX.old = false; FX.ver++;
    const b = arr(d.builtin).filter((p) => isObj(p) && typeof p.id === 'string' && Array.isArray(p.channels));
    if (b.length) BUILTIN = b;
    return true;
  }
  function gotBulk(r) {                                                // PATCH fixtures/address, POST fixtures/delete: no second request
    if (!(r && Array.isArray(r.devices) && takeFx(r))) return gotProject(r);
    O.devices = r.devices.filter(isObj); O.devVer++; O.leds = O.devices.reduce((a, x) => a + sum(x.strips), 0);
    FX.devSig = O.pid + '|' + O.devVer;
    if (window.Projects && window.Projects.refresh) window.Projects.refresh();
    if (fxShown()) renderPatch();
    return Promise.resolve();
  }
  // re-addressing: a universe, the first address and a step, in the table's order
  // in several universes: no universe chosen, no first channel (the form asks); in one: where the first one is now, and
  // the step between them if it is even. Without a step each fixture starts right after the one before (mixed widths too).
  function reBlank(rows) {
    const one = rows.every((r) => r.uid === rows[0].uid) && !!rows[0].u && rows.every((r) => r.from);
    const w = Math.max(...rows.map((r) => r.w)), mixed = rows.some((r) => r.w !== rows[0].w);
    const d = rows.length > 1 && one ? rows[1].from - rows[0].from : 0;
    const even = d > 0 && rows.every((r, i) => i === 0 || r.from - rows[i - 1].from === d) && !(d === rows[0].w && !mixed);
    return { sig: rows.map((r) => r.mac).join(','), uid: one ? rows[0].uid : '', first: one ? String(rows[0].from) : '', step: even ? String(d) : '', w, mixed, touched: {} };
  }
  const reRun = (rows, step) => (step == null ? rows.reduce((a, r) => a + r.w, 0) : step * (rows.length - 1) + rows[rows.length - 1].w);   // the channels the run takes
  const chs = (a, b) => (a === b ? T('chs_one', { a }) : T('chs', { a, b }));   // "channels 1 to 7", "channel 1"
  // the names of planned fixtures that would share channels with each other; twins (outputs.patch: the same first channel,
  // channels, cells and values) run as one fixture and don't count
  function planOverlaps(plan) {
    const out = new Set(), key = new Map();
    const same = (r) => { if (!key.has(r)) key.set(r, r.prof ? stable([r.prof.channels, r.cells, r.vals]) : r.mac); return key.get(r); };
    plan.forEach((a, i) => {
      for (let j = i + 1; j < plan.length && plan[j].channel <= a.channel + a.r.w - 1; j++) {     // (their first channels only go up)
        if (plan[j].channel !== a.channel || same(plan[j].r) !== same(a.r)) { out.add(a.r.name); out.add(plan[j].r.name); }
      }
    });
    return out;
  }
  function reCheck(rows) {
    const e = FX.re, bad = {}, int = (k, a, b, d) => { const s = str(e[k]).trim(); if (s === '' && d != null) return d; const n = /^\d+$/.test(s) ? Number(s) : NaN; if (!(n >= a && n <= b)) bad[k] = T('int_range', { a, b }); return n; };
    if (!uniOf(e.uid)) bad.uid = T('re_uni_needed');
    const first = int('first', 1, 512), step = rows.length > 1 && str(e.step).trim() !== '' ? int('step', 0, 512) : null;
    const plan = [];
    let text = '';
    if (!Object.keys(bad).length) {
      const skip = new Set(rows.map((r) => r.mac));
      const others = usedIn(e.uid, skip);
      const hits = new Set();
      let ch = first;
      for (const r of rows) {
        if (ch + r.w - 1 > 512) { bad.first = T('re_room', { name: r.name, ch, n: r.w }); break; }
        plan.push({ r, channel: ch });
        for (const p of others) if (p.from <= ch + r.w - 1 && p.to >= ch) hits.add(p.name);
        ch += step == null ? r.w : step;
      }
      if (!bad.first && !bad.step) {
        const last = plan[plan.length - 1];
        text = T(plan.length === 1 ? 're_range_1' : 're_range', { first: plan[0].r.name, last: last.r.name, uni: uniName(e.uid), chs: chs(first, Math.max(...plan.map((p) => p.channel + p.r.w - 1))) });
        const self = step == null ? null : planOverlaps(plan);
        if (self && self.size) text += ' ' + (step > 0 && !e.mixed ? T('add_overlap', { n: e.w }) : T('re_self', { list: someOf([...self], 6) }));
        else if (rows.length > 1 && step === 0) text += ' ' + T('add_zero');
        else if (rows.length > 1 && step == null && e.mixed) text += ' ' + T('re_pack');
        if (hits.size) text += ' ' + T('re_hits', { list: someOf([...hits], 6) });
        const same = plan.every((p) => p.r.uid === e.uid && p.r.from === p.channel);
        if (same) text = T(rows.length === 1 ? 're_same_1' : 're_same');
      }
    }
    return { bad, plan, text };
  }
  function reForm(rows) {
    const e = FX.re, id = (k) => 'ptRe-' + k;
    const opts = unis().map((u) => [u.id, str(u.name, u.id)]);
    if (!uniOf(e.uid)) opts.unshift(['', T('re_uni_pick')]);
    const fld = (k, label, ctl) => el('div', { class: 'field out-field pt-re-' + k }, el('label', { for: id(k), text: T(label) }), ctl, el('span', { class: 'form-error out-err', 'data-err': k, id: id(k) + '-e', hidden: true }));
    const num = (k, ph) => el('input', { type: 'text', id: id(k), class: 'num-input', 'data-k': 're-' + k, inputmode: 'numeric', maxlength: '3', value: e[k], placeholder: ph || null, autocomplete: 'off', 'aria-describedby': id(k) + '-e',
      oninput: (ev) => { e[k] = ev.target.value; FX.reErr = null; reUpdate(); }, onblur: () => { e.touched[k] = true; reUpdate(); } });
    return el('form', { class: 'pt-re', novalidate: true, 'aria-labelledby': id('t'), onsubmit: (ev) => { ev.preventDefault(); readdress(rows); } },
      el('h5', { class: 'pt-chans-title', id: id('t'), text: T(rows.length === 1 ? 're_title_1' : 're_title') }),
      el('div', { class: 'pt-re-fields' },
        fld('uid', 're_uni', el('select', { id: id('uid'), 'data-k': 're-uid', 'aria-describedby': id('uid') + '-e', onchange: (ev) => {
          e.uid = ev.target.value; FX.reErr = null;
          if (!e.touched.first && e.uid) {
            const st = /^\d+$/.test(str(e.step).trim()) ? Number(e.step) : null, c = freeFrom(e.uid, reRun(rows, st), new Set(rows.map((r) => r.mac)));
            e.first = String(c || 1); const f = R.ptSel.querySelector('#' + id('first')); if (f) f.value = e.first;
          }
          reUpdate();
        } }, opts.map(([v, t]) => el('option', { value: v, selected: v === e.uid, text: t })))),
        fld('first', 're_first', num('first')),
        rows.length > 1 ? fld('step', 'add_step', num('step', e.mixed ? '' : T('add_step_ph', { n: e.w }))) : null),
      el('p', { class: 'pt-re-text', 'aria-live': 'polite' }), el('p', { class: 'form-error pt-re-err', role: 'alert', hidden: true }),
      el('div', { class: 'dev-form-acts' }, el('button', { type: 'submit', class: 'btn btn-small', 'data-k': 're-go' }, T(FX.reBusy ? 're_busy' : rows.length === 1 ? 're_go_1' : 're_go'))));
  }
  function reUpdate() {
    const form = R.ptSel.querySelector('.pt-re');
    if (!form || !FX.re) return null;
    const rows = selRows(), c = reCheck(rows), e = FX.re;
    for (const s of form.querySelectorAll('[data-err]')) {
      const k = s.dataset.err, msg = ((e.tried || e.touched[k]) && c.bad[k]) || '';
      s.hidden = !msg; setText(s, msg);
      const ctl = form.querySelector('[data-k="re-' + k + '"]'); if (ctl) ctl.setAttribute('aria-invalid', msg ? 'true' : 'false');
    }
    setText(form.querySelector('.pt-re-text'), c.text || Object.values(c.bad)[0] || '');
    const err = form.querySelector('.pt-re-err'); err.hidden = !FX.reErr; setText(err, FX.reErr || '');
    form.querySelector('[type="submit"]').setAttribute('aria-disabled', String(FX.reBusy));
    return c;
  }
  async function readdress(rows) {
    if (FX.reBusy || !FX.re) return;
    FX.re.tried = true;
    const c = reUpdate(), first = Object.keys(c.bad)[0];
    if (first) { const ctl = R.ptSel.querySelector('[data-k="re-' + first + '"]'); if (ctl) ctl.focus(); return; }
    const moves = c.plan.filter((p) => p.r.uid !== FX.re.uid || p.r.from !== p.channel);
    if (!moves.length) return;
    FX.reBusy = true; FX.reErr = null; renderSel();
    const uid = FX.re.uid, pid = O.pid;
    try {
      // one request, all or nothing: a 400 changes nothing, and its message shows under the form
      const r = await req('PATCH', pidPath(pid, 'fixtures/address'), { set: moves.map((p) => ({ mac: p.r.mac, universe: uid, channel: p.channel })) });
      host.toast(T(moves.length === 1 ? 're_done_1' : 're_done', { n: moves.length }));
      FX.re = null;
      FX.showMac = moves[0].r.mac;                                     // (the table goes to the page the first one moved to)
      if (pid === O.pid) await gotBulk(r);
    } catch (ex) { FX.reErr = errText(ex.message); staleCheck(ex); }
    finally { FX.reBusy = false; if (fxShown()) { R.ptSel.dataset.sig = ''; renderSel(); const b = R.ptSel.querySelector('[data-k="re-go"]'); if (b && FX.reErr) b.focus(); } }
  }
  // held values: each held attribute of the selected fixtures, a slider and a number, a menu of its named ranges, and home
  function valForm(rows) {
    const attrs = [];                                                  // the union, in profile order
    for (const r of rows) for (const h of r.held) { const a = attrs.find((x) => x.attr === h.attr); if (a) a.rows.push(r); else attrs.push(Object.assign({}, h, { rows: [r] })); }
    if (!attrs.length) {                                               // no profile: nothing to hold yet; a fog machine: its fog is only ever at home
      const home = HOME_ONLY.filter((a) => rows.some((r) => arr(r.prof && r.prof.channels).some((c) => isAttr(c) && c.attr === a))).map(attrName);
      return el('div', { class: 'pt-vals' }, el('h5', { class: 'pt-chans-title', text: T('val_title') }), el('p', { class: 'hint',
        text: rows.every((r) => !r.prof) ? T('val_noprof') : home.length ? T('val_none_home', { list: andList(home) }) : T(rows.length === 1 ? 'val_none_1' : 'val_none') }));
    }
    return el('div', { class: 'pt-vals', role: 'group', 'aria-labelledby': 'ptValT' },
      el('h5', { class: 'pt-chans-title', id: 'ptValT', text: T('val_title') }), el('p', { class: 'hint', text: T('val_hint') }), effRow(rows),
      el('ul', { class: 'pt-val-list' }, attrs.map((h) => valRow(h, rows.length))),
      el('p', { class: 'form-error pt-val-err', role: 'alert', hidden: !FX.valErr, text: FX.valErr || '' }));
  }
  // may an effect's node Aim point these heads? (graph.py)
  const turns = (r) => r.held.some((h) => h.attr === 'pan' || h.attr === 'tilt');
  function effRow(rows) {
    const heads = rows.filter(turns), on = heads.filter((r) => r.f.effects === true).length;
    if (!heads.length) return '';
    const box = el('input', { type: 'checkbox', 'data-k': 'effects', checked: on === heads.length, onchange: (ev) => setValues({ effects: true, name: T('eff') }, ev.target.checked) });
    box.indeterminate = on > 0 && on < heads.length;
    return el('label', { class: 'inp-check pt-eff' }, box, el('span', { text: T(heads.length === 1 ? 'eff' : 'eff_n') }), heads.length < rows.length ? el('span', { class: 'hint', text: T('val_some', { n: heads.length, all: rows.length }) }) : null);
  }
  function valRow(h, n) {
    const id = 'ptVal-' + h.attr, vals = h.rows.map((r) => (fin(r.vals[h.attr]) ? r.vals[h.attr] : null));
    const eff = h.rows.map((r, i) => (vals[i] != null ? vals[i] : (r.held.find((x) => x.attr === h.attr) || h).home));
    const same = eff.every((v) => v === eff[0]), v0 = eff[0], allHome = vals.every((v) => v == null);
    const homes = [...new Set(h.rows.map((r) => (r.held.find((x) => x.attr === h.attr) || h).home))];
    const full = h.name !== attrName(h.attr) ? h.name + ' · ' + attrName(h.attr) : h.name;   // ("Horizontal movement · Pan")
    const label = full + (h.rows.length < n ? ' ' + T('val_some', { n: h.rows.length, all: n }) : '');
    const send = (v, why) => setValues(h, v, why);
    const out = el('output', { class: 'pt-val-v', for: id, text: same ? valShown(h, v0) : T('val_mixed') });
    const say = (v) => { const r = [valRange(h, v), valDeg(h, v)].filter(Boolean).join(', '); return String(v) + (r ? ', ' + r : ''); };   // (what a screen reader says for the slider: "24, Gobo 3")
    const rng = el('input', { type: 'range', id, 'data-slider': 'compact', 'data-k': 'v-' + h.attr, min: '0', max: String(h.max), step: '1', value: String(v0), 'aria-label': label, 'aria-valuetext': same ? say(v0) : T('val_mixed'),
      oninput: (ev) => { const v = Number(ev.target.value); setText(out, valShown(h, v)); num.value = String(v); ev.target.setAttribute('aria-valuetext', say(v)); }, onchange: (ev) => send(Number(ev.target.value)) });
    const commit = (t) => {                                            // (Enter and leaving the field: once per value)
      const s = t.value.trim(); if (s === '' || s === t._sent) return;
      const v = /^\d+$/.test(s) ? Number(s) : NaN;
      if (!(v >= 0 && v <= h.max)) { FX.valErr = T('val_bad', { name: h.name, max: h.max }); R.ptSel.dataset.sig = ''; renderSel(); const b = R.ptSel.querySelector('[data-k="n-' + CSS.escape(h.attr) + '"]'); if (b) b.focus(); return; }
      t._sent = s; send(v);
    };
    const num = el('input', { type: 'text', class: 'num-input pt-val-n', 'data-k': 'n-' + h.attr, inputmode: 'numeric', maxlength: h.fine ? '5' : '3', value: same ? String(v0) : '', placeholder: same ? null : T('val_mixed'),
      'aria-label': T('val_num', { name: full, max: h.max }), autocomplete: 'off',
      onkeydown: (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); commit(ev.target); } },     // (the focus stays in the field)
      onchange: (ev) => commit(ev.target) });
    const named = h.ranges.filter((r) => (str(r.name).trim() || r.kind) && !saysNothing(h, r));
    const cur = same ? rangeAt(h, v0) : null;
    const menu = named.length ? el('select', { class: 'pt-val-menu', 'data-k': 'm-' + h.attr, 'aria-label': T('val_menu', { name: full }), onchange: (ev) => { if (ev.target.value !== '') send(rangeMid(named[Number(ev.target.value)], h.fine)); } },
      el('option', { value: '', text: cur ? '' : same ? T('val_between') : T('val_mixed'), hidden: !!cur }),
      named.map((r, i) => el('option', { value: String(i), selected: r === cur, text: rangeName(r) + ' (' + (r.from === r.to ? r.from : r.from + '–' + r.to) + ')' }))) : null;
    const homeText = T('val_home', { v: homes.length === 1 ? valText(h, homes[0]) : T('val_mixed') });
    const home = el('button', { type: 'button', class: 'btn btn-ghost pt-val-home', 'data-k': 'h-' + h.attr, title: homeText,   // (an action, not a toggle: .is-home marks it; a long range name ends in "…")
      'aria-label': T('val_home_of', { name: full, v: homes.length === 1 ? valText(h, homes[0]) : T('val_mixed') }), onclick: () => send(null) },
    homeText);
    return el('li', { class: 'pt-val' + (allHome ? ' is-home' : '') },
      el('div', { class: 'pt-val-top' }, el('label', { for: id, class: 'pt-val-name', text: label }), out),
      el('div', { class: 'pt-val-ctl' }, rng, num), el('div', { class: 'pt-val-more' }, menu, home));
  }
  async function setValues(h, v, why) {                                // v null: back to the profile's home (the fixture's own value is dropped)
    if (FX.valBusy) { FX.valNext = { h, v }; return; }                 // (steps while one is on its way: the latest goes when it is done)
    const rows = selRows().filter((r) => (h.effects ? turns(r) : r.held.some((x) => x.attr === h.attr)));
    if (!rows.length) return;
    FX.valBusy = true; FX.valErr = null;
    const pid = O.pid;
    let next = null;
    try {
      // merged on the server: only this attribute is sent; null drops the fixture's own value (back to home)
      const set = rows.map((r) => (h.effects ? { mac: r.mac, effects: !!v } : { mac: r.mac, values: { [h.attr]: v == null ? null : v } }));
      const r = await req('PATCH', pidPath(pid, 'fixtures/values'), { set });
      host.announce(h.effects ? T(v ? 'eff_on' : 'eff_off', { n: rows.length === 1 ? rows[0].name : fmt(rows.length) }) : v == null ? T('val_set_home', { name: h.name }) : T('val_set', { name: h.name, v: valText(h, v) }));
      if (pid === O.pid) {
        if (mergeRows(r && r.fixtures)) { if (FX.data && r && r.rev != null) FX.data.rev = r.rev; if (fxShown()) renderTable(); }  // (the changed rows only: no reload of 512)
        else await gotProject(r);
      }
    } catch (ex) {
      FX.valErr = errText(ex.message);
      if (ex.status === 400 || ex.status === 404) {                    // a fixture deleted elsewhere: say so, and show the patch as it is
        await loadFx(true);
        if (rows.some((x) => !fxRows().some((y) => y.mac === x.mac))) { FX.valErr = null; FX.valNext = null; pruneSel(); host.toast(T('val_gone'), true); if (fxShown()) renderPatch(); }
      }
    }
    finally {
      FX.valBusy = false;
      next = FX.valNext; FX.valNext = null;
      if (next && FX.sel.size) setValues(next.h, next.v);
      else if (fxShown()) { R.ptSel.dataset.sig = ''; const k = document.activeElement && document.activeElement.dataset.k; renderSel(); const b = k && R.ptSel.querySelector('[data-k="' + CSS.escape(k) + '"]'); if (b) b.focus({ preventScroll: true }); }
    }
  }
  async function deleteSel(rows) {
    if (FX.delBusy || !rows.length) return;
    const names = rows.map((r) => r.name);
    const ok = await host.ask({ title: T(rows.length === 1 ? 'fx_del_q1' : 'fx_del_q', { name: names[0], n: fmt(rows.length) }),
      text: T(names.length === 1 ? 'fx_del_t1' : 'fx_del_t', { list: someOf(names, 8) }), go: T('prof_del'), danger: true });
    if (!ok) return;
    FX.delBusy = true; renderSel();
    const pid = O.pid;
    try {
      // one request, all or nothing: on a 400 nothing is deleted and the selection stays
      const r = await req('POST', pidPath(pid, 'fixtures/delete'), { macs: rows.map((x) => x.mac) });
      host.toast(T(rows.length === 1 ? 'fx_deleted_1' : 'fx_deleted', { n: fmt(rows.length), name: names[0] }));
      FX.sel = new Set();
      FX.delBusy = false;
      if (pid === O.pid) await gotBulk(r);
      R.ptFilter.focus();
    } catch (ex) {
      host.toast(errText(ex.message), true);
      FX.delBusy = false;
      if (fxShown()) { R.ptSel.dataset.sig = ''; renderSel(); const b = R.ptSel.querySelector('[data-k="del"]'); if (b) b.focus(); }
    }
  }

  // ---- "Add fixtures": one profile, count, a universe, the first address and a step
  function addWidth(f) { const prof = fxProfile(f.profile); return prof ? fxWidth(prof.channels, prof.cells) : 1; }
  // the channels the whole run takes: (count - 1) x step + one fixture's width (over 512: no universe has room for it in one run)
  function addRun(f) {
    const w = addWidth(f), n = /^\d+$/.test(str(f.count).trim()) ? Math.max(1, Number(f.count)) : 1, st = /^\d+$/.test(str(f.step).trim()) ? Number(f.step) : w;
    return (n - 1) * st + w;
  }
  function freePlace(uid, run) {                                       // the first place with room for the run: in uid, else the next universe with room
    if (run > 512) return null;
    const list = unis(), i = Math.max(0, list.findIndex((u) => u.id === uid));
    for (const u of list.slice(i).concat(list.slice(0, i))) { const c = freeFrom(u.id, run); if (c) return { uid: u.id, ch: c }; }
    return null;
  }
  function addPlace(f, keepUid) {                                      // the first free place for the whole run
    const list = unis();
    if (!uniOf(f.uid)) { const used = fxRows().filter((r) => r.u); f.uid = used.length ? used[used.length - 1].uid : (list[0] || {}).id || ''; }
    if (!f.uid) { f.channel = '1'; return; }
    const run = Math.min(512, addRun(f));                              // (a longer run starts in an empty universe and goes on in the next)
    if (keepUid) { f.channel = String(freeFrom(f.uid, run) || 1); return; }
    const p = freePlace(f.uid, run);
    if (p) { f.uid = p.uid; f.channel = String(p.ch); } else f.channel = '1';
  }
  function addBlank() {
    const f = { profile: 'drgbs', count: '4', name: 'Par', uid: '', channel: '1', step: '' };
    addPlace(f);
    return f;
  }
  const fxCount = () => O.devices.filter((x) => isObj(x.fixture)).length;
  const maxFx = () => Number(FX.data && FX.data.max_fixtures) || MAX_FX;
  function addCheck() {
    const f = FX.add, bad = {}, room = maxFx() - fxCount();
    const int = (k, a, b, msg) => { const n = /^\d+$/.test(f[k].trim()) ? Number(f[k]) : NaN; if (!(n >= a && n <= b)) bad[k] = msg || T('int_range', { a, b }); return n; };
    const prof = fxProfile(f.profile), w = prof ? fxWidth(prof.channels, prof.cells) : 1;
    const count = int('count', 1, Math.max(1, room), T('add_count_bad', { n: Math.max(1, room) }));
    if (room < 1) bad.count = T('add_full', { n: maxFx() });
    if (!f.name.trim()) bad.name = T('name_needed');
    if (!uniOf(f.uid)) bad.uid = T(unis().length ? 're_uni_needed' : 'add_uni_first');
    const ch0 = int('channel', 1, 512);
    const step = f.step.trim() === '' ? w : int('step', 0, 512, T('add_step_bad'));
    let range = '';
    const hits = new Set();
    let self = false;                                                  // two in a row overlap (a small step, in the same universe)
    if (!Object.keys(bad).length) {
      // (as the server: a fixture that doesn't fit the rest of a universe goes to channel 1 of the next one in the list)
      const list = unis();
      let ui = list.findIndex((u) => u.id === f.uid), ch = ch0, end = 0;
      if (ch0 + w - 1 > 512) bad.channel = T('fx_room', { n: w, ch: ch0 });
      for (let k = 0; k < count && !bad.channel && !bad.count; k++) {
        if (ch + w - 1 > 512) { ui++; ch = 1; if (ui >= list.length) { bad.count = T('add_no_uni', { n: k }); break; } } else if (k > 0 && ch <= end) self = true;
        end = ch + w - 1;
        for (const p of usedIn(list[ui].id)) if (p.from <= end && p.to >= ch) hits.add(p.name);
        if (k < count - 1) ch += step;
      }
      if (!bad.channel && !bad.count) {
        const base = f.name.trim(), names = O.devices.map((x) => str(x.name));
        const re = new RegExp('^' + base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' (\\d{1,4})$', 'i');      // (as outputs.bulk)
        const n0 = names.reduce((a, s) => { const m = re.exec(s); return m ? Math.max(a, Number(m[1])) : a; }, 0) + 1;
        const nm = (k) => base + ' ' + (n0 + k);
        range = list[ui].id === f.uid ? T(count === 1 ? 'add_range_1' : 'add_range', { first: nm(0), last: nm(count - 1), uni: uniName(f.uid), chs: chs(ch0, end) })
          : T('add_range_n', { first: nm(0), last: nm(count - 1), u1: uniName(f.uid), a: ch0, u2: list[ui].name, b: end });
        if (count > 1 && step === 0) range += ' ' + T('add_zero'); else if (self) range += ' ' + T('add_overlap', { n: w });
        if (hits.size) { const run = addRun(f), nx = run > 512 ? 0 : freeFrom(f.uid, run); range += ' ' + T('add_hits', { list: someOf([...hits], 6), next: nx ? T('add_next', { ch: nx }) : T('add_next_none', { n: count }) }); }
      }
    }
    const body = { profile: f.profile, count, name: f.name.trim(), universe: f.uid, channel: ch0 };
    if (f.step.trim() !== '') body.step = step;
    return { bad, range, body, w, hits };
  }
  function renderAdd() {
    if (!FX.add || FX.add.pid !== O.pid) { FX.add = Object.assign(addBlank(), { pid: O.pid }); FX.addTouched = {}; FX.addErr = null; FX.addTried = false; R.ptAdd.dataset.sig = ''; }
    const f = FX.add, opts = profOptions(), uopts = unis().map((u) => [u.id, str(u.name, u.id)]);
    if (!opts.some((o) => o[0] === f.profile)) f.profile = 'drgbs';
    const none = !uopts.length;                                         // (an empty project: a hint, and no form or red fields yet)
    R.ptAdd.hidden = none; R.ptAddNone.hidden = !none; setText(R.ptAddNone, T('add_uni_hint'));
    if (none) { R.ptAdd.dataset.sig = ''; return; }
    // the patch changed (a move, a deletion, another window): the first free place again, unless a channel was typed
    if (!uniOf(f.uid)) f.uidSet = false;
    if (!uniOf(f.uid) || (FX.addVer !== FX.ver && !f.chSet)) addPlace(f, f.uidSet);
    FX.addVer = FX.ver;
    const sig = lang() + stable(opts) + stable(uopts) + f.profile + f.uid;
    if (R.ptAdd.dataset.sig !== sig) {
      R.ptAdd.dataset.sig = sig;
      const id = (k) => 'ptAdd-' + k;
      const fld = (k, label, o) => {
        o = o || {};
        const ctl = o.options ? el('select', { id: id(k), 'data-k': k, 'aria-describedby': id(k) + '-e', onchange: (e) => {
          f[k] = e.target.value; FX.addErr = null;
          if (k === 'uid') f.uidSet = true;
          if ((k === 'profile' || k === 'uid') && !f.chSet) addPlace(f, f.uidSet);
          renderAdd(); R.ptAdd.querySelector('[data-k="' + k + '"]').focus();
        } }, o.options.map(([v, t]) => el('option', { value: v, selected: v === f[k], text: t })))
          : el('input', { type: 'text', id: id(k), class: o.num ? 'num-input' : null, 'data-k': k, value: f[k], maxlength: o.max || '12', autocomplete: 'off', spellcheck: 'false', inputmode: o.num ? 'numeric' : null, 'aria-describedby': id(k) + '-e',
            oninput: (e) => {
              f[k] = e.target.value; FX.addErr = null;
              if (k === 'channel') f.chSet = true;                     // (typed: it stays)
              else if ((k === 'count' || k === 'step') && !f.chSet) addPlace(f, true);   // (the run's width changed)
              updateAdd();
            }, onblur: () => { FX.addTouched[k] = true; updateAdd(); } });
        return el('div', { class: 'field out-field pt-f-' + k }, el('label', { for: id(k), text: T(label) }), ctl, el('span', { class: 'form-error out-err', id: id(k) + '-e', 'data-err': k, hidden: true }));
      };
      R.ptAdd.replaceChildren(el('p', { class: 'hint pt-add-hint' }),
        el('div', { class: 'pt-add-fields' }, fld('profile', 'add_profile', { options: opts }), fld('count', 'add_count', { num: true, max: '3' }), fld('name', 'add_name', { max: '55' }),
          fld('uid', 're_uni', { options: uopts }), fld('channel', 're_first', { num: true, max: '3' }), fld('step', 'add_step', { num: true, max: '3' })),
        el('p', { class: 'pt-add-range', 'aria-live': 'polite' }), el('p', { class: 'form-error pt-add-err', role: 'alert', hidden: true }),
        el('div', { class: 'dev-form-acts' }, el('button', { type: 'submit', class: 'btn btn-primary' }, svg('i-plus'), ' ', el('span', { class: 'pt-add-go' })),
          el('button', { type: 'button', class: 'link-btn', text: T('imp_link'), onclick: () => {
            const n = FX.edit && R.ptProfList.querySelector('#ptProfName');
            if (n) { n.focus(); n.scrollIntoView({ block: 'center' }); host.toast(T('prof_first')); } else pickFixtureFile();   // (a profile being edited comes first)
          } })));
    }
    updateAdd();
  }
  function updateAdd() {
    const f = FX.add, c = addCheck();
    setText(R.ptAdd.querySelector('.pt-add-hint'), T('add_hint', { name: f.name.trim() || 'Par' }));
    for (const e of R.ptAdd.querySelectorAll('[data-err]')) {
      const k = e.dataset.err, msg = (k === 'count' && maxFx() - fxCount() < 1) ? '' : ((FX.addTouched[k] || FX.addTried) && c.bad[k]) || '';   // (a full project: said once, under the form)
      e.hidden = !msg; setText(e, msg);
      const ctl = R.ptAdd.querySelector('[data-k="' + k + '"]');
      if (ctl) ctl.setAttribute('aria-invalid', msg ? 'true' : 'false');
    }
    const chIn = R.ptAdd.querySelector('[data-k="channel"]');
    if (chIn && chIn.value !== f.channel) chIn.value = f.channel;     // (worked out again)
    const st = R.ptAdd.querySelector('[data-k="step"]');
    if (st) st.placeholder = T('add_step_ph', { n: c.w });
    const room = maxFx() - fxCount();
    setText(R.ptAdd.querySelector('.pt-add-range'), [c.range, room < 1 ? T('add_full', { n: maxFx() }) : room < 32 ? T('add_many', { n: room, max: maxFx() }) : ''].filter(Boolean).join(' '));
    const err = R.ptAdd.querySelector('.pt-add-err');
    err.hidden = !FX.addErr; setText(err, FX.addErr || '');
    setText(R.ptAdd.querySelector('.pt-add-go'), T(FX.adding ? 'add_busy' : 'add_go'));
    R.ptAdd.querySelector('[type="submit"]').setAttribute('aria-disabled', String(FX.adding || room < 1 || !unis().length));
    return c;
  }
  async function submitAdd(e) {
    e.preventDefault();
    if (FX.adding) return;
    FX.addTried = true;
    const c = updateAdd(), first = Object.keys(c.bad)[0];
    if (first) { const ctl = R.ptAdd.querySelector('[data-k="' + first + '"]'); if (ctl) ctl.focus(); return; }
    if (c.hits.size) {                                                 // shares channels: ask, and say where all of them fit
      const p = freePlace(c.body.universe, addRun(FX.add));
      const ok = await host.ask({ title: T(c.body.count === 1 ? 'add_ask_q1' : 'add_ask_q', { n: c.body.count }),
        text: T((c.body.count === 1 ? 'add_ask_t1' : 'add_ask_t') + (c.hits.size === 1 ? 'h1' : ''), { list: someOf([...c.hits], 6), next: p ? T('add_ask_next', { uni: uniName(p.uid), ch: p.ch, n: c.body.count }) : T('add_ask_none', { n: c.body.count }) }), go: T('add_ask_go'), confirm: true });   // (Enter doesn't add them)
      if (!ok) { const ctl = R.ptAdd.querySelector('[data-k="channel"]'); if (ctl) ctl.focus(); return; }
    }
    FX.adding = true; FX.addErr = null; updateAdd();
    const pid = O.pid;
    try {
      const r = await req('POST', pidPath(pid, 'fixtures/add'), c.body);
      const n = arr(r && r.added).length;
      host.toast(n === 1 ? T('add_done_1') : T('add_done', { n }));
      if (pid === O.pid) {
        const added = arr(r && r.added).find(isObj);
        FX.filter = ''; FX.focusMac = added ? added.mac : null; FX.focusHow = '';
        await gotProject(r);
        FX.add.chSet = false; FX.add.uidSet = false; addPlace(FX.add);  // the same again, from the next free channel
        FX.addTried = false; FX.addTouched = {}; R.ptAdd.dataset.sig = '';
      }
    } catch (ex) { FX.addErr = errText(ex.message); staleCheck(ex); }
    finally { FX.adding = false; if (fxShown()) { renderPatch(); if (FX.addErr) updateAdd(); } }
  }

  // ---- the profiles: the built-in ones, the project's own (fixtures.json), and the editor
  function renderProfiles() {
    const own = fxCustom(), max = (FX.data && FX.data.max) || 64;
    const sig = lang() + FX.ver + (FX.edit ? 'e' + FX.edit.n : '') + '|' + str(FX.view) + (FX.imp ? 'i' + FX.imp.n + ':' + FX.imp.v : '');
    if (R.ptProfList.dataset.sig === sig) return;
    R.ptProfList.dataset.sig = sig;
    const line = (p) => el('span', { class: 'pt-chans', text: arr(p.channels).map(chName).join(', ') + (p.cells > 1 ? ' · ' + T('prof_cells') + ' ' + p.cells : '') });
    const users = (id) => fxRows().filter((r) => r.profile === id).length;
    R.ptProfList.replaceChildren(...[
      el('h4', { class: 'mini-title', text: T('prof_own') }),
      own.length ? el('ul', { class: 'pt-profs' }, own.map((p) => el('li', null, el('strong', { text: str(p.name, p.id) }), ' ', line(p),
        el('span', { class: 'pt-prof-acts' },
          el('button', { type: 'button', class: 'link-btn out-cell-btn', text: T('prof_edit'), 'data-k': 'edit-' + p.id, 'aria-label': T('prof_edit_of', { name: p.name }), onclick: () => editProfile(p) }),
          el('button', { type: 'button', class: 'link-btn out-cell-btn', text: T('prof_copy'), 'data-k': 'copy-' + p.id, 'aria-label': T('prof_copy_of', { name: p.name }), onclick: () => editProfile(p, true) }),
          el('button', { type: 'button', class: 'link-btn out-cell-btn', text: T('prof_del'), 'data-k': 'del-' + p.id, 'aria-label': T('prof_del_of', { name: p.name }), title: users(p.id) ? T('prof_users', { n: users(p.id) }) : null, onclick: () => deleteProfile(p) })))))
        : el('p', { class: 'hint', text: T('prof_none') }),
      FX.edit || FX.imp ? null : el('div', { class: 'pt-prof-new' },
        el('button', { type: 'button', class: 'btn btn-small out-add', 'data-k': 'prof-add', 'aria-disabled': String(own.length >= max), title: own.length >= max ? T('prof_max', { n: max }) : null,
          onclick: (e) => { if (e.currentTarget.getAttribute('aria-disabled') !== 'true') editProfile(null); } }, svg('i-plus'), ' ', T('prof_add')),
        el('button', { type: 'button', class: 'btn btn-small out-add', 'data-k': 'prof-imp', 'aria-disabled': String(own.length >= max), title: own.length >= max ? T('prof_max', { n: max }) : null, 'aria-describedby': 'ptImpHint',
          onclick: (e) => { if (e.currentTarget.getAttribute('aria-disabled') !== 'true') pickFixtureFile(); } }, T('imp_btn'))),
      FX.edit || FX.imp ? null : el('p', { class: 'hint pt-imp-hint', id: 'ptImpHint', text: T('imp_hint') }),
      FX.edit ? profileForm() : null,
      FX.imp ? importForm(own.length >= max) : null,
      el('h4', { class: 'mini-title', text: T('prof_builtin') }),
      el('ul', { class: 'pt-profs is-builtin' }, BUILTIN.map((p) => el('li', null, el('strong', { text: profName(p.id) }), ' ', line(p),
        el('span', { class: 'pt-prof-acts' },
          el('button', { type: 'button', class: 'link-btn out-cell-btn', text: T('prof_view'), 'aria-label': T('prof_view_of', { name: profName(p.id) }), 'aria-expanded': String(FX.view === p.id),
            'data-k': 'view-' + p.id, onclick: () => { FX.view = FX.view === p.id ? null : p.id; renderProfiles(); const b = R.ptProfList.querySelector('[data-k="view-' + CSS.escape(p.id) + '"]'); if (b) b.focus(); } }),
          el('button', { type: 'button', class: 'link-btn out-cell-btn', text: T('prof_copy'), 'data-k': 'copy-' + p.id, 'aria-label': T('prof_copy_of', { name: profName(p.id) }),
            'aria-disabled': String(own.length >= max), onclick: () => { if (own.length < max) editProfile(p, true); } })),
        FX.view === p.id ? profView(p, own.length >= max) : null)))].filter(Boolean));
    updateProf();
  }
  // the degrees a profile gives the 3D view (fixture_view.py: "physical" over the defaults), as a sentence
  const PH3 = { pan: [-270, 270], tilt: [-135, 135], head: 15, still: 30, lim: [0.1, 170] };
  const attrsIn = (chs) => new Set(arr(chs).filter(isAttr).map((c) => c.attr));
  const ph3Beam = (have) => (['pan', 'tilt', 'gobo', 'gobo2'].some((a) => have.has(a)) ? PH3.head : PH3.still);
  function ph3Text(p) {
    const ph = isObj(p.physical) ? p.physical : {}, have = attrsIn(p.channels), out = [], d = (v) => fmt(v, 1);
    for (const k of ['pan', 'tilt']) if (have.has(k)) { const r = ph[k] || PH3[k]; out.push(T('ph3_' + k, { a: d(r[0]), b: d(r[1]) })); }
    if (have.has('zoom') && ph.zoom) out.push(T('ph3_zoom', { a: d(ph.zoom[0]), b: d(ph.zoom[1]) })); else out.push(T('ph3_beam_s', { a: d(ph.beam || ph3Beam(have)) }));
    return T('ph3_sum', { list: out.join(', ') });
  }
  // ---- a fixture's own file (GDTF or QLC+): POST fixtures/read tells its modes, "Add this profile" saves one
  let impN = 0;
  function pickFixtureFile() {
    const i = el('input', { type: 'file', accept: '.gdtf,.qxf', hidden: true, id: 'ptImpFile', onchange: () => { const f = i.files && i.files[0]; i.remove(); if (f) readFixtureFile(f); } });
    const old = $('ptImpFile');
    if (old) old.remove();
    document.body.append(i);
    i.click();
  }
  async function readFixtureFile(file) {
    const m = FX.imp = { n: ++impN, v: 0, busy: true, file: file.name, err: null, r: null, at: 0, pid: O.pid };
    renderProfiles(); profFocus('imp-head');
    try {
      if (!file.size) throw new Error(T('imp_empty'));
      if (file.size > 64 * 1024 * 1024) throw new Error(T('imp_big'));
      const r = await req('POST', pidPath(m.pid, 'fixtures/read'), file);
      m.r = r; m.at = Math.max(0, arr(r.modes).findIndex((x) => x.profile));
    } catch (ex) { m.err = errText(ex.message); }
    if (FX.imp !== m) return;                                          // (closed, or another file since)
    m.busy = false; m.v++;
    if (fxShown()) { renderProfiles(); profFocus('imp-head'); }
  }
  function closeImport() { FX.imp = null; R.ptProfList.dataset.sig = ''; renderProfiles(); profFocus('prof-imp'); }
  function importForm(full) {
    const m = FX.imp, r = m.r, modes = r ? arr(r.modes) : [], mode = modes[m.at];
    const redo = (k) => { m.v++; renderProfiles(); profFocus(k); };
    const title = r ? [r.manufacturer, r.name].filter(Boolean).join(' ') || m.file : m.busy ? T('imp_busy', { file: m.file }) : m.file;
    const p = mode && mode.profile, notes = mode ? arr(mode.notes) : [];
    const box = el('div', { class: 'group pt-prof-form pt-imp', role: 'group', 'aria-labelledby': 'ptImpTitle' },
      el('h5', { class: 'pt-chans-title pt-imp-title', id: 'ptImpTitle', tabindex: '-1', 'data-k': 'imp-head', text: title }),
      m.err ? el('p', { class: 'form-error', role: 'alert', text: m.err }) : null,
      r ? el('p', { class: 'hint', text: [T(r.format === 'gdtf' ? 'imp_gdtf' : 'imp_qxf'), m.file, modes.length === 1 ? T('imp_modes_1') : T('imp_modes_n', { n: modes.length })].join(' · ') + (r.left_out ? '. ' + T('imp_left', { n: r.left_out }) : '') + (modes.some((x) => x.profile) ? '' : '. ' + T('imp_none')) }) : null,
      mode ? el('div', { class: 'field pt-imp-mode' }, el('label', { for: 'ptImpMode', text: T('imp_mode') }), el('select', { id: 'ptImpMode', 'data-k': 'imp-mode', 'aria-describedby': mode.error ? 'ptImpWhy' : null, onchange: (ev) => { m.at = Number(ev.target.value); redo('imp-mode'); } },
        modes.map((x, k) => el('option', { value: String(k), selected: k === m.at, text: x.profile ? T(x.channels === 1 ? 'imp_mode_1' : 'imp_mode_o', { name: x.name, n: x.channels }) : T('imp_mode_bad', { name: x.name }) })))) : null,
      mode && mode.error ? el('p', { class: 'form-error', id: 'ptImpWhy' }, T('imp_why', { why: '' }), el('span', { lang: errText(mode.error) === mode.error ? 'en' : null, text: errText(mode.error) })) : null,
      p ? el('p', { class: 'hint', text: ph3Text(p) + (p.cells > 1 ? ' ' + T('imp_cells', { n: p.cells }) : '') }) : null,
      p ? chTable(arr(p.channels)) : null,
      notes.length ? el('details', { class: 'pt-imp-notes' }, el('summary', { text: T('imp_notes', { n: notes.length }) }), lang() === 'en' ? null : el('p', { class: 'hint', text: T('imp_en') }), el('ul', { lang: 'en' }, notes.map((n) => el('li', { text: n })))) : null,
      el('p', { class: 'form-error', role: 'alert', hidden: !m.saveErr, text: m.saveErr || '' }),
      el('div', { class: 'dev-form-acts' },
        p ? el('button', { type: 'button', class: 'btn btn-primary btn-small', 'data-k': 'imp-add', 'aria-disabled': String(full || !!FX.saving), title: full ? T('prof_max', { n: (FX.data && FX.data.max) || 64 }) : null, onclick: () => { if (!full) addImported(m, p); } }, T('imp_add')) : null,
        m.busy ? null : el('button', { type: 'button', class: 'btn btn-small btn-ghost', 'data-k': 'imp-other', onclick: pickFixtureFile }, T('imp_other')),
        el('button', { type: 'button', class: 'btn btn-small btn-ghost', onclick: closeImport }, T(m.busy ? 'cancel' : 'imp_close'))));
    box.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closeImport(); } });
    return box;
  }
  async function addImported(m, p) {
    if (FX.saving) return;
    let name = str(p.name);
    const change = (own) => {
      const taken = new Set(own.map((x) => str(x.name)));
      name = str(p.name);
      for (let k = 2; taken.has(name); k++) { const end = ' ' + k; name = str(p.name).slice(0, 60 - end.length).trimEnd() + end; }   // (the same mode again)
      return own.concat([Object.assign(clone(p), { name })]);
    };
    FX.saving = true; m.saveErr = null;
    let id = '';
    try {
      const r = await putProfiles(change);
      id = r.here ? (arr(r.custom).find((x) => !r.was.some((q) => q.id === x.id)) || {}).id || '' : '';
      if (r.here) FX.imp = null;
      if (id && FX.add) { FX.add.profile = id; if (!(FX.addTouched && FX.addTouched.name)) FX.add.name = str(m.r && m.r.name, name).slice(0, 50) || name; FX.add.step = ''; if (!FX.add.chSet) addPlace(FX.add); R.ptAdd.dataset.sig = ''; }
      host.toast(T('imp_done', { name }));
    } catch (ex) { m.saveErr = errText(ex.message); m.v++; }
    finally {
      FX.saving = false; R.ptProfList.dataset.sig = '';
      if (fxShown()) { renderPatch(); profFocus(id ? 'edit-' + id : 'imp-add', 'prof-add'); }
    }
  }
  // every channel with its type, home or value, name and ranges, read only
  function chTable(chs) {
    const type = (c) => (isAttr(c) ? attrName(c.attr) + (c.fine ? ' ' + T('fine_tag') : '') : isFixedCh(c) ? T('ch_fixed') : /^fine:/.test(c) ? T('ch_fine', { x: T('lv_' + c.slice(5)) }) : T('lv_' + c));
    const home = (c) => (isFixedCh(c) ? String(c.fixed) : isAttr(c) && !c.fine ? String(homeOf(c, chs.some((x) => isAttr(x) && x.fine && x.attr === c.attr))) : '');
    const rng = (c) => (isAttr(c) ? arr(c.ranges).filter(isObj).map((r) => (r.from === r.to ? r.from : r.from + '–' + r.to) + ' ' + rangeName(r)).join(', ') : '');
    return el('div', { class: 'out-table-wrap' }, el('table', { class: 'inp-table out-table pt-view-table' },
      el('thead', null, el('tr', null, ['ph_ch', 'ph_type', 'ph_home', 'ph_name', 'rng_view'].map((k) => el('th', { scope: 'col', text: T(k) })))),
      el('tbody', null, chs.map((c, k) => el('tr', null, el('td', { class: 'pt-ch', text: String(k + 1) }), el('td', { text: type(c) }), el('td', { class: 'pt-ch', text: home(c) }),
        el('td', { text: isObj(c) ? str(c.name) : '' }), el('td', { class: 'pt-view-rng', text: rng(c) }))))));
  }
  // a built-in profile, read only
  function profView(p, full) {
    const chs = arr(p.channels), name = profName(p.id);
    return el('div', { class: 'pt-prof-view', role: 'group', 'aria-label': T('prof_view_of', { name }) },
      el('p', { class: 'hint', text: T('prof_view_t') + (p.cells > 1 ? ' ' + T('prof_cells') + ': ' + p.cells + '.' : '') }),
      chTable(chs),
      el('div', { class: 'dev-form-acts' },
        el('button', { type: 'button', class: 'btn btn-small', 'aria-disabled': String(full), onclick: () => { if (!full) { FX.view = null; editProfile(p, true); } } }, T('prof_copy')),
        el('button', { type: 'button', class: 'btn btn-small btn-ghost', onclick: () => { FX.view = null; renderProfiles(); const b = R.ptProfList.querySelector('[data-k="view-' + CSS.escape(p.id) + '"]'); if (b) b.focus(); } }, T('prof_close'))));
  }
  let editN = 0;
  const chEdit = (c) => (isAttr(c) ? Object.assign({}, clone(c), { home: fin(c.home) ? String(c.home) : '', ranges: arr(c.ranges).filter(isObj).map((r) => ({ from: str(r.from), to: str(r.to), kind: RKINDS.includes(r.kind) ? r.kind : 'other', name: str(r.name), color: str(r.color), o: r })) })
    : isObj(c) ? clone(c) : c);
  function profFocus(...keys) {                                        // the first of these that is there takes the focus
    for (const k of keys) {
      const b = k && R.ptProfList.querySelector('[data-k="' + CSS.escape(k) + '"]:not([hidden])');
      if (b) { b.focus({ preventScroll: true }); const r = b.getBoundingClientRect(); if (r.top < 60 || r.bottom > window.innerHeight - 20) b.scrollIntoView({ block: 'center' }); return; }
    }
  }
  function editProfile(p, copy) {
    const own = fxCustom();
    FX.edit = p ? { id: copy ? null : p.id, name: copy ? T('prof_copy_name', { name: isBuiltin(p) ? profName(p.id) : str(p.name) }) : str(p.name), cells: String(p.cells || 1),
      channels: arr(p.channels).map(chEdit), n: ++editN, extra: copy ? (isObj(p.physical) ? { physical: clone(p.physical) } : {}) : clone(p), open: {} }
      : { id: null, name: T('prof_new', { n: own.length + 1 }), cells: '1', channels: ['dimmer', 'red', 'green', 'blue'], n: ++editN, extra: {}, open: {} };
    const ph = isObj(FX.edit.extra.physical) ? FX.edit.extra.physical : {};
    FX.edit.ph = { beam: fin(ph.beam) ? fmtPlain(ph.beam) : '' };         // (what is typed in "Movement and beam")
    for (const k of ['pan', 'tilt', 'zoom', 'speed']) [0, 1].forEach((j) => { FX.edit.ph[k + j] = Array.isArray(ph[k]) ? fmtPlain(ph[k][j]) : ''; });
    FX.edit.from = !p ? 'prof-add' : (copy ? 'copy-' : 'edit-') + p.id;  // (where Cancel goes back to)
    FX.editErr = null; FX.editTried = false;
    R.ptProfList.dataset.sig = ''; renderProfiles();
    const i = R.ptProfList.querySelector('#ptProfName');
    if (i) { i.focus(); i.select(); i.scrollIntoView({ block: 'center' }); }
  }
  const fmtPlain = (v) => (fin(v) ? locNum(String(Math.round(v * 100) / 100)) : '');   // (an editable number)
  // the fields of "Movement and beam" that the channels call for: [key, its limits, the value used when it is empty]
  function ph3Fields(e) {
    const have = attrsIn(e.channels), out = [];
    for (const k of ['pan', 'tilt']) if (have.has(k)) [0, 1].forEach((j) => out.push([k + j, [-3600, 3600], PH3[k][j]]));
    const beam = parseNum(e.ph.beam);
    if (have.has('zoom')) [0, 1].forEach((j) => out.push(['zoom' + j, PH3.lim, fin(beam) ? beam : ph3Beam(have)]));
    else out.push(['beam', PH3.lim, ph3Beam(have)]);
    if (have.has('pan') || have.has('tilt')) [0, 1].forEach((j) => out.push(['speed' + j, [1, 2000], null]));      // (how fast it turns at most)
    return out;
  }
  function ph3Out(e, bad) {                                            // -> the profile's physical, or undefined
    const ph = isObj(e.extra.physical) ? clone(e.extra.physical) : {}, shown = ph3Fields(e), got = {};
    for (const [k, lim] of shown) {
      const s = str(e.ph[k]).trim(), v = s === '' ? null : parseNum(s);
      if (s !== '' && !(fin(v) && v >= lim[0] && v <= lim[1])) bad['p3' + k] = T(/^speed/.test(k) ? 'ph3_bad_s' : 'ph3_bad', { a: fmt(lim[0], 1), b: fmt(lim[1], 1) });
      got[k] = v;
    }
    const near = (a, b) => fin(a) && fin(b) && Math.abs(a - b) < 0.0051;   // (shown with two decimals: an untouched field keeps the file's value)
    const pick2 = (v, was) => (near(v, was) ? was : v);
    if ('beam' in got) { if (got.beam == null) delete ph.beam; else ph.beam = pick2(got.beam, ph.beam); }
    for (const k of ['pan', 'tilt', 'zoom', 'speed']) {
      if (!(k + 0 in got)) continue;
      const a = got[k + 0], b = got[k + 1], was = Array.isArray(ph[k]) ? ph[k] : [];
      if ((a == null) !== (b == null)) bad['p3' + k + (a == null ? 0 : 1)] = bad['p3' + k + (a == null ? 0 : 1)] || T(k === 'speed' ? 'ph3_both_s' : 'ph3_both');
      if (a == null || b == null) delete ph[k]; else ph[k] = [pick2(a, was[0]), pick2(b, was[1])];
    }
    return Object.keys(ph).length ? ph : undefined;
  }
  const whole = (s, a, b) => { const t = str(s).trim(); return /^\d+$/.test(t) && Number(t) >= a && Number(t) <= b ? Number(t) : NaN; };
  // the server's checks (outputs.clean_channels), so the form says what is wrong before saving
  function profCheck() {
    const e = FX.edit, bad = {}, chs = e.channels;
    if (!e.name.trim()) bad.name = T('name_needed');
    const cells = whole(e.cells, 1, 512);
    if (!fin(cells)) bad.cells = T('prof_cells_bad');
    let why = '';
    const seen = {}, coarse = new Set(), fines = [];
    chs.forEach((c, k) => {
      const at = 'ch' + k;
      if (isFixedCh(c)) { if (!(Number.isInteger(c.fixed) && c.fixed >= 0 && c.fixed <= 255)) bad['v' + k] = T('prof_val_bad'); return; }
      const a = isAttr(c) ? c.attr : c.replace(/^fine:/, ''), fine = chFine(c), key = (fine ? 'fine:' : '') + a;
      if (seen[key] != null && !why) why = T('prof_twice', { x: chName(c) });
      seen[key] = k;
      if (fine) fines.push([a, c]); else coarse.add(a);
      if (!isAttr(c) || fine) return;
      const big = chs.some((x) => isAttr(x) && x.fine && x.attr === c.attr) ? 65535 : 255;
      if (str(c.home).trim() !== '' && !fin(whole(c.home, 0, big))) bad['h' + k] = T('prof_home_bad', { max: big });
      const rs = c.ranges;
      if (rs.length > MAX_RANGES && !why) why = T('prof_ranges_max', { n: MAX_RANGES, x: chName(c) });
      let prev = -1;
      rs.forEach((r, j) => {
        const a1 = whole(r.from, 0, 255), b1 = whole(r.to, 0, 255);
        if (!fin(a1)) bad['r' + k + ':' + j + ':from'] = T('prof_val_bad');
        if (!fin(b1)) bad['r' + k + ':' + j + ':to'] = T('prof_val_bad');
        if (fin(a1) && fin(b1)) {
          if (a1 > b1) bad['r' + k + ':' + j + ':to'] = T('rng_order');
          else if (a1 <= prev) bad['r' + k + ':' + j + ':from'] = T('rng_overlap', { n: prev });
          prev = Math.max(prev, b1);
        }
        if (r.color.trim() && !/^#[0-9a-f]{6}$/i.test(r.color.trim())) bad['r' + k + ':' + j + ':color'] = T('rng_color_bad');
      });
    });
    const lone = fines.find(([a]) => !coarse.has(a));
    if (!why && !chs.length) why = T('prof_empty');
    else if (!why && lone) why = T('prof_fine', { x: isAttr(lone[1]) ? attrName(lone[0]) : T('lv_' + lone[0]) });
    else if (!why && fin(cells) && cells > 1) { const at = repeated(chs); if (at.length && at[at.length - 1] - at[0] + 1 !== at.length) why = T('prof_apart'); }
    const w = fxWidth(chs, fin(cells) ? cells : 1);
    if (!why && w > 512) why = T('prof_wide');
    const out = (c) => {
      if (isAttr(c)) {
        const x = Object.assign({}, c, { attr: c.attr });
        delete x.ranges; delete x.home;
        if (!str(c.name).trim()) delete x.name; else x.name = str(c.name).trim();
        if (c.fine) { delete x.fine; return Object.assign({ attr: c.attr, fine: true }, x.name ? { name: x.name } : {}); }
        if (str(c.home).trim() !== '') x.home = whole(c.home, 0, 65535);
        if (c.ranges.length) x.ranges = c.ranges.map((r) => Object.assign({}, r.o, { from: whole(r.from, 0, 255), to: whole(r.to, 0, 255), kind: r.kind },
          str(r.name).trim() ? { name: r.name.trim() } : {}, r.kind === 'slot' && WHEELS.includes(c.attr) && r.color.trim() ? { color: r.color.trim().toLowerCase() } : {}))
          .map((r) => { if (!str(r.name).trim()) delete r.name; if (!(r.kind === 'slot' && WHEELS.includes(c.attr)) || !r.color) delete r.color; return r; });
        return x;
      }
      return isObj(c) ? Object.assign({ fixed: c.fixed }, c.name ? { name: c.name } : {}) : c;
    };
    const body = Object.assign({}, e.extra, { name: e.name.trim(), channels: chs.map(out), cells: fin(cells) ? cells : 1 });
    if (e.id) body.id = e.id; else delete body.id;
    const ph = ph3Out(e, bad);
    if (ph) body.physical = ph; else delete body.physical;
    return { bad, why, w, body };
  }
  function profileForm() {
    const e = FX.edit;
    const kindOf = (c) => (isAttr(c) ? (c.fine ? 'afine:' : 'attr:') + c.attr : isObj(c) ? 'fixed' : c);
    const kinds = [[T('kg_levels'), LEVELS.map((k) => [k, T('lv_' + k)]).concat(LEVELS.map((k) => ['fine:' + k, T('ch_fine', { x: T('lv_' + k) })]))],
      [T('kg_driven'), DRIVEN.map((a) => ['attr:' + a, attrName(a)])],
      [T('kg_held'), HELD.map((a) => ['attr:' + a, attrName(a)])],
      [T('kg_fine'), ATTRS.map((a) => ['afine:' + a, attrName(a) + ' ' + T('fine_tag')])],
      [T('kg_other'), [['fixed', T('ch_fixed')]]]];
    const redo = (focusSel) => { R.ptProfList.dataset.sig = ''; renderProfiles(); const n = focusSel && R.ptProfList.querySelector(focusSel); if (n) n.focus(); };
    const setKind = (k, v) => {
      const was = e.channels[k];
      if (v === 'fixed') e.channels[k] = { fixed: 0 };
      else if (/^attr:/.test(v)) e.channels[k] = Object.assign({ name: isAttr(was) ? was.name : '', home: isAttr(was) ? was.home : '', ranges: isAttr(was) ? was.ranges : [] }, { attr: v.slice(5) });
      else if (/^afine:/.test(v)) e.channels[k] = { attr: v.slice(6), fine: true, name: '', home: '', ranges: [] };
      else e.channels[k] = v;
    };
    const rows = e.channels.map((c, k) => {
      const n = k + 1, idb = 'ptCh' + k, attr = isAttr(c) && !c.fine;
      const open = !!e.open[k];
      return el('li', { class: 'pt-ch-row' + (attr ? ' is-attr' : '') },
        el('label', { for: idb, class: 'pt-ch-n', text: T('prof_ch', { n }) }),
        el('select', { id: idb, onchange: (ev) => { setKind(k, ev.target.value); FX.editErr = null; redo('#' + idb); } },
          kinds.map(([g, list]) => el('optgroup', { label: g }, list.map(([v, t]) => el('option', { value: v, selected: v === kindOf(c), text: t }))))),
        isFixedCh(c) ? el('span', { class: 'pt-ch-fixed' },
          el('label', { class: 'sr-only', for: idb + 'v', text: T('prof_val') + ' ' + n }),
          el('input', { type: 'text', id: idb + 'v', class: 'pt-ch-v num-input', inputmode: 'numeric', maxlength: '3', value: Number.isInteger(c.fixed) ? String(c.fixed) : '', placeholder: T('prof_val'), 'data-err-k': 'v' + k, 'aria-describedby': idb + 'e',
            oninput: (ev) => { const t = ev.target.value.trim(); c.fixed = /^\d{1,3}$/.test(t) ? Number(t) : NaN; FX.editErr = null; updateProf(); } }),
          el('label', { class: 'sr-only', for: idb + 'l', text: T('prof_label') + ' ' + n }),
          el('input', { type: 'text', id: idb + 'l', class: 'pt-ch-l', maxlength: '40', value: str(c.name), placeholder: T('prof_label'),
            oninput: (ev) => { c.name = ev.target.value; FX.editErr = null; updateProf(); } }))
          : attr ? el('span', { class: 'pt-ch-fixed' },
            el('label', { class: 'sr-only', for: idb + 'h', text: T('prof_home') + ' ' + n }),
            el('input', { type: 'text', id: idb + 'h', class: 'pt-ch-v num-input', inputmode: 'numeric', maxlength: '5', value: str(c.home), 'data-err-k': 'h' + k, 'aria-describedby': idb + 'e',
              placeholder: T('prof_home_ph', { v: homeOf(Object.assign({}, c, { home: undefined, ranges: c.ranges.map((r) => ({ from: whole(r.from, 0, 255), to: whole(r.to, 0, 255), kind: r.kind })) }), e.channels.some((x) => isAttr(x) && x.fine && x.attr === c.attr)) }),
              title: T('prof_home'), oninput: (ev) => { c.home = ev.target.value; FX.editErr = null; updateProf(); } }),
            el('label', { class: 'sr-only', for: idb + 'l', text: T('prof_label') + ' ' + n }),
            el('input', { type: 'text', id: idb + 'l', class: 'pt-ch-l', maxlength: '40', value: str(c.name), placeholder: attrName(c.attr),
              oninput: (ev) => { c.name = ev.target.value; FX.editErr = null; updateProf(); } }))
            : el('span', { class: 'pt-ch-fixed' }),
        el('span', { class: 'pt-ch-acts' },
          attr ? el('button', { type: 'button', class: 'btn btn-small btn-ghost pt-rng-btn', 'aria-expanded': String(open), 'aria-controls': idb + 'r', 'aria-label': T('rng_btn_of', { name: chName(c), n: c.ranges.length }),
            onclick: () => { e.open[k] = !open; redo('#' + idb + ' ~ .pt-ch-acts .pt-rng-btn'); } }, T('rng_n', { n: c.ranges.length })) : el('span', { class: 'pt-rng-slot' }),   // (the slot stays: the fields don't move)
          el('button', { type: 'button', class: 'icon-only', 'aria-label': T('prof_up', { n }), title: T('prof_up', { n }), disabled: k === 0, onclick: () => { e.channels.splice(k - 1, 0, e.channels.splice(k, 1)[0]); e.open = {}; redo('#ptCh' + (k - 1)); } }, svg('i-up')),
          el('button', { type: 'button', class: 'icon-only', 'aria-label': T('prof_down', { n }), title: T('prof_down', { n }), disabled: k === e.channels.length - 1, onclick: () => { e.channels.splice(k + 1, 0, e.channels.splice(k, 1)[0]); e.open = {}; redo('#ptCh' + (k + 1)); } }, svg('i-down')),
          el('button', { type: 'button', class: 'icon-only icon-danger', 'aria-label': T('prof_rm', { n }), title: T('prof_rm', { n }), disabled: e.channels.length === 1, onclick: () => { e.channels.splice(k, 1); e.open = {}; redo('#ptCh' + Math.max(0, k - 1)); } }, svg('i-trash'))),
        el('span', { class: 'form-error out-err pt-ch-err', id: idb + 'e', 'data-perr': 'h' + k + ' v' + k, hidden: true }),
        attr && open ? rangeEditor(c, k, idb + 'r', redo) : null);
    });
    const close = () => { FX.edit = null; FX.editErr = null; R.ptProfList.dataset.sig = ''; renderProfiles(); profFocus(e.from, 'prof-add'); };
    const form = el('form', { class: 'group pt-prof-form', novalidate: true, onsubmit: (ev) => { ev.preventDefault(); saveProfile(); } },
      el('div', { class: 'field-row' },
        el('div', { class: 'field' }, el('label', { for: 'ptProfName', text: T('prof_name') }), el('input', { type: 'text', id: 'ptProfName', maxlength: '60', value: e.name, autocomplete: 'off', 'data-err-k': 'name', 'aria-describedby': 'ptProfNameE', oninput: (ev) => { e.name = ev.target.value; FX.editErr = null; updateProf(); } }),
          el('span', { class: 'form-error out-err', id: 'ptProfNameE', 'data-perr': 'name', hidden: true })),
        el('div', { class: 'field' }, el('label', { for: 'ptProfCells', text: T('prof_cells') }), el('input', { type: 'text', id: 'ptProfCells', class: 'num-input', inputmode: 'numeric', maxlength: '3', value: e.cells, 'data-err-k': 'cells', 'aria-describedby': 'ptProfCellsE ptProfCellsH', oninput: (ev) => { e.cells = ev.target.value; FX.editErr = null; updateProf(); } }),
          el('span', { class: 'form-error out-err', id: 'ptProfCellsE', 'data-perr': 'cells', hidden: true }))),
      el('p', { class: 'hint', id: 'ptProfCellsH', text: T('prof_cells_hint') }),
      el('h5', { class: 'pt-chans-title', text: T('prof_chans') }),
      el('p', { class: 'hint', text: T('prof_attr_hint') }),
      el('div', { class: 'pt-ch-row pt-ch-head', 'aria-hidden': 'true' }, el('span', { text: T('ph_ch') }), el('span', { text: T('ph_type') }),
        el('span', { class: 'pt-ch-fixed' }, el('span', { text: T('ph_home') }), el('span', { text: T('ph_name') })), el('span')),
      el('ol', { class: 'pt-ch-list' }, rows),
      el('button', { type: 'button', class: 'btn btn-small btn-ghost', disabled: e.channels.length >= 512, onclick: () => { e.channels.push({ fixed: 0 }); redo('#ptCh' + (e.channels.length - 1)); } }, svg('i-plus'), ' ', T('prof_ch_add')),
      el('p', { class: 'pt-prof-width', 'aria-live': 'polite' }),
      el('fieldset', { class: 'pt-ph3' }, el('legend', { class: 'pt-chans-title', text: T('ph3_title') }), el('p', { class: 'hint', text: T('ph3_hint') + (isObj(e.extra.physical) && e.extra.physical.head ? ' ' + T('ph3_head') : '') }),
        el('div', { class: 'pt-ph3-row' }, ph3Fields(e).map(([k, , def]) => el('div', { class: 'field' }, el('label', { for: 'ptPh' + k, text: T('ph3_' + k) }),
          el('span', { class: 'pt-ph3-in' }, el('input', { type: 'text', id: 'ptPh' + k, class: 'num-input', inputmode: 'decimal', maxlength: '8', autocomplete: 'off', value: e.ph[k], placeholder: def == null ? T('ph3_unknown') : fmtPlain(def), 'data-err-k': 'p3' + k, 'aria-describedby': 'ptPhE' + k,
            oninput: (ev) => { e.ph[k] = ev.target.value; FX.editErr = null; updateProf(); } }), el('span', { 'aria-hidden': 'true', text: /^speed/.test(k) ? '°/s' : '°' })),
          el('span', { class: 'form-error out-err', id: 'ptPhE' + k, 'data-perr': 'p3' + k, hidden: true }))))),
      el('p', { class: 'form-error pt-prof-err', role: 'alert', tabindex: '-1', 'data-k': 'prof-err', hidden: true }),
      el('div', { class: 'dev-form-acts' }, el('button', { type: 'submit', class: 'btn btn-primary btn-small', text: T('prof_save') }),
        el('button', { type: 'button', class: 'btn btn-small btn-ghost', text: T('cancel'), onclick: close })));
    form.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); close(); } });
    return form;
  }
  function rangeEditor(c, k, id, redo) {                               // from, to, kind, name; a colour on a wheel's slots
    const wheel = WHEELS.includes(c.attr);
    const rows = c.ranges.map((r, j) => {
      const fid = id + '-' + j, bk = 'r' + k + ':' + j + ':';
      const num = (key, label) => el('span', { class: 'pt-rng-f' }, el('label', { class: 'sr-only', for: fid + key, text: T(label) + ', ' + T('rng_row', { n: j + 1 }) }),
        el('input', { type: 'text', id: fid + key, class: 'num-input', inputmode: 'numeric', maxlength: '3', value: r[key], placeholder: T(label), 'data-err-k': bk + key, 'aria-describedby': fid + 'e',
          oninput: (ev) => { r[key] = ev.target.value; FX.editErr = null; updateProf(); } }));
      return el('li', { class: 'pt-rng' },
        num('from', 'rng_from'), num('to', 'rng_to'),
        el('span', { class: 'pt-rng-f' }, el('label', { class: 'sr-only', for: fid + 'k', text: T('rng_kind') + ', ' + T('rng_row', { n: j + 1 }) }),
          el('select', { id: fid + 'k', onchange: (ev) => { r.kind = ev.target.value; FX.editErr = null; redo('#' + fid + 'k'); } }, RKINDS.map((x) => el('option', { value: x, selected: x === r.kind, text: T('rk_' + x) })))),
        el('span', { class: 'pt-rng-f pt-rng-name' }, el('label', { class: 'sr-only', for: fid + 'n', text: T('rng_name') + ', ' + T('rng_row', { n: j + 1 }) }),
          el('input', { type: 'text', id: fid + 'n', maxlength: '40', value: r.name, placeholder: T('rng_name'), oninput: (ev) => { r.name = ev.target.value; FX.editErr = null; updateProf(); } })),
        wheel && r.kind === 'slot' ? el('span', { class: 'pt-rng-f pt-rng-col' },
          el('span', { class: 'pt-swatch', 'aria-hidden': 'true', style: /^#[0-9a-f]{6}$/i.test(r.color.trim()) ? 'background:' + r.color.trim() : null }),
          el('label', { class: 'sr-only', for: fid + 'c', text: T('rng_color') + ', ' + T('rng_row', { n: j + 1 }) }),
          el('input', { type: 'text', id: fid + 'c', class: 'num-input', maxlength: '7', value: r.color, placeholder: '#rrggbb', 'data-err-k': bk + 'color', 'aria-describedby': fid + 'e', spellcheck: 'false',
            oninput: (ev) => { r.color = ev.target.value; FX.editErr = null; const sw = ev.target.parentNode.querySelector('.pt-swatch'); sw.style.background = /^#[0-9a-f]{6}$/i.test(r.color.trim()) ? r.color.trim() : ''; updateProf(); } }))
          : wheel ? el('span', { class: 'pt-rng-f' }) : null,          // (only a wheel has the colour column)
        el('button', { type: 'button', class: 'icon-only icon-danger', 'aria-label': T('rng_rm', { n: j + 1 }), title: T('rng_rm', { n: j + 1 }), onclick: () => { c.ranges.splice(j, 1); FX.editErr = null; redo('#' + id + ' .pt-rng-add'); } }, svg('i-trash')),
        el('span', { class: 'form-error out-err pt-rng-err', id: fid + 'e', 'data-perr': [bk + 'from', bk + 'to', bk + 'color'].join(' '), hidden: true }));
    });
    return el('div', { class: 'pt-rngs' + (wheel ? ' is-wheel' : ''), id, role: 'group', 'aria-label': T('rng_of', { name: chName(c) }) },
      rows.length ? el('div', { class: 'pt-rng pt-rng-head', 'aria-hidden': 'true' }, ['rng_from', 'rng_to', 'rng_kind', 'rng_name'].concat(wheel ? 'rng_color' : []).map((x) => el('span', { text: T(x) }))) : null,
      rows.length ? el('ol', { class: 'pt-rng-list' }, rows) : el('p', { class: 'hint', text: T('rng_none') }),
      el('button', { type: 'button', class: 'btn btn-small btn-ghost pt-rng-add', disabled: c.ranges.length >= MAX_RANGES, onclick: () => {
        const last = c.ranges[c.ranges.length - 1], a = last ? Math.min(255, (whole(last.to, 0, 255) || 0) + 1) : 0;
        c.ranges.push({ from: String(a), to: '255', kind: wheel ? 'slot' : c.attr === 'shutter' ? 'open' : 'other', name: '', color: '', o: {} });
        FX.editErr = null; redo('#' + id + '-' + (c.ranges.length - 1) + 'from');
      } }, svg('i-plus'), ' ', T('rng_add')));
  }
  function updateProf() {
    if (!FX.edit) return null;
    const c = profCheck(), form = R.ptProfList.querySelector('.pt-prof-form');
    if (!form) return c;
    setText(form.querySelector('.pt-prof-width'), T('prof_width', { n: c.w }));
    for (const s of form.querySelectorAll('[data-perr]')) {
      const msg = FX.editTried ? [...new Set(s.dataset.perr.split(' ').map((k) => c.bad[k]).filter(Boolean))].join(' ') : '';
      s.hidden = !msg; setText(s, msg);
    }
    for (const i of form.querySelectorAll('[data-err-k]')) i.setAttribute('aria-invalid', FX.editTried && c.bad[i.dataset.errK] ? 'true' : 'false');
    const msg = FX.editErr || ((c.why || Object.values(c.bad)[0]) && FX.editTried ? c.why || T('fix_first') : '');
    const err = form.querySelector('.pt-prof-err');
    err.hidden = !msg; setText(err, msg || '');
    form.querySelector('[type="submit"]').setAttribute('aria-disabled', String(FX.saving));
    return c;
  }
  // Save the project's own profiles: change(list) gets them as the server has them now, so that one added or changed
  // elsewhere while this page was being typed in stays. Returns the answer, with was: the profiles before.
  async function putProfiles(change) {
    const pid = O.pid;                                 // (another project may be opened while it reads or saves)
    for (let n = 0; ; n++) {
      const now = await req('GET', pidPath(pid, 'fixtures')), was = arr(now && now.custom).filter(isObj), list = change(was.map(clone));
      let r;
      try { r = await req('PUT', pidPath(pid, 'fixtures'), { custom: list, rev: now && now.rev }); }
      catch (ex) { if (ex.status === 409 && n < 4) continue; throw ex; }     // (someone saved in between: again, on theirs)
      if (isObj(r) && pid === O.pid) { FX.data = Object.assign({}, FX.data, r); if (Array.isArray(r.universes)) FX.unis = r.universes.filter(isObj); FX.ver++; }
      return Object.assign({}, r, { was, here: pid === O.pid });
    }
  }
  async function saveProfile() {
    if (FX.saving || !FX.edit) return;
    FX.editTried = true; FX.editErr = null;
    const c = updateProf();
    if (c.why || Object.keys(c.bad).length) {
      const form = R.ptProfList.querySelector('.pt-prof-form'), bad = form && form.querySelector('[aria-invalid="true"]');
      if (bad) { bad.focus(); bad.scrollIntoView({ block: 'nearest' }); } else profFocus('prof-err');
      return;
    }
    const e = FX.edit;
    const change = (own) => (e.id && own.some((p) => p.id === e.id) ? own.map((p) => (p.id === e.id ? c.body : p)) : own.concat([c.body]));
    FX.saving = true; updateProf();
    let done = null;                                                   // the saved profile's id (a new one gets its id from the server)
    try {
      const r = await putProfiles(change);
      done = e.id || (arr(r.custom).find((p) => !r.was.some((q) => q.id === p.id)) || {}).id || '';
      const n = Number(r && r.changed) || 0;
      host.toast(n === 0 ? T('prof_saved', { name: c.body.name }) : n === 1 ? T('prof_saved_1', { name: c.body.name }) : T('prof_saved_n', { name: c.body.name, n }));
      if (FX.edit === e) { FX.edit = null; FX.editTried = false; }
      if (n && r.here) refreshDevices();                               // the fixtures that use it changed
    } catch (ex) { FX.editErr = errText(ex.message); }
    finally {
      FX.saving = false; R.ptProfList.dataset.sig = '';
      if (fxShown()) { renderPatch(); updateProf(); profFocus(done == null ? 'prof-err' : 'edit-' + done, 'prof-add'); }
    }
  }
  async function deleteProfile(p) {
    const users = fxRows().filter((r) => r.profile === p.id).map((r) => r.name);
    if (users.length) { host.toast(T(users.length === 1 ? 'prof_used_1' : 'prof_used', { name: p.name, list: someOf(users, 6) }), true); return; }
    if (!(await host.ask({ title: T('prof_del_q', { name: p.name }), text: T('prof_del_t'), go: T('prof_del'), danger: true }))) return;
    const at = fxCustom().findIndex((x) => x.id === p.id);
    let ok = false;
    try {
      await putProfiles((own) => own.filter((x) => x.id !== p.id));
      ok = true;
      host.toast(T('prof_deleted', { name: p.name }));
      if (FX.edit && FX.edit.id === p.id) FX.edit = null;
    } catch (ex) { host.toast(errText(ex.message), true); }
    R.ptProfList.dataset.sig = '';
    if (!fxShown()) return;
    renderPatch();
    const own = fxCustom(), next = own[Math.min(at, own.length - 1)];    // (the profile that took its place, or the last one)
    profFocus(ok ? next && 'edit-' + next.id : 'del-' + p.id, 'prof-add');
  }

  // ---------------------------------------------------------------- Setup: the Art-Net / sACN controller form (add, or edit opts.device)
  // opts = { device?, office() -> bool, devices() -> the project's devices, limit() -> its universe limit or 0, submit(body) -> Promise (rejects with the server's message), cancel?() }. An
  // edit submits only what was changed. The element keeps what is typed; .isDirty(), .relabel() after a language switch, .refresh() after a project switch.
  let formN = 0;
  // USB DMX interfaces on the server's computer (GET /api/usbdmx: a listing, nothing is opened), for the form's port field
  const USB = { data: null, err: null, at: 0, busy: null };
  function usbList(force) {
    if (USB.busy) return USB.busy;
    if (!force && (USB.data || USB.err) && Date.now() - USB.at < 15000) return Promise.resolve();
    USB.busy = req('GET', '/api/usbdmx').then((d) => { USB.data = isObj(d) ? d : null; USB.err = null; },
      (e) => { USB.data = null; USB.err = e.message; })
      .finally(() => { USB.busy = null; USB.at = Date.now(); });
    return USB.busy;
  }
  const usbChoices = (kind) => (!USB.data ? [] : kind === 'enttec'                  // [[port, label]] for the port field's list
    ? arr(USB.data.com).filter(isObj).map((c) => [str(c.port), str(c.port) + (c.device ? ' (' + str(c.device) + ')' : '')])
    : arr(USB.data.ftdi).filter(isObj).map((d) => [str(d.serial), str(d.serial) + (d.description ? ' (' + str(d.description) + ')' : '')]));
  function usbStatus(kind) {                                           // one line under the port field: what is connected, or why nothing is listed
    if (USB.busy && !USB.data) return T('usb_loading');
    if (USB.err) return T('usb_err', { msg: USB.err });
    const d = USB.data;
    if (!d) return '';
    const err = kind === 'enttec' ? d.com_error : d.ftdi_error;
    const list = (kind === 'enttec' ? arr(d.com) : arr(d.ftdi)).filter(isObj).map((x) => {
      const name = str(kind === 'enttec' ? x.port : x.serial);
      return x.ours ? T('usb_ours', { name }) : x.in_use ? T('usb_in_use', { name }) : name;
    });
    const main = err ? errText(err) : list.length ? T('usb_found', { list: list.join(', ') }) : T(kind === 'enttec' ? 'usb_none_com' : 'usb_none_ftdi');
    return main + (d.fake ? ' ' + T('usb_fake') : '');
  }
  function usbPortErr(kind, port) {                                    // (usbdmx.clean_port)
    const s = str(port).trim(), com = /^COM([1-9][0-9]{0,2})$/i.exec(s);
    if (!s) return T('usb_port_needed');
    if (kind === 'enttec') return com && Number(com[1]) <= 256 ? '' : T('usb_com_bad');
    if (com) return T('usb_serial_com');
    return /^[A-Za-z0-9]{1,16}$/.test(s) ? '' : T('usb_serial_bad');
  }
  const usbPort = (kind, port) => (kind === 'enttec' ? str(port).trim().toUpperCase() : str(port).trim());
  function usbOnly(kind) {                                             // the port to suggest: the one interface of that kind no other program has, or ''
    const list = !USB.data ? [] : (kind === 'enttec' ? arr(USB.data.com) : arr(USB.data.ftdi)).filter((x) => isObj(x) && !(x.in_use && !x.ours));
    return list.length === 1 ? str(kind === 'enttec' ? list[0].port : list[0].serial) : '';
  }
  function netForm(opts) {
    const x = opts.device || {}, uid = 'net' + (++formN) + '-', add = !opts.device;
    // (a pixel controller only: DMX fixtures are added and changed in Outputs > Patch, phase 14a)
    const blank = () => ({ name: '', protocol: 'artnet', ip: '', universe: '0', channel: '1', pixel: 'GRB', footprint: '3', priority: '100', strips: '170',
      port: '', usbkind: 'opendmx' });                                 // (USB DMX: the interface, and its type)
    let f = add ? blank() : { name: str(x.name), protocol: ['sacn', 'usbdmx'].includes(x.protocol) ? x.protocol : 'artnet', ip: str(x.ip), universe: str(x.universe, 0), channel: str(x.channel, 1),
      port: str(x.port), usbkind: x.kind === 'enttec' ? 'enttec' : 'opendmx',
      pixel: PIXELS.includes(x.pixel) ? x.pixel : 'RGB', footprint: str(x.footprint, 3), priority: str(x.priority, 100), strips: arr(x.strips).join(', ') };
    let touched = {}, tried = false, busy = false, srv = null;          // srv: {k, msg}, the server's answer and the field it is about
    const form = el('form', { class: (add ? 'group ' : '') + 'net-form', novalidate: true });
    const ctl = (k) => form.querySelector('[data-k="' + k + '"]');
    function used(r) {                                                  // the project's universes with this device (one shared by two devices counts once)
      const all = new Set(), put = (proto, ip, a, b) => {
        if (proto !== 'sacn' && !str(ip).trim()) return;               // (Art-Net without an address sends nothing)
        for (let u = a; u <= b; u++) all.add(proto + '|' + str(ip).trim().toLowerCase() + '|' + u);
      };
      for (const d of arr(opts.devices && opts.devices())) if (isNet(d) && d.mac !== x.mac && Array.isArray(d.universes)) put(d.protocol, addrOf(d), d.universes[0], d.universes[1]);
      for (const u of unis()) for (const o of arr(u.outputs)) if (isObj(o) && o.protocol !== 'usbdmx') put(o.protocol, o.ip, o.universe, o.universe);   // (the fixtures' universes, once loaded)
      put(f.protocol, here(), r.first, r.last);
      return all.size;
    }
    const isUsb = () => f.protocol === 'usbdmx';
    function suggest() {                                               // a new device: the only interface of that kind connected
      if (!add || !isUsb() || f.port.trim() || touched.port) return;
      f.port = usbOnly(f.usbkind);
      const c = ctl('port'); if (c && f.port) c.value = f.port;
    }
    const here = () => (isUsb() ? usbPort(f.usbkind, f.port) : f.ip);  // the address the patch keys this device by
    function addrBody(body) {                                          // (an IP address, or a USB interface and its type in universe 0)
      if (!isUsb()) return Object.assign(body, { ip: f.ip.trim() || null });
      return Object.assign(body, { port: usbPort(f.usbkind, f.port) || null, kind: f.usbkind, universe: 0 });
    }
    function check() {
      const bad = {}, sacn = f.protocol === 'sacn', usb = isUsb(), max = uniMax(f.protocol);
      const int = (k, a, b) => { const n = /^\d+$/.test(f[k].trim()) ? Number(f[k]) : NaN; if (!(n >= a && n <= b)) bad[k] = T('int_range', { a, b }); return n; };
      if (!f.name.trim()) bad.name = T('name_needed');
      if (usb) { if (usbPortErr(f.usbkind, f.port)) bad.port = usbPortErr(f.usbkind, f.port); f.universe = '0'; }
      else if (addrErr(f.ip)) bad.ip = addrErr(f.ip);
      const u = int('universe', sacn ? 1 : 0, max), ch = int('channel', 1, 512), fp = int('footprint', f.pixel.length, 512);
      if (sacn) int('priority', 1, 200);
      const st = f.strips.split(/[\s,;+]+/).filter(Boolean).map((s) => (/^\d{1,5}$/.test(s) ? Number(s) : NaN));
      if (!st.length || st.some((n) => !(n >= 1 && n <= 4096))) bad.strips = T('strips_bad'); else if (st.length > 64) bad.strips = T('strips_many');
      let range = '', why = '';
      if (!bad.universe && !bad.channel && !bad.footprint && !bad.strips) {
        const r = universes(u, ch, fp, sum(st));
        if (!r) bad.channel = why = T('ch_room', { ch });
        else if (r.last > max && usb) bad.strips = why = T('usb_room');
        else if (r.last > max) bad.universe = why = T('uni_over', { max });
        else {
          range = T('range', { uni: usb ? T('p_usbdmx') : uniText([r.first, r.last], 'uni'), ch: r.end, strips: st.length === 1 ? T('strip_1') : T('strip_n', { n: st.length }), px: sum(st) === 1 ? T('px_1') : T('px_n', { n: fmt(sum(st)) }) });
          const most = opts.limit ? Number(opts.limit()) || 0 : 0;
          if (most) {
            const n = used(r);
            if (n > most) bad.strips = why = T('net_many', { n, max: most }); else if (!usb) range += ' ' + T('net_used', { n, max: most });   // (a USB interface: its own universe)
            if (n > most) range = '';
          }
        }
      }
      const body = addrBody({ name: f.name.trim(), strips: st, protocol: f.protocol, universe: u, channel: ch, pixel: f.pixel, footprint: fp });
      if (sacn) body.priority = Number(f.priority);
      return { bad, range: range || why, body };
    }
    function update() {
      const c = check();
      for (const e of form.querySelectorAll('[data-err]')) {
        const k = e.dataset.err, msg = (srv && srv.k === k ? srv.msg : '') || ((tried || touched[k]) && c.bad[k]) || '';
        e.hidden = !msg; setText(e, msg);
        ctl(k).setAttribute('aria-invalid', msg ? 'true' : 'false');
      }
      setText(form.querySelector('.net-range'), c.range || T('range_bad'));
      const general = form.querySelector('.net-err');
      general.hidden = !(srv && !srv.k); setText(general, srv && !srv.k ? srv.msg : '');
      const na = form.querySelector('.net-noaddr'), office = !!(opts.office && opts.office()), on = form.querySelector('.net-office');
      const sp = form.querySelector('.net-spare'), fp = Number(f.footprint);
      sp.hidden = !(fp > f.pixel.length && fp <= 512); setText(sp, T('net_spare', { n: f.pixel.length, fp }));
      if (isUsb()) { na.hidden = !(x.address_dropped && !f.port.trim()); na.classList.remove('is-warn'); setText(na, T('net_usb_dropped')); }
      else { na.hidden = !!f.ip.trim(); na.classList.toggle('is-warn', f.protocol === 'sacn'); setText(na, f.protocol === 'artnet' ? T('net_noaddr') : (x.address_dropped ? T('net_dropped') + ' ' : '') + T('net_multi')); }
      const us = form.querySelector('.net-usb-status');
      if (us) {
        setText(us, usbStatus(f.usbkind));
        const dl = form.querySelector('datalist'), ch = usbChoices(f.usbkind), sig = stable(ch);
        if (dl && dl.dataset.sig !== sig) { dl.dataset.sig = sig; dl.replaceChildren(...ch.map(([v, t]) => el('option', { value: v, label: t }))); }
      }
      on.hidden = !office; setText(on, T(add ? 'net_office_add' : 'net_office_edit'));
      if (add) setText(form.querySelector('.net-hint'), T(office ? 'net_hint_office' : 'net_hint'));
      form.querySelector('[type="submit"]').setAttribute('aria-disabled', String(busy));
      return c;
    }
    function fld(k, label, o) {
      o = o || {};
      const id = uid + k;
      return el('div', { class: 'field' }, el('label', { for: id, text: T(label) }),
        o.options ? el('select', { id, 'data-k': k, 'aria-describedby': id + '-e', onchange: (e) => { srv = null; o.change(e.target.value); build(k); } }, o.options.map(([v, t]) => el('option', { value: v, selected: v === f[k], text: t })))
          : el('input', { type: 'text', id, class: o.num || o.mono ? 'num-input' : null, 'data-k': k, value: f[k], maxlength: o.max || '60', autocomplete: 'off', spellcheck: 'false', inputmode: o.num ? 'numeric' : null, placeholder: o.ph, list: o.list, 'aria-describedby': id + '-e' + (o.desc ? ' ' + o.desc : ''),
            oninput: (e) => { srv = null; f[k] = e.target.value; update(); }, onblur: () => { if (f[k] !== '' || !add) { touched[k] = true; update(); } } }),
        el('span', { class: 'form-error out-err', id: id + '-e', 'data-err': k, hidden: true }));
    }
    function build(focus) {
      const sacn = f.protocol === 'sacn', usb = isUsb(), two = (...k) => el('div', { class: 'field-row' }, k);
      if (usb) usbList().then(() => { if (form.isConnected) { suggest(); update(); } });
      if (FX.pid !== openId() && !FX.busy) loadFx().then(() => { if (form.isConnected) update(); });   // (the fixtures' universes count too)
      const pixelFields = [
        two(fld('pixel', 'net_pixel', { options: PIXELS.map((p) => [p, p[0] === 'D' ? T('dim_first', { p }) : p]), change: (v) => {
          const fp = Number(f.footprint);                               // follows the order's length unless a larger one was typed
          if (fp === f.pixel.length || !(fp >= v.length)) f.footprint = String(v.length);
          f.pixel = v;
        } }), fld('footprint', 'net_fp', { num: true })),
        el('p', { class: 'hint net-spare' })];
      form.replaceChildren(...[
        add ? el('h4', { class: 'mini-title', text: T('net_title') }) : null, add ? el('p', { class: 'hint net-hint' }) : null,
        add ? el('p', { class: 'hint net-several' }, T('net_fx_where') + ' ', el('a', { href: '#outputs/patch', text: T('net_fx_go'), onclick: () => { FX.focusAdd = true; } }), '.') : null,
        fld('name', 'name', { ph: T('net_name_ph') }),
        two(fld('protocol', 'net_proto', { options: [['artnet', T('p_artnet')], ['sacn', T('p_sacn')], ['usbdmx', T('p_usbdmx')]], change: (v) => {
          const was = f.protocol;
          f.protocol = v;                                               // the first universe is 0 in Art-Net and 1 in sACN; USB DMX has universe 0 only
          if (v === 'sacn' && f.universe.trim() === '0') f.universe = '1'; else if (v === 'artnet' && add && f.universe.trim() === '1') f.universe = '0';
          else if (v === 'artnet' && was === 'usbdmx') f.universe = str(add ? 0 : x.protocol === 'usbdmx' ? 0 : x.universe, 0);
          if (v === 'usbdmx') f.universe = '0';
        } }), usb ? fld('usbkind', 'net_usbkind', { options: [['opendmx', T('k_opendmx')], ['enttec', T('k_enttec')]], change: (v) => { f.usbkind = v; if (usbPortErr(v, f.port)) { f.port = ''; touched.port = false; } suggest(); } })
          : fld('ip', sacn ? 'net_addr_sacn' : 'net_addr_artnet', { ph: '192.168.1.60', max: '253' })),
        usb ? fld('port', f.usbkind === 'enttec' ? 'net_port_com' : 'net_port_ftdi', { ph: f.usbkind === 'enttec' ? 'COM3' : 'A10KX5ZN', max: '16', list: uid + 'dl', desc: uid + 'us' }) : null,
        usb ? el('datalist', { id: uid + 'dl' }) : null,
        usb ? el('p', { class: 'hint net-usb' }, el('span', { class: 'net-usb-status', id: uid + 'us', 'aria-live': 'polite' }), ' ',
          el('button', { type: 'button', class: 'link-btn', text: T('usb_again'), onclick: () => { usbList(true).then(() => { if (form.isConnected) update(); }); update(); } }), ' · ',
          el('a', { href: '#docs/outputs/usb-dmx', text: T('usb_docs') })) : null,
        el('p', { class: 'hint net-noaddr' }),
        usb ? el('p', { class: 'hint', text: T('usb_uni') }) : null,
        usb ? fld('channel', 'net_ch', { num: true }) : two(fld('universe', 'net_uni', { num: true }), fld('channel', 'net_ch', { num: true })),
        ...pixelFields,
        sacn ? two(fld('priority', 'net_prio', { num: true })) : null,
        fld('strips', 'net_strips', { max: '400', desc: uid + 'sh', mono: true }), el('p', { class: 'hint', id: uid + 'sh', text: T('net_strips_hint') }),
        el('p', { class: 'net-range', 'aria-live': 'polite' }), el('p', { class: 'hint net-office', id: uid + 'of' }), el('p', { class: 'form-error net-err', role: 'alert', hidden: true }),
        el('div', { class: 'dev-form-acts' }, el('button', { type: 'submit', 'aria-describedby': uid + 'of', class: 'btn btn-primary' + (add ? '' : ' btn-small') }, add ? [svg('i-plus'), ' '] : null, T(add ? 'net_add' : 'net_save')),
          add ? null : el('button', { type: 'button', class: 'btn btn-small btn-ghost', text: T('cancel'), onclick: () => opts.cancel() }))].filter(Boolean));
      update();
      if (focus) ctl(focus).focus();
    }
    form.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !add) { e.preventDefault(); e.stopPropagation(); opts.cancel(); } });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;
      tried = true; srv = null;
      const c = update(), first = Object.keys(c.bad)[0];
      if (first) { ctl(first).focus(); return; }
      let body = c.body;
      if (!add) {                                                      // only what was changed: the rest may have been changed elsewhere meanwhile
        body = {};
        for (const k of Object.keys(c.body)) if (stable(c.body[k]) !== stable(base[k])) body[k] = c.body[k];
        if (isUsb()) { if (x.address_dropped || body.protocol || body.kind) { body.port = c.body.port; body.kind = c.body.kind; } }
        else if (x.address_dropped || body.protocol) body.ip = c.body.ip;
        if (!Object.keys(body).length) { opts.cancel(); return; }
      }
      busy = true; update();
      try {
        await opts.submit(body);
        busy = false;
        host.toast(T(add ? 'added_net' : 'saved_net', { name: c.body.name }));
        if (add) { f = blank(); touched = {}; tried = false; build('name'); }
        loadFx(true).then(() => { if (form.isConnected) update(); });   // (the patch, with this one)
      } catch (ex) {
        const m = str(ex && ex.message, '?');
        const k = [['priority', /priorit/i], ['footprint', /footprint|channels per pixel/i], ['port', /USB interface|COM port|FTDI|serial number/i],
          ['usbkind', /\bkind\b/i], ['universe', /universe/i], ['ip', /address|host|resolve/i], ['channel', /channel/i],
          ['strips', /strip|led|pixels/i], ['name', /\bname\b/i]].find((p) => p[1].test(m.replace(/^Device “.*?”: /, '')));   // (not the words in its name)
        srv = { k: k && ctl(k[0]) ? k[0] : null, msg: m };
        busy = false; update();
        if (srv.k) ctl(srv.k).focus();
      }
    });
    const base = check().body;
    form.isDirty = () => !add && stable(check().body) !== stable(base);
    form.relabel = () => build();
    form.refresh = () => { update(); };
    build();
    return form;
  }

  // ---------------------------------------------------------------- the host's hooks
  let lastOn = null;
  const mq = window.matchMedia('(max-width: 899px)');
  if (window.Tips) window.Tips.add('outputs', STR);      // (hover help)
  window.Outputs = {
    init(h) {
      host = h;
      if (!$('view-outputs')) return;
      const phone = () => mq.matches && !monPop && !document.body.classList.contains('is-mon');   // (a monitor's own window may be narrow)
      const fit = () => { if (O.phone === phone()) return; O.phone = phone(); if (O.visible) { render(); pollMidi(); pollSent(); } };
      O.pid = openId(); O.phone = phone(); O.fit = fit;
      build(); render();
      mq.addEventListener('change', fit);
      document.addEventListener('visibilitychange', () => { if (!document.hidden && O.visible) { pollMidi(); pollSent(); recheck(); pollMon(); } });
      window.addEventListener('focus', recheck);
    },
    onState() {
      if (!R.view) return;
      openChanged();
      const S = host.state(), lc = S && S.last_change ? S.last_change.at : null;
      if (lc !== lastChange) { const was = lastChange; lastChange = lc; if (was !== null && devViews()) refreshDevices(); }
      const on = [onLights(), host.nameOf(onLights()), host.remote()].join('|');
      if (on !== lastOn) { lastOn = on; if (O.visible) render(); }
    },
    onLive(m) { if (R.view) { try { onLive(m); if (O.visible && O.sub === 'patch' && FX.data && R.ptTbody) paintDark(); } catch (e) { console.error(e); } } },
    openChanged() { if (R.view) openChanged(); },
    setVisible(v, sub) {
      if (!R.view) return;
      const was = O.visible;
      O.visible = !!v;
      clearTimeout(O.midiTimer); clearTimeout(O.sent.timer);
      if (!v || sub !== 'sent') O.sent.paused = false;                 // a pause ends when the section is left
      if (O.visible) {
        O.sub = SUBS.includes(sub) ? sub : 'pixels';
        openChanged();
        if (!was) load();                                              // groups and devices may have changed in Setup
        render(); pollMidi(); pollSent(); pollMon();
      }
      if (was !== O.visible) { clearInterval(O.tick); O.tick = O.visible ? setInterval(paintLive, 1000) : 0; }
    },
    setLang() { if (R.view) { validate(); if (O.saveErr) O.saveErr = null; render(); } },
    wantAdd: () => { FX.focusAdd = !O.phone; },                       // (Setup's guide, before it opens the Patch)
    // how: "value" puts the keyboard on its pan, "row" on its row, "look" nowhere: it is only shown (the assistant's Follow, while somebody types)
    wantFixture: (mac, how) => { FX.filter = ''; if (R.ptFilter) R.ptFilter.value = ''; FX.focusMac = mac; FX.focusHow = how || 'value'; FX.focusBy = performance.now() + 5000; },   // (Mapping: this fixture's held values)
    isDirty: () => O.dirty, dirtyNames: () => (O.dirty ? [T('dirty_outputs')] : []), save, saveError: () => O.saveErr, discard, visible: () => O.visible,
    supported: () => O.known, probe, netForm, supplyNote,
    errText,                                                          // (projects.js: the import's notes in the page's language)
    askForm: (name) => host.ask({ title: T('ask_form', { name }), text: T('ask_form_text'), go: T('discard_go'), danger: true }),
    // Setup > Groups, before a group is deleted: what in Outputs uses it, as a sentence ('' when nothing does)
    async groupUses(gid) {
      if (!(await probe())) return '';
      let list = [];
      try { const r = await req('GET', pidPath(openId(), 'groups/uses')); list = arr(isObj(r && r.uses) ? r.uses[gid] : null).filter(isObj); } catch (e) { return ''; }
      if (!list.length) return '';
      return [T('uses', { list: andList(list.map((u) => T(u.kind === 'power' ? 'use_power' : 'use_budget', { name: str(u.name) }))) }),
        list.some((u) => u.kind !== 'power') ? T('uses_budget') : '', list.some((u) => u.kind === 'power') ? T('uses_power') : ''].filter(Boolean).join(' ');
    },
    // a network device in Setup's list
    netText: (x) => {
      const fx = isObj(x.fixture) ? x.fixture : null, ch = Number(x.channel) || 1;
      if (fx && !fxProfile(fx.profile) && FX.pid !== openId() && !FX.busy) loadFx();     // (a project's own profile: its name once loaded)
      const pn = fx ? (fxProfile(fx.profile) ? profName(fx.profile) : str(fx.profile)) : '';
      const usb = x.protocol === 'usbdmx';                             // (USB DMX: the interface, its type, and no universe number)
      return { kind: usb ? T('p_usbdmx') + ' · ' + T(x.kind === 'enttec' ? 'k_enttec_s' : 'k_opendmx_s') : T(x.protocol === 'sacn' ? 'p_sacn' : 'p_artnet'),
        addr: addrOf(x) || (needsAddr(x) || usb ? '' : T('multicast')),
        uni: [usb ? '' : uniText(x.universes, 'net_meta'), !Array.isArray(x.universes) ? '' : fx ? T('net_fx_meta', { profile: pn, n: ch }) : T('net_ch_meta', { n: ch })].filter(Boolean).join(', '),
        needs: needsAddr(x) ? T(usb ? 'set_port' : 'set_address') : '', edit: T('edit') };
    },
  };
})();
