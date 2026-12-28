"""Tests for the size of the Editor's 3D preview (web/node-studio.js, ViewSize): runs tests/studio_view.js in node.
    python -s tests/test_studio_view.py"""

import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent

if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    node = shutil.which("node")
    if not node:
        sys.exit("FAIL  node isn't installed; it runs tests/studio_view.js")
    r = subprocess.run([node, str(HERE / "studio_view.js")], timeout=60, capture_output=True, text=True, encoding="utf-8")
    print(r.stdout + r.stderr)
    sys.exit(r.returncode)
