# Installing Lightshaders on a PC

For 64-bit Windows 10 or 11. Nothing else has to be installed first.

## 1. Install it

1. Open `Lightshaders-<version>-setup.exe`.
2. Windows says **Windows protected your PC**, because the file isn't signed. Press **More info**, then **Run anyway** (in Swedish **Mer information** and **Kör ändå**). (Your browser may also ask whether to keep the file.) Only do
   this with a file you got from somebody you trust.
3. Press **Install**. It takes about a minute, and needs no administrator. Without internet everything works except on a PC that lacks Microsoft Edge WebView2, which is
   then downloaded from Microsoft. Windows 11 has it.
4. Leave **Start Lightshaders** ticked and press **Finish**. The first start takes a little longer than the next ones.

The menu at the top left says **Demo room**, whose lamps are made up. Make a room of your own with that menu; its checklist says what comes next.

- **The network question:** the first time, Windows may ask whether **Python** may use the network. That is Lightshaders: Python is what it runs on. Press **Allow**. On a laptop that you take to
  other places, that also lets in others on a café's Wi-Fi, if that was the kind of network you were on when you pressed it. (An
  account that isn't an administrator may need one's password for this, and only for this.) Then phones and other computers open `http://<the computer's name>.local:8080`.
  **Settings** (the gear) shows that address, with a button that copies it.
- **If it opens on this PC but not on a phone,** Windows' firewall is usually in the way, because the network counts as public or somebody pressed Cancel at that question.
  Do both of these:
  1. In Windows' **Settings** > **Network & internet**, open the network you are on (**Ethernet**, or **Wi-Fi** and its properties) and choose **Private network**. Only do this
     with a network of your own, not in a café.
  2. Open **Allow an app through Windows Firewall** from the Start menu, press **Change settings**, and tick **Private** for every line called **python.exe** or **Python**.
     This may need an administrator's password, and it also lets in other programs that run on the same Python.
- **Closing the window** leaves the lights as they are. The icon by the clock opens it again, and has brightness, off, night, **Start with Windows** and **Quit**.
- **Double-click** a `.roomlights` or `.ledshader` file, and it opens in Lightshaders.
- **To be sure of the file:** whoever gave it to you can tell you its SHA-256. In PowerShell, `Get-FileHash <file>` shows yours, and they should be the same.

## 2. A new version, and removing it

- **A new version** comes from the same place as the first one, and is installed over it. **Settings** > **About** says which one you have. The installer stops Lightshaders, and the lights with it, for as long as that takes: not in the middle of a show. Rooms,
  effects and settings are kept. Lightshaders never updates itself.
- **Remove it** in Windows' Settings > Apps. You are asked whether to delete your rooms too; if you say no, they are there when you install it again.
- **Without questions:** `Lightshaders-<version>-setup.exe /S` installs, and starts Lightshaders again only if it ran. `uninstall.exe /S` in the program's folder removes it and keeps
  the rooms.

## 3. The folder for your data

Rooms, effects, videos, settings and logs are in `%LOCALAPPDATA%\Lightshaders`, made at the first start. Right-click the icon by the clock and choose **Show the folder with my
rooms**. Nothing is written in the program's folder.

**To back up everything:** quit Lightshaders with a right-click on the icon, and copy the whole folder. **To put it back,** quit Lightshaders again, and replace the folder with the
copy. One room at a time is easier: the project menu exports a room to a file, and imports it. Its recordings
aren't in that file: save them one by one in Timeline > Recordings > More.

**To have it somewhere else,** for example on another drive:

1. Open the folder as above. Then quit Lightshaders with a right-click on the icon.
2. Go up one level, and copy the folder `Lightshaders` to its new place, for example `D:\Lightshaders`. Look in the copy: `projects` must be directly in it.
3. Press the Windows key, type `cmd` and open **Command Prompt**. Type this, with your folder, and press Enter:

   ```
   setx ROOMLIGHTS_DATA "D:\Lightshaders"
   ```
4. Start Lightshaders from the Start menu. If your rooms are there, the old folder can be deleted.

- **Only the Demo room is there?** Then the name is another folder's, and a new, empty installation was begun in that one. Your rooms are still in the old folder. Quit, and do
  step 3 again with the right name.
- **To go back to the usual folder,** quit, and copy the folder back to where it was (`%LOCALAPPDATA%\Lightshaders`), in place of the old one if it is still there.
  Type `reg delete HKCU\Environment /v ROOMLIGHTS_DATA /f` in Command
  Prompt, sign out of Windows and in again, and start Lightshaders.
- Choose a folder that isn't synced, since files are written in it while the lights run. If others have accounts on the PC, choose one that only you can open: the Assistant's
  setup key is in it.
- Such a folder is never deleted by the uninstaller. Give its whole name, with the drive. One inside the installed program's folders isn't used, since an update replaces that.

| In the folder | What it is |
|---|---|
| `lightshaders.json` | Says that this is an installation of its own. Written once |
| `projects/` | The rooms, one folder each, and which one is on the lights |
| `state.json`, `presets.json` | What is playing, the brightness, saved presets |
| `media/`, `ledshaders/` | Videos and pictures, and a copy of effects as files |
| `sound.json`, `midi.json` | The chosen microphone and MIDI devices of this PC |
| `assistant-key.json`, `assistant.json`, `assistant/` | The Assistant's setup key, its log and its terminal's folder. Don't share the key |
| `logs/` | The server's output, and why it was started again |
| `cache/` | Python's compiled files. Needs no backup |

## What a new installation doesn't have

- **Music sync** follows a music service in the office that made Lightshaders, so it isn't shown. Choose a microphone
  under **Inputs** > **Music**, and effects made with sound nodes, like the Demo room's Bass Tide, follow it. Nothing listens until you do.
- **The office's lamps, addresses and light cube.** There is no project "office" (`GET /api/projects/office` answers 404).
- **Night** is off in new rooms. It is under **Settings**, and so is the place that the weather, daylight and northern lights effects follow (Stockholm until
  you change it).

It asks three services on the internet for what those effects show, with that place's coordinates and nothing else: open-meteo.com (weather), NOAA (northern
lights) and elprisetjustnu.se (electricity prices, Sweden only).

## Trying it without lights

`python -s tools/sandbox.py --new --dir <empty folder>` runs a new installation that sends nothing. Open `http://127.0.0.1:8099`.

## For those who change the program

- `requirements.in` lists what the program imports. `python tools/third_party.py --lock` makes `requirements.txt` and `THIRD-PARTY.md` from it (it needs
  `uv` and the internet). `--keep` uses the versions that are installed instead of the newest.
- `paths.py` decides where data goes. Anything that is written goes under `paths.DATA`.
- Some tests also need `httpx`, which isn't in the list because the program doesn't use it.

