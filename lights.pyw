"""
lights.pyw - runs Room Lights (Lightshaders) in the background, with no windows.

Started with pythonw.exe (no console), it runs server.py as a hidden child process, writes its output to
logs/server.log, and restarts it when it
- exits ("exited with code N");
- stops answering GET /api/health ("not answering for 60 s"), or answers 503 because the engine's frames stopped
  ("frames stopped for 60 s"). The check runs every 10 s with a 5 s timeout, starting 120 s after each start (the
  start-up grace period: the server is up in 1-11 s); after 6 failed checks in a row the process is ended (only the
  process started here) and started again. If it doesn't end, the new start waits until it has or its port is free,
  for up to 30 s (a second server can't open the port while the old one holds it).
After 5 restarts within 10 minutes it waits 60 s before each further start (a crash loop once restarted the server
every 5 s for a week). Starts, restarts, back-offs and their reasons go to logs/lights.log. Only one copy runs at a time
(logs/lights.lock).

    pythonw lights.pyw        start (the "Room Lights" scheduled task does this at logon)
    stop-lights.cmd           stop everything

Every value can be set by an environment variable, for tests (tests/test_watchdog.py runs this against fake servers);
the defaults are the values above: ROOMLIGHTS_SCRIPT (server.py), ROOMLIGHTS_PORT (8080), ROOMLIGHTS_LOGS (logs),
ROOMLIGHTS_TICK (5: s between looks at the child), ROOMLIGHTS_CHECK_EVERY (10), ROOMLIGHTS_CHECK_TIMEOUT (5),
ROOMLIGHTS_GRACE (120), ROOMLIGHTS_FAILS (6), ROOMLIGHTS_BACKOFF_RESTARTS (5), ROOMLIGHTS_BACKOFF_WINDOW (600),
ROOMLIGHTS_BACKOFF_WAIT (60), ROOMLIGHTS_HOLD (30). Relative paths are taken from this folder.
ROOMLIGHTS_PORT only tells the launcher where to check: server.py always listens on its own PORT (8080).
"""

import http.client
import json
import math
import os
import socket
import subprocess
import sys
import time
from pathlib import Path

sys.dont_write_bytecode = True                                  # (the program's folder may be one that nothing is written in)
from paths import data_folder, has_office                                   # (beside the program, unless ROOMLIGHTS_DATA names a folder)

HERE = Path(__file__).resolve().parent
PYTHON = Path(sys.executable).with_name("python.exe")    # console python, run hidden
CREATE_NO_WINDOW = 0x08000000
MAX_LOG = 5 * 1024 * 1024
SERVER_PORT = 8080                                       # server.PORT (server.py isn't imported here: numpy, fastapi)
# name: (default, lowest allowed). Each is read from ROOMLIGHTS_<NAME>; a missing, unreadable or too low value
# falls back to the default.
SETTINGS = {"script": ("server.py", None), "port": (SERVER_PORT, 1), "logs": ("logs", None), "tick": (5.0, 0.01),
            "check_every": (10.0, 0.01), "check_timeout": (5.0, 0.01), "grace": (120.0, 0.0), "fails": (6, 1),
            "backoff_restarts": (5, 1), "backoff_window": (600.0, 0.0), "backoff_wait": (60.0, 0.0),
            "hold": (30.0, 0.0)}
ENV = {name: "ROOMLIGHTS_" + name.upper() for name in SETTINGS}


def config(env=None):
    """The launcher's settings from the environment, with today's values as defaults."""
    env = os.environ if env is None else env
    cfg = {}
    for name, (default, low) in SETTINGS.items():
        raw, value = (env.get(ENV[name]) or "").strip(), default
        if raw and isinstance(default, str):
            value = raw
        elif raw:
            try:
                value = type(default)(float(raw)) if isinstance(default, float) else int(raw)
            except ValueError:
                value = default
            if not math.isfinite(value) or value < low or (name == "port" and value > 65535):
                value = default
        cfg[name] = value
    cfg["script"] = (HERE / cfg["script"]).resolve()
    cfg["logs"] = ((HERE if (env.get(ENV["logs"]) or "").strip() else data_folder(env)) / cfg["logs"]).resolve()
    return cfg


def already_running(logs):
    """Single instance: hold an exclusive lock on logs/lights.lock for our lifetime. (Opened without truncating, so a
    second copy that finds it locked leaves the first one's file as it is.)"""
    import msvcrt
    global _lock
    _lock = open(logs / "lights.lock", "a+")
    _lock.seek(0)
    try:
        msvcrt.locking(_lock.fileno(), msvcrt.LK_NBLCK, 1)
    except OSError:
        _lock.close()
        return True
    _lock.truncate(0)
    _lock.write(str(os.getpid()))
    _lock.flush()
    return False


def tell_app(port):
    """A mutex that says a launcher runs for this port, held for our lifetime: the desktop app (app/src/win.rs) then waits for
    this one's server instead of starting its own, also while the server is being started again. True: another one has it."""
    global _told
    try:
        import ctypes
        k = ctypes.WinDLL("kernel32", use_last_error=True)
        k.CreateMutexW.argtypes, k.CreateMutexW.restype = [ctypes.c_void_p, ctypes.c_int, ctypes.c_wchar_p], ctypes.c_void_p
        _told = k.CreateMutexW(None, 0, f"Local\\Lightshaders-launcher-{port}")
        return bool(_told) and ctypes.get_last_error() == 183           # ERROR_ALREADY_EXISTS
    except Exception:                                   # (never in the way of the lights)
        _told = None
    return False


def health(port, timeout):
    """One look at GET /api/health on this PC: ("ok", None), ("frames", frame_age or None) for a 503, ("silent", None)
    for no answer within the timeout, or ("other", status) for any other answer (an older server without the endpoint:
    404), which still shows a server that answers. http.client, not urllib: no proxy settings apply."""
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
    try:
        conn.request("GET", "/api/health")
        r = conn.getresponse()
        body = r.read(4096)
    except (OSError, http.client.HTTPException):
        return "silent", None
    finally:
        conn.close()
    if r.status == 200:
        return "ok", None
    if r.status != 503:
        return "other", r.status
    try:
        age = json.loads(body).get("frame_age")
        return "frames", float(age) if age is not None else None
    except (ValueError, TypeError, AttributeError):
        return "frames", None


def port_free(port):
    """Nobody holds the port: a bind to it succeeds on both 0.0.0.0 (the server) and 127.0.0.1 (a sandbox), each
    closed at once. Windows refuses a bind that clashes with a listening socket unless both set SO_REUSEADDR."""
    for host in ("0.0.0.0", "127.0.0.1"):
        s = socket.socket()
        try:
            s.bind((host, port))
        except OSError:
            return False
        finally:
            s.close()
    return True


class Child:
    def __init__(self, name, script):
        self.name, self.script = name, script
        self.proc = None
        self.due = 0.0                                  # when to start it (proc None: waiting, e.g. backing off)
        self.held = None                                # since when its start waits for an old process to go
        self.started = self.next_check = 0.0
        self.fails, self.kinds, self.age = 0, [], None
        self.odd = False                                # an answer other than 200/503 was logged since this start


class Launcher:
    """The supervision loop. step() is one look at every child; run() repeats it every `tick` seconds."""
    KILL_WAIT = 5.0                                     # s to wait for an ended process to go

    def __init__(self, cfg, clock=time.monotonic):
        self.cfg, self.clock = cfg, clock
        # The internet side is Tailscale Funnel (its own Windows service), so only the server runs here.
        # tunnel.py (Cloudflare quick tunnel) is kept as a fallback: add Child("tunnel", HERE / "tunnel.py") to use it
        # again (only "server" gets health checks).
        self.children = [Child("server", cfg["script"])]
        self.restarts = []                              # when restarts happened, for the back-off
        self.stuck = []                                 # [child, proc, last noted]: ended but still running

    def note(self, msg):
        log = self.cfg["logs"] / "lights.log"
        try:
            if log.exists() and log.stat().st_size > MAX_LOG:          # keep one old log around
                log.replace(log.with_suffix(".old.log"))
        except OSError:
            pass                                        # (rotate next time; the line still goes in)
        try:
            with open(log, "a", encoding="utf-8") as f:
                f.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')}  {msg}\n")
        except OSError:
            pass                                        # (a log that can't be written never stops the launcher)

    def command(self, child):
        # Absolute script path, so stop-lights.cmd can tell these apart from other python programs.
        # -s skips the user site-packages: a `pip install --user platformio` put old typing_extensions/starlette/uvicorn
        # there, which shadowed the real ones and crash-looped the server after the 2026-11-11 reboot.
        return [str(PYTHON), "-s", "-u", str(child.script)]

    def start(self, child, now):
        child.due, child.held = now + self.cfg["tick"], None    # (should this raise, the next try is a tick away)
        log = self.cfg["logs"] / f"{child.name}.log"
        try:
            if log.exists() and log.stat().st_size > MAX_LOG:
                log.replace(log.with_suffix(".old.log"))
        except OSError:
            pass                                        # (still open somewhere: rotate next time)
        # The launcher's own settings stay here; everything else (ROOMLIGHTS_FAKE_MIDI, ...) goes on to the child.
        env = {k: v for k, v in os.environ.items() if k not in ENV.values()}
        env.update(PYTHONIOENCODING="utf-8", PYTHONUNBUFFERED="1")
        if data_folder() != HERE:
            env["PYTHONPYCACHEPREFIX"] = str(data_folder() / "cache")   # (nothing is written in the program's folder; a second
                                                        # start is about a second faster with Python's compiled files)
        out = None
        try:
            out = open(log, "a", encoding="utf-8", errors="replace")
            out.write(f"\n===== {time.strftime('%Y-%m-%d %H:%M:%S')}  starting {child.script.name} =====\n")
            out.flush()
        except OSError as e:                            # a log that can't be written never keeps the lights off
            if out is not None:
                out.close()
            out = None
            self.note(f"{log.name} can't be written ({e}) - starting {child.script.name} without its output")
        try:
            child.proc = subprocess.Popen(self.command(child), cwd=HERE, stdin=subprocess.DEVNULL,
                                          stdout=out if out is not None else subprocess.DEVNULL,
                                          stderr=subprocess.STDOUT, creationflags=CREATE_NO_WINDOW, env=env)
        except OSError as e:
            child.proc, child.due = None, now + max(self.cfg["backoff_wait"], self.cfg["tick"])
            self.note(f"{child.script.name} couldn't be started ({e}) - trying again in {child.due - now:g} s")
            return
        finally:
            if out is not None:
                out.close()
        child.started, child.fails, child.kinds, child.odd = now, 0, [], False
        child.next_check = now + self.cfg["grace"]      # no checks during the start-up grace period

    def restart(self, child, now, reason):
        cfg = self.cfg
        self.restarts = [t for t in self.restarts if now - t < cfg["backoff_window"]]
        child.proc = None
        if len(self.restarts) >= cfg["backoff_restarts"]:
            child.due = now + cfg["backoff_wait"]
            self.note(f"{child.script.name} {reason} - {len(self.restarts)} restarts within {cfg['backoff_window']:g} s:"
                      f" waiting {cfg['backoff_wait']:g} s before starting it again")
        else:
            child.due = now
            self.note(f"{child.script.name} {reason} - restarting")
        self.restarts.append(now)
        if child.due <= now and not self.held(child, now):
            self.start(child, now)

    def kill(self, proc):
        proc.kill()                                     # TerminateProcess on this handle: that process only

    def end(self, child):
        """End a hung child: the Popen started here, that process and nothing else. One that doesn't go is kept in
        `stuck`, tried again every step, and holds back the next start (held())."""
        proc = child.proc
        try:
            self.kill(proc)
            proc.wait(timeout=self.KILL_WAIT)
            return
        except subprocess.TimeoutExpired:
            pass
        except OSError as e:
            if proc.poll() is not None:
                return
            self.note(f"{child.script.name} (pid {proc.pid}) couldn't be ended: {e!r}")
        self.note(f"{child.script.name} (pid {proc.pid}) still running {self.KILL_WAIT:g} s after it was ended")
        self.stuck.append([child, proc, self.clock()])

    def sweep(self, now):
        """Every step: forget ended processes that have gone, end the others again, and say so (each step while a start
        waits for them, otherwise once a minute)."""
        for entry in list(self.stuck):
            child, proc, noted = entry
            if proc.poll() is not None:
                self.stuck.remove(entry)
                self.note(f"{child.script.name} (pid {proc.pid}) has ended")
                continue
            try:
                self.kill(proc)
            except OSError:
                pass
            if child.held is not None or now - noted >= 60:
                entry[2] = now
                self.note(f"{child.script.name} (pid {proc.pid}) still running after it was ended - ending it again")

    def held(self, child, now):
        """Whether the child's start waits: an ended process of it still runs and its port isn't free, for at most
        `hold` seconds."""
        if not any(c is child and p.poll() is None for c, p, _ in self.stuck) or child.name != "server" \
                or port_free(self.cfg["port"]):
            child.held = None
            return False
        if child.held is None:
            child.held = now
            self.note(f"{child.script.name} start waits until the old process has gone or port {self.cfg['port']} is"
                      f" free (at most {self.cfg['hold']:g} s)")
        if now - child.held < self.cfg["hold"]:
            child.due = now + self.cfg["tick"]          # (looks again a tick later, not at once)
            return True
        self.note(f"{child.script.name} old process still holds port {self.cfg['port']} after {now - child.held:.0f} s"
                  " - starting it anyway")
        child.held = None
        return False

    def check(self, child, now):
        cfg = self.cfg
        child.next_check = now + cfg["check_every"]
        kind, age = health(cfg["port"], cfg["check_timeout"])
        if kind == "other":
            if not child.odd:
                child.odd = True
                self.note(f"{child.script.name} answers GET /api/health with {age}: it runs, but its frames can't be"
                          " checked")
            kind = "ok"
        if kind == "ok":
            if child.fails >= 2:
                self.note(f"{child.script.name} answering again after {child.fails} failed health checks")
            child.fails, child.kinds = 0, []
            return
        child.fails, child.age = child.fails + 1, age
        child.kinds.append(kind)
        if child.fails < cfg["fails"]:
            return
        self.end(child)
        self.restart(child, self.clock(), self.reason(child))

    def reason(self, child):
        """The run of failed checks in words: a 503 at the end means the frames stopped, otherwise it's not answering
        (after frames that stopped first, when 503s were most of the run)."""
        span, kinds = self.cfg["fails"] * self.cfg["check_every"], child.kinds
        if kinds[-1] == "frames":
            age = child.age
            return f"frames stopped for {age if age is not None and age >= span else span:.0f} s"
        if kinds.count("frames") > kinds.count("silent"):
            return f"frames stopped, then not answering ({span:.0f} s in all)"
        return f"not answering for {span:.0f} s"

    def step(self, now=None):
        now = self.clock() if now is None else now
        self.sweep(now)
        for child in self.children:
            if child.proc is None:
                if now >= child.due and not self.held(child, now):
                    self.start(child, now)
                continue
            code = child.proc.poll()
            if code is not None:
                self.restart(child, now, f"exited with code {code}")
            elif child.name == "server" and now >= child.next_check:
                self.check(child, now)

    def run(self, stop=lambda: False):
        cfg = self.cfg
        self.note(f"Room Lights starting (watchdog: GET /api/health on port {cfg['port']} every {cfg['check_every']:g} s"
                  f" from {cfg['grace']:g} s after a start; restart after {cfg['fails']} failed checks)")
        while not stop():
            try:
                self.step()
            except Exception as e:                      # the launcher itself must never stop over one bad look
                self.note(f"watchdog error: {e!r}")
                time.sleep(cfg["tick"])                 # (and never spins on one)
                continue
            wake = min([self.clock() + cfg["tick"]] + [c.next_check if c.proc is not None else c.due for c in self.children])
            time.sleep(min(cfg["tick"], max(0.01, wake - self.clock())))

    def kill_all(self):
        """(For tests: the launcher itself never ends its children; stop-lights.cmd does.)"""
        for proc in [c.proc for c in self.children] + [p for _, p, _ in self.stuck]:
            if proc is not None and proc.poll() is None:
                proc.kill()
                proc.wait(10)


def main():
    cfg = config()
    while True:
        try:
            cfg["logs"].mkdir(parents=True, exist_ok=True)
            break
        except OSError:                                 # (a data folder on a drive that isn't there yet at logon)
            time.sleep(max(cfg["tick"], 1.0))
    if already_running(cfg["logs"]):
        return
    other = tell_app(cfg["port"])
    w = Launcher(cfg)
    if other and not has_office(data_folder()):         # (an installed one gives way; the office's never does)
        w.note("another launcher runs on this computer, so this one ends")
        return
    if cfg["port"] != SERVER_PORT and cfg["script"] == HERE / "server.py":
        w.note(f"warning: ROOMLIGHTS_PORT is {cfg['port']}, but server.py listens on {SERVER_PORT}: every health check"
               " would fail and restart it")
    w.run()


if __name__ == "__main__":
    main()
