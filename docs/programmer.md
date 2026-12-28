# The programmer, palettes, looks and cue lists

Values a person sets directly on lights of the room, over what plays (`programmer.py`, `fixture_pose.py`, the page
`web/programmer.js`), and looks played in order (`playback.py`, `web/playback.js`).

- **The programmer** is what you hold in your hand: one per project, on the server, shared by everyone who has the page open.
  Empty at every start. It is in **Blind** (nothing is sent) until someone puts it **on the lights**, and goes back to Blind
  when another project goes on the lights.
- **A look** is what the programmer held, saved under a name and played with a fade. It comes back after a restart.
- **A cue list** is looks in an order. GO takes the next, Back the one before. See "Cue lists".
- **A palette** is a colour, a position or other fixture values under a name. What uses one follows when it changes.

## What wins
From the bottom: the effect or show, Live's layers, what plays (looks and cue lists, the latest on top), the programmer, Locate, a held flash button, Night, brightness,
the power budgets. "Turn off" darkens all of it. A show takes a look's level and colour away while it plays; the look's positions stay.

- **Level** alone (0 to 1) is a share of what plays. **Colour** replaces what plays; a level with it is that colour's level.
- **Held attributes** (pan, tilt, zoom, gobo ...) stand in for the fixture's own values from the Patch, which are never written. What
  is let go of goes back to them. "Keep in the Patch" writes them, as a choice; the heads fade there.
- **Parts of a strip:** where several items cover an LED, the newest level counts and the newest colour; levels aren't multiplied.
- **Refused:** the dimmer, the shutter and a driven colour wheel (they follow level and colour), `fog` and `control`, and any
  value in a `strobe` or `other` range (reset, lamp, sound). The Patch can hold some of those; the programmer doesn't send them.

## Fades
Level and colour blend from what shows now, at least 0.3 s with Calm on. Pan, tilt, zoom, focus, iris and frost without ranges move over
the fade, at least 0.5 s, 2 s with Calm. Wheels, prisms and attributes with ranges change at once. Each value and each LED has its own fade:
a change to one light never cuts short, or starts again, what others are in the middle of.

## Cue lists
- **A cue names a look**, it holds no copy: change the look and every cue with it changes. What a cue's look doesn't hold is let go of; nothing
  "tracks" from the cue before. `fade`: else the look's own. `after`: seconds until the next cue goes by itself, else it waits for GO.
- **What plays** is up to 16 lists and looks at once, each with a level. The one that was started, or got a GO, last lies on top. Moving a
  level changes no order, and nor does a cue that goes by itself. A flash lies on top while it is held, and then goes back, both at once
  whatever the others' fades are; a level that is moved meanwhile is the one it goes back to.
- **A GO of a list that lies under others** brings it to the top in its cue's fade: the picture goes from the old order to the new one, on the
  LEDs that list touches. Whatever happens meanwhile (another GO, a flash, Stop) doesn't wait for it.
- **`mix`** says what a list does with level and colour: `latest` covers what is under it, `highest` gives each LED the brighter of the
  two, so it can only add light. Pan, tilt and other held attributes: always the latest.
- **The level** is how much of it shows, over what is under it. At 0 its heads are let go of too.
  Stop keeps it: the next GO starts at the same level, and it can be set before the list plays (not kept over a restart).
- **GO in the middle of a fade** goes on from where the light is. Two within 0.3 s count as one, since pads bounce. At the last cue GO does nothing,
  unless the list has `loop`.
- **What may come next** (the next cue of what plays, and what is on the page) is worked out ahead, one look at a time, since many heads take a
  tenth of a second to aim the first time. `Desk` keeps 48 looks worked out; a new room or palette makes them again.
- **The cue that is on the lights** can't be taken out of its list (409): go to another first. It can be moved, renamed and given another look.
- **A look played on the page Programmer** takes the place of the one played there before. One played on Live, from a pad or with
  `/playback/go` lies beside the others.
- **After a restart** the same cues play, at the same levels. An `after` starts its time again.
- **Going back to a version before phase 15b:** copy the project's `looks.json` and `controls.json` first (the office: in `mapping/`). The older
  version drops the cue lists and pages at its first save of a look, and shows no controls at all when one of them acts on a cue list.
- **Going back to a version before phase 15c:** copy the same two files, and `layout.json`, first. The older version leaves out, without a word, looks and
  palettes with a path or a person (and the cues that use them) and all areas that are off limits. A project with an effect that has the node Aim can't go
  on the lights in it: delete that effect first, or export it.

- **Going back to 0.17.0:** take away the controls that tap a tempo first (or copy `controls.json`). It doesn't know them, shows no controls at all for that project and won't
  put it on the lights.

### Ahead in the dark (`ahead.py`)
The switch on the page is called **Move heads in the dark**. Consoles call it move in black. A list with `"ahead": true` (off from the start; saved only when it is on, so other lists are saved as before and 0.17.0 plays the list without it) sends a
moving head that its cue leaves dark to where the next cue in the list that lights it wants it: pan, tilt, zoom, focus, iris, frost, gobos, prism and colour wheels. A colour made of
red, green and blue, or cyan, magenta and yellow, can't be set in the dark.
- **Dark** is read from the bytes, after effects, layers, other lists, the programmer, Locate and Night: no light in any cell, and a gobo wheel that is its own shutter has closed. After
  0.5 s of that, and when the cue has faded in, the head goes, at the speed that `limits.py` counts on, a third of it under Calm. A fixture that can't go dark (no dimmer, colours or closing shutter) stays.
  So does one whose own channel for the speed of pan and tilt is above 0: how slow that makes it isn't known.
- **Where the head is** is worked out from that speed too, not only from the values: a pan with a range of its own (a reset at the end, say) is sent there in one step, and the light still
  waits until the head has turned.
- **Fading out:** a value that the dark cue doesn't hold (its level is all it has, say) stays where it is until the head has been dark for 0.5 s. Then the head goes ahead, or to the Patch's
  value. Without the option it goes there during the fade, so the head swings while it fades out, and so does one that is slowed by its own speed channel. A cue that holds a position of its own
  turns the head there in its fade, as always. Something that lights the head after that finds it away (*Whoever lights it*, below). A cue without a position, or the programmer, that lights it before
  the fade is over puts its light out first (0.3 s); it turns in the dark and is lit when it is there. Is it lit by something else all through the fade (an effect
  that the cue doesn't cover), it goes to the Patch's value in the light 0.7 s later, as slowly as it would have without the option.
- **Two heads on one address** (`outputs._twins`) are one head here: what is said about one of them holds for both.
- **Which cue:** the next one after this that lights the head. With `loop` it goes on from the first, never past the cue that is on. Is there none, the head has its own values, as without this.
  To a path or a person: where the movement begins. A head that is on that path already, or that an effect aims, keeps to it.
- **Whose head:** one that another list or look, or the programmer on the lights, says anything about is left alone (a list at level 0 says nothing). Of two lists with `ahead` the top one has it.
- **Whoever lights it owns its values.** If anything else lights a head that is away, it stays dark, goes back to its own values as fast as it can turn, and is lit when it is there. So the
  light can come up to a few seconds late, once: after that the head stays home until its list's next GO. The other ways would be light on a head that swings, or a head that points
  where that light wasn't meant.
- **GO** to a cue on whose way the head is, with a position: it goes on from where it is, in the cue's fade, and its light isn't held back. That swing is the rest of the one it would have done without this.
  Back, a jump, another cue, or a cue that holds no position: it goes back dark first, as above. Nothing jumps when the list is stopped, changed or moved, or the option is turned off.
- **Identify** flashes the head where it stands: it is over before most heads have turned.
- **Areas off limits** are worked out after this, from where the head really is.

`Ahead` lies over `Moves` in the outputs thread: `Moves` keeps the values that would be sent without it. `Desk.look_ahead` works out where the heads go, on the playback thread, one look at a time.
200 heads on their way take 1 to 2.5 ms a frame. `tests/test_ahead.py` plays random lists, with and without the option, and compares every frame's bytes.

**Pages** are for controllers: 8 places each, with a list, a look or nothing. The page belongs to the project, so everybody and every controller
is on the same one. Changing it changes no light. A fader that stands somewhere else than its list's level does nothing until it has met it; motor
faders are sent there. The actions for faders, pads and OSC: `docs/inputs.md`.

## Aiming
`aim` is a point in layout space: x along the room, y across it, z down from the ceiling, metres. The server works out pan and tilt
from the fixture's place, mounting and profile, and does it again when any of them changes. There are usually two answers;
the one nearest to where the head stands (or was aimed before) is taken. A change of `flip` takes the other, and the head stays that way
round while it is aimed. An answer that would send a refused value (pan in a reset range) isn't used. Heads with several light cells can't aim yet. Out of reach: the nearest the head can do,
with `ok: false` and `off`, how far from the point the beam passes (metres).

### Aims that move (`tracks.py`)
`aim` can also be one of these, in items, palettes, looks and so in cues:
- `{"path": "circle", "at": [x, y, z], "size": [rx, ry], "time": 8, "spread": 1}`, `{"path": "line", "points": [a, b], ...}` (to and fro, soft at
  the ends) or `{"path": "points", "points": [2 to 16 places], "back"?: true, ...}` (round and round at one speed; `back`: to and fro). `time`: seconds
  a lap, 0.5 to 600. `spread`: 0 = all at the same place on it, 1 = evenly along it. Heads with exactly the same path in one look share it.
- `{"person": "nearest" | "first", "to": [x, y, z], "height": 1.2, "lost": "stay" | [x, y, z]}`: the person nearest to `to`, or who has been there longest, at
  `height` metres above the floor. When nobody is there the head stays for 4 s, then goes to `lost`. Somebody else is followed first when they are 0.5 m nearer.

A `Crew` works them out once a frame, in the outputs thread, for all such heads together (200 heads: under 1 ms). Each head is led after its point from where
it was, so it keeps the nearest of its two answers. It turns at most as fast as the profile's `physical.speed` (`[pan, tilt]` in degrees a second), else 180 and 90,
and a third of that with Calm on. A head that can't keep up cuts the corners. The start fades in from where the head stands. In Blind the page shows where the
movement begins. A circle round a head that hangs or stands in its middle meets the end of the pan: the head then turns all the way back, lit. Put the circle
beside the head, or use a line, if that shows. "Keep in the Patch" keeps that place too.

People come from `people.py` (`People.tracked()`), as reported. `Follow` leads each by their speed, so a beam stays within 0.3 m of somebody who
walks 1.5 m/s when the sensor reports 10 times a second or more. With one report a second it runs behind in the turns, by up to about a metre.

### Effects that aim
A graph's node **Aim** (`docs/node-graph.md`) gives a point and an amount for each head whose fixture has `"effects": true` ("Effects may aim this head" in the
Patch, `PATCH .../fixtures/values`). An effect aims the heads it is drawn on: a layer or a track of a show on a group turns the heads of that group, no others. Where several aim
the same head, the one on top has the last word: a layer over the effect that plays. `graph.Aimer` asks each node once a frame in the render thread, and the same `Crew` turns the heads. Looks, cue lists and the programmer win over it for the heads whose pan or tilt they hold.

## Off limits (`limits.py`)
Areas in the room that no moving head may light: `limits` in the layout file, `[{"id", "name", "points": [[x, y], ...], "from", "to"}]`, 3 to 24 corners and the heights between which it
reaches, in metres above the floor (the room's height in Mapping; if a fixture is placed lower than that, an area reaches down to it as well); at most 16. `GET/PUT /api/projects/{id}/limits` (`{"areas", "was"}`; 409 when somebody changed them meanwhile).

The check is the last thing before values go out (`PixelPlan.fill` in `outputs.py`), so it holds for effects, layers, looks, cue lists, the programmer, Locate and held values
alike. A head whose beam may touch an area is dark; its pan and tilt go on as told. The beam is a cone: the profile's angle or the zoom as sent (15° if unknown, 45° for a zoom whose width isn't known), 15° more behind a prism and 10° behind a frost
filter, and 2° on each side. A real head is slower than its values, so `limits.py` keeps an interval of where it may be, from how fast it turns at least (120°/s pan and 80°/s tilt, or
0.7 of the profile's `speed`; a fifth of that while its speed channel isn't 0) and 0.25 s before it starts. All of the interval must be clear before it lights. It goes dark
in the very frame a value is sent, and comes back when it has been clear for 1 s with 1.5° to spare (3 s without), fading up in 0.5 s, or 2 s with Calm: a head at an
area's edge doesn't flash. After a start, a new address in the Patch or a change of project all heads
are dark until each may have come where it is told (up to about 5 s). The same goes for the first area in a project that is on the lights.

An area holds within moments of being saved. For hundreds of heads the exact check then takes some seconds to work out, and up to a minute or two with many areas of many corners. Until a head's is
there it is measured against a ball round each area, so it may be dark although its beam goes past; Live says "Working out which moving heads…". A save in the meantime goes on from what is done.

Areas in the file that can't be read (changed by hand) are kept as they are by every other change, and all moving heads are dark until the areas are saved in Setup.

A head that has no place in the room can't be checked: the page names it, and it is kept dark only if an area has `"unplaced": true`. `limits` in the live feed says
`{"dark": {mac: why}, "unknown", "working", "fault", "unread"}`. Why: `"area"`; `"close"`: the lens is in an area or within 10 cm of it, so the head is always dark; `"place"`: it can't be
checked; `"lit"`: it should be dark, but has neither a dimmer, colours nor a shutter that closes, so nothing can make it dark (the page names such heads from the start).
Areas in the file that can't be read (`unread`, changed by hand) keep all moving heads dark until the areas are saved again on the page.
If the check itself fails, every moving head is dark and `fault` says why.

**What it is not:** a certified safety function. It believes the mounting in the Patch and that the fixture does as told. It is for glare and comfort. Lasers, and anything else that can hurt
somebody, need their own protection.

## The API (local network only)
All under `/api/projects/{id}`. Errors are 400 with a sentence, 409 when something changed since or is in use.

| | |
|---|---|
| `GET /programmer` | the state, below |
| `POST /programmer` | `{"set": [item], "fade"?, "by"?}`: sets what each item names. `null` takes it away, the rest stays. → the state |
| | `{"put": [item], "rev"}` instead: each place gets exactly that item, one with no values is let go of, and the last one of a strip lies on top (undo). 409 if someone changed the programmer since `rev` |
| `POST /programmer/clear` | `{"rev"}`: all of it, 409 if someone changed it since. `{"items": [place], "rev"?}`: only those. → the state |
| `POST /programmer/live` | `{"live": true}` on the lights, `false` Blind. 409 if the project isn't on the lights. → the state |
| `POST /programmer/keep` | the held attributes become the fixtures' own values in the Patch → the state, `"changed"` |
| `GET /looks` | `{"palettes", "looks", "playing"}`, each with its `rev`; a look has `count` and `uses` (palette ids), not its items |
| `POST /looks` | `{"name", "fade"?}`: what the programmer holds, as a new look. `{"id", "rev", "name"?, "fade"?, "record"?: true}` changes one; `record`: it gets what the programmer holds now; `"items"`: it gets those, to put back what it held. → as GET, and `id` |
| `GET /looks/{id}` | the look with its `items`, and its `rev` |
| `DELETE /looks/{id}?rev=` | 409 while it is on the lights (one that waits in another project is stopped) |
| `POST /looks/{id}/play`, `POST /looks/stop` | `{"fade"?}`; play: only the project on the lights, stop: any → as GET, and `programmer`: the state |
| `POST /looks/{id}/load` | its values into the programmer, over what it holds, or with `{"only": true}` in place of it; `"rev"`: 409 if someone changed the programmer since → the state |
| `POST /palettes` | `{"name", "kind", value}` a new one; with `id` and `rev`: changes it → as GET /looks, and `id` |
| `DELETE /palettes/{id}?rev=&anyway=` | 409 naming what uses it; `anyway=true`: they keep its value of now |

| `POST /lists` | `{"name", "mix"?, "loop"?, "cues"?}` a new cue list (`"ahead": true`: ahead in the dark); with `id` and `rev`: changes what it names. `cues` is always the whole order: `[{"id"?, "look", "name"?, "fade"?, "after"?}]`; keep the ids, so that what plays stays on its cue → as GET /looks, and `id` |
| `DELETE /lists/{id}?rev=` | 409 while it is on the lights. Its places on the pages become empty → as GET /looks |
| `GET /lists/{id}/next` | what a GO of it would show now: `{"cue": id or null at its end, "look", "strips": ["#rrggbb"]}`, a colour for each strip: the mean of its LEDs, as bright as the brightest. Only the project on the lights |
| `POST /pages`, `DELETE /pages/{id}?rev=` | the same for a page: `{"name", "slots": [{"list": id} \| {"look": id} \| null]}` |
| `GET /playback` | `{"project", "on_lights", "plays", "page"}` |
| `POST /playback/go` | `{which, "to"?: a cue's id, "fade"?}`: starts it, or takes the next cue. Only the project on the lights. → as GET, and `changed`: false when nothing happened |
| `POST /playback/back`, `/stop`, `/level` | `{which, "fade"?}`, `{which, "fade"?}` (without which: all of it), `{which, "level": 0..1}` |
| `POST /playback/page` | `{"to": id}` or `{"step": 1}`, `{"step": -1}` |

`GET /looks` has `lists` and `pages` too, each with its `rev`. `DELETE /looks/{id}` is 409, naming the lists and pages that use the look; with `anyway=true` their cues
and places with it go too. **which:** `"list": id`, `"look": id`, or `"slot": 1..8` on the page of now.

**Plays:** `[{"key", "list", "cue", "cue_name", "n", "of", "next", "level", "name"}]`, the one on top last; a look has `"look"` in place of
the cue's fields. `key` is `q:<list>`, `l:<look>`, or `look` for the one played on the page Programmer. `next` is a cue's id, or null at the end.

Ids of palettes, looks, lists, pages and cues: 1 to 60 letters, digits, `_ . : -`, and not only dots.

**A place:** `{"mac", "output": 1, "from"?, "to"?}`. Without from and to: the whole strip. A DMX fixture is output 1.

**An item:** a place and any of
`"level": 0..1`, `"color": "#rrggbb"`, `"values": {attribute: DMX value}` (0-255, or 0-65535 with a fine channel; `null` per attribute
takes it away), `"aim": [x, y, z]` (or a path or a person, above), `"flip": bool`, `"use": {"color" | "position" | "beam": palette id}`. A value set by hand lets go
of its palette. Pan or tilt by hand lets go of the aim, and the other way round.

**The state:** `{"project", "rev", "live", "on_lights", "by", "at", "fade", "items", "heads", "lost", "look"}`.
- `heads`: `{mac: {"pan", "tilt", "beam" (degrees, only what it has), "ok", "off"}}`, where each head that the programmer or the look on the lights sets ends up.
- `lost`: `[{"mac", "attr"?, "why"}]`, at most 50: what couldn't be done.
- `look`: the id of the look on the lights; `look_heads` then as `heads`.

**A palette's value:** colour `"color"`; position `"aim": [x, y, z]`, or `"fixtures": {mac: {"pan", "tilt"}}`; beam `"profiles": {profile id:
{attribute: value}}`, since a value means something else in another profile.

**The live feed (`/ws`):** `state.programmer` is `{"rev", "looks", "live", "holds", "look", "look_name"}` (`holds`: how many items), and with something playing or on a page `plays` and `page`; read the state again when `rev` moves, and `/looks` when
`looks` or `look` does. A `live`
message has `heads: {mac: [pan, tilt, beam]}` (degrees, `null` for what a fixture hasn't got) with every head held: in a connection's
first message, while they move and once when they have arrived. `{}`: none is held, all point as the Patch says. Without
`heads`: as before.

A `live` message has `playback: {key: level}` when a level has moved, and a connection's first one: what plays, and what has been given a
level to start at.

It has `ahead: {mac: [list, cue, there]}` in a connection's first message and when it changes: the heads that have gone ahead in the dark, to which cue, and whether they are there.

**Limits:** 2,048 items, 200 palettes, 200 looks, 100 cue lists with 200 cues each, 16 pages, 4 MB in a project's `looks.json` (the office: `mapping/looks.json`, only once saved).
