"""Where Lightshaders keeps what it writes, and whether this is the office's own installation.

ROOMLIGHTS_DATA names a folder for everything that is written: projects, devices, effects, media, state and logs. Without it
all of that is beside the program where it has always been so (the office, or a checkout of its repo): nothing there changes. A copy of
the program that was never run that way uses %LOCALAPPDATA%\\Lightshaders.

An installation with a folder of its own has no office in it: none of the office's lamps, addresses, light cube or song
service, and no project "office". It starts with the Demo room. A folder that already holds an office's files (devices.json
or mapping/, moved there) goes on being that office. MARK, written once in a new folder, says which it is.

No other module of the server is imported here (lights.pyw reads it too, and that one must start whatever is broken)."""

import json
import os
import shutil
from pathlib import Path

PROGRAM = Path(__file__).resolve().parent
ENV, MARK = "ROOMLIGHTS_DATA", "lightshaders.json"
FIRST = "demo"                                        # the project a new installation starts with
OFFICE_FILES = ("devices.json", "fx.json", "mapping")   # (not state.json: every installation writes one)


def data_folder(env=None, program=PROGRAM):
    """The folder for what is written. %LOCALAPPDATA% and the like are filled in here too: PowerShell passes them on as they are.
    A relative one is taken from the program's folder in the office and in a checkout. An installed program's own folder is
    replaced by every update, so there it is taken from the usual data folder, and one inside the program isn't used."""
    env = os.environ if env is None else env
    raw = os.path.expandvars((env.get(ENV) or "").strip().strip('"'))
    local = (env.get("LOCALAPPDATA") or "").strip()
    program = Path(program)
    usual = program
    checkout = (program / ".git").exists() and (program / "mapping").exists()      # (the public code has no mapping/: a clone of it is anybody's)
    if local and not checkout and not any((program / name).exists() for name in ("devices.json", "state.json")):
        usual = Path(local).resolve() / "Lightshaders"  # (never the office by accident, when nobody named a folder)
        if usual == program.resolve():
            usual = usual / "data"
    if not raw:
        return usual
    data = (usual / raw).resolve()
    if usual != program:
        here = program.resolve()
        mine = here.parent if (here.parent / "Lightshaders.exe").exists() else here      # (its Python lies beside it, and goes the same way)
        if data.is_relative_to(mine):
            return usual
    return data


def has_office(data, program=PROGRAM):
    """Is this the office's installation? (Beside the program, or a folder that an office's files were moved to.)"""
    data = Path(data)
    if data == Path(program):
        return True
    try:
        mark = json.loads((data / MARK).read_text(encoding="utf-8"))
        return isinstance(mark, dict) and mark.get("office") is True
    except FileNotFoundError:
        return any((data / name).exists() for name in OFFICE_FILES)
    except (OSError, ValueError, RecursionError):     # (there is a mark that can't be read: only a new installation has one)
        return False


def copy_demo(folder, pid=FIRST, name=None, program=PROGRAM):
    """The Demo room as projects/<pid>/ in the data folder: all of it or nothing. The copies can be written to, also when the
    program's own files can't. demo/ is the room as it ships (tools/make_demo.py). Nobody's own room: in a checkout projects/demo/
    is one that somebody may have changed."""
    ships = [p for p in (Path(program) / FIRST).iterdir() if p.is_file()]       # (FileNotFoundError before anything is made)
    folder, new = Path(folder), Path(folder) / f".new-{pid}-{os.getpid()}"      # (projects.Store clears a leftover)
    folder.mkdir(parents=True, exist_ok=True)
    shutil.rmtree(new, ignore_errors=True)
    new.mkdir()
    for p in ships:
        shutil.copyfile(p, new / p.name)
    settings = json.loads((new / "settings.json").read_text(encoding="utf-8"))
    settings["night"]["on"] = False                   # (never dark the first evening somebody tries it)
    (new / "settings.json").write_text(json.dumps(settings, ensure_ascii=False, indent=1), encoding="utf-8")
    if name:
        meta = json.loads((new / "project.json").read_text(encoding="utf-8"))
        (new / "project.json").write_text(json.dumps({**meta, "name": name}, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(new, folder / pid)
    return pid


def _write_new(path, value):
    """A file that isn't there yet, whole or not at all. Another start at the same moment may write the same one."""
    tmp = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    tmp.write_text(json.dumps(value), encoding="utf-8")
    try:
        os.replace(tmp, path)
    except OSError:
        tmp.unlink(missing_ok=True)
        if not path.exists():
            raise


def prepare(data, program=PROGRAM):
    """Make a new data folder ready: the Demo room, and it on the lights. Does nothing with one that is in use. The mark is
    written last, so a first start that was cut off is done again. Returns has_office."""
    data = Path(data)
    if has_office(data, program):
        return True
    if (data / MARK).exists():
        return False
    folder = data / "projects"
    if not (folder / FIRST).exists():
        try:
            copy_demo(folder, program=program)
        except OSError:
            if not (folder / FIRST).exists():         # (another start at the same moment may have been first: then it is there)
                raise
    if not (folder / "active.json").exists():
        _write_new(folder / "active.json", {"id": FIRST})
    _write_new(data / MARK, {"version": 1, "office": False})
    return False


def version(program=PROGRAM):
    """The installed program's version, or None in a checkout, which has none (tools/build_installer.py writes the file)."""
    try:
        return (Path(program) / "version.txt").read_text(encoding="ascii").strip()[:20] or None
    except (OSError, ValueError):
        return None


VERSION = version()
DATA = data_folder()
