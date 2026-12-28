"""The programmer (docs/programmer.md): values a person sets directly on lights of the room, over what plays, and looks:
such values kept under a name. Every project has a programmer, empty at each start.

Two kinds of values, two ways to the lights:
    level, colour       Paint: drawn over the frame by the render thread, after Live's layers and before Locate, Night,
                        brightness and the outputs, so they work on every LED and can't get past any limit.
    held attributes     Moves: pan, tilt, zoom, gobo ... in place of a fixture's own held values (the Patch's), laid over
                        them when a universe is built (outputs.PixelPlan.fill, the outputs thread).
Desk keeps both for the project on the lights. Without values and without a look neither exists, and the frame loop is as
it was. The Patch's values are never written: what is cleared goes back to them."""

import collections
import copy
import hashlib
import json
import re
import secrets
import threading
import time

import numpy as np

import ahead
import fixture_pose
import fixture_view
import limits
import outputs
import tracks
from projects import ProjectError, _num

MAX_ITEMS = 2048
MAX_PALETTES = MAX_LOOKS = 200
MAX_DOC = 4 * 1024 * 1024                        # bytes: looks.json
MAX_FADE = 60.0                                  # s
FADE = 1.0                                       # s: a new project's fade
PAINT_FADE = 0.3                                 # s: the shortest for level and colour with Calm on
MOVE_FADE, MOVE_FADE_CALM = 0.5, 2.0             # s: the shortest for a head's move
GATE = 0.5                                       # s: in and out when the lights are turned off or a show starts
FAR = 1000.0                                     # m
RAMP = ("pan", "tilt", "zoom", "focus", "iris", "frost")      # move over the fade (a wheel or a prism goes at once)
REFUSED = {"strobe": "a strobe range", "other": "a range with a function of its own (reset, lamp, sound ...)"}
KINDS = ("color", "position", "beam")
MOVES = ("pan", "tilt")
COLOR_RE = re.compile(r"#[0-9a-fA-F]{6}")


class Refused(Exception):
    """A 409: what was read has changed since, or it is in use."""


# ------------------------------------------------------------------ values ----
def _text_id(v, what):
    if not isinstance(v, str) or not 1 <= len(v) <= 64:
        raise ProjectError(f"{what} must be a short text.")
    return v


ID_RE = re.compile(r"^(?!\.+\Z)[A-Za-z0-9_.:-]{1,60}\Z")          # (as projects.GROUP_ID_RE: it goes in an address)


def _doc_id(v, what):
    if not isinstance(v, str) or not ID_RE.fullmatch(v):
        raise ProjectError(f"{what} must be 1 to 60 letters, digits, _ . : or -.")
    return v


def _fade(v, what="fade"):
    return round(_num(v, what, 0, MAX_FADE), 2)


def _aim(v, what):
    return tracks.clean_aim(v, what)


def _color(v, what):
    if not isinstance(v, str) or not COLOR_RE.fullmatch(v):
        raise ProjectError(f"{what}: the colour must be like #2040ff.")
    return v.lower()


def _values(v, what):
    """{attribute: DMX value}: names and whole numbers. What a fixture's profile makes of them is resolve()'s matter."""
    if not isinstance(v, dict) or len(v) > len(outputs.HELD):
        raise ProjectError(f"{what}: values must be an object, like {{\"zoom\": 40000}}.")
    for a in v:
        if a not in outputs.HELD or a in outputs.HOME_ONLY:
            raise ProjectError(f"{what}: {str(a)[:40]} can't be set here.")
    return {a: outputs._whole(x, f"{what}: the value of {a}", 0, 65535) for a, x in v.items()}


def _place(raw, what):
    """(mac, output, from, to): from and to None for the whole strip."""
    if not isinstance(raw, dict):
        raise ProjectError(f"{what} must be an object with a mac.")
    mac, out = _text_id(raw.get("mac"), f"{what}: mac"), raw.get("output", 1)
    out = outputs._whole(out, f"{what}: output", 1, 4096)
    a, b = raw.get("from"), raw.get("to")
    if (a is None) != (b is None):
        raise ProjectError(f"{what}: give both from and to, or neither (the whole strip).")
    if a is not None:
        a, b = outputs._whole(a, f"{what}: from", 0, 10 ** 6), outputs._whole(b, f"{what}: to", 1, 10 ** 6)
        if a >= b:
            raise ProjectError(f"{what}: from must be before to.")
    return mac, out, a, b


KEYS = {"level", "color", "aim", "flip", "values", "use", "at"}
# an item in the desk may also have "turn": flip was just changed, so its aim takes the other answer than "at" (Desk.set)


def clean_item(raw, what="An item"):
    """A stored item: its place and at least one value. "at": the pan and tilt in degrees that its aim gave last."""
    mac, out, a, b = _place(raw, what)
    it = {"mac": mac, "output": out, **({"from": a, "to": b} if a is not None else {})}
    if raw.get("level") is not None:
        it["level"] = round(_num(raw["level"], f"{what}: level", 0, 1), 4)
    if raw.get("color") is not None:
        it["color"] = _color(raw["color"], what)
    if raw.get("values"):
        it["values"] = _values(raw["values"], what)
    if raw.get("aim") is not None:
        it["aim"] = _aim(raw["aim"], what)
        if raw.get("flip"):
            it["flip"] = True
        if raw.get("at") is not None:
            if not isinstance(raw["at"], (list, tuple)) or len(raw["at"]) != 2:
                raise ProjectError(f"{what}: at must be two angles.")
            it["at"] = [round(_num(x, f"{what}: at", -7200, 7200), 4) for x in raw["at"]]
        it["values"] = {k: v for k, v in it.get("values", {}).items() if k not in MOVES}
    use = raw.get("use")
    if use:
        if not isinstance(use, dict) or any(k not in KINDS for k in use):
            raise ProjectError(f"{what}: use must be an object with {', '.join(KINDS)}.")
        it["use"] = {k: _doc_id(v, f"{what}: use") for k, v in use.items() if v is not None}
    return {k: v for k, v in it.items() if v != {}}


def _key(it):
    return it["mac"], it["output"], it.get("from"), it.get("to")


def _empty(it):
    return not any(k in it for k in ("level", "color", "aim", "values", "use"))


def clean_items(raw, what="items", pace=None):
    if not isinstance(raw, list) or len(raw) > MAX_ITEMS:
        raise ProjectError(f"{what} must be a list of at most {MAX_ITEMS}.")
    out = {}
    for i, x in enumerate(raw, 1):
        if pace is not None and i % 128 == 1:
            pace()
        it = clean_item(x, f"Item {i}")
        if not _empty(it):
            out.pop(_key(it), None)
            out[_key(it)] = it
    return list(out.values())


def clean_put(raw):
    if not isinstance(raw, list) or len(raw) > 2 * MAX_ITEMS:              # (all there was, and all there is)
        raise ProjectError(f"put must be a list of at most {2 * MAX_ITEMS} items.")
    out = []
    for i, x in enumerate(raw, 1):
        it = clean_item(x, f"Item {i}")
        if it.get("use", {}).get("position") and isinstance(x.get("at"), list):      # (an aim that a palette gives)
            it["at"] = clean_item({**x, "aim": [0, 0, 0]}, f"Item {i}")["at"]
            if x.get("flip"):
                it["flip"] = True
        out.append(it)
    return out


def change(it, raw, what):
    """An item with a change laid over it: a key that is there sets, null takes away, the rest stays. A value set by hand
    lets go of the palette it came from."""
    it, use = copy.deepcopy(it), dict(it.get("use") or {})
    new = clean_item({k: v for k, v in raw.items() if v is not None and k != "values"}, what)
    if raw.get("values") is not None and not isinstance(raw["values"], dict):
        raise ProjectError(f"{what}: values must be an object, like {{\"zoom\": 40000}}.")
    for k in ("level", "color"):
        if k in raw:
            it.pop(k, None)
            if k in new:
                it[k] = new[k]
    if "color" in raw:
        use.pop("color", None)
    vals = dict(it.get("values") or {})
    if raw.get("values"):
        for a, v in raw["values"].items():
            if v is None:
                if a not in outputs.HELD:
                    raise ProjectError(f"{what}: {str(a)[:40]} can't be set here.")
                vals.pop(a, None)
            else:
                vals[a] = _values({a: v}, what)[a]
            use.pop("position" if a in MOVES else "beam", None)
        if any(a in MOVES for a in raw["values"]):
            for k in ("aim", "at", "flip"):
                it.pop(k, None)
    elif "values" in raw:
        vals = {}
        use.pop("beam", None)
        use.pop("position", None)
    if "aim" in raw:
        it.pop("aim", None)                                   # (which way round the head is stays: "flip" and "at")
        named = raw.get("values") or {} if "aim" not in new else {}
        vals = {k: v for k, v in vals.items() if k not in MOVES or named.get(k) is not None}
        use.pop("position", None)
        if "aim" in new:
            it["aim"] = new["aim"]                            # ("at" stays: the new answer is the nearest to it)
        else:
            it.pop("at", None)
            it.pop("flip", None)
    if isinstance(raw.get("use"), dict):
        clean_item({"mac": "x", "use": {k: v for k, v in raw["use"].items() if v is not None}}, what)
        for k, v in raw["use"].items():
            use.pop(k, None)
            if v is not None:
                use[k] = v
    if "flip" in raw and ("aim" in it or "position" in use) and bool(raw["flip"]) != bool(it.get("flip")):
        it["turn"] = True
        if raw["flip"]:
            it["flip"] = True
        else:
            it.pop("flip")
    it["values"], it["use"] = vals, use
    return {k: v for k, v in it.items() if v != {}}


# ------------------------------------------------------------------ palettes and looks (looks.json) ----
def _name(v, what):
    v = " ".join(v.split()) if isinstance(v, str) else ""
    if not 1 <= len(v) <= 60 or not v.isprintable():
        raise ProjectError(f"{what} needs a name of at most 60 characters.")
    return v


def clean_palette(raw, what="A palette"):
    """{"id", "name", "kind"}, and: color {"color"}; position {"aim"} or {"fixtures": {mac: {"pan", "tilt"}}}; beam
    {"profiles": {profile id: {attribute: value}}} (a value means something else in another profile)."""
    if not isinstance(raw, dict) or raw.get("kind") not in KINDS:
        raise ProjectError(f"{what}: kind must be one of {', '.join(KINDS)}.")
    p = {"id": _doc_id(raw.get("id"), f"{what}: id"), "name": _name(raw.get("name"), what), "kind": raw["kind"]}
    if p["kind"] == "color":
        return {**p, "color": _color(raw.get("color"), what)}
    if p["kind"] == "position" and raw.get("aim") is not None:
        return {**p, "aim": _aim(raw["aim"], what)}
    k = "fixtures" if p["kind"] == "position" else "profiles"
    if not isinstance(raw.get(k), dict) or not 1 <= len(raw[k]) <= MAX_ITEMS:
        raise ProjectError(f"{what} holds nothing.")
    p[k] = {}
    for i, v in raw[k].items():
        v = _values(v, what)
        if not v or any((a in MOVES) != (p["kind"] == "position") for a in v):
            raise ProjectError(f"{what}: a {p['kind']} palette holds {'pan and tilt' if p['kind'] == 'position' else 'other values than pan and tilt'}.")
        p[k][_text_id(i, what)] = v
    return p


def clean_look(raw, what="A look", pace=None):
    if not isinstance(raw, dict):
        raise ProjectError(f"{what} must be an object.")
    out = {"id": _doc_id(raw.get("id"), f"{what}: id"), "name": _name(raw.get("name"), what),
           "fade": _fade(raw.get("fade", FADE), f"{what}: fade"), "items": clean_items(raw.get("items"), f"{what}: items", pace)}
    if not out["items"]:
        raise ProjectError(f"{what} “{out['name']}” holds nothing.")
    return out


def clean_doc(doc, old=None, pace=None):
    """A project's looks.json: {"version": 1, "palettes": [...], "looks": [...], "lists": [...], "pages": [...]} (cue lists and
    pages: playback.py). old: a clean document it was made from; what is the same in it (its values, by identity) isn't checked
    again. pace: called before a big step."""
    import playback
    if not isinstance(doc, dict):
        raise ProjectError("The looks must be an object with palettes and looks.")
    out = {"version": 1}
    for k, one, most in (("palettes", clean_palette, MAX_PALETTES), ("looks", clean_look, MAX_LOOKS),
                         ("lists", playback.clean_list, playback.MAX_LISTS), ("pages", playback.clean_page, playback.MAX_PAGES)):
        raw = doc.get(k) or []
        if not isinstance(raw, list) or len(raw) > most:
            raise ProjectError(f"At most {most} {k} in a project.")
        had, out[k] = {x["id"]: x for x in old.get(k, ())} if old else {}, []
        for i, x in enumerate(raw, 1):
            was = had.get(x["id"]) if had and isinstance(x, dict) and isinstance(x.get("id"), str) else None
            if was is None or was.keys() != x.keys() or any(was[a] is not x[a] for a in x):
                if pace is not None and k == "palettes":
                    pace()
                was = one(x, f"{WORD[k]} {i}", *([pace] if k == "looks" else []))
            out[k].append(was)
        if len({x["id"] for x in out[k]}) != len(out[k]):
            raise ProjectError(f"Two {k} have the same id.")
        names = [(x.get("kind"), x["name"].casefold()) for x in out[k]]
        if len(set(names)) != len(names):
            twice = next(x["name"] for x, n in zip(out[k], names) if names.count(n) > 1)
            raise ProjectError(f"There is already one called “{twice}”.")
    playback.check(out)
    if len(doc_bytes(out, pace)) > MAX_DOC:
        raise ProjectError("The looks of a project can be at most 4 MB.")
    return out


# What is worked out once of each palette and look (they are never changed once clean): id(x) -> Note
Note = collections.namedtuple("Note", "x text rev short")
_NOTES, NOTES_MOST, NOTES_BYTES = {}, 2000, 24 * 1024 * 1024
_notes_size = 0


def note(x, pace=None):
    """text: its JSON (bytes), rev, short: as a list of them has it (a look without its items), JSON with its rev."""
    global _NOTES, _notes_size
    n = _NOTES.get(id(x))
    if n is not None and n.x is x:
        return n
    if pace is not None:
        pace()
    text = _json(x)
    rev = hashlib.blake2b(text, digest_size=6).hexdigest()
    if "items" in x:
        short = _json({**{k: v for k, v in x.items() if k != "items"}, "count": len(x["items"]), "rev": rev,
                       "uses": sorted({u for it in x["items"] for u in it.get("use", {}).values()})})
    else:
        short = text[:-1] + b',"rev":"' + rev.encode() + b'"}'
    if len(_NOTES) >= NOTES_MOST or _notes_size > NOTES_BYTES:
        _NOTES, _notes_size = {}, 0
    n = _NOTES[id(x)] = Note(x, text, rev, short)          # (it holds x, so its id stays its own)
    _notes_size += len(text) + len(short)
    return n


def _json(x):
    return json.dumps(x, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8", "replace")


def doc_bytes(doc, pace=None):
    """The file's bytes, put together from what is known of each part."""
    return b'{"version":1,' + b",".join(b'"' + k.encode() + b'":[' + b",".join(note(x, pace).text for x in doc[k]) + b"]"
                                        for k in KEYS if k in ("palettes", "looks") or doc.get(k)) + b"}"


def list_bytes(doc, pace=None):
    """'"palettes": [...], "looks": [...], "lists": [...], "pages": [...]' as GET .../looks has them."""
    return b",".join(b'"' + k.encode() + b'":[' + b",".join(note(x, pace).short for x in doc.get(k, ())) + b"]" for k in KEYS)


KEYS = ("palettes", "looks", "lists", "pages")
WORD = {"palettes": "Palette", "looks": "Look", "lists": "Cue list", "pages": "Page"}
EMPTY = {"version": 1, "palettes": [], "looks": [], "lists": [], "pages": []}


def lenient(raw, pace=None):
    """A looks.json as it is used: what can't be read is left out. A second one of the same name gets a number."""
    import playback
    out = copy.deepcopy(EMPTY)
    if not isinstance(raw, dict):
        return out
    raw = playback.without_lost(raw)
    for k, one, most in (("palettes", clean_palette, MAX_PALETTES), ("looks", clean_look, MAX_LOOKS),
                         ("lists", playback.clean_list, playback.MAX_LISTS), ("pages", playback.clean_page, playback.MAX_PAGES)):
        for x in raw.get(k) if isinstance(raw.get(k), list) else []:
            if pace is not None and k == "palettes":
                pace()
            try:
                x = one(x, *(["", pace] if k == "looks" else []))
            except (ProjectError, TypeError, ValueError, OverflowError):
                continue
            if len(out[k]) < most and all(x["id"] != y["id"] for y in out[k]):
                names, name, i = {y["name"].casefold() for y in out[k] if y.get("kind") == x.get("kind")}, x["name"], 2
                while x["name"].casefold() in names:
                    x["name"], i = f"{name[:55]} {i}", i + 1
                out[k].append(x)
    return playback.without_lost(out)


def is_default(doc):
    return not any(doc.get(k) for k in KEYS)


def all_of(raw, doc):
    """Is doc (lenient's) everything raw has: no palette or look left out or renamed?"""
    def names(d, k):
        return [(x.get("id"), " ".join(str(x.get("name")).split())) if isinstance(x, dict) else None for x in d.get(k) or []]
    return isinstance(raw, dict) and all(isinstance(raw.get(k) or [], list) and names(raw, k) == names(doc, k) for k in KEYS) \
        and all(len(x.get("cues") or ()) == len(y["cues"]) for x, y in zip(raw.get("lists") or (), doc["lists"]))


def rev_of(x):
    n = _NOTES.get(id(x))
    return n.rev if n is not None and n.x is x else hashlib.blake2b(_json(x), digest_size=6).hexdigest()


def new_id(kind, taken):
    while True:
        i = f"{kind}-{secrets.token_hex(4)}"
        if i not in taken:
            return i


# ------------------------------------------------------------------ what values mean in a room ----
class Room:
    """The project as the programmer sees it: which LEDs an item means, and each fixture's profile, place and ranges.
    data: server.py's (devices with their channels, layout, fixtures); pos: where each strip's LEDs are."""

    def __init__(self, data, pos):
        self.leds, self.heads, k, off = {}, {}, 0, 0
        layout = data.get("layout") if isinstance(data.get("layout"), dict) else {}
        placed = {(t.get("mac"), t.get("output")): t for t in layout.get("tubes") or [] if isinstance(t, dict)}
        own = data.get("fixtures") or []
        prof = {p["id"]: p for p in list(outputs.BUILTIN) + list(own if isinstance(own, list) else own.get("profiles") or [])
                if isinstance(p, dict) and "id" in p}
        for d in data["devices"]:
            for i, n in enumerate(d["strips"], 1):
                n = int(n)
                self.leds[d["mac"], i] = (off, n)
                off += n
                k += 1
            if outputs.is_fixture(d):
                self.heads[d["mac"]] = (d, prof.get(d["fixture"].get("profile")), placed.get((d["mac"], 1)), k - 1)
        self.n, self.pos, self.made, self.place = off, pos, {}, layout.get("room")
        self._floor = self._free = None

    @property
    def floor(self):
        """How far below the ceiling the floor is, as the pages draw it, m."""
        if self._floor is None:
            h = self.place.get("height") if isinstance(self.place, dict) else None
            ok = isinstance(h, (int, float)) and not isinstance(h, bool) and 0.1 <= h <= 100
            self._floor = limits.floor(self, float(h) if ok else limits.ROOM_HEIGHT)
        return self._floor

    def head(self, mac):
        """{"table": the attributes by name, "fx": fixture_view.describe's, "pan", "tilt": its ranges, "at", "mount", "base":
        the values it holds without the programmer, "profile"} or None."""
        if mac not in self.made:
            got = self.heads.get(mac)
            self.made[mac] = self._head(*got) if got is not None else None
        return self.made[mac]

    def _head(self, d, prof, tube, k):
        try:
            fx = outputs.clean_fixture(d["fixture"])
            table = {t["attr"]: t for t in outputs.attr_table(fx["channels"])}
        except (ProjectError, TypeError, ValueError, KeyError):
            return None
        ph = fixture_view.clean_physical((prof or {}).get("physical"), lenient=True)
        vals = fx.get("values") or {}
        at = np.asarray(self.pos[k], float).reshape(-1, 3)[0] if tube is not None and k < len(self.pos) and len(self.pos[k]) else None
        try:
            dims = outputs.goes_dark(fx) if "pan" in table or "tilt" in table else True
        except Exception:                                     # (a profile from before a check: its outputs say what is wrong)
            dims = True
        return {"table": table, "dims": dims, "fx": fixture_view.describe(d, (prof or {}).get("physical")), "physical": ph,
                "pan": tuple(ph.get("pan", fixture_view.PAN)), "tilt": tuple(ph.get("tilt", fixture_view.TILT)),
                "at": None if at is None or not np.isfinite(at).all() else tuple(at.tolist()),
                "mount": (tube or {}).get("mount"), "profile": d["fixture"].get("profile"), "name": d.get("name") or d["mac"],
                "effects": d["fixture"].get("effects") is True, "base": {a: vals.get(a, t["home"]) for a, t in table.items() if t["held"]}}

    def for_effects(self):
        """(macs, places (n, 3), strip numbers) of the heads that effects may aim: graph.Aimer.heads."""
        if self._free is None:
            free = [m for m in self.heads if (h := self.head(m)) is not None and h["effects"] and h["at"] is not None and h["fx"] is not None
                    and any(a in h["table"] for a in MOVES) and Target._follows(h)]
            self._free = free, np.array([self.head(m)["at"] for m in free], float).reshape(-1, 3), [self.heads[m][3] for m in free]
        return self._free

    def refuse(self, mac, attr, v):
        """Why that value isn't sent (a text), or None. (The Patch may hold more than the programmer sets.)"""
        h = self.head(mac)
        t = h["table"].get(attr) if h else None
        if t is None or not t["held"]:
            return "it has no such channel"
        if v > t["max"]:
            return f"it goes to {t['max']} at most"
        return kept_out(t, v)


def kept_out(t, v):
    """Why a value of this attribute (outputs.attr_table's row) is never sent, or None."""
    c = v // 256 if t["fine"] else v
    r = next((r for r in t["ranges"] if r["from"] <= c <= r["to"]), None)
    return f"it is in {REFUSED[r['kind']]}" if r is not None and r["kind"] in REFUSED else None


def with_palettes(it, palettes, room):
    """An item with its palettes' values in place of the ones it was saved with. A palette that is gone, or has nothing for
    this fixture, leaves the item's own."""
    use = it.get("use")
    if not use:
        return it
    it, h = copy.deepcopy(it), room.head(it["mac"])
    vals = dict(it.get("values") or {})
    for kind, pid in use.items():
        p = palettes.get(pid)
        if p is None or p["kind"] != kind:
            continue
        if kind == "color":
            it["color"] = p["color"]
        elif "aim" in p:
            it["aim"] = p["aim"]
            vals = {a: v for a, v in vals.items() if a not in MOVES}
        else:
            got = p["fixtures"].get(it["mac"]) if kind == "position" else p["profiles"].get(h["profile"]) if h else None
            if got:
                vals.update(got)
                if kind == "position":
                    it.pop("aim", None)
    it["values"] = vals
    return it


class Target:
    """What a list of items comes to: paint (keep, add: frame * keep + add per LED) or None, held {mac: {attribute: value}},
    heads {mac: {"pan", "tilt", "beam" (degrees), "ok", "off"}}, lost: items without a light, and refused values."""

    def __init__(self, room, items, palettes=None, pace=None, seen=None):
        self.n, self.held, self.heads, self.lost, self.at = room.n, {}, {}, [], {}
        rgbs, lvls, painted = np.full((room.n, 3), np.nan), np.full((room.n, 1), np.nan), False      # (nan: nothing set there)
        palettes, busy, seen = palettes or {}, 0, seen if seen is not None else {}
        self.tracks = {}                                      # mac -> (its aim, which of how many on that path): tracks.Crew
        laps = {}
        for own in items:
            it = with_palettes(own, palettes, room)
            if isinstance(it.get("aim"), dict):
                laps.setdefault(tracks.key_of(it["aim"]), []).append(it["mac"])
        laps = {k: {m: i for i, m in enumerate(dict.fromkeys(v))} for k, v in laps.items()}
        for own in items:
            it = with_palettes(own, palettes, room)
            place = room.leds.get((it["mac"], it["output"]))
            if place is None:
                self.lost.append({"mac": it["mac"], "why": "it isn't in the project any more"})
                continue
            off, n = place
            a, b = min(it.get("from", 0), n), min(it.get("to", n), n)
            lvl, col = it.get("level"), it.get("color")
            if (lvl is not None or col is not None) and b > a:
                s, painted = slice(off + a, off + b), True
                if col is not None:
                    rgbs[s] = [int(col[i:i + 2], 16) / 255 for i in (1, 3, 5)]
                if lvl is not None:
                    lvls[s] = lvl
            if it.get("values") or it.get("aim") is not None:
                busy += self._hold(room, own, it, seen, laps)
                if pace is not None and busy >= 12:           # (512 heads take a tenth of a second: not in one go)
                    pace()
                    busy = 0
        self.paint = None
        if painted:
            none, lvl = np.isnan(rgbs[:, :1]), np.where(np.isnan(lvls), 1.0, lvls)
            self.paint = np.where(none, lvl, 0.0), np.where(none, 0.0, rgbs * lvl)

    def _hold(self, room, own, it, seen, laps):
        mac, h = it["mac"], room.head(it["mac"])
        if h is None or it["output"] != 1:
            self.lost.append({"mac": mac, "why": "it isn't a DMX fixture"})
            return 0
        vals, solved = {}, 0
        for a, v in (it.get("values") or {}).items():
            why = room.refuse(mac, a, v)
            if why is None:
                vals[a] = v
            else:
                self.lost.append({"mac": mac, "attr": a, "why": why})
        old = self.held.get(mac, {})
        now, moving = {**h["base"], **old, **vals}, None
        if isinstance(it.get("aim"), dict):                   # (it moves: here is where it begins)
            lap = laps[tracks.key_of(it["aim"])]
            moving = it["aim"], lap[mac], len(lap)
            it = {**it, "aim": tracks.start(*moving, room.floor)}
        told = {"ok": True, "off": 0.0}
        if it.get("aim") is not None:
            if h["at"] is None or h["fx"] is None or not (MOVES[0] in h["table"] or MOVES[1] in h["table"]):
                self.lost.append({"mac": mac, "attr": "aim", "why": "it has no place in the room" if h["at"] is None else
                                  "it can't turn" if h["fx"] is not None else "it has several light cells, and only heads with one can aim so far"})
            else:
                # without "at" the flag says which answer; with it the nearest, or the other one when flip was just pressed
                turned = bool(own.get("turn")) if own.get("at") else bool(it.get("flip"))
                key = (mac, *it["aim"], turned, *(own.get("at") or ()))
                got = seen.get(key)
                if got is None:
                    start = own.get("at") or [self._deg(h, a, now) or 0.0 for a in MOVES]
                    # the answer whose values may be sent: else the head's other one, else none
                    for flip in (turned, not turned):
                        got = fixture_pose.aim(h["fx"], h["mount"], h["at"], it["aim"], pan=h["pan"], tilt=h["tilt"], now=tuple(start), flip=flip)
                        got["send"] = {a: fixture_pose.to_value(got[a], h[a], h["table"][a]["max"]) for a in MOVES if got[a] is not None}
                        got["why"] = next(((a, w) for a, v in got["send"].items() if (w := room.refuse(mac, a, v))), None)
                        if got["why"] is None:
                            break
                    solved = 1
                if got["why"] is None:
                    told = {"ok": got["ok"], "off": round(got["off"], 3)}
                    at = self.at[_key(own)] = [round(got[a] or 0.0, 4) for a in MOVES]
                    seen[(*key[:4], False, *at)] = got
                    vals.update(got["send"])
                    if moving is not None and not self._follows(h):
                        self.lost.append({"mac": mac, "attr": "aim", "why": "part of its pan or tilt is never sent (a reset), so it stays at the start"})
                    elif moving is not None:
                        self.tracks[mac] = moving
                else:
                    told = {"ok": False, "off": round(got["off"], 3)}
                    self.lost.append({"mac": mac, "attr": got["why"][0], "why": got["why"][1]})
                seen[key] = got
        if any(a in vals for a in MOVES) and self.tracks.get(mac) is not moving:
            self.tracks.pop(mac, None)                        # (a later item of the same head aims elsewhere)
        if vals or not told["ok"]:
            self.held[mac] = {**old, **vals}
            self.heads[mac] = {**self.heads.get(mac, {}), **degrees(h, {**now, **vals}), **told}
        return solved

    @staticmethod
    def _follows(h):
        return not any(r["kind"] in REFUSED for a in MOVES if a in h["table"] for r in h["table"][a]["ranges"])

    @staticmethod
    def _deg(h, a, vals):
        t = h["table"].get(a)
        return None if t is None else fixture_pose.to_degrees(vals.get(a, t["home"]), h[a], t["max"])


def degrees(h, vals):
    """A fixture's pan, tilt and beam (degrees) at these values, for the 3D view."""
    out = {a: round(d, 2) for a in MOVES if (d := Target._deg(h, a, vals)) is not None}
    z, t = h["physical"].get("zoom"), h["table"].get("zoom")
    if z and t is not None and "zoom" in vals:
        out["beam"] = round(fixture_pose.to_degrees(vals["zoom"], z, t["max"]), 2)
    return out


# ------------------------------------------------------------------ level and colour: the render thread ----
class Paint:
    """frame * keep + add, per LED. A new target fades in from what shows now: a blend of the two frames, whatever plays.
    LEDs whose goal is the same as before stay on their way: each has a start and a duration of its own."""

    def __init__(self):
        self.next, self.now, self.to, self.t, self.gate = None, None, None, 0.0, 0.0
        self.start = self.dur = None             # (n, 1): seconds of self.t
        self.end = 0.0                           # when the last one has arrived
        self.dropped = False                     # the strips weren't as many as the target's: Desk makes it again

    def set(self, target, fade):
        """target: (keep, add), or None: nothing (what plays shows again). Any thread."""
        self.next = (target, max(0.0, float(fade)))

    def draw(self, frames, dt, active):
        """-> (the frames, does it still do anything). active: false while the lights are off (or a show plays over a look)."""
        nxt = self.next
        n = sum(len(f) for f in frames)
        if nxt is not None:
            self.next = None if self.next is nxt else self.next
            self._take(nxt[0], nxt[1], n)
        if self.to is None or len(self.to[0]) != n:
            self.dropped = self.dropped or self.to is not None and not self.ends
            self.to = None
            return frames, self.next is not None
        self.t += max(0.0, dt)
        step = max(0.0, dt) / GATE
        self.gate = min(1.0, self.gate + step) if active else max(0.0, self.gate - step)
        if self.ends and self.t >= self.end:
            self.to = None
            return frames, self.next is not None
        if self.gate <= 0:
            return frames, True
        keep, add = self._at()
        if self.gate < 1:
            keep, add = 1 + (keep - 1) * self.gate, add * self.gate
        flat = np.concatenate([np.asarray(f, float) for f in frames]) * keep + add
        out, k = [], 0
        for f in frames:
            out.append(flat[k:k + len(f)])
            k += len(f)
        return out, True

    ends = False

    def _take(self, target, dur, n):
        """The render thread: this is the goal from now on, for a picture of n LEDs."""
        if target is not None and len(target[0]) != n:        # (the strips are changing: Desk makes it again)
            target, self.dropped = None, True
        nothing = np.ones((n, 1)), np.zeros((n, 3))
        to = target or nothing
        if self.to is None or len(self.to[0]) != n:
            self.now, self.t = nothing, 0.0
            self.start, self.dur = np.zeros((n, 1)), np.full((n, 1), dur)
        else:
            here = self._at()
            same = (self.to[0] == to[0]).all(1, keepdims=True) & (self.to[1] == to[1]).all(1, keepdims=True)
            if target is None:                                # (a stop is over when it says, also where a slow cue was on its way to nothing)
                same &= self.start + self.dur <= self.t + dur
            self.now = tuple(np.where(same, a, b) for a, b in zip(self.now, here))
            self.start, self.dur = np.where(same, self.start, self.t), np.where(same, self.dur, dur)
        self.to, self.ends = to, target is None
        self.end = float((self.start + self.dur).max()) if n else 0.0

    def _at(self):
        if self.t >= self.end:
            return self.to
        k = np.clip((self.t - self.start) / np.maximum(self.dur, 1e-9), 0.0, 1.0)
        return tuple(a + (b - a) * k for a, b in zip(self.now, self.to))


# ------------------------------------------------------------------ held attributes: the outputs thread ----
class Moves:
    """The values that stand in for the fixtures' own, each on its way from where it was. Never changed once made: the
    next one starts from at(). ways: {(mac, attribute): (from, to, does it move over the fade, does it end at the Patch's
    own value, when it begins, for how long)}. ahead: ahead.Ahead, which lies over them, or None; goals: where its heads go
    (these two may be replaced); took: the heads that begin here where it had them; asked: [ahead.Ask]."""
    ahead = goals = None

    def __init__(self, ways, crew=None, ahead=None, goals=None, took=(), asked=()):
        self.ahead, self.goals, self.took, self.asked = ahead, goals, took, asked
        self.ways, self.crew = ways, crew        # (crew: tracks.Crew, the heads whose pan and tilt move by themselves)
        self.end = max((w[4] + w[5] for w in ways.values()), default=0.0)      # when the last one has arrived
        self.fault = None
        self.made = {}                           # a plan's id -> (the plan, per batch: [(attribute, rows, from, to, moves)])

    @staticmethod
    def _value(w, now):
        a, b, moves, _back, t0, dur = w
        return (b if t0 <= now + 0.05 else a) if not moves else b if now >= t0 + dur else a + (b - a) * max(0.0, now - t0) / dur

    def at(self, now):
        out = {key: self._value(w, now) for key, w in self.ways.items()}
        if self.crew is not None:
            for mac, k in self.crew.macs.items():
                for a, attr in enumerate(MOVES):
                    if (mac, attr) in out and (v := self.crew.value(k, a)) is not None:
                        out[mac, attr] = v
        return out

    def still(self, now):
        """Does nothing move now?"""
        return now >= self.end and (self.crew is None or self.crew.still(now)) and (self.ahead is None or now - self.ahead.moved > 0.1)

    def done(self, now):
        """Nothing moves any more, and nothing is held either."""
        return now >= self.end and self.crew is None and self.ahead is None and all(w[3] for w in self.ways.values())

    def _compile(self, plan):
        got = self.made.get(id(plan))
        if got is not None and got[0] is plan:
            return got[1]
        by = {}
        for (mac, a), w in self.ways.items():
            by.setdefault(mac, []).append((a, w))
        out = []
        for b in plan.batches:
            attrs = {}
            for r, macs in enumerate(b["twins"]):
                for m in macs:
                    for a, w in by.get(m, ()):
                        t = b["fx"].table.get(a)
                        if t is not None and t["held"] and not self._stale(t, w):
                            attrs.setdefault(a, {})[r] = w
            out.append([(a, np.fromiter(rows, np.intp), np.array([w[0] for w in rows.values()], float), np.array([w[1] for w in rows.values()], float),
                         np.array([w[2] for w in rows.values()], bool), np.array([w[4] for w in rows.values()], float),
                         np.array([max(w[5], 1e-9) for w in rows.values()], float), b["fx"].table[a]["max"]) for a, rows in attrs.items()] or None)
        steered = []
        for b in plan.batches:                   # per batch: [(the bytes' places, rows, the crew's rows, which axis, a, b, top)]
            pairs = [(r, self.crew.macs[m]) for r, macs in enumerate(b["twins"]) for m in macs if m in self.crew.macs] if self.crew is not None else []
            rows, ks = np.array([p[0] for p in pairs], np.intp), np.array([p[1] for p in pairs], np.intp)
            steered.append([(b["fx"].pos[(attr, False)], b["fx"].pos[(attr, True)] if b["fx"].table[attr]["fine"] else None, rows, ks, a,
                             self.crew.pair[ks, a, 0], self.crew.pair[ks, a, 1], b["fx"].table[attr]["max"])
                            for a, attr in enumerate(MOVES) if attr in b["fx"].table and not any(r["kind"] in REFUSED for r in b["fx"].table[attr]["ranges"])]
                           if pairs else None)
        self.made = {id(plan): (plan, out, {}, steered)}
        return out

    @staticmethod
    def _stale(t, w):
        """The profile has changed since, and the value now means something that is never sent (Desk.tick makes new ones)."""
        if not any(r["kind"] in REFUSED for r in t["ranges"]):
            return False
        return bool(w[2] or w[1] > t["max"] or kept_out(t, int(w[1])))       # (above max: its fine channel is gone)

    def base(self, plan, i, now):
        """Batch i's base (every row's channels before the effect) with these values in it. A fault here must never stop
        the outputs: then the fixtures' own values go out."""
        try:
            return self._base(plan, i, now)
        except Exception as e:
            self.fault = repr(e)                 # (Desk.tick logs it)
            return plan.batches[i]["base"]

    def _base(self, plan, i, now):
        b, todo = plan.batches[i], self._compile(plan)[i]
        steered = self.made[id(plan)][3][i]
        if steered is not None:
            out = self._held(b, todo or (), now)
            try:
                return self._steer(out, steered, now)
            except Exception as e:                        # (then they stay where their movement begins)
                self.fault = repr(e)
                return out
        if todo is None:
            return b["base"]
        still, ready = now >= self.end, self.made[id(plan)][2]
        if still and i in ready:                 # (nothing moves: made once)
            return ready[i]
        out = self._held(b, todo, now)
        if still:
            ready[i] = out
        return out

    def _steer(self, out, steered, now):
        pos = self.crew.step(now)
        for at, fine, rows, ks, a, lo, hi, top in steered:
            with np.errstate(divide="ignore", invalid="ignore"):
                v = np.where(hi == lo, 0.0, (pos[ks, a] - lo) / (hi - lo))
            v = np.clip(np.rint(v * top), 0, top).astype(np.int64)
            out[rows, at] = v >> 8 if fine is not None else v
            if fine is not None:
                out[rows, fine] = v & 255
        return out

    @staticmethod
    def _held(b, todo, now):
        out = b["base"].copy()
        for a, rows, frm, to, moves, t0, dur, top in todo:
            k = np.where(moves, np.clip((now - t0) / dur, 0.0, 1.0), t0 <= now + 0.05)
            v = np.clip(np.rint(frm + (to - frm) * k), 0, top).astype(np.int64)
            fx = b["fx"]
            if fx.table[a]["fine"]:
                out[rows, fx.pos[(a, False)]] = v >> 8
                out[rows, fx.pos[(a, True)]] = v & 255
            else:
                out[rows, fx.pos[(a, False)]] = v
        return out


# ------------------------------------------------------------------ the desk ----
class Desk:
    """The programmers of all projects, and what the one on the lights sends. engine: a function -> the Engine; room:
    server.py's (project id) -> (its data, its strips' positions)."""

    def __init__(self, engine, room, log=print, clock=time.monotonic):
        self.get_engine, self.read, self.log, self.clock = engine, room, log, clock
        self.lock = threading.RLock()            # the programmers and what is on the lights; never held by the render thread
        self.desks, self.rev, self.looks_rev = {}, 1, 1       # (looks_rev: saves of palettes and looks, for the pages)
        self.live = None                         # the project whose programmer is on the lights
        self.shown = {}                          # "look" (all playbacks together) | "desk" -> the Target on the lights
        import playback
        self.player = playback.Player(self)
        self.rooms, self.base, self.on = {}, None, None
        self.moved_at, self._heads = 0.0, None
        self.made, self.made_lock = {}, threading.Lock()       # id(items) -> (items, room, document, Target), the last used last
        self._err = -99.0
        self.drafts = {}                         # the editor's pages: client -> (Room, tracks.Crew, when)
        self.aiming = False                      # does the effect on the lights aim heads (graph.py's node Aim)?
        self.named = None, None, None            # (project, the look on its lights, that look's name), as last put there
        self.ask, self.turns, self.no_ahead = None, {}, None   # (what look_ahead() is to work out; key -> (cue, a number of its own, when it has faded in); a room it went wrong in)

    # -- the values
    def _desk(self, pid):
        return self.desks.get(pid) or {"items": [], "fade": FADE, "by": None, "at": None}

    def room(self, pid):
        """(Room, project data, solved aims), made once for a state of the devices, the fixtures and the layout. Another file that is
        saved (a control, a group) leaves the Room, and with it every Target that was worked out."""
        data, pos = self.read(pid)
        got = self.rooms.get(pid)
        if got is None or got[0] is not data:
            if got is not None and all(got[0].get(k) == data.get(k) for k in ("devices", "fixtures", "layout")):
                self.rooms[pid] = got = (data, *got[1:])
                return got[1], data, got[2]
            if len(self.rooms) > 8:
                self.rooms.clear()
            got = self.rooms[pid] = (data, Room(data, pos), {})
        return got[1], data, got[2]

    def palettes(self, pid):
        return {p["id"]: p for p in self.get_engine().store.looks(pid)["palettes"]}

    KEPT, SOLVED = 48, 60000                 # Targets kept (16 play, 16 come next, a page of 8, the programmer); aims kept per room

    def target(self, pid, items, given=None):
        """The Target of a list of items (never changed once made). given: (room, solved aims, document), else as they are now."""
        room, seen, doc = given or self.given(pid)
        t = self.has(items, room, doc)
        if t is not None:
            return t
        if len(seen) > self.SOLVED:
            seen.clear()
        return self._made(items, room, doc, Target(room, items, {p["id"]: p for p in doc["palettes"]}, self.get_engine().store.pace, seen))

    def given(self, pid):
        room, _data, seen = self.room(pid)
        return room, seen, self.get_engine().store.looks(pid)

    def has(self, items, room, doc):
        """The Target made of these items before, if the room and the palettes are as they were then."""
        with self.made_lock:
            got = self.made.get(id(items))
            if got is None or got[0] is not items or got[1] is not room or got[2] is not doc and got[2]["palettes"] != doc["palettes"]:
                return None
            del self.made[id(items)]
            self.made[id(items)] = (items, room, doc, got[3])
            return got[3]

    def _made(self, items, room, doc, t):
        with self.made_lock:
            self.made.pop(id(items), None)
            self.made[id(items)] = (items, room, doc, t)
            while len(self.made) > self.KEPT:
                del self.made[next(iter(self.made))]
        return t

    def set(self, pid, body, by=None, check=None):
        """{"set": [{"mac", "output"?, "from"?, "to"?, and what to change: "level", "color", "values", "aim", "flip", "use"}],
        "fade"?}: null takes a value away. Changes from several people merge: only the values named here change.
        {"put": [items as state() gave them], "rev"}: exactly those at their places (only a place: nothing there), the last
        one of a strip on top, if nobody
        has changed the programmer since: undo. check(): called when nobody can put it on the lights meanwhile; it may raise."""
        raw, put = body.get("set") or [], clean_put(body.get("put") or [])
        if not isinstance(raw, list) or len(raw) > MAX_ITEMS:
            raise ProjectError(f"set must be a list of at most {MAX_ITEMS} items.")
        fade = _fade(body["fade"]) if body.get("fade") is not None else None
        room, _data, _seen = self.room(pid)
        with self.lock:
            if check is not None:
                check()
            desk = self._desk(pid)
            if put and body.get("rev") != self.items_rev(desk):
                raise Refused("Someone changed the programmer just now, so this can't be undone.")
            items = {_key(it): it for it in desk["items"]}
            pal = self.palettes(pid) if any("use" in it for it in put) else None
            if pal is not None and any(p not in pal and p not in items.get(_key(it), {}).get("use", {}).values()
                                       for it in put for p in it.get("use", {}).values()):
                raise Refused("A palette it used is gone, so this can't be undone.")
            for it in put:
                if it.get("to", 0) > room.leds.get((it["mac"], it["output"]), (0, -1))[1]:
                    continue                                  # (that light is gone, or has fewer LEDs now)
                items.pop(_key(it), None)
                if not _empty(it):
                    items[_key(it)] = it
            for i, x in enumerate(raw, 1):
                what = f"Item {i}"
                mac, out, a, b = _place(x, what)
                place = room.leds.get((mac, out))
                if place is None:
                    raise ProjectError(f"{what}: the project has no such light.")
                if a is not None and b > place[1]:
                    raise ProjectError(f"{what}: that strip has {place[1]} LEDs.")
                if (a, b) == (0, place[1]):
                    a = b = None                              # (the whole strip has one name)
                k = (mac, out, a, b)
                old = items.pop(k, None) or {"mac": mac, "output": out, **({"from": a, "to": b} if a is not None else {})}
                it = change(old, x, what)
                if raw_values := x.get("values"):
                    for attr, v in raw_values.items():
                        why = room.refuse(mac, attr, v) if v is not None else None
                        if why:
                            raise ProjectError(f"{(room.head(mac) or {}).get('name', mac)}: {outputs.ATTR_LABELS.get(attr, attr)} {v} can't be set: {why}.")
                if x.get("use"):
                    pal = pal if pal is not None else self.palettes(pid)
                    for kind in x["use"]:                     # (only what is asked for now)
                        p = it.get("use", {}).get(kind)
                        if p is not None and (p not in pal or pal[p]["kind"] != kind):
                            raise ProjectError(f"{what}: there is no such {kind} palette.")
                if not _empty(it):
                    items[k] = it                             # (last: the newest change of a strip is on top)
            if len(items) > MAX_ITEMS:
                raise ProjectError(f"The programmer holds at most {MAX_ITEMS} items.")
            new = self._from_here(pid, desk, list(items.values()))
            given = self.given(pid)
            t = self.target(pid, new, given)                  # (where each aim ends: the next one starts there)
            new = [{k: v for k, v in {**it, "at": t.at.get(_key(it), it.get("at"))}.items() if v is not None and k != "turn"}
                   if _key(it) in t.at or "turn" in it else it for it in new]
            self._made(new, given[0], given[2], t)      # (it comes to the same)
            mine = self._keep(pid, {**desk, "items": new, **({"fade": fade} if fade is not None else {})}, by)
        self.refresh(pid)
        return self.state(pid, mine)

    def _from_here(self, pid, desk, items):
        """A head that aims for the first time starts from where it stands: as the programmer or the look on the lights has it."""
        fresh = [it for it in items if "at" not in it and it["output"] == 1 and ("aim" in it or "position" in it.get("use", {}))]
        if not fresh:
            return items
        under, own = self.shown.get("look") if pid == self.get_engine().project else None, self.target(pid, desk["items"]).heads
        out = {}
        for it in fresh:
            h = {**(under.heads.get(it["mac"], {}) if under is not None else {}), **own.get(it["mac"], {})}
            if all(h.get(a) is not None for a in MOVES):
                out[_key(it)] = {**it, "at": [h[a] for a in MOVES]}
        return [out.get(_key(it), it) for it in items]

    def _keep(self, pid, desk, by):
        """-> the desk made: the answer to a change says what that change made, not what came just after it (undo)."""
        self.desks[pid] = desk = {**desk, "by": by, "at": time.time()}
        self.rev += 1
        return desk

    def clear(self, pid, places=None, rev=None, by=None):
        """All of it (rev: what was read, so nobody else's work goes with it), or the items of some places (rev: if given)."""
        self.room(pid)                                        # (is there such a project?)
        with self.lock:
            desk = self._desk(pid)
            if (places is None or rev is not None) and rev != self.items_rev(desk):
                raise Refused("Someone changed the programmer just now. Look at it, then try again.")
            if places is None:
                items = []
            else:
                if not isinstance(places, list) or len(places) > MAX_ITEMS:
                    raise ProjectError(f"items must be a list of at most {MAX_ITEMS} places.")
                gone = {_place(x, "A place") for x in places}
                items = [it for it in desk["items"] if _key(it) not in gone]
            mine = self._keep(pid, {**desk, "items": items}, by)
        self.refresh(pid)
        return self.state(pid, mine)

    def set_live(self, pid, on, by=None):
        """On the lights, or Blind."""
        e = self.get_engine()
        with self.lock:
            if on and pid != e.project:
                raise Refused("Put the project on the lights first: the programmer goes where the project is.")
            if not on and self.live != pid:
                return self.state(pid)
            self.live = pid if on else None
            self.rev += 1
        if on and hasattr(e, "picked"):
            e.picked()                                        # (a recording that waits doesn't take over from this)
        self.refresh(pid)
        e._bump("put the programmer on the lights" if on else "took the programmer off the lights", by, save=False)
        return self.state(pid)

    # -- looks and palettes
    def play(self, pid, lid, by=None, fade=None):
        """A look on the lights, or none (lid None)."""
        e = self.get_engine()
        self.room(pid)                                        # (is there such a project?)
        if pid != e.project and lid is not None:
            raise Refused("Put the project on the lights first.")
        look = None
        if lid is not None:
            look = next((x for x in e.store.looks(pid)["looks"] if x["id"] == lid), None)
            if look is None:
                raise ProjectError("There is no such look.")
        fade = _fade(fade) if fade is not None else look["fade"] if look else None
        with self.lock:
            import playback
            was, plays = e.look_on.get(pid), e.plays.get(pid) or ()
            if lid is not None and was is None and len(plays) >= playback.MAX_PLAYS:
                raise ProjectError(f"At most {playback.MAX_PLAYS} cue lists and looks can play at once. Stop one first.")
            on = {k: v for k, v in e.look_on.items() if k != pid}
            e.look_on = {**on, pid: lid} if lid is not None else on
            self.rev += 1
        self.refresh(pid, look_fade=fade, key="look")
        if lid != was:
            e._bump(f"played the look {look['name']}" if look else "stopped the look", by)
        return self.state(pid)

    def load(self, pid, items, by=None, only=False, rev=None):
        """A look's items into the programmer, over what it holds, or (only) in place of it. rev: what was read, if given."""
        with self.lock:
            desk = self._desk(pid)
            if rev is not None and rev != self.items_rev(desk):
                raise Refused("Someone changed the programmer just now. Look at it, then try again.")
            now = {} if only else {_key(it): it for it in desk["items"]}
            for it in copy.deepcopy(items):
                now.pop(_key(it), None)
                now[_key(it)] = it
            if len(now) > MAX_ITEMS:
                raise ProjectError(f"The programmer holds at most {MAX_ITEMS} items.")
            mine = self._keep(pid, {**desk, "items": list(now.values())}, by)
        self.refresh(pid)
        return self.state(pid, mine)

    def let_go(self, pid, palette, save, change):
        """save(pid, change) deletes a palette: what used it, looks and the programmer, keeps its value of now."""
        with self.lock:
            room, _data, _seen = self.room(pid)
            pal, pace = self.palettes(pid), self.get_engine().store.pace

            def uses(items):
                return any(palette in it.get("use", {}).values() for it in items)

            def keep(items):
                pace()
                out = []
                for it in items:
                    if palette in it.get("use", {}).values():
                        was = it
                        it = with_palettes({**it, "use": {k: v for k, v in it["use"].items() if v == palette}}, pal, room) | \
                            {"use": {k: v for k, v in it["use"].items() if v != palette}}
                        if _empty({k: v for k, v in it.items() if v != {}}):
                            it = was                          # (it had nothing for this fixture: a name that means nothing)
                    out.append({k: v for k, v in it.items() if v != {}})
                return out

            def both(doc):
                doc = change(doc)
                for x in doc["looks"]:
                    if uses(x["items"]):                      # (the others stay the same object, so they aren't checked again)
                        x["items"] = keep(x["items"])
                return doc
            save(pid, both)
            desk = self._desk(pid)
            if uses(desk["items"]):
                self.desks[pid] = {**desk, "items": keep(desk["items"])}
                self.rev += 1

    def record(self, pid):
        """The programmer's items as a look keeps them: with the palettes' values of now, and each aim's answer."""
        desk = self._desk(pid)
        room, _data, _seen = self.room(pid)
        t, pal = self.target(pid, desk["items"]), self.palettes(pid)
        out = []
        for it in desk["items"]:
            new = with_palettes(it, pal, room)
            if "aim" in new and _key(it) in t.at:
                new = {**new, "at": t.at[_key(it)]}
            out.append({k: v for k, v in new.items() if v != {}})
        if not out:
            raise ProjectError("The programmer is empty: set something first.")
        return clean_items(out)

    def keep(self, pid, save):
        """What the programmer holds becomes the fixtures' own: save([{"mac", "values"}]). On the lights in Blind too, so
        the heads move there from where they are, as in any other change."""
        held = self.target(pid, self._desk(pid)["items"]).held
        held = {m: v for m, v in held.items() if v}
        if not held:
            raise ProjectError("The programmer holds no pan, tilt or other fixture values.")
        e = self.get_engine()
        if pid == e.project:
            with self.lock:
                room, now, old = self.room(pid)[0], self.clock(), e.moves
                ways = dict(old.ways) if old is not None else {}
                for m, vals in held.items():
                    for a in vals:
                        if (m, a) not in ways and a in room.head(m)["base"]:
                            v = float(room.head(m)["base"][a])
                            ways[m, a] = (v, v, False, False, now, 0.0)
                unseen = old is not None and old.ahead is not None and old.ahead.seen is not old
                e.set_moves(Moves(ways, None, old and old.ahead, old and old.goals, *((old.took, old.asked) if unseen else ())))
        fade = self._desk(pid)["fade"]
        try:
            return save([{"mac": m, "values": v} for m, v in held.items()])
        finally:
            self.refresh(pid, move=fade)

    # -- on the lights
    def busy(self):
        e = self.get_engine()
        return bool(self.shown) or self.live is not None or bool(e.plays.get(e.project)) or e.moves is not None or e.aims is not None

    def left(self):
        """Another project goes on the lights (the engine's switch, under its lock): Blind, and nothing of the old one."""
        self.live, self.shown, self.on, self.base, self.ask, self.turns = None, {}, None, None, None, {}
        self.player.left()
        self.rev += 1

    def forget(self, pid):
        """A project was deleted."""
        with self.lock:
            self.desks.pop(pid, None)
            self.rooms.pop(pid, None)
            e = self.get_engine()
            if pid in e.plays:
                e.plays = {k: v for k, v in e.plays.items() if k != pid}
            self.player.forget(pid)

    def tick(self):
        """Once a second (the engine's), and after a start: the room may have changed, or a look is still to come."""
        e = self.get_engine()
        try:
            self.player.look_again(e.project)
        except Exception as err:
            if self.clock() - self._err > 60:
                self._err = self.clock()
                self.log(f"! playback: {err!r}")
        if not self.busy():
            return
        if e.moves is not None and e.moves.ahead is not None:
            self._ahead_done(e)
        if e.moves is not None and e.moves.done(self.clock()):
            with self.lock:
                if e.moves is not None and e.moves.done(self.clock()):
                    e.set_moves(None)
        try:
            if e.moves is not None and e.moves.fault:
                raise RuntimeError(f"the fixtures' values: {e.moves.fault}")
            room = self.room(e.project)[0]
            if self.on != (e.project, room) or self.aiming != (e.aims is not None):
                was = self.named
                self.refresh(e.project)
                if self.named != was:
                    e._bump(save=False)
        except Exception as err:
            if self.clock() - self._err > 60:
                self._err = self.clock()
                self.log(f"! programmer: {err!r}")

    def refresh(self, pid, look_fade=None, move=None, key=None):
        """What is on the lights follows the programmers, the playbacks, the palettes and the room. Only for that project.
        look_fade: how fast the playback `key` gets there (or goes, if it isn't there any more). key None: nobody pressed anything."""
        e = self.get_engine()
        if pid != e.project:
            return
        given = self.given(pid)                                   # (read once: it asks the disk)
        room, _solved, doc = given
        plays, kept = e.plays.get(pid) or [], self.desks.get(pid)
        desk, live = self._desk(pid), self.live == pid
        new, rows = {}, self.player.rows(doc, plays)
        for r in rows:
            r["target"] = self.target(pid, r["look"]["items"], given)
        if rows:
            new["look"] = self.player.together(rows)
        if live and desk["items"]:
            new["desk"] = self.target(pid, desk["items"], given)
        pressed, key = key, key or "look"
        with self.lock:
            if pid != e.project or live != (self.live == pid) or live and kept is not self.desks.get(pid) \
                    or self.player.same(plays) != self.player.same(e.plays.get(pid)) or doc is not e.store.looks(pid):
                return                                        # (changed meanwhile: that change makes its own, after this)
            mine = next((r["fade"] for r in rows if r["play"]["key"] == key), FADE)
            fade, soft = {"look": look_fade if look_fade is not None else mine, "desk": desk["fade"]}, PAINT_FADE if e.calm is not False else 0.0
            dark, may, jobs = self._may(e, room, rows, desk["items"] if live else (), doc, look_fade)
            how = move if move is not None else look_fade if look_fade is not None else fade["desk"] if live or "desk" in self.shown else fade["look"]
            if dark is not None:                              # (first, so that no head is lit before its cue has taken it over)
                self._move(e, room, new, how, dark, may, ([new["desk"]] if "desk" in new else []) + [r["target"] for r in rows if r["play"]["level"] > 0][::-1],
                           {dark.heads[k][0]: start for _r, free, _turn, start in jobs for k in np.flatnonzero(free).tolist()},
                           [(r["list"]["id"], r["cue"]["id"]) for r in rows if r["list"] is not None and r["play"]["level"] > 0])
                self.ask = (dark, e.moves, jobs, doc) if jobs else None
            if rows or "look" in self.shown:
                level = {p["key"]: p["level"] for p in e.plays.get(pid) or ()}
                gone, self.player.gone = {key: fade["look"], **self.player.gone}, {}
                e.set_stack([(r["play"]["key"], r["target"].paint, max(fade["look"] if r["play"]["key"] == key else r["fade"], soft),
                              level[r["play"]["key"]], r["mix"]) for r in rows], max(FADE, soft), {k: max(f, soft) for k, f in gone.items()}, pressed)
            if len(rows) < len(plays):                        # (what it played is gone, here or while another project was on: so is the playback)
                there = {r["play"]["key"] for r in rows}
                self.player._put(e, pid, [p for p in e.plays.get(pid) or () if p["key"] in there])
            for k in ("desk",):
                a, b = self.shown.get(k), new.get(k)
                pa, pb = a.paint if a else None, b.paint if b else None
                if pa is None and pb is None or (pa is not None and pb is not None and self.on == (pid, room)
                                                 and np.array_equal(pa[0], pb[0]) and np.array_equal(pa[1], pb[1])):
                    continue
                e.set_paint(k, pb, max(fade[k], PAINT_FADE if e.calm is not False else 0.0))
            if dark is None:
                self._move(e, room, new, how)
            one = next((r["look"] for r in rows if r["play"]["key"] == "look"), None)
            self.shown, self.on, self.named = new, (pid, room), (pid, one and one["id"], one and one["name"])
            self.player.arm(pid, rows)

    def _may(self, e, room, rows, hand, doc, fade):
        """Which heads may go ahead in the dark (ahead.py): those that a list with "ahead" plays and leaves dark, and that nobody else
        says anything about. fade: the cue's, if not its own. -> (Ahead or None: it isn't in use, those heads, [(row, those of its
        heads, the number of its turn, when its cue has faded in)], the top one first)."""
        old = e.moves.ahead if e.moves is not None else None
        on = [r for r in rows if r["play"]["level"] > 0]
        lists = [r for r in on if r["list"] is not None and r["list"].get("ahead")] if self.no_ahead is not room else []
        if not lists and old is None:
            return None, None, None
        a = old if old is not None and old.room is room else ahead.Ahead(room, lambda: self.get_engine().calm is not False, old)
        said = [a.lights(r["look"]["items"], doc["palettes"]) for r in on]
        mine, jobs, may = a.rows([it["mac"] for it in hand]), [], np.zeros(len(a.heads), bool)
        for r in reversed(lists):
            i, key, cue = on.index(r), r["play"]["key"], r["play"]["cue"]
            free = ~said[i][0] & ~mine
            for j, s in enumerate(said):
                free &= ~s[1] | (j == i)
            if self.turns.get(key, (None,))[0] != cue:
                self.turns[key] = cue, max((t[1] for t in self.turns.values()), default=0) + 1, \
                    self.clock() + max(r["fade"] if fade is None else fade, PAINT_FADE if "look" in self.shown else GATE)
            jobs.append((r, free, *self.turns[key][1:]))
            may |= free
        for key in [k for k in self.turns if all(r["play"]["key"] != k for r in lists)]:
            self.turns[key] = None, *self.turns[key][1:]      # (started again: another turn)
        return a, may, jobs

    def look_ahead(self):
        """Where the heads that may go ahead go: each to the next cue of its list that lights it. A step of the playback thread's, which
        looks for one cue at a time. -> is there more to do"""
        ask = self.ask
        if ask is None:
            return False
        a, moves, jobs, doc = ask
        g, looks, pal = a.nowhere(), {x["id"]: x for x in doc["looks"]}, doc["palettes"]
        steer = moves.crew.steer if moves.crew is not None else {}
        for r, free, turn, start in jobs:
            lst, left = r["list"], free & ~g.has
            at = lst["cues"].index(r["cue"])
            for cue in lst["cues"][at + 1:] + (lst["cues"][:at] if lst["loop"] else []):
                if not left.any():
                    break
                look = looks.get(cue["look"])
                ks = left & a.lights(look["items"], pal)[0] if look is not None else None
                if ks is None or not ks.any():
                    continue
                got = a.wants(look["items"], pal)
                if got is None:
                    seen = self.room(self.get_engine().project)[2]
                    a.wants(look["items"], pal, lambda: self.has(look["items"], a.room, doc) or Target(a.room, look["items"], {p["id"]: p for p in pal}, self.get_engine().store.pace, seen))
                    return True
                to, hue, aims, turns = got
                g.has[ks], g.to[ks], g.hue[ks], g.turn[ks], g.start[ks] = True, to[ks], hue[ks], turn, start
                for k in np.flatnonzero(ks).tolist():
                    g.where[k], mac = (lst["id"], cue["id"]), next((m for j in reversed(a.mates[k]) if (m := a.heads[j][0]) in steer), None)
                    if mac in steer and (steer[mac] is not None and steer[mac] == aims.get(k) or steer[mac] is None and not turns[k]):
                        g.to[k, :2] = np.nan                  # (it is on that path already, or an effect aims it there too)
                left &= ~ks
        with self.lock:
            if self.ask is ask:
                self.ask = None
                if self.get_engine().moves is moves:
                    moves.goals = g
                return False
        return True

    def _ahead_done(self, e):
        """(once a second) Nothing goes ahead any more, or it went wrong: do without."""
        with self.lock:
            mv = e.moves
            a = mv.ahead if mv is not None else None
            if a is None:
                return
            if a.fault:
                self.log(f"! ahead in the dark: {a.fault}")
                self.no_ahead = a.room
            if a.fault or self.ask is None and (mv.goals is None or not mv.goals.has.any()) and not a.busy(self.clock()) \
                    and not any(t[0] is not None for t in self.turns.values()):
                self.ask, mv.goals, mv.ahead = None, None, None

    def dark_heads(self):
        """{mac: [list, cue, is it there]}: the heads that have gone ahead in the dark, for the pages."""
        e = self.get_engine()
        mv = e.moves
        return mv.ahead.state() if mv is not None and mv.ahead is not None and not (getattr(e, "tape", None) is not None and e.recording_on()) else {}

    def _move(self, e, room, new, fade, dark=None, may=None, over=(), later={}, on=()):
        """dark, may: _may's; over: the Targets that lie over each other, the top one first. later: {mac: when its
        cue has faded in}: a head that is faded out stands still in the light (ahead.py, stay). on: the (list, cue)s that play."""
        held, steer = {}, {}                                  # (steer: tracks.Crew's heads: {mac: (aim, i, n), or None: an effect's})
        for k in ("look", "desk"):
            for mac, vals in (new[k].held if k in new else {}).items():
                held.setdefault(mac, {}).update(vals)
                if any(a in vals for a in MOVES):
                    steer.pop(mac, None)
            steer.update(new[k].tracks if k in new else {})
        now, old = self.clock(), e.moves
        self.aiming = e.aims is not None
        steer = {m: t for m, t in steer.items() if m in held}
        if self.aiming and e.aimer is not None:               # (looks and the programmer win over an effect)
            e.aimer.heads = room.for_effects()
            steer.update({m: None for m in e.aimer.heads[0] if m not in steer and not any(a in held.get(m, ()) for a in MOVES)})
        was = old.at(now) if old is not None else {}
        crew = old.crew if old is not None else None
        took, goals, asked, afresh, at_once, dur = {}, None, [], set(), set(), max(fade, MOVE_FADE_CALM if e.calm is not False else MOVE_FADE)

        def ask(k, q=None):                                   # (q: what head k is asked now; without: nothing any more)
            same = {dark.heads[j][0] for j in dark.mates[k]}
            if q is None or q.end:
                asked[:] = [x for x in asked if x.mac not in same]
            elif not q.stay:
                void = [x for x in asked if x.mac in same and not x.end and not x.stay and set(x.own) <= set(q.own)]
                asked[:] = [x for x in asked if x not in void]
                q = q._replace(faded=max([q.faded, *(x.faded for x in void)]))
            if q is not None:
                asked.append(q)

        if dark is not None:
            if old is not None and dark.seen is not old:      # (it never came on: what it asked still holds, for those that are left dark, but not where a value is held now)
                for q in old.asked:
                    if q.mac in dark.row and (q.end or may[dark.row[q.mac]]):
                        macs = [dark.heads[j][0] for j in dark.mates[dark.row[q.mac]]]
                        left = {a: v for a, v in q.stay.items() if not any(a in held.get(m, ()) for m in macs)}
                        if left or not q.stay:
                            asked.append(q._replace(stay=left))
            for k in np.flatnonzero(dark.away & ~may).tolist():
                if k != dark.mates[k][-1]:
                    continue                                  # (twins are one head: the last one's values are the ones that are sent)
                macs, own, to = [dark.heads[j][0] for j in dark.mates[k]], {}, {}
                for m in macs:
                    for a in ahead.ATTRS:
                        if a in held.get(m, ()) or (m, a) in was:
                            own[a] = was.get((m, a))
                            to.pop(a, None)
                            if a in held.get(m, ()):
                                to[a] = held[m][a]
                hue = None
                for j, m in zip(dark.mates[k], macs):
                    paint = next((t.paint for t in over if t.paint is not None and not t.paint[0][room.leds[m, 1][0]].any()), None)
                    hue = c if (c := dark.hue_of(j, paint)) is not None else hue
                got = dark.adopt(macs[-1], {(macs[-1], a): v for a, v in own.items() if v is not None}, to, hue, next((steer[m] for m in reversed(macs) if m in steer), 0) is None, on)
                if got is not None:
                    ask(k)                                    # (what an earlier GO in the same frame asked of it is over)
                    if dark.ease[k] or dark.stay[k].any():
                        afresh.update(macs)                   # (it stood still: a whole way from there)
                    took.update({m: got for m in macs})
                    was.update({(m, a): v for a, v in got.items() for m in macs if a not in own or a in held.get(m, ()) or (m, a) in was})
                else:                                         # (it turns in the dark anyway: its values are there at once, so its light comes when it is)
                    ask(k, ahead.Ask(macs[-1], end=True))
                    at_once.update(macs)
            for k in np.flatnonzero(dark.away & may & (dark.ease | dark.stay.any(1))).tolist():         # (another dark cue: what that holds begins where it stands)
                m = dark.heads[k][0]
                own = [a for a in ahead.ATTRS if any(a in held.get(dark.heads[j][0], ()) for j in dark.mates[k]) and dark.at[k, ahead.ATTRS.index(a)] == dark.at[k, ahead.ATTRS.index(a)]
                       and (dark.ease[k] or dark.stay[k, ahead.ATTRS.index(a)])]
                was.update({(m, a): float(dark.at[k, ahead.ATTRS.index(a)]) for a in own})
                if own or later.get(m, now) > dark.faded[k]:
                    ask(k, ahead.Ask(m, {}, tuple(own), later.get(m, now), dur, self._covers(over, room, [dark.heads[j][0] for j in dark.mates[k]])))
            if old is not None and old.goals is not None and old.ahead is dark:      # (until look_ahead() has the new ones)
                goals = old.goals._replace(has=old.goals.has & may)
        same = old is not None and old.ahead is dark and not took and not asked and {k: w[1] for k, w in old.ways.items() if not w[3]} == {(m, a): v for m, vs in held.items() for a, v in vs.items()} \
            and steer == (crew.steer if crew is not None else {})
        if (same and self.on is not None and self.on[1] is room) or (not held and not was and not steer and dark is None):
            if dark is not None:
                old.goals = goals
            return
        ways = {}

        def slow(mac):                                        # (one that is slow by its own channel for that: it would turn for too long)
            a, b = "pan_tilt_speed", room.head(mac)["base"]
            return bool(max(b.get(a) or 0, was.get((mac, a), 0), held.get(mac, {}).get(a, 0)))
        later = {m: t for m, t in later.items() if not slow(m)}

        def way(key, frm, to, ranges, back):
            w, moves = old.ways.get(key) if old is not None else None, key[1] in RAMP and not ranges
            on_its_way = w is not None and w[1:4] == (to, moves, back) and now < w[4] + w[5]      # (what else changes doesn't hurry it)
            if key[0] in at_once:
                ways[key] = to, to, moves, back, now, 0.0
            elif on_its_way and key[0] in afresh:
                ways[key] = frm, to, moves, back, now, dur
            elif on_its_way and key[1] in took.get(key[0], ()):
                ways[key] = frm, to, moves, back, now, w[4] + w[5] - now       # (from where it is, and there when it would have been)
            else:
                ways[key] = w if on_its_way else (frm, to, moves, back, now, dur)
        for mac, vals in held.items():
            h = room.head(mac)
            for a, v in vals.items():
                way((mac, a), float(was.get((mac, a), h["base"].get(a, v))), float(v), h["table"][a]["ranges"], False)
        for (mac, a), v in was.items():
            h = room.head(mac) if (mac, a) not in ways else None
            if h is not None and a in h["base"]:              # let go: back to the Patch's own value
                way((mac, a), float(v), float(h["base"][a]), h["table"][a]["ranges"], True)
        for k in {dark.mates[dark.row[m]][-1] for m in later} if dark is not None else ():
            macs, stay = [dark.heads[j][0] for j in dark.mates[k]], {}
            for a in ahead.ATTRS:                             # (what is let go of now)
                m = next((m for m in reversed(macs) if (m, a) in ways), None)
                if m is not None and ways[m, a][3:5] == (True, now) and ways[m, a][0] != ways[m, a][1] and not (a in MOVES and any(m in steer for m in macs)):
                    stay[a] = ways[m, a][0]
            if stay:                                          # (it may be another list that lets go of it now, in a fade of its own)
                asked.append(ahead.Ask(macs[-1], stay, (), max(later.get(macs[-1], now), now + max(fade, PAINT_FADE)), dur, self._covers(over, room, macs)))
        rows = []
        for mac, t in steer.items():
            h = room.head(mac)
            deg = lambda vals: tuple(Target._deg(h, a, vals) or 0.0 for a in MOVES)
            stood = {a: was.get((mac, a), h["base"].get(a)) for a in MOVES if a in h["table"]}
            if t is None:
                for a in stood:
                    if (mac, a) not in ways:
                        ways[mac, a] = float(stood[a]), float(h["base"][a]), True, True, now, dur
            rows.append({"mac": mac, "head": h, "aim": t and t[0], "i": t[1] if t else 0, "n": t[2] if t else 1, "from": deg(stood),
                         "at": deg(held[mac]) if t else deg(h["base"]), "home": deg(h["base"]), "fade": dur if t else 1e-3})
        crew = tracks.Crew(rows, room.floor, e.people.tracked, lambda: e.aims, lambda: e.calm is not False, crew, now, {m for m, v in took.items() if "pan" in v or "tilt" in v}) if rows else None
        if crew is not None:
            crew.steer = steer
        e.set_moves(Moves(ways, crew, dark, goals, tuple(took), tuple(asked)))
        self.moved_at = now

    @staticmethod
    def _covers(over, room, macs):
        """Do the looks (the top one first) make that head (one of the two on its address is enough) dark, whatever is under them?"""
        for mac in macs:
            leds = room.leds[mac, 1][0]
            top = next((t.paint for t in over if t.paint is not None and not t.paint[0][leds].any()), None)
            if top is not None and not top[1][leds].any():
                return True
        return False

    def heads(self, seen=None):
        """(seen, live.heads or None): {mac: [pan, tilt, beam] in degrees, null for what it hasn't got} of every head held.
        seen: what this gave the same page last. A new page gets them at once, then while they move and once when they have
        arrived; {} when none is held (any more); None: nothing new."""
        e = self.get_engine()
        if e.tape is not None and e.recording_on():
            return self._taped(e, seen)
        mv, on = e.moves, self.on
        if mv is None or on is None or on[0] != e.project:
            return (None, True), {} if seen is None or seen[0] is not None else None
        seen = seen or (None, True)
        now = self.clock()
        new = mv, mv.still(now)
        if new[1] and seen[1] and seen[0] is mv:
            return seen, None
        got = self._heads
        if got is None or got[0] is not mv or got[1] is not on[1] or got[2] != new[1] or now - got[3] > 0.04:
            got = self._heads = mv, on[1], new[1], now, self._degrees(mv, on[1], now)      # (shared by the pages that ask now; no longer: an effect
            # may have turned them and let them stand again while nobody looked)
        return new, got[4]

    def _taped(self, e, seen):
        """`heads` while a recording plays: every moving head, as the channels that are sent now have it."""
        got, now = self._heads, self.clock()
        if got is None or got[0] is not e.tape or now - got[3] > 0.04:
            plan, out = e.outputs.plan, {}
            pixels, room = plan.pixels if plan is not None else None, self.room(e.project)[0]
            rows = pixels.filled if pixels is not None else None
            for b in pixels.batches if rows is not None else ():
                fx = b["fx"]
                have = [a for a in ("pan", "tilt", "zoom") if a in fx.table]
                if not any(a in MOVES for a in have):
                    continue
                v = rows.reshape(-1)[b["idx"]].astype(int)
                for r, macs in enumerate(b["twins"]):
                    vals = {a: int(v[r, fx.pos[(a, False)]] * 256 + v[r, fx.pos[(a, True)]] if fx.table[a]["fine"] else v[r, fx.pos[(a, False)]]) for a in have}
                    for m in macs:
                        h = room.head(m)
                        if h is not None:
                            d = degrees(h, vals)
                            out[m] = [None if d.get(k) is None else round(d[k], 2) for k in ("pan", "tilt", "beam")]
            got = self._heads = e.tape, None, False, now, out
        return ((e.tape, got[4]), got[4]) if seen is None or seen[0] is not e.tape or seen[1] != got[4] else (seen, None)

    @staticmethod
    def _degrees(mv, room, now):
        vals = {}
        for (mac, a), v in mv.at(now).items():
            if a in ("pan", "tilt", "zoom"):
                vals.setdefault(mac, {})[a] = v
        if mv.ahead is not None and mv.ahead.room is room:
            for k in np.flatnonzero(mv.ahead.away).tolist():
                vals.setdefault(mv.ahead.heads[k][0], {}).update({a: v for a, v in zip(ahead.ATTRS[:3], mv.ahead.at[k].tolist()) if v == v})
        out = {}
        for mac, v in vals.items():
            h = room.head(mac)
            if h is not None:
                d = degrees(h, {**h["base"], **v})
                out[mac] = [None if d.get(k) is None else round(d[k], 2) for k in ("pan", "tilt", "beam")]
        return out

    def draft_heads(self, client, aims, calm, pid=None):
        """Where a draft (an effect in the editor, a show's preview) points the heads: {mac: [pan, tilt, beam]} as `heads` has it.
        aims: graph.frame's, None: nothing aims (any more: they turn back). client: the page; its heads turn on from where they were."""
        room, now = self.room(pid or self.get_engine().project)[0], self.clock()
        with self.lock:
            for k in [k for k, v in self.drafts.items() if now - v[2] > 10]:
                del self.drafts[k]
            was = self.drafts.get(client)
            if was is None or was[0] is not room:
                rows = [{"mac": m, "head": h, "aim": None, "i": 0, "n": 1, "from": at, "at": at, "home": at, "fade": 1e-3} for m in room.for_effects()[0]
                        for h in (room.head(m),) for at in (tuple(Target._deg(h, a, h["base"]) or 0.0 for a in MOVES),)]
                was = room, tracks.Crew(rows, room.floor, calm=lambda: calm, now=now), now
            crew = was[1]
            crew.effect, crew.calm = lambda: aims, lambda: calm
            pos = crew.step(now)
            if len(self.drafts) < 32 or client in self.drafts:
                self.drafts[client] = room, crew, now
        return {m: [round(float(pos[k, a]), 2) if crew.has[k, a] else None for a in (0, 1)] + [crew.rows[k]["head"]["fx"].get("beam")] for m, k in crew.macs.items()}

    # -- for the page
    @staticmethod
    def items_rev(desk):
        return rev_of([{k: v for k, v in it.items() if k != "at"} for it in desk["items"]])

    def state(self, pid, desk=None):
        e, desk = self.get_engine(), desk or self._desk(pid)
        t = self.target(pid, desk["items"])
        look, heads = e.look_on.get(pid), t.heads
        under = self.shown.get("look") if pid == e.project else None
        if under is not None and any(m in under.held for m in t.held):      # (what the look holds besides shows under it)
            room, heads = self.room(pid)[0], dict(t.heads)
            for m in t.held:
                h = room.head(m) if m in under.held else None
                if h is not None:
                    heads[m] = {**heads[m], **degrees(h, {**h["base"], **under.held[m], **t.held[m]})}
        if under is not None:
            heads = {**under.heads, **heads}                  # (and the heads that only the look holds)
        out = {"project": pid, "rev": self.items_rev(desk), "live": self.live == pid, "on_lights": pid == e.project, "by": desk["by"],
               "at": desk["at"], "fade": desk["fade"], "items": desk["items"], "heads": heads,
               "lost": t.lost[:50], "look": look}
        if pid == e.project and look and "look" in self.shown:
            out["look_heads"] = self.shown["look"].heads
        return out

    def brief(self):
        """/api/state's "programmer"."""
        e = self.get_engine()
        look = e.look_on.get(e.project)
        name = self.named[2] if look and self.named[:2] == (e.project, look) else None      # (never a file: this is the feed's)
        return {"rev": self.rev, "looks": self.looks_rev, "live": self.live is not None and self.live == e.project,
                "holds": len(self._desk(e.project)["items"]), "look": look, "look_name": name,
                **({"plays": self.player.live(e.project)} if e.plays.get(e.project) else {}),
                **({"page": e.pages[e.project]} if e.project in e.pages else {})}
