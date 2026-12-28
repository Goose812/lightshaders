"""Tap tempo: the beat from somebody tapping along, for rooms without a microphone or timecode (docs/inputs.md, "Tap tempo").

The tempo is a straight line through all taps: the number of the beat against the time, least squares. A pause of N beats counts
as N, so a tap a while later makes the line more exact. While there is a tempo it takes the microphone's place
(audio.Analyzer.follow): the beat is the tapped one, and the levels, kicks, snares and hats are made up on it, since a
microphone that heard nothing, or another beat, would only be in the way. There are no drops.

Times are time.time(), as in audio.py."""

import copy
import math
import threading
from collections import deque

import numpy as np

SLOWEST, FASTEST = 40, 240        # bpm
SCATTER = 0.02                    # s: how unevenly people tap (one standard deviation)
SLACK = 3.5                       # so many times what the scatter explains: a tap further off isn't on the line
BOUNCE = 0.12                     # s: a second tap sooner than this is the same one
PAUSE = 2.5                       # beats without a tap: what follows may be another song
SURE = 3.0                        # as SLACK, for how long a pause may be with its beats counted right for certain
SETTLED = 8                       # taps after a pause that agree with the line: the same song
ENERGY = 0.8                      # how loud the made-up music is, for what listens to the microphone


class Line:
    """Beats against time: the means, and the sums of squares around them, so any number of taps takes no memory."""

    def __init__(self, t):
        self.n, self.k, self.t, self.kk, self.kt = 1, 0.0, t, 0.0, 0.0

    @property
    def period(self):
        return self.kt / self.kk if self.kk else None

    def beat(self, t):
        return self.k + (t - self.t) / self.period

    def error(self, k):
        """How far off beat k a tap may be by chance, one standard deviation, s."""
        return SCATTER * math.sqrt(1 + 1 / self.n + (k - self.k) ** 2 / self.kk)

    def takes(self, t):
        """Is t on a beat?"""
        x = self.beat(t)
        return abs(x - round(x)) * self.period <= SLACK * self.error(round(x))

    def add(self, t):
        """One more tap (they may come out of order). False: with it the tempo is out of range, and nothing is changed."""
        k = float(round(self.beat(t))) if self.kk else math.copysign(1.0, t - self.t)
        n, dk, dt = self.n + 1, k - self.k, t - self.t
        kk, kt = self.kk + dk * dk * self.n / n, self.kt + dk * dt * self.n / n
        more = 0.1 / (n - 1)                                 # s: what the scatter does to a line this short
        if not kk or not 60 / FASTEST - more < kt / kk < 60 / SLOWEST + more:
            return False
        self.n, self.k, self.t, self.kk, self.kt = n, self.k + dk / n, self.t + dt / n, kk, kt
        return True

    def differs(self, other):
        return abs(self.period - other.period) > SLACK * SCATTER * math.sqrt(1 / self.kk + 1 / other.kk)


class Beat:
    """The tapped beat at one moment, and the music made up on it."""

    def __init__(self, x, bpm):
        self.x, self.bpm = x, bpm
        self.f = self.features(ENERGY)

    def features(self, energy):
        """As audio.Analyzer.f: a kick on every beat, a snare on 2 and 4, hats on the eighths."""
        n, ph = int(self.x), self.x % 1
        bass = energy * (0.4 + 0.6 * (1 - ph) ** 2)
        return dict(level_db=-30.0, vol=energy, smooth=energy, bass=bass, mid=energy * 0.5, high=energy * 0.5, centroid=0.45,
                    bands=np.repeat([bass, energy * 0.5], [4, 12]), bpm=self.bpm, beat_phase=ph, beats=n, kicks=n,
                    snares=(n + 1) // 2, hats=int(self.x * 2), drops=0, calm=energy < 0.25)


class Tap:
    def __init__(self):
        self.lock = threading.Lock()
        self.clear()

    def clear(self):
        """Listen again: no taps, no tempo."""
        with self.lock:
            self.line = self.play = None                     # play: (time, beat, period) of the tempo that is on. It outlives a
            self.fresh, self.paused, self.fits = None, False, 0      # line that begins again, until the new one has a tempo
            self.before = None                               # the line before a pause too long to be sure how many beats it was
            self.last = deque(maxlen=8)
            self.times, self.base, self.at = 1.0, None, 0.0  # times: 0.5 half, 2 double

    # -- tapping
    def tap(self, t):
        """A tap at t. True if there is a new tempo with it, not only a more exact one."""
        with self.lock:
            if any(abs(t - x) < BOUNCE for x in self.last):
                return False
            gap = t - self.last[-1] if self.last else 0.0
            self.last.append(t)
            a = self.line
            if a is None or a.n < 2:
                if a is None or not a.add(t):
                    self.line = Line(t)
                    return False
                return self._begin(a)
            # Taps that don't fit, and the ones after a pause, are also a line of their own. It takes over when it is another
            # tempo or another beat for certain; a single tap that went wrong changes nothing.
            old = copy.copy(a)
            on = a.takes(t)
            if on and not a.add(t):
                on = False
            self.fits = self.fits + 1 if on else 0
            b = self.fresh                                   # (a pause: by its own pace, or a much slower song would never begin)
            pause = gap > PAUSE * (a if b is None or b.n < 2 else b).period
            if b is None and (pause or not on) or b is not None and b.n > 1 and pause:
                self.fresh, self.paused = Line(t), pause
                if pause and self.before is None and SURE * old.error(old.beat(t)) > old.period / 2:
                    self.before = old
            elif b is not None and (b.n > 1 and not b.takes(t) or not b.add(t)):
                self.fresh = Line(t)
            b = self.fresh
            if b is not None and b.n > 1 and (not on or self.paused and b.differs(a) and (b.n > 3 or b.period < PAUSE * a.period)):
                self.line, self.fresh, self.before = b, None, None
                return self._begin(b)
            if b is not None and b.n >= SETTLED and self.before is not None:
                # the same song, but the pause may have been counted wrong: the tempo is what the taps on both sides of it say
                c = self.before
                b.k += round(a.beat(t) - b.beat(t))
                b.n, b.kk, b.kt = b.n + c.n, b.kk + c.kk, b.kt + c.kt
                self.line = a = b
                self.fresh = b = self.before = None
            if b is not None and (b.n >= SETTLED or not self.paused and self.fits > 1):
                self.fresh = self.before = None
            self._use(a)
            return False

    def _begin(self, line):
        self.times, self.base = 1.0, None
        self._use(line)
        return True

    def _use(self, line):
        self.play = line.t, line.k, min(60 / SLOWEST, max(60 / FASTEST, line.period))

    def scale(self, by):
        """Half (0.5) or double (2) the tempo. ValueError says why not."""
        with self.lock:
            if self.play is None:
                raise ValueError("There is no tapped tempo yet: tap at least twice.")
            if not self._may(by):
                raise ValueError(f"The tempo must stay between {SLOWEST} and {FASTEST} beats a minute.")
            self.times, self.base = self.times * by, None

    def _may(self, by):
        return SLOWEST - 1e-6 <= 60 / self.play[2] * self.times * by <= FASTEST + 1e-6

    # -- the beat
    def beat(self, now, lead=0.0):
        """The Beat now (the render thread, once a frame), or None without a tempo. lead: as audio.Analyzer.lead."""
        with self.lock:
            if self.play is None:
                return None
            t, k, period = self.play
            one = period / self.times
            x = (k + (now + min(lead, one / 2) - t) / period) * self.times
            # The first tap is the first beat of a bar. A new count never starts ahead of the old: every beat between would come
            # at once. A few beats behind it isn't seen
            if self.base is None:
                self.base = 4 * max(-math.floor(x / 4), math.floor((self.at - 4 - x) / 4))
                self.at = 0.0
            if x + self.base < self.at - 8:                 # (the computer's clock was set back: it goes on in the same bar's time)
                self.base += 4 * math.floor((self.at - x - self.base) / 4)
            self.at = x = max(x + self.base, self.at)        # (a tap that moves the line back holds the beat a moment)
            return Beat(x, 60 / one)

    def live(self):
        """For the page: {"bpm": null without a tempo, "taps", "half", "double": may it be, "again": s in which the next tap is
        counted right for certain, and makes the tempo more exact}."""
        with self.lock:
            a, on = self.line, self.play is not None
            out = {"bpm": round(60 / self.play[2] * self.times, 2) if on else None, "taps": a.n if a else 0,
                   "half": on and self._may(0.5), "double": on and self._may(2), "again": None}
            if on and a.n > 1:
                room = max(0.0, (a.period / 2 / SURE / SCATTER) ** 2 - 1 - 1 / a.n)      # (Line.error under half a beat, SURE times)
                out["again"] = max(0, int(math.sqrt(room * a.kk) * a.period - (self.last[-1] - a.t)))
            return out
