# Projects

A **project** is one room or venue: its light devices, where their LEDs hang, its effects and its settings.
Lightshaders runs one project on the lights at a time. It starts with a **Demo
room**, whose lights are made up: change it, or make a project of your own.

## The two "current" projects

- **The project you have open.** The switcher at the top of the sidebar shows it, and the **Setup** tab
  is about it: its devices and a **simulated** 3D preview. Opening a project never changes the lights.
- **The project on the lights.** Live, Library and Editor control it. To change it, use *Run on the
  lights…* in Setup, which asks first.

The lights of a project that isn't running get no frames from Lightshaders, so WLED shows its own look there.
Only one project can run at a time.

- **Wherever the lights are controlled, it says which project.** While another project is open, the sidebar
  says what is on the lights, and Live, Library and Editor carry a line saying they control that project.
- **A broken project never keeps the lights dark.** A project whose files were broken by hand is refused
  when you try to run it (the lights keep running what they ran). If it was already on the lights when
  Lightshaders starts, the Demo room runs instead. Device edits refuse a project whose
  layout or groups file is broken; saving the mapping or the groups over one keeps the broken file next to
  it as `layout.broken-<time>.json` / `groups.broken-<time>.json`.

## Where the files are

Each project is a folder, `projects/<id>/`, in the data folder:

| File | What |
|---|---|
| `project.json` | name, format, version |
| `devices.json` | the devices |
| `layout.json` | where the LEDs hang |
| `fx.json` | the effects library |
| `settings.json` | place, electricity area, night (off in a new project), Calm |
| `sensors.json` | sensors (optional) |
| `groups.json`, `controls.json`, `shows.json` | groups, controls, the Timeline's shows |
| `outputs.json`, `outputs.good.json` | OSC, MIDI cues, power; the last good copy |
| `fixtures.json`, `universes.json` | the project's own DMX profiles; the universes its fixtures are patched into |

`projects/active.json` (`{"id": ...}`) records which project is on the lights. If it is missing, or names
a project that doesn't exist, the Demo room runs (a new one is made if it was deleted), never another room.

- **The engine is the same for every project.** The registry, the effects store and the layout file are
  just pointed at that project's paths.
- **Global settings:** brightness, mode and presets stay global in `state.json` and `presets.json`.
- **Calm is per project** (section "Calm" below): in its `settings.json`.
- **Per computer:** which MIDI devices and outputs are turned on is in `midi.json` (root), not in a project
  (`docs/inputs.md`).

## Devices

- **Real devices** are WLED controllers, remembered by MAC: `{"mac", "name", "ip", "strips": [LEDs per
  strip]}`.
  - In a project, *Find devices on the network* (Setup > Devices) runs the same read-only LAN scan as
    Settings and lists the WLED controllers it finds; *Add* puts one in the open project with the name,
    address and LED counts it reported. A device can be in several projects.
- **Virtual devices** are added by hand in Setup: `{"mac": "v-…", "name", "strips", "virtual": true}`.
  - They have no address, and nothing is ever sent for them.
  - A project with only virtual devices is a simulator.
- **Network devices** are added by hand (`docs/outputs.md`):
  - an Art-Net or sACN controller: `{"mac": "n-…", "name", "strips", "protocol", "ip", "universe" (a number),
    "channel", "pixel", "footprint", "priority"}`
  - a DMX fixture: `{"mac": "n-…", "name", "strips", "universe": "u-…", "channel", "fixture": {"profile", "cells",
    "values"?}}`. The universe is one of `universes.json`, which has the protocol and address of its 1–4 outputs.
  - They are mapped and grouped like the others, and never probed: they don't report back.
  - All of a project's together use at most 256 universes.
- **Editing devices**: rename; new LED counts for a virtual device (a real one reports
  its own); move up or down in the show order; remove. The mapping and groups stay with their strips:
  drawn tubes spread the new LED count along their shape, a scanned tube that no longer fits becomes
  unmapped, and the tubes and group members of a removed device or strip are dropped.

## The mapping (`layout.json`)

Every tube has its LED positions (`xyz`, metres: x along the room, y across, z below the ceiling). Drawn
tubes also carry the shape they were drawn as, and that shape is the source: the server always computes
`xyz` from it (`shapes.py`; `web/shapes.js` is its twin for drawing while you edit, and
`tests/shapes_parity.js` keeps the two equal).

```json
{"units": "m", "room": {"size": [6, 4], "height": 3},
 "tubes": [
   {"mac": "v-demo-ring", "output": 1, "leds": 226,
    "shape": {"kind": "arc", "centre": [3, 2, 0.8], "radius": 0.6, "start": 0, "sweep": 1}, "xyz": [...]},
   {"mac": "v-demo-beam-north", "output": 1, "leds": 144,
    "shape": {"kind": "line", "a": [0.5, 1.2, 0.05], "b": [2.9, 1.2, 0.05], "reverse": true}, "xyz": [...]}]}
```

- **Shapes:**
  - `line`: from `a` to `b`
  - `path`: through `points` (2–256), LEDs spread evenly by length
  - `arc`: around `centre` in the horizontal plane, `radius`; `start` and `sweep` in turns (0 = +x,
    0.25 = +y; a full ring is `sweep: 1`)
  - `reverse: true`: the data runs from the other end
  - LED *i* of *n* sits at (*i* + 0.5) / *n* along the shape, so the ends are half a step in.
- **Which tube is which strip.** A tube with `mac` and `output` belongs to that strip, wherever it is in the
  list, so reordering or adding devices never moves a mapping. A strip with no such tube takes the tube at
  its own place in the list if that tube has no `mac`: that is how a camera-scanned layout has
  always been read (the k-th tube is the k-th strip). The first device edit in a
  project binds its old tubes to their strips.
- **Scanned tubes** have `xyz` without a shape (imported ones). They are kept as they are.
- **`adjust`** (scanned tubes only): `{"move": [dx, dy, dz], "turn": degrees}`, a small correction applied
  to the scanned `xyz`: turn around the tube's mean in the x–y plane (positive = clockwise on the plan), then
  move. At most 1 m (the length of `move`) and 45° either way; all-zero is stored as no `adjust`; a drawn tube
  with `adjust` is refused (400). `projects.scan_points(t)` applies it, and every place that computes
  positions goes through it (the engine, the preview, `/api/layout`, `/api/projects/{id}/layout`'s `xyz`, the
  export, which bakes it in). `shapes.py`'s `clean_adjust`/`adjusted` and `web/shapes.js`'s twins are kept
  equal by `tests/shapes_parity.js`. A save may leave out a scanned tube's `xyz`: it keeps the saved one.
  Setup's 3D view moves the selected tube with axis arrows (1 cm steps, Shift 10 cm, Alt free), arrow keys,
  PageUp/PageDown (z) and `[` `]` (1°, Shift 5°); a drawn tube moves its shape instead. A scanned tube moved past the limits gets the moved positions as its new `xyz`.
- **`mount`** (a DMX fixture's tube only; saved on another it is a 400, and one left in the file, or broken by hand, is
  ignored): `{"turn", "tip", "spin"}`, degrees, -360 to 360; one
  that is 0 isn't written, and without any there is no `mount`. All 0: the fixture hangs, its beam (at pan and tilt
  0°) straight down and its front towards +y, the bottom of the floor plan. `spin` turns it about its own axis, then `tip`
  raises the beam from down (0) through its front (90) to up (180, standing), then `turn` turns it about the vertical,
  clockwise on the floor plan. The place is the shape's middle: Mapping stores a fixture as a 1 cm line around its point.
- **`fx` in the layout answers** (`/api/layout`, `/api/projects/{id}/layout`), for a DMX fixture's tube, with `mount` (`{}`
  when it has none): `{"profile": id, "pan", "tilt": degrees or null without the channel, "beam": the full angle in
  degrees, "lens": radius in m, "soft": bool, "light": bool, "head"?, "speed"?}`, from the profile's `physical` and the values that
  are held (`docs/outputs.md`, "Physical data" and "Fixtures in 3D"). Other tubes have neither key.
- **The room** (`room.size` [width, depth], `height`, metres) is optional; Setup draws the floor plan's
  outline from it. (Phase 2's Demo room wrote `{"width", "depth", "height"}`, which is still read.)
- **Scenery** (`scenery`, optional; `scenery.py`): what stands in the room besides its lights, drawn in the 3D views of a room with DMX
  fixtures and in films. It changes nothing that is sent, and is no area that is off limits. A list of at most 200 things:
  `{"kind": "walls"}` (brick walls round `room.size`, seen from inside);
  `{"kind": "box", "at": [x, y], "size": [w, d, h], "up"?, "turn"?, "look"?}`, `at` its middle, `up` metres over the floor, `turn`
  degrees (0: its front towards +y, more: clockwise on the floor plan), `look` `plain` | `stage` | `desk` | `decks` | `speaker` | `wood` | `metal`;
  `{"kind": "truss", "a": [x, y, z], "b": [x, y, z]}`; `{"kind": "person", "at": [x, y], "up"?, "turn"?}` (at most 8, there also
  with People off). What isn't valid is left out. Setup has no page for it: write it in the layout file or send it with `PUT .../layout`
  (a `PUT` without it keeps it, `[]` or null takes it away). All trusses together: at most 400 m.
- **Strips without a mapping** (no tube, or a tube with another LED count) are drawn as a straight line of
  their own (60 LEDs/m, 35 cm apart). The engine and the preview use the same lines.
## Groups (`groups.json`)

Named parts of the room that effects can use:

```json
[{"id": "ring", "name": "Ring", "color": "#3dc6ff", "members": [{"mac": "v-demo-ring", "output": 1}]},
 {"id": "bar", "name": "Bar", "color": "#ffb347", "members": [{"mac": "v-1", "output": 1, "from": 0, "to": 60}]}]
```

- A member is a whole strip, or its LEDs `from`..`to` (`to` not included). A group can't hold the same LEDs
  twice.
- Ids: letters, digits and `- _ . :` (at most 60, never only dots); ids and names are unique. Colours are `#rrggbb` (a default
  is given). At most 64 groups and 512 members per project.
- **Node graphs use them:** the **Group** node gives 1 for the LEDs in a group, and the **Output** node's
  `group` makes an effect light only that group (`docs/node-graph.md`). A graph that names a group the
  project doesn't have lights nothing there; it's not an error.
- The engine passes every strip's group masks to the graphs (`scenes.ROOM["groups"]`), the simulator does the
  same for previews, and the node studio offers the groups of the project on the lights (`GET /api/groups`).
## Controls (`controls.json`)

Named faders and buttons that effects use (Control nodes) and that can do simple things directly. They are
made in Inputs; the whole story (MIDI, Learn, the on-screen controller, actions) is in `docs/inputs.md`.

```json
[{"id": "c-ab12cd34", "name": "Dim", "kind": "fader",
  "bind": {"source": "midi", "device": "nanoKONTROL2", "channel": 1, "type": "cc", "number": 7},
  "action": {"do": "brightness"}, "default": 0.0},
 {"id": "hit", "name": "Hit", "kind": "button", "bind": {"source": "screen", "type": "pad", "number": 0},
  "action": {"do": "play", "fx": "demo-ripples"}, "default": 0.0}]
```

- Ids: letters, digits and `- _ . :` (at most 60, never only dots; one is made if missing); ids and names (case-insensitive)
  are unique. At most 64 controls per project. `default` is 0..1.
- `bind` (or null): `{"source": "midi", "device": name or null (any), "channel": 1..16 or null (any), "type":
  "cc" | "note", "number": 0..127}` or `{"source": "screen", "type": "fader" | "pad", "number": 0..7}`.
- `action` (or null): `{"do": "brightness"}` (faders), `{"do": "play", "fx": id}`, `{"do": "calm"}`,
  `{"do": "flash", "color": "#rrggbb", "level": 0..1}` (colour default `#ffffff`, level default 1; section "Calm"), or
  `{"do": "show_go" | "show_back" | "show_stop"}` (buttons; the Timeline, `docs/timeline.md`), or
  `{"do": "tap" | "tap_half" | "tap_double" | "tap_listen"}` (buttons; `docs/inputs.md`, "Tap tempo").
  A flash that is new or changed is refused (400) unless the project's Calm can be off: `on` is false, a time window
  turns it off, or a show cue has `"calm": false`. A flash saved earlier stays when Calm is turned on later; the
  other controls still save around it.
  A play action must name an effect of the project's library (its own or a built-in one) when saved; on
  reading or importing, one naming an effect that is gone is dropped (the control stays).
- `color` (buttons only, optional): the pad colours on a MIDI controller with a profile, `{"on": "#rrggbb", "off":
  "#rrggbb"}` (both, lower case when saved; `docs/inputs.md` "Controller profiles"). Saving one on a fader is a 400;
  a hand-edited file's fader colour is dropped on reading.
- A control written by hand without an id gets one made from its name (`c-` + 8 hex), the same on every
  read. Unknown keys are kept. A hand-broken file reads as no controls, is refused by the strict check before a
  project goes on the lights, and is kept as `controls.broken-<time>.json` when saved over.
- The engine reads the controls of the project on the lights into its control bus; saving them reloads
  them without restarting the show.

## Calm

Calm is a setting of each project (decided 2026-12-09: a per-project filter, not a limit on the app). A project without the setting reads as Calm on.

```json
"calm": {"on": true, "times": [{"from": "22:00", "to": "02:00", "on": false}]}
```

- **Where:** in `settings.json`. The old form
  `"calm": true | false` reads as `{"on": that, "times": []}`; the next save writes the object. Exports carry it
  (`settings.calm`), imports check it.
- **Format:** `on` is true or false; `times` is a list of at most 4 windows `{"from": "HH:MM", "to": "HH:MM",
  "on": bool}` (local time, minutes `00`–`59`, normalised to two digits). `from` and `to` must differ; a window
  whose `to` is earlier than its `from` passes midnight (22:00–02:00 covers 22:00 to 01:59).
- **Which value applies:** the first window that covers the current time; outside every window, `on`.
  - **A press inside a window** (the sidebar's Calm, a Calm control, `POST /api/calm`) holds until that window
    ends; `on` is unchanged. Outside every window a press sets `on` (saved).
  - **A show cue** with `"calm": true | false` (`docs/timeline.md`) sets it from that cue until the show stops.
    A press during the show takes Calm back from the cue.
  - **The project on the lights:** switching projects switches Calm. Previews of another project (Setup's
    simulator, the Timeline's preview) use that project's own Calm, with the cue before the preview time.
- **GET /api/state** reports `calm` (the value in effect), `calm_on`, `calm_times`, `calm_why` (`"manual"`,
  `"schedule"`, `"held"` or `"show"`) and `calm_until` (epoch seconds when a window or a hold ends, else null).
- **Where it is set:** Settings (the gear) > Calm, below Night: the switch and the windows (`web/app.js`
  `renderCalmForm`) of the project open in the editor. For the project on the lights "Now: on (held until 01:00)" says
  what applies and why; another project is headed "Calm in NAME (not on the lights)" and shows what its previews use.
  The Live banner's link opens it for the project on the lights. A show cue's calm is set in the Timeline's cue
  inspector. An operator's Calm press while a show plays holds until a cue with `calm` is reached or a jump lands in
  another cue's calm section (`timeline.Player.press_calm`).
- **Endpoints:** `GET /api/projects/{id}/calm` gives `{"project", "calm": {"on", "times"}, "now"}`;
  `PUT /api/projects/{id}/calm` `{"on"?, "times"?, "by"?}` saves it (what isn't sent stays; neither is a 400,
  as are bad values; local network only). A hold of the project on the lights ends when its setting is saved.

**With Calm on** everything works as before phase 10:

- No strobes or flashes: Music sync picks only the calm effects of its pool (`calm_look` softens the rest),
  graph time runs at 0.6 and graphs are slew limited (`docs/node-graph.md`), and effects Claude plays are measured
  before they play and run through the limiter (`mcp_limit.py`).
- Shows: every fade lasts at least `MIN_FADE` (0.3 s), touching cuts crossfade, and a jump to a cue with fade 0
  still fades over 0.3 s (`docs/timeline.md`).
- Controls are eased (`docs/inputs.md`).

**With Calm off** nothing is softened:

- Shows: a fade of 0 is a cut, `MIN_FADE` and the crossfade around touching cuts are not applied, a jump to a
  cue with fade 0 is a cut, and Stop with fade 0 cuts back to the mode before.
- Controls arrive unsmoothed: `value` is the raw value, `pressed` is 1 while held (a hit released within one
  frame still shows for that frame), and a brightness fader moves the lights at once.
- Music sync picks from the whole pool.
- A button with the `flash` action draws its colour at its level over every light, with no fade, while held
  (before brightness and Night, which apply on top; not while the lights are off or WLED shows its own look).
  It does nothing while Calm is on, also when Calm turns on while it is held.
- Graphs may strobe: graph time runs at 1 and nothing is slew limited. The node studio's examples include
  "Strobe" (`graphs/flashing/strobe.json`); it is not offered to Claude and is not in any library.
- Claude: `play_effect` plays effects that flash (they are still measured and marked when saved), the limiter
  is off, and NDI effects can be played. `lights_now` and `read_guide` say which applies.

## Strobe limit

`strobe_limit: {"on": bool, "per_second": 1..10}`, beside Calm in the same files, exported and imported with the project.
Missing: off, 3 a second. Broken by hand: **on**, 3. `GET`/`PUT /api/projects/{id}/strobe-limit`; `/api/state` has
`strobe_limit` of the project on the lights, the WebSocket `strobe_held: true` while flashes are held back.

- `strobe.py` (`Limiter.apply`) runs in the render loop after everything that draws, on the picture times brightness and
  Night, right before the outputs. Off: it isn't on the path.
- It counts what comes out: colours as `scenes.to_leds` sends them (overdriven ones back to 1, then the brightness, then gamma).
- **A flash:** a signal rises by a step after it fell by one. Five are counted, each on its own: red, green, blue, the brightest of
  them, and the luminance (WCAG's). **A step** is 10 % as the eye sees it or 10 % of full light, whichever is less. Counted for each
  LED and for the room (the average light of the strips): strips that take turns with darkness between count together, an even
  chase passes. Red, green and blue in turn without darkness are held to N of each, not to N changes in all.
- No signal rises by a step more than N times in any second, nor closer than 1/N s less 0.03 (at most a quarter of 1/N); falls
  always pass. The first flash after a pause passes in the same frame. One that comes too soon is dark until its turn and left out
  if it is over by then. Nothing is ever brighter than the picture, and a blackout is black.
- A strobe 5 % or more under the limit keeps all its flashes. One right at it can lose a tenth to a quarter, as frames come unevenly,
  and up to half of very short flashes at a limit of 1.
- A counter that takes its steps a hair differently can date a slow rise some frames later than the limiter, and so find one flash
  more in a second: about 0.3 % of random programmes, 2 % when the strips change all the time, by one flash, of a light or the room.
- A shutter that only opens and closes (`Fixture.on_off`) opens fully at a small rise, so its openings are 1/N s apart
  (`PixelPlan.apart`). Identify pulses at 0.9 Hz instead of 1.5 under a limit of 1.
- `strobe_held` stays true for 1 s after the last flash held back.
- It limits what Lightshaders draws: not WLED's own effects, a projector's picture, a fixture's own strobe channel held in
  the Patch, or another desk. It is an aid, not a certificate. Films show it, the Timeline's preview doesn't.
- **Moving beams are not counted.** A beam that sweeps past a spot (haze, a wall, a person) is a flash there, and passes of several heads add up. The
  limiter sees the lights' own levels, not where they point: fast pan and tilt can go over N a second at a spot with the limit on.
- 20,000 LEDs cost 2 to 6 ms a frame, 10 on a busy PC.

## Delays

`delays: {"sound_ms": -500..1000, "light_ms": -500..1000}` (whole ms, 0 without): how late the venue's sound is heard and its
light is seen. Same places. `GET`/`PUT /api/projects/{id}/delays`; `/api/state` has `delays` of the project on the lights.

- **Timecode:** the show is drawn `light_ms - sound_ms` ahead of the code (`timeline.Player.lead`); code that
  stands is led as much, so the show then stands that far from it. **Beat:** the clock from
  the microphone, or a tapped one, runs `light_ms` ahead (`audio.Analyzer.lead`), at most half a beat: the microphone hears the sound where it is.
- **Measuring** (`web/venue.js`): clicks from the browser every 0.6 s, then flashes of the lights at the same pace; 4 taps to
  warm up and 16 counted each. With 20 ms of scatter and two stray taps, made-up delays of -50 to 430 ms are found within 17 ms;
  taps that scatter more than 45 ms are refused, and so is an answer more than 80 ms early: it is over 450 ms late, or not tapped to
  the beat. A person taps a little early, about as much both times, so the difference is mostly free from it (10-30 ms of error
  with a real person). The sound card's own delay (`outputLatency`, where the browser tells it) is taken off the sound's.
- `POST /api/delays/test {"on", "project"}` flashes the lights of the project on the lights for 40 s at most (`delays.py`), refused
  while they are off or in Night, under 5 % brightness and with a strobe limit under 2. Fixtures that are CO2 jets by name stay dark in it. `GET /api/delays/clock`: the server's clock,
  which the page compares with its own.

## Shows (`shows.json`)

A project's shows for the Timeline: effect clips on tracks (one per group, or the whole room) and cues. The
format, its limits, how a show renders and plays, and the API are in `docs/timeline.md`.

- At most 32 shows per project, 8 tracks, 400 clips and 200 cues per show, a length of at most 4 h,
  `shows.json` at most 1 MB (UTF-8 bytes as written: one compact show a line). Unknown keys are kept. No id
  is only dots. The store keeps the shows cached until the file changes, so a save cleans only one show.
- A clip names an effect of the project's library (its own or a built-in); a track names a group of the
  project. One that is gone is still valid: it renders dark and the API lists it as missing.
- A hand-broken file reads as its valid shows (as many as fit in 1 MB), is refused by the strict check
  before a project goes on the lights, makes export and duplicate refuse the project with the same message
  (so no show is dropped silently), and is kept as `shows.broken-<time>.json` when saved over.

## Sensors per project

The Kinect's pose (`people.SensorPose`) is read from the sensors file of the project on the lights: `projects/<id>/sensors.json`. Switching
projects switches the pose. Inputs saves it explicitly (`PUT /api/projects/{id}/sensors`): `{"kinect": {"x",
"y", "look_at": [x, y]` or `"yaw"` (degrees, 0 = +x, 90 = +y)`, "mirror"}}`, metres within 1 km; unknown
keys and other sensors already in the file are kept. The
sensor's next report uses the new pose. A file over the limits (more than 8 sensors, over 16 kB) is kept
as `sensors.broken-<time>.json` when a pose is saved over it. An imported project's sensors are held
to the same limits (8 sensors, 16 kB), so its pose can always be saved again; its `kinect` pose (when it
is an object) is checked, with what is missing filled in the way the sensor reads it (the default
position and direction, mirror off; `"mirror": "yes"` is refused, not taken as true); anything else (a
top-level note, another source) is kept as it is.

## The file format (`.roomlights`)

*Export to a file* (in the switcher menu) downloads one JSON document:

```json
{
  "format": "roomlights.project",
  "version": 1,
  "name": "Demo room",
  "exported": "2026-12-03T18:00:00",
  "devices":  [ {"mac": "v-demo-ring", "name": "Ring", "strips": [226], "virtual": true} ],
  "layout":   {"units": "m", "tubes": [ {"tube": 1, "controller": "Ring", "output": 1, "leds": 226, "xyz": [[x, y, z], ...]} ]},
  "fx":       {"custom": [ ...effects... ], "pool": {"demo-ripples": true}},
  "settings": {"location": {...}, "price_area": "SE3", "night": {...}},
  "groups":   [ {"id": "ring", "name": "Ring", "color": "#3dc6ff", "members": [{"mac": "v-demo-ring", "output": 1}]} ],
  "controls": [ {"id": "speed", "name": "Speed", "kind": "fader", "bind": {...}, "action": null, "default": 0.3} ],
  "sensors":  { ... },
  "shows":    [ {"id": "s-evening", "name": "Evening", "length": 180, "loop": true, "tracks": [...], "cues": [...]} ],
  "outputs":  {"osc": [...], "midi": {"feedback": true, "cues": [...]}, "power": [...], "budget": [...]},
  "fixtures": [ {"id": "c-bar4", "name": "LED bar 4", "channels": ["dimmer", "red", "green", "blue"], "cells": 4} ],
  "universes": [ {"id": "u-stage", "name": "Stage", "outputs": [ {"protocol": "artnet", "ip": null, "universe": 0, "address_dropped": true} ]} ]
}
```

- **Coordinates** are metres: `x` along the room, `y` across, `z` below the ceiling (down is positive).
- **Versions:**
  - A file with a newer `version` is refused, with a message saying which version this Lightshaders server reads.
  - An older version goes through `projects.migrate()` (version 1 is the first, so that is a tested no-op
    so far).
- **Unknown fields** are kept, at the top level, per device and per effect, and passed on in the next
  export. **Unknown values** of known fields are not: an effect with a scene, kind or source this version
  doesn't know gets a default one (`glow`, `music`, `album`).
- **A project folder from a newer version of Lightshaders** (a higher `version` in its `project.json`) is listed, but it
  can't be changed or run until Lightshaders is updated.

## Importing

Importing always makes a **new** project. It never overwrites one, and a clashing name gets a number:
"Club (2)".

Each part of the file is validated, and a problem is refused with a readable message:
- strict JSON: no `NaN` or `Infinity`, no numbers too big to hold, no broken text
- types
- unique ids
- LED counts: 1–2000 per strip, at most 8 strips per device (a network device: 4096 and 64), 128 strips and
  20,000 LEDs per project (the layout too)
- coordinates must be finite and within 1 km
- every node graph must hold together
- shapes must be valid (`shapes.py`), and group members must name strips the file's devices have
- controls (still format version 1: a new top-level `controls`, which older files simply don't have)
- shows (still format version 1: a new top-level `shows`, only in the file when the project has shows),
  with the limits of `docs/timeline.md`; a show naming an effect or group the file doesn't have is kept
  (it renders dark). Shows count towards the 5 MB file size, not the 256 kB cap below, so a project with
  large shows may be refused by a phase-4 version of Lightshaders
- outputs (still format version 1: a new top-level `outputs`, only in the file when the project has any), with
  the limits of `docs/outputs.md`
- fixture profiles and universes (still format version 1: new top-level `fixtures` and `universes`, only in the file
  when the project has any), with the limits of `docs/outputs.md`; a DMX fixture that can't be used is kept and named in
  the reply's `notes`, and the fixtures of an export from phases 9-13 get their universes
- effects get the full shape the library expects
- file size: at most 5 MB; sensors, controls and unknown fields together at most 256 kB (the cap a
  phase-3 version of Lightshaders puts on what it doesn't know, so it still opens a file with controls)
- nesting depth: at most 64 levels

Real devices lose their address on import, because the address belongs to the network the file came from.
Lightshaders finds a device again by its MAC. Addresses must be local-network addresses (192.168.x.x,
10.x.x.x and so on), so a project file can never make Lightshaders contact the internet. Loopback,
link-local, multicast and broadcast addresses are refused too.

Network devices, OSC targets and power switches lose theirs both on export and on import
(`"address_dropped": true`), and send nothing until someone types them in. Their address rules are in
`docs/outputs.md`.

Ids are made from the name: lower case, `a-z0-9-`, at most 40 characters (accents are dropped: "Café"
becomes `cafe`). They can't leave `projects/`. `active` and `import` are reserved. Names are
unique: a new, duplicated or imported project gets a number ("Club (2)"), and renaming to a name that is
taken is refused.

## The API

Everything here is local only: requests from the internet get a 403. Bad input gets a 400 with a readable
`detail`, never a 500.

| Call | What it does |
|---|---|
| `GET /api/projects` | `{projects: [summary...], on_lights}` |
| `POST /api/projects` | `{name}` makes an empty project; `{name?, from: id}` makes a copy; `{name?, demo: true}` a new Demo room as it ships. Returns `{..., id}` |
| `POST /api/projects/import?name=` | Body: a `.roomlights` file. Returns `{..., id}` |
| `GET /api/projects/{id}` | Summary, devices, `universes: {used, max}`, `layout_rev`, settings, effects (ids and names), about |
| `PATCH /api/projects/{id}` | `{name}`: rename |
| `DELETE /api/projects/{id}` | Delete. Not the project on the lights |
| `GET /api/projects/{id}/export` | The `.roomlights` file, as a download |
| `GET /api/projects/{id}/layout` | Like `/api/layout`, with lines for unmapped strips; per strip also `mac`, `output`, `mapped` and `shape`, for a DMX fixture `mount` and `fx`, plus `room` and `groups` |
| `POST /api/projects/{id}/devices` | `{name, strips: [LEDs, ...]}`: add a virtual device. With `protocol` and its fields, an Art-Net or sACN one (`docs/outputs.md`) |
| `DELETE /api/projects/{id}/devices/{mac}` | Remove a device |
| `PATCH /api/projects/{id}/devices/{mac}` | `{name?, strips?}`: rename; new LED counts (virtual and network devices). A network device's other fields too |
| `POST /api/projects/{id}/devices/{mac}/move` | `{to}`: its place in the show order |
| `POST /api/projects/{id}/devices/scan` | `{found: [{mac, name, ip, strips, leds, in_project}]}`: WLED controllers on the network. Changes nothing |
| `POST /api/projects/{id}/devices/real` | `{mac}`: add a controller the last scan (within 60 s) found |
| `PUT /api/projects/{id}/layout` | `{room?, tubes: [{mac, output, shape, mount?} or {mac, output, xyz, mount?}]}`: save the mapping; strips left out are unmapped, a fixture without `mount` keeps the one it has (`{}` or `null` removes it) |
| `PUT /api/projects/{id}/groups` | `{groups: [...], rev?}`: save the groups -> `{groups, rev}`. `GET` answers `{project, groups, rev}`. 409 if they were saved since `rev` (`docs/assistant.md`) |
| `GET /api/projects/{id}/groups/uses` | The budgets and power switches that use each group (`docs/outputs.md`) |
| `GET /api/groups` | The groups of the project on the lights (for the node studio) |
| `GET /api/projects/{id}/controls` | `{project, controls, rev}` |
| `PUT /api/projects/{id}/controls` | `{controls: [...], rev?}`: save the controls. 409 if they were saved since `rev` |
| `GET /api/projects/{id}/sensors` | `{project, sensors, pose}` (`pose`: where the Kinect is taken to be, `{x, y, yaw, mirror}`; the default pose when none is saved) |
| `PUT /api/projects/{id}/sensors` | `{sensors: {kinect: {x, y, look_at or yaw, mirror}}}`: save the pose |
| `GET /api/controls`, `POST /api/controls/learn`, `DELETE /api/controls/learn`, `POST /api/controls/screen` | Live values, Learn, the on-screen controller (`docs/inputs.md`) |
| `GET /api/midi`, `PUT /api/midi`, `POST /api/midi/fake` | MIDI devices on this computer; the fake backend (`docs/inputs.md`) |
| `GET/PUT /api/projects/{id}/outputs`, `POST /api/outputs/test`, `POST /api/outputs/power/{id}`, `GET /api/outputs/status` | OSC, MIDI cues, power switches and budgets (`docs/outputs.md`) |
| `GET /api/fx/{id}/ledshader`, `POST /api/fx/import` | One effect as a `.ledshader` file (`docs/inputs.md`) |
| `GET/PUT /api/projects/{id}/calm` | The project's Calm, `{on?, times?}` (section "Calm") |
| `POST /api/projects/{id}/frame` | `{fx, client}`: that effect simulated on the project's layout, with the project's own Calm. Read-only, nothing is sent |
| `GET/POST /api/projects/{id}/shows`, `GET/PUT/DELETE /api/projects/{id}/shows/{sid}`, `POST /api/projects/{id}/shows/frame` | The Timeline's shows and their simulated preview (`docs/timeline.md`) |
| `POST /api/show/play`, `/go`, `/back`, `/pause`, `/stop` | The show on the lights (`docs/timeline.md`) |
| `POST /api/projects/active` | `{id, confirm: true}`: run that project on the lights |

`/api/state` has `project: {id, name}`, the project on the lights, and its Calm: `calm`, `calm_on`, `calm_times`,
`calm_why`, `calm_until`.

## Locate

Locate lights one strip (or part of one) of the project on the lights on the real LEDs, so a person can see
which physical strip a device's output drives. Setup's Locate buttons call it.

`POST /api/locate` (local only) `{"project", "mac", "output", "from"?, "to"?, "by"?}`: `output` is the strip,
counted from 1; `from` and `to` are LED indexes on it, `to` excluded (default: the whole strip). For 20 s
those LEDs show a steady lime (`#c6ff3d`) at 40 % and every other LED shows 15 % of its frame; it fades in
and out over 0.3 s. A DMX fixture shows white at full instead (times the brightness): 40 % is a few steps of a
dimmer, too little for a halogen lamp or for work lights. A new call replaces the one before and starts the 20 s again. `DELETE /api/locate`
ends it early. Both answer `{"locate": …}`.

- **409** with a readable `detail`: the project isn't on the lights ("Run it on the lights first: …"), the
  lights are off, Night keeps them dark, or they are still coming back from Night; or the fixture's profile has no
  dimmer or colour channel (it has yet to be chosen in Outputs > Patch).
- **400**: hostile input, a device the project doesn't have, a strip it doesn't have, or LEDs outside the
  strip.

The overlay goes after the look and the layers and before brightness and the outputs, so every output, the
live preview and Setup's simulated preview of that project show it; in WLED's own mode the rest is dark. The WebSocket's `live`
message has `locate`: `{"project", "mac", "output", "from", "to", "until"}` (`until`: Unix time) or null. The
log says "located strip 2 of Beam north" or "located LEDs 10-39 of strip 2 of Beam north"; it is not the lights'
last change (the activity line and `lights_now` keep what was chosen before). A locate's fade-out never carries over
into the next project on the lights.

## The simulator

`sim.py` renders an effect on any project's layout for the Setup preview.
- **Node graphs** go through `graph.frame`, the same as the node studio's preview.
- **Built-in scenes** run in a `scenes.Show` of their own per browser tab, fed a synthetic beat.
- **The live lights are never touched.** The scenes are built inside `scenes.using_room(...)`, a
  per-thread override of the room, so `scenes.ROOM` (what the lights use) stays as it is.
- **Data effects** (weather, prices and so on) can't be previewed there yet.
- **The live lights come first.** A preview that took *c* ms to render is served again from its last frame
  until 3*c* ms have passed, and the browser spaces its requests by 3x the response time (backing off to
  1.5 s when Lightshaders can't be reached). A big project previews at a lower rate instead of crowding the
  render loop.
- **The preview never changes the lights,** also for the project on the lights; Setup always says so.

## The Demo room

`demo/` is generated by `python -s tools/make_demo.py`, and the output is deterministic. A new installation gets a copy of it as `projects/demo/`, and **New Demo room** makes another. It is a made-up small club, a cellar of
10 x 8 m and 3.6 m high: a low stage with a DJ booth at the back wall, a dance floor and a bar.
- 20 LED tubes: eight standing behind the DJ, eight in two zigzags under the ceiling, four lines across the booth's front (virtual)
- a strip along the bar on an Art-Net controller ("Bar node", 120 GRB LEDs)
- 27 DMX fixtures on two Art-Net universes: four spots, four washes and two beams (moving heads that effects may aim), four pars, four
  uplights, two blinders, two strobes, two smoke machines, a hazer and two CO2 jets, most of them with profiles of its own
- scenery (above): walls, stage, booth, decks, loudspeakers, two trusses, the bar, and somebody working at each
- eleven groups; the first eight hold every light once, the others are parts of the moving heads
- the example node graphs as its effects, and ten made for this room (short HLSL functions in Code nodes; three aim the heads)
- two controls, Speed (on-screen fader 1) and Accent (pad 1), and an effect played with them ("By hand")
- a show, "Club night" (240 s, looping): a track per part of the room, and cues with two holds, so GO can be tried at once
- palettes, five looks and a cue list, "Night", on a page of playbacks
- an OSC target ("This computer", port 7000) and a power budget for the whole room (5 V, 60 A). Its strobe limit is on, 3 a second

The controller, the universes and the OSC target have the address 127.0.0.1, this computer, so nothing goes out on the network;
the rest is virtual. Nothing in it starts a strobe channel, a smoke machine or a CO2 valve, and no light in the show flashes more than
3 times a second. Running the script again puts the Demo back the way it ships. A Demo room that somebody
already has stays as it is; **New Demo room** in the project menu makes a new one beside it.

