"""Ahead in the dark (docs/programmer.md, "Ahead in the dark"): a moving head that the cue on the lights leaves dark goes to where the
next cue of its list that lights it wants it: pan and tilt, zoom, wheels.

It lies over programmer.Moves, whose values are the ones that would be sent without it: the head's own. Dark is read from what is
sent, in the outputs thread (outputs.PixelPlan.fill), so it holds for every source of light there is. The rules:

- Once its cue has faded in, and the head has been dark for WAIT s, it is sent ahead.
- Whoever lights it owns its values. If anything lights it while it is away it goes back to its own in the dark, as fast as it can
  turn, and is lit when it is there. After that it is left alone until the next GO.
- The cue it went ahead for (or any other whose way it is on) takes it over where it is: Desk._move then begins its values there.
  It does so only if the rest of the way is part of the way it would have gone without this (adopt).
- Identify is over before a head has turned, so it flashes where it stands.
- Fixtures on the same channels (outputs._twins) are one head.
- A head whose cue lets go of a value, and leaves it dark, stands still in that value until it is dark (`stay`), though its own is on
  its way to the Patch's by then. If something else lights it after that, it is away as above; before that, its light goes out
  first (`close`). If something under its cue has lit it all the time, it goes home in the light, as slowly as it would have without
  this (`ease`).

So a head that is lit is sent its own values, or stands still."""

import collections

import numpy as np

import limits
import tracks
from outputs import GAMMA, WHEEL_MARGIN

ATTRS = ("pan", "tilt", "zoom", "focus", "iris", "frost", "gobo", "gobo2", "gobo_rotation", "color_wheel2", "prism", "prism_rotation")
SLIDES = ("zoom", "focus", "iris", "frost")      # take a while from end to end, like pan and tilt; the others go at once
WAIT = 0.5                                       # s dark before it goes
SLIDE = 2.0                                      # s: a zoom from end to end
LATER = 0.7                                      # s after its cue has faded in that a head that stands still, and is lit by something else, goes home
ARRIVE, WHEELS = 0.25, 0.5                       # s that a real head is behind its values, and that a wheel takes to turn
UP = 0.3                                         # s: its light comes back
AT_ONCE = 1e9

# What the desk asks of the outputs thread for one head, in the Moves that it begins with: values to stay in, values that are its own
# again, when its cue has faded in, how long it would take to go home, does that cue cover it with dark; end: it doesn't stay any more
Ask = collections.namedtuple("Ask", "mac stay own faded dur covered end", defaults=({}, (), 0.0, 1.0, False, False))

# has: which heads (rows of Ahead) have somewhere to go; to: their values, nan: its own; hue: for a colour wheel, nan: leave it;
# turn: which cue they wait in (it changes with each GO), start: when that has faded in; where: (list, the cue they go to)
Goals = collections.namedtuple("Goals", "has to hue turn start where")


def part(x, here, to, frm, by, mine):
    """Is the way from x to `to` part of the one from here, or of the one from frm and (but for mine) no longer than the one from here?"""
    return min(here, to) - by <= x <= max(here, to) + by or min(frm, to) - by <= x <= max(frm, to) + by and (mine or abs(x - to) <= abs(here - to) + by)


class Ahead:
    """The heads of a room (programmer.Room). The desk's threads say where they may go (lights, wants, Goals in Moves.goals); the
    rest is the outputs thread's."""

    def __init__(self, room, calm=lambda: False, old=None):
        self.room, self.calm, self.fault = room, calm, None
        self.heads = [(m, h) for m in room.heads if (h := room.head(m)) is not None and h["dims"] and ("pan" in h["table"] or "tilt" in h["table"])]
        self.row, n = {m: k for k, (m, _h) in enumerate(self.heads)}, len(self.heads)
        same = {}                                # (its twins, itself among them, in the order of the Patch: the last one's values are sent)
        for k, (m, h) in enumerate(self.heads):
            d = room.heads[m][0]
            same.setdefault((d.get("universe"), d.get("channel"), str(list(h["table"].items())), str(d["fixture"].get("cells")), str(d["fixture"].get("values") or {})), []).append(k)
        self.mates = {k: ks for ks in same.values() for k in ks}
        self.speed, self.home = np.full((n, len(ATTRS)), AT_ONCE), np.full((n, len(ATTRS)), np.nan)       # (steps of the channel a second)
        self.pace = self.speed.copy()            # what the head itself can do: also where its value has to jump
        for k, (_m, h) in enumerate(self.heads):
            own = h["physical"].get("speed")
            turns = [limits.OWN * v for v in own] if own else limits.SPEED
            for a, attr in enumerate(ATTRS):
                t = h["table"].get(attr)
                if t is None or not t["held"]:
                    continue
                self.home[k, a] = h["base"][attr]
                if attr in ("pan", "tilt"):
                    self.pace[k, a] = turns[a] / max(abs(h[attr][1] - h[attr][0]), 1e-6) * t["max"]
                elif attr in SLIDES:
                    self.pace[k, a] = t["max"] / SLIDE
                if not t["ranges"]:                           # (it may have to jump over some of them)
                    self.speed[k, a] = self.pace[k, a]
        # at: the values that are sent while it is away; real: where the head itself is by then, as far as can be told
        self.at, self.away, self.back = np.full((n, len(ATTRS)), np.nan), np.zeros(n, bool), np.zeros(n, bool)
        self.real, self.frm = self.at.copy(), self.at.copy()                  # (frm: where it was when it went)
        self.turn, self.was_dark, self.left = np.full(n, -1, np.int64), np.zeros(n, bool), np.zeros(n, bool)
        self.dark_at, self.since, self.clear, self.gain = np.full(n, np.inf), np.zeros(n), np.full(n, -np.inf), np.ones(n)
        self.there, self.turned = np.zeros(n, bool), np.zeros(n, bool)       # (turned: its colour wheel has gone to another slot)
        # stay: the values it keeps while its cue fades out (faded: when that is over; fell: it has been dark since; covered: that
        # cue itself says dark); ease: it goes to its own in the light, in `dur` s (pull: steps a second, inf: it is its own already)
        self.stay, self.ease, self.fell = np.zeros((n, len(ATTRS)), bool), np.zeros(n, bool), np.zeros(n, bool)
        self.faded, self.dur, self.pull = np.zeros(n), np.ones(n), np.full((n, len(ATTRS)), np.inf)
        self.covered, self.close, self.own = np.zeros(n, bool), np.zeros(n, bool), self.at.copy()      # (own: its own values, last frame)
        self.saved = {}                          # row -> its colour wheel's state from before
        self.when, self.dt, self.moved, self.seen, self.goals, self.made = None, 0.0, -np.inf, None, None, {}
        self.lit, self.wanted = {}, {}           # what a look lights, and what it wants: id(items) -> (items, palettes, ...)
        if old is not None:
            self.when, self.moved, self.seen = old.when, old.moved, old.seen
            for m, k in self.row.items():
                j = old.row.get(m)
                if j is not None and old.heads[j][1]["table"] == self.heads[k][1]["table"]:
                    for x in ("at", "real", "frm", "away", "back", "turn", "was_dark", "left", "dark_at", "since", "clear", "gain", "there", "turned", "stay", "ease", "fell", "faded", "dur", "pull", "covered", "close", "own"):
                        getattr(self, x)[k] = getattr(old, x)[j]
                    if j in old.saved:
                        self.saved[k] = old.saved[j]

    # -- the desk's threads
    def stands(self, k):
        """Is head k away, but lit where it is by something that its cue doesn't cover (as far as can be told)?"""
        return bool(self.away[k] and (self.ease[k] or self.stay[k].any() and not self.fell[k] and not self.covered[k]))

    def rows(self, macs):
        out = np.zeros(len(self.heads), bool)
        out[[k for m in macs if m in self.row for k in self.mates[self.row[m]]]] = True
        return out

    def lights(self, items, palettes):
        """(the heads that a look gives light of its own, those it says anything about)."""
        got = self.lit.get(id(items))
        if got is not None and got[0] is items and (got[1] is palettes or got[1] == palettes):
            return got[2]
        colors, leds, named = {p["id"]: p["color"] for p in palettes if p["kind"] == "color"}, {}, set()
        for it in items:
            if it["mac"] not in self.row or it["output"] != 1:
                continue
            named.add(it["mac"])
            lvl, col = it.get("level"), colors.get((it.get("use") or {}).get("color"), it.get("color"))
            if lvl is None and col is None:
                continue
            n = self.room.leds[it["mac"], 1][1]
            for one in leds.setdefault(it["mac"], [[None, None] for _ in range(n)])[it.get("from", 0):it.get("to", n)]:
                one[:] = one[0] if lvl is None else lvl, one[1] if col is None else col
        lit = {m for m, ones in leds.items() if any((lvl is None or lvl > 0) and (col is not None and col != "#000000" or col is None and lvl) for lvl, col in ones)}
        if len(self.lit) > 400:
            self.lit = {}
        out = self.rows(lit), self.rows(named)
        self.lit[id(items)] = items, palettes, out
        return out

    def wants(self, items, palettes, target=None):
        """(values, hues, {row: its moving aim}, which hold pan or tilt) of all heads in a look, or None: target() is to be made first."""
        got = self.wanted.get(id(items))
        if got is not None and got[0] is items and (got[1] is palettes or got[1] == palettes):
            return got[2]
        if target is None:
            return None
        t, to, hue, aims = target(), self.home.copy(), np.full((len(self.heads), 3), np.nan), {}
        for k, (m, h) in enumerate(self.heads):
            for a, attr in enumerate(ATTRS):
                if attr in t.held.get(m, ()) and not np.isnan(to[k, a]):
                    to[k, a] = t.held[m][attr]
            if h["table"].get("color_wheel", {}).get("driven") and (c := self.hue_of(k, t.paint)) is not None:
                hue[k] = c
            if m in t.tracks:
                aims[k] = t.tracks[m]
        for ks in (ks for k, ks in self.mates.items() if len(ks) > 1 and k == ks[-1]):
            for a, attr in enumerate(ATTRS):
                to[ks, a] = next((to[k, a] for k in reversed(ks) if attr in t.held.get(self.heads[k][0], ())), self.home[ks[-1], a])
            hue[ks] = next((hue[k] for k in reversed(ks) if hue[k, 0] == hue[k, 0]), np.nan)
            if (aim := next((aims[k] for k in reversed(ks) if k in aims), None)) is not None:
                aims.update({k: aim for k in ks})
        if len(self.wanted) > 400:
            self.wanted = {}
        out = to, hue, aims, self.rows([m for m, v in t.held.items() if "pan" in v or "tilt" in v])
        self.wanted[id(items)] = items, palettes, out
        return out

    def hue_of(self, k, paint):
        """The colour that a look's level and colour give head k, at its brightest, or None: that isn't up to the look alone."""
        if paint is None:
            return None
        at, n = self.room.leds[self.heads[k][0], 1]
        keep, add = paint[0][at:at + n], paint[1][at:at + n]
        top = add.max() if n else 0
        return add[add.max(1).argmax()] / top if top > 0 and not keep.any() else None

    def nowhere(self):
        n = len(self.heads)
        return Goals(np.zeros(n, bool), np.full((n, len(ATTRS)), np.nan), np.full((n, 3), np.nan), np.full(n, -1, np.int64), np.zeros(n), [None] * n)

    def adopt(self, mac, was, held, hue, free, on=()):
        """{attribute: value} that a head which is away goes on from in a new cue, or None: it has to go back first. It may go on
        if what is left of its way is part of the way it would go without this, from `was` to `held` (or of the way from
        where it stood when it went, if that part is no longer than the way from `was`): a head isn't turned in the light only because it had gone somewhere else. hue: the new cue's; free: an effect aims it;
        on: the (list, cue)s that play now: the one that it went for takes it over anywhere on that way, to a position that it holds."""
        k = self.row.get(mac)
        if k is None or not self.away[k]:
            return None
        lit = self.stands(k)                     # (it mustn't go dark for this: it goes on from there, wherever to)
        mine = self.goals is not None and self.goals.where[k] in on
        at, real, frm, out = self.at[k].tolist(), self.real[k].tolist(), self.frm[k].tolist(), {}
        for a, attr in enumerate(ATTRS):
            home = self.home[k, a]
            if home != home or at[a] != at[a]:
                continue
            here, own = float(was.get((mac, attr), home)), mine and attr in held       # (a cue that holds no position: it goes back in the dark)
            to = here if free and a < 2 else float(held.get(attr, home))
            if self.speed[k, a] < AT_ONCE:
                ok = part(at[a], here, to, frm[a], 0.5, own) and part(real[a], here, to, frm[a], 1, own)
            else:
                ok = min(abs(at[a] - here), abs(at[a] - to)) < 0.5 and part(real[a], here, to, frm[a], 1, own)
            if not ok and not lit:
                return None
            if abs(at[a] - here) >= 0.5:
                out[attr] = at[a]
        g = self.goals
        if self.turned[k] and not lit and (hue is None or g is None or not np.allclose(hue, g.hue[k], atol=0.02)):
            return None
        return out

    def state(self):
        """{mac: [list, the cue it goes to, is it there]} of the heads that are away, for the pages; [null, null, null]: it is kept
        dark while it turns back."""
        g = self.goals
        out = {self.heads[k][0]: [None, None, None] for k in np.flatnonzero(self.gain <= 0).tolist()}
        if g is not None:
            out.update({self.heads[k][0]: [*g.where[k], bool(self.there[k])] for k in np.flatnonzero(self.away & ~self.back & ~self.ease & ~self.stay.any(1)).tolist() if g.where[k]})
        return out

    def dims(self):
        """{mac: how much of its light is sent, below 1}, for the pages."""
        return {self.heads[k][0]: float(self.gain[k]) for k in np.flatnonzero(self.gain < 1).tolist()}

    def busy(self, now):
        return bool(self.away.any()) or bool((self.clear > now).any()) or bool((self.gain < 1).any())

    # -- the outputs thread
    def _begin(self, moves, now):
        self.dt = 0.0 if self.when is None else min(max(now - self.when, 0.0), 0.25)
        self.when, self.goals = now, moves.goals
        if moves is not self.seen:
            self.seen = moves
            for k in (self.row[m] for m in moves.took if m in self.row):
                self.away[k] = self.back[k] = self.turned[k] = self.there[k] = self.stay[k] = self.ease[k] = self.fell[k] = self.close[k] = False
                self.clear[k] = -np.inf
                self.saved.pop(k, None)
            for ask in moves.asked:
                if ask.mac in self.row:
                    for k in self.mates[self.row[ask.mac]]:
                        self._ask(k, ask)

    def _ask(self, k, ask):
        if ask.end:                              # (another cue has it now, and it isn't on its way)
            if not self.away[k]:                 # (it has just come home: its values are elsewhere by now)
                self.away[k], self.back[k], self.since[k], self.close[k] = True, True, self.when, True
                self.at[k] = self.real[k] = self.frm[k] = self.own[k]
            else:
                self.close[k] |= self.ease[k] or self.stay[k].any() and not self.fell[k]
            self.stay[k] = self.ease[k] = False
            return
        if ask.stay and not self.away[k]:
            self.away[k], self.at[k], self.real[k], self.frm[k], self.faded[k] = True, np.nan, np.nan, np.nan, 0.0
            self.back[k] = self.there[k] = self.ease[k] = self.fell[k] = self.close[k] = False
        elif not self.stay[k].any():
            if self.ease[k]:
                self.pull[k, [ATTRS.index(a) for a in ask.own]] = np.inf
            return
        for a, v in ask.stay.items():
            a = ATTRS.index(a)
            self.stay[k, a], self.at[k, a], self.real[k, a], self.frm[k, a] = True, v, v, v
        self.stay[k, [ATTRS.index(a) for a in ask.own]] = False
        self.faded[k], self.dur[k], self.covered[k] = max(self.faded[k], ask.faded), ask.dur, ask.covered
        if not self.stay[k].any():
            self.ease[k], self.pull[k] = True, np.inf

    def _compile(self, plan):
        got = self.made.get(id(plan))
        if got is not None and got[0] is plan:
            return got[1]
        out = []
        for b in plan.batches:
            fx, pairs = b["fx"], []
            for r, macs in enumerate(b["twins"]):
                k = next((self.row[m] for m in reversed(macs) if m in self.row), None)
                if k is not None and self.heads[k][1]["table"] == fx.table:      # (else its profile has just been changed: the desk makes this anew)
                    pairs.append((r, k))
            cols = [(a, fx.pos[(attr, False)], fx.pos[(attr, True)] if fx.table[attr]["fine"] else None)
                    for a, attr in enumerate(ATTRS) if attr in fx.table and fx.table[attr]["held"]]
            own = fx.pos.get(("pan_tilt_speed", False))
            twin = [(j, k) for _r, k in pairs for j in self.mates[k] if j != k]
            twin = tuple(np.array(x, np.intp) for x in zip(*twin)) if twin else None
            out.append((np.array([p[0] for p in pairs], np.intp), np.array([p[1] for p in pairs], np.intp), cols, own, twin) if pairs else None)
        self.made = {id(plan): (plan, out)}
        return out

    def step(self, plan, i, moves, base, rgb, off, choose, awake, now):
        """Batch i of a frame, as fill() has it: -> (base, rgb, off, choose) with the heads that are away where they are, and dark
        while they mustn't shine. A fault never stops the outputs: then nothing is laid over, and who was away is dark."""
        try:
            if now != self.when or moves is not self.seen:
                self._begin(moves, now)
            got = self._compile(plan)[i]
            return self._step(plan.batches[i], got, base, rgb, off, choose, awake, now) if got is not None else (base, rgb, off, choose)
        except Exception as e:
            self.fault = repr(e)                 # (Desk.tick logs it, and does without)
            gone = np.array([any(m in self.row and self.away[self.row[m]] for m in macs) for macs in plan.batches[i]["twins"]], bool)
            return base, rgb, off | gone, choose

    def _step(self, b, got, base, rgb, off, choose, awake, now):
        rows, k, cols, slow, twin = got
        g, dt, wheel = self.goals, self.dt, b["wheel"]
        own = np.full((len(k), len(ATTRS)), np.nan)           # its own values: what is sent without this
        for a, hi, lo in cols:
            v = base[rows, hi].astype(float)
            own[:, a] = v * 256 + base[rows, lo] if lo is not None else v
        lit = (rgb[rows].max(axis=(1, 2)) > 0) & ~np.broadcast_to(np.asarray(off, bool), len(base))[rows]
        shines = b["hold"][0][rows] != 1 if b["hold"] is not None else np.zeros(len(k), bool)       # (a gobo wheel that is its shutter closes later)
        named = np.array([any(o in awake for o in b["offs"][r]) for r in rows], bool) if awake else np.zeros(len(k), bool)
        other = lit & ~named
        has = g.has[k] if g is not None else np.zeros(len(k), bool)
        # another cue: what was, was
        turn = np.where(has, g.turn[k], self.turn[k]) if g is not None else self.turn[k]
        same = turn == self.turn[k]
        self.turn[k], was, left = turn, self.was_dark[k] & same, self.left[k] & same
        dark_at = self.dark_at[k] = np.where(lit | shines, np.inf, np.minimum(self.dark_at[k], now))
        long = now - dark_at >= WAIT - 1e-9
        if g is not None:
            long &= now >= g.start[k] + 0.1                   # (until then what is under the cue can shine through)
        left |= was & other                                   # (dark, and now lit without a GO: something else does that)
        self.was_dark[k], self.left[k] = was | has & long, left
        away, at, backs = self.away[k], self.at[k], self.back[k]
        # those that stand still while their cue fades out, until they have been dark for a while
        stay, ease, dark = self.stay[k], self.ease[k], ~(lit | shines)
        stand = stay.any(1) & away
        fell = self.fell[k] | stand & dark & (now >= self.faded[k])
        over = stand & ~named & (fell & (lit | long) | lit & (now >= self.faded[k] + LATER))
        ease = (ease | over & ~fell) & ~long
        begun, stood = over & ease, stay
        stand, stay = stand & ~over, stay & ~over[:, None]
        left |= over & fell & lit
        self.left[k] = left
        fell &= stand
        free = stand | ease
        start = has & ~left & ~away & long
        # its own channel for the speed of pan and tilt: 0 is as fast as it can on nearly all. What the rest means isn't known, so it
        # stays, or the light could have to wait for very long; if that comes while it is away, it is taken to be slow (limits.py)
        slowed = base[rows, slow] > 0 if slow is not None else np.zeros(len(k), bool)
        start &= ~slowed
        away |= start
        at[start] = own[start]
        real = self.real[k]
        new = away[:, None] & np.isnan(at)                    # (what it doesn't stand still in is its own)
        at, real, self.frm[k] = np.where(new, own, at), np.where(new, own, real), np.where(new, own, self.frm[k])
        self.pull[k] = np.where(begun[:, None], np.where(stood & (self.speed[k] < AT_ONCE), np.abs(own - at) / np.maximum(self.dur[k], 1e-3)[:, None], np.inf), self.pull[k])
        real[start] = self.frm[k[start]] = own[start]
        drag = np.ones((len(k), len(ATTRS)))
        drag[slowed, :2] = limits.SLOWED
        go = away & has & ~left & ~other & ~free
        back = away & ~go & ~free
        # the colour wheel goes by the next cue's colour meanwhile, and back to where it was
        turned, to_hue = np.zeros(len(k), bool), np.zeros(len(k), bool)
        if wheel is not None:
            to_hue = go & ~np.isnan(g.hue[k, 0]) if g is not None else to_hue
            for j in np.flatnonzero(to_hue):
                if k[j] not in self.saved:
                    self.saved[k[j]] = tuple(x[rows[j]].copy() for x in wheel)
            for j in np.flatnonzero(away & ~to_hue):
                if k[j] in self.saved:
                    state = self.saved.pop(k[j])
                    turned[j] = wheel[0][rows[j]] != state[0]
                    for x, v in zip(wheel, state):
                        x[rows[j]] = v
        # back begins: at once over if it stands where it should
        first = back & ~backs
        far = ((at != own) | (np.abs(real - own) > 1)) & ~np.isnan(own)
        here = first & ~far.any(1) & ~turned
        away, back = away & ~here, back & ~here
        since = self.since[k] = np.where(first, now, self.since[k])
        # a step on the way
        to = np.where(np.isnan(g.to[k]), own, g.to[k]) if g is not None else own
        to = np.where(go[:, None], to, np.where(stay, at, own))
        most = self.speed[k] * drag * (dt * np.where(go, tracks.CALM if self.calm() else 1.0, 1.0))[:, None]
        most = np.where(self.speed[k] >= AT_ONCE, np.inf, most)
        if g is not None:
            most = np.where(go[:, None] & np.isnan(g.to[k]), np.inf, most)                          # (what the next cue leaves to others: its own)
        most = np.where(free[:, None], np.where(ease[:, None], self.pull[k] * max(dt, 1e-9), np.inf), most)
        close = self.close[k] & back & lit & (self.gain[k] > 0)          # (its light goes out before it turns)
        most[named & ~free | close] = 0.0
        way = to - at
        new = np.where(np.abs(way) <= most, to, at + np.sign(way) * np.minimum(most, 1e12))
        moved = away[:, None] & (new != at) & ~np.isnan(new)
        if moved.any() or here.any():
            self.moved = now
        at = np.where(away[:, None], new, at)
        way, most = at - real, self.pace[k] * drag * dt
        new = np.where(np.abs(way) <= most, at, real + np.sign(way) * np.minimum(most, 1e12))
        if (away[:, None] & (new != real) & ~np.isnan(new)).any():
            self.moved = now
        real = np.where(away[:, None], new, real)
        there = (((at == to) & (np.abs(real - at) <= 1)) | np.isnan(own)).all(1)
        home = back & there & ~named
        self.pull[k] = pull = np.where(ease[:, None] & (at == to), np.inf, self.pull[k])        # (what has come home follows its own from there)
        away, back = away & ~home & ~(ease & np.isinf(pull).all(1)), back & ~home
        clear = self.clear[k] = np.where(home, np.maximum(now + ARRIVE, since + WHEELS), self.clear[k])
        shut = (back | (now < clear) & ~free) & ~named
        gain = self.gain[k] = np.where(shut, np.where(close, np.maximum(0.0, self.gain[k] - dt / UP), 0.0), np.where(lit & ~named, np.minimum(1.0, self.gain[k] + dt / UP), 1.0))
        if home.any():
            self.moved = now
        if wheel is not None and to_hue.any():
            fx, j = b["fx"], np.flatnonzero(to_hue)
            d = np.sqrt(((g.hue[k[j]][:, None] - fx.wheel_rgb[None]) ** 2).sum(2))
            cur = wheel[0][rows[j]]
            there[j] &= (cur >= 0) & (d[np.arange(len(j)), np.maximum(cur, 0)] - d.min(1) < WHEEL_MARGIN)
            self.turned[k[j]] = [c != self.saved[q][0] for c, q in zip(cur.tolist(), k[j].tolist())]
            choose = (rgb if choose is None else choose).copy()
            choose[rows[j]] = (g.hue[k[j]] ** GAMMA)[:, None]
        self.turned[k] &= to_hue
        self.at[k], self.real[k], self.away[k], self.back[k], self.there[k] = at, real, away, back, go & there
        self.stay[k], self.ease[k], self.fell[k] = stay, ease & away, fell
        self.close[k], self.own[k] = close, own
        if twin is not None:
            for x in (self.at, self.real, self.frm, self.away, self.back, self.there, self.gain, self.turned, self.turn, self.was_dark, self.left, self.stay, self.ease, self.fell, self.faded, self.dur, self.pull, self.covered, self.close, self.own):
                x[twin[0]] = x[twin[1]]
        # what is sent
        if away.any():
            base = base.copy()
            for a, hi, lo in cols:
                v = np.rint(at[away, a]).astype(np.int64)
                base[rows[away], hi] = v >> 8 if lo is not None else v
                if lo is not None:
                    base[rows[away], lo] = v & 255
        if (gain < 1).any():
            choose = rgb if choose is None and wheel is not None else choose                        # (its wheel turns meanwhile)
            all_, dim = np.ones(len(base)), np.zeros(len(base), bool)
            all_[rows], dim[rows] = gain, gain <= 0
            rgb, off = rgb * all_[:, None, None], off | dim
        return base, rgb, off, choose
