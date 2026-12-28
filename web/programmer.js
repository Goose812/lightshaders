/* Lightshaders – the Programmer page (phase 15a; docs/programmer.md is the server's side).

   Pick lights in the room (plan, 3D or list), give them a level, a colour, a place to point at and the other values their
   fixtures hold: in Blind first, then on the lights. Below: palettes and looks.

   The values are the server's: one programmer per project, shared by everyone who has the page open. The page keeps only which
   lights are picked, and what it has changed but has no answer for yet. That is laid over the server's items, so a drag never
   jumps back. When state.programmer moves in the live feed, the page reads them again.

   A place is {mac, output} (the whole strip) or {mac, output, from, to} (some of its LEDs, from a group). The first part, Logic,
   needs no page: tests/programmer.js runs it in node.

   Programmer.init(host) once, host = { root, lang(), toast(msg, isError), announce(msg), ask(opts) -> Promise, state(), store,
     remote(), name(), openId(), nameOf(id), runOnLights(id), v3Strings() }
   Then onState(), onLive(msg), openChanged(), setVisible(bool), visible(), setLang(). */
(function () {
  'use strict';

  const Logic = (() => {
    const MOVES = ['pan', 'tilt'], REFUSED = ['strobe', 'other'];      // (kinds of ranges the server doesn't take: programmer.py)
    const TURN = { pan: [-270, 270], tilt: [-135, 135] };               // degrees, when the profile doesn't say (fixture_view.py)
    const EVERY = 125;                                                  // ms between two changes: 8 a second
    const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
    const arr = (x) => (Array.isArray(x) ? x : []);
    const fin = (x) => typeof x === 'number' && isFinite(x);
    const stripOf = (p) => p.mac + '|' + p.output;
    const keyOf = (p) => stripOf(p) + (p.from == null ? '' : '|' + p.from + '|' + p.to);
    const place = (p) => (p.from == null ? { mac: p.mac, output: p.output } : { mac: p.mac, output: p.output, from: p.from, to: p.to });
    const covers = (a, b) => stripOf(a) === stripOf(b) && (a.from == null || (b.from != null && a.from <= b.from && a.to >= b.to));
    const overlap = (a, b) => stripOf(a) === stripOf(b) && (a.from == null || b.from == null || (a.from < b.to && b.from < a.to));

    // ---------------------------------------------------------------- the room's lights
    // layout: GET .../layout, patch: GET .../fixtures. pts: at most 48 points along a strip, the ends included
    function lights(layout, patch) {
      const rows = new Map(arr(patch && patch.fixtures).map((f) => [f.mac, f])), outs = new Map();
      const tubes = arr(layout && layout.tubes);
      for (const t of tubes) outs.set(t.mac, (outs.get(t.mac) || 0) + 1);
      return tubes.map((t, i) => {
        const f = rows.get(t.mac), xyz = arr(t.xyz), n = Math.floor(xyz.length / 3), m = Math.min(48, n), pts = [];
        for (let k = 0; k < m; k++) { const j = 3 * (m > 1 ? Math.round(k * (n - 1) / (m - 1)) : 0); pts.push([xyz[j], xyz[j + 1], xyz[j + 2]]); }
        return { i, mac: t.mac, output: t.output, n: t.n, dev: String(t.name || t.mac), many: outs.get(t.mac) > 1, fixture: !!f,
          profile: f ? f.profile : null, profileName: f ? f.profile_name || '' : '', held: (f && f.values) || {}, kind: f ? 'f:' + f.profile : 'strip',
          fx: t.fx || null, mount: t.mount || null, placed: t.mapped !== false, pts, at: pts[Math.floor(pts.length / 2)] || [0, 0, 0] };
      });
    }

    // ---------------------------------------------------------------- picking lights: a selection is a list of places
    const has = (sel, l) => sel.some((p) => stripOf(p) === stripOf(l));
    const whole = (l) => ({ mac: l.mac, output: l.output });
    // two selections in one: a whole strip takes the place of its parts
    function join(a, b) {
      const out = new Map(), full = new Set(), all = [...a, ...b];
      for (const p of all) if (p.from == null) full.add(stripOf(p));
      for (const p of all) if (p.from == null || !full.has(stripOf(p))) out.set(keyOf(p), p);
      return [...out.values()];
    }
    // hits: lights; add: Shift or Ctrl. A click on a picked light takes it out; a lasso only adds
    function pick(sel, hits, add, lasso) {
      if (!add) return hits.map(whole);
      if (!lasso && hits.length === 1 && has(sel, hits[0])) return sel.filter((p) => stripOf(p) !== stripOf(hits[0]));
      return join(sel, hits.map(whole));
    }
    function ofGroup(g, list) {
      const by = new Map(list.map((l) => [stripOf(l), l])), out = [];
      for (const m of arr(g.members)) {
        const l = by.get(stripOf({ mac: m.mac, output: m.output || 1 }));
        if (!l) continue;
        const a = m.from == null ? 0 : m.from, b = Math.min(m.to == null ? l.n : m.to, l.n);
        if (b > a) out.push(a === 0 && b === l.n ? whole(l) : { mac: l.mac, output: l.output, from: a, to: b });
      }
      return join([], out);
    }
    const picked = (sel, list) => { const s = new Set(sel.map(stripOf)); return list.filter((l) => s.has(stripOf(l))); };
    function sameKind(sel, list) {
      const kinds = new Set(picked(sel, list).map((l) => l.kind));
      return list.filter((l) => kinds.has(l.kind)).map(whole);
    }
    // every other of the picked lights, in the room's order; again: the others. -> {base, sel}
    function everyOther(was, sel, list) {
      const sig = (s) => s.map(keyOf).sort().join();
      const half = (s, k) => { const keep = new Set(picked(s, list).map(stripOf).filter((x, i) => i % 2 === k)); return s.filter((p) => keep.has(stripOf(p))); };
      if (was && sel.length) for (const k of [0, 1]) { const o = half(was, 1 - k); if (o.length && sig(half(was, k)) === sig(sel)) return { base: was, sel: o }; }
      const base = sel.length ? sel : list.map(whole);
      return { base, sel: half(base, 0) };
    }
    // seen from above: how high a light hangs doesn't count
    const near = (list, p, r) => list.filter((l) => l.pts.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) <= r + 1e-9)).map(whole);
    function inside(poly, p) {
      let on = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i], b = poly[j];
        if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) on = !on;
      }
      return on;
    }
    const lasso = (list, poly) => (poly.length < 3 ? [] : list.filter((l) => l.pts.some((q) => inside(poly, q))));
    // a selection in a room that changed: what is still there
    function still(sel, list) {
      const by = new Map(list.map((l) => [stripOf(l), l]));
      return sel.filter((p) => by.has(stripOf(p)) && (p.from == null || p.to <= by.get(stripOf(p)).n));
    }

    // ---------------------------------------------------------------- items: the server's, with changes laid over them
    const drop = (o, k) => { if (o.use) { o.use = Object.assign({}, o.use); delete o.use[k]; } };
    const tidy = (it) => { for (const k of ['values', 'use']) if (it[k] && !Object.keys(it[k]).length) delete it[k]; return it; };
    const usesOf = (a) => (MOVES.includes(a) ? 'position' : 'beam');
    // programmer.py change(): what the server makes of a patch
    function change(it, p) {
      it = Object.assign({}, it);
      for (const k of ['level', 'color']) if (k in p) { delete it[k]; if (p[k] != null) it[k] = p[k]; }
      if ('color' in p) drop(it, 'color');
      if (isObj(p.values)) {
        it.values = Object.assign({}, it.values);
        for (const [a, v] of Object.entries(p.values)) { if (v == null) delete it.values[a]; else it.values[a] = v; drop(it, usesOf(a)); }
        if (MOVES.some((a) => a in p.values)) for (const k of ['aim', 'at', 'flip']) delete it[k];
      }
      if ('aim' in p) {
        it.values = Object.assign({}, it.values);
        delete it.aim;                                      // (which way round the head is stays)
        for (const a of MOVES) if (p.aim || !p.values || p.values[a] == null) delete it.values[a];
        drop(it, 'position');
        if (p.aim) it.aim = p.aim; else { delete it.at; delete it.flip; }
      }
      if (p.use) { it.use = Object.assign({}, it.use); for (const [k, v] of Object.entries(p.use)) { if (v == null) delete it.use[k]; else it.use[k] = v; } }
      if ('flip' in p && (it.aim || (it.use && it.use.position))) { if (p.flip) it.flip = true; else delete it.flip; }
      return tidy(it);
    }
    // an aim is a point, or a way to move by itself (tracks.py): {path: 'circle' | 'line' | 'points', ...} or {person: 'nearest' | 'first', ...}
    const aimSig = (a) => (Array.isArray(a) ? JSON.stringify(a.map(aimNum)) : isObj(a) ? JSON.stringify(Object.keys(a).sort().map((k) => [k, aimNum(a[k])])) : '');
    const aimNum = (v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : Array.isArray(v) ? v.map(aimNum) : v);
    const aimKind = (a) => (Array.isArray(a) ? 'point' : isObj(a) ? (a.path ? 'path' : a.person ? 'person' : null) : null);
    // a lap of a path as points
    function lap(a, n) {
      n = n || 64;
      if (a.path === 'circle') return Array.from({ length: n + 1 }, (_, i) => { const t = 2 * Math.PI * i / n; return [a.at[0] + a.size[0] * Math.cos(t), a.at[1] + a.size[1] * Math.sin(t), a.at[2]]; });
      return a.path === 'points' && !a.back ? [...a.points, a.points[0]] : a.points.slice();
    }
    const mean = (ps) => [0, 1, 2].map((k) => ps.reduce((s, p) => s + p[k], 0) / ps.length);
    const middleOf = (a) => (Array.isArray(a) ? a : a.person ? (a.person === 'nearest' || a.lost === 'stay' ? a.to : a.lost) : a.path === 'circle' ? a.at : mean(a.points));
    // what can be dragged of an aim that moves: [{k, p}]
    function handles(a) {
      if (a.person) return [...(a.person === 'nearest' ? [{ k: 'to', p: a.to }] : []), ...(a.lost !== 'stay' ? [{ k: 'lost', p: a.lost }] : [])];
      if (a.path === 'circle') return [{ k: 'rx', p: [a.at[0] + a.size[0], a.at[1], a.at[2]] }, { k: 'ry', p: [a.at[0], a.at[1] + a.size[1], a.at[2]] }, { k: 'at', p: a.at }];
      return a.points.map((p, i) => ({ k: i, p }));
    }
    function dragged(a, k, xy) {
      const to = (p) => point([xy[0], xy[1], p[2]]), o = Object.assign({}, a);
      if (k === 'to' || k === 'lost' || k === 'at') o[k] = to(a[k]);
      else if (k === 'rx') o.size = point([Math.abs(xy[0] - a.at[0]), a.size[1]]);
      else if (k === 'ry') o.size = point([a.size[0], Math.abs(xy[1] - a.at[1])]);
      else o.points = a.points.map((p, i) => (i === k ? to(p) : p));
      return o;
    }
    // all of it to another place, or another height (z: from the ceiling; h: above the floor)
    function movedTo(a, xy) {
      if (a.person) return a.person === 'nearest' || a.lost === 'stay' ? dragged(a, 'to', xy) : dragged(a, 'lost', xy);
      const m = middleOf(a), by = (p) => point([p[0] + xy[0] - m[0], p[1] + xy[1] - m[1], p[2]]);
      return a.path === 'circle' ? Object.assign({}, a, { at: by(a.at) }) : Object.assign({}, a, { points: a.points.map(by) });
    }
    function atHeight(a, z, h) {
      const at = (p) => point([p[0], p[1], z]);
      if (a.person) return Object.assign({}, a, { height: Math.round(h * 100) / 100 }, a.lost !== 'stay' ? { lost: at(a.lost) } : null);
      return a.path === 'circle' ? Object.assign({}, a, { at: at(a.at) }) : Object.assign({}, a, { points: a.points.map(at) });
    }
    const zOf = (a, floor) => (Array.isArray(a) ? a[2] : a.person ? floor - a.height : a.path === 'circle' ? a.at[2] : a.points[0][2]);
    // an aim that begins as another one, or at a place: the same middle, height and speed as far as they go
    function madeOf(was, kind, shape, at, z, h) {
      const m = was && !Array.isArray(was) ? middleOf(was) : was || at, p = (dx, dy) => point([m[0] + dx, m[1] + dy, z]), old = was && was.path ? was : {};
      if (kind === 'point') return p(0, 0);
      if (kind === 'person') return { person: 'nearest', to: p(0, 0), height: Math.round(h * 100) / 100, lost: 'stay' };
      const pace = { time: old.time || 8, spread: old.spread == null ? 1 : old.spread };
      if (shape === 'circle') return Object.assign({ path: 'circle', at: p(0, 0), size: [1, 1] }, pace);
      if (shape === 'line') return Object.assign({ path: 'line', points: [p(-1, 0), p(1, 0)] }, pace);
      return Object.assign({ path: 'points', points: [p(-1, -0.75), p(1, -0.75), p(1, 0.75), p(-1, 0.75)] }, pace);
    }
    // two items (or nothing) that hold the same. "at" is only where the head is on its way to
    function same(a, b) {
      const sig = (it) => { if (!it) return ''; const num = (v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v), flat = (o) => Object.keys(o || {}).sort().map((k) => [k, num(o[k])]);
        return JSON.stringify([keyOf(it), num(it.level), it.color, aimSig(it.aim), !!it.flip, flat(it.values), flat(it.use)]); };
      return sig(a) === sig(b);
    }
    // ---- undo. A strip's items lie on top of each other, the last one on top, so a change is kept as whole strips
    const at = (list, k) => list.findIndex((it) => keyOf(it) === k);
    // the keys that differ between two lists of one strip: another value, or laid on top of what it was under
    function touched(a, b) {
      const out = [];
      for (const k of new Set([...a, ...b].map(keyOf))) {
        const i = at(a, k), j = at(b, k);
        if (!same(a[i], b[j]) || b.some((x, n) => { const m = at(a, keyOf(x)); return n < j && m > i && overlap(x, b[j]); })) out.push(k);
      }
      return out;
    }
    // what differs between two lists of items: Map strip -> [its items before, after]
    function diff(was, now) {
      const a = byStrip(was), b = byStrip(now), out = new Map();
      for (const k of new Set([...a.keys(), ...b.keys()])) { const d = [a.get(k) || [], b.get(k) || []]; if (touched(...d).length) out.set(k, d); }
      return out;
    }
    // the patch that makes b of a (change)
    function patchOf(a, b) {
      const p = {}, av = a.values || {}, bv = b.values || {}, au = a.use || {}, bu = b.use || {}, differ = (x, y) => JSON.stringify(x) !== JSON.stringify(y);
      for (const k of ['level', 'color']) if (differ(a[k], b[k])) p[k] = b[k] == null ? null : b[k];
      for (const k of new Set([...Object.keys(av), ...Object.keys(bv)])) if (av[k] !== bv[k]) (p.values = p.values || {})[k] = bv[k] == null ? null : bv[k];
      if (aimSig(a.aim) !== aimSig(b.aim) && (b.aim || !MOVES.some((k) => k in bv))) p.aim = b.aim || null;
      for (const k of new Set([...Object.keys(au), ...Object.keys(bu)])) if (au[k] !== bu[k]) (p.use = p.use || {})[k] = bu[k] || null;
      if (!!a.flip !== !!b.flip) p.flip = !!b.flip;
      return p;
    }
    // one strip's list with what somebody made of was -> now laid over it
    function carry(list, was, now) {
      const keys = touched(was, now), of = (l, k) => l[at(l, k)], out = list.filter((it) => !keys.includes(keyOf(it)));
      for (const k of [...now.map(keyOf).filter((x) => keys.includes(x)), ...keys.filter((x) => at(now, x) < 0)]) {
        const it = of(list, k), a = of(was, k), b = of(now, k), pl = place(it || a || b), made = change(it || pl, patchOf(a || pl, b || pl));
        if (!empty(made)) out.push(made);
      }
      return out;
    }
    // one strip as it was before a change, with what others have done beside it since. null: somebody has changed the same
    // since, or laid something over it
    function undone(now, before, after) {
      // (nothing has happened since: parts that don't overlap may have changed places, which means nothing)
      if (!touched(after, now).length && !touched(now, after).length) return before;
      const keys = touched(before, after), out = now.filter((it) => !keys.includes(keyOf(it)));
      for (const k of keys) {
        const p = before[at(before, k)] || after[at(after, k)], over = after.filter((it) => overlap(it, p));
        let n = 0;
        for (const it of now) if (overlap(it, p)) { while (n < over.length && !same(over[n], it)) n++; if (n++ >= over.length) return null; }
        if ((at(now, k) < 0) !== (at(after, k) < 0)) return null;
      }
      for (const it of before.filter((x) => keys.includes(keyOf(x))).reverse()) {
        const i = at(before, keyOf(it)), n = out.findIndex((x) => overlap(x, it) && at(before, keyOf(x)) > i);
        out.splice(n < 0 ? out.length : n, 0, it);
      }
      return out;
    }
    // d: diff -> what to put (the server lays them down in this order), or null
    function putBack(items, d) {
      const by = byStrip(items), out = [];
      for (const [k, [a, b]] of d) {
        const now = by.get(k) || [], then = undone(now, a, b);
        if (!then) return null;
        out.push(...then, ...now.filter((it) => at(then, keyOf(it)) < 0).map(place));
      }
      return out;
    }
    // one patch that does what a, then b would
    function both(a, b) {
      const o = Object.assign({}, a);
      for (const k of ['level', 'color']) if (k in b) o[k] = b[k];
      if ('color' in b) drop(o, 'color');
      if (b.values) {
        // (an aim before it took both pan and tilt away)
        o.values = Object.assign({}, 'aim' in o && MOVES.some((x) => x in b.values) ? { pan: null, tilt: null } : null, o.values, b.values);
        for (const x of Object.keys(b.values)) drop(o, usesOf(x));
        if (MOVES.some((x) => x in b.values)) { delete o.aim; delete o.flip; }
      }
      if ('aim' in b) {
        // (let go of in between, by hand or not: which way round the head was is forgotten)
        const lost = b.aim && (('aim' in o && !o.aim) || (o.values && MOVES.some((x) => x in o.values)));
        o.aim = b.aim; if (!b.aim) delete o.flip; else if (lost) o.flip = false; drop(o, 'position');
        if (o.values) { o.values = Object.assign({}, o.values); for (const x of MOVES) delete o.values[x]; }
      }
      if ('flip' in b) o.flip = b.flip;
      if (b.use) o.use = Object.assign({}, o.use, b.use);
      return tidy(o);
    }
    function add(map, patches) {
      for (const p of patches) { const k = keyOf(p), was = map.get(k); map.delete(k); map.set(k, was ? both(was, p) : tidy(Object.assign({}, p))); }
      return map;
    }
    const empty = (it) => !['level', 'color', 'aim', 'values', 'use'].some((k) => k in it);
    // the newest change of a strip is the last one: it lies on top
    function apply(items, maps) {
      const out = new Map(items.map((it) => [keyOf(it), it]));
      for (const m of maps) for (const [k, p] of m || []) {
        const it = change(out.get(k) || place(p), p);
        out.delete(k);
        if (!empty(it)) out.set(k, it);
      }
      return [...out.values()];
    }
    // an item with its palettes' values of now (programmer.py with_palettes). profileOf(mac) -> profile id
    function resolve(it, palettes, profileOf) {
      if (!it.use) return it;
      const out = Object.assign({}, it, { values: Object.assign({}, it.values) });
      for (const [kind, id] of Object.entries(it.use)) {
        const p = palettes.get(id);
        if (!p || p.kind !== kind) continue;
        if (kind === 'color') out.color = p.color;
        else if (p.aim) { out.aim = p.aim; for (const a of MOVES) delete out.values[a]; } else {
          const got = kind === 'position' ? (p.fixtures || {})[it.mac] : (p.profiles || {})[profileOf(it.mac)];
          if (got) { Object.assign(out.values, got); if (kind === 'position') delete out.aim; }
        }
      }
      return out;
    }

    // an item that used one of these palettes, with its values in place of its name (programmer.py let_go)
    function without(it, palettes, profileOf) {
      const gone = Object.entries(it.use || {}).filter(([, id]) => palettes.has(id));
      if (!gone.length) return it;
      const out = Object.assign({}, resolve(it, palettes, profileOf), { use: Object.assign({}, it.use) });
      for (const [kind] of gone) delete out.use[kind];
      return tidy(out);
    }

    // ---------------------------------------------------------------- level and colour of what is picked
    function byStrip(items) { const m = new Map(); for (const it of items) { const k = stripOf(it); if (m.has(k)) m.get(k).push(it); else m.set(k, [it]); } return m; }
    // what: 'level' | 'color' -> {state: 'none' | 'same' | 'mixed', value, own: is there something to let go of}
    function summary(items, sel, what) {
      const by = byStrip(items), seen = new Set();
      let none = false, own = false;
      for (const p of sel) {
        const list = (by.get(stripOf(p)) || []).filter((it) => it[what] != null);
        const over = list.filter((it) => covers(it, p)).pop(), parts = list.filter((it) => !covers(it, p) && overlap(p, it));
        if (over) seen.add(over[what]); else none = true;
        for (const it of parts) seen.add(it[what]);
        if (list.some((it) => covers(p, it))) own = true;
      }
      return { state: !seen.size ? 'none' : seen.size === 1 && !none ? 'same' : 'mixed', value: seen.size ? [...seen][0] : null, own };
    }
    const setOf = (sel, what, v) => sel.map((p) => Object.assign(place(p), { [what]: v }));
    const within = (items, sel) => { const by = byStrip(sel); return items.filter((it) => (by.get(stripOf(it)) || []).some((p) => covers(p, it))); };
    // letting go: also of what only some LEDs of a picked strip have
    const letGo = (items, sel, what) => within(items, sel).filter((it) => it[what] != null).map((it) => Object.assign(place(it), { [what]: null }));

    // ---------------------------------------------------------------- held attributes
    // the values an attribute can be given, as runs [from, to]: all but those in a strobe range or one with a function of its own
    function runs(t) {
      const k = t.fine ? 256 : 1, out = [], rs = arr(t.ranges);
      if (!rs.length) return [[0, t.max]];
      for (let c = 0; c <= 255; c++) {
        const r = rs.find((x) => x.from <= c && c <= x.to);
        if (r && REFUSED.includes(r.kind)) continue;
        const last = out[out.length - 1];
        if (last && last[1] === c * k - 1) last[1] = c * k + k - 1; else out.push([c * k, c * k + k - 1]);
      }
      return out;
    }
    const sizeOf = (rs) => rs.reduce((n, r) => n + r[1] - r[0] + 1, 0);
    // the nearest value that can be given
    function nearest(rs, v) {
      let best = null;
      for (const [a, b] of rs) { const x = Math.min(b, Math.max(a, v)); if (best == null || Math.abs(x - v) < Math.abs(best - v)) best = x; }
      return best;
    }
    // a slider that only has the allowed values: its position <-> the value
    function posOf(rs, v) {
      const x = nearest(rs, v);
      let n = 0;
      for (const [a, b] of rs) { if (x <= b) return n + x - a; n += b - a + 1; }
      return n;
    }
    function valueAt(rs, pos) {
      for (const [a, b] of rs) { if (pos <= b - a) return a + pos; pos -= b - a + 1; }
      return rs.length ? rs[rs.length - 1][1] : 0;
    }
    const degOf = (v, pair, max) => pair[0] + (pair[1] - pair[0]) * v / max;
    const fromDeg = (d, pair, max) => (pair[0] === pair[1] ? 0 : Math.min(max, Math.max(0, Math.round((d - pair[0]) / (pair[1] - pair[0]) * max))));

    // the range a value is in, and the value to give for a range: the middle of a slot, the start of the others
    const rangeOf = (def, v) => def.ranges.findIndex((r) => { const c = def.fine ? v >> 8 : v; return r.from <= c && c <= r.to; });
    function rangeValue(def, r) { const c = r.kind === 'slot' ? (r.from + r.to) >> 1 : r.from; return Math.min(def.max, def.fine ? c * 256 : c); }

    const rank = (a) => { const i = MOVES.indexOf(a); return i < 0 ? 9 : i; };
    // profile id -> its attributes that can be set. id is the same for two profiles where a value means the same thing
    function attrsOf(patch) {
      const out = new Map(), profs = new Map([...arr(patch && patch.builtin), ...arr(patch && patch.custom)].map((p) => [p.id, p]));
      for (const [id, list] of Object.entries((patch && patch.attrs) || {})) {
        const ph = (profs.get(id) || {}).physical || {}, got = [];
        for (const t of arr(list)) {
          const rs = t.held ? runs(t) : [];
          if (!rs.length) continue;
          const deg = Array.isArray(ph[t.attr]) && ['pan', 'tilt', 'zoom'].includes(t.attr) ? ph[t.attr] : TURN[t.attr] || null;
          got.push({ id: JSON.stringify([t.attr, t.max, arr(t.ranges), deg]), attr: t.attr, name: t.name || t.attr, max: t.max, fine: !!t.fine, home: t.home,
            ranges: arr(t.ranges).filter((r) => !REFUSED.includes(r.kind)), runs: rs, deg });
        }
        out.set(id, got.sort((a, b) => rank(a.attr) - rank(b.attr)));
      }
      return out;
    }
    // the attributes the picked lights have: [{def, macs, profiles}], pan and tilt first
    function rowsOf(list, attrs) {
      const by = new Map();
      for (const l of list) for (const def of (l.fixture && attrs.get(l.profile)) || []) {
        const r = by.get(def.id);
        if (!r) by.set(def.id, { def, macs: [l.mac], profiles: new Set([l.profileName]) });
        else if (!r.macs.includes(l.mac)) { r.macs.push(l.mac); r.profiles.add(l.profileName); }
      }
      return [...by.values()].sort((a, b) => rank(a.def.attr) - rank(b.def.attr));
    }
    // what the resolved items hold for each fixture: Map mac -> {values, aim, flip, use}
    function holds(items) {
      const out = new Map();
      for (const it of items) {
        if (it.output !== 1 || !(it.aim || it.values || it.use)) continue;
        const h = out.get(it.mac) || { values: {}, aim: null, flip: false, use: {} };
        if (it.values && MOVES.some((a) => a in it.values)) { h.aim = null; h.flip = false; }
        Object.assign(h.values, it.values);
        if (it.aim) { h.aim = it.aim; h.flip = !!it.flip; for (const a of MOVES) delete h.values[a]; }
        for (const k of ['position', 'beam']) if (it.use && it.use[k]) h.use[k] = it.use[k];
        out.set(it.mac, h);
      }
      return out;
    }
    // a fixture's value of an attribute now: [value, 'own' | 'aim' | 'look' (one that plays turns it) | 'patch']
    function valueOf(def, l, hold, head) {
      if (hold && def.attr in hold.values) return [hold.values[def.attr], 'own'];
      if (MOVES.includes(def.attr) && head && fin(head[def.attr]) && def.deg) return [fromDeg(head[def.attr], def.deg, def.max), hold && hold.aim ? 'aim' : 'look'];
      return [fin(l.held[def.attr]) ? l.held[def.attr] : def.home, 'patch'];
    }
    // a row's value for all its fixtures. by: Map mac -> light
    function rowValue(row, by, hold, heads) {
      const got = row.macs.map((m) => valueOf(row.def, by.get(m), hold.get(m), heads[m]));
      return { same: got.every((g) => g[0] === got[0][0]), value: got[0][0], from: got.every((g) => g[1] === got[0][1]) ? got[0][1] : 'mixed', own: got.some((g) => g[1] === 'own') };
    }
    // patches that give a row a value, or (null) let go of it. What the same palette or aim gave besides stays as it is now: the
    // server lets go of a palette as soon as one of its values is set by hand
    function setHeld(row, v, by, hold, heads, attrs) {
      const a = row.def.attr, move = MOVES.includes(a);
      return row.macs.map((mac) => {
        const h = hold.get(mac), l = by.get(mac), values = {};
        if (h && move) {
          const other = (attrs.get(l.profile) || []).find((d) => MOVES.includes(d.attr) && d.attr !== a);
          if (other) { const [x, from] = valueOf(other, l, h, heads[mac]); if (from !== 'patch') values[other.attr] = x; }
        } else if (h && h.use.beam) for (const [k, x] of Object.entries(h.values)) if (!MOVES.includes(k)) values[k] = x;
        values[a] = v;
        return { mac, output: 1, values };
      });
    }
    const point = (p) => p.map((v) => Math.round(v * 1000) / 1000);
    // where the picked heads aim: {state: 'none' | 'same' (a point) | 'moves' (a path, a person) | 'mixed', point, aim, kind, n}
    function aimOf(macs, hold) {
      const got = macs.map((m) => (hold.get(m) || {}).aim || null), some = got.filter(Boolean);
      const same = some.length === got.length && some.every((p) => aimSig(p) === aimSig(some[0])), kind = same && some.length ? aimKind(some[0]) : null;
      return { state: !some.length ? 'none' : !same ? 'mixed' : kind === 'point' ? 'same' : 'moves', point: some.find(Array.isArray) || null, aim: same ? some[0] || null : null, kind, n: some.length };
    }

    // ---------------------------------------------------------------- palettes: the picked lights' values with a name
    // o: {items (resolved), sel, list (the picked lights), hold, heads, attrs} -> {value} (its part of POST ../palettes), or {no: why not}
    function paletteOf(kind, o) {
      if (!o.sel.length) return { no: 'pal_pick' };
      if (kind === 'color') { const s = summary(o.items, o.sel, 'color'); return s.state === 'same' ? { value: { color: s.value } } : { no: s.state === 'none' ? 'pal_no_color' : 'pal_mixed_color' }; }
      const fx = o.list.filter((l) => l.fixture);
      if (kind === 'position') {
        const turned = fx.filter((l) => { const h = o.hold.get(l.mac); return h && (h.aim || MOVES.some((a) => a in h.values)); }), aim = aimOf(turned.map((l) => l.mac), o.hold), fixtures = {};
        if (aim.aim) return { value: { aim: aim.aim } };
        for (const l of fx) {
          const v = {};
          for (const d of o.attrs.get(l.profile) || []) if (MOVES.includes(d.attr)) { const [x, from] = valueOf(d, l, o.hold.get(l.mac), o.heads[l.mac]); if (from !== 'patch') v[d.attr] = x; }
          if (Object.keys(v).length) fixtures[l.mac] = v;
        }
        return Object.keys(fixtures).length ? { value: { fixtures } } : { no: 'pal_no_position' };
      }
      const profiles = {}, sig = (q) => JSON.stringify(Object.keys(q).sort().map((k) => [k, q[k]]));
      for (const l of fx) {
        const h = o.hold.get(l.mac), v = {};
        for (const [a, x] of Object.entries(h ? h.values : {})) if (!MOVES.includes(a)) v[a] = x;
        if (!Object.keys(v).length) continue;
        if (profiles[l.profile] && sig(profiles[l.profile]) !== sig(v)) return { no: 'pal_mixed_beam' };
        profiles[l.profile] = v;
      }
      return Object.keys(profiles).length ? { value: { profiles } } : { no: 'pal_no_beam' };
    }
    // patches that give the picked lights a palette. The values go along: they stay when one of them is changed by hand
    function usePalette(p, sel, list, attrs) {
      if (p.kind === 'color') return sel.map((x) => Object.assign(place(x), { color: p.color, use: { color: p.id } }));
      const out = [];
      for (const l of list) {
        const defs = (l.fixture && attrs.get(l.profile)) || [], values = {};
        if (p.kind === 'position' && p.aim) { if (l.placed && l.fx && defs.some((d) => MOVES.includes(d.attr))) out.push({ mac: l.mac, output: 1, aim: p.aim, use: { position: p.id } }); continue; }
        const got = p.kind === 'position' ? (p.fixtures || {})[l.mac] : (p.profiles || {})[l.profile];
        for (const d of defs) if (got && fin(got[d.attr]) && nearest(d.runs, got[d.attr]) === got[d.attr]) values[d.attr] = got[d.attr];
        if (Object.keys(values).length) out.push({ mac: l.mac, output: 1, values, use: { [p.kind]: p.id } });
      }
      return out;
    }

    // ---------------------------------------------------------------- the picture: level and colour laid over a strip's samples
    const hex2 = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
    const dark = (l) => '000000'.repeat(Math.min(120, Math.max(1, l.n)));
    // hex: RRGGBB per sample (spread over the strip's n LEDs, the ends included); list: this strip's items, resolved
    function overlay(hex, n, list) {
      if (!list || !list.some((it) => it.color != null || it.level != null)) return hex;
      const m = Math.floor(hex.length / 6);
      const at = (led, src) => {
        let c = null, k = 1;
        for (const it of list) {
          if (it.from != null && (led < it.from || led >= it.to)) continue;
          if (it.color != null) c = it.color;
          if (it.level != null) k = it.level;
        }
        const s = c ? c.slice(1) : src;
        return k === 1 ? s : [0, 2, 4].map((j) => hex2(parseInt(s.substr(j, 2), 16) * k)).join('');
      };
      if (list.every((it) => it.from == null) && list.some((it) => it.color != null)) return at(0, '').repeat(m);      // (one colour for all of it)
      let out = '';
      for (let s = 0; s < m; s++) out += at(m > 1 ? Math.floor(s * (n - 1) / (m - 1)) : 0, hex.substr(6 * s, 6));
      return out;
    }

    // ---------------------------------------------------------------- sending: at most 8 a second, one at a time, the last one always
    // o: send({set, ...more}) -> Promise(state), done(state), fail(error), now(), later(fn, ms) -> id, cancel(id)
    function sender(o) {
      const Q = { next: null, more: null, flying: null, last: -1e9, timer: null, waits: [] };
      const idle = () => !Q.next && !Q.flying;
      const told = () => { if (idle()) for (const f of Q.waits.splice(0)) f(); };
      const forget = () => { Q.next = null; Q.more = null; if (Q.timer != null) o.cancel(Q.timer); Q.timer = null; };
      async function fly() {
        const map = Q.next, more = Q.more;
        Q.next = null; Q.more = null; Q.flying = map; Q.last = o.now();
        let got = null, err = null;
        try { got = await o.send(Object.assign({ set: [...map.values()] }, more)); } catch (e) { err = e; }
        Q.flying = null;
        if (err) { forget(); o.fail(err); } else o.done(got);
        pump(); told();
      }
      function pump() {
        if (!Q.next || Q.flying || Q.timer != null) return;
        const wait = EVERY - (o.now() - Q.last);
        if (wait > 0) Q.timer = o.later(() => { Q.timer = null; pump(); }, wait); else fly();
      }
      return {
        put(patches, more) { Q.next = add(Q.next || new Map(), patches); if (more) Q.more = Object.assign({}, Q.more, more); pump(); },
        over: () => [Q.flying, Q.next], idle,
        flush: () => (idle() ? Promise.resolve() : new Promise((r) => Q.waits.push(r))),
        drop() { forget(); told(); },
      };
    }

    // the server's sentences are in English: those a person at this page can meet, in Swedish (the others as they come)
    const SWEDISH = [
      [/^Someone changed the programmer just now, so this can't be undone\.$/, 'Någon ändrade nyss i programmeringen, så det går inte att ångra.'],
      [/^A palette it used is gone, so this can't be undone\.$/, 'En palett som användes är borta, så det går inte att ångra.'],
      [/^The file with the looks was changed by another program just now\..*$/, 'Ett annat program ändrade nyss filen med ljuslägena. Försök igen.'],
      [/^Someone changed the programmer just now\..*$/, 'Någon ändrade nyss i programmeringen. Titta på den och försök sedan igen.'],
      [/^Someone changed “(.*)” just now\..*$/, 'Någon ändrade nyss ”$1”. Titta på den och försök sedan igen.'],
      [/^“(.*)” is on the lights\. Stop it first\.$/, '”$1” spelas på lamporna. Stoppa den först.'],
      [/^There is already one called “(.*)”\.$/, 'Det finns redan en som heter ”$1”.'],
      [/^.* needs a name of at most 60 characters\.$/, 'Skriv ett namn på högst 60 tecken.'],
      [/^There is no such (look|palette|list|page|cue|cue list)\.$/, 'Den finns inte längre.'],
      [/^The cue that is on the lights can't be taken out of “(.*)”\. Go to another cue first\.$/, 'Cuen som är på lamporna kan inte tas ut ur ”$1”. Gå till en annan cue först.'],
      [/^“(.*)” is used by: (.*)\.$/, '”$1” används av: $2.'],
      [/^The cue list “(.*)” is empty\.$/, 'Cuelistan ”$1” är tom.'],
      [/^That place is empty\.$/, 'Den platsen är tom.'],
      [/^The cue list “(.*)” plays a look that isn't in the project\.$/, 'Ett ljusläge i cuelistan ”$1” finns inte längre.'],
      [/^At most (\d+) cue lists and looks can play at once\..*$/, 'Högst $1 cuelistor och ljuslägen kan spelas samtidigt. Stoppa en först.'],
      [/^At most (\d+) (lists|pages) in a project\.$/, 'Det får plats högst $1 i ett projekt.'],
      [/^.* can have at most (\d+) cues\.$/, 'En cuelista får ha högst $1 cuer.'],
      [/^Put the project on the lights first.*$/, 'Lägg projektet på lamporna först.'],
      [/^At most (\d+) (looks|palettes) in a project\.$/, 'Det får plats högst $1 i ett projekt.'],
      [/^The programmer holds at most (\d+) items\.$/, 'Programmeringen rymmer högst $1 värden.'],
      [/^The programmer is empty.*$/, 'Programmeringen är tom: ställ in något först.'],
      [/^The looks of a project can be at most 4 MB\.$/, 'Ett projekts ljuslägen får vara högst 4 MB tillsammans.'],
      [/^.*: the project has no such light\.$/, 'Någon av lamporna finns inte längre i projektet.'],
      [/^The programmer holds no pan, tilt or other fixture values\.$/, 'Programmeringen har inga värden för pan, tilt eller annat i armaturerna.'],
      // why something isn't done ("lost")
      [/^it isn't in the project any more$/, 'den finns inte längre i projektet'],
      [/^it isn't a DMX fixture$/, 'den är ingen DMX-armatur'],
      [/^it has no place in the room$/, 'den har ingen plats i rummet'],
      [/^it can't turn$/, 'den kan inte vrida sig'],
      [/^it has several light cells, and only heads with one can aim so far$/, 'den har flera ljusceller, och än så länge kan bara armaturer med en riktas'],
      [/^it has no such channel$/, 'den har ingen sådan kanal'],
      [/^it goes to (\d+) at most$/, 'den går högst till $1'],
      [/^it is in (?:a strobe range)$/, 'värdet ligger i ett strobområde'],
      [/^it is in (?:a range with a function of its own .*)$/, 'värdet ligger i ett område med en egen funktion (omstart, lampa, ljud ...)'],
    ];
    function said(text, lang) {
      const hit = lang === 'sv' && SWEDISH.find((x) => x[0].test(text));
      return hit ? text.replace(hit[0], hit[1]) : text;
    }

    return { said, SWEDISH, same, diff, touched, carry, undone, putBack, without, MOVES, isObj, arr, fin, stripOf, keyOf, place, covers, overlap, lights, has, whole, pick, join, ofGroup, picked, sameKind, everyOther, near, inside, lasso, still,
      change, both, add, apply, resolve, summary, setOf, letGo, within, byStrip, runs, sizeOf, posOf, valueAt, nearest, degOf, fromDeg, rangeOf, rangeValue, attrsOf, rowsOf, holds, valueOf, rowValue,
      setHeld, point, aimOf, aimSig, aimKind, lap, handles, dragged, movedTo, atHeight, zOf, madeOf, paletteOf, usePalette, dark, overlay, sender };
  })();
  if (typeof module === 'object' && module.exports) { module.exports = Logic; return; }

  const STR = {
    en: {
      title: 'Programmer', of: '{name}', loading: 'Reading the room…', retry: 'Try again', load_err: 'Couldn’t read the project: {msg}', offline: 'Lightshaders can’t be reached right now.',
      remote: 'The Programmer only works from the same network as Lightshaders.', no_lights: 'This project has no lights yet.', to_setup: 'Add them in Setup',
      blind: 'Blind', live: 'On the lights', go_live: 'Put it on the lights', go_blind: 'Back to Blind',
      say_blind: 'Only this page shows what you do. The button lays it over what plays on the lights, faded in over {s} s.', say_live: 'Every change shows on the lights at once. Back to Blind gives them back to what plays.',
      say_look: 'The look {name} is on too: a change to it, or to a palette it uses, shows at once.',
      undo_l: 'Undo: {what}', undo_no: 'Nothing to undo', undo_gone: 'Someone has changed that since, so it can’t be undone.', did_undo: 'Undid: {what}',
      add: 'Add', level_col: 'with the colour', cells: 'These have several light cells, and only heads with one can aim so far: {names}. Use pan and tilt for them.', gone: 'A light that is gone',
      aimed: 'Aimed at x {x}, y {y}.', cross_at: 'x {x}, y {y}', at_aim: 'Aim', keep_now: 'You are in Blind, but the heads turn there now: these are their own values.', set_fade: 'Fade…', fade_title: 'Fade of {name}, in seconds',
      upd_title: 'Update {name} now?', upd_text: 'The look {look} uses it and is on the lights, so they change at once.', upd_go: 'Update', u_live: 'the change',
      say_other: '{name} isn’t on the lights, so the programmer can’t be either.', run: 'Put {name} on the lights…',
      n_off: 'The lights are turned off, so nothing shows on them now.', n_wled: 'WLED runs the lights itself now, so nothing from here reaches them.', n_night: 'It is Night: the lights are dark.', n_rec: 'A recording is playing, so nothing from here shows on the lights until it stops.',
      is_live: 'On the lights now.', is_blind: 'In Blind now. The lights are back to what plays.',
      fade: 'Fade', fade_u: 's', fade_l: 'Fade in seconds', bad_fade: 'Give a fade of 0 to {max} seconds.', bad_num: 'Type a number.',
      clear_sel: 'Clear the picked', clear_all: 'Clear all', clear_title: 'Clear the whole programmer?', clear_text: 'The values of {n} lights go, for everyone who has this page open.', clear_live: 'It is on the lights: they go back to what plays.', clear_go: 'Clear',
      undo: 'Undo', hide: 'Hide this',
      changed: 'Last changed {time} by {who}', changed_no: 'Last changed {time}', you: 'you', empty: 'Nothing set yet',
      room: 'The room', v_plan: 'Plan', v_3d: '3D', v_list: 'List', zoom_in: 'Zoom in', zoom_out: 'Zoom out', fit: 'Fit', no_3d: 'This browser can’t show the room in 3D. Use the plan or the list.',
      plan_label: 'The room from above. Arrow keys go from light to light, Enter picks one, Shift+Enter adds it, + and − zoom.', d3_label: 'The room in 3D. To pick with the keyboard, use the list.',
      cap_live: 'The lights as they are now.', cap_blind: 'The lights as they are now, with your values over them. Only here.', cap_other: 'Not on the lights: black, with your values over it.',
      lasso: 'Lasso', lasso_plan: 'Drag round the lights you want. Without Lasso, a drag moves the plan.',
      n_sel: '{n} of {m} picked', none: 'None', all: 'All', kind: 'Same kind', other: 'Every other', near: 'Near a point…', near_r: 'm', near_l: 'Distance in metres', h_near: 'Click a point: every light within {r} m of it is picked, seen from above. Esc stops.',
      h_aim: 'Click or drag where they should point. Esc stops.', h_aim_keys: 'Arrow keys move the cross, Enter points there.', groups: 'Groups', group_pick: 'Pick the group {name}', group_gone: 'That group has no lights in this room.',
      find: 'Find a light', list: 'Lights', no_match: 'No light has that in its name.', unplaced: 'no place', part: 'some LEDs', part_of: 'LEDs {r}', far: 'can’t reach', has: 'set', strip_n: 'strip {n}', leds: '{n} LEDs',
      values: 'Values', pick_first: 'Pick lights in the room: click one, drag round several, or take a group.', pick_set: 'Pick the {n} that have values here', more: 'and {n} more',
      level: 'Level', color: 'Colour', plays: 'as it plays', mixed: 'mixed', let_go: 'Let go of {what}', level_l: 'Level in percent',
      aim_kind: 'How they aim', k_point: 'Point', k_person: 'Person', k_path: 'Path', shape: 'Shape', s_circle: 'Circle', s_line: 'Line', s_points: 'Points', middle: 'Middle', size: 'Size', size_x: 'Radius along x, metres', size_y: 'Radius along y, metres',
      from: 'From', to: 'To', pt_n: 'Point {n}', pt_add: 'Add a point', pt_del: 'Remove point {n}', back: 'There and back', time: 'One lap', bad_time: 'A lap takes from 0.5 to 600 seconds.', spread: 'Spread', bad_pct: 'Give a number from 0 to 100.', bad_size: 'Give a radius from 0 to 100 m.',
      who: 'Who', w_nearest: 'Nearest', w_first: 'First here', near_to: 'Nearest to', see_1: 'The sensor sees one person now.', see_n: 'The sensor sees {n} people now.', see_0: 'The sensor sees nobody now.', see_none: 'No people sensor is connected: set one up in Inputs › People.',
      blind_moves: 'Here you see where the movement begins. It starts when you put it on the lights.', blind_person: 'Here they point at the place you chose. They follow people when you put it on the lights.', see_other: 'They follow the sensor of the project that is on the lights.', lost_who: 'Nobody there', l_stay: 'Stay', l_go: 'Go to', at_lost: 'Waits at', h_move: 'Click or drag where the middle should be. Esc stops.', h_person: 'Click or drag the place. Esc stops.',
      move_all: 'Move it', place: 'Place', off_list: 'Dark now, because the beam could reach an area that is off limits: {names}.', off_none: 'Off limits: none of these is dark now.', off_unread: 'Dark now, because areas that are off limits can’t be read (Setup > Off limits): {names}.', off_place: 'Dark now, because their place in the room isn’t known, so they can’t be checked: {names}.', off_fault: 'Moving heads are dark now: what is off limits can’t be worked out.', pal_path: 'path', pal_person: 'person',
      points: 'Where they point', aim: 'Aim', aim_at: 'Points at', height: 'Height', h_floor: 'Floor', h_15: '1.5 m', h_own: 'Own', h_l: 'Height above the floor in metres', flip: 'Flip',
      far_list: 'Can’t reach the point: {names}. They turn as near as they can.', no_place: 'Without a place in the room: {names}. Use pan and tilt for them, or place them in Setup › Mapping.',
      other_vals: 'Fixture', from_patch: 'from the Patch', from_aim: 'from the aim', from_look: 'from the look', range: 'Range', range_pick: 'choose…', lost: 'These values can’t be used now:', bad_xy: 'Give a place from −100 to 100 m.', bad_h: 'Give a height from 0 to {max} m.',
      keep: 'Keep in the Patch…', keep_title: 'Keep these in the Patch?', keep_text: 'Pan, tilt and the other fixture values in the programmer become each fixture’s own, in Outputs › Patch: it holds them from then on, whatever plays. Level and colour don’t go along.', keep_go: 'Keep them', kept: 'Kept in the Patch.',
      pals: 'Palettes and looks', p_color: 'Colours', p_position: 'Positions', p_beam: 'Beams', looks: 'Looks', save: 'Save', no_pals: 'None saved yet.',
      save_color: 'Save the colour', save_position: 'Save the position', save_beam: 'Save the beam', save_look: 'Save a look', save_go: 'Save', saved: 'Saved {name}.', updated: 'Updated {name}. What uses it follows.', used: 'Gave the picked lights {name}.',
      pal_pick: 'Pick lights first.', pal_no_color: 'The picked lights have no colour set here.', pal_mixed_color: 'The picked lights have different colours. A palette is one colour.', pal_no_position: 'The picked lights point as the Patch says. Aim them first.',
      pal_mixed_beam: 'Two of the picked fixtures of the same kind have different values. A palette has one for each kind.', pal_no_beam: 'The picked lights have no fixture values set here.', pal_no_fit: 'None of the picked lights can take {name}.', look_nothing: 'There is nothing in the programmer to save.',
      menu: 'More for {name}', rename: 'Rename…', update: 'Update from the picked', del: 'Delete…', load: 'Load into the programmer', again: 'Record again…', rename_title: 'Rename {name}', rename_go: 'Rename',
      play: 'Play {name}', stop: 'Stop {name}', playing: 'Playing', look_n: '{n} lights', play_no: 'Only a project on the lights can play a look.', look_fade: 'Fade of {name} in seconds', loaded: 'Loaded {name}, in place of what was here.', stopped: 'Stopped {name}.', played: 'Playing {name}.',
      del_title: 'Delete {name}?', del_pal: 'What uses it keeps the value it has now.', to_list: 'Add to the cue list', cue_added: 'Added {name} last in {list}.', del_look_used: 'These use it. Their cues and places with it go too:', del_look: 'The look goes for good.', del_playing: 'It is playing now: the lights go back to what plays under it.', del_go: 'Delete', deleted: 'Deleted {name}.', uses: 'It is used by:', use_look: 'the look {name}', use_here: 'the programmer',
      again_title: 'Record {name} again?', again_text: 'It gets what the programmer holds now.', again_playing: 'It is playing, so the lights change with it.', again_go: 'Record', recorded: 'Recorded {name}.',
      pal_point: 'x {x}, y {y}', pal_heads: '{n} heads', pal_head: '1 head', pal_kinds: '{n} kinds',
      at_pan: 'Pan', at_tilt: 'Tilt', at_pan_tilt_speed: 'Pan/tilt speed', at_color_wheel: 'Colour wheel', at_color_wheel2: 'Colour wheel 2', at_gobo: 'Gobo wheel', at_gobo2: 'Gobo wheel 2', at_gobo_rotation: 'Gobo rotation',
      at_zoom: 'Zoom', at_focus: 'Focus', at_iris: 'Iris', at_prism: 'Prism', at_prism_rotation: 'Prism rotation', at_frost: 'Frost', at_effect: 'Effect', at_effect_speed: 'Effect speed',
      rk_dimmer: 'Dimmer', rk_open: 'Open', rk_closed: 'Closed', rk_slot: 'Slot', rk_rotate: 'Rotation', rk_off: 'Off', rk_none: 'None',
    },
    sv: {
      title: 'Programmering', of: '{name}', loading: 'Läser rummet…', retry: 'Försök igen', load_err: 'Kunde inte läsa projektet: {msg}', offline: 'Lightshaders går inte att nå just nu.',
      remote: 'Programmeringen fungerar bara från samma nätverk som Lightshaders.', no_lights: 'Projektet har inga lampor än.', to_setup: 'Lägg till dem i Rummet',
      blind: 'Blind', live: 'På lamporna', go_live: 'Lägg det på lamporna', go_blind: 'Tillbaka till Blind',
      say_blind: 'Bara den här sidan visar det du gör. Knappen lägger det över det som spelas på lamporna, med en toning på {s} s.', say_live: 'Varje ändring syns på lamporna direkt. Tillbaka till Blind ger tillbaka dem till det som spelas.',
      say_look: 'Ljusläget {name} är också på: ändrar du det, eller en palett det använder, syns det direkt.',
      undo_l: 'Ångra: {what}', undo_no: 'Inget att ångra', undo_gone: 'Någon har ändrat det sedan dess, så det går inte att ångra.', did_undo: 'Ångrade: {what}',
      add: 'Lägg till', level_col: 'med färgen', cells: 'De här har flera ljusceller, och än så länge kan bara armaturer med en riktas: {names}. Använd pan och tilt för dem.', gone: 'En lampa som är borta',
      aimed: 'Riktade mot x {x}, y {y}.', cross_at: 'x {x}, y {y}', at_aim: 'Riktning', keep_now: 'Du är i Blind, men armaturerna vrider sig dit nu: det här är deras egna värden.', set_fade: 'Toning…', fade_title: 'Toning för {name}, i sekunder',
      upd_title: 'Uppdatera {name} nu?', upd_text: 'Ljusläget {look} använder den och är på lamporna, så de ändras direkt.', upd_go: 'Uppdatera', u_live: 'ändringen',
      say_other: '{name} är inte på lamporna, så programmeringen kan inte vara det heller.', run: 'Lägg {name} på lamporna…',
      n_off: 'Lamporna är släckta, så inget syns på dem nu.', n_wled: 'WLED styr lamporna själv nu, så inget härifrån når dem.', n_night: 'Det är natt: lamporna är mörka.', n_rec: 'En inspelning spelas, så inget härifrån syns på lamporna förrän den slutar.',
      is_live: 'På lamporna nu.', is_blind: 'I Blind nu. Lamporna är tillbaka till det som spelas.',
      fade: 'Toning', fade_u: 's', fade_l: 'Toning i sekunder', bad_fade: 'Ange en toning på 0 till {max} sekunder.', bad_num: 'Skriv ett tal.',
      clear_sel: 'Töm de valda', clear_all: 'Töm allt', clear_title: 'Tömma hela programmeringen?', clear_text: 'Värdena för {n} lampor försvinner, för alla som har sidan öppen.', clear_live: 'Den är på lamporna: de går tillbaka till det som spelas.', clear_go: 'Töm',
      undo: 'Ångra', hide: 'Dölj det här',
      changed: 'Senast ändrat {time} av {who}', changed_no: 'Senast ändrat {time}', you: 'dig', empty: 'Inget inställt än',
      room: 'Rummet', v_plan: 'Plan', v_3d: '3D', v_list: 'Lista', zoom_in: 'Zooma in', zoom_out: 'Zooma ut', fit: 'Anpassa', no_3d: 'Webbläsaren kan inte visa rummet i 3D. Använd planen eller listan.',
      plan_label: 'Rummet uppifrån. Piltangenterna går från lampa till lampa, Enter väljer en, Skift+Enter lägger till den, + och − zoomar.', d3_label: 'Rummet i 3D. Välj med tangentbordet i listan.',
      cap_live: 'Lamporna som de är nu.', cap_blind: 'Lamporna som de är nu, med dina värden över. Bara här.', cap_other: 'Inte på lamporna: svart, med dina värden över.',
      lasso: 'Lasso', lasso_plan: 'Dra runt lamporna du vill ha. Utan Lasso flyttar du planen när du drar.',
      n_sel: '{n} av {m} valda', none: 'Inga', all: 'Alla', kind: 'Samma sort', other: 'Varannan', near: 'Nära en punkt…', near_r: 'm', near_l: 'Avstånd i meter', h_near: 'Klicka på en punkt: alla lampor inom {r} m väljs, sett uppifrån. Esc avbryter.',
      h_aim: 'Klicka eller dra dit de ska peka. Esc avbryter.', h_aim_keys: 'Piltangenterna flyttar krysset, Enter riktar dit.', groups: 'Grupper', group_pick: 'Välj gruppen {name}', group_gone: 'Den gruppen har inga lampor i rummet.',
      find: 'Hitta en lampa', list: 'Lampor', no_match: 'Ingen lampa har det i namnet.', unplaced: 'ingen plats', part: 'några lysdioder', part_of: 'lysdiod {r}', far: 'når inte', has: 'inställd', strip_n: 'slinga {n}', leds: '{n} lysdioder',
      values: 'Värden', pick_first: 'Välj lampor i rummet: klicka på en, dra runt flera eller ta en grupp.', pick_set: 'Välj de {n} som har värden här', more: 'och {n} till',
      level: 'Nivå', color: 'Färg', plays: 'som det spelas', mixed: 'olika', let_go: 'Släpp {what}', level_l: 'Nivå i procent',
      aim_kind: 'Hur de riktas', k_point: 'Punkt', k_person: 'Person', k_path: 'Bana', shape: 'Form', s_circle: 'Cirkel', s_line: 'Linje', s_points: 'Punkter', middle: 'Mitten', size: 'Storlek', size_x: 'Radie längs x, meter', size_y: 'Radie längs y, meter',
      from: 'Från', to: 'Till', pt_n: 'Punkt {n}', pt_add: 'Lägg till en punkt', pt_del: 'Ta bort punkt {n}', back: 'Fram och tillbaka', time: 'Ett varv', bad_time: 'Ett varv tar från 0,5 till 600 sekunder.', spread: 'Spridning', bad_pct: 'Ange ett tal från 0 till 100.', bad_size: 'Ange en radie från 0 till 100 m.',
      who: 'Vem', w_nearest: 'Närmast', w_first: 'Först hit', near_to: 'Nära punkt', see_1: 'Sensorn ser en person nu.', see_n: 'Sensorn ser {n} personer nu.', see_0: 'Sensorn ser ingen nu.', see_none: 'Ingen personsensor är ansluten: ställ in en i Ingångar › Personer.',
      blind_moves: 'Här syns var rörelsen börjar. Den startar när du lägger den på lamporna.', blind_person: 'Här pekar de på platsen du valde. De följer personer när du lägger det på lamporna.', see_other: 'De följer sensorn i projektet som ligger på lamporna.', lost_who: 'Ingen där', l_stay: 'Stanna', l_go: 'Gå till', at_lost: 'Väntar vid', h_move: 'Klicka eller dra dit mitten ska vara. Esc avbryter.', h_person: 'Klicka eller dra platsen. Esc avbryter.',
      move_all: 'Flytta', place: 'Plats', off_list: 'Släckta nu, för strålen kan nå ett spärrat område: {names}.', off_none: 'Spärrade områden: ingen av dem är släckt nu.', off_unread: 'Släckta nu, för spärrade områden går inte att läsa (Rummet > Spärrade områden): {names}.', off_place: 'Släckta nu, för deras plats i rummet är inte känd, så de kan inte kontrolleras: {names}.', off_fault: 'Rörliga huvuden är släckta nu: det går inte att räkna ut vad som är spärrat.', pal_path: 'bana', pal_person: 'person',
      points: 'Vart de pekar', aim: 'Rikta', aim_at: 'Pekar mot', height: 'Höjd', h_floor: 'Golvet', h_15: '1,5 m', h_own: 'Egen', h_l: 'Höjd över golvet i meter', flip: 'Vänd',
      far_list: 'Når inte punkten: {names}. De vrider sig så nära de kan.', no_place: 'Utan plats i rummet: {names}. Använd pan och tilt för dem, eller placera dem i Rummet › Placering.',
      other_vals: 'Armatur', from_patch: 'från Patch', from_aim: 'från riktningen', from_look: 'från ljusläget', range: 'Område', range_pick: 'välj…', lost: 'De här värdena kan inte användas nu:', bad_xy: 'Ange en plats från −100 till 100 m.', bad_h: 'Ange en höjd från 0 till {max} m.',
      keep: 'Behåll i Patch…', keep_title: 'Behålla det här i Patch?', keep_text: 'Pan, tilt och de andra armaturvärdena i programmeringen blir armaturernas egna, i Utgångar › Patch: de hålls därefter, vad som än spelas. Nivå och färg följer inte med.', keep_go: 'Behåll dem', kept: 'Behållet i Patch.',
      pals: 'Paletter och ljuslägen', p_color: 'Färger', p_position: 'Positioner', p_beam: 'Strålar', looks: 'Ljuslägen', save: 'Spara', no_pals: 'Inga sparade än.',
      save_color: 'Spara färgen', save_position: 'Spara positionen', save_beam: 'Spara strålen', save_look: 'Spara ett ljusläge', save_go: 'Spara', saved: 'Sparade {name}.', updated: 'Uppdaterade {name}. Det som använder den följer med.', used: 'Gav de valda lamporna {name}.',
      pal_pick: 'Välj lampor först.', pal_no_color: 'De valda lamporna har ingen färg inställd här.', pal_mixed_color: 'De valda lamporna har olika färger. En palett är en färg.', pal_no_position: 'De valda lamporna pekar som i Patch. Rikta dem först.',
      pal_mixed_beam: 'Två valda armaturer av samma sort har olika värden. En palett har ett för varje sort.', pal_no_beam: 'De valda lamporna har inga armaturvärden inställda här.', pal_no_fit: 'Ingen av de valda lamporna kan ta {name}.', look_nothing: 'Det finns inget i programmeringen att spara.',
      menu: 'Mer för {name}', rename: 'Byt namn…', update: 'Uppdatera från de valda', del: 'Ta bort…', load: 'Hämta till programmeringen', again: 'Spela in igen…', rename_title: 'Byt namn på {name}', rename_go: 'Byt namn',
      play: 'Spela {name}', stop: 'Stoppa {name}', playing: 'Spelas', look_n: '{n} lampor', play_no: 'Bara ett projekt på lamporna kan spela ett ljusläge.', look_fade: 'Toning för {name} i sekunder', loaded: 'Hämtade {name}, i stället för det som fanns här.', stopped: 'Stoppade {name}.', played: 'Spelar {name}.',
      del_title: 'Ta bort {name}?', del_pal: 'Det som använder den behåller värdet det har nu.', to_list: 'Lägg till i cuelistan', cue_added: 'La till {name} sist i {list}.', del_look_used: 'De här använder det. Deras cuer och platser med det försvinner också:', del_look: 'Ljusläget försvinner för gott.', del_playing: 'Det spelas nu: lamporna går tillbaka till det som spelas under det.', del_go: 'Ta bort', deleted: 'Tog bort {name}.', uses: 'Den används av:', use_look: 'ljusläget {name}', use_here: 'programmeringen',
      again_title: 'Spela in {name} igen?', again_text: 'Det får det som finns i programmeringen nu.', again_playing: 'Det spelas, så lamporna ändras med det.', again_go: 'Spela in', recorded: 'Spelade in {name}.',
      pal_point: 'x {x}, y {y}', pal_heads: '{n} armaturer', pal_head: '1 armatur', pal_kinds: '{n} sorter',
      at_pan: 'Pan', at_tilt: 'Tilt', at_pan_tilt_speed: 'Pan/tilt-hastighet', at_color_wheel: 'Färghjul', at_color_wheel2: 'Färghjul 2', at_gobo: 'Gobohjul', at_gobo2: 'Gobohjul 2', at_gobo_rotation: 'Goborotation',
      at_zoom: 'Zoom', at_focus: 'Fokus', at_iris: 'Iris', at_prism: 'Prisma', at_prism_rotation: 'Prismarotation', at_frost: 'Frost', at_effect: 'Effekt', at_effect_speed: 'Effekthastighet',
      rk_dimmer: 'Dimmer', rk_open: 'Öppen', rk_closed: 'Stängd', rk_slot: 'Position', rk_rotate: 'Rotation', rk_off: 'Av', rk_none: 'Ingen',
    },
  };
  if (window.Tips) window.Tips.add('programmer', STR);

  const { MOVES, isObj, arr, fin, stripOf, keyOf } = Logic;
  const KINDS = ['color', 'position', 'beam'], MAX_FADE = 60, BEAMS_FOR = 80;      // (fewer lights than this: everyone's beam on the plan)
  let host = null;
  const lang = () => (host && host.lang() === 'sv' ? 'sv' : 'en');
  function T(k, v) {
    const s = STR[lang()][k];
    return v && s ? s.replace(/\{(\w+)\}/g, (m, x) => (v[x] == null ? m : String(v[x]))) : s == null ? k : s;
  }
  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : String(v));
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid);
    return e;
  }
  function icon(id) {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    s.setAttribute('class', 'ic'); s.setAttribute('aria-hidden', 'true'); u.setAttribute('href', '#i-' + id); s.append(u);
    return s;
  }
  const say = (n, text) => { if (n.textContent !== text) n.textContent = text; };
  const attr = (n, k, v) => { if (v == null || v === false) { if (n.hasAttribute(k)) n.removeAttribute(k); } else if (n.getAttribute(k) !== String(v)) n.setAttribute(k, String(v)); };
  const show = (n, on) => { if (n.hidden === on) n.hidden = !on; };
  const fmt = (v, d) => { const s = String(+v.toFixed(d == null ? 2 : d)).replace('-', '−'); return lang() === 'sv' ? s.replace('.', ',') : s; };
  const toNum = (s) => { const x = String(s).trim().replace('−', '-').replace(',', '.'); return x === '' ? NaN : Number(x); };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  // ---------------------------------------------------------------- what the page knows
  const G = {
    on: false, pid: null, gen: 0, busy: false, err: null, loadErr: null, layout: null, patch: null, lights: [], byMac: new Map(), attrs: new Map(), floor: 2.9, revs: null,
    st: null, looks: null, pals: new Map(), seen: null, writes: 0, reading: false, again: false, q: null,
    sel: [], every: null, mode: null, cross: null, near: 1.5, tab: 'plan', lasso: true, lasso3: false, h: 0, hKind: 'floor', hot: null,
    strips: [], heads: {}, view: null, viewBox: null, viewRO: null, plan: null, hover: null, cursor: null, path: null, press: null, cycle: null, undo: null, find: '', menu: null, timer: null,
  };
  const R = {};                                          // the page's parts
  const lit = () => { const s = host.state(); return !!(s && s.project && s.project.id === G.pid); };
  const live = () => !!(G.st && G.st.live && lit());
  const nameOf = (id) => host.nameOf(id) || id;
  const lightName = (l) => l.dev + (l.many ? ' · ' + T('strip_n', { n: l.output }) : '');
  // the picked parts of a strip: [[from, to]], or null for all of it
  const partsOf = (l) => { const p = G.sel.filter((s) => stripOf(s) === stripOf(l)); return !p.length || p.some((s) => s.from == null) ? null : p.map((s) => [s.from, s.to]); };
  const pickedName = (l) => { const p = l.fixture ? null : partsOf(l); return lightName(l) + (p ? ' (' + T('part_of', { r: p.map((r) => r[0] + 1 + '–' + r[1]).join(', ') }) + ')' : ''); };
  function names(list, max, name) { const n = max || 4, s = list.slice(0, n).map(name || lightName).join(', '); return list.length > n ? s + ' ' + T('more', { n: list.length - n }) : s; }

  let derived = null;
  // everything that follows from the server's state, what isn't answered yet, and what is picked
  function D() {
    if (derived) return derived;
    const profileOf = (mac) => (G.byMac.get(mac) || {}).profile;
    const items = Logic.apply(arr(G.st && G.st.items), G.q ? G.q.over() : []), res = items.map((it) => Logic.resolve(it, G.pals, profileOf));
    const list = Logic.picked(G.sel, G.lights), hold = Logic.holds(res), heads = (G.st && G.st.heads) || {};
    const turns = (l) => l.fixture && (G.attrs.get(l.profile) || []).some((d) => MOVES.includes(d.attr));
    const movers = list.filter(turns), aimers = movers.filter((l) => l.placed && l.fx);
    derived = { items, res, by: Logic.byStrip(res), hold, heads, list, movers, aimers, noPlace: movers.filter((l) => !(l.placed && l.fx)),
      rows: Logic.rowsOf(list, G.attrs), aim: Logic.aimOf(aimers.map((l) => l.mac), hold), picked: new Set(G.sel.map(stripOf)) };
    return derived;
  }

  // ---------------------------------------------------------------- the server
  async function req(method, path, body) {
    const opts = { method, headers: { Accept: 'application/json' }, cache: 'no-store' }, by = String(host.name() || '').trim().slice(0, 40);
    let url = '/api/projects/' + encodeURIComponent(G.pid) + path;
    if (method === 'DELETE') { if (by) url += (url.includes('?') ? '&' : '?') + 'by=' + encodeURIComponent(by); } else if (method !== 'GET') { opts.body = JSON.stringify(Object.assign({}, body, by ? { by } : null)); opts.headers['Content-Type'] = 'application/json'; }
    let res, data = null;
    try { res = await fetch(url, opts); } catch (e) { throw Object.assign(new Error(T('offline')), { net: true }); }
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) {
      const d = data && data.detail, err = new Error(Logic.said(typeof d === 'string' ? d : (d && d.message) || String(res.status), host.lang()));
      err.status = res.status; err.said = d;
      throw err;
    }
    return data;
  }
  function setState(st) { if (isObj(st) && st.project === G.pid) { G.st = st; changed(); } }
  function setLooks(x) { if (isObj(x) && Array.isArray(x.palettes)) { G.looks = x; G.pals = new Map(x.palettes.map((p) => [p.id, p])); changed(); } }
  function newSender() {
    if (G.q) G.q.drop();
    const pid = G.pid, mine = () => pid === G.pid;
    G.q = Logic.sender({ now: () => performance.now(), later: (f, ms) => setTimeout(f, ms), cancel: (id) => clearTimeout(id),
      send: (b) => { G.writes++; G.sentAt = performance.now(); return req('POST', '/programmer', b); },
      done: (st) => { if (mine()) { G.writes++; setState(st); } }, fail: (e) => { if (mine()) { G.writes++; failed(e); } } });
  }
  // what: its name for Undo. Without one (the fade, a palette's name on lights that already have its value) there is none
  function put(patches, more, what) {
    if (!patches.length && !more) return;
    const was = D().items;
    G.err = null; G.q.put(patches, more); derived = null;
    if (what) noteUndo(what, Logic.diff(was, D().items), patches.map(keyOf).join()); else if (patches.length) rebase(was, D().items);
    changed();
  }

  // ---------------------------------------------------------------- undo: each change of ours, newest last
  // {what, diff: Map strip -> [its items before, after], sig, t, gest, check() -> can run() still be done, run()}
  function noteUndo(what, diff, sig, more) {
    const now = performance.now(), top = G.undos[G.undos.length - 1];
    if (sig && top && top.sig === sig && top.what === what && (G.gest ? top.gest === G.gest : now - top.t < 1200)) {      // (one drag is one change)
      for (const [k, [a, b]] of diff) { const d = top.diff.get(k); top.diff.set(k, [d ? Logic.carry(d[0], d[1], a) : a, b]); }      // (what others did to it meanwhile stays)
      top.t = now;
      return;
    }
    if (!diff.size && !(more && more.run)) return;
    G.undos.push(Object.assign({ what, diff, sig: sig || null, t: now, gest: G.gest || null }, more));
    if (G.undos.length > 50) G.undos.shift();
  }
  // a change that isn't undone by itself: what came before it can still be
  function rebase(was, now) {
    for (const [k, [a, b]] of Logic.diff(was, now)) for (const u of [...G.undos].reverse()) {
      const d = u.diff.get(k), mine = d && Logic.touched(...d), hit = d && Logic.touched(a, b).some((x) => mine.includes(x));
      if (d) u.diff.set(k, [hit ? d[0] : Logic.carry(d[0], a, b), Logic.carry(d[1], a, b)]);
      if (hit) break;
    }
  }
  async function runUndo(quiet) {
    const u = G.undos[G.undos.length - 1];
    if (!u || G.busy) return;
    const done = await act(async () => {
      const drop = () => { G.undos = G.undos.filter((x) => x !== u); };      // (it can never be done: the ones before it can)
      for (let i = 0; ; i++) {
        const back = Logic.putBack(G.st.items, u.diff);
        if (!back || (u.check && !u.check())) { drop(); throw new Error(T('undo_gone')); }
        if (!u.diff.size) break;
        try { setState(await req('POST', '/programmer', { put: back, rev: G.st.rev })); break; } catch (e) {
          if (/^A palette/.test(e.said)) drop();
          if (e.status !== 409 || /^A palette/.test(e.said) || i > 4) throw e;
          setState(await req('GET', '/programmer'));           // (something the page hasn't seen yet: look again)
        }
      }
      if (u.run) await u.run();
      G.undos = G.undos.filter((x) => x !== u);
    });
    if (done && !quiet) host.toast(T('did_undo', { what: u.what }));
  }
  // a change in one go of several values: fn(rev) does it, Undo puts the difference back. The server refuses when the page
  // hasn't seen the newest values, so nobody else's are taken for ours; again: then read them and try again
  async function step(what, fn, again) {
    for (let i = 0; ; i++) {
      const was = G.st.items;
      try { await fn(G.st.rev); } catch (e) { if (!again || e.status !== 409 || i > 4) throw e; setState(await req('GET', '/programmer')); continue; }
      noteUndo(what, Logic.diff(was, G.st.items));
      return;
    }
  }
  function failed(e) { G.errNet = !!e.net; G.err = e.message || String(e); changed(); read(); }
  // while a value is being dragged every change of ours moves the feed too: read when it is quiet
  function readSoon() { clearTimeout(G.soon); G.soon = setTimeout(read, performance.now() - (G.sentAt || -1e4) < 400 ? 400 : 40); }
  // the server's state and looks again; what was asked before a change of our own isn't used
  async function read() {
    if (!G.on || !G.pid || !G.st) return;
    if (G.reading) { G.again = true; return; }
    G.reading = true; G.again = false;
    const pid = G.pid;
    try {
      await G.q.flush();
      const at = G.writes, p = (host.state() || {}).programmer || {}, ver = lit() && p.looks != null ? p.looks + ' ' + p.look : null;       // (null: it can't be told, so they are read)
      const [st, lk] = await Promise.all([req('GET', '/programmer'), ver != null && ver === G.looksVer ? null : req('GET', '/looks')]);
      if (G.errNet) { G.errNet = false; G.err = null; changed(); }      // (it can be reached again)
      if (pid === G.pid) { if (at === G.writes && G.q.idle()) { if (lk) { setLooks(lk); G.looksVer = ver; } setState(st); } else G.again = true; }
    } catch (e) { /* (the next change, or the connection's return, reads it) */ }
    G.reading = false;
    if (G.again) setTimeout(read, 150);
  }
  // one thing at a time that isn't a value: palettes, looks, clear, live
  async function act(fn) {
    if (G.busy) return false;
    G.busy = true; G.err = null; changed();
    let ok = true;
    try { await G.q.flush(); G.writes++; await fn(); } catch (e) { ok = false; failed(e); }
    G.writes++; G.busy = false; changed();
    return ok;
  }
  async function load() {
    const pid = host.openId();
    if (!G.on || !pid || host.remote()) { changed(); return; }
    const gen = ++G.gen, other = pid !== G.pid;
    G.looksVer = null;
    if (other) { Object.assign(G, { pid, st: null, looks: null, pals: new Map(), layout: null, patch: null, lights: [], sel: [], every: null, mode: null, undos: [], err: null, cursor: null, hover: null, cross: null, find: '' }); if (R.find) R.find.value = ''; listAt = listFrom = 0; dropView(); newSender(); changed(); }
    try {
      const [layout, patch, st, looks, revs] = await Promise.all([req('GET', '/layout'), req('GET', '/fixtures'), req('GET', '/programmer'), req('GET', '/looks'), req('GET', '/patch-rev')]);
      if (gen !== G.gen || !G.on) return;
      Object.assign(G, { layout, patch, revs: [revs.rev, revs.layout_rev], loadErr: null, attrs: Logic.attrsOf(patch), lights: Logic.lights(layout, patch), floor: window.Fixture3D.floor(layout, 2.9) });
      G.byMac = new Map(G.lights.filter((l) => l.output === 1).map((l) => [l.mac, l]));
      G.sel = Logic.still(G.sel, G.lights); poses.clear();
      setLooks(looks); if (G.q.idle()) setState(st); else read();
      if (G.view) G.view.setLayout(layout, { keep: true });
      if (other && G.plan) G.plan.fitted = false;
      if (G.plan && !G.plan.fitted) fitPlan();
      R.listFor = null; changed();
    } catch (e) { if (gen === G.gen) { if (!G.st) G.loadErr = e.message || String(e); changed(); } }
  }
  // the Patch or the mapping changed elsewhere: read the room again
  function roomRevs(rev, layoutRev) { if (G.revs && rev && layoutRev && (rev !== G.revs[0] || layoutRev !== G.revs[1])) { G.revs = [rev, layoutRev]; load(); } }
  async function watch() {
    if (!G.on || !G.st || lit()) return;
    const pid = G.pid;
    try { const r = await req('GET', '/patch-rev'); if (pid === G.pid) roomRevs(r.rev, r.layout_rev); } catch (e) { /* later */ }
  }

  // ---------------------------------------------------------------- the picture
  function frames() {
    const on = lit(), over = !live(), by = over ? D().by : null;
    return G.lights.map((l, i) => { const s = on && typeof G.strips[i] === 'string' && G.strips[i] ? G.strips[i] : Logic.dark(l); return over ? Logic.overlay(s, l.n, by.get(stripOf(l))) : s; });
  }
  function headsNow() {
    const on = lit();
    if (on && live()) return G.heads;
    const out = on ? Object.assign({}, G.heads) : {};
    for (const [mac, h] of Object.entries(D().heads)) out[mac] = [h.pan, h.tilt, h.beam].map((v) => (fin(v) ? v : null));
    return out;
  }
  let picture = { frames: [], heads: {} };
  function paintRoom(headsToo) {
    if (!G.st) return;
    picture = { frames: frames(), heads: headsNow() };
    if (G.view && G.tab === '3d') { G.view.setFrame(picture.frames); if (headsToo) G.view.setHeads(picture.heads); }
    if (G.plan && G.tab === 'plan') G.plan.invalidate();
  }
  const poses = new Map();                               // light -> its beam now: worked out only when its head moves
  function beamOf(l) {
    if (!l.fx) return null;
    const h = picture.heads[l.mac], fx = h && l.output === 1 ? Object.assign({}, l.fx, { pan: h[0] == null ? l.fx.pan : h[0], tilt: h[1] == null ? l.fx.tilt : h[1], beam: h[2] == null ? l.fx.beam : h[2] }) : l.fx;
    const k = fx.pan + ',' + fx.tilt + ',' + fx.beam, was = poses.get(l.i);
    if (was && was.k === k) return was;
    const F = window.Fixture3D, p = F.pose(fx, l.mount, l.at), hit = F.hit(p.lens, p.dir, G.floor), b = { k, half: p.half, dir: p.dir, on: hit.plane === 'floor' && hit.d < 40 ? hit.p : null, d: hit.d };
    poses.set(l.i, b);
    return b;
  }

  // ---------------------------------------------------------------- picking
  function select(sel, quiet) {
    G.sel = sel;
    changed();
    const a = D().aim;
    if (a.aim) heightFrom(a.aim);
    if (!quiet) host.announce(T('n_sel', { n: D().list.length, m: G.lights.length }));
  }
  function pickLights(hits, add, lasso) { G.every = null; select(Logic.pick(G.sel, hits, add, lasso)); }
  function takeSel(sel, add) { G.every = null; select(add ? Logic.join(G.sel, sel) : sel); }
  const adds = (e) => G.adding || !!(e && (e.shiftKey || e.ctrlKey || e.metaKey));
  function setMode(m) {
    G.mode = G.mode === m ? null : m;
    if (G.mode && G.tab === 'list') setTab('plan');
    if (G.mode) { const d = D().aim, a = d.aim ? Logic.madeOf(d.aim, 'point', null, null, 0, 0) : d.point; G.cross = a && G.mode === 'aim' ? a.slice(0, 2) : middle(); }
    changed();
    if (G.mode && G.tab === 'plan' && G.plan) G.plan.canvas.focus({ preventScroll: true });
  }
  function middle() { const b = bounds(); return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; }
  function pickNear(p, add) { G.mode = null; takeSel(Logic.near(G.lights, p, G.near), add); }

  // ---------------------------------------------------------------- aiming
  const aimZ = () => G.floor - G.h;
  function heightFrom(a) { const h = Math.round((G.floor - Logic.zOf(a, G.floor)) * 1000) / 1000; G.h = h; G.hKind = Math.abs(h) < 0.005 ? 'floor' : Math.abs(h - 1.5) < 0.005 ? '1.5' : 'own'; }
  function aimAt(xy, done) {
    const d = D();
    if (!d.aimers.length) return;
    const at = [clamp(xy[0], -100, 100), clamp(xy[1], -100, 100)], p = d.aim.state === 'moves' ? Logic.movedTo(d.aim.aim, at) : Logic.point([...at, aimZ()]);
    if (done && G.mode === 'aim') { G.mode = null; changed(); }
    if (done && d.aim.aim && Logic.aimSig(d.aim.aim) === Logic.aimSig(p)) return;      // (the drag has sent it)
    aimBy(p);
    if (done && Array.isArray(p)) host.announce(T('aimed', { x: fmt(p[0], 1), y: fmt(p[1], 1) }));
  }
  function aimBy(aim) { const d = D(); put(d.aimers.map((l) => Object.assign({ mac: l.mac, output: 1, aim }, (d.hold.get(l.mac) || {}).flip ? { flip: true } : null)), null, T('aim')); }
  function setHeight(kind, h) { G.hKind = kind; G.h = h; const a = D().aim; if (a.state === 'same') aimAt(a.point, false); else if (a.state === 'moves') aimBy(Logic.atHeight(a.aim, aimZ(), G.h)); else changed(); }
  // the way of aiming the panel shows: the picked heads', else the one chosen last
  const kindNow = (a) => a.kind || (G.aimKind === 'point' ? 'point' : a.state === 'none' || a.state === 'mixed' ? 'point' : G.aimKind);
  function aimAs(kind, shape) {
    const a = D().aim, h = kind === 'person' && a.kind !== 'person' && G.h < 0.005 ? 1.2 : G.h;
    if (a.kind === kind && (kind !== 'path' || a.aim.path === shape)) return;
    G.mode = null;
    if (kind === 'point' && !a.aim) { changed(); return; }
    const mid = middle(), aim = Logic.madeOf(a.aim || a.point, kind, shape || 'circle', [mid[0], mid[1], aimZ()], G.floor - h, h);
    aimBy(aim); heightFrom(aim); changed();
  }

  // who the sensor sees, read once a second while the picked heads follow somebody
  async function seePeople() {
    if (!G.on || G.seeing || document.hidden) return;
    if (!lit() || D().aim.kind !== 'person') { if (G.people) { G.people = null; if (G.view && G.view.setPeople) G.view.setPeople([]); changed(); } return; }
    G.seeing = true;
    try { const r = await fetch('/api/people', { cache: 'no-store' }), x = r.ok ? await r.json() : null; if (x) { G.people = arr(x.people).filter((p) => p.here); G.sensor = !!x.sensor; if (G.view && G.view.setPeople) G.view.setPeople(G.people); changed(); } } catch (e) { /* the next time */ }
    G.seeing = false;
  }
  // the heads that are dark because of an area that is off limits (offlimits.js), when the project is on the lights
  const offNow = () => (lit() && window.OffLimits ? window.OffLimits.dark() : []);

  // ---------------------------------------------------------------- the plan
  const INK = (a) => window.theme.color('--stage-text', a), ACC = (a) => window.theme.color('--stage-accent', a);
  function bounds() {
    const room = G.layout && G.layout.room;
    let b = room && room.size ? [0, 0, room.size[0], room.size[1]] : null;
    if (!b) { b = [Infinity, Infinity, -Infinity, -Infinity]; for (const l of G.lights) for (const p of l.pts) b = [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])]; }
    return b[0] <= b[2] ? b : [0, 0, 5, 5];
  }
  function fitPlan() {
    if (!G.plan || !G.lights.length) return;
    const b = bounds();
    if (G.plan.fit(b)) G.plan.fit([b[0], b[1], b[2] + 44 / G.plan.v.s, b[3]]);       // (room for the zoom buttons)
  }
  const markR = () => clamp(G.plan.v.s * 0.09, 3, 8);
  function hitsAt(sx, sy) {
    const out = [], v = G.plan, r = markR();
    for (const l of G.lights) {
      let d = Infinity, a = null;
      for (const p of l.pts) { const q = v.toS(p); d = Math.min(d, a ? segDist(sx, sy, a, q) : Math.hypot(sx - q[0], sy - q[1])); a = q; }
      if (d <= (l.fx ? r + 5 : 8)) out.push([d, l]);
    }
    return out.sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  }
  function segDist(x, y, a, b) { const dx = b[0] - a[0], dy = b[1] - a[1], q = dx * dx + dy * dy, t = q ? clamp(((x - a[0]) * dx + (y - a[1]) * dy) / q, 0, 1) : 0; return Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t); }
  function planClick(e, sx, sy) {
    const hits = hitsAt(sx, sy), add = adds(e);
    // lights over each other: a click again at the same place takes the next one
    let n = 0;
    if (!add && hits.length > 1) { const c = G.cycle; n = c && Math.hypot(c.x - sx, c.y - sy) < 6 && Logic.has(G.sel, hits[c.n % hits.length]) ? (c.n + 1) % hits.length : 0; G.cycle = { x: sx, y: sy, n }; }
    G.cursor = hits.length ? hits[n].i : null;
    pickLights(hits.length ? [hits[n]] : [], add);
  }
  const handlesNow = () => { const a = D().aim; return a.state === 'same' ? [{ k: 'aim', p: a.point }] : a.state === 'moves' ? Logic.handles(a.aim) : []; };
  const onHandle = (sx, sy) => { let hit = null, near = 14; for (const h of handlesNow()) { const q = G.plan.toS(h.p), d = Math.hypot(q[0] - sx, q[1] - sy); if (d < near) { near = d; hit = h; } } return hit; };
  function planPointer(type, e, sx, sy) {
    const v = G.plan, w = type === 'leave' ? null : v.toW(sx, sy), P = G.press;
    if (type === 'down') {
      if (G.mode === 'aim') { G.press = { kind: 'aim' }; G.cross = w; aimAt(w, false); return true; }
      if (G.mode === 'near') { G.press = { kind: 'near' }; G.cross = w; return true; }
      const hold = adds(e) ? null : onHandle(sx, sy);
      if (hold) { heightFrom(D().aim.aim); G.press = hold.k === 'aim' ? { kind: 'aim' } : { kind: 'handle', k: hold.k }; return true; }
      if (!G.lasso && !e.shiftKey) return 'pan';
      G.press = { kind: 'lasso', x: sx, y: sy }; G.path = [w];
      return true;
    }
    if (type === 'move' && P) {
      if (P.kind === 'aim') { G.cross = w; aimAt(w, false); } else if (P.kind === 'handle') { const a = D().aim; if (a.state === 'moves') aimBy(Logic.dragged(a.aim, P.k, [clamp(w[0], -100, 100), clamp(w[1], -100, 100)])); } else if (P.kind === 'near') { G.cross = w; v.invalidate(); } else { if (Math.hypot(sx - P.x, sy - P.y) > 4) P.moved = true; G.path.push(w); v.invalidate(); }
    } else if (type === 'up' && P) {
      const path = G.path, cancel = e.type === 'pointercancel';
      G.press = null; G.path = null;
      if (P.kind === 'handle') host.announce(T('cross_at', { x: fmt(w[0], 1), y: fmt(w[1], 1) }));
      else if (P.kind === 'aim') { if (!cancel) aimAt(w, true); else if (G.mode === 'aim') { G.mode = null; changed(); } }
      else if (P.kind === 'near') { if (!cancel) pickNear(w, adds(e)); } else if (!cancel) { if (P.moved) pickLights(Logic.lasso(G.lights, path), adds(e), true); else planClick(e, sx, sy); }
      v.invalidate();
    } else if (type === 'click-empty') planClick(e, sx, sy);
    else if (type === 'hover') {
      if (G.mode) { G.cross = w; v.setCursor('crosshair'); v.invalidate(); return false; }
      const l = hitsAt(sx, sy)[0], i = l ? l.i : null;
      v.setCursor(onHandle(sx, sy) ? 'move' : l ? 'pointer' : G.lasso ? 'crosshair' : 'grab');
      if (i !== G.hover) { G.hover = i; v.invalidate(); }
    } else if (type === 'leave' && G.hover != null) { G.hover = null; v.invalidate(); }
    return false;
  }
  const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  function planKey(e) {
    const a = ARROWS[e.key];
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { takeSel(G.lights.map(Logic.whole)); e.preventDefault(); return true; }
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    if (G.mode && a) { const st = e.shiftKey ? 0.5 : 0.1, c = G.cross || middle(); G.cross = [c[0] + a[0] * st, c[1] + a[1] * st]; host.announce(T('cross_at', { x: fmt(G.cross[0], 1), y: fmt(G.cross[1], 1) })); G.plan.invalidate(); e.preventDefault(); return true; }
    if (G.mode && e.key === 'Enter') { if (G.mode === 'aim') aimAt(G.cross, true); else pickNear(G.cross, e.shiftKey); e.preventDefault(); return true; }
    if (a) {                                             // the nearest light that way: along the arrow counts once, across it twice
      const from = G.cursor == null ? null : G.lights[G.cursor];
      let best = null, bd = Infinity;
      for (const l of G.lights) {
        if (l === from) continue;
        const dx = l.at[0] - (from ? from.at[0] : 0), dy = l.at[1] - (from ? from.at[1] : 0), on = dx * a[0] + dy * a[1], across = Math.abs(dx * a[1]) + Math.abs(dy * a[0]);
        if (from && on <= 1e-6) continue;
        const d = from ? on + 2 * across : Math.hypot(dx, dy);
        if (d < bd) { bd = d; best = l; }
      }
      if (best) { G.cursor = best.i; host.announce(lightName(best)); G.plan.invalidate(); }
      e.preventDefault(); return true;
    }
    if (e.key === 'Enter' && G.cursor != null) { pickLights([G.lights[G.cursor]], e.shiftKey); e.preventDefault(); return true; }
    if (e.key === 'f' || e.key === 'F') { fitPlan(); e.preventDefault(); return true; }
    return false;
  }
  function paintPlan(ctx, view) {
    if (!G.lights.length) return;
    const d = D(), v = view.v, r = markR(), f = picture.frames, step = Math.max(1, Math.ceil(G.lights.reduce((n, l) => n + l.pts.length, 0) / 6000));
    const colour = (hex, k, n) => { const m = hex.length / 6; return '#' + hex.substr(6 * (n > 1 ? Math.round(k * (m - 1) / (n - 1)) : 0), 6); };      // colour-ok: the lights' own colours
    if (window.OffLimits && arr(G.layout.limits).length) window.OffLimits.paint(ctx, view, G.layout.limits);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const off = new Set(offNow());
    // the beams, under everything: the picked lights' always, everyone's when there are few
    for (const l of G.lights) {
      const on = d.picked.has(stripOf(l)), b = l.fx && l.fx.light !== false && (on || G.lights.length < BEAMS_FOR) ? beamOf(l) : null;
      if (!b || !b.on) continue;
      const p = view.toS(l.at), q = view.toS(b.on), hex = f[l.i] || '000000', dark = off.has(l.mac) || hex.slice(0, 6) === '000000';
      ctx.globalAlpha = on ? 0.9 : 0.4; ctx.strokeStyle = dark ? INK(0.4) : '#' + hex.slice(0, 6);      // colour-ok: the light's own colour
      ctx.lineWidth = on ? 1.5 : 1;
      ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
      const rr = clamp(b.d * Math.tan(b.half) * v.s, 2, 400);
      ctx.beginPath(); ctx.arc(q[0], q[1], rr, 0, 2 * Math.PI); ctx.stroke();
      if (!dark) { ctx.globalAlpha = on ? 0.28 : 0.12; ctx.fillStyle = ctx.strokeStyle; ctx.fill(); }
      ctx.globalAlpha = 1;
    }
    for (const l of G.lights) {
      const on = d.picked.has(stripOf(l)), hex = f[l.i] || Logic.dark(l), s = l.pts.map(view.toS), n = s.length;
      if (l.fx || n < 2 || s.every((q) => Math.hypot(q[0] - s[0][0], q[1] - s[0][1]) < 3)) {       // (a strip that hangs straight down is a dot from above)
        const p = s[0] || view.toS(l.at), bad = off.has(l.mac) || d.heads[l.mac] && d.heads[l.mac].ok === false;
        ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, 2 * Math.PI); ctx.fillStyle = off.has(l.mac) ? window.theme.color('--stage') : '#' + hex.slice(0, 6); ctx.fill();      // colour-ok: the light's own colour
        ctx.setLineDash(l.placed ? [] : [2, 3]); ctx.lineWidth = on ? 1 : 1.5; ctx.strokeStyle = INK(on ? 0.9 : 0.55); ctx.stroke(); ctx.setLineDash([]);
        if (on) { ctx.beginPath(); ctx.arc(p[0], p[1], r + 3.5, 0, 2 * Math.PI); ctx.lineWidth = 2; ctx.strokeStyle = ACC(1); ctx.stroke(); }
        if (bad) { ctx.fillStyle = ACC(1); ctx.font = window.theme.font('text', 14, 600); ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.fillText('!', p[0], p[1] - r - 5); }
        continue;
      }
      const line = (w, c) => { ctx.lineWidth = w; ctx.strokeStyle = c; ctx.beginPath(); s.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.stroke(); };
      if (on) {                                             // (only the picked part of it)
        for (const [a, b] of partsOf(l) || [[0, l.n]]) {
          const at = (i) => Math.max(0, Math.min(n - 1, Math.round(i / Math.max(1, l.n - 1) * (n - 1)))), q = s.slice(at(a), at(b - 1) + 1), draw = (w, c) => { ctx.lineWidth = w; ctx.strokeStyle = c; ctx.beginPath(); q.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); if (q.length === 1) ctx.lineTo(q[0][0] + 0.1, q[0][1]); ctx.stroke(); };
          draw(11, ACC(1)); draw(8, window.theme.color('--stage'));
        }
      }
      line(5, INK(0.28));
      if (!/[1-9a-f]/.test(hex)) continue;
      for (let i = 0; i < n - 1; i += step) {
        const q = s[Math.min(n - 1, i + step)], c = colour(hex, i + step / 2, n);
        ctx.lineWidth = 4; ctx.strokeStyle = c; ctx.beginPath(); ctx.moveTo(s[i][0], s[i][1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
      }
    }
    if (G.cursor != null && G.lights[G.cursor] && document.activeElement === view.canvas) { const p = view.toS(G.lights[G.cursor].at); ctx.setLineDash([3, 3]); ctx.lineWidth = 1.5; ctx.strokeStyle = INK(1); ctx.strokeRect(p[0] - r - 7, p[1] - r - 7, 2 * r + 14, 2 * r + 14); ctx.setLineDash([]); }
    paintNames(ctx, view, d, r);
    const aim = d.aim;
    if (aim.state === 'same') { const q = view.toS(aim.point); cross(ctx, q, 9, ACC(1), INK(1)); }
    if (aim.kind === 'person') for (const p of arr(G.people)) { const q = view.toS([p.x, p.y]); ctx.beginPath(); ctx.arc(q[0], q[1], clamp(0.25 * v.s, 6, 24), 0, 2 * Math.PI); ctx.fillStyle = INK(0.25); ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = INK(0.9); ctx.stroke(); }
    if (aim.state === 'moves') paintMove(ctx, view, aim.aim);
    if (G.mode && G.cross) {
      const q = view.toS(G.cross); cross(ctx, q, 7, INK(0.95), null);
      if (G.mode === 'near') { ctx.beginPath(); ctx.arc(q[0], q[1], G.near * v.s, 0, 2 * Math.PI); ctx.fillStyle = INK(0.08); ctx.fill(); ctx.setLineDash([5, 4]); ctx.lineWidth = 1.5; ctx.strokeStyle = INK(0.9); ctx.stroke(); ctx.setLineDash([]); }
    }
    if (G.path && G.path.length > 1) { ctx.beginPath(); G.path.forEach((p, i) => { const q = view.toS(p); if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); }); ctx.closePath(); ctx.fillStyle = INK(0.08); ctx.fill(); ctx.setLineDash([5, 4]); ctx.lineWidth = 1.5; ctx.strokeStyle = INK(0.9); ctx.stroke(); ctx.setLineDash([]); }
  }
  function paintMove(ctx, view, a) {
    if (a.path) {
      ctx.beginPath(); Logic.lap(a).forEach((p, i) => { const q = view.toS(p); if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); });
      ctx.lineWidth = 4; ctx.strokeStyle = window.theme.color('--stage', 0.8); ctx.stroke(); ctx.lineWidth = 2; ctx.strokeStyle = ACC(1); ctx.stroke();
    }
    ctx.font = window.theme.font('text', 12, 600); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    for (const h of Logic.handles(a)) {
      const q = view.toS(h.p), text = h.k === 'to' ? T('near_to') : h.k === 'lost' ? T('at_lost') : a.path === 'points' ? String(h.k + 1) : '';
      if (h.k === 'at' || a.person) cross(ctx, q, 9, ACC(1), INK(1));
      else { ctx.beginPath(); ctx.arc(q[0], q[1], 6, 0, 2 * Math.PI); ctx.fillStyle = window.theme.color('--stage'); ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = ACC(1); ctx.stroke(); }
      if (text) { const y = q[1] + (h.k === 'lost' ? 13 : -12); ctx.lineWidth = 3; ctx.strokeStyle = window.theme.color('--stage', 0.85); ctx.strokeText(text, q[0] + 13, y); ctx.fillStyle = INK(1); ctx.fillText(text, q[0] + 13, y); }
    }
  }
  function cross(ctx, q, r, c, dot) {
    ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(q[0], q[1], r, 0, 2 * Math.PI);
    for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { ctx.moveTo(q[0] + x * (r - 3), q[1] + y * (r - 3)); ctx.lineTo(q[0] + x * (r + 6), q[1] + y * (r + 6)); }
    ctx.stroke();
    if (dot) { ctx.beginPath(); ctx.arc(q[0], q[1], 2, 0, 2 * Math.PI); ctx.fillStyle = dot; ctx.fill(); }
  }
  // names where there is room for them: the one under the pointer, a few picked ones, the rest when there are few or it is zoomed in
  function paintNames(ctx, view, d, r) {
    const taken = [], rank = (l) => (l.i === G.hover || l.i === G.cursor ? 0 : d.picked.has(stripOf(l)) ? 1 : 2), v = view.v;
    ctx.font = window.theme.font('text', 12, 400); ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.lineWidth = 3;
    const most = G.lights.length <= 60 || v.s >= 60 ? 2 : d.picked.size <= 30 ? 1 : 0, all = G.lights.filter((l) => rank(l) <= most).sort((a, b) => rank(a) - rank(b));
    for (const l of all) {
      if (taken.length > 120) break;
      const p = view.toS(l.at);
      if (p[0] < 0 || p[1] < 0 || p[0] > v.w || p[1] > v.h) continue;
      const s = lightName(l), w = ctx.measureText(s).width, x = clamp(p[0] - w / 2, 4, Math.max(4, v.w - w - 4)), y = clamp(p[1] + (l.fx ? r + 14 : 14), 8, v.h - 8),      // (under the light)
        box = [x - 2, y - 8, x + w, y + 8];
      if (rank(l) && taken.some((t) => box[0] < t[2] && t[0] < box[2] && box[1] < t[3] && t[1] < box[3])) continue;
      taken.push(box);
      ctx.strokeStyle = window.theme.color('--stage', 0.85); ctx.strokeText(s, x, y); ctx.fillStyle = INK(rank(l) < 2 ? 1 : 0.62); ctx.fillText(s, x, y);
    }
  }
  function mountPlan() {
    if (G.plan || !R.plan || !window.Mapping) return;
    G.plan = window.Mapping.createPlanView(R.plan, { getModel: () => ({ tubes: [], room: G.layout ? G.layout.room : null }), paint: paintPlan, onFirstSize: fitPlan, onPointer: planPointer, onKey: planKey, focusable: true });
    G.plan.canvas.tabIndex = 0; G.plan.canvas.setAttribute('role', 'application');
    G.plan.canvas.addEventListener('focus', () => G.plan && G.plan.invalidate()); G.plan.canvas.addEventListener('blur', () => G.plan && G.plan.invalidate());
  }

  // ---------------------------------------------------------------- 3D (view3d.js)
  function mountView() {
    if (G.view || !R.d3 || !G.layout || !G.lights.length || !window.View3D) return;
    G.viewBox = el('div', { class: 'v3d-host', role: 'group', 'aria-label': T('d3_label') });
    R.d3.replaceChildren(G.viewBox);
    let settings = null, view = null;
    try { settings = JSON.parse(host.store.get('pgV3d') || 'null'); } catch (e) { settings = null; }
    try { view = window.View3D.mount(G.viewBox, { layout: G.layout, settings: settings || undefined, strings: host.v3Strings(), hint: false, roomHeight: G.floor, onSettingsChange: (s) => host.store.set('pgV3d', JSON.stringify(s)), onLost: () => { dropView(); no3d(); } }); } catch (e) { view = null; }
    if (!view || !view.supported) { no3d(); return; }
    G.view = view;
    const at = (hits) => hits.map((i) => G.lights[i]).filter(Boolean);
    view.onPick = ({ hits, add, lasso }) => pickLights(at(hits), add || G.adding, lasso);
    view.onPoint = (p, done) => { G.cross = p; if (G.mode === 'aim') aimAt(p, done); else if (G.mode === 'near' && done) pickNear(p, false); };
    let first = true;
    const fit = () => { if (!G.view || G.viewBox.clientWidth < 40) return; G.view.resize(); if (first) { first = false; G.view.frameAll(); } };
    if (window.ResizeObserver) { G.viewRO = new ResizeObserver(fit); G.viewRO.observe(G.viewBox); }
    setTimeout(fit, 0);
  }
  function no3d() { R.d3.replaceChildren(el('p', { class: 'pg-no3d', text: T('no_3d') })); }
  function dropView() { if (G.viewRO) { G.viewRO.disconnect(); G.viewRO = null; } if (G.view) { try { G.view.destroy(); } catch (e) { /* gone */ } G.view = null; } if (G.viewBox) { G.viewBox.remove(); G.viewBox = null; } }
  function tellView() {
    if (!G.view || G.tab !== '3d') return;
    const d = D(), a = d.aim.aim, aim = d.aim.state === 'same' ? d.aim.point : a && !(a.person === 'first' && a.lost === 'stay') ? Logic.madeOf(a, 'point', null, null, Logic.zOf(a, G.floor), 0) : null;
    G.view.setPicking(G.mode ? 'point' : 'select'); G.view.setLasso(G.lasso3 && !G.mode); G.view.setPointHeight(G.mode === 'near' ? G.floor : aimZ());
    G.view.setSelection(d.list.map((l) => l.i)); G.view.setAim(aim, a && a.path ? Logic.lap(a) : null); if (G.view.setDark) G.view.setDark(offNow());
  }
  function setTab(tab) {
    G.tab = tab; host.store.set('pgTab', tab);
    if (tab === '3d') { show(R.d3, true); mountView(); }
    if (tab === 'list') G.mode = null;
    changed();
  }

  // ---------------------------------------------------------------- the page's parts
  const btn = (cls, text, onclick, more) => el('button', Object.assign({ type: 'button', class: 'btn ' + cls, text, onclick }, more));
  const iconBtn = (id, label, onclick, more) => el('button', Object.assign({ type: 'button', class: 'icon-only icon-small', 'aria-label': label, title: label, onclick }, more), icon(id));
  // a number field: Enter or leaving it gives the number; Escape puts back what it said
  function numField(o) {
    const f = el('input', { type: 'text', inputmode: 'decimal', class: 'num-input ' + (o.cls || ''), 'aria-label': o.label, autocomplete: 'off', spellcheck: 'false', 'data-k': o.k, id: o.id, 'data-help': o.help });
    let was = '';
    const give = () => {
      if (f.value.trim() === was) return;
      if (o.empty && !f.value.trim()) { was = ''; o.set(null); return; }
      const v = toNum(f.value);
      if (!isFinite(v) || v < o.min || v > o.max) { host.toast(isFinite(v) ? o.bad : T('bad_num'), true); f.value = was; return; }
      was = f.value.trim(); o.set(v);
    };
    f.addEventListener('focus', () => { was = f.value.trim(); f.select(); });
    f.addEventListener('change', give);
    f.addEventListener('keydown', (e) => { if (e.key === 'Enter') { give(); was = f.value.trim(); f.select(); e.preventDefault(); } else if (e.key === 'Escape') { f.value = was; f.select(); e.stopPropagation(); } });
    f.put = (s, hint) => { if (document.activeElement === f && f.value.trim() !== was) return; if (f.value !== s) { f.value = s; was = s; } attr(f, 'placeholder', hint); };
    return f;
  }
  // a slider being dragged isn't moved by an answer
  function heat(input, k) {
    input.addEventListener('pointerdown', () => { G.hot = k; });
    for (const ev of ['pointerup', 'pointercancel', 'change', 'blur']) input.addEventListener(ev, () => { if (G.hot === k) { G.hot = null; changed(); } });
  }
  const xBtn = (what, onclick, k) => iconBtn('close', T('let_go', { what }), onclick, { class: 'icon-only icon-small pg-x', 'data-k': k, 'data-help': 'programmer.let_go' });

  function build() {
    const root = host.root;
    for (const k of Object.keys(R)) delete R[k];
    dropView();
    if (G.plan) { G.plan.destroy && G.plan.destroy(); G.plan = null; }
    closeMenu();
    R.project = el('span', { class: 'pg-project' });
    R.by = el('p', { class: 'pg-by' });
    // the line that says whether the lights follow, always there
    R.dot = el('span', { class: 'dot' });
    R.where = el('strong', { class: 'pg-where' });
    R.saysWhere = el('p', { class: 'pg-says', id: 'pgSays' });
    R.liveBtn = btn('', '', goLive, { 'aria-describedby': 'pgSays', 'data-k': 'live' });
    R.runBtn = btn('btn-small', '', () => host.runOnLights(G.pid), { 'data-k': 'run' });
    R.fade = numField({ label: T('fade_l'), k: 'fade', id: 'pgFade', min: 0, max: MAX_FADE, bad: T('bad_fade', { max: MAX_FADE }), help: 'programmer.fade', set: (v) => put([], { fade: Math.round(v * 100) / 100 }) });
    R.clearSel = btn('btn-small', T('clear_sel'), () => clearSel(), { 'data-k': 'clearsel' });
    R.clearAll = btn('btn-small btn-danger', T('clear_all'), clearAll, { 'data-k': 'clearall' });
    R.bar = el('div', { class: 'pg-bar' }, el('div', { class: 'pg-state' }, R.dot, R.where, R.liveBtn), R.saysWhere, R.runBtn);
    R.undo = btn('btn-small', T('undo'), () => runUndo(), { 'data-k': 'undo', 'data-help': 'programmer.undo' });
    R.tools = el('div', { class: 'pg-tools' }, el('label', { class: 'pg-fade' }, el('span', { text: T('fade'), 'data-help': 'programmer.fade' }), R.fade, el('span', { class: 'pg-unit', text: T('fade_u') })), R.undo, R.clearSel, R.clearAll);
    const head = el('header', { class: 'view-head pg-head' }, el('h1', { class: 'view-title', id: 'pgHeading', text: T('title') }), R.project, R.by, R.tools);
    R.note = el('p', { class: 'banner pg-note', hidden: true });
    R.errText = el('p', {}); R.err = el('div', { class: 'pg-line pg-err', role: 'alert', hidden: true }, R.errText, iconBtn('close', T('hide'), () => { G.err = null; changed(); }));

    // the room
    R.tabs = {};
    const seg = el('div', { class: 'seg pg-tabs', role: 'group', 'aria-label': T('room') }, ['plan', '3d', 'list'].map((k) => (R.tabs[k] = el('button', { type: 'button', text: T('v_' + k), 'data-k': 'tab-' + k, 'data-help': 'programmer.v_' + k, onclick: () => setTab(k) }))));
    R.count = el('strong', { class: 'pg-count' });
    R.add = btn('btn-small pg-add', T('add'), () => { G.adding = !G.adding; changed(); }, { 'data-k': 'add', 'data-help': 'programmer.add' });
    R.none = btn('btn-small', T('none'), () => { G.every = null; select([]); }, { 'data-k': 'none' });
    R.all = btn('btn-small', T('all'), () => takeSel(G.lights.map(Logic.whole)), { 'data-k': 'all' });
    R.kind = btn('btn-small', T('kind'), () => takeSel(Logic.sameKind(G.sel, G.lights)), { 'data-k': 'kind' });
    R.other = btn('btn-small', T('other'), () => { const r = Logic.everyOther(G.every, G.sel, G.lights); select(r.sel); G.every = r.base; }, { 'data-k': 'other' });
    R.near = btn('btn-small', T('near'), () => setMode('near'), { 'data-k': 'near' });
    R.nearR = numField({ label: T('near_l'), k: 'nearr', min: 0.1, max: 100, bad: T('bad_num'), set: (v) => { G.near = v; changed(); } });
    R.nearBox = el('span', { class: 'pg-near', hidden: true }, R.nearR, el('span', { class: 'pg-unit', text: T('near_r') }));
    R.lasso = btn('btn-small', T('lasso'), () => { if (G.tab === '3d') G.lasso3 = !G.lasso3; else { G.lasso = !G.lasso; host.store.set('pgLasso', G.lasso ? '1' : '0'); } changed(); }, { 'data-k': 'lasso' });
    R.groups = el('div', { class: 'pg-groups', role: 'group', 'aria-label': T('groups') });
    R.plan = el('div', { class: 'pg-plan' }); R.d3 = el('div', { class: 'pg-3d', hidden: true });
    R.zoom = el('div', { class: 'pg-zoom' }, iconBtn('plus', T('zoom_in'), () => G.plan && G.plan.zoomAt(G.plan.v.w / 2, G.plan.v.h / 2, 1.25)), el('button', { type: 'button', class: 'icon-only icon-small', 'aria-label': T('zoom_out'), title: T('zoom_out'), text: '−', onclick: () => G.plan && G.plan.zoomAt(G.plan.v.w / 2, G.plan.v.h / 2, 0.8) }),
      iconBtn('fit', T('fit'), () => { if (G.tab === '3d') { if (G.view) G.view.frameAll(); } else fitPlan(); }));
    R.find = el('input', { type: 'search', class: 'input', placeholder: T('find'), 'aria-label': T('find'), autocomplete: 'off', oninput: () => { G.find = R.find.value; R.listFor = null; changed(); }, onkeydown: (e) => { if (e.key === 'ArrowDown') { R.list.focus(); e.preventDefault(); } } });
    R.list = el('ul', { class: 'pg-list', role: 'listbox', tabindex: '0', 'aria-multiselectable': 'true', 'aria-label': T('list'), id: 'pgList', onkeydown: listKey, onclick: listClick });
    R.listBox = el('div', { class: 'pg-listbox', hidden: true }, R.find, R.list, R.noMatch = el('p', { class: 'empty', hidden: true, text: T('no_match') }));
    R.cap = el('p', { class: 'pg-cap' }); R.hint = el('p', { class: 'pg-hint', role: 'status', hidden: true });
    R.stage = el('div', { class: 'pg-stage' }, R.plan, R.d3, R.listBox, R.zoom, R.hint);
    const room = R.room = el('section', { class: 'pg-room', 'aria-label': T('room') },
      el('div', { class: 'pg-picks' }, seg, R.count, R.add, R.none, R.all, R.kind, R.other, R.near, R.nearBox, R.lasso), R.groups, R.stage, R.cap);

    // the values
    R.panel = el('section', { class: 'pg-panel', 'aria-label': T('values') });
    // palettes and looks
    R.cols = {};
    R.pals = el('section', { class: 'pg-pals', 'aria-label': T('pals') }, [...KINDS, 'look'].map((k) => {
      const list = el('ul', { class: 'pg-plist' }), save = btn('btn-small', T('save'), () => (k === 'look' ? saveLook() : savePalette(k)), { 'aria-label': T('save_' + k), 'data-k': 'save-' + k, 'data-help': 'programmer.save_' + k });
      const col = el('div', { class: 'pg-col', role: 'group', 'aria-label': T(k === 'look' ? 'looks' : 'p_' + k) }, el('div', { class: 'pg-colhead' }, el('h2', { class: 'pg-h', text: T(k === 'look' ? 'looks' : 'p_' + k) }), save), list);
      R.cols[k] = { col, list, save, sig: null };
      return col;
    }));
    // ... and cue lists (playback.js), in the same place
    R.lists = window.Playback.editor({
      req, act, idle: () => !G.busy, setLooks, askName, numField, keepFocus, lit, changed, ask: (o) => host.ask(o), toast: (m, bad) => host.toast(m, bad), announce: (m) => host.announce(m),
      lights: () => arr(G.lights), nameOf: (l) => lightName(l), strips: () => G.strips, colour: (hex) => host.colour(hex),
      looks: () => G.looks, state: () => (host.state() || {}).programmer, wrote: () => { G.writes++; },
      openMenu, more: (id, label, items) => { const b = iconBtn('more', label, () => openMenu(b, items(b)), { 'data-k': 'm-' + id, 'aria-haspopup': 'menu', 'aria-expanded': 'false' }); return b; },
    });
    R.lowTabs = {};
    R.low = el('div', { class: 'pg-low' }, el('div', { class: 'seg pg-lowtabs', role: 'group', 'aria-label': window.Playback.T('below') }, ['pals', 'lists'].map((k) => (R.lowTabs[k] = el('button', { type: 'button', text: window.Playback.T('tab_' + k), 'data-k': 'low-' + k, 'data-help': 'playback.tab_' + k, onclick: () => { G.low = k; host.store.set('pgLow', k); changed(); } })))), R.lists.cells, R.pals, R.lists.root);
    R.main = el('div', { class: 'pg-main' }, room, R.panel, R.low);
    R.page = el('div', { class: 'pg-page' }, R.bar, R.note, R.err, R.main);
    R.msg = el('div', { class: 'pg-msg' });
    root.replaceChildren(head, R.msg, R.page);
    R.sig = null; R.listFor = null; R.msgFor = null; R.groupsFor = null;
  }

  // ---------------------------------------------------------------- drawing it: once after everything that happened in one go
  let due = false;
  function changed() { derived = null; if (due || !G.on) return; due = true; Promise.resolve().then(() => { due = false; if (G.on) render(); }); }
  function render() {
    if (!host || !G.on || !R.page) return;
    const ready = !!(G.st && G.layout && G.lights.length) && !host.remote();
    say(R.project, G.pid ? nameOf(G.pid) : '');
    show(R.page, ready); show(R.msg, !ready); show(R.by, ready); show(R.tools, ready);
    if (!ready) { renderMsg(); return; }
    renderBar(); renderPicks(); renderStage(); renderPanel(); renderLow();
  }
  function renderMsg() {
    const k = host.remote() ? 'remote' : G.loadErr ? 'err' + G.loadErr : G.st && G.layout ? 'empty' : 'load';
    if (R.msgFor === k) return;
    R.msgFor = k;
    R.msg.replaceChildren(k === 'remote' ? el('p', { class: 'empty', text: T('remote') }) : k === 'load' ? el('p', { class: 'loading', text: T('loading') })
      : k === 'empty' ? el('p', { class: 'empty' }, T('no_lights') + ' ', el('a', { href: '#setup', text: T('to_setup') }))
        : el('div', { class: 'error-state' }, el('p', { text: T('load_err', { msg: G.loadErr }) }), btn('', T('retry'), () => { G.loadErr = null; R.msgFor = null; load(); })));
  }
  function renderBar() {
    const on = lit(), lv = live(), st = G.st, d = D(), name = nameOf(G.pid), s = host.state();
    attr(R.dot, 'class', 'dot' + (lv ? ' is-on' : ' is-off'));
    say(R.where, T(lv ? 'live' : 'blind')); R.bar.classList.toggle('is-live', lv);
    say(R.liveBtn, T(lv ? 'go_blind' : 'go_live')); attr(R.liveBtn, 'class', 'btn btn-small' + (lv ? '' : ' btn-primary')); attr(R.liveBtn, 'data-help', lv ? 'programmer.go_blind' : 'programmer.go_live');
    attr(R.liveBtn, 'aria-disabled', !on || G.busy ? 'true' : null);
    const lk = on ? playingLook() : null;
    say(R.saysWhere, on ? T(lv ? 'say_live' : 'say_blind', { s: fmt(fadeNow(), 2) }) + (lk ? ' ' + T('say_look', { name: lk.name }) : '') : T('say_other', { name }));
    show(R.runBtn, !on); say(R.runBtn, T('run', { name }));
    R.fade.put(fmt(fadeNow(), 2));
    attr(R.clearAll, 'aria-disabled', d.items.length && !G.busy ? null : 'true');
    attr(R.clearSel, 'aria-disabled', Logic.within(d.items, G.sel).length && !G.busy ? null : 'true');
    const note = !on || !s ? '' : s.mode === 'off' ? T('n_off') : s.mode === 'wled' ? T('n_wled') : s.mode === 'recording' ? T('n_rec') : s.night && s.night.active ? T('n_night') : '';
    say(R.note, note); show(R.note, !!note);
    say(R.errText, G.err || ''); show(R.err, !!G.err);
    const u = G.undos[G.undos.length - 1], ut = u ? T('undo_l', { what: u.what }) : T('undo_no');
    attr(R.undo, 'aria-disabled', u && !G.busy ? null : 'true'); attr(R.undo, 'aria-label', ut);
    const time = st.at ? new Date(st.at * 1000).toLocaleTimeString(lang() === 'sv' ? 'sv-SE' : 'en-GB', { hour: '2-digit', minute: '2-digit' }) : '', me = String(host.name() || '').trim();
    say(R.by, !time ? T('empty') : st.by ? T('changed', { time, who: me && st.by === me ? T('you') : st.by }) : T('changed_no', { time }));
  }
  const playingLook = () => (G.looks && lit() ? arr(G.looks.looks).find((l) => l.id === G.looks.playing) || null : null);
  const fadeNow = () => (G.st && fin(G.st.fade) ? G.st.fade : 1);
  function renderPicks() {
    const n = D().list.length;
    say(R.count, T('n_sel', { n, m: G.lights.length }));
    for (const b of [R.none, R.kind]) attr(b, 'aria-disabled', n ? null : 'true');
    const list = G.tab === 'list';
    attr(R.add, 'aria-pressed', String(!!G.adding));
    show(R.near, !list); show(R.lasso, !list);
    attr(R.near, 'aria-pressed', String(G.mode === 'near')); show(R.nearBox, G.mode === 'near'); R.nearR.put(fmt(G.near));
    attr(R.lasso, 'aria-pressed', String(G.tab === '3d' ? G.lasso3 : G.lasso));
    const gs = arr(G.layout.groups).filter((g) => arr(g.members).length), sig = JSON.stringify(gs);
    show(R.groups, !!gs.length);
    if (R.groupsFor === sig) return;
    R.groupsFor = sig;
    keepFocus(R.groups, () => R.groups.replaceChildren(el('span', { class: 'pg-cap2', text: T('groups') }), ...gs.map((g, i) => {
      const dot = el('span', { class: 'pg-swatch' }); if (/^#[0-9a-f]{6}$/i.test(g.color || '')) dot.style.background = g.color;
      return el('button', { type: 'button', class: 'btn btn-small', 'data-k': 'g' + i, 'aria-label': T('group_pick', { name: g.name }), 'data-help': 'programmer.group_pick', onclick: (e) => { const sel = Logic.ofGroup(g, G.lights); if (sel.length) takeSel(sel, adds(e)); else host.toast(T('group_gone')); } }, dot, g.name);
    })));
  }
  function renderStage() {
    for (const k of ['plan', '3d', 'list']) attr(R.tabs[k], 'aria-pressed', String(G.tab === k));
    show(R.plan, G.tab === 'plan'); show(R.d3, G.tab === '3d'); show(R.listBox, G.tab === 'list'); show(R.zoom, G.tab !== 'list');
    for (const b of [...R.zoom.children].slice(0, 2)) show(b, G.tab === 'plan');
    if (G.tab === 'plan') { mountPlan(); if (G.plan) attr(G.plan.canvas, 'aria-label', T('plan_label')); }
    if (G.tab === '3d') { mountView(); tellView(); }
    paintRoom(true);
    say(R.cap, T(live() ? 'cap_live' : lit() ? 'cap_blind' : 'cap_other'));
    const h = G.mode === 'aim' ? T({ path: 'h_move', person: 'h_person' }[D().aim.kind] || 'h_aim') + (G.tab === 'plan' ? ' ' + T('h_aim_keys') : '') : G.mode === 'near' ? T('h_near', { r: fmt(G.near) }) : '';
    say(R.hint, h); show(R.hint, !!h);
    if (G.tab === 'list') renderList();
  }
  // a part drawn again keeps the focus where it was (the same data-k, or the nearest that is left)
  function keepFocus(box, draw) {
    const a = document.activeElement, in_ = a && box.contains(a), k = in_ && a.getAttribute('data-k'), i = in_ ? [...box.querySelectorAll('[data-k]')].indexOf(a) : -1;
    draw();
    if (!in_) return;
    const all = [...box.querySelectorAll('[data-k]')].filter((n) => !n.disabled && n.offsetParent), to = all.find((n) => n.getAttribute('data-k') === k) || all[Math.min(Math.max(0, i), all.length - 1)];
    if (to) to.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- the list
  let listAt = 0, listFrom = 0;
  function renderList() {
    const d = D(), q = G.find.trim().toLowerCase();
    if (R.listFor !== G.lights) {
      R.listFor = G.lights;
      R.rows = G.lights.filter((l) => !q || (lightName(l) + ' ' + l.profileName).toLowerCase().includes(q)).map((l, j) => {
        const note = el('span', { class: 'pg-lnote' }), sw = el('span', { class: 'pg-swatch' });
        const li = el('li', { role: 'option', id: 'pgL' + l.i, 'data-j': j }, sw, el('span', { class: 'pg-lname', text: lightName(l) }), el('span', { class: 'pg-lkind', text: l.fixture ? l.profileName : T('leds', { n: l.n }) }), note);
        return { l, li, note, sw };
      });
      R.list.replaceChildren(...R.rows.map((r) => r.li)); show(R.noMatch, !R.rows.length); show(R.list, !!R.rows.length);
      listAt = clamp(listAt, 0, Math.max(0, R.rows.length - 1)); listFrom = listAt;
    }
    const parts = new Set(G.sel.filter((p) => p.from != null).map(stripOf));
    R.rows.forEach((r, j) => {
      const k = stripOf(r.l), h = d.heads[r.l.mac], say2 = [];
      attr(r.li, 'aria-selected', String(d.picked.has(k))); r.li.classList.toggle('is-at', j === listAt);
      if (parts.has(k)) say2.push(T('part')); if (d.by.has(k)) say2.push(T('has')); if (r.l.fixture && !r.l.placed) say2.push(T('unplaced')); if (h && h.ok === false) say2.push(T('far'));
      say(r.note, say2.join(', '));
      const c = '#' + (picture.frames[r.l.i] || '000000').slice(0, 6); if (r.c !== c) { r.c = c; r.sw.style.background = c; }      // colour-ok: the light's own colour
    });
    attr(R.list, 'aria-activedescendant', R.rows[listAt] ? R.rows[listAt].li.id : null);
  }
  function listGo(j, e) {
    j = clamp(j, 0, R.rows.length - 1);
    if (e && e.shiftKey) { const a = Math.min(listFrom, j), b = Math.max(listFrom, j); G.every = null; listAt = j; select(R.rows.slice(a, b + 1).map((r) => Logic.whole(r.l))); } else { listAt = j; listFrom = j; changed(); }
    if (R.rows[j]) R.rows[j].li.scrollIntoView({ block: 'nearest' });
  }
  function listKey(e) {
    const j = { ArrowDown: listAt + 1, ArrowUp: listAt - 1, Home: 0, End: R.rows.length - 1, PageDown: listAt + 10, PageUp: listAt - 10 }[e.key], r = R.rows[listAt];
    if (j != null) listGo(j, e);
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') takeSel(R.rows.map((x) => Logic.whole(x.l)), !!G.find.trim());
    else if (e.key === ' ' && r) pickLights([r.l], true);
    else if (e.key === 'Enter' && r) pickLights([r.l], adds(e));
    else return;
    e.preventDefault();
  }
  function listClick(e) {
    const li = e.target.closest('li'); if (!li) return;
    const j = +li.dataset.j;
    if (e.shiftKey) { listGo(j, e); return; }
    listAt = j; listFrom = j; pickLights([R.rows[j].l], adds(e));
  }

  // ---------------------------------------------------------------- the values
  const attrName = (def) => (def.name && def.name !== STR.en['at_' + def.attr] ? def.name : T('at_' + def.attr));
  const rangeName = (r) => String(r.name || '').trim() || T('rk_' + r.kind);
  let U = null;                                          // the panel's parts, for the lights it was made for
  function renderPanel() {
    const d = D(), sig = JSON.stringify([d.list.length > 0, d.rows.map((r) => [r.def.id, [...r.profiles]]), d.aimers.length > 0, d.movers.length > 0, d.aim.state === 'moves' ? [d.aim.aim.path, d.aim.aim.person, d.aim.aim.lost === 'stay', arr(d.aim.aim.points).length] : 0]);
    if (sig !== R.sig) { R.sig = sig; const top = R.panel.scrollTop; keepFocus(R.panel, () => { U = d.list.length ? buildPanel(d) : buildEmpty(); }); R.panel.scrollTop = top; }
    U.fill(D());
  }
  function buildEmpty() {
    const set = btn('btn-small', '', () => { const s = D().items.map((it) => { const l = G.lights.find((x) => stripOf(x) === stripOf(it)); return l && Logic.whole(l); }).filter(Boolean); takeSel(Logic.join([], s)); }, { 'data-k': 'pickset' }), lost = lostBox(), keep = keepBox();
    R.panel.replaceChildren(el('h2', { class: 'pg-h', text: T('values') }), el('p', { class: 'hint', text: T('pick_first') }), set, lost.box, keep.box);
    return { fill(d) { const n = d.by.size; show(set, n > 0); say(set, T('pick_set', { n })); lost.fill(); keep.fill(d); } };
  }
  function lostBox() {
    const ul = el('ul', {}), box = el('div', { class: 'pg-lost', hidden: true }, el('p', { text: T('lost') }), ul);
    let sig = '';
    return { box, fill() {
      const x = arr(G.st.lost), s = JSON.stringify(x); show(box, x.length > 0);
      if (s === sig) return;
      sig = s;
      ul.replaceChildren(...x.slice(0, 5).map((v) => { const l = G.byMac.get(v.mac); return el('li', { text: (l ? l.dev : T('gone')) + (v.attr ? ', ' + T('at_' + v.attr) : '') + ': ' + Logic.said(v.why || '', lang()) }); }), x.length > 5 ? el('li', { text: T('more', { n: x.length - 5 }) }) : '');
    } };
  }
  function keepBox() {
    const b = btn('btn-small', T('keep'), keep, { 'data-k': 'keep' }), box = el('div', { class: 'pg-keep', hidden: true }, b);
    return { box, fill(d) { show(box, d.items.some((it) => it.values || it.aim || (it.use && (it.use.position || it.use.beam)))); attr(b, 'aria-disabled', G.busy ? 'true' : null); } };
  }
  function buildPanel(d0) {
    const parts = [], fills = [], put2 = (n) => { parts.push(n); return n; };
    const title = el('h2', { class: 'pg-h' }), who = el('p', { class: 'pg-who' });
    put2(title); put2(who);
    fills.push((d) => { say(title, T('n_sel', { n: d.list.length, m: G.lights.length })); say(who, names(d.list, 4, pickedName)); });

    // level
    const lv = el('input', { type: 'range', min: '0', max: '100', step: '1', 'data-slider': 'compact', id: 'pgLevel', 'data-k': 'level', 'data-help': 'programmer.level' }), lvN = numField({ label: T('level_l'), k: 'leveln', min: 0, max: 100, bad: T('bad_num'), help: 'programmer.level', set: (v) => put(Logic.setOf(G.sel, 'level', Math.round(v) / 100), null, T('level')) });
    const lvS = el('span', { class: 'pg-src' }), lvX = xBtn(T('level'), () => put(Logic.letGo(D().items, G.sel, 'level'), null, T('level')), 'levelx');
    lv.addEventListener('input', () => put(Logic.setOf(G.sel, 'level', +lv.value / 100), null, T('level'))); heat(lv, 'level');
    put2(el('div', { class: 'pg-row' }, el('label', { class: 'pg-name', for: 'pgLevel', text: T('level') }), lvS, lv, el('span', { class: 'pg-val' }, lvN, el('span', { class: 'pg-unit', text: '%' })), lvX));
    fills.push((d) => {
      const s = Logic.summary(d.res, G.sel, 'level'), v = s.value == null ? 100 : Math.round(s.value * 100);
      if (G.hot !== 'level' && +lv.value !== v) lv.value = v;
      const withCol = s.state === 'none' && Logic.summary(d.res, G.sel, 'color').state === 'same', none = withCol ? T('level_col') : T('plays');      // (a colour alone is at full)
      lv.classList.toggle('is-unset', s.state !== 'same'); attr(lv, 'aria-valuetext', s.state === 'same' ? v + ' %' : s.state === 'mixed' ? T('mixed') : none);
      lvN.put(s.state === 'same' ? String(v) : '', s.state === 'mixed' ? '…' : withCol ? '100' : '–'); say(lvS, s.state === 'same' ? '' : s.state === 'mixed' ? T('mixed') : none); x(lvX, s.own);
    });
    // colour
    const col = el('input', { type: 'color', id: 'pgColor', 'data-k': 'color', value: '#ffffff', 'data-help': 'programmer.color' }), colS = el('span', { class: 'pg-src' }), colT = el('span', { class: 'pg-hex' }), colX = xBtn(T('color'), () => put(Logic.letGo(D().items, G.sel, 'color'), null, T('color')), 'colorx');      // colour-ok: white until there is one
    let gave = '';
    const give = () => { const c = col.value.toLowerCase(); if (/^#[0-9a-f]{6}$/.test(c) && c !== gave) put(Logic.setOf(G.sel, 'color', c), null, T('color')); };
    col.addEventListener('input', () => { G.hot = 'color'; if (!G.gest) G.gest = {}; give(); gave = col.value.toLowerCase(); }); col.addEventListener('change', () => { give(); gave = ''; G.hot = null; });
    // cancelled: each light has what it had. OK on the colour it opened with: that one, also where none was set
    col.addEventListener('colorcancel', (e) => { const u = G.undos[G.undos.length - 1], mine = G.gest && u && u.gest === G.gest; G.gest = null; G.hot = null; gave = ''; e.preventDefault(); if (mine) runUndo(true); });
    col.addEventListener('colorok', () => { G.gest = null; gave = ''; if (Logic.summary(D().res, G.sel, 'color').state !== 'same') give(); });
    col.addEventListener('blur', () => { if (!(window.ColorPicker && window.ColorPicker.isOpen())) G.gest = null; });
    col.addEventListener('focus', () => { G.gest = null; });
    put2(el('div', { class: 'pg-row pg-row-color' }, el('label', { class: 'pg-name', for: 'pgColor', text: T('color') }), colS, col, colT, colX));
    fills.push((d) => {
      const s = Logic.summary(d.res, G.sel, 'color'), pal = s.state === 'same' ? usedBy(d, 'color') : null;
      const cv = s.value || '#ffffff';                     // colour-ok: white until there is one
      if (G.hot !== 'color' && col.value !== cv) col.value = cv;
      col.classList.toggle('is-unset', s.state !== 'same'); say(colT, s.state === 'same' ? s.value : ''); src(colS, s.state === 'same' ? (pal ? pal.name : '') : T(s.state === 'mixed' ? 'mixed' : 'plays')); x(colX, s.own);
    });

    if (d0.movers.length) buildAim(put2, fills, d0);
    const many = new Map(); for (const r of d0.rows) many.set(r.def.attr, (many.get(r.def.attr) || 0) + 1);
    let other = false;
    d0.rows.forEach((row, i) => {
      if (!MOVES.includes(row.def.attr) && !other) { other = true; put2(el('h3', { class: 'pg-h3', text: T('other_vals') })); }
      buildRow(put2, fills, row, i, many.get(row.def.attr) > 1);
    });
    const lost = lostBox(), kp = keepBox();
    put2(lost.box); put2(kp.box); fills.push(lost.fill, kp.fill);
    R.panel.replaceChildren(...parts);
    return { fill(d) { for (const f of fills) f(d); } };
  }
  // × stays in place, so the rows don't move and the focus isn't lost
  function x(b, on) { attr(b, 'aria-disabled', on ? null : 'true'); b.classList.toggle('is-idle', !on); }
  // the palette all the picked lights have, if it is one
  function usedBy(d, kind) {
    const ids = new Set();
    if (kind === 'color') for (const p of G.sel) { const it = (d.by.get(stripOf(p)) || []).filter((q) => Logic.covers(q, p) && q.color != null).pop(); ids.add((it && it.use && it.use.color) || ''); }
    else { const l = (kind === 'position' ? d.movers : d.list.filter((q) => q.fixture)); for (const q of l) ids.add(((d.hold.get(q.mac) || { use: {} }).use[kind]) || ''); }
    return ids.size === 1 ? G.pals.get([...ids][0]) || null : null;
  }
  function buildAim(put2, fills, d0) {
    put2(el('h3', { class: 'pg-h3', text: T('points') }));
    const far = el('p', { class: 'pg-warn', hidden: true }), lone = el('p', { class: 'hint', hidden: true });
    if (d0.aimers.length) {
      const aim = btn('btn-small pg-aim', T('aim'), () => setMode('aim'), { 'data-k': 'aim' }); aim.prepend(icon('target'));
      const flip = btn('btn-small btn-toggle', T('flip'), () => { const d = D(), on = !allFlip(d); put(d.aimers.filter((l) => (d.hold.get(l.mac) || {}).aim).map((l) => ({ mac: l.mac, output: 1, flip: on })), null, T('flip')); }, { 'data-k': 'flip' });
      const off = xBtn(T('points').toLowerCase(), () => { const d = D(); put(d.aimers.filter((l) => (d.hold.get(l.mac) || {}).aim).map((l) => ({ mac: l.mac, output: 1, aim: null })), null, T('aim')); }, 'aimx');
      const mv = d0.aim.state === 'moves' ? d0.aim.aim : null, now = () => D().aim.aim;
      const seg = (label, k, opts, pick, is, help) => {
        const bs = opts.map(([v, text]) => el('button', { type: 'button', text, 'data-k': k + v, onclick: () => pick(v) }));
        fills.push((d) => bs.forEach((b, i) => attr(b, 'aria-pressed', String(is(d) === opts[i][0]))));
        return el('div', { class: 'seg pg-hseg', role: 'group', 'aria-label': label, 'data-help': help }, bs);
      };
      const line = (text, help, ...parts) => put2(el('div', { class: 'pg-xy' }, el('span', { class: 'pg-name', text, 'data-help': help }), parts));
      const unit = (text) => el('span', { class: 'pg-unit', text });
      // x and y of one place of what moves; get, set: of a point
      const place = (text, k, get, more, help) => {
        const f2 = [0, 1].map((i) => numField({ label: text + ' ' + 'xy'[i], k: k + i, min: -100, max: 100, bad: T('bad_xy'), help: help || 'programmer.aim_at', set: (v) => { const a = now(), xy = a && get(a).slice(0, 2); if (!xy) return; xy[i] = v; aimBy(Logic.dragged(a, k, xy)); } }));
        fills.push((d) => { const a = d.aim.aim, p = a && !Array.isArray(a) && get(a); if (p) f2.forEach((f, i) => f.put(fmt(p[i]))); });
        line(text, help, unit('x'), f2[0], unit('y'), f2[1], more || unit('m'));
      };
      const number = (o2) => { const f = numField({ label: o2.label, k: o2.k, min: o2.min, max: o2.max, bad: o2.bad, help: o2.help, set: (v) => { const a = now(); if (a) aimBy(o2.set(a, v)); } }); fills.push((d) => { const a = d.aim.aim; if (a && !Array.isArray(a)) f.put(fmt(o2.get(a))); }); return f; };
      put2(el('div', { class: 'pg-hrow' }, seg(T('aim_kind'), 'ak', [['point', T('k_point')], ['person', T('k_person')], ['path', T('k_path')]], (k) => aimAs(k), (d) => d.aim.kind || 'point', 'programmer.aim_kind')));
      if (mv && mv.path) {
        put2(el('div', { class: 'pg-hrow' }, el('span', { class: 'pg-name', text: T('shape') }), seg(T('shape'), 'sh', [['circle', T('s_circle')], ['line', T('s_line')], ['points', T('s_points')]], (k) => aimAs('path', k), (d) => (d.aim.aim || {}).path, 'programmer.shape')));
      }
      const srcN = el('span', { class: 'pg-src' }), xy = [0, 1].map((i) => numField({ label: T('aim_at') + ' ' + 'xy'[i], k: 'aim' + i, min: -100, max: 100, bad: T('bad_xy'), help: 'programmer.aim_at', set: (v) => { const a = D().aim.point, p = a ? a.slice(0, 2) : middle(); p[i] = v; aimAt(p, true); } }));
      const kinds = [['floor', T('h_floor'), 0], ['1.5', T('h_15'), 1.5], ['own', T('h_own'), null]];
      const hs = kinds.map(([k, text, h]) => el('button', { type: 'button', text, 'data-k': 'h' + k, onclick: () => { setHeight(k, h == null ? G.h : h); if (k === 'own') setTimeout(() => own.focus(), 0); } }));
      const own = numField({ label: T('h_l'), k: 'hown', min: 0, max: Math.round(G.floor * 100) / 100, bad: T('bad_h', { max: fmt(G.floor) }), set: (v) => setHeight('own', v) }), ownBox = el('span', { class: 'pg-near', hidden: true }, own, el('span', { class: 'pg-unit', text: 'm' }));
      if (mv) { aim.lastChild.textContent = T(mv.path ? 'move_all' : 'place'); show(aim, !!mv.path || Logic.handles(mv).length > 0); attr(aim, 'data-help', 'programmer.move_all'); }
      put2(el('div', { class: 'pg-aimrow' }, aim, flip, srcN, off));
      if (mv && mv.person) {
        put2(el('div', { class: 'pg-hrow' }, el('span', { class: 'pg-name', text: T('who') }), seg(T('who'), 'wh', [['nearest', T('w_nearest')], ['first', T('w_first')]], (k) => aimBy(Object.assign({}, now(), { person: k })), (d) => (d.aim.aim || {}).person, 'programmer.who')));
        const seen = el('p', { class: 'hint' }); put2(seen);
        fills.push(() => say(seen, !lit() ? T('see_other') : !G.people ? '' : G.people.length ? T(G.people.length === 1 ? 'see_1' : 'see_n', { n: G.people.length }) : T(G.sensor ? 'see_0' : 'see_none')));
        if (mv.person === 'nearest') place(T('near_to'), 'to', (a) => a.to);
      } else if (mv && mv.path === 'circle') {
        place(T('middle'), 'at', (a) => a.at);
        line(T('size'), 'programmer.size', unit('x'), number({ label: T('size_x'), k: 'sx', min: 0, max: 100, bad: T('bad_size'), get: (a) => a.size[0], set: (a, v) => Object.assign({}, a, { size: [v, a.size[1]] }) }),
          unit('y'), number({ label: T('size_y'), k: 'sy', min: 0, max: 100, bad: T('bad_size'), get: (a) => a.size[1], set: (a, v) => Object.assign({}, a, { size: [a.size[0], v] }) }), unit('m'));
      } else if (mv) {
        const list = mv.path === 'points';
        mv.points.forEach((_, i) => place(list ? T('pt_n', { n: i + 1 }) : T(i ? 'to' : 'from'), i, (a) => arr(a.points)[i], list && mv.points.length > 2 ? iconBtn('close', T('pt_del', { n: i + 1 }), () => { const a = now(); aimBy(Object.assign({}, a, { points: a.points.filter((__, j) => j !== i) })); }, { class: 'icon-only icon-small pg-x', 'data-k': 'pd' + i }) : null));
        if (list) {
          const add = btn('btn-small', T('pt_add'), () => { const a = now(), p = a.points, l = p[p.length - 1], f = p[0]; aimBy(Object.assign({}, a, { points: [...p, Logic.point([(l[0] + f[0]) / 2, (l[1] + f[1]) / 2, l[2]])] })); }, { 'data-k': 'ptadd', disabled: mv.points.length >= 16 ? '' : null });
          const back = btn('btn-small btn-toggle', T('back'), () => { const a = Object.assign({}, now()); if (a.back) delete a.back; else a.back = true; aimBy(a); }, { 'data-k': 'ptback', 'data-help': 'programmer.back' });
          fills.push((d) => attr(back, 'aria-pressed', String(!!(d.aim.aim || {}).back)));
          put2(el('div', { class: 'pg-hrow' }, add, back));
        }
      } else put2(el('div', { class: 'pg-xy' }, el('span', { class: 'pg-name', text: T('aim_at') }), el('span', { class: 'pg-unit', text: 'x' }), xy[0], el('span', { class: 'pg-unit', text: 'y' }), xy[1], el('span', { class: 'pg-unit', text: 'm' })));
      put2(el('div', { class: 'pg-hrow' }, el('span', { class: 'pg-name', text: T('height'), 'data-help': 'programmer.height' }), el('div', { class: 'seg pg-hseg', role: 'group', 'aria-label': T('height') }, hs), ownBox));
      if (mv && mv.path) {
        line(T('time'), 'programmer.time', number({ label: T('time'), k: 'lap', min: 0.5, max: 600, bad: T('bad_time'), get: (a) => a.time, set: (a, v) => Object.assign({}, a, { time: v }) }), unit('s'),
          el('span', { class: 'pg-pair' }, el('span', { class: 'pg-name', text: T('spread'), 'data-help': 'programmer.spread' }), number({ label: T('spread') + ', %', k: 'spr', min: 0, max: 100, bad: T('bad_pct'), get: (a) => Math.round(a.spread * 100), set: (a, v) => Object.assign({}, a, { spread: Math.round(v) / 100 }) }), unit('%')));
      } else if (mv) {
        put2(el('div', { class: 'pg-hrow' }, el('span', { class: 'pg-name', text: T('lost_who') }), seg(T('lost_who'), 'lo', [['stay', T('l_stay')], ['go', T('l_go')]], (k) => { const a = now(), m = middle(); aimBy(Object.assign({}, a, { lost: k === 'stay' ? 'stay' : a.lost !== 'stay' ? a.lost : Logic.point([...(a.person === 'nearest' ? [a.to[0] + 2, a.to[1]] : m), G.floor - a.height]) })); }, (d) => ((d.aim.aim || {}).lost === 'stay' ? 'stay' : 'go'), 'programmer.lost_who')));
        if (mv.lost !== 'stay') place(T('at_lost'), 'lost', (a) => (a.lost === 'stay' ? null : a.lost));
      }
      if (mv) { const still = el('p', { class: 'hint' }); put2(still); fills.push(() => { say(still, live() ? '' : T(mv.path ? 'blind_moves' : 'blind_person')); show(still, !live()); }); }
      fills.push((d) => {
        const a = d.aim, pal = usedBy(d, 'position');
        attr(aim, 'aria-pressed', String(G.mode === 'aim')); aim.classList.toggle('btn-toggle', true);
        attr(flip, 'aria-disabled', a.n ? null : 'true'); attr(flip, 'aria-pressed', String(allFlip(d))); x(off, a.n > 0);
        src(srcN, pal ? pal.name : a.state === 'mixed' ? T('mixed') : '');
        xy.forEach((f, i) => f.put(a.state === 'same' ? fmt(a.point[i]) : '', a.state === 'mixed' ? '…' : '–'));
        hs.forEach((b, i) => attr(b, 'aria-pressed', String(G.hKind === kinds[i][0]))); show(ownBox, G.hKind === 'own'); own.put(fmt(G.h));
      });
    }
    const offs = el('p', { class: 'pg-offs', hidden: true });
    put2(far); put2(offs); put2(lone);
    fills.push((d) => {
      const no = lit() && window.OffLimits ? window.OffLimits.held() : new Map(), dk = d.list.filter((l) => no.has(l.mac) && no.get(l.mac) !== 'lit');
      const all = (why) => dk.every((l) => no.get(l.mac) === why), bad = lit() && !!window.OffLimits && window.OffLimits.fault();
      say(offs, dk.length ? T(all('unread') ? 'off_unread' : all('place') ? 'off_place' : 'off_list', { names: names(dk, 3) }) : T(bad ? 'off_fault' : 'off_none'));
      offs.classList.toggle('pg-warn', dk.length > 0 || bad);       // (always there with areas: nothing below it moves)
      show(offs, lit() && (arr(G.layout.limits).length > 0 || dk.length > 0 || bad) && d.aimers.length > 0);
      const f = d.aimers.filter((l) => d.heads[l.mac] && d.heads[l.mac].ok === false);
      say(far, f.length ? T('far_list', { names: names(f, 6) }) : ''); show(far, f.length > 0);
      const un = d.noPlace.filter((l) => !l.placed), many = d.noPlace.filter((l) => l.placed);
      say(lone, [un.length ? T('no_place', { names: names(un, 6) }) : '', many.length ? T('cells', { names: names(many, 6) }) : ''].filter(Boolean).join(' ')); show(lone, d.noPlace.length > 0);
    });
  }
  // the word beside a value: a palette's name can be long, so all of it is in the tooltip
  function src(n, text) { say(n, text); attr(n, 'title', text.length > 14 ? text : null); }
  const allFlip = (d) => { const l = d.aimers.map((q) => d.hold.get(q.mac)).filter((h) => h && h.aim); return l.length > 0 && l.every((h) => h.flip); };
  // one attribute: a slider over the values it can have, the number (degrees when the profile says), and its ranges by name
  function buildRow(put2, fills, row0, i, suffix) {
    const def = row0.def, name = attrName(def) + (suffix ? ' · ' + [...row0.profiles].join(', ') : ''), size = Logic.sizeOf(def.runs), fine = size > 1001, top = fine ? 1000 : size - 1, id = 'pgA' + i, k = 'a' + i;
    const row = () => D().rows.find((r) => r.def.id === def.id) || row0;
    const setV = (v) => { const d = D(); put(Logic.setHeld(row(), v, G.byMac, d.hold, d.heads, G.attrs), null, name); };
    const sl = el('input', { type: 'range', min: '0', max: top, step: '1', 'data-slider': 'compact', id, 'data-k': k, 'aria-label': name });
    const n = def.deg ? numField({ label: name + ', °', k: k + 'n', min: Math.min(...def.deg), max: Math.max(...def.deg), bad: T('bad_num'), set: (v) => setV(Logic.nearest(def.runs, Logic.fromDeg(v, def.deg, def.max))) })
      : numField({ label: name, k: k + 'n', min: 0, max: def.max, bad: T('bad_num'), set: (v) => setV(Logic.nearest(def.runs, Math.round(v))) });
    const srcN = el('span', { class: 'pg-src' }), off = xBtn(name, () => setV(null), k + 'x');
    sl.addEventListener('input', () => setV(Logic.valueAt(def.runs, fine ? Math.round(+sl.value / 1000 * (size - 1)) : +sl.value))); heat(sl, k);
    put2(el('div', { class: 'pg-row' }, el('label', { class: 'pg-name', for: id, text: name }), srcN, sl, el('span', { class: 'pg-val' }, n, el('span', { class: 'pg-unit', text: def.deg ? '°' : '' })), off));
    let pickR = null;
    if (def.ranges.length > 1) {
      pickR = el('select', { class: 'input pg-range', 'aria-label': name + ', ' + T('range').toLowerCase(), 'data-k': k + 'r', 'data-help': 'programmer.range', onchange: () => { if (pickR.value !== '') setV(Logic.nearest(def.runs, Logic.rangeValue(def, def.ranges[+pickR.value]))); } }, el('option', { value: '', text: T('range_pick') }), def.ranges.map((r, j) => el('option', { value: j, text: rangeName(r) })));
      put2(el('div', { class: 'pg-rangerow' }, pickR));
    }
    fills.push((d) => {
      const r = row(), v = Logic.rowValue(r, G.byMac, d.hold, d.heads), pos = Logic.posOf(def.runs, v.value), p = fine ? Math.round(pos / (size - 1) * 1000) : pos;
      if (G.hot !== k && +sl.value !== p) sl.value = p;
      sl.classList.toggle('is-unset', !v.same || v.from === 'patch');
      const text = def.deg ? fmt(Logic.degOf(v.value, def.deg, def.max), 1) : String(v.value), at = Logic.rangeOf(def, v.value), pal = v.own && !MOVES.includes(def.attr) ? usedBy(d, 'beam') : null;
      attr(sl, 'aria-valuetext', v.same ? text + (def.deg ? '°' : '') + (at >= 0 ? ', ' + rangeName(def.ranges[at]) : '') : T('mixed'));
      n.put(v.same ? text : '', '…'); src(srcN, !v.same ? T('mixed') : v.from === 'patch' ? T('from_patch') : v.from === 'aim' ? T('from_aim') : v.from === 'look' ? T('from_look') : pal ? pal.name : ''); x(off, v.own);
      if (pickR && document.activeElement !== pickR || pickR && G.hot !== k) { const w = v.same && at >= 0 ? String(at) : ''; if (pickR.value !== w) pickR.value = w; }
    });
  }

  // ---------------------------------------------------------------- the big steps
  async function goLive() {
    if (G.busy || !lit()) { if (!lit()) host.toast(T('say_other', { name: nameOf(G.pid) }), true); return; }
    const on = !live();
    if (await act(async () => setState(await req('POST', '/programmer/live', { live: on })))) host.announce(T(on ? 'is_live' : 'is_blind'));
  }
  function clearSel() {
    const gone = Logic.within(D().items, G.sel);
    if (!gone.length) return;
    act(() => step(T('clear_sel'), async (rev) => setState(await req('POST', '/programmer/clear', { items: gone.map(Logic.place), rev })), true));
  }
  async function clearAll() {
    if (!D().items.length || G.busy) return;
    await G.q.flush();
    const rev = G.st.rev, n = new Set(G.st.items.map(stripOf)).size;
    if (!await host.ask({ title: T('clear_title'), text: T('clear_text', { n }), extra: live() ? T('clear_live') : null, go: T('clear_go'), danger: true })) return;
    act(() => step(T('clear_all'), async () => setState(await req('POST', '/programmer/clear', { rev }))));
  }
  async function keep() {
    if (G.busy || !await host.ask({ title: T('keep_title'), text: T('keep_text'), extra: lit() && !live() ? T('keep_now') : null, go: T('keep_go'), confirm: true })) return;
    if (await act(async () => setState(await req('POST', '/programmer/keep')))) { host.toast(T('kept')); load(); }
  }

  // ---------------------------------------------------------------- palettes and looks
  const made = () => { const d = D(); return { items: d.res, sel: G.sel, list: d.list, hold: d.hold, heads: d.heads, attrs: G.attrs }; };
  // the dialog gives a name; run gives the server's sentence in the dialog when it refuses
  const askName = (title, go, value, run, more) => host.ask(Object.assign({ title, input: true, value: value || '', go, run }, more));
  // the lights the palette came from use it from now on (their values are the same), so they follow it too
  function linkTo(p) {
    const d = D(), from = p.kind === 'color' ? d.list : d.list.filter((l) => { const h = d.hold.get(l.mac); return h && (p.kind === 'position' ? h.aim || MOVES.some((a) => a in h.values) : Object.keys(h.values).some((a) => !MOVES.includes(a))); });
    return Logic.usePalette(p, G.sel, from, G.attrs);
  }
  async function savePalette(kind) {
    await G.q.flush();
    const got = Logic.paletteOf(kind, made());
    if (got.no) { host.toast(T(got.no), true); return; }
    let id = null;
    const name = await askName(T('save_' + kind), T('save_go'), '', async (n) => { G.writes++; const r = await req('POST', '/palettes', Object.assign({ name: n, kind }, got.value)); id = r.id; setLooks(r); G.writes++; });
    if (!name) return;
    const p = G.pals.get(id);
    if (p) put(linkTo(p));
    host.toast(T('saved', { name }));
  }
  async function saveLook() {
    await G.q.flush();
    if (!D().items.length) { host.toast(T('look_nothing'), true); return; }
    const name = await askName(T('save_look'), T('save_go'), '', async (n) => { G.writes++; setLooks(await req('POST', '/looks', { name: n, fade: fadeNow() })); G.writes++; });
    if (name) host.toast(T('saved', { name }));
  }
  function takePalette(p) {
    const d = D();
    if (!G.sel.length) { host.toast(T('pal_pick'), true); return; }
    const patches = Logic.usePalette(p, G.sel, d.list, G.attrs);
    if (!patches.length) { host.toast(T('pal_no_fit', { name: p.name }), true); return; }
    put(patches, null, p.name); if (p.aim) heightFrom(p.aim);
    host.announce(T('used', { name: p.name }));
  }
  const palValue = (p) => (p.kind === 'color' ? { color: p.color } : p.aim ? { aim: p.aim } : p.kind === 'position' ? { fixtures: p.fixtures } : { profiles: p.profiles });
  const postPal = async (id, more) => { const p = G.pals.get(id); setLooks(await req('POST', '/palettes', Object.assign({ id, rev: p && p.rev }, more))); };
  async function updatePalette(p) {
    await G.q.flush();
    const got = Logic.paletteOf(p.kind, made()), was = palValue(p), lk = playingLook();
    if (got.no) { host.toast(T(got.no), true); return; }
    if (lk && arr(lk.uses).includes(p.id) && !await host.ask({ title: T('upd_title', { name: p.name }), text: T('upd_text', { look: lk.name }), go: T('upd_go'), confirm: true })) return;
    if (await act(async () => {
      await postPal(p.id, got.value);
      setState(await req('GET', '/programmer'));                // (what others have set until now isn't ours to undo)
      const items = G.st.items, now = G.pals.get(p.id), link = now ? linkTo(now) : [];
      if (link.length) setState(await req('POST', '/programmer', { set: link }));
      noteUndo(p.name, Logic.diff(items, G.st.items), null, { check: () => { const q = G.pals.get(p.id); return !!q && !!now && q.rev === now.rev; }, run: async () => { await postPal(p.id, was); setState(await req('GET', '/programmer')); } });
    })) host.toast(T('updated', { name: p.name }));
  }
  async function rename(o, look) {
    const name = await askName(T('rename_title', { name: o.name }), T('rename_go'), o.name, async (n) => { G.writes++; setLooks(await req('POST', look ? '/looks' : '/palettes', { id: o.id, rev: o.rev, name: n })); G.writes++; });
    if (!name) read();
  }
  // a palette is deleted: what used it keeps its values, also what Undo would put back
  function keepValues(p) {
    const pal = new Map([[p.id, p]]), profileOf = (mac) => (G.byMac.get(mac) || {}).profile;
    for (const u of G.undos) for (const [k, d] of u.diff) u.diff.set(k, d.map((l) => l.map((it) => Logic.without(it, pal, profileOf))));
  }
  async function remove(o, look) {
    const list = look ? arr(G.looks.lists).filter((x) => x.cues.some((c) => c.look === o.id)).concat(arr(G.looks.pages).filter((x) => x.slots.some((w) => w && w.look === o.id))).map((x) => x.name) : usesOf(o), playing = look && lit() && G.looks.playing === o.id;
    if (!await host.ask({ title: T('del_title', { name: o.name }), text: look ? T(list.length ? 'del_look_used' : 'del_look') : list.length ? T('uses') : T('del_pal'), list: list && list.length ? list : null, extra: playing ? T('del_playing') : !look && list.length ? T('del_pal') : null, go: T('del_go'), danger: true })) return;
    if (await act(async () => { if (look && G.looks.playing === o.id) await req('POST', '/looks/stop', {}); setLooks(await req('DELETE', (look ? '/looks/' : '/palettes/') + encodeURIComponent(o.id) + '?rev=' + encodeURIComponent(o.rev) + (look && !list.length ? '' : '&anyway=true'))); if (!look) keepValues(o); setState(await req('GET', '/programmer')); })) host.toast(T('deleted', { name: o.name }));
  }
  function usesOf(p) {
    const out = arr(G.looks.looks).filter((l) => arr(l.uses).includes(p.id)).map((l) => T('use_look', { name: l.name }));
    if (D().items.some((it) => it.use && Object.values(it.use).includes(p.id))) out.push(T('use_here'));
    return out;
  }
  function playLook(l) {
    const on = G.looks.playing !== l.id;
    if (on && !lit()) { host.toast(T('play_no'), true); return; }
    act(async () => { const r = await req('POST', on ? '/looks/' + encodeURIComponent(l.id) + '/play' : '/looks/stop', {}); setLooks(r); if (r.programmer) setState(r.programmer); host.announce(T(on ? 'played' : 'stopped', { name: l.name })); });
  }
  async function loadLook(l) {
    if (await act(() => step(T('load'), async (rev) => setState(await req('POST', '/looks/' + encodeURIComponent(l.id) + '/load', { only: true, rev }))))) host.toast(T('loaded', { name: l.name }));
  }
  async function recordLook(l) {
    if (!D().items.length) { host.toast(T('look_nothing'), true); return; }
    if (G.looks.playing === l.id && !await host.ask({ title: T('again_title', { name: l.name }), text: T('again_text'), extra: T('again_playing'), go: T('again_go'), danger: true })) return;
    const path = '/looks/' + encodeURIComponent(l.id);
    if (await act(async () => {
      const was = await req('GET', path);
      setLooks(await req('POST', '/looks', { id: l.id, rev: l.rev, record: true }));
      const rev = () => (arr(G.looks.looks).find((x) => x.id === l.id) || {}).rev, now = rev();
      noteUndo(l.name, new Map(), null, { check: () => rev() === now, run: async () => setLooks(await req('POST', '/looks', { id: l.id, rev: now, items: was.items })) });
    })) host.toast(T('recorded', { name: l.name }));
  }
  function renderLow() {
    const lists = G.low === 'lists';
    for (const k of ['pals', 'lists']) R.lowTabs[k].setAttribute('aria-pressed', String((k === 'lists') === lists));
    show(R.pals, !lists); show(R.lists.root, lists); if (!lists) show(R.lists.cells, false); R.main.classList.toggle('has-lists', lists);
    if (lists) R.lists.render(); else renderPals();
  }
  function addToList(l) {
    const x = R.lists.current();
    if (!x) { G.low = 'lists'; changed(); return; }
    R.lists.addLook(l.id).then((ok) => { if (ok) host.toast(T('cue_added', { name: l.name, list: x.name })); });
  }
  function renderPals() {
    const d = D(), fixtures = [...G.attrs].some(([id, defs]) => defs.length && G.lights.some((l) => l.profile === id)), looks = G.looks || { palettes: [], looks: [] };
    const moves = G.lights.some((l) => l.fixture && (G.attrs.get(l.profile) || []).some((q) => MOVES.includes(q.attr))), beams = fixtures && G.lights.some((l) => l.fixture && (G.attrs.get(l.profile) || []).some((q) => !MOVES.includes(q.attr)));
    let cols = 0;
    for (const kind of [...KINDS, 'look']) {
      const C = R.cols[kind], look = kind === 'look', list = look ? arr(looks.looks) : arr(looks.palettes).filter((p) => p.kind === kind), on = look || kind === 'color' || list.length > 0 || (kind === 'position' ? moves : beams);
      show(C.col, on); if (on) cols++;
      const used = look ? null : usedBy(d, kind), sig = JSON.stringify([list, look ? [looks.playing, lit()] : used && d.list.length ? used.id : null]);
      if (C.sig === sig) continue;
      C.sig = sig;
      keepFocus(C.list, () => C.list.replaceChildren(...(list.length ? list.map((o) => (look ? lookRow(o, looks.playing === o.id) : palRow(o, !!used && d.list.length > 0 && used.id === o.id))) : [el('li', { class: 'empty', text: T('no_pals') })])));
    }
    attr(R.pals, 'data-cols', cols);
  }
  function more(o, items) { const b = iconBtn('more', T('menu', { name: o.name }), () => openMenu(b, items()), { 'data-k': 'm-' + o.id, 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'data-help': 'programmer.menu' }); return b; }
  function palRow(p, on) {
    const sw = p.kind === 'color' ? el('span', { class: 'pg-swatch' }) : null; if (sw) sw.style.background = p.color;
    const note = p.kind === 'color' ? '' : isObj(p.aim) ? T(p.aim.path ? 'pal_path' : 'pal_person') : p.aim ? T('pal_point', { x: fmt(p.aim[0], 1), y: fmt(p.aim[1], 1) }) : p.kind === 'position' ? T(Object.keys(p.fixtures || {}).length === 1 ? 'pal_head' : 'pal_heads', { n: Object.keys(p.fixtures || {}).length }) : Object.keys(p.profiles || {}).length > 1 ? T('pal_kinds', { n: Object.keys(p.profiles).length }) : '';
    return el('li', {}, el('button', { type: 'button', class: 'pg-pick', 'data-k': 'p-' + p.id, 'aria-pressed': String(on), 'data-help': 'programmer.p_' + p.kind, title: p.name, onclick: () => takePalette(p) }, sw, el('span', { class: 'pg-pname', text: p.name }), note ? el('span', { class: 'pg-pnote', text: note }) : null),
      more(p, () => [{ text: T('update'), run: () => updatePalette(p) }, { text: T('rename'), run: () => rename(p) }, { text: T('del'), danger: true, run: () => remove(p) }]));
  }
  const askFade = (l) => askName(T('fade_title', { name: l.name }), T('save_go'), fmt(l.fade), async (s) => {
    const v = toNum(s);
    if (!isFinite(v) || v < 0 || v > MAX_FADE) throw new Error(T('bad_fade', { max: MAX_FADE }));
    G.writes++; setLooks(await req('POST', '/looks', { id: l.id, rev: l.rev, fade: Math.round(v * 100) / 100 })); G.writes++;
  }, { label: T('fade'), needed: T('bad_fade', { max: MAX_FADE }) });
  function lookRow(l, on) {
    const f = numField({ label: T('look_fade', { name: l.name }), k: 'f-' + l.id, min: 0, max: MAX_FADE, bad: T('bad_fade', { max: MAX_FADE }), help: 'programmer.look_fade', set: (v) => act(async () => setLooks(await req('POST', '/looks', { id: l.id, rev: l.rev, fade: Math.round(v * 100) / 100 }))) });
    f.put(fmt(l.fade));
    return el('li', { class: 'pg-look' + (on ? ' is-playing' : '') }, el('button', { type: 'button', class: 'pg-pick', 'data-k': 'p-' + l.id, 'aria-label': T(on ? 'stop' : 'play', { name: l.name }), 'data-help': 'programmer.play', 'aria-disabled': lit() || on ? null : 'true', title: l.name, onclick: () => playLook(l) }, icon(on ? 'stop' : 'play'), el('span', { class: 'pg-pname', text: l.name }), el('span', { class: 'pg-pnote', text: on ? T('playing') : T('look_n', { n: l.count }) })),
      el('span', { class: 'pg-lfade' }, f, el('span', { class: 'pg-unit', text: T('fade_u') })),
      more(l, () => [{ text: T('load'), run: () => loadLook(l) }, { text: T('again'), run: () => recordLook(l) }, { text: T('to_list'), run: () => addToList(l) }, { text: T('set_fade'), run: () => askFade(l) }, { text: T('rename'), run: () => rename(l, true) }, { text: T('del'), danger: true, run: () => remove(l, true) }]));
  }
  // a small menu under a button: arrows, Escape, a click beside it
  function closeMenu(back) {
    const m = G.menu; if (!m) return;
    G.menu = null; m.box.remove(); document.removeEventListener('pointerdown', m.out, true); window.removeEventListener('resize', m.shut); document.removeEventListener('scroll', m.shut, true);
    attr(m.b, 'aria-expanded', 'false'); if (back && m.b.isConnected) m.b.focus();
  }
  function openMenu(b, items) {
    if (G.menu) { const same = G.menu.b === b; closeMenu(); if (same) return; }
    const box = el('div', { class: 'menu pg-menu', role: 'menu', onkeydown: (e) => {
      const all = [...box.children], i = all.indexOf(document.activeElement), to = { ArrowDown: (i + 1) % all.length, ArrowUp: (i - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[e.key];
      if (to != null) { all[to].focus(); e.preventDefault(); } else if (e.key === 'Escape' || e.key === 'Tab') { closeMenu(true); e.preventDefault(); e.stopPropagation(); }
    } }, items.map((it) => el('button', { type: 'button', role: 'menuitem', class: 'menu-item' + (it.danger ? ' danger' : ''), 'aria-current': it.on ? 'true' : null, text: it.text, onclick: () => { closeMenu(true); it.run(); } })));
    const shut = (e) => { if (!e || !box.contains(e.target)) closeMenu(); }, out = (e) => { if (!box.contains(e.target) && !b.contains(e.target)) closeMenu(); };
    document.body.append(box);
    const r = b.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
    box.style.left = clamp(r.right - w, 8, window.innerWidth - w - 8) + 'px';
    box.style.top = (r.bottom + h + 8 > window.innerHeight ? Math.max(8, r.top - h - 4) : r.bottom + 4) + 'px';
    G.menu = { b, box, out, shut };
    document.addEventListener('pointerdown', out, true); window.addEventListener('resize', shut); document.addEventListener('scroll', shut, true);
    attr(b, 'aria-expanded', 'true'); box.firstChild.focus({ preventScroll: true });
  }

  // Escape: first what is being done, then the selection
  function onKey(e) {
    if (G.on && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z' && !document.querySelector('dialog[open], .cp-back') && !(e.target.closest && e.target.closest('#assistant, input:not([type="range"]):not([type="color"]), textarea'))) { e.preventDefault(); runUndo(); return; }
    if (!G.on || e.key !== 'Escape' || e.defaultPrevented || G.menu || document.querySelector('dialog[open], .cp-back')) return;
    if (e.target && e.target.closest && e.target.closest('#assistant, input:not([type="range"]), select, textarea')) return;
    if (G.press) { G.press = null; G.path = null; if (G.plan) G.plan.invalidate(); return; }
    if (G.mode) { G.mode = null; changed(); } else if (G.sel.length && (!e.target || e.target === document.body || R.room.contains(e.target))) { G.every = null; select([]); }
  }

  window.Programmer = {
    said: (text, l) => Logic.said(text, l),
    init(h) {
      host = h;
      G.tab = ['plan', '3d', 'list'].includes(h.store.get('pgTab')) ? h.store.get('pgTab') : 'plan'; G.lasso = h.store.get('pgLasso') !== '0'; G.low = h.store.get('pgLow') === 'lists' ? 'lists' : 'pals';
      build();
      document.addEventListener('keydown', onKey);
    },
    onState() {
      if (!host || !G.on) return;
      const p = (host.state() || {}).programmer, k = JSON.stringify([p, lit()]);
      if (host.openId() !== G.pid) { load(); return; }
      if (k !== G.seen) { G.seen = k; derived = null; readSoon(); }
      changed();
    },
    onLive(m) {
      if (Array.isArray(m.strips)) G.strips = m.strips;
      if (m.heads) G.heads = m.heads;
      if (m.ahead && R.lists) R.lists.ahead(m.ahead);
      if (m.limits !== undefined && G.on && G.st) changed();
      if (!G.on || !G.st || !lit()) return;
      paintRoom(!!m.heads);
      if (R.lists) R.lists.live();
      if (G.tab === 'list' && R.rows) renderList();
      const o = m.outputs;
      if (o) roomRevs(o.patch_rev, o.layout_rev);
    },
    openChanged() { if (host && G.on && host.openId() !== G.pid) load(); },
    setVisible(on) {
      if (on === G.on || !host) return;
      G.on = on;
      if (on) { clearInterval(G.timer); clearInterval(G.seer); G.timer = setInterval(watch, 3000); G.seer = setInterval(seePeople, 1000); changed(); load(); } else { clearInterval(G.timer); clearInterval(G.seer); closeMenu(); dropView(); G.mode = null; G.press = null; G.path = null; G.hot = null; }
    },
    visible: () => G.on,
    setLang() { if (!host) return; build(); changed(); },
  };
})();
