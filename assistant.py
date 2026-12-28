"""The assistant: what a Claude with the setup key did, undo, and the switch "Live on the lights" (docs/assistant.md).

Things reads and writes one item of a project (a group, a control, a show ...) through the functions the pages' own
requests use, with a check of what is there right before the write, so neither a tool nor undo saves over somebody else's
work. Assistant keeps the log, the setup key and the switch. mcp_setup.py has the tools."""

import copy
import errno
import hashlib
import hmac
import json
import secrets
import threading
import time
from pathlib import Path

import fx as fxlib
import programmer
import projects

MAX_LOG = 200                                    # entries
MAX_BYTES = 6 * 1024 * 1024                      # of assistant.json: the oldest entries lose their undo first
LOG_FILE, KEY_FILE = "assistant.json", "assistant-key.json"
KEY_HEADER, CLIENT_HEADER = "x-lightshaders-key", "x-lightshaders-client"
FIELDS = {"id", "at", "client", "by", "tool", "kind", "status", "project", "project_name", "area", "item", "item_name", "new", "what",
          "why", "data"}


class Refused(ValueError):
    """It can't be done; en and sv: why, for the person."""

    def __init__(self, en, sv):
        super().__init__(en)
        self.en, self.sv = en, sv


CHANGED = ("It was changed again since, so undoing would lose that change.",
           "Det har ändrats igen sedan dess, så den ändringen skulle gå förlorad.")
GONE = ("It can't be undone any more.", "Det går inte att ångra längre.")
LAYERS, PROGRAMMER = "Layers in Live", "the programmer"
SV = {LAYERS: "Lager i Live", PROGRAMMER: "programmeringen"}      # (what uses a thing, when that isn't somebody's own name)
CUE_ON = ("The cue that is on the lights isn't in that cue list. Go to another cue first.",
          "Cuen som är på lamporna finns inte i den cuelistan. Gå till en annan cue först.")
NO_PALETTE = ("A palette that was used there is gone, so it can't be undone.",
              "En palett som användes där är borta, så det går inte att ångra.")
LOOKS = {"palette": "palettes", "look": "looks", "list": "lists"}      # an area -> its key in a project's looks.json
IN_USE = ("The effect is in use now (on the lights, in Music sync, a layer, a show or on a button). Take it out of use first.",
          "Effekten används just nu (på lamporna, i Musiksynk, ett lager, en show eller på en knapp). Sluta använda den först.")
PLACED = ("Somebody has placed these fixtures or put them in a group since. Remove them in the Patch instead.",
          "Någon har placerat armaturerna eller lagt dem i en grupp sedan dess. Ta bort dem i Patch i stället.")


def rev(value):
    """A short fingerprint of an item, for "has it changed since I read it"."""
    return hashlib.sha1(json.dumps(value, sort_keys=True, ensure_ascii=False, default=str).encode("utf-8", "replace")).hexdigest()[:12]


def _find(items, iid):
    return next((x for x in items if x["id"] == iid), None)


def _with(items, iid, value):
    """The list with that item replaced (its place kept), added last, or (None) taken out."""
    if value is None:
        return [x for x in items if x["id"] != iid]
    if _find(items, iid) is None:
        return [*items, value]
    return [value if x["id"] == iid else x for x in items]


# ------------------------------------------------------------------ the project's things ----
class Things:
    """srv: what the server's own requests save through (server.py): save_show(pid, sid, show or None, check), projection_lock,
    projection_idle, wake(), desk() (programmer.Desk), looks_saved(pid). check(now) is called with the item as it is, under the lock the write needs, and raises to
    stop it. No file is read or written under the engine's lock."""

    def __init__(self, engine, srv):
        self.get_engine, self.srv = engine, srv

    @property
    def e(self):
        return self.get_engine()

    # -- reading
    def all(self, area, pid):
        """The project's items of an area: a list, by id for the patch ({mac: device}), by strip for the programmer (held_on),
        by key for what plays (plays)."""
        e = self.e
        if area in LOOKS:
            return e.store.looks(pid)[LOOKS[area]]
        if area == "programmer":
            return held_on(self.srv.desk()._desk(pid)["items"])
        if area == "playback":
            return self.plays(pid)
        if area == "group":
            return e.store.groups(pid)
        if area == "control":
            return e.store.controls(pid)
        if area == "show":
            return e.store.shows(pid)
        if area == "projection":
            return e.store.projection(pid)["scenes"]
        if area == "layers":
            return copy.deepcopy(e.layer_lists.get(pid) or [])
        if area == "effect":
            return e.fx.custom if pid == e.project else []
        if area == "patch":
            return e.store.fixtures_of(pid)
        raise KeyError(area)

    def get(self, area, pid, iid):
        items = self.all(area, pid)
        return items if area in ("layers", "patch") else _find(items, iid)

    def users(self, pid, area, iid):
        """The names of what uses a group, a control or a scene: effects, layers, shows and controls of its project. Of a
        palette, a look or a cue list: looks, cue lists and pages, and the programmer."""
        if area in LOOKS:
            return self._looks_users(pid, area, iid)
        e, key = self.e, json.dumps(str(iid), ensure_ascii=False)
        named = lambda x: str(x.get("name") or x.get("id"))[:60]
        fx = e.fx.custom if pid == e.project else (projects._read(e.store.paths(pid)["fx"], None) or {}).get("custom") or []
        out = [named(f) for f in list(fx) if isinstance(f, dict) and key in json.dumps(f.get("graph"), ensure_ascii=False)]
        out += [named(s) for s in e.store.shows(pid) if key in json.dumps(s["tracks"], ensure_ascii=False)]
        if area == "group" and any(L.get("group") == iid for L in e.layer_lists.get(pid) or []):
            out.append(LAYERS)
        if area == "show" and self.playing(pid) == iid:
            out.append("the lights")
        if area == "projection":
            out += [named(c) for c in e.store.controls(pid) if key in json.dumps(c.get("action"), ensure_ascii=False)]
        return out

    # -- writing: each returns the item as it was stored
    def put_group(self, pid, gid, value, check, by=None):
        e, st = self.e, self.e.store
        with st.lock:
            quiet = pid == e.project and not self.in_use(gid)
            cur = st.groups(pid)
            check(_find(cur, gid))
            new = st.set_groups(pid, _with(cur, gid, value))
        if quiet:                                     # (nothing on the lights uses it: they go on untouched)
            e.groups_quietly(pid)
        else:
            e.room_changed(pid, "changed the groups", by, True)
        self.srv.saved("groups", pid)
        return _find(new, gid)

    def put_control(self, pid, cid, value, check, by=None):
        st = self.e.store
        with st.lock:
            cur = st.controls(pid)
            check(_find(cur, cid))
            new = st.set_controls(pid, _with(cur, cid, value))
        self.e.controls_changed(pid, by)
        return _find(new, cid)

    def put_show(self, pid, sid, value, check, by=None):
        new = self.srv.save_show(pid, sid, value, check)
        if value is None:
            self.e.show_deleted(pid, sid, by=by)
        return new

    def put_projection(self, pid, sid, value, check, by=None):
        e = self.e
        with self.srv.projection_lock:
            check(_find(e.store.projection(pid)["scenes"], sid))
            new, applied, active = e.store.patch_projection(pid, [{"kind": "scene", "id": sid, "value": value}],
                                                            defer=self.srv.projection_idle)
            e.projection_changed(pid, new, patch=None if active else applied)
        self.srv.wake()
        return _find(new["scenes"], sid)

    def put_layers(self, pid, _iid, value, check, by=None):
        out = []
        self.e.set_layers(pid, value, by, check=check, made=out.extend)
        return out

    def add_fixtures(self, pid, spec, check, by=None):
        """-> {mac: the new device as it is stored}"""
        def change(st):
            with st.lock:
                check(st.fixtures_of(pid))
                macs = [d["mac"] for d in st.add_fixtures(pid, spec)]
                now = st.fixtures_of(pid)
                return {m: now[m] for m in macs}
        return self.e.project_devices(pid, change, by=by, what="added fixtures")

    def remove_fixtures(self, pid, macs, check, by=None):
        def change(st):
            with st.lock:
                check(st.fixtures_of(pid))
                if st.placed(pid, set(macs)):
                    raise Refused(*PLACED)
                st.remove_fixtures(pid, macs)
        self.e.project_devices(pid, change, by=by, what="removed fixtures")

    def set_values(self, pid, entries, check, by=None):
        """-> ({mac: its held values before}, {mac: after})"""
        macs = list(dict.fromkeys(x.get("mac") for x in entries if isinstance(x, dict) and isinstance(x.get("mac"), str)))

        def values(st):
            now = st.fixtures_of(pid)
            return {m: held(now.get(m)) for m in macs}

        def change(st):
            with st.lock:
                check(st.fixtures_of(pid))
                before = values(st)
                st.set_fixture_values(pid, entries)
                return before, values(st)
        return self.e.project_devices(pid, change, by=by, what="changed the held values of fixtures")

    # -- palettes, looks and cue lists: all in one file
    def _looks_users(self, pid, area, iid):
        doc, items = self.e.store.looks(pid), self.srv.desk()._desk(pid)["items"]
        if area == "palette":
            by = lambda held: any(iid in it.get("use", {}).values() for it in held)
            return [x["name"] for x in doc["looks"] if by(x["items"])] + ([PROGRAMMER] if by(items) else [])
        return (["the lights"] if any(p.get(area) == iid for p in self._playing(pid)) else []) + \
            [x["name"] for x in doc["lists"] if area == "look" and any(c["look"] == iid for c in x["cues"])] + \
            [x["name"] for x in doc["pages"] if {area: iid} in x["slots"]]

    def _put_looks(self, area, pid, iid, value, check):
        def change(doc):
            rows = doc[LOOKS[area]]
            check(_find(rows, iid))
            on = self.plays(pid).get(f"q:{iid}") if area == "list" and value is not None else None
            if on and not any(c.get("id") == on["cue"] for c in value.get("cues") or ()):
                raise Refused(*CUE_ON)
            return {**doc, LOOKS[area]: _with(rows, iid, value)}
        new = self.e.store.change_looks(pid, change)
        self.srv.looks_saved(pid)
        return _find(new[LOOKS[area]], iid)

    def put_palette(self, pid, iid, value, check, by=None):
        return self._put_looks("palette", pid, iid, value, check)

    def put_look(self, pid, iid, value, check, by=None):
        return self._put_looks("look", pid, iid, value, check)

    def put_list(self, pid, iid, value, check, by=None):
        return self._put_looks("list", pid, iid, value, check)

    def looks_now(self, pid):
        """{"palette" | "look" | "list": the ids that what is on the lights uses}: also all looks of a cue list that plays, since
        its cues can go on by themselves."""
        e, out = self.e, {k: set() for k in LOOKS}
        if pid != e.project:
            return out
        doc, plays, desk = e.store.looks(pid), self._playing(pid), self.srv.desk()
        out["list"] = {p["list"] for p in plays if p.get("list")}
        out["look"] = {p["look"] for p in plays if p.get("look")} | \
            {c["look"] for x in doc["lists"] if x["id"] in out["list"] for c in x["cues"]}
        held = [x["items"] for x in doc["looks"] if x["id"] in out["look"]] + ([desk._desk(pid)["items"]] if desk.live == pid else [])
        out["palette"] = {p for items in held for it in items for p in it.get("use", {}).values()}
        return out

    # -- the programmer, and what plays
    def restore_programmer(self, pid, d, by=None):
        """The strips the assistant changed hold what they held before, if nobody has changed those strips since. What others
        have set on other lights stays."""
        desk = self.srv.desk()
        now = desk._desk(pid)["items"]
        if not self._held_same(held_on(now), d):
            raise Refused(*CHANGED)
        there = {p["id"] for p in self.e.store.looks(pid)["palettes"]}
        back = [it for items in d["before"].values() for it in items]
        if any(p not in there for it in back for p in it.get("use", {}).values()):
            raise Refused(*NO_PALETTE)
        have = {programmer._key(it) for it in back}
        gone = [place_of(it) for items in d["after"].values() for it in items if programmer._key(it) not in have]
        try:                                          # (its rev is checked again under the desk's lock)
            desk.set(pid, {"put": gone + back, "rev": desk.items_rev({"items": now})}, by)
        except programmer.Refused:
            raise Refused(*CHANGED) from None
        self.e._bump(save=False)

    @staticmethod
    def _held_same(items, d):
        return all((items.get(k) or []) == v for k, v in d["after"].items())

    def plays(self, pid):
        """{"programmer": is it on the lights, a playback's key: {"list", "cue"} | {"look"}}, without levels."""
        e, desk = self.e, self.srv.desk()
        if pid != e.project:
            return {}
        return {"programmer": desk.live == pid, **{p["key"]: {k: p[k] for k in ("list", "cue", "look") if p.get(k)} for p in e.plays.get(pid) or ()}}

    def _playing(self, pid):
        return [p for k, p in self.plays(pid).items() if k != "programmer"]

    def play_as(self, pid, key, want, by=None):
        """A playback as plays() had it: None: stopped. (One that starts again lies on top.)"""
        desk = self.srv.desk()
        if key == "programmer":
            desk.set_live(pid, bool(want), by)
        elif key == "look":                           # (the one played on the page Programmer)
            desk.play(pid, want and want["look"], by)
        elif want is None:
            k, _, iid = key.partition(":")
            desk.player.stop(pid, {"list" if k == "q" else "look": iid}, by)
        else:
            desk.player.go(pid, {k: v for k, v in want.items() if k != "cue"}, by, to=want.get("cue"))

    # -- what is on the lights now
    def in_use(self, iid):
        """Whether the project on the lights uses that id in anything that shows now, or that can start by itself: the look,
        Music sync's effects, layers, the show, what the projectors show, power budgets and switches. By looking for the id
        in all of it, so it can say yes too often, never too seldom (what can't be read counts as in use)."""
        try:
            return json.dumps(iid) in self._on_now()
        except Exception:                             # (a project being switched, a file held open)
            return True

    def playing(self, pid):
        """The show of that project that is on the lights now, or None."""
        e, plan = self.e, self.e.player.plan
        return plan.id if pid == e.project and e.show_on() and plan is not None else None

    def _on_now(self):
        # Without the engine's lock and the projection hub's: this is asked under the store's (a write's check), and both take
        # it under their own, so waiting for them here could stop the lights for good (tests: the order of the locks). What
        # changes underneath raises, which counts as in use.
        e = self.e
        pid, parts, ids = e.project, [e.layer_lists.get(e.project)], {e._fx_now()}
        ids |= {L["fx"] for L in e.layer_lists.get(pid) or []}
        if e.mode_id == "manual":
            parts.append(dict(e.modes["manual"].settings))
        if e.mode_id == "music":
            ids |= {f["id"] for f in e.fx.all() if f.get("pool")}
        sid = self.playing(pid)
        fx = {f["id"]: f for f in e.fx.all()}
        if sid is not None:
            show = e.store.show(pid, sid)
            parts.append(show)
            ids |= {c.get("fx") for t in show["tracks"] for c in t["clips"]}
        hub = getattr(e, "_projection_hub", None)         # (not e.projection: that makes it, under the engine's lock)
        live = hub.peek(pid) if hub is not None else None
        parts += [e.store.outputs(pid), e.store.projection(pid) if live is None else live]     # (not followed: all of it)
        return json.dumps([parts, [fx[i] for i in ids if i in fx]], ensure_ascii=True, default=str)


def _text(x):
    return json.dumps(x, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()


def place_of(it):
    return {k: it[k] for k in ("mac", "output", "from", "to") if k in it}


def held_on(items, at=False):
    """The programmer's items by strip, {"mac output": [item, ...]}, the one on top last. Without "at", the angles an aim gave,
    to compare: they follow the room. With it to put them back: then a head comes back the same way round."""
    out = {}
    for it in items:
        out.setdefault(f"{it['mac']} {it['output']}", []).append({k: v for k, v in it.items() if at or k != "at"})
    return out


def held(device):
    return dict(((device or {}).get("fixture") or {}).get("values") or {})


# ------------------------------------------------------------------ the log ----
class Assistant:
    """srv: Things' (server.py). lights: the Mcp, whose put_back undoes a play_effect."""

    def __init__(self, engine, srv, lights, log=print):
        self.get_engine, self.things, self.lights, self.say = engine, Things(engine, srv), lights, log
        self.lock, self.root = threading.RLock(), None
        self.writing = threading.Lock()
        self._fresh(None)

    def _fresh(self, root):
        self.root, self.entries, self.n, self.key_now = root, [], 0, None
        self.texts = {}                               # (id, status) -> the entry as it stands in the file
        self.live, self.connected, self.rev = False, None, 1
        self.log_read = self.key_read = False         # (a file that another program holds open is read at the next call)

    def _here(self):
        """The data folder's log (another folder: the sandbox, a test). Under self.lock."""
        root = Path(self.get_engine().store.root)
        if root != self.root:
            self._fresh(root)
        if not self.log_read:
            raw = projects._read_file(root / LOG_FILE)
            if raw is not projects._LOCKED:
                self.log_read, lst, old = True, raw.get("log") if isinstance(raw, dict) else None, []
                for x in lst if isinstance(lst, list) else []:
                    if isinstance(x, dict) and x.keys() >= FIELDS and isinstance(x["id"], int) and isinstance(x["what"], dict) and \
                            (x["data"] is None or isinstance(x["data"], dict)):
                        old.append(x)
                n = max([x["id"] for x in old] + [0])
                for x in self.entries:                # (made while the file couldn't be read: they come after its own)
                    x["id"] += n
                self.entries, self.n = [*old, *self.entries][-MAX_LOG:], self.n + n
        if not self.key_read:
            key = projects._read_file(root / KEY_FILE)
            if key is not projects._LOCKED:
                self.key_read, key = True, key.get("key") if isinstance(key, dict) else None
                self.key_now = key if isinstance(key, str) and len(key) >= 20 else None
        return root

    def warm(self):
        """Before the lights start: read the log and encode it, so that a full one (0.1 s each) doesn't stop them later.
        Never in the way of a start."""
        try:
            with self.lock:
                self._here()
                if self.log_read:
                    self.texts = {(x["id"], x["status"]): _text(x) for x in self.entries}
        except Exception as err:
            self.say(f"! {LOG_FILE} couldn't be read ({err!r})")

    # -- the setup key
    def key(self, new=False):
        with self.lock:
            root = self._here()
            if not self.key_read:                     # (never a new key over one that can't be read now)
                raise PermissionError(errno.EACCES, "another program holds the setup key's file open", str(root / KEY_FILE))
            if new or self.key_now is None:
                key = "ls-" + secrets.token_urlsafe(24)
                projects._write(root / KEY_FILE, {"key": key})
                self.key_now = key
            return self.key_now

    def check(self, given):
        """Whether that is the setup key."""
        with self.lock:
            self._here()
            return self.key_now is not None and isinstance(given, str) and \
                hmac.compare_digest(given.encode("utf-8", "replace"), self.key_now.encode())

    # -- the switch
    def set_live(self, on, by=None):
        with self.lock:
            self._here()
            if self.live == bool(on):
                return
            self.live = bool(on)
        self._moved(f"turned Live on the lights {'on' if on else 'off'}", by)

    def _moved(self, what=None, by=None):
        with self.lock:
            self.rev += 1
        self.get_engine()._bump(what, by, save=False)

    # -- entries
    def add(self, tool, kind, status, client, by=None, project=None, area=None, item=None, name=None, new=False, what=None,
            why=None, told=None, data=None):
        """why: a refusal's reason for the person {"en", "sv"}, told: what the Claude was told. data: what undo needs ({"before", "after"} of the item, or what its area keeps)."""
        called = self.get_engine()._show_project_name(project) if project else None
        with self.lock:
            self._here()
            self.n += 1
            self.entries.append({"id": self.n, "at": time.time(), "client": client, "by": by, "tool": tool, "kind": kind,
                                 "status": status, "project": project,
                                 "project_name": called,
                                 "area": area, "item": item, "item_name": name, "new": bool(new), "what": what, "why": why, "told": told,
                                 "data": copy.deepcopy(data)})
            self.entries = self.entries[-MAX_LOG:]
            self.connected = time.time()
        self._moved()
        if kind != "read":                            # (what was read goes to the file with the next change)
            self._write()

    def called(self):
        with self.lock:
            self._here()
            first, self.connected = self.connected is None, time.time()
        if first:                                     # (the panel says that a Claude is connected)
            self._moved()

    def _write(self):
        """The log's file. Each entry is encoded once and its text kept: encoding all of a full log for every change (5 MB of
        shows) would hold the interpreter, and the lights, for a third of a second. The oldest entries lose their undo when
        it gets too big, here and in the file."""
        with self.writing:
            with self.lock:
                root, rows = self._here(), [(x, (x["id"], x["status"])) for x in self.entries]
                if not self.log_read:                 # (it goes to the file with the next change)
                    return
                old = self.texts
            kept, room, full = {}, MAX_BYTES, False
            try:
                for x, k in reversed(rows):
                    t = old.get(k) or _text(x)
                    if (full or len(t) > room) and x["data"] is not None:
                        full, x["data"] = True, None
                        t = _text(x)
                    kept[k] = t
                    room -= len(t)
                with self.lock:
                    if root == self.root:
                        self.texts = kept
                projects._write_bytes(root / LOG_FILE, b'{"version":1,"log":[\n' + b",\n".join(kept[k] for _x, k in rows) + b"\n]}")
            except (OSError, ValueError) as err:      # (the change is made: a full disk doesn't undo that)
                self.say(f"! {LOG_FILE} couldn't be written ({err!r})")

    # -- undo
    def _state(self, x, seen):
        """An entry's "undo" (docs/assistant.md). seen: a dict that keeps what was read, for one answer."""
        d = x.get("data")
        if x["status"] != "done" or x["kind"] == "read":
            return "no"
        if d is None:
            return "gone" if x["kind"] == "change" else "no"
        e, area, pid = self.get_engine(), x["area"], x["project"]
        if d.get("play"):
            with e.lock:
                last = next((y["id"] for y in reversed(self.entries)
                             if y["status"] == "done" and (y.get("data") or {}).get("play")), None)
                same = self.lights.before is not None and self.lights.steps and self.lights.steps[-1]["mine"] and self.lights.left == self.lights._shown(e)
            return "yes" if same and last == x["id"] else "changed"
        if not e.store.exists(pid) or (area in ("effect", "layers", "playback") and pid != e.project):
            return "gone"
        if (area, pid) not in seen:
            try:
                seen[area, pid] = self.things.all(area, pid)
            except (projects.ProjectError, OSError):
                seen[area, pid] = None
        items = seen[area, pid]
        if items is None:
            return "gone"
        if self._same(area, items, x["item"], d):
            return "yes"
        here = area in ("layers", "playback") or (
            all(m in items for m in (d.get("added") or d.get("after") or ())) if area == "patch" else
            any(k in items for k in d["after"]) if area == "programmer" else _find(items, x["item"]) is not None)
        return "changed" if here else "removed"

    @staticmethod
    def _same(area, items, iid, d):
        """Whether the item is as the assistant left it."""
        if area == "layers":
            return items == d["after"]
        if area == "programmer":
            return Things._held_same(items, d)
        if area == "playback":
            return items.get(d["key"]) == d["after"]
        if area == "patch":
            if "added" in d:
                return all(items.get(m) == dev for m, dev in d["added"].items())
            return all(m in items and held(items[m]) == v for m, v in d["after"].items())
        now = _find(items, iid)
        if area == "effect":
            return now is not None and fxlib.rev(now) == fxlib.rev(d["after"])
        return now == d["after"]

    def undo(self, eid, by=None):
        with self.lock:
            self._here()
            x = next((x for x in self.entries if x["id"] == eid), None)
        if x is None or x["status"] == "undone":
            raise Refused(*GONE)
        d = x["data"]                                 # (before the state: a full log may drop it meanwhile)
        state = self._state(x, {})
        if state != "yes":
            raise Refused(*(CHANGED if state in ("changed", "removed") else GONE))
        area, pid, iid = x["area"], x["project"], x["item"]

        def check(now):                               # (again, under the lock of the write)
            items = now if area in ("layers", "patch") else [now] if now is not None else []      # (the programmer checks its own)
            if not self._same(area, items, iid, d):
                raise Refused(*CHANGED)
        t = self.things
        if d.get("play"):
            if not self.lights.undo_play(by):
                raise Refused(*CHANGED)
        elif area == "effect":
            self._undo_effect(iid, d, by)
        elif area == "patch" and "added" in d:
            t.remove_fixtures(pid, list(d["added"]), check, by)
        elif area == "patch":
            t.set_values(pid, [{"mac": m, "values": {k: d["before"][m].get(k) for k in {**d["before"][m], **v}}}
                               for m, v in d["after"].items()], check, by)
        elif area == "programmer":
            t.restore_programmer(pid, d, by)
        elif area == "playback":
            try:
                t.play_as(pid, d["key"], d["before"], by)
            except (programmer.Refused, projects.NotFound):      # (another project went on the lights, or its look is gone)
                raise Refused(*GONE) from None
        else:
            uses = t.users(pid, area, iid) if d["before"] is None and area in ("group", "control", "projection", "show", *LOOKS) else []
            if uses:                                  # (taking it away would leave them dark, or without their fader)
                if uses[0] == "the lights" and area in LOOKS:
                    raise Refused("It is on the lights now. Stop it first.", "Det spelas på lamporna just nu. Stoppa det först.")
                if uses[0] == "the lights":
                    raise Refused("This show is playing on the lights. Stop it first.",
                                  "Showen spelas på lamporna just nu. Stoppa den först.")
                some = ", ".join(uses[:3]) + (" …" if len(uses) > 3 else "")
                raise Refused(f"This is used by: {some}. Undo or change that first.",
                              f"Det här används av: {', '.join(SV.get(u, u) for u in uses[:3]) + (' …' if len(uses) > 3 else '')}. "
                              "Ångra eller ändra det först.")
            getattr(t, "put_" + area)(pid, iid, d["before"], check, by)
        with self.lock:
            x["status"] = "undone"
        self._moved("undid what the assistant changed", by)
        self._write()

    def _undo_effect(self, fid, d, by):
        e = self.get_engine()
        if d["before"] is None:
            use = self.lights._in_use(e)
            done = e.unmake_fx(fid, fxlib.rev(d["after"]), lambda fx: e._fx_now() == fid or fx.get("pool") or fid in use["shows"]
                               or fid in use["buttons"] or fid in use["layers"](), by)
            if not done:
                raise Refused(*(IN_USE if done is None else CHANGED))
        elif not e.restore_fx(d["before"], fxlib.rev(d["after"]), by):
            raise Refused(*CHANGED)

    # -- for the page
    def view(self, tools):
        with self.lock:
            self._here()
            rows, out = [dict(x) for x in reversed(self.entries)], {"rev": self.rev, "live": self.live, "connected": self.connected}
        seen = {}
        return {**out, "tools": tools,
                "log": [{**{k: v for k, v in x.items() if k != "data"}, "undo": self._state(x, seen)} for x in rows]}

    def state(self):
        """For /api/state and /ws: no file is read for it."""
        with self.lock:
            return {"rev": self.rev, "live": self.live}
