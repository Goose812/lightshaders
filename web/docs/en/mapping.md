A mapping says where every LED hangs in the room, in metres. Effects are computed from these positions, so a wave crosses the room in a straight line only if the mapping matches the real tubes. Mapping is a section of [Setup](#setup).

## What a mapping is

Every strip of a project gets a tube in the mapping: a list of positions, one per LED, in the order the data runs.

| Axis | Direction |
|---|---|
| x | Along the room, to the right on the floor plan |
| y | Across the room, down on the floor plan |
| z | Below the ceiling: 0 is the ceiling, a larger value hangs lower |

A tube is either drawn or scanned:

- **Drawn**: made with Line, Path, Ring or Vertical. The shape is kept, and the LEDs are spread evenly along it.
- **Scanned**: measured with a camera, one position per LED and no shape.

A strip without a tube is shown as a straight line of its own, 35 cm from the next one, until it is mapped.

## How a room is scanned

Tubes that hang in curves can't be drawn with lines, but every LED can be measured with a camera. Setup has no page for that. The first room Lightshaders ran in was scanned like this, with scripts of its own that aren't part of the program:

1. The camera was a phone on the floor, pointed straight up at the ceiling. The pictures were taken either by the page `scan.html` in the phone's browser, while `ledscan.py` on the Lightshaders PC switched the LEDs, or by `mapping/scan.py` on the PC, with the phone connected as a webcam.
2. First a picture with every LED off, then one for every 8 LEDs lit in white. The bright spot in the difference between the two is where those 8 LEDs are in the picture.
3. `mapping/build_layout.py` turned the spots into metres. The scale comes from two things in the room whose distance is known. The LEDs sit 1/96 m apart along a tube, so where 8 of them look shorter in the picture, the tube runs up or down. That gives the depth below the ceiling.
4. The result is `mapping/layout.json`, with a position for each LED.

A scan is accurate to a few centimetres in x and y, and less in z. A scan takes about an hour with the lights dark, so small errors are corrected as described in [Correct small errors in 3D](#docs/mapping/correct-small-errors-in-3d).

## Map a new space

Open the project and go to Setup. Until every strip is mapped, **Set up a space** shows the steps, with what is done ticked:

1. **Room size**: width, depth and height in metres. The floor plan draws the walls from it.
2. **Devices**: the controllers, see [Projects and setup](#docs/projects/make-a-project).
3. **Map every strip**: for each strip, **Locate** to find it, then **Draw it**.
4. **Groups**, optional: see [Groups](#docs/projects/groups).
5. **Try an effect** in the simulated preview at the top of Setup.
6. **Run it on the lights**.

The checklist can be folded away. It shows again when a strip is added.

### Find a strip with Locate

**Locate** lights one strip on the lights for 20 seconds: a steady lime at 40 %, while every other LED shows 15 % of the effect. LED 0 is the end the data comes in at. Locate is in Devices, in the strip list in Mapping, in the details of the selected strip and in the checklist. It works for the project that is on the lights, so run the project on the lights first. A virtual strip shows it in the 3D views. While a strip is lit its button reads **Stop locating**: pressing it ends the 20 seconds early.

### Draw it

**Draw it** opens Mapping with the strip selected. Choose a tool and click on the floor plan:

| Tool | Key | Use |
|---|---|---|
| Line | L | A straight tube: click where LED 0 sits, then where it ends |
| Path | P | A tube with bends: click every bend, double-click or Enter at the end |
| Ring | R | A circle or an arc |
| Vertical | U | A tube that hangs straight down. For a DMX fixture with one light the tool is called **Place**: one click |

Start where LED 0 is. If Locate shows LED 0 at the other end, press **Reverse**. Heights are set in the details on the right. Press **Save mapping** when all strips are drawn.

### Place a DMX fixture

A fixture with one light (a par, a moving head) is a point. Select it and choose **Place** (key U, where Vertical is for strips), then click where it is mounted. **Position** on the right has x, y and z. A fixture with several cells (an LED bar) is drawn as a strip instead.

**Mounting** says how it hangs and which way it faces, in degrees:

| Field | What it turns |
|---|---|
| Turn | Around the vertical, clockwise on the floor plan. The keys [ and ] change it by 1° (Shift: 5°) |
| Tip | 0° hanging, 90° with the beam level towards its front, 180° standing on the floor. **Hanging** and **Standing** set 0° and 180° |
| Spin | Around the fixture's own axis |

The front is the side the beam tips towards when tilt is below 0° (the Patch shows the degrees). With all three angles at 0° the fixture hangs with its front towards the bottom of the floor plan; **Standing** turns it over, with its front towards the top. On a hanging fixture more degrees of pan turn the head counter-clockwise on the floor plan.

z is the height below the ceiling, also for a fixture that stands on the floor: in a room 4 m high its z is 4.

**Use this mounting for all … with this profile** copies the three angles to the others with the same profile. When some of them hang and some stand, a second button copies them only to those that are mounted the same way.

**Where it points** gives the spot where the middle of the beam lands and how far that is from the lens. The floor plan draws a line from the fixture to it: a filled dot on the floor, a ring on the ceiling. Pan and tilt are the values held in the Patch, or the profile’s home values; **Change in the Patch** opens the fixture there. The room's height decides where the floor is.

To match the drawing to the real fixture, with the project on the lights:

1. Press **Locate** to light the fixture (again after 20 seconds). In the Patch, hold pan in the middle and tilt at about three quarters. (With both in the middle the beam goes straight down whatever Turn is.)
2. Change **Turn** in Mapping until the beam goes the same way in the 3D view as in the room.
3. Move pan by about 90° (the Patch shows the degrees beside the value). If the real beam goes the other way round, swap the two ends of pan in the profile, under **Movement and beam**. A built-in profile can't be changed: **Copy** it and choose the copy for the fixture.
4. Copy the mounting to the other fixtures that hang the same way.

The 3D views draw the fixture with its beam and the light it throws on the floor or the ceiling. **View settings > Haze** sets how much of the beam shows in the air, **Drifting haze** how uneven that haze is, and **Light in the room** how much of the lights' colour the room and the fixtures take. A fixture with CO2, cryo or jet in its name draws a CO2 jet while the **CO2 (drawing only)** button in the view is held. The drawing opens no valve. A real jet patched as a dimmer is another matter: effects, cues and faders on it do open it, so patch it as fog, or keep it out of the groups that effects use. Measuring the delays keeps such a fixture dark. Gobos, prisms, shadows and a colour wheel's own colours aren't drawn, and walls don't stop a beam.

Three more settings show what the rig does to a room full of people. They only change the picture, also in films:

- **People** puts a few or a crowd on the floor in front of the rig. They are dark until the light hits them, and move gently to the beat. They stand still if your system is set to reduce motion. The DJ in the Demo room is always there.
- **UV glow** paints shapes on the floor and walls that light up when the rig is blue.
- **Real head speed** draws a moving head on its way to a new place, as fast as it can turn. It needs **Pan speed** and **Tilt speed** in the fixture's [profile](#docs/outputs); heads without them are drawn as if they were there at once.

## Correct small errors in 3D

A tube that is a few centimetres or degrees wrong can be moved in the **3D view**, next to the floor plan.

1. Select the tube: in the strip list, on the floor plan, or by clicking it in the 3D view. The 3D view outlines it with a dashed line and shows three arrows: x, y and z.
2. Drag an arrow to move the tube along that axis, in steps of 1 cm. Hold Shift for 10 cm, Alt for no steps.
3. Or use the keys, with the 3D view focused. While moving is possible, a line at the top of the 3D view lists them. On the floor plan the arrow keys and [ ] do the same for a scanned tube; for a drawn tube they pick and move its points.

| Key | Moves the selected tube |
|---|---|
| Arrow keys | 1 cm in x or y (Shift: 10 cm). In the 3D view, along the axis nearest the arrow's direction on screen |
| PageUp, PageDown | 1 cm up or down, in the 3D view (Shift: 10 cm) |
| [ and ] | Turns it 1° around its centre, ] clockwise on the plan (Shift: 5°) |
| Ctrl+Z, Ctrl+Y | Undo, redo. One drag is one step; presses of the same key less than a second apart are one step. Undo selects the strip it changed |

**Moved from the scan** in the details shows how far a scanned tube has been moved and turned, and takes typed values. **Back to the scan** removes the correction. A drawn tube moves its shape.

### A locked mapping

In an installation with the project **Our office**, that project's mapping is locked. **Unlock to adjust** in Mapping allows small corrections of its scanned tubes:

- A tube moves at most 1 m and turns at most 45° from where the scan put it. The scanned positions themselves are kept, and the correction is saved next to them.
- Tubes can't be drawn or removed, and the room size can't be changed.
- The first save after unlocking keeps a copy of the file as it was, `mapping/layout.before-<date>.json` (the newest five copies are kept), and the lights follow at once if the project is on them.
- **Lock** locks it again with one click. Reloading the page locks it too.

To try bigger changes, duplicate the project and change the copy. In another project, a scanned tube moved more than 1 m or 45° takes the new positions as its scan.
