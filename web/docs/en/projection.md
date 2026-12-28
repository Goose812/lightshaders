Projection maps video, images, cameras and test patterns onto walls and objects and sends them to projectors. Lightshaders doesn't make projection content: it plays files and live inputs, warps them onto surfaces, and switches between scenes from Live, the Timeline or a button. The setup is in [Setup](#setup/projection) › **Projection** and belongs to the open project. A project without a projection setup sends nothing to a projector.

Each projector gets a projector window: a browser page that decodes the video on its own computer and draws it with WebGL2. The server stores the setup and the media files and says what plays where and when. It never sends projector frames, so the LED lights run as before.

| | What it is | At most |
|---|---|---|
| Feed | A video or image, a camera, a test pattern or a plain colour | 64 |
| Projector | One projector window, showing a region of the canvas | 8 |
| Canvas | The shared picture the surfaces are placed on, in pixels | 1 |
| Mapping | A set of surfaces, one layout of the room | 16 |
| Surface | A part of the canvas that shows one feed, warped to fit the wall or object | 32 per mapping |
| Scene | A mapping with a feed chosen for each of its surfaces, and a fade time | 64 |

The workspace has two modes, chosen in the bar at the top: **Surfaces** places the surfaces on the canvas, **Projectors** places the projectors' regions on the canvas and corrects each projector. The views show the selected item's input on the left and the canvas or the projector's output on the right. Edits reach open projector windows while you drag and are saved after one second without a change; the bar says **All changes saved**. **Undo** and **Redo** (Ctrl+Z and Ctrl+Y) step through the edits.

## Start with the feeds

The **Feeds** list at the bottom holds what can be shown. Add a feed with one of its buttons:

- **Video or image:** a file from the media library, the same library the Video and Image nodes use. **Upload** adds a new file; one upload serves both the LEDs and the projectors. **Loop** starts a video again at its end.
- **Camera:** a camera or capture card, found by its device label. The label is matched on the computer that runs the projector window, so one feed can use a different camera on each computer. Empty picks the first camera.
- **Pattern:** a test pattern drawn by the projector window.
- **Colour:** one plain colour.

A new feed is named after its file, pattern or colour, and the name follows when that changes, until you rename it. Each card shows the resolution, length and codec, or the reason the feed can't play.

To give a surface a feed, select the surface and click the feed, or drag the feed onto the surface in the Canvas view. This is the surface's setup feed: what it shows when no scene has chosen another one.

### Video files

The projector window decodes video with the browser: H.264 plays everywhere, HEVC, VP9 and AV1 where that browser and its graphics card support them. Projector windows are muted.

Uploads keep the original file next to the small frames the LEDs use, so a file can be any length up to 4 GB; the 180-second limit applies to the LED frames only. Items uploaded before projection was added show **LEDs only: upload it again for projectors**: they have no original, so a projector can't show them.

An imported project brings its setup but not its files. A feed whose file isn't on this server shows the file's name and **not in this server's media library**; the pencil on that feed opens its settings with **Upload** and the file's name, which uploads the file and links the feed to it.

### Cameras need https or localhost

Browsers only open cameras on a secure page: `localhost`, or an https address. A projector window opened over plain http from another computer can't open a camera; it shows the surface's test grid with **Cameras need https or localhost** and reports it in the Projectors list. Video files, images, patterns and colours work over http too.

The projector window asks once for permission to use the camera. Answer it on that computer. If access was refused, the surface shows **Camera access is blocked in this browser**: allow the camera for the server's address in the browser's site settings and reload the window.

The editor doesn't open cameras. It shows the crop on a placeholder; the crop applies to the camera's picture in the projector windows.

### TouchDesigner, NDI and Spout

Lightshaders doesn't read NDI or Spout itself for projection. A camera bridge turns them into a camera, which a camera feed then picks by its label:

- **NDI Webcam** (NDI Tools) shows an NDI source, for example TouchDesigner's NDI Out TOP, as a webcam.
- **SpoutCam** shows a Spout sender, for example TouchDesigner's Syphon Spout Out TOP, as a webcam on the same computer.

Give the bridge's device name, for example **NDI Webcam Video 1** or **SpoutCam**, as the camera's label.

> **Note:** A camera that is unplugged, a codec the browser can't play and a media item that was deleted all show the test grid with a line of text in the window, never a black or frozen picture.

## Projectors and the canvas

Switch to **Projectors**. The canvas is one picture, for example 3456 × 1080 for two 1920 × 1080 projectors side by side with a 20 % overlap, and each projector shows a region of it.

1. Set the canvas's **Width (px)** and **Height (px)** in the inspector.
2. Press **Add a projector** and set its **Resolution** to the projector's, for example 1920 × 1080.
3. Drag the projector's region on the canvas, or type it under **Region on the canvas**. A region with another aspect ratio than the projector stretches the picture, and the Projectors list marks it. **Fit the regions to the projectors** keeps each region's height and sets its width; projectors in a row overlap by the **Overlap (%)** under Split, as Split lays them out, and the canvas width follows them.
4. Press **Open projector window**, move the window to the projector and put it in full screen (see the next section).

**Split the canvas across projectors** does steps 1 to 3 for a row of projectors: give the number of **Projectors** and the **Overlap (%)** and press **Split**. The canvas is as high as the first projector (H). For projectors of equal resolution W × H it is N × W − (N − 1) × overlap × W wide. Two 1920 × 1080 projectors at 20 % give 2 × 1920 − 0.2 × 1920 = 3456, so 3456 × 1080. The regions are placed side by side, each H high and as wide as its own projector's aspect ratio gives, each overlapping the one before by the overlap × its width. With projectors of equal resolution every region is exactly the size of its projector; a 1280 × 800 projector next to a 1920 × 1080 one gets a 1728 × 1080 region. Missing projectors are added at the first one's resolution, and the edge blend over each overlap is set automatically. **Undo** takes it back.

**Output warp** corrects one projector after everything else: its keystone, or a curved screen. Output masks hide part of one projector, for example light that falls on a door frame.

### The projector window

The projector window shows only the picture: black where no surface is, and no cursor after 2 seconds. A key or a click shows a small bar with the projector's name, the window's state, **Full screen** and **Choose a display**.

- **Choose a display** lists the computer's displays by name and opens full screen on the one you pick. It uses the browser's Window Management API, which Chrome and Edge have. The choice is remembered per projector in that browser.
- **Without that API** (Firefox, Safari): drag the window to the projector and press F.
- **Several windows** can show the same projector, for example a preview on a second screen.

The Projectors list shows each projector's open windows with their size, display, frame rate and clock offset. It says when a window's size differs from the projector's resolution, and when a window is hidden: minimised or behind another tab, where the browser slows it down. A window that stops reporting is removed after 6 seconds, and a banner says which projector's window closed, is hidden or lost its connection.

A window loads the setup and what plays by itself: after a reload, or when it was closed and opened again, it shows black and then the current picture within 2 seconds.

### Another PC

Any computer that reaches the Lightshaders server can run a projector window: the Lightshaders PC with a projector on its second output, or a PC next to the projector. Open the window's address on that computer; **Copy kiosk command** puts it in the command below. Projector windows only read, so they also work from computers that can't edit the setup. Cameras on another PC need https (see above).

### The kiosk command

**Copy kiosk command** on a projector copies a command that opens that projector's window in Edge's kiosk mode, full screen without a bar:

`start "" msedge --kiosk "<address of the window>" --edge-kiosk-type=fullscreen --user-data-dir="%LOCALAPPDATA%\Lightshaders\kiosk-<projector id>" --autoplay-policy=no-user-gesture-required --window-position=<left>,<top>`

- `--user-data-dir` gives each projector its own Edge profile folder. Edge sends a second start with the same profile to the window already open, so two projectors on one PC need two folders.
- `--autoplay-policy=no-user-gesture-required` turns off Edge's autoplay rules for that profile. The windows play videos muted, which Edge already allows without a click; the flag is a safeguard so that no autoplay rule can hold a video back on an unattended projector.
- `--window-position` is the top left corner of the projector's display. A projector window reports the position of the display it is on, and the command uses the last reported position; for example `1920,0` for a display to the right of a 1920-pixel main display. Before any window has reported one, the command uses `0,0` (the main display) and says so: open the window on the projector's display once, or edit the numbers.

Where to run it:

- **Command Prompt (cmd):** paste the command as it is. `start ""` finds Edge, which isn't on the PATH, and cmd fills in `%LOCALAPPDATA%`. PowerShell does neither, so use cmd.
- **Win+R or a shortcut:** use the command without `start ""`: `msedge --kiosk …`. The Run box (Win+R) and a shortcut's **Target** also find Edge and fill in `%LOCALAPPDATA%`.
- **After a reboot:** a shortcut with that target in the Windows Startup folder (Win+R, `shell:startup`) brings the projector back full screen; one shortcut per projector.

## Surfaces

Switch to **Surfaces**. A mapping's surfaces are listed on the left; **Add a surface** adds one. The Canvas view shows all of them with their feeds; the Input view shows the selected surface's feed with its crop.

- **Quad:** four corners. The picture is mapped onto the four-sided shape with a perspective transform, so straight lines in the feed stay straight. Use it for flat walls, screens and boxes.
- **Grid:** up to 16 × 16 cells of points, with smooth curves between them. Use it for curved surfaces. A grid made from a quad starts as the same picture; back to a quad keeps the four corners.
- **Crop:** the four-sided part of the feed that the surface shows, set in the Input view.
- **Masks:** up to 8 polygons of up to 64 points each that hide part of a surface, for a door, a window or an object in front of the wall. **Show only inside** keeps only what is inside the polygon. Double-click a mask's edge to add a point.
- **Opacity** and **Visible** per surface. A surface lower in the list is drawn over those above it.

Drag a handle, or drag inside the selection to move all of it. A handle snaps to the corners and edges of other surfaces nearby, so two surfaces can share an edge without a gap; Alt drags without snapping. With a view focused, [ and ] step through the handles, the arrow keys move the focused one by 1 pixel and Shift+arrow by 10, and its position can be typed under **Handle** in the inspector.

## Edge blending

Two projectors that overlap light the overlap twice. Edge blending fades each one out across the overlap, so the overlap is as bright as the rest.

1. Line the projectors up so they overlap by 10 to 25 % of their width, and set the same overlap on the canvas with **Split**.
2. With **Automatic from the overlaps** on, each projector fades out over the parts of its region that another region covers. The Output view marks each blend with a dashed line.
3. To set a side by hand, type its width under **Left (px)**, **Right (px)**, **Top (px)** or **Bottom (px)**, or drag the blend's handle in the Output view. 0 keeps that side automatic. With the automatic blend off, the widths are used as they are.
4. Show the **Blend check** test pattern and adjust **Gamma** until the overlap is as bright as the rest. The blend is calculated in linear light; 2.2 suits most projectors.

Black is never fully black on a projector, so the overlap of two projectors stays a little lighter in a dark picture.

## Mappings and scenes

A mapping is one layout of surfaces: the tabs at the top of the workspace switch between them, and **Add a mapping**, **Duplicate the mapping** and **Delete the mapping** manage them. Two mappings can cover the same wall in different ways, for example one wide surface and three separate panels.

A scene stores a mapping and a feed for each of its surfaces:

1. Give each surface the feed it should show.
2. Press **Save as scene** under **Scenes**. The scene takes the selected mapping and the surfaces' current feeds.
3. The pencil on a scene sets its name, its **Fade (s)** and, per surface, the setup feed, another feed or **Black**.

Pressing a scene shows it in the projector windows, crossfading from what showed before over the scene's fade time; a scene of another mapping crossfades between the two mappings. **Black** fades every surface to black and **Setup** goes back to the active mapping with its setup feeds, both over the time in the fade field. **Show this mapping** in the bar shows the mapping being edited, with its setup feeds.

After a restart of Lightshaders, the projector windows show the active mapping with its setup feeds.

### Test patterns

Choose a pattern in the bar and press **Test pattern** to show it on every projector instead of the content, for lining up. A banner says which pattern is on; **Back to content** takes it off. **Test pattern on this projector only** in a projector's inspector shows it on one projector.

| Pattern | Shows |
|---|---|
| Grid | A grid across the canvas with each surface's warp points, to check focus and alignment |
| Colour bars | Colour bars |
| Blend check | Where projectors overlap, to set the edge blend |
| Numbers | The name of each projector and surface |
| Sync | A frame counter from the server's clock, to compare two windows |

Patterns are drawn on the canvas, so a grid runs on across two blended projectors.

## Live, the Timeline and controls

A scene can be recalled from three places besides the workspace. With the project's [Calm](#docs/calm/with-calm-off) on, every change fades over at least 0.5 seconds, also a fade of 0.

While a show plays its projection track, the show controls the projection: the scene buttons, Black and Setup then say **The show controls the projection now. Stop it to change what shows.** When the show stops, the projection goes back to what showed before.

### The Projection panel in Live

[Live](#live) shows a **Projection** panel for a project with a projection setup: the scenes as buttons, with **Showing** on the current one, **Black**, **Setup** and the field **Black / Setup fade (s)**. Scenes fade over their own time; Black and Setup use the field.

### The projection track on the Timeline

A show can have one projection track. Add it with **Projection track** in the [Timeline](#timeline); it needs a saved scene. Its clips are scenes, with the same start, length and fades as effect clips.

- A clip's video time is the show time minus the clip's start, plus its **In point (s)**. Starting the show in the middle, scrubbing, GO, holds and [timecode](#docs/timeline/follow-timecode) move the video with the show.
- Overlapping clips crossfade. Clips that touch crossfade too: the fade ends where the next clip starts, with no black between them.
- A gap between clips is black. A hold at a clip's start shows that clip.
- Videos of the next clips are loaded and paused at their start before they are due, so a cue starts them without a black frame.

**Preview** also drives the project's projector windows, while the LEDs stay in the 3D preview. A show with video can be built and tried this way without taking the lights. When the preview stops, the projection goes back to what showed before.

### Buttons: the projection actions

In [Inputs](#inputs), a button can have one of four projection actions:

| Action | Does |
|---|---|
| Recalls a projection scene | Shows the scene with its fade |
| Steps to the next projection scene | Shows the scene after the one showing, and the first after the last |
| Fades the projection to black | Every surface to black, with a fade |
| Shows a feed on a surface | Switches one surface, or all of them, to a feed or Black, with a fade |

The button can be a MIDI note, an OSC address, a DMX channel, an on-screen pad or a hand gesture. A pad lights while its scene or feed is showing. Like every action, they only work while the project is on the lights; Night doesn't hold them back.

## Sync

Every projector window plays against the server's clock, so two windows on one edge show the same frame.

- A window measures its offset to the server with five round trips to `/api/time` and keeps the one with the shortest round trip, and measures again regularly. The Projectors list shows the offset as **clock**.
- Each scene's video has a start time in server time; a window computes the video's position from it.
- A video that drifts is corrected by changing its playback speed slightly. Above 150 ms it seeks.
- The aim is 20 ms or less between two windows, one frame at 50 frames per second.

To check two windows, show the **Sync** pattern on both and compare the frame counters, for example with a phone camera.

## On a phone

Lining up surfaces needs a bigger screen. On a phone the workspace shows the scenes, Black and Setup first, then the feeds and the lists, without the views and their handles.
