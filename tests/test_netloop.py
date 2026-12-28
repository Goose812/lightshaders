"""The site stays reachable when clients drop their connections (netloop.py). Run: python -s tests\test_netloop.py"""

import socket
import struct
import sys
import threading
import time
import traceback
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import uvicorn  # noqa: E402

import netloop  # noqa: E402


async def app(scope, receive, send):
    if scope["type"] == "http":
        if scope["path"] == "/busy":
            time.sleep(0.3)                           # (on the loop: connections wait for their accept, and are dropped)
        await send({"type": "http.response.start", "status": 200, "headers": [(b"content-length", b"2")]})
        await send({"type": "http.response.body", "body": b"ok"})


class Site:
    def __init__(self, loop):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]
        self.server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=self.port, log_level="critical", loop=loop,
                                                    lifespan="off"))
        self.thread = threading.Thread(target=self.server.run, daemon=True)

    def __enter__(self):
        self.thread.start()
        while not self.server.started:
            time.sleep(0.01)
        return self

    def __exit__(self, *a):
        self.server.should_exit = True
        self.thread.join(10)

    def drop(self, n):
        """Connect and reset at once, n times, with a pause now and then (so the PC's ports don't run out)."""
        for i in range(n):
            s = socket.socket()
            s.settimeout(1)
            try:
                s.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("hh", 1, 0))
                s.connect(("127.0.0.1", self.port))
            except OSError:
                pass
            s.close()
            if i % 10 == 9:
                time.sleep(0.005)

    def drop_while_busy(self):
        th = threading.Thread(target=lambda: urllib.request.urlopen(f"http://127.0.0.1:{self.port}/busy", timeout=5).read())
        th.start()
        time.sleep(0.1)
        self.drop(20)
        th.join(10)

    def answers(self):
        try:
            return urllib.request.urlopen(f"http://127.0.0.1:{self.port}/", timeout=5).read() == b"ok"
        except OSError:
            return False


def test_dropped_connections_dont_close_the_site():
    with Site(netloop.LOOP) as s:
        for _ in range(5):
            s.drop_while_busy()                       # asyncio's own loop doesn't survive the first of these
            assert s.answers()
        s.drop(200)
        assert s.answers()
        t = time.time()
    assert not s.thread.is_alive() and time.time() - t < 5, "it didn't stop"


def test_full_speed():
    assert netloop.full_speed() is (sys.platform == "win32")
    assert "netloop.full_speed()" in (Path(__file__).resolve().parent.parent / "server.py").read_text(encoding="utf-8")


def test_the_server_and_the_sandbox_use_it():
    root = Path(__file__).resolve().parent.parent
    for f in ("server.py", "tools/sandbox.py"):
        assert "loop=netloop.LOOP" in (root / f).read_text(encoding="utf-8"), f


def main():
    tests = [(n, f) for n, f in globals().items() if n.startswith("test_") and callable(f)]
    ok = 0
    for name, fn in tests:
        try:
            fn()
            ok += 1
            print(f"ok    {name}")
        except Exception:
            traceback.print_exc()
            print(f"FAIL  {name}")
    print(f"\n{ok}/{len(tests)} passed")
    return ok == len(tests)


if __name__ == "__main__":
    sys.exit(0 if main() else 1)
