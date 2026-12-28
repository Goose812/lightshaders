# Inputs: controls, MIDI, OSC and DMX, hands, the sensor, `.ledshader`

Everything that drives the lights besides the effect itself: **controls** (MIDI faders, knobs and pads, or
the on-screen controller), **people** (a sensor), and the **music**. Effects use controls through the
node graph (`docs/node-graph.md`: the Control and MIDI In nodes), and a control can also do simple things
directly. Effects are shared between projects as one **`.ledshader`** file.

The Inputs tab edits the **open** project's controls and sensor pose. Live values and actions belong to the
**project on the lights** (`docs/projects.md`).

## Controls

A project has a list of named controls in `controls.json`. The format and its
limits are in `docs/projects.md` ("Controls").

- **A graph uses a control by its id**, and a venue maps its own gear to the names. So an effect works
  with any controller: the effect says "Dim", the venue says which fader is Dim.
- **Kinds:** a `fader` (a fader or knob, 0..1) or a `button` (a pad or key: pressed or not).
- **Binding** (`bind`): a MIDI message (`{"source": "midi", "device", "channel", "type": "cc" | "note",
  "number"}`; `device` and `channel` may be null for any), or the on-screen controller (`{"source":
  "screen", "type": "fader" | "pad", "number": 0..7}`).
  - How messages turn into values: a fader bound to a cc follows value / 127; a fader bound to a note
    follows its velocity / 127 while held, 0 after the note-off. A button bound to a note is down
    between note-on and note-off; bound to a cc it is down at 64 and up. On screen, a fader bound to a
    pad goes 0 / 1, a button bound to a fader is down past half-way.
- **Learn:** `POST /api/controls/learn {"project", "control"}`. The next message from any MIDI device
  that is turned on (a cc, or a note-on: a pad's release doesn't count), or the next on-screen fader move
  or pad press, binds that control: device, channel, cc/note and number. The project's `controls.json` is
  saved at once, and the message that bound it already drives it, but **the press that completes a Learn
  doesn't fire actions**, for that one press only (learning a Calm pad doesn't toggle Calm; the next
  press does). `live.controls.learned` reports it once it is saved; if the
  save failed, the binding is undone and `learned` carries `"error"`. Learn ends after 30 s, a new Learn
  replaces the old one, and `DELETE /api/controls/learn` cancels it. "Unbind" is a save with
  `"bind": null`.
- **Values are calm** while the project's Calm is on (`docs/projects.md` "Calm"); with Calm off they arrive
  unsmoothed: `value` is `raw`, `pressed` is 1 while held (a hit released within one frame still shows for that
  frame) and a brightness fader moves the lights at once. The MIDI In node's values follow the same rule.
  With Calm on:
  - `value` follows a fader with an ease (time constant 0.04 s) that never moves more than full travel in
    0.15 s: 10–90 % of a full jump takes about 0.13 s, so a jerky fader never makes the lights jump.
  - `pressed` eases 0..1 (smoothstep) over 0.2 s in and out: a button never makes a hard flash.
  - **A press is latched:** a 30 ms tap, or a note-on and note-off in the same packet, still eases
    `pressed` all the way to 1 and then out (0.4 s in all), and a note's velocity is reached before its
    note-off takes the value down (the same for MIDI In nodes). A short pad hit is a soft but full pulse.
  - `raw` is the unsmoothed 0..1, for people who want their own Smooth.
  - Before any input a control gives its `default` (0 unless set), settled: no ramp when a project goes
    on the lights.
- **Actions** (optional, `action`):
  - `{"do": "brightness"}` (a fader): the brightness follows the fader, at most 150 % a second. The
    steps are quiet; once the move has settled for 0.6 s, the level is saved once (`state.json`, as
    with the brightness slider) and the activity line says who.
  - `{"do": "play", "fx": "<effect id>"}` (a button): each press plays that effect of the project's
    library (`play_fx`, as the Library's Play does).
  - `{"do": "calm"}` (a button): each press toggles the Calm of the project on the lights (inside one of its
    time windows: until the window ends; during a show whose cue set Calm: takes it back from the cue).
  - `{"do": "flash", "color": "#rrggbb", "level": 0..1}` (a button): while held, every light shows that colour at
    that level, with no fade; released, the lights show the mode again at once. Only with Calm off: it is
    refused when saved unless the project's Calm can be off, and does nothing while Calm is on (also when Calm
    turns on while it is held). Brightness and Night apply on top.
  - `{"do": "show_go"}`, `{"do": "show_back"}`, `{"do": "show_stop"}` (buttons): GO, Back and Stop show for
    the Timeline's show on the lights (`docs/timeline.md`). Only while a show of the project on the lights
    plays; otherwise a press does nothing. Stop fades out over 2 s. A GO or Back within 0.5 s of the last one
    is ignored (a bouncy pad never skips a cue).
  - `{"do": "tap"}`, `{"do": "tap_half"}`, `{"do": "tap_double"}`, `{"do": "tap_listen"}` (buttons): the tapped tempo ("Tap tempo"
    below). A tap counts from when its message arrived, not from the frame that reads it. Night doesn't hold them back: a tempo
    lights nothing. Half or double without a tempo, or out of range, makes the pad blink.
  - **Cue lists** (`docs/programmer.md`): a project has pages of 8 places, each with a cue list or a look. These act on place
    `slot` (1..8) **of the page that is on now**; an empty place does nothing.
    - `{"do": "slot_level", "slot": n}` (a fader): how much of it shows. While it plays, a fader that stands somewhere else than
      its level **waits**: after a change of page, or when somebody else moved the level, it does nothing until it reaches that
      level. `live.controls.waiting` has the level, and the list in Inputs says "Move to 90 % to take over", as does Live.
    - `{"do": "slot_go", "slot": n}`, `slot_back`, `slot_stop` (buttons): the next cue, the one before, and fade out.
      `slot_flash`: all of it while the button is held.
    - `{"do": "page_next"}`, `{"do": "page_prev"}`, `{"do": "page_to", "page": 1..16}` (buttons): change page. That changes
      what the faders and pads work, never the lights.
    - A pad with one of the `slot_` actions is bright while its place plays, faint when there is something to start and dark when it
      is empty. A motor fader goes to its list's level.
  - Actions work only for the project on the lights (only its controls are on the bus) and never while
    Night is dimming (inside the night window, or still fading back up). "Light up for an hour" lets
    them run at once (no waiting for the fade). A press or brightness move that Night stopped is
    reported for 5 s as `live.controls.blocked` `{control, reason: "night", at}`. A brightness move cut
    short (Night begins, another project goes on the lights, another brightness fader is moved) saves
    the level the lights reached. Two brightness faders: the last one moved wins.
  - The activity line names "MIDI" or "on-screen controller" as who changed it. Actions run on a worker
    thread, never in the render loop.
- **Latency:** the engine reads the bus once per frame (40 fps), so a message reaches the LEDs within one
  frame plus the smoothing. The site gets the values over the WebSocket's `live` message, 10 times a
  second.

### The control bus (`controls.py`)

Three sources feed one bus, which the engine ticks once per frame (`Bus.tick(dt)`, before the show
renders):

- **MIDI devices on this computer** (below).
- **The on-screen controller:** 8 faders and 8 pads (`POST /api/controls/screen`), usable with a mouse,
  the keyboard or a phone. It is also how everything is tested without hardware.
- **The fake backend** (tests and the sandbox).

Each tick drains the queues, binds a learning control, eases every value, runs actions and returns the
snapshot node graphs read (`graph.CONTROLS`, see `docs/node-graph.md`). It never raises into the render
loop. Saving a project's controls (or a Learn) reloads them into the bus without restarting the show:
values are read live. A control that was already there keeps its value.

## MIDI devices

- **Windows' own MIDI API** (`winmm.dll` through `ctypes`, no extra Python package: never `pip install`
  on the lights' PC). `midiInGetNumDevs` / `midiInGetDevCapsW` list the inputs; `midiInOpen` with
  `CALLBACK_FUNCTION` and `midiInStart` open one; `midiInStop` / `midiInReset` / `midiInClose` close it.
  The callback only appends the message to a thread-safe queue (and is kept referenced); the engine
  parses it on its next frame.
- **Nothing is opened until it is turned on** in Inputs (`PUT /api/midi {"enabled": [names]}`). That
  choice is per computer, in `midi.json` (root): `{"enabled": ["nanoKONTROL2"]}`, deleted when nothing
  is on. Devices are listed only when Inputs asks (`GET /api/midi`) or while a device is turned on.
- **Hot-plug:** while a device is turned on, the devices are listed again every 0.5 s; for 30 s after
  Inputs asked, every 2 s; otherwise never. A device that
  disappears is closed and shown offline; when it is back (by name) it is opened again by itself. A
  replug between two scans is caught by any of: Windows' close message (`MIM_CLOSE`, only flagged in the
  callback), a `midiInGetID` check, a different number, maker or model (`wMid`/`wPid`) under its name,
  or a scan that found fewer devices since it was opened (then every open device is opened again,
  which costs nothing noticeable). No documented driver query reliably fails on a dead handle, so none
  is used. **A replug within about a second may still go unnoticed** (some winmm versions answer
  `midiInGetID` without asking the driver, and the close message isn't promised on surprise removal):
  if a device doesn't come back by itself, turn it off and on in Inputs.
- **Let go when it goes:** when a device closes (unplugged, turned off), the notes and buttons it held
  down are released (no stuck pad); a knob keeps its value.
- **Two devices with the same name:** the second is "Name (2)". The suffixes follow plug order
  (Windows' order), so a binding learned on "Name (2)" moves when the first unit is unplugged: the
  second then becomes "Name" (and is opened again under that name). Bind by channel and number (device
  "any"), or give the devices different names, when the two must stay apart.
- **Robust:** a device that can't be opened (another program has it) is logged once and shown offline
  with the reason; the server never crashes over MIDI.
- **Parsing:** only control changes and notes are used; a note-on with velocity 0 is a note-off. Program
  changes, pitch bend, aftertouch, sysex, clock and other realtime bytes are skipped; garbage, stray data
  bytes and truncated messages are dropped; running status is understood. At most 1024 bytes per message,
  4096 waiting messages (a flood drops the oldest), 512 parsed messages handled per frame (the rest wait
  for the next frame) and 1024 remembered (channel, type, number) values for MIDI In nodes.
- **Coalescing:** within one frame, a knob's run of values keeps only its last, except where it crosses
  on/off (a cc button's press and release both stay). Notes and note-offs are all kept, in order. Each
  message is matched only against the controls bound to its (source, type, number).
- **Other systems** answer `{"supported": false}` (an optional `mido` backend is in the backlog).

### MIDI outputs

Pad lights and motor faders that follow the controls, and a message at each cue (what is sent:
`docs/outputs.md`).
- **Turned on one by one**, like the inputs: `PUT /api/midi {"outputs": {"nanoPAD2": true}}`. `midi.json` then
  also has `"outputs": ["nanoPAD2"]`. An output that is off is never opened.
- **Windows' own API** here too (`midiOutOpen`, `midiOutShortMsg`), on a thread of its own, so a slow driver can't
  hold up a frame. Outputs are listed and reopened by name as the inputs are. A driver that hangs for 2 s gives the
  status `error`; the inputs, the status and the end of Lightshaders don't wait for it.
- **Feedback** goes to the output with the same name as the input a control is bound to, or, for an input Windows
  names "MIDIIN2 (X)", to "MIDIOUT2 (X)" (a profile can name another output). A control bound to any device answers
  the one it last heard. On a controller with a profile, a button sends its pad colours (below).
- **Sysex** (a profile's mode message, a Launchpad's RGB lights) goes through `midiOutLongMsg`: the header is
  prepared, sent, waited for (at most 0.5 s) and unprepared; one the driver still holds keeps its buffer until it can
  be unprepared (at the next sysex or when the port closes). At most 512 bytes, `F0` ... `F7`.
  - **A driver that doesn't finish a sysex** within 0.5 s: that output gets no more sysex for 30 s (`SYSEX_RETRY`;
    its short messages and the other outputs still go out), its status is `error` with that reason, and after 30 s the
    mode message and the lights are sent again. At most 32 buffers per output stay with the driver (`MAX_HELD`); past
    that no sysex is sent to it. Closing an output that still has one calls `midiOutReset` (which hands the buffers
    back), unprepares them and closes; a close Windows refuses is logged.
  - **Batched:** lights that share a sysex header (the Launchpads' `F0 00 20 29 02 0D|0C 03`) go out as one message
    with up to 81 colourspecs (`03 <led> r g b` each), so a full redraw is one message, not 81.

### Controller profiles (`midi_profiles.py`, `midi_profiles/`)

A profile describes one controller model: every physical control with its place on a drawing, its MIDI type,
channel and number, and its light. Inputs > Controls draws each device that is turned on and matches one, labels
every control with the named control bound to it, and lights a control up while it moves. A device without a
profile gets a list of the messages it has sent instead. Both bind the same way: select a control or message, pick a
control (or a new one named after it), Save controls.

**Set up this controller** (on a device with a profile) fills in the cue-list actions: up to eight faders get `slot_level` 1 to 8,
the row of eight pads nearest above them (the top row without faders; a row of eight buttons when there are no such pads) gets `slot_go`
1 to 8, and two buttons (◀ and ▶ where it has them) get `page_prev` and `page_next`. It first lists what it would do.
Controls you already have come first, and one with an action of its own is left alone unless you tick it. It only
changes the draft: nothing is saved until Save controls. A profile without known numbers has nothing to fill in.

- **Models:** Akai APC mini (mk1), APC mini mk2, APC40 mkII, APC Key 25 mk2, LPD8 mk2, MPD218, MPD226, MPK mini mk3; Novation
  Launchpad Mini mk3, Launchpad X; Korg nanoKONTROL2, nanoPAD2. One JSON file each (`"format":
  "roomlights.midi-profile"`), the shared Akai 128-colour palette in `palettes.json`.
- **Sources:** each profile names the documents its numbers come from (title, URL, pages). A profile or a control
  that isn't confirmed by them has `"verified": false`; Inputs marks the profile "Unconfirmed" and says why in its
  note, and a selected control says so too. Not confirmed now:
  - every Windows port name (Windows names a USB device's second port "MIDIIN2 (...)"; no maker's document does);
  - the APC mini mk1 (no Akai document: third-party sources), the MPD218 and MPD226 (Akai's preset documentation is
    gone: the pads are taken as the General MIDI notes 36-51 on channel 10; knobs, faders and switches have no
    number), the LPD8 mk2 (Akai's documents give no factory numbers, since every number is set in its editor and
    stored in a program: none is drawn, and every control is bound from "Other messages"; the drawing's arrangement
    is not from a document), the MPK mini mk3 (quickstart guide only), the Korg nanoKONTROL2 and nanoPAD2 (the documents give no
    factory numbers; the nanoKONTROL2's LEDs light only with LED Mode External, a device setting Lightshaders never
    writes);
  - single controls in confirmed profiles: the APC40 mkII clip grid's row order and scene order, the APC Key 25 mk2's
    lowest key and its Play and Record lights, the Launchpads' top-row labels.
- **Factory presets:** the MPD and MPK profiles describe the factory preset; a user program moves the numbers. The
  LPD8 mk2 profile has no numbers: the program stored on the device decides them. A control without a known number
  is drawn dashed; its message shows under "Other messages", where it can be bound.
- **Matching** is by the Windows name, case-insensitive, with each port's patterns (`ports[].match`). A second
  identical controller matches too: Windows' prefix "2- APC mini mk2" and the site's suffix "APC mini mk2 (2)" (one or
  two digits, also inside "MIDIIN2 (...)") are left out when matching; the output keeps its own name, and the picture
  is per instance (`/api/midi` `devices[].profile.instance`: "2", or "" for the first). A device with
  several ports (APC Key 25 mk2: keys on the first, the rest on "MIDIIN2 (...)"; Launchpads: DAW and MIDI) is one
  picture; controls on a port that is off are drawn faint, with a note naming the device to turn on.
- **Lights** (only steady values; the loader refuses a profile with a blink or pulse value or channel):
  - `rgb`: the velocity picks a palette colour, on the light's channel (APC mini mk2 and APC Key 25 mk2: channel 7,
    100 % brightness; APC40 mkII: channel 1);
  - `palette`: a few fixed colours (APC mini mk1 pads: green, red, yellow); a colour that isn't dark takes the
    nearest of them;
  - `single`: one colour, on or off (dark below 24 of 255 is off);
  - `rgb-sysex`: the exact colour by the documented RGB lighting sysex, 0-127 per colour (the Launchpads: their
    palette exists only as an image in the documents);
  - none: the control has no light Lightshaders can set (MPD, MPK pads), and a button bound to it sends nothing.
    The LPD8 mk2's RGB pads are in this group too: their on and off colours are part of each program, set in Akai's
    editor, and Akai documents no MIDI message that sets them from the computer.
- **Pad colours:** a button can have `"color": {"on": "#rrggbb", "off": "#rrggbb"}` (`docs/projects.md`). Feedback
  sends the profile's nearest steady colour (redmean distance) for "on" while the button is pressed or its action is
  on, else for "off"; without colours lime and dark. Without a profile, or for a message the profile doesn't list,
  feedback is as before (127 / 0). A fader bound to a control that has a light shows "on" from half way up and "off"
  below, never its raw value as a velocity. A fader on any other message sends its value as before (the APC40 mkII's
  knob rings), except a message that would make one of the profile's lights blink (a blink channel, or a blink value
  on the light's channel): `Library.blocked()` drops it, and `light()` returns nothing for one too.
  The answers of `light()` and `blocked()` are remembered (palettes are parsed to RGB once), and `Bus._feedback` holds
  the bus lock only to copy the bindings: with 64 bound pads it takes about 0.2 ms, and the render thread's `tick` is
  not held up.
- **Pad names:** the maker's printed label where the maker prints one (MPD "Pad 1" to "Pad 16", LPD8, MPK), else the
  note number unchanged ("Pad 56" is note 56, "Clip 32" is note 32). A label uses only `{i}`, `{number}` and `{ch}`.
- **Modes:** a profile's `init` (at most 4 sysex messages) goes out with the first step after its output opens, and
  only while the project's MIDI feedback is on: Launchpad Mini mk3 and Launchpad X switch to Programmer mode
  (`F0 00 20 29 02 0D|0C 0E 01 F7`), the APC40 mkII to Alternate Ableton Live mode (`F0 47 7F 29 60 00 04 42 00 00 00
  F7`), in which every light is set by the computer. A profile with `init` must have `exit` (at most 4 sysex
  messages), which undoes it: the Launchpads back to Live mode (`... 0E 00 F7`), the APC40 mkII to Generic mode
  (`... 04 40 00 00 00 F7`). It goes out after the lit pads are turned off, when feedback is turned off, the output is
  turned off, the project changes to one without feedback, or Lightshaders shuts down. An output that is unplugged
  gets nothing. Nothing is written to a device's memory.
- **Highlight latency:** the live feed carries what moved (`Midi.seen_list`, which reads each device's newest keys
  only, at most 48: under 1 ms at the caps of 32 devices x 256 keys), 10 times a second, so a highlight follows a message by
  about 50 ms on average and at most about 100 ms plus the network. It stays 1 s after the last message (a held note
  while held) and fades out in 0.6 s.
- A broken profile file is left out (the server log says why); the others load. At most 400 controls per profile.

### The fake backend (tests and the sandbox)

With `ROOMLIGHTS_FAKE_MIDI=1` (the sandbox sets it) the backend is fake: three virtual devices, "Fake
Faders", "Fake Pads" and "APC mini mk2" (named like the controller, so its picture and pad colours can be tried),
inputs and outputs, which can be unplugged, plugged back in and made to send bytes:

```json
POST /api/midi/fake  {"op": "unplug", "device": "Fake Faders"}
POST /api/midi/fake  {"op": "plug", "device": "Fake Faders"}
POST /api/midi/fake  {"op": "send", "device": "Fake Faders", "bytes": [176, 7, 100]}
```

With `"out": true`, `plug` and `unplug` act on the output of that name. The outputs record what they get (sysex
too); in the sandbox `GET /api/outputs/sent?kind=midi` shows it.

`send` answers `"delivered": false` when the device isn't plugged in or turned on (a real device that
isn't open isn't heard either), or until the next scan after a quick unplug and plug. At most 64 bytes
per `send` and 8 fake devices; without the fake backend the endpoint is a 404.

## Sound

What the room's microphone hears drives the sound nodes with `listen: "mic"` and effects with `audio: true`.
- **Nobody listens until a microphone is chosen** in Inputs › Music. The choice belongs to the computer (`sound.json` in the
  data folder), not to a project, and is kept when Lightshaders starts again.
- A chosen microphone that is unplugged is opened again when it is back (tried every 5 s); until then `error` says so.
- The sound becomes levels and a tempo at once: nothing is recorded, saved or sent.
- `GET /api/sound` -> `{choose, mic, mics, error}`: `choose` whether one can be chosen here, `mic` the chosen name or null, `mics`
  the names there are, `error` null or `{en, sv}`. `POST /api/sound` with `{mic: name or null, by?}` -> the same; 400 with
  `{detail: {en, sv}}` when it can't be. Local only.

## People (the Kinect)

Other sensors use the same endpoints with their own `source` name: see `API.md`, "Connect a sensor".

`people.SensorPose` reads the sensors file of the **project on the lights**: `projects/<id>/sensors.json`. The pose is
`{"kinect": {"x", "y", "look_at": [x, y] or "yaw" (degrees, 0 = +x, 90 = +y), "mirror"}}` in layout metres.
Inputs shows the sensor's status (its last report, how many people, the sender's info), its pose on the
floor plan with the people as dots, and a form for the pose, saved explicitly with
`PUT /api/projects/{id}/sensors`. Nothing else ever writes that file. The sender script for
the PC with the Kinect is `GET /kinect_sender.py` (this server's address filled in), linked from Inputs → People.
On the floor plan the camera and the point it looks at can also be dragged; the pose is saved with Save.

**The Shelly** (Shelly Presence Gen4, mmWave) is read by the server itself (`shelly.py`) when the project on the
lights has its address: `"shelly": {"host": "<private address or name.local>", "x", "y", "yaw" or "look_at", "mirror", "tilt"}`
in the same file (the saved `host` is kept when a pose is saved without it). It reports once a second, which can't be
raised; a person glides between two reports. A new one counts after two reports, and one that goes missing stays for
4 s. It pauses while another sensor reports. `tilt` (degrees) corrects a wrong tilt setting in the Shelly itself (see
`shelly.py`).

## Music

Inputs shows the microphone's level, BPM and source, read-only: the WebSocket's `live` message already has
`level`, `bpm` and `beat`.

## Tap tempo

For rooms without a microphone or timecode, or where the microphone gets the beat wrong: somebody taps along (`tap.py`; Live's
**Tap tempo** in `web/tap.js`, or a control with a `tap` action). It lasts until "Listen again", another project on the lights or
a restart, and isn't saved.

- **The tempo** is a least-squares line through all taps, beat number against time, 40 to 240 bpm. There is one from the 2nd tap, and
  every tap makes it more exact. The first tap is the first beat of a bar. Beats without a tap are counted: a pause of N beats is N.
- **How exact:** with taps that scatter 20 ms (one standard deviation, a fair amateur) 8 taps are within 1 % in 99 of 100 tries at
  60 bpm, 9 of 10 at 120 and 7 of 10 at 174: the taps don't hold more than that. A 9th tap a minute later is within 0.1 % **if**
  the beats between were counted right, and after 8 taps that is sure only for a while: 98 of 100 at 60 bpm, but 5 of 10 at 120
  and 2 of 10 at 174. `again` in `GET /api/tap` is how long the count is sure, in seconds from the last tap (11 s at 120 bpm), and the page shows it.
  With one tap within that time and then one after a minute it is 95 of 100 at 120 bpm. After eight taps in a row on the far side of such a pause its
  count isn't used any more: the tempo is what the taps on both sides say (1 % off in 3 of 100 at 120 bpm, 13 of 100 at 174). A wrong count is still a tempo near the first
  one, with the beat right at the last tap.
- **Another tempo:** a tap that is further off the line than scatter explains isn't added to it. That tap, or the first one after a
  pause, also begins a line of its own, and that one takes over at the next tap off the old line, or when its tempo is
  another for certain. The old tempo stays on meanwhile, and one bad tap changes nothing. After a pause that takes 3 to 6 taps, 8 when
  the new tempo is within 5 % of the old; without a pause up to 16 then. "Listen again" first makes it two. Going to exactly half
  or a third of the pace can't always be told from leaving beats out: press Half, or Listen again and tap anew.
- **What follows it:** everything that reads the microphone's analyzer (`audio.Analyzer.f`): effects that react to sound, sound nodes set to
  `mic`, clips and layers of such effects, OSC's beat while one of them is on, and the live `bpm` and `beat`. Also node graphs whose
  sound nodes are set to `music`, as with a chosen microphone, and Music sync, whose songs have a tempo but no known beat.
  An effect with a speed of its own keeps it, as it does with a microphone.
- **The levels** are made up while a tempo is tapped: a kick on every beat, a snare on 2 and 4, hats on the eighths, bass that
  falls after each kick, steady mid and high, no drops. A microphone that hears nothing would leave the lights dark, and one that hears another beat
  would work against the taps. Node graphs and Music sync keep the effect's own Energy; what listens to the microphone gets 0.8.
  The microphone is still analysed, so Listen again goes on at once, and `live.level` stays what it hears.
- **The light's delay** (`docs/projects.md`, "Delays") moves the tapped beat as it does the microphone's.
- **When it was tapped:** the page sends the press's own time, put on the server's clock (five questions, the quickest counts), so a slow
  network doesn't matter. MIDI, OSC, DMX and the on-screen pads count from when the message arrived.
- `GET /api/tap` -> `{"now", "tap": {"bpm", "taps", "half", "double", "again"}}`. `POST /api/tap {"do": "tap" | "half" | "double" |
  "listen", "at"}`: `at` is on the clock of `now`, at most 30 s old (400 otherwise); without it the tap is now. 409: no tempo to halve, or it would be
  out of range. The live message has `tap` too. Local network only.

## `.ledshader`: one effect as a file

```json
{"format": "roomlights.ledshader", "version": 1, "name": "Zones", "description": "",
 "effect": {"kind": "music", "scene": "graph", "graph": {...}, "colors": [...], "...": "as in fx.json"},
 "groups": [{"id": "ring", "name": "Ring"}],
 "controls": [{"id": "c-ab12cd34", "name": "Dim", "kind": "fader"}]}
```

- **Export** (`GET /api/fx/{id}/ledshader`, an effect of the project on the lights, as a download):
  node-graph and classic effects (built-in ones too). `effect` is the effect in the shape an import
  stores it (`projects.clean_effect`), without its id, name and description (those are at the top; the
  description falls back to the graph's own) and without the library's bookkeeping (`builtin`, `pool`,
  `by`, `_refs`, `_ledshader`). `groups` and `controls` list the ones its graph uses, by name: the
  project's own, and the names an import kept for ones the project doesn't have. Live data effects
  (weather, prices...) can't be shared.
- **Import** (`POST /api/fx/import`, the file as the body): a new effect in the library of the project on
  the lights, with a new id, not in the music pool. **Importing never plays anything.**
  - Group and control ids are mapped to the target project's ones with the **same name**
    (case-insensitive; a control must also be of the same kind).
  - Every reference the graph uses counts. Unknown ones keep their id and are listed in `unmatched`
    (`{"groups": [names], "controls": [names]}`; a reference the file doesn't list is listed by its id),
    so the studio shows them as "(not in this project)". If the target uses that id for something else,
    the id becomes `missing:<id>` (a long id's tail is hashed, so two never become one), so it never
    lights or drives the wrong thing.
  - **The names of unmatched references stay with the effect**, in
    `"_refs": {"groups": [{"id", "name"}], "controls": [{"id", "name", "kind"}]}` (ids as the graph now
    has them, `missing:` ones included). The studio reads them for "Ring (not in this project)", the
    next export lists them, and editing the effect keeps them. An incoming file's own `_refs` and
    `_ledshader` inside `effect` are dropped.
  - Answer: `{"fx": <the new effect as in /api/state's fx list>, "unmatched": {...}}`.
- **Round trip:** export, import, export gives the same effect (unknown fields of the effect, and at the
  top of the file, are kept and passed on).
- **Validation** (as strict as a project file): strict JSON (no NaN, no huge numbers, no broken text, at
  most 64 levels deep), at most 256 kB, the graph must hold together (`graph.validate`), names cleaned,
  at most 64 groups and 64 controls listed, unknown fields kept (at most 16 kB at the top), a newer
  `version` refused with a readable message. A whole project (`.roomlights`) is refused with a hint.

## OSC, Art-Net and sACN in (`netin.py`, phase 10)

Network input beside MIDI. `netin.NetIn` belongs to the control bus (`controls.Bus.net`); the engine hands it the
settings of the project on the lights (`Bus.set_inputs`, from `Engine._load_controls`), so only that project listens.

### Settings (`inputs.json`)

A project's `inputs.json` beside `controls.json` (written only when it differs
from the defaults, deleted when it returns to them). Export carries it when it isn't the default; **import turns every
input off** (`netin.all_off`); duplicating on this PC keeps it. A broken file reads as all off and is kept aside on the
next save.

```json
{"osc": {"on": false, "port": 9000}, "artnet": {"on": false}, "sacn": {"on": false, "universes": [1]}}
```

- `osc.port`: 1024 to 65535, not 6454 or 5568. `sacn.universes`: 1 to 16 different universes, 1 to 63999. Unknown
  keys are kept; at most 4 kB.
- Sockets bind to `0.0.0.0` (`ROOMLIGHTS_NETIN_BIND` overrides it; the sandbox and the tests use `127.0.0.1`).
  OSC and Art-Net take the port exclusively (`SO_EXCLUSIVEADDRUSE`); sACN shares 5568 (`SO_REUSEADDR`) and joins
  239.255.hi.lo per universe on each private IPv4 interface. A port in use gives `state: "error"` with a readable
  `error` (logged once; the input's counts are cleared), never an exception. `NetIn.retry()` (the bus, once a frame,
  cheap) re-opens inputs in error every 5 s (`RETRY_PORT`) and re-joins sACN groups that failed every 30 s
  (`RETRY_GROUP`, `group_fail`). One thread (`netin`) runs `select` while any socket is open; it decides to stop under
  `NetIn.lock`, the lock `configure()` takes, and `_ensure_thread()` starts one whenever sockets are open, so turning
  an input off and on again quickly never leaves it deaf.
- Budget (`RATES`): a token bucket per input, refilled continuously: OSC 20,000 messages/s (burst 4,000; charged per
  message after parsing), Art-Net and sACN 5,000 packets/s (burst 1,000) of wanted universes, charged after parsing and
  the universe filter and only when a frame is handed on, not when it is held (unwanted universes and timecode cost
  nothing). A bucket never goes below -burst, so after any flood it is back above 0 within 0.2 s. Past it, `_hold` keeps the latest value per OSC
  address and per (protocol, universe) (`held`, at most `HELD_MAX` = 1024 keys; replaced ones count as `merged`, the
  oldest beyond the cap as `dropped`); `flush()` (the thread after each batch, select waits 10 ms while anything is
  held) hands them on in order once the bucket is back above 0. OSC packets arriving with the bucket a full burst
  below 0 are dropped unread (`dropped`). Merging by address can lose a press past the budget: `show/go 1` then `0`
  keeps only the 0 (accepted; a press without an argument always acts once it is handed on). Measured in round 2:
  plain OSC at 20-50k messages/s kept the render loop
  at 39 fps; measured: TD 6000 msg/s, a 64-universe Art-Net console at 44 Hz and an OSC flood beside
  a one-universe desk all arrive with no gap over one frame.
  The thread sleeps 1 ms after each batch it reads, so a flood never holds the GIL against the render loop.
- An OSC address without its leading `/` (printable first character, not `#`) is taken with one put in front.
- `retry()` (the bus, every frame) reads only plain fields until something is due, then runs the work on a short
  `netin-retry` thread: re-opening ports, re-joining failed groups, and every 30 s `_interfaces()` (`gethostbyname_ex`
  can take 10+ ms) to join the groups again when the interfaces changed.
- Senders are filtered by `netin.allowed`: loopback, RFC 1918, link-local (IPv4 and IPv6, `fc00::/7`, IPv4-mapped).
  Everything else is counted as `refused`. Art-Net's old 2.x.x.x scheme is public space and is refused.

### Formats

- **OSC 1.0** (`parse_osc`): 4-byte aligned packets, bundles (nested up to 8, at most 256 messages, in order), type
  tags `i f s S b h d t c r m T F N I` and arrays (flattened); NaN and infinity refused; a message without a type tag
  string has no arguments. Anything else raises `OscError`; the packet is dropped and counted as `malformed`.
- **Art-Net 4** (`parse_artnet`): `OpDmx` 0x5000 (ProtVer at least 14, length 1 to 512; port-address
  `(Net & 0x7F) << 8 | SubUni`) and `OpTimeCode` 0x9700 (frames, seconds, minutes, hours, type 0..3 = 24, 25, 29.97,
  30 fps), which goes to `timecode.HUB.feed("artnet", h, m, s, f, fps)` (imported lazily; skipped without
  `timecode.py`). Other opcodes are counted as `ignored`.
- **sACN E1.31** (`parse_sacn`): root, framing and DMP layers checked; start code 0 only; preview data and the
  extended root vector (sync, discovery) skipped. Per universe the sources with the highest priority win; among
  several at that priority each channel takes the highest level (HTP, `_htp`); a source is dropped after 2.5 s or at once on the stream-terminated bit; sequence numbers within
  20 behind are dropped as `late`. Our own sACN output (its CID, `outputs.CID`) is ignored.

Only the DMX channels a control uses are read (`NetIn.want`), and only changes are passed on; nothing is kept about
a universe no control uses (`seen_at`, Learn's base), except while Learn is on. A channel's first value (when
listening starts, or after 10 s without packets on that universe) is marked `first`: the bus sets the control's value
and runs the action only for levels (`brightness`, `layer`: `controls._level_action`); buttons, show steps and pick
don't act on it, so a console that appears with GO up doesn't step the show.

Senders: send Art-Net and sACN unicast to this PC's address, never broadcast or multicast on a WiFi: it can make the lights freeze. Unicast sACN to port 5568 reaches only one of the programs that
share the port on this PC. Our own Art-Net output (`outputs.py`) is unicast to each controller, so it doesn't come
back, but an Art-Net output aimed at this PC's own address does loop back into this input (its sACN output is
recognised by CID and ignored). Consoles that count universes from 1 send their universe 1 as Art-Net universe 0.

TouchDesigner: the OSC Out CHOP sends each channel with its name as the address (name channels `/td/fader1`, a
Rename CHOP); the DMX Out CHOP sends Art-Net (universe 0 = Net 0, Subnet 0, Universe 0) or sACN (universe 1 = Net
0, Subnet 0, Universe 1) to a unicast address. TouchDesigner has no Art-Net timecode output. QLC+:
`web/lightshaders-desk.qxf` (served at `/lightshaders-desk.qxf`, linked under Desk patch in Inputs) is the desk
patch's fixture: channels 1 and 3–10 in group Intensity (HTP, under the grand master), 2 and 11–13 in group Effect
(LTP); QLC+ keeps "Can fade" per fixture channel, so the docs tell users to turn it off for 2 and 11–13.

### Control sources and actions

| Bind | Matches |
|---|---|
| `{"source": "osc", "address": "/my/fader"}` (short: `{"osc": "/my/fader"}`) | That address; the first argument as 0..1 (bools 1/0); no argument is a press and release |
| `{"source": "dmx", "universe": 0..63999, "channel": 1..512}` (short: `{"dmx": {...}}`) | That channel from Art-Net or sACN (Art-Net counts universes from 0, sACN from 1); value / 255 |

Addresses under `/lightshaders/` and `/roomlights/` are refused as binds (they are the fixed ones). Buttons press
above 50 % (rising edge). Learn hears every non-fixed OSC address, and a DMX channel that moves at least 8 steps
from the first value seen while Learn is on.

| Action | Kind | Does |
|---|---|---|
| `{"do": "pick", "fx": [id or null, ...]}` | fader | 1 to 16 slots; `netin.pick_slot`: round(v × 255), 0 = no change, else slot min(16, (v + 15) // 16), so DMX 1–16 is slot 1 and 241–255 slot 16. Plays once the slot has held 0.15 s; a slot naming a deleted effect reads as null |
| `{"do": "layer", "layer": 1..8}` | fader | The level of that layer, counted from the top as Live lists them (`Engine.set_layer_level`): moved quietly while the fader moves, saved once it rests 0.6 s |

### Fixed OSC addresses

Under `/lightshaders/` and `/roomlights/`; they obey Night like the site's controls (`live.controls.blocked`).

| Address | Arguments | Does |
|---|---|---|
| `brightness` | f 0..1 | Brightness, quiet while it moves, saved after 0.6 s as "OSC" |
| `calm` | i 1/0 or T/F | Calm |
| `play` | s effect id | Plays it, unless it already plays (`Bus._play_new`) |
| `show/go`, `show/back`, `show/stop` | none, or a number | The show actions: with no argument every message acts; with a number (or T/F) only a rising edge to ≥ 0.5 per address (`Bus._osc_down`), so a release (0) does nothing; arguments without a number are ignored |
| `layer/<n>/level` | f 0..1 | Layer n (1..8) |
| `slot/<1-8>/go`, `slot/<1-8>/back`, `slot/<1-8>/stop` | none, or a number (as `show/go`) | The cue list or look in that place of the page that is on: next cue, the one before, fade out |
| `slot/<1-8>/level` | f 0..1 | How much of it shows, at once (it doesn't wait as a fader does) |
| `page/next`, `page/prev`, `page/<1-16>` | none, or a number (as `show/go`) | Change page |
| `control/<id>` | f 0..1 (none: press and release) | That control, as if bound |

### The desk patch

`POST /api/projects/{id}/controls/desk` with `{universe: 0..32767, channel: 1..500}` appends 13 controls
(`netin.desk_patch`): Desk intensity (brightness), Desk effect (pick from the project's own effects then the built-in
ones, the first 16), Desk layer 1..8, Desk GO, Desk Back, Desk Stop, on channels C to C+12. Refused when the project
would have more than 64 controls.

### Actions from the network (`Bus._net_do`)

OSC fixed addresses, pick and level saves don't run one by one: `_net_do(key, fn, ...)` keeps the latest per kind
(`net_pending`, at most 64 kinds, the oldest dropped and counted as `osc` `dropped actions`), and `_net_dispatch`
hands one batch at a time to the worker, at most every 0.25 s (`NET_ACT_EVERY`). A burst of calm toggles thus ends in
one `set_calm` with the last value; saves of brightness and layers aren't written per toggle. Unknown fixed addresses
are logged at most once per address (`osc` `unknown` counts them). Counters touched outside the reader thread go
through `NetIn.count()` under the lock.

`Bus.set_controls` keeps a control's `last`, and its pick and layer state while its action stays the same. Learn
switches the network Learn off (`NetIn.learn(False)`) as soon as it binds, from any source.

`state.controls_rev` (pid → number of saves of its controls since start, `Engine.controls_changed`) lets Inputs
reload a project's controls when they were saved elsewhere, and ask before a stale draft replaces them.

## Hands (`hands.py`, phase 11)

A browser's camera as an input. Tracking runs in the browser (`web/hands.js`: MediaPipe's gesture recognizer,
vendored in `web/vendor/mediapipe/`, on the client's GPU); the browser sends a few numbers per hand to the server.
Frames never leave the browser, and the server writes nothing about hands to disk except a project's
`hands.json` (trained gestures and the room rectangle, saved from Inputs › Camera).

### `/ws/hands`

A WebSocket of its own (the site's `/ws` only sends). The browser opens it while its camera, the fake camera
(`?fakehands=`) or the studio's simulated hand is on, and sends JSON text, at most 30 messages a second:

```json
{"project": "demo", "client": "k3v9x2", "device": "Edge on Windows",
 "hands": [{"hand": "right", "x": 0.42, "y": 0.61, "size": 0.18, "pinch": 0.05, "open": 0.9, "angle": -0.1,
            "gesture": "open_palm", "builtin": "open_palm", "score": 0.93}]}
```

or `{"off": true}` when the camera stops. `x` is already mirrored (0 = the left of the picture as the user sees
it), `y` = 0 is the top. `hands` is 0 to 2 hands; an empty list means none in view. `gesture` is what the browser
recognised: a trained gesture (`g:<id>`) when one matched, else MediaPipe's built-in; `builtin` (optional, default
`none`) is MediaPipe's built-in name either way, so a trained gesture taught over a fist doesn't hide `closed_fist`.

`hands.parse` checks every message; a refused one gets `{"type": "error", "msg": "<text>"}` and the socket stays
open:

| Limit | |
|---|---|
| Size | At most 2048 bytes (`hands.MAX_MESSAGE`), UTF-8, at most 256 `"` (`hands.MAX_QUOTES`; the largest valid message has about 130), at most 8 `[` and `{` outside strings (`hands.MAX_NESTING`, counted in linear time before parsing; a valid message has 4, and brackets in a device name don't count), strict JSON (`NaN` and `Infinity` refused) |
| Fields | `project` text; `client` `[A-Za-z0-9_-]{1,64}`; `device` cleaned to at most 60 printable characters |
| Hands | At most 2; `hand` is `left` or `right`; `x` and `y` required; numbers finite (booleans refused), then clamped: `angle` -1..1, the rest 0..1; missing values read 0 |
| Gestures | `none`, the built-in `open_palm`, `closed_fist`, `pointing_up`, `thumb_up`, `thumb_down`, `victory`, `iloveyou`, or a trained one `g:<id>`; a trained id the project doesn't have reads `none`. `builtin`: a built-in name or `none` |
| Project | Must exist (checked on the first message, when it changes, and every 2 s); otherwise `{"type": "error", "msg": "No such project."}` |
| Rate | `hands.Limiter`: once 10 messages were accepted within the last 0.25 s (`hands.RATE` 40 a second over `RATE_WINDOW`), the rest are dropped (only accepted ones count, so a sender slightly over the rate still gets about 40 a second through); the newest dropped one is kept and applied once the rate allows, within 0.25 s, before the hand would go stale. 120 a second of any kind kept up for 2 s (`hands.FLOOD`, `FLOOD_SPAN`) closes the socket (1008); a backlog arriving at once after a stalled network doesn't |
| Who | Local only, like the on-screen controller: from the internet (Tailscale Funnel) or from another website's page the socket is refused before it opens; at most 8 sockets per address (`HANDS_SOCKETS`). Uvicorn's `ws_max_size` is 64 KB |

**One camera per project.** The first message of a socket makes it the project's camera, and the server answers
`{"type": "hands", "active": true, "taken_by": null}`. A second socket that sends for the same project takes over:
the first gets `{"type": "hands", "active": false, "taken_by": "<device>"}` and its messages are ignored until it
sends `{"off": true}` and starts again. Ownership is a token per socket on the server, not the `client` field; the
first socket learns of the takeover at once (an `asyncio.Event` per token, set when another client claims). `hands_on`
is pushed to the site only when it changes for the project on the lights.

**Staleness.** Hands are gone 0.5 s after the camera's last message (`hands.STALE`), so a closed tab, a lost
camera or a stopped stream leaves nothing behind. A closed socket releases its camera at once (`hands_on` turns
false); its last hands still go 0.5 s after its last message.

### The hub and the engine

`hands.HUB` keeps the latest hands per project. Once a frame the engine checks `HUB.busy_for(project on the lights)`
(a dict lookup: that project has a camera, or one of its hands is still fading out); only then `HUB.tick(dt, project on the lights, calm)` builds the snapshot
that `graph.HANDS` (the Hand node) and the control bus (`Bus.hand_snap`) read. Without a camera both read `None`,
so a project without a camera renders exactly as before.

- **Slots.** Two slots, 0 and 1. A new message's hands are paired with the slots by the cheapest match of picture
  distance (plus 0.3 for a side that changed, since MediaPipe can mislabel a side for a frame); a free slot costs 1.0,
  the lowest free one first. A hand keeps its slot until it has left; a hand that leaves fades out in its slot and
  comes back to it within the fade.
- **`present`** eases 0 → 1 over 0.2 s when a hand arrives and back when it leaves (smoothstep).
- **Calm.** With Calm on, the values are eased like a control's (`controls.FADER_TAU`, at most `FADER_RATE` a
  second, so a jump of the whole range takes about 0.15 s and never overshoots); with Calm off only a light ease
  (`hands.CALM_OFF_TAU`, 1/30 s), so the browser's 30 messages a second don't judder at 40 frames a second.
  A new hand starts at its own values, not eased from 0.
- **The room rectangle.** `hands.json`'s `room` `{x0, y0, x1, y1, z}` in layout metres (z below the ceiling): the
  picture's left edge maps to `x0`, its right to `x1`, its top to `y0` and its bottom to `y1` (flips allowed). No
  room: the layout's bounds at 1.5 m.

`GET /api/hands` reports the project on the lights (or `?project=`): `{project, on, device, rate, hands}`, the hands
as sent plus `slot` and `present` (a hand newer than the last frame gets the slot the next frame will most likely
give it, so polling doesn't flicker). `/api/state` has `hands_on` (a camera is on for the project on the lights) and
`hands_rev` (per project, the saves of its `hands.json`: Inputs › Camera reloads when it moves; it is its own number,
so a hands save doesn't read as a change to the network inputs' `inputs_rev`). Learn
for a hand source runs in the browser from `GET /api/hands` (Inputs).

### The `hand` control source

| Bind | Matches |
|---|---|
| `{"source": "hand", "what": "x" \| "y" \| "size" \| "pinch" \| "open" \| "angle", "hand": "any" \| "left" \| "right", "lo": 0..1, "hi": 0..1}` | A value as a fader: `lo..hi` maps to 0..1 (defaults 0 and 1; `hi` below `lo` inverts; at least 0.01 apart). `angle` -1..1 is first taken as 0..1. The fader follows while the hand is seen and keeps its value when it leaves |
| `{"source": "hand", "what": "gesture", "gesture": "<name>", "hand": ..., "hold": 0..10, "cooldown": 0..30}` | A gesture as a button: pressed once it has been held `hold` s (default 0.4) with the hand still, released when it has ended, then `cooldown` s (default 1) before the next press. A built-in name also matches the message's `builtin`; a trained `g:<id>` only its `gesture` (`hands.matches`) |
| `{"source": "hand", "what": "click", ...}` | Pinch above 0.8 as a button, with the same hold and cooldown: a GO without a gesture. The hold needs above 0.8 throughout; once pressed it lasts until the pinch is below 0.6 |

Against false presses and repeats (`hands.py`):

- **A hold is continuous.** Before the press the gesture (or a pinch above 0.8) must be there throughout the hold: a
  gap longer than 0.07 s (`hands.HOLD_GAP`, one dropped message) starts it again, so glimpses never add up.
- **Stillness.** During the hold of a gesture or click the hand may move at most 0.1 picture widths (`hands.STILL`)
  from where the hold began; faster, and the hold starts again where the hand is. A hand passing through the picture
  never presses; a hand held still, or drifting slowly, does.
- **Edges.** While the hand is within 0.02 of the picture's edge (`hands.EDGE`; a hand entering is clamped there and
  looks still) no hold starts or goes on. A press already made isn't affected.
- **Release grace.** Once pressed, a press ends only after its gesture has been gone 0.2 s (`hands.RELEASE_GRACE`): a
  dropped frame, a side MediaPipe labels wrongly for a frame or a score dip don't release it (so it doesn't fire again
  after the cooldown). The cooldown starts when the press ends.
- **Rebinding.** A press a hand holds is released when its control is bound to something else (Save, Learn) or
  unbound.

A value bound to a button presses past half of its range, with the same hold and cooldown. A gesture bound to a
fader reads 1 while pressed. The `hand` source goes through the same `_input` as MIDI and OSC: Night blocks its
actions, and a flash needs Calm off. The activity line and `live.controls.last` name the source `hand` ("camera").

### `hands.json`

```json
{"gestures": [{"id": "wave", "name": "Wave", "samples": [[63 numbers], ...]}],
 "room": {"x0": 0, "y0": 0, "x1": 6.5, "y1": 4.2, "z": 1.5}}
```

Up to 12 gestures per project (ids `[A-Za-z0-9_-]{1,24}`, names and ids unique), 1 to 120 samples of the 21
points × 3 (wrist-relative, scaled by palm size; the classifier is in `web/hands.js`), each number finite and within
±100. A gesture with fewer than 5 samples rarely reaches the classifier's score (Inputs records about 30). `room`
is `null` or within ±1000 m, at least 0.1 m wide and deep. Unknown keys at the top are dropped on every save; in a
gesture they are kept (up to 4 kB). The file is `hands.json` in the project's folder. Saved compactly (one line). It is part of exports, imports and duplicates
(left out of an export when empty). A broken file reads as empty and is kept aside on the next save. The server
keeps each project's trained names (to read unknown `g:<id>` as `none`) and reads them again whenever the file has
changed (checked with each camera's 2 s project check), so a project deleted and imported again under the same id
gets its new gestures.

### The fake endpoint (the sandbox)

`POST /api/hands/fake` takes the same body as a WebSocket message and feeds the hub as the client `fake`, so the
hub, the control source and the Hand node can be tried without a camera or a browser. It exists only when the
environment variable `ROOMLIGHTS_FAKE_HANDS=1` is set (`tools/sandbox.py` sets it); otherwise it is a 404.

### Static files

`server.py` registers `.mjs` as `text/javascript` (module scripts need a JavaScript type), `.wasm` as
`application/wasm` (for `WebAssembly.instantiateStreaming`) and `.task` as `application/octet-stream`. `CachedStatic` gives
them `Cache-Control: no-cache` like `.js`, so a browser revalidates them and never keeps an old type; a query
string (`?v=<version>`) is ignored by the static server.

## The API

All writes are local only (the internet gets a 403); bad input gets a 400 with a readable `detail`, never
a 422 or a 500.

| Call | What it does |
|---|---|
| `GET /api/projects/{id}/controls` | `{project, controls, rev}` |
| `PUT /api/projects/{id}/controls` | `{controls: [...], rev?}` -> `{project, controls, rev}` (clean); 409 with what is there now if they were saved since `rev` |
| `GET /api/controls` | The live values of the project on the lights (as `live.controls` below) |
| `POST /api/controls/learn` | `{project, control}` -> `{ok}`; 30 s |
| `DELETE /api/controls/learn` | Cancel Learn |
| `POST /api/controls/screen` | `{type: "fader", number: 0..7, value: 0..1}` or `{type: "pad", number: 0..7, down: bool}` |
| `GET /api/midi` | `{supported, backend: "winmm" \| "fake" \| null, devices: [{name, online, enabled, activity, error?, profile, output}], outputs: [{name, on, status, profile}], recent: [20 messages], seen}` (lists devices now). `profile`: null or `{id, name, maker, verified, port, port_label, controls}`; `output`: where the device's feedback goes; `seen`: `{device: [[type, channel, number, value, age s], ...]}`, the last value of up to 256 messages per device that is on |
| `PUT /api/midi` | `{enabled: [names]}`, `{outputs: {name: bool}}` or both -> the same as GET; saved in `midi.json` |
| `POST /api/midi/fake` | The fake backend (above); 404 otherwise |
| `GET /api/midi/profiles` | `{profiles: [{id, name, maker, verified}]}` |
| `GET /api/midi/profiles/{id}` | One profile as Inputs draws it: `{id, name, maker, verified, note: {en, sv}, factory, sources: [{title, url, pages}], ports: [{id, label}], size: [w, h], labels, lights: {name: {kind, verified, colours \| colour}}, init: bool, controls: [{id, kind, type, channel, number, port, light, label, x, y, w, h, verified, black?}]}`; 404 for an unknown id |
| `GET /api/projects/{id}/sensors` | `{project, sensors, pose}` (`pose`: where the Kinect is taken to be, `{x, y, yaw, mirror}`: the saved pose, else the default `people.DEFAULT_POSE`, with yaw worked out) |
| `PUT /api/projects/{id}/sensors` | `{sensors: {kinect: {...}}}` -> `{project, sensors}` (clean) |
| `GET /api/projects/{id}/inputs` | `{project, inputs}` |
| `PUT /api/projects/{id}/inputs` | `{inputs: {...}}` -> `{project, inputs, status}` (clean; the engine follows at once) |
| `GET /api/inputs` | The network inputs of the project on the lights: `{project, bind, osc, artnet, sacn, dmx}`; per input `{on, port, state: "off" \| "listening" \| "error", error, counts, last_from, last_age}`, plus `osc.recent` (20 messages), `artnet.timecode` (`{code, fps, age}` or null), `sacn.sources` (`{universe: [{name, priority, ip}]}`) and `dmx` (`{"u:ch": {value, age, protocol}}`) |
| `POST /api/projects/{id}/controls/desk` | `{universe, channel}` -> `{project, controls}` (the desk patch, saved) |
| `GET /api/projects/{id}/hands` | `{project, hands}` (`hands.json`, see Hands) |
| `PUT /api/projects/{id}/hands` | `{hands: {gestures?, room?}}` -> `{project, hands, changed}` (clean; at most 1.5 MB; `changed`: whether anything was saved). A key left out keeps what is stored (merged under a lock), so the room and the gestures can be saved separately. Moves `hands_rev` when something changed (a save that changes nothing writes nothing and leaves it); the engine takes the room at once |
| `GET /api/hands` | `{project, on, device, rate, hands}` for the project on the lights, or `?project=` |
| `POST /api/hands/fake` | The sandbox only (`ROOMLIGHTS_FAKE_HANDS=1`): a `/ws/hands` message -> `{ok, active}`; 404 otherwise |
| `WS /ws/hands` | The browser's hands (see Hands) |
| `GET /api/fx/{id}/ledshader` | The `.ledshader` file (a download) |
| `POST /api/fx/import` | Body: a `.ledshader` file -> `{fx, unmatched}` |

The WebSocket's `live` message (10 a second) has a `controls` key:

```json
"controls": {"project": "demo",
             "values": {"c-ab12cd34": {"value": 0.42, "pressed": 0.0}},
             "screen": {"faders": [0.0, 0.5, 0, 0, 0, 0, 0, 0], "pads": [false, false, false, false, false, false, false, false]},
             "learning": null,
             "learned": null,
             "blocked": null,
             "midi": {"activity": {"nanoKONTROL2": 0.3},
                      "moved": {"APC mini mk2": [["note", 1, 56, 127, 0.12], ["cc", 1, 48, 90, 0.4]]}}}
```

- `learning`: `{project, control, started}` while Learn is on (`started`: epoch seconds).
- `learned`: `{project, control, bind, at}` for 5 s after a Learn was saved; with `error` (text) if it
  couldn't be saved (the binding was undone).
- `blocked`: `{control, reason, at}` for 5 s after an action didn't run; `reason` is `"night"` (Night
  is on or still fading back up).
- `midi.activity`: seconds since each turned-on device's last message, or null.
- `waiting`: `{control id: level 0..1}`, only while there are any: `slot_level` faders that stand elsewhere than their playing
  list, and the level each has to reach before it moves it.
- `waiting_slots`: `{place: 0..1}`, with `waiting`: where the fader of that place stands
- `last`: `{control id: [value 0..1, seconds ago, source]}`, the last input each control got (`source`: `midi`,
  `screen`, `osc`, `artnet`, `sacn` or `hand`): Inputs' "last value".
- `net`: the network inputs listening now (`["artnet", "osc", "sacn"]` or fewer).
- `midi.moved`: per device that is on, `[type, channel, number, value, age s]` of what came within the last second,
  and notes still held (at most 48 per device): the highlight in the controller pictures.

