/* Lightshaders – node graph editor, modelled on Unreal's material editor.
   Contract: ../docs/node-graph.md (graph JSON, node schema, Editor API).
   Vanilla JS, no build step. Everything node-specific comes from the schema (GET /api/nodes);
   the only node types known by name are "output" and "code". Text from the schema/graph goes in via textContent.

     const ed = GraphEditor.mount(el, {schema, graph, onChange, requestPreviews, strings});
     ed.getGraph(); ed.setGraph(graph); ed.destroy();

   Extra options: previewInterval (ms, re-fetch previews while idle; 0 = only after edits),
                  panel (false = start with the details panel hidden),
                  minFrameZoom (default 0.6: automatic framing - mount, resize, setGraph, frameAll() - never zooms
                  out further; a bigger graph is shown around its Output node instead. F / Home / the toolbar
                  button always fit everything).
                  insets ({top, right, bottom, left} px, or a function (canvasSize) returning one: parts of the
                  canvas the host covers, e.g. a docked viewport; framing and newly placed nodes stay clear of them).
                  groups ([{id, name, color}] = the project's groups, e.g. GET /api/groups; null/absent = unknown):
                  params of type "group" (Group node, Output) are a select of "All LEDs" + these, or a text
                  field for the id when the list is unknown. A saved id not in the list shows as "id (not in
                  this project)".
                  groupName(id) -> name or null: a saved id not in the list shows as "Name (not on the
                  lights)" when its name is known (e.g. the group of another project).
                  groupsHint (string): said in the group select and the Output panel while the list is empty
                  (e.g. where groups are made).
                  controls ([{id, name, kind}] = the project's controls), controlsHint, controlName(id): the same
                  for params of type "control" (the Control node), with "No control" for an empty value.
                  media ([{id, name, kind, seconds, state, progress, message, trimmed, used_by}] = GET /api/media; null =
                  unknown: a text field), uploadMedia(file, onProgress(0..1)) -> Promise<entry>, checkMedia(file) -> why not,
                  or null, deleteMedia(id, force) -> Promise<null, or the effects that use it (not deleted)>: for params of type "media" (the Video / Image node). A video or image dropped on the
                  canvas uploads it into a new node. ed.setMedia(list | null, note?) when the list changed.
                  listNdi() -> Promise<{available, sources: [{name}]} | null> (GET /api/ndi): for params of type "ndi"
                  (the NDI node); asked every 4 s while such a picker is on screen.
                  refName(kind, id) -> name or null (kind 'groups' | 'controls'): the name the effect carries for
                  a ref the project doesn't have (an imported effect), shown as "Name (not in this project)".
   The Code node (type "code") takes its pins from its own text (hlsl.js, loaded before this file).
   Extra methods: ed.setErrors([{node, message, line?}]) (e.g. from /api/graph/validate; node: null = a graph-wide
                  error, listed in the panel's Graph section), ed.frameAll(), ed.focus(), ed.setGraph(g, {keepHistory}),
                  ed.setGroups(list | null, hint?) (the groups changed: group fields refill in place; hint
                  replaces groupsHint when given), ed.setControls(list | null, hint?) (the same for controls),
                  ed.setGestures(list | null) (the trained gestures, [{id: "g:<id>", name}], for params of type
                  "gesture": the Hand node; opts.gestures gives the first list).

   Round 2 (schema additions, see docs/node-graph.md): `variadic` {param, min, max} nodes show the first
   params[param] inputs with an "Add pin" row; `hotkey` (hold the key + click the canvas to place the node);
   `compact` nodes (Reroute) draw as a small dot; hidden params are never shown as fields; previews may carry
   {type, min, max, uniform, values} and floats then draw as a little line graph.
   Comments live at the graph's top level: "comments": [{id, x, y, w, h, text, color}] (only written when there
   are any). Copying a selection that includes the Output puts its settings and its incoming links in the clip;
   pasting applies them only where the target's Output still has default settings / free pins (never a 2nd Output).

   Keys: Tab / right-click empty space = add node · hold a node hotkey + click = place it (also on releasing
   a dragged wire) · right-click a node, pin, wire or comment = its menu · double-click a wire = reroute ·
   C = comment around the selection · Q = straighten · Shift+W/A/S/D = align top/left/bottom/right edges ·
   Ctrl+Del = delete keeping links · F / Home = frame · [ ] = next / previous node · Esc = cancel a drag. */
'use strict';

(() => {
  const SVGNS = 'http://www.w3.org/2000/svg';
  const GRID = 16;
  const MAX_NODES = 96, MAX_LINKS = 192;
  const ZMIN = 0.1, ZMAX = 2.5;
  const PREVIEW_DEBOUNCE = 300;

  // All UI text. Override any key with mount(..., {strings: {...}}) (e.g. Swedish).
  const STRINGS = {
    editor_label: 'Node graph editor',
    search_ph: 'Search nodes…',
    no_match: 'Nothing matches “{q}”.',
    fits_pin: 'Nodes that fit {pin}',
    add_node: 'Add node', frame_all: 'Frame all, or the selection (F)', undo: 'Undo (Ctrl+Z)', redo: 'Redo (Ctrl+Y)',
    delete_sel: 'Delete selection (Del)', toggle_panel: 'Details panel',
    hint: 'Right-click or Tab: add node · Drag a pin to wire · Alt-click: break · F: frame',
    zoom_reset: 'Zoom {z}%. Click for 100%',
    empty_title: 'Start from Output',
    empty_body: 'Right-click or press Tab to add a node, then wire it into Output.',
    graph: 'Graph', graph_title: 'Settings', graph_sub: 'For the whole effect. Select a node to edit it.',
    space: 'Space',
    space_uv: 'UV', space_world: 'World',
    space_uv_help: 'Position along each tube: u runs 0 to 1 from its start to its end. Every tube shows the same pattern along its length.',
    space_world_help: 'Where each LED really hangs, in metres from the origin. Patterns move through the room as one picture.',
    space_note: 'The Coordinates node follows this. TexCoord and World Position always give their own.',
    origin: 'Origin', 'origin_room-centre': 'Room centre', origin_custom: 'Custom', origin_xyz: 'Point (room m)',
    origin_help: 'Room centre is the middle of the room, at the ceiling. A custom origin is a point in room metres: x and y as on the plan, z down from the ceiling.',
    auto_time: 'time', auto_distance: 'distance', auto_title: 'Unwired: uses {v}',
    stats: '{n} nodes · {l} links', limits: 'Up to {n} nodes and {l} links.',
    params: 'Settings', inputs: 'Inputs', outputs: 'Outputs', preview: 'Preview',
    not_connected: 'Not connected', from_input: 'Set by the wired input',
    uses_coords: 'coords', default_is: 'Default {v}',
    stateful: 'Remembers the previous frame',
    selection: 'Selection', n_selected: '{n} nodes', n_selected_sub: 'Selected together. Drag one to move them all.',
    duplicate: 'Duplicate', delete: 'Delete', show_preview: 'Show preview', hide_preview: 'Hide preview',
    unknown_node: 'Unknown: {type}', unknown_help: 'This node type isn’t in the schema. It is kept as it is.',
    bad_type: '{a} can’t plug into {b}', bad_mix: '{a} and {b} don’t mix here',
    loop: 'That would make a loop', same_node: 'A node can’t feed itself',
    too_many_nodes: 'A graph can have at most {n} nodes', too_many_links: 'A graph can have at most {n} links',
    output_stays: 'Output always stays',
    keys: 'Keys',
    key_add: 'Add node', key_wire: 'Wire', key_break: 'Break a link', key_move_links: 'Move links',
    key_frame: 'Frame all, or the selection', key_pan: 'Pan', key_zoom: 'Zoom', key_box: 'Box select',
    key_dup: 'Duplicate', key_undo: 'Undo / redo', key_nav: 'Next / previous node',
    k_rmb: 'Right-click', k_tab: 'Tab', k_drag_pin: 'Drag a pin', k_alt: 'Alt-click', k_ctrl_drag: 'Ctrl-drag a pin',
    k_f: 'F', k_pan: 'Right/middle-drag', k_wheel: 'Wheel', k_box: 'Drag on empty space',
    k_dup: 'Ctrl+D', k_undo: 'Ctrl+Z / Ctrl+Y', k_nav: '[ and ]',
    key_spawn: 'Place that node', k_spawn: 'Hold a key + click', key_menu: 'Node / pin menu', k_rclick: 'Right-click a node',
    key_reroute: 'Reroute', k_dblwire: 'Double-click a wire', key_comment: 'Comment', k_c: 'C',
    key_straighten: 'Straighten', k_q: 'Q', key_align: 'Align edges', k_align: 'Shift+W/A/S/D',
    key_bypass: 'Delete, keep links', k_bypass: 'Ctrl+Del', hotkeys: 'Hold + click',
    // round 2
    recent: 'Recent', spawn_tip: 'Click to place {title}', adds_pin: 'Adds a pin',
    add_pin: 'Add pin', remove_pin: 'Remove pin', remove_last_pin: 'Remove last pin',
    copy: 'Copy', delete_keep: 'Delete, keep links', break_all: 'Break all links', break_links: 'Break link', break_n_links: 'Break {n} links',
    swap_inputs: 'Swap inputs', straighten: 'Straighten', insert_reroute: 'Insert reroute', insert_node: 'Insert node…', fits_wire: 'Goes into the wire {a} → {b}', comment_sel: 'Comment around selection',
    comment: 'Comment', comment_default: 'Comment', comment_rename: 'Rename', comment_delete: 'Delete comment', comment_select: 'Select nodes inside',
    comment_text: 'Text', comment_color: 'Colour', comment_sub: 'Drag the title to move it with the nodes inside. Drag the corner to resize.',
    ignored_unlinked: 'Ignored when not wired', range: 'Range {a} … {b}', uniform: 'Same on every LED',
    graph_errors: 'Problems', took_output: 'Took the Output settings from the copy',
    // phase 3: groups
    group_all: 'All LEDs', group_missing: 'Missing: {id}', group_missing_tip: 'Missing: {id} (not in this project)', group_missing_named: 'Not on the lights: {name}', group_id_ph: 'Group id (empty = all LEDs)',
    out_group: 'Which LEDs', out_group_help: 'Every LED, or only one group’s: the rest stays dark. Groups are made in Setup.',
    code_edit: 'Edit code', code_label: 'Code', code_wider: 'Wider', code_narrower: 'Narrower', code_help: 'What you can use',
    code_help_pins: 'Pins: every parameter of main is an input (float, float2, float3). The return value is the output result; out parameters are more outputs. A default, like float speed = 1.0, is the value when nothing is wired.',
    code_help_values: 'Values: pos (metres, or UV as set on Output), uv (0–1 along the tube, and the tube 0–1), time (seconds), beats, index, leds, tube, tubes, PI, TAU.',
    code_help_fns: 'Functions: HLSL’s own (sin, lerp, smoothstep, frac, length…), noise(p) from 0 to 1, palette(x) for the song’s colours, hsv(h, s, v).',
    code_help_not: 'Not supported: textures, arrays, matrices, structs and #define. A loop’s number of rounds must be fixed, at most 64.',
    // phase 4: controls
    type_cc: 'CC', type_note: 'Note',
    ndi_none: 'No source', ndi_gone: '{name} (not found now)', ndi_searching: 'Looking for NDI sources…', ndi_empty: 'No NDI sources on the network', ndi_missing: 'NDI isn’t installed on the Lightshaders PC', office_only: 'Only from the same network as Lightshaders',
    // videos and images
    media_none: 'Nothing chosen', media_missing: 'Not on this Lightshaders server', media_upload: 'Upload a video or image', media_sending: 'Uploading {p}%',
    media_working: '{name} (preparing {p}%)', media_failed: '{name}: {message}', media_delete: 'Delete from the library', media_delete_q: 'Delete “{name}” from the library?',
    media_delete_used: 'Delete “{name}”? These effects use it and lose the picture: {used}.', media_trimmed: 'Only the first {s} s are used', media_seconds: '{s} s', media_wire: 'Wire its Color into Output to see it', media_one: 'One file at a time: took {name}',
    control_none: 'No control', control_missing: 'Missing: {id}', control_missing_tip: 'Missing: {id} (not in this project)', control_missing_named: 'Not on the lights: {name}', control_id_ph: 'Control id (empty = none)',
    // phase 11: the Hand node's gesture
    gesture_none: 'No gesture', gesture_missing: 'Missing: {id}', gesture_trained: 'Trained in this project',
    gesture_open_palm: 'Open palm', gesture_closed_fist: 'Closed fist', gesture_pointing_up: 'Pointing up', gesture_thumb_up: 'Thumb up',
    gesture_thumb_down: 'Thumb down', gesture_victory: 'Victory', gesture_iloveyou: 'I love you',
  };

  // Category colours for title bars (the schema has none). Unknown categories get a stable hue. They are data (what a
  // node does), not chrome: graph.css mixes them with --text (--ge-hue) so they read in both modes. Output is the accent.
  const CAT_COLORS = {
    'Input': '#ff9e3d', 'Coordinates': '#38c5b5', 'Math': '#7d93ff', 'Trig & Waves': '#b28cff',   // colour-ok: category hues
    'Noise': '#d19a5c', 'Colour': '#ff6fae', 'Color': '#ff6fae', 'Vector': '#e3b341', 'Utility': '#9aa0a6',   // colour-ok: category hues
    'Output': 'var(--accent)',
  };

  const ICONS = {
    plus: '<path d="M12 4v16M4 12h16"/>',
    frame: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13"/>',
    copy: '<rect x="8" y="8" width="12" height="12"/><path d="M16 8V4H4v12h4"/>',
    panel: '<rect x="3" y="4" width="18" height="16"/><path d="M15 4v16"/>',
    chevron: '<path d="m6 9 6 6 6-6"/>',
    loop: '<path d="M4 12a8 8 0 0 1 13.7-5.6M20 12a8 8 0 0 1-13.7 5.6"/><path d="M18 3v4h-4M6 21v-4h4"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    swap: '<path d="M4 8h14l-4-4M20 16H6l4 4"/>',
    unlink: '<path d="M9 7H6a5 5 0 0 0 0 10h3M15 7h3a5 5 0 0 1 0 10h-3"/>',
    comment: '<path d="M4 4h16v12H9l-5 4z"/>',
    pin: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
  };
  // fallback pin colours when the schema has none (round 2 palette)
  const TYPE_COLORS = { float: '#7ec850', int: '#7ec850', vec2: '#3fb8a9', vec3: '#e8c43a', color: '#ff7ab8' };   // colour-ok: data-type hues
  // muted comment colours (Unreal-like, but quiet on black)
  const COMMENT_COLORS = ['#8b9097', '#7c9a6e', '#a8925a', '#a26f5f', '#6f87a6', '#9273a0'];   // colour-ok: stored in the graph (a comment's colour)
  const RECENT_KEY = 'roomlights.geRecent', PALCOLL_KEY = 'roomlights.gePalCollapsed';
  const GROUP_ID = /^(?!\.+$)[A-Za-z0-9_.:-]{1,60}$/;     // the server's group param type (empty = all LEDs; never dots only)
  const MAX_COMMENTS = 64;

  let sharedClip = null;   // copy/paste between editors on the same page

  // ================================================================ small helpers
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else if (v === true) e.setAttribute(k, '');
      else e.setAttribute(k, v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) e.append(c instanceof Node ? c : String(c));
    return e;
  }
  function svg(tag, attrs) {
    const e = document.createElementNS(SVGNS, tag);
    if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }
  function icon(name, cls) {
    const s = svg('svg', { viewBox: '0 0 24 24', class: 'ge-ic' + (cls ? ' ' + cls : ''), 'aria-hidden': 'true', focusable: 'false' });
    s.innerHTML = ICONS[name] || '';
    return s;
  }
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
  const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
  const snap = (v) => Math.round(v / GRID) * GRID;
  function pretty(name) {
    const s = String(name == null ? '' : name).replace(/[_-]+/g, ' ').trim();
    return s ? s[0].toUpperCase() + s.slice(1) : '';
  }
  // the project's groups as the editor shows them: [{id, name, color, label}] (label tells same names apart),
  // or null when the list is unknown (no endpoint): group params are then a text field
  function normGroups(list) {
    if (!Array.isArray(list)) return null;
    const out = [], seen = new Set();
    for (const g of list) {
      if (!g || typeof g.id !== 'string' || !GROUP_ID.test(g.id) || seen.has(g.id)) continue;
      seen.add(g.id);
      const name = typeof g.name === 'string' && g.name.trim() ? g.name.trim().slice(0, 60) : g.id;
      const color = typeof g.color === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(g.color) ? g.color : null;
      out.push({ id: g.id, name, color, label: name });
      if (out.length >= 500) break;
    }
    const count = new Map();
    for (const g of out) count.set(g.name, (count.get(g.name) || 0) + 1);
    for (const g of out) if (count.get(g.name) > 1) g.label = `${g.name} (${g.id})`;
    return out;
  }
  function normControls(list) {                     // [{id, name, kind}] -> [{id, name, kind, label}] (or null = unknown)
    if (!Array.isArray(list)) return null;
    const out = [], seen = new Set();
    for (const c of list) {
      if (!c || typeof c.id !== 'string' || !GROUP_ID.test(c.id) || seen.has(c.id)) continue;
      seen.add(c.id);
      const name = typeof c.name === 'string' && c.name.trim() ? c.name.trim().slice(0, 60) : c.id;
      out.push({ id: c.id, name, kind: c.kind === 'button' ? 'button' : 'fader', label: name });
      if (out.length >= 500) break;
    }
    return out;
  }
  function decimalsFor(step) {
    if (!step) return 3;
    const s = String(step), i = s.indexOf('.');
    return i < 0 ? 0 : Math.min(4, s.length - i - 1);
  }
  function fmtNum(v, dec = 3) {
    if (typeof v !== 'number' || !isFinite(v)) return '0';
    return String(parseFloat(v.toFixed(dec)));
  }
  function parseExpr(s) {
    s = String(s).trim().replace(',', '.');
    if (!s) return NaN;
    if (/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return parseFloat(s);
    if (!/^[\d\s.+\-*/()e]+$/i.test(s)) return NaN;       // tiny calculator, like Unreal's fields
    try { const v = Function('"use strict";return (' + s + ')')(); return typeof v === 'number' ? v : NaN; } catch { return NaN; }
  }
  // a colour of tokens.css for the canvases (theme.js when it is loaded; graph-dev.html reads tokens.css directly)
  function tok(name) {
    if (window.theme && window.theme.color) return window.theme.color(name);
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }
  function hashHue(s) { let x = 0; for (const c of String(s)) x = (x * 31 + c.charCodeAt(0)) >>> 0; return x % 360; }
  function normHex(c) {
    if (typeof c !== 'string') return '#000000';                       // colour-ok: a colour value (LED colour)
    let s = c.trim().replace(/^#/, '');
    if (/^[0-9a-f]{3}$/i.test(s)) s = s.split('').map((x) => x + x).join('');
    return /^[0-9a-f]{6}$/i.test(s) ? '#' + s.toLowerCase() : '#000000';   // colour-ok: a colour value (LED colour)
  }
  function sizeOf(tp) {
    if (tp === 'float' || tp === 'int') return 1;
    if (tp === 'vec2') return 2;
    if (tp === 'vec3' || tp === 'color') return 3;
    return 0;
  }
  function defaultType(d) {
    if (d === 'coords') return 'vec3';
    if (Array.isArray(d)) return d.length === 2 ? 'vec2' : d.length >= 3 ? 'vec3' : 'float';
    return 'float';
  }
  // can a value of type src go into an input of type dst? (float splats; vec2 and vec3 don't mix)
  function compat(src, dst) {
    if (dst === 'any' || dst === 'same' || src === 'any') return true;   // "any" outputs (Append, Mask) fit everything
    if (src === dst) return true;
    const s = sizeOf(src), d = sizeOf(dst);
    if (!s || !d) return false;
    return s === 1 || s === d;
  }
  // search: how well does token q match text? word-start / substring matches only; with allowAcronym the
  // letters may also hit successive word starts ("bc" -> Brightness Contrast). 0 = no match.
  const WORD_SEP = /[\s_\-&()\/·]/;
  function match(q, text, allowAcronym) {
    if (!text) return 0;
    text = String(text).toLowerCase();
    if (text === q) return 4;
    if (text.startsWith(q)) return 3;
    let i = text.indexOf(q);
    while (i > 0 && !WORD_SEP.test(text[i - 1])) i = text.indexOf(q, i + 1);
    if (i > 0) return 2;                                       // starts a later word
    if (text.includes(q)) return 1;                            // inside a word
    if (allowAcronym && q.length >= 2) {                         // successive word starts / runs
      let ti = 0, prev = -2;
      for (const ch of q) {
        let j = -1;
        if (prev >= 0 && text[prev + 1] === ch) j = prev + 1;
        else for (let k = ti; k < text.length; k++) if (text[k] === ch && (k === 0 || WORD_SEP.test(text[k - 1]))) { j = k; break; }
        if (j < 0) return 0;
        prev = j; ti = j + 1;
      }
      return 0.5;
    }
    return 0;
  }

  // ================================================================ mount
  function mount(container, opts = {}) {
    if (!container) throw new Error('GraphEditor.mount: no container element');
    const str = Object.assign({}, STRINGS, opts.strings || {});
    const has = (k) => Object.prototype.hasOwnProperty.call(str, k);
    const t = (k, vars) => String(has(k) ? str[k] : k).replace(/\{(\w+)\}/g, (_, v) => (vars && vars[v] != null ? vars[v] : ''));
    const onChange = typeof opts.onChange === 'function' ? opts.onChange : null;
    const requestPreviews = typeof opts.requestPreviews === 'function' ? opts.requestPreviews : null;
    let groups = normGroups(opts.groups);
    let groupsHint = typeof opts.groupsHint === 'string' ? opts.groupsHint : '';
    // a ref the project doesn't have. An import keeps one that means something else here as "missing:<id>".
    // opts.refName(kind, id) = the name the effect itself carries for it (an imported effect: the name in the
    // .ledshader file) -> "Ring (not in this project)"; else a name seen in this project before -> "(not on the
    // lights)"; else the bare id
    const refName = (kind, id) => {
      if (typeof opts.refName !== 'function') return null;
      try { const v = opts.refName(kind, id); return typeof v === 'string' && v.trim() ? v.trim().slice(0, 60) : null; } catch (e) { return null; }
    };
    // the marker comes first ("Missing: …"), so a narrow select or node can't cut it off; tip = the full sentence
    const missingText = (id, tip) => {
      const bare = String(id).replace(/^missing:/, ''), k = tip ? 'group_missing_tip' : 'group_missing';
      const imp = refName('groups', String(id)) || refName('groups', bare) || refName('groups', 'missing:' + bare);
      if (imp) return t(k, { id: imp });
      const nm = typeof opts.groupName === 'function' ? opts.groupName(bare) : null;
      return nm ? t('group_missing_named', { name: nm }) : t(k, { id: bare });
    };
    const emptyHint = () => (groups && !groups.length && groupsHint ? groupsHint : '');
    // phase 4: params of type "control" (the Control node) pick one of the project's controls, like groups
    let controls = normControls(opts.controls);
    let controlsHint = typeof opts.controlsHint === 'string' ? opts.controlsHint : '';
    const ctlMissingText = (id, tip) => {
      const bare = String(id).replace(/^missing:/, ''), k = tip ? 'control_missing_tip' : 'control_missing';
      const imp = refName('controls', String(id)) || refName('controls', bare) || refName('controls', 'missing:' + bare);
      if (imp) return t(k, { id: imp });
      const nm = typeof opts.controlName === 'function' ? opts.controlName(bare) : null;
      return nm ? t('control_missing_named', { name: nm }) : t(k, { id: bare });
    };
    const ctlEmptyHint = () => (controls && !controls.length && controlsHint ? controlsHint : '');
    // phase 11: params of type "gesture" (the Hand node): the built-in gestures, then the project's trained ones
    const BUILTIN_GESTURES = ['closed_fist', 'open_palm', 'pointing_up', 'thumb_up', 'thumb_down', 'victory', 'iloveyou'];
    const normGestures = (list) => (Array.isArray(list) ? list.filter((g) => g && typeof g.id === 'string' && /^g:[A-Za-z0-9_-]{1,24}$/.test(g.id))
      .slice(0, 12).map((g) => ({ id: g.id, name: typeof g.name === 'string' && g.name.trim() ? g.name.trim().slice(0, 40) : g.id.slice(2) })) : null);
    let gestures = normGestures(opts.gestures);

    // params of type "media" (the Video / Image node): the server's library
    let mediaList = Array.isArray(opts.media) ? opts.media : null, mediaNote = '';
    const canUpload = typeof opts.uploadMedia === 'function';
    const sending = new Map();                              // node id -> 0..1 while its file is on its way
    const mediaText = (m) => (typeof opts.mediaText === 'function' && m.state === 'ready' && opts.mediaText(m)) || (m.state === 'working' ? t('media_working', { name: m.name, p: Math.round((m.progress || 0) * 100) })
      : m.state === 'failed' ? t('media_failed', { name: m.name, message: m.message || '' })
        : m.kind === 'video' ? m.name + ' · ' + t('media_seconds', { s: Math.round(m.seconds) }) : m.name);
    // params of type "ndi" (the NDI node): the sources on the network now
    let ndiInfo = null, ndiBusy = false;
    async function pollNdi() {
      if (ndiBusy || destroyed || typeof opts.listNdi !== 'function' || document.hidden || !root.offsetParent || !root.querySelector('[data-ndi]')) return;
      ndiBusy = true;
      try {
        const r = await opts.listNdi();
        if (r && !destroyed && JSON.stringify(r) !== JSON.stringify(ndiInfo)) {
          ndiInfo = r;
          for (const e of root.querySelectorAll('[data-ndi]')) if (e._geSync) e._geSync();
        }
      } catch (e) { /* asked again soon */ } finally { ndiBusy = false; }
    }
    const ndiTimer = setInterval(pollNdi, 4000);
    const refillMedia = () => { for (const e of [...root.querySelectorAll('[data-mparam]')]) if (e._geRefill) e._geRefill(); };
    const refused = (file) => (typeof opts.checkMedia === 'function' ? opts.checkMedia(file) : null);   // e.g. too big
    async function sendMedia(id, name, file) {
      const to = byId.get(id), no = file && refused(file);
      if (no) { toast(no, 6000); return; }
      if (!file || !to || sending.has(id)) return;
      const was = to.params[name] || '';
      sending.set(id, 0);
      refillMedia();
      try {
        const m = await opts.uploadMedia(file, (p) => {
          sending.set(id, p);
          for (const e of root.querySelectorAll('[data-msend]')) if (e.dataset.msend === id) e.textContent = t('media_sending', { p: Math.round(p * 100) });
        });
        if (destroyed) return;
        if (mediaList && !mediaList.some((x) => x.id === m.id)) mediaList = [m, ...mediaList];
        const n = byId.get(id);                             // (an id can be reused after undo or a new graph)
        if (n && n.type === to.type && (n.params[name] || '') === was) setParam(id, name, m.id, true);
      } catch (e) {
        if (!destroyed) toast(String((e && e.message) || e), 6000);
      } finally {
        sending.delete(id);
        if (!destroyed) refillMedia();
      }
    }

    // ---------------------------------------------------------- schema
    const schema = opts.schema && typeof opts.schema === 'object' ? opts.schema : {};
    const defs = new Map();
    function normDef(d) {
      const arr = (a) => (Array.isArray(a) ? a.filter((p) => p && p.name != null).map((p) => Object.assign({}, p, { name: String(p.name) })) : []);
      return Object.assign({}, d, {
        type: String(d.type), title: d.title || pretty(d.type), category: d.category || 'Utility',
        description: d.description || '', keywords: Array.isArray(d.keywords) ? d.keywords.map(String) : [],
        inputs: arr(d.inputs), outputs: arr(d.outputs), params: arr(d.params), stateful: !!d.stateful,
        variadic: normVariadic(d), compact: !!d.compact,
        hotkey: typeof d.hotkey === 'string' && d.hotkey.length === 1 ? d.hotkey.toLowerCase() : null,
      });
    }
    function normVariadic(d) {
      const v = d.variadic;
      if (!v || typeof v !== 'object' || v.param == null || !Array.isArray(d.inputs)) return null;
      const n = d.inputs.length;
      const min = clamp(Math.round(num(+v.min, 2)), 1, n), max = clamp(Math.round(num(+v.max, n)), min, n);
      return { param: String(v.param), min, max };
    }
    for (const d of Array.isArray(schema.nodes) ? schema.nodes : []) if (d && d.type) defs.set(String(d.type), normDef(d));
    if (!defs.has('output')) {
      defs.set('output', normDef({ type: 'output', title: 'Output', category: 'Output',
        inputs: [{ name: 'color', type: 'color', default: [0, 0, 0] }, { name: 'brightness', type: 'float', default: 1 }] }));
    }
    const categories = (Array.isArray(schema.categories) ? schema.categories.map(String) : []);
    for (const d of defs.values()) if (!categories.includes(d.category)) categories.push(d.category);
    const typeColors = schema.types && typeof schema.types === 'object' ? schema.types : {};
    function typeColor(tp) {
      const c = typeColors[tp] && typeColors[tp].color;
      if (c) return c;
      if (tp === 'color' && typeColors.vec3) return typeColors.vec3.color;
      if (tp === 'int' && typeColors.float) return typeColors.float.color;
      if (TYPE_COLORS[tp]) return TYPE_COLORS[tp];
      return tp === 'any' || tp === 'same' ? 'var(--text)' : 'var(--dim)';
    }
    const hotkeys = new Map();      // key -> def (first one wins)
    for (const d of defs.values()) if (d.hotkey && d.type !== 'output' && !hotkeys.has(d.hotkey)) hotkeys.set(d.hotkey, d);
    const rerouteDef = [...defs.values()].find((d) => d.compact && d.inputs.length === 1 && d.outputs.length === 1) || defs.get('reroute') || null;
    const catColor = (c) => CAT_COLORS[c] || `hsl(${hashHue(c)} 55% 62%)`;   // colour-ok: a category's own hue
    const catName = (c) => (has('cat_' + c) ? t('cat_' + c) : c);
    const label = (p) => p.title || p.label || pretty(p.name);
    const paramOf = (d, name) => d.params.find((p) => p.name === name);
    function optionList(p) {
      const o = Array.isArray(p.options) ? p.options : [];
      return o.map((x) => (x && typeof x === 'object' ? { value: String(x.value), label: x.label || null } : { value: String(x), label: null }));
    }
    function optionLabel(p, o) {
      if (o.label) return o.label;
      const k = p.name + '_' + o.value;
      return has(k) ? t(k) : pretty(o.value);
    }

    // ---------------------------------------------------------- model
    let nodes = [], links = [], extra = {}, comments = [];
    const byId = new Map();
    const views = new Map();        // id -> {el, pins: Map, rows: Map, pos: Map, w, h, strip, note, err}
    const wires = new Map();        // linkKey -> {g, vis, hit, link}
    const collapsed = new Set();    // nodes whose preview strip is folded (editor-only state)
    let sel = new Set(), selLink = null, selC = new Set();   // nodes, one wire, comments
    let graphErrors = [];
    let view = { x: 0, y: 0, z: 1 };
    let previews = {}, errors = new Map(), errorLines = new Map();      // errorLines: the line in a Code node's text
    let seq = 1, destroyed = false;
    const linkKey = (l) => `${l.from[0]}\u0001${l.from[1]}\u0002${l.to[0]}\u0001${l.to[1]}`;
    const pk = (dir, pin) => dir + '\u0001' + pin;

    // how many inputs a variadic node shows (params[variadic.param], clamped)
    function pinCount(n, d) {
      const v = d.variadic;
      if (!v) return d.inputs.length;
      const pd = paramOf(d, v.param);
      return clamp(Math.round(num(+n.params[v.param], pd ? num(+pd.default, v.min) : v.min)), v.min, v.max);
    }
    // ---- the Code node: its pins come from its text
    let codeSigs = new Map();                              // node id -> {src, d}: the last signature that could be read
    let codeTyping = null, codeTimer = 0;                  // the node whose new text hasn't reached its pins yet
    const codeLost = new Map();                            // node id -> Map("dir pin" -> {links, value}) of pins that went away
    const isCode = (n) => !!n && n.type === 'code' && !!window.Hlsl && !!defs.get('code');
    const codeSource = (n) => {
      if (typeof n.params.source === 'string') return n.params.source;
      const p = paramOf(defs.get('code'), 'source');
      return p ? String(p.default) : '';
    };
    function codePins(n) {
      const src = codeSource(n), had = codeSigs.get(n.id);
      if (had && (had.src === src || codeTyping === n.id)) return had.d;
      const base = defs.get('code'), sig = window.Hlsl.signature(src);
      let d = had && had.d;
      if (sig) {
        const pin = (p) => Object.assign({}, p, { label: p.name, auto: p.auto ? p.name : undefined, autoName: p.auto });
        d = Object.assign({}, base, {
          inputs: sig.inputs.map(pin), outputs: sig.outputs.map(pin),
          params: [...base.params.filter((p) => p.name === 'source'),
            ...sig.inputs.filter((p) => !p.auto && p.type !== 'vec2').map((p) => ({ name: p.name, label: p.name, type: p.type, default: p.default }))],
        });
      } else if (!d) {                                     // never readable: the pins its wires need
        const uniq = (a) => [...new Set(a)].map((name) => ({ name, label: name, type: 'any' }));
        d = Object.assign({}, base, { guess: true, params: base.params.filter((p) => p.name === 'source'),
          inputs: uniq(links.filter((l) => l.to[0] === n.id).map((l) => l.to[1])),
          outputs: uniq(links.filter((l) => l.from[0] === n.id).map((l) => l.from[1])) });
      }
      codeSigs.set(n.id, { src, d });
      return d;
    }
    // New text for a Code node. Its pins follow when the typing rests a moment, not on every letter: half a name is no name.
    function setCode(id, src) {
      const n = byId.get(id);
      if (!isCode(n) || codeSource(n) === src) return;
      if (codeTyping !== id) { syncCode(); codePins(n); codeTyping = id; }
      n.params.source = src;
      const V = views.get(id), peek = V && V.el.querySelector('.ge-code-peek');
      if (peek) paintPeek(peek, src);
      clearTimeout(codeTimer);
      codeTimer = setTimeout(() => { if (!destroyed) syncCode(); }, 250);      // (before the studio asks the server, at 300)
      emitChange();
    }
    // the pins of the text as it is now: wires and values follow a renamed pin, wait for one that went away, and come
    // back with it
    function syncCode() {
      const id = codeTyping, n = byId.get(id);
      clearTimeout(codeTimer);
      codeTyping = null;
      if (!isCode(n)) return;
      const old = codeSigs.has(id) ? codeSigs.get(id).d : codePins(n), d = codePins(n);
      if (d === old) return;                               // the same, or main's first line can't be read right now
      const lost = codeLost.get(id) || codeLost.set(id, new Map()).get(id);
      for (const dir of ['in', 'out']) {
        const a = dir === 'in' ? old.inputs : old.outputs, b = dir === 'in' ? d.inputs : d.outputs;
        const end = dir === 'in' ? 'to' : 'from';
        const mine = (pin) => links.filter((l) => l[end][0] === id && l[end][1] === pin);
        const valueOf = (pin) => (dir === 'in' ? n.params[pin] : undefined);
        const back = (pin) => {
          const was = lost.get(dir + ' ' + pin);
          if (!was) return;
          lost.delete(dir + ' ' + pin);
          for (const l of was.links) if (byId.has(l.from[0]) && byId.has(l.to[0]) && !linkInto(l.to[0], l.to[1])) connect(l.from, l.to);
          if (was.value !== undefined && valueOf(pin) === undefined) n.params[pin] = was.value;
        };
        const diff = !old.guess && a.length === b.length ? a.map((p, i) => i).filter((i) => a[i].name !== b[i].name) : [];
        if (diff.length === 1) {                           // one name changed in place: a rename
          const from = a[diff[0]].name, to = b[diff[0]].name;
          if (mine(from).length || valueOf(from) !== undefined) {
            for (const l of mine(from)) l[end][1] = to;
            if (valueOf(from) !== undefined) { n.params[to] = n.params[from]; delete n.params[from]; }
          } else back(to);
        } else {
          for (const p of a) {
            if (b.some((q) => q.name === p.name)) continue;
            const gone = mine(p.name), value = valueOf(p.name);
            if (gone.length || value !== undefined) lost.set(dir + ' ' + p.name, { links: gone, value });
            if (dir === 'in') delete n.params[p.name];
          }
          links = links.filter((l) => l[end][0] !== id || b.some((q) => q.name === l[end][1]));      // no wire without a pin
          for (const p of b) if (!a.some((q) => q.name === p.name)) back(p.name);
        }
      }
      for (const p of d.inputs) {                          // a value of the wrong kind (the type changed): the code's default
        const v = n.params[p.name];
        if (v !== undefined && (!paramOf(d, p.name) || Array.isArray(v) !== (p.type === 'vec3'))) delete n.params[p.name];
      }
      if (JSON.stringify([d.inputs, d.outputs]) === JSON.stringify([old.inputs, old.outputs])) return;
      rebuildNode(id);
      refresh();
      if (sel.size === 1 && sel.has(id)) renderPanel();
      emitChange();
    }
    function paintPeek(el, src) { window.Hlsl.paint(el, String(src).split(/\r?\n/).slice(0, 4).map((l) => l.replace(/\t/g, '    ').slice(0, 60)).join('\n')); }

    function pinsOf(n) {
      if (isCode(n)) return codePins(n);
      const d = defs.get(n.type);
      if (d && d.variadic) {
        const k = pinCount(n, d);
        return k === d.inputs.length ? d : Object.assign({}, d, { inputs: d.inputs.slice(0, k) });
      }
      if (d) return d;
      const uniq = (a) => [...new Set(a)].map((name) => ({ name, type: 'any' }));
      return {
        type: n.type, title: t('unknown_node', { type: n.type }), category: '?', description: t('unknown_help'),
        keywords: [], unknown: true, params: [], stateful: false,
        inputs: uniq(links.filter((l) => l.to[0] === n.id).map((l) => l.to[1])),
        outputs: uniq(links.filter((l) => l.from[0] === n.id).map((l) => l.from[1])),
      };
    }
    function freeId() { let id; do { id = 'n' + seq++; } while (byId.has(id)); return id; }
    function outputNode() { return nodes.find((n) => n.type === 'output'); }

    function graphJSON() {
      const g = Object.assign({}, extra, {
        version: 1,
        nodes: nodes.map((n) => ({ id: n.id, type: n.type, x: Math.round(n.x), y: Math.round(n.y), params: clone(n.params) })),
        links: links.map((l) => ({ from: [l.from[0], l.from[1]], to: [l.to[0], l.to[1]] })),
      });
      if (comments.length) g.comments = comments.map((c) => ({ id: c.id, x: Math.round(c.x), y: Math.round(c.y), w: Math.round(c.w), h: Math.round(c.h), text: c.text, color: c.color }));
      return g;
    }
    function readComments(list) {
      const out = [], ids = new Set();
      for (const c of Array.isArray(list) ? list : []) {
        if (!c || typeof c !== 'object' || out.length >= MAX_COMMENTS) continue;
        let id = c.id != null ? String(c.id) : '';
        if (!id || ids.has(id)) { let k = out.length + 1; do { id = 'c' + k++; } while (ids.has(id)); }
        ids.add(id);
        out.push({ id, x: num(c.x, 0), y: num(c.y, 0), w: Math.max(120, num(c.w, 320)), h: Math.max(64, num(c.h, 200)),
          text: String(c.text == null ? '' : c.text).slice(0, 80), color: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color.toLowerCase() : COMMENT_COLORS[0] });
      }
      return out;
    }

    function readGraph(g) {
      g = g && typeof g === 'object' ? g : {};
      const ns = [], ids = new Set();
      let hasOut = false;
      for (const raw of Array.isArray(g.nodes) ? g.nodes : []) {
        if (!raw || raw.id == null || !raw.type) continue;
        const id = String(raw.id);
        if (ids.has(id)) continue;
        if (raw.type === 'output') { if (hasOut) continue; hasOut = true; }
        ids.add(id);
        ns.push({ id, type: String(raw.type), x: num(raw.x, 0), y: num(raw.y, 0),
          params: raw.params && typeof raw.params === 'object' && !Array.isArray(raw.params) ? clone(raw.params) : {} });
      }
      if (!hasOut) {
        let id = 'out'; let k = 2; while (ids.has(id)) id = 'out' + k++;
        const maxX = ns.reduce((m, n) => Math.max(m, n.x), 0);
        ns.push({ id, type: 'output', x: ns.length ? maxX + 280 : 480, y: 96, params: {} });
        ids.add(id);
      }
      const ls = [], into = new Set();
      for (const l of Array.isArray(g.links) ? g.links : []) {
        if (!l || !Array.isArray(l.from) || !Array.isArray(l.to)) continue;
        const from = [String(l.from[0]), String(l.from[1])], to = [String(l.to[0]), String(l.to[1])];
        if (!ids.has(from[0]) || !ids.has(to[0])) continue;
        const k = to[0] + '\u0001' + to[1];
        if (into.has(k)) continue;
        into.add(k); ls.push({ from, to });
      }
      const ex = {};
      for (const k in g) if (!['version', 'nodes', 'links', 'comments'].includes(k)) ex[k] = clone(g[k]);
      // a variadic node always shows every pin that has a link
      for (const n of ns) {
        const d = defs.get(n.type);
        if (!d || !d.variadic) continue;
        let hi = -1;
        for (const l of ls) if (l.to[0] === n.id) hi = Math.max(hi, d.inputs.findIndex((p) => p.name === l.to[1]));
        if (hi + 1 > pinCount(n, d)) n.params[d.variadic.param] = Math.min(d.variadic.max, hi + 1);
      }
      return { nodes: ns, links: ls, extra: ex, comments: readComments(g.comments) };
    }

    function load(g) {
      const r = readGraph(g);
      nodes = r.nodes; links = r.links; extra = r.extra; comments = r.comments;
      selC = new Set([...selC].filter((id) => comments.some((c) => c.id === id)));
      byId.clear();
      for (const n of nodes) byId.set(n.id, n);
      seq = 1;
      for (const n of nodes) { const m = /^n(\d+)$/.exec(n.id); if (m) seq = Math.max(seq, +m[1] + 1); }
      sel = new Set([...sel].filter((id) => byId.has(id)));
      if (selLink && !links.some((l) => linkKey(l) === selLink)) selLink = null;
      for (const id of [...errors.keys()]) if (!byId.has(id)) errors.delete(id);
      rebuildAll();
    }

    // ---------------------------------------------------------- type resolution
    function resolver(skip) {
      const res = new Map(), visiting = new Set(), inLink = new Map();
      for (const l of links) if (l !== skip) inLink.set(l.to[0] + '\u0001' + l.to[1], l);
      function outType(id, pin) {
        const key = id + '\u0001' + pin;
        if (res.has(key)) return res.get(key);
        const n = byId.get(id);
        if (!n) return null;
        const d = pinsOf(n);
        const o = d.outputs.find((p) => p.name === pin);
        if (!o) return null;
        let tp = o.type;
        if (tp === 'same' || !tp) {
          if (visiting.has(id)) return 'float';
          visiting.add(id);
          let best = null;
          for (const i of d.inputs) if (i.type === 'any') {
            const it = inType(n, d, i);
            if (it && (!best || sizeOf(it) > sizeOf(best))) best = it;
          }
          visiting.delete(id);
          tp = best || 'float';
        }
        res.set(key, tp);
        return tp;
      }
      function inType(n, d, i) {
        const l = inLink.get(n.id + '\u0001' + i.name);
        if (l) return outType(l.from[0], l.from[1]);
        if (i.auto) return 'float';          // auto = time / distance: a float per LED
        const pm = paramOf(d, i.name);
        if (pm && (pm.type === 'vec3' || pm.type === 'color')) return pm.type;
        return defaultType(i.default);
      }
      return { outType, inLink, inType };
    }
    function linkInto(id, pin) { return links.find((l) => l.to[0] === id && l.to[1] === pin) || null; }
    function reaches(from, target) {
      const seen = new Set([from]), stack = [from];
      while (stack.length) {
        const cur = stack.pop();
        if (cur === target) return true;
        for (const l of links) if (l.from[0] === cur && !seen.has(l.to[0])) { seen.add(l.to[0]); stack.push(l.to[0]); }
      }
      return false;
    }
    // may output src [id, pin] feed input dst [id, pin]? (replacing dst's current link)
    function canConnect(src, dst) {
      if (src[0] === dst[0]) return { ok: false, reason: t('same_node') };
      const sn = byId.get(src[0]), dn = byId.get(dst[0]);
      if (!sn || !dn) return { ok: false, reason: '' };
      const dd = pinsOf(dn), full = defs.get(dn.type);
      const ip = (full && full.variadic ? full : dd).inputs.find((p) => p.name === dst[1]);
      if (!ip || !pinsOf(sn).outputs.some((p) => p.name === src[1])) return { ok: false, reason: '' };
      const existing = linkInto(dst[0], dst[1]);
      const R = resolver(existing);
      const st = R.outType(src[0], src[1]);
      if (!compat(st, ip.type)) return { ok: false, reason: t('bad_type', { a: st, b: ip.type }) };
      if (ip.type === 'any' && sizeOf(st) > 1 && dd.outputs.some((o) => o.type === 'same' || o.type === 'any')) {
        for (const other of dd.inputs) {
          if (other.type !== 'any' || other.name === dst[1]) continue;
          const l = R.inLink.get(dn.id + '\u0001' + other.name);
          if (!l) continue;
          const ot = R.outType(l.from[0], l.from[1]);
          if (sizeOf(ot) > 1 && sizeOf(ot) !== sizeOf(st)) return { ok: false, reason: t('bad_mix', { a: ot, b: st }) };
        }
      }
      if (reaches(dst[0], src[0])) return { ok: false, reason: t('loop') };
      if (!existing && links.length >= MAX_LINKS) return { ok: false, reason: t('too_many_links', { n: MAX_LINKS }) };
      return { ok: true, replaces: existing };
    }
    function connect(src, dst) {
      const r = canConnect(src, dst);
      if (!r.ok) return r;
      if (r.replaces) links = links.filter((l) => l !== r.replaces);
      links.push({ from: [src[0], src[1]], to: [dst[0], dst[1]] });
      return r;
    }

    // ---------------------------------------------------------- DOM skeleton
    const root = h('div', { class: 'ge', tabindex: '0', role: 'application', 'aria-label': t('editor_label') });
    const canvas = h('div', { class: 'ge-canvas' });
    const world = h('div', { class: 'ge-world' });
    const wireSvg = svg('svg', { class: 'ge-wires' });
    const wireLayer = svg('g'), tempLayer = svg('g', { class: 'ge-temp' });
    wireSvg.append(wireLayer);
    const topSvg = svg('svg', { class: 'ge-wires ge-wires-top' });   // the wire being dragged rides above the nodes
    topSvg.append(tempLayer);
    const nodeLayer = h('div', { class: 'ge-nodes' });
    const commentLayer = h('div', { class: 'ge-comments' });          // under the wires and nodes
    world.append(commentLayer, wireSvg, nodeLayer, topSvg);
    const box = h('div', { class: 'ge-box', hidden: true });
    const tip = h('div', { class: 'ge-tip', hidden: true });
    const toastEl = h('div', { class: 'ge-toast', role: 'status', 'aria-live': 'polite' });
    const emptyEl = h('div', { class: 'ge-empty', hidden: true },
      h('p', { class: 'ge-empty-title', text: t('empty_title') }), h('p', { class: 'ge-empty-body', text: t('empty_body') }));
    const zoomBtn = h('button', { type: 'button', class: 'ge-zoom' });
    const hintEl = h('p', { class: 'ge-hint', text: t('hint') });

    const tbBtn = (ic, title, fn, cls, text) => {
      const b = h('button', { type: 'button', class: (text ? 'btn ' : 'icon-only ') + 'ge-tb' + (cls ? ' ' + cls : ''), title, 'aria-label': title, onclick: fn }, icon(ic));
      if (text) b.append(h('span', { text }));
      return b;
    };
    const addBtn = tbBtn('plus', t('add_node'), () => {
      const r = addBtn.getBoundingClientRect();
      openPalette(r.left, r.bottom + 6, null, true);
    }, 'ge-tb-add', t('add_node'));
    const undoBtn = tbBtn('undo', t('undo'), () => undo());
    const redoBtn = tbBtn('redo', t('redo'), () => redo());
    const delBtn = tbBtn('trash', t('delete_sel'), () => deleteSelection());
    const frameBtn = tbBtn('frame', t('frame_all'), () => frame(true));
    const toolbar = h('div', { class: 'ge-toolbar' }, addBtn, h('span', { class: 'ge-tb-gap' }), frameBtn, undoBtn, redoBtn, delBtn);
    const panelBtn = tbBtn('panel', t('toggle_panel'), () => {
      root.classList.toggle('ge-panel-off');
      panelBtn.setAttribute('aria-pressed', String(!root.classList.contains('ge-panel-off')));
    }, 'ge-tb-panel');
    panelBtn.setAttribute('aria-pressed', 'true');

    canvas.append(world, box, emptyEl, toolbar, panelBtn, hintEl, zoomBtn, tip, toastEl);
    const panel = h('aside', { class: 'ge-panel', 'aria-label': t('toggle_panel') });
    const pal = h('div', { class: 'ge-palette', hidden: true, role: 'dialog', 'aria-label': t('add_node') });
    const menu = h('div', { class: 'ge-menu menu', hidden: true, role: 'menu' });
    root.append(canvas, panel, pal, menu);
    if (opts.panel === false) { root.classList.add('ge-panel-off'); panelBtn.setAttribute('aria-pressed', 'false'); }
    container.append(root);

    // ---------------------------------------------------------- view
    function applyView() {
      world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.z})`;
      const minor = GRID * view.z, major = GRID * 8 * view.z;
      canvas.style.setProperty('--ge-gx', view.x + 'px');
      canvas.style.setProperty('--ge-gy', view.y + 'px');
      canvas.style.setProperty('--ge-minor', minor + 'px');
      canvas.style.setProperty('--ge-major', major + 'px');
      canvas.style.setProperty('--ge-minor-a', String(clamp((view.z - 0.35) / 0.5, 0, 1) * 0.045));
      canvas.style.setProperty('--ge-z', String(view.z));
      canvas.classList.toggle('ge-far', view.z < 0.5);          // zoomed out: big titles only
      zoomBtn.textContent = Math.round(view.z * 100) + '%';
      zoomBtn.title = t('zoom_reset', { z: Math.round(view.z * 100) });
      placeEmpty();
    }
    // the "Start from Output" hint sits just above the Output node, wherever framing put it
    function placeEmpty() {
      if (emptyEl.hidden) return;
      const o = outputNode(), V = o && views.get(o.id);
      if (!V) { emptyEl.style.left = emptyEl.style.top = ''; return; }
      emptyEl.style.left = (o.x + V.w / 2) * view.z + view.x + 'px';
      emptyEl.style.top = Math.max(70, o.y * view.z + view.y - 24) + 'px';
    }
    function toWorld(cx, cy) {
      const r = canvas.getBoundingClientRect();
      return { x: (cx - r.left - view.x) / view.z, y: (cy - r.top - view.y) / view.z };
    }
    // until someone pans or zooms, keep the graph framed whenever the canvas changes size
    // (also covers mounting inside a hidden tab, where the canvas starts at 0 x 0)
    let autoFrame = true;
    const canvasRO = new ResizeObserver(() => { if (autoFrame && !destroyed) frame(false, true, true); });
    canvasRO.observe(canvas);
    function zoomAt(cx, cy, z) {
      autoFrame = false;
      const r = canvas.getBoundingClientRect();
      z = clamp(z, ZMIN, ZMAX);
      const wx = (cx - r.left - view.x) / view.z, wy = (cy - r.top - view.y) / view.z;
      tweenId++; cancelAnimationFrame(tween); clearTimeout(tweenTimer);
      view.z = z; view.x = cx - r.left - wx * z; view.y = cy - r.top - wy * z;
      applyView();
    }
    let tween = 0, tweenTimer = 0, tweenId = 0;
    function animateView(to) {
      cancelAnimationFrame(tween); clearTimeout(tweenTimer);
      const id = ++tweenId;
      const from = Object.assign({}, view), t0 = performance.now(), dur = 260;
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) { view = to; applyView(); return; }
      const step = (now) => {
        if (id !== tweenId) return;
        const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
        view = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, z: from.z + (to.z - from.z) * e };
        applyView();
        if (k < 1) tween = requestAnimationFrame(step);
      };
      tween = requestAnimationFrame(step);
      // background tabs pause rAF: land on the target anyway
      tweenTimer = setTimeout(() => { if (id === tweenId) { tweenId++; view = to; applyView(); } }, dur + 80);
    }
    // auto = automatic framing (mount, resize, setGraph, frameAll()): never below minFrameZoom; a graph that
    // doesn't fit is shown around its Output node instead, like Unreal opening at the material's root.
    const MIN_FRAME_Z = clamp(num(opts.minFrameZoom, 0.6), ZMIN, 1);
    function insetsOf() {
      let i = opts.insets;
      try { if (typeof i === 'function') { const r = canvas.getBoundingClientRect(); i = i({ width: r.width, height: r.height }); } } catch (e) { i = null; }
      i = i || {};
      return { top: num(i.top, 0), right: num(i.right, 0), bottom: num(i.bottom, 0), left: num(i.left, 0) };
    }
    // a freshly placed node: slide it off any node it lands on, then pan so all of it is in view
    function settle(n) {
      const V = views.get(n.id);
      if (!V) return;
      const gap = GRID;
      const hits = () => nodes.some((o) => {
        if (o === n) return false;
        const W = views.get(o.id);
        return W && n.x < o.x + W.w + gap && n.x + V.w + gap > o.x && n.y < o.y + W.h + gap && n.y + V.h + gap > o.y;
      });
      const y0 = n.y;
      for (let k = 1; k <= 40 && hits(); k++) n.y = snap(y0 + Math.ceil(k / 2) * GRID * 2 * (k % 2 ? 1 : -1));
      place(n);
      const r = canvas.getBoundingClientRect(), ins = insetsOf(), m = 24, top = Math.max(ins.top, 56);
      const sx0 = n.x * view.z + view.x, sy0 = n.y * view.z + view.y, sx1 = sx0 + V.w * view.z, sy1 = sy0 + V.h * view.z;
      let dx = 0, dy = 0;
      if (sx0 < ins.left + m) dx = ins.left + m - sx0; else if (sx1 > r.width - ins.right - m) dx = r.width - ins.right - m - sx1;
      if (sy0 < top + m) dy = top + m - sy0; else if (sy1 > r.height - ins.bottom - m) dy = r.height - ins.bottom - m - sy1;
      if (dx || dy) { autoFrame = false; animateView({ z: view.z, x: view.x + dx, y: view.y + dy }); }
    }
    function frame(selectionFirst, instant, auto) {
      const useSel = selectionFirst && (sel.size || selC.size);
      const list = useSel ? nodes.filter((n) => sel.has(n.id)) : nodes;
      const cs = useSel ? comments.filter((c) => selC.has(c.id)) : comments;
      const r = canvas.getBoundingClientRect();
      if ((!list.length && !cs.length) || r.width < 10 || r.height < 10) return;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const n of list) {
        const v = views.get(n.id);
        x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y);
        x1 = Math.max(x1, n.x + (v ? v.w : 180)); y1 = Math.max(y1, n.y + (v ? v.h : 80));
      }
      for (const c of cs) { x0 = Math.min(x0, c.x); y0 = Math.min(y0, c.y); x1 = Math.max(x1, c.x + c.w); y1 = Math.max(y1, c.y + c.h); }
      const pad = 70, bw = Math.max(1, x1 - x0), bh = Math.max(1, y1 - y0);
      // the usable area: the canvas minus whatever the host lays over it (insets option, e.g. a 3D viewport)
      const ins = insetsOf(), L = ins.left, T = ins.top, W = Math.max(120, r.width - ins.left - ins.right), H = Math.max(120, r.height - ins.top - ins.bottom);
      let z = clamp(Math.min((W - pad * 2) / bw, (H - pad * 2 - 30) / bh), ZMIN, 1.15);
      let to = { z, x: L + W / 2 - (x0 + bw / 2) * z, y: T + H / 2 - (y0 + bh / 2) * z + 10 };
      const o = outputNode(), ov = o && views.get(o.id);
      const minZ = r.width < 600 ? Math.min(MIN_FRAME_Z, 0.4) : MIN_FRAME_Z;   // phones: a bit more overview
      if (auto && !useSel && z < minZ && ov) {
        z = minZ;
        const ox = clamp(L + W - pad - ov.w * z, L + W / 2 - ov.w * z / 2, L + W);   // Output near the right edge
        const fitsY = bh * z <= H - pad * 2;             // only the width overflows: keep the graph centred vertically
        to = { z, x: ox - o.x * z, y: fitsY ? T + H / 2 - (y0 + bh / 2) * z + 10 : T + H / 2 - (o.y + ov.h / 2) * z + 10 };
      }
      if (instant) { view = to; applyView(); } else animateView(to);
    }

    // ---------------------------------------------------------- editors (params)
    function scrub(o, onSet) {
      const el = h('span', { class: 'ge-num', tabindex: '0', role: 'spinbutton', 'aria-label': o.label || '' });
      let value = num(+o.value, 0);
      const isInt = !!o.int;
      const dec = isInt ? 0 : decimalsFor(o.step);
      const hasMin = typeof o.min === 'number', hasMax = typeof o.max === 'number';
      const range = hasMin && hasMax ? o.max - o.min : null;
      const perPx = isInt ? Math.max(1, range || 40) / 200 : range ? range / 300 : o.step ? o.step / 2 : 0.01;
      // scrubbing snaps to the step's decimals; a typed value keeps up to 4 (0.125 stays 0.125)
      const fix = (v, typed) => {
        if (hasMin) v = Math.max(o.min, v);
        if (hasMax) v = Math.min(o.max, v);
        return isInt ? Math.round(v) : parseFloat(v.toFixed(typed ? Math.max(dec, 4) : dec));
      };
      const show = () => {
        el.textContent = isInt ? String(Math.round(value)) : fmtNum(value, Math.max(dec, 4));
        el.setAttribute('aria-valuenow', String(value));
      };
      if (hasMin) el.setAttribute('aria-valuemin', o.min);
      if (hasMax) el.setAttribute('aria-valuemax', o.max);
      show();
      el._geSet = (v) => { value = num(+v, value); show(); };
      let drag = null;
      el.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || e.altKey) return;
        e.preventDefault();
        drag = { x: e.clientX, v: value, moved: false, id: e.pointerId };
        try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      });
      el.addEventListener('pointermove', (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        const dx = e.clientX - drag.x;
        if (!drag.moved && Math.abs(dx) < 3) return;
        if (!drag.moved) { drag.moved = true; el.classList.add('is-scrub'); }
        const k = e.shiftKey ? 0.1 : e.ctrlKey || e.metaKey ? 10 : 1;
        const v = fix(drag.v + dx * perPx * k);
        if (v !== value) { value = v; show(); onSet(value, false); }
      });
      const end = (e, cancel) => {
        if (!drag || e.pointerId !== drag.id) return;
        const d = drag; drag = null;
        el.classList.remove('is-scrub');
        if (d.moved) onSet(value, true);
        else if (!cancel) editText();
      };
      el.addEventListener('pointerup', (e) => end(e, false));
      el.addEventListener('pointercancel', (e) => end(e, true));
      el.addEventListener('keydown', (e) => {
        const st = (o.step || (isInt ? 1 : range ? range / 100 : 0.1)) * (e.shiftKey ? 10 : 1);
        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { value = fix(value + st); show(); onSet(value, true); }
        else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { value = fix(value - st); show(); onSet(value, true); }
        else if (e.key === 'Enter' || e.key === 'F2') editText();
        else return;
        e.preventDefault(); e.stopPropagation();
      });
      function editText() {
        const inp = h('input', { type: 'text', class: 'ge-num-edit', inputmode: 'decimal', spellcheck: 'false', 'aria-label': o.label || '' });
        inp.value = el.textContent;
        inp.style.width = Math.max(48, el.offsetWidth + 10) + 'px';
        el.replaceWith(inp);
        inp.focus(); inp.select();
        let done = false;
        const finish = (commit) => {
          if (done) return;
          done = true;
          if (commit) {
            const v = parseExpr(inp.value);
            if (isFinite(v)) { value = fix(v, true); onSet(value, true); }
          }
          show();
          if (inp.isConnected) { inp.replaceWith(el); el.focus({ preventScroll: true }); }
        };
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { e.preventDefault(); finish(true); }
          else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
          e.stopPropagation();
        });
        inp.addEventListener('blur', () => finish(true));
      }
      return el;
    }

    function paramEditor(n, p, big) {
      const get = () => (n.params[p.name] !== undefined ? n.params[p.name] : p.default);
      let wrap;
      const set = (v, final) => setParam(n.id, p.name, v, final, wrap);
      const lbl = label(p);
      switch (p.type) {
        case 'float': case 'int':
          wrap = scrub({ value: get(), min: p.min, max: p.max, step: p.step, int: p.type === 'int', label: lbl }, set);
          break;
        case 'bool': {
          wrap = h('button', { type: 'button', class: 'ge-check', role: 'switch', 'aria-label': lbl }, icon('check'));
          const show = (v) => wrap.setAttribute('aria-checked', String(!!v));
          show(get());
          wrap._geSet = show;
          wrap.addEventListener('click', () => { const v = !(wrap.getAttribute('aria-checked') === 'true'); show(v); set(v, true); });
          break;
        }
        case 'enum': {
          wrap = h('select', { class: 'ge-select', 'aria-label': lbl });
          for (const o of optionList(p)) wrap.append(h('option', { value: o.value, text: optionLabel(p, o) }));
          wrap.value = String(get());
          wrap._geSet = (v) => { wrap.value = String(v); };
          wrap.addEventListener('change', () => set(wrap.value, true));
          break;
        }
        case 'color': {
          const inp = h('input', { type: 'color', 'aria-label': lbl });
          const sw = h('span', { class: 'ge-color-sw' });
          const hex = h('span', { class: 'ge-color-hex' });
          wrap = h('label', { class: 'ge-color' }, inp, sw, big ? hex : null);
          const show = (v) => { const c = normHex(v); inp.value = c; sw.style.background = c; hex.textContent = c; };
          show(get());
          wrap._geSet = show;
          inp.addEventListener('input', () => { show(inp.value); set(inp.value, false); });
          inp.addEventListener('change', () => { show(inp.value); set(inp.value, true); });
          break;
        }
        case 'vec3': case 'vec2': {
          const k = p.type === 'vec2' ? 2 : 3;
          const cur = () => { const v = get(); return Array.from({ length: k }, (_, i) => num(Array.isArray(v) ? +v[i] : +v, 0)); };
          wrap = h('span', { class: 'ge-vec' });
          const subs = [];
          for (let i = 0; i < k; i++) {
            const axis = 'xyz'[i];
            const s = scrub({ value: cur()[i], min: p.min, max: p.max, step: p.step, label: lbl + ' ' + axis }, (v, final) => {
              const arr = cur(); arr[i] = v; set(arr, final);
            });
            subs.push(s);
            wrap.append(h('span', { class: 'ge-axis', text: axis }), s);
          }
          wrap._geSet = (v) => subs.forEach((s, i) => s._geSet(Array.isArray(v) ? v[i] : v));
          break;
        }
        case 'group': {
          const now = () => (get() == null ? '' : String(get()));
          if (!groups) {                                    // no list of groups: type the id
            const clean = (v) => String(v).replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 60);
            wrap = h('input', { type: 'text', class: 'ge-text', 'aria-label': lbl, spellcheck: 'false', autocomplete: 'off',
              maxlength: '60', placeholder: t('group_all'), title: t('group_id_ph') });
            wrap.value = now();
            wrap._geSet = (v) => { if (document.activeElement !== wrap) wrap.value = v == null ? '' : String(v); };
            wrap.addEventListener('input', () => { const c = clean(wrap.value); if (c !== wrap.value) wrap.value = c; set(c, false); });
            wrap.addEventListener('change', () => set(clean(wrap.value), true));
            wrap.addEventListener('keydown', (e) => { if (e.key === 'Enter') wrap.blur(); });
          } else {
            wrap = h('select', { class: 'ge-select ge-group', 'aria-label': lbl });
            const fill = (v) => {
              v = v == null ? '' : String(v);
              const g = groups.find((x) => x.id === v);
              const hint = emptyHint();
              wrap.replaceChildren(h('option', { value: '', text: t('group_all') }),
                ...groups.map((x) => h('option', { value: x.id, text: x.label })),
                ...(v && !g ? [h('option', { value: v, text: missingText(v) })] : []),
                ...(hint ? [h('option', { value: 'hint', disabled: '', text: hint })] : []));
              wrap.value = v;
              wrap.style.boxShadow = g && g.color ? `inset 3px 0 0 ${g.color}` : '';   // the group's colour, as in Setup
              wrap.title = v && !g ? missingText(v, true) : hint;
              wrap.classList.toggle('is-missing', !!(v && !g));   // read from the start: "Missing: …"
            };
            fill(now());
            wrap._geSet = fill;
            wrap.addEventListener('change', () => { const v = wrap.value; set(v, true); fill(v); });
          }
          wrap.dataset.gparam = '1';
          wrap._geRefill = () => {                          // the list of groups changed: rebuild in place
            const nn = byId.get(n.id);
            if (!nn || !wrap.isConnected) return;
            const had = document.activeElement === wrap;
            const nw = paramEditor(nn, p, big);
            wrap.replaceWith(nw);
            if (had) nw.focus({ preventScroll: true });
          };
          break;
        }
        case 'gesture': {
          wrap = h('select', { class: 'ge-select ge-gesture', 'aria-label': lbl });
          const fill = (v) => {
            v = v == null || v === 'none' ? '' : String(v);
            const known = BUILTIN_GESTURES.includes(v) || (gestures || []).some((g) => g.id === v);
            wrap.replaceChildren(h('option', { value: '', text: t('gesture_none') }),
              ...BUILTIN_GESTURES.map((g) => h('option', { value: g, text: t('gesture_' + g) })),
              ...(gestures && gestures.length ? [h('optgroup', { label: t('gesture_trained') }, ...gestures.map((g) => h('option', { value: g.id, text: g.name })))] : []),
              ...(v && !known ? [h('option', { value: v, text: t('gesture_missing', { id: v.replace(/^g:/, '') }) })] : []));
            wrap.value = v;
            wrap.classList.toggle('is-missing', !!(v && !known && gestures));
          };
          fill(get());
          wrap._geSet = fill;
          wrap.dataset.gestparam = '1';
          wrap._geRefill = () => fill(get());
          wrap.addEventListener('change', () => { const v = wrap.value; set(v, true); fill(v); });
          break;
        }
        case 'control': {
          const now = () => (get() == null ? '' : String(get()));
          if (!controls) {                                  // no list of controls: type the id
            const clean = (v) => String(v).replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 60);
            wrap = h('input', { type: 'text', class: 'ge-text', 'aria-label': lbl, spellcheck: 'false', autocomplete: 'off',
              maxlength: '60', placeholder: t('control_none'), title: t('control_id_ph') });
            wrap.value = now();
            wrap._geSet = (v) => { if (document.activeElement !== wrap) wrap.value = v == null ? '' : String(v); };
            wrap.addEventListener('input', () => { const c = clean(wrap.value); if (c !== wrap.value) wrap.value = c; set(c, false); });
            wrap.addEventListener('change', () => set(clean(wrap.value), true));
            wrap.addEventListener('keydown', (e) => { if (e.key === 'Enter') wrap.blur(); });
          } else {
            wrap = h('select', { class: 'ge-select ge-control', 'aria-label': lbl });
            const fill = (v) => {
              v = v == null ? '' : String(v);
              const c = controls.find((x) => x.id === v);
              const hint = ctlEmptyHint();
              wrap.replaceChildren(h('option', { value: '', text: t('control_none') }),
                ...controls.map((x) => h('option', { value: x.id, text: x.label })),
                ...(v && !c ? [h('option', { value: v, text: ctlMissingText(v) })] : []),
                ...(hint ? [h('option', { value: 'hint', disabled: '', text: hint })] : []));
              wrap.value = v;
              wrap.title = v && !c ? ctlMissingText(v, true) : hint;
              wrap.classList.toggle('is-missing', !!(v && !c));
            };
            fill(now());
            wrap._geSet = fill;
            wrap.addEventListener('change', () => { const v = wrap.value; set(v, true); fill(v); });
          }
          wrap.dataset.cparam = '1';
          wrap._geRefill = () => {                          // the list of controls changed: rebuild in place
            const nn = byId.get(n.id);
            if (!nn || !wrap.isConnected) return;
            const had = document.activeElement === wrap;
            const nw = paramEditor(nn, p, big);
            wrap.replaceWith(nw);
            if (had) nw.focus({ preventScroll: true });
          };
          break;
        }
        case 'ndi': {
          const now = () => (get() == null ? '' : String(get()));
          wrap = h('select', { class: 'ge-select ge-control', 'aria-label': lbl, 'data-ndi': '1' });
          const fill = (v) => {
            v = v == null ? '' : String(v);
            const names = ndiInfo ? ndiInfo.sources.map((x) => x.name) : [];
            const hint = !ndiInfo ? t('ndi_searching') : ndiInfo.remote ? t('office_only') : !ndiInfo.available ? t('ndi_missing') : names.length ? '' : t('ndi_empty');
            wrap.replaceChildren(h('option', { value: '', text: t('ndi_none') }), ...names.map((x) => h('option', { value: x, text: x })),
              ...(v && !names.includes(v) ? [h('option', { value: v, text: ndiInfo ? t('ndi_gone', { name: v }) : v })] : []),
              ...(hint ? [h('option', { value: '\u0001hint', disabled: '', text: hint })] : []));
            wrap.value = v;
            wrap.title = v || hint;
          };
          fill(now());
          wrap._geSet = fill;
          wrap._geSync = () => { const nn = byId.get(n.id); if (nn) fill(nn.params[p.name] !== undefined ? nn.params[p.name] : p.default); };
          wrap.addEventListener('change', () => { const v = wrap.value; set(v, true); fill(v); });
          setTimeout(pollNdi, 50);
          break;
        }
        case 'media': {
          const now = () => (get() == null ? '' : String(get()));
          if (!mediaList) {                                 // no list (an older server, or another network): the id as text
            wrap = h('input', { type: 'text', class: 'ge-text', 'aria-label': lbl, spellcheck: 'false', autocomplete: 'off', maxlength: '18', placeholder: mediaNote || t('media_none'), title: mediaNote });
            wrap.value = now();
            wrap._geSet = (v) => { if (document.activeElement !== wrap) wrap.value = v == null ? '' : String(v); };
            wrap.addEventListener('change', () => set(wrap.value.trim(), true));
            wrap.addEventListener('keydown', (e) => { if (e.key === 'Enter') wrap.blur(); });
          } else {
            wrap = h('span', { class: 'ge-media' + (big ? ' is-big' : '') });
            const sel = h('select', { class: 'ge-select', 'aria-label': lbl });
            const thumb = h('img', { class: 'ge-media-thumb', alt: '', hidden: true, draggable: 'false' });
            const note = big ? h('span', { class: 'ge-field-note', hidden: true }) : null;
            const del = big && typeof opts.deleteMedia === 'function'
              ? h('button', { type: 'button', class: 'ge-media-btn', title: t('media_delete'), 'aria-label': t('media_delete') }, icon('trash')) : null;
            const fill = (v) => {
              v = v == null ? '' : String(v);
              const m = mediaList.find((x) => x.id === v);
              const want = [['', t('media_none')], ...mediaList.map((x) => [x.id, mediaText(x), x.state === 'failed' && x.id !== v]),
                ...(v && !m ? [[v, t('media_missing')]] : [])];
              const same = want.length === sel.options.length && want.every((o, i) => sel.options[i].value === o[0]);
              if (same) want.forEach((o, i) => { const e = sel.options[i]; if (e.text !== o[1]) e.text = o[1]; e.disabled = !!o[2]; });
              else if (document.activeElement === sel && sel.options.length) {     // maybe open: wait until it's left
                sel.addEventListener('blur', () => { if (sel.isConnected) wrap._geSync(); }, { once: true });
              } else sel.replaceChildren(...want.map((o) => h('option', { value: o[0], text: o[1], disabled: !!o[2] })));
              sel.value = v;
              sel.title = m ? mediaText(m) : v ? t('media_missing') + ' (' + v + ')' : '';
              const ready = !!m && m.state === 'ready';
              thumb.hidden = !ready;
              if (ready && thumb.dataset.id !== v) { thumb.dataset.id = v; thumb.src = '/api/media/' + encodeURIComponent(v) + '/thumb'; }
              if (note) {
                note.textContent = !m ? '' : m.state === 'failed' ? m.message || '' : m.trimmed ? t('media_trimmed', { s: Math.round(m.seconds) }) : '';
                note.hidden = !note.textContent;
              }
              if (del) del.hidden = !ready;
            };
            wrap._geSync = () => { const nn = byId.get(n.id); if (nn) fill(nn.params[p.name] !== undefined ? nn.params[p.name] : p.default); };
            fill(now());
            wrap._geSet = fill;
            sel.addEventListener('change', () => { const v = sel.value; set(v, true); fill(v); });
            if (sending.has(n.id)) wrap.append(h('span', { class: 'ge-media-send', 'data-msend': n.id, text: t('media_sending', { p: Math.round(sending.get(n.id) * 100) }) }));
            else {
              wrap.append(thumb, sel);
              if (canUpload) {
                const up = h('button', { type: 'button', class: 'ge-media-btn', title: t('media_upload'), 'aria-label': t('media_upload') }, icon('plus'));
                up.addEventListener('click', () => {
                  const f = h('input', { type: 'file', accept: 'video/*,image/*,.mkv' });
                  f.addEventListener('change', () => sendMedia(n.id, p.name, f.files && f.files[0]));
                  f.click();
                });
                wrap.append(up);
              }
              if (del) {
                del.addEventListener('click', async () => {
                  const m = mediaList.find((x) => x.id === now());
                  if (!m) return;
                  if (!window.confirm(t('media_delete_q', { name: m.name }))) return;
                  try {                                     // the server knows who uses it now: ask again if anyone does
                    const used = await opts.deleteMedia(m.id, false);
                    if (used && window.confirm(t('media_delete_used', { name: m.name, used: used.join(', ') }))) await opts.deleteMedia(m.id, true);
                  } catch (e) { if (!destroyed) toast(String((e && e.message) || e), 6000); }
                });
                wrap.append(del);
              }
              if (note) wrap.append(note);
            }
          }
          wrap.dataset.mparam = '1';
          wrap._geRefill = () => {                          // an upload began or ended, or the library (dis)appeared: rebuild in place
            const nn = byId.get(n.id);
            if (!nn || !wrap.isConnected) return;
            const had = wrap.contains(document.activeElement);
            const nw = paramEditor(nn, p, big);
            wrap.replaceWith(nw);
            const f = had && (nw.matches('input') ? nw : nw.querySelector('select'));
            if (f) f.focus({ preventScroll: true });
          };
          break;
        }
        default: {
          wrap = h('input', { type: 'text', class: 'ge-text', 'aria-label': lbl, spellcheck: 'false',
            maxlength: String(clamp(Math.round(num(+p.maxlength, 80)), 1, 80)) });   // the server caps strings at 80
          wrap.value = get() == null ? '' : String(get());
          wrap._geSet = (v) => { if (document.activeElement !== wrap) wrap.value = v == null ? '' : String(v); };
          wrap.addEventListener('input', () => set(wrap.value, false));
          wrap.addEventListener('change', () => set(wrap.value, true));
          wrap.addEventListener('keydown', (e) => { if (e.key === 'Enter') wrap.blur(); });
        }
      }
      wrap.dataset.bind = n.id + '\u0001' + p.name;
      wrap.dataset.fk = 'p' + (big ? 'P' : 'N') + '\u0001' + p.name;
      return wrap;
    }

    function setParam(id, name, v, final, src) {
      const n = byId.get(id);
      if (!n) return;
      n.params[name] = clone(v);
      for (const e of root.querySelectorAll('[data-bind]')) {
        if (e !== src && e.dataset.bind === id + '\u0001' + name && e._geSet) e._geSet(v);
      }
      if (n.type === 'output') updateOutputNote();
      if (final) { refreshTypes(); pushHistory(); }
      emitChange();
    }

    // ---------------------------------------------------------- nodes
    function autoText(p) { const a = p.auto; return !p.autoName && has('auto_' + a) ? t('auto_' + a) : String(a); }
    function defaultText(d) {
      if (d === 'coords') return t('uses_coords');
      if (Array.isArray(d)) return d.map((x) => fmtNum(+x)).join(', ');
      if (typeof d === 'number') return fmtNum(d);
      return '';
    }
    function rgbCss(a) {
      const c = (i) => Math.round(clamp(num(+a[i], 0), 0, 1) * 255);
      return `rgb(${c(0)} ${c(1)} ${c(2)})`;   // colour-ok: a colour value (LED colour)
    }
    // descriptions mark names with `backticks`: show those as names (plain DOM text, no HTML). With a node
    // def, a backticked pin or param name shows as its label (`origin_xyz` -> "Point (room m)").
    function richText(el, s, d) {
      String(s).split('`').forEach((part, i) => {
        if (!part) return;
        if (!(i % 2)) { el.append(part); return; }
        let txt = part;
        if (d) {
          const p = d.params.find((x) => x.name === part) || d.inputs.find((x) => x.name === part) || d.outputs.find((x) => x.name === part);
          if (p) txt = has(part) ? t(part) : label(p);
        }
        el.append(h('em', { text: txt }));
      });
      return el;
    }
    function nodeName(n) {
      const d = pinsOf(n);
      const same = nodes.filter((m) => m.type === n.type);
      return same.length > 1 ? `${d.title} ${same.indexOf(n) + 1}` : d.title;
    }

    function buildCompact(n, d) {
      const el = h('div', { class: 'ge-node is-compact', 'data-id': n.id, title: d.title, 'data-node-help': n.type, 'data-node-text': d.description });
      const V = { el, pins: new Map(), rows: new Map(), pos: new Map(), w: 0, h: 0, strip: null, note: null, err: null, compact: true };
      const ip = d.inputs[0], op = d.outputs[0];
      if (ip) {
        const pin = h('span', { class: 'ge-pin', 'data-node': n.id, 'data-dir': 'in', 'data-pin': ip.name, title: `${label(ip)} · ${ip.type || 'any'}` });
        el.append(pin); V.pins.set(pk('in', ip.name), pin); V.rows.set(pk('in', ip.name), pin);
      }
      el.append(h('span', { class: 'ge-dot' }));
      if (op) {
        const pin = h('span', { class: 'ge-pin', 'data-node': n.id, 'data-dir': 'out', 'data-pin': op.name, title: `${label(op)} · ${op.type || 'any'}` });
        el.append(pin); V.pins.set(pk('out', op.name), pin); V.rows.set(pk('out', op.name), pin);
      }
      V.err = h('p', { class: 'err ge-err', hidden: true });
      el.append(V.err);
      el.style.left = n.x + 'px'; el.style.top = n.y + 'px';
      return V;
    }

    function buildNode(n) {
      const d = pinsOf(n);
      if (d.compact && d.inputs.length <= 1 && d.outputs.length <= 1) return buildCompact(n, d);
      const el = h('div', { class: 'ge-node', 'data-id': n.id, 'data-title': d.title, 'data-node-help': n.type, 'data-node-text': d.description });
      if (n.type === 'output') el.classList.add('is-output');
      if (d.unknown) el.classList.add('is-unknown');
      el.style.setProperty('--cat', d.unknown ? 'var(--accent)' : catColor(d.category));
      const V = { el, pins: new Map(), rows: new Map(), pos: new Map(), w: 0, h: 0, strip: null, note: null, err: null };

      const help = (p) => n.type + '.' + p.name;                    // (the hover help of a setting or pin: tips-text.js)
      const head = h('div', { class: 'ge-head' }, h('span', { class: 'ge-title', text: d.title, 'data-node-help': n.type, 'data-node-text': d.description }));
      if (d.stateful) { const s = icon('loop', 'ge-state'); s.append(svg('title')); s.lastChild.textContent = t('stateful'); head.append(s); }
      if (requestPreviews) {
        const b = h('button', { type: 'button', class: 'ge-pv-toggle', 'aria-label': t(collapsed.has(n.id) ? 'show_preview' : 'hide_preview'),
          title: t(collapsed.has(n.id) ? 'show_preview' : 'hide_preview'), 'aria-expanded': String(!collapsed.has(n.id)) }, icon('chevron'));
        b.addEventListener('click', () => togglePreview(n.id));
        head.append(b);
      }
      el.append(head);
      if (requestPreviews) {
        V.strip = h('canvas', { class: 'ge-strip', width: '48', height: '1' });
        el.append(h('div', { class: 'ge-pv' }, V.strip));
        if (collapsed.has(n.id)) el.classList.add('pv-off');
      }

      const ins = h('div', { class: 'ge-ins' }), outs = h('div', { class: 'ge-outs' });
      for (const p of d.inputs) {
        const pin = h('span', { class: 'ge-pin', 'data-node': n.id, 'data-dir': 'in', 'data-pin': p.name, title: `${label(p)} · ${p.type || 'any'}` });
        const row = h('div', { class: 'ge-in', 'data-node-help': help(p) }, pin, h('span', { class: 'ge-label', text: label(p) }));
        const pm = paramOf(d, p.name);
        if (p.auto) row.append(h('span', { class: 'ge-inline ge-default is-coords', text: autoText(p), title: t('auto_title', { v: autoText(p) }) }));
        else if (pm) row.append(h('span', { class: 'ge-inline' }, paramEditor(n, pm, false)));
        else if (p.type === 'color' && Array.isArray(p.default)) {
          const sw = h('span', { class: 'ge-inline ge-default-sw', title: defaultText(p.default) });
          sw.style.background = rgbCss(p.default);
          row.append(sw);
        } else {
          const dt = defaultText(p.default);
          if (dt) row.append(h('span', { class: 'ge-inline ge-default' + (p.default === 'coords' ? ' is-coords' : ''), text: dt }));
        }
        ins.append(row);
        V.pins.set(pk('in', p.name), pin); V.rows.set(pk('in', p.name), row);
      }
      for (const p of d.outputs) {
        const pin = h('span', { class: 'ge-pin', 'data-node': n.id, 'data-dir': 'out', 'data-pin': p.name, title: `${label(p)} · ${p.type || 'any'}` });
        const solo = d.outputs.length === 1 && ['result', 'out', 'value', 'output'].includes(p.name);
        const row = h('div', { class: 'ge-out', 'data-node-help': help(p) }, h('span', { class: 'ge-label', text: solo ? '' : label(p) }), pin);
        outs.append(row);
        V.pins.set(pk('out', p.name), pin); V.rows.set(pk('out', p.name), row);
      }
      el.append(h('div', { class: 'ge-pins' + (d.inputs.length ? '' : ' no-ins') }, ins, outs));
      if (d.variadic && d.inputs.length < d.variadic.max) {         // Unreal's "Add pin +"
        const b = h('button', { type: 'button', class: 'ge-addpin', title: t('add_pin') }, h('span', { text: t('add_pin') }), icon('plus'));
        b.addEventListener('click', () => changePins(n.id, d.inputs.length + 1));
        el.append(b);
      }

      if (n.type !== 'output') {
        const rest = isCode(n) ? [] : d.params.filter((p) => !p.hidden && !(defs.get(n.type) || d).inputs.some((i) => i.name === p.name));
        if (isCode(n)) {
          const peek = h('pre', { class: 'ge-code-peek', 'aria-hidden': 'true' });
          paintPeek(peek, codeSource(n));
          const b = h('button', { type: 'button', class: 'ge-addpin ge-code-open' }, h('span', { text: t('code_edit') }));
          b.addEventListener('click', () => editCode(n.id));
          peek.addEventListener('dblclick', () => editCode(n.id));
          el.append(peek, b);
        }
        if (rest.length) {
          const pr = h('div', { class: 'ge-params' });
          for (const p of rest) {
            const lab = h('span', { class: 'ge-plabel', text: label(p), 'data-node-help': help(p) });
            if (p.type === 'bool') pr.append(h('span', { class: 'ge-pbool', 'data-node-help': help(p) }, lab, paramEditor(n, p, false)));   // tick box right after its label
            else pr.append(lab, h('span', { class: 'ge-pval', 'data-node-help': help(p) }, paramEditor(n, p, false)));
          }
          el.append(pr);
        }
      } else {
        V.note = h('p', { class: 'ge-note' });
        el.append(V.note);
      }
      V.err = h('p', { class: 'err ge-err', hidden: true });
      el.append(V.err);
      el.style.left = n.x + 'px'; el.style.top = n.y + 'px';
      return V;
    }

    function measure(id) {
      const V = views.get(id);
      if (!V || !V.el.isConnected) return;
      const el = V.el;
      V.w = el.offsetWidth; V.h = el.offsetHeight;
      for (const [k, pe] of V.pins) {
        let x = pe.offsetWidth / 2, y = pe.offsetHeight / 2, e = pe;
        while (e && e !== el) { x += e.offsetLeft; y += e.offsetTop; e = e.offsetParent; }
        V.pos.set(k, { x: x + el.clientLeft, y: y + el.clientTop });
      }
    }
    const ro = new ResizeObserver((entries) => {
      for (const en of entries) measure(en.target.dataset.id);
      drawWires();
    });

    function addView(n) {
      const V = buildNode(n);
      views.set(n.id, V);
      nodeLayer.append(V.el);
      ro.observe(V.el);
      measure(n.id);
      drawStrip(n.id);
      return V;
    }
    function removeView(id) {
      const V = views.get(id);
      if (!V) return;
      const hadFocus = V.el.contains(document.activeElement);
      ro.unobserve(V.el);
      V.el.remove();
      if (hadFocus) root.focus({ preventScroll: true });     // keep the keyboard (Ctrl+Z) in the editor
      views.delete(id);
    }
    function rebuildAll() {
      for (const id of [...views.keys()]) removeView(id);
      for (const n of nodes) addView(n);
      refresh();
    }
    function place(n) {
      const V = views.get(n.id);
      if (V) { V.el.style.left = n.x + 'px'; V.el.style.top = n.y + 'px'; }
    }
    function updateOutputNote() {
      const o = outputNode();
      const V = o && views.get(o.id);
      if (!V || !V.note) return;
      const d = pinsOf(o), parts = [];
      for (const name of ['space', 'origin']) {
        const p = paramOf(d, name);
        if (!p) continue;
        const v = String(o.params[name] !== undefined ? o.params[name] : p.default);
        const opt = optionList(p).find((x) => x.value === v) || { value: v, label: null };
        parts.push(optionLabel(p, opt));
      }
      const gp = paramOf(d, 'group');
      const gv = gp && gp.type === 'group' && o.params.group !== undefined ? String(o.params.group || '') : '';
      if (gv) {                                          // only some LEDs light: say which
        const g = groups && groups.find((x) => x.id === gv);
        parts.push(g ? g.label : groups ? missingText(gv) : gv);
      }
      V.note.textContent = parts.join(' · ');
      V.note.hidden = !parts.length;
    }
    function togglePreview(id) {
      if (collapsed.has(id)) collapsed.delete(id); else collapsed.add(id);
      const V = views.get(id);
      if (!V) return;
      const off = collapsed.has(id);
      V.el.classList.toggle('pv-off', off);
      const b = V.el.querySelector('.ge-pv-toggle');
      if (b) { b.setAttribute('aria-expanded', String(!off)); b.title = t(off ? 'show_preview' : 'hide_preview'); b.setAttribute('aria-label', b.title); }
      if (sel.size === 1 && sel.has(id)) renderPanel();
    }
    function rebuildNode(id) {
      const n = byId.get(id);
      if (!n) return;
      removeView(id);
      addView(n);
    }

    // ---- variadic pins (Add / Multiply / Min / Max): one undo step each
    // set the pin count of node id to k; removeAt = index of a pin to take out (the links below it move up)
    function applyPins(id, k, removeAt) {
      const n = byId.get(id), d = n && defs.get(n.type), va = d && d.variadic;
      if (!va) return false;
      const cur = pinCount(n, d);
      k = clamp(k, va.min, va.max);
      const names = d.inputs.map((p) => p.name);
      if (removeAt != null && removeAt >= 0 && removeAt < cur) {
        if (cur <= va.min) return false;
        links = links.filter((l) => !(l.to[0] === id && l.to[1] === names[removeAt]));
        for (let j = removeAt + 1; j < cur; j++) {
          for (const l of links) if (l.to[0] === id && l.to[1] === names[j]) l.to = [id, names[j - 1]];
          const pPrev = paramOf(d, names[j - 1]);
          if (!pPrev) continue;
          const pNext = paramOf(d, names[j]);
          if (pNext) n.params[names[j - 1]] = clone(n.params[names[j]] !== undefined ? n.params[names[j]] : pNext.default);
          else delete n.params[names[j - 1]];
        }
        if (paramOf(d, names[cur - 1])) delete n.params[names[cur - 1]];
        k = cur - 1;
      } else if (k === cur) return false;
      links = links.filter((l) => !(l.to[0] === id && names.indexOf(l.to[1]) >= k));
      n.params[va.param] = k;
      rebuildNode(id);
      return true;
    }
    function changePins(id, k, removeAt) {
      if (applyPins(id, k, removeAt)) commit();
    }

    // ---------------------------------------------------------- refresh (pins, types, wires)
    let wireStyle = new Map();
    function refreshTypes() {
      const R = resolver(null);
      const linkedOut = new Set(links.map((l) => l.from[0] + '\u0001' + l.from[1]));
      for (const n of nodes) {
        const V = views.get(n.id);
        if (!V) continue;
        const d = pinsOf(n);
        for (const p of d.inputs) {
          const k = pk('in', p.name), pe = V.pins.get(k), row = V.rows.get(k);
          const l = R.inLink.get(n.id + '\u0001' + p.name);
          const tp = l ? R.outType(l.from[0], l.from[1]) : p.type === 'any' ? 'any' : p.type;
          pe.style.setProperty('--pin', typeColor(tp));
          pe.classList.toggle('is-linked', !!l);
          row.classList.toggle('is-linked', !!l);
        }
        for (const p of d.outputs) {
          const k = pk('out', p.name), pe = V.pins.get(k);
          pe.style.setProperty('--pin', typeColor(R.outType(n.id, p.name)));
          pe.classList.toggle('is-linked', linkedOut.has(n.id + '\u0001' + p.name));
        }
      }
      wireStyle = new Map();
      for (const l of links) {
        const st = R.outType(l.from[0], l.from[1]);
        const dn = byId.get(l.to[0]);
        const ip = dn && pinsOf(dn).inputs.find((p) => p.name === l.to[1]);
        let bad = !ip || !st || !compat(st, ip.type);
        let why = bad ? t('bad_type', { a: st || '?', b: ip ? ip.type : '?' }) : '';
        wireStyle.set(linkKey(l), { color: typeColor(st), bad, why });
      }
    }
    function refresh() {
      refreshTypes();
      updateOutputNote();
      for (const n of nodes) {
        const V = views.get(n.id);
        if (!V) continue;
        V.el.classList.toggle('is-sel', sel.has(n.id));
        const msg = errors.get(n.id);
        V.el.classList.toggle('has-error', !!msg);
        V.err.hidden = !msg; V.err.textContent = msg || '';
      }
      emptyEl.hidden = nodes.length > 1 || comments.length > 0;
      placeEmpty();
      drawComments();
      drawWires();
      updateToolbar();
    }

    function pinWorld(id, dir, pin) {
      const V = views.get(id), n = byId.get(id);
      const p = V && V.pos.get(pk(dir, pin));
      return p && n ? { x: n.x + p.x, y: n.y + p.y } : null;
    }
    function curve(a, b) {
      const dx = b.x - a.x;
      const c = clamp(Math.abs(dx) * 0.5, 36, 220) + (dx < 0 ? 50 : 0);
      return `M${a.x} ${a.y}C${a.x + c} ${a.y} ${b.x - c} ${b.y} ${b.x} ${b.y}`;
    }
    function drawWires() {
      const seen = new Set();
      for (const l of links) {
        const k = linkKey(l);
        seen.add(k);
        let w = wires.get(k);
        if (!w) {
          const g = svg('g', { class: 'ge-link' });
          const ol = svg('path', { class: 'ge-wire-ol' });       // white outline when selected
          const vis = svg('path', { class: 'ge-wire' });
          const hit = svg('path', { class: 'ge-hit' });
          g.append(ol, vis, hit);
          wireLayer.append(g);
          w = { g, ol, vis, hit };
          wires.set(k, w);
        }
        w.link = l; w.hit._geLink = k;
        const a = pinWorld(l.from[0], 'out', l.from[1]), b = pinWorld(l.to[0], 'in', l.to[1]);
        if (!a || !b) { w.g.style.display = 'none'; continue; }
        w.g.style.display = '';
        const dpath = curve(a, b);
        w.vis.setAttribute('d', dpath); w.hit.setAttribute('d', dpath); w.ol.setAttribute('d', dpath);
        const st = wireStyle.get(k) || { color: 'var(--dim)', bad: false, why: '' };
        w.g.style.setProperty('--w', st.color);
        w.g.classList.toggle('is-bad', st.bad);
        w.g.classList.toggle('is-hot', sel.has(l.from[0]) || sel.has(l.to[0]));
        w.g.classList.toggle('is-sel', selLink === k);
        if (st.bad) { if (!w.title) { w.title = svg('title'); w.g.append(w.title); } w.title.textContent = st.why; }
        else if (w.title) { w.title.remove(); w.title = null; }
      }
      for (const [k, w] of wires) if (!seen.has(k)) { w.g.remove(); wires.delete(k); }
    }

    // ---------------------------------------------------------- previews
    let pvTimer = 0, pvSeq = 0, pvInterval = 0;
    function schedulePreviews(delay) {
      if (!requestPreviews || destroyed) return;
      clearTimeout(pvTimer);
      pvTimer = setTimeout(fetchPreviews, delay == null ? PREVIEW_DEBOUNCE : delay);
    }
    async function fetchPreviews() {
      if (!requestPreviews || destroyed) return;
      const my = ++pvSeq;
      let res;
      try { res = await requestPreviews(graphJSON()); } catch { return; }
      if (destroyed || my !== pvSeq) return;
      previews = res && typeof res === 'object' ? res : {};
      for (const id of views.keys()) drawStrip(id);
      for (const cv of panel.querySelectorAll('canvas[data-pv]')) paintStrip(cv, previews[cv.dataset.pv]);
      for (const el of panel.querySelectorAll('[data-pvrange]')) { const fi = floatInfo(previews[el.dataset.pvrange]); el.textContent = fi ? rangeText(fi) : ''; }
    }
    // a float preview with values/min/max: a small line graph normalised to min..max (flat = uniform)
    function floatInfo(pv) {
      if (!pv || typeof pv !== 'object' || !Array.isArray(pv.values) || !pv.values.length) return null;
      if (pv.type && pv.type !== 'float' && pv.type !== 'int') return null;
      const vals = pv.values.slice(0, 1024).map((v) => num(+v, 0));
      let lo = typeof pv.min === 'number' && isFinite(pv.min) ? pv.min : Math.min(...vals);
      let hi = typeof pv.max === 'number' && isFinite(pv.max) ? pv.max : Math.max(...vals);
      if (hi < lo) [lo, hi] = [hi, lo];
      return { vals, lo, hi, uniform: !!pv.uniform || hi - lo < 1e-6 };
    }
    function fmtRange(v) { return fmtNum(v, Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2); }
    function rangeText(fi) {
      return fi.uniform ? `${fmtRange(fi.lo)} · ${t('uniform')}` : t('range', { a: fmtRange(fi.lo), b: fmtRange(fi.hi) });
    }
    function paintGraph(cv, fi) {
      const n = fi.vals.length, W = Math.max(96, n * 2), H = cv.classList.contains('ge-strip-big') ? 44 : 28;
      if (cv.width !== W) cv.width = W;
      if (cv.height !== H) cv.height = H;
      cv.classList.add('is-graph');
      cv.classList.remove('is-empty');
      const ctx = cv.getContext('2d');
      ctx.fillStyle = tok('--stage'); ctx.fillRect(0, 0, W, H);   // a preview: on the dark stage in both modes
      ctx.fillStyle = tok('--stage-line');                  // faint scale: the 0 and 1 lines when they're in range
      for (const ref of [0, 1]) {
        if (fi.uniform || ref <= fi.lo || ref >= fi.hi) continue;
        const y = Math.round((H - 3) - (ref - fi.lo) / (fi.hi - fi.lo) * (H - 6));
        ctx.fillRect(0, y, W, 1);
      }
      const yOf = (v) => (fi.uniform ? H / 2 : (H - 3) - (v - fi.lo) / (fi.hi - fi.lo) * (H - 6));
      const xOf = (i) => (n === 1 ? W / 2 : (i / (n - 1)) * W);
      ctx.beginPath();
      fi.vals.forEach((v, i) => { const x = xOf(i), y = yOf(v); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
      ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath();
      ctx.fillStyle = tok('--stage-beam'); ctx.fill();
      ctx.beginPath();
      fi.vals.forEach((v, i) => { const x = xOf(i), y = yOf(v); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
      ctx.strokeStyle = tok('--stage-text'); ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke();
    }
    function paintStrip(cv, pv) {
      const fi = floatInfo(pv);
      const holder = cv.parentElement;
      if (holder && holder.classList.contains('ge-pv')) holder.title = fi ? rangeText(fi) : '';
      if (fi) { paintGraph(cv, fi); return; }
      cv.classList.remove('is-graph');
      const raw = typeof pv === 'string' ? pv : pv && typeof pv.rgb === 'string' ? pv.rgb : '';
      const rgb = raw.replace(/[^0-9a-f]/gi, '');
      const n = Math.min(1024, Math.floor(rgb.length / 6));
      cv.classList.toggle('is-empty', !n);
      if (!n) return;
      if (cv.width !== n) cv.width = n;
      cv.height = 1;
      const ctx = cv.getContext('2d');
      const img = ctx.createImageData(n, 1);
      for (let i = 0; i < n; i++) {
        img.data[i * 4] = parseInt(rgb.substr(i * 6, 2), 16);
        img.data[i * 4 + 1] = parseInt(rgb.substr(i * 6 + 2, 2), 16);
        img.data[i * 4 + 2] = parseInt(rgb.substr(i * 6 + 4, 2), 16);
        img.data[i * 4 + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
    }
    function drawStrip(id) {
      const V = views.get(id);
      if (V && V.strip) paintStrip(V.strip, previews[id]);
    }

    // ---------------------------------------------------------- history + change
    let hist = [], hi = -1;                                // {s: the graph, pins: codeSigs then}
    function snapshot() { return JSON.stringify(graphJSON()); }
    function moment() { return { s: snapshot(), pins: new Map(codeSigs) }; }
    function pushHistory() {
      syncCode();
      const s = moment();
      if (hist[hi] && hist[hi].s === s.s) return;
      hist = hist.slice(0, hi + 1);
      hist.push(s);
      if (hist.length > 200) hist.shift();
      hi = hist.length - 1;
      updateToolbar();
    }
    function resetHistory() { hist = [moment()]; hi = 0; updateToolbar(); }
    function restore(m) {
      codeTyping = null; clearTimeout(codeTimer);
      codeSigs = new Map(m.pins);
      load(JSON.parse(m.s));
      renderPanel();
      emitChange();
      updateToolbar();
    }
    // a running drag holds references to nodes that restore() replaces: end it first (it puts things back)
    function undo() { if (codeEd) codeEd.box.flush(); cancelGesture(); closeMenu(); if (hi > 0) { hi--; restore(hist[hi]); } }
    function redo() { cancelGesture(); closeMenu(); if (hi < hist.length - 1) { hi++; restore(hist[hi]); } }
    function emitChange() {
      if (onChange) { try { onChange(graphJSON()); } catch (err) { console.error(err); } }
      schedulePreviews();
    }
    function commit() {
      refresh();
      renderPanel();
      pushHistory();
      emitChange();
    }
    function updateToolbar() {
      undoBtn.disabled = hi <= 0;
      redoBtn.disabled = hi >= hist.length - 1;
      delBtn.disabled = !selLink && !selC.size && ![...sel].some((id) => byId.get(id) && byId.get(id).type !== 'output');
    }

    // ---------------------------------------------------------- selection
    function renderSelection(skipPanel) {
      for (const [id, V] of views) V.el.classList.toggle('is-sel', sel.has(id));
      for (const [id, C] of cviews) C.el.classList.toggle('is-sel', selC.has(id));
      for (const [k, w] of wires) {
        w.g.classList.toggle('is-hot', !!w.link && (sel.has(w.link.from[0]) || sel.has(w.link.to[0])));
        w.g.classList.toggle('is-sel', selLink === k);
      }
      updateToolbar();
      if (!skipPanel) renderPanel();
    }
    function selectOnly(id) { sel = new Set(id ? [id] : []); selLink = null; selC = new Set(); renderSelection(); }

    // ---------------------------------------------------------- toast + tip
    let toastTimer = 0;
    function toast(msg, ms) {
      if (!msg) return;
      toastEl.textContent = msg;
      toastEl.classList.add('is-on');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toastEl.classList.remove('is-on'), ms || 2400);
    }
    function showTip(cx, cy, text, ok) {
      if (!text) { tip.hidden = true; return; }
      const r = canvas.getBoundingClientRect();
      tip.hidden = false;
      tip.textContent = text;
      tip.classList.toggle('is-ok', !!ok);
      tip.style.left = (cx - r.left + 16) + 'px';
      tip.style.top = (cy - r.top + 18) + 'px';
    }

    // ---------------------------------------------------------- gestures
    let gesture = null, pinch = null, spaceDown = false;
    const touches = new Map();
    const lastMouse = { x: 0, y: 0, inside: false };
    const CONTROL = 'input, select, textarea, button, label, .ge-num, a';

    function begin(e, g) {
      Object.assign(g, { pid: e.pointerId, sx: e.clientX, sy: e.clientY, lx: e.clientX, ly: e.clientY, moved: false, touch: e.pointerType === 'touch' });
      gesture = g;
      try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      return g;
    }
    function cancelGesture() {
      const g = gesture;
      gesture = null;
      if (g && g.cancel) g.cancel();
    }

    function onDown(e) {
      if (destroyed) return;
      if (e.pointerType === 'touch') {
        touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (touches.size === 2) {
          if (gesture && gesture.touch) cancelGesture();
          if (!gesture) startPinch();
          return;
        }
        if (touches.size > 2) return;
      }
      // a mouse press while a mouse gesture is still open means its release got lost (let go outside the
      // window, alt-tab mid-drag): finish that one first, or the new box would start at the old press
      if (gesture && !gesture.touch && e.pointerType !== 'touch') endGesture(e);
      if (gesture) return;
      const tg = e.target;
      if (tg.closest('.ge-toolbar, .ge-zoom, .ge-tb-panel')) return;
      const nodeEl = tg.closest('.ge-node');
      if (tg.closest(CONTROL)) {
        if (nodeEl && e.button === 0 && !sel.has(nodeEl.dataset.id)) selectOnly(nodeEl.dataset.id);
        return;
      }
      const pin = tg.closest('.ge-pin'), hit = tg.closest('.ge-hit');
      const cEl = tg.closest('.ge-comment-head, .ge-comment-resize');
      if (e.button === 1 || e.button === 2) {
        e.preventDefault();
        // right-drag pans; a right-click without moving opens the menu for whatever is under the pointer
        let ctx = null;
        if (e.button === 2) {
          if (pin) ctx = { kind: 'pin', id: pin.dataset.node, dir: pin.dataset.dir, pin: pin.dataset.pin };
          else if (nodeEl) ctx = { kind: 'node', id: nodeEl.dataset.id };
          else if (hit) ctx = { kind: 'wire', key: hit._geLink };
          else if (cEl) ctx = { kind: 'comment', id: cEl.closest('.ge-comment').dataset.id };
          else ctx = { kind: 'canvas' };
        }
        startPan(e, ctx);
        return;
      }
      if (e.button !== 0) return;
      if (spaceDown) { e.preventDefault(); startPan(e, null); return; }
      if (pin) {
        e.preventDefault();
        if (e.altKey) breakPin(pin.dataset.node, pin.dataset.dir, pin.dataset.pin);
        else startWire(e, pin);
        return;
      }
      if (hit) {
        e.preventDefault();
        const w = wires.get(hit._geLink);
        if (!w) return;
        if (e.altKey) { links = links.filter((l) => l !== w.link); selLink = null; commit(); }
        else { sel = new Set(); selC = new Set(); selLink = hit._geLink; renderSelection(); }
        return;
      }
      if (nodeEl) { e.preventDefault(); startNodeDrag(e, nodeEl.dataset.id); return; }
      if (cEl) {
        e.preventDefault();
        const id = cEl.closest('.ge-comment').dataset.id;
        if (cEl.classList.contains('ge-comment-resize')) startCommentResize(e, id); else startCommentDrag(e, id);
        return;
      }
      e.preventDefault();
      const hk = heldDef();
      if (hk && e.pointerType !== 'touch') {           // Unreal: hold M and click = a Multiply right here
        const p = toWorld(e.clientX, e.clientY);
        placeNode(hk, { x: p.x, y: p.y }, null, null, true);
        return;
      }
      if (e.pointerType === 'touch') startTouchPan(e);
      else startBox(e);
    }

    function startPan(e, ctx) {
      canvas.classList.add('is-panning');
      begin(e, {
        kind: 'pan',
        move(ev) {
          if (!gesture.moved) return;
          view.x += ev.clientX - gesture.lx; view.y += ev.clientY - gesture.ly;
          autoFrame = false;
          applyView();
        },
        up(ev, g) {
          canvas.classList.remove('is-panning');
          if (!g.moved && ctx) contextMenu(ev.clientX, ev.clientY, ctx);
        },
        cancel() { canvas.classList.remove('is-panning'); },
      });
    }
    function startTouchPan(e) {
      let timer = setTimeout(() => {
        timer = 0;
        if (gesture && !gesture.moved) { const g = gesture; gesture = null; openPalette(g.sx, g.sy, null); }
      }, 550);
      begin(e, {
        move(ev) {
          if (!gesture.moved) return;
          if (timer) { clearTimeout(timer); timer = 0; }
          view.x += ev.clientX - gesture.lx; view.y += ev.clientY - gesture.ly;
          autoFrame = false;
          applyView();
        },
        up(ev, g) {
          if (timer) { clearTimeout(timer); timer = 0; }
          if (!g.moved && (sel.size || selLink || selC.size)) { sel = new Set(); selLink = null; selC = new Set(); renderSelection(); }
        },
        cancel() { if (timer) clearTimeout(timer); },
      });
    }
    function startPinch() {
      const [a, b] = [...touches.values()];
      const r = canvas.getBoundingClientRect();
      const mid = { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top };
      pinch = { d0: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), z0: view.z, wx: (mid.x - view.x) / view.z, wy: (mid.y - view.y) / view.z };
    }
    function pinchMove() {
      const pts = [...touches.values()];
      if (pts.length < 2) return;
      const [a, b] = pts;
      const r = canvas.getBoundingClientRect();
      const mid = { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top };
      const z = clamp(pinch.z0 * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d0, ZMIN, ZMAX);
      view = { z, x: mid.x - pinch.wx * z, y: mid.y - pinch.wy * z };
      autoFrame = false;
      applyView();
    }

    function startNodeDrag(e, id) {
      const additive = e.shiftKey, toggle = e.ctrlKey || e.metaKey;
      const was = sel.has(id);
      selLink = null;
      if (!additive && !toggle && !was) selC = new Set();
      if (toggle) { if (was) sel.delete(id); else sel.add(id); renderSelection(); if (!sel.has(id)) return; }
      else if (additive) { sel.add(id); renderSelection(); }
      else if (!was) { sel = new Set([id]); renderSelection(); }
      const start = [...sel].filter((i) => byId.has(i)).map((i) => [byId.get(i), byId.get(i).x, byId.get(i).y]);
      begin(e, {
        move(ev, g) {
          if (!g.moved) return;
          if (!canvas.classList.contains('is-dragging')) canvas.classList.add('is-dragging');
          const dx = (ev.clientX - g.sx) / view.z, dy = (ev.clientY - g.sy) / view.z;
          for (const [n, x, y] of start) { n.x = snap(x + dx); n.y = snap(y + dy); place(n); }
          drawWires();
        },
        up(ev, g) {
          canvas.classList.remove('is-dragging');
          if (g.moved) { pushHistory(); emitChange(); }
          else if (was && !additive && !toggle && sel.size > 1) { sel = new Set([id]); renderSelection(); }
        },
        cancel() {
          canvas.classList.remove('is-dragging');
          for (const [n, x, y] of start) { n.x = x; n.y = y; place(n); }
          drawWires();
        },
      });
    }

    function startBox(e) {
      const additive = e.shiftKey, sub = e.ctrlKey || e.metaKey;
      const base = new Set(sel);
      const r = canvas.getBoundingClientRect();
      begin(e, {
        move(ev, g) {
          if (!g.moved) return;
          const x0 = Math.min(g.sx, ev.clientX) - r.left, y0 = Math.min(g.sy, ev.clientY) - r.top;
          const x1 = Math.max(g.sx, ev.clientX) - r.left, y1 = Math.max(g.sy, ev.clientY) - r.top;
          box.hidden = false;
          Object.assign(box.style, { left: x0 + 'px', top: y0 + 'px', width: (x1 - x0) + 'px', height: (y1 - y0) + 'px' });
          const wx0 = (x0 - view.x) / view.z, wy0 = (y0 - view.y) / view.z, wx1 = (x1 - view.x) / view.z, wy1 = (y1 - view.y) / view.z;
          const hits = new Set();
          for (const n of nodes) {
            const V = views.get(n.id);
            if (n.x < wx1 && n.x + V.w > wx0 && n.y < wy1 && n.y + V.h > wy0) hits.add(n.id);
          }
          if (additive) sel = new Set([...base, ...hits]);
          else if (sub) sel = new Set([...base].filter((i) => !hits.has(i)));
          else { sel = hits; selC = new Set(); }
          selLink = null;
          renderSelection(true);
        },
        up(ev, g) {
          box.hidden = true;
          if (!g.moved && !additive && !sub) { sel = new Set(); selLink = null; selC = new Set(); }
          renderSelection();
        },
        cancel() { box.hidden = true; renderSelection(); },
      });
    }

    function breakPin(id, dir, pin) {
      const before = links.length;
      links = links.filter((l) => !(dir === 'in' ? l.to[0] === id && l.to[1] === pin : l.from[0] === id && l.from[1] === pin));
      if (links.length !== before) { selLink = null; commit(); }
    }

    // ---- wiring
    // w = {from: [id, pin]}  -> dragging out of an output, looking for an input
    // w = {targets: [[id, pin], ...]} -> dragging back from input(s), looking for an output
    function evalTarget(w, id, pin) {
      if (w.from) return Object.assign({ id, pin }, canConnect(w.from, [id, pin]));
      for (const tgt of w.targets) {
        const r = canConnect([id, pin], tgt);
        if (!r.ok) return Object.assign({ id, pin }, r);
      }
      return { ok: true, id, pin };
    }
    function screenOf(id, dir, pin) {
      const p = pinWorld(id, dir, pin);
      if (!p) return null;
      const r = canvas.getBoundingClientRect();
      return { x: r.left + view.x + p.x * view.z, y: r.top + view.y + p.y * view.z };
    }
    function findTarget(cx, cy, w) {
      const want = w.from ? 'in' : 'out';
      const el = document.elementFromPoint(cx, cy);
      if (!el || !canvas.contains(el)) return null;
      let pe = el.closest('.ge-pin');
      if (!pe || pe.dataset.dir !== want) {
        const row = el.closest(want === 'in' ? '.ge-in' : '.ge-out');
        pe = row ? row.querySelector('.ge-pin') : null;
      }
      if (!pe) {   // nearest pin within reach
        let best = null, bd = 18;
        for (const n of nodes) {
          const d = pinsOf(n);
          for (const p of want === 'in' ? d.inputs : d.outputs) {
            const s = screenOf(n.id, want, p.name);
            const dd = s ? Math.hypot(s.x - cx, s.y - cy) : Infinity;
            if (dd < bd) { bd = dd; best = views.get(n.id).pins.get(pk(want, p.name)); }
          }
        }
        pe = best;
      }
      if (pe && pe.dataset.dir === want) return evalTarget(w, pe.dataset.node, pe.dataset.pin);
      const nodeEl = el.closest('.ge-node');
      if (nodeEl) {   // dropped on a node body: first pin that fits, free inputs first
        const n = byId.get(nodeEl.dataset.id), d = pinsOf(n), full = defs.get(n.type);
        let list = want === 'in' ? d.inputs.slice() : d.outputs.slice();
        if (want === 'in') list.sort((a, b) => (linkInto(n.id, a.name) ? 1 : 0) - (linkInto(n.id, b.name) ? 1 : 0));
        let firstBad = null;
        for (const p of list) {
          if (want === 'in' && linkInto(n.id, p.name)) break;     // free pins first
          const r = evalTarget(w, n.id, p.name);
          if (r.ok) return r;
          if (!firstBad) firstBad = r;
        }
        // every pin taken on a variadic node: dropping on it adds a pin
        if (want === 'in' && w.from && full && full.variadic && d.inputs.length < full.variadic.max) {
          const r = evalTarget(w, n.id, full.inputs[d.inputs.length].name);
          if (r.ok) return Object.assign(r, { grow: true });
        }
        for (const p of list) {
          if (want !== 'in' || !linkInto(n.id, p.name)) continue;
          const r = evalTarget(w, n.id, p.name);
          if (r.ok) return r;
          if (!firstBad) firstBad = r;
        }
        return firstBad || { ok: false, reason: '' };
      }
      return null;
    }
    function drawTemp(w, p, hit) {
      tempLayer.textContent = '';
      const R = resolver(null);
      const end = (hit && hit.ok && pinWorld(hit.id, w.from ? 'in' : 'out', hit.pin)) || p;
      const pairs = [];
      if (w.from) pairs.push([pinWorld(w.from[0], 'out', w.from[1]), end, R.outType(w.from[0], w.from[1])]);
      else for (const tg of w.targets) pairs.push([end, pinWorld(tg[0], 'in', tg[1]), hit && hit.ok ? R.outType(hit.id, hit.pin) : null]);
      for (const [a, b, tp] of pairs) {
        if (!a || !b) continue;
        const path = svg('path', { class: 'ge-wire ge-wire-temp' + (hit && !hit.ok ? ' is-bad' : '') + (hit && hit.ok ? ' is-ok' : ''), d: curve(a, b) });
        path.style.setProperty('--w', tp ? typeColor(tp) : 'var(--text)');
        tempLayer.append(path);
      }
    }
    function markCandidates(w) {
      const want = w.from ? 'in' : 'out';
      root.classList.add('is-wiring');
      for (const n of nodes) {
        const V = views.get(n.id);
        for (const [k, pe] of V.pins) {
          const dir = pe.dataset.dir;
          const ok = dir === want && evalTarget(w, n.id, pe.dataset.pin).ok;
          pe.classList.toggle('is-yes', ok);
          pe.classList.toggle('is-no', !ok);
          void k;
        }
      }
    }
    function unmark() {
      root.classList.remove('is-wiring');
      for (const pe of nodeLayer.querySelectorAll('.ge-pin.is-yes, .ge-pin.is-no, .ge-pin.is-target')) pe.classList.remove('is-yes', 'is-no', 'is-target');
    }
    function startWire(e, pe) {
      const id = pe.dataset.node, dir = pe.dataset.dir, pin = pe.dataset.pin;
      let w = null, removed = [];
      if (e.ctrlKey || e.metaKey) {        // Unreal: Ctrl-drag moves existing links
        if (dir === 'in') { const l = linkInto(id, pin); if (l) { removed = [l]; w = { from: l.from }; } }
        else {
          const ls = links.filter((l) => l.from[0] === id && l.from[1] === pin);
          if (ls.length) { removed = ls; w = { targets: ls.map((l) => l.to) }; }
        }
        if (removed.length) { links = links.filter((l) => !removed.includes(l)); refreshTypes(); drawWires(); }
      }
      if (!w) w = dir === 'out' ? { from: [id, pin] } : { targets: [[id, pin]] };
      markCandidates(w);
      pe.classList.add('is-target');
      let lastTarget = null;
      const restoreRemoved = () => { if (removed.length) { links.push(...removed); removed = []; refresh(); } };
      const finish = () => { tempLayer.textContent = ''; tip.hidden = true; unmark(); if (lastTarget) lastTarget.classList.remove('is-target'); };
      begin(e, {
        kind: 'wire',
        move(ev) {
          const hit = findTarget(ev.clientX, ev.clientY, w);
          const tpe = hit && hit.ok ? views.get(hit.id).pins.get(pk(w.from ? 'in' : 'out', hit.pin)) : null;
          if (tpe !== lastTarget) { if (lastTarget) lastTarget.classList.remove('is-target'); if (tpe) tpe.classList.add('is-target'); lastTarget = tpe; }
          drawTemp(w, toWorld(ev.clientX, ev.clientY), hit);
          const hk = !hit && heldDef();
          if (hit && hit.grow) showTip(ev.clientX, ev.clientY, t('adds_pin'), true);
          else if (hk && fitPin(hk, w.from ? { from: w.from } : { to: w.targets[0] }).ok) showTip(ev.clientX, ev.clientY, t('spawn_tip', { title: hk.title }), true);
          else showTip(ev.clientX, ev.clientY, hit && !hit.ok ? hit.reason : '', false);
        },
        up(ev, g, cancelled) {
          const hit = cancelled ? null : findTarget(ev.clientX, ev.clientY, w);
          finish();
          if (cancelled || !g.moved) { restoreRemoved(); return; }
          if (hit && hit.ok) {
            if (hit.grow) applyPins(hit.id, pinsOf(byId.get(hit.id)).inputs.length + 1);
            if (w.from) connect(w.from, [hit.id, hit.pin]);
            else for (const tg of w.targets) connect([hit.id, hit.pin], tg);
            selLink = null;
            commit();
          } else if (hit) {
            restoreRemoved();
            toast(hit.reason);
          } else if (removed.length) {
            commit();                       // dragged off into nothing: those links are broken
          } else {
            const el = document.elementFromPoint(ev.clientX, ev.clientY);
            if (el && canvas.contains(el) && !el.closest('.ge-toolbar')) {
              const pending = w.from ? { from: w.from } : { to: w.targets[0] };
              const hk = heldDef(), fit = hk && fitPin(hk, pending);
              if (fit && fit.ok) placeNode(hk, toWorld(ev.clientX, ev.clientY), pending, fit.pin, true);   // held key: place + wire
              else openPalette(ev.clientX, ev.clientY, pending);
            }
          }
        },
        cancel() { finish(); restoreRemoved(); },
      });
      drawTemp(w, toWorld(e.clientX, e.clientY), null);
    }

    function onMove(e) {
      if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch) { pinchMove(); return; }
      const g = gesture;
      if (!g || e.pointerId !== g.pid) return;
      if (e.pointerType === 'mouse' && e.buttons === 0) { endGesture(e); return; }   // released where we didn't hear it
      if (!g.moved && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) > (g.touch ? 8 : 4)) g.moved = true;
      if (g.move) g.move(e, g);
      g.lx = e.clientX; g.ly = e.clientY;
    }
    function onUp(e) {
      touches.delete(e.pointerId);
      if (pinch) { if (touches.size < 2) pinch = null; return; }
      const g = gesture;
      if (!g || e.pointerId !== g.pid) return;
      gesture = null;
      if (g.up) g.up(e, g, e.type === 'pointercancel');
    }
    // a gesture whose release we never saw: wires and pans are dropped (no surprise link or menu at a
    // stale spot), box selects and node moves end as they are
    function endGesture(e) {
      const g = gesture;
      if (!g) return;
      gesture = null;
      try { canvas.releasePointerCapture(g.pid); } catch { /* ignore */ }
      if (g.kind === 'wire' || g.kind === 'pan') { if (g.cancel) g.cancel(); }
      else if (g.up) g.up(e, g, false);
    }
    function onWheel(e) {
      if (e.target.closest('.ge-palette')) return;
      e.preventDefault();
      const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
      zoomAt(e.clientX, e.clientY, view.z * Math.exp(-clamp(dy, -200, 200) * (e.ctrlKey ? 0.01 : 0.0018)));
    }

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', (e) => {
      lastMouse.x = e.clientX; lastMouse.y = e.clientY; lastMouse.inside = true;
      const hk = heldDef();
      if (hk && !gesture) showTip(e.clientX, e.clientY, t('spawn_tip', { title: hk.title }), true);
    });
    canvas.addEventListener('pointerleave', () => { lastMouse.inside = false; });
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    // a video or image dropped on the canvas: a new Video / Image node with it (on one: into that node)
    const hasFiles = (e) => !!(e.dataTransfer && [...e.dataTransfer.types].includes('Files'));
    canvas.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = canUpload && mediaList ? 'copy' : 'none'; } });
    canvas.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      const f = e.dataTransfer.files[0], d = [...defs.values()].find((x) => x.params.some((p) => p.type === 'media'));
      if (!f || !d || !canUpload || !mediaList) { if (mediaNote) toast(mediaNote); return; }
      const no = refused(f);
      if (no) { toast(no, 6000); return; }
      if (e.dataTransfer.files.length > 1) toast(t('media_one', { name: f.name }), 4000);
      const over = e.target.closest && e.target.closest('.ge-node');
      let n = over && nodes.find((x) => x.type === d.type && views.get(x.id) && views.get(x.id).el === over);
      if (!n) { const wp = toWorld(e.clientX, e.clientY); n = placeNode(d, wp, null, null, true); }
      const out = outputNode();
      if (n && out && !linkInto(out.id, 'color') && connect([n.id, d.outputs[0].name], [out.id, 'color']).ok) commit();
      else if (n && !links.some((l) => l.from[0] === n.id)) toast(t('media_wire'), 4000);
      if (n) sendMedia(n.id, d.params.find((p) => p.type === 'media').name, f);
    });
    canvas.addEventListener('dblclick', (e) => {
      // pointer capture (from the drag gesture) retargets the event to the canvas: look at what's really there
      const tg = document.elementFromPoint(e.clientX, e.clientY) || e.target;
      if (!canvas.contains(tg)) return;
      if (tg.closest('.ge-head')) { const id = tg.closest('.ge-node').dataset.id; selectOnly(id); frame(true); return; }
      const hit = tg.closest('.ge-hit');
      if (hit) { insertReroute(hit._geLink, toWorld(e.clientX, e.clientY)); return; }
      const ch = tg.closest('.ge-comment-head');
      if (ch) editCommentText(ch.closest('.ge-comment').dataset.id);
    });
    zoomBtn.addEventListener('click', () => {
      const r = canvas.getBoundingClientRect();
      zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1);
    });
    root.addEventListener('pointerdown', (e) => {
      if (!e.target.closest(CONTROL) && !pal.contains(e.target)) root.focus({ preventScroll: true });
    });
    const onDocDown = (e) => {
      if (!pal.hidden && !pal.contains(e.target)) closePalette();
      if (!menu.hidden && !menu.contains(e.target)) closeMenu();
    };
    document.addEventListener('pointerdown', onDocDown, true);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);

    // ---------------------------------------------------------- editing commands
    function addNode(type, x, y, params) {
      if (nodes.length >= MAX_NODES) { toast(t('too_many_nodes', { n: MAX_NODES })); return null; }
      const n = { id: freeId(), type, x: snap(x), y: snap(y), params: params ? clone(params) : {} };
      nodes.push(n); byId.set(n.id, n);
      addView(n);
      return n;
    }
    function deleteSelection(noCommit) {
      if (selLink) {
        links = links.filter((l) => linkKey(l) !== selLink);
        selLink = null;
        commit();
        return;
      }
      const ids = new Set([...sel].filter((id) => byId.get(id) && byId.get(id).type !== 'output'));
      if ([...sel].some((id) => byId.get(id) && byId.get(id).type === 'output')) toast(t('output_stays'));
      const hadC = selC.size > 0;
      if (hadC) { comments = comments.filter((c) => !selC.has(c.id)); selC = new Set(); }
      if (!ids.size) { if (hadC && !noCommit) commit(); return; }
      nodes = nodes.filter((n) => !ids.has(n.id));
      links = links.filter((l) => !ids.has(l.from[0]) && !ids.has(l.to[0]));
      for (const id of ids) { byId.delete(id); removeView(id); errors.delete(id); }
      sel = new Set([...sel].filter((id) => byId.has(id)));
      if (!noCommit) commit();
    }
    // Ctrl+Delete: remove the selection but keep the flow, like Unreal: whatever fed a node's first
    // input now feeds everything its first output fed (where the types allow it).
    function bypassSelection() {
      const ids = [...sel].filter((id) => byId.get(id) && byId.get(id).type !== 'output');
      if (!ids.length) return;
      const rewires = [];
      for (const id of ids) {
        const inL = links.find((l) => l.to[0] === id && !ids.includes(l.from[0]));
        if (!inL) continue;
        const outs = links.filter((l) => l.from[0] === id && !ids.includes(l.to[0]));
        for (const o of outs) rewires.push({ from: [...inL.from], to: [...o.to] });
      }
      deleteSelection(true);
      for (const r of rewires) if (!linkInto(r.to[0], r.to[1])) connect(r.from, r.to);
      commit();
    }
    // the clip carries the Output's settings and the links into it when the Output is part of the selection
    function copySelection() {
      const ids = new Set([...sel].filter((id) => byId.get(id) && byId.get(id).type !== 'output'));
      if (!ids.size) return null;
      const clip = {
        roomLightsGraphClip: 1,
        nodes: nodes.filter((n) => ids.has(n.id)).map((n) => ({ id: n.id, type: n.type, x: n.x, y: n.y, params: clone(n.params) })),
        links: links.filter((l) => ids.has(l.from[0]) && ids.has(l.to[0])).map((l) => ({ from: [...l.from], to: [...l.to] })),
      };
      const o = outputNode();
      if (o && sel.has(o.id)) {
        clip.output = { params: clone(o.params),
          links: links.filter((l) => l.to[0] === o.id && ids.has(l.from[0])).map((l) => ({ from: [...l.from], pin: l.to[1] })) };
      }
      sharedClip = clip;
      return clip;
    }
    function outputIsDefault(o) {
      const d = pinsOf(o);
      return d.params.every((p) => o.params[p.name] === undefined || JSON.stringify(o.params[p.name]) === JSON.stringify(p.default));
    }
    function pasteClip(clip, at) {
      if (!clip || !Array.isArray(clip.nodes) || !clip.nodes.length) return;
      const list = clip.nodes.filter((n) => n && n.type && n.type !== 'output');
      if (!list.length) return;
      if (nodes.length + list.length > MAX_NODES) { toast(t('too_many_nodes', { n: MAX_NODES })); return; }
      const x0 = Math.min(...list.map((n) => num(n.x, 0))), y0 = Math.min(...list.map((n) => num(n.y, 0)));
      const dx = at ? at.x - x0 : 32, dy = at ? at.y - y0 : 32;
      const map = new Map(), fresh = [];
      for (const c of list) {
        const n = addNode(String(c.type), num(c.x, 0) + dx, num(c.y, 0) + dy, c.params && typeof c.params === 'object' ? c.params : {});
        if (!n) break;
        map.set(String(c.id), n.id); fresh.push(n.id);
      }
      for (const l of Array.isArray(clip.links) ? clip.links : []) {
        if (!l || !Array.isArray(l.from) || !Array.isArray(l.to)) continue;
        const a = map.get(String(l.from[0])), b = map.get(String(l.to[0]));
        if (a && b && links.length < MAX_LINKS && !linkInto(b, String(l.to[1]))) links.push({ from: [a, String(l.from[1])], to: [b, String(l.to[1])] });
      }
      const o = outputNode(), co = clip.output;
      if (o && co && typeof co === 'object') {
        for (const l of Array.isArray(co.links) ? co.links : []) {      // wire into Output only where its pin is free
          const a = l && Array.isArray(l.from) && map.get(String(l.from[0]));
          if (a && !linkInto(o.id, String(l.pin))) connect([a, String(l.from[1])], [o.id, String(l.pin)]);
        }
        const cp = co.params && typeof co.params === 'object' ? co.params : null;
        if (cp && outputIsDefault(o) && JSON.stringify(cp) !== JSON.stringify(o.params)) {
          const d = pinsOf(o);
          for (const p of d.params) if (cp[p.name] !== undefined) o.params[p.name] = clone(cp[p.name]);
          if (!outputIsDefault(o)) toast(t('took_output'));
        }
      }
      sel = new Set(fresh); selLink = null; selC = new Set();
      commit();
    }
    function pastePos() {
      if (lastMouse.inside) { const p = toWorld(lastMouse.x, lastMouse.y); return { x: p.x - 20, y: p.y - 14 }; }
      return null;
    }
    function duplicate() {
      const clip = copySelection.call(null);
      if (!clip) return;
      pasteClip(clip, null);
    }

    // ---- placing nodes (palette, hold-key + click, hold-key + wire release)
    function recordRecent(type) {
      try {
        const old = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
        const list = [type].concat(Array.isArray(old) ? old.filter((x) => x !== type && typeof x === 'string') : []).slice(0, 8);
        localStorage.setItem(RECENT_KEY, JSON.stringify(list));
      } catch { /* private mode */ }
    }
    function recentTypes() {
      try { const l = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); return Array.isArray(l) ? l.filter((x) => defs.has(x) && x !== 'output').slice(0, 8) : []; } catch { return []; }
    }
    // place def d at world point wp; pending {from}|{to} + pin = wire it to the dragged pin. atCursor: the
    // node's corner goes at the pointer (hold-key click) rather than the palette's spot.
    function placeNode(d, wp, pending, pin, atCursor) {
      const n = addNode(d.type, wp.x, wp.y);
      if (!n) return null;
      if (pending && pending.insert && pin) {               // spliced into an existing wire
        const V = views.get(n.id);
        n.x = snap(wp.x - V.w / 2); n.y = snap(wp.y - 20); place(n);
        const old = links.find((l) => l.from[0] === pending.from[0] && l.from[1] === pending.from[1] && l.to[0] === pending.to[0] && l.to[1] === pending.to[1]);
        if (old) links = links.filter((l) => l !== old);
        connect(pending.from, [n.id, pin.in]);
        connect([n.id, pin.out], pending.to);
      } else if (pending && pin) {
        const V = views.get(n.id);
        if (pending.from) {
          const pp = V.pos.get(pk('in', pin));
          n.x = snap(wp.x + 40); n.y = snap(wp.y - (pp ? pp.y : 20));
          place(n);
          connect(pending.from, [n.id, pin]);
        } else {
          const pp = V.pos.get(pk('out', pin));
          n.x = snap(wp.x - V.w - 40); n.y = snap(wp.y - (pp ? pp.y : 20));
          place(n);
          connect([n.id, pin], pending.to);
        }
      } else if (atCursor) {
        const V = views.get(n.id);
        n.x = snap(wp.x - (V && V.compact ? V.w / 2 : 12)); n.y = snap(wp.y - (V && V.compact ? V.h / 2 : 12)); place(n);
      } else { n.x = snap(wp.x - 16); n.y = snap(wp.y - 12); place(n); }
      settle(n);
      recordRecent(d.type);
      sel = new Set([n.id]); selLink = null; selC = new Set();
      commit();
      return n;
    }
    let heldKey = null;
    const heldDef = () => (heldKey && hotkeys.get(heldKey)) || null;
    function setHeld(k) {
      heldKey = k;
      const d = heldDef();
      canvas.classList.toggle('is-spawn', !!d);
      if (d && lastMouse.inside && !gesture) showTip(lastMouse.x, lastMouse.y, t('spawn_tip', { title: d.title }), true);
      else if (!d && !gesture) tip.hidden = true;
    }

    // ---- reroutes: double-click a wire (or its menu) splits it with a Reroute dot at that point
    function insertReroute(key, wp) {
      const w = wires.get(key), l = w && w.link;
      if (!l || !rerouteDef) return;
      if (links.length >= MAX_LINKS) { toast(t('too_many_links', { n: MAX_LINKS })); return; }
      const n = addNode(rerouteDef.type, wp.x, wp.y);
      if (!n) return;
      const V = views.get(n.id);
      n.x = Math.round(wp.x - V.w / 2); n.y = Math.round(wp.y - V.h / 2); place(n);   // exactly on the wire, not snapped
      const ip = rerouteDef.inputs[0].name, op = rerouteDef.outputs[0].name;
      links = links.filter((x) => x !== l);
      links.push({ from: [...l.from], to: [n.id, ip] }, { from: [n.id, op], to: [...l.to] });
      sel = new Set([n.id]); selLink = null; selC = new Set();
      commit();
    }

    // ---- node commands for the right-click menu
    const selNodes = () => [...sel].map((id) => byId.get(id)).filter(Boolean);
    function breakAll(ids) {
      const set = new Set(ids);
      const before = links.length;
      links = links.filter((l) => !set.has(l.from[0]) && !set.has(l.to[0]));
      if (links.length !== before) { selLink = null; commit(); }
    }
    function canSwap(n) { return pinsOf(n).inputs.length === 2; }
    // swap the links and the a/b values of a two-input node (Subtract, Divide, Power, ...)
    function swapInputs(id) {
      const n = byId.get(id);
      if (!n || !canSwap(n)) return;
      const d = pinsOf(n), [A, B] = d.inputs;
      const la = linkInto(id, A.name), lb = linkInto(id, B.name);
      const R = resolver(null);
      if (la && !compat(R.outType(la.from[0], la.from[1]), B.type)) { toast(t('bad_type', { a: R.outType(la.from[0], la.from[1]), b: B.type })); return; }
      if (lb && !compat(R.outType(lb.from[0], lb.from[1]), A.type)) { toast(t('bad_type', { a: R.outType(lb.from[0], lb.from[1]), b: A.type })); return; }
      if (la) la.to = [id, B.name];
      if (lb) lb.to = [id, A.name];
      const pa = paramOf(d, A.name), pb = paramOf(d, B.name);
      if (pa && pb) {
        const va = n.params[A.name] !== undefined ? n.params[A.name] : pa.default;
        const vb = n.params[B.name] !== undefined ? n.params[B.name] : pb.default;
        n.params[A.name] = clone(vb); n.params[B.name] = clone(va);
        rebuildNode(id);
      }
      commit();
    }
    // Q: line each selected node's first wired input up with the pin feeding it (or, with no input
    // wired, its output with the first pin it feeds)
    function straighten() {
      let list = selNodes();
      if (!list.length && selLink) { const w = wires.get(selLink); if (w) list = [byId.get(w.link.to[0])].filter(Boolean); }
      list.sort((a, b) => a.x - b.x);
      let moved = false;
      for (const n of list) {
        const d = pinsOf(n), V = views.get(n.id);
        if (!V) continue;
        let ny = null;
        const l = d.inputs.map((p) => linkInto(n.id, p.name)).find(Boolean);
        if (l) {
          const src = pinWorld(l.from[0], 'out', l.from[1]), pp = V.pos.get(pk('in', l.to[1]));
          if (src && pp) ny = src.y - pp.y;
        } else {
          const lo = links.find((x) => x.from[0] === n.id);
          const dst = lo && pinWorld(lo.to[0], 'in', lo.to[1]), pp = lo && V.pos.get(pk('out', lo.from[1]));
          if (dst && pp) ny = dst.y - pp.y;
        }
        if (ny != null && Math.round(ny) !== n.y) { n.y = Math.round(ny); place(n); moved = true; }
      }
      if (moved) { drawWires(); pushHistory(); emitChange(); }
    }
    // Shift+W/A/S/D: align the selection's top / left / bottom / right edges
    function align(edge) {
      const list = selNodes();
      if (list.length < 2) return;
      const box = (n) => { const V = views.get(n.id); return { w: V ? V.w : 0, h: V ? V.h : 0 }; };
      if (edge === 'top') { const y = Math.min(...list.map((n) => n.y)); list.forEach((n) => { n.y = y; }); }
      else if (edge === 'left') { const x = Math.min(...list.map((n) => n.x)); list.forEach((n) => { n.x = x; }); }
      else if (edge === 'bottom') { const y = Math.max(...list.map((n) => n.y + box(n).h)); list.forEach((n) => { n.y = Math.round(y - box(n).h); }); }
      else if (edge === 'right') { const x = Math.max(...list.map((n) => n.x + box(n).w)); list.forEach((n) => { n.x = Math.round(x - box(n).w); }); }
      list.forEach(place);
      drawWires(); pushHistory(); emitChange();
    }

    // ---- comments (Unreal comment boxes): graph top level "comments": [{id, x, y, w, h, text, color}]
    const cviews = new Map();       // id -> {el, title, c}
    function drawComments() {
      const seen = new Set();
      for (const c of comments) {
        seen.add(c.id);
        let C = cviews.get(c.id);
        if (!C) {
          const title = h('span', { class: 'ge-comment-title' });
          const el = h('div', { class: 'ge-comment', 'data-id': c.id },
            h('div', { class: 'ge-comment-head' }, title), h('span', { class: 'ge-comment-resize', 'aria-hidden': 'true' }));
          commentLayer.append(el);
          C = { el, title };
          cviews.set(c.id, C);
        }
        C.c = c;
        if (!C.editing) C.title.textContent = c.text || '\u00a0';
        Object.assign(C.el.style, { left: c.x + 'px', top: c.y + 'px', width: c.w + 'px', height: c.h + 'px' });
        C.el.style.setProperty('--cc', c.color);
        C.el.classList.toggle('is-sel', selC.has(c.id));
      }
      for (const [id, C] of cviews) if (!seen.has(id)) { C.el.remove(); cviews.delete(id); }
    }
    function freeCommentId() { let k = comments.length + 1, id; do { id = 'c' + k++; } while (comments.some((c) => c.id === id)); return id; }
    function createComment() {
      if (comments.length >= MAX_COMMENTS) return;
      const list = selNodes();
      let c;
      if (list.length) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const n of list) { const V = views.get(n.id); x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x + (V ? V.w : 180)); y1 = Math.max(y1, n.y + (V ? V.h : 80)); }
        c = { x: x0 - 24, y: y0 - 56, w: x1 - x0 + 48, h: y1 - y0 + 80 };
      } else {
        const r = canvas.getBoundingClientRect();
        const p = lastMouse.inside ? toWorld(lastMouse.x, lastMouse.y) : toWorld(r.left + r.width / 2 - 160, r.top + r.height / 2 - 100);
        c = { x: snap(p.x), y: snap(p.y), w: 320, h: 200 };
      }
      const prev = comments.length ? comments[comments.length - 1].color : null;
      Object.assign(c, { id: freeCommentId(), text: t('comment_default'), color: COMMENT_COLORS[prev ? (COMMENT_COLORS.indexOf(prev) + 1) % COMMENT_COLORS.length : 0] });
      comments.push(c);
      selC = new Set([c.id]); sel = new Set(); selLink = null;
      commit();
      editCommentText(c.id);
    }
    const nodeBox = (n) => { const V = views.get(n.id); return { x0: n.x, y0: n.y, x1: n.x + (V ? V.w : 0), y1: n.y + (V ? V.h : 0) }; };
    function nodesInside(c) {
      return nodes.filter((n) => { const b = nodeBox(n); return b.x0 >= c.x && b.y0 >= c.y && b.x1 <= c.x + c.w && b.y1 <= c.y + c.h; });
    }
    function startCommentDrag(e, id) {
      const c = comments.find((x) => x.id === id);
      if (!c) return;
      if (e.shiftKey) { if (selC.has(id)) selC.delete(id); else selC.add(id); }
      else if (!selC.has(id)) { selC = new Set([id]); sel = new Set(); }
      selLink = null;
      renderSelection();
      // dragging a title moves the comment and every node inside it (Unreal); Ctrl-drag moves only the box
      const cs = comments.filter((x) => selC.has(x.id));
      const inner = new Set();
      if (!(e.ctrlKey || e.metaKey)) for (const x of cs) for (const n of nodesInside(x)) inner.add(n);
      const start = [...inner].map((n) => [n, n.x, n.y]), cstart = cs.map((x) => [x, x.x, x.y]);
      begin(e, {
        move(ev, g) {
          if (!g.moved) return;
          const dx = snap((ev.clientX - g.sx) / view.z), dy = snap((ev.clientY - g.sy) / view.z);
          for (const [n, x, y] of start) { n.x = x + dx; n.y = y + dy; place(n); }
          for (const [x, x0, y0] of cstart) { x.x = x0 + dx; x.y = y0 + dy; }
          drawComments(); drawWires();
        },
        up(ev, g) { if (g.moved) { pushHistory(); emitChange(); } },
        cancel() {
          for (const [n, x, y] of start) { n.x = x; n.y = y; place(n); }
          for (const [x, x0, y0] of cstart) { x.x = x0; x.y = y0; }
          drawComments(); drawWires();
        },
      });
    }
    function startCommentResize(e, id) {
      const c = comments.find((x) => x.id === id);
      if (!c) return;
      selC = new Set([id]); sel = new Set(); selLink = null; renderSelection();
      const w0 = c.w, h0 = c.h;
      begin(e, {
        move(ev, g) {
          if (!g.moved) return;
          c.w = Math.max(120, snap(w0 + (ev.clientX - g.sx) / view.z));
          c.h = Math.max(64, snap(h0 + (ev.clientY - g.sy) / view.z));
          drawComments();
        },
        up(ev, g) { if (g.moved) { pushHistory(); emitChange(); } },
        cancel() { c.w = w0; c.h = h0; drawComments(); },
      });
    }
    function editCommentText(id) {
      const C = cviews.get(id), c = comments.find((x) => x.id === id);
      if (!C || !c || C.editing) return;
      C.editing = true;
      const inp = h('input', { type: 'text', class: 'ge-comment-edit', maxlength: '80', spellcheck: 'false', 'aria-label': t('comment_text') });
      inp.value = c.text;
      C.title.replaceWith(inp);
      inp.focus({ preventScroll: true }); inp.select();
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        C.editing = false;
        if (inp.isConnected) inp.replaceWith(C.title);
        if (ok && inp.value.trim() !== c.text) { c.text = inp.value.trim().slice(0, 80); commit(); } else drawComments();
        if (!root.contains(document.activeElement) || document.activeElement === document.body) root.focus({ preventScroll: true });
      };
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); finish(true); root.focus({ preventScroll: true }); }
        else if (e.key === 'Escape') { e.preventDefault(); finish(false); root.focus({ preventScroll: true }); }
        e.stopPropagation();
      });
      inp.addEventListener('blur', () => finish(true));
      inp.addEventListener('pointerdown', (e) => e.stopPropagation());
    }
    function setCommentColor(id, color) {
      const c = comments.find((x) => x.id === id);
      if (!c || c.color === color) return;
      c.color = color;
      commit();
    }

    // ---- right-click menu
    function closeMenu() {
      if (menu.hidden) return;
      menu.hidden = true;
      menu.textContent = '';
      if (menu.contains(document.activeElement) || document.activeElement === document.body) root.focus({ preventScroll: true });
    }
    function openMenu(cx, cy, title, items) {
      closePalette();
      menu.textContent = '';
      if (title) menu.append(h('p', { class: 'ge-menu-title', text: title }));
      for (const it of items) {
        if (!it) continue;
        if (it === '-') { if (menu.lastChild && !menu.lastChild.classList.contains('ge-menu-sep') && !menu.lastChild.classList.contains('ge-menu-title')) menu.append(h('hr', { class: 'ge-menu-sep menu-sep' })); continue; }
        if (it.swatches) {
          const row = h('div', { class: 'ge-menu-sw', role: 'group', 'aria-label': it.label });
          for (const col of it.swatches) {
            const b = h('button', { type: 'button', class: 'ge-sw', role: 'menuitemradio', 'aria-checked': String(col === it.value), 'aria-label': col, title: col });
            b.style.setProperty('--cc', col);
            b.addEventListener('click', () => { closeMenu(); it.run(col); });
            row.append(b);
          }
          menu.append(row);
          continue;
        }
        const b = h('button', { type: 'button', class: 'ge-menu-item menu-item' + (it.danger ? ' danger' : ''), role: 'menuitem', disabled: !!it.disabled },
          h('span', { class: 'ge-menu-label', text: it.label }), it.key ? h('kbd', { class: 'ge-menu-key menu-key', text: it.key }) : null);
        b.addEventListener('click', () => { closeMenu(); it.run(); });
        menu.append(b);
      }
      while (menu.lastChild && menu.lastChild.classList.contains('ge-menu-sep')) menu.lastChild.remove();
      menu.hidden = false;
      const rr = root.getBoundingClientRect();
      const W = menu.offsetWidth, H = menu.offsetHeight;
      menu.style.left = clamp(cx - rr.left, 6, Math.max(6, rr.width - W - 6)) + 'px';
      menu.style.top = clamp(cy - rr.top, 6, Math.max(6, rr.height - H - 6)) + 'px';
      const first = menu.querySelector('button:not(:disabled)');
      if (first) first.focus({ preventScroll: true });
    }
    menu.addEventListener('keydown', (e) => {
      const btns = [...menu.querySelectorAll('button:not(:disabled)')];
      const i = btns.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') btns[(i + 1) % btns.length].focus();
      else if (e.key === 'ArrowUp') btns[(i - 1 + btns.length) % btns.length].focus();
      else if (e.key === 'Escape') closeMenu();
      else if (e.key === 'Enter' || e.key === ' ' || e.key === 'Tab') return;
      else { e.stopPropagation(); return; }
      e.preventDefault(); e.stopPropagation();
    });
    menu.addEventListener('contextmenu', (e) => e.preventDefault());

    function contextMenu(cx, cy, ctx) {
      if (ctx.kind === 'canvas') { openPalette(cx, cy, null); return; }
      if (ctx.kind === 'wire') {
        const w = wires.get(ctx.key);
        if (!w) return;
        sel = new Set(); selC = new Set(); selLink = ctx.key; renderSelection();
        openMenu(cx, cy, null, [
          { label: t('break_links'), key: 'Del', run: () => deleteSelection() },
          { label: t('insert_node'), run: () => { const l = w.link; openPalette(cx, cy, { insert: ctx.key, from: [...l.from], to: [...l.to] }); } },
          rerouteDef ? { label: t('insert_reroute'), run: () => insertReroute(ctx.key, toWorld(cx, cy)) } : null,
          { label: t('straighten'), key: 'Q', run: straighten },
        ]);
        return;
      }
      if (ctx.kind === 'comment') {
        const c = comments.find((x) => x.id === ctx.id);
        if (!c) return;
        if (!selC.has(c.id)) { selC = new Set([c.id]); sel = new Set(); selLink = null; renderSelection(); }
        openMenu(cx, cy, c.text || t('comment'), [
          { label: t('comment_rename'), run: () => editCommentText(c.id) },
          { swatches: COMMENT_COLORS, value: c.color, label: t('comment_color'), run: (col) => setCommentColor(c.id, col) },
          { label: t('comment_select'), run: () => { sel = new Set(nodesInside(c).map((n) => n.id)); selC = new Set(); selLink = null; renderSelection(); } },
          '-',
          { label: t('comment_delete'), key: 'Del', danger: true, run: () => { comments = comments.filter((x) => x.id !== c.id); selC.delete(c.id); commit(); } },
        ]);
        return;
      }
      const n = byId.get(ctx.id);
      if (!n) return;
      if (!sel.has(n.id)) { sel = new Set([n.id]); selC = new Set(); selLink = null; renderSelection(); }
      const d = pinsOf(n), full = defs.get(n.type), va = full && full.variadic;
      const many = sel.size > 1;
      const deletable = selNodes().some((m) => m.type !== 'output');
      if (ctx.kind === 'pin') {
        const isIn = ctx.dir === 'in';
        const nl = links.filter((l) => (isIn ? l.to[0] === n.id && l.to[1] === ctx.pin : l.from[0] === n.id && l.from[1] === ctx.pin)).length;
        const p = (isIn ? d.inputs : d.outputs).find((x) => x.name === ctx.pin);
        const idx = isIn ? d.inputs.indexOf(p) : -1;
        openMenu(cx, cy, `${nodeName(n)} · ${p ? label(p) : ctx.pin}`, [
          { label: nl > 1 ? t('break_n_links', { n: nl }) : t('break_links'), key: 'Alt-click', disabled: !nl, run: () => breakPin(n.id, ctx.dir, ctx.pin) },
          va && isIn ? '-' : null,
          va && isIn ? { label: t('remove_pin'), disabled: d.inputs.length <= va.min, run: () => changePins(n.id, d.inputs.length - 1, idx) } : null,
          va && isIn ? { label: t('add_pin'), disabled: d.inputs.length >= va.max, run: () => changePins(n.id, d.inputs.length + 1) } : null,
        ]);
        return;
      }
      const hasLinks = links.some((l) => sel.has(l.from[0]) || sel.has(l.to[0]));
      openMenu(cx, cy, many ? t('n_selected', { n: sel.size }) : nodeName(n), [
        { label: t('duplicate'), key: 'Ctrl+D', disabled: !deletable, run: duplicate },
        { label: t('copy'), key: 'Ctrl+C', disabled: !deletable, run: () => { const clip = copySelection(); if (clip && navigator.clipboard) navigator.clipboard.writeText(JSON.stringify(clip)).catch(() => {}); } },
        { label: t('delete'), key: 'Del', danger: true, disabled: !deletable, run: () => deleteSelection() },
        { label: t('delete_keep'), key: 'Ctrl+Del', danger: true, disabled: !deletable, run: bypassSelection },
        { label: t('break_all'), disabled: !hasLinks, run: () => breakAll([...sel]) },
        '-',
        !many && va ? { label: t('add_pin'), disabled: d.inputs.length >= va.max, run: () => changePins(n.id, d.inputs.length + 1) } : null,
        !many && va ? { label: t('remove_last_pin'), disabled: d.inputs.length <= va.min, run: () => changePins(n.id, d.inputs.length - 1, d.inputs.length - 1) } : null,
        !many && canSwap(n) ? { label: t('swap_inputs'), run: () => swapInputs(n.id) } : null,
        !many && requestPreviews && !(views.get(n.id) || {}).compact ? { label: t(collapsed.has(n.id) ? 'show_preview' : 'hide_preview'), run: () => togglePreview(n.id) } : null,
        '-',
        { label: t('straighten'), key: 'Q', disabled: !hasLinks, run: straighten },
        { label: t('comment_sel'), key: 'C', run: createComment },
      ]);
    }
    function nudge(dx, dy) {
      const list = [...sel].map((id) => byId.get(id)).filter(Boolean);
      if (!list.length) return;
      for (const n of list) { n.x += dx; n.y += dy; place(n); }
      drawWires(); pushHistory(); emitChange();
    }
    function cycle(dir) {
      if (!nodes.length) return;
      const order = nodes.slice().sort((a, b) => a.x - b.x || a.y - b.y);
      const cur = order.findIndex((n) => sel.has(n.id));
      const next = order[(cur < 0 ? (dir > 0 ? 0 : order.length - 1) : (cur + dir + order.length) % order.length)];
      selectOnly(next.id);
      const r = canvas.getBoundingClientRect(), V = views.get(next.id);
      const sx = view.x + next.x * view.z, sy = view.y + next.y * view.z;
      if (sx < 40 || sy < 60 || sx + V.w * view.z > r.width - 40 || sy + V.h * view.z > r.height - 40) {
        animateView({ z: view.z, x: r.width / 2 - (next.x + V.w / 2) * view.z, y: r.height / 2 - (next.y + V.h / 2) * view.z });
      }
    }

    let pasteTimer = 0;
    function onKey(e) {
      if (destroyed || e.defaultPrevented) return;
      const tg = e.target;
      const typing = tg.matches && (tg.matches('input, textarea, select') || tg.isContentEditable);
      if (typing) {
        if (e.key === 'Escape') { tg.blur(); root.focus({ preventScroll: true }); }
        return;
      }
      const inPanel = !!tg.closest('.ge-panel');
      const onButton = tg.matches('button, .ge-num');
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      // hold a node's hotkey (no modifiers) and click the canvas to place it; works during a wire drag too
      if (!mod && !e.altKey && !e.shiftKey && hotkeys.has(k)) {
        if (heldKey !== k) setHeld(k);
        e.preventDefault(); e.stopPropagation();
        return;
      }
      // while dragging, only Esc (cancel) and Space do anything: editing now would pull the model from under the drag
      if (gesture) {
        if (k === 'Escape') cancelGesture();
        else if (k === ' ' && !onButton) { spaceDown = true; canvas.classList.add('is-space'); }
        if (k !== 'Tab') { e.preventDefault(); e.stopPropagation(); }
        return;
      }
      let handled = true;
      if (k === 'Tab' && !mod && !e.altKey && !e.shiftKey && !inPanel && !onButton) {   // Shift+Tab leaves the canvas
        const r = canvas.getBoundingClientRect();
        if (lastMouse.inside) openPalette(lastMouse.x, lastMouse.y, null);
        else openPalette(r.left + r.width / 2 - 160, r.top + r.height / 3, null, true);   // the node goes to the free centre
      } else if ((k === 'Delete' || k === 'Backspace') && !onButton) { if (mod && k === 'Delete') bypassSelection(); else deleteSelection(); }
      else if (mod && k === 'z' && !e.shiftKey) undo();
      else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) redo();
      // let the browser fire copy/cut too, so the JSON reaches the system clipboard (other tabs, other apps)
      else if (mod && k === 'c') { copySelection(); handled = false; }
      else if (mod && k === 'x') { if (copySelection()) setTimeout(() => { if (!destroyed) deleteSelection(); }, 0); handled = false; }
      else if (mod && k === 'v') {
        clearTimeout(pasteTimer);   // the paste event (system clipboard) wins if it arrives
        pasteTimer = setTimeout(() => pasteClip(sharedClip, pastePos()), 80);
        handled = false;
      } else if (mod && k === 'd') duplicate();
      else if (mod && k === 'a') { sel = new Set(nodes.map((n) => n.id)); selC = new Set(comments.map((c) => c.id)); selLink = null; renderSelection(); }
      else if (!mod && !e.altKey && k === 'f') frame(true);
      else if (!mod && !e.altKey && !e.shiftKey && k === 'c' && !inPanel) createComment();
      else if (!mod && !e.altKey && !e.shiftKey && k === 'q' && !inPanel) straighten();
      else if (!mod && !e.altKey && e.shiftKey && !inPanel && ['w', 'a', 's', 'd'].includes(k)) align({ w: 'top', a: 'left', s: 'bottom', d: 'right' }[k]);
      else if (k === 'Home') frame(false);
      else if (k === ' ' && !onButton) { spaceDown = true; canvas.classList.add('is-space'); }
      else if (k === 'Escape') {
        if (sel.size || selLink || selC.size) { sel = new Set(); selLink = null; selC = new Set(); renderSelection(); }
        else if (document.activeElement === root) { const b = toolbar.querySelector('button'); if (b) b.focus(); else handled = false; }   // idle: Tab on from the toolbar
        else handled = false;
      }
      else if (!mod && (k === ']' || k === '[')) cycle(k === ']' ? 1 : -1);
      else if (!inPanel && !onButton && k.startsWith('Arrow') && sel.size) {
        const s = e.shiftKey ? GRID * 4 : GRID;
        nudge(k === 'ArrowLeft' ? -s : k === 'ArrowRight' ? s : 0, k === 'ArrowUp' ? -s : k === 'ArrowDown' ? s : 0);
      } else if (k === 'Enter' && !onButton && sel.size === 1) {
        const f = panel.querySelector('input, select, button, .ge-num');
        if (f) f.focus(); else handled = false;
      } else handled = false;
      if (handled) { e.preventDefault(); e.stopPropagation(); }
    }
    const onKeyUp = (e) => {
      if (e.key === ' ') { spaceDown = false; canvas.classList.remove('is-space'); }
      if (heldKey && e.key.length === 1 && e.key.toLowerCase() === heldKey) setHeld(null);
    };
    const onBlur = () => { spaceDown = false; canvas.classList.remove('is-space'); if (heldKey) setHeld(null); };
    root.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    // the theme changed (light/dark): the canvases that read tokens draw again (pins, wires and nodes are CSS)
    const onTheme = () => {
      if (destroyed) return;
      for (const id of views.keys()) drawStrip(id);
      for (const cv of panel.querySelectorAll('canvas[data-pv]')) paintStrip(cv, previews[cv.dataset.pv]);
    };
    window.addEventListener('themechange', onTheme);
    root.addEventListener('copy', (e) => {
      if (e.target.matches && e.target.matches('input, textarea')) return;
      const clip = copySelection();
      if (clip && e.clipboardData) { e.clipboardData.setData('text/plain', JSON.stringify(clip)); e.preventDefault(); }
    });
    root.addEventListener('cut', (e) => {
      if (e.target.matches && e.target.matches('input, textarea')) return;
      const clip = copySelection();
      if (clip && e.clipboardData) { e.clipboardData.setData('text/plain', JSON.stringify(clip)); e.preventDefault(); }
    });
    root.addEventListener('paste', (e) => {
      if (e.target.matches && e.target.matches('input, textarea')) return;
      clearTimeout(pasteTimer);
      let clip = null;
      try { const j = JSON.parse(e.clipboardData.getData('text/plain')); if (j && j.roomLightsGraphClip) clip = j; } catch { /* not ours */ }
      pasteClip(clip || sharedClip, pastePos());
      e.preventDefault();
    });

    // ---------------------------------------------------------- palette
    const palInput = h('input', { type: 'text', class: 'ge-pal-search', placeholder: t('search_ph'), autocomplete: 'off',
      spellcheck: 'false', role: 'combobox', 'aria-expanded': 'true', 'aria-autocomplete': 'list', 'aria-label': t('search_ph') });
    const palNote = h('p', { class: 'ge-pal-note', hidden: true });
    const palList = h('ul', { class: 'ge-pal-list', role: 'listbox', id: 'ge-pal-' + Math.random().toString(36).slice(2, 8) });
    const palDesc = h('p', { class: 'ge-pal-desc' });
    palInput.setAttribute('aria-controls', palList.id);
    pal.append(palInput, palNote, palList, palDesc);
    let palState = null;

    // the middle of the part of the canvas you can see: clear of the toolbar and of anything docked over it
    // (opts.insets, e.g. the studio's 3D view), so a node from the Add node button lands in view
    function freeCentre() {
      const r = canvas.getBoundingClientRect(), ins = insetsOf(), top = Math.max(ins.top, 56);
      const x0 = r.left + ins.left, x1 = r.right - ins.right, y0 = r.top + top, y1 = r.bottom - ins.bottom;
      const cx = x1 > x0 + 200 ? (x0 + x1) / 2 : r.left + r.width / 2, cy = y1 > y0 + 120 ? (y0 + y1) / 2 : r.top + r.height / 2;
      return toWorld(cx - 80, cy - 40);
    }
    function openPalette(cx, cy, pending, fromButton) {
      cancelGesture();
      const rr = root.getBoundingClientRect();
      const wpt = fromButton ? freeCentre() : toWorld(cx, cy);
      palState = { world: wpt, pending, active: 0, items: [] };
      pal.hidden = false;
      const W = Math.min(340, rr.width - 16), H = Math.min(460, rr.height - 16);
      pal.style.width = W + 'px';
      pal.style.maxHeight = H + 'px';
      pal.style.left = clamp(cx - rr.left, 8, rr.width - W - 8) + 'px';
      pal.style.top = clamp(cy - rr.top, 8, Math.max(8, rr.height - H - 8)) + 'px';
      palInput.value = '';
      if (pending && pending.insert) {
        const name = (e) => { const n = byId.get(e[0]); return n ? nodeName(n) : e[0]; };
        palNote.textContent = t('fits_wire', { a: name(pending.from), b: name(pending.to) });
        palNote.hidden = false;
      } else if (pending) {
        const [id, pin] = pending.from || pending.to;
        const n = byId.get(id), p = n && (pending.from ? pinsOf(n).outputs : pinsOf(n).inputs).find((x) => x.name === pin);
        palNote.textContent = t('fits_pin', { pin: `${n ? nodeName(n) : id} · ${p ? label(p) : pin}` });
        palNote.hidden = false;
        drawPendingWire();
      } else palNote.hidden = true;
      renderPalette();
      palInput.focus({ preventScroll: true });
    }
    function drawPendingWire() {
      if (!palState || !palState.pending || palState.pending.insert) return;
      const P = palState.pending;
      drawTemp(P.from ? { from: P.from } : { targets: [P.to] }, palState.world, null);
    }
    function closePalette() {
      if (pal.hidden) return;
      pal.hidden = true;
      if (palState && palState.pending) tempLayer.textContent = '';
      palState = null;
      if (root.contains(document.activeElement) || document.activeElement === document.body) root.focus({ preventScroll: true });
    }
    function fitPin(d, pending) {
      if (!pending) return { ok: true };
      const R = resolver(null);
      if (pending.insert) {                                  // needs an input for the source AND an output for the target
        const a = fitPin(d, { from: pending.from }), b = fitPin(d, { to: pending.to });
        return a.ok && b.ok ? { ok: true, pin: { in: a.pin, out: b.pin } } : { ok: false };
      }
      if (pending.from) {
        const st = R.outType(pending.from[0], pending.from[1]);
        const p = d.inputs.find((i) => compat(st, i.type));
        return p ? { ok: true, pin: p.name } : { ok: false };
      }
      const n = byId.get(pending.to[0]);
      const ip = n && pinsOf(n).inputs.find((i) => i.name === pending.to[1]);
      if (!ip) return { ok: false };
      const p = d.outputs.find((o) => o.type === 'same' || o.type === 'any' || compat(o.type, ip.type));
      return p ? { ok: true, pin: p.name } : { ok: false };
    }
    // ranking: title prefix > title word > title substring > keyword / type > category > title acronym > description
    function scoreDef(d, q) {
      let total = 0;
      for (const tok of q.split(/\s+/).filter(Boolean)) {
        const tm = match(tok, d.title, true);
        const km = Math.max(0, ...d.keywords.map((k) => match(tok, k, false)), match(tok, d.type, false));
        const cm = match(tok, catName(d.category), false);
        let sc = 0;
        if (tm >= 3) sc = 1000 + (tm === 4 ? 100 : 0);
        else if (tm === 2) sc = 700;
        else if (tm === 1) sc = 400;
        else if (km >= 2) sc = 300 + km * 10;
        else if (km === 1 && tok.length < 3) sc = 120;
        else if (km === 1) sc = 150;
        else if (cm >= 2) sc = 100;
        else if (tm === 0.5) sc = 80;
        else if (tok.length >= 3 && d.description && new RegExp('(^|[^a-z0-9])' + tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(d.description)) sc = 40;
        if (!sc) return 0;
        total += sc - Math.min(d.title.length, 30) * 0.1;          // shorter titles first among equals
      }
      return total;
    }
    let palCollapsed = new Set();
    try { const l = JSON.parse(localStorage.getItem(PALCOLL_KEY) || '[]'); if (Array.isArray(l)) palCollapsed = new Set(l.map(String)); } catch { /* private mode */ }
    function togglePalGroup(key) {
      if (palCollapsed.has(key)) palCollapsed.delete(key); else palCollapsed.add(key);
      try { localStorage.setItem(PALCOLL_KEY, JSON.stringify([...palCollapsed])); } catch { /* private mode */ }
      renderPalette();
      palInput.focus({ preventScroll: true });
    }
    function renderPalette() {
      if (!palState) return;
      const q = palInput.value.trim().toLowerCase();
      const items = [], groups = [];
      const fits = new Map();
      for (const d of defs.values()) {
        if (d.type === 'output') continue;
        const fit = fitPin(d, palState.pending);
        if (fit.ok) fits.set(d.type, fit.pin);
      }
      if (q) {
        for (const d of defs.values()) {
          if (!fits.has(d.type)) continue;
          const score = scoreDef(d, q);
          if (score > 0) items.push({ d, pin: fits.get(d.type), score });
        }
        items.sort((a, b) => b.score - a.score || a.d.title.localeCompare(b.d.title));
      } else {
        const rec = recentTypes().filter((tp) => fits.has(tp));
        if (rec.length) groups.push({ key: '\u0001recent', label: t('recent'), list: rec.map((tp) => defs.get(tp)) });
        for (const c of categories) {
          const list = [...defs.values()].filter((d) => d.category === c && fits.has(d.type));
          if (list.length) groups.push({ key: c, label: catName(c), cat: c, list });
        }
      }
      palList.textContent = '';
      const addItem = (it) => {
        const i = items.length;
        items.push(it);
        const li = h('li', { class: 'ge-pal-item', role: 'option', id: palList.id + '-' + i, 'data-i': String(i) },
          h('span', { class: 'ge-pal-title', text: it.d.title }));
        li.style.setProperty('--cat', catColor(it.d.category));
        if (q) li.append(h('span', { class: 'ge-pal-meta', text: catName(it.d.category) }));
        if (it.d.hotkey && hotkeys.get(it.d.hotkey) === it.d) li.append(h('kbd', { class: 'ge-kbd', text: it.d.hotkey.toUpperCase(), title: t('k_spawn') }));
        li.addEventListener('pointermove', () => { if (palState && palState.active !== i) { palState.active = i; markActive(false); } });
        li.addEventListener('click', () => placeFromPalette(i));
        palList.append(li);
      };
      if (q) {
        const found = items.splice(0);
        found.forEach(addItem);
      } else {
        for (const g of groups) {
          const off = palCollapsed.has(g.key);
          const head = h('li', { class: 'ge-pal-cat' + (off ? ' is-off' : '') + (g.cat ? '' : ' is-recent'), role: 'presentation' },
            h('button', { type: 'button', class: 'ge-pal-cat-btn', 'aria-expanded': String(!off), tabindex: '-1' },
              icon('chevron', 'ge-pal-chev'), g.cat ? h('span', { class: 'ge-pal-sq' }) : null, h('span', { text: g.label }),
              h('span', { class: 'ge-pal-count', text: String(g.list.length) })));
          if (g.cat) head.style.setProperty('--cat', catColor(g.cat));
          head.firstChild.addEventListener('click', () => togglePalGroup(g.key));
          palList.append(head);
          if (!off) for (const d of g.list) addItem({ d, pin: fits.get(d.type), score: 1 });
        }
      }
      palState.items = items;
      palState.active = clamp(palState.active, 0, Math.max(0, items.length - 1));
      if (!items.length && (q || !groups.length)) palList.append(h('li', { class: 'ge-pal-none', role: 'presentation', text: t('no_match', { q: palInput.value.trim() }) }));
      markActive(true);
    }
    function markActive(scroll) {
      if (!palState) return;
      let act = null;
      for (const li of palList.querySelectorAll('.ge-pal-item')) {
        const on = +li.dataset.i === palState.active;
        li.classList.toggle('is-active', on);
        li.setAttribute('aria-selected', String(on));
        if (on) act = li;
      }
      if (act) {
        palInput.setAttribute('aria-activedescendant', act.id);
        if (scroll) act.scrollIntoView({ block: 'nearest' });
      } else palInput.removeAttribute('aria-activedescendant');
      const it = palState.items[palState.active];
      palDesc.textContent = '';
      if (it) richText(palDesc, it.d.description || catName(it.d.category));
    }
    palInput.addEventListener('input', () => { if (palState) { palState.active = 0; renderPalette(); } });
    palInput.addEventListener('keydown', (e) => {
      if (!palState) return;
      const n = palState.items.length;
      if (e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)) { palState.active = n ? (palState.active + 1) % n : 0; markActive(true); }
      else if (e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey)) { palState.active = n ? (palState.active - 1 + n) % n : 0; markActive(true); }
      else if (e.key === 'PageDown') { palState.active = Math.min(n - 1, palState.active + 8); markActive(true); }
      else if (e.key === 'PageUp') { palState.active = Math.max(0, palState.active - 8); markActive(true); }
      else if (e.key === 'Enter') { if (n) placeFromPalette(palState.active); }
      else if (e.key === 'Escape') closePalette();
      else { e.stopPropagation(); return; }
      e.preventDefault(); e.stopPropagation();
    });
    pal.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });

    function placeFromPalette(i) {
      const st = palState, it = st && st.items[i];
      if (!it) return;
      closePalette();
      placeNode(it.d, st.world, st.pending, it.pin, false);
    }

    // ---------------------------------------------------------- details panel
    function section(title, ...kids) {
      return h('section', { class: 'ge-sec' }, h('h3', { class: 'ge-sec-title', text: title }), ...kids);
    }
    function field(lbl, control, note) {
      return h('div', { class: 'ge-field' }, h('span', { class: 'ge-field-label', text: lbl }), h('span', { class: 'ge-field-ctl' }, control),
        note ? h('span', { class: 'ge-field-note', text: note }) : null);
    }
    function stripCanvas(id) {
      const cv = h('canvas', { class: 'ge-strip ge-strip-big', width: '48', height: '1', 'data-pv': id });
      paintStrip(cv, previews[id]);
      return cv;
    }
    function typeTag(tp) {
      const s = h('span', { class: 'ge-type', text: tp || 'any' });
      s.style.setProperty('--pin', typeColor(tp || 'any'));
      return s;
    }

    let panelSubject = null;
    // the open code editor {id, el, box, msg, wide}: it stays in place while the panel around it rebuilds, so typing goes on
    let codeEd = null, codeWide = false;
    function codeSection(n) {
      if (codeEd && codeEd.id !== n.id) { const c = codeEd; codeEd = null; c.box.flush(); }
      if (!codeEd) {
        const id = n.id;
        const box = window.Hlsl.editor({ value: codeSource(n), label: t('code_label'), onInput: (v) => setCode(id, v),
          onPause: () => { if (!destroyed && byId.has(id)) pushHistory(); }, onUndo: (again) => (again ? redo() : undo()) });
        const msg = h('p', { class: 'err ge-panel-err ge-code-err', role: 'status', hidden: true });
        const wide = h('button', { type: 'button', class: 'link-btn ge-link-btn ge-code-wide', text: t(codeWide ? 'code_narrower' : 'code_wider') });
        wide.addEventListener('click', () => setWide(!codeWide));
        const help = h('details', { class: 'ge-code-help' }, h('summary', { text: t('code_help') }),
          ...['code_help_pins', 'code_help_values', 'code_help_fns', 'code_help_not'].map((k) => h('p', { class: 'ge-small', text: t(k) })));
        const el = h('section', { class: 'ge-sec ge-code' },
          h('div', { class: 'ge-code-top' }, h('h3', { class: 'ge-sec-title', text: t('code_label') }), wide), box, msg, help);
        box.addEventListener('focusin', () => el.classList.add('is-typing'));        // phones: a taller panel, until a tap outside it
        codeEd = { id, el, box, msg, wide };
      }
      codeEd.box.setValue(codeSource(n));
      const text = errors.get(n.id) || '';
      codeEd.box.setError(text ? errorLines.get(n.id) : 0);
      codeEd.msg.textContent = text.replace(/^[^(]{1,40} \([\w-]+\): /, '');
      codeEd.msg.hidden = !text;
      return codeEd.el;
    }
    root.addEventListener('pointerdown', (e) => { if (codeEd && !panel.contains(e.target)) codeEd.el.classList.remove('is-typing'); }, true);
    function setWide(on) {
      codeWide = on;
      if (root.classList.contains('ge-code-is-wide') !== (on && !!codeEd)) autoFrame = false;      // the panel's width must not move the graph
      root.classList.toggle('ge-code-is-wide', on && !!codeEd);
      if (codeEd) codeEd.wide.textContent = t(on ? 'code_narrower' : 'code_wider');
    }
    function editCode(id) {
      sel = new Set([id]); selC = new Set(); selLink = null;
      if (root.classList.contains('ge-panel-off')) panelBtn.click();
      codeWide = true;
      renderSelection();
      if (!codeEd) return;
      codeEd.box.focusCode();
      const p = panel.getBoundingClientRect(), b = codeEd.box.getBoundingClientRect();
      if (b.top < p.top || b.bottom > p.bottom) panel.scrollTop += b.top - p.top - 40;
    }
    function renderPanel() {
      if (destroyed) return;
      const ae = document.activeElement;
      const inPanel = !!(ae && panel.contains(ae));
      const fk = inPanel && ae.closest('[data-fk]') ? ae.closest('[data-fk]').dataset.fk : null;
      const ids = [...sel].filter((id) => byId.has(id));
      const cs = comments.filter((c) => selC.has(c.id));
      const subject = ids.join(',') + '|' + cs.map((c) => c.id).join(',');
      const scroll = subject === panelSubject ? panel.scrollTop : 0;     // a new subject starts at the top
      panelSubject = subject;
      const code = ids.length === 1 && isCode(byId.get(ids[0])) ? codeSection(byId.get(ids[0])) : null;
      if (!code && codeEd) { const c = codeEd; codeEd = null; c.box.flush(); }
      setWide(codeWide);
      for (const e of [...panel.childNodes]) if (e !== code) e.remove();
      if (!ids.length && cs.length === 1) commentPanel(cs[0]);
      else if (!ids.length) graphPanel();
      else if (ids.length === 1) nodePanel(byId.get(ids[0]));
      else multiPanel(ids);
      panel.scrollTop = scroll;
      if (fk) {
        const f = [...panel.querySelectorAll('[data-fk]')].find((e) => e.dataset.fk === fk);
        if (f && !f.disabled) f.focus({ preventScroll: true });
      }
      if (inPanel && !panel.contains(document.activeElement)) root.focus({ preventScroll: true });
    }

    function graphSettings(o) {
      const d = pinsOf(o), out = [];
      const spaceP = paramOf(d, 'space'), originP = paramOf(d, 'origin'), xyzP = paramOf(d, 'origin_xyz');
      const val = (p) => String(o.params[p.name] !== undefined ? o.params[p.name] : p.default);
      if (spaceP) {
        const cards = h('div', { class: 'ge-cards', role: 'radiogroup', 'aria-label': label(spaceP) || t('space') });
        for (const op of optionList(spaceP)) {
          const on = val(spaceP) === op.value;
          const helpK = 'space_' + op.value + '_help';
          const b = h('button', { type: 'button', class: 'card ge-card', role: 'radio', 'aria-checked': String(on), 'data-fk': 'space\u0001' + op.value },
            h('span', { class: 'ge-card-title', text: optionLabel(spaceP, op) }),
            has(helpK) ? h('span', { class: 'ge-card-help', text: t(helpK) }) : null);
          b.addEventListener('click', () => { setParam(o.id, 'space', op.value, true); renderPanel(); });
          cards.append(b);
        }
        out.push(section(t('space'), cards, h('p', { class: 'ge-small', text: t('space_note') })));
      }
      if (originP) {
        const seg = h('div', { class: 'seg ge-seg', role: 'radiogroup', 'aria-label': t('origin') });
        for (const op of optionList(originP)) {
          const on = val(originP) === op.value;
          const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(on), 'data-fk': 'origin\u0001' + op.value, text: optionLabel(originP, op) });
          b.addEventListener('click', () => { setParam(o.id, 'origin', op.value, true); renderPanel(); });
          seg.append(b);
        }
        const kids = [seg];
        if (xyzP && val(originP) === 'custom') kids.push(field(t('origin_xyz'), paramEditor(o, xyzP, true)));
        kids.push(h('p', { class: 'ge-small', text: t('origin_help') }));
        out.push(section(t('origin'), ...kids));
      }
      const groupP = paramOf(d, 'group');
      const isGroup = !!(groupP && groupP.type === 'group');
      if (isGroup) {
        const hp = h('p', { class: 'ge-small', 'data-ghint': '1', text: emptyHint() });
        hp.hidden = !emptyHint();
        out.push(section(t('out_group'), paramEditor(o, groupP, true), h('p', { class: 'ge-small', text: t('out_group_help') }), hp));
      }
      const rest = d.params.filter((p) => !p.hidden && !['space', 'origin', 'origin_xyz'].includes(p.name) && !(isGroup && p === groupP));
      if (rest.length) out.push(section(t('params'), ...rest.map((p) => field(label(p), paramEditor(o, p, true)))));
      return out;
    }

    function graphPanel() {
      const o = outputNode();
      panel.append(...[
        h('p', { class: 'ge-eyebrow', text: t('graph') }),
        h('h2', { class: 'ge-h', text: typeof extra.name === 'string' && extra.name ? extra.name : t('graph_title') }),
        typeof extra.description === 'string' && extra.description ? richText(h('p', { class: 'ge-sub' }), extra.description) : null,
        h('p', { class: 'ge-sub' + (extra.description ? ' ge-sub-2' : ''), text: t('graph_sub') }),
        graphErrors.length ? section(t('graph_errors'), ...graphErrors.map((m) => h('p', { class: 'err ge-panel-err', text: m }))) : null,
        ...(o ? graphSettings(o) : []),
      ].filter(Boolean));
      const keys = h('dl', { class: 'ge-keys' });
      for (const [a, b] of [['k_rmb', 'key_add'], ['k_tab', 'key_add'], ['k_spawn', 'key_spawn'], ['k_drag_pin', 'key_wire'], ['k_alt', 'key_break'],
        ['k_ctrl_drag', 'key_move_links'], ['k_rclick', 'key_menu'], ['k_dblwire', 'key_reroute'], ['k_box', 'key_box'], ['k_pan', 'key_pan'],
        ['k_wheel', 'key_zoom'], ['k_f', 'key_frame'], ['k_c', 'key_comment'], ['k_q', 'key_straighten'], ['k_align', 'key_align'],
        ['k_dup', 'key_dup'], ['k_bypass', 'key_bypass'], ['k_undo', 'key_undo'], ['k_nav', 'key_nav']]) keys.append(h('dt', { text: t(a) }), h('dd', { text: t(b) }));
      const hk = h('dl', { class: 'ge-keys ge-hotkeys' });
      for (const [k, d] of [...hotkeys].sort((a, b) => a[0].localeCompare(b[0]))) hk.append(h('dt', null, h('kbd', { class: 'ge-kbd', text: k.toUpperCase() })), h('dd', { text: d.title }));
      panel.append(section(t('keys'), keys), hotkeys.size ? section(t('hotkeys'), hk) : null,
        h('p', { class: 'ge-stats', text: t('stats', { n: nodes.length, l: links.length }) }),
        h('p', { class: 'ge-small', text: t('limits', { n: MAX_NODES, l: MAX_LINKS }) }));
    }

    function nodePanel(n) {
      const d = pinsOf(n);
      const eb = h('p', { class: 'ge-eyebrow' }, h('span', { class: 'ge-pal-sq' }), d.unknown ? '?' : catName(d.category));
      eb.style.setProperty('--cat', d.unknown ? 'var(--accent)' : catColor(d.category));
      panel.append(eb, h('h2', { class: 'ge-h', text: d.title }));
      if (d.description) panel.append(richText(h('p', { class: 'ge-sub' }), d.description, d));
      if (d.stateful) panel.append(h('p', { class: 'ge-flag' }, icon('loop'), t('stateful')));
      const msg = errors.get(n.id);
      if (isCode(n)) {                                     // (renderPanel made codeEd for it)
        const el = codeEd.el;
        if (el.parentNode !== panel) panel.append(el);
        for (const e of [...panel.childNodes]) if (e !== el) el.before(e);
      } else if (msg) panel.append(h('p', { class: 'err ge-panel-err', text: msg }));
      if (requestPreviews && n.type !== 'aim') {           // (it gives no colours; the 3D view shows where the heads point)
        const tog = h('button', { type: 'button', class: 'link-btn ge-link-btn', 'data-fk': 'pvtoggle', text: t(collapsed.has(n.id) ? 'show_preview' : 'hide_preview') });
        tog.addEventListener('click', () => togglePreview(n.id));
        const fi = floatInfo(previews[n.id]);
        panel.append(section(t('preview'), stripCanvas(n.id), h('p', { class: 'ge-range', 'data-pvrange': n.id, text: fi ? rangeText(fi) : '' }), tog));
      }
      const R = resolver(null);
      const params = n.type === 'output' ? [] : d.params.filter((p) => !p.hidden && !(isCode(n) && p.name === 'source') && (!d.variadic || !defs.get(n.type).inputs.some((i) => i.name === p.name) || d.inputs.some((i) => i.name === p.name)));
      if (params.length) {
        panel.append(section(t('params'), ...params.map((p) => {
          const linked = d.inputs.some((i) => i.name === p.name) && linkInto(n.id, p.name);
          const f = field(label(p), paramEditor(n, p, true), linked ? t('from_input') : null);
          f.dataset.nodeHelp = n.type + '.' + p.name;
          if (linked) f.classList.add('is-overridden');
          return f;
        })));
      }
      if (d.inputs.length) {
        const rows = d.inputs.map((p) => {
          const s = h('select', { class: 'ge-select ge-src', 'aria-label': label(p), 'data-fk': 'src\u0001' + p.name });
          s.append(h('option', { value: '', text: '— ' + t('not_connected') }));
          const cur = linkInto(n.id, p.name);
          for (const m of nodes) {
            if (m.id === n.id) continue;
            for (const op of pinsOf(m).outputs) {
              const isCur = cur && cur.from[0] === m.id && cur.from[1] === op.name;
              if (!isCur && !canConnect([m.id, op.name], [n.id, p.name]).ok) continue;
              const single = pinsOf(m).outputs.length === 1;
              s.append(h('option', { value: m.id + '\u0001' + op.name, text: single ? nodeName(m) : `${nodeName(m)} · ${label(op)}` }));
            }
          }
          s.value = cur ? cur.from[0] + '\u0001' + cur.from[1] : '';
          s.addEventListener('change', () => {
            if (!s.value) links = links.filter((l) => !(l.to[0] === n.id && l.to[1] === p.name));
            else { const [a, b] = s.value.split('\u0001'); const r = connect([a, b], [n.id, p.name]); if (!r.ok) toast(r.reason); }
            commit();
          });
          const pm = paramOf(d, p.name);
          const note = cur ? null : p.auto ? t('auto_title', { v: autoText(p) })
            : !pm && p.default === null ? t('ignored_unlinked')
              : !pm && p.default !== undefined ? t('default_is', { v: defaultText(p.default) }) : null;
          return h('div', { class: 'ge-field ge-field-pin' },
            h('span', { class: 'ge-field-label' }, label(p), ' ', typeTag(p.type)), h('span', { class: 'ge-field-ctl' }, s),
            note ? h('span', { class: 'ge-field-note', text: note }) : null);
        });
        const va = d.variadic;
        if (va) {
          const add = h('button', { type: 'button', class: 'link-btn ge-link-btn', 'data-fk': 'addpin', text: t('add_pin'), disabled: d.inputs.length >= va.max });
          add.addEventListener('click', () => changePins(n.id, d.inputs.length + 1));
          const rem = h('button', { type: 'button', class: 'link-btn ge-link-btn', 'data-fk': 'rempin', text: t('remove_last_pin'), disabled: d.inputs.length <= va.min });
          rem.addEventListener('click', () => changePins(n.id, d.inputs.length - 1, d.inputs.length - 1));
          rows.push(h('div', { class: 'ge-pinbtns' }, add, rem));
        }
        panel.append(section(t('inputs'), ...rows));
      }
      if (d.outputs.length) {
        panel.append(section(t('outputs'), ...d.outputs.map((p) =>
          h('div', { class: 'ge-field ge-field-pin' }, h('span', { class: 'ge-field-label', text: label(p) }), h('span', { class: 'ge-field-ctl' }, typeTag(R.outType(n.id, p.name)))))));
      }
      if (n.type === 'output') panel.append(...graphSettings(n));
      else {
        const dup = h('button', { type: 'button', class: 'btn btn-small ge-btn', 'data-fk': 'dup' }, icon('copy'), t('duplicate'));
        dup.addEventListener('click', duplicate);
        const del = h('button', { type: 'button', class: 'btn btn-small btn-danger ge-btn ge-btn-ghost', 'data-fk': 'del' }, icon('trash'), t('delete'));
        del.addEventListener('click', deleteSelection);
        panel.append(h('div', { class: 'ge-actions' }, dup, del));
      }
      panel.append(h('p', { class: 'ge-small ge-id', text: `${n.type} · ${n.id}` }));
    }

    function commentPanel(c) {
      const inp = h('input', { type: 'text', class: 'ge-text ge-text-wide', maxlength: '80', spellcheck: 'false', 'aria-label': t('comment_text'), 'data-fk': 'ctext' });
      inp.value = c.text;
      inp.addEventListener('input', () => { c.text = inp.value.slice(0, 80); drawComments(); emitChange(); });
      inp.addEventListener('change', () => commit());
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); });
      const sw = h('div', { class: 'ge-menu-sw ge-panel-sw', role: 'radiogroup', 'aria-label': t('comment_color') });
      for (const col of COMMENT_COLORS) {
        const b = h('button', { type: 'button', class: 'ge-sw', role: 'radio', 'aria-checked': String(col === c.color), 'aria-label': col, title: col, 'data-fk': 'csw' + col });
        b.style.setProperty('--cc', col);
        b.addEventListener('click', () => setCommentColor(c.id, col));
        sw.append(b);
      }
      const sel2 = h('button', { type: 'button', class: 'btn btn-small ge-btn', 'data-fk': 'csel' }, t('comment_select'));
      sel2.addEventListener('click', () => { sel = new Set(nodesInside(c).map((n) => n.id)); selC = new Set(); renderSelection(); });
      const del = h('button', { type: 'button', class: 'btn btn-small btn-danger ge-btn ge-btn-ghost', 'data-fk': 'cdel' }, icon('trash'), t('delete'));
      del.addEventListener('click', () => deleteSelection());
      panel.append(h('p', { class: 'ge-eyebrow', text: t('comment') }), h('h2', { class: 'ge-h', text: c.text || t('comment') }),
        h('p', { class: 'ge-sub', text: t('comment_sub') }),
        section(t('comment_text'), inp), section(t('comment_color'), sw),
        h('div', { class: 'ge-actions' }, sel2, del));
    }

    function multiPanel(ids) {
      panel.append(h('p', { class: 'ge-eyebrow', text: t('selection') }), h('h2', { class: 'ge-h', text: t('n_selected', { n: ids.length }) }),
        h('p', { class: 'ge-sub', text: t('n_selected_sub') }));
      const ul = h('ul', { class: 'ge-list' });
      for (const id of ids) {
        const n = byId.get(id), d = pinsOf(n);
        const li = h('li', null, h('span', { class: 'ge-pal-sq' }), nodeName(n));
        li.style.setProperty('--cat', catColor(d.category));
        ul.append(li);
      }
      const dup = h('button', { type: 'button', class: 'btn btn-small ge-btn' }, icon('copy'), t('duplicate'));
      dup.addEventListener('click', duplicate);
      const del = h('button', { type: 'button', class: 'btn btn-small btn-danger ge-btn ge-btn-ghost' }, icon('trash'), t('delete'));
      del.addEventListener('click', deleteSelection);
      panel.append(ul, h('div', { class: 'ge-actions' }, dup, del));
    }

    // ---------------------------------------------------------- start
    applyView();
    load(opts.graph);
    resetHistory();
    renderPanel();
    setTimeout(() => { if (destroyed) return; for (const id of views.keys()) measure(id); drawWires(); if (autoFrame) frame(false, true); }, 0);
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => { if (destroyed) return; for (const id of views.keys()) measure(id); drawWires(); });
    }
    if (requestPreviews) {
      schedulePreviews(0);
      const iv = num(opts.previewInterval, 0);
      if (iv > 0) pvInterval = setInterval(() => { if (!document.hidden && !gesture && root.offsetParent !== null) fetchPreviews(); }, Math.max(250, iv));   // not while its tab is hidden
    }

    return {
      getGraph: () => graphJSON(),
      setGraph(g, o) {
        closePalette(); closeMenu(); cancelGesture();
        sel = new Set(); selLink = null; selC = new Set();
        autoFrame = true;
        if (codeEd) { const c = codeEd; codeEd = null; c.el.remove(); }      // (other nodes may have the same ids)
        codeTyping = null; clearTimeout(codeTimer);
        codeSigs = new Map(); codeLost.clear();
        load(g);
        if (o && o.keepHistory) commit(); else resetHistory();
        renderPanel();
        setTimeout(() => { if (!destroyed && autoFrame) frame(false, true); }, 0);
        schedulePreviews(0);
      },
      setErrors(list) {
        errors = new Map(); graphErrors = []; errorLines = new Map();
        for (const e of Array.isArray(list) ? list : []) {
          if (!e) continue;
          const msg = String(e.message || '');
          if (e.node != null && Number.isInteger(e.line)) errorLines.set(String(e.node), e.line);
          if (e.node != null && byId.has(String(e.node))) errors.set(String(e.node), errors.has(String(e.node)) ? errors.get(String(e.node)) + ' · ' + msg : msg);
          else if (msg && !graphErrors.includes(msg)) graphErrors.push(msg);     // node: null (or gone): graph-wide
        }
        refresh();
        renderPanel();
      },
      setGroups(list, hint) {
        const next = normGroups(list);
        const nextHint = typeof hint === 'string' ? hint : groupsHint;
        if (JSON.stringify(next) === JSON.stringify(groups) && nextHint === groupsHint) return;
        groups = next; groupsHint = nextHint;
        for (const e of [...root.querySelectorAll('[data-gparam]')]) if (e._geRefill) e._geRefill();
        for (const p of [...root.querySelectorAll('[data-ghint]')]) { p.textContent = emptyHint(); p.hidden = !emptyHint(); }
        updateOutputNote();
      },
      setGestures(list) {
        const next = normGestures(list);
        if (JSON.stringify(next) === JSON.stringify(gestures)) return;
        gestures = next;
        for (const e of [...root.querySelectorAll('[data-gestparam]')]) if (e._geRefill) e._geRefill();
      },
      setControls(list, hint) {
        const next = normControls(list);
        const nextHint = typeof hint === 'string' ? hint : controlsHint;
        if (JSON.stringify(next) === JSON.stringify(controls) && nextHint === controlsHint) return;
        controls = next; controlsHint = nextHint;
        for (const e of [...root.querySelectorAll('[data-cparam]')]) if (e._geRefill) e._geRefill();
      },
      setMedia(list, note) {
        const next = Array.isArray(list) ? list : null, old = mediaList;
        if (JSON.stringify(next) === JSON.stringify(old) && (note || '') === mediaNote) return;
        mediaList = next; mediaNote = note || '';
        if (!old || !next) { refillMedia(); return; }
        for (const e of root.querySelectorAll('[data-mparam]')) if (e._geSync) e._geSync();
        for (const m of next) {
          if (m.state === 'failed' && old.some((x) => x.id === m.id && x.state === 'working')) toast(t('media_failed', { name: m.name, message: m.message || '' }), 8000);
        }
      },
      frameAll: () => frame(false),
      focus: () => root.focus({ preventScroll: true }),
      destroy() {
        if (destroyed) return;
        if (codeEd) codeEd.box.flush();
        destroyed = true;
        clearTimeout(pvTimer); clearTimeout(toastTimer); clearTimeout(pasteTimer); clearInterval(pvInterval); clearInterval(ndiTimer); cancelAnimationFrame(tween); clearTimeout(tweenTimer);
        ro.disconnect(); canvasRO.disconnect();
        document.removeEventListener('pointerdown', onDocDown, true);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        window.removeEventListener('keyup', onKeyUp);
        window.removeEventListener('blur', onBlur);
        window.removeEventListener('themechange', onTheme);
        root.remove();
      },
    };
  }

  window.GraphEditor = { mount, version: 1, strings: STRINGS };
})();
