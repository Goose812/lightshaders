"""Quick Azure Kinect test: is it there, does depth stream, what does it see?

    python -s tools\\kinect_probe.py [seconds] [out.png]

Uses the Azure Kinect SDK's k4a.dll directly (ctypes), so nothing needs installing. Prints the serial,
streams depth (NFOV unbinned, 640x576, 30 fps) for a few seconds and reports frame rate and the depth
range, then saves a false-colour depth picture (near = bright) so we can check where it is pointing."""
import ctypes
import os
import sys
import time

import numpy as np

SDK = r"C:\Program Files\Azure Kinect SDK v1.4.1\tools"


class Config(ctypes.Structure):
    _fields_ = [("color_format", ctypes.c_int), ("color_resolution", ctypes.c_int), ("depth_mode", ctypes.c_int),
                ("camera_fps", ctypes.c_int), ("synchronized_images_only", ctypes.c_bool),
                ("depth_delay_off_color_usec", ctypes.c_int32), ("wired_sync_mode", ctypes.c_int),
                ("subordinate_delay_off_master_usec", ctypes.c_uint32), ("disable_streaming_indicator", ctypes.c_bool)]


DEPTH_NFOV_UNBINNED, FPS_30, RES_OFF, FMT_MJPG = 2, 2, 0, 0
P = ctypes.c_void_p


def load():
    os.add_dll_directory(SDK)
    k = ctypes.CDLL(os.path.join(SDK, "k4a.dll"))
    k.k4a_device_get_installed_count.restype = ctypes.c_uint32
    k.k4a_device_open.argtypes = [ctypes.c_uint32, ctypes.POINTER(P)]
    k.k4a_device_close.argtypes = [P]
    k.k4a_device_get_serialnum.argtypes = [P, ctypes.c_char_p, ctypes.POINTER(ctypes.c_size_t)]
    k.k4a_device_start_cameras.argtypes = [P, ctypes.POINTER(Config)]
    k.k4a_device_stop_cameras.argtypes = [P]
    k.k4a_device_get_capture.argtypes = [P, ctypes.POINTER(P), ctypes.c_int32]
    k.k4a_capture_get_depth_image.argtypes = [P]
    k.k4a_capture_get_depth_image.restype = P
    k.k4a_capture_release.argtypes = [P]
    k.k4a_image_get_buffer.argtypes = [P]
    k.k4a_image_get_buffer.restype = ctypes.POINTER(ctypes.c_uint8)
    k.k4a_image_get_width_pixels.argtypes = k.k4a_image_get_height_pixels.argtypes = [P]
    k.k4a_image_get_stride_bytes.argtypes = [P]
    k.k4a_image_release.argtypes = [P]
    return k


def main():
    secs = float(sys.argv[1]) if len(sys.argv) > 1 else 5.0
    out = sys.argv[2] if len(sys.argv) > 2 else None
    k = load()
    n = k.k4a_device_get_installed_count()
    print("Azure Kinect devices:", n)
    if not n:
        print("none: check the USB-C data cable is in a USB 3 port, the power brick is in, and the front light")
        return 1
    dev = P()
    if k.k4a_device_open(0, ctypes.byref(dev)) != 0:
        print("could not open it (in use by another program, e.g. k4aviewer?)")
        return 1
    try:
        size = ctypes.c_size_t(64)
        buf = ctypes.create_string_buffer(64)
        k.k4a_device_get_serialnum(dev, buf, ctypes.byref(size))
        print("serial:", buf.value.decode())
        cfg = Config(FMT_MJPG, RES_OFF, DEPTH_NFOV_UNBINNED, FPS_30, False, 0, 0, 0, False)
        if k.k4a_device_start_cameras(dev, ctypes.byref(cfg)) != 0:
            print("depth camera would not start (USB 2 port? not enough power?)")
            return 1
        frames, last, t0 = 0, None, time.time()
        while time.time() - t0 < secs:
            cap = P()
            if k.k4a_device_get_capture(dev, ctypes.byref(cap), 1000) != 0:
                continue
            img = k.k4a_capture_get_depth_image(cap)
            if img:
                w, h = k.k4a_image_get_width_pixels(img), k.k4a_image_get_height_pixels(img)
                stride = k.k4a_image_get_stride_bytes(img)
                raw = np.ctypeslib.as_array(k.k4a_image_get_buffer(img), shape=(h * stride,))
                last = raw.view(np.uint16).reshape(h, stride // 2)[:, :w].copy()      # millimetres, 0 = no data
                frames += 1
                k.k4a_image_release(img)
            k.k4a_capture_release(cap)
        k.k4a_device_stop_cameras(dev)
        dt = time.time() - t0
        print(f"{frames} depth frames in {dt:.1f} s ({frames / dt:.1f} fps)")
        if last is not None:
            ok = last[last > 0]
            print(f"size {last.shape[1]}x{last.shape[0]}, valid {ok.size / last.size:.0%}, "
                  f"depth {ok.min() / 1000:.2f}..{ok.max() / 1000:.2f} m, median {np.median(ok) / 1000:.2f} m" if ok.size else
                  "no valid depth (lens covered or pointing at nothing within range?)")
            if out:
                from PIL import Image
                v = np.where(last > 0, 255 - np.clip((last.astype(float) - 500) / 5000 * 255, 0, 255), 0).astype(np.uint8)
                Image.fromarray(v).save(out)
                print("saved", out)
    finally:
        k.k4a_device_close(dev)
    return 0


if __name__ == "__main__":
    sys.exit(main())
