"""The simulator: an effect playing on a project's own layout, for its 3D preview. Read-only: it never
touches the engine, the lights or scenes.ROOM (what the lights use), and nothing is sent anywhere.

frame() returns the same shape as graph.frame (the node studio's preview): {"tubes": [hex RGB per strip,
FRAME_SAMPLES samples each, show order], "error": None | message}. Node-graph effects go through
graph.frame itself; the built-in scenes run in a scenes.Show of their own per client, built for the
project's layout (scenes.using_room), advanced by the real time between calls and fed a synthetic beat.
"""

import hashlib
import threading
import time

import numpy as np

import graph
import scenes
from modes_base import SyntheticAudio, make_look

FRAME_SAMPLES = graph.FRAME_SAMPLES
CLIENT_TTL = 30.0          # s: a preview nobody asked for in this long is dropped
MAX_CLIENTS = 16
MAX_LEDS = 20000           # per project (projects.MAX_LEDS)
_CLIENTS = {}
_LOCK = threading.Lock()


class SimError(ValueError):
    """The effect can't be previewed (a readable message, a 400 for the API)."""


def _colours(fx, show_colours):
    cols = [c for c in (fx.get("colors") or []) if isinstance(c, str)]
    return cols if fx.get("source") == "fixed" and cols else (cols or show_colours)


def _sample(fr):
    n = len(fr)
    idx = np.round(np.arange(FRAME_SAMPLES) * (n - 1) / (FRAME_SAMPLES - 1)).astype(int) if n > 1 else np.zeros(FRAME_SAMPLES, int)
    fr = np.nan_to_num(np.asarray(fr, float)[idx])
    rgb = fr / np.maximum(fr.max(1, keepdims=True), 1.0)
    return (np.clip(rgb, 0, 1) * 255).astype(np.uint8).tobytes().hex()


_BUDGET = {}                                            # client -> (at, cost s, want, result)
_BUDGET_LOCK = threading.Lock()


def _groups_sig(groups):
    if not groups:
        return None
    h = hashlib.blake2b(digest_size=6)
    for gid in sorted(groups):
        h.update(gid.encode())
        for m in groups[gid]:
            h.update(b"-" if m is None else np.asarray(m, np.float32).tobytes())
    return h.hexdigest()


def frame(project_id, positions, fx, show_colours, calm=False, client=None, groups=None, controls=None):
    """fx: an effects-library entry (built-in or the project's own). positions: the project's strips.
    groups: the project's group masks (projects.group_masks), for node graphs that use groups.
    controls: the control values its Control nodes read (controls.py's snapshot shape): None = the live
    bus (the project on the lights), else e.g. controls.defaults_snapshot(...) for another project.
    A time budget keeps the live lights first: a preview that took c seconds to render is served again
    from its last frame until 3c have passed, so a big project previews at a lower rate instead of
    crowding the engine's render loop."""
    key = (client[:48] if isinstance(client, str) and client else "anon")
    want = (project_id, fx.get("id") if isinstance(fx, dict) else None, bool(calm),
            tuple(len(p) for p in positions or ()), tuple(show_colours or ()), _groups_sig(groups),
            graph._controls_sig(controls))
    now = time.perf_counter()
    with _BUDGET_LOCK:
        b = _BUDGET.get(key)
        if b and b[2] == want and now - b[0] < 3 * b[1]:
            return b[3]
    out = _frame(project_id, positions, fx, show_colours, calm, client, groups, controls)
    done = time.perf_counter()
    with _BUDGET_LOCK:
        for k in [k for k, v in _BUDGET.items() if done - v[0] > CLIENT_TTL]:
            del _BUDGET[k]
        if len(_BUDGET) < 4 * MAX_CLIENTS:
            _BUDGET[key] = (done, done - now, want, out)
    return out


def _frame(project_id, positions, fx, show_colours, calm=False, client=None, groups=None, controls=None):
    if not positions:
        return {"tubes": [], "error": None}
    if sum(len(p) for p in positions) > MAX_LEDS:
        raise SimError("This project has too many LEDs to preview.")
    if not isinstance(fx, dict):
        raise SimError("No such effect.")
    cols = _colours(fx, show_colours)
    client = (client[:48] if isinstance(client, str) and client else "anon")
    where = hashlib.blake2b(np.concatenate(positions).round(3).tobytes(), digest_size=6).hexdigest()   # the layout
    if fx.get("scene") == "graph":
        look = make_look(cols, "graph")
        look["calm"] = bool(calm)
        tag = hashlib.blake2b(f"{project_id}:{where}".encode(), digest_size=6).hexdigest()   # fits graph's 64 chars
        return graph.frame(fx.get("graph"), positions, look, client=f"sim:{client[:40]}:{tag}", groups=groups,
                           controls=controls)
    scene = fx.get("scene")
    if scene not in scenes.SCENES or scene == "graph":
        raise SimError("This effect follows live data (weather, prices...) and can't be previewed here yet.")
    sizes = [len(p) for p in positions]
    want = (project_id, fx.get("id"), scene, tuple(cols), bool(calm), tuple(sizes), where)
    now = time.time()
    with _LOCK:
        for c in [c for c, v in _CLIENTS.items() if now - v["seen"] > CLIENT_TTL]:
            del _CLIENTS[c]
        st = _CLIENTS.get(client)
        if st is None or st["want"] != want:
            look = make_look(cols, scene, seed=7)
            look["started"] = now
            if calm:
                look = scenes.calm_look(look)
            with scenes.using_room(positions):
                show = scenes.Show(look, sizes, now)
            show.reveal_at = now - 60                   # no sparkle-in: show the effect itself
            st = {"want": want, "show": show, "audio": SyntheticAudio(bpm=112, energy=0.55, seed=3), "t": now - 1 / 40}
            if len(_CLIENTS) >= MAX_CLIENTS:
                del _CLIENTS[min(_CLIENTS, key=lambda c: _CLIENTS[c]["seen"])]
            _CLIENTS[client] = st
        st["seen"] = now
        dt = min(max(now - st["t"], 1 / 40), 0.25)
        st["t"] = now
        try:
            with scenes.using_room(positions):
                frames = st["show"].render(dt, st["audio"].update(now), now)
        except Exception as e:                          # never a 500
            _CLIENTS.pop(client, None)
            return {"tubes": [_sample(np.zeros((n, 3))) for n in sizes],
                    "error": f"the effect couldn't run here: {type(e).__name__}"}
    return {"tubes": [_sample(fr) for fr in frames], "error": None}
