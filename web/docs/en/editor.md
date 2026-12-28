The node studio is where effects are built from nodes. This page is a reference for the canvas, the preview, the settings and saving. If it is your first time, start with [Your first effect](#docs/first-effect).

## The parts

- **The bar at the top:** the name, **Start from…** (an empty graph or eight examples), and **Save to library**. The switches are in the same bar, or under **Options** when the window is narrower.
- **Start from…** replaces the graph of the effect you have open. It doesn't begin a new effect. For that, press **New in the node studio** in the [Library](#library).
- **The canvas:** the nodes and their links. Signals go from left to right, into **Output**.
- **The preview:** the room with the effect as it is now, about 12 frames a second. It follows Calm and has a simulated beat of 110 BPM for the sound nodes. It never changes the lights.
- **The details panel:** the settings of the selected node, or of the whole graph when nothing is selected.

| Switch | What it does |
|---|---|
| 3D preview | Shows or hides the preview. Drag its edges or its corner to resize it; the arrow in it folds it into a bar |
| Show on the lights | Shows the draft on the lights and follows every change. Off from the start. The draft stays on the lights when you turn it off or leave; play something else to replace it |
| Calm-safe | Marks the effect as calm, so that Music sync can use it with Calm on. Off from the start |
| Music sync can pick it | Puts the effect in the music pool when it is saved. Off from the start, also for a copy. Effects made with nodes have no genres, so Music sync [picks them for every song](#docs/library/the-music-pool), taking turns with the others |

## Nodes and links

- **Add a node:** right-click an empty place or press Tab, and type a part of its name.
- **Add one that is already wired:** drag from a pin to an empty place. The menu only shows nodes that fit.
- **Link two nodes:** drag from one pin to the other.
- **Remove a link:** Alt-click it or its pin.

The colour of a pin is its type: green for a number (float), teal for two numbers (vec2), yellow for three (vec3) and pink for a colour. A number can go into any of them and is then used for every part. A vec2 and a vec3 can't be mixed.

## Keys and mouse

| Key | Does |
|---|---|
| Right-click or Tab | Add a node |
| Right-drag or middle-drag, wheel | Pan, zoom |
| Home | Show the whole graph |
| F | Show the selected nodes, or the whole graph if none is selected |
| Ctrl+Z, Ctrl+Y | Undo, redo |
| Ctrl+D | Duplicate |
| Delete, Ctrl+Delete | Delete, delete and keep the links through the node |
| Ctrl+S | Save |
| Alt-click, Ctrl-drag a pin | Remove its links, move its links to another pin |
| Double-click a link | Add a Reroute point |
| C | Comment around the selected nodes |
| Q, Shift+W/A/S/D | Straighten the links, align the nodes |
| \[ and \] | Previous and next node |

Hold a key and click the canvas to place a node:

| Key | Node | Key | Node |
|---|---|---|---|
| `1` | Constant | `O` | One Minus |
| `3` | Vector | `E` | Power |
| `V` | Colour | `I` | If |
| `S` | Parameter | `N` | Normalize |
| `A` | Add | `P` | Panner |
| `D` | Divide | `U` | TexCoord |
| `M` | Multiply | `R` | Reroute |
| `L` | Lerp | | |

## Where in the room

Click an empty place to see the graph's settings.

- **Space: World.** Coordinates are metres from the origin, which is the centre of the room at the ceiling unless you choose **Custom**. x and y go along the floor plan and z down. A pattern then moves across the room as one picture.
- **Space: UV.** Coordinates follow each tube: u goes from 0 at its start to 1 at its end. Every tube shows the same pattern along its length.
- **Which LEDs.** All, or one [group](#docs/projects/groups). The rest stay dark.

![A room with five tubes from above, with the x and y axes in metres, the first LED of each tube and the centre of the room](img/room-en.svg)

## Try it with people

**+ Person** puts a simulated person in the preview. Drag them, or press **Walk** to let them walk around. **Clear** removes them. There can be four at once. They disappear when you leave the studio, or after 15 minutes.

> **Note:** The preview and the lights share the same people. If an effect that reacts to people is playing on the lights, it reacts to your simulated ones too.

## Video and live video

The **Video / Image** node lays a picture or a film over the floor plan, and each LED takes the colour at the place where it hangs. A tube therefore only shows a thin line of the picture. Slow, soft footage with large areas of colour works best; text and faces can't be recognised.

- It takes mp4, mov, webm, mkv, avi, gif, jpg, png, webp, avif and bmp, at most 500 MB. The first 3 minutes are used.
- The file is converted to at most 128 pixels and 20 frames a second. The original isn't kept.
- The **NDI** node does the same with live video from the network. It can take about 5 seconds to connect, and at most 4 sources can be used at once.

Both only work from the same network as Lightshaders.

## Saving and drafts

**Save to library** adds the effect. After that the button says **Save changes**. An effect made from an example needs a name of its own.

The browser keeps a draft of what you haven't saved, for each project and effect. It is only in that browser. **Export** downloads the graph as a `.ledshader` file and **Import…** opens one. They are under **Options** when the window is narrower.

## Limits

A graph has at most 96 nodes and 192 links. Each node has a cost, and the nodes that lead to Output can cost 100 units together, about 15 ms of the 25 ms each frame has. The message "Graph is fine" at the top turns into a problem text, and the node at fault turns red, when something is wrong.

If an effect is still too slow when it plays, Lightshaders stops it and shows a dim light instead, with the message that it is too slow for the lights.
