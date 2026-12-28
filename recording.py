"""Recordings (docs/recordings.md): what is sent to the lights, frame by frame, as a file that is played back byte for byte.

A frame is every DMX universe's 512 channels (universes.json's, in its order) and then every LED's three bytes, as they leave:
gamma, brightness and power budgets are in them. FPS frames a second.

- Writer and File: the .lsrec file, written a second at a time and opened up to its last whole second, however it ended.
- Live: records what the engine sends. Take: records a show on a made-up clock, through the same outputs code as the lights.
- Playback: gives the engine's render thread one frame after another. A thread of its own reads ahead."""

import collections
import json
import math
import os
import re
import secrets
import shutil
import struct
import threading
import time
import zlib

import numpy as np

import film
import graph
import outputs
import projects
import scenes
import strobe
import tracks

FORMAT, MAGIC, SUFFIX = 1, b"LSREC\r\n\x1a", ".lsrec"
FPS = 40
CHUNK = FPS                        # frames packed together
MAX_FRAMES = 3 * 3600 * FPS
MAX_BYTES = 4 << 30                # of a file
KEEP_FREE = 1 << 30                # bytes left on the disk
MAX_HEAD = 512 * 1024
MAX_BLOCKS = 4 * MAX_FRAMES // CHUNK             # in a file
MAX_RECORDINGS = 200               # in a project
MAX_NAME = 80
ID_RE = re.compile(r"r-[0-9a-f]{8}")
_BLOCK = struct.Struct("<4sII")    # what it is, its length, its checksum
_PART = struct.Struct("<IH")       # a FRAM: its first frame, how many
AHEAD = 200                        # twentieths of a second: how long a show's first picture has stood when its recording begins
STALL = 10 * FPS                   # frames: a computer that slept isn't recorded as a still picture for longer
# a byte as it is sent -> the colour that scenes.to_leds makes that byte of, at full brightness
COLOURS = (np.arange(256) / 255.0) ** (1 / scenes.GAMMA)


class RecordingError(projects.ProjectError):
    """Something about a recording that can't be done (a readable message)."""


class Refused(RecordingError):
    """It can't be played now. why: "other" | "strobe" | "calm" | "busy" | "off" (the pages say it in their own language)."""

    def __init__(self, text, why):
        super().__init__(text)
        self.why = why


def clean_name(v):
    v = " ".join(v.split()) if isinstance(v, str) else ""
    if not v:
        raise RecordingError("Give the recording a name.")
    if len(v) > MAX_NAME:
        raise RecordingError(f"A name can have {MAX_NAME} characters at most.")
    return v


def rig(strips, pixels):
    """(what the lights are, as a checksum; the universes' names): equal where a recording's bytes mean the same. strips: every
    strip's LEDs, in order; pixels: outputs.PixelPlan, or None: nothing but WLED."""
    fx = [] if pixels is None else [
        [d["off"], None if d["idx"] is None else [int(d["idx"][0, 0]), outputs.profile_id(d["d"]["fixture"]["channels"], d["d"]["fixture"]["cells"])]]
        for d in pixels.devices if d["fx"] is not None]
    text = json.dumps([[int(n) for n in strips], fx], separators=(",", ":"))
    return projects.hashlib.sha256(text.encode()).hexdigest()[:32], [] if pixels is None else [e["u"]["name"] for e in pixels.unis]


# ------------------------------------------------------------------ the file ----
def _whole(v, lo, hi):
    return isinstance(v, int) and not isinstance(v, bool) and lo <= v <= hi


def _clean_head(raw):
    try:
        h = json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError, RecursionError):
        h = None
    if not isinstance(h, dict) or not _whole(h.get("format"), 1, 1 << 30):
        raise RecordingError("That isn't a recording, or its beginning is damaged.")
    if h["format"] > FORMAT:
        raise RecordingError("The recording was made by a newer version of Lightshaders.")
    unis, strips, limit = h.get("universes"), h.get("strips"), h.get("strobe")
    ok = h.get("fps") == FPS and isinstance(unis, list) and len(unis) <= outputs.MAX_UNIVERSES and all(isinstance(u, str) for u in unis) \
        and isinstance(strips, list) and len(strips) <= projects.MAX_LEDS and all(_whole(n, 0, projects.MAX_LEDS) for n in strips) \
        and sum(strips) <= projects.MAX_LEDS and (unis or sum(strips)) and isinstance(h.get("rig"), str) and len(h["rig"]) <= 64 \
        and isinstance(h.get("calm"), bool) and (limit is None or _whole(limit, strobe.LOW, strobe.HIGH))
    if not ok:
        raise RecordingError("That isn't a recording, or its beginning is damaged.")
    sound = lambda v: v.encode("utf-8", "replace").decode()          # (half a character can't be sent to a page or saved)
    name = " ".join(sound(h["name"]).split())[:MAX_NAME] if isinstance(h.get("name"), str) else ""
    text = lambda k: sound(h[k])[:120] if isinstance(h.get(k), str) else None
    return {"format": h["format"], "name": name or "Recording", "fps": FPS, "strips": strips, "universes": [sound(u)[:80] for u in unis], "rig": h["rig"],
            "calm": h["calm"], "strobe": limit, "from": "show" if h.get("from") == "show" else "lights", **{k: text(k) for k in ("show", "project", "made", "app")}}


def _block(kind, payload):
    return _BLOCK.pack(kind, len(payload), zlib.crc32(payload)) + payload


def _head_block(head):
    return _block(b"HEAD", json.dumps(head, ensure_ascii=False, separators=(",", ":")).encode("utf-8", "replace"))


class Writer:
    """Writes a file beside its place and puts it there when it is closed."""

    def __init__(self, path, head):
        self.path, self.part = path, path.with_suffix(".part")
        self.head = _clean_head(json.dumps(head).encode())
        self.size = len(head["universes"]) * 512 + sum(head["strips"]) * 3
        self.buf, self.k, self.frames, self.bytes = np.zeros((CHUNK, self.size), np.uint8), 0, 0, 0
        self.last = None                          # the frame written last
        path.parent.mkdir(parents=True, exist_ok=True)
        room(path.parent)
        self.f = open(self.part, "wb")
        try:
            self._put(MAGIC + _head_block(self.head))
        except OSError:
            self.drop()
            raise

    def _put(self, data):
        self.f.write(data)
        self.bytes += len(data)

    def add(self, frame):
        """frame: (size,) bytes. RecordingError when it may not grow any more: what it has is kept by close()."""
        if self.frames + self.k >= MAX_FRAMES:
            raise RecordingError(f"A recording can be {MAX_FRAMES // FPS // 3600} hours at most.")
        self.buf[self.k] = frame
        self.last, self.k = self.buf[self.k].copy(), self.k + 1
        if self.k == CHUNK:
            self._pack()
            if self.bytes > MAX_BYTES:
                raise RecordingError(f"A recording can be {MAX_BYTES >> 30} GB at most.")
            room(self.path.parent)

    def _pack(self):
        if self.k:
            d = self.buf[:self.k].copy()
            d[1:] ^= self.buf[:self.k - 1]        # (what changed since the frame before: mostly zeros)
            self._put(_block(b"FRAM", _PART.pack(self.frames, self.k) + zlib.compress(d.tobytes(), 1)))
            self.f.flush()
            self.frames, self.k = self.frames + self.k, 0
            if self.frames % (5 * CHUNK) == 0:    # (should the power go: a few seconds are lost, not more)
                os.fsync(self.f.fileno())

    def note(self, **what):
        """Calm or the strobe limit changed on the way: what holds for all of it."""
        self.head.update(what)
        self._put(_block(b"NOTE", json.dumps(what).encode()))

    def close(self):
        """The finished file's path."""
        try:
            self._pack()
            self._put(_block(b"END ", b""))
            self.f.flush()
            os.fsync(self.f.fileno())
        finally:
            self.f.close()
        os.replace(self.part, self.path)
        return self.path

    def drop(self):
        self.f.close()
        self.part.unlink(missing_ok=True)


def room(folder, more=0):
    """RecordingError if the disk would have less than KEEP_FREE left."""
    if shutil.disk_usage(folder).free - more < KEEP_FREE:
        raise RecordingError("The disk is nearly full.")


class File:
    """A recording that was opened: head, frames, whole (it ends as it should), and its chunks. close() it."""

    def __init__(self, path):
        self.f = open(path, "rb")
        try:
            self._scan()
        except BaseException:
            self.f.close()
            raise

    def _next(self, end):
        """(what, where its payload begins, length, checksum), or None: there is no whole block here."""
        raw = self.f.read(_BLOCK.size)
        if len(raw) < _BLOCK.size:
            return None
        kind, n, crc = _BLOCK.unpack(raw)
        at = self.f.tell()
        return None if at + n > end else (kind, at, n, crc)

    def _scan(self):
        end = os.fstat(self.f.fileno()).st_size
        first = self._next(end) if self.f.read(len(MAGIC)) == MAGIC else None
        if first is None or first[0] != b"HEAD" or first[2] > MAX_HEAD:
            raise RecordingError("That isn't a recording, or its beginning is damaged.")
        raw = self.f.read(first[2])
        if zlib.crc32(raw) != first[3]:
            raise RecordingError("That isn't a recording, or its beginning is damaged.")
        self.head, self.after = _clean_head(raw), self.f.tell()
        self.unis, self.leds = len(self.head["universes"]), sum(self.head["strips"])
        self.size = self.unis * 512 + self.leds * 3
        self.chunks, self.starts, self.frames, self.whole = [], [], 0, False
        most, blocks = CHUNK * self.size * 5 // 4 + 4096, 0          # (pure noise takes up to an eighth more packed than it is)
        while (b := self._next(end)) is not None:
            kind, at, n, crc = b
            blocks += 1
            if blocks > MAX_BLOCKS:
                raise RecordingError("That isn't a recording: it holds far more pieces than one can have.")
            if kind == b"END ":
                self.whole = True
                break
            if kind == b"NOTE" and n <= 1024:
                self._note(self.f.read(n), crc)
            elif kind == b"FRAM":
                raw = self.f.read(_PART.size) if _PART.size < n <= most else b""
                first, count = _PART.unpack(raw) if len(raw) == _PART.size else (-1, 0)
                if first != self.frames or not 1 <= count <= CHUNK or first + count > MAX_FRAMES or self.chunks and self.chunks[-1][3] != CHUNK:
                    break                         # (what follows can't be told apart: it ends here)
                self.chunks.append((at, n, crc, count))
                self.starts.append(first)
                self.frames += count
            self.f.seek(at + n)
        if not self.frames:
            raise RecordingError("The recording is empty.")

    def _note(self, raw, crc):
        try:
            d = json.loads(raw) if zlib.crc32(raw) == crc else None
        except ValueError:
            d = None
        if not isinstance(d, dict):               # (what it said isn't known: the least that can be true)
            d = {"calm": False, "strobe": None}
        if "calm" in d:
            self.head["calm"] = self.head["calm"] and d["calm"] is True
        if "strobe" in d:
            self.head["strobe"] = d["strobe"] if _whole(d["strobe"], strobe.LOW, strobe.HIGH) else None

    def chunk(self, k):
        """Chunk k's frames, (count, size) bytes. RecordingError if it is damaged."""
        at, n, crc, count = self.chunks[k]
        self.f.seek(at)
        raw = self.f.read(n)
        if len(raw) == n and zlib.crc32(raw) == crc:
            want, z = count * self.size, zlib.decompressobj()
            try:
                data = z.decompress(raw[_PART.size:], want + 1)       # (never more than it may be)
            except zlib.error:
                data = b""
            if len(data) == want and z.eof:
                return np.bitwise_xor.accumulate(np.frombuffer(data, np.uint8).reshape(count, self.size), axis=0)
        raise RecordingError(f"The recording is damaged at {self.starts[k] // FPS // 60}:{self.starts[k] // FPS % 60:02d}.")

    def close(self):
        self.f.close()

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()


def unruly(head, limit, calm):
    """Which rule of the project the recording wasn't made with: "strobe", "calm" or None. limit: the setting strobe_limit; calm: is Calm on?"""
    if limit["on"] and (head["strobe"] is None or head["strobe"] > limit["per_second"]):
        return "strobe"
    return "calm" if calm and not head["calm"] else None


def exported(path, name):
    """The file as bytes, piece by piece, with that name in it."""
    with File(path) as r:
        yield MAGIC + _head_block({**r.head, "name": name})
        r.f.seek(r.after)
        while data := r.f.read(1 << 20):
            yield data


def fseq_size(r):
    return 32 + r.frames * r.size


def fseq(path):
    """The recording as an FSEQ 2.0 file, not packed (xLights, Falcon Player): the universes, 512 channels each, then the LEDs."""
    with File(path) as r:
        yield struct.pack("<4sHBBHIIBBBBBBQ", b"PSEQ", 32, 0, 2, 32, r.size, r.frames, 1000 // FPS, 0, 0, 0, 0, 0, time.time_ns() // 1000)
        last = bytes(r.size)
        for k, (*_, count) in enumerate(r.chunks):
            try:
                got = r.chunk(k).tobytes()
                last = got[-r.size:]
            except RecordingError:                # (damaged: it stands still, as when it is played)
                got = last * count
            yield got


# ------------------------------------------------------------------ a project's recordings ----
class Shelf:
    """The recordings in one folder. Names and Loop are in recordings.json beside them: a file is never rewritten."""

    LOCK = threading.RLock()                      # the folder's names, for a moment: never held while a recording is read (the engine waits for it)
    SCAN = threading.RLock()                      # one reads the files that aren't known yet, the others wait for what it finds. Taken before LOCK
    BUSY = set()                                  # the .part and .tmp files being written
    _known = {}                                   # path -> (time and size, what the list shows of it)

    def __init__(self, folder):
        self.dir = folder

    def path(self, rid):
        if not isinstance(rid, str) or not ID_RE.fullmatch(rid):
            raise projects.NotFound("There is no such recording.")
        p = self.dir / (rid + SUFFIX)
        if not p.is_file():
            raise projects.NotFound("There is no such recording.")
        return p

    def full(self):
        if len(list(self.dir.glob("*" + SUFFIX))) >= MAX_RECORDINGS:
            raise RecordingError(f"A project can have {MAX_RECORDINGS} recordings at most. Delete one first.")

    def new(self):
        with self.LOCK:
            self.full()
            while (p := self.dir / f"r-{secrets.token_hex(4)}{SUFFIX}").exists() or p.with_suffix(".part").exists():
                pass
            return p

    def _names(self):
        d = projects._read(self.dir / "recordings.json", {})
        return {k: v for k, v in d.items() if isinstance(v, dict)} if isinstance(d, dict) else {}

    def _rescue(self):
        """What was being written when the computer stopped: up to its last whole second it is as good as any."""
        for p in [*self.dir.glob("*.part"), *self.dir.glob("in-*.tmp")]:          # (.tmp: half a file that was sent here)
            if p in self.BUSY:
                continue
            try:
                if p.suffix == ".part":
                    try:
                        with File(p):
                            pass
                        os.replace(p, p.with_suffix(SUFFIX))
                        continue
                    except RecordingError:
                        pass
                p.unlink(missing_ok=True)
            except OSError:                       # (held open by another program: next time)
                pass

    def _entry(self, p):
        st = p.stat()
        key, got = (st.st_mtime_ns, st.st_size), self._known.get(p)
        if got is None or got[0] != key:
            try:
                with File(p) as r:
                    h = r.head
                    e = {"name": h["name"], "frames": r.frames, "seconds": round(r.frames / FPS, 3), "whole": r.whole, "leds": r.leds, "universes": r.unis,
                         "rig": h["rig"], "calm": h["calm"], "strobe": h["strobe"], "from": h["from"], "show": h["show"], "made": h["made"], "error": None}
            except RecordingError as err:
                e = {"name": p.stem, "frames": 0, "seconds": 0.0, "error": str(err)}
            got = self._known[p] = key, {**e, "bytes": st.st_size, "at": st.st_mtime}
        return got[1]

    def entry(self, rid, names=None):
        with self.SCAN:
            e = dict(self._entry(self.path(rid)))
        own = (self._names() if names is None else names).get(rid) or {}
        if isinstance(own.get("name"), str) and own["name"].strip():
            e["name"] = own["name"][:MAX_NAME]
        return {"id": rid, **e, "loop": own.get("loop") is not False}

    def all(self):
        """Newest first."""
        with self.SCAN:
            if not self.dir.is_dir():
                return []
            self._rescue()
            out, names = [], self._names()
            for p in self.dir.glob("*" + SUFFIX):
                try:
                    out.append(self.entry(p.stem, names))
                except (OSError, projects.ProjectError):          # (deleted this moment, or not named as ours are)
                    pass
            return sorted(out, key=lambda e: (-e["at"], e["id"]))

    def change(self, rid, name=None, loop=None):
        with self.LOCK:
            self.path(rid)
            d = self._names()
            own = d.setdefault(rid, {})
            if name is not None:
                own["name"] = clean_name(name)
            if loop is not None:
                own["loop"] = bool(loop)
            projects._write(self.dir / "recordings.json", {k: v for k, v in d.items() if (self.dir / (k + SUFFIX)).exists()})
        return self.entry(rid)

    def delete(self, rid, wait=3.0):
        """wait: s for one that was stopped a moment ago, and is let go of when it has faded out."""
        p, end = self.path(rid), time.monotonic() + wait
        while True:
            try:
                p.unlink()
                break
            except FileNotFoundError:
                raise projects.NotFound("There is no such recording.") from None
            except PermissionError:
                if time.monotonic() > end:
                    raise Refused("The recording is in use. Stop it first, then try again.", "busy") from None
            time.sleep(0.1)
        with self.LOCK:
            self._known.pop(p, None)
            d = self._names()
            if d.pop(rid, None) is not None:
                projects._write(self.dir / "recordings.json", d)

    def take_in(self, tmp, name=None):
        """A file that was sent here, read from one end to the other first. Returns its entry."""
        with File(tmp) as r:
            for k in range(len(r.chunks)):
                r.chunk(k)
                time.sleep(0)
            name = clean_name(name) if name else r.head["name"]
        with self.LOCK:
            p = self.new()
            self.dir.mkdir(parents=True, exist_ok=True)
            os.replace(tmp, p)
        try:
            return self.change(p.stem, name=name)
        except BaseException:                     # (its name can't be saved: nothing is kept)
            p.unlink(missing_ok=True)
            raise


def _writer(path, head):
    """A Writer whose file the shelf leaves alone, from before it is there."""
    part = path.with_suffix(".part")
    Shelf.BUSY.add(part)
    try:
        return Writer(path, head)
    except BaseException:
        Shelf.BUSY.discard(part)
        raise


# ------------------------------------------------------------------ recording what is sent ----
class Live:
    """Records the project on the lights. The render thread gives each frame its number (tag) and its LEDs (picture), the outputs
    thread what the universes became in that frame (rows); a thread of its own puts them together and writes them."""

    def __init__(self, path, head, log=print):
        self.writer = _writer(path, head)
        self.unis, self.rig = len(head["universes"]), head["rig"]
        self.n, self.waiting, self.dmx = 0, collections.deque(), {}
        self.dark = np.zeros((self.unis, 512), np.uint8)
        self.t0 = self.error = self.path = None
        self.lock, self.wake, self.ending, self.log = threading.Lock(), threading.Event(), False, log
        self.changed = None                       # {"calm", "strobe"}: what holds for all of it from now on (the engine sets it)
        self.started = time.time()
        self.thread = threading.Thread(target=self._run, daemon=True, name="recording")
        self.thread.start()

    @property
    def seconds(self):
        return (self.writer.frames + self.writer.k) / FPS

    def tag(self):
        self.n += 1
        return self.n

    def picture(self, n, px, now):
        """px: (LEDs, 3) bytes as sent, not changed afterwards."""
        if self.ending or self.error:
            return
        with self.lock:
            if len(self.waiting) > 5 * FPS:       # (the disk can't keep up: the picture stands meanwhile)
                self.waiting.popleft()
            self.waiting.append((n, now, px))
        self.wake.set()

    def rows(self, n, filled):
        with self.lock:
            self.dmx[n] = filled[:self.unis]
        self.wake.set()

    def _ready(self):
        """The next frame whose universes are known, or None."""
        with self.lock:
            if not self.waiting:
                return None
            n, at, px = self.waiting[0]
            if self.unis:
                if n not in self.dmx and not any(m > n for m in self.dmx) and time.monotonic() - at < 0.3 and not self.ending:
                    return None                   # (a frame that the outputs thread left out keeps the one before)
                for m in sorted(m for m in self.dmx if m <= n):
                    self.dark = self.dmx.pop(m)
            self.waiting.popleft()
            return at, np.concatenate([self.dark.reshape(-1), px.reshape(-1)])

    def _run(self):
        try:
            while True:
                self.wake.wait(0.1)
                self.wake.clear()
                if self.changed is not None:
                    what, self.changed = self.changed, None
                    self.writer.note(**what)
                while (got := self._ready()) is not None:
                    self._write(*got)
                if self.ending:
                    break
        except (RecordingError, OSError) as e:
            self.error = str(e) if isinstance(e, RecordingError) else "The recording couldn't be written to the disk."
            self.log(f"! recording: {e!r}")
        try:
            if self.changed is not None:          # (in its last moment)
                self.writer.note(**self.changed)
            self.path = self.writer.close() if self.writer.frames + self.writer.k else self.writer.drop()
        except OSError as e:
            self.error = self.error or "The recording couldn't be written to the disk."
            self.log(f"! recording: {e!r}")
        finally:
            Shelf.BUSY.discard(self.writer.part)

    def _write(self, at, frame):
        w = self.writer
        have = w.frames + w.k
        if self.t0 is None:
            self.t0 = at
        due = round((at - self.t0) * FPS) + 1     # how many there should be with this one
        if due - have > STALL:
            self.t0 += (due - have - 1) / FPS
            due = have + 1
        for _ in range(due - have - 1):           # (a late frame: the one before stood so long)
            w.add(w.last)
        if due >= have or not np.array_equal(frame, w.last):
            w.add(frame)

    def stop(self):
        """Ends it and waits for the file. Its path, or None."""
        self.ending = True
        self.wake.set()
        self.thread.join(30)
        return self.path


class Take(film.Film):
    """A show as the lights would get it, on a made-up clock: film.Film's frames through the project's own outputs.
    plan: outputs.Plan or None (only WLED). guard: limits.Guard or None."""

    def __init__(self, rid, pid, positions, groups, show, eff, hold, calm, limit, rig_=None, plan=None, guard=None, fixtures=None):
        super().__init__(rid, pid, positions, groups, show, eff, FPS, hold, calm, limit, rig_)
        # every LED, not the few that a preview draws of a long strip
        self.pos, self.groups, self.fixtures = [np.asarray(p, float) for p in positions], groups, fixtures
        self.sizes = [len(p) for p in self.pos]
        self.room = film.timeline.Room(self.sizes, groups, key=("recording", rid))
        self.plan, self.moves, self.aims = plan, None, None
        if plan is not None:
            p = plan.pixels
            p.wheel_gap = outputs.WHEEL_GAP_CALM if self.calm else outputs.WHEEL_GAP
            p.apart, p.limit = 1.0 / limit["per_second"] if limit["on"] else 0.0, guard

    def _heads(self):
        self.aims = self.aimer.end()
        if self.moves is None and self.aims is not None:
            import programmer
            rows, ways, then = [], {}, self.t - (AHEAD + 1) / 20 if self.n <= 1 else self.t       # (bytes(): it begins before)
            for m in self.aimer.heads[0]:
                h = self.rig.head(m)
                at = tuple(programmer.Target._deg(h, a, h["base"]) or 0.0 for a in programmer.MOVES)
                rows.append({"mac": m, "head": h, "aim": None, "i": 0, "n": 1, "from": at, "at": at, "home": at, "fade": 1e-3})
                ways.update({(m, a): (float(h["base"][a]), float(h["base"][a]), True, True, then, 1e-3) for a in programmer.MOVES if a in h["base"]})
            self.moves = programmer.Moves(ways, tracks.Crew(rows, self.rig.floor, effect=lambda: self.aims, calm=lambda: self.player.calm, now=then))
        return None

    def bytes(self):
        """The next frame's bytes, or None after the last."""
        first, got = self.n == 0, self._draw()
        if got is None:
            return None
        frames = got[0]
        px = scenes.to_leds(np.concatenate(frames)) if frames else np.zeros((0, 3), np.uint8)
        plan = self.plan
        if plan is None:
            return px.reshape(-1)
        scale = None
        if plan.budgets:
            px, scale = outputs.Outputs._limit(outputs.Outputs, plan, px, None, 1 / FPS)
        p = plan.pixels
        hi = outputs.Outputs._hi(plan, frames, 1.0, scale, px) if p.fine else None
        p.moves = self.moves
        if first and p.batches:                   # (as if the first picture had stood for a while: wheels are in place, heads have come)
            for k in range(AHEAD, 0, -1):
                p.fill(px, False, hi, now=self.t - k / 20)
        p.fill(px, False, hi, now=self.t)
        return np.concatenate([p.buf[:len(p.unis)].reshape(-1), px.reshape(-1)])


class Job:
    """One recording of a show being made, in a thread that leaves the processor to the lights."""

    def __init__(self, take, path, head, done=lambda job: None, log=print):
        self.take, self.path, self.pid, self.name = take, path, take.pid, head["name"]
        self.frames, self.made, self.error, self.state, self.log, self.on_done = take.frames, 0, None, "working", log, done
        self.writer = _writer(path, head)
        self.stopping = False
        self.thread = threading.Thread(target=self._run, daemon=True, name="recording a show")
        self.thread.start()

    def _run(self):
        try:
            while not self.stopping:
                with film.timeline._PREVIEW_LOCK:
                    film.timeline._wait_for_gap(time.monotonic() + 0.05)
                    t0 = time.perf_counter()
                    frame = self.take.bytes()
                    cost = time.perf_counter() - t0
                if frame is None:
                    break
                self.writer.add(frame)
                self.made += 1
                if self.take.player.renderer.error:
                    raise RecordingError(f"An effect in the show stopped: {self.take.player.renderer.error}")
                if time.monotonic() - film.timeline.LIVE_FRAME["end"] < 1:
                    time.sleep(min(cost * (1 / film.SHARE - 1), 0.25))
            if self.stopping:
                self.state = "stopped"
                self.writer.drop()
            else:
                self.writer.close()
                self.state = "done"
        except Exception as e:                    # (an effect, the disk: nothing half made is kept)
            self.error = str(e) if isinstance(e, projects.ProjectError) else "The recording couldn't be written to the disk." if isinstance(e, OSError) \
                else "Something in the show can't be recorded (see the log)."
            self.log(f"! recording a show: {e!r}")
            self.state = "failed"
            try:
                self.writer.drop()
            except OSError:
                pass
        finally:
            Shelf.BUSY.discard(self.writer.part)
            self.on_done(self)

    def stop(self):
        self.stopping = True
        self.thread.join(10)

    def view(self):
        return {"project": self.pid, "name": self.name, "frames": self.frames, "made": self.made, "state": self.state, "error": self.error, "id": self.path.stem}


# ------------------------------------------------------------------ playing ----
class Playback:
    """A recording being played. next() is the render thread's; the file is read in a thread of its own, a chunk ahead."""

    def __init__(self, path, loop=True, log=print):
        self.file, self.loop, self.log = File(path), bool(loop), log
        self.head, self.unis, self.leds = self.file.head, self.file.unis, self.file.leds
        self.frames, self.n = self.file.frames, len(self.file.chunks)
        self.have, self.want, self.fault = {}, 0, None                # have: {chunk: its frames, None: damaged}
        self.t0, self.at, self.ended, self.closed = None, 0, False, False      # at: frames since the start, over all rounds
        self.now = None                           # (chunk, frame in it) shown
        self.lock, self.wake = threading.Lock(), threading.Event()
        self.bad = None                           # the chunk that fault is about
        try:
            self.have[0] = self.file.chunk(0)     # (an OSError stays one: the disk may be there in a moment)
        except BaseException:
            self.file.close()
            raise
        self.shown = self.have[0][0]
        self.thread = threading.Thread(target=self._run, daemon=True, name="recording playback")
        self.thread.start()

    @property
    def seconds(self):
        return self.frames / FPS

    def _load(self, k):
        try:
            got = self.file.chunk(k)
            if self.bad == k:                     # (it could be read this time round)
                self.bad = self.fault = None
            return got
        except (RecordingError, OSError, ValueError) as e:
            if self.fault is None:
                self.log(f"! recording: {e!r}")
            self.bad, self.fault = k, str(e) if isinstance(e, RecordingError) else "The recording's file couldn't be read."
            return None

    def _run(self):
        while not self.closed:
            k = self.want
            need = {k % self.n, (k + 1) % self.n}
            for j in (k % self.n, (k + 1) % self.n):
                if (j not in self.have or self.have[j] is None and j != k % self.n) and not self.closed:       # (one that couldn't be read: again, before its turn)
                    got = self._load(j)
                    self.have[j] = got
            for j in [j for j in list(self.have) if j not in need]:
                self.have.pop(j, None)
            if self.want == k:
                self.wake.wait(1.0)
                self.wake.clear()
        self.file.close()

    def set_loop(self, on):
        """Goes on from where it is, as its first round."""
        with self.lock:                           # (not in the middle of next())
            if on != self.loop:
                rounds = self.at // self.frames
                self.loop, self.at, self.ended = on, self.at - rounds * self.frames, False
                if self.t0 is not None:
                    self.t0 += rounds * self.frames / FPS

    def begin(self, at):
        """Its first frame stands until `at` (time.monotonic()), then it plays."""
        self.t0, self.at, self.ended = at, 0, False

    def _where(self, g):
        """Frame g (counted over all rounds) -> (chunk, frame in it)."""
        g = g % self.frames if self.loop else min(g, self.frames - 1)
        return divmod(g, CHUNK)                   # (every chunk but the last is full: File._scan)

    def _peek(self, g):
        k, i = self._where(g)
        c = self.have.get(k, False)
        return c if c is None or c is False else c[min(i, len(c) - 1)]

    def next(self, now):
        """The frame to send now, (size,) bytes: the one after the last, or that one again."""
        with self.lock:
            return self._step(now)

    def _step(self, now):
        if self.t0 is None or now < self.t0 or self.closed:
            return self.shown
        due = (now - self.t0) * FPS               # (as a number of frames, with its part)
        g = self.at + 1
        if due < g - 0.5:                         # (asked too soon)
            return self.shown
        if due - g > 2 * FPS:                     # (the computer stood still: on from where it should be)
            g = int(due)
        else:
            while due - g >= 1 and (f := self._peek(g)) is not None and f is not False and np.array_equal(f, self.shown):
                g += 1                            # behind: frames that repeat the one before are left out first
            if due - g >= 3:
                g += 1
        if not self.loop and g >= self.frames:
            self.ended = True
            g = self.frames - 1
        f = self._peek(g)
        k = self._where(g)[0]
        if k != self.want:
            self.want = k
            self.wake.set()
        if f is False:                            # (not read yet: the picture stands)
            return self.shown
        self.at = g
        if f is not None:                         # (None: damaged. It stands for that second)
            self.shown = f
        return self.shown

    def due(self):
        """When the frame after this one should be sent (time.monotonic()), or None: whenever."""
        return None if self.t0 is None or self.closed or self.ended else self.t0 + (self.at + 1) / FPS

    def live(self):
        at = self.at % self.frames if self.loop else min(self.at, self.frames - 1)
        return {"t": round(at / FPS, 2), "seconds": round(self.seconds, 3), "loop": self.loop, "round": self.at // self.frames + 1 if self.loop else 1,
                "ended": self.ended, "fault": self.fault}

    def close(self):
        self.closed = True
        self.wake.set()


def colours(px):
    """Bytes as sent -> the colours that scenes.to_leds makes them of at full brightness."""
    return COLOURS[px]
