"""Tests for tools/qxw_import.py (a QLC+ workspace as a Lightshaders project).   python -s tests/test_qxw_import.py

Plain asserts, no pytest: every test_* function runs; exit 1 if any fails. A small made-up workspace (.qxw) and
fixture definitions (.qxf) are written to a temp folder; the installed QLC+ definitions are not read, and no real
workspace is used. The project file is checked twice: against the phase 14a channel and universe forms directly
(check_profile, below), and with the project code itself (outputs.clean_profiles, projects.parse, Store.import_file
in a temp folder, outputs.Fixture)."""

import json
import os
import sys
import tempfile
import time
import traceback
from pathlib import Path

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "tools"))

import numpy as np  # noqa: E402

import fixture_defs  # noqa: E402
import outputs  # noqa: E402
import projects  # noqa: E402
import qxw_import as Q  # noqa: E402

Q.DEFAULT_DIRS = []                              # only the made-up definitions below

PAR = """<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE FixtureDefinition>
<FixtureDefinition xmlns="http://www.qlcplus.org/FixtureDefinition">
 <Manufacturer>Testco</Manufacturer>
 <Model>Test Par</Model>
 <Type>Color Changer</Type>
 <Channel Name="Master dimmer" Preset="IntensityMasterDimmer"/>
 <Channel Name="Red"><Group Byte="0">Intensity</Group><Colour>Red</Colour></Channel>
 <Channel Name="Green" Preset="IntensityGreen"/>
 <Channel Name="Blue" Preset="IntensityBlue"/>
 <Channel Name="Shutter">
  <Group Byte="0">Shutter</Group>
  <Capability Min="0" Max="7" Preset="ShutterClose">Closed</Capability>
  <Capability Min="8" Max="15" Preset="ShutterOpen">Open</Capability>
  <Capability Min="16" Max="255" Preset="StrobeSlowToFast">Strobe slow to fast</Capability>
 </Channel>
 <Channel Name="Mode">
  <Group Byte="0">Effect</Group>
  <Capability Min="0" Max="9">Auto program</Capability>
  <Capability Min="10" Max="255">Manual (DMX)</Capability>
 </Channel>
 <Mode Name="6ch">
  <Channel Number="0">Master dimmer</Channel><Channel Number="1">Red</Channel><Channel Number="2">Green</Channel>
  <Channel Number="3">Blue</Channel><Channel Number="4">Shutter</Channel><Channel Number="5">Mode</Channel>
 </Mode>
 <Mode Name="3ch">
  <Channel Number="0">Red</Channel><Channel Number="1">Green</Channel><Channel Number="2">Blue</Channel>
 </Mode>
</FixtureDefinition>
"""

BAR = """<?xml version="1.0" encoding="UTF-8"?>
<FixtureDefinition xmlns="http://www.qlcplus.org/FixtureDefinition">
 <Manufacturer>Testco</Manufacturer>
 <Model>Test Bar</Model>
 <Type>LED Bar (Pixels)</Type>
 <Channel Name="R" Preset="IntensityRed"/><Channel Name="G" Preset="IntensityGreen"/>
 <Channel Name="B" Preset="IntensityBlue"/><Channel Name="Dim" Preset="IntensityDimmer"/>
 <Mode Name="4 cells">
""" + "".join(f'  <Channel Number="{3 * h + i}">{c}</Channel>\n' for h in range(4) for i, c in enumerate("RGB")) + """
  <Channel Number="12">Dim</Channel>
""" + "".join(f"  <Head><Channel>{3 * h}</Channel><Channel>{3 * h + 1}</Channel><Channel>{3 * h + 2}</Channel></Head>\n"
              for h in range(4)) + """ </Mode>
</FixtureDefinition>
"""

# A dimmer and a strobe on one channel (ClubSpot- and TMH-8-like), pan with a QLC+ Default, a gobo wheel; and a wash
# mode with a plain dimmer and its fine channel
HEAD = """<?xml version="1.0" encoding="UTF-8"?>
<FixtureDefinition xmlns="http://www.qlcplus.org/FixtureDefinition">
 <Manufacturer>Testco</Manufacturer>
 <Model>Test Head</Model>
 <Type>Moving Head</Type>
 <Channel Name="Pan" Preset="PositionPan" Default="100"/>
 <Channel Name="Tilt" Preset="PositionTilt"/>
 <Channel Name="Dimmer/strobe">
  <Group Byte="0">Intensity</Group>
  <Capability Min="0" Max="7">Closed</Capability>
  <Capability Min="8" Max="134">Dimmer 0 to 100 %</Capability>
  <Capability Min="135" Max="239">Strobe</Capability>
  <Capability Min="240" Max="255">Open</Capability>
 </Channel>
 <Channel Name="Gobo"><Group Byte="0">Gobo</Group><Capability Min="0" Max="7">Open</Capability>
  <Capability Min="8" Max="15" Preset="GoboMacro" Res1="Others/gobo00001.svg">Gobo 1</Capability>
  <Capability Min="16" Max="255">Rainbow effect</Capability></Channel>
 <Channel Name="Dimmer" Preset="IntensityDimmer"/>
 <Channel Name="Dimmer fine" Preset="IntensityDimmerFine"/>
 <Channel Name="Red" Preset="IntensityRed"/><Channel Name="Green" Preset="IntensityGreen"/>
 <Channel Name="Blue" Preset="IntensityBlue"/>
 <Mode Name="8bit">
  <Channel Number="0">Pan</Channel><Channel Number="1">Tilt</Channel><Channel Number="2">Dimmer/strobe</Channel>
  <Channel Number="3">Gobo</Channel>
 </Mode>
 <Mode Name="wash">
  <Channel Number="0">Pan</Channel><Channel Number="1">Tilt</Channel><Channel Number="2">Dimmer</Channel>
  <Channel Number="3">Dimmer fine</Channel><Channel Number="4">Red</Channel><Channel Number="5">Green</Channel>
  <Channel Number="6">Blue</Channel>
 </Mode>
</FixtureDefinition>
"""

# A moving spot with no colour mixing: 16-bit pan (a preset fine) and tilt (QLC+'s old Tilt group, Byte 1), a
# Shutter-group channel that carries the brightness, colour macros as a wheel (Res1, the older Color attribute, a
# colour's name, a split colour and a cycling macro), a gobo index, a reset channel, a zoom and an unknown channel
SPOT = """<?xml version="1.0" encoding="UTF-8"?>
<FixtureDefinition xmlns="http://www.qlcplus.org/FixtureDefinition">
 <Manufacturer>Testco</Manufacturer>
 <Model>Test Spot</Model>
 <Type>Moving Head</Type>
 <Channel Name="Pan" Preset="PositionPan"/>
 <Channel Name="Pan fine" Preset="PositionPanFine"/>
 <Channel Name="Tilt"><Group Byte="0">Tilt</Group></Channel>
 <Channel Name="Tilt fine"><Group Byte="1">Tilt</Group></Channel>
 <Channel Name="Shutter">
  <Group Byte="0">Shutter</Group>
  <Capability Min="0" Max="0" Preset="ShutterClose">Closed</Capability>
  <Capability Min="1" Max="63">Dimmer</Capability>
  <Capability Min="64" Max="95" Preset="ShutterOpen">Open</Capability>
  <Capability Min="96" Max="127">Strobe speed</Capability>
  <Capability Min="128" Max="139">Reset</Capability>
  <Capability Min="140" Max="159" Preset="ShutterClose">Closed</Capability>
  <Capability Min="160" Max="255" Preset="StrobeRandom">Random strobe</Capability>
 </Channel>
 <Channel Name="Color macros">
  <Group Byte="0">Colour</Group>
  <Capability Min="0" Max="9">No function</Capability>
  <Capability Min="10" Max="29" Preset="ColorMacro" Res1="#FF0000">Red</Capability>
  <Capability Min="30" Max="49" Color="#ffa000">Orange</Capability>
  <Capability Min="50" Max="69" Preset="ColorMacro">Yellow</Capability>
  <Capability Min="70" Max="89" Preset="ColorDoubleMacro" Res1="#ffff00" Res2="#00ff00">Yellow/Green</Capability>
  <Capability Min="90" Max="109" Preset="ColorMacro" Res1="#0000ff">Blue</Capability>
  <Capability Min="110" Max="199">Color change macro</Capability>
  <Capability Min="200" Max="255" Preset="RotationClockwiseSlowToFast">Scroll CW</Capability>
 </Channel>
 <Channel Name="Gobo rotation">
  <Group Byte="0">Gobo</Group>
  <Capability Min="0" Max="127">Index</Capability>
  <Capability Min="128" Max="255">Rotation CW</Capability>
 </Channel>
 <Channel Name="Reset">
  <Group Byte="0">Maintenance</Group>
  <Capability Min="0" Max="199">No function</Capability>
  <Capability Min="200" Max="255" Preset="ResetAll">Reset all</Capability>
 </Channel>
 <Channel Name="Zoom" Preset="BeamZoomSmallBig"/>
 <Channel Name="Thing"><Capability Min="0" Max="255">Something</Capability></Channel>
 <Mode Name="10ch">
  <Channel Number="0">Pan</Channel><Channel Number="1">Pan fine</Channel><Channel Number="2">Tilt</Channel>
  <Channel Number="3">Tilt fine</Channel><Channel Number="4">Shutter</Channel><Channel Number="5">Color macros</Channel>
  <Channel Number="6">Gobo rotation</Channel><Channel Number="7">Reset</Channel><Channel Number="8">Zoom</Channel>
  <Channel Number="9">Thing</Channel>
 </Mode>
</FixtureDefinition>
"""

# A dimmer with a strobe range on one channel (no closed range): a dimmer with ranges; and a wash whose
# "Dimmer/strobe" runs from bright to dark, so the RGB channels keep the brightness
DIMSTROBE = """<?xml version="1.0" encoding="UTF-8"?>
<FixtureDefinition xmlns="http://www.qlcplus.org/FixtureDefinition">
 <Manufacturer>Testco</Manufacturer>
 <Model>Test Dimstrobe</Model>
 <Type>Color Changer</Type>
 <Channel Name="Dimmer/strobe" Preset="IntensityMasterDimmer">
  <Capability Min="0" Max="127">Dimmer 0-100%</Capability>
  <Capability Min="128" Max="255" Preset="StrobeSlowToFast">Strobe slow to fast</Capability>
 </Channel>
 <Channel Name="Wash dimmer/strobe">
  <Group Byte="0">Intensity</Group>
  <Capability Min="0" Max="7">Closed</Capability>
  <Capability Min="8" Max="134">100% -> 0%</Capability>
  <Capability Min="135" Max="239">Strobe speed (slow -> fast)</Capability>
  <Capability Min="240" Max="255">Open</Capability>
 </Channel>
 <Channel Name="Red" Preset="IntensityRed"/><Channel Name="Green" Preset="IntensityGreen"/>
 <Channel Name="Blue" Preset="IntensityBlue"/>
 <Mode Name="4ch">
  <Channel Number="0">Dimmer/strobe</Channel><Channel Number="1">Red</Channel><Channel Number="2">Green</Channel>
  <Channel Number="3">Blue</Channel>
 </Mode>
 <Mode Name="wash">
  <Channel Number="0">Wash dimmer/strobe</Channel><Channel Number="1">Red</Channel><Channel Number="2">Green</Channel>
  <Channel Number="3">Blue</Channel>
 </Mode>
</FixtureDefinition>
"""

FOGGER = """<?xml version="1.0" encoding="UTF-8"?>
<FixtureDefinition xmlns="http://www.qlcplus.org/FixtureDefinition">
 <Manufacturer>Testco</Manufacturer>
 <Model>Test Fogger</Model>
 <Type>Smoke</Type>
 <Channel Name="Fog amount">
  <Group Byte="0">Intensity</Group>
  <Capability Min="0" Max="9">No fog output</Capability>
  <Capability Min="10" Max="255">Fog output</Capability>
 </Channel>
 <Mode Name="1ch"><Channel Number="0">Fog amount</Channel></Mode>
</FixtureDefinition>
"""

# an effect light with no dimmer, colour or shutter channel (Mojo Spin-like): its channels only hold values
EFFECT = """<?xml version="1.0" encoding="UTF-8"?>
<FixtureDefinition xmlns="http://www.qlcplus.org/FixtureDefinition">
 <Manufacturer>Testco</Manufacturer>
 <Model>Test Effect</Model>
 <Type>Scanner</Type>
 <Channel Name="Pattern"><Group Byte="0">Effect</Group>
  <Capability Min="0" Max="9">Blackout</Capability><Capability Min="10" Max="255">Patterns</Capability></Channel>
 <Channel Name="Rotation"><Group Byte="0">Effect</Group>
  <Capability Min="0" Max="3">Stop</Capability><Capability Min="4" Max="255">Rotation CW</Capability></Channel>
 <Channel Name="Swing"><Group Byte="0">Effect</Group><Capability Min="0" Max="255">Swing</Capability></Channel>
 <Mode Name="3ch">
  <Channel Number="0">Pattern</Channel><Channel Number="1">Rotation</Channel><Channel Number="2">Swing</Channel>
 </Mode>
</FixtureDefinition>
"""

DEFS = (("Testco-Test-Par", PAR), ("Testco-Test-Bar", BAR), ("Testco-Test-Head", HEAD), ("Testco-Test-Spot", SPOT),
        ("Testco-Test-Dimstrobe", DIMSTROBE), ("Testco-Test-Fogger", FOGGER), ("Testco-Test-Effect", EFFECT))


def fixture(fid, man, model, mode, name, addr, n, uni=0):
    return (f"  <Fixture><Manufacturer>{man}</Manufacturer><Model>{model}</Model><Mode>{mode}</Mode><ID>{fid}</ID>"
            f"<Name>{name}</Name><Universe>{uni}</Universe><Address>{addr}</Address><Channels>{n}</Channels></Fixture>\n")


def group(gid, name, heads):
    hs = "".join(f'<Head X="{i}" Y="0" Fixture="{f}">{h}</Head>' for i, (f, h) in enumerate(heads))
    return f'  <FixtureGroup ID="{gid}"><Name>{name}</Name><Size X="4" Y="1"/>{hs}</FixtureGroup>\n'


WORKSPACE = ("""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE Workspace>
<Workspace xmlns="http://www.qlcplus.org/Workspace" CurrentWindow="VirtualConsole">
 <Creator><Name>Q Light Controller Plus</Name><Version>4.14.1</Version><Author>Someone</Author></Creator>
 <Engine>
  <InputOutputMap>
   <Universe Name="Universe 1" ID="0">
    <Output Plugin="DMX USB" UID="Test DMX Interface (S/N: AB12CD34)" Line="0">
     <PluginParameters UniverseChannels="512"/>
    </Output>
   </Universe>
   <Universe Name="Universe 2" ID="1"/>
   <Universe Name="Stage" ID="2">
    <Output Plugin="E1.31" UID="10.0.0.5" Line="0"><PluginParameters outputUni="7" outputPriority="120"/></Output>
   </Universe>
  </InputOutputMap>
"""
             + fixture(0, "Testco", "Test Par", "6ch", "Wash L", 0, 6)
             + fixture(1, "Testco", "Test Par", "6ch", "Wash R", 6, 6)
             + fixture(2, "Testco", "Test Par", "3ch", "Front RGB", 12, 3)
             + fixture(3, "Testco", "Test Bar", "4 cells", "Bar", 20, 13)
             + fixture(4, "Testco", "Test Head", "8bit", "Spot 1", 40, 4)
             + fixture(5, "Testco", "Test Head", "wash", "Wash head", 50, 7)
             + fixture(6, "Testco", "Test Fogger", "1ch", "Fogger", 60, 1)
             + fixture(7, "Generic", "Generic", "3 Channel", "Dimmers 1-3", 70, 3)
             + fixture(8, "Generic", "Generic", "1 Channel", "Blinder", 73, 1)
             + fixture(9, "Generic", "Generic", "2 Channel", "Rökmaskin", 510, 2)
             + fixture(10, "Testco", "Unknown Model", "x", "Mystery", 80, 4)
             + fixture(11, "Testco", "Test Par", "3ch", "Other universe", 0, 3, uni=1)
             + fixture(12, "Testco", "Test Spot", "10ch", "Mover", 100, 10)
             + fixture(13, "Testco", "Test Dimstrobe", "4ch", "Dimstrobe", 120, 4)
             + fixture(14, "Testco", "Test Dimstrobe", "wash", "Down wash", 130, 4)
             + fixture(15, "Testco", "Test Effect", "3ch", "Effect", 140, 3)
             + fixture(16, "Testco", "Test Spot", "10ch", "Stage mover", 0, 10, uni=2)
             + group(0, "Front washes", [(0, 0), (1, 0), (3, 1), (3, 2), (4, 0)])
             + group(1, "Spots", [(4, 0)])
             + group(2, "Floor", [(2, 0), (7, 0), (7, 1), (7, 2)])
             + group(3, "Lost", [(10, 0)])
             + """  <ChannelsGroup ID="0" Name="Reds" Value="0">0,1</ChannelsGroup>
  <Function ID="0" Type="Scene" Name="Look 1"/>
  <Function ID="1" Type="Scene" Name="Look 2"/>
  <Function ID="2" Type="Chaser" Name="Chase"/>
  <Function ID="3" Type="EFX" Name="Circle"/>
  <Monitor DisplayMode="0" ShowLabels="0"><Grid Width="5" Height="5" Depth="5" Units="0"/></Monitor>
 </Engine>
 <VirtualConsole><Frame Caption=""><Button Caption="Go"/><Slider Caption="Master"/></Frame></VirtualConsole>
</Workspace>
""")
IMPORTED = {"Wash L", "Wash R", "Front RGB", "Bar", "Spot 1", "Wash head", "Fogger", "Dimmers 1-3", "Blinder",
            "Rökmaskin", "Other universe", "Mover", "Dimstrobe", "Down wash", "Effect", "Stage mover"}


class Tmp:
    def __enter__(self):
        self.td = tempfile.TemporaryDirectory()
        self.dir = Path(self.td.name)
        defs = self.dir / "defs" / "Testco"
        defs.mkdir(parents=True)
        for name, text in DEFS:
            (defs / f"{name}.qxf").write_text(text, encoding="utf-8")
        self.qxw = self.dir / "Test venue.qxw"
        self.qxw.write_text(WORKSPACE, encoding="utf-8")
        self.defs = self.dir / "defs"
        return self

    def __exit__(self, *a):
        self.td.cleanup()

    def convert(self, **kw):
        return Q.convert(self.qxw, [self.defs], **kw)


def by_name(doc):
    return {d["name"]: d for d in doc["devices"]}


def chan(fx, attr):
    """A profile's coarse attribute channel."""
    return next(c for c in fx["channels"] if isinstance(c, dict) and c.get("attr") == attr and not c.get("fine"))


def kinds(c):
    return [(r["from"], r["to"], r["kind"]) for r in c.get("ranges", [])]


# ---- the phase 14a forms (contract.md sections 1-3), checked without the project code ----
LEVELS = ("dimmer",) + Q.COLOURS


def check_profile(chs, cells=1):
    seen, coarse, fine = set(), set(), set()
    for i, c in enumerate(chs):
        if isinstance(c, str):
            assert c in LEVELS or (c.startswith("fine:") and c[5:] in LEVELS), c
            assert c not in seen, c
            seen.add(c)
            if not c.startswith("fine:"):
                coarse.add(c)
            continue
        assert isinstance(c, dict), c
        if "fixed" in c:
            assert c.keys() <= {"fixed", "name"} and 0 <= c["fixed"] <= 255, c
            continue
        a = c["attr"]
        assert a in Q.DRIVEN + Q.HELD, a
        if c.get("fine"):
            assert c.keys() <= {"attr", "fine", "name"} and c["fine"] is True, c
            assert a not in fine, c
            fine.add(a)
            continue
        assert c.keys() <= {"attr", "name", "home", "ranges"}, c
        assert a not in coarse, f"{a} twice"
        coarse.add(a)
        last = -1
        rs = c.get("ranges", [])
        assert len(rs) <= Q.MAX_RANGES
        for r in rs:
            assert r.keys() <= {"from", "to", "kind", "name", "color"}, r
            assert 0 <= r["from"] <= r["to"] <= 255 and r["from"] > last and r["kind"] in Q.KINDS, (c["name"], r)
            last = r["to"]
            if "color" in r:
                assert r["kind"] == "slot" and a in Q.COLOUR_WHEELS and Q._HEX.match(r["color"]), r
                assert r["color"] == r["color"].lower()
            if "name" in r:
                assert 0 < len(r["name"]) <= Q.MAX_NAME, r
    for a in fine:
        assert a in coarse, f"fine {a} without its coarse channel"
    for c in chs:
        if isinstance(c, dict) and "home" in c:
            assert 0 <= c["home"] <= (65535 if c["attr"] in fine else 255), c
    assert chs


def check_document(doc):
    uids = {u["id"] for u in doc.get("universes", [])}
    for u in doc.get("universes", []):
        assert u["id"].startswith("u-") and 1 <= len(u["outputs"]) <= 4 and 0 < len(u["name"]) <= Q.MAX_NAME, u
        for o in u["outputs"]:
            assert o["address_dropped"] is True and o.get("ip") is None and o.get("port") is None, o
            assert o["protocol"] in ("artnet", "sacn", "usbdmx"), o
    profiles = {p["id"]: p for p in doc.get("fixtures", [])}
    for p in profiles.values():
        check_profile(p["channels"], p["cells"])
    for d in doc["devices"]:
        assert d["universe"] in uids and 1 <= d["channel"] <= 512, d
        assert not ({"protocol", "ip", "port", "kind", "priority"} & d.keys()), d
        fx = d["fixture"]
        check_profile(fx["channels"], fx["cells"])
        if fx["profile"] in profiles:
            assert fx["channels"] == profiles[fx["profile"]]["channels"]


# ---- the tests ----
def test_builtin_copy_matches_outputs():
    have = {p["id"]: p["channels"] for p in outputs.BUILTIN}
    assert all(have.get(k) == v for k, v in Q.BUILTIN.items()), "outputs.BUILTIN changed a phase 9 profile"
    assert Q.COLOURS == outputs.COLOURS
    assert (Q.FORMAT, Q.VERSION, Q.MAX_NAME) == (projects.FORMAT, projects.VERSION, projects.MAX_NAME)
    assert Q.MAX_PROFILES == outputs.MAX_PROFILES and Q.GROUP_COLORS == projects.GROUP_COLORS
    assert Q.MAX_PROFILES_JSON == outputs.MAX_PROFILES_JSON
    assert Q.MAX_PROFILE_JSON == getattr(outputs, "MAX_PROFILE_JSON", Q.MAX_PROFILE_JSON)
    assert Q.MAX_FIXTURES == getattr(projects, "MAX_FIXTURES", Q.MAX_FIXTURES)
    assert Q.MAX_UNIVERSES == getattr(outputs, "MAX_UNIVERSE_LIST", Q.MAX_UNIVERSES)


def test_every_fixture_comes_in():
    with Tmp() as t:
        doc, s = t.convert()
    devs = by_name(doc)
    assert set(devs) == IMPORTED, set(devs) ^ IMPORTED
    why = {x["fixture"].split(" (")[0]: x["why"] for x in s["skipped"]}
    assert set(why) == {"Mystery"} and "definition" in why["Mystery"], why
    # names, address (QLC+ counts from 0, DMX from 1) and mode are kept
    w = devs["Wash R"]
    assert (w["channel"], w["qlcplus"]["mode"]) == (7, "6ch")
    assert devs["Blinder"]["channel"] == 74 and devs["Bar"]["channel"] == 21
    check_document(doc)
    # what each fixture drives and holds, in the summary
    rows = {x["fixture"].split(" (")[0]: x for x in s["imported"]}
    assert rows["Mover"]["drives"] == ["shutter", "color_wheel"], rows["Mover"]
    assert "pan 32768" in rows["Mover"]["holds"] and "control 0" in rows["Mover"]["holds"]
    assert rows["Effect"]["drives"] == [] and rows["Fogger"]["holds"] == ["fog 0"]


def test_level_channels_as_before():
    with Tmp() as t:
        doc, s = t.convert()
    devs = by_name(doc)
    par = devs["Wash L"]["fixture"]
    assert par["channels"][:4] == ["dimmer", "red", "green", "blue"]
    assert par["profile"].startswith("c-") and devs["Wash R"]["fixture"]["profile"] == par["profile"]
    assert devs["Front RGB"]["fixture"]["profile"] == "rgb"                 # a built-in one where it fits
    assert devs["Blinder"]["fixture"]["profile"] == "dimmer"
    bar = devs["Bar"]["fixture"]
    assert (bar["channels"], bar["cells"]) == (["red", "green", "blue", "dimmer"], 4) and devs["Bar"]["strips"] == [4]
    dims = devs["Dimmers 1-3"]
    assert (dims["fixture"]["channels"], dims["fixture"]["cells"], dims["strips"]) == (["dimmer"], 3, [3])
    head = devs["Wash head"]["fixture"]["channels"]
    assert head[2:] == ["dimmer", "fine:dimmer", "red", "green", "blue"], head
    assert head[0] == {"attr": "pan", "name": "Pan", "home": 100} and head[1]["home"] == 128   # its Default; the centre


def test_shutter_ranges_and_effect_channel():
    with Tmp() as t:
        doc, s = t.convert()
    par = by_name(doc)["Wash L"]["fixture"]
    sh = chan(par, "shutter")
    assert kinds(sh) == [(0, 7, "closed"), (8, 15, "open"), (16, 255, "strobe")] and sh["home"] == 8
    assert [r["name"] for r in sh["ranges"]] == ["Closed", "Open", "Strobe slow to fast"]   # the capability's text
    mode = chan(par, "effect")
    assert mode["home"] == 10 and kinds(mode) == [(0, 9, "other"), (10, 255, "other")]      # not "Auto program"


def test_a_dimmer_strobe_channel_carries_the_brightness():
    with Tmp() as t:
        doc, s = t.convert()
    devs = by_name(doc)
    spot = devs["Spot 1"]["fixture"]["channels"]                 # Intensity group: closed, dimmer, strobe, open
    assert [c.get("attr") for c in spot] == ["pan", "tilt", "shutter", "gobo"], spot
    sh = spot[2]
    assert kinds(sh) == [(0, 7, "closed"), (8, 134, "dimmer"), (135, 239, "strobe"), (240, 255, "open")]
    assert sh["home"] == 240
    gobo = spot[3]
    assert kinds(gobo) == [(0, 7, "slot"), (8, 15, "slot"), (16, 255, "other")] and gobo["home"] == 0
    assert "color" not in json.dumps(gobo)                       # (a gobo's picture isn't a colour)
    # a Shutter-group channel with a dimmer range (ClubSpot-like): closed twice, reset as other
    mover = devs["Mover"]["fixture"]
    sh = chan(mover, "shutter")
    assert kinds(sh) == [(0, 0, "closed"), (1, 63, "dimmer"), (64, 95, "open"), (96, 127, "strobe"),
                         (128, 139, "other"), (140, 159, "closed"), (160, 255, "strobe")], kinds(sh)
    assert sh["home"] == 64
    notes = " ".join(s["notes"]["Mover"])
    assert "carries the brightness on 1–63" in notes, notes


def test_a_dimmer_with_a_strobe_range():
    with Tmp() as t:
        doc, s = t.convert()
    devs = by_name(doc)
    ch = devs["Dimstrobe"]["fixture"]["channels"]
    assert ch[1:] == ["red", "green", "blue"]
    assert ch[0] == {"attr": "dimmer", "name": "Dimmer/strobe", "ranges": [
        {"from": 0, "to": 127, "kind": "dimmer", "name": "Dimmer 0-100%"},
        {"from": 128, "to": 255, "kind": "strobe", "name": "Strobe slow to fast"}]}, ch[0]
    # a dimmer range from bright to dark isn't used as the dimmer: the shutter opens while lit, RGB keep the brightness
    down = devs["Down wash"]["fixture"]["channels"]
    assert down[0]["attr"] == "shutter" and down[0]["home"] == 240 and down[1:] == ["red", "green", "blue"]
    assert kinds(down[0])[1] == (8, 134, "other")
    assert any("bright to dark" in n for n in s["notes"]["Down wash"])


def test_sixteen_bit_pan_and_tilt():
    with Tmp() as t:
        doc, s = t.convert()
    chs = by_name(doc)["Mover"]["fixture"]["channels"]
    assert chs[0] == {"attr": "pan", "name": "Pan", "home": 32768}                     # the centre, 16 bits
    assert chs[1] == {"attr": "pan", "fine": True, "name": "Pan fine"}                 # a preset fine channel
    assert chs[2] == {"attr": "tilt", "name": "Tilt", "home": 32768}
    assert chs[3] == {"attr": "tilt", "fine": True, "name": "Tilt fine"}               # QLC+'s Tilt group, Byte 1


def test_colour_macros_as_a_wheel():
    with Tmp() as t:
        doc, s = t.convert()
    devs = by_name(doc)
    wheel = chan(devs["Mover"]["fixture"], "color_wheel")
    rs = {r["name"]: r for r in wheel["ranges"]}
    assert rs["No function"]["kind"] == "none" and wheel["home"] == 0
    assert rs["Red"] == {"from": 10, "to": 29, "kind": "slot", "name": "Red", "color": "#ff0000"}     # Res1, lower case
    assert rs["Orange"]["color"] == "#ffa000"                    # the older Color attribute
    assert rs["Yellow"]["color"] == "#ffff00"                    # no resource: the colour's name
    assert rs["Yellow/Green"]["kind"] == "slot" and "color" not in rs["Yellow/Green"]    # a split colour: not picked
    assert rs["Color change macro"]["kind"] == "slot" and "color" not in rs["Color change macro"]
    assert rs["Scroll CW"]["kind"] == "rotate" and rs["Blue"]["color"] == "#0000ff"
    assert "follows the colour with 4 slots" in " ".join(s["notes"]["Mover"])
    # the other channels: gobo rotation, a reset as control, a zoom; an unknown channel stays a fixed value
    mover = devs["Mover"]["fixture"]
    assert kinds(chan(mover, "gobo_rotation")) == [(0, 127, "other"), (128, 255, "rotate")]
    ctl = chan(mover, "control")
    assert ctl["name"] == "Reset" and ctl["home"] == 0 and kinds(ctl) == [(0, 199, "none"), (200, 255, "other")]
    assert chan(mover, "zoom") == {"attr": "zoom", "name": "Zoom", "home": 0}
    assert mover["channels"][-1] == {"fixed": 0, "name": "Thing"}


def test_effect_light_and_fog():
    with Tmp() as t:
        doc, s = t.convert()
    devs = by_name(doc)
    eff = devs["Effect"]["fixture"]["channels"]                  # no dimmer, colour or shutter: every channel held
    assert [c.get("attr") for c in eff] == ["effect", "effect_speed", None] and eff[2] == {"fixed": 0, "name": "Swing"}
    assert eff[0]["home"] == 0 and kinds(eff[1]) == [(0, 3, "off"), (4, 255, "rotate")]
    assert any("every channel holds its value" in n for n in s["notes"]["Effect"])
    fog = devs["Fogger"]["fixture"]["channels"]                  # a definition's fog channel, held at "no fog"
    assert fog == [{"attr": "fog", "name": "Fog amount", "home": 0, "ranges": [
        {"from": 0, "to": 9, "kind": "off", "name": "No fog output"},
        {"from": 10, "to": 255, "kind": "other", "name": "Fog output"}]}], fog
    rok = devs["Rökmaskin"]["fixture"]                           # a Generic one named as a fog machine
    assert rok["channels"] == [{"attr": "fog", "name": "Fog", "home": 0}, {"fixed": 0, "name": "Channel 2"}]
    assert rok["cells"] == 1 and devs["Rökmaskin"]["strips"] == [1] and devs["Rökmaskin"]["channel"] == 511
    assert "dimmer" not in json.dumps(rok)


def test_ranges_are_cleaned():
    notes = []
    ch = {"name": "Odd", "preset": None, "default": None, "group": "Gobo", "byte": 0, "colour": None, "caps": [
        {"min": 10, "max": 20, "preset": None, "text": "B", "colours": []},
        {"min": 0, "max": 12, "preset": None, "text": "A", "colours": []},           # overlaps the next: cut back
        {"min": 15, "max": 18, "preset": None, "text": "inside", "colours": []},     # inside another: dropped
        {"min": 250, "max": 300, "preset": None, "text": "", "colours": []}]}        # past 255, no text
    assert Q._ranges(ch, "gobo", notes) == [{"from": 0, "to": 12, "kind": "slot", "name": "A"},
                                            {"from": 13, "to": 20, "kind": "slot", "name": "B"},
                                            {"from": 250, "to": 255, "kind": "slot"}]
    many = dict(ch, caps=[{"min": i * 3, "max": i * 3 + 2, "preset": None, "text": f"G{i}", "colours": []}
                          for i in range(80)])
    assert len(Q._ranges(many, "gobo", notes)) == Q.MAX_RANGES and any("first 64" in n for n in notes)


def test_long_names_are_cut_to_60():
    long = ("Very long name " * 8).strip()                        # 119 characters (a trailing space, too: below)
    defn = PAR.replace("Test Par", "Test Par " + long).replace('Name="Shutter"', f'Name="Shutter {long} "').replace(
        ">Shutter</Channel>", f">Shutter {long}</Channel>").replace(">Strobe slow to fast<", f">Strobe {long}<")
    ws = WORKSPACE.replace("<Model>Test Par</Model><Mode>6ch</Mode><ID>0</ID><Name>Wash L</Name>",
                           f"<Model>Test Par {long}</Model><Mode>6ch</Mode><ID>0</ID><Name>Wash L {long}</Name>")
    ws = ws.replace("<Name>Front washes</Name>", f"<Name>Front washes {long}</Name>")
    with Tmp() as t:
        (t.defs / "Testco" / "Testco-Long.qxf").write_text(defn, encoding="utf-8")
        t.qxw.write_text(ws, encoding="utf-8")
        doc, s = t.convert()
    names = [d["name"] for d in doc["devices"]] + [p["name"] for p in doc["fixtures"]] + \
        [g["name"] for g in doc["groups"]] + [u["name"] for u in doc["universes"]]
    for p in doc["fixtures"]:
        for c in p["channels"]:
            if isinstance(c, dict):
                names += [c.get("name", "")] + [r.get("name", "") for r in c.get("ranges", [])]
    assert max(len(n) for n in names) == Q.MAX_NAME == projects.MAX_NAME
    long_par = next(d for d in doc["devices"] if d["name"].startswith("Wash L Very"))
    sh = chan(long_par["fixture"], "shutter")
    assert sh["name"].startswith("Shutter Very") and len(sh["name"]) <= 60 and len(sh["ranges"][2]["name"]) <= 60
    outputs.clean_profiles(doc["fixtures"])                     # (a name over 60 would be a 400 there)
    assert Q.MAX_FIXTURES == projects.MAX_FIXTURES


def test_groups():
    with Tmp() as t:
        doc, s = t.convert()
    g = {x["name"]: x for x in doc["groups"]}
    assert set(g) == {"Front washes", "Spots", "Floor"}
    assert g["Front washes"]["members"] == [{"mac": "n-qlc-0", "output": 1}, {"mac": "n-qlc-1", "output": 1},
                                            {"mac": "n-qlc-3", "output": 1, "from": 1, "to": 3},    # two of the bar's cells
                                            {"mac": "n-qlc-4", "output": 1}]
    assert g["Spots"]["members"] == [{"mac": "n-qlc-4", "output": 1}]
    assert g["Floor"]["members"] == [{"mac": "n-qlc-2", "output": 1}, {"mac": "n-qlc-7", "output": 1}]
    assert [x["group"] for x in s["groups_skipped"]] == ["Lost"]


def test_universes_are_inert():
    with Tmp() as t:
        doc, s = t.convert()
        again, _ = t.convert()
    unis = doc["universes"]
    assert [u["name"] for u in unis] == ["Universe 1 (QLC+)", "Universe 2 (QLC+)", "Stage (QLC+)"]
    assert unis[0]["outputs"] == [{"protocol": "usbdmx", "port": None, "kind": "opendmx", "universe": 0,
                                   "address_dropped": True}]
    assert unis[1]["outputs"] == [{"protocol": "artnet", "ip": None, "universe": 1, "address_dropped": True}]
    assert unis[2]["outputs"] == [{"protocol": "sacn", "ip": None, "universe": 7, "priority": 120,
                                   "address_dropped": True}]
    assert [u["id"] for u in again["universes"]] == [u["id"] for u in unis] and len({u["id"] for u in unis}) == 3
    devs = by_name(doc)
    assert devs["Other universe"]["universe"] == unis[1]["id"] and devs["Other universe"]["channel"] == 1
    assert devs["Stage mover"]["universe"] == unis[2]["id"]
    assert all(d["universe"] == unis[0]["id"] for d in doc["devices"] if d["name"] not in ("Other universe",
                                                                                          "Stage mover"))
    assert s["output"] == {"plugin": "DMX USB", "name": "Test DMX Interface", "line": 0, "serial": "AB12CD34",
                           "kind": "opendmx"}
    assert doc["qlcplus"]["output"]["serial"] == "AB12CD34" and "AB12CD34" in doc["about"]
    assert "10.0.0.5" not in json.dumps(doc)                     # (an address belongs to the other network)


def test_placeholder_layout():
    with Tmp() as t:
        doc, s = t.convert()
    lay = doc["layout"]
    assert lay["placeholder"] is True and "placeholder" in lay["note"].lower()
    assert "placeholder" in doc["name"].lower() and "placeholder" in doc["about"].lower()
    tubes = {x["mac"]: x for x in lay["tubes"]}
    assert set(tubes) == {d["mac"] for d in doc["devices"]}
    assert all(tubes[d["mac"]]["leds"] == d["strips"][0] for d in doc["devices"])
    row = {m: x["placeholder"] for m, x in tubes.items()}
    assert row["n-qlc-0"].startswith("Front") and row["n-qlc-5"].startswith("Back")          # colour changer, head
    assert row["n-qlc-2"].startswith("Floor") and row["n-qlc-7"].startswith("Floor")         # the group "Floor"
    assert row["n-qlc-8"].startswith("Middle")                                                # a Generic channel
    assert row["n-qlc-9"].startswith("Floor") and row["n-qlc-6"].startswith("Floor")         # fog machines
    w, d = lay["room"]["size"]
    for x in lay["tubes"]:
        for p in (x["shape"]["a"], x["shape"]["b"]):
            assert 0 <= p[0] <= w and 0 <= p[1] <= d and 0 <= p[2] <= lay["room"]["height"], p


def test_the_profile_code_accepts_it():
    """Every profile through outputs.clean_profiles (phase 14a's checks), unchanged by it but for the order."""
    with Tmp() as t:
        doc, s = t.convert()
    clean = outputs.clean_profiles(doc["fixtures"])
    assert [p["id"] for p in clean] == [p["id"] for p in doc["fixtures"]]
    for a, b in zip(clean, doc["fixtures"]):
        assert a["channels"] == b["channels"] and a["cells"] == b["cells"], (a, b)
    for d in doc["devices"]:
        fx = outputs.clean_fixture(d["fixture"], d["name"])
        assert fx["channels"] == d["fixture"]["channels"]


def test_what_the_fixtures_send():
    with Tmp() as t:
        doc, s = t.convert()
    devs = by_name(doc)

    def send(name, rgb, dark=False):
        return list(outputs.Fixture(outputs.clean_fixture(devs[name]["fixture"])).values(rgb, dark))

    assert send("Wash L", [[1.0, 0.0, 0.0]]) == [255, 255, 0, 0, 8, 10]                  # shutter open, mode held
    assert send("Wash L", [[1.0, 0.0, 0.0]], dark=True) == [0, 0, 0, 0, 0, 10]           # shutter closed
    assert send("Spot 1", [[1.0, 1.0, 1.0]]) == [100, 128, 134, 0]                       # full on the dimmer range
    assert send("Spot 1", [[0.5, 0.5, 0.5]])[2] in (70, 71) and send("Spot 1", [[1, 1, 1]], dark=True)[2] == 0
    assert send("Dimstrobe", [[1.0, 0.0, 0.0]])[0] == 127 and send("Dimstrobe", [[0, 0, 0]], dark=True)[0] == 0
    assert send("Down wash", [[0.0, 0.0, 1.0]]) == [240, 0, 0, 255]                      # open; RGB carry it
    assert send("Fogger", [[1.0, 1.0, 1.0]]) == [0] and send("Rökmaskin", [[1.0, 1.0, 1.0]]) == [0, 0]
    mover = send("Mover", [[1.0, 0.0, 0.0]])
    assert mover[:4] == [128, 0, 128, 0] and mover[4] == 63 and 10 <= mover[5] <= 29, mover      # the Red slot
    assert send("Mover", [[1.0, 0.0, 0.0]], dark=True)[4] == 0


def test_the_project_code_accepts_it():
    with Tmp() as t:
        doc, s = t.convert(name="Test venue (placeholders)")
        raw = json.dumps(doc, ensure_ascii=False).encode("utf-8")
        parts = projects.parse(raw)
        assert parts["name"] == "Test venue (placeholders)" and len(parts["devices"]) == len(IMPORTED)
        assert parts["extra"]["about"] == doc["about"]
        st = projects.Store(t.dir / "data")
        pid = st.import_file(raw)
        data = st.read(pid)
        assert [d["name"] for d in data["devices"]] == [d["name"] for d in doc["devices"]]
        assert len(st.fixtures(pid)) == len(doc["fixtures"])
        assert len(data["groups"]) == 3 and st.active() == projects.OFFICE      # (an import never takes the lights)
        unis = data["universes"]
        assert [u["id"] for u in unis] == [u["id"] for u in doc["universes"]]
        for u in unis:                                                         # nothing is sent anywhere
            assert all(o.get("address_dropped") and o.get("ip") is None and o.get("port") is None for o in u["outputs"])
        assert {d["universe"] for d in data["devices"]} <= {u["id"] for u in unis}
        pos, tubes = st.layout_positions(pid), {x["mac"]: x for x in doc["layout"]["tubes"]}
        assert len(pos) == len(data["devices"])                                    # mapped where the layout says
        for d, xyz in zip(data["devices"], pos):
            a, b = tubes[d["mac"]]["shape"]["a"], tubes[d["mac"]]["shape"]["b"]
            assert len(xyz) == d["strips"][0]
            assert all(abs(float(xyz[:, k].mean()) - (a[k] + b[k]) / 2) < 1e-3 for k in range(3)), (d["name"], xyz)
        exp = st.export(pid)                                                       # and it goes out again
        back = projects.parse(json.dumps(exp))
        assert back["name"] == "Test venue (placeholders)" and len(back["devices"]) == len(IMPORTED)


def test_command_line():
    with Tmp() as t:
        out, js = t.dir / "out" / "venue.roomlights", t.dir / "summary.json"
        import io
        import contextlib
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            assert Q.main([str(t.qxw), "-o", str(out), "--fixtures", str(t.defs), "--summary-json", str(js)]) == 0
        text = buf.getvalue()
        assert f"{len(IMPORTED)} of 17 imported" in text and "Universes: 3" in text
        assert "drives: shutter, color_wheel; holds: pan 32768" in text                   # per fixture
        assert "Dimmer/strobe -> shutter: carries the brightness on 8–134" in text         # per channel, and why
        doc = json.loads(out.read_text(encoding="utf-8"))
        assert doc["format"] == "roomlights.project" and json.loads(js.read_text(encoding="utf-8"))["imported"]
        bad = t.dir / "bad.qxw"
        bad.write_text("<NotAWorkspace/>", encoding="utf-8")
        with contextlib.redirect_stderr(io.StringIO()):
            assert Q.main([str(bad), "-o", str(t.dir / "x.roomlights")]) == 1
            bad.write_text("not xml", encoding="utf-8")
            assert Q.main([str(bad), "-o", str(t.dir / "x.roomlights")]) == 1
        assert not (t.dir / "x.roomlights").exists()


def test_counts_of_what_is_not_carried_over():
    with Tmp() as t:
        doc, s = t.convert()
    assert s["functions"] == {"Chaser": 1, "EFX": 1, "Scene": 2}
    assert s["channel_groups"] == 1 and s["virtual_console_items"] == 3
    assert doc["qlcplus"]["functions"] == s["functions"] and "Someone" not in json.dumps(doc, ensure_ascii=False)


# ---- review round 1: Generic fixtures of several channels, brightness channels that don't dim, range kinds, fog ----
def _defn(maker, model, ftype, channels, modes, heads=None):
    """A made-up .qxf: channels [(name, attrs, inner xml)], modes {name: [channel names]}."""
    chs = "".join(f' <Channel Name="{n}"{a}>{x}</Channel>\n' for n, a, x in channels)
    ms = ""
    for m, names in modes.items():
        hs = "".join("<Head>" + "".join(f"<Channel>{i}</Channel>" for i in h) + "</Head>" for h in (heads or {}).get(m, []))
        ms += (f' <Mode Name="{m}">' + "".join(f'<Channel Number="{i}">{n}</Channel>' for i, n in enumerate(names))
               + hs + "</Mode>\n")
    return ('<?xml version="1.0" encoding="UTF-8"?>\n<FixtureDefinition xmlns="http://www.qlcplus.org/FixtureDefinition">\n'
            f" <Manufacturer>{maker}</Manufacturer>\n <Model>{model}</Model>\n <Type>{ftype}</Type>\n{chs}{ms}"
            "</FixtureDefinition>\n")


def _caps(*caps):
    return "".join(f'<Capability Min="{a}" Max="{b}">{t}</Capability>' for a, b, t in caps)


DIM = ("Dimmer", ' Preset="IntensityMasterDimmer"', "")
NOSTROBE = ("Strobe", "", "<Group Byte=\"0\">Shutter</Group>" + _caps((0, 9, "No strobe"), (10, 255, "Strobe slow to fast")))
SOUND = ("Mode", "", "<Group Byte=\"0\">Effect</Group>" + _caps((0, 127, "Manual"), (128, 255, "Sound active")))
R1_DEFS = {
    "Testco-Zylo-Beam-9": _defn("Testco", "Zylo Beam 9", "Color Changer", [DIM, NOSTROBE, SOUND],
                                {"3 Channels": ["Dimmer", "Strobe", "Mode"], "1 Channel": ["Dimmer"]}),
    # two 2-channel modes that differ: a Generic named like it can't pick one
    "Testco-Twin-Wash-7": _defn("Testco", "Twin Wash 7", "Color Changer", [DIM, NOSTROBE],
                                {"2 A": ["Dimmer", "Strobe"], "2 B": ["Strobe", "Dimmer"]}),
    # a model named in plain words only: matched only with its maker's name
    "Plainco-Par-36": _defn("Plainco", "Par 36", "Color Changer",
                            [("Red", ' Preset="IntensityRed"', ""), ("Green", ' Preset="IntensityGreen"', ""),
                             ("Blue", ' Preset="IntensityBlue"', ""), DIM, NOSTROBE],
                            {"5ch": ["Red", "Green", "Blue", "Dimmer", "Strobe"]}),
    # intensity channels with no range that dims; a shutter On/Off pair; a strobe-only channel
    "Testco-Odd-Light": _defn("Testco", "Odd Light", "Color Changer", [
        ("Lamp", "", '<Group Byte="0">Intensity</Group>' + _caps((0, 99, "Lamp off"), (100, 199, "Lamp on"),
                                                                 (200, 255, "Reset"))),
        ("Master", ' Preset="IntensityMasterDimmer"', _caps((0, 9, "Auto program"), (10, 19, "Manual"),
                                                                       (20, 255, "Strobe slow to fast"))),
        ("Red", ' Preset="IntensityRed"', ""), ("Green", ' Preset="IntensityGreen"', ""),
        ("Blue", ' Preset="IntensityBlue"', ""),
        ("Shutter", "", '<Group Byte="0">Shutter</Group>' + _caps((0, 3, "On"), (4, 7, "Off"),
                                                                 (8, 255, "Strobe (slow to fast)")))],
        {"6ch": ["Lamp", "Master", "Red", "Green", "Blue", "Shutter"]}),
    "Testco-Strobe-Bar": _defn("Testco", "Strobe Bar", "LED Bar (Beams)", [
        ("Red", ' Preset="IntensityRed"', ""), ("Green", ' Preset="IntensityGreen"', ""),
        ("Blue", ' Preset="IntensityBlue"', ""),
        ("Strobe", "", '<Group Byte="0">Shutter</Group>' + _caps((0, 255, "Strobe effect, increasing speed")))],
        {"4ch": ["Red", "Green", "Blue", "Strobe"]}),
    # heads whose colours have a fine channel without its coarse one between them: one cell, not two
    "Testco-Gap-Bar": _defn("Testco", "Gap Bar", "LED Bar (Pixels)", [
        ("R1", ' Preset="IntensityRed"', ""), ("G1", ' Preset="IntensityGreen"', ""),
        ("A1 fine", ' Preset="IntensityAmberFine"', ""), ("B1", ' Preset="IntensityBlue"', ""),
        ("R2", ' Preset="IntensityRed"', ""), ("G2", ' Preset="IntensityGreen"', ""),
        ("A2 fine", ' Preset="IntensityAmberFine"', ""), ("B2", ' Preset="IntensityBlue"', "")],
        {"8ch": ["R1", "G1", "A1 fine", "B1", "R2", "G2", "A2 fine", "B2"]}, heads={"8ch": [[0, 1, 2, 3], [4, 5, 6, 7]]}),
    # a hazer whose channel isn't named as fog: its capabilities say so; a colour macro "Lavender haze" isn't fog
    "Testco-Hazer": _defn("Testco", "Test Hazer", "Hazer", [
        ("Output", "", '<Group Byte="0">Intensity</Group>' + _caps((0, 9, "Off"), (10, 255, "Haze output")))],
        {"1ch": ["Output"]}),
    "Testco-Lavender": _defn("Testco", "Lavender", "Color Changer", [
        ("Colour", "", '<Group Byte="0">Colour</Group>' + _caps((0, 9, "No function"), (10, 19, "Lavender haze"),
                                                              (20, 29, "Red")))], {"1ch": ["Colour"]}),
    # an effect wheel whose first range is the shutter (the Mojo Spin): closed, so a dark fixture can be darkened
    "Testco-Spin": _defn("Testco", "Spin", "Scanner", [
        ("Effect", "", '<Group Byte="0">Effect</Group>' + _caps((0, 9, "Shutter"), (10, 19, "White Circle"),
                                                               (20, 255, "Rotation slow - fast")))], {"1ch": ["Effect"]}),
    # round 2: a mover whose only light channel is a shutter with no closed range; two shutter channels (the one with a
    # closed and dimmer range wins); pan and tilt with a rotation range; a QLC+ "open" preset whose text is Blackout
    "Testco-Beam-Mover": _defn("Testco", "Beam Mover", "Moving Head", [
        ("Shutter", "", '<Group Byte="0">Shutter</Group>' + _caps((0, 14, "Open"), (15, 255, "Strobe slow to fast"))),
        ("Pan", "", '<Group Byte="0">Pan</Group>' + _caps((0, 127, "Fixed position"), (128, 191, "Clockwise moving"),
                                                         (192, 255, "Anticlockwise moving"))),
        ("Pan fine", "", '<Group Byte="1">Pan</Group>'),
        ("Tilt", "", '<Group Byte="0">Tilt</Group>' + _caps((0, 99, "Manual tilt"), (100, 255, "Auto tilt, slow to fast")))],
        {"4ch": ["Shutter", "Pan", "Pan fine", "Tilt"]}),
    "Testco-Shark": _defn("Testco", "Shark", "Moving Head", [
        ("Strobe", "", '<Group Byte="0">Shutter</Group>' + _caps((0, 10, "Open"), (11, 255, "Flash (1Hz to 10Hz)"))),
        ("Dimmer", "", '<Group Byte="0">Shutter</Group>' + _caps((0, 3, "Closed"), (4, 223, "Mechanical Dimmer"),
                                                                (224, 254, "Electronic Lamp"), (255, 255, "Open"))),
        ("Colour", "", '<Group Byte="0">Colour</Group>' + _caps((0, 9, "White"), (10, 19, "Red")))],
        {"3ch": ["Strobe", "Dimmer", "Colour"]}),
    "Testco-Blackout": _defn("Testco", "Blackout", "Color Changer", [
        ("Strobe", "", '<Group Byte="0">Shutter</Group><Capability Min="0" Max="9" Preset="ShutterOpen">Blackout'
                       '</Capability><Capability Min="10" Max="19" Preset="ShutterOpen">Open</Capability>'
                       '<Capability Min="20" Max="255" Preset="StrobeSlowToFast">Strobe</Capability>'),
        ("Red", ' Preset="IntensityRed"', ""), ("Green", ' Preset="IntensityGreen"', ""),
        ("Blue", ' Preset="IntensityBlue"', "")], {"4ch": ["Strobe", "Red", "Green", "Blue"]}),
    # round 3: a second pan channel that rotates the head ("Continuous Pan") loses pan to the position channel: fixed at
    # its stop range, never at 128 (a rotation)
    "Testco-Spinner": _defn("Testco", "Spinner", "Moving Head", [
        ("Pan", ' Preset="PositionPan"', _caps((0, 255, "Pan 0-540"))),
        ("Continuous Pan", "", '<Group Byte="0">Pan</Group>' + _caps((0, 63, "Clockwise rotation fast to slow"),
                                                                    (64, 127, "No movement"),
                                                                    (128, 255, "Counter-clockwise rotation"))),
        ("Tilt", "", '<Group Byte="0">Tilt</Group>' + _caps((0, 127, "Fixed position"), (128, 191, "Auto move"),
                                                           (192, 255, "Clockwise moving"))),
        ("Continuous Tilt", "", '<Group Byte="0">Tilt</Group>' + _caps((0, 127, "Fixed position"),
                                                                      (128, 255, "Rotation slow to fast")))],
        {"4ch": ["Pan", "Continuous Pan", "Tilt", "Continuous Tilt"]}),
}
R1_FIXTURES = [  # (id, maker, model, mode, name, address, channels)
    (0, "Generic", "Generic", "3 Channel", "Testco Zylo Beam 9 #1", 0, 3),
    (1, "Generic", "Generic", "3 Channel", "Zylo Beam 9", 3, 3),
    (2, "Generic", "Generic", "2 Channel", "Twin Wash 7", 6, 2),
    (3, "Generic", "Generic", "5 Channel", "Par 36 #1", 8, 5),
    (4, "Generic", "Generic", "5 Channel", "Plainco Par 36", 13, 5),
    (5, "Generic", "Generic", "4 Channel", "Mystery box", 18, 4),
    (6, "Generic", "Generic", "2 Channel", "Zylo Beam 9 spare", 22, 2),
    (7, "Generic", "Generic", "4 Channel", "LED pack", 24, 4),
    (8, "Testco", "Odd Light", "6ch", "Odd", 30, 6),
    (9, "Testco", "Strobe Bar", "4ch", "Strobe bar", 40, 4),
    (10, "Testco", "Gap Bar", "8ch", "Gap bar", 50, 8),
    (11, "Testco", "Test Hazer", "1ch", "Hazer", 60, 1),
    (12, "Testco", "Lavender", "1ch", "Lavender", 61, 1),
    (13, "Testco", "Spin", "1ch", "Spin", 62, 1),
    (14, "Testco", "Test Dimstrobe", "wash", "Down wash", 70, 4),
    (15, "Testco", "Beam Mover", "4ch", "Beam mover", 80, 4),
    (16, "Testco", "Shark", "3ch", "Shark", 90, 3),
    (17, "Testco", "Blackout", "4ch", "Blackout par", 95, 4),
    (18, "Testco", "Spinner", "4ch", "Spinner", 100, 4),
]
R1_WORKSPACE = WORKSPACE.split("  <Fixture>")[0] + "".join(fixture(*f) for f in R1_FIXTURES) + """  <Function ID="0" Type="Scene" Name="Look"><Speed FadeIn="0"/>
   <FixtureVal ID="5">0,0,0,255,2,12</FixtureVal><FixtureVal ID="5">1,255</FixtureVal>
  </Function>
 </Engine>
</Workspace>
"""


def _r1():
    with Tmp() as t:
        for name, text in R1_DEFS.items():
            (t.defs / "Testco" / f"{name}.qxf").write_text(text, encoding="utf-8")
        t.qxw.write_text(R1_WORKSPACE, encoding="utf-8")
        doc, s = t.convert()
    check_document(doc)
    outputs.clean_profiles(doc["fixtures"])
    for d in doc["devices"]:
        outputs.clean_fixture(d["fixture"], d["name"])
    return doc, s, by_name(doc), {x["fixture"].split(" (")[0]: x for x in s["imported"]}


def test_generic_fixtures_of_several_channels():
    doc, s, devs, rows = _r1()
    assert len(devs) == len(R1_FIXTURES) and not s["skipped"]
    # a library model with the same name (as a run of whole words) and channel count: its definition is used
    for name in ("Testco Zylo Beam 9 #1", "Zylo Beam 9"):
        fx = devs[name]["fixture"]
        assert fx["channels"][0] == "dimmer" and chan(fx, "shutter")["home"] == 0 and chan(fx, "effect")["home"] == 0
        assert any("Testco Zylo Beam 9, mode “3 Channels”" in r for r in rows[name]["remarks"]), rows[name]
        assert "choose_profile" not in devs[name]["qlcplus"]
    assert devs["Testco Zylo Beam 9 #1"]["fixture"]["profile"] == devs["Zylo Beam 9"]["fixture"]["profile"]
    assert devs["Plainco Par 36"]["fixture"]["channels"][:4] == ["red", "green", "blue", "dimmer"]
    # held at 0 until a profile is chosen: no match, plain words without the maker, two modes, no 2-channel mode
    held = {"Twin Wash 7": 2, "Par 36 #1": 5, "Mystery box": 4, "Zylo Beam 9 spare": 2}
    for name, n in held.items():
        fx = devs[name]["fixture"]
        assert fx["channels"] == [{"fixed": 0, "name": f"Channel {i}"} for i in range(1, n + 1)], fx
        assert fx["cells"] == 1 and devs[name]["qlcplus"]["choose_profile"] is True
        assert rows[name]["drives"] == [] and any(r.startswith("choose a profile") for r in rows[name]["remarks"])
        p = next(p for p in doc["fixtures"] if p["id"] == fx["profile"])
        assert "choose a profile" in p["name"]
    assert any("Testco Twin Wash 7 (2 A) or Testco Twin Wash 7 (2 B)" in r for r in rows["Twin Wash 7"]["remarks"])
    # the workspace's scenes, as evidence in the summary only
    assert "the workspace's scenes set ch 1: 0, 255; ch 2: 255; ch 3: 12; ch 4: not set" in rows["Mystery box"]["remarks"]
    assert "scenes" not in json.dumps(doc["devices"])
    assert "4 Generic fixtures of several channels" in doc["about"] and "Mystery box" in doc["about"]
    assert "4 generiska armaturer" in doc["about_sv"]
    # a name that says dimmer pack is still driven, one cell per channel
    assert (devs["LED pack"]["fixture"]["channels"], devs["LED pack"]["fixture"]["cells"]) == (["dimmer"], 4)


def test_brightness_channels_that_do_not_dim():
    doc, s, devs, rows = _r1()
    odd = devs["Odd"]["fixture"]
    assert odd["channels"][2:5] == ["red", "green", "blue"] and "dimmer" not in json.dumps(odd)
    lamp = chan(odd, "control")                  # lamp and reset ranges, no dimmer range: held, never the brightness
    assert lamp["name"] == "Lamp" and lamp["home"] == 0
    master = chan(odd, "effect")                 # auto and strobe ranges, no dimmer range: held at its safe value
    assert master["name"] == "Master" and master["home"] == 10            # (not "Auto program" at 0)
    sh = chan(odd, "shutter")                    # On and Off on a shutter: open and closed
    assert kinds(sh) == [(0, 3, "open"), (4, 7, "closed"), (8, 255, "strobe")] and sh["home"] == 0
    f = outputs.Fixture(outputs.clean_fixture(odd))
    assert list(f.values([[1.0, 0.0, 0.0]]))[5] == 0 and list(f.values([[1.0, 0.0, 0.0]], True))[5] == 4
    # a channel with nothing but strobe ranges isn't a shutter (it would strobe whenever lit): held as an effect
    bar = devs["Strobe bar"]["fixture"]
    assert bar["channels"][:3] == ["red", "green", "blue"] and chan(bar, "effect")["home"] == 0
    assert not any(isinstance(c, dict) and c.get("attr") == "shutter" for c in bar["channels"])
    # colours with another channel between them in a head: one cell, which the profile code accepts
    gap = devs["Gap bar"]["fixture"]
    assert gap["cells"] == 1 and gap["channels"][:2] == ["red", "green"]
    # a dimmer range from bright to dark: the summary says the channel is on/off only
    assert any(r.endswith("on/off only") for r in rows["Down wash"]["remarks"]), rows["Down wash"]


def test_range_kinds_round_1():
    def k(text, attr="shutter", preset=None):
        return Q._kind_of({"text": text, "preset": preset, "colours": []}, attr)
    assert k("No strobe") == "off" and k("Stroboscope effect off") == "off" and k("Stop strobe") == "off"
    assert k("Strobe LED off") == "off" and k("No flash") == "off"
    assert k("Strobe off (open)") == "open" and k("Strobe open") == "open" and k("Strobe closed") == "closed"
    assert k("Maximum brightness, stroboscope off") == "open"
    assert k("Chase slow - fast (no strobe)") == "other"            # something that runs, not an off state
    assert k("Strobe slow to fast") == "strobe" and k("Strobe effect 5 (random fast on, slow off)") == "strobe"
    assert k("Black-out") == "closed" and k("On") == "open"
    assert k("Sound active/Green 98~100%") != "dimmer" and k("Dimmer 0-100%") == "dimmer"
    assert k("100% -> 0%") == "other"                               # dims downwards: not driven (backlog)
    assert k("Stop rotating", "gobo_rotation") == "off" and k("Rotation slow - fast", "effect") == "rotate"
    assert k("Off", "effect") == "off" and k("No rotation", "effect_speed") == "off"
    assert k("No colour", "color_wheel") == "slot"                  # (a wheel's open position stays a slot)
    # a held channel's range named only "Shutter" (the Mojo Spin) is the closed shutter
    assert k("Shutter", "effect") == "closed" and k("Blackout", "effect") == "closed"
    doc, s, devs, rows = _r1()
    spin = devs["Spin"]["fixture"]["channels"][0]
    assert spin["attr"] == "effect" and kinds(spin)[0] == (0, 9, "closed") and spin["home"] == 0
    assert any("closed on 0–9" in n for n in s["notes"]["Spin"])


def test_fog_only_where_the_name_or_a_fog_machine_says_so():
    doc, s, devs, rows = _r1()
    hz = devs["Hazer"]["fixture"]["channels"]
    assert hz[0]["attr"] == "fog" and hz[0]["home"] == 0                 # a hazer's capabilities count
    lav = devs["Lavender"]["fixture"]["channels"]
    assert "fog" not in json.dumps(lav) and lav[0]["attr"] == "color_wheel"   # "Lavender haze" is a colour
    ch = {"name": "Output", "ftype": "effect", "caps": [{"text": "Smoke", "min": 0, "max": 255}]}
    assert not Q._is_fog(ch) and Q._is_fog(dict(ch, ftype="smoke")) and Q._is_fog(dict(ch, name="Fog amount"))
    assert not Q.FOG.search("Brokmaskin") and Q.FOG.search("Rökmaskin 2") and not Q.FOG.search("Smokey pink")


def test_round_2_shutters_and_pan_tilt():
    doc, s, devs, rows = _r1()
    # the only light channel is a shutter with no closed range: a held effect channel at the same value, which
    # outputs.check_safe lets through, sending the same bytes lit and dark
    mover = devs["Beam mover"]["fixture"]
    eff = mover["channels"][0]
    assert eff["attr"] == "effect" and eff["home"] == 0 and kinds(eff) == [(0, 14, "open"), (15, 255, "strobe")]
    assert not any(isinstance(c, dict) and c.get("attr") == "shutter" for c in mover["channels"])
    outputs.check_safe(mover["channels"], "Beam mover")
    f = outputs.Fixture(outputs.clean_fixture(mover))
    assert list(f.values([[1.0, 1.0, 1.0]])) == list(f.values([[1.0, 1.0, 1.0]], True)) == [0, 63, 0, 49]
    assert any(Q.CANT_GO_DARK in r for r in rows["Beam mover"]["remarks"])
    assert any(n.startswith("Shutter -> effect, held at 0: " + Q.CANT_GO_DARK) for n in s["notes"]["Beam mover"])
    # pan and tilt with a rotation or auto range: home in the middle of the first position range (16 bits with fine)
    assert chan(mover, "pan")["home"] == 63 * 256 and chan(mover, "tilt")["home"] == 49
    assert any("the middle of “Fixed position”" in n for n in s["notes"]["Beam mover"])
    # two shutter channels: the one with a closed and a dimmer range wins, the other is fixed at its open value
    shark = devs["Shark"]["fixture"]["channels"]
    assert shark[0] == {"fixed": 0, "name": "Strobe"} and shark[1]["attr"] == "shutter" and shark[1]["name"] == "Dimmer"
    f = outputs.Fixture(outputs.clean_fixture(devs["Shark"]["fixture"]))
    assert list(f.values([[1.0, 1.0, 1.0]]))[1] == 223 and list(f.values([[1.0, 1.0, 1.0]], True))[1] == 0
    # QLC+'s open preset on a range whose text says Blackout: closed (the text wins)
    sh = chan(devs["Blackout par"]["fixture"], "shutter")
    assert kinds(sh)[:2] == [(0, 9, "closed"), (10, 19, "open")] and sh["home"] == 10
    assert any("open 10 while lit, 0 (closed) when dark" in n for n in s["notes"]["Blackout par"])
    for p in doc["fixtures"]:                     # every converted profile saves as a new one
        outputs.check_safe(p["channels"], p["id"])


def test_round_3_a_second_pan_channel_never_spins():
    doc, s, devs, rows = _r1()
    chs = devs["Spinner"]["fixture"]["channels"]
    assert chs[0]["attr"] == "pan" and chs[0]["home"] == 128               # one capability: the centre, as before
    assert chs[1] == {"fixed": 95, "name": "Continuous Pan"}               # its stop range, not 128 (a rotation)
    assert chs[2]["attr"] == "tilt" and chs[2]["home"] == 63               # the middle of its position range
    assert chs[3] == {"fixed": 63, "name": "Continuous Tilt"}
    notes = s["notes"]["Spinner"]
    assert "Continuous Pan = 95 (fixed: “No movement”; 0–63, 128–255 move the head by itself; pan is taken by another " \
           "channel)" in notes, notes
    assert any(n.startswith("Tilt -> tilt, held at 63 (the middle of “Fixed position”; 128–255 moves") for n in notes)
    f = outputs.Fixture(outputs.clean_fixture(devs["Spinner"]["fixture"]))
    assert list(f.values([[1.0, 1.0, 1.0]])) == list(f.values([[1.0, 1.0, 1.0]], True)) == [128, 95, 63, 63]
    # no stop and no position range and no capabilities: 128
    ch = {"name": "P", "preset": "PositionPan", "default": None, "group": None, "byte": 0, "colour": None, "caps": []}
    assert Q.fixed_value(ch) == (128, "centre")


def _profile(text, mode):
    """A made-up definition's mode -> (channels, cells, notes), checked."""
    with Tmp() as t:
        p = t.defs / "Testco" / "one.qxf"
        p.write_text(text, encoding="utf-8")
        d = Q.read_definition(p)
    prof, notes, why = Q.profile_of(d, mode)
    assert why is None, why
    check_profile(prof["channels"], prof["cells"])
    return prof["channels"], prof["cells"], notes


def _one(channels, ftype="Color Changer", heads=None):
    """_profile of a fixture with these channels in one mode."""
    return _profile(_defn("Testco", "One", ftype, channels, {"m": [c[0] for c in channels]},
                          heads={"m": heads} if heads else None), "m")


def _sends(chs, cells=1, colour=(1.0, 1.0, 1.0)):
    """What outputs.Fixture sends with a colour, and dark."""
    f = outputs.Fixture(outputs.clean_fixture({"profile": "c-one", "channels": chs, "cells": cells}))
    return [int(v) for v in f.values([list(colour)] * cells)], [int(v) for v in f.values([[0.0, 0.0, 0.0]] * cells, True)]


def _group(name, *caps, group="Shutter"):
    """A channel in a QLC+ group; caps (min, max, text) or (min, max, text, preset)."""
    return (name, "", f'<Group Byte="0">{group}</Group>' + "".join(
        f'<Capability Min="{c[0]}" Max="{c[1]}"' + (f' Preset="{c[3]}"' if len(c) > 3 else "") + f">{c[2]}</Capability>"
        for c in caps))


def _kinds(c):
    return [r["kind"] for r in c["ranges"]]


RGB = [("Red", ' Preset="IntensityRed"', ""), ("Green", ' Preset="IntensityGreen"', ""),
       ("Blue", ' Preset="IntensityBlue"', "")]


def test_round_5_open_is_what_the_text_calls_open():
    # QLC+'s open preset on a strobe, an audio and a "neutral" range, before the range named open
    chs, _, _ = _one([*RGB, _group("Shutter", (0, 9, "Closed", "ShutterClose"), (10, 99, "Strobe sync slow to fast", "ShutterOpen"),
                                   (100, 149, "Audio shutter", "ShutterOpen"), (150, 199, "Neutral", "ShutterOpen"),
                                   (200, 255, "Shutter open", "ShutterOpen"))])
    assert _kinds(chs[3]) == ["closed", "strobe", "other", "none", "open"], _kinds(chs[3])
    assert chs[3]["home"] == 200
    lit, dark = _sends(chs)
    assert (lit[3], dark[3]) == (200, 0)
    # the preset alone still counts where no text says open
    chs, _, _ = _one([*RGB, _group("Shutter", (0, 9, "Closed", "ShutterClose"), (10, 255, "Full", "ShutterOpen"))])
    assert _kinds(chs[3]) == ["closed", "open"] and chs[3]["home"] == 10
    # "LEDs on" and "LEDs off" are open and closed
    chs, _, _ = _one([*RGB, _group("Strobe", (0, 31, "LEDs off"), (32, 63, "LEDs on"), (64, 255, "Strobe slow to fast"))])
    assert _kinds(chs[3]) == ["closed", "open", "strobe"]
    lit, dark = _sends(chs)
    assert (lit[3], dark[3]) == (32, 0)
    # a channel with its own open, closed and strobe ranges is no low byte, whatever the definition's Byte says
    n, a, x = _group("Shutter", (0, 9, "Closed"), (10, 19, "Open"), (20, 255, "Strobe"))
    chs, _, _ = _one([*RGB, (n, a, x.replace('Byte="0"', 'Byte="1"'))])
    assert chs[3]["attr"] == "shutter" and not chs[3].get("fine") and chs[3]["home"] == 10


def test_round_5_valves_pumps_and_lasers_are_held_shut():
    for name, ftype, caps, shut in (
            ("Output", "Effect", ((0, 127, "Gas valve closed"), (128, 255, "Gas valve open")), 0),
            ("Flame", "Effect", ((0, 99, "Flame open"), (100, 255, "Closed")), 100),
            ("CO2", "Color Changer", ((0, 127, "Closed"), (128, 255, "Open")), 0),
            ("Red laser", "Color Changer", ((0, 9, "Blackout"), (10, 255, "Open")), 0),
            ("Pump", "Color Changer", ((0, 0, "Closed"), (1, 255, "Open")), 0)):
        for group in ("Effect", "Shutter", "Intensity"):
            chs, _, notes = _one([*RGB, _group(name, *caps, group=group)], ftype)
            c = chs[3]
            assert isinstance(c, dict) and c.get("attr") not in Q.DRIVEN, (name, group, c)
            assert c.get("home", c.get("fixed")) == shut, (name, group, c)
            lit, dark = _sends(chs)
            assert lit[3] == dark[3] == shut, (name, group, lit, dark)
            assert any(n.startswith(name) and ("held shut" in n or "no fog" in n) for n in notes), notes
    # sound activation is not a shutter: 0 closes it, and that is where it stays
    chs, _, _ = _one([*RGB, _group("Sound", (0, 127, "Close sound active"), (128, 255, "Open sound active"), group="Maintenance")])
    assert chs[3].get("home", chs[3].get("fixed")) == 0, chs[3]
    # an iris is in the light's path: closed at 0, so open; "open to closed" is open at 0
    chs, _, _ = _one([*RGB, _group("Iris", (0, 127, "Closed"), (128, 255, "Open"), group="Beam")])
    assert chs[3]["attr"] == "iris" and chs[3]["home"] == 128, chs[3]
    chs, _, _ = _one([*RGB, _group("Iris", (0, 199, "Open to closed"), (200, 255, "Pulse open"), group="Beam")])
    assert chs[3]["home"] == 0, chs[3]
    # a fog machine without colours has no light: its intensity isn't a dimmer; with colours its dimmer is
    chs, _, notes = _one([("Level", "", '<Group Byte="0">Intensity</Group>')], "Smoke")
    assert chs[0]["attr"] == "effect" and chs[0]["home"] == 0, chs[0]
    assert _sends(chs) == ([0], [0]) and any("no channel follows" in n for n in notes)
    assert _one([DIM, *RGB], "Smoke")[0] == ["dimmer", "red", "green", "blue"]


def test_round_5_colours_with_running_ranges_are_held():
    def colour(name, col, *caps):
        n, a, x = _group(name, *caps, group="Intensity")
        return n, a, x.replace("</Group>", f"</Group><Colour>{col}</Colour>", 1)
    chs, _, notes = _one([("Red", ' Preset="IntensityRed"', ""),
                          colour("Green", "Green", (0, 9, "Off"), (10, 127, "Green 0-100%"), (128, 255, "Strobe slow to fast")),
                          colour("Cyan", "Cyan", (0, 9, "Open white"), (10, 199, "Cyan"), (200, 255, "Rotation fast"))])
    assert chs == ["red", {"fixed": 0, "name": "Green"}, {"fixed": 0, "name": "Cyan"}], chs
    assert any(n.startswith("Green = 0") and "Strobe slow to fast" in n and "128–255" in n for n in notes), notes
    for v in np.linspace(0, 1, 11):
        assert _sends(chs, colour=(v, v, 1 - v))[0][1:] == [0, 0]
    # ranges that only split the level, or say it doesn't strobe, change nothing
    chs, _, _ = _one([colour("Red", "Red", (0, 127, "Dark to half"), (128, 255, "Half to full")),
                      colour("Green", "Green", (0, 9, "No strobe"), (10, 255, "Green"))])
    assert chs[0] == "red", chs


def _dims(*names):
    return [(n, "", '<Group Byte="0">Intensity</Group>') for n in names]


def test_round_5_a_master_dimmer_drives_the_others():
    # without colours: the master follows, the parts are at full
    for names, at in ((("Dimmer 1", "Dimmer 2", "Master dimmer"), 2), (("Dimmer", "LED 1 dimmer", "LED 2 dimmer"), 0)):
        chs, _, notes = _one(_dims(*names))
        assert [i for i, c in enumerate(chs) if c == "dimmer"] == [at], (names, chs)
        assert all(c["fixed"] == 255 for i, c in enumerate(chs) if i != at), chs
        assert _sends(chs)[0] == [255, 255, 255] and _sends(chs)[1][at] == 0
        assert any("dims the whole fixture" in n for n in notes), notes
    # its own fine channel goes with it
    chs, _, _ = _one([*_dims("Head dimmer"), ("Head dimmer fine", ' Preset="IntensityDimmerFine"', ""), *_dims("Master"),
                      ("Master fine", ' Preset="IntensityMasterDimmerFine"', "")])
    assert chs == [{"fixed": 255, "name": "Head dimmer"}, {"fixed": 0, "name": "Head dimmer fine"}, "dimmer", "fine:dimmer"], chs
    # not clear: the first follows and the others stay dark, as before, and a note says so
    for names in (("Dimmer 1", "Dimmer 2"), ("Dimmer", "Dimmer 2"), ("Warm white", "Cold white")):
        chs, _, notes = _one(_dims(*names))
        assert chs == ["dimmer", {"fixed": 0, "name": names[1]}], chs
        assert any("no channel is clearly a master" in n for n in notes), notes
    # with colours: the master too, never the first part's
    chs, _, _ = _one([*_dims("Background dimmer"), *RGB, *_dims("Master dimmer")])
    assert chs == [{"fixed": 255, "name": "Background dimmer"}, "red", "green", "blue", "dimmer"], chs
    # a curve, a colour temperature or a speed in the intensity group sets no brightness: not driven, not at full
    chs, _, notes = _one([*_dims("Program speed", "Dimmer", "Dimmer curve", "Colour temperature"), *RGB])
    assert chs[1] == "dimmer" and [chs[i]["fixed"] for i in (0, 2, 3)] == [0, 0, 0], chs
    assert any(n.startswith("Dimmer curve = 0") and "sets no brightness" in n for n in notes), notes


def test_round_5_cells_fill_the_modes_channels():
    # heads that leave channels over, that differ, or that don't follow each other: always as wide as the mode
    rgbw = [(f"{c}{h}", f' Preset="Intensity{p}"', "") for h in (1, 2, 3)
            for c, p in (("R", "Red"), ("G", "Green"), ("B", "Blue"), ("W", "White"))]
    whole = [[0, 1, 2, 3], [4, 5, 6, 7], [8, 9, 10, 11]]
    chs, cells, _ = _one(rgbw, "LED Bar (Pixels)", heads=whole)
    assert cells == 3 and chs == ["red", "green", "blue", "white"]
    n_modes = 0
    for chans, heads in ((rgbw, whole[:2]), (rgbw[:-1], [[0, 1, 2, 3], [4, 5, 6, 7], [8, 9, 10]]), (rgbw, [[0, 1, 2, 3], [5, 6, 7, 8]]),
                         ([*rgbw[:9], ("Dim", ' Preset="IntensityMasterDimmer"', "")], [[0, 1, 2, 3], [4, 5, 6, 7]])):
        chs, cells, notes = _one(chans, "LED Bar (Pixels)", heads=heads)
        assert len(Q._layout({"channels": chs, "cells": cells})) == len(chans), (cells, chs)
        n_modes += cells == 1
    assert n_modes >= 2
    # and the check itself: when the cells don't fill the mode, the profile without cells is used, with a note
    real = fixture_defs._layout
    fixture_defs._layout = lambda prof: real(prof)[:-1] if prof["cells"] > 1 else real(prof)
    try:
        chs, cells, notes = _one(rgbw, "LED Bar (Pixels)", heads=whole)
    finally:
        fixture_defs._layout = real
    assert cells == 1 and len(chs) == 12 and any("don't fill the mode's 12 channels" in n for n in notes), notes
    # a colour saved with QLC+'s fine preset and no coarse channel is the colour itself
    amber = [(f"{c}{h}", f' Preset="Intensity{p}"', "") for h in (1, 2) for c, p in (("R", "Red"), ("A", "AmberFine"))]
    chs, cells, _ = _one(amber, "LED Bar (Pixels)", heads=[[0, 1], [2, 3]])
    assert cells == 2 and chs == ["red", "amber"], (cells, chs)


def main():
    tests = [(n, f) for n, f in globals().items() if n.startswith("test_") and callable(f)]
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
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
