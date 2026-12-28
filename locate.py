"""Locate (docs/projects.md, "Locate"): one strip of the project on the lights, or some of its LEDs, shows a steady lime
at LEVEL for FOR seconds, and every other LED of the project shows DIM of what it would show, so you can see which
strip is where. It fades in and out over FADE; no blinking, no pulse. A DMX fixture shows FULL instead: lime at LEVEL
is a few steps of a dimmer, which a halogen lamp doesn't show at all and nobody sees under work lights.

The engine draws it over the look and before Night, brightness and the outputs (so Calm, the limiter and the power
budgets still apply, and WLED, Art-Net/sACN devices, DMX fixtures and the live 3D view all show it). Frames here are
the engine's perceptual floats (0..1 per channel, gamma comes later in to_leds); the simulated preview's samples are
the same values times 255."""

import numpy as np

FOR = 20.0                                       # s: a locate lasts this long; another call renews it
FADE = 0.3                                       # s: in and out
LEVEL = 0.4                                      # the located LEDs: lime at this level
DIM = 0.15                                       # every other LED: this share of what it would show
LIME = np.array([198, 255, 61], float) / 255     # the site's lime (#c6ff3d)
FULL = np.ones(3)                                # a DMX fixture: every lamp it has, or the open slot of its colour wheel


def light(fixture):
    """What a device with that "fixture" (None: LEDs) shows while it is located, 0..1 per colour."""
    return LIME * LEVEL if fixture is None else FULL


def can_light(fixture):
    """Does the profile of a device's "fixture" have a channel that its light goes through? (Not one that has yet to be chosen.)"""
    import outputs
    return fixture is None or any(
        (k.split(":")[-1] in outputs.LEVELS) if isinstance(k, str) else isinstance(k, dict) and k.get("attr") in ("dimmer", "shutter")
        for k in fixture.get("channels") or ("dimmer",))


class Refused(Exception):
    """Locate can't run now (the project isn't on the lights, Night, the lights are off): a 409 with the reason."""


def _int(v, what, lo, hi):
    if isinstance(v, bool) or not isinstance(v, (int, float)) or v != v or v in (float("inf"), float("-inf")) \
            or int(v) != v:
        raise ValueError(f"{what} must be a whole number.")
    v = int(v)
    if not lo <= v <= hi:
        raise ValueError(f"{what} must be {lo} to {hi}.")
    return v


def clean(body):
    """POST /api/locate's body -> (project, mac, output, from or None, to or None). ValueError (readable) if wrong."""
    pid, mac = body.get("project"), body.get("mac")
    if not isinstance(pid, str) or not pid:
        raise ValueError("Say which project: {\"project\": id}.")
    if not isinstance(mac, str) or not mac or len(mac) > 64:
        raise ValueError("Say which device: {\"mac\": ...}.")
    output = _int(body.get("output"), "output", 1, 4096) if body.get("output") is not None else None
    if output is None:
        raise ValueError("Say which strip of the device: {\"output\": 1, ...} (1 is the first).")
    frm = _int(body["from"], "from", 0, 10 ** 6) if body.get("from") is not None else None
    to = _int(body["to"], "to", 1, 10 ** 6) if body.get("to") is not None else None
    return pid, mac, output, frm, to


def where(layout, mac, output, frm=None, to=None):
    """(strip index in show order, from, to, the strip's LED count) for that strip of the layout ([(mac, ip, online,
    strips)] or [{"mac", "strips"}]). from/to: LED indexes, to not included; None: the whole strip. ValueError if the
    project has no such strip or LEDs."""
    k = 0
    for d in layout:
        m, strips = (d["mac"], d["strips"]) if isinstance(d, dict) else (d[0], d[3])
        if m == mac:
            if not 1 <= output <= len(strips):
                raise ValueError(f"That device has {len(strips)} strip{'s' if len(strips) != 1 else ''}, not {output}.")
            n = int(strips[output - 1])
            a = 0 if frm is None else frm
            b = n if to is None else to
            if not 0 <= a < b <= n:
                raise ValueError(f"from and to must lie within the strip's {n} LEDs (0 to {n}, from before to).")
            return k + output - 1, a, b, n
        k += len(strips)
    raise ValueError("The project on the lights has no such device.")


def overlay(frames, strip, frm, to, k, show=LIME * LEVEL):
    """New frames: the located LEDs blend to show (light()), every other LED to DIM of itself, by k (0..1)."""
    keep = 1.0 - (1.0 - DIM) * k
    out = [np.asarray(f, float) * keep for f in frames]
    if 0 <= strip < len(out):
        f = out[strip]
        src = np.asarray(frames[strip], float)[frm:to]
        f[frm:to] = src * (1.0 - k) + show * k
    return out


def overlay_samples(tubes, sizes, strip, frm, to, k, show=LIME * LEVEL):
    """The same on a simulated preview: tubes = hex RGB per strip, evenly sampled (sim.FRAME_SAMPLES), sizes = LED
    counts. A sample shows LED round(j * (n - 1) / (m - 1)), as sim.py samples."""
    out = list(tubes)
    keep = 1.0 - (1.0 - DIM) * k
    for i, (hx, n) in enumerate(zip(tubes, sizes)):
        if not isinstance(hx, str) or not hx:
            continue
        px = np.frombuffer(bytes.fromhex(hx), np.uint8).reshape(-1, 3).astype(float)
        new = px * keep
        if i == strip:
            m = len(px)
            led = np.round(np.arange(m) * (n - 1) / (m - 1)).astype(int) if m > 1 and n > 1 else np.zeros(m, int)
            sel = (led >= frm) & (led < to)
            new[sel] = px[sel] * (1.0 - k) + show * 255 * k
        out[i] = np.clip(new + 0.5, 0, 255).astype(np.uint8).tobytes().hex()
    return out
