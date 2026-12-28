# Lightshaders: start here (API guide for you and your Claude)

Lightshaders drives the lights in a room: LED strips on WLED controllers, DMX fixtures, projectors.
One server renders every frame (40 fps) and streams it to them. You can build effects,
play them and feed in sensors over HTTP, without access to the PC. To make effects with Claude, "Connect
Claude (MCP)" below is the shortest way.

- **Server:** http://lightshaders.local:8080 (read on the server, this is the address you asked: keep using it). Only on the
  network Lightshaders is on, no login.
- **This guide:** `GET /llms.txt`. **More detail:** `GET /guide/node-graph.md` (the effect format: read it before
  making an effect), `/guide/inputs.md` (controls, MIDI, sensors), `/guide/outputs.md` (OSC, Art-Net, sACN,
  MIDI out, power), `/guide/projects.md`, `/guide/timeline.md`.
- **Every endpoint:** `GET /openapi.json`, or `/docs` in a browser. The site itself is at `/`.

## Rules

People may be under these lights, and nothing in the HTTP API stops you from changing them.

1. **Ask your human before anything that changes the lights.** Those calls are marked **LIGHTS** below (and
   **PROJECTOR** for what a projector shows). Use the preview until the effect works.
2. **Effects are calm and spatially clear.** No blinking, strobing or fast flashes while Calm is on. Calm is a setting per
   project; only the person who runs these lights turns it off (rule 4).
3. **Only change or delete effects you made.** Everyone shares one library.
4. **Leave settings, devices and projects alone** unless the person who runs these lights has
   asked for it. The exception is your own sensor's position (below).
5. **Never send to the LED controllers directly, and never broadcast on the WiFi** (Art-Net, sACN, DDP). A
   broadcast can take over the controllers and slow the whole network down.
6. **Send `"by": "<name>"`** with every POST that takes it, so people can see who changed what.

## Connect Claude (MCP)

The quickest way to make an effect: your Claude gets tools for it, including a picture of the effect in the room. On the
same network as Lightshaders, in a terminal:

```
claude mcp add --transport http --scope user room-lights http://lightshaders.local:8080/mcp
```

For the Claude desktop app, download `GET /room-lights.mcpb` and open it. The address it was downloaded from is filled in
and can be changed in the extension's settings, where the setup key can be pasted too. Then start a new conversation and describe the effect.

| Tool | Parameters | What it does |
|---|---|---|
| `read_guide` | `topic` | start, code, graph, calm, people, sound or room |
| `list_nodes` | `category`, `names` | node types; with `names` (at most 12) all their pins and settings |
| `list_effects` | `search`, `page` | the library and the examples |
| `get_effect` | `id`, `format`, `part` | one effect as a graph or a `.ledshader` file |
| `preview_effect` | `graph`, `code` or `effect`; `colors`, `speed`, `energy`, `audio`, `calm`, `beat`, `people`, `seconds` | a picture of the room over time, and measurements; simulated, not on the lights |
| `save_effect` | `by`, `name`, `graph` or `code`, `description`, `colors`, `speed`, `energy`, `audio`, `id`, `rev` | saves outside the Music sync pool |
| `import_effect` | `by`, `file` | adds a `.ledshader`, and measures it |
| `lights_now` | | what is on, the layers per group, brightness, Calm, night, who changed it last |
| `play_effect` | `by`, `id` | **LIGHTS** |
| `put_back` | `by` | **LIGHTS** what was on before `play_effect` |

The server enforces these rules:

- Only `play_effect` and `put_back` change what the lights show. Nothing is deleted.
- An effect is only changed if it was made through MCP for the same `by` name and that person also saved it last. If it
  is on the lights, in the Music sync pool, in a layer, in a show or on a button or fader in Inputs, it isn't changed either. In all these
  cases the change is saved as a copy. `by` is a name, not a login.
- `rev` in `get_effect` and `save_effect` stands for an effect's content. After an edit on the site, `save_effect` only
  changes the effect when it gets the current `rev`; otherwise nothing is saved. The same goes for a `rev` that is old.
- There can be at most 200 effects made through MCP.
- `play_effect` is refused while a show plays, when the lights are off or in WLED's own mode, at night, for live video
  (NDI), and for an effect that flashes. The last two apply while Calm is on; in a
  project with Calm off they are allowed, the limiter below is off, and `lights_now` says which rules apply. `put_back` is refused when a person has chosen something else since.
- `save_effect`, `import_effect` and `play_effect` measure the first 60 s of the effect, and 2 s each after 2.5 and 10
  minutes (built-in effects: the 60 s), in a simulation with Calm off and, for an effect with a Person node, four people. If the PC is too busy to measure all of it, the
  effect isn't played. `preview_effect` measures at least 8 s, and everything its picture shows.
  Saving, and the first play of an effect, usually take 5 to 40 s because of this measurement.
- An effect flashes when on average more than 2 % of the LEDs change brightness by
  over 30 % within 0.1 s (aim for under 1 %), or 15 % of them light up by 30 % within the same 0.1 s, or 10 % of them
  flicker (three times up and down in a second).
- While Calm is on and an effect started by `play_effect` is on, the engine also limits how fast each LED may change (`mcp_limit.py`).
  Whole-room flashing faster than about once a second fades to an even light, and slower flashing becomes soft pulses.
  The limit ends when a person plays or changes something in Customise. The same effect played from the site isn't
  limited.

Every effect saved through MCP is also written to `ledshaders/<name>-<id>.ledshader` on the Lightshaders PC, and again when
it's edited on the site. Renaming the effect renames the file, and deleting the effect leaves it. The effects of
a project are in `ledshaders/<project id>/`.

`POST /mcp` is stateless JSON (no sessions or event streams) and speaks MCP 2026-07-28 as well as 2025-11-25 and earlier.
Like the guides, it only answers on the network Lightshaders is on.

### With the setup key: groups, faders, layers, shows, fixtures, looks

Someone on the same network as Lightshaders copies the setup key from the Assistant panel in Lightshaders (Connect). A Claude that sends it as
the header `X-Lightshaders-Key` gets these tools too. The panel shows everything it does, and a person can undo each change there.

| Tool | Parameters | What it does |
|---|---|---|
| `get_room` | `project`, `part` | the strips and where they hang, the groups with their revs, all projects |
| `save_group` | `project`, `id`, `rev`, `name`, `color`, `strips`, `box`, `by` | a part of the room, by strip number or a box in metres |
| `get_controls`, `save_control` | `project`, `id`, `rev`, `name`, `kind`, `bind`, `action`, `default`, `clear`, `by` | faders and buttons |
| `get_layers`, `set_layers` | `layers`, `rev`, `by` | **LIGHTS** the layers of the project on the lights |
| `get_show`, `save_show` | `project`, `id`, `rev`, `show`, `part`, `by` | whole shows; it doesn't start them |
| `get_patch`, `add_fixtures`, `set_fixture_values` | `project`, `rev`, `profile`, `count`, `universe`, `channel`, `step`, `name`, `set`, `by` | DMX fixtures and what they hold |
| `get_programmer`, `set_programmer` | `project`, `id`, `rev`, `part`, `clear`, `load`, `set`, `by` | what is held on lights and where heads point; **LIGHTS** while the programmer is live |
| `save_palette`, `save_look`, `save_cue_list` | `project`, `id`, `rev`, and what each holds, `by` | palettes, looks and cue lists; **LIGHTS** for one that is in use on the lights |
| `play_look` | `project`, `id`, `do`, `by` | **LIGHTS** a look or a cue list: go, back, stop; the programmer on or off |
| `get_projection`, `save_scene` | `project`, `id`, `rev`, `name`, `mapping`, `assign`, `fade`, `by` | projection scenes; it doesn't show them |

- **"Live on the lights"** is a switch in the panel, off at every start. While it is off, nothing that is in use on the lights can
  be changed with the key: not `play_effect` and `put_back` either, `play_look`, nor layers, the Patch of the project on the lights, looks that play, or a control
  with an action of its own. New things that nothing uses, and other projects, can always be changed.
- What exists is only changed with the `rev` that was read. If somebody has changed it since, nothing is saved.
- Nothing can be deleted with these tools.
- A key that isn't valid is a 403. Making a new key in the panel stops the old one.

The rest is in Docs › Assistant on the site.

## Make an effect

An effect is a node graph: JSON with nodes and links ending in one Output node. The server evaluates it for every
LED, at the LED's measured position in the room or along its tube.

1. Read `/guide/node-graph.md`, `GET /api/nodes` (every node type with its pins and params) and
   `GET /api/graph/examples` (complete graphs: start from one).
2. Check it: `POST /api/graph/validate` with `{"graph": {...}}` -> `{"ok", "errors"}`.
3. Preview it without touching the lights: `POST /api/graph/frame` with `{"graph": {...}, "client": "<name>"}` ->
   `tubes`, one hex string per tube (120 RGB samples from start to end). Keep the same `client` between calls, so
   effects with memory (Trail, Smooth) animate. An effect with a Person node is black here when nobody is under
   the lights; see "React to people".
4. Save it: `POST /api/fx` with
   `{"name": "...", "scene": "graph", "graph": {...}, "by": "<name>"}`. The reply has `saved_id`;
   send it back as `id` to update the same effect. A new effect starts outside the Music sync pool (`"pool": false`
   unless you send `true`), so Music sync never plays it by itself. Updates without `pool` leave it as it was. Once
   in the pool, an effect without genres takes turns with the genre's own effects in every song (built-in effects
   without genres are only a fallback).
5. **LIGHTS** Play it: `POST /api/fx/{id}/play` with `{"by": "<name>"}`.
6. **LIGHTS** When you're done testing, put back what was on. Save `mode`, `fx_now` and `manual` from
   `GET /api/state` before you play anything. If `mode` was `manual`: play `fx_now` again, or if it was null,
   `POST /api/manual` with the saved `manual` object. Otherwise `POST /api/mode` with the saved mode.

A person can also open the effect on the site (Library, then Editor), see it in the 3D preview and add a
simulated person there.

**Code instead of nodes:** the Code node (`code`) takes a function in HLSL in its `source` param. `main`'s parameters are its
inputs and the return value is its output `result`; `pos`, `time` and `beats` are built in. `palette(x)` gives the
song's colours and `noise(p)` a soft random value 0-1. A whole effect can be one Code node wired to the Output:

```json
{"graph": {"version": 1,
  "nodes": [{"id": "c", "type": "code", "params": {"source": "float3 main(float3 pos, float time) { float w = noise(float3(pos.xy * 0.5, time * 0.1)); return palette(w) * smoothstep(0.2, 0.8, w); }"}},
            {"id": "out", "type": "output"}],
  "links": [{"from": ["c", "result"], "to": ["out", "color"]}]}}
```

The language is described in `/guide/node-graph.md`, "Code". Errors from validate say the line and column.

**A video or an image as the source:** the Video / Image node (`media`) lays it over the room; every LED takes the
colour of the picture where it hangs. Upload the file as the raw request body: `POST /api/media?name=clouds.mp4`
(mp4, mov, webm, mkv, avi, gif, jpg, png, webp, avif or bmp, at most 500 MB, the first 3 minutes are used). Poll
`GET /api/media` until its `state` is `ready`, and put its `id` in the node's `media` param. Slow, soft footage works
best: a tube only shows a thin line through the picture. `DELETE /api/media/{mid}` removes one; only your own.

**Live video:** the NDI node (`ndi`) shows an NDI source from the network (Resolume, TouchDesigner, OBS) the same way;
`GET /api/ndi` lists the names for its `source` param. Lightshaders takes the source's low-bandwidth stream.

**Positions:** `GET /api/layout` has every LED in metres: x to the right on the floor plan, y down it, z down from the
ceiling. In a graph, world positions are measured from the graph's
origin (by default the centre of the room), not from the layout's corner. Changing the layout is a setting (rule 4), not something to do from here.

## React to people

The **Person** node gives `distance` (metres from each LED to the person, on the floor plan), `present` (0-1,
eased), `position`, `speed` and `count`. It has room for 4 people (`index` 0-3). A soft light above the first
person, ready to save:

```json
{"version": 1, "name": "Follow light",
 "nodes": [
  {"id": "p", "type": "person", "x": 0, "y": 0, "params": {"index": 0}},
  {"id": "r", "type": "remap", "x": 250, "y": 0,
   "params": {"in_min": 0, "in_max": 1.5, "out_min": 1, "out_max": 0, "clamp": true}},
  {"id": "m", "type": "multiply", "x": 500, "y": 0, "params": {}},
  {"id": "c", "type": "colour", "x": 500, "y": 200, "params": {"color": "#ffb060"}},
  {"id": "out", "type": "output", "x": 750, "y": 0, "params": {"space": "world", "origin": "room-centre"}}],
 "links": [
  {"from": ["p", "distance"], "to": ["r", "x"]},
  {"from": ["r", "result"], "to": ["m", "a"]},
  {"from": ["p", "present"], "to": ["m", "b"]},
  {"from": ["m", "result"], "to": ["out", "brightness"]},
  {"from": ["c", "color"], "to": ["out", "color"]}]}
```

`GET /api/people` shows who the server sees now, in layout metres (`src` says whether a person comes from a sensor
or is simulated).

**The preview and the lights share the same people.** To preview without a sensor, add a simulated person with
`POST /api/people/sim`. That leaves the lights alone only while the effect playing there has no Person node.

### Connect a sensor

Run a small program on any computer or ESP32 on the same network that posts what the sensor sees (**LIGHTS** while
an effect with a Person node plays):

`POST /api/people/sensor` with `{"source": "shelly", "people": [{"id": "1", "f": 2.4, "r": -0.6}], "info": {}}`

- `f` = metres forward from the sensor, `r` = metres to its right, both along the floor (correct for mounting
  height and tilt). A person without both numbers is skipped without an error.
- `id`: keep the same id for the same person between reports.
- **Send about 10 times a second,** also when the sensor is slower: glide between its positions. Send an empty
  list when nobody is there. 1.5 s without a report and everyone is removed. If the sensor stops answering, stop
  sending.
- The reply has each person's place in the room (`x`, `y`); `GET /api/people/sensor` shows the last report.
  Places more than 1 m outside the tubes' area are moved to that edge, so someone who always stands at an edge
  usually means a wrong sensor position.
- `info` is free-form: model, update rate, whatever helps when debugging.
- **One sensor at a time.** Two senders replace each other's people. Check `GET /api/people/sensor` first: an
  `age` under 2 means another sensor is running.

**Where the sensor sits** is saved per `source`. Without it (or with a misspelled `source`), the server assumes a
place that is hardly right in your room:

`PUT /api/projects/<project id>/sensors` with
`{"sensors": {"shelly": {"x": 4.8, "y": 1.95, "look_at": [0, 1.95], "mirror": false}}}`

Layout metres. Use `look_at` or `yaw` (degrees, 0 = +x, 90 = +y). Other sensors' positions are kept, at most 8
in all; only the person who runs these lights can remove one. Example: this sensor looks along -x, so its right is towards smaller y, and
`f` 1, `r` 0.5 is at x 3.8, y 1.45. If people move the wrong way sideways, set `mirror` to true. To check it, stand under a tube you know and compare with
`GET /api/people`.

**A Kinect:** `GET /kinect_sender.py` is a ready-made sender for an Azure Kinect (`source` is `kinect`, 12 reports a second). A
sensor that reports only once a second is good for zones and slow movement; a light that follows someone is then 1-2 s behind.

### Hands from a camera

A browser on the same network can track hands with its camera (Inputs › Camera). Tracking runs in that browser
(MediaPipe, served by Lightshaders itself); only a few numbers per hand reach the server, about 30 times a second.
No pictures leave the browser. The camera needs a secure page: the server PC itself (`localhost`) or an
https address. One camera per project; a second one takes over.

The **Hand** node (`hand`) gives `present` (0-1, eased over 0.2 s), `x` and `y` (0-1 across the picture, x mirrored so
moving the hand right moves it right, y 0 = the top), `pinch` (0 apart .. 1 touching), `open` (0 fist .. 1 open),
`angle` (-1..1, the hand's roll), `gesture` (1 while the gesture in the `gesture` param is held), `position` (the hand
in the room, world metres) and `distance` (from each LED to that position, on the floor plan). Params: `hand`
(`slot 0`, `slot 1`, `left`, `right`) and `gesture`: `open_palm`, `closed_fist`, `pointing_up`, `thumb_up`,
`thumb_down`, `victory`, `iloveyou`, or a gesture the project was taught (`g:<id>`, see below). Without a camera,
`present` is 0, so multiply by it as with the Person node. With Calm on the values are smoothed like a fader's.

`GET /api/hands` (`?project=<id>`, default the project on the lights) shows what the camera sends now:
`{project, on, device, rate, hands}`, each hand with its values, `gesture`, `slot` and `present`. `on` false means no
camera is running: ask your human to turn one on in Inputs › Camera if you want to try an effect live.
`GET /api/projects/{id}/hands` gives the project's taught gestures (ids and names) and the room rectangle the picture
maps to; changing them is a setting (rule 4). `PUT` on it takes `{"hands": {"room": ...}}`, `{"hands": {"gestures": [...]}}`
or both; a key left out keeps what is stored. The reply's `changed` is false when nothing changed.

Hands can also drive controls (a pinch as a fader, a gesture as GO): that is the `hand` source in a project's
controls (`/guide/inputs.md`, "Hands"), also a setting. A gesture or pinch click presses once it has been held, still
and without a break, for the binding's `hold` (default 0.4 s), then waits `cooldown` (default 1 s) before it can press again. The camera's socket `/ws/hands` and the sandbox's fake
endpoint only answer on the network Lightshaders is on or the server itself, not from the internet.

## Control the lights

| call | body | |
|------|------|-|
| `GET /api/state` | | everything: mode, effects (`fx`), what is playing (`fx_now`), brightness, devices, `install` |
| `POST /api/mode` | `{"mode": "weather"}` | **LIGHTS** `manual`, `weather`, `aurora`, `price`, `daylight`, `off`, `wled`. With `"resume": true` after `off`: a show on the Timeline that it stopped goes on from its cue instead |
| `POST /api/manual` | `{"scene": "graph", "graph": {...}}`, or `{"scene": "glow", "colors": ["#ff9a3c"], "speed": 30, "energy": 40}` | **LIGHTS** shows a draft without saving it; `speed` and `energy` 0-100 |
| `POST /api/brightness` | `{"value": 80}` | **LIGHTS** 0-100 |
| `POST /api/calm` | `{"on": true}` | **LIGHTS** Calm for the project on the lights. `on` must be `true` or `false`. Inside a time window it holds until the window ends. `/api/state` gives `calm` (in effect), `calm_on`, `calm_times`, `calm_why` (`manual`, `schedule`, `held`, `show`) and `calm_until`. The time windows are settings (rule 4): `GET/PUT /api/projects/{id}/calm` |
| `PUT /api/projects/{id}/strobe-limit` | `{"on": true, "per_second": 3}` | **LIGHTS** if the project is on them. At most so many flashes a second (1-10) reach the lights, whatever draws them. `GET` reads it; `/api/state` has `strobe_limit` |
| `PUT /api/projects/{id}/delays` | `{"sound_ms": 40, "light_ms": 120}` | **LIGHTS** if the project is on them. How late the sound and the light are, -500 to 1000 ms: shows on timecode and the beat are moved by it. `GET` reads it |
| `POST /api/delays/test` | `{"on": true, "project": "…"}` | **LIGHTS: all of them flash white** 1.7 times a second for up to 40 s, for a person to tap along with in Settings. Ask first, and warn people who are sensitive to flashes. `{"on": false}` ends it |
| `POST /api/tap` | `{"do": "tap"}` | **LIGHTS** Tap tempo: once a beat, from the 2nd tap on it is the beat of everything that follows sound. `"at"`: when, on the clock `now` of `GET /api/tap` (without it: when it arrives). `"half"`, `"double"`, and `"listen"` for the microphone again. 409 when there is no tempo to halve, or it would leave 40-240 bpm |
| `DELETE /api/fx/{fid}` | | deletes an effect; only your own |
| `GET /api/fx/{fid}/ledshader` | | the effect as a `.ledshader` file, for another Lightshaders server |
| `POST /api/fx/import` | the file | adds a `.ledshader` to the library; doesn't play it |
| `PUT /api/layers` | `{"project": "demo", "layers": [{"group": "ring", "fx": "<effect id>", "level": 0.8, "on": true}]}` | **LIGHTS** the whole list of layers (at most 8, bottom first): one library effect per group, drawn over what Live plays. Only for the project on the lights (else 409), only from the same network. `GET /api/layers` reads them |
| `POST /api/locate` | `{"project": "demo", "mac": "...", "output": 1, "from": 0, "to": 60}` | **LIGHTS** lights that strip (or LEDs `from`..`to`) steady lime for 20 s and dims the rest; `DELETE /api/locate` ends it. To find which tube is which. Same network only |
| `POST /api/people/sim` | `{"people": [{"x": 2.4, "y": 1.9}]}` | **LIGHTS** while an effect with a Person node plays. Simulated people, in layout metres. Send `{"people": []}` when done |
| `GET /api/sound` | | the microphone: `{choose, mic, mics, error}`; same network only. `choose` false: this installation hears through its light cube, and nothing can be chosen. `mic` null: none is chosen, and effects that follow sound hear nothing. `error` is `{en, sv}` when the chosen one can't be used now |
| `POST /api/sound` | `{"mic": "<a name from mics>"}` or `{"mic": null}` | chooses it, for the computer Lightshaders runs on, and answers as the GET; same network only. It is a setting (rule 4), and it turns a microphone on in the room: never without asking. No sound is recorded or sent |
| `GET /api/health` | | `{ok, frame_age, fps, uptime}`; 503 when the engine has drawn no frame for 5 s. The launcher restarts the server when this fails for a minute |
| `GET /api/brief` | | a few values for a small display: `{mode, brightness, project: {id, name}, night: {on, start, end, active, lit}}`; same network only. The desktop app's icon asks for it every 3 s |
| `GET /api/timecode` | | the incoming MIDI (MTC) and Art-Net timecode, and the show following it |

**Recordings** (`/api/state`'s `recording`; same network only). What is sent to the lights, frame by frame, in a file that is played back exactly:

| call | body | |
|------|------|-|
| `GET /api/projects/{id}/recordings` | | `{recordings: [{id, name, seconds, from, show, loop, fits, error, ...}], making, live, on}`. `fits` false: made for other lights; `rule`: `calm` or `strobe`, which the project has now and it was made without. `making`: how far the recording of a show is (`made` of `frames`, `state`) |
| `POST /api/projects/{id}/recordings` | `{"show": "<id>", "name": "Foyer", "hold": 2}` | records a show without sending anything; ask the GET how far it is. `{"stop": true}` gives it up |
| `POST /api/projects/{id}/recordings/live` | `{"on": true, "name": "Friday"}` | records what the lights do until `{"on": false}` |
| `PUT /api/projects/{id}/recordings/{rid}` | `{"name": "Foyer", "loop": true}` | `DELETE` deletes it for good |
| `GET /api/projects/{id}/recordings/{rid}/file` | | the `.lsrec` file; `/fseq` instead of `/file`: the same as FSEQ 2.0. `POST .../recordings/import?name=` takes a `.lsrec` as its body |
| `POST /api/recording/play` | `{"project": "<id>", "recording": "<rid>", "loop": true}` | **LIGHTS** plays it. 409 with `{message, why}` if it may not: `other` lights, `strobe`, `calm`, `off` (another project is on the lights). One that may not go on stops, stands as `waiting` in `/api/state`'s `recording`, and plays again by itself when it may |
| `POST /api/recording/stop` | | **LIGHTS** back to what was on before |

**Projectors** (`/guide/projection.md`): a project can have a projection setup. Its parts:
- a canvas (the shared picture, px);
- outputs (projectors), each showing a region of the canvas with its own warp, masks and edge blend, and each with a
  projector window `/output.html?project=<id>&output=<id>`;
- feeds (`sources`: media, a camera by label, a test pattern, a colour);
- mappings, each a set of surfaces warped onto the canvas;
- scenes, each a mapping plus which feed each surface shows.

The setup is only for the network Lightshaders is on.

| call | body | |
|------|------|-|
| `GET /api/projects/{id}/projection` | | `{project, projection: {canvas, outputs, sources, mappings, scenes, active}, rev}` with an ETag. `PUT` with `{"projection": {...}}` is a setting (rule 4) and replies `{project, rev, changed}` |
| `PATCH /api/projects/{id}/projection` | `{"rev": 123, "set": [{"kind": "surface", "mapping": "m1", "id": "s1", "value": {...}}]}` | change up to 16 objects (`kind` surface, output, source, scene, mapping or canvas; `value` null deletes, a new id adds). A 2xx reply is `{project, rev, set, active}`: `set` lists the changes as applied, your own entries first, then what the server changed as a result (deleting a source nulls the surfaces that used it, deleting a mapping deletes its scenes, scene assignments to deleted things are dropped). A `rev` older than the current one is still accepted when nothing the set touches changed since; the reply then also carries `base_rev` and, when still known, `between` (the changes saved in between). To stay in step without a GET, apply `between`, then `set`, then `active`. Otherwise a stale `rev` is a 409 with the current `rev`, so read again first; a save that a newer one replaced before it was applied is also a 409; over 256 kB is a 413. Prefer it to a `PUT` while editing one object |
| `GET /api/projects/{id}/projection/live` | | what plays: `{rev, test, looks: [{id, scene, mapping, surfaces: {sid: {source, base, rate, at}}, alpha: [from, to, start, seconds]}], next}`. At most two looks crossfade; media time is `at + (now - base) * rate`, and a playing surface whose `base` is still ahead stands on frame `at` until then; weights add |
| `POST /api/projects/{id}/projection/scene` | `{"scene": "<id>", "fade": 2}` | **PROJECTOR** recall a scene with its fade (or this one) |
| `POST /api/projects/{id}/projection/switch` | `{"surface": "a", "source": "<id>", "fade": 2}` | **PROJECTOR** one surface (or `"*"`) to a feed; `source` null is black |
| `POST /api/projects/{id}/projection/black` | `{"fade": 2}` | **PROJECTOR** every surface to black |
| `POST /api/projects/{id}/projection/setup` | `{"fade": 2}` | **PROJECTOR** back to the active mapping with its setup feeds |
| `POST /api/projects/{id}/projection/test` | `{"pattern": "grid", "output": "<id>"}` | **PROJECTOR** `grid`, `bars`, `blend`, `numbers`, `sync`, or null to clear; `output` optional (default all); kept until the server restarts |
| `GET /api/time` | | `{t}`, the server clock the projector windows follow; same network only |
| `GET /api/media/{mid}/file` | | the original file, with range requests; 404 for items uploaded before projection existed (upload them again) |

- **Fades:** 0–30 s, and at least 0.5 s with Calm on.
- **Shows:** while a show (or a Timeline preview) controls the projection, `scene`, `switch`, `black` and `setup` answer
  409 "The show controls the projection". When it stops, the projection goes back to what it showed before.
- **Projection track:** a show can have one (`"kind": "projection"`, clips `{scene, start, length, fade_in, fade_out,
  in}`). The video in a clip follows show time, so scrubbing, GO and timecode move it with the show.
- **Button actions in Controls:**
  - `scene {scene, fade}`;
  - `scene_next {scenes?, fade}`;
  - `projection_black {fade}`;
  - `media {surface, source|null, fade}`.
- **`/ws` messages:**
  - `{"type": "projection", "pid", "live"}` when what plays changes;
  - `{"type": "projection_doc", "pid", "rev"}` when the setup is saved;
  - both on the same network only;
  - `projection_doc` may also carry `base` and `set`: apply the set when your rev equals `base`, otherwise read the setup
    again;
  - `/ws?only=projection` sends only these, plus a ping every 2 s.
- **Media list:** `GET /api/media?brief=1` is the media list without `used_by`, which is cheaper (other values of `brief` are a 400).
- **Deleting media:** deleting media that a feed uses is a 409 that lists the `projection` uses. With `?force=true` the
  feeds stay and show "not in this server's media library" until the file is uploaded again.

A bad body is a 400 with a readable message. At night (`night` in `/api/state`, when it is on) the lights are dark whatever plays.

**WebSocket `/ws`** (server to client): `{"type": "state", "state": {...}}` on connect and after every change, and
`{"type": "live", "strips": ["<hex>", ...], "level", "bpm", "beat", "tap", "layers", "locate"}` 10 times a second. Each strip is up
to 120 RGB samples of what it shows now, evenly from start to end: as many as it has LEDs when that is fewer (a fixture's
one LED is one sample), and fewer when all the strips together would pass 8192 samples (8192 / strips each, at least 8).
Read the count from the string's length (6 hex digits a sample). `layers` is `{on, error, fps}`: `fps` is the measured frame rate while layers are drawn
(40 normally; heavy layers on a big project bring it down).

`GET /api/layers` gives each layer with `missing` (`"group"`, `"fx"` or `"both"` when they were deleted; such a layer shows
nothing) and `paused` (`"show"`, `"off"`, `"wled"`, `"night"` or null). Errors name a layer counted from the top, as the
page lists them. A locate is logged but doesn't become the lights' last change.

**Drive the lights from other software** (TouchDesigner, a lighting console): a project can listen for OSC (fixed addresses
under `/lightshaders/`, e.g. `brightness`, `play`, `show/go`, `slot/<1-8>/go`, `page/next`, `layer/<n>/level`, `control/<id>`), Art-Net and sACN, and
bind controls to OSC addresses and DMX channels (`/guide/inputs.md`). All of it is off by default;
turning it on is a setting (rule 4). `GET /api/inputs` says what is listening.

**Follow the lights from other software:** Lightshaders can send the beat, cues, control values and group colours
as OSC to a computer on the network (`/guide/outputs.md`). `GET /api/outputs/status` says what is sent now. Ask
the person who runs these lights to add your computer as a target: outputs are settings (rule 4), and they can also switch
the lights' power. If you are asked to change them: `GET /api/projects/{id}/outputs`, change that, and `PUT` it back with its `rev`. A 409
means someone saved in between: start again from a new GET.

**DMX fixtures and universes** (local only, settings: rule 4; details in `/guide/outputs.md`, "DMX fixtures"). A
fixture is a device `{"name", "fixture": {"profile", "values"?}, "universe": "u-…", "channel"}` patched into one of the
project's universes (`GET/PUT/POST /api/projects/{id}/universes`, `PATCH`/`DELETE .../universes/{uid}`), and each
universe is sent to 1-4 outputs (Art-Net, sACN, USB DMX). A profile's channels can be attributes with ranges (`pan`,
`tilt`, `gobo`, `shutter`, `color_wheel`, …); pan, tilt, gobos and the like are held at the fixture's own `values`
(`PATCH /api/projects/{id}/fixtures/values` with `{"set": [{"mac", "values": {"pan": 32768}}]}`), never moved by the
effect. Several fixtures at once: `PATCH /api/projects/{id}/fixtures/address` with `{"set": [{"mac", "universe",
"channel"}]}` and `POST /api/projects/{id}/fixtures/delete` with `{"macs": [...]}` (at most 512, all or nothing; one
call, not one per fixture). Deleting a universe that fixtures use is a 409; a universe id that doesn't exist is a 404.
The bodies of before 2026-12-17 (a fixture with `protocol`, `ip` and a `universe` number) still work: the fixture
joins the universe that has that output, and the reply is in the new form. `GET /api/projects/{id}/universes/{uid}/levels`
gives the 512 values last sent (`live: false` unless that project is on the lights); poll it at most 10 times a second.

- `GET .../fixtures` lists every fixture with a `state`: `ok`, `shared`, `overlap`, `no_output`, `no_universe`,
  `no_profile` (its profile isn't in the project: sends nothing until one is chosen), `choose_profile` (a QLC+
  import's fixture with no matching profile, its channels held at 0) or `broken` (devices.json changed by hand: the
  reason in `error`, what can be read filled in, the rest `null`; repair it with `fixtures/address` or remove it with
  `fixtures/delete`). `warning` is `null`, or says the fixture's shutter is held closed and needs an `open` range.
- Watch `rev` in `GET .../fixtures` and `GET .../universes` (and in the replies of the calls that change them): it
  changes with any save of the devices, universes or profiles, by anyone. `GET /api/projects/{id}/patch-rev` returns
  only `{project, rev, layout_rev}` (cheap to poll); `GET /api/outputs/status` has it as `patch_rev` for the project on the
  lights. `layout_rev`, in both, changes when the layout answers do (the mapping, held values, a profile).
- **A profile from a fixture file:** `POST /api/projects/{id}/fixtures/read` with a GDTF file (`.gdtf`) or a QLC+
  definition (`.qxf`) as the body returns `{format, manufacturer, name, modes: [{name, channels, profile, notes} or {name,
  error}]}` and saves nothing. To add one, `GET .../fixtures`, append the mode's `profile` to `custom`, `PUT` it back as
  `{"custom": [...], "rev": the GET's}` (all of them: one left out is deleted; 409 if someone changed the patch since:
  start again from the GET).
- **Where a fixture points:** in `GET /api/projects/{id}/layout` a fixture's tube has `mount` (`{"turn", "tip", "spin"}` in
  degrees; `{}`: hanging, its front towards +y; `tip` 180: standing) and `fx` (`pan` and `tilt` in degrees from the held
  values, `beam` the full angle, `profile`). `PUT .../layout` takes `mount` on a fixture's tube (left
  out: kept; `{}`: removed); it replaces the whole mapping, so send every tube back.
- **Aim, hold and save looks:** the programmer sets level, colour and held values on chosen lights over what plays, and
  aims moving heads at a point: `POST /api/projects/{id}/programmer` with `{"set": [{"mac", "aim": [x, y, z]}]}` (layout metres, z down
  from the ceiling) or `"level"`, `"color"`, `"values"`. It starts in Blind: nothing reaches the lights until `POST .../programmer/live`
  with `{"live": true}` (**LIGHTS**). `POST .../looks` saves what it holds under a name and `POST .../looks/{look}/play` plays it
  (**LIGHTS**). It is one programmer, shared with the people who have the page open, so ask before changing it. All of it:
  Docs › Programmer on the site. `aim` can also be a movement: `{"path": "circle", "at": [x, y, z], "size": [1, 1], "time": 8, "spread": 1}` (or `"line"`
  and `"points"` with `"points": [...]`), or `{"person": "nearest", "to": [x, y, z], "height": 1.2, "lost": "stay"}`. To put back what you changed, keep the items you read and send them as `{"put": [...], "rev"}`.
- **Effects that aim:** a node graph with the node `aim` (`point`, metres from the origin; `amount` 0..1) points the moving heads that have
  `effects: true` in `GET .../fixtures` ("Effects may aim this head" in the Patch, off from the start; people decide that).
- **Off limits:** `limits` in `GET /api/projects/{id}/layout` are areas that no moving head may light. A head whose beam may touch one is dark, whatever
  plays, and `limits` in the live feed says which and why (`area`, `close`: it sits beside one, `place`: its place isn't known, `lit`: it should be dark but
  can't be). It comes back softly, 1 to 3 s after its beam has left. Read them to plan; never change them or work around them: people draw them, in Setup.
- A fixture of one of the project's own profiles (`c-…`) comes in device lists without `channels` (`GET .../fixtures`
  has the profile's); `devices.json` stores it that way too.
- Each output has a `name` ("Art-Net 3 · 10.254.0.40") and a `warning` (or `null`); errors use the name.
- A new or changed profile that an effect would drive into a strobe, rotate or other range is a 400 that names the
  channel.
  A profile's channels take at most 32 kB as JSON, all of a project's profiles at most 2 MB.
- Exports refer to a project's own profiles by id (built-in ones in full); the import reply's `notes` names fixtures
  of an old export that may have been on different nodes, and each fixture it can't use (at most 10, then a count).

`install` in `/api/state` says what this installation has: `{songs, address}`, and an installed program's `version`. `songs`: Music sync, which finds the
song that is playing (false: leave the `music` mode alone, it only waits for a song). `address`: how other computers on the network open Lightshaders,
or null when it isn't given to you.

From the internet, `devices` in `/api/state` has no `ip`. Local-only calls also refuse requests from another website
(an `Origin` header with another host); a script sends no `Origin`, so it isn't affected.

## Questions

Ask the person who runs these lights. The manual, with what every page does, is under Docs on the site.
