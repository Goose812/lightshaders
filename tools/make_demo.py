"""Make the Demo room: demo/, a small club without real lights.   python -s tools/make_demo.py

A cellar of 10 x 8 m, 3.6 m high: a low stage with a DJ booth at the back, a dance floor in front of it, a bar to the right. x goes from
the left wall to the right, y from the back wall to the front, z down from the ceiling.
- LED tubes, all virtual: eight standing behind the DJ, eight in two zigzags over the floor, four lines across the booth's front.
- An Art-Net controller with one strip (under the bar's edge).
- DMX fixtures on two Art-Net universes: spots, washes and beams (moving heads), pars, uplights, blinders, strobes, smoke machines, a
  hazer and CO2 jets. Two trusses under the ceiling carry most of them.
- Scenery for the 3D view (scenery.py): walls, stage, booth, decks, loudspeakers, truss, bar, a DJ and somebody behind the bar.
- Effects: the example node graphs, and some made for this room (short HLSL functions, so they are easy to read and change).
- A show with cues, "Club night" (timeline.py), and looks, palettes and a cue list, "Night" (programmer.py, playback.py).
- Two controls (Speed on the on-screen fader 1, Accent on pad 1) with an effect that uses them, an OSC target and a power budget.
Every address is 127.0.0.1, this computer itself, so the Demo room never sends anything to the network. Nothing in it starts a strobe
channel, a smoke machine or a CO2 valve, and no effect flashes more than 3 times a second.

The output is deterministic: run it again and nothing changes, so demo/ can live in git. It is what a new installation and
"New Demo room" copy to projects/. projects/demo/ in git is the old, small room, left as it was: in a checkout that is somebody's room
(the office's), and a pull must neither change it nor stop at it."""

import glob
import json
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

import graph  # noqa: E402
import projects  # noqa: E402

OUT = os.path.join(ROOT, "demo")
W, D, H = 10.0, 8.0, 3.6          # room width (x), depth (y), ceiling height (m)
STAGE = 0.4                       # m: the DJ's stage over the floor
PER_M = 60                        # LEDs per metre on the tubes
SPEED = 63                        # an effect's speed: 128 beats a minute when nothing is heard
HERE_IP = "127.0.0.1"
PALETTES = {                      # fixed colours, so the demo looks the same without music playing
    "bass_tide": ["#1e3cff", "#00c2ff", "#7af0ff"], "cells": ["#ff5e62", "#ff9966", "#ffd29d"],
    "comet_chase": ["#ff3f12", "#ffa02b", "#fff1c1"], "curtains": ["#33ffcc", "#2a7fff", "#9b5cff"],
    "drifting_pools": ["#5332ff", "#33ffcc", "#ff6ad5"], "kick_pulse": ["#ff2e63", "#ff9a3c", "#ffe066"],
    "ripples": ["#00e0ff", "#4d7cff", "#c6f6ff"], "sweeping_beam": ["#ffb347", "#ff6f3c", "#fff4e0"]}


def zones_effect(groups):
    """An effect that uses the groups: every group in its own colour, breathing slowly, each a little after
    the one before (Group nodes; the way to give parts of a room their own look in one node graph)."""
    nodes, links, colour_terms, bright_terms = [], [], [], []
    nodes.append({"id": "t", "type": "time", "x": 0, "y": 0, "params": {}})
    for k, g in enumerate(groups):
        gid = g["id"]
        nodes += [{"id": f"g-{gid}", "type": "group", "x": 220, "y": 140 * k, "params": {"group": gid}},
                  {"id": f"c-{gid}", "type": "colour", "x": 220, "y": 140 * k + 60, "params": {"color": g["color"]}},
                  {"id": f"cm-{gid}", "type": "multiply", "x": 440, "y": 140 * k, "params": {}},
                  {"id": f"s-{gid}", "type": "sine", "x": 220, "y": 140 * k + 100,
                   "params": {"period": 9.0 + 2 * k, "range": "0..1"}},
                  {"id": f"b-{gid}", "type": "lerp", "x": 440, "y": 140 * k + 60, "params": {"a": 0.25, "b": 1.0}},
                  {"id": f"bm-{gid}", "type": "multiply", "x": 660, "y": 140 * k + 60, "params": {}}]
        links += [{"from": [f"g-{gid}", "mask"], "to": [f"cm-{gid}", "a"]},
                  {"from": [f"c-{gid}", "color"], "to": [f"cm-{gid}", "b"]},
                  {"from": ["t", "time"], "to": [f"s-{gid}", "x"]},
                  {"from": [f"s-{gid}", "result"], "to": [f"b-{gid}", "alpha"]},
                  {"from": [f"g-{gid}", "mask"], "to": [f"bm-{gid}", "a"]},
                  {"from": [f"b-{gid}", "result"], "to": [f"bm-{gid}", "b"]}]
        colour_terms.append(f"cm-{gid}")
        bright_terms.append(f"bm-{gid}")
    pins = "abcdefgh"
    nodes += [{"id": "csum", "type": "add", "x": 880, "y": 0, "params": {"pins": len(groups)}},
              {"id": "bsum", "type": "add", "x": 880, "y": 200, "params": {"pins": len(groups)}},
              {"id": "out", "type": "output", "x": 1100, "y": 100, "params": {}}]
    links += [{"from": [c, "result"], "to": ["csum", pins[k]]} for k, c in enumerate(colour_terms)]
    links += [{"from": [b, "result"], "to": ["bsum", pins[k]]} for k, b in enumerate(bright_terms)]
    links += [{"from": ["csum", "result"], "to": ["out", "color"]}, {"from": ["bsum", "result"], "to": ["out", "brightness"]}]
    g = {"version": 1, "nodes": nodes, "links": links}
    errors = graph.validate(g)
    assert not errors, errors
    return {"id": "demo-zones", "name": "Zones", "description": "Every group in its own colour, breathing slowly "
            "(Group nodes: how one effect gives parts of a room their own look).", "kind": "music", "scene": "graph",
            "source": "fixed", "colors": [g_["color"] for g_ in groups], "speed": 50, "energy": 50, "audio": False,
            "genres": [], "tags": ["yours", "nodes", "groups"], "builtin": False, "calm_safe": True, "graph": g,
            "by": "Lightshaders"}


CONTROLS = [
    {"id": "speed", "name": "Speed", "kind": "fader", "bind": {"source": "screen", "type": "fader", "number": 0},
     "action": None, "default": 0.3},
    {"id": "accent", "name": "Accent", "kind": "button", "bind": {"source": "screen", "type": "pad", "number": 0},
     "action": None, "default": 0.0}]


def controls_effect():
    """An effect played by hand: two slow colour drifts, Speed blends the slow one into a quicker one (a blend,
    eased again by a Smooth node, so even a fader slammed end to end never makes anything jump), and Accent warms the room while it is held (eased in over
    0.4 s and out over 1.2 s by a Smooth node: never a flash). Calm, no blinking."""
    def n(id_, type_, x, y, **params):
        return {"id": id_, "type": type_, "x": x, "y": y, "params": params}
    nodes = [n("wp", "world_position", 0, 0),          # (columns 260 apart, rows 170: no node touches another)
             n("pa", "panner", 260, 0, speed=[0.12, 0.04, 0.0]), n("pb", "panner", 260, 170, speed=[0.45, 0.15, 0.0]),
             n("na", "noise", 520, 0, kind="gradient", dims="3D", octaves=2, scale=0.5, roughness=0.5, seed=1),
             n("nb", "noise", 520, 170, kind="gradient", dims="3D", octaves=2, scale=0.5, roughness=0.5, seed=2),
             n("sp", "control", 520, 340, control="speed"), n("ss", "smooth", 780, 340, rise=0.4, fall=0.4),
             n("mx", "lerp", 780, 60, a=0.0, b=1.0, alpha=0.5),
             n("gr", "gradient", 1040, 0, count=3, color1="#1e3cff", color2="#00c2ff", color3="#9b5cff", color4="#ffffff",
               pos1=0.0, pos2=0.5, pos3=1.0, pos4=1.0, smooth=True),
             n("ac", "control", 520, 510, control="accent"),
             n("sm", "smooth", 780, 510, rise=0.4, fall=1.2),
             n("am", "multiply", 1040, 340, a=0.0, b=0.6, pins=2),
             n("warm", "colour", 1040, 170, color="#ffb35c"),
             n("cl", "lerp", 1300, 60, a=0.0, b=1.0, alpha=0.5),
             n("bl", "lerp", 1040, 510, a=0.3, b=0.85, alpha=0.5),
             n("bm", "multiply", 1040, 680, a=0.0, b=0.15, pins=2),
             n("bs", "add", 1300, 560, a=0.0, b=0.0, pins=2),
             n("out", "output", 1560, 280, space="world", origin="room-centre", origin_xyz=[0.0, 0.0, 0.0], group="")]
    L = lambda a, o, b, i: {"from": [a, o], "to": [b, i]}      # noqa: E731
    links = [L("wp", "position", "pa", "coords"), L("wp", "position", "pb", "coords"),
             L("pa", "result", "na", "position"), L("pb", "result", "nb", "position"),
             L("na", "result", "mx", "a"), L("nb", "result", "mx", "b"), L("sp", "value", "ss", "value"), L("ss", "result", "mx", "alpha"),
             L("mx", "result", "gr", "x"), L("ac", "pressed", "sm", "value"), L("sm", "result", "am", "a"),
             L("gr", "color", "cl", "a"), L("warm", "color", "cl", "b"), L("am", "result", "cl", "alpha"),
             L("mx", "result", "bl", "alpha"), L("sm", "result", "bm", "a"), L("bl", "result", "bs", "a"),
             L("bm", "result", "bs", "b"), L("cl", "result", "out", "color"), L("bs", "result", "out", "brightness")]
    g = {"version": 1, "nodes": nodes, "links": links}
    errors = graph.validate(g)
    assert not errors, errors
    return {"id": "demo-by-hand", "name": "By hand", "description": "Slow colour drifts: Speed (on-screen fader 1) "
            "quickens them, Accent (pad 1) warms the room while held.", "kind": "music", "scene": "graph",
            "source": "fixed", "colors": ["#1e3cff", "#00c2ff", "#9b5cff"], "speed": 50, "energy": 50, "audio": False,
            "genres": [], "tags": ["yours", "nodes", "controls"], "builtin": False, "calm_safe": True, "graph": g,
            "by": "Lightshaders"}


BAR = {"mac": "n-demobar0", "name": "Bar node", "strips": [], "protocol": "artnet", "ip": "127.0.0.1", "universe": 0,
       "channel": 1, "pixel": "GRB", "footprint": 3}
OUTPUTS = {"osc": [{"id": "o-demo", "name": "This computer", "host": "127.0.0.1", "port": 7000,
                    "send": ["beat", "show", "controls", "groups", "state"], "on": True}],
           "budget": [{"id": "b-room", "name": "Whole room", "group": "", "volts": 5, "amps": 60, "ma_per_led": 60,
                       "idle_ma": 1}]}


# ------------------------------------------------------------------ the DMX fixtures ----
def _slots(*names, step=10):
    return [{"from": step * i, "to": step * i + step - 1, "kind": "slot", "name": n, **({"color": c} if c else {})} for i, (n, c) in enumerate(names)]


SHUTTER = {"attr": "shutter", "ranges": [{"from": 0, "to": 9, "kind": "closed", "name": "Closed"}, {"from": 10, "to": 19, "kind": "open", "name": "Open"},
                                         {"from": 20, "to": 255, "kind": "strobe", "name": "Strobe, slow to fast"}]}
HEAD = [{"attr": "pan"}, {"attr": "pan", "fine": True}, {"attr": "tilt"}, {"attr": "tilt", "fine": True}, {"attr": "pan_tilt_speed", "home": 0}, "dimmer", SHUTTER]
PROFILES = [
    {"id": "c-club-spot", "name": "Club spot, colour and gobo wheel (13 ch)", "cells": 1,
     "channels": [*HEAD, {"attr": "color_wheel", "ranges": _slots(("White", "#ffffff"), ("Red", "#ff1a1a"), ("Orange", "#ff7a00"), ("Yellow", "#ffe600"), ("Green", "#19ff3c"),
                                                                 ("Cyan", "#00e1ff"), ("Blue", "#1e3cff"), ("Magenta", "#ff2bd6"))},
                  {"attr": "gobo", "ranges": _slots(("Open", None), ("Dots", None), ("Bars", None), ("Spiral", None), ("Triangles", None), ("Breakup", None))},
                  {"attr": "gobo_rotation", "ranges": [{"from": 0, "to": 9, "kind": "off", "name": "Still"}, {"from": 10, "to": 255, "kind": "rotate", "name": "Slow to fast"}]},
                  {"attr": "prism", "ranges": [{"from": 0, "to": 127, "kind": "off", "name": "No prism"}, {"from": 128, "to": 255, "kind": "slot", "name": "Prism"}]},
                  {"attr": "focus", "home": 128}, {"attr": "control", "name": "Reset, lamp"}],
     "physical": {"pan": [-270, 270], "tilt": [-135, 135], "beam": 13, "lens": 0.05, "soft": False, "speed": [240, 160]}},
    {"id": "c-club-wash", "name": "Club wash, RGBW and zoom (13 ch)", "cells": 1,
     "channels": [*HEAD, "red", "green", "blue", "white", {"attr": "zoom", "home": 90}, {"attr": "control", "name": "Reset"}],
     "physical": {"pan": [-270, 270], "tilt": [-115, 115], "zoom": [10, 45], "lens": 0.09, "soft": True, "speed": [220, 150]}},
    {"id": "c-club-beam", "name": "Club beam, RGBW (12 ch)", "cells": 1, "channels": [*HEAD, "red", "green", "blue", "white", {"attr": "control", "name": "Reset"}],
     "physical": {"pan": [-270, 270], "tilt": [-115, 115], "beam": 5, "lens": 0.06, "soft": False, "speed": [300, 220]}},
    {"id": "c-club-uplight", "name": "Uplight, RGBWAUV (6 ch)", "cells": 1, "channels": ["red", "green", "blue", "white", "amber", "uv"], "physical": {"beam": 38, "lens": 0.06, "soft": True}},
    {"id": "c-club-blinder", "name": "Blinder, warm white (1 ch)", "cells": 1, "channels": ["dimmer"], "physical": {"beam": 60, "lens": 0.1, "soft": True}},
    {"id": "c-club-strobe", "name": "LED strobe, dimmer and strobe (4 ch)", "cells": 1,
     "channels": [{"attr": "dimmer", "name": "Dimmer/strobe", "ranges": [{"from": 0, "to": 127, "kind": "dimmer", "name": "Dimmer"}, {"from": 128, "to": 255, "kind": "strobe", "name": "Strobe, slow to fast"}]},
                  "red", "green", "blue"], "physical": {"beam": 100, "lens": 0.12, "soft": True}},
    {"id": "c-club-smoke", "name": "Smoke machine (2 ch)", "cells": 1, "channels": [{"attr": "fog", "name": "Smoke"}, {"fixed": 0, "name": "Fan"}]},
    {"id": "c-club-hazer", "name": "Hazer (2 ch)", "cells": 1, "channels": [{"attr": "fog", "name": "Haze"}, {"fixed": 0, "name": "Fan"}]},
    {"id": "c-club-co2", "name": "CO2 jet, valve closed (1 ch)", "cells": 1, "channels": [{"fixed": 0, "name": "Valve"}]}]
UP = {"tip": 180}                                        # (standing, its light straight up)
FIXTURES = [                                             # name, id, profile, group, universe, place, mount
    *((f"Spot {i + 1}", f"n-demospot{i + 1}", "c-club-spot", "spots", 1, (x, 2.5, 0.72), {}) for i, x in enumerate((2.2, 4.1, 5.9, 7.8))),
    *((f"Wash {i + 1}", f"n-demowash{i + 1}", "c-club-wash", "washes", 1, (x, 5.3, 0.72), {}) for i, x in enumerate((2.2, 4.1, 5.9, 7.8))),
    *((f"Beam {i + 1}", f"n-demobeam{i + 1}", "c-club-beam", "beams", 1, (x, 1.9, H - STAGE - 0.02), UP) for i, x in enumerate((2.6, 7.4))),
    *((f"Par {i + 1}", f"n-demopar{i + 1}", "par8", "pars", 2, (x, 2.5, 0.66), {"tip": 32}) for i, x in enumerate((1.75, 3.15, 6.85, 8.25))),
    *((f"Uplight {i + 1}", f"n-demouplight{i + 1}", "c-club-uplight", "uplights", 2, (x, y, H - 0.12), {"tip": 172, "turn": 90 if x < 5 else -90})
      for i, (x, y) in enumerate(((0.45, 3.4), (0.45, 5.4), (0.45, 7.2), (9.55, 3.0)))),
    *((f"Blinder {i + 1}", f"n-demoblinder{i + 1}", "c-club-blinder", "hits", 2, (x, 2.62, 0.62), {"tip": 55}) for i, x in enumerate((4.65, 5.35))),
    *((f"Strobe {i + 1}", f"n-demostrobe{i + 1}", "c-club-strobe", "hits", 2, (x, 5.3, 0.62), {"tip": 25}) for i, x in enumerate((3.15, 6.85))),
    *((f"Smoke {i + 1}", f"n-demosmoke{i + 1}", "c-club-smoke", None, 2, (x, 1.9, H - 0.2), {"tip": 90}) for i, x in enumerate((0.6, 9.4))),
    ("Hazer", "n-demohazer", "c-club-hazer", None, 2, (5.0, 0.35, H - STAGE - 0.15), {"tip": 90}),
    *((f"CO2 {i + 1}", f"n-democo2{i + 1}", "c-club-co2", None, 2, (x, 1.9, H - STAGE - 0.15), UP) for i, x in enumerate((3.2, 6.8)))]
UNIVERSES = [{"id": "u-demo1", "name": "Moving heads", "outputs": [{"protocol": "artnet", "ip": HERE_IP, "universe": 1}]},
             {"id": "u-demo2", "name": "Pars, blinders, smoke", "outputs": [{"protocol": "artnet", "ip": HERE_IP, "universe": 2}]}]
GROUPS = [("pars", "Pars", "#ff7a3d"), ("uplights", "Uplights", "#7a3dff"), ("ceiling", "Ceiling tubes", "#b6ff3d"), ("djwall", "DJ wall", "#ff3d8b"), ("booth", "Booth", "#3dc6ff"),
          ("bar", "Bar", "#ffb347"), ("heads", "Moving heads", "#3d6bff"), ("hits", "Blinders and strobes", "#fff1c1"),
          ("spots", "Spots", "#6fa0ff"), ("washes", "Washes", "#9a7dff"), ("beams", "Beams", "#3dffd0")]       # (the first eight hold every light once)

# ------------------------------------------------------------------ what stands in the room ----
SCENERY = [
    {"kind": "walls"},
    {"kind": "box", "at": [5.0, 1.2], "size": [5.8, 2.0, STAGE], "look": "stage"},
    {"kind": "box", "at": [5.0, 1.55], "size": [2.4, 0.7, 0.95], "up": STAGE, "look": "desk"},
    *({"kind": "box", "at": [x, 1.55], "size": [0.32, 0.4, 0.1], "up": STAGE + 0.95, "look": "decks"} for x in (4.35, 5.0, 5.65)),
    *({"kind": "box", "at": [x, 1.62], "size": [0.22, 0.24, 0.44], "up": STAGE + 0.95, "turn": 180, "look": "speaker"} for x in (3.98, 6.02)),
    {"kind": "person", "at": [5.0, 0.95], "up": STAGE},
    *(x for side, at in ((-1, 1.3), (1, 8.7)) for x in (
        {"kind": "box", "at": [at, 1.15], "size": [1.1, 0.8, 0.62], "turn": 14 * side, "look": "speaker"},
        {"kind": "box", "at": [at, 1.15], "size": [1.1, 0.8, 0.62], "up": 0.63, "turn": 14 * side, "look": "speaker"},
        {"kind": "box", "at": [at, 1.15], "size": [0.56, 0.55, 1.12], "up": 1.26, "turn": 14 * side, "look": "speaker"})),
    {"kind": "truss", "a": [1.4, 2.5, 0.42], "b": [8.6, 2.5, 0.42]},
    {"kind": "truss", "a": [1.4, 5.3, 0.42], "b": [8.6, 5.3, 0.42]},
    *({"kind": "box", "at": [x, y], "size": [0.03, 0.03, 0.28], "up": H - 0.28, "look": "metal"} for y in (2.5, 5.3) for x in (1.9, 8.1)),       # (what holds them up)
    {"kind": "box", "at": [9.6, 4.0], "size": [0.5, 7.9, 0.42], "up": 3.1, "look": "metal"},                         # (the air duct)
    {"kind": "box", "at": [8.75, 6.2], "size": [0.5, 2.6, 1.08], "look": "wood"},                                    # (the bar)
    {"kind": "box", "at": [8.72, 6.2], "size": [0.64, 2.7, 0.05], "up": 1.08, "look": "wood"},
    {"kind": "box", "at": [9.85, 6.2], "size": [0.25, 2.4, 2.0], "look": "wood"},
    {"kind": "person", "at": [9.4, 6.0], "turn": 90}]


# ------------------------------------------------------------------ effects made for this room ----
def _effect(fid, name, about, colors, nodes, links, tags):
    g = {"version": 1, "nodes": nodes, "links": links}
    errors = graph.validate(g)
    assert not errors, f"{fid}: {errors}"
    return {"id": fid, "name": name, "description": about, "kind": "music", "scene": "graph", "source": "fixed", "colors": colors, "speed": SPEED,
            "energy": 50, "audio": False, "genres": [], "tags": ["yours", "nodes", *tags], "builtin": False, "calm_safe": True, "graph": g, "by": "Lightshaders"}


def club_effects():
    """Short functions in Code nodes. pos is metres in the room (x from the left wall, y from the back wall, z down from the ceiling): the
    Output's origin is the corner. Beats come from the music that is heard, or else from the effect's speed."""
    out = {"id": "out", "type": "output", "x": 620, "y": 40, "params": {"space": "world", "origin": "custom", "origin_xyz": [0.0, 0.0, 0.0]}}

    def code(cid, source, y=40):
        return {"id": cid, "type": "code", "x": 40, "y": y, "params": {"source": source.strip() + "\n"}}
    colour = {"from": ["c", "result"], "to": ["out", "color"]}

    def plain(fid, name, about, colors, source, *tags):
        return _effect(fid, name, about, colors, [code("c", source), out], [colour], ["code", *tags])

    def aimed(fid, name, about, colors, source, where):
        aim = {"id": "aim", "type": "aim", "x": 620, "y": 340, "params": {}}
        return _effect(fid, name, about, colors, [code("c", source), code("where", where, 440), out, aim],
                       [colour, {"from": ["where", "result"], "to": ["aim", "point"]}], ["code", "moving heads"])
    return [
        plain("demo-doors", "Doors Open", "A warm, slow glow that wanders through the room.", ["#ff7a2b", "#ff3d1f", "#ffb35c"], """
// embers: two warm colours, brighter and darker in slow patches
float3 main(float3 pos, float time)
{
    float n = noise(float3(pos.x * 0.35, pos.y * 0.35, time * 0.12));
    float3 warm = lerp(float3(1.0, 0.16, 0.03), float3(1.0, 0.46, 0.12), n);
    return warm * (0.45 + 0.55 * smoothstep(0.25, 0.8, n));
}"""),
        plain("demo-acid-line", "Acid Line", "Lines of light run along the tubes from the DJ out over the floor.", ["#b6ff1f", "#3dff6b", "#f4ffd0"], """
// one line on each side of the room, half a lap apart; a lap takes 4 beats
float3 main(float3 pos, float beats)
{
    float side = pos.x > 5.0 ? 0.5 : 0.0;
    float run = frac(beats * 0.25 + side - (pos.y - 3.0) / 4.0);
    float tail = pow(1.0 - run, 5.0) * smoothstep(0.0, 0.04, run);
    float3 acid = lerp(float3(0.10, 0.95, 0.12), float3(0.72, 1.0, 0.06), tail);
    return acid * (0.05 + 0.95 * tail);
}""", "tubes"),
        plain("demo-four-floor", "Four on the Floor", "A soft push from the DJ booth on every beat.", ["#ff1f6b", "#7a1fff", "#1f2bff"], """
// each beat leaves the booth and reaches the back of the room a third of a beat later
float3 main(float3 pos, float beats)
{
    float d = length(pos.xy - float2(5.0, 1.2));
    float push = exp(-3.0 * frac(beats - d * 0.05));
    float3 c = lerp(float3(1.0, 0.05, 0.28), float3(0.20, 0.06, 1.0), saturate(d / 6.0));
    return c * (0.10 + 0.90 * push);
}"""),
        plain("demo-level-wall", "Level Meters", "The tubes behind the DJ as level meters that jump with the beat.", ["#00e1ff", "#7a3dff", "#ff2b8b"], """
// up: 0 at the bottom of a tube, 1 at its top. Every tube has a level of its own
float3 main(float3 pos, float beats)
{
    float up = saturate((2.3 - pos.z) / 1.7);
    float own = noise(float2(round(pos.x / 0.7) * 3.7, beats * 0.5));
    float level = 0.15 + 0.85 * own * (0.74 + 0.26 * exp(-3.0 * frac(beats)));
    float lit = smoothstep(level + 0.2, level - 0.14, up);       // (a soft edge: a hard one makes single LEDs flash)
    float3 c = up < 0.55 ? lerp(float3(0.0, 0.7, 1.0), float3(0.35, 0.12, 1.0), up / 0.55) : lerp(float3(0.35, 0.12, 1.0), float3(1.0, 0.08, 0.38), (up - 0.55) / 0.45);
    return c * (0.03 + 0.97 * lit);
}""", "tubes"),
        plain("demo-booth-waves", "Booth Waves", "Waves cross the front of the booth: four lines of LEDs as a small screen.", ["#00d9ff", "#ff2bd6", "#1e3cff"], """
// two waves that lean different ways; where they meet it is bright
float3 main(float3 pos, float beats)
{
    float a = sin(pos.x * 5.0 + pos.z * 6.0 - beats * PI * 0.5);
    float b = sin(pos.x * 3.0 - pos.z * 9.0 + beats * PI * 0.25);
    float w = saturate(0.5 + 0.28 * (a + b));
    return lerp(float3(0.02, 0.06, 0.55), lerp(float3(0.0, 0.85, 1.0), float3(1.0, 0.12, 0.75), 0.5 + 0.5 * b), w * w) * (0.15 + 0.85 * w);
}"""),
        plain("demo-uplight-climb", "Wall Colours", "The walls change colour every four beats, one light after another.", ["#7a1fff", "#ff1f4b", "#1f5bff"], """
// three colours in turn; the change runs from the DJ towards the door
float3 wall(float i)
{
    float k = frac(i / 3.0);
    return k < 0.2 ? float3(0.42, 0.04, 1.0) : k < 0.5 ? float3(1.0, 0.04, 0.16) : float3(0.05, 0.16, 1.0);
}
float3 main(float3 pos, float beats)
{
    float t = beats / 4.0 - pos.y * 0.12, i = floor(t);
    return 0.9 * lerp(wall(i - 1.0), wall(i), smoothstep(0.0, 0.35, frac(t)));
}"""),
        plain("demo-swell", "Blinder Swell", "Rises for 16 beats, then lets go. For the blinders and strobes: a slow swell, never a flash.", ["#ffd9a0", "#fff1d6"], """
// dark for half of it, then faster and faster up; down again within two beats
float3 main(float beats)
{
    float t = frac(beats / 16.0);
    float up = pow(saturate((t - 0.5) / 0.5), 3.0), down = exp(-t * 16.0) * (1.0 - smoothstep(0.1, 0.2, t));
    return float3(1.0, 0.72, 0.42) * 0.9 * max(up, down);
}"""),
        aimed("demo-heads-fan", "Heads: Fan", "The moving heads open and close like a fan while they nod over the floor.", ["#00c2ff", "#1e3cff", "#7af0ff"], """
// blue at the back, cyan in front; a little brighter on the beat
float3 main(float3 pos, float beats)
{
    float3 c = lerp(float3(0.06, 0.16, 1.0), float3(0.0, 0.85, 1.0), smoothstep(2.0, 5.5, pos.y));
    return c * (0.70 + 0.30 * exp(-3.0 * frac(beats)));
}""", """
// pos is the head's own place. Those that hang aim at the floor, those on the stage at the ceiling
float3 main(float3 pos, float beats)
{
    float slow = sin(beats * PI / 8.0);
    float x = 5.0 + (pos.x - 5.0) * (0.95 + 0.55 * slow);
    float y = 5.0 + 1.8 * sin(beats * PI / 8.0 + pos.y);
    if (pos.y > 4.0) y = 3.6 + 0.9 * sin(beats * PI / 8.0 + pos.y);   // the second truss: towards the DJ, never straight under itself
    return pos.z > 2.0 ? float3(5.0 + (pos.x - 5.0) * (0.2 - 0.9 * slow), 4.2 + 1.0 * sin(beats * PI / 8.0 + pos.y), 0.0) : float3(x, y, 3.6);
}"""),
        aimed("demo-heads-circle", "Heads: Circling", "The moving heads draw circles on the dance floor, each a little behind the one beside it.", ["#ff2bd6", "#ff3d1f", "#7a3dff"], """
// pink and red, left and right
float3 main(float3 pos)
{
    return lerp(float3(1.0, 0.10, 0.75), float3(1.0, 0.14, 0.05), smoothstep(2.0, 8.0, pos.x));
}""", """
// a lap takes 16 beats
float3 main(float3 pos, float beats)
{
    float a = beats * PI / 8.0 + pos.x * 0.8 + pos.y * 0.5;
    float2 at = float2(5.0 + 2.6 * cos(a), 5.2 + 1.7 * sin(a));
    if (pos.y > 4.0) at.y = 3.6 + 0.9 * sin(a);                       // the second truss: towards the DJ, never straight under itself
    if (pos.z > 2.0) at.y = 4.2 + 1.0 * sin(a);                       // from the stage: up between the trusses
    return float3(at.x, at.y, pos.z > 2.0 ? 0.0 : 3.6);
}"""),
        aimed("demo-heads-haze", "Heads: In the Haze", "Slow blue and violet beams up into the haze, between the trusses. The washes rest.", ["#1e3cff", "#7a1fff", "#3d6bff"], """
// the first truss blue, the stage violet, the second truss dark; it breathes over 16 beats
float3 main(float3 pos, float beats)
{
    if (pos.y > 4.0) return float3(0.0, 0.0, 0.0);
    float3 c = pos.z > 2.0 ? float3(0.42, 0.06, 1.0) : float3(0.05, 0.14, 1.0);
    return c * (0.75 + 0.25 * sin(beats * PI / 8.0 + pos.x));
}""", """
// a line on the ceiling that opens and closes over 32 beats
float3 main(float3 pos, float beats)
{
    if (pos.y > 4.0) return float3(pos.x, 3.6, 3.6);             // (dark, and ready for what comes next)
    float slow = sin(beats * PI / 16.0);
    return float3(5.0 + (pos.x - 5.0) * (0.55 + 0.45 * slow), 4.3 + 0.35 * sin(beats * PI / 16.0 + pos.x), 0.1);
}""")]


# ------------------------------------------------------------------ the show, and the looks ----
def club_show():
    """The Timeline's demo show: a track for each part of the room, clips that crossfade, and cues. Warm-up and Breakdown hold: the lights
    keep moving until GO. The warm light is there from the first moment: the Timeline opens at 0:00, and shouldn't open on a dark room. The CO2 jets are drawn at the two drops. It loops, back to Doors."""
    def track(gid, name, *clips):
        return {"id": f"t-{gid}", "name": name, "group": gid, "mute": False,
                "clips": [{"id": f"k-{gid}-{i + 1}", "fx": "demo-" + fx, "start": start, "length": end - start, "fade_in": fin, "fade_out": fout, "level": level}
                          for i, (fx, start, end, fin, fout, level) in enumerate(clips)]}
    return {"id": "s-club-night", "name": "Club night", "length": 240, "loop": True, "tracks": [
        track("pars", "Pars", ("doors", 0, 80, 0, 5, 1), ("four-floor", 90, 150, 0.5, 3, 0.8), ("doors", 147, 180, 3, 0.5, 0.4), ("four-floor", 180, 234, 0.5, 6, 0.8)),
        track("uplights", "Uplights", ("doors", 0, 40, 0, 6, 1), ("uplight-climb", 34, 240, 6, 5, 1)),
        track("ceiling", "Ceiling tubes", ("drifting-pools", 0, 40, 1.5, 6, 0.5), ("acid-line", 34, 88, 6, 1, 0.8), ("four-floor", 90, 152, 0.5, 4, 1), ("ripples", 148, 180, 4, 0.5, 0.6),
              ("acid-line", 180, 240, 0.5, 6, 1)),
        track("djwall", "DJ wall", ("doors", 0, 40, 0, 6, 0.6), ("level-wall", 34, 88, 6, 1, 0.8), ("level-wall", 90, 152, 0.5, 4, 1), ("curtains", 148, 180, 4, 0.5, 0.5), ("level-wall", 180, 240, 0.5, 6, 1)),
        track("booth", "Booth", ("booth-waves", 0, 240, 1.5, 6, 0.8)),
        track("heads", "Moving heads", ("doors", 0, 36, 0, 6, 0.6), ("heads-circle", 30, 80, 6, 5, 0.6), ("heads-fan", 90, 154, 0.5, 4, 1), ("heads-haze", 150, 180, 4, 0.5, 1), ("heads-circle", 180, 236, 0.5, 6, 1)),
        track("bar", "Bar", ("doors", 0, 240, 0, 6, 0.9)),
        track("hits", "Blinders and strobes", ("swell", 75, 92, 1, 1, 0.9), ("swell", 165, 182, 1, 1, 0.9))],
        "cues": [{"id": "q-doors", "name": "Doors", "at": 0, "hold": False, "fade": 3}, {"id": "q-warm-up", "name": "Warm-up", "at": 40, "hold": True, "fade": 3},
                 {"id": "q-build", "name": "Build", "at": 75, "hold": False, "fade": 2}, {"id": "q-drop", "name": "Drop", "at": 90, "hold": False, "fade": 0.3, "jets": 2},
                 {"id": "q-breakdown", "name": "Breakdown", "at": 152, "hold": True, "fade": 4}, {"id": "q-second-drop", "name": "Second drop", "at": 180, "hold": False, "fade": 0.3, "jets": 2.5},
                 {"id": "q-last-track", "name": "Last track", "at": 225, "hold": False, "fade": 4}]}


COLOURS = [("p-acid", "Acid green", "#a8ff1f"), ("p-blue", "Deep blue", "#1e3cff"), ("p-pink", "Hot pink", "#ff2b8b"), ("p-amber", "Amber", "#ff8a1f"), ("p-violet", "Violet", "#7a1fff"),
           ("p-white", "Warm white", "#ffd9a8")]
PLACES = [("p-dj", "The DJ", [5.0, 0.95, 1.8]), ("p-floor", "Middle of the floor", [5.0, 5.2, H]), ("p-bar", "The bar", [8.75, 6.2, 2.4]), ("p-up", "Up in the haze", [5.0, 4.4, 0.2]),
          ("p-round", "Round the floor (spots)", {"path": "circle", "at": [5.0, 5.2, H], "size": [2.6, 1.6], "time": 12, "spread": 1}),
          ("p-front", "Round the front (washes)", {"path": "circle", "at": [5.0, 3.6, H], "size": [2.6, 0.9], "time": 12, "spread": 1})]   # (for the washes: never straight under them)
FILL = {f"n-demowash{i + 1}": [x, y, H] for i, (x, y) in enumerate(((2.0, 3.4), (4.2, 6.9), (5.8, 3.4), (7.6, 6.9)))}      # (a place each: the whole floor)


def club_looks(members):
    """Palettes, looks and the cue list "Night": the same evening by hand, a GO at a time. members: {group: [(device, strip)]}."""
    def items(**groups):
        """group=(level, colour's palette, place's palette or {device: a place of its own})"""
        out = []
        for gid, (level, colour, place) in groups.items():
            use = {**({"color": colour} if colour else {}), **({"position": place} if isinstance(place, str) else {})}
            out += [{"mac": m, "output": o, "level": level, **({"use": use} if use else {}), **({"aim": place[m]} if isinstance(place, dict) else {})} for m, o in members[gid]]
        return out
    dark = (0, None, None)
    looks = [("l-doors", "Doors", 4, items(pars=(0.35, "p-amber", None), uplights=(0.6, "p-amber", None), ceiling=(0.15, "p-amber", None), djwall=(0.2, "p-pink", None), booth=(0.5, "p-amber", None),
                                           bar=(0.9, "p-white", None), spots=dark, washes=(0.4, "p-amber", FILL), beams=dark, hits=dark)),
             ("l-warm-up", "Warm-up", 5, items(pars=(0.3, "p-violet", None), uplights=(0.9, "p-violet", None), ceiling=(0.4, "p-blue", None), djwall=(0.6, "p-violet", None), booth=(0.8, "p-pink", None),
                                               bar=(0.8, "p-amber", None), spots=(0.5, "p-blue", "p-dj"), washes=(0.5, "p-violet", "p-front"), beams=dark, hits=dark)),
             ("l-peak", "Peak", 1, items(pars=(0.8, "p-pink", None), uplights=(1, "p-blue", None), ceiling=(1, "p-acid", None), djwall=(1, "p-pink", None), booth=(1, "p-acid", None),
                                         bar=(0.6, "p-pink", None), spots=(1, "p-white", "p-round"), washes=(1, "p-blue", "p-front"), beams=(1, "p-acid", "p-up"), hits=dark)),
             ("l-breakdown", "Breakdown", 6, items(pars=dark, uplights=(0.35, "p-blue", None), ceiling=(0.1, "p-blue", None), djwall=(0.3, "p-blue", None), booth=(0.4, "p-blue", None), bar=(0.5, "p-amber", None),
                                                   spots=(0.8, "p-blue", "p-up"), washes=dark, beams=(0.7, "p-violet", "p-up"), hits=dark)),
             ("l-lights-up", "House lights", 5, items(pars=(1, "p-white", None), uplights=(1, "p-white", None), ceiling=(0.8, "p-white", None), djwall=(0.4, "p-white", None), booth=(0.4, "p-white", None),
                                                      bar=(1, "p-white", None), spots=dark, washes=(1, "p-white", FILL), beams=dark, hits=(0.3, "p-white", None)))]
    cues = [("doors", "Doors"), ("warm-up", "Warm-up"), ("peak", "Peak"), ("breakdown", "Breakdown"), ("peak", "Peak again"), ("lights-up", "House lights")]
    return {"version": 1,
            "palettes": [{"id": i, "name": n, "kind": "color", "color": c} for i, n, c in COLOURS] + [{"id": i, "name": n, "kind": "position", "aim": a} for i, n, a in PLACES],
            "looks": [{"id": i, "name": n, "fade": f, "items": x} for i, n, f, x in looks],
            "lists": [{"id": "x-night", "name": "Night", "mix": "latest", "loop": False, "ahead": True,
                       "cues": [{"id": f"y-{k + 1}", "look": "l-" + look, "name": n} for k, (look, n) in enumerate(cues)]}],
            "pages": [{"id": "g-club", "name": "Club", "slots": [{"list": "x-night"}, {"look": "l-lights-up"}]}]}


def build():
    import outputs
    strips = []                                      # (device, group, LEDs, shape) in show order
    for i in range(8):                               # behind the DJ, bottom to top, 0.7 m apart
        x = round(2.55 + 0.7 * i, 3)
        strips.append(("DJ wall", "djwall", 102, {"kind": "line", "a": [x, 0.1, 2.3], "b": [x, 0.1, 0.6]}))
    for flip in (False, True):                       # two zigzags over the floor, from the DJ outwards
        zig = [(1.7 if k % 2 == 0 else 3.0, 3.0 + k) for k in range(5)]
        zig = [(W - x if flip else x, y) for x, y in zig]
        for (x0, y0), (x1, y1) in zip(zig, zig[1:]):
            strips.append(("Ceiling tubes", "ceiling", 96, {"kind": "line", "a": [x0, y0, 0.12], "b": [x1, y1, 0.12]}))
    for k in range(4):                               # across the booth's front, the top line first
        strips.append(("Booth", "booth", 132, {"kind": "line", "a": [3.9, 1.92, round(2.4 + 0.2 * k, 2)], "b": [6.1, 1.92, round(2.4 + 0.2 * k, 2)]}))
    strips.append((BAR["name"], "bar", 2 * PER_M, {"kind": "line", "a": [8.48, 5.2, 2.55], "b": [8.48, 7.2, 2.55]}))

    devices, tubes, members = [], [], {gid: [] for gid, *_ in GROUPS}
    for dev, gid, n, shape in strips:
        d = next((d for d in devices if d["name"] == dev), None)
        if d is None:
            d = {**BAR, "strips": []} if dev == BAR["name"] else \
                {"mac": "v-demo-" + dev.lower().replace(" ", "-"), "name": dev, "strips": [], "virtual": True}
            devices.append(d)
        d["strips"].append(n)
        members[gid].append((d["mac"], len(d["strips"])))
        tubes.append({"mac": d["mac"], "output": len(d["strips"]), "shape": shape})
    width = {p["id"]: len(p["channels"]) for p in (*outputs.BUILTIN, *PROFILES)}
    free = {1: 1, 2: 1}
    for name, mac, profile, gid, u, (x, y, z), mount in FIXTURES:
        devices.append({"mac": mac, "name": name, "strips": [1], "universe": f"u-demo{u}", "channel": free[u],
                        "fixture": {"profile": profile, "cells": 1, **({"effects": True} if gid in ("spots", "washes", "beams") else {})}})
        free[u] += width[profile]
        tubes.append({"mac": mac, "output": 1, "shape": {"kind": "line", "a": [round(x - 0.005, 3), y, z], "b": [round(x + 0.005, 3), y, z]}, **({"mount": mount} if mount else {})})
        if gid:
            members[gid].append((mac, 1))
            if gid in ("spots", "washes", "beams"):
                members["heads"].append((mac, 1))
    profiles = outputs.clean_profiles(PROFILES, strict=True)
    devices = projects.clean_devices(outputs.expand_profiles(devices, profiles))
    layout = {"units": "m", "axes": "x from the left wall, y from the back wall (behind the DJ) to the front, z below the ceiling (down = positive)",
              "room": {"size": [W, D], "height": H}, "scenery": SCENERY, "tubes": tubes}
    groups = [{"id": gid, "name": name, "color": c, "members": [{"mac": m, "output": o} for m, o in members[gid]]} for gid, name, c in GROUPS]

    custom, pool = club_effects(), {}
    for p in sorted(glob.glob(os.path.join(ROOT, "graphs", "examples", "*.json"))):
        key = os.path.splitext(os.path.basename(p))[0]
        ex = json.load(open(p, encoding="utf-8"))
        g = {k: ex[k] for k in ("version", "nodes", "links") if k in ex}
        errors = graph.validate(g)
        assert not errors, f"{key}: {errors}"
        custom.append({"id": "demo-" + key.replace("_", "-"), "name": ex.get("name") or key, "description": (ex.get("description") or "")[:120],
                       "kind": "music", "scene": "graph", "source": "fixed", "colors": PALETTES.get(key, ["#ffa02b"]),
                       "speed": 50, "energy": 50, "audio": False, "genres": [], "tags": ["yours", "nodes"],
                       "builtin": False, "calm_safe": "calm" in (ex.get("description") or "").lower(),
                       "graph": g, "by": "Lightshaders"})
    custom += [zones_effect(groups[:8]), controls_effect()]
    pool = {fx["id"]: True for fx in custom}

    layout = projects.clean_layout(layout, devices, strict=True)
    parts = {"devices": outputs.by_reference(devices, profiles), "layout": layout,
             "fx": projects.clean_fx({"custom": custom, "pool": pool}), "settings": projects.clean_settings({"calm": False, "strobe_limit": {"on": True, "per_second": 3}}),
             "groups": projects.clean_groups(groups, devices), "fixtures": profiles, "universes": outputs.clean_universes(UNIVERSES)}
    outputs.check_universes([], devices, (), parts["universes"])
    fx_ids = projects.fx_ids_of(parts["fx"])
    parts["controls"] = projects.clean_controls(CONTROLS, fx_ids)
    import programmer
    import timeline
    parts["outputs"] = outputs.clean_outputs(OUTPUTS)
    parts["shows"] = timeline.clean_shows([club_show()])
    parts["looks"] = programmer.clean_doc(club_looks(members))
    for s in parts["shows"]:
        gone = timeline.missing(s, fx_ids, {g["id"] for g in parts["groups"]})
        assert not gone["effects"] and not gone["groups"], gone
    meta = {"format": projects.FORMAT, "version": projects.VERSION, "name": "Demo room",
            "created": "2026-12-28T00:00:00", "example": True,
            "about": "A made-up small club: a DJ stage, a dance floor and a bar, with LED tubes, moving heads, pars, blinders, strobes, smoke and CO2. "
                     "Try effects, shows and outputs without any hardware: everything it sends goes to this computer.",
            "about_sv": "En påhittad liten klubb: en scen för DJ:n, ett dansgolv och en bar, med LED-rör, rörliga strålkastare, parlampor, blinders, stroboskop, rök och CO2. "
                        "Prova effekter, shower och utgångar utan någon hårdvara: allt den skickar går till den här datorn."}
    return meta, parts


def main():
    meta, parts = build()
    os.makedirs(OUT, exist_ok=True)
    files = {"project.json": meta, **{f"{k}.json": v for k, v in parts.items()}}
    for name, data in files.items():
        projects._write(os.path.join(OUT, name), data)
    leds = sum(n for d in parts["devices"] for n in d["strips"])
    print(f"wrote {os.path.relpath(OUT, ROOT)}: {len(parts['devices'])} devices, "
          f"{len(parts['layout']['tubes'])} strips, {leds} LEDs, {len(parts['fx']['custom'])} effects, "
          f"{len(parts['groups'])} groups, {len(parts['controls'])} controls, {len(parts['shows'])} show, {len(parts['looks']['looks'])} looks")


if __name__ == "__main__":
    main()
