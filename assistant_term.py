"""The assistant's terminal (docs/assistant.md, "The terminal"): the person's own Claude Code in a pseudo-terminal
(termproc.py), which can use Lightshaders' tools and nothing else on the PC.

Whoever can type here can run anything on this PC (a line that starts with "!" goes to Windows' shell), so it is guarded as a
shell is: only from this PC itself, only from Lightshaders' own page, with a token made at each start of the server, and off
until someone switches it on. The setup key goes into a file, never into the program's arguments or a log. What Claude Code
prints about the sign-in is thrown away: only whether there is one is kept.

    TERMINAL = assistant_term.routes(app, deps)       # before the static mount
    deps: key() the setup key, folder() a Path, port(), log(text), changed() (from any thread), guide() the system prompt's text
    TERMINAL.status() -> "off" | "stopped" | "running"; TERMINAL.key_changed() after a new setup key
"""

import asyncio
import collections
import importlib.util
import ipaddress
import json
import os
import re
import secrets
import sys
import threading
import time
from pathlib import Path

from fastapi import HTTPException, Request, WebSocket, WebSocketDisconnect
from starlette.concurrency import run_in_threadpool

import jobproc
import termproc

TESTED = "2.1.355"                # the version of Claude Code this was made for: the page says so when a newer one is installed
OLDEST = "2.1.248"                # the first with --restricted
ASK = 20                          # s for `claude --version` and `claude auth status`, each
FIRST = 5.0                       # s to send the first message
SOCKETS = 8                       # open sockets, those that haven't sent it included
BODY = 4096                       # bytes of a POST
MESSAGE = 64 * 1024               # characters of a message; uvicorn stops at 64 kB too (ws_max_size)
TYPED = 32 * 1024                 # bytes of "data" in a message
TICK = 1 / 30                     # s between two messages to a page
PIECE = 64 * 1024                 # characters of output in a message ...
BEHIND = 1024 * 1024              # ... and waiting for a page that reads slowly: more, and it gets a fresh replay

# What proxies add. Everything that comes in through the Funnel, a tunnel or another proxy on this PC has 127.0.0.1 as its
# address, or the one the proxy tells.
PROXY = ("forwarded", "via", "x-real-ip", "x-client-ip", "true-client-ip", "x-cluster-client-ip", "x-original-host")
PROXIES = ("x-forwarded-", "cf-", "tailscale-")

# Built-in tools that reach this PC or the internet. --tools "" removes them all; this is for a version where it doesn't.
DENY = ["Bash", "PowerShell", "Monitor", "Read", "Edit", "Write", "NotebookEdit", "Glob", "Grep", "WebFetch", "WebSearch"]
SETTINGS = {
    "permissions": {"allow": ["mcp__lightshaders__*"], "deny": DENY, "defaultMode": "dontAsk",
                    "disableBypassPermissionsMode": "disable", "disableAutoMode": "disable"},
    "disableClaudeAiConnectors": True, "disableAllHooks": True, "autoMemoryEnabled": False,
    "disableRemoteControl": True,                         # (it would let someone type here from another device)
    "disableAgentView": True,                             # (sessions in the background would outlive the terminal)
    "disableBundledSkills": True, "disableSkillShellExecution": True, "disableWorkflows": True,
    "disableDeepLinkRegistration": "disable",
}
# The start of the system prompt's addition (deps.guide()). /mcp gives its own instructions too.
GUIDE = """You run in the Assistant panel of Lightshaders, an app that drives LED lights. Somebody asks you for effects and \
setups in words, and sees the app beside you: what you change appears there at once, with a preview and an Undo.
- You have Lightshaders' tools and nothing else: no files, no shell, no web. Don't offer what would need them.
- The person may never have used Claude Code and may not write code. Answer in their language, shortly, in the words the app uses, \
without code unless they ask.
- Make it instead of describing it. Ask only when two readings would give clearly different results."""

# Set by a Claude Code that started this server (someone developing Lightshaders with it), or modes without our tools.
NOT_OURS = ("CLAUDECODE", "CLAUDE_CODE_CHILD_SESSION", "CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_ENTRYPOINT",
            "CLAUDE_CODE_SSE_PORT", "CLAUDE_CODE_SAFE_MODE", "CLAUDE_CODE_SIMPLE")


def is_here(conn):
    """From this PC itself, and not from another website open in a browser on it (also not one whose name was made to point
    here: the Host is checked). A WebSocket must have an Origin, which every browser sends."""
    h = conn.headers
    if any(k in PROXY or k.startswith(PROXIES) for k in h.keys()):
        return False
    try:
        ip = ipaddress.ip_address(conn.client.host)
    except (AttributeError, ValueError):
        return False
    if not (getattr(ip, "ipv4_mapped", None) or ip).is_loopback:
        return False
    hosts, origins = h.getlist("host"), h.getlist("origin")
    if len(hosts) != 1 or len(origins) > 1 or not re.fullmatch(r"(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?", hosts[0].lower()):
        return False
    if not origins:
        return conn.scope["type"] != "websocket"
    return origins[0].lower() == "http://" + hosts[0].lower()


# ------------------------------------------------------------------ Claude Code ----
def places(env=None):
    """Where claude.exe can be: PATH, then where its installer, npm and WinGet put it. PATH can be older than the
    installation, since a server gets its own when it starts. npm's claude.cmd isn't used but what it starts: cmd.exe would
    read the arguments in its own way. Never the desktop app, which has the same name."""
    env = os.environ if env is None else env
    npm = Path("node_modules", "@anthropic-ai", "claude-code")
    dirs = [d.strip('"') for d in env.get("PATH", "").split(os.pathsep)]
    dirs = [Path(d) for d in dirs if d and os.path.isabs(d)]                  # (never the current folder)
    if env.get("USERPROFILE"):
        dirs.append(Path(env["USERPROFILE"], ".local", "bin"))
    if env.get("APPDATA"):
        dirs.append(Path(env["APPDATA"], "npm"))
    for root in (env.get("LOCALAPPDATA"), env.get("ProgramFiles") or env.get("PROGRAMFILES")):
        if root:
            winget = Path(root, "Microsoft", "WinGet") if root == env.get("LOCALAPPDATA") else Path(root, "WinGet")
            dirs.append(winget / "Links")
            try:
                dirs += sorted((winget / "Packages").glob("Anthropic.ClaudeCode_*"))
            except OSError:
                pass
    out = []
    for d in dirs:
        if "windowsapps" in str(d).lower() or "anthropicclaude" in str(d).lower():
            continue
        for f in (d / "claude.exe", d / npm / "bin" / "claude.exe"):
            try:
                if f.is_file() and f not in out:
                    out.append(f)
            except OSError:
                pass
    return out


def version_of(text):
    """(2, 1, 355) from "2.1.355 (Claude Code)", or None."""
    m = re.match(r"\s*(\d{1,6})\.(\d{1,6})\.(\d{1,6})\b.*Claude Code", text)
    return tuple(map(int, m.groups())) if m else None


def _tuple(v):
    return tuple(map(int, v.split(".")))


def _stamp(path):
    try:
        s = os.stat(path)
        return s.st_mtime_ns, s.st_size
    except OSError:
        return None


def look():
    """Runs what it finds, so it can take a while. -> {"command": [...] or None, "version", "signed_in", "checked", "stamp"}"""
    commands = [[str(p)] for p in places()]
    if os.environ.get("ROOMLIGHTS_FAKE_CLAUDE") == "1":   # (tests and the sandbox: a program of our own in its place)
        commands = [[getattr(sys, "_base_executable", None) or sys.executable, "-s",
                     str(Path(__file__).resolve().parent / "tests" / "fake_claude.py")]]
    out = {"command": None, "version": None, "signed_in": None, "checked": time.time(), "stamp": None}
    for c in commands[:6]:
        stamp = _stamp(c[0])
        try:
            code, text = jobproc.run([*c, "--version"], b"", ASK, None)
        except OSError:
            continue
        v = version_of(text[:200].decode("utf-8", "replace")) if code == 0 else None
        if v is None:
            continue
        out.update(command=c, version=".".join(map(str, v)), stamp=stamp)
        try:                                              # (its text can hold an e-mail address: not read)
            code = jobproc.run([*c, "auth", "status"], b"", ASK, None)[0]
            out["signed_in"] = {0: True, 1: False}.get(code)
        except OSError:
            pass
        break
    return out


def arguments(folder):
    """What Claude Code is started with (docs/assistant.md says why). No secrets: other programs can read them."""
    return ["--restricted", "--tools", "", "--strict-mcp-config", "--mcp-config", str(folder / "mcp.json"),
            "--settings", str(folder / "settings.json"), "--append-system-prompt-file", str(folder / "guide.md"), "--no-chrome"]


def environment():
    env = {k: v for k, v in os.environ.items() if k.upper() not in NOT_OURS}
    direct = ",".join(x for x in (env.get("NO_PROXY") or env.get("no_proxy"), "127.0.0.1", "localhost") if x)
    env = {k: v for k, v in env.items() if k.upper() != "NO_PROXY"}
    return {**env, "TERM": "xterm-256color", "COLORTERM": "truecolor", "NO_PROXY": direct,      # (the setup key: no proxy)
            "CLAUDE_CODE_DISABLE_CLAUDE_MDS": "1"}        # (its folder is inside ours, whose CLAUDE.md is for developers)


def _save(path, text):
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


# ------------------------------------------------------------------ a page ----
class Page:
    """What waits for one page. put() is called from any thread; next() by its socket, once a TICK. Output that comes in
    between becomes one message."""

    def __init__(self, loop, fresh):
        self.lock, self.items, self.size = threading.Lock(), collections.deque(), 0
        self.loop, self.fresh = loop, fresh               # (fresh(page): puts a new "ready" in it)
        self.event, self.lost = asyncio.Event(), False

    def put(self, kind, value=None):
        with self.lock:
            if kind == "ready":                           # (what the program did before it is in its replay)
                self.items = collections.deque(i for i in self.items if i[0] == "error")
                self.size, self.lost = 0, False
            if kind == "data":
                if self.lost:
                    return
                self.size += len(value)
                if self.size > BEHIND:
                    self.lost = True
                    self.items = collections.deque(i for i in self.items if i[0] == "error")
                    self.size = 0
                    self.items.append(("lost", None))
                elif self.items and self.items[-1][0] == "data":
                    self.items[-1][1].append(value)
                else:
                    self.items.append(("data", collections.deque([value])))
            else:
                self.items.append((kind, value))
        try:
            self.loop.call_soon_threadsafe(self.event.set)
        except RuntimeError:                              # (its loop has closed)
            pass

    def next(self):
        """-> (kind, value) or None"""
        with self.lock:
            if not self.items:
                self.event.clear()
                return None
            kind, value = self.items[0]
            if kind != "data":
                self.items.popleft()
                return kind, value
            out, room = [], PIECE
            while value and room > 0:
                s = value.popleft()
                if len(s) > room:
                    value.appendleft(s[room:])
                    s = s[:room]
                out.append(s)
                room -= len(s)
            if not value:
                self.items.popleft()
            text = "".join(out)
            self.size -= len(text)
            return "data", text


# ------------------------------------------------------------------ the terminal ----
class Terminal:
    def __init__(self, deps):
        self.deps, self.token = deps, secrets.token_urlsafe(32)
        self._enabled = None                              # (read when first asked for: at import the data can be elsewhere)
        self.program = None                               # termproc.Program: the one that runs, or ran last
        self.found = None                                 # look()'s answer, remembered
        self.size, self.pages, self.sockets = (80, 24), [], 0
        self._lock = threading.Lock()                     # program, pages and their order: held for moments only
        self._starting, self._looking, self._setting = threading.Lock(), threading.Lock(), threading.Lock()
        self._asked = False                               # (is it being looked for in the background?)
        self._turn = 0                                    # moves with every stop: a start that was on its way gives up

    # ---------------------------------------------- the setting ----
    def _file(self):
        return Path(self.deps.folder()) / "terminal.json"

    @property
    def enabled(self):
        if self._enabled is None:
            try:
                self._enabled = json.loads(self._file().read_text(encoding="utf-8")).get("enabled") is True
            except (OSError, ValueError, AttributeError):
                self._enabled = False
        return self._enabled

    def enable(self, on):
        """Worker thread. OSError when it can't be saved: then it stays off, or goes off until the server starts again."""
        with self._setting:
            if on == self.enabled:
                return
            if on:
                self._file().parent.mkdir(parents=True, exist_ok=True)
                _save(self._file(), json.dumps({"enabled": True}))
            self._enabled = on
            self.deps.log(f"assistant: the terminal was switched {'on' if on else 'off'}")
            try:
                if not on:
                    self._tell("error", dict(OFF))
                    self.stop()
                    _save(self._file(), json.dumps({"enabled": False}))
            finally:
                self.deps.changed()

    # ---------------------------------------------- Claude Code ----
    def check(self, again=False):
        """Worker thread: finds Claude Code, once at a time; those who ask meanwhile get the same answer."""
        before = self.found
        with self._looking:
            if self.found is None or again and self.found is before:
                self.found = look()
            return self.found

    def _look_soon(self):
        """The first look, without anybody waiting for it: changed() tells when it is done."""
        with self._lock:
            if self._asked or self.found is not None:
                return
            self._asked = True

        def run():
            self.check()
            self.deps.changed()
        threading.Thread(target=run, daemon=True, name="terminal-look").start()

    def _command(self):
        known, f = self.found, self.check()
        if known is not None and not f["command"] or f["command"] and _stamp(f["command"][0]) != f["stamp"]:          # (installed, moved or updated since)
            f = self.check(again=True)
        if not f["command"]:
            raise termproc.StartError("missing", "Claude Code wasn't found on this PC.")
        if _tuple(f["version"]) < _tuple(OLDEST):
            raise termproc.StartError("failed", f"Claude Code {f['version']} is too old: at least {OLDEST} is needed. "
                                                "Run `claude update`.")
        return f["command"]

    # ---------------------------------------------- start and stop ----
    def running(self):
        p = self.program
        return p is not None and p.running

    def status(self):
        return "off" if not self.enabled else "running" if self.running() else "stopped"

    def _files(self):
        folder = Path(self.deps.folder()).resolve()
        (folder / "work").mkdir(parents=True, exist_ok=True)       # (its working folder: empty)
        server = {"type": "http", "url": f"http://127.0.0.1:{int(self.deps.port())}/mcp",
                  "headers": {"X-Lightshaders-Key": self.deps.key(), "X-Lightshaders-Client": "terminal"}}
        _save(folder / "mcp.json", json.dumps({"mcpServers": {"lightshaders": server}}, indent=1))
        _save(folder / "settings.json", json.dumps(SETTINGS, indent=1))
        _save(folder / "guide.md", self.deps.guide())
        return folder

    def start(self, size=None):
        """Worker thread. Nothing when it runs already. -> None, or the failure, which every open page is told too."""
        turn = self._turn
        with self._starting:
            if self.running() or not self.enabled or turn != self._turn:
                return
            if size:
                self.size = size
            try:
                if importlib.util.find_spec("winpty") is None:
                    raise termproc.StartError("missing", "The terminal's component (pywinpty) isn't installed.")
                command, folder = self._command(), self._files()
                p = termproc.Program([*command, *arguments(folder)], folder / "work", environment(), *self.size)
                p.on_end = lambda: self._ended(p)
                with self._lock:
                    if turn != self._turn or not self.enabled:
                        return                            # (stopped while it was looked for)
                    old, self.program = self.program, p   # (from here on stop() reaches it)
                p.start()
            except termproc.StartError as e:
                return None if e.code == "stopped" else self._failed(e.code, str(e))
            except OSError as e:                          # (the files)
                return self._failed("failed", f"Its files can't be written: {e.strerror}")
            with self._lock:
                for page in self.pages:
                    old.detach(page.put) if old else None
                    p.detach(page.put)                    # (one that opened while the program started has it already)
                    p.attach(page.put)
            self.deps.log("assistant: the terminal was started")
        self.deps.changed()

    def _failed(self, code, msg):
        self.deps.log(f"assistant: the terminal didn't start: {msg}")
        error = {"code": code, "msg": msg}
        self._tell("error", error)
        return error

    def _ended(self, p):
        self.deps.log(f"assistant: the terminal's program has ended ({p.code})")
        if self.program is p:
            self.deps.changed()

    def stop(self):
        """Worker thread: also ends a start that is on its way."""
        with self._lock:
            self._turn += 1
            p = self.program
        if p is not None:
            p.stop()

    def restart(self):
        """Worker thread."""
        self.stop()
        self.start()

    def key_changed(self):
        """The program that runs has the old setup key, which stopped working: it starts again with the new one. Doesn't wait."""
        if self.running():
            threading.Thread(target=self.restart, daemon=True, name="terminal-restart").start()

    # ---------------------------------------------- pages ----
    def _tell(self, kind, value):
        with self._lock:
            for page in self.pages:
                page.put(kind, value)

    def _fresh(self, page):
        """A new "ready", with everything the program has kept, in place of what waits."""
        with self._lock:
            if page not in self.pages:
                return
            p = self.program
            if p is not None:
                p.detach(page.put)
                p.attach(page.put)
            else:
                page.put("ready", {"running": False, "replay": ""})

    def open(self, page):
        with self._lock:
            self.pages.append(page)
        self._fresh(page)

    def close(self, page):
        with self._lock:
            if page in self.pages:
                self.pages.remove(page)
            if self.program is not None:
                self.program.detach(page.put)

    def resize(self, cols, rows):
        self.size = termproc.clamp(cols, rows)
        p = self.program
        if p is not None:
            p.resize(*self.size)

    # ---------------------------------------------- what the page reads ----
    def answer(self):
        f = self.found
        if f is None and self.enabled:
            self._look_soon()
        return {"here": True, "build": sys.getwindowsversion().build if sys.platform == "win32" else None, "enabled": self.enabled, "installed": importlib.util.find_spec("winpty") is not None,
                "install": INSTALL,
                "program": None if f is None else {
                    "found": f["command"] is not None, "version": f["version"], "tested": TESTED,
                    "newer": bool(f["version"]) and _tuple(f["version"]) > _tuple(TESTED),
                    "signed_in": f["signed_in"], "checked": f["checked"]},
                "running": self.running(), "token": self.token if self.enabled else None}


# for PowerShell: into the Python that runs Lightshaders, whichever that is, with the version that was tested
INSTALL = f'& "{Path(sys.executable).with_name("python.exe")}" -m pip install --only-binary :all: pywinpty==3.1.2'
OFF = {"code": "disabled", "msg": "The terminal is switched off."}


class Malformed(ValueError):
    pass


# What a terminal answers by itself when the program asks what it is shown on. Every open page would answer; the program expects
# one. (Shift+F3 and its like look the same as a place in the first line: they are keys.)
ANSWERS = re.compile(r"(?:\x1b\[[?>=]?[\d;]*c|\x1b\[\??[\d;]*n|(?!\x1b\[1;\d+R)\x1b\[\??\d+;\d+(?:;\d+)?R|\x1b\[\??[\d;]+\$y|\x1b\[\?\d+u"
                     r"|\x1b\[[4689];\d+;\d+t|\x1b\](?:4;\d+|1\d);rgb:[^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\)+")


def parse(text, first=False):
    """A message from the page, checked. Raises Malformed."""
    if not isinstance(text, str) or len(text) > MESSAGE:
        raise Malformed("Text messages of at most 64 kB.")
    try:
        m = json.loads(text)
    except (ValueError, RecursionError):
        raise Malformed("Not JSON.")
    if not isinstance(m, dict):
        raise Malformed("Not an object.")
    kind = m.get("type")
    if kind != "open" if first else kind not in ("input", "resize"):
        raise Malformed("Unknown type.")
    if kind == "input":
        if not isinstance(m.get("data"), str) or len(m["data"].encode("utf-8", "surrogatepass")) > TYPED:
            raise Malformed("data: text of at most 32 kB.")
    elif not all(type(m.get(k)) is int and 0 < m[k] < 10000 for k in ("cols", "rows")):
        raise Malformed("cols and rows: whole numbers.")
    if first and not (isinstance(m.get("token"), str) and type(m.get("start", False)) is bool):
        raise Malformed("token: text, start: true or false.")
    return m


async def _receive(sock):
    ev = await sock.receive()
    if ev["type"] == "websocket.disconnect":
        raise WebSocketDisconnect(ev.get("code") or 1005)
    return ev.get("text")


def routes(app, deps):
    """Adds the terminal's addresses to the app. -> the Terminal"""
    term = Terminal(deps)

    @app.get("/api/assistant/terminal")
    def get_terminal(request: Request):
        """The assistant's terminal (docs/assistant.md): {"here": false} from anywhere but this PC."""
        return term.answer() if is_here(request) else {"here": False}

    @app.post("/api/assistant/terminal")
    async def post_terminal(request: Request):
        """{"enabled": bool} or {"action": "check" | "stop" | "restart"} -> as GET. Only on this PC."""
        if not is_here(request):
            raise HTTPException(403, "Only on the PC Lightshaders runs on, from its own page (http://127.0.0.1).")
        raw = b""
        async for part in request.stream():
            raw += part
            if len(raw) > BODY:
                raise HTTPException(413, "Too much.")
        try:
            body = json.loads(raw)
        except (ValueError, RecursionError):
            body = None
        body = body if isinstance(body, dict) else {}
        on, act = body.get("enabled"), body.get("action")
        if type(on) is bool and act is None:
            try:
                await run_in_threadpool(term.enable, on)
            except OSError as e:
                raise HTTPException(500, f"The setting can't be saved: {e.strerror}")
        elif on is None and act in ("check", "stop", "restart"):
            if act == "restart" and not term.enabled:
                raise HTTPException(409, "The terminal is switched off.")
            await (run_in_threadpool(term.check, True) if act == "check" else run_in_threadpool(getattr(term, act)))
        else:
            raise HTTPException(400, 'Send {"enabled": true or false} or {"action": "check", "stop" or "restart"}.')
        return term.answer()

    @app.websocket("/ws/assistant")
    async def ws_terminal(sock: WebSocket):
        """The terminal's text, both ways (docs/assistant.md)."""
        if not is_here(sock) or term.sockets >= SOCKETS:
            await sock.close(code=1008)                   # (before accepting: the handshake gets a 403)
            return
        term.sockets += 1
        page = tasks = None
        try:
            await sock.accept()
            try:
                m = parse(await asyncio.wait_for(_receive(sock), FIRST), first=True)
            except (asyncio.TimeoutError, Malformed):
                await sock.close(code=1008, reason="Not opened.")
                return
            if not secrets.compare_digest(m["token"].encode("utf-8", "surrogatepass"), term.token.encode()):
                await sock.close(code=1008, reason="Wrong token: reload the page.")
                return
            if not term.enabled:
                await sock.send_json({"type": "error", **OFF})
                await sock.close(code=1008)
                return
            page = Page(asyncio.get_running_loop(), term._fresh)
            size = termproc.clamp(m["cols"], m["rows"])
            tasks = [asyncio.ensure_future(t) for t in (_send(sock, page), _take(sock, term, m.get("start", False), size, page))]
            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for t in done:
                t.result()
        except Malformed as e:
            await _close(sock, 1008, str(e))
        except (WebSocketDisconnect, RuntimeError, ConnectionError):
            pass
        finally:
            term.sockets -= 1
            if page is not None:
                term.close(page)
            for t in tasks or ():
                t.cancel()
                t.add_done_callback(lambda t: t.cancelled() or t.exception())      # (seen, or asyncio logs it)
            if tasks:
                await asyncio.wait(tasks)
                term.close(page)                          # (it may have been about to open it)

    async def _close(sock, code, reason):
        try:
            await sock.close(code=code, reason=reason[:100])
        except (RuntimeError, ConnectionError, WebSocketDisconnect):
            pass

    async def _send(sock, page):
        """To the page, a message each TICK at most."""
        while True:
            await page.event.wait()
            got = page.next()
            if got is None:
                continue
            kind, value = got
            if kind == "lost":
                await run_in_threadpool(term._fresh, page)
                continue
            await sock.send_json({"type": kind, **({"data": value} if kind == "data" else
                                                  {"code": value} if kind == "exit" else value)})
            if kind == "error" and value["code"] == "disabled":
                await _close(sock, 1008, "Switched off.")
                return
            await asyncio.sleep(TICK)

    async def _take(sock, term, start, size, page):
        """From the page."""
        error = None
        if start and not term.running():                  # (first, so that the page's first "ready" says it runs)
            error = await run_in_threadpool(term.start, size)
        await run_in_threadpool(term.open, page)
        if not term.enabled:                              # (switched off just now)
            page.put("error", dict(OFF))
        elif error:
            page.put("error", error)
        await run_in_threadpool(term.resize, *size)
        while True:
            m = parse(await _receive(sock))
            if not term.enabled:
                continue
            if m["type"] == "resize":
                await run_in_threadpool(term.resize, m["cols"], m["rows"])
                continue
            if term.pages[:1] != [page] and ANSWERS.fullmatch(m["data"]):
                continue
            end = time.monotonic() + 10                   # (a program that doesn't read: the page waits, then it is dropped)
            while (p := term.program) is not None and not p.write(m["data"]) and time.monotonic() < end:
                await asyncio.sleep(0.05)

    return term
