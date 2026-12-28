"""A file that another program holds open (a virus scanner, a backup), for the tests. Windows only, as the program is."""

import ctypes
from ctypes import wintypes

_K = ctypes.WinDLL("kernel32", use_last_error=True)
_K.CreateFileW.restype = wintypes.HANDLE
_K.CreateFileW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE]
_K.CloseHandle.argtypes = [wintypes.HANDLE]


class Hold:
    """with Hold(path): nobody else can read or write it. others_read: they can read it, not write it."""

    def __init__(self, path, others_read=False):
        self.path, self.share = str(path), 1 if others_read else 0

    def __enter__(self):
        self.h = _K.CreateFileW(self.path, 0x80000000, self.share, None, 3, 0, None)
        assert self.h not in (None, wintypes.HANDLE(-1).value), ctypes.get_last_error()
        return self

    def __exit__(self, *_):
        _K.CloseHandle(self.h)
