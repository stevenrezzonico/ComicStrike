// Weapon presentation: the first-person view (arms and gun animated by
// client/anim/viewanim.js), dynamic crosshair and the HUD readouts. Simulation lives in
// shared/weapons.js; this only reads its state and events.

import { PS_VEL, PS_FLAGS, FL_ONGROUND } from '../shared/pmove.js';
import {
  activeWeapon, getInaccuracy, weaponStats, modeOf, silenced, grenadeCount, WS_ACTIVE, WS_SLOTS, WS_MODE_END, WS_LAST_SHOT, WEV_FIRE,
  WEV_DROP,
} from '../shared/weapons.js';
import { multiply } from './gl/mat4.js';
import { Viewmodel } from './gl/viewmodel.js';
import { Crosshair } from './gl/crosshair.js';
import { ViewAnimator } from './anim/viewanim.js';

const FLASH_TIME = 0.035;
const LOW_HEALTH = 20, LOW_CLIP = 0.2; // the HUD number turns red (CS:GO's 20; a share of the magazine)
const LAND_TIME = 0.07; // a landing's dip: seconds to its lowest, and how far down (units) after a hard one
const LAND_DIP = 1.1;
// A dropped weapon (G) leaves the hand where it was held: thrown forward and up in the rig
// frame (x forward, y left, z up; units/s), falling, tumbling forward, gone after TOSS_TIME.
const TOSS_TIME = 0.35;
const TOSS_VEL = [170, -14, 30];
const TOSS_GRAVITY = 300;
const TOSS_SPIN = 300; // degrees/s, nose down, about the gun's middle
const VM_TAN = Math.tan(27 * Math.PI / 180) / Math.tan(30 * Math.PI / 180);

export class WeaponView {
  // cv: the client cvars (crosshair, viewmodel_fov / viewmodel_offset_*); guns: GunMeshes.
  constructor(gl, fovY, cv, guns) {
    this.viewmodel = new Viewmodel(gl, guns);
    this.guns = guns;
    this.animator = new ViewAnimator();
    this.team = 0; // the player's team (arms)
    this.variant = 0; // and his look (client/models/players.js variantOf)
    this.light = new Float32Array([1, 1, 1]); // map light at the player (main keeps it current)
    this.crosshair = new Crosshair(gl, cv);
    this.cv = cv;
    this.fovY = fovY;
    this.flashUntil = 0;
    this.blind = 0; // 0..1 flashbang white-out (main): the off hand shields the eyes
    this.lastId = 0; // the weapon drawn last frame, and its matrix in the rig frame
    this.lastGun = new Float32Array(16);
    this.tossId = 0; // a weapon flying out of the hand (G) since tossStart
    this.tossStart = 0;
    this.tossFrom = new Float32Array(16);
    this.tossMid = 0; // the gun's middle along its barrel (the spin's pivot)
    this.spin = new Float32Array(16);
    this.bobPhase = 0;
    this.fall = -0; // the falling speed last frame, and the last landing's strength (0..1) and time
    this.landed = -0;
    this.landTime = -0;
    this.calm = -0; // 0..1: how long since we fired
    this.anim = { x: 0, y: 0, z: 0, pitch: -0, yaw: -0, roll: -0, mirror: false, flash: false, tossId: 0, toss: new Float32Array(16) };
    this.hidden = false; // dead: no viewmodel or crosshair, HUD only
    this.spread = -1; // crosshair spread gap (px) for drawCrosshair, -1: none
    this.scoped = false; // looking through a scope: its overlay replaces both

    this.elHealth = document.getElementById('hud-health');
    this.elArmor = document.getElementById('hud-armor');
    this.elAmmo = document.getElementById('hud-ammo');
    this.elWeapon = document.getElementById('hud-weapon');
    this.shown = { health: -1, armor: -1, clip: -1, reserve: -1, weapon: -1, label: null };
  }

  // Called once per simulation tick with that tick's weapon events.
  onTick(events, time) {
    if (events & WEV_FIRE) this.flashUntil = time + FLASH_TIME;
    if ((events & WEV_DROP) && this.lastId) {
      this.tossId = this.lastId;
      this.tossStart = time;
      this.tossFrom.set(this.lastGun);
      const muzzle = this.guns.muzzle[this.lastId];
      this.tossMid = muzzle ? muzzle[0] * 0.4 : 0;
    }
    this.animator.onEvents(events, time);
  }

  // +lookatweapon.
  inspect(time) {
    this.animator.inspect(time);
  }

  // The first-person view into the G-buffer, and the HUD numbers. time: interpolated
  // simulation time; dt: frame time.
  draw(height, aspect, ws, ps, buttons, time, dt, health, armor) {
    const w = activeWeapon(ws);
    const id = ws.f[WS_SLOTS + ws.f[WS_ACTIVE] * 3];
    const a = this.anim;
    a.x = a.y = a.z = a.pitch = a.yaw = a.roll = 0;

    // Kept while no gun shows too: a fall that ended behind a scope would dip the gun once it is back.
    const since = time - ws.f[WS_LAST_SHOT];
    this.calm += ((since >= 0 && since < 0.5 && ws.f[WS_LAST_SHOT] > 0 ? 0 : 1) - this.calm) * Math.min(1, dt * 8);
    if (ps.i[PS_FLAGS] & FL_ONGROUND) {
      if (this.fall < -100) {
        this.landed = Math.min(1, this.fall / -450) * this.calm;
        this.landTime = time;
      }
      this.fall = -0;
    } else this.fall = ps.f[PS_VEL + 2];

    if (w && !this.hidden && !this.scoped) {
      // Walk bob.
      const speed = Math.hypot(ps.f[PS_VEL], ps.f[PS_VEL + 1]) / 250;
      if (ps.i[PS_FLAGS] & FL_ONGROUND) this.bobPhase += dt * speed * Math.PI * 3;
      a.x += Math.sin(this.bobPhase) * 0.5 * speed;
      a.y -= Math.abs(Math.sin(this.bobPhase)) * 0.4 * speed;
      // Standing, it sinks and rises with the breath; a landing pushes it down for a moment. Both only ever lower it,
      // and neither moves it while we fire.
      a.y -= 0.06 * (1 - Math.cos(time * 1.7)) * Math.max(0, 1 - speed * 2) * this.calm;
      const land = (time - this.landTime) / LAND_TIME;
      if (land > 0 && land < 8) a.y -= LAND_DIP * this.landed * land * Math.exp(1 - land);

      // viewmodel_offset_x/y/z (right, forward, up), relative to CS:GO's defaults 1, 1, -1.
      const cv = this.cv;
      a.x += cv.viewmodel_offset_x.number - 1;
      a.z -= cv.viewmodel_offset_y.number - 1;
      a.y += cv.viewmodel_offset_z.number + 1;
      // viewmodel_pitch / yaw / roll turn it about the hands; cl_righthand 0 mirrors it all.
      a.pitch = cv.viewmodel_pitch.number;
      a.yaw = cv.viewmodel_yaw.number;
      a.roll = cv.viewmodel_roll.number;
      a.mirror = !cv.cl_righthand.bool;
      // viewmodel_fov is horizontal at 4:3; 60 (the default) keeps the models' tuned 54 deg vertical.
      this.viewmodel.fovY = 2 * Math.atan(VM_TAN * Math.tan(cv.viewmodel_fov.number * Math.PI / 360));

      a.flash = time < this.flashUntil && !silenced(ws, ws.f[WS_ACTIVE]);
      this.animator.blind = this.blind;
      const va = this.animator.update(id, ws, time, this.guns.points[id]);
      a.tossId = this.tossPose(time, a.toss);
      this.lastId = id;
      this.lastGun.set(va.gun);
      this.viewmodel.draw(id, aspect, va, a, this.light, this.team, silenced(ws, ws.f[WS_ACTIVE]), this.variant);
    }

    // Dynamic crosshairs open up with the real bullet cone (inaccuracy + spread).
    let spread = 0;
    if (w && w.gun) {
      const cone = getInaccuracy(ws, ps, buttons) + weaponStats(ws).spread;
      spread = Math.tan(cone) / Math.tan(this.fovY / 2) * height * 0.5;
    }
    // Sniper rifles show no crosshair unscoped, like CS:GO.
    const sniper = w && w.altKind === 'scope' && w.name !== 'aug' && w.name !== 'sg556';
    this.spread = !this.hidden && !this.scoped && !sniper ? spread : -1;

    this.updateHud(w, ws, id, health, armor);
  }

  // The weapon flying out of the hand at `time`, its matrix into `out` (rig frame); returns
  // its id, 0 when none.
  tossPose(time, out) {
    const t = time - this.tossStart;
    if (!this.tossId || t < 0 || t >= TOSS_TIME) return (this.tossId = 0);
    const r = t * TOSS_SPIN * Math.PI / 180, c = Math.cos(r), s = Math.sin(r), m = this.spin;
    m.fill(0);
    // Nose down, a forward tumble about the gun's y through its middle (x = tossMid).
    const k = this.tossMid;
    m[0] = c; m[2] = -s; m[5] = 1; m[8] = s; m[10] = c; m[15] = 1;
    m[12] = k - c * k;
    m[14] = s * k;
    multiply(out, this.tossFrom, m);
    out[12] += TOSS_VEL[0] * t;
    out[13] += TOSS_VEL[1] * t;
    out[14] += TOSS_VEL[2] * t - 0.5 * TOSS_GRAVITY * t * t;
    return this.tossId;
  }

  // The crosshair, on the printed frame (after Renderer.composite), as draw() left it.
  drawCrosshair(width, height) {
    if (this.spread >= 0) this.crosshair.draw(width, height, this.spread);
  }

  updateHud(w, ws, id, health, armor) {
    const s = this.shown;
    if (health !== s.health) {
      this.elHealth.textContent = s.health = health;
      this.elHealth.className = health <= LOW_HEALTH ? 'low' : '';
    }
    if (armor !== s.armor) this.elArmor.textContent = s.armor = armor;
    // The label says the mode: burst fire, a silencer coming on / off, grenades held.
    let label = w ? w.label : '';
    if (w && w.altKind === 'burst' && modeOf(ws, w)) label += ' · Burst';
    if (w && w.altKind === 'silencer' && ws.f[WS_MODE_END] > 0) {
      label += silenced(ws, w.slot) ? ' · removing silencer' : ' · attaching silencer';
    }
    if (w && w.grenade && grenadeCount(ws, id) > 1) label += ` ×${grenadeCount(ws, id)}`;
    if (label !== s.label) this.elWeapon.textContent = s.label = label;
    if (id !== s.weapon) {
      s.weapon = id;
      s.clip = s.reserve = -1;
    }
    const o = WS_SLOTS + ws.f[WS_ACTIVE] * 3;
    const clip = w && w.gun ? ws.f[o + 1] : -2;
    const reserve = w && w.gun ? ws.f[o + 2] : -2;
    if (clip !== s.clip || reserve !== s.reserve) {
      s.clip = clip;
      s.reserve = reserve;
      this.elAmmo.textContent = clip < 0 ? '' : `${clip} / ${reserve}`;
      this.elAmmo.className = clip >= 0 && clip <= w.clip * LOW_CLIP ? 'low' : '';
    }
  }
}
