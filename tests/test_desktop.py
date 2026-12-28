"""The desktop app (app/, docs/desktop.md), as it runs: its window, its icon's menu, and the server it starts or finds.

    cd app && cargo build --features hooks        (once, and after every change of app/)
    python -s tests/test_desktop.py [names]

The real app runs here with the real lights.pyw, against a small stand-in for server.py on a free port of its own, with every
file in a temporary folder. Never port 8080, the real server or its data. "hooks" is a feature for these tests only: the menu
answers `--menu <id>`, and what would be asked, told or opened in the browser is written to a file instead. The pages are read
through WebView2's debugging port. Windows of the app are seen on the screen while it runs. Without a built app everything but
the checks of its files is skipped. Own runner, no pytest."""

import base64
import ctypes
import json
import os
import re
import socket
import subprocess
import sys
import tempfile
import time
import traceback
import urllib.request
from ctypes import wintypes
from pathlib import Path

from websockets.exceptions import WebSocketException

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "app"
EXE = Path(os.environ.get("LIGHTSHADERS_EXE") or APP / "target" / "debug" / "Lightshaders.exe")
PYW = Path(sys.base_exec_prefix) / "pythonw.exe"

SERVER = r'''
import json, os, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
D, PORT, MODE = CONF["dir"], CONF["port"], CONF["mode"]
with open(os.path.join(D, "runs.txt"), "a") as f:
    f.write(f"{os.getpid()}\n")
if MODE == "crash":
    print("Traceback: the stand-in fell over"); sys.exit(1)
S = {"mode": "manual", "brightness": 80, "project": {"id": "demo", "name": "Sal & scen"}, "night": {"on": True, "start": "22:00", "end": "08:00", "active": False, "lit": False}}
HANG = False
PAGE = """<!doctype html><html lang="en"><title>Stand-in</title><h1>Site</h1><script>
window.got = []; window.dirty = false;
addEventListener('beforeunload', (e) => { if (window.dirty) e.preventDefault(); });
setTimeout(() => { window.AppWindow = { ready: () => true, openFiles: async (l) => { for (const f of l) window.got.push([f.name, btoa(String.fromCharCode(...new Uint8Array(await f.slice(0, 3000).arrayBuffer()))), f.size]); } }; }, 300);
</script>"""
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def out(self, code, body, kind="application/json"):
        body = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(code); self.send_header("Content-Type", kind); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        global HANG
        if self.path == "/hang": HANG = True
        while HANG: time.sleep(1)
        if self.path == "/api/health": return self.out(200, {"ok": True, "frame_age": 0.01, "fps": 40, "uptime": 1})
        if self.path == "/api/brief": return self.out(200, S)
        self.out(200, PAGE.encode(), "text/html; charset=utf-8")
    def do_POST(self):
        b = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        with open(os.path.join(D, "posts.txt"), "a") as f: f.write(json.dumps([self.path, b]) + "\n")
        if self.path == "/api/mode": S["mode"] = b["mode"]
        if self.path == "/api/brightness": S["brightness"] = b["value"]
        if self.path == "/api/settings": S["night"].update(b["night"])
        self.out(200, {})
print("the stand-in is up", flush=True)
ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
'''


class Skip(Exception):
    pass


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def until(what, seconds=15.0, every=0.1):
    end = time.monotonic() + seconds
    while True:
        try:
            v = what()
        except (OSError, KeyError, IndexError, ValueError, WebSocketException):
            v = None
        if v:
            return v
        if time.monotonic() > end:
            return v
        time.sleep(every)


# ---- windows and processes, read from Windows itself
U, K = ctypes.WinDLL("user32"), ctypes.WinDLL("kernel32")
U.GetWindowLongPtrW.restype = ctypes.c_ssize_t
K.OpenProcess.restype, K.CloseHandle.argtypes, K.WaitForSingleObject.argtypes = wintypes.HANDLE, [wintypes.HANDLE], [wintypes.HANDLE, wintypes.DWORD]
PROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)


def alive(pid):
    h = K.OpenProcess(0x00101000, False, int(pid))
    if not h:
        return False
    try:
        name, n = ctypes.create_unicode_buffer(520), wintypes.DWORD(520)
        K.QueryFullProcessImageNameW(h, 0, name, ctypes.byref(n))       # (Windows gives the number to another program soon after)
        return K.WaitForSingleObject(h, 0) == 0x102 and "python" in name.value.lower().rsplit("\\", 1)[-1]
    finally:
        K.CloseHandle(h)


def windows_of(pid):
    """[(hwnd, title, visible, (left, top, right, bottom))] of the app's own windows."""
    out = []

    def one(h, _):
        p = wintypes.DWORD()
        U.GetWindowThreadProcessId(h, ctypes.byref(p))
        cls = ctypes.create_unicode_buffer(80)
        U.GetClassNameW(h, cls, 80)
        if p.value == pid and cls.value == "Tauri Window":
            t, r = ctypes.create_unicode_buffer(300), wintypes.RECT()
            U.GetWindowTextW(h, t, 300)
            U.GetWindowRect(h, ctypes.byref(r))
            out.append((h, t.value, bool(U.IsWindowVisible(h)), (r.left, r.top, r.right, r.bottom)))
        return True
    U.EnumWindows(PROC(one), 0)
    return out


def OWN(p):
    return "tauri.localhost" in p["url"]


def SITE(p):
    return "window=1" not in p["url"] and not OWN(p)


class Run:
    """One folder, one port, one app. mode: what the stand-in does. server: "none" (the app starts it) or "there"."""

    def __init__(self, mode="ok", server="none", answer="yes", settings=None):
        if not EXE.is_file():
            raise Skip("the app isn't built: cd app && cargo build --features hooks")
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.d, self.port, self.cdp = Path(self.tmp.name), free_port(), free_port()
        self.script = self.d / "stand_in_server.py"
        self.script.write_text(f"CONF = {dict(dir=str(self.d), port=self.port, mode=mode)!r}\n" + SERVER, encoding="utf-8")
        (self.d / "logs").mkdir()
        (self.d / "app").mkdir()
        if settings is not None:
            (self.d / "app" / "window.json").write_text(json.dumps(settings), encoding="utf-8")
        self.env = {**{k: v for k, v in os.environ.items() if not k.startswith(("ROOMLIGHTS_", "LIGHTSHADERS_"))},
                    "ROOMLIGHTS_SCRIPT": str(self.script), "ROOMLIGHTS_LOGS": str(self.d / "logs"), "ROOMLIGHTS_PORT": str(self.port),
                    "ROOMLIGHTS_TICK": "0.2", "ROOMLIGHTS_CHECK_EVERY": "0.5", "ROOMLIGHTS_CHECK_TIMEOUT": "0.7", "ROOMLIGHTS_GRACE": "1.5",
                    "ROOMLIGHTS_FAILS": "3", "LIGHTSHADERS_PORT": str(self.port), "LIGHTSHADERS_APP_DATA": str(self.d / "app"),
                    "LIGHTSHADERS_PROGRAM": str(ROOT), "LIGHTSHADERS_PYTHON": str(PYW), "LIGHTSHADERS_ANSWER": answer, "LIGHTSHADERS_SLOW": "4",
                    "LIGHTSHADERS_HOOK_LOG": str(self.d / "hooks.txt"), "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS": f"--remote-debugging-port={self.cdp}"}
        assert self.port != 8080
        self.others, self.p = [], None
        if server == "there":
            self.others.append(subprocess.Popen([sys.executable, str(self.script)], stdout=subprocess.DEVNULL))
            assert until(lambda: self.get("/api/health"))

    def __enter__(self):
        return self

    def __exit__(self, *a):
        for p in [self.p, *self.others]:
            if p and p.poll() is None:
                p.kill()
                p.wait(10)
        for pid in self.pids():
            assert until(lambda: not alive(pid), 5), f"a stand-in is left behind: {pid}"
        for _ in range(20):                             # (the browser lets go of its folder a moment after the app)
            try:
                return self.tmp.cleanup()
            except OSError:
                time.sleep(0.3)

    def office(self):
        """Somebody else's lights.pyw, as the office's scheduled task starts it."""
        env = {k: v for k, v in self.env.items() if not k.startswith("LIGHTSHADERS_")}
        self.others.append(subprocess.Popen([str(PYW), "-s", str(ROOT / "lights.pyw")], env=env, cwd=self.d))
        return self.others[-1]

    def stop_all(self, launcher=None):
        """As stop-lights.cmd: the launcher first, then its server. Without `launcher`: the one the app started."""
        pid = launcher.pid if launcher else self.ours()
        for x in (pid, self.pids()[-1]):
            subprocess.run(["taskkill", "/F", "/PID", str(x)], capture_output=True)

    def ours(self):
        ps = "Get-CimInstance Win32_Process -Filter \"Name='pythonw.exe'\" | ? { $_.CommandLine -like '*lights.pyw*' -and $_.ParentProcessId -eq %d } | %% { $_.ProcessId }" % self.p.pid
        return int(subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True).stdout.split()[0])

    def own(self, code):
        """An expression in the app's own page."""
        return self.js(code, OWN)

    def cross(self, h):
        U.PostMessageW(h, 0x0010, 0, 0)

    def start(self, *args, wait=True):
        self.p = subprocess.Popen([str(EXE), *args], env=self.env, cwd=self.d)
        if wait:
            assert until(lambda: self.js("document.title") == "Stand-in", 25), self.told()
        return self

    def again(self, *args):
        """The program started once more: it hands its arguments to the one that runs."""
        assert subprocess.run([str(EXE), *args], env=self.env, cwd=self.d, timeout=20).returncode == 0

    def menu(self, item):
        self.again("--menu", item)

    def get(self, path):
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}{path}", timeout=2) as r:
            return r.read()

    def lines(self, name):
        p = self.d / name
        return p.read_text(encoding="utf-8").splitlines() if p.exists() else []

    def pids(self):
        return [int(x) for x in self.lines("runs.txt")]

    def told(self):
        return self.lines("hooks.txt")

    def posts(self):
        return [json.loads(x) for x in self.lines("posts.txt")]

    def pages(self):
        with urllib.request.urlopen(f"http://127.0.0.1:{self.cdp}/json", timeout=2) as r:
            return [p for p in json.load(r) if p["type"] == "page"]

    def js(self, code, page=lambda p: True):
        """The value of an expression in the first page that `page` says yes to."""
        from websockets.sync.client import connect
        p = [x for x in reversed(self.pages()) if page(x)][0]
        with connect(p["webSocketDebuggerUrl"], max_size=None) as ws:
            ws.send(json.dumps({"id": 1, "method": "Runtime.evaluate", "params": {"expression": code, "awaitPromise": True, "returnByValue": True, "userGesture": True}}))
            while True:
                m = json.loads(ws.recv(timeout=10))
                if m.get("id") == 1:
                    r = m["result"]
                    if "exceptionDetails" in r:
                        raise ValueError(r["exceptionDetails"])        # (until() asks again: the page may not be there yet)
                    return r["result"].get("value")

    def windows(self):
        return windows_of(self.p.pid)

    def seen(self):
        return [w for w in self.windows() if w[2]]


# ------------------------------------------------------------ its files
def test_no_page_can_call_the_app():
    conf = json.loads((APP / "tauri.conf.json").read_text(encoding="utf-8"))
    assert conf["app"]["security"]["capabilities"] == [] and conf["app"]["withGlobalTauri"] is False and conf["app"]["windows"] == []
    assert not (APP / "capabilities").exists() and "default-src 'none'" in conf["app"]["security"]["csp"]
    src = "".join(p.read_text(encoding="utf-8") for p in (APP / "src").glob("*.rs"))
    assert "tauri::command" not in src and "invoke_handler" not in src and "dangerous" not in src
    toml = (APP / "Cargo.toml").read_text(encoding="utf-8")
    assert re.findall(r"^tauri-plugin-\S+", toml, flags=re.M) == ["tauri-plugin-single-instance"] and "\nhooks = []" in toml and "default = " not in toml


def test_the_app_and_the_program_agree():
    """What is written twice, because one half is Rust: the sizes, the port, the mutex and the pages."""
    sys.path.insert(0, str(ROOT))
    import ledshader
    import projects
    files, route, win = ((APP / "src" / n).read_text(encoding="utf-8") for n in ("files.rs", "route.rs", "win.rs"))
    size = {k: eval(v) for k, v in re.findall(r'"(\w+)" => Some\(([\d *]+)\)', files)}
    assert size == {"roomlights": projects.MAX_IMPORT, "ledshader": ledshader.MAX_BYTES}, size
    js = (ROOT / "web" / "appwindow.js").read_text(encoding="utf-8")
    assert re.search(r"MOST_FILES: usize = (\d+)", files)[1] == re.search(r"MAX_FILES = (\d+)", js)[1]
    assert "Lightshaders-launcher-{port}" in win and "Lightshaders-launcher-{port}" in (ROOT / "lights.pyw").read_text(encoding="utf-8")
    views = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    for page in re.findall(r'\("\w+", "([\w/]+)"\)', route):
        assert f'data-view="{page.split("/")[0]}"' in views, page


# ------------------------------------------------------------ the app itself
def test_it_starts_the_server_and_takes_it_along():
    with Run() as r:
        r.start()
        assert len(r.pids()) == 1 and r.js("location.href") == f"http://127.0.0.1:{r.port}/" and [w[1] for w in r.seen()] == ["Stand-in"]
        r.menu("quit")
        assert r.p.wait(10) == 0
        assert until(lambda: not alive(r.pids()[0]), 5)
        assert [x for x in r.told() if "Quit Lightshaders and stop the lights?" in x or "Avsluta Lightshaders och stoppa" in x], r.told()


def test_the_installer_ends_it_without_a_question():
    with Run(answer="no") as r:
        assert subprocess.run([str(EXE), "--quit"], env=r.env, cwd=r.d, timeout=20).returncode == 0       # (none runs: nothing is started)
        assert not r.pids()
        r.start()
        r.js("window.dirty = true")
        r.again("--quit")
        assert r.p.wait(10) == 0 and until(lambda: not alive(r.pids()[0]), 5) and not r.told()


def test_the_installer_knows_whether_a_window_was_open():
    for args, answer in ((["--background"], 11), ([], 10)):
        with Run() as r:
            r.start(*args, wait=not args)
            assert until(r.pids, 20)
            time.sleep(1)
            stop = [str(EXE), "--setup-stop", str(EXE.parent)]
            assert subprocess.run(stop, env=r.env, cwd=r.d, timeout=40).returncode == answer, args
            assert r.p.wait(5) is not None and until(lambda: not alive(r.pids()[0]), 5)


def test_the_folder_with_the_rooms():
    with Run() as r:
        r.env["ROOMLIGHTS_DATA"] = str(r.d / "not made yet")
        r.start()
        r.menu("data")
        assert until(lambda: any(x.startswith("inform There is no folder yet") or x.startswith("inform Det finns ingen mapp") for x in r.told()), 12), r.told()


def test_no_is_no():
    with Run(answer="no") as r:
        r.start()
        r.menu("quit")
        assert until(lambda: any(x.startswith("ask no") for x in r.told()))
        time.sleep(0.5)
        assert r.p.poll() is None and alive(r.pids()[0])
    with Run(answer="no", server="there") as r:         # put away with an edit that isn't saved, and too busy to answer
        r.start()
        r.js("window.dirty = true")
        r.cross(r.seen()[0][0])
        assert until(lambda: not r.seen(), 5)
        r.js("setTimeout(() => { const end = Date.now() + 9000; while (Date.now() < end); }, 200); 1")
        time.sleep(0.5)
        r.menu("quit")
        assert until(lambda: any(x.startswith("ask no") for x in r.told()), 12)
        time.sleep(0.5)
        assert r.p.poll() is None
    with Run(answer="no", server="there") as r:         # minimised: after Cancel it still doesn't draw
        r.start()
        r.js("window.dirty = true")
        h = r.seen()[0][0]
        U.ShowWindow(h, 6)
        assert until(lambda: r.js("document.hidden") is True, 5)
        r.menu("quit")
        assert until(lambda: any(x.startswith("ask no") for x in r.told()), 8)
        assert until(lambda: r.js("document.hidden") is True, 3)
        U.ShowWindow(h, 9)
        assert until(lambda: r.js("document.hidden") is False, 5)


def test_a_crash_or_the_task_manager_leaves_nothing_behind():
    with Run() as r:
        r.start()
        r.p.kill()
        r.p.wait(5)
        assert until(lambda: not alive(r.pids()[0]), 5) and len(r.pids()) == 1
        time.sleep(1.0)                                 # (the launcher is gone too: it would have started another)
        assert len(r.pids()) == 1


def test_a_server_that_runs_is_shown_and_left_alone():
    with Run(server="there") as r:
        at = time.monotonic()
        r.start()
        print(f"      a server that is there is shown after {time.monotonic() - at:.1f} s")
        assert len(r.pids()) == 1 and not (r.d / "logs" / "lights.log").exists()
        r.menu("quit")
        assert r.p.wait(10) == 0 and not r.told()       # nothing to ask: it stops nothing
        assert r.get("/api/health") and len(r.pids()) == 1
    with Run(server="there") as r:                      # and when it is stopped by whoever runs it, nothing is started here
        r.start()
        r.others[0].kill()
        time.sleep(5)
        assert len(r.pids()) == 1 and r.p.poll() is None


def test_the_cross_only_puts_the_window_away():
    with Run() as r:
        r.start()
        for i in range(2):
            h = r.seen()[0][0]
            U.PostMessageW(h, 0x0010, 0, 0)             # WM_CLOSE, as the cross
            assert until(lambda: not r.seen(), 5)
            assert until(lambda: r.js("document.hidden") is True, 5), "a page nobody sees must not go on drawing"
            assert r.p.poll() is None and r.get("/api/health") and r.js("window.mark = (window.mark || 0) + 1") == i + 1    # (the same page still)
            r.again()
            assert until(lambda: r.seen(), 5) and until(lambda: r.js("document.hidden") is False, 5)
        h = r.seen()[0][0]
        U.ShowWindow(h, 6)                              # minimised, and back from the taskbar
        assert until(lambda: r.js("document.hidden") is True, 5)
        U.ShowWindow(h, 9)
        assert until(lambda: r.js("document.hidden") is False, 5)
        assert len([x for x in r.told() if x.startswith("inform")]) == 1        # said the first time only
        assert len(r.pids()) == 1


def test_a_server_that_hangs_is_started_again_and_found():
    with Run() as r:
        r.start()
        first = r.pids()[0]
        try:
            r.get("/hang")
        except OSError:
            pass
        assert until(lambda: len(r.pids()) == 2, 15) and until(lambda: r.get("/api/health"), 10)
        assert not alive(first) and r.p.poll() is None and not r.told()
        r.menu("b:40")
        assert until(lambda: r.posts()), "the menu finds it again"


def test_a_window_that_was_loaded_while_it_was_gone_comes_back():
    with Run(server="there") as r:
        r.start()
        r.others[0].kill()
        r.others[0].wait(5)
        r.js("setTimeout(() => location.reload(), 50)")
        assert until(lambda: "Stand-in" not in [p["title"] for p in r.pages()], 10), r.pages()
        r.others.append(subprocess.Popen([sys.executable, str(r.script)], stdout=subprocess.DEVNULL))
        assert until(lambda: r.js("document.title") == "Stand-in", 20)


def test_links_go_where_they_should():
    with Run(server="there") as r:
        r.start()
        here = f"http://127.0.0.1:{r.port}/"
        for js, out in [("window.open('https://example.com/a')", "https://example.com/a"), ("location.href = 'https://example.com/b'", "https://example.com/b"),
                        ("(() => { const a = document.createElement('a'); a.href = 'http://example.com/c'; a.target = '_blank'; a.rel = 'noopener'; document.body.append(a); a.click(); })()", "http://example.com/c")]:
            r.js(js + "; 1")
            assert until(lambda: f"browse {out}" in r.told(), 5), (js, r.told())
        told = r.told()
        for js in ("location.href = 'file:///C:/Windows/System32/calc.exe'", "window.open('file:///C:/Windows/win.ini')", "window.open('ms-settings:')", "location.href = 'search-ms:query=x'",
                   "location.href = 'http://tauri.localhost/index.html'", "location.href = 'http://tauri.localhost/go/retry'", "window.open('http://tauri.localhost/go/logs')"):
            r.js(f"try {{ {js} }} catch (e) {{}} 1")
            time.sleep(0.3)
        assert r.js("location.href") == here and r.told() == told and len(r.windows()) == 1
        # Tauri's own bridge is there in every page, and lets this one do nothing
        said = r.js("""(async () => { const out = [], T = window.__TAURI_INTERNALS__; if (!T) return ['none'];
            for (const c of ['plugin:window|close', 'plugin:app|version', 'plugin:webview|create_webview_window', 'plugin:event|listen', 'plugin:path|resolve_directory', 'anything'])
              out.push(await T.invoke(c, {}).then(() => 'DONE ' + c, (e) => 'no'));
            return out; })()""")
        assert said == ["none"] or set(said) == {"no"}, said
        assert re.fullmatch(r"\d+\.\d+\.\d+", r.js("window.LightshadersApp"))


def test_windows_of_their_own():
    with Run(server="there") as r:
        r.start()
        r.js("window.w = window.open('/?window=1#timeline', 'lightshaders-timeline', 'popup,width=900,height=600'); 1")
        assert until(lambda: len(r.seen()) == 2, 8) and r.js("!!window.w && !window.w.closed", lambda p: "window=1" not in p["url"])
        pop = lambda p: "#timeline" in p["url"]  # noqa: E731
        assert until(lambda: r.js("document.title", pop) == "Stand-in", 8)
        r.menu("w:timeline")                            # the menu brings the same one forward
        time.sleep(1)
        assert len(r.seen()) == 2
        # (back to its page if it has gone on to another, and to the project that is asked for)
        r.js("location.hash = '#library'", pop)
        popped = lambda p: "window=1" in p["url"]  # noqa: E731
        r.menu("w:timeline")
        assert until(lambda: r.js("location.hash", popped) == "#timeline", 5)
        ask = "window.open('/?window=1&project=demo#timeline', 'x%d', 'popup'); 1"
        r.js(ask % 1, SITE)
        assert until(lambda: r.js("location.search", popped) == "?window=1&project=demo", 8) and len(r.seen()) == 2
        # changed in the window itself: its address still says demo
        r.js("window.Projects = { openId: () => 'office' }; window.old = 1", popped)
        r.js(ask % 3, SITE)
        assert until(lambda: r.js("window.old === undefined && document.title === 'Stand-in'", popped), 8)
        r.js("window.dirty = true", popped)
        r.js(ask.replace("demo", "other") % 2, SITE)
        assert until(lambda: "project=other" in r.js("location.search", popped), 8) and r.told()[-1].startswith("ask yes") and len(r.seen()) == 2
        asked = len(r.told())
        r.menu("w:live")
        assert until(lambda: len(r.seen()) == 3, 8)
        # an edit that isn't saved: the window asks before it goes
        r.js("window.dirty = true", pop)
        r.env["LIGHTSHADERS_ANSWER"] = "yes"
        for h, *_ in r.seen():
            U.PostMessageW(h, 0x0010, 0, 0)
        assert until(lambda: not r.seen(), 8)
        assert len([x for x in r.told()[asked:] if x.startswith("ask yes")]) == 1, r.told()
        assert r.p.poll() is None and r.get("/api/health")


def test_files_reach_the_page_whole():
    with Run(server="there") as r:
        small, big = r.d / "Ljus & mörker 'x'.ledshader", r.d / "Rum.roomlights"
        small.write_bytes(bytes(range(256)) * 4)
        big.write_bytes(b"R" * (5 * 1024 * 1024))
        (r.d / "stor.ledshader").write_bytes(b"x" * (256 * 1024 + 1))
        (r.d / "bild.png").write_bytes(b"x")
        r.start(str(small))                             # the app closed
        got = until(lambda: r.js("window.got"), 10)
        assert got == [[small.name, base64.b64encode(small.read_bytes()).decode(), 1024]], got
        r.again(str(big))                               # open
        assert until(lambda: len(r.js("window.got")) == 2, 15) and r.js("window.got[1][2]") == 5 * 1024 * 1024 and r.js("window.got[1][0]") == "Rum.roomlights"
        U.PostMessageW(r.seen()[0][0], 0x0010, 0, 0)    # put away
        assert until(lambda: not r.seen(), 5)
        r.again("bild.png", "stor.ledshader", "borta.ledshader")
        assert until(lambda: len([x for x in r.told() if "stor.ledshader" in x or "borta.ledshader" in x]) == 2, 8), r.told()
        assert until(lambda: r.seen(), 5) and len(r.js("window.got")) == 2


def test_another_program_on_the_port():
    with Run() as r:
        r.others.append(subprocess.Popen([sys.executable, "-m", "http.server", str(r.port), "--bind", "127.0.0.1"], cwd=r.d, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
        assert until(lambda: r.get("/"))
        r.start(wait=False)
        own = lambda p: "tauri.localhost" in p["url"]  # noqa: E731
        assert until(lambda: str(r.port) in (r.js("document.getElementById('text').textContent", own) or ""), 15)
        assert not r.pids() and r.js("document.body.dataset.state", own) == "failed"
        r.others[0].kill()                              # it is closed: Try again
        r.others[0].wait(5)
        time.sleep(1)
        r.js("document.getElementById('retry').click()", own)
        assert until(lambda: r.js("document.title") == "Stand-in", 20) and len(r.pids()) == 1


def test_a_server_that_falls_over_shows_why():
    with Run(mode="crash") as r:
        r.start(wait=False)
        own = lambda p: "tauri.localhost" in p["url"]  # noqa: E731
        assert until(lambda: "fell over" in (r.js("document.getElementById('log').textContent", own) or ""), 25)
        r.script.write_text(r.script.read_text(encoding="utf-8").replace("'mode': 'crash'", "'mode': 'ok'"), encoding="utf-8")
        r.js("document.getElementById('retry').click()", own)
        assert until(lambda: r.js("document.title") == "Stand-in", 75, 0.5), "the launcher tries again, and the window opens it"


def test_stopped_from_outside_stays_stopped():
    """stop-lights.cmd: the launcher and the server are ended, and nobody starts them again until the user asks."""
    with Run() as r:
        r.start()
        r.js("location.hash = '#library'")
        assert (r.d / "logs" / "lights.lock").exists()
        r.stop_all()
        time.sleep(5)
        assert len(r.pids()) == 1 and r.p.poll() is None
        # the open window says so by itself, with a button
        own = lambda p: "tauri.localhost" in p["url"]  # noqa: E731
        assert until(lambda: r.js("document.body.dataset.state", own) == "failed", 10)
        r.js("document.getElementById('retry').click()", own)
        assert until(lambda: r.own("document.body.dataset.state") == "waiting", 1.5), "the button is seen to do something at once"
        assert until(lambda: r.js("document.title") == "Stand-in", 20) and len(r.pids()) == 2
        assert until(lambda: r.js("location.hash") == "#library", 5)            # and back to the same page


def test_the_offices_own_server_is_never_taken_over():
    """The app is opened just when the office's server hangs; then the lights are stopped, and started again some seconds later."""
    with Run() as r:
        r.env["ROOMLIGHTS_FAILS"] = "1000"              # (the office's launcher takes its time)
        task = r.office()
        assert until(lambda: r.get("/api/health"), 15)
        try:
            r.get("/hang")
        except OSError:
            pass
        r.start(wait=False)
        assert until(lambda: r.own("document.body.dataset.state"), 15)
        time.sleep(2)
        r.stop_all(task)
        time.sleep(3)
        assert len(r.pids()) == 1 and r.own("document.body.dataset.state") == "failed", "it was stopped: only the user starts it"
        task = r.office()
        assert until(lambda: r.js("document.title") == "Stand-in", 20) and len(r.pids()) == 2
        r.menu("quit")
        assert r.p.wait(10) == 0 and task.poll() is None and r.get("/api/health")
        r.stop_all(task)


def test_pressing_start_many_times_starts_one():
    with Run() as r:                                    # nobody else: three quick presses are one
        r.start()
        r.stop_all()
        assert until(lambda: r.own("document.body.dataset.state") == "failed", 15)
        n = len(r.pids())
        r.own("(() => { const b = document.getElementById('retry'); b.click(); setTimeout(() => b.click(), 120); setTimeout(() => b.click(), 240); })()")
        assert until(lambda: r.js("document.title", SITE) == "Stand-in", 20)
        time.sleep(3)
        assert len(r.pids()) == n + 1
    with Run() as r:                                    # the office's server hangs, and somebody presses the button three times
        r.env["ROOMLIGHTS_FAILS"] = "1000"
        task = r.office()
        assert until(lambda: r.get("/api/health"), 15)
        try:
            r.get("/hang")
        except OSError:
            pass
        r.start(wait=False)
        assert until(lambda: r.own("document.body.dataset.state") == "failed", 25)
        for i in range(3):
            r.own("document.getElementById('retry').click()")
        time.sleep(1)
        n = len(r.pids())
        r.stop_all(task)
        time.sleep(4)
        task = r.office()
        assert until(lambda: r.js("document.title", SITE) == "Stand-in", 25) and len(r.pids()) == n + 1 and task.poll() is None
        r.stop_all(task)


def test_what_is_being_made_is_not_left():
    with Run() as r:
        r.start()
        assert until(lambda: r.js("(AppWindow.busy = () => true) && (window.mine = 1)"), 5)
        r.stop_all()
        time.sleep(6)
        assert r.js("window.mine", SITE) == 1 and not r.told()
        r.again()                                       # the user looks at it: it asks, and starts
        assert until(lambda: any(x.startswith("ask yes") for x in r.told()), 8), r.told()
        assert until(lambda: r.get("/api/health"), 15) and r.js("window.mine", SITE) == 1


def test_what_usually_runs_the_lights_comes_first():
    with Run(settings={"other": True}) as r:            # opened by hand before the scheduled task has started
        r.start(wait=False)
        assert until(lambda: r.own("document.getElementById('retry').textContent"), 15)
        time.sleep(3)
        assert not r.pids() and r.own("document.body.dataset.state") == "waiting"
        task = r.office()
        assert until(lambda: r.js("document.title") == "Stand-in", 20) and len(r.pids()) == 1
        r.stop_all(task)
    with Run(settings={"other": True}) as r:            # and who doesn't want to wait can start it, without changing that
        r.start(wait=False)
        assert until(lambda: r.own("document.getElementById('retry').textContent"), 15)
        r.own("document.getElementById('retry').click()")
        assert until(lambda: r.js("document.title") == "Stand-in", 20) and len(r.pids()) == 1
        time.sleep(2.5)
        assert json.loads((r.d / "app" / "window.json").read_text(encoding="utf-8"))["other"] is True
    with Run(settings={"other": True, "missed": 2}) as r:       # but not for ever
        r.start(wait=False)
        assert until(lambda: r.own("document.getElementById('retry').textContent"), 15)
        r.own("document.getElementById('retry').click()")
        assert until(lambda: r.js("document.title") == "Stand-in", 20)
        assert until(lambda: json.loads((r.d / "app" / "window.json").read_text(encoding="utf-8"))["other"] is False, 5)


def test_a_server_that_never_comes_back_is_said():
    """It has been on, and then falls over at each start: the window says so instead of showing the browser's error."""
    with Run() as r:
        r.start()
        r.script.write_text(r.script.read_text(encoding="utf-8").replace("'mode': 'ok'", "'mode': 'crash'"), encoding="utf-8")
        subprocess.run(["taskkill", "/F", "/PID", str(r.pids()[0])], capture_output=True)
        assert until(lambda: "fell over" in r.own("document.getElementById('log').textContent"), 25)


def test_a_launcher_that_ends_at_once():
    with Run() as r:
        import msvcrt
        lock = open(r.d / "logs" / "lights.lock", "a+b")
        lock.seek(0)
        msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)       # (as lights.pyw holds it)
        r.start(wait=False)
        assert until(lambda: r.own("document.body.dataset.state") == "failed", 20)
        text = r.own("document.getElementById('text').textContent")
        assert "4" not in text and "60" not in text and ("while it was starting" in text or "under starten" in text), text
        r.cross(r.seen()[0][0])
        assert until(lambda: [x for x in r.told() if "running the lights now" in x or "kör inte lamporna just nu" in x], 5), r.told()
        lock.close()
        r.again()
        r.own("document.getElementById('retry').click()")
        assert until(lambda: r.js("document.title") == "Stand-in", 20)


def test_a_file_waits_for_the_server():
    with Run() as r:
        f = r.d / "a.ledshader"
        f.write_bytes(b"abc")
        r.start()
        r.stop_all()
        r.again(str(f))
        assert until(lambda: r.own("document.body.dataset.state") == "failed", 10)
        time.sleep(1)
        r.own("document.getElementById('retry').click()")
        assert until(lambda: r.js("window.got", SITE), 25) == [["a.ledshader", "YWJj", 3]]
        time.sleep(4)
        assert len(r.js("window.got", SITE)) == 1       # (once)
        r.js("setTimeout(() => { const end = Date.now() + 14000; while (Date.now() < end); }, 200); 1", SITE)
        time.sleep(0.5)
        r.again(str(f))                                 # a page too busy to say that it has it: still once
        time.sleep(18)
        assert until(lambda: len(r.js("window.got", SITE)) == 2, 15)
        time.sleep(4)
        assert len(r.js("window.got", SITE)) == 2


def test_only_the_apps_own_page_has_its_buttons():
    with Run(server="there") as r:
        r.start()
        r.menu("w:live")
        assert until(lambda: len(r.seen()) == 2, 8)
        r.others[0].kill()
        assert until(lambda: r.own("document.body.dataset.state") == "failed", 15)
        live = lambda p: "#live" in p["url"]  # noqa: E731
        for go in ("retry", "logs"):
            r.js(f"location.href = 'http://tauri.localhost/go/{go}'; 1", live)
        time.sleep(3)
        assert len(r.pids()) == 1 and r.own("document.body.dataset.state") == "failed" and "Lightshaders" not in str(r.told())


def test_a_page_opens_only_so_many_windows():
    with Run(server="there") as r:
        r.start()
        r.js("for (let i = 0; i < 9; i++) window.open('/?window=1#p' + i, 'w' + i, 'popup'); 1")
        time.sleep(3)
        assert 2 <= len(r.windows()) <= 5, r.windows()
        n = len(r.windows())
        r.js("window.close()", lambda p: "#p0" in p["url"])     # a page may close its own window
        assert until(lambda: len(r.windows()) == n - 1, 5)
        time.sleep(5)
        for i in range(12):
            r.js(f"location.href = 'https://example.com/{i}'; 1", SITE)
        time.sleep(1)
        assert len([x for x in r.told() if x.startswith("browse")]) == 4, r.told()


def end_the_browser(r):
    ps = "Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe'\" | ? { $_.ParentProcessId -eq %d } | %% { $_.ProcessId }" % r.p.pid
    for pid in subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True).stdout.split():
        subprocess.run(["taskkill", "/F", "/PID", pid], capture_output=True)


def test_the_browser_that_ends_is_started_again():
    with Run(server="there") as r:
        r.start()
        r.menu("w:live")
        live = lambda p: "#live" in p["url"]  # noqa: E731
        assert until(lambda: r.js("document.title", live) == "Stand-in", 8)
        r.js("window.old = 1", live)
        end_the_browser(r)
        assert until(lambda: r.js("document.title", SITE) == "Stand-in" and r.js("document.title + !window.old", live) == "Stand-intrue", 20)
        assert len(r.seen()) == 2 and r.p.poll() is None
    with Run(server="there") as r:                      # started with Windows, and only a window of its own open
        r.start("--background", wait=False)
        time.sleep(3)
        r.menu("w:live")
        assert until(lambda: r.js("document.title") == "Stand-in", 15)
        r.js("window.old = 1")
        end_the_browser(r)
        assert until(lambda: r.js("document.title + !window.old") == "Stand-intrue", 20) and len(r.seen()) == 1


def test_a_page_that_takes_long_is_waited_for():
    with Run() as r:
        r.start()
        r.js("location.hash = '#library'")
        r.stop_all()
        assert until(lambda: r.own("document.body.dataset.state") == "failed", 15)
        r.script.write_text(r.script.read_text(encoding="utf-8").replace("        self.out(200, PAGE", "        time.sleep(5)\n        self.out(200, PAGE"), encoding="utf-8")
        r.own("document.getElementById('retry').click()")
        assert until(lambda: r.js("location.hash", SITE) == "#library" and r.js("document.title", SITE) == "Stand-in", 25)


def test_language_and_theme_follow_any_window():
    with Run(server="there", settings={"lang": "en"}) as r:
        r.start("--background", wait=False)
        time.sleep(2)
        r.menu("w:live")
        assert until(lambda: r.js("document.title") == "Stand-in", 15)
        r.js("document.documentElement.lang = 'sv'; window.theme = { choice: () => 'light' }; 1")
        kept = lambda: json.loads((r.d / "app" / "window.json").read_text(encoding="utf-8"))  # noqa: E731
        assert until(lambda: kept().get("lang") == "sv" and kept().get("theme") == "light", 10), kept()


def test_the_menu():
    with Run(server="there") as r:
        r.start("--background", wait=False)
        assert until(lambda: r.p.poll() is None and (r.d / "app" / "window.json").exists(), 15)
        time.sleep(3.5)
        assert not r.windows()                          # started with Windows: only the icon
        assert until(lambda: r.get("/api/brief"))
        for item, sent in [("b:40", ["/api/brightness", {"value": 40}]), ("off", ["/api/mode", {"mode": "off"}]), ("off", ["/api/mode", {"mode": "manual", "resume": True}]),
                           ("night", ["/api/settings", {"night": {"on": False}}]), ("night", ["/api/settings", {"night": {"on": True}}]), ("lit", ["/api/night/light", {"minutes": 60}])]:
            n = len(r.posts())
            r.menu(item)
            assert until(lambda: len(r.posts()) == n + 1, 5), item
            path, body = r.posts()[-1]
            assert body.pop("by") and [path, body] == sent, (item, path, body)
            time.sleep(0.7)                             # (it looks again at once)
        # turned off by somebody else while music sync plays: on again is music sync
        for mode in ("music", "off"):
            urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{r.port}/api/mode", json.dumps({"mode": mode}).encode()), timeout=3).read()
            time.sleep(3.6)
        n = len(r.posts())
        r.menu("off")
        assert until(lambda: len(r.posts()) == n + 1, 5) and r.posts()[-1][1]["mode"] == "music"
        r.menu("nonsense")
        r.menu("b:300")
        time.sleep(0.5)
        assert len(r.posts()) == 9 and not r.told()


def test_start_with_windows():
    import winreg
    run = r"Software\Microsoft\Windows\CurrentVersion\Run"

    def value(name):
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, run) as k:
                return winreg.QueryValueEx(k, name)[0]
        except OSError:
            return None
    with Run(server="there") as r:
        name = f"Lightshaders-{r.port}"
        r.start()
        assert value(name) is None
        try:
            r.menu("login")
            assert until(lambda: value(name) == f'"{EXE}" --background', 5), value(name)
            r.menu("login")
            assert until(lambda: value(name) is None, 5)
        finally:
            subprocess.run(["reg", "delete", "HKCU\\" + run, "/v", name, "/f"], capture_output=True)


def test_windows_come_back_where_they_were():
    with Run(server="there") as r:
        r.start()
        h = r.seen()[0][0]
        U.SetWindowPos(h, None, 140, 90, 900, 640, 0x0014)
        assert until(lambda: r.seen()[0][3][:2] == (140, 90), 5)
        want = r.seen()[0][3]
        U.ShowWindow(h, 3)                              # maximised, and back: the place before that is the one that is kept
        time.sleep(2.5)
        U.ShowWindow(h, 9)
        assert until(lambda: r.seen()[0][3] == want, 5)
        U.ShowWindow(h, 3)
        time.sleep(2.5)
        kept = json.loads((r.d / "app" / "window.json").read_text(encoding="utf-8"))["windows"]["main"]
        assert kept["max"] is True and (kept["x"], kept["y"]) == (140, 90), kept
        U.ShowWindow(h, 9)
        time.sleep(2.5)
        r.menu("quit")
        r.p.wait(10)
        r.start()
        assert until(lambda: r.seen() and r.seen()[0][3] == want, 5), (want, r.seen())
    with Run(server="there", settings={"windows": {"main": {"x": 90000, "y": -90000, "w": 90000, "h": 2, "max": False}, "x": 7}, "lang": 3}) as r:
        r.start()                                       # a screen that is gone, and nonsense
        x0, y0, x1, y1 = r.seen()[0][3]
        w, h = U.GetSystemMetrics(0), U.GetSystemMetrics(1)
        assert -20 <= x0 < x1 <= w + 20 and -20 <= y0 < y1 <= h + 20 and y1 - y0 >= 200, r.seen()


if __name__ == "__main__":
    U.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
    tests = [(k, v) for k, v in list(globals().items()) if k.startswith("test_") and callable(v) and (len(sys.argv) < 2 or k in sys.argv[1:])]
    failed = skipped = 0
    for name, fn in tests:
        t = time.perf_counter()
        try:
            fn()
            print(f"ok    {name}  ({time.perf_counter() - t:.1f} s)", flush=True)
        except Skip as e:
            skipped += 1
            print(f"skip  {name}: {e}", flush=True)
        except Exception:
            failed += 1
            print(f"FAIL  {name}", flush=True)
            traceback.print_exc()
    print(f"\n{len(tests) - failed - skipped}/{len(tests)} passed" + (f", {skipped} skipped" if skipped else ""))
    sys.exit(1 if failed else 0)
