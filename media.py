"""Videos and images for the Video / Image node (graph.py) and for projection (phase 13).

An upload is decoded once into small raw frames (at most SIDE pixels on the longest side, FPS a second, the
first MAX_SECONDS): a tube sees a thin line through the picture, and 128 pixels over the office is 4 cm. The
original is kept too (since phase 13), for projectors: output windows play it in the browser (GET
/api/media/<id>/file). media/<id>/ holds frames.rgb (8-bit RGB, frame after frame), thumb.jpg, original.<ext> and
meta.json (with "original": {"ext", "width", "height", "seconds", "codec", "bytes"}; items uploaded before have none).
The id comes from the file's content, so the same file gets the same id on every Lightshaders server: an effect
shared as a .ledshader file works where the same video has been uploaded.

Decoding runs in its own process below normal priority (python media.py decode ...), so a 4K video can't slow
the lights down and a broken file can't take the server with it. One at a time."""
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from collections import OrderedDict
from pathlib import Path

import numpy as np

SIDE = 128
FPS = 20.0
MAX_SECONDS = 180
MAX_UPLOAD = 4 << 30              # bytes: one upload (the 180 s limit is for the LED frames only)
MAX_ITEMS = 200
MAX_TOTAL = 4 << 30                # bytes of decoded frames in all
MAX_ORIGINALS = 40 << 30           # bytes of kept originals in all
MAX_WAITING = 5                    # uploads waiting to be decoded
MIN_FREE = 5 << 30                 # bytes that must stay free on the disk
ROOM_CHECK = 256 << 20             # bytes: an upload checks the free space and the originals' limit again this often
CACHE = 64                         # pictures kept per clip: more than a frame of any show needs
DECODE_TIMEOUT = 15 * 60
LOOP_BLEND = 1.0                   # s: loop "blend" fades the end into the start
ID_RE = re.compile(r"m-[0-9a-f]{16}")


class MediaError(ValueError):
    """Something the user can fix; its text goes to them."""


def kind_of(head):
    """"image" | "video" from a file's first bytes, or None. Only these reach the decoders: ffmpeg also opens
    playlists and other text formats that point at other files or addresses."""
    if head[:3] == b"\xff\xd8\xff" or head[:8] == b"\x89PNG\r\n\x1a\n" or head[:6] in (b"GIF87a", b"GIF89a") \
            or head[:2] == b"BM" or (head[:4] == b"RIFF" and head[8:12] == b"WEBP"):
        return "image"
    if head[4:8] == b"ftyp" and head[8:12] in (b"avif", b"avis"):
        return "image"
    if head[4:8] == b"ftyp" and head[8:12] in (b"heic", b"heix", b"hevc", b"heim", b"heis", b"mif1", b"msf1"):
        return None                                      # iPhone photos: no decoder here
    if head[4:8] in (b"ftyp", b"moov", b"mdat", b"wide", b"free", b"skip") or head[:4] == b"\x1aE\xdf\xa3" \
            or (head[:4] == b"RIFF" and head[8:12] == b"AVI "):
        return "video"
    return None


CONTENT_TYPES = {"mp4": "video/mp4", "mov": "video/quicktime", "webm": "video/webm", "mkv": "video/x-matroska",
                 "avi": "video/x-msvideo", "jpg": "image/jpeg", "png": "image/png", "gif": "image/gif", "bmp": "image/bmp",
                 "webp": "image/webp", "avif": "image/avif"}
CODECS = {"avc1": "H.264", "avc3": "H.264", "h264": "H.264", "x264": "H.264", "hvc1": "HEVC", "hev1": "HEVC",
          "hevc": "HEVC", "h265": "HEVC", "vp09": "VP9", "vp90": "VP9", "vp08": "VP8", "vp80": "VP8", "av01": "AV1",
          "mp4v": "MPEG-4", "fmp4": "MPEG-4", "xvid": "MPEG-4", "divx": "MPEG-4", "mjpg": "Motion JPEG", "apcn": "ProRes",
          "apch": "ProRes", "apcs": "ProRes", "apco": "ProRes", "ap4h": "ProRes", "hap1": "HAP", "hap5": "HAP", "hapy": "HAP"}


def ext_of(head, name=""):
    """The file extension an original is kept with, from its first bytes (kind_of's formats; the name only tells webm
    from mkv when the first bytes don't)."""
    if head[:3] == b"\xff\xd8\xff":
        return "jpg"
    if head[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    if head[:6] in (b"GIF87a", b"GIF89a"):
        return "gif"
    if head[:2] == b"BM":
        return "bmp"
    if head[:4] == b"RIFF":
        return "webp" if head[8:12] == b"WEBP" else "avi"
    if head[4:8] == b"ftyp":
        brand = head[8:12]
        return "avif" if brand in (b"avif", b"avis") else "mov" if brand == b"qt  " else "mp4"
    if head[:4] == b"\x1aE\xdf\xa3":
        return "webm" if b"webm" in head[:64] or str(name).lower().endswith(".webm") else "mkv"
    return "mov"                                         # (moov, mdat, wide, free, skip first: old QuickTime files)


def probe(src, kind):
    """{"width", "height", "seconds", "codec"} of an original (the whole length, not only what the LEDs get)."""
    if kind == "image":
        from PIL import Image
        Image.MAX_IMAGE_PIXELS = 120_000_000
        with Image.open(src) as im:
            seconds = 0.0
            if getattr(im, "n_frames", 1) > 1:
                for k in range(min(im.n_frames, 10000)):
                    im.seek(k)
                    seconds += max(0.02, (im.info.get("duration") or 100) / 1000)
            return {"width": im.width, "height": im.height, "seconds": round(seconds, 3), "codec": im.format or "image"}
    import cv2
    cap = cv2.VideoCapture(str(src), cv2.CAP_FFMPEG)
    try:
        if not cap.isOpened():
            return {"width": None, "height": None, "seconds": None, "codec": None}
        w, h = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
        fps, n = cap.get(cv2.CAP_PROP_FPS), cap.get(cv2.CAP_PROP_FRAME_COUNT)
        seconds = round(n / fps, 3) if fps and n and math.isfinite(fps) and math.isfinite(n) and fps > 0 and n > 0 else None
        cc = int(cap.get(cv2.CAP_PROP_FOURCC) or 0)
        four = "".join(chr((cc >> (8 * i)) & 0xFF) for i in range(4)).strip("\x00 ").lower() if cc else ""
        four = four if four.isprintable() else ""
        return {"width": w or None, "height": h or None, "seconds": seconds,
                "codec": CODECS.get(four, four.upper() or None)}
    finally:
        cap.release()


# ------------------------------------------------------------------ decoding (its own process) ----
def _small(w, h):
    k = min(1.0, SIDE / max(w, h))
    return max(1, round(w * k)), max(1, round(h * k))


def _image_frames(path):
    """(seconds it is shown, RGB array) for each frame of an image file."""
    from PIL import Image, ImageOps
    Image.MAX_IMAGE_PIXELS = 120_000_000
    with Image.open(path, formats=("JPEG", "PNG", "GIF", "BMP", "WEBP", "AVIF")) as im:
        if im.width * im.height > 120_000_000:
            raise MediaError("The image is too large (at most 120 megapixels).")
        for k in range(getattr(im, "n_frames", 1)):
            im.seek(k)
            f = ImageOps.exif_transpose(im).convert("RGBA")
            f.thumbnail((SIDE, SIDE), Image.Resampling.BOX if max(f.size) > 4 * SIDE else Image.Resampling.LANCZOS)
            a = np.asarray(f, np.float32)
            yield max(0.02, (im.info.get("duration") or 100) / 1000), (a[..., :3] * a[..., 3:] / 255 + 0.5).astype(np.uint8)


def decode(src, kind, out, progress=lambda p: None):
    """Write out/frames.rgb and out/thumb.jpg; returns {"kind", "w", "h", "fps", "frames", "trimmed"}."""
    import cv2
    out = Path(out)
    size, n, fps, trimmed, thumb = None, 0, FPS, False, None
    most = int(MAX_SECONDS * fps)
    with open(out / "frames.rgb", "wb") as f:
        if kind == "image":
            t = 0.0
            first = None
            for dur, a in _image_frames(src):
                size = size or (a.shape[1], a.shape[0])
                if (a.shape[1], a.shape[0]) != size:
                    a = cv2.resize(a, size, interpolation=cv2.INTER_AREA)
                first = a if first is None else first
                thumb = a
                t += dur
                while n < t * fps - 1e-6 and n < most:
                    f.write(a.tobytes())
                    n += 1
                if n >= most:
                    trimmed = True
                    break
                progress(min(0.99, t / MAX_SECONDS))
            if first is not None and (thumb is first or n < 2):      # a still image: one frame
                f.seek(0)
                f.truncate()
                f.write(first.tobytes())
                n, trimmed = 1, False
            thumb = first
        else:
            cap = cv2.VideoCapture(str(src), cv2.CAP_FFMPEG)
            if not cap.isOpened():
                raise MediaError("The video couldn't be opened.")
            sfps = cap.get(cv2.CAP_PROP_FPS)
            sfps = sfps if math.isfinite(sfps) and 1 <= sfps <= 1000 else 30.0
            total = cap.get(cv2.CAP_PROP_FRAME_COUNT)
            seconds = min(MAX_SECONDS, total / sfps) if total and total > 0 else MAX_SECONDS
            fps = min(FPS, sfps)
            most = int(MAX_SECONDS * fps)
            k, t0, last = -1, None, -1.0
            while n < most:
                if not cap.grab():
                    break
                k += 1
                t = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000                # phones record at a varying rate
                t0 = t if t0 is None else t0
                t = t - t0 if t - t0 > last else last + 1 / sfps
                last = t
                want = min(int(t * fps + 1e-3) + 1, most)
                if want <= n:
                    continue
                ok, a = cap.retrieve()
                if not ok or a is None:
                    continue
                size = size or _small(a.shape[1], a.shape[0])
                a = cv2.cvtColor(cv2.resize(a, size, interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2RGB)
                while n < want:
                    f.write(a.tobytes())
                    n += 1
                if thumb is None or t < seconds / 3:
                    thumb = a
                progress(min(0.99, t / max(seconds, 0.1)))
            trimmed = n >= most and cap.grab()
            cap.release()
    if not n or size is None:
        raise MediaError("There are no pictures in the file that could be read.")
    try:
        original = probe(src, kind)
    except Exception:                                    # (the LED frames are there: the details are only shown)
        original = {"width": None, "height": None, "seconds": None, "codec": None}
    ok, jpg = cv2.imencode(".jpg", cv2.cvtColor(thumb, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 85])
    (out / "thumb.jpg").write_bytes(jpg.tobytes())
    return {"kind": "image" if n == 1 else "video", "w": size[0], "h": size[1], "fps": round(fps, 4), "frames": n,
            "trimmed": bool(trimmed), "original": original}


def _main(argv):
    """decode <src> <kind> <out>: progress as numbers, then the result as JSON, one a line, on stdout. probe <src> <kind>
    <out>: only the original's details ({"original": {...}})."""
    last = [0.0]
    if argv[0] == "probe":
        try:
            r = {"original": probe(argv[1], argv[2])}
        except Exception as e:
            r = {"error": f"The file couldn't be read ({type(e).__name__})."}
        print(json.dumps(r), flush=True)
        return

    def progress(p):
        if time.monotonic() - last[0] > 0.3:
            last[0] = time.monotonic()
            print(f"{p:.3f}", flush=True)
    try:
        r = decode(argv[1], argv[2], argv[3], progress)
    except MediaError as e:
        r = {"error": str(e)}
    except Exception as e:
        r = {"error": f"The file couldn't be read ({type(e).__name__})."}
    print(json.dumps(r), flush=True)


# ------------------------------------------------------------------ files ----
def open_shared(path):
    """A file opened for reading that can still be renamed and deleted while it is open (Windows: FILE_SHARE_DELETE; a
    plain open() there locks the file and its folder). Output windows stream originals for as long as they play."""
    if sys.platform != "win32":
        return open(path, "rb")
    import ctypes
    import msvcrt
    from ctypes import wintypes
    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.CreateFileW.restype = wintypes.HANDLE
    k.CreateFileW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, wintypes.LPVOID, wintypes.DWORD,
                              wintypes.DWORD, wintypes.HANDLE]
    h = k.CreateFileW(str(path), 0x80000000, 0x1 | 0x2 | 0x4, None, 3, 0x80, None)    # GENERIC_READ, share all, OPEN_EXISTING
    if h is None or h == wintypes.HANDLE(-1).value:
        e = ctypes.get_last_error()
        raise FileNotFoundError(2, "No such file", str(path)) if e in (2, 3) else ctypes.WinError(e)
    try:
        fd = msvcrt.open_osfhandle(h, os.O_RDONLY | getattr(os, "O_BINARY", 0))
    except OSError:
        k.CloseHandle(wintypes.HANDLE(h))
        raise
    return os.fdopen(fd, "rb")


def _write_atomic(path, text):
    tmp = Path(path).with_name(Path(path).name + f".{os.urandom(3).hex()}.tmp")
    tmp.write_text(text, encoding="utf-8")
    for k in range(50):                                  # (a virus scanner may hold the old file for a moment)
        try:
            os.replace(tmp, path)
            return
        except OSError:
            if k == 49:
                tmp.unlink(missing_ok=True)
                raise
            time.sleep(0.05)


# ------------------------------------------------------------------ playing ----
class Clip:
    """One decoded video or image. frame() is called by the render loop (and previews), many times a frame
    with the same arguments: one per tube."""

    def __init__(self, folder, meta):
        self.w, self.h, self.n, self.fps = int(meta["w"]), int(meta["h"]), int(meta["frames"]), float(meta["fps"])
        self.size = self.w * self.h * 3
        self.lock = threading.Lock()
        self.file = open_shared(Path(folder) / "frames.rgb")
        self.cache = OrderedDict()

    def close(self):
        with self.lock:
            self.file.close()
            self.cache.clear()

    def _raw(self, k):
        self.file.seek(min(max(int(k), 0), self.n - 1) * self.size)
        b = self.file.read(self.size)
        if len(b) != self.size:
            return np.zeros((self.h, self.w, 3), np.float32)
        return np.frombuffer(b, np.uint8).reshape(self.h, self.w, 3).astype(np.float32) / 255

    def _at(self, x):
        """The picture at frame number x (fractions blend two frames)."""
        x = min(max(x, 0.0), self.n - 1.0)
        k = math.floor(x)
        a, f = self._raw(k), x - k
        return a if f < 1e-3 or k + 1 >= self.n else a + (self._raw(k + 1) - a) * f

    def _play(self, seconds, loop):
        x, last = seconds * self.fps, self.n - 1.0
        if loop == "once":
            return self._at(x)
        if loop == "bounce":
            x = x % (2 * last)
            return self._at(2 * last - x if x > last else x)
        b = min(LOOP_BLEND * self.fps, last / 2) if loop == "blend" else 0.0
        period = last - b if b else float(self.n)
        x = x % period
        if x >= b:
            return self._at(x)
        k = x / b                                        # the end fades into the start
        return self._at(period + x) * (1 - k) + self._at(x) * k

    def frame(self, seconds, loop="blend", blur=0.0):
        """An RGB picture, float32 0..1 (don't write to it); blur 0..1 = up to an eighth of the picture."""
        seconds = seconds if abs(seconds) < 1e9 else 0.0   # (also NaN)
        key = (0.0 if self.n == 1 else round(seconds, 4), loop, round(blur, 3))
        with self.lock:
            a = self.cache.get(key)
            if a is not None:
                self.cache.move_to_end(key)
                return a
            if self.file.closed:
                return np.zeros((self.h, self.w, 3), np.float32)
            with _Shared():
                a = self._raw(0) if self.n == 1 else self._play(seconds, loop)
                if blur > 0:
                    a = _blur(a, blur)
            self.cache[key] = a
            while len(self.cache) > CACHE:
                self.cache.popitem(last=False)
            return a


SHARED = threading.local()         # .ms: time this thread spent on pictures all tubes share (graph.py's guard per tube)


class _Shared:
    def __enter__(self):
        self.t = time.perf_counter()

    def __exit__(self, *a):
        SHARED.ms = getattr(SHARED, "ms", 0.0) + (time.perf_counter() - self.t) * 1000


def _blur(a, blur):
    """Gaussian blur; a strong one returns a smaller picture (sample() doesn't mind), so it costs no more."""
    import cv2
    h, w = a.shape[:2]
    sigma = max(0.3, blur * max(w, h) / 8)
    k = min(int(sigma / 2), min(w, h) // 4)
    if k > 1:
        w, h = max(1, round(w / k)), max(1, round(h / k))
        a, sigma = cv2.resize(a, (w, h), interpolation=cv2.INTER_AREA), sigma / k
    return cv2.GaussianBlur(a, (0, 0), sigma, borderType=cv2.BORDER_REFLECT_101).reshape(h, w, 3)


def soften(pic, blur):
    """A live picture (ndi.Live) with the node's blur, worked out once for all tubes."""
    if blur <= 0:
        return pic.img
    a = pic.soft.get(blur)
    if a is None:
        with _Shared():
            a = pic.soft[blur] = _blur(pic.img, blur)
    return a


def sample(img, u, v, edges="mirror"):
    """Colours of img at u, v (0..1 across and down; arrays), bilinear. edges: what's outside the picture."""
    h, w = img.shape[:2]
    u, v = (np.nan_to_num(np.asarray(q, float), nan=0.0, posinf=0.0, neginf=0.0) for q in (u, v))
    inside = None
    if edges == "repeat":
        u, v = u % 1.0, v % 1.0
    elif edges == "mirror":
        u, v = 1 - np.abs(u % 2.0 - 1), 1 - np.abs(v % 2.0 - 1)
    else:                                                # black, with an edge one pixel soft
        inside = np.clip(np.minimum(u, 1 - u) * w + 0.5, 0, 1) * np.clip(np.minimum(v, 1 - v) * h + 0.5, 0, 1)
    x, y = np.clip(u, 0, 1) * w - 0.5, np.clip(v, 0, 1) * h - 0.5
    x0, y0 = np.floor(x).astype(np.int64), np.floor(y).astype(np.int64)
    fx, fy = (x - x0)[..., None], (y - y0)[..., None]
    if edges == "repeat":
        xa, xb, ya, yb = x0 % w, (x0 + 1) % w, y0 % h, (y0 + 1) % h
    else:
        xa, xb = np.clip(x0, 0, w - 1), np.clip(x0 + 1, 0, w - 1)
        ya, yb = np.clip(y0, 0, h - 1), np.clip(y0 + 1, 0, h - 1)
    top = img[ya, xa] * (1 - fx) + img[ya, xb] * fx
    out = top * (1 - fy) + (img[yb, xa] * (1 - fx) + img[yb, xb] * fx) * fy
    return out if inside is None else out * inside[..., None]


# ------------------------------------------------------------------ the library ----
def _name(v):
    v = re.sub(r"[\x00-\x1f\x7f]", "", str(v or "")).replace("\\", "/").split("/")[-1].strip()
    return v[:80] or "Untitled"


class Library:
    def __init__(self, folder, log=print):
        self.folder, self.log = Path(folder), log
        self.lock = threading.Lock()
        self.work = threading.Lock()                     # one decoder at a time
        self.items, self.clips, self.jobs = {}, {}, {}
        self._trashed = 0
        self.incoming = {}                                 # upload file -> bytes received so far (see room)
        shutil.rmtree(self.folder / "tmp", ignore_errors=True)
        self.sweep(start=True)
        for p in sorted(self.folder.glob("m-*/meta.json")):
            try:
                m = json.loads(p.read_text(encoding="utf-8"))
                size = int(m["w"]) * int(m["h"]) * 3 * int(m["frames"])
                if ID_RE.fullmatch(p.parent.name) and size > 0 and float(m["fps"]) > 0 \
                        and (p.parent / "frames.rgb").stat().st_size == size:
                    self.items[p.parent.name] = {**m, "name": _name(m.get("name")), "bytes": size,
                                                 "original": self._original(p.parent, m.get("original"))}
            except (OSError, ValueError, KeyError, TypeError):
                continue

    def sweep(self, start=False):
        """Remove what deletes left behind: trash-* folders (a file was still open), and at start-up also m-* folders
        without a meta.json (an upload or a delete cut short)."""
        if not self.folder.is_dir():
            return
        for p in self.folder.iterdir():
            if not p.is_dir():
                continue
            if p.name.startswith("trash-") or (start and ID_RE.fullmatch(p.name) and not (p / "meta.json").is_file()):
                shutil.rmtree(p, ignore_errors=True)

    def _trash(self, folder):
        """Delete an item's folder: renamed to trash-<id>-<n> first (gone from the library at once), then removed. A file
        that is still open (a window streams it) is moved out with the others; what can't be removed yet goes at the
        next sweep."""
        with self.lock:
            self._trashed += 1
            n = f"{time.time_ns():x}{self._trashed}"       # (unique also across restarts)
        dst = self.folder / f"trash-{folder.name}-{n}"
        try:
            os.rename(folder, dst)
        except FileNotFoundError:
            return
        except OSError:                                  # (Windows: a file in it is open; open_shared files can move)
            dst.mkdir(exist_ok=True)
            for f in sorted(folder.iterdir(), key=lambda f: f.name != "meta.json"):     # (meta.json first: what is left
                try:                                                                    # then is swept at start-up)
                    os.replace(f, dst / f.name)
                except OSError:
                    pass
            try:
                folder.rmdir()
            except OSError:
                pass
        shutil.rmtree(dst, ignore_errors=True)
        self.sweep()

    @staticmethod
    def _original(folder, o):
        """An item's original as meta.json describes it, if the file is there (else None: an item from before phase 13,
        or a file that went missing)."""
        if not isinstance(o, dict) or o.get("ext") not in CONTENT_TYPES:
            return None
        try:
            size = (Path(folder) / f"original.{o['ext']}").stat().st_size
        except OSError:
            return None
        num = lambda v: v if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) else None  # noqa: E731
        return {"ext": o["ext"], "width": num(o.get("width")), "height": num(o.get("height")),
                "seconds": num(o.get("seconds")), "codec": o.get("codec") if isinstance(o.get("codec"), str) else None,
                "bytes": size}

    def room(self, path, got):
        """While an upload streams in (every ROOM_CHECK bytes, server.py): raises MediaError when the disk is nearly full
        (MIN_FREE) or when the originals kept, those being prepared and the uploads coming in would pass MAX_ORIGINALS."""
        with self.lock:
            self.incoming[str(path)] = got
            kept = sum((m.get("original") or {}).get("bytes") or 0 for m in self.items.values()) + sum(
                j.get("bytes", 0) for j in self.jobs.values() if j["state"] == "working") + sum(self.incoming.values())
        if kept > MAX_ORIGINALS:
            raise MediaError(f"The library's original files would take more than {MAX_ORIGINALS >> 30} GB: "
                             f"delete videos you don't use first.")
        if shutil.disk_usage(self.folder / "tmp").free < MIN_FREE:
            raise MediaError("The disk on the Lightshaders PC is nearly full.")

    def received(self, path):
        """The upload has all come in (or was given up): it no longer counts as coming in."""
        with self.lock:
            self.incoming.pop(str(path), None)

    def originals_bytes(self):
        with self.lock:
            return sum((m.get("original") or {}).get("bytes") or 0 for m in self.items.values())

    def file(self, mid):
        """(path, content type) of an item's original, or None."""
        m = self.items.get(mid) if isinstance(mid, str) else None
        o = m.get("original") if m else None
        if not o:
            return None
        p = self.folder / mid / f"original.{o['ext']}"
        return (p, CONTENT_TYPES[o["ext"]]) if p.is_file() else None

    def clip(self, mid):
        """The Clip for an id, or None (unknown, still being decoded, deleted). Never raises."""
        c = self.clips.get(mid)
        if c is not None or mid not in self.items:
            return c
        with self.lock:
            if mid in self.items and mid not in self.clips:
                try:
                    self.clips[mid] = Clip(self.folder / mid, self.items[mid])
                except (OSError, ValueError):
                    return None
            return self.clips.get(mid)

    def list(self):
        """[{"id", "name", "kind", "w", "h", "seconds", "trimmed", "state": "ready"}], newest first, after what is being
        decoded ("working" with progress 0..1, or "failed" with a message, for 10 minutes)."""
        with self.lock:
            now = time.time()
            self.jobs = {k: j for k, j in self.jobs.items() if j["state"] == "working" or now - j["at"] < 600}
            jobs = [{k: v for k, v in {"id": i, **j}.items() if k not in ("at", "bytes", "ext")} for i, j in self.jobs.items()
                    if i not in self.items]          # (an original added to an item: listed once, as the item)
            done = sorted(self.items.items(), key=lambda kv: -float(kv[1].get("added") or 0))
            out = [{"id": i, "name": m["name"], "kind": m["kind"], "w": m["w"], "h": m["h"], "state": "ready",
                    "seconds": round(m["frames"] / m["fps"], 1) if m["frames"] > 1 else 0,
                    "trimmed": bool(m.get("trimmed")), "original": m.get("original")} for i, m in done]
            for e in out:                                # (an original being added: "probing"; one that failed: why)
                j = self.jobs.get(e["id"])
                if j is not None and j["state"] == "working":
                    e["probing"] = True
                elif j is not None and j["state"] == "failed":
                    e["original_error"] = j.get("message")
            return jobs + out

    def tmp(self, size=0):
        """A file to receive an upload (of size bytes, if known) in. Raises MediaError when the disk is nearly full
        (MIN_FREE must stay free after it)."""
        d = self.folder / "tmp"
        d.mkdir(parents=True, exist_ok=True)
        if shutil.disk_usage(d).free < MIN_FREE + max(0, int(size or 0)):
            raise MediaError("The disk on the Lightshaders PC is nearly full.")
        return d / f"{time.time_ns():x}-{os.urandom(4).hex()}.upload"

    def add(self, path, name, digest=None):
        """Take over an uploaded file (it is deleted when it has been decoded). Returns its entry: "ready" at once
        for a file that is already here, else "working" (see list). Raises MediaError."""
        path, started = Path(path), False
        try:
            with open(path, "rb") as f:
                head = f.read(64)
                kind = kind_of(head[:32])
                if kind is None:
                    raise MediaError("This isn't a video or an image Lightshaders can read: use mp4, mov, webm, mkv, "
                                     "avi, gif, jpg, png, webp, avif or bmp.")
                if digest is None:
                    f.seek(0)
                    digest = hashlib.file_digest(f, "sha256").hexdigest()
            mid = "m-" + digest[:16]
            size = path.stat().st_size
            attach = False
            with self.lock:
                old = self.items.get(mid)
                known = old is not None and old.get("original") is not None
                busy = self.jobs.get(mid, {}).get("state") == "working"
                if not known and not busy:
                    working = sum(j["state"] == "working" for j in self.jobs.values())
                    if old is None and (len(self.items) + working >= MAX_ITEMS
                                        or sum(m["bytes"] for m in self.items.values()) > MAX_TOTAL):
                        raise MediaError("The video library is full: delete one you don't use first.")
                    attach = old is not None                  # (one from before phase 13: its original is added in
                                                              # place, nothing is decoded again)
                    kept = sum((m.get("original") or {}).get("bytes") or 0 for m in self.items.values()) + sum(
                        j.get("bytes", 0) for j in self.jobs.values() if j["state"] == "working")
                    if kept + size > MAX_ORIGINALS:
                        raise MediaError(f"The library's original files would take more than {MAX_ORIGINALS >> 30} GB: "
                                         f"delete videos you don't use first.")
                    if working >= MAX_WAITING:
                        raise MediaError("Other videos are being prepared: try again in a moment.")
                    self.jobs[mid] = {"name": _name(name if old is None else old["name"]), "kind": kind, "state": "working",
                                      "progress": 0.0, "at": time.time(), "bytes": size, "ext": ext_of(head, name)}
                    started = True
            if started:
                threading.Thread(target=self._attach if attach else self._decode, args=(path, mid, kind), daemon=True,
                                 name="media").start()
            return next(m for m in self.list() if m["id"] == mid)
        finally:
            if not started:
                path.unlink(missing_ok=True)

    def _decode(self, path, mid, kind):
        out = path.with_suffix(".out")
        job, err = self.jobs[mid], "The file couldn't be read."
        try:
            with self.work:
                out.mkdir()
                r = self._child(path, kind, out, job)
            if "error" in r:
                err = r["error"]
                raise MediaError(err)
            ext = job.get("ext") or "mp4"
            orig = {**(r.get("original") or {}), "ext": ext}
            meta = {**{k: v for k, v in r.items() if k != "original"}, "name": job["name"], "added": round(time.time(), 1),
                    "original": orig}
            for k in range(50):                          # the upload becomes the original (a move: same disk)
                try:
                    os.replace(path, out / f"original.{ext}")
                    break
                except OSError:
                    if k == 49:
                        err = "The file couldn't be saved. Try again."
                        raise
                    time.sleep(0.1)
            (out / "meta.json").write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
            dst = self.folder / mid
            for k in range(50):                          # a virus scanner may hold the new files for a moment
                shutil.rmtree(dst, ignore_errors=True)
                try:
                    os.replace(out, dst)
                    break
                except OSError:
                    if k == 49:
                        err = "The file couldn't be saved. Try again."
                        raise
                    time.sleep(0.1)
            with self.lock:
                self.items[mid] = {**meta, "bytes": meta["w"] * meta["h"] * 3 * meta["frames"],
                                   "original": self._original(dst, orig)}
                self.jobs.pop(mid, None)
            self.log(f"Video library: added \"{job['name']}\" ({meta['w']}x{meta['h']}, {meta['frames']} frames)")
        except Exception as e:
            job.update(state="failed", message=err, at=time.time())
            self.log(f"Video library: \"{job['name']}\" failed: {err if isinstance(e, MediaError) else repr(e)}")
        finally:
            shutil.rmtree(out, ignore_errors=True)
            try:
                path.unlink(missing_ok=True)
            except OSError:
                pass

    def _attach(self, path, mid, kind):
        """An item uploaded before phase 13 (frames, no original) uploaded again: the file becomes its original in place.
        It is probed, moved into the item's folder and meta.json is rewritten atomically. The frames, the open Clip and
        the folder stay as they are, so effects drawing it go on."""
        job, err = self.jobs[mid], "The file couldn't be read."
        out = path.with_suffix(".probe")
        try:
            out.mkdir()
            r = self._child(path, kind, out, job, mode="probe")
            if "error" in r or not isinstance(r.get("original"), dict):
                err = r.get("error") or err
                raise MediaError(err)
            ext = job.get("ext") or "mp4"
            orig = {**r["original"], "ext": ext}
            folder = self.folder / mid
            with self.lock:                              # (a delete renames the folder under this lock)
                if mid not in self.items:
                    err = "The video was deleted meanwhile."
                    raise MediaError(err)
                meta = json.loads((folder / "meta.json").read_text(encoding="utf-8"))
                os.replace(path, folder / f"original.{ext}")
                try:
                    _write_atomic(folder / "meta.json", json.dumps({**meta, "original": orig}, ensure_ascii=False))
                except OSError:
                    (folder / f"original.{ext}").unlink(missing_ok=True)
                    raise
                self.items[mid] = {**self.items[mid], "original": self._original(folder, orig)}
                self.jobs.pop(mid, None)
            self.log(f"Video library: kept the original of \"{job['name']}\" ({ext})")
        except Exception as e:
            if not isinstance(e, MediaError):
                err = "The file couldn't be saved. Try again."
            job.update(state="failed", message=err, at=time.time())
            self.log(f"Video library: \"{job['name']}\" failed: {err if isinstance(e, MediaError) else repr(e)}")
        finally:
            shutil.rmtree(out, ignore_errors=True)
            try:
                path.unlink(missing_ok=True)
            except OSError:
                pass

    @staticmethod
    def _child(path, kind, out, job, mode="decode"):
        flags = (subprocess.BELOW_NORMAL_PRIORITY_CLASS | subprocess.CREATE_NO_WINDOW) if sys.platform == "win32" else 0
        p = subprocess.Popen([sys.executable, "-s", str(Path(__file__).resolve()), mode, str(path), kind, str(out)],
                             stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
                             encoding="utf-8", creationflags=flags)
        timer = threading.Timer(DECODE_TIMEOUT, p.kill)
        timer.start()
        last = ""
        try:
            for line in p.stdout:
                last = line.strip() or last
                try:
                    job["progress"] = round(min(1.0, max(0.0, float(last))), 3)
                except ValueError:
                    pass
            p.wait()
        finally:
            timer.cancel()
            p.kill()
        try:
            r = json.loads(last)
        except ValueError:
            r = None
        return r if isinstance(r, dict) else {"error": "The file couldn't be read: it is damaged, or took too long."}

    def thumb(self, mid):
        p = self.folder / mid / "thumb.jpg"
        return p if mid in self.items and p.is_file() else None

    def delete(self, mid):
        """True if it was here. Effects that use it go dark where it was; output windows streaming its original stop at
        the end of what they have (the file goes once they let go of it)."""
        with self.lock:
            if self.items.pop(mid, None) is None:
                return False
            c = self.clips.pop(mid, None)
            self.jobs.pop(mid, None)
        if c:
            c.close()
        self._trash(self.folder / mid)
        return True


if __name__ == "__main__" and len(sys.argv) == 5 and sys.argv[1] in ("decode", "probe"):
    _main(sys.argv[1:])
