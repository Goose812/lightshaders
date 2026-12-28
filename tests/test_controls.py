"""Tests for controls.py (the control bus, MIDI parsing, the fake and winmm backends).   python -s tests/test_controls.py

Plain asserts, no pytest: every test_* function runs; exit 1 if any fails. No real MIDI device is ever opened
(the winmm backend is tested with a stand-in for winmm.dll), and every file is written in a temporary folder."""

import ctypes
import json
from pathlib import Path
import os
import shutil
import sys
import tempfile
import threading
import time
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

import controls  # noqa: E402
from controls import Bus, FakeBackend, Midi, Value, parse  # noqa: E402

DT = 1 / 40


class Clock:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


class StubEngine:
    def __init__(self):
        self.brightness, self.calm, self.night, self.night_level = 80, True, False, 1.0     # (Calm on: values eased)
        self.calls = []

    def night_active(self):
        return self.night

    def set_brightness(self, v, by=None, quiet=False):
        self.brightness = int(v)
        self.calls.append(("brightness", int(v), by, quiet))

    def play_fx(self, fid, by=None):
        if fid == "gone":
            raise KeyError(fid)
        self.calls.append(("play", fid, by))

    def set_calm(self, on, by=None):
        self.calm = bool(on)
        self.calls.append(("calm", self.calm, by))

    def learned(self, project, control, bind):
        self.calls.append(("learned", project, control, bind))


class Rig:
    """A bus on a stub engine and a fake backend, in a temporary root."""

    def __init__(self, enabled=()):
        self.root = tempfile.mkdtemp(prefix="rl-ctl-")
        self.eng, self.clock, self.backend = StubEngine(), Clock(), FakeBackend()
        self.logs = []
        self.bus = Bus(self.root, engine=self.eng, backend=self.backend, log=self.logs.append, clock=self.clock)
        if enabled:
            self.bus.midi.set_enabled(list(enabled))

    def tick(self, n=1, dt=DT):
        snap = None
        for _ in range(n):
            self.clock.t += dt
            snap = self.bus.tick(dt)
        return snap

    def send(self, dev, *b):
        return self.backend.send(dev, bytes(b))

    def __enter__(self):
        return self

    def __exit__(self, *a):
        self.bus.shutdown()
        shutil.rmtree(self.root, ignore_errors=True)


def fader(cid="dim", name="Dim", bind=None, action=None, default=0.0):
    return {"id": cid, "name": name, "kind": "fader", "bind": bind, "action": action, "default": default}


def button(cid="hit", name="Hit", bind=None, action=None):
    return {"id": cid, "name": name, "kind": "button", "bind": bind, "action": action, "default": 0.0}


SCREEN_F0 = {"source": "screen", "type": "fader", "number": 0}
SCREEN_P0 = {"source": "screen", "type": "pad", "number": 0}


# ------------------------------------------------------------------ parsing ----
def test_parse_cc_and_notes():
    assert parse([0xB0, 7, 100]) == [{"channel": 1, "type": "cc", "number": 7, "value": 100, "on": True}]
    assert parse(bytes([0xBF, 1, 10])) == [{"channel": 16, "type": "cc", "number": 1, "value": 10, "on": False}]
    assert parse([0x92, 60, 90]) == [{"channel": 3, "type": "note", "number": 60, "value": 90, "on": True}]
    assert parse([0x92, 60, 0]) == [{"channel": 3, "type": "note", "number": 60, "value": 0, "on": False}]   # vel 0 = off
    assert parse([0x82, 60, 64]) == [{"channel": 3, "type": "note", "number": 60, "value": 0, "on": False}]
    # running status: data bytes after a message reuse its status
    assert [m["number"] for m in parse([0xB0, 1, 2, 3, 4, 5, 6])] == [1, 3, 5]


def test_parse_drops_everything_else_and_hostile_bytes():
    assert parse([0xC0, 5]) == [] and parse([0xE0, 0, 64]) == [] and parse([0xD0, 3]) == []   # PC, bend, aftertouch
    assert parse([0xF0, 1, 2, 3, 0xF7, 0xB0, 7, 1]) == [{"channel": 1, "type": "cc", "number": 7, "value": 1, "on": False}]
    assert parse([0xF0, 1, 2, 3]) == []                                   # sysex without its end
    assert parse([0xB0, 0xF8, 7, 0xFA, 100]) == [{"channel": 1, "type": "cc", "number": 7, "value": 100, "on": True}]
    assert parse([0xF8] * 50) == [] and parse([0xFE, 0xFF]) == []         # clock, active sensing, reset
    assert parse([0xB0, 7]) == [] and parse([0x90]) == [] and parse([]) == []   # truncated
    assert parse([0xB0, 7, 0x90, 60, 1]) == [{"channel": 1, "type": "note", "number": 60, "value": 1, "on": True}]
    assert parse([7, 100, 3]) == []                                       # data without a status
    assert parse([0xF2, 1, 2, 3, 4]) == [] and parse([0xF1, 5, 0xB0, 1, 2])[0]["number"] == 1
    for odd in ([0xB0, 300, 1], [0xB0, -1, 1], [0xB0, 7, 1.5], [0xB0, True, 1], ["x"], None, "B007", 5, {"a": 1},
                [[0xB0]], [0xB0, 7, float("nan")]):
        assert parse(odd) == [], odd
    big = parse([0xB0] + [1, 2] * 100000)                                 # capped, never slow
    assert len(big) == (controls.MAX_BYTES - 1) // 2
    # random garbage never raises and only ever gives sane messages
    import random
    rnd = random.Random(4)
    for _ in range(3000):
        for m in parse(bytes(rnd.randrange(256) for _ in range(rnd.randrange(12)))):
            assert 1 <= m["channel"] <= 16 and m["type"] in ("cc", "note") and 0 <= m["number"] <= 127
            assert 0 <= m["value"] <= 127


def test_unpack_short_message():
    assert controls.unpack_short(0xB0 | 7 << 8 | 100 << 16) == bytes([0xB0, 7, 100])
    assert controls.unpack_short(0xC3 | 5 << 8) == bytes([0xC3, 5])
    assert controls.unpack_short(0xF8) == bytes([0xF8])
    assert parse(controls.unpack_short(0x90 | 60 << 8)) == [{"channel": 1, "type": "note", "number": 60, "value": 0, "on": False}]
    assert controls.unpack_short(0xFFFFFFFF)[0] == 0xFF


# ------------------------------------------------------------------ smoothing ----
def test_fader_smoothing_has_no_jumps():
    v = Value(0.0)
    v.set(1.0, True)
    trace = []
    for _ in range(20):
        v.step(DT)
        trace.append(v.value)
    steps = [b - a for a, b in zip([0.0] + trace, trace)]
    assert max(steps) <= controls.FADER_RATE * DT + 1e-9                  # at most full travel in 0.15 s
    assert all(s >= 0 for s in steps)
    assert trace[1] < 0.5 and trace[5] > 0.9 and trace[-1] == 1.0         # 10-90 % in about 0.15 s
    assert v.settled()
    v.set(0.0, False)
    for _ in range(20):
        v.step(DT)
    assert v.value == 0.0


def test_button_pressed_eases_in_and_out():
    v = Value(0.0, False)
    v.set(1.0, True)
    trace = []
    for _ in range(10):
        v.step(DT)
        trace.append(v.pressed)
    assert trace[0] < 0.1 and 0.4 < trace[3] < 0.6 and trace[7] == 1.0   # smoothstep over 0.2 s
    assert max(b - a for a, b in zip([0.0] + trace, trace)) < 0.2         # never a hard flash
    v.set(0.0, False)
    for _ in range(4):
        v.step(DT)
    assert 0.4 < v.pressed < 0.6


# ------------------------------------------------------------------ the bus ----
def test_screen_controller_feeds_bound_controls_and_defaults_hold():
    with Rig() as r:
        r.bus.set_controls("p", [fader(bind=SCREEN_F0, default=0.3), button(bind=SCREEN_P0), fader("free", "Free", default=0.6)])
        snap = r.tick()
        assert snap["controls"]["dim"] == (0.3, 0.0, 0.3) and snap["controls"]["free"][0] == 0.6    # defaults, settled
        r.bus.screen("fader", 0, 0.9)
        r.bus.screen("pad", 0, down=True)
        r.tick(20)
        live = r.bus.live()
        assert live["values"]["dim"] == {"value": 0.9, "pressed": 1.0} and live["values"]["hit"]["pressed"] == 1.0
        assert live["screen"] == {"faders": [0.9] + [0.0] * 7, "pads": [True] + [False] * 7}
        assert live["project"] == "p" and live["learning"] is None and live["learned"] is None
        assert set(live) == {"project", "values", "screen", "learning", "learned", "blocked", "midi", "last", "net"}
        # reloading the same controls keeps their values (no jump back to the default)
        r.bus.set_controls("p", [fader(bind=SCREEN_F0, default=0.3), button(bind=SCREEN_P0)])
        assert r.tick()["controls"]["dim"][0] == 0.9
        # another project starts from its defaults
        r.bus.set_controls("q", [fader(default=0.1)])
        assert r.tick()["controls"] == {"dim": (0.1, 0.0, 0.1)}
        for bad in (("knob", 0, 1), ("fader", 8, 0.5), ("fader", -1, 0.5), ("fader", True, 0.5), ("fader", 0, 1.5),
                    ("fader", 0, float("nan")), ("fader", 0, "1"), ("pad", 0, None, 1)):
            try:
                r.bus.screen(*bad)
            except ValueError:
                continue
            raise AssertionError(bad)


def test_midi_from_an_enabled_fake_device():
    with Rig(enabled=["Fake Faders"]) as r:
        assert r.backend.opens == ["Fake Faders"]                         # only the device turned on is opened
        r.bus.set_controls("p", [fader(bind={"source": "midi", "device": None, "channel": None, "type": "cc", "number": 7}),
                                 fader("ch2", "Ch2", bind={"source": "midi", "device": "Fake Faders", "channel": 2,
                                                           "type": "cc", "number": 7}),
                                 button(bind={"source": "midi", "device": None, "channel": 1, "type": "note", "number": 36})])
        assert r.send("Fake Faders", 0xB0, 7, 127) and not r.send("Fake Pads", 0x90, 36, 100)   # Pads isn't on
        r.send("Fake Faders", 0x90, 36, 100)
        snap = r.tick(20)
        assert snap["controls"]["dim"][0] == 1.0 and snap["controls"]["ch2"][0] == 0.0 and snap["controls"]["hit"][1] == 1.0
        assert snap["midi"][(1, "cc", 7)] == (1.0, 1.0) and snap["midi"][(0, "cc", 7)] == (1.0, 1.0)
        r.send("Fake Faders", 0x90, 36, 0)                                # note-on velocity 0 = released
        r.send("Fake Faders", 0xB1, 7, 64)                                # channel 2: "ch2" and the any-channel one
        snap = r.tick(20)
        assert snap["controls"]["hit"][1] == 0.0
        assert snap["controls"]["dim"][0] == snap["controls"]["ch2"][0] == 64 / 127
        assert snap["midi"][(1, "cc", 7)][0] == 1.0 and snap["midi"][(2, "cc", 7)][0] == 64 / 127
        st = r.bus.midi.status()
        assert st["supported"] and st["backend"] == "fake" and len(st["recent"]) == 4
        assert st["recent"][0]["device"] == "Fake Faders" and st["recent"][0]["type"] == "cc"
        assert {d["name"]: (d["online"], d["enabled"]) for d in st["devices"]} == {
            "Fake Faders": (True, True), "Fake Pads": (True, False)}
        assert r.bus.live()["midi"]["activity"]["Fake Faders"] is not None


def test_learn_binds_saves_and_times_out():
    with Rig(enabled=["Fake Pads"]) as r:
        r.bus.set_controls("p", [fader(), button()])
        r.bus.learn("p", "hit")
        assert r.bus.live()["learning"]["control"] == "hit"
        r.send("Fake Pads", 0x99, 40, 0)                                   # a release doesn't bind
        r.tick()
        assert r.bus.live()["learning"] is not None
        r.send("Fake Pads", 0x99, 40, 90)
        snap = r.tick(10)
        r.bus.run_pending()
        bind = {"source": "midi", "device": "Fake Pads", "channel": 10, "type": "note", "number": 40}
        assert ("learned", "p", "hit", bind) in r.eng.calls
        live = r.bus.live()
        assert live["learning"] is None and live["learned"]["bind"] == bind and live["learned"]["control"] == "hit"
        assert snap["controls"]["hit"][1] == 1.0                          # the very hit that bound it drives it
        r.clock.t += controls.LEARNED_FOR + 1
        assert r.bus.live()["learned"] is None
        # the on-screen controller binds too; a new Learn replaces the old one; a cancel ends it
        r.bus.learn("p", "hit")
        r.bus.learn("other-project", "x")
        r.bus.screen("fader", 3, 0.5)
        r.tick()
        r.bus.run_pending()
        assert r.eng.calls[-1] == ("learned", "other-project", "x", {"source": "screen", "type": "fader", "number": 3})
        r.bus.learn("p", "dim")
        r.bus.cancel_learn()
        r.bus.screen("pad", 1, down=True)
        r.tick()
        r.bus.run_pending()
        assert r.eng.calls[-1][2] == "x"                                  # nothing new bound
        r.bus.learn("p", "dim")
        r.clock.t += controls.LEARN_TIMEOUT + 1
        r.tick()
        assert r.bus.live()["learning"] is None
        r.bus.screen("pad", 2, down=True)
        r.tick()
        r.bus.run_pending()
        assert r.eng.calls[-1][2] == "x"


def test_brightness_action_is_slew_limited_and_saved_once():
    with Rig() as r:
        r.bus.set_controls("p", [fader(bind=SCREEN_F0, action={"do": "brightness"}, default=0.0)])
        r.tick(10)
        assert r.eng.brightness == 80 and not r.eng.calls                 # loading never touches the lights
        r.bus.screen("fader", 0, 0.2)
        levels = []
        for _ in range(60):
            r.tick()
            levels.append(r.eng.brightness)
        assert levels[-1] == 20
        steps = [a - b for a, b in zip([80] + levels, levels)]
        assert all(s >= 0 for s in steps) and max(steps) <= controls.BRIGHT_RATE * DT + 1
        quiet = [c for c in r.eng.calls if c[3]]
        assert quiet and all(c[2] is None for c in quiet)
        r.tick(int(controls.BRIGHT_SAVE_AFTER / DT) + 2)
        r.bus.run_pending()
        saved = [c for c in r.eng.calls if not c[3]]
        assert saved == [("brightness", 20, None, False)] or saved == [("brightness", 20, "on-screen controller", False)]
        assert saved[0][2] == "on-screen controller"
        # night: controls never change the lights
        r.eng.night = True
        r.bus.screen("fader", 0, 1.0)
        r.tick(60)
        r.bus.run_pending()
        assert r.eng.brightness == 20
        assert r.bus.live()["blocked"] == {**r.bus.live()["blocked"], "control": "dim", "reason": "night"}
        r.eng.night, r.eng.night_level = False, 0.5                       # still dimming back up: not yet
        r.bus.screen("fader", 0, 0.9)
        r.tick(60)
        assert r.eng.brightness == 20
        r.eng.night_until = time.time() + 3600                            # "Light up for an hour": at once
        r.bus.screen("fader", 0, 0.5)
        r.tick(60)
        assert r.eng.brightness == 50
        r.clock.t += controls.LEARNED_FOR + 1
        assert r.bus.live()["blocked"] is None                            # (said for a few seconds)


def test_no_deadlock_with_the_engine_lock():
    """The engine reloads controls holding its lock (then the bus's); a brightness step must never be taken
    under the bus's lock (the engine's setter takes the engine's)."""
    import threading
    with Rig() as r:
        lock = threading.RLock()
        real = r.eng.set_brightness

        def locked(v, by=None, quiet=False):
            with lock:
                time.sleep(0.001)
                real(v, by, quiet)
        r.eng.set_brightness = locked
        ctl = [fader(bind=SCREEN_F0, action={"do": "brightness"})]
        r.bus.set_controls("p", ctl)
        stop = []

        def reload():
            while not stop:
                with lock:
                    time.sleep(0.001)
                    r.bus.set_controls("p", ctl)
                time.sleep(0.002)
        th = threading.Thread(target=reload, daemon=True)
        th.start()
        done = threading.Event()

        def ticks():
            for k in range(150):
                if k % 10 == 0:
                    r.bus.screen("fader", 0, 1.0 if k % 20 == 0 else 0.0)
                r.tick()
            done.set()
        threading.Thread(target=ticks, daemon=True).start()
        ok = done.wait(10)
        stop.append(1)
        th.join(2)
        assert ok, "the bus and the engine deadlocked"
        assert len([c for c in r.eng.calls if c[0] == "brightness"]) > 50


def test_a_short_pad_hit_is_a_soft_but_full_pulse():
    """A 30-60 ms tap (or a note-on and -off in one packet) still eases all the way in, then out: never a
    flash, never next to nothing."""
    note = {"source": "midi", "device": None, "channel": None, "type": "note", "number": 36}
    for gap in (0, 1, 2):                                                 # frames between note-on and note-off
        with Rig(enabled=["Fake Pads"]) as r:
            r.bus.set_controls("p", [button(bind=note), fader("vel", "Vel", bind=note)])
            pressed, vel, midi = [], [], []
            if gap == 0:
                r.send("Fake Pads", 0x90, 36, 90, 0x80, 36, 0)                # on and off in the same packet
            else:
                r.send("Fake Pads", 0x90, 36, 90)
            for k in range(40):
                if k == gap and gap:
                    r.send("Fake Pads", 0x80, 36, 0)
                snap = r.tick()
                pressed.append(snap["controls"]["hit"][1])
                vel.append(snap["controls"]["vel"][0])
                midi.append(snap["midi"][(0, "note", 36)])
            assert max(pressed) == 1.0, (gap, max(pressed))
            assert abs(max(vel) - 90 / 127) < 1e-6 and max(m[0] for m in midi) == max(vel)
            assert max(m[1] for m in midi) == 1.0
            steps = [abs(b - a) for a, b in zip([0.0] + pressed, pressed)]
            assert max(steps) < 0.2                                       # soft: no hard edge
            assert pressed[-1] == 0.0 and vel[-1] == 0.0                  # and it lets go
            assert pressed.index(1.0) >= 6                                # eased in over ~0.2 s, not snapped
    # a held press then a release behaves as before
    v = Value(0.0, False)
    v.set(1.0, True, latch=True)
    for _ in range(20):
        v.step(DT)
    v.set(0.0, False, latch=True)
    v.step(DT)
    assert v.raw == 0.0 and v.pressed < 1.0 and not v.settled()


def test_quick_unplug_and_replug_reopens_the_device():
    """Unplugged and plugged back between two scans: the stale handle is noticed and the device opened
    again (it never shows online while it is dead)."""
    with Rig(enabled=["Fake Pads"]) as r:
        note = {"source": "midi", "device": None, "channel": None, "type": "note", "number": 40}
        r.bus.set_controls("p", [button(bind=note)])
        r.send("Fake Pads", 0x90, 40, 100)                                # held down ...
        assert r.tick(20)["controls"]["hit"][1] == 1.0
        assert r.tick()["midi"][(1, "note", 40)][1] == 1.0
        r.backend.unplug("Fake Pads")
        r.backend.plug("Fake Pads")                                       # ... and back before the next scan
        assert not r.send("Fake Pads", 0x90, 41, 100)                     # the old handle is dead
        r.bus.midi.rescan()
        assert r.backend.opens == ["Fake Pads", "Fake Pads"]
        assert {d["name"]: d["online"] for d in r.bus.midi.status()["devices"]}["Fake Pads"] is True
        assert r.send("Fake Pads", 0x90, 41, 100)
        snap = r.tick(20)                                                 # what it held down was let go
        assert snap["controls"]["hit"] == (0.0, 0.0, 0.0) and snap["midi"][(1, "note", 40)] == (0.0, 0.0)
        assert snap["midi"][(1, "note", 41)][1] == 1.0
        assert any("reconnected" in m for m in r.logs)
        # turning a device off lets go too, and a knob keeps its place
        r.bus.set_controls("p", [button(bind=note), fader("k", "Knob", bind={"source": "midi", "device": None,
                                                                         "channel": None, "type": "cc", "number": 3})])
        r.send("Fake Pads", 0x90, 40, 100, 0xB0, 3, 100)
        r.tick(20)
        r.bus.midi.set_enabled([])
        snap = r.tick(20)
        assert snap["controls"]["hit"][1] == 0.0 and snap["controls"]["k"][0] == 100 / 127


def test_learn_reports_a_failed_save_and_never_fires_the_action():
    class Failing(StubEngine):
        def learned(self, project, control, bind):
            raise OSError("disk full")

    with Rig() as r:
        r.bus.set_controls("p", [button(action={"do": "calm"})])
        r.bus.learn("p", "hit")
        r.bus.screen("pad", 4, down=True)                                 # the press that completes the Learn ...
        r.tick()
        assert r.bus.live()["learned"] is None                            # (reported once saved)
        r.bus.run_pending()
        assert r.eng.calm is True and not [c for c in r.eng.calls if c[0] == "calm"]    # ... toggles nothing
        ld = r.bus.live()["learned"]
        assert ld["control"] == "hit" and "error" not in ld
        r.bus.screen("pad", 4, down=False)
        r.bus.screen("pad", 4, down=True)                                 # the next press does
        r.tick()
        r.bus.run_pending()
        assert r.eng.calm is False
    with Rig() as r:
        r.eng = r.bus.engine = Failing()
        r.bus.set_controls("p", [button()])
        r.bus.learn("p", "hit")
        r.bus.screen("pad", 2, down=True)
        r.tick()
        r.bus.run_pending()
        ld = r.bus.live()["learned"]
        assert ld["control"] == "hit" and "disk full" in ld["error"]
        assert r.bus.controls["hit"].c["bind"] is None                    # not bound after all
        r.bus.screen("pad", 2, down=False)
        r.bus.screen("pad", 2, down=True)
        assert r.tick(20)["controls"]["hit"][1] == 0.0


def test_a_brightness_move_cut_short_is_saved():
    with Rig() as r:
        r.bus.set_controls("p", [fader(bind=SCREEN_F0, action={"do": "brightness"})])
        r.bus.screen("fader", 0, 0.2)
        r.tick(4)                                                         # moving, not settled
        reached = r.eng.brightness
        assert 20 < reached < 80
        r.eng.night = True                                                # Night begins mid-move
        r.tick()
        r.bus.run_pending()
        saves = [c for c in r.eng.calls if c[0] == "brightness" and not c[3]]
        assert saves == [("brightness", reached, "on-screen controller", False)]
    with Rig() as r:
        r.bus.set_controls("p", [fader(bind=SCREEN_F0, action={"do": "brightness"})])
        r.bus.screen("fader", 0, 0.2)
        r.tick(4)
        reached = r.eng.brightness
        r.bus.set_controls("q", [])                                       # another project goes on the lights
        r.tick()
        r.bus.run_pending()
        assert [c for c in r.eng.calls if not c[3]] == [("brightness", reached, "on-screen controller", False)]
    for reload in ([], [fader(bind=SCREEN_F0)], [button("dim", "Dim")]):  # removed, no longer brightness, other kind
        with Rig() as r:
            r.bus.set_controls("p", [fader(bind=SCREEN_F0, action={"do": "brightness"})])
            r.bus.screen("fader", 0, 0.2)
            r.tick(4)
            reached = r.eng.brightness
            assert 20 < reached < 80
            r.bus.set_controls("p", reload)                               # reloaded mid-move without it
            r.tick(40)
            r.clock.t += 1
            r.tick()
            r.bus.run_pending()
            assert [c for c in r.eng.calls if not c[3]] == [("brightness", reached, "on-screen controller", False)], reload
            assert r.eng.brightness == reached
    with Rig() as r:                                                      # still there: the move goes on, saved once
        r.bus.set_controls("p", [fader(bind=SCREEN_F0, action={"do": "brightness"})])
        r.bus.screen("fader", 0, 0.2)
        r.tick(4)
        r.bus.set_controls("p", [fader(bind=SCREEN_F0, action={"do": "brightness"}, default=0.5)])
        r.tick(40)
        r.clock.t += 1
        r.tick()
        r.bus.run_pending()
        assert [c for c in r.eng.calls if not c[3]] == [("brightness", 20, "on-screen controller", False)]
    with Rig() as r:                                                      # two brightness faders: last moved wins
        r.bus.set_controls("p", [fader(bind=SCREEN_F0, action={"do": "brightness"}),
                                 fader("b2", "B2", bind={"source": "screen", "type": "fader", "number": 1},
                                       action={"do": "brightness"})])
        r.bus.screen("fader", 0, 0.0)
        r.tick(3)
        r.bus.screen("fader", 1, 1.0)
        for _ in range(80):
            r.tick()
        r.clock.t += 1
        r.tick()
        r.bus.run_pending()
        assert r.eng.brightness == 100


def test_drain_is_bounded_per_frame_and_coalesces_knobs():
    with Rig(enabled=["Fake Faders"]) as r:
        r.bus.set_controls("p", [fader(bind={"source": "midi", "device": None, "channel": None, "type": "cc", "number": 1})])
        big = bytes([0xB0] + [1, 5] * 511 + [1])                          # running status: 511 messages in one
        r.bus.midi.sink("Fake Faders", big)
        t0 = time.perf_counter()
        got = r.bus.midi.drain()
        assert time.perf_counter() - t0 < 0.2
        assert len(got) == 1 and got[0][1]["value"] == 5                  # one knob, coalesced to its last value
        assert not r.bus.midi.pending and not r.bus.midi.queue
        # notes are never coalesced, and the cap leaves the rest for the next frame
        notes = bytes([0x90] + [36, 100, 36, 0] * 250)                    # 500 notes, twice
        r.bus.midi.sink("Fake Faders", notes)
        r.bus.midi.sink("Fake Faders", notes)
        first = r.bus.midi.drain()
        assert len(first) == controls.MAX_EVENTS and len(r.bus.midi.drain()) == 1000 - controls.MAX_EVENTS
        # a CC button's press and release both stay; a knob's run keeps only its last value
        evs = [("d", {"channel": 1, "type": "cc", "number": 9, "value": v, "on": v >= 64}, 0) for v in (10, 20, 100, 0, 5)]
        evs.insert(2, ("d", {"channel": 1, "type": "note", "number": 1, "value": 9, "on": True}, 0))
        out = [m["value"] if m["type"] == "cc" else "n" for _, m, _ in controls._coalesce(evs)]
        assert out == [20, "n", 100, 5]


def test_identically_named_devices_and_a_dead_winmm_handle():
    assert controls.unique_names(["X", "X", "X (2)"]) == ["X", "X (3)", "X (2)"]
    assert controls.unique_names(["X", "X", "X"]) == ["X", "X (2)", "X (3)"]
    if sys.platform != "win32":
        return
    dll = FakeWinmm(["nanoKONTROL2", "nanoKONTROL2"])
    b = controls.WinMMBackend(dll=dll)
    b.open("nanoKONTROL2", lambda n, d: None)
    b.open("nanoKONTROL2 (2)", lambda n, d: None)
    b.list()
    assert b.is_open("nanoKONTROL2") and b.is_open("nanoKONTROL2 (2)")
    iid1 = dll.opened[0][1]
    b._callback(None, controls.MIM_CLOSE, iid1, 0, 0)                     # Windows closed unit 1 (only a flag)
    assert not b.is_open("nanoKONTROL2") and b.is_open("nanoKONTROL2 (2)")
    dll.names = ["nanoKONTROL2"]                                          # unit 1 gone: unit 2 is now number 0
    dll.index = {dll.handle_of(1): 0}
    b.list()
    assert not b.is_open("nanoKONTROL2 (2)")                              # its number changed: reopened
    dll.invalid.add(dll.handle_of(1))
    assert not b.is_open("nanoKONTROL2 (2)")
    # one listing found fewer devices than the last: whatever was open may have been replugged at its
    # number (midiInGetID can't tell), so it is opened again
    dll2 = FakeWinmm(["A", "B"])
    b2 = controls.WinMMBackend(dll=dll2)
    b2.open("A", lambda n, d: None)
    b2.list()
    assert b2.is_open("A")
    dll2.names = ["A"]
    b2.list()
    dll2.names = ["A", "B"]
    b2.list()
    assert not b2.is_open("A")
    b2.close("A")
    b2.open("A", lambda n, d: None)
    assert b2.is_open("A")
    b.close("nanoKONTROL2")
    b.close("nanoKONTROL2 (2)")
    assert b.handles == {} and b.idents == {} and not b.dead
    assert b.is_open("never opened") is False


def test_play_and_calm_actions_on_press_only():
    with Rig(enabled=["Fake Pads"]) as r:
        midi = {"source": "midi", "device": None, "channel": None, "type": "note", "number": 36}
        r.bus.set_controls("p", [button(bind=midi, action={"do": "play", "fx": "my-glow"}),
                                 button("calm", "Calm", bind=SCREEN_P0, action={"do": "calm"}),
                                 button("gone", "Gone", bind={**SCREEN_P0, "number": 1}, action={"do": "play", "fx": "gone"})])
        r.send("Fake Pads", 0x90, 36, 100)
        r.tick()
        r.send("Fake Pads", 0x90, 36, 100)                                # held: no second play
        r.send("Fake Pads", 0x80, 36, 0)
        r.tick()
        r.send("Fake Pads", 0x90, 36, 1)
        r.tick()
        r.bus.run_pending()
        assert [c for c in r.eng.calls if c[0] == "play"] == [("play", "my-glow", "MIDI")] * 2
        for down in (True, False, True, False):
            r.bus.screen("pad", 0, down=down)
            r.tick()
        r.bus.run_pending()
        assert [c for c in r.eng.calls if c[0] == "calm"] == [("calm", False, "on-screen controller"),
                                                             ("calm", True, "on-screen controller")]
        r.bus.screen("pad", 1, down=True)                                 # a deleted effect: logged, nothing breaks
        r.tick()
        r.bus.run_pending()
        assert any("gone" in m for m in r.logs)
        r.eng.night = True
        r.bus.screen("pad", 0, down=False)
        r.tick()
        r.bus.screen("pad", 0, down=True)
        r.tick()
        r.bus.run_pending()
        assert len([c for c in r.eng.calls if c[0] == "calm"]) == 2      # never while Night is on


def test_show_actions_step_the_show_and_never_at_night():
    with Rig() as r:
        r.eng.show_action = lambda do, by=None: r.eng.calls.append(("show", do, by))
        r.bus.set_controls("p", [button("go", "GO", bind=SCREEN_P0, action={"do": "show_go"}),
                                 button("back", "Back", bind={**SCREEN_P0, "number": 1}, action={"do": "show_back"}),
                                 button("stop", "Stop", bind={**SCREEN_P0, "number": 2}, action={"do": "show_stop"})])
        for pad in (0, 0, 1, 2):
            r.bus.screen("pad", pad, down=True)
            r.tick()
            r.bus.screen("pad", pad, down=False)
            r.tick()
        r.bus.run_pending()
        assert [c for c in r.eng.calls if c[0] == "show"] == [
            ("show", "show_go", "on-screen controller"), ("show", "show_go", "on-screen controller"),
            ("show", "show_back", "on-screen controller"), ("show", "show_stop", "on-screen controller")]
        r.eng.night = True                                                # Night: blocked, and said why
        r.bus.screen("pad", 0, down=True)
        r.tick()
        r.bus.run_pending()
        assert len([c for c in r.eng.calls if c[0] == "show"]) == 4
        assert r.bus.live()["blocked"]["control"] == "go" and r.bus.live()["blocked"]["reason"] == "night"
        r.eng.night = False
        del r.eng.show_action                                             # an engine without shows: nothing breaks
        r.bus.screen("pad", 0, down=False)
        r.tick()
        r.bus.screen("pad", 0, down=True)
        r.tick()
        r.bus.run_pending()


def test_actions_run_on_a_worker_not_the_render_loop():
    with Rig() as r:
        slow = []
        r.eng.play_fx = lambda fid, by=None: (time.sleep(0.3), slow.append(fid))
        r.bus.set_controls("p", [button(bind=SCREEN_P0, action={"do": "play", "fx": "x"})])
        r.bus.screen("pad", 0, down=True)
        t0 = time.perf_counter()
        r.tick()
        assert time.perf_counter() - t0 < 0.1                             # the frame didn't wait for it
        for _ in range(100):
            if slow:
                break
            time.sleep(0.01)
        assert slow == ["x"]


def test_fake_device_unplug_and_plug_back():
    with Rig(enabled=["Fake Faders"]) as r:
        r.bus.set_controls("p", [fader(bind={"source": "midi", "device": "Fake Faders", "channel": 1, "type": "cc",
                                             "number": 1})])
        r.backend.unplug("Fake Faders")
        assert not r.send("Fake Faders", 0xB0, 1, 127)
        r.bus.midi.rescan()
        st = {d["name"]: d for d in r.bus.midi.status()["devices"]}
        assert st["Fake Faders"]["online"] is False and st["Fake Faders"]["enabled"] is True
        assert "Fake Faders" not in r.bus.midi.opened
        r.bus.midi.rescan()                                               # still gone: nothing breaks
        r.backend.plug("Fake Faders")
        r.bus.midi.rescan()
        assert r.backend.opens == ["Fake Faders", "Fake Faders"]
        assert {d["name"]: d["online"] for d in r.bus.midi.status()["devices"]}["Fake Faders"] is True
        r.send("Fake Faders", 0xB0, 1, 127)
        assert r.tick(20)["controls"]["dim"][0] == 1.0
        # the watcher thread finds it again by itself
        old = controls.RESCAN_ON
        controls.RESCAN_ON = 0.05
        try:
            r.bus.midi.start()
            r.backend.unplug("Fake Faders")
            for _ in range(100):
                if "Fake Faders" not in r.bus.midi.opened:
                    break
                time.sleep(0.01)
            assert "Fake Faders" not in r.bus.midi.opened
            r.backend.plug("Fake Faders")
            for _ in range(100):
                if "Fake Faders" in r.bus.midi.opened:
                    break
                time.sleep(0.01)
            assert "Fake Faders" in r.bus.midi.opened
        finally:
            controls.RESCAN_ON = old
            r.bus.midi._running = False


def test_the_watcher_scans_fast_only_while_a_device_is_on():
    """While a device is turned on, the watcher scans every 0.5 s, so a quick replug is back within about
    a second by itself; with nothing turned on (the office without MIDI) it lists nothing at all."""
    class Counting(FakeBackend):
        def __init__(self):
            super().__init__()
            self.lists = 0

        def list(self):
            self.lists += 1
            return super().list()

    assert controls.RESCAN_ON == 0.5 and controls.RESCAN_EVERY == 2.0
    root = tempfile.mkdtemp(prefix="rl-ctl-")
    try:
        idle = Bus(root, engine=StubEngine(), backend=Counting(), log=lambda m: None)
        idle.midi.start()
        busy = Bus(root, engine=StubEngine(), backend=Counting(), log=lambda m: None)
        busy.midi.set_enabled(["Fake Pads"])
        os.remove(os.path.join(root, "midi.json"))                       # (idle reads nothing from it now)
        base = busy.midi.backend.lists
        busy.midi.start()
        busy.midi.backend.unplug("Fake Pads")
        busy.midi.backend.plug("Fake Pads")                               # a quick replug, between two scans
        t0 = time.monotonic()
        while time.monotonic() - t0 < 1.5 and busy.midi.backend.opens.count("Fake Pads") < 2:
            time.sleep(0.02)
        took = time.monotonic() - t0
        assert busy.midi.backend.opens.count("Fake Pads") == 2 and took < 1.0, took   # back by itself
        time.sleep(1.1)
        assert busy.midi.backend.lists - base >= 3                        # every 0.5 s (2 s would be 1)
        assert idle.midi.backend.lists == 0 and idle.midi.backend.opens == []
    finally:
        for b in ("idle", "busy"):
            if b in locals():
                locals()[b].midi.shutdown()
        shutil.rmtree(root, ignore_errors=True)


def test_no_device_is_listed_or_opened_until_turned_on():
    class Counting(FakeBackend):
        def __init__(self):
            super().__init__()
            self.lists = 0

        def list(self):
            self.lists += 1
            return super().list()

    root = tempfile.mkdtemp(prefix="rl-ctl-")
    try:
        b = Counting()
        bus = Bus(root, engine=StubEngine(), backend=b, log=lambda m: None)
        bus.set_controls("office", [])
        for _ in range(5):
            bus.tick(DT)
        bus.live()
        assert b.lists == 0 and b.opens == [] and not os.path.exists(os.path.join(root, "midi.json"))
        bus.midi.ask()                                                    # Inputs looks: listed, still not opened
        assert b.lists == 1 and b.opens == []
        bus.midi.set_enabled(["Fake Pads"])
        assert b.opens == ["Fake Pads"]
        assert json.load(open(os.path.join(root, "midi.json"), encoding="utf-8")) == {"enabled": ["Fake Pads"]}
        bus2 = Bus(root, engine=StubEngine(), backend=Counting(), log=lambda m: None)   # remembered per computer
        assert bus2.midi.enabled == ["Fake Pads"]
        bus.midi.set_enabled([])
        assert not os.path.exists(os.path.join(root, "midi.json")) and "Fake Pads" not in bus.midi.opened
        for bad in ("Fake Pads", [1], [""], ["x" * 65], ["a"] * 40, None, ["  "]):
            try:
                bus.midi.set_enabled(bad)
            except ValueError:
                continue
            raise AssertionError(bad)
        open(os.path.join(root, "midi.json"), "w").write('{"enabled": [1, "ok", {"x": 1}], "junk": NaN}')
        assert Midi(root, FakeBackend()).enabled == []                    # a broken file: nothing on
        open(os.path.join(root, "midi.json"), "w").write('{"enabled": [1, "ok"]}')
        assert Midi(root, FakeBackend()).enabled == ["ok"]
    finally:
        shutil.rmtree(root, ignore_errors=True)


def test_a_failing_device_is_offline_never_a_crash():
    class Broken(FakeBackend):
        def open(self, name, sink):
            raise OSError("in use by another program")

    class Exploding(FakeBackend):
        def list(self):
            raise RuntimeError("driver crashed")

    root = tempfile.mkdtemp(prefix="rl-ctl-")
    try:
        logs = []
        bus = Bus(root, engine=StubEngine(), backend=Broken(), log=logs.append)
        bus.midi.set_enabled(["Fake Faders"])
        bus.midi.rescan()
        bus.midi.rescan()
        d = {x["name"]: x for x in bus.midi.status()["devices"]}["Fake Faders"]
        assert d["online"] is False and d["enabled"] and "in use" in d["error"]
        assert sum("couldn't open" in m for m in logs) == 1               # logged once, not every 2 s
        bus = Bus(root, engine=StubEngine(), backend=Exploding(), log=logs.append)
        bus.midi.rescan()
        assert bus.midi.status()["devices"] == [{"name": "Fake Faders", "online": False, "enabled": True, "activity": None,
                                                 "profile": None, "output": "Fake Faders"}]
        none = Bus(root, engine=StubEngine(), backend=None, log=logs.append)
        assert none.midi.status() == {"supported": False, "backend": None, "devices": [], "recent": [], "outputs": []}
        none.midi.rescan()
        none.midi.start()
        none.tick(DT)
    finally:
        shutil.rmtree(root, ignore_errors=True)


def test_floods_and_hostile_input_are_bounded():
    with Rig(enabled=["Fake Faders"]) as r:
        r.bus.set_controls("p", [fader(bind={"source": "midi", "device": None, "channel": None, "type": "cc", "number": 1})])
        for i in range(controls.MAX_QUEUE * 2):
            r.backend.send("Fake Faders", bytes([0xB0, i % 128, 5]))
        assert len(r.bus.midi.queue) == controls.MAX_QUEUE
        t0 = time.perf_counter()
        r.tick(3)
        assert time.perf_counter() - t0 < 0.5 and len(r.bus.midi_vals) <= controls.MAX_MIDI_KEYS
        for junk in (b"", b"\xff" * 5000, bytes(range(256)), b"\xb0"):
            r.backend.send("Fake Faders", junk)
        r.bus.midi.queue.append(("Fake Faders", object(), 0.0))           # not even bytes
        r.bus.midi.queue.append(("Not open", bytes([0xB0, 1, 127]), 0.0))
        r.tick(2)
        r.bus.engine = None                                               # a broken engine: tick never raises
        r.bus.controls["dim"].c["action"] = {"do": "brightness"}
        r.bus.screen("fader", 0, 1)
        r.tick(2)


def test_defaults_snapshot():
    snap = controls.defaults_snapshot([fader(default=0.7), button(), {"x": 1}, "junk", {"id": "n", "default": "x"}])
    assert snap == {"controls": {"dim": (0.7, 1.0, 0.7), "hit": (0.0, 0.0, 0.0), "n": (0.0, 0.0, 0.0)}, "midi": {}}
    assert controls.defaults_snapshot(None) == {"controls": {}, "midi": {}}


# ------------------------------------------------------------------ winmm ----
class FakeWinmm:
    """Stands in for winmm.dll: two devices with the same name, nothing is opened for real."""

    def __init__(self, names):
        self.names = names
        self.opened = []
        self.index = {}                                                   # handle -> device number (default: as opened)
        self.invalid = set()

    def handle_of(self, k):
        return 100 + k

    def midiInGetID(self, h, pid):
        hv = getattr(h, "value", h)
        if hv in self.invalid:
            return 5                                                      # MMSYSERR_INVALHANDLE
        pid._obj.value = self.index.get(hv, self.opened[hv - 100][0])
        return 0

    def midiInGetNumDevs(self):
        return len(self.names)

    def midiInGetDevCapsW(self, i, pcaps, size):
        assert size == ctypes.sizeof(controls.MIDIINCAPSW)
        caps = pcaps._obj
        caps.szPname = self.names[i]
        caps.wMid, caps.wPid = 1, 2
        return 0

    def midiInOpen(self, ph, idx, cb, inst, flags):
        assert flags == controls.CALLBACK_FUNCTION
        ph._obj.value = self.handle_of(len(self.opened))
        self.opened.append((idx, inst))
        return 4 if self.names[idx] == "Busy" else 0

    def midiInStart(self, h):
        return 0

    def midiInStop(self, h):
        return 0

    def midiInReset(self, h):
        return 0

    def midiInClose(self, h):
        return 0


def test_winmm_struct_names_and_callback():
    assert ctypes.sizeof(controls.MIDIINCAPSW) == 76                       # WORD, WORD, UINT, WCHAR[32], DWORD
    assert [f[0] for f in controls.MIDIINCAPSW._fields_] == ["wMid", "wPid", "vDriverVersion", "szPname", "dwSupport"]
    assert controls.CALLBACK_FUNCTION == 0x30000 and controls.MIM_DATA == 0x3C3
    dll = FakeWinmm(["nanoKONTROL2", "nanoKONTROL2", "Busy", "x" * 31])
    b = controls.WinMMBackend(dll=dll)
    assert b.device_names() == ["nanoKONTROL2", "nanoKONTROL2 (2)", "Busy", "x" * 31]
    got = []
    if sys.platform == "win32":
        b.open("nanoKONTROL2 (2)", lambda name, data: got.append((name, data)))
        assert dll.opened[0][0] == 1
        iid = dll.opened[0][1]
        b._callback(None, controls.MIM_DATA, iid, 0xB0 | 7 << 8 | 99 << 16, 0)
        b._callback(None, 0x3C1, iid, 0, 0)                                # MIM_OPEN: ignored
        b._callback(None, controls.MIM_DATA, 999, 0xB0, 0)                 # an unknown instance: ignored
        assert got == [("nanoKONTROL2 (2)", bytes([0xB0, 7, 99]))]
        try:
            b.open("Busy", lambda n, d: None)
        except OSError as e:
            assert "midiInOpen error 4" in str(e)
        else:
            raise AssertionError("a busy device opened")
        try:
            b.open("Unplugged", lambda n, d: None)
        except OSError as e:
            assert "isn't connected" in str(e)
        b.close("nanoKONTROL2 (2)")
        b.close("never opened")
        assert b.handles == {} and controls.MIDIINPROC is not None
    assert controls.unique_names(["", "a\nb", "a b"]) == ["MIDI device", "a b", "a b (2)"]


def test_make_backend_follows_the_environment():
    old = os.environ.get("ROOMLIGHTS_FAKE_MIDI")
    try:
        os.environ["ROOMLIGHTS_FAKE_MIDI"] = "1"
        assert isinstance(controls.make_backend(), FakeBackend)
        os.environ["ROOMLIGHTS_FAKE_MIDI"] = "0"
        b = controls.make_backend()
        assert (isinstance(b, controls.WinMMBackend) if sys.platform == "win32" else b is None)
        assert b is None or b.dll is None                                 # nothing loaded or listed yet
    finally:
        if old is None:
            os.environ.pop("ROOMLIGHTS_FAKE_MIDI", None)
        else:
            os.environ["ROOMLIGHTS_FAKE_MIDI"] = old


# ------------------------------------------------------------------ MIDI out ----
PAD = {"source": "midi", "device": "Fake Pads", "channel": 10, "type": "note", "number": 36}


def _outs(r, *names):
    """Outputs on, sent by hand (no thread): returns step() -> the messages sent, the clock moved on 25 ms."""
    out = r.bus.midi.out
    out.clock, out._run = r.clock, lambda: None
    r.bus.midi.set_outputs({n: True for n in names})

    def step(n=1):
        r.backend.got.clear()
        for _ in range(n):
            r.clock.t += 0.025
            out.step()
        return [(name, tuple(d)) for name, d in r.backend.got]
    return out, step


def test_a_pad_lights_up_and_a_fader_echoes_its_cc():
    with Rig(enabled=["Fake Pads", "Fake Faders"]) as r:
        r.bus.set_controls("p", [button(bind=PAD), fader(bind={"source": "midi", "device": None, "channel": None, "type": "cc", "number": 7})])
        out, step = _outs(r, "Fake Pads", "Fake Faders")
        assert step() == [("Fake Pads", (0x99, 36, 0))]                   # everything once; nobody has moved the fader yet
        assert step(10) == []                                            # then only changes
        r.send("Fake Pads", 0x99, 36, 100)
        r.tick()
        assert step() == [("Fake Pads", (0x99, 36, 127))]
        r.send("Fake Pads", 0x89, 36, 0)
        r.tick(20)
        assert step() == [("Fake Pads", (0x99, 36, 0))]
        r.send("Fake Faders", 0xB2, 7, 90)                               # (any device, any channel: back where it came from)
        r.tick(30)
        assert step() == [("Fake Faders", (0xB2, 7, 90))]


def test_pads_show_what_their_action_does():
    with Rig() as r:
        r.eng.calm, r.eng._fx_now = False, lambda: "glow"
        r.bus.set_controls("p", [button(bind=PAD, action={"do": "calm"}),
                                 button("b", "B", {**PAD, "number": 37}, {"do": "play", "fx": "glow"}),
                                 button("c", "C", {**PAD, "type": "cc", "number": 38}, {"do": "play", "fx": "rain"})])
        out, step = _outs(r, "Fake Pads")
        assert dict((d[:2], d[2]) for _, d in step()) == {(0x99, 36): 0, (0x99, 37): 127, (0xB9, 38): 0}
        r.eng.calm, r.eng._fx_now = True, lambda: "rain"
        assert dict((d[:2], d[2]) for _, d in step()) == {(0x99, 36): 127, (0x99, 37): 0, (0xB9, 38): 127}
        r.bus.set_controls("q", [])                                      # another project: the pads go out
        assert {d for _, d in step()} == {(0x99, 36, 0), (0xB9, 38, 0)}
        r.bus.set_controls("p", [button(bind=PAD, action={"do": "calm"})])
        assert step() == [("Fake Pads", (0x99, 36, 127))]
        r.bus.feedback = False                                           # turned off in the project's outputs
        assert step() == [("Fake Pads", (0x99, 36, 0))] and step(5) == []
        r.bus.feedback = True
        step()
        r.backend.got.clear()
        r.bus.midi.set_outputs({"Fake Pads": False})                     # turned off: dark first, then closed
        assert list(r.backend.got) == [("Fake Pads", b"\x99\x24\x00")] and not r.backend.outs_open


def test_cue_messages():
    with Rig() as r:
        out, step = _outs(r, "Fake Pads")
        cue = r.bus.midi.cue
        cue("Fake Pads", {"type": "note", "channel": 1, "number": "cue"}, 3)
        cue("Fake Pads", {"type": "program", "channel": 16, "number": 9}, 3)
        cue("Fake Pads", {"type": "cc", "channel": 2, "number": 20}, 3)
        cue("Fake Faders", {"type": "note", "channel": 1, "number": 5}, 3)               # (an output that is off)
        cue("Fake Pads", {"type": "note", "channel": 1, "number": "cue"}, 128)           # (no such MIDI note)
        assert [d for _, d in step()] == [(0x90, 3, 127), (0xCF, 9), (0xB1, 20, 127)]
        assert step(2) == [] and [d for _, d in step(3)] == [(0x90, 3, 0), (0xB1, 20, 0)]


def test_midi_out_rate_and_cues_first():
    with Rig() as r:
        vals = [0]
        out, step = _outs(r, "Fake Pads")
        out.feedback = lambda: {"Fake Pads": {(0xB0, n): (vals[0] % 128, False) for n in range(60)}}
        sent = []
        for k in range(400):                                             # 60 faders that all move all the time
            vals[0] += 1
            if k == 200:
                r.bus.midi.cue("Fake Pads", {"type": "program", "channel": 1, "number": 1}, 0)
            sent += [(r.clock.t, d, k) for _, d in step()]
        at = [t for t, _, _ in sent]
        assert max(sum(t <= u < t + 1 for u in at) for t in at) <= 50
        assert len({d[1] for _, d, _ in sent if d[0] == 0xB0}) == 60     # every fader gets its turn
        assert next(k for _, d, k in sent if d[0] == 0xC0) - 200 <= 42   # (the next free place)


def test_outputs_come_back_by_name_and_are_remembered():
    with Rig() as r:
        b = r.backend
        r.bus.set_controls("p", [button(bind=PAD)])
        r.bus.midi.rescan()
        assert r.bus.midi.out.online == set() and not b.out_opens        # not even listed until asked
        out, step = _outs(r, "Fake Pads")
        assert json.loads((Path(r.root) / "midi.json").read_text()) == {"enabled": [], "outputs": ["Fake Pads"]}
        step()
        b.out_plug("Fake Pads", False)
        step()                                                           # (a send that fails is said, not raised)
        r.bus.midi.rescan()
        assert {p["name"]: p["status"] for p in r.bus.midi.status()["outputs"]} == {"Fake Faders": "ok", "Fake Pads": "missing"}
        assert r.bus.midi.out_status(["Fake Pads", "Other"]) == [{"port": "Fake Pads", "on": True, "mps": 1, "status": "missing"},
                                                                  {"port": "Other", "on": False, "mps": 0, "status": "missing"}]
        b.out_plug("Fake Pads")
        r.bus.midi.rescan()
        assert step() == [("Fake Pads", (0x99, 36, 0))] and r.bus.midi.status()["outputs"][1]["status"] == "ok"
        b.out_plug("Fake Pads", False)                                   # out and in again between two scans
        b.out_plug("Fake Pads")
        r.bus.midi.rescan()
        assert step() == [("Fake Pads", (0x99, 36, 0))]
        r.bus.midi.set_enabled(["Fake Faders"])
        assert json.loads((Path(r.root) / "midi.json").read_text()) == {"enabled": ["Fake Faders"], "outputs": ["Fake Pads"]}
        r.bus.midi.set_outputs({"Fake Pads": False})
        assert json.loads((Path(r.root) / "midi.json").read_text()) == {"enabled": ["Fake Faders"]}     # (as it always was)
        r.bus.midi.set_enabled([])
        assert not (Path(r.root) / "midi.json").exists()
        for bad in (None, [], {"x": 1}, {"": True}, {"x" * 65: True}, {f"n{k}": True for k in range(33)}):
            try:
                r.bus.midi.set_outputs(bad)
            except ValueError:
                continue
            raise AssertionError(bad)


def test_a_virtual_cable_never_presses_its_own_pad():
    with Rig(enabled=["Fake Pads"]) as r:
        r.eng.calm = False
        r.bus.set_controls("p", [button(bind=PAD, action={"do": "calm"})])
        out, step = _outs(r, "Fake Pads")
        out.sent_hook = lambda name, data: r.backend.send(name, data)    # what goes out comes straight back in
        step()
        for k in range(3):
            r.send("Fake Pads", 0x99, 36, 100)
            r.tick()
            step()
            r.send("Fake Pads", 0x99, 36, 0)
            for _ in range(40):
                r.tick()
                r.bus.run_pending()
                step()
            assert r.eng.calm is (k % 2 == 0)                            # one press, one toggle
        for k in range(1, 4):                                            # let go before the pad lights up: "on" comes back
            r.send("Fake Pads", 0x99, 36, 100)
            r.send("Fake Pads", 0x99, 36, 0)
            for _ in range(60):
                r.tick()
                r.bus.run_pending()
                step()
            assert r.eng.calm is (k % 2 == 0)


def test_a_flood_of_cues_leaves_no_note_on():
    with Rig() as r:
        out, step = _outs(r, "Fake Pads")
        got = []
        for k in range(400):                                             # 10 s of cues, far more than MIDI can take
            for n in range(5):
                r.bus.midi.cue("Fake Pads", {"type": "note", "channel": 1, "number": (k * 5 + n) % 128}, 0)
            got += [(r.clock.t, d) for _, d in step()]
        r.bus.midi.out.stop_cues()                                       # the show stops: what waits is dropped
        n = sum(d[2] > 0 for _, d in got)
        for _ in range(200):
            got += [(r.clock.t, d) for _, d in step()]
        assert sum(d[2] > 0 for _, d in got) == n > 100
        on = {}
        for _, d in got:
            on[d[1]] = d[2]
        assert not any(on.values()) and sum(d[2] == 0 for _, d in got) == n      # every note that was sent ended
        r.bus.midi.cue("Fake Pads", {"type": "note", "channel": 1, "number": 1}, 0)
        assert [d for _, d in step()] == [(0x90, 1, 127)]
        r.bus.midi.set_outputs({"Fake Pads": False})                     # closed while a note sounds: ended first
        assert r.backend.got[-1] == ("Fake Pads", b"\x90\x01\x00")


def test_an_output_that_comes_back_gets_no_old_cues():
    with Rig() as r:
        out, step = _outs(r, "Fake Pads", "Later")
        msg = {"type": "program", "channel": 1, "number": "cue"}
        for name in ("Fake Pads", "Later"):                              # (unplugged and back; plugged in for the first time)
            r.bus.midi.cue(name, msg, 1)                                 # one still waits when it goes
            if name == "Fake Pads":
                r.backend.out_plug(name, False)
            r.bus.midi.rescan()
            for k in range(2, 40):
                r.bus.midi.cue(name, msg, k)
            r.clock.t += 0.1
            r.backend.out_plug(name)
            r.bus.midi.rescan()
            assert step(10) == []
            r.bus.midi.cue(name, msg, 40)
            assert step() == [(name, (0xC0, 40))]
        r.bus.midi.cue("Later", msg, 41)
        r.clock.t += 2                                                   # (a driver that hung: the cue is too old now)
        assert step(5) == []


def test_many_rescans_at_once():
    with Rig() as r:
        out, errors, end = r.bus.midi.out, [], time.time() + 0.5
        old = sys.getswitchinterval()
        sys.setswitchinterval(1e-6)

        def scan():
            while time.time() < end:
                try:
                    out.rescan(look=True)
                except Exception as e:
                    errors.append(repr(e))
        ts = [threading.Thread(target=scan) for _ in range(6)]
        for t in ts:
            t.start()
        for t in ts:
            t.join()
        sys.setswitchinterval(old)
        assert not errors, errors[:2]


def test_a_driver_that_hangs_holds_up_nothing_else():
    gate = threading.Event()
    with Rig(enabled=["Fake Faders"]) as r:
        out, step = _outs(r, "Fake Pads")
        real, r.backend.out_send = r.backend.out_send, lambda name, data: gate.wait(20)
        r.bus.midi.cue("Fake Pads", {"type": "program", "channel": 1, "number": 1}, 0)
        th = threading.Thread(target=step, daemon=True)
        th.start()
        time.sleep(0.1)
        t0 = time.perf_counter()
        assert out.live() and r.bus.midi.status()["outputs"] and r.bus.snap is not None
        assert time.perf_counter() - t0 < 0.1
        r.bus.midi.rescan()                                              # (the inputs are still looked after)
        assert "Fake Faders" in r.bus.midi.opened and time.perf_counter() - t0 < 2.5
        old, controls.HUNG = controls.HUNG, 0.1
        try:
            assert out.live()[0]["status"] == "error"
            t0 = time.perf_counter()
            r.bus.midi.out.shutdown()
            assert time.perf_counter() - t0 < 2.5
        finally:
            controls.HUNG, r.backend.out_send = old, real
            gate.set()
            th.join(2)
        assert out.live()[0]["status"] != "error"


def test_winmm_outputs_with_a_stand_in_dll():
    if sys.platform != "win32":
        return

    class Dll:
        names, rc, sent, closed = ["Synth", "Pads", "Pads"], 0, [], []

        def midiOutGetNumDevs(self):
            return len(self.names)

        def midiOutGetDevCapsW(self, i, caps, size):
            caps._obj.szPname, caps._obj.wMid = self.names[i], 5
            return 0

        def midiOutOpen(self, h, i, *a):
            h._obj.value = 100 + i
            return self.rc

        def midiOutShortMsg(self, h, msg):
            self.sent.append((h.value, msg))
            return self.rc

        def midiOutClose(self, h):
            self.closed.append(h.value)
            return 0
    d = Dll()
    b = controls.WinMMBackend(dll=d)
    assert b.out_list() == ["Synth", "Pads", "Pads (2)"]
    b.out_open("Pads (2)")
    b.out_send("Pads (2)", bytes([0x99, 36, 127]))
    b.out_send("Pads (2)", bytes([0xC1, 5]))
    assert d.sent == [(102, 0x7F2499), (102, 0x05C1)] and b.out_is_open("Pads (2)")
    d.names = ["Synth", "Pads"]
    b.out_list()
    assert not b.out_is_open("Pads (2)")
    d.names = ["Synth", "Pads", "Pads"]
    b.out_list()
    assert not b.out_is_open("Pads (2)")                                 # (plugged back: the old handle is dead)
    b.shutdown()
    assert d.closed == [102]
    d.rc = 4
    try:
        b.out_open("Synth")
        raise AssertionError("opened")
    except OSError as e:
        assert "Synth" in str(e)


if __name__ == "__main__":
    tests = [(k, v) for k, v in list(globals().items()) if k.startswith("test_") and callable(v)]
    failed = 0
    for name, fn in tests:
        t0 = time.perf_counter()
        try:
            fn()
            print(f"ok    {name}  ({(time.perf_counter() - t0) * 1000:.0f} ms)")
        except Exception:
            failed += 1
            print(f"FAIL  {name}")
            traceback.print_exc()
    print(f"\n{len(tests) - failed}/{len(tests)} passed")
    sys.exit(1 if failed else 0)
