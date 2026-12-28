"""Kinect people sender for Lightshaders: run it on the PC the Azure Kinect is plugged into.

    python kinect_sender.py                 (sends to the Lightshaders server it was downloaded from)
    python kinect_sender.py --server http://192.168.1.79:8080

Needs: the Azure Kinect SDK 1.4.1 (if k4aviewer works, it is there) and numpy (pip install numpy).
Close k4aviewer first: only one program can use the camera at a time.

What it does, every depth frame (NFOV 2x2 binned, 320x288, 0.5..5.5 m):
1. Finds the floor by itself (a plane fit, redone every 10 s), so it knows the camera's height and tilt.
2. Makes a top-down map: for every 10 cm floor cell, the highest point above the floor in it.
3. Compares that with the empty room it has learned (cells that get lower again are re-learned within a
   second, so someone standing there at the start is fine once they move; things that stay put for
   --absorb seconds become part of the room).
4. What sticks up more than 35 cm above the room, reaching 1 m or higher, is a person: their spot on the
   floor, tracked from frame to frame.
5. Sends them to Lightshaders as metres forward / right of the camera's foot point; the server knows where
   the camera stands in the room (mapping/sensors.json) and turns that into room positions.
Nothing is shown here: the status line says what it sees, and the server keeps a debug map."""
import argparse
import base64
import ctypes
import json
import math
import os
import queue
import sys
import threading
import time
import urllib.error
import urllib.request

try:
    import numpy as np
except ImportError:
    sys.exit("numpy is missing: pip install numpy")

DEFAULT_SERVER = "http://127.0.0.1:8080"
SDK_DIRS = [r"C:\Program Files\Azure Kinect SDK v1.4.1\sdk\windows-desktop\amd64\release\bin",
            r"C:\Program Files\Azure Kinect SDK v1.4.1\tools"]

CELL = 0.10                       # m: floor map resolution
F_MAX, R_MAX = 6.0, 4.0           # m: map from 0..6 m forward, -4..4 m sideways
NF, NR = int(F_MAX / CELL), int(2 * R_MAX / CELL)
H_MIN, H_MAX = -0.10, 2.40        # m above the floor: points counted (floor points mark a cell as seen)
RISE = 0.35                       # m: how much higher than the room a cell must be to be "someone"
PERSON_MIN = 1.00                 # m: a blob must reach this high (a seated head is ~1.2 m)
MIN_CELLS = 3
MAX_SIZE = 1.2                    # m: a blob wider than this is furniture or a wall, not a person
WARMUP = 3.0                      # s: cells seen in this time are learned as room; later ones start as bare floor
MERGE = 0.45                      # m: blobs closer than this are one person (an arm, a bag)
MATCH = 0.80                      # m: how far a person may move between frames and keep their id
KEEP = 0.6                        # s: a track not seen for this long is gone
CONFIRM = 3                       # frames before a new track is sent (no flicker)
FRONT = 0.12                      # m: the camera sees a person's front: their centre is this much further
SEND_HZ = 12

DEPTH_NFOV_2X2BINNED, FPS_30, RES_OFF, FMT_MJPG, FMT_CUSTOM, CAL_DEPTH = 1, 2, 0, 0, 8, 0
P = ctypes.c_void_p


class Config(ctypes.Structure):
    _fields_ = [("color_format", ctypes.c_int), ("color_resolution", ctypes.c_int), ("depth_mode", ctypes.c_int),
                ("camera_fps", ctypes.c_int), ("synchronized_images_only", ctypes.c_bool),
                ("depth_delay_off_color_usec", ctypes.c_int32), ("wired_sync_mode", ctypes.c_int),
                ("subordinate_delay_off_master_usec", ctypes.c_uint32), ("disable_streaming_indicator", ctypes.c_bool)]


# ------------------------------------------------------------------ camera
class Kinect:
    def __init__(self):
        k = None
        for d in SDK_DIRS:
            if os.path.exists(os.path.join(d, "k4a.dll")):
                os.add_dll_directory(d)
                k = ctypes.CDLL(os.path.join(d, "k4a.dll"))
                break
        if k is None:
            sys.exit("k4a.dll not found: install the Azure Kinect SDK 1.4.1")
        for name, args, res in [
            ("k4a_device_get_installed_count", [], ctypes.c_uint32),
            ("k4a_device_open", [ctypes.c_uint32, ctypes.POINTER(P)], ctypes.c_int),
            ("k4a_device_close", [P], None),
            ("k4a_device_start_cameras", [P, ctypes.POINTER(Config)], ctypes.c_int),
            ("k4a_device_stop_cameras", [P], None),
            ("k4a_device_get_calibration", [P, ctypes.c_int, ctypes.c_int, ctypes.c_void_p], ctypes.c_int),
            ("k4a_device_get_capture", [P, ctypes.POINTER(P), ctypes.c_int32], ctypes.c_int),
            ("k4a_capture_get_depth_image", [P], P),
            ("k4a_capture_release", [P], None),
            ("k4a_image_create", [ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.POINTER(P)], ctypes.c_int),
            ("k4a_image_get_buffer", [P], ctypes.POINTER(ctypes.c_uint8)),
            ("k4a_image_get_width_pixels", [P], ctypes.c_int),
            ("k4a_image_get_height_pixels", [P], ctypes.c_int),
            ("k4a_image_release", [P], None),
            ("k4a_transformation_create", [ctypes.c_void_p], P),
            ("k4a_transformation_destroy", [P], None),
            ("k4a_transformation_depth_image_to_point_cloud", [P, P, ctypes.c_int, P], ctypes.c_int),
        ]:
            fn = getattr(k, name)
            fn.argtypes, fn.restype = args, res
        self.k = k
        if not k.k4a_device_get_installed_count():
            sys.exit("no Azure Kinect found (USB 3 port? power brick in? is the front light on?)")
        self.dev = P()
        if k.k4a_device_open(0, ctypes.byref(self.dev)) != 0:
            sys.exit("could not open the Kinect: close k4aviewer (or anything else using it) and try again")
        self.cal = ctypes.create_string_buffer(8192)          # k4a_calibration_t (~1 kB)
        if k.k4a_device_get_calibration(self.dev, DEPTH_NFOV_2X2BINNED, RES_OFF, self.cal) != 0:
            sys.exit("could not read the Kinect's calibration")
        self.tr = k.k4a_transformation_create(self.cal)
        cfg = Config(FMT_MJPG, RES_OFF, DEPTH_NFOV_2X2BINNED, FPS_30, False, 0, 0, 0, False)
        if k.k4a_device_start_cameras(self.dev, ctypes.byref(cfg)) != 0:
            sys.exit("the depth camera would not start (USB 2 port? not enough power?)")
        self.xyz = None

    def points(self):
        """(h, w, 3) float metres in the depth camera's frame (x right, y down, z forward); 0 = no data."""
        k = self.k
        cap = P()
        if k.k4a_device_get_capture(self.dev, ctypes.byref(cap), 1000) != 0:
            return None
        try:
            img = k.k4a_capture_get_depth_image(cap)
            if not img:
                return None
            try:
                w, h = k.k4a_image_get_width_pixels(img), k.k4a_image_get_height_pixels(img)
                if self.xyz is None:
                    self.xyz = P()
                    if k.k4a_image_create(FMT_CUSTOM, w, h, w * 6, ctypes.byref(self.xyz)) != 0:
                        sys.exit("could not make a point cloud image")
                    self.wh = (w, h)
                if k.k4a_transformation_depth_image_to_point_cloud(self.tr, img, CAL_DEPTH, self.xyz) != 0:
                    return None
                raw = np.ctypeslib.as_array(k.k4a_image_get_buffer(self.xyz), shape=(h * w * 6,))
                return raw.view(np.int16).reshape(h, w, 3).astype(np.float32) / 1000.0
            finally:
                k.k4a_image_release(img)
        finally:
            k.k4a_capture_release(cap)

    def close(self):
        try:
            self.k.k4a_device_stop_cameras(self.dev)
            if self.xyz:
                self.k.k4a_image_release(self.xyz)
            self.k.k4a_transformation_destroy(self.tr)
        finally:
            self.k.k4a_device_close(self.dev)


# ------------------------------------------------------------------ floor
def fit_floor(pts, rng):
    """RANSAC plane through the points below the camera, facing up (camera -y). -> (n, d) with
    height = p . n + d (the camera's height is d), or None."""
    cand = pts[(pts[:, 2] > 0.3) & (pts[:, 1] > 0.15)]
    if len(cand) < 300:
        return None
    if len(cand) > 5000:
        cand = cand[rng.choice(len(cand), 5000, replace=False)]
    best, best_n = None, 0
    up = np.array([0.0, -1.0, 0.0])
    for _ in range(300):
        a, b, c = cand[rng.choice(len(cand), 3, replace=False)]
        n = np.cross(b - a, c - a)
        ln = np.linalg.norm(n)
        if ln < 1e-6:
            continue
        n /= ln
        if n @ up < 0:
            n = -n
        if n @ up < math.cos(math.radians(40)):
            continue
        d = -n @ a
        inl = np.abs(cand @ n + d) < 0.03
        k = int(inl.sum())
        if k > best_n:
            best_n, best = k, inl
    if best is None or best_n < 300:
        return None
    q = cand[best]
    c = q.mean(0)
    n = np.linalg.svd(q - c)[2][2]
    if n @ up < 0:
        n = -n
    d = -n @ c
    if not 0.2 < d < 3.5:
        return None
    return n, float(d), best_n


# ------------------------------------------------------------------ people
def blobs(fg, top, count):
    """Connected groups of foreground cells (8-neighbour) -> [(f, r, top_height, cells)]."""
    seen = np.zeros_like(fg)
    out = []
    for i0, j0 in zip(*np.nonzero(fg)):
        if seen[i0, j0]:
            continue
        stack, cells = [(i0, j0)], []
        seen[i0, j0] = True
        while stack:
            i, j = stack.pop()
            cells.append((i, j))
            for di in (-1, 0, 1):
                for dj in (-1, 0, 1):
                    a, b = i + di, j + dj
                    if 0 <= a < NF and 0 <= b < NR and fg[a, b] and not seen[a, b]:
                        seen[a, b] = True
                        stack.append((a, b))
        ii, jj = np.array(cells).T
        w = count[ii, jj].astype(float)
        f = ((ii + 0.5) * CELL * w).sum() / w.sum()
        r = ((jj + 0.5) * CELL - R_MAX) @ w / w.sum()
        size = max(ii.max() - ii.min(), jj.max() - jj.min()) * CELL + CELL
        out.append([f, r, float(top[ii, jj].max()), len(cells), size])
    # one person can show up as two bits (an arm): merge close ones
    merged = True
    while merged:
        merged = False
        for a in range(len(out)):
            for b in range(a + 1, len(out)):
                if math.hypot(out[a][0] - out[b][0], out[a][1] - out[b][1]) < MERGE:
                    A, B = out[a], out[b]
                    n = A[3] + B[3]
                    out[a] = [(A[0] * A[3] + B[0] * B[3]) / n, (A[1] * A[3] + B[1] * B[3]) / n, max(A[2], B[2]), n,
                              max(A[4], B[4], math.hypot(A[0] - B[0], A[1] - B[1]) + CELL)]
                    del out[b]
                    merged = True
                    break
            if merged:
                break
    return [b for b in out if b[3] >= MIN_CELLS and b[2] >= PERSON_MIN and b[4] <= MAX_SIZE]


class Tracker:
    def __init__(self):
        self.tracks, self.next = [], 1

    def update(self, found, now):
        free = list(range(len(found)))
        for t in sorted(self.tracks, key=lambda t: -t["hits"]):
            best, bd = None, MATCH
            for k in free:
                d = math.hypot(found[k][0] - t["f"], found[k][1] - t["r"])
                if d < bd:
                    best, bd = k, d
            if best is not None:
                free.remove(best)
                f, r, h = found[best][:3]
                t["f"], t["r"], t["h"] = 0.5 * t["f"] + 0.5 * f, 0.5 * t["r"] + 0.5 * r, h
                t["seen"], t["hits"] = now, t["hits"] + 1
        for k in free:
            f, r, h = found[k][:3]
            self.tracks.append({"id": self.next, "f": f, "r": r, "h": h, "seen": now, "hits": 1})
            self.next += 1
        self.tracks = [t for t in self.tracks if now - t["seen"] < KEEP]
        return [t for t in self.tracks if t["hits"] >= CONFIRM]


# ------------------------------------------------------------------ network
class Sender(threading.Thread):
    """Posts the newest report in the background (a slow network never slows the camera)."""

    def __init__(self, url):
        super().__init__(daemon=True)
        self.url, self.q, self.reply, self.error = url, queue.Queue(maxsize=1), None, None

    def put(self, body):
        try:
            self.q.get_nowait()
        except queue.Empty:
            pass
        self.q.put(body)

    def run(self):
        while True:
            body = self.q.get()
            try:
                req = urllib.request.Request(self.url, data=json.dumps(body).encode(), method="POST",
                                             headers={"Content-Type": "application/json"})
                with urllib.request.urlopen(req, timeout=1.0) as r:
                    self.reply, self.error = json.loads(r.read() or b"{}"), None
            except (urllib.error.URLError, OSError, ValueError) as e:
                self.error = str(getattr(e, "reason", e))


def b64(a):
    return base64.b64encode(np.ascontiguousarray(a, np.uint8).tobytes()).decode()


def as_cm2(h):
    """Heights as 2 cm steps 0..250; 255 = never seen."""
    return np.where(np.isnan(h), 255, np.clip(np.nan_to_num(h) * 50, 0, 250)).astype(np.uint8)


# ------------------------------------------------------------------ the pipeline
class Detector:
    """Point clouds in, people out. step(pts, now) -> list of tracks ({"id", "f", "r", "h"}) or None while
    it hasn't found the floor yet; .info and .grid() say what it sees."""

    def __init__(self, absorb=120.0, seed=1):
        self.absorb = absorb
        self.rng = np.random.default_rng(seed)
        self.floor, self.floor_at, self.floor_seen_at = None, -1e9, None
        self.bg = np.full((NF, NR), np.nan, np.float32)      # the room's height per cell
        self.low_since = None                                # since when a cell has been lower than the room
        self.fg_since = np.full((NF, NR), np.nan)            # since when a cell has been someone
        self.track = Tracker()
        self.info, self.top, self.fg = {}, None, None

    def step(self, pts, now):
        pts = pts[pts[:, 2] > 0]
        if now - self.floor_at > 10 or self.floor is None:
            got = fit_floor(pts, self.rng)
            self.floor_at = now if got else now - 9          # no floor yet: try again in a second
            if got:
                n, d, inl = got
                if self.floor is not None:                   # the camera doesn't move: average gently
                    n = self.floor[0] * 0.7 + n * 0.3
                    n /= np.linalg.norm(n)
                    d = self.floor[1] * 0.7 + d * 0.3
                fwd = np.array([0.0, 0.0, 1.0]) - n[2] * n
                fwd /= np.linalg.norm(fwd)
                self.floor = (n, d, fwd, np.cross(fwd, n), inl)
        if self.floor is None:
            return None
        n, d, fwd, right, inl = self.floor
        if self.floor_seen_at is None:
            self.floor_seen_at = now
            self.low_since = np.full((NF, NR), now)
        h, f, r = pts @ n + d, pts @ fwd, pts @ right
        keep = (h > H_MIN) & (h < H_MAX) & (f >= 0) & (f < F_MAX) & (np.abs(r) < R_MAX)
        idx = (f[keep] / CELL).astype(np.int32) * NR + ((r[keep] + R_MAX) / CELL).astype(np.int32)
        count = np.bincount(idx, minlength=NF * NR).reshape(NF, NR)
        top = np.full(NF * NR, -1.0, np.float32)
        np.maximum.at(top, idx, h[keep].astype(np.float32))
        seen = count >= 2
        top = np.where(seen, np.maximum(top.reshape(NF, NR), 0.0), np.nan)
        bg = self.bg
        # the room: cells seen while warming up are learned as they are; later ones start as bare floor (it
        # may be someone who walked in). A cell lower than the room for 1 s is re-learned (someone left).
        new = seen & np.isnan(bg)
        bg[new] = top[new] if now - self.floor_seen_at < WARMUP else 0.0
        with np.errstate(invalid="ignore"):
            lower = seen & (top < bg - RISE)
            self.low_since[~lower] = now
            relearn = lower & (now - self.low_since > 1.0)
            bg[relearn] = top[relearn]
            fg = seen & ~np.isnan(bg) & (top > bg + RISE) & (top > 0.6)
        self.fg_since[~fg] = np.nan
        self.fg_since[fg & np.isnan(self.fg_since)] = now
        stale = fg & (now - self.fg_since > self.absorb)    # stayed put: part of the room now
        bg[stale] = top[stale]
        found = blobs(fg, np.nan_to_num(top), count)
        for b in found:                                      # we see their front: the centre is further away
            dist = math.hypot(b[0], b[1]) or 1.0
            b[0] += FRONT * b[0] / dist
            b[1] += FRONT * b[1] / dist
        people = self.track.update(found, now)
        tilt = math.degrees(math.acos(min(1.0, abs(float(n @ np.array([0, -1.0, 0]))))))
        self.info = {"camera_height": round(d, 3), "tilt": round(tilt, 1), "floor_points": int(inl),
                     "blobs": len(found), "seen_cells": int(seen.sum())}
        self.top, self.fg = top, fg
        return people

    def grid(self):
        return {"cell": CELL, "f_max": F_MAX, "r_max": R_MAX, "nf": NF, "nr": NR,
                "top": b64(as_cm2(self.top)), "room": b64(as_cm2(self.bg)), "fg": b64(self.fg)}


# ------------------------------------------------------------------ main
def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--server", default=DEFAULT_SERVER, help="Lightshaders, e.g. http://192.168.1.79:8080")
    ap.add_argument("--source", default="kinect", help="this sensor's name (its pose in mapping/sensors.json)")
    ap.add_argument("--absorb", type=float, default=120, help="s before something that stays put becomes room")
    a = ap.parse_args()
    url = a.server.rstrip("/") + "/api/people/sensor"
    print(f"Lightshaders people sender: {a.source} -> {url}  (Ctrl+C stops)")
    cam = Kinect()
    send = Sender(url)
    send.start()
    det = Detector(a.absorb)
    frames, t_fps, fps, last_send, last_grid, last_print = 0, time.time(), 0.0, 0.0, 0.0, 0.0
    try:
        while True:
            xyz = cam.points()
            if xyz is None:
                continue
            now = time.time()
            frames += 1
            if now - t_fps >= 2:
                fps, frames, t_fps = frames / (now - t_fps), 0, now
            people = det.step(xyz.reshape(-1, 3), now)
            if people is None:
                if now - last_print > 2:
                    last_print = now
                    print("  looking for the floor (it must be in view, within ~5 m)...")
                continue
            info = dict(det.info, fps=round(fps, 1))
            if now - last_send >= 1 / SEND_HZ:
                last_send = now
                body = {"source": a.source, "info": info,
                        "people": [{"id": t["id"], "f": round(t["f"], 3), "r": round(t["r"], 3), "h": round(t["h"], 2)}
                                   for t in people]}
                if now - last_grid >= 1.0:
                    last_grid = now
                    body["grid"] = det.grid()
                send.put(body)
            if now - last_print >= 2:
                last_print = now
                rep = send.reply or {}
                where = ("  -> room " + ", ".join(f"#{p['slot'] + 1} ({p['x']:.2f}, {p['y']:.2f})" for p in rep["people"])
                         if rep.get("people") else "")
                print(f"  {fps:4.1f} fps  camera {info['camera_height']:.2f} m up, tilted {info['tilt']:.0f} deg  "
                      f"people {len(people)}"
                      + "".join(f"  [{t['f']:.2f} fwd {t['r']:+.2f} right, {t['h']:.1f} m]" for t in people)
                      + where + (f"  ! server: {send.error}" if send.error else ""))
    except KeyboardInterrupt:
        print("stopped")
    finally:
        cam.close()


if __name__ == "__main__":
    main()
