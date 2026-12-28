"""The effects library ("FX"): every look the ceiling can show, the pool Music sync picks from, and
the FX people make in the site's FX maker.

An FX = a base animation (one of scenes.SCENE_INFO) + where its colours come from + speed, energy and
sound + the genres it suits. The built-in FX are the animations themselves, coloured by the album
cover, plus the four ambient data modes (weather, northern lights, electricity price, daylight).
FX people make are saved in fx.json together with which FX are in the pool.

Colour sources: "album" (the song's cover; outside Music sync the last cover), "fixed" (chosen
colours), or a data mode - "weather", "aurora", "price", "daylight" - whose live colours are fetched
every 10 minutes. Calm mode still swaps flashy animations for calm ones on top of all this.
"""

import hashlib
import json
import os
import re
import threading
import time
from pathlib import Path

from modes_base import rgb_to_hex
from scenes import CALM_SCENES, SCENE_INFO
from songinfo import SCENE_RULES
from spatial import SPATIAL_GENRES

SOURCES = ("album", "fixed", "weather", "aurora", "price", "daylight")
DATA_SOURCES = ("weather", "aurora", "price", "daylight")
AMBIENT = {"weather": ("Weather", "The weather outside: rain falls in drops, snow drifts, sun glitters."),
           "aurora": ("Northern lights", "The aurora forecast: faint drifting green when quiet, wild when it's up."),
           "price": ("Electricity price", "Calm green when power is cheap, restless red when it's expensive."),
           "daylight": ("Daylight", "Follows the sun outside, from dawn to deep night.")}
GENRES = {**{name: words for name, words in SCENE_RULES}, **SPATIAL_GENRES}
HEX = re.compile(r"^#[0-9a-fA-F]{6}$")


CONTENT = ("name", "description", "scene", "graph", "source", "colors", "speed", "energy", "audio", "genres")


def rev(fx):
    """Changes with everything a person or a Claude can edit in an effect (mcp_server.py: was it edited by hand?)."""
    return hashlib.sha1(json.dumps([fx.get(k) for k in CONTENT], sort_keys=True, default=str).encode()).hexdigest()[:10]


def _clamp(v, lo=0, hi=100, default=50):
    try:
        return int(min(hi, max(lo, int(v))))
    except (TypeError, ValueError):
        return default


# seconds between tries, to read fx.json and to replace it: Windows refuses that while someone has the file open
TRIES, WRITE_TRIES = (0.02, 0.05, 0.1, 0.2), (0.01,) * 20 + (0.05,) * 16


class FXStore:
    def __init__(self, path, log=print):
        self.path, self.log = Path(path), log
        self.lock = threading.Lock()
        self._writing, self._made, self._written = threading.Lock(), 0, 0
        self.late = False                            # a change isn't on disk yet: a project switch keeps this store
        self.failed = False                          # and the last write failed: retry() (the engine's status thread)
        self.unread = False                          # there is a file, but it couldn't be read: kept aside before a write
        saved = self._load()
        # (an id of only dots would leave its URL, /api/fx/{id}: skipped)
        self.custom = [f for f in saved.get("custom", []) if isinstance(f, dict) and isinstance(f.get("id"), str)
                       and f["id"].strip(".")]
        self.pool_state = dict(saved.get("pool", {}))

    def _load(self):
        for wait in (*TRIES, None):
            try:
                import projects
                saved = projects.mended(json.loads(self.path.read_text(encoding="utf-8")))
                if isinstance(saved, dict) and isinstance(saved.get("custom", []), list) and isinstance(saved.get("pool", {}), dict):
                    return saved
                err = "not an effects library"
            except FileNotFoundError:                # a new project
                return {}
            except (OSError, ValueError, RecursionError) as e:
                err = repr(e)
            if wait is not None:
                time.sleep(wait)
        self.unread = True
        self.log(f"! {self.path} couldn't be read ({err}): only the built-in effects now. The file is kept, and copied to "
                 f"{self.path.stem}.unreadable-<time>.json before anything is written over it")
        return {}

    def _keep_aside(self):
        """Copy the file that couldn't be read. OSError if that fails: then nothing may be written over it either."""
        try:
            raw = self.path.read_bytes()
        except FileNotFoundError:
            self.unread = False
            return
        aside = self.path.with_name(f"{self.path.stem}.unreadable-{time.strftime('%Y%m%d-%H%M%S')}.json")
        with open(aside, "xb") as f:                 # (never over an earlier copy)
            try:
                f.write(raw)
                f.flush()
            except OSError:
                f.close()
                aside.unlink(missing_ok=True)
                raise
        self.unread = False
        self.log(f"! {self.path.name} couldn't be read at the start: its contents are in {aside.name}")

    def _changed(self):
        """What to write now (under self.lock): (number, contents)."""
        self._made, self.late = self._made + 1, True
        return self._made, {"custom": list(self.custom), "pool": dict(self.pool_state)}

    def write(self, change, tries=WRITE_TRIES):
        """fx.json, after self.lock is released: the render loop and the site never wait for the disk. An older change than
        the one on disk is skipped (the newer one holds it). Atomic (tmp + replace): the file is always whole."""
        n, data = change
        with self._writing:
            if n <= self._written:
                return
            text, tmp = json.dumps(data, indent=1, ensure_ascii=False), self.path.with_name(self.path.name + ".tmp")
            try:
                if self.unread:
                    self._keep_aside()
                tmp.write_text(text, encoding="utf-8")
                for wait in (*tries, None):
                    try:
                        os.replace(tmp, self.path)
                        break
                    except PermissionError:
                        if wait is None:
                            raise
                    time.sleep(wait)
            except BaseException as e:
                self.failed = self.failed or isinstance(e, OSError)
                try:
                    tmp.unlink(missing_ok=True)
                except OSError:
                    pass
                raise
            self._written, self.failed = n, False
            with self.lock:
                self.late = self._made > n           # (a newer change is still on its way)

    def retry(self):
        """Write what is in memory, if the last write failed. OSError: it failed again."""
        if self.failed:
            with self.lock:
                change = self._made, {"custom": list(self.custom), "pool": dict(self.pool_state)}
            self.write(change, ())

    def builtins(self):
        out = []
        for sid, (name, desc, tags) in SCENE_INFO.items():
            out.append({"id": sid, "name": name, "description": desc, "kind": "music", "scene": sid,
                        "source": "album", "colors": [], "speed": 50, "energy": 50, "audio": False,
                        "genres": list(GENRES.get(sid, [])), "tags": list(tags), "builtin": True,
                        "calm_safe": sid not in CALM_SCENES})
        for sid, (name, desc) in AMBIENT.items():
            out.append({"id": f"live-{sid}", "mode": sid, "name": name, "description": desc, "kind": "ambient", "scene": None,
                        "source": sid, "colors": [], "builtin": True, "calm_safe": True, "genres": [], "tags": ["data"]})
        return out

    def all(self):
        with self.lock:
            fx = self.builtins() + [dict(f) for f in self.custom]
            for f in fx:
                default = f["kind"] == "music"
                f["pool"] = bool(self.pool_state.get(f["id"], default)) and f["kind"] == "music"
            return fx

    def get(self, fid):
        return next((f for f in self.all() if f["id"] == fid), None)

    def _new_id(self, base, avoid=None):
        taken = {f["id"] for f in self.custom} | set(SCENE_INFO) | {f"live-{a}" for a in AMBIENT}
        fid, i = f"my-{base}", 2
        while fid in taken or (avoid and avoid(fid)):
            fid, i = f"my-{base}-{i}", i + 1
        return fid

    def save(self, data, mcp=None, avoid=None, later=None):
        """Create or update a custom FX from the FX maker. Returns it. mcp: the name it is made for through a Claude
        (mcp_server.py, which has checked the graph), kept as `_mcp` through later edits with the rev it got. avoid: id ->
        True for ids a new effect must not get. later: a list that gets the change for write(), instead of writing it here."""
        name = str(data.get("name") or "").strip()[:40] or "My effect"
        scene = data.get("scene") if data.get("scene") in SCENE_INFO or data.get("scene") == "graph" else "glow"
        g = None
        if scene == "graph":
            import graph                                  # (late: graph imports scenes)
            g = data.get("graph")
            errors = None if mcp else graph.validate(g)
            if errors:
                raise graph.GraphError(errors)
        source = data.get("source") if data.get("source") in SOURCES else "album"
        colors = [c for c in (data.get("colors") or []) if isinstance(c, str) and HEX.match(c)][:5]
        if source == "fixed" and not colors:
            colors = ["#cafe03"]
        genres = [g.strip().casefold()[:24] for g in (data.get("genres") or []) if isinstance(g, str) and g.strip()][:12]
        with self.lock:
            fid = data.get("id")
            old = next((f for f in self.custom if f["id"] == fid), None) if fid else None
            if old is None:
                base = re.sub(r"[^a-z0-9]+", "-", name.casefold()).strip("-") or "fx"
                fid = self._new_id(base[:40] if mcp else base, avoid)
            fx = {"id": fid, "name": name, "description": str(data.get("description") or "")[:120], "kind": "music",
                  "scene": scene, "source": source, "colors": colors, "speed": _clamp(data.get("speed")),
                  "energy": _clamp(data.get("energy")), "audio": bool(data.get("audio")), "genres": genres,
                  "tags": ["yours"] + (["nodes"] if g else []), "builtin": False,
                  # a graph can do anything, so calm-safe is its author's call (a checkbox in the editor)
                  "calm_safe": bool(data.get("calm_safe")) if g else scene not in CALM_SCENES,
                  "graph": g,
                  "by": (str(data.get("by") or "").strip()[:40] or None)}
            if old is None:
                self.custom.append(fx)
                # a new effect starts outside the pool: Music sync only picks it once someone switches it on
                self.pool_state.setdefault(fid, bool(data.get("pool", False)))
            else:
                # what an imported .ledshader kept beside the effect (names of missing groups and controls,
                # unknown file fields) stays through an edit, so the next export still carries it
                fx.update({k: old[k] for k in ("_refs", "_ledshader", "_mcp") if k in old})
                self.custom[self.custom.index(old)] = fx
            if mcp:
                fx["_mcp"] = {"by": mcp, "rev": rev(fx)}
            if "pool" in data:
                self.pool_state[fid] = bool(data["pool"])
            change = self._changed()
        if later is None:
            self.write(change)
        else:
            later.append(change)
        return fx

    def add(self, entry, limit=500, avoid=None, later=None):
        """Add a complete effect (projects.clean_effect's shape: an imported .ledshader) under a new id. It is
        not put in the music pool: importing never plays anything. later: as in save(). Returns it."""
        with self.lock:
            if len(self.custom) >= limit:
                raise ValueError(f"The library is full (at most {limit} effects of your own).")
            base = re.sub(r"[^a-z0-9]+", "-", str(entry.get("name") or "").casefold()).strip("-")[:40] or "fx"
            fid = self._new_id(base, avoid)
            fx = {**entry, "id": fid, "builtin": False}
            if "_mcp" in fx:
                fx["_mcp"] = {**fx["_mcp"], "rev": rev(fx)}
            self.custom.append(fx)
            self.pool_state[fid] = False
            change = self._changed()
        if later is None:
            self.write(change)
        else:
            later.append(change)
        return fx

    def delete(self, fid):
        fx, change = self.take_out(fid)
        self.write(change)
        return fx

    def take_out(self, fid):
        """delete without the file: -> (the effect, the change for write())."""
        with self.lock:
            fx = next((f for f in self.custom if f["id"] == fid), None)
            if fx is None:
                raise KeyError(fid)                      # built-ins can leave the pool, not the library
            self.custom.remove(fx)
            self.pool_state.pop(fid, None)
            return fx, self._changed()

    def restore(self, entry):
        """Put an effect back exactly as it was before a change (assistant.py's undo). Returns the change for write()."""
        with self.lock:
            i = next(i for i, f in enumerate(self.custom) if f["id"] == entry["id"])
            self.custom[i] = entry
            return self._changed()

    def set_pool(self, fid, on):
        fx = self.get(fid)
        if fx is None:
            raise KeyError(fid)
        if fx["kind"] != "music":
            raise ValueError("ambient effects follow their data, not the music")
        with self.lock:
            self.pool_state[fid] = bool(on)
            change = self._changed()
        self.write(change)
        return fx

    def pick(self, look, calm=False):
        """The FX Music sync uses for a song: the genre's classic animation, every other pool FX made for
        that genre (the spatial ones, people's own) and every pool FX without genres that people or Claude
        made (not the built-in ones) take turns song by song (the seed); with none of those, anything in
        the pool. In calm mode only the calm FX in the pool take part (if there are any)."""
        pool = [f for f in self.all() if f["pool"]]
        if calm:
            pool = [f for f in pool if f["calm_safe"]] or pool
        if not pool:
            return None
        genre = (look.get("genre") or "").casefold()
        fits = [f for f in pool if f["genres"] and any(w in genre for w in f["genres"])]
        own = [f for f in pool if f["builtin"] and f["scene"] == look["scene"]]
        free = [f for f in pool if not f["genres"] and not f["builtin"]]   # made by people / Claude (ambient FX are never in the pool)
        cands = (own + [f for f in fits + free if f not in own]) or pool
        return cands[int(look.get("seed") or 0) % len(cands)]


class DataColours:
    """Live colours of the data modes (weather, aurora, price, daylight), for FX that borrow them."""

    REFRESH = 600

    def __init__(self, modes, log=print):
        self.modes, self.log = modes, log           # callable -> the engine's current modes dict
        self.colors, self.at = {}, {}
        self.lock = threading.Lock()

    def get(self, source):
        with self.lock:
            fresh = time.time() - self.at.get(source, 0) < self.REFRESH
            busy = self.at.get(source) == -1
            if not fresh and not busy:
                self.at[source] = -1
                threading.Thread(target=self._fetch, args=(source,), daemon=True).start()
            return list(self.colors.get(source, []))

    def _fetch(self, source):
        try:
            mode = self.modes().get(source)
            look, _drive, _status = mode.fetch()
            cols = [rgb_to_hex(c) for c in look["palette"].colors]
            with self.lock:
                self.colors[source], self.at[source] = cols, time.time()
        except Exception as e:
            self.log(f"! colours from {source}: {e!r}")
            with self.lock:
                self.at[source] = time.time() - self.REFRESH + 120     # try again in 2 minutes
