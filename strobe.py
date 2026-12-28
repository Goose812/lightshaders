"""The strobe limit (docs/projects.md, "Strobe limit"): at most N flashes a second reach the lights, whatever makes them.

The engine runs it last, on the picture times the brightness, before the outputs. It counts what comes out: colours as
scenes.to_leds sends them (overdriven ones brought back to 1, then the brightness, then gamma).

What counts as a flash: a signal rises by a step after it fell by one. Five signals are counted, each on its own: red, green, blue,
the brightest of them, and the luminance (0.2126 R + 0.7152 G + 0.0722 B of the light, WCAG's). A step is 10 % of full as the eye
sees it, or 10 % of full light, whichever is less (`seen`). They are counted for each LED, and for the room: the average light of
the strips, so strips that take turns with darkness between them count together. No signal gets more than N rises in any second.
- The first flash after a pause passes in the same frame, and light always gets to go down.
- One that comes too soon is dark until its turn, and is left out if it has ended by then: what comes out is never brighter
  than the picture, and a blackout is black.
- Two rises are at least 1/N s apart, less EARLY: a strobe at the limit isn't slowed by the rounding to whole frames.
- A slow pulse, a slow rainbow and a steady picture come out as they went in.

So red, green and blue that take turns without darkness are each held to N, not the changes between them all together. A slow rise
that ends in a jump is one flash.

It limits what this program draws. WLED's own effects, a fixture's strobe channel and another desk are outside it."""

import numpy as np

from scenes import GAMMA

STEP = 0.1                    # WCAG and ITU-R BT.1702 count from 10 % of full light; the eye's scale is stricter when it is dim
SLACK = 0.001                 # s added to a second (and, for shutters, to 1/N): never one too many by rounding
EARLY = 0.03                  # s: two flashes may be so much closer than 1/N (at most a quarter of it), never more than N in a second
SHOWN = 1.0                   # s: `active` goes on for so long after the last flash held back (a line on a page, not a flicker)
LOW, HIGH, USUAL = 1, 10, 3   # flashes a second

# seen(v): a scale on which a step is STEP everywhere. Up to KNEE the eye's own (v), above it light (v ** GAMMA), where that
# is the stricter: the curve's slope is 1 at KNEE.
KNEE = (1 / GAMMA) ** (1 / (GAMMA - 1))
LIFT = KNEE - KNEE ** GAMMA
G, INV = np.float32(GAMMA), np.float32(1 / GAMMA)


def seen(v, light=None):
    light = v ** G if light is None else light
    return np.where(v <= KNEE, v, light + np.float32(LIFT))


def unseen(u):
    """v again."""
    return np.where(u <= KNEE, u, np.maximum(u - np.float32(LIFT), 0) ** INV)


WEIGHT = np.array([0.2126, 0.7152, 0.0722], np.float32)


def signals(u, light):
    """(n, 5) on the scale of `seen`: the colours, the brightest, the luminance. u: seen, light: (n, 3) both."""
    y = light @ WEIGHT
    return np.concatenate([u, u.max(1, keepdims=True), seen(y ** INV, y)[:, None]], 1)


class _Turns:
    """The rises and falls of a step in n lights' five signals, each on its own."""

    def __init__(self, n, times=None):
        """times: (HIGH, 5), the last rises to start from, the newest first."""
        self.up = np.zeros((n, 5), bool)
        self.ext = np.zeros((n, 5), np.float32)       # the lowest since it fell, the highest since it rose
        self.free = np.full((n, 5), -np.inf)          # when it may rise again
        self.count = np.zeros((n, 5), np.int64)
        self.times = np.full((HIGH, n, 5), -np.inf) if times is None else np.repeat(times[::-1, None], n, 1)    # (a ring)
        self.per = None

    def latest(self):
        """(HIGH, 5): the k-th last rise of any of them, the newest first."""
        k = (self.count[None] - 1 - np.arange(HIGH)[:, None, None]) % HIGH
        return np.take_along_axis(self.times, k, 0).max(1, initial=-np.inf)

    def _next(self, last, nth, per):
        return np.maximum(last + 1 / per - min(EARLY, 0.25 / per), nth + 1 + SLACK)

    def shut(self, now, per):
        """Which signals may not rise by a step now."""
        if per != self.per:
            self.per = per
            last, nth = (np.take_along_axis(self.times, (self.count[None] - k) % HIGH, 0)[0] for k in (1, per))
            self.free = self._next(last, nth, per)
        return ~self.up & (now < self.free)

    def cap(self):                                    # (well under a rise: what is held back leaves no glimmer)
        return self.ext + np.float32(STEP / 2)

    def saw(self, u, now):
        step = np.float32(STEP)
        rise, fall = ~self.up & (u > self.ext + step), self.up & (u < self.ext - step)
        self.up = (self.up | rise) & ~fall
        self.ext = np.where(rise | fall, u, np.where(self.up, np.maximum(self.ext, u), np.minimum(self.ext, u)))
        i, k = np.nonzero(rise)
        if len(i):
            n = self.count[i, k]
            self.times[n % HIGH, i, k] = now
            self.count[i, k] = n = n + 1
            self.free[i, k] = self._next(now, self.times[(n - self.per) % HIGH, i, k], self.per)


class Limiter:
    def __init__(self):
        """Nothing is known of what the lights showed before (the limit was off, WLED had the strips)."""
        self.sizes = self.lights = self.prev = None
        self.room, self.now, self.held = _Turns(1), 0.0, -1e9

    @property
    def active(self):
        """Has a flash been held back within the last SHOWN s?"""
        return self.now - self.held < SHOWN

    def _fit(self, sizes):
        n, times = sum(sizes), self.room.latest()
        if self.lights is not None:
            times = np.maximum(times, self.lights.latest())
        self.sizes, self.lights = sizes, _Turns(n, times)                         # (a new layout gives no flash for free)
        self.prev = np.zeros((n, 3), np.float32)
        self.starts = np.cumsum([0, *sizes[:-1]])
        self.share = np.repeat([1.0 / (len(sizes) * s) for s in sizes], sizes).astype(np.float32)[None, :]

    def _average(self, light):
        """The room's signals: (1, 5)."""
        light = np.clip(self.share @ light, 0.0, 1.0)
        return signals(seen(light ** INV, light), light)

    @staticmethod
    def _part(base, more, most):
        """How much of the rises `more` fits between base and most, 0..1."""
        with np.errstate(divide="ignore", invalid="ignore"):
            return np.clip(np.where(more > 1e-9, (most - base) / more, 1.0), 0.0, 1.0)

    def apply(self, frames, gain, now, per_second):
        """The frames ((n, 3) per strip) with at most per_second flashes a second. gain: the brightness and Night, which count
        as light too (a fader can strobe). now: a clock that never goes back."""
        self.now = now
        keep = [fr for fr in frames if len(fr)]
        if not keep:
            return frames
        sizes = tuple(len(fr) for fr in keep)
        if sizes != self.sizes:
            self._fit(sizes)
        gain, far = np.float32(min(max(gain, 0.0), 1.0)), np.float32(9.0)
        v = np.nan_to_num(np.concatenate(keep).astype(np.float32), nan=0.0, posinf=1.0, neginf=0.0)
        peak = v.max(1, keepdims=True)
        if peak.max() > 1.0:
            v = v / np.maximum(peak, 1.0)             # (as to_leds: overdriven keeps its hue)
        v = np.maximum(v, 0.0) * gain
        light = v ** G
        u = asked = seen(v, light)
        changed = False
        shut = self.lights.shut(now, per_second)
        if shut.any():
            cap = np.where(shut, self.lights.cap(), far)
            low = np.minimum(u, np.minimum(cap[:, :3], cap[:, 3:4]))
            less = low < u
            if less.any():
                u, changed = low, True
                v[less] = unseen(u[less])
                light[less] = v[less] ** G
            r = np.nonzero(shut[:, 4])[0]             # the luminance: the colours that rise share what it may still rise
            most = unseen(cap[r, 4]) ** G
            over = light[r] @ WEIGHT > most
            if over.any():
                r, changed = r[over], True
                low = np.minimum(light[r], self.prev[r])
                more = light[r] - low
                light[r] = low + more * self._part(low @ WEIGHT, more @ WEIGHT, most[over])[:, None]
                v[r] = light[r] ** INV
                u = u.copy()
                u[r] = seen(v[r], light[r])
        at = self._average(light)
        shut = self.room.shut(now, per_second)
        if shut.any():                                # the rises share what the room may still rise
            cap = unseen(np.where(shut, self.room.cap(), far)) ** G
            low = np.minimum(light, self.prev)
            base, more = self.share @ low, self.share @ (light - low)
            k = min(float(self._part(base, more, np.minimum(cap[:, :3], cap[:, 3:4])).min()),
                    float(self._part(base @ WEIGHT, more @ WEIGHT, cap[:, 4]).min()))
            if k < 1.0:
                light, changed = low + (light - low) * np.float32(k), True
                v = light ** INV
                u = seen(v, light)
                at = self._average(light)
        self.lights.saw(signals(u, light), now)
        self.room.saw(at, now)
        self.prev = light
        if not changed:
            return frames
        if (asked - u).max() > STEP:
            self.held = now
        rows = iter(np.split(v / gain, self.starts[1:]))
        return [next(rows).astype(float) if len(fr) else fr for fr in frames]
