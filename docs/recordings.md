# Recordings

A recording is what was sent to the lights, frame by frame, in a file, and Lightshaders plays it back byte for byte. For an
exhibition, a shop window or a backup: nothing is worked out while it plays, so no effect, sensor, sound or later version can
change it. `recording.py`, `web/recording.js`, the page is Timeline > Recordings.

## What is in it

- 40 frames a second. Each is every DMX universe of the project (512 channels, in the order of Outputs) and then every LED's
  three bytes, **as they leave**: brightness, gamma, power budgets, Calm, the strobe limit and areas that were off limits are in them.
- Not in it: projections, OSC, MIDI cues, switches (they follow "a show plays" while a recording does), sound.

## Making one

- **The lights** (`recording.Live`): what the engine sends, from start to stop. The render thread numbers each frame and hands over
  its LEDs, the outputs thread hands over the universes it made of the frame with that number, and a thread of the recording's own
  puts them together and writes. A frame that came late is written as often as it was due, so the length is right. It ends by
  itself after 3 hours or 4 GB, when less than 1 GB is free on the disk, or when the project's lights change; what there is, is kept.
- **A show** (`recording.Take`): the show on a made-up clock, 1/40 s a frame, through the same outputs code as the lights. Nothing is
  sent. It is exactly as long as the show plus `hold` seconds at each hold; a loop is played once. Effects' heads (the node Aim) turn
  with the same speed limits as live, and stand in place when it begins. Calm, the strobe limit and areas that are off limits apply
  as they are set then; full brightness. The programmer, looks, cue lists and layers aren't in it, and an effect that listens to sound
  or follows people sees what happens in the room while it is made: record the lights instead. It takes the share of the processor that
  a film takes, so the lights go first.

## Playing one

- The engine's mode `recording`. It fades in over 0.5 s (its first frame stands meanwhile), then each frame has its own moment, 25 ms
  after the last. Should the computer be too slow, frames that repeat the one before are left out first, then others; the clock is right.
- **Loop** starts again without a gap. Without it, the lights go back to what was on before. After a restart of the computer or the
  program it plays again from its beginning, also when its file can't be read at once (a disk that comes late, another program that
  holds it): it is tried every second, until something else is chosen. One that Turn off ended is what Turn on plays, after a restart too.
- It has its own brightness: the fader doesn't change it, except at 0. Layers, the programmer, looks, cue lists, Locate and flash
  buttons don't reach the lights meanwhile. Night, Turn off, brightness 0, Identify and areas that are off limits **now** still do. Budgets are applied again to the LEDs of WLED and
  pixel controllers, not to fixtures.
- **It is refused**, with the reason, where the bytes would mean something else: other LEDs or fixtures (`rig`: a checksum of each strip's
  LEDs and each fixture's universe, address and channels; names, network addresses and positions may differ), a project with a strobe limit where
  the recording had none or a higher one, and Calm where it was made without. A show recorded with Calm on counts as made with it, also if a cue of it turns Calm off: it may do that live too. This is asked again every second while it plays. Then it stops, the lights go back to what was on before,
  and it is tried every second (`waiting` in `/api/state`, with `why`) until it may play again or something else is chosen. It is kept over a restart.
- The computer isn't let to sleep while one plays, waits to play again or is made.
- What counts as something else: an effect, Music sync, a show, another recording or project, Turn off, GO on a cue list and the programmer put on the lights.
- One that can never play again (gone, damaged at its beginning) is said on Live and in the log (`ended` in `/api/state`, `why` "lost").
- A damaged second stands still, and it goes on after it.

## The files

In `projects/<id>/recordings/` (the office: `mapping/recordings/`), not in git and not in a project's exported file. `recordings.json` beside them
has the names and Loop: a recording is never rewritten. A project can have 200.

`.lsrec`, all numbers with the lowest byte first:

| bytes | |
|---|---|
| 8 | `LSREC`, 13, 10, 26 |
| blocks | 4 bytes what it is, u32 its length, u32 its CRC-32, then so many bytes |

| block | |
|---|---|
| `HEAD` | JSON: `format` 1, `name`, `fps` 40, `strips` (LEDs of each), `universes` (names), `rig`, `calm`, `strobe` (flashes a second, or null), `from` (`show` or `lights`), `show`, `project`, `made`, `app` |
| `FRAM` | u32 the number of its first frame, u16 how many (40; the last block fewer), then zlib: the first frame, and each following one XOR the one before |
| `NOTE` | JSON: `calm` or `strobe` as it holds from there on, for all of it |
| `END ` | nothing: it was finished |

A frame is `512 × universes + 3 × LEDs` bytes. A file that was cut off (the power went) opens up to its last whole second, and is
taken into the list the next time that is read. One that another program holds open then is left for the time after.

A file's bytes are put safely on the disk every five seconds while it is made: that is what a power cut can cost.

**FSEQ** (`GET .../fseq`) is the same frames as an uncompressed FSEQ 2.0 file, 25 ms a frame, for xLights and Falcon Player: 512 channels for
each universe in order, then the LEDs as R, G, B. The player has to be told which channels go to which universe. It was made after the
format's published description and is tested against that; it hasn't been tried in a real Falcon Player.
