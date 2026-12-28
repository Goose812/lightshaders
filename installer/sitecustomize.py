"""Run by the installed Python each time it starts. That Python is closed: its ._pth file names the only folders it looks in, so that
neither another Python on the PC, nor its settings, can get mixed with it (that crashed the server). It then doesn't read any
PYTHON... variables either. Packages a user installed for Python 3.14 are left out by -s, which every start
here has. The variables below are the ones lights.pyw gives its programs."""

import os
import sys

cache = os.environ.get("PYTHONPYCACHEPREFIX")
if cache:
    sys.pycache_prefix = cache
else:
    sys.dont_write_bytecode = True                      # (nothing is written in the program's folder)
if os.environ.get("PYTHONIOENCODING"):
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        if stream is not None:
            stream.reconfigure(encoding=os.environ["PYTHONIOENCODING"].split(":")[0], errors=stream.errors)
