"""The setup tools: what a Claude with the setup key can do besides making effects (docs/assistant.md, "Who may do what").

Setup sits beside mcp_server.Mcp and answers for clients that send the key: the same ten tools, plus one tool that reads and
one that changes for each area. A change goes through assistant.Things (the pages' own functions and checks), needs the rev
that was read, and lands in the assistant's log with what undo needs. On the project on the lights the switch "Live on the
lights" decides (_allow). Nothing is ever deleted here."""

import contextlib
import difflib
import json
import re
import threading
import uuid

import numpy as np

import assistant
import controls
import mcp_guide
import mcp_server
import outputs
import programmer
import projects
import timeline
from mcp_server import CONTENT, ToolError, _by, _line, _obj, _part, _shown_text

PROJECT = {"type": "string", "maxLength": 60, "description": "A project's id from get_room. Default: the project on the lights."}
REV = {"type": "string", "maxLength": 80, "description": "The rev you read. Needed to change something that exists."}
NAME = {"type": "string", "minLength": 1, "maxLength": 60, "description": "What people see. Needed for a new one."}
WHO = {"type": "string", "minLength": 1, "maxLength": 40, "description": "The first name of the person you work for."}
PART = {"type": "integer", "minimum": 1, "maximum": 100, "description": "A long answer comes in parts: which one. Default 1."}
SIDES = {"type": "object", "description": "Every LED inside this box, in metres as in get_room: {\"x\": [from, to], \"y\": [from, "
                                          "to], \"z\": [from, to]}. Leave out the axes that don't matter."}


def _id(what):
    return {"type": "string", "maxLength": 60, "description": f"The {what} to change. Leave out for a new one."}


NEW_TOOLS = [
    ("get_room", "Read the room and its groups", "read",
     "A project's strips and where they hang, its fixtures, its groups with their revs, and all projects. Says whether the project "
     "is on the lights and whether the switch \"Live on the lights\" is on. Read this before you make a group.",
     _obj({"project": PROJECT, "part": PART})),
    ("save_group", "Save a group", "write",
     "Makes a named part of the room, or changes one. Give its LEDs as `strips` (from get_room), as a `box`, or both. Node graphs, "
     "layers and shows use a group by its id.",
     _obj({"project": PROJECT, "id": _id("group"), "rev": REV, "name": NAME,
           "color": {"type": "string", "pattern": "^#[0-9a-fA-F]{6}$", "description": "Its colour on the site, #rrggbb."},
           "strips": {"type": "array", "minItems": 1, "maxItems": 512, "items": {"type": "object"},
                      "description": "[{\"strip\": number from get_room, \"from\"?: first LED, \"to\"?: the LED after the last}]"},
           "box": SIDES, "by": WHO})),
    ("get_controls", "Read faders and buttons", "read",
     "A project's faders and buttons with their revs: what each is bound to and what it does by itself, and the MIDI devices that "
     "are plugged in.", _obj({"project": PROJECT})),
    ("save_control", "Save a fader or button", "write",
     "Makes a fader or button, or changes one (what you leave out stays). An effect uses it by its id through the control node, so "
     "a control for an effect needs no action. read_guide, topic controls, has the bindings and actions.",
     _obj({"project": PROJECT, "id": _id("control"), "rev": REV, "name": NAME,
           "kind": {"type": "string", "enum": ["fader", "button"], "description": "Needed for a new one."},
           "bind": {"type": "object", "description": "What moves it, such as {\"source\": \"screen\", \"type\": \"fader\", "
                                                     "\"number\": 2} (the third on-screen fader)."},
           "action": {"type": "object", "description": "What it does by itself, such as {\"do\": \"play\", \"fx\": effect id}."},
           "default": {"type": "number", "minimum": 0, "maximum": 1, "description": "Its value until somebody moves it."},
           "clear": {"type": "array", "items": {"type": "string", "enum": ["bind", "action"]}, "minItems": 1, "maxItems": 2,
                     "description": "Take these away."}, "by": WHO})),
    ("get_layers", "Read the layers", "read",
     "The layers of the project on the lights: effects on groups, on top of whatever plays, bottom first. With the rev.", _obj({})),
    ("set_layers", "Set the layers", "lights",
     "CHANGES THE LIGHTS. The whole list of layers, bottom first: [{\"id\"? (keep it for one that exists), \"group\": id, \"fx\": "
     "effect id, \"level\"?: 0-1, \"on\"?: true}], at most 8. One you leave out goes. Only with the switch \"Live on the lights\" "
     "on, and only when the person wants to see it.",
     _obj({"layers": {"type": "array", "items": {"type": "object"}, "minItems": 0, "maxItems": 8,
                     "description": "The whole list, bottom first."}, "rev": REV, "by": WHO},
          "layers", "rev")),
    ("get_show", "Read the shows", "read",
     "Without id: the project's shows. With id: one whole show with its rev (tracks, clips, cues), to change and save again.",
     _obj({"project": PROJECT, "id": {"type": "string", "maxLength": 60, "description": "One show: all of it."}, "part": PART})),
    ("save_show", "Save a show", "write",
     "Saves a whole show for the Timeline: a new one, or with id and rev in place of the old. It doesn't start playing: a person "
     "does that. read_guide, topic shows, has the format.",
     _obj({"project": PROJECT, "id": _id("show"), "rev": REV, "show": {"type": "object", "description": "The whole show."},
           "by": WHO}, "show")),
    ("get_patch", "Read the DMX patch", "read",
     "A project's DMX universes, fixtures (profile, address, held values, problems) and the fixture profiles it can use, with the "
     "patch's rev.", _obj({"project": PROJECT, "part": PART})),
    ("add_fixtures", "Add DMX fixtures", "write",
     "Adds fixtures of one profile to a universe that exists, one after the other from a DMX address. A person makes universes "
     "(Outputs > Patch) and places the fixtures on the plan (Setup > Mapping).",
     _obj({"project": PROJECT, "rev": REV, "profile": {"type": "string", "maxLength": 80, "description": "A profile's id from get_patch."},
           "count": {"type": "integer", "minimum": 1, "maximum": 512, "description": "How many."}, "universe": {"type": "string", "maxLength": 60,
                                                                                   "description": "A universe's id."},
           "channel": {"type": "integer", "minimum": 1, "maximum": 512, "description": "The first one's address. Default 1."},
           "step": {"type": "integer", "minimum": 0, "maximum": 512, "description": "Channels from one to the next. Default: the "
                                                                                    "profile's width."},
           "name": {"type": "string", "minLength": 1, "maxLength": 55, "description": "They are numbered: \"Par\" gives Par 1, Par 2 ..."},
           "by": WHO}, "rev", "profile", "count", "universe")),
    ("set_fixture_values", "Set fixtures' held values", "write",
     "Sets what fixtures hold for attributes the effect doesn't drive, such as pan, tilt, zoom or gobo, as DMX values from "
     "get_patch's ranges. null gives the profile's home value back.",
     _obj({"project": PROJECT, "rev": REV, "set": {"type": "array", "items": {"type": "object"}, "minItems": 1, "maxItems": 512,
                                                   "description": "[{\"mac\": a fixture's, \"values\": {\"pan\": 32768, \"gobo\": null}}]"},
           "by": WHO}, "rev", "set")),
    ("get_projection", "Read the projection", "read",
     "A project's projection: its mappings with their surfaces, its sources, and its scenes with their revs.",
     _obj({"project": PROJECT, "part": PART})),
    ("save_scene", "Save a projection scene", "write",
     "Makes a projection scene, or changes one (what you leave out stays): a mapping, and which source each of its surfaces "
     "shows. It doesn't show it.",
     _obj({"project": PROJECT, "id": _id("scene"), "rev": REV, "name": NAME,
           "mapping": {"type": "string", "maxLength": 60, "description": "A mapping's id. Needed for a new scene."},
           "assign": {"type": "object", "description": "{surface id: source id, or null for black}"},
           "fade": {"type": "number", "minimum": 0, "maximum": 30, "description": "Seconds. Default 2."}, "by": WHO})),
    ("get_programmer", "Read the programmer, looks and cue lists", "read",
     "What a project's programmer holds (values set straight on lights, over what plays) with its rev, the moving heads and where "
     "they point, the palettes, looks, cue lists and pages with their revs, what plays, and the areas that are off limits. With id: "
     "all of one look or cue list. read_guide, topic programmer, has the whole way.",
     _obj({"project": PROJECT, "id": {"type": "string", "maxLength": 60, "description": "One look or cue list: all of it."}, "part": PART})),
    ("set_programmer", "Set lights in the programmer", "write",
     "Holds values on lights, to save as a look. In Blind, as it normally is, none of it reaches the lights. The person at the page "
     "works in the same programmer: what you don't name stays, and the answer says what you replaced. The order: clear, load, set. "
     + mcp_guide.AIM,
     _obj({"project": PROJECT, "rev": {**REV, "description": "The programmer's rev as you read it. Needed when it holds anything."},
           "clear": {"type": "array", "minItems": 1, "maxItems": 512, "items": {"type": "string", "maxLength": 100},
                     "description": "Lights to let go of, named as in set. [\"*\"]: all it holds, also what the person set there."},
           "load": {"type": "string", "maxLength": 60, "description": "A look, by id or name: its values go in, to change it."},
           "set": {"type": "array", "minItems": 1, "maxItems": 512, "items": {"type": "object"},
                   "description": "[{\"lights\": [names or ids of fixtures and groups, \"strip 3\" as in get_room, \"strip 3 [0-20]\" for a "
                                  "part, \"*\" for all], \"color\"?: \"#ff8800\", \"level\"?: 0-1, \"values\"?: {\"zoom\": 40000} (DMX "
                                  "values, get_patch has the ranges), \"aim\"?, \"flip\"?: true (the head's other way round to the same "
                                  "point), \"use\"?: {\"color\" | \"position\" | \"beam\": palette}}]. null takes a value away."},
           "by": WHO})),
    ("save_palette", "Save a palette", "write",
     "Makes a colour, position or beam with a name, or changes one: every look that uses it follows.",
     _obj({"project": PROJECT, "id": _id("palette"), "rev": REV, "name": NAME,
           "kind": {"type": "string", "enum": list(programmer.KINDS), "description": "Needed for a new one."},
           "value": {"type": "object", "description": "{\"color\": \"#ff8800\"}, {\"aim\": as set_programmer has it}, {\"fixtures\": {mac: {\"pan\": n, \"tilt\": n}}} or "
                                                      "{\"profiles\": {profile id: {\"zoom\": n}}}. Needed for a new one."}, "by": WHO})),
    ("save_look", "Save a look", "write",
     "Saves all that the programmer holds as a look, or changes one. It doesn't play it.",
     _obj({"project": PROJECT, "id": _id("look"), "rev": REV, "name": NAME,
           "record": {"type": "string", "maxLength": 80, "description": "The programmer's rev, as you last read it: the look gets what it holds. "
                                                                        "Needed for a new one; leave out to change only name or fade."},
           "fade": {"type": "number", "minimum": 0, "maximum": 60, "description": "Seconds. Default: the programmer's."}, "by": WHO})),
    ("save_cue_list", "Save a cue list", "write",
     "Makes a list of looks to play in order, or changes one (what you leave out stays). It doesn't start it.",
     _obj({"project": PROJECT, "id": _id("cue list"), "rev": REV, "name": NAME,
           "cues": {"type": "array", "minItems": 0, "maxItems": 200, "items": {"type": "object"},
                    "description": "The whole order: [{\"id\"? (keep it for a cue that exists), \"look\": id or name, \"name\"?, \"fade\"?: "
                                   "seconds, else the look's, \"after\"?: seconds until the next cue goes by itself, else it waits for GO}]"},
           "mix": {"type": "string", "enum": ["latest", "highest"], "description": "latest covers what is under it (default); highest only adds light."},
           "loop": {"type": "boolean", "description": "After the last cue the first. Default false."},
           "ahead": {"type": "boolean", "description": "Moving heads that a cue leaves dark turn to their next cue in the list before it comes. Default false."}, "by": WHO})),
    ("play_look", "Play a look or a cue list", "lights",
     "CHANGES THE LIGHTS. go: starts a look or a cue list, or takes the list's next cue (or the cue `to`). back: the cue before. stop. "
     "programmer_on puts what the programmer holds on the lights, programmer_off is Blind again. Only with the switch \"Live on "
     "the lights\" on, for the project on the lights, and only when the person wants to see it. Nothing is started at night, during a "
     "show, or when the lights are off.",
     _obj({"do": {"type": "string", "enum": ["go", "back", "stop", "programmer_on", "programmer_off"], "description": "See above."},
           "look": {"type": "string", "maxLength": 60, "description": "Which look, by id or name."},
           "list": {"type": "string", "maxLength": 60, "description": "Or which cue list."},
           "to": {"type": "string", "maxLength": 60, "description": "With go and list: a cue's id."},
           "fade": {"type": "number", "minimum": 0, "maximum": 60, "description": "Seconds. Default: the cue's or the look's."},
           "rev": {**REV, "description": "With programmer_on: the programmer's rev, so that you know what you put there."}, "by": WHO}, "do")),
]
AREA = {"save_group": "group", "save_control": "control", "set_layers": "layers", "save_show": "show", "add_fixtures": "patch",
        "set_fixture_values": "patch", "save_scene": "projection", "save_effect": "effect", "import_effect": "effect",
        "play_effect": "effect", "put_back": "effect", "set_programmer": "programmer", "save_palette": "palette", "save_look": "look",
        "save_cue_list": "list", "play_look": "playback"}
READS = {"read_guide": ("Read the guide", "Läste guiden"), "list_nodes": ("Looked up node types", "Slog upp nodtyper"),
         "list_effects": ("Looked through the effects", "Tittade igenom effekterna"),
         "get_effect": ("Read an effect", "Läste en effekt"), "preview_effect": ("Previewed an effect", "Förhandsvisade en effekt"),
         "lights_now": ("Checked what the lights show", "Kollade vad lamporna visar"),
         "get_room": ("Read the room and its groups", "Läste rummet och grupperna"),
         "get_controls": ("Read the faders and buttons", "Läste reglagen och knapparna"),
         "get_layers": ("Read the layers", "Läste lagren"), "get_show": ("Read the shows", "Läste showerna"),
         "get_patch": ("Read the patch", "Läste patchen"), "get_projection": ("Read the projection", "Läste projektionen"),
         "get_programmer": ("Read the programmer, looks and cue lists", "Läste programmeringen, ljuslägena och cuelistorna")}
TRIED = {"save_effect": ("Tried to save an effect", "Försökte spara en effekt"),
         "import_effect": ("Tried to import an effect", "Försökte importera en effekt"),
         "play_effect": ("Tried to show an effect on the lights", "Försökte visa en effekt på lamporna"),
         "put_back": ("Tried to put back what was on before", "Försökte ta tillbaka det som visades innan"),
         "save_group": ("Tried to save a group", "Försökte spara en grupp"),
         "save_control": ("Tried to save a fader or button", "Försökte spara ett reglage eller en knapp"),
         "set_layers": ("Tried to change the layers", "Försökte ändra lagren"),
         "save_show": ("Tried to save a show", "Försökte spara en show"),
         "add_fixtures": ("Tried to add fixtures", "Försökte lägga till armaturer"),
         "set_fixture_values": ("Tried to set fixtures' values", "Försökte ställa in armaturers värden"),
         "save_scene": ("Tried to save a projection scene", "Försökte spara en projektionsscen"),
         "set_programmer": ("Tried to set lights in the programmer", "Försökte ställa in lampor i programmeringen"),
         "save_palette": ("Tried to save a palette", "Försökte spara en palett"),
         "save_look": ("Tried to save a look", "Försökte spara ett ljusläge"),
         "save_cue_list": ("Tried to save a cue list", "Försökte spara en cuelista"),
         "play_look": ("Tried to change what plays on the lights", "Försökte ändra vad som spelas på lamporna")}
HINTS = {**mcp_server.HINTS, "lights": mcp_server.HINTS["ceiling"]}
WORDS = {"color": ("colour", "färg"), "level": ("level", "nivå"), "aim": ("aim", "riktning"), "flip": ("which way round", "vilket håll"),
         "values": ("fixture values", "armaturvärden"), "use": ("palettes", "paletter")}


WHY = {                                               # a refusal's reason, for the person in the panel
    "off": {"en": "“Live on the lights” is off, and this would have changed what the lights show. Turn it on above if you want that.",
            "sv": "”Direkt på lamporna” är av, och det här hade ändrat vad lamporna visar. Slå på det ovan om du vill det."},
    "show": {"en": "A show is playing on the lights. Stop it first if you want to see what the assistant wanted to show.",
             "sv": "En show spelas på lamporna. Stoppa den först om du vill se det assistenten ville visa."},
    "recording": {"en": "A recording is playing on the lights, and the assistant doesn’t take over from it. Stop it in Timeline › Recordings if you want to see this.",
                  "sv": "En inspelning spelas på lamporna, och assistenten tar inte över från den. Stoppa den i Tidslinje › Inspelningar om du vill se det här."},
    "dark": {"en": "The lights are turned off. Turn them on first if you want to see what the assistant wanted to show.",
             "sv": "Lamporna är avstängda. Slå på dem först om du vill se det assistenten ville visa."},
    "wled": {"en": "The lights are controlled from the WLED app now. Choose something in Live first if you want to see what the assistant wanted to show.",
             "sv": "Lamporna styrs från WLED-appen just nu. Välj något i Live först om du vill se det assistenten ville visa."},
    "night": {"en": "It is night, and the lights are set to be dark then. What the assistant made is saved.",
              "sv": "Det är natt, och då ska lamporna vara mörka. Det assistenten gjorde är sparat."},
    "rev": {"en": "Something had changed since the assistant last looked, so it has to look again first. Nothing was overwritten.",
            "sv": "Något hade ändrats sedan assistenten tittade, så den måste titta igen först. Inget skrevs över."},
    "away": {"en": "That project isn’t on the lights. Put it there first if you want to see this.",
             "sv": "Det projektet är inte på lamporna. Lägg det där först om du vill se det här."},
    "flash": {"en": "The effect flashes too much for Calm, which is on in this project.",
              "sv": "Effekten blinkar för mycket för Lugnt, som är på i det här projektet."},
    "other": {"en": "The request couldn’t be carried out. The assistant was told why, and can try another way.",
              "sv": "Begäran gick inte att utföra. Assistenten har fått veta varför och kan försöka på ett annat sätt."},
}
for _k in ("show", "recording", "dark", "wled", "night"):               # (off, and something else in the way too)
    WHY["off_" + _k] = {"en": "“Live on the lights” is off, and this would have changed what the lights show. Besides: " + WHY[_k]["en"],
                        "sv": "”Direkt på lamporna” är av, och det här hade ändrat vad lamporna visar. Dessutom: " + WHY[_k]["sv"]}


class Setup:
    """assist: assistant.Assistant. room: server.py's cache of a project's data and positions. patch: pid -> outputs.patch's
    answer. judge: mcp_server.Mcp, for the measurements."""

    INSTRUCTIONS = property(lambda self: mcp_guide.text(mcp_guide.INSTRUCTIONS + mcp_guide.SETUP_INSTRUCTIONS))

    def __init__(self, mcp, assist, room, patch):
        self.mcp, self.assist, self.room, self.patch = mcp, assist, room, patch
        self.now = threading.local()                  # .call: what the log will say about the call under way
        tools = [t if t[0] != "read_guide" else (
            t[0], t[1], t[2], t[3].rstrip(".") + "; " + "; ".join(f"{k} = {v}" for k, v in mcp_guide.SETUP_TOPICS.items()) + ".",
            _obj({"topic": {"type": "string", "enum": [*mcp_guide.TOPICS, *mcp_guide.SETUP_TOPICS], "description": "Default: start."}}))
            for t in mcp_server.TOOLS] + NEW_TOOLS
        self.TOOL_LIST = [{"name": n, "title": t, "description": d, "inputSchema": s,
                           "annotations": {"title": t, **HINTS[k], "openWorldHint": False}} for n, t, k, d, s in tools]
        self.SCHEMAS = {t["name"]: t["inputSchema"] for t in self.TOOL_LIST}
        self.kinds = {n: "lights" if k in ("ceiling", "lights") else k for n, _t, k, _d, _s in tools}
        self.for_page = [{"name": n, "title": t, "kind": self.kinds[n]} for n, t, _k, _d, _s in tools]

    def __getattr__(self, name):                      # (the ten tools of phase 8 are the Mcp's)
        if name.startswith("t_"):
            return getattr(self.mcp, name)
        raise AttributeError(name)

    # ------------------------------------------------------------ the calls ----
    def opens(self, headers):
        """Whether this client has the setup key. A key that isn't the one now is an error, not a client without one."""
        given = headers.get(assistant.KEY_HEADER)
        if given is None:
            return False
        if not self.assist.check(given.strip()):
            raise mcp_server.RpcError(-32001, "That setup key isn't valid (any more). The person finds the current one in "
                                              "Lightshaders: Assistant > Connect.", 403)
        self.assist.called()
        return True

    def call(self, name, args, here, headers):
        """One tool call, and its line in the log."""
        me = self.now.call = {"client": "terminal" if headers.get(assistant.CLIENT_HEADER) == "terminal" else "other"}
        try:
            out = self.mcp.call(name, args, here, tools=self, schemas=self.SCHEMAS)
        finally:
            self.now.call = None
        e, reads = self.mcp.get_engine(), self.kinds[name] == "read"
        by = args.get("by") if isinstance(args, dict) and isinstance(args.get("by"), str) else None
        common = {"client": me["client"], "by": _line(by, 40) or None if by else None}
        if me.get("done"):                            # (made, even if the answer failed after that)
            self.assist.add(name, "lights" if self.kinds[name] == "lights" else "change", "done", area=AREA[name], **me["done"], **common)
        elif reads:
            if not out["isError"]:
                en, sv = READS[name]
                self.assist.add(name, "read", "done", project=me.get("project") or e.project, what={"en": en, "sv": sv}, **common)
        elif out["isError"]:
            en, sv = TRIED[name]
            self.assist.add(name, "lights" if self.kinds[name] == "lights" else "change", "refused",
                            project=me.get("project") or e.project, area=AREA[name], what={"en": en, "sv": sv},
                            why=WHY.get(me.get("why"), WHY["other"]), told=out["content"][0]["text"][:600], **common)
        return out                                    # (neither: nothing was changed, the same as before)

    def _done(self, project, item, name, new, en, sv, data):
        self.now.call["done"] = {"project": project, "item": item, "name": name, "new": new, "what": {"en": en, "sv": sv}, "data": data}

    def made(self, fx, old):
        """(Mcp: an effect was saved or imported.)"""
        call = getattr(self.now, "call", None)
        if call is None:
            return                                    # (a client without the key)
        raw = {k: v for k, v in fx.items() if k != "pool"}
        before = {k: v for k, v in old.items() if k != "pool"} if old is not None else None
        n = _line(fx["name"], 60)
        self._done(self.mcp.get_engine().project, fx["id"], n, old is None,
                   f"{'Saved' if old is None else 'Changed'} the effect “{n}”", f"{'Sparade' if old is None else 'Ändrade'} effekten ”{n}”",
                   {"before": before, "after": raw})

    # ------------------------------------------------------------ helpers ----
    def _project(self, a):
        e = self.mcp.get_engine()
        pid = a.get("project") or e.project
        if not e.store.exists(pid):
            raise ToolError(f"There is no project {_line(pid, 60)!r}. get_room lists them.")
        self.now.call["project"] = pid
        return pid

    def _allow(self, pid, why, also=None):
        """The switch: why is None when nothing on the lights is touched."""
        e = self.mcp.get_engine()
        if why is not None and pid == e.project and not self.assist.live:
            self._why("off_" + also if also else "off")
            raise ToolError(f"Nothing was changed: {why}, and the switch \"Live on the lights\" is off. Tell the person what you "
                            "want to do; they can turn the switch on in the Assistant panel in Lightshaders.")

    def _why(self, kind):
        """What the panel says about the refusal that comes now (WHY)."""
        self.now.call["why"] = kind

    def off(self):
        """Whether the client that calls now has the key and the switch is off."""
        return getattr(self.now, "call", None) is not None and not self.assist.live

    def keyed(self):
        """Whether the client that calls now has the key."""
        return getattr(self.now, "call", None) is not None

    def still_allowed(self):
        """(Mcp, right before it changes the lights.) A client without the key isn't asked."""
        if getattr(self.now, "call", None) is not None:
            self._allow(self.mcp.get_engine().project, "this changes the real lights")

    def _fresh(self, now, a, what, read, rev=assistant.rev):
        """The rev for something that exists must be the one it has now."""
        if now is None:
            raise ToolError(f"There is no such {what}. {read} lists them. Leave id out to make a new one.")
        if a.get("rev") != rev(now):
            self._why("rev")
            raise ToolError(f"Nothing was changed: {'the ' + what + ' has been changed since you read it' if a.get('rev') else 'give the rev'}."
                            f" Call {read} and use the rev it gives.")

    def _strips(self, pid):
        """[(mac, output, LEDs, device name)] in show order, and where the LEDs hang, from the middle of the room."""
        data, pos = self.room(pid)
        rows = [(d["mac"], j + 1, n, d.get("name") or d["mac"]) for d in data["devices"] for j, n in enumerate(d["strips"])]
        if not pos:
            return data, [], []
        allp = np.concatenate(pos)
        lo, hi = allp.min(0), allp.max(0)
        mid = np.array([(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, 0])
        return data, rows, [np.asarray(p, float) - mid for p in pos]

    # ------------------------------------------------------------ the guide ----
    def t_read_guide(self, a, here):
        topic = a.get("topic")
        if topic in mcp_guide.SETUP_TOPICS:
            return mcp_guide.text(mcp_guide.SETUP_GUIDE[topic])
        return self.mcp.t_read_guide(a, here) + " " + ", ".join(mcp_guide.SETUP_TOPICS) + "."

    # ------------------------------------------------------------ the room and its groups ----
    def t_get_room(self, a, here):
        pid, e = self._project(a), self.mcp.get_engine()
        data, rows, pos = self._strips(pid)
        out = [CONTENT, f"Project {_line(e._show_project_name(pid), 60)}, id {pid}. " + (
            f"It is ON THE LIGHTS. The switch \"Live on the lights\" is {'on' if self.assist.live else 'off'}."
            if pid == e.project else "It isn't on the lights: changes here show only on the site. Effects are saved to the project on "
                                     f"the lights ({e.project}), so controls and groups for a new effect belong there."),
               "Other projects: " + ("; ".join(f"{_line(p['name'], 60)} = {p['id']}" for p in e.store.list() if p["id"] != pid) or "none") + "."]
        if pos:
            allp = np.concatenate(pos)
            lo, hi = allp.min(0), allp.max(0)
            out.append(f"{len(rows)} strips, {len(allp)} LEDs. Metres from the middle of the room: x {lo[0]:.1f} to {hi[0]:.1f} (left to "
                       f"right on the plan), y {lo[1]:.1f} to {hi[1]:.1f} (top to bottom), z {lo[2]:.1f} to {hi[2]:.1f}.")
        out += ["", "strip | LEDs | device | from its first LED to its last, as (x, y, z)"]
        for i, ((_mac, o, n, name), p) in enumerate(zip(rows, pos)):
            q = p[np.linspace(0, len(p) - 1, min(4, len(p))).round().astype(int)] if len(p) else []
            out.append(f"{i + 1} | {n} | {_line(name, 40)}, output {o} | " + " ".join(f"({x:.1f}, {y:.1f}, {z:.1f})" for x, y, z in q))
        num = {(m, o): i + 1 for i, (m, o, _n, _d) in enumerate(rows)}
        out += ["", "Groups (id | rev | name | colour | strips, with LED ranges):"]
        for g in e.store.groups(pid):
            where = ", ".join(f"{num.get((m['mac'], m['output']), '?')}" + (f"[{m['from']}-{m['to']}]" if "from" in m else "") for m in g["members"])
            out.append(f"{g['id']} | {assistant.rev(g)} | {_line(g['name'], 60)} | {g['color']} | {where or 'empty'}")
        return _part("\n".join(out), a.get("part", 1))

    def _members(self, a, pid):
        _data, rows, pos = self._strips(pid)
        take = [np.zeros(n, bool) for _m, _o, n, _d in rows]
        for x in a.get("strips") or []:
            i = x.get("strip")
            if isinstance(i, bool) or not isinstance(i, int) or not 1 <= i <= len(rows):
                raise ToolError(f"strips: there is no strip {_line(i, 20)!r}; get_room numbers them 1 to {len(rows)}.")
            n = rows[i - 1][2]
            lo, hi = x.get("from", 0), x.get("to", n)
            if any(isinstance(v, bool) or not isinstance(v, int) for v in (lo, hi)) or not 0 <= lo < hi <= n:
                raise ToolError(f"strips: strip {i} has LEDs 0 to {n}; from must be under to.")
            take[i - 1][lo:hi] = True
        box = a.get("box")
        if box is not None:
            if not box or any(k not in "xyz" or len(k) != 1 for k in box):
                raise ToolError("box takes x, y and z, each as [from, to] in metres.")
            inside = [np.ones(len(p), bool) for p in pos]
            for k, r in box.items():
                if not isinstance(r, list) or len(r) != 2 or any(isinstance(v, bool) or not isinstance(v, (int, float)) for v in r) or not r[0] < r[1]:
                    raise ToolError(f"box: {k} must be [from, to] in metres, the smaller first.")
                inside = [m & (p[:, "xyz".index(k)] >= r[0]) & (p[:, "xyz".index(k)] <= r[1]) for m, p in zip(inside, pos)]
            take = [t | m[:len(t)] for t, m in zip(take, inside)]
        out = []
        for (mac, o, n, _d), t in zip(rows, take):
            if t.all() and n:
                out.append({"mac": mac, "output": o})
                continue
            edge = np.flatnonzero(np.diff(np.concatenate([[False], t, [False]]).astype(int)))
            out += [{"mac": mac, "output": o, "from": int(i), "to": int(j)} for i, j in zip(edge[::2], edge[1::2])]
        if not out:
            raise ToolError("There are no LEDs there. get_room says where the strips hang.")
        return out, int(sum(t.sum() for t in take))

    def t_save_group(self, a, here):
        pid, t = self._project(a), self.assist.things
        gid, old = a.get("id") or "g-" + uuid.uuid4().hex[:8], None
        if "id" not in a and ("name" not in a or not ({"strips", "box"} & set(a))):
            raise ToolError("A new group needs a name and its LEDs (strips or box).")
        members, n = self._members(a, pid) if {"strips", "box"} & set(a) else (None, None)
        was = next((g for g in t.all("group", pid) if g["id"] == gid), None)

        def check(now):
            nonlocal old
            if "id" in a:
                self._fresh(now, a, "group", "get_room")
                self._allow(pid, f"the group “{_line(now['name'], 60)}” is in use on the lights now" if t.in_use(gid) else None)
            old = now
        value = {**(was or {}), "id": gid, **({"name": a["name"]} if "name" in a else {}), **({"color": a["color"]} if "color" in a else {}),
                 **({"members": members} if members is not None else {})}
        new = t.put_group(pid, gid, value, check, _by(a))
        if new == old:
            return "That is how the group is already. Nothing was changed."
        self.mcp.measured.clear()                     # (an effect that uses it looks different now)
        name = _line(new["name"], 60)
        leds = f" ({n} LEDs)" if n is not None else ""
        self._done(pid, gid, name, old is None, f"{'Made' if old is None else 'Changed'} the group “{name}”{leds}",
                   f"{'Gjorde' if old is None else 'Ändrade'} gruppen ”{name}”" + (f" ({n} lysdioder)" if n is not None else ""),
                   {"before": old, "after": new})
        return f"{'Made' if old is None else 'Changed'} the group {name}, id {gid}{leds}. Its rev is {assistant.rev(new)}."

    # ------------------------------------------------------------ faders and buttons ----
    def t_get_controls(self, a, here):
        pid, e = self._project(a), self.mcp.get_engine()
        live = e.controls.live()["values"] if pid == e.project else {}
        rows = [_shown_text({**{k: c.get(k) for k in ("id", "name", "kind", "bind", "action", "default")}, "rev": assistant.rev(c),
                             **({"value": live[c["id"]]["value"]} if c["id"] in live else {})}) for c in e.store.controls(pid)]
        midi = e.controls.midi
        on = [_line(n, 60) for n in midi.enabled]
        return _part("\n".join([CONTENT, f"Faders and buttons of {_line(e._show_project_name(pid), 60)} ({len(rows)}):", *rows,
                                f"MIDI devices turned on in Inputs: {', '.join(on) or 'none'}. The on-screen controller always has faders "
                                "0-7 and pads 0-7 (shown as 1-8)."]), a.get("part", 1))

    def t_save_control(self, a, here):
        pid, t = self._project(a), self.assist.things
        cid, old = a.get("id") or "c-" + uuid.uuid4().hex[:8], None
        if "id" not in a and not {"name", "kind"} <= set(a):
            raise ToolError("A new control needs a name and a kind (fader or button).")
        have = t.all("control", pid)
        was = next((c for c in have if c["id"] == cid), None)
        value = {**(was or {}), "id": cid, **{k: a[k] for k in ("name", "kind", "bind", "action", "default") if k in a},
                 **{k: None for k in a.get("clear") or []}}
        key = controls._bind_key(value)
        other = next((c for c in have if c["id"] != cid and key is not None and controls._bind_key(c) == key), None)
        acts = value.get("action") or (was or {}).get("action")

        def check(now):
            nonlocal old
            if "id" in a:
                self._fresh(now, a, "control", "get_controls")
            self._allow(pid, "the control does something to the lights by itself" if acts else
                        "the control is in use on the lights now" if "id" in a and t.in_use(cid) else
                        f"“{_line(other['name'], 60)}” is bound to the same thing" if other and value.get("bind") != (was or {}).get("bind") else None)
            old = now
        new = t.put_control(pid, cid, value, check, _by(a))
        if new == old:
            return "That is how the control is already. Nothing was changed."
        name = _line(new["name"], 60)
        kind = ("fader", "reglaget") if new["kind"] == "fader" else ("button", "knappen")
        self._done(pid, cid, name, old is None, f"{'Made' if old is None else 'Changed'} the {kind[0]} “{name}”",
                   f"{'Gjorde' if old is None else 'Ändrade'} {kind[1]} ”{name}”", {"before": old, "after": new})
        return (f"{'Made' if old is None else 'Changed'} the {kind[0]} {name}, id {cid}. Its rev is {assistant.rev(new)}."
                + ("" if new["bind"] else " Nothing moves it yet: give it a bind, or the person can press Learn in Inputs.")
                + (f" Note: “{_line(other['name'], 60)}” is bound to the same thing, so both move." if other else ""))

    # ------------------------------------------------------------ layers ----
    def t_get_layers(self, a, here):
        e = self.mcp.get_engine()
        self.now.call["project"] = e.project
        lst = self.assist.things.all("layers", e.project)
        return "\n".join([CONTENT, self.mcp._layers_line(e), _shown_text({"rev": assistant.rev(lst), "layers": lst})])

    def t_set_layers(self, a, here):
        e, t = self.mcp.get_engine(), self.assist.things
        pid = self.now.call["project"] = e.project
        self._allow(pid, "layers are on the lights")
        before = t.all("layers", pid)
        for fid in {L.get("fx") for L in a["layers"] if isinstance(L.get("fx"), str)} - {L["fx"] for L in before}:
            fx = self.mcp._find(fid)
            if e.calm and fx["kind"] not in ("ambient", "example"):      # (the same rule as play_effect)
                m = self.mcp._measure(fx)
                if m["flashes"]:
                    self._why("flash")
                    raise ToolError(f"Nothing was changed: {_line(fx['name'], 60)}. {self.mcp._numbers(m)}")

        def check(now):
            self._allow(pid, "layers are on the lights")
            if a["rev"] != assistant.rev(now):
                self._why("rev")
                raise ToolError("Nothing was changed: the layers have been changed since you read them. Call get_layers again.")
        new = t.put_layers(pid, None, a["layers"], check, _by(a))
        if new == before:
            return "Those are the layers already. Nothing was changed."
        n = len(new)
        self._done(pid, None, None, False, f"Changed the layers on the lights ({n} now)", f"Ändrade lagren på lamporna ({n} nu)",
                   {"before": before, "after": new})
        return f"{CONTENT}\nThe layers are changed, and on the lights now. {self.mcp._layers_line(e)} The rev is {assistant.rev(new)}."

    # ------------------------------------------------------------ shows ----
    def t_get_show(self, a, here):
        pid, e = self._project(a), self.mcp.get_engine()
        shows = e.store.shows(pid)
        if "id" not in a:
            rows = [_shown_text({**timeline.summary(s), "rev": assistant.rev(s)}) for s in shows]
            return "\n".join([CONTENT, f"{len(rows)} shows:", *rows])
        s = next((s for s in shows if s["id"] == a["id"]), None)
        if s is None:
            raise ToolError("There is no such show. Without id, get_show lists them.")
        return [{"type": "text", "text": CONTENT}, {"type": "text", "text": _part(_shown_text({"rev": assistant.rev(s), "show": s}), a.get("part", 1))}]

    def t_save_show(self, a, here):
        pid, e, t = self._project(a), self.mcp.get_engine(), self.assist.things
        shows, old = e.store.shows(pid), None
        sid = a.get("id") or timeline._new_id("s", {s["id"] for s in shows})

        def check(now):
            nonlocal old
            if "id" in a:
                self._fresh(now, a, "show", "get_show")
            self._allow(pid, "that show is playing on the lights" if t.playing(pid) == sid else None)
            old = now
        new = t.put_show(pid, sid, a["show"], check, _by(a))
        if new == old:
            return "That is how the show is already. Nothing was changed."
        name, gone = _line(new["name"], 60), {}
        self._done(pid, sid, name, old is None, f"{'Made' if old is None else 'Changed'} the show “{name}”",
                   f"{'Gjorde' if old is None else 'Ändrade'} showen ”{name}”", {"before": old, "after": new})
        try:                                          # (it is saved: a busy file now costs only this note)
            data = self.room(pid)[0]
            lib = {f.get("id") for f in data["fx"].get("custom", []) if isinstance(f, dict)} | {f["id"] for f in e.fx.builtins()}
            gone = timeline.missing(new, lib, {g["id"] for g in e.store.groups(pid)})
        except (OSError, projects.ProjectError):
            pass
        return (f"{'Made' if old is None else 'Changed'} the show {name}, id {sid}. Its rev is {assistant.rev(new)}. It isn't started: the "
                "person does that in the Timeline."
                + "".join(f" Not in this project, so dark: {k} {', '.join(_line(x, 60) for x in v)}." for k, v in gone.items() if v))

    # ------------------------------------------------------------ the patch ----
    def t_get_patch(self, a, here):
        pid, e = self._project(a), self.mcp.get_engine()
        rv = e.store.patch_rev(pid)
        _data, custom, pt = self.patch(pid)
        out = [CONTENT, f"The patch's rev: {rv}", "", "Universes (id | name | channels used | fixtures | outputs):"]
        out += [f"{u['id']} | {_line(u['name'], 60)} | {u['used']} | {u['fixtures']} | {len(u['outputs'])}" for u in pt["universes"]] or \
               ["none: add_fixtures needs one, and a person makes it on the site, in Outputs > Patch"]
        out += ["", "Fixtures: mac | name | profile | universe | channels | held values | state"]
        for f in pt["fixtures"]:
            out.append(" | ".join([f["mac"], _line(f["name"], 60), str(f["profile"]), str(f["universe"]), f"{f['channel']}-{f['to']}",
                                   _shown_text(f["values"] or {}), f["state"] + (f" ({_line(f['error'], 160)})" if f["error"] else "")]))
        out += ["", "Profiles: id | name | channels | what a fixture can hold (attribute 0-max, home)"]
        for p in [*custom, *outputs.BUILTIN]:
            can = ", ".join(f"{x['attr']} 0-{x['max']}, home {x['home']}" for x in outputs.attr_table(p["channels"]) if x["held"])
            out.append(f"{p['id']} | {_line(p['name'], 60)} | {outputs.width({'fixture': {'channels': p['channels'], 'cells': p.get('cells', 1)}})} | {can or '-'}")
        return _part("\n".join(out), a.get("part", 1))

    def _patch_check(self, pid, a):
        def check(_now):
            self._allow(pid, "the patch decides what is sent to the fixtures")
            if a["rev"] != self.mcp.get_engine().store.patch_rev(pid):
                self._why("rev")
                raise ToolError("Nothing was changed: the patch has been changed since you read it. Call get_patch and use its rev.")
        return check

    def t_add_fixtures(self, a, here):
        pid, t = self._project(a), self.assist.things
        self._allow(pid, "the patch decides what is sent to the fixtures")
        new = t.add_fixtures(pid, {k: a[k] for k in ("profile", "count", "universe", "channel", "step", "name") if k in a},
                             self._patch_check(pid, a), _by(a))
        names, n = [_line(d["name"], 60) for d in new.values()], len(new)
        span = names[0] if n == 1 else f"{names[0]} to {names[-1]}"
        self._done(pid, next(iter(new)), names[0], True, f"Added {n} fixture{'s' * (n > 1)}: {span}",
                   f"La till {n} armatur{'er' * (n > 1)}: {names[0] if n == 1 else f'{names[0]} till {names[-1]}'}", {"added": new})
        return (f"Added {n} fixtures: " + ", ".join(f"{_line(d['name'], 60)} = {m} at {d['channel']}" for m, d in list(new.items())[:64])
                + f". The patch's rev is {self.mcp.get_engine().store.patch_rev(pid)}. Until a person places them on the plan in "
                  "Setup > Mapping they stand in a row beside the room, and get_room's middle of the room moves: read it again.")

    def t_set_fixture_values(self, a, here):
        pid, t = self._project(a), self.assist.things
        self._allow(pid, "the patch decides what is sent to the fixtures")
        before, after = t.set_values(pid, a["set"], self._patch_check(pid, a), _by(a))
        rv = self.mcp.get_engine().store.patch_rev(pid)
        moved = [m for m in after if after[m] != before[m]]
        if not moved:
            return f"They hold those values already. Nothing was changed. The patch's rev is {rv}."
        n, what = len(moved), sorted({k for m in moved for k in {**before[m], **after[m]} if before[m].get(k) != after[m].get(k)})
        self._done(pid, moved[0], None, False, f"Set {', '.join(what[:6])} on {n} fixture{'s' * (n > 1)}",
                   f"Ställde in {', '.join(what[:6])} på {n} armatur{'er' * (n > 1)}",
                   {"before": {m: before[m] for m in moved}, "after": {m: after[m] for m in moved}})
        return f"Set {', '.join(what)} on {n} fixtures. The patch's rev is {rv}."

    # ------------------------------------------------------------ projection ----
    def t_get_projection(self, a, here):
        pid, e = self._project(a), self.mcp.get_engine()
        doc = e.store.projection(pid)
        out = {"mappings": [{"id": m["id"], "name": m["name"], "surfaces": [{k: f.get(k) for k in ("id", "name", "source")} for f in m["surfaces"]]}
                            for m in doc["mappings"]],
               "sources": [{k: s.get(k) for k in ("id", "name", "kind")} for s in doc["sources"]],
               "scenes": [{**s, "rev": assistant.rev(s)} for s in doc["scenes"]], "active": doc["active"]}
        return [{"type": "text", "text": CONTENT}, {"type": "text", "text": _part(_shown_text(out), a.get("part", 1))}]

    def t_save_scene(self, a, here):
        pid, t = self._project(a), self.assist.things
        sid, old = a.get("id") or "sc-" + uuid.uuid4().hex[:8], None
        if "id" not in a and not {"name", "mapping"} <= set(a):
            raise ToolError("A new scene needs a name and a mapping (get_projection lists them).")
        was = next((s for s in t.all("projection", pid) if s["id"] == sid), None)
        value = {**(was or {"assign": {}}), **{k: a[k] for k in ("name", "mapping", "assign", "fade") if k in a}}

        def check(now):
            nonlocal old
            if "id" in a:
                self._fresh(now, a, "scene", "get_projection")
                self._allow(pid, "the projectors show that scene now" if t.in_use(sid) else None)
            old = now
        new = t.put_projection(pid, sid, value, check, _by(a))
        if new == old:
            return "That is how the scene is already. Nothing was changed."
        name = _line(new["name"], 60)
        self._done(pid, sid, name, old is None, f"{'Made' if old is None else 'Changed'} the projection scene “{name}”",
                   f"{'Gjorde' if old is None else 'Ändrade'} projektionsscenen ”{name}”", {"before": old, "after": new})
        return f"{'Made' if old is None else 'Changed'} the scene {name}, id {sid}. Its rev is {assistant.rev(new)}. It isn't shown yet."

    # ------------------------------------------------------------ the programmer ----
    @contextlib.contextmanager
    def _told(self):
        """What the programmer, the looks and what plays refuse, in words for the Claude."""
        try:
            yield
        except programmer.Refused as err:
            self._why("rev")
            raise ToolError(f"Nothing was changed: {err}") from None
        except assistant.Refused as err:
            raise ToolError(f"Nothing was changed: {err}") from None

    def _named(self, pid):
        """The project's lights and what they are called: {"names": {(mac, output): name}, "leds": the same: how many, "groups",
        "ids": {id of a group or a device: its places}, "called": {name in small letters: [places, ...]}}"""
        _data, rows, _pos = self._strips(pid)
        many, groups = {m for m, o, _n, _d in rows if o > 1}, self.mcp.get_engine().store.groups(pid)
        leds, ids, called, names = {(m, o): n for m, o, n, _d in rows}, {}, {}, {}
        for m, o, _n, d in rows:
            d = _line(d, 60)
            names[m, o] = d + (f", output {o}" if m in many else "")
            if m not in ids:
                called.setdefault(d.casefold(), []).append(ids.setdefault(m, []))
            ids[m].append((m, o, None, None))
            if m in many:
                called.setdefault(names[m, o].casefold(), []).append([(m, o, None, None)])
        for g in groups:
            ids[g["id"]] = places = [(m["mac"], m["output"], m.get("from"), m.get("to")) for m in g["members"] if (m["mac"], m["output"]) in leds]
            called.setdefault(g["name"].casefold(), []).append(places)
        return {"names": names, "leds": leds, "groups": groups, "ids": ids, "called": called}

    def _lights(self, refs, named, what):
        """The places that names and ids of fixtures and groups mean: [(mac, output, from, to)], None for the whole strip."""
        leds, out = named["leds"], {}
        refs, rows = [refs] if isinstance(refs, str) else refs, list(leds)
        if not isinstance(refs, list) or not 1 <= len(refs) <= 512 or not all(isinstance(x, str) and len(x) <= 100 for x in refs):
            raise ToolError(f"{what}: lights must be a list of 1 to 512 names or ids, such as [\"Head 1\", \"strip 3\"].")
        for ref in dict.fromkeys(refs):
            got = [[(*k, None, None) for k in rows]] if ref.strip() == "*" else [named["ids"][ref]] if ref in named["ids"] else \
                named["called"].get(_line(ref, 100).casefold(), [])
            part = None if got else re.fullmatch(r"\s*strip\s+(\d{1,6})\s*(?:\[\s*(\d{1,7})\s*-\s*(\d{1,7})\s*\])?\s*", ref, re.I)
            if part:
                i, a, b = int(part[1]), part[2], part[3]
                if not 1 <= i <= len(rows):
                    raise ToolError(f"{what}: there is no strip {i}; get_room numbers them 1 to {len(rows)}.")
                if a is not None and not int(a) < int(b) <= leds[rows[i - 1]]:
                    raise ToolError(f"{what}: strip {i} has LEDs 0 to {leds[rows[i - 1]]}; the first must be under the last.")
                got = [[(*rows[i - 1], *((int(a), int(b)) if a is not None else (None, None)))]]
            if len(got) > 1:
                raise ToolError(f"{what}: {len(got)} things are called {_line(ref, 60)!r}. Use an id: get_room has the groups', get_patch the fixtures'.")
            if not got:
                near = difflib.get_close_matches(_line(ref, 60).casefold(), list(named["called"]), 3, 0.5)
                raise ToolError(f"{what}: there is no light or group {_line(ref, 60)!r} in this project."
                                + (f" Close: {', '.join(_line(n, 60) for n in near)}." if near else " get_room lists them."))
            if not got[0]:
                raise ToolError(f"{what}: the group {_line(ref, 60)!r} has no lights in it.")
            for m, o, a, b in got[0]:
                n = leds[m, o]
                if a is not None:                     # (a group can remember more LEDs than the strip has now)
                    a, b = min(a, n), min(b, n)
                    if a >= b:
                        continue
                    a, b = (None, None) if (a, b) == (0, n) else (a, b)
                out[m, o, a, b] = None
        return list(out)

    @staticmethod
    def _called(place, named):
        m, o, a, b = place
        return named["names"].get((m, o), f"a light that is gone ({_line(m, 40)})") + (f" [{a}-{b}]" if a is not None else "")

    def _one_of(self, rows, ref, what):
        """A palette, look or cue list by its id, or by its name."""
        got = [x for x in rows if x["id"] == ref] if isinstance(ref, str) else []
        got = got or ([x for x in rows if x["name"].casefold() == _line(ref, 100).casefold()] if isinstance(ref, str) else [])
        if len(got) != 1:
            raise ToolError(f"There is no {what} {_line(ref, 60)!r} in this project. get_programmer lists them." if not got else
                            f"{len(got)} are called {_line(ref, 60)!r}: use the id.")
        return got[0]

    def _held_lines(self, items, named):
        """An items' list in short: the lights with the same values on one line, a group by its name."""
        same = {}
        for it in items:
            vals = {k: v for k, v in it.items() if k not in ("mac", "output", "from", "to", "at", "turn")}
            same.setdefault(json.dumps(vals, sort_keys=True), (vals, []))[1].append(programmer._key(it))
        groups = {frozenset((m["mac"], m["output"], m.get("from"), m.get("to")) for m in g["members"]): g["name"] for g in reversed(named["groups"])}
        return [(f"group {_line(groups[frozenset(places)], 60)} = " if frozenset(places) in groups else "")
                + ", ".join(self._called(p, named) for p in places) + " | " + _shown_text(vals) for vals, places in same.values()]

    @staticmethod
    def _cues(x, looks):
        return [{**c, "look_name": looks.get(c["look"])} for c in x["cues"]]

    def t_get_programmer(self, a, here):
        pid, e, t = self._project(a), self.mcp.get_engine(), self.assist.things
        desk, doc, named, pace = t.srv.desk(), e.store.looks(pid), self._named(pid), e.store.pace
        rev = lambda x: programmer.note(x, pace).rev
        looks = {x["id"]: x["name"] for x in doc["looks"]}
        if "id" in a:
            x = next((x for k in ("looks", "lists") for x in doc[k] if x["id"] == a["id"]), None)
            if x is None:
                raise ToolError("There is no look or cue list with that id. Without id, get_programmer lists them.")
            if "cues" in x:
                text = _shown_text({"rev": rev(x), **x, "cues": self._cues(x, looks)})
            else:
                text = "\n".join([f"The look {_line(x['name'], 60)}, id {x['id']}, rev {rev(x)}, fade {x['fade']} s:", *self._held_lines(x["items"], named)])
            return [{"type": "text", "text": CONTENT}, {"type": "text", "text": _part(text, a.get("part", 1))}]
        s, room, on = desk.state(pid), desk.room(pid)[0], pid == e.project
        areas, height, unread = e.store.areas(pid)
        out = [CONTENT, f"Project {_line(e._show_project_name(pid), 60)}, id {pid}, " + (
            f"ON THE LIGHTS. The switch \"Live on the lights\" is {'on' if self.assist.live else 'off'}." if on else "not on the lights."),
               f"The programmer is {'ON THE LIGHTS' if s['live'] else 'in Blind: nothing in it is sent'}. Its rev is {s['rev']}, its fade {s['fade']} s."
               + (f" Last changed by {_line(s['by'], 40)}." if s["by"] else ""),
               f"It holds ({len(s['items'])}):" if s["items"] else "It holds nothing.", *self._held_lines(s["items"], named)]
        if s["lost"]:
            out.append("Can't be done: " + "; ".join(f"{self._called((x['mac'], 1, None, None), named)}{' ' + x['attr'] if 'attr' in x else ''}: {x['why']}"
                                                     for x in s["lost"][:20]))
        pos = self.room(pid)[1]
        if pos and sum(len(p) for p in pos):
            allp = np.concatenate([np.asarray(p, float).reshape(-1, 3) for p in pos])
            lo, hi = allp.min(0), allp.max(0)
            out += ["", f"aim's layout, metres: the lights are at x {lo[0]:.1f} to {hi[0]:.1f}, y {lo[1]:.1f} to {hi[1]:.1f}; z goes down from the ceiling (0) to "
                        f"the floor ({height:.2f}). get_room's x 0, y 0 is ({(lo[0] + hi[0]) / 2:.2f}, {(lo[1] + hi[1]) / 2:.2f}) here."]
        rows = []
        for mac in room.heads:
            h = room.head(mac)
            if h is None or not set(programmer.MOVES) & set(h["table"]):
                continue
            now = s["heads"].get(mac)
            why = "no place in the room, so it can't aim" if h["at"] is None else "several light cells, so it can't aim yet" if h["fx"] is None else \
                "at ({:.1f}, {:.1f}, {:.1f})".format(*h["at"])
            rows.append(f"{_line(h['name'], 60)} = {mac} | {why} | " + ("as the Patch says" if now is None else
                        f"pan {now.get('pan', '-')}°, tilt {now.get('tilt', '-')}°" + ("" if now.get("ok", True) else f", {now.get('off')} m beside the point: out of its reach")))
        out += ["", "Moving heads: name = id | where it hangs | where it points" + (" (by the programmer or what plays)" if on else ""), *(rows or ["none"])]
        out += ["", "Off limits (corners x, y; metres above the floor). A head whose beam may touch one is dark. Only a person can change them:"]
        out += [f"{_line(z['name'], 60)} | {' '.join(f'({x:.1f}, {y:.1f})' for x, y in z['points'])} | {z['from']}-{z['to']}" for z in areas] or ([] if unread else ["none"])
        if unread:
            out.append(f"{unread} in the project's file can't be read, so every moving head is kept dark until a person has saved the areas in Setup > Off limits.")
        out += ["", "Palettes (id | rev | name | value):"]
        for x in doc["palettes"]:
            v = _shown_text({k: v for k, v in x.items() if k not in ("id", "name", "kind")})
            out.append(f"{x['id']} | {rev(x)} | {_line(x['name'], 60)} | {x['kind']} {v if len(v) <= 300 else v[:300] + ' ...'}")
        out += ["", "Looks (id | rev | name | fade | how many places | the palettes it uses). Give an id to see one:"]
        for x in doc["looks"]:
            used = sorted({u for it in x["items"] for u in it.get("use", {}).values()})
            out.append(f"{x['id']} | {rev(x)} | {_line(x['name'], 60)} | {x['fade']} s | {len(x['items'])} | {', '.join(used) or '-'}")
        out += ["", "Cue lists:"]
        for x in doc["lists"]:
            few = len(x["cues"]) <= 20
            out.append(_shown_text({"rev": rev(x), **x, "cues": self._cues(x, looks) if few else f"{len(x['cues'])} cues: get_programmer with this id has them"}))
        out += ["", "Pages, for faders and pads (a person makes them):"]
        called = {**looks, **{x["id"]: x["name"] for x in doc["lists"]}}
        out += [f"{x['id']} | {_line(x['name'], 60)} | " + ", ".join(f"{i}: {_line(called.get(next(iter(p.values())), '?'), 60)}" for i, p in enumerate(x["slots"], 1) if p)
                for x in doc["pages"]]
        if on:
            plays = desk.player.live(pid)
            out += ["", "Plays now, the one on top last: " + ("; ".join(
                f"{_line(p.get('name') or '?', 60)}" + (f", cue {p.get('n')} of {p.get('of')} ({_line(p.get('cue_name') or '', 60)}, id {p.get('cue')})" if p.get("list") else "")
                + f", level {p['level']}" for p in plays) or "no look or cue list") + "."]
        return _part("\n".join(out), a.get("part", 1))

    def _held(self, pid, rev, needed=True):
        """The programmer as it is now, if it is as it was read."""
        desk = self.assist.things.srv.desk()
        now = desk._desk(pid)
        if rev is None and not needed and not now["items"]:
            return desk, now, desk.items_rev(now)
        if rev != desk.items_rev(now):
            self._why("rev")
            raise ToolError("Nothing was changed: " + ("the programmer has been changed since you read it" if rev else
                            f"the programmer holds values on {len(now['items'])} place{'s' * (len(now['items']) != 1)}, so give its rev") + ". Call get_programmer, look at what it holds, and use its rev.")
        return desk, now, rev

    def t_set_programmer(self, a, here):
        pid, e, t = self._project(a), self.mcp.get_engine(), self.assist.things
        if not {"clear", "load", "set"} & set(a):
            raise ToolError("Say what to do: set, clear or load.")
        def may():
            self._allow(pid, "the programmer is on the lights now" if t.srv.desk().live == pid else None)
        may()
        desk, now, rev = self._held(pid, a.get("rev"), needed=False)
        named, doc, room = self._named(pid), e.store.looks(pid), desk.room(pid)[0]
        palettes, there = {k: [p for p in doc["palettes"] if p["kind"] == k] for k in programmer.KINDS}, {p["id"] for p in doc["palettes"]}
        put, over, cant, look = [], [], {}, None
        if "clear" in a:
            ranges, whole = {}, any(x.strip() == "*" for x in a["clear"])
            for m, o, lo, hi in [] if whole else self._lights(a["clear"], named, "clear"):
                ranges.setdefault((m, o), []).append((lo or 0, 10 ** 9 if hi is None else hi))
            for it in now["items"]:
                lo, hi = it.get("from", 0), it.get("to", named["leds"].get((it["mac"], it["output"]), 0))
                mine = [(0, 10 ** 9)] if whole else ranges.get((it["mac"], it["output"]), [])
                if any(x <= lo and hi <= y for x, y in mine):
                    put.append(assistant.place_of(it))
                elif any(x < hi and lo < y for x, y in mine):
                    over.append(self._called(programmer._key(it), named))
        cleared = len(put)
        if "load" in a:
            look = self._one_of(doc["looks"], a["load"], "look")
            for it in look["items"]:                  # (a palette that is gone: the look has its values)
                use = {k: v for k, v in it.get("use", {}).items() if v in there}
                put.append({**{k: v for k, v in it.items() if k != "use"}, **({"use": use} if use else {})})
        rows = []
        if sum(len(x["lights"]) if isinstance(x.get("lights"), list) else 1 for x in a.get("set") or []) > programmer.MAX_ITEMS:
            raise ToolError(f"set names more than {programmer.MAX_ITEMS} lights. Take fewer at once.")
        for i, x in enumerate(a.get("set") or [], 1):
            what = f"set, item {i}"
            extra = [k for k in x if k not in ("lights", "color", "level", "values", "aim", "flip", "use")]
            if extra or "lights" not in x or len(x) < 2:
                raise ToolError(f"{what} " + (f"has no {', '.join(_line(k, 40) for k in extra[:5])}" if extra else "needs lights, and something to set on them")
                                + ". It takes lights, color, level, values, aim, flip and use.")
            vals = {k: v for k, v in x.items() if k != "lights"}
            if isinstance(vals.get("use"), dict):
                vals["use"] = {k: self._one_of(palettes[k], v, f"{k} palette")["id"] if k in palettes and v is not None else v for k, v in vals["use"].items()}
            elif "use" in vals:
                raise ToolError(f"{what}: use must be an object, such as {{\"color\": palette id}}.")
            for m, o, lo, hi in self._lights(x["lights"], named, what):
                h, mine = room.head(m) if o == 1 else None, dict(vals)
                if mine.get("aim") is not None and (h is None or not set(programmer.MOVES) & set(h["table"])):
                    del mine["aim"]                   # (the tubes of a group that has heads too)
                    cant[self._called((m, o, None, None), named)] = None
                if mine:
                    rows.append({"mac": m, "output": o, **({"from": lo, "to": hi} if lo is not None else {}), **mine})
            if len(rows) > programmer.MAX_ITEMS:
                raise ToolError(f"That is more than {programmer.MAX_ITEMS} lights at once. Take fewer.")
        if cant and not rows:
            raise ToolError(f"Nothing was changed: {', '.join(list(cant)[:10])} can't aim. get_programmer lists the moving heads.")
        with self._told():                            # (a place without a light in put: nothing, but then the rev is checked under the desk's lock)
            s = desk.set(pid, {"put": put or [{"mac": "-"}], "set": rows, "rev": rev}, _by(a), check=may)
        e._bump(save=False)
        strips = {f"{x['mac']} {x.get('output', 1)}" for x in put + rows}
        before, after = assistant.held_on(now["items"], True), assistant.held_on(s["items"])
        was = assistant.held_on(now["items"])
        moved = sorted(k for k in strips if was.get(k) != after.get(k))
        tail = f" Its rev is {s['rev']}."
        if over:
            tail += f" Still held, because it reaches outside what you named: {', '.join(over[:10])}."
        if not moved:
            return "That is how the programmer is already. Nothing was changed." + tail
        have = {programmer._key(it): it for k in moved for it in after.get(k, [])}
        lost = [programmer._key(it) for k in moved for it in was.get(k, []) if self._less(it, have.get(programmer._key(it), {}))]
        n, words = len({(x["mac"], x["output"], x.get("from")) for x in rows}), [k for k in ("color", "level", "aim", "flip", "values", "use") if any(k in x for x in rows)]
        en = [*([f"cleared {cleared} light{'s' * (cleared != 1)}"] if cleared else []), *([f"loaded the look “{_line(look['name'], 60)}”"] if look else []),
              *([f"set {', '.join(WORDS[k][0] for k in words)} on {n} light{'s' * (n != 1)}"] if n else [])]
        sv = [*([f"släppte {cleared} lamp{'or' if cleared != 1 else 'a'}"] if cleared else []), *([f"hämtade ljusläget ”{_line(look['name'], 60)}”"] if look else []),
              *([f"ställde in {', '.join(WORDS[k][1] for k in words)} på {n} lamp{'or' if n != 1 else 'a'}"] if n else [])]
        # (what was held there before is said: it may be the person's)
        en, sv = "In the programmer: " + ", ".join(en), "I programmeringen: " + ", ".join(sv)
        if lost:
            en, sv = (en + f". Replaced or let go of what was held on {len(lost)} light{'s' * (len(lost) != 1)}",
                      sv + f". Ersatte eller släppte det som var inställt på {len(lost)} lamp{'or' if len(lost) != 1 else 'a'}")
        self._done(pid, None, None, False, en, sv, {"before": {k: before.get(k, []) for k in moved}, "after": {k: after.get(k, []) for k in moved}})
        far = [f"{self._called((m, 1, None, None), named)} ({h['off']} m beside it)" for m, h in s["heads"].items()
               if not h.get("ok", True) and any(x["mac"] == m for x in rows)]
        gone = [f"{self._called((x['mac'], 1, None, None), named)}{' ' + x['attr'] if 'attr' in x else ''}: {x['why']}" for x in s["lost"]]
        return ("Done. The programmer holds values on " + f"{len(s['items'])} place{'s' * (len(s['items']) != 1)}, " + ("ON THE LIGHTS." if s["live"] else "in Blind: nothing of it is sent.") + tail
                + (f" You replaced or let go of values that were held before on {', '.join(self._called(p, named) for p in lost[:12])}"
                   f"{' and more' if len(lost) > 12 else ''}: tell the person, if they weren't yours." if lost else "")
                + (f" Can't aim, so left as they were: {', '.join(list(cant)[:12])}." if cant else "")
                + (f" Out of reach, so they point as near as they can: {', '.join(far[:12])}." if far else "")
                + (f" Can't be done: {'; '.join(gone[:12])}." if gone else "")
                + (" There are areas off limits: a head whose beam may touch one is dark." if any("aim" in x for x in rows) and e.store.areas(pid)[0] else ""))

    @staticmethod
    def _less(old, new):
        """Is anything that was held there gone, or another value?"""
        flat = lambda it: {(k, x): y for k in ("level", "color", "aim", "values", "use") if k in it
                           for x, y in (it[k].items() if k in ("values", "use") else [("", it[k])])}
        new = flat(new)
        return any(k not in new or new[k] != v for k, v in flat(old).items())

    # ------------------------------------------------------------ palettes, looks and cue lists ----
    def _save_part(self, a, pid, area, what, value):
        """One palette, look or cue list, new or changed. value(the one there was, or {}) -> the new one's fields. -> (was, new)"""
        e, t = self.mcp.get_engine(), self.assist.things
        rows, old = t.all(area, pid), None
        iid = a.get("id") or programmer.new_id({"palette": "p", "look": "l", "list": "q"}[area], {x["id"] for x in rows})
        was = next((x for x in rows if x["id"] == iid), None)
        new = {"id": iid, **value(was or {})} if was or "id" not in a else {}

        def check(now):
            nonlocal old
            if "id" in a:
                self._fresh(now, a, what, "get_programmer", programmer.rev_of)
                self._allow(pid, f"the {what} “{_line(now['name'], 60)}” is on the lights now" if iid in t.looks_now(pid)[area] else None)
            old = now
        with self._told():
            made = getattr(t, "put_" + area)(pid, iid, new, check, _by(a))
        if made == old:
            return old, None
        name = _line(made["name"], 60)
        en, sv = {"palette": ("palette", "paletten"), "look": ("look", "ljusläget"), "list": ("cue list", "cuelistan")}[area]
        self._done(pid, iid, name, old is None, f"{'Made' if old is None else 'Changed'} the {en} “{name}”",
                   f"{'Gjorde' if old is None else 'Ändrade'} {sv} ”{name}”", {"before": old, "after": made})
        return old, made

    def t_save_palette(self, a, here):
        pid, kinds = self._project(a), {"color": ("color",), "position": ("aim", "fixtures"), "beam": ("profiles",)}
        if "id" not in a and not {"name", "kind", "value"} <= set(a):
            raise ToolError("A new palette needs a name, a kind and a value.")

        def value(was):
            kind = a.get("kind", was.get("kind"))
            if was and kind != was["kind"]:
                raise ToolError("A palette keeps its kind. Make a new one instead.")
            if "value" in a and (len(a["value"]) != 1 or next(iter(a["value"])) not in kinds[kind]):
                raise ToolError(f"value: a {kind} palette has one of {', '.join(kinds[kind])}.")
            keep = {k: v for k, v in was.items() if "value" not in a or k not in kinds[kind]}
            return {**keep, "kind": kind, **({"name": a["name"]} if "name" in a else {}), **a.get("value", {})}
        old, new = self._save_part(a, pid, "palette", "palette", value)
        if new is None:
            return "That is how the palette is already. Nothing was changed."
        return f"{'Made' if old is None else 'Changed'} the {new['kind']} palette {_line(new['name'], 60)}, id {new['id']}. Its rev is {programmer.rev_of(new)}."

    def t_save_look(self, a, here):
        pid = self._project(a)
        if "id" not in a and not {"name", "record"} <= set(a):
            raise ToolError("A new look needs a name, and record: the programmer's rev, from set_programmer or get_programmer.")
        items = None
        if "record" in a:
            desk, now, rev = self._held(pid, a["record"])
            with self._told():
                items = desk.record(pid)
            self._held(pid, rev)                      # (still the same: nobody's half-made change went along)
            fade = now["fade"]

        def value(was):
            return {**({"fade": fade} if items is not None and not was else {}), **was, **{k: a[k] for k in ("name", "fade") if k in a},
                    **({"items": items} if items is not None else {})}
        old, new = self._save_part(a, pid, "look", "look", value)
        if new is None:
            return "That is how the look is already. Nothing was changed."
        text = f"{'Made' if old is None else 'Changed'} the look {_line(new['name'], 60)}, id {new['id']}, fade {new['fade']} s. Its rev is {programmer.rev_of(new)}."
        if items is None:
            return text
        rows = self._held_lines(new["items"], self._named(pid))
        return "\n".join([text + " The programmer still holds the same. It isn't played. The look holds:", *rows[:20], *([f"and {len(rows) - 20} lines more"] if len(rows) > 20 else [])])

    def t_save_cue_list(self, a, here):
        pid, e = self._project(a), self.mcp.get_engine()
        if "id" not in a and "name" not in a:
            raise ToolError("A new cue list needs a name.")
        cues = None
        if "cues" in a:
            looks, taken, cues = e.store.looks(pid)["looks"], {c["id"] for c in a["cues"] if isinstance(c.get("id"), str)}, []
            for i, c in enumerate(a["cues"], 1):
                extra = [_line(k, 40) for k in c if k not in ("id", "look", "look_name", "name", "fade", "after")]
                if extra or "look" not in c:
                    raise ToolError(f"cues, cue {i} " + (f"has no {', '.join(extra[:5])}" if extra else "needs a look") + ". It takes id, look, name, fade and after.")
                cid = c.get("id") if c.get("id") is not None else programmer.new_id("c", taken)
                if isinstance(cid, str):
                    taken.add(cid)
                cues.append({**{k: c[k] for k in ("name", "fade", "after") if c.get(k) is not None}, "id": cid, "look": self._one_of(looks, c["look"], "look")["id"]})
        old, new = self._save_part(a, pid, "list", "cue list", lambda was: {**was, **{k: a[k] for k in ("name", "mix", "loop", "ahead") if k in a},
                                                                            **({"cues": cues} if cues is not None else {})})
        if new is None:
            return "That is how the cue list is already. Nothing was changed."
        return "\n".join([f"{'Made' if old is None else 'Changed'} the cue list {_line(new['name'], 60)}, id {new['id']}, {len(new['cues'])} cues. Its rev is "
                          f"{programmer.rev_of(new)}. It isn't started.", _shown_text(new["cues"])])

    def t_play_look(self, a, here):
        e, t, do = self.mcp.get_engine(), self.assist.things, a["do"]
        pid, desk = e.project, t.srv.desk()
        self.now.call["project"] = pid
        mine = {k for k in ("look", "list", "to", "rev", "fade") if k in a}
        if do.startswith("programmer"):
            if mine - {"rev"}:
                raise ToolError(f"{do} takes only rev and by.")
        elif len(mine & {"look", "list"}) != 1 or "rev" in mine or ("to" in mine and (do != "go" or "look" in mine)) or (do == "back" and "look" in mine):
            raise ToolError("Give one of look and list. `to` goes with go and a list, back with a list.")
        # another project's look or list: say so, not only that there is none
        kind, x = "list" if "list" in a else "look", None
        if not do.startswith("programmer"):
            doc = e.store.looks(pid)
            try:
                x = self._one_of(doc["lists" if kind == "list" else "looks"], a[kind], "cue list" if kind == "list" else "look")
            except ToolError:
                other = next((p for p in e.store.list() if p["id"] != pid and any(y["id"] == a[kind] for y in self._parts(p["id"], kind))), None)
                if other is None:
                    raise
                self._why("away")
                raise ToolError(f"Nothing was changed: that is in the project {_line(other['name'], 60)}, which isn't on the lights. Only a person can "
                                "put a project on the lights, in Lightshaders. Tell them what you want to show.") from None
        with e.lock:                                  # (the same rules as play_effect; stopping is always fine)
            also = self.mcp._no_play(e) if do not in ("stop", "programmer_off") else None
            why = {"show": "show", "recording": "recording", "off": "dark", "wled": "wled"}.get(e.mode_id, "dark" if e.brightness <= 0 else "night") if also else None
        self._allow(pid, "play_look changes what the lights show" + (f" (it would also be refused because {also})" if also else ""), why)
        if also:
            self._why(why)
            raise ToolError(f"Not played: {also}. Tell the person. What you saved is still there.")
        with self._told():
            if do == "programmer_on":
                self._held(pid, a.get("rev"))
            before = t.plays(pid)
            self._allow(pid, "play_look changes what the lights show")
            if x is None:
                key, did = "programmer", (desk.live == pid) != (do == "programmer_on")
                if did:
                    desk.set_live(pid, do == "programmer_on", _by(a))
            else:
                key = ("q:" if kind == "list" else "l:") + x["id"]
                if do == "stop" and key not in before and kind == "look" and (before.get("look") or {}).get("look") == x["id"]:
                    key, did = "look", True           # (the one played on the page Programmer)
                    desk.play(pid, None, _by(a), a.get("fade"))
                elif do == "stop":
                    did = desk.player.stop(pid, {kind: x["id"]}, _by(a), a.get("fade"))
                else:
                    did = desk.player.go(pid, {kind: x["id"]}, _by(a), do == "back", a.get("to"), a.get("fade"))
        if not did:
            return ("Nothing was changed: " + ("the programmer is there already" if x is None else "it doesn't play" if do == "stop" else
                    "it is on top already" if kind == "look" else "the list is at its end, or it got a GO just now (two within 0.3 s count as one)") + ".")
        after, name = t.plays(pid), _line(x["name"], 60) if x else None
        data = {"key": key, "before": before.get(key), "after": after.get(key)}
        en, sv = {"programmer_on": ("Put the programmer on the lights", "Lade programmeringen på lamporna"),
                  "programmer_off": ("Took the programmer off the lights", "Tog bort programmeringen från lamporna"),
                  "stop": (f"Stopped “{name}”", f"Stoppade ”{name}”")}.get(do, (f"Played “{name}”", f"Spelade ”{name}”"))
        n = next((i for i, c in enumerate(x["cues"], 1) if c["id"] == (after.get(key) or {}).get("cue")), None) if kind == "list" and x and do != "stop" else None
        if n:
            en, sv = f"{en}, cue {n}", f"{sv}, cue {n}"
        self._done(pid, x and x["id"], name, False, en + (" on the lights" if x and do != "stop" else ""), sv + (" på lamporna" if x and do != "stop" else ""),
                   data if data["before"] != data["after"] else None)       # (it only came to the top: there is nothing to go back to)
        return f"{en}."

    def _parts(self, pid, area):
        try:
            return self.assist.things.all(area, pid)
        except (projects.ProjectError, OSError):
            return []

    # ------------------------------------------------------------ the lights ----
    def t_play_effect(self, a, here):
        e = self.mcp.get_engine()
        with e.lock:
            also = self.mcp._no_play(e)
            kind = {"show": "show", "recording": "recording", "off": "dark", "wled": "wled"}.get(e.mode_id, "dark" if e.brightness <= 0 else "night")
        self._allow(e.project, "play_effect shows the effect on the real lights" + (f" (it would also be refused because {also})" if also else ""),
                    kind if also else None)
        try:
            text = self.mcp.t_play_effect(a, here)
        except ToolError as err:
            if "why" not in self.now.call and ("flash" in str(err) or also):
                self._why("flash" if "flash" in str(err) else kind)
            raise
        name = _line(self.mcp._find(a["id"])["name"], 60)
        self._done(e.project, a["id"], name, False, f"Showed “{name}” on the lights", f"Visade ”{name}” på lamporna", {"play": True})
        return text

    def t_put_back(self, a, here):
        e = self.mcp.get_engine()
        self._allow(e.project, "put_back changes the real lights")
        what = self.mcp.before["what"] if self.mcp.before else ""
        text = self.mcp.t_put_back(a, here)
        self._done(e.project, None, None, False, f"Put back what was on before: {what}", f"Tog tillbaka det som visades innan: {what}", None)
        return text
