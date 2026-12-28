"""Makes the installer: installer/out/Lightshaders-<version>-setup.exe.   (docs/desktop.md, "The installer")

    python tools/build_installer.py             from the last commit. Refuses while anything isn't committed
    python tools/build_installer.py --check F   only looks through a folder or a finished setup.exe for private things

Needs Windows, Python 3.14 with pip and Pillow, Rust and Visual Studio's C++ tools (docs/desktop.md). Everything else is downloaded once to
installer/build/downloads: Python itself and NSIS at fixed versions with their checksums, and Microsoft's installer for WebView2, which
has to carry Microsoft's signature.

Nothing of our own office may come along. The files are taken from git, never from the folder, so this PC's own rooms can't be; only what is
in PROGRAM is taken; the office's passages in the guides are cut out, and ours.py is replaced by installer/ours.py. Then the finished
setup.exe is unpacked again and every file in it is looked through for our names, addresses and keys, and for this PC's."""

import argparse
import getpass
import gzip
import hashlib
import io
import os
import py_compile
import re
import shutil
import socket
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import zipfile
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tools")]
import mcp_guide  # noqa: E402

BUILD, OUT = ROOT / "installer" / "build", ROOT / "installer" / "out"

# What the program is made of: every *.py beside server.py except NOT_THESE, and these. Everything else in the repo is the
# office's, or for building and testing. (tests/test_install.py runs exactly this.)
NOT_THESE = {"ledsync.py", "preview.py", "tunnel.py", "shelly_echoes.py"}
PROGRAM = ["lights.pyw", "web", "graphs", "midi_profiles", "demo", "mcpb/index.js", "tools/kinect_sender.py", "API.md", "THIRD-PARTY.md", "THIRD-PARTY-TEXTS.txt", "LICENSE",
           *(f"docs/{n}" for n in ("node-graph.md", "inputs.md", "outputs.md", "projects.md", "timeline.md"))]
LEAVE_OUT = re.compile(r"web/(brand/(?!lightshaders-mark\.svg)|view3d-dev|graph-dev|graph-mock)")
OURS_FOR_OTHERS = "installer/ours.py"
TEXTS = b"# ---- TEXTS"                                 # (in mcp_guide.py: what comes after it is a guide too)
GUIDES = re.compile(r"(API\.md|docs/[a-z-]+\.md)\Z")

PYTHON = ("https://www.python.org/ftp/python/3.14.11/python-3.14.11-embed-amd64.zip",
          "52b9775fe08eb7344068fb2ea161482cd78fdccbbe921603271cd60aaaec5964")
NSIS = ("https://github.com/tauri-apps/binary-releases/releases/download/nsis-3.11/nsis-3.11.zip",
        "c7d27f780ddb6cffb4730138cd1591e841f4b7edb155856901cdf5f214394fa1")
WEBVIEW = "https://go.microsoft.com/fwlink/p/?LinkId=2124703"

PUBLISHER = "Goose812"
# Ours, and never anybody else's: a file of its own, since those words can't be public either. A clone of the public code has none.
try:
    from private_words import OURS, OURS_ANYWHERE
except ImportError:
    OURS, OURS_ANYWHERE = [], []
# Nobody's belong in the program: keys, somebody's folder, and addresses in a network that aren't the examples' (192.168.1.x)
NOBODYS = [r"sk-ant-[a-z0-9]{2}", r"gh[pousr]_[a-z0-9]{20}", r"github_pat_", r"BEGIN [A-Z ]*PRIVATE KEY", r"[\\/]users[\\/]+(?!public\b|<|%|you\b|name\b)[a-z0-9]",
           r"\b192\.168\.(?!0\.0\b|1\.)\d{1,3}\.\d{1,3}\b"]
OFFICE_FILES = {"devices.json", "state.json", "fx.json", "history.jsonl", "tunnel.json", "midi.json", "sound.json", "assistant.json",
                "assistant-key.json", "lightshaders.json", "active.json"}


class Stop(SystemExit):
    pass


def say(text):
    print(text, flush=True)


def run(cmd, **kw):
    done = subprocess.run([str(c) for c in cmd], stdin=subprocess.DEVNULL, **kw)
    if done.returncode:
        raise Stop(f"{Path(str(cmd[0])).name} failed ({done.returncode})")
    return done


def git(*args, binary=False):
    out = run(["git", "-C", ROOT, *args], capture_output=True).stdout
    return out if binary else out.decode("utf-8").strip()


def download(url, name, sha256=None):
    to = BUILD / "downloads" / name
    if not to.exists():
        say(f"downloading {url}")
        to.parent.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(url, timeout=120) as r:
            data = r.read()
        part = to.with_suffix(".part")
        part.write_bytes(data)
        os.replace(part, to)
    if sha256 and hashlib.sha256(to.read_bytes()).hexdigest() != sha256:
        to.unlink()
        raise Stop(f"{name} isn't the file it should be: its checksum is another one. It was thrown away.")
    return to


def signed_by_microsoft(path):
    out = run(["powershell", "-NoProfile", "-Command", "$s = Get-AuthenticodeSignature -LiteralPath $env:SIGNED; \"$($s.Status)|$($s.SignerCertificate.Subject)\""],
              capture_output=True, env={**os.environ, "SIGNED": str(path)}).stdout.decode("utf-8", "replace").strip()
    return out.startswith("Valid|") and "O=Microsoft Corporation," in out


# ---- the program's files

def wanted(name):
    if LEAVE_OUT.match(name):
        return False
    return (name.endswith(".py") and "/" not in name and name not in NOT_THESE) or any(name == p or name.startswith(p + "/") for p in PROGRAM)


def program_files(commit="HEAD"):
    """{name: bytes}: the program as it is installed, from a commit. None: from the folder, as the tests do (only files git knows)."""
    files = {}
    if commit is None:
        names = git("ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0")
        files = {n: (ROOT / n).read_bytes() for n in names if n and (wanted(n) or n == OURS_FOR_OTHERS) and (ROOT / n).is_file()}
    else:
        with tarfile.open(fileobj=io.BytesIO(git("archive", "--format=tar", commit, binary=True))) as tar:
            files = {m.name: tar.extractfile(m).read() for m in tar if m.isfile() and (wanted(m.name) or m.name == OURS_FOR_OTHERS)}
    files["ours.py"] = files.pop(OURS_FOR_OTHERS)
    for name in files:
        if GUIDES.match(name):                         # (the address stays the made-up one: the server fills in its own)
            files[name] = mcp_guide.for_install(files[name].decode("utf-8"), False).encode("utf-8")
    top, _, texts = files["mcp_guide.py"].partition(TEXTS)
    files["mcp_guide.py"] = top + TEXTS + mcp_guide.for_install(texts.decode("utf-8"), False).encode("utf-8")
    missing = [p for p in PROGRAM if not any(n == p or n.startswith(p + "/") for n in files)]
    if missing or "server.py" not in files:
        raise Stop(f"not in the commit: {missing}")
    return files


def write_program(to, files):
    for name, data in files.items():
        (to / name).parent.mkdir(parents=True, exist_ok=True)
        (to / name).write_bytes(data)


# ---- the private things

def _this_pc():
    """What would only be in a file because it was made here."""
    home = str(Path.home())
    found = {home, home.replace("\\", "/"), home.replace("\\", "\\\\"), home.replace("\\", "/").replace(":", "")[1:]}      # (and as Git Bash writes it)
    try:
        found.add(git("config", "user.email"))
    except Stop:
        pass
    for line in git("log", "--format=%an%n%ae%n%cn%n%ce").splitlines():        # (who wrote it)
        found |= {x for x in (line, line.split("@")[0].split("+")[-1]) if len(x) > 7 and "github" not in x.lower() and x != PUBLISHER}
    return [re.escape(x) for x in found if len(x) > 4]


def _names_of_this_pc():
    if not OURS:                                         # (somebody else's PC may be called "home" or "test", which is in every program)
        return []
    return [rf"\b{re.escape(x)}\b" for x in {getpass.getuser(), socket.gethostname()} if len(x) > 3]


def _insides(data, deep=0):
    """What is in a file, and in the files inside it if it is a zip or a gzip."""
    yield "", data
    inside = []
    if deep > 4:
        return
    if data[:4] == b"PK\x03\x04":
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            inside = [("!" + n, z.read(n)) for n in z.namelist()]
    elif data[:3] == b"\x1f\x8b\x08":
        try:
            inside = [("!gz", gzip.decompress(data))]
        except (OSError, EOFError, zlib.error):
            pass
    elif data[:8] == b"\x89PNG\r\n\x1a\n":                                   # (its compressed texts)
        at = 8
        while at + 12 <= len(data):
            size, kind = int.from_bytes(data[at:at + 4], "big"), data[at + 4:at + 8]
            if kind in (b"zTXt", b"iTXt"):
                part = data[at + 8:at + 8 + size]
                for m in re.finditer(rb"\x78[\x01\x5e\x9c\xda]", part):
                    try:
                        inside.append(("!text", zlib.decompress(part[m.start():])))
                    except zlib.error:
                        pass
            at += 12 + size
    for name, d in inside:
        yield name, name.encode("utf-8", "replace")
        for more, x in _insides(d, deep + 1):
            yield name + more, x


def private(folder):
    """[(file, what was found)] in a folder made by stage()."""
    here = _this_pc()
    strict = re.compile("|".join(OURS + NOBODYS + here + _names_of_this_pc()).encode(), re.I)
    loose = re.compile("|".join(OURS_ANYWHERE + here).encode(), re.I)
    out = []
    for p in sorted(folder.rglob("*")):
        rel = p.relative_to(folder).as_posix()
        if p.name in OFFICE_FILES and not rel.startswith("program/demo/") and not rel.startswith("python/"):
            out.append((rel, "a file that is only made while Lightshaders runs"))
        if not p.is_file():
            continue
        # (other people's: their own names are in them, and one of them may be called what one of us is)
        if m := (loose if rel.startswith(("python/", "licences/")) else strict).search(rel.encode("utf-8")):
            out.append((rel, f"its name: {m[0].decode('utf-8', 'replace')}"))
        rules = loose if rel.startswith(("python/", "licences/", "program/web/vendor/")) else strict
        for inside, data in _insides(p.read_bytes()):
            for text in (data, data.replace(b"\0", b"")) if b"\0" in data else (data,):      # (and as Windows writes text: two bytes a letter)
                guide = text if GUIDES.search(rel) else (text.partition(TEXTS)[2] or text) if rel == "program/mcp_guide.py" else b""
                m = rules.search(text) or re.search(rb"<!-- /?office", guide)
                if m:
                    out.append((rel + inside, m[0].decode("latin-1")))
                    break
    out += [(p.relative_to(folder).as_posix(), "somebody's room") for p in (folder / "program" / "projects").glob("*")]      # (the Demo room that ships is demo/)
    return out


# ---- the parts

def build_app(src, version):
    """Lightshaders.exe from the clean copy. The compiler writes the paths of its sources in the program: they are given other names."""
    home = Path(os.environ.get("CARGO_HOME") or Path.home() / ".cargo")
    flags = [f"--remap-path-prefix={src}=lightshaders", f"--remap-path-prefix={home}=cargo", "-Clink-arg=/PDBALTPATH:%_PDB%"]
    env = {**os.environ, "CARGO_TARGET_DIR": str(BUILD / "target"), "CARGO_ENCODED_RUSTFLAGS": "\x1f".join(flags),
           "PATH": f"{home / 'bin'}{os.pathsep}{os.environ['PATH']}"}
    run(["cargo", "build", "--release", "--locked"], cwd=src / "app", env=env)
    exe = BUILD / "target" / "release" / "Lightshaders.exe"
    if b"LIGHTSHADERS_HOOK_LOG" in exe.read_bytes():
        raise Stop("Lightshaders.exe was built with the tests' way in")
    return exe


def build_python(to, src):
    to.mkdir(parents=True)
    with zipfile.ZipFile(download(*PYTHON[:1], PYTHON[0].rsplit("/", 1)[1], PYTHON[1])) as z:
        z.extractall(to)
    # The only places it looks in: without this file it also takes what the registry says of another Python on the PC
    pth, = to.glob("python*._pth")
    pth.write_text(f"{pth.stem}.zip\n.\n..\\program\nimport site\n", encoding="utf-8")
    shutil.copyfile(src / "installer" / "sitecustomize.py", to / "sitecustomize.py")
    # (it runs before it can say where compiled files go, so its own comes along: one that Python never writes anew)
    py_compile.compile(str(to / "sitecustomize.py"), dfile="sitecustomize.py", doraise=True, invalidation_mode=py_compile.PycInvalidationMode.UNCHECKED_HASH)
    site = to / "Lib" / "site-packages"
    run([sys.executable, "-m", "pip", "--isolated", "--disable-pip-version-check", "install", "--quiet", "--no-deps", "--no-compile", "--require-hashes",
         "--only-binary", ":all:", "--target", site, "-r", src / "requirements.txt"])
    audio = site / "_sounddevice_data" / "portaudio-binaries"
    for p in list(audio.glob("libportaudio*")):        # (the others are for other computers, or have Steinberg's ASIO in them)
        if p.name != "libportaudio64bit.dll":
            p.unlink()
    if not (audio / "libportaudio64bit.dll").exists():
        raise Stop("sounddevice keeps PortAudio somewhere else now")
    shutil.rmtree(site / "bin", ignore_errors=True)    # (programs with this PC's paths in them)
    for p in list(site.rglob("__pycache__")):
        shutil.rmtree(p, ignore_errors=True)
    for p in site.glob("*.dist-info/direct_url.json"):
        p.unlink()


def art(to):
    """The picture on the installer's first and last page: the mark on the dark background. The page stretches it to its
    own proportions, which follow the letters' size: these are the ones at 125 to 200 %."""
    from PIL import Image

    sys.path.insert(0, str(ROOT / "tools"))
    import make_icons as icons
    w, h = 654, 1446
    page = Image.new("RGBA", (w, h), icons.DARK_BG)
    mark = icons.draw(w, 0.62, {"on": icons.DARK_ACCENT, "off": icons.DARK_OFF}, None)
    page.alpha_composite(mark, (0, (h - w) // 2))
    page.convert("RGB").save(to, "BMP")


def stage(src, files, version):
    to = BUILD / "stage"
    shutil.rmtree(to, ignore_errors=True)
    say("the program")
    write_program(to / "program", {**files, "version.txt": version.encode()})     # (paths.version: Settings > About)
    say("Python and its packages")
    build_python(to / "python", src)
    say("the app")
    shutil.copyfile(build_app(src, version), to / "Lightshaders.exe")
    (to / "licences").mkdir()
    shutil.copyfile(src / "app" / "THIRD-PARTY.txt", to / "licences" / "Lightshaders.exe.txt")
    shutil.copyfile(src / "THIRD-PARTY.md", to / "licences" / "THIRD-PARTY.md")
    shutil.copyfile(src / "THIRD-PARTY-TEXTS.txt", to / "licences" / "THIRD-PARTY-TEXTS.txt")
    shutil.copyfile(src / "LICENSE", to / "licences" / "Lightshaders (GPL).txt")
    shutil.copyfile(src / "app" / "icons" / "icon.ico", BUILD / "icon.ico")
    return to


def tree(folder):
    return {p.relative_to(folder).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest() for p in folder.rglob("*") if p.is_file()}


def unpack(setup, to):
    """The files of a finished installer, as it unpacks them itself. (NSIS takes everything after the = as the folder.)"""
    subprocess.run(f'"{setup}" /UNPACK={to}', check=True, stdin=subprocess.DEVNULL)


def look(folder, where):
    bad = private(folder)
    for name, what in bad[:40]:
        say(f"  {name}: {what}")
    if bad:
        raise Stop(f"{len(bad)} private things in {where}. Nothing was made.")


def check(path):
    if path.is_dir():
        return look(path, path)
    with tempfile.TemporaryDirectory(prefix="lightshaders-check-") as d:
        unpack(path, Path(d) / "x")
        look(Path(d) / "x", path)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--check", type=Path, help="look through a folder or a setup.exe, and make nothing")
    a = ap.parse_args()
    if a.check:
        check(a.check.resolve())
        return say("nothing private found")
    if sys.platform != "win32" or sys.version_info[:2] != (3, 14):
        raise Stop("needs Windows and Python 3.14, the one that is installed with Lightshaders")
    try:
        import PIL.Image  # noqa: F401                   (art() needs it at the very end)
    except ImportError:
        raise Stop("needs Pillow in this Python, for the installer's picture. In a venv: python -m pip install pillow") from None
    if git("status", "--porcelain"):
        raise Stop("not everything is committed: the installer is made from the last commit")
    commit = git("rev-parse", "--short", "HEAD")
    src = BUILD / "src"
    shutil.rmtree(src, ignore_errors=True)
    src.mkdir(parents=True)
    with tarfile.open(fileobj=io.BytesIO(git("archive", "--format=tar", "HEAD", binary=True))) as tar:
        tar.extractall(src, filter="data")
    version = re.search(r'^version = "(\d+\.\d+\.\d+)"', (src / "app" / "Cargo.toml").read_text(encoding="utf-8"), re.M)[1]
    say(f"Lightshaders {version} from {commit}")
    folder = stage(src, program_files(), version)
    look(folder, "what would be installed")
    webview = download(WEBVIEW, "webview2.exe")
    if not signed_by_microsoft(webview):
        webview.unlink()
        raise Stop("WebView2's installer isn't signed by Microsoft. It was thrown away.")
    nsis = download(*NSIS[:1], "nsis.zip", NSIS[1])
    shutil.rmtree(BUILD / "nsis-3.11", ignore_errors=True)
    with zipfile.ZipFile(nsis) as z:                     # (every time: what was unpacked before isn't checked by anybody)
        z.extractall(BUILD)
    if m := re.search("|".join(OURS + NOBODYS).encode(), (src / "installer" / "lightshaders.nsi").read_bytes(), re.I):
        raise Stop(f"the installer's own texts have {m[0].decode()} in them")
    art(BUILD / "side.bmp")
    OUT.mkdir(exist_ok=True)
    done = OUT / f"Lightshaders-{version}-setup.exe"
    done.unlink(missing_ok=True)
    setup = BUILD / "unchecked-setup.exe"                # (it gets its name when it has been looked through)
    say("the installer")
    run([BUILD / "nsis-3.11" / "makensis.exe", "/V2", "/WX", "/INPUTCHARSET", "UTF8", f"/DVERSION={version}", f"/DSIZE={sum(p.stat().st_size for p in folder.rglob('*') if p.is_file()) // 1024}", f"/DSTAGE={folder}", f"/DOUT={setup}",
         f"/DWEBVIEW={webview}", f"/DART={BUILD / 'side.bmp'}", src / "installer" / "lightshaders.nsi"])
    say("looking through it")
    with tempfile.TemporaryDirectory(prefix="lightshaders-check-") as d:
        unpack(setup, Path(d) / "x")
        if tree(Path(d) / "x") != tree(folder):
            raise Stop("what comes out of the installer isn't what went in")
        look(Path(d) / "x", "the finished installer")
    os.replace(setup, done)
    data = done.read_bytes()
    say(f"{done}\n{len(data) / 1e6:.1f} MB, SHA-256 {hashlib.sha256(data).hexdigest()}\nmade from {commit}")


if __name__ == "__main__":
    main()
