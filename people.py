"""Who is under the lights, for the node editor's Person node.

Two sources share the four slots: simulated people (the studio's 3D view: drag a person around, or let
one walk around by itself) and a sensor (tools/kinect_sender.py on the PC with the Kinect sends people in
the camera's floor frame; `SensorPose` puts them in the room). Graphs can't tell them apart. Positions
are layout metres (mapping/layout.json: x along the beams, y between them), on the floor plan.

Every person has a stable slot (0..3): a new arrival takes the lowest free slot and keeps it until they
have faded out, so a Person node's `index` never jumps to someone else. Positions are smoothed (no jumps
when the studio sends a drag ~15 times a second), and presence eases in and out (calm: nothing pops)."""
import json
import math
import threading
import time
from pathlib import Path

from paths import DATA

MAX_PEOPLE = 4
EASE_POS = 0.25                  # s: time constant of the position smoothing
EASE_SPEED = 0.4                 # s: the same for speed
FADE_IN, FADE_OUT = 0.6, 1.2     # s: presence 0 -> 1 on arrival, 1 -> 0 on leaving
SIM_TIMEOUT = 15 * 60            # simulated people leave by themselves after 15 min without an update
MARGIN = 1.0                     # m: how far outside the tubes' floor plan a person may stand
SENSOR_TIMEOUT = 1.5             # s: a sensor that stops sending: its people leave
EASE_SENSOR = 0.15               # s: sensor positions are already filtered: follow them a bit faster
POSE_FILE = DATA / "mapping" / "sensors.json"
DEFAULT_POSE = {"x": 0.0, "y": 3.95, "look_at": [2.4, 1.95], "mirror": False}   # the Kinect, 2026-12-03 (rough)


class SensorPose:
    """Where a sensor stands in the room: mapping/sensors.json {"kinect": {"x", "y", "yaw" (degrees, 0 = +x,
    90 = +y) or "look_at": [x, y], "mirror": bool}}, re-read when the file changes. The sender reports
    people as f (metres forward along the floor from the camera's foot point) and r (metres to its right);
    this turns them into layout x, y."""

    def __init__(self, path=POSE_FILE):
        self.path, self.mtime, self.all = Path(path), None, {}

    def get(self, source):
        try:
            m = self.path.stat().st_mtime
            if m != self.mtime:
                self.mtime, self.all = m, json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.mtime, self.all = None, {}
        p = dict(DEFAULT_POSE)
        q = self.all.get(source) if isinstance(self.all, dict) else None
        if isinstance(q, dict):
            p.update({k: v for k, v in q.items() if k in ("x", "y", "yaw", "look_at", "mirror")})
            if "yaw" in q and "look_at" not in q:
                p.pop("look_at", None)
        x, y = _num(p.get("x")) or 0.0, _num(p.get("y")) or 0.0
        la = p.get("look_at")
        if isinstance(la, (list, tuple)) and len(la) == 2 and _num(la[0]) is not None and _num(la[1]) is not None:
            yaw = math.atan2(float(la[1]) - y, float(la[0]) - x)
        else:
            yaw = math.radians(_num(p.get("yaw")) or 0.0)
        return {"x": x, "y": y, "yaw": round(math.degrees(yaw), 2), "mirror": bool(p.get("mirror"))}

    @staticmethod
    def to_room(pose, f, r):
        """Layout x, y: forward = (cos yaw, sin yaw); right of forward seen from above, with y down the map =
        (-sin yaw, cos yaw)."""
        a = math.radians(pose["yaw"])
        r = -r if pose["mirror"] else r
        return pose["x"] + f * math.cos(a) - r * math.sin(a), pose["y"] + f * math.sin(a) + r * math.cos(a)


def _num(v):
    try:
        f = float(v)
    except (TypeError, ValueError, OverflowError):
        return None
    return f if math.isfinite(f) else None


class People:
    def __init__(self):
        self.lock = threading.Lock()
        self.lo, self.hi = (0.0, 0.0), (4.8, 3.9)     # the tubes' floor plan (set_bounds)
        self.slots = {}                               # slot -> person (see _new)
        self.sim_remote = self.walk_remote = False    # the simulated people came from the internet; the walker did
        self.walk = False                             # one simulated person walks a slow loop by itself
        self.walk_slot = None                         # ... in this slot (the lowest free one when switched on)
        self.walk_t = 0.0
        self.sim_at = 0.0
        self.last = None
        self.pose = SensorPose()
        self.sensor = None                            # {"source", "at", "info", "grid", "pose"}: the last report
        self.sensor_ids = {}                          # sensor track id -> slot
        self.came = 0                                 # people so far (tracked)

    def set_bounds(self, lo, hi):
        """The tubes' extent in layout metres (x, y, ...): where people can be and where the walker goes."""
        with self.lock:
            self.lo, self.hi = (float(lo[0]), float(lo[1])), (float(hi[0]), float(hi[1]))

    # ------------------------------------------------------------------ simulator
    def set_sim(self, people, walk=None, remote=False):
        """The simulated people now: [{"x", "y", "slot"?}, ...] (anyone not listed leaves, fading out).
        walk: True/False switches the walker on or off; None keeps it as it is. The walker takes the lowest
        free slot and keeps it; listing its slot with x, y takes it over (it stops walking and stays there).
        remote: sent from the internet. Effects see them, but no moving head follows them (tracked)."""
        with self.lock:
            self.sim_remote = bool(remote)
            now = time.monotonic()
            self._advance(now)
            self.sim_at = now
            if walk is not None:
                self.walk, self.walk_remote = bool(walk), bool(remote)
            busy = self._busy("sim")
            asked, new = {}, []
            for p in (people if isinstance(people, list) else [])[:MAX_PEOPLE]:
                if not isinstance(p, dict):
                    continue
                x, y = _num(p.get("x")), _num(p.get("y"))
                if x is None or y is None:
                    continue
                xy = self._clamp(x, y)
                slot = p.get("slot")
                if (isinstance(slot, int) and not isinstance(slot, bool) and 0 <= slot < MAX_PEOPLE and slot not in asked
                        and slot not in busy):
                    asked[slot] = xy                         # someone already here keeps their number
                else:
                    new.append(xy)
            wanted = dict(asked)
            if self.walk_slot is not None and self.walk_slot in asked:     # dragged: the walker stops here
                self.walk = False
            if not self.walk:
                self.walk_slot = None
            elif self.walk_slot is None:
                self.walk_slot = self._free_slot(set(wanted) | busy)
                self.walk = self.walk_slot is not None                      # no room for a walker: no walker
            if self.walk_slot is not None:
                wanted[self.walk_slot] = None                               # (it ignores x, y)
            for xy in new:
                slot = self._free_slot(set(wanted) | busy)
                if slot is not None:
                    wanted[slot] = xy
            for slot, q in self.slots.items():
                if slot not in wanted and q["src"] == "sim":
                    q["here"] = False
            for slot, xy in wanted.items():
                self._place(slot, xy if xy else self._walk_xy(self.walk_t), "sim", target=xy is not None)
            return self._status()

    def _busy(self, src):
        """Slots someone from another source is in now."""
        return {s for s, q in self.slots.items() if q["here"] and q["src"] != src}

    def _place(self, slot, xy, src, target=True):
        q = self.slots.get(slot)
        if q is None or q["src"] != src or (not q["here"] and q["present"] <= 0.0):
            fading = q["present"] if q is not None and q["src"] == src else 0.0
            q = self.slots[slot] = self._new(*xy)
            q["present"], q["src"] = fading, src
        if not q["here"] or not q["n"]:                   # (somebody new, or somebody back)
            self.came += 1
            q["id"] = self.came
        q["here"], q["n"], q["at"] = True, q["n"] + 1, time.monotonic()
        if target:
            q["tx"], q["ty"] = xy

    # ------------------------------------------------------------------ sensor
    def set_sensor(self, source, people, info=None, grid=None):
        """A sensor's report: people = [{"id", "f", "r", "h"?}] in its floor frame (see SensorPose). Each track
        id keeps its slot; ids not listed leave (fading out), and so does everyone if the reports stop."""
        with self.lock:
            now = time.monotonic()
            self._advance(now)
            source = str(source or "sensor")[:24]
            pose = self.pose.get(source)
            busy = self._busy("sensor")
            seen, out = {}, []
            for p in (people if isinstance(people, list) else [])[:MAX_PEOPLE * 2]:
                if not isinstance(p, dict):
                    continue
                f, r = _num(p.get("f")), _num(p.get("r"))
                if f is None or r is None or abs(f) > 30 or abs(r) > 30:
                    continue
                tid = str(p.get("id"))[:16]
                xy = self._clamp(*SensorPose.to_room(pose, f, r))
                slot = self.sensor_ids.get(tid)
                if slot is None or slot in seen.values() or slot in busy:
                    slot = self._free_slot(set(seen.values()) | busy)
                if slot is None:
                    continue
                seen[tid] = slot
                self._place(slot, xy, "sensor")
                out.append({"id": tid, "slot": slot, "x": round(xy[0], 3), "y": round(xy[1], 3)})
            for slot, q in self.slots.items():
                if q["src"] == "sensor" and slot not in seen.values():
                    q["here"] = False
            self.sensor_ids = seen
            self.sensor = {"source": source, "at": now, "info": info if isinstance(info, dict) else {},
                           "pose": pose, "people": out,
                           "grid": grid if isinstance(grid, dict) else (self.sensor or {}).get("grid")}
            return {"ok": True, "pose": pose, "people": out}

    def sensor_status(self, with_grid=False):
        with self.lock:
            s = self.sensor
            if s is None:
                return None
            r = {k: v for k, v in s.items() if k != "at" and (with_grid or k != "grid")}
            r["age"] = round(time.monotonic() - s["at"], 2)
            return r

    def _free_slot(self, taken):
        """The lowest slot nobody uses (nor is fading out of); else one that's only fading out."""
        free = [s for s in range(MAX_PEOPLE) if s not in taken]
        for s in free:
            if s not in self.slots:
                return s
        for s in free:
            if not self.slots[s]["here"]:
                return s
        return None

    @staticmethod
    def _new(x, y):
        return {"x": x, "y": y, "tx": x, "ty": y, "present": 0.0, "here": True, "speed": 0.0, "src": "sim", "id": 0, "n": 0, "at": 0.0}

    def _clamp(self, x, y):
        return (min(max(x, self.lo[0] - MARGIN), self.hi[0] + MARGIN),
                min(max(y, self.lo[1] - MARGIN), self.hi[1] + MARGIN))

    def _walk_xy(self, t):
        """A slow loop over the room (a Lissajous figure, ~0.4 m/s), inside the tubes' floor plan."""
        cx, cy = (self.lo[0] + self.hi[0]) / 2, (self.lo[1] + self.hi[1]) / 2
        hx, hy = max(0.2, (self.hi[0] - self.lo[0]) / 2 * 0.8), max(0.2, (self.hi[1] - self.lo[1]) / 2 * 0.8)
        return cx + hx * math.sin(t * 0.21), cy + hy * math.sin(t * 0.13 + 1.0)

    # ------------------------------------------------------------------ time
    def _advance(self, now):
        dt = 0.0 if self.last is None else min(max(now - self.last, 0.0), 1.0)
        self.last = now
        if self.slots and now - self.sim_at > SIM_TIMEOUT:      # forgotten by the studio: the simulated leave
            self.walk, self.walk_slot = False, None
            for q in self.slots.values():
                if q["src"] == "sim":
                    q["here"] = False
        if self.sensor_ids and self.sensor and now - self.sensor["at"] > SENSOR_TIMEOUT:   # the sensor went quiet
            self.sensor_ids = {}
            for q in self.slots.values():
                if q["src"] == "sensor":
                    q["here"] = False
        if dt <= 0.0:
            return
        self.walk_t += dt
        kp, ks = 1 - math.exp(-dt / EASE_POS), 1 - math.exp(-dt / EASE_SPEED)
        kq = 1 - math.exp(-dt / EASE_SENSOR)
        for slot in list(self.slots):
            q = self.slots[slot]
            if slot == self.walk_slot and q["here"]:
                q["tx"], q["ty"] = self._walk_xy(self.walk_t)
            ox, oy = q["x"], q["y"]
            k = kq if q["src"] == "sensor" else kp
            q["x"] += (q["tx"] - q["x"]) * k
            q["y"] += (q["ty"] - q["y"]) * k
            q["speed"] += (math.hypot(q["x"] - ox, q["y"] - oy) / dt - q["speed"]) * ks
            if q["here"]:
                q["present"] = min(1.0, q["present"] + dt / FADE_IN)
            else:
                q["present"] = max(0.0, q["present"] - dt / FADE_OUT)
                if q["present"] <= 0.0:
                    del self.slots[slot]

    # ------------------------------------------------------------------ reading
    def snapshot(self):
        """[{"slot", "x", "y", "present", "speed"}] now, by slot (the graph engine calls this every frame)."""
        with self.lock:
            self._advance(time.monotonic())
            return self._list()

    def tracked(self):
        """[(number, x, y, how many reports, when the last one was)] of the people here, as reported, those who came first
        first: for heads that follow somebody (tracks.Follow, which does its own smoothing). A new arrival has a new number."""
        with self.lock:
            now = time.monotonic()
            self._advance(now)
            out = []
            for s, q in self.slots.items():
                if q["here"] and not (q["src"] == "sim" and (self.walk_remote if s == self.walk_slot else self.sim_remote)):
                    if s == self.walk_slot:              # (walks by itself, in every frame)
                        q["n"], q["at"] = q["n"] + 1, now
                    out.append((q["id"], q["tx"], q["ty"], q["n"], q["at"]))
            return sorted(out)

    def _list(self):
        return [{"slot": s, "x": round(q["x"], 3), "y": round(q["y"], 3), "present": round(q["present"], 3),
                 "speed": round(q["speed"], 3), "here": q["here"], "tx": round(q["tx"], 3), "ty": round(q["ty"], 3),
                 "walker": bool(s == self.walk_slot and q["here"]), "src": q["src"]} for s, q in sorted(self.slots.items())]

    def _status(self):
        sensor = None
        if self.sensor is not None:
            sensor = {"source": self.sensor["source"], "age": round(time.monotonic() - self.sensor["at"], 2),
                      "pose": self.sensor["pose"], "info": self.sensor["info"]}
        return {"people": self._list(), "walk": self.walk, "source": "sim", "max": MAX_PEOPLE,
                "bounds": [list(self.lo), list(self.hi)], "sensor": sensor}

    def status(self):
        with self.lock:
            self._advance(time.monotonic())
            return self._status()
