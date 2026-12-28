This page follows the signal from a song to the LEDs: what is calculated, where, and in what order.

![Song data goes to Music sync, which chooses the effect. Sensors, sound and controls also go to the effect. Its colours pass brightness, night, gamma and power budget, and go over DDP to the controllers and their strips.](img/flow-en.svg)

## One program, 40 frames a second

Lightshaders is one program on a PC on your network. Every 25 ms it calculates a colour for every LED and sends all of them to the controllers. The controllers don't calculate anything: they show the last frame they got.

The frames are sent with DDP, a simple protocol for pixels over UDP, with up to 480 LEDs in a packet. UDP doesn't resend lost packets. A lost one means that a part of a tube keeps its colour until the next frame, 25 ms later.

If the program stops, WLED in the controllers waits about 2 seconds and then goes back to its own saved look.

## Where each LED hangs

The [mapping](#docs/mapping) gives a position in metres for every LED: x and y along the floor plan and z down from the ceiling. The strips are drawn in Setup or scanned with a camera. An effect in world space uses these positions. A wave that moves along x therefore passes each tube where it really hangs, however the tube bends.

![A room with five tubes from above, with the x and y axes in metres, the first LED of each tube and the centre of the room](img/room-en.svg)

## From a song to a scene

This is what Music sync does, in an installation that has it.

1. **The song.** Every 5 seconds Lightshaders asks a service what is playing in the room.
2. **Facts about it.** Genre, year and album come from the iTunes catalogue, tempo and length from Deezer.
3. **Candidates.** With Calm on, only the pool's calm effects take part, if there are any. The genre gives a classic effect, for example Embers for rock and Aurora for classical. It is a candidate if it takes part, and so is every effect with a matching genre and every effect without genres that people or Claude made (built-in effects without genres are not). Only if that gives nothing, anything in the pool is used.
4. **The choice.** A number made from the song's id picks one of them. The same song gets the same effect until the pool changes.
5. **Words in the title** (or the album's, if the title has none) come first in two cases: words about fire give Embers and words about water give Rain as the classic effect, instead of the genre's. Other words add details on top, at most two: stars, snow, love, sun or storm. Calm leaves out the last three.
6. **The beat.** The tempo is moved into 70 to 180 BPM by doubling or halving it. It is then multiplied by 0.6 to 1.4 after the effect's **Speed**: 50 keeps the song's tempo. A clock runs at the result and gives the effect beats and bars. Lightshaders doesn't listen to the music for this.

Songs crossfade over 1 second, and the light eases down during the last 8 seconds of a song. If no new song starts, the same effect goes on at normal strength.

## From a cover to colours

1. The cover is shrunk to 64 × 64 pixels.
2. The pixels are sorted into 8 groups of similar colours (weighted k-means). Colourful pixels count more than grey ones.
3. Near-black groups are dropped and greys become white. The rest are made more vivid, as pale colours look white in LEDs.
4. Up to 5 colours are kept. If there are fewer than 3, neighbouring hues are added. An all-black cover gives amber.

With **My own colours** on, the scene is calculated as usual, and each LED is then moved to the nearest of your colours. Between two very different colours it dims a little, so the change isn't a hard line.

## How a graph is calculated

A graph is translated to a list of numpy operations, sorted so that each node comes after the ones it needs. Each operation works on all the LEDs of a tube at once. What only depends on the position is calculated once, when the effect starts. The rest is calculated in every frame. Nodes that don't lead to Output are skipped.

When you change a graph that is on the lights, the clock and the nodes with a memory go on from where they were, so the light doesn't jump.

## The last steps before the LEDs

1. **Calm** limits how fast an LED can brighten and dim, for effects made with nodes.
2. **Crossfade.** A change of mode takes 0.5 seconds, and from one effect in the Library to another 0.3.
3. **Brightness and night** multiply everything. At night the factor goes to 0 in about 20 seconds.
4. **Gamma 2.2.** LEDs give light in proportion to the number they get, but the eye sees differences in dark light better than in bright. The curve makes half brightness look like half.
5. **Power budget.** If there is one, the current is calculated and the LEDs are dimmed if it is over the limit.
6. The values are rounded to 8 bits for each colour and sent.

## The cube

Some installations also have an LED cube. It isn't sent any frames. It runs an effect of its own in WLED. Lightshaders switches that effect to a slow water pattern in the room's colours, sets the brightness, and turns the cube on and off. Its microphone sends sound levels that effects can use.
