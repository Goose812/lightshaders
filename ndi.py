"""Live NDI video for the NDI node (graph.py).

NDI is received in a process of its own (python ndi.py receive), below normal priority, through the NDI runtime
installed on this PC (NDI Tools or the SDK), loaded with ctypes. It asks for NDI's low-bandwidth stream (640
pixels wide), shrinks every frame to at most 128 pixels and passes it on, so neither the network nor the render
loop carries full video. It runs only while an effect or preview uses an NDI source or someone is choosing one.

Between the processes: JSON lines in ({"watch": [names]}); JSON lines out ({"sources": [names], "up": [names]} and
{"frame": name, "w", "h"} followed by w*h*3 bytes of RGB)."""
import ctypes as C
import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

import numpy as np

SIDE = 128
MAX_WATCH = 4
WANT_FOR = 10.0           # s a source stays connected after the last frame that asked for it
LIST_FOR = 60.0           # s the process stays up after someone looked at the list of sources
HOLD = 3.0                # s the last picture stays when the source goes away
SILENT = 10.0             # s without a word from the receiving process (it reports twice a second): start a new one
MAX_NAME = 120


def name_ok(v):
    return isinstance(v, str) and len(v) <= MAX_NAME and v.isprintable()


def runtime():
    """The NDI library's path, or None."""
    if sys.platform != "win32":
        return None
    for k in ("NDI_RUNTIME_DIR_V6", "NDI_RUNTIME_DIR_V5"):
        p = Path(os.environ.get(k) or "-") / "Processing.NDI.Lib.x64.dll"
        if p.is_file():
            return p
    p = Path(os.environ.get("ProgramFiles") or "C:/Program Files") / "NDI/NDI 6 Runtime/v6/Processing.NDI.Lib.x64.dll"
    return p if p.is_file() else None


# ------------------------------------------------------------------ the receiving process ----
class Source(C.Structure):
    _fields_ = [("name", C.c_char_p), ("url", C.c_char_p)]


class FindCreate(C.Structure):
    _fields_ = [("local", C.c_bool), ("groups", C.c_char_p), ("ips", C.c_char_p)]


class RecvCreate(C.Structure):
    _fields_ = [("source", Source), ("color", C.c_int), ("bandwidth", C.c_int), ("fields", C.c_bool), ("name", C.c_char_p)]


class VideoFrame(C.Structure):
    _fields_ = [("w", C.c_int), ("h", C.c_int), ("fourcc", C.c_uint32), ("rate_n", C.c_int), ("rate_d", C.c_int),
                ("aspect", C.c_float), ("format", C.c_int), ("timecode", C.c_int64), ("data", C.c_void_p),
                ("stride", C.c_int), ("metadata", C.c_char_p), ("timestamp", C.c_int64)]


class SendCreate(C.Structure):                           # (the tests send a picture with it)
    _fields_ = [("name", C.c_char_p), ("groups", C.c_char_p), ("clock_video", C.c_bool), ("clock_audio", C.c_bool)]


RGBA = int.from_bytes(b"RGBA", "little")
RGBX = int.from_bytes(b"RGBX", "little")


def load(path=None):
    lib = C.CDLL(str(path or runtime()))
    for name, res, args in (
            ("initialize", C.c_bool, []),
            ("find_create_v2", C.c_void_p, [C.POINTER(FindCreate)]),
            ("find_get_current_sources", C.POINTER(Source), [C.c_void_p, C.POINTER(C.c_uint32)]),
            ("recv_create_v3", C.c_void_p, [C.POINTER(RecvCreate)]), ("recv_destroy", None, [C.c_void_p]),
            ("recv_get_no_connections", C.c_int, [C.c_void_p]),
            ("recv_capture_v2", C.c_int, [C.c_void_p, C.POINTER(VideoFrame), C.c_void_p, C.c_void_p, C.c_uint32]),
            ("recv_free_video_v2", None, [C.c_void_p, C.POINTER(VideoFrame)]),
            ("send_create", C.c_void_p, [C.POINTER(SendCreate)]), ("send_destroy", None, [C.c_void_p]),
            ("send_send_video_v2", None, [C.c_void_p, C.POINTER(VideoFrame)])):
        f = getattr(lib, "NDIlib_" + name)
        f.restype, f.argtypes = res, args
    if not lib.NDIlib_initialize():
        raise OSError("NDI can't run on this PC")
    return lib


def shrink(a, aspect=0.0, alpha=False):
    """(h, w, 4) RGBA -> small RGB; see-through parts become dark."""
    import cv2
    h, w = a.shape[:2]
    aspect = aspect if 0.05 < aspect < 20 else w / h
    k = min(SIDE, w, h * aspect) if aspect >= 1 else min(SIDE, h, w / aspect)
    size = (max(1, round(k)), max(1, round(k / aspect))) if aspect >= 1 else (max(1, round(k * aspect)), max(1, round(k)))
    s = cv2.resize(a, size, interpolation=cv2.INTER_AREA).reshape(size[1], size[0], 4)
    if alpha:
        return (s[..., :3].astype(np.uint16) * s[..., 3:] // 255).astype(np.uint8)
    return np.ascontiguousarray(s[..., :3])


def _receive():
    lib = load()
    find = lib.NDIlib_find_create_v2(C.byref(FindCreate(True, None, None)))
    out, lock, watch, up, stop = sys.stdout.buffer, threading.Lock(), {}, {}, threading.Event()

    def send(head, body=b""):
        try:
            with lock:
                out.write(json.dumps(head).encode() + b"\n" + body)
                out.flush()
        except (OSError, ValueError):
            os._exit(0)                                  # Lightshaders is gone

    def one(name, quit_):
        while not quit_.is_set():
            try:
                connect(name, quit_)
            except Exception:
                pass
            quit_.wait(2.0)

    def connect(name, quit_):
        r = lib.NDIlib_recv_create_v3(C.byref(RecvCreate(Source(name.encode(), None), 2, 0, False, b"Room Lights")))
        f, last = VideoFrame(), 0.0
        try:
            while r and not quit_.is_set():
                kind = lib.NDIlib_recv_capture_v2(r, C.byref(f), None, None, 200)
                up[name] = lib.NDIlib_recv_get_no_connections(r) > 0
                if kind != 1:
                    continue
                try:
                    now = time.monotonic()
                    if now - last >= 0.02 and f.data and f.w > 0 and f.h > 0 and f.fourcc in (RGBA, RGBX):
                        last = now
                        a = np.ctypeslib.as_array(C.cast(f.data, C.POINTER(C.c_uint8)), (f.h, f.stride))
                        s = shrink(a[:, :f.w * 4].reshape(f.h, f.w, 4), f.aspect, f.fourcc == RGBA)
                        send({"frame": name, "w": s.shape[1], "h": s.shape[0]}, s.tobytes())
                finally:
                    lib.NDIlib_recv_free_video_v2(r, C.byref(f))
        finally:
            up.pop(name, None)
            if r:
                lib.NDIlib_recv_destroy(r)

    def report():
        while not stop.wait(0.5):
            n = C.c_uint32(0)
            p = lib.NDIlib_find_get_current_sources(find, C.byref(n))
            names = sorted({p[i].name.decode("utf-8", "replace") for i in range(n.value)})
            send({"sources": names, "up": [k for k, v in list(up.items()) if v]})

    threading.Thread(target=report, daemon=True).start()
    for line in sys.stdin.buffer:
        want = json.loads(line).get("watch") or []
        for k in [k for k in watch if k not in want]:
            watch.pop(k).set()
        for k in want:
            if k not in watch:
                watch[k] = threading.Event()
                threading.Thread(target=one, args=(k, watch[k]), daemon=True).start()
    os._exit(0)                                          # stdin closed: Lightshaders stopped


# ------------------------------------------------------------------ in the server ----
class Live:
    """The newest picture of a source, with what graph.py needs of a media.Clip."""

    def __init__(self, img):
        self.img, self.h, self.w = img, img.shape[0], img.shape[1]
        self.soft = {}                                   # blur -> the blurred picture (media.soften)


class Receiver:
    def __init__(self, log=print, command=None):
        self.log = log
        self.command = command or ([sys.executable, "-s", str(Path(__file__).resolve()), "receive"] if runtime() else None)
        self.lock, self.wake = threading.Lock(), threading.Event()
        self.thread = self.proc = None
        self.want, self.pics, self.up = {}, {}, {}       # name -> last asked for, newest Live, last seen connected
        self.names, self.asked, self.closed, self.heard = [], -1e9, False, 0.0

    @property
    def available(self):
        return self.command is not None

    def _ensure(self):
        if self.thread is None and self.command and not self.closed:
            with self.lock:
                if self.thread is None:
                    self.thread = threading.Thread(target=self._manage, daemon=True, name="ndi")
                    self.thread.start()

    def picture(self, name):
        """The source's newest picture, or None (not connected yet, or gone). Called by the render loop: only
        looks things up; the connection is made in the background."""
        now = time.monotonic()
        if name not in self.want:
            if len(self.want) >= MAX_WATCH * 4:
                return None
            self.wake.set()
        self.want[name] = now
        self._ensure()
        p = self.pics.get(name)
        return p if p is not None and now - self.up.get(name, -1e9) < HOLD else None

    def sources(self, wait=0.0):
        """Names of the NDI sources on the network; the first time it takes a second or two to find them."""
        self.asked = time.monotonic()
        self._ensure()
        self.wake.set()
        end = self.asked + wait
        while not self.names and time.monotonic() < end and self.command:
            time.sleep(0.05)
        return list(self.names)

    def connected(self, name):
        return time.monotonic() - self.up.get(name, -1e9) < HOLD

    def _manage(self):
        sent, retry, said = None, 0.0, False
        while not self.closed:
            self.wake.wait(0.5)
            self.wake.clear()
            now = time.monotonic()
            for k, t in list(self.want.items()):
                if now - t > WANT_FOR:
                    self.want.pop(k, None)
                    self.pics.pop(k, None)
                    self.up.pop(k, None)
                elif now - self.up.get(k, now) > HOLD:
                    self.pics.pop(k, None)               # gone: its old picture must not come back with it
            names = list(self.want)[:MAX_WATCH]
            alive = self.proc is not None and self.proc.poll() is None
            if alive and now - self.heard > SILENT:
                self.proc.kill()
                alive = False
            if not names and now - self.asked > LIST_FOR:
                if alive:
                    self._stop()
                sent = None
                continue
            try:
                if not alive:
                    self.names = []
                    if now < retry:
                        continue
                    retry, sent = now + 5.0, None
                    self._start()
                if names != sent:
                    self.proc.stdin.write(json.dumps({"watch": names}).encode() + b"\n")
                    self.proc.stdin.flush()
                    sent = names
            except (OSError, ValueError) as e:
                if not said:
                    said = True
                    self.log(f"NDI: the receiver couldn't run ({e})")
        self._stop()

    def _start(self):
        flags = (subprocess.BELOW_NORMAL_PRIORITY_CLASS | subprocess.CREATE_NO_WINDOW) if sys.platform == "win32" else 0
        self.heard = time.monotonic()
        self.proc = subprocess.Popen(self.command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=subprocess.DEVNULL, creationflags=flags)
        threading.Thread(target=self._read, args=(self.proc,), daemon=True, name="ndi-read").start()

    def _stop(self):
        p, self.proc, self.names = self.proc, None, []
        if p is not None:
            try:
                p.stdin.close()
                p.wait(1.0)
            except (OSError, subprocess.TimeoutExpired):
                p.kill()

    def _read(self, p):
        try:
            for line in p.stdout:
                m = json.loads(line)
                now = time.monotonic()
                if p is self.proc:
                    self.heard = now
                if "frame" in m:
                    n = m["w"] * m["h"] * 3
                    b = p.stdout.read(n)
                    if len(b) != n:
                        break
                    if m["frame"] in self.want:
                        self.pics[m["frame"]] = Live(np.frombuffer(b, np.uint8).reshape(m["h"], m["w"], 3).astype(np.float32) / 255)
                        self.up[m["frame"]] = now
                elif p is self.proc:
                    self.names = [x for x in m.get("sources") or [] if name_ok(x)]
                    for k in m.get("up") or []:
                        if k in self.want:
                            self.up[k] = now             # connected: a still picture needn't be sent again
        except (OSError, ValueError, KeyError, TypeError):
            p.kill()

    def close(self):
        self.closed = True
        self.wake.set()
        self._stop()


if __name__ == "__main__" and sys.argv[1:] == ["receive"]:
    _receive()
