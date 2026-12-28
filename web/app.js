/* Lightshaders – control site for the ceiling strips (see ../API.md).
   Vanilla JS, no build step. All UI strings live in I18N below.
   Rule of thumb: data from the server is inserted with textContent only. */
'use strict';

(() => {
  // ================================================================ strings
  const I18N = {
    en: {
      appTitle: 'Lightshaders', preview_hint: 'Drag to look around · pinch to zoom', skip: 'Skip to content',
      lang_other: 'Svenska', lang_other_code: 'sv', lang_switch_label: 'Byt till svenska',
      conn_live: 'Connected', conn_connecting: 'Connecting…', conn_polling: 'Reconnecting…', conn_down: 'No connection',
      conn_title_live: 'Live updates on', conn_title_polling: 'Live link down – checking every 3 s',
      conn_title_down: "Can't reach the lights right now",
      preview_heading: 'Live preview', preview_label: 'Live preview of the {n} strips',
      now_prefix: 'Now:', someone: 'Someone', you: 'You',
      just_now: 'just now', min_ago: '{n} min ago', h_ago: '{n} h ago', d_ago: '{n} d ago',
      add_name: 'Add your name',
      music_sync: 'Music sync', music_hint: "Lights follow what's playing in the room",
      on: 'On', off: 'Off',
      now_playing: 'Now playing', listening: 'Listening…', nothing_playing: 'Nothing recognised yet – put on some music!',
      cover_alt: 'Cover art for {title}', mic_level: 'Mic level',
      choices_heading: 'Pick a look', tab_presets: 'Presets', tab_custom: 'Customise', tab_fun: 'Fun modes',
      presets_empty: 'No presets yet – make one under Customise.',
      active: 'Active', builtin: 'Built in', delete_preset: 'Delete preset {name}',
      confirm_delete: 'Delete the preset “{name}”? This can’t be undone.', deleted: 'Deleted “{name}”',
      scene: 'Scene', colours: 'Colours', colour_n: 'Colour {n}', remove_colour: 'Remove colour {n}',
      add_colour: 'Add colour', quick_palettes: 'Quick palettes', use_palette: 'Use the {name} palette',
      speed: 'Speed', energy: 'Energy', audio: 'React to sound', audio_hint: 'Uses the room mic',
      save_preset: 'Save as preset', preset_name: 'Name', preset_name_ph: 'e.g. Friday vibes',
      emoji: 'Emoji', save: 'Save', saved_preset: 'Saved “{name}”', name_required: 'Give it a name first',
      fun_intro: 'Lights that follow the world outside.', start: 'Start', running: 'Running',
      brightness: 'Brightness', turn_off: 'Turn off', turn_on: 'Turn on', dock_label: 'Brightness and power',
      calm: 'Calm', calm_hint: 'Calm music sync: no strobes or flashes',
      more: 'More', your_name: 'Your name',
      your_name_hint: 'Optional. Shown to the others when you change the lights.',
      wled_title: 'Give back to WLED', wled_hint: "Let WLED's own effects and presets take over.",
      wled_active: 'WLED is in control. Pick anything below to take over again.',
      show_note: 'The show “{name}” is playing from the Timeline. Anything you pick below ends it.', show_note_open: 'Open the Timeline',
      prog_note: 'What is set in the Programmer lies over this.', prog_note_off: 'Back to Blind', look_note: 'The look “{name}” lies over this.', look_note_stop: 'Stop it',
      settings: 'Settings', quick_place: 'Quick pick a city', use_city: 'Use {city}',
      loc_name: 'Place name', lat: 'Latitude', lon: 'Longitude', price_area: 'Electricity price area',
      save_settings: 'Save settings', settings_saved: 'Settings saved',
      bad_coords: 'Latitude must be −90…90 and longitude −180…180.',
      devices: 'Devices', online: 'Online', offline: 'Offline', strips_n: '{n} strips', strip_1: '1 strip',
      no_devices: 'No devices reported yet.', no_lights_live: 'No lights in this project yet: add one in Setup.',
      lights_heading: 'Lights / controllers', your_lights: 'Your lights', found_lights: 'Found on the network',
      no_adopted: 'No lights in use yet – pick one under “Found on the network”.',
      fx_place: 'Place: {place}. It is changed in Settings.', fx_price_area: 'Prices in Sweden, area {area}. It is changed in Settings.',
      no_lamps: 'No lights yet.', virtual: 'virtual', lights_where: 'Lights are added, changed and removed in Setup > Devices.', lights_go: 'Open Setup > Devices',
      other_heading: 'On a phone or another computer', other_hint: 'Open this address on a device on the same network. If it doesn’t find it, use the IP address of the computer that runs Lightshaders instead of the name.',
      copy_address: 'Copy', copied: 'Copied', copy_by_hand: 'Couldn’t copy. Mark the address and copy it yourself.',
      made_up: 'The lamps in {name} are made up, so no real light shows this.', made_up_go: 'See Setup',
      no_found: 'No other WLED controllers found.',
      leds_n: '{n} LEDs', wled_version: 'WLED {v}',
      flash: 'Flash', flashing: 'Flashing…', flash_label: 'Flash {name} so you can spot it',
      flash_toast: '{name} is flashing lime for 3 seconds',
      remove: 'Remove', remove_label: 'Stop using {name}',
      confirm_forget_net: 'Remove “{name}”? It goes dark, and its address, universes and strips are forgotten. The effect on the lights starts over.',
      confirm_forget: 'Stop using “{name}”? Its strips go back to their own WLED look.',
      forgot: '“{name}” is back on its WLED look',
      adopt: 'Use these lights', adopt_label: 'Use the lights on {name}', adopted_toast: '“{name}” joined the show',
      remote_note: "You're not on the same network as Lightshaders, so controllers and settings can't be changed from here.",
      scan: 'Scan again', scanning: 'Scanning…', last_checked: 'Last checked {ago}', never_checked: 'Not checked yet',
      offline_one: '“{name}” is offline – is it plugged in?',
      offline_many: '{n} light controllers are offline – are they plugged in?',
      offline_show: 'Show lights',
      error_network: "Couldn't reach the lights – try again.", error_server: 'The lights said no: {msg}',
      colours_label: 'Colours: {list}',
      SE1: 'SE1 – North (Luleå)', SE2: 'SE2 – Mid-north (Sundsvall)', SE3: 'SE3 – Mid (Stockholm)', SE4: 'SE4 – South (Malmö)',
      pal_sunset: 'Sunset', pal_ocean: 'Ocean', pal_forest: 'Forest', pal_candle: 'Candle', pal_neon: 'Neon', pal_pastel: 'Pastel', pal_christmas: 'Christmas',
      own_colours: 'My own colours', own_hint: 'Music sync picks the scene for each song, but only shows your colours', own_black: 'A light can’t show black: pick another colour.',
      // colour names (so colour is never the only way information is given)
      c_red: 'red', c_orange: 'orange', c_yellow: 'yellow', c_lime: 'lime', c_green: 'green', c_teal: 'teal',
      c_cyan: 'cyan', c_blue: 'blue', c_purple: 'purple', c_pink: 'pink', c_white: 'white', c_grey: 'grey',
      c_black: 'black', c_light: 'light {c}', c_dark: 'dark {c}',
      mode_music: 'Music sync', mode_manual: 'Custom look', mode_weather: 'Weather', mode_aurora: 'Aurora',
      mode_price: 'Electricity price', mode_daylight: 'Daylight', mode_off: 'Off', mode_wled: 'WLED', mode_show: 'Show', mode_recording: 'Recording',
    },
    sv: {
      appTitle: 'Lightshaders', preview_hint: 'Dra för att titta runt · nyp för att zooma', skip: 'Hoppa till innehållet',
      lang_other: 'English', lang_other_code: 'en', lang_switch_label: 'Switch to English',
      conn_live: 'Ansluten', conn_connecting: 'Ansluter…', conn_polling: 'Återansluter…', conn_down: 'Ingen anslutning',
      conn_title_live: 'Liveuppdateringar på', conn_title_polling: 'Livelänken nere – kollar var 3:e sekund',
      conn_title_down: 'Når inte lamporna just nu',
      preview_heading: 'Förhandsvisning', preview_label: 'Liveförhandsvisning av de {n} ljusslingorna',
      now_prefix: 'Nu:', someone: 'Någon', you: 'Du',
      just_now: 'nyss', min_ago: 'för {n} min sedan', h_ago: 'för {n} tim sedan', d_ago: 'för {n} d sedan',
      add_name: 'Lägg till ditt namn',
      music_sync: 'Musiksynk', music_hint: 'Ljuset följer musiken i rummet',
      on: 'På', off: 'Av',
      now_playing: 'Spelas nu', listening: 'Lyssnar…', nothing_playing: 'Inget igenkänt än – sätt på lite musik!',
      cover_alt: 'Omslag till {title}', mic_level: 'Mikrofonnivå',
      choices_heading: 'Välj ett ljus', tab_presets: 'Favoriter', tab_custom: 'Anpassa', tab_fun: 'Roliga lägen',
      presets_empty: 'Inga favoriter än – skapa en under Anpassa.',
      active: 'Aktiv', builtin: 'Inbyggd', delete_preset: 'Ta bort favoriten {name}',
      confirm_delete: 'Ta bort favoriten ”{name}”? Det går inte att ångra.', deleted: 'Tog bort ”{name}”',
      scene: 'Scen', colours: 'Färger', colour_n: 'Färg {n}', remove_colour: 'Ta bort färg {n}',
      add_colour: 'Lägg till färg', quick_palettes: 'Snabbpaletter', use_palette: 'Använd paletten {name}',
      speed: 'Hastighet', energy: 'Energi', audio: 'Reagera på ljud', audio_hint: 'Använder rummets mikrofon',
      save_preset: 'Spara som favorit', preset_name: 'Namn', preset_name_ph: 't.ex. Fredagsmys',
      emoji: 'Emoji', save: 'Spara', saved_preset: 'Sparade ”{name}”', name_required: 'Ge den ett namn först',
      fun_intro: 'Ljus som följer världen utanför.', start: 'Starta', running: 'Igång',
      brightness: 'Ljusstyrka', turn_off: 'Släck', turn_on: 'Tänd', dock_label: 'Ljusstyrka och av/på',
      calm: 'Lugnt', calm_hint: 'Lugn musiksynk: inga stroboskop eller blixtar',
      more: 'Mer', your_name: 'Ditt namn',
      your_name_hint: 'Frivilligt. Visas för de andra när du ändrar ljuset.',
      wled_title: 'Lämna tillbaka till WLED', wled_hint: 'Låt WLED:s egna effekter och förval ta över.',
      wled_active: 'WLED styr just nu. Välj något nedan för att ta över igen.',
      show_note: 'Showen ”{name}” spelas från tidslinjen. Allt du väljer nedan avslutar den.', show_note_open: 'Öppna tidslinjen',
      prog_note: 'Det som är inställt i Programmering ligger över det här.', prog_note_off: 'Tillbaka till Blind', look_note: 'Ljusläget ”{name}” ligger över det här.', look_note_stop: 'Stoppa det',
      settings: 'Inställningar', quick_place: 'Välj en stad', use_city: 'Använd {city}',
      loc_name: 'Ortnamn', lat: 'Latitud', lon: 'Longitud', price_area: 'Elprisområde',
      save_settings: 'Spara inställningar', settings_saved: 'Inställningarna sparade',
      bad_coords: 'Latitud måste vara −90…90 och longitud −180…180.',
      devices: 'Enheter', online: 'Online', offline: 'Offline', strips_n: '{n} slingor', strip_1: '1 slinga',
      no_devices: 'Inga enheter rapporterade än.', no_lights_live: 'Inga lampor i det här projektet än: lägg till en under Rummet.',
      lights_heading: 'Ljus / kontroller', your_lights: 'Dina ljus', found_lights: 'Hittade i nätverket',
      no_adopted: 'Inga ljus används än – välj ett under ”Hittade i nätverket”.',
      fx_place: 'Plats: {place}. Den ändras i Inställningar.', fx_price_area: 'Priser i Sverige, område {area}. Det ändras i Inställningar.',
      no_lamps: 'Inga lampor än.', virtual: 'virtuell', lights_where: 'Lampor läggs till, ändras och tas bort i Rummet > Enheter.', lights_go: 'Öppna Rummet > Enheter',
      other_heading: 'På en telefon eller en annan dator', other_hint: 'Öppna adressen på en enhet i samma nätverk. Hittar den inte dit, använd IP-adressen till datorn som kör Lightshaders i stället för namnet.',
      copy_address: 'Kopiera', copied: 'Kopierad', copy_by_hand: 'Det gick inte att kopiera. Markera adressen och kopiera den själv.',
      made_up: 'Lamporna i {name} är påhittade, så ingen riktig lampa visar det här.', made_up_go: 'Se Rummet',
      no_found: 'Inga andra WLED-kontroller hittades.',
      leds_n: '{n} lysdioder', wled_version: 'WLED {v}',
      flash: 'Blinka', flashing: 'Blinkar…', flash_label: 'Blinka {name} så du ser vilken det är',
      flash_toast: '{name} blinkar limegrönt i 3 sekunder',
      remove: 'Ta bort', remove_label: 'Sluta använda {name}',
      confirm_forget_net: 'Ta bort ”{name}”? Den slocknar, och dess adress, universum och slingor glöms. Effekten på lamporna börjar om.',
      confirm_forget: 'Sluta använda ”{name}”? Slingorna går tillbaka till sitt eget WLED-ljus.',
      forgot: '”{name}” visar sitt WLED-ljus igen',
      adopt: 'Använd de här', adopt_label: 'Använd ljusen på {name}', adopted_toast: '”{name}” är med i showen',
      remote_note: 'Du är inte på samma nätverk som Lightshaders, så styrenheter och inställningar går inte att ändra härifrån.',
      scan: 'Sök igen', scanning: 'Söker…', last_checked: 'Senast kollat {ago}', never_checked: 'Inte kollat än',
      offline_one: '”{name}” är offline – är den inkopplad?',
      offline_many: '{n} ljuskontroller är offline – är de inkopplade?',
      offline_show: 'Visa ljusen',
      lc_adopted: 'började använda {x}', lc_forgot: 'slutade använda {x}', lc_scanned: 'sökte efter ljus', lc_flashed: 'blinkade {x}',
      error_network: 'Når inte lamporna – försök igen.', error_server: 'Lamporna sa nej: {msg}',
      colours_label: 'Färger: {list}',
      SE1: 'SE1 – Norra (Luleå)', SE2: 'SE2 – Mellannorra (Sundsvall)', SE3: 'SE3 – Mellersta (Stockholm)', SE4: 'SE4 – Södra (Malmö)',
      pal_sunset: 'Solnedgång', pal_ocean: 'Hav', pal_forest: 'Skog', pal_candle: 'Levande ljus', pal_neon: 'Neon', pal_pastel: 'Pastell', pal_christmas: 'Jul',
      own_colours: 'Egna färger', own_hint: 'Musiksynken väljer scen till varje låt, men visar bara dina färger', own_black: 'En lampa kan inte visa svart: välj en annan färg.',
      c_red: 'röd', c_orange: 'orange', c_yellow: 'gul', c_lime: 'limegrön', c_green: 'grön', c_teal: 'blågrön',
      c_cyan: 'turkos', c_blue: 'blå', c_purple: 'lila', c_pink: 'rosa', c_white: 'vit', c_grey: 'grå',
      c_black: 'svart', c_light: 'ljus{c}', c_dark: 'mörk{c}',
      mode_music: 'Musiksynk', mode_manual: 'Eget ljus', mode_weather: 'Väder', mode_aurora: 'Norrsken',
      mode_price: 'Elpris', mode_daylight: 'Dagsljus', mode_off: 'Släckt', mode_wled: 'WLED', mode_show: 'Show', mode_recording: 'Inspelning',
      // Swedish copies of server texts (English comes from the server)
      mdesc_music: 'Följer det som spelas: skivomslagets färger, en scen efter genren och en takt i låtens tempo',
      mdesc_manual: 'Din egen scen, färger, hastighet och energi',
      mdesc_weather: 'Vädret ute just nu – regn, sol, snö, vind och temperaturens färg',
      mdesc_aurora: 'Norrskensprognosen (Kp-index) – ju starkare, desto vildare',
      mdesc_price: 'Elpriset just nu – grönt billigt … rött dyrt',
      mdesc_daylight: 'Följer solen: varm gryning, ljus dag, gyllene timme, djup natt',
      scene_glow: 'Sken', sdesc_glow: 'Mjuka färgpölar som driver och andas',
      scene_aurora: 'Norrsken', sdesc_aurora: 'Böljande färgridåer med tindrande stjärnor',
      scene_fireflies: 'Eldflugor', sdesc_fireflies: 'Lysande prickar som driver, sväller och slocknar',
      scene_bloom: 'Blomning', sdesc_bloom: 'Färgringar slår ut på varje taktslag',
      scene_rain: 'Regn', sdesc_rain: 'Pölar sväller med basen, droppar faller på hi-hatten',
      scene_embers: 'Glöd', sdesc_embers: 'Pyrande tvåfärgad eld med blixtar',
      scene_confetti: 'Konfetti', sdesc_confetti: 'Färgglada glimtar, en näve kastas på varje slag',
      scene_comets: 'Kometer', sdesc_comets: 'Kometer skjuts iväg på takten, drops blixtrar till i hela rummet',
      tag_calm: 'lugn', tag_dreamy: 'drömsk', tag_cozy: 'mysig', tag_groovy: 'groovig', tag_moody: 'stämningsfull',
      tag_intense: 'intensiv', tag_fun: 'kul', tag_party: 'fest',
      // last_change.what arrives in English from the server; these translate the known shapes
      lc_switched: 'bytte till {x}', lc_calm_on: 'slog på Lugnt', lc_calm_off: 'stängde av Lugnt',
      lc_own_on: 'slog på egna färger i musiksynken', lc_own_off: 'stängde av egna färger i musiksynken', lc_own_changed: 'ändrade musiksynkens färger',
      lc_changed: 'ändrade {x}', lc_brightness: 'satte ljusstyrkan till {x} %',
      lc_saved: 'sparade favoriten {x}', lc_picked: 'valde {x}', lc_deleted: 'tog bort favoriten {x}',
      lc_settings: 'ändrade inställningarna', lc_look: 'ljuset',
      lc_project: 'satte projektet {x} på lamporna', lc_vdev_added: 'la till en virtuell enhet', lc_dev_removed: 'tog bort en enhet',
      'f_the outputs': 'utgångarna', f_scene: 'scen', f_colors: 'färger', f_speed: 'hastighet', f_energy: 'energi', f_audio: 'ljudreaktion',
    },
  };

  // the app shell (phase 1: desktop tabs)
  Object.assign(I18N.en, {
    nav_label: 'Sections', nav_live: 'Live', nav_library: 'Library', nav_editor: 'Editor', nav_setup: 'Setup',
    setup_mapping: 'Mapping', setup_groups: 'Groups', setup_limits: 'Off limits', setup_projection: 'Projection', own_window: 'Open this page in a window of its own', rail_fold: 'Fold the sidebar', rail_unfold: 'Unfold the sidebar', rail_label: 'Compact sidebar', rail_tip_on: 'Compact sidebar: icons only', rail_tip_off: 'Compact sidebar: off (show the full sidebar)', v3_label: '3D view of the lights',
    brightness_short: 'Brightness {v}', calm_short: 'Calm', off_short: 'Turn off',
    lib_views: 'Library views', view_all: 'All effects', view_pool: 'Music pool',
    new_studio: 'New in the node studio', new_quick: 'New quick effect',
    studio_saving: 'Saving the open effect: one moment.',
    new_studio_hint: 'Build your own effect from blocks (nodes). Nothing changes on the lights until you say so.',
    new_quick_hint: 'Pick an animation, colours and speed. Changes show on the lights right away.',
    pool_intro: 'For each song, Music sync picks one of the effects here: the ones made for its genre and your own ones without genres take turns, song by song. New effects start outside the pool. Calm mode only uses the calm ones.',
    pool_in: 'In the pool', pool_out: 'Not in the pool',
    pool_in_empty: 'Nothing in the pool yet: switch an effect on below.', pool_out_empty: 'Every music effect is in the pool.',
    pool_summary: 'Music sync picks from {n} effects.',
    pool_summary_one: 'Music sync picks from 1 effect.',
    pool_summary_none: 'Nothing in the pool: Music sync has nothing to pick from.',
    pool_calm: '{c} of them are calm', pool_calm_one: '1 of them is calm', pool_calm_none: 'None of them are calm, so Calm mode uses them all',
    pool_any: '{a} have no genres.', pool_any_one: '1 has no genres.', pool_any_none: 'all of them have genres.',
    pool_no_music: 'No music effects yet. Make one with a quick effect or in the node studio.',
    any_genre: 'no genres',
    ed_views: 'Editors', ed_studio: 'Node studio', ed_quick: 'Quick effect',
    link_missing: 'There is no effect with the id “{id}” in the Library. It may have been deleted.',
    link_not_graph: '“{name}” isn’t made with nodes, so the node studio can’t open it. It is in the Library.',
    editor_empty: 'No effect open in the node studio.', editor_new: 'Start a new one', editor_from_lib: 'or open one from the Library',
    nav_docs: 'Docs', nav_outputs: 'Outputs', nav_more: 'More', out_patch: 'Patch', out_power: 'Power', out_budget: 'Budget', out_sent: 'Sent',
    nav_inputs: 'Inputs', in_midi: 'MIDI', in_network: 'OSC and DMX', in_camera: 'Camera', in_people: 'People', in_music: 'Music',
    import_fx: 'Import an effect…', import_fx_hint: 'Adds an effect from a .ledshader file to the library of the project on the lights ({project}). Nothing plays.',
    export_fx_of: 'Export {name} as a .ledshader file', export_fx: 'Export as .ledshader',
    nav_programmer: 'Programmer', nav_timeline: 'Timeline', nav_assistant: 'Assistant', setup_assistant: 'Assistant',
    confirm_delete_fx_used: '“{name}” is used in the shows {shows}. Their clips will show “Missing effect” and stay dark. Delete it anyway?',
    confirm_delete_fx_used1: '“{name}” is used in the show {shows}. Its clips will show “Missing effect” and stay dark. Delete it anyway?',
  });
  Object.assign(I18N.sv, {
    nav_label: 'Delar', nav_live: 'Live', nav_library: 'Bibliotek', nav_editor: 'Editor', nav_setup: 'Rummet',
    setup_mapping: 'Placering', setup_groups: 'Grupper', setup_limits: 'Spärrade områden', setup_projection: 'Projektion', own_window: 'Öppna sidan i ett eget fönster', rail_fold: 'Fäll ihop sidopanelen', rail_unfold: 'Fäll ut sidopanelen', rail_label: 'Kompakt sidopanel', rail_tip_on: 'Kompakt sidopanel: bara ikoner', rail_tip_off: 'Kompakt sidopanel: av (visa hela sidopanelen)', v3_label: '3D-vy av lamporna',
    brightness_short: 'Ljusstyrka {v}', calm_short: 'Lugnt', off_short: 'Släck',
    lib_views: 'Bibliotekets vyer', view_all: 'Alla effekter', view_pool: 'Musikpoolen',
    new_studio: 'Ny i nodstudion', new_quick: 'Ny snabbeffekt',
    studio_saving: 'Sparar effekten som är öppen: ett ögonblick.',
    new_studio_hint: 'Bygg en egen effekt av block (noder). Inget ändras på lamporna förrän du vill.',
    new_quick_hint: 'Välj animation, färger och fart. Ändringarna syns på lamporna direkt.',
    pool_intro: 'Till varje låt väljer Musiksynken en av effekterna här: de som är gjorda för låtens genre och era egna utan genrer turas om, låt för låt. Nya effekter börjar utanför poolen. Lugnt läge använder bara de lugna.',
    pool_in: 'I poolen', pool_out: 'Inte i poolen',
    pool_in_empty: 'Inget i poolen än: slå på en effekt nedan.', pool_out_empty: 'Alla musikeffekter är i poolen.',
    pool_summary: 'Musiksynken väljer bland {n} effekter.',
    pool_summary_one: 'Musiksynken väljer bland 1 effekt.',
    pool_summary_none: 'Inget i poolen: musiksynken har inget att välja bland.',
    pool_calm: '{c} av dem är lugna', pool_calm_one: '1 av dem är lugn', pool_calm_none: 'Ingen av dem är lugn, så Lugnt läge använder alla',
    pool_any: '{a} saknar genrer.', pool_any_one: '1 saknar genrer.', pool_any_none: 'alla har genrer.',
    pool_no_music: 'Inga musikeffekter än. Gör en som snabbeffekt eller i nodstudion.',
    any_genre: 'inga genrer',
    ed_views: 'Redigerare', ed_studio: 'Nodstudio', ed_quick: 'Snabbeffekt',
    link_missing: 'Det finns ingen effekt med id ”{id}” i biblioteket. Den kan ha tagits bort.',
    link_not_graph: '”{name}” är inte gjord med noder, så nodstudion kan inte öppna den. Den finns i biblioteket.',
    editor_empty: 'Ingen effekt öppen i nodstudion.', editor_new: 'Börja på en ny', editor_from_lib: 'eller öppna en från biblioteket',
    nav_docs: 'Dokumentation', nav_outputs: 'Utgångar', nav_more: 'Mer', out_patch: 'Patch', out_power: 'Ström', out_budget: 'Budget', out_sent: 'Skickat',
    nav_inputs: 'Ingångar', in_midi: 'MIDI', in_network: 'OSC och DMX', in_camera: 'Kamera', in_people: 'Personer', in_music: 'Musik',
    import_fx: 'Importera en effekt…', import_fx_hint: 'Lägger till en effekt från en .ledshader-fil i biblioteket i projektet på lamporna ({project}). Inget spelas.',
    export_fx_of: 'Exportera {name} som .ledshader-fil', export_fx: 'Exportera som .ledshader',
    nav_programmer: 'Programmering', nav_timeline: 'Tidslinje', nav_assistant: 'Assistent', setup_assistant: 'Assistent',
    confirm_delete_fx_used: '”{name}” används i showerna {shows}. Klippen visar då ”Effekten saknas” och förblir mörka. Ta bort den ändå?',
    confirm_delete_fx_used1: '”{name}” används i showen {shows}. Klippen visar då ”Effekten saknas” och förblir mörka. Ta bort den ändå?',
  });

  // the Library / FX maker / Settings strings
  Object.assign(I18N.en, {
    settings: 'Settings', close: 'Close', place_settings: 'Place and electricity',
    appearance: 'Appearance', theme_system: 'System', theme_light: 'Light', theme_dark: 'Dark',
    theme_hint: 'System follows the setting of this device. The choice is kept in this browser only.', tips: 'Hover help',
    tips_hint: 'Rest the pointer on something to see what it does. Kept in this browser only', about: 'About', about_version: 'Version {v}',
    about_licence: '© 2026 Goose812. Free software: use, change and share it under the GNU GPL, version 3 or later. It comes without any warranty.', about_source: 'Source code and licence',
    fx_heading: 'Effects', tab_library: 'Library', tab_maker: 'FX maker',
    library_intro: 'Everything the lights can show. Music sync picks from the pool, by genre.', library_intro_nosongs: 'Everything the lights can show.',
    filter: 'Filter', filt_all: 'All', filt_pool: 'In the pool', filt_3d: '3D', filt_yours: 'Yours', filt_live: 'Live data',
    fx_empty: 'Nothing here yet.', play: 'Play', playing: 'Playing', play_label: 'Play {name}',
    in_pool_short: 'In the pool', pool_label: '{name} in the music pool',
    edit: 'Edit', edit_label: 'Edit {name}', copy_fx: 'Make your own (it shows on the lights)', copy_label: 'Make your own version of {name}',
    delete_label: 'Delete {name}', confirm_delete_fx: 'Delete the effect “{name}”?', deleted_fx: 'Deleted “{name}”',
    calm_safe: 'calm', tag_3D: '3D', tag_yours: 'yours', tag_data: 'live data', tag_nodes: 'nodes', node_graph: 'Node graph',
    studio_title: 'Build from scratch', studio_body: 'Wire math, noise, music and album colours together in a node editor, like Unreal’s material editor.', studio_btn: 'Open the node studio',
    src_album: 'Album cover', src_fixed: 'Your colours', src_weather: 'Weather', src_aurora: 'Northern lights',
    src_price: 'Electricity price', src_daylight: 'Daylight',
    src_hint_album: 'The colours of the song that is playing (outside Music sync, the last song).',
    src_hint_data: 'Live colours from {src}, updated every 10 minutes.',
    maker_intro: 'Live: every change here shows on the lights right away. Save to keep it in the library.',
    editing: 'Editing “{name}”', fx_name: 'Name', fx_name_ph: 'e.g. Friday tide', base_animation: 'Base animation',
    colour_source: 'Where the colours come from', music_pool: 'Music pool', in_pool: 'Music sync can pick it',
    in_pool_hint: 'For songs in the genres below. Without genres it takes turns with the other effects for every song',
    genres: 'Genres it suits', genres_ph: 'e.g. jazz, soul, house', save_fx: 'Save to library', save_changes: 'Save changes',
    start_over: 'Start over', saved_fx: 'Saved “{name}” to the library', my_version: '{name} (mine)',
    audio_hint: 'Listens through the cube\u2019s microphone', audio_hint_nocube: 'Listens to the microphone chosen in Inputs \u203a Music', calm_hint: 'No strobes or flashes, everywhere',
    night: 'Night', night_on: 'Dark at night', night_from: 'From', night_to: 'Until', save_night: 'Save night times',
    night_hint: 'The lights fade to dark and the cube turns off, then everything comes back in the morning.', night_hint_nocube: 'The lights fade to dark, then everything comes back in the morning.',
    night_dark: 'Night: dark until {end}.', night_lit: 'Lit up for the night until {until}.',
    light_hour: 'Light up for an hour', go_dark: 'Go dark now', night_saved: 'Night times saved', night_in: 'Night in {project}',
    night_off_here: 'Turn Night off for {project}', night_is_off: 'Night is off for {project}', night_is_on: 'Night is on for {project}',
    dmx_1: '1 DMX fixture: in Outputs > Patch.', dmx_n: '{n} DMX fixtures: in Outputs > Patch.', dmx_open: 'Open Patch',
    // Calm per project (phase 10): the button names the project on the lights; the Live banner says what holds it
    lc_calm_times: 'changed when Calm is on in {x}', lc_strobe: 'changed the strobe limit in {x}', lc_delays: 'changed the delays in {x}', lc_delay_test: 'started measuring the light’s delay', calm_hint_in: 'No strobes or flashes in {project}', calm_off_in: 'Calm is off in {project}: strobes and flashes are allowed',
    calm_note_schedule_on: 'Calm is on until {until}, set by a time window in Settings.',
    calm_note_schedule_off: 'Calm is off until {until}, set by a time window in Settings: strobes and flashes are allowed.',
    calm_note_held_on: 'Calm was turned on by hand and stays on until {until}, when its time window ends.',
    calm_note_held_off: 'Calm was turned off by hand and stays off until {until}, when its time window ends.',
    calm_note_show_on: 'The show “{name}” turned Calm on until it stops.',
    calm_note_show_off: 'The show “{name}” turned Calm off until it stops: strobes and flashes are allowed.',
    calm_note_open: 'Calm settings',
    // Settings > Calm (beside Night): the project on the lights' switch and time windows
    calm_in: 'Calm in {project}', calm_in_other: 'Calm in {project} (not on the lights)', calm_set_label: 'No strobes or flashes',
    calm_now_preview: 'Now: {state} (in previews in the editor and Timeline)',
    calm_set_hint: 'Shows fade for at least 0.3 s, faders and buttons are eased, Music sync picks calm effects, and effects Claude plays are measured and limited. Off: nothing is softened.',
    calm_set_hint_nosongs: 'Shows fade for at least 0.3 s, faders and buttons are eased, and effects Claude plays are measured and limited. Off: nothing is softened.',
    calm_times_hint: 'Time windows set Calm for part of the day; outside them the switch above applies. A window may pass midnight. Pressing Calm inside a window holds until that window ends.',
    calm_from: 'From', calm_to: 'Until', calm_then: 'Calm', calm_add: 'Add a time window', calm_remove: 'Remove time window {n}',
    calm_window_n: 'Time window {n}', calm_save: 'Save Calm', calm_saved: 'Calm saved for {name}.', calm_max: 'At most 4 time windows.',
    calm_st_on: 'on', calm_st_off: 'off', calm_now_manual: 'Now: {state}', calm_now_schedule: 'Now: {state} (time window until {until})',
    calm_now_held: 'Now: {state} (held until {until})', calm_now_show: 'Now: {state} (set by the show until it stops)',
    e_calm_time: 'Time window {n}: {field} must be a time like 22:00.', e_calm_same: 'Time window {n} starts and ends at the same time.',
  });
  Object.assign(I18N.sv, {
    settings: 'Inställningar', close: 'Stäng', place_settings: 'Plats och el',
    appearance: 'Utseende', theme_system: 'System', theme_light: 'Ljust', theme_dark: 'Mörkt',
    theme_hint: 'System följer inställningen på den här enheten. Valet sparas bara i den här webbläsaren.', tips: 'Hjälp vid pekaren',
    tips_hint: 'Håll pekaren stilla över något för att se vad det gör. Sparas bara i den här webbläsaren', about: 'Om', about_version: 'Version {v}',
    about_licence: '© 2026 Goose812. Fri programvara: använd, ändra och dela den enligt GNU GPL, version 3 eller senare. Den kommer utan någon garanti.', about_source: 'Källkod och licens',
    fx_heading: 'Effekter', tab_library: 'Bibliotek', tab_maker: 'FX-verkstad',
    library_intro: 'Allt lamporna kan visa. Musiksynken väljer ur poolen, efter genre.', library_intro_nosongs: 'Allt lamporna kan visa.',
    filter: 'Filter', filt_all: 'Alla', filt_pool: 'I poolen', filt_3d: '3D', filt_yours: 'Dina', filt_live: 'Livedata',
    fx_empty: 'Inget här än.', play: 'Spela', playing: 'Spelas', play_label: 'Spela {name}',
    in_pool_short: 'I poolen', pool_label: '{name} i musikpoolen',
    edit: 'Ändra', edit_label: 'Ändra {name}', copy_fx: 'Gör en egen (den syns på lamporna)', copy_label: 'Gör en egen version av {name}',
    delete_label: 'Ta bort {name}', confirm_delete_fx: 'Ta bort effekten ”{name}”?', deleted_fx: 'Tog bort ”{name}”',
    calm_safe: 'lugn', tag_3D: '3D', tag_yours: 'din', tag_data: 'livedata', tag_nodes: 'noder', node_graph: 'Nodgraf',
    studio_title: 'Bygg från grunden', studio_body: 'Koppla ihop matte, brus, musik och skivfärger i en nodeditor, som Unreals materialeditor.', studio_btn: 'Öppna nodstudion',
    src_album: 'Skivomslaget', src_fixed: 'Dina färger', src_weather: 'Vädret', src_aurora: 'Norrsken',
    src_price: 'Elpriset', src_daylight: 'Dagsljuset',
    src_hint_album: 'Färgerna från låten som spelas (utanför musiksynken: senaste låten).',
    src_hint_data: 'Levande färger från {src}, uppdateras var 10:e minut.',
    maker_intro: 'Live: varje ändring här syns på lamporna direkt. Spara för att ha kvar den i biblioteket.',
    editing: 'Ändrar ”{name}”', fx_name: 'Namn', fx_name_ph: 't.ex. Fredagstidvatten', base_animation: 'Grundanimation',
    colour_source: 'Var färgerna kommer ifrån', music_pool: 'Musikpoolen', in_pool: 'Musiksynken får välja den',
    in_pool_hint: 'För låtar i genrerna nedan. Utan genrer turas den om med de andra effekterna till alla låtar',
    genres: 'Genrer den passar', genres_ph: 't.ex. jazz, soul, house', save_fx: 'Spara i biblioteket', save_changes: 'Spara ändringarna',
    start_over: 'Börja om', saved_fx: 'Sparade ”{name}” i biblioteket', my_version: '{name} (min)',
    audio_hint: 'Lyssnar genom kubens mikrofon', audio_hint_nocube: 'Lyssnar på mikrofonen som är vald i Ingångar \u203a Musik', calm_hint: 'Inga stroboskop eller blixtar, någonstans',
    night: 'Natt', night_on: 'Mörkt på natten', night_from: 'Från', night_to: 'Till', save_night: 'Spara nattiderna',
    night_hint: 'Lamporna tonar ner till mörker och kuben stängs av, sedan kommer allt tillbaka på morgonen.', night_hint_nocube: 'Lamporna tonar ner till mörker, sedan kommer allt tillbaka på morgonen.',
    night_dark: 'Natt: mörkt till {end}.', night_lit: 'Tänt i natt till {until}.',
    light_hour: 'Tänd en timme', go_dark: 'Släck igen', night_saved: 'Nattiderna sparade', night_in: 'Natt i {project}',
    night_off_here: 'Stäng av Natt för {project}', night_is_off: 'Natt är av för {project}', night_is_on: 'Natt är på för {project}',
    dmx_1: '1 DMX-armatur: i Utgångar > Patch.', dmx_n: '{n} DMX-armaturer: i Utgångar > Patch.', dmx_open: 'Öppna Patch',
    lc_calm_times: 'ändrade när Lugnt är på i {x}', lc_strobe: 'ändrade stroboskopgränsen i {x}', lc_delays: 'ändrade fördröjningarna i {x}', lc_delay_test: 'började mäta ljusets fördröjning', calm_hint_in: 'Inga stroboskop eller blixtar i {project}', calm_off_in: 'Lugnt är av i {project}: stroboskop och blixtar är tillåtna',
    calm_note_schedule_on: 'Lugnt är på till {until}, enligt ett tidsfönster under Inställningar.',
    calm_note_schedule_off: 'Lugnt är av till {until}, enligt ett tidsfönster under Inställningar: stroboskop och blixtar är tillåtna.',
    calm_note_held_on: 'Lugnt slogs på för hand och är på till {until}, när tidsfönstret slutar.',
    calm_note_held_off: 'Lugnt stängdes av för hand och är av till {until}, när tidsfönstret slutar.',
    calm_note_show_on: 'Showen ”{name}” slog på Lugnt tills den stoppas.',
    calm_note_show_off: 'Showen ”{name}” stängde av Lugnt tills den stoppas: stroboskop och blixtar är tillåtna.',
    calm_note_open: 'Inställningar för Lugnt',
    calm_in: 'Lugnt i {project}', calm_in_other: 'Lugnt i {project} (inte på lamporna)', calm_set_label: 'Inga stroboskop eller blixtar',
    calm_now_preview: 'Nu: {state} (i förhandsvisningar i editorn och tidslinjen)',
    calm_set_hint: 'Shower tonar i minst 0,3 s, reglage och knappar mjukas upp, musiksynken väljer lugna effekter, och effekter som Claude spelar mäts och begränsas. Av: inget mjukas upp.',
    calm_set_hint_nosongs: 'Shower tonar i minst 0,3 s, reglage och knappar mjukas upp, och effekter som Claude spelar mäts och begränsas. Av: inget mjukas upp.',
    calm_times_hint: 'Tidsfönster bestämmer Lugnt under en del av dygnet; utanför dem gäller reglaget ovan. Ett fönster kan gå över midnatt. Ett tryck på Lugnt inom ett fönster gäller tills fönstret slutar.',
    calm_from: 'Från', calm_to: 'Till', calm_then: 'Lugnt', calm_add: 'Lägg till ett tidsfönster', calm_remove: 'Ta bort tidsfönster {n}',
    calm_window_n: 'Tidsfönster {n}', calm_save: 'Spara Lugnt', calm_saved: 'Lugnt sparat för {name}.', calm_max: 'Högst 4 tidsfönster.',
    calm_st_on: 'på', calm_st_off: 'av', calm_now_manual: 'Nu: {state}', calm_now_schedule: 'Nu: {state} (tidsfönster till {until})',
    calm_now_held: 'Nu: {state} (gäller till {until})', calm_now_show: 'Nu: {state} (bestämt av showen tills den stoppas)',
    e_calm_time: 'Tidsfönster {n}: {field} måste vara en tid som 22:00.', e_calm_same: 'Tidsfönster {n} börjar och slutar på samma tid.',
  });
  const SOURCES = ['album', 'fixed', 'weather', 'aurora', 'price', 'daylight'];
  const GENRE_SUGGESTIONS = ['electronic', 'house', 'techno', 'ambient', 'jazz', 'soul', 'funk', 'hip-hop', 'r&b', 'rock', 'indie', 'pop', 'classical', 'folk'];
  const FILTERS = ['all', 'pool', '3d', 'yours', 'live'];
  const icon = (name, cls) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'ic' + (cls ? ' ' + cls : ''));
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#i-' + name);
    svg.appendChild(use);
    return svg;
  };
  const CORE_MODES = ['music', 'manual', 'off', 'wled'];
  const FUN_FALLBACK = ['weather', 'aurora', 'price', 'daylight'];
  const PALETTES = [                                // colour-ok: light colours (the palettes sent to the lights)
    { id: 'christmas', colors: ['#ff1a1a', '#14c828', '#ffdca8'] },   // colour-ok
    { id: 'sunset', colors: ['#ff6b35', '#ff3d6e', '#ffb627', '#8e3bff'] },   // colour-ok
    { id: 'ocean', colors: ['#00b4d8', '#0057d9', '#48e5c2', '#90e0ef'] },   // colour-ok
    { id: 'forest', colors: ['#2d8a4e', '#8fd14f', '#d4a373', '#1b4332'] },   // colour-ok
    { id: 'candle', colors: ['#ff9a3c', '#ffcf70', '#ff5e1a'] },   // colour-ok
    { id: 'neon', colors: ['#ff00a0', '#00f0ff', '#c6ff3d', '#7b2dff'] },   // colour-ok
    { id: 'pastel', colors: ['#ffb5c2', '#b5d8ff', '#c9f2c7', '#fff1b5', '#d9c2ff'] },   // colour-ok
  ];
  const CITIES = [
    { name: 'Stockholm', lat: 59.3293, lon: 18.0686, area: 'SE3' },
    { name: 'Göteborg', lat: 57.7089, lon: 11.9746, area: 'SE3' },
    { name: 'Malmö', lat: 55.605, lon: 13.0038, area: 'SE4' },
  ];

  // ================================================================ utils
  const $ = (id) => document.getElementById(id);
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const arr = (v) => (Array.isArray(v) ? v : []);
  const str = (v) => (typeof v === 'string' ? v : (typeof v === 'number' && isFinite(v) ? String(v) : ''));
  const num = (v, lo, hi, dflt) => {
    const n = typeof v === 'number' ? v : parseFloat(v);
    return isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
  };
  const clamp01 = (x) => Math.min(1, Math.max(0, x));
  const store = {
    get(k) { try { return localStorage.getItem('roomlights.' + k); } catch (e) { return null; } },
    set(k, v) { try { if (v == null || v === '') localStorage.removeItem('roomlights.' + k); else localStorage.setItem('roomlights.' + k, v); } catch (e) { /* private mode */ } },
  };

  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') e.className = v;
        else if (k === 'text') e.textContent = v;
        else if (k === 'style') e.style.cssText = v;
        else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
        else e.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid);
    return e;
  }

  function normHex(c) {
    if (typeof c !== 'string') return null;
    let m = /^#?([0-9a-f]{6})$/i.exec(c.trim());
    if (m) return '#' + m[1].toLowerCase();
    m = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(c.trim());
    if (m) return ('#' + m[1] + m[1] + m[2] + m[2] + m[3] + m[3]).toLowerCase();
    return null;
  }
  const hexList = (v) => arr(v).map(normHex).filter(Boolean).slice(0, 8);
  const hexToRgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

  function safeUrl(u) {
    if (typeof u !== 'string' || !u) return '';
    try {
      const url = new URL(u, location.href);
      return (url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'data:') ? url.href : '';
    } catch (e) { return ''; }
  }

  // ================================================================ i18n
  let lang = (() => {
    const saved = store.get('lang');
    if (saved === 'sv' || saved === 'en') return saved;
    const first = (navigator.languages && navigator.languages[0]) || navigator.language || 'en';
    return /^sv\b/i.test(first) ? 'sv' : 'en';
  })();

  // what this installation has (install.js): the light cube, and Music sync with everything that belongs to it
  const Install = window.Install;
  const songsOff = () => Install.known() && !Install.songs();
  function has(key) { return Object.prototype.hasOwnProperty.call(I18N[lang], key); }
  function t(key, vars) {
    // <key>_nosongs, <key>_nocube: the text where there is no Music sync, or no cube
    if (!Install.songs() && has(key + '_nosongs')) key += '_nosongs'; else if (!Install.cube() && has(key + '_nocube')) key += '_nocube';
    let s = has(key) ? I18N[lang][key] : (I18N.en[key] != null ? I18N.en[key] : key);
    if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : m));
    return s;
  }

  function applyStaticStrings() {
    document.documentElement.lang = lang;
    document.title = t('appTitle');
    document.querySelectorAll('[data-i18n]').forEach((n) => { n.textContent = t(n.dataset.i18n); });
    document.querySelectorAll('[data-i18n-attr]').forEach((n) => {
      n.dataset.i18nAttr.split(';').forEach((pair) => {
        const [attr, key] = pair.split(':');
        if (attr && key) n.setAttribute(attr.trim(), t(key.trim()));
      });
    });
    const lb = $('langBtnText');
    lb.textContent = t('lang_other');
    lb.lang = t('lang_other_code');
    $('langBtn').setAttribute('aria-label', t('lang_switch_label'));
    $('langBtn').lang = t('lang_other_code');
    // price area option labels
    Array.from($('priceArea').options).forEach((o) => { o.textContent = t(o.value); });
  }

  // names that may come from the server (English) but have Swedish copies here
  function modeInfo(id) {
    return (S && S.modes.find((m) => m.id === id)) || null;
  }
  function modeName(id) {
    const m = modeInfo(id);
    if (lang === 'en') return (m && m.name) || t('mode_' + id) || id;
    return has('mode_' + id) ? t('mode_' + id) : ((m && m.name) || id);
  }
  function modeDesc(id) {
    const m = modeInfo(id);
    if (lang !== 'en' && has('mdesc_' + id)) return t('mdesc_' + id);
    return (m && m.description) || '';
  }
  function sceneName(sc) { return lang !== 'en' && has('scene_' + sc.id) ? t('scene_' + sc.id) : (sc.name || sc.id); }
  function sceneDesc(sc) { return lang !== 'en' && has('sdesc_' + sc.id) ? t('sdesc_' + sc.id) : sc.description; }
  function tagName(tag) { return lang !== 'en' && has('tag_' + tag) ? t('tag_' + tag) : tag; }

  function colourName(hex) {
    const [r, g, b] = hexToRgb(hex).map((v) => v / 255);
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    if (mx < 0.12) return t('c_black');
    if (d < 0.12) return l > 0.8 ? t('c_white') : t('c_grey');
    let h;
    if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
    const bands = [[15, 'red'], [40, 'orange'], [65, 'yellow'], [95, 'lime'], [150, 'green'], [175, 'teal'],
      [200, 'cyan'], [255, 'blue'], [290, 'purple'], [340, 'pink'], [361, 'red']];
    const name = t('c_' + bands.find((x) => h < x[0])[1]);
    if (l > 0.75) return t('c_light', { c: name });
    if (l < 0.25) return t('c_dark', { c: name });
    return name;
  }

  function swatches(colors, extraClass) {
    const list = hexList(colors);
    if (!list.length) return null;
    const names = list.map(colourName);
    return el('div', { class: 'swatches' + (extraClass ? ' ' + extraClass : ''), role: 'img', 'aria-label': t('colours_label', { list: names.join(', ') }) },
      list.map((c, i) => el('span', { class: 'swatch', style: 'background:' + c, title: names[i] + ' ' + c })));
  }

  function factsList(facts) {
    const items = arr(facts).filter(isObj).map((f) => ({ label: str(f.label), value: str(f.value) })).filter((f) => f.label || f.value);
    if (!items.length) return null;
    const frag = document.createDocumentFragment();
    items.slice(0, 8).forEach((f) => frag.append(el('div', { class: 'fact' }, el('dt', { text: f.label }), el('dd', { text: f.value }))));
    return frag;
  }

  // ================================================================ state
  let S = null;                 // last normalized server state
  let firstState = true;
  let lastChangeKey = '';
  const ui = {
    route: null,                  // set by applyRoute at boot
    studioClosed: false,
    nightDirty: false,
    filter: 'all',
    maker: { id: null, name: '', source: 'fixed', genres: '', pool: false },
    name: (store.get('name') || '').slice(0, 40),
    lastOn: 'manual',           // mode to return to when turning back on
    lastNonMusic: 'manual',     // mode to return to when music sync is switched off
    live: null,
    localUntil: {},             // field -> timestamp: don't let incoming state overwrite a control you're touching
    pendingManual: {},
    settingsDirty: false,
    flashing: {},               // mac -> until (ms) while an identify flash runs
    scanPending: false,
    sigs: {},
  };
  const reduceMotion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  function normManual(m) {
    m = isObj(m) ? m : {};
    const colors = hexList(m.colors).slice(0, 5);
    return {
      scene: str(m.scene) || 'glow',
      colors: colors.length ? colors : ['#ff9a3c'],      // colour-ok: the default light colour
      speed: num(m.speed, 0, 100, 50),
      energy: num(m.energy, 0, 100, 50),
      audio: !!m.audio,
      source: SOURCES.includes(m.source) ? m.source : 'fixed',
      name: str(m.name).slice(0, 40),
      fx: str(m.fx),
    };
  }
  function normFx(f) {
    return {
      id: str(f.id), name: str(f.name).slice(0, 60) || str(f.id), description: str(f.description).slice(0, 160),
      kind: f.kind === 'ambient' ? 'ambient' : 'music', scene: str(f.scene), source: SOURCES.includes(f.source) ? f.source : 'album',
      colors: hexList(f.colors).slice(0, 5), speed: num(f.speed, 0, 100, 50), energy: num(f.energy, 0, 100, 50), audio: !!f.audio,
      genres: arr(f.genres).map(str).filter(Boolean).slice(0, 12), tags: arr(f.tags).map(str).filter(Boolean).slice(0, 4),
      builtin: !!f.builtin, pool: !!f.pool, calm_safe: f.calm_safe !== false,
      graph: isObj(f.graph) && Array.isArray(f.graph.nodes) ? f.graph : null,
      refs: normRefs(f),
    };
  }
  // the names an imported effect carries for its groups and controls (from the .ledshader file), so the studio
  // can say "Missing: Ring" instead of an id. -> {groups: {id: name}, controls: {id: name}} or null.
  // The server sends fx._refs = {groups: [{id, name}], controls: [{id, name, kind}]} (ids as in the graph,
  // "missing:<id>" ones included); a map {id: name} is read too.
  const REF_KEYS = ['_refs', 'refs'];
  function normRefs(f) {
    const src = REF_KEYS.map((k) => f[k]).find(isObj);
    if (!src) return null;
    const map = (v) => {
      const out = {};
      if (Array.isArray(v)) for (const x of v) { if (isObj(x) && str(x.id) && str(x.name)) out[str(x.id).slice(0, 80)] = str(x.name).slice(0, 60); }
      else if (isObj(v)) for (const [k, x] of Object.entries(v)) { const nm = isObj(x) ? str(x.name) : str(x); if (k && nm) out[k.slice(0, 80)] = nm.slice(0, 60); }
      return out;
    };
    const r = { groups: map(src.groups), controls: map(src.controls) };
    return Object.keys(r.groups).length || Object.keys(r.controls).length ? r : null;
  }
  // Music sync's "My own colours" (POST /api/music/colors)
  function normOwn(m) {
    m = isObj(m) ? m : {};
    const colors = hexList(m.colors).slice(0, 5);
    return { on: m.on === true, colors: colors.length ? colors : PALETTES[0].colors.slice() };
  }
  function normStatus(s) {
    s = isObj(s) ? s : {};
    return {
      title: str(s.title), subtitle: str(s.subtitle), colors: hexList(s.colors), image: safeUrl(s.image),
      facts: arr(s.facts).filter(isObj),
    };
  }
  function normDevice(d) {
    const mac = str(d.mac).trim();
    return {
      mac, ip: str(d.ip), name: str(d.name).slice(0, 80) || str(d.ip) || mac || '?',
      online: d.online === true,
      strips: num(d.strips, 0, 99, null), leds: num(d.leds, 0, 100000, null), version: str(d.version).slice(0, 20),
      adopted: d.adopted !== false,
      here: d.here === true,                           // sent to this same computer (said instead of the address over the internet)
      dmx: d.dmx === true,                             // a DMX fixture of the project: Outputs > Patch has it
      virtual: d.virtual === true,                     // a project's simulated light: never online, never missed
      net: /^n-/.test(mac),                            // Art-Net or sACN: it never reports back, so no online or offline
    };
  }
  function norm(raw) {
    const o = isObj(raw) ? raw : {};
    const st = isObj(o.settings) ? o.settings : {};
    const loc = isObj(st.location) ? st.location : {};
    const lc = isObj(o.last_change) ? o.last_change : null;
    return {
      mode: str(o.mode),
      modes: arr(o.modes).filter(isObj).map((m) => ({ id: str(m.id), name: str(m.name), description: str(m.description) })).filter((m) => m.id),
      status: normStatus(o.status),
      manual: normManual(o.manual),
      brightness: num(o.brightness, 0, 100, 80),
      scenes: arr(o.scenes).filter(isObj).map((s) => ({
        id: str(s.id), name: str(s.name), description: str(s.description), tags: arr(s.tags).map(str).filter(Boolean).slice(0, 4),
      })).filter((s) => s.id),
      presets: arr(o.presets).filter(isObj).map((p) => ({
        id: str(p.id), name: str(p.name) || str(p.id), emoji: str(p.emoji).slice(0, 8) || '💡',
        builtin: !!p.builtin, settings: normManual(p.settings),
      })).filter((p) => p.id),
      settings: {
        location: { name: str(loc.name), lat: num(loc.lat, -90, 90, null), lon: num(loc.lon, -180, 180, null) },
        price_area: /^SE[1-4]$/.test(str(st.price_area)) ? st.price_area : 'SE3',
      },
      devices: arr(o.devices).filter(isObj).map(normDevice),
      discovered: arr(o.discovered).filter(isObj).map(normDevice),
      scanning: o.scanning === true,
      last_scan: num(o.last_scan, 0, 1e13, 0),
      last_change: lc ? { by: str(lc.by), what: str(lc.what), at: num(lc.at, 0, 1e13, 0) } : null,
      calm: o.calm !== false,
      // Calm per project: the setting (calm_on, calm_times) and why the value in effect applies (docs/projects.md "Calm")
      calm_on: o.calm_on !== false,
      calm_times: arr(o.calm_times).filter(isObj),
      strobe_limit: isObj(o.strobe_limit) ? o.strobe_limit : null, delays: isObj(o.delays) ? o.delays : null,      // (venue.js)
      calm_why: ['manual', 'schedule', 'held', 'show'].includes(o.calm_why) ? o.calm_why : 'manual',
      calm_until: num(o.calm_until, 0, 1e13, null),
      music_colors: normOwn(o.music_colors),
      night: (() => {
        const n = isObj(o.night) ? o.night : {};
        const hm = (v, d) => (/^\d{2}:\d{2}$/.test(str(v)) ? str(v) : d);
        return { on: n.on !== false, start: hm(n.start, '22:00'), end: hm(n.end, '08:00'), active: n.active === true,
          lit_until: num(n.lit_until, 0, 1e13, null) };
      })(),
      fx: arr(o.fx).filter(isObj).map(normFx).filter((f) => f.id),
      fx_now: str(o.fx_now),
      // the project on the lights (projects.py); an answer without one: the last that was known
      project: isObj(o.project) && str(o.project.id)
        ? { id: str(o.project.id), name: str(o.project.name), office: o.project.office === true }
        : Install.office() ? { id: 'office', name: '', office: true } : { id: Install.lights(), name: S ? S.project.name : '', office: false },
      client: { remote: isObj(o.client) && o.client.remote === true },
      // the show on the lights (phase 5): undefined when this answer didn't say (a write's reply), else null or the object
      show: Object.prototype.hasOwnProperty.call(o, 'show') ? (isObj(o.show) ? o.show : null) : undefined,
      recording: isObj(o.recording) ? o.recording : null,      // what plays or is being made (recording.js); null: a server without
      layers: isObj(o.layers) ? o.layers : null,      // Live's layers (layers.js checks them)
      // project id -> saves of its controls since the server started (Inputs reloads them when the number moves)
      controls_rev: isObj(o.controls_rev) ? Object.fromEntries(Object.entries(o.controls_rev).filter((e) => Number.isFinite(e[1]))) : {},
      // phase 14c: the same for groups and shows; null: a server that doesn't count them (saves then go without a rev: saves.js)
      groups_rev: isObj(o.groups_rev) ? Object.fromEntries(Object.entries(o.groups_rev).filter((e) => Number.isFinite(e[1]))) : null,
      shows_rev: isObj(o.shows_rev) ? Object.fromEntries(Object.entries(o.shows_rev).filter((e) => Number.isFinite(e[1]))) : null,
      // the assistant (assistant.js); null: none here (an older server, or away from its network)
      assistant: isObj(o.assistant) ? { rev: num(o.assistant.rev, 0, 1e15, 0), live: o.assistant.live === true, terminal: str(o.assistant.terminal) || 'off' } : null,
      // the programmer (programmer.js) of the project on the lights; null: none here (an older server, or away from its network)
      programmer: isObj(o.programmer) ? { rev: num(o.programmer.rev, 0, 1e15, 0), live: o.programmer.live === true, holds: num(o.programmer.holds, 0, 1e6, 0), looks: num(o.programmer.looks, 0, 1e15, null), look_name: str(o.programmer.look_name) || null, look: isObj(o.programmer.look) || typeof o.programmer.look === 'string' ? o.programmer.look : null,
        plays: Array.isArray(o.programmer.plays) ? o.programmer.plays.filter((p) => isObj(p) && typeof p.key === 'string') : [], page: str(o.programmer.page) || null } : null,
      inputs_rev: isObj(o.inputs_rev) ? Object.fromEntries(Object.entries(o.inputs_rev).filter((e) => Number.isFinite(e[1]))) : {},
      // phase 11: saves of each project's hands.json (Inputs > Camera reloads when it moves), and whether a camera is on
      hands_rev: isObj(o.hands_rev) ? Object.fromEntries(Object.entries(o.hands_rev).filter((e) => Number.isFinite(e[1]))) : {},
      hands_on: o.hands_on === true,
      // phase 13: saves of each project's projection section (Setup › Projection, Timeline and Inputs reload when it moves)
      projection_rev: isObj(o.projection_rev) ? Object.fromEntries(Object.entries(o.projection_rev).filter((e) => Number.isFinite(e[1]))) : {},
    };
  }

  const isLocal = (field) => (ui.localUntil[field] || 0) > Date.now();
  const markLocal = (field, ms) => { ui.localUntil[field] = Date.now() + (ms || 1500); };

  function applyState(raw) {
    if (!isObj(raw)) return;
    let next;
    const other = Install.take(raw);                   // (first: the rest reads it)
    try { next = norm(raw); } catch (e) { console.warn('bad state', e); return; }
    if (isLocal('calm')) next.calm = ui.calmWant;      // a slow, older state mustn't undo a tap on Calm
    if (isLocal('own') && ui.ownWant) next.music_colors = ui.ownWant;   // the same while a colour is being picked
    if (S) for (const k of ['groups_rev', 'shows_rev', 'assistant', 'programmer']) if (next[k] === null) next[k] = S[k];      // (a write's answer may leave them out)
    const prevProject = S && S.project ? S.project.id : null;
    const prevDevs = S ? devSig(S) : null;
    S = next;
    const ver = isObj(raw.install) && typeof raw.install.version === 'string' ? raw.install.version : null;
    if (ver) { $('aboutVersion').textContent = t('about_version', { v: ver }); $('aboutVersion').hidden = false; }
    if (other) applyInstall();
    // another project on the lights, or its devices changed (a strip added or removed): reload its tubes
    if (prevProject && (prevProject !== S.project.id || prevDevs !== devSig(S))) loadLayout();
    if (window.Projects) { try { window.Projects.onState(); } catch (e) { console.error(e); } }
    if (studio && studio.onState) { try { studio.onState(); } catch (e) { console.error(e); } }   // another project on the lights
    if (window.Inputs) { try { window.Inputs.onState(); } catch (e) { console.error(e); } }
    if (window.Recording) { try { window.Recording.onState(); } catch (e) { console.error(e); } }    // (before the Timeline, whose button says what it knows)
    if (window.Timeline) { try { window.Timeline.onState(); } catch (e) { console.error(e); } }
    if (window.Outputs) { try { window.Outputs.onState(); } catch (e) { console.error(e); } }
    if (window.Docs) { try { window.Docs.onState(); } catch (e) { console.error(e); } }
    if (window.Layers) window.Layers.onState();
    if (window.Assistant) { try { window.Assistant.onState(); } catch (e) { console.error(e); } }
    if (window.Programmer) { try { window.Programmer.onState(); } catch (e) { console.error(e); } }
    if (window.Playback) { try { window.Playback.onState(); } catch (e) { console.error(e); } }
    if (window.ProjectionLive) { try { window.ProjectionLive.onState(); } catch (e) { console.error(e); } }
    const known = S.modes.length ? S.modes.some((m) => m.id === S.mode) : (CORE_MODES.includes(S.mode) || FUN_FALLBACK.includes(S.mode));
    if (known && S.mode !== 'off' && S.mode !== 'show' && S.mode !== 'recording') ui.lastOn = S.mode;
    if (known && !['music', 'off', 'wled', 'show', 'recording'].includes(S.mode)) ui.lastNonMusic = S.mode;
    const lc = S.last_change;
    const key = lc ? lc.by + '|' + lc.what + '|' + lc.at : '';
    if (!firstState && key && key !== lastChangeKey && !(window.Assistant && window.Assistant.undoing())) announce(lastChangeText(lc));
    lastChangeKey = key;
    if (firstState) firstState = false;
    renderAll();
    if (ui.studioWaiting) applyRoute();           // the Editor was waiting for the effects to reopen the last one
  }

  const funModes = () => {
    // "show" starts only from the Timeline (POST /api/mode refuses it): never a plain mode button
    const ids = S && S.modes.length ? S.modes.map((m) => m.id).filter((id) => !CORE_MODES.includes(id) && id !== 'show') : FUN_FALLBACK;
    return ids.length ? ids : FUN_FALLBACK;
  };
  const isFun = (id) => !!id && funModes().includes(id);

  // ================================================================ network
  let writeSeq = 0;
  async function api(method, path, body) {
    const opts = { method, headers: { Accept: 'application/json' }, cache: 'no-store' };
    let url = path;
    if (method !== 'GET') {
      const b = Object.assign({}, body || {});
      if (ui.name) b.by = ui.name;
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(b);
      // the backend reads "by" for DELETE from the query string (DELETE bodies are unusual)
      if (method === 'DELETE' && ui.name) url += (url.includes('?') ? '&' : '?') + 'by=' + encodeURIComponent(ui.name);
    }
    const seq = method === 'GET' ? writeSeq : ++writeSeq;
    let res;
    try {
      res = await fetch(url, opts);
    } catch (e) {
      if (method !== 'GET') toast(t('error_network'), true);
      throw e;
    }
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) {
      const det = data && data.detail;
      const msg = (typeof det === 'string' ? det : det && typeof det.message === 'string' ? det.message : '') || String(res.status);
      // 409 with a list of shows: an effect a show uses (the caller asks, then deletes with force)
      const used = res.status === 409 && det && typeof det === 'object' && Array.isArray(det.shows);
      if (method !== 'GET' && !used) { toast(t('error_server', { msg }), true); refreshState(); }
      const err = new Error(msg); err.status = res.status; err.detail = det;
      throw err;
    }
    // a newer write is already in flight: its answer (or the WebSocket) will bring fresher state
    if (data && seq === writeSeq) applyState(data);
    return data;
  }
  const write = (method, path, body) => api(method, path, body).catch(() => null);
  function refreshState() {
    api('GET', '/api/state')
      .then(() => { if (pollTimer && ui.conn !== 'live') setConn('polling'); })
      .catch(() => { if (pollTimer && ui.conn !== 'live') setConn('down'); });
  }

  // ---- WebSocket with backoff, polling fallback
  let ws = null, wsTries = 0, wsTimer = null, pollTimer = null, lastMsgAt = 0, wsOpened = false;
  ui.conn = 'connecting';

  function setConn(stateName) {
    ui.conn = stateName;
    const c = $('conn');
    c.dataset.state = stateName;
    $('connText').textContent = t('conn_' + stateName);
    c.title = stateName === 'connecting' ? '' : t('conn_title_' + stateName);
    if (POP) {                                             // (a window of its own has no sidebar: it says when what it shows is old)
      const p = $('popConn'), bad = stateName === 'down' || stateName === 'polling';
      p.dataset.state = stateName; p.hidden = !bad;
      if (bad !== !!p.firstChild || (bad && p.lastChild.textContent !== t('conn_' + stateName))) p.replaceChildren(...(bad ? [Object.assign(document.createElement('span'), { className: 'conn-dot' }), t('conn_' + stateName)] : []));
    }
  }

  function connectWS() {
    clearTimeout(wsTimer);
    if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
    let sock;
    try {
      sock = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
    } catch (e) { scheduleReconnect(); return; }
    ws = sock;
    sock.onopen = () => {
      wsTries = 0; lastMsgAt = Date.now(); setConn('live'); stopPolling();
      if (window.OffLimits) window.OffLimits.forget();      // (each connection hears of it from the start, and nothing when there is nothing)
      if (wsOpened) onReconnected();                  // (the server may have restarted: projection revs start again)
      wsOpened = true;
    };
    sock.onmessage = (ev) => {
      lastMsgAt = Date.now();
      let m;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (!isObj(m)) return;
      try {
        if (m.type === 'state') applyState(m.state);
        else if (m.type === 'live') onLive(m);
        else if (m.type === 'projection') onProjection(m);
        else if (m.type === 'projection_doc') onProjectionDoc(m);
      } catch (e) { console.error(e); }
    };
    sock.onclose = () => {
      if (ws !== sock) return;
      ws = null;
      if (ui.conn === 'live' || ui.conn === 'connecting') setConn('polling');
      startPolling();
      scheduleReconnect();
    };
    sock.onerror = () => { try { sock.close(); } catch (e) { /* ignore */ } };
  }
  // phase 13: what plays on a project's projection surfaces changed ({"type": "projection", "pid", "live"})
  function onProjection(m) {
    if (typeof m.pid !== 'string' || !isObj(m.live)) return;
    const to = [[window.ProjectionEditor, 'onLive'], [window.ProjectionLive, 'onLive'], [window.Inputs, 'onProjection']];   // (the editor, Live's panel, the pads' lights)
    for (const [M, fn] of to) if (M && typeof M[fn] === 'function') { try { M[fn](m); } catch (e) { console.error(e); } }
  }
  // a project's projection setup was saved ({"type": "projection_doc", "pid", "rev"}): whoever shows it reads it again
  function onProjectionDoc(m) {
    if (typeof m.pid !== 'string' || !Number.isFinite(m.rev)) return;
    const to = [[window.ProjectionEditor, 'onDoc'], [window.ProjectionLive, 'onDoc'], [window.Timeline, 'onProjectionDoc'], [window.Inputs, 'onProjectionDoc']];
    for (const [M, fn] of to) if (M && typeof M[fn] === 'function') { try { M[fn](m); } catch (e) { console.error(e); } }
  }
  function onReconnected() {
    for (const M of [window.ProjectionEditor, window.ProjectionLive]) if (M && typeof M.onReconnect === 'function') { try { M.onReconnect(); } catch (e) { console.error(e); } }
  }
  function scheduleReconnect() {
    clearTimeout(wsTimer);
    const delay = Math.min(15000, 1000 * Math.pow(2, wsTries++)) * (0.75 + Math.random() * 0.5);
    wsTimer = setTimeout(connectWS, delay);
  }
  function startPolling() {
    if (pollTimer) return;
    refreshState();
    pollTimer = setInterval(refreshState, 3000);
  }
  function stopPolling() { clearInterval(pollTimer); pollTimer = null; }

  // a silently dead socket (phone slept, WiFi hop): drop it and reconnect
  setInterval(() => {
    if (ws && ws.readyState === 1 && Date.now() - lastMsgAt > 20000) { try { ws.close(); } catch (e) { /* ignore */ } }
  }, 5000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && (!ws || ws.readyState > 1)) { wsTries = 0; connectWS(); refreshState(); }
  });

  // ================================================================ announcements
  let toastTimer = null;
  function toast(msg, isError) {
    const n = $('toast');
    n.textContent = msg;
    n.classList.toggle('error', !!isError);
    n.hidden = false;
    clearTimeout(toastTimer);
    // long enough to read: about 60 ms a character on top of the base, errors longer (a long server message)
    const ms = Math.min(isError ? 15000 : 9000, (isError ? 5000 : 3000) + Math.max(0, String(msg || '').length - 40) * 60);
    toastTimer = setTimeout(() => { n.hidden = true; }, ms);
  }
  function announce(msg) {
    if (!msg) return;
    const a = $('announcer');
    a.textContent = '';
    setTimeout(() => { a.textContent = msg; }, 60);
  }

  // ================================================================ last change
  function translateWhat(what) {
    if (lang === 'en' || !what) return what;
    let m;
    if ((m = /^switched to (.+)$/i.exec(what))) {
      const mode = S && S.modes.find((x) => x.name === m[1]);
      return t('lc_switched', { x: mode ? modeName(mode.id) : m[1] });
    }
    if ((m = /^set brightness to (\d+)%$/i.exec(what))) return t('lc_brightness', { x: m[1] });
    // Live's layers and Locate (engine.py)
    if ((m = /^added the layer (.+) on (.+)$/i.exec(what))) return 'lade till lagret ' + m[1] + ' på ' + m[2];
    if ((m = /^removed the layer (.+) on (.+)$/i.exec(what))) return 'tog bort lagret ' + m[1] + ' på ' + m[2];
    if (/^changed the layers$/i.test(what)) return 'ändrade lagren';
    if (/^chose another microphone$/i.test(what)) return 'bytte mikrofon';
    if (what === 'tapped a tempo') return 'tryckte fram ett tempo';                  // (tap tempo: engine.tap_action)
    if (what === 'halved the tapped tempo') return 'halverade tempot';
    if (what === 'doubled the tapped tempo') return 'dubblade tempot';
    if (what === 'let the beat follow the microphone again') return 'lät takten följa mikrofonen igen';
    if (/^turned the microphone off$/i.test(what)) return 'stängde av mikrofonen';
    if (/^changed the mapping$/i.test(what)) return 'ändrade placeringen';
    if ((m = /^set the level of layer (\d+) to (\d+)%$/i.exec(what))) return 'ställde lager ' + m[1] + ' på ' + m[2] + ' %';   // (OSC, a console: controls.py)
    if ((m = /^located LEDs (\d+)-(\d+) of strip (\d+) of (.+)$/i.exec(what))) return 'pekade ut lysdiod ' + m[1] + '–' + m[2] + ' på slinga ' + m[3] + ' på ' + m[4];
    if ((m = /^located strip (\d+) of (.+)$/i.exec(what))) return 'pekade ut slinga ' + m[1] + ' på ' + m[2];
    // the programmer and its looks (programmer.py)
    if (/^put the programmer on the lights$/i.test(what)) return 'lade programmeringen på lamporna';
    if (/^took the programmer off the lights$/i.test(what)) return 'tog bort programmeringen från lamporna';
    if ((m = /^played the recording (.+)$/i.exec(what))) return 'spelade inspelningen ' + m[1];
    if ((m = /^stopped the recording (.+)$/i.exec(what))) return 'stoppade inspelningen ' + m[1];
    if ((m = /^began to record the lights: (.+)$/i.exec(what))) return 'började spela in lamporna: ' + m[1];
    if ((m = /^recorded the lights: (.+)$/i.exec(what))) return 'spelade in lamporna: ' + m[1];
    if ((m = /^played the look (.+)$/i.exec(what))) return 'spelade ljusläget ' + m[1];
    if (/^stopped the look$/i.test(what)) return 'stoppade ljusläget';
    if (/^stopped all cue lists$/i.test(what)) return 'stoppade alla cuelistor';
    if (/^stopped a cue list$/i.test(what)) return 'stoppade en cuelista';
    if ((m = /^stopped “(.+)”$/i.exec(what))) return 'stoppade ”' + m[1] + '”';
    if ((m = /^played “(.+)”(, cue \d+)?$/i.exec(what))) return 'spelade ”' + m[1] + '”' + (m[2] || '');
    if (/^kept the programmer's values in the Patch$/i.test(what)) return 'behöll programmeringens värden i Patch';
    // the Timeline's shows (engine.py)
    if ((m = /^played the show (.+?) from (.+)$/i.exec(what))) return 'spelade showen ' + m[1] + ' från ' + m[2];
    if ((m = /^played the show (.+)$/i.exec(what))) return 'spelade showen ' + m[1];
    if ((m = /^pressed GO in (.+?): the start$/i.exec(what))) return 'tryckte GO i ' + m[1] + ': början';
    if ((m = /^pressed GO in (.+)$/i.exec(what))) return 'tryckte GO i ' + m[1];
    if ((m = /^went back in (.+) to the start$/i.exec(what))) return 'gick tillbaka i ' + m[1] + ' till början';
    if ((m = /^went back in (.+) to (.+)$/i.exec(what))) return 'gick tillbaka i ' + m[1] + ' till ' + m[2];
    if ((m = /^paused the show (.+)$/i.exec(what))) return 'pausade showen ' + m[1];
    if ((m = /^went on with the show (.+)$/i.exec(what))) return 'fortsatte showen ' + m[1];
    if ((m = /^stopped the show (.+)$/i.exec(what))) return 'stoppade showen ' + m[1];
    // the Library's effects
    if ((m = /^saved the effect (.+)$/i.exec(what))) return 'sparade effekten ' + m[1];
    if ((m = /^imported the effect (.+)$/i.exec(what))) return 'importerade effekten ' + m[1];
    if ((m = /^deleted the effect (.+)$/i.exec(what))) return 'tog bort effekten ' + m[1];
    if ((m = /^played (.+)$/i.exec(what))) return 'spelade ' + m[1];
    if ((m = /^added (.+) to the music pool$/i.exec(what))) return 'lade till ' + m[1] + ' i musikpoolen';
    if ((m = /^took (.+) out of the music pool$/i.exec(what))) return 'tog ut ' + m[1] + ' ur musikpoolen';
    if ((m = /^turned calm(?: mode)? (on|off)$/i.exec(what))) return t(m[1].toLowerCase() === 'on' ? 'lc_calm_on' : 'lc_calm_off');   // (older entries: "calm mode")
    if ((m = /^changed when Calm is on in (.+)$/.exec(what))) return t('lc_calm_times', { x: m[1] });
    if ((m = /^changed the strobe limit in (.+)$/.exec(what))) return t('lc_strobe', { x: m[1] });
    if ((m = /^changed the delays in (.+)$/.exec(what))) return t('lc_delays', { x: m[1] });
    if (what === "started measuring the light's delay") return t('lc_delay_test');
    if ((m = /^turned own colours in Music sync (on|off)$/i.exec(what))) return t(m[1].toLowerCase() === 'on' ? 'lc_own_on' : 'lc_own_off');
    if (/^changed the colours of Music sync$/i.test(what)) return t('lc_own_changed');
    if ((m = /^saved the preset (.+)$/i.exec(what))) return t('lc_saved', { x: m[1] });
    if ((m = /^deleted the preset (.+)$/i.exec(what))) return t('lc_deleted', { x: m[1] });
    if ((m = /^picked (.+)$/i.exec(what))) return t('lc_picked', { x: m[1] });
    if (/^changed the settings$/i.test(what)) return t('lc_settings');
    if ((m = /^put the project (.+) on the lights$/i.exec(what))) {
      const office = window.Projects && window.Projects.officeName ? window.Projects.officeName() : 'Vårt kontor';
      return t('lc_project', { x: m[1] === 'Our office' && ownLights() ? office : m[1] });     // the office's default name, localised
    }
    // the assistant (assistant.py)
    if ((m = /^turned Live on the lights (on|off)$/.exec(what))) return (m[1] === 'on' ? 'slog på' : 'stängde av') + ' Direkt på lamporna';
    if (what === 'changed what is off limits') return 'ändrade spärrade områden';
    if (what === 'undid what the assistant changed') return 'ångrade det assistenten ändrade';
    if ((m = /^put back the effect (.+)$/.exec(what))) return 'tog tillbaka effekten ' + m[1];
    if ((m = /^put back (.+)$/.exec(what))) return 'tog tillbaka ' + m[1];
    if (what === 'added fixtures') return 'la till armaturer';
    if (what === 'removed fixtures') return 'tog bort armaturer';
    if (what === 'changed the held values of fixtures') return 'ändrade värden på armaturer';
    if (/^added a virtual device$/i.test(what)) return t('lc_vdev_added');
    if (/^removed a device$/i.test(what)) return t('lc_dev_removed');
    if ((m = /^(?:adopted|added|started using) (.+)$/i.exec(what))) return t('lc_adopted', { x: m[1] });
    if ((m = /^(?:forgot|removed|stopped using) (.+)$/i.exec(what))) return t('lc_forgot', { x: m[1] });
    if (/^scanned/i.test(what)) return t('lc_scanned');
    if ((m = /^flashed (.+)$/i.exec(what))) return t('lc_flashed', { x: m[1] });
    if ((m = /^changed (.+)$/i.exec(what))) {
      const parts = m[1].split(/\s*,\s*/).map((p) => (p === 'the look' ? t('lc_look') : (has('f_' + p) ? t('f_' + p) : p)));
      return t('lc_changed', { x: parts.join(', ') });
    }
    return what;
  }
  function ago(at) {
    if (!at) return '';
    const s = Math.max(0, Date.now() / 1000 - at);
    if (s < 45) return t('just_now');
    if (s < 3600) return t('min_ago', { n: Math.max(1, Math.round(s / 60)) });
    if (s < 86400) return t('h_ago', { n: Math.round(s / 3600) });
    return t('d_ago', { n: Math.round(s / 86400) });
  }
  function lastChangeText(lc, withTime) {
    if (!lc || !lc.what) return '';
    const who = lc.by ? (ui.name && lc.by === ui.name ? t('you') : lc.by) : t('someone');
    const txt = who + ' ' + translateWhat(lc.what);
    return withTime && lc.at ? txt + ' · ' + ago(lc.at) : txt;
  }

  // Without Music sync its parts go away: the switch and its card in Live, the pool in the Library and the quick editor.
  // Before the first state in a new browser, too: they appear once the server has said that it has it.
  function applyInstall() {
    const songs = Install.songs();
    $('musicBox').hidden = !songs;
    $('libViews').hidden = !songs;                       // (with one view there is nothing to switch between)
    $('makerPool').hidden = !songs;
    if (!songs && ui.filter === 'pool') ui.filter = 'all';
    document.querySelectorAll('[data-i18n]').forEach((n) => { const k = n.dataset.i18n; if (has(k + '_nosongs') || has(k + '_nocube')) n.textContent = t(k); });
    ui.sigs = {};
    buildStaticLists();
    if (ui.route && songsOff() && ui.route.view === 'library' && ui.route.sub === 'pool') go('library');
  }

  // ================================================================ rendering
  function renderAll() {
    if (!S) return;
    for (const fn of [renderTop, renderMusic, renderOwn, renderLibrary, renderPool, renderScenes, renderColors, renderManualControls,
      renderMaker, renderDock, renderSettings, renderNight, renderCalmForm, renderDevices]) {
      try { fn(); } catch (e) { console.error(fn.name, e); }
    }
  }

  function renderTop() {
    const nl = $('nowLine');
    nl.replaceChildren();
    const mode = S.mode || '';
    // a small mono label (now · mode, with a red dot) over a big headline (the song / what's showing)
    const played = window.Playback ? window.Playback.title() : null;      // (a cue list or a look lies over the effect)
    const title = played || (S.status.title && mode !== 'off' ? S.status.title : (modeName(mode) || '–'));
    nl.append(el('span', { class: 'now-kicker' }, t('now_prefix').replace(/:$/, '') + ' · ',
      el('span', { class: 'now-mode', text: modeName(mode) || '–' })), title);
    $('lastChange').textContent = lastChangeText(S.last_change, true);
    $('nameNudge').hidden = !!ui.name;
    $('wledNote').hidden = mode !== 'wled';
    const made = !ownLights() && madeUp();
    $('madeNote').hidden = !made;
    if (made) $('madeNoteText').textContent = t('made_up', { name: (S.project && S.project.name) || '?' });
    // a show from the Timeline is on: say so before a tap here ends it
    if (S.show !== undefined) ui.showLive = S.show;
    const sh = mode === 'show' && isObj(ui.showLive) ? ui.showLive : null;
    $('showNote').hidden = !sh;
    if (sh) {
      $('showNoteText').textContent = t('show_note', { name: str(sh.name) || str(sh.id) || '?' });
      $('showNoteOpen').textContent = t('show_note_open');
    }
    const rec = window.Recording, recNote = rec ? rec.note() : '';
    $('recNote').hidden = !recNote;
    if (recNote) {
      $('recNoteText').textContent = recNote;
      $('recNoteOpen').textContent = rec.T('note_open'); $('recNoteOpen').hidden = isRemote();
    }
    // the programmer's values and a look lie over whatever is picked here
    const pg = S.programmer && S.project && mode !== 'off' ? S.programmer : null;
    $('progNote').hidden = !(pg && pg.live && pg.holds); $('lookNote').hidden = !(pg && pg.look && pg.look_name);      // (no name: it isn't there any more)
    $('progNoteText').textContent = t('prog_note'); $('progNoteOff').textContent = t('prog_note_off');
    $('lookNoteText').textContent = t('look_note', { name: (pg && pg.look_name) || '' }); $('lookNoteStop').textContent = t('look_note_stop');
    renderCalmNote();
  }

  function renderMusic() {
    const on = S.mode === 'music';
    const tg = $('musicToggle');
    tg.setAttribute('aria-pressed', String(on));
    $('musicState').textContent = on ? t('on') : t('off');
    $('musicCard').hidden = !on;
    if (!on) return;
    const st = S.status;
    $('songTitle').textContent = st.title || t('listening');
    $('songSub').textContent = st.subtitle || (st.title ? '' : t('nothing_playing'));
    const s = swatches(st.colors);
    $('songSwatches').replaceChildren(...(s ? [s] : []));
    const facts = $('songFacts');
    facts.replaceChildren();
    const f = factsList(st.facts);
    if (f) facts.append(f);
    const card = $('musicCard');
    card.style.setProperty('--c1', st.colors[0] || '#2a2e26');      // colour-ok: the song's colours (the cover's backdrop)
    card.style.setProperty('--c2', st.colors[1] || st.colors[0] || '#171915');      // colour-ok
    if (st.colors[0]) { const [r, g, b] = hexToRgb(st.colors[0]); card.style.setProperty('--glow', `rgb(${r} ${g} ${b} / 0.35)`); }   // colour-ok
    const img = $('cover');
    if (st.image) {
      if (img.dataset.src !== st.image) {
        img.dataset.src = st.image;
        img.hidden = true;
        img.onload = () => { img.hidden = false; };
        img.onerror = () => { img.hidden = true; };
        img.referrerPolicy = 'no-referrer';
        img.src = st.image;
      }
      img.alt = t('cover_alt', { title: st.title || t('now_playing') });
    } else {
      img.hidden = true;
      img.removeAttribute('src');
      img.dataset.src = '';
    }
  }

  // ---- My own colours: Music sync keeps picking scenes, only these colours are shown
  function renderOwn() {
    const on = S.music_colors.on;
    $('ownToggle').setAttribute('aria-pressed', String(on));
    $('ownState').textContent = on ? t('on') : t('off');
    $('ownBody').hidden = !on;
    if (!on) return;
    colourList($('ownList'), S.music_colors.colors, 'own', {
      input: (i, hex, final) => {
        if (Math.max(...hexToRgb(hex)) < 24) {               // (the server refuses it too)
          if (final) { toast(t('own_black'), true); ui.localUntil.own = 0; $('own' + i).value = S.music_colors.colors[i]; } else { ui.ownWant = S.music_colors; markLocal('own', 4000); }
          return;
        }
        const c = S.music_colors.colors.slice(); c[i] = hex; setOwn({ colors: c }, final);
      },
      remove: (i) => setOwn({ colors: S.music_colors.colors.filter((_, j) => j !== i) }, true),
      add: () => setOwn({ colors: S.music_colors.colors.concat(nextColour(S.music_colors.colors)) }, true),
    });
  }
  let ownTimer = null, ownPatch = {};
  // final false: the colour picker is still open, so the lights follow once it rests for a moment
  function setOwn(patch, final) {
    if (!S) return;
    S.music_colors = ui.ownWant = Object.assign({}, S.music_colors, patch);
    Object.assign(ownPatch, patch);                          // only what was changed here: someone else may change the rest
    markLocal('own', 4000);
    renderOwn();
    clearTimeout(ownTimer);
    ownTimer = setTimeout(async () => {
      const sent = ui.ownWant, body = ownPatch;
      ownPatch = {};
      const res = await write('POST', '/api/music/colors', body);
      if (ui.ownWant !== sent) return;                       // changed again meanwhile
      ui.localUntil.own = 0;
      if (res && S) { S.music_colors = normOwn(res.music_colors); renderOwn(); } else refreshState();
    }, final ? 0 : 500);
  }

  function manualView() {
    // server manual + edits not yet sent
    return Object.assign({}, S.manual, ui.pendingManual);
  }
  const sameManual = (a, b) => a.scene === b.scene && a.speed === b.speed && a.energy === b.energy && a.audio === b.audio &&
    a.colors.length === b.colors.length && a.colors.every((c, i) => c === b.colors[i]);

  // ---- Library: every FX, the music pool, play / edit / copy / delete
  function fxColours(f) {
    if (f.source === 'fixed' && f.colors.length) return f.colors;
    // colour-ok: light colours below (the thumbnails' stand-ins for colours that come from a song or live data)
    if (f.source === 'album') return (S.mode === 'music' && S.status.colors.length) ? S.status.colors : ['#ff9a3c', '#f3f3f4', '#4d7cff'];   // colour-ok: LED colours for an album cover not known yet
    return { weather: ['#7fb8ff', '#e8f1ff', '#3d5a80'], aurora: ['#3dff9a', '#00a3a3', '#7b3dff'],   // colour-ok
      price: ['#3dff7a', '#ffd23d', '#ff4d3d'], daylight: ['#ffb347', '#ffe9c2', '#4a6fa5'] }[f.source] || ['#ff9a3c'];   // colour-ok
  }
  function fxShown(f) {
    const filt = ui.filter;
    if (filt === 'pool') return f.pool;
    if (filt === '3d') return f.tags.includes('3D');
    if (filt === 'yours') return !f.builtin;
    if (filt === 'live') return f.kind === 'ambient';
    return true;
  }
  function fxItem(f, inPool) {           // inPool: drawn in the Pool view (genres always shown)
    const playing = S.fx_now === f.id;
    const sc = S.scenes.find((x) => x.id === f.scene);
    const meta = f.graph ? [t('node_graph')] : [f.kind === 'ambient' ? t('tag_data') : (sc ? sceneName(sc) : f.scene), f.source === 'album' && !Install.songs() ? '' : t('src_' + f.source)].filter(Boolean);
    const tags = f.tags.filter((x) => x === '3D' || x === 'yours' || x === 'nodes').map((x) => el('span', { class: 'tag', text: tagName(x) }));
    if (f.kind === 'music' && f.calm_safe) tags.push(el('span', { class: 'tag', text: t('calm_safe') }));
    const actions = el('div', { class: 'fx-actions' },
      el('button', { type: 'button', class: 'btn' + (playing ? ' btn-primary' : ''), 'aria-label': t('play_label', { name: f.name }),   // (the height of its icon buttons)
        onclick: () => playFx(f) }, icon('play'), el('span', { text: playing ? t('playing') : t('play') })),
      f.builtin
        ? (f.kind === 'music' ? el('button', { type: 'button', class: 'icon-only', title: t('copy_fx'), 'aria-label': t('copy_label', { name: f.name }), onclick: () => editFx(f, true) }, icon('copy')) : null)
        : el('button', { type: 'button', class: 'icon-only', title: t('edit'), 'aria-label': t('edit_label', { name: f.name }), onclick: () => editFx(f, false) }, icon('edit')),
      // any effect but a live-data one (it follows its mode, not a look: the server refuses it) exports
      f.kind === 'ambient' || !window.LedShader ? null : el('button', { type: 'button', class: 'icon-only', title: t('export_fx'), 'aria-label': t('export_fx_of', { name: f.name }),
        onclick: () => window.LedShader.exportFx(f) }, icon('download')),
      f.builtin ? null : el('button', { type: 'button', class: 'icon-only icon-danger', title: t('delete_label', { name: f.name }), 'aria-label': t('delete_label', { name: f.name }), onclick: () => deleteFx(f) }, icon('trash')),
      // Live's layers (layers.js): only while the project on the lights has groups
      window.Layers && window.Layers.available() ? el('button', { type: 'button', class: 'icon-only', title: window.Layers.label(), 'aria-label': window.Layers.labelOf(f.name),
        'aria-haspopup': 'dialog', onclick: (ev) => window.Layers.playOnGroup(f, ev.currentTarget) }, icon('layers')) : null,
      f.kind === 'music' && Install.songs() ? el('button', { type: 'button', class: 'pool-toggle', 'aria-pressed': String(f.pool), 'aria-label': t('pool_label', { name: f.name }), onclick: () => poolFx(f, !f.pool) },
        el('span', { class: 'switch', 'aria-hidden': 'true' }, el('span', { class: 'switch-knob' })), el('span', { class: 'pool-text', text: t('in_pool_short') })) : null);
    return el('li', { class: 'fx-item' + (playing ? ' is-playing' : '') + (ui.newFx && ui.newFx.id === f.id ? ' is-new' : ''), 'data-fx': f.id },
      el('canvas', { class: 'fx-swatch', width: 48, height: 1, 'aria-hidden': 'true', 'data-scene': f.scene || 'glow', 'data-colors': fxColours(f).join(',') }),
      el('div', { class: 'fx-body' },
        el('p', { class: 'fx-name' }, f.name, playing ? el('span', { class: 'now-dot', 'aria-hidden': 'true' }) : null),
        el('p', { class: 'fx-meta', text: meta.join(' · ') }),
        f.description ? el('p', { class: 'fx-desc', text: f.kind === 'music' && f.builtin && sc ? sceneDesc(sc) : f.description }) : null,
        whereOf(f) ? el('p', { class: 'fx-where', text: whereOf(f) }) : null,
        f.kind === 'music' && Install.songs() && (f.genres.length || inPool) ? el('p', { class: 'fx-genres', text: f.genres.length ? f.genres.slice(0, 6).join(', ') : t('any_genre') }) : null,
        tags.length ? el('span', { class: 'tags' }, tags) : null),
      actions);
  }
  // Outside the office nobody may have said where this is yet: the effects that follow the outside say which place they have
  function whereOf(f) {
    if (ownLights() || f.kind !== 'ambient') return '';
    return f.id === 'live-price' ? t('fx_price_area', { area: S.settings.price_area || '?' }) : t('fx_place', { place: S.settings.location.name || '?' });
  }
  function renderLibrary() {
    const list = $('fxList');
    const shown = S.fx.filter(fxShown);
    const sig = lang + ui.filter + S.fx_now + S.settings.location.name + S.settings.price_area + JSON.stringify(shown) + (S.mode === 'music' ? S.status.colors.join() : '')
      + (window.Layers && window.Layers.available() ? '|layers' : '');
    if (ui.sigs.library !== sig) {
      ui.sigs.library = sig;
      const focusKey = list.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null;
      list.replaceChildren(...shown.map((f) => fxItem(f)));
      if (focusKey) { const tgt = Array.from(list.querySelectorAll('button')).find((b) => b.getAttribute('aria-label') === focusKey); if (tgt) tgt.focus(); }
      swatchDirty = true;
    }
    $('fxEmpty').hidden = shown.length > 0;
    const ib = $('importFxBtn');
    if (ib) { ib.hidden = !window.LedShader || isRemote(); ib.title = t('import_fx_hint', { project: lightsName() }); }
    showNewFx();
    $('libFilters').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.filter === ui.filter)));
  }

  // the project on the lights, by its shown name (the office's is translated)
  function lightsName() {
    if (!S || !S.project) return '';
    const P = window.Projects, nm = P && P.nameOf ? P.nameOf(S.project.id) : null;
    return nm && nm !== S.project.id ? nm : S.project.name || S.project.id;
  }
  // an imported effect (ledshader.js): once it is in the list, scroll to it, light it calmly, and put the keyboard on it
  function showNewFx() {
    const n = ui.newFx;
    if (!n || n.shown || !ui.route || ui.route.view !== 'library' || ui.route.sub !== 'all') return;
    const li = $('fxList').querySelector('[data-fx="' + CSS.escape(n.id) + '"]');
    if (!li) { if (Date.now() - n.at > 8000) ui.newFx = null; return; }
    n.shown = true;
    li.classList.add('is-new');
    li.scrollIntoView({ block: 'center', behavior: reduceMotion.matches ? 'auto' : 'smooth' });
    const b = li.querySelector('button');
    if (b) b.focus({ preventScroll: true });
    setTimeout(() => { if (ui.newFx === n) { ui.newFx = null; const x = $('fxList').querySelector('.is-new'); if (x) x.classList.remove('is-new'); } }, 2600);
  }
  function onImported(fx, how) {
    const f = normFx(fx);
    if (!f.id) return;
    if (how === 'studio' && f.graph) { openStudio(f, false); return; }
    if (how === 'show' || (ui.route && ui.route.view === 'library')) {
      ui.newFx = { id: f.id, at: Date.now(), shown: false };
      if (!fxShown(f)) ui.filter = 'all';
      ui.sigs.library = null;
      if (!ui.route || ui.route.view !== 'library' || ui.route.sub !== 'all') go('library', 'all');
      if (S) renderLibrary();
    }
  }

  // ---- Pool view (#library/pool): only Music-sync effects, in / not in the pool
  function renderPool() {
    const music = S.fx.filter((f) => f.kind === 'music');
    const inn = music.filter((f) => f.pool), out = music.filter((f) => !f.pool);
    const sig = lang + S.fx_now + JSON.stringify(music) + (S.mode === 'music' ? S.status.colors.join() : '')
      + (window.Layers && window.Layers.available() ? '|layers' : '');
    if (ui.sigs.pool !== sig) {
      ui.sigs.pool = sig;
      const panel = $('panel-pool');
      const focusKey = panel.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null;
      $('poolIn').replaceChildren(...inn.map((f) => fxItem(f, true)));
      $('poolOut').replaceChildren(...out.map((f) => fxItem(f, true)));
      if (focusKey) {          // a toggled effect moved to the other list: keep the keyboard on it
        const tgt = Array.from(panel.querySelectorAll('button')).find((b) => b.getAttribute('aria-label') === focusKey);
        if (tgt) tgt.focus();
      }
      swatchDirty = true;
    }
    const none = music.length === 0;
    $('poolInEmpty').textContent = t(none ? 'pool_no_music' : 'pool_in_empty');
    $('poolInEmpty').hidden = inn.length > 0;
    $('poolOutEmpty').hidden = out.length > 0 || none;
    $('poolOutHeading').hidden = none;
    $('poolInCount').textContent = '(' + inn.length + ')';
    $('poolOutCount').textContent = '(' + out.length + ')';
    const calm = inn.filter((f) => f.calm_safe).length, any = inn.filter((f) => !f.genres.length).length;
    let sum;
    if (!inn.length) sum = t('pool_summary_none');
    else {
      sum = inn.length === 1 ? t('pool_summary_one') : t('pool_summary', { n: inn.length });
      sum += ' ' + t(calm === 0 ? 'pool_calm_none' : (calm === 1 ? 'pool_calm_one' : 'pool_calm'), { c: calm }) + ', '
        + t(any === 0 ? 'pool_any_none' : (any === 1 ? 'pool_any_one' : 'pool_any'), { a: any });
    }
    $('poolSummary').textContent = sum;
  }

  // ---- FX maker: the manual controls + name, colour source, genres, pool
  function renderMaker() {
    const m = manualView(), mk = ui.maker;
    const src = mk.source || m.source || 'fixed';
    $('sourcePicker').querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.source === src)));
    $('fixedColours').hidden = src !== 'fixed';
    $('sourceHint').hidden = src === 'fixed';
    $('sourceHint').textContent = src === 'album' ? t('src_hint_album') : t('src_hint_data', { src: t('src_' + src) });
    $('fxPoolToggle').setAttribute('aria-pressed', String(mk.pool));
    $('fxPoolState').textContent = mk.pool ? t('on') : t('off');
    $('fxSave').textContent = mk.id ? t('save_changes') : t('save_fx');
    $('makerEditing').hidden = !mk.id;
    if (mk.id) $('makerEditing').textContent = t('editing', { name: mk.name || '…' });
    if (document.activeElement !== $('fxName')) $('fxName').value = mk.name;
    if (document.activeElement !== $('fxGenres')) $('fxGenres').value = mk.genres;
  }

  function renderScenes() {
    const grid = $('sceneGrid');
    const sig = lang + JSON.stringify(S.scenes);
    if (ui.sigs.scenes !== sig) {
      ui.sigs.scenes = sig;
      grid.replaceChildren(...S.scenes.map((sc) => el('li', null,
        el('button', { type: 'button', class: 'card', 'data-scene': sc.id, 'aria-pressed': 'false', onclick: () => pickScene(sc.id) },
          el('canvas', { class: 'scene-swatch', width: 32, height: 1, 'aria-hidden': 'true', 'data-scene': sc.id }),
          el('span', { class: 'card-name', text: sceneName(sc) }),
          sc.description ? el('span', { class: 'card-desc', text: sceneDesc(sc) }) : null,
          sc.tags.length ? el('span', { class: 'tags' }, sc.tags.map((tg) => el('span', { class: 'tag', text: tagName(tg) }))) : null))));
      swatchDirty = true;
    }
    const cur = manualView().scene;
    grid.querySelectorAll('.card').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.scene === cur && S.mode === 'manual')));
  }

  function renderColors() {
    if (isLocal('colors')) return;
    colourList($('colorList'), manualView().colors, 'col', { input: onColorInput, remove: removeColor, add: addColor });
  }
  // 1-5 colour pickers with remove and add buttons; on: {input(i, value, final), remove(i), add()}
  function colourList(list, colors, prefix, on) {
    const inputs = list.querySelectorAll('input[type=color]');
    const sig = lang + colors.length;
    if (ui.sigs[prefix] === sig && inputs.length === colors.length) {
      inputs.forEach((inp, i) => { if (inp.value !== colors[i]) inp.value = colors[i]; inp.title = colourName(colors[i]); });
      return;
    }
    ui.sigs[prefix] = sig;
    const hadFocus = list.contains(document.activeElement) ? document.activeElement.dataset.focusKey : null;
    list.replaceChildren(...colors.map((c, i) => {
      const id = prefix + i;
      const inp = el('input', { type: 'color', id, value: c, 'aria-label': t('colour_n', { n: i + 1 }), title: colourName(c), 'data-focus-key': 'c' + i });
      inp.addEventListener('input', () => on.input(i, inp.value, false));
      inp.addEventListener('change', () => on.input(i, inp.value, true));
      return el('span', { class: 'color-item' }, inp,
        colors.length > 1 ? el('button', {
          type: 'button', class: 'remove', 'aria-label': t('remove_colour', { n: i + 1 }), 'data-focus-key': 'r' + i,
          onclick: () => on.remove(i),
        }, icon('close')) : null);
    }));
    if (colors.length < 5) {
      list.append(el('button', { type: 'button', class: 'add-color', 'data-focus-key': 'add', onclick: on.add },
        icon('plus'), ' ', t('add_colour')));
    }
    if (hadFocus) {
      const target = list.querySelector(`[data-focus-key="${hadFocus}"]`) || list.querySelector('[data-focus-key="add"]') || list.querySelector('input');
      if (target) target.focus();
    }
  }

  function setRange(input, out, value, suffix) {
    input.value = String(Math.round(value));       // (slider.js draws the fill)
    out.textContent = Math.round(value) + (suffix || '');
  }

  function renderManualControls() {
    const m = manualView();
    if (!isLocal('speed')) setRange($('speed'), $('speedOut'), m.speed);
    if (!isLocal('energy')) setRange($('energy'), $('energyOut'), m.energy);
    if (!isLocal('audio')) {
      $('audioToggle').setAttribute('aria-pressed', String(!!m.audio));
      $('audioState').textContent = m.audio ? t('on') : t('off');
    }
  }

  function renderDock() {
    if (!isLocal('brightness')) setRange($('brightness'), $('brightnessOut'), S.brightness, '\u00a0%');
    const off = S.mode === 'off';
    const b = $('offBtn');
    $('offBtnText').textContent = off ? t('turn_on') : t('turn_off');
    b.classList.toggle('is-off', off);
    $('calmBtn').setAttribute('aria-pressed', S.calm === false ? 'false' : 'true');
    $('calmBtn').title = t(S.calm === false ? 'calm_off_in' : 'calm_hint_in', { project: projectName() });
  }

  // the project on the lights, by name (the office's default name in the page's language)
  function projectName() {
    const p = S && S.project;
    if (!p || p.office) {
      const own = p && p.name && p.name !== 'Our office' ? p.name : '';
      return own || (window.Projects && window.Projects.officeName ? window.Projects.officeName() : (lang === 'sv' ? 'Vårt kontor' : 'Our office'));
    }
    return p.name || p.id;
  }

  // the Live banner when a time window, a press inside one, or a show cue holds Calm
  function renderCalmNote() {
    const why = S.calm_why;
    const note = $('calmNote');
    if (!note) return;
    const show = why === 'show' && S.mode === 'show' && isObj(ui.showLive) ? ui.showLive : null;
    const on = why !== 'manual' && (why !== 'show' || show) && (why === 'show' || S.calm_until);
    note.hidden = !on;
    if (!on) return;
    const until = S.calm_until ? new Date(S.calm_until * 1000).toLocaleTimeString(lang === 'sv' ? 'sv-SE' : 'en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
    $('calmNoteText').textContent = t(`calm_note_${why}_${S.calm === false ? 'off' : 'on'}`,
      { until, name: show ? (str(show.name) || str(show.id) || '?') : '' });
    $('calmNoteOpen').textContent = t('calm_note_open');
    $('calmNoteOpen').hidden = isRemote();
  }

  async function nightOn(on) {                       // the switch works at once, as Calm's; only the times wait for Save
    const project = projectName();
    $('nightToggle').setAttribute('aria-pressed', String(on));
    $('nightState').textContent = on ? t('on') : t('off');
    const res = await write('POST', '/api/settings', { night: { on } });
    if (res) toast(t(on ? 'night_is_on' : 'night_is_off', { project }));
    renderNight();
    return !!res;
  }
  function renderNight() {
    const n = S.night;
    const lit = n.lit_until && n.lit_until * 1000 > Date.now();
    $('nightNote').hidden = !(n.active || lit);
    if (n.active || lit) {
      const until = lit ? new Date(n.lit_until * 1000).toLocaleTimeString(lang === 'sv' ? 'sv-SE' : 'en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
      $('nightText').textContent = lit ? t('night_lit', { until }) : t('night_dark', { end: n.end });
      $('nightLight').textContent = lit ? t('go_dark') : t('light_hour');
      $('nightOff').hidden = !n.on || S.project.id === 'office' || isRemote();     // (the office is meant to go dark: Settings)
      $('nightOff').textContent = t('night_off_here', { project: projectName() });
    }
    $('nightTitle').textContent = t('night_in', { project: projectName() });       // (as Calm: each project has its own)
    for (const node of $('nightForm').elements) node.disabled = isRemote();
    $('nightToggle').setAttribute('aria-pressed', String(n.on));
    $('nightState').textContent = n.on ? t('on') : t('off');
    if (ui.nightDirty) return;
    $('nightStart').value = n.start;
    $('nightEnd').value = n.end;
  }

  // ---- Settings > Calm, beside Night: on/off and up to 4 time windows (GET/PUT /api/projects/{id}/calm; docs/projects.md
  // "Calm") of the project open in the editor: the one on the lights (from the state), or another one (fetched into
  // ui.calmOther). The Live banner's link opens it for the project on the lights (ui.calmWant, until the dialog closes).
  // ui.calmDraft: unsaved edits (null: none), for ui.calmFor.
  const CALM_MAX = 4;
  function calmTarget() {
    const lit = S.project.id;
    const open = (window.Projects && window.Projects.openId && window.Projects.openId()) || lit;
    const id = ui.calmWant === lit ? lit : open;
    return id === lit ? { id, lights: true, name: projectName() } : { id, lights: false, name: window.Projects.nameOf(id) };
  }
  function calmSource(tg) {                         // {on, times} of the target (null while another project's loads)
    if (tg.lights) return { on: S.calm_on, times: S.calm_times };
    const o = ui.calmOther;
    if (!o || o.id !== tg.id) { loadCalmOther(tg.id); return null; }
    return o.calm || null;
  }
  async function loadCalmOther(id) {
    if (ui.calmLoading === id || isRemote()) return;
    ui.calmLoading = id;
    let o = { id, calm: null, now: null, err: '' };
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}/calm`, { cache: 'no-store', headers: { Accept: 'application/json' } });
      const d = await res.json().catch(() => null);
      if (res.ok && d && isObj(d.calm)) o = { id, calm: d.calm, now: d.now !== false, err: '' };
      else o.err = d && typeof d.detail === 'string' ? d.detail : String(res.status);
    } catch (err) { o.err = err && err.message ? err.message : '?'; }
    ui.calmLoading = null;
    ui.calmOther = o;
    renderCalmForm();
  }
  const hm = (ts) => new Date(ts * 1000).toLocaleTimeString(lang === 'sv' ? 'sv-SE' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
  const calmCopy = (c) => ({ on: c.on !== false, times: arr(c.times).filter(isObj).map((w) => ({ from: str(w.from), to: str(w.to), on: w.on !== false })) });
  function calmDraft() {
    if (!S) return null;
    if (!ui.calmDraft) {
      const tg = calmTarget(), src = calmSource(tg);
      if (!src) return null;
      ui.calmDraft = calmCopy(src);
      ui.calmFor = tg.id;
    }
    return ui.calmDraft;
  }
  function calmErrText(msg) {                       // projects.clean_calm's messages, in the page's language
    let m;
    if ((m = /^Calm, time window (\d+): (From|Until) must be a time like 22:00\.$/.exec(msg))) return t('e_calm_time', { n: m[1], field: t(m[2] === 'From' ? 'calm_from' : 'calm_to') });
    if ((m = /^Calm, time window (\d+): it starts and ends at the same time\.$/.exec(msg))) return t('e_calm_same', { n: m[1] });
    if (/^Calm: at most \d+ time windows\.$/.test(msg)) return t('calm_max');
    return msg;
  }
  function calmRow(w, i) {
    const set = (k, v) => { const d = calmDraft(); if (d && d.times[i]) { d.times[i][k] = v; renderCalmForm(); } };
    const sel = el('select', { onchange: (e) => set('on', e.target.value === 'on') },
      el('option', { value: 'on', text: t('on') }), el('option', { value: 'off', text: t('off') }));
    sel.value = w.on ? 'on' : 'off';
    const time = (key, label) => el('label', { class: 'field' }, el('span', { text: t(label) }),
      el('input', { type: 'time', value: w[key], step: '300', required: true, oninput: (e) => set(key, e.target.value) }));
    return el('li', { class: 'calm-time', role: 'group', 'aria-label': t('calm_window_n', { n: i + 1 }) },
      el('span', { class: 'calm-time-n', 'aria-hidden': 'true', text: t('calm_window_n', { n: i + 1 }) }),
      time('from', 'calm_from'), time('to', 'calm_to'),
      el('label', { class: 'field' }, el('span', { text: t('calm_then') }), sel),
      el('button', { type: 'button', class: 'btn btn-small calm-remove', 'aria-label': t('calm_remove', { n: i + 1 }),
        onclick: () => { const d = calmDraft(); if (!d) return; d.times.splice(i, 1); renderCalmForm(true); $('calmAdd').focus(); } }, t('remove')));
  }
  function renderCalmForm(rebuild) {
    const form = $('calmForm');
    if (!S || !form) return;
    const tg = calmTarget();
    if (ui.calmDraft && ui.calmFor !== tg.id) { ui.calmDraft = null; ui.calmErr = ''; rebuild = true; }   // another project opened or on the lights
    const src = ui.calmDraft ? null : calmSource(tg);
    const c = ui.calmDraft || calmCopy(src || { on: true, times: [] });
    const off = isRemote() || ui.calmBusy || (!ui.calmDraft && !src);
    $('calmFormTitle').textContent = t(tg.lights ? 'calm_in' : 'calm_in_other', { project: tg.name });
    $('calmToggle').setAttribute('aria-pressed', String(c.on));
    $('calmToggle').disabled = off;
    $('calmSetState').textContent = c.on ? t('on') : t('off');
    $('calmAdd').disabled = off || c.times.length >= CALM_MAX;
    $('calmAdd').title = c.times.length >= CALM_MAX ? t('calm_max') : '';
    $('calmSave').disabled = off || !ui.calmDraft;
    const until = S.calm_until ? hm(S.calm_until) : '';
    const why = S.calm_why === 'schedule' || S.calm_why === 'held' ? (until ? S.calm_why : 'manual') : S.calm_why;
    const o = !tg.lights && ui.calmOther && ui.calmOther.id === tg.id ? ui.calmOther : null;
    $('calmNow').textContent = tg.lights ? t('calm_now_' + why, { state: t(S.calm === false ? 'calm_st_off' : 'calm_st_on'), until })
      : o && o.now != null ? t('calm_now_preview', { state: t(o.now ? 'calm_st_on' : 'calm_st_off') }) : '';
    const err = ui.calmErr || (o && o.err ? calmErrText(o.err) : '');
    $('calmError').hidden = !err;
    $('calmError').textContent = err;
    const list = $('calmTimes'), sig = lang + JSON.stringify(c.times);
    const typing = form.contains(document.activeElement) && document.activeElement.type === 'time';
    if ((rebuild || list.dataset.sig !== sig) && (rebuild || !typing)) {
      list.dataset.sig = sig;
      list.replaceChildren(...c.times.map(calmRow));
    }
    for (const n of list.querySelectorAll('input, select, button')) n.disabled = off;
    if (window.Venue) window.Venue.render();          // (the strobe limit and the delays, of the same project)
    if (window.Tap) window.Tap.render();
  }
  async function saveCalm(e) {
    e.preventDefault();
    const d = ui.calmDraft, pid = ui.calmFor;
    if (!d || ui.calmBusy || isRemote()) return;
    ui.calmBusy = true;
    ui.calmErr = '';
    renderCalmForm();
    try {
      // (not api(): the answer is the project's Calm, not the state; the state follows over the WebSocket)
      const res = await fetch(`/api/projects/${encodeURIComponent(pid)}/calm`, { method: 'PUT', cache: 'no-store',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({ on: d.on, times: d.times }, ui.name ? { by: ui.name } : {})) });
      let data = null;
      try { data = await res.json(); } catch (err) { data = null; }
      if (!res.ok) throw new Error(data && typeof data.detail === 'string' ? data.detail : String(res.status));
      if (ui.calmDraft === d) ui.calmDraft = null;
      if (pid !== S.project.id) ui.calmOther = { id: pid, calm: data.calm, now: data.now !== false, err: '' };
      toast(t('calm_saved', { name: pid === S.project.id ? projectName() : window.Projects.nameOf(pid) }));
      refreshState();
    } catch (err) {
      ui.calmErr = calmErrText(err && err.message ? err.message : '?');
    } finally {
      ui.calmBusy = false;
      renderCalmForm(true);
    }
  }
  function wireCalmForm() {
    $('calmToggle').addEventListener('click', () => { const d = calmDraft(); if (d) { d.on = !d.on; renderCalmForm(); } });
    $('calmAdd').addEventListener('click', () => {
      const d = calmDraft();
      if (!d || d.times.length >= CALM_MAX) return;
      d.times.push({ from: '22:00', to: '06:00', on: !d.on });
      renderCalmForm(true);
      const ins = $('calmTimes').querySelectorAll('input[type="time"]');
      if (ins.length) ins[ins.length - 2].focus();
    });
    $('calmForm').addEventListener('submit', saveCalm);
    $('calmNoteOpen').addEventListener('click', () => { ui.calmWant = S && S.project.id; openSettings('calmToggle'); });
    $('settingsDialog').addEventListener('close', () => { ui.calmWant = null; });
    window.addEventListener('beforeunload', (e) => { if (ui.calmDraft) { e.preventDefault(); e.returnValue = ''; } });
  }

  function isRemote() { return !!(S && S.client && S.client.remote); }
  function renderSettings() {
    // Over the internet (Cloudflare tunnel) the server refuses settings/controller changes.
    for (const n of $('settingsForm').elements) n.disabled = isRemote();
    $('scanBtn').disabled = isRemote();
    $('remoteNote').hidden = !isRemote();
    if (ui.settingsDirty) return;
    const loc = S.settings.location;
    $('locName').value = loc.name || '';
    $('lat').value = loc.lat == null ? '' : String(loc.lat);
    $('lon').value = loc.lon == null ? '' : String(loc.lon);
    $('priceArea').value = S.settings.price_area;
  }

  // ---- lights / controllers (adopted = "your lights", discovered = "found on the network")
  const adoptedDevices = () => S.devices.filter((d) => d.adopted);
  function foundDevices() {
    const seen = new Set(adoptedDevices().map((d) => d.mac).filter(Boolean));
    const out = [];
    for (const d of S.discovered.concat(S.devices.filter((x) => !x.adopted))) {
      if (d.mac && seen.has(d.mac)) continue;
      if (d.mac) seen.add(d.mac);
      out.push(d);
    }
    return out;
  }
  function deviceMeta(d, withVersion) {
    return [
      d.strips == null ? '' : (d.strips === 1 ? t('strip_1') : t('strips_n', { n: d.strips })),
      d.leds == null ? '' : t('leds_n', { n: d.leds }),
      withVersion && d.version ? t('wled_version', { v: d.version }) : '',
    ].filter(Boolean).join(' · ');
  }
  const isFlashing = (d) => (ui.flashing[d.mac] || 0) > Date.now();
  function deviceButton(d, action, label, text, cls, onclick) {
    const busy = action === 'identify' && isFlashing(d);
    return el('button', {
      type: 'button', class: 'btn ' + (cls || ''), 'aria-label': label,
      'data-focus-key': action + ':' + d.mac, 'aria-disabled': busy ? 'true' : null,
      onclick: () => { if (!busy) onclick(d); },
    }, text);
  }
  function deviceItem(d, found) {
    const actions = d.mac && !isRemote() ? el('div', { class: 'device-actions' },
      deviceButton(d, 'identify', isFlashing(d) ? t('flashing') + ' ' + d.name : t('flash_label', { name: d.name }),
        isFlashing(d) ? t('flashing') : t('flash'), 'btn-small', identifyDevice),
      found
        ? deviceButton(d, 'adopt', t('adopt_label', { name: d.name }), t('adopt'), 'btn-small btn-primary', adoptDevice)
        : ownLights() ? deviceButton(d, 'forget', t('remove_label', { name: d.name }), t('remove'), 'btn-small btn-danger-ghost', forgetDevice) : null)
      : null;
    return el('li', { class: 'device' + (found ? ' found' : '') },
      el('span', { class: 'device-info' },
        el('span', { class: 'device-name', text: d.name }),
        el('span', { class: 'device-meta', text: deviceMeta(d, found) }),
        d.ip ? el('span', { class: 'device-ip', text: 'IP ' + d.ip }) : null),
      found || d.net ? null : el('span', {
        class: 'device-state ' + (d.online ? 'on' : 'off'),
        text: d.virtual && !ownLights() ? t('virtual') : d.online ? t('online') : t('offline'),
      }),
      actions);
  }
  // Only the office takes its lights from a list of what was found; anywhere else they belong to a project (Setup > Devices)
  const ownLights = () => !window.Install || window.Install.office();
  const madeUp = () => { const d = S ? adoptedDevices() : []; return d.length > 0 && d.every((x) => x.virtual || (/^n-demo/.test(x.mac) && x.here)); };     // (the Demo room's Art-Net strip and fixtures go to this PC itself; anybody else's may go on to real lamps)
  function renderDevices() {
    const all = adoptedDevices(), mine = all.filter((d) => !d.dmx), dmx = all.length - mine.length;      // (fixtures: Outputs > Patch)
    $('lightsDmx').hidden = !dmx;
    $('lightsDmxText').textContent = dmx === 1 ? t('dmx_1') : t('dmx_n', { n: dmx });
    $('deviceList').hidden = !!dmx && !mine.length;
    const found = ownLights() ? foundDevices() : [], address = !ownLights() && !isRemote() ? window.Install.address() : null;
    $('foundHeading').hidden = $('foundList').hidden = !ownLights();
    $('lightsWhere').hidden = ownLights() || isRemote();
    $('scanRow').hidden = !ownLights() && !mine.some((d) => !d.virtual && !d.net);      // (it asks WLED controllers: none here)
    $('otherGroup').hidden = !address;
    if (address && $('otherAddress').textContent !== address) $('otherAddress').textContent = address;
    const now = Date.now();
    const sig = lang + isRemote() + ownLights() + JSON.stringify([mine, found]) + Object.keys(ui.flashing).filter((k) => ui.flashing[k] > now).join();
    if (ui.sigs.devices !== sig) {
      ui.sigs.devices = sig;
      const act = document.activeElement;
      const focusKey = act && act.dataset ? act.dataset.focusKey : null;
      const hadFocus = !!focusKey && $('lightsGroup').contains(act);
      $('deviceList').replaceChildren(...(mine.length ? mine.map((d) => deviceItem(d, false))
        : [el('li', { class: 'empty-row', text: t(ownLights() ? 'no_adopted' : 'no_lamps') })]));
      $('foundList').replaceChildren(...(found.length ? found.map((d) => deviceItem(d, true))
        : [el('li', { class: 'empty-row', text: t('no_found') })]));
      if (hadFocus) {
        const target = Array.from($('lightsGroup').querySelectorAll('[data-focus-key]')).find((n) => n.dataset.focusKey === focusKey);
        (target || $('scanBtn')).focus();
      }
    }
    renderScan();
    renderOffline();
  }
  function renderScan() {
    const busy = S.scanning || ui.scanPending;
    const b = $('scanBtn');
    if (busy) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled');
    $('scanBtnText').textContent = busy ? t('scanning') : t('scan');
    const txt = busy ? '' : (S.last_scan ? t('last_checked', { ago: ago(S.last_scan) }) : t('never_checked'));
    if ($('scanStatus').textContent !== txt) $('scanStatus').textContent = txt;
  }
  function renderSupply() {                                  // a power supply that keeps lights dark that should be on
    const n = $('supplyNote'), s = window.Outputs.supplyNote();
    if (n) { n.hidden = !s; if (n.textContent !== s) n.textContent = s; }
    if (window.Timeline && window.Timeline.supply) window.Timeline.supply(s);
  }
  function renderOffline() {
    const off = adoptedDevices().filter((d) => !d.online && !d.virtual && !d.net);
    $('offlineNote').hidden = !off.length;
    if (off.length) {
      $('offlineText').textContent = off.length === 1 ? t('offline_one', { name: off[0].name }) : t('offline_many', { n: off.length });
    }
  }

  // ================================================================ actions
  function optimistic(mutate) {
    if (!S) return;
    try { mutate(S); renderAll(); } catch (e) { /* ignore */ }
  }
  function setMode(id, resume) {                     // resume: Turn on, where a show that Turn off stopped goes on instead
    if (!id) return;
    if (resume && window.Recording && window.Recording.off()) { write('POST', '/api/mode', { mode: id, resume: true }); return; }
    if (resume && isObj(ui.showLive) && isObj(ui.showLive.stopped) && ui.showLive.stopped.off) { write('POST', '/api/mode', { mode: id, resume: true }); return; }
    const was = S && [S.mode, S.status];
    optimistic((s) => { s.mode = id; s.status = normStatus({}); });
    write('POST', '/api/mode', { mode: id }).then((res) => {      // (it never arrived: the lights are as they were, and the page says so)
      if (!res && was && S && S.mode === id) optimistic((s) => { s.mode = was[0]; s.status = was[1]; });
    });
  }

  const devPath = (d, action) => '/api/devices/' + encodeURIComponent(d.mac) + '/' + action;
  async function identifyDevice(d) {
    ui.flashing[d.mac] = Date.now() + 3000;
    renderDevices();
    setTimeout(() => { if (S) renderDevices(); }, 3100);
    const res = await write('POST', devPath(d, 'identify'), {});
    if (res) toast(t('flash_toast', { name: d.name }));
    else { delete ui.flashing[d.mac]; if (S) renderDevices(); }
  }
  async function adoptDevice(d) {
    const res = await write('POST', devPath(d, 'adopt'), {});
    if (res) toast(t('adopted_toast', { name: d.name }));
  }
  async function forgetDevice(d) {
    if (!window.confirm(t(d.net ? 'confirm_forget_net' : 'confirm_forget', { name: d.name }))) return;
    const res = await write('POST', devPath(d, 'forget'), {});
    if (res) toast(t('forgot', { name: d.name }));
  }
  async function scanDevices() {
    if (!S || S.scanning || ui.scanPending) return;
    ui.scanPending = true;
    renderScan();
    try { await write('POST', '/api/devices/scan', {}); } finally { ui.scanPending = false; if (S) renderScan(); }
  }

  // manual edits: batch, debounce ~150 ms (max 250 ms while dragging)
  let manualTimer = null, manualFirst = 0;
  function queueManual(patch, immediate) {
    Object.assign(ui.pendingManual, patch);
    if (S && S.mode !== 'manual') optimistic((s) => { s.mode = 'manual'; s.status = normStatus({}); });
    else if (S) [renderLibrary, renderScenes, renderColors, renderManualControls, renderMaker].forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });
    const now = Date.now();
    if (!manualFirst) manualFirst = now;
    clearTimeout(manualTimer);
    if (immediate || now - manualFirst > 250) flushManual();
    else manualTimer = setTimeout(flushManual, 150);
  }
  function flushManual() {
    clearTimeout(manualTimer);
    manualFirst = 0;
    const patch = ui.pendingManual;
    if (!Object.keys(patch).length) return Promise.resolve();
    ui.pendingManual = {};
    if (S) Object.assign(S.manual, patch);
    return write('POST', '/api/manual', patch);
  }

  function pickScene(id) { queueManual({ scene: id }, true); }
  function onColorInput(i, value, final) {
    const hex = normHex(value);
    if (!hex) return;
    const colors = manualView().colors.slice();
    colors[i] = hex;
    markLocal('colors', 1200);
    const inp = $('col' + i);
    if (inp) inp.title = colourName(hex);
    queueManual({ colors }, final);
  }
  // a pleasant next colour: rotate the hue of the last one
  function nextColour(colors) {
    const [r, g, b] = hexToRgb(colors[colors.length - 1] || '#ff9a3c');   // colour-ok: a light colour
    return '#' + [g, b, r].map((v) => v.toString(16).padStart(2, '0')).join('');
  }
  function addColor() {
    const colors = manualView().colors.slice();
    if (colors.length >= 5) return;
    colors.push(nextColour(colors));
    ui.localUntil.colors = 0;
    queueManual({ colors }, true);
    const last = $('col' + (colors.length - 1));
    if (last) last.focus();
  }
  function removeColor(i) {
    const colors = manualView().colors.slice();
    if (colors.length <= 1) return;
    colors.splice(i, 1);
    ui.localUntil.colors = 0;
    queueManual({ colors }, true);
  }
  function applyPalette(p) {
    ui.localUntil.colors = 0;
    queueManual({ colors: p.colors.slice(0, 5) }, true);
  }

  async function playFx(f) {
    await flushManual();
    optimistic((st) => { st.fx_now = f.id; });
    write('POST', '/api/fx/' + encodeURIComponent(f.id) + '/play', {});
  }
  function poolFx(f, on) {
    optimistic((st) => { const x = st.fx.find((y) => y.id === f.id); if (x) x.pool = on; });
    write('POST', '/api/fx/' + encodeURIComponent(f.id) + '/pool', { on });
  }
  // the shows named in a delete question: “Club night” (Demo room), …
  function fxShowList(list) {
    const P = window.Projects;
    const q = lang === 'sv' ? '”' : '“', q2 = '”';         // Swedish quotes are ”…”
    const names = list.map((x) => {
      const n = String((x && (x.name || x.id)) || ''); if (!n) return '';
      const pid = x && x.project ? String(x.project) : '';
      const pn = pid ? (P && P.nameOf ? P.nameOf(pid) : pid) : '';
      return q + n + q2 + (pn ? ' (' + pn + ')' : '');
    }).filter(Boolean);
    return { n: names.length, text: names.slice(0, 6).join(', ') + (names.length > 6 ? ' …' : '') };
  }
  async function deleteFx(f) {
    const url = '/api/fx/' + encodeURIComponent(f.id);
    // ask once: the shows that use it first (GET …/usage), then one question naming them
    let used = null;
    try {
      const r = await fetch(url + '/usage', { headers: { Accept: 'application/json' }, cache: 'no-store' });
      if (r.ok) { const d = await r.json(); if (d && Array.isArray(d.shows)) used = d.shows; }
    } catch (e) { used = null; }                      // unknown: the 409 below still asks
    const askUsed = (list) => { const L = fxShowList(list); return window.confirm(t(L.n === 1 ? 'confirm_delete_fx_used1' : 'confirm_delete_fx_used', { name: f.name, shows: L.text })); };
    if (used && used.length) { if (!askUsed(used)) return; }
    else if (!window.confirm(t('confirm_delete_fx', { name: f.name }))) return;
    let res = null;
    if (used && used.length) res = await write('DELETE', url + '?force=true', {});
    else {
      try { res = await api('DELETE', url, {}); }
      catch (e) {
        // a show started using it in between: name the shows, then delete anyway if asked (their clips go dark)
        const now = e && e.status === 409 && e.detail && Array.isArray(e.detail.shows) ? e.detail.shows : null;
        if (!now || !askUsed(now)) return;
        res = await write('DELETE', url + '?force=true', {});
      }
    }
    if (res) { toast(t('deleted_fx', { name: f.name })); if (ui.maker.id === f.id) newFx(); }
  }
  // how: { auto } = opened by going to the Editor tab (focus stays where it was), else by a button (focus moves in)
  function openStudio(f, copy, how) {
    if (!window.NodeStudio) return;
    ui.fxLink = null;                                   // a link still being looked up: this is newer
    const auto = !!(how && how.auto);
    const same = studio && (f ? f.id : null) === studio.fx && !!copy === !!studio.copy;
    if (studio && !same && studio.saving && studio.saving() && !(how && how.handoff)) { toast(t('studio_saving')); return; }
    const h = hashFor('editor', 'studio');
    if (location.hash !== h) location.hash = h;         // routes once the studio exists (hashchange -> applyRoute)
    ui.studioReplacing = true;                          // the old studio's onClose mustn't route or move focus meanwhile
    try {
      studio = window.NodeStudio.open({ fx: f || null, copy: !!copy, mount: $('editorStudio'), focus: !auto,
        handoff: (how && how.handoff) || null, host: {
        lang: () => lang, toast, write, colors: () => manualView().colors, fxIds: () => (S ? S.fx.map((x) => x.id) : []),
        project: () => {                                // the project on the lights (its shown name: the office's is translated)
          if (!S || !S.project) return null;
          const P = window.Projects, nm = P && P.nameOf ? P.nameOf(S.project.id) : null;
          return { id: S.project.id, name: nm && nm !== S.project.id ? nm : S.project.name || S.project.id };
        },
        onTitle: (text) => { $('editorSub').textContent = text; },
        exportFx: window.LedShader ? (x) => window.LedShader.exportFx(x) : null,
        importFx: window.LedShader ? () => window.LedShader.pickImport() : null,
        onSaved: (id) => store.set('studioFx', JSON.stringify({ id, copy: false })),
        onClosedFor: (text) => { ui.studioClosedNote = text; },
        saved: (id) => (S ? S.fx.find((x) => x.id === id) || null : null),      // the effect as it is saved now
        layoutKey: () => (S && S.project ? S.project.id + '|' + devSig(S) + '|' + (layoutFrom === S.project.id ? layoutRev : '') : ''),
        onClose: () => {
          studio = null;
          $('editorSub').textContent = '';
          if (ui.studioReplacing) return;
          ui.studioClosed = true;                       // closed on purpose: show the empty state, don't reopen
          store.set('studioFx', null);
          applyRoute();
          const b = $('editorNewBtn');
          if (b && ui.route && ui.route.view === 'editor') b.focus({ preventScroll: true });
        },
      } });                                             // the same effect again returns the open studio; another one closes it first (its draft is kept)
    } finally { ui.studioReplacing = false; }
    ui.studioClosed = !studio;                          // couldn't open (editor script missing): show the empty state, don't retry
    if (studio) ui.studioClosedNote = null;
    if (studio) store.set('studioFx', f ? JSON.stringify({ id: f.id, copy: !!copy }) : null);   // reopened after a reload
    applyRoute();
  }
  // the effect the studio had open before a reload (or null for a new one); undefined = wait for the effects list
  function rememberedStudio() {
    let r = null;
    try { r = JSON.parse(store.get('studioFx') || 'null'); } catch (e) { r = null; }
    if (!r || !r.id) return { fx: null, copy: false };
    if (!S) return undefined;
    const f = S.fx.find((x) => x.id === r.id);
    return f && f.graph ? { fx: f, copy: !!r.copy } : { fx: null, copy: false };
  }
  // a link to one effect (#editor/<id>): opens it as the Library's Edit does (a built-in one as Make your own), never plays it
  function openLinked(id, asked) {
    const f = S.fx.find((x) => x.id === id);
    if (!f && !asked) {                                 // perhaps saved a moment ago: ask the server once
      if (!studio) $('editorEmpty').hidden = true;
      const again = () => { if (ui.fxLink === id) openLinked(id, true); };
      api('GET', '/api/state').then(again, again);
      return;
    }
    ui.fxLink = null;
    const auto = !!ui.linkAuto; ui.linkAuto = false;
    if (f && f.graph) { openStudio(f, !!f.builtin, { auto }); return; }
    const text = f ? t('link_not_graph', { name: f.name }) : t('link_missing', { id: id.slice(0, 60) });
    if (studio) { toast(text, true); return; }          // what's open stays open
    ui.studioClosed = true;
    ui.studioClosedNote = text;
    applyRoute();
  }
  function editFx(f, copy) {
    if (f.graph) { openStudio(f, copy); return; }
    ui.maker = { id: copy ? null : f.id, name: copy ? t('my_version', { name: f.name }) : f.name, source: f.source,
      genres: f.genres.join(', '), pool: copy ? false : f.pool };   // (a copy is a new effect: outside the pool)
    if (f.source === 'album' && !Install.songs()) ui.maker.source = 'fixed';      // (no song to take the colours from)
    queueManual({ scene: f.scene, colors: f.colors.length ? f.colors : manualView().colors, speed: f.speed, energy: f.energy,
      audio: f.audio, source: ui.maker.source, name: ui.maker.name }, true);
    go('editor', 'quick');
    renderMaker();
    $('panel-maker').scrollTop = 0;
    setTimeout(() => $('fxName').focus({ preventScroll: true }), 0);   // the button pressed is in the hidden Library now
  }
  function newFx() {
    ui.maker = { id: null, name: '', source: 'fixed', genres: '', pool: false };
    renderMaker();
  }
  async function saveFx() {
    const mk = ui.maker;
    const name = $('fxName').value.trim();
    if (!name) { toast(t('name_required'), true); $('fxName').focus(); return; }
    mk.name = name;
    mk.genres = $('fxGenres').value;
    await flushManual();
    const m = manualView();
    const genres = mk.genres.split(',').map((g) => g.trim().toLowerCase()).filter(Boolean);
    const body = { name, scene: m.scene, source: mk.source, colors: m.colors, speed: m.speed, energy: m.energy, audio: m.audio, genres, pool: mk.pool };
    if (mk.id) body.id = mk.id;
    const res = await write('POST', '/api/fx', body);
    if (res) {
      const saved = arr(res.fx).find((f) => f.name === name && !f.builtin);
      if (saved) mk.id = saved.id;
      toast(t('saved_fx', { name }));
      renderMaker();
    }
  }
  function openSettings(focusId) {
    const d = $('settingsDialog');
    if (!d.open && !ui.calmDraft) { ui.calmOther = null; if (window.Venue) window.Venue.refresh(); renderCalmForm(true); }   // (Calm: the open project's, fetched afresh)
    if (!d.open) { if (d.showModal) d.showModal(); else d.setAttribute('open', ''); }
    if (focusId) setTimeout(() => { const n = $(focusId); if (n) { n.focus({ preventScroll: true }); n.scrollIntoView({ block: 'center' }); } });
  }

  // ================================================================ live preview
  const canvas = $('preview');
  const ctx = canvas.getContext('2d');
  const glowA = document.createElement('canvas'), gA = glowA.getContext('2d');
  const glowB = document.createElement('canvas'), gB = glowB.getContext('2d');
  const PIX = 120;                                // samples per tube in the live feed (engine PREVIEW_PIXELS)
  const pv = { w: 0, h: 0, dpr: 1, n: 3, paths: [], cur: [], target: [], dirty: true, visible: true, lastDraw: 0 };

  function rng(seed) {   // mulberry32: stable pseudo-random paths
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let x = Math.imul(a ^ (a >>> 15), 1 | a);
      x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
  }

  function buildPaths() {
    const { w, h, n } = pv;
    const TAU = Math.PI * 2, M = 360;
    const raw = [];
    let minY = Infinity, maxY = -Infinity;
    for (let k = 0; k < n; k++) {
      const r = rng(4242 + k * 7919);
      const f1 = 0.5 + r() * 0.7, p1 = r() * TAU, f2 = 0.9 + r() * 1.1, p2 = r() * TAU, f3 = 2 + r() * 2;
      const loops = 2 + Math.floor(r() * 3), lp = r() * TAU, lr = w * (0.035 + r() * 0.04);
      const base = h * (n === 1 ? 0.5 : 0.3 + 0.4 * (k / (n - 1)));
      const dir = k % 2 ? -1 : 1;           // alternate directions so the strips cross and tangle
      const pts = new Float32Array((M + 1) * 2);
      for (let i = 0; i <= M; i++) {
        const u = i / M, uu = dir > 0 ? u : 1 - u;
        const x = w * (0.04 + 0.92 * uu) + w * 0.035 * Math.sin(TAU * f1 * u + p1) + lr * Math.cos(TAU * loops * u + lp);
        const y = base + h * 0.2 * Math.sin(TAU * f2 * u + p2) + h * 0.07 * Math.sin(TAU * f3 * u + p1) + lr * 0.9 * Math.sin(TAU * loops * u + lp);
        pts[i * 2] = x; pts[i * 2 + 1] = y;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
      raw.push(pts);
    }
    // fit vertically
    const pad = Math.min(22, h * 0.1);
    const sy = (maxY - minY) > (h - 2 * pad) ? (h - 2 * pad) / (maxY - minY) : 1;
    const oy = (h - (maxY - minY) * sy) / 2 - minY * sy;
    pv.paths = raw.map((pts) => {
      for (let i = 1; i < pts.length; i += 2) pts[i] = pts[i] * sy + oy;
      // place the 60 pixels evenly along the arc length
      const cum = new Float32Array(pts.length / 2);
      for (let i = 1; i < cum.length; i++) cum[i] = cum[i - 1] + Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]);
      const total = cum[cum.length - 1] || 1;
      const leds = new Float32Array(PIX * 2);
      let j = 0;
      for (let p = 0; p < PIX; p++) {
        const d = ((p + 0.5) / PIX) * total;
        while (j < cum.length - 2 && cum[j + 1] < d) j++;
        const seg = cum[j + 1] - cum[j] || 1, f = (d - cum[j]) / seg;
        leds[p * 2] = pts[j * 2] + (pts[j * 2 + 2] - pts[j * 2]) * f;
        leds[p * 2 + 1] = pts[j * 2 + 1] + (pts[j * 2 + 3] - pts[j * 2 + 1]) * f;
      }
      return { pts, leds };
    });
    pv.dirty = true;
  }

  // ---- 3D: the tubes where they really hang (mapping/layout.json via /api/layout) ----
  // world: X along the beams, Y up (0 = ceiling, dips go negative), Z across the room (beam to beam)
  const cam = { az: -0.35, el: -0.62, zoom: 1, dragged: 0 };
  const devSig = (st) => JSON.stringify((st.devices || []).map((d) => [d.mac, d.strips, d.leds]));
  const sameTubes = (a, b) => !!(a && b && a.tubes.length === b.tubes.length && a.tubes.every((x, i) => x.mac === b.tubes[i].mac && x.output === b.tubes[i].output && x.n === b.tubes[i].n));
  let layoutRev = null, layoutFrom = null;              // live.outputs.layout_rev as last seen: Setup, the Patch or the API changed what the 3D view draws
  function followLayout(m) {
    const rev = m.outputs && m.outputs.layout_rev, pid = S && S.project ? S.project.id : '';
    if (rev == null || (rev === layoutRev && pid === layoutFrom)) return;
    const was = layoutRev !== null && pid === layoutFrom;
    layoutRev = rev; layoutFrom = pid;
    if (was) loadLayout(true);
    if (studio && studio.onState) { try { studio.onState(); } catch (e) { console.error(e); } }   // (its preview draws the same lights)
  }
  // follow: the same lights, moved or turned: the view stays as it is (its camera too), and nothing happens if nothing it draws changed
  function loadLayout(follow) {
    fetch('/api/layout').then((r) => (r.ok ? r.json() : null)).then((d) => {
      if (!d || !Array.isArray(d.tubes)) { if (follow) layoutRev = ''; return; }   // (asked for again at the next live message)
      if (follow && pv.rawLayout && JSON.stringify(d) === JSON.stringify(pv.rawLayout)) return;
      const keep = follow && v3 && sameTubes(d, pv.rawLayout);
      const frameEl = canvas.parentElement;
      let note = document.getElementById('noLightsNote');
      if (!note) { note = el('p', { class: 'no-lights-note', id: 'noLightsNote', 'data-i18n': 'no_lights_live', hidden: true }); frameEl.append(note); }
      note.textContent = t('no_lights_live');
      note.hidden = d.tubes.length > 0;
      frameEl.classList.toggle('has-no-lights', !d.tubes.length);
      canvas.hidden = !d.tubes.length;                  // nothing to draw: not even the 2D fallback's last colours
      if (!d.tubes.length) {                            // a project with no lights yet: nothing to draw, say so
        if (v3) { try { v3.destroy(); } catch (e) { /* ignore */ } v3 = null; }
        const h = frameEl.querySelector('.v3d-host');
        if (h) h.remove();
        frameEl.classList.remove('has-v3d');
        pv.layout = null; pv.rawLayout = null; pv.n = 0; pv.paths = []; pv.w = 0; pv.lastStrips = null; pv.dirty = true;
        layoutPreview();
        return;
      }
      let mx = [Infinity, Infinity, Infinity], Mx = [-Infinity, -Infinity, -Infinity];
      const tubes = d.tubes.map((t) => {
        const n = t.n, xyz = t.xyz, pts = [], at = [];
        const P = (i) => [xyz[i * 3], -xyz[i * 3 + 2], xyz[i * 3 + 1]];
        for (let i = 0; i < n; i += 3) { pts.push(P(i)); at.push(i / (n - 1) * (PIX - 1)); }
        pts.push(P(n - 1)); at.push(PIX - 1);
        const leds = [];
        for (let p = 0; p < PIX; p++) leds.push(P(Math.round(p * (n - 1) / (PIX - 1))));   // = the engine's samples
        pts.forEach((q) => { for (let c = 0; c < 3; c++) { mx[c] = Math.min(mx[c], q[c]); Mx[c] = Math.max(Mx[c], q[c]); } });
        return { pts, leds, at };
      });
      const ctr = [(mx[0] + Mx[0]) / 2, (mx[1] + Mx[1]) / 2, (mx[2] + Mx[2]) / 2];
      const R = Math.hypot(Mx[0] - mx[0], Mx[1] - mx[1], Mx[2] - mx[2]) / 2 || 1;
      pv.layout = { tubes, ctr, R, box: [mx, Mx], beams: d.beams || null };
      pv.rawLayout = d;
      if (keep) v3.setLayout(d, { keep: true }); else mountV3();
      pv.n = tubes.length; pv.paths = []; pv.w = 0;
      while (pv.cur.length < pv.n) { pv.cur.push(new Float32Array(PIX * 3)); pv.target.push(new Float32Array(PIX * 3)); }
      layoutPreview(); updatePreviewLabel();
    }).catch(() => { if (follow) layoutRev = ''; });
  }

  // The WebGL view (view3d.js): real tubes with bloom, camera tools, view modes. The 2D canvas above
  // stays as the fallback without WebGL2.
  let v3 = null;
  function v3Strings() { const S3 = window.View3D && window.View3D.strings; return S3 ? Object.assign({}, lang === 'sv' ? S3.sv : S3.en, { label: t('v3_label') }) : {}; }
  function mountV3() {
    if (!window.View3D || !pv.rawLayout) return;
    if (v3) { v3.destroy(); v3 = null; }
    const frameEl = canvas.parentElement;
    let host = frameEl.querySelector('.v3d-host');
    if (!host) { host = el('div', { class: 'v3d-host' }); frameEl.append(host); }
    let settings = null;
    try { settings = JSON.parse(store.get('v3d') || 'null'); } catch (e) { settings = null; }
    let view;
    const fallback = () => {                            // no WebGL2, or the GPU context is gone: back to the 2D canvas
      if (v3) { try { v3.destroy(); } catch (e) { /* ignore */ } }
      v3 = null; host.remove(); frameEl.classList.remove('has-v3d'); pv.w = 0; pv.dirty = true; layoutPreview();
    };
    try {
      view = window.View3D.mount(host, {
        layout: pv.rawLayout, settings: settings || undefined, strings: v3Strings(), hint: true,
        onSettingsChange: (s) => store.set('v3d', JSON.stringify(s)),
        onLost: fallback,
      });
    } catch (e) { console.error(e); view = { supported: false }; }
    if (!view.supported) { v3 = null; fallback(); return; }
    v3 = view;
    frameEl.classList.add('has-v3d');
    if (pv.lastStrips) v3.setFrame(pv.lastStrips);
    if (pv.heads) v3.setHeads(pv.heads);
    if (pv.dark) v3.setDark(pv.dark);
  }

  function project(q, s) {
    const L = pv.layout;
    const x = q[0] - L.ctr[0], y = q[1] - L.ctr[1], z = q[2] - L.ctr[2];
    const ca = Math.cos(cam.az), sa = Math.sin(cam.az), ce = Math.cos(cam.el), se = Math.sin(cam.el);
    const x1 = x * ca - z * sa, z1 = x * sa + z * ca;          // turn around the vertical axis
    const y2 = y * ce - z1 * se, z2 = y * se + z1 * ce;         // tilt: looking up from below
    const d = L.R * 2.6, k = d / (d + z2);                      // perspective
    return [x1 * k, -y2 * k, k];
  }

  function project3D() {
    const L = pv.layout;
    // project, then fit whatever the tubes cover into the box (eased, so the sway doesn't jump)
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    const raw = L.tubes.map((t) => {
      const pts = t.pts.map((q) => project(q)), leds = t.leds.map((q) => project(q));
      pts.forEach((p) => { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); });
      return { pts, leds };
    });
    const pad = 18, fs = Math.min((pv.w - 2 * pad) / (x1 - x0 || 1), (pv.h - 2 * pad) / (y1 - y0 || 1));
    const target = { s: fs, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
    pv.fit = pv.fit && pv.fitW === pv.w ? pv.fit : target;
    pv.fitW = pv.w;
    for (const k of ['s', 'cx', 'cy']) pv.fit[k] += (target[k] - pv.fit[k]) * 0.08;
    const F = pv.fit, s = F.s * cam.zoom;
    const toScreen = (p) => [pv.w / 2 + (p[0] - F.cx) * s, pv.h / 2 + (p[1] - F.cy) * s];
    pv.paths = raw.map((t) => {
      const pts = new Float32Array(t.pts.length * 2), leds = new Float32Array(PIX * 2), depth = new Float32Array(t.pts.length);
      t.pts.forEach((p, i) => { const q = toScreen(p); pts[i * 2] = q[0]; pts[i * 2 + 1] = q[1]; depth[i] = p[2]; });
      t.leds.forEach((p, i) => { const q = toScreen(p); leds[i * 2] = q[0]; leds[i * 2 + 1] = q[1]; });
      return { pts, leds, depth };
    });
    // the ceiling: a faint grid at Y = 0 over the area the tubes cover, and the two beams
    const [mx, Mx] = L.box, lines = [];
    const z0 = L.beams != null ? 0 : mx[2], z1 = L.beams != null ? L.beams : Mx[2];
    for (let x = Math.floor(mx[0]); x <= Math.ceil(Mx[0]); x += 0.5) lines.push([[x, 0, z0], [x, 0, z1], 0]);
    for (let z = z0; z <= z1 + 1e-6; z += 0.5) lines.push([[Math.floor(mx[0]), 0, z], [Math.ceil(Mx[0]), 0, z], (z === z0 || Math.abs(z - z1) < 1e-6) ? 1 : 0]);
    pv.grid = lines.map(([a, b, beam]) => [toScreen(project(a)), toScreen(project(b)), beam]);
  }

  function layoutPreview() {
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width)), h = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (w === pv.w && h === pv.h && dpr === pv.dpr && pv.paths.length === pv.n) return;
    pv.w = w; pv.h = h; pv.dpr = dpr;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    glowA.width = Math.max(1, Math.round(w / 4)); glowA.height = Math.max(1, Math.round(h / 4));
    glowB.width = Math.max(1, Math.round(w / 10)); glowB.height = Math.max(1, Math.round(h / 10));
    if (pv.layout) { project3D(); pv.dirty = true; } else buildPaths();
  }

  function ensureStrips(n) {
    if (pv.layout) n = pv.layout.tubes.length;
    n = Math.max(1, Math.min(8, n));
    if (n !== pv.n) { pv.n = n; pv.paths = []; pv.w = 0; layoutPreview(); updatePreviewLabel(); }
    while (pv.cur.length < n) { pv.cur.push(new Float32Array(PIX * 3)); pv.target.push(new Float32Array(PIX * 3)); }
  }
  function updatePreviewLabel() { canvas.setAttribute('aria-label', t('preview_label', { n: pv.n })); }

  // heads that are dark because of an area that is off limits (offlimits.js): in the 3D view, and in one line under it
  let limitsAt = 0, limitsSaid = '';
  function followLimits(m) {
    window.OffLimits.onLive(m);
    const dark = window.OffLimits.dark();
    if (dark !== pv.dark) { pv.dark = dark; if (v3) v3.setDark(dark); }
    if (m.limits !== undefined || performance.now() - limitsAt > 500) renderLimitsNote();
  }
  function renderLimitsNote() {
    limitsAt = performance.now();
    const names = pv.rawLayout ? arr(pv.rawLayout.tubes) : [];
    const said = window.OffLimits.said((mac) => { const tb = names.find((x) => x.mac === mac); return tb ? str(tb.name) : ''; });
    const sig = said.text + '|' + said.long + '|' + window.OffLimits.T('open');
    if (sig === limitsSaid) return;
    limitsSaid = sig;
    $('limitsNote').hidden = !said.text; $('limitsNoteText').textContent = said.text; $('limitsNoteText').title = said.long === said.text ? '' : said.long;
    $('limitsNote').classList.toggle('is-long', !!said.wrap);
    $('limitsNoteOpen').textContent = window.OffLimits.T('open'); $('limitsNoteOpen').hidden = isRemote();
  }

  function onLive(m) {
    const strips = arr(m.strips);
    pv.lastStrips = strips;
    if (v3) v3.setFrame(strips);
    if (m.heads) { pv.heads = m.heads; if (v3) v3.setHeads(m.heads); }       // (where the programmer or a look aims them)
    if (window.OffLimits) followLimits(m);
    ensureStrips(strips.length || pv.n);
    strips.forEach((s, k) => {
      if (typeof s !== 'string' || !pv.target[k]) return;
      const tg = pv.target[k];
      const count = Math.min(PIX, Math.floor(s.length / 6));
      if (!count) { tg.fill(0); return; }
      for (let p = 0; p < PIX; p++) {
        const src = Math.min(count - 1, Math.floor(p * count / PIX)) * 6;
        for (let c = 0; c < 3; c++) {
          const v = parseInt(s.substr(src + c * 2, 2), 16);
          tg[p * 3 + c] = isFinite(v) ? v : 0;
        }
      }
    });
    ui.live = { level: num(m.level, 0, 1, 0), bpm: num(m.bpm, 20, 300, null), beat: num(m.beat, 0, 1, 0), at: performance.now() };
    if (window.View3D) window.View3D.setBeat(ui.live.bpm, ui.live.beat);       // (the people in the 3D views move to it)
    pv.dirty = true;
    if (window.Inputs) window.Inputs.onLive(m);
    if (window.Recording) window.Recording.onLive(m.recording);
    if (window.Timeline) window.Timeline.onLive(m);
    if (window.Programmer) window.Programmer.onLive(m);
    if (window.Playback) window.Playback.onLive(m);
    if (window.Venue) window.Venue.onLive(m);
    if (window.Tap) window.Tap.onLive(m);
    if (window.Projects && window.Projects.onLive) window.Projects.onLive(m);      // (live.locate: the Locate buttons)
    if (window.Outputs) { window.Outputs.onLive(m); if (m.outputs) renderSupply(); }
    if (window.Layers) window.Layers.onLive(m);
    followLayout(m);
  }

  const boost = (v) => Math.round(255 * Math.pow(v / 255, 0.75));
  // the preview's stage (its lines and the unlit tubes): tokens.css's --stage-*, the same in both modes because the
  // stage stays dark (it shows light); read through theme.js, so a change of the tokens reaches the canvas
  const stageColour = (name) => (window.theme ? window.theme.color(name) : 'transparent');

  // 3D: each tube a neon line, coloured along its length from the live samples; nearer = brighter
  function tubeColour(c, at) {
    const i = Math.min(PIX - 2, Math.floor(at)), f = at - i;
    return [c[i * 3] + (c[i * 3 + 3] - c[i * 3]) * f, c[i * 3 + 1] + (c[i * 3 + 4] - c[i * 3 + 1]) * f, c[i * 3 + 2] + (c[i * 3 + 5] - c[i * 3 + 2]) * f];
  }
  function drawTubes3D() {
    const { w, h } = pv, L = pv.layout;
    let kmin = Infinity, kmax = -Infinity;
    pv.paths.forEach((p) => p.depth.forEach((k) => { if (k < kmin) kmin = k; if (k > kmax) kmax = k; }));
    const near = (k) => 0.5 + 0.5 * (kmax > kmin ? (k - kmin) / (kmax - kmin) : 1);
    const segs = [];                                   // [x0, y0, x1, y1, r, g, b, near]
    pv.paths.forEach((p, k) => {
      const c = pv.cur[k], at = L.tubes[k] && L.tubes[k].at;
      if (!c || !at) return;
      for (let j = 0; j + 1 < at.length; j++) {
        const col = tubeColour(c, (at[j] + at[j + 1]) / 2);
        segs.push([p.pts[j * 2], p.pts[j * 2 + 1], p.pts[j * 2 + 2], p.pts[j * 2 + 3], col[0], col[1], col[2], near((p.depth[j] + p.depth[j + 1]) / 2)]);
      }
    });
    // the tube itself, faintly, so unlit stretches still read
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.lineWidth = 2.4; ctx.strokeStyle = stageColour('--stage-tube');
    pv.paths.forEach((p) => { ctx.beginPath(); for (let i = 0; i < p.pts.length; i += 2) (i ? ctx.lineTo : ctx.moveTo).call(ctx, p.pts[i], p.pts[i + 1]); ctx.stroke(); });
    // glow: wide strokes on small canvases, scaled up (bilinear = soft)
    for (const [g, cv, scale, width] of [[gA, glowA, 4, 1.5], [gB, glowB, 10, 1.3]]) {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = 'source-over';
      g.clearRect(0, 0, cv.width, cv.height);
      g.globalCompositeOperation = 'lighter';
      g.lineCap = 'round'; g.lineWidth = width;
      for (const sg of segs) {
        if (sg[4] + sg[5] + sg[6] < 8) continue;
        const v = sg[7] * 0.75;
        g.strokeStyle = `rgb(${sg[4] * v | 0},${sg[5] * v | 0},${sg[6] * v | 0})`;   // colour-ok: the LEDs' light
        g.beginPath(); g.moveTo(sg[0] / scale, sg[1] / scale); g.lineTo(sg[2] / scale, sg[3] / scale); g.stroke();
      }
    }
    ctx.globalCompositeOperation = 'lighter';
    ctx.imageSmoothingEnabled = true;
    ctx.globalAlpha = 0.35; ctx.drawImage(glowB, 0, 0, w, h);
    ctx.globalAlpha = 0.45; ctx.drawImage(glowA, 0, 0, w, h);
    ctx.globalAlpha = 1;
    // the bright core of the tube
    ctx.lineWidth = Math.max(1.6, Math.min(3, w / 300));
    for (const sg of segs) {
      if (sg[4] + sg[5] + sg[6] < 8) continue;
      const v = sg[7];
      ctx.strokeStyle = `rgb(${boost(sg[4]) * v | 0},${boost(sg[5]) * v | 0},${boost(sg[6]) * v | 0})`;   // colour-ok: the LEDs' light
      ctx.beginPath(); ctx.moveTo(sg[0], sg[1]); ctx.lineTo(sg[2], sg[3]); ctx.stroke();
    }
  }
  function drawPreview(smooth) {
    const { w, h, dpr } = pv;
    if (!w || !pv.paths.length) return;
    // ease towards the latest live frame
    let moving = false;
    for (let k = 0; k < pv.cur.length; k++) {
      const c = pv.cur[k], tg = pv.target[k];
      for (let i = 0; i < c.length; i++) {
        const d = tg[i] - c[i];
        if (Math.abs(d) > 0.5) { c[i] += smooth ? d * 0.35 : d; moving = true; } else c[i] = tg[i];
      }
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, w, h);
    if (pv.layout) {
      project3D();
      ctx.lineWidth = 1;
      for (const [a, b, beam] of pv.grid) {
        ctx.strokeStyle = stageColour(beam ? '--stage-beam' : '--stage-grid');
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      }
      drawTubes3D();
      ctx.globalCompositeOperation = 'source-over';
      pv.dirty = true;
      return;
    }
    // cables
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = stageColour('--stage-cable');
    for (const p of pv.paths) {
      ctx.beginPath();
      for (let i = 0; i < p.pts.length; i += 2) (i ? ctx.lineTo : ctx.moveTo).call(ctx, p.pts[i], p.pts[i + 1]);
      ctx.stroke();
    }
    // glow: draw dots small on low-res canvases, upscale (bilinear smoothing = cheap blur)
    for (const [g, cv, scale, rad] of [[gA, glowA, 4, 2.2], [gB, glowB, 10, 1.7]]) {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = 'source-over';
      g.clearRect(0, 0, cv.width, cv.height);
      g.globalCompositeOperation = 'lighter';
      pv.paths.forEach((p, k) => {
        const c = pv.cur[k]; if (!c) return;
        for (let i = 0; i < PIX; i++) {
          const r = c[i * 3], gg = c[i * 3 + 1], b = c[i * 3 + 2];
          if (r + gg + b < 6) continue;
          g.fillStyle = `rgb(${r | 0},${gg | 0},${b | 0})`;   // colour-ok: the LEDs' light
          g.beginPath(); g.arc(p.leds[i * 2] / scale, p.leds[i * 2 + 1] / scale, rad, 0, Math.PI * 2); g.fill();
        }
      });
    }
    ctx.globalCompositeOperation = 'lighter';
    ctx.imageSmoothingEnabled = true;
    const g3 = pv.layout ? 0.6 : 1;               // the 3D view packs the tubes closer: less glow
    ctx.globalAlpha = 0.5 * g3; ctx.drawImage(glowB, 0, 0, w, h);
    ctx.globalAlpha = 0.6 * g3; ctx.drawImage(glowA, 0, 0, w, h);
    ctx.globalAlpha = 1;
    // the LEDs themselves
    pv.paths.forEach((p, k) => {
      const c = pv.cur[k]; if (!c) return;
      for (let i = 0; i < PIX; i++) {
        const r = c[i * 3], g = c[i * 3 + 1], b = c[i * 3 + 2];
        if (r + g + b < 6) continue;
        ctx.fillStyle = `rgb(${boost(r)},${boost(g)},${boost(b)})`;   // colour-ok: the LEDs' light
        ctx.beginPath(); ctx.arc(p.leds[i * 2], p.leds[i * 2 + 1], 2.3, 0, Math.PI * 2); ctx.fill();
      }
    });
    ctx.globalCompositeOperation = 'source-over';
    pv.dirty = moving || !!pv.layout;
  }

  // drag to look around; after a while it drifts back into a slow sway
  (() => {
    let down = null;
    const touches = new Map();
    let pinch = null;
    canvas.addEventListener('wheel', (e) => {
      if (!pv.layout || !(e.ctrlKey || e.metaKey)) return;     // plain scrolling scrolls the page; ctrl/pinch zooms
      e.preventDefault();
      cam.zoom = Math.max(0.7, Math.min(3, cam.zoom * Math.exp(-e.deltaY * 0.0015)));
      cam.dragged = performance.now(); pv.dirty = true;
    }, { passive: false });
    canvas.addEventListener('pointerdown', (e) => {
      if (!pv.layout) return;
      touches.set(e.pointerId, [e.clientX, e.clientY]);
      if (touches.size === 2) {
        const [a, b] = [...touches.values()];
        pinch = [Math.hypot(a[0] - b[0], a[1] - b[1]), cam.zoom];
        down = null;
        return;
      }
      down = [e.clientX, e.clientY, cam.az, cam.el]; canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (touches.has(e.pointerId)) touches.set(e.pointerId, [e.clientX, e.clientY]);
      if (pinch && touches.size === 2) {
        const [a, b] = [...touches.values()];
        cam.zoom = Math.max(0.7, Math.min(3, pinch[1] * Math.hypot(a[0] - b[0], a[1] - b[1]) / (pinch[0] || 1)));
        cam.dragged = performance.now(); pv.dirty = true;
        return;
      }
      if (!down) return;
      cam.az = down[2] + (e.clientX - down[0]) * 0.008;
      cam.el = Math.max(-1.2, Math.min(0.35, down[3] + (e.clientY - down[1]) * 0.006));
      cam.dragged = performance.now(); pv.dirty = true;
    });
    const up = (e) => { down = null; touches.delete(e.pointerId); if (touches.size < 2) pinch = null; };
    canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('dblclick', () => { cam.az = -0.35; cam.el = -0.62; cam.zoom = 1; cam.dragged = 0; });
  })();

  // ================================================================ scene swatches
  // tiny per-scene animations using your current colours – a hint of what each scene does
  let swatchDirty = true;
  const fract = (x) => x - Math.floor(x);
  const hash = (a, b) => fract(Math.sin(a * 12.9898 + b * 78.233) * 43758.5453);
  function palAt(pal, x) {
    const n = pal.length; if (n === 1) return pal[0];
    const f = fract(x) * n, i = Math.floor(f), k = f - i;
    const a = pal[i % n], b = pal[(i + 1) % n];
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  }
  const mul = (c, v) => [c[0] * v, c[1] * v, c[2] * v];
  const SCENE_FX = {
    glow: (t, i, n, p) => mul(palAt(p, i / n * 0.7 + t * 0.05), 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(i * 0.45 - t * 1.1))),
    aurora: (t, i, n, p) => {
      const c = mul(palAt(p, 0.5 + 0.5 * Math.sin(i * 0.22 + t * 0.6)), 0.15 + 0.85 * Math.pow(0.5 + 0.5 * Math.sin(i * 0.5 - t * 1.4), 2));
      const star = Math.pow(0.5 + 0.5 * Math.sin(t * 3 + i * 7.1), 30) * (hash(i, 1) > 0.75 ? 230 : 0);
      return [c[0] + star, c[1] + star, c[2] + star];
    },
    fireflies: (t, i, n, p) => {
      let v = 0;
      for (let k = 0; k < 4; k++) {
        const pos = fract(hash(k, 3) + t * 0.03 * (k % 2 ? 1 : -1)) * n;
        const d = Math.abs(i - pos);
        v += Math.exp(-d * d / 1.5) * Math.pow(0.5 + 0.5 * Math.sin(t * (1 + k * 0.4) + k * 2), 3);
      }
      return mul(palAt(p, i / n), Math.min(1, v));
    },
    bloom: (t, i, n, p) => {
      const ph = fract(t / 0.7), beat = Math.floor(t / 0.7), r = ph * n * 0.6, d = Math.abs(Math.abs(i - n / 2) - r);
      return mul(palAt(p, beat * 0.37), Math.exp(-d * d / 3) * (1 - ph) + 0.08);
    },
    rain: (t, i, n, p) => {
      let v = 0.12 + 0.12 * Math.sin(i * 0.3 + t);
      for (let k = 0; k < 3; k++) {
        const pos = fract(hash(k, 9) + t * (0.35 + 0.1 * k)) * (n + 6) - 3;
        const d = i - pos;
        if (d <= 0 && d > -4) v += Math.exp(d * 0.9);
      }
      return mul(palAt(p, 0.2 + i / n * 0.5), Math.min(1, v));
    },
    embers: (t, i, n, p) => {
      const fl = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(t * 7 + i * 1.7)) * (0.5 + 0.5 * Math.sin(t * 3.1 + i * 0.6));
      const bolt = fract(t / 2.6) < 0.05 && hash(i, Math.floor(t / 2.6)) > 0.5 ? 200 : 0;
      const c = mul(palAt(p, 0.5 + 0.5 * Math.sin(i * 0.4 + t * 0.4)), fl);
      return [c[0] + bolt, c[1] + bolt, c[2] + bolt];
    },
    confetti: (t, i, n, p) => {
      const slot = Math.floor(t * 3), age = fract(t * 3);
      const on = hash(i, slot) > 0.72, prev = hash(i, slot - 1) > 0.72;
      const v = on ? 1 - age * 0.5 : prev ? 0.5 - age * 0.5 : 0;
      return mul(palAt(p, hash(i, slot + (on ? 0 : -1))), Math.max(0, v));
    },
    // spatial (spatial.py), drawn along one line: a dark room with sharp shapes moving through it
    ripples: (t, i, n, p) => {
      const b = t / 0.55, k = Math.floor(b), r = fract(b) / 2 * n * 0.55, x = r - Math.abs(i - n / 2);
      return mul(palAt(p, k * 0.37), 0.07 + (x < 0 ? Math.exp(-x * x / 2) : Math.exp(-x / 4)) * (1 - fract(b) / 3));
    },
    sweep: (t, i, n, p) => {
      const b = t / 2.2, k = Math.floor(b), at = fract(b) * (n + 12) - 6, x = (k % 2 ? n - 1 - i : i);
      const d = at - x;
      return mul(palAt(p, k * 0.37), 0.07 + (d < 0 ? Math.exp(-d * d / 1.5) : Math.exp(-d / 5)));
    },
    radar: (t, i, n, p) => {
      const at = fract(t / 4.4) * n, d = (at - i + n) % n;
      return mul(palAt(p, Math.floor(t / 4.4) * 0.37), 0.07 + (d > n - 1.5 ? 1 : Math.exp(-d / (n * 0.15))));
    },
    inward: (t, i, n, p) => {
      const b = t / 2.2, ph = fract(b), r = (1 - ph * ph) * n / 2, x = Math.abs(i - n / 2) - r;
      const ring = x < 0 ? Math.exp(-x * x / 2) : Math.exp(-x / 5), core = Math.exp(-((i - n / 2) ** 2) / 8) * Math.exp(-ph * 2.5);
      return mul(palAt(p, Math.floor(b) * 0.37), 0.07 + ring + core);
    },
    spiral: (t, i, n, p) => {
      const v = i / n * 2 - t / 2.2, d = v - Math.round(v);
      return mul(palAt(p, (Math.round(v) % 2) * 0.5), 0.07 + Math.exp(-d * d / 0.03));
    },
    orbit: (t, i, n, p) => {
      let v = 0.07, c = palAt(p, 0);
      for (let k = 0; k < 3; k++) {
        const at = fract(t / 4.4 + k / 3) * n, d = (at - i + n) % n, w = d < n / 3 ? Math.exp(-d / 3) : 0;
        if (w > v) { v = w; c = palAt(p, k / 3); }
      }
      return mul(c, v);
    },
    bounce: (t, i, n, p) => {
      const u = fract(t / 2.6), at = (u < 0.5 ? u * 2 : 2 - u * 2) * (n - 1), d = Math.abs(i - at);
      return mul(palAt(p, Math.floor(t / 1.3) * 0.37), 0.07 + Math.exp(-d * d / 3));
    },
    corners: (t, i, n, p) => {
      const b = t / 0.55, k = Math.floor(b), at = fract(b / 3) * 3 * n * 0.5, x = at - (k % 2 ? n - 1 - i : i);
      return mul(palAt(p, k * 0.37), 0.07 + (x < 0 ? Math.exp(-x * x / 2) : Math.exp(-x / 4)) * 0.9);
    },
    curtains: (t, i, n, p) => {
      const v = 0.5 + 0.3 * Math.sin(i / n * 5 - t * 0.5) + 0.2 * Math.sin(i / n * 8.3 - t * 0.37 + 1);
      return mul(palAt(p, v * 1.2), 0.06 + 0.94 * Math.max(0, Math.min(1, (v - 0.42) * 2.6)) ** 2);
    },
    breathe: (t, i, n, p) => {
      const s = 0.5 - 0.5 * Math.cos(t * 2 * Math.PI / 4.3), rad = (0.12 + s * 0.45) * n, d = Math.abs(i - n / 2);
      return mul(palAt(p, d / n), 0.07 + 0.93 * Math.max(0, Math.min(1, (rad - d) / (n * 0.15) + 0.5)));
    },
    lanterns: (t, i, n, p) => {
      let v = 0.07, c = palAt(p, 0);
      for (let k = 0; k < 4; k++) {
        const len = 5 + k * 1.3, age = fract(t / len + hash(k, 5)), slot = Math.floor(t / len + hash(k, 5));
        const at = hash(k, slot + 11) * n, d = i - at, w = Math.sin(Math.PI * age) ** 2 * Math.exp(-d * d / 6);
        if (w > v) { v = w; c = palAt(p, k / 4); }
      }
      return mul(c, v);
    },
    tide: (t, i, n, p) => {
      const line = (0.2 + 0.6 * (0.5 - 0.5 * Math.cos(t * 2 * Math.PI / 17))) * n, under = line - i;
      const wet = Math.max(0, Math.min(1, under / 4 + 0.5)), foam = Math.exp(-under * under / 4) * 0.45;
      const c = palAt(p, 0.15 + Math.max(0, under) / n);
      return [c[0] * (0.07 + 0.68 * wet) + p[0][0] * foam, c[1] * (0.07 + 0.68 * wet) + p[0][1] * foam, c[2] * (0.07 + 0.68 * wet) + p[0][2] * foam];
    },
    comets: (t, i, n, p) => {
      const ph = fract(t / 1.4), head = ph * (n + 10) - 5, d = head - i;
      const v = d >= 0 ? Math.exp(-d * 0.45) : (d > -1 ? 1 : 0);
      return mul(palAt(p, Math.floor(t / 1.4) * 0.41), v);
    },
  };
  function drawSwatches(t) {
    const m = manualView();
    const pal = m.colors.map(hexToRgb);
    const speed = 0.3 + (m.speed / 100) * 1.7;
    if (ui.route && ui.route.view === 'library') {
      $('view-library').querySelectorAll('.panel:not([hidden]) canvas.fx-swatch').forEach((cv) => {
        const fx = SCENE_FX[cv.dataset.scene] || SCENE_FX.glow;
        const p = (cv.dataset.colors || '#ff9a3c').split(',').map(hexToRgb);   // colour-ok: a light colour
        const g = cv.getContext('2d'), n = cv.width, img = g.createImageData(n, 1);
        for (let i = 0; i < n; i++) {
          let c;
          try { c = fx(t, i, n, p); } catch (e) { c = [0, 0, 0]; }
          img.data[i * 4] = Math.min(255, c[0]); img.data[i * 4 + 1] = Math.min(255, c[1]); img.data[i * 4 + 2] = Math.min(255, c[2]); img.data[i * 4 + 3] = 255;
        }
        g.putImageData(img, 0, 0);
      });
    }
    if (!(ui.route && ui.route.view === 'editor' && ui.route.sub === 'quick')) return;
    $('sceneGrid').querySelectorAll('canvas.scene-swatch').forEach((cv) => {
      const fx = SCENE_FX[cv.dataset.scene] || SCENE_FX.glow;
      const g = cv.getContext('2d'), n = cv.width;
      const img = g.createImageData(n, 1);
      for (let i = 0; i < n; i++) {
        let c;
        try { c = fx(t * speed, i, n, pal); } catch (e) { c = [0, 0, 0]; }
        img.data[i * 4] = Math.min(255, c[0]); img.data[i * 4 + 1] = Math.min(255, c[1]); img.data[i * 4 + 2] = Math.min(255, c[2]); img.data[i * 4 + 3] = 255;
      }
      g.putImageData(img, 0, 0);
    });
  }

  // ================================================================ animation loop
  let lastSwatch = 0, lastPulse = '';
  function frame(now) {
    requestAnimationFrame(frame);
    const reduced = reduceMotion.matches;
    // preview: smooth at up to ~40 fps, or a still frame every 2 s with reduced motion
    if (pv.layout && !reduced && now - cam.dragged > 6000) {
      cam.az += (-0.35 + 0.35 * Math.sin(now / 9000) - cam.az) * 0.02;       // slow sway
    }
    if (!v3 && pv.visible && pv.dirty && now - pv.lastDraw >= (reduced ? 2000 : 24)) {
      drawPreview(!reduced);
      pv.lastDraw = now;
    }
    // scene swatches (only when visible)
    if (S && ui.route && (ui.route.view === 'library' || (ui.route.view === 'editor' && ui.route.sub === 'quick'))) {
      if (reduced) { if (swatchDirty) { drawSwatches(3); swatchDirty = false; } } else if (now - lastSwatch > 66) { drawSwatches(now / 1000); lastSwatch = now; }
    }
    // beat pulse on the now-playing card (and the smiley)
    let pulse = 0;
    if (!reduced && S && S.mode === 'music' && ui.live) {
      let ph = ui.live.beat;
      if (ui.live.bpm) ph = fract(ph + (now - ui.live.at) / (60000 / ui.live.bpm));
      pulse = Math.exp(-ph * 7) * (0.4 + 0.6 * clamp01(ui.live.level * 1.5));
      $('meterFill').style.width = Math.round(clamp01(ui.live.level) * 100) + '%';
    }
    const ps = pulse.toFixed(2);
    if (ps !== lastPulse) { lastPulse = ps; document.documentElement.style.setProperty('--pulse', ps); }
  }

  // ================================================================ routes (#live, #library, #library/pool, #editor, #editor/quick, #editor/<effect id>)
  const VIEWS = { live: [''], programmer: [''], library: ['all', 'pool'], editor: ['studio', 'quick'], timeline: [''], setup: ['devices', 'mapping', 'groups', 'limits', 'projection', 'assistant'], inputs: ['controls', 'midi', 'network', 'camera', 'people', 'music'],
    outputs: ['pixels', 'patch', 'osc', 'midi', 'power', 'budget', 'sent'], docs: [''] };
  let studio = null;                                  // the node studio in the Editor tab, once opened
  function parseRoute() {
    const [v, sub, ...more] = (location.hash || '').replace(/^#\/?/, '').split('/');
    if (!Object.prototype.hasOwnProperty.call(VIEWS, v)) return { view: 'live', sub: '' };
    if (v === 'docs') return { view: v, sub: [sub || '', ...more].join('/') };      // #docs/<page>/<heading>
    if (v === 'editor' && sub && !VIEWS.editor.includes(sub)) {        // a link to one effect
      let fx = sub;
      try { fx = decodeURIComponent(sub); } catch (e) { /* not encoded: as it stands */ }
      return { view: v, sub: 'studio', fx };
    }
    return { view: v, sub: VIEWS[v].includes(sub) && !(sub === 'pool' && songsOff()) ? sub : VIEWS[v][0] };
  }
  function hashFor(view, sub) { return '#' + view + (sub && sub !== VIEWS[view][0] ? '/' + sub : ''); }
  function go(view, sub) {
    const h = hashFor(view, sub || VIEWS[view][0]);
    if (location.hash !== h) location.hash = h;     // hashchange -> applyRoute
    else applyRoute();
  }
  // ---- for the assistant (assistant.js): the thing open on this page, whether it may be left, and going to a thing
  function openItem() {
    const v = ui.route ? ui.route.view + '/' + ui.route.sub : '';
    return String((v === 'editor/studio' ? studio && studio.fx : v === 'setup/groups' ? window.Groups.shown() : v === 'timeline/' ? window.Timeline.shown() : '') || '');
  }
  // unsaved changes, a question on screen or something being typed: the page stays as it is
  function pageBusy() {
    const a = document.activeElement, typing = a && $('main').contains(a) && a.matches('input:not([type=range]):not([type=checkbox]):not([type=radio]), textarea, [contenteditable]');
    return !!(window.Projects.busy() || (studio && studio.dirty()) || (ui.route && ui.route.view === 'editor' && ui.route.sub === 'quick') || typing || document.querySelector('dialog[open]'));
  }
  function goPlace(p, person) {                          // (person: they asked to go there; otherwise the keyboard stays where it is)
    const to = { 'setup/groups': window.Groups, 'inputs/controls': window.Inputs, 'timeline/': window.Timeline, 'setup/projection': window.ProjectionEditor }[p.view + '/' + p.sub];
    ui.linkAuto = !person && p.view === 'editor';
    if (p.view === 'editor') { const h = '#editor/' + encodeURIComponent(p.item); if (studio && studio.fx === p.item && !studio.copy) { ui.linkAuto = false; go('editor', 'studio'); } else location.hash = h; return; }
    if (p.view === 'setup' && p.sub === 'devices') window.Projects.previewFx(p.item);
    if (p.view === 'outputs' && p.item) window.Outputs.wantFixture(p.item, person ? 'row' : 'look');
    go(p.view, p.sub);
    if (to && p.item) to.show(p.item);
  }
  // phones: Inputs, Outputs and Docs open from More in the tab bar
  function closeMore(view) {
    const b = $('navMore');
    if (!b) return;
    if (view) b.classList.toggle('is-current', ['programmer', 'inputs', 'outputs', 'docs'].includes(view));
    b.setAttribute('aria-expanded', 'false');
    $('navExtra').classList.remove('is-open');
  }
  function wireMore() {
    const b = $('navMore'), box = $('navExtra');
    if (!b) return;
    b.addEventListener('click', () => { const open = box.classList.toggle('is-open'); b.setAttribute('aria-expanded', String(open)); });
    document.addEventListener('pointerdown', (e) => { if (!b.contains(e.target) && !box.contains(e.target)) closeMore(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && box.classList.contains('is-open')) { closeMore(); b.focus(); } });
    for (const n of [b, box]) n.addEventListener('focusout', (e) => { const to = e.relatedTarget; if (to && !b.contains(to) && !box.contains(to)) closeMore(); });
    box.addEventListener('click', () => closeMore());      // the tab already showing, too
  }
  function setTitle(r) {
    const subKey = { pool: 'view_pool', quick: 'ed_quick', mapping: 'setup_mapping', groups: 'setup_groups', limits: 'setup_limits', projection: 'setup_projection', assistant: 'setup_assistant', midi: 'in_midi', network: 'in_network', camera: 'in_camera', people: 'in_people', music: 'in_music',
      patch: 'out_patch', power: 'out_power', budget: 'out_budget', sent: 'out_sent' }[r.sub] || (r.sub === 'osc' ? 'OSC' : '');
    const label = r.view === 'docs' ? (window.Docs ? window.Docs.title() : '') : subKey ? t(subKey) : '';
    const mon = POP && document.body.classList.contains('is-mon') && $('ptMonTitle') ? $('ptMonTitle').textContent : '';
    const where = mon || (label ? label + ' · ' : '') + t('nav_' + r.view);
    // an app window (installed, or open-room-lights.cmd): the taskbar shows the start, so the app and the project lead
    // Live, Library and Editor act on the project on the lights (as projects.js' "elsewhere" notices say); Setup,
    // Inputs, Outputs and the Timeline on the open one; Docs on neither
    const P = window.Projects, app = window.AppWindow && window.AppWindow.standalone();
    const proj = !app ? null : r.view === 'docs' ? '' : ['live', 'library', 'editor'].includes(r.view) ? lightsName() : P && P.openName ? P.openName() : '';
    const title = proj != null ? t('appTitle') + (proj ? ' · ' + proj : '') + ' · ' + where : where + ' · ' + t('appTitle');
    if (document.title !== title) document.title = title;          // (called with every state update via Projects)
  }
  function applyRoute() {
    const r = parseRoute();
    // leaving Setup or Inputs with unsaved changes (mapping, groups, controls, the camera pose): stay, and ask
    // (save, discard or keep editing)
    const guarded = ui.route && ['setup', 'inputs', 'outputs', 'timeline'].includes(ui.route.view) && r.view !== ui.route.view;
    if (guarded && !ui.leaveOk && window.Projects && window.Projects.unsaved && window.Projects.unsaved()) {
      const to = location.hash;
      history.replaceState(null, '', hashFor(ui.route.view, ui.route.sub));
      window.Projects.confirmLeave().then((ok) => { if (ok) { ui.leaveOk = true; location.hash = to; } });
      return;
    }
    ui.leaveOk = false;
    const changed = !ui.route || ui.route.view !== r.view || ui.route.sub !== r.sub;
    ui.route = r;
    for (const v of Object.keys(VIEWS)) { const s = $('view-' + v); if (s) s.hidden = v !== r.view; }
    closeMore(r.view);
    document.querySelectorAll('.nav-link').forEach((a) => {
      if (a.dataset.route === r.view) {
        a.setAttribute('aria-current', 'page');
        const nav = a.closest('.nav');                      // a low window: the tab list scrolls
        if (nav && nav.scrollHeight > nav.clientHeight + 1 && a.offsetParent) a.scrollIntoView({ block: 'nearest' });
      } else a.removeAttribute('aria-current');
    });
    document.querySelectorAll('#view-' + r.view + ' .seg-link').forEach((a) => {
      if (a.dataset.sub === r.sub) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    $('panel-library').hidden = !(r.view === 'library' && r.sub === 'all');
    $('panel-pool').hidden = !(r.view === 'library' && r.sub === 'pool');
    const inStudio = r.view === 'editor' && r.sub === 'studio';
    $('editorStudio').hidden = r.view !== 'editor' || r.sub !== 'studio';
    $('panel-maker').hidden = !(r.view === 'editor' && r.sub === 'quick');
    $('editorEmpty').hidden = !!studio;
    $('editorClosedNote').hidden = !!studio || !ui.studioClosedNote;      // why the studio closed by itself
    $('editorClosedNote').textContent = ui.studioClosedNote || '';
    $('editorSub').hidden = !inStudio;                  // "Editing X" belongs to the studio, not Quick effect
    if (studio && studio.setVisible) studio.setVisible(inStudio);
    if (window.Projects) window.Projects.setVisible(r.view === 'setup', r.sub);
    if (window.Inputs) window.Inputs.setVisible(r.view === 'inputs', r.sub);
    if (window.Outputs) window.Outputs.setVisible(r.view === 'outputs', r.sub);
    document.documentElement.dataset.view = r.view;
    if (window.Docs) window.Docs.setVisible(r.view === 'docs', r.sub);
    if (window.Timeline) window.Timeline.setVisible(r.view === 'timeline');
    if (window.Programmer) window.Programmer.setVisible(r.view === 'programmer');
    if (window.ProjectionLive) window.ProjectionLive.setVisible(r.view === 'live');
    if (window.Assistant) window.Assistant.onRoute();      // (following the assistant ends when the person goes somewhere)
    if (changed) {
      swatchDirty = true;
      pv.dirty = true;
      if (r.view === 'live') requestAnimationFrame(layoutPreview);   // the preview was hidden: size it again
      setTitle(r); applyPop(r);
    }
    // the Editor's studio tab with nothing open yet: reopen the last effect (or start a new graph), unless the user closed it
    ui.studioWaiting = false;
    if (r.fx || !inStudio) ui.fxLink = null;
    if (r.fx && window.NodeStudio) {                    // #editor/<effect id>
      if (!S) { ui.studioWaiting = true; $('editorEmpty').hidden = true; return; }   // effects not loaded yet
      history.replaceState(null, '', hashFor('editor', 'studio'));    // Back goes to the page before the link
      ui.fxLink = r.fx;
      openLinked(r.fx, false);
      return;
    }
    if (ui.fxLink) { $('editorEmpty').hidden = true; return; }        // openLinked is asking for the effects again
    if (inStudio && !studio && !ui.studioClosed && window.NodeStudio && !ui.studioReplacing) {
      const last = rememberedStudio();
      if (last === undefined) { ui.studioWaiting = true; $('editorEmpty').hidden = true; return; }   // effects not loaded yet
      const handoff = ui.studioHandoff || null;
      ui.studioHandoff = null;
      openStudio(last.fx, last.copy, { auto: true, handoff });
      return;
    }
  }

  // ================================================================ wiring
  function wire() {
    document.querySelector('.skip').addEventListener('click', (e) => { e.preventDefault(); $('main').focus(); });
    const setLang = async (to) => {
      lang = to;
      applyStaticStrings();
      ui.sigs = {};
      buildStaticLists();
      updatePreviewLabel();
      if (v3) { if (v3.setStrings) v3.setStrings(v3Strings()); else mountV3(); }
      setConn(ui.conn);
      renderAll();
      if (window.Projects) window.Projects.setLang();
      if (window.Inputs) window.Inputs.setLang();
      if (window.Timeline) window.Timeline.setLang();
      if (window.Outputs) window.Outputs.setLang();
      if (window.Docs) window.Docs.setLang();
      if (window.Layers) window.Layers.onState();
      showTips();
      if (window.Programmer) window.Programmer.setLang();
      if (window.Playback) window.Playback.setLang();
      if (window.Recording) window.Recording.setLang();
      if (window.Assistant) window.Assistant.setLang();
      if (window.ProjectionLive) window.ProjectionLive.setLang();
      applyRail();
      ui.route = null;
      if (studio) {                                     // the studio comes back in the new language, same effect
        await studio.idle();                            // a save in flight finishes first (it may give the effect an id)
        if (!studio) { applyRoute(); return; }
        const f = studio.fx && S ? S.fx.find((x) => x.id === studio.fx) : null;
        const copy = studio.copy;
        ui.studioReplacing = true;
        let handoff = null;
        try { handoff = studio.handoff(); } finally { ui.studioReplacing = false; }   // keeps "Show on the ceiling" and people
        ui.studioClosed = false;
        store.set('studioFx', f ? JSON.stringify({ id: f.id, copy: !!copy }) : null);
        const r = parseRoute();
        if (r.view === 'editor' && r.sub === 'studio') { openStudio(f, copy, { auto: true, handoff }); return; }
        ui.studioHandoff = handoff;                     // reopened the next time the Editor shows
      }
      applyRoute();
    };
    $('langBtn').addEventListener('click', () => { store.set('lang', lang === 'sv' ? 'en' : 'sv'); setLang(lang === 'sv' ? 'en' : 'sv'); });
    window.addEventListener('storage', (e) => {           // another window or tab of this browser changed it
      const to = e.key === 'roomlights.lang' ? store.get('lang') : null;
      if ((to === 'sv' || to === 'en') && to !== lang) setLang(to);
    });

    $('studioBtn').addEventListener('click', () => openStudio(null, false));
    if ($('importFxBtn')) $('importFxBtn').addEventListener('click', () => { if (window.LedShader) window.LedShader.pickImport(); });

    $('musicToggle').addEventListener('click', () => {
      if (!S) return;
      setMode(S.mode === 'music' ? (ui.lastNonMusic || 'manual') : 'music');
    });

    window.addEventListener('hashchange', applyRoute);
    $('quickNewBtn').addEventListener('click', () => { newFx(); go('editor', 'quick'); $('panel-maker').scrollTop = 0; setTimeout(() => $('fxName').focus(), 0); });
    $('editorNewBtn').addEventListener('click', () => openStudio(null, false));

    for (const [id, out] of [['speed', 'speedOut'], ['energy', 'energyOut']]) {
      const input = $(id);
      input.addEventListener('input', () => {
        const v = num(input.value, 0, 100, 50);
        setRange(input, $(out), v);
        markLocal(id);
        queueManual({ [id]: v }, false);
      });
      input.addEventListener('change', () => { markLocal(id); flushManual(); });
    }

    $('audioToggle').addEventListener('click', () => {
      const v = !(manualView().audio);
      markLocal('audio', 800);
      $('audioToggle').setAttribute('aria-pressed', String(v));
      $('audioState').textContent = v ? t('on') : t('off');
      queueManual({ audio: v }, true);
    });

    let brightTimer = null, brightFirst = 0;
    const sendBright = () => { clearTimeout(brightTimer); brightFirst = 0; write('POST', '/api/brightness', { value: num($('brightness').value, 0, 100, 80) }); };
    $('brightness').addEventListener('input', () => {
      const v = num($('brightness').value, 0, 100, 80);
      setRange($('brightness'), $('brightnessOut'), v, '\u00a0%');
      markLocal('brightness');
      if (S) S.brightness = v;
      const now = Date.now();
      if (!brightFirst) brightFirst = now;
      clearTimeout(brightTimer);
      if (now - brightFirst > 250) sendBright(); else brightTimer = setTimeout(sendBright, 150);
    });
    $('brightness').addEventListener('change', () => { markLocal('brightness'); sendBright(); });

    $('offBtn').addEventListener('click', () => {
      if (!S) return;
      if (S.mode === 'off') setMode(ui.lastOn && ui.lastOn !== 'off' ? ui.lastOn : 'manual', true);
      else setMode('off');
    });
    $('ownToggle').addEventListener('click', () => { if (S) setOwn({ on: !S.music_colors.on }, true); });
    $('calmBtn').addEventListener('click', () => {
      if (!S) return;
      S.calm = S.calm === false;
      ui.calmWant = S.calm;
      markLocal('calm', 4000);
      renderDock();
      write('POST', '/api/calm', { on: S.calm });
    });
    $('wledBtn').addEventListener('click', () => setMode('wled'));

    $('fxName').addEventListener('input', () => { ui.maker.name = $('fxName').value; });
    $('fxName').addEventListener('change', () => {
      ui.maker.name = $('fxName').value.trim();
      if (S && S.mode === 'manual') queueManual({ name: ui.maker.name }, true);   // naming alone mustn't take over the ceiling
    });
    $('fxGenres').addEventListener('input', () => { ui.maker.genres = $('fxGenres').value; });
    $('fxPoolToggle').addEventListener('click', () => { ui.maker.pool = !ui.maker.pool; renderMaker(); });
    $('fxSave').addEventListener('click', saveFx);
    $('fxNew').addEventListener('click', newFx);
    $('settingsBtn').addEventListener('click', () => { ui.calmWant = null; openSettings(); });   // (Calm: the open project's)
    wireCalmForm();
    $('showNoteOpen').addEventListener('click', () => go('timeline'));
    $('recNoteOpen').addEventListener('click', () => window.Recording.open({ project: S.project.id, show: null, save: async () => true }));
    $('limitsNoteOpen').addEventListener('click', async () => {      // (Setup shows the open project: that must be the one on the lights)
      const P = window.Projects;
      if (S && S.project && P.openId() !== S.project.id && (await P.openProject(S.project.id)) === false) return;
      go('setup', 'limits');
    });
    const ofProject = (path, body) => { if (S && S.project) api('POST', '/api/projects/' + encodeURIComponent(S.project.id) + path, body).then(refreshState, () => {}); $('liveHeading').focus({ preventScroll: true }); };      // (the line goes away)
    $('progNoteOff').addEventListener('click', () => ofProject('/programmer/live', { live: false }));
    $('lookNoteStop').addEventListener('click', () => ofProject('/looks/stop', {}));
    $('nightLight').addEventListener('click', () => {
      const lit = S && S.night.lit_until && S.night.lit_until * 1000 > Date.now();
      write('POST', '/api/night/light', { minutes: lit ? 0 : 60 });
    });
    $('nightToggle').addEventListener('click', () => {
      nightOn($('nightToggle').getAttribute('aria-pressed') !== 'true');
    });
    $('nightOff').addEventListener('click', async () => { await nightOn(false); $('liveHeading').focus({ preventScroll: true }); });      // (the line goes away)
    $('nightForm').addEventListener('input', () => { ui.nightDirty = true; });
    $('nightForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const res = await write('POST', '/api/settings', { night: { start: $('nightStart').value, end: $('nightEnd').value } });
      if (res) { ui.nightDirty = false; renderNight(); toast(t('night_saved')); }
    });
    wireTheme();
    if (window.Tips) window.Tips.add('app', I18N);      // (hover help)
    wireTips();
    $('settingsClose').addEventListener('click', () => $('settingsDialog').close());
    $('settingsDialog').addEventListener('click', (e) => { if (e.target === $('settingsDialog')) $('settingsDialog').close(); });

    const myName = $('myName');
    myName.value = ui.name;
    const saveName = () => {
      ui.name = myName.value.trim().slice(0, 40);
      store.set('name', ui.name);
      if (S) renderTop();
    };
    myName.addEventListener('change', saveName);
    myName.addEventListener('blur', saveName);
    myName.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveName(); myName.blur(); } });
    $('nameNudge').addEventListener('click', () => openSettings('myName'));
    const toDevices = () => { go('setup', 'devices'); setTimeout(() => { const h = $('setupName'); if (h) h.focus(); }, 60); };     // (once the page is there)
    $('madeNoteGo').addEventListener('click', toDevices);
    $('lightsDmxGo').addEventListener('click', () => { $('settingsDialog').close(); go('outputs', 'patch'); });
    $('lightsGo').addEventListener('click', () => { $('settingsDialog').close(); toDevices(); });
    $('otherCopy').addEventListener('click', async () => {
      const s = $('otherAddress').textContent;
      let ok = false;
      try { if (navigator.clipboard) { await navigator.clipboard.writeText(s); ok = true; } } catch (e) { /* the old way below */ }
      if (!ok) {                                         // (over plain http from another computer there is no clipboard API)
        const range = document.createRange(), sel = getSelection();
        range.selectNodeContents($('otherAddress')); sel.removeAllRanges(); sel.addRange(range);
        try { ok = document.execCommand('copy'); } catch (e) { /* not allowed */ }
        if (ok) sel.removeAllRanges();
      }
      const say = $('otherSay');                          // (a toast would lie behind the open settings, and unread)
      say.textContent = ''; setTimeout(() => { say.textContent = t(ok ? 'copied' : 'copy_by_hand'); }, 50);
      clearTimeout(ui.copyTimer); ui.copyTimer = setTimeout(() => { say.textContent = ''; }, ok ? 4000 : 12000);
    });

    const form = $('settingsForm');
    form.addEventListener('input', () => { ui.settingsDirty = true; });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const lat = parseFloat($('lat').value), lon = parseFloat($('lon').value);
      const err = $('settingsError');
      if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
        err.textContent = t('bad_coords'); err.hidden = false; $('lat').focus(); return;
      }
      err.hidden = true;
      const res = await write('POST', '/api/settings', {
        location: { name: $('locName').value.trim() || 'Here', lat, lon }, price_area: $('priceArea').value,
      });
      if (res) { ui.settingsDirty = false; renderSettings(); toast(t('settings_saved')); }
    });

    if ('ResizeObserver' in window) new ResizeObserver(() => layoutPreview()).observe(canvas);
    else window.addEventListener('resize', layoutPreview);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver((entries) => { pv.visible = entries[entries.length - 1].isIntersecting; pv.dirty = true; }).observe(canvas);
    }
    setInterval(() => { if (S) { $('lastChange').textContent = lastChangeText(S.last_change, true); renderScan(); } }, 20000);
    $('scanBtn').addEventListener('click', scanDevices);
    $('offlineShow').addEventListener('click', () => openSettings('lightsGroup'));
  }

  function buildStaticLists() {
    const paletteChips = (use) => PALETTES.map((p) => el('button', {
      type: 'button', class: 'chip', 'aria-label': t('use_palette', { name: t('pal_' + p.id) }), onclick: () => use(p),
    }, el('span', { class: 'chip-dots', 'aria-hidden': 'true', style: `background:conic-gradient(${p.colors.join(',')},${p.colors[0]})` }),
    el('span', { 'aria-hidden': 'true', text: t('pal_' + p.id) })));
    $('paletteChips').replaceChildren(...paletteChips(applyPalette));
    $('ownChips').replaceChildren(...paletteChips((p) => setOwn({ colors: p.colors.slice() }, true)));

    $('sourcePicker').replaceChildren(...SOURCES.filter((src) => src !== 'album' || Install.songs()).map((src) => el('button', {
      type: 'button', role: 'radio', 'aria-checked': 'false', 'data-source': src,
      onclick: () => { ui.maker.source = src; queueManual({ source: src }, true); renderMaker(); },
    }, t('src_' + src))));
    $('libFilters').replaceChildren(...FILTERS.filter((f) => f !== 'pool' || Install.songs()).map((f) => el('button', {
      type: 'button', class: 'filter', 'aria-pressed': 'false', 'data-filter': f,
      onclick: () => { ui.filter = f; renderLibrary(); },
    }, t('filt_' + f))));
    $('genreChips').replaceChildren(...GENRE_SUGGESTIONS.map((g) => el('button', {
      type: 'button', class: 'chip plain', onclick: () => {
        const cur = $('fxGenres').value.split(',').map((x) => x.trim()).filter(Boolean);
        if (!cur.includes(g)) cur.push(g);
        $('fxGenres').value = cur.join(', ');
        ui.maker.genres = $('fxGenres').value;
      },
    }, g)));

    $('cityChips').replaceChildren(...CITIES.map((c) => el('button', {
      type: 'button', class: 'chip plain', onclick: () => {
        $('locName').value = c.name; $('lat').value = String(c.lat); $('lon').value = String(c.lon); $('priceArea').value = c.area;
        ui.settingsDirty = true;
        $('settingsError').hidden = true;
      },
    }, t('use_city', { city: c.name }))));
  }

  // ================================================================ Settings › Appearance: System / Light / Dark (theme.js)
  // per browser (localStorage), never sent to the server; a radio group: arrows move and choose, Tab leaves
  function showTheme() {
    const c = window.theme ? window.theme.choice() : 'system';
    $('themePicker').querySelectorAll('[data-choice]').forEach((b) => {
      const on = b.dataset.choice === c;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    });
  }
  function wireTheme() {
    const box = $('themePicker');
    if (!box) return;
    const pick = (b) => { if (!b || !window.theme) return; window.theme.set(b.dataset.choice); showTheme(); b.focus(); };
    box.addEventListener('click', (e) => pick(e.target.closest('[data-choice]')));
    box.addEventListener('keydown', (e) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const all = Array.from(box.querySelectorAll('[data-choice]'));
      const i = all.indexOf(document.activeElement);
      pick(all[(Math.max(0, i) + step + all.length) % all.length]);
    });
    // the mode changed (here, in another tab, or the system's while on System): the radios and the canvases follow
    window.addEventListener('themechange', () => { showTheme(); pv.dirty = true; swatchDirty = true; });
    showTheme();
  }

  // hover help (tips.js), on or off in this browser
  function showTips() {
    const b = $('tipsToggle'), on = !!window.Tips && window.Tips.on();
    if (!b) return;
    b.hidden = !window.Tips;
    b.setAttribute('aria-pressed', String(on));
    $('tipsState').textContent = on ? t('on') : t('off');
  }
  function wireTips() {
    if ($('tipsToggle')) $('tipsToggle').addEventListener('click', () => { window.Tips.set(!window.Tips.on()); showTips(); });
    showTips();
  }

  // ================================================================ the sidebar rail (desktop): icons only, remembered
  // or while the Assistant panel leaves too little room (ui.railOpen: unfolded again by hand); that isn't remembered
  // a window of its own (?window=1, opened by popBtn, the monitor or the desktop app's icon): the page without the sidebar, until
  // something in it leads to another page
  const POP = (() => { const q = new URLSearchParams(location.search); return q.has('window') ? { project: q.get('project') || '', monitor: q.get('monitor') || '', view: '' } : null; })();
  function applyPop(r) {
    if (!POP) return;
    POP.view = POP.view || r.view;
    document.body.classList.toggle('is-pop', POP.view === r.view);
  }
  function openOwnWindow() {
    const P = window.Projects, q = new URLSearchParams({ window: '1' }), r = ui.route || parseRoute();
    if (P && P.openId()) q.set('project', P.openId());
    window.open('/?' + q + (location.hash || hashFor(r.view, r.sub)), 'lightshaders-' + r.view + (r.sub ? '-' + r.sub : ''), 'popup,width=1100,height=760');
  }
  const railForced = () => !!(window.Assistant && window.Assistant.needsRail() && !ui.railOpen);
  function applyRail() {
    const on = store.get('rail') === '1' || railForced();
    document.body.classList.toggle('rail', on);
    const b = $('railBtn');
    if (b) {
      b.setAttribute('aria-pressed', String(on));
      // one constant name; aria-pressed carries the state, the tooltip says what a click does
      b.setAttribute('aria-label', t('rail_label'));
      b.title = t(on ? 'rail_tip_off' : 'rail_tip_on');   // the same words as the name: what a click does
    }
    document.querySelectorAll('.nav-link').forEach((a) => {
      const label = a.querySelector('span') ? a.querySelector('span').textContent : '';
      if (on) a.title = label; else a.removeAttribute('title');
    });
    // Calm / Turn off keep their (visually hidden) text as their names; the tooltip follows it on hover/focus
    for (const id of ['offBtn']) { const x = $(id); if (x && !on) x.removeAttribute('title'); }
    const lb = $('langBtn');
    if (lb) lb.dataset.short = t('lang_other_code').toUpperCase();
    // the 3D views and plans re-measure on their own (ResizeObserver); the Live canvas needs a nudge
    requestAnimationFrame(() => { window.dispatchEvent(new Event('resize')); });
  }
  function wireRail() {
    $('popBtn').addEventListener('click', openOwnWindow);
    const b = $('railBtn');
    if (!b) return;
    b.addEventListener('click', () => {
      const on = document.body.classList.contains('rail');
      ui.railOpen = on;
      store.set('rail', on ? null : '1');
      applyRail();
    });
    const tip = (e) => { if (document.body.classList.contains('rail')) e.currentTarget.title = e.currentTarget.textContent.trim(); };
    for (const id of ['offBtn']) { const x = $(id); if (x) { x.addEventListener('mouseenter', tip); x.addEventListener('focus', tip); } }
    // the folded rail shows the project as a monogram and a dot: its tooltip is the switcher's name, state included
    // (projects.js builds the button later and keeps its aria-label current)
    const projTip = (e) => {
      const p = e.target && e.target.closest ? e.target.closest('#projBtn') : null;
      if (!p) return;
      if (document.body.classList.contains('rail')) p.title = p.getAttribute('aria-label') || ''; else p.removeAttribute('title');
    };
    document.addEventListener('mouseover', projTip);
    document.addEventListener('focusin', projTip);
  }

  // ================================================================ boot
  function boot() {
    applyStaticStrings();
    applyInstall();                                  // (as this browser knew it last; also the static lists)
    if (window.Projects) {
      window.Projects.init({
        lang: () => lang, toast, announce, write: (m, p, b) => api(m, p, b).catch(() => null), state: () => S,
        remote: isRemote, pop: POP, modeName, madeUp, go: (v, sub) => go(v, sub), v3Strings, store, titled: () => { if (ui.route) setTitle(ui.route); },
      });
    }
    if (window.LedShader) {
      window.LedShader.init({ lang: () => lang, toast, refresh: refreshState, projectName: lightsName, onImported,
        openOther: () => {
          const P = window.Projects, o = P && P.openId ? P.openId() : null;
          return o && S && S.project && o !== S.project.id ? { id: o, name: P.nameOf(o) } : null;
        },
        runOnLights: (id) => { if (window.Projects && window.Projects.runOnLights) window.Projects.runOnLights(id); } });
    }
    if (window.Layers) window.Layers.init({ lang: () => lang, toast, state: () => S, remote: isRemote, write, go: (v, sub) => go(v, sub) });
    if (window.ProjectionLive) {                     // phase 13: Live's Projection panel (scenes, Black, Setup) for the open project
      const P = window.Projects;
      window.ProjectionLive.init({ root: $('pjLiveBox'), lang: () => lang, toast, announce, state: () => S, remote: isRemote, go: (v, sub) => go(v, sub),
        openId: () => (P && P.openId ? P.openId() : null), nameOf: (id) => (P && P.nameOf ? P.nameOf(id) : id) });
    }
    if (window.AppWindow) window.AppWindow.init({ lang: () => lang, toast, busy: pageBusy });     // app window, opened files, dropped files
    if (window.Inputs) {
      const P = window.Projects;
      window.Inputs.init({
        lang: () => lang, toast, announce, state: () => S, store, remote: isRemote, go: (v, sub) => go(v, sub),
        ask: P && P.ask ? P.ask : (o) => Promise.resolve(window.confirm(o.title + (o.text ? '\n\n' + o.text : ''))),
        openId: () => (P && P.openId ? P.openId() : null), nameOf: (id) => (P && P.nameOf ? P.nameOf(id) : id), name: () => ui.name,
        refresh: refreshState,
      });
    }
    if (window.Timeline) {
      const P = window.Projects;
      window.Timeline.init({
        lang: () => lang, toast, announce, state: () => S, store, remote: isRemote, go: (v, sub) => go(v, sub), v3Strings,
        ask: P && P.ask ? P.ask : (o) => Promise.resolve(window.confirm(o.title + (o.text ? ' ' + o.text : ''))),
        openId: () => (P && P.openId ? P.openId() : null), nameOf: (id) => (P && P.nameOf ? P.nameOf(id) : id),
        runOnLights: (id) => (P && P.runOnLights ? P.runOnLights(id, { keepFocus: true }) : Promise.resolve(false)),
        refresh: () => refreshState(),
      });
    }
    if (window.Recording) {
      const P = window.Projects;
      window.Recording.init({ lang: () => lang, toast, state: () => S, store, remote: isRemote, name: () => ui.name, ask: P.ask, nameOf: P.nameOf, runOnLights: (id) => P.runOnLights(id, { keepFocus: true }), refresh: () => refreshState() });
    }
    if (window.Outputs) {
      const P = window.Projects;
      window.Outputs.init({
        lang: () => lang, toast, announce, state: () => S, remote: isRemote, ask: P.ask, openId: P.openId, titled: () => { if (ui.route) setTitle(ui.route); }, listed: P.listed, nameOf: P.nameOf,
        runOnLights: (id) => P.runOnLights(id, { keepFocus: true }),
        editDevice: async (mac) => { if (!P.unsaved() || await P.confirmLeave()) P.editDevice(mac); },
      });
    }
    if (window.Venue) window.Venue.init({ root: $('venueSettings'), lang: () => lang, toast, announce, state: () => S, remote: isRemote, name: () => ui.name, target: () => calmTarget() });
    if (window.Tap) window.Tap.init({ root: $('tapBox'), lang: () => lang, toast, announce, state: () => S, remote: isRemote, name: () => ui.name, spaceIsGo: () => store.get('pbSpace') === '1' && !$('playbackBox').hidden });
    if (window.Playback) window.Playback.init({ root: $('playbackBox'), lang: () => lang, toast, announce, state: () => S, store, remote: isRemote, name: () => ui.name, said: (x) => window.Programmer.said(x, lang), titled: () => { if (S) renderTop(); } });
    if (window.Programmer) {
      const P = window.Projects;
      window.Programmer.init({
        root: $('view-programmer'), lang: () => lang, toast, announce, state: () => S, store, remote: isRemote, name: () => ui.name, v3Strings, colour: colourName,
        ask: P.ask, openId: P.openId, nameOf: P.nameOf, runOnLights: (id) => P.runOnLights(id, { keepFocus: true }),
      });
    }
    if (window.Assistant) {
      const P = window.Projects;
      window.Assistant.init({
        lang: () => lang, toast, announce, state: () => S, store, remote: isRemote, applyRail, v3Strings,
        ask: P.ask, openId: P.openId, nameOf: P.nameOf, openProject: P.openProject, name: () => ui.name,
        route: () => (ui.route ? ui.route.view + '/' + ui.route.sub : ''), item: openItem, busy: pageBusy, place: goPlace,
      });
    }
    if (window.Docs) window.Docs.init({ lang: () => lang, announce, remote: isRemote, titled: () => setTitle(ui.route || parseRoute()) });
    wire();
    wireMore();
    wireRail();
    applyRail();
    store.set('tab', null);                          // the old (pre-shell) tab choice: routes replace it
    applyRoute();
    ensureStrips(3);
    layoutPreview();
    updatePreviewLabel();
    loadLayout();
    setConn('connecting');
    refreshState();
    connectWS();
    requestAnimationFrame(frame);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
