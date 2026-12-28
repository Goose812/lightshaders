# The assistant (phase 14c): how the parts fit

Three parts: the setup tools with their log and undo (`mcp_setup.py`, `assistant.py`), the panel (`web/assistant.js`), and the
terminal (`termproc.py`, `assistant_term.py`).

## Who may do what
- `/mcp` without the setup key: the ten tools of phase 8, unchanged.
- `/mcp` with the header `X-Lightshaders-Key: <setup key>`: also the setup tools (19, of which six are for the programmer, palettes, looks and cue lists). A wrong key is a 403 (not a 401: Claude Code would answer that with a sign-in of its own).
- `/api/assistant*`: the local network, from Lightshaders' own pages (as every page's writes).
- `/api/assistant/terminal` and `/ws/assistant`: only this PC (see "The terminal").

## The switch "Live on the lights"
In memory, off at every start. It concerns calls made with the setup key, and only the project on the lights: other projects can
always be changed, since nothing of theirs is sent.

| On the project on the lights | Off | On |
|---|---|---|
| Something new that nothing uses yet (a group, a control without an action, a show, a projection scene) | yes | yes |
| Changing something that isn't in use on the lights now | yes | yes |
| Changing something in use now, layers, the Patch, a control with an action, a binding another control has | refused | yes |
| `play_effect`, `put_back` | refused | yes, with their own rules |
| `set_programmer` in Blind; a palette, look or cue list that nothing on the lights uses | yes | yes |
| `set_programmer` while the programmer is on the lights; a palette, look or cue list in use now | refused | yes |
| `play_look`: GO, back, stop, the programmer on the lights or in Blind | refused | yes |

"In use now" for these: a list that plays, every look in it (its cues can go on by themselves), a look that plays, and the palettes of those looks
and of a programmer that is on the lights. At night, during a show, in WLED's own mode or when the lights are off nothing is
started, as with `play_effect`; stopping works. In a project that isn't on the lights `play_look` is refused whatever the switch says: only a person puts a project there.

A refusal says that the switch is off and what the person can do. Undo by a person in the panel isn't limited by the switch.

## The programmer is shared
There is one programmer per project, and the person at the page and Claude hold it together. The rules (`mcp_setup.t_set_programmer`):
- **It has to have read what is there.** `set_programmer` needs the programmer's `rev` as soon as it holds anything, and is refused if anybody
  changed it since. The check is made again under the desk's own lock. An empty one needs no rev.
- **What it doesn't name stays.** `clear: ["*"]` is the only way to let go of everything.
- **What it replaces is said.** The answer lists the lights that held something before, so that Claude can tell the person, and the line in the log says how many.
- **Undo is per strip.** It puts back exactly what those strips held, in the same order. It is possible as long as nobody has changed those strips
  since; what others have set on other lights stays. After a restart the programmer is empty, so then it is "removed".
- **A look gets all of it,** the person's values too, as on the page. `save_look` therefore takes the programmer's rev as `record`, and its answer lists what the look holds.

`aim` goes to `programmer.py` as it came: the tools know nothing of its forms. The text about them is in one place, `mcp_guide.AIM`.
Areas that are off limits are read (`get_programmer`); no tool changes them.

**Undo of what plays:** a look or list that was started is stopped, one that was stopped or stepped goes back to its cue (it lies on top then), the programmer goes
back to Blind or to the lights. Only while the same cue still plays. Undoing a new look, palette or list is refused while something uses it.

## State (`/api/state` and `/ws`)
- `assistant: {"rev": n, "live": bool, "terminal": "off" | "stopped" | "running"}`, only to the local network. `rev` moves with
  every logged call, undo and change of the switch: read `GET /api/assistant` again.
- `groups_rev`, `shows_rev`: `{project: n}`, moving with every save, as `controls_rev` does.

## Saves that don't overwrite someone else's
`GET /api/projects/{pid}/groups`, `.../controls` and `.../shows/{sid}` answer with `"rev"` (text). `PUT` to the same addresses takes an
optional `"rev"` and answers with the new one. If someone saved since: 409 `{"detail": text, "rev": now, "groups" | "controls" | "show":
what is there now}`. Without `rev` they save as before.

## `GET /api/assistant`
```
{"rev", "live", "connected": unix time of the last call with the key, or null,
 "tools": [{"name", "title", "kind": "read" | "write" | "lights"}],
 "log": [entry, ...]}                                       newest first, at most 200
entry = {"id": n, "at": unix time, "client": "terminal" | "other", "by": name or null, "tool", "kind": "read" | "change" | "lights",
         "status": "done" | "refused" | "undone",
         "project", "project_name", "area": "effect" | "group" | "control" | "layers" | "show" | "patch" | "projection" |
             "programmer" | "palette" | "look" | "list" | "playback" | null,
         "item": id or null, "item_name": text or null, "new": bool,
         "what": {"en", "sv"}, "why": {"en", "sv"} or null (a refusal's reason for the person), "told": text or null (what the Claude was told, English),
         "undo": "yes" | "no" | "changed" | "removed" | "gone"}
```
`undo`: `yes` it can be undone now; `changed` it was changed since; `removed` it is gone since; `gone` too old, or its project is gone; `no` nothing to undo.

- `POST /api/assistant {"live": bool, "by"?}` → as GET.
- `POST /api/assistant/undo/{id} {"by"?}` → as GET. 409 `{"detail": {"en", "sv"}}` with the reason when it can't.
- `POST /api/assistant/key {"new"?: true}` → `{"key", "address": ".../mcp", "command": the line that adds it to Claude Code}`. `new`
  makes another key; the old one stops working.

## The terminal
Only this PC: the client's address is a loopback address, no proxy headers, the `Host` is `127.0.0.1`, `localhost` or `[::1]`, and
an `Origin`, if any, equals it (required for the websocket).

- `GET /api/assistant/terminal` → `{"here": false}` from anywhere else. Here: `{"here": true, "build": Windows' build number, "enabled", "installed": is pywinpty there, "install": the PowerShell line that installs it,
  "program": {"found", "version", "tested", "newer": bool, "signed_in": bool or null, "checked": unix time} or null, "running": bool,
  "token": text or null}`. The token is made at each start of the server and given only while the terminal is enabled.
- `POST /api/assistant/terminal {"enabled": bool}` | `{"action": "check" | "stop" | "restart"}` → as GET.
- `/ws/assistant`: the first message is `{"type": "open", "token", "cols", "rows", "start": bool}` within 5 s. Then
  - to the server: `{"type": "input", "data"}` (at most 32 kB a message), `{"type": "resize", "cols", "rows"}`;
  - to the page: `{"type": "ready", "running", "replay": text, "sizes": [[from, cols, rows], …], "asks": true or missing}`, `{"type": "data", "data"}`, `{"type": "exit", "code"}`, `{"type":
    "error", "code": "disabled" | "missing" | "failed", "msg"}`.
  Several pages can be open at once: all see the same, all can type, the last one to resize decides the size.

Details of these messages (`assistant_term.py`):
- **`ready` can come again**: when the program was started again, and to a page that fell more than 1 MB behind. Each time: clear
  the terminal, write `replay`, and go on. The program places its cursor by row and column, so the replay is right only on a terminal
  that gets the same sizes at the same points: before character `from` (counted in code points) make it `cols` × `rows`, and take
  the page's own size again after the last one. `asks`: the program's questions in it (what are you, where is the cursor) haven't
  been answered yet, so the terminal's answers are sent; otherwise they are dropped. If the last program has ended, `ready` with `"running": false` is followed by its `exit`.
- With `"start": true` the first `ready` comes when the program runs, or has failed to: then `error` follows. That can take some
  seconds the first time, while Claude Code is looked for. Later failures (`restart`) go to every open page.
- `error` `disabled` closes the socket, as do a wrong token, a malformed message (1008) and a message over 64 kB (1009). A paste
  over 32 kB is sent in pieces; 8,000 characters a piece always fit.
- `program` is null until Claude Code has been looked for. That happens by itself once the terminal is on, and with `check`, which
  also works while it is off. `POST` answers 403 from anywhere else and 409 for `restart` while it is off.
- At most eight sockets at a time. `/ws/assistant` also needs an `Origin` with `http://`, the same host and the same port.

### What Claude Code is started with
In `<data>/assistant/work`, an empty folder: `claude --restricted --tools "" --strict-mcp-config --mcp-config mcp.json --settings
settings.json --append-system-prompt-file guide.md --no-chrome` (full paths). The files are written anew before each start. The
setup key is only in `mcp.json`: a process's arguments can be read by other programs.
- `--restricted` (Claude Code 2.1.248 or later; older ones are refused) loads only our settings, not the user's or a project's.
- `settings.json` also turns off Remote Control, which would let someone type here from another device, and background sessions,
  which would outlive the terminal. A deny list names the tools that reach the PC, in case `--tools ""` ever misses one.
- `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1`: the folder is inside Lightshaders', whose `CLAUDE.md` is for developers.
- Anthropic documents one built-in tool that can't be removed: `EndConversation`, which only ends the conversation.
- Everything it starts ends with it, a browser included if its sign-in had to start one.

`ROOMLIGHTS_FAKE_CLAUDE=1` puts `tests/fake_claude.py` in Claude Code's place, to try the terminal in the sandbox.
