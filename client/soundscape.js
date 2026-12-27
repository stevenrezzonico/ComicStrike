// What the game sounds like: turns our predicted weapon events and movement, the other
// players' snapshot rows and the grenade lists into positional sounds (client/audio.js).
// CS:GO rules of thumb: running is heard, walking (shift) and crouching are silent;
// every gun has its own report; reloads click at the magazine's moments.

import { GUN_SOUNDS, STEP_RANGE } from './audio.js';
import { clock } from './clock.js';
import {
  WEAPONS, WEV_FIRE, WEV_MELEE, WEV_MELEE2, WEV_DRYFIRE, WEV_RELOAD, WEV_SHELL, WEV_DEPLOY, WEV_ZOOM, WEV_MODE, WEV_PIN,
  WEV_THROW, WEV_COCK,
} from '../shared/weapons.js';
import {
  PS_VEL, PS_FLAGS, PS_EVENTS, PS_LAND_SPEED, PS_WATERLEVEL, FL_ONGROUND, FL_DUCKING, FL_ONLADDER, FL_NOCLIP, EV_LAND, AIR_TICKS,
} from '../shared/pmove.js';
import { IN_JUMP, IN_SPEED, TICK_RATE } from '../shared/constants.js';
import {
  MAX_PLAYERS, E_ACTIVE, E_X, E_Y, E_Z, E_FLAGS, E_WEAPON, E_ANIM, E_SHOTS, E_HEALTH, E_FIELDS, ANIM_RELOAD,
  ANIM_SILENCED,
} from '../shared/protocol.js';
import { FX_FIRE, FX_DECOY, fireRadius } from '../shared/grenades.js';
import { feetOffset } from '../shared/hitgroups.js';

const STEP_SPEED = 140; // faster than this on the ground is audible (CS:GO walks at ~130)
const STEP_LENGTH = 72; // units between footsteps
const SMG = new Set(['mac10', 'mp9', 'mp7', 'mp5sd', 'ump45', 'p90', 'bizon']);
const SNIPER = new Set(['awp', 'ssg08', 'g3sg1', 'scar20']);
const HEAVY = new Set(['deagle', 'revolver']);
const MG = new Set(['m249', 'negev']);
const RELOAD_CLICKS = [['magout', 0.25], ['magin', 0.6], ['bolt', 0.76]]; // as the first-person animation
const DEPLOY_GAP_MS = 150; // one draw click for a burst of switches (wheel cycling, round-start equips)
const GASP_TICKS = 3 * TICK_RATE; // under longer than this, coming up draws a breath
const LAND_AIR = 0.3; // s in the air before coming down is a landing (stairs lift the feet for less)
const WATER_RANGE = 2500; // others going into or out of water farther off are not checked

// The gunshot voice of weapon w.
export function gunProfile(w, silencedOn) {
  if (silencedOn) return GUN_SOUNDS.silenced;
  if (w.taser) return GUN_SOUNDS.taser;
  if (w.bullets > 1) return GUN_SOUNDS.shotgun;
  if (SNIPER.has(w.name)) return GUN_SOUNDS.sniper;
  if (HEAVY.has(w.name)) return GUN_SOUNDS.heavy;
  if (MG.has(w.name)) return GUN_SOUNDS.mg;
  if (SMG.has(w.name)) return GUN_SOUNDS.smg;
  return w.pistol ? GUN_SOUNDS.pistol : GUN_SOUNDS.rifle;
}

// Weapons of one class sound a little different from each other.
const pitchOf = (id) => 0.92 + (id % 5) * 0.04;

export class SoundScape {
  // sounds: Sounds; surfaceKind(x, y, z): 'soft' | 'metal' | 'wood' | 'hard' under a point,
  // 'water' | 'wade' in water at the feet / above the knees; liquidAt(p): in water at p[0..2],
  // slime or lava (null on a map with none: no look-ups).
  constructor(sounds, surfaceKind, liquidAt) {
    this.s = sounds;
    this.surfaceKind = surfaceKind;
    this.liquidAt = liquidAt;
    this.pt = new Float64Array(3); // a point for liquidAt
    this.ownStep = 0;
    this.ownLevel = 0; // our water level last tick
    this.ownUnder = 0; // ticks with our eyes under water
    this.strokeIn = 0; // ticks to the next swim stroke while jump swims us up
    this.ox = NaN; // where we were last tick (a teleport or spawn makes no splash)
    this.oy = -0; // (a double from the start: see CLAUDE.md, Phase 15b)
    this.wet = new Int8Array(MAX_PLAYERS).fill(-1); // others: the feet in a liquid (1), not (0), unknown (-1)
    this.lastDeploy = -Infinity; // when the last draw click played (ms)
    this.shots = new Int16Array(MAX_PLAYERS).fill(-1); // last E_SHOTS seen per player
    this.anim = new Uint8Array(MAX_PLAYERS);
    this.stepDist = new Float32Array(MAX_PLAYERS);
    this.air = new Float32Array(MAX_PLAYERS); // others: s in the air
    this.reloads = Array.from({ length: MAX_PLAYERS + 1 }, () => [null, null, null]); // the reload clicks to come, per player; ours last
    this.px = new Float32Array(MAX_PLAYERS).fill(NaN);
    this.py = new Float32Array(MAX_PLAYERS);
    this.nextDecoy = new Map(); // decoy effect id -> its next fake shot (s)
    this.onShot = null; // (x, y, z, silenced, id, shots, weapon): another player fired a gun (the muzzle flash light, tracer, casing)
  }

  // The clicks of a reload that has just begun (slot: the player, MAX_PLAYERS for ours).
  reload(slot, w, x, y, z) {
    this.breakOff(slot);
    for (let i = 0; i < 3; i++) this.reloads[slot][i] = this.s.click(RELOAD_CLICKS[i][0], x, y, z, 1, RELOAD_CLICKS[i][1] * w.reloadTime);
  }

  // The reload is over or broken off (another weapon, a death): no more of its clicks.
  breakOff(slot) {
    const outs = this.reloads[slot];
    for (let i = 0; i < 3; i++) {
      if (outs[i]) outs[i].disconnect();
      outs[i] = null;
    }
  }

  // Our predicted weapon events of one tick; w: the weapon in hand; silencedOn.
  ownEvents(ev, w, silencedOn) {
    const s = this.s;
    if (!ev || !w) return;
    if (ev & WEV_FIRE) s.gun(gunProfile(w, silencedOn), null, 0, 0, 1, pitchOf(WEAPONS.indexOf(w)));
    if (ev & (WEV_MELEE | WEV_MELEE2 | WEV_THROW)) s.swish();
    if (ev & WEV_DRYFIRE) s.click('dry');
    if (ev & WEV_DEPLOY) this.breakOff(MAX_PLAYERS);
    if ((ev & WEV_RELOAD) && !w.shellTime) this.reload(MAX_PLAYERS, w, null, 0, 0);
    if (ev & WEV_SHELL) s.click('shell');
    if (ev & WEV_DEPLOY) {
      const now = performance.now();
      if (now - this.lastDeploy >= DEPLOY_GAP_MS) {
        this.lastDeploy = now;
        s.click('deploy', null, 0, 0, 0.6);
      }
    }
    if (ev & WEV_ZOOM) s.click('zoom');
    if (ev & (WEV_MODE | WEV_COCK)) s.click('mode');
    if (ev & WEV_PIN) s.click('pin');
  }

  // Our movement this tick: footsteps while running on the ground, the landing thud, the
  // water's sounds.
  ownMove(ps, buttons, x, y, feetZ) {
    const flags = ps.i[PS_FLAGS];
    if (ps.i[PS_EVENTS] & EV_LAND) this.s.land(Math.min(1, ps.f[PS_LAND_SPEED] / 500 + 0.3), this.surfaceKind(x, y, feetZ));
    this.ownWater(ps.i[PS_WATERLEVEL], buttons, x, y);
    const speed = Math.hypot(ps.f[PS_VEL], ps.f[PS_VEL + 1]);
    if (!(flags & FL_ONGROUND) || (flags & FL_DUCKING) || (buttons & IN_SPEED) || speed < STEP_SPEED) return;
    this.ownStep += speed / 64;
    if (this.ownStep < STEP_LENGTH) return;
    this.ownStep = 0;
    this.s.step(this.surfaceKind(x, y, feetZ), null, 0, 0, 0.35);
  }

  // Our water (HL's PM_PlayWaterSounds and CBasePlayer::WaterMove): a splash going in or
  // coming out, a stroke a second while jump swims us up, bubbles more often as the air
  // runs out (AIR_TICKS: the server's drowning, counted here by ourselves), a breath on
  // coming up after over GASP_TICKS under. A teleport or a spawn makes none.
  ownWater(level, buttons, x, y) {
    const dx = x - this.ox, dy = y - this.oy, moved = !(dx * dx + dy * dy < 4096); // (NaN: the first tick)
    this.ox = x;
    this.oy = y;
    if (!moved && (level > 0) !== (this.ownLevel > 0)) this.s.water(level > 0 ? 'in' : 'out');
    this.ownLevel = level;
    if (level === 3) {
      this.ownUnder++;
      if (Math.random() < (0.2 + 2 * Math.min(1, this.ownUnder / AIR_TICKS)) / TICK_RATE) this.s.water('bubbles');
    } else {
      if (this.ownUnder > GASP_TICKS && !moved) this.s.water('gasp');
      this.ownUnder = 0;
    }
    if (level >= 2 && (buttons & IN_JUMP)) {
      if (--this.strokeIn <= 0) {
        this.s.water('stroke');
        this.strokeIn = TICK_RATE;
      }
    } else this.strokeIn = 0;
  }

  // Other players from interpolated rows (E_* layout): shots, reloads, footsteps, a splash
  // going into or out of water.
  // dt: frame seconds.
  others(rows, selfId, dt) {
    const s = this.s;
    for (let id = 0; id < MAX_PLAYERS; id++) {
      const r = id * E_FIELDS;
      if (id === selfId || !rows[r + E_ACTIVE] || rows[r + E_HEALTH] <= 0) {
        this.shots[id] = -1;
        this.px[id] = NaN;
        this.wet[id] = -1;
        this.air[id] = 0;
        this.breakOff(id);
        continue;
      }
      const x = rows[r + E_X], y = rows[r + E_Y], z = rows[r + E_Z], w = WEAPONS[rows[r + E_WEAPON]];
      const shots = rows[r + E_SHOTS], anim = rows[r + E_ANIM], flags = rows[r + E_FLAGS] | 0; // (an int: a double argument is boxed)
      if (this.shots[id] >= 0 && shots !== this.shots[id] && w) {
        if (w.gun) {
          s.gun(gunProfile(w, (anim & ANIM_SILENCED) !== 0), x, y, z + 28, 1, pitchOf(rows[r + E_WEAPON]));
          if (this.onShot) this.onShot(x, y, z + 28, (anim & ANIM_SILENCED) !== 0, id, shots, rows[r + E_WEAPON]);
        } else s.swish(x, y, z + 28);
      }
      this.shots[id] = shots;
      if ((anim ^ this.anim[id]) & ANIM_RELOAD) {
        if (!(anim & ANIM_RELOAD)) this.breakOff(id);
        else if (w && w.gun && !w.shellTime) this.reload(id, w, x, y, z);
      }
      this.anim[id] = anim;
      // Footsteps from how fast they move.
      const px = this.px[id];
      if (px === px && dt > 0) { // (not NaN: Number.isNaN is a call, its argument boxed)
        const dx = x - px, dy = y - this.py[id], d = Math.sqrt(dx * dx + dy * dy); // (hypot allocates)
        if (d / dt > STEP_SPEED && d < 64 && (flags & FL_ONGROUND) && !(flags & FL_DUCKING)) {
          this.stepDist[id] += d;
          if (this.stepDist[id] >= STEP_LENGTH) {
            this.stepDist[id] = 0;
            const fz = z - feetOffset(flags), ex = x - s.lx, ey = y - s.ly, ez = fz - s.lz;
            if (ex * ex + ey * ey + ez * ez <= STEP_RANGE * STEP_RANGE) s.step(this.surfaceKind(x, y, fz), x, y, fz); // the surface look-up is the cost
          }
        }
      }
      // A landing, as loud as the fall was long.
      if (!(flags & (FL_ONGROUND | FL_ONLADDER | FL_NOCLIP))) this.air[id] += dt;
      else {
        if (this.air[id] > LAND_AIR && (flags & FL_ONGROUND)) {
          const fz = z - feetOffset(flags), kind = this.surfaceKind(x, y, fz);
          if (kind !== 'water' && kind !== 'wade') s.land(Math.min(1, this.air[id] + 0.2), kind, x, y, fz); // (going into water splashes, below)
        }
        this.air[id] = 0;
      }
      // Into or out of a liquid (at the feet): a splash, not on a teleport.
      const lx = x - s.lx, ly = y - s.ly;
      if (this.liquidAt !== null && lx * lx + ly * ly < WATER_RANGE * WATER_RANGE) {
        const fz = z - feetOffset(flags), pt = this.pt;
        pt[0] = x;
        pt[1] = y;
        pt[2] = fz + 2;
        const wet = this.liquidAt(pt) ? 1 : 0;
        const near = Math.abs(x - this.px[id]) + Math.abs(y - this.py[id]) < 64; // (NaN: false)
        if (near && this.wet[id] >= 0 && wet !== this.wet[id]) s.water(wet ? 'in' : 'out', x, y, fz);
        this.wet[id] = wet;
        if (wet) this.air[id] = 0; // a swim is no fall
      } else this.wet[id] = -1;
      this.px[id] = x;
      this.py[id] = y;
    }
  }

  // Grenade effects each frame: fires crackle, decoys fire fake shots. g: the lists
  // shown; dt: the frame's seconds (the time: clock.t).
  effects(g, dt) {
    const s = this.s, time = clock.t;
    for (let k = 0; k < g.fxCount; k++) {
      const kind = g.fxKind[k], x = g.fxPos[k * 3], y = g.fxPos[k * 3 + 1], z = g.fxPos[k * 3 + 2];
      if (kind === FX_FIRE && Math.random() < dt * 14) {
        const a = Math.random() * Math.PI * 2, d = Math.random() * fireRadius(g.fxAge[k]);
        s.crackle(x + Math.cos(a) * d, y + Math.sin(a) * d, z + 8);
      } else if (kind === FX_DECOY) { // CS:GO's decoy sounds like a gun: bursts at random
        const id = g.fxId[k];
        const next = this.nextDecoy.get(id) ?? time + 0.5;
        if (time >= next) {
          const n = 1 + Math.floor(Math.random() * 3);
          for (let i = 0; i < n; i++) setTimeout(() => s.gun(GUN_SOUNDS.rifle, x, y, z + 8, 0.9), i * 110);
          this.nextDecoy.set(id, time + 0.6 + Math.random() * 1.6);
        } else if (!this.nextDecoy.has(id)) this.nextDecoy.set(id, next);
      }
    }
    if (this.nextDecoy.size > 16) this.nextDecoy.clear();
  }
}
