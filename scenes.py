"""Hand-made light scenes for the tangled ceiling strips.

Each scene draws one strip into a float RGB buffer in perceptual units
(0..1, before LED gamma). The strips hang in waves, so position along a strip
only matters locally: scenes are built from things that look good anywhere -
blooms, comets, sparks, embers, slow colour fields - never bars or meters.

Everything random is seeded from the song, so a song always gets the same
"fingerprint" (blob sizes, speeds, how many blooms per beat, noise shapes...).
"""

import contextlib
import threading

import numpy as np

GAMMA = 2.2
WHITE = np.ones(3)


def smoothstep(x):
    x = np.clip(x, 0.0, 1.0)
    return x * x * (3 - 2 * x)


def gauss(x, c, w):
    return np.exp(-0.5 * ((x - c) / w) ** 2)


def mix(a, b, k):
    return a * (1 - k) + b * k


class Noise:
    """Cheap smooth 1D noise: a few sines with song-specific frequencies and phases."""

    def __init__(self, rng, scale=1.0, octaves=4):
        self.k = rng.uniform(0.008, 0.05, octaves) * scale              # rad / LED
        self.w = rng.uniform(0.15, 0.6, octaves) * rng.choice([-1, 1], octaves)   # rad / s
        self.p = rng.uniform(0, 2 * np.pi, octaves)
        self.a = 1 / np.arange(1, octaves + 1)

    def __call__(self, x, t):
        v = (np.sin(np.outer(x, self.k) + self.w * t + self.p) * self.a).sum(1) / self.a.sum()
        return 0.5 + 0.5 * v


class Sparkles:
    """Pixels that flash and fade: hi-hat glitter, raindrops, confetti, snow."""

    def __init__(self, n, rng, decay):
        self.buf = np.zeros((n, 3))
        self.rng, self.decay = rng, decay

    def add(self, k, color, amp=1.0, spread=False):
        if k <= 0:
            return
        n = len(self.buf)
        idx = self.rng.integers(0, n, k)
        col = np.broadcast_to(np.asarray(color, float), (k, 3)) * amp
        self.buf[idx] = np.maximum(self.buf[idx], col)
        if spread:
            for d in (-1, 1):
                j = np.clip(idx + d, 0, n - 1)
                self.buf[j] = np.maximum(self.buf[j], col * 0.35)

    def step(self, dt):
        self.buf *= np.exp(-dt * self.decay)
        return self.buf


class Lightning:
    """Jagged, flickering flashes over a random stretch of strip."""

    def __init__(self, n, rng, color):
        self.n, self.rng, self.color = n, rng, color
        self.bolts = []

    def strike(self, length=None):
        L = int(min(length or self.rng.integers(15, 70), self.n))
        start = int(self.rng.integers(0, self.n - L + 1))
        self.bolts.append([start, L, 0.0, self.rng.uniform(0.12, 0.28), self.rng.uniform(0.3, 1, L) ** 2])

    def apply(self, out, dt):
        alive = []
        for b in self.bolts:
            start, L, age, life, jag = b
            b[2] = age = age + dt
            if age >= life:
                continue
            if self.rng.random() < 0.7:                  # flicker on/off
                out[start:start + L] += (jag * (1 - age / life))[:, None] * self.color
            alive.append(b)
        self.bolts = alive


class Scene:
    def __init__(self, n, look, rng):
        self.n, self.look, self.rng = n, look, rng
        self.x = np.arange(n, dtype=float)
        self.pal = look["palette"]
        self.colors = self.pal.colors
        self.bg = look["background"]
        self.density = look["density"]
        self.beat_i = int(rng.integers(0, 8))
        self.clock = 0.0

    def color(self, i):
        return self.colors[i % len(self.colors)]

    def rand_color(self):
        return self.colors[self.rng.integers(len(self.colors))]

    @staticmethod
    def tempo(f):
        return (f["bpm"] or 110) / 120

    def poisson(self, rate, dt):
        return int(self.rng.poisson(max(rate, 0) * dt))


# ---------------------------------------------------------------- scenes ----
class Aurora(Scene):
    """Slow flowing curtains of album colour; high notes leave twinkling stars."""

    def __init__(self, n, look, rng):
        super().__init__(n, look, rng)
        self.hue = Noise(rng, rng.uniform(0.5, 1.2))
        self.lum = Noise(rng, rng.uniform(0.8, 2.0))
        self.swell = 0.0
        self.stars = Sparkles(n, rng, 2.0)
        self.star_col = mix(WHITE, self.pal.accent, 0.3)

    def render(self, dt, f, ev, prog):
        self.clock += dt * (0.4 + 0.6 * self.tempo(f)) * (0.6 + 0.8 * f["smooth"])
        col = self.pal(self.hue(self.x, self.clock) * 1.6 + prog * 0.35 + 0.1 * f["centroid"])
        lum = smoothstep((self.lum(self.x, self.clock * 1.3) - 0.25) * 1.8)
        if ev["beat"]:
            self.swell = 0.3
        self.swell *= np.exp(-dt * 2.5)
        level = (0.22 + 0.6 * f["smooth"]) * self.bg * (1 + self.swell)
        out = col * (lum * level)[:, None]
        self.stars.add(self.poisson(f["high"] * 50 * self.density, dt), self.star_col)
        return out + self.stars.step(dt) ** 2


class Fireflies(Scene):
    """Soft glowing dots that drift, swell and fade; the beat calls out brighter ones."""

    def __init__(self, n, look, rng):
        super().__init__(n, look, rng)
        self.flies = []
        self.sparks = Sparkles(n, rng, 7.0)
        self.drift = rng.uniform(1.0, 3.0)

    def spawn(self, strong=False):
        r = self.rng
        self.flies.append([r.uniform(0, self.n), r.uniform(-self.drift, self.drift), 0.0,
                           r.uniform(0.8, 1.6) if strong else r.uniform(1.5, 4.0),
                           self.rand_color(), r.uniform(1.0, 2.6),
                           1.0 if strong else r.uniform(0.5, 0.85)])

    def render(self, dt, f, ev, prog):
        for _ in range(self.poisson((1.0 + 9 * f["smooth"]) * self.density, dt)):
            self.spawn()
        for _ in range(ev["beat"]):
            self.spawn(strong=True)
        out = np.tile(self.pal(prog) * 0.12 * self.bg * (0.4 + f["smooth"]), (self.n, 1))
        alive = []
        for fl in self.flies:
            pos, vel, age, life, col, w, amp = fl
            age += dt
            if age >= life:
                continue
            fl[0], fl[2] = pos + vel * dt, age
            out += gauss(self.x, fl[0], w)[:, None] * col * (np.sin(np.pi * age / life) ** 2 * amp)
            alive.append(fl)
        self.flies = alive[-80:]
        self.sparks.add(ev["hat"], mix(WHITE, self.pal.accent, 0.4), 0.6)
        return out + self.sparks.step(dt)


class Bloom(Scene):
    """Every beat, rings of the next album colour bloom outwards from a few spots."""

    def __init__(self, n, look, rng):
        super().__init__(n, look, rng)
        self.field = Noise(rng, 0.7)
        self.blooms = []
        self.per_beat = int(rng.integers(1, 4))
        self.speed_k = rng.uniform(22, 38)
        self.glitter = Sparkles(n, rng, 9.0)

    def spawn(self, f, color, big=False):
        t = self.tempo(f)
        self.blooms.append([self.rng.uniform(0, self.n), 0.0,
                            self.rng.uniform(0.9, 1.6) / t * (1.6 if big else 1.0),
                            self.speed_k * t * (1.6 if big else 1.0), color, 0.55 + 0.7 * f["bass"]])

    def render(self, dt, f, ev, prog):
        self.clock += dt * 0.5 * self.tempo(f)
        if ev["beat"]:
            self.beat_i += 1
            for _ in range(self.per_beat if not f["calm"] else 1):
                self.spawn(f, self.color(self.beat_i))
        for _ in range(8 * ev["drop"]):
            self.spawn(f, self.rand_color(), big=True)
        breathe = 0.5 + 0.5 * np.cos(2 * np.pi * f["beat_phase"])
        out = self.pal(self.field(self.x, self.clock) * 1.4 + prog * 0.35) \
            * ((0.10 + 0.10 * breathe) * self.bg * (0.5 + f["smooth"]))
        alive = []
        for b in self.blooms:
            c, age, life, speed, col, amp = b
            age += dt
            if age >= life:
                continue
            b[1] = age
            r, k = speed * age, age / life
            w = 1.2 + 3.5 * k
            ring = gauss(self.x, c - r, w) + gauss(self.x, c + r, w)
            inner = np.clip(1 - np.abs(self.x - c) / max(r, 1.0), 0, 1) * 0.2
            core = gauss(self.x, c, 1.5) * np.exp(-age * 14)            # white flash at birth
            out += (ring + inner)[:, None] * col * ((1 - k) ** 2 * amp) + core[:, None] * 0.8
            alive.append(b)
        self.blooms = alive[-40:]
        self.glitter.add(ev["hat"] * 2, mix(WHITE, self.pal.accent, 0.3), 0.7)
        return out + self.glitter.step(dt)


class Comets(Scene):
    """Comets shoot off on the beat over a background that pumps like a sidechain;
    a drop flashes the whole ceiling and fires a swarm."""

    def __init__(self, n, look, rng):
        super().__init__(n, look, rng)
        self.field = Noise(rng, 0.6)
        self.trail = np.zeros((n, 3))
        self.comets = []
        self.decay = rng.uniform(5, 9)
        self.speed_k = rng.uniform(50, 110)
        self.per_beat = int(rng.integers(1, 3))
        self.flash = 0.0

    def spawn(self, f, color=None, fast=1.0):
        self.comets.append([self.rng.uniform(0, self.n),
                            self.speed_k * self.tempo(f) * fast * self.rng.choice([-1, 1]),
                            0.0, self.rng.uniform(0.8, 1.6),
                            color if color is not None else self.color(self.beat_i)])

    def render(self, dt, f, ev, prog):
        calm = f["calm"]
        self.clock += dt * 0.3
        self.trail *= np.exp(-dt * self.decay * (0.6 if calm else 1.0))
        if ev["beat"]:
            self.beat_i += 1
            if not (calm and self.beat_i % 2):
                for _ in range(self.per_beat):
                    self.spawn(f, fast=0.6 if calm else 1.0)
        if ev["snare"] and not calm:
            self.spawn(f, self.pal.accent, fast=1.4)
        if ev["drop"]:
            self.flash = 1.0
            for _ in range(10):
                self.spawn(f, self.rand_color(), fast=1.5)
        heads = np.zeros((self.n, 3))
        alive = []
        for cm in self.comets:
            pos, vel, age, life, col = cm
            age += dt
            new = pos + vel * dt
            if age >= life or not (-5 < new < self.n + 5):
                continue
            amp = 1 - (age / life) ** 3
            steps = int(min(abs(new - pos) + 1, 12))
            for s in np.linspace(pos, new, steps):              # no gaps in fast trails
                lo, hi = max(0, int(s) - 3), min(self.n, int(s) + 4)
                self.trail[lo:hi] = np.maximum(self.trail[lo:hi],
                                               gauss(self.x[lo:hi], s, 1.1)[:, None] * col * amp)
            heads += gauss(self.x, new, 0.8)[:, None] * (0.6 * amp)
            cm[0], cm[2] = new, age
            alive.append(cm)
        self.comets = alive[-30:]
        pump = f["beat_phase"] ** 1.6
        wash = self.pal(self.field(self.x, self.clock) + prog * 0.35) \
            * ((0.06 + 0.22 * pump) * self.bg * (0.4 + f["smooth"]))
        out = wash + self.trail + heads
        if self.flash > 0.01:
            out += mix(WHITE, self.pal.accent, 0.6) * self.flash
            self.flash *= np.exp(-dt * 5)
        return out


class Embers(Scene):
    """A smouldering bed of embers in the cover's colours; snares crack lightning."""

    def __init__(self, n, look, rng):
        super().__init__(n, look, rng)
        self.noise = Noise(rng, rng.uniform(2.0, 3.5))
        self.flick = rng.random(n)
        # Two-tone fire from the cover: smoulder in one colour, flare in another.
        cool, hot = self.colors[0], self.colors[1 % len(self.colors)]
        stops = [np.zeros(3), cool * 0.5, hot, mix(hot, WHITE, 0.6)]
        pos = [0.0, 0.35, 0.75, 1.0]
        g = np.linspace(0, 1, 256)
        self.heat_lut = np.stack([np.interp(g, pos, [s[c] for s in stops]) for c in range(3)], 1)
        self.bolts = Lightning(n, rng, mix(WHITE, self.pal.accent, 0.25))

    def render(self, dt, f, ev, prog):
        self.clock += dt * (0.8 + 1.2 * f["smooth"]) * self.tempo(f)
        base = self.noise(self.x, self.clock * 2.0)
        self.flick += (self.rng.random(self.n) - self.flick) * min(1.0, dt * 12)
        heat = base ** 2.2 * (0.35 + 0.75 * f["smooth"]) * (0.6 + 0.6 * self.flick) + 0.3 * f["bass"] * base
        heat = np.clip(heat * self.bg, 0, 1)
        out = self.heat_lut[(heat * 255).astype(int)] * 0.75
        for _ in range(ev["snare"] + (ev["kick"] if f["bass"] > 0.8 else 0)):
            self.bolts.strike()
        for _ in range(4 * ev["drop"]):
            self.bolts.strike(int(self.rng.integers(80, 200)))
        self.bolts.apply(out, dt)
        return out


class Rain(Scene):
    """Deep pools of colour swell with the bass, hi-hats fall as drops, kicks splash."""

    def __init__(self, n, look, rng):
        super().__init__(n, look, rng)
        k = int(rng.integers(3, 6))
        self.pools = [(rng.uniform(0, n), rng.uniform(15, 35), rng.uniform(0.05, 0.2), rng.uniform(0, 6))
                      for _ in range(k)]
        self.drops = Sparkles(n, rng, 5.0)
        self.splashes = []

    def render(self, dt, f, ev, prog):
        self.clock += dt
        out = np.zeros((self.n, 3))
        level = 0.18 * self.bg + 0.6 * f["bass"] ** 1.5
        for i, (c, w, drift, ph) in enumerate(self.pools):
            centre = c + 25 * np.sin(self.clock * drift + ph)
            out += gauss(self.x, centre, w)[:, None] * self.color(i + int(prog * 4)) * level
        self.drops.add(ev["hat"] * 2, mix(WHITE, self.pal.accent, 0.5), 0.9, spread=True)
        for _ in range(ev["kick"]):
            self.splashes.append([self.rng.uniform(0, self.n), 0.0, 0.55, 40 * self.tempo(f), self.rand_color()])
        alive = []
        for s in self.splashes:
            c, age, life, speed, col = s
            age += dt
            if age >= life:
                continue
            s[1] = age
            r, k = speed * age, age / life
            out += (gauss(self.x, c - r, 1.0) + gauss(self.x, c + r, 1.0))[:, None] * col * (1 - k) ** 2
            alive.append(s)
        self.splashes = alive[-30:]
        return out + self.drops.step(dt)


class Confetti(Scene):
    """Album-coloured confetti twinkles with the music; every beat throws a handful."""

    def __init__(self, n, look, rng):
        super().__init__(n, look, rng)
        self.bits = Sparkles(n, rng, rng.uniform(2.8, 4.5))

    def render(self, dt, f, ev, prog):
        k = self.poisson((8 + 70 * f["smooth"]) * self.density, dt) + 18 * ev["beat"] + 160 * ev["drop"]
        if k:
            cols = self.colors[self.rng.integers(0, len(self.colors), k)] * self.rng.uniform(0.6, 1.0, (k, 1))
            self.bits.add(k, cols, spread=True)
        self.beat_i += ev["beat"]
        pulse = self.color(self.beat_i) * (0.25 * (1 - f["beat_phase"]) ** 2 * self.bg)
        return self.bits.step(dt) + pulse


class Glow(Scene):
    """Calm: the chosen colours as soft pools that drift slowly and breathe gently."""

    def __init__(self, n, look, rng):
        super().__init__(n, look, rng)
        self.field = Noise(rng, rng.uniform(0.3, 0.7))
        self.breath = Noise(rng, 0.5)

    def render(self, dt, f, ev, prog):
        self.clock += dt * (0.1 + 0.25 * self.tempo(f))
        col = self.pal(self.field(self.x, self.clock) * 1.2)
        level = (0.65 + 0.35 * f["smooth"]) * (0.75 + 0.25 * self.breath(self.x, self.clock * 0.7))
        return col * level[:, None]


SCENES = {"aurora": Aurora, "fireflies": Fireflies, "bloom": Bloom, "comets": Comets,
          "embers": Embers, "rain": Rain, "confetti": Confetti, "glow": Glow}

# For the control UI: name, one-line description, mood tags.
SCENE_INFO = {
    "glow":      ("Glow", "Soft pools of colour that drift and breathe", ["calm"]),
    "aurora":    ("Aurora", "Flowing curtains of colour with twinkling stars", ["calm", "dreamy"]),
    "fireflies": ("Fireflies", "Glowing dots that drift, swell and fade", ["calm", "cozy"]),
    "bloom":     ("Bloom", "Rings of colour bloom out on every beat", ["groovy"]),
    "rain":      ("Rain", "Pools swell with the bass, drops fall on the hi-hats", ["moody"]),
    "embers":    ("Embers", "Smouldering two-tone fire with lightning cracks", ["cozy", "intense"]),
    "confetti":  ("Confetti", "Colourful twinkles, a handful thrown every beat", ["fun"]),
    "comets":    ("Comets", "Comets shoot off on the beat, drops flash the whole room", ["party", "intense"]),
}

# Where the LEDs hang (set by the engine from mapping/layout.json): one (n, 3) array per strip in show
# order, and the room's bounds. Spatial scenes (spatial.py) use it; the rest don't need it.
# "groups" (optional, None = the project has no groups): {group_id: [mask or None, ...]}, one entry per strip
# in show order; a mask is a float array of that strip's LED count, 1.0 for LEDs in the group, 0.0 elsewhere,
# and None means no LED of that strip is in it. The node graph's Group node and Output `group` read it.
ROOM = {"positions": None, "bounds": None, "groups": None, "fixtures": None}   # fixtures: per strip, a fixture's?
_LOCAL = threading.local()


def room():
    """The room the scenes being built on this thread hang in: ROOM (the lights), or another project's room
    while the simulator builds a preview for it (using_room), without touching what the lights use."""
    return getattr(_LOCAL, "room", None) or ROOM


@contextlib.contextmanager
def using_room(positions, groups=None, fixtures=None):
    """Build scenes on this thread for another layout: per-strip (n, 3) arrays (simulator previews), and
    optionally that project's group masks (same shape as ROOM["groups"]; None = no groups) and which strips are
    fixtures' (ROOM["fixtures"]; None: not known, see Show._pools)."""
    allp = np.vstack(positions) if positions else None
    old = getattr(_LOCAL, "room", None)
    _LOCAL.room = {"positions": positions or None, "bounds": (allp.min(0), allp.max(0)) if allp is not None else None,
                   "groups": groups or None, "fixtures": fixtures}
    try:
        yield
    finally:
        _LOCAL.room = old

from spatial import SPATIAL, SPATIAL_INFO  # noqa: E402  (spatial imports Scene etc. from here)
SCENES.update(SPATIAL)
SCENE_INFO.update(SPATIAL_INFO)


# -------------------------------------------------------------- overlays ----
class Stars:
    """Title mentions night/stars/dreams: cool white stars twinkle over everything."""

    def __init__(self, n, look, rng):
        k = max(4, n // 60)
        self.n, self.rng = n, rng
        self.idx = rng.integers(0, n, k)
        self.ph = rng.uniform(0, 2 * np.pi, k)
        self.sp = rng.uniform(0.6, 1.8, k)
        self.t = 0.0
        self.col = np.array([0.75, 0.82, 1.0])

    def apply(self, out, dt, f, ev):
        self.t += dt
        out[self.idx] += ((0.5 + 0.5 * np.sin(self.ph + self.sp * self.t)) ** 4 * 0.55)[:, None] * self.col
        if self.rng.random() < dt * 0.5:
            self.idx[self.rng.integers(len(self.idx))] = self.rng.integers(self.n)


class Heartbeat:
    """Title mentions love: the whole ceiling beats lub-dub in rose with the music."""

    def __init__(self, n, look, rng):
        self.col = mix(np.array([1.0, 0.1, 0.3]), look["palette"].accent, 0.3)

    def apply(self, out, dt, f, ev):
        p = f["beat_phase"]
        pulse = np.exp(-0.5 * (p / 0.05) ** 2) + np.exp(-0.5 * ((p - 1) / 0.05) ** 2) \
            + 0.65 * np.exp(-0.5 * ((p - 0.22) / 0.05) ** 2)
        out += self.col * (0.28 * pulse * (0.4 + f["smooth"]))


class Glitter:
    """Title mentions sun/gold (warm glitter on hi-hats) or snow/ice (slow icy flakes)."""

    def __init__(self, n, look, rng, color, decay, base_rate, per_hat):
        self.sp = Sparkles(n, rng, decay)
        self.rng, self.color, self.base_rate, self.per_hat = rng, np.array(color), base_rate, per_hat

    def apply(self, out, dt, f, ev):
        self.sp.add(int(self.rng.poisson(self.base_rate * dt)) + self.per_hat * ev["hat"], self.color, 0.8)
        out += self.sp.step(dt)


class Storm:
    """Title mentions storms/thunder: lightning on drops and heavy kicks."""

    def __init__(self, n, look, rng):
        self.rng = rng
        self.bolts = Lightning(n, rng, np.array([0.8, 0.85, 1.0]))
        self.last = 0.0
        self.t = 0.0

    def apply(self, out, dt, f, ev):
        self.t += dt
        if ev["kick"] and f["bass"] > 0.85 and self.t - self.last > 1.5:
            self.last = self.t
            self.bolts.strike()
        for _ in range(3 * ev["drop"]):
            self.bolts.strike(int(self.rng.integers(60, 160)))
        self.bolts.apply(out, dt)


OVERLAYS = {
    "stars": Stars,
    "love": Heartbeat,
    "sun": lambda n, look, rng: Glitter(n, look, rng, (1.0, 0.72, 0.25), 6.0, 3.0, 2),
    "snow": lambda n, look, rng: Glitter(n, look, rng, (0.75, 0.88, 1.0), 1.2, 6.0, 0),
    "storm": Storm,
}
TINTS = {"sun": np.array([1.08, 0.95, 0.78]), "snow": np.array([0.85, 0.95, 1.12])}
VINTAGE = np.array([1.0, 0.82, 0.58])

# Calm mode (the default): music sync without strobes and flashes. The lively scenes become their
# calm cousins, lightning and heartbeat overlays go, and drops/snares stop flashing the ceiling;
# the beat and the music's energy still move everything.
# calm mode swaps these for gentler ones (and Music sync only picks calm FX from the pool)
CALM_SCENES = {"comets": "aurora", "confetti": "fireflies", "bloom": "fireflies", "embers": "glow", "rain": "glow"}
# (the spatial scenes are calm-safe: soft edges, ~1 m/s at most, and ~60 % speed in calm - see spatial.py)
FLASHY_MOTIFS = {"storm", "love", "sun"}          # lightning, a pulsing ceiling, glitter on the hi-hats


def calm_look(look):
    return {**look, "scene": CALM_SCENES.get(look["scene"], look["scene"]),
            "motifs": [m for m in look["motifs"] if m not in FLASHY_MOTIFS], "calm": True}


# ------------------------------------------------------------------ pools ----
# Many fixtures (DMX fixtures are strips of one LED each, bars a few dozen) cost a scene each per frame, mostly in
# Python, not in the LEDs. A Show made with pool=True draws the fixtures' strips of a scene that allows it as one
# scene over all their LEDs. Every strip still gets exactly the bytes it would get alone (tests/test_pool.py
# checks it scene by scene): only scenes that work LED by LED, from values every strip has alike, are pooled.
# Which strips: room()["fixtures"] (the engine sets it: a fixture's strip, whatever its length; pixel strips, the
# office's among them, never); where that isn't known (a preview of another room), strips under POOL_LEDS.
POOL_LEDS = 32                                            # (the office's strips have 385 LEDs or more)


class _PoolNoise:
    """Noise of several strips at once: each LED with its own strip's frequencies and phases."""

    def __init__(self, noises, counts):
        self.k, self.w, self.p = (np.repeat(np.stack([getattr(z, a) for z in noises]), counts, axis=0)
                                  for a in ("k", "w", "p"))
        self.a = noises[0].a

    def __call__(self, x, t):
        v = (np.sin(x[:, None] * self.k + self.w * t + self.p) * self.a).sum(1) / self.a.sum()
        return 0.5 + 0.5 * v


class _PooledGlow:
    """Glow over several short strips (as Glow.render, LED by LED)."""

    def __init__(self, parts):
        first, counts = parts[0], [sc.n for sc in parts]
        self.n, self.x = sum(counts), np.concatenate([sc.x for sc in parts])
        self.field = _PoolNoise([sc.field for sc in parts], counts)
        self.breath = _PoolNoise([sc.breath for sc in parts], counts)
        self.pal, self.clock, self.tempo = first.pal, first.clock, first.tempo

    def render(self, dt, f, ev, prog):
        self.clock += dt * (0.1 + 0.25 * self.tempo(f))
        col = self.pal(self.field(self.x, self.clock) * 1.2)
        level = (0.65 + 0.35 * f["smooth"]) * (0.75 + 0.25 * self.breath(self.x, self.clock * 0.7))
        return col * level[:, None]


class _PooledAurora:
    """Aurora over several short strips: the curtains LED by LED; the stars from each strip's own generator, in
    its own order, as Aurora.render and Sparkles do."""

    def __init__(self, parts):
        first, counts = parts[0], [sc.n for sc in parts]
        self.n, self.x = sum(counts), np.concatenate([sc.x for sc in parts])
        self.hue = _PoolNoise([sc.hue for sc in parts], counts)
        self.lum = _PoolNoise([sc.lum for sc in parts], counts)
        self.pal, self.clock, self.tempo, self.swell = first.pal, first.clock, first.tempo, first.swell
        self.bg, self.density, self.star_col = first.bg, first.density, first.star_col
        self.decay = first.stars.decay
        self.buf = np.zeros((self.n, 3))
        self.rngs = [sc.rng for sc in parts]
        self.sizes = counts
        self.offs = np.cumsum([0] + counts[:-1]).tolist()

    def render(self, dt, f, ev, prog):
        self.clock += dt * (0.4 + 0.6 * self.tempo(f)) * (0.6 + 0.8 * f["smooth"])
        col = self.pal(self.hue(self.x, self.clock) * 1.6 + prog * 0.35 + 0.1 * f["centroid"])
        lum = smoothstep((self.lum(self.x, self.clock * 1.3) - 0.25) * 1.8)
        if ev["beat"]:
            self.swell = 0.3
        self.swell *= np.exp(-dt * 2.5)
        level = (0.22 + 0.6 * f["smooth"]) * self.bg * (1 + self.swell)
        out = col * (lum * level)[:, None]
        lam = max(f["high"] * 50 * self.density, 0) * dt
        for rng, n, off in zip(self.rngs, self.sizes, self.offs):
            k = int(rng.poisson(lam))
            if k > 0:
                idx = rng.integers(0, n, k) + off
                self.buf[idx] = np.maximum(self.buf[idx], np.broadcast_to(np.asarray(self.star_col, float), (k, 3)) * 1.0)
        self.buf *= np.exp(-dt * self.decay)
        return out + self.buf ** 2


class _PooledFireflies:
    """Fireflies over several short strips. Each strip spawns from its own generator in its own order (as
    Fireflies.spawn); all flies then move and glow at once, and each LED adds its strip's flies in the order its
    strip has them, so the sums come out the same."""

    MAX = 80

    def __init__(self, parts):
        first, counts = parts[0], [sc.n for sc in parts]
        self.n, self.x = sum(counts), np.concatenate([sc.x for sc in parts])
        self.parts, self.sizes = parts, counts
        self.offs = np.cumsum([0] + counts[:-1])
        self.pal, self.bg, self.density, self.tempo = first.pal, first.bg, first.density, first.tempo
        self.colors = first.colors
        self.spark_col = mix(WHITE, first.pal.accent, 0.4)
        self.decay = first.sparks.decay
        self.buf = np.zeros((self.n, 3))
        z = np.zeros(0)
        self.strip, self.pos, self.vel, self.age, self.life, self.w, self.amp = (np.zeros(0, np.int64), z, z, z, z, z, z)
        self.col = np.zeros((0, 3))

    def render(self, dt, f, ev, prog):
        rate = max((1.0 + 9 * f["smooth"]) * self.density, 0) * dt
        new = []
        for k, sc in enumerate(self.parts):               # (Fireflies.render's spawns, strip by strip)
            r = sc.rng
            for _ in range(int(r.poisson(rate))):
                new.append((k, r.uniform(0, sc.n), r.uniform(-sc.drift, sc.drift), r.uniform(1.5, 4.0),
                            self.colors[r.integers(len(self.colors))], r.uniform(1.0, 2.6), r.uniform(0.5, 0.85)))
            for _ in range(ev["beat"]):
                new.append((k, r.uniform(0, sc.n), r.uniform(-sc.drift, sc.drift), r.uniform(0.8, 1.6),
                            self.colors[r.integers(len(self.colors))], r.uniform(1.0, 2.6), 1.0))
        if new:
            k, pos, vel, life, col, w, amp = zip(*new)
            self.strip = np.concatenate([self.strip, np.asarray(k, np.int64)])
            self.pos, self.vel = np.concatenate([self.pos, pos]), np.concatenate([self.vel, vel])
            self.age = np.concatenate([self.age, np.zeros(len(new))])
            self.life, self.w = np.concatenate([self.life, life]), np.concatenate([self.w, w])
            self.amp, self.col = np.concatenate([self.amp, amp]), np.concatenate([self.col, np.array(col)])
            order = np.argsort(self.strip, kind="stable")  # each strip's flies in the order it has them
            self._keep(order)
        out = np.tile(self.pal(prog) * 0.12 * self.bg * (0.4 + f["smooth"]), (self.n, 1))
        age = self.age + dt
        live = age < self.life
        self._keep(np.flatnonzero(live))
        self.age = age[live]
        self.pos = self.pos + self.vel * dt
        if len(self.strip):
            first = np.r_[0, np.flatnonzero(np.diff(self.strip)) + 1]
            rank = np.arange(len(self.strip)) - np.repeat(first, np.diff(np.r_[first, len(self.strip)]))
            n = np.asarray(self.sizes)[self.strip]
            fly = np.repeat(np.lexsort((self.strip, rank)), n[np.lexsort((self.strip, rank))])   # by rank, then strip
            led = self.offs[self.strip[fly]] + _ranges(n[np.lexsort((self.strip, rank))])
            g = gauss(self.x[led], self.pos[fly], self.w[fly])
            # (x ** 2 of one number is pow(), which can round differently from an array's square: as Fireflies does)
            glow = np.array([v ** 2 for v in np.sin(np.pi * self.age / self.life).tolist()]) * self.amp
            np.add.at(out, led, g[:, None] * self.col[fly] * glow[fly][:, None])
            keep = np.flatnonzero(rank >= np.repeat(np.maximum(np.diff(np.r_[first, len(self.strip)]) - self.MAX, 0),
                                                   np.diff(np.r_[first, len(self.strip)])))
            if len(keep) < len(self.strip):
                self._keep(keep)
        if ev["hat"] > 0:
            for sc, m, off in zip(self.parts, self.sizes, self.offs):     # (Sparkles.add, strip by strip)
                idx = sc.rng.integers(0, m, ev["hat"]) + off
                self.buf[idx] = np.maximum(self.buf[idx], np.broadcast_to(np.asarray(self.spark_col, float),
                                                                          (ev["hat"], 3)) * 0.6)
        self.buf *= np.exp(-dt * self.decay)
        return out + self.buf

    def _keep(self, i):
        self.strip, self.pos, self.vel, self.age = self.strip[i], self.pos[i], self.vel[i], self.age[i]
        self.life, self.w, self.amp, self.col = self.life[i], self.w[i], self.amp[i], self.col[i]


def _ranges(n):
    """0..n[0]-1, 0..n[1]-1, ... one after the other."""
    n = np.asarray(n, np.int64)
    if not len(n):
        return np.zeros(0, np.int64)
    return np.arange(n.sum()) - np.repeat(np.cumsum(n) - n, n)


class _Items:
    """Things of several strips (blooms, comets, splashes) as columns, each strip's in the order it has them."""

    def __init__(self, **shapes):
        self.shapes = shapes                              # column -> shape of one value (() or (3,))
        self.strip = np.zeros(0, np.int64)
        self.v = {k: np.zeros((0,) + s) for k, s in shapes.items()}

    def __len__(self):
        return len(self.strip)

    def __getattr__(self, k):
        v = self.__dict__.get("v")
        if v is not None and k in v:
            return v[k]
        raise AttributeError(k)

    def add(self, rows):
        """rows: [(strip, {column: value})], each strip's in its own order; they go after what it has."""
        if not rows:
            return
        self.strip = np.concatenate([self.strip, np.array([r[0] for r in rows], np.int64)])
        for k, s in self.shapes.items():
            self.v[k] = np.concatenate([self.v[k], np.array([r[1][k] for r in rows], float).reshape((-1,) + s)])
        self.keep(np.argsort(self.strip, kind="stable"))

    def keep(self, i):
        self.strip = self.strip[i]
        for k in self.v:
            self.v[k] = self.v[k][i]

    def rank(self):
        """Each one's place in its strip's list, and how many its strip has."""
        first = np.r_[0, np.flatnonzero(np.diff(self.strip)) + 1] if len(self.strip) else np.zeros(0, np.int64)
        count = np.diff(np.r_[first, len(self.strip)])
        return np.arange(len(self.strip)) - np.repeat(first, count), np.repeat(count, count)

    def last(self, m):
        """Only the last m of each strip (alive[-m:])."""
        if len(self.strip):
            rank, count = self.rank()
            keep = rank >= count - m
            if not keep.all():
                self.keep(np.flatnonzero(keep))

    def pairs(self, sizes, offs):
        """(thing, LED) for every LED of every thing's strip, ordered so that each LED meets its strip's things in
        the strip's order (np.add.at adds them in that order, as the strip's own loop does)."""
        rank, _ = self.rank()
        order = np.lexsort((self.strip, rank))
        n = sizes[self.strip[order]]
        item = np.repeat(order, n)
        return item, offs[self.strip[item]] + _ranges(n)


class _Sparks:
    """Sparkles.add of several strips into a pooled buffer, at most once per strip: each strip's LEDs drawn from its
    own generator (draw, in the strip's order among its other draws), then all writes at once (apply). Strips share
    no LEDs and the writes keep each strip's order, so every LED gets what the strip's own add gives it."""

    def __init__(self):
        self.idx, self.n, self.off, self.k, self.col = [], [], [], [], []

    def draw(self, rng, n, off, k, color=None, amp=1.0):
        """color None: the caller gives the colours of all draws to apply (in the same order)."""
        if k <= 0:
            return
        self.idx.append(rng.integers(0, n, k))
        self.n.append(n)
        self.off.append(off)
        self.k.append(k)
        if color is not None:
            self.col.append(np.broadcast_to(np.asarray(color, float), (k, 3)) * amp)

    def apply(self, buf, spread=False, col=None):
        if not self.idx:
            return
        idx, n, off = np.concatenate(self.idx), np.repeat(self.n, self.k), np.repeat(self.off, self.k)
        col = np.concatenate(self.col) if col is None else col
        at = idx + off
        buf[at] = np.maximum(buf[at], col)
        if spread:
            for d in (-1, 1):
                j = np.clip(idx + d, 0, n - 1) + off
                buf[j] = np.maximum(buf[j], col * 0.35)


def _linspaces(start, stop, num):
    """np.linspace(start[j], stop[j], num[j]) of every j, one after the other, with linspace's own arithmetic (so
    the same values)."""
    j = np.repeat(np.arange(len(num)), num)
    k = _ranges(num).astype(float)
    delta = stop - start
    div = np.maximum(num - 1, 1).astype(float)
    step = delta / div
    zero = (num > 1) & (step == 0)                        # (linspace: divide first, for denormal steps)
    y = np.where((num == 1)[j], k * delta[j], np.where(zero[j], (k / div[j]) * delta[j], k * step[j])) + start[j]
    last = np.cumsum(num) - 1
    y[last[num > 1]] = stop[num > 1]
    return y, j


def _squares(v):
    """v ** 2 number by number (pow, as a scene's scalar maths does; an array's square can round differently)."""
    return np.array([x ** 2 for x in v.tolist()])


class _Pooled:
    """What the pooled object scenes share: the strips' own scenes, sizes, offsets and generators."""

    def __init__(self, parts):
        self.parts, first = parts, parts[0]
        self.sizes = np.array([sc.n for sc in parts], np.int64)
        self.offs = np.cumsum(np.r_[0, self.sizes[:-1]]).astype(np.int64)
        self.n, self.x = int(self.sizes.sum()), np.concatenate([sc.x for sc in parts])
        self.pal, self.colors, self.bg, self.density = first.pal, first.colors, first.bg, first.density
        self.tempo, self.clock = first.tempo, first.clock
        self.beat_i = [sc.beat_i for sc in parts]

    def each(self, values):
        """One value per strip -> one per LED."""
        return np.repeat(np.asarray(values), self.sizes, axis=0)

    def color(self, i):
        return self.colors[i % len(self.colors)]


class _PooledBloom(_Pooled):
    """Bloom over several short strips (exact: see _PooledFireflies)."""

    def __init__(self, parts):
        super().__init__(parts)
        self.field = _PoolNoise([sc.field for sc in parts], self.sizes)
        self.per_beat = [sc.per_beat for sc in parts]
        self.speed_k = [sc.speed_k for sc in parts]
        self.buf, self.decay = np.zeros((self.n, 3)), parts[0].glitter.decay
        self.items = _Items(c=(), age=(), life=(), speed=(), col=(3,), amp=())

    def _spawn(self, k, f, color, big=False):
        sc, t = self.parts[k], self.tempo(f)
        return k, dict(c=sc.rng.uniform(0, sc.n), age=0.0, life=sc.rng.uniform(0.9, 1.6) / t * (1.6 if big else 1.0),
                       speed=self.speed_k[k] * t * (1.6 if big else 1.0), col=color, amp=0.55 + 0.7 * f["bass"])

    def render(self, dt, f, ev, prog):
        self.clock += dt * 0.5 * self.tempo(f)
        rows = []
        for k, sc in enumerate(self.parts):
            if ev["beat"]:
                self.beat_i[k] += 1
                for _ in range(self.per_beat[k] if not f["calm"] else 1):
                    rows.append(self._spawn(k, f, self.color(self.beat_i[k])))
            for _ in range(8 * ev["drop"]):
                rows.append(self._spawn(k, f, self.colors[sc.rng.integers(len(self.colors))], big=True))
        self.items.add(rows)
        breathe = 0.5 + 0.5 * np.cos(2 * np.pi * f["beat_phase"])
        out = self.pal(self.field(self.x, self.clock) * 1.4 + prog * 0.35) \
            * ((0.10 + 0.10 * breathe) * self.bg * (0.5 + f["smooth"]))
        b = self.items
        if len(b):
            age = b.age + dt
            live = np.flatnonzero(age < b.life)
            b.keep(live)
            b.v["age"] = age[live]
        if len(b):
            r, k = b.speed * b.age, b.age / b.life
            w = 1.2 + 3.5 * k
            scale = _squares(1 - k) * b.amp
            core_k = np.exp(-b.age * 14)
            item, led = b.pairs(self.sizes, self.offs)
            x, c, ri, wi = self.x[led], b.c[item], r[item], w[item]
            ring = gauss(x, c - ri, wi) + gauss(x, c + ri, wi)
            inner = np.clip(1 - np.abs(x - c) / np.maximum(ri, 1.0), 0, 1) * 0.2
            core = gauss(x, c, 1.5) * core_k[item]
            np.add.at(out, led, (ring + inner)[:, None] * b.col[item] * scale[item][:, None] + core[:, None] * 0.8)
            b.last(40)
        hat, sparks = mix(WHITE, self.pal.accent, 0.3), _Sparks()
        for sc, n, off in zip(self.parts, self.sizes, self.offs):
            sparks.draw(sc.rng, int(n), int(off), ev["hat"] * 2, hat, 0.7)
        sparks.apply(self.buf)
        self.buf *= np.exp(-dt * self.decay)
        return out + self.buf


class _PooledComets(_Pooled):
    """Comets over several short strips (exact: the trails are maxima, which don't depend on order; the heads are
    added in each strip's order)."""

    def __init__(self, parts):
        super().__init__(parts)
        self.field = _PoolNoise([sc.field for sc in parts], self.sizes)
        self.trail = np.zeros((self.n, 3))
        self.decay = [sc.decay for sc in parts]
        self.speed_k = [sc.speed_k for sc in parts]
        self.per_beat = [sc.per_beat for sc in parts]
        self.flash = parts[0].flash
        self.items = _Items(pos=(), vel=(), age=(), life=(), col=(3,))

    def _spawn(self, k, f, color=None, fast=1.0):
        r = self.parts[k].rng
        pos = r.uniform(0, self.parts[k].n)
        vel = self.speed_k[k] * self.tempo(f) * fast * (-1, 1)[r.integers(0, 2, dtype=np.int64)]   # (= choice)
        return k, dict(pos=pos, vel=vel, age=0.0, life=r.uniform(0.8, 1.6),
                       col=color if color is not None else self.color(self.beat_i[k]))

    def render(self, dt, f, ev, prog):
        calm = f["calm"]
        self.clock += dt * 0.3
        self.trail *= self.each([np.exp(-dt * d * (0.6 if calm else 1.0)) for d in self.decay])[:, None]
        rows = []
        for k, sc in enumerate(self.parts):
            if ev["beat"]:
                self.beat_i[k] += 1
                if not (calm and self.beat_i[k] % 2):
                    for _ in range(self.per_beat[k]):
                        rows.append(self._spawn(k, f, fast=0.6 if calm else 1.0))
            if ev["snare"] and not calm:
                rows.append(self._spawn(k, f, self.pal.accent, fast=1.4))
            if ev["drop"]:
                for _ in range(10):
                    rows.append(self._spawn(k, f, self.colors[sc.rng.integers(len(self.colors))], fast=1.5))
        if ev["drop"]:
            self.flash = 1.0
        self.items.add(rows)
        heads = np.zeros((self.n, 3))
        c = self.items
        if len(c):
            age, new = c.age + dt, c.pos + c.vel * dt
            n = self.sizes[c.strip]
            live = np.flatnonzero((age < c.life) & (-5 < new) & (new < n + 5))
            old = c.pos[live]
            c.keep(live)
            c.v["age"], new = age[live], new[live]
            amp = np.array([1 - v ** 3 for v in (c.age / c.life).tolist()])
            if len(c):                                    # the trails: maxima, so in any order
                s, j = _linspaces(old, new, np.minimum(np.abs(new - old) + 1, 12).astype(int))
                m, off = self.sizes[c.strip][j], self.offs[c.strip][j]
                lo, hi = np.maximum(0, s.astype(int) - 3), np.minimum(m, s.astype(int) + 4)
                span = np.maximum(hi - lo, 0)
                at = np.repeat(lo + off, span) + _ranges(span)
                j, sv = np.repeat(j, span), np.repeat(s, span)
                np.maximum.at(self.trail, at, gauss(self.x[at], sv, 1.1)[:, None] * c.col[j] * amp[j][:, None])
            item, led = c.pairs(self.sizes, self.offs)
            np.add.at(heads, led, gauss(self.x[led], new[item], 0.8)[:, None] * (0.6 * amp)[item][:, None])
            c.v["pos"] = new
            c.last(30)
        pump = f["beat_phase"] ** 1.6
        wash = self.pal(self.field(self.x, self.clock) + prog * 0.35) \
            * ((0.06 + 0.22 * pump) * self.bg * (0.4 + f["smooth"]))
        out = wash + self.trail + heads
        if self.flash > 0.01:
            out += mix(WHITE, self.pal.accent, 0.6) * self.flash
            self.flash *= np.exp(-dt * 5)
        return out


class _PooledEmbers(_Pooled):
    """Embers over several short strips: each strip's flicker and lightning from its own generator and bolts."""

    def __init__(self, parts):
        super().__init__(parts)
        self.noise = _PoolNoise([sc.noise for sc in parts], self.sizes)
        self.flick = np.concatenate([sc.flick for sc in parts])
        self.heat_lut = parts[0].heat_lut

    def render(self, dt, f, ev, prog):
        self.clock += dt * (0.8 + 1.2 * f["smooth"]) * self.tempo(f)
        base = self.noise(self.x, self.clock * 2.0)
        self.flick += (np.concatenate([sc.rng.random(sc.n) for sc in self.parts]) - self.flick) * min(1.0, dt * 12)
        heat = base ** 2.2 * (0.35 + 0.75 * f["smooth"]) * (0.6 + 0.6 * self.flick) + 0.3 * f["bass"] * base
        heat = np.clip(heat * self.bg, 0, 1)
        out = self.heat_lut[(heat * 255).astype(int)] * 0.75
        strikes = ev["snare"] + (ev["kick"] if f["bass"] > 0.8 else 0)
        for sc, off in zip(self.parts, self.offs):
            for _ in range(strikes):
                sc.bolts.strike()
            for _ in range(4 * ev["drop"]):
                sc.bolts.strike(int(sc.rng.integers(80, 200)))
            if sc.bolts.bolts:
                sc.bolts.apply(out[off:off + sc.n], dt)
        return out


class _PooledRain(_Pooled):
    """Rain over several short strips: each strip's pools, drops and splashes as its own."""

    def __init__(self, parts):
        super().__init__(parts)
        self.pools = []                                   # per pool number: (strips that have it, c, w, drift, ph)
        for i in range(max(len(sc.pools) for sc in parts)):
            has = [k for k, sc in enumerate(parts) if len(sc.pools) > i]
            c, w, drift, ph = (np.array([parts[k].pools[i][j] for k in has]) for j in range(4))
            leds = np.concatenate([self.offs[k] + np.arange(parts[k].n) for k in has])
            self.pools.append((np.array(has), c, w, drift, ph, leds, self.sizes[has]))
        self.buf, self.decay = np.zeros((self.n, 3)), parts[0].drops.decay
        self.items = _Items(c=(), age=(), life=(), speed=(), col=(3,))

    def render(self, dt, f, ev, prog):
        self.clock += dt
        out = np.zeros((self.n, 3))
        level = 0.18 * self.bg + 0.6 * f["bass"] ** 1.5
        for i, (has, c, w, drift, ph, leds, sizes) in enumerate(self.pools):
            centre = c + 25 * np.sin(self.clock * drift + ph)
            out[leds] += gauss(self.x[leds], np.repeat(centre, sizes), np.repeat(w, sizes))[:, None] \
                * self.color(i + int(prog * 4)) * level
        drop, rows, sparks = mix(WHITE, self.pal.accent, 0.5), [], _Sparks()
        for k, sc in enumerate(self.parts):
            sparks.draw(sc.rng, sc.n, int(self.offs[k]), ev["hat"] * 2, drop, 0.9)
            for _ in range(ev["kick"]):
                rows.append((k, dict(c=sc.rng.uniform(0, sc.n), age=0.0, life=0.55, speed=40 * self.tempo(f),
                                     col=self.colors[sc.rng.integers(len(self.colors))])))
        sparks.apply(self.buf, spread=True)
        self.items.add(rows)
        s = self.items
        if len(s):
            age = s.age + dt
            live = np.flatnonzero(age < s.life)
            s.keep(live)
            s.v["age"] = age[live]
        if len(s):
            r, k = s.speed * s.age, s.age / s.life
            scale = _squares(1 - k)
            item, led = s.pairs(self.sizes, self.offs)
            x, c, ri = self.x[led], s.c[item], r[item]
            np.add.at(out, led, (gauss(x, c - ri, 1.0) + gauss(x, c + ri, 1.0))[:, None] * s.col[item]
                      * scale[item][:, None])
            s.last(30)
        self.buf *= np.exp(-dt * self.decay)
        return out + self.buf


class _PooledConfetti(_Pooled):
    """Confetti over several short strips: each strip's throws from its own generator."""

    def __init__(self, parts):
        super().__init__(parts)
        self.buf = np.zeros((self.n, 3))
        self.decay = [sc.bits.decay for sc in parts]

    def render(self, dt, f, ev, prog):
        lam, sparks, pick, shade = max((8 + 70 * f["smooth"]) * self.density, 0) * dt, _Sparks(), [], []
        for j, sc in enumerate(self.parts):
            k = int(sc.rng.poisson(lam)) + 18 * ev["beat"] + 160 * ev["drop"]
            if k:
                pick.append(sc.rng.integers(0, len(self.colors), k))
                shade.append(sc.rng.uniform(0.6, 1.0, (k, 1)))
                sparks.draw(sc.rng, sc.n, int(self.offs[j]), k)
            self.beat_i[j] += ev["beat"]
        if pick:                                          # (row by row the products the strips make; amp 1)
            sparks.apply(self.buf, True, self.colors[np.concatenate(pick)] * np.concatenate(shade) * 1.0)
        pulse = self.colors[np.array(self.beat_i) % len(self.colors)] * (0.25 * (1 - f["beat_phase"]) ** 2 * self.bg)
        self.buf *= self.each([np.exp(-dt * d) for d in self.decay])[:, None]
        return self.buf + self.each(pulse)


def _pool_kind(name, scene_cls, look, mapped):
    """How a scene's short strips can be drawn together: "room" (built again over all their LEDs: the spatial
    scenes and node graphs, which work LED by LED from where each hangs and what all strips share), a _Pooled
    class (made from the strips' own scenes), or None (strip by strip)."""
    from spatial import SPATIAL, Lanterns
    if name == "graph":
        import graph
        return "room" if graph.poolable(look.get("graph")) else None
    if scene_cls in SPATIAL.values() and SPATIAL.get(name) is scene_cls:
        return "room" if mapped or scene_cls is not Lanterns else None    # (Lanterns: the strip's own LEDs, unmapped)
    own = {"glow": (Glow, _PooledGlow), "aurora": (Aurora, _PooledAurora), "fireflies": (Fireflies, _PooledFireflies),
           "bloom": (Bloom, _PooledBloom), "comets": (Comets, _PooledComets), "embers": (Embers, _PooledEmbers),
           "rain": (Rain, _PooledRain), "confetti": (Confetti, _PooledConfetti)}
    return own[name][1] if name in own and scene_cls is own[name][0] else None


# ------------------------------------------------------------------ show ----
class Show:
    """One song's light show across all strips: scene + motifs + song-level touches
    (vintage film tint, palette drifting with song progress, reveal, outro).
    pool: draw the fixtures' strips together where the scene allows it (see POOL_LEDS). classes: one value per strip; only
    strips of one class are pooled together. The timeline draws some strips at a time (render_strips): its classes
    keep strips that it may draw in different calls apart (timeline.Room.classes)."""

    def __init__(self, look, sizes, now, pool=False, classes=None):
        self.look = look
        self.rng = np.random.default_rng([look["seed"], 99])
        scene_cls = SCENES[look["scene"]]
        self.parts = []
        self.where = None                                 # pooled: the strips of each part
        here = room()
        positions = here["positions"]
        if not positions or [len(p) for p in positions] != list(sizes):
            positions = None                              # map doesn't fit this show: straight lines
        can = here.get("fixtures")
        can = list(can) if can is not None and len(can) == len(sizes) else None
        pools = self._pools(scene_cls, look, sizes, positions, classes, can) if pool else []
        if pools:
            self._pooled(pools, scene_cls, look, sizes, positions, here)
        for i, n in enumerate(sizes) if not pools else ():
            rng = np.random.default_rng([look["seed"], i])
            overlays = [OVERLAYS[m](n, look, rng) for m in look["motifs"] if m in OVERLAYS]
            if getattr(scene_cls, "spatial", False):
                extra = {"tube": i, "tubes": len(sizes)} if getattr(scene_cls, "wants_tube", False) else {}
                scene = scene_cls(n, look, rng, pos=positions[i] if positions else None,
                                  room=here["bounds"] if positions else None,
                                  shared=np.random.default_rng([look["seed"], 4242]), **extra)
            else:
                scene = scene_cls(n, look, rng)
            self.parts.append((scene, overlays, rng.random(n) * 0.85))
        self.count = len(sizes)
        self.classes = (classes if isinstance(classes, list) else list(classes)) if pools and classes is not None \
            else None
        self.tint = np.ones(3)
        for m in look["motifs"] if not look.get("only") else ():      # (only_colors: no tints on chosen colours)
            self.tint = self.tint * TINTS.get(m, 1.0)
        if look["vintage"]:
            self.tint = self.tint * mix(np.ones(3), VINTAGE, 0.35)
        self.flicker = 1.0
        self.seen = None
        self.reveal_at = now
        self.sparkle = mix(WHITE, look["palette"].accent, 0.5)

    @staticmethod
    def _pools(scene_cls, look, sizes, positions, classes=None, can=None):
        """[(kind, [strip numbers])]: the strips drawn together, those of one class (classes) each. can: per strip,
        may it pool (a fixture's); None: strips under POOL_LEDS. Strips without a map are lines from 0, so a room
        scene pools those of one length (they are then the same line); with a map, all of them. Without two such
        strips (the office) the scene isn't even asked (_pool_kind: a node graph would be compiled)."""
        if any(m in OVERLAYS for m in look["motifs"]):
            return []                                     # (motifs draw on each strip with its own generator)
        short = [i for i, n in enumerate(sizes) if n > 0 and (can[i] if can is not None else n < POOL_LEDS)]
        if len(short) < 2:
            return []
        kind = _pool_kind(look["scene"], scene_cls, look, positions is not None)
        if kind is None:
            return []
        line = kind == "room" and positions is None
        by = {}
        for i in short:
            by.setdefault((sizes[i] if line else 0, classes[i] if classes is not None else 0), []).append(i)
        groups = list(by.values())
        return [(kind, g) for g in groups if len(g) > 1]

    def _pooled(self, pools, scene_cls, look, sizes, positions, here):
        """The parts of a pooled show: one per pool (where its first strip is) and one per other strip, each with
        the strips it draws. Every strip's own generator is used as Show would alone (overlays: none in a pool),
        so the sparkle-in order (thr) and anything the strip's scene draws come out the same."""
        from spatial import PER_M
        first = {g[0]: (kind, g) for kind, g in pools}
        inpool = {i for _, g in pools for i in g}
        self.where = []
        for i, n in enumerate(sizes):
            if i in inpool and i not in first:
                continue
            if i not in inpool:
                rng = np.random.default_rng([look["seed"], i])
                overlays = [OVERLAYS[m](n, look, rng) for m in look["motifs"] if m in OVERLAYS]
                if getattr(scene_cls, "spatial", False):
                    extra = {"tube": i, "tubes": len(sizes)} if getattr(scene_cls, "wants_tube", False) else {}
                    scene = scene_cls(n, look, rng, pos=positions[i] if positions else None,
                                      room=here["bounds"] if positions else None,
                                      shared=np.random.default_rng([look["seed"], 4242]), **extra)
                else:
                    scene = scene_cls(n, look, rng)
                self.parts.append((scene, overlays, rng.random(n) * 0.85))
                self.where.append([i])
                continue
            kind, g = first[i]
            thr, own = [], []
            for j in g:                                   # each strip's generator, as alone
                rng = np.random.default_rng([look["seed"], j])
                own.append(scene_cls(sizes[j], look, rng) if kind != "room" else Scene(sizes[j], look, rng))
                thr.append(rng.random(sizes[j]) * 0.85)
            if kind != "room":
                scene = kind(own)
            else:
                if positions:
                    pos, bounds = np.concatenate([positions[j] for j in g]), here["bounds"]
                else:                                     # one length: the same straight line each
                    m = sizes[g[0]]
                    line = np.stack([np.arange(m) / PER_M, np.zeros(m), np.zeros(m)], 1)
                    pos, bounds = np.tile(line, (len(g), 1)), (line.min(0), line.max(0))
                extra = {"tube": g[0], "tubes": len(sizes), "pool": [(j, sizes[j]) for j in g],
                         "groups": None if positions else {}} if look["scene"] == "graph" else \
                    {"cuts": np.cumsum([sizes[j] for j in g])[:-1]}
                scene = scene_cls(len(pos), look, np.random.default_rng([look["seed"], 4243]), pos=pos, room=bounds,
                                  shared=np.random.default_rng([look["seed"], 4242]), **extra)
            self.parts.append((scene, [], np.concatenate(thr)))
            self.where.append(g)
        self.splits = [np.cumsum([sizes[j] for j in w])[:-1] for w in self.where]
        self.part_of = {j: p for p, w in enumerate(self.where) for j in w}

    def reveal(self, now):
        self.reveal_at = now

    def aligned(self, classes):
        """Whether render_strips can draw any strips of the same class together: the show isn't pooled, or it was
        pooled for these classes."""
        return self.where is None or self.classes is classes or self.classes == list(classes)

    def render_strips(self, idx, dt, f, now):
        """render() of the strips idx only (their frames in that order): the timeline's way of advancing some strips
        and not others. A pooled show draws its pools whole, so idx holds every strip of each pool it touches (a
        ValueError if not); per strip the result is what render() of an unpooled show over idx gives."""
        if self.where is None:
            parts = self.parts
            self.parts = [parts[i] for i in idx]
            try:
                return self.render(dt, f, now)
            finally:
                self.parts = parts
        pick = sorted({self.part_of[i] for i in idx})
        if sum(len(self.where[p]) for p in pick) != len(set(idx)):
            raise ValueError("these strips divide a pool of the show")
        keep = self.parts, self.where, self.splits
        self.parts, self.where, self.splits = ([x[p] for p in pick] for x in keep)
        try:
            frames = self.render(dt, f, now)
        finally:
            self.parts, self.where, self.splits = keep
        return [frames[i] for i in idx]

    def progress(self, now):
        d = self.look["duration"]
        elapsed = now - self.look["started"]
        return float(np.clip(elapsed / d, 0, 1)) if d else (elapsed / 240) % 1

    def outro(self, now):
        """Ease down over the last 8 s of the song."""
        d = self.look["duration"]
        left = (self.look["started"] + d - now) if d else 99
        return 0.35 + 0.65 * left / 8 if 0 <= left < 8 else 1.0

    def _events(self, f):
        cur = {k: f[k] for k in ("beats", "kicks", "snares", "hats", "drops")}
        seen = self.seen or cur
        self.seen = cur
        ev = {k[:-1]: max(0, cur[k] - seen[k]) for k in cur}
        if self.look.get("calm"):
            ev["drop"] = ev["snare"] = 0                  # these are what flash the whole ceiling
        return ev

    def render(self, dt, f, now):
        ev = self._events(f)
        prog = self.progress(now)
        calm = self.look.get("calm")
        if self.look["vintage"] and not calm:             # film flicker; calm keeps only the warm tint
            self.flicker += (self.rng.uniform(0.88, 1.0) - self.flicker) * min(1.0, dt * 8)
        s = (now - self.reveal_at) / 1.0 if not calm else 9.0   # calm: no white sparkle-in
        if self.where is not None:
            return self._render_pooled(dt, f, ev, prog, s)
        frames = []
        for scene, overlays, thr in self.parts:
            out = scene.render(dt, f, ev, prog)
            for o in overlays:
                o.apply(out, dt, f, ev)
            out = out * self.tint * self.flicker
            if s < 1.3:                                   # pixels sparkle in, in random order
                d = s - thr
                out = out * smoothstep(d * 6)[:, None] + (np.exp(-(d * 10) ** 2) * 0.6)[:, None] * self.sparkle
            frames.append(out)
        return frames

    def _render_pooled(self, dt, f, ev, prog, s):
        """render() of a pooled show: the same steps per part, then each pool's frame cut into its strips."""
        frames = [None] * self.count
        for (scene, overlays, thr), where, cut in zip(self.parts, self.where, self.splits):
            out = scene.render(dt, f, ev, prog)
            for o in overlays:
                o.apply(out, dt, f, ev)
            out = out * self.tint * self.flicker
            if s < 1.3:                                   # pixels sparkle in, in random order
                d = s - thr
                out = out * smoothstep(d * 6)[:, None] + (np.exp(-(d * 10) ** 2) * 0.6)[:, None] * self.sparkle
            if len(where) == 1:
                frames[where[0]] = out
            else:
                for j, part in zip(where, np.split(out, cut)):
                    frames[j] = part
        return frames


ONLY_DIP = 0.4                                            # how much a LED dims halfway between two very different colours


def only_colors(frames, colors):
    """Hold every LED to the chosen colours (Music sync's "My own colours"), whatever the scene drew: white
    sparks, title motifs, a graph's own colours, or a mix of two chosen ones (red over green = yellow). Each LED
    keeps its brightness and takes the nearest chosen colour. Between two very different ones it changes over
    quickly, inside a soft dip, so the mix in between hardly shows; similar ones (two warm whites) simply blend.
    Continuous everywhere: a LED drifting from one colour to another never jumps.
    frames: (n, 3) arrays, perceptual RGB. colors: (k, 3), each with its largest channel at 1 (Palette.colors)."""
    if not frames:
        return frames
    cols = []
    for c in np.asarray(colors, float).reshape(-1, 3):
        if all(((c - o) ** 2).sum() > 0.005 for o in cols):           # the same colour twice counts once
            cols.append(c)
    cols = np.array(cols)
    px = np.concatenate(frames)
    v = np.maximum(px.max(1), 0.0)
    if len(cols) == 1:
        out = v[:, None] * cols[0]
    else:
        unit = np.clip(px / np.maximum(v, 1e-6)[:, None], 0, 1)
        d = ((unit[:, None] - cols[None]) ** 2).sum(2)                # (m, k) squared distances
        gap = ((cols[:, None] - cols[None]) ** 2).sum(2)
        np.fill_diagonal(gap, 1.0)
        far = smoothstep((np.sqrt(gap) - 0.25) / 0.5)                 # 0 = similar colours, 1 = different ones
        band, depth = 1 - 0.95 * far, ONLY_DIP * smoothstep((np.sqrt(gap) - 0.5) / 0.7)
        # per pair: 1 at colour k, 0 halfway to colour j, below 0 where j is nearer
        score = (d[:, None, :] - d[:, :, None]) / gap[None]           # (m, k, j)
        i = np.arange(len(cols))
        score[:, i, i] = 9.0
        w = smoothstep((score / band + 1) / 2).min(2)
        w /= w.sum(1, keepdims=True)
        dip = (w * (1 - depth * (1 - smoothstep(score))).min(2)).sum(1)
        mixed = w @ cols
        out = mixed * (v * dip / mixed.max(1))[:, None]
    return np.split(out, np.cumsum([len(f) for f in frames])[:-1])


def to_leds(frame, gain=1.0):
    """Perceptual float frame -> gamma-corrected 8-bit RGB bytes."""
    peak = frame.max(axis=1, keepdims=True)
    frame = frame / np.maximum(peak, 1.0)                 # overdriven pixels keep their hue
    return (np.clip(frame * gain, 0, 1) ** GAMMA * 255 + 0.5).astype(np.uint8)


# Node graphs (graph.py, docs/node-graph.md): effects people build in the site's node editor. Registered
# as a scene but not in SCENE_INFO: they live in the library as people's own FX, not as a built-in.
# graph.py registers SCENES["graph"] itself at its end, so either module can be imported first.
import sys as _sys  # noqa: E402
if "graph" not in _sys.modules:
    import graph  # noqa: E402,F401
