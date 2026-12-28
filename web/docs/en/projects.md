A project is a room or a venue: its devices, where their LEDs hang, its groups, effects and shows. This page is for setting up a room, real or planned. Projects can only be opened and changed from the same network as Lightshaders.

## Open or on the lights

Two things are easy to mix up:

| | What it means | Tabs |
|---|---|---|
| The open project | The one in the switcher at the top of the menu. Opening a project never changes the lights | Setup, Inputs, Outputs, Timeline |
| The project on the lights | The one whose devices get light | Live, Library, Editor |

To change which project is on the lights, open it and press **Run on the lights…** in [Setup](#setup). Only one project can run. The lights of the other projects get nothing from Lightshaders meanwhile and show the controllers' own look. To go back, open the project you had before and run it in the same way. In an installation with the project **Our office**, **Put Our office back** does it in one click.

## Try the Demo room

The **Demo room** is a made-up small club of 10 × 8 m: a low stage with a DJ booth, a dance floor and a bar. It has LED tubes, ten moving heads, pars, uplights, blinders, strobes, smoke machines and CO2 jets. Everything it sends goes to this computer itself, so nothing can be disturbed.

1. Open the [Timeline](#timeline) and press **GO**. The show "Club night" plays in the 3D preview, and waits at Warm-up until you press **GO** again.
2. In the preview, open **View settings** and set **People** to **A crowd**, and choose **From the floor** in the camera menu.
3. In [Live](#live), press **GO** on the list "Night" to play the same evening by hand, one look at a time.
4. Open [Outputs](#outputs) to see how its fixtures are patched. To change one of its effects, press the pencil on it under **Yours** in the [Library](#library).

On a phone, start with step 3: the Timeline there is a remote control without a preview.

**New Demo room** in the project menu makes a fresh one, for example when you have changed a lot in yours, or if it is the older, smaller room from before version 0.19. The one you have stays as it is.

## Make a project

1. Open the project switcher and choose **New project…**.
2. In **Devices**, add the lights:
   - **Find devices on the network** finds WLED controllers.
   - **Add a virtual device** for a room that isn't built yet: 1 to 8 strips with 1 to 2,000 LEDs each.
   - **Add an Art-Net or sACN controller** for other pixel controllers and DMX nodes, see [Outputs](#docs/outputs/pixels-with-art-net-and-sacn).
3. In **Mapping**, draw where each strip hangs.
4. In **Groups**, name the parts you want to control on their own.
5. Press **Run on the lights…** when it should be shown on real lights.

A project can have 128 strips and 20,000 LEDs. **Duplicate** copies a project, and **Export to a file** saves it as a `.roomlights` file of at most 5 MB. Importing always makes a new project. The addresses of devices, OSC targets and power switches aren't kept.

## Mapping

Mapping tells Lightshaders where each LED hangs, in metres. A strip without a mapping is placed as a straight line.

| Tool | Key | Use |
|---|---|---|
| Select | V | Move strips and their points |
| Line | L | A straight strip |
| Path | P | A strip with bends |
| Ring | R | A circle |
| Vertical | U | A strip that hangs down |

LED 0 is where you start to draw. If the light runs the wrong way, press **Reverse**. **Save mapping** when you are done.

[Mapping a space](#docs/mapping) explains camera scans, a locked mapping, Locate and the moves in 3D.

## Groups

A group is a named set of LEDs: whole strips, or a part of one. Groups are used:

- in Live, as [Layers](#docs/live/layers): one effect from the Library on one group, on top of what Live plays
- in the node studio, as **Which LEDs** on Output or in the **Group** node
- in the Timeline, so that a track only covers a part of the room
- in Outputs, for OSC, power switches and budgets.

Press **New group**, add **Whole strip** or **Some of its LEDs**, and press **Save groups**. A project has at most 64 groups.

## Off limits

An area that is off limits is a part of the room that no moving head may light, such as the audience's seats. A head whose beam would touch the area goes dark at once, whatever asks it to point there: an effect, the Programmer, a look or a show. It comes back softly 1 to 3 seconds after the beam has left. Other lights aren't affected.

It is for comfort, against glare. It is **not a safety function**: it only works when the heads are placed right in [Mapping](#docs/mapping/place-a-dmx-fixture). Lasers, and anything else that can hurt someone, need their own protection.

1. Open Setup and choose **Off limits**. Press **New area**: a square of 2 × 2 m appears on the floor plan.
2. Drag it to its place, and drag its corners until it has the right shape. Double-click a side for one more corner. The same can be done with the numbers under **Corners**.
3. Set the **Height above the floor**. 0 to 2.2 m covers people who stand. Beams may pass above the area.
4. Press **Save areas**. If the project is on the lights, the areas count at once.

A head can't be checked while its place in the room isn't known; the page names such heads. **Also keep heads dark that can't be checked** keeps them dark until they are placed.

Live says which heads are dark because of an area, and the Patch marks them **Dark: off limits**. **Can't go dark** marks a head that should be dark, but has nothing that can make it so (no dimmer, no colours and no shutter that closes in its profile): it can light the area. After the project is put on the lights, its moving heads can be dark for some seconds while this is worked out. If an area in the project's file can't be read, the moving heads are kept dark until you have looked through the areas and saved them. A project has at most 16 areas, each with 3 to 24 corners.

## Effects in another project

Each project has its own Library. To move an effect, export it as a [`.ledshader` file](#docs/library/share-as-a-file) and import it when the other project is on the lights.
