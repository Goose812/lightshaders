# Lightshaders

Lighting control for LED tubes and strips, DMX fixtures, moving heads and projectors. Every pixel has a place in the room, effects are computed from those places 40 times a second, and the result
goes out over DDP (WLED), Art-Net, sACN or USB DMX. With a 3D view of the room, a node editor for effects, shows on a timeline and cue lists. In English and Swedish.

![A small club in Lightshaders' 3D view: cyan and blue beams from moving heads, red light on brick walls, and a crowd](https://raw.githubusercontent.com/Goose812/lightshaders/gh-pages/img/app-club.jpg)

**[Homepage](https://gooseisloo.se/lightshaders/)** · **[Download for Windows](https://github.com/Goose812/lightshaders/releases/latest)** · **[Report a problem](https://github.com/Goose812/lightshaders/issues)**

This is a hobby project and a beta: free, and without any promise that it works for you. Try a show on your own lights well before an audience sees it.

## Install it

For 64-bit Windows 10 or 11.

1. Download the file that ends in `-setup.exe` from [the latest release](https://github.com/Goose812/lightshaders/releases/latest) and open it.
2. Windows says **Windows protected your PC**, because the file isn't signed. Press **More info**, then **Run anyway**.
3. Press **Install**. It takes about a minute and needs no administrator.

It starts with the Demo room, a small club with LED tubes, moving heads and smoke machines that are all made up, so no lights are needed to try it. More in [docs/install.md](docs/install.md).

## Read more

| | |
|---|---|
| [docs/node-graph.md](docs/node-graph.md) | Making effects, with nodes or with code (HLSL) |
| [docs/outputs.md](docs/outputs.md) | WLED, Art-Net, sACN, USB DMX, fixtures and projectors |
| [docs/inputs.md](docs/inputs.md) | MIDI, OSC, sound, sensors, NDI |
| [docs/programmer.md](docs/programmer.md) | Moving heads, palettes, looks and cue lists |
| [docs/timeline.md](docs/timeline.md), [docs/recordings.md](docs/recordings.md) | Shows, and recordings of them |
| [API.md](API.md) | REST, WebSocket and MCP: for your own programs, and for Claude |

## Run it from the source

Needs Windows and Python 3.14.

```
python -m venv .venv
.venv\Scripts\python -m pip install --require-hashes --only-binary :all: -r requirements.txt
.venv\Scripts\python -s tools\sandbox.py --new
```

The last line starts a sandbox on `http://127.0.0.1:8099`, which sends nothing to any light. `.venv\Scripts\python -s server.py` is the real thing: it listens on port 8080 on your network, and keeps
rooms in `%LOCALAPPDATA%\Lightshaders`, the same folder as an installed Lightshaders. Don't run both at once.

- **Tests:** `.venv\Scripts\python -s tests\test_controls.py`, `node tests\playback.js`, and so on for the files in `tests` (`test_docs.py` also needs `httpx`). Many more are about the author's own room and aren't here,
  also when the docs mention them.
- **The desktop app and the installer:** [docs/desktop.md](docs/desktop.md). `python tools\build_installer.py` makes the installer from the last commit, with a Python that has pip and Pillow.

The code here is a copy of the one it is developed in, one commit for each release. Issues are welcome. For anything bigger than a small fix, please open an issue before you write it.

## Licence

Copyright © 2026 Goose812

Lightshaders is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version. It is distributed in the hope that it will be useful, but **without any warranty**; without even the implied warranty of merchantability or
fitness for a particular purpose. See [LICENSE](LICENSE).

What it includes from others keeps its own licence: [THIRD-PARTY.md](THIRD-PARTY.md), [THIRD-PARTY-TEXTS.txt](THIRD-PARTY-TEXTS.txt) and [app/THIRD-PARTY.txt](app/THIRD-PARTY.txt).
