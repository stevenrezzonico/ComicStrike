// GPU meshes of every gun model (client/models/guns.js), built once and shared by the
// first-person view and the third-person players: index = weapon id.

import { SkinnedMesh } from './skinned.js';
import { MESH_STRIDE, MeshBuilder, indexMesh } from './meshkit.js';
import { buildGun, buildDefuser, buildC4Glow } from '../models/guns.js';
import { paintMesh, paintsAll } from '../models/looks.js';
import { fitHands } from '../anim/handfit.js';
import { WEAPONS } from '../../shared/weapons.js';
import { ITEM_DEFUSER } from '../../shared/economy.js';
import { clock } from '../clock.js';

const FLASH = [1.0, 0.82, 0.23];
const FLASH_EDGE = [0.86, 0.4, 0.07];
const FLASH_TURN = 0.06; // s: a flash's shape this long, then the other
const FLASH_CORE = [1.0, 0.97, 0.82];

// Comic muzzle flash with the muzzle at the origin, the explosions' star small: orange spikes of
// uneven length round a yellow star and a pale core, the core nearest the shooter (it was hidden
// behind the star), and two crossed side bursts stretched forward. odd: the second of two shapes.
export function buildFlash(odd = false) {
  const star = (n, r1, r2, sx = 1, uneven = 1) => {
    const pts = [];
    for (let i = 0; i < n * 2; i++) {
      const a = (i + (odd ? 1 : 0)) / (n * 2) * Math.PI * 2, r = i % 2 ? r2 : (i >> 1) % 2 ? r1 * uneven : r1;
      pts.push([Math.cos(a) * r * sx, Math.sin(a) * r]);
    }
    return pts;
  };
  const b = new MeshBuilder(), n = odd ? 8 : 10;
  const disc = (color, x, r1, r2) => b.color(color).push().translate(x, 0, 0).rotate(0, 90).extrude(star(n, r1, r2, 1, 0.72), 0.12).pop();
  disc(FLASH_EDGE, 0.6, 3.5, 1.7);
  disc(FLASH, 0.4, 2.6, 1.35);
  disc(FLASH_CORE, 0.2, 1.5, 0.85);
  b.color(FLASH);
  b.push().translate(2.4, 0, 0).extrude(star(6, 2.6, 0.9, 1.4), 0.12).pop();
  b.push().translate(2.4, 0, 0).rotate(0, 0, 90).extrude(star(6, 2.6, 0.9, 1.4), 0.12).pop();
  return b.build();
}

export class GunMeshes {
  constructor(gl) {
    this.gl = gl;
    this.look = []; // our own guns' look (client/models/looks.js): its key, or undefined (factory)
    this.lookMesh = []; // ... and its mesh (and with the silencer off)
    this.lookBare = [];
    this.mesh = []; // gun model
    this.flash = []; // muzzle flash at the muzzle (guns only): its two shapes
    this.muzzle = [];
    this.support = []; // off-hand point in the gun frame, or null
    this.points = []; // buildGun's points (muzzle, support, mag, bolt, ...) for the hands
    this.shapes = []; // positions, for the hands fitted to the gun and the kill feed's icon
    this.curls = []; // fitted finger curls [left, right] (handsOf)
    this.bare = []; // the M4A1-S and USP-S with their silencer off
    this.bareFlash = [];
    // (built once and moved to each gun's muzzle: building one a gun took ~2 ms each)
    const shapes = [false, true].map((odd) => {
      const f = buildFlash(odd);
      return indexMesh(f.data, f.count);
    });
    const flashes = (muzzle) => shapes.map((s) => {
      const vertices = s.vertices.slice(), at = new Float32Array(vertices.buffer);
      for (let i = 0; i < at.length; i += MESH_STRIDE / 4) for (let c = 0; c < 3; c++) at[i + c] += muzzle[c];
      return new SkinnedMesh(gl, { ...s, vertices });
    });
    WEAPONS.forEach((w, id) => {
      if (!w) return;
      const g = buildGun(w.name);
      this.mesh[id] = new SkinnedMesh(gl, g.mesh);
      this.muzzle[id] = g.muzzle;
      this.support[id] = g.support;
      this.points[id] = { ...g, mesh: null };
      this.shapes[id] = { positions: g.mesh.positions, count: g.mesh.count };
      if (w.gun) this.flash[id] = flashes(g.muzzle);
    });
    this.c4Off = new SkinnedMesh(gl, buildGun('c4', { ledOff: true }).mesh); // dropped bomb between beeps
    this.c4Glow = new SkinnedMesh(gl, buildC4Glow()); // the glint over its LED at a beep (emissive)
    this.mesh[ITEM_DEFUSER] = new SkinnedMesh(gl, buildDefuser()); // a dead CT's kit on the ground
    for (const name of ['m4a1_silencer', 'usp_silencer']) {
      const id = WEAPONS.findIndex((w) => w && w.name === name), g = buildGun(name, { noSilencer: true });
      this.bare[id] = new SkinnedMesh(gl, g.mesh);
      this.bareFlash[id] = flashes(g.muzzle);
    }
  }

  // The mesh for weapon `id` as it is now (silencer on or off), and its flash.
  // The first-person finger curls [left, right] for weapon `id`, fitted to its model on
  // first use (client/anim/handfit.js).
  curlsOf(id) {
    if (!this.curls[id]) {
      this.curls[id] = fitHands(id, { ...this.points[id], mesh: this.shapes[id] });
    }
    return this.curls[id];
  }

  // own: our own gun (first person): in our chosen look; everyone else's is factory.
  meshOf(id, silencedOn = true, own = false) {
    if (own && this.lookMesh[id]) return !silencedOn && this.lookBare[id] ? this.lookBare[id] : this.lookMesh[id];
    return !silencedOn && this.bare[id] ? this.bare[id] : this.mesh[id];
  }

  // Our weapon `id` in look `key` (client/models/looks.js; 'plain' the factory finish): its
  // mesh built now (a few ms; the menu or the config sets it, not a fight), the last one freed.
  setLook(id, key) {
    if (!this.mesh[id] || this.look[id] === key || (!this.look[id] && key === 'plain')) return;
    for (const m of [this.lookMesh[id], this.lookBare[id]]) if (m) m.dispose(this.gl);
    this.lookMesh[id] = this.lookBare[id] = null;
    this.look[id] = key === 'plain' ? undefined : key;
    if (!this.look[id]) return;
    const name = WEAPONS[id].name, all = paintsAll(name);
    this.lookMesh[id] = new SkinnedMesh(this.gl, paintMesh(buildGun(name).mesh, key, all));
    if (this.bare[id]) this.lookBare[id] = new SkinnedMesh(this.gl, paintMesh(buildGun(name, { noSilencer: true }).mesh, key, all));
  }

  flashOf(id, silencedOn = true) {
    const two = !silencedOn && this.bareFlash[id] ? this.bareFlash[id] : this.flash[id];
    return two && two[Math.floor(clock.t / FLASH_TURN) & 1];
  }
}
