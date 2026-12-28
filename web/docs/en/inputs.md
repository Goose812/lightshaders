Inputs turns faders, buttons, MIDI controllers and hands in front of a camera into values that effects can use, and into actions such as GO for a show. Inputs belongs to the open project and only works from the same network as Lightshaders.

## Make a control

1. Open [Inputs](#inputs) and press **New control**.
2. Choose **Fader** (a value from 0 to 100 %) or **Button**, and give it a name.
3. Press **Learn** and move the fader or press the button that should control it, within 30 seconds. That can be on a MIDI controller, the **On-screen controller** (8 faders and 8 pads), or OSC and DMX from other gear ([OSC and DMX](#docs/inputs/osc-and-dmx)). Learning is saved at once, and the press you teach it with doesn't trigger anything.
4. Choose what it does, and press **Save controls**.

A project has at most 64 controls. **Unbind** disconnects a control from its fader or button.

## What a control can do

| Action | For |
|---|---|
| Only used in effects | Faders and buttons |
| Sets the brightness | Faders |
| Plays an effect | Buttons |
| Turns Calm on and off | Buttons |
| Flashes a colour while held, only with Calm off | Buttons |
| Steps the show on (GO), steps it back, stops it | Buttons |
| Taps the tempo, halves it, doubles it, listens to the microphone again | Buttons ([Tap tempo](#docs/live/tap-tempo)) |
| Chooses an effect (up to 16), sets the level of a layer | Faders ([OSC and DMX](#docs/inputs/osc-and-dmx)) |
| Recalls a projection scene, steps to the next one, fades the projection to black, shows a feed on a surface | Buttons ([Projection](#docs/projection/buttons-the-projection-actions)) |

Actions only work for the project that is on the lights, and not at night, except the projection actions and tapping the tempo.

## Use a control in an effect

Add a **Control** node in the node studio and choose the control. Effects get a smoothed value: a fader takes at least 0.15 seconds from one end to the other, and a button 0.2 seconds to rise or fall, so that nothing jumps. A short tap still gives a full, soft pulse. With the project's [Calm](#docs/calm/with-calm-off) off, values arrive as they are, without smoothing.

| Output | Value |
|---|---|
| `value` | The smoothed value, 0 to 1 |
| `pressed` | Rises to 1 while a button is held, or while a fader is past half-way |
| `raw` | The value without smoothing |

The **MIDI In** node reads one MIDI message directly, without a control. Use a control when the effect will be used with different equipment, as it can be taught again.

## MIDI controllers

- Connect the controller to the PC that runs Lightshaders, and turn it on under **MIDI** in Inputs. New devices are off until then.
- Which devices are on is remembered for the computer, not the project.
- A controller that is unplugged and plugged in again reconnects by its name.

Lamps and motor faders on the controller are set up in [Outputs](#docs/outputs/midi).

### Controller pictures

Under **Controls** in Inputs, each MIDI device that is on is shown below the list of controls.

- Devices with a known profile are drawn with their pads, buttons, faders and knobs. Each control shows the name of the control bound to it, and lights up while it is moved or held.
- Select a control in the picture (click it, or use the arrow keys and Enter), then pick a control under **Bound to**, or a new control named after it. **Save controls** saves the binding.
- On a pad with lights, a button gets two colours: **Colour when on** and **Colour when off**. The pad shows its nearest steady colour, and **shows as** displays which. The pad colours are sent to the pads while the controller's output is on under [Outputs](#outputs/midi) and **MIDI controller feedback** is on. A fader bound to a pad with lights shows the colour for on from half way up.
- A profile marked **Unconfirmed** has numbers that the maker's documents don't confirm; its note says which. A control with an unknown number is drawn dashed: move it, and its message appears under **Other messages**, where it can be bound.
- A device without a profile lists the messages it has sent. Move a control on the device to add it.
- Launchpad Mini mk3 and Launchpad X switch to Programmer mode, and the APC40 mkII to its Alternate Ableton Live mode, while their output and **MIDI controller feedback** are on. When either is turned off, or Lightshaders stops, the pads go dark and the controller is switched back (Launchpad: Live mode; APC40 mkII: Generic mode). Nothing is stored on the device.
- A second identical controller (Windows names it "2- APC mini mk2") gets the same profile and its own picture.
- Pads are named by the maker's grid label, or by their note number unchanged ("Pad 56" is note 56).

Profiles exist for the Akai APC mini, APC mini mk2, APC40 mkII, APC Key 25 mk2, LPD8 mk2, MPD218, MPD226 and MPK mini mk3, the Novation Launchpad Mini mk3 and Launchpad X, and the Korg nanoKONTROL2 and nanoPAD2. The MPD and MPK profiles describe the factory preset. The LPD8 mk2's numbers are set in Akai's editor, so its controls are bound from **Other messages**, and its pad colours stay as the editor set them.

## OSC and DMX

Other gear can drive a project over the network: OSC from TouchDesigner, QLab or a tablet app, and DMX over Art-Net or sACN from a lighting console or DMX software. Set it up under **OSC and DMX** in [Inputs](#inputs/network).

> **Warning:** On WiFi, set the sender's Art-Net or sACN output to unicast, to the address of the PC that runs Lightshaders: broadcast and multicast flood a WiFi network, and WLED controllers on it can freeze ([The lights have frozen or are jerky](#docs/troubleshooting/the-lights-have-frozen-or-are-jerky)). On a wired network multicast sACN is fine. Inputs shows the same note while Art-Net or sACN is on.

### Turn an input on

1. Open the project and go to **OSC and DMX** in Inputs.
2. Turn on **OSC** (choose its UDP port, 9000 unless changed), **Art-Net** (UDP 6454) or **sACN** (UDP 5568, with the universes to listen to, up to 16).
3. Press **Save inputs**.

Every input is off until it is turned on, and only the project on the lights listens. Packets are taken only from the PC itself and from private addresses (those that start with 10., 172.16. to 172.31., 192.168. or 169.254.); everything else is counted as refused. Each input shows whether it listens, why not (for example a port another program already uses: it is tried again every few seconds), how many packets came, how many were malformed, and who sent the last one. The section also lists the last 20 OSC messages, the last Art-Net timecode and the sACN sources.

Art-Net receives universes 0 to 32767 once it is on; sACN receives only the universes listed. When a control is bound to a universe no input receives, Inputs says so, beside the control and under OSC and DMX, where a button turns sACN on with the universe added and saves the inputs at once.

### Bind a control to OSC or DMX

- **Learn** also takes OSC and DMX: press it, then move the fader in TouchDesigner or on the console. A DMX channel is taken once it moves at least 8 steps.
- **OSC or DMX…** beside a control types the binding instead: an OSC address such as /td/fader1, or a DMX universe and channel (1 to 512). **Bind** changes the draft; **Save controls** saves it.
- An OSC value of 0 to 1 is used as it is; true and false are 1 and 0. A DMX value is divided by 255. A button counts as pressed above 50 %.
- Art-Net numbers universes from 0, sACN from 1. A DMX binding takes its universe from either. Many consoles count from 1 in their own screens: console universe 1 is then Art-Net universe 0.
- When a console appears, the first value of each channel sets the control. Levels (brightness, layer levels) take that value; buttons, GO, Back, Stop and the effect choice don't act on it, so nothing starts or stops by itself. The same holds after 10 seconds without packets.
- Each control shows its **last value**, where it came from and how long ago.

Two actions exist for faders driven this way:

| Action | What it does |
|---|---|
| Chooses an effect (up to 16) | The range is split into 16 equal steps, one effect each (the table below). At 0 the effect stays as it is. The effect plays once the fader has rested for 0.15 seconds |
| Sets the level of a layer | The level of layer 1 to 8, counted from the top as Live lists them |

The steps of **Chooses an effect**, with the DMX values of each and the fader level at its middle (for OSC):

| Effect | DMX | Level at the middle |
|---|---|---|
| 1 | 1–16 | 3.3 % |
| 2 | 17–32 | 9.6 % |
| 3 | 33–48 | 15.9 % |
| 4 | 49–64 | 22.2 % |
| 5 | 65–80 | 28.4 % |
| 6 | 81–96 | 34.7 % |
| 7 | 97–112 | 41.0 % |
| 8 | 113–128 | 47.3 % |
| 9 | 129–144 | 53.5 % |
| 10 | 145–160 | 59.8 % |
| 11 | 161–176 | 66.1 % |
| 12 | 177–192 | 72.4 % |
| 13 | 193–208 | 78.6 % |
| 14 | 209–224 | 84.9 % |
| 15 | 225–240 | 91.2 % |
| 16 | 241–255 | 97.3 % |

### Fixed OSC addresses

These work without any control, under /lightshaders/ and, the same, under /roomlights/. They follow the same rules as the site: at night they don't change the lights.

| Address | Value | What it does |
|---|---|---|
| /lightshaders/brightness | 0 to 1 | The brightness |
| /lightshaders/calm | 1 or 0 | Calm on or off |
| /lightshaders/play | an effect id | Plays the effect (nothing when it already plays) |
| /lightshaders/show/go, /show/back, /show/stop | none, or 1 then 0 | GO, Back and Stop in the show that plays. Without a value each message acts; with a number it acts when the value rises to 0.5 or more, so a button's release (0) does nothing |
| /lightshaders/layer/1/level | 0 to 1 | The level of layer 1 (up to 8) |
| /lightshaders/control/ and a control's id | 0 to 1 | Moves that control, as if its fader moved |

A flood of messages is thinned out: for each kind of action only the latest one runs, at most four times a second. Each input also has a limit that protects the frame rate: 20,000 OSC messages a second for OSC, and 5,000 packets a second of the universes controls use for Art-Net and for sACN (other universes cost nothing, and timecode always passes). Short bursts above it pass. Past the limit, only the newest value of each OSC address and each universe is kept and handed on as soon as the input is under its limit again, so values arrive late but end right; Inputs counts the replaced ones as merged. Far past the limit, OSC packets are dropped unread and counted as dropped. Because only the newest value per address is kept, a button press sent as 1 then 0 past the limit can arrive as the 0 alone, so the press is lost; send button presses below the limit or without a value.

### TouchDesigner

- **OSC**: add an **OSC Out CHOP**, set **Network Address** to the address of the PC that runs Lightshaders and **Network Port** to the port under OSC (9000). Each channel is sent with its name as the address: name the channels like td/fader1 (a **Rename CHOP** does that); TouchDesigner sends that one as /td/fader1. **Last OSC messages** under OSC and DMX shows what arrives. An address that arrives without its leading / is taken with one put in front. Keep the values between 0 and 1 (a **Math CHOP** with From Range and To Range does that). Bind each control with Learn or type the address.
- **DMX**: add a **DMX Out CHOP** and set **Interface** to Art-Net or sACN, the address to the PC's address (unicast), and **Net**, **Subnet** and **Universe** to the universe to send. Art-Net universe 0 is Net 0, Subnet 0, Universe 0; sACN universe 1 is Net 0, Subnet 0, Universe 1. Channel values go from 0 to 255; the first CHOP channel is DMX channel 1.
- Art-Net timecode (OpTimeCode, for example from a media server or a timecode converter) is read too, and shows under **Art-Net timecode**.

### A lighting console: the desk patch

**Add the desk patch** under OSC and DMX makes 13 controls on 13 channels in a row, starting at the universe and first channel given. On the console, patch a 13-channel fixture at the same address, made as follows:

- channels 1 and 3 to 10 are intensity (dimmer) channels;
- channels 2 and 11 to 13 are non-intensity channels: LTP, snap without fading, and not scaled by the grand master.

A generic dimmer doesn't work here: the grand master would scale GO below its threshold, and a fade on channel 2 would sweep through the effects. For QLC+, the link **Fixture definition for QLC+ (.qxf)** under Desk patch in [Inputs](#inputs/network) downloads a ready definition; in QLC+ also turn off **Can fade** for channels 2 and 11 to 13 (Fixtures, Channels configuration).

| Channel | Controls |
|---|---|
| 1 | Intensity (the brightness) |
| 2 | Effect: the project's first 16 effects, 16 DMX steps each; 0 = no change |
| 3 to 10 | The levels of layers 1 to 8 |
| 11 | GO |
| 12 | Back |
| 13 | Stop |

GO, Back and Stop act when their channel rises above 50 %, once per push: put them on flash buttons. The controls are ordinary controls: rename them, choose other effects for the effect channel, or delete what isn't needed, and press **Save controls**. A project has at most 64 controls, so the patch needs 13 free places.

### Good to know

- On WiFi, send Art-Net and sACN as unicast to the PC that runs Lightshaders, never as broadcast or multicast: it floods the WiFi, and WLED controllers on it can freeze ([The lights have frozen or are jerky](#docs/troubleshooting/the-lights-have-frozen-or-are-jerky)).
- sACN's port 5568 is shared with other programs on the same PC. A unicast sACN packet reaches only one of them, so when another program listens to sACN too, Lightshaders may see nothing. Inputs then says that no sACN packets came yet.
- Lightshaders' own Art-Net output goes straight to each controller's address (unicast), so it doesn't come back in as input. An Art-Net output aimed at this PC's own address does come back in. Its own sACN output is recognised and ignored.
- Art-Net's old 2.x.x.x addressing is not a private address, so those packets are refused. Give the console and the PC addresses on your local network (192.168.x.x) or a 10.x.x.x network.
- With several sACN sources on one universe the one with the highest priority wins; at equal priority each channel takes the highest level among them. A source that stops is dropped after 2.5 seconds.
- Only the universes that a control uses are read, except during Learn.
- An imported project has every network input turned off; turn them on again on this PC.

## Hands and a camera

A webcam turns hands into values for controls and effects. Tracking runs in the browser that has the camera, with Google's MediaPipe on that computer's graphics card (or its processor). The browser sends Lightshaders a few numbers per hand, about 30 times a second: position, size, pinch, openness, roll and the gesture's name. The picture stays in the browser and is never sent or stored. MediaPipe sends nothing to Google: its library would post usage statistics to Google every minute, and Lightshaders refuses those requests inside the browser. Set it up under **Camera** in [Inputs](#inputs/camera).

### Turn the camera on

1. Open the project and go to **Camera** in Inputs.
2. Choose the camera and the resolution (640 × 480 unless changed), and press **Turn the camera on**. The browser asks for permission the first time.
3. The picture shows the hands found, and **Hands now** their values.

- Browsers offer a camera only to a secure page. Today that is the PC that runs Lightshaders, with Lightshaders opened as localhost, or a device that opens Lightshaders over https. On a plain http address on the network the camera can't be turned on: Camera says so, and the simulated hand still works.
- One camera per project at a time. A camera turned on elsewhere takes over, and the first one says which device took over and which button takes it back.
- The camera is off until it is turned on. It stops when you leave Inputs, and while the tab is hidden: browsers slow down hidden tabs, so keep the tab open and in front. When the tab is shown again while Camera is open, it starts again, unless another device has taken the project's camera meanwhile. The app window counts as open while it is visible.
- The status line shows the camera's frame rate and the tracking time per frame. Above 50 ms a frame, choose a smaller resolution.
- The hands go to the project that is open. They drive the lights while that project is on the lights.

### The values

| Value | Range |
|---|---|
| Across (x) | 0 at the left of the picture to 1 at the right, as in a mirror: moving the hand right moves it right |
| Height (y) | 0 at the top of the picture to 1 at the bottom |
| Distance (size) | The palm's length in the picture: 1 when it fills 40 % of the picture's height (about 30 cm from a webcam), 0.5 at twice the distance |
| Pinch | 0 with thumb and index apart, 1 when their tips touch. Measured against the palm's size, so distance doesn't change it. A fist reads as 0 |
| Open | 0 for a fist, 1 for a flat hand, from how far the fingertips are from the palm |
| Roll (angle) | −1 tilted 90° to the left, 0 upright, 1 tilted 90° to the right. Turned further, it stays at −1 or 1 on the side the hand turned to |
| Gesture | Open palm, closed fist, pointing up, thumb up, thumb down, victory, "I love you", a trained gesture, or none. A gesture counts from a score of 0.6, and stays until its score drops below 0.45, so it doesn't flicker at the edge |

Each hand is also reported as the left or the right hand. Up to two hands are tracked. When a trained gesture matches, it is sent as the gesture, and the built-in recognizer's gesture is sent alongside it.

**Hands now** also lists the controls bound to a gesture, with what each does, how long the gesture has been held, and whether it is pressed or cooling down. It is worked out from the hands in this browser by the same rules as the controls. Before the camera is on, it lists the built-in gestures.

### Bind a control to a hand

**Hand…** beside a control opens its hand binding:

- **Value**: one of the values above, **gesture**, or **pinch as a click**.
- **Hand**: any hand, the left hand or the right hand.
- A value acts as a fader over its range (**From %** to **To %**), for example pinch 20–90 % for the whole fader. Roll runs from −90° (0 %) to 90° (100 %). The fader keeps its value when the hand leaves.
- A gesture acts as a button: pressed once it has been held still for the **Hold** time (0.4 seconds unless changed), released when it ends, then it waits the **Cooldown** (1 second) before it can press again. A hand that moves more than a tenth of the picture during the hold starts the hold again. **Pinch as a click** is a pinch above 80 % used the same way, released below 60 %.
- A control bound to a built-in gesture reacts to it also while a trained gesture matches the same pose; a control bound to a trained gesture reacts only to that one.
- Thumb up is the default gesture. An open palm and a fist also happen by accident (reaching for something, scratching your head): drive values such as Open with them instead, and use the other gestures for buttons such as GO.
- **Learn from the hand** runs for 15 seconds and follows the hand chosen under **Hand**. It uses this browser's camera when it is on, otherwise the project's camera on another device. The form shows the current candidate.
  - For a button, hold the gesture, or pinch and hold. The first half second after a hand appears is skipped. A gesture held 0.6 seconds, or a pinch held 0.4 seconds, counts, and the one held longest is bound: once one has been held 1.5 seconds, 1 second after one that counts was let go with no gesture held since, or when the hand leaves the picture. A gesture made while the hand comes up is therefore not taken in place of a longer one that follows it.
  - For a fader, move the first hand seen the way it should drive the control, over the whole range, then hold still. Recording starts when the hand starts to move. The value that moved over at least a quarter of its range (roll: 30°), and clearly more than the others (1.4 times), is bound once the hand has held still for half a second or left the picture. The range is where it moved, without the outer 5 % of the readings at each end, rounded to 5 %.
- **Bind** and Learn change the draft; **Save controls** saves it.

With the project's Calm on, hand values are smoothed like other controls, and a gesture can't flash.

### Trained gestures

A project holds up to 12 gestures of its own. Under **Trained gestures** in Camera, give the gesture a name and press **Record a gesture**, then hold the pose: after 2 seconds to get ready, about 30 samples are recorded over 2 seconds. Keep exactly one hand in the picture while it records, and turn it a little.

- **Add samples** records more of the same gesture, up to 120 samples. **Record again** replaces them. **Delete** removes the gesture; controls bound to it stay bound and do nothing until another gesture is bound.
- A gesture is compared with its samples by its shape: the 21 points of the hand relative to the wrist, scaled by the palm's size, with a left hand mirrored, so it works with either hand and at any distance. The shape is compared upright and the roll separately: a trained gesture is recognised tilted up to about 45° either way, no longer from about 65°, and a pose turned further counts as another pose (thumb up and thumb down stay apart).
- A trained gesture that matches is sent instead of the built-in gesture, which is still sent alongside it. A gesture whose samples are close to another's gets a warning. When the built-in recognizer reads the pose as one of its own gestures too, Record says so, and **Hand…** says so for a control bound to that built-in gesture.
- The samples are stored in the project (and travel in its exports) as numbers: the positions of the hand's 21 points, so they carry the proportions of the hand that recorded them. No pictures are stored.

### Where the hand is in the room

The [Hand](#docs/nodes/hand) node also gives the hand's position in the room. The camera picture is laid on a rectangle of the floor plan at a height: by default the rectangle around the layout's LEDs, 1.5 m below the ceiling. Under **Where the picture is in the room** in Camera, the rectangle can be set instead: the picture's left and right edges (x), its top and bottom (y), and the height (z, metres below the ceiling, as in Setup). The fields start from the layout's rectangle, made at least 1 m each way.

### Testing without a camera

- **Simulate a hand** in Camera moves a hand with the mouse over the picture: the mouse button pinches, the wheel changes the distance, Shift and the wheel the roll, and **Pose** chooses a gesture. The arrow keys and Space do the same from the keyboard. It is sent like a camera's hand.
- Opening Lightshaders with `?fakehands=` and a scenario name in the address (for example `?fakehands=cycle`) replaces the camera with generated hands: `figure8`, `cycle` (each gesture in turn), `two`, `passby`, `none`, or one pose (`open`, `fist`, `pinch`, `rest`, `victory` …). The same tracking code runs on them as on a camera's picture.
- The simulated hand and the fake camera keep running when you leave Inputs, so the Hand node can be tried in the node studio and Learn in Controls. The simulated hand stays where it was left; for a hand that moves on its own, use `?fakehands=figure8`. A **Stop** row shows under **Calm** and **Turn off**. They pause while the tab is hidden, and stop when another project is opened.

## People and music

**People** in Inputs shows what the sensor sees and where it stands: [People and sensors](#docs/people). **Music** shows what the microphone hears right now.

Choose the microphone in **Music**, under **Microphone**: it lists the ones connected to the computer that runs Lightshaders. From the start it is **None**, and then no microphone is opened and effects that follow sound hear nothing. The choice is saved at once and applies to every project. The sound isn't recorded or sent anywhere: only its level and tempo are used. If the microphone is unplugged, Lightshaders opens it again when it is back. An installation with a light cube hears through the cube's microphone instead, and has nothing to choose.

In the node studio the nodes **Music**, **Bands**, **Beat**, **Hits** and **Beat Clock** give values from sound and tempo. The setting **Listen** on each node chooses the source: `music` is a steady beat calculated from the song's tempo (without Music sync it is the chosen microphone, or the effect's **Speed** when none is chosen), and `mic` is the microphone, which is live but can be jumpy.
