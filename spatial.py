"""Spatial scenes: they use where every LED really hangs (mapping/layout.json), so the five tubes
read as one ceiling instead of five separate strips.

Each scene still draws one strip, but gets its LEDs' positions in metres - x along the beams, y
between them (z, how far a LED hangs below the ceiling, is partly modelled, so it's left out) - and
the room's bounds. The rules that make them readable and calm on tubes that wander across the room:

- the room stays dark (or dim); a few soft-edged shapes move through it,
- every shape has a clear origin and direction: the centre of the room, a corner, a wall,
- nothing moves faster than about a metre a second, and edges are ~30 cm soft, so a LED takes a
  few tenths of a second to light up - fast, sharp edges crossing the room read as blinking,
- everything runs on the song's beat (one clock shared by all strips); calm runs at ~60 % speed.

Every strip builds its own copy of the scene; anything they must agree on (where a ball is, which
way the sweep goes) comes from the same seeded generator and the same clock, so the copies make the
same choices at the same moment. Without a map the strips are laid side by side in straight lines.

Reviewed with a render harness on the real map (blink = share of LEDs jumping > 30 % in 0.1 s,
coherence = do LEDs close in the room, on different tubes, light up together): the first versions
of Ripples/Corners blinked 23-28 % of LEDs; these keep it under ~1 %.
"""

import colorsys

import numpy as np

from scenes import Noise, Scene, gauss, mix, smoothstep  # noqa: F401  (scenes imports us at its end)

PER_M = 96
DIM = 0.07          # the room between the shapes: a hint of the album colours, nearly dark
EDGE, TAIL = 0.3, 0.7   # metres: soft leading edge, fading tail behind


class SoftPalette:
    """The album palette's gradient for things that drift through it. The song palette
    (songinfo.Palette) dips sharply through black between colours far apart in hue, so it never
    invents a rainbow; that's fine along a tube, but a LED drifting across the dip blinks. This keeps
    the same stops and the same rule (no invented colours: the hue switches at the dip) but dips
    smoothly to 35 % instead of to black."""

    _LUTS = {}                                            # the palette's stops -> its gradient (read-only)

    def __init__(self, pal, size=256):
        key = (tuple(tuple(float(x) for x in c) for c in pal.hsv), size)
        lut = SoftPalette._LUTS.get(key)
        if lut is None:                                   # (every strip of a clip has the same palette: built
            lut = self._lut(pal, size)                    #  once, not once a strip)
            lut.flags.writeable = False
            if len(SoftPalette._LUTS) > 256:
                SoftPalette._LUTS.clear()
            SoftPalette._LUTS[key] = lut
        self.lut = lut
        self.colors, self.accent = pal.colors, pal.accent

    @staticmethod
    def _lut(pal, size):
        colored = sorted([c for c in pal.hsv if c[1] > 0], key=lambda c: c[0])
        greys = [(colored[-1][0] if colored else 0.1, 0.0) for c in pal.hsv if c[1] == 0]
        stops = colored + greys or [(0.08, 0.7)]
        k = len(stops)
        lut = np.zeros((size, 3))
        for i in range(size):
            p = i / size * k
            j, f = int(p), p - int(p)
            f = float(np.clip((f - 0.25) / 0.5, 0, 1))
            f = f * f * (3 - 2 * f)
            (h1, s1), (h2, s2) = stops[j % k], stops[(j + 1) % k]
            dh = ((h2 - h1 + 0.5) % 1) - 0.5
            if s1 > 0 and s2 > 0 and abs(dh) > 0.12:
                h, s = (h1, s1) if f < 0.5 else (h2, s2)
                v = 0.35 + 0.65 * (0.5 + 0.5 * np.cos(2 * np.pi * f))
            else:
                h, s, v = (h1 + dh * f) % 1, s1 + (s2 - s1) * f, 1.0
            lut[i] = colorsys.hsv_to_rgb(h, s, v)
        return lut

    def __call__(self, x):
        return self.lut[(np.asarray(x) * 256).astype(int) % 256]


def front(dist, at, width=EDGE, tail=TAIL):
    """A soft edge at `at` moving towards larger `dist`, with a fading tail behind it."""
    x = at - dist                                         # > 0: behind the edge
    return np.where(x < 0, np.exp(-(x / width) ** 2), np.exp(-x / tail) * (x < tail * 5))


class SpatialScene(Scene):
    spatial = True

    def __init__(self, n, look, rng, pos=None, room=None, shared=None, cuts=None):
        """cuts: where one strip ends and the next begins, when scenes.Show draws several short strips as one."""
        super().__init__(n, look, rng)
        self.cuts = cuts
        if hasattr(self.pal, "hsv"):
            self.pal = SoftPalette(self.pal)              # no blinking through the palette's dark dips
        if pos is None:                                   # no map: a straight line
            pos = np.stack([np.arange(n) / PER_M, np.zeros(n), np.zeros(n)], 1)
        self.pos = np.asarray(pos, float)
        lo, hi = room if room is not None else (self.pos.min(0), self.pos.max(0))
        self.lo, self.hi = np.asarray(lo, float)[:2], np.asarray(hi, float)[:2]
        self.size = np.maximum(self.hi - self.lo, 0.3)
        self.c = (self.lo + self.hi) / 2                  # centre of the room
        self.xy = self.pos[:, :2]
        rel = self.xy - self.c
        self.r = np.hypot(rel[:, 0], rel[:, 1])           # metres from the centre
        self.theta = np.arctan2(rel[:, 1], rel[:, 0])
        self.R = float(np.hypot(*self.size) / 2)          # centre to a corner
        self.shared = shared if shared is not None else np.random.default_rng(look["seed"])
        self.calm = bool(look.get("calm"))
        self.bt = 0.0                                     # song time in beats, the same on every strip
        self.trail = np.zeros((n, 3))

    def rows(self, fn):
        """fn(xy) for a matrix product of the LEDs' positions: strip by strip when several are drawn as one, since
        a product rounds a row by where it is in the matrix (each strip then gets the values it gets alone)."""
        if self.cuts is None:
            return fn(self.xy)
        return np.concatenate([fn(xy) for xy in np.split(self.xy, self.cuts)])

    def step(self, dt, f, every=1.0):
        """Advance the beat clock; returns how many `every`-beat steps started this frame."""
        before = int(self.bt / every)
        self.bt += dt * (f.get("bpm") or 110) / 60 * (0.6 if self.calm else 1.0)
        self.clock += dt
        return int(self.bt / every) - before

    def pace(self, f):
        """Speed factor for things measured in metres a second: a little faster for fast songs."""
        return (0.8 + 0.2 * self.tempo(f)) * (0.6 if self.calm else 1.0)

    def base(self):
        return self.pal(0.12 * self.r + 0.015 * self.clock) * DIM

    def punch(self, f):
        """A small lift on the beat (none in calm)."""
        return 1.0 if self.calm else 0.9 + 0.1 * f["bass"]

    def room_points(self):
        """Every LED in the room (all strips), to put things where there are tubes."""
        from scenes import room
        here = room()
        if here.get("positions"):
            return np.vstack(here["positions"])[:, :2]
        return self.xy


# ------------------------------------------------------- moving shapes ----
class Ripples(SpatialScene):
    """A soft ring spreads from the centre of the room every bar, each in the next album colour."""

    SPEED = 1.0                                           # metres a second

    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self.rings = []                                   # [radius, colour index]
        self.count = 0

    def render(self, dt, f, ev, prog):
        for _ in range(self.step(dt, f, every=4)):
            self.rings.append([0.0, self.count])
            self.count += 1
        out = self.base()
        grow = dt * self.SPEED * self.pace(f)
        for r in self.rings:
            r[0] += grow
        self.rings = [r for r in self.rings if r[0] < self.R + 1.2][-8:]
        for rad, ci in self.rings:
            fade = 1 - 0.5 * min(1.0, rad / (self.R + 1))
            born = smoothstep(rad / 0.6)                                   # fades in, no pop at the centre
            ring = front(self.r, rad, EDGE, 0.45) * fade * born
            drop = gauss(self.r, 0, 0.4) * born * np.exp(-rad * 2.0)       # where it starts
            out = out + self.color(ci)[None, :] * (ring + drop)[:, None]
        return out * self.punch(f)


class Sweep(SpatialScene):
    """A wall of light crosses the room every three bars, turning a quarter each time, so it goes
    across, along, back across and back along the ceiling."""

    PASS = 12.0                                           # beats per crossing

    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self.a0 = self.shared.integers(0, 4) * np.pi / 2
        self.turn = self.shared.choice([-1, 1]) * np.pi / 2

    def render(self, dt, f, ev, prog):
        self.step(dt, f)
        k, p = divmod(self.bt / self.PASS, 1.0)
        ang = self.a0 + k * self.turn
        d = np.array([np.cos(ang), np.sin(ang)])
        u = self.rows(lambda xy: (xy - self.c) @ d)
        half = abs(self.size[0] / 2 * d[0]) + abs(self.size[1] / 2 * d[1])
        at = -half - 0.6 + p * (2 * half + 2.4)
        wall = front(u, at, EDGE, 0.9)
        return (self.base() + self.color(int(k))[None, :] * wall[:, None]) * self.punch(f)


class Radar(SpatialScene):
    """A beam turns round the centre of the room once every four bars, leaving a long fading trail;
    each turn it takes the next album colour."""

    TURN = 16.0

    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self.dir = self.shared.choice([-1, 1])
        self.a0 = self.shared.uniform(0, 2 * np.pi)
        self.fade_in = smoothstep(self.r / 0.6)           # every angle meets at the centre: keep it calm there

    def render(self, dt, f, ev, prog):
        self.step(dt, f)
        turns = self.bt / self.TURN
        ang = self.a0 + self.dir * 2 * np.pi * turns
        behind = np.mod(self.dir * (ang - self.theta), 2 * np.pi)       # radians the beam has passed
        ahead = 2 * np.pi - behind
        beam = np.where(ahead < 0.5, np.exp(-(ahead / 0.18) ** 2), np.exp(-behind / 1.2))
        beam = beam * self.fade_in + 0.3 * gauss(self.r, 0, 0.35)
        return (self.base() + self.color(int(turns))[None, :] * beam[:, None]) * self.punch(f)


class Inward(SpatialScene):
    """Rings close in from the edges of the room towards the centre, one every two bars, and the
    centre glows in the ring's colour as it arrives."""

    PERIOD = 8.0

    def render(self, dt, f, ev, prog):
        self.step(dt, f)
        k, p = divmod(self.bt / self.PERIOD, 1.0)
        rad = (self.R + 0.6) * (1 - p ** 1.5)             # speeds up a little as it closes in
        ring = front(-self.r, -rad)                       # moving inwards: the tail is outside it
        core = gauss(self.r, 0, 0.6) * (np.exp(-p * 2.0) * 0.85 + 0.15)
        out = self.base() + self.color(int(k))[None, :] * ring[:, None]
        return (out + self.color(int(k) - 1)[None, :] * core[:, None]) * self.punch(f)


class Spiral(SpatialScene):
    """Two broad spiral arms turn round the centre of the room, once every three bars."""

    ARMS, PITCH, TURN = 2, 3.6, 12.0                      # wide pitch: each arm is one broad curve across the room

    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self.dir = self.shared.choice([-1, 1])

    def render(self, dt, f, ev, prog):
        self.step(dt, f)
        v = self.ARMS * (self.dir * self.theta / (2 * np.pi) - self.r / self.PITCH - self.bt / self.TURN)
        dv = v - np.round(v)                              # -0.5..0.5 from the nearest arm
        arm = np.exp(-(dv / 0.14) ** 2) * smoothstep(self.r / 0.4)
        which = np.mod(np.round(v), self.ARMS).astype(int)
        col = np.array([self.color(i) for i in range(self.ARMS)])[which]
        return (self.base() + col * arm[:, None]) * self.punch(f)


class Orbit(SpatialScene):
    """Three balls of the album colours circle the room, once every three bars, with tails behind them."""

    TURN = 12.0

    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self.dir = self.shared.choice([-1, 1])
        self.a0 = self.shared.uniform(0, 2 * np.pi)
        self.m = min(3, max(2, len(self.colors)))
        self.radii = self.size * 0.34

    def render(self, dt, f, ev, prog):
        self.step(dt, f)
        self.trail *= np.exp(-dt * 2.0)
        for j in range(self.m):
            a = self.a0 + self.dir * 2 * np.pi * (self.bt / self.TURN + j / self.m)
            p = self.c + self.radii * np.array([np.cos(a), np.sin(a)])
            ball = np.exp(-(np.hypot(*(self.xy - p).T) / 0.45) ** 2)
            self.trail = np.maximum(self.trail, self.color(j)[None, :] * ball[:, None])
        return (self.base() + self.trail) * self.punch(f)


class Bounce(SpatialScene):
    """Balls fly round the room and bounce off the walls, taking the next album colour at every
    bounce; their tails show the path."""

    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        r = self.shared
        self.m = 2
        self.margin = 0.3
        self.p = self.lo + self.margin + r.uniform(0, 1, (self.m, 2)) * (self.size - 2 * self.margin)
        ang = r.uniform(0, 2 * np.pi, self.m)
        self.v = np.stack([np.cos(ang), np.sin(ang)], 1)
        self.ci = np.arange(self.m)

    def render(self, dt, f, ev, prog):
        self.step(dt, f)
        speed = 1.1 * self.pace(f)                       # metres a second
        lo, hi = self.lo + self.margin, self.hi - self.margin
        self.trail *= np.exp(-dt * 1.6)
        for j in range(self.m):
            self.p[j] += self.v[j] * speed * dt
            for ax in (0, 1):
                if self.p[j, ax] < lo[ax] or self.p[j, ax] > hi[ax]:
                    self.p[j, ax] = np.clip(self.p[j, ax], lo[ax], hi[ax])
                    self.v[j, ax] *= -1
                    self.ci[j] += self.m
            ball = np.exp(-(np.hypot(*(self.xy - self.p[j]).T) / 0.45) ** 2)
            self.trail = np.maximum(self.trail, self.color(int(self.ci[j]))[None, :] * ball[:, None])
        return (self.base() + self.trail) * self.punch(f)


class Corners(SpatialScene):
    """Every bar a ring rolls out from the next corner of the room, going round clockwise."""

    SPEED = 1.1

    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        lo, hi = self.lo, self.hi
        corners = np.array([[lo[0], lo[1]], [hi[0], lo[1]], [hi[0], hi[1]], [lo[0], hi[1]]])
        self.dist = [np.hypot(*(self.xy - c).T) for c in corners]
        self.start = int(self.shared.integers(0, 4))
        self.rings = []                                   # [radius, ring number]
        self.count = 0

    def render(self, dt, f, ev, prog):
        for _ in range(self.step(dt, f, every=4)):
            self.rings.append([0.0, self.start + self.count])
            self.count += 1
        out = self.base()
        grow = dt * self.SPEED * self.pace(f)
        for r in self.rings:
            r[0] += grow
        self.rings = [r for r in self.rings if r[0] < 2 * self.R + 0.8][-8:]
        for rad, k in self.rings:
            ring = front(self.dist[k % 4], rad, EDGE, 0.45) * smoothstep(rad / 0.6) * (1 - 0.45 * min(1.0, rad / (2 * self.R)))
            out = out + self.color(k)[None, :] * ring[:, None]
        return out * self.punch(f)


# ------------------------------------------------------- calm fields ----
class Curtains(SpatialScene):
    """Broad curtains of the album colours drift slowly across the room in one direction, like an
    aurora seen from below."""

    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        r = self.shared
        ang = r.uniform(0, 2 * np.pi)
        main = np.array([np.cos(ang), np.sin(ang)])
        # waves 3-5 m long, all roughly along the drift direction, so the bands travel one way
        self.k = np.array([np.array([np.cos(ang + r.uniform(-0.5, 0.5)), np.sin(ang + r.uniform(-0.5, 0.5))])
                           * 2 * np.pi / r.uniform(3.0, 5.0) for _ in range(3)])
        self.w = r.uniform(0.45, 0.7, 3)                  # radians a second (~0.25-0.45 m/s)
        self.p = r.uniform(0, 2 * np.pi, 3)
        self.main = main
        self.along = [self.rows(lambda xy, j=j: xy @ self.k[j]) for j in range(3)]   # (the LEDs don't move)

    def render(self, dt, f, ev, prog):
        self.step(dt, f)
        t = self.clock * self.pace(f) / 0.8
        v = sum(np.sin(self.along[j] - self.w[j] * t + self.p[j]) / (j + 1) for j in range(3)) / 1.83
        v = 0.5 + 0.5 * v
        col = self.pal(v * 1.2 + 0.02 * t)
        level = 0.06 + 0.94 * smoothstep((v - 0.42) * 2.6)
        return col * level[:, None]


class Breathe(SpatialScene):
    """The light swells out from the centre of the room and draws back in, once every two bars."""

    PERIOD = 8.0

    def render(self, dt, f, ev, prog):
        self.step(dt, f)
        s = 0.5 - 0.5 * np.cos(2 * np.pi * self.bt / self.PERIOD)       # 0 = in, 1 = out
        rad = 0.5 + s * (self.R + 0.3)
        lit = smoothstep((rad - self.r) / 0.9 + 0.5)
        col = self.pal(self.r / (self.R + 0.5) * 0.7 + 0.02 * self.clock)
        level = DIM + (1 - DIM) * lit * (0.55 + 0.45 * smoothstep(1 - self.r / (rad + 0.01)))
        return col * level[:, None]


class Lanterns(SpatialScene):
    """Soft lanterns of the album colours glow up and fade at places along the tubes; when one has
    faded it comes back somewhere else."""

    COUNT = 6

    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self.points = self.room_points()
        r = self.shared
        self.where = self.points[r.integers(0, len(self.points), self.COUNT)]
        self.length = r.uniform(5.0, 9.0, self.COUNT)     # seconds from dark to dark
        self.age = r.uniform(0, 1, self.COUNT) * self.length

    def render(self, dt, f, ev, prog):
        self.step(dt, f)
        out = self.base()
        self.age += dt * self.pace(f) / 0.8
        for j in range(self.COUNT):
            if self.age[j] >= self.length[j]:             # faded out: light up somewhere else
                self.age[j] -= self.length[j]
                self.where[j] = self.points[self.shared.integers(0, len(self.points))]
            glow = np.sin(np.pi * self.age[j] / self.length[j]) ** 2
            spot = np.exp(-(np.hypot(*(self.xy - self.where[j]).T) / 0.55) ** 2) * glow
            out = out + self.color(j)[None, :] * spot[:, None]
        return out


class Tide(SpatialScene):
    """Colour fills the room from one side like water; the waterline rolls slowly back and forth
    across the room, in and out every eight bars, with a soft foam edge."""

    PERIOD = 32.0

    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        ang = self.shared.integers(0, 4) * np.pi / 2 + self.shared.uniform(-0.3, 0.3)
        d = np.array([np.cos(ang), np.sin(ang)])
        self.u = self.rows(lambda xy: (xy - self.c) @ d)  # metres along the tide's direction
        self.v = self.rows(lambda xy: (xy - self.c) @ np.array([-d[1], d[0]]))
        self.half = abs(self.size[0] / 2 * d[0]) + abs(self.size[1] / 2 * d[1])

    def render(self, dt, f, ev, prog):
        self.step(dt, f)
        s = 0.5 - 0.5 * np.cos(2 * np.pi * self.bt / self.PERIOD)
        line = -self.half * 0.8 + s * self.half * 1.6 + 0.15 * np.sin(self.v * 2.2 + self.clock * 0.8)
        under = line - self.u                              # > 0: under water
        wet = smoothstep(under / 0.9 + 0.5)
        col = self.pal(0.15 + 0.25 * np.clip(under, 0, 3) + 0.01 * self.clock)
        foam = gauss(under, 0, 0.3)
        out = col * (DIM + (0.75 - DIM) * wet)[:, None] + self.color(0)[None, :] * foam[:, None] * 0.45
        return out


SPATIAL = {"ripples": Ripples, "sweep": Sweep, "radar": Radar, "inward": Inward, "spiral": Spiral,
           "orbit": Orbit, "bounce": Bounce, "corners": Corners,
           "curtains": Curtains, "breathe": Breathe, "lanterns": Lanterns, "tide": Tide}
SPATIAL_INFO = {
    "ripples":  ("Ripples", "A soft ring spreads from the centre of the room every bar", ["groovy", "3D"]),
    "sweep":    ("Sweep", "A wall of light crosses the room, turning a quarter each time", ["groovy", "3D"]),
    "radar":    ("Radar", "A beam turns slowly round the centre of the room with a long trail", ["moody", "3D"]),
    "inward":   ("Inward", "Rings close in on the centre of the room, which glows as they arrive", ["calm", "3D"]),
    "spiral":   ("Spiral", "Two broad spiral arms turn slowly round the centre of the room", ["dreamy", "3D"]),
    "orbit":    ("Orbit", "Three balls of colour circle the room, with tails behind them", ["calm", "3D"]),
    "bounce":   ("Bounce", "Balls fly round the room and bounce off the walls, new colour every bounce", ["groovy", "3D"]),
    "corners":  ("Corners", "A ring rolls out from each corner of the room in turn, going round", ["moody", "3D"]),
    "curtains": ("Curtains", "Broad curtains of colour drift slowly across the room, like an aurora", ["calm", "dreamy", "3D"]),
    "breathe":  ("Breathe", "The light swells out from the centre of the room and draws back in", ["calm", "3D"]),
    "lanterns": ("Lanterns", "Soft lanterns glow up and fade at places along the tubes", ["calm", "cozy", "3D"]),
    "tide":     ("Tide", "Colour fills the room like water; the waterline rolls slowly back and forth", ["calm", "moody", "3D"]),
}
# which genres Music sync gives them (as well as the classic scenes)
SPATIAL_GENRES = {
    "ripples":  ["jazz", "soul", "funk", "disco", "afro", "latin", "electronic"],
    "sweep":    ["house", "deep house", "dance", "edm", "pop"],
    "radar":    ["techno", "trance", "drum", "breakbeat", "industrial"],
    "inward":   ["classical", "soundtrack", "score", "piano"],
    "spiral":   ["chill", "lo-fi", "lofi", "psych"],
    "orbit":    ["indie", "alternative", "singer"],
    "bounce":   ["hip-hop", "hip hop", "rap", "r&b", "trap", "k-pop"],
    "corners":  ["rock", "metal", "punk", "grunge", "blues"],
    "curtains": ["ambient", "new age", "meditat", "drone", "electronic"],
    "breathe":  ["classical", "piano", "chill", "downtempo", "ambient"],
    "lanterns": ["folk", "acoustic", "singer", "jazz", "soul", "alternative"],
    "tide":     ["dub", "reggae", "trip hop", "downtempo", "lo-fi", "house"],
}
