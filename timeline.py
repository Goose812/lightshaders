"""Shows: effect clips on tracks, cues and GO (docs/timeline.md).

A show belongs to a project (projects.py: shows.json, the office's mapping/shows.json). It has tracks, one
per group (or the whole room), each with clips of ordinary library effects, and cues: named points on the
ruler, some of them holds that wait for GO. This module is shared by the engine (the `show` mode on the
lights) and the Timeline's preview (the simulator):

- the format: clean_show / clean_shows (validation, limits, unknown keys kept, numbers rounded)
- rendering at time t: Plan (each clip's window and envelope) and Renderer (each clip's effect over the
  whole layout with calm, times its envelope and its track's group mask, tracks layered bottom to top)
- the transport: Player (play, pause, GO, Back, holds, loop, crossfades between positions)
- preview(): a draft show at time t on a project's own room, with the simulator's time budget

With Calm on nothing here blinks: an edge without a fade gets MIN_FADE, two clips that touch with no fade crossfade
over MIN_FADE around the edge, a jump to a cue crossfades with the cue's fade (at least MIN_FADE), and a clip whose
effect changes (edited, deleted, calm toggled) crossfades to its new look. With Calm off (a per-project setting, or a
cue's `calm: false`) a fade of 0 is a cut, at a clip's edge and at a jump. Effects animate in real time whatever the
playhead does: a hold, a pause or a jump never restarts or freezes them.
"""

import collections
import hashlib
import itertools
import json
import math
import re
import threading
import time
import uuid

import numpy as np

import graph
import projects
import scenes
import timecode
from modes_base import SyntheticAudio, make_look

MAX_SHOWS = 32                     # per project
MAX_TRACKS = 8                     # per show
MAX_CLIPS = 400                    # per show, all tracks together
MAX_CUES = 200                     # per show
MAX_LENGTH = 14400.0               # s (4 h)
MIN_LENGTH = 1.0
MIN_CLIP = 0.5                     # s
MAX_CUE_FADE = 30.0
DEFAULT_CUE_FADE = 2.0
STOP_FADE = 2.0
MIN_FADE = 0.3                     # s: no cut is ever harder than this
MAX_OVERLAP = 2                    # clips of one track playing at once (they crossfade)
MAX_BYTES = 1024 * 1024            # shows.json (and one show)
NEW_LENGTH = 300.0
EDGE = 0.005                       # s: clip edges and cues this close count as touching
RESET_BLEND = 0.5                  # s: a clip whose look changed crossfades to the new one over this
CATCH_UP = 0.2                     # s: a part hidden under an opaque track is advanced about this often
POOL = True                        # short strips of a clip drawn together (scenes.Show pool; Room.classes)
CATCH_FRAMES = 8                   # (that, in frames: each clip and strip on a frame of its own)
BUILD_BUDGET = 0.006               # s: the most a frame spends building effects (at least one is built)
PREPARE_IF_UNDER = 0.020           # s: a frame that took less than this builds one upcoming clip ahead
RETRY, RETRY_MAX = 2.0, 30.0       # s: an effect that failed is built again after this (longer each time)
MAX_POSITIONS = 3                  # playhead positions crossfading at once (the newest + 2 fading out); more
DROP_FADE = MIN_FADE               # s: a position beyond those fades out on its own over this (never a jump)
MAX_DYING = 8
MAX_EFFECT_DT = 0.1                # s: the most effects advance in one frame (the engine's cap)
LOOKAHEAD = 2.0                    # s: clips this far ahead of the playhead are built before they're needed
DUE_SOON = 1.0                     # s: clips this close (and the next cue's) are built ahead even in a busy frame
GO_LOCKOUT = 0.5                   # s: a GO or Back this soon after the last one is ignored (a double click,
                                   # a double tap, a bouncy pad): shared by the screen, phones and controls
IGNORED_FOR = 2.0                  # s: how long live.show.ignored reports an ignored press
ID_RE = re.compile(r"(?!\.+$)[A-Za-z0-9_.:-]{1,60}")      # (never only dots: "." and ".." leave a URL)
DEFAULT_COLOURS = ["#ff8a3d", "#ff5e62", "#ffc371"]
SHOW_KEYS = ("id", "name", "length", "loop", "tracks", "cues")
TRACK_KEYS = ("id", "name", "group", "mute", "clips")
CLIP_KEYS = ("id", "fx", "start", "length", "fade_in", "fade_out", "level")
# The projection track (phase 13): at most one a show, {"kind": "projection", "clips": [...]} whose clips have "scene" (a
# projection scene) instead of "fx", and an optional "in" (s: the media time at the clip's start: the videos of a scene clip
# play at show time - clip start + in). It renders nothing on the LEDs; the Player says what it shows
# (Player.projection_view, projection.py).
PROJ_TRACK_KEYS = ("id", "name", "kind", "mute", "clips")
PROJ_CLIP_KEYS = ("id", "scene", "start", "length", "fade_in", "fade_out", "level", "in")
PROJ_AHEAD = 1.0                   # s: the longest stretch a look's fade is sent ahead for
PROJ_CALM_FADE = 0.5               # s: with Calm on, no projection clip fades faster (projection.CALM_FADE)
PROJ_TOUCH = 1 / 40 + 1e-6         # s: projection clips this close (a frame) touch, and crossfade where they meet
PROJ_STEP = 1e-3                   # s: the weights "in h seconds" are read this much before h, so a cut at h (a clip's
#                                    hard start or end) stays a cut instead of a fade over h
MAX_JETS = 5.0                    # s: how long a cue's CO2 jets can blow in the 3D preview
CUE_KEYS = ("id", "name", "at", "hold", "fade", "calm", "jets")    # calm: true / false (Calm on / off until the show stops), absent: no change


LOG = print                        # the engine sets its own log (a failing clip is logged once)


class ShowError(projects.ProjectError):
    """Something about a show the user can fix (a readable message, a 400 for the API)."""


class InUse(Exception):
    """An effect can't be deleted without asking: shows use it. .shows = [{"id", "name"}]."""

    def __init__(self, shows):
        super().__init__("shows use it")
        self.shows = shows


# ------------------------------------------------------------------ the format ----
def _fmt(x):
    return f"{x:g}"


def _real(v):
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return None
    try:
        f = float(v)
    except OverflowError:
        return None
    return f if math.isfinite(f) else None


def _secs(v, what, lo, hi, default=None):
    """A time in seconds: a finite number, rounded to 0.01 s, then within lo..hi."""
    if v is None and default is not None:
        return default
    f = _real(v)
    if f is None:
        raise ShowError(f"{what} must be a number of seconds.")
    f = round(f, 2) + 0.0
    if f < lo or f > hi:
        raise ShowError(f"{what} must be between {_fmt(lo)} and {_fmt(hi)} seconds.")
    return f


def _bool(v, what, default=False):
    if v is None:
        return default
    if not isinstance(v, bool):
        raise ShowError(f"{what} must be true or false.")
    return v


def _name(v, what, default):
    if v is None or (isinstance(v, str) and not v.strip()):
        if default is None:
            raise ShowError(f"Give {what} a name.")
        return default
    try:
        return projects.clean_name(v)
    except projects.ProjectError as e:
        msg = str(e)
        raise ShowError(f"{what[0].upper() + what[1:]}: {msg[0].lower() + msg[1:]}") from None


class _Ids:
    """Ids of one kind in a show: given ones must be well-formed and unique; missing ones get the first free
    "<prefix>-<n>" (the same on every read of a hand-written file)."""

    def __init__(self, items, prefix, kind):
        self.given = {x.get("id") for x in items if isinstance(x, dict) and isinstance(x.get("id"), str)}
        self.prefix, self.kind, self.seen, self.n = prefix, kind, set(), 0

    def take(self, v, what):
        if v is None or v == "":
            while True:
                self.n += 1
                v = f"{self.prefix}-{self.n}"
                if v not in self.given and v not in self.seen:
                    break
        if not isinstance(v, str) or not ID_RE.fullmatch(v):
            raise ShowError(f"{what} has a strange id (letters, digits, - _ . : and at most 60).")
        if v in self.seen:
            raise ShowError(f"Two {self.kind} have the id {v}.")
        self.seen.add(v)
        return v


def _dump(x):
    """One show as shows.json holds it: compact JSON on one line (the C encoder: fast)."""
    return json.dumps(x, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def show_bytes(show):
    """The UTF-8 bytes one show takes in shows.json."""
    return len(_dump(show).encode("utf-8", "surrogatepass"))


def list_bytes(sizes):
    """The bytes of shows.json from its shows' show_bytes: "[", one show a line, "]"."""
    return 2 if not sizes else 4 + sum(sizes) + 2 * (len(sizes) - 1)


def dumps_shows(shows):
    """shows.json's text: one show per line (exactly list_bytes long)."""
    return "[\n" + ",\n".join(_dump(s) for s in shows) + "\n]" if shows else "[]"


def _bytes(x):
    """The UTF-8 bytes x takes in shows.json: a list of shows, or one show."""
    return list_bytes([show_bytes(s) for s in x]) if isinstance(x, list) else show_bytes(x)


def _extra(d, known):
    return {k: v for k, v in d.items() if k not in known}


def clean_show(show, sid=None):
    """A show as it is stored: validated (readable ShowError), numbers rounded to 0.01 s, cues sorted by
    time, unknown keys kept. Effects and groups aren't checked against a project: a show naming a missing
    one is valid (that clip or track renders dark; missing() lists them)."""
    if not isinstance(show, dict):
        raise ShowError("A show must be an object.")
    projects.check_text(show)
    sid = sid if sid is not None else show.get("id")
    if sid is None or sid == "":
        seed = show.get("name") if isinstance(show.get("name"), str) else "show"
        sid = "s-" + hashlib.sha1(seed.encode("utf-8", "surrogatepass")).hexdigest()[:8]
    if not isinstance(sid, str) or not ID_RE.fullmatch(sid):
        raise ShowError("The show has a strange id (letters, digits, - _ . : and at most 60).")
    name = _name(show.get("name"), "the show", None)
    length = _secs(show.get("length"), "The show's length", MIN_LENGTH, MAX_LENGTH, default=NEW_LENGTH)
    loop = _bool(show.get("loop"), "loop")
    tracks, cues = show.get("tracks", []), show.get("cues", [])
    if not isinstance(tracks, list):
        raise ShowError("tracks must be a list.")
    if len(tracks) > MAX_TRACKS:
        raise ShowError(f"A show can have at most {MAX_TRACKS} tracks.")
    if not isinstance(cues, list):
        raise ShowError("cues must be a list.")
    if len(cues) > MAX_CUES:
        raise ShowError(f"A show can have at most {MAX_CUES} cues.")
    n_clips = sum(len(t["clips"]) for t in tracks if isinstance(t, dict) and isinstance(t.get("clips"), list))
    if n_clips > MAX_CLIPS:
        raise ShowError(f"A show can have at most {MAX_CLIPS} clips.")
    tids = _Ids(tracks, "t", "tracks")
    kids = _Ids([c for t in tracks if isinstance(t, dict) and isinstance(t.get("clips"), list)
                 for c in t["clips"]], "k", "clips")
    out_tracks, surfaces = [], set()
    for i, t in enumerate(tracks):
        if not isinstance(t, dict):
            raise ShowError(f"Track {i + 1} isn't an object.")
        tid = tids.take(t.get("id"), f"Track {i + 1}")
        tname = _name(t.get("name"), f"track {i + 1}", f"Track {i + 1}")
        what = f"Track “{tname}”"
        if t.get("kind") is not None and t.get("kind") != "fx":
            if t.get("kind") != "projection":
                raise ShowError(f"{what}: the kind must be \"projection\" (the projection track) or left out (an effect "
                                f"track).")
            if surfaces:
                raise ShowError("A show can have one projection track.")
            surfaces.add(tid)
            out_tracks.append(_clean_proj_track(t, tid, tname, length, kids))
            continue
        group = t.get("group", "")
        group = "" if group is None else group
        if not isinstance(group, str) or (group and not projects.GROUP_ID_RE.fullmatch(group)):
            raise ShowError(f"{what}: the group must be a group id, or \"\" for the whole room.")
        mute = _bool(t.get("mute"), f"{what}: mute")
        clips = t.get("clips", [])
        if not isinstance(clips, list):
            raise ShowError(f"{what}: clips must be a list.")
        out_clips = []
        for j, c in enumerate(clips):
            cw = f"Clip {j + 1} on track “{tname}”"
            if not isinstance(c, dict):
                raise ShowError(f"{cw} isn't an object.")
            kid = kids.take(c.get("id"), cw)
            fx = c.get("fx")
            if not isinstance(fx, str) or not projects.FX_ID_RE.fullmatch(fx):
                raise ShowError(f"{cw}: choose its effect.")
            start = _secs(c.get("start"), f"{cw}: the start", 0, length, default=0.0)
            clen = _secs(c.get("length"), f"{cw}: the length", MIN_CLIP, length)
            if start + clen > length + 1e-9:
                raise ShowError(f"{cw} runs past the end of the show ({_fmt(length)} s).")
            fin = _secs(c.get("fade_in"), f"{cw}: the fade in", 0, clen, default=0.0)
            fout = _secs(c.get("fade_out"), f"{cw}: the fade out", 0, clen, default=0.0)
            if fin + fout > clen + 1e-9:
                raise ShowError(f"{cw}: its fades are longer than the clip.")
            lvf = _real(c.get("level", 1))
            lvf = None if lvf is None else round(lvf, 3) + 0.0      # (rounded first, then checked)
            if lvf is None or not 0 <= lvf <= 1:
                raise ShowError(f"{cw}: the level must be a number from 0 to 1.")
            out_clips.append({**_extra(c, CLIP_KEYS), "id": kid, "fx": fx, "start": start, "length": clen,
                              "fade_in": fin, "fade_out": fout, "level": lvf})
        _check_overlap(out_clips, what)
        out_tracks.append({**_extra(t, TRACK_KEYS), "id": tid, "name": tname, "group": group, "mute": mute,
                           "clips": out_clips})
    qids = _Ids(cues, "q", "cues")
    out_cues = []
    for i, q in enumerate(cues):
        if not isinstance(q, dict):
            raise ShowError(f"Cue {i + 1} isn't an object.")
        qid = qids.take(q.get("id"), f"Cue {i + 1}")
        qname = _name(q.get("name"), f"cue {i + 1}", f"Cue {i + 1}")
        what = f"Cue “{qname}”"
        at = _secs(q.get("at"), f"{what}: its time", 0, length)
        out_cues.append({**_extra(q, CUE_KEYS), "id": qid, "name": qname, "at": at,
                         "hold": _bool(q.get("hold"), f"{what}: hold"),
                         "fade": _secs(q.get("fade"), f"{what}: the fade", 0, MAX_CUE_FADE, default=DEFAULT_CUE_FADE)})
        if q.get("calm") is not None:                    # (Calm per project: absent or null = no change)
            out_cues[-1]["calm"] = _bool(q["calm"], f"{what}: calm")
        if q.get("jets") not in (None, 0):               # (CO2 jets drawn in the preview and in films, seconds: never sent)
            out_cues[-1]["jets"] = _secs(q["jets"], f"{what}: the CO2 jets", 0.1, MAX_JETS)
    out_cues.sort(key=lambda q: q["at"])
    out = {**_extra(show, SHOW_KEYS), "id": sid, "name": name, "length": length, "loop": loop,
           "tracks": out_tracks, "cues": out_cues}
    if "timecode" in out:                                # (timecode following: absent or null = the show doesn't follow)
        tc = clean_timecode(out.pop("timecode"))
        if tc is not None:
            out["timecode"] = tc
    if _bytes(out) > MAX_BYTES:
        raise ShowError(f"The show is too big (at most {MAX_BYTES // (1024 * 1024)} MB).")
    return out


def _clip_times(c, cw, length):
    """(start, length, fade in, fade out, level) of a clip, checked against the show's length."""
    start = _secs(c.get("start"), f"{cw}: the start", 0, length, default=0.0)
    clen = _secs(c.get("length"), f"{cw}: the length", MIN_CLIP, length)
    if start + clen > length + 1e-9:
        raise ShowError(f"{cw} runs past the end of the show ({_fmt(length)} s).")
    fin = _secs(c.get("fade_in"), f"{cw}: the fade in", 0, clen, default=0.0)
    fout = _secs(c.get("fade_out"), f"{cw}: the fade out", 0, clen, default=0.0)
    if fin + fout > clen + 1e-9:
        raise ShowError(f"{cw}: its fades are longer than the clip.")
    lvf = _real(c.get("level", 1))
    lvf = None if lvf is None else round(lvf, 3) + 0.0
    if lvf is None or not 0 <= lvf <= 1:
        raise ShowError(f"{cw}: the level must be a number from 0 to 1.")
    return start, clen, fin, fout, lvf


def _clean_proj_track(t, tid, tname, length, kids):
    """The projection track: clips of projection scenes (the ids aren't checked against the setup: a scene that isn't
    there shows nothing)."""
    what = f"Track “{tname}”"
    mute = _bool(t.get("mute"), f"{what}: mute")
    clips = t.get("clips", [])
    if not isinstance(clips, list):
        raise ShowError(f"{what}: clips must be a list.")
    out = []
    for j, c in enumerate(clips):
        cw = f"Clip {j + 1} on track “{tname}”"
        if not isinstance(c, dict):
            raise ShowError(f"{cw} isn't an object.")
        kid = kids.take(c.get("id"), cw)
        sc = c.get("scene")
        if not isinstance(sc, str) or not projects.PROJ_ID_RE.fullmatch(sc):
            raise ShowError(f"{cw}: choose its scene.")
        start, clen, fin, fout, lvf = _clip_times(c, cw, length)
        clip = {**_extra(c, PROJ_CLIP_KEYS), "id": kid, "scene": sc, "start": start, "length": clen,
                "fade_in": fin, "fade_out": fout, "level": lvf}
        if c.get("in") is not None:
            clip["in"] = _secs(c["in"], f"{cw}: the in point", 0, MAX_LENGTH)
        out.append(clip)
    _check_overlap(out, what)
    return {**_extra(t, PROJ_TRACK_KEYS), "id": tid, "name": tname, "kind": "projection", "mute": mute, "clips": out}


def proj_time(cl, lt, moving):
    """(media time, rate) of a projection clip entry at the clip's local show time lt: the show time minus the clip's
    start plus its in point. Before its start (the crossfade into a touching clip) that is below the in point: moving,
    it runs towards it (rate 1; the hub sends it as a timeline starting at the clip's start, the windows stand on the
    first frame until then and start playing on time); standing (paused, a hold), the first frame (rate 0)."""
    tm = lt - cl["start"] + cl["at"]
    if moving:
        return tm, 1
    return max(tm, cl["at"]), 0


def is_media(track):
    """The projection track (it has no effects and no group)."""
    return isinstance(track, dict) and track.get("kind") == "projection"


def has_projection(show):
    """A show with a projection track that isn't muted."""
    return any(is_media(t) and not t.get("mute") for t in (show or {}).get("tracks") or [])


def _check_overlap(clips, what):
    """At most MAX_OVERLAP clips of one track at any moment (a clip ending where another starts doesn't
    overlap it)."""
    ev = sorted([(c["start"], 1) for c in clips] + [(round(c["start"] + c["length"], 2), -1) for c in clips])
    n = 0
    for t, d in ev:                                      # (ends sort before starts at the same time)
        n += d
        if n > MAX_OVERLAP:
            raise ShowError(f"{what}: at most {MAX_OVERLAP} clips may overlap (at {_fmt(t)} s).")


def clean_shows(shows, pace=None):
    """A project's shows (shows.json): at most MAX_SHOWS, ids and names unique, MAX_BYTES together."""
    return clean_shows_sized(shows, pace)[0]


def clean_shows_sized(shows, pace=None):
    """clean_shows, and each show's bytes in shows.json (show_bytes). pace(): called before each show (a
    big file read while the lights play cleans its shows between the engine's frames)."""
    if shows is None:
        return [], []
    if not isinstance(shows, list):
        raise ShowError("shows must be a list.")
    if len(shows) > MAX_SHOWS:
        raise ShowError(f"A project can have at most {MAX_SHOWS} shows.")
    out, ids, names, sizes = [], set(), set(), []
    for i, s in enumerate(shows):
        if pace is not None:
            pace()
        try:
            c = clean_show(s)
        except ShowError as e:
            nm = s.get("name") if isinstance(s, dict) and isinstance(s.get("name"), str) else None
            raise ShowError(f"Show “{nm[:60]}”: {e}" if nm and nm.strip() else f"Show {i + 1}: {e}") from None
        if c["id"] in ids:
            raise ShowError(f"Two shows have the id {c['id']}.")
        if c["name"].lower() in names:
            raise ShowError(f"Two shows are called “{c['name']}”.")
        ids.add(c["id"])
        names.add(c["name"].lower())
        out.append(c)
        sizes.append(show_bytes(c))
    if list_bytes(sizes) > MAX_BYTES:
        raise ShowError(f"The shows are too big together (at most {MAX_BYTES // (1024 * 1024)} MB).")
    return out, sizes


# ------------------------------------------------------------------ timecode ----
# A show can follow external timecode (timecode.py): "timecode": {"source": "mtc" | "artnet", "offset": "hh:mm:ss:ff",
# "fps": 24 | 25 | 29.97 | 30}. While it is the show on the lights its playhead is the code minus the offset
# (Player._tc_follow); the offset is read at the show's fps, the code at its own.
TC_KEYS = ("source", "offset", "fps")
TC_JITTER_BACK = 0.1               # s: how far back a step from jitter can go (TC_JUMP_FRAMES at 24 fps is 0.083 s)
TC_FOLLOW = 0.5                    # s: while running, a code this close to the playhead is followed in place (a gap in
#                                    delivery, the playhead standing at the last code carried forward), not a jump
TC_JUMP_FRAMES = 2                 # a code at most this many frames from the playhead is followed in place; further: a jump
TC_BASE_FADE = 0.5                 # s: with Calm on, the show and the base crossfade over this when the code enters or
#                                    leaves the show's range (with Calm off: a cut)
TC_SOURCE_NAMES = {"mtc": "MIDI timecode", "artnet": "Art-Net timecode"}


def clean_timecode(tc):
    """A show's `timecode`: None (null: the show doesn't follow) or {"source", "offset", "fps"} with the offset
    written hh:mm:ss:ff; unknown keys kept. ShowError with a readable reason."""
    if tc is None:
        return None
    if not isinstance(tc, dict):
        raise ShowError('timecode must be an object: {"source": "mtc" or "artnet", "offset": "hh:mm:ss:ff", "fps": 25}.')
    src = tc.get("source")
    if src not in timecode.SOURCES:
        raise ShowError('timecode: the source must be "mtc" (MIDI timecode) or "artnet" (Art-Net timecode).')
    rate = timecode.fps_type(tc.get("fps", 25))
    if rate is None:
        raise ShowError("timecode: fps must be 24, 25, 29.97 or 30.")
    try:
        h, m, s, f = timecode.parse(tc.get("offset", "00:00:00:00"), rate)
    except ValueError as e:
        e = str(e)
        raise ShowError(f"timecode: {e[:1].lower()}{e[1:]}") from None
    return {**_extra(tc, TC_KEYS), "source": src, "offset": f"{h:02d}:{m:02d}:{s:02d}:{f:02d}", "fps": rate}


def tc_conf(plan):
    """A plan's timecode following: {"source", "offset": seconds, "fps", "text"} or None (kept on the plan)."""
    if plan is None:
        return None
    c = plan.__dict__.get("_tc", False)
    if c is False:
        c = None
        try:
            tc = clean_timecode(plan.show.get("timecode"))
            if tc is not None:
                c = {"source": tc["source"], "offset": timecode.to_seconds(*timecode.parse(tc["offset"], tc["fps"]),
                                                                           tc["fps"]),
                     "fps": tc["fps"], "text": tc["offset"]}
        except (ShowError, AttributeError, TypeError):
            c = None
        plan._tc = c
    return c


def between_frames():
    """Pace for long work while the lights play: go on in the first 10 ms after a live frame, else wait for
    the next one to end (at most 40 ms)."""
    if time.monotonic() - LIVE_FRAME["end"] >= 0.010:
        _wait_for_gap(time.monotonic() + 0.04)


def lenient_shows(raw, pace=None):
    """What a shows.json holds, leniently (a hand-broken file must not break the Timeline): the shows that
    are valid, in order, without repeated ids or names, and only as many as fit in MAX_BYTES together (so a
    save over a file that grew too big keeps it aside and writes the shows that fit)."""
    if not isinstance(raw, list):
        return []
    try:
        return clean_shows(raw, pace)
    except projects.ProjectError:
        pass
    out, ids, names, size = [], set(), set(), 4
    for s in raw[:MAX_SHOWS * 4]:
        if pace is not None:
            pace()
        try:
            c = clean_show(s)
        except projects.ProjectError:
            continue
        if c["id"] in ids or c["name"].lower() in names:
            continue
        b = _bytes([c]) - 3                              # (its bytes inside the list, give or take)
        if size + b > MAX_BYTES:
            break
        size += b
        ids.add(c["id"])
        names.add(c["name"].lower())
        out.append(c)
        if len(out) >= MAX_SHOWS:
            break
    while out and _bytes(out) > MAX_BYTES:               # (exactly as written)
        out.pop()
    return out


def summary(show):
    return {"id": show["id"], "name": show["name"], "length": show["length"], "loop": show["loop"],
            "tracks": len(show["tracks"]), "clips": sum(len(t["clips"]) for t in show["tracks"]),
            "cues": len(show["cues"])}


def missing(show, fx_ids, group_ids):
    """{"effects": [ids], "groups": [ids]} a show names that the project doesn't have."""
    fx = sorted({c["fx"] for t in show["tracks"] if not is_media(t) for c in t["clips"] if c["fx"] not in fx_ids})
    gr = sorted({t["group"] for t in show["tracks"] if not is_media(t) and t["group"] and t["group"] not in group_ids})
    return {"effects": fx, "groups": gr}


def uses(shows, fid):
    """[{"id", "name"}] of the shows with a clip of that effect."""
    return [{"id": s["id"], "name": s["name"]} for s in shows
            if any(c.get("fx") == fid for t in s["tracks"] for c in t["clips"])]


def unique_name(name, shows, skip=None):
    taken = {s["name"].lower() for s in shows if s["id"] != skip}
    if name.lower() not in taken:
        return name
    i = 2
    while True:
        tail = f" ({i})"
        cand = name[:projects.MAX_NAME - len(tail)].rstrip() + tail
        if cand.lower() not in taken:
            return cand
        i += 1


def _new_id(prefix, taken, n=8):
    while True:
        v = f"{prefix}-{uuid.uuid4().hex[:n]}"
        if v not in taken:
            return v


def new_show(name, shows):
    """A new show: 300 s, one whole-room track, no clips or cues."""
    name = unique_name(_name(name, "the show", None), shows)
    return clean_show({"id": _new_id("s", {s["id"] for s in shows}), "name": name, "length": NEW_LENGTH,
                       "loop": False, "tracks": [{"id": _new_id("t", set(), 4), "name": "Whole room", "group": "",
                                                  "mute": False, "clips": []}], "cues": []})


def duplicate(show, shows, name=None):
    base = _name(name, "the show", None) if name is not None else f"{show['name'][:53].rstrip()} (copy)"
    copy = json.loads(json.dumps(show))
    copy.update(id=_new_id("s", {s["id"] for s in shows}), name=unique_name(base, shows))
    return clean_show(copy)


# ------------------------------------------------------------------ envelopes ----
def _clamp01(x):
    return 0.0 if x <= 0 else 1.0 if x >= 1 else x


class Plan:
    """A clean show, ready to render. Per clip its window [s0, e1) and envelope: a linear rise over `rise`
    seconds from s0, a linear fall over `fall` seconds to e1, times its level.

    - A fade shorter than MIN_FADE is a cut and gets MIN_FADE, inside the clip.
    - Two clips of a track that touch with cuts (one ends where the other starts) crossfade over MIN_FADE
      centred on the edge instead (each is rendered MIN_FADE / 2 past its edge), so a cut never dips to dark.
      In a looping show the end touches the start, so a clip over the whole show loops seamlessly.
    - A non-looping show holds on its last frame: a clip that ends at the end with a cut stays lit there.
    Those are the rules with Calm on (`tracks`). With Calm off (`at(t, calm=False)`) every clip keeps its own fades: a
    fade of 0 is a cut, and touching clips cut from one to the other."""

    def __init__(self, show):
        self.show = show
        self.id, self.name = show["id"], show["name"]
        self.length, self.loop = float(show["length"]), bool(show["loop"])
        self.cues = list(show["cues"])
        self._raw = None                                 # the tracks with Calm off, made when first asked for
        self._raw_proj = None
        self.tracks = []
        self.proj = None                                 # the projection track: never rendered on the LEDs
        L, half = self.length, MIN_FADE / 2
        for tr in show["tracks"]:
            media = is_media(tr)
            if media:                                    # (its own rules: _proj_shape)
                self.proj = {"id": tr["id"], "mute": bool(tr["mute"]), "clips": self._proj_shape(tr["clips"], True)}
                continue
            raw = []
            for c in tr["clips"]:
                s, e = c["start"], c["start"] + c["length"]
                raw.append((c, s, e, c["fade_in"] < MIN_FADE, c["fade_out"] < MIN_FADE))
            clips = []
            for c, s, e, cut_in, cut_out in raw:
                touch_in = cut_in and any(
                    co and (abs(eo - s) <= EDGE or (self.loop and s <= EDGE and abs(eo - L) <= EDGE))
                    for _c, _so, eo, _ci, co in raw)
                touch_out = cut_out and any(
                    ci and (abs(so - e) <= EDGE or (self.loop and abs(e - L) <= EDGE and so <= EDGE))
                    for _c, so, _eo, ci, _co in raw)
                hold_end = cut_out and not self.loop and e >= L - EDGE
                rin = half if touch_in else (c["fade_in"] if not cut_in else MIN_FADE)
                rout = half if touch_out else (0.0 if hold_end else (c["fade_out"] if not cut_out else MIN_FADE))
                span = e - s
                if rin + rout > span:                    # forced fades longer than a short clip: they meet
                    k = span / (rin + rout)
                    rin, rout = rin * k, rout * k
                s0, e1 = (s - half if touch_in else s), (e + half if touch_out else e)
                entry = {"clip": c, "key": c["id"], "s0": s0, "e1": e1, "track": tr["name"],
                         "rise": rin * 2 if touch_in else rin, "fall": rout * 2 if touch_out else rout,
                         "level": float(c["level"])}
                if media:
                    entry.update(scene=c["scene"], start=float(c["start"]), at=float(c.get("in") or 0.0))
                else:
                    entry["fx"] = c["fx"]
                clips.append(entry)
            clips.sort(key=lambda x: x["s0"])
            if media:
                self.proj = {"id": tr["id"], "mute": bool(tr["mute"]), "clips": clips}
            else:
                self.tracks.append({"id": tr["id"], "group": tr["group"], "mute": bool(tr["mute"]), "clips": clips})

    @staticmethod
    def envelope(cl, lt):
        if lt < cl["s0"] or lt >= cl["e1"]:
            return 0.0
        up = 1.0 if cl["rise"] <= 0 else (lt - cl["s0"]) / cl["rise"]
        down = 1.0 if cl["fall"] <= 0 else (cl["e1"] - lt) / cl["fall"]
        return cl["level"] * _clamp01(min(up, down))

    @staticmethod
    def _uncalm(tracks):
        return [{**tr, "clips": sorted(
            ({**cl, "s0": cl["clip"]["start"], "e1": cl["clip"]["start"] + cl["clip"]["length"],
              "rise": cl["clip"]["fade_in"], "fall": cl["clip"]["fade_out"]} for cl in tr["clips"]),
            key=lambda x: x["s0"])} for tr in tracks]

    def raw_tracks(self):
        """The tracks with Calm off: each clip's window is exactly the clip, its rise and fall its own fades."""
        if self._raw is None:
            self._raw = self._uncalm(self.tracks)
        return self._raw

    def _proj_shape(self, clips, calm):
        """The projection track's clips as entries {"clip", "key", "scene", "start", "at", "s0", "e1", "rise", "fall",
        "level"} (envelope weighs them). A clip's own fades, at least PROJ_CALM_FADE with Calm on. Touching clips (the
        next starting within PROJ_TOUCH of the end) crossfade over the longer of the first's fade out and the second's
        fade in, ending where they meet: the second shows its first frame until its start (media time frozen at its in
        point), the first's own fade out gives way to it, and the two weights add up to 1 all through. A clip starting
        exactly at a hold cue fades in before its start the same way, so the hold shows it in full, never black."""
        L, m = self.length, (PROJ_CALM_FADE if calm else 0.0)
        cs = sorted(clips, key=lambda c: c["start"])
        holds = [q["at"] for q in self.cues if q.get("hold")]
        n, out = len(cs), []

        def end(c):
            return c["start"] + c["length"]

        def touch(a, b, wrap=False):
            return abs((b["start"] + (L if wrap else 0.0)) - end(a)) <= PROJ_TOUCH
        for i, c in enumerate(cs):
            s, e = float(c["start"]), float(end(c))
            fi, fo = max(c["fade_in"], m), max(c["fade_out"], m)
            if s <= EDGE and not self.loop:              # (a clip at the show's start: the take-over crossfades into it,
                fi = c["fade_in"]                        # projection.Hub._drive; no Calm fade in from black first)
            prev = cs[i - 1] if i > 0 else (cs[-1] if self.loop and n > 1 and touch(cs[-1], c, True) else None)
            nxt = cs[i + 1] if i + 1 < n else (cs[0] if self.loop and n > 1 and touch(c, cs[0], True) else None)
            butt_in = prev is not None and (touch(prev, c) or (i == 0 and touch(prev, c, True)))
            butt_out = nxt is not None and (touch(c, nxt) or (i + 1 == n and touch(c, nxt, True)))
            if butt_in:
                rise = max(max(prev["fade_out"], m), fi)
                s0 = s - rise
            elif any(abs(h - s) <= EDGE for h in holds):
                rise, s0 = fi, s - fi
            else:
                rise, s0 = fi, s
            if butt_out:                                 # (ends where the next starts: the crossfade ends there)
                fall, e1 = max(fo, max(nxt["fade_in"], m)), nxt["start"] + (L if i + 1 == n else 0.0)
            else:
                fall, e1 = (0.0 if (not self.loop and e >= L - EDGE and c["fade_out"] <= 0) else fo), e
            if rise + fall > e1 - s0 > 0:               # (fades longer than the clip: they meet)
                k = (e1 - s0) / (rise + fall)
                rise, fall = rise * k, fall * k
            out.append({"clip": c, "key": c["id"], "s0": s0, "e1": e1, "rise": rise, "fall": fall,
                        "level": float(c["level"]), "scene": c["scene"], "start": s, "at": float(c.get("in") or 0.0)})
        return sorted(out, key=lambda x: x["s0"])

    def projection_track(self, calm=True):
        """The projection track (None: none, or muted) with the rules of Calm on (calm) or off (_proj_shape)."""
        if self.proj is None or self.proj["mute"]:
            return None
        if calm:
            return self.proj
        if self._raw_proj is None:
            show_tr = next(t for t in self.show["tracks"] if is_media(t))
            self._raw_proj = {**self.proj, "clips": self._proj_shape(show_tr["clips"], False)}
        return self._raw_proj

    def proj_at(self, tr, t):
        """[(clip entry, weight, local time)] of the projection track's clips under the playhead at t (the local time: t,
        or t -+ the length where a looping show wraps), as at() weighs them."""
        L = self.length
        if self.loop:
            t = t % L if L > 0 else 0.0
            times = (t, t - L, t + L)
        else:
            times = (min(max(t, 0.0), L - 1e-6),)
        out = []
        for cl in tr["clips"]:
            best = None
            for lt in times:
                w = self.envelope(cl, lt)
                if w > 0 and (best is None or w > best[1]):
                    best = (cl, w, lt)
            if best is not None:
                out.append((best[0], min(best[1], 1.0), best[2]))
        return out

    def projection_view(self, t, moving, calm=True, ahead=PROJ_AHEAD):
        """What the projection track shows at show time t on its own (a Timeline Preview): {"items", "h"} as
        Player.projection_view, or None (no projection track)."""
        tr = self.projection_track(calm)
        if tr is None:
            return None
        h = ahead
        for cl, _w, lt in self.proj_at(tr, t):
            for edge in (cl["s0"] + cl["rise"], cl["e1"] - cl["fall"], cl["e1"], cl["start"]):
                if moving and edge - lt > 1e-3:
                    h = min(h, edge - lt)
        for cl in tr["clips"]:                           # (a clip starting within h: its fade in starts then)
            for edge in (cl["s0"], cl["start"]):
                if moving and 1e-3 < edge - t < h:
                    h = edge - t
        h = max(h, 0.05)
        t2 = t + h - PROJ_STEP if moving else t
        if moving and t2 >= self.length:
            t2 = t2 % self.length if self.loop else self.length
        a = {cl["key"]: (cl, w, lt) for cl, w, lt in self.proj_at(tr, t)}
        b = {cl["key"]: w for cl, w, _lt in self.proj_at(tr, t2)}
        items = []
        for k, (cl, w, lt) in a.items():
            tm, rate = proj_time(cl, lt, moving)
            items.append({"key": f"{self.id}/{k}", "scene": cl["scene"], "time": round(tm, 4), "rate": rate,
                          "first": cl["at"], "w": round(w, 4), "w2": round(b.get(k, 0.0), 4)})
        for cl, w, lt in self.proj_at(tr, t2):
            if cl["key"] not in a:
                tm, rate = proj_time(cl, lt, True)
                items.append({"key": f"{self.id}/{cl['key']}", "scene": cl["scene"],
                              "time": round(tm - (h - PROJ_STEP), 4), "rate": rate, "first": cl["at"],
                              "w": 0.0, "w2": round(w, 4)})
        return {"items": items, "h": round(h, 3)}

    def projection_next(self, t, ahead):
        """The scenes of the projection track's clips that start within `ahead` seconds after t (a looping show: also
        past its end), in order."""
        tr = self.projection_track(True)
        if tr is None:
            return []
        out = []
        for cl in tr["clips"]:                           # (from the start of its fade in: a crossfade begins before it)
            st = min(cl["s0"], cl["start"]) % self.length if self.loop and self.length > 0 else min(cl["s0"], cl["start"])
            d = st - t if st >= t else (st + self.length - t if self.loop else -1)
            if 0 <= d <= ahead and cl["scene"] not in out:
                out.append(cl["scene"])
        return out

    def at(self, t, calm=True):
        """Per track (show order): [(clip entry, weight)] of the clips under the playhead at t (calm: the rules of
        Calm on, see the class doc)."""
        L = self.length
        if self.loop:
            t = t % L if L > 0 else 0.0
            times = (t, t - L, t + L)
        else:
            times = (min(max(t, 0.0), L - 1e-6),)
        out = []
        for tr in (self.tracks if calm else self.raw_tracks()):
            ws = {}
            for cl in tr["clips"]:
                for lt in times:
                    w = self.envelope(cl, lt)
                    if w > 0:
                        ws[cl["key"]] = (cl, ws.get(cl["key"], (cl, 0.0))[1] + w)
            got = sorted(ws.values(), key=lambda x: -x[1])   # (never cut short: the 2-clip rule bounds it)
            out.append([(cl, min(w, 1.0)) for cl, w in got])
        return out

    # -- cues
    def cue(self, cid):
        return next((q for q in self.cues if q["id"] == cid), None)

    def current_index(self, t):
        idx = None
        for i, q in enumerate(self.cues):
            if q["at"] <= t + EDGE:
                idx = i
        return idx

    def next_cue(self, t):
        nxt = next((q for q in self.cues if q["at"] > t + EDGE), None)
        if nxt is None and self.loop and self.cues:
            nxt = self.cues[0]
        return nxt


# ------------------------------------------------------------------ rendering ----
class Room:
    """The strips a show renders on: their LED counts (show order) and the project's group masks
    ({group id: [mask or None per strip]}, projects.group_masks). key: changes whenever either does."""

    def __init__(self, sizes, groups=None, key=None):
        self.sizes = [int(n) for n in sizes]
        self.offsets = [0]
        for n in self.sizes:
            self.offsets.append(self.offsets[-1] + n)
        self.n = self.offsets[-1]
        self.index = np.arange(len(self.sizes))
        self.starts, self.lens = np.array(self.offsets[:-1], np.int64), np.array(self.sizes, np.int64)
        self.groups = groups if isinstance(groups, dict) else {}
        self.key = key
        self._m = {}
        self._classes = None

    def classes(self):
        """Per strip: its frame of the catch-up cycle (CATCH_FRAMES) and, for every group, whether it has LEDs in it
        and whether it lies wholly in it. A clip's strips need, reach, cover and catch-up depend on these alone, so
        the renderer always draws the strips of one class in the same call with the same dt, and a clip's show can
        draw them together (scenes.Show classes)."""
        if self._classes is None:
            masks = [m for m in (self.mask(g) for g in sorted(self.groups)) if m is not None]
            self._classes = [(i % CATCH_FRAMES,) + tuple((bool(m[1][i]), bool(m[2][i])) for m in masks)
                             for i in range(len(self.sizes))]
        return self._classes

    def mask(self, gid):
        """(mask over all LEDs or None for the whole room, strips with any LED in it, strips wholly in it),
        or None when the project has no such group (the track renders nothing)."""
        hit = self._m.get(gid, False)
        if hit is not False:
            return hit
        S = len(self.sizes)
        if gid == "":
            res = (None, np.ones(S, bool), np.ones(S, bool))
        elif gid not in self.groups:
            res = None
        else:
            masks, arrs, any_, whole = self.groups[gid], [], [], []
            for i, n in enumerate(self.sizes):
                m = masks[i] if isinstance(masks, (list, tuple)) and i < len(masks) else None
                a = np.zeros(n)
                if m is not None:
                    try:
                        v = np.clip(np.nan_to_num(np.asarray(m, float).reshape(-1)), 0.0, 1.0)
                        a[:min(n, len(v))] = v[:n]
                    except (TypeError, ValueError):
                        pass
                arrs.append(a)
                any_.append(bool(n and a.max() > 0))
                whole.append(bool(n and a.min() >= 1.0))
            res = (np.concatenate(arrs) if arrs else np.zeros(0), np.array(any_, bool), np.array(whole, bool))
        self._m[gid] = res
        return res


class Effects:
    """What the renderer asks about effects. This one is the preview's: a project's library (its own
    effects and the built-ins), fixed colours for album-coloured effects, a synthetic beat, no live data.
    The engine has its own (live colours, the room's mic, the data modes)."""

    def __init__(self, library, colours=None, controls=None):
        self.lib = {f["id"]: f for f in library or [] if isinstance(f, dict) and isinstance(f.get("id"), str)}
        self.default = [c for c in (colours or []) if isinstance(c, str)] or DEFAULT_COLOURS
        self.controls = controls

    def get(self, fid):
        return self.lib.get(fid)

    def colours(self, fx):
        cols = [c for c in (fx.get("colors") or []) if isinstance(c, str)]
        return cols if fx.get("source") == "fixed" and cols else (cols or self.default)

    def features(self, fx, driver, now):
        return driver.update(now)

    def data_look(self, fx):
        return None


_GSIG = {}


def _graph_sig(g):
    """A short hash of a node graph, cached per graph object (kept alive with it, so ids can't be reused)."""
    if g is None:
        return None
    hit = _GSIG.get(id(g))
    if hit is not None and hit[0] is g:
        return hit[1]
    try:
        s = hashlib.blake2b(json.dumps(g, sort_keys=True, default=str).encode(), digest_size=8).hexdigest()
    except Exception:
        s = "?"
    if len(_GSIG) > 256:
        _GSIG.clear()
    _GSIG[id(g)] = (g, s)
    return s


def _speed_bpm(speed):
    try:
        return 40 + float(np.clip(float(speed), 0, 100)) * 1.4          # modes_core.speed_to_bpm
    except (TypeError, ValueError):
        return 110.0


def _fx_name(fx, fid):
    return (fx or {}).get("name") or fid


class Renderer:
    """Renders playhead positions of shows: every clip under a playhead is its effect as a scenes.Show over
    the whole layout (built when the clip comes in, kept while it plays so it animates continuously,
    dropped when it leaves), then weighted by the clip's envelope and its track's mask and layered bottom
    to top.

    Keeping inside the frame budget:
    - Strips a track can't light (outside its group) never run its effect; strips covered by an opaque track
      above are caught up every CATCH_FRAMES frames, each clip and strip on its own frame (never bunched).
    - Building an effect takes several ms: at most BUILD_BUDGET of building a frame. A clip that has to wait
      renders dark and fades in from dark over RESET_BLEND once built (never a pop). The clips the next cue
      and the next seconds need (`upcoming`) are built ahead, one a frame, so a GO finds them ready.
    - During a crossfade between positions, clips only the fainter positions need, and a changed look's old
      version, render every other frame (their last frame is reused in between).
    - An effect that fails renders dark, is reported (`error`, logged once) and is built again after
      RETRY s.
    - Short strips (DMX fixtures) that the schedule above always treats alike (Room.classes: the same catch-up
      frame and the same place in every group) are drawn together by one scene (POOL, scenes.Show pool), with
      the values each strip gets alone."""

    _serial = itertools.count(1)
    build_budget = property(lambda self: BUILD_BUDGET)   # s (film.py: as long as it takes)
    kind = "show clip"                                   # (what the log calls a clip: layers.py says "layer")

    def __init__(self, scope="live"):
        self.tag = f"show:{scope}#{next(Renderer._serial)}"
        self.clips = {}
        self.ready = {}                                  # built ahead for `upcoming`: key -> entry
        self.waiting = set()                             # clips that had to wait for a build (dark till then)
        self.error = None
        self._built = 0
        self._reset = False
        self.clock = 0.0                                 # s: the sum of dt (times the blends; never goes back)
        self._now = None                                 # the effects' time: the wall clock, never backwards
        self.n = 0                                       # frames rendered
        self.lock = threading.Lock()                     # held while rendering (drop() waits for none)
        self._logged = set()

    def reset(self):
        """Start every clip afresh at the next render (safe from any thread: render() consumes the flag)."""
        self._reset = True

    def drop(self):
        """Let go of every effect now, if no frame is rendering (the show stopped: its memory goes)."""
        if self.lock.acquire(blocking=False):
            try:
                self.clips, self.ready, self._reset = {}, {}, False
            finally:
                self.lock.release()
        else:
            self._reset = True

    def leds(self):
        return sum(e["show"].count for e in list(self.clips.values()) if e.get("show") is not None)

    def render(self, positions, room, eff, now, dt, calm, solo=None, upcoming=None, base=None):
        """positions: [(Plan, t, weight)], weights summing to 1. now: the wall clock (the effects' time); dt:
        how far the effects advance. upcoming: [(Plan, t)] positions to build clips for ahead of time.
        base: what lies under the bottom track, (room.n, 3) (Live's layers, layers.py; a show: dark).
        Returns one (n, 3) frame per strip."""
        with self.lock:
            return self._render(positions, room, eff, now, dt, calm, solo, upcoming, base)

    def _render(self, positions, room, eff, now, dt, calm, solo, upcoming, base=None):
        start = time.perf_counter()
        if self._reset:
            self.clips, self.ready, self.waiting, self._reset = {}, {}, set(), False
        dt = min(max(float(dt), 0.0), 1.0)
        self.clock += dt
        self.n += 1
        if self._now is not None and now < self._now:    # the wall clock was set back: effects go on from
            now = self._now + dt                         # where they were (no reveal, no jump)
        self._now = now
        graph.Aimer.over()                               # (this goes over what is drawn already: its effects aim last)
        S = len(room.sizes)
        top = max((pw for _p, _t, pw in positions), default=0.0)
        layers, need, reach, meta, primary = [], {}, {}, {}, set()
        for plan, t, pw in positions:
            if pw <= 1e-6:
                continue
            main = pw >= top - 1e-9
            per_track = plan.at(t, calm)
            covered = np.zeros(S, bool)
            lay = []
            for ti in range(len(plan.tracks) - 1, -1, -1):
                tr, cw = plan.tracks[ti], per_track[ti]
                if not cw or tr["mute"] or (solo is not None and tr["id"] not in solo):
                    continue
                mk = room.mask(tr["group"])
                if mk is None:                           # the group is gone: this track lights nothing
                    continue
                full, any_, whole = mk
                vis = any_ & ~covered
                items = []
                for cl, w in cw:
                    key = (plan.id, cl["key"])
                    meta[key] = cl
                    need[key] = need[key] | vis if key in need else vis.copy()
                    reach[key] = reach[key] | any_ if key in reach else any_.copy()
                    if main:
                        primary.add(key)
                    items.append((key, w))
                if sum(w for _, w in cw) >= 1 - 1e-9:
                    covered |= whole
                lay.append((full, items))
            lay.reverse()
            layers.append((pw, lay))

        frames, errors, budget = {}, [], {"spent": 0.0, "builds": 0}
        for key, vis in need.items():
            frames[key] = self._clip(key, meta[key], vis, reach[key], room, eff, now, dt, calm, errors, budget,
                                     key not in primary)
        for key in [k for k in list(self.clips) if k not in need]:
            self.clips.pop(key, None)                    # left the playhead: gone (it starts afresh next time)
        if self._logged:
            self._logged = {k for k in self._logged if k[0] in need}
        self.waiting &= set(need)
        self._prepare(upcoming, need, room, eff, calm, now, budget, start)
        self.error = errors[0] if errors else None

        result = np.zeros((room.n, 3))
        for pw, lay in layers:
            out = np.zeros((room.n, 3)) if base is None else np.array(base, float)
            for full, items in lay:
                tot = sum(w for _, w in items)
                if tot <= 1e-6:
                    continue
                a = min(tot, 1.0)
                norm = tot if tot > 1 else 1.0           # two clips over full: a crossfade, never brighter
                col = None
                for key, w in items:
                    fr = frames.get(key)
                    if fr is not None:
                        col = fr * (w / norm) if col is None else col + fr * (w / norm)
                if full is None:
                    out *= (1 - a)
                    if col is not None:
                        out += col
                else:
                    out *= (1 - a * full)[:, None]
                    if col is not None:
                        out += col * full[:, None]
            result += out * pw
        return [result[room.offsets[i]:room.offsets[i + 1]] for i in range(S)]

    # -- building ahead
    def _prepare(self, upcoming, need, room, eff, calm, now, budget, start):
        """upcoming: [(Plan, t)] or [(Plan, t, due)]: due ones (the next cue, the next DUE_SOON s, anything
        while holding) are built even in a frame over PREPARE_IF_UNDER, charged to BUILD_BUDGET."""
        if not upcoming:
            self.ready = {}
            return
        want, due = {}, set()
        for item in upcoming:
            plan, t = item[0], item[1]
            soon = len(item) > 2 and bool(item[2])
            for ti, cw in enumerate(plan.at(t, calm)):
                tr = plan.tracks[ti]
                if tr["mute"] or room.mask(tr["group"]) is None:
                    continue
                for cl, _w in cw:
                    key = (plan.id, cl["key"])
                    if key not in need and key not in self.clips:
                        want.setdefault(key, cl)
                        if soon:
                            due.add(key)
        self.ready = {k: e for k, e in self.ready.items() if k in want}
        free = not budget["builds"] and time.perf_counter() - start <= PREPARE_IF_UNDER
        if not free and (not due or budget["spent"] >= self.build_budget):
            return                                       # (a busy frame builds nothing ahead that isn't due)
        for key, cl in want.items():
            if not free and key not in due:
                continue
            fx = eff.get(cl["fx"])
            sig = self._sig(fx, eff, calm, room)
            e = self.ready.get(key)
            if fx is None or (e is not None and e["sig"] == sig):
                continue
            t0 = time.perf_counter()
            self.ready[key] = self._build(key, cl, fx, eff, calm, room, now, sig, None)
            budget["spent"] += time.perf_counter() - t0
            budget["builds"] += 1
            return                                       # one a frame

    # -- one clip
    def _clip(self, key, cl, vis, reach, room, eff, now, dt, calm, errors, budget, slow):
        fx = eff.get(cl["fx"])
        sig = self._sig(fx, eff, calm, room)
        e = self.clips.get(key)
        if e is None or e["sig"] != sig or (e.get("retry_at") is not None and self.clock >= e["retry_at"]):
            ready = self.ready.pop(key, None) if e is None else None
            if ready is not None and ready["sig"] == sig:
                e = self.clips[key] = ready
            elif budget["builds"] and budget["spent"] >= self.build_budget:
                if e is None:                            # no time left this frame: dark, and in from dark
                    self.waiting.add(key)
                    return None
                # (a changed look keeps its old version until there's time to build the new one)
            else:
                t0 = time.perf_counter()
                e = self._build(key, cl, fx, eff, calm, room, now, sig, e)
                if key in self.waiting:
                    self.waiting.discard(key)
                    e["rise_at"] = self.clock            # it waited: fade in from dark
                self.clips[key] = e
                budget["spent"] += time.perf_counter() - t0
                budget["builds"] += 1
        if slow and e.get("last_out") is not None and (self.n + e["slot"]) % 2:
            e["owed"] = e.get("owed", 0.0) + dt          # (a fainter position: every other frame)
            out = e["last_out"]
        else:
            d = dt + e.get("owed", 0.0)
            e["owed"] = 0.0
            out = self._run(e, vis, reach, room, now, d, eff, fx)
            e["last_out"] = out if slow else None
        if e.get("rise_at") is not None:                 # a look that came after none: in from dark
            r = (self.clock - e["rise_at"]) / RESET_BLEND
            if r >= 1:
                e["rise_at"] = None
            elif out is not None:
                out = out * max(r, 0.0)
        pv = e.get("prev")
        if pv is not None:
            k = _clamp01(1 - (self.clock - pv["at"]) / RESET_BLEND)
            if k > 0:
                if pv.get("last_out") is not None and (self.n + e["slot"]) % 2:
                    pv["owed"] = pv.get("owed", 0.0) + dt
                    old = pv["last_out"]
                else:
                    old = self._run(pv, vis, reach, room, now, dt + pv.get("owed", 0.0), eff, pv.get("fx"))
                    pv["owed"], pv["last_out"] = 0.0, old
                if old is not None:
                    out = old * k if out is None else out * (1 - k) + old * k
            else:
                e["prev"] = None
        if e.get("error"):
            msg = f"{_fx_name(fx, cl['fx'])} on {cl.get('track') or 'a track'} failed: {e['error']}"
            errors.append(msg)
            if (key, cl["fx"]) not in self._logged:      # once per clip until it builds again (or leaves)
                self._logged.add((key, cl["fx"]))
                LOG(f"! {self.kind} {msg}")
        elif e.get("show") is not None:                  # rendered fine: a later failure is logged again
            if self._logged:
                self._logged.discard((key, cl["fx"]))
        if not e.get("error") and fx is not None and e.get("show") is not None:   # (missing: listed by the API)
            for sc, _o, _t in e["show"].parts:
                if getattr(sc, "error", None):
                    errors.append(f"{_fx_name(fx, cl['fx'])} on {cl.get('track') or 'a track'}: {str(sc.error)[:160]}")
                    break
        return out

    def _sig(self, fx, eff, calm, room):
        if fx is None:
            return None
        if fx.get("kind") == "ambient" or fx.get("scene") is None:
            lk = eff.data_look(fx)
            return ("data", fx.get("id"), id(lk) if lk is not None else None, bool(calm), room.key)
        return (fx.get("id"), fx.get("scene"), tuple(eff.colours(fx)), fx.get("speed"), fx.get("energy"),
                bool(fx.get("audio")), _graph_sig(fx.get("graph")) if fx.get("scene") == "graph" else None,
                bool(calm), room.key, _controls_sig(eff.controls))

    def _build(self, key, cl, fx, eff, calm, room, now, sig, old):
        self._built += 1
        e = {"sig": sig, "show": None, "driver": None, "fx": fx, "prev": None, "keep": None, "rise_at": None,
             "slot": (self._built * 3) % CATCH_FRAMES, "behind": np.zeros(len(room.sizes)),
             "fails": (old or {}).get("fails", 0) if (old or {}).get("retry_at") is not None else 0}
        if old is not None and old.get("show") is not None and old["show"].count == len(room.sizes):
            e["prev"] = {**old, "at": self.clock, "prev": None, "rise_at": None, "last_out": None, "owed": 0.0}
        elif old is not None:
            e["rise_at"] = self.clock                    # nothing before (data that came late): fades in
        if fx is None:
            return e
        try:
            if fx.get("kind") == "ambient" or fx.get("scene") is None:
                lk = eff.data_look(fx)
                if lk is None:
                    return e
                e["keep"] = lk
                lk = dict(lk)
            else:
                scene = fx.get("scene")
                if scene not in scenes.SCENES:
                    return e
                cols = list(eff.colours(fx)) or DEFAULT_COLOURS
                seed = int(hashlib.md5(json.dumps([scene, cols]).encode()).hexdigest()[:8], 16)
                lk = make_look(cols, scene, seed=seed)
                if scene == "graph":
                    lk["graph"] = fx.get("graph")
            lk["id"] = f"{self.tag}:{key[0]}:{key[1]}"     # node graphs carry their clock per clip
            lk["started"] = now
            if calm:
                lk = scenes.calm_look(lk)
            show = scenes.Show(lk, room.sizes, now, pool=POOL, classes=room.classes() if POOL else None)
            show.reveal_at = now - 60                    # no sparkle-in: the clip's envelope fades it in
            if eff.controls is not None:
                for sc, _o, _t in show.parts:
                    if getattr(sc, "ctx", None) is not None:
                        sc.ctx.fixed_controls = eff.controls
            e["show"] = show
            en = _real(fx.get("energy"))
            e["driver"] = SyntheticAudio(bpm=_speed_bpm(fx.get("speed", 50)),
                                         energy=float(np.clip(50 if en is None else en, 0, 100)) / 100)
        except Exception as ex:                          # an effect that can't be built renders dark (for now)
            self._failed(e, ex)
        return e

    def _failed(self, e, ex):
        e["show"] = None
        e["error"] = f"{type(ex).__name__}: {str(ex)[:120]}" if str(ex) else type(ex).__name__
        e["fails"] = e.get("fails", 0) + 1
        e["retry_at"] = self.clock + min(RETRY * e["fails"], RETRY_MAX)    # tried again later, never for good

    @staticmethod
    def _parts(show, idx, dt, f, now):
        return show.render_strips(idx, dt, f, now)

    def _run(self, e, vis, reach, room, now, dt, eff, fx):
        """The clip's frame over all LEDs (zeros where it isn't needed), or None if it renders nothing.
        vis: strips it lights now; reach: strips it can light at all (its group's): a hidden strip in reach is
        caught up on its own frame every CATCH_FRAMES, one out of reach never runs."""
        show = e.get("show")
        if show is None:
            return None
        graph.Aimer.within(reach)                        # (its effect turns the heads of its group, no others)
        try:
            f = eff.features(fx or {}, e["driver"], now)
            behind = e["behind"]
            if show.where is None:                       # not pooled (the office, pixel strips): strip by strip
                calls = {}                               # dt -> strips rendered with it
                for i in range(len(room.sizes)):
                    if vis[i]:
                        calls.setdefault(round(dt + behind[i], 6), []).append(i)
                    elif not reach[i]:
                        continue
                    elif (self.n + e["slot"] + i) % CATCH_FRAMES == 0:
                        calls.setdefault(round(behind[i] + dt, 6), []).append(i)
                    else:
                        behind[i] += dt
                out = np.zeros((room.n, 3))
                first = round(dt, 6)                     # the visible, in-step strips first: they get the beat
                for d in sorted(calls, key=lambda d: (d != first, d)):
                    idx = calls[d]
                    frs = self._parts(show, idx, d, f, now)
                    for i, fr in zip(idx, frs):
                        behind[i] = 0.0
                        if vis[i]:
                            out[room.offsets[i]:room.offsets[i + 1]] = np.nan_to_num(np.asarray(fr, float))
                return out
            if not show.aligned(room.classes()):         # pooled for other groups (the old version during the
                frs = show.render(dt, f, now)            # crossfade after the groups changed): every strip, this dt
                behind[:] = 0.0
                out = np.zeros((room.n, 3))
                for i, fr in enumerate(frs):
                    if vis[i]:
                        out[room.offsets[i]:room.offsets[i + 1]] = np.nan_to_num(np.asarray(fr, float))
                return out
            vis = np.asarray(vis, bool)
            hidden = np.asarray(reach, bool) & ~vis      # (out of reach: never runs)
            catch = hidden & ((self.n + e["slot"] + room.index) % CATCH_FRAMES == 0)
            run = vis | catch
            sums = dt + behind                           # what each strip that runs now advances by
            behind[hidden & ~catch] += dt
            calls = {}                                   # dt (rounded) -> strips rendered with it, in strip order
            for v in np.unique(sums[run]):
                calls.setdefault(round(v, 6), []).append(v)
            calls = {d: np.flatnonzero(run & np.isin(sums, vs)).tolist() for d, vs in calls.items()}
            out = np.zeros((room.n, 3))
            first = round(dt, 6)                         # the visible, in-step strips first: they get the beat
            put, frames = [], []
            for d in sorted(calls, key=lambda d: (d != first, d)):
                idx = calls[d]
                frs = self._parts(show, idx, d, f, now)
                behind[idx] = 0.0
                for i, fr in zip(idx, frs):
                    if vis[i]:
                        put.append(i)
                        frames.append(np.asarray(fr, float))
            if put and all(fr.shape == (room.sizes[i], 3) for i, fr in zip(put, frames)):
                lens = room.lens[put]                    # (one copy for all strips: the same values as strip by strip)
                out[np.repeat(room.starts[put], lens) + scenes._ranges(lens)] = np.nan_to_num(np.concatenate(frames))
            else:
                for i, fr in zip(put, frames):
                    out[room.offsets[i]:room.offsets[i + 1]] = np.nan_to_num(fr)
            return out
        except Exception as ex:                          # an effect that fails renders dark, then is built again
            self._failed(e, ex)
            return None
        finally:
            graph.Aimer.within(None)


def _controls_sig(controls):
    if not isinstance(controls, dict):
        return None
    try:
        return json.dumps(controls.get("controls"), sort_keys=True, default=str)
    except (TypeError, ValueError):
        return "?"


# ------------------------------------------------------------------ the transport ----
class Player:
    """The transport of the show on the lights: the playhead, pause, holds, GO and Back, the loop, and the
    crossfades between playhead positions (a jump keeps the old position playing and fading out, so no LED
    ever jumps). Thread-safe: the site's calls and the render thread share it.

    Times: the playhead and the crossfades follow a monotonic clock (`clock`, advanced by each frame), so a
    change of the wall clock never snaps or stalls a fade; the effects get the wall clock and the engine's
    dt (at most MAX_EFFECT_DT)."""

    def __init__(self):
        self.lock = threading.RLock()
        self.plan = None
        self.t = 0.0
        self.paused = self.holding = self.ended = False
        self.out = []                                    # [[Plan, t, weight]] fading out with the fade
        self.dying = []                                  # [[Plan, t, weight, start]] fading out on their own
        self.fade = None                                 # {"start", "dur", "to"} on self.clock
        self.cue_id = None
        self.events = 0                                  # cues reached / jumps (the engine saves the state)
        self.cue_log = collections.deque(maxlen=32)      # cues reached: {"n", "index", "name"} (outputs.py: OSC, MIDI)
        self.cue_n = 0
        self.clock = 0.0
        self.last_mono = None
        self.renderer = Renderer("live")
        self.lockout = GO_LOCKOUT
        self.last_press = {}                             # "go" | "back" -> time.monotonic() of the last taken
        self.ignored = None                              # {"what", "at", "mono"}: the last press ignored
        # Calm per project: base_calm is the project's Calm without the show (the engine sets it, and frame() passes it);
        # calm_cue: the `calm` of the last cue at or before the playhead that has one (None: no cue said), set when cues
        # are reached and after a play, a jump or a timecode entry; it holds until the show stops (play/clear).
        # calm_press: the operator's Calm press (press_calm) while the show plays: the id of the cue whose `calm` was in
        # force then (None: none). The press holds until a cue with `calm` is reached or a jump lands in a section of
        # another such cue; _NO_PRESS: no press since.
        self.base_calm = True
        self.calm_cue = None
        self.calm_press = _NO_PRESS
        # Timecode (a show with `timecode`, _tc_follow): tc_state None (not following), "waiting" (armed, no code yet),
        # "running", "holding" (the code stopped or stands still) or "outside" (the code is outside the show: the base
        # shows). tc_bw is the base's weight against the show (moving to tc_bw_to), tc_code the last code read.
        self.tc_hub = timecode.HUB
        self.lead = 0.0                                  # s ahead of the code (the venue's delays, engine._use_delays)
        self.tc_state = self.tc_code = None
        self.tc_bw = self.tc_bw_to = 0.0
        self.tc_far = None                               # the furthest time reached while the code runs forwards

    @property
    def calm(self):
        """The Calm the show plays with now."""
        return self.base_calm if self.calm_cue is None else self.calm_cue

    def press_calm(self):
        """The operator pressed Calm (Engine.set_calm): the cue's Calm gives way to the project's until a cue with
        `calm` is reached or a jump lands in another calm section. (No lock: the engine calls it under its own.)"""
        p = self.plan
        if p is None:
            self.calm_cue, self.calm_press = None, _NO_PRESS
            return
        src = _calm_src(p.cues, self.t)
        self.calm_cue, self.calm_press = None, (src["id"] if src is not None else None)

    def _calm_enter(self, t):
        """Entered or jumped to t: the Calm of the calm section it is in, unless an operator press made in that same
        section still holds."""
        src = _calm_src(self.plan.cues, t)
        key = src["id"] if src is not None else None
        if self.calm_press is _NO_PRESS or self.calm_press != key:
            self.calm_cue = src["calm"] if src is not None else None
            self.calm_press = _NO_PRESS

    def _press(self, what):
        """A GO or Back: False (and remembered for live.show.ignored) if it comes within the lockout of the
        last one of the same kind taken (a GO after a GO, a Back after a Back: an accidental GO can be undone
        with Back at once)."""
        m = time.monotonic()
        last = self.last_press.get(what)
        if last is not None and m - last < self.lockout:
            self.ignored = {"what": what, "at": round(time.time(), 3), "mono": m}
            return False
        return True

    def note_ignored(self, what):
        """A press the show ignored for another reason (a scene or black pad while the show controls the projection):
        live.show.ignored reports it as it reports a GO inside the lockout."""
        self.ignored = {"what": what, "at": round(time.time(), 3), "mono": time.monotonic()}

    def _took(self, what):
        self.last_press[what] = time.monotonic()

    # -- where to play
    @staticmethod
    def resolve(plan, at):
        """at: None (the start), a cue id, or seconds -> (t, cue or None)."""
        if at is None:
            return 0.0, None
        if isinstance(at, str):
            q = plan.cue(at)
            if q is None:
                raise ShowError("That show has no such cue.")
            return q["at"], q
        f = _real(at)
        if f is None:
            raise ShowError("at must be a cue id or a number of seconds.")
        if f < -EDGE or f > plan.length + EDGE:
            raise ShowError(f"Play from a time inside the show (0 to {_fmt(plan.length)} s).")
        return min(max(f, 0.0), plan.length), None

    def play(self, show, at=None, now=None, hold=False, fade=None):
        """Start the show at `at`. fade: crossfade from what plays now (seconds; None = start afresh: the
        engine's mode crossfade covers it). hold: wait there for GO (a stepped show after a restart).
        (now: unused, kept for callers; the transport runs on its own clock.)"""
        plan = Plan(show)
        t0, cue = self.resolve(plan, at)
        with self.lock:
            self.calm_cue, self.calm_press = None, _NO_PRESS   # (a show that starts: no cue has said anything yet)
            if fade is not None and self.plan is not None:
                self._jump(plan, t0, cue, fade)
            else:
                self.plan, self.t, self.out, self.dying, self.fade = plan, t0, [], [], None
                self.renderer.reset()
                self.last_mono = None
                self._land(t0, cue)
            self.paused = False
            if hold:
                self.holding = True
            self._tc_arm()
        return self

    def update(self, show):
        """The show that plays was saved: play on with the new version at the same time. A hold that is no
        longer there (the cue deleted, or no longer a hold) lets the playhead go on."""
        with self.lock:
            if self.plan is None or self.plan.id != show["id"]:
                return False
            self.plan = Plan(show)
            self.t = min(self.t, self.plan.length)
            self.ended = not self.plan.loop and self.t >= self.plan.length
            if self.holding and not any(q["hold"] and abs(q["at"] - self.t) <= EDGE for q in self.plan.cues):
                self.holding = False
            return True

    def clear(self):
        with self.lock:
            self.plan, self.out, self.dying, self.fade = None, [], [], None
            self.calm_cue, self.calm_press = None, _NO_PRESS
            self.renderer.reset()

    def _land(self, t, cue=None):
        p = self.plan
        here = cue if cue is not None else next((q for q in reversed(p.cues) if abs(q["at"] - t) <= EDGE), None)
        if here is not None:
            self.t = t = here["at"]                      # (landed on a cue: exactly there, so GO goes on from it)
        i = p.current_index(t)
        self.cue_id = here["id"] if here is not None else (p.cues[i]["id"] if i is not None else None)
        self.holding = bool(here is not None and here.get("hold"))
        self.ended = not p.loop and t >= p.length
        self.events += 1
        if here is not None:
            self._reached(here)
        self._calm_enter(t)                              # (entered or jumped to: the Calm of the section it is in, as a preview)

    def _reached(self, q):
        self.cue_n += 1
        self.cue_log.append({"n": self.cue_n, "index": self.plan.cues.index(q), "name": q["name"]})
        if isinstance(q.get("calm"), bool):              # Calm on / off from here until the show stops (a press gives way)
            self.calm_cue, self.calm_press = q["calm"], _NO_PRESS

    def _raw(self):
        """The crossfading positions with their weights, unnormalised: [[Plan, t, w]]."""
        if self.plan is None:
            return []
        if self.fade is None:
            return [[self.plan, self.t, 1.0]]
        k = _clamp01((self.clock - self.fade["start"]) / self.fade["dur"])
        return [[p, t, w * (1 - k)] for p, t, w in self.out] + [[self.plan, self.t, k]]

    def _dying_w(self, d):
        return d[2] * _clamp01(1 - (self.clock - d[3]) / DROP_FADE)

    def _positions(self):
        """[(Plan, t, w)] with the weights summing to 1: the crossfade and the positions dying on their own."""
        items = [x for x in self._raw() if x[2] > 0] + [[d[0], d[1], self._dying_w(d)] for d in self.dying]
        items = [x for x in items if x[2] > 0]
        tot = sum(x[2] for x in items)
        if tot <= 1e-9:
            return [(self.plan, self.t, 1.0)] if self.plan is not None else []
        return [(p, t, w / tot) for p, t, w in items]

    def _jump(self, plan, t, cue, fade, now=None):
        """Crossfade to (plan, t). What plays keeps playing and fades out: the strongest MAX_POSITIONS - 1
        positions with the new fade, any others on their own over DROP_FADE (so no weight ever vanishes). With Calm off
        (decided after landing: the cue jumped to may turn it off) the fade is the cue's own, and a fade of 0 is a cut:
        everything that played before is gone at once."""
        fade = float(fade if fade is not None else DEFAULT_CUE_FADE)
        raw = sorted((x for x in self._raw() if x[2] > 1e-4), key=lambda x: -x[2])
        self.plan, self.t = plan, t
        self.paused = False
        self._land(t, cue)
        if self.calm:
            fade = max(MIN_FADE, fade)
        elif fade <= 0:
            self.out, self.dying, self.fade = [], [], None
            return
        self.out = raw[:MAX_POSITIONS - 1]
        self.dying += [[p, tt, w, self.clock] for p, tt, w in raw[MAX_POSITIONS - 1:]]
        self.dying = [d for d in self.dying if self._dying_w(d) > 0]
        if len(self.dying) > MAX_DYING:                  # (only GO hammered many times a second gets here)
            self.dying = sorted(self.dying, key=self._dying_w)[-MAX_DYING:]
        self.fade = {"start": self.clock, "dur": fade, "to": cue["id"] if cue is not None else None}

    # -- the operator's buttons
    def go(self, now=None):
        """From a hold (or a pause): continue. While playing: jump to the next cue with its fade. At the end
        of a non-looping show, or with no cue ahead: nothing. Within GO_LOCKOUT of the last GO taken:
        ignored. -> "continue" | "jump" | "ignored" | None."""
        with self.lock:
            if self.plan is None or self.tc_state is not None:      # (following timecode: the code moves it)
                return None
            if not self._press("go"):
                return "ignored"
            if self.holding or self.paused:
                self.holding = self.paused = False
                self._took("go")
                return "continue"
            if self.ended:
                return None
            nxt = self.plan.next_cue(self.t)
            if nxt is None:
                return None
            self._jump(self.plan, nxt["at"], nxt, nxt["fade"])
            self._took("go")
            return "jump"

    def back(self, now=None):
        """Jump to the cue before the current one (or the start) with that cue's fade."""
        with self.lock:
            if self.plan is None or self.tc_state is not None:      # (following timecode: the code moves it)
                return None
            if not self._press("back"):
                return "ignored"
            self._took("back")
            p = self.plan
            i = p.current_index(self.t)
            target = p.cues[i - 1] if i is not None and i >= 1 else None
            self._jump(p, target["at"] if target else 0.0, target,
                       target["fade"] if target else DEFAULT_CUE_FADE)
            return "jump"

    def jump_to(self, at, fade=None, now=None):
        """Play from here while playing: a cue (with its fade) or a time (DEFAULT_CUE_FADE)."""
        with self.lock:
            t, cue = self.resolve(self.plan, at)
            self._jump(self.plan, t, cue, fade if fade is not None else (cue["fade"] if cue else DEFAULT_CUE_FADE))

    def pause(self, paused):
        with self.lock:
            self.paused = bool(paused) and self.tc_state is None      # (following timecode: the code moves it)

    # -- time
    def tick(self, dt, now=None):
        """Advance the transport by dt seconds without rendering (tests)."""
        with self.lock:
            dt = max(float(dt), 0.0)
            self.clock += dt
            self._tick(dt)

    @staticmethod
    def _advance(o, dt):
        p, t = o[0], o[1] + dt
        o[1] = (t % p.length if p.loop else min(t, p.length)) if t >= p.length else t

    def _tick(self, dt, now=None):
        if self.fade is not None and self.clock - self.fade["start"] >= self.fade["dur"]:
            self.fade, self.out = None, []
        self.dying = [d for d in self.dying if self.clock - d[3] < DROP_FADE]
        if self.plan is None or self.paused or dt <= 0:
            return
        for o in self.out + self.dying:                  # fading-out positions play on
            self._advance(o, dt)
        if self.tc_state is not None:                    # (following timecode: the code moves the playhead, _tc_follow)
            return
        if self.holding or self.ended:
            return
        p, t0, t1 = self.plan, self.t, self.t + dt
        for _ in range(4):
            end = min(t1, p.length)
            for q in p.cues:
                if t0 < q["at"] <= end:
                    self.cue_id = q["id"]
                    self.events += 1
                    self._reached(q)
                    if q["hold"]:
                        self.t, self.holding = q["at"], True
                        return
            if t1 < p.length:
                self.t = t1
                return
            if not p.loop:
                self.t, self.ended = p.length, True
                return
            t1 -= p.length
            t0 = -1.0                                    # a cue at 0 counts after the wrap
        self.t = min(max(t1, 0.0), p.length)

    def frame(self, now, room, eff, calm, dt=None, mono=None, base=None):
        """The render thread. The playhead and the fades advance by the time since the last frame (mono: a
        monotonic clock; without it, `now`), never backwards and at most 1 s; the effects by dt (the engine's)
        or that time, at most MAX_EFFECT_DT. base(): what the lights show outside a timecode show's range (the mode
        before the show: one (n, 3) frame per strip, or None for dark); only called while it shows."""
        ref = mono if mono is not None else now
        with self.lock:
            self.base_calm = bool(calm)                  # (calm: the project's, without the show; a cue may override it)
            d = 1 / 40 if self.last_mono is None else min(max(ref - self.last_mono, 0.0), 1.0)
            self.last_mono = ref
            self.clock += d
            self._tc_follow()
            self._tick(d)
            pos = self._positions()
            up = self._upcoming()
            calm = self.calm
            bw = self._tc_base(d)
        if not pos:
            return [np.zeros((n, 3)) for n in room.sizes]
        edt = _real(dt) if dt is not None else d
        edt = min(max(edt if edt is not None else d, 0.0), MAX_EFFECT_DT)
        if bw > 0:                                       # (a timecode show outside its range, or fading to or from it)
            return self._tc_mix(pos, bw, base, room, eff, now, edt, calm, up)
        return self.renderer.render(pos, room, eff, now, edt, calm, upcoming=up)

    # -- timecode (a show with `timecode`; docs/timeline.md "Timecode"). While such a show is the one on the lights, the
    # code moves the playhead (code - offset): the show starts when the code comes inside its length, follows small
    # steps in place, jumps over TC_JUMP_FRAMES (a crossfade with the cue's fade with Calm on, a cut with Calm off),
    # holds when no code has come for timecode.FRESH s, and shows the base outside its range. GO, Back and Pause do
    # nothing meanwhile. Stop ends the show mode (the engine), so following ends with it until the show is played again.
    def _tc_arm(self):
        """play(): a show that follows timecode waits for the code with the base showing (faded to it if a show was
        visible: the base weight moves there in frame()); any other show plays with no base."""
        if tc_conf(self.plan) is None:
            self.tc_state, self.tc_bw_to, self.tc_code = None, 0.0, None
            if not self.out:
                self.tc_bw = 0.0
            return
        self.tc_state, self.tc_bw_to, self.tc_code = "waiting", 1.0, None
        self.holding = self.paused = False
        self.tc_far = None
        if not self.out:                                 # (nothing of a show was visible: the base is there at once)
            self.tc_bw = 1.0

    def _tc_follow(self):
        conf = tc_conf(self.plan)
        if conf is None:
            if self.tc_state is not None:                # (saved without timecode while following: it plays on from here)
                self.tc_state, self.tc_bw_to = None, 0.0
            return
        if self.lead:
            conf = {**conf, "offset": conf["offset"] - self.lead}
        if self.tc_state is None:                        # (saved with timecode while playing: it stands until code comes)
            self.tc_state, self.holding, self.paused = "holding", False, False
        p = self.tc_hub.get(conf["source"])
        self.tc_code = p
        if p is None or not p["running"]:
            if self.tc_state == "running":
                self.tc_state = "holding"
                last = p["secs"] - conf["offset"] if p is not None else None
                if last is not None and 0 <= last < self.plan.length \
                        and abs(self.t - last) <= timecode.EXTRAPOLATE + 1e-6:
                    self.t = last                        # (it holds on the last code, not where it was carried to)
            return
        # running: the code carried forward by its age (at most EXTRAPOLATE); resuming after a stop: the code as it came
        resume = self.tc_state != "running"
        target = p["secs"] + (0.0 if resume else p["dir"] * min(p["age"], timecode.EXTRAPOLATE)) - conf["offset"]
        if not 0 <= target < self.plan.length:
            self.tc_state, self.tc_bw_to = "outside", 1.0
            return
        # running, a code that comes back after a gap in delivery (within timecode.FRESH) close to where real time has
        # taken it is followed in place; only a relocate further off than TC_FOLLOW is a jump (a crossfade with Calm on)
        reach = TC_FOLLOW if self.tc_state == "running" else TC_JUMP_FRAMES / timecode.real_fps(p["fps"])
        near = abs(target - self.t) <= reach + 1e-6
        if self.tc_state in ("running", "holding") and self.tc_bw_to == 0 and near:
            self._tc_step(target, p["dir"] < 0)
        elif self.tc_bw >= 1 - 1e-6:                     # only the base shows: place the show there (it fades or cuts in)
            self.out, self.dying, self.fade = [], [], None
            self.t = target
            self._land(target)
        else:                                            # a jump: the cue's crossfade with Calm on, a cut with Calm off
            i = self.plan.current_index(target)
            q = self.plan.cues[i] if i is not None else None
            self._jump(self.plan, target, None, (q["fade"] if q else DEFAULT_CUE_FADE) if self.calm else 0.0)
        self.holding = self.ended = False
        self.tc_bw_to = 0.0
        self.tc_state = "running" if p["dir"] else "holding"

    def _tc_step(self, target, back=False):
        """Follow the code in place: cues passed on the way forward are reached (cue outputs, the saved state).
        back: the code runs backwards (not a step back from packet jitter while it runs forwards)."""
        old, p = self.t, self.plan
        # a cue is reached once: after a jitter step back (at most TC_JUMP_FRAMES, under 0.1 s) the cues up to the
        # furthest time already reached aren't reached again; a code running backwards starts from where it is
        far = self.tc_far
        lo = far if (not back and far is not None and old <= far <= old + TC_JITTER_BACK) else old
        self.tc_far = target if back else max(lo, target)
        if target > lo:
            for q in p.cues:
                if lo < q["at"] <= target:
                    self.cue_id = q["id"]
                    self.events += 1
                    self._reached(q)
        elif target < old:
            i = p.current_index(self.tc_far)             # (a jitter step back keeps the cue already reached)
            self.cue_id = p.cues[i]["id"] if i is not None else None
            # back over a cue with `calm`, with the code running backwards: the Calm of the section it is in. A step back
            # of a few ms from jitter while the code runs forwards changes nothing (nor undoes an operator's press).
            if back and any(target < q["at"] <= old and isinstance(q.get("calm"), bool) for q in p.cues):
                self._calm_enter(target)
        self.t = target

    def _tc_base(self, d):
        """The base's weight now: it moves to tc_bw_to over TC_BASE_FADE with Calm on, at once with Calm off."""
        to = self.tc_bw_to if self.tc_state is not None else 0.0
        if not self.calm:
            self.tc_bw = to
        elif self.tc_bw != to:
            step = d / TC_BASE_FADE
            self.tc_bw = min(to, self.tc_bw + step) if to > self.tc_bw else max(to, self.tc_bw - step)
        return self.tc_bw

    def _tc_mix(self, pos, bw, base, room, eff, now, edt, calm, up):
        """The show at (1 - bw) over the base at bw. At bw 1 the show renders nothing (its clips for where the code
        may come in are still built ahead)."""
        frames = self.renderer.render([(p, t, w * (1 - bw)) for p, t, w in pos], room, eff, now, edt, calm, upcoming=up)
        try:
            b = base() if base is not None else None
        except Exception as e:                           # (the base must never take the show down; logged once per error)
            if repr(e) != self.__dict__.get("_tc_err"):
                self._tc_err = repr(e)
                LOG(f"! timecode base: {e!r}")
            b = None
        if b is None or len(b) != len(frames):
            return frames
        return [f + np.asarray(x, float) * bw for f, x in zip(frames, b)]

    def _upcoming(self):
        """Where the show may be soon, for building clips ahead: [(Plan, t, due)], in the order they're
        built: DUE_SOON s ahead of the playhead and the next cue (GO) are due (built even in a busy frame),
        then LOOKAHEAD s ahead and the cue before the current one (Back); while holding, all are due."""
        p = self.plan
        if p is None:
            return []
        still = self.holding or self.paused
        out = [(p, self.t + DUE_SOON, True)] if not still else []
        nxt = p.next_cue(self.t)
        if nxt is not None:
            out.append((p, nxt["at"], True))
        out.append((p, self.t + LOOKAHEAD, still))
        i = p.current_index(self.t)
        if i is not None and i >= 1:
            out.append((p, p.cues[i - 1]["at"], still))
        return out

    # -- the projection track (phase 13): what it shows, for projection.Hub. Not the render thread's work: the hub asks
    # about 20 times a second, and this only reads the transport under its lock.
    def projection_view(self, mono=None, ahead=PROJ_AHEAD):
        """{"items": [{"key", "scene", "time", "rate", "w", "w2"}], "h": s} of the show's projection track, or None (no
        show, or no projection track, or it is muted). An item is a scene clip under a playhead position: its media time
        now (the show time minus the clip's start plus its `in`), rate 1 while that position moves (0 paused, holding, at
        the end, or timecode standing), its weight now (w: the clip's envelope times the position's crossfade weight,
        normalised so the items never add up to more than 1) and in h seconds (w2). h reaches to the next change of slope
        (a fade's start or end) but at most `ahead`, so a linear fade between them is exact. No clip under the playhead:
        no items (black while the show plays)."""
        mono = time.monotonic() if mono is None else mono
        with self.lock:
            p = self.plan
            if p is None or p.projection_track() is None:
                return None
            d = 0.0 if self.last_mono is None else min(max(mono - self.last_mono, 0.0), 1.0)
            moving = not (self.paused or self.holding or self.ended) and self.tc_state in (None, "running")
            others = not self.paused
            calm = self.calm
            bw0 = self.tc_bw if self.tc_state is not None else 0.0
            bw_to = self.tc_bw_to if self.tc_state is not None else 0.0

            def bw_at(x):                                # (the base's weight x s after the last frame: _tc_base)
                if not calm or abs(bw_to - bw0) <= 1e-6:
                    return bw0 if calm else bw_to
                step = x / TC_BASE_FADE
                return min(bw_to, bw0 + step) if bw_to > bw0 else max(bw_to, bw0 - step)
            bw = bw_at(d)
            pos, kinks = self._proj_positions(d, moving, others)
            if calm and abs(bw_to - bw) > 1e-6:          # (the show fading in from the base, or out to it: a kink at its end)
                kinks.append(abs(bw_to - bw) * TC_BASE_FADE)
            h = ahead
            for k in kinks:
                if k > 1e-3:
                    h = min(h, k)
            for role, (pl, t, _w, mv) in pos.items():
                tr = pl.projection_track(calm)
                if not mv or tr is None:
                    continue
                for cl, _cw, lt in pl.proj_at(tr, t):
                    for edge in (cl["s0"] + cl["rise"], cl["e1"] - cl["fall"], cl["e1"], cl["start"]):
                        if edge - lt > 1e-3:
                            h = min(h, edge - lt)
                for cl in tr["clips"]:
                    for edge in (cl["s0"], cl["start"]):
                        if 1e-3 < edge - t < h:
                            h = edge - t
            h = max(h, 0.05)
            later, _ = self._proj_positions(d + h - PROJ_STEP, moving, others)
            now_items = self._proj_items(pos, calm, bw)
            then_items = self._proj_items(later, calm, bw_at(d + h - PROJ_STEP))
        items = [{**it, "w2": round(then_items[k]["w"], 4) if k in then_items else 0.0} for k, it in now_items.items()]
        for k, it in then_items.items():                 # (one a fade brings in within h: there at weight 0 now)
            if k not in now_items:
                items.append({**it, "time": round(it["time"] - (h - PROJ_STEP) * it["rate"], 4), "w": 0.0,
                              "w2": round(it["w"], 4)})     # (moved back by h at its rate: a clip before its start
        #                                                         runs towards its in point, rate 1; standing, rate 0)
        return {"items": items, "h": round(h, 3)}

    def projection_next(self, ahead=10.0):
        """The scenes of the projection track's clips that may come up soon, for preroll: those starting within `ahead`
        seconds of the playhead, and while it holds at a cue, the clips from that cue on."""
        with self.lock:
            p = self.plan
            if p is None or p.projection_track() is None:
                return []
            out = p.projection_next(self.t, ahead)
            if self.holding:                             # (the clip after the hold, however far)
                nxt = next((sc for sc in p.projection_next(self.t, 2 * p.length + 1) if sc not in out), None)
                if nxt is not None:
                    out.append(nxt)
            return out

    def _proj_positions(self, d, moving, others):
        """{role: (Plan, t, weight, moving)} of the playhead positions d seconds from the last frame (as _positions
        weighs them; the playhead stops at a hold), and the seconds to each crossfade's end (kinks)."""
        p, clk, kinks = self.plan, self.clock + d, []

        def adv(pl, t, mv):
            if not mv or d <= 0:
                return t
            t2 = t + d
            return (t2 % pl.length if pl.loop else pl.length) if t2 >= pl.length else t2
        t = self.t
        if moving:
            hold = next((q for q in p.cues if q["hold"] and t < q["at"] <= min(t + d, p.length)), None)
            t = hold["at"] if hold is not None else adv(p, t, True)
        items = {}
        if self.fade is None:
            items["main"] = [p, t, 1.0, moving]
        else:
            k = _clamp01((clk - self.fade["start"]) / self.fade["dur"])
            kinks.append(self.fade["start"] + self.fade["dur"] - clk)
            for i, (pp, tt, w) in enumerate(self.out):
                items[f"out{i}"] = [pp, adv(pp, tt, others), w * (1 - k), others]
            items["main"] = [p, t, k, moving]
        for i, dd in enumerate(self.dying):
            kinks.append(dd[3] + DROP_FADE - clk)
            items[f"dying{i}"] = [dd[0], adv(dd[0], dd[1], others), dd[2] * _clamp01(1 - (clk - dd[3]) / DROP_FADE),
                                  others]
        tot = sum(x[2] for x in items.values() if x[2] > 0)
        if tot <= 1e-9:
            return {"main": (p, t, 1.0, moving)}, kinks
        return {r: (x[0], x[1], max(x[2], 0.0) / tot, x[3]) for r, x in items.items()}, kinks

    @staticmethod
    def _proj_items(pos, calm, bw):
        """{(role, plan id, clip key): {"key", "scene", "time", "rate", "w"}}, the weights normalised to at most 1 and
        scaled by 1 - bw (a timecode show outside its range)."""
        out = {}
        for role, (pl, t, pw, mv) in pos.items():       # (a position at weight 0 too: one a crossfade is bringing in)
            tr = pl.projection_track(calm)
            if tr is None:
                continue
            for cl, w, lt in pl.proj_at(tr, t):
                tm, rate = proj_time(cl, lt, mv)
                out[(role, pl.id, cl["key"])] = {"key": f"{pl.id}/{cl['key']}", "scene": cl["scene"],
                                                 "time": round(tm, 4), "rate": rate, "first": cl["at"],
                                                 "w": w * pw}
        tot = sum(it["w"] for it in out.values())
        k = (1 / tot if tot > 1 else 1.0) * (1 - bw)
        for it in out.values():
            it["w"] = round(it["w"] * k, 4)
        return out

    # -- for the site
    def live(self):
        with self.lock:
            p = self.plan
            if p is None:
                return None
            i = p.current_index(self.t)
            cur = p.cues[i] if i is not None else None
            nxt = p.next_cue(self.t)
            return {"id": p.id, "name": p.name, "t": round(self.t, 2), "length": p.length, "loop": p.loop,
                    "paused": self.paused, "holding": self.holding, "ended": self.ended,
                    "cue": {"current": {k: cur[k] for k in ("id", "name", "at")} if cur else None,
                            "next": {k: nxt[k] for k in ("id", "name", "at", "hold")} if nxt else None},
                    "fading_to": self.fade["to"] if self.fade is not None else None,
                    "calm": self.calm_cue,               # (what the last cue reached said about Calm: null = nothing)
                    "error": self.renderer.error if self.plan is not None else None,
                    "ignored": ({"what": self.ignored["what"], "at": self.ignored["at"]}
                                if self.ignored is not None and time.monotonic() - self.ignored["mono"] < IGNORED_FOR
                                else None),
                    "timecode": self._tc_live()}

    def _tc_live(self):
        """live.show.timecode: null, or {"source", "state", "code": "hh:mm:ss:ff" | null, "offset"} while following."""
        conf = tc_conf(self.plan)
        if self.tc_state is None or conf is None:
            return None
        c = self.tc_code
        return {"source": conf["source"], "state": self.tc_state, "code": c["text"] if c else None,
                "offset": conf["text"]}

    def saved(self):
        """What state.json keeps while the show plays."""
        with self.lock:
            p = self.plan
            i = p.current_index(self.t) if p else None
            return {"id": p.id if p else None, "cue": p.cues[i]["id"] if i is not None else None,
                    "t": round(self.t, 2), "playing": not (self.paused or self.holding),
                    **({"calm": self.calm_cue} if self.calm_cue is not None else {})}


# ------------------------------------------------------------------ the preview ----
# Previews share the computer with the live lights. All of them together get at most PREVIEW_SHARE of the
# time (a render that took c seconds is followed by c * (1 / PREVIEW_SHARE - 1) of rest for every client),
# they render in the gap after a live frame, and they render only the 120 LEDs per strip the page shows.
PREVIEW_TTL = 30.0                 # s: a client's effects are let go after this without a request
PREVIEW_CLIENTS = 8
PREVIEW_SHARE = 0.12               # of the time, all previews together
PREVIEW_WAIT = 1.5                 # s: the longest a request with nothing to show yet waits for its turn
PREVIEW_LED_CLIPS = 300_000        # LEDs x clips the previews keep alive together (their memory)
LIVE_FRAME = {"start": 0.0, "end": 0.0}                  # time.monotonic() of the engine's last frame
_PREVIEWS = {}                                           # client -> {"r": Renderer, "seen", "last"}
_PREVIEW_LOCK = threading.Lock()
_BUDGET = {}                                             # client -> (until, want, result)
_SHARED = {}                                             # want -> (result, t): the last frame of any client
_GLOBAL = {"next": 0.0}
_ROOMS = {}                                              # id(positions) -> the sampled room
_PLANS = {}                                              # show signature -> Plan


def _room_sig(project_id, positions, groups):
    import sim
    where = hashlib.blake2b(np.concatenate(positions).round(3).tobytes(), digest_size=6).hexdigest() if positions else ""
    return (project_id, where, sim._groups_sig(groups))


def _preview_room(project_id, positions, groups):
    """(room key, positions, group masks, sizes) of the room as the preview renders it: strips longer than
    sim.FRAME_SAMPLES LEDs keep only the LEDs the page shows. Cached per positions object."""
    import sim
    hit = _ROOMS.get(id(positions))
    if hit is not None and hit[0] is positions and hit[1] is groups and hit[2] == project_id:
        return hit[3]
    rkey = _room_sig(project_id, positions, groups)
    idxs, pos = [], []
    for p in positions:
        p = np.asarray(p, float)
        n = len(p)
        ix = np.round(np.arange(sim.FRAME_SAMPLES) * (n - 1) / (sim.FRAME_SAMPLES - 1)).astype(int) \
            if n > sim.FRAME_SAMPLES else np.arange(n)
        idxs.append(ix)
        pos.append(p[ix])
    sub = None
    if isinstance(groups, dict):
        sub = {}
        for gid, masks in groups.items():
            row = []
            for i, ix in enumerate(idxs):
                m = masks[i] if isinstance(masks, (list, tuple)) and i < len(masks) else None
                if m is None:
                    row.append(None)
                    continue
                a = np.zeros(int(ix.max()) + 1 if len(ix) else 0)
                try:
                    v = np.asarray(m, float).reshape(-1)
                    a[:min(len(a), len(v))] = v[:len(a)]
                except (TypeError, ValueError):
                    pass
                row.append(a[ix].astype(np.float32))
            sub[gid] = row
    res = (rkey, pos, sub, [len(p) for p in pos])
    if len(_ROOMS) > 8:
        _ROOMS.clear()
    _ROOMS[id(positions)] = (positions, groups, project_id, res)
    return res


def show_sig(show):
    try:
        return hashlib.blake2b(json.dumps(show, sort_keys=True, ensure_ascii=False).encode("utf-8", "surrogatepass"),
                               digest_size=8).hexdigest()
    except (TypeError, ValueError):
        return "?"


def cue_calm(show, t, calm):
    """The Calm a preview at time t plays with: the `calm` of the last cue at or before t that has one, else calm (the
    project's). On the lights the player follows the same rule after a play, a jump or a timecode entry, and the cues
    reached while it plays through."""
    c = _calm_at(show.get("cues") or [], t)
    return bool(calm) if c is None else c


def _calm_src(cues, t):
    """The last cue at or before t that has a `calm` (cues sorted by `at`), else None."""
    for q in reversed(cues):
        if q["at"] <= t + EDGE and isinstance(q.get("calm"), bool):
            return q
    return None


def _calm_at(cues, t):
    """The `calm` of the last cue at or before t that has one, else None."""
    q = _calm_src(cues, t)
    return q["calm"] if q is not None else None


_NO_PRESS = object()                    # Player.calm_press: no operator press since the last calm cue or jump


def _plan_for(show, ssig):
    p = _PLANS.get(ssig)
    if p is None or ssig == "?":
        p = Plan(show)
        if len(_PLANS) > 16:
            _PLANS.clear()
        _PLANS[ssig] = p
    return p


def _load(st):
    return sum(getattr(sc, "n", 0) for e in list(st["r"].clips.values()) if e.get("show") is not None
               for sc, _o, _t in e["show"].parts)


def purge_previews():
    """Let go of previews nobody asked for within PREVIEW_TTL, and of the oldest while all of them keep more
    than PREVIEW_LED_CLIPS LEDs x clips alive (the engine calls this once a second, too). Never waits: while
    a preview request holds the lock (it purges itself when done), this purge is skipped. -> purged?"""
    if not _PREVIEW_LOCK.acquire(blocking=False):
        return False
    try:
        _purge(time.monotonic())
    finally:
        _PREVIEW_LOCK.release()
    return True


def _purge(mono, keep=None):
    for c in [c for c, v in _PREVIEWS.items() if mono - v["seen"] > PREVIEW_TTL]:
        del _PREVIEWS[c]
    for c in [c for c, v in list(_BUDGET.items()) if mono - v[0] > PREVIEW_TTL]:
        _BUDGET.pop(c, None)
    loads = {c: _load(v) for c, v in _PREVIEWS.items()}
    for c in sorted(_PREVIEWS, key=lambda c: _PREVIEWS[c]["seen"]):
        if sum(loads.values()) <= PREVIEW_LED_CLIPS:
            break
        if c != keep:
            del _PREVIEWS[c]
            loads.pop(c, None)


def _wait_for_gap(deadline):
    """While the engine renders frames, start right after one (so a preview mostly runs while the live loop
    sleeps), waiting at most 40 ms for it."""
    end = time.monotonic() + 0.04
    while True:
        m = time.monotonic()
        last = LIVE_FRAME["end"]
        if m - last > 0.2 or m - last < 0.003 or m >= end or m >= deadline:
            return                                       # (no live frames, one just ended, or waited enough)
        time.sleep(0.001)                                # (a live frame renders, or the next is due)


def _rest(until):
    """Before serving a frame again: wait until `until`, at most 0.1 s (the GIL is free meanwhile)."""
    d = min(until - time.monotonic(), 0.1)
    if d > 0:
        time.sleep(d)


def _dark(sizes, t):
    import sim
    return {"tubes": [sim._sample(np.zeros((n, 3))) for n in sizes], "error": None, "t": t, "busy": True,
            "from": None}


def preview(project_id, positions, groups, show, t, eff, calm=False, client=None, solo=None, mix_from=None,
            ssig=None, heads=None):
    """A clean show at time t on a project's own room, simulated (read-only: the lights, scenes.ROOM and the
    engine are never touched): {"tubes": [hex RGB, 120 samples per strip], "error", "t"}. Effects animate in
    real time per client. mix_from: (t0, mix): blend the show at t0 (weight 1 - mix) with t (mix), as a cue
    crossfade does (the response's "from" says which blend it shows: {"t", "mix"}, or null). Within the time
    budget the last frame of the same room is served again (with the t and "from" it was made for); "busy":
    true marks a dark stand-in when there's none yet. heads: those that effects may aim (graph.Aimer.heads), or None; with
    them the answer's "aims" says where the effects point them (graph.Aimer.end)."""
    import sim
    key = client[:48] if isinstance(client, str) and client else "anon"
    if positions and sum(len(p) for p in positions) > sim.MAX_LEDS:
        raise ShowError("This project has too many LEDs to preview.")
    rkey, ppos, pgroups, sizes = _preview_room(project_id, positions or [], groups)
    ssig = ssig or show_sig(show)
    if mix_from is not None:
        mix_from = (float(mix_from[0]), _clamp01(float(mix_from[1])))
    want = (rkey, ssig, tuple(solo) if solo is not None else None, bool(calm), _controls_sig(eff.controls),
            None if mix_from is None else (round(mix_from[0], 1), round(mix_from[1], 2)))
    mono = time.monotonic()
    b = _BUDGET.get(key)
    if b and b[1][0] != rkey:
        b = None                                         # (its last frame is of another room: never served here)
    if b and b[1] == want and mono < b[0]:
        _rest(b[0])                                      # this client's own pace (a flood waits, never spins)
        return b[2]
    if mono < _GLOBAL["next"]:                           # all previews' share is used up for now
        if b:
            _rest(_GLOBAL["next"])
            return b[2]
        sh = _SHARED.get(want)
        if sh is not None:
            _rest(_GLOBAL["next"])
            return sh
    deadline = mono + PREVIEW_WAIT
    with _PREVIEW_LOCK:
        while time.monotonic() < _GLOBAL["next"]:
            if time.monotonic() + 0.001 >= deadline:
                return (b[2] if b else None) or _SHARED.get(want) or _dark(sizes, t)
            time.sleep(min(_GLOBAL["next"] - time.monotonic(), deadline - time.monotonic(), 0.05) + 0.0005)
        _wait_for_gap(deadline)
        start = time.perf_counter()
        mono, now = time.monotonic(), time.time()
        st = _PREVIEWS.get(key)
        if st is None:
            if len(_PREVIEWS) >= PREVIEW_CLIENTS:
                del _PREVIEWS[min(_PREVIEWS, key=lambda c: _PREVIEWS[c]["seen"])]
            st = _PREVIEWS[key] = {"r": Renderer("sim"), "last": None}
        st["seen"] = mono
        dt = 1 / 40 if st["last"] is None else min(max(now - st["last"], 1 / 40), 0.25)
        st["last"] = now
        if not sizes:
            res = {"tubes": [], "error": None, "t": t}
        else:
            room = Room(sizes, pgroups, key=rkey)
            plan = _plan_for(show, ssig)
            pos = [(plan, t, 1.0)]
            if mix_from is not None:
                t0, mix = mix_from
                pos = [(p, tt, w) for p, tt, w in ((plan, t0, 1 - mix), (plan, t, mix)) if w > 0] or pos
            aims = None
            if heads is not None:
                aimer = st.setdefault("aimer", graph.Aimer())
                aimer.heads = heads
                aimer.begin()
            try:
                with scenes.using_room(ppos, pgroups):
                    frames = st["r"].render(pos, room, eff, now, dt, calm, solo=solo)
                err = st["r"].error
            except Exception as e:                       # never a 500
                st["r"].reset()
                frames, err = [np.zeros((n, 3)) for n in sizes], f"the show couldn't be previewed: {type(e).__name__}"
            finally:
                if heads is not None:
                    aims = aimer.end()
            res = {"tubes": [sim._sample(fr) for fr in frames], "error": err, "t": t, **({"aims": aims} if heads is not None else {})}
        res["from"] = None if mix_from is None else {"t": mix_from[0], "mix": mix_from[1]}
        cost = time.perf_counter() - start
        done = time.monotonic()
        _GLOBAL["next"] = done + cost * (1 / PREVIEW_SHARE - 1)
        _purge(done, keep=key)
        _BUDGET[key] = (done + 2 * cost, want, res)
        if len(_SHARED) > 4 * PREVIEW_CLIENTS:
            _SHARED.clear()
        _SHARED[want] = res
    return res
