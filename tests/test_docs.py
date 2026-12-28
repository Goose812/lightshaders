"""The Docs tab's pages (web/docs/, shown by web/docs.js).   python -s tests/test_docs.py

Every page in index.json exists in English and Swedish with the same headings, all links, nodes and images resolve, only
the format in docs.js is used, and nothing holds an address or a key. Own runner, no pytest. Reads files only. The pages
are read with the site's own parser (docs.js) in node.js; without node.js those tests are skipped."""

import json
import os
import re
import shutil
import subprocess
import sys
import time
import traceback
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import graph  # noqa: E402

WEB = ROOT / "web"
DOCS = WEB / "docs"
LANGS = ("en", "sv")
# the table in docs/product/phase-8.md
PAGES = [["start", "claude", "assistant"], ["live", "programmer", "library"], ["first-effect", "editor", "nodes", "code", "people", "calm"],
         ["projects", "mapping", "inputs", "timeline", "outputs", "projection"], ["how-it-works", "api", "troubleshooting", "words"]]
NODES = {n["type"]: n for n in graph.schema()["nodes"]}


class Skip(Exception):
    pass


def read(p):
    return p.read_text(encoding="utf-8-sig")


def index():
    return json.loads(read(DOCS / "index.json"))["sections"]


def ids():
    return [p["id"] for s in index() for p in s["pages"]]


def run_js(expr, data):
    """expr gets d (docs.js) and x (the data), in node.js."""
    node = shutil.which("node")
    if not node:
        raise Skip("no node.js")
    js = ("const d=require(process.argv[1]);let s='';process.stdin.setEncoding('utf8').on('data',c=>s+=c).on('end',()=>{"
          "const x=JSON.parse(s);process.stdout.write(JSON.stringify(" + expr + "))})")
    r = subprocess.run([node, "-e", js, str(WEB / "docs.js")], input=json.dumps(data), capture_output=True, text=True,
                       encoding="utf-8", timeout=60)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


_pages = None


def pages():
    """(language, id) -> {"blocks", "ids"} for the pages that exist."""
    global _pages
    if _pages is None:
        texts = {f"{lg}/{i}": read(DOCS / lg / f"{i}.md") for lg in LANGS for i in ids() if (DOCS / lg / f"{i}.md").is_file()}
        got = run_js("Object.fromEntries(Object.entries(x).map(([k,v])=>{const b=d.parse(v);return [k,{blocks:b,ids:d.headingIds(b)}]}))", texts)
        _pages = {tuple(k.split("/")): v for k, v in got.items()}
    return _pages


def walk(blocks):
    """Every block, the ones inside lists and boxes too."""
    for b in blocks:
        yield b
        for inner in b["items"] if b["t"] == "list" else [b["blocks"]] if b["t"] == "box" else []:
            yield from walk(inner)


def tokens(blocks):
    """Every piece of running text: text, code, bold, links and broken links."""
    def deep(kids):
        for k in kids:
            yield k
            yield from deep(k.get("kids", []))
    for b in walk(blocks):
        for kids in [b["kids"]] if "kids" in b else [c for r in [b["head"], *b["rows"]] for c in r] if b["t"] == "table" else []:
            yield from deep(kids)


def category_ids():
    cats = sorted({n["category"] for n in NODES.values()})
    return {"category-" + s for s in run_js("x.map(d.slug)", cats)}


def sections(page):
    """The links in each part of a page, split at the headings."""
    out = [[]]
    for b in page["blocks"]:
        if b["t"] == "h":
            out.append([])
        out[-1].extend(k["href"] for k in tokens([b]) if k["t"] == "a")
    return [sorted(set(x)) for x in out]


def report(bad):
    assert not bad, f"{len(bad)} problems:\n  " + "\n  ".join(bad)


# ------------------------------------------------------------ the list of pages
def test_index_has_the_pages_of_the_specification():
    assert [[p["id"] for p in s["pages"]] for s in index()] == PAGES
    for s in index():
        for o in [s["title"]] + [p[k] for p in s["pages"] for k in ("title", "summary")]:
            assert set(o) == set(LANGS) and all(isinstance(v, str) and v.strip() == v and v for v in o.values()), o


def test_every_page_exists_in_both_languages():
    report([f"missing: web/docs/{lg}/{i}.md" for lg in LANGS for i in ids() if not (DOCS / lg / f"{i}.md").is_file()])


def test_no_page_outside_the_index():
    report([f"not in index.json: {p.relative_to(ROOT)}" for lg in LANGS for p in (DOCS / lg).glob("*") if p.suffix != ".md" or p.stem not in ids()])


# ------------------------------------------------------------ the pages
def test_same_headings_in_both_languages():
    """Swedish headings take the English ids by their order: the same number, the same levels, and the same links under each."""
    bad = []
    for i in ids():
        en, sv = (pages().get((lg, i)) for lg in LANGS)
        if not en or not sv:
            continue
        levels = [[b["level"] for b in p["blocks"] if b["t"] == "h"] for p in (en, sv)]
        if levels[0] != levels[1]:
            bad.append(f"{i}: heading levels differ, en {levels[0]}, sv {levels[1]}")
            continue
        for name, a, b in zip(["(top)", *en["ids"]], sections(en), sections(sv)):
            if a != b:
                bad.append(f"{i}/{name}: links differ, en {a}, sv {b}")
    report(bad)


def test_only_the_allowed_format():
    bad = []
    for (lg, i), p in pages().items():
        at = f"{lg}/{i}.md"
        for b in walk(p["blocks"]):
            if b["t"] == "raw":
                bad.append(f"{at}: not a block we have: {b['text'][:80]!r}")
            if b["t"] == "img" and not b["alt"].strip():
                bad.append(f"{at}: no alt text: {b['src']}")
            if b["t"] == "table":
                bad += [f"{at}: a table row with {len(r)} cells, the head has {len(b['head'])}" for r in b["rows"] if len(r) != len(b["head"])]
        for k in tokens(p["blocks"]):
            if k["t"] == "bad":
                bad.append(f"{at}: not an allowed link or image: {k['text']}")
            if k["t"] == "text" and re.search(r"\*\*|\]\(|\{\{|\}\}|`|</?[a-zA-Z][^>]*>|&[a-z]+;", k["text"]):
                bad.append(f"{at}: formatting or HTML shown as text: {k['text'][:80]!r}")
        if p["blocks"][:1] and p["blocks"][0]["t"] == "h" and p["blocks"][0]["level"] == 3:
            bad.append(f"{at}: begins with ###")
        bad += [f"{at}: an empty heading id" for x in p["ids"] if x == "section"]
    report(bad)


def test_generated_blocks():
    for (lg, i), p in pages().items():
        gen = [b["name"] for b in p["blocks"] if b["t"] == "gen"]
        assert gen == {"nodes": ["nodes"], "claude": ["connect"]}.get(i, []), (lg, i, gen)


def test_links_resolve():
    src = read(WEB / "app.js")
    views = {m[0]: re.findall(r"'([^']*)'", m[1]) for m in re.findall(r"(\w+): \[([^\]]*)\]", re.search(r"const VIEWS = \{(.*?)\};", src, re.S)[1])}
    assert {"live", "outputs", "docs"} <= set(views)
    cats, bad = category_ids(), []
    for (lg, i), p in pages().items():
        for k in tokens(p["blocks"]):
            if k["t"] != "a" or k["kind"] != "hash":
                continue
            view, *rest = k["href"][1:].split("/")
            if view != "docs":
                ok = view in views and len(rest) < 2 and (not rest or rest[0] in views[view])
            elif not rest:
                ok = True
            else:
                page, head = rest[0], "/".join(rest[1:])
                known = set((pages().get(("en", page)) or {"ids": []})["ids"]) | ((set(NODES) | cats) if page == "nodes" else set())
                ok = page in ids() and (not head or head in known)
            if not ok:
                bad.append(f"{lg}/{i}.md: {k['href']} leads nowhere")
    report(bad)


def test_nodes_exist():
    """Node types in graph examples (JSON). Links to nodes are checked with the other links."""
    bad = []
    for (lg, i), p in pages().items():
        for b in walk(p["blocks"]):
            if b["t"] == "code" and '"nodes"' in b["text"]:
                bad += [f"{lg}/{i}.md: no node type {x!r}" for x in re.findall(r'"type"\s*:\s*"([^"]+)"', b["text"]) if x not in NODES]
    report(bad)


def test_headings_dont_hide_a_node():
    """#docs/nodes/<type> is the node, so no heading on that page may have the same id."""
    for lg in LANGS:
        p = pages().get((lg, "nodes"))
        assert not p or not set(p["ids"]) & (set(NODES) | category_ids()), p["ids"]


def test_images_exist():
    have = {p.name for p in (DOCS / "img").glob("*")}
    report([f"{lg}/{i}.md: no web/docs/img/{b['src']}" for (lg, i), p in pages().items() for b in walk(p["blocks"]) if b["t"] == "img" and b["src"] not in have])


def test_no_addresses_or_keys():
    """The site can be opened from the internet."""
    rules = {"an IP address": r"(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])", "an IPv6 address": r"(?i)(?<![0-9a-f:])(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}|::1\b(?!')",
             "a tunnel address": r"(?i)\bts\.net|trycloudflare|tailscale|\.cfargotunnel", "a key": r"(?i)\bsk-[\w-]{8,}|\b(?:gh[pousr]|xox[a-z])[_-]\w{8,}|[?&]k=\w|\b[0-9a-f]{24,}\b|BEGIN [A-Z ]*PRIVATE KEY",
             "a MAC address": r"(?i)\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b"}
    bad = []
    for p in [WEB / "docs.js", WEB / "docs.css", *(x for x in DOCS.rglob("*") if x.suffix in (".md", ".json", ".svg"))]:
        s = read(p)
        bad += [f"{p.relative_to(ROOT)}: {what}: {m[0]}" for what, rx in rules.items() for m in re.finditer(rx, s)]
    report(bad)


# ------------------------------------------------------------ the search
# what people type -> the pages (or page/heading) that answer it: one of them among the first three sections found
FINDS = {
    "en": {"live": ["stop music sync", "own colors", "my own colours while music plays", "film", "movie", "turn the lights down", "dim the lights"],
           "troubleshooting live": ["went dark", "why did the lights go dark"], "troubleshooting": ["lights blink strangely", "flickering"],
           "troubleshooting calm": ["blinking", "strobe"], "live library": ["colors"], "start live claude": ["mobile"],
           "claude": ["install claude", "Claude"], "timeline": ["run a show"],
           "timeline/cues-and-go": ["run a show with cues"], "live/brightness-and-off": ["too bright"], "live/night": ["working late"], "how-it-works": ["How it works"], "nodes": ["noise", "if"]},
    "sv": {"live": ["sänka ljuset", "bara mina färger", "stoppa music sync"], "troubleshooting live": ["blev mörkt"], "timeline": ["köra en show"],
           "timeline/cues-and-go": ["köra en show med cues"], "live/night": ["jobba sent"],
           "live/brightness-and-off": ["för ljust", "för starkt ljus", "dämpa ljuset", "tända lampan"],
           "troubleshooting": ["blinkar konstigt", "lamporna blinkar"], "start live claude": ["mobil"], "how-it-works": ["hur det fungerar"]}}


def search(lg, queries):
    """-> for each query {"all": every word was found, "hits": ["page/heading", ...]}."""
    ps = [p for s in index() for p in s["pages"]]
    docs = [{"blocks": pages()[(lg, p["id"])]["blocks"], "ids": pages()[("en", p["id"])]["ids"]} for p in ps]
    return run_js("(e=>x.q.map(q=>{const r=d.search(e,q);return {all:r.all,hits:r.hits.map(h=>h.page.id+'/'+h.id)}}))(d.entries(x.pages,x.docs,x.lg,x.nodes))",
                  {"pages": ps, "docs": docs, "lg": lg, "nodes": list(NODES.values()), "q": queries})


def test_search_finds_what_people_type():
    bad = []
    for lg, finds in FINDS.items():
        want = [(q, where.split()) for where, qs in finds.items() for q in qs]
        for (q, where), got in zip(want, search(lg, [q for q, _ in want])):
            if not {x for h in got["hits"][:3] for x in (h, h.split("/")[0])} & set(where):
                bad.append(f"{lg}: {q!r} finds {got['hits'][:3] or 'nothing'}, not {' or '.join(where)}")
    report(bad)


def test_search_rules():
    closest, nothing, empty, forms = search("en", ["calm qwertyuiop", "qwertyuiop", " ?! ", "Lighting, colours!"])
    assert closest["hits"] and not closest["all"] and not nothing["hits"] and not empty["hits"] and forms["all"] and forms["hits"]


def test_search_words():
    """"find" in index.json: for headings that exist, in both languages."""
    bad = []
    for p in (p for s in index() for p in s["pages"]):
        for k, v in p.get("find", {}).items():
            if k and k not in pages()[("en", p["id"])]["ids"]:
                bad.append(f"{p['id']}: no heading {k!r}")
            if not isinstance(v, dict) or set(v) != set(LANGS) or not all(isinstance(x, str) and x.strip() for x in v.values()):
                bad.append(f"{p['id']}: find {k!r} needs a text in en and sv")
    report(bad)


# ------------------------------------------------------------ docs.js
def test_parser():
    md = "\n".join([
        "Text over", "two lines, `a*b` and **bold `**` end** \\*.", "- one", "  more", "- two", "  1. inner", "", "1. a", "", "   ```hlsl", "   x", "", "     y", "   ```", "2. b", "",
        "> **Warning:** Careful", "> - x", "", "| a | b |", "|---|:-:|", "| `x\\|y` | [c](#docs/live) |", "![Alt](img/a.png)", "## What’s new in `.ledshader`?", "### Åäö & more", "### Åäö & more", "{{nodes}}"])
    b = run_js("d.parse(x)", md)
    assert [x["t"] for x in b] == ["p", "list", "list", "box", "table", "img", "h", "h", "h", "gen"], [x["t"] for x in b]
    assert b[0]["kids"][0]["text"] == "Text over two lines, " and b[0]["kids"][1] == {"t": "code", "text": "a*b"}
    assert b[0]["kids"][3]["kids"][1] == {"t": "code", "text": "**"} and b[0]["kids"][4]["text"] == " *."
    assert len(b[1]["items"]) == 2 and b[1]["items"][0][0]["kids"][0]["text"] == "one more" and b[1]["items"][1][1]["ordered"]
    assert b[2]["items"][0][1] == {"t": "code", "lang": "hlsl", "text": "x\n\n  y"} and len(b[2]["items"]) == 2
    assert b[3]["kind"] == "warning" and [x["t"] for x in b[3]["blocks"]] == ["p", "list"]
    assert b[4]["rows"] == [[[{"t": "code", "text": "x|y"}], [{"t": "a", "kind": "hash", "href": "#docs/live", "kids": [{"t": "text", "text": "c"}]}]]]
    assert run_js("d.headingIds(d.parse(x))", md) == ["whats-new-in-ledshader", "aao-more", "aao-more-2"]


def test_parser_refuses_everything_else():
    links = ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,x", "http://example.com", "//example.com", "/api/state", "https://user@example.com/", "https:example.com",
             "vbscript:x", "#", "#Docs", "#docs/<b>", "file:///c:/", "mailto:a@b.se?bcc=c@d.se", "img/a.png"]
    for href, b in zip(links, run_js("x.map(h=>d.parse('a ['+'b]('+h+') c'))", links)):
        assert not [k for k in tokens(b) if k["t"] == "a"], (href, b)
        assert href in json.dumps(b, ensure_ascii=False), (href, b)                                   # it shows as text
    blocks = ["# Title", "#### Small", "---", "<script>x</script>", "<b>x</b>", "> quote", "![a](https://example.com/a.png)", "![a](img/../../a.png)", "![a](/img/a.png)", "{{other}}", "| a |", "```\nopen"]
    for md, b in zip(blocks, run_js("x.map(d.parse)", blocks)):
        assert [x["t"] for x in b] == ["raw"], (md, b)
    deep = "\n".join("  " * i + "- x" for i in range(400))
    assert run_js("x.map(m=>d.parse(m).length)", [deep, "[" * 3000, "**" * 3000, "`" * 3000, "> " * 3000, "|" * 3000 + "\n" + "|-" * 3000])


def test_page_text_never_becomes_html():
    assert not re.search(r"innerHTML|outerHTML|insertAdjacentHTML|document\.write|createContextualFragment|DOMParser|\beval\b|setHTML|srcdoc", read(WEB / "docs.js"))


def test_both_languages_have_every_text():
    s = read(WEB / "docs.js")
    en, sv = (re.search(r"\n    " + lg + r": \{\n(.*?)\n    \},", s, re.S)[1] for lg in LANGS)
    keys = [set(re.findall(r"(?:^|, |\n)\s*(\w+): '", x)) for x in (en, sv)]
    assert len(keys[0]) > 50 and keys[0] == keys[1], keys[0] ^ keys[1]



# the server's sentences the Patch shows (web/outputs.js ERR): each one in Swedish, with no English left in it
SERVER_SENTENCES = [
    "Universe “Stage” sends nothing: set the port.", "Universe “Stage” sends nothing: Set the port.",
    "Universe “Stage” sends nothing: set the address.", "Universe “Stage” sends nothing: Set the address.",
    "Set the port.", "Set the address.",
    "“A” and “B” both send to USB DMX · no port: this output of “C” sends nothing.",
    "“A” and “B” both send to Art-Net 1 · no address: this output of “C” sends nothing.",
    "Stage: two of its outputs send to the same universe (sACN 3 · multicast).",
    "Its entry in devices.json can’t be read (changed by hand?).",
    "Its profile isn't in this project: choose one.",
    "Fixture “P1”: Its entry in devices.json can't be read (changed by hand?). It is kept and sends nothing: fix or delete it in Outputs › Patch.",
    "12 more fixtures can't be used either: they are kept and send nothing (Outputs › Patch).",
    "Its shutter is held closed, so it stays dark: the shutter's home value is in a strobe range. Give the shutter an open range.",
    "Fixture profile “X”: channel 3 (Shutter): it has no open or dimmer range and its home value (8) is in a strobe, rotate or other range, so it would strobe while lit. Give it an open range.",
    "Fixture “P1”: the first channel must be a whole number from 1 to 512.",
    "Fixture “P1”: its profile isn't in the file. It is kept and sends nothing: fix or delete it in Outputs › Patch.",
    "Fixture “P1”: its 8 channels don't fit from channel 510 to 512. Start at channel 505 or lower.",
    "Fixture “P1”: give the fixture's universe (its id, u-…).",
    "Fixture “P1”: a fixture is one strip of 1 LED (its cells).",
    "Fixture “P1”: a fixture is one strip of 4 LEDs (its cells).",
    "Fixture “P1”: channel 7 (Shutter): it is the fixture's only way to go dark but has no closed range (and no dimmer range), so it would stay lit. Give it a closed range.",
    "No such fixture profile: save it under Fixtures first.",
    "Entry 3: “P1”: its profile isn't in this project: choose one.",
    "“P1” can't be moved: its profile isn't in this project. Choose one, or delete it.",
    "Fixture profile “X”: channel 1 (Dimmer): it has strobe, rotate or other ranges but no dimmer range, so an effect would drive it through them. Give it a dimmer range (the values that set the brightness), or use another attribute for this channel.",
]
ENGLISH = re.compile(r"sends nothing|\bno port\b|\bno address\b|\bset the\b|It is kept|can't|can’t|\bIts\b|\bFixture\b|\bUniverse\b|\bchannel\b|\brange\b")


def errtext(lang, sentences):
    node = shutil.which("node")
    if not node:
        raise Skip("no node.js")
    js = ("global.window=global;global.localStorage={getItem:()=>null,setItem(){}};"
          "global.document={getElementById:()=>null,querySelector:()=>null,addEventListener(){}};"
          "global.matchMedia=()=>({matches:false,addEventListener(){}});require(process.argv[1]);"
          "window.Outputs.init({lang:()=>process.argv[2]});let s='';process.stdin.setEncoding('utf8').on('data',c=>s+=c)"
          ".on('end',()=>process.stdout.write(JSON.stringify(JSON.parse(s).map(window.Outputs.errText))))")
    r = subprocess.run([node, "-e", js, str(WEB / "outputs.js"), lang], input=json.dumps(sentences), capture_output=True,
                       text=True, encoding="utf-8", timeout=60)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


def test_the_patchs_server_sentences_are_translated():
    sv = errtext("sv", SERVER_SENTENCES)
    report([f"{e}\n    -> {s}" for e, s in zip(SERVER_SENTENCES, sv) if ENGLISH.search(s)])
    whole = [e for e in SERVER_SENTENCES if not e.startswith("Set the ")]   # (those two become a label: "Set the address")
    en = errtext("en", whole)                                              # English: the sentence itself, the reason lower-case
    report([f"{e}\n    -> {s}" for e, s in zip(whole, en) if s.replace("’", "'") != e.replace("’", "'").replace(": Set the", ": set the")])

if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    tests = [(k, v) for k, v in list(globals().items()) if k.startswith("test_") and callable(v)]
    failed = 0
    for name, fn in tests:
        t0 = time.perf_counter()
        try:
            fn()
            print(f"ok    {name}  ({(time.perf_counter() - t0) * 1000:.0f} ms)")
        except Skip as e:
            print(f"skip  {name}  ({e})")
        except AssertionError as e:
            failed += 1
            print(f"FAIL  {name}")
            if str(e):
                print(e)
            else:
                traceback.print_exc()
        except Exception:
            failed += 1
            print(f"FAIL  {name}")
            traceback.print_exc()
    print(f"\n{len(tests) - failed}/{len(tests)} passed")
    sys.exit(1 if failed else 0)
