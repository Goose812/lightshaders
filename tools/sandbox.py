"""A sandbox Lightshaders for building and reviewing: the real site and engine on a copy of the data, sending
nothing to any light.   python -s tools/sandbox.py [--port 8099] [--dir <folder>] [--new]

- Copies the office's files (devices.json, mapping/layout.json, mapping/sensors.json, fx.json, state.json,
  presets.json) and projects/ (the Demo room, ...) into a fresh folder (default: a new temp folder; --dir
  reuses a folder, made if missing) and makes it the data folder (ROOMLIGHTS_DATA, paths.py). The real files are only read.
- --new, and always where there is no office to copy (the public code): nothing is copied. It is a new installation instead, as somebody else gets it: no office, the Demo room, two
  made-up microphones.
  Effects saved through MCP write their .ledshader files to that folder's ledshaders/.
- The engine renders as usual, but everything it sends (DDP, Art-Net, sACN, OSC, calls to power switches, MIDI) goes
  to a recorder (outputs.Recorder): nothing leaves the computer, so the real ceiling can't be disturbed, whatever
  is pressed. GET /api/outputs/sent shows what would have been sent; power switches answer as real ones do. Every
  WLED device counts as online. No device scanning, no light cube, no microphone.
- MIDI is the fake backend (ROOMLIGHTS_FAKE_MIDI=1): two virtual devices, "Fake Faders" and "Fake Pads",
  plugged, unplugged and played through POST /api/midi/fake. No real MIDI device is ever opened.
- USB DMX is the fake backend too (ROOMLIGHTS_FAKE_USBDMX=1, and the recorder's own): an FTDI cable FT5FAKE1 (Open
  DMX) and an Enttec Pro on COM9, plugged, unplugged and taken through POST /api/usbdmx/fake. What they are given
  shows in GET /api/outputs/sent. No real USB device is ever opened, and ftd2xx.dll is never loaded.
- Network inputs (OSC, Art-Net, sACN in: netin.py) listen on 127.0.0.1 only (ROOMLIGHTS_NETIN_BIND), and only once
  a project in the copy turns one on: try them by sending packets to 127.0.0.1 from this computer.
- Hands (hands.py): POST /api/hands/fake (ROOMLIGHTS_FAKE_HANDS=1) takes a project's camera and feeds the hub the same
  message a browser sends over /ws/hands, so the Hand node and hand controls can be tried without a webcam.
- Listens on 127.0.0.1 only (default port 8099). Stop it with Ctrl+C (or stop the preview).

Everything in the site works against the copy: switching projects, "Run on the lights" (only the copy's
engine switches), adding devices, saving effects. Delete the folder when done (it says where it is)."""

import argparse
import contextlib
import os
import shutil
import sys
import tempfile
import threading
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT))

COPY = ["devices.json", "mapping/layout.json", "mapping/sensors.json", "mapping/controls.json", "mapping/outputs.json",
        "mapping/inputs.json", "mapping/hands.json", "mapping/projection.json", "mapping/universes.json",
        "mapping/fixtures.json", "fx.json", "state.json", "presets.json"]
os.environ["ROOMLIGHTS_FAKE_MIDI"] = "1"              # (before the engine is imported) never a real MIDI device
os.environ["ROOMLIGHTS_FAKE_USBDMX"] = "1"            # ... nor a real USB DMX interface (the recorder's is fake too)
os.environ["ROOMLIGHTS_NETIN_BIND"] = "127.0.0.1"     # network inputs: only packets from this computer
os.environ["ROOMLIGHTS_FAKE_HANDS"] = "1"             # POST /api/hands/fake: hands without a camera (hands.py)


def prepare(folder):
    folder = Path(folder)
    (folder / "mapping").mkdir(parents=True, exist_ok=True)
    for rel in COPY:
        src, dst = ROOT / rel, folder / rel
        if src.exists() and not dst.exists():
            shutil.copy2(src, dst)
    if (ROOT / "projects").is_dir() and not (folder / "projects").exists():
        shutil.copytree(ROOT / "projects", folder / "projects")
    return folder


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8099)
    ap.add_argument("--dir", default=None)
    ap.add_argument("--new", action="store_true")
    args = ap.parse_args()
    args.new = args.new or not (ROOT / "mapping").exists()      # (the public code has no office to copy)
    folder = Path(args.dir or tempfile.mkdtemp(prefix="roomlights-sandbox-")).resolve()
    if not args.new:
        prepare(folder)
    os.environ["ROOMLIGHTS_DATA"] = str(folder)           # (before anything of the server is imported)

    import paths
    assert paths.DATA == folder and folder != ROOT, "the sandbox needs a folder of its own"
    office = paths.prepare(folder)
    import engine as E
    import sound
    import outputs
    import projects
    recorder = outputs.Recorder()

    class SandboxEngine(E.Engine):
        make_sender = staticmethod(lambda: recorder)
        sound_backend = sound.FakeBackend()

        def _open_project(self, pid):
            self.sock.close() if self.sock is not recorder else None
            self.sock = recorder                           # never a frame to a real light
            super()._open_project(pid)
            self._all_online()

        def _all_online(self):
            with self.registry.lock:
                self.registry.online = {d["mac"]: not d.get("virtual") and not projects.is_network(d)
                                        for d in self.registry.adopted}     # (Art-Net, sACN, USB DMX, fixtures: outputs.py)

        def _devices_changed(self, layout_changed):
            self._all_online()                             # (a device added in Setup)
            super()._devices_changed(layout_changed)

        def scan_devices(self, by=None):
            self._bump("scanned for light controllers", by, save=False)     # (no scanning or probing here either)

        def _start_registry(self, reg=None):
            pass                                           # no scanning or probing of real devices

        def start(self):
            self._started = True
            threading.Thread(target=self.run, daemon=True, name="render").start()
            threading.Thread(target=self._status_ticker, daemon=True, name="status").start()
            self.controls.start()                          # the (fake) MIDI hot-plug watcher

    import ledscan

    class NoSocket:
        def sendto(self, *a, **k):
            return 0

    _lights_init = ledscan.Lights.__init__

    def lights_init(self, *a, **k):                       # the LED scan page lights LEDs itself: not here
        _lights_init(self, *a, **k)
        self.sock = NoSocket()
    ledscan.Lights.__init__ = lights_init

    import server
    server.PORT = args.port                               # (the assistant's terminal talks to this server, not the real one)

    @contextlib.asynccontextmanager
    async def lifespan(app):
        server.engine = SandboxEngine("none-sandbox", server.ours.DEVICES if office else (), office)
        server.engine.desk = server.desk
        server.assist.warm()
        server.engine.start()
        E.log(f"SANDBOX on http://127.0.0.1:{args.port}  data: {folder}  (nothing is sent to any light)")
        yield
        server.engine.shutdown()

    server.app.router.lifespan_context = lifespan
    import uvicorn
    import netloop
    uvicorn.run(server.app, host="127.0.0.1", port=args.port, log_level="warning", loop=netloop.LOOP, ws_max_size=64 * 1024)


if __name__ == "__main__":
    main()
