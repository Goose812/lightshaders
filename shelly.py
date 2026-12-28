"""The Shelly Presence Gen4 (mmWave, on the office network) as a people sensor: Lightshaders asks it for live
positions and hands them to people.py, like any other sensor does through POST /api/people/sensor.

It runs when the project on the lights has a "host" in its "shelly" sensor (the office: mapping/sensors.json
{"shelly": {"host": "192.168.1.52", "x", "y", "yaw", "mirror"}}), a private address or a .local name.
The Shelly's own frame: y = metres forward, x = metres sideways, along the floor. It reports once a second
(fixed in its firmware), only while it sees someone, and stops after 60 s unless it's asked again.

"tilt" (degrees, default 0) corrects a wrong tilt setting in the Shelly: with one, people seem to climb or sink as
they walk away. The office's is 45: it is set to 49 degrees and hangs almost level (measured 2026-12-07 by standing
at known spots: the height someone seems to have only stays the same with 45, and so do the distances).

Between two reports a person glides in a straight line, so the light moves steadily one report behind
instead of in one-second steps."""
import ipaddress
import json
import math
import re
import threading
import time

try:
    from shelly_echoes import Ghosts
except ImportError:
    Ghosts = None

SOURCE = "shelly"
ASK_EVERY = 40.0          # s: Presence.LiveTrack runs for 60 s
TICK = 0.1                # s between two reports to people.py
GLIDE = 1.1               # s from one position to the next (a little more than the report interval)
CONFIRM = 2               # reports before a new track counts (a single one is often a reflection)
HOLD = 4.0                # s a track stays after its last report (someone standing still drops out at times)
SAME = 1.0                # m: a new track this near one that just went missing is the same person
MERGE = 0.6               # m: two tracks this near each other on the floor are one person (chest and legs)
HEIGHT = 2.5              # m: the mounting height set in the Shelly (its z = 0 is the floor)
OTHER = 2.0               # s: another sensor (or someone else's bridge) that reported this recently goes first
_NAME = re.compile(r"[A-Za-z0-9-]{1,63}\.local")


def clean_host(v):
    """The Shelly's address if it is one on the local network, else None."""
    if not isinstance(v, str):
        return None
    if _NAME.fullmatch(v):
        return v
    try:
        ip = ipaddress.IPv4Address(v)
    except ValueError:
        return None
    return v if ip.is_private and not ip.is_loopback and not ip.is_link_local and not ip.is_unspecified else None


class Tracks:
    """The Shelly's reports as steady people (no I/O, so it can be tested)."""

    def __init__(self, tilt=0.0, ghosts=False):
        self.ghosts = Ghosts() if ghosts else None
        self.t = {}               # the Shelly's track id -> track
        self.n = 0
        self.cos, self.sin = math.cos(math.radians(tilt)), math.sin(math.radians(tilt))

    def report(self, objects, now):
        seen = {}
        for o in objects if isinstance(objects, list) else []:
            try:
                tid, x, y = str(o["id"]), float(o["x"]), float(o["y"])
                if self.sin:                              # turned level again, about the sensor
                    y = y * self.cos + (float(o["z"]) - HEIGHT) * self.sin
            except (KeyError, TypeError, ValueError):
                continue
            if math.isfinite(x) and math.isfinite(y):
                seen[tid] = (x, y)
        if self.ghosts:
            for tid in self.ghosts.mark(seen, now):
                del seen[tid]
                self.t.pop(tid, None)                     # (at once, and no new track takes its place over)
        for tid, xy in seen.items():
            q = self.t.get(tid)
            if q is None:
                lost = [(math.dist(v["to"], xy), k) for k, v in self.t.items() if k not in seen and v["hits"] >= CONFIRM]
                if lost and min(lost)[0] <= SAME:
                    q = self.t[tid] = self.t.pop(min(lost)[1])
            if q is None:
                self.n += 1
                q = self.t[tid] = {"id": self.n, "from": xy, "to": xy, "t0": now, "hits": 0}
            # until it counts it has no place of its own to glide from
            q["from"] = self._at(q, now) if q["hits"] >= CONFIRM else xy
            q["to"], q["t0"], q["seen"] = xy, now, now
            q["hits"] += 1

    @staticmethod
    def _at(q, now):
        k = min(1.0, max(0.0, (now - q["t0"]) / GLIDE))
        return tuple(a + (b - a) * k for a, b in zip(q["from"], q["to"]))

    def people(self, now):
        """[{"id", "f", "r"}] now, for people.set_sensor."""
        self.t = {k: q for k, q in self.t.items() if now - q["seen"] <= HOLD}
        out = []
        for q in sorted(self.t.values(), key=lambda q: q["id"]):
            if q["hits"] >= CONFIRM:
                x, y = self._at(q, now)
                if any(math.hypot(x - p["r"], y - p["f"]) < MERGE for p in out):
                    q["double"] = True
                    continue
                if q.get("double") and now - q["seen"] > 1.5:     # the other half of someone who walked on
                    continue
                q["double"] = False
                out.append({"id": f"s{q['id']}", "f": round(y, 3), "r": round(x, 3)})
        return out


def events(msg):
    """The object lists in one message from the Shelly (an empty list = nobody)."""
    try:
        m = json.loads(msg)
        if m.get("method") != "NotifyEvent":
            return []
        return [e.get("object") or [] for e in m["params"]["events"] if e.get("event") in ("track", "no_track")]
    except (ValueError, KeyError, TypeError, AttributeError):
        return []


class Bridge:
    def __init__(self, people, log=print):
        """people: people.People (the engine's)."""
        self.people, self.log = people, log
        self.stopping = threading.Event()

    def start(self):
        threading.Thread(target=self._run, daemon=True, name="shelly").start()

    def stop(self):
        self.stopping.set()

    def setup(self):
        """(host or None, tilt, leave echoes out) from the sensors file."""
        pose = self.people.pose
        pose.get(SOURCE)                                  # (re-reads the file when it changed)
        s = pose.all.get(SOURCE) if isinstance(pose.all, dict) else None
        if not isinstance(s, dict):
            return None, 0.0, False
        t = s.get("tilt")
        ok = isinstance(t, (int, float)) and not isinstance(t, bool) and -90 <= t <= 90
        return clean_host(s.get("host")), float(t) if ok else 0.0, Ghosts is not None and s.get("ghosts") is True

    def send(self, tracks, now):
        """Hand the people over, unless another sensor is reporting. True if they were."""
        s = self.people.sensor
        if s and not s["info"].get("bridge") and time.monotonic() - s["at"] < OTHER:
            return False
        self.people.set_sensor(SOURCE, tracks.people(now), {"bridge": True})
        return True

    def _run(self):
        from websockets.sync.client import connect
        said = None
        while not self.stopping.is_set():
            host, tilt, ghosts = self.setup()
            if not host:
                said = None
                self.stopping.wait(2.0)
                continue
            try:
                with connect(f"ws://{host}/rpc", open_timeout=5, close_timeout=1, max_size=1 << 18, proxy=None) as ws:
                    ws.send(json.dumps({"id": 1, "src": "room-lights", "method": "Presence.LiveTrack"}))
                    ws.recv(timeout=5)                    # (its answer; one that hangs up at once isn't "connected")
                    if said != "up":
                        said = "up"
                        self.log("Shelly presence sensor: connected")
                    self._listen(ws, host, tilt, ghosts)
            except Exception as e:                        # unplugged, restarting, off the network: keep trying
                if said != "down":
                    said = "down"
                    self.log(f"Shelly presence sensor: no contact ({type(e).__name__}), trying again every 5 s")
                self.stopping.wait(5.0)

    def _listen(self, ws, host, tilt, ghosts=False):
        tracks, asked, tick = Tracks(tilt, ghosts), time.monotonic(), 0.0
        while not self.stopping.is_set() and self.setup() == (host, tilt, ghosts):
            now = time.monotonic()
            if now - asked > ASK_EVERY:
                asked = now
                ws.send(json.dumps({"id": 1, "src": "room-lights", "method": "Presence.LiveTrack"}))
            try:
                for objects in events(ws.recv(timeout=max(0.01, tick + TICK - now))):
                    tracks.report(objects, time.monotonic())
            except TimeoutError:
                pass
            now = time.monotonic()
            if now - tick >= TICK:
                tick = now
                self.send(tracks, now)
