// The player model viewer (client/players.html): the T, the CT and a hostage animated in place
// by the game's own animator (client/anim/playeranim.js) and printed by its renderer, for judging
// the gait, the holds and the shoulders. The toolbar (or ?move=run&gun=ak47&view=side&slow=1)
// picks how they move, what they hold, the camera, the zoom (2: the chest, 3: the feet, 4: the head up close, 5: the hands)
// and slow motion; drag turns the camera, a double click puts it back. `viewer` (on the page) lets a script pose them at a stride phase.
// ?sheet=60|150|400 shows them instead as a game prints them that many pixels tall (drawSheet).

import { Renderer } from './gl/renderer.js';
import { SkinnedRenderer, SkinnedMesh, IDENTITY_SKIN } from './gl/skinned.js';
import { MeshBuilder } from './gl/meshkit.js';
import { buildPlayer, HOLD_TIED, LOD_NEAR, LOD_MID, LOD_FAR } from './models/players.js';
import { buildGun, GUN_MAG, GUN_BOLT } from './models/guns.js';
import { PlayerAnimator, holdOf, gunInHand } from './anim/playeranim.js';
import { WEAPONS, WEAPON_ID } from '../shared/weapons.js';
import { perspective, viewFromAngles, multiply, invert } from './gl/mat4.js';
import { G_FLAGS } from './gl/shaders.js';
import { ANIM_PLANT } from '../shared/protocol.js';

const DEG = Math.PI / 180;
// How each movement goes: speed (a share of the weapon's), direction in the body frame
// (degrees, 0 ahead, 90 left), duck, on the ground; then the animation bits and whether it
// lives (plant: the kneel at the bomb; dead: a collapse in place, the gun let go).
const MOVES = {
  idle: [0, 0, 0, true], walk: [0.52, 0, 0, true], run: [1, 0, 0, true], crouch: [0.34, 0, 1, true],
  strafe: [1, 90, 0, true], back: [1, 180, 0, true], jump: [1, 0, 0, false], plant: [0, 0, 0, true, ANIM_PLANT],
  dead: [0, 0, 0, true, 0, false],
};
const GUNS = ['ak47', 'm4a1', 'awp', 'glock', 'deagle', 'knife', 'hegrenade', 'c4'];
const VIEWS = { side: [0, 90], front: [0, 180], three: [10, 135], back: [0, 0], top: [55, 90] };
const SPACING = 60; // units between the figures

const params = new URLSearchParams(location.search);
const state = {
  move: MOVES[params.get('move')] ? params.get('move') : 'run',
  gun: GUNS.includes(params.get('gun')) ? params.get('gun') : 'ak47',
  view: VIEWS[params.get('view')] ? params.get('view') : 'side',
  slow: params.has('slow') ? +params.get('slow') || 0.25 : 1,
  zoom: [2, 3, 4, 5].includes(+params.get('zoom')) ? +params.get('zoom') : 1,
  focus: ['T', 'CT', 'H'].includes(params.get('focus')) ? params.get('focus') : 'CT', // who the camera centers on
  pitch: Math.max(-89, Math.min(89, +params.get('pitch') || 0)), // the figures' aim, degrees down (?pitch=-60: up)
};
const canvas = document.getElementById('c');
const renderer = new Renderer(canvas);
const gl = renderer.gl;
renderer.style.calm = 0;
const sr = new SkinnedRenderer(gl);
const light = new Float32Array([1.15, 1.15, 1.15]);

const VARIANT = +params.get('variant') || 0; // ?variant=1: the teams' other looks (players.js VARIANTS)
const floor = new SkinnedMesh(gl, new MeshBuilder().color([0.78, 0.7, 0.55]).box(400, 120, 2, 0, 0, -1).build());
const figures = [['T', false], ['CT', params.get('helmet') !== '0'], ['H', false]].map(([team, helmet], i) => ({
  mesh: new SkinnedMesh(gl, buildPlayer(team, helmet, LOD_NEAR, VARIANT)), anim: new PlayerAnimator(), x: (i - 1) * SPACING,
  hostage: team === 'H', model: new Float32Array(16), gunM: new Float32Array(16), dist: 0,
}));
const gunCache = new Map();
function gun(name) {
  if (!gunCache.has(name)) {
    const g = buildGun(name), skin = new Float32Array(IDENTITY_SKIN);
    gunCache.set(name, { mesh: new SkinnedMesh(gl, g.mesh), pts: g, skin });
  }
  return gunCache.get(name);
}

// Every figure one step of dt seconds along the movement (the animator reads it from positions).
function step(dt) {
  const [share, dirDeg, duck, ground, anim = 0, alive = true] = MOVES[state.move];
  const id = WEAPON_ID[state.gun], w = WEAPONS[id], g = gun(state.gun);
  const speed = share * (w.maxSpeed || 250), d = dirDeg * DEG;
  for (const f of figures) {
    f.dist += speed * dt;
    const a = f.anim, i = a.in;
    i[0] = dt; i[1] = Math.cos(d) * f.dist; i[2] = Math.sin(d) * f.dist; i[3] = 0; i[4] = 0; i[5] = state.pitch; i[6] = duck;
    a.step(ground, f.hostage ? HOLD_TIED : holdOf(id), anim, 0, alive, f.hostage ? null : g.pts, f.hostage ? 0 : id);
  }
}

const proj = new Float32Array(16), view = new Float32Array(16), viewProj = new Float32Array(16);
const invViewProj = new Float32Array(16), eye = new Float32Array(3), handM = new Float32Array(16), qGun = new Float32Array(8);
let camYaw = 0, camPitch = 0;

const overlay = {
  draw(vp) {
    sr.begin(vp);
    sr.setFlags(0);
    sr.draw(floor, IDENTITY_SKIN, IDENTITY_SKIN, light);
    sr.setFlags(G_FLAGS.CHAR); // (characters and their guns, as the game draws them: the print's far-figure rules)
    const g = gun(state.gun), across = state.view === 'front' || state.view === 'back'; // (side by side to the camera)
    for (const f of figures) {
      const m = f.model;
      m.set(IDENTITY_SKIN.subarray(0, 16));
      m[across ? 13 : 12] = f.x;
      sr.draw(f.mesh, m, f.anim.pose.skin, light);
      if (f.hostage || state.move === 'dead') continue;
      multiply(f.gunM, m, gunInHand(f.anim.pose, handM, qGun));
      const md = g.pts.magDir, a = f.anim;
      g.skin[GUN_MAG * 16 + 12] = md ? md[0] * a.magOff : 0;
      g.skin[GUN_MAG * 16 + 13] = md ? md[1] * a.magOff : 0;
      g.skin[GUN_MAG * 16 + 14] = md ? md[2] * a.magOff : 0;
      g.skin[GUN_BOLT * 16 + 12] = -a.boltOff;
      sr.draw(g.mesh, f.gunM, g.skin, light);
    }
    sr.end();
  },
};

// ?sheet=60, 150 or 400: the T and the CT as a game prints them on a 1080-line screen (its
// fov, render scale 2) when they stand that many pixels tall: front, three-quarter, side, back,
// crouched and the other mesh (the game draws the far one past 520 units: 60 px), each in a
// cell of its own, seen from a standing eye at the distance that makes them that tall, so the
// print's distance rules act as in a game. For
// judging the models before and after a change (tools/model_sheet.js saves the pictures).
const SHEET = [60, 150, 400].includes(+params.get('sheet')) ? +params.get('sheet') : 0;
const SHEET_VIEWS = [['front', 180, 0, false], ['3/4', 135, 0, false], ['side', 90, 0, false],
  ['back', 0, 0, false], ['crouch', 135, 1, false], ['other', 135, 0, true]];
const SHEET_TEAMS = [['T', false, 'ak47'], ['CT', true, 'm4a1']];
const TAN_FOV = 0.75; // the game's: fov 90 at 4:3, kept vertical
const SHEET_DIST = SHEET ? 1080 / (2 * TAN_FOV) * 72 / SHEET : 0; // (72 units SHEET pixels tall)
// The mesh the game draws at that distance (client/gl/playermodels.js FAR_LOD, NEAR_LOD), and
// for the last column the next one nearer (the middle one beside the near).
const SHEET_LOD = SHEET_DIST > 520 ? LOD_FAR : SHEET_DIST > 260 ? LOD_MID : LOD_NEAR, SHEET_OTHER = SHEET_LOD === LOD_NEAR ? LOD_MID : SHEET_LOD - 1;
const LOD_NAMES = ['near', 'middle', 'far'];
const sheet = SHEET ? sheetCells() : null;

function sheetCells() {
  const pedestal = new SkinnedMesh(gl, new MeshBuilder().color([0.78, 0.7, 0.55]).box(36, 36, 2, 0, 0, -1).build());
  const settle = (id, pts, duck) => {
    const a = new PlayerAnimator();
    for (let k = 0; k < 120; k++) { // (a fixed count: the breathing and sway land the same every time)
      const i = a.in;
      i[0] = 1 / 60;
      i[1] = i[2] = i[3] = i[4] = i[5] = 0;
      i[6] = duck;
      a.step(true, holdOf(id), 0, 0, true, pts, id);
    }
    return a;
  };
  const cells = [];
  for (const [team, helmet, gunName] of SHEET_TEAMS) {
    const id = WEAPON_ID[gunName], g = gun(gunName);
    const mine = new SkinnedMesh(gl, buildPlayer(team, helmet, SHEET_LOD, VARIANT)), others = new SkinnedMesh(gl, buildPlayer(team, helmet, SHEET_OTHER, VARIANT));
    const stand = settle(id, g.pts, 0), duck = settle(id, g.pts, 1);
    for (const [label, yaw, crouch, other] of SHEET_VIEWS) {
      const tag = document.createElement('div');
      tag.className = 'tag';
      tag.textContent = `${team} ${other ? `${LOD_NAMES[SHEET_OTHER]} mesh` : label}`;
      document.body.append(tag);
      cells.push({ mesh: other ? others : mine, anim: crouch ? duck : stand, g, yaw, crouch, tag, vp: new Float32Array(16),
        gunM: new Float32Array(16) });
    }
  }
  return { cells, pedestal, identity: IDENTITY_SKIN.subarray(0, 16) };
}

const sheetOverlay = {
  draw() {
    for (const c of sheet.cells) {
      sr.begin(c.vp);
      sr.setFlags(0);
      sr.draw(sheet.pedestal, IDENTITY_SKIN, IDENTITY_SKIN, light);
      sr.setFlags(G_FLAGS.CHAR);
      sr.draw(c.mesh, sheet.identity, c.anim.pose.skin, light);
      const g = c.g, a = c.anim, md = g.pts.magDir;
      gunInHand(a.pose, c.gunM, qGun);
      g.skin[GUN_MAG * 16 + 12] = md ? md[0] * a.magOff : 0;
      g.skin[GUN_MAG * 16 + 13] = md ? md[1] * a.magOff : 0;
      g.skin[GUN_MAG * 16 + 14] = md ? md[2] * a.magOff : 0;
      g.skin[GUN_BOLT * 16 + 12] = -a.boltOff;
      sr.draw(g.mesh, c.gunM, g.skin, light);
    }
    sr.end();
  },
};

function drawSheet() {
  renderer.resize(2, 1); // (the game's default render scale; CSS pixels, as on a 1080-line screen at 100 %)
  const cw = canvas.clientWidth, ch = canvas.clientHeight, cols = SHEET_VIEWS.length, rows = SHEET_TEAMS.length;
  // (the small sizes packed into the top left corner, for tools/model_sheet.js to magnify)
  const w = SHEET < 400 ? Math.max(90, SHEET * 1.1) : cw / cols, h = SHEET < 400 ? SHEET * 1.5 + 30 : ch / rows;
  const dist = SHEET_DIST, fovY = 2 * Math.atan(TAN_FOV * h / 1080);
  viewer.area = [Math.min(cw, w * cols), Math.min(ch, h * rows)];
  sheet.cells.forEach((c, i) => {
    const x = (i % cols + 0.5) * w, y = (Math.floor(i / cols) + 0.5) * h + 8, mid = c.crouch ? 24 : 36;
    const pitch = Math.atan2(64 - mid, dist) / DEG; // (a standing eye looking at the figure's middle)
    const e0 = -Math.cos(c.yaw * DEG) * dist, e1 = -Math.sin(c.yaw * DEG) * dist;
    viewFromAngles(view, e0, e1, 64, pitch, c.yaw);
    perspective(proj, fovY, w / h, 4, 4000);
    proj[0] *= w / cw;
    proj[5] *= h / ch;
    proj[8] = -(x / cw * 2 - 1);
    proj[9] = y / ch * 2 - 1;
    multiply(c.vp, proj, view);
    c.tag.style.left = `${x - w / 2 + 6}px`;
    c.tag.style.top = `${y - h / 2 + 4}px`;
  });
  eye[0] = 0;
  eye[1] = -dist;
  eye[2] = 64;
  viewFromAngles(view, 0, -dist, 64, 0, 90);
  perspective(proj, 2 * Math.atan(TAN_FOV * ch / 1080), cw / ch, 4, 4000);
  multiply(viewProj, proj, view);
  invert(invViewProj, viewProj);
  renderer.zoom = 1;
  renderer.begin();
  renderer.render(viewProj, invViewProj, eye, [sheetOverlay]);
  renderer.composite();
}

function draw() {
  if (sheet) return drawSheet();
  const aspect = renderer.resize(1, Math.min(2, devicePixelRatio || 1));
  const [vp, vy] = VIEWS[state.view], pitch = vp + camPitch, yaw = vy + camYaw;
  const dist = 230 / state.zoom, cp = Math.cos(pitch * DEG), at = [36, 36, 54, 5, 63, 49][state.zoom]; // (2: the chest, 3: the feet, 4: the head, 5: the hands)
  const across = state.view === 'front' || state.view === 'back', off = (['T', 'CT', 'H'].indexOf(state.focus) - 1) * SPACING;
  eye[0] = -Math.cos(yaw * DEG) * cp * dist + (across ? 0 : off) + (state.zoom === 5 ? 12 : 0); // (the hands are held out ahead)
  eye[1] = -Math.sin(yaw * DEG) * cp * dist + (across ? off : 0);
  eye[2] = at + Math.sin(pitch * DEG) * dist;
  viewFromAngles(view, eye[0], eye[1], eye[2], pitch, yaw);
  perspective(proj, 40 * DEG, aspect, 4, 2000);
  multiply(viewProj, proj, view);
  invert(invViewProj, viewProj);
  renderer.zoom = 1;
  renderer.begin();
  renderer.render(viewProj, invViewProj, eye, [overlay]);
  renderer.composite();
}

let last = performance.now(), paused = false;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!paused && !sheet) step(dt * state.slow);
  draw();
}

// The toolbar: one row of buttons per choice.
const bar = document.getElementById('bar');
function buttons(key, list) {
  for (const v of list) {
    const b = document.createElement('button');
    b.textContent = v;
    b.dataset.key = key;
    b.dataset.v = v;
    b.onclick = () => {
      state[key] = key === 'slow' || key === 'zoom' ? +v : v;
      sync();
    };
    bar.append(b);
  }
  bar.append(document.createElement('span'));
}
function sync() {
  for (const b of bar.querySelectorAll('button')) b.classList.toggle('on', String(state[b.dataset.key]) === b.dataset.v);
}
buttons('move', Object.keys(MOVES));
buttons('gun', GUNS);
buttons('view', Object.keys(VIEWS));
buttons('slow', ['1', '0.25', '0.1']);
buttons('zoom', ['1', '2', '3', '4', '5']);
buttons('focus', ['T', 'CT', 'H']);
sync();
if (sheet) bar.style.display = 'none';

let drag = null;
canvas.addEventListener('pointerdown', (e) => {
  drag = [e.clientX, e.clientY, camYaw, camPitch];
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (!drag) return;
  camYaw = drag[2] - (e.clientX - drag[0]) * 0.4;
  camPitch = Math.max(-30, Math.min(80, drag[3] + (e.clientY - drag[1]) * 0.4));
});
canvas.addEventListener('pointerup', () => (drag = null));
canvas.addEventListener('dblclick', () => (camYaw = camPitch = 0));

// For scripts (screenshots): settle the figures into a movement, then pose them at a stride
// phase (0..1) and hold.
globalThis.viewer = {
  state,
  set(move, gunName = state.gun, viewName = state.view, zoom = state.zoom, focus = state.focus) {
    Object.assign(state, { move, gun: gunName, view: viewName, zoom, focus });
    sync();
    for (let i = 0; i < 120; i++) step(1 / 60);
  },
  phase(p) {
    paused = true;
    for (let i = 0; i < 2000; i++) {
      step(1 / 240);
      if (Math.abs(figures[0].anim.phase - p) < 0.004) break;
    }
  },
  play() {
    paused = false;
  },
};
requestAnimationFrame(frame);
