"""Keep the site reachable, and the server at full speed, on Windows.

asyncio's event loop there (Proactor) closes the listening socket for good when one accept fails, and an accept fails when
a client drops its connection at that moment (WinError 64, python/cpython#93821). The lights go on, but nobody reaches the
site until a restart. It happened on 2026-12-08: a client that tries all addresses of <the PC>.local at once (Claude Code
does) drops the ones it doesn't need. This loop waits a moment and accepts the next connection.

    uvicorn.run(app, loop=netloop.LOOP, ...)
"""

import asyncio
import ctypes
import sys

LOOP = "netloop:new_loop" if sys.platform == "win32" else "auto"
PAUSE = 0.01                                          # s after a failed accept, so that a lasting error can't spin


def new_loop():
    return Loop()


def full_speed():
    """Windows 11 runs a hidden background process in its power saving mode (EcoQoS, slow cores). Measured on 2026-12-08: the
    server used three times the CPU time, and a Claude's preview took 17 s for what otherwise takes 6. Opt out, also from
    coarse timers. Returns whether that worked; never raises."""
    class Throttling(ctypes.Structure):               # PROCESS_POWER_THROTTLING_STATE
        _fields_ = [("version", ctypes.c_ulong), ("control", ctypes.c_ulong), ("state", ctypes.c_ulong)]
    try:
        k = ctypes.WinDLL("kernel32")
        k.GetCurrentProcess.restype = ctypes.c_void_p
        t = Throttling(1, 0x1 | 0x4, 0)               # execution speed and timer resolution: decided here, both off
        return bool(k.SetProcessInformation(ctypes.c_void_p(k.GetCurrentProcess()), 4, ctypes.byref(t), ctypes.sizeof(t)))
    except (AttributeError, OSError):                 # not Windows, or an older one
        return False


if sys.platform == "win32":
    class Loop(asyncio.ProactorEventLoop):
        def _start_serving(self, protocol_factory, sock, sslcontext=None, server=None, *args, **kwargs):
            """As in asyncio.proactor_events, except after an OSError. Plain sockets only: the site has no TLS of its own."""
            if sslcontext is not None:
                return super()._start_serving(protocol_factory, sock, sslcontext, server, *args, **kwargs)

            def accept(f=None):
                if f is not None and f.cancelled():   # the server is closing
                    sock.close()
                    return
                if self.is_closed() or sock.fileno() == -1:
                    return
                try:
                    if f is not None:
                        conn, addr = f.result()
                        self._make_socket_transport(conn, protocol_factory(), extra={"peername": addr}, server=server)
                    f = self._proactor.accept(sock)
                except OSError:
                    self.call_later(PAUSE, accept)
                else:
                    self._accept_futures[sock.fileno()] = f
                    f.add_done_callback(accept)

            self.call_soon(accept)

        def call_exception_handler(self, context):
            """The same failed accept also ends a task inside asyncio: no traceback in the log for each of them."""
            coro = getattr(context.get("future"), "get_coro", lambda: None)()
            if isinstance(context.get("exception"), OSError) and getattr(coro, "__name__", "") == "accept_coro":
                return
            super().call_exception_handler(context)
