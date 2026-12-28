"""`.ledshader`: one effect as a file, to share it with another project or another Lightshaders installation (docs/inputs.md).

    {"format": "roomlights.ledshader", "version": 1, "name": "Zones", "description": "",
     "effect": {...the effect as in fx.json, without its id, name and description...},
     "groups": [{"id": "ring", "name": "Ring"}],                  the groups its graph uses
     "controls": [{"id": "c-ab12cd34", "name": "Dim", "kind": "fader"}]}   the controls it uses

Groups and controls are carried by name: on import, each id is mapped to the target project's group or
control with the same name (case-insensitive; a control must also be of the same kind); unmatched ones keep
their id (or get a "missing:" one if the target uses that id for something else) and are reported, so the
studio shows them as "(not in this project)". A reference the graph uses but the file doesn't list is
unmatched too (reported by its id). The names of unmatched references are kept with the effect
(`effect["_refs"]`), so exporting it again from the target still carries them. Validation is as strict as
for project files (projects.loads, projects.clean_effect, which runs graph.validate). The effect's id is
always new, and importing never plays anything.
"""

import hashlib
import json
import re

import projects
from projects import ProjectError

FORMAT = "roomlights.ledshader"
VERSION = 1
MAX_BYTES = 256 * 1024
MAX_REFS = 64                                    # groups or controls listed in one file
KEYS = ("format", "version", "name", "description", "effect", "groups", "controls")
NOT_EFFECT = ("id", "name", "description",                       # what the file keeps outside "effect" ...
              "builtin", "pool", "by", "_ledshader", "_refs", "_mcp")      # ... and the library's own bookkeeping
ID_RE = re.compile(r"^(?!\.+\Z)[A-Za-z0-9_.:-]{1,60}\Z")


def _ref_params():
    """{node type: [(param name, "group" | "control")]} for every param that names a group or a control."""
    import graph
    out = {}
    for t, d in graph.NODE_DEFS.items():
        ps = [(p["name"], p["type"]) for p in d["params"] if p["type"] in ("group", "control")]
        if ps:
            out[t] = ps
    return out


def used_refs(effect):
    """({group ids}, {control ids}) the effect's graph names (empty for a classic effect)."""
    groups, ctls = [], []
    g = effect.get("graph") if isinstance(effect, dict) else None
    refs = _ref_params()
    for n in (g.get("nodes") if isinstance(g, dict) and isinstance(g.get("nodes"), list) else []):
        if not isinstance(n, dict):
            continue
        params = n.get("params") if isinstance(n.get("params"), dict) else {}
        for name, kind in refs.get(n.get("type"), ()):
            v = params.get(name)
            if isinstance(v, str) and v:
                (groups if kind == "group" else ctls).append(v)
    return list(dict.fromkeys(groups)), list(dict.fromkeys(ctls))


def _kept_refs(fx):
    """The names an imported effect kept for references its project doesn't have: ({group id: {id, name}},
    {control id: {id, name, kind}}). Lenient (it is read from fx.json)."""
    kept = fx.get("_refs") if isinstance(fx.get("_refs"), dict) else {}
    out = []
    for what in ("groups", "controls"):
        d = {}
        for r in (kept.get(what) if isinstance(kept.get(what), list) else [])[:MAX_REFS]:
            if not isinstance(r, dict) or not isinstance(r.get("id"), str) or not ID_RE.fullmatch(r["id"]):
                continue
            if what == "controls" and r.get("kind") not in ("fader", "button"):
                continue
            try:
                name = projects.clean_name(r.get("name"))     # (edited by hand: the export must read back)
            except ProjectError:
                continue
            d[r["id"]] = {"id": r["id"], "name": name, **({"kind": r["kind"]} if what == "controls" else {})}
        out.append(d)
    return out[0], out[1]


def export(fx, groups, controls):
    """An effects-library entry -> the .ledshader document. groups/controls: the project's own (for names).
    A live data effect (weather, prices...) follows its mode, not a look: it can't be shared. The effect is
    written in the shape an import stores (projects.clean_effect), so a second round trip changes nothing."""
    if fx.get("kind") == "ambient":
        raise ProjectError("This effect follows live data (weather, prices...) and can't be shared as a file.")
    gids, cids = used_refs(fx)
    gname = {g["id"]: g["name"] for g in groups or [] if isinstance(g, dict) and "id" in g}
    cby = {c["id"]: c for c in controls or [] if isinstance(c, dict) and "id" in c}
    kept_g, kept_c = _kept_refs(fx)
    try:
        fid = fx.get("id") if isinstance(fx.get("id"), str) and ID_RE.fullmatch(fx["id"]) else "effect"
        norm = projects.clean_effect({**fx, "id": fid, "name": fx.get("name") or fid})
    except ProjectError:
        norm = dict(fx)
    effect = {k: v for k, v in norm.items() if k not in NOT_EFFECT}
    extra = fx.get("_ledshader") if isinstance(fx.get("_ledshader"), dict) else {}
    out_g, out_c = [], []
    for g in gids:
        if g in gname:
            out_g.append({"id": g, "name": gname[g]})
        elif g in kept_g:
            out_g.append({"id": g, "name": kept_g[g]["name"]})
    for c in cids:
        if c in cby:
            out_c.append({"id": c, "name": cby[c]["name"], "kind": cby[c].get("kind")})
        elif c in kept_c:
            out_c.append({"id": c, "name": kept_c[c]["name"], "kind": kept_c[c]["kind"]})
    g = fx.get("graph") if isinstance(fx.get("graph"), dict) else {}
    desc = norm.get("description") or fx.get("description") or g.get("description")   # (the studio may keep it in the graph)
    doc = {"format": FORMAT, "version": VERSION, "name": norm.get("name") or fx.get("id") or "Effect",
           "description": desc[:120] if isinstance(desc, str) else "", "effect": effect,
           "groups": out_g[:MAX_REFS], "controls": out_c[:MAX_REFS]}
    return {**{k: v for k, v in extra.items() if k not in KEYS}, **doc}


def _refs(v, what, kinds=None):
    if v is None:
        return []
    if not isinstance(v, list):
        raise ProjectError(f"{what} must be a list.")
    if len(v) > MAX_REFS:
        raise ProjectError(f"At most {MAX_REFS} {what}.")
    out, ids = [], set()
    for r in v:
        if not isinstance(r, dict) or not isinstance(r.get("id"), str) or not ID_RE.fullmatch(r["id"]):
            raise ProjectError(f"Each of the {what} needs an id (letters, digits, - _ . :) and a name.")
        if r["id"] in ids:
            continue
        ids.add(r["id"])
        item = {"id": r["id"], "name": projects.clean_name(r.get("name") or r["id"])}
        if kinds is not None:
            if r.get("kind") not in kinds:
                raise ProjectError(f"Control “{item['name']}” must be a fader or a button.")
            item["kind"] = r["kind"]
        out.append(item)
    return out


def parse(raw):
    """Bytes or text of a .ledshader file -> {"name", "description", "effect", "groups", "controls", "extra"}
    with the effect checked (graph included), or ProjectError with a readable message."""
    if isinstance(raw, (bytes, bytearray)):
        if len(raw) > MAX_BYTES:
            raise ProjectError(f"The file is too big (at most {MAX_BYTES // 1024} kB).")
        try:
            raw = bytes(raw).decode("utf-8-sig")
        except UnicodeDecodeError:
            raise ProjectError("The file isn't text (UTF-8).") from None
    if not isinstance(raw, str):
        raise ProjectError("That isn't a .ledshader file.")
    if len(raw.encode("utf-8", "surrogatepass")) > MAX_BYTES:
        raise ProjectError(f"The file is too big (at most {MAX_BYTES // 1024} kB).")
    doc = projects.loads(raw)
    try:
        return _validate(doc)
    except ProjectError:
        raise
    except (TypeError, ValueError, OverflowError, AttributeError, KeyError, RecursionError):   # never a 500
        raise ProjectError("The file has a value Lightshaders can't read.") from None


def _validate(doc):
    if not isinstance(doc, dict) or doc.get("format") != FORMAT:
        if isinstance(doc, dict) and doc.get("format") == projects.FORMAT:
            raise ProjectError("That is a whole project (.roomlights): import it under Projects.")
        raise ProjectError("That isn't a Lightshaders effect file (.ledshader).")
    v = doc.get("version")
    if isinstance(v, bool) or not isinstance(v, int) or v < 1:
        raise ProjectError("This file has no valid version number.")
    if v > VERSION:
        raise ProjectError(f"This effect was saved by a newer version of Lightshaders (format version {v}); this one reads up "
                           f"to version {VERSION}. Update Lightshaders to open it.")
    name = projects.clean_name(doc.get("name", ""))
    desc = doc.get("description")
    if desc is not None and not isinstance(desc, str):
        raise ProjectError("The description must be text.")
    effect = doc.get("effect")
    if not isinstance(effect, dict):
        raise ProjectError("The file has no effect in it.")
    # projects.clean_effect checks it the way a project import does (a node graph must hold together)
    clean = projects.clean_effect({**{k: v for k, v in effect.items() if k not in NOT_EFFECT},
                                   "id": "imported", "name": name, "description": desc or ""})
    extra = {k: v for k, v in doc.items() if k not in KEYS}
    if len(json.dumps(extra, ensure_ascii=False)) > 16 * 1024:
        raise ProjectError("The file's unknown fields are too big (at most 16 kB).")
    return {"name": name, "description": clean["description"], "effect": clean,
            "groups": _refs(doc.get("groups"), "groups"),
            "controls": _refs(doc.get("controls"), "controls", ("fader", "button")),
            "extra": extra}


def missing_id(rid, taken):
    """A "missing:" id for an unmatched reference whose id the target uses for something else: never one
    the target has, and different for different ids however long (the tail of a long id is hashed)."""
    def h(v):
        return hashlib.sha1(v.encode("utf-8", "surrogatepass")).hexdigest()[:8]
    m = "missing:" + rid
    if len(m) > 60:
        m = "missing:" + rid[:43] + "-" + h(rid)
    k = 1
    while m in taken:
        m, k = "missing:" + rid[:43] + "-" + h(f"{rid}|{k}"), k + 1
    return m


def _mapping(refs, target, kinds=False):
    """refs: what the graph uses, [{"id", "name" or None, ("kind")}]. Returns ({file id: target id}, the
    names (else ids) that matched nothing, [{"id", "name", ("kind")}] kept for the unmatched named ones).
    A control matches only one of the same kind. An unmatched id the target uses for something else gets a
    "missing:" id, so it never lights or drives the wrong thing."""
    by_name = {t["name"].lower(): t for t in target if isinstance(t, dict) and "id" in t and isinstance(t.get("name"), str)}
    taken = {t["id"] for t in target if isinstance(t, dict) and "id" in t}
    out, unmatched, kept, made = {}, [], [], set()     # made: ids this import gave out (never twice)
    for r in refs:
        hit = by_name.get(r["name"].lower()) if r.get("name") else None
        if hit is not None and (not kinds or hit.get("kind") == r.get("kind")):
            out[r["id"]] = hit["id"]
            continue
        unmatched.append(r["name"] or r["id"])
        new = missing_id(r["id"], taken | made) if r["id"] in taken or r["id"] in made else r["id"]
        made.add(new)
        if new != r["id"]:
            out[r["id"]] = new
        if r.get("name"):
            kept.append({"id": new, "name": r["name"], **({"kind": r["kind"]} if kinds else {})})
    return out, unmatched, kept


def map_into(parsed, groups, controls):
    """The parsed file's effect with its group and control ids mapped to the target project's (by name).
    Returns (effect without an id, {"groups": [names], "controls": [names]} that matched nothing). Every
    reference the graph uses counts: one the file doesn't list is unmatched, reported by its id."""
    eff = json.loads(json.dumps(parsed["effect"]))
    gids, cids = used_refs(eff)
    gl = {r["id"]: r for r in parsed["groups"]}
    cl = {r["id"]: r for r in parsed["controls"]}
    gmap, gun, gkept = _mapping([gl.get(g) or {"id": g, "name": None} for g in gids], groups)
    cmap, cun, ckept = _mapping([cl.get(c) or {"id": c, "name": None, "kind": None} for c in cids], controls, kinds=True)
    refs = _ref_params()
    g = eff.get("graph")
    for n in (g.get("nodes") if isinstance(g, dict) else None) or []:
        params = n.get("params") if isinstance(n, dict) and isinstance(n.get("params"), dict) else None
        if params is None:
            continue
        for name, kind in refs.get(n.get("type"), ()):
            v = params.get(name)
            m = gmap if kind == "group" else cmap
            if isinstance(v, str) and v in m:
                params[name] = m[v]
    eff.pop("id", None)
    for k in ("_refs", "_ledshader"):
        eff.pop(k, None)
    if gkept or ckept:
        eff["_refs"] = {"groups": gkept, "controls": ckept}   # names of what the target lacks: exported again
    if parsed.get("extra"):
        eff["_ledshader"] = parsed["extra"]      # unknown top-level fields: passed on by the next export
    return eff, {"groups": gun, "controls": cun}
