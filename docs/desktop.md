# The desktop app

`app/` is a Windows program (Rust, Tauri 2) around the same site and the same server as always: a window, an icon by the clock, and a server that is started when
none runs. Phones and other computers use the site as before.

## What it does

- **Start:** it asks `http://127.0.0.1:8080/api/health`. If Lightshaders answers, that one is shown and never touched. If nobody answers, and no other `lights.pyw` runs for
  the port, it starts `lights.pyw`, which starts `server.py` and keeps it going. Meanwhile the window shows a page of its own. After 60 s without
  an answer, or if what was started ends at once, it says so, with the end of `server.log`, **Try again** (from the beginning) and **Open the logs**.
- **When the server goes away** and nothing brings it back, the window goes to that page too, with **Start it**, and returns to where it was afterwards. If
  something in it isn't saved it stays; opened from the icon it then asks whether to start Lightshaders.
- **The window** is the site at `http://127.0.0.1:8080`, in Microsoft's WebView2 (part of Windows 11). Not `localhost`: over IPv6 that can be another program. The cross
  puts it away; the icon brings it back as it was. If the browser's own process ends, the windows are made again.
- **The icon's menu:** what is on the lights, brightness, off, night, windows of their own (Live, Timeline, Patch, Programmer), Start with Windows (off until you
  choose it), the folder with the rooms (not when something else runs the lights: they are elsewhere then) and Quit. Quit asks first if the app started the server, because the lights then stop.
- **Windows of their own:** a page's button at the foot of the sidebar, and one in a universe's monitor. Each remembers its place and size, and is moved back if its screen
  is gone. Other sites open in the ordinary browser.
- **Files:** `Lightshaders.exe <file>` opens a `.roomlights` or `.ledshader` in the page's import: at once, and never on the lights. The installer registers the file types.

## What it never does

- **Leave a server behind.** `lights.pyw` and everything it starts are in a Windows job object that ends with the app, also when the app crashes or is ended in Task Manager.
- **Start one by itself that was stopped,** by `stop-lights.cmd` for example, or by whoever ran it. As soon as it has seen somebody else's server or launcher, also one
  that hangs or falls over, only **Start it** in the window makes it start its own.
- **Open windows by the dozen:** a page gets four in five seconds.
- **Give a page anything to call.** There are no commands, and no page is allowed any of Tauri's own (`capabilities` is empty). The page knows it is in the app by
  `window.LightshadersApp`, a text with the version. Pages reach only what the same page reaches in a browser. The app's own page has two links the app sees being
  followed, and only while that page is the one showing.
- **Follow a link out of the site.** `http` and `https` go to the browser; everything else (`file:`, `ms-settings:` …) goes nowhere. (Such a link in a frame inside
  a page is not seen by the app: WebView2 then asks the user itself, as Edge does.)

## Where things are

| | |
|---|---|
| The program | `<the app's folder>\program`, or in a checkout the folder above `app\` |
| Python | `<the app's folder>\python\pythonw.exe`, or `.venv\Scripts\pythonw.exe` in the program's folder |
| The rooms, effects and logs | As without the app: `docs/install.md`, part 3 |
| The app's own | `%LOCALAPPDATA%\app.lightshaders.desktop`: `window.json` (places, language, theme) and the browser's data |
| Start with Windows | `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, value `Lightshaders`: the app with `--background`, which shows only the icon |

On a PC where something else ran the lights last time (a scheduled task, for example), it waits two minutes for that before it starts its own; **Start it** is there meanwhile.
Pressing it doesn't change who comes first next time, and neither does one that is late once: only after three starts in a row without it is it forgotten.

## Build and test

Needs Rust (rustup, the `msvc` toolchain) and Visual Studio's C++ build tools.

```
cd app
cargo build --release                      # app\target\release\Lightshaders.exe
cargo test --features hooks                # its parts
cargo build --features hooks               # the version the next one drives
cd ..
python -s tests\test_desktop.py            # the real app with a stand-in server; its windows are seen on the screen
```

`target\release\Lightshaders.exe` started from here is the real thing: it uses `.venv` in the checkout (`py -3.14 -m venv .venv`, then
`.venv\Scripts\python.exe -m pip install --require-hashes --only-binary :all: -r requirements.txt`) and starts the real server, which sends to
the lights of the project that is on. To try it without them, start `tools/sandbox.py --port 8099` and then the app with `LIGHTSHADERS_PORT=8099`. With a port other than 8080 the
app starts nothing itself, unless `ROOMLIGHTS_SCRIPT` names what to start (as the tests do), because `server.py` always listens on 8080.

The feature `hooks` is for the tests only and never in a release: the menu answers `--menu <id>`, and what would be asked, told or opened in the browser is written to a
file. A second copy for another port: `LIGHTSHADERS_PORT=8099`, with `LIGHTSHADERS_APP_DATA` naming a folder for its own files. `LIGHTSHADERS_PROGRAM` and
`LIGHTSHADERS_PYTHON` name another program folder and Python.

| File | |
|---|---|
| `src/watch.rs` | Finds or starts the server. `decide()` is the whole rule, tested on its own |
| `src/windows.rs`, `route.rs`, `place.rs` | The windows, which addresses go where, where a window was |
| `src/tray.rs` | The icon and its menu, over the ordinary API (`GET /api/brief`) |
| `src/files.rs` | Double-clicked files |
| `src/setup.rs` | Ends what runs from an installed folder, for the installer |
| `src/win.rs` | What only Windows has: the job, the marker that a launcher runs, messages, start at logon |
| `src/text.rs` | Every text, English and Swedish |
| `pages/` | The app's own page |

After changing a crate: `python tools/third_party.py --app` writes `app/THIRD-PARTY.txt`, the licences that go with the program.

## The installer

`python tools\build_installer.py` makes `installer\out\Lightshaders-<version>-setup.exe` from the last commit, in four to six minutes. The version is the one in
`app\Cargo.toml`: raise it before making one for others. It needs Python 3.14 with pip and Pillow, and what building the app needs; NSIS, Python and Microsoft's
installer for WebView2 are downloaded to `installer\build`.

- **What goes in:** `Lightshaders.exe`, the program (`PROGRAM` in the script, with the office's passages cut out of the guides and `installer\ours.py` in the place of
  `ours.py`), python.org's embeddable Python, and the packages of `requirements.txt` with their checksums.
- **Nothing of ours:** the files are taken from git, and the finished setup.exe is unpacked and looked through. `--check <file or folder>` does only that.
- **The Python is closed** (`python314._pth`, `installer\sitecustomize.py`): with `-s`, which everything starts it with, it sees neither another Python on the PC nor `PYTHON...` variables. Without that it took the
  other one's files, named in the registry, and crashed.
- **Installing** unpacks beside the old version, stops it (`Lightshaders.exe --setup-stop <folder>` ends only what runs from that folder), moves the parts in, and moves them
  all back if one can't be. `/S` asks nothing and starts it again only if it ran.
- **`/UNPACK=<folder>`** only unpacks. The tests use it.

