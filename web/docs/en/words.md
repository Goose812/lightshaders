The terms used on the site and in these pages.

## Light

| Word | Meaning |
|---|---|
| Tube | A bendable LED tube. In the texts also an LED strip of another shape |
| Strip | A row of LEDs on one output of a controller. A tube is a strip |
| LED, pixel | One point of light with its own colour |
| Controller | The small computer that a tube is connected to. Ours run WLED |
| WLED | Open-source firmware for LED controllers, with effects of its own |
| Frame | One colour for every LED. 40 are sent each second |
| Gamma | The curve between a brightness value and the light from the LED |
| Cube | A separate LED cube with a microphone, which runs its own effect. Only some installations have one |

## Effects

| Word | Meaning |
|---|---|
| Effect | What the lights show. Saved in the Library |
| Scene | A built-in animation, such as Aurora or Ripples |
| Pool | The effects Music sync can choose from |
| Quick effect | A built-in animation with your own settings |
| Calm | A setting of each project that removes flashes and lowers the speed. On from the start |
| Calm-safe | A mark on an effect made in the node studio: suitable when Calm is on |
| Palette | A set of colours, usually from the album cover. In the Programmer: one colour, position or beam with a name |
| `.ledshader` | A file with one effect |

## Node studio

| Word | Meaning |
|---|---|
| Graph | Nodes and the links between them. One graph is one effect |
| Node | One step in the calculation |
| Pin | Where a link is attached to a node |
| World | Positions in metres in the room |
| UV | Positions along a tube, from 0 to 1 |
| Origin | The point where the coordinates are 0. From the start the centre of the room, at the ceiling |
| HLSL | The programming language in the Code node |
| Draft | Unsaved work, kept in your browser |

## Rooms and shows

| Word | Meaning |
|---|---|
| Project | A room with its devices, effects, groups and shows |
| On the lights | The project that is running now |
| Group | A named set of LEDs |
| Control | A fader or button that effects can use |
| Gesture | A hand pose the camera recognises, such as a closed fist; built in, or trained per project |
| Pinch | Thumb and index finger tips brought together; 0 apart, 1 touching |
| Show | Effects placed in time on the Timeline |
| Clip | An effect from one time to another in a show |
| Cue | A point in a show that GO can go to |
| Hold | A cue where the show waits for GO |
| Mapping | Where every LED hangs in the room, in metres. Drawn with tools or measured with a camera |
| Off limits | A part of the room that no moving head may light. Against glare, not a safety function |
| Locate | Lights one strip in lime for 20 seconds, to see which strip it is |
| Blind | What you set in the Programmer shows on the page only, not on the lights |
| Look | Everything the Programmer held, saved with a name |
| Gobo | A pattern in a moving head that shapes its beam |
| Layer | An effect from the Library played on one group in Live, on top of what Live plays |
| Fixture | A DMX lamp, such as a par or a wash: one device with a strip of one pixel, or of its cells |
| Channel profile | The DMX channels of a fixture in order: dimmer, colours, fixed values |
| Patch | Which DMX channels each fixture and controller uses, per universe |

## Network

| Word | Meaning |
|---|---|
| DDP | The protocol that sends pixels to WLED |
| Art-Net, sACN | Protocols that send DMX over a network |
| DMX universe | 512 values: 170 RGB pixels |
| OSC | Messages between programs for sound, light and video |
| NDI | Live video over a network |
| MCP | The protocol that lets Claude use Lightshaders |
