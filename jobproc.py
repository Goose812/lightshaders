"""run(args, data, seconds, memory): a program in a process of its own that can't outlive the server or take the PC's
memory. On Windows it runs in a job object: it ends when the server does, and an allocation over the limit fails."""

import os
import subprocess
import sys

TOO_LONG = "too long"


def _job(memory=None, calm=False):
    """A Windows job that ends its processes when its handle is closed and limits their memory (bytes; None: no limit), or
    None. calm: everything in it runs below normal priority."""
    import ctypes
    from ctypes import wintypes as w

    class Basic(ctypes.Structure):
        _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64),
                    ("LimitFlags", w.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
                    ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", w.DWORD),
                    ("Affinity", ctypes.c_size_t), ("PriorityClass", w.DWORD), ("SchedulingClass", w.DWORD)]

    class Extended(ctypes.Structure):
        _fields_ = [("Basic", Basic), ("IoInfo", ctypes.c_uint64 * 6), ("ProcessMemoryLimit", ctypes.c_size_t),
                    ("JobMemoryLimit", ctypes.c_size_t), ("PeakProcessMemoryUsed", ctypes.c_size_t),
                    ("PeakJobMemoryUsed", ctypes.c_size_t)]

    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.CreateJobObjectW.restype = w.HANDLE
    k.CreateJobObjectW.argtypes = [w.LPVOID, w.LPCWSTR]
    k.SetInformationJobObject.argtypes = [w.HANDLE, ctypes.c_int, w.LPVOID, w.DWORD]
    k.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
    k.CloseHandle.argtypes = [w.HANDLE]
    h = k.CreateJobObjectW(None, None)
    if not h:
        return None
    lim = Extended()
    lim.Basic.LimitFlags = 0x2000 | 0x400             # kill on close, no dialog for a crash
    if memory is not None:
        lim.Basic.LimitFlags |= 0x200                 # the job's memory
        lim.JobMemoryLimit = memory
    if calm:
        lim.Basic.LimitFlags |= 0x20
        lim.Basic.PriorityClass = 0x4000              # BELOW_NORMAL_PRIORITY_CLASS
    if not k.SetInformationJobObject(h, 9, ctypes.byref(lim), ctypes.sizeof(lim)):
        k.CloseHandle(h)
        return None
    return k, h


def run(args, data, seconds, memory):
    """-> (its exit code, its stdout), or (TOO_LONG, b""). Below normal priority, without a window."""
    win = sys.platform == "win32"
    flags = (subprocess.BELOW_NORMAL_PRIORITY_CLASS | subprocess.CREATE_NO_WINDOW) if win else 0
    # (one BLAS thread: numpy otherwise reserves some 25 MB a core)
    env = {**os.environ, "OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1", "MKL_NUM_THREADS": "1"}
    base = getattr(sys, "_base_executable", None)
    if win and base and base != sys.executable and args[0] == sys.executable:
        # (a venv's python.exe only starts the real one, which could be running before the job has its launcher: start the
        # real one, which finds the venv through this, as multiprocessing does)
        args, env["__PYVENV_LAUNCHER__"] = [base, *args[1:]], sys.executable
    job = _job(memory) if win else None
    try:
        p = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                             creationflags=flags, env=env)
        try:
            if job:                              # (before its data is sent: it has nothing to do yet)
                job[0].AssignProcessToJobObject(job[1], int(p._handle))
            out, _ = p.communicate(data, timeout=seconds)
        except subprocess.TimeoutExpired:
            return TOO_LONG, b""
        finally:
            if p.poll() is None:
                p.kill()
                p.communicate()
        return p.returncode, out
    finally:
        if job:
            job[0].CloseHandle(job[1])
