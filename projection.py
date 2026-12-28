"""What plays on a project's projectors (phase 13, docs/product/phase-13.md section 3).

The server never decodes or sends a frame for projection: output windows (web/output.html) draw everything. This
module keeps, per project and in memory only, what plays now (its "live state") and the windows that said they're open
(their heartbeats). Windows read it with GET /api/projects/{pid}/projection/live and follow the {"type": "projection",
"pid", "live"} messages on /ws.

The live state is up to two looks that crossfade, bottom first:

    {"rev": n, "test": null | pattern | {output id | "*": pattern},
     "looks": [{"id", "scene": id | null, "mapping": id,
                "surfaces": {surface id: {"source": id | null (black), "base": t, "rate": 1 | 0, "at": m}},
                "alpha": [from, to, start, length]}],
     "next": [source ids]}

Times are server seconds (time.time(), GET /api/time). A surface's media time is at + (now - base) * rate; a look's
weight is from + (to - from) * clamp((now - start) / length, 0, 1) (length 0: `to`). Weights add: a crossfade is the old
look going w -> 0 while the new one goes 0 -> 1. Each look lists every surface of its mapping. "next": media sources
that may come up soon (the Timeline's next scenes, the scenes and sources of the project's controls): windows keep
those videos open, paused at their start.

What plays is chosen by Hub.setup (the active mapping with each surface's setup feed: the state after a restart),
Hub.scene, Hub.switch (one surface, or "*" every surface of what shows) and Hub.black, from the API, the controls and
the editor. A show with a projection track, on the lights (the engine's Player) or in a Timeline Preview (Hub.preview),
takes the projection over: manual changes are refused (Busy) until it stops, and then the state from before it comes
back. With Calm on nothing is a cut: every change fades over at least CALM_FADE.
"""

import math
import re
import threading
import time

import projects

PATTERNS = projects.PROJ_PATTERNS
CALM_FADE = 0.5                    # s: with Calm on no change is a cut
MAX_FADE = projects.MAX_PROJ_FADE
STOP_FADE = 2.0                    # s: back to the state before a show (timeline.STOP_FADE), unless the stop said otherwise
TAKE_OVER = 0.5                    # s: what showed fades out as a show takes over (Calm on; off: a cut)
PREVIEW_TTL = 2.0                  # s: a Timeline Preview that sent no frame for this long has stopped
PREVIEW_SEEK = 0.25                # s: a preview frame this far from where its playhead would be is a seek (a crossfade)
PREVIEW_SEEK_FADE = 2.0            # s: the crossfade of a seek, as on the lights (timeline.DEFAULT_CUE_FADE)
PREVIEW_AHEAD = 1.0                # s: as timeline.PROJ_AHEAD
NEXT_AHEAD = 10.0                  # s: the Timeline's scenes this far ahead are prerolled
MAX_NEXT = 16                      # sources in "next"
WINDOW_TTL = 6.0                   # s: a window that hasn't sent a heartbeat for this long is gone
MAX_WINDOWS = 32                   # per project
MAX_ERRORS, MAX_ERROR_LEN = 16, 300
MAX_OFFSET_MS = 1e13               # a window's clock may be far off (a PC with no time sync): it is only shown
TICK = 0.05                        # s: the hub's own thread (shows, previews, fades that ended)
DOC_CHECK = 1.0                    # s: how often a project's projection.json is looked at for changes made elsewhere
BOUND_CHECK = 2.0                  # s: how often a project's controls are read again for "next"
TIME_SLACK = 0.05                  # s: a show look's media time is sent again when it is further off than this
ALPHA_SLACK = 0.02                 # ... and its weight
MATCH = 0.6                        # s: a show item is the same look as before when its media time is this close (timecode
#                                    followed in place moves up to timeline.TC_FOLLOW: the look is re-timed, not replaced)
WINDOW_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}\Z")


class Error(projects.ProjectError):
    """Something about a request the user can fix (a 400 with its text)."""


class Busy(Error):
    """A manual change while a show controls the projection (a 409)."""


class NoOutput(Error):
    """A heartbeat for an output the project doesn't have (a 404: the window says so)."""


def _pv_time(pv, now):
    """A preview playhead's show time now (it moves at its rate from where it was sent; a loop wraps)."""
    plan = pv["plan"]
    t = pv["t"] + (now - pv["at"]) * pv["rate"]
    if plan.loop and plan.length > 0:
        t %= plan.length
    return min(max(t, 0.0), plan.length)


def _pv_k(fade, now):
    """The weight of a preview's playhead during its seek's crossfade (1: none, or over)."""
    if fade is None or fade["dur"] <= 0:
        return 1.0
    return min(max((now - fade["start"]) / fade["dur"], 0.0), 1.0)


def _ramp(view, take, now):
    """A show's view while it takes over (take: {"start", "dur"}): its weights scaled by the take-over's ramp from 0 to 1,
    the stretch h cut at the ramp's end (the view is linear within h), so with the look leaving they add up to 1."""
    if view is None:
        return None
    h = view.get("h", 1.0)
    left = take["start"] + take["dur"] - now
    h2 = max(min(h, left), 0.05) if left > 1e-3 else h

    def k(x):
        return min(max((x - take["start"]) / take["dur"], 0.0), 1.0) if take["dur"] > 0 else 1.0
    items = []
    for it in view.get("items", []):
        w2 = it["w"] + (it["w2"] - it["w"]) * (h2 / h if h > 0 else 1.0)
        items.append({**it, "w": round(it["w"] * k(now), 4), "w2": round(w2 * k(now + h2), 4)})
    return {**view, "items": items, "h": round(h2, 3)}


def _fold(items, cap):
    """At most cap of the show's items [(item, mapping, assign)]: the one coming in most (the highest weight at the
    end of the stretch) as it is, the rest folded into the strongest of them now, at their summed weights (as a manual
    change during a crossfade folds the old looks). In their order."""
    if len(items) <= cap:
        return items
    order = sorted(range(len(items)), key=lambda i: (-items[i][0]["w2"], -items[i][0]["w"], items[i][0]["key"]))
    keep, rest = set(order[:cap - 1]), order[cap - 1:]
    host = max(rest, key=lambda i: (items[i][0]["w"], items[i][0]["w2"], items[i][0]["key"]))
    it = {**items[host][0], "w": min(1.0, round(sum(items[i][0]["w"] for i in rest), 4)),
          "w2": min(1.0, round(sum(items[i][0]["w2"] for i in rest), 4))}
    return [items[i] if i in keep else (it, items[i][1], items[i][2]) for i in range(len(items)) if i in keep or i == host]


def alpha_at(a, now):
    """A look's weight now ([from, to, start, length])."""
    fr, to, start, length = a
    if length <= 0:
        return to if now >= start else fr
    k = (now - start) / length
    return fr + (to - fr) * (0.0 if k <= 0 else 1.0 if k >= 1 else k)


def media_time(tl, now):
    """A surface's media time ({"base", "rate", "at"})."""
    return tl.get("at", 0.0) + (now - tl["base"]) * tl["rate"]


def _ended(a, now):
    return now >= a[2] + max(a[3], 0.0)


def _public(look):
    return {k: v for k, v in look.items() if not k.startswith("_")}


def _num(v, what, lo, hi):
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        raise Error(f"{what} must be a number.")
    try:
        f = float(v)
    except OverflowError:
        raise Error(f"{what} must be a number.") from None
    if not math.isfinite(f) or not lo <= f <= hi:
        raise Error(f"{what} must be between {lo:g} and {hi:g}.")
    return f


def _error_ok(e):
    """A window's error: a text, or an object of at most 8 texts (e.g. {"source": id, "state": "deleted", "text"})."""
    if isinstance(e, str):
        return len(e) <= MAX_ERROR_LEN
    return isinstance(e, dict) and len(e) <= 8 and all(
        isinstance(k, str) and len(k) <= 40 and (v is None or (isinstance(v, str) and len(v) <= MAX_ERROR_LEN))
        for k, v in e.items())


def _fade(fade, default):
    return default if fade is None else round(_num(fade, "fade", 0, MAX_FADE), 3)


class _Proj:
    """One project's state."""

    def __init__(self, doc, stamp, now):
        self.doc, self.stamp, self.checked = doc, stamp, now
        self.rev = int(time.time() * 1000)            # (above the last run's: windows ignore a live state with a lower rev)
        self.choice = {"kind": "setup"}               # what was chosen by hand: setup | scene | custom
        self.looks = []                               # the live looks (shown); while a driver owns it, the driver's
        self.owner = None                             # None | "show" | "preview"
        self.before = None                            # the look on top when a driver took over
        self.take = None                              # {"start", "dur"}: a driver taking over (its looks ramp in)
        self.show = None                              # the show on the lights: {"since", "next"} while it drives this
        self.preview = None                           # {"plan", "t", "rate", "at", "seen", "since"}
        self.test = None
        self.next = []
        self.bound, self.bound_at = ([], []), -1e9    # (scenes, sources) of the project's controls, when read
        self.windows = {}
        self.ids = 0


class Hub:
    """doc_of(pid): the project's clean projection section (projects.ProjectError: no such project). stamp_of(pid): what
    its file's cache is keyed by. calm_of(pid): is Calm on (must not take the engine's lock). show(): (pid,
    Player.projection_view(), calm, next scenes) of the show on the lights while it has a projection track, or None.
    stop_fade(): the fade of the last show stop (None: STOP_FADE). bound_of(pid): the project's control actions (dicts),
    for "next". threads: start the hub's thread once a project with a projection setup is used (tests drive tick()
    themselves)."""

    def __init__(self, doc_of, stamp_of=lambda pid: None, calm_of=lambda pid: True, show=lambda: None, clock=time.time,
                 log=print, stop_fade=lambda: None, bound_of=lambda pid: [], threads=True):
        self.doc_of, self.stamp_of, self.calm_of, self.show_of = doc_of, stamp_of, calm_of, show
        self.stop_fade, self.bound_of = stop_fade, bound_of
        self.clock, self.log, self.threads = clock, log, threads
        self.lock = threading.RLock()
        self.projects = {}
        self.version = 0                              # moves with every change of any project's live state
        self._thread = None
        self._running = False

    # -- the projects
    def _get(self, pid, now=None):
        now = self.clock() if now is None else now
        P = self.projects.get(pid)
        if P is None:
            doc = self.doc_of(pid)
            P = self.projects[pid] = _Proj(doc, self.stamp_of(pid), now)
            P.looks = self._target(P, now, fade=0.0, calm=False)
            self._wake(doc)
        elif now - P.checked >= DOC_CHECK:
            P.checked = now
            stamp = self.stamp_of(pid)
            if stamp != P.stamp:
                try:
                    doc = self.doc_of(pid)
                except projects.ProjectError:
                    doc = None
                if doc is not None:
                    P.doc, P.stamp = doc, stamp
                    self._follow_doc(pid, P, now)
        return P

    def touch(self, pid):
        """Make sure a project is followed (a show with a projection track starts on it, a project goes on the lights):
        its setup is read, and the hub's thread starts if it has one."""
        try:
            with self.lock:
                self._get(pid)
        except projects.ProjectError:
            pass

    def _wake(self, doc):
        if self.threads and not projects.projection_default(doc):
            self.start()

    def _bump(self, P):
        P.rev += 1
        self.version += 1

    def _look_id(self, P):
        P.ids += 1
        return f"L{P.ids}"

    # -- what a choice shows
    def _mapping(self, P, mid):
        return next((m for m in P.doc["mappings"] if m["id"] == mid), None)

    def _scene(self, P, sid):
        return next((s for s in P.doc["scenes"] if s["id"] == sid), None)

    def _scene_sources(self, P, sc):
        """(mapping, {surface: source}) a scene shows, or (None, None) if its mapping is gone."""
        m = self._mapping(P, sc.get("mapping"))
        if m is None:
            return None, None
        return m, {f["id"]: (sc["assign"][f["id"]] if f["id"] in sc["assign"] else f.get("source"))
                   for f in m["surfaces"]}

    def _resolve(self, P):
        """(mapping, scene id, {surface: source}) of P.choice on the current setup. A choice whose scene or mapping is
        gone falls back to the setup state; a custom choice gives new surfaces their setup feed, and a source that is
        gone makes way for the setup feed."""
        c = P.choice
        sources = {s["id"] for s in P.doc["sources"]}
        if c["kind"] == "scene":
            sc = self._scene(P, c["scene"])
            if sc is not None:
                m, assign = self._scene_sources(P, sc)
                if m is not None:
                    return m, sc["id"], assign
        if c["kind"] == "custom":
            m = self._mapping(P, c["mapping"])
            if m is not None:
                out = {}
                for f in m["surfaces"]:
                    src = c["assign"].get(f["id"], f.get("source"))
                    out[f["id"]] = src if src is None or src in sources else f.get("source")
                return m, None, out
        P.choice = {"kind": "setup"}
        m = self._mapping(P, P.doc.get("active"))
        if m is None:
            return None, None, {}
        return m, None, {f["id"]: f.get("source") for f in m["surfaces"]}

    def _target(self, P, now, fade, calm, restart=(), ref=None):
        """The looks after going to P.choice with that fade (Calm: at least CALM_FADE). Surfaces whose source doesn't
        change go on playing (same timeline as in the look on top, or in ref), unless restarted. A change during a
        crossfade folds the two old looks into the stronger one, at their summed weight. The looks as they are when
        nothing changes."""
        m, scene, assign = self._resolve(P)
        cur = ref if ref is not None else (P.looks[-1] if P.looks else None)
        t = round(now, 3)
        if m is None:
            new = None
        else:
            surfs = {}
            for sid, src in assign.items():
                old = cur["surfaces"].get(sid) if cur is not None and cur["mapping"] == m["id"] else None
                if old is not None and old["source"] == src and sid not in restart:
                    surfs[sid] = dict(old)
                else:
                    surfs[sid] = {"source": src, "base": t, "rate": 1, "at": 0.0}
            new = {"id": None, "scene": scene, "mapping": m["id"], "surfaces": surfs}
        if ref is None and cur is not None and new is not None and not restart and cur["mapping"] == new["mapping"] \
                and cur["scene"] == new["scene"] and cur["surfaces"] == new["surfaces"] and cur["alpha"][1] >= 1:
            return P.looks
        if new is None and not P.looks:
            return []
        if calm:
            fade = max(fade, CALM_FADE)
        if new is not None:
            new["id"] = self._look_id(P)
        if fade <= 0 or not P.looks:
            if new is None:
                return []
            new["alpha"] = [1, 1, t, 0] if fade <= 0 else [0, 1, t, round(fade, 3)]
            return [new]
        live = [(L, alpha_at(L["alpha"], now)) for L in P.looks]
        total = min(1.0, sum(w for _L, w in live))
        old = max(live, key=lambda x: x[1])[0]
        out = []
        if total > 1e-4:
            out.append({**old, "alpha": [round(total, 4), 0, t, round(fade, 3)]})
        if new is not None:
            new["alpha"] = [0, 1, t, round(fade, 3)]
            out.append(new)
        return out

    def _go(self, P, now, fade, calm, restart=(), ref=None):
        looks = self._target(P, now, fade, calm, restart, ref)
        if looks is not P.looks:
            P.looks = looks
            self._bump(P)

    def _follow_doc(self, pid, P, now):
        """The setup changed: what shows follows it (a scene that was edited, a setup feed, a mapping or source that is
        gone). With Calm on that fades over CALM_FADE, else it is a cut."""
        P.bound_at = -1e9
        self._wake(P.doc)
        if P.owner is None:
            self._go(P, now, 0.0, self.calm_of(pid))
        else:
            self._bump(P)                                 # (the show's looks are resolved again at the next tick)

    def doc_changed(self, pid, doc):
        """The project's projection section was saved (PUT): the live state follows it."""
        with self.lock:
            P = self.projects.get(pid)
            if P is None:
                if not projects.projection_default(doc):
                    self.touch(pid)
                return
            now = self.clock()
            P.doc, P.stamp, P.checked = doc, self.stamp_of(pid), now
            self._follow_doc(pid, P, now)

    def forget(self, pid):
        """A project was deleted."""
        with self.lock:
            if self.projects.pop(pid, None) is not None:
                self.version += 1

    # -- reading
    def live(self, pid):
        with self.lock:
            P = self._get(pid)
            return {"rev": P.rev, "test": P.test, "looks": [_public(L) for L in P.looks], "next": list(P.next)}

    def peek(self, pid):
        """What live() says, without the lock: for whoever holds the store's, which this hub takes under its own. None for a
        project that isn't followed. It can raise when something changes underneath."""
        P = self.projects.get(pid)
        return None if P is None else {"test": P.test, "looks": [_public(L) for L in list(P.looks)], "next": list(P.next)}

    def revs(self):
        """{pid: rev} of the projects with a live state (the /ws loop sends a message for each one that moved)."""
        with self.lock:
            return {pid: P.rev for pid, P in self.projects.items()}

    def owner(self, pid):
        """"show", "preview" or None: who controls the projection."""
        with self.lock:
            P = self.projects.get(pid)
            return P.owner if P is not None else None

    def _top(self, P, now):
        """The look on top: the one fading in or fully there."""
        return next((L for L in reversed(P.looks) if L["alpha"][1] > 0 or alpha_at(L["alpha"], now) > 0), None)

    def showing(self, pid, surface=None):
        """For pads that light while theirs shows: {"scene": the scene on top or None, "source": the source on top of
        `surface` ("*": the one every visible surface shows, else None)}. Nothing for a project not followed."""
        with self.lock:
            P = self.projects.get(pid)
            if P is None:
                return {"scene": None, "source": None}
            top = self._top(P, self.clock())
            if top is None:
                return {"scene": None, "source": None}
            src = None
            if surface is not None:
                m = self._mapping(P, top["mapping"])
                vis = {f["id"] for f in m["surfaces"] if f.get("visible", True)} if m else set()
                ids = [s for s in top["surfaces"] if s in vis] if surface == "*" else [surface]
                got = {top["surfaces"][s]["source"] for s in ids if s in top["surfaces"]}
                src = got.pop() if len(got) == 1 and len(ids) and all(s in top["surfaces"] for s in ids) else None
            return {"scene": top["scene"], "source": src}

    # -- changing it by hand
    def _manual(self, pid):
        P = self._get(pid)
        if P.owner is not None:
            raise Busy("The show controls the projection." if P.owner == "show"
                       else "The Timeline Preview controls the projection.")
        return P

    def setup(self, pid, fade=None, by=None):
        """The active mapping with each surface's setup feed. Returns the live state."""
        fade = _fade(fade, 0.0)
        calm = self.calm_of(pid)
        with self.lock:
            P = self._manual(pid)
            P.choice = {"kind": "setup"}
            self._go(P, self.clock(), fade, calm)
            return self.live(pid)

    def scene(self, pid, scene, fade=None, by=None):
        """Recall a scene (fade None: the scene's own). The scene already showing starts again from the beginning."""
        if not isinstance(scene, str) or not scene:
            raise Error("scene must be a scene id.")
        calm = self.calm_of(pid)
        with self.lock:
            P = self._manual(pid)
            sc = self._scene(P, scene)
            if sc is None:
                raise Error("This project has no such scene.")
            if self._mapping(P, sc.get("mapping")) is None:
                raise Error("This scene's mapping is gone: choose another one in the editor.")
            fade = _fade(fade, float(sc.get("fade", projects.PROJ_SCENE_FADE)))
            now = self.clock()
            top = self._top(P, now)
            again = P.choice.get("kind") == "scene" and P.choice.get("scene") == scene and top is not None \
                and top["scene"] == scene
            P.choice = {"kind": "scene", "scene": scene}
            self._go(P, now, fade, calm, restart=tuple(top["surfaces"]) if again else ())
            return self.live(pid)

    def scene_next(self, pid, scenes=None, fade=None, by=None):
        """The scene after the one showing, from `scenes` (default: all the project's scenes, in order)."""
        with self.lock:
            P = self._manual(pid)
            have = [s["id"] for s in P.doc["scenes"]]
            order = [s for s in scenes if s in have] if scenes else have
            if not order:
                raise Error("There are no scenes to step through.")
            top = self._top(P, self.clock())
            cur = top["scene"] if top is not None else None
            i = order.index(cur) if cur in order else -1
            nxt = order[(i + 1) % len(order)]
        return self.scene(pid, nxt, fade, by)

    def switch(self, pid, surface, source, fade=None, by=None):
        """`source` on `surface` ("*": every surface of what shows), source None: black. A new look copies the current
        one with that changed and crossfades to it; the switched surfaces start from the beginning (also the same source
        again: a retrigger). Error for a surface or source the project doesn't have, or a strange fade."""
        if not isinstance(surface, str) or not surface:
            raise Error("surface must be a surface id (or \"*\" for every surface).")
        if source is not None and (not isinstance(source, str) or not source):
            raise Error("source must be a source id (or null for black).")
        fade = _fade(fade, 0.0)
        calm = self.calm_of(pid)
        with self.lock:
            P = self._manual(pid)
            if source is not None and source not in {s["id"] for s in P.doc["sources"]}:
                raise Error("This project has no such source.")
            m, _scene, assign = self._resolve(P)
            if m is None:
                raise Error("This project has no mapping to show it on.")
            if surface != "*" and surface not in assign:
                raise Error("The mapping that shows has no such surface.")
            ids = list(assign) if surface == "*" else [surface]
            P.choice = {"kind": "custom", "mapping": m["id"], "assign": {**assign, **{s: source for s in ids}}}
            self._go(P, self.clock(), fade, calm, restart=tuple(ids))
            return self.live(pid)

    def black(self, pid, fade=None, by=None):
        """Every surface to black (fade None: projects.PROJ_SCENE_FADE)."""
        fade = _fade(fade, projects.PROJ_SCENE_FADE)
        calm = self.calm_of(pid)
        with self.lock:
            P = self._manual(pid)
            m, _scene, assign = self._resolve(P)
            if m is None:
                if P.looks:
                    P.looks = self._fade_out(P, self.clock(), max(fade, CALM_FADE) if calm else fade)
                    self._bump(P)
                return self.live(pid)
            P.choice = {"kind": "custom", "mapping": m["id"], "assign": {s: None for s in assign}}
            self._go(P, self.clock(), fade, calm)
            return self.live(pid)

    def _fade_out(self, P, now, fade):
        live = [(L, alpha_at(L["alpha"], now)) for L in P.looks]
        total = min(1.0, sum(w for _L, w in live))
        if fade <= 0 or total <= 1e-4:
            return []
        old = max(live, key=lambda x: x[1])[0]
        return [{**old, "alpha": [round(total, 4), 0, round(now, 3), round(fade, 3)]}]

    def test(self, pid, pattern, output=None):
        """A test pattern on every output (output None; clears the per-output ones) or on one output; pattern None: back
        to the content. Memory only: a restart clears it. live.test: null, a pattern, or {output id | "*": pattern}."""
        if pattern is not None and pattern not in PATTERNS:
            raise Error(f"pattern must be one of {', '.join(PATTERNS)}, or null.")
        if output is not None and (not isinstance(output, str) or not projects.PROJ_ID_RE.fullmatch(output)):
            raise Error("output must be an output id (or left out for every output).")
        with self.lock:
            P = self._get(pid)
            if output is None:
                new = pattern
            else:
                if output not in {o["id"] for o in P.doc["outputs"]}:
                    raise Error("This project has no such output.")
                cur = dict(P.test) if isinstance(P.test, dict) else ({"*": P.test} if P.test else {})
                if pattern is None:
                    cur.pop(output, None)
                else:
                    cur[output] = pattern
                new = (cur.get("*") if set(cur) == {"*"} else cur) or None
            if new != P.test:
                P.test = new
                self._bump(P)
            return self.live(pid)

    # -- Timeline Preview
    def preview(self, pid, plan, t, playing, drive=True):
        """A Timeline Preview's frame (timeline.Plan of the draft, show time t, playing or not): while it sends frames it
        drives the project's projection (the last driver wins); drive False, or no frame for PREVIEW_TTL, gives it back.
        A plan without a projection track drives nothing."""
        with self.lock:
            try:
                P = self._get(pid)
            except projects.ProjectError:
                return
            now = self.clock()
            if not drive or plan is None or not plan.projection_track():
                if P.preview is not None:
                    P.preview = None
                    self._drive(pid, P, now)
                return
            old = P.preview
            t = float(t)
            pos, outs, fade = 0, [], None
            if old is not None:
                pos, outs, fade = old["pos"], old["outs"], old["fade"]
                if abs(t - _pv_time(old, now)) > PREVIEW_SEEK:   # a seek or a jump: the old playhead crossfades out
                    k = _pv_k(fade, now)
                    outs = [{**o, "t": _pv_time(o, now), "at": now, "w": o["w"] * (1 - k)} for o in outs]
                    outs = [o for o in outs if o["w"] > 1e-4]
                    outs.append({"id": pos, "plan": old["plan"], "t": _pv_time(old, now), "rate": old["rate"],
                                 "at": now, "w": k})
                    while len(outs) > 2:                 # (at most three playheads: the weakest's weight to the next)
                        i = min(range(len(outs)), key=lambda j: outs[j]["w"])
                        w = outs.pop(i)["w"]
                        j = max(range(len(outs)), key=lambda j: outs[j]["w"])
                        outs[j] = {**outs[j], "w": outs[j]["w"] + w}
                    pos = old["pos"] + 1
                    d = PREVIEW_SEEK_FADE
                    if self.calm_of(pid):
                        d = max(d, CALM_FADE)
                    fade = {"start": now, "dur": d}
                elif fade is not None and now - fade["start"] >= fade["dur"]:
                    outs, fade = [], None
                outs = [{**o, "plan": plan if o["plan"].id == plan.id else o["plan"]} for o in outs]
            P.preview = {"plan": plan, "t": t, "rate": 1.0 if playing else 0.0, "at": now, "seen": now,
                         "since": old["since"] if old is not None else now, "pos": pos, "outs": outs, "fade": fade}
            self._wake(P.doc)
            self._drive(pid, P, now)

    def _preview_items(self, P, now, calm):
        """The preview's projection_view: its playhead, and while a seek crossfades, the playheads it left (each item's
        key carries its playhead, so a seek within one clip is two looks)."""
        pv = P.preview
        fade = pv["fade"]
        k = _pv_k(fade, now)
        heads = [(pv, k, lambda x: _pv_k(fade, x))]
        if fade is not None and k < 1:
            heads += [(o, o["w"] * (1 - k), (lambda o: lambda x: o["w"] * (1 - _pv_k(fade, x)))(o)) for o in pv["outs"]]
        ahead = PREVIEW_AHEAD
        if fade is not None and k < 1:
            ahead = min(ahead, max(fade["start"] + fade["dur"] - now, 0.05))
        views = []
        for _ in range(2):                               # (one h for all of them: the shortest)
            views = [(hd, w, wf, hd["plan"].projection_view(_pv_time(hd, now), hd["rate"] > 0, calm, ahead))
                     for hd, w, wf in heads]
            hs = [v["h"] for _hd, _w, _wf, v in views if v is not None]
            h = min(hs + [ahead])
            if all(abs(x - h) < 1e-6 for x in hs):
                break
            ahead = h
        items = []
        if all(v is None for *_x, v in views):
            return None
        for hd, w, wf, v in views:
            if v is None:
                continue
            w2 = wf(now + h)
            pid_ = hd["pos"] if hd is pv else hd["id"]
            for it in v["items"]:
                items.append({**it, "key": f"p{pid_}/{it['key']}", "w": round(it["w"] * w, 4),
                              "w2": round(it["w2"] * w2, 4)})
        return {"items": items, "h": round(h, 3)}

    # -- heartbeats
    def heartbeat(self, pid, body, host=None):
        """A window says it is open: {"output", "width", "height", "screen", "fps", "offset_ms", "errors": [text],
        "hidden", "left"?, "top"?, "id"?}. Returns {"ok": true, "t": server time}. Error for a body that isn't one."""
        if not isinstance(body, dict):
            raise Error("The heartbeat must be a JSON object.")
        out = body.get("output")
        if not isinstance(out, str) or not projects.PROJ_ID_RE.fullmatch(out):
            raise Error("output must be the id of an output.")
        hb = {"output": out}
        for k in ("width", "height"):
            v = body.get(k)
            if isinstance(v, bool) or not isinstance(v, int) or not 0 <= v <= 65536:
                raise Error(f"{k} must be a whole number of pixels (0 to 65536).")
            hb[k] = v
        scr = body.get("screen")
        if scr is not None and (not isinstance(scr, str) or len(scr) > 120):
            raise Error("screen must be the display's name (text, at most 120 characters) or null.")
        try:
            projects.check_text(scr)
        except projects.ProjectError:
            raise Error("screen has broken text in it.") from None
        hb["screen"] = scr
        hb["fps"] = round(_num(body.get("fps", 0) if body.get("fps") is not None else 0, "fps", 0, 1000), 1)
        off = body.get("offset_ms")
        hb["offset_ms"] = None if off is None else round(_num(off, "offset_ms", -MAX_OFFSET_MS, MAX_OFFSET_MS), 1)
        for k in ("left", "top"):                        # (the window's place on the desktop, CSS px: the kiosk command)
            v = body.get(k)
            if v is not None and (isinstance(v, bool) or not isinstance(v, int) or not -65536 <= v <= 65536):
                raise Error(f"{k} must be a whole number of pixels (-65536 to 65536) or null.")
            hb[k] = v
        hid = body.get("hidden", False)
        if not isinstance(hid, bool):
            raise Error("hidden must be true or false.")
        hb["hidden"] = hid
        errs = body.get("errors") if body.get("errors") is not None else []
        if not isinstance(errs, list) or len(errs) > MAX_ERRORS or not all(_error_ok(e) for e in errs):
            raise Error(f"errors must be a list of at most {MAX_ERRORS} texts of at most {MAX_ERROR_LEN} characters, or "
                        f"objects such as {{\"source\": id, \"state\": \"deleted\", \"text\": ...}} of such texts.")
        try:
            projects.check_text(errs)
        except projects.ProjectError:
            raise Error("errors has broken text in it.") from None
        hb["errors"] = list(errs)
        wid = body.get("id")
        if wid is not None and (not isinstance(wid, str) or not WINDOW_ID_RE.fullmatch(wid)):
            raise Error("id must be letters, digits, - or _ (at most 64).")
        hb["host"] = host if isinstance(host, str) else None
        key = wid or f"{host}|{out}|{scr}"
        with self.lock:
            P = self._get(pid)
            now = self.clock()
            if not any(o["id"] == out for o in P.doc["outputs"]):
                raise NoOutput(f"This project has no output “{out}”.")
            hb["id"], hb["seen"] = key, now
            P.windows = {k: w for k, w in P.windows.items() if now - w["seen"] < WINDOW_TTL}
            P.windows[key] = hb
            while len(P.windows) > MAX_WINDOWS:
                del P.windows[min(P.windows, key=lambda k: P.windows[k]["seen"])]
        return {"ok": True, "t": time.time()}

    def windows(self, pid):
        """The windows seen in the last WINDOW_TTL seconds: [{"id", "output", "known", "width", "height", "screen",
        "fps", "offset_ms", "hidden", "left", "top", "errors", "host", "age"}], by output (an output deleted since: left out)."""
        with self.lock:
            P = self._get(pid)
            now = self.clock()
            outs = {o["id"] for o in P.doc["outputs"]}
            P.windows = {k: w for k, w in P.windows.items() if now - w["seen"] < WINDOW_TTL and w["output"] in outs}
            return sorted(({**{k: v for k, v in w.items() if k != "seen"}, "age": round(now - w["seen"], 1)}
                           for w in P.windows.values()), key=lambda w: (w["output"], w["id"]))

    # -- time: shows, previews, fades that ended, "next"
    def tick(self, now=None):
        now = self.clock() if now is None else now
        try:
            show = self.show_of()
        except Exception as e:                           # (the hub must never stop over the show)
            if repr(e) != getattr(self, "_err", None):
                self._err = repr(e)
                self.log(f"! projection: the show's projection track can't be read ({e!r})")
            show = None
        with self.lock:
            spid = show[0] if show is not None else None
            if spid is not None and spid not in self.projects:
                try:
                    self._get(spid, now)
                except projects.ProjectError:
                    show, spid = None, None
            for pid, P in list(self.projects.items()):
                if pid != spid and P.show is not None:
                    P.show = None
                    self._drive(pid, P, now)
                if P.preview is not None and now - P.preview["seen"] > PREVIEW_TTL:
                    P.preview = None
                    self._drive(pid, P, now)
            if spid is not None:
                P = self.projects[spid]
                if P.show is None:
                    P.show = {"since": now}
                P.show.update(view=show[1], calm=bool(show[2]), scenes=list(show[3]) if len(show) > 3 else [])
            for pid, P in list(self.projects.items()):
                if P.owner is not None or P.show is not None or P.preview is not None:
                    self._drive(pid, P, now)
                self._prune(P, now)
                self._next(pid, P, now)

    def _prune(self, P, now):
        """Looks that have faded out go; once the top one is fully in, the ones under it go."""
        keep = [L for L in P.looks if not (L["alpha"][1] <= 1e-4 and _ended(L["alpha"], now))]
        top = keep[-1] if keep else None
        if top is not None and top["alpha"][1] >= 1 and _ended(top["alpha"], now) and len(keep) > 1:
            keep = [L for L in keep[:-1] if L.get("_leave") and not _ended(L["alpha"], now)] + [top]   # (a look leaving
            #                                                         as a show takes over stays until its fade ends)
        if len(keep) != len(P.looks):
            P.looks = keep
            self._bump(P)

    def _driver(self, P):
        """Who drives the project now: the most recent of the show on the lights and a preview, or None."""
        cands = []
        if P.show is not None and P.show.get("view") is not None:
            cands.append((P.show["since"], "show"))
        if P.preview is not None:
            cands.append((P.preview["since"], "preview"))
        return max(cands)[1] if cands else None

    def _drive(self, pid, P, now):
        """A show or a preview takes the projection, follows it, or gives it back (to the state before, with the stop's
        fade)."""
        who = self._driver(P)
        if who is None:
            if P.owner is not None:
                P.owner, P.take = None, None
                fade = self.stop_fade() if P.preview is None else None
                fade = STOP_FADE if fade is None else float(fade)
                P.looks = [L for L in P.looks if not L.get("_leave")]
                self._go(P, now, fade, self.calm_of(pid), ref=P.before or {"mapping": None, "surfaces": {}, "scene": None})
                P.before = None
            return
        if who == "show":
            view, calm = P.show["view"], P.show["calm"]
        else:
            calm = self.calm_of(pid)
            view = self._preview_items(P, now, calm)
        if P.owner is None or P.owner != who:            # (takes over: a crossfade from what showed, with Calm on; a cut
            if P.owner is None:                          # with Calm off)
                P.before = self._top(P, now)              # (its videos play on meanwhile: they come back where they are)
            P.owner = who
            fade = max(TAKE_OVER, CALM_FADE) if calm else 0.0
            leave = self._fade_out(P, now, fade)
            P.looks = [{**L, "_leave": True, "id": self._look_id(P)} for L in leave]
            P.take = {"start": now, "dur": fade} if fade > 0 else None   # (from black too: never a cut with Calm on)
            self._bump(P)
        take = P.take
        if take is not None:
            if now - take["start"] >= take["dur"]:
                P.take = None
            else:
                view = _ramp(view, take, now)
        new = self._reckon(P, view, now)
        if new != P.looks:
            P.looks = new
            self._bump(P)

    def _reckon(self, P, view, now):
        """The looks for the show's items (timeline: projection_view), sent again only where they no longer predict what
        plays: a media time off by over TIME_SLACK, a rate that changed, a weight off by over ALPHA_SLACK or a fade that
        ran its course while the weight still moves. At most two looks: more items than that (jumps during a crossfade)
        are folded (_fold), so the weights still add up to what the show says."""
        items = []
        for it in (view or {}).get("items", []):
            sc = self._scene(P, it["scene"])
            if sc is None or (it["w"] <= 1e-4 and it["w2"] <= 1e-4):
                continue
            m, assign = self._scene_sources(P, sc)
            if m is not None:
                items.append((it, m, assign))
        h, t = (view or {}).get("h", 1.0), round(now, 3)
        leave = [L for L in P.looks if L.get("_leave") and not _ended(L["alpha"], now)]
        items = _fold(items, max(1, 2 - len(leave)))
        old = [L for L in P.looks if not L.get("_leave")]
        used, out = set(), []
        for it, m, assign in items:
            match, best = None, MATCH                     # (the look of that clip nearest in media time: re-timed in place)
            for i, L in enumerate(old):
                if i in used or L.get("_key") != it["key"] or L["scene"] != it["scene"]:
                    continue
                off = abs(media_time(L["_tl"], now) - it["time"])
                if off <= best:
                    match, best = i, off
            if match is not None:
                used.add(match)
                L = dict(old[match])
            else:
                L = {"id": self._look_id(P), "_key": it["key"], "scene": it["scene"], "_tl": None}
            tl = L["_tl"]
            if tl is None or tl["rate"] != it["rate"] or abs(media_time(tl, now) - it["time"]) > TIME_SLACK:
                first = it.get("first")
                if it["rate"] and first is not None and it["time"] < first:   # (before its start: a timeline from the
                    tl = {"base": round(now + first - it["time"], 3), "rate": 1, "at": round(first, 3)}   # start on)
                elif it["rate"]:
                    tl = {"base": round(now - it["time"], 3), "rate": 1, "at": 0.0}
                else:
                    tl = {"base": t, "rate": 0, "at": round(it["time"], 3)}
            L["_tl"] = tl
            surfs = {sid: {"source": src, **tl} for sid, src in assign.items()}
            if L.get("mapping") != m["id"] or L.get("surfaces") != surfs:
                L["mapping"], L["surfaces"] = m["id"], surfs
            a = L.get("alpha")
            off = a is None or abs(alpha_at(a, now) - it["w"]) > ALPHA_SLACK
            if not off:                                   # (the fade sent must also go where the item goes: compared at the
                s = min(h, max(a[2] + a[3] - now, 0.0))   # end of the stretch they both cover; a pause stops a fade)
                if s > 1e-3:
                    off = abs(alpha_at(a, now + s) - (it["w"] + (it["w2"] - it["w"]) * s / h)) > ALPHA_SLACK
            ends = a is not None and now >= a[2] + a[3] - TICK * 1.2 and abs(it["w2"] - a[1]) > 1e-3
            if off or ends:
                w, w2 = round(it["w"], 4), round(it["w2"], 4)
                L["alpha"] = [w, w2, t, round(h, 3)] if abs(w2 - w) > 1e-4 else [w, w, t, 0]
            out.append((match if match is not None else len(old) + len(out), L))
        out.sort(key=lambda x: x[0])
        looks = leave + [L for _i, L in out]
        if len(looks) > 2:                                # (the two strongest, in their order)
            keep = sorted(range(len(looks)), key=lambda i: -alpha_at(looks[i]["alpha"], now))[:2]
            looks = [looks[i] for i in sorted(keep)]
        return looks

    def _next(self, pid, P, now):
        """"next": the media sources of the Timeline's coming scenes, then those of the project's controls."""
        if now - P.bound_at >= BOUND_CHECK:
            P.bound_at = now
            scenes, sources = [], []
            try:
                for a in self.bound_of(pid) or []:
                    if not isinstance(a, dict):
                        continue
                    if a.get("do") == "scene" and a.get("scene"):
                        scenes.append(a["scene"])
                    elif a.get("do") == "scene_next":
                        scenes += a.get("scenes") or [s["id"] for s in P.doc["scenes"]]
                    elif a.get("do") == "media" and a.get("source"):
                        sources.append(a["source"])
            except Exception as e:                       # (a controls file being written: next time)
                if repr(e) != getattr(self, "_err", None):
                    self._err = repr(e)
                    self.log(f"! projection: the controls can't be read ({e!r})")
            P.bound = (scenes, sources)
        scenes = []
        if P.owner == "show" and P.show is not None:
            scenes += P.show.get("scenes") or []
        elif P.owner == "preview" and P.preview is not None:
            pv = P.preview
            scenes += pv["plan"].projection_next(pv["t"] + (now - pv["at"]) * pv["rate"], NEXT_AHEAD)
        media = {s["id"] for s in P.doc["sources"] if s.get("kind") == "media"}
        out = []
        for sc in scenes + P.bound[0]:
            for src in projects.projection_sources_of(P.doc, sc):
                if src in media and src not in out:
                    out.append(src)
        for src in P.bound[1]:
            if src in media and src not in out:
                out.append(src)
        out = out[:MAX_NEXT]
        if out != P.next:
            P.next = out
            self._bump(P)

    # -- the thread
    def start(self):
        """The hub's own thread: tick() every TICK seconds (started once a project with a projection setup is used)."""
        with self.lock:
            if self._thread is not None and self._thread.is_alive():
                return
            self._running = True
            self._thread = threading.Thread(target=self._run, daemon=True, name="projection")
            self._thread.start()

    def running(self):
        return self._thread is not None and self._thread.is_alive()

    def stop(self):
        self._running = False

    def _run(self):
        while self._running:
            t0 = time.monotonic()
            try:
                self.tick()
            except Exception as e:
                if repr(e) != getattr(self, "_err", None):
                    self._err = repr(e)
                    self.log(f"! projection: {e!r}")
            time.sleep(max(0.005, TICK - (time.monotonic() - t0)))
