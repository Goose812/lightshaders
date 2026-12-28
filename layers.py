"""Layers: effects of the library on groups, on top of whatever Live plays (docs/timeline.md, "Layers").

A project can have up to MAX_LAYERS layers. Each is one effect on one group of the project at a level 0..1; they are
drawn bottom to top in their order over the frame of the mode (an effect, Music sync, a data mode). A layer covers
what is below it in its group in proportion to its level, as a show's track does.

Rendering is the timeline's own (timeline.Renderer): a layer is a track with one endless clip. So the group masks,
the build budget, building ahead, the 0.5 s crossfade of an edited effect, failing effects (dark, named, built again
later) and Calm behave as in a show, and strips outside a layer's group never run its effect. On top of that a layer
fades in over FADE once its effect is built, and out over FADE when it is turned off or removed; all layers fade out
together while a show plays or the lights are off (and come back after).

The engine keeps the lists per project in state.json ("layers": {project id: [...]}) and one Runtime for the project
on the lights. Without layers the engine never calls into this module, so the office's frames stay as they were."""

import re
import secrets
import threading

import numpy as np

import projects
import timeline

MAX_LAYERS = 8
FADE = 0.5                                       # s: a layer fades in, out, and all of them around a show, over this
KEYS = ("id", "group", "fx", "level", "on")
ID_RE = timeline.ID_RE


class LayerError(projects.ProjectError):
    """A list of layers that can't be used (a readable message, a 400 for the API)."""


class NotOnLights(LayerError):
    """Layers of a project that isn't on the lights (a 409 for the API)."""


def _level(v, what):
    if v is None:
        return 1.0
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        raise LayerError(f"{what}: level must be a number from 0 to 1.")
    x = timeline._real(v)
    if x is None or not 0 <= x <= 1:
        raise LayerError(f"{what}: level must be a number from 0 to 1.")
    return round(float(x), 3)


def clean(raw, groups, effects, old=()):
    """The whole list for PUT /api/layers, checked: [{"id", "group", "fx", "level", "on"}]. groups: the group ids of
    the project, effects: its effect ids. A layer that is stored already with the same group and effect passes even if
    that group or effect has gone since (it shows as missing), so the rest of the list can still be edited.
    LayerError (readable) for anything else."""
    if not isinstance(raw, list):
        raise LayerError("layers must be a list.")
    if len(raw) > MAX_LAYERS:
        raise LayerError(f"At most {MAX_LAYERS} layers.")
    groups, effects = set(groups or ()), set(effects or ())
    stored = {L["id"]: L for L in old or () if isinstance(L, dict)}
    out, ids = [], set()
    given = {L.get("id") for L in raw if isinstance(L, dict) and isinstance(L.get("id"), str)}
    for i, L in enumerate(raw):
        what = f"Layer {len(raw) - i} from the top"     # (the list is bottom first; the page shows the top first)
        if not isinstance(L, dict):
            raise LayerError(f"{what} isn't an object.")
        lid = L.get("id")
        if lid is None:
            lid = _new_id(ids | given)
        elif not isinstance(lid, str) or not ID_RE.fullmatch(lid):
            raise LayerError(f"{what}: id must be 1-60 letters, digits or - _ . :")
        if lid in ids:
            raise LayerError(f"Two layers have the id {lid}.")
        ids.add(lid)
        gid, fid = L.get("group"), L.get("fx")
        if not isinstance(gid, str) or not gid:
            raise LayerError(f"{what} needs a group.")
        if not isinstance(fid, str) or not fid:
            raise LayerError(f"{what} needs an effect.")
        was = stored.get(lid)
        kept = was is not None and was.get("group") == gid and was.get("fx") == fid
        if gid not in groups and not kept:
            raise LayerError(f"{what}: the project has no group {_show(gid)}.")
        if fid not in effects and not kept:
            raise LayerError(f"{what}: the library has no effect {_show(fid)}.")
        on = L.get("on", True)
        if not isinstance(on, bool):
            raise LayerError(f"{what}: on must be true or false.")
        out.append({"id": lid, "group": gid, "fx": fid, "level": _level(L.get("level"), what), "on": on})
    return out


def _show(s):
    s = re.sub(r"[\x00-\x1f\x7f]", "", s)
    return f"“{s[:60]}”"


def _new_id(taken):
    while True:
        lid = "l-" + secrets.token_hex(3)
        if lid not in taken:
            return lid


def lenient(raw):
    """state.json's "layers" -> {project id: [layer]}: what can be used of it, nothing that would break a frame (group
    and effect are checked when they render: a missing one renders nothing)."""
    out = {}
    if not isinstance(raw, dict):
        return out
    for pid, lst in raw.items():
        if not isinstance(pid, str) or not isinstance(lst, list):
            continue
        good, ids = [], set()
        for L in lst:
            if not isinstance(L, dict) or not isinstance(L.get("group"), str) or not isinstance(L.get("fx"), str) \
                    or "id" not in L:
                continue
            try:
                c = clean([L], {L["group"]}, {L["fx"]})[0]
            except LayerError:
                continue
            if c["id"] in ids:
                continue
            ids.add(c["id"])
            good.append(c)
            if len(good) == MAX_LAYERS:
                break
        if good:
            out[pid] = good
    return out


class _Plan:
    """What timeline.Renderer reads of a show (id, tracks, at(t)): one track per layer, one endless clip each, at the
    weight the Runtime worked out for this frame."""

    def __init__(self, pid, tracks, weights):
        self.id, self.tracks, self._w = pid, tracks, weights

    def at(self, t, calm=True):                      # (one endless clip: no edges, so Calm changes nothing here)
        return [[(tr["clips"][0], w)] if w > 1e-6 else [] for tr, w in zip(self.tracks, self._w)]


class Runtime:
    """The layers of the project on the lights, as the render thread draws them. set() (any thread) gives it the list;
    apply() (the render thread) draws them over the mode's frame."""

    def __init__(self, effects):
        self.lock = threading.Lock()
        self.effects = effects                   # timeline.Effects-like: the engine's _LiveEffects
        self.project = None
        self.items = []                          # the layers, plus removed ones still fading out ("gone")
        self.renderer = timeline.Renderer("layers")
        self.renderer.kind = "layer"
        self.gate = 0.0                          # 0..1: all layers, faded out during a show or while off
        self.error = None
        self._room = None

    def set(self, project, layers):
        """The list of a project (the one on the lights). A layer keeps its fade and its built effect by its id; a new
        one fades in once built; a removed one fades out where it was. A layer whose group or effect changed gets a
        new internal key, so nothing cuts: a new effect on the same group fades in over the old one, which stays
        until it is covered; on another group the old one fades out while the new one fades in."""
        with self.lock:
            if project != self.project:          # another project on the lights: nothing of the old one stays
                self.project, self.items = project, []
                self.renderer.drop()
                self.gate = 0.0
            live = [it for it in self.items if not it["gone"]]
            mine = {it["id"]: it for it in live}
            new = []
            for L in layers:
                it = mine.pop(L["id"], None)
                under = None
                if it is not None and (it["group"] != L["group"] or it["fx"] != L["fx"]):
                    if it["f"] > 0:              # the old look stays just below the new one while it goes
                        under = {**it, "gone": True, "under": None}
                        new.append(under)
                    it = None
                it = dict(it) if it is not None else {"f": 0.0, "lvl": float(L["level"]), "k": self._key(L["id"])}
                if under is not None and under["group"] == L["group"]:
                    under["under"] = it["k"]     # (the same group: held until the new effect covers it)
                it.update({k: L[k] for k in KEYS}, gone=False)
                new.append(it)
            for i, it in enumerate(self.items):  # removed, or fading out already: kept where they were
                if it["f"] > 0 and (it["gone"] or it["id"] in mine) and not any(x["k"] == it["k"] for x in new):
                    new.insert(min(i, len(new)), {**it, "gone": True})
            self.items = new

    _serial = 0

    def _key(self, lid):
        Runtime._serial += 1
        return f"{lid}#{Runtime._serial}"

    def busy(self):
        return bool(self.items)

    def _room_for(self, sizes, groups, key):
        if self._room is None or self._room.key != key:
            self._room = timeline.Room(sizes, groups, key=key)
        return self._room

    def apply(self, frames, sizes, groups, key, names, now, dt, calm, active):
        """frames (one (n, 3) array per strip) with the layers drawn over them. groups: the project's group masks
        (projects.group_masks), key: changes whenever the strips or masks do; names: group id -> name (for errors).
        active: false during a show or while the lights are off (all layers fade out, then nothing runs)."""
        step = max(float(dt), 0.0) / FADE
        r = self.renderer
        with self.lock:
            self.gate = min(1.0, self.gate + step) if active else max(0.0, self.gate - step)
            room = self._room_for(sizes, groups, key)
            pid = f"layers:{self.project}"
            tracks, weights, pending, keep = [], [], [], []
            for it in self.items:
                k = (pid, it["k"])
                ok = (it["on"] and not it["gone"] and self.effects.get(it["fx"]) is not None
                      and room.mask(it["group"]) is not None)
                built = k in r.clips or k in r.ready
                top = next((x for x in self.items if x["k"] == it.get("under") and not x["gone"]), None)                     if it["gone"] and it.get("under") else None
                if top is not None and top["on"] and top["f"] < 1:
                    pass                         # covered bit by bit by the new effect above it: holds
                elif top is not None and top["on"]:
                    it["f"] = max(0.0, it["f"] - step)   # the new one is in: the old fades out over FADE (a level
                                                         # under 1 covers it only partly, so never in one frame)
                elif ok and (built or it["f"] > 0):
                    it["f"] = min(1.0, it["f"] + step)
                elif not ok:
                    it["f"] = max(0.0, it["f"] - step)
                d = it["level"] - it["lvl"]      # a new level: no faster than 0 to 1 over FADE
                it["lvl"] += max(-step, min(step, d))
                if it["gone"] and it["f"] <= 0:
                    continue
                keep.append(it)
                tracks.append({"id": it["k"], "group": it["group"], "mute": False,
                               "clips": [{"key": it["k"], "fx": it["fx"], "track": names.get(it["group"], it["group"])}]})
                weights.append(it["f"] * it["lvl"] * self.gate)
                pending.append(1.0 if ok and not built and active else 0.0)
            self.items = keep
        if not any(w > 1e-6 for w in weights) and not any(pending):
            if r.clips or r.ready:
                r.drop()                         # nothing shows: the effects let go of their memory
            self.error = None
            return frames
        up = [(_Plan(pid, tracks, pending), 0.0, True)] if any(pending) else None
        base = np.concatenate([np.asarray(f, float) for f in frames]) if frames else np.zeros((0, 3))
        out = r.render([(_Plan(pid, tracks, weights), 0.0, 1.0)], room, self.effects, now, dt, calm, upcoming=up,
                       base=base)
        self.error = r.error
        return out

    def live(self):
        return {"on": self.gate > 0, "error": self.error}
