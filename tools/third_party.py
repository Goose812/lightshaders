"""The packages Lightshaders is installed with, and what is under somebody else's licence.

    python tools/third_party.py            writes THIRD-PARTY.md from requirements.txt and the packages installed here
    python tools/third_party.py --lock     first makes requirements.txt from requirements.in: the newest versions that go
                                           together, or --keep: the ones installed here. Needs uv and the internet (PyPI)

    python tools/third_party.py --app      writes app/THIRD-PARTY.txt: the Rust packages in Lightshaders.exe with their licence
                                           texts, from Cargo.lock and cargo's own copies of them. Needs cargo

Run it with the Python the packages are installed for (a venv). A package without a licence that can be named stops it."""

import argparse
import json
import re
import subprocess
import sys
import tempfile
from importlib import metadata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
IN, LOCK, OUT = ROOT / "requirements.in", ROOT / "requirements.txt", ROOT / "THIRD-PARTY.md"
PYTHON = "3.14"                                       # the Python the installer brings
HEAD = f"""# Made by: python tools/third_party.py --lock   (from requirements.in; Windows, Python {PYTHON}). Not by hand.
# Install: python -m pip install --require-hashes --only-binary :all: -r requirements.txt   (docs/install.md)
"""
WHAT = {"fastapi": "The web server's routes", "starlette": "The web server's base", "uvicorn": "Runs the web server",
        "websockets": "Live updates to the pages, and Shelly sensors", "numpy": "All calculations with light",
        "opencv-python": "Reads videos and pictures, the LED scan", "pillow": "Reads and draws pictures",
        "requests": "Talks to WLED controllers and weather services", "sounddevice": "Listens to a microphone, with PortAudio",
        "pywinpty": "The Assistant's terminal"}
# Said more exactly than the package does itself
LICENCE = {"opencv-python": "Apache-2.0. Its video reader is FFmpeg, LGPL-2.1-or-later, in a DLL of its own that can be replaced"}
FAMILY = {"Apache 2.0": "Apache-2.0", "MIT License": "MIT", "BSD License": "BSD-3-Clause"}
# In the program's own folder: (folder or file, name, version, licence, what for, where its licence is)
VENDORED = [
    ("web/vendor/fonts", "Space Grotesk, Inter and DM Mono", "", "OFL-1.1", "The typefaces", "web/vendor/fonts/OFL-*.txt"),
    ("web/vendor/mediapipe", "MediaPipe Tasks Vision, with Google's Gesture Recognizer model", "1.4.0", "Apache-2.0",
     "Finds hands in the camera's picture", "web/vendor/mediapipe/LICENSE and NOTICE"),
    ("web/vendor/xterm", "xterm.js, with addon-fit 0.11.0 and addon-unicode11 0.9.0", "6.0.0", "MIT", "Draws the Assistant's terminal",
     "web/vendor/xterm/LICENSE*"),
]


def pinned(text=None):
    """[(name, version)] of requirements.txt."""
    return re.findall(r"^([a-z0-9][a-z0-9._-]*)==([^\s;\\]+)", LOCK.read_text(encoding="utf-8") if text is None else text, re.M)


def lock(keep):
    with tempfile.TemporaryDirectory() as d:
        cmd = ["uv", "pip", "compile", str(IN), "--generate-hashes", "--only-binary", ":all:", "--python-version", PYTHON,
               "--python-platform", "x86_64-pc-windows-msvc", "--no-header", "--no-annotate", "-q", "-o", str(Path(d) / "out.txt")]
        if keep:
            have = Path(d) / "have.txt"
            have.write_text("\n".join(f"{x.metadata['Name']}=={x.version}" for x in metadata.distributions()), encoding="utf-8")
            cmd += ["-c", str(have)]
        subprocess.run(cmd, check=True, stdin=subprocess.DEVNULL)
        LOCK.write_text(HEAD + (Path(d) / "out.txt").read_text(encoding="utf-8"), encoding="utf-8", newline="\n")


def licence(name, version):
    """(its licence, how many licence files come with it), from the installed package."""
    dist = metadata.distribution(name)
    if dist.version != version:
        raise SystemExit(f"{name} is {dist.version} here, but {version} in requirements.txt: install from it first (docs/install.md).")
    m = dist.metadata
    says = m.get("License-Expression") or (m.get("License") or "").strip()
    if not says or "\n" in says or len(says) > 80:
        says = ", ".join(c.split("::")[-1].strip() for c in m.get_all("Classifier") or [] if c.startswith("License ::"))
    files = [f for f in dist.files or [] if "dist-info" in str(f) and re.search(r"licen[cs]e|copying|notice", str(f), re.I)]
    if not says and name not in LICENCE or not files:
        raise SystemExit(f"{name}: no licence found in the package. Look it up and add it to LICENCE.")
    return LICENCE.get(name) or FAMILY.get(says, says), len(files)


def table():
    rows = []
    for name, version in pinned():
        says, _ = licence(name, version)
        rows.append(f"| {name} | {version} | {says} | {WHAT.get(name, 'Needed by the others')} |")
    for folder in (ROOT / "web" / "vendor").iterdir():
        if f"web/vendor/{folder.name}" not in [v[0] for v in VENDORED]:
            raise SystemExit(f"web/vendor/{folder.name} isn't in VENDORED: add it with its licence.")
    return f"""# What Lightshaders includes from others

Made by `python tools/third_party.py`, not by hand.

Lightshaders itself is free software under the GNU GPL, version 3 or later (`LICENSE`). What is listed here is other people's, and keeps its own licence.

## In the program's folder

| What | Version | Licence | For | The licence text |
|---|---|---|---|---|
""" + "\n".join(f"| {n} | {v} | {li} | {w} | `{t}` |" for _, n, v, li, w, t in VENDORED) + f"""

## Python and its packages

An installed Lightshaders brings Python {PYTHON} (PSF-2.0) and the packages below, as they are on PyPI. Each has its licence text in its own
`<name>-<version>.dist-info` folder. The only change: of sounddevice's PortAudio libraries only the one for 64-bit Windows comes along, and it has no ASIO in it. PortAudio (MIT), and winpty and
Microsoft's ConPTY (MIT) in pywinpty, have their texts in `THIRD-PARTY-TEXTS.txt`.

| Package | Version | Licence | For |
|---|---|---|---|
""" + "\n".join(rows) + """

The source of all of them is linked from their pages on pypi.org. OpenCV's: https://github.com/opencv/opencv-python, and its FFmpeg's:
https://github.com/opencv/opencv_3rdparty/tree/7e0f58e459a06b8a9ae6247923d619d24582fe79 (its source and how it was built) and https://ffmpeg.org.

## The installer

Made with NSIS 3.11 (zlib licence, its LZMA part CPL-1.0). It carries Microsoft's own installer for the Edge WebView2 Runtime, unchanged, and runs it only on
a PC that lacks it; Microsoft's terms apply to that.

## The desktop app

`Lightshaders.exe` is built from the Rust packages in `app/Cargo.lock`. They are listed with their licence texts in `app/THIRD-PARTY.txt`, which is
`licences/Lightshaders.exe.txt` where Lightshaders is installed. Microsoft's WebView2 loader is part of it too: `THIRD-PARTY-TEXTS.txt`.

## Data and protocols

- **Weather:** [Open-Meteo.com](https://open-meteo.com), CC BY 4.0. **Northern lights:** NOAA's Space Weather Prediction Center. **Electricity prices:** [Elpriset just nu.se](https://www.elprisetjustnu.se).
- **Art-Net™** Designed by and Copyright Artistic Licence Engineering Ltd.

## Not included

- **NDI:** its runtime is NDI's own and is installed separately, from ndi.video. NDI® is a registered trademark of Vizrt NDI AB.
- **Claude Code:** the Assistant's terminal starts the one that is installed on the computer, if there is one.
- **FTDI's driver** for USB DMX cables comes with Windows or from FTDI.
"""


def crates():
    """What is in Lightshaders.exe: [(name, version, licence, its folder)], without what is only used to build it."""
    def cargo(*a):
        return subprocess.run(["cargo", *a, "--locked"], cwd=ROOT / "app", check=True, capture_output=True, encoding="utf-8", stdin=subprocess.DEVNULL).stdout
    tree = cargo("tree", "-e", "normal,no-proc-macro", "--target", "x86_64-pc-windows-msvc", "--prefix", "none", "--format", "{p}")
    used = {tuple(ln.split()[:2]) for ln in tree.splitlines() if ln.strip()}
    all_ = json.loads(cargo("metadata", "--format-version", "1", "--filter-platform", "x86_64-pc-windows-msvc"))["packages"]
    rows = [(p["name"], p["version"], p["license"] or "", Path(p["manifest_path"]).parent) for p in all_
            if (p["name"], "v" + p["version"]) in used and p["name"] != "lightshaders"]
    if len(rows) < 50 or len(rows) != len(used) - 1:
        raise SystemExit(f"cargo tree names {len(used) - 1} packages and cargo metadata {len(rows)} of them")
    return sorted(rows)


def app_text():
    rows, texts, bare = crates(), {}, []
    for name, version, says, folder in rows:
        if not says:
            raise SystemExit(f"{name} {version}: no licence named in its Cargo.toml")
        files = sorted(f for f in folder.iterdir() if f.is_file() and re.match(r"(un)?licen[cs]e|copying|notice|copyright", f.name, re.I) and f.suffix != ".rs")
        for f in files:
            t = f.read_text(encoding="utf-8", errors="replace").replace("\r\n", "\n").strip()
            texts.setdefault(t, []).append(f"{name} {version}")
        if not files:
            bare.append(f"{name} {version}")
    head = ("What Lightshaders.exe includes from others\n\nMade by `python tools/third_party.py --app`, not by hand. The program is built with Tauri 2 and shows its pages in "
            "Microsoft's WebView2,\nwhich is part of Windows. Its typefaces and the rest of Lightshaders: THIRD-PARTY.md.\nThe source of every package, unchanged: https://crates.io/crates/<name>/<version>\n\n")
    out = head + "\n".join(f"{n} {v}: {li}" for n, v, li, _ in rows)
    if bare:
        out += "\n\nWithout a licence file in the package; the licence named above applies, and its text is among those below:\n" + ", ".join(bare)
    for t, who in texts.items():
        out += "\n\n" + "=" * 100 + "\n" + ", ".join(sorted(set(who))) + "\n" + "=" * 100 + "\n\n" + t
    return out + "\n", len(rows)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--lock", action="store_true")
    ap.add_argument("--keep", action="store_true")
    ap.add_argument("--app", action="store_true")
    a = ap.parse_args()
    if a.app:
        text, n = app_text()
        (ROOT / "app" / "THIRD-PARTY.txt").write_text(text, encoding="utf-8", newline="\n")
        print(f"app/THIRD-PARTY.txt: {n} packages", file=sys.stderr)
        sys.exit()
    if a.lock:
        lock(a.keep)
    OUT.write_text(table(), encoding="utf-8", newline="\n")
    print(f"{OUT.name}: {len(pinned())} packages", file=sys.stderr)
