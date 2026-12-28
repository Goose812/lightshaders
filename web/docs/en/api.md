Everything the site does goes through an HTTP API, so scripts and other programs can do the same. This page has the rules, the way to make an effect, and the most used calls. If you just want Claude to make an effect, use the [Claude connection](#docs/claude) instead.

## Where to read more

The addresses below are paths on the Lightshaders server: put the address of this site, opened on the same network as Lightshaders, in front of them.

| Address | Content |
|---|---|
| `/llms.txt` | The guide for developers and their Claude, with more examples than this page |
| `/guide/node-graph.md` | The format of effects |
| `/guide/inputs.md`, `/guide/outputs.md`, `/guide/projects.md`, `/guide/timeline.md` | The other parts in detail |
| `/docs` | Every call, in a page where they can be read and tried. A call tried there is real |
| `/openapi.json` | The same list for programs |

The guides only open on the same network as Lightshaders.

## Rules

1. People may be under the lights. Use the preview until the effect works, and ask before you play something on the lights.
2. Effects are [calm](#docs/calm): no blinking or fast flashes.
3. Only change or delete effects you made. There is one Library for everyone.
4. Leave settings, devices and projects alone unless you have agreed on it with the person who runs the lights.
5. Never send to the LED controllers directly, and never send pixels as broadcast or multicast on the WiFi.
6. Send your name as `by` in calls that take it.

## Make an effect

1. `GET /api/nodes` gives every node type, and `GET /api/graph/examples` complete graphs to start from.
2. `POST /api/graph/validate` checks a graph and answers with `ok` and `errors`.
3. `POST /api/graph/frame` calculates one frame without touching the lights. The answer has 120 colours for each tube. Send the same `client` in every call, so that nodes with a memory work.
4. `POST /api/fx` saves it. Send `"pool": false`: otherwise the effect goes into the music pool and Music sync can start playing it.
5. `POST /api/fx/{id}/play` plays it on the lights.

This body for step 2 is a whole effect, white fog that drifts through the room:

```json
{"graph": {"version": 1,
  "nodes": [
    {"id": "c", "type": "code", "params": {"source":
      "float main() { return pow(noise(pos + time * 0.1), 3); }"}},
    {"id": "out", "type": "output"}],
  "links": [
    {"from": ["c", "result"], "to": ["out", "brightness"]}]}}
```

To save it, send the same `graph` to `/api/fx` together with these:

```json
{"name": "Fog", "scene": "graph", "pool": false,
 "by": "your name", "graph": {}}
```

### Genres

Music sync [prefers effects with genres](#docs/library/the-music-pool), and effects made with nodes or by Claude have none. To set them:

1. Take the effect's whole object from `fx` in `GET /api/state`.
2. Set `genres`, for example `["jazz", "soul"]`. An effect suits a song if one of the words is in the song's genre. At most 12.
3. Send the whole object to `POST /api/fx`. Fields you leave out get their default values, except `pool`.

## Common calls

| Call | Body | Changes the lights |
|---|---|---|
| `GET /api/state` | | No. Mode, effects, brightness, devices |
| `POST /api/mode` | `{"mode": "music"}`. Also `weather`, `aurora`, `price`, `daylight`, `off`, `wled` | Yes |
| `POST /api/brightness` | `{"value": 80}`, 0 to 100 | Yes |
| `POST /api/calm` | `{"on": true}` | Yes |
| `POST /api/music/colors` | `{"on": true, "colors": ["#ff1a1a", "#14c828"]}` | When Music sync is on |
| `POST /api/fx/{id}/play` | `{"by": "your name"}` | Yes |
| `GET /api/fx/{id}/ledshader` | | No. The effect as a file |
| `GET /api/layout` | | No. The position of every LED in metres |

A wrong body gives a 400 with a text that says what is wrong.

## WebSocket

Connect to `/ws`. The server sends:

- `{"type": "state", ...}` when you connect and after every change
- `{"type": "live", "strips": [...], "level", "bpm", "beat"}` 10 times a second, with 120 colours for each tube as hexadecimal text.

## MCP

`POST /mcp` is the server that Claude connects to. It answers JSON-RPC, one message at a time, and supports the protocol versions 2026-07-28 and 2025-11-25 with three older ones. `GET /room-lights.mcpb` gives the extension for the Claude desktop app. These are the tools:

| Tool | Does |
|---|---|
| `read_guide`, `list_nodes` | How effects are made, and the nodes |
| `list_effects`, `get_effect` | The Library, and one effect as a graph or file |
| `preview_effect` | Checks a graph, HLSL code or a saved effect, and gives a picture and measurements |
| `save_effect` | Adds an effect to the Library, or changes one made under the same `by` name that isn't in use. Otherwise it saves a copy. If the effect has been edited on the site since it was read, it has to be read again first |
| `import_effect` | Adds the contents of a `.ledshader` file |
| `lights_now` | What is on |
| `play_effect`, `put_back` | The only two that change the lights |

The rules for copies and for when an effect isn't played are in [What Claude can and can't do](#docs/claude/what-claude-can-and-cant-do).

## From the internet

Calls that change the mode, effects, brightness, Calm and colours also work over the internet. Settings, devices, projects, shows, inputs, outputs, uploads, imports, the guides and MCP answer with 403 there. Those calls also answer with 403 to a web page on another site, even on the same network.
