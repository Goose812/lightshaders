/* Lightshaders – the ceiling in 3D. WebGL2 with its own shaders, no libraries.

   const view = View3D.mount(container, { layout, settings, onSettingsChange, strings, hint, compact, onLost, onRestored });
   view.supported            false without WebGL2: keep the old 2D renderer
   view.setFrame(strips)     live preview: one hex string per tube, 120 RGB samples, "perceptual" 0-255
   view.setLayout(layout, {keep})  /api/layout: {beams, cube, scenery (scenery.py: drawn with DMX fixtures), tubes: [{name, output, n, xyz: [x,y,z,...]}]}, metres.
                             A tube with fx (and mount) is a DMX fixture: drawn with its beam (web/fixture3d.js).
                             keep: the camera stays where it is
   view.setSettings(partial) view.resize()  view.frameAll()  view.destroy()  view.interactedAt()
   extras: setMode(m), setView(v), toggleFullscreen(), screenshot() -> Promise<Blob>, getSettings(), stats()
   view.setStrings(s)        new UI text in place (object of keys or a function key -> text); keeps camera,
                             fullscreen, open menus. View3D.strings.en / .sv hold the built-in sets.
   view.isLost()             true while the WebGL context is lost
   view.setEditor(ed|null)   Setup > Mapping moves tubes here: ed = {pick(i), move(d, phase, mods), nudge(dir, big), turn(sign, big)}
   view.setSelection(i, movable)  i = index into layout.tubes (-1: none). The selected tube is outlined; a movable one
                             gets arrows along layout x, y and z at its centre. Dragging one calls move([dx, dy, dz]
                             metres since the drag began, 'start' | 'move' | 'end', {shift, alt}); a click on a tube
                             calls pick(i). Keys with the view focused and a movable selection: arrows nudge(dir) along
                             the layout axis nearest the arrow's direction on screen, PageUp/PageDown along z (up/down),
                             [ ] turn(-1 | 1) (Shift: big). The page applies the steps and the limits.
                             A list of indexes instead: all of them are marked, none can be moved.
   The programmer's page (programmer.js) also uses:
   view.setPicking('off' | 'select' | 'point')
                             select: view.onPick({hits: [indexes], add, lasso}) after a click (one hit, or none beside every
                             light) or a lasso: a drag that starts with Shift, or any drag after view.setLasso(true).
                             add: Shift, Ctrl or ⌘ was held. point: view.onPoint([x, y], done) while clicking or dragging,
                             the place on the level plane view.setPointHeight(z) metres below the ceiling
   view.setAim([x, y, z] | null, path)  a mark at that place, with a line down to the floor; path: [[x, y, z], ...], drawn too
   view.setHeads({mac: [pan, tilt, beam]})  where these fixtures point now, in degrees (null: it hasn't got that one);
                             the others, and all of them after {}, point as the layout says. Needs mac in the layout's tubes.
                             Heads with a known speed swing there; the first time, and after null, all are there at once
   view.setDark([mac, ...])  these fixtures give no light now, whatever colour the feed has (off limits: limits.py)
   view.setAreas(areas, id)  the areas that are off limits for moving heads ([{id, points, from, to}], heights above the floor):
                             the layout's own (layout.limits) are drawn already; this shows a draft of them, id: the chosen one

   Options:
     strings     object or function(key) -> text; missing keys fall back to English
     hint        false hides the control hint
     compact     true: only Mode, Camera and Frame all in the toolbar, no HUD scale (small previews, the studio)
     onLost()    called when the GPU context is lost and not back within ~3 s (fall back to a 2D preview)
     onRestored() called if it comes back after onLost
     roomHeight  metres, floor to ceiling (default 2.9), for the "From the floor" camera
     film        [width, height]: for filming (web/film.js). The picture has exactly that many pixels and is drawn only when
                 view.film.draw(t, dt, {tubes, heads, jets}) asks: the colours, heads, gas and haze of second t, nothing
                 eased, dt since the frame before; -> its canvas, to be read at once. view.film.pose(view.getPose()) stands
                 where another view's camera stands

   With DMX fixtures there can be more in the room (settings people, glow and swing; the maths are web/stage3d.js's). People move
   to View3D.setBeat(bpm or null, phase 0..1), which all views on the page share; a film has a beat of its own.

   View modes (shading only): lit | flat | structure | index | heat     (View3D.modes)
   Cameras: persp | top | map (top, orthographic, metre labels) | front | side (both orthographic) | floor
            (View3D.views; keys 1-6). settings.camera remembers the last one. Old saved settings with
            mode 'map' load as camera 'map' + mode 'lit'; setMode('map') still works (= setView('map')).

   Controls: drag orbit (pan in orthographic cameras), right/middle-drag or Shift-drag pan, Ctrl/⌘ + wheel zoom
   (plain wheel in fullscreen), Unreal style: Alt + left-drag orbit, Alt + right-drag dolly, middle-drag pan.
   Keys on the view: F frame all, 1-6 cameras, arrows orbit, +/- zoom; in menus arrows/Home/End move,
   Enter/Space pick, Escape closes.

   World space: X = layout x (along the beams), Y = up (0 = ceiling, the tubes hang at negative Y),
   Z = layout y (beam to beam). Rendering: HDR scene (MSAA) -> bloom (13-tap down / tent up chain)
   -> exposure, tone map (Khronos PBR Neutral), sRGB, dither. The ceiling catches the tubes' light:
   a small light map summed over the 120 samples per tube, redrawn only when the colours change.
   Every mount is self-contained (own context, DOM, listeners): several views can share a page. */
(function () {
  'use strict';

  const PIX = 120;                 // samples per tube in the live feed (engine PREVIEW_PIXELS)
  const DEG = Math.PI / 180;
  const SIDES = 12;                // around the tube
  const CAP = 4;                   // rings in each end cap

  const DEFAULTS = {
    mode: 'lit',          // lit | flat | structure | index | heat
    camera: 'persp',      // persp | top | map | front | side | floor
    thickness: 3,         // tube diameter, cm (the real ones are thinner; this reads at room scale)
    exposure: 0,          // EV
    bloom: 1,             // strength 0..2
    bloomRadius: 0.75,    // 0..1
    matchLeds: true,      // apply the LEDs' 2.2 gamma (as dim as the real ceiling) vs the brighter preview look
    grid: true,
    beams: true,
    dots: false,
    wash: true,           // light on the ceiling
    background: 'gradient', // black | gradient
    haze: 0.5,            // how much a fixture's beam shows in the air, 0..1 (only with DMX fixtures)
    drift: 0.5,           // how uneven that haze is, 0..1: it moves slowly; 0 = the same everywhere (only with DMX fixtures)
    room: 0.5,            // how much of the rig's own light the room takes, 0..1 (only with DMX fixtures)
    glow: 0,              // decor that lights up in blue light, 0..1 (only with DMX fixtures)
    people: 'off',        // off | few | crowd, in front of the rig (only with DMX fixtures)
    swing: true,          // heads turn as fast as their profile says, where it does; false: at once
    quality: 'auto',      // auto | low | medium | high
    autoOrbit: false,
    orbitSpeed: 6,        // degrees per second
    fpsCap: 0,            // 0 = display rate, 30, 60
  };
  const MODES = ['lit', 'flat', 'structure', 'index', 'heat'];
  const VIEWS = ['persp', 'top', 'map', 'front', 'side', 'floor'];
  const ORTHO = { map: 1, front: 1, side: 1 };
  const PEOPLE = { off: 0, few: 7, crowd: 48 };

  const STRINGS_EN = {
    mode: 'View mode', mode_lit: 'Lit', mode_flat: 'Flat', mode_structure: 'Structure', mode_index: 'LED index',
    mode_heat: 'Brightness', mode_map: 'Top map',
    view: 'Camera', view_persp: 'Perspective', view_top: 'Top', view_map: 'Top (ortho map)', view_front: 'Front (ortho)', view_side: 'Side (ortho)', view_floor: 'From the floor',
    frame: 'Frame all', orbit: 'Auto-orbit', orbit_off: 'Auto-orbit works in the perspective cameras, not in orthographic ones', fullscreen: 'Fullscreen', exit_fullscreen: 'Exit fullscreen',
    shot: 'Save as PNG', settings: 'View settings', close: 'Close', reset: 'Reset to defaults',
    hint: 'Drag to orbit · right-drag to pan · {key} + scroll to zoom', hint_fs: 'Drag to orbit · right-drag to pan · scroll to zoom',
    hint_touch: 'Drag to orbit · two fingers to pan and zoom',
    hint_map: 'Drag to pan · {key} + scroll to zoom', hint_map_fs: 'Drag to pan · scroll to zoom', hint_map_touch: 'Drag to pan · pinch to zoom',
    hint_short: 'Drag to orbit · pinch to zoom', hint_map_short: 'Drag to pan · pinch to zoom', hint_short_mouse: 'Drag to orbit · {key} + scroll to zoom',
    legend_index: 'first LED → last', legend_heat: 'off → full', wheel_hint: 'Hold {key} and scroll to zoom',
    led: 'LED {i} of {n}', label: '3D view of the lights',
    s_look: 'Look', s_scene: 'Room', s_perf: 'Performance',
    s_thickness: 'Tube thickness', s_exposure: 'Exposure', s_bloom: 'Bloom', s_radius: 'Bloom radius',
    s_match: 'Match the LEDs', s_match_hint: 'Applies the LEDs’ gamma, about as bright as the real lights. Off: the brighter preview look.',
    s_haze: 'Haze', s_drift: 'Drifting haze', s_room: 'Light in the room',
    s_glow: 'UV glow', s_people: 'People', people_off: 'Off', people_few: 'A few', people_crowd: 'A crowd',
    s_swing: 'Real head speed', s_swing_hint: 'For heads whose profile has a pan and tilt speed.',
    jet: 'CO2 (drawing only)', jet_short: 'CO2', jet_hint: 'Draws the CO2 jets while you hold it. Nothing is sent.',
    aim: 'Pan {p}, tilt {t}, beam {b}', aim_b: 'Beam {b}', aim_none: 'none',
    s_grid: 'Grid', s_beams: 'Ceiling beams', s_dots: 'LED dots', s_wash: 'Light on the ceiling', s_bg: 'Background',
    bg_black: 'Black', bg_gradient: 'Soft', s_quality: 'Quality', q_auto: 'Auto', q_low: 'Low', q_medium: 'Medium', q_high: 'High',
    s_orbit_speed: 'Orbit speed', s_fps: 'Frame rate', fps_0: 'Display', fps_30: '30', fps_60: '60',
    person: 'Person {n}', person_drag: 'Person {n}: drag to move · arrows nudge · Delete removes',
    person_walker: 'Person {n} walks around by itself: drag to take over',
    person_sensor: 'Person {n}, seen by the sensor',
  };
  const STRINGS_SV = {
    mode: 'Visningsläge', mode_lit: 'Tänd', mode_flat: 'Platt', mode_structure: 'Struktur', mode_index: 'LED-index',
    mode_heat: 'Ljusstyrka', mode_map: 'Karta',
    view: 'Kamera', view_persp: 'Perspektiv', view_top: 'Ovanifrån', view_map: 'Ovanifrån (karta, orto)', view_front: 'Framifrån (orto)', view_side: 'Från sidan (orto)', view_floor: 'Från golvet',
    frame: 'Visa allt', orbit: 'Snurra runt', orbit_off: 'Snurra runt fungerar i perspektivkamerorna, inte i ortografiska vyer', fullscreen: 'Helskärm', exit_fullscreen: 'Lämna helskärm',
    shot: 'Spara som PNG', settings: 'Visningsinställningar', close: 'Stäng', reset: 'Återställ',
    hint: 'Dra för att snurra · högerdra för att flytta · {key} + scrolla för att zooma', hint_fs: 'Dra för att snurra · högerdra för att flytta · scrolla för att zooma',
    hint_touch: 'Dra för att snurra · två fingrar för att flytta och zooma',
    hint_map: 'Dra för att flytta · {key} + scrolla för att zooma', hint_map_fs: 'Dra för att flytta · scrolla för att zooma', hint_map_touch: 'Dra för att flytta · nyp för att zooma',
    hint_short: 'Dra för att snurra · nyp för att zooma', hint_map_short: 'Dra för att flytta · nyp för att zooma', hint_short_mouse: 'Dra för att snurra · {key} + scrolla för att zooma',
    legend_index: 'första LED → sista', legend_heat: 'släckt → fullt', wheel_hint: 'Håll {key} och scrolla för att zooma',
    led: 'LED {i} av {n}', label: '3D-vy av lamporna',
    s_look: 'Utseende', s_scene: 'Rummet', s_perf: 'Prestanda',
    s_thickness: 'Rörens tjocklek', s_exposure: 'Exponering', s_bloom: 'Glöd', s_radius: 'Glödens radie',
    s_match: 'Som lysdioderna', s_match_hint: 'Använder lysdiodernas gamma, ungefär lika ljust som de riktiga lamporna. Av: den ljusare förhandsvisningen.',
    s_haze: 'Dis', s_drift: 'Drivande dis', s_room: 'Ljus i rummet',
    s_glow: 'UV-glöd', s_people: 'Publik', people_off: 'Av', people_few: 'Några', people_crowd: 'Många',
    s_swing: 'Verklig rörelsehastighet', s_swing_hint: 'För rörliga huvuden vars profil har pan- och tilthastighet.',
    jet: 'CO2 (bara en bild)', jet_short: 'CO2', jet_hint: 'Ritar CO2-strålarna så länge du håller in den. Inget skickas.',
    aim: 'Pan {p}, tilt {t}, stråle {b}', aim_b: 'Stråle {b}', aim_none: 'saknas',
    s_grid: 'Rutnät', s_beams: 'Takbalkar', s_dots: 'LED-punkter', s_wash: 'Ljus i taket', s_bg: 'Bakgrund',
    bg_black: 'Svart', bg_gradient: 'Mjuk', s_quality: 'Kvalitet', q_auto: 'Auto', q_low: 'Låg', q_medium: 'Mellan', q_high: 'Hög',
    s_orbit_speed: 'Snurrfart', s_fps: 'Bildfrekvens', fps_0: 'Skärmen', fps_30: '30', fps_60: '60',
    person: 'Person {n}', person_drag: 'Person {n}: dra för att flytta · pilarna knuffar · Delete tar bort',
    person_walker: 'Person {n} går runt själv: dra för att ta över',
    person_sensor: 'Person {n}, sedd av sensorn',
  };

  // ------------------------------------------------------------------ small maths
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  function mul4(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
    return o;
  }
  function perspective(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
  }
  function ortho(hw, hh, near, far) {
    return new Float32Array([1 / hw, 0, 0, 0, 0, 1 / hh, 0, 0, 0, 0, -2 / (far - near), 0, 0, 0, -(far + near) / (far - near), 1]);
  }
  // camera basis from azimuth / elevation; never degenerate, even straight above
  function basis(az, el) {
    const e = [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)];
    const f = [-e[0], -e[1], -e[2]];
    const r = [Math.cos(az), 0, -Math.sin(az)];
    const u = cross(r, f);
    return { e, f, r, u };
  }
  function viewMatrix(B, eye) {
    const { r, u, f } = B;
    return new Float32Array([r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0,
      -dot(r, eye), -dot(u, eye), dot(f, eye), 1]);
  }
  const angleWrap = (a) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));

  // ------------------------------------------------------------------ DMX fixtures (a layout tube with fx)
  // body, lens, beam, the light where the beam lands, and the outline of its aim; null without fixtures, and then none
  // of their shaders and buffers exist
  const REACH = 30;                // a beam that meets nothing ends here, metres from its lens
  const toWorld = (p) => [p[0], -p[2], p[1]];
  function buildFixtures(layout, list) {
    if (!list.length) return null;
    const floor = window.Fixture3D.floor(layout, 2.9);
    list.forEach((x) => { x.parts = fixtureParts(x, floor); });
    const size = layout && layout.room && layout.room.size;
    return inWalls(Object.assign({ floor, list, count: list.length, jet: jetsOf(list, floor), things: layout && Array.isArray(layout.scenery) ? layout.scenery : null, size: Array.isArray(size) && size.length === 2 && size.every((v) => v > 0) ? size : null }, joinParts(list, ['body', 'beam', 'pool', 'aim'])));
  }
  // the light on the floor and the ceiling ends at the room's walls, where the layout's scenery has them
  function inWalls(f) {
    if (!hasWalls(f)) return f;
    for (let i = 8; i < f.pool.length; i += 16) for (let c = 0; c < 4; c++) f.pool[i + c] = clamp(f.pool[i + c], 0, f.size[c % 2]);
    return f;
  }
  const hasWalls = (f) => !!(f && f.size && f.things && f.things.some((t) => t && t.kind === 'walls'));
  // where the CO2 jets blow: nozzle, direction. A jet that stands on the floor and isn't turned up in the layout blows up all the same
  function jetsOf(list, floor) {
    const out = [];
    list.forEach(({ fx, pose }) => {
      if (!fx.jet) return;
      const L = toWorld(pose.lens), D = toWorld(pose.dir);
      if (D[1] < -0.5 && L[1] + floor < 1) D[1] = -D[1];
      out.push(L[0], L[1], L[2], -floor, D[0], D[1], D[2], out.length);
    });
    return out.length ? new Float32Array(out) : null;
  }
  // the fixtures' parts one after another, as the buffers take them
  function joinParts(list, keys) {
    const out = {};
    keys.forEach((k) => {
      const all = new Float32Array(list.reduce((n, x) => n + x.parts[k].length, 0));
      let at = 0;
      list.forEach((x) => { all.set(x.parts[k], at); if (k === 'body') x.bodyAt = at; at += x.parts[k].length; });
      out[k] = all;
    });
    return out;
  }
  // a fixture's own place in the scene: what picks and labels use, from its pose
  function placeFixture(tube, pose) {
    const a = toWorld(pose.at), b = toWorld(pose.lens);
    tube.led = new Float32Array([...b, ...b]);
    tube.samples = new Float32Array([...a, 0, ...a.map((v, c) => (v + b[c]) / 2), 0, ...b, 1]);
    return [a, b];
  }
  const DISC = 20, RAYS = 48;
  const circle = (n) => Array.from({ length: n + 1 }, (_, i) => [Math.cos(i / n * 2 * Math.PI), Math.sin(i / n * 2 * Math.PI)]);
  const ON_DISC = circle(DISC), ON_EDGE = circle(RAYS);
  function fixtureParts({ tube, fx, pose }, floor) {
    const F3 = window.Fixture3D, beam = [], pool = [], aim = [], id = tube.id, v = F3.shape(fx, pose);
    const body = new Float32Array(v.length / 8 * 10 + (fx.light ? DISC * 30 : 0));      // (made again for every head that turns, in every frame)
    let at = 0;
    const put = (x, y, z, nx, ny, nz, u, w, kind) => {
      body[at] = x; body[at + 1] = y; body[at + 2] = z; body[at + 3] = nx; body[at + 4] = ny; body[at + 5] = nz;
      body[at + 6] = u; body[at + 7] = w; body[at + 8] = id; body[at + 9] = kind; at += 10;
    };
    const parts = { body, beam, pool, aim };
    for (let i = 0; i < v.length; i += 8) put(v[i], -v[i + 2], v[i + 1], v[i + 3], -v[i + 5], v[i + 4], v[i + 6], v[i + 7], 0);
    if (fx.light) {
      const L = toWorld(pose.lens), D = toWorld(pose.dir), k = Math.tan(pose.half), r0 = clamp(+fx.lens || 0.05, 0.005, 1), soft = fx.soft ? 1 : 0;
      const U = norm(cross(Math.abs(D[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], D)), W = cross(D, U);
      const on = (a, r, s) => { const c = a[0] * r, q = a[1] * r; return [L[0] + D[0] * s + U[0] * c + W[0] * q, L[1] + D[1] * s + U[1] * c + W[1] * q, L[2] + D[2] * s + U[2] * c + W[2] * q]; };
      // the lens: a disc just in front of the head's open end
      const mid = on(ON_DISC[0], 0, 0.003), dot3 = (p, r) => put(p[0], p[1], p[2], D[0], D[1], D[2], r, 0, 1);
      for (let i = 0, p = on(ON_DISC[0], r0 * 1.1, 0.003); i < DISC; i++) {
        const q = on(ON_DISC[i + 1], r0 * 1.1, 0.003);
        dot3(mid, 0); dot3(p, 1); dot3(q, 1); p = q;
      }
      // 48 rays along the cone's edge: where each meets the floor and the ceiling
      const edge = [], hits = { floor: [], ceiling: [] };
      let len = 0;
      for (let i = 0; i < RAYS; i++) {
        const a = ON_EDGE[i], p = on(a, r0, 0), q = on(a, r0 + k, 1), dy = q[1] - p[1];       // (per metre along the axis)
        let s = Infinity, plane = null;
        if (dy < -1e-6 && p[1] >= -floor) { s = (-floor - p[1]) / dy; plane = 'floor'; }
        else if (dy > 1e-6 && p[1] <= 0) { s = -p[1] / dy; plane = 'ceiling'; }
        len = Math.max(len, Math.min(s, REACH));
        const far = s > REACH, e = on(a, r0 + k * Math.min(s, REACH), Math.min(s, REACH));
        edge.push({ p, e, plane: far ? null : plane });
        if (plane) hits[plane].push(e);
      }
      beam.push(L[0], L[1], L[2], r0, D[0], D[1], D[2], k, len + 0.02, soft, id, -floor);
      const h = F3.hit(pose.lens, pose.dir, floor), meets = h.plane && h.d <= REACH;
      const end = toWorld(meets ? h.p : pose.lens.map((c, i) => c + pose.dir[i] * Math.min(3, REACH)));
      tube.aimAt = meets && h.d <= 14 ? end : null;
      tube.aimBox = [];                                // (the light around it, at most 3 m each way: the camera's fit takes it in)
      if (meets) hits[h.plane].push(end);
      Object.keys(hits).forEach((pl) => {
        const e = hits[pl];
        if (e.length < 2) return;
        const xs = e.map((p) => p[0]), zs = e.map((p) => p[2]), x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
        const m = 0.02 + 0.01 * Math.max(x1 - x0, z1 - z0);
        if (tube.aimAt && pl === h.plane) {
          const near = (v, c) => clamp(v, c - 3, c + 3);
          [[x0, z0], [x1, z0], [x0, z1], [x1, z1]].forEach(([x, z]) => tube.aimBox.push([near(x, end[0]), end[1], near(z, end[2])]));
        }
        pool.push(L[0], L[1], L[2], r0, D[0], D[1], D[2], k, x0 - m, z0 - m, x1 + m, z1 + m, pl === 'floor' ? -floor : 0, soft, id, 0);
      });
      const line = (a, b) => aim.push(a[0], a[1], a[2], id, b[0], b[1], b[2], id);
      line(L, end);
      edge.forEach((e, i) => {
        const nx = edge[(i + 1) % RAYS];
        if (e.plane && e.plane === nx.plane) line(e.e, nx.e);
        if (i % 12 === 0) line(e.p, e.plane || !meets ? e.e : on(ON_EDGE[i], r0 + k * 3, 3));
      });
    }
    return parts;
  }

  // ------------------------------------------------------------------ areas that are off limits for moving heads (layout.limits)
  // none: null, and then none of their shader and buffers exist
  const cleanAreas = (list) => (Array.isArray(list) ? list : []).filter((a) => a && Array.isArray(a.points) && a.points.length >= 3
    && a.points.every((p) => Array.isArray(p) && isFinite(p[0]) && isFinite(p[1])) && isFinite(a.from) && isFinite(a.to));
  // an outline as triangles (corner numbers), ear by ear; none for one whose sides cross
  function triangles(ps) {
    const turn = (a, b, c) => (ps[b][0] - ps[a][0]) * (ps[c][1] - ps[a][1]) - (ps[b][1] - ps[a][1]) * (ps[c][0] - ps[a][0]);
    let left = ps.map((p, i) => i);
    if (ps.reduce((s, p, i) => { const q = ps[(i + 1) % ps.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) < 0) left.reverse();
    const out = [];
    while (left.length > 3) {
      const n = left.length, at = left.findIndex((b, i) => {
        const a = left[(i + n - 1) % n], c = left[(i + 1) % n];
        return turn(a, b, c) > 0 && !left.some((k) => k !== a && k !== b && k !== c && turn(a, b, k) >= 0 && turn(b, c, k) >= 0 && turn(c, a, k) >= 0);
      });
      if (at < 0) {                                    // (corners in line, or crossing sides)
        const flat = left.findIndex((b, i) => Math.abs(turn(left[(i + n - 1) % n], b, left[(i + 1) % n])) < 1e-9);
        if (flat < 0) return [];
        left.splice(flat, 1);
        continue;
      }
      out.push([left[(at + n - 1) % n], left[at], left[(at + 1) % n]]);
      left.splice(at, 1);
    }
    return out.concat([left]);
  }
  // faces: x, y, z and what it is: 0 a side or the top, 1 the bottom (hatched); + 4 for the chosen area. Edges: both ends, the first with 0 or 4
  function buildAreas(areas, floor, room, chosen) {      // (floor: as drawn, room: where the room's height puts it: limits.Areas)
    const faces = [], lines = [];
    areas.forEach((a) => {
      const lo = Math.min(0, floor + Math.min(a.from, a.to)), hi = Math.min(0, room + Math.max(a.from, a.to)), k = a.id === chosen ? 4 : 0, ps = a.points;
      const put = (to, p, y, what) => to.push(p[0], y, p[1], what + k);
      triangles(ps).forEach((t) => { t.forEach((i) => put(faces, ps[i], lo, 1)); t.forEach((i) => put(faces, ps[i], hi, 0)); });
      ps.forEach((p, i) => {
        const q = ps[(i + 1) % ps.length];
        [[p, lo], [q, lo], [q, hi], [p, lo], [q, hi], [p, hi]].forEach(([c, y]) => put(faces, c, y, 0));
        [[p, lo, q, lo], [p, hi, q, hi], [p, lo, p, hi]].forEach(([c, y, d, z]) => { put(lines, c, y, 0); lines.push(d[0], z, d[1]); });
      });
    });
    return { faces: new Float32Array(faces), lines: new Float32Array(lines) };
  }

  // ------------------------------------------------------------------ geometry from /api/layout
  // smoothed LED path (gaussian, point-reflected at the ends so they stay put) -> centripetal
  // Catmull-Rom through every 4th LED -> rings with parallel-transport frames, hemispherical caps
  function buildScene(layout) {
    const src = layout && Array.isArray(layout.tubes) ? layout.tubes : [];
    const count = {};
    src.forEach((t) => { const k = String(t.name != null ? t.name : ''); count[k] = (count[k] || 0) + 1; });
    const V = [], I = [], D = [], tubes = [], fixtures = [];
    let vcount = 0;
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    src.forEach((t, ti) => {
      const xyz = Array.isArray(t.xyz) ? t.xyz : [];
      const nLeds = Math.min(Number(t.n) || Math.floor(xyz.length / 3), Math.floor(xyz.length / 3));
      if (nLeds < 1) return;
      // one pixel (a par, a single DMX fixture): drawn as a short upright pill, 8 cm tall, centred on its position,
      // built like a two-LED tube that shows the one colour; it is picked, lit and outlined like any tube
      const one = nLeds === 1, n = one ? 2 : nLeds;
      const id = tubes.length;
      if (one && t.fx && window.Fixture3D) {           // a DMX fixture: its own shape (buildFixtures); picked along its body
        const pose = window.Fixture3D.pose(t.fx, t.mount, [+xyz[0] || 0, +xyz[1] || 0, +xyz[2] || 0]);
        const a = toWorld(pose.at), b = toWorld(pose.lens), name = String(t.name != null ? t.name : 'Tube ' + (ti + 1));
        const tube = {
          id, src: ti, name, output: t.output, n: 1, one, fx: t.fx, len: 0,      // (len 0: it lights the ceiling with its beam only)
          label: count[name] > 1 && t.output != null ? name + ' · ' + t.output : name, labelAt: a, start: a, at: a,
        };
        for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], a[c], b[c]); mx[c] = Math.max(mx[c], a[c], b[c]); }
        tubes.push(tube);
        placeFixture(tube, pose);
        fixtures.push({ tube, fx: t.fx, pose, mac: t.mac, mount: t.mount, own: t.fx });     // (own: as the layout says)
        return;
      }
      const P = new Float64Array(n * 3);
      for (let i = 0; i < n; i++) { const j = one ? 0 : i; P[i * 3] = +xyz[j * 3] || 0; P[i * 3 + 1] = -(+xyz[j * 3 + 2] || 0); P[i * 3 + 2] = +xyz[j * 3 + 1] || 0; }
      if (one) { P[1] += 0.04; P[4] -= 0.04; }
      // gaussian smoothing, sigma 3.5 LEDs: real tubes can't bend tighter than a few cm
      const sig = 3.5, R = 10, w = [];
      for (let k = -R; k <= R; k++) w.push(Math.exp(-(k * k) / (2 * sig * sig)));
      const S = new Float64Array(n * 3);
      const at = (i, c) => {
        if (i < 0) { const j = Math.min(n - 1, -i); return 2 * P[c] - P[j * 3 + c]; }
        if (i >= n) { const j = Math.max(0, 2 * (n - 1) - i); return 2 * P[(n - 1) * 3 + c] - P[j * 3 + c]; }
        return P[i * 3 + c];
      };
      for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) {
        let s = 0, ws = 0;
        for (let k = -R; k <= R; k++) { s += at(i + k, c) * w[k + R]; ws += w[k + R]; }
        S[i * 3 + c] = s / ws;
      }
      S[0] = P[0]; S[1] = P[1]; S[2] = P[2];
      // control points every 4th LED (and the last)
      const ctl = [], cu = [];
      for (let i = 0; i < n; i += 4) { ctl.push([S[i * 3], S[i * 3 + 1], S[i * 3 + 2]]); cu.push(i); }
      if (cu[cu.length - 1] !== n - 1) { ctl.push([S[(n - 1) * 3], S[(n - 1) * 3 + 1], S[(n - 1) * 3 + 2]]); cu.push(n - 1); }
      const m = ctl.length;
      const C = (j) => {
        if (j < 0) return ctl.length > 1 ? [2 * ctl[0][0] - ctl[1][0], 2 * ctl[0][1] - ctl[1][1], 2 * ctl[0][2] - ctl[1][2]] : ctl[0];
        if (j >= m) return m > 1 ? [2 * ctl[m - 1][0] - ctl[m - 2][0], 2 * ctl[m - 1][1] - ctl[m - 2][1], 2 * ctl[m - 1][2] - ctl[m - 2][2]] : ctl[m - 1];
        return ctl[j];
      };
      const SUB = 2, pts = [], us = [];
      for (let j = 0; j < m - 1; j++) {
        const p0 = C(j - 1), p1 = C(j), p2 = C(j + 1), p3 = C(j + 2);
        const k01 = Math.max(Math.sqrt(Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2])), 1e-3);
        const k12 = Math.max(Math.sqrt(Math.hypot(p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2])), 1e-3);
        const k23 = Math.max(Math.sqrt(Math.hypot(p3[0] - p2[0], p3[1] - p2[1], p3[2] - p2[2])), 1e-3);
        const t0 = 0, t1 = k01, t2 = t1 + k12, t3 = t2 + k23;
        for (let s = 0; s < SUB; s++) {
          const tt = t1 + (t2 - t1) * (s / SUB), q = [0, 0, 0];
          for (let c = 0; c < 3; c++) {
            const A1 = ((t1 - tt) * p0[c] + (tt - t0) * p1[c]) / (t1 - t0);
            const A2 = ((t2 - tt) * p1[c] + (tt - t1) * p2[c]) / (t2 - t1);
            const A3 = ((t3 - tt) * p2[c] + (tt - t2) * p3[c]) / (t3 - t2);
            const B1 = ((t2 - tt) * A1 + (tt - t0) * A2) / (t2 - t0);
            const B2 = ((t3 - tt) * A2 + (tt - t1) * A3) / (t3 - t1);
            q[c] = ((t2 - tt) * B1 + (tt - t1) * B2) / (t2 - t1);
          }
          pts.push(q); us.push(cu[j] + (cu[j + 1] - cu[j]) * (s / SUB));
        }
      }
      pts.push(ctl[m - 1]); us.push(n - 1);
      const k = pts.length;
      // tangents, arc length, frames
      const T = [], arc = [0];
      for (let i = 0; i < k; i++) {
        const a = pts[Math.max(0, i - 1)], b = pts[Math.min(k - 1, i + 1)];
        const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        T.push(Math.hypot(d[0], d[1], d[2]) > 1e-7 ? norm(d) : (T[i - 1] || [1, 0, 0]));
        if (i) arc.push(arc[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]));
      }
      const t0v = T[0];
      let Nn = Math.abs(t0v[1]) < 0.9 ? norm(cross(t0v, [0, 1, 0])) : norm(cross(t0v, [1, 0, 0]));
      const Nr = [], Br = [];
      for (let i = 0; i < k; i++) {
        const t = T[i], d = dot(Nn, t);
        let q = [Nn[0] - d * t[0], Nn[1] - d * t[1], Nn[2] - d * t[2]];
        if (Math.hypot(q[0], q[1], q[2]) < 1e-6) q = Nn;
        Nn = norm(q);
        Nr.push(Nn); Br.push(norm(cross(t, Nn)));
      }
      const texU = (u) => (u * (PIX - 1) / (n - 1) + 0.5) / PIX;
      const vert = (p, nr, u, around, s) => {
        V.push(p[0], p[1], p[2], nr[0], nr[1], nr[2], texU(u), around, s, id, u, n);
        return vcount++;
      };
      // body
      const base = vcount;
      for (let i = 0; i < k; i++) {
        for (let sdx = 0; sdx <= SIDES; sdx++) {
          const a = (sdx / SIDES) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
          vert(pts[i], [Nr[i][0] * ca + Br[i][0] * sa, Nr[i][1] * ca + Br[i][1] * sa, Nr[i][2] * ca + Br[i][2] * sa], us[i], sdx / SIDES, arc[i]);
        }
      }
      const RW = SIDES + 1;
      for (let i = 0; i < k - 1; i++) for (let sdx = 0; sdx < SIDES; sdx++) {
        const a = base + i * RW + sdx, b = a + RW;
        I.push(a, b, a + 1, a + 1, b, b + 1);
      }
      // caps: hemisphere, offset direction = shading normal (scaled by the radius in the shader)
      [[0, -1], [k - 1, 1]].forEach(([i, sg]) => {
        const cb = vcount, t = T[i];
        for (let r = 0; r <= CAP; r++) {
          const ph = (r / CAP) * Math.PI / 2, cp = Math.cos(ph), sp = Math.sin(ph);
          for (let sdx = 0; sdx <= SIDES; sdx++) {
            const a = (sdx / SIDES) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
            const rn = [Nr[i][0] * ca + Br[i][0] * sa, Nr[i][1] * ca + Br[i][1] * sa, Nr[i][2] * ca + Br[i][2] * sa];
            vert(pts[i], [rn[0] * cp + t[0] * sg * sp, rn[1] * cp + t[1] * sg * sp, rn[2] * cp + t[2] * sg * sp], us[i], sdx / SIDES, arc[i]);
          }
        }
        for (let r = 0; r < CAP; r++) for (let sdx = 0; sdx < SIDES; sdx++) {
          const a = cb + r * RW + sdx, b = a + RW;
          I.push(a, b, a + 1, a + 1, b, b + 1);
        }
      });
      // LED dots and the samples used for the ceiling light
      const led = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        led[i * 3] = S[i * 3]; led[i * 3 + 1] = S[i * 3 + 1]; led[i * 3 + 2] = S[i * 3 + 2];
        D.push(S[i * 3], S[i * 3 + 1], S[i * 3 + 2], texU(i), id);
      }
      const samples = new Float32Array(k * 4);
      for (let i = 0; i < k; i++) {
        samples[i * 4] = pts[i][0]; samples[i * 4 + 1] = pts[i][1]; samples[i * 4 + 2] = pts[i][2]; samples[i * 4 + 3] = us[i];
        for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], pts[i][c]); mx[c] = Math.max(mx[c], pts[i][c]); }
      }
      // the label sits on the lowest stretch of the middle third
      let lab = Math.floor(k / 2);
      for (let i = Math.floor(k / 3); i < Math.floor(2 * k / 3); i++) if (pts[i][1] < pts[lab][1]) lab = i;
      const name = String(t.name != null ? t.name : 'Tube ' + (ti + 1));
      tubes.push({
        id, src: ti, name, output: t.output, n: nLeds, one, led, samples, len: arc[k - 1],
        label: count[name] > 1 && t.output != null ? name + ' · ' + t.output : name,
        labelAt: pts[lab], start: pts[0],
      });
    });
    if (!tubes.length) { mn[0] = 0; mn[1] = -1; mn[2] = 0; mx[0] = 4.8; mx[1] = 0; mx[2] = 3.9; }
    // beams: a number = distance (beams at y = 0 and y = that), or a list of y positions
    let beamZ = [];
    if (layout && typeof layout.beams === 'number' && isFinite(layout.beams)) beamZ = [0, layout.beams];
    else if (layout && Array.isArray(layout.beams)) beamZ = layout.beams.filter((v) => typeof v === 'number' && isFinite(v));
    const zmin = Math.min(mn[2], ...beamZ), zmax = Math.max(mx[2], ...beamZ);
    const room = [Math.min(0, mn[0]) - 0.1, zmin - 0.1, mx[0] + 0.15, zmax + 0.1];
    const area = [room[0] - 1.6, room[1] - 1.6, room[2] + 1.6, room[3] + 1.6];
    const beamV = [];
    const BW = 0.1, BH = 0.18;
    beamZ.forEach((z) => {
      const x0 = room[0] - 0.25, x1 = room[2] + 0.25;
      const UV = [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]];
      const box = (a, b, nrm) => { [a[0], a[1], a[2], a[0], a[2], a[3]].forEach((p, i) => beamV.push(p[0], p[1], p[2], nrm[0], nrm[1], nrm[2], UV[i][0], UV[i][1])); };
      const y0 = 0, y1 = BH, z0 = z - BW / 2, z1 = z + BW / 2;
      box([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], null, [0, -1, 0]);
      box([[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]], null, [0, 0, -1]);
      box([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], null, [0, 0, 1]);
      box([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], null, [-1, 0, 0]);
      box([[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], null, [1, 0, 0]);
    });
    return {
      tubes, verts: new Float32Array(V), idx: new Uint32Array(I), dots: new Float32Array(D),
      beams: new Float32Array(beamV), beamZ, beamW: BW, room, area, fix: buildFixtures(layout, fixtures),
      box: [mn, mx], ctr: [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2],
    };
  }

  // ------------------------------------------------------------------ shaders
  const GLSL_COMMON = `#version 300 es
precision highp float;
precision highp int;
`;
  const VS_FULL = GLSL_COMMON + `
out vec2 v_uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;
  const FS_BG = GLSL_COMMON + `
in vec2 v_uv;
uniform int u_bg;
uniform float u_aspect;
uniform vec3 u_air;       // the rig's light in the room
out vec4 o;
void main() {
  if (u_bg == 0) { o = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec2 p = (v_uv - vec2(0.5, 1.08)) * vec2(u_aspect, 1.0);
  float g = exp(-dot(p, p) * 1.6);
  o = vec4(vec3(0.0016, 0.0016, 0.0019) + vec3(0.0105, 0.0105, 0.0098) * g + u_air * (0.008 + 0.022 * g), 1.0);
}`;
  const VS_TUBE = GLSL_COMMON + `
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_nrm;
layout(location = 2) in vec4 a_dat;   // texture u, around, arc length (m), tube
layout(location = 3) in vec2 a_led;   // LED index, LEDs in the tube
uniform mat4 u_vp;
uniform float u_r;
out vec3 v_w; out vec3 v_n; out vec4 v_dat; out vec2 v_led;
void main() {
  vec3 w = a_pos + a_nrm * u_r;
  v_w = w; v_n = a_nrm; v_dat = a_dat; v_led = a_led;
  gl_Position = u_vp * vec4(w, 1.0);
}`;
  const GLSL_RAMPS = `
vec3 viridis(float t) {
  const vec3 c0 = vec3(0.2777273272234177, 0.005407344544966578, 0.3340998053353061);
  const vec3 c1 = vec3(0.1050930431085774, 1.404613529898575, 1.384590162594685);
  const vec3 c2 = vec3(-0.3308618287255563, 0.214847559468213, 0.09509516302823659);
  const vec3 c3 = vec3(-4.634230498983486, -5.799100973351585, -19.33244095627987);
  const vec3 c4 = vec3(6.228269936347081, 14.17993336680509, 56.69055260068105);
  const vec3 c5 = vec3(4.776384997670288, -13.74514537774601, -65.35303263337234);
  const vec3 c6 = vec3(-5.435455855934631, 4.645852612178535, 26.3124352495832);
  return clamp(c0 + t * (c1 + t * (c2 + t * (c3 + t * (c4 + t * (c5 + t * c6))))), 0.0, 1.0);
}
vec3 inferno(float t) {
  const vec3 c0 = vec3(0.0002189403691192265, 0.001651004631001012, -0.01948089843709184);
  const vec3 c1 = vec3(0.1065134194856116, 0.5639564367884091, 3.932712388889277);
  const vec3 c2 = vec3(11.60249308247187, -3.972853965665698, -15.9423941062914);
  const vec3 c3 = vec3(-41.70399613139459, 17.43639888205313, 44.35414519872813);
  const vec3 c4 = vec3(77.162935699427, -33.40235894210092, -81.80730925738993);
  const vec3 c5 = vec3(-71.31942824499214, 32.62606426397723, 73.20951985803202);
  const vec3 c6 = vec3(25.13112622477341, -12.24266895238567, -23.07032500287172);
  return clamp(c0 + t * (c1 + t * (c2 + t * (c3 + t * (c4 + t * (c5 + t * c6))))), 0.0, 1.0);
}
vec3 toLin(vec3 c) { return pow(max(c, vec3(0.0)), vec3(2.2)); }
float lineAA(float x, float px) {
  float d = abs(fract(x + 0.5) - 0.5) / max(fwidth(x), 1e-5);
  return 1.0 - smoothstep(px * 0.5 - 0.5, px * 0.5 + 0.5, d);
}
const vec3 LIME = vec3(0.59, 0.99, 0.001);
`;
  const FS_TUBE = GLSL_COMMON + GLSL_RAMPS + `
in vec3 v_w; in vec3 v_n; in vec4 v_dat; in vec2 v_led;
uniform sampler2D u_col;
uniform float u_rows;
uniform int u_mode;          // 0 lit, 1 flat, 2 structure, 3 LED index, 4 brightness
uniform vec3 u_eye;
uniform vec3 u_fwd;
uniform int u_ortho;
uniform float u_gamma;
uniform float u_emit;
uniform float u_hover;
uniform float u_hoverLed;
uniform float u_base;        // top map: unlit stretches stay readable under the colour
out vec4 o;
void main() {
  vec3 N = normalize(v_n);
  vec3 V = u_ortho == 1 ? -u_fwd : normalize(u_eye - v_w);
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
  vec3 raw = texture(u_col, vec2(v_dat.x, (v_dat.w + 0.5) / u_rows)).rgb;
  vec3 led = pow(raw, vec3(u_gamma));
  float fres = pow(1.0 - ndv, 3.0);
  bool hov = abs(v_dat.w - u_hover) < 0.5;
  // lines (computed for every fragment: derivatives must stay in uniform control flow)
  float ring = lineAA(v_dat.z / 0.05, 1.0);
  float lon = lineAA(v_dat.y * 8.0, 1.0);
  float t50 = lineAA(v_led.x / 50.0, 1.6);
  float t100 = lineAA(v_led.x / 100.0, 2.6);
  vec3 col;
  if (u_mode == 0) {
    // frosted tube: the LEDs glow through, brightest straight through the middle
    float through = mix(0.3, 1.15, ndv * ndv * (3.0 - 2.0 * ndv));
    col = led * u_emit * through;
    vec3 L = normalize(vec3(-0.35, -0.75, 0.55));          // a soft light from the room below
    vec3 H = normalize(-L + V);
    float sp = pow(max(dot(N, H), 0.0), 56.0);
    float sp2 = pow(max(dot(N, normalize(V + vec3(0.0, 0.6, 0.0))), 0.0), 18.0);
    // milky silicone when off: a soft body lit from below and a bright rim, fading as the LEDs take over
    float m = max(raw.r, max(raw.g, raw.b));
    float off = 1.0 - 0.6 * clamp(m * 3.0, 0.0, 1.0);
    vec3 body = vec3(0.035, 0.035, 0.037) + vec3(0.02) * max(-N.y, 0.0);
    col += (body + vec3(0.14) * fres) * off + fres * led * u_emit * 0.1 + vec3(0.16) * sp + vec3(0.02) * sp2;
    col += vec3(u_base) * (1.0 - clamp(m * 4.0, 0.0, 1.0));
    // a slight white core where the LEDs are near full
    col += vec3(max(0.0, m - 0.8)) * 0.6 * u_emit * (0.35 + 0.65 * ndv * ndv);
  } else if (u_mode == 1) {
    float m = max(led.r, max(led.g, led.b));
    col = led + vec3(0.03) * (1.0 - clamp(m * 6.0, 0.0, 1.0));
    col *= 0.72 + 0.28 * ndv;
  } else if (u_mode == 2) {
    col = vec3(0.012 + 0.035 * ndv) + (hov ? LIME * 0.45 : vec3(0.14)) * max(ring * 0.55, lon);
  } else if (u_mode == 3) {
    float t = v_led.x / max(v_led.y - 1.0, 1.0);
    col = toLin(viridis(t)) * (0.5 + 0.5 * ndv);
    col = mix(col, vec3(0.03), t50 * 0.85);
    col = mix(col, vec3(1.0), t100);
    // start marker: white LEDs with a lime ring (viridis ends in yellow, close to lime)
    if (v_led.x < 3.5) col = vec3(1.0);
    else if (v_led.x < 6.5) col = LIME;
  } else {
    float b = max(raw.r, max(raw.g, raw.b));
    col = toLin(inferno(b)) * (0.6 + 0.4 * ndv) + vec3(0.01);
  }
  if (hov) {
    col += LIME * fres * (u_mode == 0 ? 0.3 : 0.2);
    float band = 1.0 - smoothstep(0.7, 1.7, abs(v_led.x - u_hoverLed));
    col = mix(col, LIME * (u_mode == 0 ? 2.5 : 1.0), band * 0.9);
  }
  o = vec4(col, 1.0);
}`;
  const VS_DOT = GLSL_COMMON + `
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec2 a_t;     // texture u, tube
uniform mat4 u_vp;
uniform vec3 u_eye;
uniform vec3 u_fwd;
uniform int u_ortho;
uniform float u_r;
uniform float u_px;                    // pixels per metre at distance 1 (ortho: per metre)
out vec2 v_t;
void main() {
  vec3 d = u_ortho == 1 ? -u_fwd : normalize(u_eye - a_pos);
  vec4 c = u_vp * vec4(a_pos + d * u_r * 1.03, 1.0);
  gl_Position = c;
  float dist = u_ortho == 1 ? 1.0 : max(c.w, 0.01);
  gl_PointSize = clamp(u_px * 0.0085 / dist, 1.6, 22.0);
  v_t = a_t;
}`;
  const FS_DOT = GLSL_COMMON + `
in vec2 v_t;
uniform sampler2D u_col;
uniform float u_rows;
uniform float u_gamma;
uniform float u_emit;
uniform int u_mode;
out vec4 o;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float r = dot(q, q);
  if (r > 1.0) discard;
  vec3 raw = texture(u_col, vec2(v_t.x, (v_t.y + 0.5) / u_rows)).rgb;
  vec3 led = pow(raw, vec3(u_gamma));
  float m = max(raw.r, max(raw.g, raw.b));
  vec3 off = vec3(0.05) * (1.0 - clamp(m * 5.0, 0.0, 1.0));
  vec3 col = (u_mode == 0 ? led * u_emit * 1.8 : led) + off;
  o = vec4(col, 1.0 - smoothstep(0.55, 1.0, r));
}`;
  const VS_POS = GLSL_COMMON + `
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_nrm;
uniform mat4 u_vp;
out vec3 v_w; out vec3 v_n;
void main() { v_w = a_pos; v_n = a_nrm; gl_Position = u_vp * vec4(a_pos, 1.0); }`;
  const VS_BEAM = GLSL_COMMON + `
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_nrm;
layout(location = 2) in vec2 a_uv;    // 0..1 across each face, for the outline
uniform mat4 u_vp;
out vec3 v_w; out vec3 v_n; out vec2 v_uv;
void main() { v_w = a_pos; v_n = a_nrm; v_uv = a_uv; gl_Position = u_vp * vec4(a_pos, 1.0); }`;
  const FS_BEAM = GLSL_COMMON + `
in vec3 v_w; in vec3 v_n; in vec2 v_uv;
uniform sampler2D u_wash;
uniform vec4 u_washRect;
uniform float u_washK;
uniform float u_amb;
uniform float u_fill;    // 1 = solid (lit), lower = see-through diagram look
uniform float u_edge;    // outline brightness (linear)
uniform vec3 u_air;      // the rig's light in the room
out vec4 o;
void main() {
  vec3 N = normalize(v_n);
  vec2 uv = (v_w.xz - u_washRect.xy) / (u_washRect.zw - u_washRect.xy);
  vec3 w = texture(u_wash, uv).rgb * u_washK;
  float facing = max(-N.y, 0.0) + 0.45 * (1.0 - abs(N.y));
  float amb = u_amb * (0.55 + 0.45 * max(-N.y, 0.0) + 0.25 * abs(N.x));
  vec2 e = min(v_uv, 1.0 - v_uv) / max(fwidth(v_uv), vec2(1e-5));
  float edge = 1.0 - smoothstep(0.4, 1.4, min(e.x, e.y));
  o = vec4(vec3(0.42) * (vec3(amb) + w * facing + u_air * (0.10 + 0.10 * max(-N.y, 0.0))) * u_fill + vec3(u_edge * edge), 1.0);
}`;
  const FS_GRID = GLSL_COMMON + `
in vec3 v_w; in vec3 v_n;
uniform vec3 u_eye;
uniform float u_camDist;
uniform vec4 u_room;
uniform float u_gridK;
uniform float u_major;
uniform float u_minor;
uniform sampler2D u_wash;
uniform vec4 u_washRect;
uniform float u_washK;
uniform vec4 u_beam;     // z0, z1, half width, on
uniform vec3 u_air;      // the rig's light in the room (the floor)
out vec4 o;
vec2 cover(vec2 p, float px) {          // per-axis line coverage, constant pixel width, box-filtered
  vec2 dp = max(fwidth(p), vec2(1e-5));
  vec2 g = abs(fract(p + 0.5) - 0.5) / dp;
  vec2 c = clamp(px * 0.5 + 0.5 - g, 0.0, 1.0);
  return c * (1.0 - smoothstep(0.12, 0.45, dp));   // fade when cells get too small to resolve
}
void main() {
  vec2 p = v_w.xz;
  vec2 out2 = max(max(u_room.xy - p, p - u_room.zw), 0.0);
  float edge = 1.0 - smoothstep(0.0, 1.5, length(out2));
  vec2 c1 = cover(p, 1.15);
  vec2 c2 = cover(p * 10.0, 1.0);
  float major = max(c1.x, c1.y);
  float near = 1.0 - smoothstep(u_camDist * 0.45, u_camDist * 1.35, length(v_w - u_eye));
  float minor = max(c2.x, c2.y) * near;
  float far = 1.0 - 0.85 * smoothstep(u_camDist * 0.8, u_camDist * 2.6, length(v_w - u_eye));
  float a = (major * u_major + minor * u_minor * (1.0 - major)) * u_gridK * far;
  float onBeam = max(step(abs(p.y - u_beam.x), u_beam.z), step(abs(p.y - u_beam.y), u_beam.z)) * u_beam.w;
  a *= edge * (1.0 - onBeam);
  vec2 uv = (p - u_washRect.xy) / (u_washRect.zw - u_washRect.xy);
  vec3 wash = texture(u_wash, uv).rgb * u_washK * 0.42 * (1.0 - onBeam);
  o = vec4(vec3(a) + wash + u_air * 0.014 * edge, 1.0);
}`;
  // ---- DMX fixtures. The colour is the tube's first sample; its brightness follows the live preview, as a tube's does.
  // A beam's light is drawn for legibility, not as photometry: less difference between a narrow and a wide beam than
  // the same flux would give.
  const RED = 'vec3(1.0, 0.0742, 0.0953)';              // --stage-accent, linear: a selected fixture
  // the selected tubes carry their mark in the colour texture's alpha (easeColours): a list can be any length
  const GLSL_PICKED = 'bool picked(float id) { float a = texelFetch(u_col, ivec2(0, int(id + 0.5)), 0).a; return a > 0.25 && a < 0.75; }';
  const GLSL_FIX = GLSL_COMMON + `
uniform sampler2D u_col;
uniform float u_gamma;
uniform mat4 u_vp;
vec3 light(float id) { return pow(texelFetch(u_col, ivec2(0, int(id + 0.5)), 0).rgb, vec3(u_gamma)); }
${GLSL_PICKED}`;
  const VS_FIX = GLSL_FIX + `
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_nrm;
layout(location = 2) in vec2 a_uv;
layout(location = 3) in vec2 a_id;    // tube, 1 = the lens
uniform vec2 u_mark;                  // the hovered and the selected tube
out vec3 v_w; out vec3 v_n; out vec2 v_uv; flat out vec3 v_c; flat out vec2 v_k;
void main() {
  v_w = a_pos; v_n = a_nrm; v_uv = a_uv; v_c = light(a_id.x);
  v_k = vec2(a_id.y, abs(a_id.x - u_mark.y) < 0.5 || picked(a_id.x) ? -1.0 : abs(a_id.x - u_mark.x) < 0.5 ? 1.0 : 0.0);
  gl_Position = u_vp * vec4(a_pos, 1.0);
}`;
  const FS_FIX = GLSL_COMMON + `
in vec3 v_w; in vec3 v_n; in vec2 v_uv; flat in vec3 v_c; flat in vec2 v_k;
uniform vec3 u_eye;
uniform vec3 u_fwd;
uniform int u_ortho;
uniform int u_mode;
uniform float u_emit;
uniform vec3 u_air;                   // the rig's light in the room
out vec4 o;
void main() {
  vec3 N = normalize(v_n), V = u_ortho == 1 ? -u_fwd : normalize(u_eye - v_w);
  float ndv = dot(N, V);
  vec3 mark = v_k.y < 0.0 ? ${RED} : vec3(0.65, 0.95, 0.12), col;      // selected: red, as on the plan; pointed at: lime, as a tube
  if (v_k.x > 0.5) {
    if (ndv < 0.0) discard;
    float m = max(v_c.r, max(v_c.g, v_c.b));
    if (u_mode == 0) col = v_c * u_emit * (0.55 + 1.6 * pow(ndv, 6.0)) + vec3(0.03) * (1.0 - m);
    else if (u_mode == 2) col = vec3(0.1);
    else if (u_mode == 3) col = vec3(0.8);
    else if (u_mode == 4) col = mix(vec3(0.02, 0.01, 0.05), vec3(1.0, 0.75, 0.3), m);
    else col = v_c + vec3(0.03);
  } else {
    ndv = abs(ndv);
    vec2 e = min(v_uv, 1.0 - v_uv) / max(fwidth(v_uv), vec2(1e-5));
    float edge = 1.0 - smoothstep(0.4, 1.4, min(e.x, e.y));
    float key = max(dot(N, normalize(vec3(0.35, 0.8, 0.5))), 0.0);
    col = u_mode == 0 ? vec3(0.02 + 0.035 * key + 0.02 * ndv) + vec3(0.03) * pow(1.0 - ndv, 3.0) + u_air * (0.05 + 0.07 * key + 0.05 * pow(1.0 - ndv, 3.0)) : vec3(0.014 + 0.03 * ndv) + vec3(0.05) * edge;
  }
  o = vec4(col + mark * abs(v_k.y) * (0.05 + 0.25 * pow(1.0 - abs(ndv), 2.0)), 1.0);
}`;
  // a cone around each beam that gives light (one mesh, one instance a fixture); its far side is drawn, so the camera
  // can stand inside, and each pixel works out its own way through the beam
  const VS_BEAMAIR = GLSL_FIX + `
layout(location = 0) in vec3 a_c;     // the ring's cos and sin (0, 0: its middle), 0 lens end | 1 far end
layout(location = 1) in vec4 a_l;     // lens, its radius
layout(location = 2) in vec4 a_d;     // direction, the radius' growth per metre
layout(location = 3) in vec4 a_e;     // length, soft, tube, floor
out vec3 v_w; flat out vec4 v_l; flat out vec4 v_d; flat out vec3 v_c; flat out vec4 v_e;
void main() {
  v_c = light(a_e.z); v_l = a_l; v_d = a_d; v_e = a_e;
  vec3 D = a_d.xyz, U = normalize(cross(abs(D.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), D)), W = cross(D, U);
  float s = a_c.z * a_e.x, r = (a_l.w + a_d.w * s) * 1.03;
  v_w = a_l.xyz + D * s + (U * a_c.x + W * a_c.y) * r;
  gl_Position = max(v_c.r, max(v_c.g, v_c.b)) < 0.0005 ? vec4(2.0, 2.0, 2.0, 1.0) : u_vp * vec4(v_w, 1.0);
  gl_Position.z = min(gl_Position.z, 0.9999 * gl_Position.w);   // (a wide beam's far side can be past the far plane)
}`;
  // the way of a pixel's ray through a cone, from t0 to t1 (metres along d, 0 = nearest the lens), to the first solid thing
  const GLSL_WAY = GLSL_COMMON + `
in vec3 v_w; flat in vec4 v_l; flat in vec4 v_d; flat in vec4 v_e;
uniform highp sampler2D u_depth;      // the solid scene's
uniform vec2 u_size;                  // of this target, pixels
uniform vec2 u_proj;                  // the projection's two depth terms
uniform vec3 u_eye;
uniform vec3 u_fwd;
uniform int u_ortho;
uniform vec4 u_room;                  // its walls: x and z where they start, x and z where they end
out vec4 o;
`;
  const GLSL_WAY_MAIN = `
void main() {
  float r0 = v_l.w, k = v_d.w;
  vec3 L = v_l.xyz, D = v_d.xyz, d = u_ortho == 1 ? u_fwd : normalize(v_w - u_eye);
  vec3 wx = dFdx(v_w), wy = dFdy(v_w);
  float px = max(length(wx - d * dot(wx, d)), length(wy - d * dot(wy, d)));   // a pixel's size at the beam, metres
  float tc = dot(L - v_w, d);                         // t = 0 where the ray passes nearest the lens: small numbers
  vec3 q = v_w + d * tc - L;
  float cam = u_ortho == 1 ? -1e4 : dot(u_eye - v_w, d) - tc;
  float s0 = dot(q, D), dd = dot(d, D), R0 = r0 + k * s0;
  vec3 qp = q - D * s0, dp = d - D * dd;
  float a = dot(dp, dp) - k * k * dd * dd, b = dot(qp, dp) - k * dd * R0, c = dot(qp, qp) - R0 * R0;
  if (abs(a) < 1e-6) a = a < 0.0 ? -1e-6 : 1e-6;
  float disc = b * b - a * c, h = sqrt(max(disc, 0.0)), t0 = -1e4, t1 = 1e4;
  if (a > 0.0) { if (disc <= 0.0) discard; t0 = (-b - h) / a; t1 = (-b + h) / a; }
  else if (disc > 0.0) { if (dd > 0.0) t0 = (-b - h) / a; else t1 = (-b + h) / a; }   // steeper than the edge: one side is open
  if (abs(dd) > 1e-6) { float x = -s0 / dd, y = (v_e.x - s0) / dd; t0 = max(t0, min(x, y)); t1 = min(t1, max(x, y)); }
  else if (s0 < 0.0 || s0 > v_e.x) discard;
  float y0 = L.y + q.y, top = max(0.0, L.y);          // between the floor and the ceiling
  if (abs(d.y) > 1e-6) { float x = (v_e.w - y0) / d.y, y = (top - y0) / d.y; t0 = max(t0, min(x, y)); t1 = min(t1, max(x, y)); }
  else if (y0 < v_e.w || y0 > top) discard;           // (a level view, Front and Side: all of the ray is above or below)
  vec2 pl = L.xz + q.xz;                              // and between the room's walls, if it has any
  if (abs(d.x) > 1e-6) { float x = (u_room.x - pl.x) / d.x, y = (u_room.z - pl.x) / d.x; t0 = max(t0, min(x, y)); t1 = min(t1, max(x, y)); }
  else if (pl.x < u_room.x || pl.x > u_room.z) discard;
  if (abs(d.z) > 1e-6) { float x = (u_room.y - pl.y) / d.z, y = (u_room.w - pl.y) / d.z; t0 = max(t0, min(x, y)); t1 = min(t1, max(x, y)); }
  else if (pl.y < u_room.y || pl.y > u_room.w) discard;
  // and from the camera to the first solid thing
  float z = texture(u_depth, gl_FragCoord.xy / u_size).r * 2.0 - 1.0;
  float solid = u_ortho == 1 ? dot(u_eye - v_w, d) - tc + (u_proj.y - z) / u_proj.x : cam + u_proj.y / (z + u_proj.x) / max(dot(d, u_fwd), 1e-3);
  t0 = max(t0, cam); t1 = min(t1, solid);
  if (t1 <= t0) discard;
`;
  const FS_BEAMAIR = GLSL_WAY + `
flat in vec3 v_c;
uniform float u_haze;
uniform float u_drift;                // how uneven the haze is, 0..1
uniform float u_time;                 // seconds
// the haze at a place: 1 on average, 0.2 to 2.2; slow billows of half a metre to a few metres
float hazeAt(vec3 p) {
  vec3 w = p * 2.0 + vec3(0.17, -0.06, 0.09) * u_time;
  float a = sin(w.x + 1.7 * sin(w.z * 0.8 + w.y)) + 0.8 * sin(w.z * 1.3 + 1.9 * sin(w.y * 1.1 - w.x * 0.6));
  w = w.zxy * 2.7 + a + vec3(0.1, 0.0, -0.13) * u_time;
  return max(1.0 + 0.5 * a + 0.3 * sin(w.x + 1.4 * sin(w.y)) * sin(w.z + 1.2 * sin(w.x)), 0.2);
}` + GLSL_WAY_MAIN + `
  // the light in the air along the way: 1 / r² integrated between the two ends
  float ra = r0 + k * (s0 + dd * t0), rb = r0 + k * (s0 + dd * t1), I = (t1 - t0) / max(ra * rb, 1e-6);
  float tn = clamp(-dot(qp, dp) / max(dot(dp, dp), 1e-9), t0, t1), sn = s0 + dd * tn;
  float rho = min(length(qp + dp * tn) / max(r0 + k * sn, 1e-4), 1.0);
  // (a hard edge fades over at least a pixel and a half, or a narrow beam gets steps)
  I *= v_e.y > 0.5 ? 1.5 * pow(1.0 - rho * rho, 1.5) : 1.0 - smoothstep(1.0 - clamp(1.5 * px / max(r0 + k * sn, 1e-4), 0.06, 0.8), 1.0, rho);
  I *= 1.0 - smoothstep(${(REACH * 0.5).toFixed(1)}, ${REACH.toFixed(1)}, sn);
  if (u_drift > 0.0) {                                // four places on the way, each with a quarter of its light
    float h = 0.0;
    for (int i = 0; i < 4; i++) {
      float f = (float(i) + 0.5) / 4.0, r = 1.0 / mix(1.0 / ra, 1.0 / rb, f);
      h += hazeAt(v_w + d * (tc + mix(t0, t1, abs(rb - ra) > 1e-3 * ra ? (r - ra) / (rb - ra) : f)));
    }
    I *= mix(1.0, h / 4.0, u_drift);
  }
  o = vec4(v_c * min(I * u_haze, 5.0), 1.0);
}`;
  // CO2: a puff of gas from a nozzle, in a cone as a beam's. It hides the beams behind it (its alpha)
  const VS_JET = GLSL_COMMON + `
layout(location = 0) in vec3 a_c;
layout(location = 1) in vec4 a_l;     // nozzle, floor
layout(location = 2) in vec4 a_d;     // direction, a number of its own
uniform mat4 u_vp;
uniform vec3 u_cone;                  // radius at the nozzle, its growth per metre, length
out vec3 v_w; flat out vec4 v_l; flat out vec4 v_d; flat out vec4 v_e;
void main() {
  v_l = vec4(a_l.xyz, u_cone.x); v_d = vec4(a_d.xyz, u_cone.y); v_e = vec4(u_cone.z, a_d.w, 0.0, a_l.w);
  vec3 D = a_d.xyz, U = normalize(cross(abs(D.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), D)), W = cross(D, U);
  float s = a_c.z * u_cone.z, r = (u_cone.x + u_cone.y * s) * 1.03;
  v_w = a_l.xyz + D * s + (U * a_c.x + W * a_c.y) * r;
  gl_Position = u_vp * vec4(v_w, 1.0);
  gl_Position.z = min(gl_Position.z, 0.9999 * gl_Position.w);
}`;
  const FS_JET = GLSL_WAY + `
uniform vec4 u_puff;                  // how far the front has come, how far the gas has cleared behind it (m), age (s), thickness
uniform vec3 u_col;` + GLSL_WAY_MAIN + `
  const int N = 14;
  float dt = (t1 - t0) / float(N), through = 1.0, shade = 0.0;
  float jitter = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
  for (int i = 0; i < N; i++) {
    float t = t0 + (float(i) + jitter) * dt, ax = s0 + dd * t, rad = max(r0 + k * ax, 0.01), away = min(length(qp + dp * t) / rad, 1.0);
    // billows of three sizes, carried along by the gas and turning over as they go
    vec3 u = (q + d * t - D * u_puff.z * 2.4) * 4.5 + vec3(1.3, 2.1, 0.4) * u_puff.z + v_e.y;
    float b1 = sin(u.x + 1.6 * sin(u.y * 0.9 + u.z * 0.6)) * sin(u.z * 1.1 + 1.4 * sin(u.x * 0.8 - u.y));
    u = u.yzx * 2.3 + b1;
    float b2 = sin(u.x + 1.5 * sin(u.y)) * sin(u.z + 1.3 * sin(u.x * 1.2));
    u = u.yzx * 2.1 + b2;
    float billow = 0.55 * b1 + 0.3 * b2 + 0.15 * sin(u.x + sin(u.y)) * sin(u.z);
    float dens = clamp((1.0 - away * (1.12 - 0.42 * billow)) * 3.2, 0.0, 1.0) * clamp((u_puff.x + 0.45 * billow - ax) / 0.5, 0.0, 1.0)
      * clamp((ax - u_puff.y) / 0.9 + (u_puff.y < 0.01 ? 0.15 : 0.0), 0.0, 1.0) * clamp((v_e.x - ax) / 1.1, 0.0, 1.0)
      * (0.55 + 0.45 * billow) * mix(1.0, 0.12 / rad, 0.55);
    float here = 1.0 - exp(-dens * dt * 8.5 * u_puff.w);
    shade += through * here * (0.62 + 0.5 * billow + 0.25 * away);
    through *= 1.0 - here;
  }
  o = vec4(u_col * shade, 1.0 - through);
}`;
  const FS_ADD = GLSL_COMMON + `
in vec2 v_uv;
uniform sampler2D u_src;              // half the size
uniform highp sampler2D u_depth;      // the solid scene's
uniform vec2 u_size;                  // of u_src
uniform vec2 u_proj;
uniform int u_ortho;
out vec4 o;
float away(vec2 uv) {
  float z = texture(u_depth, uv).r * 2.0 - 1.0;
  return u_ortho == 1 ? (u_proj.y - z) / u_proj.x : u_proj.y / (z + u_proj.x);
}
void main() {
  // of the four pixels around, those at this pixel's depth count: no dark rim around a fixture in front of a beam
  vec2 at = v_uv * u_size - 0.5, b = floor(at), f = at - b;
  float here = away(v_uv), all = 0.0;
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    vec2 c = vec2(i & 1, i >> 1), uv = (clamp(b + c, vec2(0.0), u_size - 1.0) + 0.5) / u_size;
    vec2 q = mix(1.0 - f, f, c);
    float w = (q.x * q.y + 1e-3) / (0.02 + abs(away(uv) - here) / max(abs(here), 0.1));
    sum += texture(u_src, uv).rgb * w; all += w;
  }
  o = vec4(sum / all, 1.0);
}`;
  const VS_POOL = GLSL_FIX + `
layout(location = 0) in vec2 a_c;     // the corner, 0 or 1
layout(location = 1) in vec4 a_l;
layout(location = 2) in vec4 a_d;
layout(location = 3) in vec4 a_r;     // x0, z0, x1, z1
layout(location = 4) in vec4 a_e;     // height, soft, tube
out vec3 v_w; flat out vec4 v_l; flat out vec4 v_d; flat out vec3 v_c; flat out vec4 v_e;
void main() {
  v_c = light(a_e.z); v_l = a_l; v_d = a_d; v_e = a_e;
  v_w = vec3(mix(a_r.x, a_r.z, a_c.x), a_e.x, mix(a_r.y, a_r.w, a_c.y));
  gl_Position = max(v_c.r, max(v_c.g, v_c.b)) < 0.0005 ? vec4(2.0, 2.0, 2.0, 1.0) : u_vp * vec4(v_w, 1.0);
}`;
  const FS_POOL = GLSL_COMMON + `
in vec3 v_w; flat in vec4 v_l; flat in vec4 v_d; flat in vec3 v_c; flat in vec4 v_e;
out vec4 o;
void main() {
  vec3 p = v_w - v_l.xyz;
  float s = dot(p, v_d.xyz);
  if (s <= 0.0) discard;
  float r = v_l.w + v_d.w * s, rho = length(p - v_d.xyz * s) / r, w = fwidth(rho);
  if (rho >= 1.0) discard;
  float I = 0.5 / (r + 0.2) * abs(normalize(p).y) * (1.0 - smoothstep(${(REACH * 0.5).toFixed(1)}, ${REACH.toFixed(1)}, s));
  I *= v_e.y > 0.5 ? 1.3 * pow(1.0 - rho * rho, 1.3) : 1.0 - smoothstep(1.0 - clamp(2.0 * w, 0.1, 0.8), 1.0, rho);
  o = vec4(v_c * I, 1.0);
}`;
  const VS_AIM = GLSL_COMMON + `
layout(location = 0) in vec4 a_p;     // place, tube
uniform mat4 u_vp;
uniform sampler2D u_col;
${GLSL_PICKED}
uniform vec2 u_mark;
uniform int u_all;                    // 0: only the selected and the hovered fixture's; -1: not a selected list's
flat out float v_k;
void main() {
  v_k = abs(a_p.w - u_mark.y) < 0.5 || (u_all >= 0 && picked(a_p.w)) ? 2.0 : abs(a_p.w - u_mark.x) < 0.5 ? 1.0 : 0.0;
  gl_Position = u_all < 1 && v_k < 0.5 ? vec4(2.0, 2.0, 2.0, 1.0) : u_vp * vec4(a_p.xyz, 1.0);
}`;
  const FS_AIM = GLSL_COMMON + `
flat in float v_k;
out vec4 o;
void main() { o = vec4(v_k > 1.5 ? ${RED} : v_k > 0.5 ? vec3(0.45, 0.66, 0.08) : vec3(0.02), 1.0); }`;
  // people: each a handful of rounded pieces (web/stage3d.js), dark but for what the rig throws on them
  const VS_FOLK = GLSL_COMMON + `
layout(location = 0) in vec4 a_c;     // a place on a ball, 0 its first half | 1 its second
layout(location = 1) in vec4 a_a;     // one end of the piece, its radius
layout(location = 2) in vec4 a_b;     // the other
layout(location = 3) in float a_who;
uniform mat4 u_vp;
uniform vec3 u_eye;
uniform int u_ortho;
uniform float u_over;                 // above everybody's head
uniform vec4 u_lit[2 * ${PEOPLE.crowd}];         // each one's light and x, where it comes from and z
out vec3 v_w; out vec3 v_n; flat out vec3 v_lit; flat out vec3 v_from; flat out float v_who;
void main() {
  vec4 l = u_lit[2 * int(a_who)], m = u_lit[2 * int(a_who) + 1];
  vec3 D = a_b.xyz - a_a.xyz;
  D = length(D) > 1e-5 ? normalize(D) : vec3(0.0, 1.0, 0.0);
  vec3 U = normalize(cross(abs(D.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), D)), W = cross(D, U);
  v_n = U * a_c.x + W * a_c.y + D * a_c.z;
  v_w = mix(a_a.xyz, a_b.xyz, a_c.w) + v_n * mix(a_a.w, a_b.w, a_c.w);
  v_lit = l.rgb; v_from = m.xyz; v_who = a_who;
  // (the camera stands where somebody is: that one steps aside)
  gl_Position = u_ortho == 0 && u_eye.y < u_over && distance(u_eye.xz, vec2(l.w, m.w)) < 0.75 ? vec4(2.0, 2.0, 2.0, 1.0) : u_vp * vec4(v_w, 1.0);
}`;
  const FS_FOLK = GLSL_COMMON + `
in vec3 v_w; in vec3 v_n; flat in vec3 v_lit; flat in vec3 v_from; flat in float v_who;
uniform vec3 u_eye;
uniform vec3 u_fwd;
uniform int u_ortho;
uniform vec3 u_air;                   // the rig's light in the room
out vec4 o;
void main() {
  vec3 N = normalize(v_n), V = u_ortho == 1 ? -u_fwd : normalize(u_eye - v_w);
  float edge = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0), to = dot(N, v_from), cloth = 0.05 + 0.13 * fract(v_who * 0.618);
  vec3 col = vec3(0.004) + cloth * (v_lit * max(0.15 + 0.85 * to, 0.0) * 2.0 + u_air * (0.10 + 0.08 * N.y));
  o = vec4(col + edge * (v_lit * max(0.35 + to, 0.0) * 0.4 + u_air * 0.05 + vec3(0.004)), 1.0);
}`;
  // scenery (layout.scenery): the room's walls, stage, booth ... dark things that the rig lights, worked out for each pixel from
  // the beams that give light and from the glowing strips (u_rig, a row each: place and lens radius | direction and growth a metre,
  // -1 for a part of a strip | colour, soft)
  const RIG_MOST = 96;
  const VS_SCENE = GLSL_COMMON + `
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_nrm;
layout(location = 2) in vec2 a_uv;
layout(location = 3) in vec2 a_k;     // look, 1 = seen only from its front (a wall one looks through from outside)
uniform mat4 u_vp;
uniform vec3 u_eye;
uniform vec3 u_fwd;
uniform int u_ortho;
out vec3 v_w; flat out vec3 v_n; out vec2 v_uv; flat out float v_look;
void main() {
  v_w = a_pos; v_n = a_nrm; v_uv = a_uv; v_look = a_k.x;
  gl_Position = a_k.y > 0.5 && dot(a_nrm, u_ortho == 1 ? -u_fwd : u_eye - a_pos) <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : u_vp * vec4(a_pos, 1.0);
}`;
  const FS_SCENE = GLSL_COMMON + `
in vec3 v_w; flat in vec3 v_n; in vec2 v_uv; flat in float v_look;
uniform highp sampler2D u_rig;
uniform int u_many;
uniform int u_mode;
uniform vec3 u_air;                   // the rig's light in the room
out vec4 o;
float ring(vec2 p, float r, float w) { float d = abs(length(p) - r), px = max(fwidth(d), 1e-4); return 1.0 - smoothstep(w - px, w + px, d); }
void main() {
  vec3 N = v_n;
  if (u_mode != 0) { o = vec4(vec3(0.010 + 0.008 * abs(N.y) + 0.004 * abs(N.z)), 1.0); return; }
  vec3 paint = vec3(0.16), own = vec3(0.0);
  vec2 px = max(fwidth(v_uv), vec2(1e-5));
  if (v_look > 6.5) {                                  // the walls: bricks, painted dark
    vec2 q = v_uv / vec2(0.25, 0.085); q.x += 0.5 * mod(floor(q.y), 2.0);
    vec2 cell = floor(q), e = min(fract(q), 1.0 - fract(q)) * vec2(0.25, 0.085), blur = max(px, vec2(0.004));
    float seam = 1.0 - smoothstep(0.004, 0.004 + blur.x, e.x) * smoothstep(0.004, 0.004 + blur.y, e.y), sharp = 1.0 - smoothstep(0.02, 0.08, max(px.x, px.y));
    float dice = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
    paint = vec3(0.34, 0.31, 0.30) * mix(1.0, (0.78 + 0.44 * dice) * (1.0 - 0.55 * seam), sharp);
  } else if (v_look > 5.5) paint = vec3(0.42);          // metal
  else if (v_look > 4.5) paint = vec3(0.30, 0.19, 0.11) * (0.85 + 0.3 * fract(sin(floor(v_uv.y / 0.12) * 91.7) * 437.5));
  else if (v_look > 3.5) {                             // a loudspeaker's front: a cone for each width of it
    vec2 q = vec2(v_uv.x - 0.5, fract(v_uv.y) - 0.5);
    paint = vec3(0.10) * (1.0 - 0.75 * (1.0 - smoothstep(0.36, 0.38, length(q)))) + vec3(0.22) * ring(q, 0.39, 0.02) + vec3(0.12) * (1.0 - smoothstep(0.10, 0.12, length(q)));
  } else if (v_look > 2.5) {                           // a player or a mixer: its wheel, and a little light of its own
    vec2 q = v_uv - vec2(0.5, 0.45);
    paint = vec3(0.12) + vec3(0.2) * ring(q, 0.32, 0.03); own = vec3(0.10, 0.16, 0.22) * ring(q, 0.10, 0.05);
  } else if (v_look > 1.5) paint = vec3(0.10);
  else if (v_look > 0.5) paint = N.y > 0.5 ? vec3(0.15) * (0.9 + 0.2 * fract(sin(floor(v_uv.x / 0.6) * 12.3) * 51.7)) : vec3(0.09);
  vec3 got = u_air * (0.42 + 0.2 * abs(N.y)) + vec3(0.05);
  for (int i = 0; i < u_many; i++) {
    vec4 L = texelFetch(u_rig, ivec2(0, i), 0), D = texelFetch(u_rig, ivec2(1, i), 0), C = texelFetch(u_rig, ivec2(2, i), 0);
    vec3 p = v_w - L.xyz;
    float d2 = dot(p, p), face = max(-dot(N, p) * inversesqrt(max(d2, 1e-6)), 0.0), I;
    if (D.w < 0.0) I = 0.10 * L.w / (0.03 + d2) * face;
    else {
      float s = dot(p, D.xyz); I = 0.03 / (0.6 + d2) * face;
      if (s > 0.0) {
        float r = L.w + D.w * s, rho = length(p - D.xyz * s) / r;
        if (rho < 1.0) I += 1.1 / (r + 0.2) * face * (C.a > 0.5 ? 1.3 * pow(1.0 - rho * rho, 1.3) : 1.0 - smoothstep(0.88, 1.0, rho));
      }
    }
    got += C.rgb * I;
  }
  o = vec4(paint * got + own, 1.0);
}`;
  // decor in fluorescent paint: rings, a zigzag, a star and bars, each on a square
  const VS_DECOR = GLSL_COMMON + `
layout(location = 0) in vec2 a_c;     // the corner, -1 or 1
layout(location = 1) in vec3 a_p;
layout(location = 2) in vec3 a_u;
layout(location = 3) in vec3 a_v;
layout(location = 4) in vec2 a_k;     // shape, colour
uniform mat4 u_vp;
uniform vec3 u_eye;
uniform vec3 u_fwd;
uniform int u_ortho;
out vec2 v_q; flat out vec2 v_k;
void main() {
  v_q = a_c; v_k = a_k;
  // (a wall that one looks through from outside has nothing on it)
  gl_Position = dot(cross(a_u, a_v), u_ortho == 1 ? -u_fwd : u_eye - a_p) <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : u_vp * vec4(a_p + a_u * a_c.x + a_v * a_c.y, 1.0);
}`;
  const FS_DECOR = GLSL_COMMON + `
in vec2 v_q; flat in vec2 v_k;
uniform float u_glow;
uniform vec3 u_air;                   // the rig's light in the room
out vec4 o;
float line(float d, float w) { float px = max(fwidth(d), 1e-4); return 1.0 - smoothstep(w - px, w + px, abs(d)); }
void main() {
  float r = length(v_q), a = atan(v_q.y, v_q.x);
  float rings = max(line(r - 0.85, 0.07), max(line(r - 0.55, 0.07), line(r, 0.24)));
  float zig = line(v_q.y - 0.3 * (abs(fract(v_q.x * 2.0) - 0.5) * 4.0 - 1.0), 0.17) * step(abs(v_q.x), 0.97);
  float star = line(r - 0.6 - 0.3 * cos(5.0 * a), 0.05), bars = line(abs(abs(v_q.x + 0.35 * v_q.y) - 0.35), 0.12) * step(abs(v_q.y), 0.8);
  float on = v_k.x < 0.5 ? rings : v_k.x < 1.5 ? zig : v_k.x < 2.5 ? star : bars;
  vec3 paint = v_k.y < 0.5 ? vec3(0.08, 1.0, 0.16) : v_k.y < 1.5 ? vec3(1.0, 0.26, 0.02) : v_k.y < 2.5 ? vec3(1.0, 0.06, 0.4) : vec3(0.75, 1.0, 0.04);
  o = vec4(on * paint * (u_glow + 0.02 * u_air), 1.0);
}`;
  // an area that is off limits: faint sides, a hatched bottom and its outline, added on top of what is there
  const VS_AREA = GLSL_COMMON + `
layout(location = 0) in vec4 a_p;     // place, what it is (buildAreas)
uniform mat4 u_vp;
out vec3 v_w; flat out float v_k;
void main() { v_w = a_p.xyz; v_k = a_p.w; gl_Position = u_vp * vec4(a_p.xyz, 1.0); }`;
  const FS_AREA = GLSL_COMMON + `
in vec3 v_w; flat in float v_k;
out vec4 o;
void main() {
  bool on = v_k > 3.5;
  float k = on ? v_k - 4.0 : v_k, a = on ? 0.012 : 0.006;
  float u = (v_w.x + v_w.z) / 0.3, w = max(fwidth(u), 1e-4);
  if (k > 0.5) a += (on ? 0.1 : 0.05) * mix(1.0 - smoothstep(0.03, 0.03 + w, abs(fract(u) - 0.5)), 0.1, smoothstep(0.25, 0.6, w));
  o = vec4((on ? ${RED} : vec3(1.0)) * a, 1.0);
}`;
  // its edges: flat strips of u_w pixels (a graphics card's own lines are 1 px, and don't show on every one)
  const VS_EDGE = GLSL_COMMON + `
layout(location = 0) in vec4 a_p;     // one end, 4 for the chosen area
layout(location = 1) in vec3 a_q;     // the other
uniform mat4 u_vp;
uniform vec2 u_size;                  // the picture, px
uniform float u_w;
flat out float v_on;
void main() {
  vec4 a = u_vp * vec4(a_p.xyz, 1.0), b = u_vp * vec4(a_q, 1.0);
  float na = a.z + a.w, nb = b.z + b.w;                  // (behind the camera: cut where it begins to see)
  vec4 p = na < 0.0 && nb > 0.0 ? mix(a, b, na / (na - nb) + 1e-4) : a, q = nb < 0.0 && na > 0.0 ? mix(b, a, nb / (nb - na) + 1e-4) : b;
  vec2 d = (q.xy / q.w - p.xy / p.w) * u_size;
  d = length(d) > 1e-3 ? normalize(d) : vec2(1.0, 0.0);
  int i = gl_VertexID;                                   // (two triangles: p+ p- q+, p- q- q+)
  vec4 c = i == 2 || i > 3 ? q : p;
  c.xy += vec2(-d.y, d.x) * (i == 0 || i == 2 || i == 5 ? 1.0 : -1.0) * u_w / u_size * c.w;
  v_on = a_p.w;
  gl_Position = na < 0.0 && nb < 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : c;
}`;
  const FS_EDGE = GLSL_COMMON + `
flat in float v_on;
out vec4 o;
void main() { o = vec4(v_on > 2.0 ? ${RED} * 0.5 : vec3(0.12), 1.0); }`;
  // light reaching the ceiling from the 120 samples per tube (cos / d², softened)
  const FS_WASH = GLSL_COMMON + `
in vec2 v_uv;
uniform sampler2D u_col;
uniform highp sampler2D u_pos;
uniform int u_tubes;
uniform vec4 u_rect;
uniform float u_gamma;
out vec4 o;
void main() {
  vec3 p = vec3(mix(u_rect.xy, u_rect.zw, v_uv), 0.0).xzy;
  vec3 sum = vec3(0.0);
  for (int t = 0; t < 8; t++) {
    if (t >= u_tubes) break;
    for (int k = 0; k < ${PIX}; k++) {
      vec3 c = texelFetch(u_col, ivec2(k, t), 0).rgb;
      if (c.r + c.g + c.b < 0.006) continue;
      vec4 q = texelFetch(u_pos, ivec2(k, t), 0);
      vec3 d = p - q.xyz;
      float h = -q.y + 0.07;
      float r2 = dot(d, d) + 0.012;
      sum += pow(c, vec3(u_gamma)) * (h * inversesqrt(r2) / r2) * q.w;
    }
  }
  o = vec4(sum, 1.0);
}`;
  const FS_DOWN = GLSL_COMMON + `
in vec2 v_uv;
uniform sampler2D u_src;
uniform vec2 u_texel;
uniform int u_first;
uniform float u_exposure;
uniform float u_thresh;
uniform float u_knee;
out vec4 o;
vec3 s(vec2 off) { return texture(u_src, v_uv + off * u_texel).rgb; }
float karis(vec3 c) { return 1.0 / (1.0 + max(c.r, max(c.g, c.b))); }
void main() {
  vec3 a = s(vec2(-2, 2)), b = s(vec2(0, 2)), c = s(vec2(2, 2));
  vec3 d = s(vec2(-2, 0)), e = s(vec2(0, 0)), f = s(vec2(2, 0));
  vec3 g = s(vec2(-2, -2)), h = s(vec2(0, -2)), i = s(vec2(2, -2));
  vec3 j = s(vec2(-1, 1)), k = s(vec2(1, 1)), l = s(vec2(-1, -1)), m = s(vec2(1, -1));
  vec3 res;
  if (u_first == 1) {
    // first level: Karis average per group (no fireflies), then exposure and a soft threshold
    vec3 g0 = (a + b + d + e) * 0.25, g1 = (b + c + e + f) * 0.25, g2 = (d + e + g + h) * 0.25, g3 = (e + f + h + i) * 0.25, g4 = (j + k + l + m) * 0.25;
    float w0 = karis(g0) * 0.125, w1 = karis(g1) * 0.125, w2 = karis(g2) * 0.125, w3 = karis(g3) * 0.125, w4 = karis(g4) * 0.5;
    res = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4);
    res *= u_exposure;
    float br = max(res.r, max(res.g, res.b));
    float soft = clamp(br - u_thresh + u_knee, 0.0, 2.0 * u_knee);
    soft = soft * soft / (4.0 * u_knee + 1e-4);
    res *= max(soft, br - u_thresh) / max(br, 1e-4);
  } else {
    res = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  }
  o = vec4(res, 1.0);
}`;
  const FS_UP = GLSL_COMMON + `
in vec2 v_uv;
uniform sampler2D u_src;
uniform vec2 u_texel;
uniform float u_rad;
out vec4 o;
void main() {
  vec4 d = vec4(u_texel, -u_texel.x, 0.0) * u_rad;
  vec3 c = texture(u_src, v_uv - d.xy).rgb + texture(u_src, v_uv - d.wy).rgb * 2.0 + texture(u_src, v_uv - d.zy).rgb
         + texture(u_src, v_uv + d.zw).rgb * 2.0 + texture(u_src, v_uv).rgb * 4.0 + texture(u_src, v_uv + d.xw).rgb * 2.0
         + texture(u_src, v_uv + d.zy).rgb + texture(u_src, v_uv + d.wy).rgb * 2.0 + texture(u_src, v_uv + d.xy).rgb;
  o = vec4(c / 16.0, 1.0);
}`;
  const FS_COMPOSITE = GLSL_COMMON + `
in vec2 v_uv;
uniform sampler2D u_scene;
uniform sampler2D u_bloom;
uniform vec2 u_btexel;
uniform float u_bloomK;
uniform float u_exposure;
uniform int u_tm;
uniform float u_seed;
out vec4 o;
vec3 neutral(vec3 color) {            // Khronos PBR Neutral: keeps hues, rolls highlights to white
  const float startCompression = 0.8 - 0.04;
  const float desaturation = 0.15;
  float x = min(color.r, min(color.g, color.b));
  float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  color -= offset;
  float peak = max(color.r, max(color.g, color.b));
  if (peak < startCompression) return color;
  const float d = 1.0 - startCompression;
  float newPeak = 1.0 - d * d / (peak + d - startCompression);
  color *= newPeak / peak;
  float g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);
  return mix(color, vec3(newPeak), g);
}
vec3 srgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
void main() {
  vec3 c = texture(u_scene, v_uv).rgb * u_exposure;
  if (u_bloomK > 0.0) {
    vec4 d = vec4(u_btexel, -u_btexel.x, 0.0);
    vec3 b = texture(u_bloom, v_uv - d.xy).rgb + texture(u_bloom, v_uv - d.wy).rgb * 2.0 + texture(u_bloom, v_uv - d.zy).rgb
           + texture(u_bloom, v_uv + d.zw).rgb * 2.0 + texture(u_bloom, v_uv).rgb * 4.0 + texture(u_bloom, v_uv + d.xw).rgb * 2.0
           + texture(u_bloom, v_uv + d.zy).rgb + texture(u_bloom, v_uv + d.wy).rgb * 2.0 + texture(u_bloom, v_uv + d.xy).rgb;
    c += b / 16.0 * u_bloomK;
  }
  if (u_tm == 1) c = neutral(c);
  c = srgb(c);
  // dither: no banding in the dark glow
  float n = fract(sin(dot(gl_FragCoord.xy + u_seed, vec2(12.9898, 78.233))) * 43758.5453);
  float n2 = fract(sin(dot(gl_FragCoord.yx + u_seed * 1.7, vec2(39.3468, 11.135))) * 24634.6345);
  c += (n + n2 - 1.0) / 255.0;
  o = vec4(c, 1.0);
}`;

  // ------------------------------------------------------------------ icons (line, currentColor)
  const ICON = {
    frame: '<path d="M4 8.5V4h4.5M15.5 4H20v4.5M20 15.5V20h-4.5M8.5 20H4v-4.5"/><rect x="9" y="9" width="6" height="6"/>',
    orbit: '<path d="M4.2 13.6C5.4 15.6 8.4 17 12 17c4.97 0 9-2.24 9-5s-4.03-5-9-5c-2.3 0-4.4.48-6 1.27"/><path d="M7.4 5.6 5.7 8.5l3.1 1.1"/><circle cx="12" cy="12" r="1.4"/>',
    fs: '<path d="M14 4h6v6M20 4l-6.5 6.5M10 20H4v-6M4 20l6.5-6.5"/>',
    fsExit: '<path d="M20 10h-6V4M14 10l6.5-6.5M4 14h6v6M10 14l-6.5 6.5"/>',
    shot: '<path d="M3.5 8h3.5l2-3h6l2 3h3.5v11h-17z"/><circle cx="12" cy="13" r="3.5"/>',
    sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><rect x="13" y="5" width="4" height="4"/><rect x="7" y="15" width="4" height="4"/>',
    chev: '<path d="M7 10l5 5 5-5"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
  };
  const svg = (name, cls) => `<svg class="${cls || 'v3d-ic'}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICON[name]}</svg>`;

  function sanitize(s) {
    const o = Object.assign({}, DEFAULTS);
    const num = (k, a, b) => { const v = Number(s[k]); if (s[k] !== undefined && s[k] !== null && s[k] !== '' && isFinite(v)) o[k] = clamp(v, a, b); };
    const bool = (k) => { if (typeof s[k] === 'boolean') o[k] = s[k]; };
    const pick = (k, list) => { if (list.indexOf(s[k]) >= 0) o[k] = s[k]; };
    if (!s) return o;
    pick('mode', MODES);
    if (s.mode === 'map') o.camera = 'map';          // saved before cameras and view modes were split
    else pick('camera', VIEWS);
    num('thickness', 1, 10); num('exposure', -3, 3); num('bloom', 0, 2); num('bloomRadius', 0, 1); num('haze', 0, 1); num('drift', 0, 1); num('room', 0, 1); num('glow', 0, 1);
    pick('people', Object.keys(PEOPLE)); bool('swing');
    bool('matchLeds'); bool('grid'); bool('beams'); bool('dots'); bool('wash'); pick('background', ['black', 'gradient']);
    pick('quality', ['auto', 'low', 'medium', 'high']); bool('autoOrbit'); num('orbitSpeed', 0, 30);
    if ([0, 30, 60].indexOf(Number(s.fpsCap)) >= 0) o.fpsCap = Number(s.fpsCap);
    return o;
  }

  const PULSE = window.Stage3D ? new window.Stage3D.Beat() : null;      // (the page's views share it: setBeat)
  // =================================================================== mount
  function mount(container, opts) {
    opts = opts || {};
    let strOpt = opts.strings;
    const str = (k, vars) => {
      let v = typeof strOpt === 'function' ? strOpt(k) : strOpt && strOpt[k];
      if (typeof v !== 'string' || !v) v = STRINGS_EN[k] || k;
      if (vars) v = v.replace(/\{(\w+)\}/g, (m, n) => (vars[n] != null ? vars[n] : m));
      return v;
    };
    const stub = { supported: false, setFrame() {}, setLayout() {}, setSettings() {}, resize() {}, frameAll() {}, destroy() {},
      setMode() {}, setView() {}, toggleFullscreen() {}, screenshot() { return Promise.resolve(null); }, getSettings() { return null; }, stats() { return null; },
      setStrings() {}, isLost() { return false; }, getCamera() { return null; }, setPeople() {}, setEditor() {}, setSelection() {},
      setPicking() {}, setLasso() {}, setPointHeight() {}, setAim() {}, setHeads() {}, setDark() {}, setAreas() {}, fireJets() { return false; }, hasJets() { return false; }, onPick: null, onPoint: null };
    if (!container || !window.WebGL2RenderingContext) return stub;

    const canvas = document.createElement('canvas');
    canvas.className = 'v3d-canvas';
    const ctxAttr = { antialias: false, alpha: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' };
    let gl = null;
    try { gl = canvas.getContext('webgl2', ctxAttr); } catch (e) { gl = null; }
    if (!gl) return stub;

    let S = sanitize(opts.settings || {});
    const onChange = typeof opts.onSettingsChange === 'function' ? opts.onSettingsChange : null;
    const roomHeight = clamp(Number(opts.roomHeight) || 2.9, 2, 8);
    const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
    const coarse = window.matchMedia ? window.matchMedia('(pointer: coarse)').matches : false;
    const phone = coarse && Math.min(screen.width || 9999, screen.height || 9999) < 820;
    const film = Array.isArray(opts.film) ? opts.film : null;
    const reduced = film ? false : window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)').matches : false;
    const keyName = isMac ? '⌘' : 'Ctrl';

    // ---------------------------------------------------------------- DOM
    const root = document.createElement('div');
    root.className = 'v3d';
    root.tabIndex = 0;
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', str('label'));
    root.innerHTML = `
      <div class="v3d-labels" aria-hidden="true"></div>
      <div class="v3d-people"><svg class="v3d-people-svg" aria-hidden="true"></svg></div>
      <div class="v3d-tip" hidden><b></b><i></i></div>
      <div class="v3d-ui v3d-bar v3d-bar-l">
        <div class="v3d-menu-wrap">
          <button type="button" class="v3d-btn v3d-btn-text" data-menu="mode" aria-haspopup="true" aria-expanded="false"><span class="v3d-btn-k"></span><span class="v3d-btn-v"></span>${svg('chev', 'v3d-ic v3d-chev')}</button>
          <div class="v3d-menu" data-for="mode" role="menu" hidden></div>
        </div>
        <div class="v3d-menu-wrap">
          <button type="button" class="v3d-btn v3d-btn-text" data-menu="view" aria-haspopup="true" aria-expanded="false"><span class="v3d-btn-k"></span><span class="v3d-btn-v"></span>${svg('chev', 'v3d-ic v3d-chev')}</button>
          <div class="v3d-menu" data-for="view" role="menu" hidden></div>
        </div>
      </div>
      <div class="v3d-ui v3d-bar v3d-bar-r">
        <button type="button" class="v3d-btn v3d-btn-text v3d-jet" data-jet hidden></button>
        <button type="button" class="v3d-btn" data-act="frame">${svg('frame')}</button>
        <button type="button" class="v3d-btn" data-act="orbit" aria-pressed="false">${svg('orbit')}</button>
        <button type="button" class="v3d-btn" data-act="shot">${svg('shot')}</button>
        <button type="button" class="v3d-btn" data-act="fs">${svg('fs')}</button>
        <button type="button" class="v3d-btn" data-act="settings" aria-expanded="false">${svg('sliders')}</button>
      </div>
      <div class="v3d-hud" aria-hidden="true">
        <svg class="v3d-gizmo" viewBox="-30 -30 60 60"></svg>
        <div class="v3d-scale"><span class="v3d-scale-bar"></span><i class="v3d-scale-t"></i></div>
        <div class="v3d-legend" hidden><span class="v3d-legend-bar"></span><i class="v3d-legend-t"></i></div>
      </div>
      <p class="v3d-hint"></p>
      <aside class="v3d-panel" hidden></aside>`;
    root.insertBefore(canvas, root.firstChild);
    container.appendChild(root);
    const Q = (s) => root.querySelector(s);
    const labelsEl = Q('.v3d-labels'), tipEl = Q('.v3d-tip'), hintEl = Q('.v3d-hint'), panel = Q('.v3d-panel');
    const gizmo = Q('.v3d-gizmo'), scaleBar = Q('.v3d-scale-bar'), scaleT = Q('.v3d-scale-t');
    if (opts.hint === false) hintEl.hidden = true;
    const compact = !!opts.compact;
    if (compact) root.classList.add('v3d-compact');
    const barL = Q('.v3d-bar-l'), barR = Q('.v3d-bar-r');

    // ---------------------------------------------------------------- state
    let scene = buildScene(opts.layout || null);
    const st = {
      cssW: 1, cssH: 1, pr: 1, W: 1, H: 1, visible: true, pageVisible: !document.hidden, lost: false, raf: 0,
      dirty: true, lastT: 0, lastRender: 0, fs: false, pseudoFs: false, view: S.camera,
      hover: -1, hoverLed: -1, hoverXY: null, pickPending: false, interactAt: 0, vel: [0, 0],
      frames: 0, frameMs: 16, slowSince: 0, autoLevel: phone ? 'medium' : 'high', colourMoving: false, washDirty: true,
      time0: performance.now(), destroyed: false,
    };
    // colours: target from the feed, cur eased towards it (0..1, perceptual)
    let rows = Math.max(1, scene.tubes.length);
    let target = new Float32Array(rows * PIX * 3), cur = new Float32Array(rows * PIX * 3);
    let colBytes = new Uint8Array(rows * PIX * 4), marks = new Uint8Array(rows);      // (marks: the tubes of a selected list)
    // camera: goal and current, eased (damped) every frame
    const cam = { tx: 0, ty: 0, tz: 0, dist: 8, az: -22 * DEG, el: -32 * DEG, fov: 38, ortho: false };
    const goal = Object.assign({}, cam);
    let camRate = 10;
    const M = { vp: new Float32Array(16), eye: [0, 0, 0], B: basis(cam.az, cam.el), hh: 1, ortho: false };

    // ---------------------------------------------------------------- GL resources
    let R = null;  // everything GL lives here, so a lost context can be rebuilt from scratch

    function initGL() {
      const ext = {
        cbf: gl.getExtension('EXT_color_buffer_float'),
        cbh: gl.getExtension('EXT_color_buffer_half_float'),
      };
      R = { ext, progs: {}, fb: {}, maxSamples: gl.getParameter(gl.MAX_SAMPLES) || 0 };
      R.hdr = !!(ext.cbf || ext.cbh);
      const P = (name, vs, fs) => { R.progs[name] = program(vs, fs); };
      P('bg', VS_FULL, FS_BG); P('tube', VS_TUBE, FS_TUBE); P('dot', VS_DOT, FS_DOT); P('beam', VS_BEAM, FS_BEAM);
      P('grid', VS_POS, FS_GRID); P('wash', VS_FULL, FS_WASH); P('down', VS_FULL, FS_DOWN); P('up', VS_FULL, FS_UP);
      P('comp', VS_FULL, FS_COMPOSITE);
      R.emptyVao = gl.createVertexArray();
      // test that a half-float target really is renderable here
      if (R.hdr) {
        const t = makeTex(4, 4, true), f = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, f);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) R.hdr = false;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(f); gl.deleteTexture(t);
      }
      R.colTex = gl.createTexture();
      R.posTex = gl.createTexture();
      R.washFb = null;
      uploadScene();
      allocTargets();
    }

    function program(vsSrc, fsSrc) {
      const sh = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error('View3D shader: ' + gl.getShaderInfoLog(s));
        return s;
      };
      const p = gl.createProgram(), v = sh(gl.VERTEX_SHADER, vsSrc), f = sh(gl.FRAGMENT_SHADER, fsSrc);
      gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('View3D link: ' + gl.getProgramInfoLog(p));
      gl.deleteShader(v); gl.deleteShader(f);
      const u = {};
      const nU = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
      for (let i = 0; i < nU; i++) { const info = gl.getActiveUniform(p, i); u[info.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, info.name); }
      return { p, u };
    }

    function makeTex(w, h, hdr, filter) {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      if (hdr) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const f = filter || gl.LINEAR;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    }
    function fbFor(tex, depthRb) {
      const f = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      if (depthRb) gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRb);
      return f;
    }

    function uploadScene() {
      const d = (k) => { if (R[k]) gl.deleteBuffer(R[k]); R[k] = null; };
      ['tubeVbo', 'tubeIbo', 'dotVbo', 'beamVbo', 'gridVbo'].forEach(d);
      ['tubeVao', 'dotVao', 'beamVao', 'gridVao'].forEach((k) => { if (R[k]) gl.deleteVertexArray(R[k]); R[k] = null; });
      // tubes: 12 floats per vertex
      R.tubeVao = gl.createVertexArray(); gl.bindVertexArray(R.tubeVao);
      R.tubeVbo = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, R.tubeVbo); gl.bufferData(gl.ARRAY_BUFFER, scene.verts, gl.STATIC_DRAW);
      const st4 = 48;
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, st4, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, st4, 12);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, st4, 24);
      gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 2, gl.FLOAT, false, st4, 40);
      R.tubeIbo = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, R.tubeIbo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, scene.idx, gl.STATIC_DRAW);
      R.tubeCount = scene.idx.length;
      // LED dots
      R.dotVao = gl.createVertexArray(); gl.bindVertexArray(R.dotVao);
      R.dotVbo = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, R.dotVbo); gl.bufferData(gl.ARRAY_BUFFER, scene.dots, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
      R.dotCount = scene.dots.length / 5;
      // beams
      R.beamVao = gl.createVertexArray(); gl.bindVertexArray(R.beamVao);
      R.beamVbo = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, R.beamVbo); gl.bufferData(gl.ARRAY_BUFFER, scene.beams.length ? scene.beams : new Float32Array(8), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
      R.beamCount = scene.beams.length / 8;
      // the ceiling plane
      const a = scene.area;
      R.gridVao = gl.createVertexArray(); gl.bindVertexArray(R.gridVao);
      R.gridVbo = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, R.gridVbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
        a[0], 0, a[1], 0, -1, 0, a[2], 0, a[1], 0, -1, 0, a[2], 0, a[3], 0, -1, 0,
        a[0], 0, a[1], 0, -1, 0, a[2], 0, a[3], 0, -1, 0, a[0], 0, a[3], 0, -1, 0]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
      gl.bindVertexArray(null);
      uploadFixtures();
      uploadAreas();
      // colour texture: 120 x tubes, RGBA8, linear filtering = interpolation along the tube
      gl.bindTexture(gl.TEXTURE_2D, R.colTex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, PIX, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, colBytes);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      // sample positions (+ length per sample) for the ceiling light
      const pos = new Float32Array(rows * PIX * 4);
      scene.tubes.forEach((t, ti) => {
        for (let k = 0; k < PIX; k++) {
          const i = Math.round(k * (t.n - 1) / (PIX - 1)) * 3, o = (ti * PIX + k) * 4;
          pos[o] = t.led[i]; pos[o + 1] = t.led[i + 1]; pos[o + 2] = t.led[i + 2]; pos[o + 3] = t.len / PIX;
        }
      });
      gl.bindTexture(gl.TEXTURE_2D, R.posTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, PIX, rows, 0, gl.RGBA, gl.FLOAT, pos);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      // ceiling light map: ~5 cm texels over the plane
      if (R.washTex) { gl.deleteTexture(R.washTex); gl.deleteFramebuffer(R.washFb); R.washTex = null; R.washFb = null; }
      const q = profile();
      const ww = Math.round(clamp((a[2] - a[0]) / 0.05 * q.wash, 16, 256)), wh = Math.round(clamp((a[3] - a[1]) / 0.05 * q.wash, 16, 256));
      R.washTex = makeTex(ww, wh, R.hdr);
      R.washFb = fbFor(R.washTex, null);
      R.washW = ww; R.washH = wh;
      gl.bindFramebuffer(gl.FRAMEBUFFER, R.washFb);
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      st.washDirty = true;
    }

    // the areas that are off limits: made the first time a layout has one
    const heightOf = (lay) => { const h = Number(lay && lay.room && lay.room.height); return h > 0 ? h : 2.9; };       // (limits.ROOM_HEIGHT)
    let areas = cleanAreas(opts.layout && opts.layout.limits), chosenArea = null, areaRoom = heightOf(opts.layout);
    function uploadAreas() {
      if (R.areas) { for (const x of [R.areas.faces, R.areas.edges]) { gl.deleteBuffer(x.buf); gl.deleteVertexArray(x.vao); } R.areas = null; }
      if (!areas.length) return;
      if (!R.progs.area) { R.progs.area = program(VS_AREA, FS_AREA); R.progs.edge = program(VS_EDGE, FS_EDGE); }
      const g = buildAreas(areas, floorY(), Math.max(floorY(), -areaRoom), chosenArea);
      const made = (data, per, set) => {
        const vao = gl.createVertexArray(), buf = gl.createBuffer();
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, per * 4, 0);
        if (set) set();
        gl.bindVertexArray(null);
        return { vao, buf, n: data.length / per };
      };
      R.areas = {
        faces: made(g.faces, 4),
        edges: made(g.lines, 7, () => { gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 28, 16); gl.vertexAttribDivisor(0, 1); gl.vertexAttribDivisor(1, 1); }),
      };
    }
    function setAreas(list, id) {
      const next = cleanAreas(list);
      if (!next.length && !areas.length) return;
      areas = next; chosenArea = id == null ? null : id;
      if (R && !st.lost) uploadAreas();
      st.dirty = true; wake();
    }

    // DMX fixtures: made the first time a layout has one
    function uploadFixtures() {
      if (R.fx) { R.fx.buf.forEach((b) => gl.deleteBuffer(b)); R.fx.vao.forEach((v) => gl.deleteVertexArray(v)); R.fx = null; }
      const f = scene.fix;
      if (!f) return;
      if (!R.progs.fix) {
        R.progs.fix = program(VS_FIX, FS_FIX); R.progs.air = program(VS_BEAMAIR, FS_BEAMAIR);
        R.progs.pool = program(VS_POOL, FS_POOL); R.progs.aim = program(VS_AIM, FS_AIM); R.progs.add = program(VS_FULL, FS_ADD);
      }
      allocAir();
      const buf = [], vao = [];
      const make = (parts) => {                       // parts: [data, stride in floats, [[location, size, offset], ...], per instance]
        const v = gl.createVertexArray(); vao.push(v); gl.bindVertexArray(v);
        parts.forEach(([data, stride, at, inst]) => {
          const b = gl.createBuffer(); buf.push(b); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
          at.forEach(([l, n, o]) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, gl.FLOAT, false, stride * 4, o * 4); if (inst) gl.vertexAttribDivisor(l, 1); });
        });
        gl.bindVertexArray(null);
        return v;
      };
      const N = 16, cone = [], c = (i) => Math.cos(i / N * 2 * Math.PI), s = (i) => Math.sin(i / N * 2 * Math.PI);
      for (let i = 0; i < N; i++) {
        cone.push(c(i), s(i), 0, c(i + 1), s(i + 1), 0, c(i + 1), s(i + 1), 1, c(i), s(i), 0, c(i + 1), s(i + 1), 1, c(i), s(i), 1);
        cone.push(0, 0, 1, c(i), s(i), 1, c(i + 1), s(i + 1), 1, 0, 0, 0, c(i + 1), s(i + 1), 0, c(i), s(i), 0);
      }
      const a = scene.area, y = -f.floor;
      R.fx = {
        vao,
        body: make([[f.body, 10, [[0, 3, 0], [1, 3, 3], [2, 2, 6], [3, 2, 8]]]]), bodyN: f.body.length / 10,
        air: make([[new Float32Array(cone), 3, [[0, 3, 0]]], [f.beam, 12, [[1, 4, 0], [2, 4, 4], [3, 4, 8]], true]]), airN: f.beam.length / 12, coneN: cone.length / 3,
        pool: make([[new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]), 2, [[0, 2, 0]]], [f.pool, 16, [[1, 4, 0], [2, 4, 4], [3, 4, 8], [4, 4, 12]], true]]), poolN: f.pool.length / 16,
        aim: make([[f.aim, 4, [[0, 4, 0]]]]), aimN: f.aim.length / 4,
        floor: make([[new Float32Array([a[0], y, a[1], 0, 1, 0, a[2], y, a[1], 0, 1, 0, a[2], y, a[3], 0, 1, 0,
          a[0], y, a[1], 0, 1, 0, a[2], y, a[3], 0, 1, 0, a[0], y, a[3], 0, 1, 0]), 6, [[0, 3, 0], [1, 3, 3]]]]),
        buf,                                          // (in the order made: body, cone, beam, a corner, pool, aim, floor, and with jets: cone, jet)
      };
      const set = f.things && window.Stage3D ? window.Stage3D.scenery(f.things, f.floor, f.size) : null;
      if (set && set.length) {
        const c = window.Stage3D.CORNER;
        if (!R.progs.scene) R.progs.scene = program(VS_SCENE, FS_SCENE);
        R.fx.scene = make([[set, c, [[0, 3, 0], [1, 3, 3], [2, 2, 6], [3, 2, 8]]]]); R.fx.sceneN = set.length / c;
        if (!R.rig) {
          R.rig = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, R.rig);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 3, RIG_MOST, 0, gl.RGBA, gl.FLOAT, null);
          [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]].forEach(([k, v]) => gl.texParameteri(gl.TEXTURE_2D, k, v));
        }
      }
      if (f.jet) {
        if (!R.progs.jet) R.progs.jet = program(VS_JET, FS_JET);
        R.fx.jet = make([[new Float32Array(cone), 3, [[0, 3, 0]]], [f.jet, 8, [[1, 4, 0], [2, 4, 4]], true]]); R.fx.jetN = f.jet.length / 8;
      }
    }

    // where the heads point now (setHeads): only what moved is made and sent again. Few heads glide between the feed's
    // ten messages a second; many step, as making them takes the page's time. Those with a known speed swing (Stage3D.swing)
    const GLIDE = 48;
    let heads = {}, gliding = [];
    function aimFixture(x, v) {
      const o = x.own;
      x.now = v;
      x.fx = v ? Object.assign({}, o, { pan: v[0] == null ? o.pan : v[0], tilt: v[1] == null ? o.tilt : v[1], beam: v[2] == null ? o.beam : v[2] }) : o;
      x.tube.fx = x.fx;
      x.pose = window.Fixture3D.pose(x.fx, x.mount, x.pose.at);
      placeFixture(x.tube, x.pose);
      const n = x.parts.body.length;
      x.parts = fixtureParts(x, scene.fix.floor);
      return x.parts.body.length === n;
    }
    function sendFixtures(moved, same) {
      const f = scene.fix, g = R && !st.lost ? R.fx : null;
      inWalls(Object.assign(f, joinParts(f.list, ['beam', 'pool', 'aim'])));
      if (same) moved.forEach((x) => f.body.set(x.parts.body, x.bodyAt)); else Object.assign(f, joinParts(f.list, ['body']));
      st.dirty = true;
      if (!g) return;
      const put = (i, data) => { gl.bindBuffer(gl.ARRAY_BUFFER, g.buf[i]); gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW); };
      if (same && moved.length < f.count / 2) {
        gl.bindBuffer(gl.ARRAY_BUFFER, g.buf[0]);
        moved.forEach((x) => gl.bufferSubData(gl.ARRAY_BUFFER, x.bodyAt * 4, f.body, x.bodyAt, x.parts.body.length));
      } else put(0, f.body);
      put(2, f.beam); put(4, f.pool); put(5, f.aim);
      g.bodyN = f.body.length / 10; g.airN = f.beam.length / 12; g.poolN = f.pool.length / 16; g.aimN = f.aim.length / 4;
    }
    const ownAim = (x) => [x.own.pan, x.own.tilt, x.own.beam];
    const sameAim = (a, b) => a === b || (!!a && !!b && [0, 1, 2].every((i) => a[i] === b[i] || (a[i] != null && b[i] != null && Math.abs(a[i] - b[i]) < 0.02)));
    function applyHeads(jump, fresh) {                 // (fresh: it isn't known where they were, so none of them swings there)
      gliding = [];
      if (!scene.fix) return;
      const moved = scene.fix.list.filter((x) => { x.to = heads[x.mac] || null; return x.sim || !sameAim(x.now || ownAim(x), x.to || ownAim(x)); });
      if (!moved.length) return;
      jump = jump || reduced;
      const swings = jump ? [] : moved.filter(topOf), others = swings.length ? moved.filter((x) => !topOf(x)) : moved;
      const now = (jump || film || others.length > GLIDE ? others : []).concat(fresh ? swings : []);
      now.forEach((x) => { x.sim = null; x.v = [0, 0]; });
      if (now.length) sendFixtures(now, now.map((x) => aimFixture(x, x.to)).every(Boolean));
      gliding = now.length ? moved.filter((x) => !now.includes(x)) : moved;
      wake();
    }
    const topOf = (x) => (S.swing && Array.isArray(x.own.speed) ? x.own.speed : null);       // (degrees a second: pan, tilt)
    let turn = 0;
    function glideHeads(dt) {
      if (!gliding.length) return false;
      const k = 1 - Math.exp(-dt * 16);
      gliding.forEach((x) => {                         // x.sim: where it is by now, null when it has come; x.now: as it is drawn
        const a = x.sim || x.now || ownAim(x), b = x.to || ownAim(x), top = topOf(x), v = x.v = top && x.v ? x.v : [0, 0];
        const s = b.map((q, i) => {
          if (q == null || a[i] == null) return q;
          if (top && i < 2) { const g = window.Stage3D.swing(a[i], v[i], q, top[i], dt, film ? 30 : 16); v[i] = g[1]; return g[0]; }
          return film || Math.abs(q - a[i]) < 0.05 ? q : a[i] + (q - a[i]) * k;
        });
        x.sim = !v[0] && !v[1] && sameAim(s, b) ? null : s;
      });
      // (of very many at once, some are drawn anew in this frame and the others in the next)
      const some = film || gliding.length <= GLIDE ? gliding : gliding.slice().sort((a, b) => (a.drawn || 0) - (b.drawn || 0)).slice(0, GLIDE);
      turn++;
      const same = some.map((x) => { x.drawn = turn; return aimFixture(x, x.sim || x.to); }).every(Boolean);
      gliding = gliding.filter((x) => x.sim || x.now !== x.to);
      sendFixtures(some, same);
      return true;
    }
    let headsLate = false, headsKnown = false;        // (late: nobody sees the view; they are placed when somebody does)
    function setHeads(map) {
      const fresh = !map || !headsKnown;
      heads = map && typeof map === 'object' ? map : {}; headsKnown = !!map;
      headsLate = !st.visible || !st.pageVisible;
      if (!headsLate) applyHeads(false, fresh);
    }
    // the heads that give no light now (off limits): their row of the colour texture is black, so nothing of their light is drawn
    let darkMacs = new Set(), dark = null;            // (dark: their tubes, or null)
    function findDark() {
      const list = scene.fix && darkMacs.size ? scene.fix.list.filter((x) => darkMacs.has(x.mac)).map((x) => x.tube.id) : [];
      dark = list.length ? list : null;
    }
    function setDark(macs) {
      const next = new Set(Array.isArray(macs) ? macs : []);
      if (next.size === darkMacs.size && [...next].every((m) => darkMacs.has(m))) return;
      darkMacs = next; findDark();
      st.colourMoving = true; wake();
    }
    function lateHeads() { if (headsLate && st.visible && st.pageVisible) { headsLate = false; applyHeads(true); } }

    // the beams in the air: a target of half the size (they are soft, and hundreds may overlap), and the solid scene's
    // depth as a texture, so a beam ends at what it meets on the way to the camera
    function allocAir() {
      const fb = R.fb;
      if (!scene.fix || !fb || !fb.scene || fb.air) return;
      const w = Math.max(1, st.W + 1 >> 1), h = Math.max(1, st.H + 1 >> 1), tex = makeTex(w, h, R.hdr);
      const depth = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, depth);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, st.W, st.H);
      [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach((k) => gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST));
      [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach((k) => gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE));
      const f = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
      fb.air = { tex, fb: fbFor(tex, null), w, h, depth, depthFb: f };
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    function profile() {
      const dpr = window.devicePixelRatio || 1;
      const q = S.quality === 'auto' ? st.autoLevel : S.quality;
      if (film) return { name: 'high', pr: 1, msaa: 4, levels: 6, wash: 1 };
      if (q === 'low') return { name: q, pr: Math.min(dpr, 1) * 0.75, msaa: 0, levels: 4, wash: 0.5 };
      if (q === 'medium') return { name: q, pr: Math.min(dpr, 1.5), msaa: 4, levels: 5, wash: 0.75 };
      return { name: q, pr: Math.min(dpr, 2), msaa: 4, levels: 6, wash: 1 };
    }

    function freeTargets() {
      const fb = R.fb;
      if (!fb) return;
      [fb.msaa, fb.scene].forEach((f) => f && gl.deleteFramebuffer(f));
      [fb.msaaColor, fb.msaaDepth, fb.depth].forEach((r) => r && gl.deleteRenderbuffer(r));
      if (fb.sceneTex) gl.deleteTexture(fb.sceneTex);
      (fb.mips || []).forEach((m) => { gl.deleteTexture(m.tex); gl.deleteFramebuffer(m.fb); });
      freeAir();
      R.fb = {};
    }
    function freeAir() {
      const a = R && R.fb && R.fb.air;                  // (R: null while the WebGL context is lost)
      if (!a) return;
      [a.tex, a.depth].forEach((t) => gl.deleteTexture(t)); [a.fb, a.depthFb].forEach((f) => gl.deleteFramebuffer(f));
      R.fb.air = null;
    }

    function allocTargets() {
      freeTargets();
      const q = profile();
      const W = st.W, H = st.H, fb = R.fb;
      fb.sceneTex = makeTex(W, H, R.hdr);
      fb.samples = Math.min(q.msaa, R.maxSamples);
      fb.msaa = null;
      if (fb.samples > 1) {
        fb.msaaColor = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, fb.msaaColor);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, fb.samples, R.hdr ? gl.RGBA16F : gl.RGBA8, W, H);
        fb.msaaDepth = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, fb.msaaDepth);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, fb.samples, gl.DEPTH_COMPONENT24, W, H);
        fb.msaa = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb.msaa);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, fb.msaaColor);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, fb.msaaDepth);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
          gl.deleteFramebuffer(fb.msaa); gl.deleteRenderbuffer(fb.msaaColor); gl.deleteRenderbuffer(fb.msaaDepth);
          fb.msaa = fb.msaaColor = fb.msaaDepth = null; fb.samples = 0;
        }
      }
      if (!fb.msaa) {
        fb.depth = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, fb.depth);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, W, H);
      }
      fb.scene = fbFor(fb.sceneTex, fb.msaa ? null : fb.depth);
      // bloom chain from half resolution down
      fb.mips = [];
      let w = Math.max(1, W >> 1), h = Math.max(1, H >> 1);
      for (let i = 0; i < q.levels && w >= 4 && h >= 4; i++) {
        const tex = makeTex(w, h, R.hdr);
        fb.mips.push({ tex, fb: fbFor(tex, null), w, h });
        w = Math.max(1, w >> 1); h = Math.max(1, h >> 1);
      }
      allocAir();
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindRenderbuffer(gl.RENDERBUFFER, null);
      st.dirty = true;
    }

    // ---------------------------------------------------------------- sizing
    function resize() {
      if (st.destroyed) return;
      const r = film ? { width: film[0], height: film[1] } : root.getBoundingClientRect();
      const cw = Math.max(1, Math.round(r.width)), ch = Math.max(1, Math.round(r.height));
      const pr = profile().pr;
      const W = Math.max(1, Math.round(cw * pr)), H = Math.max(1, Math.round(ch * pr));
      const changed = W !== st.W || H !== st.H;
      st.cssW = cw; st.cssH = ch; st.pr = pr;
      // container size classes (not media queries: the view also lives in small panels)
      root.classList.toggle('v3d-narrow', cw < 560);
      // tiny = a panel preview (~360×240); a phone hero (~390×300) is only narrow and keeps a short hint
      root.classList.toggle('v3d-tiny', (cw < 440 && ch < 290) || cw < 320 || ch < 220);
      // slim = a narrow side panel (< 330 px wide): screenshot and fullscreen make room for the camera picker
      root.classList.toggle('v3d-slim', cw < 330);
      jetText(); barRoom();
      st.barL = barL.offsetWidth; st.barR = barR.offsetWidth;
      if (!hintEl.classList.contains('v3d-hint-loud')) hintEl.textContent = baseHint();
      if (changed) {
        st.W = W; st.H = H;
        canvas.width = W; canvas.height = H;
        if (R && !st.lost) allocTargets();
      }
      st.dirty = true;
      wake();
    }

    // ---------------------------------------------------------------- camera
    const aspect = () => st.cssW / Math.max(1, st.cssH);
    function fitPoints(withRoom) {
      const pts = [], r0 = scene.room;
      const nearRig = (p) => [clamp(p[0], r0[0] - 2, r0[2] + 2), p[1], clamp(p[2], r0[1] - 2, r0[3] + 2)];   // (one beam aimed far off doesn't make the rest small)
      scene.tubes.forEach((t) => { for (let i = 0; i < t.samples.length; i += 4 * 6) pts.push([t.samples[i], t.samples[i + 1], t.samples[i + 2]]); });
      if (scene.fix) scene.tubes.forEach((t) => { if (t.fx) { pts.push([t.led[0], t.led[1], t.led[2]]); if (t.aimAt) pts.push(...[t.aimAt, ...t.aimBox].map(nearRig)); } });
      areas.forEach((a) => a.points.forEach((p) => [a.from, a.to].forEach((h) => pts.push(nearRig([p[0], Math.min(0, floorY() + h), p[1]])))));
      if (!pts.length) { const [a, b] = scene.box; pts.push(a, b); }
      if (withRoom) { const r = scene.room; pts.push([r[0] - 0.5, 0, r[1] - 0.45], [r[2] + 0.1, 0, r[3] + 0.15], [r[0] - 0.5, 0, r[3] + 0.15], [r[2] + 0.1, 0, r[1] - 0.45]); }
      return pts;
    }
    // tight fit: the eye position whose frustum just holds every sample, centred on them
    function fit(az, el, fov, ortho) {
      const B = basis(az, el), pts = fitPoints(!!ortho), asp = aspect();
      const ty = Math.tan(fov * DEG / 2), tx = ty * asp;
      let A = Infinity, Bv = -Infinity, C = Infinity, D = -Infinity;
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const p of pts) {
        const x = dot(p, B.r), y = dot(p, B.u), z = dot(p, B.f);
        A = Math.min(A, x + tx * z); Bv = Math.max(Bv, x - tx * z);
        C = Math.min(C, y + ty * z); D = Math.max(D, y - ty * z);
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      const zmid = dot(scene.ctr, B.f);
      const pad = st.cssW < 500 ? 1.08 : 1.12;
      let ex, ey, dist;
      if (ortho) {
        ex = (x0 + x1) / 2; ey = (y0 + y1) / 2;
        dist = Math.max((y1 - y0) / 2, (x1 - x0) / 2 / asp, 0.3) * pad / ty;
      } else {
        ex = (A + Bv) / 2; ey = (C + D) / 2;
        const ez = Math.min((A - Bv) / (2 * tx), (C - D) / (2 * ty));
        dist = Math.max(0.5, (zmid - ez) * pad);
      }
      const t = [0, 1, 2].map((c) => B.r[c] * ex + B.u[c] * ey + B.f[c] * zmid);
      return { tx: t[0], ty: t[1], tz: t[2], dist, az, el, fov, ortho: !!ortho };
    }
    function presetGoal(v) {
      switch (v) {
        case 'top': return fit(0, 89.9 * DEG, 38, false);
        case 'map': return fit(0, 89.99 * DEG, 38, true);
        case 'front': return fit(0, 0, 38, true);           // orthographic, straight along the axes (Unreal style)
        case 'side': return fit(-90 * DEG, 0, 38, true);
        case 'floor': return floorGoal();
        // (from just below the ceiling's tubes; with fixtures from just above, where the floor their beams land on is seen)
        default: return fit(-32 * DEG, (scene.fix ? 12 : -22) * DEG, 38, false);
      }
    }
    // standing in the room by the far beam, eyes 1.6 m above the floor: aim and widen the lens until
    // every tube is in the picture, centred (in tangent space, so nothing is cut at one edge)
    function floorGoal() {
      const [, mx] = scene.box, c = scene.ctr, pts = fitPoints(false), asp = aspect(), F = scene.fix;
      if (hasWalls(F)) {      // a room with walls: by the one in front, looking over the heads
        const [w, d] = F.size, at = [w / 2 + 0.3, floorY() + 2.1, d - 0.15], back = [w / 2, floorY() + 1.75, 0], v = [0, 1, 2].map((i) => back[i] - at[i]), dist = Math.hypot(...v);
        return { tx: back[0], ty: back[1], tz: back[2], dist, az: Math.atan2(-v[0], -v[2]), el: Math.asin(-v[1] / dist), fov: clamp(2 * Math.atan(Math.tan(47 * DEG) / Math.max(asp, 0.9)) / DEG, 40, 95), ortho: false };
      }
      const pad = st.cssW < 500 ? 1.06 : 1.1;
      const eye = [c[0] + 0.45, floorY() + 1.6, mx[2] - 0.2];
      const dirOf = (f) => ({ el: Math.asin(clamp(-f[1], -1, 1)), az: Math.atan2(-f[0], -f[2]) });
      // extents of the samples seen from the eye along f: angles (robust when wide) or tangents (= screen)
      const spread = (f, tangent) => {
        const { az, el } = dirOf(f), B = basis(az, el);
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (const p of pts) {
          const d = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]], z = dot(d, B.f);
          const x = tangent ? dot(d, B.r) / Math.max(z, 0.05) : Math.atan2(dot(d, B.r), z);
          const y = tangent ? dot(d, B.u) / Math.max(z, 0.05) : Math.atan2(dot(d, B.u), z);
          x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        }
        return { B, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, hx: (x1 - x0) / 2, hy: (y1 - y0) / 2 };
      };
      let f = norm([c[0] - eye[0], c[1] - eye[1], c[2] - eye[2]]), need = 60;
      for (let tries = 0; tries < 12; tries++) {
        for (let it = 0; it < 8; it++) {           // centre in angle space: converges even at 120°+
          const g = spread(f, false), B = g.B;
          const yaw = [0, 1, 2].map((i) => B.f[i] * Math.cos(g.cx) + B.r[i] * Math.sin(g.cx));
          f = norm([0, 1, 2].map((i) => yaw[i] * Math.cos(g.cy) + B.u[i] * Math.sin(g.cy)));
        }
        for (let it = 0; it < 3; it++) {           // then a few small steps in screen (tangent) space
          const g = spread(f, true), B = g.B;
          f = norm([0, 1, 2].map((i) => B.f[i] + B.r[i] * g.cx + B.u[i] * g.cy));
        }
        const g = spread(f, true);
        need = 2 * Math.atan(Math.max(g.hy, g.hx / asp) * pad) / DEG;
        if (need <= 72 && g.hx < 50) break;
        // too wide for a natural lens: step back (horizontally) and aim again
        const hl = Math.hypot(f[0], f[2]) || 1;
        eye[0] -= f[0] / hl * 0.5; eye[2] -= f[2] / hl * 0.5;
      }
      const { az, el } = dirOf(f);
      const dist = Math.max(1, dot([c[0] - eye[0], c[1] - eye[1], c[2] - eye[2]], f));
      return { tx: eye[0] + f[0] * dist, ty: eye[1] + f[1] * dist, tz: eye[2] + f[2] * dist, dist, az, el, fov: clamp(need, 30, 100), ortho: false };
    }
    // the floor, in world space: with fixtures it is where their light lands
    const floorY = () => (scene.fix ? -scene.fix.floor : -roomHeight);
    const isOrthoView = () => !!ORTHO[st.view];
    const isMap = () => st.view === 'map';
    function setGoal(g, rate) {
      g.az = cam.az + angleWrap(g.az - cam.az);
      Object.assign(goal, g);
      camRate = rate || 6;
      st.vel = [0, 0];
      if (g.ortho !== undefined) cam.ortho = g.ortho;
      st.dirty = true; wake();
    }
    function snapCamera() { Object.assign(cam, goal); st.dirty = true; }
    function frameAll() {
      if (isOrthoView() || (st.view === 'floor' && hasWalls(scene.fix))) { setGoal(presetGoal(st.view)); return; }      // (between walls it stands inside: a fit of the whole room would put it outside)
      const g = fit(goal.az, goal.el, goal.fov, false);
      // a panel taller than wide while it orbits: far enough that no side of the room leaves the picture
      // (landscape views, like the Live one, frame exactly as before)
      if (S.autoOrbit && aspect() < 1) for (let k = 1; k < 8; k++) g.dist = Math.max(g.dist, fit(goal.az + k * Math.PI / 4, goal.el, goal.fov, false).dist);
      setGoal(g);
    }
    function setView(v, save) {
      if (v === 'ortho-top' || v === 'topOrtho') v = 'map';
      if (VIEWS.indexOf(v) < 0) return;
      st.view = v;
      if (S.camera !== v) { S.camera = v; if (save !== false) saveSettings(); }
      setGoal(presetGoal(v));
      syncUi();
    }
    // orbiting out of an orthographic camera: carry on in perspective from the same spot
    function leaveOrtho() {
      if (!isOrthoView()) return;
      st.view = 'persp'; S.camera = 'persp';
      cam.ortho = false; goal.ortho = false;
      saveSettings(); syncUi();
    }
    function updateCamera(dt) {
      // inertia from a flick, auto-orbit when nobody touches it
      if (st.vel[0] || st.vel[1]) {
        goal.az += st.vel[0] * dt; goal.el = clamp(goal.el + st.vel[1] * dt, -89.5 * DEG, 89.5 * DEG);
        const k = Math.exp(-dt * 5); st.vel[0] *= k; st.vel[1] *= k;
        if (Math.abs(st.vel[0]) + Math.abs(st.vel[1]) < 0.002) st.vel = [0, 0];
      }
      if (S.autoOrbit && !isOrthoView() && !drag && performance.now() - st.interactAt > 2500) {
        goal.az += S.orbitSpeed * DEG * dt;
      }
      const k = 1 - Math.exp(-dt * camRate);
      let moving = false;
      for (const key of ['tx', 'ty', 'tz', 'dist', 'az', 'el', 'fov']) {
        const d = goal[key] - cam[key];
        const eps = key === 'dist' ? 1e-4 * cam.dist : 1e-5;
        if (Math.abs(d) > eps) { cam[key] += d * k; moving = true; } else cam[key] = goal[key];
      }
      if (!moving && camRate < 10) camRate = 10;
      // matrices
      const B = basis(cam.az, cam.el), aspectR = aspect();
      const tgt = [cam.tx, cam.ty, cam.tz];
      let proj, eye;
      // perspective while swinging round, orthographic once it is (nearly) there
      M.ortho = cam.ortho && ((Math.abs(angleWrap(cam.az - goal.az)) < 4 * DEG && Math.abs(cam.el - goal.el) < 4 * DEG) || (goal.el > 80 * DEG && cam.el > 72 * DEG));
      if (M.ortho) {
        const hh = cam.dist * Math.tan(cam.fov * DEG / 2), back = 30;
        eye = [tgt[0] + B.e[0] * back, tgt[1] + B.e[1] * back, tgt[2] + B.e[2] * back];
        proj = ortho(hh * aspectR, hh, 0.1, back + 30);
        M.hh = hh;
      } else {
        eye = [tgt[0] + B.e[0] * cam.dist, tgt[1] + B.e[1] * cam.dist, tgt[2] + B.e[2] * cam.dist];
        proj = perspective(cam.fov * DEG, aspectR, Math.max(0.01, cam.dist * 0.01), cam.dist * 6 + 40);
        M.hh = cam.dist * Math.tan(cam.fov * DEG / 2);
      }
      M.B = B; M.eye = eye; M.proj = proj; M.vp = mul4(proj, viewMatrix(B, eye));
      return moving || !!(st.vel[0] || st.vel[1]) || (S.autoOrbit && !isOrthoView());
    }
    // world -> css pixels (and depth); null when behind the camera
    function project(p) {
      const m = M.vp;
      const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12];
      const y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
      const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
      if (w <= 1e-4) return null;
      return [(x / w * 0.5 + 0.5) * st.cssW, (0.5 - y / w * 0.5) * st.cssH, w];
    }
    const pxPerMetre = (depth) => st.cssH / (2 * (M.ortho ? M.hh : depth * Math.tan(cam.fov * DEG / 2)));

    // ---------------------------------------------------------------- picking: nearest tube under the cursor
    function pick(px, py) {
      let best = null;
      const r = S.thickness / 200 * (isMap() ? 1.7 : 1);
      for (const t of scene.tubes) {
        const s = t.samples, k = s.length / 4;
        let prev = null;
        for (let i = 0; i < k; i += 2) {
          const q = project([s[i * 4], s[i * 4 + 1], s[i * 4 + 2]]);
          if (q) q.push(s[i * 4 + 3]);
          if (q && prev) {
            const dx = q[0] - prev[0], dy = q[1] - prev[1], l2 = dx * dx + dy * dy || 1;
            const f = clamp(((px - prev[0]) * dx + (py - prev[1]) * dy) / l2, 0, 1);
            const ex = prev[0] + dx * f - px, ey = prev[1] + dy * f - py, d = Math.hypot(ex, ey);
            const depth = prev[2] + (q[2] - prev[2]) * f;
            const thr = Math.max(t.one ? 12 : 7, r * pxPerMetre(depth) + 4);     // (a one-pixel fixture is small: a wider target)
            if (d < thr && (!best || d + depth * 2 < best.score)) {
              best = { tube: t, score: d + depth * 2, led: t.one ? 0 : Math.round(prev[3] + (q[3] - prev[3]) * f), i: i - 2 + 2 * f };
            }
          }
          prev = q;
        }
      }
      if (best) {
        const s = best.tube.samples, i0 = Math.floor(best.i), f = best.i - i0, i1 = Math.min(s.length / 4 - 1, i0 + 1);
        best.point = [0, 1, 2].map((c) => s[i0 * 4 + c] + (s[i1 * 4 + c] - s[i0 * 4 + c]) * f);
      }
      return best;
    }

    // ---------------------------------------------------------------- colours
    function setFrame(strips) {
      if (!Array.isArray(strips)) return;
      const n = Math.min(strips.length, rows);
      for (let k = 0; k < n; k++) {
        const s = strips[k], off = k * PIX * 3;
        if (typeof s !== 'string') continue;
        const count = Math.min(PIX, Math.floor(s.length / 6));
        if (!count) { target.fill(0, off, off + PIX * 3); continue; }
        for (let p = 0; p < PIX; p++) {
          const src = Math.min(count - 1, Math.floor(p * count / PIX)) * 6;
          for (let c = 0; c < 3; c++) {
            const v = parseInt(s.substr(src + c * 2, 2), 16);
            target[off + p * 3 + c] = isFinite(v) ? v / 255 : 0;
          }
        }
      }
      st.colourMoving = true;
      wake();
    }
    function easeColours(dt) {
      if (!st.colourMoving) return false;
      const k = reduced ? 1 : 1 - Math.exp(-dt * 26);
      let moving = false;
      for (let i = 0, j = 0; i < cur.length; i++) {
        const d = target[i] - cur[i];
        if (Math.abs(d) > 0.002) { cur[i] += d * k; moving = true; } else cur[i] = target[i];
        colBytes[j++] = Math.round(cur[i] * 255);
        if (i % 3 === 2) colBytes[j++] = marks[Math.floor(i / (PIX * 3))] ? 128 : 255;
      }
      if (dark) dark.forEach((id) => { for (let at = id * PIX * 4, end = at + PIX * 4; at < end; at += 4) colBytes[at] = colBytes[at + 1] = colBytes[at + 2] = 0; });
      gl.bindTexture(gl.TEXTURE_2D, R.colTex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, PIX, rows, gl.RGBA, gl.UNSIGNED_BYTE, colBytes);
      st.colourMoving = moving;
      st.washDirty = true;
      if (scene.fix) roomLight();
      return true;
    }

    // the rig's light in the room: every light's colour added up, less for each when there are many; eased over about 0.3 s
    const room = { to: [0, 0, 0], now: [0, 0, 0], moving: false };
    function roomLight() {
      const g = S.matchLeds ? 2.2 : 1, sum = [0, 0, 0];
      let n = 0;
      scene.tubes.forEach((t) => {
        if (t.fx ? !t.fx.light : false) return;
        const step = t.n === 1 ? PIX : PIX / 8, w = (t.n === 1 ? 1 : 0.25 * t.len) / (PIX / step);
        n += t.n === 1 ? 1 : 0.25 * t.len;
        for (let k = 0; k < PIX; k += step) { const at = (t.id * PIX + k) * 4; for (let c = 0; c < 3; c++) sum[c] += w * Math.pow(colBytes[at + c] / 255, g); }
      });
      room.to = sum.map((v) => v / (4 + 0.5 * n));
      room.moving = true;
    }
    function easeRoom(dt) {
      if (!room.moving) return false;
      const k = reduced ? 1 : 1 - Math.exp(-dt * 10);
      room.moving = false;
      for (let c = 0; c < 3; c++) { const d = room.to[c] - room.now[c]; if (Math.abs(d) > 0.002) { room.now[c] += d * k; room.moving = room.moving || k < 1; } else room.now[c] = room.to[c]; }
      return true;
    }
    // CO2: puffs, each from the moment the valve opens until its gas is gone (on the view's clock, seconds)
    const JET = { MAX: 5, REACH: 6.5, KEEP: 4 };
    let puffs = [], jetHeld = null, jetN = 0;
    const clock = () => performance.now() / 1000;
    const jetReach = (age) => (age <= 0 ? 0 : JET.REACH * (1 - Math.exp(-age * 6.5)));
    const thick = (p, t) => Math.exp(-Math.max(0, t - p.off) * 1.9);
    function livePuffs(t) { puffs = puffs.filter((p) => thick(p, t) > 0.02 && t - p.on < 60); return puffs; }
    function fireJets(seconds, at) {
      const s = Number(seconds), t = at == null ? clock() : at;
      if (!scene.fix || !scene.fix.jet || !(s > 0)) return null;
      const p = { on: t, off: t + Math.min(s, JET.MAX), n: jetN++ };
      puffs = livePuffs(t).concat([p]).slice(-JET.KEEP);
      wake();
      return p;
    }
    function holdJets(on) {
      if (on && !jetHeld) jetHeld = fireJets(JET.MAX);
      else if (!on && jetHeld) { jetHeld.off = Math.min(jetHeld.off, Math.max(clock(), jetHeld.on + 0.1)); jetHeld = null; }
      const b = Q('[data-jet]'); b.setAttribute('aria-pressed', String(!!jetHeld));
    }
    // something moves in the air by itself: the gas, or the haze in a beam that is lit
    const airLit = () => S.mode === 'lit' && !!(R && R.fx && R.fb && R.fb.air);
    const drifts = () => airLit() && S.drift > 0 && S.haze > 0 && !reduced && !(phone && S.quality === 'auto') && profile().name !== 'low' && R.fx.airN > 0 && Math.max(...room.to) > 0.0005;

    // people and decor: made the first time a view with DMX fixtures shows them, and only in the lit mode
    const pulse = film ? new window.Stage3D.Beat() : PULSE;
    const shows = () => S.mode === 'lit' && !!scene.fix && !isMap();
    function stuff() {                                 // what people keep clear of
      if (!scene.fix.stuff) {
        scene.fix.stuff = scene.tubes.flatMap((t) => {
          const s = t.samples, out = [];
          for (let i = 0; i < s.length; i += t.fx ? 4 : 16) out.push({ p: [s[i], s[i + 1], s[i + 2]], light: !!t.fx });
          return out;
        });
      }
      return scene.fix.stuff;
    }
    function folk() {
      const n = PEOPLE[S.people], f = scene.fix;
      if (!shows() || (!n && !f.things)) return [];
      // (whoever works there, in the scenery, is there without an audience too)
      if (!f.folk || f.folkN !== n) { f.folk = window.Stage3D.onStage(f.things).concat(n ? window.Stage3D.place(n, stuff(), f.floor, f.size, f.things) : []); f.folkN = n; }
      return f.folk;
    }
    const dances = () => !reduced && PEOPLE[S.people] > 0 && folk().length > 0;
    function instanced(mesh, size, at) {               // {vao, buf}: a mesh, and a buffer with one row for each copy of it
      const vao = gl.createVertexArray(), buf = gl.createBuffer(), all = at.reduce((s, x) => s + x[1], 0) * 4;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(mesh), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, size, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      let o = 0;
      at.forEach(([l, n]) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, gl.FLOAT, false, all, o); gl.vertexAttribDivisor(l, 1); o += n * 4; });
      gl.bindVertexArray(null);
      return { vao, buf, n: mesh.length / size };
    }
    function makeFolk() {
      R.progs.folk = program(VS_FOLK, FS_FOLK);
      const mesh = [], N = 10, rings = [[-90, 0], [-45, 0], [0, 0], [0, 1], [45, 1], [90, 1]];
      const at = ([lat, end], i) => { const c = Math.cos(lat * DEG), a = i / N * 2 * Math.PI; return [c * Math.cos(a), c * Math.sin(a), Math.sin(lat * DEG), end]; };
      for (let j = 0; j + 1 < rings.length; j++) for (let i = 0; i < N; i++) {
        const a = at(rings[j], i), b = at(rings[j], i + 1), c = at(rings[j + 1], i + 1), d = at(rings[j + 1], i);
        if (j) mesh.push(...a, ...b, ...c);
        if (j + 2 < rings.length) mesh.push(...a, ...c, ...d);
      }
      R.folk = instanced(mesh, 4, [[1, 4], [2, 4], [3, 1]]);
    }
    const rigLights = (gamma) => scene.fix.list.filter((x) => x.fx.light).map((x) => {
      const at = x.tube.id * PIX * 4;
      return { at: toWorld(x.pose.lens), dir: toWorld(x.pose.dir), k: Math.tan(x.pose.half), r: clamp(+x.fx.lens || 0.05, 0.005, 1), soft: x.fx.soft ? 1 : 0, rgb: [0, 1, 2].map((c) => Math.pow(colBytes[at + c] / 255, gamma)) };
    });
    // what lights the scenery: the beams, and each strip in three parts; the brightest RIG_MOST of them
    function renderScenery(mode, gamma, air) {
      if (!R.fx.scene || isMap()) return;
      const rows = [];
      if (mode === 0) {
        rigLights(gamma).forEach((l) => rows.push([...l.at, l.r, ...l.dir, l.k, ...l.rgb, l.soft]));
        scene.tubes.forEach((t) => {
          if (t.fx && t.fx.light) return;
          window.Stage3D.thirds(t.samples, colBytes.subarray(t.id * PIX * 4, (t.id + 1) * PIX * 4), gamma).forEach((r) => rows.push([...r.at, r.long, 0, 0, 0, -1, ...r.rgb, 0]));
        });
      }
      const most = (r) => Math.max(r[8], r[9], r[10]), on = rows.filter((r) => most(r) > 0.002).sort((a, b) => most(b) - most(a)).slice(0, RIG_MOST);
      const p = R.progs.scene;
      gl.useProgram(p.p);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, R.rig); gl.uniform1i(p.u.u_rig, 0);
      if (on.length) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 3, on.length, gl.RGBA, gl.FLOAT, new Float32Array(on.flat()));
      gl.uniformMatrix4fv(p.u.u_vp, false, M.vp); gl.uniform3fv(p.u.u_eye, M.eye); gl.uniform3fv(p.u.u_fwd, M.B.f); gl.uniform1i(p.u.u_ortho, M.ortho ? 1 : 0);
      gl.uniform1i(p.u.u_many, on.length); gl.uniform1i(p.u.u_mode, mode); gl.uniform3fv(p.u.u_air, air);
      gl.bindVertexArray(R.fx.scene); gl.drawArrays(gl.TRIANGLES, 0, R.fx.sceneN);
    }
    let bones = null, onThem = null;
    function renderFolk(air, gamma, now) {
      const who = folk(), S3 = window.Stage3D, f = scene.fix;
      if (!who.length) return;
      if (!R.folk) makeFolk();
      const lights = rigLights(gamma);
      bones = S3.figures(who, reduced ? 0 : pulse.at(now / 1000), f.floor, bones);
      onThem = S3.lit(who, lights, f.floor, onThem);
      const p = R.progs.folk;
      gl.useProgram(p.p);
      gl.uniformMatrix4fv(p.u.u_vp, false, M.vp); gl.uniform3fv(p.u.u_eye, M.eye); gl.uniform3fv(p.u.u_fwd, M.B.f); gl.uniform1i(p.u.u_ortho, M.ortho ? 1 : 0);
      gl.uniform1f(p.u.u_over, 2.3 - f.floor); gl.uniform4fv(p.u.u_lit, onThem); gl.uniform3fv(p.u.u_air, air);
      gl.bindBuffer(gl.ARRAY_BUFFER, R.folk.buf); gl.bufferData(gl.ARRAY_BUFFER, bones, gl.DYNAMIC_DRAW);
      gl.bindVertexArray(R.folk.vao); gl.drawArraysInstanced(gl.TRIANGLES, 0, R.folk.n, bones.length / S3.SIZE);
    }
    function renderDecor(air) {
      const glow = S.glow * window.Stage3D.uv(room.now), f = scene.fix;
      if (!(S.glow > 0) || !shows() || Math.max(glow, ...air) < 0.0005) return;
      if (!R.decor) {
        R.progs.decor = program(VS_DECOR, FS_DECOR);
        R.decor = instanced([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1], 2, [[1, 3], [2, 3], [3, 3], [4, 2]]);
      }
      if (R.decor.of !== f) {
        const d = window.Stage3D.decor(stuff(), f.floor, f.size);
        gl.bindBuffer(gl.ARRAY_BUFFER, R.decor.buf); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW);
        R.decor.of = f; R.decor.many = d.length / 11;
      }
      const p = R.progs.decor;
      gl.useProgram(p.p);
      gl.uniformMatrix4fv(p.u.u_vp, false, M.vp); gl.uniform1f(p.u.u_glow, 2 * glow); gl.uniform3fv(p.u.u_air, air);
      gl.uniform3fv(p.u.u_eye, M.eye); gl.uniform3fv(p.u.u_fwd, M.B.f); gl.uniform1i(p.u.u_ortho, M.ortho ? 1 : 0);
      gl.bindVertexArray(R.decor.vao); gl.drawArraysInstanced(gl.TRIANGLES, 0, R.decor.n, R.decor.many);
    }

    // ---------------------------------------------------------------- render
    const MODE_ID = { lit: 0, flat: 1, structure: 2, index: 3, heat: 4 };
    function render(now) {
      const fb = R.fb, prs = R.progs;
      const mode = S.mode, lit = mode === 'lit', map = isMap();
      const gamma = S.matchLeds ? 2.2 : 1.0;
      const radius = S.thickness / 200 * (map ? 1.7 : 1);
      const emit = 3.2;
      const washOn = lit && S.wash && R.hdr;
      const air = lit && scene.fix ? room.now.map((v) => v * S.room * 2) : [0, 0, 0];      // (the rig's light in the room)
      // ceiling light map (only when the colours changed)
      if (washOn && st.washDirty) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, R.washFb);
        gl.viewport(0, 0, R.washW, R.washH);
        gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
        const p = prs.wash; gl.useProgram(p.p);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, R.colTex); gl.uniform1i(p.u.u_col, 0);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, R.posTex); gl.uniform1i(p.u.u_pos, 1);
        gl.uniform1i(p.u.u_tubes, scene.tubes.length);
        gl.uniform4fv(p.u.u_rect, scene.area);
        gl.uniform1f(p.u.u_gamma, gamma);
        gl.bindVertexArray(R.emptyVao);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        st.washDirty = false;
      }
      // scene
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb.msaa || fb.scene);
      gl.viewport(0, 0, st.W, st.H);
      gl.clearColor(0, 0, 0, 1);
      gl.depthMask(true);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
      gl.bindVertexArray(R.emptyVao);
      gl.useProgram(prs.bg.p);
      gl.uniform1i(prs.bg.u.u_bg, S.background === 'gradient' && !map ? 1 : 0);
      gl.uniform1f(prs.bg.u.u_aspect, aspect());
      gl.uniform3fv(prs.bg.u.u_air, air);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
      const washK = washOn ? 0.02 : 0;
      // beams
      if (S.beams && R.beamCount) {
        const p = prs.beam; gl.useProgram(p.p);
        gl.uniformMatrix4fv(p.u.u_vp, false, M.vp);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, R.washTex); gl.uniform1i(p.u.u_wash, 0);
        gl.uniform4fv(p.u.u_washRect, scene.area);
        gl.uniform1f(p.u.u_washK, washK);
        // lit: a solid dark beam; the diagram modes: a dim see-through fill with hairline edges
        gl.uniform1f(p.u.u_amb, lit ? 0.035 : 0.07);
        gl.uniform1f(p.u.u_fill, lit ? 1 : 0.4);
        gl.uniform1f(p.u.u_edge, lit ? 0 : 0.016);
        gl.uniform3fv(p.u.u_air, air);
        gl.bindVertexArray(R.beamVao);
        gl.drawArrays(gl.TRIANGLES, 0, R.beamCount);
      }
      // tubes
      if (R.tubeCount) {
        const p = prs.tube; gl.useProgram(p.p);
        gl.uniformMatrix4fv(p.u.u_vp, false, M.vp);
        gl.uniform1f(p.u.u_r, radius);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, R.colTex); gl.uniform1i(p.u.u_col, 0);
        gl.uniform1f(p.u.u_rows, rows);
        gl.uniform1i(p.u.u_mode, MODE_ID[mode]);
        gl.uniform3fv(p.u.u_eye, M.eye);
        gl.uniform3fv(p.u.u_fwd, M.B.f);
        gl.uniform1i(p.u.u_ortho, M.ortho ? 1 : 0);
        gl.uniform1f(p.u.u_gamma, gamma);
        gl.uniform1f(p.u.u_emit, emit);
        gl.uniform1f(p.u.u_hover, st.hover);
        gl.uniform1f(p.u.u_hoverLed, st.hoverLed);
        gl.uniform1f(p.u.u_base, map && lit ? 0.03 : 0);
        gl.bindVertexArray(R.tubeVao);
        gl.drawElements(gl.TRIANGLES, R.tubeCount, gl.UNSIGNED_INT, 0);
      }
      if (R.fx) renderFixtures(false, mode, lit, gamma, emit, air, now);
      // LED dots
      if (S.dots && R.dotCount) {
        const p = prs.dot; gl.useProgram(p.p);
        gl.uniformMatrix4fv(p.u.u_vp, false, M.vp);
        gl.uniform3fv(p.u.u_eye, M.eye);
        gl.uniform3fv(p.u.u_fwd, M.B.f);
        gl.uniform1i(p.u.u_ortho, M.ortho ? 1 : 0);
        gl.uniform1f(p.u.u_r, radius);
        gl.uniform1f(p.u.u_px, M.ortho ? st.H / (2 * M.hh) : st.H / (2 * Math.tan(cam.fov * DEG / 2)));
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, R.colTex); gl.uniform1i(p.u.u_col, 0);
        gl.uniform1f(p.u.u_rows, rows);
        gl.uniform1f(p.u.u_gamma, gamma);
        gl.uniform1f(p.u.u_emit, emit);
        gl.uniform1i(p.u.u_mode, MODE_ID[mode]);
        if (fb.msaa) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
        gl.bindVertexArray(R.dotVao);
        gl.drawArrays(gl.POINTS, 0, R.dotCount);
        gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      }
      // the ceiling: grid lines and the light it catches, added on top (never hides anything)
      if (S.grid || washOn) {
        const p = prs.grid; gl.useProgram(p.p);
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false);
        gl.uniformMatrix4fv(p.u.u_vp, false, M.vp);
        gl.uniform3fv(p.u.u_eye, M.eye);
        gl.uniform1f(p.u.u_camDist, M.ortho ? 1e3 : cam.dist);
        gl.uniform4fv(p.u.u_room, scene.room);
        gl.uniform3f(p.u.u_air, 0, 0, 0);
        gl.uniform1f(p.u.u_gridK, S.grid ? 1 : 0);
        gl.uniform1f(p.u.u_major, map ? 0.04 : lit ? 0.012 : 0.028);
        gl.uniform1f(p.u.u_minor, map ? 0.013 : lit ? 0.004 : 0.0065);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, R.washTex); gl.uniform1i(p.u.u_wash, 0);
        gl.uniform4fv(p.u.u_washRect, scene.area);
        // the ceiling only catches light seen from below
        gl.uniform1f(p.u.u_washK, washK * clamp(-M.eye[1] / 0.3, 0, 1));
        const bz = scene.beamZ;
        gl.uniform4f(p.u.u_beam, bz[0] != null ? bz[0] : -1e3, bz[1] != null ? bz[1] : -1e3, scene.beamW / 2, S.beams && bz.length ? 1 : 0);
        gl.bindVertexArray(R.gridVao);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.depthMask(true); gl.disable(gl.BLEND);
      }
      if (R.areas) renderAreas();
      if (R.fx) renderFixtures(true, mode, lit, gamma, emit, air, now);
      gl.disable(gl.DEPTH_TEST);
      if (fb.msaa) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb.msaa);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fb.scene);
        gl.blitFramebuffer(0, 0, st.W, st.H, 0, 0, st.W, st.H, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      }
      gl.bindVertexArray(R.emptyVao);
      // bloom
      const exposure = lit ? Math.pow(2, S.exposure) : 1;
      const bloomOn = lit && S.bloom > 0 && fb.mips.length > 1;
      if (bloomOn) {
        const mips = fb.mips, pd = prs.down, pu = prs.up;
        gl.useProgram(pd.p);
        gl.activeTexture(gl.TEXTURE0); gl.uniform1i(pd.u.u_src, 0);
        gl.uniform1f(pd.u.u_exposure, exposure);
        gl.uniform1f(pd.u.u_thresh, R.hdr ? 0.42 : 0.4);
        gl.uniform1f(pd.u.u_knee, 0.45);
        for (let i = 0; i < mips.length; i++) {
          const srcTex = i === 0 ? fb.sceneTex : mips[i - 1].tex;
          const sw = i === 0 ? st.W : mips[i - 1].w, sh = i === 0 ? st.H : mips[i - 1].h;
          gl.bindFramebuffer(gl.FRAMEBUFFER, mips[i].fb);
          gl.viewport(0, 0, mips[i].w, mips[i].h);
          gl.bindTexture(gl.TEXTURE_2D, srcTex);
          gl.uniform2f(pd.u.u_texel, 1 / sw, 1 / sh);
          gl.uniform1i(pd.u.u_first, i === 0 ? 1 : 0);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        gl.useProgram(pu.p);
        gl.uniform1i(pu.u.u_src, 0);
        gl.uniform1f(pu.u.u_rad, 0.9 + S.bloomRadius * 0.7);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
        gl.blendColor(0, 0, 0, 0.35 + S.bloomRadius * 0.6);
        for (let i = mips.length - 2; i >= 0; i--) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, mips[i].fb);
          gl.viewport(0, 0, mips[i].w, mips[i].h);
          gl.bindTexture(gl.TEXTURE_2D, mips[i + 1].tex);
          gl.uniform2f(pu.u.u_texel, 1 / mips[i + 1].w, 1 / mips[i + 1].h);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        gl.disable(gl.BLEND);
      }
      // composite to the screen
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, st.W, st.H);
      const pc = prs.comp; gl.useProgram(pc.p);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, fb.sceneTex); gl.uniform1i(pc.u.u_scene, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, fb.mips.length ? fb.mips[0].tex : fb.sceneTex); gl.uniform1i(pc.u.u_bloom, 1);
      gl.uniform2f(pc.u.u_btexel, fb.mips.length ? 1 / fb.mips[0].w : 0, fb.mips.length ? 1 / fb.mips[0].h : 0);
      gl.uniform1f(pc.u.u_bloomK, bloomOn ? S.bloom * 0.75 : 0);
      gl.uniform1f(pc.u.u_exposure, exposure);
      gl.uniform1i(pc.u.u_tm, lit ? 1 : 0);
      gl.uniform1f(pc.u.u_seed, (now % 1000) * 0.137);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.activeTexture(gl.TEXTURE0);
    }

    function renderAreas() {
      const p = R.progs.area, q = R.progs.edge, a = R.areas;
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false);
      gl.useProgram(p.p);
      gl.uniformMatrix4fv(p.u.u_vp, false, M.vp);
      gl.bindVertexArray(a.faces.vao); gl.drawArrays(gl.TRIANGLES, 0, a.faces.n);
      gl.useProgram(q.p);
      gl.uniformMatrix4fv(q.u.u_vp, false, M.vp); gl.uniform2f(q.u.u_size, st.W, st.H); gl.uniform1f(q.u.u_w, Math.max(1, 1.25 * st.pr));
      gl.bindVertexArray(a.edges.vao); gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, a.edges.n);
      gl.bindVertexArray(null);
      gl.depthMask(true); gl.disable(gl.BLEND);
    }

    // DMX fixtures: first their bodies, then (light) what is added on top: the floor's grid, the light where the beams
    // land, the beams in the air, and the aim's outline
    function renderFixtures(light, mode, lit, gamma, emit, glow, now) {
      const f = R.fx, prs = R.progs, selected = sel.i < 0 ? null : selTube();
      const use = (p) => {
        gl.useProgram(p.p);
        gl.uniformMatrix4fv(p.u.u_vp, false, M.vp);
        if (p.u.u_col) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, R.colTex); gl.uniform1i(p.u.u_col, 0); gl.uniform1f(p.u.u_gamma, gamma); }
        if (p.u.u_eye) gl.uniform3fv(p.u.u_eye, M.eye);
        if (p.u.u_fwd) gl.uniform3fv(p.u.u_fwd, M.B.f);
        if (p.u.u_ortho) gl.uniform1i(p.u.u_ortho, M.ortho ? 1 : 0);
        if (p.u.u_mark) gl.uniform2f(p.u.u_mark, st.hover < 0 ? -9 : st.hover, selected ? selected.id : -9);
        return p;
      };
      if (!light) {
        const p = use(prs.fix);
        gl.uniform1i(p.u.u_mode, MODE_ID[mode]); gl.uniform1f(p.u.u_emit, emit); gl.uniform3fv(p.u.u_air, glow);
        gl.bindVertexArray(f.body); gl.drawArrays(gl.TRIANGLES, 0, f.bodyN);
        renderFolk(glow, gamma, now);
        renderScenery(MODE_ID[mode], gamma, glow);
        return;
      }
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false);
      const lightFloor = lit && !isMap() && Math.max(...glow) > 0;
      if (S.grid || lightFloor) {
        const p = use(prs.grid), on = !S.grid ? 0 : isMap() ? 0.03 : lit ? 0.02 : 0.028;
        gl.uniform3fv(p.u.u_air, lightFloor ? glow : [0, 0, 0]);
        gl.uniform1f(p.u.u_camDist, M.ortho ? 1e3 : cam.dist);
        gl.uniform4fv(p.u.u_room, scene.room);
        gl.uniform1f(p.u.u_gridK, isMap() ? 0 : 1); gl.uniform1f(p.u.u_major, on); gl.uniform1f(p.u.u_minor, 0);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, R.washTex); gl.uniform1i(p.u.u_wash, 0);
        gl.uniform4fv(p.u.u_washRect, scene.area); gl.uniform1f(p.u.u_washK, 0);
        gl.uniform4f(p.u.u_beam, -1e3, -1e3, 0, 0);
        gl.bindVertexArray(f.floor); gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
      renderDecor(glow);
      if (lit && f.poolN) {
        use(prs.pool);
        gl.bindVertexArray(f.pool); gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, f.poolN);
      }
      const air = R.fb.air;
      const t = now / 1000, gas = lit && f.jet && air ? livePuffs(t).filter((p) => t >= p.on) : [], beams = f.airN && S.haze > 0;
      if (lit && air && (beams || gas.length)) {
        const main = R.fb.msaa || R.fb.scene;
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, main); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, air.depthFb);
        gl.blitFramebuffer(0, 0, st.W, st.H, 0, 0, st.W, st.H, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
        gl.bindFramebuffer(gl.FRAMEBUFFER, air.fb);
        gl.viewport(0, 0, air.w, air.h);
        gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
        gl.disable(gl.DEPTH_TEST);
        const inRoom = hasWalls(scene.fix) ? [0, 0, ...scene.fix.size] : [-1e4, -1e4, 1e4, 1e4];
        const p = beams ? use(prs.air) : use(prs.jet);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, air.depth); gl.uniform1i(p.u.u_depth, 1); gl.activeTexture(gl.TEXTURE0);
        gl.uniform2f(p.u.u_size, air.w, air.h);
        gl.uniform2f(p.u.u_proj, M.proj[10], M.proj[14]);
        gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT);
        if (beams) {
          gl.uniform1f(p.u.u_haze, 0.05 * S.haze); gl.uniform4fv(p.u.u_room, inRoom);
          gl.uniform1f(p.u.u_drift, profile().name === 'low' ? 0 : S.drift); gl.uniform1f(p.u.u_time, reduced ? 0 : t);
          gl.bindVertexArray(f.air); gl.drawArraysInstanced(gl.TRIANGLES, 0, f.coneN, f.airN);
        }
        if (gas.length) {
          const g = use(prs.jet);
          gl.uniform1i(g.u.u_depth, 1); gl.uniform4fv(g.u.u_room, inRoom); gl.uniform2f(g.u.u_size, air.w, air.h); gl.uniform2f(g.u.u_proj, M.proj[10], M.proj[14]);
          gl.uniform3fv(g.u.u_col, room.now.map((v) => 0.045 + 0.5 * v));
          gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
          gl.bindVertexArray(f.jet);
          gas.forEach((x) => {
            const since = Math.max(0, t - x.off);
            gl.uniform3f(g.u.u_cone, 0.05 + 0.22 * since, 0.12 + 0.07 * Math.min(since, 2), JET.REACH);
            gl.uniform4f(g.u.u_puff, jetReach(t - x.on), 0.8 * jetReach(since), t - x.on + (x.n % 8) * 7.3, thick(x, t));
            gl.drawArraysInstanced(gl.TRIANGLES, 0, f.coneN, f.jetN);
          });
          gl.blendFunc(gl.ONE, gl.ONE);
        }
        gl.cullFace(gl.BACK); gl.disable(gl.CULL_FACE);
        gl.bindFramebuffer(gl.FRAMEBUFFER, main);
        gl.viewport(0, 0, st.W, st.H);
        const q = prs.add.u;
        gl.useProgram(prs.add.p);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, air.depth); gl.uniform1i(q.u_depth, 1); gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, air.tex); gl.uniform1i(q.u_src, 0);
        gl.uniform2f(q.u_size, air.w, air.h); gl.uniform2f(q.u_proj, M.proj[10], M.proj[14]); gl.uniform1i(q.u_ortho, M.ortho ? 1 : 0);
        gl.bindVertexArray(R.emptyVao); gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.enable(gl.DEPTH_TEST);
      }
      const few = sel.list.length <= 24;               // (the outlines of hundreds would hide the light itself)
      if (f.aimN && (!lit || selected || (few && sel.list.length) || st.hover >= 0)) {
        const p = use(prs.aim);
        gl.uniform1i(p.u.u_all, !lit ? 1 : few ? 0 : -1);
        gl.bindVertexArray(f.aim); gl.drawArrays(gl.LINES, 0, f.aimN);
      }
      gl.depthMask(true); gl.disable(gl.BLEND);
    }

    // ---------------------------------------------------------------- overlay: labels, gizmo, scale, tooltip
    const labelPool = new Map();
    function labelsWanted() {
      const out = [];
      const mode = S.mode, map = isMap();
      // priority: tube names first, then the metre axis, then LED ticks (dropped first when crowded)
      if (mode === 'structure' || mode === 'index' || map) {
        // (a room with fixtures and many strips: a device's strips share one name, but for LED numbers, where each needs its own)
        const share = scene.fix && scene.tubes.length > 24 && mode !== 'index', had = new Set();
        scene.tubes.forEach((t) => {
          const one = share && !t.fx && t.label !== t.name;
          if (one && had.has(t.name)) return;
          had.add(t.name);
          out.push({ key: 'n' + t.id, text: one ? t.name : t.label, cls: 'v3d-label v3d-label-name', p: t.labelAt, name: true });
        });
      }
      if (map) {
        const [x0, z0, x1, z1] = scene.room;
        for (let x = Math.ceil(x0); x <= Math.floor(x1); x++) out.push({ key: 'mx' + x, text: x + ' m', cls: 'v3d-label v3d-label-axis', p: [x, 0, z0 - 0.28] });
        for (let z = Math.ceil(z0); z <= Math.floor(z1 + 0.05); z++) out.push({ key: 'mz' + z, text: z + ' m', cls: 'v3d-label v3d-label-axis', p: [x0 - 0.3, 0, z] });
      }
      if (mode === 'index') {
        scene.tubes.forEach((t) => {
          if (t.fx) return;                            // (one light: its name says it)
          for (let i = 0; i < t.n; i += 100) out.push({ key: 'i' + t.id + '_' + i, text: String(i), cls: 'v3d-label v3d-label-tick' + (i ? '' : ' v3d-label-start'), p: [t.led[i * 3], t.led[i * 3 + 1], t.led[i * 3 + 2]] });
        });
      }
      return out;
    }
    // name label candidates: [leader length px, horizontal anchor (0 = text starts at the point, 1 = ends)]
    const NAME_SPOTS = [[12, 0], [12, 1], [30, 0], [30, 1], [48, 0], [48, 1], [66, 0], [66, 1]];
    function updateLabels() {
      const want = labelsWanted(), seen = new Set(), placed = [];
      const W = st.cssW, H = st.cssH, M2 = 3;
      const free = (x, y, w, h) => {
        if (x < 2 || y < 2 || x + w > W - 2 || y + h > H - 2) return false;
        for (const r of placed) if (x < r[2] + M2 && x + w > r[0] - M2 && y < r[3] + M2 && y + h > r[1] - M2) return false;
        return true;
      };
      // the toolbar and the HUD are taken
      if (scene.fix && compact) placed.push([0, 0, W, 46]);
      placed.push([0, 0, (st.barL || 240) + 12, 46], [W - (st.barR || 190) - 12, 0, W, 46], [0, H - 64, compact ? 70 : 160, H]);
      for (const w of want) {
        let el = labelPool.get(w.key);
        if (!el) { el = document.createElement('span'); labelPool.set(w.key, el); labelsEl.appendChild(el); }
        if (el.className !== w.cls) { el.className = w.cls; el._w = 0; }
        if (el.textContent !== w.text) { el.textContent = w.text; el._w = 0; }
        seen.add(w.key);
        const q = project(w.p);
        if (!q || q[0] < -60 || q[0] > W + 60 || q[1] < -20 || q[1] > H + 20) { el.style.display = 'none'; continue; }
        if (el.style.display === 'none') el.style.display = '';
        if (!el._w) { el._w = el.offsetWidth || 40; el._h = el.offsetHeight || 12; }
        const lw = el._w, lh = el._h;
        let pos = null;
        if (w.name) {
          // try the last spot first (no jumping while the camera moves), then the rest in order
          const order = el._spot != null ? [el._spot].concat(NAME_SPOTS.map((_, i) => i).filter((i) => i !== el._spot)) : NAME_SPOTS.map((_, i) => i);
          for (const i of order) {
            const [lead, side] = NAME_SPOTS[i];
            const x = side ? q[0] - lw + 5 : q[0] - 5, y = q[1] - lead - lh;
            if (free(x, y, lw, lh)) { pos = [x, y, lead, side, i]; break; }
          }
          if (pos) {
            el._spot = pos[4];
            el.style.setProperty('--lead', pos[2] + 'px');
            el.classList.toggle('v3d-label-r', !!pos[3]);
          }
        } else {
          const tick = w.cls.indexOf('tick') >= 0;
          const x = tick ? q[0] + 7 : q[0] - lw / 2, y = tick ? q[1] + 5 : q[1] - lh / 2;
          if (free(x, y, lw, lh)) pos = [x, y];
        }
        if (!pos) { el.style.visibility = 'hidden'; continue; }
        el.style.visibility = '';
        placed.push([pos[0], pos[1], pos[0] + lw, pos[1] + lh]);
        el.style.transform = `translate(${pos[0].toFixed(1)}px, ${pos[1].toFixed(1)}px)`;
      }
      for (const [k, el] of labelPool) if (!seen.has(k)) { el.remove(); labelPool.delete(k); }
    }
    // ---------------------------------------------------------------- people (the Person node's input)
    // setPeople([{slot, x, y, tx?, ty?, present, here, walker}]) in layout metres draws a handle on the floor
    // under each person, with a line up to the ceiling. opts.onPersonDrag(slot, x, y, phase), phase 'start' |
    // 'move' | 'end' | 'remove', lets the page move them (the studio's simulated people); without it they
    // only show. Dragging slides along the floor under the cursor; arrows nudge 10 cm (Shift: 50 cm).
    const peopleEl = Q('.v3d-people'), peopleSvg = Q('.v3d-people-svg');
    const personPool = new Map();
    const onPersonDrag = typeof opts.onPersonDrag === 'function' ? opts.onPersonDrag : null;
    let people = [], personDrag = null;
    function inv4(m) {
      const a = m, o = new Float64Array(16);
      o[0] = a[5] * a[10] * a[15] - a[5] * a[11] * a[14] - a[9] * a[6] * a[15] + a[9] * a[7] * a[14] + a[13] * a[6] * a[11] - a[13] * a[7] * a[10];
      o[4] = -a[4] * a[10] * a[15] + a[4] * a[11] * a[14] + a[8] * a[6] * a[15] - a[8] * a[7] * a[14] - a[12] * a[6] * a[11] + a[12] * a[7] * a[10];
      o[8] = a[4] * a[9] * a[15] - a[4] * a[11] * a[13] - a[8] * a[5] * a[15] + a[8] * a[7] * a[13] + a[12] * a[5] * a[11] - a[12] * a[7] * a[9];
      o[12] = -a[4] * a[9] * a[14] + a[4] * a[10] * a[13] + a[8] * a[5] * a[14] - a[8] * a[6] * a[13] - a[12] * a[5] * a[10] + a[12] * a[6] * a[9];
      o[1] = -a[1] * a[10] * a[15] + a[1] * a[11] * a[14] + a[9] * a[2] * a[15] - a[9] * a[3] * a[14] - a[13] * a[2] * a[11] + a[13] * a[3] * a[10];
      o[5] = a[0] * a[10] * a[15] - a[0] * a[11] * a[14] - a[8] * a[2] * a[15] + a[8] * a[3] * a[14] + a[12] * a[2] * a[11] - a[12] * a[3] * a[10];
      o[9] = -a[0] * a[9] * a[15] + a[0] * a[11] * a[13] + a[8] * a[1] * a[15] - a[8] * a[3] * a[13] - a[12] * a[1] * a[11] + a[12] * a[3] * a[9];
      o[13] = a[0] * a[9] * a[14] - a[0] * a[10] * a[13] - a[8] * a[1] * a[14] + a[8] * a[2] * a[13] + a[12] * a[1] * a[10] - a[12] * a[2] * a[9];
      o[2] = a[1] * a[6] * a[15] - a[1] * a[7] * a[14] - a[5] * a[2] * a[15] + a[5] * a[3] * a[14] + a[13] * a[2] * a[7] - a[13] * a[3] * a[6];
      o[6] = -a[0] * a[6] * a[15] + a[0] * a[7] * a[14] + a[4] * a[2] * a[15] - a[4] * a[3] * a[14] - a[12] * a[2] * a[7] + a[12] * a[3] * a[6];
      o[10] = a[0] * a[5] * a[15] - a[0] * a[7] * a[13] - a[4] * a[1] * a[15] + a[4] * a[3] * a[13] + a[12] * a[1] * a[7] - a[12] * a[3] * a[5];
      o[14] = -a[0] * a[5] * a[14] + a[0] * a[6] * a[13] + a[4] * a[1] * a[14] - a[4] * a[2] * a[13] - a[12] * a[1] * a[6] + a[12] * a[2] * a[5];
      o[3] = -a[1] * a[6] * a[11] + a[1] * a[7] * a[10] + a[5] * a[2] * a[11] - a[5] * a[3] * a[10] - a[9] * a[2] * a[7] + a[9] * a[3] * a[6];
      o[7] = a[0] * a[6] * a[11] - a[0] * a[7] * a[10] - a[4] * a[2] * a[11] + a[4] * a[3] * a[10] + a[8] * a[2] * a[7] - a[8] * a[3] * a[6];
      o[11] = -a[0] * a[5] * a[11] + a[0] * a[7] * a[9] + a[4] * a[1] * a[11] - a[4] * a[3] * a[9] - a[8] * a[1] * a[7] + a[8] * a[3] * a[5];
      o[15] = a[0] * a[5] * a[10] - a[0] * a[6] * a[9] - a[4] * a[1] * a[10] + a[4] * a[2] * a[9] + a[8] * a[1] * a[6] - a[8] * a[2] * a[5];
      const det = a[0] * o[0] + a[1] * o[4] + a[2] * o[8] + a[3] * o[12];
      if (!det || !isFinite(det)) return null;
      for (let i = 0; i < 16; i++) o[i] /= det;
      return o;
    }
    // css pixel -> the floor point under it, as layout metres [x, y] (null if the ray misses the floor)
    function floorAt(px, py) {
      const inv = inv4(M.vp);
      if (!inv) return null;
      const nx = px / st.cssW * 2 - 1, ny = 1 - py / st.cssH * 2;
      const un = (z) => {
        const w = inv[3] * nx + inv[7] * ny + inv[11] * z + inv[15];
        return [(inv[0] * nx + inv[4] * ny + inv[8] * z + inv[12]) / w, (inv[1] * nx + inv[5] * ny + inv[9] * z + inv[13]) / w,
          (inv[2] * nx + inv[6] * ny + inv[10] * z + inv[14]) / w];
      };
      const a = un(-1), b = un(1), dy = b[1] - a[1];
      if (Math.abs(dy) < 1e-9) return null;
      const t = (floorY() - a[1]) / dy;
      if (!(t >= 0) || !isFinite(t)) return null;
      return [a[0] + (b[0] - a[0]) * t, a[2] + (b[2] - a[2]) * t];
    }
    const shown = (p) => (personDrag && personDrag.slot === p.slot ? [personDrag.x, personDrag.y]
      : [isFinite(p.tx) ? p.tx : p.x, isFinite(p.ty) ? p.ty : p.y]);
    function setPeople(list) {
      people = (Array.isArray(list) ? list : []).filter((p) => p && Number.isInteger(p.slot) && isFinite(p.x) && isFinite(p.y))
        .map((p) => ({ slot: p.slot, x: +p.x, y: +p.y, tx: +p.tx, ty: +p.ty, present: isFinite(p.present) ? +p.present : 1,
          here: p.here !== false, walker: !!p.walker, sensor: !!p.src && p.src !== 'sim' }));
      updatePeople();
    }
    function updatePeople() {
      const seen = new Set();
      let svgOut = '';
      for (const p of people) {
        seen.add(p.slot);
        let el = personPool.get(p.slot);
        if (!el) {
          el = document.createElement('button');
          el.type = 'button';
          el.className = 'v3d-person';
          el.dataset.slot = String(p.slot);
          el.textContent = String(p.slot + 1);
          bindPerson(el);
          personPool.set(p.slot, el);
          peopleEl.appendChild(el);
        }
        const [x, y] = shown(p);
        const label = str(p.sensor ? 'person_sensor' : p.walker ? 'person_walker' : onPersonDrag ? 'person_drag' : 'person', { n: p.slot + 1 });
        if (el.title !== label) { el.title = label; el.setAttribute('aria-label', label); }
        el.classList.toggle('is-walker', p.walker);
        el.classList.toggle('is-leaving', !p.here);
        el.classList.toggle('is-static', !onPersonDrag || p.sensor);
        el.classList.toggle('is-sensor', p.sensor);
        el.style.opacity = (0.3 + 0.7 * clamp(p.present, 0, 1)).toFixed(2);
        const fl = project([x, floorY(), y]), ce = project([x, 0, y]);
        if (!fl || fl[0] < -40 || fl[0] > st.cssW + 40 || fl[1] < -40 || fl[1] > st.cssH + 40) { el.style.display = 'none'; continue; }
        el.style.display = '';
        el.style.transform = `translate(${fl[0].toFixed(1)}px, ${fl[1].toFixed(1)}px)`;
        if (ce && Math.hypot(ce[0] - fl[0], ce[1] - fl[1]) > 6) {
          svgOut += `<line x1="${fl[0].toFixed(1)}" y1="${fl[1].toFixed(1)}" x2="${ce[0].toFixed(1)}" y2="${ce[1].toFixed(1)}" opacity="${el.style.opacity}"/>`
            + `<circle cx="${ce[0].toFixed(1)}" cy="${ce[1].toFixed(1)}" r="5" opacity="${el.style.opacity}"/>`;
        }
      }
      peopleSvg.innerHTML = svgOut;
      for (const [k, el] of personPool) if (!seen.has(k)) { el.remove(); personPool.delete(k); }
    }
    function bindPerson(el) {
      const slotOf = () => +el.dataset.slot;
      const find = () => people.find((q) => q.slot === slotOf());
      el.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        if (!onPersonDrag || e.button !== 0) return;
        const p = find();
        if (!p || p.sensor) return;                  // a real person: where the sensor sees them
        e.preventDefault();
        el.focus({ preventScroll: true });
        try { el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        const r = canvas.getBoundingClientRect(), [x, y] = shown(p), hit = floorAt(e.clientX - r.left, e.clientY - r.top);
        personDrag = { slot: p.slot, id: e.pointerId, x, y, off: hit ? [x - hit[0], y - hit[1]] : [0, 0] };
        el.classList.add('is-dragging');
        onPersonDrag(p.slot, x, y, 'start');
      });
      el.addEventListener('pointermove', (e) => {
        if (!personDrag || e.pointerId !== personDrag.id) return;
        const r = canvas.getBoundingClientRect(), hit = floorAt(e.clientX - r.left, e.clientY - r.top);
        if (!hit) return;
        personDrag.x = hit[0] + personDrag.off[0];
        personDrag.y = hit[1] + personDrag.off[1];
        updatePeople();
        onPersonDrag(personDrag.slot, personDrag.x, personDrag.y, 'move');
      });
      const end = (e) => {
        if (!personDrag || e.pointerId !== personDrag.id) return;
        const d = personDrag;
        personDrag = null;
        el.classList.remove('is-dragging');
        const p = people.find((q) => q.slot === d.slot);
        if (p) { p.tx = d.x; p.ty = d.y; }              // stays where it was dropped until the next setPeople
        updatePeople();
        onPersonDrag(d.slot, d.x, d.y, 'end');
      };
      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
      el.addEventListener('lostpointercapture', end);
      el.addEventListener('dblclick', (e) => e.stopPropagation());
      el.addEventListener('keydown', (e) => {
        if (!onPersonDrag) return;
        const p = find();
        if (!p || p.sensor) return;
        const [x, y] = shown(p);
        if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault(); e.stopPropagation();
          onPersonDrag(p.slot, x, y, 'remove');
          return;
        }
        const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        if (!dir) return;
        e.preventDefault(); e.stopPropagation();
        // move the way the arrow points on screen: the screen motion of 1 m along layout x and y, inverted
        const fy = floorY(), o = project([x, fy, y]), ax = project([x + 1, fy, y]), ay = project([x, fy, y + 1]);
        let dx = dir[0], dy = dir[1];
        if (o && ax && ay) {
          const a = ax[0] - o[0], b = ay[0] - o[0], c = ax[1] - o[1], d = ay[1] - o[1], det = a * d - b * c;
          if (Math.abs(det) > 1e-6) { dx = (d * dir[0] - b * dir[1]) / det; dy = (-c * dir[0] + a * dir[1]) / det; }
        }
        const l = Math.hypot(dx, dy) || 1, s = e.shiftKey ? 0.5 : 0.1;
        p.tx = x + dx / l * s; p.ty = y + dy / l * s;
        updatePeople();
        onPersonDrag(p.slot, p.tx, p.ty, 'end');
      });
    }

    // ---------------------------------------------------------------- moving a tube (Setup > Mapping, see the top)
    const editEl = document.createElement('div');
    editEl.className = 'v3d-edit';
    editEl.innerHTML = '<svg class="v3d-edit-svg" aria-hidden="true"><path class="v3d-marks"/><g class="v3d-aim"></g><path class="v3d-lasso"/><polyline class="v3d-edit-line"/><g class="v3d-edit-arrows"></g></svg>';
    root.insertBefore(editEl, tipEl);
    const editLine = editEl.querySelector('.v3d-edit-line'), editArrows = editEl.querySelector('.v3d-edit-arrows');
    // what can be done while moving is possible: a short visible line, and the keys in full for screen readers
    const editHint = document.createElement('p');
    editHint.className = 'v3d-edit-hint';
    editHint.id = 'v3dEditHint' + Math.random().toString(36).slice(2, 8);
    editHint.hidden = true;
    editHint.innerHTML = '<span class="v3d-edit-hint-t" aria-hidden="true"></span><span class="sr-only v3d-edit-hint-k"></span>';
    editHint.lastChild.id = editHint.id + 'k';           // (described by the long text only)
    root.insertBefore(editHint, editEl);                // before the arrows: a handle near the top draws over it
    function syncEditHint() {
      const h = editor && typeof editor.hint === 'function' ? editor.hint() : null;
      const short = h ? h.short || '' : '', keys = h ? h.keys || '' : '';
      if (editHint.firstChild.dataset.t !== short) {     // each part between "·" stays on one line: it breaks at the dot
        editHint.firstChild.dataset.t = short;
        editHint.firstChild.replaceChildren(...short.split(' · ').flatMap((part, i) => {
          const sp = document.createElement('span'); sp.className = 'v3d-edit-hint-part'; sp.textContent = part;
          return i ? [document.createTextNode(' · '), sp] : [sp];
        }));
      }
      if (editHint.lastChild.textContent !== keys) editHint.lastChild.textContent = keys;
      editHint.hidden = !short;
      if (short) root.setAttribute('aria-describedby', editHint.lastChild.id); else root.removeAttribute('aria-describedby');
    }
    // layout x, y and z (z runs down) in world space
    const EDIT_AXES = [['x', [1, 0, 0], [1, 0, 0]], ['y', [0, 0, 1], [0, 1, 0]], ['z', [0, -1, 0], [0, 0, 1]]];
    let editor = null, sel = { i: -1, movable: false, list: [] }, axisDrag = null;
    const selTube = () => (sel.i < 0 ? null : scene.tubes.find((t) => t.src === sel.i) || null);
    function tubeCentre(t) {
      if (t.at) return t.at.slice();                  // a fixture is moved by where it is mounted
      const s = t.samples, k = s.length / 4, c = [0, 0, 0];
      for (let i = 0; i < k; i++) { c[0] += s[i * 4] / k; c[1] += s[i * 4 + 1] / k; c[2] += s[i * 4 + 2] / k; }
      return c;
    }
    function rayAt(px, py) {                          // css pixel -> {o, d} in world space
      const inv = inv4(M.vp);
      if (!inv) return null;
      const nx = px / st.cssW * 2 - 1, ny = 1 - py / st.cssH * 2;
      const un = (z) => {
        const w = inv[3] * nx + inv[7] * ny + inv[11] * z + inv[15];
        return [(inv[0] * nx + inv[4] * ny + inv[8] * z + inv[12]) / w, (inv[1] * nx + inv[5] * ny + inv[9] * z + inv[13]) / w,
          (inv[2] * nx + inv[6] * ny + inv[10] * z + inv[14]) / w];
      };
      const a = un(-1), b = un(1);
      return { o: a, d: norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]) };
    }
    function axisParam(c, a, px, py) {                // where along the line c + s·a the ray under the pixel passes closest
      const r = rayAt(px, py);
      if (!r) return null;
      const w0 = [c[0] - r.o[0], c[1] - r.o[1], c[2] - r.o[2]];
      const b = dot(a, r.d), den = 1 - b * b;
      if (den < 1e-4) return null;                    // the axis points at the camera
      return (b * dot(r.d, w0) - dot(a, w0)) / den;
    }
    function updateEdit() {
      syncEditHint();
      const t = selTube();
      if (!t) { editLine.setAttribute('points', ''); editArrows.innerHTML = ''; return; }
      const s = t.samples, k = s.length / 4, pts = [];
      for (let i = 0; i < k; i += 2) { const q = project([s[i * 4], s[i * 4 + 1], s[i * 4 + 2]]); if (q) pts.push(q[0].toFixed(1) + ',' + q[1].toFixed(1)); }
      editLine.setAttribute('points', pts.join(' '));
      if (!sel.movable || !editor) { editArrows.innerHTML = ''; return; }
      const c = axisDrag ? axisDrag.c : tubeCentre(t), cp = project(c);
      if (!cp) { editArrows.innerHTML = ''; return; }
      const L = st.cssW < 420 ? 44 : 62;
      let out = '';
      for (const [n, w] of EDIT_AXES) {
        {
          const q = project([c[0] + w[0] * 0.2, c[1] + w[1] * 0.2, c[2] + w[2] * 0.2]);
          if (!q) continue;
          let dx = q[0] - cp[0], dy = q[1] - cp[1];
          const l = Math.hypot(dx, dy);
          if (l < 3) continue;                        // seen end on: no handle along it
          dx /= l; dy /= l;
          const ex = cp[0] + dx * L, ey = cp[1] + dy * L, hx = -dy * 6, hy = dx * 6;
          const on = axisDrag && axisDrag.n === n ? ' is-on' : '';
          out += `<g class="v3d-edit-arrow v3d-edit-${n}${on}" data-axis="${n}">`
            + `<line class="v3d-edit-hit" x1="${cp[0].toFixed(1)}" y1="${cp[1].toFixed(1)}" x2="${(ex + dx * 10).toFixed(1)}" y2="${(ey + dy * 10).toFixed(1)}"/>`
            + `<line x1="${(cp[0] + dx * 9).toFixed(1)}" y1="${(cp[1] + dy * 9).toFixed(1)}" x2="${ex.toFixed(1)}" y2="${ey.toFixed(1)}"/>`
            + `<path d="M${(ex + dx * 12).toFixed(1)},${(ey + dy * 12).toFixed(1)} L${(ex + hx).toFixed(1)},${(ey + hy).toFixed(1)} L${(ex - hx).toFixed(1)},${(ey - hy).toFixed(1)} Z"/>`
            + `<text x="${(ex + dx * 24).toFixed(1)}" y="${(ey + dy * 24 + 4).toFixed(1)}">${n}</text></g>`;
        }
      }
      editArrows.innerHTML = out + `<circle class="v3d-edit-c" cx="${cp[0].toFixed(1)}" cy="${cp[1].toFixed(1)}" r="4"/>`;
    }
    editArrows.addEventListener('pointerdown', (e) => {
      const g = e.target.closest && e.target.closest('[data-axis]');
      if (!g || !editor || e.button !== 0) return;
      const t = selTube();
      if (!t) return;
      e.preventDefault(); e.stopPropagation();
      root.focus({ preventScroll: true });
      const n = g.dataset.axis, ax = EDIT_AXES.find((a) => a[0] === n);
      const c = tubeCentre(t), [px, py] = local(e);
      const s0 = axisParam(c, ax[1], px, py);
      if (s0 == null) return;
      if (editor.move([0, 0, 0], 'start', { shift: e.shiftKey, alt: e.altKey }) === false) return;
      try { editArrows.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      axisDrag = { n, ax, c, s0, id: e.pointerId };
      touched(); st.dirty = true; wake();
    });
    editArrows.addEventListener('pointermove', (e) => {
      if (!axisDrag || e.pointerId !== axisDrag.id) return;
      const [px, py] = local(e), sNow = axisParam(axisDrag.c, axisDrag.ax[1], px, py);
      if (sNow == null) return;
      const v = clamp(sNow - axisDrag.s0, -5, 5), r = axisDrag.ax[2];
      editor.move([r[0] * v, r[1] * v, r[2] * v], 'move', { shift: e.shiftKey, alt: e.altKey });
    });
    const endAxis = (e) => {
      if (!axisDrag || e.pointerId !== axisDrag.id) return;
      axisDrag = null;
      if (editor) editor.move([0, 0, 0], 'end', {});
      st.dirty = true; wake();
    };
    editArrows.addEventListener('pointerup', endAxis);
    editArrows.addEventListener('pointercancel', endAxis);
    editArrows.addEventListener('lostpointercapture', endAxis);
    function setEditor(ed) {
      if (axisDrag && editor) editor.move([0, 0, 0], 'end', {});
      axisDrag = null;
      editor = ed && typeof ed.move === 'function' ? ed : null;
      root.classList.toggle('v3d-editing', !!editor);
      if (!editor) { sel = { i: -1, movable: false, list: [] }; markTubes(); }
      syncEditHint();
      st.dirty = true; wake();
    }
    function markTubes() {
      const on = new Set(sel.list);
      scene.tubes.forEach((t) => { marks[t.id] = on.has(t.src) ? 1 : 0; });
      st.colourMoving = true;                          // (the marks go with the colours)
    }
    function setSelection(i, movable) {
      if (Array.isArray(i)) {
        if (sel.i < 0 && i.length === sel.list.length && i.every((v, k) => v === sel.list[k])) return;
        sel = { i: -1, movable: false, list: i.filter(Number.isInteger) };
        markTubes(); syncEditHint();
        st.dirty = true; wake();
        return;
      }
      const next = { i: Number.isInteger(i) ? i : -1, movable: !!movable, list: [] };
      if (sel.list.length) { sel = Object.assign({}, sel, { list: [] }); markTubes(); st.dirty = true; wake(); }
      syncEditHint();
      if (next.i === sel.i && next.movable === sel.movable) return;
      sel = next;
      st.dirty = true; wake();
    }
    // ---------------------------------------------------------------- picking for a page: clicks, a lasso, a place on a plane
    const marksEl = editEl.querySelector('.v3d-marks'), aimEl = editEl.querySelector('.v3d-aim'), lassoEl = editEl.querySelector('.v3d-lasso');
    const P = { mode: 'off', lasso: false, z: 0, aim: null };
    let marksD = '', aimD = '';
    const at1 = (q) => q[0].toFixed(1) + ',' + q[1].toFixed(1);
    function updateMarks() {
      // the strips' own outlines (a fixture's body is marked by its shader), at most some 4000 points in all
      const on = sel.list.length ? scene.tubes.filter((t) => marks[t.id] && !t.fx) : [];
      const step = Math.max(2, Math.ceil(on.reduce((n, t) => n + t.samples.length / 4, 0) / 4000)), d = [];
      on.forEach((t) => {
        const s = t.samples, k = s.length / 4;
        let pen = 'M';
        for (let i = 0; i < k; i = i < k - 1 ? Math.min(k - 1, i + step) : k) {
          const q = project([s[i * 4], s[i * 4 + 1], s[i * 4 + 2]]);
          if (q) { d.push(pen + at1(q)); pen = 'L'; } else pen = 'M';
        }
      });
      const m = d.join('');
      if (m !== marksD) marksEl.setAttribute('d', marksD = m);
      let a = '';
      if (P.path) {
        let d = '', on = false;
        for (const p of P.path) { const q = project(toWorld(p)); if (q) d += (on ? 'L' : 'M') + at1(q); on = !!q; }
        if (d) a += `<path class="v3d-aim-path" d="${d}"/>`;
      }
      if (P.aim) {
        const q = project(toWorld(P.aim)), low = scene.fix ? scene.fix.floor : roomHeight, f = P.aim[2] < low - 0.02 ? project(toWorld([P.aim[0], P.aim[1], low])) : null;
        if (f && q) a += `<line class="v3d-aim-stem" x1="${q[0].toFixed(1)}" y1="${q[1].toFixed(1)}" x2="${f[0].toFixed(1)}" y2="${f[1].toFixed(1)}"/><circle class="v3d-aim-foot" cx="${f[0].toFixed(1)}" cy="${f[1].toFixed(1)}" r="3"/>`;
        if (q) a += `<path d="M${at1([q[0] - 15, q[1]])}h9m12,0h9M${at1([q[0], q[1] - 15])}v9m0,12v9"/><circle cx="${q[0].toFixed(1)}" cy="${q[1].toFixed(1)}" r="9"/>`;
      }
      if (a !== aimD) aimEl.innerHTML = aimD = a;
    }
    const cursorNow = () => (P.mode === 'point' || (P.mode === 'select' && P.lasso) ? 'crosshair' : st.hover >= 0 ? 'pointer' : '');
    function placeAt(p) {                              // css pixel -> [x, y] on the plane P.z below the ceiling, or null
      const r = rayAt(p[0], p[1]);
      if (!r || Math.abs(r.d[1]) < 1e-4) return null;
      const s = (-P.z - r.o[1]) / r.d[1];
      if (!(s > 0)) return null;
      return [clamp(r.o[0] + r.d[0] * s, -100, 100), clamp(r.o[2] + r.d[2] * s, -100, 100)];
    }
    function tellPoint(p, done) {
      const q = p && placeAt(p);
      if (q) drag.at = q;
      if (drag.at && (q || done) && typeof view.onPoint === 'function') view.onPoint(drag.at.slice(), done);
    }
    function inLasso(poly) {                           // the layout indexes of what has any of itself inside
      const inside = (x, y) => {
        let c = false;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
          const a = poly[i], b = poly[j];
          if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
        }
        return c;
      };
      return scene.tubes.filter((t) => {
        const s = t.samples, k = s.length / 4;
        for (let i = 0; i < k; i++) { const q = project([s[i * 4], s[i * 4 + 1], s[i * 4 + 2]]); if (q && inside(q[0], q[1])) return true; }
        return false;
      }).map((t) => t.src);
    }
    const adds = (e) => !!(e.shiftKey || e.ctrlKey || e.metaKey);
    function endLasso() { lassoEl.setAttribute('d', ''); }
    // what a press on the view starts for the page: 'point', 'lasso' or null (the camera's own)
    function pickKind(e) {
      if (e.button !== 0 || e.altKey) return null;
      if (P.mode === 'point') return e.shiftKey ? null : 'point';
      return P.mode === 'select' && (P.lasso || e.shiftKey) ? 'lasso' : null;
    }
    // a drag ends (cancel: not by letting go)
    function endPick(e, cancel) {
      if (!drag) return;
      if (drag.kind === 'point') { tellPoint(cancel ? null : local(e), true); return; }
      if (P.mode === 'off' || typeof view.onPick !== 'function') { endLasso(); return; }
      const lasso = drag.kind === 'lasso' && drag.moved >= 5;
      endLasso();
      if (cancel || drag.dropped) return;
      if (lasso) view.onPick({ hits: inLasso(drag.path), add: adds(e), lasso: true });
      else if (P.mode === 'select' && drag.moved < 5 && drag.first === 0) {
        const p = local(e), hit = pick(p[0], p[1]);
        view.onPick({ hits: hit ? [hit.tube.src] : [], add: adds(e), lasso: false });
      }
    }
    function setPicking(mode) {
      if (drag && mode !== P.mode) endPick(null, true);
      P.mode = mode === 'select' || mode === 'point' ? mode : 'off';
      canvas.style.cursor = cursorNow();
    }
    function setLasso(on) { P.lasso = !!on; canvas.style.cursor = cursorNow(); }
    function setPointHeight(z) { P.z = isFinite(z) ? +z : 0; }
    const isPoint = (p) => Array.isArray(p) && p.length === 3 && p.every((v) => isFinite(v));
    function setAim(p, path) { P.path = Array.isArray(path) && path.length > 1 && path.every(isPoint) ? path.map((q) => q.map(Number)) : null; P.aim = Array.isArray(p) && p.length === 3 && p.every((v) => isFinite(v)) ? p.map(Number) : null; st.dirty = true; wake(); }

    // keys with a movable selection: the arrow's direction on screen -> the nearest layout axis (x or y)
    function editKey(e) {
      const k = e.key;
      if (!editor || !sel.movable || !selTube()) return false;
      if (k === '[' || k === ']' || k === '{' || k === '}') {
        if (e.metaKey || e.ctrlKey !== e.altKey) return false;            // (AltGr is Ctrl+Alt)
        editor.turn(k === ']' || k === '}' ? 1 : -1, e.shiftKey || k === '{' || k === '}');
        return true;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return false;
      if (k === 'PageUp' || k === 'PageDown') { editor.nudge([0, 0, k === 'PageUp' ? -1 : 1], e.shiftKey); return true; }
      const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[k];
      if (!dir) return false;
      const c = tubeCentre(selTube()), o = project(c);
      const sx = o && project([c[0] + 1, c[1], c[2]]), sy = o && project([c[0], c[1], c[2] + 1]);
      const vx = sx ? [sx[0] - o[0], sx[1] - o[1]] : [1, 0], vy = sy ? [sy[0] - o[0], sy[1] - o[1]] : [0, 1];
      const lx = Math.hypot(vx[0], vx[1]), ly = Math.hypot(vy[0], vy[1]);
      const fx = lx > 1 ? (dir[0] * vx[0] + dir[1] * vx[1]) / lx : 0, fy = ly > 1 ? (dir[0] * vy[0] + dir[1] * vy[1]) / ly : 0;
      let d;
      if (Math.max(Math.abs(fx), Math.abs(fy)) > 0.3) d = Math.abs(fx) >= Math.abs(fy) ? [Math.sign(fx), 0, 0] : [0, Math.sign(fy), 0];
      else d = dir[0] ? [dir[0], 0, 0] : [0, (c[2] > M.eye[2] ? 1 : -1) * -dir[1], 0];   // seen from the side: up = away
      editor.nudge(d, e.shiftKey);
      return true;
    }

    function updateOverlay() {
      updateLabels();
      updatePeople();
      updateMarks();
      updateEdit();
      // axis gizmo: layout x (along the beams), y (between them), z (down)
      const B = M.B;
      const axes = [['x', [1, 0, 0], 'v3d-ax-x'], ['y', [0, 0, 1], 'v3d-ax-y'], ['z', [0, -1, 0], 'v3d-ax-z']]
        .map(([n, d, c]) => ({ n, c, x: dot(d, B.r) * 19, y: -dot(d, B.u) * 19, z: dot(d, B.f) }))
        .sort((a, b) => b.z - a.z);
      gizmo.innerHTML = axes.map((a) => `<g class="${a.c}" opacity="${a.z > 0.35 ? 0.45 : 1}"><line x1="0" y1="0" x2="${a.x.toFixed(1)}" y2="${a.y.toFixed(1)}"/><text x="${(a.x * 1.32).toFixed(1)}" y="${(a.y * 1.32 + 3).toFixed(1)}">${a.n}</text></g>`).join('') + '<circle r="1.6"/>';
      // scale bar at the orbit centre
      const tgt = [cam.tx, cam.ty, cam.tz];
      const ppm = pxPerMetre(M.ortho ? 1 : cam.dist);
      const nice = [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10];
      let L = nice[0];
      for (const n of nice) { if (n * ppm <= 96) L = n; }
      scaleBar.style.width = Math.round(L * ppm) + 'px';
      scaleT.textContent = L >= 1 ? L + ' m' : Math.round(L * 100) + ' cm';
      void tgt;
    }
    function showTip() {
      if (st.hover < 0 || !st.hoverXY) { tipEl.hidden = true; return; }
      const t = scene.tubes[st.hover];
      tipEl.firstChild.textContent = t.label;
      const deg = (v) => (v == null ? str('aim_none') : Math.round(v) + '°');
      const b = t.fx && t.fx.light !== false ? (Math.round(t.fx.beam * 10) / 10) + '°' : str('aim_none');
      tipEl.lastChild.textContent = t.fx ? str(t.fx.pan == null && t.fx.tilt == null ? 'aim_b' : 'aim', { p: deg(t.fx.pan), t: deg(t.fx.tilt), b }) : str('led', { i: st.hoverLed, n: t.n });
      tipEl.hidden = false;
      const tw = tipEl.offsetWidth, th = tipEl.offsetHeight;
      let x = st.hoverXY[0] + 14, y = st.hoverXY[1] + 16;
      if (x + tw > st.cssW - 6) x = st.hoverXY[0] - tw - 12;
      if (y + th > st.cssH - 6) y = st.hoverXY[1] - th - 12;
      tipEl.style.transform = `translate(${Math.max(4, x)}px, ${Math.max(4, y)}px)`;
    }

    // ---------------------------------------------------------------- loop
    function frame(now) {
      st.raf = 0;
      if (st.destroyed || st.lost || !st.visible || !st.pageVisible) return;
      st.raf = requestAnimationFrame(frame);
      const cap = S.fpsCap;
      if (cap && now - st.lastRender < 1000 / cap - 2) return;
      const dt = clamp((now - (st.lastT || now)) / 1000, 0, 0.1);
      st.lastT = now;
      if (st.pickPending) doHover();
      const camMoving = updateCamera(dt);
      const colMoved = easeColours(dt);
      glideHeads(dt);
      const roomMoved = easeRoom(dt), gas = puffs.length > 0 && livePuffs(now / 1000).length > 0;
      let own = false;                                 // (drawn only because the haze or people move: at most 30 times a second)
      if (!camMoving && !colMoved && !roomMoved && !gas && !st.dirty) {
        if (!(drifts() || dances()) || now - st.lastRender < 31) { st.lastT = now; return; }
        own = true;
      }
      // auto quality: step down if it can't keep up
      if (st.lastRender && S.quality === 'auto') {
        // intervals over 60 ms are a throttled (hidden / background) page or a stall, not GPU cost
        const iv = now - st.lastRender;
        // (a frame for the haze alone comes 33 ms after the last: only what is beyond that is the card's)
        if (iv < 60) st.frameMs = st.frameMs * 0.95 + (own ? Math.max(iv - 16, 0) : iv) * 0.05;
        if (st.frameMs > 28 && !cap && st.autoLevel !== 'low') {
          if (!st.slowSince) st.slowSince = now;
          else if (now - st.slowSince > 2500) { st.autoLevel = st.autoLevel === 'high' ? 'medium' : 'low'; st.slowSince = 0; st.frameMs = 16; resize(); if (R) uploadScene(); }
        } else st.slowSince = 0;
      }
      st.lastRender = now;
      st.dirty = false;
      render(now);
      updateOverlay();
      st.frames++;
    }
    function wake() {
      if (!st.raf && !st.destroyed && !st.lost && st.visible && st.pageVisible && R && !film) {
        st.lastT = 0;
        st.raf = requestAnimationFrame(frame);
      }
    }

    // where the camera stands; and for a film: the same place, wide enough that all of the other view's picture is in it
    const getPose = () => ({ cam: Object.assign({}, cam), view: st.view, aspect: aspect(), orbit: S.autoOrbit });
    function setPose(p) {
      const wide = Math.max(1, p.aspect / aspect());
      st.view = p.view; S.camera = p.view;
      Object.assign(cam, p.cam);
      if (cam.ortho) cam.dist *= wide; else cam.fov = Math.min(110, 2 * Math.atan(Math.tan(cam.fov * DEG / 2) * wide) / DEG);
      Object.assign(goal, cam);
      st.interactAt = -1e9;                            // (it orbits from the first frame, if the other view does)
    }
    function drawFilm(t, dt, fr) {
      if (!R || st.lost) return canvas;
      setFrame(fr.tubes);
      cur.set(target);
      if (fr.heads) { heads = fr.heads; applyHeads(!(t > 0)); }
      glideHeads(dt);
      if (fr.jets) fireJets(fr.jets, t);
      updateCamera(t > 0 ? dt : 0);
      easeColours(dt); easeRoom(t > 0 ? dt : 10); livePuffs(t);
      render(t * 1000);
      st.frames++;
      return canvas;
    }

    // ---------------------------------------------------------------- input
    let drag = null;
    const pointers = new Map();
    let pinch = null;
    const isFs = () => st.fs || st.pseudoFs;
    const panBy = (dx, dy) => {
      const s = (2 * (M.ortho ? M.hh : goal.dist * Math.tan(cam.fov * DEG / 2))) / st.cssH;
      const B = basis(goal.az, goal.el);
      goal.tx += (-B.r[0] * dx + B.u[0] * dy) * s; goal.ty += (-B.r[1] * dx + B.u[1] * dy) * s; goal.tz += (-B.r[2] * dx + B.u[2] * dy) * s;
    };
    const orbitBy = (dx, dy) => {
      goal.az -= dx * 0.0062;
      goal.el = clamp(goal.el + dy * 0.0055, -89.5 * DEG, 89.5 * DEG);
    };
    function zoomAt(factor, px, py) {
      const nd = clamp(goal.dist * factor, 0.25, 60);
      factor = nd / goal.dist;
      // keep the point under the cursor where it is
      if (px != null) {
        const ox = px - st.cssW / 2, oy = py - st.cssH / 2;
        panBy(-ox * (1 - factor), -oy * (1 - factor));
      }
      goal.dist = nd;
    }
    const local = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    function touched() { st.interactAt = performance.now(); st.moved = true; camRate = 14; hideHint(); }

    function onDown(e) {
      if (e.button > 2) return;
      root.focus({ preventScroll: true });
      closeMenus();
      pointers.set(e.pointerId, local(e));
      try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      st.vel = [0, 0];
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
        endPick(e, true);
        drag = null;
        return;
      }
      if (pointers.size > 2) return;
      // Unreal style: Alt + left orbits, Alt + right dollies, middle pans; right-drag / Shift-drag pan too
      let kind = 'orbit';
      if (e.altKey && e.button === 2) kind = 'dolly';
      else if (e.altKey && e.button === 0) kind = 'orbit';
      else if (e.button === 1 || e.button === 2 || e.shiftKey || isOrthoView()) kind = 'pan';
      kind = pickKind(e) || kind;
      if (kind === 'orbit') leaveOrtho();
      drag = { kind, pan: kind === 'pan', last: local(e), t: performance.now(), moved: 0, v: [0, 0], first: e.button, path: [local(e)] };
      if (kind === 'point') tellPoint(drag.last, false);
      if (e.altKey) e.preventDefault();
      touched();
      setHover(-1);
    }
    function onMove(e) {
      const p = local(e);
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p);
      if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        panBy(c[0] - pinch.c[0], c[1] - pinch.c[1]);
        zoomAt(pinch.d / d, c[0], c[1]);
        pinch = { d, c };
        touched(); wake();
        return;
      }
      if (drag) {
        const dx = p[0] - drag.last[0], dy = p[1] - drag.last[1], now = performance.now();
        const dtm = Math.max(1, now - drag.t);
        drag.moved += Math.abs(dx) + Math.abs(dy);
        if (drag.kind === 'point') tellPoint(p, false);
        else if (drag.kind === 'lasso') {
          drag.path.push(p);
          if (drag.moved >= 5 && !drag.dropped) lassoEl.setAttribute('d', 'M' + drag.path.map(at1).join('L') + 'Z');
        } else if (drag.kind === 'pan') panBy(dx, dy);
        else if (drag.kind === 'dolly') zoomAt(Math.exp((dy - dx) * 0.006));
        else {
          orbitBy(dx, dy);
          drag.v = [drag.v[0] * 0.6 + (-dx * 0.0062 / dtm * 1000) * 0.4, drag.v[1] * 0.6 + (dy * 0.0055 / dtm * 1000) * 0.4];
        }
        drag.last = p; drag.t = now;
        touched(); wake();
        return;
      }
      if (e.pointerType === 'mouse') { st.hoverXY = p; st.pickPending = true; wake(); }
    }
    let tapTimer = 0;
    function onUp(e) {
      if (editor && drag && e.type === 'pointerup' && drag.moved < 5 && pointers.size === 1 && (e.button === 0 || e.pointerType !== 'mouse')) {
        const p = local(e), hit = pick(p[0], p[1]);
        if (hit && hit.tube.src != null) editor.pick(hit.tube.src);
      }
      if (drag && pointers.size === 1 && !editor) endPick(e, e.type !== 'pointerup');
      // a tap on a touch screen shows what is under the finger for a moment
      if (drag && e.type === 'pointerup' && e.pointerType !== 'mouse' && drag.moved < 8 && pointers.size === 1) {
        const p = local(e), hit = pick(p[0], p[1]);
        st.hoverXY = p;
        if (hit) setHover(hit.tube.id, clamp(hit.led, 0, hit.tube.n - 1)); else setHover(-1);
        clearTimeout(tapTimer);
        tapTimer = setTimeout(() => setHover(-1), 2600);
      }
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (drag && drag.kind === 'orbit' && !reduced && performance.now() - drag.t < 80) {
        const v = drag.v;
        if (Math.hypot(v[0], v[1]) > 0.15) st.vel = [clamp(v[0], -4, 4), clamp(v[1], -3, 3)];
      }
      if (pointers.size === 0) drag = null;
      else if (pointers.size === 1) {
        const [q] = [...pointers.values()];
        const kind = isOrthoView() ? 'pan' : 'orbit';
        drag = { kind, pan: kind === 'pan', last: q, t: performance.now(), moved: 0, v: [0, 0] };
      }
      wake();
    }
    function onLeave() { if (!drag) { st.hoverXY = null; setHover(-1); } }
    function onWheel(e) {
      if (!isFs() && !(e.ctrlKey || e.metaKey)) { flashWheelHint(); return; }   // plain scrolling scrolls the page
      e.preventDefault();
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      const p = local(e);
      zoomAt(Math.exp(clamp(dy, -200, 200) * (e.ctrlKey && Math.abs(dy) < 40 ? 0.01 : 0.0022)), p[0], p[1]);
      touched(); wake();
    }
    function onDbl(e) {
      if (P.mode === 'point' || (P.mode === 'select' && (P.lasso || adds(e)))) return;
      const p = local(e);
      const hit = pick(p[0], p[1]);
      if (hit && !isOrthoView()) {
        setGoal({ tx: hit.point[0], ty: hit.point[1], tz: hit.point[2], dist: Math.max(0.8, Math.min(goal.dist * 0.55, 2.4)), az: goal.az, el: goal.el, fov: goal.fov }, 7);
      } else if (hit) {
        setGoal({ tx: hit.point[0], ty: hit.point[1], tz: hit.point[2], dist: goal.dist * 0.55, az: goal.az, el: goal.el, fov: goal.fov, ortho: true }, 7);
      } else {
        setGoal(presetGoal(st.view), 6);
      }
      touched();
    }
    function setHover(id, led) {
      const ledV = id >= 0 ? led : -1;
      if (id !== st.hover || ledV !== st.hoverLed) { st.hover = id; st.hoverLed = ledV; st.dirty = true; wake(); }
      showTip();
      canvas.style.cursor = cursorNow();
    }
    function doHover() {
      st.pickPending = false;
      if (!st.hoverXY || drag) return;
      const hit = pick(st.hoverXY[0], st.hoverXY[1]);
      if (hit) setHover(hit.tube.id, clamp(hit.led, 0, hit.tube.n - 1)); else setHover(-1);
    }
    // keyboard: menus and the settings panel first (Escape, arrows, Enter/Space), then the view's own keys
    function menuKey(e, menu) {
      const items = [...menu.querySelectorAll('.v3d-item')], i = items.indexOf(document.activeElement), k = e.key;
      const go = (j) => { const it = items[(j + items.length) % items.length]; if (it) it.focus({ preventScroll: true }); e.preventDefault(); };
      if (k === 'ArrowDown') go(i + 1);
      else if (k === 'ArrowUp') go(i < 0 ? items.length - 1 : i - 1);
      else if (k === 'Home') go(0);
      else if (k === 'End') go(items.length - 1);
      else if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenus(true); }
      else if (k === 'Tab') closeMenus(false);
      else if ((k === 'Enter' || k === ' ') && i >= 0) { e.preventDefault(); items[i].click(); }
    }
    function onKey(e) {
      const k = e.key, t = e.target;
      const menu = t.closest && t.closest('.v3d-menu');
      if (menu) { menuKey(e, menu); return; }
      if (t.matches && t.matches('[data-menu]')) {
        if (k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); openMenu(t, k === 'ArrowUp' ? 'last' : 'sel'); return; }
        if (k === 'Escape' && openMenuEl()) { e.preventDefault(); closeMenus(true); return; }
      }
      if (t.closest && t.closest('.v3d-panel')) {
        if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); togglePanel(false); Q('[data-act="settings"]').focus({ preventScroll: true }); return; }
        const seg = t.closest('.v3d-seg');
        if (seg && (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown')) {
          const bs = [...seg.querySelectorAll('button')], j = bs.indexOf(t) + (k === 'ArrowLeft' || k === 'ArrowUp' ? -1 : 1);
          const nb = bs[(j + bs.length) % bs.length];
          e.preventDefault(); nb.focus({ preventScroll: true }); nb.click();
        }
        return;
      }
      if (k === 'Escape') {
        if (drag && drag.kind === 'lasso' && !drag.dropped) { drag.dropped = true; endLasso(); e.preventDefault(); e.stopPropagation(); return; }
        if (openMenuEl()) { closeMenus(true); e.preventDefault(); return; }
        if (!panel.hidden) { togglePanel(false); e.preventDefault(); return; }
        if (st.pseudoFs) { setPseudoFs(false); e.preventDefault(); return; }
        return;
      }
      if (t !== root && t !== canvas) return;
      if (editKey(e)) { e.preventDefault(); e.stopPropagation(); touched(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (k === 'f' || k === 'F') { frameAll(); e.preventDefault(); }
      else if (k >= '1' && k <= String(VIEWS.length)) { setView(VIEWS[+k - 1]); e.preventDefault(); }
      else if (k === 'ArrowLeft' || k === 'ArrowRight') { leaveOrtho(); orbitBy(k === 'ArrowLeft' ? -30 : 30, 0); touched(); wake(); e.preventDefault(); }
      else if (k === 'ArrowUp' || k === 'ArrowDown') { leaveOrtho(); orbitBy(0, k === 'ArrowUp' ? -24 : 24); touched(); wake(); e.preventDefault(); }
      else if (k === '+' || k === '=') { zoomAt(0.85); touched(); wake(); }
      else if (k === '-' || k === '_') { zoomAt(1 / 0.85); touched(); wake(); }
    }
    // no autoscroll on a middle click, no browser menu focus after an Alt-drag
    canvas.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('dblclick', onDbl);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    root.addEventListener('keydown', onKey);

    // ---------------------------------------------------------------- hint
    let hintTimer = 0;
    function baseHint() {
      const narrow = st.cssW < 560;
      // asked each time: a phone (or a window switched to touch) never gets told to hold a key and scroll
      const touch = coarse || (window.matchMedia ? window.matchMedia('(pointer: coarse)').matches && !window.matchMedia('(pointer: fine)').matches : false);
      if (isOrthoView()) {
        if (touch) return str(narrow ? 'hint_map_short' : 'hint_map_touch');
        return str(isFs() ? 'hint_map_fs' : 'hint_map', { key: keyName });
      }
      if (touch) return str(narrow ? 'hint_short' : 'hint_touch');
      if (narrow) return str(isFs() ? 'hint_fs' : 'hint_short_mouse', { key: keyName });
      return isFs() ? str('hint_fs') : str('hint', { key: keyName });
    }
    function hideHint() { hintEl.classList.add('v3d-hint-gone'); }
    function flashWheelHint() {
      hintEl.textContent = str('wheel_hint', { key: keyName });
      hintEl.classList.remove('v3d-hint-gone');
      hintEl.classList.add('v3d-hint-loud');
      clearTimeout(hintTimer);
      hintTimer = setTimeout(() => { hintEl.classList.remove('v3d-hint-loud'); hintEl.textContent = baseHint(); }, 1400);
    }

    // ---------------------------------------------------------------- toolbar, menus, settings panel
    const menuItems = {
      mode: MODES.map((m) => ({ v: m, label: () => str('mode_' + m) })),
      view: VIEWS.map((v, i) => ({ v, label: () => str('view_' + v), key: String(i + 1) })),
    };
    function buildMenus() {
      root.querySelectorAll('.v3d-menu').forEach((menu) => {
        const which = menu.dataset.for;
        menu.innerHTML = '';
        menu.setAttribute('aria-label', str(which === 'mode' ? 'mode' : 'view'));
        menuItems[which].forEach((it) => {
          const b = document.createElement('button');
          b.type = 'button'; b.className = 'v3d-item'; b.setAttribute('role', 'menuitemradio'); b.dataset.v = it.v; b.tabIndex = -1;
          b.innerHTML = `<span></span>${it.key ? `<kbd>${it.key}</kbd>` : ''}`;
          b.firstChild.textContent = it.label();
          b.addEventListener('click', () => { if (which === 'mode') setMode(it.v, true); else setView(it.v); closeMenus(true); });
          menu.appendChild(b);
        });
      });
    }
    const openMenuEl = () => root.querySelector('.v3d-menu:not([hidden])');
    // refocus: put the focus back on the menu's button (keyboard users keep their place)
    function closeMenus(refocus) {
      const open = openMenuEl();
      root.querySelectorAll('.v3d-menu').forEach((m) => { m.hidden = true; });
      root.querySelectorAll('[data-menu]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
      if (open && refocus === true) { const b = Q(`[data-menu="${open.dataset.for}"]`); if (b) b.focus({ preventScroll: true }); }
    }
    function openMenu(btn, focusWhich) {
      const menu = Q(`.v3d-menu[data-for="${btn.dataset.menu}"]`);
      closeMenus(); togglePanel(false);
      menu.hidden = false; btn.setAttribute('aria-expanded', 'true');
      // keep it inside small views (the studio preview)
      const top = btn.getBoundingClientRect().bottom - root.getBoundingClientRect().top + 4;
      menu.style.maxHeight = Math.max(80, st.cssH - top - 6) + 'px';
      const items = menu.querySelectorAll('.v3d-item');
      const it = focusWhich === 'last' ? items[items.length - 1] : (menu.querySelector('[aria-checked="true"]') || items[0]);
      if (it) it.focus({ preventScroll: true });
    }
    root.querySelectorAll('[data-menu]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        const menu = Q(`.v3d-menu[data-for="${b.dataset.menu}"]`);
        if (menu.hidden) openMenu(b); else closeMenus(true);
      });
    });
    const docDown = (e) => { if (!root.contains(e.target)) { closeMenus(); } };
    document.addEventListener('pointerdown', docDown);

    const act = (name, fn) => Q(`[data-act="${name}"]`).addEventListener('click', fn);
    act('frame', () => { frameAll(); touched(); st.moved = false; });
    act('orbit', () => { if (isOrthoView()) return; S.autoOrbit = !S.autoOrbit; st.interactAt = 0; saveSettings(); syncUi(); st.dirty = true; wake(); });
    act('shot', () => { screenshot().then((blob) => { if (!blob) return; const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'room-lights-3d-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.png'; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); }); });
    act('fs', () => toggleFullscreen());
    act('settings', () => togglePanel());

    function togglePanel(force) {
      const open = force === undefined ? panel.hidden : !!force;
      if (open) { closeMenus(); buildPanel(); }
      panel.hidden = !open;
      root.classList.toggle('v3d-panel-open', open);
      Q('[data-act="settings"]').setAttribute('aria-expanded', String(open));
      Q('[data-act="settings"]').setAttribute('aria-pressed', String(open));
    }
    function buildPanel() {
      const fmt = {
        thickness: (v) => v.toFixed(1) + ' cm', exposure: (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1) + ' EV',
        haze: (v) => Math.round(v * 100) + '%', glow: (v) => Math.round(v * 100) + '%', drift: (v) => Math.round(v * 100) + '%', room: (v) => Math.round(v * 100) + '%', bloom: (v) => Math.round(v * 100) + '%', bloomRadius: (v) => Math.round(v * 100) + '%', orbitSpeed: (v) => Math.round(v) + '°/s',
      };
      const range = (k, label, min, max, step) => `<label class="v3d-row v3d-range"><span class="v3d-row-k">${label}</span><i class="v3d-row-v" data-out="${k}">${fmt[k](S[k])}</i><input type="range" data-slider="compact" data-k="${k}" min="${min}" max="${max}" step="${step}" value="${S[k]}"></label>`;
      const tog = (k, label, hint) => `<button type="button" class="v3d-row v3d-toggle" data-k="${k}" aria-pressed="${S[k]}"><span class="v3d-row-k">${label}</span><span class="switch v3d-switch" aria-hidden="true"><span class="switch-knob"></span></span>${hint ? `<i class="v3d-row-hint">${hint}</i>` : ''}</button>`;
      const seg = (k, label, opts2) => `<div class="v3d-row v3d-segrow"><span class="v3d-row-k">${label}</span><div class="seg v3d-seg" role="radiogroup" aria-label="${label}">${opts2.map(([v, l]) => `<button type="button" role="radio" data-k="${k}" data-v="${v}" aria-checked="${String(S[k]) === String(v)}">${l}</button>`).join('')}</div></div>`;
      panel.innerHTML = `
        <div class="v3d-panel-head"><h3>${str('settings')}</h3><button type="button" class="v3d-btn" data-close aria-label="${str('close')}" title="${str('close')}">${svg('close')}</button></div>
        <p class="v3d-group">${str('s_look')}</p>
        ${range('thickness', str('s_thickness'), 1, 10, 0.5)}
        ${range('exposure', str('s_exposure'), -3, 3, 0.1)}
        ${range('bloom', str('s_bloom'), 0, 2, 0.05)}
        ${range('bloomRadius', str('s_radius'), 0, 1, 0.05)}
        ${tog('matchLeds', str('s_match'), str('s_match_hint'))}
        ${seg('background', str('s_bg'), [['black', str('bg_black')], ['gradient', str('bg_gradient')]])}
        <p class="v3d-group">${str('s_scene')}</p>
        ${scene.fix ? range('haze', str('s_haze'), 0, 1, 0.05) + range('drift', str('s_drift'), 0, 1, 0.05) + range('room', str('s_room'), 0, 1, 0.05) + range('glow', str('s_glow'), 0, 1, 0.05) + seg('people', str('s_people'), Object.keys(PEOPLE).map((k) => [k, str('people_' + k)])) : ''}
        ${scene.fix && scene.fix.list.some((x) => x.own.pan != null || x.own.tilt != null) ? tog('swing', str('s_swing'), str('s_swing_hint')) : ''}
        ${tog('grid', str('s_grid'))}
        ${scene.fix && !scene.beamZ.length ? '' : tog('beams', str('s_beams'))}
        ${tog('wash', str('s_wash'))}
        ${tog('dots', str('s_dots'))}
        ${range('orbitSpeed', str('s_orbit_speed'), 1, 30, 1)}
        <p class="v3d-group">${str('s_perf')}</p>
        ${seg('quality', str('s_quality'), [['auto', str('q_auto')], ['low', str('q_low')], ['medium', str('q_medium')], ['high', str('q_high')]])}
        ${seg('fpsCap', str('s_fps'), [[0, str('fps_0')], [30, str('fps_30')], [60, str('fps_60')]])}
        <button type="button" class="link-btn v3d-reset" data-reset>${str('reset')}</button>`;
      panel.querySelector('[data-close]').addEventListener('click', () => { togglePanel(false); root.focus({ preventScroll: true }); });
      panel.querySelectorAll('input[type=range]').forEach((inp) => {
        const k = inp.dataset.k;
        inp.addEventListener('input', () => { applySetting(k, Number(inp.value), false); panel.querySelector(`[data-out="${k}"]`).textContent = fmt[k](S[k]); });
        inp.addEventListener('change', () => saveSettings());
      });
      panel.querySelectorAll('.v3d-toggle').forEach((b) => b.addEventListener('click', () => {
        applySetting(b.dataset.k, !S[b.dataset.k], true); b.setAttribute('aria-pressed', String(S[b.dataset.k]));
      }));
      panel.querySelectorAll('.v3d-seg button').forEach((b) => b.addEventListener('click', () => {
        const k = b.dataset.k, v = k === 'fpsCap' ? Number(b.dataset.v) : b.dataset.v;
        applySetting(k, v, true);
        b.parentNode.querySelectorAll('button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      }));
      panel.querySelector('[data-reset]').addEventListener('click', () => {
        const mode = S.mode, camera = S.camera;
        const prevQ = S.quality;
        S = Object.assign({}, DEFAULTS, { mode, camera });
        if (prevQ !== S.quality) { resize(); uploadScene(); }
        saveSettings(); buildPanel(); syncUi(); st.dirty = true; wake();
      });
    }
    function applySetting(k, v, save) {
      const next = sanitize(Object.assign({}, S, { [k]: v }));
      const prevQ = S.quality;
      S = next;
      if (k === 'quality' && prevQ !== S.quality) { st.autoLevel = phone ? 'medium' : 'high'; resize(); if (R && !st.lost) { allocTargets(); uploadScene(); } }
      if (k === 'matchLeds' || k === 'wash') st.washDirty = true;
      if (save) saveSettings();
      syncUi(); st.dirty = true; wake();
    }
    function saveSettings() { if (onChange) { try { onChange(Object.assign({}, S)); } catch (e) { /* the caller's problem */ } } }

    function setMode(m, save) {
      if (m === 'map') { setView('map', save); return; }      // the old "Top map" mode is a camera now
      if (MODES.indexOf(m) < 0 || m === S.mode) { syncUi(); return; }
      S.mode = m;
      if (m === 'lit') st.washDirty = true; else holdJets(false);
      syncJet();
      if (save !== false) saveSettings();
      syncUi(); st.dirty = true; wake();
    }

    function syncUi() {
      const mb = Q('[data-menu="mode"]'), vb = Q('[data-menu="view"]');
      root.setAttribute('aria-label', str('label'));
      mb.querySelector('.v3d-btn-v').textContent = str('mode_' + S.mode);
      mb.title = str('mode'); mb.setAttribute('aria-label', str('mode') + ': ' + str('mode_' + S.mode));
      const vName = str('view_' + st.view);
      vb.querySelector('.v3d-btn-v').textContent = vName;
      vb.title = str('view'); vb.setAttribute('aria-label', str('view') + ': ' + vName);
      root.querySelectorAll('.v3d-menu[data-for="mode"] .v3d-item').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.v === S.mode)));
      root.querySelectorAll('.v3d-menu[data-for="view"] .v3d-item').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.v === st.view)));
      const tip = (name, k) => { const b = Q(`[data-act="${name}"]`); b.title = str(k); b.setAttribute('aria-label', str(k)); };
      tip('frame', 'frame'); tip('shot', 'shot'); tip('settings', 'settings');
      tip('fs', isFs() ? 'exit_fullscreen' : 'fullscreen');
      const fsb = Q('[data-act="fs"]'), fsIcon = isFs() ? 'fsExit' : 'fs';
      if (fsb.dataset.icon !== fsIcon) { fsb.innerHTML = svg(fsIcon); fsb.dataset.icon = fsIcon; }
      // a disabled button gets no hover tooltip in most browsers: aria-disabled keeps the title readable
      const ob = Q('[data-act="orbit"]'), noOrbit = isOrthoView();
      ob.setAttribute('aria-pressed', String(S.autoOrbit && !noOrbit));
      ob.setAttribute('aria-disabled', String(noOrbit));
      ob.title = str(noOrbit ? 'orbit_off' : 'orbit'); ob.setAttribute('aria-label', str('orbit') + (noOrbit ? ' – ' + str('orbit_off') : ''));
      root.classList.toggle('v3d-fs', isFs());
      root.dataset.mode = S.mode;
      root.dataset.camera = st.view;
      const lg = Q('.v3d-legend'), showLg = S.mode === 'index' || S.mode === 'heat';
      lg.hidden = !showLg;
      if (showLg) Q('.v3d-legend-t').textContent = str(S.mode === 'index' ? 'legend_index' : 'legend_heat');
      if (!hintEl.classList.contains('v3d-hint-loud')) hintEl.textContent = baseHint();
    }

    // new UI language in place: menus, titles, hint, legend, the settings panel, the tooltip
    function setStrings(next) {
      strOpt = next;
      syncJet();
      const openBefore = openMenuEl(), focusV = openBefore && document.activeElement && openBefore.contains(document.activeElement) ? document.activeElement.dataset.v : null;
      buildMenus();
      if (focusV != null && openBefore) { const n = openBefore.querySelector(`[data-v="${focusV}"]`); if (n) n.focus({ preventScroll: true }); }
      if (!panel.hidden) {
        const a = document.activeElement, key = a && panel.contains(a) ? (a.dataset.k ? `[data-k="${a.dataset.k}"]${a.dataset.v != null ? `[data-v="${a.dataset.v}"]` : ''}` : a.hasAttribute('data-reset') ? '[data-reset]' : a.hasAttribute('data-close') ? '[data-close]' : null) : null;
        const scroll = panel.scrollTop;
        buildPanel();
        panel.scrollTop = scroll;
        if (key) { const n = panel.querySelector(key); if (n) n.focus({ preventScroll: true }); }
      }
      syncUi();
      const open = openMenuEl(), a = document.activeElement;
      if (open && (!a || !root.contains(a) || a === document.body || a === root)) {
        const it = open.querySelector('[aria-checked="true"]') || open.querySelector('.v3d-item');
        if (it) it.focus({ preventScroll: true });
      }
      if (!tipEl.hidden) showTip();
    }

    // ---------------------------------------------------------------- fullscreen, screenshot
    function toggleFullscreen(force) {
      const want = force === undefined ? !isFs() : !!force;
      const d = document;
      if (want) {
        const req = root.requestFullscreen || root.webkitRequestFullscreen;
        if (req) {
          try {
            const r = req.call(root);
            if (r && r.catch) r.catch(() => setPseudoFs(true));
          } catch (e) { setPseudoFs(true); }
        } else setPseudoFs(true);
      } else {
        if (st.pseudoFs) setPseudoFs(false);
        if (d.fullscreenElement === root || d.webkitFullscreenElement === root) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
      }
    }
    function setPseudoFs(on) {
      st.pseudoFs = on;
      root.classList.toggle('v3d-pseudo-fs', on);
      // the page must not scroll underneath
      const de = document.documentElement;
      if (on) { st.prevOverflow = de.style.overflow; de.style.overflow = 'hidden'; } else de.style.overflow = st.prevOverflow || '';
      syncUi(); refit();
    }
    // after the picture has got another size: the cameras that stand still in the room, and any other until somebody moves it by hand
    function refit() { resize(); if (isOrthoView() || st.view === 'floor') setGoal(presetGoal(st.view)); else if (!st.moved) frameAll(); }
    function onFsChange() {
      const d = document;
      st.fs = (d.fullscreenElement || d.webkitFullscreenElement) === root;
      syncUi();
      requestAnimationFrame(refit);
    }
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);

    function screenshot() {
      return new Promise((resolve) => {
        if (!R || st.lost) { resolve(null); return; }
        updateCamera(0);
        render(performance.now());
        canvas.toBlob((b) => resolve(b), 'image/png');
      });
    }

    // ---------------------------------------------------------------- visibility, resize, context loss
    const ro = window.ResizeObserver ? new ResizeObserver(() => resize()) : null;
    if (ro) ro.observe(root); else window.addEventListener('resize', resize);
    const io = window.IntersectionObserver ? new IntersectionObserver((es) => {
      const v = es[es.length - 1].isIntersecting;
      if (v !== st.visible) { st.visible = v; st.dirty = true; if (v) { lateHeads(); wake(); } }
    }, { rootMargin: '40px' }) : null;
    if (io) io.observe(root);
    const onVis = () => { st.pageVisible = !document.hidden; if (st.pageVisible) { st.dirty = true; lateHeads(); wake(); } };
    document.addEventListener('visibilitychange', onVis);
    // a lost context usually comes back within a second; if not, tell the page (it can show its 2D preview)
    let lostTimer = 0, lostReported = false;
    const onLost = typeof opts.onLost === 'function' ? opts.onLost : null;
    const onRestored = typeof opts.onRestored === 'function' ? opts.onRestored : null;
    const onCtxLost = (e) => {
      e.preventDefault();
      st.lost = true; if (st.raf) cancelAnimationFrame(st.raf); st.raf = 0; R = null;
      clearTimeout(lostTimer);
      if (st.destroyed) return;
      lostTimer = setTimeout(() => {
        if (!st.lost || st.destroyed || lostReported) return;
        lostReported = true;
        if (onLost) { try { onLost(); } catch (err) { console.error(err); } }
      }, 3000);
    };
    const onCtxRestored = () => {
      clearTimeout(lostTimer);
      if (st.destroyed) return;
      st.lost = false;
      try { initGL(); } catch (err) { console.error(err); return; }
      st.colourMoving = true; st.dirty = true; wake();
      if (lostReported) { lostReported = false; if (onRestored) { try { onRestored(); } catch (err) { console.error(err); } } }
    };
    canvas.addEventListener('webglcontextlost', onCtxLost);
    canvas.addEventListener('webglcontextrestored', onCtxRestored);

    // ---------------------------------------------------------------- go
    try { initGL(); } catch (err) {
      console.error(err);
      root.remove();
      return stub;
    }
    buildMenus();
    syncUi();
    resize();
    Object.assign(goal, presetGoal(st.view));
    snapCamera();
    cam.ortho = goal.ortho;
    updateCamera(0);
    st.colourMoving = true;
    wake();

    function setLayout(layout, opt) {
      const had = !!scene.fix;
      scene = buildScene(layout || null);
      areas = cleanAreas(layout && layout.limits); areaRoom = heightOf(layout);
      findDark();
      if (had && !scene.fix) freeAir();
      if (had !== !!scene.fix && !panel.hidden) buildPanel();
      if (!scene.fix || !scene.fix.jet) { holdJets(false); puffs = []; }
      syncJet();
      const n = Math.max(1, scene.tubes.length);
      if (n !== rows) {
        rows = n;
        const t2 = new Float32Array(rows * PIX * 3), c2 = new Float32Array(rows * PIX * 3);
        t2.set(target.subarray(0, Math.min(target.length, t2.length))); c2.set(cur.subarray(0, Math.min(cur.length, c2.length)));
        target = t2; cur = c2; colBytes = new Uint8Array(rows * PIX * 4); marks = new Uint8Array(rows);
      }
      markTubes();
      labelPool.forEach((el) => el.remove()); labelPool.clear();
      if (R && !st.lost) uploadScene();
      applyHeads(true);
      if (!opt || !opt.keep) { setGoal(presetGoal(st.view)); snapCamera(); }
      updateCamera(0);
      st.dirty = true;
      st.colourMoving = true; st.hover = -1;
      wake();
    }
    // the CO2 button: held with the pointer, the space bar or Enter
    function jetText() { Q('[data-jet]').textContent = str(st.cssW < 560 ? 'jet_short' : 'jet'); }      // (the short one makes room for the camera menu)
    function barRoom() { barL.style.maxWidth = Math.max(120, barR.offsetLeft - barL.offsetLeft - 4) + 'px'; }                         // (a long camera name is cut there)
    function syncJet() { const b = Q('[data-jet]'); b.hidden = compact || S.mode !== 'lit' || !(scene.fix && scene.fix.jet); jetText(); b.title = str('jet_hint'); b.setAttribute('aria-label', str('jet') + ': ' + str('jet_hint')); barRoom(); }
    (() => {
      const b = Q('[data-jet]'), off = () => holdJets(false), key = (e) => e.key === ' ' || e.key === 'Enter';
      b.setAttribute('aria-pressed', 'false');
      b.addEventListener('pointerdown', (e) => { if (e.button) return; try { b.setPointerCapture(e.pointerId); } catch (err) { /* a made-up press */ } holdJets(true); });
      ['pointerup', 'pointercancel', 'lostpointercapture', 'blur'].forEach((n) => b.addEventListener(n, off));
      b.addEventListener('keydown', (e) => { if (key(e)) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) holdJets(true); } });
      b.addEventListener('keyup', (e) => { if (key(e)) { e.preventDefault(); e.stopPropagation(); off(); } });
      b.addEventListener('contextmenu', (e) => e.preventDefault());
      syncJet();
    })();
    function setSettings(partial) {
      if (!partial) return;
      const prevQ = S.quality, prevMode = S.mode, prevCam = S.camera;
      const wantCam = partial.mode === 'map' ? 'map' : partial.camera;
      const next = sanitize(Object.assign({}, S, partial));
      next.mode = prevMode; next.camera = prevCam;
      S = next;
      if (partial.mode && partial.mode !== 'map' && partial.mode !== prevMode) setMode(partial.mode, false);
      if (wantCam && wantCam !== st.view) setView(wantCam, false);
      if (prevQ !== S.quality) { resize(); if (R && !st.lost) { allocTargets(); uploadScene(); } }
      st.washDirty = true;
      if (!panel.hidden) buildPanel();
      syncUi(); st.dirty = true; wake();
    }
    function destroy() {
      st.destroyed = true;
      if (st.raf) cancelAnimationFrame(st.raf);
      if (ro) ro.disconnect(); else window.removeEventListener('resize', resize);
      if (io) io.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
      document.removeEventListener('pointerdown', docDown);
      clearTimeout(hintTimer); clearTimeout(tapTimer); clearTimeout(lostTimer);
      if (isFs()) toggleFullscreen(false);
      canvas.removeEventListener('webglcontextlost', onCtxLost);
      canvas.removeEventListener('webglcontextrestored', onCtxRestored);
      const lose = gl.getExtension('WEBGL_lose_context');
      if (lose) lose.loseContext();
      R = null;
      root.remove();
    }

    const view = {
      supported: true, onPick: null, onPoint: null, setPicking, setLasso, setPointHeight, setAim, setHeads, setDark, setAreas,
      fireJets: (s) => !!fireJets(s), hasJets: () => !!(scene.fix && scene.fix.jet),
      setFrame, setLayout, setSettings, resize, frameAll, destroy, setStrings, setPeople, setEditor, setSelection,
      setMode: (m) => setMode(m, false),
      setView: (v) => setView(v, false), toggleFullscreen, screenshot,
      isLost: () => st.lost,
      interactedAt: () => st.interactAt,                // when the user last moved the camera (performance.now(); 0 = never)
      getCamera: () => st.view, getPose, film: film ? { draw: drawFilm, pose: setPose } : null,
      getSettings: () => Object.assign({}, S),
      stats: () => ({
        frames: st.frames, frameMs: +st.frameMs.toFixed(2), quality: profile().name, pixelRatio: +st.pr.toFixed(2),
        size: [st.W, st.H], msaa: R && R.fb ? R.fb.samples : 0, hdr: R ? R.hdr : false, bloomLevels: R && R.fb && R.fb.mips ? R.fb.mips.length : 0,
        vertices: scene.verts.length / 12, triangles: scene.idx.length / 3, tubes: scene.tubes.length,
        fixtures: scene.fix ? scene.fix.count : 0, fixtureShaders: !!(R && R.progs.fix), areas: areas.length, areaShader: !!(R && R.progs.area), dark: dark ? dark.length : 0,
        jets: scene.fix && scene.fix.jet ? scene.fix.jet.length / 8 : 0, jetShader: !!(R && R.progs.jet), puffs: puffs.length, drifts: drifts(), people: folk().length, peopleShader: !!(R && R.progs.folk), decor: R && R.decor ? R.decor.many : 0, scenery: R && R.fx && R.fx.scene ? R.fx.sceneN / 3 : 0, turning: gliding.length, room: room.now.map((v) => +v.toFixed(3)),
        rendering: !!st.raf, camera: st.view, mode: S.mode, lost: st.lost,
      }),
      // for the dev page / debugging
      _debug: { cam, goal, M, project,
        // css-pixel bounding box of every tube sample with the current camera (fit checks)
        bounds: () => { updateCamera(0); let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; scene.tubes.forEach((t) => { for (let i = 0; i < t.samples.length; i += 4) { const q = project([t.samples[i], t.samples[i + 1], t.samples[i + 2]]); if (q) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); } } }); return { x0: Math.round(x0), x1: Math.round(x1), y0: Math.round(y0), y1: Math.round(y1), w: st.cssW, h: st.cssH }; },
        loseContext: () => { const x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); return x; }, pick: (x, y) => { const h = pick(x, y); return h && { tube: h.tube.label, led: h.led }; }, hover: (x, y) => { st.hoverXY = [x, y]; doHover(); },
        // ms per rendered frame (GPU included: readPixels waits for it), with the wash redrawn every frame
        bench: (n) => { if (!R) return null; n = n || 60; const px = new Uint8Array(4); updateCamera(0); render(0); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); const t0 = performance.now(); for (let i = 0; i < n; i++) { st.washDirty = true; render(i); } gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return +((performance.now() - t0) / n).toFixed(2); } },
    };
    return view;
  }

  if (window.Tips) window.Tips.add('view3d', { en: STRINGS_EN, sv: STRINGS_SV });      // (hover help)
  window.View3D = { mount, defaults: Object.assign({}, DEFAULTS), modes: MODES.slice(), views: VIEWS.slice(), cameras: VIEWS.slice(), strings: { en: STRINGS_EN, sv: STRINGS_SV },
    setBeat: (bpm, phase) => { if (PULSE) PULSE.hear(bpm, phase, performance.now() / 1000); } };
})();
