"""USB DMX: one DMX universe out of a USB interface (docs/outputs.md "USB DMX").

Two kinds of interface, both through ctypes, no package:
- "opendmx": an FTDI FT232R cable or box without a processor of its own (Enttec Open DMX USB, the SH-RS09B and other
  clones). FTDI's D2XX driver (ftd2xx.dll, D2XX Programmer's Guide): opened by its serial number, set to 250 000 baud,
  8 data bits, 2 stop bits, no parity, no flow control. The computer makes the DMX signal itself, every frame: a break
  (FT_SetBreakOn, at least 92 us, FT_SetBreakOff), the mark after break (at least 12 us), then the start code and the
  512 slots (FT_Write). Windows' sleep is too coarse for the break, so the two waits are short busy-waits.
- "enttec": an Enttec DMX USB Pro or a compatible widget on a COM port (CreateFileW, WriteFile). The widget makes the
  signal; it gets one "Output Only Send DMX Packet Request" per frame (Enttec's DMX USB Pro API, label 6):
  0x7E, 6, the length LSB and MSB (start code included), the start code, the 512 slots, 0xE7.

Each interface in use has a thread of its own that sends the newest frame about 40 times a second and repeats the last
one when nothing new comes, so a fixture never times out. A device that is missing, in use by another program or lost
while sending is tried again every RETRY seconds. Nothing is opened before a project on the lights has a device on it,
and nothing at all happens at import: the DLL is loaded when it is first needed (discovery or a device to open).

A fake backend (FakeFtd2xx, FakeKernel32: the same calls as the DLLs, logged) is what the tests and the sandbox use
(outputs.Recorder always; anything else with ROOMLIGHTS_FAKE_USBDMX=1). It never touches a real device."""

import collections
import ctypes
import os
import re
import threading
import time

KINDS = ("opendmx", "enttec")
LABELS = {"opendmx": "Open DMX (FTDI)", "enttec": "Enttec DMX USB Pro"}
RATE = 40.0                                      # frames a second
BREAK, MAB = 176e-6, 16e-6                       # s held (ANSI E1.11 transmit: break >= 92 us, 176 typical; MAB >= 12 us)
WIRE = 513 * 11 / 250000                         # s: the start code and 512 slots of 11 bits at 250 kbaud (22.6 ms)
GAP = 0.001                                      # s: margin after a frame's time on the wire before the next break
RETRY = 3.0                                      # s between tries to open a device that is missing, in use or lost
LINGER = 3                                       # frames still sent after close() (the dark goodbye), then it closes
WRITE_TIMEOUT = 500                              # ms: a write that can't finish is an error, not a hang
DRIVER_URL = "https://ftdichip.com/drivers/d2xx-drivers/"
NO_D2XX = "FTDI's D2XX driver isn't installed."
WINDOWS_ONLY = "USB DMX needs Lightshaders to run on Windows."
SERIAL_RE = re.compile(r"[A-Za-z0-9]{1,16}\Z")   # an FTDI serial number (FT232R: 8 characters, like A10KXYZ1)
COM_RE = re.compile(r"COM(25[0-6]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]?)\Z", re.I)    # COM1 to COM256
COM_LIKE = re.compile(r"COM[0-9]+\Z", re.I)      # any COM name (Open DMX refuses them all)


class UsbError(Exception):
    """Why a device can't be opened or was lost: text for the status; why: no_driver, missing, in_use, lost, error."""

    def __init__(self, text, why="error"):
        super().__init__(text)
        self.text, self.why = text, why


def clean_port(port, kind, what="The device"):
    """The port of a kind as typed -> its canonical form, or ValueError with a readable reason. Open DMX: an FTDI serial
    number (it goes through the D2XX driver, which opens devices by serial); Enttec: COM1 to COM256."""
    if not isinstance(port, str) or not port.strip():
        raise ValueError(f"{what}: choose its USB interface (an FTDI serial number or a COM port).")
    p = port.strip()
    m = COM_RE.fullmatch(p)
    if kind == "enttec":
        if not m:
            raise ValueError(f"{what}: an Enttec DMX USB Pro is on a COM port, COM1 to COM256.")
        return f"COM{int(m[1])}"
    if COM_LIKE.fullmatch(p):
        raise ValueError(f"{what}: an Open DMX interface is opened by its FTDI serial number (from the list), not by a COM "
                         "port: it is driven through FTDI's D2XX driver.")
    if not SERIAL_RE.fullmatch(p):
        raise ValueError(f"{what}: an FTDI serial number has 1 to 16 letters and digits, like A10KXYZ1.")
    return p


def enttec_packet(data, label=6):
    """An Enttec DMX USB Pro message: 0x7E, the label, the length of the data (LSB, MSB), the data, 0xE7. For label 6
    the data is the start code (0) and the slots."""
    body = b"\0" + bytes(data)
    return bytes((0x7E, label, len(body) & 0xFF, len(body) >> 8)) + body + b"\xE7"


def _hold(seconds, clock=time.perf_counter):
    """Wait this long by busy-waiting: Windows' sleep can't do microseconds."""
    end = clock() + seconds
    while clock() < end:
        pass


def _text(b):
    return b.decode("ascii", "replace").strip() if isinstance(b, bytes) else ""


# ------------------------------------------------------------------ FTDI's D2XX driver ----
FT_OK, FT_DEVICE_NOT_FOUND, FT_DEVICE_NOT_OPENED, FT_IO_ERROR = 0, 2, 3, 4
FT_STATUS = ("FT_OK", "FT_INVALID_HANDLE", "FT_DEVICE_NOT_FOUND", "FT_DEVICE_NOT_OPENED", "FT_IO_ERROR",
             "FT_INSUFFICIENT_RESOURCES", "FT_INVALID_PARAMETER", "FT_INVALID_BAUD_RATE", "FT_DEVICE_NOT_OPENED_FOR_ERASE",
             "FT_DEVICE_NOT_OPENED_FOR_WRITE", "FT_FAILED_TO_WRITE_DEVICE", "FT_EEPROM_READ_FAILED",
             "FT_EEPROM_WRITE_FAILED", "FT_EEPROM_ERASE_FAILED", "FT_EEPROM_NOT_PRESENT", "FT_EEPROM_NOT_PROGRAMMED",
             "FT_INVALID_ARGS", "FT_NOT_SUPPORTED", "FT_OTHER_ERROR")
FT_OPEN_BY_SERIAL_NUMBER = 1
FT_BITS_8, FT_STOP_BITS_2, FT_PARITY_NONE, FT_FLOW_NONE = 8, 2, 0, 0
FT_PURGE_RX, FT_PURGE_TX = 1, 2
FT_FLAGS_OPENED = 1
DWORD, HANDLE = ctypes.c_ulong, ctypes.c_void_p
_P = ctypes.POINTER


def _status(st):
    return FT_STATUS[st] if isinstance(st, int) and 0 <= st < len(FT_STATUS) else f"status {st}"


def _load_ftd2xx():
    if os.name != "nt":
        raise UsbError(WINDOWS_ONLY, "no_driver")
    try:
        dll = ctypes.WinDLL("ftd2xx.dll")        # (installed in System32 by FTDI's driver; not looked for in the cwd)
    except OSError:
        raise UsbError(NO_D2XX, "no_driver") from None
    sig = {"FT_CreateDeviceInfoList": [_P(DWORD)],
           "FT_GetDeviceInfoDetail": [DWORD, _P(DWORD), _P(DWORD), _P(DWORD), _P(DWORD), ctypes.c_void_p, ctypes.c_void_p,
                                      _P(HANDLE)],
           "FT_OpenEx": [ctypes.c_void_p, DWORD, _P(HANDLE)], "FT_Close": [HANDLE], "FT_ResetDevice": [HANDLE],
           "FT_SetBaudRate": [HANDLE, ctypes.c_ulong],
           "FT_SetDataCharacteristics": [HANDLE, ctypes.c_ubyte, ctypes.c_ubyte, ctypes.c_ubyte],
           "FT_SetFlowControl": [HANDLE, ctypes.c_ushort, ctypes.c_ubyte, ctypes.c_ubyte], "FT_ClrRts": [HANDLE],
           "FT_SetTimeouts": [HANDLE, ctypes.c_ulong, ctypes.c_ulong], "FT_Purge": [HANDLE, ctypes.c_ulong],
           "FT_SetBreakOn": [HANDLE], "FT_SetBreakOff": [HANDLE],
           "FT_Write": [HANDLE, ctypes.c_void_p, DWORD, _P(DWORD)]}
    try:
        for name, args in sig.items():
            fn = getattr(dll, name)
            fn.argtypes, fn.restype = args, ctypes.c_ulong
    except AttributeError:
        raise UsbError("FTDI's D2XX driver is too old: install the current one.", "no_driver") from None
    return dll


class D2xx:
    """ftd2xx.dll: listing devices and opening one as Open DMX. dll: a stand-in with the same calls (FakeFtd2xx)."""

    def __init__(self, dll=None):
        self._dll = dll
        self.lock = threading.RLock()            # (listing and opening; writes go to a handle of their own)

    def dll(self):
        if self._dll is None:
            self._dll = _load_ftd2xx()           # (a failure isn't kept: the driver may be installed meanwhile)
        return self._dll

    def devices(self):
        """[{"serial", "description", "in_use"}] of every FTDI device connected (FT_CreateDeviceInfoList,
        FT_GetDeviceInfoDetail). Opens nothing."""
        dll = self.dll()
        with self.lock:
            n = DWORD(0)
            st = dll.FT_CreateDeviceInfoList(ctypes.pointer(n))
            if st != FT_OK:
                raise UsbError(f"FTDI's driver can't list the devices ({_status(st)}).")
            out = []
            for i in range(min(n.value, 64)):
                flags, typ, did, loc, h = DWORD(0), DWORD(0), DWORD(0), DWORD(0), HANDLE()
                serial, desc = ctypes.create_string_buffer(64), ctypes.create_string_buffer(128)
                if dll.FT_GetDeviceInfoDetail(i, ctypes.pointer(flags), ctypes.pointer(typ), ctypes.pointer(did),
                                              ctypes.pointer(loc), serial, desc, ctypes.pointer(h)) == FT_OK:
                    out.append({"serial": _text(serial.value), "description": _text(desc.value),
                                "in_use": bool(flags.value & FT_FLAGS_OPENED)})
            return out

    def open(self, serial):
        """The device with this serial number, set up for DMX512 -> OpenDmx."""
        dll = self.dll()
        with self.lock:
            found = next((d for d in self.devices() if d["serial"] == serial), None)
            if found is None:
                raise UsbError(f"{serial} isn't connected.", "missing")
            if found["in_use"]:
                raise UsbError(f"{serial} is in use by another program.", "in_use")
            h = HANDLE()
            st = dll.FT_OpenEx(ctypes.c_char_p(serial.encode("ascii")), FT_OPEN_BY_SERIAL_NUMBER, ctypes.pointer(h))
            if st == FT_DEVICE_NOT_FOUND:
                raise UsbError(f"{serial} isn't connected.", "missing")
            if st == FT_DEVICE_NOT_OPENED:
                raise UsbError(f"{serial} can't be opened: another program may have it (FT_DEVICE_NOT_OPENED).", "in_use")
            if st != FT_OK:
                raise UsbError(f"{serial} can't be opened ({_status(st)}).")
        dev = OpenDmx(dll, h.value, serial)
        try:
            dev.setup()
        except UsbError:
            dev.close()
            raise
        return dev


class OpenDmx:
    """An open FTDI device that makes the DMX signal itself."""

    kind = "opendmx"
    gap = WIRE + GAP                             # the next break must wait until this frame has left the wire

    def __init__(self, dll, handle, serial):
        self.dll, self.h, self.serial = dll, handle, serial

    def _call(self, name, *args):
        st = getattr(self.dll, name)(self.h, *args)
        if st != FT_OK:
            raise UsbError(f"{self.serial} was lost ({name}: {_status(st)}).", "lost")

    def setup(self):
        self._call("FT_ResetDevice")
        self._call("FT_SetBaudRate", 250000)
        self._call("FT_SetDataCharacteristics", FT_BITS_8, FT_STOP_BITS_2, FT_PARITY_NONE)
        self._call("FT_SetFlowControl", FT_FLOW_NONE, 0, 0)
        self._call("FT_ClrRts")                  # (RTS low, as Enttec's Open DMX reference code does)
        self._call("FT_SetTimeouts", WRITE_TIMEOUT, WRITE_TIMEOUT)
        self._call("FT_Purge", FT_PURGE_RX | FT_PURGE_TX)

    def send(self, data, hold=_hold):
        """One DMX512 frame: break, mark after break, start code 0 and the 512 slots."""
        self._call("FT_SetBreakOn")
        hold(BREAK)
        self._call("FT_SetBreakOff")
        hold(MAB)
        buf = b"\0" + bytes(data)
        written = DWORD(0)
        self._call("FT_Write", ctypes.create_string_buffer(buf, len(buf)), len(buf), ctypes.pointer(written))
        if written.value != len(buf):
            raise UsbError(f"{self.serial} was lost (a write didn't finish).", "lost")

    def close(self):
        try:
            self.dll.FT_Close(self.h)
        except Exception:                        # (closing a lost device may fail; it is closed all the same)
            pass


# ------------------------------------------------------------------ COM ports (Enttec DMX USB Pro) ----
GENERIC_WRITE, OPEN_EXISTING = 0x40000000, 3
INVALID_HANDLE = ctypes.c_void_p(-1).value
ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND, ERROR_ACCESS_DENIED, ERROR_SHARING_VIOLATION = 2, 3, 5, 32


class DCB(ctypes.Structure):                     # (the bit fields as one DWORD)
    _fields_ = [("DCBlength", DWORD), ("BaudRate", DWORD), ("fBits", DWORD), ("wReserved", ctypes.c_ushort),
                ("XonLim", ctypes.c_ushort), ("XoffLim", ctypes.c_ushort), ("ByteSize", ctypes.c_ubyte),
                ("Parity", ctypes.c_ubyte), ("StopBits", ctypes.c_ubyte), ("XonChar", ctypes.c_char),
                ("XoffChar", ctypes.c_char), ("ErrorChar", ctypes.c_char), ("EofChar", ctypes.c_char),
                ("EvtChar", ctypes.c_char), ("wReserved1", ctypes.c_ushort)]


class COMMTIMEOUTS(ctypes.Structure):
    _fields_ = [("ReadIntervalTimeout", DWORD), ("ReadTotalTimeoutMultiplier", DWORD), ("ReadTotalTimeoutConstant", DWORD),
                ("WriteTotalTimeoutMultiplier", DWORD), ("WriteTotalTimeoutConstant", DWORD)]


def _load_kernel32():
    if os.name != "nt":
        raise UsbError(WINDOWS_ONLY, "no_driver")
    k = ctypes.WinDLL("kernel32", use_last_error=True)
    sig = {"CreateFileW": ([ctypes.c_wchar_p, DWORD, DWORD, ctypes.c_void_p, DWORD, DWORD, HANDLE], HANDLE),
           "WriteFile": ([HANDLE, ctypes.c_void_p, DWORD, _P(DWORD), ctypes.c_void_p], ctypes.c_int),
           "GetCommState": ([HANDLE, _P(DCB)], ctypes.c_int), "SetCommState": ([HANDLE, _P(DCB)], ctypes.c_int),
           "SetCommTimeouts": ([HANDLE, _P(COMMTIMEOUTS)], ctypes.c_int), "CloseHandle": ([HANDLE], ctypes.c_int)}
    for name, (args, res) in sig.items():
        fn = getattr(k, name)
        fn.argtypes, fn.restype = args, res
    return k


def registry_ports():
    """[{"port": "COM5", "device": "\\Device\\VCP0"}] from HKLM\\HARDWARE\\DEVICEMAP\\SERIALCOMM (read only)."""
    if os.name != "nt":
        return []
    import winreg
    try:
        key = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DEVICEMAP\SERIALCOMM")
    except OSError:                              # (no COM port at all: the key isn't there)
        return []
    out = []
    with key:
        for i in range(256):
            try:
                name, value, _ = winreg.EnumValue(key, i)
            except OSError:
                break
            if isinstance(value, str) and COM_RE.fullmatch(value.strip()):
                out.append({"port": value.strip().upper(), "device": str(name)})
    return sorted(out, key=lambda p: int(p["port"][3:]))


class Serial:
    """COM ports through the Windows serial API. k32: a stand-in with the same calls (FakeKernel32)."""

    def __init__(self, k32=None, last_error=None, ports=None):
        self._k32, self._last_error, self._ports = k32, last_error, ports

    def k32(self):
        if self._k32 is None:
            self._k32, self._last_error = _load_kernel32(), ctypes.get_last_error
        return self._k32

    def ports(self):
        return (self._ports or registry_ports)()

    def open(self, name):
        k = self.k32()
        h = k.CreateFileW("\\\\.\\" + name, GENERIC_WRITE, 0, None, OPEN_EXISTING, 0, None)
        if h is None or h == INVALID_HANDLE:
            err = self._last_error()
            if err in (ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND):
                raise UsbError(f"{name} isn't connected.", "missing")
            if err in (ERROR_ACCESS_DENIED, ERROR_SHARING_VIOLATION):
                raise UsbError(f"{name} is in use by another program.", "in_use")
            raise UsbError(f"{name} can't be opened (Windows error {err}).")
        dev = EnttecPro(k, h, name, self._last_error)
        try:
            dev.setup()
        except UsbError:
            dev.close()
            raise
        return dev


class EnttecPro:
    """An open COM port with an Enttec DMX USB Pro (or compatible) on it: the widget makes the DMX signal."""

    kind = "enttec"
    gap = 0.0

    def __init__(self, k32, handle, name, last_error):
        self.k, self.h, self.name, self.last_error = k32, handle, name, last_error

    def setup(self):
        dcb = DCB()
        dcb.DCBlength = ctypes.sizeof(DCB)
        if not self.k.GetCommState(self.h, ctypes.pointer(dcb)):
            raise UsbError(f"{self.name} isn't a serial port Lightshaders can use (Windows error {self.last_error()}).")
        # 8N1, binary, no flow control, DTR and RTS on. The widget's own processor makes the DMX timing, so the baud
        # rate of its virtual COM port doesn't matter.
        dcb.BaudRate, dcb.fBits, dcb.ByteSize, dcb.Parity, dcb.StopBits = 115200, 0x1011, 8, 0, 0
        if not self.k.SetCommState(self.h, ctypes.pointer(dcb)):
            raise UsbError(f"{self.name} can't be set up (Windows error {self.last_error()}).")
        t = COMMTIMEOUTS(0, 0, 0, 0, WRITE_TIMEOUT)
        if not self.k.SetCommTimeouts(self.h, ctypes.pointer(t)):
            raise UsbError(f"{self.name} can't be set up (Windows error {self.last_error()}).")

    def send(self, data, hold=None):
        pkt = enttec_packet(data)
        written = DWORD(0)
        ok = self.k.WriteFile(self.h, ctypes.create_string_buffer(pkt, len(pkt)), len(pkt), ctypes.pointer(written), None)
        if not ok:
            raise UsbError(f"{self.name} was lost (Windows error {self.last_error()}).", "lost")
        if written.value != len(pkt):
            raise UsbError(f"{self.name} was lost (a write didn't finish).", "lost")

    def close(self):
        try:
            self.k.CloseHandle(self.h)
        except Exception:
            pass


class Backend:
    """Both ways to a device, and what is connected."""

    def __init__(self, d2xx=None, serial=None, fake=False):
        self.d2xx, self.serial, self.fake = d2xx or D2xx(), serial or Serial(), fake

    def open(self, port, kind):
        return self.serial.open(port) if kind == "enttec" else self.d2xx.open(port)

    def discover(self):
        """{"ftdi": [...], "ftdi_error", "com": [...], "com_error"}: listing only, never an exception."""
        out = {"ftdi": [], "ftdi_error": None, "com": [], "com_error": None}
        try:
            out["ftdi"] = self.d2xx.devices()
        except UsbError as e:
            out["ftdi_error"] = e.text
        except Exception as e:                   # (a DLL that answers strangely)
            out["ftdi_error"] = f"FTDI's driver can't list the devices ({type(e).__name__})."
        try:
            out["com"] = self.serial.ports()
        except Exception as e:
            out["com_error"] = f"The COM ports can't be listed ({type(e).__name__})."
        return out


# ------------------------------------------------------------------ the sending threads ----
class Port:
    """One interface in use: a thread that sends the newest frame RATE times a second, repeating the last one, and
    opens the device again after it was lost."""

    def __init__(self, hub, port, kind):
        self.hub, self.port, self.kind = hub, port, kind
        self.data = bytes(512)
        self.linger = None                       # frames left after close(); None: in use
        self.stop = self.done = False
        self.open = False
        self.error = None
        self.times = collections.deque(maxlen=int(RATE * 2))      # when the last frames left
        self.thread = threading.Thread(target=self._run, daemon=True, name=f"usbdmx {port}")

    def fps(self):
        now = self.hub.clock()
        return sum(1 for t in list(self.times) if now - t < 1.0)

    def _run(self):
        hub, dev, retry_at, next_at = self.hub, None, 0.0, 0.0
        try:
            while True:
                with hub.lock:
                    leaving = self.stop or (self.linger is not None and (self.linger <= 0 or dev is None))
                    data, kind = self.data, self.kind
                if leaving:                          # closed first, so that a Port started next can open it at once
                    if dev is not None:
                        dev.close()
                        dev, self.open = None, False
                    with hub.lock:
                        if self.stop or self.linger is not None:     # (else send() came meanwhile: go on)
                            self.done = True
                            if hub.ports.get(self.port) is self:
                                del hub.ports[self.port]
                            return
                    continue
                now = hub.clock()
                if dev is not None and dev.kind != kind:
                    dev.close()
                    dev, self.open = None, False
                if dev is None:
                    if now < retry_at:
                        hub.sleep(min(retry_at - now, 0.1))
                        continue
                    try:
                        dev = hub.backend.open(self.port, kind)
                        self.open, self.error, next_at = True, None, now
                    except UsbError as e:
                        self.error, retry_at = f"{e.text} Trying again every {RETRY:g} s.", now + RETRY
                    except Exception as e:           # (never a thread that dies with the device marked in use)
                        self.error, retry_at = f"{self.port} can't be opened ({type(e).__name__}). Trying again every " \
                                               f"{RETRY:g} s.", now + RETRY
                    continue
                if now < next_at:
                    hub.sleep(next_at - now)
                    continue
                try:
                    dev.send(data)
                except Exception as e:
                    dev.close()
                    dev, self.open, retry_at = None, False, hub.clock() + RETRY
                    text = e.text if isinstance(e, UsbError) else f"{self.port} was lost ({type(e).__name__})."
                    self.error = f"{text} Trying again every {RETRY:g} s."
                    continue
                self.times.append(hub.clock())
                with hub.lock:
                    if self.linger is not None:
                        self.linger -= 1
                # on the frame clock (a sleep that wakes late doesn't slow the rate), but no burst to catch up after a
                # stall, and never before this frame has left the wire (Open DMX: the next break would cut it)
                next_at += 1 / RATE
                if next_at < now:
                    next_at = now + 1 / RATE
                next_at = max(next_at, hub.clock() + dev.gap)
        finally:
            if dev is not None:
                dev.close()
            self.open = False


class Hub:
    """The USB DMX interfaces in use, by port. send() starts one; close() ends it after a few dark frames."""

    def __init__(self, backend=None, clock=time.perf_counter, sleep=time.sleep):     # (Windows' monotonic: 15.6 ms steps)
        self._backend, self.clock, self.sleep = backend, clock, sleep
        self.lock = threading.Lock()
        self.ports = {}                          # port -> Port

    @property
    def backend(self):
        if self._backend is None:
            self._backend = default_backend()
        return self._backend

    @property
    def fake(self):
        return bool(self.backend.fake)

    def send(self, port, kind, data):
        """The newest frame (512 slots) for this interface. The first starts its thread; it is sent until close()."""
        with self.lock:
            p = self.ports.get(port)
            if p is None or p.done:
                p = self.ports[port] = Port(self, port, kind)
                p.data, start = bytes(data), True
            else:
                p.data, p.kind, p.linger, start = bytes(data), kind, None, False
        if start:
            p.thread.start()

    def close(self, port):
        """Stop sending to this interface: the last frame (dark) goes out LINGER more times, then it is closed."""
        with self.lock:
            p = self.ports.get(port)
            if p is not None and p.linger is None:
                p.linger = LINGER

    def status(self, port):
        """{"open", "fps", "error"} of an interface in use, or None."""
        with self.lock:
            p = self.ports.get(port)
        return None if p is None else {"open": p.open, "fps": p.fps(), "error": p.error}

    def discover(self):
        out = self.backend.discover()
        with self.lock:
            mine = {k for k, p in self.ports.items() if p.open}
        for d in out["ftdi"]:
            d["ours"] = d["serial"] in mine
        for d in out["com"]:
            d["ours"] = d["port"] in mine
        return {**out, "fake": self.fake, "driver_url": DRIVER_URL}

    def shutdown(self, wait=1.0):
        """Lightshaders stops: every interface gets its last frames, then it is closed."""
        with self.lock:
            ports = list(self.ports.values())
            for p in ports:
                if p.linger is None:
                    p.linger = LINGER
        end = time.monotonic() + wait
        for p in ports:
            p.thread.join(max(0.0, end - time.monotonic()))
            if p.thread.is_alive():
                p.stop = True


# ------------------------------------------------------------------ the fake backend ----
class FakeFtd2xx:
    """ftd2xx.dll for the tests and the sandbox: the same calls, with devices that can be plugged, unplugged and
    taken by another program. Every call is logged as (name, time.perf_counter(), args); what FT_Write gets goes to
    sink(serial, bytes)."""

    def __init__(self, devices=(), sink=None):
        self.lock = threading.Lock()
        self.devices = {s: {"description": d, "plugged": True, "busy": False} for s, d in devices}
        self.handles, self.next = {}, 1          # handle -> serial
        self.calls = collections.deque(maxlen=5000)
        self.sink = sink

    def _log(self, name, *args):
        self.calls.append((name, time.perf_counter(), args))

    def plug(self, serial, plugged=True, description="FT232R USB UART"):
        with self.lock:
            d = self.devices.setdefault(serial, {"description": description, "plugged": plugged, "busy": False})
            d["plugged"] = plugged
            if not plugged:                      # (the driver keeps the handle; every call on it fails)
                d["busy"] = False

    def set_busy(self, serial, busy=True):
        with self.lock:
            self.devices[serial]["busy"] = busy

    def _listed(self):
        return [(s, d) for s, d in self.devices.items() if d["plugged"]]

    def FT_CreateDeviceInfoList(self, n):
        self._log("FT_CreateDeviceInfoList")
        with self.lock:
            n.contents.value = len(self._listed())
        return FT_OK

    def FT_GetDeviceInfoDetail(self, i, flags, typ, did, loc, serial, desc, h):
        self._log("FT_GetDeviceInfoDetail", i)
        with self.lock:
            listed = self._listed()
            if not 0 <= i < len(listed):
                return FT_DEVICE_NOT_FOUND
            s, d = listed[i]
            ours = s in self.handles.values()
            flags.contents.value = FT_FLAGS_OPENED if d["busy"] or ours else 0
            typ.contents.value, did.contents.value, loc.contents.value = 5, 0x04036001, 0x11     # FT_DEVICE_232R
            serial.value, desc.value = s.encode(), d["description"].encode()
        return FT_OK

    def FT_OpenEx(self, arg, how, h):
        serial = arg.value.decode()
        self._log("FT_OpenEx", serial, how)
        with self.lock:
            d = self.devices.get(serial)
            if how != FT_OPEN_BY_SERIAL_NUMBER or d is None or not d["plugged"]:
                return FT_DEVICE_NOT_FOUND
            if d["busy"] or serial in self.handles.values():
                return FT_DEVICE_NOT_OPENED
            h.contents.value, self.next = self.next, self.next + 1
            self.handles[h.contents.value] = serial
        return FT_OK

    def _on(self, name, h, *args):
        self._log(name, *args)
        with self.lock:
            s = self.handles.get(h)
            return s if s is not None and self.devices[s]["plugged"] else None

    def FT_Close(self, h):
        self._log("FT_Close")
        with self.lock:
            self.handles.pop(h, None)
        return FT_OK

    def __getattr__(self, name):                 # the setters: FT_ResetDevice, FT_SetBaudRate, FT_SetBreakOn, ...
        if not name.startswith("FT_"):
            raise AttributeError(name)

        def call(h, *args):
            return FT_OK if self._on(name, h, *args) is not None else FT_IO_ERROR
        return call

    def FT_Write(self, h, buf, n, written):
        data = buf.raw[:n]
        s = self._on("FT_Write", h, n)
        if s is None:
            return FT_IO_ERROR
        written.contents.value = n
        if self.sink is not None:
            self.sink(s, data)
        return FT_OK

    def frames(self):
        """The calls of the frames sent, as [(name, time)] from the first break on."""
        return [(n, t) for n, t, _ in list(self.calls) if n in ("FT_SetBreakOn", "FT_SetBreakOff", "FT_Write")]


class FakeKernel32:
    """The Windows serial calls for the tests and the sandbox: COM ports that can be plugged, unplugged and taken
    by another program. What WriteFile gets goes to sink(port, bytes) and is kept in .written."""

    def __init__(self, ports=(), sink=None):
        self.lock = threading.Lock()
        self.ports = {p: {"device": dev, "plugged": True, "busy": False} for p, dev in ports}
        self.handles, self.next, self.error = {}, 100, 0
        self.calls = collections.deque(maxlen=5000)
        self.sink = sink

    def plug(self, port, plugged=True, device="\\Device\\VCP9"):
        with self.lock:
            d = self.ports.setdefault(port, {"device": device, "plugged": plugged, "busy": False})
            d["plugged"] = plugged

    def set_busy(self, port, busy=True):
        with self.lock:
            self.ports[port]["busy"] = busy

    def registry(self):
        with self.lock:
            return [{"port": p, "device": d["device"]} for p, d in sorted(self.ports.items()) if d["plugged"]]

    def GetLastError(self):
        return self.error

    def CreateFileW(self, path, access, share, sec, disp, flags, template):
        name = path.rsplit("\\", 1)[-1]
        self.calls.append(("CreateFileW", time.perf_counter(), (path, access, share, disp)))
        with self.lock:
            d = self.ports.get(name)
            if d is None or not d["plugged"]:
                self.error = ERROR_FILE_NOT_FOUND
                return INVALID_HANDLE
            if d["busy"] or name in self.handles.values():
                self.error = ERROR_ACCESS_DENIED
                return INVALID_HANDLE
            h, self.next = self.next, self.next + 1
            self.handles[h] = name
            return h

    def _port(self, h):
        with self.lock:
            name = self.handles.get(h)
            return name if name is not None and self.ports[name]["plugged"] else None

    def GetCommState(self, h, dcb):
        self.calls.append(("GetCommState", time.perf_counter(), ()))
        return 1 if self._port(h) else 0

    def SetCommState(self, h, dcb):
        d = dcb.contents
        self.calls.append(("SetCommState", time.perf_counter(), (d.BaudRate, d.ByteSize, d.Parity, d.StopBits, d.fBits)))
        return 1 if self._port(h) else 0

    def SetCommTimeouts(self, h, t):
        self.calls.append(("SetCommTimeouts", time.perf_counter(), (t.contents.WriteTotalTimeoutConstant,)))
        return 1 if self._port(h) else 0

    def WriteFile(self, h, buf, n, written, overlapped):
        name = self._port(h)
        self.calls.append(("WriteFile", time.perf_counter(), (n,)))
        if name is None:
            self.error = 22                      # ERROR_BAD_COMMAND: what a vanished USB serial port answers
            return 0
        written.contents.value = n
        if self.sink is not None:
            self.sink(name, buf.raw[:n])
        return 1

    def CloseHandle(self, h):
        self.calls.append(("CloseHandle", time.perf_counter(), ()))
        with self.lock:
            self.handles.pop(h, None)
        return 1


FAKE_FTDI = (("FT5FAKE1", "FT232R USB UART"),)   # an Open DMX cable such as the SH-RS09B
FAKE_COM = (("COM9", "\\Device\\VCP1"),)          # an Enttec DMX USB Pro


def fake_backend(sink=None):
    """Interfaces that exist only in memory: one FTDI cable (Open DMX) and one COM port (Enttec Pro)."""
    ft, k32 = FakeFtd2xx(FAKE_FTDI, sink), FakeKernel32(FAKE_COM, sink)
    return Backend(D2xx(ft), Serial(k32, k32.GetLastError, k32.registry), fake=True)


def default_backend():
    """The fake one with ROOMLIGHTS_FAKE_USBDMX=1 (the sandbox, tests), else the real drivers."""
    return fake_backend() if os.environ.get("ROOMLIGHTS_FAKE_USBDMX") == "1" else Backend()
