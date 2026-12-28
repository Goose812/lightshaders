"""Fun data modes: the weather outside, the northern lights forecast, the electricity
spot price and the sun's position - each turned into a calm, living light scene.

They are SceneModes (see modes_base): fetch() runs on a background thread, looks
something up and returns (look, drive, status). The visuals come from two scenes
defined here and registered in scenes.SCENES (not in the manual menu):

    fun_sky     a soft drifting colour field with optional layers - raindrops and
                splashes, drifting snowflakes, twinkling stars, shooting stars, sun
                glints, lightning, a restless ember flicker and warning pops
    fun_aurora  northern-lights curtains with rays, pulsing patches and surges

Both read their parameters from look["fx"] and can be *retargeted*: when a new
fetch only changes numbers (temperature, wind, price, sun elevation...) the running
scene eases towards them over a few seconds instead of restarting, so refreshes
are seamless. A new state (rain -> clear, cheap -> expensive, dusk -> night) gets a
new seed and the normal SceneMode crossfade.

Data sources (no keys): Open-Meteo, NOAA SWPC, elprisetjustnu.se; daylight is
computed locally (NOAA solar position formula).
"""

import calendar
import math
import time
import zlib
from datetime import datetime, timedelta, timezone

import numpy as np
import requests

import scenes
from modes_base import SceneMode, hex_to_rgb, make_look, rgb_to_hex
from scenes import WHITE, Lightning, Noise, Scene, Sparkles, Stars, mix, smoothstep

TIMEOUT = 8
OFFLINE_RETRY = 60                 # seconds between retries while showing the offline look
DEFAULT_LOCATION = {"name": "Stockholm", "lat": 59.33, "lon": 18.07}

http = requests.Session()
http.headers["User-Agent"] = "ledsync/2.0 (home WLED room lights)"


# ================================================================ helpers ====
def location(settings):
    loc = (settings or {}).get("location") or {}
    try:
        return (str(loc.get("name") or "Here"), float(loc["lat"]), float(loc["lon"]))
    except (KeyError, TypeError, ValueError):
        d = DEFAULT_LOCATION
        return d["name"], d["lat"], d["lon"]


def seed_of(*parts):
    return zlib.crc32("|".join(map(str, parts)).encode()) & 0x7FFFFFFF


def rgb(c):
    return hex_to_rgb(c) if isinstance(c, str) else np.asarray(c, float)


def cols4(colors):
    """Exactly four RGB colours (cycled), so looks can be eased into each other."""
    c = [rgb(x) for x in colors]
    return np.array([c[i % len(c)] for i in range(4)])


def ramp(x, stops):
    """Piecewise-linear colour/number ramp: stops = [(x, value), ...] sorted by x."""
    xs = [s[0] for s in stops]
    vals = [np.asarray(rgb(s[1]) if isinstance(s[1], str) else s[1], float) for s in stops]
    if x <= xs[0]:
        return vals[0].copy()
    for (x0, v0), (x1, v1) in zip(zip(xs, vals), zip(xs[1:], vals[1:])):
        if x <= x1:
            k = (x - x0) / (x1 - x0) if x1 > x0 else 1.0
            return v0 + (v1 - v0) * k
    return vals[-1].copy()


def blend_dicts(stops, x):
    """Interpolate dicts of numbers/colour lists keyed by position x."""
    keys = stops[0][1].keys()
    return {k: ramp(x, [(p, d[k] if not isinstance(d[k], list) else cols4(d[k])) for p, d in stops])
            for k in keys}


def norm_hex(c):
    """A colour for the UI swatches: full brightness, whatever the LED level."""
    c = np.asarray(c, float)
    return rgb_to_hex(c / max(float(c.max()), 1e-6))


def fmt_dur(seconds):
    m = int(round(max(seconds, 0) / 60))
    if m < 60:
        return f"{m} min"
    h, m = divmod(m, 60)
    return f"{h} h {m} min" if m else f"{h} h"


# Swedish time without tzdata (Windows has no zoneinfo database): CET/CEST, EU rules.
def _last_sunday_utc(year, month):
    day = max(d for d in range(25, 32) if calendar.weekday(year, month, d) == 6)
    return calendar.timegm((year, month, day, 1, 0, 0))


def se_time(ts=None):
    ts = time.time() if ts is None else ts
    y = time.gmtime(ts).tm_year
    off = 7200 if _last_sunday_utc(y, 3) <= ts < _last_sunday_utc(y, 10) else 3600
    return datetime.fromtimestamp(ts, timezone(timedelta(seconds=off)))


def hhmm(ts):
    return se_time(ts).strftime("%H:%M")


# ================================================================== sun =====
def sun_elevation(lat, lon, ts):
    """Geometric solar elevation in degrees (NOAA solar calculator formula).
    ts: unix time(s), scalar or array."""
    ts = np.asarray(ts, float)
    rad, deg = np.radians, np.degrees
    jc = (ts / 86400 + 2440587.5 - 2451545) / 36525
    L0 = (280.46646 + jc * (36000.76983 + jc * 0.0003032)) % 360
    M = rad(357.52911 + jc * (35999.05029 - 0.0001537 * jc))
    e = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc)
    C = (np.sin(M) * (1.914602 - jc * (0.004817 + 0.000014 * jc))
         + np.sin(2 * M) * (0.019993 - 0.000101 * jc) + np.sin(3 * M) * 0.000289)
    omega = rad(125.04 - 1934.136 * jc)
    app = rad(L0 + C - 0.00569 - 0.00478 * np.sin(omega))
    eps0 = 23 + (26 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60) / 60
    eps = rad(eps0 + 0.00256 * np.cos(omega))
    decl = np.arcsin(np.sin(eps) * np.sin(app))
    y = np.tan(eps / 2) ** 2
    L0r = rad(L0)
    eqt = 4 * deg(y * np.sin(2 * L0r) - 2 * e * np.sin(M) + 4 * e * y * np.sin(M) * np.cos(2 * L0r)
                  - 0.5 * y * y * np.sin(4 * L0r) - 1.25 * e * e * np.sin(2 * M))
    tst = ((ts % 86400) / 60 + eqt + 4 * lon) % 1440
    ha = rad(tst / 4 - 180)
    la = rad(lat)
    cosz = np.sin(la) * np.sin(decl) + np.cos(la) * np.cos(decl) * np.cos(ha)
    return 90 - deg(np.arccos(np.clip(cosz, -1, 1)))


SUNRISE_ALT = -0.833                # refraction + the sun's radius


def sun_events(lat, lon, now, hours_back=50, hours_ahead=40):
    """Times the sun crosses the interesting elevations, around `now`.
    Returns {(threshold, "up"|"down"): [unix times, sorted]}."""
    t = (now // 60) * 60 + np.arange(-hours_back * 60, hours_ahead * 60 + 1) * 60.0
    h = sun_elevation(lat, lon, t)
    out = {}
    for thr in (SUNRISE_ALT, 6.0, -6.0, -12.0, 0.0):
        d = h - thr
        i = np.nonzero(np.sign(d[:-1]) != np.sign(d[1:]))[0]
        for j in i:
            tc = t[j] + 60 * d[j] / (d[j] - d[j + 1])
            out.setdefault((thr, "up" if d[j + 1] > d[j] else "down"), []).append(float(tc))
    return out


def next_event(ev, key, now):
    return next((t for t in ev.get(key, []) if t > now), None)


def last_event(ev, key, now):
    return next((t for t in reversed(ev.get(key, [])) if t <= now), None)


def day_length(ev, day_start):
    """Seconds of daylight in the 24 h from day_start (Swedish midnight)."""
    ups = [t for t in ev.get((SUNRISE_ALT, "up"), []) if day_start <= t < day_start + 86400]
    downs = [t for t in ev.get((SUNRISE_ALT, "down"), []) if day_start <= t < day_start + 86400]
    if not ups and not downs:
        return None
    rise = ups[0] if ups else day_start
    sett = downs[-1] if downs else day_start + 86400
    return max(0.0, sett - rise)


# =============================================================== scenes =====
_OFF = np.arange(-3, 4)


def splat(buf, pos, amp, col, width=1.0, op=np.add):
    """Draw soft dots (sub-pixel positions) into buf. pos/amp: (k,), col: (3,) or (k, 3)."""
    pos = np.asarray(pos, float)
    if pos.size == 0:
        return
    n = len(buf)
    width = np.broadcast_to(np.asarray(width, float), pos.shape)
    idx = np.floor(pos).astype(int)[:, None] + _OFF[None, :]
    w = np.exp(-0.5 * ((idx - pos[:, None]) / width[:, None]) ** 2) * np.asarray(amp, float).reshape(-1, 1)
    col = np.broadcast_to(np.asarray(col, float), (len(pos), 3))
    ok = (idx >= 0) & (idx < n)
    contrib = w[:, :, None] * col[:, None, :]
    op.at(buf, idx[ok], contrib[ok])


class Eased:
    """Scene parameters that glide towards new targets instead of jumping."""

    def __init__(self, params, tau=4.0):
        self.cur = {k: np.array(v, float) for k, v in params.items()}
        self.tgt = {k: v.copy() for k, v in self.cur.items()}
        self.tau = tau

    def set(self, params):
        for k, v in params.items():
            v = np.array(v, float)
            if k not in self.cur or self.cur[k].shape != v.shape:
                self.cur[k] = v.copy()
            self.tgt[k] = v

    def step(self, dt):
        a = 1 - math.exp(-dt / self.tau)
        for k, v in self.cur.items():
            v += (self.tgt[k] - v) * a
        return self.cur


SKY_DEFAULTS = dict(
    cols=cols4(["#ffd8a8", "#ffc890", "#ffe6c8", "#ffb880"]),
    level=0.7,          # overall brightness of the colour field (perceptual)
    contrast=0.35,      # 0 = flat wash (fog), 1 = deep lumps of light and dark
    speed=0.4,          # drift speed of the field
    breath=0.05,        # depth of the slow breathing
    breath_hz=0.08,     # breathing rate
    flicker=0.0,        # restless ember flicker 0..1
    pops=0.0,           # warning blooms per second per strip
    pop_col=(1.0, 0.25, 0.1),
    rain=0.0,           # raindrops per second per strip
    drop_col=(0.7, 0.85, 1.0),
    drop_speed=80.0,    # LEDs per second
    flakes=0.0,         # snowflakes per second per strip
    flake_col=(0.8, 0.9, 1.0),
    flake_drift=1.5,    # LEDs per second
    stars=0.0,          # twinkling stars 0..1.5
    meteors=0.0,        # shooting stars per minute per strip
    glints=0.0,         # sun glints per second per strip
    glint_col=(1.0, 0.75, 0.3),
    thunder=0.0,        # lightning strikes per minute (shared by all strips)
    bolt_len=90.0,      # typical bolt length in LEDs
    sky_flash=0.5,      # how much the whole sky lights up with a strike
    flash_col=(0.75, 0.8, 1.0),
)


class FunSky(Scene):
    """A soft drifting colour field plus weather/time-of-day layers (see SKY_DEFAULTS)."""

    def __init__(self, n, look, rng):
        super().__init__(n, look, rng)
        self.P = Eased({**SKY_DEFAULTS, **look.get("fx", {})})
        self.cn = Noise(rng, rng.uniform(0.35, 0.6))
        self.ln = Noise(rng, rng.uniform(0.6, 1.0))
        self.bn = Noise(rng, 0.4)
        self.bphase = rng.uniform(0, 2 * np.pi)
        self.flick = rng.random(n)
        self.trail = np.zeros((n, 3))
        self.drops = np.zeros((0, 5))       # pos, vel, age, life, amp
        self.splash = np.zeros((0, 4))      # pos, age, life, amp
        self.flakes = np.zeros((0, 7))      # pos, vel, age, life, amp, width, phase
        self.meteors = np.zeros((0, 4))     # pos, vel, age, life
        self.pops = []
        self.glints = Sparkles(n, rng, 5.0)
        self.star_layers = [Stars(n, look, rng), Stars(n, look, rng)]
        self.bolts = Lightning(n, rng, np.array([0.8, 0.85, 1.0]))
        self.sched = np.random.default_rng([look["seed"], 4242])   # same on every strip
        self.storm_clock, self.next_strike = 0.0, float(self.sched.uniform(0.1, 0.6))
        self.flash, self.reflash = 0.0, -1.0

    def retarget(self, look):
        self.P.set(look.get("fx", {}))

    def render(self, dt, f, ev, prog):
        p = self.P.step(dt)
        n, x, rng = self.n, self.x, self.rng
        self.clock += dt * float(p["speed"]) * (0.7 + 0.6 * f["smooth"])
        self.bphase += dt * 2 * np.pi * float(p["breath_hz"]) * (0.7 + 0.3 * self.tempo(f))

        # colour field
        ci = smoothstep((self.cn(x, self.clock) - 0.5) * 2.4 + 0.5)
        cols = p["cols"]
        pos = np.linspace(0, 1, len(cols))
        col = np.stack([np.interp(ci, pos, cols[:, c]) for c in range(3)], 1)
        con = float(p["contrast"])
        lum = 1 - con + con * smoothstep((self.ln(x, self.clock * 1.3) - 0.3) * 2.2)
        lum = lum * (1 + float(p["breath"]) * np.sin(self.bphase + 2.5 * self.bn(x, self.clock * 0.5)))
        fl = float(p["flicker"])
        if fl > 0.01:
            self.flick += (rng.random(n) - self.flick) * min(1.0, dt * 9)
            lum = lum * (1 - fl * 0.65 * self.flick ** 1.5)
        out = col * (float(p["level"]) * lum)[:, None]

        # raindrops: short bright streaks that end in a tiny splash
        self.trail *= math.exp(-dt * 13)
        k = self.poisson(float(p["rain"]), dt)
        if k:
            sp = float(p["drop_speed"])
            new = np.column_stack([rng.uniform(0, n, k), rng.choice([-1, 1], k) * sp * rng.uniform(0.7, 1.3, k),
                                   np.zeros(k), rng.uniform(0.05, 0.14, k), rng.uniform(0.6, 1.0, k)])
            self.drops = np.vstack([self.drops, new])[-120:]
        if len(self.drops):
            d = self.drops
            old = d[:, 0].copy()
            d[:, 0] += d[:, 1] * dt
            d[:, 2] += dt
            fade = d[:, 4] * (1 - (d[:, 2] / d[:, 3]) ** 2).clip(0, 1)
            for s in (0.33, 0.66, 1.0):
                splat(self.trail, old + (d[:, 0] - old) * s, fade, p["drop_col"], 0.8, np.maximum)
            dead = d[:, 2] >= d[:, 3]
            if dead.any():
                sp_new = np.column_stack([d[dead, 0], np.zeros(dead.sum()), rng.uniform(0.35, 0.6, dead.sum()),
                                          d[dead, 4] * 0.5])
                self.splash = np.vstack([self.splash, sp_new])[-120:]
            self.drops = d[~dead]
        if len(self.splash):
            s = self.splash
            s[:, 1] += dt
            s = s[s[:, 1] < s[:, 2]]
            kk = s[:, 1] / s[:, 2]
            r = 2 + 20 * s[:, 1]
            amp = s[:, 3] * (1 - kk) ** 2
            wid = 0.8 + 1.4 * kk
            splat(out, np.concatenate([s[:, 0] - r, s[:, 0] + r]), np.concatenate([amp, amp]),
                  p["drop_col"], np.concatenate([wid, wid]))
            self.splash = s

        # shooting stars
        k = self.poisson(float(p["meteors"]) / 60, dt)
        if k:
            new = np.column_stack([rng.uniform(0, n, k), rng.choice([-1, 1], k) * rng.uniform(140, 260, k),
                                   np.zeros(k), rng.uniform(0.3, 0.55, k)])
            self.meteors = np.vstack([self.meteors, new])
        if len(self.meteors):
            m = self.meteors
            old = m[:, 0].copy()
            m[:, 0] += m[:, 1] * dt
            m[:, 2] += dt
            amp = np.sin(np.pi * np.clip(m[:, 2] / m[:, 3], 0, 1)) ** 0.6
            for s in (0.25, 0.5, 0.75, 1.0):
                splat(self.trail, old + (m[:, 0] - old) * s, amp, (0.8, 0.88, 1.0), 0.9, np.maximum)
            self.meteors = m[m[:, 2] < m[:, 3]]
        out += self.trail

        # snowflakes drifting and wobbling, fading in and out
        k = self.poisson(float(p["flakes"]), dt)
        if k:
            dr = float(p["flake_drift"])
            new = np.column_stack([rng.uniform(0, n, k), rng.choice([-1, 1], k) * dr * rng.uniform(0.5, 1.5, k),
                                   np.zeros(k), rng.uniform(2.5, 6.0, k), rng.uniform(0.45, 1.0, k),
                                   rng.uniform(0.6, 1.1, k), rng.uniform(0, 6.3, k)])
            self.flakes = np.vstack([self.flakes, new])[-200:]
        if len(self.flakes):
            fk = self.flakes
            fk[:, 2] += dt
            fk[:, 0] += (fk[:, 1] + 1.5 * np.sin(1.7 * fk[:, 2] + fk[:, 6])) * dt
            fk = fk[fk[:, 2] < fk[:, 3]]
            env = np.sin(np.pi * fk[:, 2] / fk[:, 3]) ** 1.5
            splat(out, fk[:, 0], fk[:, 4] * env * 0.85, p["flake_col"], fk[:, 5])
            self.flakes = fk

        # stars, sun glints
        st = float(p["stars"])
        if st > 0.02:
            tmp = np.zeros((n, 3))
            for layer in self.star_layers:
                layer.apply(tmp, dt, f, ev)
            out += tmp * st
        self.glints.add(self.poisson(float(p["glints"]), dt), p["glint_col"], 0.85)
        out += self.glints.step(dt)

        # warning pops: rings that bloom out of nowhere (expensive power)
        for _ in range(self.poisson(float(p["pops"]), dt)):
            self.pops.append([rng.uniform(0, n), 0.0, rng.uniform(0.7, 1.2), rng.uniform(14, 26)])
        alive = []
        for pp in self.pops:
            pp[1] += dt
            c, age, life, speed = pp
            if age >= life:
                continue
            kk, r = age / life, speed * age
            w = 1.2 + 3.0 * kk
            ring = scenes.gauss(x, c - r, w) + scenes.gauss(x, c + r, w) + 0.6 * scenes.gauss(x, c, 2 + r * 0.5)
            out += ring[:, None] * p["pop_col"] * (0.85 * (1 - kk) ** 2)
            alive.append(pp)
        self.pops = alive[-12:]

        # lightning: strike times come from a shared schedule so every strip flashes together
        self.storm_clock += dt * float(p["thunder"]) / 60
        while self.storm_clock >= self.next_strike:
            self.next_strike += float(self.sched.uniform(0.35, 1.0) + self.sched.exponential(0.35))
            self.flash = 1.0
            if self.sched.random() < 0.5:
                self.reflash = float(self.sched.uniform(0.12, 0.35))
            if rng.random() < 0.7:
                L = float(p["bolt_len"])
                self.bolts.strike(int(np.clip(rng.uniform(0.5, 1.6) * L, 6, n)))
        if self.reflash > 0:
            self.reflash -= dt
            if self.reflash <= 0:
                self.flash = max(self.flash, 0.8)
        self.bolts.color = np.asarray(p["flash_col"])
        self.bolts.apply(out, dt)
        if self.flash > 0.01:
            out += p["flash_col"] * (self.flash * float(p["sky_flash"]) * rng.uniform(0.5, 1.0))
            self.flash *= math.exp(-dt * 7)
        return out


AURORA_DEFAULTS = dict(
    green=(0.24, 1.0, 0.43), teal=(0.1, 0.9, 0.7),
    fringe_col=(0.56, 0.36, 1.0), red_col=(1.0, 0.2, 0.3),
    level=0.5, activity=0.2, speed=0.3, fringe=0.15, red=0.0,
    pulse=0.05, surges=0.0, stars=1.0, sparkle=0.0,
)


class FunAurora(Scene):
    """Northern lights: drifting curtains with fine rays, coloured fringes,
    pulsing patches and (in a storm) bright surges racing along."""

    def __init__(self, n, look, rng):
        super().__init__(n, look, rng)
        self.P = Eased({**AURORA_DEFAULTS, **look.get("fx", {})})
        self.cn = Noise(rng, rng.uniform(0.7, 1.0))
        self.hn = Noise(rng, 0.5)
        self.rn = Noise(rng, rng.uniform(8, 11), octaves=3)
        self.pn = Noise(rng, 2.0)
        self.fn = Noise(rng, 0.9)
        self.tr = self.tp = 0.0
        self.surges = []
        self.star_layers = [Stars(n, look, rng), Stars(n, look, rng)]
        self.glitter = Sparkles(n, rng, 3.0)

    def retarget(self, look):
        self.P.set(look.get("fx", {}))

    def render(self, dt, f, ev, prog):
        p = self.P.step(dt)
        n, x, rng = self.n, self.x, self.rng
        act = float(p["activity"])
        self.clock += dt * float(p["speed"]) * (0.7 + 0.6 * f["smooth"])
        self.tr += dt * (0.3 + 2.2 * act)
        self.tp += dt

        cur = smoothstep((self.cn(x, self.clock) - 0.3 + 0.1 * act) * 2.3)
        rays = 1 + act * 1.1 * (self.rn(x, self.tr) - 0.5) * 2
        pulse = 1 + float(p["pulse"]) * np.sin(2 * np.pi * 0.22 * self.tp + 9 * self.pn(x, self.clock * 0.3))
        for _ in range(self.poisson(float(p["surges"]) / 60, dt)):
            self.surges.append([rng.uniform(0, n), rng.choice([-1, 1]) * rng.uniform(25, 90), 0.0,
                                rng.uniform(1.5, 3.5), rng.uniform(18, 45)])
        surge = np.zeros(n)
        alive = []
        for s in self.surges:
            s[0] += s[1] * dt
            s[2] += dt
            if s[2] < s[3]:
                surge += scenes.gauss(x, s[0], s[4]) * np.sin(np.pi * s[2] / s[3])
                alive.append(s)
        self.surges = alive[-8:]

        lum = cur ** 1.3 * np.clip(rays, 0.05, None) * pulse * (1 + 1.2 * surge)
        hue = smoothstep((self.hn(x, self.clock * 0.6) - 0.35) * 2.5)
        col = mix(p["green"], p["teal"], hue[:, None])
        edge = 4 * cur * (1 - cur)
        region = smoothstep((self.fn(x, self.clock * 0.8) - 0.45) * 3)
        fr = np.clip(float(p["fringe"]) * (0.35 * edge + 0.75 * region + 0.6 * surge), 0, 1)
        col = mix(col, p["fringe_col"], fr[:, None])
        level = float(p["level"])
        out = col * (lum * level)[:, None]
        red = float(p["red"])
        if red > 0.01:                                # high red glow above the curtains in big storms
            halo = smoothstep(cur * 3) * (1 - cur) + 0.3 * surge
            out += p["red_col"] * (halo * red * level * 0.7)[:, None]
        st = float(p["stars"])
        if st > 0.02:
            tmp = np.zeros((n, 3))
            for layer in self.star_layers:
                layer.apply(tmp, dt, f, ev)
            out += tmp * (st * (1 - 0.7 * cur))[:, None]
        self.glitter.add(self.poisson(float(p["sparkle"]), dt), mix(WHITE, p["fringe_col"], 0.4), 0.8)
        return out + self.glitter.step(dt) ** 1.5


scenes.SCENES["fun_sky"] = FunSky
scenes.SCENES["fun_aurora"] = FunAurora


def build(scene, fx, *, seed, title, drive, status):
    """(look, drive, status) with the fx parameters for our scenes."""
    shown = [c for c in (fx.get("cols") if "cols" in fx else [fx.get("green"), fx.get("teal"), fx.get("fringe_col")])]
    look = make_look([norm_hex(c) for c in shown], scene, title=title, seed=seed)
    look["fx"] = {k: np.asarray(v, float) for k, v in fx.items()}
    status.setdefault("colors", [norm_hex(c) for c in shown])
    status.setdefault("image", None)
    return look, drive, status


# ================================================================ modes =====
class FunMode(SceneMode):
    """SceneMode + seamless refreshes, an offline fallback and smarter retry timing."""

    crossfade = 4.0
    retry = OFFLINE_RETRY

    def __init__(self, ctx):
        super().__init__(ctx)
        self.offline = False

    # subclasses: live() -> result (may raise), fallback() -> result without network
    def live(self):
        raise NotImplementedError

    def fallback(self):
        raise NotImplementedError

    def fetch(self):
        try:
            res = self.live()
            self.offline = False
            return res
        except Exception as e:
            if self.show is not None and not self.offline:
                raise                          # keep the previous (real) look
            self.ctx.log(f"! {self.name}: {e!r} - showing the offline look")
            self.offline = True
            return self.fallback()

    def next_wait(self):
        return min(self.refresh, self.retry) if self.offline else self.refresh

    def _loop(self, stop):
        while not stop.is_set():
            wait = None
            try:
                self._pending = self.fetch()
            except Exception as e:
                self.ctx.log(f"! {self.name}: {e!r}")
                wait = min(self.refresh, 120)
            stop.wait(wait or self.next_wait())

    def render(self, dt, now):
        pend = self._pending
        if pend is not None and self.show is not None:
            look = pend[0]
            old = self.show.look
            if (look["scene"] == old["scene"] and look["seed"] == old["seed"]
                    and look["motifs"] == old["motifs"]
                    and all(hasattr(sc, "retarget") for sc, _, _ in self.show.parts)):
                self._pending = None           # same state, new numbers: glide there
                for sc, _, _ in self.show.parts:
                    sc.retarget(look)
                self.driver.set(**pend[1])
                self.info = pend[2]
                pend = None
        had_show = self.show is not None
        frames = super().render(dt, now)
        if pend is not None and had_show:
            self.show.reveal_at = now - 60     # crossfade only, no sparkle-in on refreshes
        return frames


# ------------------------------------------------------------- weather ------
WMO = {
    0: ("Clear sky", "clear", 0.0), 1: ("Mainly clear", "clear", 0.0), 2: ("Partly cloudy", "partly", 0.0),
    3: ("Overcast", "cloudy", 0.0), 45: ("Fog", "fog", 0.0), 48: ("Freezing fog", "fog", 0.0),
    51: ("Light drizzle", "rain", 0.12), 53: ("Drizzle", "rain", 0.22), 55: ("Dense drizzle", "rain", 0.32),
    56: ("Freezing drizzle", "rain", 0.2), 57: ("Dense freezing drizzle", "rain", 0.35),
    61: ("Light rain", "rain", 0.4), 63: ("Rain", "rain", 0.6), 65: ("Heavy rain", "rain", 0.9),
    66: ("Light freezing rain", "rain", 0.45), 67: ("Freezing rain", "rain", 0.8),
    71: ("Light snow", "snow", 0.3), 73: ("Snow", "snow", 0.6), 75: ("Heavy snow", "snow", 0.9),
    77: ("Snow grains", "snow", 0.35), 80: ("Light rain showers", "rain", 0.45), 81: ("Rain showers", "rain", 0.7),
    82: ("Violent rain showers", "rain", 1.0), 85: ("Light snow showers", "snow", 0.45),
    86: ("Heavy snow showers", "snow", 0.85), 95: ("Thunderstorm", "storm", 0.75),
    96: ("Thunderstorm with hail", "storm", 0.85), 99: ("Thunderstorm with heavy hail", "storm", 1.0),
}

TEMP_STOPS = [(-20, "#9a86ff"), (-10, "#6fa4ff"), (-4, "#52ccff"), (0, "#3ee6e6"), (6, "#45f0a6"),
              (11, "#8ee860"), (15, "#c6dc46"), (20, "#ffc23a"), (25, "#ff8a2a"), (30, "#ff4c22"),
              (35, "#ff2238")]


def temp_color(t):
    return ramp(float(t), TEMP_STOPS)


def wind_words(ms):
    for lim, w in ((0.5, "calm"), (3.3, "light breeze"), (5.5, "gentle breeze"), (7.9, "breezy"),
                   (10.7, "fresh wind"), (13.8, "strong wind"), (17.1, "near gale"), (24.4, "gale")):
        if ms < lim:
            return w
    return "storm"


def grey(c, k):
    """Desaturate towards a neutral grey of the same brightness."""
    c = np.asarray(c, float)
    return mix(c, np.full(3, c.mean() * 0.9 + 0.1), k)


def weather_fx(code, temp, wind, is_day, cloud=None, precip=0.0):
    """Pure mapping weather -> (fx, drive, group, words)."""
    words, group, inten = WMO.get(int(code), ("Unknown", "cloudy", 0.0))
    if group in ("rain", "storm", "snow") and precip:
        inten = max(inten, float(np.clip(precip / 3.0, 0, 1)))
    tc = temp_color(temp)
    wind = float(max(wind, 0))
    speed = float(np.clip(0.28 + 0.09 * wind, 0.25, 1.8))
    bpm = float(np.clip(55 + 5 * wind, 50, 150))
    night = not is_day
    warm_white, cool_white = rgb("#ffe2b8"), rgb("#d8e6ff")
    night_blue = [rgb("#3048e0"), rgb("#2a36c8"), rgb("#4a3ad8"), rgb("#2858d0")]
    fx = dict(speed=speed, breath=0.05, breath_hz=0.07)
    energy = 0.3

    if group == "clear":
        if night:
            fx.update(cols=[mix(b, tc, 0.18) for b in night_blue], level=0.36, contrast=0.45,
                      stars=1.2, meteors=0.8)
        else:
            fx.update(cols=[mix(tc, warm_white, 0.35), mix(tc, rgb("#ffc860"), 0.45), mix(tc, warm_white, 0.7), tc],
                      level=0.85, contrast=0.28, glints=3.5, glint_col=(1.0, 0.78, 0.35))
    elif group == "partly":
        if night:
            fx.update(cols=[mix(night_blue[0], tc, 0.15), grey(night_blue[1], 0.5), night_blue[2], grey(night_blue[3], 0.4)],
                      level=0.36, contrast=0.55, stars=0.6, meteors=0.2)
        else:
            silver = rgb("#b8c2d8")
            fx.update(cols=[mix(tc, rgb("#ffc860"), 0.45), mix(tc, warm_white, 0.5), silver, mix(silver, tc, 0.2) * 0.9],
                      level=0.75, contrast=0.4, glints=1.2, speed=speed * 1.1)
        energy = 0.28
    elif group == "cloudy":
        base = grey(tc, 0.55)
        fx.update(cols=[base, grey(mix(tc, cool_white, 0.5), 0.7) * 0.85, base * 0.8, grey(cool_white, 0.5) * 0.9],
                  level=0.42 if night else 0.62, contrast=0.3, speed=speed * 1.15)
        energy = 0.25
    elif group == "fog":
        base = grey(mix(tc, cool_white, 0.45), 0.75)
        fx.update(cols=[base, base * 0.92, mix(base, WHITE, 0.2), base * 0.96],
                  level=0.38 if night else 0.52, contrast=0.1, speed=0.18, breath=0.1, breath_hz=0.05)
        energy, bpm = 0.15, 50
    elif group in ("rain", "storm"):
        deep = [rgb("#1c4ccf"), rgb("#1f7fb0"), rgb("#3a3ac0"), rgb("#1a62d0")]
        storm = group == "storm"
        if storm:
            deep = [rgb("#3a2ab8"), rgb("#2a3aa8"), rgb("#5a2aa0"), rgb("#203ab0")]
        k = 0.4 if not storm else 0.25
        fx.update(cols=[mix(d, tc, k) for d in deep], level=(0.52 - 0.1 * inten) * (0.85 if night else 1.0),
                  contrast=0.42, rain=5 + 28 * inten, drop_col=mix(rgb("#bfe0ff"), tc, 0.25),
                  drop_speed=55 + 6 * wind, speed=speed * 1.1)
        energy = 0.35 + 0.4 * inten
        if storm:
            fx.update(thunder=3 + 5 * inten, bolt_len=90, sky_flash=0.45, flash_col=(0.78, 0.8, 1.0))
            energy = 0.85
    elif group == "snow":
        ice = [mix(tc, cool_white, 0.45), rgb("#a8c8ff"), mix(tc, rgb("#8ab0ff"), 0.4), cool_white * 0.9]
        fx.update(cols=ice, level=0.42 if night else 0.55, contrast=0.35, flakes=3 + 16 * inten,
                  flake_col=(0.85, 0.92, 1.0), flake_drift=0.6 + 0.5 * wind, speed=speed * 0.8,
                  glints=0.0 if night else 0.6, glint_col=(0.85, 0.92, 1.0))
        energy = 0.3
    if cloud is not None and group == "clear" and not night:
        fx["contrast"] = float(fx["contrast"]) + 0.002 * float(cloud)
    fx["cols"] = cols4(fx["cols"])
    drive = {"bpm": bpm, "energy": float(np.clip(energy + 0.02 * wind, 0, 1))}
    key = f"{group}-{'night' if night and group in ('clear', 'partly') else 'any'}"
    return fx, drive, key, words


class WeatherMode(FunMode):
    id = "weather"
    name = "Weather"
    description = "The weather outside: rain falls in drops, snow drifts, sun glitters, temperature sets the colour."
    refresh = 600

    def live(self):
        name, lat, lon = location(self.ctx.settings)
        r = http.get("https://api.open-meteo.com/v1/forecast", timeout=TIMEOUT, params={
            "latitude": lat, "longitude": lon,
            "current": "temperature_2m,weather_code,cloud_cover,wind_speed_10m,precipitation,is_day",
            "daily": "sunrise,sunset", "timezone": "auto", "wind_speed_unit": "ms", "forecast_days": 1})
        r.raise_for_status()
        d = r.json()
        c = d["current"]
        daily = d.get("daily") or {}
        return self.result(name, c["temperature_2m"], c["weather_code"], c.get("wind_speed_10m") or 0,
                           bool(c.get("is_day", 1)), c.get("cloud_cover"), c.get("precipitation") or 0,
                           (daily.get("sunrise") or [None])[0], (daily.get("sunset") or [None])[0])

    def result(self, place, temp, code, wind, is_day, cloud=None, precip=0.0, sunrise=None, sunset=None,
               offline=False):
        fx, drive, key, words = weather_fx(code, temp, wind, is_day, cloud, precip)
        facts = [{"label": "Temperature", "value": f"{temp:.0f} °C"},
                 {"label": "Conditions", "value": words},
                 {"label": "Wind", "value": f"{wind:.0f} m/s, {wind_words(wind)}"},
                 {"label": "Place", "value": place}]
        if cloud is not None:
            facts.append({"label": "Clouds", "value": f"{cloud:.0f} %"})
        if sunrise and sunset:
            facts.append({"label": "Sun", "value": f"up {sunrise[-5:]}, down {sunset[-5:]}"})
        if offline:
            facts.append({"label": "Note", "value": "offline - showing a guess"})
        status = {"title": f"{words}, {temp:.0f} °C", "subtitle": f"{place} · {wind_words(wind)}", "facts": facts}
        return build("fun_sky", fx, seed=seed_of("weather", key), title=words, drive=drive, status=status)

    def fallback(self):
        name, lat, lon = location(self.ctx.settings)
        day = float(sun_elevation(lat, lon, time.time())) > -3
        return self.result(name, 10.0, 2, 3.0, day, offline=True)


# -------------------------------------------------------------- aurora ------
AURORA_STOPS = [
    (0.0, dict(green=(0.22, 1.0, 0.42), teal=(0.12, 0.85, 0.72), fringe_col=(0.15, 0.7, 1.0), red_col=(1, 0.2, 0.3),
               level=0.42, activity=0.12, speed=0.22, fringe=0.12, red=0.0, pulse=0.04, surges=0.0, stars=1.0,
               sparkle=0.0)),
    (2.0, dict(green=(0.24, 1.0, 0.43), teal=(0.1, 0.9, 0.7), fringe_col=(0.2, 0.6, 1.0), red_col=(1, 0.2, 0.3),
               level=0.5, activity=0.2, speed=0.3, fringe=0.18, red=0.0, pulse=0.06, surges=0.0, stars=1.0,
               sparkle=0.0)),
    (4.0, dict(green=(0.26, 1.0, 0.45), teal=(0.08, 0.95, 0.75), fringe_col=(0.56, 0.36, 1.0), red_col=(1, 0.2, 0.35),
               level=0.66, activity=0.45, speed=0.5, fringe=0.42, red=0.05, pulse=0.12, surges=1.2, stars=0.8,
               sparkle=1.0)),
    (6.0, dict(green=(0.3, 1.0, 0.45), teal=(0.1, 1.0, 0.7), fringe_col=(1.0, 0.3, 0.7), red_col=(1, 0.18, 0.35),
               level=0.85, activity=0.75, speed=0.9, fringe=0.65, red=0.3, pulse=0.25, surges=4.0, stars=0.55,
               sparkle=4.0)),
    (8.0, dict(green=(0.35, 1.0, 0.45), teal=(0.2, 1.0, 0.75), fringe_col=(1.0, 0.25, 0.65), red_col=(1, 0.15, 0.3),
               level=0.95, activity=0.95, speed=1.3, fringe=0.8, red=0.6, pulse=0.35, surges=8.0, stars=0.4,
               sparkle=8.0)),
]


def aurora_fx(kp):
    """Pure mapping Kp -> (fx, drive, band)."""
    kp = float(np.clip(kp, 0, 9))
    fx = blend_dicts(AURORA_STOPS, kp)
    band = "quiet" if kp < 3 else ("active" if kp < 5 else "storm")
    drive = {"bpm": 50 + 9 * kp, "energy": float(np.clip(0.2 + 0.08 * kp, 0, 1))}
    return fx, drive, band


def kp_needed(lat):
    """Rough Kp at which aurora shows on the northern horizon at this latitude."""
    return float(np.clip((66 - abs(lat)) / 1.5 + 0.5, 0, 9))


def aurora_chance(kp, lat, place, sun_elev):
    d = kp - kp_needed(lat)
    if d < -2.5:
        s = f"Very unlikely in {place} tonight"
    elif d < -1.2:
        s = "Unlikely - maybe a faint glow far north, away from city lights"
    elif d < -0.3:
        s = "Small chance, low on the northern horizon"
    elif d < 1.0:
        s = "Good chance on the northern horizon - find a dark spot"
    elif d < 2.5:
        s = "Likely! Look north"
    else:
        s = "Very likely - maybe right overhead!"
    if sun_elev > -6 and d >= -1.2:
        s += " (once it's dark)"
    return s


def kp_words(kp):
    return ("quiet" if kp < 3 else "unsettled" if kp < 4 else "active" if kp < 5
            else "minor storm" if kp < 6 else "moderate storm" if kp < 7 else "strong storm" if kp < 8
            else "severe storm")


def _rows(data):
    """NOAA products come as a list of dicts (2025+) or a header row + lists (older)."""
    if data and isinstance(data[0], list):
        head = [h.lower() for h in data[0]]
        return [dict(zip(head, r)) for r in data[1:]]
    return [{k.lower(): v for k, v in r.items()} for r in data]


def _noaa_time(s):
    return calendar.timegm(time.strptime(s[:19].replace(" ", "T"), "%Y-%m-%dT%H:%M:%S"))


class AuroraMode(FunMode):
    id = "aurora"
    name = "Northern lights"
    description = "The northern lights forecast (Kp index): faint drifting green when quiet, wild pinks in a storm."
    refresh = 900

    def live(self):
        now = time.time()
        kp_now, kp_time = None, None
        try:
            r = http.get("https://services.swpc.noaa.gov/json/planetary_k_index_1m.json", timeout=TIMEOUT)
            r.raise_for_status()
            rows = [x for x in _rows(r.json()) if x.get("estimated_kp") is not None or x.get("kp_index") is not None]
            last = rows[-1]
            kp_now = float(last.get("estimated_kp") if last.get("estimated_kp") is not None else last["kp_index"])
            kp_time = _noaa_time(last["time_tag"])
        except (requests.RequestException, ValueError, KeyError, IndexError):
            pass
        fc_max = None
        try:
            r = http.get("https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json",
                         timeout=TIMEOUT)
            r.raise_for_status()
            rows = _rows(r.json())
            ahead = [(float(x["kp"]), _noaa_time(x["time_tag"])) for x in rows
                     if str(x.get("observed", "")).lower() in ("predicted", "estimated")
                     and now - 3 * 3600 <= _noaa_time(x["time_tag"]) <= now + 24 * 3600]
            if ahead:
                fc_max = max(ahead)
            if kp_now is None:
                past = [(float(x["kp"]), _noaa_time(x["time_tag"])) for x in rows if _noaa_time(x["time_tag"]) <= now]
                kp_now, kp_time = past[-1]
        except (requests.RequestException, ValueError, KeyError, IndexError):
            if kp_now is None:
                raise
        if kp_now is None:
            raise RuntimeError("no Kp data")
        return self.result(kp_now, fc_max)

    def result(self, kp, fc_max=None, offline=False):
        name, lat, lon = location(self.ctx.settings)
        fx, drive, band = aurora_fx(kp)
        elev = float(sun_elevation(lat, lon, time.time()))
        facts = [{"label": "Kp now", "value": f"{kp:.1f} ({kp_words(kp)})"},
                 {"label": f"Chance in {name}", "value": aurora_chance(kp, lat, name, elev)}]
        if fc_max:
            facts.append({"label": "Next 24 h", "value": f"up to Kp {fc_max[0]:.1f} around {hhmm(fc_max[1])}"})
        facts.append({"label": "Needs", "value": f"about Kp {kp_needed(lat):.0f} here"})
        if offline:
            facts.append({"label": "Note", "value": "offline - showing a calm guess"})
        status = {"title": f"Northern lights · Kp {kp:.1f}", "subtitle": f"{kp_words(kp).capitalize()} · {name}",
                  "facts": facts}
        return build("fun_aurora", fx, seed=seed_of("aurora", band), title="Northern lights", drive=drive,
                     status=status)

    def fallback(self):
        return self.result(2.0, offline=True)


# --------------------------------------------------------------- price ------
PRICE_STOPS = [(0.0, "#22ff66"), (0.2, "#7dff3a"), (0.38, "#d8f030"), (0.5, "#ffd02a"), (0.62, "#ffa020"),
               (0.8, "#ff5418"), (1.0, "#ff1830")]


def price_stress(ore, day_min, day_max):
    """0 = cheap, 1 = expensive: relative to today, sanity-checked with absolute öre/kWh."""
    spread = day_max - day_min
    rel = (ore - day_min) / spread if spread > 1 else 0.5
    absn = float(np.clip((ore - 25) / 150, 0, 1))          # ~25 öre cheap .. ~175 öre expensive
    w = float(np.clip(spread / 60, 0.2, 0.75))              # trust today's shape when it has one
    return float(np.clip(w * rel + (1 - w) * absn, 0, 1))


def price_fx(stress, ore=None):
    """Pure mapping stress 0..1 -> (fx, drive, band)."""
    s = float(np.clip(stress, 0, 1))
    c = ramp(s, PRICE_STOPS)
    cols = [c, ramp(max(s - 0.09, 0), PRICE_STOPS), ramp(min(s + 0.07, 1), PRICE_STOPS) * 0.9, c * 0.85]
    hot = smoothstep((s - 0.55) / 0.45)
    fx = dict(cols=cols4(cols), level=0.72, contrast=0.3 + 0.25 * s, speed=0.15 + 0.8 * s ** 1.5,
              breath=0.05 + 0.28 * s ** 2, breath_hz=0.06 + 0.45 * s ** 2, flicker=0.7 * float(hot),
              pops=1.1 * float(smoothstep((s - 0.62) / 0.38)), pop_col=mix(ramp(1.0, PRICE_STOPS), WHITE, 0.15),
              glints=1.6 * float(smoothstep((0.35 - s) / 0.35)), glint_col=(0.6, 1.0, 0.75),
              thunder=4.0 * float(smoothstep((s - 0.82) / 0.18)), bolt_len=18, sky_flash=0.0,
              flash_col=(1.0, 0.75, 0.45))
    if ore is not None and ore < 0:                         # negative price: free power, extra fizz
        fx["glints"] = 4.0
    band = "cheap" if s < 0.33 else ("normal" if s < 0.67 else "expensive")
    drive = {"bpm": 55 + 75 * s, "energy": 0.2 + 0.6 * s}
    return fx, drive, band


def price_verdict(band):
    return {"cheap": "Cheap - good time for the dishwasher",
            "normal": "Normal",
            "expensive": "Expensive - maybe wait with the dishwasher"}[band]


class PriceMode(FunMode):
    id = "price"
    name = "Electricity price"
    description = "The electricity spot price right now: calm green when it's cheap, restless red when it's expensive."
    refresh = 300

    def __init__(self, ctx):
        super().__init__(ctx)
        self.cache = {}             # (area, "YYYY-MM-DD") -> [(start_ts, end_ts, öre)]
        self.tried = {}             # (area, day) -> last failed attempt (tomorrow appears ~13:00)

    def area(self):
        a = str((self.ctx.settings or {}).get("price_area") or "SE3").upper()
        return a if a in ("SE1", "SE2", "SE3", "SE4") else "SE3"

    def day(self, area, d, required):
        key = (area, d.strftime("%Y-%m-%d"))
        if key in self.cache:
            return self.cache[key]
        if not required and time.time() - self.tried.get(key, 0) < 1800:
            return []
        url = f"https://www.elprisetjustnu.se/api/v1/prices/{d:%Y}/{d:%m-%d}_{area}.json"
        try:
            r = http.get(url, timeout=TIMEOUT)
            if r.status_code == 404 and not required:
                self.tried[key] = time.time()
                return []
            r.raise_for_status()
            rows = [(datetime.fromisoformat(x["time_start"]).timestamp(),
                     datetime.fromisoformat(x["time_end"]).timestamp(), float(x["SEK_per_kWh"]) * 100)
                    for x in r.json()]
        except Exception:
            if required:
                raise
            self.tried[key] = time.time()
            return []
        oldest = se_time(time.time() - 86400).strftime("%Y-%m-%d")
        self.cache = {k: v for k, v in self.cache.items() if k[1] >= oldest}
        self.cache[key] = rows
        return rows

    def live(self):
        area = self.area()
        now = time.time()
        today = se_time(now)
        rows = self.day(area, today, True)
        if today.hour >= 12:
            rows = rows + self.day(area, today + timedelta(days=1), False)
        return self.result(rows, now, area)

    def result(self, rows, now, area, offline=False):
        day0 = se_time(now).replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
        today = [r for r in rows if day0 <= r[0] < day0 + 86400]
        cur = next((r for r in rows if r[0] <= now < r[1]), None)
        if cur is None:
            raise RuntimeError("no price for the current interval")
        ore = cur[2]
        lo, hi = min(r[2] for r in today), max(r[2] for r in today)
        stress = price_stress(ore, lo, hi)
        fx, drive, band = price_fx(stress, ore)
        # cheapest upcoming full hour (average of its quarters)
        hours = {}
        for s, e, p in rows:
            if now - 3600 <= s < now + 24 * 3600:
                h0 = s - (se_time(s).minute * 60)
                hours.setdefault(h0, []).append((e, p))
        cand = [(sum(p for _, p in v) / len(v), h0) for h0, v in hours.items() if max(e for e, _ in v) > now]
        facts = [{"label": "Now", "value": f"{ore:.0f} öre/kWh"},
                 {"label": "Today", "value": f"{lo:.0f} - {hi:.0f} öre"}]
        if cand:
            best, h0 = min(cand)
            when = "right now" if h0 <= now else hhmm(h0) + (" tomorrow" if h0 >= day0 + 86400 else "")
            facts.append({"label": "Cheapest hour", "value": f"{when} · {best:.0f} öre"})
        facts += [{"label": "Verdict", "value": price_verdict(band)},
                  {"label": "Area", "value": f"{area} (spot price, excl. VAT & fees)"}]
        if offline:
            facts.append({"label": "Note", "value": "offline - no price data"})
        status = {"title": f"{ore:.0f} öre/kWh right now",
                  "subtitle": f"{band.capitalize()} · {area}", "facts": facts}
        self.next_change = cur[1]
        return build("fun_sky", fx, seed=seed_of("price", band), title="Electricity price", drive=drive,
                     status=status)

    def fallback(self):
        fx, drive, band = price_fx(0.45)
        status = {"title": "Electricity price", "subtitle": "Offline - no price data right now",
                  "facts": [{"label": "Note", "value": "offline - showing a neutral glow"}]}
        self.next_change = None
        return build("fun_sky", fx, seed=seed_of("price", "offline"), title="Electricity price", drive=drive,
                     status=status)

    def next_wait(self):
        if self.offline:
            return self.retry
        nc = getattr(self, "next_change", None)
        if nc:
            return float(np.clip(nc - time.time() + 3, 5, self.refresh))
        return self.refresh


# ------------------------------------------------------------ daylight ------
NIGHT = dict(cols=["#3a2cff", "#2a46e6", "#4a30d8", "#2438c8"], level=0.36, contrast=0.45, speed=0.15,
             stars=1.0, meteors=0.5, glints=0.0)
DAY = dict(cols=["#fff0dc", "#ffe6c8", "#fff6ec", "#ffdcbc"], level=0.92, contrast=0.14, speed=0.28,
           stars=0.0, meteors=0.0, glints=0.3)


def _kf(cols, level, stars=0.0, glints=0.0, contrast=0.35, speed=0.22, meteors=0.0):
    return dict(cols=cols, level=level, contrast=contrast, speed=speed, stars=stars, meteors=meteors, glints=glints)


MORNING = [   # by sun elevation, rising
    (-90, NIGHT), (-12, {**NIGHT, "level": 0.38, "stars": 0.9}),
    (-8, _kf(["#4a3cff", "#6a40e8", "#3a5cff", "#8a4ad8"], 0.42, stars=0.5, contrast=0.4, speed=0.18, meteors=0.2)),
    (-4, _kf(["#c84aa8", "#ff6a8a", "#8a4ad8", "#ff8a7a"], 0.52, stars=0.1, contrast=0.4, speed=0.2)),
    (-1, _kf(["#ff7a88", "#ff9a70", "#ff6aa0", "#ffb07a"], 0.7, contrast=0.34)),
    (2, _kf(["#ff9a48", "#ffb45a", "#ff8060", "#ffc670"], 0.86, glints=1.5, contrast=0.26)),
    (6, _kf(["#ffc888", "#ffdaa8", "#ffbc80", "#ffe8c8"], 0.88, glints=0.8, contrast=0.2, speed=0.25)),
    (15, DAY), (90, DAY),
]
EVENING = [   # by sun elevation, setting
    (-90, NIGHT), (-12, {**NIGHT, "level": 0.38, "stars": 0.85}),
    (-7, _kf(["#7a38e8", "#5a3cf0", "#a03ac8", "#4a40ff"], 0.45, stars=0.4, contrast=0.4, speed=0.18, meteors=0.2)),
    (-3.5, _kf(["#d03aa0", "#9a3ad0", "#ff4a8a", "#7a3ae0"], 0.55, contrast=0.42, speed=0.2)),
    (-1, _kf(["#ff6040", "#ff4a6a", "#ff8a3a", "#e04aa0"], 0.7, contrast=0.36)),
    (1.5, _kf(["#ff8420", "#ffa030", "#ff5e2a", "#ffb840"], 0.84, glints=1.5, contrast=0.3)),
    (5, _kf(["#ffa828", "#ffc048", "#ff9020", "#ffcc60"], 0.9, glints=2.0, contrast=0.24, speed=0.25)),
    (9, _kf(["#ffd498", "#ffe2b4", "#ffc47c", "#ffecd0"], 0.9, glints=0.8, contrast=0.18, speed=0.26)),
    (15, DAY), (90, DAY),
]


def day_phase(elev, rising):
    if elev < -12:
        return "night"
    if elev < -6:
        return "first light" if rising else "blue hour"
    if elev < SUNRISE_ALT:
        return "dawn" if rising else "dusk"
    if elev < 6:
        return "golden hour"
    return "day"


def daylight_fx(elev, rising):
    """Pure mapping sun elevation -> (fx, drive, phase)."""
    fx = blend_dicts(MORNING if rising else EVENING, float(elev))
    fx.update(breath=0.05, breath_hz=0.06)
    phase = day_phase(elev, rising)
    lively = float(np.clip((elev + 12) / 30, 0, 1))
    drive = {"bpm": 48 + 20 * lively, "energy": 0.2 + 0.15 * lively}
    return fx, drive, phase


def daylight_story(lat, lon, now):
    """Facts about the sun: sunrise/sunset, golden hour countdown, day length."""
    ev = sun_events(lat, lon, now)
    elev = float(sun_elevation(lat, lon, now))
    rising = float(sun_elevation(lat, lon, now + 300)) > elev
    phase = day_phase(elev, rising)
    day0 = se_time(now).replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
    up = [t for t in ev.get((SUNRISE_ALT, "up"), []) if day0 <= t < day0 + 86400]
    down = [t for t in ev.get((SUNRISE_ALT, "down"), []) if day0 <= t < day0 + 86400]
    facts = [{"label": "Sun", "value": f"{elev:+.1f}° " + ("above the horizon" if elev > 0 else "below the horizon")}]
    facts.append({"label": "Sunrise", "value": hhmm(up[0]) if up else "-"})
    facts.append({"label": "Sunset", "value": hhmm(down[-1]) if down else "-"})

    nxt_rise, nxt_set = next_event(ev, (SUNRISE_ALT, "up"), now), next_event(ev, (SUNRISE_ALT, "down"), now)
    gold_eve = next_event(ev, (6.0, "down"), now)
    gold_end_morning = next_event(ev, (6.0, "up"), now)
    if phase == "golden hour":
        end = nxt_set if not rising else gold_end_morning
        fun = f"Golden hour now - {fmt_dur(end - now)} left" if end else "Golden hour now"
    elif phase == "day":
        if gold_eve and (not nxt_set or gold_eve < nxt_set + 1):
            fun = f"Golden hour in {fmt_dur(gold_eve - now)}"
        else:
            fun = "Midnight sun - the sun won't set" if not nxt_set else f"Sunset in {fmt_dur(nxt_set - now)}"
    elif phase in ("dawn", "first light"):
        fun = f"Sunrise in {fmt_dur(nxt_rise - now)}" if nxt_rise else "The sun stays below the horizon"
    elif phase in ("dusk", "blue hour"):
        nautical = next_event(ev, (-12.0, "down"), now)
        blue = next_event(ev, (-6.0, "down"), now)
        if phase == "blue hour":
            fun = f"Blue hour - dark in {fmt_dur(nautical - now)}" if nautical else "Blue hour all night"
        else:
            fun = f"Blue hour in {fmt_dur(blue - now)}" if blue else "Just after sunset"
    else:
        fun = f"Sunrise in {fmt_dur(nxt_rise - now)}" if nxt_rise else "Polar night - no sunrise soon"
    facts.append({"label": "Next", "value": fun})
    dl, dl_y = day_length(ev, day0), day_length(ev, day0 - 86400)
    if dl is None:
        polar = "24 h - midnight sun" if float(sun_elevation(lat, lon, day0 + 43200)) > 0 else "0 h - polar night"
        facts.append({"label": "Day length", "value": polar})
    else:
        txt = fmt_dur(dl)
        if dl_y is not None and abs(dl - dl_y) >= 30:
            diff = (dl - dl_y) / 60
            txt += f" ({'+' if diff > 0 else '-'}{abs(diff):.0f} min vs yesterday)"
        facts.append({"label": "Day length", "value": txt})
    return elev, rising, phase, facts


class DaylightMode(FunMode):
    id = "daylight"
    name = "Daylight"
    description = "Follows the sun: deep blue night, pink dawn, bright soft day, golden hour, purple dusk."
    refresh = 120
    crossfade = 6.0

    def live(self):
        return self.result(time.time())

    def result(self, now):
        name, lat, lon = location(self.ctx.settings)
        elev, rising, phase, facts = daylight_story(lat, lon, now)
        fx, drive, _ = daylight_fx(elev, rising)
        status = {"title": phase.capitalize(), "subtitle": f"{name} · sun {elev:+.0f}°", "facts": facts}
        return build("fun_sky", fx, seed=seed_of("daylight", phase), title=phase.capitalize(), drive=drive,
                     status=status)

    def fallback(self):
        return self.result(time.time())


MODES = [WeatherMode, AuroraMode, PriceMode, DaylightMode]
