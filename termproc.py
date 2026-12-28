"""Program(args, folder, env, cols, rows): a program in a Windows pseudo-terminal (pywinpty), for the assistant's terminal.

pywinpty isn't used in the server but in a small process of its own between the two (this file, run as a script). Its
threads go on using Windows handles after they were closed, which in the server could be any other one, a socket of the lights
too (seen with pywinpty 3.1.2 on 2026-12-23: a thread that could never be joined). It also reads ahead without a limit and
takes a whole core while a program floods.

That process is in a job object like jobproc.py's before it is told what to start. So everything started from it ends when the
program is stopped, when it ends by itself, and when the server ends, also when that is killed. Reading and writing have a
thread each, so a program that hangs or floods holds up nothing else. Those who watch it get
listener("ready", {"running", "replay"}), then ("data", text) and ("exit", code or None when it was stopped), in order and
without gaps. Listeners are called on the reading thread with the program's lock held: they only put things in a queue."""

import collections
import json
import os
import re
import subprocess
import sys
import threading
import time

import jobproc

LINES = 2000                      # kept for a page that opens later ...
SIZES = 500                       # changes of its size, among them
KEEP = 512 * 1024                 # ... and at most this many characters
BATCH = 64 * 1024                 # characters passed on at a time ...
PAUSE = 1 / 60                    # ... and s to wait once all is read. Not before: pywinpty reads ahead without a limit
TYPED = 1024 * 1024               # characters waiting for a program that doesn't read
CHUNK = 4096                      # characters written at a time
BEGIN = 30                        # s for a program to start
COLS, ROWS = (2, 500), (2, 300)

MODES = re.compile(r"\x1b\[\?([\d;]+)([hl])")
# What a program asks of its terminal (what are you, where is the cursor, which colours): replayed, the page would answer
# again, and the answer would be typed into the program.
ASKS = re.compile(r"\x1b\[[>=]?\d*c|\x1b\[\??[56]n|\x1b\[>\d*q|\x1b\[\?u|\x1b\[\??\d+\$p|\x1b\[(?:1[4-9]|2[01])t"
                  r"|\x1b\](?:4;\d+|1[0-9]);\?(?:\x07|\x1b\\)|\x1bP[+$]q[^\x1b]*\x1b\\")


class StartError(Exception):
    """code: "missing" (pywinpty isn't installed), "failed" or "stopped" (stop() was called meanwhile)."""

    def __init__(self, code, msg):
        super().__init__(msg)
        self.code = code


def clamp(cols, rows):
    return min(max(cols, COLS[0]), COLS[1]), min(max(rows, ROWS[0]), ROWS[1])


class Text:
    """Puts surrogate pairs that were split between two pieces together again; a half without its other half becomes "?"."""

    def __init__(self):
        self.half = ""

    def feed(self, s):
        s, self.half = self.half + s, ""
        if s and "\ud800" <= s[-1] <= "\udbff":
            s, self.half = s[:-1], s[-1]
        try:
            s.encode("utf-8")
            return s
        except UnicodeEncodeError:
            s = s.encode("utf-16-le", "surrogatepass").decode("utf-16-le", "surrogatepass")     # (pairs become one again)
            return s.encode("utf-8", "replace").decode("utf-8")


class Replay:
    """The last LINES lines, KEEP characters at most. What goes out of it leaves its modes behind (bracketed paste, a hidden
    cursor, the other screen): without them a page that opens later would treat what follows in another way."""

    def __init__(self, lines=LINES, keep=KEEP):
        self.max, self.keep = lines, keep
        self.parts, self.size, self.lines = collections.deque(), 0, 0       # (pieces: a line's end only at a piece's end)
        self.total, self.sizes = 0, []                    # (characters ever added; [how many before it, cols, rows])
        self.modes, self.tail = {}, ""                    # (tail: an escape sequence cut off at the end of the last one out)

    def resize(self, cols, rows):
        """From here on the program draws for this size. Its cursor's places mean something only on a terminal that had the
        same sizes at the same points."""
        self.sizes = [s for s in self.sizes if s[0] != self.total] + [[self.total, cols, rows]]
        gone = self.total - self.size                     # (of those before what is kept only the last one counts)
        while len(self.sizes) > 1 and (self.sizes[1][0] <= gone or len(self.sizes) > SIZES):
            self.sizes.pop(0)

    def add(self, text):
        self.total += len(text)
        for piece in text.split("\n"):
            self._piece(piece + "\n")
        last = self.parts.pop()[:-1]                      # (what follows the last line's end has none of its own)
        self.size -= 1
        self.lines -= 1
        if last:
            self.parts.append(last)
        cut = False                                       # (is a line cut in the middle?)
        while self.parts and (self.lines > self.max or self.size > self.keep):
            cut = not self._out()
        if cut and self.tail and self.parts:              # (cut inside an escape sequence: begin after it)
            first = self.parts.popleft()
            rest = re.sub(r"\A[^a-zA-Z]*[a-zA-Z]", "", first)
            self.parts.appendleft(rest)
            self.size -= len(first) - len(rest)
            self.lines -= first.endswith("\n") and not rest.endswith("\n")

    def _piece(self, piece):
        if self.parts and len(self.parts[-1]) < 1024 and not self.parts[-1].endswith("\n"):
            self.parts[-1] += piece                       # (few pieces, and no long line copied for each word)
        else:
            self.parts.append(piece)
        self.size += len(piece)
        self.lines += 1

    def _out(self):
        """The oldest piece goes. -> whether a line ended there."""
        piece = self.parts.popleft()
        self.size -= len(piece)
        self.lines -= piece.endswith("\n")
        text = self.tail + piece
        for m in MODES.finditer(text):
            for n in m[1].split(";"):
                self.modes.pop(n, None)
                self.modes[n] = m[2]
        self.tail = m[0] if (m := re.search(r"\x1b[^a-zA-Z\x1b]{0,40}\Z", text)) else ""
        return piece.endswith("\n")

    def text(self, asks=False):
        return self.shown(asks)[0]

    def shown(self, asks=False):
        """-> the text, and its sizes: [[from which character on, cols, rows]]"""
        text, gone = "".join(self.parts), self.total - self.size
        cuts = [(max(0, at - gone), size) for at, *size in self.sizes]
        cuts = [c for i, c in enumerate(cuts) if i + 1 == len(cuts) or cuts[i + 1][0] > c[0]]
        out, n, sizes = ["".join(f"\x1b[?{k}{v}" for k, v in self.modes.items())], 0, []
        ends = [at for at, _size in cuts] + [len(text)]
        out.append(text[:ends[0]])
        for i, (at, size) in enumerate(cuts):
            n = sum(map(len, out)) if sizes or at else 0
            sizes.append([n, *size])
            out.append(text[at:ends[i + 1]] if asks else ASKS.sub("", text[at:ends[i + 1]]))
        if not cuts and not asks:
            out[1] = ASKS.sub("", out[1])
        return "".join(out), sizes


class Program:
    def __init__(self, args, folder, env=None, cols=80, rows=24):
        self.args, self.folder = [str(a) for a in args], str(folder)
        self.env = dict(os.environ if env is None else env)
        self.size = clamp(cols, rows)
        self.running, self.code, self.pid = False, None, None
        self.on_end = None                                # called once, without a lock, when a program that ran has ended
        self._lock = threading.Lock()                     # the replay, the listeners, `running` and the job
        self._replay, self._listeners, self._heard = Replay(), [], False
        self._queue, self._waiting, self._in = collections.deque(), 0, Text()
        self._write = threading.Condition()
        self._job = self._reader = None
        self._stopped = False

    # -------------------------------------------------- start and stop ----
    def start(self):
        """Raises StartError. Takes some 0.2 s, more when a virus scanner looks at the program first."""
        python, env = sys.executable, dict(os.environ)
        base = getattr(sys, "_base_executable", None)
        if base and base != python:                       # (a venv's python.exe only starts the real one: jobproc.run)
            python, env["__PYVENV_LAUNCHER__"] = base, python
        with self._lock:
            if self._stopped:
                raise StartError("stopped", "Stopped.")
            self._job = jobproc._job(calm=True)           # (below normal priority: the lights go first)
            if self._job is None:
                raise StartError("failed", "Windows didn't make a job object for the program.")
            try:
                p = subprocess.Popen([python, "-s", os.path.abspath(__file__)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW, env=env)
            except OSError as e:
                self._close()
                raise StartError("failed", f"The terminal's process didn't start: {e}")
            if not self._job[0].AssignProcessToJobObject(self._job[1], int(p._handle)):
                p.kill()                                  # (never a program that could outlive the server)
                self._close()
                raise StartError("failed", "Windows refused to tie the program to Lightshaders.")
        late = threading.Timer(BEGIN, self._end_job)
        late.daemon = True
        late.start()
        first = {}
        try:
            told = self.size
            self._tell(p, {"args": self.args, "folder": self.folder, "env": self.env, "size": told})
            first = json.loads(p.stdout.readline() or b"{}")
        except (OSError, ValueError):                     # (it was stopped)
            pass
        late.cancel()
        with self._lock:
            stopped = self._stopped
            if first.get("pid") and not stopped:
                self._replay.resize(*told)
                self.pid, self.running = first["pid"], True
                self._reader = threading.Thread(target=self._read, args=(p,), daemon=True, name="terminal-read")
                self._reader.start()
        if not self._reader:
            self._end_job()
            self._bury(p)
            raise StartError("stopped", "Stopped.") if stopped else StartError(
                first.get("code", "failed"), first.get("error", "The program didn't start in time."))
        threading.Thread(target=self._writing, args=(p,), daemon=True, name="terminal-write").start()

    def _close(self):
        """With the lock."""
        if self._job is not None:
            self._job[0].CloseHandle(self._job[1])        # (everything in it ends)
            self._job = None

    def _end_job(self):
        with self._lock:
            self._close()

    @staticmethod
    def _bury(p):
        try:
            p.wait(5)
        except subprocess.TimeoutExpired:
            pass
        for f in (p.stdin, p.stdout):
            try:
                f.close()
            except OSError:                               # (what was still to be written)
                pass

    @staticmethod
    def _tell(p, message):
        p.stdin.write(json.dumps(message).encode() + b"\n")
        p.stdin.flush()

    def stop(self, wait=5.0):
        """Ends it and everything it started; from any thread, also while start() runs. -> whether it has ended."""
        with self._lock:
            self._stopped = True
            self._close()
            t = self._reader
        if t is not None and t is not threading.current_thread():
            t.join(wait)
        return not self.running

    # -------------------------------------------------- what it prints ----
    def _read(self, p):
        code = None
        try:
            for line in p.stdout:
                m = json.loads(line)
                if "exit" in m:
                    code = m["exit"]
                    break
                with self._lock:
                    self._replay.add(m["data"])
                    for f in self._listeners:
                        f("data", m["data"])
        except (OSError, ValueError):                     # (ended in the middle of a line)
            pass
        self._end_job()                                   # (what it left behind)
        with self._lock:
            self.running, self.code = False, None if self._stopped else code
            for f in self._listeners:
                f("exit", self.code)
        with self._write:
            self._write.notify_all()
        self._bury(p)
        if self.on_end:
            self.on_end()

    def attach(self, listener):
        """The listener gets "ready" with what is kept, then everything after it."""
        with self._lock:
            # (what it asked before anybody listened hasn't been answered: the first one gets that too)
            asks = self.running and not self._heard
            text, sizes = self._replay.shown(asks)
            listener("ready", {"running": self.running, "replay": text, "sizes": sizes, **({"asks": True} if asks else {})})
            self._heard = True
            if not self.running and self.pid is not None:
                listener("exit", self.code)
            self._listeners.append(listener)

    def detach(self, listener):
        with self._lock:
            if listener in self._listeners:
                self._listeners.remove(listener)

    # -------------------------------------------------- what is typed ----
    def write(self, text):
        """-> False when so much is waiting already that the program must read first: try again later."""
        with self._write:
            if not self.running:
                return True                               # (nobody to read it)
            if self._waiting and self._waiting + len(text) > TYPED:
                return False
            text = self._in.feed(text)
            if text:
                self._queue.append(text)
                self._waiting += len(text)
                self._write.notify()
            return True

    def resize(self, cols, rows):
        with self._write:
            size = clamp(cols, rows)
            if size != self.size:
                self.size = size
                if self.running:
                    self._queue.append(size)
                    self._write.notify()

    def _writing(self, p):
        while True:
            with self._write:
                while self.running and not self._queue:
                    self._write.wait()
                if not self.running:
                    return
                item = self._queue.popleft()
            try:
                if isinstance(item, tuple):
                    self._tell(p, {"size": item})
                    with self._lock:
                        self._replay.resize(*item)
                    continue
                for i in range(0, len(item), CHUNK):
                    self._tell(p, {"data": item[i:i + CHUNK]})     # (waits while the pipe is full)
            except (OSError, ValueError):                 # (it ended: the reader tells)
                return
            with self._write:
                self._waiting -= len(item)


# ------------------------------------------------------------------ the process between the two ----
def _between():
    """Reads lines of JSON: {"args", "folder", "env", "size"}, then {"data"} and {"size"}. Writes {"pid"} or {"code", "error"},
    then {"data"} and at last {"exit"}."""
    lines, out = sys.stdin.buffer, sys.stdout.buffer

    def tell(message):
        try:
            out.write(json.dumps(message).encode() + b"\n")
            out.flush()
        except OSError:                                   # (the server is gone)
            os._exit(1)

    go = json.loads(lines.readline() or b"null")
    if not go:
        return
    try:
        from winpty import PTY
    except ImportError as e:
        return tell({"code": "missing", "error": f"The terminal's component (pywinpty) isn't installed: {e}"})
    try:
        pty, args = PTY(*go["size"]), subprocess.list2cmdline(go["args"][1:])
        env = "\0".join(f"{k}={v}" for k, v in sorted(go["env"].items(), key=lambda kv: kv[0].upper())) + "\0"
        pty.spawn(go["args"][0], cmdline=" " + args if args else None, cwd=go["folder"], env=env)
    except Exception as e:                                # (WinptyError: no such file, not a program, no such folder)
        return tell({"code": "failed", "error": f"The program didn't start: {e}"})
    tell({"pid": pty.pid})

    def read():
        text, code, quiet = Text(), None, 0
        try:
            while quiet < 3:                              # (its last lines can come a moment after its end)
                over = not pty.isalive()
                more = pty.read(not over)                 # (waits for something; "" when the program has ended)
                parts, size = [more], len(more)
                while more and size < BATCH:
                    more = pty.read(False)
                    parts.append(more)
                    size += len(more)
                got = text.feed("".join(parts))
                if got:
                    tell({"data": got})
                quiet = quiet + 1 if over and not got else 0
                if not more:
                    time.sleep(PAUSE)
            code = pty.get_exitstatus()
        except Exception:                                 # (WinptyError: the pseudo-terminal is gone)
            pass
        tell({"exit": code})
        os._exit(0)                                       # (without letting go of the pseudo-terminal: see above)

    threading.Thread(target=read, daemon=True).start()
    try:
        for line in lines:
            m = json.loads(line)
            if "size" in m:
                pty.set_size(*m["size"])
            else:
                pty.write(m["data"])                      # (waits while the program doesn't read)
    except Exception:                                     # (it ended: read() tells)
        time.sleep(BEGIN)
    os._exit(0)                                           # (the server closed the pipe)


if __name__ == "__main__":
    _between()
