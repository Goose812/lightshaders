"""
Lightshaders - the control site for the ceiling strips (see API.md).

    python server.py            then open http://<this pc>:8080 on any phone on the WiFi

Runs the light engine (engine.py) and serves web/ plus a small JSON API and a
WebSocket that pushes every change and a live preview to all open browsers.

If somebody puts the site on the internet (a tunnel), anyone out there may play
with the lights, but adding/removing controllers and changing settings only works
from the same network.
"""

import asyncio
import gzip
import hashlib
import ipaddress
import json
import math
import re
import secrets
import socket
import threading
import time
from urllib.parse import quote, urlsplit
from contextlib import asynccontextmanager
from pathlib import Path

import numpy as np
import uvicorn
from fastapi import Depends, FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

from engine import CUBE_MAC, Engine, log
import controls
import discovery
import film
import fixture_files
import fixture_view
import graph
import layers
import limits
import ledscan
import ledshader
import locate
import assistant
import mcp_guide
import mcp_server
import mcp_setup
import media
import midi_profiles
import netloop
import ours
import outputs
import playback
import programmer
import projection
import paths
import projects
import recording
import scenery
import scenes
import shelly
import sim
import songinfo
import timeline
from modes_base import make_look

# "cube": hear the room through the light cube's mic (WLED sound sync); or part of a mic name on this PC,
# e.g. "USB 2.0 Camera" (the old mic, in another room)
MIC_NAME = "cube"
PORT = 8080
WEB = Path(__file__).parent / "web"
TAILNET = ipaddress.ip_network("100.64.0.0/10")       # your own Tailscale devices count as local

engine: Engine = None


@asynccontextmanager
async def lifespan(app):
    global engine
    office = paths.prepare(paths.DATA)
    if paths.DATA != paths.PROGRAM:
        log(f"Data folder: {paths.DATA}")
    engine = Engine(MIC_NAME, ours.DEVICES if office else (), office)
    engine.desk = desk
    assist.warm()
    engine.start()
    presence = shelly.Bridge(engine.people, log)          # only connects when the project has a Shelly (sensors.json)
    presence.start()
    ip = socket.gethostbyname(socket.gethostname())
    log(f"Lightshaders is up: http://{socket.gethostname().lower()}.local:{PORT}  or  http://{ip}:{PORT}")
    log(f"LED scan page (phone, needs HTTPS for the camera): <funnel address>/scan.html?k={ledscan.TOKEN}")
    yield
    presence.stop()
    engine.shutdown()


app = FastAPI(title="Lightshaders", lifespan=lifespan,
              description="Start with the guide: GET /llms.txt (rules, making effects, connecting sensors).")
if ours.SITES and paths.has_office(paths.DATA):
    app.add_middleware(CORSMiddleware, allow_origins=ours.SITES, allow_methods=["GET"])
# Over the internet every byte counts: the site shrinks to about a third.
app.add_middleware(GZipMiddleware, minimum_size=800)


class NotInAFrame:
    """Another website can't show Lightshaders inside its own page, where a disguised click would press our buttons (or type
    in the assistant's terminal)."""
    HEADERS = [(b"content-security-policy", b"frame-ancestors 'self'"), (b"x-frame-options", b"SAMEORIGIN")]

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        async def send_(msg):
            if msg["type"] == "http.response.start":
                msg = {**msg, "headers": [*msg.get("headers", ()), *self.HEADERS]}
            await send(msg)
        await self.app(scope, receive, send_)


app.add_middleware(NotInAFrame)


class CachedStatic(StaticFiles):
    """Browsers check back every visit (a cheap 304 when nothing changed), so a new version of the
    site shows up at once instead of after a 5-minute cache."""

    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        if path.endswith((".js", ".mjs", ".wasm", ".task", ".css", ".svg", ".html", ".png", ".webmanifest")) or path in ("", "."):   # (.mjs ..: hands; .png, .webmanifest: the app icons)
            response.headers["Cache-Control"] = "no-cache"
        return response


def is_remote(conn):
    """Came in from the internet (Tailscale Funnel or a Cloudflare tunnel). Those proxies run on
    this PC and send X-Forwarded-For, which uvicorn trusts from localhost and turns into the
    visitor's real address - so anyone not on a private network is remote."""
    if "cf-connecting-ip" in conn.headers or "tailscale-funnel-request" in conn.headers:
        return True
    try:
        ip = ipaddress.ip_address(conn.client.host)
    except (AttributeError, ValueError):
        return True
    return not (ip.is_private or ip.is_loopback or ip.is_link_local or ip in TAILNET)


def is_foreign(conn):
    """Sent by another website open in a browser here (its Origin names another host). Browsers send those without
    asking as long as the body is plain text. Scripts and the Kinect sender have no Origin."""
    origin = conn.headers.get("origin")
    if origin is None:
        return False
    try:
        return urlsplit(origin).hostname != urlsplit("//" + conn.headers.get("host", "")).hostname
    except ValueError:
        return True


def local_only(request):
    if is_remote(request):
        raise HTTPException(403, "Only from the same network as Lightshaders")
    if is_foreign(request):
        raise HTTPException(403, "Only from Lightshaders' own pages, not from another website")


def address():
    """How others on the network reach this Lightshaders."""
    return f"http://{socket.gethostname().lower()}.local:{PORT}"


def state_for(conn):
    state, remote = engine.state(), is_remote(conn) or is_foreign(conn)      # (another website's page reads no more than the internet)
    if not remote:
        state["programmer"] = desk.brief()
        state["assistant"] = {**assist.state(), "terminal": TERMINAL.status()}
    state.update({k + "_rev": dict(v) for k, v in _SAVED.items()})
    if remote:                                            # (the addresses of the network stay in the office)
        state.pop("projection_live", None)                # (and what the projectors show)
        for k in ("devices", "discovered"):
            state[k] = [{**{f: v for f, v in d.items() if f != "ip"}, **({"here": True} if str(d.get("ip")).startswith("127.") else {})}
                        for d in state.get(k) or []]
        if state.get("cube"):
            state["cube"] = {f: v for f, v in state["cube"].items() if f != "ip"}
    home = engine.store.office                            # (the office's address is known outside already: its guide has it)
    state["install"] = {"office": home, "songs": songinfo.ON, "address": address() if home or not remote else None,
                        **({"version": paths.VERSION} if paths.VERSION else {})}
    return {**state, "client": {"remote": remote}}


def _do(request, fn, *args, **kw):
    try:
        fn(*args, **kw)
    except graph.GraphError as e:                         # a node graph that doesn't hold together
        raise HTTPException(400, {"message": str(e), "errors": e.errors})
    except KeyError as e:
        raise HTTPException(404, f"unknown {e}")
    except (TypeError, ValueError) as e:
        raise HTTPException(400, str(e))
    except AttributeError as e:                            # (a number where text belongs)
        log(f"! {request.url.path}: {e!r}")
        raise HTTPException(400, "One of the values isn't of the right kind.")
    except PermissionError as e:
        log(f"! {request.url.path}: {e!r}")
        raise HTTPException(503, "Another program holds a file open. Try again in a moment.")
    return state_for(request)


async def _json(request: Request):
    """The JSON object of a request ({} without one), strictly: NaN or broken text in a name would be saved, and /api/state,
    which every page lives on, couldn't be sent any more. A body that doesn't say it is JSON is refused:
    another website open in a browser here can send one without a type, or as text, and the browser doesn't ask us first."""
    kind = (request.headers.get("content-type") or "").partition(";")[0].strip().lower()
    body = await _body(request, 4 << 20)
    if body and kind != "application/json" and not (kind.startswith("application/") and kind.endswith("+json")):
        raise HTTPException(400, "Send it as JSON (Content-Type: application/json).")
    if not isinstance(body.get("by"), (str, type(None))):
        raise HTTPException(400, "by must be text.")
    return body


async def _json_sent(request: Request):
    """_json where nothing at all isn't an answer: an empty request set the brightness to 80 % or saved an effect without a name."""
    body = await _json(request)
    if not body and request.headers.get("content-length", "0") == "0" and "transfer-encoding" not in request.headers:
        raise HTTPException(400, "Nothing was sent: send a JSON object.")
    return body


def _number(v, what):
    try:
        v = float(v)
    except (TypeError, ValueError, OverflowError):
        v = math.nan
    if not math.isfinite(v):
        raise HTTPException(400, f"{what} must be a number.")
    return v


@app.get("/api/state")
def get_state(request: Request):
    return state_for(request)


@app.post("/api/mode")
def post_mode(request: Request, body: dict = Depends(_json_sent)):
    """{"mode", "resume"?: true}: with resume, and the lights turned off during a show on the Timeline, that show goes on from its
    cue instead (Turn on, in the page and in the app). Not from the internet, where shows can't be started."""
    turn_on = body.get("resume") is True and not is_remote(request)
    return _do(request, engine.turn_on if turn_on else engine.set_mode, body.get("mode"), by=body.get("by"))


@app.post("/api/manual")
def post_manual(request: Request, body: dict = Depends(_json_sent)):
    _live_video_is_local(request, body.get("graph"))
    kw = {k: body[k] for k in ("scene", "colors", "speed", "energy", "audio", "source", "name", "graph") if k in body}
    return _do(request, engine.set_manual, by=body.get("by"), **kw)


@app.post("/api/brightness")
def post_brightness(request: Request, body: dict = Depends(_json_sent)):
    return _do(request, engine.set_brightness, _number(body.get("value", 80), "value"), by=body.get("by"))


@app.post("/api/fx")
def post_fx(request: Request, body: dict = Depends(_json_sent)):
    """Create or update an FX from the FX maker (body: name, scene, source, colors, speed, energy,
    audio, genres, pool, and id to update one of yours). Returns the state plus saved_id (the FX's id)."""
    saved = {}
    _live_video_is_local(request, body.get("graph"))

    def save(data, by=None):
        saved["fx"] = engine.save_fx(data, by=by)

    state = _do(request, save, body, by=body.get("by"))
    return {**state, "saved_id": saved["fx"]["id"]}


@app.delete("/api/fx/{fid}")
def delete_fx(request: Request, fid: str, by: str = "", force: str = ""):
    """Delete one of the library's own effects. If shows of the project on the lights use it, a 409 names
    them ({"detail": {"message", "shows": [{"id", "name"}]}}); ?force=true deletes it anyway (their clips
    show "Missing effect" and render dark)."""
    try:
        return _do(request, engine.delete_fx, fid, by=by, force=force.lower() in ("1", "true", "yes"))
    except timeline.InUse as e:
        names = ", ".join(f"“{s['name']}”" for s in e.shows)
        raise HTTPException(409, {"message": f"The show{'s' if len(e.shows) > 1 else ''} {names} "
                                             f"use{'' if len(e.shows) > 1 else 's'} this effect.", "shows": e.shows})


@app.get("/api/fx/{fid}/usage")
def fx_usage(request: Request, fid: str):
    """{"effect", "shows": [{"project", "id", "name"}]}: the shows that would make DELETE /api/fx/{fid} answer
    409 (those of the project on the lights with a clip of it; none for a built-in effect), so the Library
    can ask once. Read-only and cheap (the store keeps the shows cached); 404 for an unknown effect."""
    local_only(request)
    try:
        return {"effect": fid, "shows": engine.fx_usage(fid)}
    except KeyError:
        raise HTTPException(404, "No such effect.")
    except (projects.ProjectError, OSError):
        return {"effect": fid, "shows": []}


@app.post("/api/fx/{fid}/play")
def play_fx(request: Request, fid: str, body: dict = Depends(_json)):
    return _do(request, engine.play_fx, fid, by=(body or {}).get("by"))


@app.post("/api/fx/{fid}/pool")
def pool_fx(request: Request, fid: str, body: dict = Depends(_json_sent)):
    return _do(request, engine.set_fx_pool, fid, bool(body.get("on", True)), by=body.get("by"))


@app.post("/api/night/light")
def night_light(request: Request, body: dict = Depends(_json)):
    """Light up during the night window anyway: {"minutes": 60} (0 = dark again)."""
    return _do(request, engine.night_light, _number(body.get("minutes", 60), "minutes"), by=(body or {}).get("by"))


@app.post("/api/calm")
def post_calm(request: Request, body: dict = Depends(_json_sent)):
    """{"on": bool}: the Calm of the project on the lights. Inside one of its time windows it holds until the window ends."""
    on = body.get("on", True)
    if not isinstance(on, (bool, int)) or isinstance(on, float):
        raise HTTPException(400, "on must be true or false.")
    return _do(request, engine.set_calm, bool(on), by=body.get("by"))


# ---------------------------------------------------------- Calm per project (phase 10, docs/projects.md "Calm") ----
@app.get("/api/projects/{pid}/calm")
def get_project_calm(request: Request, pid: str):
    """{"project", "calm": {"on", "times"}, "now": the value a preview of it uses now}."""
    local_only(request)
    if not engine.store.exists(pid):
        raise HTTPException(404, "No such project.")
    try:
        return {"project": pid, "calm": engine.calm_conf(pid), "now": engine.calm_for(pid)}
    except projects.ProjectError as e:
        raise HTTPException(400, str(e))


@app.put("/api/projects/{pid}/calm")
async def put_project_calm(request: Request, pid: str):
    """{"on": bool, "times": [{"from": "HH:MM", "to": "HH:MM", "on": bool}] (at most 4), "by"}: when a project's Calm is
    on (Setup). The office's goes into state.json, another project's into its settings.json."""
    local_only(request)
    body = await _body(request)
    if not engine.store.exists(pid):
        raise HTTPException(404, "No such project.")
    if not any(k in body for k in ("on", "times")):
        raise HTTPException(400, "Send on, times or both.")
    calm = {**engine.calm_conf(pid), **{k: body[k] for k in ("on", "times") if k in body}}   # (what isn't sent stays)
    try:
        conf = await run_in_threadpool(engine.set_calm_settings, pid, calm, body.get("by"))
    except projects.ProjectError as e:
        raise HTTPException(400, str(e))
    return {"project": pid, "calm": conf, "now": engine.calm_for(pid)}


# ------------------------------------- the strobe limit and the delays of a project (docs/projects.md; projects.OWN_SETTINGS) ----
def _own_setting(pid, key):
    if not engine.store.exists(pid):
        raise HTTPException(404, "No such project.")
    try:
        return {"project": pid, key: engine.own_setting(pid, key)}
    except projects.ProjectError as e:
        raise HTTPException(400, str(e))


async def _put_own_setting(request, pid, key, fields):
    local_only(request)
    body = await _body(request)
    if not engine.store.exists(pid):
        raise HTTPException(404, "No such project.")
    if not any(k in body for k in fields):
        raise HTTPException(400, f"Send {fields[0]}, {fields[1]} or both.")
    value = {**_proj(engine.own_setting, pid, key), **{k: body[k] for k in fields if k in body}}   # (what isn't sent stays)
    conf = await run_in_threadpool(_proj, engine.set_own_setting, pid, key, value, body.get("by"))
    return {"project": pid, key: conf}


@app.get("/api/projects/{pid}/strobe-limit")
def get_strobe_limit(request: Request, pid: str):
    """{"project", "strobe_limit": {"on", "per_second"}}: the most flashes a second that reach the lights."""
    local_only(request)
    return _own_setting(pid, "strobe_limit")


@app.put("/api/projects/{pid}/strobe-limit")
async def put_strobe_limit(request: Request, pid: str):
    """{"on": bool, "per_second": 1..10, "by"}: works from the next frame on."""
    return await _put_own_setting(request, pid, "strobe_limit", ("on", "per_second"))


@app.get("/api/projects/{pid}/delays")
def get_delays(request: Request, pid: str):
    """{"project", "delays": {"sound_ms", "light_ms"}}: how late the sound and the light of its venue are."""
    local_only(request)
    return _own_setting(pid, "delays")


@app.put("/api/projects/{pid}/delays")
async def put_delays(request: Request, pid: str):
    """{"sound_ms": -500..1000, "light_ms": -500..1000, "by"}."""
    return await _put_own_setting(request, pid, "delays", ("sound_ms", "light_ms"))


@app.get("/api/delays/clock")
def get_delays_clock(request: Request):
    """{"now": this computer's clock, epoch seconds}: the page works out how far its own clock is from it."""
    local_only(request)
    return {"now": time.time()}


@app.post("/api/delays/test")
async def post_delays_test(request: Request):
    """{"project", "on": bool, "by"}: the lights of the project on the lights flash, for the page to be tapped along with.
    -> {"now", "test": {"project", "t0": the first flash, epoch s, "beat": s, "until"} or null}. 409 with the reason when
    they can't."""
    local_only(request)
    body = await _body(request)
    on, pid, by = body.get("on", True), body.get("project"), body.get("by")
    if not isinstance(on, bool):
        raise HTTPException(400, "on must be true or false.")
    by = by[:40] if isinstance(by, str) else None
    if not on:
        await run_in_threadpool(engine.stop_delay_test, by)
        return {"now": time.time(), "test": None}
    if not isinstance(pid, str) or not engine.store.exists(pid):
        raise HTTPException(404 if isinstance(pid, str) else 400, "No such project." if isinstance(pid, str) else "Say which project: {\"project\": id}.")
    test = await run_in_threadpool(_layers_call, engine.start_delay_test, pid, by)
    return {"now": time.time(), "test": test}


# -------------------------------------------------------------------- tap tempo (tap.py; docs/inputs.md "Tap tempo") ----
TAP_LATE, TAP_EARLY = 30.0, 1.0                       # s: how old a tap may be, and how far ahead of this clock the page's sum may put it


@app.get("/api/tap")
def get_tap(request: Request):
    """{"now": this computer's clock, "tap": {"bpm", "taps", "half", "double", "again"}} (tap.Tap.live)."""
    local_only(request)
    return {"now": time.time(), "tap": engine.tap.live()}


@app.post("/api/tap")
async def post_tap(request: Request):
    """{"do": "tap" | "half" | "double" | "listen", "at": when it was tapped, epoch s on this computer's clock (GET /api/tap, "now";
    without it: now), "by"}. -> as GET. 409: there is no tempo to halve, or it would be out of range."""
    arrived = time.time()
    local_only(request)
    body = await _body(request, 4096)
    do, at = body.get("do", "tap"), body.get("at")
    if do not in ("tap", "half", "double", "listen"):
        raise HTTPException(400, "do must be tap, half, double or listen.")
    if at is not None:
        if isinstance(at, bool) or not isinstance(at, (int, float)):
            raise HTTPException(400, "at must be a number: seconds, on the clock that GET /api/tap answers with.")
        at = _number(at, "at")
        if not -TAP_LATE <= at - arrived <= TAP_EARLY:
            raise HTTPException(400, "at is too far from this computer's clock: ask GET /api/tap for it and work out the difference.")
    try:
        out = await run_in_threadpool(engine.tap_action, "tap" if do == "tap" else "tap_" + do, arrived if at is None else at, _by(request, body))
    except ValueError as e:
        raise HTTPException(409, str(e))
    return {"now": time.time(), "tap": out}


@app.post("/api/music/colors")
def post_music_colors(request: Request, body: dict = Depends(_json_sent)):
    """Music sync's "My own colours": {"on": true, "colors": ["#ff1a1a", ...]} (1-5), either or both."""
    return _do(request, engine.set_music_colors, on=body.get("on"), colors=body.get("colors"), by=body.get("by"))


@app.post("/api/presets")
def post_preset(request: Request, body: dict = Depends(_json_sent)):
    return _do(request, engine.save_preset, body.get("name"), body.get("emoji"), by=body.get("by"))


@app.post("/api/presets/{pid}/apply")
def apply_preset(request: Request, pid: str, body: dict = Depends(_json)):
    return _do(request, engine.apply_preset, pid, by=(body or {}).get("by"))


@app.delete("/api/presets/{pid}")
def delete_preset(request: Request, pid: str, by: str = None):
    return _do(request, engine.delete_preset, pid, by=by)


@app.post("/api/settings")
def post_settings(request: Request, body: dict = Depends(_json_sent)):
    local_only(request)
    kw = {k: body[k] for k in ("location", "price_area", "night") if k in body}
    return _do(request, engine.set_settings, by=body.get("by"), **kw)


@app.post("/api/devices/scan")
def scan_devices(request: Request, body: dict = Depends(_json)):
    local_only(request)
    return _do(request, engine.scan_devices, by=(body or {}).get("by"))


@app.post("/api/devices/{mac}/{action}")
def device_action(request: Request, mac: str, action: str, body: dict = Depends(_json)):
    local_only(request)
    fn = {"adopt": engine.adopt_device, "forget": engine.forget_device,
          "identify": engine.identify_device}.get(action)
    if fn is None:
        raise HTTPException(404, f"unknown action {action}")
    return _do(request, fn, mac.lower().replace(":", ""), by=(body or {}).get("by"))


# ------------------------------------------------------------- projects ----
# One room or venue each (projects.py, docs/projects.md). The office is the default. The project you look
# at in Setup can be another one than the project on the lights: its preview runs in the simulator
# (sim.py) and never touches the lights. Putting a project on the lights is POST /api/projects/active.
# All of it is local only: the internet gets a 403.
_PROJ_CACHE = {}                                       # pid -> (file stamps, positions)


async def _body(request, limit=256 * 1024, too_big=None):
    """The request's JSON object, or a 400 with a readable message (never FastAPI's 422 or a 500). A big body
    (over 64 kB: a show, a projection setup) is parsed off the event loop, right after a live frame. too_big: the
    message for a body over limit, if not the general one."""
    raw = await _raw(request, limit, too_big)
    if len(raw) > 64 * 1024:
        return await run_in_threadpool(_parse_body, raw)
    return _parse_body(raw)


def _parse_body(raw):
    if len(raw) > 64 * 1024:
        timeline.between_frames()                    # (a big body is parsed in one go: right after a live frame)
    try:
        data = projects.loads(raw.decode("utf-8-sig") or "{}")      # strict: no NaN, no broken text
    except (ValueError, UnicodeDecodeError, RecursionError):        # (ProjectError is a ValueError)
        raise HTTPException(400, "The request isn't valid JSON.")
    if not isinstance(data, dict):
        raise HTTPException(400, "The request must be a JSON object.")
    return data


async def _raw(request, limit, too_big=None):
    size = request.headers.get("content-length")
    if size and size.isdigit() and int(size) > limit:
        raise HTTPException(400, too_big or (f"Too big (at most {limit // 1024} kB)." if limit < 1 << 20
                                             else f"The file is too big (at most {limit >> 20} MB)."))
    out = bytearray()
    async for chunk in request.stream():
        out += chunk
        if len(out) > limit:
            raise HTTPException(400, too_big or ("The file is too big." if limit >= 1 << 20 else "Too big."))
    return bytes(out)


def _proj(fn, *args, **kw):
    try:
        return fn(*args, **kw)
    except (projects.InUse, projects.Changed) as e:    # (a universe with fixtures in it; somebody else was first)
        raise HTTPException(409, str(e))
    except projects.NotFound as e:                     # (a universe that isn't there)
        raise HTTPException(404, str(e))
    except projects.ProjectError as e:
        raise HTTPException(404 if str(e) == "No such project." else 400, str(e))
    except KeyError:                                   # (deleted between the check and the switch)
        raise HTTPException(404, "No such project.")
    except OSError:                                    # a file held open for a moment (Windows)
        raise HTTPException(409, "A project file is busy; try again in a moment.")


def _stamp(path):
    try:
        st = path.stat()
        return st.st_mtime_ns, st.st_size
    except OSError:
        return None


def _proj_positions(pid):
    """(everything the project holds, where its strips' LEDs are), cached until one of its files changes."""
    if not engine.store.exists(pid):
        raise HTTPException(404, "No such project.")
    paths = _proj(engine.store.paths, pid)
    stamp = tuple(_stamp(p) for k, p in sorted(paths.items()) if k not in ("shows", "looks"))   # (engine.store.shows, .looks)
    hit = _PROJ_CACHE.get(pid)
    if hit and hit[0] == stamp:
        return hit[1]
    was, never = projects.unread(paths), _proj(engine.store.never_read, pid)
    data = _proj(engine.store.read, pid)
    data["_unread"] = projects.unread(paths) != was   # (a file another program holds open: not remembered, read again)
    data["_never"] = ([p for p in engine.store.never_read(pid) if p in never] or never or [None])[0] if data["_unread"] else None
    data.pop("shows", None)                         # (saved often: read from the store's own cache instead)
    data.pop("looks", None)
    pos = projects.positions(data["devices"], data["layout"])
    try:
        data["groups"] = projects.clean_groups(data.get("groups"))
    except projects.ProjectError:
        data["groups"] = []                         # a hand-broken groups file: shown as none, not a 500
    data["_masks"] = projects.group_masks(data["devices"], data["groups"])
    if data["_unread"]:
        return data, pos
    if len(_PROJ_CACHE) > 16:
        _PROJ_CACHE.clear()
    _PROJ_CACHE[pid] = (stamp, (data, pos))
    return data, pos


def _projects_payload():
    return {"projects": _proj(engine.store.list), "on_lights": engine.project}


@app.get("/api/projects")
def list_projects(request: Request):
    local_only(request)
    return _projects_payload()


@app.post("/api/projects")
async def new_project(request: Request):
    """{"name"} -> a new empty project; {"name"?, "from": id} -> a copy of that project; {"name"?, "demo": true} -> a new Demo room, as it ships."""
    local_only(request)
    body = await _body(request)
    src = body.get("from")
    if body.get("demo") is True:
        pid = await run_in_threadpool(_proj, engine.store.new_demo, body.get("name"))
    elif src is not None:
        pid = await run_in_threadpool(_proj, engine.store.duplicate, src, body.get("name"))
    else:
        pid = await run_in_threadpool(_proj, engine.store.create, body.get("name"))
    return {**_projects_payload(), "id": pid}


@app.post("/api/projects/import")
async def import_project(request: Request, name: str = None):
    """The body is a .roomlights file (as exported). Always makes a new project."""
    local_only(request)
    raw = await _raw(request, projects.MAX_IMPORT)
    report = {}
    pid = await run_in_threadpool(_proj, engine.store.import_file, raw, name or None, report)
    have = set(engine.media.items)                     # (the projection's media files: the ones to upload here again)
    media_files = report.get("media") or []
    return {**_projects_payload(), "id": pid, "media": media_files,
            "media_missing": [m for m in media_files if m["id"] not in have], "notes": report.get("notes") or []}


@app.post("/api/projects/active")
async def put_on_lights(request: Request):
    """{"id", "confirm": true}: run that project on the lights (the office: back to normal)."""
    local_only(request)
    body = await _body(request)
    if body.get("confirm") is not True:
        raise HTTPException(400, "Putting a project on the lights needs \"confirm\": true.")
    pid = body.get("id")
    if not isinstance(pid, str) or not engine.store.exists(pid):
        raise HTTPException(404, "No such project.")
    await run_in_threadpool(_proj, engine.switch_project, pid, by=body.get("by"))     # rebuilds the show: off the event loop
    return {**state_for(request), **_projects_payload()}


@app.get("/api/projects/{pid}")
def get_project(request: Request, pid: str):
    """One project: its summary, devices, settings and effects (without the LED positions: /layout)."""
    local_only(request)
    rev = _proj(engine.store.layout_rev, pid)          # (before the data, as patch_rev in _fixtures_payload)
    data, _ = _proj_positions(pid)
    summary = _proj(engine.store.summary, pid, engine.project)
    effects = [{"id": f.get("id"), "name": f.get("name"), "scene": f.get("scene"), "kind": f.get("kind", "music")}
               for f in data["fx"].get("custom", []) if isinstance(f, dict)]
    return {**summary, "devices": [_device_view(d) for d in data["devices"]], "settings": data["settings"], "effects": effects,
            "about": (data.get("extra") or {}).get("about"), "about_sv": (data.get("extra") or {}).get("about_sv"),
            "universes": {"used": outputs.count_universes(data["devices"], data.get("universes") or ()),
                          "max": outputs.MAX_UNIVERSES},
            "on_lights": pid == engine.project, "layout_rev": rev}


def _device_view(d):
    """A device for the site: an Art-Net or sACN controller with the universes it uses; a fixture with its width (its
    universe is an id: "universes" null). A fixture of one of the project's own profiles ("c-…") comes without its
    channels, as devices.json stores it (GET .../fixtures has the profile's): 512 fixtures of a 32 kB profile are no
    16 MB reply."""
    if not projects.is_network(d):
        return d
    if outputs.is_fixture(d):
        fx = d.get("fixture")
        mine = {**d, "fixture": {k: v for k, v in fx.items() if k != "channels"}} \
            if isinstance(fx, dict) and str(fx.get("profile")).startswith("c-") else d
        try:
            return {**mine, "universes": None, "width": outputs.width(outputs.clean_network(d, d.get("name") or d["mac"],
                                                                                          d["strips"]))}
        except (projects.ProjectError, TypeError, KeyError, ValueError):     # (devices.json changed by hand)
            return {**mine, "universes": None}
    try:
        net = outputs.clean_network(d, d.get("name") or d["mac"], d["strips"])
        return {**d, **net, "universes": outputs.universe_range(net, sum(d["strips"])), "width": outputs.width(net)}
    except (projects.ProjectError, TypeError, KeyError, ValueError):     # (devices.json changed by hand)
        return {**d, "universes": None}


@app.patch("/api/projects/{pid}")
async def rename_project(request: Request, pid: str):
    local_only(request)
    body = await _body(request)
    await run_in_threadpool(_proj, engine.store.rename, pid, body.get("name"))
    engine.project_renamed(pid, engine.store.meta(pid)["name"])
    return _projects_payload()


@app.delete("/api/projects/{pid}")
def delete_project(request: Request, pid: str):
    local_only(request)
    _proj(engine.store.delete, pid)
    _PROJ_CACHE.pop(pid, None)
    _LAYOUT_JSON.pop(pid, None)
    desk.forget(pid)
    engine.projection.forget(pid)                      # (its surfaces' live state and windows)
    engine.show_project_deleted(pid)                  # (its stopped show leaves live.show)
    return _projects_payload()


@app.get("/api/projects/{pid}/export")
def export_project(request: Request, pid: str):
    from fastapi.responses import JSONResponse
    local_only(request)
    doc = _proj(engine.store.export, pid)
    fname = (projects.slug(doc["name"]) or "project") + ".roomlights"
    return JSONResponse(doc, headers={"Content-Disposition": f'attachment; filename="{fname}"'})


@app.get("/api/projects/{pid}/layout")
def project_layout(request: Request, pid: str):
    """Like /api/layout, for any project: strips without a mapping get a straight line of their own."""
    local_only(request)
    return _layout_answer(pid)


def _adjust_of(t):
    """A scanned tube's adjust as the server applies it (xyz is already adjusted), or None."""
    if not t or t.get("shape") is not None or t.get("adjust") is None:
        return None
    import shapes
    try:
        return shapes.clean_adjust(t["adjust"])
    except shapes.ShapeError:
        return None                                 # (a hand-broken one is left out of the positions too)


_LAYOUT_JSON, _LAYOUT_LOCK = {}, threading.Lock()      # pid -> (the project as read, its layout answer in bytes)


def _layout_answer(pid):
    """GET .../layout: built once for a state of the project. Every open 3D view asks for it when layout_rev moves, and
    with hundreds of fixtures each build takes the lights' loop some 50 ms of CPU: the others wait for the first one's."""
    with _LAYOUT_LOCK:
        data, pos = _proj_positions(pid)
        hit = _LAYOUT_JSON.get(pid)
        if hit is None or hit[0] is not data:          # (_proj_positions gives the same object until a file changes)
            if len(_LAYOUT_JSON) >= 4:
                _LAYOUT_JSON.clear()
            hit = _LAYOUT_JSON[pid] = (data, JSONResponse(_layout_payload(data, pos)).body)     # (plain JSON already)
    return Response(hit[1], media_type="application/json")


def _layout_payload(data, pos):
    """Every strip in show order with where its LEDs hang; for Setup also which device it is, its drawn
    shape (or "scanned": positions without a shape) and whether it is mapped at all, plus the groups."""
    names = [(d["mac"], d.get("name") or d["mac"], j + 1, bool(d.get("virtual"))) for d in data["devices"]
             for j in range(len(d["strips"]))]
    views = _fixture_views(data)                       # (a DMX fixture of one cell: how it is drawn and hangs)
    lay = data["layout"]
    tubes = projects.match_tubes(data["devices"], lay)
    try:
        room = projects.clean_layout({"room": lay.get("room"), "tubes": []}).get("room")     # phase 2's form too
    except (projects.ProjectError, TypeError, ValueError):
        room = None
    areas = limits.clean_areas(lay.get("limits"), lenient=True)
    things = scenery.clean(lay.get("scenery"))
    return {"beams": lay.get("beams"), "cube": lay.get("cube"), "room": room, **({"limits": areas} if areas else {}), **({"scenery": things} if things else {}),
            "groups": [{k: g[k] for k in ("id", "name", "color", "members")} for g in data.get("groups") or []],
            "tubes": [{"name": nm, "mac": mac, "output": out, "virtual": v, "n": len(p),
                       "mapped": t is not None, "shape": (t or {}).get("shape"), "adjust": _adjust_of(t),
                       "xyz": [round(float(c), 4) for c in p.reshape(-1)],
                       **({"fx": views[mac], "mount": _mount_of(t)} if mac in views else {})}
                      for (mac, nm, out, v), p, t in zip(names, pos, tubes)]}


def _fixture_views(data):
    """{device id: fixture_view.describe} of the project's DMX fixtures of one cell."""
    if not any(outputs.is_fixture(d) for d in data["devices"]):
        return {}
    profs = {p["id"]: p for p in data.get("fixtures") or []}
    of = lambda d: profs.get(d["fixture"].get("profile")) or {}
    views = {d["mac"]: fixture_view.describe(d, of(d).get("physical"), of(d).get("name")) for d in data["devices"]
             if outputs.is_fixture(d) and isinstance(d.get("fixture"), dict)}
    ids = {d["mac"]: d["fixture"].get("profile") for d in data["devices"] if d["mac"] in views}
    return {m: {**v, "profile": str(ids[m])} for m, v in views.items() if v is not None}


def _mount_of(t):
    try:
        return fixture_view.clean_mount((t or {}).get("mount"), "The tube") or {}
    except projects.ProjectError:
        return {}                                      # (changed by hand)


@app.post("/api/projects/{pid}/devices")
async def add_virtual_device(request: Request, pid: str):
    """{"name", "strips": [LEDs per strip, ...]} -> a virtual device (it sends to nothing). With "protocol":
    "artnet" | "sacn" (and "ip", "universe", "channel", "pixel", "footprint", "priority"): a pixel controller; with
    "fixture" (its profile), "universe" (a universe's id) and "channel" a DMX fixture (docs/outputs.md), in the office
    too. A fixture with "protocol", an address and a universe number (phases 9-13) goes to the universe with exactly
    that output, found or made."""
    local_only(request)
    body = await _body(request)
    net = body.get("protocol") is not None or body.get("fixture") is not None
    dev = await run_in_threadpool(_proj, engine.project_devices, pid,
                                  lambda st: st.add_network(pid, body) if net
                                  else st.add_virtual(pid, body.get("name"), body.get("strips")),
                                  by=body.get("by"), what=("added a DMX fixture" if body.get("fixture") is not None
                                                           else "added a pixel controller") if net else "added a virtual device")
    return {"device": _device_view(dev), **(await run_in_threadpool(get_project, request, pid))}


@app.delete("/api/projects/{pid}/devices/{dev}")
def remove_project_device(request: Request, pid: str, dev: str):
    local_only(request)
    _proj(engine.project_devices, pid, lambda st: st.remove_device(pid, dev), what="removed a device")
    return get_project(request, pid)


@app.patch("/api/projects/{pid}/devices/{dev}")
async def edit_project_device(request: Request, pid: str, dev: str):
    """{"name"?, "strips"?: [LEDs, ...] (not a WLED device's)}: rename or resize a device. An Art-Net or sACN
    controller also takes "protocol", "ip", "universe", "channel", "pixel", "footprint", "priority" and "fixture"
    (a DMX fixture's channel profile, in place of pixel and footprint; null: back to a pixel order). A fixture takes
    "universe" (a universe's id), "channel" and "fixture"; the fields of phases 9-13 move it to the universe with
    exactly that output."""
    local_only(request)
    body = await _body(request)
    fields = {k: body[k] for k in outputs.FIELDS if k in body}
    await run_in_threadpool(_proj, engine.project_devices, pid,
                            lambda st: st.update_device(pid, dev, body.get("name"), body.get("strips"), fields),
                            by=body.get("by"), what="changed a device")
    return await run_in_threadpool(get_project, request, pid)


@app.post("/api/projects/{pid}/devices/{dev}/move")
async def move_project_device(request: Request, pid: str, dev: str):
    """{"to": place}: the device's place in the show order (its mapping stays with it)."""
    local_only(request)
    body = await _body(request)
    await run_in_threadpool(_proj, engine.project_devices, pid,
                            lambda st: st.move_device(pid, dev, body.get("to")), by=body.get("by"),
                            what="moved a device")
    return await run_in_threadpool(get_project, request, pid)


_SCAN = {"at": 0.0, "found": {}, "lock": threading.Lock()}
SCAN_FRESH = 60                                     # s: "Add" uses what the last scan found


def _scan_network():
    """WLED controllers on the local network (read-only HTTP probes of the PC's own /24 networks, as Settings
    does), plus what the office's device registry has seen. The cube isn't a strip controller."""
    if not _SCAN["lock"].acquire(blocking=False):
        raise HTTPException(409, "A scan is running already; try again in a few seconds.")
    try:
        found = dict(discovery.scan())
        reg = engine.registry
        with reg.lock:
            seen = [dict(d) for d in reg.seen.values() if isinstance(d, dict)]
        for d in seen:                              # what the running registry saw (it may be on another subnet)
            if d.get("mac") and d.get("ip") and d["mac"] not in found and isinstance(d.get("strips"), list):
                found[d["mac"]] = d
        found.pop(CUBE_MAC, None)
        _SCAN.update(at=time.time(), found=found)
        return found
    finally:
        _SCAN["lock"].release()


@app.post("/api/projects/{pid}/devices/scan")
def scan_for_project(request: Request, pid: str):
    """Find WLED controllers on the network for Setup's "Find devices": {"found": [...]}. Changes nothing."""
    local_only(request)
    if not engine.store.exists(pid):
        raise HTTPException(404, "No such project.")
    found = _scan_network()
    have = {d["mac"] for d in _proj_positions(pid)[0]["devices"]}
    home = engine.store.office
    office = {d["mac"] for d in engine.store.read(projects.OFFICE)["devices"]} if home else ()
    return {"found": [{"mac": m, "name": d.get("name") or m, "ip": d.get("ip"), "strips": list(d.get("strips") or []),
                       "leds": sum(d.get("strips") or []), "in_project": m in have, **({"in_office": m in office} if home else {})}
                      for m, d in sorted(found.items(), key=lambda kv: str(kv[1].get("name") or kv[0]).lower())]}


@app.post("/api/projects/{pid}/devices/real")
async def add_real_device(request: Request, pid: str):
    """{"mac"}: add a controller the last scan found (its name, address and strips as it reported them)."""
    local_only(request)
    body = await _body(request)
    mac = body.get("mac")
    info = _SCAN["found"].get(mac) if isinstance(mac, str) and time.time() - _SCAN["at"] < SCAN_FRESH else None
    if info is None:
        raise HTTPException(400, "Look for devices on the network first (that one wasn't found just now).")
    dev = await run_in_threadpool(_proj, engine.project_devices, pid,
                                  lambda st: st.add_real(pid, {k: info.get(k) for k in ("mac", "name", "ip", "strips")}),
                                  by=body.get("by"), what=f"added {info.get('name') or mac}")
    return {"device": _device_view(dev), **(await run_in_threadpool(get_project, request, pid))}


@app.put("/api/projects/{pid}/layout")
async def save_project_layout(request: Request, pid: str):
    """{"tubes": [{"mac", "output", "shape"} | {"mac", "output", "xyz"}], "room"?}: the project's mapping."""
    local_only(request)
    body = await _body(request, projects.MAX_IMPORT)     # scanned tubes are sent back with their points
    before = await run_in_threadpool(_proj_positions, pid)
    await run_in_threadpool(_proj, engine.store.set_layout, pid, body)
    after = await run_in_threadpool(_proj_positions, pid)
    if len(before[1]) != len(after[1]) or any(not np.array_equal(a, b) for a, b in zip(before[1], after[1])):
        await run_in_threadpool(engine.room_changed, pid, "changed the mapping", body.get("by"))   # (unchanged: the show runs on)
    if pid == engine.project:
        await run_in_threadpool(engine.limits_changed)
    out = await run_in_threadpool(_layout_payload, *after)
    if pid == projects.OFFICE and isinstance(body, dict):   # the office, unlocked: the copy its first save kept
        out["backup"] = engine.store.office_backup(body.get("unlock"))
    return JSONResponse(out)


@app.get("/api/projects/{pid}/limits")
def get_limits(request: Request, pid: str):
    """{"areas": what is off limits for moving heads (limits.py), "height": the room's, m, "unknown": [{"mac", "name"}] of the heads
    whose place or mounting isn't known, "stuck": those that nothing can make dark, "wide": those whose zoom's width isn't known,
    "unread": how many areas in the file can't be read (then all its heads are dark), "low": how far below the ceiling the lowest fixture puts the floor, "heads": how many moving heads there are}."""
    local_only(request)
    return _limits_answer(pid)


def _limits_answer(pid):
    data, _pos = _proj_positions(pid)
    areas, height, unread = _proj(engine.store.areas, pid)
    room = desk.room(pid)[0]
    heads = [h for m in room.heads if (h := limits.head_of(room, m)) is not None]
    some = lambda which: [{"mac": h["mac"], "name": h["name"]} for h in heads if which(h)]
    return {"project": pid, "areas": areas, "unread": unread, "height": height, "low": limits.floor(room, height), "stuck": some(lambda h: not h["dims"]),
            "wide": some(lambda h: h["wide"]), "heads": len(heads), "live": pid == engine.project,
            "unknown": some(lambda h: h["fx"] is None or h["at"] is None)}


@app.put("/api/projects/{pid}/limits")
async def save_limits(request: Request, pid: str):
    """{"areas": [{"id", "name", "points": [[x, y], ...], "from", "to", "unplaced"?}], "was"?: the areas as they were read}: 409 if
    somebody else has changed them since."""
    local_only(request)
    body = await _body(request, 256 * 1024)
    if "areas" not in body:
        raise HTTPException(400, "Send the areas.")
    def go():
        _proj(engine.store.set_areas, pid, body["areas"], body.get("was"))
        if pid == engine.project:
            engine.limits_changed()
        engine._bump("changed what is off limits" if pid == engine.project else None, _by(request, body), save=False)
        return _limits_answer(pid)
    return await run_in_threadpool(go)


# Saves that don't overwrite somebody else's (docs/assistant.md): GET answers with a rev, PUT takes it back.
_SAVED = {"groups": {}, "shows": {}}                   # pid -> saves of its groups and shows (state's groups_rev, shows_rev)


def _saved(what, pid):
    _SAVED[what][pid] = _SAVED[what].get(pid, 0) + 1
    engine._bump(save=False)


def _wanted_rev(body):
    rev = body.get("rev")
    if rev is not None and not isinstance(rev, str):
        raise HTTPException(400, "rev must be the text GET answered with.")
    return rev


class _Newer(Exception):
    """Somebody saved since: what is there now."""

    def __init__(self, now):
        self.now = now


def _newer(e, key):
    return JSONResponse({"detail": "Somebody else has saved this since you opened it.", "rev": assistant.rev(e.now), key: e.now}, 409)


@app.get("/api/projects/{pid}/groups")
def get_project_groups(request: Request, pid: str):
    local_only(request)
    groups = _proj(engine.store.groups, pid)
    return {"project": pid, "groups": groups, "rev": assistant.rev(groups)}


@app.put("/api/projects/{pid}/groups")
async def save_project_groups(request: Request, pid: str):
    """{"groups": [{"id", "name", "color", "members": [{"mac", "output", "from"?, "to"?}]}], "rev"?}: 409 if they were saved
    since that rev."""
    local_only(request)
    body = await _body(request)
    if not isinstance(body, dict) or not isinstance(body.get("groups"), list):
        raise HTTPException(400, "Send {\"groups\": [...]}.")
    rev, before = _wanted_rev(body), (await run_in_threadpool(_proj_positions, pid))[0].get("groups")

    def save():
        with engine.store.lock:
            now = engine.store.groups(pid)
            if rev is not None and rev != assistant.rev(now):
                raise _Newer(now)
            engine.store.set_groups(pid, body["groups"])
            return engine.store.groups(pid)
    try:
        groups = await run_in_threadpool(_proj, save)
    except _Newer as e:
        return _newer(e, "groups")
    if groups != before:
        await run_in_threadpool(engine.room_changed, pid, "changed the groups", body.get("by"), True)
        _saved("groups", pid)
    return {"groups": groups, "rev": assistant.rev(groups)}


@app.get("/api/groups")
def live_groups(request: Request):
    """The groups of the project on the lights (the node studio's Group and Output nodes offer them)."""
    data, _ = _proj_positions(engine.project)
    return {"project": engine.project,
            "groups": [{"id": g["id"], "name": g["name"], "color": g["color"]} for g in data.get("groups") or []]}


@app.post("/api/projects/{pid}/frame")
async def project_frame(request: Request, pid: str):
    """{"fx": effect id, "client"} -> that effect on the project's own layout, simulated (read-only):
    {"tubes": [hex RGB, 120 samples per strip], "error"}."""
    local_only(request)
    body = await _body(request)
    return await run_in_threadpool(_project_frame, pid, body)


def _project_frame(pid, body):
    data, pos = _proj_positions(pid)
    fid = body.get("fx")
    pool = [f for f in data["fx"].get("custom", []) if isinstance(f, dict)] + engine.fx.builtins()
    fx = next((f for f in pool if f.get("id") == fid), None) if isinstance(fid, str) else None
    if fx is None:
        raise HTTPException(400, "No such effect in this project.")
    # the project on the lights reads the live control bus; another one its controls' defaults
    ctl = None if pid == engine.project else controls.defaults_snapshot(data.get("controls"))
    try:
        out = sim.frame(pid, pos, fx, _show_colors(), calm=engine.calm_for(pid), client=body.get("client"),
                        groups=data.get("_masks"), controls=ctl)
    except sim.SimError as e:
        raise HTTPException(400, str(e))
    except graph.GraphError as e:
        raise HTTPException(400, {"message": str(e), "errors": e.errors})
    return _with_locate(pid, data, out)


def _with_locate(pid, data, out):
    """A locate on the project's real lights shows in its simulated preview too (locate.py)."""
    loc, k = engine._locate_last, engine.locate_k
    if loc is None or k <= 0 or loc["project"] != pid or pid != engine.project or not out.get("tubes"):
        return out
    try:
        devs = data["devices"]
        strip, a, b, _n = locate.where(devs, loc["mac"], loc["output"], loc["from"], loc["to"])
        sizes = [int(n) for d in devs for n in d["strips"]]
        return {**out, "tubes": locate.overlay_samples(out["tubes"], sizes, strip, a, b, k, loc["light"])}
    except (ValueError, KeyError, TypeError):
        return out


# ------------------------------------------------------------- shows ----
# The Timeline (timeline.py, docs/timeline.md): shows per project (shows.json; the office's mapping/shows.json),
# a simulated preview of a draft show, and the transport of the show on the lights. All local only.
SHOW_BODY = timeline.MAX_BYTES + 64 * 1024


def _show_call(fn, *args, **kw):
    """A show operation: readable 400s (404 for a project or show that isn't there), never a 500."""
    try:
        return fn(*args, **kw)
    except projects.ProjectError as e:                    # (timeline.ShowError is one)
        raise HTTPException(404 if str(e) in ("No such project.", "No such show.") else 400, str(e))
    except KeyError:
        raise HTTPException(404, "No such project.")
    except OSError:
        raise HTTPException(409, "The shows file is busy; try again in a moment.")


def _show_library(data):
    """The effects a project's clips can use: its own and the built-ins."""
    return [f for f in data["fx"].get("custom", []) if isinstance(f, dict)] + engine.fx.builtins()


def _show_missing(data, show):
    lib = {f.get("id") for f in _show_library(data)}
    return timeline.missing(show, lib, {g["id"] for g in data.get("groups") or []})


def _by(request, body):
    by = body.get("by") if isinstance(body, dict) else None
    by = by if isinstance(by, str) else request.query_params.get("by")
    return by[:40] if isinstance(by, str) else None


@app.get("/api/projects/{pid}/shows")
def list_shows(request: Request, pid: str):
    """{"project", "shows": [summary], "effects": [{"id", "name", "colors", "scene", "builtin", "live_data"}],
    "groups": [{"id", "name", "color"}]}: the shows, and what their clips and tracks can use."""
    local_only(request)
    data, _ = _proj_positions(pid)
    shows = _show_call(engine.store.shows, pid)
    return {"project": pid, "shows": [timeline.summary(s) for s in shows],
            "effects": [{"id": f.get("id"), "name": f.get("name"), "colors": list(f.get("colors") or []),
                         "scene": f.get("scene"), "builtin": bool(f.get("builtin")),
                         "live_data": f.get("kind") == "ambient"} for f in _show_library(data)],
            "groups": [{"id": g["id"], "name": g["name"], "color": g["color"]} for g in data.get("groups") or []]}


@app.post("/api/projects/{pid}/shows")
async def new_show(request: Request, pid: str):
    """{"name"} -> a new show (300 s, one whole-room track); {"duplicate": sid, "name"?} -> a copy."""
    local_only(request)
    body = await _body(request)
    if not engine.store.exists(pid):
        raise HTTPException(404, "No such project.")
    if body.get("duplicate") is not None:
        show = await run_in_threadpool(_show_call, engine.store.duplicate_show, pid, body.get("duplicate"),
                                       body.get("name"))
    else:
        show = await run_in_threadpool(_show_call, engine.store.new_show, pid, body.get("name"))
    _saved("shows", pid)
    return {"show": show, "rev": assistant.rev(show)}


@app.post("/api/projects/{pid}/shows/frame")
async def show_frame(request: Request, pid: str):
    """{"show": draft, "t": seconds, "client", "solo"?: [track ids], "from"?: {"t": seconds, "mix": 0..1}} ->
    the draft at time t on the project's room, simulated (read-only): {"tubes": [hex RGB, 120 samples per
    strip], "error", "t", "from", "busy"?}. "from": a cue's fade in one request, the show at from.t blended
    with t (mix = the weight of t); the response's "from" is the blend the frame shows ({"t", "mix"} or null). "busy": true is a dark stand-in while the preview's share of the CPU is spent.
    "heads": where its effects point the moving heads, as in the live feed (only once one has pointed them)."""
    local_only(request)
    body = await _body(request, SHOW_BODY)
    return await run_in_threadpool(_show_frame, pid, body)


_DRAFTS = {}                                          # hash of a draft as sent -> (clean show, its show_sig)
_DRAFTS_LOCK = threading.Lock()


def _draft(raw):
    """A draft show, cleaned, cached by its hash: the Timeline sends the same draft many times a second."""
    try:
        key = hashlib.blake2b(json.dumps(raw, ensure_ascii=False, separators=(",", ":")).encode(
            "utf-8", "surrogatepass"), digest_size=16).digest()
    except (TypeError, ValueError, RecursionError):
        key = None
    with _DRAFTS_LOCK:
        hit = _DRAFTS.get(key) if key is not None else None
    if hit is not None:
        return hit
    show = _show_call(timeline.clean_show, raw)
    out = (show, timeline.show_sig(show))
    if key is not None:
        with _DRAFTS_LOCK:
            while len(_DRAFTS) >= 8:
                _DRAFTS.pop(next(iter(_DRAFTS)), None)
            _DRAFTS[key] = out
    return out


_PREVIEW_PLANS = {}                                   # show_sig -> timeline.Plan of a draft (its projection track)


def _preview_projection(pid, show, ssig, t, pj):
    """A Timeline Preview frame with {"projection": {"drive": true, "playing": bool}} drives the project's output windows
    with the draft's projection track (projection.Hub.preview); drive false gives the projection back."""
    if pj is None:
        return
    if not isinstance(pj, dict) or not isinstance(pj.get("drive"), bool) or not isinstance(pj.get("playing", False), bool):
        raise HTTPException(400, "projection must be {\"drive\": true or false, \"playing\": true or false}.")
    if not pj["drive"] or not timeline.has_projection(show):
        engine.projection.preview(pid, None, 0.0, False, drive=False)
        return
    with _DRAFTS_LOCK:
        plan = _PREVIEW_PLANS.get(ssig)
        if plan is None:
            while len(_PREVIEW_PLANS) >= 8:
                _PREVIEW_PLANS.pop(next(iter(_PREVIEW_PLANS)), None)
            plan = _PREVIEW_PLANS[ssig] = timeline.Plan(show)
    engine.projection.preview(pid, plan, t, bool(pj.get("playing", False)))


def _show_frame(pid, body):
    data, pos = _proj_positions(pid)
    show, ssig = _draft(body.get("show"))
    t = timeline._real(body.get("t", 0))
    if t is None:
        raise HTTPException(400, "t must be a number of seconds.")
    t = min(max(t, 0.0), show["length"])
    mix_from = body.get("from")
    if mix_from is not None:
        t0 = timeline._real(mix_from.get("t")) if isinstance(mix_from, dict) else None
        mix = timeline._real(mix_from.get("mix", 0.5)) if isinstance(mix_from, dict) else None
        if t0 is None or mix is None or not 0.0 <= mix <= 1.0:
            raise HTTPException(400, "from must be {\"t\": seconds, \"mix\": 0..1}.")
        mix_from = (min(max(t0, 0.0), show["length"]), mix)
    solo = body.get("solo")
    if solo is not None and (not isinstance(solo, list) or len(solo) > 64 or not all(isinstance(x, str) for x in solo)):
        raise HTTPException(400, "solo must be a list of track ids.")
    _preview_projection(pid, show, ssig, t, body.get("projection"))
    ctl = None if pid == engine.project else controls.defaults_snapshot(data.get("controls"))
    eff = timeline.Effects(_show_library(data), _show_colors(), controls=ctl)
    calm = timeline.cue_calm(show, t, engine.calm_for(pid))     # (the project's own Calm, or a cue's before t)
    heads = _heads_of(pid) if any(isinstance(d, dict) and d.get("fixture") for d in data["devices"]) else None
    out = _show_call(timeline.preview, pid, pos, data.get("_masks"), show, t, eff, calm=calm,
                     client=body.get("client"), solo=solo, mix_from=mix_from, ssig=ssig, heads=heads)
    if "aims" in out:                                   # (a copy: the preview serves the same answer again)
        page = f"show:{pid}:{body.get('client')}"[:96]
        aims, out = out["aims"], {k: v for k, v in out.items() if k != "aims"}
        if aims is not None or page in desk.drafts:
            out["heads"] = desk.draft_heads(page, aims, calm, pid)
    return out


@app.post("/api/projects/{pid}/shows/film")
async def film_show(request: Request, pid: str):
    """The frames of a whole show, to film the simulator (film.py; docs/timeline.md "Film"). {"show": the draft, "fps", "hold":
    seconds at each hold} starts: {"film": id, "frames": how many, "seconds"}. {"film": id, "from": frame number} ->
    {"from", "frames": [{"tubes", "t", "heads"?, "jets"?}], "done", "error"}, in order. {"film": id, "stop": true} gives it up.
    Nothing reaches the lights. 409 while another film is being made."""
    local_only(request)
    return await run_in_threadpool(_film, pid, await _body(request, SHOW_BODY))


def _film(pid, body):
    if body.get("film") is not None:
        f = film.get(pid, body["film"])
        if f is None:
            raise HTTPException(404, "That film isn't being made any more.")
        if body.get("stop") is True:
            film.stop(f)
            return {"film": None}
        at = body.get("from")
        if not isinstance(at, int) or isinstance(at, bool) or at < 0:
            raise HTTPException(400, "from must be a frame's number.")
        return _show_call(f.piece, at)
    data, pos = _proj_positions(pid)
    show = _show_call(timeline.clean_show, body.get("show"))
    fps, hold = body.get("fps", 30), timeline._real(body.get("hold", 2))
    if isinstance(fps, bool) or fps not in film.FPS:
        raise HTTPException(400, f"fps must be one of {', '.join(map(str, film.FPS))}.")
    if hold is None or not 0 <= hold <= film.MAX_HOLD:
        raise HTTPException(400, f"hold must be from 0 to {film.MAX_HOLD:g} seconds.")
    if film.seconds(show, hold) > film.MAX_LENGTH:
        raise HTTPException(400, f"A film can be {film.MAX_LENGTH // 60} minutes at most. This one would be {film.seconds(show, hold) / 60:.0f}.")
    if not pos or sum(len(p) for p in pos) > sim.MAX_LEDS:
        raise HTTPException(400, "This project has no lights to film." if not pos else "This project has too many LEDs to film.")
    ctl = None if pid == engine.project else controls.defaults_snapshot(data.get("controls"))
    eff = timeline.Effects(_show_library(data), _show_colors(), controls=ctl)
    try:
        rig = desk.room(pid)[0]
    except (projects.ProjectError, OSError, ValueError):
        rig = None
    limit = _proj(engine.own_setting, pid, "strobe_limit")
    try:
        f = film.start(lambda fid: film.Film(fid, pid, pos, data.get("_masks"), show, eff, fps, hold, engine.calm_for(pid), limit, rig))
    except film.FilmError as e:
        raise HTTPException(409, str(e))
    return {"film": f.id, "frames": f.frames, "seconds": round(f.seconds, 3), "fps": fps}


# ---- recordings (recording.py, docs/recordings.md): the lights' own bytes in a file, and playing it back ----
_REC = {"lock": threading.Lock(), "job": None}         # the recording of a show being made (one at a time)


def _rec(fn, *args, **kw):
    """A recording's operation: a readable 400, 404 or 409 ({"message", "why"}), never a 500."""
    try:
        return fn(*args, **kw)
    except recording.Refused as e:
        raise HTTPException(409, {"message": str(e), "why": e.why})
    except projects.NotFound as e:
        raise HTTPException(404, str(e))
    except projects.ProjectError as e:
        raise HTTPException(404 if str(e) == "No such project." else 400, str(e))
    except PermissionError:
        raise HTTPException(503, "Another program holds a file open. Try again in a moment.")
    except OSError as e:
        log(f"! recordings: {e!r}")
        raise HTTPException(409, "The disk couldn't be read or written. Try again in a moment.")


def _shelf(pid):
    if not engine.store.exists(pid):
        raise projects.NotFound("No such project.")
    return engine.store.recordings(pid)


def _recordings(pid):
    """What GET .../recordings answers. "fits": it was made for the project's lights as they are; null where that can't be told. "rule":
    "calm" or "strobe", which the project has now and it was made without."""
    shelf, job = _shelf(pid), _REC["job"]
    try:
        plan, layout, _now, _data, _pos = _rec_plan(pid)
        sign = recording.rig([n for *_, st in layout for n in st], plan.pixels if plan.needed else None)[0]
    except (HTTPException, projects.ProjectError, OSError, ValueError, KeyError, TypeError):
        sign = None
    limit, calm = _proj(engine.own_setting, pid, "strobe_limit"), _calm_of(pid)
    items = [{**{k: v for k, v in e.items() if k != "rig"}, "fits": None if sign is None or e["error"] else e["rig"] == sign,
              "rule": None if e["error"] else recording.unruly(e, limit, calm)} for e in shelf.all()]
    return {"recordings": items, "making": job.view() if job is not None and job.pid == pid else None, "live": engine.recording_live(),
            "on": pid == engine.project, "fps": recording.FPS, "max_seconds": recording.MAX_FRAMES // recording.FPS}


def _calm_of(pid):
    """The project's own Calm, whatever a cue of a show makes of it just now."""
    return engine.calm_base is not False if pid == engine.project else engine.calm_for(pid)


def _rec_plan(pid):
    """(outputs.Plan as the lights would have it, the layout, outputs_now, the project's data, where its LEDs are)."""
    data, pos = _proj_positions(pid)
    now = engine.store.outputs_now(pid)
    layout = [(d["mac"], None, False, list(d["strips"])) for d in data["devices"]]
    plan = outputs.Plan(layout, [dict(d) for d in data["devices"]], data.get("groups") or [], engine.store.controls(pid), now["outputs"], None, now["capped"],
                        False, now.get("universes") or (), now.get("profiles"))
    return plan, layout, now, data, pos


@app.get("/api/projects/{pid}/recordings")
def get_recordings(request: Request, pid: str):
    """{"recordings": [...], "making", "live", "on", "fps", "max_seconds"}, newest first."""
    local_only(request)
    return _rec(_recordings, pid)


@app.post("/api/projects/{pid}/recordings")
async def record_show(request: Request, pid: str):
    """{"show": its id, "name"?, "hold"?: seconds at each hold}: record that show, as the lights would get it, on a made-up clock. Nothing
    reaches the lights. The answer's "making" says how far it is (ask GET again). {"stop": true} gives it up."""
    local_only(request)
    return await run_in_threadpool(_rec, _record_show, pid, await _body(request))


def _record_show(pid, body):
    shelf = _shelf(pid)
    with _REC["lock"]:
        job = _REC["job"]
        if body.get("stop") is True:
            if job is not None and job.pid == pid:
                job.stop()
                _REC["job"] = None
            return _recordings(pid)
        if job is not None and job.state == "working":
            raise recording.Refused("Another show is being recorded. Wait for it, or cancel it.", "busy")
        show = next((s for s in engine.store.shows(pid) if s["id"] == body.get("show")), None)
        if show is None:
            raise projects.NotFound("No such show.")
        hold = timeline._real(body.get("hold", 2))
        if hold is None or not 0 <= hold <= film.MAX_HOLD:
            raise recording.RecordingError(f"hold must be from 0 to {film.MAX_HOLD:g} seconds.")
        if film.seconds(show, hold) * recording.FPS > recording.MAX_FRAMES:
            raise recording.RecordingError(f"A recording can be {recording.MAX_FRAMES // recording.FPS // 3600} hours at most.")
        name = recording.clean_name(body.get("name") or show["name"][:recording.MAX_NAME])
        plan, layout, now, data, pos = _rec_plan(pid)
        if not sum(n for *_, st in layout for n in st):
            raise recording.RecordingError("This project has no lights to record.")
        if now["error"] or plan.capped:
            raise recording.RecordingError("The project's outputs can't be read, so the show can't be recorded. See Outputs.")
        rig = desk.room(pid)[0]
        areas, height, unread = engine.store.areas(pid)
        if unread:
            raise recording.RecordingError("Some of the areas that are off limits can't be read. Save them again in Setup > Off limits first.")
        guard = None
        if areas:
            heads = [h for h in (limits.head_of(rig, m) for m in rig.heads) if h is not None]
            low = max(limits.floor(rig, 0.0), limits.floor_of(height))
            guard = limits.Guard(areas, height, heads, None, low=low)
        ctl = None if pid == engine.project else controls.defaults_snapshot(data.get("controls"))
        eff = timeline.Effects(_show_library(data), _show_colors(), controls=ctl)
        limit, calm = _proj(engine.own_setting, pid, "strobe_limit"), _calm_of(pid)
        sign, names = recording.rig([n for *_, st in layout for n in st], plan.pixels if plan.needed else None)
        path = shelf.new()
        take = recording.Take(path.stem, pid, pos, data.get("_masks"), show, eff, hold, calm, limit, rig, plan if plan.needed else None, guard,
                              [bool(outputs.is_network(d) and d.get("fixture")) for d in data["devices"] for _ in d["strips"]])
        head = {"format": recording.FORMAT, "name": name, "fps": recording.FPS, "strips": [n for *_, st in layout for n in st], "universes": names, "rig": sign,
                "calm": bool(calm), "strobe": limit["per_second"] if limit["on"] else None, "from": "show", "show": show["name"],
                "project": engine.store.meta(pid)["name"], "made": time.strftime("%Y-%m-%dT%H:%M:%S"), "app": paths.VERSION or None}
        _REC["job"] = recording.Job(take, path, head, log=log)
    return _recordings(pid)


@app.post("/api/projects/{pid}/recordings/live")
async def record_lights(request: Request, pid: str):
    """{"on": true, "name"}: record what is sent to the lights from now on; {"on": false}: the recording is done."""
    local_only(request)
    body = await _body(request)
    if not isinstance(body.get("on"), bool):
        raise HTTPException(400, "on must be true or false.")

    def go():
        _shelf(pid)
        if body["on"]:
            engine.start_taking(pid, body.get("name"), by=_by(request, body))
            return _recordings(pid)
        done = engine.end_taking(_by(request, body))
        return {**_recordings(pid), "done": done}
    return await run_in_threadpool(_rec, go)


@app.post("/api/projects/{pid}/recordings/import")
async def import_recording(request: Request, pid: str, name: str = ""):
    """A recording's file as the request's body, ?name=. It is read from one end to the other before it is kept."""
    local_only(request)
    shelf = await run_in_threadpool(_rec, _shelf, pid)
    too_big, size = f"The file is too big (at most {recording.MAX_BYTES >> 30} GB).", request.headers.get("content-length") or ""
    if size.isdigit() and int(size) > recording.MAX_BYTES:
        raise HTTPException(400, too_big)

    def begin():
        shelf.dir.mkdir(parents=True, exist_ok=True)
        shelf.full()
        recording.room(shelf.dir, int(size) if size.isdigit() else 0)
        tmp = shelf.dir / f"in-{secrets.token_hex(6)}.tmp"
        shelf.BUSY.add(tmp)
        try:
            return tmp, open(tmp, "wb")
        except BaseException:
            shelf.BUSY.discard(tmp)
            raise
    tmp, f = await run_in_threadpool(_rec, begin)
    try:
        got = check = 0
        with f:
            async for chunk in request.stream():
                got += len(chunk)
                if got > recording.MAX_BYTES:
                    raise HTTPException(400, too_big)
                if got - check >= 64 << 20:
                    check = got
                    await run_in_threadpool(_rec, recording.room, shelf.dir)
                await run_in_threadpool(_rec, f.write, chunk)
        entry = await run_in_threadpool(_rec, shelf.take_in, tmp, name or None)
    finally:
        await run_in_threadpool(_gone, tmp)
        shelf.BUSY.discard(tmp)
    return {**await run_in_threadpool(_rec, _recordings, pid), "imported": entry["id"]}


def _gone(path):
    try:
        path.unlink(missing_ok=True)
    except OSError:
        pass


@app.put("/api/projects/{pid}/recordings/{rid}")
async def change_recording(request: Request, pid: str, rid: str):
    """{"name"?, "loop"?: true or false}."""
    local_only(request)
    body = await _body(request)
    if body.get("loop") is not None and not isinstance(body["loop"], bool):
        raise HTTPException(400, "loop must be true or false.")

    def go():
        entry = _shelf(pid).change(rid, body.get("name"), body.get("loop"))
        engine.recording_changed(pid, entry)
        return _recordings(pid)
    return await run_in_threadpool(_rec, go)


@app.delete("/api/projects/{pid}/recordings/{rid}")
def delete_recording(request: Request, pid: str, rid: str):
    local_only(request)

    def go():
        _shelf(pid).path(rid)
        info = engine.tape_info
        if info is not None and info["project"] == pid and info["id"] == rid and engine.recording_on():
            raise recording.Refused("The recording is playing. Stop it first.", "busy")
        _shelf(pid).delete(rid)
        engine.recording_gone(pid, rid)
        return _recordings(pid)
    return _rec(go)


def _download(pieces, name, size=None):
    """pieces: a generator, already begun (a file that can't be read is an error, not half a download)."""
    first = next(pieces)
    def all_of():
        yield first
        yield from pieces
    plain = "".join(c if c.isascii() and (c.isalnum() or c in " -_.") else "_" for c in name)
    head = {"Content-Encoding": "identity",           # (not packed again on the way: it takes long and hides how much there is)
            "Content-Disposition": f"attachment; filename=\"{plain}\"; filename*=UTF-8''{quote(name, safe='')}"}
    if size is not None:
        head["Content-Length"] = str(size)
    return StreamingResponse(all_of(), media_type="application/octet-stream", headers=head)


@app.get("/api/projects/{pid}/recordings/{rid}/file")
def recording_file(request: Request, pid: str, rid: str):
    """The recording itself, to play in another Lightshaders with the same lights."""
    local_only(request)
    def go():
        e = _shelf(pid).entry(rid)
        return _download(recording.exported(_shelf(pid).path(rid), e["name"]), e["name"] + recording.SUFFIX)
    return _rec(go)


@app.get("/api/projects/{pid}/recordings/{rid}/fseq")
def recording_fseq(request: Request, pid: str, rid: str):
    """The same frames as an FSEQ 2.0 file (xLights, Falcon Player): 512 channels for each universe, then the LEDs."""
    local_only(request)
    def go():
        e, path = _shelf(pid).entry(rid), _shelf(pid).path(rid)
        with recording.File(path) as r:
            size = recording.fseq_size(r)
        return _download(recording.fseq(path), e["name"] + ".fseq", size)
    return _rec(go)


@app.post("/api/recording/play")
async def play_recording(request: Request):
    """{"project", "recording", "loop"?}: play it on the lights (only the project on the lights). 409 {"message", "why"} if it can't be."""
    local_only(request)
    body = await _body(request)
    if body.get("loop") is not None and not isinstance(body["loop"], bool):
        raise HTTPException(400, "loop must be true or false.")
    return await run_in_threadpool(_rec, engine.play_recording, body.get("project"), body.get("recording"), body.get("loop"), _by(request, body))


@app.post("/api/recording/stop")
async def stop_recording(request: Request):
    """Back to what was on before it. Nothing plays: nothing to do."""
    local_only(request)
    body = await _body(request)
    return await run_in_threadpool(_rec, engine.stop_recording, _by(request, body))


@app.get("/api/projects/{pid}/shows/{sid}")
def get_show(request: Request, pid: str, sid: str):
    """{"show", "missing": {"effects": [ids], "groups": [ids]}}."""
    local_only(request)
    data, _ = _proj_positions(pid)
    show = next((s for s in _show_call(engine.store.shows, pid) if s["id"] == sid), None)
    if show is None:
        raise HTTPException(404, "No such show.")
    return {"show": show, "missing": _show_missing(data, show), "rev": assistant.rev(show)}


@app.put("/api/projects/{pid}/shows/{sid}")
async def save_show(request: Request, pid: str, sid: str):
    """{"show": full show, "rev"?}: save it (the id in the path wins; the office's go in mapping/shows.json). The show
    playing on the lights plays on with the new version. 409 if it was saved since that rev."""
    local_only(request)
    raw = await _raw(request, SHOW_BODY)
    try:
        return await run_in_threadpool(_save_show, pid, sid, raw)
    except _Newer as e:
        return _newer(e, "show")


SAVE_SHARE = 0.25                                     # of the time, show saves together (they share the CPU)
_SAVES = {"lock": threading.Lock(), "next": 0.0}


def _save_show(pid, sid, raw):
    def save():
        body = _parse_body(raw)
        if not isinstance(body.get("show"), dict):
            raise HTTPException(400, "Send {\"show\": {...}}.")
        rev = _wanted_rev(body)
        if not engine.store.exists(pid):
            raise HTTPException(404, "No such project.")

        def check(now):                               # (one deleted since is saved again: nothing of anybody's is lost)
            if rev is not None and now is not None and rev != assistant.rev(now):
                raise _Newer(now)
        return _show_call(_put_show, pid, sid, body["show"], check)
    clean = _paced(save)
    data, _ = _proj_positions(pid)                    # (cached: a save doesn't re-read the project)
    return {"show": clean, "missing": _show_missing(data, clean), "rev": assistant.rev(clean)}


def _put_show(pid, sid, show, check):
    """Save a show, or (None) delete it, if check(the show as it is) lets it."""
    with engine.store.lock:
        check(next((s for s in engine.store.shows(pid) if s["id"] == sid), None))
        clean = engine.store.delete_show(pid, sid) if show is None else engine.store.save_show(pid, sid, show)
    if clean is not None:
        engine.show_saved(pid, clean)
    _saved("shows", pid)
    return clean


def _paced(save):
    """One show save at a time, and saves together at most SAVE_SHARE of the time: a save is never held up by
    itself, but saving a 1 MB show flat out can't starve the lights."""
    with _SAVES["lock"]:
        wait = min(_SAVES["next"] - time.monotonic(), 1.0)
        if wait > 0:
            time.sleep(wait)
        t0 = time.monotonic()
        try:
            return save()
        finally:
            _SAVES["next"] = time.monotonic() + (time.monotonic() - t0) * (1 / SAVE_SHARE - 1)


@app.delete("/api/projects/{pid}/shows/{sid}")
def delete_show(request: Request, pid: str, sid: str, by: str = None):
    """Delete a show. If it's the one playing on the lights, it fades out (2 s)."""
    local_only(request)
    if not engine.store.exists(pid):
        raise HTTPException(404, "No such project.")
    _show_call(engine.store.delete_show, pid, sid)
    engine.show_deleted(pid, sid, by=by)
    _saved("shows", pid)
    return {"ok": True}


@app.post("/api/show/play")
async def show_play(request: Request):
    """{"project", "show", "at": seconds | cue id | null}: play that show on the lights (only the project on the
    lights). Returns live.show."""
    local_only(request)
    body = await _body(request)
    at = body.get("at")
    if at is not None and not isinstance(at, str) and timeline._real(at) is None:
        raise HTTPException(400, "at must be a cue id, a number of seconds or null.")
    return await run_in_threadpool(_show_call, engine.play_show, body.get("project"), body.get("show"), at,
                                   _by(request, body))


@app.post("/api/show/go")
async def show_go(request: Request):
    """From a hold: continue; while playing: the next cue with its fade. 400 if no show is playing."""
    local_only(request)
    body = await _body(request)
    return await run_in_threadpool(_show_call, engine.show_go, _by(request, body))


@app.post("/api/show/back")
async def show_back(request: Request):
    local_only(request)
    body = await _body(request)
    return await run_in_threadpool(_show_call, engine.show_back, _by(request, body))


@app.post("/api/show/pause")
async def show_pause(request: Request):
    """{"paused": bool}: the playhead stops (the lights keep animating)."""
    local_only(request)
    body = await _body(request)
    return await run_in_threadpool(_show_call, engine.show_pause, body.get("paused", True), _by(request, body))


@app.post("/api/show/stop")
async def show_stop(request: Request):
    """{"fade"?: seconds}: fade the show out (default 2 s) back to the mode before it."""
    local_only(request)
    body = await _body(request)
    return await run_in_threadpool(_show_call, engine.show_stop, body.get("fade"), _by(request, body))


# ----------------------------------------------------------- timecode ----
# The incoming timecode (timecode.py: MTC from the MIDI devices turned on, Art-Net OpTimeCode from netin.py), for the
# Timeline's readout. Read-only and cheap: no lock the render thread holds.
@app.get("/api/timecode")
def get_timecode(request: Request):
    """{"sources": {"mtc" | "artnet": null | {"code": "hh:mm:ss:ff", "fps", "age": s, "running", "direction"}},
    "show": live.show.timecode (null unless a show on the lights follows timecode)}."""
    import timecode
    lv = engine.player.live() if getattr(engine, "player", None) is not None else None
    following = lv.get("timecode") if lv and engine.show_on() else None
    return {"sources": timecode.HUB.status(), "show": following}


# --------------------------------------------------- layers and locate ----
# Live's layers (layers.py, docs/timeline.md "Layers") and Locate (locate.py, docs/projects.md "Locate"), both for the
# project on the lights only. Changing either is local only; /api/state carries the layers for every client.
def _layers_call(fn, *args, **kw):
    try:
        return fn(*args, **kw)
    except layers.NotOnLights as e:
        raise HTTPException(409, str(e))
    except locate.Refused as e:
        raise HTTPException(409, str(e))
    except projects.ProjectError as e:                    # (layers.LayerError is one)
        raise HTTPException(404 if str(e) == "No such project." else 400, str(e))
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.get("/api/layers")
def get_layers(request: Request):
    """The layers of the project on the lights: {"project", "items": [{"id", "group", "fx", "level", "on", "name",
    "missing"}], "groups": [{"id", "name", "color"}], "max": 8, "paused": null | "show" | "off" | "wled"}."""
    with engine.lock:
        return engine.layers_state()


@app.put("/api/layers")
async def put_layers(request: Request):
    """{"project", "layers": [{"id"?, "group", "fx", "level"?: 0..1, "on"?: bool}], "by"?}: the whole list (at most 8),
    bottom to top. 409 for a project that isn't on the lights. Returns the state (its "layers" as GET returns them)."""
    local_only(request)
    body = await _body(request)
    if "layers" not in body:
        raise HTTPException(400, "Send {\"project\": id, \"layers\": [...]}.")
    pid = body.get("project")
    if not isinstance(pid, str) or not pid:
        raise HTTPException(400, "Say which project: {\"project\": id}.")
    await run_in_threadpool(_layers_call, engine.set_layers, pid, body["layers"], _by(request, body))
    return await run_in_threadpool(state_for, request)


@app.post("/api/locate")
async def post_locate(request: Request):
    """{"project", "mac", "output" (1-based), "from"?, "to"? (LED indexes, to not included), "by"?}: that strip of the
    project on the lights shows a steady lime for 20 s, the rest of the project dimmed; a new call replaces or renews it.
    A DMX fixture shows white at full. 409 with the reason when the project isn't on the lights, at Night, with the lights
    off, or for a fixture whose profile has nothing to light. Returns live.locate."""
    local_only(request)
    body = await _body(request)
    try:
        pid, mac, output, frm, to = locate.clean(body)
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"locate": await run_in_threadpool(_layers_call, engine.start_locate, pid, mac, output, frm, to,
                                              _by(request, body))}


@app.delete("/api/locate")
def delete_locate(request: Request, by: str = ""):
    """End the locate now (it fades out over 0.3 s). Nothing located: nothing to do."""
    local_only(request)
    engine.stop_locate(by=by[:40] or None)
    return {"locate": None}


# ------------------------------------------------------------- inputs ----
# Outputs (outputs.py, docs/outputs.md): what else a project sends (OSC, cue messages to MIDI outputs, power
# switches) and its power budgets. All of it is local only.
def _outputs_payload(pid):
    data, _ = _proj_positions(pid)
    now = _proj(engine.store.outputs_now, pid)
    out, midi = now["outputs"], engine.controls.midi.out
    midi.rescan(look=True)                             # (lists the MIDI outputs, once; opens none that isn't on)
    known = midi.status()
    masks, names = data["_masks"] or {}, {p["name"] for p in known if p["status"] != "missing"}
    now = {k: v for k, v in now.items() if k not in ("universes", "profiles")}     # (GET .../universes, .../fixtures)
    return {"project": pid, **now, "uses": outputs.group_uses(out),
            "missing": {"groups": outputs.missing_groups(out, {g["id"] for g in data["groups"]}),
                        "ports": [p for p in dict.fromkeys(c["port"] for c in out["midi"]["cues"]) if p not in names]},
            "groups": [{"id": g["id"], "name": g["name"], "color": g["color"],
                        "leds": int(sum(m.sum() for m in masks.get(g["id"], ()) if m is not None))} for g in data["groups"]],
            "ports": [{"name": p["name"], "on": p["on"]} for p in known],
            "devices": [_device_view(d) for d in data["devices"]]}


@app.get("/api/projects/{pid}/outputs")
def get_project_outputs(request: Request, pid: str):
    local_only(request)
    return _outputs_payload(pid)


@app.get("/api/projects/{pid}/groups/uses")
def get_group_uses(request: Request, pid: str):
    """{"uses": {group id: [{"kind": "budget" | "power", "id", "name"}]}}: what needs a group (asked before deleting one)."""
    local_only(request)
    return {"project": pid, "uses": outputs.group_uses(_proj(engine.store.outputs, pid))}


@app.put("/api/projects/{pid}/outputs")
async def save_project_outputs(request: Request, pid: str):
    """{"outputs": {"osc", "midi", "power", "budget"}, "rev"?}: all of the project's outputs (the office's go in
    mapping/outputs.json, a file of their own). The project on the lights uses them at once. rev: from the GET they
    were changed from; a 409 with the current one if someone saved them since."""
    from fastapi.responses import JSONResponse
    local_only(request)
    body = await _body(request)
    if not isinstance(body.get("outputs"), dict):
        raise HTTPException(400, "Send {\"outputs\": {...}}.")
    if not isinstance(body.get("rev"), (str, type(None))):
        raise HTTPException(400, "rev is the text that GET answered.")
    try:
        await run_in_threadpool(_proj, engine.store.set_outputs, pid, body["outputs"], body.get("rev"))
    except projects.Conflict as e:
        return JSONResponse({"detail": str(e), "rev": e.rev}, 409)
    await run_in_threadpool(_proj, engine.outputs_changed, pid, body.get("by"))
    return await run_in_threadpool(_outputs_payload, pid)


def _on_lights(body, kind, oid):
    """Test buttons and switches are for the project on the lights: 400 if this one belongs to another. Returns the
    project (two can have the same ids: a duplicated one does)."""
    pid, now = body.get("project"), engine.project
    if pid is None and not any(d["id"] == oid for d in engine.store.outputs(now)[kind]):
        pid = next((i for i in engine.store._ids() if any(d["id"] == oid for d in engine.store.outputs(i)[kind])), None)
    if pid is not None and pid != now:
        if not isinstance(pid, str) or not engine.store.exists(pid):
            raise HTTPException(404, "No such project.")
        raise HTTPException(400, f"Put {engine.store.meta(pid)['name']} on the lights first.")
    return now


@app.post("/api/outputs/test")
async def test_output(request: Request):
    """{"osc": target id, "project"?}: send /roomlights/test to one OSC target of the project on the lights."""
    local_only(request)
    body = await _body(request, 4096)

    def send():
        return _proj(engine.outputs.test, body.get("osc"), _on_lights(body, "osc", body.get("osc")))
    return {"ok": True, "sent": await run_in_threadpool(send)}


@app.post("/api/outputs/power/{sid}")
async def switch_power(request: Request, sid: str):
    """{"on": true | false, "project"?}: Switch on / Switch off. Returns the switch's status once it has answered."""
    local_only(request)
    body = await _body(request, 4096)
    if not isinstance(body.get("on"), bool):
        raise HTTPException(400, "Send {\"on\": true} or {\"on\": false}.")

    def press():
        return _proj(engine.outputs.power.press, sid, body["on"], pid=_on_lights(body, "power", sid))
    return await run_in_threadpool(press)


@app.get("/api/outputs/status")
def outputs_status(request: Request):
    """What is sent now, where to, how often, and any error (the same as the WebSocket's live.outputs)."""
    local_only(request)
    return engine.outputs_status()


@app.get("/api/outputs/sent")
def outputs_sent(request: Request, limit: str = "200", kind: str = None):
    """The sandbox: what would have been sent (the last `limit`; kind: ddp, artnet, sacn, usbdmx, osc, http or midi)."""
    local_only(request)
    rec = engine.outputs.sender
    if not rec.sandbox:
        raise HTTPException(404, "Not found")
    if not (limit.isascii() and limit.isdigit() and len(limit) < 7):
        raise HTTPException(400, "limit must be a whole number.")
    return rec.sent(int(limit), kind or None)


# USB DMX (usbdmx.py, docs/outputs.md "USB DMX"): the interfaces connected to this computer, for the device form, and
# the sandbox's fake ones. Listing only: nothing is opened here. Local only, like the rest of Setup.
@app.get("/api/usbdmx")
def usbdmx_devices(request: Request):
    """{"ftdi": [{"serial", "description", "in_use", "ours"}], "ftdi_error", "com": [{"port", "device", "ours"}],
    "com_error", "fake", "driver_url"}: FTDI devices (FT_CreateDeviceInfoList) and COM ports (the registry's
    SERIALCOMM). Without ftd2xx.dll ftdi_error is "FTDI's D2XX driver isn't installed.", never a failure."""
    local_only(request)
    return engine._outs().sender.usb.discover()


@app.post("/api/usbdmx/fake")
async def fake_usbdmx(request: Request):
    """The fake USB DMX backend (the sandbox, tests): {"op": "plug" | "unplug" | "busy" | "free", "port"}: plug or
    unplug an interface (an FTDI serial number, or COMn for an Enttec Pro; a new one is made by plugging it), or let
    another program take it and give it back. 404 with the real drivers."""
    import usbdmx
    local_only(request)
    hub = engine._outs().sender.usb
    if not hub.fake:
        raise HTTPException(404, "Not found")
    body = await _body(request, 4 * 1024)
    op, port = body.get("op"), body.get("port")
    if op not in ("plug", "unplug", "busy", "free"):
        raise HTTPException(400, 'op must be "plug", "unplug", "busy" or "free".')
    com = isinstance(port, str) and usbdmx.COM_RE.fullmatch(port)
    if not isinstance(port, str) or not (com or usbdmx.SERIAL_RE.fullmatch(port)) or (not com and usbdmx.COM_LIKE.fullmatch(port)):
        raise HTTPException(400, "port must be an FTDI serial number (1 to 16 letters and digits) or COM1 to COM256.")
    fake = hub.backend.serial._k32 if com else hub.backend.d2xx._dll
    known = fake.ports if com else fake.devices
    port = port.upper() if com else port
    if port not in known and (op != "plug" or len(known) >= 8):
        raise HTTPException(400, "No such fake interface (plug it first; at most 8)." if op != "plug" else
                            "At most 8 fake interfaces of a kind.")
    if op in ("plug", "unplug"):
        fake.plug(port, op == "plug")
    else:
        fake.set_busy(port, op == "busy")
    return hub.discover()


# DMX fixtures (outputs.py, docs/outputs.md "DMX fixtures"): the fixture profiles, built in and a project's own
# (fixtures.json; the office's mapping/fixtures.json), the universes the fixtures are patched into (universes.json),
# the patch (which channels of which universe each device uses), the fixtures' held values, "Add several fixtures"
# and the universe monitor. Local only, like the rest of Setup.
_PATCH_CACHE = {}                                      # pid -> (the project's data it was made from, custom, the patch)


def _patch_of(pid):
    """(the project's data, its own profiles, outputs.patch), made again only when a file of the project changed."""
    data, _ = _proj_positions(pid)
    custom = data.get("fixtures") or []
    hit = _PATCH_CACHE.get(pid)
    if hit and hit[0] is data:
        return hit
    if len(_PATCH_CACHE) > 16:
        _PATCH_CACHE.clear()
    hit = _PATCH_CACHE[pid] = (data, custom, outputs.patch(data["devices"], data.get("universes") or (), custom))
    return hit


def _live_outputs(pid, rows):
    """Universe rows with each output's packets per second and send error while the project is on the lights."""
    out = getattr(engine, "outputs", None)
    live = pid == engine.project and out is not None and out.plan is not None
    res = []
    for u in rows:
        outs = []
        for o in u["outputs"]:
            pps, err = out.output_live(o) if live and o["error"] is None else (0, None)
            outs.append({**o, "pps": pps, "error": o["error"] or err})
        res.append({**u, "outputs": outs})
    return res


def _rev_of(rev, data):
    """rev, or while a file of the patch can't be read one that never matches the files' (patch_rev), so the Patch asks
    again. A file that was never read: an error, never an empty patch."""
    if data["_never"] is not None:
        raise HTTPException(409, str(engine.store._locked(data["_never"])))
    return rev + "?" if data["_unread"] else rev


def _fixtures_payload(pid):
    rev = _proj(engine.store.patch_rev, pid)       # (before the data: a save in between then shows as a new rev)
    data, custom, pt = _patch_of(pid)
    rev = _rev_of(rev, data)
    return {"project": pid, "builtin": outputs.BUILTIN, "custom": custom, "levels": list(outputs.LEVELS),
            "attributes": {"driven": list(outputs.DRIVEN), "held": [a for a in outputs.HELD if a not in outputs.HOME_ONLY],
                           "home_only": list(outputs.HOME_ONLY)},
            "kinds": list(outputs.RANGE_KINDS),
            "attrs": {p["id"]: outputs.attr_table(p["channels"]) for p in list(outputs.BUILTIN) + list(custom)},
            "max": outputs.MAX_PROFILES, "max_fixtures": projects.MAX_FIXTURES, "max_universes": outputs.MAX_UNIVERSE_LIST,
            "universes": _live_outputs(pid, pt["universes"]), "pixels": pt["pixels"], "fixtures": pt["fixtures"],
            "on_lights": pid == engine.project, "rev": rev}


@app.get("/api/projects/{pid}/fixtures")
def get_project_fixtures(request: Request, pid: str):
    """{"builtin", "custom": the project's own profiles, "levels", "attributes", "kinds", "attrs", "max", "max_fixtures",
    "max_universes", "universes": the fixtures' universes with their parts, "pixels": the pixel controllers' universes,
    "fixtures": every fixture with its profile, universe, address, held values and state, "on_lights"}"""
    local_only(request)
    return _fixtures_payload(pid)


@app.get("/api/projects/{pid}/patch-rev")
def get_project_patch_rev(request: Request, pid: str):
    """{"project", "rev", "layout_rev"}: the same rev as GET .../fixtures, and one that moves with what GET .../layout
    answers, from the files' times alone (no patch is built), for a page that watches a project that isn't on the
    lights (that one's are live.outputs.patch_rev and layout_rev)."""
    local_only(request)
    return {"project": pid, "rev": _proj(engine.store.patch_rev, pid), "layout_rev": _proj(engine.store.layout_rev, pid)}


@app.patch("/api/projects/{pid}/fixtures/values")
async def set_fixture_values(request: Request, pid: str):
    """{"set": [{"mac", "values"?: {attribute: DMX value, or null for the home value}, "effects"?: may an effect's node Aim
    point it (bool)}]} (at most 512): the fixtures' own held values, merged; all or nothing. -> {"project", "changed", "fixtures": the rows of the fixtures changed}."""
    local_only(request)
    body = await _body(request)
    if not isinstance(body.get("set"), list):
        raise HTTPException(400, "Send {\"set\": [{\"mac\": \"n-…\", \"values\": {\"pan\": 32768}}]}.")
    got = await run_in_threadpool(_proj, engine.project_devices, pid, lambda st: st.set_fixture_values(pid, body["set"]),
                                  by=body.get("by"), what="changed the held values of fixtures")
    macs = {d["mac"] for d in got}
    pt = (await run_in_threadpool(_patch_of, pid))[2]
    return {"project": pid, "changed": len(got), "fixtures": [f for f in pt["fixtures"] if f["mac"] in macs],
            "rev": _proj(engine.store.patch_rev, pid)}


def _fixtures_and_devices(request, pid):
    """The answer of the bulk calls: what GET .../fixtures gives, and the project's devices as GET /api/projects/{id}
    has them."""
    data, _ = _proj_positions(pid)
    return {**_fixtures_payload(pid), "devices": [_device_view(d) for d in data["devices"]]}


@app.patch("/api/projects/{pid}/fixtures/address")
async def set_fixture_addresses(request: Request, pid: str):
    """{"set": [{"mac", "universe"?: "u-…", "channel"?}]} (at most 512): re-address several fixtures in one save and one
    reload; all or nothing. -> GET .../fixtures's answer, "devices" and "changed"."""
    local_only(request)
    body = await _body(request)
    got = await run_in_threadpool(_proj, engine.project_devices, pid,
                                  lambda st: st.set_fixture_addresses(pid, body.get("set")), by=body.get("by"),
                                  what="re-addressed fixtures")
    return {**(await run_in_threadpool(_fixtures_and_devices, request, pid)), "changed": len(got)}


@app.post("/api/projects/{pid}/fixtures/delete")
async def delete_fixtures(request: Request, pid: str):
    """{"macs": [...]} (at most 512): remove several fixtures in one save and one reload, with their tubes and group
    places; all or nothing. -> GET .../fixtures's answer, "devices" and "removed"."""
    local_only(request)
    body = await _body(request)
    n = await run_in_threadpool(_proj, engine.project_devices, pid, lambda st: st.remove_fixtures(pid, body.get("macs")),
                                by=body.get("by"), what="removed fixtures")
    return {**(await run_in_threadpool(_fixtures_and_devices, request, pid)), "removed": n}


def _universes_payload(pid, uid=None):
    """The universes as rows (GET .../universes); with uid, that one as "universe" too."""
    rev = _proj(engine.store.patch_rev, pid)       # (before the data, as in _fixtures_payload)
    data, _, pt = _patch_of(pid)
    rev = _rev_of(rev, data)
    rows = [{k: v for k, v in u.items() if k != "parts"} for u in _live_outputs(pid, pt["universes"])]
    one = {"universe": next((u for u in rows if u["id"] == uid), None)} if uid else {}
    return {"project": pid, "on_lights": pid == engine.project, "max": outputs.MAX_UNIVERSE_LIST,
            "max_outputs": outputs.MAX_OUTPUTS, "universes": rows, **one, "rev": rev}


@app.get("/api/projects/{pid}/universes")
def get_project_universes(request: Request, pid: str):
    """{"project", "on_lights", "max", "max_outputs", "universes": [{"id", "name", "fixtures", "used", "outputs":
    [{..., "key", "error", "pps"}]}]}: the DMX universes the project's fixtures are patched into."""
    local_only(request)
    return _universes_payload(pid)


async def _change_universes(request, pid, change, what):
    """Run a change of the universes as a change of the project's devices: the project on the lights sends the new
    universes at once."""
    body = await _body(request)
    done = {}

    def run(st):
        done["r"] = change(st, body)
    await run_in_threadpool(_proj, engine.project_devices, pid, run, by=body.get("by"), what=what)
    return done["r"]


@app.put("/api/projects/{pid}/universes")
async def save_project_universes(request: Request, pid: str):
    """{"universes": [{"id"?, "name"?, "outputs": [...]}]}: all of them. One that fixtures use can't go (409)."""
    local_only(request)

    def change(st, body):
        if not isinstance(body.get("universes"), list):
            raise projects.ProjectError("Send {\"universes\": [...]}.")
        return st.set_universes(pid, body["universes"])
    await _change_universes(request, pid, change, "changed the universes")
    return await run_in_threadpool(_universes_payload, pid)


@app.post("/api/projects/{pid}/universes")
async def add_project_universe(request: Request, pid: str):
    """{"name"?, "outputs": [{"protocol", "ip" | "port", "universe", ...}]}: one more universe."""
    local_only(request)
    _, new = await _change_universes(request, pid, lambda st, body: st.add_universe(pid, body), "added a universe")
    return await run_in_threadpool(_universes_payload, pid, new["id"])


@app.patch("/api/projects/{pid}/universes/{uid}")
async def edit_project_universe(request: Request, pid: str, uid: str):
    """{"name"?, "outputs"?}: a universe's new name or outputs."""
    local_only(request)
    _, new = await _change_universes(request, pid, lambda st, body: st.update_universe(pid, uid, body),
                                     "changed a universe")
    return await run_in_threadpool(_universes_payload, pid, new["id"])


@app.delete("/api/projects/{pid}/universes/{uid}")
def delete_project_universe(request: Request, pid: str, uid: str):
    """A universe without fixtures goes (one with fixtures: 409)."""
    local_only(request)
    _proj(engine.project_devices, pid, lambda st: st.delete_universe(pid, uid), what="removed a universe")
    return _universes_payload(pid)


@app.get("/api/projects/{pid}/universes/{uid}/levels")
def universe_levels(request: Request, pid: str, uid: str, output: str = None):
    """The universe monitor: {"live", "values": the 512 channel values last sent, "owners": [{"mac", "name", "from",
    "to", "channels"?}]}. uid "output" with ?output=<protocol>:<address>:<universe>: a pixel controller's universe.
    Reads a copy of the row the outputs thread filled last: no work in the render loop, no lock across a frame."""
    local_only(request)
    hit = _patch_of(pid)
    key = outputs.parse_key(output) if uid == "output" else None
    owners = _owners(hit, uid, key)
    values, live = [0] * 512, False
    out = getattr(engine, "outputs", None)
    plan = out.plan if out is not None and pid == engine.project else None
    if plan is not None:
        pp = plan.pixels
        r = pp.uni[uid]["row"] if uid != "output" and uid in pp.uni else pp.rows.get(key) if uid == "output" else None
        done, at = pp.filled, pp.last_fill
        if r is not None and done is not None and at is not None and time.monotonic() - at < 1.0:
            values, live = done[r].tolist(), True
    return {"live": live, "values": values, "owners": owners}


_OWNERS = {}                                         # (pid, uid, key) -> (the _patch_of it was made from, owners)


def _owners(hit, uid, key):
    """The universe monitor's owners, with each fixture's channel labels: made once per patch (_patch_of), not per
    poll."""
    data, _, pt = hit
    k = (id(hit), uid, key)
    got = _OWNERS.get(k)
    if got is not None and got[0] is hit:
        return got[1]
    if uid == "output":
        row = next((r for r in pt["pixels"] if key is not None and r["key"] == outputs.key_text(key)), None)
        if row is None:
            raise HTTPException(404, "No such universe: nothing in this project sends to it.")
        owners = [{k: p[k] for k in ("mac", "name", "from", "to")} for p in row["parts"]]
    else:
        row = next((u for u in pt["universes"] if u["id"] == uid), None)
        if row is None:
            raise HTTPException(404, "No such universe.")
        by_mac, owners = {d.get("mac"): d for d in data["devices"]}, []
        for p in row["parts"]:
            d = by_mac.get(p["mac"]) or {}
            try:
                labels = outputs.channel_labels(outputs.clean_fixture(d.get("fixture")))
            except (projects.ProjectError, TypeError, KeyError, AttributeError, ValueError):
                labels = None
            owners.append({**{k: p[k] for k in ("mac", "name", "from", "to")}, **({"channels": labels} if labels else {})})
    if len(_OWNERS) > 64:
        _OWNERS.clear()
    _OWNERS[k] = (hit, owners)
    return owners


@app.put("/api/projects/{pid}/fixtures")
async def save_project_fixtures(request: Request, pid: str):
    """{"custom": [{"id"?, "name", "channels", "cells"?}, ...], "rev"?}: all of the project's own fixture profiles.
    Fixtures that use a changed profile get its channels and cells ("changed": how many); one in use can't be deleted.
    rev: what GET .../fixtures answered; 409 {"detail", "rev"} if the patch was changed since (nothing is saved)."""
    local_only(request)
    body = await _body(request, outputs.MAX_PROFILES_JSON + 256 * 1024,
                       f"Too big: the profiles take at most {outputs.MAX_PROFILES_JSON >> 20} MB.")
    if not isinstance(body.get("custom"), list):
        raise HTTPException(400, "Send {\"custom\": [...]}: the project's own fixture profiles.")
    if not isinstance(body.get("rev"), (str, type(None))):
        raise HTTPException(400, "rev is the text that GET answered.")
    done = {}

    def change(st):
        done["r"] = st.set_fixtures(pid, body["custom"], body.get("rev"))
        return done["r"]
    try:
        await run_in_threadpool(_proj, engine.project_devices, pid, change, by=body.get("by"),
                                what="changed the fixture profiles")
    except projects.Conflict as e:
        return JSONResponse({"detail": str(e), "rev": e.rev}, 409)
    return {**(await run_in_threadpool(_fixtures_payload, pid)), "changed": done["r"][1]}


@app.post("/api/projects/{pid}/fixtures/read")
async def read_fixture_file(request: Request, pid: str):
    """The body is a fixture's own file, GDTF (.gdtf) or a QLC+ definition (.qxf): what it is and a profile for each of
    its modes (fixture_files.read). Saves nothing: PUT .../fixtures with the profile adds it to the project."""
    local_only(request)
    if not engine.store.exists(pid):
        raise HTTPException(404, "No such project.")
    try:
        raw = await _raw(request, fixture_files.MAX_FILE)
    except ClientDisconnect:
        raise HTTPException(400, "The upload was interrupted.")
    async with FIXTURE_FILE:                             # (one at a time: each may unpack 16 MB of XML)
        if await request.is_disconnected():              # (given up while it waited: the next one's turn)
            raise HTTPException(400, "The upload was interrupted.")
        return Response(await run_in_threadpool(_proj, fixture_files.read_apart, raw), media_type="application/json")


FIXTURE_FILE = asyncio.Lock()


@app.post("/api/projects/{pid}/fixtures/add")
async def add_project_fixtures(request: Request, pid: str):
    """{"profile", "count", "protocol"?, "ip"?, "universe"?, "channel"?, "step"?, "name"?, "priority"?}: "Add several
    fixtures" (outputs.bulk), unmapped, named "<name> 1..N". -> {...the project, "added": the new devices}."""
    local_only(request)
    body = await _body(request)
    n = body.get("count")
    new = await run_in_threadpool(_proj, engine.project_devices, pid, lambda st: st.add_fixtures(pid, body),
                                  by=body.get("by"), what=f"added {n} DMX fixtures" if isinstance(n, int) and n > 1
                                  else "added a DMX fixture")
    return {**(await run_in_threadpool(get_project, request, pid)), "added": [_device_view(d) for d in new],
            "rev": _proj(engine.store.patch_rev, pid)}


# Controls (controls.py, docs/inputs.md): named MIDI or on-screen faders and buttons per project, the MIDI
# devices of this computer, and where the Kinect stands. Writes are local only, like the rest of Setup.
@app.get("/api/projects/{pid}/controls")
def get_project_controls(request: Request, pid: str):
    local_only(request)
    ctl = _proj(engine.store.controls, pid)
    return {"project": pid, "controls": ctl, "rev": assistant.rev(ctl)}


@app.put("/api/projects/{pid}/controls")
async def save_project_controls(request: Request, pid: str):
    """{"controls": [{"id", "name", "kind", "bind"?, "action"?, "default"?}], "rev"?}: the project's controls (the
    office's go in mapping/controls.json, a file of their own). 409 if they were saved since that rev."""
    local_only(request)
    body = await _body(request)
    if not isinstance(body.get("controls"), list):
        raise HTTPException(400, "Send {\"controls\": [...]}.")
    rev = _wanted_rev(body)

    def save():
        with engine.store.lock:
            now = engine.store.controls(pid)
            if rev is not None and rev != assistant.rev(now):
                raise _Newer(now)
            engine.store.set_controls(pid, body["controls"])
            return engine.store.controls(pid)
    try:
        clean = await run_in_threadpool(_proj, save)
    except _Newer as e:
        return _newer(e, "controls")
    await run_in_threadpool(engine.controls_changed, pid, body.get("by"))
    return {"project": pid, "controls": clean, "rev": assistant.rev(clean)}


@app.get("/api/controls")
def live_controls():
    """The control values of the project on the lights (the same as the WebSocket's live.controls)."""
    return engine.controls.live()


@app.post("/api/controls/learn")
async def learn_control(request: Request):
    """{"project", "control"}: the next MIDI message (any device turned on) or on-screen fader/pad binds that
    control and saves it. 30 s; a new Learn replaces the old one."""
    local_only(request)
    body = await _body(request)
    pid, cid = body.get("project"), body.get("control")
    if not isinstance(pid, str) or not engine.store.exists(pid):
        raise HTTPException(404, "No such project.")
    cur = await run_in_threadpool(_proj, engine.store.controls, pid)
    if not isinstance(cid, str) or not any(c["id"] == cid for c in cur):
        raise HTTPException(400, "That project has no such control (save it first).")
    engine.controls.learn(pid, cid)
    return {"ok": True}


@app.delete("/api/controls/learn")
def cancel_learn(request: Request):
    local_only(request)
    engine.controls.cancel_learn()
    return {"ok": True}


@app.post("/api/controls/screen")
async def screen_control(request: Request):
    """The on-screen controller: {"type": "fader", "number": 0..7, "value": 0..1} or {"type": "pad",
    "number": 0..7, "down": bool}."""
    local_only(request)
    body = await _body(request, 4096)
    try:
        engine.controls.screen(body.get("type"), body.get("number"), body.get("value"), body.get("down"))
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"ok": True}


def _midi_status():
    return engine.controls.midi.status()


@app.get("/api/midi")
def get_midi(request: Request):
    """MIDI devices on this computer (listed now: Inputs is looking), which are on, and recent messages.
    Side effect: it lists the devices and keeps the hot-plug watch going for 30 s, so only the Inputs page may
    poll it; the main page and Live must never call it (the office opens no MIDI unless asked)."""
    local_only(request)
    midi = engine.controls.midi
    if midi.supported:
        midi.ask()
    return _midi_status()


@app.put("/api/midi")
async def put_midi(request: Request):
    """{"enabled": ["device name", ...]}: turn MIDI devices on (the rest off); {"outputs": {"name": bool}}: turn MIDI
    outputs on or off (the others stay). Remembered in midi.json."""
    local_only(request)
    body = await _body(request, 16 * 1024)
    midi = engine.controls.midi
    if not midi.supported:
        raise HTTPException(400, "MIDI devices aren't supported on this computer yet (Windows only).")
    try:
        if "outputs" in body:
            await run_in_threadpool(midi.set_outputs, body["outputs"])
        if "enabled" in body or "outputs" not in body:
            await run_in_threadpool(midi.set_enabled, body.get("enabled"))
    except projects.ProjectError as e:
        raise HTTPException(400, str(e))
    except ValueError as e:
        raise HTTPException(400, str(e))
    except OSError:
        raise HTTPException(409, "midi.json is busy; try again in a moment.")
    midi.asked_at = time.monotonic()
    return _midi_status()


# ---- MIDI controller profiles (phase 9, section 5: midi_profiles.py, docs/inputs.md "Controller profiles")
@app.get("/api/midi/profiles")
def midi_profile_list(request: Request):
    """The known controller models: [{id, name, maker, verified}]. A device's match is in GET /api/midi."""
    local_only(request)
    return {"profiles": midi_profiles.library().summaries()}


@app.get("/api/midi/profiles/{pid}")
def midi_profile(request: Request, pid: str):
    """One profile as Inputs draws it: every control with its place, MIDI type, channel and number, the lights, the
    sources it was taken from and what isn't confirmed."""
    local_only(request)
    p = midi_profiles.library().public(pid) if midi_profiles.ID_RE.fullmatch(pid or "") else None
    if p is None:
        raise HTTPException(404, "No such controller profile.")
    return p


@app.post("/api/midi/fake")
async def fake_midi(request: Request):
    """The fake MIDI backend (ROOMLIGHTS_FAKE_MIDI=1: the sandbox, tests): {"op": "plug" | "unplug", "device"}
    or {"op": "send", "device", "bytes": [0xB0, 7, 100]}; "out": true plugs or unplugs the output of that name.
    404 with a real backend."""
    local_only(request)
    backend = engine.controls.midi.backend
    if not isinstance(backend, controls.FakeBackend):
        raise HTTPException(404, "Not found")
    body = await _body(request, 16 * 1024)
    op, dev = body.get("op"), body.get("device")
    if not isinstance(dev, str) or not 0 < len(dev) <= 31 or not dev.strip():
        raise HTTPException(400, "device must be a name (1 to 31 characters).")
    try:
        if op in ("plug", "unplug") and body.get("out") is True:
            backend.out_plug(dev, op == "plug")
            delivered = None
        elif op == "plug":
            backend.plug(dev)
            delivered = None
        elif op == "unplug":
            backend.unplug(dev)
            delivered = None
        elif op == "send":
            data = body.get("bytes")
            if not isinstance(data, list) or not 0 < len(data) <= controls.FAKE_BYTES or not all(
                    isinstance(b, int) and not isinstance(b, bool) and 0 <= b <= 255 for b in data):
                raise HTTPException(400, f"bytes must be a list of 1 to {controls.FAKE_BYTES} numbers 0..255.")
            delivered = backend.send(dev, bytes(data))
        else:
            raise HTTPException(400, "op must be plug, unplug or send.")
    except KeyError:
        raise HTTPException(400, "No such fake device.")
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"ok": True, **({"delivered": delivered} if delivered is not None else {})}


@app.get("/api/projects/{pid}/sensors")
def get_project_sensors(request: Request, pid: str):
    """Where the project's sensors stand (people.py's format; the office: mapping/sensors.json) and, as
    "pose", where the Kinect is taken to be (defaults filled in, yaw worked out)."""
    local_only(request)
    from people import SensorPose
    sensors = _proj(engine.store.sensors, pid)
    return {"project": pid, "sensors": sensors, "pose": SensorPose(engine.store.paths(pid)["sensors"]).get("kinect")}


@app.put("/api/projects/{pid}/sensors")
async def save_project_sensors(request: Request, pid: str):
    """{"sensors": {"kinect": {"x", "y", "look_at": [x, y] or "yaw", "mirror"}}}: saved explicitly (the office:
    mapping/sensors.json). The project on the lights uses it at the sensor's next report."""
    local_only(request)
    body = await _body(request, 32 * 1024)
    clean = await run_in_threadpool(_proj, engine.store.set_sensors, pid, body.get("sensors"))
    if pid == engine.project:
        engine._bump(save=False)
    return {"project": pid, "sensors": clean}


@app.get("/api/fx/{fid}/ledshader")
def export_ledshader(request: Request, fid: str):
    """An effect of the project on the lights as a .ledshader file (a download)."""
    from fastapi.responses import JSONResponse
    try:
        doc = engine.export_fx(fid)
    except KeyError:
        raise HTTPException(404, "No such effect.")
    except projects.ProjectError as e:
        raise HTTPException(400, str(e))
    fname = (projects.slug(doc["name"]) or "effect") + ".ledshader"
    return JSONResponse(doc, headers={"Content-Disposition": f'attachment; filename="{fname}"'})


@app.post("/api/fx/import")
async def import_ledshader(request: Request, by: str = None):
    """The body is a .ledshader file: a new effect in the library of the project on the lights (never played).
    {"fx", "unmatched": {"groups": [names], "controls": [names]}}."""
    local_only(request)
    raw = await _raw(request, ledshader.MAX_BYTES)
    try:
        parsed = await run_in_threadpool(ledshader.parse, raw)
        fx, unmatched = await run_in_threadpool(engine.import_fx, parsed, by[:60] if isinstance(by, str) else None)
    except (projects.ProjectError, ValueError) as e:
        raise HTTPException(400, str(e))
    except graph.GraphError as e:
        raise HTTPException(400, str(e))
    except OSError:
        raise HTTPException(409, "The effects file is busy; try again in a moment.")
    return {"fx": fx, "unmatched": unmatched}


# ---------------------------------------------------------- node graphs ----
# The site's node editor (web/graph.js) builds effects as graphs (graph.py, docs/node-graph.md).
EXAMPLES = Path(__file__).parent / "graphs" / "examples"
FLASHING = Path(__file__).parent / "graphs" / "flashing"     # examples that flash (Calm off only): the studio's list, not MCP's


@app.get("/api/nodes")
def get_nodes():
    """Every node type the editor can place (inputs, outputs, params), built from graph.py."""
    return graph.schema()


@app.get("/api/graph/examples")
def graph_examples():
    out = []
    for folder, flashes in ((EXAMPLES, False), (FLASHING, True)):
        for f in sorted(folder.glob("*.json")):
            try:
                g = json.loads(f.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            out.append({"id": f.stem, "name": g.get("name") or f.stem.replace("_", " ").title(),
                        "description": g.get("description", ""), "graph": g, **({"flashes": True} if flashes else {})})
    return out


@app.post("/api/graph/validate")
def graph_validate(body: dict = Depends(_json_sent)):
    errors = graph.validate(body.get("graph"))
    return {"ok": not errors, "errors": errors}


def _show_colors():
    try:
        status = engine.mode.status() or {}
    except Exception:
        status = {}
    return [c for c in status.get("colors") or [] if isinstance(c, str)] or ["#ff3f12", "#ffa02b", "#33ffcc", "#5332ff"]


def _graph_call(fn, *args, **kw):
    """Run a graph evaluation for the editor: a bad graph is a 400 with readable errors, never a 500."""
    try:
        return fn(*args, **kw)
    except graph.GraphError as e:
        raise HTTPException(400, {"message": str(e), "errors": e.errors})
    except Exception as e:
        msg = f"the graph couldn't be evaluated: {type(e).__name__}"
        raise HTTPException(400, {"message": msg, "errors": [{"node": None, "message": msg}]})


@app.post("/api/graph/previews")
def graph_previews(body: dict = Depends(_json_sent), request: Request = None):
    """A short colour strip per node of a draft graph, at this moment, in the colours on show now."""
    _live_video_is_local(request, body.get("graph"))
    return _graph_call(graph.previews, body.get("graph"), scenes.ROOM.get("positions"),
                       make_look(_show_colors(), "graph"), samples=graph.parse_samples(body.get("samples")))


def _draft_heads(g):
    nodes = g.get("nodes") if isinstance(g, dict) else None
    if not isinstance(nodes, list) or not any(isinstance(n, dict) and n.get("type") == "aim" for n in nodes):
        return None
    return _heads_of(engine.project, True)


def _heads_of(pid, none=False):
    """The heads of a project that effects may aim (graph.Aimer.heads), or None. none: also when there are none."""
    try:
        heads = desk.room(pid)[0].for_effects()
    except (projects.ProjectError, OSError, ValueError):
        return None
    return heads if none or heads[0] else None


@app.post("/api/graph/frame")
def graph_frame(body: dict = Depends(_json_sent), request: Request = None):
    """The draft graph on every tube (120 samples each, show order) for the studio's live 3D preview;
    read-only. body: graph, node (preview that node instead of the Output), client (keeps Trail/Smooth/
    Hits state between calls), t (seconds). With the node Aim: "heads" too, as in the live feed ({}: no head may be aimed)."""
    _live_video_is_local(request, body.get("graph"))
    look = make_look(_show_colors(), "graph")
    look["calm"] = bool(getattr(engine, "calm", False))
    res = _graph_call(graph.frame, body.get("graph"), scenes.ROOM.get("positions"), look,
                      node=body.get("node"), client=body.get("client"), t=body.get("t"),
                      bounds=scenes.ROOM.get("bounds"), heads=None if request is not None and is_remote(request) else _draft_heads(body.get("graph")))
    aims = res.pop("aims", None)
    if aims is not None and not (request is not None and is_remote(request)):      # (the node Aim: the heads turn in the preview, too)
        res["heads"] = desk.draft_heads(str(body.get("client"))[:64], aims, look["calm"])
    ppl = getattr(engine, "people", None)            # the studio's 3D view draws them where the graph sees them
    res["people"] = ppl.snapshot() if ppl else []
    return res


# ------------------------------------------------------------- projection ----
# Projection mapping (phase 13, projection.py, docs/projection.md): a project's outputs, sources and surfaces (the
# projection section, projects.clean_projection), what plays on each surface now (the live state, in memory), and the
# output windows (web/output.html) that say they're open. Office network only; output windows on other PCs of the network
# read the live state, the server's clock and the media files, and send their heartbeats.
PROJECTION_PUT = projects.MAX_PROJ_JSON + 64 * 1024
PROJECTION_WRITE_IDLE = 1.0                            # s: a saved section is written to disk once no save came for this long
_PROJECTION_LOCK = threading.Lock()


@app.get("/api/time")
def get_time(request: Request):
    """The server's clock, {"t": seconds (time.time())}: output windows measure their offset to it (best of 5)."""
    local_only(request)
    from fastapi.responses import JSONResponse
    return JSONResponse({"t": time.time()}, headers={"Cache-Control": "no-store"})


def _pj(fn, *args, **kw):
    """_proj for the projection hub: Busy (a show controls the projection) is a 409, NoOutput a 404."""
    def call():
        try:
            return fn(*args, **kw)
        except projection.Busy as e:
            raise HTTPException(409, str(e)) from None
        except projection.NoOutput as e:
            raise HTTPException(404, str(e)) from None
    return _proj(call)


@app.get("/api/projects/{pid}/projection")
def get_projection(request: Request, pid: str):
    """{"project", "projection": {"canvas", "outputs", "sources", "mappings", "scenes", "active"}, "rev"} (rev:
    projection_rev[pid] of /api/state and of /ws projection_doc). Served from bytes made once per change (the section
    can be megabytes and every output window reads it after a save), with an ETag: If-None-Match gets a 304."""
    local_only(request)
    with _PROJECTION_LOCK:                               # (a save sets the section, then moves the rev, under this lock:
        raw, doc, gen = _proj(engine.store.projection_snapshot, pid)   # the doc, its generation and the rev are read
        rev = engine.projection_rev_of(pid)              # together, never a new doc with an old rev; the doc is never
    if raw is None:                                      # changed once saved, so it is encoded outside the lock)
        raw = engine.store.projection_encode(pid, doc, gen)
    tag = f'"{gen}.{rev}"'
    if request.headers.get("if-none-match") == tag:
        return Response(status_code=304, headers={"ETag": tag, "Cache-Control": "no-cache"})
    with _PROJ_GET_LOCK:
        hit = _PROJ_GET.get(pid)
        if hit is None or hit[0] != tag:
            body = b'{"project":' + json.dumps(pid).encode() + b',"projection":' + raw + b',"rev":' + str(rev).encode() + b"}"
            hit = _PROJ_GET[pid] = (tag, body, gzip.compress(body, 5))
    headers = {"ETag": tag, "Cache-Control": "no-cache", "Vary": "Accept-Encoding"}
    if "gzip" in request.headers.get("accept-encoding", "") and len(hit[1]) > 800:
        return Response(hit[2], media_type="application/json", headers={**headers, "Content-Encoding": "gzip"})
    return Response(hit[1], media_type="application/json", headers=headers)


_PROJ_GET = {}                                         # pid -> (ETag, JSON bytes, gzip bytes) of the last GET
_PROJ_GET_LOCK = threading.Lock()


@app.put("/api/projects/{pid}/projection")
async def save_projection(request: Request, pid: str):
    """{"projection": {...}} -> {"project", "rev", "changed"}. The editor sends the whole section with every live edit (at
    most 20 a second): it is cleaned once, kept in memory and written to disk once no save has come for a second; nothing
    happens when nothing changed. A change moves projection_rev[pid] (/ws: projection_doc), so open output windows and
    editors read it again (GET)."""
    local_only(request)
    raw = await _raw(request, PROJECTION_PUT)

    def save():
        body = _parse_body(raw)                          # (a big one: right after a live frame, and cleaned in the same gap)
        if not isinstance(body.get("projection"), dict):
            raise HTTPException(400, "Send {\"projection\": {\"canvas\", \"outputs\", \"sources\", \"mappings\", "
                                     "\"scenes\", \"active\"}}.")
        text = []                                        # (_parse_body checked its values: cleaned once, encoded once)
        new = projects.clean_projection(body["projection"], checked=True, text=text)
        with _PROJECTION_LOCK:                           # (the hub gets the doc in the order they were saved)
            cur = engine.store.projection(pid)
            if new == cur:
                return cur, False
            clean = engine.store.set_projection(pid, new, clean=True, defer=PROJECTION_WRITE_IDLE, text=text[0])
            engine.projection_changed(pid, clean)
            return clean, True

    def put():
        _clean, changed = _proj(save)
        return {"project": pid, "rev": engine.projection_rev_of(pid), "changed": changed}
    return await _coalesced(pid, "put", raw, put)


# Saves of a project's projection section (PUT and PATCH) go one at a time per project. While one is being applied, the
# next waits unparsed; a newer one replaces it, and the replaced one gets a 409 with the current rev (its edit wasn't
# applied: the editor reads the section again and sends its edit again), unless its body is the same bytes. A
# PUT of the bytes just applied, with nothing saved since, isn't parsed again. So an editor sending faster than a big
# section can be cleaned costs one clean at a time, never a queue of them.
_PROJ_SAVES = {}                                         # pid -> {"busy", "pending": {"kind", "raw", "fn", "futs"}, "last"}


class _Superseded(Exception):
    pass


async def _coalesced(pid, kind, raw, fn):
    slot = _PROJ_SAVES.setdefault(pid, {"busy": False, "pending": None, "last": None})
    last = slot["last"]
    if kind == "put" and last is not None and last[0] == raw and last[1] == engine.projection_rev_of(pid):
        return {**last[2], "changed": False}
    fut = asyncio.get_running_loop().create_future()
    old = slot["pending"]
    futs = [fut]
    if old is not None:
        if old["kind"] == kind and old["raw"] == raw:   # (the same body again: one reply for both)
            futs += old["futs"]
        else:                                            # (its edit is never applied: a 409, the editor reads it again)
            for f in old["futs"]:
                if not f.done():
                    f.set_exception(_Superseded())
    slot["pending"] = {"kind": kind, "raw": raw, "fn": fn, "futs": futs}
    if not slot["busy"]:
        slot["busy"] = True
        asyncio.get_running_loop().create_task(_drain(pid, slot))
    try:
        return await fut
    except _Superseded:
        return JSONResponse({"detail": "A newer edit replaced this one before it was applied: read the setup again.",
                             "rev": engine.projection_rev_of(pid)}, 409)


async def _drain(pid, slot):
    try:
        while slot["pending"] is not None:
            job, slot["pending"] = slot["pending"], None
            try:
                out = await run_in_threadpool(job["fn"])
            except BaseException as e:                   # (HTTPException, a 409: to each waiter)
                for f in job["futs"]:
                    if not f.done():
                        f.set_exception(e)
                continue
            if isinstance(out, dict):
                slot["last"] = (job["raw"], engine.projection_rev_of(pid), out) if job["kind"] == "put" else None
                if job["kind"] == "put" and out.get("changed") or job["kind"] == "patch":
                    _wake_ws()
            for f in job["futs"]:
                if not f.done():
                    f.set_result(out)
    finally:
        slot["busy"] = False


PROJECTION_PATCH = 256 * 1024                          # bytes: a PATCH body at most


class _RevConflict(Exception):
    def __init__(self, rev):
        self.rev = rev


@app.patch("/api/projects/{pid}/projection")
async def patch_projection(request: Request, pid: str):
    """{"rev": the rev the edit is based on, "set": [{"kind": canvas|output|source|mapping|surface|scene, "mapping": id
    (a surface's), "id": id, "value": object | null (delete)}] (at most 16)} -> {"project", "rev", "set": the set as
    applied, cascades included, "active"; with a stale base also "base_rev" and "between"}. Only the objects in
    the set are cleaned (projects.patch_projection), so an editor dragging one surface of a big setup costs little.
    409 {"detail", "rev"} when rev isn't the current one (read it again and send the edit again); 413 over 256 kB.
    /ws projection_doc carries the set as applied ({"base", "set"}) when it is at most 64 kB."""
    local_only(request)
    try:
        raw = await _raw(request, PROJECTION_PATCH)
    except HTTPException as e:
        raise HTTPException(413, f"Too big (at most {PROJECTION_PATCH // 1024} kB): send the whole setup with PUT.") \
            if e.status_code == 400 else e

    def go():
        try:
            return _proj(apply)
        except _RevConflict as c:
            return JSONResponse({"detail": "The projection setup changed meanwhile: read it again and send the edit "
                                           "again.", "rev": c.rev}, 409)

    def apply():
        if re.search(rb'"rev"\s*:\s*-?\d{19}', raw[:4096]):   # (a number that size isn't JSON this server reads)
            raise HTTPException(400, "rev must be the whole number GET or the last save replied with.")
        body = _parse_body(raw)
        rev = body.get("rev")
        if isinstance(rev, bool) or not isinstance(rev, int) or not 0 <= rev < 1 << 63:
            raise HTTPException(400, "rev must be the whole number GET or the last save replied with.")
        if "set" not in body:
            raise HTTPException(400, "Send {\"rev\": the rev the edit is based on, \"set\": [{\"kind\", \"id\", "
                                     "\"value\"}]}.")
        with _PROJECTION_LOCK:
            engine.store.projection(pid)                 # (404 for a project that isn't there)
            cur = engine.projection_rev_of(pid)
            stale = rev != cur                           # (an older rev: applied if nothing it touches changed since)
            if stale and not engine.projection_patch_ok(pid, rev, body["set"]):
                raise _RevConflict(cur)
            between = engine.projection_set_since(pid, rev) if stale else None
            try:
                new, applied, active = engine.store.patch_projection(pid, body["set"], defer=PROJECTION_WRITE_IDLE)
            except projects.ProjectError:
                if stale:                                # (it may only fit the section it was made for: read it again)
                    raise _RevConflict(cur) from None
                raise
            engine.projection_changed(pid, new, patch=None if active else applied)
            # `set` is the set as applied: the cleaned values and what a delete changed elsewhere, as /ws sends it.
            out = {"project": pid, "rev": engine.projection_rev_of(pid), "set": applied,
                   "active": new["active"]}
            if stale:                                    # (the steps since its base, for the editor to apply before its
                out["base_rev"] = rev                    # own set; left out when they are more than a set carries)
                if between is not None:
                    out["between"] = between[0]
            return out
    return await _coalesced(pid, "patch", raw, go)


@app.get("/api/projects/{pid}/projection/live")
def get_projection_live(request: Request, pid: str):
    """What plays now: {"rev", "test", "looks": [...], "next": [...]} (projection.py)."""
    local_only(request)
    return _pj(engine.projection.live, pid)


async def _proj_call(request, fn, *args):
    live = await run_in_threadpool(_pj, fn, *args)
    _wake_ws()
    return live


@app.post("/api/projects/{pid}/projection/scene")
async def projection_scene(request: Request, pid: str):
    """{"scene": id, "fade"?: s (0-30; default the scene's own; with Calm on at least 0.5)} -> the live state. 409 while a
    show controls the projection."""
    local_only(request)
    body = await _body(request, 4096)
    return await _proj_call(request, engine.projection.scene, pid, body.get("scene"), body.get("fade"), _by(request, body))


@app.post("/api/projects/{pid}/projection/switch")
async def projection_switch(request: Request, pid: str):
    """{"surface": id | "*", "source": id | null (black), "fade"?: s} -> the live state. 409 while a show controls the
    projection."""
    local_only(request)
    body = await _body(request, 4096)
    if "source" not in body:
        raise HTTPException(400, "Send {\"surface\": id or \"*\", \"source\": id or null, \"fade\": seconds}.")
    return await _proj_call(request, engine.projection.switch, pid, body.get("surface"), body.get("source"),
                            body.get("fade"), _by(request, body))


@app.post("/api/projects/{pid}/projection/black")
async def projection_black(request: Request, pid: str):
    """{"fade"?: s (default 2)}: every surface to black -> the live state."""
    local_only(request)
    body = await _body(request, 4096)
    return await _proj_call(request, engine.projection.black, pid, body.get("fade"), _by(request, body))


@app.post("/api/projects/{pid}/projection/setup")
async def projection_setup(request: Request, pid: str):
    """{"fade"?: s (default 0; with Calm on at least 0.5)}: the active mapping with its setup feeds -> the live state."""
    local_only(request)
    body = await _body(request, 4096)
    return await _proj_call(request, engine.projection.setup, pid, body.get("fade"), _by(request, body))


@app.post("/api/projects/{pid}/projection/test")
async def projection_test(request: Request, pid: str):
    """{"pattern": "grid" | "bars" | "blend" | "numbers" | "sync" | null, "output"?: id}: the output windows (or that
    output's) draw that test pattern over everything (null: back to the content). Kept in memory only. -> the live
    state."""
    local_only(request)
    body = await _body(request, 4096)
    if "pattern" not in body:
        raise HTTPException(400, "Send {\"pattern\": a pattern name or null}.")
    return await _proj_call(request, engine.projection.test, pid, body["pattern"], body.get("output"))


@app.post("/api/projects/{pid}/projection/windows")
async def projection_heartbeat(request: Request, pid: str):
    """An output window's heartbeat (every 2 s): {"output", "width", "height", "screen", "fps", "offset_ms", "hidden",
    "errors": [..], "id"?} -> {"ok": true, "t": server time}. 404 for an output the project doesn't have."""
    local_only(request)
    body = await _body(request, 16 * 1024)
    host = getattr(request.client, "host", None)
    return await run_in_threadpool(_pj, engine.projection.heartbeat, pid, body, host)


@app.get("/api/projects/{pid}/projection/windows")
def projection_windows(request: Request, pid: str):
    """{"windows": [...]}: the output windows of the project seen in the last 6 s."""
    local_only(request)
    return {"windows": _pj(engine.projection.windows, pid)}


# ------------------------------------------------------------- videos and images ----
# The Video / Image node's library (media.py). Office network only, like everything that stores files.
def _media_uses():
    """{media id: [names of the saved effects that use it, and of the projection sources that show it, in every
    project]}"""
    uses, saved = {}, []
    for p in engine.store.list():
        try:
            saved += json.loads(engine.store.paths(p["id"])["fx"].read_text(encoding="utf-8")).get("custom") or []
        except (OSError, ValueError, AttributeError, TypeError, projects.ProjectError):
            continue
    for x in saved:
        g = x.get("graph") if isinstance(x, dict) else None
        for n in (g.get("nodes") if isinstance(g, dict) else None) or []:
            mid = (n.get("params") or {}).get("media") if isinstance(n, dict) and n.get("type") == "media" else None
            if mid and x.get("name") not in uses.setdefault(str(mid), []):
                uses[str(mid)].append(x.get("name"))
    for u in engine.store.projection_uses():
        name = f"{u['name']} (projection, {u['project_name']})"
        if name not in uses.setdefault(u["media"], []):
            uses[u["media"]].append(name)
    return uses


@app.get("/api/media")
def get_media(request: Request, brief: str = "0"):
    """The videos and images the Video / Image node can show: {"media": [{"id", "name", "kind", "w", "h", "seconds",
    "trimmed", "state": "ready" | "working" (progress 0..1) | "failed" (message), "used_by": [effect names]}]}.
    ?brief=1 (output windows): the list only, without used_by (no project files are read)."""
    local_only(request)
    if brief not in ("0", "1", "", "true", "false"):
        raise HTTPException(400, "brief must be 1 (the list only) or 0.")
    if brief in ("1", "true"):
        return {"media": engine.media.list()}
    uses = _media_uses()
    return {"media": [{**m, "used_by": uses.get(m["id"], [])} for m in engine.media.list()],
            "max_seconds": media.MAX_SECONDS, "max_bytes": media.MAX_UPLOAD,
            "max_originals": media.MAX_ORIGINALS, "originals_bytes": engine.media.originals_bytes()}


@app.post("/api/media")
async def add_media(request: Request, name: str = ""):
    """The file itself as the request body, ?name=clouds.mp4. Returns its entry (GET /api/media): decoding goes on in
    the background, poll until its state is "ready"."""
    local_only(request)
    size = request.headers.get("content-length") or ""
    too_big = f"The file is too big (at most {media.MAX_UPLOAD >> 20} MB)."
    if size.isdigit() and int(size) > media.MAX_UPLOAD:
        raise HTTPException(400, too_big)
    try:
        path, digest, got, kept = engine.media.tmp(int(size) if size.isdigit() else 0), hashlib.sha256(), 0, False
    except media.MediaError as e:
        raise HTTPException(400, str(e))
    try:
        check = 0
        with open(path, "wb") as f:
            async for chunk in request.stream():
                got += len(chunk)
                if got > media.MAX_UPLOAD:
                    raise HTTPException(400, too_big)
                if got - check >= media.ROOM_CHECK:           # (the disk filling up meanwhile, other uploads)
                    check = got
                    await run_in_threadpool(engine.media.room, path, got)
                digest.update(chunk)
                f.write(chunk)
        engine.media.received(path)
        kept = True                                        # (add() removes the file itself)
        return await run_in_threadpool(engine.media.add, path, name, digest.hexdigest())
    except media.MediaError as e:
        raise HTTPException(400, str(e))
    except ClientDisconnect:
        raise HTTPException(400, "The upload was interrupted.")
    finally:
        engine.media.received(path)
        if not kept:
            path.unlink(missing_ok=True)


@app.get("/api/media/{mid}/thumb")
def media_thumb(request: Request, mid: str):
    local_only(request)
    p = engine.media.thumb(mid)
    if p is None:
        raise HTTPException(404, "No such video or image.")
    return FileResponse(p, media_type="image/jpeg", headers={"Cache-Control": "max-age=86400"})


def _byte_range(text, size):
    """A Range header for a file of size bytes: (start, end), or None for the whole file (another unit, several ranges,
    not a range at all: a server may ignore those). ValueError: it asks for bytes the file doesn't have (416)."""
    m = re.fullmatch(r"\s*bytes\s*=\s*([0-9]{0,18})\s*-\s*([0-9]{0,18})\s*", text or "", re.I)
    if not m or not (m[1] or m[2]):
        return None
    if not m[1]:                                       # (the last n bytes)
        start, end = max(0, size - int(m[2])), size
    else:
        start, end = int(m[1]), min(size, int(m[2]) + 1) if m[2] else size
        if m[2] and int(m[2]) < start:
            return None
    if start >= size or start >= end:
        raise ValueError("no such bytes")
    return start, end


class SharedFileResponse(FileResponse):
    """FileResponse that opens the file with media.open_shared: a window streaming an original doesn't keep it from
    being deleted (Windows). Several ranges in one request get the whole file (200), which a client must accept.
    It answers by itself: Starlette's own steps are private and have changed between versions."""

    async def __call__(self, scope, receive, send):
        import anyio
        from starlette.datastructures import Headers, MutableHeaders
        asked, size = Headers(scope=scope), self.stat_result.st_size
        headers, status, span = MutableHeaders(raw=list(self.raw_headers)), 200, None
        same = asked.get("if-range")
        if asked.get("range") and (same is None or same in (headers.get("etag"), headers.get("last-modified"))):
            try:
                span = _byte_range(asked["range"], size)
            except ValueError:
                res = Response(status_code=416, headers={"Content-Range": f"bytes */{size}"})
                return await res(scope, receive, send)
        start, end = span or (0, size)
        if span:
            status = 206
            headers["content-range"] = f"bytes {start}-{end - 1}/{size}"
            headers["content-length"] = str(end - start)
        if scope["method"].upper() == "HEAD":
            await send({"type": "http.response.start", "status": status, "headers": headers.raw})
            await send({"type": "http.response.body", "body": b"", "more_body": False})
            return
        async with anyio.wrap_file(await anyio.to_thread.run_sync(media.open_shared, self.path)) as file:
            await send({"type": "http.response.start", "status": status, "headers": headers.raw})
            await file.seek(start)
            while start < end:
                chunk = await file.read(min(self.chunk_size, end - start))
                if not chunk:                          # (shorter than it was: the connection ends early)
                    break
                start += len(chunk)
                await send({"type": "http.response.body", "body": chunk, "more_body": True})
            await send({"type": "http.response.body", "body": b"", "more_body": False})


@app.api_route("/api/media/{mid}/file", methods=["GET", "HEAD"])
def media_file(request: Request, mid: str):
    """The original file (output windows play it), with range requests for seeking and a long cache (a media id comes
    from the file's content, so it never changes). 404 for an item uploaded before originals were kept."""
    local_only(request)
    f = engine.media.file(mid)
    if f is None:
        raise HTTPException(404, "No such video or image, or only its LED frames are kept (upload it again for projectors).")
    path, ctype = f
    try:
        st = path.stat()
    except OSError:                                    # (deleted meanwhile)
        raise HTTPException(404, "No such video or image.") from None
    return SharedFileResponse(path, media_type=ctype, stat_result=st,
                              headers={"Cache-Control": "public, max-age=31536000, immutable"})


@app.delete("/api/media/{mid}")
def delete_media(request: Request, mid: str, force: bool = False):
    """409 while saved effects or projection sources use it ({"message", "used_by": [names], "projection": [{"project",
    "project_name", "source", "name"}]}), unless ?force=true: effects go black where it was, and the projection sources
    that show it stay (output windows show it as deleted, the editor marks the source)."""
    local_only(request)
    used = _media_uses().get(mid)
    if used and not force and mid in engine.media.items:
        raise HTTPException(409, {"message": "Used by " + ", ".join(map(str, used)) + ".", "used_by": used,
                                  "projection": engine.store.projection_uses(mid)})
    if not engine.media.delete(mid):
        raise HTTPException(404, "No such video or image.")
    return {"ok": True}


@app.get("/api/ndi")
def get_ndi(request: Request):
    """NDI sources on the network, for the NDI node: {"available": is NDI installed on this PC, "sources": [{"name",
    "connected"}]}. The first call waits up to 2 s for them to be found."""
    local_only(request)
    return {"available": engine.ndi.available, "sources": [{"name": n, "connected": engine.ndi.connected(n)}
                                                           for n in engine.ndi.sources(wait=2.0)]}


def _live_video_is_local(request, g):
    """A graph from the internet can't read NDI sources (someone's screen may be one) or the uploaded files."""
    nodes = g.get("nodes") if isinstance(g, dict) else None
    if any(isinstance(n, dict) and n.get("type") in ("ndi", "media") for n in (nodes if isinstance(nodes, list) else [])) and is_remote(request):
        raise HTTPException(403, "Video and NDI only work from the same network as Lightshaders")


# ------------------------------------------------------------- people ----
# The Person node's input (people.py): simulated people (the studio's 3D view) and a sensor (the Kinect).
@app.get("/api/people")
def get_people():
    return engine.people.status()


@app.post("/api/people/sim")
def people_sim(request: Request, body: dict = Depends(_json)):
    """body: {"people": [{"x", "y", "slot"?}] (layout metres; anyone not listed leaves), "walk": bool?}. From the internet they move
    the effects, but no moving head follows them."""
    body = body if isinstance(body, dict) else {}
    walk = body.get("walk")
    return engine.people.set_sim(body.get("people"), walk if isinstance(walk, bool) else None, is_remote(request))


@app.post("/api/people/sensor")
def people_sensor(request: Request, body: dict = Depends(_json)):
    """A people sensor on the same network (tools/kinect_sender.py): {"source": "kinect", "people": [{"id",
    "f", "r", "h"?}] (metres forward/right along the floor from the camera), "info": {...}, "grid"?: {...}}.
    Where the camera stands is mapping/sensors.json (people.SensorPose)."""
    local_only(request)
    body = body if isinstance(body, dict) else {}
    return engine.people.set_sensor(body.get("source"), body.get("people"), body.get("info"), body.get("grid"))


@app.get("/api/people/sensor")
def people_sensor_status(grid: bool = False):
    """The last sensor report (age in s, pose, info, people in room metres; grid = its top-down debug map)."""
    return engine.people.sensor_status(with_grid=grid) or {}


@app.get("/api/sound")
def get_sound(request: Request):
    """The microphone the room is heard through (sound.py): {"choose", "mic", "mics", "error"}. choose false: the office, which
    hears through its light cube."""
    local_only(request)
    return engine.sound.state() if engine.sound else {"choose": False, "mic": None, "mics": [], "error": None}


@app.post("/api/sound")
async def set_sound(request: Request):
    """{"mic": a name from "mics", or null for none}: listen through that one from now on."""
    local_only(request)
    body = await _body(request, 4096)
    if not engine.sound or "mic" not in body:
        raise HTTPException(400, {"en": "The microphone can't be chosen here.", "sv": "Mikrofonen kan inte väljas här."})
    try:
        out = await run_in_threadpool(engine.sound.choose, body["mic"])
    except ValueError as e:
        raise HTTPException(400, {"en": str(e), "sv": "Ange en mikrofons namn, eller null."})
    except OSError:
        raise HTTPException(409, {"en": "The choice couldn't be saved. Try again in a moment.",
                                  "sv": "Valet kunde inte sparas. Försök igen om en stund."})
    engine._bump("chose another microphone" if body["mic"] else "turned the microphone off", body.get("by"), save=False)
    return out


SENDER_FILE = Path(__file__).parent / "tools" / "kinect_sender.py"


@app.get("/kinect_sender.py")
def kinect_sender(request: Request):
    """The sender script for the PC the Kinect is plugged into, with this server's address filled in."""
    local_only(request)
    from fastapi.responses import PlainTextResponse
    text = SENDER_FILE.read_text(encoding="utf-8")
    here = f"{request.url.scheme}://{request.url.netloc}"
    text = text.replace('DEFAULT_SERVER = "http://127.0.0.1:8080"', f'DEFAULT_SERVER = "{here}"', 1)
    return PlainTextResponse(text, headers={"Content-Disposition": 'attachment; filename="kinect_sender.py"'})


LAYOUT_FILE = paths.DATA / "mapping" / "layout.json"


# ------------------------------------------------------------ the guide ----
# API.md is the start page for anyone's Claude: the site's <head>, /openapi.json and Order point to /llms.txt.
GUIDES = {"node-graph.md", "inputs.md", "outputs.md", "projects.md", "timeline.md"}


def _guide(request, path):
    from fastapi.responses import PlainTextResponse
    local_only(request)
    here = f"{request.url.scheme}://{request.url.netloc}"
    return PlainTextResponse(mcp_guide.for_install(path.read_text(encoding="utf-8"), mcp_guide.installed_office(), here))


@app.get("/llms.txt")
def guide_start(request: Request):
    """The API guide (API.md), with the address it was asked at filled in."""
    return _guide(request, Path(__file__).parent / "API.md")


@app.get("/guide/{name}")
def guide_page(request: Request, name: str):
    """A detail page of the guide: node-graph.md, inputs.md, outputs.md, projects.md or timeline.md."""
    if name not in GUIDES:
        raise HTTPException(404, "No such guide. Start at /llms.txt")
    return _guide(request, Path(__file__).parent / "docs" / name)


# ------------------------------------------------------------ MCP ----
# A colleague's Claude makes effects through POST /mcp (mcp_server.py has the tools and their rules).
mcp = mcp_server.Mcp(lambda: engine, lambda pid: _proj_positions(pid), log)


# The assistant (docs/assistant.md): a Claude with the setup key also gets mcp_setup.py's tools; assistant.py keeps the log of
# what it did, undo, the key and the switch "Live on the lights".
class _Saves:
    """What assistant.Things saves through: the pages' own functions."""
    projection_lock, projection_idle = _PROJECTION_LOCK, PROJECTION_WRITE_IDLE
    wake, saved = staticmethod(lambda: _wake_ws()), staticmethod(_saved)
    desk, looks_saved = staticmethod(lambda: desk), staticmethod(lambda pid: _looks_saved(pid))

    @staticmethod
    def save_show(pid, sid, show, check):
        return _paced(lambda: _put_show(pid, sid, show, check))


assist = assistant.Assistant(lambda: engine, _Saves, mcp, log)
desk = programmer.Desk(lambda: engine, _proj_positions, log)
mcp.setup = mcp_setup.Setup(mcp, assist, lambda pid: _proj_positions(pid), lambda pid: _patch_of(pid))


def _own_page_only(request):
    """local_only, and not for a public name that somebody points at this PC (DNS rebinding): the key and the switch are here."""
    local_only(request)
    origin = request.headers.get("origin")
    if not all(mcp_server.own_origin(x) for x in ("http://" + request.headers.get("host", ""), *([origin] if origin else []))):
        raise HTTPException(403, "Only from Lightshaders' own address")


def _assist_view():
    return assist.view(mcp.setup.for_page)


@app.get("/api/assistant")
def get_assistant(request: Request):
    """What the assistant did, and the switch (docs/assistant.md)."""
    _own_page_only(request)
    return _assist_view()


@app.post("/api/assistant")
async def post_assistant(request: Request):
    """{"live": bool, "by"?}: the switch "Live on the lights"."""
    _own_page_only(request)
    body = await _body(request, 4096)
    if not isinstance(body.get("live"), bool):
        raise HTTPException(400, "Send {\"live\": true or false}.")
    await run_in_threadpool(assist.set_live, body["live"], _by(request, body))
    return await run_in_threadpool(_assist_view)


@app.post("/api/assistant/undo/{eid}")
async def undo_assistant(request: Request, eid: str):
    """Put back what one change of the assistant changed. 409 {"detail": {"en", "sv"}} when it can't."""
    _own_page_only(request)
    body = await _body(request, 4096)
    try:
        await run_in_threadpool(assist.undo, int(eid) if eid.isdecimal() and len(eid) < 16 else -1, _by(request, body))
    except assistant.Refused as e:
        raise HTTPException(409, {"en": e.en, "sv": e.sv})
    except (mcp_server.ToolError, projects.ProjectError, timeline.InUse) as e:
        raise HTTPException(409, {"en": str(e), "sv": str(e)})
    except OSError:
        raise HTTPException(409, {"en": "A project file is busy; try again in a moment.",
                                  "sv": "En projektfil är upptagen. Försök igen om en stund."})
    return await run_in_threadpool(_assist_view)


@app.post("/api/assistant/key")
async def assistant_key(request: Request):
    """{"new"?: true}: the setup key and how to connect with it. Asked for with a click, so it isn't in every answer."""
    _own_page_only(request)
    body = await _body(request, 4096)
    try:
        key = await run_in_threadpool(assist.key, body.get("new") is True)
    except OSError:
        raise HTTPException(409, {"en": "The setup key's file is busy; try again in a moment.",
                                  "sv": "Nyckelns fil är upptagen. Försök igen om en stund."})
    if body.get("new") is True:
        TERMINAL.key_changed()
    here = f"{request.url.scheme}://{request.url.netloc}"
    here = here if mcp_server.own_origin(here) else address()
    return {"key": key, "address": here + "/mcp",
            "command": f'claude mcp add --transport http --scope user room-lights {here}/mcp --header "X-Lightshaders-Key: {key}"'}


@app.post("/mcp")
async def mcp_message(request: Request):
    """The MCP server for Claude: one JSON-RPC message in, one JSON answer out."""
    from fastapi.responses import JSONResponse, Response
    local_only(request)
    origin = request.headers.get("origin")
    if origin is not None and not mcp_server.own_origin(origin):
        raise HTTPException(403, "Only from Lightshaders' own pages, not from another website")
    if request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
        raise HTTPException(415, "Send application/json")
    raw = await _raw(request, mcp_server.MAX_BODY)
    gone = threading.Event()                         # the Claude cancelled, or its connection broke: nothing is played or saved
    work = asyncio.ensure_future(run_in_threadpool(_mcp_call, raw, request.headers,
                                                   f"{request.url.scheme}://{request.url.netloc}", gone))
    try:
        while not (await asyncio.wait({work}, timeout=0.2))[0]:
            if not gone.is_set() and await request.is_disconnected():
                gone.set()
    finally:
        gone.set()
    status, answer = work.result()
    return Response(status_code=status) if answer is None else JSONResponse(answer, status_code=status)


def _mcp_call(raw, headers, here, gone):
    if len(raw) > 100 * 1024:
        timeline.between_frames()                    # (a big body is parsed in one go: right after a live frame)
    mcp_server.mcp_preview.ASKED.gone = gone
    try:
        return mcp.handle(raw, headers, here)
    finally:
        mcp_server.mcp_preview.ASKED.gone = None


@app.get("/mcp", include_in_schema=False)
@app.delete("/mcp", include_in_schema=False)
def mcp_other(request: Request):
    """There are no streams to open and no sessions to end."""
    local_only(request)
    raise HTTPException(405, "This is the address for Claude (MCP): POST only.", headers={"Allow": "POST"})


@app.get("/room-lights.mcpb")
def mcp_extension(request: Request):
    """The extension for the Claude desktop app, with the address it's downloaded from filled in."""
    from fastapi.responses import Response
    local_only(request)
    data = mcp_server.extension(f"{request.url.scheme}://{request.url.netloc}", address())
    return Response(data, media_type="application/octet-stream",
                    headers={"Content-Disposition": 'attachment; filename="room-lights.mcpb"', "Cache-Control": "no-cache"})


@app.get("/api/layout")
def get_layout():
    """Where every ceiling LED is (mapping/layout.json, metres; x along the beams, y between them,
    z below the ceiling), for the site's 3D view. Tubes in show order, like the live preview."""
    if engine.project != projects.OFFICE or any(projects.is_network(d) for d in engine.registry.adopted):
        return _layout_answer(engine.project)          # (unmapped strips get lines)
    try:
        lay = json.loads(engine.layout_file.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise HTTPException(404, "no layout yet")
    return {"beams": lay.get("beams"), "cube": lay.get("cube"),
            "tubes": [{"name": t["controller"], "output": t["output"], "n": t["leds"],
                       "xyz": [round(float(v), 2) for v in projects.scan_points(t).reshape(-1)]} for t in lay["tubes"]]}


# ------------------------------------------------------------- LED scan ----
# web/scan.html on a phone (over the HTTPS Funnel address: browsers only give camera access on HTTPS)
# photographs the ceiling while Lightshaders lights 8 LEDs at a time. Every call needs the key printed
# in the log at startup, because the Funnel address is public.
scan, scan_prev = None, None


def scan_key(request):
    if request.query_params.get("k") != ledscan.TOKEN:
        raise HTTPException(403, "LED scan: wrong or missing key")


def scan_end():
    global scan
    if scan:
        scan.stop()
        scan = None
    if engine.mode_id == "wled" and scan_prev:
        engine.set_mode(scan_prev, by="LED scan")


@app.post("/api/scan/start")
def scan_start(request: Request, body: dict = Depends(_json)):
    global scan, scan_prev
    scan_key(request)
    if scan:
        scan.stop()
    else:
        scan_prev = engine.mode_id
    engine.set_mode("wled", by="LED scan")
    devices = [(ip, strips) for _, ip, online, strips in engine.registry.layout() if ip and online]
    scan = ledscan.Scan(str((body or {}).get("name") or "phone"), devices, log)
    return scan.status()


@app.get("/api/scan/status")
def scan_status(request: Request):
    scan_key(request)
    return scan.status() if scan else {"idle": True}


@app.post("/api/scan/frame")
async def scan_frame(request: Request, step: int):
    scan_key(request)
    if not scan:
        raise HTTPException(409, "no scan running")
    try:
        st = scan.frame(step, await request.body())
    except ValueError as e:
        raise HTTPException(400, str(e))
    if st["done"]:
        scan_end()
    return st


@app.post("/api/scan/stop")
def scan_stop(request: Request):
    scan_key(request)
    scan_end()
    return {"idle": True}


# ----------------------------------------------------------- watchdog ----
# GET /api/health, for the launcher's watchdog (lights.pyw asks every 10 s and restarts the server after a minute of
# 503s or no answer). Cheap on purpose: async, so it runs on the event loop and never queues behind slow requests in
# the thread pool; it reads two plain attributes of the engine and takes no lock the render thread holds.
_STARTED = time.monotonic()
HEALTH_STALE = 5.0                                       # s without a finished frame -> 503


@app.get("/api/health")
async def get_health(request: Request):
    """{"ok", "frame_age": s since the render loop last finished a frame (null before the first), "fps", "uptime": s};
    200 when a frame was finished within the last 5 s, otherwise 503. From the same network only."""
    from fastapi.responses import JSONResponse
    local_only(request)
    now, e = time.monotonic(), engine
    at = getattr(e, "frame_at", None)
    age = None if at is None else max(0.0, now - at)
    ok = age is not None and age <= HEALTH_STALE
    body = {"ok": ok, "frame_age": None if age is None else round(age, 2),
            "fps": round(float(getattr(e, "frame_fps", 0.0) or 0.0), 1) if ok else 0.0, "uptime": round(now - _STARTED, 1)}
    return JSONResponse(body, 200 if ok else 503, headers={"Cache-Control": "no-store"})


@app.get("/api/brief")
def get_brief(request: Request):
    """The little the desktop app's icon by the clock shows, asked every 3 s: {"mode", "brightness", "project": {"id", "name"},
    "night": {"on", "start", "end", "active", "lit"}}. From the same network only."""
    local_only(request)
    return engine.brief()


# ------------------------------------------------- input from other gear ----
# OSC, Art-Net and sACN in (netin.py, docs/inputs.md "Input from other gear"): per project in its inputs.json (the
# office's mapping/inputs.json, only once saved); only the project on the lights listens, and nothing is opened until
# a project turns an input on. The desk patch adds 13 DMX controls so a console runs the project.
import mimetypes  # noqa: E402
mimetypes.add_type("application/xml", ".qxf")             # (web/lightshaders-desk.qxf: the desk patch for QLC+)
mimetypes.add_type("font/woff2", ".woff2")                 # (web/vendor/fonts: the interface's typefaces, phase 12)


@app.get("/api/projects/{pid}/inputs")
def get_project_inputs(request: Request, pid: str):
    local_only(request)
    return {"project": pid, "inputs": _proj(engine.store.inputs, pid)}


@app.put("/api/projects/{pid}/inputs")
async def save_project_inputs(request: Request, pid: str):
    """{"inputs": {"osc": {"on", "port"}, "artnet": {"on"}, "sacn": {"on", "universes"}}} -> {project, inputs, status}
    (status: GET /api/inputs, which follows the project on the lights)."""
    local_only(request)
    body = await _body(request, limit=16 * 1024)
    if not isinstance(body.get("inputs"), dict):
        raise HTTPException(400, "Send {\"inputs\": {\"osc\": {...}, \"artnet\": {...}, \"sacn\": {...}}}.")
    clean = await run_in_threadpool(_proj, engine.store.set_inputs, pid, body["inputs"])
    await run_in_threadpool(engine.controls_changed, pid, body.get("by"), False)   # (the controls themselves didn't change)
    return {"project": pid, "inputs": clean, "status": engine.controls.net.status()}


@app.get("/api/inputs")
def get_inputs_status(request: Request):
    """The network inputs of the project on the lights: per input its settings, state ("off", "listening", "error")
    with the reason, counters, the last sender; the last OSC messages, the last Art-Net timecode, the sACN sources
    and the last value of each DMX channel a control uses."""
    local_only(request)
    return engine.controls.net.status()


@app.post("/api/projects/{pid}/controls/desk")
async def add_desk_patch(request: Request, pid: str):
    """{"universe": 0..32767, "channel": 1..500} -> {project, controls}: the desk patch, 13 controls on consecutive
    DMX channels (intensity, effect select, layer levels 1-8, GO, Back, Stop), saved with the project's controls."""
    local_only(request)
    body = await _body(request, limit=4 * 1024)
    clean = await run_in_threadpool(_proj, engine.store.add_desk_patch, pid, body.get("universe"), body.get("channel"))
    await run_in_threadpool(engine.controls_changed, pid, body.get("by"))
    return {"project": pid, "controls": clean}


# ------------------------------------------------------------- hands ----
# Hands as an input (hands.py, docs/inputs.md "Hands", phase 11): a browser tracks hands with its camera (web/hands.js,
# MediaPipe from web/vendor/mediapipe) and sends only their numbers over /ws/hands, which receives (/ws only sends).
# The hub keeps the latest per project, one camera per project. The clients that may use the on-screen controller may
# send hands: the office network, from Lightshaders' own pages. hands.json per project holds the trained gestures and
# the room rectangle. POST /api/hands/fake feeds the hub like a camera, only in the sandbox.
import os as _os  # noqa: E402
import uuid as _uuid  # noqa: E402

import hands  # noqa: E402

for _ext, _type in ((".mjs", "text/javascript"), (".wasm", "application/wasm"), (".task", "application/octet-stream")):
    mimetypes.add_type(_type, _ext)                       # (the MediaPipe module, its WebAssembly, the gesture model)
HANDS_PUT = 1536 * 1024                                   # bytes: up to 12 x 120 samples of 63 numbers
HANDS_RECHECK = 2.0                                       # s: a camera's project is checked again this often (deleted?)
_FAKE_HANDS = {"pid": None}                               # (the sandbox's fake camera: the project it feeds)
_HANDS_STAMP = {}                                         # pid -> (mtime, size) of the hands.json its trained names are from
_HANDS_LOCK = threading.Lock()                            # (a partial PUT merges with what is stored)
_HANDS_WAKE = {}                                          # socket token -> asyncio.Event: its camera was taken over
_HANDS_SOCKS = {}                                         # client address -> open /ws/hands sockets
_HANDS_ON = {"last": None}                                # (project on the lights, hands_on) last pushed to the site
HANDS_SOCKETS = 8                                         # /ws/hands sockets per address


def _hands_wake(token):
    """The client owning a camera that is being taken over learns it at once (its socket handler waits on this)."""
    ev = _HANDS_WAKE.get(token) if token else None
    if ev is not None:
        ev.set()


def _hands_project(pid):
    """Does the project exist? Keeps its trained gesture names in the hub up to date: read again whenever its hands.json
    is another file than the last time (a save, or a project deleted and imported again under the same id)."""
    try:
        if not isinstance(pid, str) or not engine.store.exists(pid):
            hands.HUB.trained.pop(pid, None) if isinstance(pid, str) else None
            return False
        try:
            st = engine.store.paths(pid)["hands"].stat()
            stamp = (st.st_mtime_ns, st.st_size)
        except OSError:
            stamp = None
        if pid not in hands.HUB.trained or _HANDS_STAMP.get(pid, "?") != stamp:
            hands.HUB.trained[pid] = hands.trained_names(engine.store.hands(pid))
            _HANDS_STAMP[pid] = stamp
        return True
    except Exception:
        return False


def _hands_on_changed(pid):
    """A camera turned on or off: /api/state's hands_on, pushed only when it changed for the project on the lights."""
    now = (engine.project, hands.HUB.on(engine.project))
    if pid == engine.project and now != _HANDS_ON["last"]:
        _HANDS_ON["last"] = now
        engine._bump(save=False)


@app.get("/api/projects/{pid}/hands")
def get_project_hands(request: Request, pid: str):
    local_only(request)
    return {"project": pid, "hands": _proj(engine.store.hands, pid)}


@app.put("/api/projects/{pid}/hands")
async def save_project_hands(request: Request, pid: str):
    """{"hands": {"gestures": [{"id", "name", "samples"}], "room": null or {"x0", "y0", "x1", "y1", "z"}}} -> {project,
    hands, changed} (clean; changed: whether anything was saved). Either key may be left out: it keeps what is stored (the room and the gestures are saved from
    different parts of Inputs). Bumps hands_rev, so open Inputs pages reload."""
    local_only(request)
    body = await _body(request, limit=HANDS_PUT)
    if not isinstance(body.get("hands"), dict):
        raise HTTPException(400, "Send {\"hands\": {\"gestures\": [...], \"room\": null or {...}}} (either key may be left out).")

    def save():
        with _HANDS_LOCK:
            cur = engine.store.hands(pid)
            new = projects.clean_hands({**cur, **body["hands"]})
            if new == cur:
                return cur, False                         # (nothing changed: nothing written, hands_rev stays)
            return engine.store.set_hands(pid, new), True
    clean, changed = await run_in_threadpool(_proj, save)
    if changed:
        hands.HUB.trained[pid] = hands.trained_names(clean)
        _HANDS_STAMP.pop(pid, None)
        await run_in_threadpool(engine.hands_changed, pid)    # (hands_rev; the room on the lights)
    return {"project": pid, "hands": clean, "changed": changed}   # (changed: false = nothing saved, hands_rev stays)


@app.get("/api/hands")
def get_hands(request: Request, project: str = None):
    """The camera of the project on the lights (or ?project=id): {"project", "on", "device", "rate", "hands"}."""
    local_only(request)
    pid = project if isinstance(project, str) and project else engine.project
    if pid != engine.project and not engine.store.exists(pid):
        raise HTTPException(404, "No such project.")
    return hands.HUB.status(pid)


@app.post("/api/hands/fake")
async def fake_hands(request: Request):
    """The sandbox's fake camera (ROOMLIGHTS_FAKE_HANDS=1, set by tools/sandbox.py): the same body as a /ws/hands
    message; each one takes the project's camera. 404 elsewhere."""
    if _os.environ.get("ROOMLIGHTS_FAKE_HANDS") != "1":
        raise HTTPException(404, "Not Found")
    local_only(request)
    raw = await _raw(request, hands.MAX_MESSAGE)
    try:
        msg = hands.parse(raw)
    except hands.HandsError as e:
        raise HTTPException(400, str(e))
    if msg.get("off"):
        pid, _FAKE_HANDS["pid"] = _FAKE_HANDS["pid"], None
        if pid is not None:
            hands.HUB.release(pid, "fake")
            await run_in_threadpool(_hands_on_changed, pid)
        return {"ok": True, "active": False}
    pid = msg["project"]
    if not await run_in_threadpool(_hands_project, pid):
        raise HTTPException(404, "No such project.")
    if _FAKE_HANDS["pid"] not in (None, pid):
        hands.HUB.release(_FAKE_HANDS["pid"], "fake")
    was = hands.HUB.owner(pid)
    if was != "fake":
        _hands_wake(was)
    hands.HUB.claim(pid, "fake", msg["device"])
    _FAKE_HANDS["pid"] = pid
    hands.HUB.update(pid, "fake", hands.only_trained(msg["hands"], hands.HUB.trained.get(pid)))
    if was != "fake":
        await run_in_threadpool(_hands_on_changed, pid)
    return {"ok": True, "active": True}


@app.websocket("/ws/hands")
async def ws_hands(sock: WebSocket):
    """A browser's camera: JSON messages {"project", "client", "device", "hands": [...]} or {"off": true} (hands.parse).
    Answers {"type": "hands", "active", "taken_by"} when this client becomes or stops being the project's camera, and
    {"type": "error", "msg"} for a refused message. Over hands.RATE messages a second the rest are dropped, keeping the
    newest to apply once the rate allows; a sustained flood closes the socket. A client that was taken over is ignored
    until it turns its camera off and on. At most HANDS_SOCKETS sockets per address."""
    addr = getattr(sock.client, "host", None)
    if is_remote(sock) or is_foreign(sock) or _HANDS_SOCKS.get(addr, 0) >= HANDS_SOCKETS:
        await sock.close(code=1008)                       # (before accepting: the handshake gets a 403)
        return
    hub, token = hands.HUB, _uuid.uuid4().hex
    wake = asyncio.Event()                                # (set when another client takes this one's camera over)
    st = {"pid": None, "active": False, "taken": False, "checked": 0.0}
    rate, pending, recv = hands.Limiter(), None, None

    async def turn(on, taken_by=None):
        await sock.send_json({"type": "hands", "active": on, "taken_by": taken_by})

    async def handle(data, now):
        try:
            msg = hands.parse(data)
        except hands.HandsError as e:
            await sock.send_json({"type": "error", "msg": str(e)})
            return
        pid = st["pid"]
        if msg.get("off"):
            if st["active"]:
                hub.release(pid, token)
                st["active"] = False
                await turn(False)
                await run_in_threadpool(_hands_on_changed, pid)
            st["taken"] = False
            return
        p = msg["project"]
        if p != pid or now - st["checked"] > HANDS_RECHECK:
            ok = await run_in_threadpool(_hands_project, p)
            if not ok or p != pid:
                if st["active"]:                          # (another project, or its project was deleted)
                    hub.release(pid, token)
                    st["active"] = False
                    await turn(False)
                    await run_in_threadpool(_hands_on_changed, pid)
                st["taken"] = False
            if not ok:
                st["pid"] = None
                await sock.send_json({"type": "error", "msg": "No such project."})
                return
            st["pid"] = pid = p
            st["checked"] = now
        if st["taken"]:
            return                                        # (taken over: ignored until turned off and on again)
        if not st["active"]:
            _hands_wake(hub.owner(pid))
            hub.claim(pid, token, msg["device"])
        hub.update(pid, token, hands.only_trained(msg["hands"], hub.trained.get(pid)))
        if not st["active"]:
            st["active"] = True
            await turn(True)
            await run_in_threadpool(_hands_on_changed, pid)

    _HANDS_SOCKS[addr] = _HANDS_SOCKS.get(addr, 0) + 1     # (counted inside the try: a client gone before accept
    _HANDS_WAKE[token] = wake                              # can't keep its slot)
    try:
        await sock.accept()
        recv = asyncio.ensure_future(sock.receive())
        while True:
            waker = asyncio.ensure_future(wake.wait())
            done, _ = await asyncio.wait({recv, waker}, timeout=0.25 if pending is not None else None,
                                         return_when=asyncio.FIRST_COMPLETED)
            waker.cancel()
            if recv in done:
                ev, recv = recv.result(), None
                if ev.get("type") == "websocket.disconnect":
                    break
                recv = asyncio.ensure_future(sock.receive())
                now = time.monotonic()
                verdict = rate.take(now)
                if verdict == "flood":
                    await sock.close(code=1008, reason="Too many messages.")
                    break
                data = ev.get("text") if ev.get("text") is not None else ev.get("bytes")
                if verdict == "drop":
                    pending = data                        # (over the rate: the newest waits, the older ones go)
                else:
                    pending = None
                    await handle(data, now)
            elif pending is not None and rate.free(time.monotonic()):
                now = time.monotonic()
                rate.take(now)
                data, pending = pending, None
                await handle(data, now)
            if wake.is_set():
                wake.clear()
                pid = st["pid"]
                if st["active"] and hub.owner(pid) != token:    # another client turned its camera on for this project
                    st["active"], st["taken"] = False, True
                    await turn(False, hub.device(pid))
    except (WebSocketDisconnect, RuntimeError, ConnectionError):
        pass
    finally:
        if recv is not None:
            recv.cancel()
        _HANDS_WAKE.pop(token, None)
        n = _HANDS_SOCKS.get(addr, 1) - 1
        if n > 0:
            _HANDS_SOCKS[addr] = n
        else:
            _HANDS_SOCKS.pop(addr, None)
        if st["active"]:
            hub.release(st["pid"], token)
            try:
                await run_in_threadpool(_hands_on_changed, st["pid"])
            except Exception:
                pass


_WS_WAKE = {}                                         # (asyncio.Event -> its loop, per open /ws socket of the office network)


def _wake_ws():
    """A projection section was saved or a switch/test changed the live state: each /ws loop sends it now instead of after
    its nap (up to 50 ms, about 62 on Windows' coarse timer). From the event loop or a worker thread."""
    try:
        here = asyncio.get_running_loop()
    except RuntimeError:
        here = None
    for ev, loop in list(_WS_WAKE.items()):
        if loop is here:
            ev.set()
        else:
            try:
                loop.call_soon_threadsafe(ev.set)
            except RuntimeError:                         # (its loop closed)
                pass


WS_LIVE = 0.1                                         # s: the LED live messages' own clock
WS_PROJ = 0.05                                        # s: at most one projection message per project and kind this often
WS_PING = 2.0                                         # s: /ws?only=projection: a ping this often
WS_MIN_NAP = 0.02                                     # s: the shortest nap. asyncio's clock on Windows is GetTickCount64
#                                                       (15.6 ms steps) and a timer fires up to a step early, so a shorter
#                                                       nap returns at once and the loop spins (measured: 550 passes a
#                                                       second per socket). The loop's own times are perf_counter's.


async def _nap(wake, wait):
    """asyncio.sleep(wait) (at least WS_MIN_NAP), cut short by _wake_ws()."""
    wait = max(WS_MIN_NAP, wait)
    if wake is None:
        await asyncio.sleep(wait)
        return
    try:
        await asyncio.wait_for(wake.wait(), wait)
    except asyncio.TimeoutError:
        pass
    wake.clear()


async def _ws_projection(sock, hub, prev, docs, sent):
    """{"type": "projection_doc", "pid", "rev"} for each project whose projection section was saved (rev:
    projection_rev[pid]), and {"type": "projection", "pid", "live"} for each project whose live state moved, since the
    last ones sent here; each at most once per WS_PROJ per project (sent: (kind, pid) -> perf_counter time), so a change
    held back goes at the next pass. Returns the seconds until one held back may go (None: none)."""
    if prev is None:
        return None
    now, due = time.perf_counter(), None

    def ok(kind, pid):
        nonlocal due
        wait = sent.get((kind, pid), -1e9) + WS_PROJ - now
        if wait > 0:
            due = wait if due is None else min(due, wait)
            return False
        sent[(kind, pid)] = now
        return True
    for pid, rev in list((getattr(engine, "projection_rev", None) or {}).items()):
        if docs.get(pid) != rev and ok("doc", pid):
            base = docs.get(pid, engine.projection_rev_of(None))   # (none yet: the rev it had at the start)
            st = engine.projection_set_since(pid, base)
            if st is not None:                           # (PATCH sets since the rev this socket has: applied in order)
                docs[pid] = st[1]
                await sock.send_json({"type": "projection_doc", "pid": pid, "rev": st[1], "base": base, "set": st[0]})
            else:
                docs[pid] = rev
                await sock.send_json({"type": "projection_doc", "pid": pid, "rev": rev})
    v = hub.version                                      # (read before the revs: a change while this sends is sent
    if v == prev.get(None):                              # at the next pass)
        return due
    held = False
    for pid, rev in hub.revs().items():
        if prev.get(pid) == rev:
            continue
        if not ok("live", pid):
            held = True
            continue
        try:
            lv = hub.live(pid)
        except projects.ProjectError:                    # (deleted meanwhile)
            prev[pid] = rev
            continue
        prev[pid] = lv["rev"]                            # (the rev sent, which may be newer than the one listed)
        await sock.send_json({"type": "projection", "pid": pid, "live": lv})
    if not held:
        prev[None] = v
    return due


@app.websocket("/ws")
async def ws(sock: WebSocket):
    """{"type": "state"} when the engine's version moves and {"type": "live"} every WS_LIVE seconds, on their own clock;
    to the same network also the projection messages (_ws_projection), sent as soon as they happen.
    /ws?only=projection (output windows, same network): only the projection messages, and {"type": "ping", "t":
    server time} every WS_PING seconds, so a quiet socket can be told from a dead one."""
    await sock.accept()
    seen, outs = -1, None
    hub = engine.projection
    local = not is_remote(sock) and not is_foreign(sock)
    only = local and sock.query_params.get("only") == "projection"
    prev = {None: hub.version, **hub.revs()} if local else None    # (the internet: no projection messages; a window
    docs = dict(getattr(engine, "projection_rev", None) or {})      # reads the live state itself when it opens)
    sent, heads_seen, plays_seen, dark_seen, ahead_seen = {}, None, {}, None, None
    wake = asyncio.Event() if local else None
    if wake is not None:
        _WS_WAKE[wake] = asyncio.get_running_loop()
    nxt = time.perf_counter()
    try:
        while True:
            now = time.perf_counter()
            if only and now >= nxt - 0.002:
                nxt = max(nxt + WS_PING, now + WS_PING / 2)
                await sock.send_json({"type": "ping", "t": time.time()})
            elif not only and now >= nxt - 0.002:
                nxt = max(nxt + WS_LIVE, now + WS_LIVE / 2)
                if engine.version != seen:
                    seen = engine.version
                    await sock.send_json({"type": "state", "state": state_for(sock)})
                live, cur = {"type": "live", **engine.live}, getattr(engine, "outputs_live", None)
                if local and not is_foreign(sock):        # (heads the programmer or a look holds)
                    heads_seen, heads = desk.heads(heads_seen)
                    if heads is not None:
                        live["heads"] = heads
                    levels = desk.player.levels(engine.project)
                    if levels != plays_seen:              # (a fader on a controller: the pages' follow)
                        plays_seen = live["playback"] = levels
                    off = engine.off_limits.state() if getattr(engine, "off_limits", None) else None
                    if off != dark_seen:                  # (heads that are dark because of an area that is off limits)
                        dark_seen = live["limits"] = off
                    ahead = desk.dark_heads()
                    if ahead != ahead_seen:               # (heads that have gone ahead in the dark to their next cue)
                        ahead_seen = live["ahead"] = ahead
                if cur is not outs and local and not is_foreign(sock):     # (once a second; addresses stay here)
                    live["outputs"] = outs = cur
                await sock.send_json(live)
            due = await _ws_projection(sock, hub, prev, docs, sent)
            wait = min(nxt - time.perf_counter(), WS_PROJ)
            await _nap(wake, wait if due is None else min(wait, due))
    except (WebSocketDisconnect, RuntimeError, ConnectionError):
        pass
    finally:
        _WS_WAKE.pop(wake, None)


# ---- the programmer, palettes and looks (programmer.py, docs/programmer.md) ----
PROG_BODY = 1024 * 1024                               # bytes: a change of 2,048 items


def _prog(fn, *args, **kw):
    try:
        return _proj(fn, *args, **kw)
    except programmer.Refused as e:
        raise HTTPException(409, str(e))


async def _prog_call(request, limit, fn):
    """fn(body, by) in a thread, for the same network only."""
    local_only(request)
    body = await _body(request, limit) if request.method == "POST" else {}
    def go():                                         # (plain JSON already: FastAPI's own way there takes 20 ms for 512
        out = _prog(fn, body, _by(request, body))     # items, on the feed's loop)
        return Response(out, media_type="application/json") if isinstance(out, bytes) else JSONResponse(out)
    return await run_in_threadpool(go)


def _looks_answer(pid, **more):
    """{"palettes": [...], "looks": [without their items: "count", and "uses": the palettes in them]}, each with its rev,
    as JSON bytes put together from what is known of each (programmer.note)."""
    doc = engine.store.looks(pid)
    head = json.dumps({"project": pid, "playing": engine.look_on.get(pid), **more}, ensure_ascii=False).encode("utf-8", "replace")
    return head[:-1] + b"," + programmer.list_bytes(doc, engine.store.pace) + b"}"


def _looks_saved(pid):
    desk.rev += 1
    desk.looks_rev += 1
    desk.refresh(pid)                                 # (a palette or the look on the lights may have changed)
    desk.player.look_again(pid, True)                 # (and what is on the page)
    engine._bump(save=False)


def _one(doc, what, i, rev=None):
    """The palette or look with that id; 409 if it has changed since rev was read."""
    x = next((x for x in doc[what] if x["id"] == i), None)
    if x is None:
        raise projects.NotFound(f"There is no such {what[:-1]}.")
    if rev is not None and programmer.rev_of(x) != rev:
        raise programmer.Refused(f"Someone changed “{x['name']}” just now. Look at it, then try again.")
    return x


@app.get("/api/projects/{pid}/programmer")
async def get_programmer(request: Request, pid: str):
    """What the project's programmer holds (programmer.Desk.state)."""
    return await _prog_call(request, 0, lambda _body, _by: desk.state(pid))


@app.post("/api/projects/{pid}/programmer")
async def set_programmer(request: Request, pid: str):
    """{"set": [{"mac", "output"?, "from"?, "to"?, "level"?: 0..1, "color"?: "#rrggbb", "values"?: {attribute: DMX value},
    "aim"?: [x, y, z], "flip"?, "use"?: {"color" | "position" | "beam": palette id}}], "fade"?: s}: sets what is named, null
    takes it away, the rest stays. {"put": [items], "rev"}: exactly those at their places (undo). -> the state."""
    def go(body, by):
        out = desk.set(pid, body, by)
        engine._bump(save=False)
        return out
    return await _prog_call(request, PROG_BODY, go)


@app.post("/api/projects/{pid}/programmer/clear")
async def clear_programmer(request: Request, pid: str):
    """{"rev"}: all of it, if nobody has changed it since. {"items": [{"mac", "output"?, "from"?, "to"?}], "rev"?}: only those."""
    def go(body, by):
        out = desk.clear(pid, body.get("items"), body.get("rev"), by)
        engine._bump(save=False)
        return out
    return await _prog_call(request, PROG_BODY, go)


@app.post("/api/projects/{pid}/programmer/live")
async def programmer_live(request: Request, pid: str):
    """{"live": true (on the lights) | false (Blind)}."""
    def go(body, by):
        if not isinstance(body.get("live"), bool):
            raise projects.ProjectError("live must be true or false.")
        return desk.set_live(pid, body["live"], by)
    return await _prog_call(request, PROG_BODY, go)


@app.post("/api/projects/{pid}/programmer/keep")
async def keep_programmer(request: Request, pid: str):
    """The programmer's pan, tilt, zoom ... become the fixtures' own values in the Patch. The programmer keeps them too."""
    def go(_body, by):
        got = desk.keep(pid, lambda rows: engine.project_devices(pid, lambda st: st.set_fixture_values(pid, rows), by=by,
                                                                 what="kept the programmer's values in the Patch"))
        return {**desk.state(pid), "changed": len(got)}
    return await _prog_call(request, PROG_BODY, go)


@app.get("/api/projects/{pid}/looks")
async def get_looks(request: Request, pid: str):
    return await _prog_call(request, 0, lambda _body, _by: _looks_answer(pid))


@app.post("/api/projects/{pid}/looks")
async def save_look(request: Request, pid: str):
    """{"name", "fade"?}: what the programmer holds, as a new look. {"id", "rev", "name"?, "fade"?, "record"?: true, "items"?}:
    changes one; record: it gets what the programmer holds now; items: those (GET .../looks/{id}'s, to put back what it
    held). -> GET's answer and "id"."""
    def go(body, by):
        items = desk.record(pid) if body.get("record") or body.get("id") is None else body.get("items")
        done = {}

        def change(doc):
            if body.get("id") is None:
                x = {"id": programmer.new_id("l", {y["id"] for y in doc["looks"]}), "fade": desk._desk(pid)["fade"]}
                doc["looks"].append(x)
            else:
                x = _one(doc, "looks", body["id"], body.get("rev"))
            x.update({k: body[k] for k in ("name", "fade") if body.get(k) is not None}, **({"items": items} if items is not None else {}))
            done.update(id=x["id"], name=x.get("name"))
            return doc
        engine.store.change_looks(pid, change)
        _looks_saved(pid)
        return _looks_answer(pid, id=done["id"])
    return await _prog_call(request, PROG_BODY, go)


@app.get("/api/projects/{pid}/looks/{lid}")
async def get_look(request: Request, pid: str, lid: str):
    """The look with its items, and its rev."""
    def go(_body, _by):
        x = _one(engine.store.looks(pid), "looks", lid)
        return {**x, "rev": programmer.rev_of(x)}
    return await _prog_call(request, 0, go)


@app.delete("/api/projects/{pid}/looks/{lid}")
async def delete_look(request: Request, pid: str, lid: str, rev: str = None, anyway: bool = False):
    """409 while it is on the lights, or while cue lists or pages use it, naming them; anyway: their cues of it go too."""
    def go(_body, by):
        def change(doc):
            x = _one(doc, "looks", lid, rev)
            rows = desk.player.rows(doc, engine.plays.get(pid) or ()) if pid == engine.project else ()
            if any(r["look"]["id"] == lid for r in rows):
                raise programmer.Refused(f"“{x['name']}” is on the lights. Stop it first.")
            uses = [y["name"] for y in doc["lists"] if any(c["look"] == lid for c in y["cues"])] + \
                [y["name"] for y in doc["pages"] if {"look": lid} in y["slots"]]
            if uses and not anyway:
                raise programmer.Refused(f"“{x['name']}” is used by: {', '.join(uses[:5])}{' …' if len(uses) > 5 else ''}.")
            doc["looks"].remove(x)
            return playback.without_lost(doc) if uses else doc
        engine.store.change_looks(pid, change)
        if engine.look_on.get(pid) == lid:                    # (it would have come back with the project)
            desk.play(pid, None, by)
        _looks_saved(pid)
        return _looks_answer(pid)
    return await _prog_call(request, 0, go)


@app.post("/api/projects/{pid}/looks/{lid}/play")
async def play_look(request: Request, pid: str, lid: str):
    """{"fade"?: s}: the look on the lights, over what plays. 409 for a project that isn't on the lights."""
    return await _prog_call(request, 4096, lambda body, by: _looks_answer(pid, programmer=desk.play(pid, lid, by, body.get("fade"))))


@app.post("/api/projects/{pid}/looks/stop")
async def stop_look(request: Request, pid: str):
    """{"fade"?: s}: no look any more (also in a project that isn't on the lights: its look would come back with it)."""
    return await _prog_call(request, 4096, lambda body, by: _looks_answer(pid, programmer=desk.play(pid, None, by, body.get("fade"))))


@app.post("/api/projects/{pid}/looks/{lid}/load")
async def load_look(request: Request, pid: str, lid: str):
    """The look's values into the programmer, to change it: over what it holds, or {"only": true} in place of it; "rev": only
    if nobody has changed the programmer since. -> its state."""
    def go(body, by):
        x = _one(engine.store.looks(pid), "looks", lid)
        out = desk.load(pid, x["items"], by, body.get("only") is True, body.get("rev"))
        engine._bump(save=False)
        return out
    return await _prog_call(request, 4096, go)


@app.post("/api/projects/{pid}/palettes")
async def save_palette(request: Request, pid: str):
    """{"name", "kind": "color" | "position" | "beam", and its value} -> a new one; with "id" and "rev": changes that one, and with
    it every look that uses it. -> GET .../looks's answer and "id"."""
    def go(body, by):
        done = {}

        def change(doc):
            new = {k: v for k, v in body.items() if k in ("name", "kind", "color", "aim", "fixtures", "profiles") and v is not None}
            if body.get("id") is None:
                x = {"id": programmer.new_id("p", {y["id"] for y in doc["palettes"]}), **new}
                doc["palettes"].append(x)
            else:
                x = _one(doc, "palettes", body["id"], body.get("rev"))
                if new.get("kind", x["kind"]) != x["kind"]:
                    raise projects.ProjectError("A palette keeps its kind.")
                if new.keys() & {"aim", "fixtures"}:
                    for k in ("aim", "fixtures"):
                        x.pop(k, None)
                x.update(new)
            done["id"] = x["id"]
            return doc
        engine.store.change_looks(pid, change)
        _looks_saved(pid)
        return _looks_answer(pid, id=done["id"])
    return await _prog_call(request, PROG_BODY, go)


@app.delete("/api/projects/{pid}/palettes/{i}")
async def delete_palette(request: Request, pid: str, i: str, rev: str = None, anyway: bool = False):
    """409 while looks or the programmer use it, naming them; anyway: they keep the values they were saved with."""
    def go(_body, by):
        def change(doc):
            x = _one(doc, "palettes", i, rev)
            uses = [y["name"] for y in doc["looks"] if any(i in it.get("use", {}).values() for it in y["items"])]
            if any(i in it.get("use", {}).values() for it in desk._desk(pid)["items"]):
                uses.append("the programmer")
            if uses and not anyway:
                raise programmer.Refused(f"“{x['name']}” is used by: {', '.join(uses[:5])}{' …' if len(uses) > 5 else ''}.")
            doc["palettes"].remove(x)
            return doc
        desk.let_go(pid, i, engine.store.change_looks, change)
        _looks_saved(pid)
        return _looks_answer(pid)
    return await _prog_call(request, 0, go)


# ---- cue lists, pages and what plays (playback.py, docs/programmer.md) ----
def _save_part(what, letter, keys):
    """POST of a cue list or a page: {"name", ...} a new one; with "id" and "rev": changes that one."""
    async def save(request: Request, pid: str):
        def go(body, _by):
            done = {}

            def change(doc):
                new = {k: body[k] for k in keys if body.get(k) is not None}
                if body.get("id") is None:
                    x = {"id": programmer.new_id(letter, {y["id"] for y in doc[what]}), **new}
                    doc[what].append(x)
                else:
                    x = _one(doc, what, body["id"], body.get("rev"))
                    x.update(new)
                if isinstance(x.get("cues"), list):           # (a new cue gets its id here)
                    taken = {c.get("id") for c in x["cues"] if isinstance(c, dict) and isinstance(c.get("id"), str)}
                    cues = []
                    for c in x["cues"]:
                        if isinstance(c, dict) and c.get("id") is None:
                            c = {**c, "id": programmer.new_id("c", taken)}
                            taken.add(c["id"])
                        cues.append(c)
                    x["cues"] = cues
                done["id"] = x["id"]
                on = next((p.get("cue") for p in engine.plays.get(pid) or () if p.get("list") == x["id"]), None) if pid == engine.project else None
                if on is not None and what == "lists" and isinstance(x.get("cues"), list) and not any(isinstance(c, dict) and c.get("id") == on for c in x["cues"]):
                    raise programmer.Refused(f"The cue that is on the lights can't be taken out of “{x['name']}”. Go to another cue first.")
                return doc
            engine.store.change_looks(pid, change)
            _looks_saved(pid)
            return _looks_answer(pid, id=done["id"])
        return await _prog_call(request, PROG_BODY, go)
    return save


def _delete_part(what):
    async def delete(request: Request, pid: str, i: str, rev: str = None):
        def go(_body, _by):
            def change(doc):
                x = _one(doc, what, i, rev)
                if what == "lists" and pid == engine.project and any(p.get("list") == i for p in engine.plays.get(pid) or ()):
                    raise programmer.Refused(f"“{x['name']}” is on the lights. Stop it first.")
                doc[what].remove(x)
                return playback.without_lost(doc)             # (its places on the pages are empty now)
            engine.store.change_looks(pid, change)
            _looks_saved(pid)
            return _looks_answer(pid)
        return await _prog_call(request, 0, go)
    return delete


for _what, _letter, _keys in (("lists", "q", ("name", "mix", "loop", "ahead", "cues")), ("pages", "g", ("name", "slots"))):
    app.post(f"/api/projects/{{pid}}/{_what}")(_save_part(_what, _letter, _keys))
    app.delete(f"/api/projects/{{pid}}/{_what}/{{i}}")(_delete_part(_what))


def _which(pid, body):
    """What a playback call is about: {"list": id}, {"look": id}, or {"slot": 1..8} of the page it is on."""
    if body.get("slot") is not None:
        return desk.player.slot(pid, body["slot"])
    for k in ("list", "look"):
        if isinstance(body.get(k), str):
            return {k: body[k]}
    raise projects.ProjectError("Say which: a list, a look or a slot.")


def _playback_answer(pid, **more):
    page = desk.player.page(pid)
    return {"project": pid, "on_lights": pid == engine.project, "plays": desk.player.live(pid), "page": page and page["id"], **more}


@app.get("/api/projects/{pid}/playback")
async def get_playback(request: Request, pid: str):
    return await _prog_call(request, 0, lambda _body, _by: _playback_answer(pid))


@app.get("/api/projects/{pid}/lists/{i}/next")
async def next_go(request: Request, pid: str, i: str):
    """What the next GO of a cue list would show: {"cue": id or null at its end, "look", "strips": ["#rrggbb" a strip]} (local)."""
    return await _prog_call(request, 0, lambda _body, _by: desk.player.next_go(pid, i))


@app.post("/api/projects/{pid}/playback/{do}")
async def do_playback(request: Request, pid: str, do: str):
    """go {which, "to"?: a cue's id, "fade"?}, back {which, "fade"?}, stop {which or nothing: all, "fade"?}, level {which, "level"},
    page {"to": id} or {"step": 1 | -1} ("by" is who). which: "list", "look" or "slot". -> GET .../playback's answer, "changed"."""
    def go(body, by):
        p = desk.player
        if do in ("go", "back"):
            if body.get("to") is not None and not isinstance(body["to"], str):
                raise projects.ProjectError("to must be a cue's id.")
            done = p.go(pid, _which(pid, body), by, do == "back", body.get("to") if do == "go" else None, body.get("fade"))
        elif do == "stop":
            done = p.stop(pid, _which(pid, body) if body.keys() & {"list", "look", "slot"} else None, by, body.get("fade"))
        elif do == "level":
            what = _which(pid, body)
            p.known(pid, what)
            done = p.level(pid, what, projects._num(body.get("level"), "The level", 0, 1))
        elif do == "page":
            if body.get("to") is None and (type(body.get("step")) is not int or body["step"] not in (1, -1)):
                raise projects.ProjectError("Say which page, or step 1 or -1.")
            done = p.turn_page(pid, body.get("step") or 1, body.get("to")) is not None
        else:
            raise projects.NotFound("There is no such action.")
        return _playback_answer(pid, changed=done)
    return await _prog_call(request, 4096, go)


# ---- the assistant's terminal (assistant_term.py, docs/assistant.md): only this PC, off until switched on ----
import assistant_term  # noqa: E402


class _TerminalDeps:
    key, log, changed = staticmethod(lambda: assist.key()), staticmethod(log), staticmethod(lambda: assist._moved())
    folder = staticmethod(lambda: Path(engine.store.root if engine else paths.DATA) / "assistant")
    port = staticmethod(lambda: PORT)                     # (the sandbox sets it to its own)
    guide = staticmethod(lambda: assistant_term.GUIDE + mcp_guide.text(
        mcp_guide.SETUP_INSTRUCTIONS + "\n\n" + mcp_guide.SETUP_GUIDE["setup"]))


TERMINAL = assistant_term.routes(app, _TerminalDeps)


if WEB.exists():
    app.mount("/", CachedStatic(directory=WEB, html=True), name="web")


if __name__ == "__main__":
    netloop.full_speed()
    # (ws_max_size: /ws/hands takes messages of at most 2 kB; a bigger frame closes the socket instead of being read)
    uvicorn.run(app, host="0.0.0.0", port=PORT, log_level="warning", loop=netloop.LOOP, ws_max_size=64 * 1024)
