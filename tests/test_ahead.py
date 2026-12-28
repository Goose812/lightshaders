"""Ahead in the dark (ahead.py): dark heads go to their next cue. Every frame is made here, on a made-up clock, by the same code as
the lights' (Desk, Stack, Paint, PixelPlan.fill), and the bytes are looked at.   python -s tests/test_ahead.py

    --bytes ROOT: what lists without the option send, by the code in ROOT, as one checksum (test_as_in_0_17_0)."""

import hashlib
import io
import os
import random
import subprocess
import sys
import tarfile
import tempfile
import time
import traceback
import types
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = Path(sys.argv[2]) if sys.argv[1:2] == ["--bytes"] else HERE.parent
sys.path[:0] = [str(HERE), str(ROOT)]
import limits  # noqa: E402
import outputs  # noqa: E402
import playback  # noqa: E402
import programmer  # noqa: E402
import scenes  # noqa: E402
import tracks  # noqa: E402
from projects import ProjectError  # noqa: E402

DT = 0.025
FINE = [{"attr": a, **more} for a in ("pan", "tilt") for more in ({}, {"fine": True})]
BLACKOUT = {"attr": "gobo", "ranges": [{"from": 0, "to": 15, "kind": "slot", "name": "Open"}, {"from": 16, "to": 31, "kind": "slot", "name": "G"},
                                       {"from": 32, "to": 47, "kind": "closed", "name": "Blackout"}]}
OWN = [{"id": "c-wash", "name": "Wash", "cells": 1, "channels": FINE + ["dimmer", "fine:dimmer", "red", "green", "blue", {"attr": "zoom"}]},
       {"id": "c-shut", "name": "Shutter only", "cells": 1, "channels": FINE + [{"attr": "shutter", "ranges": [{"from": 0, "to": 9, "kind": "closed", "name": "C"}, {"from": 10, "to": 255, "kind": "open", "name": "O"}]}]},
       {"id": "c-gobo", "name": "Gobo only", "cells": 1, "channels": FINE + [BLACKOUT]},
       {"id": "c-bare", "name": "Always lit", "cells": 1, "channels": FINE + [{"attr": "iris"}]},
       {"id": "c-reset", "name": "A reset on pan", "cells": 1, "channels": [{"attr": "pan", "ranges": [{"from": 250, "to": 255, "kind": "other", "name": "Reset"}]}, {"attr": "pan", "fine": True},
                                                                          {"attr": "tilt"}, "dimmer", "red", "green", "blue"]},
       {"id": "c-slow", "name": "A speed channel", "cells": 1, "channels": [{"attr": "pan"}, {"attr": "pan", "fine": True}, {"attr": "tilt"}, {"attr": "pan_tilt_speed"}, "dimmer", "red", "green", "blue"]}]
KINDS = ("spot8", "c-wash", "c-shut", "c-gobo", "c-bare")
CH = {p["id"]: p["channels"] for p in list(outputs.BUILTIN) + OWN}


class Eng:
    """What programmer.Desk and playback.Player need of the engine, and a frame of its loop."""

    def __init__(self, stage):
        self.project, self.calm, self.plays, self.pages, self.paints, self.moves, self.aims, self.aimer = "p", False, {}, {}, {}, None, None, None
        self.people = types.SimpleNamespace(tracked=lambda: stage.seen)
        self.store = types.SimpleNamespace(looks=lambda pid: stage.doc, pace=lambda: None)
        self.desk = self.tape = None

    look_on = property(lambda self: {pid: p["look"] for pid, ps in self.plays.items() for p in ps if p["key"] == "look"})

    def _bump(self, *a, **kw):
        pass

    def set_moves(self, m):
        self.moves = m

    def set_paint(self, which, target, fade):
        p = self.paints.get(which) or programmer.Paint()
        p.set(target, fade)
        self.paints = {k: q for k in ("look", "desk") if (q := p if k == which else self.paints.get(k)) is not None}

    def set_stack(self, plays, fade, gone=None, key=None):
        st = self.paints.get("look") or playback.Stack(soft=key is None)
        st.set(plays, fade, gone, key)
        self.paints = {"look": st, **{k: p for k, p in self.paints.items() if k == "desk"}}


class Stage:
    """A room of heads of each kind in KINDS, `each` of them, over a made-up effect (under: {head: colour}); everything on one clock."""

    def __init__(self, each=1, calm=False, kinds=KINDS, values=None):
        self.now, self.seen, self.under, self.guard, self.lit_off, self.flashes = 100.0, [], {}, None, False, ()
        self.kinds = [k for _ in range(each) for k in kinds]
        self.macs = [f"m{i}" for i in range(len(self.kinds))]
        devs, ch, uni = [], 1, 0
        for i, k in enumerate(self.kinds):
            if ch > 480:
                ch, uni = 1, uni + 1
            fx = {"profile": k, "channels": CH[k], "cells": 1, "values": (values or {}).get(i, {})}
            devs.append({"mac": self.macs[i], "name": f"H{i}", "strips": [1], "universe": f"u-{uni}", "channel": ch, "fixture": fx})
            ch += outputs.width(devs[-1])
        unis = [{"id": f"u-{u}", "name": f"U{u}", "outputs": [{"protocol": "artnet", "ip": "192.168.1.9", "universe": u}]} for u in range(uni + 1)]
        self.data = {"devices": devs, "fixtures": OWN, "layout": {"tubes": [{"mac": m, "output": 1} for m in self.macs], "room": {"height": 4}}}
        self.pos = [np.array([[0.7 * i, 0.4 * (i % 5), 0.3]]) for i in range(len(devs))]
        self.doc = {"palettes": [], "looks": [], "lists": [], "pages": []}
        self.eng = Eng(self)
        self.eng.calm = calm
        self.desk = self.eng.desk = programmer.Desk(lambda: self.eng, lambda pid: (self.data, self.pos), self.fail, lambda: self.now)
        self.play = self.desk.player
        self.play._run = lambda: None                         # (the test is its thread)
        self.plan = outputs.PixelPlan([(d, i) for i, d in enumerate(devs)], unis, profiles=[p["id"] for p in OWN])
        assert not any(d["error"] for d in self.plan.devices), [d["error"] for d in self.plan.devices]
        self.at = [dev["idx"][0] for dev in self.plan.devices]
        self.fx = [dev["fx"] for dev in self.plan.devices]

    def fail(self, msg):
        raise AssertionError(msg)

    def look(self, name, *items):
        """items: (head, {what})"""
        self.save(looks=[x for x in self.doc["looks"] if x["id"] != name] + [programmer.clean_look(
            {"id": name, "name": name, "fade": 0, "items": [{"mac": self.macs[i], "output": 1, **it} for i, it in items]})])

    def list(self, name, *cues, **more):
        """cues: (look, fade) or (look, fade, after)"""
        raw = {"id": name, "name": name, "cues": [{"id": f"{name}{i}", "look": c[0], "fade": c[1], **({"after": c[2]} if len(c) > 2 else {})}
                                                  for i, c in enumerate(cues, 1)], **more}
        self.save(lists=[x for x in self.doc["lists"] if x["id"] != name] + [playback.clean_list(raw)])

    def save(self, **parts):
        self.doc = {**self.doc, **parts}
        self.desk.refresh("p")

    def go(self, name, **kw):
        self.play.pressed.clear()
        return self.play.go("p", {"list": name}, **kw)

    def hand(self, *items, live=True):
        self.desk.desks["p"] = {**self.desk._desk("p"), "items": programmer.clean_items([{"mac": self.macs[i], "output": 1, **it} for i, it in items])}
        self.desk.live = "p" if live else None
        self.desk.refresh("p")

    def frame(self):
        self.now += DT
        if self.play.due or self.play.crossed or self.play.think or getattr(self.desk, "ask", None):
            for _ in range(60):                               # (the playback thread's turns)
                self.play.turn()
                if not self.play.think:
                    break
        n = len(self.macs)
        base = np.zeros((n, 3))
        for i, c in self.under.items():
            base[i] = c
        frames, e = [base[i:i + 1] for i in range(n)], self.eng
        for k, p in list(e.paints.items()):
            if k == "look":
                p.rate = 1 / (playback.LEVEL_TIME_CALM if e.calm else playback.LEVEL_TIME)
            frames, busy = p.draw(frames, DT, not self.lit_off)
            if not busy and p.next is None:
                e.paints = {i: q for i, q in e.paints.items() if q is not p}
        px = scenes.to_leds(np.concatenate(frames)) if not self.lit_off else np.zeros((n, 3), np.uint8)
        for i in self.flashes:
            px[i] = (198, 255, 61)
        hi = outputs.Outputs._hi(types.SimpleNamespace(pixels=self.plan), frames, 1.0, None, px)
        self.plan.wheel_gap = outputs.WHEEL_GAP_CALM if e.calm else outputs.WHEEL_GAP
        self.plan.moves, self.plan.limit = e.moves, self.guard
        self.plan.fill(px, self.lit_off, hi, set(self.flashes), self.now)
        return self.plan.buf.reshape(-1).copy()

    def run(self, seconds):
        for _ in range(max(1, round(seconds / DT))):
            out = self.frame()
        return out

    def tick(self):
        self.desk.tick()

    def head(self, buf, i):
        """(is it lit, {attribute: value}) of head i in the bytes of a frame."""
        fx, ch = self.fx[i], buf[self.at[i]]
        val = lambda a: int(ch[fx.pos[a, False]]) * 256 + int(ch[fx.pos[a, True]]) if fx.table[a]["fine"] else int(ch[fx.pos[a, False]])
        vals, k = {a: val(a) for a in fx.table}, self.kinds[i]
        lit = {"spot8": lambda: ch[7] > 0 and 8 <= vals["shutter"] <= 15, "c-wash": lambda: ch[4:6].any() and ch[6:9].any(), "c-shut": lambda: vals["shutter"] >= 10,
               "c-gobo": lambda: vals["gobo"] < 32, "c-bare": lambda: True, "c-reset": lambda: ch[3] and ch[4:7].any(), "c-slow": lambda: ch[4] and ch[5:8].any()}[k]()
        return bool(lit), {a: v for a, v in vals.items() if a not in ("dimmer", "shutter")}

    def marks(self):
        return self.desk.dark_heads()


A, B, C = {"pan": 5000, "tilt": 20000}, {"pan": 50000, "tilt": 40000}, {"pan": 30000, "tilt": 9000}
RED, BLUE, GREEN = {"color": "#ff0000", "level": 1}, {"color": "#0000ff", "level": 1}, {"color": "#00ff00", "level": 1}
DARK = {"level": 0}


def three(ahead=True, calm=False, kinds=("spot8", "c-wash"), dark=DARK, **more):
    """Head 0 is lit at A, then dark, then lit at B; head 1 is lit all the time."""
    s = Stage(kinds=kinds, calm=calm)
    s.look("one", (0, {**RED, "values": {**A, **({"gobo": 0} if kinds[0] == "spot8" else {})}}), (1, BLUE))
    s.look("two", *([(0, dark)] if dark else []), (1, BLUE))
    s.look("three", (0, {**BLUE, "values": {**B, **({"gobo": 20} if kinds[0] == "spot8" else {})}}), (1, BLUE))
    s.list("q", ("one", 0), ("two", 1), ("three", 1), **({"ahead": True} if ahead else {}), **more)
    s.go("q")
    s.run(3)
    return s


def swings(kind, vals, how, on, rate=limits.SPEED[0]):
    """How far a real head of that kind, `rate` degrees a second, turns in the light after something ends its going ahead, and when it is lit."""
    s = Stage(kinds=(kind, "c-wash"), values=vals)
    s.look("one", (0, {**RED, "values": {"pan": 5000, "tilt": 80}}), (1, BLUE))
    s.look("two", *([] if how == "effect" else [(0, DARK)]), (1, BLUE))
    s.look("three", (0, {**RED, "values": {"pan": 60000, "tilt": 150}}), (1, BLUE))
    s.list("q", ("one", 0), ("two", 0), ("three", 0), **({"ahead": True} if on else {}))
    s.go("q")
    s.run(3)
    s.go("q")
    real, step, worst, lit_at = None, 65535 / 540 * rate * DT, 0, None
    for f in range(round(6 / DT)):
        pan = s.head(s.frame(), 0)[1]["pan"]
        real = pan if real is None else real + float(np.clip(pan - real, -step, step))
    went = abs(real - 60000) < 1
    if how == "effect":
        s.under = {0: (1, 0, 0)}
    elif how == "back":
        s.go("q", back=True)
    else:
        s.go("q", to="q1", fade=0)
    at = real
    for f in range(round(9 / DT)):
        lit, v = s.head(s.frame(), 0)
        real += float(np.clip(v["pan"] - real, -step, step))
        if lit:
            lit_at = f * DT if lit_at is None else lit_at
            worst = max(worst, abs(v["pan"] - real) / 65535 * 540)
    return went, worst, lit_at, at


def test_a_head_whose_pan_has_to_jump_is_dark_until_it_is_there():
    for how in ("back", "jump", "effect"):
        went, worst, lit_at, _ = swings("c-reset", {}, how, True)
        assert went and worst < 5 and 0.5 < lit_at < 6, (how, went, worst, lit_at)


def test_a_head_on_its_own_speed_channel_stays():
    for how in ("back", "effect"):
        with_, without = (swings("c-slow", {0: {"pan_tilt_speed": 128}}, how, on, 24) for on in (True, False))
        assert with_ == without and not with_[0], (how, with_, without)
    went, worst, lit_at, _ = swings("c-slow", {}, "back", True)
    assert went and worst < 5 and lit_at < 6, (went, worst, lit_at)


def like(vals, want):
    return all(vals[k] == v for k, v in want.items())


def test_a_dark_head_goes_to_its_next_cue():
    for ahead in (True, False):
        s = three(ahead)
        lit, v = s.head(s.frame(), 0)
        assert lit and like(v, A) and v["color_wheel"] == 23 and s.marks() == {}
        s.go("q")
        gone_dark = None
        for f in range(200):
            lit, v = s.head(s.frame(), 0)
            if lit:
                last = v
                assert gone_dark is None
            else:
                gone_dark = gone_dark or f
                if f < gone_dark + programmer.ahead.WAIT / DT - 1 if ahead else False:
                    twin = v                                  # (still its own values: on its way to the Patch's)
        if not ahead:
            assert like(v, {"pan": 32768, "tilt": 32768, "gobo": 0}) and s.eng.moves.ahead is None
            continue
        assert like(v, {**B, "gobo": 20}) and v["color_wheel"] == 87, v       # (the middle of blue)
        assert s.marks() == {"m0": ["q", "q3", True]} and not s.head(s.frame(), 0)[0]
        s.go("q")
        for _ in range(100):
            lit, v = s.head(s.frame(), 0)
            assert like(v, {**B, "gobo": 20}) and v["color_wheel"] == 87
        assert lit and s.marks() == {}


def test_a_head_fades_out_where_it_stands():
    """A dark cue that holds only a level, or nothing."""
    for ahead in (True, False):
        for kind in ("spot8", "c-wash"):
            s = three(ahead, kinds=(kind, "c-wash"))
            s.list("q", ("one", 0), ("two", 3), ("three", 1), **({"ahead": True} if ahead else {}))
            s.go("q")
            most = 0
            for _ in range(round(3 / DT)):
                lit, v = s.head(s.frame(), 0)
                most = max(most, abs(v["pan"] - A["pan"])) if lit else most
            assert most == 0 if ahead else most > 20000, (kind, ahead, most)
            s.run(6)
            assert like(s.head(s.frame(), 0)[1], B if ahead else {"pan": 32768, "tilt": 32768})
    # no cue after it lights it: then it goes to the Patch's values, in the dark
    s = three()
    s.list("q", ("one", 0), ("two", 1), ahead=True)
    s.go("q")
    s.run(1)
    assert like(s.head(s.frame(), 0)[1], A)
    s.run(3)
    assert like(s.head(s.frame(), 0)[1], {"pan": 32768, "tilt": 32768}) and s.marks() == {}


def test_lit_by_something_else_after_the_fade_it_turns_in_the_dark():
    """The programmer, another list or a cue that holds no position lights a head that has just faded out where it stood."""
    ways = {"programmer": lambda s: s.hand((0, GREEN)), "another list": lambda s: s.go("z"), "GO": lambda s: s.go("q")}
    for name, light in ways.items():
        for fade in (1, 3):
            for after in (0.2, 0.6, 1, 1.5, 2, 3):
                s = three(True)
                s.look("white", (0, GREEN))
                s.look("blue", (0, {"color": "#0000ff", "level": 1}))
                s.list("z", ("white", 0))
                s.list("q", ("one", 0), ("two", fade), ("blue", 1), ahead=True)
                s.go("q")
                s.run(fade + after)
                light(s)
                turned, last, first = 0, None, None
                for f in range(round(8 / DT)):
                    lit, v = s.head(s.frame(), 0)
                    if last is not None and lit and last[0]:
                        turned += abs(v["pan"] - last[1]["pan"])
                    first = f * DT if lit and first is None else first
                    last = lit, v
                assert last[0] and like(last[1], {"pan": 32768, "tilt": 32768}) and first < 3, (name, fade, after, first, last)
                assert turned < 400, (name, fade, after, turned / 65535 * 540)


def test_lit_all_the_time_it_goes_home_as_slowly():
    s = three(True)
    s.list("q", ("one", 0), ("nothing", 2), ("three", 1), ahead=True)
    s.look("nothing", (1, DARK))
    s.under = {0: (1, 1, 1)}
    s.go("q")
    last, most, lit = None, 0, True
    for _ in range(round(7 / DT)):
        on, v = s.head(s.frame(), 0)
        lit &= on
        most, last = max(most, abs(v["pan"] - last) if last is not None else 0), v["pan"]
    assert lit and last == 32768 and most < abs(A["pan"] - 32768) / 2 * DT * 1.3, (lit, last, most)


def test_go_while_it_fades_out_to_a_cue_without_a_position():
    """Its light goes out, it goes home in the dark, and is lit there; the programmer the same."""
    lights = {"go": lambda s: s.go("q"), "hand": lambda s: s.hand((0, GREEN)), "flash": lambda s: s.play.flash("p", {"list": "z"}, True), "stop": lambda s: s.play.stop("p", {"list": "q"}, fade=2)}
    for kind, calm in (("spot8", False), ("c-gobo", False), ("spot8", True), ("c-gobo", True)):
        for t, how in [(t, how) for t in (0.3, 1.5, 2.7, 2.9, 3.05, 3.5) for how in lights if not calm or t in (1.5, 2.9, 3.5)]:
            light = lights[how]
            s = three(True, kinds=(kind, "c-wash"), calm=calm)
            s.look("blue", (0, {"color": "#0000ff", "level": 1}))
            s.list("q", ("one", 0), ("two", 3), ("blue", 1), ahead=True)
            s.look("green", (0, GREEN))
            s.list("z", ("green", 0))
            s.go("q")
            s.run(t)
            light(s)
            last, turned, dark = None, 0, 0
            for _ in range(round((9 if calm else 6) / DT)):
                lit, v = s.head(s.frame(), 0)
                turned += abs(v["pan"] - last[1]) if last is not None and lit and last[0] else 0
                dark += not lit
                last = lit, v["pan"]
            assert last == (how != "stop", 32768) and turned < 400 and (how == "stop" or dark * DT < (5 if calm else 2.5)), (kind, calm, t, how, last, turned, dark * DT)


def test_two_gos_between_two_frames():
    for fade in (1, 10):
        s = three(True)
        s.list("q", ("one", 0), ("two", fade), ("three", 1), ahead=True)
        s.go("q")
        s.go("q")
        s.run(3)
        lit, v = s.head(s.frame(), 0)
        assert lit and like(v, B), (fade, lit, v)


def lit_steps(s, secs, i=0):
    """How far pan is sent in one frame at most while head i is lit, and for how long it is dark."""
    last, most, dark = s.head(s.frame(), i), 0, 0
    yield
    for _ in range(round(secs / DT)):
        now = s.head(s.frame(), i)
        most, dark, last = max(most, abs(now[1]["pan"] - last[1]["pan"]) if now[0] and last[0] else 0), dark + (not now[0]), now
    yield most, dark * DT, last


def test_two_gos_in_a_fade_between_two_frames():
    """The first to a cue without a position, the second to one that holds the position it stands in: it stays there, lit."""
    for t in (0.5, 1.5, 2.5):
        for two in (False, True):                             # (one list, or another one for the second)
            s = three(True)
            s.look("blue", (0, {"color": "#0000ff", "level": 1}))
            s.look("here", (0, {**RED, "values": A}))
            s.list("q", ("one", 0), ("two", 3), ("blue", 1), ("here", 1), ahead=True)
            s.list("z", ("here", 1))
            s.go("q")
            s.run(t)
            w = lit_steps(s, 6)
            next(w)
            s.go("q", to="q3")
            s.go(*(("z",) if two else ("q",)))
            most, dark, last = next(w)
            assert most == dark == 0 and last[0] and last[1]["pan"] == A["pan"], (t, two, most, dark, last)
            assert not s.eng.moves.ahead or not s.eng.moves.ahead.close.any()


def test_two_dark_cues_between_two_frames_then_one_that_lets_go():
    """The second holds the pan that the first let go of: the head turns there in its fade, and stands still where it is when the third lets go."""
    for f1, f2 in ((1, 3), (3, 3), (3, 1)):
        for t in (0.3, 0.6, 1.5, 2.5):
            for gap in (0, 1):
                s = three(True)
                s.look("held", (0, {**DARK, "values": {"pan": 50000, "tilt": 20000}}))
                s.list("q", ("one", 0), ("two", f1), ("held", f2), ("two", 3), ahead=True)
                s.go("q", to="q2")
                for _ in range(gap):
                    s.frame()
                s.go("q", to="q3")
                s.run(t)
                w = lit_steps(s, 6)
                next(w)
                s.go("q")
                most, dark, last = next(w)
                assert most < 50000 / (f2 / DT), (f1, f2, t, gap, most, dark, last)


def test_one_ask_a_head_however_many_changes_between_two_frames():
    s = three(True)
    s.look("blue", (0, {"color": "#0000ff", "level": 1}))
    s.list("q", ("one", 0), ("two", 3), ("blue", 1), ahead=True)
    s.go("q")
    s.run(1)
    s.go("q")
    for i in range(50):
        s.hand((1, {"level": i % 2 / 2 + 0.2}))
    assert len(s.eng.moves.asked) == 1, s.eng.moves.asked
    lit, v = s.head(s.run(6), 0)
    assert lit and v["pan"] == 32768


def test_twins_of_which_the_looks_name_one():
    for who in ((0,), (1,), (0, 1)):
        for t in (1.5, 2.5, 2.9):
            s = Stage(kinds=("spot8", "spot8", "c-wash"))
            pair(s, 0, 1)
            for name, what in (("one", {**RED, "values": A}), ("two", DARK), ("blue", {"color": "#0000ff", "level": 1})):
                s.look(name, *((i, what) for i in who), (2, BLUE))
            s.list("q", ("one", 0), ("two", 3), ("blue", 1), ahead=True)
            s.go("q")
            s.run(3)
            s.go("q")
            s.run(t)
            w = lit_steps(s, 6)
            next(w)
            s.go("q")
            most, dark, last = next(w)
            assert most == 0 and dark < 2.5 and last[0] and last[1]["pan"] == 32768, (who, t, most, dark, last)


def test_what_moves_by_itself_goes_on_while_the_rest_goes_home():
    """An effect lights the head all the time; the next cue is a path, and lets go of its zoom."""
    circle, seen = {"path": "circle", "at": [3, 3, 4], "size": [1, 1], "time": 8, "spread": 1}, []
    for on in (True, False):
        s = Stage(kinds=("c-wash", "c-wash"))
        s.under = {0: (1, 1, 1)}
        s.look("one", (0, {"values": {"zoom": 250}}), (1, BLUE))
        s.look("two", (0, {"aim": circle}), (1, BLUE))
        s.look("three", (0, {**RED, "values": B}), (1, BLUE))
        s.list("q", ("one", 0), ("two", 1), ("three", 1), **({"ahead": True} if on else {}))
        s.go("q")
        s.run(3)
        s.go("q")
        seen.append([s.head(s.frame(), 0) for _ in range(round(12 / DT))])
        if on:
            assert not s.eng.moves.ahead.away.any()
    assert all(a[0] and a[1]["pan"] == b[1]["pan"] for a, b in zip(*seen)) and seen[0][-1] == seen[1][-1]


def test_at_random_with_lights_that_stay_on_and_paths(cases=int(os.environ.get("CASES", 12))):
    """As the test below, with an effect that lights some of the heads all the time and cues that aim along paths: no lit head is sent
    faster than the same head in the rig without the option ever is, or than the longest way there is in the shortest fade (it stood still, and
    the next cue has a position for it), and nothing gets stuck."""
    paths = [{"path": "circle", "at": [x, 3, 4], "size": [1, 1], "time": 6, "spread": 1} for x in (2, 4)]
    eased = 0
    for seed in range(cases):
        fastest = []
        for on in (True, False):
            rnd, s = random.Random(seed), Stage(kinds=("spot8", "c-wash", "c-wash", "spot8"))
            always = {i: (1, 1, 1) for i in rnd.sample(range(4), 2)}
            s.under = always
            for name in "abcdef":
                items = []
                for i in range(4):
                    it = {} if i in always and rnd.random() < 0.8 else dict(rnd.choice((DARK, RED, BLUE)))
                    how = rnd.random()
                    if how < 0.25:
                        it["aim"] = rnd.choice(paths)
                    elif how < 0.6:
                        it["values"] = {"pan": rnd.choice((3000, 30000, 60000)), "tilt": rnd.choice((9000, 50000)), **({"gobo": 20} if s.kinds[i] == "spot8" else {"zoom": rnd.choice((0, 255))})}
                    if it:
                        items.append((i, it))
                s.look(name, *(items or [(0, dict(DARK))]))
            s.list("q", *((rnd.choice("abcdef"), rnd.choice((0.5, 1, 3))) for _ in range(6)), loop=True, **({"ahead": True} if on else {}))
            last, most = [None] * 4, [0] * 4
            for _ in range(10):
                s.go("q")
                for _ in range(round(rnd.choice((0.2, 1, 2, 4)) / DT)):
                    buf = s.frame()
                    for i in range(4):
                        lit, v = s.head(buf, i)
                        if lit and last[i] is not None and last[i][0]:
                            most[i] = max(most[i], abs(v["pan"] - last[i][1]))
                        last[i] = lit, v["pan"]
                    a = s.eng.moves.ahead if s.eng.moves is not None else None
                    eased += int(a.ease.sum()) if a is not None else 0
            s.run(8)
            fastest.append(most)
            a = s.eng.moves.ahead if s.eng.moves is not None else None
            assert a is None or a.fault is None and not (a.ease.any() or a.stay.any() or a.close.any()), (seed, a.fault, a.ease, a.stay, a.close)
        assert all(x <= max(1.15 * y, 57000 * DT / 0.5) + 700 for x, y in zip(*fastest)), (seed, fastest)
    assert eased > 100


def pair(s, i, j):
    """Head j on the same channels as i."""
    d = s.data["devices"]
    d[j]["universe"], d[j]["channel"] = d[i]["universe"], d[i]["channel"]
    s.plan = outputs.PixelPlan([(x, k) for k, x in enumerate(d)], [u["u"] for u in s.plan.unis], profiles=[p["id"] for p in OWN])
    assert not any(x["error"] for x in s.plan.devices)
    s.at = [dev["idx"][0] for dev in s.plan.devices]


def test_two_heads_on_one_address_are_one():
    for only in (None, 0, 1):                                 # (which of them the looks say anything about)
        s = Stage(kinds=("spot8", "spot8", "c-wash"))
        pair(s, 0, 1)
        on = [i for i in (0, 1) if only in (None, i)]
        for name, what in (("one", {**RED, "values": A}), ("two", DARK), ("three", {**BLUE, "values": B})):
            s.look(name, *((i, what) for i in on), (2, BLUE))
        s.list("q", ("one", 0), ("two", 1), ("three", 2), ahead=True)
        s.go("q")
        s.run(3)
        s.go("q")
        s.run(6)
        assert s.marks() == {"m0": ["q", "q3", True], "m1": ["q", "q3", True]} and like(s.head(s.frame(), 0)[1], B), (only, s.marks())
        s.go("q")
        for _ in range(120):
            lit, v = s.head(s.frame(), 0)
            assert like(v, B), (only, v)
        assert lit and s.marks() == {}
        s.go("q", back=True)                                  # (and what the page is told while they turn back)
        s.run(6)
        s.hand((on[0], GREEN))
        s.run(0.2)
        assert set(map(tuple, s.marks().values())) == {(None, None, None)} and not s.head(s.frame(), 0)[0]
        assert s.eng.moves.ahead.dims() == {"m0": 0.0, "m1": 0.0}


def test_go_in_the_middle_goes_on_from_where_it_is():
    s = three()
    s.go("q")
    s.run(2.2)
    lit, v = s.head(s.frame(), 0)
    assert not lit and 5000 < v["pan"] < 50000, v
    last = v["pan"]
    s.go("q")
    seen = []
    for _ in range(60):
        lit, v = s.head(s.frame(), 0)
        assert last <= v["pan"] <= 50000 and v["pan"] - last < 1500, (v, last)
        last = v["pan"]
        seen.append(lit)
    assert like(v, B) and seen.count(False) < 12              # (its light doesn't wait for it)


def test_back_and_a_jump_light_it_when_it_is_there():
    for how in ({"back": True}, {"to": "q1", "fade": 0}):
        s = three()
        s.go("q")
        s.run(5)
        real, was_lit = Watch(s), False
        real.see(s.frame())
        s.go("q", **how)
        for f in range(160):
            buf = s.frame()
            real.see(buf)
            lit, v = s.head(buf, 0)
            assert not lit or like(v, A) and real.behind[0] < 600, (how, f, v, real.behind[0])
            was_lit = was_lit or lit
        assert was_lit and lit and v["color_wheel"] == 23 and v["gobo"] == 0


def test_whoever_lights_it_owns_it():
    """An effect, the programmer, another list and a layer (as an effect, here): it goes back in the dark, and stays until the next GO."""
    def effect(s, on):
        s.under = {0: (0, 1, 0)} if on else {}
    def hand(s, on):
        s.hand(*([(0, GREEN)] if on else []))
    def other(s, on):
        if on:
            s.look("own", (0, GREEN))
            s.list("z", ("own", 0))
            s.go("z")
        else:
            s.play.stop("p", {"list": "z"}, fade=0)
    for light in (effect, hand, other):
        s = three(dark=None)
        s.go("q")
        s.run(5)
        assert s.marks() == {"m0": ["q", "q3", True]}
        light(s, True)
        first = None
        for f in range(200):
            lit, v = s.head(s.frame(), 0)
            assert not lit or like(v, {"pan": 32768, "tilt": 32768, "gobo": 0}), (light.__name__, f, v)
            first = f if lit and first is None else first
        assert lit and first * DT < 1.5 and s.marks() == {}, (light.__name__, first)
        light(s, False)
        s.run(4)
        assert s.marks() == {}, light.__name__                # (left alone)
        s.go("q", to="q1")
        s.run(1)
        s.go("q")
        s.run(5)
        assert s.marks() == {"m0": ["q", "q3", True]}


def test_it_waits_for_the_fade_of_its_cue():
    """An effect that blinks shines through until the cue covers it: a head that is dark in between isn't sent away yet."""
    s = three()
    s.list("q", ("one", 0), ("two", 5), ("three", 1), ahead=True)
    s.go("q", back=True)
    s.look("one", (1, BLUE))                                  # (the effect lights head 0)
    s.under = {0: (1, 1, 1)}
    s.run(5)
    s.go("q")
    for f in range(round(10 / DT)):
        s.under = {0: (1, 1, 1)} if f % 60 < 4 else {}
        lit, v = s.head(s.frame(), 0)
        assert f * DT > 5 or s.marks() == {}, f
        assert f * DT < 9 or s.marks()["m0"][2] and like(v, B), (f, s.marks(), v)


def test_a_pulse_is_held_back_once_a_cue():
    s = three(dark=None)
    s.go("q")
    held = 0
    for n in range(6):
        s.run(2)
        s.under = {0: (1, 1, 1)}
        seen = [s.head(s.frame(), 0) for _ in range(12)]
        held += not any(lit for lit, _v in seen)
        assert all(like(v, {"pan": 32768, "tilt": 32768}) for lit, v in seen if lit)
        s.under = {}
    assert held == 1


def test_identify_flashes_it_where_it_is():
    s = three()
    s.go("q")
    s.run(2.2)
    s.flashes = (0,)
    lit, v = s.head(s.frame(), 0)
    assert lit
    for _ in range(40):
        lit, w = s.head(s.frame(), 0)
        assert lit and w["pan"] == v["pan"] and w["tilt"] == v["tilt"]
    s.flashes = ()
    s.run(3)
    assert s.marks() == {"m0": ["q", "q3", True]}


def test_stop_the_option_and_a_changed_list():
    s = three()
    s.go("q")
    s.run(5)
    s.look("three", (0, {**BLUE, "values": C}), (1, BLUE))    # (recorded again: it goes there instead)
    s.run(3)
    assert like(s.head(s.frame(), 0)[1], C)
    lst = s.doc["lists"][0]
    s.save(lists=[{**lst, "cues": lst["cues"][:2]}])          # (nothing more lights it)
    s.run(3)
    assert like(s.head(s.frame(), 0)[1], {"pan": 32768, "tilt": 32768}) and s.marks() == {}
    s.save(lists=[lst])
    s.run(3)
    assert like(s.head(s.frame(), 0)[1], C)
    s.save(lists=[{k: v for k, v in lst.items() if k != "ahead"}])
    s.run(3)
    assert like(s.head(s.frame(), 0)[1], {"pan": 32768, "tilt": 32768}) and s.marks() == {}
    s.tick()
    assert s.eng.moves is None or s.eng.moves.ahead is None
    s.save(lists=[lst])
    s.run(3)
    s.play.stop("p", {"list": "q"}, fade=0)
    s.run(3)
    s.tick()
    s.tick()
    assert s.eng.moves is None and not s.head(s.frame(), 0)[0]


def test_the_last_cue_and_the_loop():
    for loop in (False, True):
        s = three(loop=loop)
        s.list("q", ("one", 0), ("three", 0), ("two", 0), ahead=True, loop=loop)
        s.go("q", to="q3")
        s.run(5)
        assert s.marks() == ({"m0": ["q", "q1", True]} if loop else {})
        assert like(s.head(s.frame(), 0)[1], A if loop else {"pan": 32768})


def test_a_list_that_goes_by_itself():
    s = three()
    s.list("q", ("one", 0, 2), ("two", 0, 4), ("three", 0, 2), ("two", 0, 4), ahead=True, loop=True)
    s.go("q", to="q1")
    for f in range(round(24 / DT)):
        lit, v = s.head(s.frame(), 0)
        assert not lit or like(v, A) or like(v, B), (f, v)


def test_calm():
    s = three(calm=True)
    s.go("q")
    s.run(3)
    way = [s.head(s.frame(), 0)[1]["pan"] for _ in range(40)]
    top = 65535 / 540 * 120 * tracks.CALM * DT
    assert max(np.diff(way)) <= top + 1 and max(np.diff(way)) > top * 0.8, way
    s.run(8)
    assert s.marks()["m0"][2] and s.head(s.frame(), 0)[1]["color_wheel"] == 87
    s.go("q", back=True)
    assert [s.head(s.frame(), 0) for _ in range(300)][-1][0]


def test_what_cant_go_dark_stays_and_a_gobo_that_closes_is_waited_for():
    for kind in ("c-shut", "c-gobo", "c-bare", "c-wash"):
        s = three(kinds=(kind, "spot8"))
        s.go("q")
        was = None
        for _ in range(240):
            lit, v = s.head(s.frame(), 0)
            if lit and was is not None and not was[0]:
                raise AssertionError(kind)
            assert not (lit and like(v, B)), kind
            was = lit, v
        assert like(v, B) == (kind != "c-bare") and lit == (kind == "c-bare"), (kind, lit, v)


def test_paths_people_and_effects_that_aim():
    circle = {"path": "circle", "at": [3, 3, 4], "size": [1, 1], "time": 8, "spread": 1}
    s = three()
    s.look("three", (0, {**BLUE, "aim": circle}), (1, BLUE))
    s.go("q")
    s.run(5)
    begins = s.desk.target("p", next(x for x in s.doc["looks"] if x["id"] == "three")["items"]).held["m0"]
    assert like(s.head(s.frame(), 0)[1], begins) and s.marks()["m0"][2]
    last = begins["pan"]
    s.go("q")
    for _ in range(80):
        lit, v = s.head(s.frame(), 0)
        assert abs(v["pan"] - last) < 700, (v["pan"], last)   # (no jump)
        last = v["pan"]
    assert lit and v["pan"] != begins["pan"]
    # dark on the same path already: it stays on it
    s.look("two", (0, {**DARK, "aim": circle}), (1, BLUE))
    s.go("q", back=True)
    s.run(6)
    seen = {s.head(s.frame(), 0)[1]["pan"] for _ in range(20)}
    assert len(seen) > 10 and s.marks()["m0"][2]
    # an effect aims it: the next cue leaves pan and tilt to that
    s = three()
    one = s.data["devices"][0]
    s.data = {**s.data, "devices": [{**one, "fixture": {**one["fixture"], "effects": True}}, *s.data["devices"][1:]]}
    s.look("three", (0, {**BLUE, "values": {"gobo": 20}}), (1, BLUE))
    s.eng.aims, s.eng.aimer = {"m0": (3, 3, 4, 1.0)}, types.SimpleNamespace(heads=None)
    s.tick()
    s.go("q")
    s.run(6)
    twin = s.eng.moves.crew.value(0, 0)
    lit, v = s.head(s.frame(), 0)
    assert not lit and abs(v["pan"] - twin) < 2 and v["gobo"] == 20 and v["pan"] != 32768


def test_off_limits_holds():
    import limits
    s = three()
    room = s.desk.room("p")[0]
    s.guard = limits.Guard([{"id": "a", "name": "A", "points": [[-90, -90], [90, -90], [90, 90], [-90, 90]], "from": 0, "to": 9}], 4, [limits.head_of(room, "m0")])
    s.go("q")
    for f in range(400):
        assert not s.head(s.frame(), 0)[0]
        if f == 200:
            s.go("q")
    assert like(s.head(s.frame(), 0)[1], B)


def test_two_lists_and_one_above():
    s = three(dark=None)
    s.look("park", (0, {**DARK, "values": C}))
    s.list("z", ("park", 0))
    s.go("q")
    s.go("z")                                                 # (another list holds it, dark: it isn't ours)
    s.run(5)
    assert like(s.head(s.frame(), 0)[1], C) and s.marks() == {}
    s.play.level("p", {"list": "z"}, 0)
    s.run(5)
    assert like(s.head(s.frame(), 0)[1], B)
    s.play.level("p", {"list": "q"}, 0)
    s.run(5)
    assert s.marks() == {} and like(s.head(s.frame(), 0)[1], {"pan": 32768})


def test_the_page_sees_where_they_are():
    s = three()
    s.go("q")
    s.run(5)
    got = s.desk.heads()[1]["m0"]
    assert abs(got[0] - (50000 / 65535 * 540 - 270)) < 0.1, got
    s.go("q", back=True)                                      # (it turns back, dark; then a recording plays: that has its own light)
    s.run(0.3)
    assert s.marks() == {"m0": [None, None, None]} and s.eng.moves.ahead.dims() == {"m0": 0.0}
    s.eng.tape, s.eng.recording_on = object(), lambda: True
    assert s.marks() == {}


# ------------------------------------------------------------------ at random ----
def rig(rnd, ahead, each=2, calm=False, twins=False):
    s = Stage(each, calm, KINDS + ("spot8",) if twins else KINDS)
    if twins:
        pair(s, s.kinds.index("spot8"), len(s.kinds) - 1)
    s.wild, n = rnd.random() < 0.6, len(s.macs)               # (else somebody who only presses GO and Back)
    for name in "abcdefgh":
        items = []
        for i in range(n):
            what = rnd.random()
            if what < 0.25:
                continue
            it = dict(DARK) if what < 0.6 else {"color": rnd.choice(("#ff0000", "#0000ff", "#00ff00")), "level": rnd.choice((0.3, 1))}
            if rnd.random() < 0.8:
                it["values"] = {"pan": rnd.choice((3000, 30000, 60000)), "tilt": rnd.choice((9000, 50000))}
                if s.kinds[i] == "spot8":
                    it["values"]["gobo"] = rnd.choice((0, 20, 36))
                if s.kinds[i] == "c-wash":
                    it["values"]["zoom"] = rnd.choice((0, 128, 255))
            items.append((i, it))
        s.look(name, *(items or [(0, dict(DARK))]))
    for name in "xyz":
        s.list(name, *((rnd.choice("abcdefgh"), rnd.choice((0, 0.5, 2, 4)), *((rnd.choice((1, 3)),) if rnd.random() < 0.15 else ())) for _ in range(rnd.randint(2, 6))),
               loop=rnd.random() < 0.5, mix="latest" if rnd.random() < 0.7 else "highest", **({"ahead": True} if ahead and name != "z" else {}))
    return s


def act(s, rnd, ahead):
    """One thing that somebody does. The same for the same rnd, whatever the lists' option is."""
    what, name, n = rnd.random() * (1 if s.wild else 0.5), rnd.choice("xxxyz" if s.wild else "x"), len(s.macs)
    if what < 0.45:
        s.go(name)
    elif what < 0.55:
        s.go(name, back=True)
    elif what < 0.62:
        lst = next(x for x in s.doc["lists"] if x["id"] == name)
        s.go(name, to=rnd.choice(lst["cues"])["id"], fade=rnd.choice((None, 0, 1)))
    elif what < 0.69:
        s.play.level("p", {"list": name}, rnd.choice((0, 0.4, 1)))
    elif what < 0.76:
        down = ("p", f"q:{name}") not in s.play.held
        s.play.flash("p", {"list": name}, down)
    elif what < 0.80:
        s.play.stop("p", {"list": name}, fade=rnd.choice((0, 2)))
    elif what < 0.87:
        s.hand(*((i, rnd.choice((GREEN, DARK, {"values": {"pan": 45000}}, {**RED, "values": {"pan": 10000}}))) for i in rnd.sample(range(n), 2)) if rnd.random() < 0.6 else ())
    elif what < 0.94:
        s.under = {i: (1, 1, 1) for i in rnd.sample(range(n), 3)} if rnd.random() < 0.6 else {}
    elif what < 0.97:
        a, b = rnd.sample("abcdefgh", 2)                      # (a look recorded again)
        items = next(x for x in s.doc["looks"] if x["id"] == a)["items"]
        s.save(looks=[{**x, "items": [dict(it) for it in items]} if x["id"] == b else x for x in s.doc["looks"]])
    else:
        lst = next(x for x in s.doc["lists"] if x["id"] == name)
        cues = list(lst["cues"])
        rnd.shuffle(cues)
        s.save(lists=[{**x, "cues": cues} if x["id"] == name else x for x in s.doc["lists"]])


def play(s, seed, ahead, acts=14):
    rnd = random.Random(seed)
    for _ in range(acts):
        act(s, rnd, ahead)
        for _ in range(round(rnd.choice((0.025, 0.2, 0.7, 1.5, 3, 6)) / DT)):
            yield s.frame()


class Watch:
    """A rig's heads frame by frame, read from its bytes: are they lit, what they are sent, and where real ones would be: those turn
    towards what they are sent at the speed that is counted on (limits.SPEED)."""

    def __init__(self, s):
        self.s, n = s, len(s.macs)
        slides = [("pan", 0), ("tilt", 1), ("zoom", None), ("gobo", None)]
        self.hi, self.lo, self.has = np.zeros((n, 4), int), np.full((n, 4), -1), np.zeros((n, 4), bool)
        for i, fx in enumerate(s.fx):
            for a, (attr, _j) in enumerate(slides):
                if attr in fx.table:
                    self.has[i, a], self.hi[i, a] = True, s.at[i][fx.pos[attr, False]]
                    self.lo[i, a] = s.at[i][fx.pos[attr, True]] if fx.table[attr]["fine"] else -1
        self.step, self.real = np.array([65535 / 540 * limits.SPEED[0], 65535 / 270 * limits.SPEED[1]]) * DT, None
        self.vals, self.lit = [], []                          # (the last frames, the newest last)

    def see(self, buf):
        v = np.where(self.lo >= 0, buf[self.hi].astype(int) * 256 + buf[self.lo], buf[self.hi].astype(int)) * self.has
        self.real = v[:, :2].astype(float) if self.real is None else self.real + np.clip(v[:, :2] - self.real, -self.step, self.step)
        self.behind = np.abs(v[:, :2] - self.real).max(1)
        self.vals.append(v)
        self.lit.append(np.array([self.s.head(buf, i)[0] for i in range(len(v))]))
        del self.vals[:-20], self.lit[:-21]

    def moved(self, frames):
        """(head, attribute): did it change in the last frames?"""
        return (np.array(self.vals[-frames:]) != self.vals[-1]).any(0)


def test_at_random_no_head_is_turned_in_the_light_by_this(cases=int(os.environ.get("CASES", 12)), first=0):
    """Two rigs that get the same presses, one of them without the option. In the one with it:
    - a head goes ahead only when it has been sent dark for WAIT, and is dark all the time that it is away (but for Identify, and while its light goes out),
    - a lit head's values move, and a real head is still turning when its light comes on, only if the other rig's does at that time too,
      or if the cue it went ahead for came before it was there (then it goes on: Ahead.adopt), or if it has waited with going back
      to the Patch's values until its cue had faded out (and something else lights it by then, or another dark cue holds them),
    - all in all lit heads turn less,
    - a head isn't kept dark for long, and when all is over the two rigs send the same."""
    way = there = kept = gone_on = 0
    turned = np.zeros(2)
    for seed in range(first, first + cases):
        calm = seed % 5 == 4
        a, b = (rig(random.Random(seed), ahead, 1, calm, seed % 2 == 1) for ahead in (True, False))
        n, wa, wb, was, dark, rest = len(a.macs), Watch(a), Watch(b), set(), np.zeros(len(a.macs), int), np.zeros(len(a.macs), bool)
        for f, (x, y) in enumerate(zip(play(a, seed, True), play(b, seed, False))):
            wa.see(x)
            wb.see(y)
            mv, on = a.eng.moves, {}
            if mv is not None and mv.ahead is not None:
                assert mv.ahead.fault is None, mv.ahead.fault
                on = {a.macs.index(mv.ahead.heads[k][0]) for k in np.flatnonzero(mv.ahead.away & ~mv.ahead.ease & ~mv.ahead.close & ~mv.ahead.stay.any(1)).tolist()}
                marks = a.marks()
                way, there = way + sum(m[2] is False for m in marks.values()), there + sum(m[2] is True for m in marks.values())
            for i in on if on else ():
                assert not wa.lit[-1][i], (seed, f, i, a.kinds[i], "away and lit")
                k = mv.ahead.row[a.macs[i]]               # (one that is lit by something else goes back at once)
                assert i in was or mv.ahead.back[k] or not any(lit[i] for lit in wa.lit[-round(programmer.ahead.WAIT / DT):]), (seed, f, i, a.kinds[i], "went too soon")
            was = set(on)
            if mv is not None:
                rest[[a.macs.index(m) for m in mv.took] + [a.macs.index(q.mac) for q in mv.asked if q.own]] = True
                if mv.ahead is not None:
                    rest[[a.macs.index(mv.ahead.heads[k][0]) for k in np.flatnonzero(mv.ahead.ease).tolist()]] = True
                if seed % 2:                                  # (the two on one address)
                    rest[[0, n - 1]] = rest[0] or rest[n - 1]
            if f:
                rest &= (wa.vals[-1] != wa.vals[-2]).any(1) | (wa.behind > 0) | ~wa.lit[-1]
                for j, w in enumerate((wa, wb)):
                    turned[j] += np.abs(w.vals[-1][:, 0] - w.vals[-2][:, 0])[w.lit[-1] & w.lit[-2]].sum() / 65535 * 540
                gone_on += int((rest & wa.lit[-1] & ~wa.lit[-2]).sum())
                lit = wa.lit[-1] & wa.lit[-2]
                odd = (lit & ~rest)[:, None] & (wa.vals[-1] != wa.vals[-2]) & ~wb.moved(9)
                ways = b.eng.moves.ways if b.eng.moves is not None else {}
                for i, j in np.argwhere(odd).tolist():        # (on its way there too, by less than a step of its channel)
                    w = ways.get((b.macs[i], ("pan", "tilt", "zoom", "gobo")[j]))
                    odd[i, j] = w is None or not w[2] or w[0] == w[1] or b.now >= w[4] + w[5]
                assert not odd.any(), (seed, f, np.argwhere(odd).tolist(), a.kinds, wa.vals[-2][odd], wa.vals[-1][odd])
                odd = wa.lit[-1] & ~wa.lit[-2] & ~rest & (wa.behind > 600) & (wb.behind <= 600) & ~wb.moved(20)[:, :2].any(1)
                assert not odd.any(), (seed, f, np.flatnonzero(odd), a.kinds, wa.behind[odd])
            dark = np.where(wb.lit[-1] & ~wa.lit[-1], dark + 1, 0)
            kept += int((dark == 1).sum())
            assert dark.max() * DT < (6.5 if calm else 5), (seed, f, dark, a.kinds, "kept dark")
        for s in (a, b):                                      # all of it stops
            for q in "xyz":
                s.play.stop("p", {"list": q}, fade=0)
            s.hand(live=False)
            s.under = {}
        x, y = a.run(8), b.run(8)
        for s in (a, b):
            s.tick()
            s.tick()
        same = [a.head(x, i) == b.head(y, i) or a.kinds[i] == "spot8" for i in range(n)]           # (a wheel stays where it was last)
        assert all(same) and a.eng.moves is None, (seed, same, a.eng.moves)
    print(f"      {cases} rigs: heads on their way in {way} frames, in place in {there}; {kept} times one was lit later than without, {gone_on} times one went on in the light; lit heads panned {turned[0]:.0f}°, without it {turned[1]:.0f}°")
    assert turned[0] < turned[1] or cases < 8
    assert there > 100 * cases


# ------------------------------------------------------------------ without the option ----
def checksum():
    h = hashlib.sha256()
    for seed in range(12):
        for buf in play(rig(random.Random(seed), False, calm=seed % 3 == 2), seed, False):
            h.update(buf.tobytes())
    return h.hexdigest()


def test_as_in_0_17_0():
    """The bytes of lists without the option, by this code and by 0.17.0's (from git, where it is there)."""
    got = subprocess.run(["git", "archive", "6e27e26", "--", ":(glob)*.py"], cwd=ROOT, capture_output=True)
    if got.returncode:
        print("      not compared: 0.17.0 isn't in this copy's git")
        return
    with tempfile.TemporaryDirectory() as d:
        tarfile.open(fileobj=io.BytesIO(got.stdout)).extractall(d, filter="data")
        assert not (Path(d) / "ahead.py").exists()
        out = subprocess.run([sys.executable, "-s", __file__, "--bytes", d], capture_output=True, text=True, stdin=subprocess.DEVNULL)
        assert out.returncode == 0, out.stderr[-2000:]
        assert out.stdout.strip() == checksum()


def test_a_list_keeps_the_option_only_when_it_is_on():
    raw = {"id": "q", "name": "Q", "cues": []}
    was = {"id": "q", "name": "Q", "mix": "latest", "loop": False, "cues": []}
    assert playback.clean_list(raw) == playback.clean_list({**raw, "ahead": False}) == was and list(playback.clean_list(raw)) == list(was)
    assert playback.clean_list({**raw, "ahead": True}) == {**was, "ahead": True}
    for bad in (1, "yes", None, []):
        try:
            playback.clean_list({**raw, "ahead": bad})
        except ProjectError as e:
            assert "ahead must be true or false" in str(e)
            continue
        raise AssertionError(bad)


def test_a_fault_leaves_the_lights_on():
    s = three()
    s.go("q")
    s.run(5)
    logged = []
    s.desk.log = logged.append
    s.eng.moves.ahead._step = None
    buf = s.frame()
    assert not s.head(buf, 0)[0] and s.head(buf, 1)[0]        # (the one that was away is dark, the other isn't)
    s.tick()
    assert logged and (s.eng.moves is None or s.eng.moves.ahead is None)
    s.go("q")
    assert s.head(s.run(2), 0)[0]


def test_time_for_a_big_rig():
    s = Stage(100, kinds=("spot8", "c-wash"))
    s.look("on", *((i, {**RED, "values": A}) for i in range(200)))
    s.look("off", *((i, DARK) for i in range(200)))
    s.look("next", *((i, {**BLUE, "values": B}) for i in range(200)))
    s.list("q", ("on", 0), ("off", 0), ("next", 0), ahead=True)
    s.go("q")
    s.run(1)
    s.go("q")
    s.run(1)
    a, took, real = s.eng.moves.ahead, [], type(s.eng.moves.ahead).step
    def step(*args):
        t0 = time.perf_counter()
        out = real(a, *args)
        took.append(time.perf_counter() - t0)
        return out
    a.step = step
    s.run(2)
    ms = 1000 * float(np.median(np.array(took).reshape(-1, 2).sum(1)))
    print(f"      200 heads on their way: {ms:.2f} ms a frame")
    assert ms < 3 and len(s.marks()) == 200


if __name__ == "__main__":
    if sys.argv[1:2] == ["--bytes"]:
        print(checksum())
        sys.exit()
    tests = [(k, v) for k, v in list(globals().items()) if k.startswith("test_") and callable(v) and (len(sys.argv) < 2 or k in sys.argv[1:])]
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
    print(f"{len(tests) - failed}/{len(tests)} passed")
    sys.exit(1 if failed else 0)
