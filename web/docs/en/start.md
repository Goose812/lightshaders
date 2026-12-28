Lightshaders controls the lights in a room: LED strips and tubes, stage lights and projectors. This page says what it consists of and gives five things to try. Everything on the site works without an account.

## What it consists of

The LEDs are driven by small controllers on the network. One program, on a PC on the same network, calculates the colour of every LED 40 times a second and sends it to the controllers. The program knows where each LED hangs, in metres, so an effect can move across the room instead of only along the strips.

The rooms are kept as projects: their devices, where the LEDs hang and their effects. The **Demo room** is made up, so everything can be tried without lights: [Try the Demo room](#docs/projects/try-the-demo-room) plays a whole evening in it.

## Five things to try

1. **Change the brightness.** The **Brightness** slider is at the bottom of the menu on the left, or above the tabs on a phone. It applies to everything.
2. **Play one effect.** Open the [Library](#library) and press **Play** on any effect. It stays on until someone picks something else.
3. **Let it follow the music.** With **Music sync** in [Live](#live), each song gets an effect by its genre and colours from its album cover, or your own with **My own colours**. Without Music sync, choose a microphone in [Inputs › Music](#inputs/music) and play an effect with sound in it, like Bass Tide in the Demo room.
4. **Make your own room.** **New project…** in the project menu at the top of the menu on the left makes one, and [Setup](#setup) has a checklist of what comes next.
5. **Ask Claude for an effect.** Connect your Claude and describe how the lights should look: [Ask your Claude for an effect](#docs/claude).

> **Note:** Everyone shares the same lights. What you play is what the whole room sees, and the line under the preview in Live shows the last change.

## The tabs

| Tab | What it is for |
|---|---|
| [Live](#docs/live) | See what is on, and Music sync where there is one |
| [Library](#docs/library) | All effects |
| [Editor](#docs/editor) | Make effects, with nodes, code or a few sliders |
| [Timeline](#docs/timeline) | Shows with clips and cues |
| [Setup](#docs/projects) | Projects, devices, where the LEDs hang, groups |
| [Inputs](#docs/inputs) | Faders, buttons, MIDI and the people sensor |
| [Outputs](#docs/outputs) | Art-Net, OSC, MIDI, power switches and power budget |

On a phone the last tabs are under **More**.

## What needs the same network

Over the internet you can change the mode, effects, brightness, Calm and colours, and save or delete effects. Settings, devices, projects, shows, inputs, outputs, uploads, imports and the Claude connection only work from the same network as Lightshaders. Elsewhere the site says so.

## Open it as an app

Lightshaders is a server on a PC (`server.py`). The server computes every frame and sends it to the controllers by itself. The site is its user interface, served by the same server, so any browser on the same network can show it. An app window is that site without the browser's address bar and tabs, with its own name and taskbar icon. It is only a view: closing it doesn't stop or change the lights, and any number of windows, tabs and phones can be open at the same time. On the PC that runs the lights there is also a program with its own icon, see [The Lightshaders program](#docs/start/the-lightshaders-program).

### The Lightshaders program

`Lightshaders.exe` is a window for the site and an icon by the clock. If the server isn't running, it starts it.

- **Click the icon** to open the window. It may be under the arrow **^** beside the clock.
- **Closing the window** changes nothing on the lights. The icon stays, and the window opens again where you were.
- **Right-click the icon** for brightness, off, night, windows of their own and **Start with Windows**. **Show the folder with my rooms** opens the folder with your rooms, effects and videos, for a backup (quit Lightshaders before you copy it).
- **Quit and stop the lights** in that menu stops the server too, if the program started it. If something else runs the lights, **Quit** only takes the icon away.
- **A new version** is installed over the old one, and the lights stop meanwhile. **Settings** > **About** in the site says which version it is.
- **Remove it** in Windows' Settings > Apps. It asks whether to delete your rooms too.

### Windows of their own

The button with an arrow at the bottom of the sidebar opens the page you are on in a window of its own, without the sidebar: Timeline on one screen and the Patch on another. A universe's monitor has the same button. It works in a browser too, but only the program remembers where each window was.

### In Edge or Chrome, without the program

On the PC that runs Lightshaders, open `http://localhost:8080` in Edge or Chrome and press the install icon at the right end of the address bar. Lightshaders then has a Start menu entry and a taskbar icon, opens in its window, and opens project and effect files (below). It doesn't start or stop the server.

### On other PCs

Other computers get the site from the network over plain http, which browsers don't count as a secure origin, so the install icon doesn't appear. The browser menus still make the same window:

- Edge: **Settings and more** (…) > **Apps** > **Install this site as an app**. In some versions **Apps** is under **More tools**.
- Chrome: **⋮** > **Cast, save, and share** > **Install page as app…**. Since Chrome 128, **Create shortcut…** in the same menu makes a desktop link that opens a tab, not a window.

In a Swedish browser the menus have the translated names.

### Opening files

In the Lightshaders program, drag a `.roomlights` (project) or `.ledshader` (effect) file into the window, or double-click it in Windows. It is imported at once, and never put on the lights by itself.

Without the program: installed from `http://localhost:8080` in Edge or Chrome, Lightshaders registers `.roomlights` (projects) and `.ledshader` (effects) with Windows. Double-click such a file, or use **Open with** > **Lightshaders**: the window opens (or comes to the front) and imports it. The browser asks once whether Lightshaders may open that kind of file.

- A project becomes a new project and opens in [Setup](#docs/projects). It is not put on the lights.
- An effect is added to the [library](#docs/library) of the project on the lights. Nothing plays.

Registering file types needs an app installed from a secure origin, so on colleagues' PCs it isn't available. Everywhere, in a window or a tab, a file dragged onto the site is imported the same way, and so is one picked with **Import a project file…** in the project menu or **Import an effect…** in the Library.
