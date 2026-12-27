// Comic explosions (the C4, HE grenades): a starburst fireball facing the camera (three
// flat layers, red-orange spikes around an orange ring and a yellow core, their outlines
// cycling between shapes so the ink boils) and white smoke puffs blowing outward and
// rising. Drawn into the G-buffer like any model, so they get ink and dots: the fire is
// emissive (flat, bold line), the smoke shaded by the map light. Visual only; started by
// main's explosion(). The bomb's is bigger and lasts longer: a skirt of smoke rolling out
// along the ground and a column rising out of it. They run on the effects' clock (clock.fx:
// slowed for the bomb, client/bombfx.js). Fixed pools: nothing allocates per frame.

import { EffectDraws, SkinnedMesh, modelLight } from './skinned.js';
import { MeshBuilder } from './meshkit.js';
import { clock } from '../clock.js';
import { Trace, traceHull, HULL_POINT } from '../../shared/trace.js';

const MAX_BLASTS = 6; // at once; the oldest is reused
const RADIUS = 220; // fireball radius of a full-size blast (the C4), units
const FIRE_LIFE = 0.75; // s
const SMOKE_LIFE = 2.1;
const PUFFS = 10;
const HEART = 3; // of them, left in the middle, where the fire was
// The bomb's: its fireball this much bigger, its fire and smoke this long, puffs thrown out
// (PUFFS), rolling out along the ground (SKIRT) and rising in a column (COLUMN).
const BOMB_SCALE = 1.5;
const BOMB_FIRE = 1.5;
const BOMB_SMOKE = 5;
const SKIRT = 12;
const COLUMN = 7;
const MAX_PUFFS = PUFFS + SKIRT + COLUMN;
const P_BURST = 0, P_SKIRT = 1, P_COLUMN = 2;
const FRAMES = 3; // starburst outlines per layer, cycled
const FRAME_TIME = 0.07;
// Fire layers, back to front: color (emissive: drawn x1.25), radius share, when it starts
// shrinking (s), lift toward the camera (share of the radius).
const LAYERS = [
  { color: [0.78, 0.22, 0.06], r: 1, shrink: 0.5, lift: 0 },
  { color: [0.8, 0.5, 0.08], r: 0.72, shrink: 0.36, lift: 0.06 },
  { color: [0.8, 0.76, 0.36], r: 0.42, shrink: 0.22, lift: 0.12 },
];
// Other players' muzzle flashes: a star over the muzzle facing the camera, SHOT_R across to a
// spike, up to SHOT_GROW times that from SHOT_NEAR units off on (it would be a few pixels).
const MAX_SHOTS = 8;
const SHOT_LIFE = 0.05; // s
const SHOT_R = 6;
const SHOT_NEAR = 350;
const SHOT_GROW = 1.8;
const DRAWS = MAX_BLASTS * (LAYERS.length + MAX_PUFFS) + MAX_SHOTS;
const SMOKE = [0.94, 0.93, 0.89];
const SMOKE_LIGHT = 1.35; // smoke is lit at least this much (the map's full light is about 1.1)
const SEE_PAST = 0.24;
const PUFF_SIDES = 40; // corners of a puff's outline

// A seeded random stream in [0, 1) (Park-Miller): the same shapes every load.
export function rng(seed) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

// A starburst of radius 1 in the x-z plane, thin along y: jagged spikes of uneven length.
export function buildBurst(color, seed) {
  const rnd = rng(seed), n = 11 + Math.floor(rnd() * 4), pts = [];
  for (let i = 0; i < n * 2; i++) {
    const a = (i + (rnd() - 0.5) * 0.5) / (n * 2) * Math.PI * 2;
    const r = i % 2 ? 0.5 + rnd() * 0.12 : 0.8 + rnd() * 0.22;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return new MeshBuilder().color(color).extrude(pts, 0.04).build();
}

// A muzzle flash of radius 1 in the x-z plane: an orange star with a pale core nearer the camera.
export function buildShot() {
  const star = (n, r1, r2) => Array.from({ length: n * 2 }, (_, i) => {
    const a = (i + 0.3) / n * Math.PI, r = i % 2 ? r2 : i % 4 ? r1 * 0.75 : r1;
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
  const b = new MeshBuilder().color([0.8, 0.56, 0.1]).extrude(star(8, 1, 0.45), 0.04);
  return b.color([0.8, 0.77, 0.5]).push().translate(0, -0.06, 0).extrude(star(8, 0.52, 0.27), 0.04).pop().build();
}

// A smoke puff of radius about 1, drawn as a comic artist does: a scalloped outline (the edge
// of a ring of discs in the x-z plane) domed toward the camera (-y), so a few triangles give a
// round shape, and the ink a short line into the cloud from each hollow between two lobes.
export function buildPuff(seed) {
  const rnd = rng(seed), lobes = 7, rim = [], mid = [];
  const discs = Array.from({ length: lobes }, (_, i) => [(i + rnd() * 0.5) / lobes * Math.PI * 2, 0.62 + rnd() * 0.1, 0.27 + rnd() * 0.1]);
  for (let i = 0; i < PUFF_SIDES; i++) {
    const a = i / PUFF_SIDES * Math.PI * 2;
    let r = 0.6;
    for (const [at, d, size] of discs) {
      const off = d * Math.sin(a - at), along = d * Math.cos(a - at);
      if (Math.abs(off) < size && along > 0) r = Math.max(r, along + Math.sqrt(size * size - off * off));
    }
    rim.push([Math.cos(a) * r, 0, Math.sin(a) * r]);
    const m = 0.42 + r * 0.2; // (the hollows fade toward the middle)
    mid.push([Math.cos(a) * m, -0.45, Math.sin(a) * m]);
  }
  const b = new MeshBuilder().color(SMOKE).open();
  for (let i = 0; i < PUFF_SIDES; i++) {
    const j = (i + 1) % PUFF_SIDES;
    b.tri(rim[i], rim[j], mid[j]).tri(rim[i], mid[j], mid[i]).tri(mid[i], mid[j], [0, -0.62, 0]).tri(rim[j], rim[i], [0, 0, 0]);
  }
  return b.close().build();
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class Blasts extends EffectDraws {
  // view: the camera's view matrix (read every draw: the fire faces the camera).
  constructor(gl, view) {
    super(gl, DRAWS, DRAWS);
    this.view = view;
    this.burst = LAYERS.map((l, i) =>
      Array.from({ length: FRAMES }, (_, f) => new SkinnedMesh(gl, buildBurst(l.color, 101 + i * 31 + f * 7))));
    this.puff = [3, 17, 29].map((seed) => new SkinnedMesh(gl, buildPuff(seed)));
    this.start = new Float64Array(MAX_BLASTS).fill(-1e9);
    this.pos = new Float32Array(MAX_BLASTS * 3);
    this.radius = new Float32Array(MAX_BLASTS);
    this.spin = new Float32Array(MAX_BLASTS);
    this.lit = Array.from({ length: MAX_BLASTS }, () => new Float32Array([1, 1, 1]));
    this.dir = new Float32Array(MAX_BLASTS * MAX_PUFFS * 3); // puff directions
    this.size = new Float32Array(MAX_BLASTS * MAX_PUFFS);
    this.kind = new Uint8Array(MAX_BLASTS * MAX_PUFFS); // P_BURST, P_SKIRT, P_COLUMN
    this.puffs = new Uint8Array(MAX_BLASTS);
    this.fireLife = new Float32Array(MAX_BLASTS);
    this.smokeLife = new Float32Array(MAX_BLASTS);
    this.turn = new Float32Array(MAX_BLASTS * MAX_PUFFS);
    this.top = new Float32Array(MAX_BLASTS); // z of the ceiling (or sky brush) over a blast
    this.up = new Trace();
    this.shot = new SkinnedMesh(gl, buildShot());
    this.shotGun = new Array(MAX_SHOTS).fill(null); // the gun's matrix (read every draw: it moves), its muzzle
    this.shotAt = new Array(MAX_SHOTS).fill(null);
    this.shotStart = new Float64Array(MAX_SHOTS).fill(-1e9); // clock.t (never in slow motion)
    this.shotSpin = new Float32Array(MAX_SHOTS);
    this.nextShot = 0;
    this.white = new Float32Array([1, 1, 1]);
    this.next = 0;
    this.time = 0;
    this.lm = new Float32Array(3);
    this.pp = new Float64Array(4);
  }

  // A blast at (x, y, z), size 1 = the C4's fire; surfaces: SurfaceMap for the light there;
  // bomb: the bomb's (bigger, longer, a skirt and a column).
  add(x, y, z, size = 1, surfaces = null, bomb = false) {
    const k = this.next;
    this.next = (k + 1) % MAX_BLASTS;
    this.start[k] = clock.fx;
    this.pos[k * 3] = x;
    this.pos[k * 3 + 1] = y;
    this.pos[k * 3 + 2] = z;
    this.radius[k] = RADIUS * (bomb ? BOMB_SCALE : Math.max(size, 0.15 + 0.85 * size)); // (a grenade's reads at 400 units)
    this.fireLife[k] = bomb ? BOMB_FIRE : FIRE_LIFE;
    this.smokeLife[k] = bomb ? BOMB_SMOKE : SMOKE_LIFE;
    this.puffs[k] = bomb ? MAX_PUFFS : PUFFS;
    this.spin[k] = Math.random() * Math.PI * 2;
    this.top[k] = z + 4096;
    if (this.world) {
      traceHull(this.world, HULL_POINT, x, y, z + 8, x, y, this.top[k], this.up);
      if (!this.up.startsolid) this.top[k] = this.up.endz;
    }
    if (surfaces && surfaces.lightAt(this.lm, x, y, z + 16)) modelLight(this.lit[k], this.lm);
    else this.lit[k].fill(1);
    // White smoke: dots only on its shadow side, even in a dim spot.
    for (let c = 0; c < 3; c++) this.lit[k][c] = Math.max(this.lit[k][c], SMOKE_LIGHT);
    for (let i = 0; i < this.puffs[k]; i++) { // outward, mostly sideways and up
      const kind = i < PUFFS ? P_BURST : i < PUFFS + SKIRT ? P_SKIRT : P_COLUMN;
      const heart = i < HEART;
      const n = heart ? HEART : kind === P_BURST ? PUFFS - HEART : SKIRT, j = kind === P_SKIRT ? i - PUFFS : i;
      const a = (j + Math.random() * 0.6) / n * Math.PI * 2;
      const up = kind === P_SKIRT ? 0.02 + Math.random() * 0.06 : 0.05 + Math.random() * 0.35;
      const h = Math.sqrt(1 - up * up) * (heart ? 0.3 : 1), q = k * MAX_PUFFS + i, o = q * 3;
      this.kind[q] = kind;
      this.dir[o] = Math.cos(a) * h;
      this.dir[o + 1] = Math.sin(a) * h;
      this.dir[o + 2] = heart ? up + 0.25 : up;
      this.turn[q] = Math.random() * Math.PI * 2;
      this.size[q] = kind === P_COLUMN ? 0.9 + (i - PUFFS - SKIRT) * 0.18 + Math.random() * 0.2 : 0.8 + Math.random() * 0.45;
    }
  }

  // A muzzle flash on the gun drawn with matrix `gun`, at its point `muzzle`.
  fire(gun, muzzle) {
    const k = this.nextShot;
    this.nextShot = (k + 1) % MAX_SHOTS;
    this.shotGun[k] = gun;
    this.shotAt[k] = muzzle;
    this.shotStart[k] = clock.t;
    this.shotSpin[k] = Math.random() * Math.PI * 2;
  }

  clear() {
    this.start.fill(-1e9);
    this.shotStart.fill(-1e9);
  }

  // Draw n: `mesh` lit by `light`, its matrix written by the caller. Each is an effect of its
  // own to EffectDraws: the bomb's puffs spread round corners and through roofs, and drawn
  // first by a look at its middle alone, those behind walls were shaded for nothing.
  push(mesh, light, emissive) {
    const n = this.n++, m = this.model[n];
    this.mesh[n] = mesh;
    this.light[n].set(light);
    this.emissive[n] = emissive;
    this.effect[n] = n;
    for (let c = 0; c < 3; c++) this.middle[n * 3 + c] = m[12 + c];
  }

  drawFirst(viewProj) {
    this.time = clock.fx; // (as add() stamps them)
    this.n = 0;
    const v = this.view;
    // Camera axes in the world: right, up, and toward the camera.
    const rx = v[0], ry = v[4], rz = v[8], ux = v[1], uy = v[5], uz = v[9], bx = v[2], by = v[6], bz = v[10];
    for (let k = 0; k < MAX_BLASTS; k++) {
      const t = this.time - this.start[k], life = this.smokeLife[k], fireLife = this.fireLife[k];
      if (t < 0 || t > life) continue;
      const R = this.radius[k], x = this.pos[k * 3], y = this.pos[k * 3 + 1], z = this.pos[k * 3 + 2] + R * 0.3;
      if (t < fireLife) {
        // Pops past full size, settles, then each layer shrinks away (the core first).
        const pop = t < 0.05 ? 0.6 + t * 13 : t < 0.17 ? 1.25 - (t - 0.05) / 0.12 * 0.25 : 1, stretch = fireLife / FIRE_LIFE;
        const a = this.spin[k] + t * 0.6, c = Math.cos(a), s = Math.sin(a);
        const frame = Math.floor(t / FRAME_TIME) % FRAMES;
        for (let l = 0; l < LAYERS.length; l++) {
          const L = LAYERS[l], sc = R * L.r * pop * (1 - smooth(L.shrink * stretch, fireLife, t));
          if (sc < R * 0.15) continue; // (smaller, a red speck)
          const m = this.model[this.n];
          // Columns: x along the turned right axis, y away from the camera (keeps the
          // winding), z along the turned up axis; lifted toward the camera per layer.
          m[0] = (rx * c + ux * s) * sc; m[1] = (ry * c + uy * s) * sc; m[2] = (rz * c + uz * s) * sc; m[3] = 0;
          m[4] = -bx * R; m[5] = -by * R; m[6] = -bz * R; m[7] = 0;
          m[8] = (ux * c - rx * s) * sc; m[9] = (uy * c - ry * s) * sc; m[10] = (uz * c - rz * s) * sc; m[11] = 0;
          m[12] = x + bx * R * L.lift; m[13] = y + by * R * L.lift; m[14] = z + bz * R * L.lift; m[15] = 1;
          this.push(this.burst[l][frame], this.lit[k], 1);
        }
      }
      // Smoke: it billows out of the fire once that has popped (before, it hid the fire's core),
      // thrown out fast, slowing, rising; then shrinks away at the end. The bomb's skirt rolls
      // out farther along the ground, growing; its column rises out of the fire, each puff after
      // the last, the top ones bigger (the cap). A ceiling spreads what would rise through it.
      const late = 0.1 * fireLife / FIRE_LIFE, u0 = t - late;
      if (u0 <= 0) continue;
      const out = R * 1.05 * (1 - Math.exp(-t * 3.5)), rise = 40 * t, roll = R * 2.1 * (1 - Math.exp(-t * 1.4));
      const grow = smooth(0, 4 * late, u0), fade = 1 - smooth(life - 0.9, life, t), top = this.top[k];
      for (let i = 0; i < this.puffs[k]; i++) {
        const q = k * MAX_PUFFS + i, o = q * 3, kind = this.kind[q];
        // (the puff's size and place picked by kind into P: doubles through branches box)
        const P = this.pp;
        P[0] = R * 0.26 * this.size[q] * grow * fade;
        if (kind === P_BURST) {
          P[1] = x + this.dir[o] * out;
          P[2] = y + this.dir[o + 1] * out;
          P[3] = z - R * 0.1 + this.dir[o + 2] * out + rise;
        } else if (kind === P_SKIRT) {
          P[0] *= 0.42 + 0.23 * Math.min(1, t / 2);
          P[1] = x + this.dir[o] * roll;
          P[2] = y + this.dir[o + 1] * roll;
          P[3] = z - R * 0.3 + P[0] * 0.5 + this.dir[o + 2] * roll;
        } else {
          const c = i - PUFFS - SKIRT, u = u0 - 0.12 * c, spread = R * 0.12 * c * (c > COLUMN - 3 ? 1 : 0.2);
          if (u <= 0) continue;
          P[0] *= 0.77 * Math.min(1, u / 0.5);
          P[1] = x + this.dir[o] * spread;
          P[2] = y + this.dir[o + 1] * spread;
          P[3] = z + R * (0.5 + 0.55 * c) * (1 - Math.exp(-u * 0.9));
        }
        // One that rolls up to the eye stays small enough to see past (SEE_PAST of its distance).
        const ex = v[0] * P[1] + v[4] * P[2] + v[8] * P[3] + v[12], ey = v[1] * P[1] + v[5] * P[2] + v[9] * P[3] + v[13];
        const ez = v[2] * P[1] + v[6] * P[2] + v[10] * P[3] + v[14];
        P[0] = Math.min(P[0], SEE_PAST * Math.sqrt(ex * ex + ey * ey + ez * ez));
        if (P[0] < R * 0.07) continue; // (smaller, only its ink is left: a black speck)
        const over = P[3] + P[0] - top;
        if (over > 0) {
          P[1] += this.dir[o] * over * 0.6;
          P[2] += this.dir[o + 1] * over * 0.6;
          P[3] -= over;
        }
        // Facing the camera like the fire, each turned its own way and slowly rolling.
        const a = this.turn[q] + (0.7 * (i & 1) - 0.35) * t, c = Math.cos(a) * P[0], s = Math.sin(a) * P[0], d = P[0];
        const m = this.model[this.n];
        m[0] = rx * c + ux * s; m[1] = ry * c + uy * s; m[2] = rz * c + uz * s; m[3] = 0;
        m[4] = -bx * d; m[5] = -by * d; m[6] = -(bz + 0.25) * d; m[7] = 0; // (leaning up: shade under it only)
        m[8] = ux * c - rx * s; m[9] = uy * c - ry * s; m[10] = uz * c - rz * s; m[11] = 0;
        m[12] = P[1]; m[13] = P[2]; m[14] = P[3]; m[15] = 1;
        this.push(this.puff[i % this.puff.length], this.lit[k], 0);
      }
    }
    for (let k = 0; k < MAX_SHOTS; k++) {
      const age = clock.t - this.shotStart[k];
      if (age < 0 || age > SHOT_LIFE) continue;
      const g = this.shotGun[k], p = this.shotAt[k], m = this.model[this.n];
      const x = g[0] * p[0] + g[4] * p[1] + g[8] * p[2] + g[12], y = g[1] * p[0] + g[5] * p[1] + g[9] * p[2] + g[13];
      const z = g[2] * p[0] + g[6] * p[1] + g[10] * p[2] + g[14];
      const far = -(v[2] * x + v[6] * y + v[10] * z + v[14]); // along the view
      const sc = SHOT_R * Math.min(Math.max(far / SHOT_NEAR, 1), SHOT_GROW);
      const c = Math.cos(this.shotSpin[k]) * sc, s = Math.sin(this.shotSpin[k]) * sc;
      m[0] = rx * c + ux * s; m[1] = ry * c + uy * s; m[2] = rz * c + uz * s; m[3] = 0;
      m[4] = -bx * sc; m[5] = -by * sc; m[6] = -bz * sc; m[7] = 0;
      m[8] = ux * c - rx * s; m[9] = uy * c - ry * s; m[10] = uz * c - rz * s; m[11] = 0;
      m[12] = x; m[13] = y; m[14] = z; m[15] = 1;
      this.push(this.shot, this.white, 1);
    }
    super.drawFirst(viewProj);
  }
}
