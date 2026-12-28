"""Playback: cue lists of looks, several at once, and how they are laid over each other (docs/programmer.md).

A cue list is looks in an order (looks.json, beside the looks). A playback is a list or a look that is on the lights, with a
level. Stack lays them over the picture on the render thread, from the one started first to the one started last:

- "latest": its colours replace what is under it, as much as its level says.
- "highest": each LED gets the brighter of the two, so it can only add light.

Nothing jumps. A new cue fades from what the last one showed. A list that is stepped while others lie over it moves to the
top: the old order goes on being drawn, and the picture fades from it to the new one, on the LEDs that list touches and in
the time of what was pressed. What happens meanwhile happens in every order: a new list lies on top of each, a stop and a level
reach every copy.
"""

import collections
import copy
import threading

import numpy as np

import programmer
from programmer import _doc_id, _fade, _name
from projects import NotFound, ProjectError, _num

MAX_LISTS, MAX_CUES = 100, 200
MAX_PLAYS = 16                                   # playbacks at once
MAX_PAGES, SLOTS = 16, 8
NEVER = float("inf")
MAX_AFTER = 3600.0                               # s
MIXES = ("latest", "highest")
LEVEL_TIME, LEVEL_TIME_CALM = 0.15, 0.3          # s: a level's full travel, at the fastest
MIX_TIME = 0.5                                   # s: from one way to mix to the other
MANY, HURRY = 40, 0.3                            # layers fading out; more than that: the oldest are gone after HURRY s
ORDERS, HEAVY = 4, 40000                         # orders fading out at once, as above; only one with more LEDs x playbacks than that


# ------------------------------------------------------------------ what a project saves ----
def clean_list(raw, what="A cue list", looks=None):
    """{"id", "name", "mix", "loop", "ahead"?: true, "cues": [{"id", "look", "name"?, "fade"?, "after"?}]}. looks: the ids there
    are; a cue naming another is refused. ahead: its dark heads go ahead to their next cue (ahead.py); not there: they don't."""
    if not isinstance(raw, dict):
        raise ProjectError(f"{what} must be an object.")
    out = {"id": _doc_id(raw.get("id"), f"{what}: id"), "name": _name(raw.get("name"), what), "mix": raw.get("mix", "latest"),
           "loop": raw.get("loop", False), "cues": []}
    if out["mix"] not in MIXES:
        raise ProjectError(f"{what}: mix must be latest or highest.")
    if not isinstance(out["loop"], bool):
        raise ProjectError(f"{what}: loop must be true or false.")
    if not isinstance(raw.get("ahead", False), bool):
        raise ProjectError(f"{what}: ahead must be true or false.")
    if raw.get("ahead"):
        out["ahead"] = True
    cues = [] if raw.get("cues") is None else raw["cues"]
    if not isinstance(cues, list) or len(cues) > MAX_CUES:
        raise ProjectError(f"{what} can have at most {MAX_CUES} cues.")
    for i, c in enumerate(cues, 1):
        say = f"{what}: cue {i}"
        if not isinstance(c, dict):
            raise ProjectError(f"{say} must be an object.")
        q = {"id": _doc_id(c.get("id"), f"{say}: id"), "look": _doc_id(c.get("look"), f"{say}: look")}
        if looks is not None and q["look"] not in looks:
            raise ProjectError(f"{say} plays a look that isn't in the project.")
        if c.get("name") not in (None, ""):
            q["name"] = _name(c["name"], say)
        if c.get("fade") is not None:
            q["fade"] = _fade(c["fade"], f"{say}: fade")
        if c.get("after") is not None:
            q["after"] = _num(c["after"], f"{say}: after", 0, MAX_AFTER)
        out["cues"].append(q)
    if len({c["id"] for c in out["cues"]}) != len(out["cues"]):
        raise ProjectError(f"{what}: two cues have the same id.")
    return out


def clean_page(raw, what="A page", lists=None, looks=None):
    """{"id", "name", "slots": [{"list": id} | {"look": id} | null, 8 of them]}."""
    if not isinstance(raw, dict):
        raise ProjectError(f"{what} must be an object.")
    slots = [] if raw.get("slots") is None else raw["slots"]
    if not isinstance(slots, list) or len(slots) > SLOTS:
        raise ProjectError(f"{what} has {SLOTS} places.")
    out = {"id": _doc_id(raw.get("id"), f"{what}: id"), "name": _name(raw.get("name"), what), "slots": []}
    for i, s in enumerate(slots + [None] * (SLOTS - len(slots)), 1):
        if s is not None:
            k = next((k for k in ("list", "look") if isinstance(s, dict) and s.get(k) is not None), None)
            if k is None:
                raise ProjectError(f"{what}: place {i} must have a cue list, a look or nothing.")
            s, known = {k: _doc_id(s[k], f"{what}: place {i}")}, lists if k == "list" else looks
            if known is not None and s[k] not in known:
                raise ProjectError(f"{what}: place {i} has a {'cue list' if k == 'list' else 'look'} that isn't in the project.")
        out["slots"].append(s)
    return out


def step(lst, cue, by=1):
    """The cue after (by 1) or before (-1) the one with that id (None: before the first) -> a cue, or None at the end."""
    cues = lst["cues"]
    if not cues:
        return None
    at = next((i for i, c in enumerate(cues) if c["id"] == cue), None)
    if at is None:
        return cues[0]
    to = at + by
    if lst["loop"]:
        return cues[to % len(cues)]
    return cues[to] if 0 <= to < len(cues) else None


# ------------------------------------------------------------------ the render thread ----
class Layer(programmer.Paint):
    """One playback in the stack: its paint with fades per LED, its level and its way to mix (0 latest, 1 highest)."""

    def __init__(self, key, level, high):
        super().__init__()
        self.key, self.level, self.high = key, level, high          # (where these two are now)
        self.hurried = False


class Order:
    """How the playbacks lay over each other before a change of order, and how far each LED has come from it to the next order."""

    def __init__(self, layers, fades, n):
        """fades: [(LEDs (n, 1) that change, seconds)]. On the others the two orders come to the same."""
        self.layers, self.far, self.rate, self.of = layers, np.zeros((n, 1)), np.zeros((n, 1)), np.zeros((n, 1), bool)
        for leds, fade in fades:
            self.of |= leds
            self.rate = np.where(leds, np.maximum(self.rate, 1 / max(fade, 1e-6)), self.rate)

    def done(self):
        return bool((~self.of | (self.far >= 1)).all())


class Stack:
    """All playbacks over the picture. set() and level() from any thread, draw() on the render thread."""

    def __init__(self, soft=False):
        self.asked = collections.deque(maxlen=64)             # what set() was given and draw() hasn't taken, one after another
        self.layers, self.gate, self.dropped = [], 0.0 if soft else None, False       # (gate: None until the first frame)
        self.before = []                         # [Order], the oldest first; self.layers is the order after the last
        self.goal = {}                           # key -> (level, highest?), replaced as a whole
        self.rate = 1 / LEVEL_TIME

    @property
    def next(self):
        return self.asked[0] if self.asked else None

    def set(self, plays, fade=0.0, gone=None, key=None):
        """plays: [(key, target (keep, add) or None, fade, level, mix)], the one started last at the end. What isn't among
        them any more fades out in gone[key] seconds, else in `fade`. key: the one that was pressed, if it was one."""
        self.goal = {p[0]: (float(p[3]), p[4] == "highest") for p in plays}
        self.asked.append((list(plays), max(0.0, float(fade)), dict(gone or {}), key))

    def level(self, key, level):
        g = self.goal
        if key in g:
            self.goal = {**g, key: (float(level), g[key][1])}

    def _every(self):
        """Each layer once, whatever orders it is in."""
        return list({id(x): x for xs in (*(b.layers for b in self.before), self.layers) for x in xs}.values())

    @staticmethod
    def _moved(was, now, key):
        """The keys that changed place: the one that was pressed if that explains it, else as few as are met from below."""
        if was == now:
            return set()
        if key in was and [k for k in was if k != key] == [k for k in now if k != key]:
            return {key}
        at, last, out = {k: i for i, k in enumerate(was)}, -1, set()
        for k in now:
            if at[k] > last:
                last = at[k]
            else:
                out.add(k)
        return out

    def _elsewhere(self, x, n):
        """The LEDs where an older order still shows, in which another copy of that layer lies."""
        out, seen = np.zeros((n, 1), bool), np.ones((n, 1), bool)
        for b in reversed(self.before):
            seen &= b.far < 1
            if not any(y is x for y in b.layers):
                out |= seen
        return out

    def _take(self, plays, out, gone, key, n):
        nothing, keys = (np.ones((n, 1)), np.zeros((n, 3))), [p[0] for p in plays]
        for x in self._every():
            if not x.ends and x.key not in keys:
                x._take(None, max(0.0, float(gone.get(x.key, out))), n)
        live = {x.key: x for x in self.layers if not x.ends}
        moved = self._moved([x.key for x in self.layers if not x.ends], [k for k in keys if k in live], key)
        fades = []                                            # (what gets a copy: its LEDs and its fade)
        copies = set()
        for i, (k, target, fade, _level, _mix) in enumerate(plays):
            x = live.get(k)
            if x is None:
                continue
            to = target if target is not None and len(target[0]) == n else nothing
            new = not all(map(np.array_equal, x.to, to))
            if new and i == len(plays) - 1 and key in (None, k) and any(y.ends for y in self.layers[self.layers.index(x) + 1:]):
                moved.add(k)                                  # (a GO also goes over what is fading out above it)
            if k in moved or new:
                leds = np.zeros((n, 1), bool)
                for keep, add in (x._at(), x.to, to):
                    leds |= (keep != 1) | (add != 0).any(1, keepdims=True)
                if k in moved or (leds & self._elsewhere(x, n)).any():
                    copies.add(k)
                    fades.append((leds, max(0.0, float(fade))))
        if copies:
            self.before.append(Order(list(self.layers), fades, n))
            for b in self.before[:-(ORDERS if n * len(plays) <= HEAVY else 1)]:
                b.rate = np.where(b.of, np.maximum(b.rate, 1 / HURRY), 0.0)
        stay, new, rest, fresh = {k for k in live if k not in moved}, [], [], []
        rest = [x for x in self.layers if x.ends or x.key in stay]
        for i, (k, target, fade, level, mix) in enumerate(plays):
            fade, x = max(0.0, float(fade)), live.get(k)
            if k in stay:
                while rest and rest[0] is not x:
                    new.append(rest.pop(0))
                rest.pop(0)
            elif not any(j in stay for j in keys[i:]):        # (over what is fading out, too)
                new, rest = new + rest, []
            if x is None:
                x = Layer(k, float(level), float(mix == "highest"))
                fresh.append(x)
            elif k in copies:                                 # (its new cue at once: the picture fades to the new order)
                x, fade = copy.copy(x), 0.0
            x._take(target or nothing, fade, n)
            self.dropped = self.dropped or x.dropped
            new.append(x)
        self.layers = new + rest
        for b in self.before:                                 # (what is new lies on top, whatever the others are in the middle of)
            b.layers = b.layers + fresh
        going = [x for x in self.layers if x.ends and not x.hurried]
        for x in going[:max(0, len(going) - MANY)]:           # (GO held down for a minute: the oldest go quickly)
            x.now, x.start, x.dur, x.end, x.hurried = x._at(), np.full((n, 1), x.t), np.full((n, 1), HURRY), x.t + HURRY, True

    def _arrive(self, dt):
        """Each LED a frame further to the newest order. An order that no LED shows any more is taken out."""
        for b in self.before:
            b.far = np.minimum(1.0, b.far + dt * b.rate)
        i = 0
        while i < len(self.before):
            b = self.before[i]
            if not b.done():
                i += 1
                continue
            if i:                                             # (the one before goes straight to the next: there on those LEDs)
                was = self.before[i - 1]
                was.far, was.of = np.where(b.of, 1.0, was.far), was.of | b.of
            del self.before[i]
            i = max(0, i - 1)

    @staticmethod
    def _over(flat, x):
        """The picture with one layer over it."""
        if x.level <= 0:
            return flat
        keep, add = x._at()
        low = flat * (1 + (keep - 1) * x.level) + add * x.level if x.high < 1 else None
        top = np.maximum(flat, (flat * keep + add) * x.level) if x.high > 0 else None
        return low if top is None else top if low is None else low + (top - low) * x.high

    def draw(self, frames, dt, active):
        """-> (the frames, does it still do anything), as programmer.Paint.draw."""
        n, dt = sum(len(f) for f in frames), max(0.0, dt)
        if any(x.to is not None and len(x.to[0]) != n for x in self._every()):      # (other strips than before)
            self.layers, self.before, self.dropped = [], [], True
        while self.asked:
            self._take(*self.asked.popleft(), n)
        self._arrive(dt)
        goal, every = self.goal, self._every()
        for x in every:
            x.t += dt
            to, high = goal.get(x.key, (x.level, x.high))
            x.level += min(max(to - x.level, -dt * self.rate), dt * self.rate)
            x.high += min(max(high - x.high, -dt / MIX_TIME), dt / MIX_TIME)
        for b in (*self.before, self):                        # (what is over shows nothing, in any order)
            b.layers = [x for x in b.layers if not (x.ends and x.t >= x.end)]
        if not any(b.layers for b in (*self.before, self)):
            self.before = []
        if self.gate is None:                                 # (the first GO is as quick as its fade says; only lights that were off come in softly)
            self.gate = float(bool(active))
        self.gate = min(1.0, self.gate + dt / programmer.GATE) if active else max(0.0, self.gate - dt / programmer.GATE)
        if not self.layers and not self.before:
            return frames, self.next is not None
        if self.gate <= 0 or all(x.level <= 0 for x in every):
            return frames, True
        base = np.concatenate([np.asarray(f, float) for f in frames])
        flat, had, orders = None, [], [*(b.layers for b in self.before), self.layers]
        for j, xs in enumerate(orders):                       # had: [(layer, the picture over it)] of the order before
            pic, now, same = base, [], True
            for i, x in enumerate(xs):
                same = same and i < len(had) and had[i][0] is x
                pic = had[i][1] if same else self._over(pic, x)
                now.append((x, pic))
            flat, had = pic if j == 0 else flat + (pic - flat) * self.before[j - 1].far, now
        if self.gate < 1:
            flat = base + (flat - base) * self.gate
        out, k = [], 0
        for f in frames:
            out.append(flat[k:k + len(f)])
            k += len(f)
        return out, True


def cell(leds):
    """One colour for a strip, "#rrggbb": the mean of its LEDs, as bright as the brightest of them (web/playback.js has the same)."""
    mean = leds.mean(0) if len(leds) else np.zeros(3)
    top = mean.max()
    return "#" + (np.rint(mean * (leds.max() / top if top > 0 else 0) * 255)).astype(np.uint8).tobytes().hex()


# ------------------------------------------------------------------ the document as a whole ----
def _uses(cue, looks):
    return isinstance(cue, dict) and isinstance(cue.get("look"), str) and cue["look"] in looks


def check(doc):
    """Every cue and every place names something that is there (the looks may have changed since the list was checked)."""
    looks, lists = {x["id"] for x in doc["looks"]}, {x["id"] for x in doc["lists"]}
    for x in doc["lists"]:
        if any(c["look"] not in looks for c in x["cues"]):
            raise ProjectError(f"The cue list “{x['name']}” plays a look that isn't in the project.")
    for x in doc["pages"]:
        if any(s is not None and (s["list"] not in lists if "list" in s else s["look"] not in looks) for s in x["slots"]):
            raise ProjectError(f"The page “{x['name']}” has something that isn't in the project.")


def without_lost(doc):
    """The same without cues and places whose look or list is gone, or that can't be read (a file as it is used)."""
    def ids(k):
        return {x["id"] for x in doc.get(k) or () if isinstance(x, dict) and isinstance(x.get("id"), str)} if isinstance(doc.get(k), list) else set()
    looks, lists, out = ids("looks"), ids("lists"), dict(doc)
    if isinstance(doc.get("lists"), list):
        out["lists"] = [{**x, "cues": [c for c in x["cues"] if _uses(c, looks)]}
                        if isinstance(x, dict) and isinstance(x.get("cues"), list) and not all(_uses(c, looks) for c in x["cues"]) else x for x in doc["lists"]]
    if isinstance(doc.get("pages"), list):
        def kept(s):
            return s if isinstance(s, dict) and (isinstance(s.get("list"), str) and s["list"] in lists or isinstance(s.get("look"), str) and s["look"] in looks) else None
        out["pages"] = [{**x, "slots": [kept(s) for s in x["slots"]]} if isinstance(x, dict) and isinstance(x.get("slots"), list) else x for x in doc["pages"]]
    return out


# ------------------------------------------------------------------ what plays ----
def key_of(what):
    """{"list": id} or {"look": id} -> the playback's key. ("look" alone is the one look played from Programmer.)"""
    return f"q:{what['list']}" if what.get("list") else f"l:{what['look']}"


def lenient_plays(raw, looks=None):
    """What state.json had playing: {project: [{"key", "list" & "cue" | "look", "level"}]}. looks: as phase 15a saved it."""
    out = {}
    for pid, ps in (raw.items() if isinstance(raw, dict) else ()):
        seen = {}
        for p in ps if isinstance(ps, list) else ():
            if not isinstance(p, dict) or not isinstance(p.get("level"), (int, float)) or not 0 <= p["level"] <= 1:
                continue
            if isinstance(p.get("list"), str) and isinstance(p.get("cue"), str):
                q = {"key": key_of({"list": p["list"]}), "list": p["list"], "cue": p["cue"]}
            elif isinstance(p.get("look"), str):
                q = {"key": "look" if p.get("key") == "look" else key_of({"look": p["look"]}), "look": p["look"]}
            else:
                continue
            seen[q["key"]] = {**q, "level": float(p["level"])}
        if seen and isinstance(pid, str):
            out[pid] = list(seen.values())[-MAX_PLAYS:]
    if not isinstance(raw, dict):
        for pid, lid in (looks.items() if isinstance(looks, dict) else ()):
            if isinstance(pid, str) and isinstance(lid, str):
                out[pid] = [{"key": "look", "look": lid, "level": 1.0}]
    return out


def lenient_pages(raw):
    return {k: v for k, v in raw.items() if isinstance(k, str) and isinstance(v, str)} if isinstance(raw, dict) else {}


class _Together:
    """All playbacks as one: what they hold, and where their heads end up (as programmer.Target)."""

    def __init__(self, held, heads, tracks):
        self.held, self.heads, self.tracks = held, heads, tracks


class Player:
    """What plays in the project on the lights: GO, Back, Stop, levels, flash and pages. engine.plays holds it; every change goes
    through here and then through Desk.refresh. Called from any thread but the render thread."""

    AGAIN = 0.3                                  # s: two GOs of one list within this are one (pads bounce, two people press)
    PAGE_AGAIN = 0.1                             # s: the same for a pad that turns the page
    SOONEST, SOONEST_CALM = 0.1, 0.5             # s: a cue that goes on by itself stays at least this long
    SAVE_AFTER = 0.6                             # s: a level is saved once it has rested this long

    def __init__(self, desk):
        self.desk, self.pressed, self.due = desk, {}, {}      # due: key -> (cue, when it goes on by itself)
        self.ready = {}                          # (project, key) -> the level a list that doesn't play yet will have
        self.held = {}                           # (project, key) -> while it flashes: (did it play, its level or None, what lay over it)
        self.gone, self.stepped = {}, {}         # key -> its fade out, until a refresh has taken it; key -> when it went on by itself
        self.board, self.turns = None, 0         # (project, page id, the 8 places, the page's number), for faders and pads
        self.moved = {}                          # (project, key) -> the control that set its level last (None: a page, OSC)
        self.pads = {}                           # control -> (project, what it flashes)
        self.save_at, self.crossed = None, False              # (crossed: a level left nothing or came to it)
        self.think, self.hard = False, None      # what may come next is to be worked out ahead (coming); the look that couldn't be
        self.info = {}                           # key -> what the pages show of it (Desk.brief reads no file)
        self.lock = desk.lock
        self.said = {}                          # error -> when it was last logged (not once a second, but again after ten minutes)
        self._wake, self._thread = threading.Condition(), None

    # -- for Desk.refresh
    @staticmethod
    def rows(doc, plays):
        """[{"play", "look", "fade", "mix", "after"}], without those whose list, cue or look is gone."""
        looks, lists, out = {x["id"]: x for x in doc["looks"]}, {x["id"]: x for x in doc["lists"]}, []
        for p in plays:
            lst = lists.get(p.get("list"))
            cue = next((c for c in lst["cues"] if c["id"] == p["cue"]), None) if lst else None
            look = looks.get(cue["look"] if cue else p.get("look"))
            if look is not None:
                out.append({"play": p, "look": look, "fade": (cue or {}).get("fade", look["fade"]), "mix": lst["mix"] if lst else "latest",
                            "after": (cue or {}).get("after"), "list": lst, "cue": cue})
        return out

    @staticmethod
    def same(plays):
        """What a refresh depends on: not the exact levels, which go straight to the lights."""
        return [(p["key"], p.get("cue"), p.get("look"), p["level"] > 0) for p in plays or ()]

    @staticmethod
    def together(rows):
        held, heads, tracks = {}, {}, {}
        for r in rows:
            if r["play"]["level"] > 0:                        # (down: its positions are let go of too)
                for mac, vals in r["target"].held.items():
                    held[mac] = {**held.get(mac, {}), **vals}
                    if "pan" in vals or "tilt" in vals:
                        tracks.pop(mac, None)
                tracks.update(r["target"].tracks)
                for mac, h in r["target"].heads.items():
                    heads[mac] = {**heads.get(mac, {}), **h}
        return _Together(held, heads, tracks)

    def arm(self, pid, rows):
        """(under the desk's lock) The cues that go on by themselves, from now."""
        e, now, due = self.desk.get_engine(), self.desk.clock(), {}
        for r in rows:
            if r["after"] is not None:
                key, cue = r["play"]["key"], r["play"]["cue"]
                was = self.due.get(key)
                due[key] = was if was and was[0] == (cue, r["after"]) else ((cue, r["after"]), now + max(r["after"], self.SOONEST_CALM if e.calm is not False else self.SOONEST))
        self.due = due
        self.info = {r["play"]["key"]: self._info(r) for r in rows}
        self.think = bool(rows) or self.board is not None and any(self.board[2])
        if due or self.think:
            self._run()

    @staticmethod
    def _info(r):
        lst, cue, look = r["list"], r["cue"], r["look"]
        if lst is None:
            return {"name": look["name"]}
        nxt = step(lst, cue["id"])
        return {"name": lst["name"], "n": lst["cues"].index(cue) + 1, "of": len(lst["cues"]), "cue_name": cue.get("name") or look["name"], "next": nxt and nxt["id"]}

    def live(self, pid):
        """[{"key", "list" & "cue" | "look", "level", "name", "n", "of", "cue_name", "next"}] of the project on the lights."""
        info = self.info
        return [{**p, "level": round(p["level"], 3), **info.get(p["key"], {})} for p in self.desk.get_engine().plays.get(pid) or ()]

    def left(self):
        """Another project goes on the lights: its lists stop where they are, and go on from there when it comes back. A pad that is
        held is let go: what it flashed is as before."""
        e, held = self.desk.get_engine(), dict(self.held)
        if held:
            e.plays = self.unflashed(e.plays, held)
            for at, (did, level, _over) in held.items():
                if not did:
                    self.ready.pop(at, None)
                    if level is not None:
                        self.ready[at] = level
        self.due, self.info, self.board, self.held, self.pads, self.gone = {}, {}, None, {}, {}, {}
        self.turns += 1

    def unflashed(self, plays, held=None):
        """engine.plays as they will be when every pad that is held has been let go."""
        for (pid, key), (did, level, over) in reversed(list((self.held if held is None else held).items())):
            ps = plays.get(pid) or []
            mine = next((p for p in ps if p["key"] == key), None)
            if mine is None:
                continue
            rest = [p for p in ps if p is not mine]
            if did:
                at = next((i for i, p in enumerate(rest) if p["key"] in over), len(rest))
                rest = [*rest[:at], {**mine, "level": level}, *rest[at:]]
            plays = {**{k: v for k, v in plays.items() if k != pid}, **({pid: rest} if rest else {})}
        return plays

    def levels(self, pid):
        """{key: level} of what plays, and of what will start at another level than 1 (a fader has been moved, or it was stopped there)."""
        return {**{k: round(v, 3) for (p, k), v in list(self.ready.items()) if p == pid and v != 1},
                **{p["key"]: round(p["level"], 3) for p in self.desk.get_engine().plays.get(pid) or ()}}

    def look_again(self, pid, now=False):
        """What is on the page. Once a second (Desk.tick) for a project with pages, and when something was saved."""
        if pid != self.desk.get_engine().project or not (now or self.board is None or self.board[1] is not None):
            return
        doc = self.desk.get_engine().store.looks(pid)
        there = {"look", *("q:" + q["id"] for q in doc["lists"]), *("l:" + q["id"] for q in doc["looks"])}
        with self.lock:                                       # (the levels of what was deleted)
            for d in (self.ready, self.moved):
                for k in [k for k in d if k[0] == pid and k[1] not in there]:
                    del d[k]
        x = self.page(pid, doc)
        new = (pid, x["id"], tuple(x["slots"]), doc["pages"].index(x) + 1) if x else (pid, None, (), None)
        if new != self.board:
            self.board = new
            if any(new[2]):
                self.think = True
                self._run()

    def board_now(self):
        """[(token, level, does it play, the control that set the level last)] of the places; token None: an empty one."""
        b, e, out = self.board, self.desk.get_engine(), []
        if b is None or b[0] != e.project:
            return out
        plays = {p["key"]: p["level"] for p in e.plays.get(b[0]) or ()}
        for what in b[2]:
            key = key_of(what) if what else None
            out.append((None, 0.0, False, None) if key is None else
                       ((key, self.turns), plays.get(key, self.ready.get((b[0], key), 1.0)), key in plays, self.moved.get((b[0], key))))
        return out

    def act(self, pid, act, by=None, control=None):
        """A control's action (projects._slot_action), or an OSC message's."""
        do = act["do"]
        if do == "slot_flash" and not act.get("down"):        # (what it began, whatever page it is now)
            pid, what = self.pads.pop(control, (None, None))
            return self.flash(pid, what, False, by) if what else False
        if do in ("page_next", "page_prev"):
            now = self.desk.clock()
            if now - self.pressed.get((do, control), -99.0) < self.PAGE_AGAIN:
                return False
            self.pressed[do, control] = now
            return self.turn_page(pid, 1 if do == "page_next" else -1)
        if do == "page_to":
            pages = self.desk.get_engine().store.looks(pid)["pages"]
            return self.turn_page(pid, to=pages[act["page"] - 1]["id"]) if act["page"] <= len(pages) else None
        if self.board is None or self.board[0] != pid:        # (else it is at most a second old, and new after every save)
            self.look_again(pid)
        b = self.board
        what = b[2][act["slot"] - 1] if b is not None and b[0] == pid and act["slot"] <= len(b[2]) else None
        if what is None or act.get("token") not in (None, (key_of(what), self.turns)):       # (empty, or the page was turned just now)
            return False
        if do == "slot_level":
            return self.level(pid, what, act["level"], control)
        if do == "slot_flash":
            self.pads[control] = pid, what
            return self.flash(pid, what, True, by)
        return self.stop(pid, what, by) if do == "slot_stop" else self.go(pid, what, by, back=do == "slot_back")

    def forget(self, pid):
        for d in (self.ready, self.held, self.moved):
            for k in [k for k in d if k[0] == pid]:
                del d[k]

    # -- the lists that go on by themselves, and what the render thread asked for: a thread of their own while there is any
    def _run(self):
        with self._wake:
            if self._thread is None or not self._thread.is_alive():
                self._thread = threading.Thread(target=self._work, daemon=True, name="playback")
                self._thread.start()
            self._wake.notify()

    def _work(self):
        while True:
            with self._wake:
                at = min([t for _c, t in list(self.due.values()) if t < NEVER] + ([self.save_at] if self.save_at is not None else []) + ([-1e9] if self.crossed or self.think else []), default=None)
                if at is None:
                    self._thread = None
                    return
                self._wake.wait(min(1.0, max(0.0, at - self.desk.clock())))
            try:
                self.turn()
            except Exception as err:                          # (the lists that go on by themselves still do)
                self._failed(err)

    def _failed(self, err):
        now, what = self.desk.clock(), repr(err)
        if now - self.said.get(what, -1e9) > 600:
            self.said = {**self.said, what: now} if len(self.said) < 32 else {what: now}
            self.desk.log(f"! playback: {err!r}")

    def turn(self):
        """What is due now (the thread's; tests call it)."""
        e, now = self.desk.get_engine(), self.desk.clock()
        with self.lock:
            due = {k: c[0] for k, (c, t) in self.due.items() if t <= now}
            for k in due:
                self.due[k] = self.due[k][0], NEVER           # (one that can't step waits for GO)
            crossed, self.crossed, think, self.think = self.crossed, False, self.think, False
            save, self.save_at = self.save_at is not None and self.save_at <= now, None if self.save_at is not None and self.save_at <= now else self.save_at
        for k, cue in due.items():
            if k.startswith("q:"):
                try:
                    self.go(e.project, {"list": k[2:]}, auto=cue)
                except Exception as err:                      # (one that can't go on now tries again; the others don't wait for it)
                    self._failed(err)
                    with self.lock:
                        if k in self.due and self.due[k][1] == NEVER:
                            self.due[k] = self.due[k][0], now + 1.0
                        self.crossed = True                   # (it may have got half way: what plays is looked at anew)
        if crossed:
            self.desk.refresh(e.project)
        if save:
            e._bump()
        if think:
            pid, given = e.project, self.desk.given(e.project)
            for look in self.coming(pid, given[2]):
                if look["items"] is self.hard or self.desk.has(look["items"], given[0], given[2]) is not None:
                    continue
                try:
                    self.desk.target(pid, look["items"], given)
                    self.think = True                         # (one at a time: a cue that is due doesn't wait for all of them)
                except Exception as err:                      # (its own GO says so too)
                    self.hard = look["items"]
                    self.desk.log(f"! playback: “{look['name']}” couldn't be worked out ahead: {err!r}")
                break
            else:
                self.think = self.desk.look_ahead() or self.think

    def coming(self, pid, doc):
        """The looks a GO may ask for next: the next cue of what plays, and what is on the page. Many heads take a tenth of a second
        to aim the first time, which nobody should wait for at a GO."""
        looks, lists, b = {x["id"]: x for x in doc["looks"]}, {x["id"]: x for x in doc["lists"]}, self.board
        plays, want = self.desk.get_engine().plays.get(pid) or (), []
        for p in plays:
            lst = lists.get(p.get("list"))
            cue = step(lst, p["cue"]) if lst and any(c["id"] == p["cue"] for c in lst["cues"]) else None
            want.append(cue and cue["look"])
        on = {p["key"] for p in plays}
        for what in (b[2] if b is not None and b[0] == pid else ()):
            if what and key_of(what) not in on:
                lst = lists.get(what.get("list"))
                want.append(lst["cues"][0]["look"] if lst and lst["cues"] else what.get("look"))
        return [looks[x] for x in dict.fromkeys(want) if x in looks]

    def next_go(self, pid, i):
        """What the lights would show after a GO of this list: {"cue": its id, or None at the list's end, "look", "strips": a "#rrggbb"
        for each strip, or None}. What plays under the lists is as it is now, or dark when no list, look or programmer is on."""
        x, key, doc = self.known(pid, {"list": i})
        e = self.desk.get_engine()
        plays = e.plays.get(pid) or []
        mine = next((p for p in plays if p["key"] == key), None)
        cue = step(x, mine["cue"] if mine else None)
        if cue is None:
            return {"cue": None, "look": None, "strips": None}
        new = {"key": key, "list": i, "cue": cue["id"], "level": mine["level"] if mine else self.ready.get((pid, key), 1.0)}
        given, d = self.desk.given(pid), self.desk
        rows = self.rows(doc, [p for p in plays if p is not mine] + [new])
        room, over = given[0], [(d.target(pid, r["look"]["items"], given).paint, r["play"]["level"], r["mix"]) for r in rows]
        if d.live == pid:
            over.append((d.target(pid, d._desk(pid)["items"], given).paint, 1.0, "latest"))
        n = sum(k for _at, k in room.leds.values())
        under = e.under if e.paints else None
        flat = np.concatenate([np.asarray(f, float) for f in under]) if under else np.zeros((n, 3))
        flat = flat if len(flat) == n else np.zeros((n, 3))
        for paint, level, mix in over:
            layer = Layer(None, level, float(mix == "highest"))
            layer._take(paint, 0.0, n)
            flat = Stack._over(flat, layer)
        flat = np.clip(flat * e.brightness / 100, 0, 1)
        return {"cue": cue["id"], "look": cue["look"], "strips": [cell(flat[at:at + k]) for at, k in room.leds.values()]}

    # -- what people do
    def known(self, pid, what):
        """(the look or the list, its key, the document it is in) of {"look": id} | {"list": id}, in the project on the lights."""
        e = self.desk.get_engine()
        if pid != e.project:
            self.desk.room(pid)                               # (is there such a project?)
            raise programmer.Refused("Put the project on the lights first.")
        k = "list" if what.get("list") else "look"
        doc = e.store.looks(pid)
        x = next((x for x in doc["lists" if k == "list" else "looks"] if x["id"] == what.get(k)), None)
        if x is None:
            raise NotFound("There is no such cue list." if k == "list" else "There is no such look.")
        return x, key_of(what), doc

    def _put(self, e, pid, plays):
        e.plays = {**{k: v for k, v in e.plays.items() if k != pid}, **({pid: plays} if plays else {})}

    def go(self, pid, what, by=None, back=False, to=None, fade=None, auto=None):
        """The next cue (back: the one before; to: that one) of a list, which starts it if it doesn't play; or a look by itself.
        auto: the cue that goes on by itself now (nothing, if the list has left it). Its list keeps its place among the others.
        -> did anything change"""
        x, key, doc = self.known(pid, what)                   # (each look at the disk may wait 5 ms for the frame being drawn)
        fade = _fade(fade) if fade is not None else None
        e, now = self.desk.get_engine(), self.desk.clock()
        with self.lock:
            plays = e.plays.get(pid) or []
            mine = next((p for p in plays if p["key"] == key), None)
            if auto is not None:
                if mine is None or mine.get("cue") != auto:
                    return False
                self.stepped[key] = now
            elif to is None:
                stay = next((c.get("after") for c in x.get("cues", ()) if mine and c["id"] == mine.get("cue")), None)
                if now - self.pressed.get((key, back), -99.0) < self.AGAIN or now - self.stepped.get(key, -99.0) < (self.AGAIN if stay is None else min(self.AGAIN, stay / 2)):
                    return False                              # (twice, or it went on by itself just before)
                self.pressed[key, back] = now
            if mine is None and len(plays) >= MAX_PLAYS:
                raise ProjectError(f"At most {MAX_PLAYS} cue lists and looks can play at once. Stop one first.")
            new = {"key": key, **what, "level": mine["level"] if mine else self.ready.get((pid, key), 1.0)}
            if "list" in what:
                if to is not None:
                    cue = next((c for c in x["cues"] if c["id"] == to), None)
                    if cue is None:
                        raise NotFound("There is no such cue.")
                else:
                    cue = step(x, mine["cue"] if mine else None, -1 if back else 1) if mine or not back else None
                if cue is None:
                    if not x["cues"]:
                        raise ProjectError(f"The cue list “{x['name']}” is empty.")
                    return False                              # (at its end)
                new["cue"] = cue["id"]
            elif mine is not None and plays[-1] is mine:
                return False
            self._put(e, pid, [new if p is mine else p for p in plays] if auto is not None else [p for p in plays if p is not mine] + [new])
            self.ready.pop((pid, key), None)
            self.gone.pop(key, None)
            if auto is None and (pid, key) in self.held:      # (its place is on top now, also when the flash ends)
                self.held[pid, key] = (*self.held[pid, key][:2], ())
            self.desk.rev += 1
        if auto is None and pid == e.project and hasattr(e, "picked"):
            e.picked()                                        # (a recording that waits doesn't take over from this)
        if fade is None:
            row = next((r for r in self.rows(doc, [new])), None)
            fade = row["fade"] if row else programmer.FADE
        self.desk.refresh(pid, look_fade=fade, key=key)
        if auto is not None:
            with self.lock:
                self.save_at = self.save_at or now + 5.0      # (a chase doesn't write the disk ten times a second)
            e._bump(save=False)
        else:
            say = f"“{x['name']}”" + (f", cue {x['cues'].index(cue) + 1}" if "list" in what else "")
            e._bump(f"played {say}", by)
        return True

    def stop(self, pid, what=None, by=None, fade=None):
        """One playback, or (None) all of them."""
        e = self.desk.get_engine()
        self.desk.room(pid)
        fade, key = _fade(fade) if fade is not None else None, key_of(what) if what else None
        with self.lock:
            plays = e.plays.get(pid) or []
            gone = [p for p in plays if key is None or p["key"] == key]
            if not gone:
                return False
            self._put(e, pid, [p for p in plays if p not in gone])
            for p in gone:                                    # (it starts again where its fader is)
                level = self.held.pop((pid, p["key"]), (True, p["level"]))[1]
                self.ready.pop((pid, p["key"]), None)
                if level is not None and p["key"] != "look":
                    self.ready[pid, p["key"]] = level
                self.gone[p["key"]] = fade if fade is not None else programmer.FADE
            self.desk.rev += 1
        name = self.info.get(gone[0]["key"], {}).get("name")
        self.desk.refresh(pid, look_fade=fade, key=gone[-1]["key"])
        e._bump("stopped all cue lists" if len(gone) > 1 else f"stopped “{name}”" if name else "stopped a cue list", by)
        return True

    def level(self, pid, what, level, control=None):
        """How much of it shows: at once on the lights. What it holds (from nothing, or to nothing) and the saving follow."""
        e, key, level = self.desk.get_engine(), key_of(what), min(1.0, max(0.0, float(level)))
        with self.lock:
            plays = e.plays.get(pid) or []
            mine = next((p for p in plays if p["key"] == key), None)
            self.moved[pid, key] = control
            if (pid, key) in self.held:                       # (all of it shows while it flashes; this is where it goes afterwards)
                self.held[pid, key] = (self.held[pid, key][0], level, self.held[pid, key][2])
                return False
            if mine is None:
                self.ready[pid, key] = level
                return False
            if mine["level"] == level:
                return False
            self._put(e, pid, [{**p, "level": level} if p is mine else p for p in plays])
            st = e.paints.get("look")
            if st is not None and pid == e.project:
                st.level(key, level)
            self.crossed = self.crossed or (mine["level"] > 0) != (level > 0)
            self.save_at = self.desk.clock() + self.SAVE_AFTER
        self._run()
        return True

    def flash(self, pid, what, down, by=None):
        """All of it while a pad is held: a list that plays goes to its full level, another starts and stops again."""
        key, e = key_of(what), self.desk.get_engine()
        with self.lock:
            plays = e.plays.get(pid) or []
            mine, held = next((p for p in plays if p["key"] == key), None), self.held.get((pid, key))
            if down == (held is not None):
                return False
            if down and mine is None:
                ready = self.ready.get((pid, key))
                self.held[pid, key] = False, ready, ()
                self.ready[pid, key] = 1.0
                self.pressed.pop((key, False), None)
            elif down:                                        # (on top, so that all of it shows)
                self.held[pid, key] = True, mine["level"], tuple(p["key"] for p in plays[plays.index(mine) + 1:])
                self._put(e, pid, [p for p in plays if p is not mine] + [{**mine, "level": 1.0}])
            elif held[0]:                                     # (back under what it lay under)
                del self.held[pid, key]
                if mine is None:
                    return False
                rest = [p for p in plays if p is not mine]
                at = next((i for i, p in enumerate(rest) if p["key"] in held[2]), len(rest))
                self._put(e, pid, [*rest[:at], {**mine, "level": held[1]}, *rest[at:]])
        if down and mine is None:
            try:
                return self.go(pid, what, by, fade=0.0)
            except Exception:
                with self.lock:
                    self.held.pop((pid, key), None)
                    self.ready.pop((pid, key), None)
                    if ready is not None:
                        self.ready[pid, key] = ready
                raise
        if not held or held[0]:
            self.desk.refresh(pid, look_fade=0.0, key=key)
            st = e.paints.get("look")
            if st is not None and pid == e.project:
                st.level(key, 1.0 if down else held[1])
            with self.lock:
                self.save_at = self.desk.clock() + self.SAVE_AFTER
            self._run()
            return True
        return self.stop(pid, what, by, fade=0.0)

    # -- pages
    def slot(self, pid, n):
        """What is in place n (1 to 8) of the page now: {"list": id} | {"look": id}."""
        if isinstance(n, bool) or not isinstance(n, int) or not 1 <= n <= SLOTS:
            raise ProjectError(f"The place is a number, 1 to {SLOTS}.")
        page = self.page(pid)
        what = page["slots"][n - 1] if page else None
        if what is None:
            raise NotFound("That place is empty.")
        return what

    def page(self, pid, doc=None):
        """The page its faders and pads are on, or None: the project has none."""
        e = self.desk.get_engine()
        pages = (doc or e.store.looks(pid))["pages"]
        return next((x for x in pages if x["id"] == e.pages.get(pid)), pages[0] if pages else None)

    def turn_page(self, pid, by=1, to=None):
        e = self.desk.get_engine()
        pages = e.store.looks(pid)["pages"]
        if not pages:
            return None
        now = self.page(pid)
        new = next((x for x in pages if x["id"] == to), None) if to is not None else pages[(pages.index(now) + by) % len(pages)]
        if new is None:
            raise NotFound("There is no such page.")
        if new is not now or pid not in e.pages:
            with self.lock:
                e.pages = {**e.pages, pid: new["id"]}
                self.desk.rev += 1
                self.turns += 1                               # (every fader waits until it meets its new list's level)
            self.look_again(pid, True)
            e._bump()
        return new
