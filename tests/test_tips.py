"""Tests for the hover help (web/tips.js, web/tips-text.js).   python -s tests/test_tips.py

Hands the server's node list to tests/tips.js, which checks that every text belongs to a label that exists, in English
and Swedish, and that every setting and pin of every node has one."""

import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import graph  # noqa: E402


def main():
    node = shutil.which("node")
    if not node:
        print("FAIL node isn't installed; it runs tests/tips.js")
        return 1
    with tempfile.TemporaryDirectory() as d:
        path = os.path.join(d, "nodes.json")
        with open(path, "w", encoding="utf-8") as f:
            json.dump(graph.schema(), f)
        return subprocess.run([node, os.path.join(HERE, "tips.js"), path], timeout=60).returncode


if __name__ == "__main__":
    sys.exit(main())
