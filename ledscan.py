"""LED position scan driven by a phone's camera in the browser (web/scan.html).

The phone page asks what to photograph next, Lightshaders lights it, the page sends the frame back:
    dark frame (everything off) -> for every tube, 8 LEDs at a time -> the spot is found in the frame.
Results go to mapping/scans/<name>.json in the same shape as mapping/scan.py, so several views
(phone in different spots) can be combined later by LED index.
"""

import json
import secrets
import socket
import struct
import threading
import time
from pathlib import Path

import cv2
import numpy as np

from paths import DATA

SCANS = DATA / "mapping" / "scans"
BLOCK = 8                       # LEDs lit at once (~8 cm)
LEVEL = 140                     # white level of a lit block
WAIT_MS = 250                   # how long the phone waits after a step is lit before taking the frame
TOKEN = secrets.token_urlsafe(12)


def find_spot(diff, thresh=40, edge=12):
    """Centroid of the brightest compact blob in a difference image, or None.
    Blobs touching the frame edge are glow from LEDs outside the view."""
    blur = cv2.GaussianBlur(diff, (0, 0), 3)
    peak = float(blur.max())
    if peak < thresh:
        return None
    mask = (blur > max(thresh * 0.6, peak * 0.5)).astype(np.uint8)
    n, lab, stats, _ = cv2.connectedComponentsWithStats(mask)
    if n < 2:
        return None
    best = max(range(1, n), key=lambda j: blur[lab == j].max())
    x, y, w, h, area = stats[best]
    H, W = diff.shape
    if x <= edge or y <= edge or x + w >= W - edge or y + h >= H - edge:
        return None
    ys, xs = np.nonzero(lab == best)
    wt = blur[ys, xs]
    return {"x": float((xs * wt).sum() / wt.sum()), "y": float((ys * wt).sum() / wt.sum()),
            "peak": peak, "area": int(area)}


class Lights:
    """Streams one frame per controller (DDP) at 20 fps while the scan runs."""

    def __init__(self, devices):
        self.devices = devices                        # [(ip, [strip lengths])] in show order
        self.buf = {ip: bytearray(3 * sum(s)) for ip, s in devices}
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.seq, self.lock, self.on = 0, threading.Lock(), True
        threading.Thread(target=self._run, daemon=True, name="scan-lights").start()

    def light(self, tube=None, start=0, n=0, rgb=(LEVEL,) * 3):
        """Everything off, then LEDs start..start+n-1 of tube number `tube` (None: all off)."""
        with self.lock:
            for b in self.buf.values():
                b[:] = bytes(len(b))
            k = 0
            for ip, strips in self.devices:
                off = 0
                for length in strips:
                    if k == tube:
                        for i in range(max(0, start), min(length, start + n)):
                            self.buf[ip][3 * (off + i):3 * (off + i) + 3] = bytes(rgb)
                    off += length
                    k += 1

    def _run(self):
        while self.on:
            with self.lock:
                frames = [(ip, bytes(b)) for ip, b in self.buf.items()]
            self.seq = self.seq % 15 + 1
            for ip, rgb in frames:
                for off in range(0, len(rgb), 1440):
                    chunk = rgb[off:off + 1440]
                    flags = 0x40 | (0x01 if off + 1440 >= len(rgb) else 0)
                    try:
                        self.sock.sendto(struct.pack(">BBBBIH", flags, self.seq, 0x0B, 0x01, off, len(chunk))
                                         + chunk, (ip, 4048))
                    except OSError:
                        pass
            time.sleep(0.05)


class Scan:
    """One scan from one phone position: per tube a dark frame (the camera's exposure drifts),
    then one frame per block of LEDs."""

    def __init__(self, name, devices, log):
        self.name, self.log = "".join(c for c in name if c.isalnum() or c in "-_")[:20] or "phone", log
        self.devices = devices
        self.tubes = [n for _, s in devices for n in s]
        self.steps = []
        for t, n in enumerate(self.tubes):
            self.steps += [(t, None)] + [(t, s) for s in range(0, n, BLOCK)]   # None = dark frame
        self.lights = Lights(devices)
        self.lights.light()
        self.step, self.dark, self.found, self.size = 0, None, [], None
        self.started, self.done = time.time(), False

    def status(self):
        return {"name": self.name, "step": self.step, "total": len(self.steps), "done": self.done,
                "seen": sum(1 for f in self.found if "x" in f), "next": None if self.done else self.step,
                "wait_ms": WAIT_MS}

    def frame(self, step, jpeg):
        """The phone's frame for `step`; lights the next step and returns the new status."""
        if self.done or step != self.step:
            return self.status()                  # a late/duplicate frame: just say what's next
        img = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_GRAYSCALE)
        if img is None:
            raise ValueError("not a JPEG")
        img = img.astype(np.float32)
        t, s = self.steps[step]
        if s is None:
            self.dark, self.size = img, [img.shape[1], img.shape[0]]
        else:
            spot = find_spot(np.clip(img - self.dark, 0, 255)) if img.shape == self.dark.shape else None
            self.found.append({"tube": t, "start": s, "n": min(BLOCK, self.tubes[t] - s), **(spot or {})})
        self.step += 1
        if self.step >= len(self.steps):
            self.finish()
        else:
            t, s = self.steps[self.step]
            self.lights.light() if s is None else self.lights.light(t, s, BLOCK)
        return self.status()

    def finish(self):
        self.done = True
        self.lights.light()
        SCANS.mkdir(parents=True, exist_ok=True)
        (SCANS / f"{self.name}.json").write_text(json.dumps(
            {"camera": self.size, "block": BLOCK, "tubes": self.tubes, "found": self.found, "source": "phone page"},
            indent=0), encoding="utf-8")
        self.log(f"LED scan '{self.name}' saved: {sum(1 for f in self.found if 'x' in f)}/{len(self.found)} "
                 f"blocks seen in {time.time() - self.started:.0f} s")

    def stop(self):
        self.lights.light()
        time.sleep(0.15)
        self.lights.on = False
