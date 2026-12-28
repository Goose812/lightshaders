# Node graphs: design effects from scratch

A node graph is an effect built like an Unreal material: nodes (inputs, math, noise, colour)
wired into one **Output** node that gives every LED its colour, every frame. The server
evaluates graphs (`graph.py`, numpy, all LEDs of a strip at once); the site edits them
(`web/graph.js`, a node editor). This file is the contract between the two.

## Coordinates: UV or world

- **UV** = position along the tube, like a texture coordinate on a 1D strip:
  `u` 0..1 from the tube's start to its end, plus the LED's `index` and the `tube` number.
  No spatial meaning: every tube gets the same pattern along its length.
- **World** = where the LED really hangs (`mapping/layout.json`), in metres, measured from the
  graph's **origin**. Default origin: the centre of the room at the ceiling. Axes: x along the
  beams, y between them, z down from the ceiling (z is partly modelled; prefer x/y).

The Output node's `space` setting (`"uv"` or `"world"`) decides what the generic
**Coordinates** node returns: `(u, tube/(tubes-1), 0)` in UV space, or the LED's position
relative to the origin in world space. The explicit **TexCoord (UV)** and **World Position**
nodes are always available too.

## Graph JSON

```json
{
  "version": 1,
  "nodes": [
    {"id": "n1", "type": "time",   "x": 40,  "y": 80,  "params": {}},
    {"id": "n2", "type": "sine",   "x": 260, "y": 80,  "params": {"period": 2.0}},
    {"id": "out", "type": "output", "x": 520, "y": 80,
     "params": {"space": "world", "origin": "room-centre", "origin_xyz": [0, 0, 0]}}
  ],
  "links": [
    {"from": ["n1", "time"], "to": ["n2", "x"]},
    {"from": ["n2", "result"], "to": ["out", "brightness"]}
  ]
}
```

- `id`: unique per node, 1-40 characters from `A-Z a-z 0-9 _ -` (the editor makes `n12`; other
  ids are rejected). `type`: a node type from the schema. `x`/`y`: editor position (pixels,
  ignored by the server). `params`: an object of values for the node's params (missing = default;
  anything but an object is refused). `version`: 1 (missing = 1; a newer one is refused with "made by
  a newer version of Lightshaders"). Other
  top-level fields (`name`, `description`, `comments`) are kept but ignored by the server.
- `links`: `from` = `[node id, output pin name]`, `to` = `[node id, input pin name]`. An input
  pin takes at most one link; an output pin can feed many. An unlinked input uses its
  `default` (or, if the node has a param of the same name, that param's value - this is how
  Unreal's "constant when unconnected" works).
- Exactly one node of type `output`. No cycles (state lives inside stateful nodes, not loops).
- Limits: at most 96 nodes and 192 links. Unknown types, bad pins, cycles or wrong limits:
  the server rejects the graph with a readable message (HTTP 400).
- **Cost budget**: every node has a rough cost per frame (Noise = octaves x 2^dims, Noise kind
  voronoi and Voronoi = 3^dims, anything else 1; a node whose value is the same for every LED,
  e.g. noise of time, costs 2 % of that). 1 unit ~ 0.15 ms per frame over about 2300 LEDs. Only
  the nodes that feed the Output count. Above 100 units (~15 ms of the 25 ms frame) the graph is
  rejected: "too heavy for the lights: about N ms a frame", on its heaviest node. The examples
  cost 6-37 units. On the lights a runtime guard backs this up: if the median of a strip's first
  40 frames is over 4 ms, that strip stops evaluating, shows the dim fallback and reports
  "too slow for the lights" as its error. The same happens at any later time, when frames
  over 6 ms add up to 0.2 s of the strip's own CPU time (a busy PC alone doesn't count).

The Output node: inputs `color` (vec3, linear 0..1 per channel, "perceptual" like the other
scenes: the engine applies LED gamma later) and `brightness` (float, default 1). The LED gets
`color * brightness`; NaN becomes 0, +inf 16 (an overflow is as bright as it gets, not black),
the result is clipped to 0..16, and values above 1 keep their hue. Params: `space` (`uv` |
`world`), `origin` (`room-centre` | `custom`), `origin_xyz` (metres, used when origin is custom),
`group` (a group id, default `""`): empty = every LED, exactly as before (bit-identical frames);
a group id = only that group's LEDs light, the rest is black; an id the project doesn't have =
everything black (see Groups below).

### Calm mode and graphs

Calm means: effects are calm, spatially clear, no blinking (no LED jumping more than 30 %
in 0.1 s). It is a per-project setting (`docs/projects.md` "Calm"). While the project's Calm is
on, every graph gets, without changing the graph (with Calm off none of this applies: time runs at 1, nothing is
slew limited, snares and drops fire, and the Calm node is 0):

- **Slower clock**: Time.time, Time.beats, Beat Clock ages and the `auto` time inputs run at
  0.6x, like the built-in spatial scenes. Beat, Hits and Music still follow the real music.
- **Slew guard**: no LED may brighten faster than 2.5 per second (25 % of full per 0.1 s) or
  dim faster than 2 per second (full to dark in 0.5 s). Colours keep their hue while limited. This makes any graph calm-safe.
- Snares and drops never fire (Hits, Beat Clock), like the built-in scenes.
- The **Calm** node (1 in calm mode) is still there to tone a graph down further.

### Live edits

Every edit on the lights rebuilds the effect. The new one carries on from the old one instead of
restarting at t = 0: if the previous graph of the same look on the same tube rendered less than
1.5 s ago, it takes over its clock, beats and the calm slew state, and the memory of each
stateful node (Trail, Smooth, Hits, ...) whose id and type are unchanged.

### Groups

A project can have groups (made in Setup, `docs/projects.md`): named sets of whole strips or LED
ranges. Graphs use them in two ways:

- The **Group** node (Coordinates) gives `mask` = 1 for the LEDs in its `group` and 0 elsewhere.
  Empty `group` = 1 everywhere. An id the project doesn't have gives 0 everywhere, not an error: a
  graph saved in one project still runs in another. Multiply a colour or a brightness by it; two
  Group nodes give two parts of the room their own colour. The mask is static (evaluated once per
  strip, costs nothing per frame).
- The **Output**'s `group` param lights only that group (above).

Where the masks come from: `scenes.ROOM["groups"]` (the engine sets it for the project on the
lights; the simulator passes its project's through `scenes.using_room(positions, groups)`) =
`{group_id: [mask or None, ...]}`, one entry per strip in show order, a mask being a float array of
that strip's LED count (1.0 in the group, 0.0 elsewhere), None = no LED of that strip. Missing or
None = no groups. Each strip's evaluation sees `ctx.groups = {group_id: mask at its LEDs}` (strips
with None: zeros; LEDs past a short mask: 0; NaN/inf are cleaned to 0..1). A graph scene reads the
masks when it is built: after changing `ROOM["groups"]` the show must be rebuilt to pick them up.
`graph.frame(..., groups=None)` and `graph.previews(..., groups=None)` take the same shape for the
positions they are given; None = the live room's groups when those positions are the live room's
(the same list or the same arrays), else none. The studio's per-client cache keys on a
fingerprint of the masks, so changed groups (even arrays edited in place) rebuild the preview.

### Controls (phase 4)

A project can have named **controls** (made in Inputs, `docs/inputs.md`): faders and buttons, played with a
MIDI controller or the on-screen controller. Graphs read them through two Input nodes:

- **Control** (param `control`, a control id; `""` = none): `value` follows the control smoothly (a fader
  rises and falls in about 0.15 s, so a jerky fader never makes the lights jump), `pressed` eases 0..1
  over 0.2 s (smoothstep) while a button is held (a fader: while it is past half-way), and `raw` is the
  unsmoothed 0..1 for people who want their own Smooth. Before any input it gives the control's
  `default` (0 unless set). A control the project doesn't have gives 0 on every output, not an error, so
  an effect from another project still runs (and the studio shows "(not in this project)").
- **MIDI In** (params `channel` 0..16, 0 = any; `type` `cc` or `note`; `number` 0..127): one MIDI message
  straight from any device turned on in Inputs, without making a control. `value` = the cc value or the
  note's velocity / 127 (0 after a note-off), smoothed like a control; `pressed` eases in while a note is
  held (a cc: while it is 64 or more). 0 until a message arrives. A short hit still gives a full, soft
  pulse (the press is latched). MIDI In reads the live bus, so in the preview of a project that isn't on
  the lights it reads 0 (a Control node there gives its default).

Both are uniform (the same for every LED), cost nothing per LED and are read every frame (a graph
playing on the lights sees a new value within a frame plus the smoothing; nothing is rebuilt).

Where the values come from: `graph.CONTROLS`, which the engine sets once per frame to the control bus's
snapshot (`controls.py`): `{"controls": {id: (value, pressed, raw)}, "midi": {(channel or 0, "cc" |
"note", number): (value, pressed)}}`. With none (tests, a bare `previews` call) every control reads 0,
so frames are deterministic. Each strip's evaluation sees `ctx.controls` and `ctx.midi`.
`graph.frame(..., controls=None)`, `graph.previews(..., controls=None)` and `GraphScene(...,
controls=None)` take a fixed snapshot of the same shape instead of the live bus: the simulator passes
`controls.defaults_snapshot(project controls)` for a project that isn't on the lights, so its preview shows
each control at its default. The studio's preview and the simulator of the project on the lights read the
same bus as the lights. A graph without these nodes is bit-identical with or without a bus.

## Value types and broadcasting

Pin types: `float`, `vec2`, `vec3`, `color` (= vec3, shown as colour in the editor). Their
colours in the editor (schema `types`): float `#7ec850`, vec2 `#3fb8a9`, vec3 `#e8c43a`,
color `#ff7ab8`.
Every value is either **uniform** (the same for every LED: time, bass, an album colour) or
**per-LED** (anything derived from coordinates). Broadcasting is automatic, like Unreal:
a float into a vec3 pin is splatted to (f, f, f); math between vec2 and vec3 is an error
unless one side is a float. Component nodes (Mask, Append, Break) convert between sizes; Make Vector builds a vec3 from
three floats x, y, z (the opposite of Break).

## Aim: effects that point moving heads
A graph may have one **Aim** node beside its Output. `point` (vec3) is metres from the origin, as Position gives it, whatever `space` says; `amount` (0..1) is how
much: 0 = the way the head normally points. It is worked out once per head, not per LED: Position, Coordinates and Group give the head's own place, and `tube` in
TexCoord its number, so heads can move apart. A Code node in front of it sees `tube` 0 for all of them. It follows the effect's clock and the music as the colours do.

Only heads with "Effects may aim this head" on in the Patch follow it, and looks and the programmer win over it. On a group (a layer, a track in a show) the effect turns that group's heads only. Heads turn at their own top speed, a third of it with Calm on. The nodes
in front of Aim count towards the graph's cost. A graph without the node costs nothing extra. If the node fails, the heads go back and the colours go on (the server's log says why).

## Inputs available to graphs

| Node | Outputs | Notes |
|---|---|---|
| Time | `time` (s), `beats` (song beats, fractional), `progress` (0..1 through the song) | see below |
| Speed Clock | `time` (s) | grows by its `speed` input every second, so a fader can change the speed with no jump |
| Beat | `phase` (0..1 within the beat), `bar_phase` (0..1 within 4 beats), `count` | |
| Beat Clock | `age` (s since the trigger), `index` (triggers so far), `random` (0..1, new per trigger), `fade` (1 -> 0 before the next trigger is due) | params `source` beat/bar/kick/snare, `every`, `listen` |
| Music | `level`, `bass`, `mid`, `high`, `smooth`, `bpm` | 0..1 except bpm; param `listen` music/mic |
| Bands | `band` (one of 16 spectrum bands, param `index`) | param `listen` |
| Hits | `kick`, `snare`, `hat`, `drop`, `beat` | envelopes: rise over `attack` s (default 0.1, smooth), fade to 10 % over `decay` s; param `listen` |
| Album Colour | `color` (param `index` 0..4), `count` | the song's palette (or the FX's colours) |
| Palette | `color` from input `x` (0..1 around the palette) | param `blend`: `smooth` (default) or `album` |
| Calm | `calm` (0/1) | lets a graph tone itself down in calm mode |
| Person | `distance` (m, on the floor plan, per LED), `position` (vec3: the person's x, y and each LED's own z), `present` (0..1), `speed` (m/s), `count` (people here) | param `index` 0..3; see below |
| Hand | `present` (0..1), `x`, `y`, `pinch`, `open` (0..1), `angle` (-1..1), `gesture` (0..1), `position` (vec3: the hand's point in the room), `distance` (m, on the floor plan, per LED) | params `hand` slot 0/slot 1/left/right, `gesture`; see below |
| Control | `value` (0..1, smoothed), `pressed` (0..1, eased), `raw` (0..1, unsmoothed) | param `control` (a control of the project); see Controls below |
| MIDI In | `value` (0..1, smoothed), `pressed` (0..1, eased) | params `channel` (0 = any, 1..16), `type` cc/note, `number` 0..127; see Controls below |

- **Time.time** = seconds since the effect started (0.6x in calm). **Time.beats** = the music's
  own beat count + beat phase from the feature dict (so `frac(beats)` = Beat.phase and it agrees
  with Hits), smoothed so it never jumps or runs backwards: when the count restarts (new song, mic
  on/off) it re-locks within a beat without a jump. In calm it advances at 0.6x of that (and so
  no longer lines up with Beat.phase).
- **Beat Clock** gives tempo-independent "one thing per kick": `radius = age x speed` is a ring
  that leaves the centre on every kick. `age` counts graph seconds (0.6x in calm) and starts at
  1000 (long ago) until the first trigger; `bar` = every 4th beat; `every` 2 = every other one.
  `fade` is 1 after a trigger and eases to 0 between 60 % and 95 % of the expected gap to the next
  one (from the tempo, in real seconds): multiply the ring by it so it is gone before the clock
  resets, instead of snapping off. **Ring** fades in while its radius is below one `width`, so a
  ring born at radius 0 emerges instead of popping on.
- **Palette**: `smooth` = plain blends between the palette's colours (same order as the album
  gradient), keeping their brightness - calm whatever drifts through it. `album` = the cover's
  own gradient (the old behaviour), which holds each colour and dips darker between colours far
  apart in hue: a LED drifting through a dip blinks.

Music values come from the same feature dict as the built-in scenes (synthetic beat at the
song's tempo while `LISTEN` is off; the microphone when listening is on).

Every sound node (Beat, Music, Bands, Hits, Beat Clock) has a `listen` param: `music` (default,
the feed above) or `mic` (always the microphone, whatever `LISTEN` says: the mic analyzer's
features, with hits counted per frame from its kick/snare/hat/drop/beat counters; calm drops snares
and drops the same way). `engine.py` sets `graph.MIC` to a function returning those features; with
no mic it is silent (zeros), never an error. In an installation without a music service, `music` is the chosen
microphone as well while one is open (`Analyzer.is_music`, `sound.py`). Mic values are live and can be jumpy.

**Person** (`people.py`): who is under the lights, from a sensor (`API.md`, "Connect a sensor") or
simulated: in the studio's 3D preview, *Add a person* puts one on the floor (drag the ring, arrow keys move a
focused one, Delete removes it) and *Walk around* adds one more who walks a slow loop by itself (in
the lowest free slot; dragging them takes over and they stay where dropped). A real
sensor feeds the same list, so graphs don't change: `tools/kinect_sender.py` runs on the PC the Azure
Kinect is plugged into (download it from `http://<Lightshaders PC>:8080/kinect_sender.py`, which fills in the
server's address; needs the Azure Kinect SDK and numpy). It finds the floor and learns the empty room
by itself; anything 35 cm higher than the room and at least 1 m tall is a person. It sends them as
metres forward/right of the camera, and the project's `sensors.json` says where the camera stands (`x`, `y`,
and `look_at` or `yaw`, `mirror`). Sensor people have their own slots next to the simulated ones,
show as fixed white rings in the studio, and leave 1.5 s after the reports stop. A Shelly mmWave
sensor needs no sender: the server reads it itself (`shelly.py`, `docs/inputs.md`).
- Up to 4 people, each in a stable slot (`index`): a new arrival takes the lowest free slot and
  keeps it until faded out, so `index` 0 never jumps to someone else.
- Positions are layout metres, smoothed (0.25 s), and may be up to 1 m outside the tubes' floor
  plan. `present` eases 0 -> 1 in 0.6 s on arrival and back to 0 in 1.2 s on leaving; when
  nobody is in that slot the node keeps the last position (room centre if never seen), so
  `distance x present` fades out where the person stood instead of jumping.
- `distance` is horizontal (x, y only), so a sloping tube's nearest LED is the one straight above.
  For a spotlight: `Person.distance -> Remap (0..1.5 -> 1..0) x Person.present -> brightness`.
- Simulated people leave by themselves after 15 min without an update, and the studio removes
  them when it closes, so none linger on the lights.

**Hand** (`hands.py`, `docs/inputs.md` "Hands"): a hand in front of a browser's camera (Inputs › Camera; tracking
runs in that browser, which sends only the hand's numbers over `/ws/hands`). `engine.py` sets `graph.HANDS` once a
frame to the hub's snapshot of the project on the lights (`{"on", "room", "slots": [slot 0, slot 1]}`, each slot
`None` or `{"hand", "present", "seen", "gesture", "v": {values}, "raw": {values}}`), and to `None` while no camera is
on and no hand is fading out, so without a camera the node reads absent and nothing else runs.
- `hand`: `slot 0` is the first hand seen, `slot 1` the second; each keeps its slot until it has left. `left` and
  `right` pick by side (the most present one if MediaPipe reports two of a side).
- `present` eases 0 -> 1 over 0.2 s as the hand arrives and back as it leaves. `x`, `y` 0..1 across the picture
  (`x` mirrored, `y` 0 = the top), `pinch` 0 (apart) .. 1 (thumb and index touching), `open` 0 (fist) .. 1, `angle`
  -1..1 (roll). With Calm on these are eased like a control's value (the hub does it); with Calm off only a light
  ease (1/30 s) against the browser's 30 messages a second. When the hand leaves, every value stays where it was (x and y 0.5 if never seen), so `distance x present`
  fades out where the hand was.
- `gesture` is 1 while the chosen `gesture` param is held: a built-in name (`closed_fist`, `open_palm`,
  `pointing_up`, `thumb_up`, `thumb_down`, `victory`, `iloveyou`) or a trained one (`g:<id>`, from the project's
  `hands.json`); with Calm on it eases in and out over 0.2 s (smoothstep). Empty or `none` gives 0. A built-in name
  also matches while a trained gesture is recognised over it (the message's `builtin`, `hands.matches`). The param type
  `gesture` is a picker in the editor (the built-in gestures, then the trained ones of the project on the lights).
- `position` is a uniform vec3, the hand's point in world metres: the picture mapped onto the room rectangle
  (`hands.json` `room` `{x0, y0, x1, y1, z}` in layout metres: the picture's left edge at `x0`, its top at `y0`;
  by default the layout's bounds 1.5 m below the ceiling). Unlike Person, its z is the rectangle's height, not
  each LED's own. `distance` is horizontal (x, y only), like Person's: `Hand.distance -> Remap (0..1 -> 1..0) x
  Hand.present -> brightness` is a pool of light that follows the hand along the tubes.
- A snapshot that makes no sense (missing keys, NaN, an odd room) reads as no hand or the default room, never an
  error.

## Node schema (served by `GET /api/nodes`)

The editor builds its palette from this list; it never hard-codes node types.

```json
{
  "version": 1,
  "categories": ["Input", "Coordinates", "Math", "Trig & Waves", "Noise", "Colour", "Vector", "Utility", "Output"],
  "types": {"float": {"color": "#7ec850"}, "vec2": {"color": "#3fb8a9"}, "vec3": {"color": "#e8c43a"}, "color": {"color": "#ff7ab8"},
            "group": {"color": "#b48cff", "param": true}},
  "nodes": [
    {
      "type": "add", "title": "Add", "category": "Math",
      "description": "A + B (+ C ... : add pins with +)",
      "keywords": ["plus", "sum", "+"],
      "inputs":  [{"name": "a", "type": "any", "default": 0}, {"name": "b", "type": "any", "default": 0},
                  {"name": "c", "type": "any", "default": null}, "... d, e, f, g ...",
                  {"name": "h", "type": "any", "default": null}],
      "outputs": [{"name": "result", "type": "same"}],
      "params":  [{"name": "a", "type": "float", "default": 0, "step": 0.01},
                  {"name": "b", "type": "float", "default": 0, "step": 0.01},
                  {"name": "pins", "type": "int", "default": 2, "min": 2, "max": 8, "hidden": true}],
      "stateful": false,
      "variadic": {"param": "pins", "min": 2, "max": 8},
      "hotkey": "a"
    },
    {
      "type": "noise", "title": "Noise", "category": "Noise",
      "inputs":  [{"name": "position", "type": "vec3", "default": "coords"}, {"name": "scale", "type": "float", "default": 1}],
      "outputs": [{"name": "result", "type": "float"}],
      "params":  [{"name": "kind", "type": "enum", "options": ["value", "gradient", "voronoi"], "default": "gradient"},
                  {"name": "octaves", "type": "int", "min": 1, "max": 6, "default": 3},
                  {"name": "scale", "type": "float", "min": 0, "max": 20, "default": 1},
                  {"name": "seed", "type": "int", "min": 0, "max": 9999, "default": 0}],
      "stateful": false
    },
    {"type": "reroute", "...": "...", "compact": true, "hotkey": "r"}
  ]
}
```

- Pin `type` may be `any` (accepts float/vec2/vec3) with output `same` (the widest input size).
- Input `default` may be a number, a list, `"coords"` (unlinked = the Coordinates node's value)
  or `null` (an optional pin: unlinked = ignored).
- Param `type`: `float` | `int` | `bool` | `enum` | `color` (hex string) | `vec3` (list) | `string` |
  `group` (a group id: a string of at most 60 characters from `A-Z a-z 0-9 _ . : -`, or `""` for all
  LEDs). Optional `min`, `max`, `step`, `options`. Validation accepts any well-formed group id, also
  one the project doesn't have; anything else (other characters, spaces, newlines, longer, not a
  string) is a 400. `types` lists `group` with `"param": true`: a param type only, no pin carries it.
- `stateful: true` marks nodes that remember the previous frame (Trail, Smooth, Hits, Slew Limit,
  Envelope, Sample & Hold, Beat Clock).
- Param `hidden: true`: not shown as a normal field (the variadic `pins` param).
- `variadic: {"param": "pins", "min": 2, "max": 8}` (on add, multiply, min, max): `inputs` lists
  all 8 pins `a`..`h`; a node uses the first `params.pins` of them (missing = 2, so old graphs
  are unchanged; the editor shows +/- pin controls). Pins `c`..`h` have `"default": null`: an
  unlinked one is ignored (not 0). `a` and `b` keep their params/defaults. The op reduces over
  `a`, `b` and the linked extra pins. A link to a pin past `pins` is an error.
- An input whose `default` is `null` outside variadic nodes is optional the same way (Linear
  Gradient's `direction`: unlinked = use the `angle`).
- `hotkey` (one character): Unreal-style hold-key-and-click spawn. `1` constant, `3` vector,
  `v` colour, `s` parameter, `a` add, `d` divide, `m` multiply, `l` lerp, `o` one_minus,
  `e` power, `i` if, `n` normalize, `p` panner, `u` texcoord, `r` reroute.
- `compact: true` (reroute): drawn as a small dot with one in and one out pin.

## Nodes added in round 2

| Node | Inputs -> outputs | Notes |
|---|---|---|
| Sphere Mask | `position` (coords), `centre` vec3, `radius`, `hardness` -> `mask` | Unreal: `saturate((1 - d/radius) / (1 - hardness))`, d = 3D distance |
| Box Mask | `position` (coords), `centre`, `extent` (half size, vec3), `falloff` -> `mask` | Unreal BoxMask-3D: 1 inside, 0 at `falloff` outside |
| Linear Gradient | `angle` (turns, 0 = +x) or `direction` (vec2) -> `gradient` | 0..1 across the room's bounds along the direction (world positions) |
| Slew Limit | `value`, `rise`/s, `fall`/s -> `result` | never moves faster than that; stateful |
| Envelope | `trigger` -> `envelope` | on each rise of trigger above 0.5: smooth rise over `attack` s, smooth fall to 0 over `decay` s; per LED too |
| Sample & Hold | `value`, `trigger` -> `result` | keeps the value seen at the last rise of trigger above 0.5 |
| Switch | `index`, `in0`..`in3` -> `result` | floor(index) clamped 0..3 |
| Beat Clock | (params `source`, `every`) -> `age`, `index`, `random`, `fade` | see above |

## Nodes added in phase 3

| Node | Inputs -> outputs | Notes |
|---|---|---|
| Group | (param `group`) -> `mask` | Coordinates. 1 in the group, 0 elsewhere; empty = 1 everywhere; unknown id = 0 everywhere (see Groups) |

Output gained the `group` param (empty default = unchanged).

## Nodes added in phase 4

| Node | Inputs -> outputs | Notes |
|---|---|---|
| Control | (param `control`) -> `value`, `pressed`, `raw` | Input. A control of the project; unknown id = 0 (see Controls) |
| MIDI In | (params `channel`, `type`, `number`) -> `value`, `pressed` | Input. One MIDI cc or note from any device turned on (see Controls) |

A new param type, `control` (a control id, `""` = none, the same characters as a group id), is listed in
the schema's `types` like `group`: `{"color": "#4fd1c5", "param": true}`, a param type only, never a pin.

Also: Noise has a `seed` (0..9999; 0 = the old pattern). Calmer defaults: Hits `attack` 0.1 s,
Pulse Train `attack` 0.25, Wave `softness` 0.2, Palette `blend` smooth (graphs that set a value
keep it).

## Video / Image (`media.py`)

| Node | Inputs -> outputs | Notes |
|---|---|---|
| Video / Image (`media`) | `uv` (vec2, optional), `time`, `scale`, `rotate` -> `color`, `luminance` | Input. Every LED takes the colour of the picture where it hangs; no file, or one this server doesn't have = black |

- **Where the picture is.** `mapping` room (default): laid over the tubes' floor plan seen from above, width along
  x, top at y = 0. `fit` cover fills it and crops, contain shows the whole picture, stretch ignores its
  proportions. `mapping` tubes: the width runs along every tube (u 0..1) and each tube is one row. A wired `uv`
  (0..1 across and down) replaces both, e.g. World Position -> Append (x, z) -> scaled and moved to 0..1 for a
  picture seen from the side.
- `scale` 2 = twice as large, `rotate` in degrees (clockwise on the map), `offset_x` / `offset_y` in metres (tubes
  and uv: parts of the picture), `flip` = mirrored left to right. `edges`: outside the picture it is mirrored,
  repeated or black.
- **Time.** `speed` (negative = backwards), `start` (seconds in). `loop`: blend fades the last second into the start,
  bounce plays back and forth, cut jumps, once plays from when the effect comes on and stops at the end. A wired `time` (seconds) drives it, e.g. a
  Control for scrubbing; it is one value for all LEDs. Calm mode plays at 0.6x like everything else.
- **Softness.** `smooth` (seconds, default 0.3) makes the LEDs follow cuts and flicker gradually; `blur` 0..1 softens
  the picture (1 = an eighth of its width).
- Files are decoded once, in a process of their own below normal priority, to at most 128 pixels and 20 frames a
  second, the first 180 s. They are kept in `media/` (not in git); the original isn't. Cost: 8 units (1.2 ms).
- The id comes from the file's content (`m-` + 16 hex digits). A `.ledshader` or project export carries the id, not the
  file: upload the same file on the other Lightshaders server and the effect finds it.
- In the editor: the + on the node uploads a file, or drop one on the canvas.
- `GET /api/media`, `POST /api/media?name=` (the file as the body), `GET /api/media/{id}/thumb`, `DELETE /api/media/{id}`
  (409 while saved effects use it, unless `?force=true`). Local network only.

**NDI** (`ndi`, `ndi.py`): live video from any NDI source on the network (Resolume, TouchDesigner, OBS, a camera), with
the same mapping, `blur` and `smooth` (default 0.15) as Video / Image; inputs `uv`, `scale`, `rotate` -> `color`,
`luminance`. The param `source` is the source's full name, `GET /api/ndi` lists them. The server takes NDI's
low-bandwidth stream (about 640 pixels wide) in a process of its own, only while an effect or a preview uses it (at
most 4 sources at once); connecting takes up to about 5 s. Cost: 6 units (0.9 ms). Black until then, and 3 s after the source goes away. It
needs the NDI runtime (NDI Tools) on the Lightshaders PC. Local network only: a graph with an NDI or Video / Image node
sent from the internet is refused.

Two new param types, `media` (a file id, `""` = none) and `ndi` (a source's name, `""` = none), are listed in the
schema's `types` like `group`.

## Code (`hlsl.py`)

The `code` node (Utility) is a function written in HLSL. Its text is the param `source` (type `code`, at most 8,000
characters):

```json
{"id": "c", "type": "code", "params": {"source": "float3 main(float3 pos, float time, float speed = 1.0) { ... }", "speed": 2}}
```

- **Pins:** every parameter of `main` is an input: `float`, `float2` or `float3` (at most 12). The return value is the
  output `result`; `out` parameters are more outputs (at most 4 in all). A `float3` output is a colour.
- **An unwired input** is the node's param of that name (a number for `float`, three numbers for `float3`), else the
  default in the code, else 0. Without a default, one with a built-in value's name and type (`float3 pos`,
  `float time`) reads that value.
- **Values** readable anywhere in the code: `pos` (float3, what Coordinates gives), `uv` (float2: 0-1 along the tube, and the
  tube 0-1), `time` (seconds), `beats`, `index` (the LED's number on its tube), `leds` (how many the tube has), `tube`,
  `tubes`, `PI`, `TAU`.
- **Types:** `float`, `int`, `bool` and their vectors of 2-4; `half` is `float`. Swizzles, casts, constructors, `?:`, every
  arithmetic, comparison and logic operator, compound assignment, `++` and `--`.
- **Statements:** `if`/`else`, `for`, `while`, `do`, `break`, `continue`, `return`. How many rounds a loop runs must be known
  when compiling (at most 64); `if (...) break;` may differ per LED. Blocks, brackets and `else if` go at most 32 deep, so
  an `else if` ladder ends at about 30 steps.
- **Helper functions** with `in`, `out` and `inout` parameters, overloads, and `static const` globals. No recursion.
- **Functions:** `abs acos all any asin atan atan2 ceil clamp cos cosh cross degrees distance dot exp exp2 floor fmod frac
  length lerp log log10 log2 mad max min normalize pow radians rcp reflect round rsqrt saturate sign sin sinh smoothstep
  sqrt step tan tanh trunc`, and our own: `noise(p)` (0-1, p a float, float2 or float3), `palette(x)` (the song's colours)
  and `hsv(h, s, v)`.
- **Not supported:** textures, buffers, structs, arrays, matrices, `uint`, bit operators, `#define`.
- As on a GPU, both sides of an `if` and of `?:`, `&&` and `||` are worked out, and each LED keeps its own. Integers are
  32-bit; an integer divided by 0 is 0. `sign()` gives an int, as in HLSL, so `sign(x) / 2` is 0. What leaves the node is
  kept within ±1,000,000,000, and NaN becomes 0. Numbers closer to 0 than about 1e-308 count as 0. A pin's name can't start with `_`.
- **Cost:** every operation counts towards the graph's limit, loops times their rounds. `noise()` of a float3 is about
  1.3 ms a frame; a plain operation on a float about 0.01 ms. A value that is the same for every LED still costs its numpy
  calls: `noise(time)` is about 0.2 ms. All Code nodes in a graph together must stay under the limit too, wired to the
  Output or not. A graph can have 16 of them.
- **Errors** carry the place in the code: `{"node": "c", "message": "Code (c): line 3, column 12: ...", "line": 3, "col": 12}`.

## Editor API (`web/graph.js`)

```js
const editor = GraphEditor.mount(containerEl, {
  schema,                      // GET /api/nodes
  graph,                       // a graph (or null for a new one with just an Output node)
  onChange(graph) {},          // after every edit (debounce on the caller's side)
  requestPreviews(graph) {},   // optional: Promise<{[nodeId]: {kind: "strip", rgb, type, min, max, uniform, values}}>
  strings: {...},              // optional UI text overrides (Swedish)
  groups: [{id, name, color}], // optional: the project's groups (GET /api/groups); null/absent = unknown
});
editor.getGraph(); editor.setGraph(graph); editor.destroy();
editor.setGroups(list | null);   // the groups changed: group fields refill in place
```

A `control` param (Control node) works the same way with the controls of the project on the lights
(`GET /api/projects/{id}/controls` -> `{"controls": [{"id", "name", "kind"}, ...]}`): "None" (empty) and
the controls by name; a saved id that isn't in the list stays selected as "<id> (not in this project)".

A `group` param (Group node, Output's "Which LEDs" section) is a select: "All LEDs" (empty) and the
groups by name (the group's colour as a stripe on the left; same names get their id added). A saved
id that isn't in the list stays selected as "<id> (not in this project)". With no list (the
endpoint failed or doesn't exist) it is a text field for the id that drops characters an id can't
have. The node studio (`web/node-studio.js`) fetches `GET /api/groups` -> `{"groups": [{"id",
"name", "color"}]}` when it opens (4 s timeout, never holding the studio up), and again when the
window gets focus or the embedded studio shows again; an offline refetch (or one that isn't JSON) keeps the last list, an HTTP error (404)
or an answer without a `groups` list switches to the text field. The Output node's note on the canvas names its group.

Videos and NDI: `media`, `uploadMedia`, `checkMedia`, `deleteMedia`, `listNdi` and `ed.setMedia` are described at the top of
`web/graph.js`.

Previews come from `POST /api/graph/previews` (the server evaluates the draft graph and returns
a short colour strip per node at the current moment), so the editor shows Unreal-style previews
without a second evaluator in the browser.

The studio's 3D preview lies in the canvas's lower left corner (above the canvas where it is narrow): drag its edges or its corner to resize it, or
use the arrow keys on them; a double-click gives the usual size back. The button at its top right minimizes it to a small bar, and until it is
brought back nothing is drawn and `POST /api/graph/frame` isn't called; the browser remembers both, apart for the two layouts (`roomlights.nsViewSize`).

## Server API

- `GET /api/nodes` - the schema above.
- `POST /api/graph/validate` - `{graph}` -> `{ok, errors: [{node, message}]}`.
- `POST /api/graph/previews` - `{graph, samples}` -> `{[nodeId]: {kind: "strip", rgb, type, min,
  max, uniform, values}}`:
  - `rgb`: hex bytes, `samples` RGB triplets, 0..1 clipped (floats grey, vec2 red/green, colours
    as they are with bright ones keeping their hue).
  - `type`: `float` | `vec2` | `vec3` | `color` (the Output node: `color`).
  - `min`/`max`: the smallest/largest finite number in the output (all components), 3 decimals.
  - `uniform`: the value is the same for every LED.
  - `values` (float outputs only): the `samples` raw numbers, 3 decimals, for a little line graph
    normalised to min..max.
  - `samples` is parsed defensively: a whole number clamped to 2..120; anything else = 48.
  - An invalid graph (or anything that goes wrong) is HTTP 400 `{message, errors}`, never a 500.
- `POST /api/graph/frame` (read-only, for the studio's live 3D preview) -
  `{graph, node?, client?, t?}` -> `{tubes: ["<hex>", ...], error: null | "message"}`:
  - Evaluates the draft on every tube (show order), 120 samples each: sample p = LED
    `round(p * (n - 1) / 119)`, in the colours on show now, with a synthetic beat (110 bpm, a
    kick every beat, snares on 2 and 4), in calm mode when the lights are (0.6x clock, slew guard).
  - Each tube is 120 RGB triplets, "perceptual" 0..255 like the live preview strips (each LED
    divided by its peak if above 1; the view applies its own gamma).
  - `node`: show that node's first output instead of the Output (floats grey, vec2 red/green,
    colours as they are). An id that isn't in the graph shows the Output, with a note in `error`.
  - `client` (a short string): the server keeps that client's programs, stateful nodes and clock
    for 10 s, so Trail/Smooth/Hits animate across calls; a changed graph or node starts afresh. A
    client that polls rarely catches up with the time that passed (up to those 10 s), so it never shows
    a Smooth's level from seconds ago.
    Without `client` every call starts fresh, like previews.
  - `t`: seconds (default: now); the graph's time is `t`, then advanced by the calls' spacing.
  - Invalid graph: HTTP 400 `{message, errors}` like previews. A node failing while running:
    the dim fallback glow and its message in `error`. Cheap: ~2.5 ms for 5 x 120 samples.
- `GET /api/people` -> `{people: [{slot, x, y, present, speed, here, tx, ty, walker}], walk, source:
  "sim", max: 4, bounds: [[x0, y0], [x1, y1]]}`. `POST /api/graph/frame` also returns `people`.
- `POST /api/people/sensor` (local network only) with `{source, people: [{id, f, r, h?}], info, grid?}` -
  a sensor's report; `GET /api/people/sensor?grid=true` = the last one (age, pose, info, people in room
  metres, and its top-down debug map: 10 cm cells, heights in 2 cm steps, 255 = not seen).
- `POST /api/people/sim` with `{people: [{x, y, slot?}], walk?: bool}` - the simulated people now
  (anyone not listed fades out; no `slot` = the lowest free one); returns the same as GET.
- `POST /api/manual` with `{"scene": "graph", "graph": {...}}` - show a draft on the lights.
- `POST /api/fx` with `{"scene": "graph", "graph": {...}, ...}` - save it as an FX in the library;
  `"pool": true` also puts it in the music pool (a new FX without `pool` starts outside it). `calm_safe` is the author's call for graph FX (a checkbox), default off. The
  response is the state plus `"saved_id": "<id>"` (the saved FX's id: pass it back as `id` to
  update that FX).

## Examples (`graphs/examples/*.json`, `GET /api/graph/examples`)

Each has `name` and `description`. Laid out in columns ~250 px apart with >= 32 px between nodes
(an editor node is about 52 + 24 x max(inputs + params that aren't pins, outputs) px high); long
chains wrap into 2-3 rows. All pass the review harness (normal and calm): blink < 1 %, the room
mostly dark.

`graphs/flashing/*.json` are examples that flash, for projects with Calm off: the endpoint lists them after the
others with `"flashes": true`, and the node studio's list marks them. They are not offered to Claude
(`mcp_server.examples` reads only `graphs/examples`) and are in no library. `strobe.json` ("Strobe"): a square wave
(8 Hz, duty 0.25, softness 0) on the Output's brightness, white flashes over the whole room.

| File | Name | Shows |
|---|---|---|
| cells | Stained Glass | slowly morphing 3D Voronoi cells (the small one the studio opens first) |
| comet_chase | Along the tubes (UV) | the UV/TexCoord lesson: comets chase along every tube |
| curtains | Noise Curtains | 3D noise curtains drifting across the room |
| kick_pulse | Gentle Kick Pulse | a dim glow; each kick sends a soft ring from the centre (Beat Clock, Trail) |
| ripples | Centre Ripples | a ring from the centre every bar, in the next album colour |
| sweeping_beam | Sweeping Beam | a soft line sweeping across the room as its direction turns (Linear Gradient) |
| drifting_pools | Drifting Pools | two pools wandering on noise of time (Noise seed, Sphere Mask, Max) |
| bass_tide | Bass Tide | light reaching out from a corner with the bass (custom origin, Smooth, Calm) |
| heads_around | Heads Around the Room | moving heads that sweep the floor together (Aim, Room Bounds, Wave) |
