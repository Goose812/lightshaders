# Timeline: shows, cues and GO

A **show** is a set of effect clips on tracks, with named **cues** on a ruler. It can run on its own (a
looping installation) or be stepped by hand: it stops at **hold** cues and goes on with **GO**, from the
Timeline tab, a phone or a MIDI pad. Each track plays on a group of the project (or the whole room), so
several effects play at once, each on its own part of the room.

Clips are ordinary effects of the project's library. Node graphs keep reacting to the music, MIDI controls
and people while a show runs.

The code is `timeline.py` (the format, the rendering and the transport, shared by the engine and the
preview). The engine's `show` mode plays a show on the lights; `server.py` has the API.

## The show format (`shows.json`)

A project's shows are a list in `projects/<id>/shows.json`.

```json
{"id": "s-ab12cd34", "name": "Evening", "length": 300, "loop": false,
 "tracks": [{"id": "t-ab12", "name": "Ring", "group": "ring", "mute": false,
             "clips": [{"id": "k-ab12", "fx": "zones", "start": 0, "length": 60,
                        "fade_in": 2, "fade_out": 4, "level": 1}]}],
 "cues": [{"id": "q-ab12", "name": "Doors", "at": 0, "hold": true, "fade": 3}]}
```

- **Times** are seconds, finite, rounded to 0.01 s when written (rounded first, then checked; `level` is
  rounded to 0.001).
- **ids:** `[A-Za-z0-9_.:-]{1,60}`, never only dots (`.` and `..` would change the URL they are used in;
  the same holds for effect, group and control ids everywhere), unique within their kind in the show; show
  ids are unique in the project. A file with such an id is refused on import; a hand-made one is skipped
  on reading.
  A missing id gets one: a show `s-` + 8 hex made from its name, a track `t-n`, a clip `k-n`, a cue `q-n`.
- **name:** 1–60 characters. Show names are unique in the project (case-insensitive); track and cue names
  can repeat (missing ones become "Track n" / "Cue n").
- **length:** 1 to 14,400 s (4 h). Clips and cues lie inside it; a clip may end at `length`, not after.
- **loop:** at the end the show starts again, or (false) holds on its last frame. The lights keep moving
  either way.
- **tracks:** at most 8. Their order is the layering: the first is the bottom.
  - `group`: a group id of the project, or `""` for the whole room.
  - `mute`: a muted track is skipped, on the lights and in the preview.
- **clips:** at most 400 per show. `fx` is an effect id of the project's library (its own or a built-in).
  `start` ≥ 0, `length` ≥ 0.5, `fade_in` and `fade_out` ≥ 0 with `fade_in + fade_out ≤ length`, `level` 0..1
  (default 1). At most 2 clips of a track may overlap at any time: they crossfade.
- **cues:** at most 200, sorted by `at` when written. `hold` (default false), `fade` 0..30 s (default 2): the
  crossfade when GO or Back jumps to it. `jets` (optional, 0.1..5 s; 0 or null: none): the CO2 fixtures are *drawn* with
  a jet that long when the preview or a film reaches the cue; nothing is sent (`docs/outputs.md` "Fixtures in 3D"). `calm` (optional, true or false): the project's Calm from this cue until
  the show stops (section "On the lights").
- **Limits:** 32 shows per project, `shows.json` at most 1 MB: the UTF-8 bytes of the file as written
  (one compact show a line, between `[` and `]`), and one show at most the same. Text that isn't plain
  ASCII (é, €, emoji) takes 2–4 bytes a character, so a file near 1 MB of it that was counted otherwise
  before may now be over: the Timeline then reads the shows that fit, the project still goes on the lights
  (those shows play), and the next save keeps the old file aside and writes the shows that fit.
- **Saving is cheap:** the store keeps each project's shows clean in memory, with each show's size, until
  the file changes (its time, size and file id). A save cleans only the show it saves, splices it in,
  checks the size once and writes the file atomically: about 25 ms at 1 MB, while the lights play on.
  The server saves one show at a time, all saves together at most 25% of the time (`SAVE_SHARE`), so
  saving flat out can't slow the lights down; a big request body is parsed right after a live frame. The
  first read of a big file after a start (about 0.15 s at 1 MB) cleans one show at a time between the
  engine's frames.
- **Unknown keys** are kept, at every level.
- **A missing effect or group is valid.** The clip (or the whole track, for a missing group) renders dark,
  never the whole room, and the API lists it under `missing`. This is what happens when an effect a show
  uses is deleted anyway.
- **A hand-broken `shows.json`** (not JSON, not a list, a show that isn't valid, or over 1 MB): the Timeline
  reads its valid shows, as many as fit in 1 MB; the strict check refuses to put the project on the lights
  (the lights keep running what they ran; a file whose shows are all valid and only over 1 MB together still
  goes on), and exporting or duplicating the project is refused with the
  same message ("shows.json of this project can't be read…"), so no show is dropped without a word; a save
  over it from the Timeline keeps the old file as `shows.broken-<time>.json`.

## How a show renders

At time t (`timeline.Renderer`, the same code on the lights and in the preview):

- Every clip under the playhead renders its effect over the whole layout, as it does in Live, with Calm.
- That is multiplied by the clip's **envelope** (a linear fade in, the level, a linear fade out) and by its
  track's **group mask**.
- Tracks are layered bottom to top: a clip covers what's below it in proportion to its envelope times the
  mask. Two overlapping clips on one track crossfade (their weights add up to at most 1).
- Where nothing plays, the LEDs are dark. A show with no clips is black.
- **No hard cuts while Calm is on:** a clip edge without a fade gets 0.3 s inside the clip. Two clips that touch on
  a track crossfade over 0.3 s around the edge. A looping show's end crossfades into its start. With the project's
  Calm off, clip edges without a fade are cuts (section "On the lights").
- **Effects animate in real time** whatever the playhead does: on a hold, a pause or at the end, the lights
  keep moving. A clip's effect is built when the clip starts (or a little before, for a fade) and kept while
  it plays. An effect edited while it plays crossfades to the new version over 0.5 s; one whose look
  comes only later (live data arriving) fades in from dark over 0.5 s.
- **Building ahead:** building an effect takes a few ms, so a frame spends at most 6 ms on it
  (`BUILD_BUDGET`). A clip that has to wait renders dark for a frame or two and then fades in from dark
  over 0.5 s, never a pop. Clips are built ahead, one a frame: those the next cue (GO) and the next 1 s
  need in every frame, charged to the same 6 ms, even when the frame runs long (a heavy see-through show);
  those of the next 2 s and the cue before (Back) in frames with time to spare, and in every frame while
  holding or paused. So a GO, even a second one soon after the first, finds its clips ready.
- **During a crossfade** the clips only the fainter positions need, and an edited effect's old version,
  render every other frame (their last frame is shown in between).
- **A clip that fails** (its effect raises) renders dark, and `live.show.error` (and the preview's
  `error`) says "<effect> on <track> failed: <reason>"; the server log has it once per clip (until it
  renders fine again, or leaves the playhead). It is built again after 2 s, then 4, 6, ... at most 30 s
  apart: never dark for good.
- **Cost:** strips outside a track's group never run that clip's effect, and strips fully covered by an
  opaque track above are caught up only every 0.2 s (each clip and strip on its own frame). On a
  layout of 2,300 LEDs, 8 tracks of node-graph clips take about 2–3 ms a frame (opaque) and 13–15 ms with
  every track see-through, inside the engine's 25 ms frame (40 fps).
- **Limits of the frame budget:** a show whose 8 tracks are all see-through *and* all heavy (8× the
  `cells` example at level 0.8, nothing culled) takes about 32 ms a frame: the lights run at about 30 fps
  while it plays. Make the top tracks opaque (level 1) or put tracks on groups to stay at 40 fps.

## The preview and the lights

The preview (`POST .../shows/frame`) runs in the server next to the live lights, so it is held back:

- **One budget for all previews:** all tabs and clients together get at most 12% of the time
  (`PREVIEW_SHARE`). After a render that took c seconds, the next render of any client waits about 7×c.
  Meanwhile a request gets the last frame made for the same draft (with the `t` and `from` it was made
  for), from any client, or its own last frame of the same room; never a frame of another room. A request
  with nothing to show yet waits at most 1.5 s for its turn, then gets a dark stand-in, sized for the room
  asked for, with `"busy": true`.
- Previews render in the gap right after a live frame, and only the 120 LEDs per strip the page shows
  (also in a 20,000-LED project).
- **Memory:** a client's effects are let go 30 s after its last request, at most 8 clients are kept, and
  all of them together keep at most 300,000 LEDs × clips (the oldest go first); the engine purges once a
  second (skipping a second rather than waiting while a preview runs). A stopped show lets go of its
  effects once its fade-out is over.
- A draft is parsed off the event loop and cleaned once per version (cached by its hash).

## Film

Timeline > Film makes an MP4 of the draft in the 3D view, in the browser. Nothing is uploaded and nothing reaches the lights.

- **The frames** come from the server (`film.py`): a `timeline.Player` of its own plays the show once from the start on a
  made-up clock of 1/fps a frame, so clips and cues change on their exact frame however long a frame takes to make. It
  stays `hold` seconds at each hold (never in a show that follows timecode), plays a loop once and leaves timecode out. The project's Calm and strobe limit apply
  (at full brightness), as do its groups and its controls (the values they have now if the project is on the lights, else their defaults). The effects' heads (the node Aim) come along as `heads`, a
  cue's `jets` in the frame that reaches it. Not in it: the brightness, Night, layers, the programmer, cue lists, projections.
- **One film at a time** on a server, 20 minutes at most. It is given up after 60 s without a question. It shares the
  previews' lock, starts each frame right after a live one, and takes at most 40 % of the time while the lights run.
- **The picture:** `web/film.js` mounts a 3D view with `{film: [width, height]}`: that many pixels, drawn only when asked
  (`view.film.draw(t, dt, frame)`), without easing, with haze, gas, people and turning heads on the film's clock.
  The camera stands where the preview's stands; a narrower picture gets a wider lens, so all that the preview shows is
  in it.
- **The file:** H.264 by WebCodecs with a key frame every 2 s, AAC (Opus where the browser has no AAC encoder) at 48 kHz,
  written into an MP4 by `film.js` itself (`Logic.mp4`). How many samples the AAC encoder puts before the sound differs
  between browsers: it is measured with a short tone before each film and cut with an edit list. Without an H.264 encoder
  the page says so.

## The transport

- **Play** starts from the start, a cue, or any time. From another mode it crossfades like any mode change
  (0.5 s), or from a cue (as when resuming after a takeover) with that cue's fade (at least 0.5 s, by
  default 2 s); while the same show plays, Play jumps there with the cue's fade (2 s for a time); another
  show of the project crossfades in over 2 s.
- **Hold cues** stop the playhead when it gets there (also when Play or a jump lands on one). The lights
  keep moving; the show waits for **GO**.
- **GO:** at a hold, the playhead goes on; while playing, it jumps to the next cue with that cue's fade
  (after the last cue of a looping show: to the first). At the end of a non-looping show: nothing. GO also
  ends a pause. Landing within 5 ms of a cue puts the playhead exactly on it.
- **Back** jumps to the cue before the current one (or the start) with that cue's fade.
- **Double presses are ignored:** a GO within 0.5 s (`timeline.GO_LOCKOUT`) of the last GO taken, or a
  Back within 0.5 s of the last Back, does nothing, wherever it comes from (the screen, a phone, a control),
  so a double click, a double tap or a bouncy pad never skips a cue. The lockout is per button: Back right
  after an accidental GO is taken at once. For 2 s afterwards `live.show.ignored` is `{"what": "go" | "back", "at":
  epoch seconds}` (else null), so the page can say so.
- **Pause** stops the playhead; the lights keep moving.
- **Stop** fades the show out (default 2 s) and leaves the engine on the mode it was on before the show.
- A crossfade between cues blends the old position's frame into the new one: no LED ever jumps (with Calm off, a
  cue with fade 0 is a cut instead). Up to 3
  positions crossfade together; a GO pressed again during a fade lets the faintest fade out on its own
  over 0.3 s instead of vanishing.
- The playhead and the fades run on a monotonic clock: setting the computer's clock never snaps or stalls a
  fade, and the effects never see time go backwards.
- **Saving the show that plays** plays on with the new version at the same time. If the hold it waits at is
  gone (the cue deleted, or no longer a hold), the playhead goes on.

## On the lights: the `show` mode

- The `show` mode (name "Show") is not in `/api/state`'s `modes` (it isn't a mode button), and `POST
  /api/mode` refuses it: a show starts only through `POST /api/show/play`, and only for the project on the
  lights ("Put <name> on the lights first."). `/api/state`'s `mode` is `"show"` while one plays.
- **Takeover:** playing an effect (Library, Live), choosing a mode, changing the look in Customise, applying
  a preset or putting another project on the lights ends the show with the usual crossfade and sets
  `live.show.stopped` (`{by, what, at, cue}`, e.g. "Played Aurora"), so the Timeline can offer to resume from
  that cue. It stays until the next Play.
- Brightness, Calm and Night apply on top, as for every mode.
- **Calm** is the project's (`docs/projects.md` "Calm"). With Calm on, every fade lasts at least `MIN_FADE`
  (0.3 s), touching cuts crossfade over it, and a jump to a cue with fade 0 fades over 0.3 s. With Calm off a
  fade of 0 is a cut: clips start and end on the frame, touching cuts cut, a jump to a cue with fade 0 cuts,
  and Stop with fade 0 cuts back to the mode before.
- **A cue's `calm`** (optional, `true` or `false`; absent: no change) sets the project's Calm from that cue until
  the show stops (GO, Back, a jump or the playhead passing it). The cue's own jump already follows it: a cue
  with `"calm": false, "fade": 0` cuts. While a cue holds it, `GET /api/state` reports `calm_why: "show"` and
  `live.show.calm` the cue's value; a press of Calm takes it back. The Timeline's preview of a show uses the
  calm of the last cue before the preview time. The cue editor's "Calm from this cue" is "No change", "On until
  the show stops" or "Off until the show stops".
- **`state.json`** gets `"show": {"project", "id", "cue", "t", "playing"}` only while a show plays (written on
  Play, GO, Back, Stop and each cue reached, not every frame; `playing` is false while it holds or is
  paused). `"mode"` stays the mode before the show.
- **After a restart** with that entry, the show resumes at its cue: a looping show without hold cues plays
  on by itself; any other show waits at its cue for GO. A show or project that's gone leaves the previous
  mode running, and the stale entry leaves `state.json` at once. `state.json` is written atomically.
- **Deleting an effect** a show of the project on the lights uses is refused with a 409 naming the shows;
  `?force=true` deletes it anyway (the clips show "Missing effect" and render dark).
- **Deleting the show that plays** fades it out over 2 s; `live.show.stopped` then says "Deleted the show"
  with `cue: null` (nothing to resume). Deleting a show that had already stopped, or the project of the
  last show, sets `live.show` back to null.

## The Timeline tab (`web/timeline.js`)

- **Three columns**: shows and the Library's effects on the left, the tracks in the middle, the 3D preview
  and the inspector (the selected show, track, clip or cue) on the right. Press an effect to add a clip to
  the marked track (the lime edge on its name), or drag it onto a track.
- **The transport plays on a target**: *Preview* (the default) plays the show in the 3D view only, from
  the draft, nothing on the lights; *On the lights* sends Play, GO, Back, Pause and Stop to the server and
  follows `live.show`. *On the lights* can only be picked while the open project is on the lights; after
  "Run X on the lights…" from the line under the transport, the target switches to it. GO on a show that
  was stopped resumes at the cue it stopped on (GO's name says so), otherwise it starts from the playhead.
- **Keys**: Space is GO (also after clicking a transport button with the mouse; a button reached with Tab
  keeps its own Space, so Tab to Stop and Space stops; on a focused clip or cue Space selects it),
  Escape stops (unless it closes a menu or dialog first), +/- zoom, Home/End move the playhead. On a clip:
  arrows move it, Up/Down change track, Alt + arrows change its end, Enter edits it in the inspector,
  Delete removes it. On a cue: H turns hold on and off. Ctrl+Z/Ctrl+Y undo and redo, Ctrl+S saves. The
  full list is under "Mouse and keys".
- **On a phone** (narrower than 900 px) the tab is a remote: pick a show of the project on the lights, then
  GO, Back and Stop, right under the picker, with a stopped show and its Resume just below them; the cue now
  and next, the hold and Night come after. Shows are edited on a computer. Brightness, Calm and Turn off are on the other tabs.
- A press inside the 0.5 s lockout says "GO ignored: pressed again too soon" for a moment; Night shows a
  notice with "Light up for an hour"; the Live tab says when a show from the Timeline is playing (anything
  picked there ends it).

## Timecode

A show can follow external timecode (phase 10): MIDI Time Code through the MIDI input, or Art-Net timecode. The hub
is `timecode.py`; following is `Player._tc_follow` in `timeline.py`; the base is `ShowMode._base` in `engine.py`.

**The hub** (`timecode.HUB`) keeps the latest position per source, `"mtc"` and `"artnet"`: hours, minutes, seconds,
frames, the rate (24, 25, 29.97 drop-frame, 30), when it arrived (monotonic) and the direction (1, -1, 0 standing).
`HUB.feed(source, h, m, s, f, fps, at=None, direction=None)` refuses anything out of range. Positions are converted to
seconds of real time: 29.97 drop-frame counts frames as SMPTE 12M does (the labels `;00` and `;01` are skipped at every
minute but each tenth) and runs at 30000/1001 frames a second. Between messages a moving code is carried forward by its
age, at most 0.1 s (`EXTRAPOLATE`); the same frame arriving again within 1.5 frames (a sender that repeats packets)
keeps its first arrival as the reference. No code for 0.5 s (`FRESH`) counts as stopped.

- **MTC** (`timecode.MTC`, one per MIDI device, fed from `controls.Midi.drain` with each message's arrival time, so a
  frame's delay in draining doesn't shift the position). Quarter frames `F1 0nnn dddd` are assembled only when all
  eight pieces arrive in order: 0 → 7 forward, 7 → 0 backward (anything out of order, or a change of direction, starts
  the set again). The value is the frame of the set's first piece; the eighth arrives two frames later, so the
  position taken is the value + 2 frames forward and − 2 backward. A full-frame sysex `F0 7F <device> 01 01 hh mm ss ff
  F7` (any device id; `hh` carries the rate in bits 5–6) sets the position as it is, standing, and drops a half
  collected set. MTC is read only from devices turned on in Inputs. With Windows' MIDI API the input gets 8 sysex
  buffers of 256 bytes (`midiInAddBuffer`); a filled one is copied in the driver's callback and handed back between
  frames (`WinMMBackend.recycle`, under the backend's lock, which `close` also holds through stop, reset, unprepare
  and close; when it is busy, recycle leaves the work to the next frame, so the render thread never waits on a driver
  that hangs while a device is unplugged). A broken sysex (`MIM_LONGERROR`) gives its buffer back unread. A failing call is logged once per call
  and code.
- **Art-Net**: `netin.py` parses `OpTimeCode` (0x9700) and calls `HUB.feed("artnet", ...)`.

**The show's field** (validated in `clean_show`, so in `clean_shows`, imports and saves):

```json
"timecode": {"source": "mtc", "offset": "01:00:00:00", "fps": 25}
```

`source` is `"mtc"` or `"artnet"`; `offset` is `hh:mm:ss:ff` (`;` before the frames is read too; written with `:`),
read at `fps` (24, 25, 29.97 or 30; default 25), hours 0–23 and frames below the rate. Absent or `null`: the show
doesn't follow. Unknown keys inside are kept.

**Following** (only while that show is the one on the lights, in the show mode):

- `Play` (or GO on a stopped show, or a restart that resumes it) arms it: the playhead waits for code, with the base
  showing. The base is the mode before the show, the one Stop goes back to. Play hands that running mode over to the
  show mode as its base (a cut, as the frame is the same, which leaves a mode crossfade already under way as it is;
  `_switch_mode(..., handover=True)` neither stops nor starts it). Stop hands a running base back the same way, so it
  never starts again from dark: a cut while only the base shows, else the usual fade, during which the show's share
  of the base is the frame the engine rendered for that mode just before (`engine._rendered`). Otherwise the show mode
  starts the base when first needed and stops it when the show mode stops. A base the engine renders itself in that
  frame is never rendered a second time.
- Playing the following show again (`POST /api/show/play` with the same show) ignores `at`: the code places it.
- The playhead is `code − offset`. Code inside `[0, length)` starts the show there. Steps of at most 2 frames (at the
  code's rate) are followed in place, and cues passed on the way forward are reached (cue outputs, the saved state).
  A larger step jumps: with Calm on a crossfade with the fade of the cue at or before the target (2 s before the first
  cue), with Calm off a cut.
- Code outside the range shows the base. The show and the base crossfade over 0.5 s (`TC_BASE_FADE`) with Calm on and
  cut with Calm off. While only the base shows, the show renders nothing (its clips for the expected entry are still
  built ahead).
- No code for 0.5 s: the playhead holds where it is (the show stays visible; effects keep moving).
- Hold cues don't stop it. `POST /api/show/go`, `/back` and `/pause` answer 400 "This show follows timecode: the code
  moves its playhead."; the control actions do nothing.
- Stop ends the show mode as before, so following ends with it; code arriving afterwards does nothing until the show is
  played again. Saving the playing show without `timecode` lets it play on by itself from where it is; saving it with
  `timecode` makes it stand until code comes.

`live.show.timecode` is `null`, or `{"source", "state": "waiting" | "running" | "holding" | "outside", "code":
"hh:mm:ss:ff" | null, "offset"}`. `holding` covers a stopped code and one that stands still.

**UI.** The show settings in the inspector: *Follow timecode* (Off / MIDI (MTC) / Art-Net), *Offset (hh:mm:ss:ff)*,
*Frame rate*, and a readout of the incoming code (`GET /api/timecode`, polled twice a second while such a show is open).
The hint says that following starts with Play on the lights, and the readout adds "Not armed: press Play on the
lights." when code comes in but this show isn't following it. The transport line (and the phone's remote) says
"Waiting for / Following MIDI timecode", "… stopped: the show holds" or "… is outside the show"; GO, Back and Pause
are dimmed with the reason as their title, and **TC** follows the time in the transport while it follows on the
lights. The preview plays the draft by itself.

## Controls

Phase 4's button actions get `{"do": "show_go"}`, `{"do": "show_back"}` and `{"do": "show_stop"}`
(`docs/inputs.md`). They work only while a show of the project on the lights plays, and never while Night
is on.

## The API

Everything is local only (the internet gets a 403). Bad input gets a 400 with a readable `detail`, never a
422 or 500; an unknown project or show is a 404.

| Call | What it does |
|---|---|
| `GET /api/projects/{id}/shows` | `{project, shows: [{id, name, length, loop, tracks, clips, cues}] (counts), effects: [{id, name, colors, scene, builtin, live_data}], groups: [{id, name, color}]}` |
| `POST /api/projects/{id}/shows` | `{name}`: a new show (300 s, one whole-room track); `{duplicate: sid, name?}`: a copy. `{show}` |
| `GET /api/projects/{id}/shows/{sid}` | `{show, missing: {effects: [ids], groups: [ids]}, rev}` |
| `PUT /api/projects/{id}/shows/{sid}` | `{show, rev?}`: save it (the id in the path wins; a new id adds a show). `{show, missing, rev}`; 409 with the show as it is now if it was saved since `rev` |
| `DELETE /api/projects/{id}/shows/{sid}` | `{ok: true}` |
| `POST /api/projects/{id}/shows/frame` | `{show: draft, t, client, solo?: [track ids], from?: {t, mix}}`: the draft at t on the project's room, simulated. `{tubes: [hex RGB, 120 samples per strip], error, t, from, busy?}`. Read-only. `from`: a cue's fade in one request, the draft at `from.t` blended with t, `mix` 0..1 the weight of t (default 0.5); the response's `from` is the blend the frame shows (`{t, mix}` or null). Within the time budget the last frame is served again, with the `t` and `from` it was made for; `busy: true` is a dark stand-in (above). `heads`: where the clips' effects point the moving heads, as in the live feed, once one of them has the node Aim; they turn at their own speed, per client |
| `POST /api/projects/{id}/shows/film` | `{show: draft, fps: 24\|25\|30\|50\|60, hold?: 0..60 s}` starts a film: `{film, frames, seconds, fps}`; 409 while another is made. `{film, from: frame number}`: `{from, frames: [{tubes: [hex RGB; one colour for a one-LED fixture], t: the playhead, heads?, jets?}], done, error}`, in order (the last answer can be asked for again). `{film, stop: true}` gives it up |
| `POST /api/show/play` | `{project, show, at: seconds \| cue id \| null}` -> `live.show` |
| `POST /api/show/go`, `/back` | `{}` -> `live.show`; 400 "No show is playing." |
| `POST /api/show/pause` | `{paused: bool}` -> `live.show` |
| `POST /api/show/stop` | `{fade?: 0..30}` -> `live.show`; nothing playing: nothing to do |
| `GET /api/timecode` | `{sources: {mtc, artnet: null \| {code: "hh:mm:ss:ff", fps, age: s, running, direction: "forward" \| "backward" \| "still"}}, show: live.show.timecode or null}`. Read-only, also from the internet (nothing in it is private) |
| `DELETE /api/fx/{id}?force=` | 409 `{detail: {message, shows: [{id, name}]}}` when shows use it |
| `GET /api/fx/{id}/usage` | `{effect, shows: [{project, id, name}]}`: the shows that would make that DELETE answer 409 (the project on the lights; none for a built-in effect), so the Library asks once. Cheap (the store's cache); 404 for an unknown effect |

`?by=` (or `"by"` in the body) names who acted, for the activity line.

The WebSocket's `live` message and `/api/state` have a `show` key: `null` until a show has played since the
start, then

```json
{"project": "demo", "id": "s-club-night", "name": "Club night", "t": 42.5, "length": 240, "loop": true,
 "playing": true, "paused": false, "holding": false, "ended": false,
 "cue": {"current": {"id": "q-doors", "name": "Doors", "at": 0},
         "next": {"id": "q-warm-up", "name": "Warm-up", "at": 40, "hold": true}},
 "fading_to": null, "by": "Anna", "stopped": null, "ignored": null, "error": null, "timecode": null}
```

`playing`: the show mode is on the lights. `holding`: stopped at a hold cue. `ended`: a non-looping show at
its end. `fading_to`: the cue id during a GO or Back crossfade. `ignored`: a GO or Back that came too soon
(above). `error`: null, or a clip that failed ("Aurora on Ring failed: …", above). `timecode`: null, or the state of a
show following timecode ("Timecode", above).

## Layers

Live's layers (`layers.py`, `web/layers.js`) reuse the show compositing for a standing stack of effects on
groups, played on top of whatever Live shows. They belong to the project on the lights.

**Format.** `state.json` has `layers: {project id: [layer, …]}`, bottom first, at most 8 per project:

```json
{"id": "l-3fa9c1", "group": "ring", "fx": "aurora", "level": 0.6, "on": true}
```

`id` follows the show ids' rule (a new layer without one gets `l-` + 6 hex digits). `group` is a group of
that project and `fx` an effect of its library; `level` is 0..1 (rounded to 0.001); `on` is a bool. A
stored layer whose group or effect has since been deleted may be sent back unchanged: it is kept, reported
with `missing: "group" | "effect" | "both"` and renders nothing. Errors name a layer by its place counted from
the top, as the page lists them ("Layer 2 from the top: …").

**Rendering.** `layers.Runtime` holds a `timeline.Renderer` of its own and draws all layers as one plan, a
track per layer with the layer's group mask, at weight `level x fade`. The base is the frame Live made (the
look, Music sync or an effect), so a layer at level 1 replaces its group and at 0.5 mixes half and half;
layers above cover layers below the same way. Each layer fades over 0.5 s when it is added, removed or
switched; a removed layer stays in the plan until it has faded out. A layer whose group or effect changes gets
a new internal key, so nothing cuts in one frame: a new effect on the same group fades in over the old one, which
stays just below it until it is covered; on a new group the old one fades out while the new one fades in
(reordering is instant). A new layer is built ahead (as a show
clip is) and starts fading in once its effect is ready, so adding one never stalls a frame. A failing effect
logs `! layer …` once and shows nothing; `live.layers.error` names it ("Aurora on Ring failed: …").

**Where it runs.** In `Engine.run`, after the look and before Locate, brightness and the outputs. The whole
stack fades out over 0.5 s (and is skipped once dark) while a show plays (`paused: "show"`), the lights are
off (`"off"`) or WLED shows its own look (`"wled"`). Night dims it with everything else; while Night keeps the
lights dark the API reports `paused: "night"` so the page can say so. Switching the
project on the lights swaps the stack at once; each project keeps its list.

**API.** Both answer hostile input with a readable 400.

| Call | What it does |
|---|---|
| `GET /api/layers` | `{project, items: [{id, group, fx, level, on, name, missing}], groups: [{id, name, color}], max: 8, paused: null \| "show" \| "off" \| "wled" \| "night"}` for the project on the lights (also in `/api/state` as `layers`) |
| `PUT /api/layers` | Local only. `{project, layers: [...], by?}`: replaces the list (bottom first) and answers with the state. 409 "Run X on the lights first" for another project; 404 for an unknown one |

The activity line says "added the layer Aurora on Ring", "removed the layer …" or "changed the layers".
The live message has `layers: {on, error, fps}` while any layer exists, else null. `fps` is the engine's frame
rate smoothed over about 2 s: heavy layers cost what an 8-track show costs (8 node-graph effects on a 20,000-LED
project bring the engine from 37 to about 22 fps), so the page shows the measured rate ("The lights run at 22
frames per second instead of 40. Fewer or lighter layers bring the rate back up.") once it has stayed under 30
for 3 s. MCP's `lights_now` lists the
layers bottom to top; `play_effect` and `put_back` leave them alone.

**UI.** Live's **Layers** section (shown when the project on the lights has groups) lists the layers top
first: group, effect, level, on/off, up/down, remove, drag to reorder, and **Add a layer**. The Library's
layers button on an effect (**Play on a group…**) appends it on a chosen group. On a phone the level gets a
line of its own, and also in the narrow side column of a screen 1560 px or wider; between 900 and 1559 px the
section is at most 760 px wide. Remote visitors see the rows read-only. Edits are queued: the page keeps the list
as the last edit left it (new layers get their ids there), sends one PUT at a time, and builds every later edit on
that list until the server has answered, so quick edits never undo each other; a refused edit (400) redraws the
rows from the server's list. A new layer takes a group that has none yet, if there is one.

## The Demo room's show

`tools/make_demo.py` makes "Club night" (240 s, looping): eight tracks, one for each part of the club (Pars, Uplights, Ceiling tubes, DJ
wall, Booth, Moving heads, Bar, Blinders and strobes), with fades, and clips that overlap so they crossfade. Its cues: Doors, Warm-up
(hold), Build, Drop (CO2 jets, drawn), Breakdown (hold), Second drop (jets) and Last track. Play from the start; it waits at Warm-up for GO.

