// Start and pause menu: the actions in a bar on the left and the open page as a sheet beside
// it. Outside a game: Play with bots (practice, in this page), Play online (the server's rooms, a
// new room), Settings, Map editor. In a game, when the mouse is released: Resume, Choose team,
// Settings, the room's settings, Leave. Settings edit the client cvars and binds through the
// console (so the console and the menu always agree, and every change is saved with the config).

import { keyName, MOUSE_NAMES, PAD_NAMES } from './binds.js';
import { drawCrosshair2d } from './gl/crosshair.js';
import { quote } from '../shared/cvars.js';
import { LOOK_GUNS, LOOKS, looksOf } from './models/looks.js';
import { WEAPONS, WEAPON_ID } from '../shared/weapons.js';
import { downloadFile } from './demostore.js';
import { MODES, modeNamed } from '../shared/modes.js';
import { page } from './turn.js';

const ESCAPE_GRACE_MS = 300; // the Escape that released the mouse must not resume at once
const ROOMS_MS = 5000; // the rooms' list is asked for again this often while it shows

// The maps by kind, from the name's prefix (de_ defusal, cs_ hostages, css_ the Source ports;
// aim_, awp_, fy_, usp_, as_ and the rest are arenas).
const MAP_KINDS = [['de', 'Defusal'], ['cs', 'Hostage'], ['fun', 'Arena'], ['css', 'Source']];
const mapKind = (m) => {
  const p = m.slice(0, m.indexOf('_'));
  return p === 'de' || p === 'cs' || p === 'css' ? p : 'fun';
};
// The map a game starts on unless one is picked: de_dust2 (a Valve map, kept out of the
// repository), else our own de_inkwell, else the first in `maps` (the names in maps/).
export const defaultMap = (maps) => ['de_dust2', 'de_inkwell'].find((m) => maps.includes(m)) || maps[0];

// The bots row by mode: [label, [[bot_quota, text], ...]]. Team modes fill both sides
// (bot_quota_mode fill: the player counts); Wingman is 2 a side (mp_teamsize_max 2: more would
// sit as spectators); free-for-all modes count players, not sides; the demo's bots are
// respawning targets on the enemy team.
export function botOptions(mode) {
  if (mode === 'demo') return ['Targets', [[0, 'None'], [2, '1 bot'], [3, '2 bots'], [6, '5 bots']]];
  if (mode === 'wingman') return ['Bots', [[0, 'None'], [2, '1 vs 1'], [4, '2 vs 2']]];
  if (mode === 'deathmatch' || mode === 'armsrace') {
    return ['Players', [[0, 'No bots'], [2, '2'], [4, '4'], [6, '6'], [10, '10']]];
  }
  return ['Bots', [[0, 'None'], [2, '1 vs 1'], [4, '2 vs 2'], [6, '3 vs 3'], [10, '5 vs 5']]];
}
// The bots a mode starts with: a full game, no targets in the demo.
const botsFor = (mode) => (mode === 'demo' ? 0 : botOptions(mode)[1].at(-1)[0]);

// Settings pages: [name, rows]. A row: [kind, cvar, label, ...]: slider (min, max, step), toggle,
// select (options), section (a heading), or a part of its own (preview, compare, guns); the rows
// after ['more'] show only with the page's advanced settings. NOTES: a second line under a label.
const STYLES = ['Default', 'Default static', 'Classic', 'Classic dynamic', 'Classic static', 'Legacy'];
const COLORS = ['Red', 'Green', 'Yellow', 'Blue', 'Cyan', 'Custom'];
const CUSTOM_COLOR = 5;
const NOTES = {
  r_dynres: 'Lowers the smoothing when the graphics card is busy',
  fps_max: 'Only matters with vsync off. 0 is no limit',
  fullscreen: 'Keeps Ctrl+W and other browser shortcuts in the game (Chrome, Edge)',
  r_lowlatency: 'Less mouse lag, may tear. Needs a reload',
  r_hidpi: 'Sharper on high-DPI screens, and slower',
  m_rawinput: 'Ignores the mouse acceleration of the system',
};
export const PAGES = [
  ['Controls', [
    ['section', null, 'Mouse'],
    ['slider', 'sensitivity', 'Sensitivity', 0.1, 8, 0.01],
    ['slider', 'zoom_sensitivity_ratio_mouse', 'Sensitivity when scoped', 0.1, 3, 0.01],
    ['invert', 'm_pitch', 'Invert mouse'],
    ['toggle', 'm_rawinput', 'Raw input'],
    ['keys'],
  ]],
  ['Touch', [
    ['slider', 'touch_opacity', 'Button opacity', 0.1, 1, 0.05],
    ['slider', 'touch_scale', 'Button size', 0.7, 1.4, 0.05],
    ['toggle', 'touch_fire_left', 'Second fire button on the left'],
  ]],
  ['Gamepad', [
    ['slider', 'joy_yaw', 'Turn speed', 30, 540, 10],
    ['slider', 'joy_pitch', 'Look up and down speed', 30, 540, 10],
    ['slider', 'joy_deadzone', 'Dead zone', 0, 0.6, 0.05],
    ['slider', 'joy_response', 'Response curve', 1, 4, 0.25],
    ['toggle', 'joy_invert', 'Invert look stick'],
    ['toggle', 'joy_swap', 'Swap sticks'],
  ]],
  ['Crosshair', [
    ['preview'],
    ['toggle', 'crosshair', 'Show crosshair'],
    ['select', 'cl_crosshairstyle', 'Style', STYLES],
    ['select', 'cl_crosshaircolor', 'Color', COLORS],
    ['slider', 'cl_crosshaircolor_r', 'Red', 0, 255, 1],
    ['slider', 'cl_crosshaircolor_g', 'Green', 0, 255, 1],
    ['slider', 'cl_crosshaircolor_b', 'Blue', 0, 255, 1],
    ['slider', 'cl_crosshairsize', 'Length', 0, 10, 0.5],
    ['slider', 'cl_crosshairgap', 'Gap', -5, 5, 0.5],
    ['slider', 'cl_crosshairthickness', 'Thickness', 0, 3, 0.1],
    ['toggle', 'cl_crosshairdot', 'Center dot'],
    ['toggle', 'cl_crosshair_drawoutline', 'Outline'],
    ['more'],
    ['slider', 'cl_crosshair_outlinethickness', 'Outline thickness', 0, 3, 1],
    ['toggle', 'cl_crosshair_t', 'T shape'],
    ['toggle', 'cl_crosshairusealpha', 'See-through'],
    ['slider', 'cl_crosshairalpha', 'Opacity', 0, 255, 1],
  ]],
  ['Picture', [
    ['section', null, 'Performance'],
    ['toggle', 'r_dynres', 'Keep 60 fps'],
    ['slider', 'mat_viewportscale', 'Smoothing', 0.5, 8, 0.05],
    ['slider', 'fps_max', 'Frame rate limit', 0, 1000, 10],
    ['toggle', 'fullscreen', 'Fullscreen while playing'],
    ['section', null, 'Comic look'],
    ['toggle', 'r_comic', 'Comic drawing'],
    ['slider', 'r_inkwidth', 'Line thickness', 0, 3, 0.25],
    ['slider', 'r_shadowlift', 'Shadow brightness', 0, 1, 0.05],
    ['toggle', 'r_playershadows', 'Player shadows'],
    ['compare'],
    ['more'],
    ['toggle', 'r_hidpi', 'Use every screen pixel'],
    ['select', 'r_inkaa', 'Line smoothing', ['Off', 'Smooth corners', 'FXAA', 'SMAA', 'TAA']],
    ['toggle', 'r_ink_lowres', 'Faster lines'],
    ['toggle', 'r_lowlatency', 'Low latency'],
    ['toggle', 'r_crispshadows', 'Crisp shadow edges'],
    ['toggle', 'r_wallmarks', 'Pen marks on walls'],
    ['slider', 'r_shadebands', 'Shadow steps', 0, 6, 1],
    ['slider', 'r_halftone', 'Shadow dots', 0, 3, 0.1],
    ['select', 'r_halftone_style', 'Dot style', ['Bold', 'Soft']],
    ['slider', 'r_crosshair_clearzone', 'No dots near the crosshair', 0, 3, 0.25],
  ]],
  ['HUD', [
    ['toggle', 'cl_drawhud', 'Show HUD'],
    ['toggle', 'cl_comicwords', 'Comic sound words'],
    ['toggle', 'hud_showtargetid', 'Name under the crosshair'],
    ['toggle', 'cl_teamid_overhead', 'Marks over teammates'],
    ['toggle', 'cl_showloadout', 'Always show my weapons'],
    ['toggle', 'cl_autowepswitch', 'Switch to a better weapon on pick up'],
    ['select', 'cl_showfps', 'Frame rate', ['Off', 'On', 'With details', 'With time per pass']],
    ['section', null, 'Radar'],
    ['slider', 'cl_hud_radar_scale', 'Size', 0.8, 1.3, 0.05],
    ['slider', 'cl_radar_scale', 'Zoom', 0.25, 1, 0.05],
    ['toggle', 'cl_radar_rotate', 'Turn with the view'],
    ['more'],
    ['toggle', 'cl_radar_always_centered', 'Keep me in the middle of the radar'],
    ['toggle', 'net_graph', 'Network graph'],
    ['toggle', 'cl_showpos', 'Position and speed'],
  ]],
  ['Gun position', [
    ['select', 'cl_righthand', 'Hand', ['Left', 'Right']],
    ['slider', 'viewmodel_fov', 'Field of view', 54, 68, 1],
    ['slider', 'viewmodel_offset_x', 'Right', -2.5, 2.5, 0.1],
    ['slider', 'viewmodel_offset_y', 'Forward', -2, 2, 0.1],
    ['slider', 'viewmodel_offset_z', 'Up', -2, 2, 0.1],
    ['slider', 'viewmodel_pitch', 'Aim up', -30, 30, 1],
    ['slider', 'viewmodel_yaw', 'Turn inward', -30, 30, 1],
    ['slider', 'viewmodel_roll', 'Tilt inward', -45, 45, 1],
  ]],
  ['Gun skins', [
    ['guns'],
    ...LOOK_GUNS.map((name) => ['looks', `cl_finish_${name}`, WEAPONS[WEAPON_ID[name]].label, name]),
  ]],
  ['Sound', [
    ['slider', 'volume', 'Volume', 0, 1, 0.01],
    ['slider', 'snd_footstep_volume', 'Footsteps', 0, 2, 0.01],
    ['slider', 'snd_musicvolume', 'Music', 0, 1, 0.01],
  ]],
  ['Recordings', null], // the start menu's only (renderRecordings)
];

// A swatch of look `key` (client/models/looks.js) for the Gun skins page: the paint and the
// pattern drawn with CSS.
function swatchStyle(key) {
  const look = LOOKS[key];
  if (!look.paint) return 'linear-gradient(135deg, #2b2c2f 0 46%, #8d939b 47% 53%, #2b2c2f 54%)';
  const rgb = (k) => `rgb(${look.paint.map((c) => Math.round(Math.min(1, c * k) * 255)).join(' ')})`;
  const paint = rgb(1), dark = rgb(0.5), light = rgb(1.3);
  switch (key) {
    case 'tiger': return `repeating-linear-gradient(60deg, ${paint} 0 7px, #241b14 7px 11px)`;
    case 'hex': return `repeating-linear-gradient(0deg, ${dark} 0 1px, transparent 1px 9px), ` +
      `repeating-linear-gradient(60deg, ${dark} 0 1px, transparent 1px 9px), ` +
      `repeating-linear-gradient(120deg, ${dark} 0 1px, ${paint} 1px 9px)`;
    case 'fade': return 'linear-gradient(90deg, #f9cc4d, #ed73b8, #806be0)';
    default: return `radial-gradient(circle at 28% 30%, ${dark} 0 20%, transparent 21%), ` +
      `radial-gradient(circle at 72% 68%, ${dark} 0 24%, transparent 25%), ` +
      `radial-gradient(circle at 78% 22%, ${light} 0 14%, transparent 15%), ` +
      `radial-gradient(circle at 24% 80%, ${light} 0 12%, transparent 13%), ${paint}`;
  }
}

// The settings the picture behind the menu shows, set to their defaults while the Picture
// page's compare button is held.
const PRINT_CVARS = ['r_comic', 'r_inkwidth', 'r_halftone', 'r_halftone_style', 'r_crosshair_clearzone', 'r_shadebands',
  'r_shadowlift', 'r_crispshadows', 'r_wallmarks', 'mat_viewportscale', 'r_inkaa', 'r_ink_lowres', 'r_hidpi'];


// The Controls page's keys: [label, command] per action, in groups.
const ACTIONS = [
  ['Movement', [['Forward', '+forward'], ['Back', '+back'], ['Strafe left', '+moveleft'], ['Strafe right', '+moveright'],
    ['Jump', '+jump'], ['Crouch', '+duck'], ['Walk', '+speed']]],
  ['Weapons', [['Fire', '+attack'], ['Secondary fire', '+attack2'], ['Reload', '+reload'], ['Inspect', '+lookatweapon'],
    ['Drop weapon', 'drop'], ['Last weapon', 'lastinv'], ['Next weapon', 'invnext'], ['Previous weapon', 'invprev'],
    ['Primary', 'slot1'], ['Pistol', 'slot2'], ['Knife', 'slot3'], ['Grenades', 'slot4'], ['Bomb', 'slot5']]],
  ['Game', [['Use', '+use'], ['Buy menu', 'buymenu'], ['Autobuy', 'autobuy'], ['Rebuy', 'rebuy'], ['Scoreboard', '+showscores'],
    ['Team menu', 'teammenu'],
    ['Chat', 'messagemode'], ['Team chat', 'messagemode2'], ['Vote yes', 'vote option1'], ['Vote no', 'vote option2'],
    ['Console', 'toggleconsole']]],
  ['Radio', [['Commands', 'radio1'], ['Group', 'radio2'], ['Answers', 'radio3'], ['Ping', 'player_ping']]],
  ['Sandbox', [['Noclip', 'noclip'], ['Save position', 'save_pos'], ['Load position', 'load_pos'],
    ['Place a bot', 'bot_place']]],
];
// The browser lists a pad only once one of its buttons was pressed.
const padSeen = () => !!navigator.getGamepads && [...navigator.getGamepads()].some(Boolean);
const touchScreen = () => matchMedia('(any-pointer: coarse)').matches;

// Online play goes over WebTransport (client/net.js): Chrome, Edge and Firefox have it,
// Safari from 26.4 (macOS and iOS 26.4). Without it the page can still practice (the
// server runs in a worker) and edit maps.
const hasWebTransport = () => typeof WebTransport !== 'undefined';
const NO_WEBTRANSPORT = 'This browser cannot play online: it has no WebTransport (Chrome, Edge and Firefox have it, ' +
  'Safari from 26.4). Play with bots and the map editor work here.';

const CONFIG_MAX_BYTES = 1 << 20; // an imported settings file (the saved config is ~10 KB)

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const button = (text, onClick, cls = '') => {
  const b = el('button', cls, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
};
// A file drop zone: a file dropped on it or picked by a click goes to take(file).
const dropZone = (accept, text, take) => {
  const pick = el('label', 'menu-drop');
  const input = el('input');
  input.type = 'file';
  input.accept = accept;
  input.addEventListener('change', () => take(input.files[0]));
  pick.addEventListener('dragover', (e) => {
    e.preventDefault();
    pick.classList.add('over');
  });
  pick.addEventListener('dragleave', () => pick.classList.remove('over'));
  pick.addEventListener('drop', (e) => {
    e.preventDefault();
    pick.classList.remove('over');
    take(e.dataTransfer.files[0]);
  });
  pick.append(input, el('span', '', text));
  return pick;
};

export class Menu {
  // con, cv, binds: the client console (client/settings.js); config: { text, load }, the
  // saved settings as a file's text and one taken back (Export / Import).
  constructor(root, con, cv, binds, config) {
    this.root = root;
    this.con = con;
    this.config = config;
    this.configNote = null; // [text, error] after an import, shown under the settings
    this.shift = [0, 0]; // px the pause menu's settings were dragged by (to see the gun under them)
    this.cv = cv;
    this.binds = binds;
    this.inGame = false; // pause menu (in a game) or start menu
    this.online = false; // in game: on a remote server (else practice or the sandbox)
    this.server = false; // in game: server rules (online or practice), so spectating works
    this.panel = ''; // open page: '', 'practice', 'play', 'new', 'team', 'settings'
    // The two games one can set up: with bots in this page, and a room on the server. players:
    // bot_quota (fill: bots make up the rest); armoury: the map's own weapons laid out.
    this.setups = {
      practice: { mode: 'deathmatch', players: 10, difficulty: 1, armoury: true, team: 2 },
      new: { mode: 'competitive', players: 10, difficulty: 1, armoury: true, listed: true, password: '' },
    };
    this.map = ''; // the map picked for either
    this.mapKind = ''; // the kind of maps listed
    this.ownMap = ''; // the .bsp of the player's own picked (its name; the page holds the bytes)
    this.useOwn = false; // it is the map picked
    this.setupError = '';
    this.creating = false; // a new room is on its way
    this.room = ''; // a room's code (server/rooms.js): Play online joins it
    this.host = false; // this browser made it (it holds its password)
    this.roomGone = false; // the room's code did not answer (it closed)
    this.roomInfo = null; // the room's connect.json, once fetched (null: none picked, or it closed)
    this.listedRooms = []; // rooms.json: the server's listed rooms
    this.roomCount = null; // and [rooms live, the most it holds], null when it did not answer
    this.maps = null; // maps.json
    this.page = 'Controls'; // the settings page open
    this.advanced = false; // its advanced settings show
    this.shownAt = 0;
    this.message = '';
    this.capture = null; // the key cell waiting for a key: { command, key }
    this.refreshers = []; // settings rows to update from their cvars
    this.comparing = null; // the print cvar values put back when the compare button is released
    // Set by the game.
    this.onPlay = (_team) => {};
    this.onPractice = (_map, _team, _opts) => {}; // opts.own: the .bsp of the player's own (ownMap)
    this.onCreate = (_map, _opts) => Promise.resolve(); // a new room made and picked, or rejects with why not
    this.onResume = () => {};
    this.onLeave = () => {};
    this.onTeam = (_team) => {};
    this.onMapFile = (_file) => Promise.resolve(''); // a map file picked: its name, or rejects with why not
    this.onRoom = (_code) => {}; // a listed room picked ('' back to the list)
    // Recordings (client/demo.js): the saved demos, and what to do with one.
    this.onDemoList = () => Promise.resolve([]); // [{ name, map, seconds, size, at }]
    this.onDemoPlay = (_name) => {};
    this.onDemoFile = (_file) => {}; // a .csdemo file picked: kept and played
    this.onDemoDownload = (_name) => {};
    this.onDemoDelete = (_name) => Promise.resolve();
    this.demoError = '';

    root.innerHTML = '';
    this.bar = el('div', 'menu-bar');
    this.nav = el('nav', 'menu-nav');
    this.note = el('div', 'menu-note');
    this.note.setAttribute('role', 'status');
    const name = el('label', 'menu-name', 'Your name');
    this.name = el('input');
    this.name.maxLength = 31;
    this.name.autocomplete = 'off';
    this.name.spellcheck = false;
    this.name.addEventListener('change', () => {
      const v = this.name.value.trim().slice(0, 31);
      if (v) cv.name.set(v);
      this.name.value = cv.name.value;
    });
    name.append(this.name);
    this.bar.append(el('h1', '', 'ComicStrike'), this.nav, this.note, name);
    this.body = el('div', 'menu-sheet');
    root.append(this.bar, this.body);
    setInterval(() => {
      if (this.visible && !this.inGame && this.panel === 'play' && !this.roomInfo && !document.hidden) this.fetchServer();
    }, ROOMS_MS);

    // Escape steps back; while waiting for a key, every key and button goes to the cell.
    globalThis.addEventListener('keydown', (e) => {
      if (!this.visible) return;
      if (this.capture) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) this.captured(keyName(e.code, e.key));
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.back();
      }
    }, true);
    globalThis.addEventListener('mousedown', (e) => {
      if (!this.capture || !MOUSE_NAMES[e.button]) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.captured(MOUSE_NAMES[e.button]);
    }, true);
    globalThis.addEventListener('wheel', (e) => {
      if (!this.capture || e.deltaY === 0) return;
      e.stopImmediatePropagation();
      this.captured(e.deltaY < 0 ? 'mwheelup' : 'mwheeldown');
    }, { capture: true, passive: true });
    globalThis.addEventListener('resize', () => this.drawPreview());
  }

  get visible() {
    return this.root.classList.contains('open');
  }

  // The start menu (no game running); `message` explains why we are here (an error).
  showStart(message = '', panel = '') {
    this.inGame = false;
    this.message = message;
    this.panel = panel;
    this.open();
    this.fetchServer();
  }

  // The pause menu over the game, optionally with a page open ('team', 'settings').
  showPause(panel = '') {
    if (this.visible && this.inGame && !panel) return;
    this.inGame = true;
    this.message = '';
    this.panel = panel;
    this.open();
  }

  hide() {
    this.cancelCapture();
    this.compare(false);
    this.root.classList.remove('open', 'pause');
    document.body.classList.remove('startmenu');
  }

  // Where the open scene behind the start menu begins, in pixels from the left: beside the bar,
  // or beside the settings while the Picture page changes how that scene is printed.
  get sceneLeft() {
    const e = this.panel === 'settings' && this.page === 'Picture' ? this.body : this.bar;
    return e.offsetLeft + e.offsetWidth;
  }

  // What the scene is drawn for: it is a still, drawn again when this changes.
  get sceneKey() {
    let key = `${this.sceneLeft}`;
    for (const n of PRINT_CVARS) key += ` ${this.cv[n].value}`;
    return key;
  }

  // Held: the print settings at their defaults, to see what the changes do.
  compare(on) {
    if (on && !this.comparing) {
      this.comparing = PRINT_CVARS.map((n) => [this.cv[n], this.cv[n].value]);
      for (const [cv] of this.comparing) cv.set(cv.defaultValue);
    } else if (!on && this.comparing) {
      for (const [cv, v] of this.comparing) cv.set(v);
      this.comparing = null;
    } else return;
    this.refresh();
  }

  // Busy text while connecting or loading (buttons stay, the note says what happens).
  busy(text) {
    this.message = text;
    this.showNote();
  }

  showNote() {
    this.note.textContent = this.message;
    this.note.classList.toggle('error', /^(could not|disconnected|failed)/i.test(this.message));
  }

  open() {
    this.cancelCapture();
    this.shownAt = performance.now();
    this.name.value = this.cv.name.value;
    this.root.classList.add('open');
    this.root.classList.toggle('pause', this.inGame);
    document.body.classList.toggle('startmenu', !this.inGame);
    this.render();
  }

  show(panel) {
    this.panel = panel;
    this.render();
    if (panel === 'play') this.fetchServer();
  }

  back() {
    if (this.capture) return this.cancelCapture();
    if (this.panel) this.show(this.panel === 'new' ? 'play' : '');
    else if (this.inGame && performance.now() - this.shownAt > ESCAPE_GRACE_MS) this.onResume();
  }

  async fetchServer() {
    const room = this.room;
    const was = this.serverKey();
    try {
      const [info, maps, rooms] = await Promise.all([
        room ? fetch(`/connect.json?room=${room}`).then((r) => (r.ok ? r.json() : null)) : null,
        fetch('/maps.json').then((r) => r.json()),
        fetch('/rooms.json').then((r) => r.json()).catch(() => null),
      ]);
      if (room !== this.room) return; // another room was picked meanwhile: its own fetch answers
      this.roomInfo = info;
      this.roomGone = !!room && !info;
      this.maps = maps;
      this.listedRooms = (rooms && rooms.rooms) || [];
      this.roomCount = rooms && rooms.rooms ? [rooms.live, rooms.max] : null;
    } catch {
      if (room !== this.room) return;
      this.roomInfo = this.roomCount = null;
      this.maps = this.maps || [];
    }
    // Drawn again only when something changed: rebuilt every few seconds, the list lost clicks.
    if (this.visible && !this.inGame && this.panel !== 'settings' && was !== this.serverKey()) this.render();
  }

  serverKey() {
    return JSON.stringify([this.room, this.roomInfo, this.roomGone, this.maps, this.listedRooms, this.roomCount]);
  }

  // --- Layout --------------------------------------------------------------------------

  render() {
    this.refreshers = [];
    const items = [];
    const item = (label, panel, action, cls = '') => {
      const b = button(label, action || (() => this.show(this.panel === panel ? '' : panel)), cls);
      if (panel && (panel === this.panel || (panel === 'play' && this.panel === 'new'))) {
        b.classList.add('on');
        b.setAttribute('aria-current', 'page');
      }
      items.push(b);
    };
    if (this.inGame) {
      item('Resume', '', () => this.onResume());
      item('Choose team', 'team');
      item('Settings', 'settings');
      // The admin page (client/admin.html) in a new tab: our room's or this practice game's.
      if (!this.online) item('Game settings', '', () => open('/admin?practice', '_blank'));
      else if (this.host) item('Room settings', '', () => open(`/admin?room=${this.room}`, '_blank'));
      item('Leave game', '', () => this.onLeave(), 'apart');
    } else {
      item('Play with bots', 'practice');
      item('Play online', 'play');
      item('Settings', 'settings');
      item('Map editor', '', () => open('/client/editor.html', '_blank'), 'apart');
    }
    this.nav.replaceChildren(...items);
    this.showNote();

    const body = this.body;
    // The same page drawn again (a map picked, a setting changed) keeps where the menu and its
    // lists were scrolled, and the keyboard's place.
    const invite = !this.panel && this.inGame && this.online && this.room;
    const drawn = `${this.panel}|${this.page}|${this.inGame}|${this.room}`, same = drawn === this.drawn;
    const lists = () => body.querySelectorAll('.menu-main, .menu-maps, .menu-opts, .menu-list');
    const controls = () => [...body.querySelectorAll('button, input, select')];
    const scrolled = same ? [this.root.scrollTop, ...[...lists()].map((e) => e.scrollTop)] : null;
    const focused = same ? controls().indexOf(document.activeElement) : -1;
    this.drawn = drawn;
    this.preview = this.gunFrame = null;
    body.className = `menu-sheet page-${this.panel || (invite ? 'invite' : 'none')}`;
    body.replaceChildren();
    if (this.panel === 'practice' || this.panel === 'new') this.renderSetup(this.panel === 'new');
    else if (this.panel === 'play') this.renderPlay();
    else if (this.panel === 'team') this.renderTeam(this.sheet('Choose team'), (team) => this.onTeam(team));
    else if (this.panel === 'settings') this.renderSettings(body);
    else if (invite) this.renderInvite(this.sheet('Invite friends'));
    this.placePanel();
    if (focused >= 0) controls()[focused]?.focus({ preventScroll: true });
    if (scrolled) {
      this.root.scrollTop = scrolled[0];
      lists().forEach((e, i) => (e.scrollTop = scrolled[1 + i] || 0));
    } else this.root.scrollTop = 0; // (a narrow screen scrolls the whole menu)
  }

  // The open page's heading (`side`: what stands at its right end) and the part under it.
  sheet(title, side = null) {
    const head = el('div', 'menu-head');
    head.append(el('h2', '', title));
    if (side) head.append(side);
    const main = el('div', 'menu-main');
    this.body.append(head, main);
    return main;
  }

  // The page's foot, always in view: a line of text and the page's one big button.
  foot(text, go = null) {
    const f = el('div', 'menu-foot');
    f.append(el('span', 'menu-hint', text));
    if (go) f.append(go);
    this.body.append(f);
    return f;
  }

  // One of a few choices in a row of joined buttons, under a small heading.
  choice(body, label, options, value, set, cls = '') {
    const box = el('div', 'menu-choice');
    const row = el('div', `menu-seg ${cls}`);
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', label);
    for (const [v, text, own] of options) {
      const b = button(text, () => {
        set(v);
        this.render();
      }, own || '');
      if (v === value) b.classList.add('on');
      b.setAttribute('aria-pressed', v === value);
      row.append(b);
    }
    box.append(el('h3', '', label), row);
    body.append(box);
  }

  // --- Setting up a game ---------------------------------------------------------------

  // Play with bots, or a new room (`online`): the maps on the left, the game's options beside them.
  renderSetup(online) {
    const s = this.setups[online ? 'new' : 'practice'], maps = this.maps || [];
    if (!maps.includes(this.map)) this.map = defaultMap(maps) || '';
    if (!this.ownMap) this.useOwn = false;
    else if (!maps.length) this.useOwn = true;
    const main = online ? this.sheet('New room', button('Back to rooms', () => this.show('play'), 'menu-link'))
      : this.sheet('Play with bots');
    main.classList.add('menu-setup');
    this.renderMaps(main, maps, online);
    const opts = el('div', 'menu-opts');
    main.append(opts);
    this.choice(opts, 'Mode', MODES.map((m) => [m.name, m.label]), s.mode, (v) => {
      // Another mode may count its bots otherwise: the demo's targets apart, Wingman 2 a side.
      const other = (v === 'demo') !== (s.mode === 'demo') || !botOptions(v)[1].some(([n]) => n === s.players);
      s.mode = v;
      if (other) s.players = botsFor(v);
    }, 'grid');
    if (s.mode === 'demo') opts.append(el('p', 'menu-hint', 'Free weapons, endless ammo, no dying. Bots are targets.'));
    if (!online) {
      this.choice(opts, 'Team', [[2, 'Terrorists', 't'], [3, 'Counter-Terrorists', 'ct']], s.team, (v) => (s.team = v));
    }
    const [label, counts] = botOptions(s.mode);
    this.choice(opts, label, counts, s.players, (v) => (s.players = v));
    if (s.players) {
      this.choice(opts, 'Bot skill', [[0, 'Easy'], [1, 'Normal'], [2, 'Hard'], [3, 'Expert']], s.difficulty,
        (v) => (s.difficulty = v));
    }
    // Weapons some maps leave lying at the spawns; the gun games arm by level: never laid out.
    if (!modeNamed(s.mode).ladder && (this.useOwn || mapKind(this.map) === 'fun')) {
      this.choice(opts, 'Weapons on the ground', [[true, 'Yes'], [false, 'No']], s.armoury, (v) => (s.armoury = v));
    }
    if (online) {
      this.choice(opts, 'Who can join', [[true, 'Anyone'], [false, 'People with the link']], s.listed, (v) => (s.listed = v));
      const box = el('label', 'menu-choice');
      const pw = el('input');
      pw.type = 'password';
      pw.maxLength = 63;
      pw.autocomplete = 'new-password';
      pw.value = s.password;
      pw.addEventListener('input', () => (s.password = pw.value));
      box.append(el('h3', '', 'Password, if you want one'), pw);
      opts.append(box);
    }
    const map = this.useOwn ? this.ownMap : this.map, own = this.useOwn;
    const game = { mode: s.mode, players: s.players, difficulty: s.difficulty, armoury: s.armoury, own };
    const go = button(!online ? 'Start' : this.creating ? 'Creating...' : 'Create room', () => {
      if (!online) return this.onPractice(map, s.team, game);
      this.creating = true;
      this.setupError = '';
      this.render();
      this.onCreate(map, { ...game, listed: s.listed, password: s.password }).then(() => {
        this.panel = 'play';
      }, (err) => {
        this.setupError = err.message || String(err);
      }).finally(() => {
        this.creating = false;
        if (this.visible && !this.inGame) this.render();
      });
    }, 'menu-go');
    go.disabled = !map || this.creating || (online && !hasWebTransport());
    const foot = this.foot(this.setupError || (online && !hasWebTransport() ? NO_WEBTRANSPORT
      : !map ? (this.maps ? 'No maps here: open a .bsp file of your own.' : 'Loading maps...')
      : `${map}, ${modeNamed(s.mode).label}`), go);
    foot.classList.toggle('error', !!this.setupError);
  }

  // The maps of one kind as a list, the kinds over it, a .bsp of the player's own under it.
  renderMaps(main, maps, online) {
    const box = el('div', 'menu-mapbox'), kinds = el('div', 'menu-kinds'), list = el('div', 'menu-maps');
    const some = MAP_KINDS.filter(([k]) => maps.some((m) => mapKind(m) === k));
    if (!some.some(([k]) => k === this.mapKind)) this.mapKind = this.map ? mapKind(this.map) : '';
    for (const [k, label] of some) {
      const b = button(label, () => {
        this.mapKind = k;
        this.render();
      });
      b.classList.toggle('on', k === this.mapKind);
      b.setAttribute('aria-pressed', k === this.mapKind);
      kinds.append(b);
    }
    const line = (text, own) => {
      const b = button(text, () => {
        this.useOwn = own;
        if (!own) this.map = text;
        this.setupError = '';
        this.render();
      });
      const on = own ? this.useOwn : !this.useOwn && text === this.map;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
      if (own) b.append(el('small', '', 'yours'));
      list.append(b);
    };
    if (this.ownMap) line(this.ownMap, true);
    for (const m of maps) if (mapKind(m) === this.mapKind) line(m, false);
    const own = dropZone('.bsp', 'Open a .bsp file...', (file) => {
      if (!file) return;
      this.setupError = '';
      own.classList.add('busy');
      this.onMapFile(file).then((name) => {
        this.ownMap = name;
        this.useOwn = true;
      }, (err) => {
        this.setupError = err.message || String(err);
      }).finally(() => this.render());
    });
    own.title = online ? 'A Counter-Strike 1.6 map of your own. The server keeps it only while the room is open.'
      : 'A Counter-Strike 1.6 map of your own. It stays in this page.';
    box.append(kinds, list, own);
    main.append(box);
  }

  // --- Rooms ---------------------------------------------------------------------------

  // Play online: the rooms (every game on the server is one), or the room picked (a link, Join)
  // with its teams.
  renderPlay() {
    if (this.roomInfo) return this.renderRoom(this.roomInfo);
    const count = this.roomCount, rooms = this.listedRooms;
    const main = this.sheet('Rooms', count && el('span', 'menu-hint', `${count[0]} of ${count[1]} in use`));
    if (this.roomGone) main.append(el('p', 'menu-error', 'That room has closed.'));
    if (!count) return main.append(el('p', '', this.maps ? 'The server does not answer.' : 'Looking for rooms...'));
    if (!hasWebTransport()) return main.append(el('p', '', NO_WEBTRANSPORT));
    if (rooms.length) {
      const table = el('table', 'menu-rooms'), top = el('tr');
      for (const t of ['Map', 'Mode', 'Players', '', '']) top.append(el('th', '', t));
      table.append(top);
      for (const r of rooms) {
        const row = el('tr'), join = el('td');
        const b = button('Join', () => this.onRoom(r.room));
        b.setAttribute('aria-label', `Join ${r.map}`);
        join.append(b);
        row.append(el('td', 'map', r.map), el('td', '', modeNamed(r.mode).label), el('td', '', `${r.players} / ${r.maxPlayers}`),
          el('td', 'menu-hint', r.password ? 'Password' : ''), join);
        table.append(row);
      }
      main.append(table);
    } else main.append(el('p', '', 'No public rooms right now. Make one and send the link to your friends.'));
    const full = count[0] >= count[1];
    // Not disabled when full: a new room replaces one this address made before (server/rooms.js).
    this.foot(full ? 'All rooms are in use. Try again in a few minutes.' : '', button('New room', () => this.show('new'), 'menu-go'));
  }

  // The room picked (s: its connect.json): the link that brings friends in, its password field, its teams.
  renderRoom(s) {
    const main = this.sheet(s.map, button('Back to rooms', () => this.onRoom(''), 'menu-link'));
    main.append(el('p', 'menu-facts', `${modeNamed(s.mode).label}, ${s.players} of ${s.maxPlayers} players`));
    if (!hasWebTransport()) return main.append(el('p', '', NO_WEBTRANSPORT));
    if (s.password) { // sv_password: the `password` cvar goes in the HELLO
      const box = el('label', 'menu-choice'), pw = el('input');
      pw.type = 'password';
      pw.autocomplete = 'off';
      pw.maxLength = 63;
      pw.value = this.cv.password.value;
      pw.addEventListener('input', () => this.cv.password.set(pw.value));
      box.append(el('h3', '', 'Password'), pw);
      main.append(box);
    }
    this.renderTeam(main, (team) => this.onPlay(team), true);
    this.renderInvite(main, 'Invite friends');
  }

  // Team buttons, CS:GO jointeam numbers: 1 spectators (online only), 2 Terrorists,
  // 3 Counter-Terrorists; 0 auto-select.
  renderTeam(main, pick, auto = false) {
    if (auto) main.append(el('h3', '', 'Join as'));
    const row = el('div', 'menu-teams');
    row.append(button('Terrorists', () => pick(2), 't'), button('Counter-Terrorists', () => pick(3), 'ct'));
    if (auto) row.append(button('Either team', () => pick(0)));
    if (auto || this.server) row.append(button('Just watch', () => pick(1)));
    main.append(row);
  }

  // The link that brings friends into the room.
  renderInvite(main, title = '') {
    if (title) main.append(el('h3', '', title));
    const row = el('div', 'menu-invite');
    const link = el('input');
    link.readOnly = true;
    link.setAttribute('aria-label', 'The room\'s link');
    link.value = `${location.origin}/?room=${this.room}`;
    link.addEventListener('focus', () => link.select());
    const copy = button('Copy link', () => {
      link.select();
      const done = () => {
        copy.textContent = 'Copied';
      };
      if (navigator.clipboard) navigator.clipboard.writeText(link.value).then(done, () => {});
      else if (document.execCommand('copy')) done();
    });
    row.append(link, copy);
    main.append(row, el('p', 'menu-hint', 'Anyone with this link can join. The room closes soon after the last player leaves.'));
  }

  // --- Settings ------------------------------------------------------------------------

  renderSettings(body) {
    // In a game, with a mouse: a grip to drag the settings aside and watch the view (the gun)
    // while trying the sliders.
    if (this.inGame && matchMedia('(pointer: fine)').matches) body.append(this.grip());
    const touch = touchScreen(), pad = padSeen();
    // Recordings only at the start menu: playing a demo would leave the game.
    const pages = PAGES.filter(([n]) => (n !== 'Touch' || touch) && (n !== 'Gamepad' || pad) && (n !== 'Recordings' || !this.inGame));
    const [name, rows] = pages.find(([n]) => n === this.page) || pages[0];
    this.page = name;
    const main = this.sheet('Settings', rows && button('Reset this page', () => {
      if (!confirm(`Set everything on the ${name} page back to its default?`)) return;
      for (const row of rows) if (row[1]) this.cv[row[1]].set(this.cv[row[1]].defaultValue);
      if (name === 'Controls') this.con.exec('binddefaults');
      this.render();
    }, 'menu-link'));
    main.classList.add('menu-settings');
    const tabs = el('div', 'menu-pages'), list = el('div', 'menu-list');
    for (const [n] of pages) {
      const b = button(n, () => {
        this.page = n;
        this.configNote = null;
        this.advanced = false;
        this.render();
      });
      b.classList.toggle('on', n === name);
      if (n === name) b.setAttribute('aria-current', 'page');
      tabs.append(b);
    }
    main.append(tabs, list);
    if (!rows) return this.renderRecordings(list);
    const more = rows.findIndex(([kind]) => kind === 'more');
    const custom = this.cv.cl_crosshaircolor.number === CUSTOM_COLOR;
    for (const [i, row] of rows.entries()) {
      if (i === more) {
        const n = rows.length - more - 1;
        list.append(button(this.advanced ? 'Hide advanced settings' : `Show ${n} advanced settings`, () => {
          this.advanced = !this.advanced;
          this.render();
        }, 'menu-link menu-more'));
        if (!this.advanced) break;
      } else if (row[0] === 'keys') this.renderKeys(list, pad);
      else if (row[0] === 'compare' && this.inGame) continue; // the scene behind the start menu shows it
      else if (custom || !/^cl_crosshaircolor_/.test(row[1])) list.append(this.settingRow(row));
    }
    this.configRow();
    this.refresh();
  }

  // The Recordings page: the demos recorded in this browser (record <name> ... stop in a game),
  // each played back, downloaded or deleted, and a .csdemo file from the disk to play.
  renderRecordings(body) {
    body.append(el('p', 'menu-hint', 'To record a game, open the console (`) and type record and a name. Type stop to end.'));
    body.append(dropZone('.csdemo', 'Open a .csdemo file...', (file) => {
      if (file) this.onDemoFile(file);
    }));
    if (this.demoError) body.append(el('p', 'menu-error', this.demoError));
    const list = el('div', 'menu-demos');
    list.append(el('p', 'menu-hint', 'Loading...'));
    body.append(list);
    this.onDemoList().then((demos) => {
      if (!list.isConnected) return;
      list.replaceChildren();
      if (!demos.length) list.append(el('p', 'menu-hint', 'No recordings yet.'));
      for (const d of demos) {
        const row = el('div', 'menu-row menu-demo');
        const when = new Date(d.at).toLocaleString();
        const what = el('span', 'label', d.name);
        what.append(el('small', '',
          `${d.map}, ${Math.floor(d.seconds / 60)}:${String(Math.floor(d.seconds % 60)).padStart(2, '0')}, ` +
          `${(d.size / 1048576).toFixed(1)} MB, ${when}`));
        row.append(what, button('Play', () => this.onDemoPlay(d.name)), button('Download', () => this.onDemoDownload(d.name)),
        button('Delete', () => confirm(`Delete the recording ${d.name}?`) && this.onDemoDelete(d.name).then(() => this.render())));
        list.append(row);
      }
    }, (err) => {
      if (list.isConnected) list.replaceChildren(el('p', 'menu-error', `Could not read the recordings: ${err.message || err}`));
    });
  }

  // The settings panel's grip: dragging it moves the panel, a double click puts it back.
  grip() {
    const grip = el('div', 'menu-grip', 'Drag to move');
    grip.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      grip.setPointerCapture(e.pointerId);
      const [sx, sy] = this.shift, x0 = e.clientX, y0 = e.clientY;
      const move = (m) => {
        this.shift = [sx + m.clientX - x0, sy + m.clientY - y0];
        this.placePanel();
      };
      const up = () => {
        grip.removeEventListener('pointermove', move);
        grip.removeEventListener('pointerup', up);
        grip.removeEventListener('pointercancel', up);
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up);
      grip.addEventListener('pointercancel', up);
    });
    grip.addEventListener('dblclick', () => {
      this.shift = [0, 0];
      this.placePanel();
    });
    return grip;
  }

  // The settings moved by `shift` in a game (in place otherwise), kept inside the window, their
  // top first when they are taller.
  placePanel() {
    const b = this.body;
    b.style.transform = '';
    if (!this.inGame || this.panel !== 'settings' || (!this.shift[0] && !this.shift[1])) return;
    const r = b.getBoundingClientRect();
    const x = Math.max(Math.min(this.shift[0], innerWidth - r.right), -r.left);
    const y = Math.max(Math.min(this.shift[1], innerHeight - r.bottom), -r.top);
    this.shift = [x, y];
    b.style.transform = `translate(${x}px, ${y}px)`;
  }

  // The settings' foot: Export (every setting and bind as a .cfg file, the saved config's text)
  // and Import (such a file taken back: client/settings.js importConfig).
  configRow() {
    const input = el('input');
    input.type = 'file';
    input.accept = '.cfg,.txt';
    input.hidden = true;
    const done = (text, error) => {
      this.configNote = [text, error];
      if (this.panel === 'settings') this.render();
    };
    input.addEventListener('change', () => {
      const file = input.files[0];
      if (!file) return;
      if (file.size > CONFIG_MAX_BYTES) return done('That file is too big to be a settings file.', true);
      file.text().then((text) => {
        const n = this.config.load(text);
        done(n ? `Imported ${n} settings and keys from ${file.name}.` : `No settings in ${file.name}.`, !n);
      }, () => done(`Could not read ${file.name}.`, true));
    });
    const [text, error] = this.configNote || ['Changes are saved as you make them.', false];
    const foot = this.foot(text);
    foot.classList.toggle('error', error);
    foot.append(button('Export', () => downloadFile('comicstrike.cfg', this.config.text() + '\n', 'text/plain'), 'menu-link'),
      button('Import', () => input.click(), 'menu-link'), input);
  }

  settingRow([kind, name, label, a, b, step]) {
    const cv = this.cv[name];
    if (kind === 'section') return el('h3', '', label);
    if (kind === 'compare') {
      const hold = button('Hold to see the defaults', () => {}, 'menu-link menu-more');
      const on = (e) => (e.type !== 'keydown' || e.key === ' ' || e.key === 'Enter') && this.compare(true);
      for (const ev of ['mousedown', 'touchstart', 'keydown']) hold.addEventListener(ev, on);
      for (const ev of ['mouseup', 'mouseleave', 'touchend', 'touchcancel', 'keyup', 'blur']) {
        hold.addEventListener(ev, () => this.compare(false));
      }
      return hold;
    }
    if (kind === 'guns') {
      // The gallery (client/guns.html) with the last gun touched, in its chosen look.
      const wrap = el('div', 'menu-gun');
      this.gunFrame = el('iframe');
      this.gunFrame.title = 'The gun, drag to turn it';
      wrap.append(this.gunFrame, el('p', 'menu-hint', 'Drag the gun to turn it. Only you see your skins.'));
      if (!LOOK_GUNS.includes(this.gunShown)) {
        this.gunShown = LOOK_GUNS.find((n) => this.cv[`cl_finish_${n}`].number > 0) || 'ak47';
      }
      this.showGun(this.gunShown);
      return wrap;
    }
    if (kind === 'looks') {
      const row = el('div', 'menu-row');
      row.title = `${name}: ${cv.help || ''}`;
      const opts = el('span', 'menu-swatches'), note = el('span', 'menu-hint');
      looksOf(a).forEach((key, i) => {
        const sw = button('', () => {
          this.set(cv, i);
          this.showGun(a);
        }, 'swatch');
        sw.style.background = swatchStyle(key);
        sw.title = LOOKS[key].label;
        sw.setAttribute('aria-label', `${label}: ${LOOKS[key].label}`);
        opts.append(sw);
        this.refreshers.push(() => sw.classList.toggle('on', (cv.number | 0) === i));
      });
      this.refreshers.push(() => (note.textContent = LOOKS[looksOf(a)[cv.number | 0]].label));
      row.append(el('span', 'label', label), note, opts);
      return row;
    }
    if (kind === 'preview') {
      const wrap = el('div', 'menu-preview');
      this.preview = el('canvas');
      wrap.append(this.preview);
      this.refreshers.push(() => this.drawPreview());
      return wrap;
    }
    const row = el('label', 'menu-row'), text = el('span', 'label', label);
    row.title = `${name}: ${cv.help || ''}`;
    if (NOTES[name]) text.append(el('small', '', NOTES[name]));
    row.append(text);
    if (kind === 'slider') {
      const range = el('input');
      range.type = 'range';
      const num = el('input', 'num');
      num.type = 'number';
      num.setAttribute('aria-label', label);
      for (const input of [range, num]) {
        input.min = a;
        input.max = b;
        input.step = step;
        input.addEventListener('input', () => {
          if (input.value !== '' && Number.isFinite(+input.value)) this.set(cv, input.value);
        });
      }
      num.addEventListener('change', () => this.refresh());
      row.append(range, num);
      this.refreshers.push(() => {
        range.value = cv.number;
        range.style.setProperty('--fill', `${Math.min(100, Math.max(0, (cv.number - a) / (b - a) * 100))}%`);
        if (document.activeElement !== num) num.value = +cv.number.toFixed(4);
      });
    } else if (kind === 'toggle' || kind === 'invert') {
      row.classList.add('check');
      const box = el('input');
      box.type = 'checkbox';
      box.addEventListener('change', () => {
        if (kind === 'invert') this.set(cv, (box.checked ? -1 : 1) * Math.abs(cv.number));
        else this.set(cv, box.checked ? 1 : 0);
      });
      row.append(box);
      this.refreshers.push(() => {
        box.checked = kind === 'invert' ? cv.number < 0 : cv.bool;
      });
    } else if (kind === 'select') {
      const sel = el('select');
      a.forEach((t, i) => sel.append(new Option(t, i)));
      sel.addEventListener('change', () => {
        this.set(cv, sel.value);
        if (name === 'cl_crosshaircolor') this.render(); // the custom color's sliders come and go
      });
      row.append(sel);
      this.refreshers.push(() => {
        sel.value = cv.number;
      });
    }
    return row;
  }

  set(cv, value) {
    cv.set(value);
    this.refresh();
  }

  // The Gun skins page's preview: gun `name` in its chosen look.
  showGun(name) {
    this.gunShown = name;
    if (!this.gunFrame) return;
    const look = this.cv[`cl_finish_${name}`].number | 0;
    const src = `/client/guns.html?only=${name}&look=${look}&embed`;
    if (this.gunFrame.getAttribute('src') !== src) this.gunFrame.setAttribute('src', src);
  }

  refresh() {
    for (const f of this.refreshers) f();
  }

  drawPreview() {
    const c = this.preview;
    if (!c || !c.isConnected) return;
    const w = c.clientWidth, h = c.clientHeight;
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    const ctx = c.getContext('2d');
    // A sunlit wall and a shadowed one, to judge the color on both.
    ctx.fillStyle = '#b9a27a';
    ctx.fillRect(0, 0, w / 2, h);
    ctx.fillStyle = '#4b4f55';
    ctx.fillRect(w / 2, 0, w - w / 2, h);
    // Same size as in game: crosshair units scale with the game's screen height.
    drawCrosshair2d(ctx, this.cv, w, h, page.h); // (the page's height: turned on a phone held upright)
  }

  // --- Key binds -----------------------------------------------------------------------

  // Keys bound to exactly `command`: keyboard keys first, then mouse buttons, the wheel,
  // the gamepad's last (the saved config lists binds alphabetically).
  keysOf(command) {
    const rank = (k) => (PAD_NAMES.includes(k) ? 3 : k.startsWith('mwheel') ? 2 : k.startsWith('mouse') ? 1 : 0);
    const keys = [];
    for (const [k, v] of this.binds.map) if (v === command) keys.push(k);
    return keys.sort((a, b) => rank(a) - rank(b));
  }

  // The keys: a keyboard key and a mouse button a row, a gamepad button too once a pad was seen.
  renderKeys(list, pad) {
    list.append(el('p', 'menu-hint menu-keyhelp', 'Click a key, then press the new one. Backspace clears it, Escape cancels.'));
    for (const [group, actions] of ACTIONS) {
      list.append(el('h3', '', group));
      for (const [label, command] of actions) {
        const row = el('div', 'menu-row menu-bind');
        row.title = command;
        row.append(el('span', 'label', label));
        const keys = this.keysOf(command).filter((k) => pad || !PAD_NAMES.includes(k));
        for (let i = 0; i < (pad ? 3 : 2); i++) {
          const key = keys[i] || '';
          const cell = button(key.toUpperCase(), () => this.startCapture(cell, command, key), 'key');
          cell.setAttribute('aria-label', `${label}: ${key || 'no key'}`);
          row.append(cell);
        }
        list.append(row);
      }
    }
    list.append(el('p', 'menu-hint', 'Ctrl+W closes the tab, unless Fullscreen while playing is on in Chrome or Edge. ' +
      'In Firefox, use another crouch key such as C.'));
  }

  startCapture(cell, command, key) {
    this.cancelCapture();
    cell.textContent = 'press a key';
    cell.classList.add('waiting');
    // The click that started this must not be taken as the new key.
    setTimeout(() => {
      if (cell.isConnected) this.capture = { cell, command, key };
    }, 0);
  }

  cancelCapture() {
    if (!this.capture) return;
    this.capture = null;
    if (this.panel === 'settings') this.render();
  }

  captured(name) {
    const { command, key } = this.capture;
    this.capture = null;
    if (name !== 'escape') {
      if (key) this.con.exec(`unbind ${quote(key)}`);
      if (name !== 'backspace' && name !== 'del') this.con.exec(`bind ${quote(name)} ${quote(command)}`);
    }
    this.render();
  }
}
