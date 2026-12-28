Guidelines that keep an effect pleasant in a room where people work, eat or wait, and what LED strips and tubes can and can't show. For a stage or a dance floor other things apply: turn [Calm off](#docs/calm/with-calm-off) there.

## Guidelines

| What | Guideline |
|---|---|
| Change in one LED | At most 30 % of full brightness in 0.1 seconds. Faster looks like blinking |
| Movement across the room | Up to about 1 m/s. 0.1 to 0.5 m/s feels calm |
| Lit part of the room | Mostly dark, with a few lit areas. An even, calm light is fine as light to work by |
| Edges | Soft, over 0.3 m or more |
| Colours | 2 to 4 at a time, close to each other in hue or with dark between them |

## What can be seen in the tubes

- **Thin lines with nothing between them.** Most of the area between the tubes is empty. A shape needs to be about as wide as the distance between two tubes to be noticed; a small dot is often between them.
- **Movement between tubes** works when the light passes one tube after another: a wave, a ring from the centre, or a spot that wanders. Use **World** as the space.
- **Text, pictures and fine patterns** can't be read.
- **Dark colours** don't exist in light. Brown looks orange and grey looks white, only dimmer.
- **The lowest levels** are few. Each colour has 256 steps and the gamma curve uses few of them for dark values, so a very slow fade near black shows as small steps.

## What Calm does

**Calm** is a setting of each project. It is on by default in every new project. The button next to **Turn off** switches it for the project on the lights; its tooltip names that project. For effects made with nodes or code:

- The clock runs at 60 % speed.
- An LED can brighten by at most 25 % of full in 0.1 seconds, and dim by at most 20 %. Dark to full takes at least 0.4 seconds, and full to dark at least 0.5.

Five flashing built-in effects are [replaced by calmer ones](#docs/live/calm), and the built-in 3D effects run at about 60 % speed.

For your own effects it is a safety net. Fast patterns become blurred instead of sharp, so it is better to build the effect calm from the start and check it in the preview with Calm both on and off.

Music sync with Calm on only picks effects marked calm. For an effect made in the node studio, that is the switch **Calm-safe**.

With Calm on, every clip edge on the [Timeline](#docs/timeline) fades for at least 0.3 seconds, and faders and buttons on the [Inputs](#docs/inputs) tab are eased.

## When Calm is on

**Settings** > **Calm**, below **Night**, has the Calm of the project open in the editor (usually the one on the lights): the switch, and up to 4 time windows. The Live tab's Calm note opens it. A window sets Calm on or off from one time to another, for example off from 22:00 to 02:00 for a club night. A window may pass midnight. Outside every window the switch applies.

- Pressing **Calm** inside a window holds until that window ends. **Settings** > **Calm** says what applies now and why, for example "Now: on (held until 01:00)".
- A show cue can turn Calm on or off until the show stops: **Calm from this cue** in the cue editor.
- Switching to another project switches to that project's Calm. The preview of another project uses its own Calm.
- The Live tab says when a time window or a show holds Calm, and until when.

## With Calm off

Nothing is softened. Only for projects where that is wanted, never where people work under the lights.

- Shows: a fade of 0 is a cut, and two clips that touch cut from one to the other.
- Faders and buttons arrive as they are, without easing.
- Music sync picks from every effect in its pool.
- A button can **flash** a colour over every light while it is held. Such a button can only be saved in a project where Calm can be off.
- Effects made with nodes or code run at full speed with no limit on how fast an LED changes. The node studio's example **Strobe** flashes 8 times a second.
- Claude can play effects that flash. They are still measured and marked when they are saved.

## Limit the flashes

**Settings** > **Strobe limit** caps how many flashes a second reach the lights, whatever makes them: an effect, a layer, a cue, a button or a brightness fader. It is a setting of the open project, separate from Calm and off from the start. 3 a second is the usual limit for photosensitive viewers.

- A flash is a visible rise (10 % or more) after a fall of as much, in one light or in the room as a whole. Red, green and blue are counted each on its own, and so is the light as a whole: a chase between colours, never dark, can therefore change up to three times as often. Strips that take turns with darkness between them count together; an even chase from strip to strip passes.
- The first flash comes at once. One that comes too soon is dark until its turn, and is left out if it is over by then. A strobe above the limit therefore misses flashes, and one right at it some, short ones most: keep it a little slower than the limit, or set the limit one higher if the venue allows it. Slow changes and steady light pass unchanged.
- Nothing comes afterwards by itself: a blackout is black at once.
- **Settings** says while flashes are being held back.

The limit applies to what Lightshaders draws. It doesn't reach WLED's own effects, a projector's picture, another lighting desk, or a fixture's own strobe: a strobe channel held in the Patch flashes at its own speed. The Timeline's preview shows the flashes without the limit, a film shows them with it.

**Moving beams are not counted.** Every time a beam sweeps past a spot in the haze, on a wall or in the audience, that spot flashes, even if the lamp is lit all the time. Several heads that sweep over the same spot add up. The limit counts how each light and the room change in brightness, not where the beams point, so fast pan and tilt can give more flashes than the limit says. With moving heads: sweep slowly, and keep the heads still while the other lights flash.

The limit lowers the risk and is no guarantee for a sensitive person: put up a sign as well.

## Build it calm

- **Use Smoothstep instead of Step or If** for edges in the room.
- **Multiply time by a small number.** Start with 0.1 and go up.
- **Use Noise with 1 or 2 octaves.** More octaves give small details that flicker when they move.
- **Put Smooth or Slew Limit after sound and sensors.** Their values jump.
- **Let the beat change size or colour a little** instead of switching the light on and off.
- **Multiply by present** when you use a Person node, so that the light fades when someone arrives or leaves.

## Check it

1. Watch the preview for at least a minute. A problem may only come once in a cycle.
2. Turn Calm off and look again, if nobody minds: Calm also applies to the lights of the project that is on them.
3. Play it on the lights and work under it for a while. Light that looks gentle on a screen can be strong in the corner of the eye.

A preview made through [Claude](#docs/claude) measures the effect with Calm off. It measures what the picture shows. Before an effect is saved or played for the first time, 60 seconds of it are measured. Over any of these limits, Claude can save the effect but, while the project's Calm is on, not play it:

| Measure | What it counts | Limit |
|---|---|---|
| Blink | LEDs whose brightness changes by more than 30 % within 0.1 seconds, on average over the time | 2 %, and preferably under 1 % |
| Flash | LEDs that get brighter by 30 % of full or more within the same 0.1 seconds. Once is enough | 15 % |
| Flicker | LEDs that go up and down by 8 % of full or more, three times within a second | 10 % |
