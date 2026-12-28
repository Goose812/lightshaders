# Outputs: Art-Net, sACN, USB DMX, OSC, MIDI out, power switches, power budgets

What Lightshaders sends besides WLED's DDP frames. The code is `outputs.py`; MIDI outputs are in `controls.py`.

- **Outputs belong to a project, and only the project on the lights sends.**
- Pixel controllers and DMX fixtures are devices, in the project's `devices.json`; the universes the fixtures are
  patched into are in its `universes.json`. The rest is in its `outputs.json` (written on the first save that isn't empty and deleted when emptied).
- **Without any of it nothing changes:** no extra thread or socket, and the DDP packets are byte-identical.
- **Threads:** the render thread limits the frame (budgets, a supply warming up) and hands it over. Art-Net, sACN
  and OSC packets leave from the `outputs` thread; names are looked up, switches called and MIDI sent on others.
  If that thread falls behind, it skips to the newest frame.
- **No listening:** nothing here receives from the network, apart from the answers to its own HTTP calls. That is
  also why Art-Net leaves from a port of its own choosing instead of 6454.
- **USB DMX** (`usbdmx.py`) has a thread per interface in use, and none before a project on the lights has a USB
  DMX device.

## When a file can't be read

A budget protects a supply, so a broken file never counts as "no budget".

- **No `outputs.json`:** no outputs. That is the only way to have none.
- **Every save** also writes `outputs.good.json` beside it. It follows a file changed by hand once the project is on
  the lights, and goes when the outputs are emptied.
- **The file can't be read, or a switch or budget in it isn't valid:** the last good outputs are used for that part,
  the status and `GET .../outputs` have an `error`, and the file is tried again every second.
- **An OSC target or cue message that isn't valid** is left out; everything else is used.
- **No good copy either:** no switch is touched, and every LED is held to about 20 % (no colour value above 51 of
  255, the hue kept; dimmer scenes don't change) until the outputs are saved again (`capped`). Such a project can't be put
  on the lights, but one that is already on them when Lightshaders starts stays there.
- **`groups.json` can't be read:** a budget keeps the LEDs its group had; after a restart that isn't known, and the
  20 % applies. A switch with groups waits. The file is tried again every second.

## Addresses

- Allowed: `192.168.x.x`, `10.x.x.x`, `172.16-31.x.x`, `169.254.x.x` and `127.x.x.x`, for one host (an address
  ending in `.0` or `.255` is refused), and names: a plain one (`studio-pc`) or one ending in `.local`.
- A name is looked up when something is sent, not when it's saved, and again every 60 s. Every answer is checked,
  and packets go to the address that was checked. A name that leads off the local network gets nothing, and the
  status says so. A name that stops answering keeps its last address for up to 10 minutes.
- HTTP switches: `http://` only, no user name or password, and redirects aren't followed.
- **Exporting and importing drop every address** (`"address_dropped": true`). An imported project sends nothing
  until someone types them in. That goes for sACN multicast too: save the device's address field, empty or not,
  to confirm it. Duplicating a project keeps them.

## Pixel controllers: Art-Net and sACN

```json
{"mac": "n-ab12cd34", "name": "Bar node", "strips": [170, 170, 60],
 "protocol": "artnet", "ip": "192.168.1.60", "universe": 0, "channel": 1, "pixel": "GRB", "footprint": 3}
```

| Field | Values |
|---|---|
| `strips` | 1-64 strips of 1-4096 pixels (128 strips, 20,000 LEDs and 256 universes per project) |
| `protocol` | `artnet` (ArtDmx, UDP 6454, unicast) or `sacn` (E1.31, UDP 5568, unicast or multicast) |
| `ip` | The controller's address. sACN may have `null`: multicast to each universe's group, `239.255.<hi>.<lo>`. Required in a `PATCH` that changes `protocol` |
| `universe` | The first one. Art-Net 0-32767 (net, sub-net and universe as one 15-bit number; Art-Net 4 advises against 0, but it works), sACN 1-63999 |
| `channel` | The first pixel's first DMX channel, 1-512, with room for at least one pixel |
| `pixel` | `RGB RBG GRB GBR BRG BGR RGBW GRBW DRGB DRGBW`. W is min(r, g, b), taken out of the colour. D is a dimmer channel, always 255 (brightness is in the colours) |
| `footprint` | Channels per pixel, from the pixel's own length to 512. The unused ones are 0 |
| `priority` | sACN only, 1-200 (100) |

- **Universes:** the strips follow each other and run on from universe to universe. A pixel never straddles two
  universes: 170 RGB or 128 RGBW pixels fit in one. After the first universe, pixels start at channel 1.
- **A DMX fixture** is set up with a channel profile in a universe (see "DMX fixtures" below), or the old way as a
  strip of 1 pixel: a 7-channel par with RGB first is `"pixel": "RGB", "footprint": 7`, one with a dimmer first `DRGB`, and the
  other channels stay 0.
- **Fixtures sharing a universe** at the same address are sent as one packet, also when one is set up by name and
  the other by IP. Overlapping channels (the whole footprint counts) are an error in the status on both devices; both
  are sent all the same. An sACN universe sent both to an address and by multicast is sent too, with a `warning` on
  each output that does it (a controller that receives both may flicker).
- **At most 256 universes per project.** In a file changed by hand, a device over that gets an error and is not sent.
- **Every frame, 40 a second**, all 512 channels of each universe, with the gamma and brightness WLED gets.
  In the mode "WLED's own" these devices are dark.
- **Sequence numbers** count per universe: 1-255 for Art-Net (0 means "no sequence"), 0-255 for sACN.
- **sACN's source** is "Room Lights", with a CID made from the computer's name, the same at every start.
- **When the project leaves the lights** (or Lightshaders stops), each universe gets 3 black frames, and sACN 3
  packets marked stream-terminated after them, 25 ms apart.
- These devices never answer, so their status is packets per second, not online or offline.
- Not there: ArtPoll, ArtSync, RDM, sACN universe discovery and sync. Pan, tilt and gobos are held values of a DMX
  fixture (below), not driven by the effect.

**On a WiFi, don't use multicast or broadcast:** the controllers can lose half of their packets. Give every sACN device an address.

## DMX fixtures

A DMX fixture is a device with a channel profile (`fixture`), patched into one of the project's universes:

```json
{"mac": "n-ab12cd34", "name": "Spot 1", "strips": [1], "universe": "u-ab12cd34", "channel": 1,
 "fixture": {"profile": "spot8", "channels": [...], "cells": 1, "values": {"pan": 32768, "gobo": 20}}}
```

- **One fixture is one device** with one strip of `cells` LEDs (1 for a par). It is placed in Setup > Mapping like
  any strip and gets the colour of the effect at that place.
- **`universe`** is the id of one of the project's universes (below), `channel` its first channel there (1-512). A
  fixture has no `protocol`, `ip` or `port` of its own: its universe says where it is sent.
- **Limits:** at most 512 fixtures per project, counted apart from the 64 other devices (WLED, virtual devices and
  pixel controllers). A fixture's strip doesn't count towards the 128 strips. "Add several fixtures" counts against
  the 512.
- **`values`**: the fixture's own held values (below), by attribute. Absent: every held attribute is at its home
  value.
- **Stored by reference:** in `devices.json` a fixture of one of the project's own profiles is
  `"fixture": {"profile": "c-…", "cells", "values"?}`, and the channels are stored once, in the project's
  `fixtures.json`. 512 fixtures of a 32 kB profile take about 90 kB, not 14 MB. A built-in profile's fixtures and a
  fixture whose channels differ from its profile's keep their channels in full. An entry stored in full (phase 14a
  before this, or by hand) is read as before and stored by reference on the next save of the devices; nothing is
  lost. The server expands the file once per change of `devices.json` or `fixtures.json`, and its checks are cached
  per profile, not per fixture. The device lists of the API (`GET /api/projects/{id}`, the replies of the device
  calls, `fixtures/add`) carry such a fixture without `channels`; `GET .../fixtures` has the profile's.
- **A fixture whose profile is not in the project** (deleted from `fixtures.json` by hand) has state `no_profile` and
  sends nothing; its entry is kept, and it sends again once that profile is back. On the lights this takes effect
  within a second (the engine watches the file's time and size; a save of the server's own reloads the outputs once).
  Adding or changing a fixture with a `c-…` profile the project doesn't have is a 400 ("No such fixture profile: save
  it under Fixtures first."), with or without its channels. Held values, a new address or a rename of such a fixture
  are refused with "Its profile isn't in this project: choose one."
- **A fixture stored with its channels under a `c-…` id that `fixtures.json` hasn't got** (the first builds of phase
  14a wrote them through the API, or a hand edit) is `no_profile` until the next save of the devices or the move of
  phase 9-13 fixtures, which write a profile of that id from its channels (named after the id) to `fixtures.json`
  first, then the fixture by reference, so it sends. Only channels that pass the profile checks (and the strobe check
  below) are taken; the first fixture of an id gives them, and one of the same id with other channels keeps its own.
  An id that a fixture stored by reference names is never made (those fixtures had another profile's channels). A
  plain read writes nothing. An import does the same with the file's fixtures; one it can't make a profile for is
  noted ("its profile isn't in the file").

### Universes

A project's universes are in its `universes.json` (there only while it has
some):

```json
[{"id": "u-ab12cd34", "name": "Stage left",
  "outputs": [{"protocol": "artnet", "ip": "192.168.1.70", "universe": 0},
              {"protocol": "sacn", "ip": null, "universe": 1, "priority": 100},
              {"protocol": "usbdmx", "port": "COM3", "kind": "enttec", "universe": 0}]}]
```

- **At most 256 universes per project, each with 1 to 4 outputs.** An output is Art-Net (`ip`, `universe`
  0-32767), sACN (`ip` or `null` for multicast, `universe` 1-63999, `priority` 1-200) or USB DMX (`port`, `kind`;
  universe always 0), with the same fields and checks as a pixel controller's (see "USB DMX" for `port` and `kind`).
- **Each universe's 512 channels are filled once a frame and sent to each of its outputs,** so one universe can go to
  a node and a USB interface at the same time with the same bytes.
- **A universe without an id** (a file written by hand) gets one: `u-` and 8 hex digits from a hash of its place in
  the list and its other fields, so it is the same on every read until the file is saved with it. One without a name
  gets its first output's ("Art-Net 0 · 192.168.1.70", "sACN 1 · multicast", "USB DMX · COM3"); a name made that way
  that is taken already gets " (2)", " (3)" and so on.
- **Output names:** each output in the patch and in the status has a `name` in that form ("… · no address",
  "USB DMX · no port" without one); errors use it, never the internal key.
- **A universe without fixtures sends nothing,** whatever its outputs are.
- **An output without an address** (`"address_dropped": true` after an import, an Art-Net output without `ip`, a USB
  output without `port`) sends nothing; the Patch says "Set the address." or "Set the port.".
- **Clashes:** two universes that send to the same (protocol, address or port, universe number) clash. Universes are
  claimed in the order of the list; the output that comes second sends nothing, and the error is on that output's row
  only: "“A” and “B” both send to Art-Net 3 · 10.254.0.40: this output of “B” sends nothing." (USB: "both use the USB
  interface on COM3"). The universe's other outputs still send.
- **A pixel controller on a universe's output** writes its pixels into that universe's row, as before phase 14a when
  pixel controllers and fixtures on one address shared a packet. Only channels that both use are an error, on both
  devices; both are sent all the same.
- **The 256-universe count** is per output key (protocol, address, universe number), for universes and pixel
  controllers together, as before.
- **A universe that fixtures use can't be deleted** (409, naming the fixtures). An empty one can.
- **A fixture whose universe is missing** (a file changed by hand, or an import whose universe didn't come along) is
  kept with state `no_universe`; it sends nothing, and the Patch and the status say why. A universe entry that isn't
  valid is left out the same way; the next save keeps the broken file aside instead of overwriting it.
- **A fixture that can't be read at all** (a channel of 600, an unknown field, a profile that doesn't check out) is
  a row in the Patch with state `broken`, the reason in `error`, after the other rows. Its universe, channel, width,
  cells and last channel are filled in where they can be read (the width from its own channels, else from its
  profile's), so the free channels count them; the rest is `null`. It sends nothing; the rest of the project is put on the lights. `fixtures/address` with a universe and
  channel repairs it, `fixtures/delete` removes it, and a save of the project keeps it as it is.
- **An imported QLC+ fixture without a matching profile** (`"qlcplus": {..., "choose_profile": true}`, every channel
  fixed at 0) has state `choose_profile`: it sends its zeros until a profile is chosen, which removes the mark.

### Fixtures of phases 9-13

Until phase 14a a fixture had its own `protocol`, `ip` (or `port` and `kind`), `universe` number and `priority`.

- **Such a project is converted when it is read** (opened or put on the lights; listing projects doesn't convert
  it): one universe per distinct output (protocol, address or port, universe number, kind), named as above, and
  each fixture rewritten to point at it with the same first channel. sACN fixtures of one universe number that had different priorities share one
  universe with the highest of them, which is what was sent.
- **It is written at once and only once:** `universes.json` first, then `devices.json`, each through the atomic
  write. The old `devices.json` is kept beside it as `devices.pre-14a.json` (never overwritten by a later
  conversion). The bytes sent stay the same (tests pin them).
- **A project without such fixtures is never written**: its `devices.json` stays as it is and
  no `universes.json` appears.
- **The API bodies of phases 9-13 still work:** a `POST` or `PATCH` of a device with `fixture` and `protocol`, `ip`,
  `port`, `kind`, `priority` or a `universe` number joins the universe that has that output among its outputs (an
  sACN one keeps the higher priority), or makes one. The reply is in the new form. Pixel controllers keep their own
  `protocol` and `universe` number as before. A fixture changed into a pixel controller sends to its universe's first
  output that has an address; when none has, the reply is a 400 that asks for the protocol and address.
- **Exports** carry `universes` with every output's address and port dropped. **Imports** drop them too (an imported
  project never sends on its own), and convert the fixtures of an export from phases 9-13 the same way. Such an
  export has no addresses, so fixtures that were on different nodes with the same universe number land in one
  universe; where their channels meet, the import reply's `notes` names them ("… doesn't say whether they were on one
  node"). An output saved again without `address_dropped` sends. A universe name that is its first output's made-up
  one with the address in it ("Art-Net 3 · 10.254.0.40", "USB DMX · COM3") loses the address on export and import
  ("Art-Net 3", "USB DMX"; " (2)" and so on when taken); a name someone typed stays.
- **A fixture an import can't use** is kept: as a `no_profile` row when its profile is missing from the file, as a
  `broken` row when a channel doesn't check out; the import reply's `notes` has one sentence per such fixture ("Fixture
  “X”: its profile isn't in the file. …" for the first), at most 10, then how many more.
- **No `VERSION` bump:** the conversion happens on read, and a project of phase 14a opened by an older build loses
  its fixtures' universes. To go back: in a converted project, put `devices.pre-14a.json` back
  as `devices.json` and delete `universes.json`; fixtures added or changed since are not in that copy.

### Channels

`channels` lists every channel in DMX order, from `channel` on, at most 512 in all. A channel is one of:

| Form | Channel |
|---|---|
| `"dimmer"`, `"red"`, `"green"`, `"blue"`, `"white"`, `"amber"`, `"uv"`, `"cyan"`, `"magenta"`, `"yellow"` | A level, driven by the effect's colour |
| `"fine:<level>"` | The low byte of a 16-bit level; the level's own channel is its high byte |
| `{"fixed": 0-255, "name"?}` | Always that value |
| `{"attr": "<attribute>", "name"?, "home"?, "ranges"?}` | An attribute channel |
| `{"attr": "<attribute>", "fine": true}` | The low byte of a 16-bit attribute |

**Attributes**, one of each per profile:

- **driven by the effect:** `dimmer` (a dimmer with ranges; a profile has `"dimmer"` or `{"attr": "dimmer"}`, not
  both), `shutter`, `color_wheel` (only without colour-mixing channels; with them it is held);
- **held:** `pan`, `tilt`, `pan_tilt_speed`, `color_wheel2`, `gobo`, `gobo2`, `gobo_rotation`, `zoom`, `focus`,
  `iris`, `prism`, `prism_rotation`, `frost`, `effect`, `effect_speed`;
- **home only:** `fog` and `control` (lamp, reset, macros) are always sent at their home value. A fixture's own values
  can't set them, so a typo can't reset a moving head during a show or start a fog machine.

**16 bits:** `{"attr": "pan", "fine": true}` is pan's low byte and needs `{"attr": "pan"}` (the high byte) in the same
profile. `home`, `ranges` and held values are given on the coarse entry; `home` and values are then 0-65535, while
ranges stay in coarse units (a range `from`-`to` covers `from × 256` to `to × 256 + 255`).

**`ranges`**, at most 64 per channel: `[{"from": 0-255, "to": 0-255, "kind": K, "name"?, "color"?: "#rrggbb"}]`,
`from ≤ to`, not overlapping, kept sorted; gaps are allowed. Kinds: `dimmer`, `open`, `closed`, `strobe`, `slot`,
`rotate`, `off`, `none`, `other`. `color` is only for `slot` ranges of a colour wheel.

**`home`**, the value sent when nothing else sets it: the start of the first range whose kind is `open`, `slot`, `off`
or `none`; without one 0, and for `pan` and `tilt` the middle (128, or 32768 with a fine channel).

A profile needs at least one channel of any kind; a fixture without a light channel (a fog machine) is allowed.
A profile's channels may take at most 32 kB as JSON (range names included; the largest QLC+ library profile is about
19 kB), and all of a project's own profiles together at most 2 MB.
With `cells` above 1, the colours (or the dimmer, in a profile without colours) repeat per cell; attribute and fixed
channels go before or after that block. Names (of channels and ranges) are at most 60 characters.

**Checks** (a 400 with the reason): an unknown attribute, an attribute twice, a fine entry without its coarse one, a
fine entry with `home` or `ranges`, ranges that overlap or fall outside 0-255, `color` on a range that isn't a colour
wheel's slot, and a `home` outside 0-255 (0-65535 with a fine channel). A new or changed profile is also refused
when an effect would drive it into a `strobe`, `rotate` or `other` range:

- a `dimmer` with ranges, `strobe`, `rotate` or `other` among them, but no `dimmer` range;
- a `shutter` with no `open` or `dimmer` range whose home value lies in a `strobe`, `rotate` or `other` range;
- a `shutter` that is the fixture's only brightness channel (no dimmer, no colour or level channels) with neither a
  `closed` nor a `dimmer` range: it could never go dark.

Profiles stored before this check keep working: such a dimmer is held at its home value, never driven, and a shutter
is never sent a value inside a `strobe`, `rotate` or `other` range. A shutter that is therefore held closed (its home
value is in such a range and it has no safe range to open to) keeps its fixture dark; its Patch row has the
`warning` "Its shutter is held closed, so it stays dark: …", asking for an `open` range.

### Built-in profiles

`profile` alone fills in the channels: `dimmer` Dimmer, `rgb` RGB, `rgbw` RGBW, `rgba` RGBA, `rgbaw` RGBAW, `rgbwauv`
RGBWAUV, `drgb` Dimmer + RGB, `rgbd` RGB + Dimmer, `drgbs` Dimmer + RGB + Strobe (strobe fixed 0), `drgbws` Dimmer +
RGBW + Strobe, `par7` Dimmer + RGB + Strobe, Mode, Speed (7 ch), `par8` Dimmer + RGBW + Strobe, Mode, Speed (8 ch),
`cmy` CMY, and:

- **`dimstrobe`, Dimmer/strobe + RGB (4 ch):** channel 1 is a dimmer on 0-127 and a strobe on 128-255; the level goes
  onto 0-127 only, so the effect never starts the strobe.
- **`spot8`, Moving spot (8 ch):** pan, pan fine, tilt, tilt fine, a colour wheel (White, Red, Orange, Yellow, Green,
  Blue, 16 values each, then rotation), a gobo wheel (Open and Gobo 1-5, 8 values each, then scroll), a shutter
  (closed 0-7, open 8-15, strobe 16-255) and a dimmer.

`par7` and `par8` are the default 7- and 8-channel modes of most low-cost LED pars, with Mode (the built-in programs)
and Speed fixed at 0. The built-in profiles are generic: check the fixture's manual for its DMX mode, and set the
fixture to the mode the profile describes.

**A project's own profiles** are in its `fixtures.json` (written when the first
one is saved and deleted with the last), at most 64, ids `c-…`:
`[{"id": "c-bar4", "name": "LED bar 4", "channels": [...], "cells": 4}]`. `devices.json` stores a fixture that uses one
by reference (`{"profile", "cells", "values"?}`); its channels are added when the file is read. Saving the profile
changes those fixtures too, and keeps only the held values the profile still has. A profile that fixtures use can't be
deleted. Exports include the file and imports check it. A file changed by hand keeps its valid entries, and a save keeps
a copy of it as `fixtures.broken-<time>.json`; the project can't be exported or duplicated until every entry is valid.
A file that can't be read at the moment (another program has it open) is never taken for an empty one: the last profiles
read from it stay in use, and a save is refused.

**The pixel order and footprint way still works** for a pixel controller, and sends exactly what it did (pinned by a
test).

### Physical data

`"physical"` of a profile, all of it optional. It is used to draw the fixture and to work out where it points; it never
changes what is sent (`fixture_view.py`).

| Key | What | Without it |
|---|---|---|
| `pan`, `tilt` | `[a, b]`: degrees at the channel's value 0 and at its highest, -3600 to 3600; `a` may be the larger | `[-270, 270]`, `[-135, 135]` |
| `beam` | The beam's full angle, 0.1 to 170° | 15 with pan, tilt or a gobo wheel, else 30 |
| `zoom` | `[a, b]`: the beam's full angle at the zoom channel's value 0 and at its highest | `beam` |
| `lens` | The lens' radius, 0.001 to 1 m | 0.05 |
| `soft` | A soft edge (a wash) or a hard one (a spot) | Soft with colour mixing and no gobo wheel |
| `head` | `{"pan", "tilt", "beam"}`, 12 numbers each (3 x 4, row by row, metres): the places of the axes and the lens, each relative to the one before it | A generic yoke and head |

`pan`, `tilt`, `zoom` and `head` are left out of a saved profile without the channels they belong to. A bad value is a
400 when saved; in a file changed by hand it is ignored and the default used.

### Fixture files

`POST /api/projects/{id}/fixtures/read` (local only) takes a **GDTF** file (`.gdtf`, DIN SPEC 15800, versions 1.0 to 1.2)
or a **QLC+ definition** (`.qxf`; Open Fixture Library exports these) as its body, at most 64 MB, and answers

```json
{"format": "gdtf", "manufacturer": "Testmaker", "name": "Spot 1",
 "modes": [{"name": "Standard 16 bit", "channels": 12, "cells": 1, "profile": {"name", "channels", "cells"?, "physical"}, "notes": ["…"]},
           {"name": "Broken", "channels": 0, "error": "It is patched at 2 separate addresses (DMX breaks), …"}]}
```

It saves nothing: `PUT .../fixtures` with the chosen `profile` added to `custom` does. At most 100 modes are read;
`left_out` counts the rest. The page is Outputs > Patch > Fixture profiles > **Import a fixture file**.

- **How it is read** (`fixture_files.py`): in a process of its own, one file at a time, at most 30 s, so the lights' loop
  never waits for it. On Windows that process has at most 1 GB of memory and ends with the server (`jobproc.py`). From the
  archive only `description.xml` is read, by that exact name, at most 16 MB unpacked whatever the archive says; it can be
  stored, deflated or packed with bzip2. Nothing is written to disk and no path in the archive is used. A `DOCTYPE` with
  anything in it, or an entity or attribute declaration, is refused. 3D models, photos and gobo pictures in the file
  aren't used.
- **Safety:** both formats become the same definition form (`fixture_defs.py`) and go through the rules of the QLC+
  importer: an effect never drives a strobe, rotate or other range, `fog` and `control` stay at home, and valves,
  flames and sparks get a fixed closed value. A model whose name or type is a fog, CO2 or similar machine gets no levels,
  and a lamp-off, reset or calibration range is not a value that is held, also where it is the file's default or the
  channel's first range, as long as the channel has another range to stand in. A range named as doing nothing goes first
  ("No function", "Disabled", "Safe"), then any other that isn't lamp, reset or calibration.
- **Several light sources in one GDTF fixture** (a strobe tube beside an LED plate, a spot with an RGB ring, a party
  bar's laser): the geometry says which light each channel works on. An effect drives one dimmer, one shutter and one set
  of colours (a set for each pixel when they are cells). Where red, green and blue reach every light, as in a bar with a
  dimmer for each half, the dimmers are held at full and the colours fade it all alike. Otherwise the dimmer that most
  coloured light follows is driven, first that of a head with a colour wheel or cyan, magenta and yellow. The lights it
  doesn't reach (the ring, a second head, a white tube) are held dark, and a note says which. To light
  one anyway, change its channels in the profile (that is for every fixture that uses the profile).
- **A laser beside other lights is never opened by an effect:** all its dimmers, shutters, colours and effects are held
  shut. A laser that is the fixture's only light is driven like any other. A light is a laser by its type, its name or the
  name of the part that holds it.
- **Channels:** `Offset` gives the addresses (1 to 4 bytes; the third and fourth become a fixed value). An address no
  channel uses is a fixed 0. Virtual channels are left out. A mode over several DMX breaks, or with more than 512
  channels, has an `error`. `Default` gives the home value where the rules above don't already say what is safe; pan and
  tilt without one are held in the centre.
- **Ranges** come from the channel functions and channel sets, with their names; a colour wheel's slot gets its colour
  from CIE xyY. A function with a `ModeMaster` is used if it applies at that channel's default value. A range is given in
  the channel's high byte. `128/1` in 16 bits is 0x8080, so two ranges share the byte 128: the one before it ends at 127,
  and an open, closed, off or dimmer range that starts there starts at 129, because its start is a value that is sent.
  Strobe and other ranges start at 128. An open shutter range too narrow for a whole byte (`255/1` is 0xFFFF alone) is
  held at its exact value.
- **Cells:** geometries that are referenced more than once (the pixels of a bar) become cells when their colour channels
  follow each other.
- **Physical data:** the pan, tilt and zoom functions' physical ends, the beam geometry's angle, radius and type, and
  the axes' places. A wash or Fresnel beam without a zoom is drawn to its field angle; a zoom goes
  between the angles its channel gives. A `.qxf` has `PanMax`, `TiltMax`, `DegreesMin` and
  `DegreesMax` (0: unknown); its zoom runs the way the channel's range names say, and a note tells when they don't.
- **Notes** are in English, those about what the light does first.

GDTF attributes (a number is `#`; the first that fits, each at most once per profile; the rest are held at a fixed value
and named in the notes):

| GDTF attribute | Channel |
|---|---|
| `Dimmer`, `ColorAdd_R/G/B/W/WW/CW/RY/UV`, `ColorSub_C/M/Y`, `ColorRGB_Red/Green/Blue` | A level: dimmer, red, green, blue, white (`W`, `WW`, `CW`), amber (`RY`), UV, cyan, magenta, yellow |
| `Pan`, `Tilt`, `PanRotate`, `TiltRotate` | `pan`, `tilt` |
| `PositionMSpeed`, `PositionEffect…`, `Pan…Speed`, `Tilt…Speed` | `pan_tilt_speed` |
| `Shutter#…`, `Strobe…` | `shutter` |
| `Color#`, `Color#Wheel…` | `color_wheel`, `color_wheel2` |
| `Gobo#`, `Gobo#Select…`, `Gobo#Wheel…` / `Gobo#Pos`, `Gobo#PosRotate`, `Gobo#PosShake` | `gobo`, `gobo2` / `gobo_rotation` |
| `Prism#`, `Prism#SelectSpin`, `Prism#Macro` / `Prism#Pos`, `Prism#PosRotate` | `prism` / `prism_rotation` |
| `Zoom`, `Focus#`, `Iris`, `Frost#…` | `zoom`, `focus`, `iris`, `frost` |
| `Fog#`, `Haze#` | `fog` |
| `Effects…`, `Animation…`, `Blade…`, `Shaper…`, `Media…`, `Video…` | `effect`, `effect_speed` |
| `Control#`, `Function`, `Lamp…`, `…Reset`, `…Calibration`, `Fan#…`, `…Mode`, `…MSpeed`, `Reserved…` | `control` |

### Fixtures in 3D

A layout tube of a DMX fixture can have a mounting, and the layout answers say where the fixture points
(`docs/projects.md`, "The mapping"). `web/fixture3d.js` computes the pose from the two and `web/view3d.js` draws it.

- **What is drawn:** a one-pixel fixture with pan or tilt as a base, a yoke and a head, another as a can in its bracket;
  a fixture with cells as its row of LEDs, without a beam. The lens has the fixture's colour. A profile without light
  channels (a fog machine) has no beam.
- **Pan, tilt and zoom** are the held or home values that are sent (section "Held values"); no effect moves them. The
  beam has the colour the effect gives the fixture, not that of a colour wheel's slot.
- **Lit mode:** the beam through the air, cut off at the floor and the ceiling, and the light it throws there as the
  ellipse it makes. Other modes: an outline. **View settings > Haze** sets how much of the beam shows; at 0 % only the
  light on the surfaces. **Drifting haze** (`drift`, 0..1, default 0.5) makes that haze uneven and lets it move slowly
  (four samples of noise along each beam's way; at most 30 pictures a second for its sake; it stands still with "reduce
  motion", and quality `low` has none). **Light in the room** (`room`, 0..1, default 0.5) adds the rig's average colour,
  eased over about 0.3 s, to the background, the ceiling's beams, the floor and the fixtures' bodies. Both only in views
  with DMX fixtures; both at 0: as in 0.16.1. The floor is the room's `height` below the ceiling, else 2.9 m, and never above a fixture.
- **CO2 jets:** a fixture whose name, model or profile says CO2, cryo or jet (`fixture_view.JET`; `fx.jet` in the layout
  answers) draws a jet from its nozzle, 0.1 to 5 s, when a cue with `jets` is reached (`docs/timeline.md`) or while the
  view's CO2 button is held. Only a drawing: nothing is sent, and `fog` stays held at its home value.
- **Scenery** (`Stage3D.scenery`; `docs/projects.md`): boxes, truss and walls as triangles, lit for each pixel by the beams that give
  light, the glowing strips (three parts each, the 96 brightest) and the room's light. Things throw no shadows. Light on the
  floor and the ceiling ends at the walls, and "From the floor" stands at the front wall, looking over the heads. A view without
  scenery makes none of its shaders or buffers.
- **UV glow** (`glow`, 0..1, default 0): shapes in fluorescent paint on the floor and three walls (`Stage3D.decor`; the
  room's size, else a little outside the rig). They light up with the blue part of the rig's average colour
  (`Stage3D.uv`: blue times its share of the colour, so white light gives a third). A wall seen from outside has nothing
  on it.
- **People** (`people`: `off` | `few` (7) | `crowd` (48), default `off`): figures of 15 rounded pieces
  (`Stage3D.figures`), the same ones every time. They stand on the floor from 1 m in front of the rig (the side towards
  +y), at least 0.55 m from every light, low strip and line between two low lights, and 0.62 m from each other. A rig
  that fills its room has them on the free floor between; where there is no free floor there are fewer, or none. Light
  comes from the beams that hit them and a little from every light, and from the room's. They dip on each beat and sway
  over two: the beat the lights hear (`View3D.setBeat`, from `/ws`), else and in films 110 a minute. They stand still
  with "reduce motion" (not in films). The layout's scenery (`docs/projects.md`) is in their way too, and they look at the first person in it. While they move, the picture is drawn 30 times a second. They don't stop light, and nobody
  stands closer to the camera than 0.75 m.
- **Real head speed** (`swing`, on from the start): a head whose profile gives `speed` is drawn turning to its new
  place, with each axis at that speed at most, reached and lost in 0.3 s (`Stage3D.swing`; profiles say nothing about
  the acceleration, so 0.3 s is an assumption). A head that follows something is drawn a little behind it, as a real
  one. Heads without a known speed, and all with it off or with "reduce motion", are drawn as before. It doesn't follow
  the pan/tilt speed channel. Only the drawing: what is sent, and what Off limits reckons with, are the same.
- Glow and people show in the lit mode, but not in the top map; all three only in views with DMX fixtures, and in films
  too, on the film's clock. The maths are in `web/stage3d.js`, tested by `python -s tests\test_stage3d.py`. With
  `people` off, `glow` 0 and `swing` off the picture is that of 0.17.0.
- **Not drawn:** gobos, prisms, frost, iris, shadows, or light stopped by people, trusses and walls.
- A view with fixtures starts from a lower camera and draws a grid on the floor. A layout without them runs
  none of this.
- `node tests\fixture3d_math.js` tests the pose, the beam's hit and the units against `fixture_view.py`'s conventions.

### Held values

`"values": {"pan": 32768, "gobo": 20}` in a fixture's `fixture`: per held attribute the profile has (not `fog` or
`control`), a whole number within 0-255, or 0-65535 with a fine channel. `PATCH /api/projects/{id}/fixtures/values`
changes them for many fixtures at once. Two fixtures are "shared" (one fixture run as two) only if their values are
equal too.

### From a colour to the channels

The input is what a pixel at that place would get: 8-bit RGB after the gamma (2.2) and the brightness, as 0-1. For
16-bit channels the same colour is taken from the frame before rounding to 8 bits. Then, in this order:

1. **dimmer** = the highest of all the fixture's cells' r, g and b. The colours are divided by it, so the dimmer carries
   the brightness and the colour channels the hue: a Dimmer + RGB fixture fades on its dimmer while R, G and B stay.
   Without a dimmer channel the colours keep the brightness.
2. **uv** = b − 4g − 2·max(0, r − b/2), clipped to 0-1: only blue to violet light it; green, white, magenta and red
   don't.
3. **cyan, magenta, yellow** = 1 − r, 1 − g, 1 − b (subtractive: a CMY fixture without a dimmer has all three at 255
   for black).
4. **white** = min(r, g, b), taken out of r, g and b.
5. **amber** = min(r, 2g) of what is left, taken out as r − a and g − a/2 (amber counts as RGB 1, 0.5, 0).
6. **red, green, blue** = what is left.

A level only takes part when the profile has it: an RGB fixture gets r, g and b as they are. Each value is clipped to
0-1 and sent as round(v × 255), or for a 16-bit level w = round(v × 65535): high byte w >> 8 on the level's channel,
low byte w & 255 on `fine:<level>`. Two examples, from (200, 100, 50): RGBW sends 150, 50, 0, 50; Dimmer + RGB sends
200, 255, 128, 64.

Then the attribute channels:

- **A dimmer with a `dimmer` range** gets the level on that range, linearly: `from + round(level × (to − from))`
  (with a fine channel, on `from × 256` to `to × 256 + 255`). Without a `dimmer` range the whole channel is used.
  Dark sends the range's `from`.
- **A shutter**, lit (a level above 0, or Identify): the start of the first `open` range; without one, the top of its
  `dimmer` range; else its home value. Dark: the start of the first `closed` range (see below without one).
  - **A shutter with a `dimmer` range carries the brightness** when the profile has no dimmer (a ClubSpot's
    "Shutter", a TMH-8's "Dimmer/strobe"): lit, the level goes onto that range as for a dimmer; dark, the `closed`
    start. With a dimmer as well, the dimmer carries the brightness and the shutter is open while lit.
  - **Without a `closed` range**, dark keeps the shutter at its lit value (never 0, which on some fixtures is a strobe
    range): the dimmer or the colours make the fixture dark.
  - **A fixture with neither a dimmer nor colour channels** and a shutter that only opens and closes can't show a level:
    the shutter opens when its LED is at least 10 % bright as the eye sees it, closes at black, and stays as it is in
    between.
- **A colour wheel** (only in a profile without colour-mixing channels) gets the middle of the `slot` range nearest
  the fixture's colour: the smallest distance in normalised RGB (the colour divided by its brightest channel, from
  the 16-bit colour where there is one) to each slot's `color`. Both are compared as the eye sees them: a slot's
  `color` is written that way (#ff8000 is orange), and the frame's gamma-encoded colour is taken back with 1/2.2
  first, so a colour picks the same slot at any brightness (#ff8000 picks spot8's Orange at 100 % and at 34 %). Slots
  without a `color` are not candidates. When it moves:
  - Its slot is acceptable while no slot is at least 0.15 closer. The first lit frame where it isn't starts a dwell of
    a second (with Calm on, 3 s). Lit means at least 10 % bright as the eye sees it (the frame's values are gamma'd:
    about 0.6 % of the light).
  - During the dwell the time of each lit frame (at most 0.1 s of it) counts for its own slot if that is acceptable, else for the nearest
    slot. Frames that aren't lit count for none, and the dwell runs on through them.
  - Once the dwell is over and at least 0.25 s of lit time is counted, it moves to the slot with the most time, if that
    is more than twice its own slot's; else it stays. It moves in a frame whose nearest slot is that one, or in one that
    isn't lit; at most one move in a dwell's length.
  - A lit frame after a dwell's length without light is taken for a new look, which starts a dwell of 0.25 s. If the time
    counted before was for the slot that is nearest now, the dwell under way goes on instead, with that time.
  - From its home value the dwell is 0.25 s, with any lit time.

  What that gives:

  | Content | The wheel |
  |---|---|
  | One colour in short pulses, over black or a dim glow | follows, once 0.25 s of it has been lit |
  | A crossfade | passes over the slots in between, unless one is the nearest for most of a dwell |
  | A colour that dithers between two slots | gets one of them |
  | One flash or stray frame shorter than 0.25 s | stays |
  | Two colours that take turns faster than the dwell | mostly stays; if one of them happens to get over twice the other's time in a dwell, it moves |
  | Two colours in turn, each lit for less than a dwell, with less than a dwell of dark between but a turn longer than one (red 0.7 s, dark 0.7 s, blue 0.7 s) | moves in the dark after each, so it mostly shows the previous colour |
  | Different colours, each a flash under 0.25 s, more than a dwell apart | stays |
  | Three or more colours that take turns faster than the dwell | may move to one of them, at most once a dwell |
  | Different colours, each lit for 0.25 s or more, with more than a dwell of dark between | changes 0.25 s into each |

  A fade to dark keeps the last slot, and so do Turn off, Night and WLED's own look.

  The state is a few small arrays per profile (the slot, times and a count per slot), kept when the outputs are
  reloaded.
- **Held attributes** get the fixture's own value or the profile's home value. Dark changes nothing on them, so a
  moving head doesn't move on Turn off or Night.
- **A fixture with no way to go dark otherwise** (no dimmer, no shutter, no colour or level channel) sends the start
  of a held attribute's `closed` range (a gobo wheel's Blackout), else of its `off` range: at once while dark (Turn
  off, Night, the end of a stream), and once the effect's black has lasted a second (with Calm on, 3 s), so a flicker
  doesn't work the wheel. It opens again when its LED is at least 10 % bright: at once after dark, else no sooner than
  that long after it closed.

All of this is computed per profile for all its fixtures at once (numpy): 512 fixtures of 4 profiles fill in about
0.3 ms a frame (test: under 1 ms).

**Turn off, Night at 0 and WLED's own look** send the levels of black: 0 on the dimmer and the colour channels, 255
on cyan, magenta and yellow (closed filters, which is what darkens a CMY fixture without a dimmer), a dimmer range's
start, the shutter closed. Fixed channels and held attributes keep their values, and the colour wheel stays. **Identify**
lights a fixture while the lights are off too. **When a universe stops being sent** (the project leaves the lights,
the fixture is removed, Lightshaders stops), its last packets carry the same dark values instead of 512 zeros, so a CMY
fixture doesn't go to full white and a moving head doesn't swing to 0. Where a pixel's 8-bit colour differs from the
frame by more than 3 of 255 (Identify's flash, for example), 16-bit channels get the 8-bit colour.

**For the technician:**

- **The dimmer channel gets gamma-encoded values,** like the colour channels (the brightest r, g or b after the 2.2
  gamma). Set the fixture's own dimmer curve to linear; a fixture's square-law or S curve on top makes fades too dark
  at the low end.
- **A strobe is never driven by the effect.** A strobe channel is a fixed value, a held attribute or a `strobe` range
  the level never reaches; the Calm filter concerns the effects, not a fixture's channels.
- **16 bits:** the level's own channel is its high byte and its fine channel its low byte, in the order the profile
  lists them. A fixture that expects the high byte first needs the level before its fine channel in the profile.

### Patch

Outputs > Patch shows one row per universe: the 512 channels with each fixture on them, the free channels, and a
table of the fixtures with their profile, address, held values and state. Pixel controllers have rows per output key.

- **Overlap:** a fixture whose channels another uses gets "Shares channels with …", in the patch and as an error in
  the status. Both are sent all the same, as before.
- **Shared:** two fixtures in one universe with the same first channel, channel list, cells and values are one fixture
  run as two (one place in the room each, for example), whatever their profiles are called; the patch and the sender
  use this one rule. That is no error: per LED the higher of the two colours (r, g and b each, HTP as a lighting desk
  merges) is converted once and sent for both.
- **Several at once:** re-addressing (`PATCH .../fixtures/address`) and removing (`POST .../fixtures/delete`) take up
  to 512 fixtures in one call, so the lights reload once, not once per fixture.
- **Add several fixtures** (`POST /api/projects/{id}/fixtures/add`): a profile, how many, a name, a universe, the
  first channel and a step (channels from one fixture's first channel to the next; empty: the profile's width; 0: all
  on the same address). A fixture that doesn't fit the rest of a universe starts at channel 1 of the next universe in
  the list; when there is none, nothing is added and the answer says how many would fit. They are named
  "<name> N", numbered after the highest that exists, and added unmapped.
- **The universe monitor** (`GET .../universes/{uid}/levels`) shows the 512 values last sent and who owns each
  channel. It reads a copy of the last completed fill, holding no lock across a frame; who owns each channel is
  worked out once per patch and kept. It costs nothing while nobody asks; the page asks at most 10 times a second,
  only while the monitor is open.
- **`rev`:** GET `.../fixtures` and `.../universes` and the replies of the calls that change them carry `rev`, a
  token that changes with every save of the project's devices, universes or profiles, by anyone (another tab, the
  API, an import). `GET /api/outputs/status` and the live feed's `outputs` carry the same as `patch_rev` for the
  project on the lights. The Patch reloads when it moves. Compare it for equality only.
- **`layout_rev`** is its twin for the layout answers: it changes with every save of the project's devices, mapping or
  profiles, so with everything a 3D view draws (a held pan or tilt among them), but not with the groups. It is in `GET /api/projects/{id}`, in
  `GET .../patch-rev`, and for the project on the lights in `GET /api/outputs/status` and the live feed's `outputs`. The
  3D views fetch the layout again when it moves, and keep the camera.
- **Exports refer to profiles** as `devices.json` does: a fixture whose channels are one of the project's own
  profiles' carries only the profile's id, its cells and values; the import puts the channels back. A built-in
  profile's fixtures carry their channels in full, so the file says what was sent even where another build's built-in
  profile of that id differs.
- **`GET /api/projects/{id}/patch-rev`** (local only): `{project, rev, layout_rev}`, the same for any project, for a page
  that has a project open that isn't on the lights. 404 for an unknown project.
- **On the lights,** the plan of the universes is built outside the engine's lock and swapped in, so saving held
  values or addresses doesn't hold up a frame. Fixtures' strips are rendered in pools, whatever their length (a
  pixel controller's or WLED strip never is).
- **Locate** lights the fixture lime for 20 s and dims the rest of the project (`POST /api/locate`,
  `docs/projects.md`); pressed again while lit, it ends (`DELETE /api/locate`). It needs the project on the lights.
  **Identify** (Outputs > Pixels, Setup) is different: a 3 s pulse on a whole device; Locate is 20 s steady on one
  strip or fixture, with the rest of the project dimmed.

## USB DMX

One DMX universe out of a USB interface on the computer Lightshaders runs on. The code is `usbdmx.py`, which uses
`ctypes` only: no extra Python package. A universe's output can be a USB interface, and a pixel controller can be
one, exactly as on an Art-Net device with one universe: same patch, Identify, Locate and dark.

```json
{"protocol": "usbdmx", "port": "A10KX5ZN", "kind": "opendmx", "universe": 0}
```

as an output of a universe, or as a pixel controller:

```json
{"mac": "n-ab12cd34", "name": "Strip", "strips": [50], "protocol": "usbdmx", "port": "A10KX5ZN", "kind": "opendmx",
 "universe": 0, "channel": 1, "pixel": "RGB"}
```

| Field | Values |
|---|---|
| `protocol` | `usbdmx` |
| `kind` | `opendmx` (default): an FTDI chip that sends the DMX signal itself (Enttec Open DMX USB and its clones, such as the SH-RS09B). `enttec`: an Enttec DMX USB Pro or a compatible interface with its own processor, reached through its COM port |
| `port` | `opendmx`: the FTDI serial number, 1-16 letters and digits (`GET /api/usbdmx` lists them). `enttec`: `COM1`-`COM256`. `null`: nothing is sent ("Set the address."). Required in a `PATCH` that changes `protocol` |
| `universe` | Always 0 (a USB interface has one universe of 512 channels) |
| `channel`, `strips`, `pixel`, `footprint` | As for Art-Net. Pixels that need more than 512 channels are refused |

There is no `ip` and no `priority`. Two pixel controllers on the same `port` share its 512 channels, like two devices
on one Art-Net universe; giving them different `kind`s is an error in the status ("Sent to the same USB interface as
…, as another kind"). A universe and a pixel controller on the same port clash (see "Universes").

**Open DMX (`opendmx`), through FTDI's D2XX driver (`ftd2xx.dll`).** The computer makes the DMX timing:

- Opened with `FT_OpenEx` by serial number, then `FT_ResetDevice`, `FT_SetBaudRate(250000)`,
  `FT_SetDataCharacteristics(8 bits, 2 stop bits, no parity)`, `FT_SetFlowControl(none)`, `FT_ClrRts` (as Enttec's
  Open DMX reference does), `FT_SetTimeouts(500, 500)` and `FT_Purge(rx and tx)`.
- Each frame: `FT_SetBreakOn`, 176 µs, `FT_SetBreakOff`, 16 µs mark after break, then `FT_Write` of the start code 0
  and the 512 channels. ANSI E1.11 asks for a break of at least 92 µs and a mark after break of at least 12 µs. The
  waits are busy-waits on `time.perf_counter`, since Windows' `sleep` overshoots by a millisecond or more.
- The next break comes no sooner than the frame's time on the wire (513 slots × 11 bits at 250 kbaud = 22.6 ms)
  plus 1 ms after the write, so a break never cuts into the previous frame.
- The real rate depends on the driver and the computer: how long `FT_Write` and the break calls take, and how far
  `sleep` overshoots. Expect roughly 28 to 40 frames a second; the device's readout in Outputs > Pixels
  ("Sending, N DMX frames/s", `pps` in the status) shows the actual figure.

**Enttec DMX USB Pro (`enttec`), through the Windows serial API (`CreateFileW`, `SetCommState`, `WriteFile`).** The
interface makes the DMX timing; each frame is one "Output Only Send DMX Packet" message:

```
7E  06  LSB MSB  00  <512 channels>  E7
```

label 6, the length (513: the start code and 512 channels) least significant byte first, the start code 0, the
channels, the end byte. The port is opened at 115200 baud, 8N1, with a 500 ms write timeout.

**Sending.** One thread per interface in use sends the newest frame and repeats the last one at about 40 frames a
second (Open DMX: a little less, because of the wait for the wire), so a fixture that needs a steady signal keeps
it while nothing changes.

- **Not connected, in use, lost:** the device is opened when a project on the lights first sends to it. If it isn't
  connected ("A10KX5ZN isn't connected."), another program has it ("… is in use by another program.") or a write
  fails ("… was lost (unplugged?)"), the status says so with "Trying again every 3 s." and the thread tries again
  every 3 seconds; unplugged and plugged in again, the interface sends again without anything being saved. A
  failure never stops Lightshaders or the other outputs.
- **Without the D2XX driver** an Open DMX device's status is "FTDI's D2XX driver isn't installed.", the same as
  `ftdi_error` in `GET /api/usbdmx`. It is never an error at startup: the DLL is loaded only when an Open DMX
  device is first opened or the interfaces are listed. An Enttec Pro needs only the COM port.
- **Leaving:** when the project leaves the lights, the device is removed or Lightshaders stops, the interface gets
  the dark frame (3 frames, as an Art-Net universe's goodbye), then it is closed and another program can take it.
- **Status:** `GET /api/outputs/status` lists a pixel controller under `pixels` with `"protocol": "usbdmx"`, `to`
  the port, `pps` the DMX frames sent in the last second, and `error`; a universe's USB output is under `universes`
  the same way.

**Listing the interfaces** (`GET /api/usbdmx`, for the device form): FTDI devices from `FT_CreateDeviceInfoList` and
`FT_GetDeviceInfoDetail` (serial number, description, whether another program has it open), COM ports from the
registry's `HKLM\HARDWARE\DEVICEMAP\SERIALCOMM`. Listing opens nothing.

**Installing FTDI's D2XX driver** (Open DMX only): download the Windows driver from FTDI,
<https://ftdichip.com/drivers/d2xx-drivers/>; the setup executable installs the combined driver (CDM), which puts
`ftd2xx.dll` in `C:\Windows\System32`. Windows Update installs the same driver for many FTDI devices when they are
first plugged in. No restart is needed: a failed load isn't kept, so the next try (every 3 s) finds the DLL.

**Example: the SH-RS09B** (a low-cost USB to DMX cable with an FT232R chip and an XLR plug) is an Open DMX
interface. Choose USB DMX, type Open DMX, and its serial number from the list (the description reads
"FT232R USB UART"). It has no processor of its own, so its timing depends on this computer; a computer under heavy
load can make the frames uneven.

- **Export** (`docs/projects.md`) drops `port`, as it drops an Art-Net address: the output or device arrives with
  `address_dropped` and sends nothing until an interface is chosen.
- **Windows only:** elsewhere the status is "USB DMX needs Lightshaders to run on Windows."
- Not there: Enttec Pro's DMX input and RDM, two universes on an Enttec Pro Mk2, Linux and macOS.

## OSC

```json
{"id": "o-ab12", "name": "Resolume", "host": "192.168.1.20", "port": 7000,
 "send": ["beat", "show", "controls", "groups", "state"], "on": true}
```

Up to 16 targets. OSC 1.0 over UDP, one message per packet, no bundles.

| `send` | Message | When |
|---|---|---|
| `beat` | `/roomlights/beat i` | Each beat: the beat count |
| | `/roomlights/bpm f` | When it changes |
| `show` | `/roomlights/show/cue s` | Each cue reached: its name |
| | `/roomlights/show/state s` | `playing`, `holding` (at a hold, paused or at its end) or `stopped` |
| `controls` | `/roomlights/control/<name> f` | A control changed, 0-1 (before smoothing) |
| `groups` | `/roomlights/group/<id>/rgb f f f` | A group's mean colour changed, 0-1 each; `room` is the whole room |
| | `/roomlights/group/<id>/level f` | The largest of the three |
| `state` | `/roomlights/brightness f`, `/mode s`, `/calm i` | On change (each under `/roomlights`) |

- **A new or changed target** gets every value once.
- **Names in addresses:** accents are dropped, letters like Ø and ß are spelled out (`O`, `ss`), anything but letters,
  digits and `_ . : -` becomes `-`, and the second of two equal names gets `-2` ("Färg 1" is
  `/roomlights/control/Farg-1`).
- **Group colours** are what the LEDs get, after brightness and budgets, with the gamma undone so they look right
  on a screen. At most 20 times a second.
- **At most 200 messages a second per target.** Beats and cues go first. Values get at most 170, spread over the
  second, the longest unsent first. Groups get at most 160 and take turns when that isn't enough for all of them.
- Text is UTF-8 (OSC 1.0 only promises ASCII).
- **Test message:** `/roomlights/test s "Room Lights"`.

## MIDI out

```json
"midi": {"feedback": true,
         "cues": [{"id": "m-ab12", "port": "nanoPAD2", "event": "cue",
                   "message": {"type": "note", "channel": 1, "number": "cue"}}]}
```

- **Outputs are turned on per computer** (`PUT /api/midi {"outputs": {"nanoPAD2": true}}`, kept in `midi.json`).
  None is opened before that. An unplugged output comes back by name.
- **Feedback:** a control bound to a note or CC of input "X" sends its state to the output also named "X". A button
  sends 127 while it's pressed or its action is on, else 0; a fader sends its CC value. Only changes, at most 50
  messages a second per output. On a controller Lightshaders has a profile for (`midi_profiles/`, `docs/inputs.md`
  "Controller profiles") a button sends its pad colours instead (`"color": {"on", "off"}`, as the controller's nearest
  steady colour), and the output can be another name: Windows' "MIDIIN2 (X)" answers on "MIDIOUT2 (X)". An identical message coming back within 30 ms is taken for an echo and ignored.
- **Cue messages** (up to 32): each cue reached sends a `note` (on, then off), a `program` change or a `cc`.
  `"number": "cue"` is the cue's place in the show, the first being 0; a cue above 127 sends nothing. One that can't
  leave within 1 s, or before the show stops, is dropped, as are those of an output that isn't connected. The end of a
  note that was sent never is.

## Power switches

```json
{"id": "p-ab12", "name": "Bar supply", "kind": "shelly2", "host": "192.168.1.70", "channel": 0,
 "on_url": null, "off_url": null, "groups": ["bar"], "off_after": 300, "warm_up": 1.5}
```

Up to 16. `groups` are the ones it feeds; `[]` is the whole room. `channel` is the relay: 0-7, for Tasmota 0-8.

| `kind` | Call | The state comes from |
|---|---|---|
| `shelly1` (Gen 1) | `/relay/<channel>?turn=on` | `ison` in the answer |
| `shelly2` (Gen 2 and later) | `/rpc/Switch.Set?id=<channel>&on=true` | `output` in `/rpc/Switch.GetStatus?id=<channel>`, asked right after |
| `tasmota` | `/cm?cmnd=Power<channel>%20On` | `POWER<channel>` in the answer. Relays count from 1; channel 0 is all of them |
| `http` | `on_url`, `off_url` as typed | Nothing: it always reads "Unknown" |

- **On:** when the lights come on (from Turn off or Night, or when the project goes on the lights lit). The LEDs it
  feeds stay dark until it has answered and `warm_up` seconds (0-30) have passed, then fade in over 1 s. Without an
  answer they wait at most 5 s plus the warm-up, unless the switch has said it is off.
- **Off:** `off_after` seconds (30-86400) after the lights went dark or the project left them, never while a
  show plays. An Off still waiting when Lightshaders stops is lost, and the supply stays on.
- **The Off of a project that left the lights** also waits while the project on them has that relay (its own switch
  then decides) or a device the switch feeds. `off_after` counts from when that ends.
- **Pacing:** an Off is never sent within 60 s of the last change, an On at the earliest 5 s after an Off. So a relay
  makes at most one off-and-on cycle a minute. A relay in several projects, or under a name and an IP, counts as one.
- **Switch on and Switch off in Outputs** skip the pacing, but not the pause after a failed call. A supply switched
  on while the lights are off goes off again after `off_after`. One switched off while they are on stays off until
  the lights next go off and on.
- **A failed call** is tried again after 10 s, 30 s, 60 s and then every minute. A press is given up after 4 tries,
  the Off of a project that left the lights after 30.
- **The state is only what the switch has said:** `on`, `off` or `unknown`. A new switch is unknown and does nothing
  until the lights change or someone presses. An "on" heard more than 60 s ago is sent again when the lights come on.
- **Two switches for the same relay are refused,** also when one is Tasmota's "all relays" (0), or an `http` switch
  with a Shelly's or Tasmota's own address. A name and an IP for the same relay aren't refused, but paced as one.

## Power budgets

```json
{"id": "b-ab12", "name": "Bar PSU", "group": "bar", "volts": 5, "amps": 10, "ma_per_led": 60, "idle_ma": 1}
```

Up to 32. `group` `""` is the whole room.

- **Estimate** per LED, from the 8-bit values about to be sent:
  `(r + g + b) / (3 * 255) * ma_per_led + idle_ma`, in mA.
- **Over the limit,** the budget's LEDs are scaled down in that same frame. They are let back up over 1 s, once the
  limit hasn't been needed for 1 s, so repeated flashes get one steady factor. A LED in two budgets gets the lower
  factor. The live preview shows the limited frame.
- `idle_ma` is drawn by black LEDs too. If that alone is more than `amps`, the LEDs are black and the budget is
  still exceeded.
- `volts` is for showing watts; the limit is in amps.
- It is a calculation, not a measurement or a fuse: `ma_per_led` must be right for the LEDs. WLED's own look (the
  mode "WLED's own", or a controller on its own) isn't counted or limited.

**A group that no longer exists** is kept and listed under `missing`, and the status has an `error` for what used it.
A switch then does nothing by itself. A budget keeps its limit on the LEDs the group had until it is edited or
Lightshaders restarts; after that it limits nothing. A group without LEDs (its controller was removed) gives an `error` too:
its budget limits nothing and its switch does nothing by itself. `GET /api/projects/{id}/groups/uses` tells what uses a group.

## TouchDesigner

TouchDesigner can take what Lightshaders sends without plug-ins: the beat, the controls and the group colours over OSC,
and the pixels and fixtures over Art-Net or sACN. Operator and parameter names as in Derivative's documentation
(`docs.derivative.ca`, OSC In CHOP, OSC In DAT, DMX In CHOP), checked 2026-12-09.

**OSC: the OSC In CHOP**

1. In Outputs > OSC, add a target: the TouchDesigner computer's address and a port, for example 7000, and pick what
   it sends (beat, show, controls, groups, state). Save.
2. In TouchDesigner, add an OSC In CHOP. Protocol: Messaging (UDP). Network Port: the same port. Local Address: the
   network adapter's address when the computer has several.
3. Every numeric address becomes a channel, for example `/roomlights/beat`, `/roomlights/bpm`,
   `/roomlights/control/Farg-1` and `/roomlights/group/room/level`. Strip Prefix Segments 1 removes `/roomlights`
   from the names (the final channel names have `_` in place of `/`).
4. A new target gets every value once, so the channels are filled at once; after that a value comes when it changes.

The text messages (`/roomlights/show/cue`, `/roomlights/show/state`, `/roomlights/mode`) carry strings, which belong
in an OSC In DAT: it adds a row per message with the address and its arguments, strings included (Split Message into
Columns gives each argument a column). Give it a second Lightshaders target on its own port, so the CHOP and the DAT
don't share one.

**Art-Net or sACN: the DMX In CHOP**

Lightshaders sends Art-Net and sACN to the address of each device, so to receive in TouchDesigner, add a device (Setup,
or Add several fixtures) with the TouchDesigner computer's address, or for sACN no address (multicast; not on a
WiFi).

1. Add a DMX In CHOP. Interface: Art-Net or sACN. For sACN by multicast (a device without an address), turn its
   Multicast toggle on.
2. Art-Net: Lightshaders' universe is one 15-bit number; the DMX In CHOP takes it as Art-Net Net (0-127), Art-Net
   Subnet (0-15) and Art-Net Universe (0-15): net = universe ÷ 256, subnet = (universe ÷ 16) mod 16, universe =
   universe mod 16 (Lightshaders universe 0 is 0, 0, 0; universe 17 is 0, 1, 1). sACN uses the same Net, Subnet and
   Universe fields; sACN universes start at 1, as in Lightshaders (sACN universe 1 is 0, 0, 1). Many consoles and
   nodes count Art-Net universes from 1: their "Universe 1" is Art-Net universe 0 here.
3. Format: Packet Per Channel (Latest) gives one CHOP channel per universe; for more than one universe, list them in a
   Filter Table DAT (columns net, subnet, universe, and id for the channel name). Lightshaders always sends all 512
   channels of a universe, 40 times a second, so the sample k − 1 of a channel is DMX channel k. Values are 0-255.
4. Outputs > Patch shows which channels each device uses. A 16-bit level has its high byte on the level's channel and
   its low byte on its `fine:` channel; the high byte comes first only when the profile lists the level first.

`GET /api/outputs/sent` in the sandbox shows the same 512 values per universe without TouchDesigner.

## The API

Local only: the internet gets a 403, and so does another website open in a browser here (an `Origin` header with
another host than `Host`). Bad input gets a 400 with a readable `detail`.

| Call | What it does |
|---|---|
| `POST /api/projects/{id}/devices` | `{name, strips, protocol, ip?, universe?, channel?, pixel?, footprint?, priority?}`: add a pixel controller; `{name, fixture: {profile, channels?, cells?, values?}, universe: "u-…", channel?}`: add a fixture; a fixture's `strips` is `[cells]`. A fixture with `protocol`, an address and a `universe` number (phases 9-13) goes to the universe with exactly that output, found or made |
| `PATCH /api/projects/{id}/devices/{mac}` | Any of those fields but `protocol: null`. `fixture` makes it a fixture, `pixel` (or `fixture: null`) a pixel controller again (a fixture becoming one takes its universe's first output) |
| `GET /api/projects/{id}/fixtures` | `{project, builtin, custom, levels, attributes: {driven, held, home_only}, kinds, attrs: {profile id: [{attr, name, fine, home, max, held, ranges}]}, max, max_fixtures, max_universes, universes, pixels, fixtures, on_lights}`: the profiles and the patch. `universes`: `[{id, name, outputs: [{…, key, error, pps}], used, fixtures, parts}]`; `pixels`: `[{key, protocol, ip, port?, universe, used, clash, parts}]`; `fixtures`: `[{mac, name, profile, profile_name, universe, universe_name, channel, to, width, cells, values, state, error, warning, shared, overlaps}]`, `state` the first that applies of `no_universe`, `no_profile`, `overlap`, `choose_profile`, `no_output`, `shared`, `ok`, or `broken` (those rows last); `warning` null or the held-closed sentence. A part is `{mac, name, from, to, fixture, cells, shared, overlaps}` |
| `GET /api/projects/{id}/patch-rev` | `{project, rev, layout_rev}`: the `rev` of `.../fixtures` and of the layout, cheap to poll for a project that isn't on the lights |
| `POST /api/projects/{id}/fixtures/read` | Body: a `.gdtf` or `.qxf` file. Its modes as profiles (section "Fixture files"); saves nothing |
| `PUT /api/projects/{id}/fixtures` | `{custom: [...], rev?}`: save the project's own profiles; fixtures that use a changed one change with it. The same answer and `changed` (how many devices). With the `rev` of the `GET` the list was made from: 409 `{detail, rev}` if the patch was changed since, and nothing is saved |
| `POST /api/projects/{id}/fixtures/add` | `{profile, count, name?, universe: "u-…", channel?, step?}`: add several fixtures (or the form of phases 9-13: `protocol?, ip?, port?, kind?, universe` as a number, `priority?`); the project and `added` |
| `PATCH /api/projects/{id}/fixtures/values` | `{set: [{mac, values: {attribute: value or null}}]}`, at most 512: merge held values (`null`: back to the home value); all or nothing. `{project, changed, fixtures}` (their rows as in `fixtures` above) |
| `PATCH /api/projects/{id}/fixtures/address` | `{set: [{mac, universe?: "u-…", channel?}]}`, at most 512: re-address several fixtures in one save and one reload of what is sent; all or nothing. The answer of `GET .../fixtures`, `devices` (as in `GET /api/projects/{id}`) and `changed` |
| `POST /api/projects/{id}/fixtures/delete` | `{macs: [...]}`, at most 512: remove several fixtures, their tubes and their places in groups, in one save; all or nothing. The same answer with `removed` |
| `GET /api/projects/{id}/universes` | `{project, on_lights, max: 256, max_outputs: 4, universes: [{id, name, outputs: [{…, key, error, pps}], used, fixtures}]}` |
| `PUT /api/projects/{id}/universes` | `{universes: [...]}`: all of them. One that fixtures use can't go: 409 |
| `POST /api/projects/{id}/universes` | `{name?, outputs}`: one more; the list and `universe` |
| `PATCH /api/projects/{id}/universes/{uid}` | `{name?, outputs?}`; the list and `universe` |
| `DELETE /api/projects/{id}/universes/{uid}` | An empty universe goes; one with fixtures: 409 naming them |
| `GET /api/projects/{id}/universes/{uid}/levels` | The universe monitor: `{live, values: [512], owners: [{mac, name, from, to, channels?}]}`. `uid` `output` with `?output=<protocol>:<address>:<n>`: a pixel controller's universe. `live: false` and zeros unless the project is on the lights and sent in the last second |
| `GET /api/projects/{id}` | Also `universes: {used, max}`: output keys in use, for universes and pixel controllers |
| `GET /api/projects/{id}/outputs` | `{project, outputs: {osc, midi, power, budget}, missing: {groups, ports}, uses, groups, ports, devices, rev, error, capped}` |
| `PUT /api/projects/{id}/outputs` | `{outputs: {...}, rev}`: save all of them; the same answer. The project on the lights uses them at once |
| `GET /api/projects/{id}/groups/uses` | `{project, uses: {group id: [{kind: "budget" or "power", id, name}]}}` |
| `POST /api/outputs/test` | `{osc: target id}`: send the test message. Project on the lights only |
| `POST /api/outputs/power/{id}` | `{on: bool}`: press a switch; answers its status. Project on the lights only |
| `GET /api/outputs/status` | What is sent now, where, how often, and any error |
| `GET /api/outputs/sent?limit=200&kind=` | Sandbox only (else 404): `{sent: [{at, kind, proto, to, what, bytes, size, universe?, dmx?}], counts}` |
| `GET /api/usbdmx` | `{ftdi: [{serial, description, in_use, ours}], ftdi_error, com: [{port, device, ours}], com_error, fake, driver_url}`: the USB DMX interfaces connected, listed without opening any (`ours`: Lightshaders has it open) |
| `POST /api/usbdmx/fake` | Sandbox and tests only (else 404): `{op: "plug" \| "unplug" \| "busy" \| "free", port}` on the fake interfaces; answers like `GET /api/usbdmx` |
| `GET /api/midi`, `PUT /api/midi` | `outputs: [{name, on, status}]`; `PUT {outputs: {name: bool}}` |

- **`rev`** names the saved version. Send the one from your GET: if the outputs were saved since, the PUT answers 409
  with the current `rev` and saves nothing. Without `rev` it overwrites whatever is there.
- `test` and `power` also take `project` (an id), so that a page showing another project gets a 400 instead of
  acting on the one on the lights.
- **Ids** are letters, digits and `_ . : -`, at most 60; the server makes the missing ones. Unknown fields are kept.
  A project's outputs are at most 64 kB.

The status, which is also in the WebSocket's `live` message as `outputs`, once a second and only for local pages:

```json
{"project": "demo",
 "pixels": [{"mac": "n-ab12cd34", "name": "Bar node", "protocol": "artnet", "to": "192.168.1.60",
             "universes": [0, 2], "pps": 120, "error": null},
            {"mac": "n-cd34ef56", "name": "Spot 1", "protocol": "dmx", "to": "Stage left", "universe": "u-ab12cd34",
             "universes": null, "pps": 40, "error": null}],
 "universes": [{"id": "u-ab12cd34", "name": "Stage left",
                "outputs": [{"key": "artnet:192.168.1.70:0", "protocol": "artnet", "to": "192.168.1.70", "pps": 40,
                             "error": null}]}],
 "osc": [{"id": "o-ab12", "name": "Resolume", "mps": 14.2, "last_error": null, "on": true}],
 "midi": [{"port": "nanoPAD2", "on": true, "mps": 0, "status": "ok"}],
 "power": [{"id": "p-ab12", "name": "Bar supply", "state": "on", "pending": {"to": "off", "at": 1765200000},
            "error": null, "retry_at": null, "last_change": 1765190000, "lit": false, "by_hand": false, "waiting": false}],
 "budget": [{"id": "b-ab12", "name": "Bar PSU", "amps": 6.2, "limit": 10, "factor": 1.0, "limiting": false,
             "error": null, "unlimited": null}],
 "rev": "3f9c1a7be204", "error": null, "capped": false, "sandbox": false}
```

- `pixels`: a fixture has `"protocol": "dmx"`, also one that can't be used (no profile, a broken entry: `error`
  says why); only a fixture of phases 9-13 that runs in its old form keeps its own protocol.
- `lit`: the lights are on (`null`: not known yet). `waiting`: its LEDs are held dark for it now. `by_hand`: switched
  off in Outputs.
- `unlimited`: `"wled"` while WLED shows its own look; `amps` is then `null`, as it is for a budget without LEDs.

## The sandbox

`tools/sandbox.py` swaps the sender for a recorder (`outputs.Recorder`): no packet or HTTP call leaves, no name is
looked up, and `GET /api/outputs/sent` shows what would have been sent. It keeps the last 1000 pixel packets
(DDP, Art-Net, sACN), the last 1000 OSC messages and the last 1000 HTTP calls and MIDI messages. `bytes` is the first
64 as hex; `dmx` has all 512 channel values for the two newest packets of each universe and address.

USB DMX uses a fake backend there (`ROOMLIGHTS_FAKE_USBDMX=1`, `usbdmx.FakeFtd2xx` and `usbdmx.FakeKernel32`, which
answer the same calls as `ftd2xx.dll` and the Windows serial API): an FTDI interface `FT5FAKE1` and an Enttec Pro on
`COM9`, and `POST /api/usbdmx/fake` plugs, unplugs or occupies them. Real interfaces are never listed or opened.
Their frames show in Sent as `proto` `usbdmx` (`kind` `usb`, `to` the port, universe 0, `dmx` the 512 channels).

