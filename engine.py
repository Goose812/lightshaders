"""The light engine: owns the strips, the mic, the modes and the shared state.

One render thread runs the active mode at ~40 fps and streams DDP frames to the
controllers. Everything the control site can change goes through the Engine
methods (thread-safe), is saved to state.json, and bumps `version` so the web
server knows to tell every open browser.
"""

import collections
import copy
import json
import os
import re
import socket
import struct
import sys
import threading
import time
from pathlib import Path

import numpy as np

from audio import CUBE_FPS, Analyzer, CubeEars, open_mic
from cube import CUBE_MAC, Cube
from discovery import Registry
from modes_base import Context, Mode, SceneMode, rgb_to_hex
from modes_core import BUILTIN_PRESETS, CORE_MODES, DEFAULT_MANUAL, fx_colors, speed_to_bpm
import controls
import delays
import fixture_view
import graph
import hands
import layers
import limits
import playback
import programmer
import recording
import locate
import media
import ndi
import outputs
import projection
import paths
import projects
import scenes
import songinfo
import sound
import strobe
import tap
import timeline
from fx import FXStore, DataColours, rev as fx_rev
from people import People, SensorPose
from scenes import SCENE_INFO, to_leds

try:
    from modes_fun import MODES as FUN_MODES
except Exception as _e:             # the fun modes are optional; a broken file must not stop the lights
    print(f"! fun modes not loaded: {_e!r}")
    FUN_MODES = []

HERE = paths.DATA                    # everything that is written (paths.py: beside the program, unless ROOMLIGHTS_DATA is set)
STATE_FILE = HERE / "state.json"
PRESETS_FILE = HERE / "presets.json"
HISTORY_FILE = HERE / "history.jsonl"
DEVICES_FILE = HERE / "devices.json"
FX_FILE = HERE / "fx.json"
LAYOUT_FILE = HERE / "mapping" / "layout.json"
FPS = 40
MODE_CROSSFADE = 0.5
PROJECTION_REV0 = int(time.time() * 1000)   # projection_rev of a project not saved since the start (engine.projection_rev_of)
PROJECTION_SET_MAX = 64 * 1024     # chars: a PATCH set (or the sets of several revs) /ws sends with projection_doc
PROJECTION_SETS = 64               # PATCH sets kept per project, for sockets that skipped revs
PREVIEW_PIXELS = 120
LIVE_SAMPLES = 8192                                # the live feed's samples in all: past it, fewer per strip (512 bars)
OUTPUTS_LIVE_AGAIN = 3.0                           # s: the outputs' live status, when unchanged, is sent again this often
DEFAULT_SETTINGS = {"location": {"name": "Stockholm", "lat": 59.33, "lon": 18.07}, "price_area": "SE3",
                    "night": {"on": True, "start": "22:00", "end": "08:00"}}    # dark overnight (local time)
NIGHT_FADE = 6.0                                  # seconds (time constant): ~20 s to dark / back
HHMM = re.compile(r"^([01]?\d|2[0-3]):([0-5]\d)$")


def log(msg):
    print(f"{time.strftime('%H:%M:%S')}  {msg}", flush=True)


def _load(path, default):
    try:
        return projects.mended(json.loads(path.read_text(encoding="utf-8")))
    except (OSError, ValueError, RecursionError):
        return default


# Music sync's "My own colours" until someone picks others: red, green and warm white
MUSIC_COLORS = {"on": False, "colors": ["#ff1a1a", "#14c828", "#ffdca8"]}


def clean_colors(colors):
    """1-5 "#rrggbb" colours a lamp can show. ValueError for anything else: black can't be shown, and the
    palette would turn it white."""
    if not isinstance(colors, (list, tuple)) or not 1 <= len(colors) <= 5 \
            or not all(isinstance(c, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", c) for c in colors):
        raise ValueError("colors must be 1 to 5 colours like \"#ff1a1a\".")
    if any(max(int(c[i:i + 2], 16) for i in (1, 3, 5)) < 24 for c in colors):
        raise ValueError("Black can't be shown by a light: pick another colour.")
    return [c.lower() for c in colors]


def _without_rates(x):
    """The outputs' live status without its packets a second ("pps", at any depth): what a change is told by."""
    if isinstance(x, dict):
        return {k: _without_rates(v) for k, v in x.items() if k != "pps"}
    if isinstance(x, list):
        return [_without_rates(v) for v in x]
    return x


class Engine:
    music_colors = MUSIC_COLORS                       # {"on", "colors"}; replaced as a whole, never edited in place
    make_sender = staticmethod(outputs.Sender)        # (the sandbox and the tests: a recorder)
    first_mode, sound, sound_backend = "music", None, None

    def __init__(self, mic_name, seed_devices=(), office=True):
        """office False: an installation without the office (paths.py): no cube, no song service, and no microphone until one is
        chosen (mic_name is not used)."""
        self.lock = threading.RLock()
        self.version = 0
        self._running = True
        self._show_init()
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.seq = 0
        self.identify = {}                            # mac -> flash until (epoch)
        # the project on the lights (projects.py): the office unless another one was put on. The office's
        # paths are DEVICES_FILE, FX_FILE and LAYOUT_FILE, the same files as always.
        self.store = projects.Store(HERE, office)
        songinfo.ON = office
        if not office:
            self.first_mode = "manual"                 # (Music sync would wait for a song for ever)
        self.store.pace = timeline.between_frames      # (a big projection section is encoded for its file right after a frame)
        self.seed_devices = seed_devices
        saved = _load(STATE_FILE, {})
        kinds = {"settings": dict, "manual": dict, "last_change": dict, "mode": str, "brightness": (int, float)}
        saved = {k: v for k, v in saved.items() if isinstance(v, kinds.get(k, object)) and v == v} if isinstance(saved, dict) else {}
        self.office_settings = {**DEFAULT_SETTINGS, **saved.get("settings", {})}
        # what the office was showing while another project ran, so "Put the office back" brings it back
        self.office_show = saved.get("office_show") if isinstance(saved.get("office_show"), dict) else None
        self.office_calm = projects.lenient_calm(saved.get("calm"))   # the office's Calm (an old true/false: no times)
        # controls (controls.py): MIDI and on-screen faders and buttons. No MIDI device is opened, or even
        # listed, until one is turned on in Inputs (midi.json) or Inputs asks.
        self.controls = controls.Bus(HERE, engine=self, log=log)
        first = None
        try:
            first, wanted = self.store.active(), self.store.wanted()
            if wanted not in (None, first):
                log(f"! the project on the lights, {wanted}, is gone: running {first}")
            elif wanted is None and (self.store.dir / "active.json").exists():
                log(f"! projects/active.json can't be read: running {first}")
            self._open_first(first)
        except Exception as e:                        # a broken project must never keep the office dark
            self._fall_back_to_office(e, first)
        self.data_colors = DataColours(lambda: self.modes, log)
        self.cube = Cube(self, log)                   # follows the room's colours with its own WLED look

        if not office:
            self.analyzer, self.stream = Analyzer(), None
            self.sound = sound.Sound(HERE, self.analyzer, log, self.sound_backend)
            self.sound.start()
        elif mic_name == "cube":                      # the light cube's mic, right under the ceiling strips
            self.analyzer = Analyzer(fps=CUBE_FPS)
            self.stream = CubeEars(self.analyzer, lambda: self.cube.ip, log)
            self.stream.start()
        else:
            self.analyzer = Analyzer()
        graph.MIC = lambda: self.analyzer.f            # sound nodes set to listen = mic read it
        graph.LOG = log                                # a graph that stops on one tube says so
        timeline.LOG = log                             # a show clip that fails says so, once
        self.people = People()                         # who is under the lights (simulated, or the Kinect)
        self.people.pose = SensorPose(self.store.paths(self.project)["sensors"])   # the project on the lights' sensor
        graph.PEOPLE = self.people.snapshot
        self.media = media.Library(HERE / "media", log)   # the Video / Image node's files
        graph.MEDIA = self.media.clip
        self.ndi = ndi.Receiver(log)                      # the NDI node's live video (starts when it's used)
        graph.NDI = self.ndi.picture
        try:
            if office and mic_name != "cube":
                self.stream = open_mic(self.analyzer, mic_name)
                self.stream.start()
        except (SystemExit, Exception) as e:
            self.stream = None
            log(f"! no microphone ({e}) - music sync will only see silence")

        self.brightness = int(saved.get("brightness", 80))
        self._calm_refresh(quiet=True)                # the Calm of the project on the lights ("Calm" below)
        try:
            mc = saved.get("music_colors") or MUSIC_COLORS
            self.music_colors = {"on": mc.get("on") is True, "colors": clean_colors(mc.get("colors"))}
        except (ValueError, AttributeError):
            self.music_colors = MUSIC_COLORS
        self.night_level = 0.0 if self.night_active() else 1.0
        self.night_until = 0.0                        # "light up for an hour" overrides the night until then
        self._was_night = self.night_active()     # music sync without strobes and flashes (default on)
        self.custom_presets = _load(PRESETS_FILE, [])
        self.last_change = saved.get("last_change")
        self.layer_lists = layers.lenient(saved.get("layers"))   # Live's layers per project (layers.py)
        self.plays, self.pages = playback.lenient_plays(saved.get("playback"), saved.get("looks")), playback.lenient_pages(saved.get("pages"))
        self.prev_mode, self.prev_at = None, 0.0
        manual, mode_id = {**DEFAULT_MANUAL, **saved.get("manual", {})}, saved.get("mode") or self.first_mode
        manual, mode_id = self._office_show_or(manual, mode_id)
        if mode_id in ("show", "recording"):          # (they come back from their own entries below)
            mode_id = self.first_mode
        if mode_id == "music" and not songinfo.ON:
            mode_id = self.first_mode
        try:
            self._build(manual, mode_id)
        except Exception as e:
            if self.project == projects.OFFICE:
                raise
            if self.store.office:
                self._fall_back_to_office(e, self.project)
                self._build(*self._office_show_or(manual, mode_id))
            else:
                self._build_somehow(e)
        self.registry.on_change = self._devices_changed
        self._layers_follow()
        try:
            self._resume_show(saved.get("show"))
        except Exception as e:                        # a show that can't come back must never stop the lights
            log(f"! the show couldn't be resumed ({e!r}): running {self.mode_id}")
        try:
            self._resume_recording(saved.get("recording"))
        except Exception as e:
            log(f"! the recording couldn't be resumed ({e!r}): running {self.mode_id}")
        if saved.get("show") is not None and not self.show_on() or saved.get("recording") is not None and self.tape is None:
            try:
                self._bump(save=True)                 # the stale show entry leaves state.json
            except Exception as e:
                log(f"! could not save the state ({e!r})")

    def _remember_active(self, pid):
        """projects/active.json, best effort: a file held open for a moment (Windows) must never stop a
        switch half-way (the registry unstarted, the office dark)."""
        try:
            if self.store.active() != pid:
                self.store.set_active(pid)
        except Exception as e:
            log(f"! could not write projects/active.json ({e!r}); it is written at the next switch")

    def _office_show_or(self, manual, mode_id):
        """While the office runs, what it showed before another project went on (if that was saved)."""
        if self.project == projects.OFFICE and self.office_show:
            manual = {**DEFAULT_MANUAL, **(self.office_show.get("manual") or {})}
            mode_id = self.office_show.get("mode") or "music"
            self.office_show = None
        return manual, mode_id

    def _fall_back_to_office(self, error, failed=None):
        if not self.store.office:
            return self._fall_back_to_demo(error, failed)
        log(f"! could not open the project on the lights ({error!r}): running the office")
        self._open_project(projects.OFFICE)
        try:
            self.store.set_active(projects.OFFICE)    # only projects/active.json: the next start is the office too
        except Exception as e:
            log(f"! could not clear projects/active.json: {e!r}")

    def _fall_back_to_demo(self, error, failed):
        """An installation without an office: the Demo room (its lights are made up, so nothing unexpected lights up), or a fresh
        one. Never another room, whose lights nobody asked for."""
        log(f"! could not open the project on the lights ({error!r}): running the Demo room")
        try:
            if failed == paths.FIRST or not self.store.exists(paths.FIRST):
                raise projects.ProjectError("The Demo room is broken or gone.")
            self._open_project(paths.FIRST)
        except Exception as e:
            log(f"! making a new Demo room ({e!r})")
            new = self.store.new_demo()
            try:
                self._open_project(new)
            except Exception:                         # (every start would leave another one behind)
                self.store.drop_new_demo(new)
                raise
        self._remember_active(self.project)

    def _build_somehow(self, error):
        """An installation without an office, whose project on the lights couldn't be built: first with the settings a new one
        has (state.json may be what is broken), then the Demo room. A Demo room made for this that can't be built either is
        taken away again: a watchdog's restarts must not fill the folder with them."""
        log(f"! could not build the look that was on ({error!r}): starting from the default one")
        plain = {**DEFAULT_MANUAL}, self.first_mode
        try:
            return self._build(*plain)
        except Exception as e:
            was, before = self.project, {p["id"] for p in self.store.list()}
            self._fall_back_to_demo(e, was)
        try:
            self._build(*plain)
        except Exception:
            if self.project not in before:
                self.store.drop_new_demo(self.project)
            self._remember_active(was)                # (what was chosen is tried first again when the fault is gone)
            raise

    def _build(self, manual, mode_id):
        """(Re)create the modes for the current strip layout. Called at start and
        whenever a controller is adopted/forgotten or its strips change."""
        self.layout = self.registry.layout()
        self.sizes = [n for _, _, _, strips in self.layout for n in strips]
        self._load_positions()
        self.ctx = Context(sizes=self.sizes, settings=self.settings, analyzer=self.analyzer, log=log,
                           extra={"history_file": str(HISTORY_FILE), "calm": lambda: self.calm,
                                  "fx": self.fx, "data_colors": self.data_colors.get,
                                  "album_colors": self._album_colors,
                                  "music_colors": lambda: self.music_colors["colors"] if self.music_colors["on"] else None})
        self.modes = {}
        for cls in CORE_MODES + FUN_MODES:
            try:
                self.modes[cls.id] = cls(self.ctx)
            except Exception as e:
                log(f"! mode {getattr(cls, 'id', cls)} failed to load: {e}")
        self.modes["show"] = self._make_show_mode()   # started only by play_show (the Timeline)
        self.modes["recording"] = RecordingMode(self)     # ... and only by play_recording
        self.modes["manual"].update(**manual)
        self.mode_id = mode_id if mode_id in self.modes else self.first_mode
        self.mode = self.modes[self.mode_id]
        self.prev_mode = None
        self.mode.start(time.time())
        self.live = {"strips": [""] * len(self.sizes), "level": 0.0, "bpm": None, "beat": 0.0}
        for m in self.modes.values():                 # data modes look up their data now, so switching
            if isinstance(m, SceneMode) and m is not self.mode:     # to them later is instant, not black
                threading.Thread(target=self._warm, args=(m,), daemon=True).start()
        log(f"Show: {len(self.layout)} controllers, {len(self.sizes)} strips, {sum(self.sizes)} LEDs")

    @staticmethod
    def _warm(mode):
        try:
            if mode._pending is None and mode.show is None:
                mode._pending = mode.fetch()
        except Exception as e:
            log(f"! could not pre-load {mode.name}: {e!r}")

    # ------------------------------------------------------------- night ----
    def night_active(self, now=None):
        """Inside the night window (e.g. 22:00-08:00, local time) and not lit up on purpose?"""
        n = self.settings.get("night") or {}
        if not n.get("on"):
            return False
        now = now or time.time()
        if now < getattr(self, "night_until", 0):
            return False
        t = time.localtime(now)
        cur = t.tm_hour * 60 + t.tm_min
        a, b = (int(x) * 60 + int(y) for x, y in (n["start"].split(":"), n["end"].split(":")))
        return (a <= cur < b) if a < b else (cur >= a or cur < b)

    def night_light(self, minutes, by=None):
        """Light up anyway for a while (0 = back to dark now)."""
        with self.lock:
            self.night_until = time.time() + max(0, min(240, float(minutes))) * 60 if minutes else 0.0
        self._bump(f"lit the lights up for {int(minutes)} minutes" if minutes else "let the night go dark again", by, save=False)

    HELD = 20.0                                       # s to wait at the start for a file that another program holds open

    def _open_first(self, pid):
        """The project on the lights at the start. A virus scanner or a backup that has one of its files open just then must not
        put another project in its place, for this start and all the next ones."""
        if pid != projects.OFFICE:
            end, said = time.monotonic() + self.HELD, False
            while (busy := self.store.held(pid)) and time.monotonic() < end:
                if not said:
                    log(f"! {', '.join(p.name for p in busy)} of {pid} can't be read right now (another program has it open?): waiting")
                said = True
                time.sleep(0.25)
        try:
            self._open_project(pid)
        except (OSError, projects.ProjectError):
            if pid == projects.OFFICE:
                raise
            time.sleep(1.0)                           # (held only while it was opened)
            self._open_project(pid)

    def _open_project(self, pid):
        """Point the engine at a project's files (devices, effects, layout, settings). The caller rebuilds
        the show (_build) and starts the new device registry (_start_registry)."""
        paths = self.store.paths(pid)
        office = pid == projects.OFFICE
        try:                                          # fixtures of phases 9-13 move to universes.json, before the registry
            self.store.migrate(pid)                   # reads the devices (never written for a project without them)
        except (OSError, projects.ProjectError) as e:
            log(f"! the fixtures of {pid} couldn't move to universes ({e!r}): they run as they are")
        own = None if office else self.store.check(pid, start=True)   # a hand-broken project raises here, before anything changes
        name = self.store.meta(pid)["name"]
        old = getattr(self, "registry", None)
        if old is not None:
            old.on_change = lambda layout_changed: None   # its thread stops at its next check
            old.retired = True                            # and it never saves its old list over the files again
        self.project = pid
        self.project_name = name
        self.tap = tap.Tap()                          # (a tapped tempo belongs to the project that was on the lights)
        self.layout_file = paths["layout"]
        self.groups_file = paths["groups"]
        self.settings_file = None if office else paths["settings"]
        self.registry = Registry(paths["devices"], self.seed_devices if office else (), log)
        self.registry.sync_names = office             # a project keeps the device names given in Setup
        late, was = self.__dict__.setdefault("_late_fx", {}), getattr(self, "fx", None)
        if getattr(was, "late", False):
            late[was.path] = was                      # (not on disk yet: _retry_fx goes on trying)
        # the effects library and the music pool; one that isn't on disk yet is newer than its file
        self.fx = late.get(Path(paths["fx"])) or FXStore(paths["fx"], log)
        if office:
            self.settings = self.office_settings
        else:
            self.settings = {**DEFAULT_SETTINGS, **own}   # checked by store.check (night times and so on)
        if getattr(self, "people", None) is not None:  # the sensor's pose follows the project (office: mapping/sensors.json)
            self.people.pose = SensorPose(paths["sensors"])
        self._load_controls()
        if old is not None:
            self.registry.on_change = self._devices_changed
        self._calm_refresh(quiet=True)                # its Calm, before the modes are built with it

    def _start_registry(self, reg=None):
        reg = reg or self.registry
        if self.project != projects.OFFICE and getattr(reg, "_unread", False):
            if not getattr(reg, "waiting", False):        # its list couldn't be read (another program holds the file)
                reg.waiting = True
                threading.Thread(target=self._await_devices, args=(reg,), daemon=True, name="devices-wait").start()
            return
        if self.project != projects.OFFICE and all(d.get("virtual") or projects.is_network(d) for d in reg.adopted):
            return                                    # no WLED device: nothing on the network to look for
        if getattr(reg, "started", False):
            return
        reg.started = True
        threading.Thread(target=reg.run, args=(lambda: not self._running or reg is not self.registry,),
                         daemon=True, name="devices").start()

    def _await_devices(self, reg):
        """The project on the lights has none of its devices, as their list can't be read: put them in as soon as it can."""
        while self._running and reg is self.registry:
            if reg._unread and reg._read() is None and os.path.lexists(reg.path):
                time.sleep(2)                             # (looked at outside the lock, which the pages' requests take too)
                continue
            with reg.lock:
                there = not reg._unread or reg._again()
                gone = not there and not reg._unread      # (the file was deleted: there is nothing to wait for)
            if there:
                log("The project's devices can be read again")
                reg.on_change(True)
            if there or gone:
                reg.waiting = False
                self._start_registry(reg)
                return

    def switch_project(self, pid, by=None):
        """Put another project on the lights (the office: back to normal). Its devices get the frames from
        now on; the office's tubes get none while another project runs (WLED shows its own look)."""
        if not self.store.exists(pid):
            raise KeyError(pid)
        self.store.check(pid)                         # a broken project is refused before anything changes
        with self.lock:
            if pid == self.project:
                self._remember_active(pid)            # (a write that failed before: try again)
                return
            before = self.project
            self.looks += 1
            self.tape_off = self.tape_wait = None
            if self.mode_id == "show":                # the show belongs to the project leaving the lights
                self._show_stopped(f"Put {self.store.meta(pid)['name']} on the lights", by)
            manual, mode_id = dict(self.modes["manual"].settings), self._mode_to_save()
            cur_manual, cur_mode = manual, mode_id
            if before == projects.OFFICE:             # remember what the office shows, to bring it back later
                self.office_show = {"manual": manual, "mode": mode_id}
            elif pid == projects.OFFICE and self.office_show:
                manual = {**DEFAULT_MANUAL, **(self.office_show.get("manual") or {})}
                mode_id = self.office_show.get("mode") or "music"
            self.mode.stop()
            try:
                self._open_project(pid)
                self._build(manual, mode_id)
            except Exception as e:                    # back to where it was; the lights never stay dark
                log(f"! could not put {pid} on the lights ({e!r}): back to {before}")
                try:
                    self._open_project(before)
                    self._build(cur_manual, cur_mode)
                except Exception as e2:               # the one it ran broke meanwhile too: the office
                    log(f"! could not go back to {before} ({e2!r}): running the office")
                    self._fall_back_to_office(e2, before)
                    self._build(*self._office_show_or(cur_manual, cur_mode))
                failed = e
            else:
                failed = None
            if failed and before == projects.OFFICE:
                self.office_show = None
            if not failed:
                self._remember_active(pid)            # only once it runs
                if pid == projects.OFFICE:
                    self.office_show = None
            self._layers_follow()                     # the layers of the project on the lights now
            self._drop_programmer()
            self.locate = None                        # (a locate belongs to the project that left,
            self._locate_last, self.locate_k = None, 0.0   # and so does its fade-out)
            name, reg = self.project_name, self.registry
        if self._running and getattr(self, "_started", False):
            self._start_registry(reg)
        if failed:
            raise projects.ProjectError("That project couldn't be put on the lights (one of its files is broken).")
        self.limits_changed()                         # (its moving heads stay dark until what is off limits is worked out)
        self._bump(f"put the project {name} on the lights", by)

    def _load_groups(self):
        """The project's groups as per-strip masks for node graphs (scenes.ROOM["groups"]); None without
        groups (the office has none until someone makes one), so graphs run exactly as before."""
        self.room_version = getattr(self, "room_version", 0) + 1     # (a show's clips rebuild for new masks)
        groups, bad = self._read_groups()
        if bad:
            log(f"! {self.groups_file.name} can't be used ({bad}): no groups")
        devs = [{"mac": mac, "strips": list(st)} for mac, _, _, st in self.layout]
        scenes.ROOM["groups"] = projects.group_masks(devs, groups)
        self.group_list = [{"id": g["id"], "name": g["name"], "color": g["color"]} for g in groups]   # (Live's layers)
        self._load_outputs((groups, bad))

    def groups_quietly(self, pid):
        """Groups that nothing on the lights uses were saved (assistant.py): graphs started from now on know them, and what
        plays goes on. A show or layers playing would build their clips again for a new room_version, so that waits until
        one of them changes (_room_due)."""
        with self.lock:
            if pid != self.project:
                return
            groups, _bad = self._read_groups()
            devs = [{"mac": mac, "strips": list(st)} for mac, _, _, st in self.layout]
            scenes.ROOM["groups"] = projects.group_masks(devs, groups)
            self.group_list = [{"id": g["id"], "name": g["name"], "color": g["color"]} for g in groups]
            self._room_owed = True
            if not self.show_on() and not self.layer_lists.get(pid):
                self._room_due()
        self._bump(save=False)

    def _room_due(self):
        """(under self.lock) The new masks of groups_quietly, now that a show or the layers change anyway."""
        if getattr(self, "_room_owed", False):
            self._room_owed = False
            self.room_version = getattr(self, "room_version", 0) + 1

    def _read_groups(self):
        """(the project's groups, why its file can't be used or None)"""
        raw = projects._read(self.groups_file, ...)
        try:
            if raw is ... and os.path.lexists(self.groups_file):
                raise projects.ProjectError("not JSON.")
            return projects.clean_groups(None if raw is ... else raw), None
        except projects.ProjectError as e:
            return [], str(e)

    # ---------------------------------------------------------- outputs ----
    # Art-Net, sACN, OSC, cue messages, power switches and budgets (outputs.py, docs/outputs.md). The office has
    # none until someone adds one: outputs.plan is then None, and the render loop sends DDP as it always did.
    def _outs(self):
        out = getattr(self, "outputs", None)
        if out is None:
            out = outputs.Outputs(self.make_sender(), log)
            bus = getattr(self, "controls", None)
            if bus is not None:
                out.midi = bus.midi
                bus.midi.out.sent_hook = out.sender.midi
            self.off_limits = limits.Keeper(out, lambda pid: self.desk.room(pid), self.store.areas, log, lambda: self.calm is not False)
            out.first_limit = self.off_limits.first
            self.outputs = out
        return out

    def _devices_state(self):
        rows = self.registry.devices()
        own = self._outs().stays() if any(projects.is_network(d) for d in self.registry.adopted) else ()
        return [{**d, "here": True} if d["mac"] in own else d for d in rows]

    def limits_changed(self):
        """The layout, the patch or the areas may have changed (and once a second): limits.Keeper. Without the engine's lock."""
        try:
            if self.desk is not None:
                self._outs()
                self.off_limits.tick(self.project)
        except Exception as e:
            if time.monotonic() - getattr(self, "_limits_err", -60) >= 60:
                self._limits_err = time.monotonic()
                log(f"! off limits: {e!r}")

    outputs_error = None                              # what is wrong with the outputs file of the project on the lights
    groups_error = None                               # ... and with its groups file, while a budget or switch needs it
    _outs_lock = threading.Lock()                     # outputs_changed, one at a time

    def _load_outputs(self, groups=None, files=None, built=None):
        """What the project on the lights sends, from its files (under self.lock). Never raises. groups: _read_groups();
        files: _outputs_files(); built: _build_outputs()'s Plan for them. A file that can't be read never ends a limit
        (Store._outputs_now, Outputs.disable)."""
        self._outs_gen = getattr(self, "_outs_gen", 0) + 1          # (a Plan built before this one is stale)
        try:
            groups, bad = groups or self._read_groups()
            now, ctl = files or self._outputs_files(self.project)
            if now["error"] != self.outputs_error:
                log(f"! outputs of {self.project}: {now['error']}" if now["error"] else f"The outputs of {self.project} are fine again")
            self.outputs_error, conf = now["error"], now["outputs"]
            with self.registry.lock:
                devs = [dict(d) for d in self.registry.adopted] if built is None else None
            self.groups_error = bad if outputs.group_uses(conf) else None
            self._outs().configure(self.project, self.layout, devs, groups, ctl, conf, now["capped"], bool(bad),
                                   now.get("universes") or (), plan=built, profiles=now.get("profiles"))
            bus = getattr(self, "controls", None)
            if bus is not None:
                bus.feedback = conf["midi"]["feedback"]
        except Exception as e:
            some = self._has_outputs()
            log(f"! the outputs of {self.project} can't be used ({e!r})" + ("" if some else ": only WLED gets its frames"))
            self._outs().disable(self.project, self.layout, some)

    def _has_outputs(self):
        try:
            return os.path.lexists(self.store.paths(self.project)["outputs"])
        except (OSError, projects.ProjectError):
            return False

    def _outputs_files(self, pid):
        on = pid == self.project
        if on:                                        # (what is read now is what _watch_profiles compares with: an own
            seen, was = self._patch_stamp(pid), projects.unread(self.store.paths(pid))              # save, one reload)
            self._profiles_seen = seen
        out = self.store.outputs_now(pid, use=on), self.store.controls(pid)
        if on and projects.unread(self.store.paths(pid)) != was:
            self._profiles_seen = (pid, "unread")     # (a file held open by another program: read again in a second)
        return out

    def _patch_stamp(self, pid):
        p = self.store.paths(pid)
        return pid, projects.Store._stamp(p["fixtures"]), projects.Store._stamp(p["universes"])

    def outputs_changed(self, pid, by=None):
        """A project's outputs were saved."""
        if not self._reload_outputs(pid):
            with self._outs_lock:
                files = self._outputs_files(pid)
                with self.lock:
                    if pid == self.project:
                        self._load_outputs(files=files)
                    else:
                        self._outs().saved_elsewhere(pid, files[0]["outputs"])
        if pid == self.project:
            self.limits_changed()
        self._bump("changed the outputs" if pid == self.project else None, by, save=False)

    def _reload_outputs(self, want=None):
        """_load_outputs for the project on the lights, with the files read and the Plan built before the engine's lock
        (a frame never waits for them, Outputs.prepare): under it only the swap, if nothing moved meanwhile (else
        _load_outputs as before). want: only if that project is on the lights (False if it isn't)."""
        with self._outs_lock:
            with self.lock:
                pid, layout, reg, gen = self.project, self.layout, self.registry, getattr(self, "_outs_gen", 0)
            if want is not None and want != pid:
                return False
            groups = files = plan = None
            try:
                groups, files = self._read_groups(), self._outputs_files(pid)
                with reg.lock:
                    devs = [dict(d) for d in reg.adopted]
                now, ctl = files
                plan = self._outs().prepare(pid, layout, devs, groups[0], ctl, now["outputs"], now["capped"],
                                            bool(groups[1]), now.get("universes") or (), now.get("profiles"))
            except Exception:
                plan = None                           # (_load_outputs logs it, under the lock)
            with self.lock:
                if pid == self.project and layout is self.layout and reg is self.registry and plan is not None \
                        and gen == getattr(self, "_outs_gen", 0):
                    self._load_outputs(groups, files, built=plan)
                elif reg is self.registry:
                    self._load_outputs()
        return True

    def _retry_outputs(self):
        """Once a second while the outputs file or the groups file is broken: has that changed?"""
        if self.groups_error is not None:
            with self.lock:
                if self._read_groups()[1] is None:
                    self._load_groups()
        if self.outputs_error is not None:
            pid = self.project
            with self._outs_lock:
                files = self._outputs_files(pid)
                with self.lock:
                    if pid == self.project and files[0]["error"] != self.outputs_error:
                        self._load_outputs(files=files)

    def _watch_profiles(self):
        """Once a second: the fixture profiles or universes of the project on the lights (fixtures.json, universes.json)
        changed outside a save of ours (by hand, another program), or couldn't be read when they were loaded: the
        outputs are reloaded, so a fixture whose profile is gone stops sending (no_profile) and one whose profile is
        back sends again. Their stamps only (time, size, inode): no read."""
        pid = self.project
        seen = self._patch_stamp(pid)
        was, self._profiles_seen = getattr(self, "_profiles_seen", None), seen
        if was is not None and was[0] == pid and was != seen:
            self._reload_outputs(pid)

    def outputs_status(self):
        with self.lock:
            layout, pid = self.layout, self.project
        with self.registry.lock:
            devs = [dict(d) for d in self.registry.adopted]
        st = self._outs().status(layout, devs)
        return {**st, "rev": self.store.outputs_rev(pid), "patch_rev": self.store.patch_rev(pid),
                "layout_rev": self.store.layout_rev(pid),
                "error": self.outputs_error or st["error"]}

    def _outputs_state(self, mode, bus):
        """What OSC and the cue messages tell about, once a frame."""
        with self.lock:                               # (a show that starts: its first cue and the mode together)
            p, on = self.player, self.show_on()
            with p.lock:
                i = p.plan.current_index(p.t) if on and p.plan is not None else None
                st = {"show": "stopped" if not on else "holding" if p.holding or p.paused or p.ended else "playing",
                      "cue": p.plan.cues[i]["name"] if i is not None else None,
                      "cue_log": list(p.cue_log), "cue_n": p.cue_n}
            st.update(mode=self.mode_id, brightness=self.brightness / 100, calm=int(self.calm))
        st["f"] = getattr(mode, "heard", None) or self.analyzer.f
        st["controls"] = {c: round(v[2], 4) for c, v in bus.snap["controls"].items()} if bus is not None else {}
        return st

    def _load_controls(self):
        """The controls of the project on the lights into the bus (values are read live every frame, so no
        show rebuild is needed)."""
        bus = getattr(self, "controls", None)
        if bus is None:
            return
        try:
            ctl = self.store.controls(self.project)
        except Exception as e:
            log(f"! the controls of {self.project} can't be used ({e}): none")
            ctl = []
        bus.set_controls(self.project, ctl)
        try:                                          # (network inputs, netin.py: only the project on the lights listens;
            conf = self.store.inputs(self.project)    # the office has none on, so nothing is opened)
        except Exception as e:
            log(f"! the inputs of {self.project} can't be used ({e}): none listen")
            conf = None
        bus.set_inputs(self.project, conf)
        try:                                          # (hands: the room rectangle the Hand node maps the picture onto)
            room = self.store.hands(self.project).get("room")
        except Exception as e:
            log(f"! the hands settings of {self.project} can't be used ({e}): the layout's bounds")
            room = None
        hands.HUB.set_room(self.project, room)

    def controls_changed(self, pid, by=None, controls=True):
        """A project's controls were saved (Inputs, or a Learn): the project on the lights reloads them. controls=False:
        only its network inputs were (inputs_rev moves instead of controls_rev)."""
        if pid == self.project:
            with self.lock:
                self._load_controls()
                if self._outs().plan is not None:      # (OSC: the controls' names)
                    self._load_outputs()
        with self.lock:                                # (Inputs reloads a project's controls or inputs when its number moves)
            revs = self.__dict__.setdefault("controls_rev" if controls else "inputs_rev", {})
            revs[pid] = revs.get(pid, 0) + 1
        self._bump(save=False)

    def hands_changed(self, pid):
        """A project's hands.json was saved (Inputs > Camera): the project on the lights takes its room rectangle, and
        hands_rev moves (its own number, so a hands save doesn't read as a change to the network inputs)."""
        if pid == self.project:
            try:
                room = self.store.hands(pid).get("room")
            except Exception as e:
                log(f"! the hands settings of {pid} can't be used ({e}): the layout's bounds")
                room = None
            hands.HUB.set_room(pid, room)
        with self.lock:
            revs = self.__dict__.setdefault("hands_rev", {})
            revs[pid] = revs.get(pid, 0) + 1
        self._bump(save=False)

    # -- projection (phase 13, projection.py): what plays on the projectors of every project, in memory
    @property
    def projection(self):
        """The projection hub (made when first used; its thread starts once a project with a projection setup is used)."""
        hub = self.__dict__.get("_projection_hub")
        if hub is None:
            with self.lock:
                hub = self.__dict__.get("_projection_hub")
                if hub is None:
                    hub = self.__dict__["_projection_hub"] = projection.Hub(
                        self.store.projection, self.store.projection_stamp, self.calm_for, self._projection_show, log=log,
                        stop_fade=lambda: getattr(self, "_show_stop_fade", None), bound_of=self._projection_bound)
        return hub

    def _projection_show(self):
        """(pid, Player.projection_view(), Calm, the scenes coming up) while a show of the project on the lights plays
        with a projection track (the hub's thread asks; never under the engine's lock), else None."""
        if not self.show_on():
            return None
        view = self.player.projection_view()
        if view is None:
            return None
        return self.project, view, bool(self.player.calm), self.player.projection_next(projection.NEXT_AHEAD)

    def _projection_bound(self, pid):
        """The projection actions of a project's controls (for preroll)."""
        return [c["action"] for c in self.store.controls(pid)
                if isinstance(c.get("action"), dict) and c["action"].get("do") in projects.PROJ_ACTIONS]

    def projection_changed(self, pid, doc, patch=None):
        """A project's projection section was saved (under the section's lock, server.py): the live state follows, and
        projection_rev moves (/ws sends {"type": "projection_doc"}: open output windows and editors read it again, or
        apply the PATCH set it carries). The engine's version doesn't move: an editor dragging a corner sends up to 20
        saves a second. patch: the set a PATCH applied (None: a whole section, or one a set can't describe)."""
        self.projection.doc_changed(pid, doc)
        if patch is not None:
            try:
                size = len(json.dumps(patch, ensure_ascii=False, separators=(",", ":")))
            except (TypeError, ValueError):
                size = None
            patch = patch if size is not None and size <= PROJECTION_SET_MAX else None
        with self.lock:
            revs = self.__dict__.setdefault("projection_rev", {})
            base = revs.get(pid, PROJECTION_REV0)
            revs[pid] = base + 1
            hist = self.__dict__.setdefault("projection_sets", {}).setdefault(pid, collections.deque(maxlen=PROJECTION_SETS))
            hist.append((base, base + 1, patch, size if patch is not None else None))

    def projection_patch_ok(self, pid, base, items):
        """Whether a PATCH based on an older rev can be applied as it is: every step since base was a PATCH that changed
        and deleted nothing the set touches (kind + mapping + id; a change of a mapping covers its surfaces, the canvas its
        outputs),
        and none was a PUT, a delete or a change of "active"."""
        st = self.projection_set_since(pid, base, limit=None)
        if st is None or not isinstance(items, list):
            return False
        touched, maps_of_surfaces = set(), set()
        for e in st[0]:
            if e.get("value") is None and e.get("kind") != "canvas":
                return False
            k = e.get("kind")
            if k == "surface":                           # (a surface: only itself; two editors on two surfaces of one
                touched.add(("surface", e.get("mapping"), e.get("id")))   # mapping don't conflict)
                maps_of_surfaces.add(e.get("mapping"))
            else:
                touched.add((k, None if k == "canvas" else e.get("id")))
        for it in items:
            if not isinstance(it, dict):
                return False
            k, oid = it.get("kind"), it.get("id")
            if not isinstance(k, str) or not (oid is None or isinstance(oid, str)):
                return False
            if k == "surface":                           # (refused when its mapping itself changed)
                mid = it.get("mapping")
                if ("surface", mid, oid) in touched or ("mapping", mid) in touched:
                    return False
            elif k == "mapping":                         # (a mapping carries its surfaces: refused when one changed)
                if ("mapping", oid) in touched or oid in maps_of_surfaces:
                    return False
            elif k == "canvas":
                if any(t[0] in ("canvas", "output") for t in touched):
                    return False
            elif (k, oid) in touched or (k == "output" and ("canvas", None) in touched):
                return False
        return True

    def projection_set_since(self, pid, base, limit=PROJECTION_SET_MAX):
        """(set, rev): the PATCH sets that lead from rev base to the current rev of a project's projection, one after the
        other, if each step was a PATCH and together they are at most PROJECTION_SET_MAX of JSON; else None."""
        with self.lock:
            rev = self.projection_rev_of(pid)
            hist = list(getattr(self, "projection_sets", {}).get(pid) or ())
        if base is None or base >= rev:
            return None
        steps = [h for h in hist if base <= h[0] < rev]
        if len(steps) != rev - base or steps[0][0] != base:
            return None
        out, size = [], 0
        for b0, r, st, n in steps:
            if st is None:
                return None
            size += n
            if limit is not None and size > limit:
                return None
            out += st
        return out, rev

    def projection_rev_of(self, pid):
        """projection_rev[pid]: it starts at this run's start in ms, above the last run's (an editor or window that
        stayed open across a restart sees the first save as new)."""
        return getattr(self, "projection_rev", {}).get(pid, PROJECTION_REV0)

    def projection_action(self, act, by=None):
        """A control's scene / scene_next / projection_black / media action (controls.py) on the project on the lights.
        Raises projection.Error (Busy while a show controls the projection)."""
        hub, pid, do = self.projection, self.project, act.get("do")
        if do == "scene":
            hub.scene(pid, act["scene"], act.get("fade"), by)
        elif do == "scene_next":
            hub.scene_next(pid, act.get("scenes"), act.get("fade"), by)
        elif do == "projection_black":
            hub.black(pid, act.get("fade"), by)
        elif do == "media":
            hub.switch(pid, act["surface"], act.get("source"), act.get("fade"), by)

    def show_ignored(self, what):
        """A pad's projection action that the show refused (it controls the projection): live.show.ignored says so."""
        if self.show_on():
            self.player.note_ignored(what)

    def projection_showing(self, surface=None):
        """{"scene", "source"} on top on the project on the lights (projection.Hub.showing), for pads."""
        return self.projection.showing(self.project, surface)

    def learned(self, pid, cid, bind):
        """The bus bound a control by Learn: save it in the project's controls.json (a worker thread). Raises
        if it can't be saved: the bus then undoes the binding and live.controls.learned carries "error"."""
        self.store.set_control_bind(pid, cid, bind)
        try:
            self.controls_changed(pid)
        except Exception as e:                         # (saved: only the reload failed)
            log(f"! Learn: saved, but the controls couldn't be reloaded ({e!r})")

    def room_changed(self, pid, what=None, by=None, groups_only=False):
        """The mapping or groups of a project were saved in Setup: the project on the lights rebuilds its
        show so the scenes and node graphs use them. New groups only matter to a node graph, so when only
        the groups changed and no graph is playing, the masks are swapped in place and the show runs on
        untouched (saving an office group never makes the ceiling start over)."""
        with self.lock:
            if pid != self.project:
                return
            if groups_only:
                self._load_groups()
                fx = self.fx.get(self._fx_now()) if self._fx_now() else None
                graph_on = (isinstance(fx, dict) and fx.get("scene") == "graph") or (
                    self.mode_id == "manual" and self.modes["manual"].settings.get("scene") == "graph")
                if self.mode_id in ("show", "recording"):       # its clips pick the new masks up by themselves
                    graph_on = False
                if not graph_on:                      # (a graph pushed live from the studio has no fx id)
                    self._bump(what, by, save=False)
                    return
            self.mode.stop()
            self._build(dict(self.modes["manual"].settings), self.mode_id)
        self._bump(what, by, save=False)

    def _load_positions(self):
        """Where each strip's LEDs hang (mapping/layout.json, show order), for the spatial scenes."""
        self._load_groups()
        try:
            lay = projects.Store._layout({"layout": self.layout_file})      # (held open by another program: as it was last read)
            pos = [projects.scan_points(t) for t in lay["tubes"]]     # (an "adjust" of the scan applied, if any)
        except (OSError, ValueError, KeyError, TypeError):
            lay, pos = None, None
        if self.sizes and (self.project != projects.OFFICE or any(projects.is_network(d) for d in self.registry.adopted)):
            # another project: strips without a mapping get straight lines of their own, as in its preview (and in
            # an office with an Art-Net or sACN controller, so the ceiling keeps its mapping)
            pos = projects.positions([{"mac": mac, "strips": list(st)} for mac, _, _, st in self.layout],
                                     lay if isinstance(lay, dict) else None)
        self.room_version = getattr(self, "room_version", 0) + 1
        self._mark_fixtures()
        if pos and [len(p) for p in pos] == self.sizes:
            allp = np.concatenate(pos)
            scenes.ROOM.update(positions=pos, bounds=(allp.min(0), allp.max(0)))
            if getattr(self, "people", None):
                self.people.set_bounds(allp.min(0), allp.max(0))
        else:
            scenes.ROOM.update(positions=None, bounds=None)
            if pos:
                log(f"! {self.layout_file.relative_to(HERE) if self.layout_file.is_relative_to(HERE) else self.layout_file} "
                    f"doesn't match the strips any more - spatial scenes use straight lines")

    def _mark_fixtures(self):
        """scenes.ROOM["fixtures"]: per strip, is it a fixture's (scenes.Show pools only those; the office: none)."""
        with self.registry.lock:
            fx = {d["mac"] for d in self.registry.adopted if projects.is_network(d) and d.get("fixture")}
        scenes.ROOM["fixtures"] = [mac in fx for mac, _, _, strips in self.layout for _ in strips]

    def _fx_now(self):
        """Which library FX is showing now (for the site's 'playing' mark)."""
        if self.mode_id == "music":
            fx = getattr(self.mode, "fx", None)
            return fx["id"] if fx else None
        if self.mode_id == "manual":
            return self.modes["manual"].settings.get("fx")
        return f"live-{self.mode_id}" if self.mode_id in ("weather", "aurora", "price", "daylight") else None

    def _album_colors(self):
        music = self.modes.get("music") if hasattr(self, "modes") else None
        lk = (getattr(music, "pending", None) or getattr(music, "look", None)) if music is not None else None   # the newest
        return [rgb_to_hex(c) for c in lk["palette"].colors] if lk else []

    def _devices_changed(self, layout_changed):
        with self.lock:
            layout = self.registry.layout()
            # rebuild whenever the strips differ from what the modes were built for: a controller can report
            # new strips before the layout-changed call arrives (2026-11-27: one [960] -> [480, 480]
            # took the render thread down)
            if layout_changed or [n for *_, strips in layout for n in strips] != self.sizes:
                self.mode.stop()
                self._build(dict(self.modes["manual"].settings), self.mode_id)
            else:
                self.layout = layout                    # new IPs / online flags, same strips
        self._bump(save=False)

    # ------------------------------------------------------------ render ----
    # The watchdog's evidence (GET /api/health, lights.pyw): when the render loop last finished a frame (monotonic
    # time, None before the first) and its frame rate. Plain attributes, written once a frame and read without a lock.
    frame_at = None
    frame_fps = 0.0

    def run(self):
        last = time.perf_counter()
        sending = True
        frame_no = 0
        err_logged = {}                           # mode id -> when its render error was last logged
        outs = self._outs()
        aimer = self.aimer = self.aimer or graph.Aimer(log)
        while self._running:
            t0 = time.perf_counter()
            timeline.LIVE_FRAME["start"] = time.monotonic()
            iv = t0 - last                        # (the real frame interval: Live's layers report the frame rate)
            dt, last = min(iv, 0.1), t0
            now = time.time()
            bus = getattr(self, "controls", None)
            hub = hands.HUB                       # hands (a browser's camera): only while the project on the lights
            hs = hub.tick(dt, self.project, self.calm is not False) if hub.busy_for(self.project) else None   # has one
            graph.HANDS = hs
            if bus is not None:                   # the control bus, once per frame, before the show reads it
                bus.hand_snap = hs
                graph.CONTROLS = bus.tick(dt)
            with self.lock:
                mode, prev, prev_at, gain = self.mode, self.prev_mode, self.prev_at, self.brightness / 100
                layout, sizes, plan, mode_id = self.layout, self.sizes, outs.plan, self.mode_id
                fade = getattr(self, "prev_fade", MODE_CROSSFADE)
                tape = self.tape if mode_id == "recording" else None     # (a recording has its own brightness: only 0 is dark)
            if tape is not None:
                gain = 1.0 if gain > 0 else 0.0
            aimer.begin()
            self._use_delays()
            self._use_tap(now)
            try:
                frames = mode.render(dt, now)
                if frames is not None and prev is not None:
                    k = 1 - (now - prev_at) / fade
                    aimer.below = True                   # (where the old one aims heads that the new one doesn't)
                    self._rendered = (mode, frames)      # (a timecode show fading out reuses its base's frame: ShowMode._base)
                    try:
                        old = prev.render(dt, now) if k > 0 else None
                    finally:
                        self._rendered, aimer.below = None, False
                    if old is not None:
                        frames = [a * (1 - k) + b * k for a, b in zip(frames, old)]
                    elif k <= 0:
                        with self.lock:
                            if self.prev_mode is prev:
                                self.prev_mode = None
            except Exception as e:            # a broken mode must never kill the engine
                if t0 - err_logged.get(mode.id, -9.0) >= 1.0:          # (once a second, not every frame)
                    err_logged[mode.id] = t0
                    log(f"! {mode.id} render error: {e!r}")
                frames = [np.zeros((n, 3)) for n in sizes]
            timeline.LIVE_FRAME["end"] = time.monotonic()  # (previews start in the gap after a live frame)
            if frames is not None and len(frames) != len(sizes):
                frames = [np.zeros((n, 3)) for n in sizes]   # mid-rebuild: one blank frame
            # Live's layers, then Locate: over the look, before Night, brightness and the outputs (layers.py). Without
            # layers or a locate (the office) neither is on the path.
            lay = self.layer_rt
            if lay is not None and lay.items:
                frames = self._draw_layers(lay, frames, sizes, mode_id, now, dt, iv)
                timeline.LIVE_FRAME["end"] = time.monotonic()
            self.aims = aimer.end()               # (None: nothing aims, as in the office)
            pts = self.paints                     # the programmer's and a look's level and colour (programmer.py)
            if pts and tape is None:
                frames = self._draw_paint(pts, frames, mode_id, dt)
            if (self.locate is not None or self.locate_k > 0) and tape is None:
                frames = self._draw_locate(frames, sizes, layout, mode_id, now, dt)
            test = self.delay_test
            if test is not None and tape is None:
                frames = self._draw_delay_test(test, frames, sizes, layout, mode_id, now)
            if self.calm is False and bus is not None and frames is not None and mode_id != "off" and tape is None:
                fl = bus.flash()                  # a held flash button (Calm off only): its colour over everything, no fade
                if fl is not None:
                    col = np.array(fl[0], float) * fl[1]
                    frames = [np.tile(col, (n, 1)) for n in sizes]

            # night: fade to dark and keep sending black (stopping would hand the strips back to WLED's own look)
            night = self.night_active(now)
            if night != self._was_night:
                self._was_night = night
                end = (self.settings.get("night") or {}).get("end", "08:00")
                log(f"Night: going dark until {end}" if night else "Night over: lights back on")
                self._bump(save=False)
            self.night_level += ((0.0 if night else 1.0) - self.night_level) * min(1.0, dt / NIGHT_FADE)
            if night and self.night_level < 0.004:
                self.night_level = 0.0
            if self.night_level < 0.999:
                gain *= self.night_level
                if frames is None:
                    frames = [np.zeros((n, 3)) for n in sizes]

            if frames is None:
                if sending:
                    log("Strips handed back to WLED.")
                sending = False
            else:
                sending = True
            try:                              # the project's strobe limit (off, as in the office: not on the path)
                if tape is None or prev is not None:      # (a recording was made with a limit as strict: play_recording)
                    frames = self._limit_strobe(frames, gain)
            except Exception as e:            # (a limit that fails must not let flashes through)
                self.strobe = None
                if t0 - err_logged.get("strobe", -9.0) >= 1.0:
                    err_logged["strobe"] = t0
                    log(f"! strobe limit: {e!r}")
                frames = [np.zeros((n, 3)) for n in sizes] if frames is not None else None
            room = scale = None
            taking = self.taking
            outs.raw = None if tape is None else self._tape_rows(plan, layout, tape, prev is None and gain == 1.0)
            outs.tape, outs.tag = taking, taking.tag() if taking is not None else None
            try:                              # nor may a layout hiccup: skip the frame, keep the thread alive
                if plan is not None:          # the project has outputs: its pixels with budgets and warm-ups applied
                    outs.calm = self.calm is not False        # (a colour wheel dwells longer under Calm)
                    outs.flashes = self.strobe_rate           # (a shutter that only opens and closes keeps to the strobe limit)
                    flashes = {k: self._flash(sum(st), now, self._flash_hz()) for k, (mac, _, _, st) in enumerate(layout)
                               if self.identify.get(mac, 0) > now}
                    room, scale = outs.frame(plan, frames, gain, flashes, dt,
                                             mode_id != "off" and not (night and self.night_level <= 0) and (tape is None or gain > 0),
                                             tape is not None or self.show_on(),
                                             lambda: self._outputs_state(mode, bus))
                elif outs.power.leaving:      # (a switch of the project before waits for its Off)
                    outs.idle(mode_id != "off" and not (night and self.night_level <= 0), tape is not None or self.show_on())
                if taking is not None:
                    self._take_picture(taking, outs.tag, plan, layout, room, frames, sizes, gain)
                i = 0
                for k, (mac, ip, online, strips) in enumerate(layout):
                    n = len(strips)
                    flashing = self.identify.get(mac, 0) > now
                    if ip and online and (frames is not None or flashing):
                        if room is not None:
                            px = room[slice(*plan.slices[k])]
                        else:
                            px = self._flash(sum(strips), now, self._flash_hz()) if flashing else \
                                np.concatenate([to_leds(fr, gain) for fr in frames[i:i + n]])
                        self._send(ip, px.tobytes())
                        outs.count_ddp(mac, -(-len(px) // 480))
                    i += n
                self._flash_strangers(now, layout)
            except Exception as e:
                if frame_no % (FPS * 10) == 0:
                    log(f"! output error: {e!r}")

            frame_no += 1
            if frame_no % 4 == 0:
                self._update_live(frames, gain, scale)
            self.frame_at = time.monotonic()      # (the watchdog: frames go on)
            if iv > 0.001:                        # (the first frame has no interval; smoothed over ~2 s from the 2nd)
                self.frame_fps += (1.0 / iv - self.frame_fps) * (min(1.0, iv / 2.0) if self.frame_fps else 1.0)
            if tape is None and taking is None:
                time.sleep(max(0.0, 1 / FPS - (time.perf_counter() - t0)))
            else:                                 # (every frame of a recording has its own moment)
                self._on_time(tape)

    def _update_live(self, frames, gain, scale=None):
        """scale: the factor per LED of the budgets and warm-ups (None: none), so the preview shows them too."""
        frames = frames or [np.zeros((n, 3)) for n in self.sizes]
        ahead = getattr(getattr(self, "moves", None), "ahead", None)
        if ahead is not None and not self.recording_on() and (dims := ahead.dims()):       # (heads that are kept dark while they turn back; not a recording's)
            macs = [mac for mac, *_, strips in self.layout for _ in strips]
            frames = [fr * dims[mac] ** (1 / scenes.GAMMA) if mac in dims else fr for fr, mac in zip(frames, macs)] if len(macs) == len(frames) else frames
        strips, offs, same = [None] * len(frames), np.cumsum([0] + [len(fr) for fr in frames]), {}
        per = PREVIEW_PIXELS                         # (the office: 120 a strip; 512 strips of 100 LEDs: 16 a strip)
        if sum(min(len(fr), PREVIEW_PIXELS) for fr in frames) > LIVE_SAMPLES:
            per = max(8, LIVE_SAMPLES // len(frames))
        for k, fr in enumerate(frames):              # strips of one length at a time (512 one-LED fixtures: one go)
            same.setdefault(len(fr), []).append(k)
        for n, ks in same.items():                  # (min(n, per) samples: a fixture's 1 LED is 1, not 120)
            idx = np.linspace(0, n - 1, min(n, per) if n else per).astype(int)
            # max-pool around each sample so single sparks still show up in the preview (a window's indices past
            # either end repeat the end, which changes no maximum)
            win = max(1, n // per // 2)
            pooled = np.stack([frames[k] for k in ks])[:, np.clip(idx[:, None] + np.arange(-win, win + 1), 0, n - 1)]
            pooled = pooled.max(axis=2)
            peak = np.maximum(pooled.max(axis=2, keepdims=True), 1.0)
            seen = pooled / peak * gain
            if scale is not None:
                for j, k in enumerate(ks):
                    if offs[k] + n <= len(scale):
                        seen[j] = seen[j] * scale[offs[k]:offs[k] + n][idx, None] ** (1 / scenes.GAMMA)
            seen = (np.clip(seen, 0, 1) * 255).astype(np.uint8)
            for j, k in enumerate(ks):
                strips[k] = seen[j].tobytes().hex()
        f = self.analyzer.f
        heard = getattr(self.analyzer, "heard", f)    # (the level is the microphone's, also while a tapped tempo is on)
        live = {"strips": strips, "level": round(float(np.clip((heard["level_db"] + 70) / 50, 0, 1)), 3),
                "bpm": f["bpm"], "beat": round(float(f["beat_phase"]), 3), "tap": self.tap.live()}
        bus = getattr(self, "controls", None)
        if bus is not None:
            try:
                live["controls"] = bus.live()
            except Exception as e:
                log(f"! controls live: {e!r}")
        try:
            live["show"] = self.show_live()
        except Exception as e:
            log(f"! show live: {e!r}")
        live["recording"] = self.recording_live()     # (always: a page may have got a message from before a stop after the answer to it)
        live["locate"] = self.locate_live()           # (layers.py and Locate)
        lay = self.layer_rt
        live["layers"] = {**lay.live(), "fps": round(self.layer_fps, 1)} if lay is not None and lay.items else None
        if self.strobe is not None:
            live["strobe_held"] = self.strobe.active      # (flashes are being held back)
        self.live = live

    # ------------------------------------------------------------ output ----
    def _send(self, ip, rgb):
        """WLED realtime over DDP (UDP 4048): 480 RGB pixels per packet, push on the last."""
        self.seq = self.seq % 15 + 1
        for off in range(0, len(rgb), 1440):
            chunk = rgb[off:off + 1440]
            flags = 0x40 | (0x01 if off + 1440 >= len(rgb) else 0)
            try:
                self.sock.sendto(struct.pack(">BBBBIH", flags, self.seq, 0x0B, 0x01, off, len(chunk)) + chunk,
                                 (ip, 4048))
            except OSError:
                pass

    @staticmethod
    def _flash(leds, now, hz=1.5):
        """'Which one is this?' - pulsing lime."""
        level = 0.25 + 0.75 * (0.5 + 0.5 * np.cos(now * 2 * np.pi * hz))
        return np.tile((np.array([198, 255, 61]) * level).astype(np.uint8), (leds, 1))

    def _flash_hz(self):
        return 0.9 if self.strobe_rate == 1 else 1.5

    def _flash_strangers(self, now, layout):
        """Identify flashes for controllers that aren't adopted (nothing else is sent to them)."""
        mine = {mac for mac, *_ in layout}
        for mac, until in list(self.identify.items()):
            if until < now:
                self.identify.pop(mac, None)
            elif mac not in mine:
                info = self.registry.seen.get(mac)
                if info:
                    self._send(info["ip"], self._flash(info["leds"], now, self._flash_hz()).tobytes())

    def start(self):
        threading.Thread(target=self.run, daemon=True, name="render").start()
        self._started = True
        self._start_registry()
        threading.Thread(target=self._status_ticker, daemon=True, name="status").start()
        if self.store.office:
            threading.Thread(target=self.cube.run, args=(lambda: not self._running,), daemon=True, name="cube").start()
            threading.Thread(target=self._song_watch, daemon=True, name="song").start()
        self.controls.start()                          # the MIDI hot-plug watcher (idle until a device is on)
        self.projection.touch(self.project)            # (projection: its thread starts if the project has a setup)

    def _song_watch(self):
        """Keep up with the song in every mode, not only Music sync: Album Colour nodes and FX with album colours
        use it in manual mode too (after a restart in manual mode they fell back to the FX's own colours for
        good, 2026-12-03). While Music sync is on, its own watcher does this."""
        from modes_core import POLL_SECONDS
        while self._running:
            music = self.modes.get("music")
            if music is not None and self.mode is not music:
                try:
                    music._check_song()
                except Exception as e:                   # never let the watcher die
                    log(f"! now-playing check failed: {e!r}")
            time.sleep(POLL_SECONDS)

    def _status_ticker(self):
        """Mode statuses change on their own (new song, new weather) - push them out."""
        last = None
        while self._running:
            try:
                self._show_housekeeping()
            except Exception as e:
                log(f"! show: {e!r}")
            try:
                self._recording_housekeeping()
            except Exception as e:
                log(f"! recording: {e!r}")
            try:
                self._calm_refresh()                  # (a Calm time window that began or ended, a hold that ran out)
            except Exception as e:
                log(f"! calm: {e!r}")
            self._retry_fx()
            try:
                self._retry_outputs()
                self._watch_profiles()
                self.limits_changed()
                if self.desk is not None:
                    self.desk.tick()
                new, at = self.outputs_status(), time.monotonic()
                key = _without_rates(new)           # (packets a second jitter: they ride along with a change, or every 3 s)
                if key != getattr(self, "_outputs_live_key", None) or \
                        at - getattr(self, "_outputs_live_at", 0) >= OUTPUTS_LIVE_AGAIN:
                    self.outputs_live, self._outputs_live_at, self._outputs_live_key = new, at, key
                # (else the same object as before: the live feed sends nothing new)
            except Exception as e:
                log(f"! outputs status: {e!r}")
            try:
                cur = json.dumps(self.mode.status(), default=str, sort_keys=True)
                if cur != last or self._state_late:
                    last = cur
                    self._bump(save=self._state_late)
            except Exception as e:                    # (this thread also ends Calm's times and keeps what is off limits dark)
                if repr(e) != getattr(self, "_status_err", None):
                    self._status_err = repr(e)
                    log(f"! status: {e!r}")
            time.sleep(1)

    def _retry_fx(self):
        """Effects libraries whose last write failed: try again, once a second, without the engine's lock."""
        late = self.__dict__.setdefault("_late_fx", {})
        for store in {id(s): s for s in (self.fx, *list(late.values()))}.values():
            try:
                if store.failed and store.path.parent.is_dir():      # (else its project was deleted)
                    store.retry()
                    log(f"{store.path.name} is written now")
                if store.late and store.path.parent.is_dir():        # (a write is still under way)
                    continue
            except Exception:                         # (logged when it first failed)
                continue
            late.pop(store.path, None)

    def shutdown(self):
        self._running = False
        hub = self.__dict__.get("_projection_hub")
        if hub is not None:
            hub.stop()
        try:
            self.store.flush_projection()              # (a projection edit kept in memory: written now)
        except Exception as e:
            log(f"! projection: not written at shutdown ({e!r})")
        self.mode.stop()
        self._outs().close()                           # (Art-Net and sACN pixels dark, the sACN streams ended)
        bus = getattr(self, "controls", None)
        if bus is not None:
            bus.shutdown()                             # MIDI devices closed
        if getattr(self, "ndi", None) is not None:
            self.ndi.close()
        if self.stream:
            self.stream.stop()
        if self.sound:
            self.sound.stop()

    # ------------------------------------------------------------- state ----
    def _bump(self, what=None, by=None, save=True):
        with self.lock:
            if what:
                self.last_change = {"by": (by if isinstance(by, str) else "").strip()[:40] or None, "what": what, "at": time.time()}
                log(f"{self.last_change['by'] or 'Someone'} {what}")
            self.version += 1
            if not save:
                return
            plays = self.desk.player.unflashed(self.plays) if self.desk is not None else self.plays
            text = json.dumps({
                "mode": self._mode_to_save(), "manual": self.modes["manual"].settings,
                "brightness": self.brightness, "calm": projects.lenient_calm(self.office_calm), "settings": self.office_settings,
                "music_colors": self.music_colors, "last_change": self.last_change,
                **({"office_show": self.office_show} if self.office_show else {}),
                **({"show": self._show_saved()} if self.show_on() else {}),
                **({"recording": rec} if (rec := self._recording_saved()) is not None else {}),
                **({"layers": self.layer_lists} if self.layer_lists else {}),
                **({"looks": self.look_on} if self.look_on else {}), **({"playback": plays} if plays else {}),
                **({"pages": self.pages} if self.pages else {})}, indent=2)
            self._state_made = n = self._state_made + 1
        with self._state_writing:                     # (after the lock: a frame never waits for the disk)
            if n > self._state_written:               # (a newer state is on disk already)
                try:
                    _write_state(text)
                except OSError as e:                  # (held open, or a full disk: what was done is done. Once a second again)
                    if not self._state_late:
                        log(f"! {STATE_FILE.name} can't be written now ({e!r}): trying again")
                    self._state_late = True
                    return
                self._state_written, self._state_late = n, False

    _state_writing, _state_made, _state_written, _state_late = threading.Lock(), 0, 0, False

    def state(self):
        with self.lock:
            return {
                "mode": self.mode_id,
                "modes": [{"id": m.id, "name": m.name, "description": m.description} for m in self.modes.values()
                          if m.id not in ("show", "recording") and (songinfo.ON or m.id != "music")],    # (a show starts from the Timeline, not a mode button)
                "status": self.mode.status(),
                "manual": {k: v for k, v in self.modes["manual"].settings.items() if k != "motifs"},
                "brightness": self.brightness,
                **self.calm_live(),                   # calm (in effect), calm_on, calm_times, calm_why, calm_until
                "music_colors": self.music_colors,
                "strobe_limit": projects.lenient_setting(self.settings, "strobe_limit"),
                "delays": projects.lenient_setting(self.settings, "delays"),
                "night": {**(self.settings.get("night") or {}), "active": self.night_active(),
                          "lit_until": self.night_until if self.night_until > time.time() and (self.settings.get("night") or {}).get("on") else None},
                "fx": self.fx.all(),
                "fx_now": self._fx_now(),
                "fx_sources": [*(["album"] if songinfo.ON else []), "fixed", "weather", "aurora", "price", "daylight"],
                "scenes": [{"id": k, "name": n, "description": d, "tags": t} for k, (n, d, t) in SCENE_INFO.items()],
                "presets": [{**p, "builtin": True} for p in BUILTIN_PRESETS]
                           + [{**p, "builtin": False} for p in self.custom_presets],
                "settings": self.settings,
                "devices": self._devices_state(),
                "discovered": [d for d in self.registry.discovered() if d.get("mac") != CUBE_MAC],
                "cube": self.cube.status() if self.store.office else None,
                "scanning": self.registry.scanning,
                "last_scan": self.registry.last_scan or None,
                "last_change": self.last_change,
                "project": {"id": self.project, "name": self.project_name, "office": self.project == projects.OFFICE},
                "show": self.show_live(),
                "recording": self.recording_live(),
                "layers": self.layers_state(),
                "controls_rev": dict(getattr(self, "controls_rev", {})),   # (pid -> saves of its controls: Inputs)
                "inputs_rev": dict(getattr(self, "inputs_rev", {})),       # (pid -> saves of its network inputs)
                "hands_on": hands.HUB.on(self.project),   # (a browser's camera drives the project on the lights)
                "hands_rev": dict(getattr(self, "hands_rev", {})),         # (pid -> saves of its hands.json)
                "projection_rev": dict(getattr(self, "projection_rev", {})),   # (pid -> saves of its projection section)
                "projection_live": self._projection_live(),   # (the project on the lights: what its surfaces show)
            }

    def brief(self):
        """What the desktop app's icon shows (GET /api/brief): a few values, not the whole state()."""
        with self.lock:
            night = {**DEFAULT_SETTINGS["night"], **(self.settings.get("night") or {})}
            return {"mode": self.mode_id, "brightness": self.brightness, "project": {"id": self.project, "name": self.project_name},
                    "night": {**{k: night[k] for k in ("on", "start", "end")}, "active": self.night_active(),
                              "lit": self.night_until > time.time()}}

    def _projection_live(self):
        try:
            return self.projection.live(self.project)
        except Exception:                             # (a project being switched: /ws sends it in a moment)
            return None

    def set_mode(self, mode_id, by=None):
        if mode_id not in self.modes:
            raise KeyError(mode_id)
        if mode_id == "show":
            raise ValueError("A show starts from the Timeline (Play there).")
        if mode_id == "recording":
            raise ValueError("A recording starts from Timeline > Recordings.")
        if mode_id == "music" and not songinfo.ON:
            raise ValueError("There is no music service here for Music sync to follow.")
        with self.lock:
            self.looks += 1
            if mode_id != self.mode_id:
                was, wait = self.mode_id, self.tape_wait
                self._show_stopped(f"Switched to {self.modes[mode_id].name}", by)
                self._switch_mode(mode_id)
                st = (self.show_info or {}).get("stopped")
                if st is not None:                    # (live.show.stopped.off: Turn on plays the show again; not once something
                    st["off"] = mode_id == "off" and was == "show"       # else has been on)
                self.tape_off = {**self.tape_info, "back": self.show_prev} if mode_id == "off" and was == "recording" and self.tape_info else \
                    {**wait, "back": was} if mode_id == "off" and wait is not None else None
        self._bump(f"switched to {self.modes[mode_id].name}", by)

    def turn_on(self, mode_id, by=None):
        """Turn the lights on again as they were: the show that Turn off stopped, from its cue, else that mode. Pressed twice is
        pressed once: with the lights on, nothing changes."""
        if self.mode_id != "off":
            return
        off = self.tape_off
        if off is not None and off["project"] == self.project:
            looks = self.looks
            try:
                if self._play_or_wait(off, by, lambda: self.looks == looks, auto=False):
                    self.show_prev = off["back"]      # (Stop goes back to what was on before it, not to dark)
                    return self._bump()
                wait, head = self.tape_wait, self._wait[1]
                if wait is None or self.looks != looks:
                    return                            # (something else was chosen meanwhile)
                self.set_mode(off["back"] if off["back"] != "off" else mode_id, by)        # (it may not play now: what was on before it, until it may)
                self._wait_for(wait, wait["why"], head)
                return self._bump()
            except (projects.ProjectError, OSError) as e:
                log(f"! the recording can't go on: {e!r}")
        info = self.show_info or {}
        st, show = info.get("stopped") or {}, self.player.live() or {}
        if st.get("off") and info.get("project") == self.project:
            for at in ([st["cue"]] if st.get("cue") else []) + [show.get("t")]:              # (the cue may have been deleted meanwhile)
                try:
                    return self.play_show(self.project, show.get("id"), at, by)
                except (projects.ProjectError, timeline.ShowError, KeyError, OSError) as e:  # (it is gone, or its file can't be read)
                    log(f"! the show can't go on: {e!r}")
        self.set_mode(mode_id, by)

    def _switch_mode(self, mode_id, fade=MODE_CROSSFADE, handover=False):
        """Crossfade to another mode over `fade` seconds (under self.lock). 0: a cut (only a show stopped with Calm off,
        or a timecode handover). handover: the timecode show and its base (ShowMode._base) take over one running mode
        between them, so it is neither stopped nor started again (no reveal from dark); the show mode itself is. A
        handover cut (the frame is the same) leaves a crossfade already under way as it is."""
        now = time.time()
        old, show = self.mode, self.modes.get("show")
        if not handover or old is show:
            old.stop()
        if not (handover and fade <= 0):
            self.prev_mode, self.prev_at, self.prev_fade = old, now, max(0.05, float(fade))
            if fade <= 0:
                self.prev_mode = None
        elif self.prev_mode is self.modes[mode_id]:      # (a show played again during its own Stop fade: never rendered
            self.prev_mode = None                         # as both the mode and the one fading out)
        self.mode_id, self.mode, self.tape_wait = mode_id, self.modes[mode_id], None      # (tape_wait: something else was chosen)
        if not handover or self.mode is show:
            self.mode.start(now)
        if old is not self.mode and (mode_id == "show" or old is self.modes.get("show")):
            self._calm_refresh()                      # (a show's cue Calm ends with the show)

    def set_manual(self, by=None, **kw):
        kw.setdefault("fx", None)                 # hand edits (the FX maker) are no longer a saved FX
        if kw.get("scene") == "graph" or kw.get("graph") is not None:
            errors = graph.validate(kw.get("graph"))
            if errors:
                raise graph.GraphError(errors)
        with self.lock:
            self.looks += 1
            self._show_stopped("Changed the look in Customise", by)
            self.modes["manual"].update(**kw)
        changed = ", ".join(k for k in ("scene", "colors", "speed", "energy", "audio") if k in kw)
        if self.mode_id != "manual":
            self.set_mode("manual", by)
        else:
            self._bump(f"changed {changed or 'the look'}", by)

    def set_brightness(self, value, by=None, quiet=False):
        """quiet: a step of a control's slew-limited move (controls.py): only the level changes; the bus
        calls this once more without quiet when the move has settled (saved, named in the activity line)."""
        with self.lock:
            self.brightness = int(np.clip(value, 0, 100))
        if not quiet:
            self._bump(f"set brightness to {self.brightness}%", by)

    # ---------------------------------------------------------------- FX ----
    def play_fx(self, fid, by=None):
        fx = self.fx.get(fid)
        if fx is None:
            raise KeyError(fid)
        with self.lock:
            self.looks += 1
            self._show_stopped(f"Played {fx['name']}", by)
        if fx["kind"] == "ambient":
            self.set_mode(fx["mode"], by)
            return
        with self.lock:
            self.modes["manual"].update(scene=fx["scene"], colors=fx["colors"] or None, speed=fx["speed"],
                                        energy=fx["energy"], audio=fx["audio"], source=fx["source"],
                                        name=fx["name"], fx=fx["id"], graph=fx.get("graph"))
        if self.mode_id != "manual":
            self.set_mode("manual", by)
        self._bump(f"played {fx['name']}", by)

    def play_limited(self, fx):
        """play_effect (mcp_server.py): show it as play_fx does, with the limit on how fast a LED may change (mcp_limit.py).
        Under self.lock, without file work: the caller tells and saves afterwards (_bump)."""
        self.looks += 1
        mode_id = "manual"
        if fx["kind"] == "ambient":
            mode_id = fx["mode"]
        else:
            self.modes["manual"].update(scene=fx["scene"], colors=fx["colors"] or None, speed=fx["speed"],
                                        energy=fx["energy"], audio=fx["audio"], source=fx["source"],
                                        name=fx["name"], fx=fx["id"], graph=fx.get("graph"), limited=True)
        if self.mode_id != mode_id:
            self._switch_mode(mode_id)

    def put_back(self, mode_id, manual):
        """put_back (mcp_server.py): the mode and Customise as they were. Under self.lock, without file work, as play_limited.
        The effect that fades out keeps its own ManualMode, so nothing else shows through during the crossfade."""
        self.looks += 1
        m = self.modes["manual"]
        if not (mode_id == self.mode_id == "manual"):
            m = self.modes["manual"] = type(m)(self.ctx)
        m.update(**{**DEFAULT_MANUAL, "source": None, "name": None, "fx": None, "graph": None, **manual})
        if self.mode is not self.modes[mode_id]:
            self._switch_mode(mode_id)

    def save_fx(self, data, by=None, mcp=None):
        """mcp (mcp_server.py: made through a Claude for `by`): called under the lock, so nobody can start the effect
        meanwhile; -> (the data to save, its graph checked; which ids a new effect must not get). No file work there."""
        if mcp:
            later = []
            with self.lock:
                data, avoid = mcp()
                store = self.fx
                was = store.get(data["id"]) if data.get("id") else None
                fx = store.save({**data, "by": by}, mcp=by, avoid=avoid, later=later)
            self._write_fx(store, later[0], fx)
        else:
            was = self.fx.get(data["id"]) if data.get("id") else None
            fx = self.fx.save({**data, "by": by})
        self.fx_serial = getattr(self, "fx_serial", 0) + 1
        self._bump(f"saved the effect {fx['name']}", by, save=not mcp)
        self._keep_ledshader(fx, was)
        return fx

    def _write_fx(self, store, change, fx):
        """Through a Claude: the effect is in the library, so a busy file is no error (it would save it twice). store.failed
        says that it isn't on disk yet; _retry_fx goes on trying."""
        try:
            store.write(change)
        except OSError as e:
            log(f"! {store.path.name} couldn't be written ({e!r}): {fx['id']} is only in memory, trying again every second")

    def ledshader_file(self, fx):
        """Where an effect made through a Claude is also kept as a file: ledshaders/<name>-<id>.ledshader (another project
        than the office: in a folder of its own)."""
        return self.ledshader_folder() / f"{projects.slug(fx['name'])}-{re.sub(r'[^A-Za-z0-9_-]', '_', fx['id'])}.ledshader"

    def ledshader_folder(self):
        folder = self.store.root / "ledshaders"
        return folder if self.project == projects.OFFICE else folder / self.project

    def _keep_ledshader(self, fx, was=None):
        """Write that file, also after an edit in the editor; a new name (was: the effect before) replaces the old file. Best
        effort: a full disk must never stop a save."""
        if not isinstance(fx.get("_mcp"), dict):
            return
        try:
            path = self.ledshader_file(fx)
            path.parent.mkdir(parents=True, exist_ok=True)
            projects._write(path, self.export_fx(fx["id"]))
            if was is not None and self.ledshader_file(was) != path:
                self.ledshader_file(was).unlink(missing_ok=True)
        except Exception as e:
            log(f"! {fx['id']} couldn't be kept as a .ledshader file ({e!r})")

    def export_fx(self, fid):
        """An effect of the project on the lights as a .ledshader document (ledshader.py)."""
        import ledshader
        fx = self.fx.get(fid)
        if fx is None:
            raise KeyError(fid)
        data = self.store.read(self.project)
        try:
            groups = projects.clean_groups(data.get("groups"))
        except projects.ProjectError:
            groups = []
        return ledshader.export(fx, groups, data.get("controls") or [])

    def import_fx(self, parsed, by=None, mcp=None):
        """A parsed .ledshader (ledshader.parse) -> a new effect in the library of the project on the lights,
        its groups and controls mapped by name. Never plays it. Returns (fx as in state()["fx"], unmatched).
        mcp (mcp_server.py): the cleaned effect -> (the effect to add, which ids it must not get)."""
        import ledshader
        data = self.store.read(self.project)
        try:
            groups = projects.clean_groups(data.get("groups"))
        except projects.ProjectError:
            groups = []
        entry, unmatched = ledshader.map_into(parsed, groups, data.get("controls") or [])
        entry = projects.clean_effect({**entry, "id": "imported"})
        avoid, later, store = None, [] if mcp else None, self.fx
        if mcp:
            entry, avoid = mcp(entry)
            entry.update(by=by, _mcp={"by": by})
            store = self.fx
        fx = store.add(entry, limit=projects.MAX_FX, avoid=avoid, later=later)
        if mcp:
            self._write_fx(store, later[0], fx)
        self.fx_serial = getattr(self, "fx_serial", 0) + 1
        self._bump(f"imported the effect {fx['name']}", by, save=False)
        self._keep_ledshader(fx)
        return self.fx.get(fx["id"]), unmatched

    def fx_usage(self, fid):
        """[{"project", "id", "name"}] of the shows that keep one of the library's own effects from being
        deleted: those of the project on the lights with a clip of it (what delete_fx's InUse names). Read
        from the store's cache of the shows: cheap. KeyError for an effect that isn't there."""
        if not any(f["id"] == fid for f in self.fx.custom):
            if self.fx.get(fid) is None:
                raise KeyError(fid)
            return []                                  # (a built-in effect: never deleted)
        pid = self.project
        return [{"project": pid, **s} for s in self.store.shows_using(pid, fid)]

    def delete_fx(self, fid, by=None, force=False):
        """force: delete it even if shows use it (their clips show "Missing effect" and render dark); without,
        timeline.InUse names those shows."""
        if not force and any(f["id"] == fid for f in self.fx.custom):
            used = self.store.shows_using(self.project, fid)
            if used:
                raise timeline.InUse(used)
        fx = self.fx.delete(fid)
        self.fx_serial = getattr(self, "fx_serial", 0) + 1
        self._bump(f"deleted the effect {fx['name']}", by)

    def restore_fx(self, entry, now_rev, by=None):
        """assistant.py's undo: the effect as it was before the assistant changed it. False if it isn't as the assistant left
        it (now_rev) any more."""
        with self.lock:
            store, was = self.fx, self.fx.get(entry["id"])
            if was is None or fx_rev(was) != now_rev:
                return False
            change = store.restore(dict(entry))
        self._write_fx(store, change, entry)              # (it is put back: a busy file is no error)
        self.fx_serial = getattr(self, "fx_serial", 0) + 1
        self._bump(f"put back the effect {entry['name']}", by, save=False)
        self._keep_ledshader(store.get(entry["id"]), was)
        return True

    def unmake_fx(self, fid, now_rev, in_use, by=None):
        """assistant.py's undo of a new effect: deleted, unless it isn't as the assistant left it (now_rev) any more
        (False) or in_use(effect) says that something uses it (None)."""
        with self.lock:
            store, was = self.fx, self.fx.get(fid)
            if was is None or fx_rev(was) != now_rev:
                return False
            if in_use(was):
                return None
            _fx, change = store.take_out(fid)
        self._write_fx(store, change, was)
        self.fx_serial = getattr(self, "fx_serial", 0) + 1
        self._bump(f"deleted the effect {was['name']}", by)
        return True

    def set_fx_pool(self, fid, on, by=None):
        fx = self.fx.set_pool(fid, on)
        restyle = getattr(self.modes.get("music"), "restyle", None)
        if restyle:
            restyle()                                  # the current song re-picks from the new pool
        self._bump(f"{'added' if on else 'took'} {fx['name']} {'to' if on else 'out of'} the music pool", by)

    # -------------------------------------------------------------- Calm ----
    # Calm per project (docs/projects.md, "Calm"). The Calm of the project on the lights applies; `calm` is the value in
    # effect, read by everything that softens (scenes and motifs, Music sync's pool, node graphs' time, shows' MIN_FADE,
    # the eased controls, Claude's rules and limiter). Its base, without a show, is a press inside a time window (held
    # until that window ends), else the window that covers now, else the project's `on`. A show cue with calm true/false
    # (timeline.Player.calm_cue) overrides it while that show plays. The office keeps its Calm in state.json (office_calm),
    # another project in its settings.json (settings["calm"]).
    office_calm = None                                # the office's {"on", "times"}
    calm, calm_base, calm_why = True, True, "manual"
    calm_hold = None                                  # {"project", "on", "until"}: a press inside a time window

    def calm_conf(self, pid=None):
        """{"on", "times"} of a project (default: the one on the lights), clean."""
        pid = self.project if pid is None else pid
        if pid == projects.OFFICE:
            return projects.lenient_calm(self.office_calm)
        if pid == self.project:
            return projects.lenient_calm((getattr(self, "settings", None) or {}).get("calm"))
        return self.store.calm(pid)

    def calm_for(self, pid):
        """The Calm a preview of a project shows with: the value in effect for the project on the lights, else that
        project's own (its schedule at this time, or its `on`)."""
        if pid == self.project:
            return bool(self.calm)
        try:
            return projects.calm_now(self.calm_conf(pid))[0]
        except projects.ProjectError:
            return True

    def _calm_eval(self, now=None):
        """(base, value in effect, why: "manual" | "schedule" | "held" | "show", until: epoch or None)."""
        now = time.time() if now is None else now
        conf, h = self.calm_conf(), self.calm_hold
        if h is not None and h["project"] == self.project and now < h["until"]:
            base, why, until = h["on"], "held", h["until"]
        else:
            w = projects.calm_window(conf, now)
            base, why = (w["on"], "schedule") if w is not None else (conf["on"], "manual")
            until = projects.calm_until(w, now) if w is not None else None
        p = getattr(self, "player", None)
        if p is not None and p.calm_cue is not None and getattr(self, "mode_id", None) == "show" and self.show_on():
            return base, bool(p.calm_cue), "show", None
        return base, bool(base), why, until

    def _calm_refresh(self, quiet=False):
        """Work out the Calm in effect again (a press, a switch of project, a schedule window that began or ended, a
        show's cue, the show stopping). When it changed, Music sync rebuilds its look and, unless quiet, every page is
        told. -> did the value change?"""
        with self.lock:
            h = self.calm_hold
            if h is not None and (h["project"] != getattr(self, "project", None) or time.time() >= h["until"]):
                self.calm_hold = None
            base, calm, why, _until = self._calm_eval()
            changed, moved = calm != self.calm, (calm, why) != (self.calm, self.calm_why)
            self.calm_base, self.calm, self.calm_why = base, calm, why
            p = getattr(self, "player", None)
            if p is not None:
                p.base_calm = base
            modes = getattr(self, "modes", None)
            restyle = getattr(modes.get("music"), "restyle", None) if changed and isinstance(modes, dict) else None
        if restyle:
            restyle()                                  # the current song's show is rebuilt calm / lively
        if moved and not quiet:
            if changed and why != "manual":
                reason = {"schedule": "its time window", "held": "held until its window ends", "show": "a show cue"}[why]
                log(f"Calm {'on' if calm else 'off'} ({reason})")
            self._bump(save=False)
        return changed

    def calm_live(self):
        """/api/state's Calm fields."""
        conf = self.calm_conf()
        _b, _c, why, until = self._calm_eval()
        return {"calm": bool(self.calm), "calm_on": conf["on"], "calm_times": conf["times"], "calm_why": self.calm_why,
                "calm_until": round(until, 3) if until is not None and why == self.calm_why else None}

    def set_calm(self, on, by=None):
        """The Calm button (the sidebar, POST /api/calm, a control). Inside a time window it holds until that window ends;
        outside every window it sets the project's `on` (saved). A show cue's Calm gives way to it."""
        on, now = bool(on), time.time()
        with self.lock:
            pid, conf = self.project, self.calm_conf()
            self.player.press_calm()                   # (a show cue's Calm gives way until the next cue with `calm` or a jump)
            w = projects.calm_window(conf, now)
            if w is not None:
                self.calm_hold = {"project": pid, "on": on, "until": projects.calm_until(w, now)}
            else:
                self.calm_hold = None
                if conf["on"] != on:
                    self._calm_keep(pid, {**conf, "on": on})
        self._calm_refresh()
        self._bump(f"turned Calm {'on' if on else 'off'}", by)

    def _calm_keep(self, pid, conf):
        """A project's Calm into memory and onto disk (under self.lock: the office's goes into state.json with _bump;
        the project on the lights' settings.json is written here, as set_settings does)."""
        if pid == projects.OFFICE:
            self.office_calm = conf
        elif pid == self.project:
            self.settings["calm"] = conf
            if self.settings_file is not None:
                projects._write(self.settings_file, self.settings)
        else:
            self.store.set_calm(pid, conf)

    def set_calm_settings(self, pid, calm, by=None):
        """Setup's Calm row: {"on", "times"} of a project (projects.clean_calm checks it: ProjectError). A hold of the
        project on the lights ends (its window may be gone). Returns it clean."""
        conf = projects.clean_calm(calm)
        if not isinstance(pid, str) or not self.store.exists(pid):
            raise projects.ProjectError("No such project.")
        if pid != projects.OFFICE:
            self.store._writable(pid)                 # (a folder from a newer version is never written)
        with self.lock:
            if pid == self.project:
                self.calm_hold = None
            if pid in (projects.OFFICE, self.project):
                self._calm_keep(pid, conf)
                lights = pid == self.project
            else:
                lights = False
        if not lights and pid != projects.OFFICE:
            self.store.set_calm(pid, conf)
        if lights:
            self._calm_refresh()
        self._bump(f"changed when Calm is on in {self._show_project_name(pid)}", by, save=pid == projects.OFFICE)
        return conf

    # ------------------------------------------- the strobe limit and the delays (projects.OWN_SETTINGS) ----
    def own_setting(self, pid, key):
        """A project's strobe limit or delays, clean."""
        if pid == self.project:
            return projects.lenient_setting(self.settings, key)
        if pid == projects.OFFICE:
            return projects.lenient_setting(self.office_settings, key)
        return self.store.own_setting(pid, key)

    def set_own_setting(self, pid, key, value, by=None):
        """Save it (ProjectError says what is wrong) and use it from the next frame on. Returns it clean."""
        value = projects.OWN_SETTINGS[key](value)
        if not isinstance(pid, str) or not self.store.exists(pid):
            raise projects.ProjectError("No such project.")
        if pid != projects.OFFICE:
            self.store._writable(pid)
        with self.lock:
            mine = pid in (projects.OFFICE, self.project)
            if mine:
                own = self.settings if pid == self.project else self.office_settings
                if pid != projects.OFFICE:                    # (written first: a busy file changes nothing)
                    projects._write(self.settings_file, {**own, key: value})
                own[key] = value
        if not mine:
            self.store.set_own_setting(pid, key, value)
        what = {"strobe_limit": "the strobe limit", "delays": "the delays"}[key]
        self._bump(f"changed {what} in {self._show_project_name(pid)}", by, save=pid == projects.OFFICE)
        return value

    def _limit_strobe(self, frames, gain):
        """The render thread: the project's strobe limit, last before the outputs. Off: not on the path."""
        conf = self.settings.get("strobe_limit")
        if conf is None or not (conf := projects.lenient_setting(self.settings, "strobe_limit"))["on"]:
            self.strobe = self.strobe_rate = None
            return frames
        self.strobe_rate = conf["per_second"]         # (Identify's pace too, also while nothing is drawn)
        if frames is None:
            self.strobe = None
            return frames
        if self.strobe is None:
            self.strobe = strobe.Limiter()
        return self.strobe.apply(frames, gain, time.monotonic(), conf["per_second"])

    strobe = None                                     # strobe.Limiter while the project on the lights has a limit
    strobe_rate = None                                # ... and its flashes a second

    # -- the delays: how far ahead of the timecode a show runs, and ahead of the sound the beat; and the test that measures them
    delay_test = None                                 # {"project", "t0": epoch of the first flash, "until", "by", "dark": the CO2 jets' ids}

    def _use_delays(self):
        """The render thread, once a frame."""
        d = self.settings.get("delays")
        d = projects.lenient_setting(self.settings, "delays") if d is not None else {"sound_ms": 0, "light_ms": 0}
        self.player.lead = (d["light_ms"] - d["sound_ms"]) / 1000
        self.analyzer.lead = max(d["light_ms"], 0) / 1000

    # -- tap tempo (tap.py): until "Listen again", another project or a restart
    def _use_tap(self, now):
        """The render thread, once a frame. Without a tapped tempo nothing is touched."""
        beat = self.tap.beat(now, getattr(self.analyzer, "lead", 0.0))
        if beat is not None or getattr(self.analyzer, "tapped", None) is not None:
            self.analyzer.follow(beat)

    def tap_action(self, do, at=None, by=None):
        """do: "tap" (at: when, time.time()), "tap_half", "tap_double" (ValueError says why not) or "tap_listen". Returns Tap.live()."""
        t, said = self.tap, None
        if do == "tap":
            if t.tap(time.time() if at is None else at):
                said = "tapped a tempo"
        elif do == "tap_listen":
            said = "let the beat follow the microphone again" if t.live()["bpm"] else None
            t.clear()
        else:
            t.scale(0.5 if do == "tap_half" else 2.0)
            said = "halved the tapped tempo" if do == "tap_half" else "doubled the tapped tempo"
        if said:
            self._bump(said, by, save=False)
        return t.live()

    def start_delay_test(self, pid, by=None):
        """The lights of the project on the lights flash white every delays.BEAT s, for delays.FOR s at most.
        locate.Refused (409) with the reason. Returns delay_live()."""
        dark = {m for m, d in self.store.fixtures_of(pid).items() if fixture_view.is_jet(d, self._profile_name(pid, d))}
        with self.lock:
            if pid != self.project:
                raise locate.Refused(f"Put it on the lights first: {self._show_project_name(pid)} isn't on the lights.")
            why = self.locate_blocked("measure the light's delay")
            conf = projects.lenient_setting(self.settings, "strobe_limit")
            if why is None and self.brightness < 5:
                why = "The brightness is under 5 %, so the flashes can't be seen. Turn it up first."
            if why is None and conf["on"] and conf["per_second"] < 2:
                why = "The strobe limit is 1 flash a second and the test needs 1.7. Set it to 2 or more while you measure."
            if why:
                raise locate.Refused(why)
            now = time.time()
            self.delay_test = {"project": pid, "t0": now + delays.LEAD_IN, "until": now + delays.FOR, "by": by, "dark": dark}
        self._bump("started measuring the light's delay", by, save=False)
        return self.delay_live()

    def _profile_name(self, pid, dev):
        want = (dev.get("fixture") or {}).get("profile")
        return next((p.get("name") for p in self.store.fixtures(pid) if p.get("id") == want), None)

    def stop_delay_test(self, by=None):
        with self.lock:
            on, self.delay_test = self.delay_test is not None, None
        if on:
            self._bump(save=False)
        return None

    def delay_live(self):
        d = self.delay_test
        if d is None or d["project"] != self.project or time.time() >= d["until"]:
            return None
        return {"project": d["project"], "t0": round(d["t0"], 4), "until": round(d["until"], 3), "beat": delays.BEAT}

    def _draw_delay_test(self, d, frames, sizes, layout, mode_id, now):
        """d: the test (another thread can end it meanwhile). layout: this frame's, as sizes. A CO2 jet stays shut: patched as a dimmer, white would open it."""
        if d["project"] != self.project or now >= d["until"] or mode_id == "off":
            with self.lock:
                if self.delay_test is d:
                    self.delay_test = None
            return frames
        on, dark = delays.level(now - d["t0"]), d["dark"]
        macs = [mac for mac, _, _, strips in layout for _ in strips] if dark else []
        return [np.full((n, 3), 0.0 if k < len(macs) and macs[k] in dark else on) for k, n in enumerate(sizes)]

    def set_music_colors(self, on=None, colors=None, by=None):
        """Music sync's "My own colours": while on, every song keeps its scene and tempo but only these colours
        are shown. Never switches the mode: it can be set up before Music sync goes on."""
        if on is not None and not isinstance(on, bool):
            raise ValueError("on must be true or false.")
        if on is None and colors is None:
            raise ValueError("Send on, colors or both.")
        colors = clean_colors(colors) if colors is not None else None
        with self.lock:
            old = self.music_colors
            new = {"on": old["on"] if on is None else on, "colors": colors or old["colors"]}
            if new == old:
                return
            self.music_colors = new
            music = self.modes.get("music")
            if (new["on"] or old["on"]) and hasattr(music, "set_colors"):
                music.set_colors()
        self._bump(f"turned own colours in Music sync {'on' if new['on'] else 'off'}" if new["on"] != old["on"]
                   else "changed the colours of Music sync", by)

    def _save_presets(self, presets):
        projects._write_text(PRESETS_FILE, json.dumps(presets, indent=2, ensure_ascii=False))      # (whole or not at all)
        self.custom_presets = presets

    def save_preset(self, name, emoji=None, by=None):
        name = (name or "").strip()[:40] or "My preset"
        pid = re.sub(r"[^a-z0-9]+", "-", name.casefold()).strip("-") or "preset"
        taken = {p["id"] for p in BUILTIN_PRESETS + self.custom_presets}
        base, i = pid, 2
        while pid in taken:
            pid, i = f"{base}-{i}", i + 1
        with self.lock:
            self._save_presets([*self.custom_presets, {
                "id": pid, "name": name, "emoji": (emoji or "💡")[:8],
                "settings": {k: v for k, v in self.modes["manual"].settings.items() if k != "limited"}, "by": by}])
        self._bump(f"saved the preset {name}", by)

    def apply_preset(self, pid, by=None):
        p = next((p for p in BUILTIN_PRESETS + self.custom_presets if p["id"] == pid), None)
        if p is None:
            raise KeyError(pid)
        with self.lock:
            self.looks += 1
            self._show_stopped(f"Picked the preset {p['name']}", by)
            self.modes["manual"].update(**{**DEFAULT_MANUAL, **p["settings"]})
        if self.mode_id != "manual":
            self.set_mode("manual", by)
        self._bump(f"picked {p['name']}", by)

    def delete_preset(self, pid, by=None):
        p = next((p for p in self.custom_presets if p["id"] == pid), None)
        if p is None:
            raise KeyError(pid)
        with self.lock:
            self._save_presets([x for x in self.custom_presets if x is not p])
        self._bump(f"deleted the preset {p['name']}", by)

    # ------------------------------------------------------------- shows ----
    # The Timeline's shows (timeline.py, docs/timeline.md): the `show` mode plays one show of the project on
    # the lights. self.player is the transport (it outlives rebuilds of the modes); show_info says which
    # project's show it is, who acted last, and why it stopped.
    def _show_init(self):
        self.player = timeline.Player()
        self.show_info = None                         # {"project", "by", "stopped"} once a show has played
        self.show_prev = None                         # the mode before the show (Stop goes back to it)
        self.fx_serial = getattr(self, "fx_serial", 0)
        self._show_events = 0
        self.looks = 0                                # goes up when someone chooses what the lights show (mcp_server.py)

    def _make_show_mode(self):
        return ShowMode(self)

    def show_on(self):
        """A show of the project on the lights is playing (the show mode is on)."""
        info = getattr(self, "show_info", None)
        return self.mode_id == "show" and info is not None and info.get("project") == self.project

    def _mode_to_save(self):
        if self.mode_id not in ("show", "recording"):
            return self.mode_id
        prev = getattr(self, "show_prev", None)       # (of a recording too: neither goes back to the other)
        return prev if prev and prev not in ("show", "recording") else self.first_mode

    def _show_saved(self):
        return {"project": self.show_info["project"], **self.player.saved()}

    def show_live(self):
        """live.show and /api/state's show: null until a show has played since the start."""
        info = getattr(self, "show_info", None)
        base = self.player.live() if info is not None else None
        if base is None:
            return None
        return {"project": info["project"], **base, "playing": self.show_on(), "by": info.get("by"),
                "stopped": info.get("stopped")}

    def _show_stopped(self, what, by):
        """Something else took over the lights (under self.lock): remember who and what, and the cue to
        resume from (live.show.stopped)."""
        info = getattr(self, "show_info", None)
        if self.mode_id != "show" or info is None or info.get("stopped") is not None:
            return
        lv = self.player.live() or {}
        cur = (lv.get("cue") or {}).get("current")
        info["stopped"] = {"by": (by if isinstance(by, str) else "").strip()[:40] or None, "what": what, "at": round(time.time(), 3),
                           "cue": cur["id"] if cur else None}

    def _show_project_name(self, pid):
        try:
            return self.store.meta(pid)["name"]
        except projects.ProjectError:
            return pid

    def play_show(self, pid, sid, at=None, by=None):
        """Play a show of the project on the lights from `at` (None: the start, a cue id, or seconds). From
        another mode it crossfades like any mode change, or from a cue (resuming after a takeover) with that
        cue's fade (at least MODE_CROSSFADE); while a show plays it jumps there with a crossfade."""
        if not isinstance(pid, str) or not self.store.exists(pid):
            raise projects.ProjectError("No such project.")
        if pid != self.project:
            raise timeline.ShowError(f"Put {self._show_project_name(pid)} on the lights first.")
        show = self.store.show(pid, sid)
        if timeline.has_projection(show):
            self.projection.touch(pid)                # (the hub follows the show's projection track)
        now = time.time()
        with self.lock:
            self._show_stop_fade = None
            if pid != self.project:                   # (another project went on the lights meanwhile)
                raise timeline.ShowError(f"Put {self._show_project_name(pid)} on the lights first.")
            self.looks += 1
            self._room_due()
            if self.show_on():
                if self.player.plan is not None and self.player.plan.id == show["id"]:
                    self.player.update(show)
                    if self.player.tc_state is None or not timeline.tc_conf(self.player.plan):
                        self.player.jump_to(at, now=now)   # (following timecode: the code places it, `at` is ignored)
                else:
                    self.player.play(show, at, now, fade=timeline.DEFAULT_CUE_FADE)
            else:
                self.player.play(show, at, now)
                self.show_prev = self._mode_to_save()
                q = self.player.plan.cue(at) if isinstance(at, str) else None
                fade = max(MODE_CROSSFADE, q["fade"]) if q else MODE_CROSSFADE
                base = self.mode                      # (timecode: the show starts on the base, the mode it was on,
                hand = self.player.tc_bw >= 1 and base is not self.modes.get("show")   # which runs on: a cut)
                self._switch_mode("show", fade=0.0 if hand else fade, handover=hand)
                if hand:
                    self.modes["show"]._base_mode = base
            self.show_info = {"project": pid, "by": (by or "").strip()[:40] or None, "stopped": None}
            self._show_events = self.player.events
        q = self.player.plan.cue(at) if isinstance(at, str) else None
        where = f" from {q['name']}" if q else (f" from {float(at):g} s" if at is not None else "")
        self._calm_refresh()                          # (the cue it starts at may say something about Calm)
        self._bump(f"played the show {show['name']}{where}", by)
        return self.show_live()

    def _show_needed(self, steps=False):
        if not self.show_on():
            raise timeline.ShowError("No show is playing.")
        if steps and self.player.tc_state is not None:   # (timecode: GO, Back and Pause would be overridden at once)
            raise timeline.ShowError("This show follows timecode: the code moves its playhead.")

    def _show_by(self, by):
        self.show_info["by"] = (by or "").strip()[:40] or None
        self._show_events = self.player.events

    def show_go(self, by=None):
        with self.lock:
            self._show_needed(steps=True)
            did = self.player.go()
            if did != "ignored":                       # (too soon after the last GO / Back: live.show.ignored)
                self._show_by(by)
            lv = self.player.live()
        self._calm_refresh(quiet=True)                # (the cue reached may say something about Calm)
        nxt = lv["cue"]["current"]
        what = {"continue": f"pressed GO in {lv['name']}",
                "jump": f"pressed GO in {lv['name']}: {nxt['name'] if nxt else 'the start'}"}.get(did)
        if what:
            self._bump(what, by)
        else:
            self._bump(save=False)
        return self.show_live()

    def show_back(self, by=None):
        with self.lock:
            self._show_needed(steps=True)
            did = self.player.back()
            if did != "ignored":
                self._show_by(by)
            lv = self.player.live()
        self._calm_refresh(quiet=True)                # (going back may land before a cue that said something about Calm)
        if did in ("ignored", None):                  # (None: following timecode, the code moves the playhead)
            self._bump(save=False)
            return self.show_live()
        cur = lv["cue"]["current"]
        self._bump(f"went back in {lv['name']} to {cur['name'] if cur else 'the start'}", by)
        return self.show_live()

    def show_pause(self, paused, by=None):
        if not isinstance(paused, bool):
            raise timeline.ShowError("paused must be true or false.")
        with self.lock:
            self._show_needed(steps=True)
            self.player.pause(paused)
            self._show_by(by)
            name = self.player.plan.name
        self._bump(f"{'paused' if paused else 'went on with'} the show {name}", by)
        return self.show_live()

    def show_stop(self, fade=None, by=None, what="Stopped the show"):
        """Fade the show out (default 2 s) back to the mode before it. Nothing playing: nothing to do."""
        if fade is None:
            fade = timeline.STOP_FADE
        f = timeline._real(fade)
        if f is None or not 0 <= f <= timeline.MAX_CUE_FADE:
            raise timeline.ShowError(f"fade must be 0 to {timeline.MAX_CUE_FADE:g} seconds.")
        with self.lock:
            if not self.show_on():
                return self.show_live()
            self._show_stopped(what, by)
            back = self._mode_to_save()
            back = back if back in self.modes else self.first_mode
            sm = self.modes.get("show")             # (timecode: the base, the mode Stop goes back to, runs on as that
            hand = (self.player.tc_state is not None    # mode: a cut that can't be seen while only it shows, else the
                    and sm is not None and getattr(sm, "_base_mode", None) is self.modes[back])   # usual fade)
            cut = hand and self.player.tc_bw >= 1
            if hand:
                sm._base_mode = None                  # (so the show mode's stop leaves it running)
            self._show_stop_fade = f                  # (the projection goes back to its state before with this fade)
            self._switch_mode(back, fade=0.0 if cut else (max(timeline.MIN_FADE, f) if self.calm else f), handover=hand)
            name = self.player.plan.name if self.player.plan else "the show"
        self._bump(f"stopped the show {name}", by)
        return self.show_live()

    def show_action(self, do, by=None):
        """A control's show_go / show_back / show_stop (controls.py): only while a show of the project on the
        lights plays, else nothing."""
        if not self.show_on():
            return
        try:
            {"show_go": self.show_go, "show_back": self.show_back, "show_stop": self.show_stop}[do](by=by)
        except (timeline.ShowError, KeyError):
            pass

    def show_saved(self, pid, show):
        """A show was saved (the Timeline): the one playing plays on with it at the same time."""
        with self.lock:
            if self.show_on() and pid == self.project:
                self._room_due()
                if self.player.update(show):
                    self._bump(save=False)

    def show_deleted(self, pid, sid, by=None):
        """A show was deleted. The one playing fades out (2 s) and live.show.stopped says why ("Deleted the
        show", no cue to resume from); one that had already stopped leaves live.show (null: nothing to resume)."""
        mine = self.player.plan is not None and self.player.plan.id == sid
        if self.show_on() and pid == self.project and mine:
            self.show_stop(timeline.STOP_FADE, by, what="Deleted the show")
            with self.lock:
                if self.show_info is not None and self.show_info.get("stopped"):
                    self.show_info["stopped"]["cue"] = None
            return
        with self.lock:
            info = self.show_info
            if info is not None and info.get("project") == pid and mine and not self.show_on():
                self._show_forget()
        self._bump(save=False)

    def show_project_deleted(self, pid):
        """A project was deleted (never the one on the lights): its stopped show leaves live.show."""
        with self.lock:
            info = self.show_info
            if info is not None and info.get("project") == pid and not self.show_on():
                self._show_forget()
            gone = pid in self.layer_lists            # (its layers go with it)
            if gone:
                self.layer_lists = {k: v for k, v in self.layer_lists.items() if k != pid}
        self._bump(save=gone)

    def _show_forget(self):
        """live.show -> null (under self.lock; the show isn't playing). A fade-out still running keeps its own
        frames: the mode crossfade renders the old show mode until it ends, so the player is cleared after."""
        self.show_info = None
        if self.prev_mode is not self.modes.get("show"):
            self.player.clear()

    def _show_housekeeping(self):
        """The status thread, once a second: a cue reached since the last save is saved in state.json (so a
        restart comes back at it); the render thread never writes files. A show that no longer renders (it
        stopped and its fade-out is over) lets go of its effects; old previews are let go too."""
        if self.show_on() and self.player.events != self._show_events:
            self._show_events = self.player.events
            self._bump(save=True)
        with self.lock:                               # (checked and dropped together: a Play can't come between)
            show_mode = self.modes.get("show") if isinstance(getattr(self, "modes", None), dict) else None
            idle = not self.show_on() and show_mode is not None and self.mode is not show_mode
            if idle and self.prev_mode is not show_mode and self.player.renderer.clips:
                self.player.renderer.drop()
        timeline.purge_previews()

    def _resume_show(self, entry):
        """After a restart: state.json's show entry -> the show plays on (a looping show without holds) or
        waits for GO at its cue (a stepped show). A show or project that's gone: the previous mode stays."""
        if not isinstance(entry, dict):
            return
        pid, sid = entry.get("project"), entry.get("id")
        if pid != self.project:
            log(f"! the show that played belongs to {pid!r}, not the project on the lights: not resumed")
            return
        try:
            show = self.store.show(pid, sid)
        except projects.ProjectError:
            log(f"! the show {sid!r} that played is gone: running {self.mode_id}")
            return
        plan = timeline.Plan(show)
        cue = entry.get("cue") if isinstance(entry.get("cue"), str) and plan.cue(entry.get("cue")) else None
        t = timeline._real(entry.get("t"))
        at = cue if cue is not None else (t if t is not None and 0 <= t <= plan.length else None)
        auto = show["loop"] and not any(q["hold"] for q in show["cues"]) and entry.get("playing") is not False
        now = time.time()
        with self.lock:
            self.player.play(show, at, now, hold=not auto)
            self.show_prev = self.mode_id
            self.mode.stop()
            self.mode_id, self.mode, self.prev_mode = "show", self.modes["show"], None
            self.mode.start(now)
            self.show_info = {"project": pid, "by": None, "stopped": None}
            self._show_events = self.player.events
            if isinstance(entry.get("calm"), bool):   # (what its cues had said about Calm)
                self.player.calm_cue = entry["calm"]
        self._calm_refresh(quiet=True)
        log(f"Resumed the show {show['name']}" + (" (waiting for GO)" if not auto else ""))

    # -- recordings (recording.py, docs/recordings.md)
    tape = None                                       # recording.Playback, while one plays or fades out
    tape_info = None                                  # {"project", "id", "name", "loop", "by"} of it
    tape_off = None                                   # ... of the one that Turn off ended: Turn on plays it again
    tape_wait = None                                  # {"project", "id", "loop", "name", "why"} of one that should play and can't now: tried once a second
    _lost_at = None                                   # self.looks when one was lost (tape_ended says which), else None
    _trying = None                                    # the thread that tries it
    _wait = (0, None)                                 # (self.looks then, its head if that is known): another look chosen ends the waiting
    taken = None                                      # {"id", "name", "error", "at"} of the last recording of the lights, if it ended by itself
    _awake = False
    tape_ended = None                                 # {"id", "why"} of one that ended by itself, for the pages
    taking = None                                     # recording.Live: what is sent is being recorded
    taking_info = None                                # {"project", "id", "name", "by"}
    _tape_fits = (None, None, None, False)            # (plan, layout, playback, do its bytes mean these lights?)
    _taking_fits = (None, None, None, None)
    _next_at, _shown_at = 0.0, None

    def recording_on(self):
        return self.mode_id == "recording" and self.tape is not None

    def recording_live(self):
        """/api/state's "recording": {"playing": {...} or null, "taking": {...} or null, "ended": the last one that ended by itself,
        ("why": "lost": it can't be played again, "error" says why; until something else is chosen),
        "waiting": {"project", "id", "loop", "name", "why"} of one that plays as soon as it may, "taken": {"id", "name", "error"} of the
        last one made of the lights, if it ended by itself, "off": Turn on (POST /api/mode with resume) plays one again}."""
        tape, info, take, made = self.tape, self.tape_info, self.taking, self.taking_info
        return {"playing": {**info, **tape.live(), "seconds": round(tape.seconds, 3)} if self.recording_on() and info else None,
                "taking": {**made, "seconds": round(take.seconds, 1), "error": take.error} if take is not None and made else None,
                "ended": self.tape_ended if self._lost_at in (None, self.looks) else None,
                "waiting": self.tape_wait, "taken": self.taken, "off": self.mode_id == "off" and self.tape_off is not None}

    def _recording_saved(self):
        """state.json's "recording": what plays, or should as soon as it can, or what Turn on plays ("off"); None: nothing."""
        info = self.tape_info if self.recording_on() else self.tape_wait or (self.tape_off if self.mode_id == "off" else None)
        if info is None:
            return None
        return {**{k: info[k] for k in ("project", "id", "loop", "name")}, **({"off": True, "back": info["back"]} if info is self.tape_off else {})}

    def _tape_blocked(self, head):
        """Why that recording can't play on these lights now: recording.Refused, or None."""
        with self.lock:
            plan, layout = self._outs().plan, self.layout
        strips = [n for *_, st in layout for n in st]
        now, _names = recording.rig(strips, plan.pixels if plan is not None else None)
        if now != head["rig"]:
            text = "It was made for other lights: the LEDs aren't the same." if strips != head["strips"] else \
                "It was made for other lights: a fixture's universe, address or profile isn't the same."
            return recording.Refused(text, "other")
        why = recording.unruly(head, projects.lenient_setting(self.settings, "strobe_limit"), self.calm_base is not False)
        if why == "strobe":
            return recording.Refused("The recording was made with a looser strobe limit than the project has now, or none. Record it again.", why)
        if why == "calm":                             # (the project's Calm; a cue in the show may have turned it off, as it may live)
            return recording.Refused("Calm is on, and the recording was made without it. Turn Calm off, or record it again.", why)
        return None

    def play_recording(self, pid, rid, loop=None, by=None, still=None, auto=False):
        """Play one of the recordings of the project on the lights. loop None: as it is set. still(): is that still wanted, now that its
        file has been read? (Nobody waits for that: not Turn off, nor another look.) If not, nothing is done.
        auto: nobody pressed Play."""
        if not isinstance(pid, str) or not self.store.exists(pid):
            raise projects.NotFound("No such project.")
        if pid != self.project:
            raise recording.Refused(f"Put {self._show_project_name(pid)} on the lights first.", "off")
        shelf = self.store.recordings(pid)
        entry = shelf.entry(rid)
        loop = entry["loop"] if loop is None else bool(loop)
        new = recording.Playback(shelf.path(rid), loop, log)
        try:
            why = self._tape_blocked(new.head)
            if why is not None:
                why.head = new.head
                raise why
            with self.lock:
                if pid != self.project:
                    raise recording.Refused(f"Put {self._show_project_name(pid)} on the lights first.", "off")
                if still is not None and not still():
                    new.close()
                    return None
                self.looks += 1
                self._show_stopped("Played a recording", by)
                self.show_prev, old = self._mode_to_save(), self.tape
                self.tape, self.tape_ended, self.tape_off, self._lost_at = new, None, None, None
                self.tape_info = {"project": pid, "id": rid, "name": entry["name"], "loop": loop, "by": (by or "").strip()[:40] or None}
                if self.mode_id != "recording":
                    self._switch_mode("recording")
                new.begin(time.monotonic() + (MODE_CROSSFADE + 2 / FPS if self.prev_mode is not None else 0))     # (faded in, then it plays)
                if old is not None:
                    old.close()
        except BaseException:
            if self.tape is not new:
                new.close()
            raise
        self._bump(None if auto else f"played the recording {entry['name']}", by)
        return self.recording_live()

    def recording_changed(self, pid, entry):
        """Its name or Loop was changed: the one that plays goes on with it."""
        with self.lock:
            info, wait = self.tape_info, self.tape_wait
            if wait is not None and (wait["project"], wait["id"]) == (pid, entry["id"]):
                self.tape_wait = {**wait, "name": entry["name"], "loop": entry["loop"]}
            if info is None or not self.recording_on() or (info["project"], info["id"]) != (pid, entry["id"]):
                return
            self.tape_info = {**info, "name": entry["name"], "loop": entry["loop"]}
            self.tape.set_loop(entry["loop"])
        self._bump()

    def stop_recording(self, by=None, why=None, tape=None, wait=None):
        """Back to what was on before. why: it ended by itself (for the pages). tape: only if that one still plays. wait: its head, if it
        is to play again as soon as it may."""
        with self.lock:
            if not self.recording_on() or tape is not None and self.tape is not tape:
                info, why = self.tape_wait if tape is None else None, None
                if info is None:
                    return self.recording_live()
                self.tape_wait = None                 # (it needn't be tried any more)
            else:
                info = self._leave_recording(why, wait)
        self._bump(f"stopped the recording {info['name']}" if not why else None, by)
        return self.recording_live()

    def _leave_recording(self, why, wait):
        with self.lock:
            back, info = self._mode_to_save(), self.tape_info
            self._switch_mode(back if back in self.modes else self.first_mode)
            self._lost_at = None
            self.tape_ended = {"id": info["id"], "name": info["name"], "why": why, "at": round(time.time(), 1)} if why else None
            if wait is not None:
                self._wait_for(info, why, wait)
            return info

    def _wait_for(self, info, why, head=None):
        """That recording should play, and can't now: it is tried once a second until it plays, or something else is chosen."""
        with self.lock:
            self.tape_wait = {**{k: info[k] for k in ("project", "id", "loop", "name")}, "why": why}
            self._wait = self.looks, head

    def _resume_recording(self, entry):
        """After a restart: it plays again from its beginning. One that can't be read yet (another program holds it), or may not play
        now (Calm, the strobe limit, other lights), waits until it can."""
        if not isinstance(entry, dict) or entry.get("project") != self.project:
            return
        name, back = entry.get("name"), entry.get("back")
        what = {"project": self.project, "id": entry.get("id"), "loop": entry.get("loop") is not False, "name": name if isinstance(name, str) else ""}
        if entry.get("off") is True:                  # (Turn off had ended it: Turn on plays it)
            if self.mode_id == "off":
                self.tape_off = {**what, "back": back if isinstance(back, str) and back in self.modes and back not in ("show", "recording") else self.first_mode}
            return
        try:
            if self._play_or_wait(what):
                self.prev_mode = None
                log(f"Resumed the recording {self.tape_info['name']}")
        except Exception as e:
            self._lost(what, e)
            raise

    def _lost(self, what, e):
        """That one should play, and never can again: the pages say so until something else is chosen."""
        with self.lock:
            self._lost_at = self.looks
            self.tape_ended = {"id": what["id"], "name": what["name"], "why": "lost", "error": "Its file is gone." if isinstance(e, projects.NotFound) else str(e) if isinstance(e, projects.ProjectError) else "The file can't be read.", "at": round(time.time(), 1)}

    def _play_or_wait(self, what, by=None, still=None, auto=True):
        """Play it (True), or wait until it can be played. Raises if it never can: it is gone, or no recording. still: play_recording's."""
        try:
            return self.play_recording(what["project"], what["id"], what["loop"], by, still, auto) is not None
        except (OSError, recording.Refused) as e:
            why = getattr(e, "why", "file")
            if why in ("off", "busy"):
                raise
            with self.lock:
                if still is not None and not still():
                    return False
                new = self.tape_wait is None or self.tape_wait["why"] != why
                self._wait_for(what, why, getattr(e, "head", None))
            if new:
                log(f"! the recording {what['name']} can't be played now ({e if why != 'file' else repr(e)}): it is tried again every second")
            return False

    def _recording_housekeeping(self):
        """Once a second: one that is over, or that may not go on, ends; one that waits is tried; one that has faded out lets go of its file."""
        tape, wait = self.tape, self.tape_wait
        self._stay_awake(self.recording_on() or wait is not None or self.taking is not None)
        if wait is not None:
            looks, head = self._wait
            if looks != self.looks:                   # (another look was chosen meanwhile)
                with self.lock:
                    if self.tape_wait is wait:
                        self.tape_wait = None
                self._bump()
            elif head is not None and (why := self._tape_blocked(head)) is not None:
                if why.why != wait["why"]:            # (another reason by now)
                    with self.lock:
                        if self.tape_wait is wait:
                            self.tape_wait = {**wait, "why": why.why}
                    self._bump()
            else:
                if self._trying is None or not self._trying.is_alive():       # (a disk that hangs doesn't hold up the rest of the housekeeping)
                    self._trying = threading.Thread(target=self._try_again, args=(wait, looks), daemon=True, name="recording")
                    self._trying.start()
                    self._trying.join(0.5)
        elif tape is not None and self.recording_on():
            why = self._tape_blocked(tape.head)
            if why is not None:
                log(f"! the recording {self.tape_info['name']} stopped: {why} It goes on when that is over.")
                self.stop_recording(why=why.why, tape=tape, wait=tape.head)
            elif tape.ended:
                self.stop_recording(why="end", tape=tape)
        if tape is not None and not self.recording_on():
            with self.lock:
                mine = self.modes.get("recording")
                if self.tape is tape and self.mode is not mine and self.prev_mode is not mine:
                    tape.close()
                    self.tape = self.tape_info = None
        take = self.taking
        if take is not None and take.error:
            self.end_taking()

    def _try_again(self, wait, looks):
        """The recording that waits, once more."""
        try:
            if self._play_or_wait(wait, still=lambda: self.tape_wait is wait and self.looks == looks):
                log(f"Resumed the recording {wait['name']}")
            elif (self.tape_wait or wait)["why"] != wait["why"]:
                self._bump()
        except Exception as e:
            log(f"! the recording {wait['name']} can't be played any more ({e!r})")
            with self.lock:
                if self.tape_wait is wait:
                    self.tape_wait = None
                    self._lost(wait, e)
            self._bump()

    def recording_gone(self, pid, rid):
        """It has been deleted: nothing waits for it."""
        with self.lock:
            wait, off = self.tape_wait, self.tape_off
            if wait is not None and (wait["project"], wait["id"]) == (pid, rid):
                self.tape_wait = None
            if off is not None and (off["project"], off["id"]) == (pid, rid):
                self.tape_off = None
            lost = self._lost_at is not None and self.tape_ended is not None and self.tape_ended["id"] == rid
            if lost:                                  # (it was tried just as its file went)
                self.tape_ended = self._lost_at = None
            if wait is self.tape_wait and off is self.tape_off and not lost:
                return
        self._bump()

    def picked(self):
        """Somebody pressed GO, or put the programmer on the lights: a recording that waits doesn't take over from that."""
        with self.lock:
            if self.tape_wait is not None or self._lost_at is not None:
                self.looks += 1

    def _stay_awake(self, on):
        """The computer doesn't go to sleep while a recording plays or is made (the status thread: Windows asks for the same thread each time)."""
        if on == self._awake or sys.platform != "win32":
            return
        self._awake = on
        import ctypes
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000000 | (1 if on else 0))      # ES_CONTINUOUS | ES_SYSTEM_REQUIRED

    def _taking_rules(self, take):
        """The render thread, every frame: Calm or the strobe limit was turned off or made less strict, so the recording may no longer say it has it."""
        head = take.writer.head
        if not head["calm"] and head["strobe"] is None:
            return
        limit = projects.lenient_setting(self.settings, "strobe_limit") if head["strobe"] is not None else None
        calm, limit = self.calm_base is not False, limit["per_second"] if limit is not None and limit["on"] else None
        if head["calm"] and not calm or head["strobe"] is not None and (limit is None or limit > head["strobe"]):
            take.changed = {"calm": head["calm"] and calm, "strobe": None if limit is None or head["strobe"] is None else max(limit, head["strobe"])}

    def _tape_rows(self, plan, layout, tape, exact):
        """The render thread: (the recording's universes for this frame, exact), or None if they don't mean these lights (any more)."""
        a, b, c, fits = self._tape_fits
        if a is not plan or b is not layout or c is not tape:
            fits = recording.rig([n for *_, st in layout for n in st], plan.pixels if plan is not None else None)[0] == tape.head["rig"]
            self._tape_fits = plan, layout, tape, fits
        return (tape.shown[:tape.unis * 512].reshape(-1, 512), exact) if fits and tape.unis else None

    def _on_time(self, tape):
        """Wait for the next frame of a recording that plays or is made: 1/FPS after the last one's moment, not after its work."""
        now, due = time.monotonic(), tape.due() if tape is not None else None
        at, last = (tape, tape.at) if tape is not None else None, self._shown_at
        self._shown_at = at
        if due is not None and due < now and last is not None and at[0] is last[0] and at[1] == last[1]:
            due = None                                # (nothing new to show, as the file is slow or the lights don't fit: no faster for that)
        nxt = due if due is not None and due - now < 2 / FPS else self._next_at + 1 / FPS
        if not now - 1 / FPS < nxt < now + 2 / FPS:
            nxt = now + (0 if nxt < now else 1 / FPS)
        nxt = max(nxt, min(self._next_at, now) + 0.5 / FPS)       # (one that is behind catches up at twice the pace, not at once)
        self._next_at = max(nxt, now)
        time.sleep(max(0.0, nxt - now))

    def start_taking(self, pid, name, by=None):
        """Record what is sent to the lights from now on."""
        if pid != self.project:
            raise recording.Refused(f"Put {self._show_project_name(pid)} on the lights first.", "off")
        name, shelf = recording.clean_name(name), self.store.recordings(pid)
        with self.lock:
            if self.taking is not None:
                raise recording.Refused("Another recording is being made. Stop it first.", "busy")
            plan, layout = self._outs().plan, self.layout
            strips = [n for *_, st in layout for n in st]
            if not sum(strips):
                raise recording.RecordingError("This project has no lights to record.")
            sign, names = recording.rig(strips, plan.pixels if plan is not None else None)
            limit = projects.lenient_setting(self.settings, "strobe_limit")
            head = {"format": recording.FORMAT, "name": name, "fps": recording.FPS, "strips": strips, "universes": names, "rig": sign, "calm": self.calm_base is not False,
                    "strobe": limit["per_second"] if limit["on"] else None, "from": "lights", "project": self.project_name, "made": time.strftime("%Y-%m-%dT%H:%M:%S"),
                    "app": paths.VERSION or None}
        path = shelf.new()                            # (the disk, not under the lock that every frame waits for)
        take, self.taken = recording.Live(path, head, log), None
        with self.lock:
            ok = self.taking is None and pid == self.project
            if ok:
                self._taking_fits = (None,) * 4       # (are the lights still those? _take_picture asks)
                self.taking, self.taking_info = take, {"project": pid, "id": path.stem, "name": name, "by": (by or "").strip()[:40] or None}
        if not ok:
            take.stop()
            raise recording.Refused("Another recording is being made. Stop it first.", "busy")
        self._bump(f"began to record the lights: {name}", by, save=False)
        return self.recording_live()

    def end_taking(self, by=None):
        """{"id", "error"} of the recording that is finished now, or None."""
        with self.lock:
            take, info = self.taking, self.taking_info
            self.taking = self.taking_info = None
        if take is None:
            return None
        early, path = take.error, take.stop()
        self.taken = {"id": path.stem if path else None, "name": info["name"], "error": take.error, "at": round(time.time(), 1)} if early or take.error else None
        self._bump(f"recorded the lights: {info['name']}" if path else None, by, save=False)
        return {"id": path.stem if path else None, "error": take.error}

    def _take_picture(self, take, n, plan, layout, room, frames, sizes, gain):
        """The render thread: this frame's LEDs, as they are sent, for the recording."""
        a, b, _c, fits = self._taking_fits
        if a is not plan or b is not layout:
            fits = recording.rig([n for *_, st in layout for n in st], plan.pixels if plan is not None else None)[0] == take.rig
            self._taking_fits = plan, layout, None, fits
        if not fits:
            take.error = take.error or "The project's lights were changed, so the recording ended there."
            return
        self._taking_rules(take)
        if room is None:
            room = np.concatenate([to_leds(fr, gain) for fr in frames]) if frames else np.zeros((sum(sizes), 3), np.uint8)
        take.picture(n, room, time.monotonic())

    # --------------------------------------------------- layers and locate ----
    # Live's layers (layers.py, docs/timeline.md "Layers"): per-group effects over whatever Live plays, stored per
    # project in state.json; only the project on the lights renders its own. Locate (locate.py, docs/projects.md
    # "Locate"): one strip, or LEDs of it, steady lime, the rest of the project dimmed. Both are drawn in run() over
    # the look and before Night, brightness and the outputs; without layers or a locate neither is on the path.
    layer_lists = {}                                  # {project id: [layer]}: replaced as a whole, never edited in place
    layer_rt = None                                   # layers.Runtime for the project on the lights, once it had layers
    group_list = []                                   # the groups of the project on the lights [{"id", "name", "color"}]
    locate = None                                     # {"project", "mac", "output", "from", "to", "until", "by", "n"}
    locate_k = 0.0                                    # 0..1: how far the locate has faded in (the render thread)
    _locate_last = None                               # the last locate, for its fade-out
    _layers_err_at = 0.0
    layer_fps = float(FPS)                            # the frame rate while layers exist (smoothed over ~2 s)

    def _layers_follow(self):
        """The runtime gets the layers of the project on the lights (under self.lock, or before the render thread)."""
        lst = self.layer_lists.get(self.project) or []
        if lst or self.layer_rt is not None:
            if self.layer_rt is None:
                self.layer_rt = layers.Runtime(_LiveEffects(self))
            self.layer_rt.set(self.project, lst)

    def _layers_paused(self, mode_id=None):
        """Why the layers don't show now (None: they do): "show", "recording", "off" or "wled"; the render thread keeps drawing
        them at Night (they go dark with everything else), so _layers_note adds "night" for the page."""
        mode_id = mode_id or self.mode_id
        return mode_id if mode_id in ("show", "recording", "off", "wled") else None

    def _layers_note(self):
        """GET /api/layers' "paused": _layers_paused, or "night" while Night keeps the lights dark."""
        why = self._layers_paused()
        if why is None:
            try:
                dark = self.night_active() or getattr(self, "night_level", 1.0) < 0.01
            except Exception:                         # (an engine without its settings yet)
                dark = False
            if dark:
                why = "night"
        return why

    def layers_state(self):
        """/api/state's "layers" and GET /api/layers: the layers of the project on the lights, each with "missing"
        ("group", "effect", "both" or null), the groups they can use and why they are paused (null: they show)."""
        groups, lst = self.group_list, self.layer_lists.get(self.project) or []
        items = []
        if lst:
            gids = {g["id"] for g in groups}
            try:
                fx = {f["id"]: f["name"] for f in self.fx.all()}
            except Exception:
                fx = {}
            for L in lst:
                g_gone, f_gone = L["group"] not in gids, L["fx"] not in fx
                miss = "both" if g_gone and f_gone else "group" if g_gone else "effect" if f_gone else None
                items.append({**L, "name": fx.get(L["fx"]), "missing": miss})
        return {"project": self.project, "items": items, "groups": [dict(g) for g in groups], "max": layers.MAX_LAYERS,
                "paused": self._layers_note()}

    def set_layers(self, pid, raw, by=None, check=None, made=None):
        """PUT /api/layers: the whole list of the project on the lights (layers.clean checks it). Saved in state.json;
        the activity line names who."""
        if not isinstance(pid, str) or not self.store.exists(pid):
            raise projects.ProjectError("No such project.")
        with self.lock:
            if pid != self.project:
                raise layers.NotOnLights(f"Run {self._show_project_name(pid)} on the lights first: layers play on the "
                                         "project that is on the lights.")
            old = self.layer_lists.get(pid) or []
            if check is not None:                     # (assistant.py: they are still what was read)
                check(old)
            self._room_due()
            new = layers.clean(raw, {g["id"] for g in self.group_list}, {f["id"] for f in self.fx.all()}, old)
            lists = {k: v for k, v in self.layer_lists.items() if k != pid}
            if new:
                lists[pid] = new
            self.layer_lists = lists
            if made is not None:                      # (assistant.py: the list as it is stored)
                made(copy.deepcopy(new))
            self._layers_follow()
            what = self._layers_what(old, new)
        self._bump(what, by)
        return self.layers_state()

    def set_layer_level(self, n, level, by=None, quiet=False):
        """(network inputs, controls.py) The level of layer n, counted from the top as Live lists them (1 = the top
        one), of the project on the lights: a control's layer action, OSC's /lightshaders/layer/<n>/level. quiet: a
        step of a move (only the level changes, nothing is saved or told); the bus calls it once more without quiet
        when the move has rested. A layer that doesn't exist is left alone. Returns whether one was set."""
        with self.lock:
            lst = self.layer_lists.get(self.project) or []
            i = len(lst) - int(n)
            if not 0 <= i < len(lst):
                return False
            level = round(min(1.0, max(0.0, float(level))), 3)
            changed = lst[i].get("level") != level
            if changed:
                lst = [dict(L, level=level) if k == i else L for k, L in enumerate(lst)]
                self.layer_lists = {**self.layer_lists, self.project: lst}
                self._layers_follow()
        if not quiet:
            self._bump(f"set the level of layer {int(n)} to {int(round(level * 100))}%", by)
        return True

    def _layers_what(self, old, new):
        """The activity line for a change of the layers (None: nothing changed)."""
        if old == new:
            return None
        a, b = {L["id"]: L for L in old}, {L["id"]: L for L in new}
        names = {g["id"]: g["name"] for g in self.group_list}

        def say(L):
            fx = self.fx.get(L["fx"])
            return f"{fx['name'] if fx else L['fx']} on {names.get(L['group'], L['group'])}"
        added, removed = [i for i in b if i not in a], [i for i in a if i not in b]
        if len(added) == 1 and not removed and all(a[i] == b[i] for i in a):
            return f"added the layer {say(b[added[0]])}"
        if len(removed) == 1 and not added and all(a[i] == b[i] for i in b):
            return f"removed the layer {say(a[removed[0]])}"
        return "changed the layers"

    def _draw_layers(self, lay, frames, sizes, mode_id, now, dt, iv=None):
        """The render thread: the layers over the look (frames None, WLED's own look: nothing to draw over)."""
        iv = dt if iv is None else iv                 # iv: the unclamped frame interval (dt stops at 0.1 s)
        if 0 < iv < 10:                               # (Live warns when heavy layers slow the lights down)
            self.layer_fps += (1.0 / iv - self.layer_fps) * min(1.0, iv / 2.0)
        if frames is None:
            lay.gate = 0.0
            return None
        try:
            names = {g["id"]: g["name"] for g in self.group_list}
            key = ("live", getattr(self, "room_version", 0), tuple(sizes))
            active = self._layers_paused(mode_id) is None and self.night_level > 0
            return lay.apply(frames, sizes, scenes.ROOM.get("groups"), key, names, now, dt, bool(self.calm), active)
        except Exception as e:                        # layers must never stop the lights
            if now - self._layers_err_at >= 10:
                self._layers_err_at = now
                log(f"! layers: {e!r}")
            return frames

    # ---------------------------------------------------------- the programmer (programmer.py, server.py's Desk) ----
    plays = {}                                        # {project id: its playbacks, the one started last at the end
    #                                                   (playback.py)}: replaced as a whole, like each list and each of them
    pages = {}                                        # {project id: the page its faders and pads are on}
    paints = {}                                       # {"look": playback.Stack, "desk": programmer.Paint}: only while they do something
    _paint_lock = threading.Lock()
    desk = None                                       # server.py's programmer.Desk
    aims = None                                       # {mac: (x, y, z, amount)}: where the effect on the lights aims heads
    #                                                   (graph.py's node Aim), or None: it aims none
    aimer = None                                      # the render loop's graph.Aimer (programmer.Desk gives it the heads)

    @property
    def moves(self):
        """programmer.Moves: values in place of fixtures' own held ones, or None."""
        return self._outs().moves

    def set_moves(self, moves):
        self._outs().moves = moves

    def set_paint(self, which, target, fade):
        with self._paint_lock:
            p = self.paints.get(which) or programmer.Paint()
            p.set(target, fade)
            self.paints = {k: q for k in ("look", "desk") if (q := p if k == which else self.paints.get(k)) is not None}

    def set_stack(self, plays, fade, gone=None, key=None):
        with self._paint_lock:
            st = self.paints.get("look") or playback.Stack(soft=key is None)      # (nobody pressed anything: a restart, a switch of project)
            st.set(plays, fade, gone, key)
            self.paints = {"look": st, **{k: p for k, p in self.paints.items() if k == "desk"}}

    @property
    def look_on(self):
        """{project id: the look played by itself, one at a time (Programmer)}; the other playbacks are beside it."""
        return {pid: p["look"] for pid, ps in self.plays.items() for p in ps if p["key"] == "look"}

    @look_on.setter
    def look_on(self, looks):
        out = {pid: [p for p in ps if p["key"] != "look" or looks.get(pid) == p["look"]] for pid, ps in self.plays.items()}
        for pid, lid in looks.items():
            if not any(p["key"] == "look" for p in out.get(pid, ())):
                out[pid] = [*out.get(pid, ()), {"key": "look", "look": lid, "level": 1.0}]
        self.plays = {pid: ps for pid, ps in out.items() if ps}

    def playback_slots(self):
        """The 8 places of the page of now, for the faders and pads (controls.Bus). Memory only: any thread."""
        return self.desk.player.board_now() if self.desk is not None else []

    def playback_page(self):
        """The number of the page of now, from 1, or None."""
        b = self.desk.player.board if self.desk is not None else None
        return b[3] if b is not None and b[0] == self.project else None

    def playback_action(self, act, by=None, control=None):
        """A fader or pad of a cue list, or an OSC message (the bus' worker): ValueError says why not."""
        if self.desk is not None:
            self.desk.player.act(self.project, act, by, control)

    def _drop_programmer(self):
        """(under self.lock) Another project goes on the lights: nothing of the old one's stays."""
        with self._paint_lock:
            self.paints = {}
        self.set_moves(None)
        if self.desk is not None:
            self.desk.left()

    under = None

    def _draw_paint(self, pts, frames, mode_id, dt):
        """The render thread: a look, then the programmer, over the picture. A show takes a look's place."""
        if frames is None:                            # (WLED's own look: nothing to draw over)
            return None
        self.under = frames                           # (playback.Player.next_go draws the next cue over it)
        try:
            for k, p in pts.items():
                if k == "look":
                    p.rate = 1 / (playback.LEVEL_TIME if self.calm is False else playback.LEVEL_TIME_CALM)
                out, busy = p.draw(frames, dt, mode_id != "off" and not (k == "look" and self.show_on()))
                frames = out
                if p.dropped and self.desk is not None:
                    p.dropped, self.desk.on = False, None
                if not busy:
                    with self._paint_lock:
                        if p.next is None and self.paints.get(k) is p:
                            self.paints = {i: q for i, q in self.paints.items() if q is not p}
        except Exception as e:                        # the programmer must never stop the lights
            log(f"! programmer: {e!r}")
            with self._paint_lock:
                self.paints = {}
            if self.desk is not None:
                self.desk.on = None                   # (the next tick lays it over again)
        return frames

    def locate_blocked(self, to="locate a strip"):
        """Why Locate can't light anything now (None: it can), as controls are refused (controls.Bus._blocked)."""
        if self.mode_id == "off":
            return f"The lights are turned off. Turn them on first to {to}."
        if self.mode_id == "recording":
            return f"A recording is playing. Stop it first to {to}."
        if self.night_active():
            return f"Night is on, so the lights stay dark. Use “Light up for an hour” first to {to}."
        if not self.night_until > time.time() and self.night_level < 0.99:
            return "The lights are still coming back from Night. Try again in a moment."
        return None

    def start_locate(self, pid, mac, output, frm=None, to=None, by=None):
        """POST /api/locate: that strip (or its LEDs from..to) of the project on the lights shows lime for
        locate.FOR seconds; a new call replaces or renews it. locate.Refused (409) with the reason, ValueError (400)
        for a strip the project hasn't got."""
        if not self.store.exists(pid):
            raise projects.ProjectError("No such project.")
        fixture = (self.store.fixtures_of(pid).get(mac) or {}).get("fixture")      # (with its channels: the registry has it by reference)
        with self.lock:
            if pid != self.project:
                raise locate.Refused(f"Run it on the lights first: {self._show_project_name(pid)} isn't on the lights.")
            why = self.locate_blocked()
            if why:
                raise locate.Refused(why)
            _k, a, b, n = locate.where(self.layout, mac, output, frm, to)
            if not locate.can_light(fixture):
                raise locate.Refused("Nothing in this fixture's profile can be lit: it has no dimmer, colour or shutter channel. If the "
                                     "fixture does have a lamp, choose another profile in Outputs > Patch.")
            self.locate = {"project": pid, "mac": mac, "output": output, "from": a, "to": b,
                           "until": round(time.time() + locate.FOR, 3), "by": (by or "").strip()[:40] or None, "n": n,
                           "light": locate.light(fixture)}
            name = next((d.get("name") for d in self.registry.adopted if d.get("mac") == mac), None) or mac
        part = "" if (a, b) == (0, n) else f"LEDs {a}-{b - 1} of "
        log(f"{(by or '').strip()[:40] or 'Someone'} located {part}strip {output} of {name}")
        self._bump(save=False)                        # (logged, but not the lights' last change: it is over in 20 s)
        return self.locate_live()

    def stop_locate(self, by=None):
        """DELETE /api/locate: the locate fades out now (nothing located: nothing to do)."""
        with self.lock:
            self.locate = None
        self._bump(save=False)
        return None

    def locate_live(self):
        """live.locate: {"project", "mac", "output", "from", "to", "until"} while a locate shows, else null."""
        loc = self.locate
        if loc is None or loc["until"] <= time.time() or loc["project"] != self.project:
            return None
        return {k: loc[k] for k in ("project", "mac", "output", "from", "to", "until")}

    def _draw_locate(self, frames, sizes, layout, mode_id, now, dt):
        """The render thread: the locate over the frames, fading in and out over locate.FADE."""
        loc = self.locate
        on = loc is not None and now < loc["until"] and loc["project"] == self.project and mode_id != "off"
        if self._locate_last is not None and self._locate_last["project"] != self.project:
            self._locate_last, self.locate_k = None, 0.0      # (another project on the lights: no fade-out into it)
        if loc is not None and not on:                # over (time, the lights turned off): it fades out
            with self.lock:
                if self.locate is loc:
                    self.locate = None
        if on:
            self._locate_last = loc
        step = max(dt, 0.0) / locate.FADE
        self.locate_k = min(1.0, self.locate_k + step) if on else max(0.0, self.locate_k - step)
        tgt = self._locate_last
        if self.locate_k <= 0 or tgt is None:
            return frames
        try:
            k, a, b, _n = locate.where(layout, tgt["mac"], tgt["output"], tgt["from"], tgt["to"])
        except ValueError:                            # (the strip went away meanwhile)
            return frames
        if frames is None:                            # WLED's own look: the rest stays dark while it shows
            frames = [np.zeros((n, 3)) for n in sizes]
        return locate.overlay(frames, k, a, b, self.locate_k, tgt["light"])

    # ----------------------------------------------------------- devices ----
    def scan_devices(self, by=None):
        if not self.registry.scanning:
            threading.Thread(target=self.registry.check, kwargs={"full": True}, daemon=True).start()
        self._bump("scanned for light controllers", by, save=False)

    def project_devices(self, pid, change, by=None, what=None):
        """Change a project's device list with change(store) (add/remove a virtual device). For the project
        on the lights this happens under the device registry's lock, which then reloads the list and rebuilds
        the show, so the registry can't save its old list over the change. For any other project it runs without
        the engine's lock (the store has its own): 512 fixtures take 50-500 ms to check and write, and the lights
        would wait."""
        with self.lock:                               # (self.lock, then the registry's: as in _devices_changed)
            reg = self.registry if pid == self.project else None
        done = reg is None
        if done:
            self.store.written.pop(self.store.paths(pid)["devices"], None)     # (an earlier edit's list isn't this one's)
            out = change(self.store)
            with self.lock:
                if pid != self.project:
                    return out
                reg = self.registry                   # (put on the lights meanwhile, maybe with its devices as they were)
        with reg.lock:
            before = [(d["mac"], list(d["strips"])) for d in reg.adopted]
            path = self.store.paths(pid)["devices"]
            if not done:
                self.store.written.pop(path, None)
                out = change(self.store)
            fresh = self.store.written.pop(path, None)     # (what was written, not read again: a read can fail)
            if done and fresh is None:
                fresh = projects._as(projects._read(path, None), list, None)
            if fresh is not None:
                reg.adopted = [dict(d) for d in fresh if isinstance(d, dict)]
                reg._saved = json.dumps(reg.adopted, sort_keys=True)
            for d in reg.adopted:
                reg.online.setdefault(d["mac"], False)
            same = before == [(d["mac"], list(d["strips"])) for d in reg.adopted]
        reg.on_change(not same)
        if same:                                      # (a new name, address or universe: the show plays on)
            if reg is self.registry:
                with self.lock:
                    if reg is self.registry:
                        self._mark_fixtures()        # (a pixel controller became a fixture: the next Show pools it)
                self._reload_outputs()
            self.limits_changed()                     # (other ranges or another beam: checked with those from now on)
        if reg is self.registry and not all(d.get("virtual") or projects.is_network(d) for d in reg.adopted):
            self._start_registry(reg)                 # the first real device of a simulator project: look for it
        self._bump(what, by, save=False)
        return out

    def project_renamed(self, pid, name):
        if pid == self.project:
            with self.lock:
                self.project_name = name
            self._bump(save=False)

    def _office_devices_only(self):
        if self.project != projects.OFFICE:
            if not self.store.office:
                raise ValueError("Controllers are added to a project in Setup > Devices.")
            raise ValueError("Devices found on the network are added to the office. "
                             "Put the office back on the lights to change its devices.")

    def adopt_device(self, mac, by=None):
        self._office_devices_only()
        if mac == CUBE_MAC:
            raise ValueError("The cube follows the room's colours on its own - it is not a strip controller")
        info = self.registry.adopt(mac)            # rebuilds the show via on_change
        self._bump(f"added {info['name']}", by)

    def forget_device(self, mac, by=None):
        self._office_devices_only()
        d = self.registry.forget(mac)
        self._bump(f"removed {d.get('name') or mac}", by)

    def identify_device(self, mac, by=None):
        info = self.registry.find(mac)
        if info is None:
            raise KeyError(mac)
        self.identify[mac] = time.time() + 3
        self._bump(f"flashed {info.get('name') or mac}", by, save=False)

    def set_settings(self, by=None, **kw):
        with self.lock:
            loc = kw.get("location")
            if isinstance(loc, dict) and {"lat", "lon"} <= loc.keys():
                self.settings["location"] = {"name": str(loc.get("name") or "Here")[:60],
                                             "lat": float(loc["lat"]), "lon": float(loc["lon"])}
            if kw.get("price_area") in ("SE1", "SE2", "SE3", "SE4"):
                self.settings["price_area"] = kw["price_area"]
            nt = kw.get("night")
            if isinstance(nt, dict):
                cur = dict(self.settings.get("night") or DEFAULT_SETTINGS["night"])
                if "on" in nt:
                    cur["on"] = bool(nt["on"])
                for k in ("start", "end"):
                    if isinstance(nt.get(k), str) and HHMM.match(nt[k].strip()):
                        h, m = nt[k].strip().split(":")
                        cur[k] = f"{int(h):02d}:{m}"
                self.settings["night"] = cur
            refresh = getattr(self.mode, "refresh_now", None)
            if self.settings_file is not None:     # another project: its own settings.json (the office's: state.json)
                projects._write(self.settings_file, self.settings)
        if refresh:
            refresh()                          # data modes pick up the new place right away
        self._bump("changed the settings", by)


# ------------------------------------------------------------------ the show mode ----
class _LiveEffects(timeline.Effects):
    """The effects of the project on the lights for a show's clips: the library as the engine has it, the
    live colours (album, data), the room's mic for effects that react to sound, the data modes' looks."""

    def __init__(self, engine):
        super().__init__([])
        self.e = engine
        self._serial, self._at = None, 0.0

    def get(self, fid):
        now = time.monotonic()
        serial = getattr(self.e, "fx_serial", 0)
        if serial != self._serial or now - self._at > 2.0:
            self._serial, self._at = serial, now
            try:
                self.lib = {f["id"]: f for f in self.e.fx.all()}
            except Exception as ex:
                log(f"! show: the effects library can't be read ({ex!r})")
        return self.lib.get(fid)

    def colours(self, fx):
        cols = [c for c in (fx.get("colors") or []) if isinstance(c, str)]
        ctx = getattr(self.e, "ctx", None)
        if ctx is not None:
            try:
                cols = fx_colors(ctx, fx.get("source") or "fixed", cols) or cols
            except Exception:
                pass
        return cols or list(DEFAULT_MANUAL["colors"])

    def features(self, fx, driver, now):
        a = getattr(self.e, "analyzer", None)
        f = getattr(a, "f", None)
        if (fx.get("audio") or fx.get("scene") == "graph" and getattr(a, "is_music", False)) and isinstance(f, dict) and "beats" in f:
            f = dict(f)
            if f.get("bpm") is None:                 # until the mic finds a tempo, the effect's own
                f["bpm"] = int(speed_to_bpm(fx.get("speed", 50)))
            return f
        if fx.get("scene") == "graph" and getattr(a, "tapped", None) is not None:      # (tap tempo, as ManualMode)
            return driver.follow(a.tapped)
        return driver.update(now)

    def data_look(self, fx):
        m = (getattr(self.e, "modes", None) or {}).get(fx.get("mode"))
        show = getattr(m, "show", None)
        if show is not None:
            return show.look
        pend = getattr(m, "_pending", None)
        return pend[0] if pend else None


def _write_state(text):
    """state.json atomically (tmp + replace): a crash mid-write never leaves half a file. A replace that
    Windows refuses for a moment (a reader holds the file) falls back to writing in place."""
    tmp = STATE_FILE.with_name(STATE_FILE.name + ".tmp")
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())                      # (the power may go at any time)
        os.replace(tmp, STATE_FILE)
    except OSError:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass
        STATE_FILE.write_text(text, encoding="utf-8")


class ShowMode(Mode):
    """Plays the engine's show (engine.player): see timeline.py. Not a mode button: Engine.play_show starts it."""
    id = "show"
    name = "Show"
    description = "Plays a show from the Timeline: effect clips on tracks, cues and GO."

    def __init__(self, engine):
        super().__init__(getattr(engine, "ctx", None))
        self.engine = engine
        self.effects = _LiveEffects(engine)
        self._room = None

    def _room_now(self):
        e = self.engine
        key = ("live", getattr(e, "room_version", 0), tuple(e.sizes))
        if self._room is None or self._room.key != key:
            self._room = timeline.Room(e.sizes, scenes.ROOM.get("groups"), key=key)
        return self._room

    def render(self, dt, now):
        e = self.engine
        out = e.player.frame(now, self._room_now(), self.effects, bool(getattr(e, "calm_base", True)), dt=dt,
                             mono=time.monotonic(), base=lambda: self._base(dt, now))
        cue = e.player.calm_cue                      # a cue reached that turns Calm on or off: the engine follows
        if e.mode is self and e.show_on() and ((cue is not None and (e.calm_why != "show" or e.calm != cue))
                               or (cue is None and e.calm_why == "show")):
            e._calm_refresh()
        return out

    # -- timecode (timeline.py "timecode"): outside a following show's range the lights show the base, the mode before
    # the show (the one Stop goes back to). The show mode starts it when it is first needed and stops it when the show
    # mode stops; once stopped (fading out) it only renders a base that runs anyway. Started under the engine's lock,
    # as stop() is called, so a Stop can't leave it running twice. Play and Stop on the base hand the running mode over
    # (engine._switch_mode handover: a cut, as the frame is the same), so it never starts again from dark.
    _base_mode = None
    _live = False

    def start(self, now):
        self._base_mode, self._live = None, True

    def stop(self):
        self._live = False
        m, self._base_mode = self._base_mode, None
        if m is not None and m is not self.engine.mode:
            m.stop()

    def _base(self, dt, now):
        e = self.engine
        modes = getattr(e, "modes", None)
        mode = modes.get(e._mode_to_save()) if isinstance(modes, dict) else None
        if mode is not None and mode is getattr(e, "mode", None):   # (Stop's fade: the engine rendered it just now)
            r = getattr(e, "_rendered", None)
            return r[1] if r is not None and r[0] is mode else None
        if mode is None or mode is self or mode is getattr(e, "prev_mode", None):
            return None                               # (the engine renders that one itself this frame: never twice)
        if mode is not self._base_mode and self._live:
            with e.lock:
                if self._live and mode is not e.mode and mode is not self._base_mode:
                    old, self._base_mode = self._base_mode, mode
                    if old is not None and old is not e.mode:
                        old.stop()
                    mode.start(now)
        return mode.render(dt, now)

    def status(self):
        lv = self.engine.player.live() or {}
        cue = lv.get("cue") or {}
        cur, nxt = cue.get("current"), cue.get("next")
        tc = lv.get("timecode")
        if tc:
            src = timeline.TC_SOURCE_NAMES.get(tc["source"], "timecode")
            sub = {"waiting": f"Waiting for {src}", "outside": f"{src} outside the show",
                   "holding": f"{src} stopped"}.get(tc["state"], f"Following {src}")
        elif lv.get("holding"):
            sub = f"Waiting for GO at {cur['name']}" if cur else "Waiting for GO"
        elif lv.get("paused"):
            sub = "Paused"
        elif lv.get("ended"):
            sub = "At the end"
        else:
            sub = f"Cue: {cur['name']}" if cur else "Playing"
        facts = [{"label": "Cue", "value": cur["name"] if cur else "-"},
                 {"label": "Next", "value": nxt["name"] if nxt else "-"}]
        return {"title": lv.get("name") or "Show", "subtitle": sub, "facts": facts}


class RecordingMode(Mode):
    """Plays the engine's recording (engine.tape): recording.py. Engine.play_recording starts it."""
    id = "recording"
    name = "Recording"
    description = "Plays a recording of the lights, byte for byte."

    def __init__(self, engine):
        super().__init__(getattr(engine, "ctx", None))
        self.engine = engine

    def render(self, dt, now):
        e, tape = self.engine, self.engine.tape
        sizes = e.sizes
        if tape is None or tape.leds != sum(sizes):
            return [np.zeros((n, 3)) for n in sizes]
        px = recording.colours(tape.next(time.monotonic())[tape.unis * 512:].reshape(-1, 3))
        ends = np.cumsum([0, *sizes])
        return [px[a:b] for a, b in zip(ends, ends[1:])]

    def status(self):
        info, tape = self.engine.tape_info, self.engine.tape
        if info is None or tape is None:
            return {"title": "Recording"}
        s = round(tape.seconds)
        return {"title": info["name"], "subtitle": "Plays in a loop" if info["loop"] else "Plays once", "facts": [{"label": "Length", "value": f"{s // 60}:{s % 60:02d}"}]}
