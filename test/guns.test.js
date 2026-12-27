import assert from 'node:assert/strict';
import { buildGun, buildAllGuns, buildDefuser, lightTops, GUN_ROOT, GUN_MAG, GUN_BOLT } from '../client/models/guns.js';
import { WEAPONS } from '../shared/weapons.js';
import { MeshBuilder, FINISH, MESH_STRIDE, finish } from '../client/gl/meshkit.js';
import { buildFlash } from '../client/gl/gunmeshes.js';
import { buildBurst, buildPuff, buildShot } from '../client/gl/blast.js';
import { buildFlame, buildPool, buildSmokeCloud, FIN_PUFF, FIN_SMOKE } from '../client/gl/grenadefx.js';

// Closed (every directed edge matched by its reverse) and outward (positive volume).
function closed(m, what) {
  const p = m.positions;
  const key = (i) => `${Math.round(p[i * 3] * 1e4)},${Math.round(p[i * 3 + 1] * 1e4)},${Math.round(p[i * 3 + 2] * 1e4)}`;
  const edges = new Map();
  let vol = 0;
  for (let t = 0; t < m.count; t += 3) {
    const k = [key(t), key(t + 1), key(t + 2)];
    for (let e = 0; e < 3; e++) edges.set(`${k[e]}>${k[(e + 1) % 3]}`, (edges.get(`${k[e]}>${k[(e + 1) % 3]}`) || 0) + 1);
    const a = t * 3, b = a + 3, c = a + 6;
    vol += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) +
      p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  for (const [id, n] of edges) {
    const [f, t] = id.split('>');
    assert.equal(edges.get(`${t}>${f}`), n, `${what}: open edge ${id}`);
  }
  assert.ok(vol > 0, `${what}: inside out`);
}

// Distance from point q to the mesh surface (nearest point over all triangles).
function nearest(m, q) {
  const p = m.positions;
  let best = Infinity;
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  for (let t = 0; t < m.count; t += 3) {
    const a = [p[t * 3], p[t * 3 + 1], p[t * 3 + 2]], b = [p[t * 3 + 3], p[t * 3 + 4], p[t * 3 + 5]];
    const c = [p[t * 3 + 6], p[t * 3 + 7], p[t * 3 + 8]];
    // Closest point on triangle (Ericson, Real-Time Collision Detection 5.1.5).
    const ab = sub(b, a), ac = sub(c, a), ap = sub(q, a);
    const d1 = dot(ab, ap), d2 = dot(ac, ap);
    let r;
    if (d1 <= 0 && d2 <= 0) r = a;
    else {
      const bp = sub(q, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
      const cp = sub(q, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
      const vc = d1 * d4 - d3 * d2, vb = d5 * d2 - d1 * d6, va = d3 * d6 - d5 * d4;
      if (d3 >= 0 && d4 <= d3) r = b;
      else if (d6 >= 0 && d5 <= d6) r = c;
      else if (vc <= 0 && d1 >= 0 && d3 <= 0) {
        const v = d1 / (d1 - d3);
        r = [a[0] + ab[0] * v, a[1] + ab[1] * v, a[2] + ab[2] * v];
      } else if (vb <= 0 && d2 >= 0 && d6 <= 0) {
        const w = d2 / (d2 - d6);
        r = [a[0] + ac[0] * w, a[1] + ac[1] * w, a[2] + ac[2] * w];
      } else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
        const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
        r = [b[0] + (c[0] - b[0]) * w, b[1] + (c[1] - b[1]) * w, b[2] + (c[2] - b[2]) * w];
      } else {
        const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
        r = [a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w];
      }
    }
    best = Math.min(best, Math.hypot(q[0] - r[0], q[1] - r[1], q[2] - r[2]));
  }
  return best;
}

Deno.test('guns: every weapon has a closed, low-poly model with its muzzle at the front', () => {
  const all = buildAllGuns();
  assert.equal(all.length, WEAPONS.length);
  WEAPONS.forEach((w, id) => {
    if (!w) return;
    const g = all[id];
    assert.ok(g, `${w.name} has a model`);
    closed(g.mesh, w.name);
    assert.ok(g.mesh.tris <= 2500, `${w.name}: ${g.mesh.tris} triangles`);
    let maxX = -Infinity;
    for (let i = 0; i < g.mesh.count; i++) maxX = Math.max(maxX, g.mesh.positions[i * 3]);
    assert.ok(Math.abs(g.muzzle[0] - maxX) < 2.5, `${w.name}: muzzle ${g.muzzle[0]} vs front ${maxX}`);
    assert.ok(nearest(g.mesh, g.muzzle) < 1, `${w.name}: muzzle off the model`);
    if (g.support) assert.ok(nearest(g.mesh, g.support) < 1.5, `${w.name}: support point ${nearest(g.mesh, g.support)} off the model`);
    assert.ok(nearest(g.mesh, [0, 0, 0]) < 1, `${w.name}: the grip is at the origin`);
  });
  closed(buildDefuser(), 'defuser');
  for (const odd of [false, true]) closed(buildFlash(odd), 'muzzle flash');
  closed(buildShot(), "another player's muzzle flash");
});

Deno.test('explosions: the fireball layers and smoke puffs are closed, low-poly meshes', () => {
  for (let seed = 1; seed < 40; seed += 7) {
    const burst = buildBurst([1, 0.5, 0.1], seed), puff = buildPuff(seed);
    closed(burst, `burst ${seed}`);
    closed(puff, `puff ${seed}`);
    assert.ok(burst.tris <= 120 && puff.tris <= 200, `seed ${seed}: ${burst.tris} / ${puff.tris} triangles`);
  }
});

Deno.test('fire: a tongue is one closed mesh of three nested outlines, a pool a flat lumpy disc', () => {
  for (const seed of [211, 222, 233]) {
    const flame = buildFlame(seed);
    closed(flame, `flame ${seed}`);
    assert.ok(flame.tris <= 700, `flame ${seed}: ${flame.tris} triangles`);
    // The layers lie at their own depths (y), the inner ones nearer the camera (-y).
    const ys = new Set();
    let top = 0;
    for (let i = 0; i < flame.positions.length; i += 3) {
      ys.add(Math.round(flame.positions[i + 1] * 1000) / 1000);
      top = Math.max(top, flame.positions[i + 2]);
    }
    assert.equal(ys.size, 4, `flame ${seed}: three layers back to back (${[...ys]})`);
    assert.ok(Math.min(...ys) < -0.025 && Math.max(...ys) <= 0.011, `flame ${seed}: the inner layers step nearer`);
    assert.ok(top > 0.9 && top < 1.15, `flame ${seed}: about 1 high (${top})`);
  }
  for (const seed of [1, 2]) {
    const pool = buildPool(seed);
    closed(pool, `pool ${seed}`);
    assert.ok(pool.tris <= 400, `pool ${seed}: ${pool.tris} triangles`);
    let r = 0, lo = 0, zs = 0;
    for (let i = 0; i < pool.positions.length; i += 3) {
      r = Math.max(r, Math.hypot(pool.positions[i], pool.positions[i + 1]));
      lo = Math.min(lo, pool.positions[i + 2]);
      zs = Math.max(zs, pool.positions[i + 2]);
    }
    assert.ok(r > 1.05 && r < 1.25, `pool ${seed}: lumpy round the rim (${r})`);
    assert.ok(lo >= -0.004 && zs <= 0.012, `pool ${seed}: flat (${lo}..${zs})`);
  }
});

Deno.test('smoke: a cloud is one closed lumpy mesh, flat underneath, different per seed', () => {
  const tops = [];
  for (let seed = 1; seed <= 3; seed++) {
    const cloud = buildSmokeCloud([0.8, 0.8, 0.78], seed);
    closed(cloud, `cloud ${seed}`);
    assert.equal(new Uint8Array(cloud.data)[19], FIN_SMOKE);
    assert.ok(cloud.tris <= 2000, `cloud ${seed}: ${cloud.tris} triangles`);
    let lo = Infinity, hi = -Infinity, wide = 0, flat = 0;
    for (let i = 0; i < cloud.positions.length; i += 3) {
      const z = cloud.positions[i + 2];
      lo = Math.min(lo, z);
      hi = Math.max(hi, z);
      wide = Math.max(wide, Math.abs(cloud.positions[i]), Math.abs(cloud.positions[i + 1]));
      if (z < -0.359) flat++;
    }
    assert.ok(lo > -0.37 && flat > 150, `cloud ${seed}: a flat underside (${flat} corners at ${lo.toFixed(2)})`);
    assert.ok(hi > 0.6 && hi < 0.85 && wide > 1.1 && wide < 1.5, `cloud ${seed}: squat and lumpy (${hi.toFixed(2)} high, ${wide.toFixed(2)} wide)`);
    tops.push(hi);
  }
  assert.ok(new Set(tops.map((t) => t.toFixed(3))).size === 3, 'the seeds differ');
});

Deno.test('smoke: a puff of the column over a fire is one closed small heap of balls', () => {
  for (const seed of [4, 5]) {
    const puff = buildSmokeCloud([0.6, 0.6, 0.6], seed, true), p = puff.positions;
    closed(puff, `puff ${seed}`);
    assert.equal(new Uint8Array(puff.data)[19], FIN_PUFF);
    assert.ok(puff.tris <= 1000, `puff ${seed}: ${puff.tris} triangles`);
    for (let i = 0; i < p.length; i += 3) {
      const r = Math.hypot(p[i], p[i + 1], p[i + 2] / 0.85);
      assert.ok(r > 0.74 && r < 1.3, `puff ${seed}: a corner ${r} out`);
    }
  }
});

Deno.test('guns: magazines and bolts are separate bones; sizes follow the real guns', () => {
  const bones = (name) => {
    const m = buildGun(name).mesh, u8 = new Uint8Array(m.data), s = new Set();
    for (let v = 0; v < m.count; v++) s.add(u8[v * MESH_STRIDE + 15]);
    return s;
  };
  for (const n of ['ak47', 'm4a1', 'glock', 'deagle', 'awp', 'negev']) assert.ok(bones(n).has(GUN_MAG), `${n} magazine`);
  for (const n of ['ak47', 'glock', 'nova', 'awp']) assert.ok(bones(n).has(GUN_BOLT), `${n} bolt / slide / pump`);
  const len = (n) => {
    const p = buildGun(n).mesh.positions;
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < p.length; i += 3) {
      lo = Math.min(lo, p[i]);
      hi = Math.max(hi, p[i]);
    }
    return hi - lo;
  };
  // Real overall lengths: AK-47 ~35 in, AWP ~46 in, Glock ~7.3 in, Deagle ~10.8 in.
  assert.ok(len('ak47') > 30 && len('ak47') < 40, `ak47 ${len('ak47')}`);
  assert.ok(len('awp') > 42 && len('awp') < 52, `awp ${len('awp')}`);
  assert.ok(len('glock') > 6 && len('glock') < 9, `glock ${len('glock')}`);
  assert.ok(len('deagle') > 9.5 && len('deagle') < 12.5, `deagle ${len('deagle')}`);
  assert.ok(len('awp') > len('ssg08') && len('ak47') > len('mp7'));
});

// The triangles of one bone, as a mesh for nearest().
function part(m, bone) {
  const u8 = new Uint8Array(m.data), pos = [];
  for (let t = 0; t < m.count; t += 3) {
    if (u8[t * MESH_STRIDE + 15] === bone) pos.push(...m.positions.subarray(t * 3, t * 3 + 9));
  }
  return { positions: Float32Array.from(pos), count: pos.length / 3 };
}

Deno.test('guns: hands find the magazine, the bolt or pump and the loading port on their parts', () => {
  WEAPONS.forEach((w) => {
    if (!w || !w.gun) return;
    const g = buildGun(w.name);
    if (g.mag) {
      assert.ok(nearest(part(g.mesh, GUN_MAG), g.mag) < 1.2, `${w.name}: magazine point off the magazine`);
      assert.ok(Math.abs(Math.hypot(...g.magDir) - 1) < 1e-6, `${w.name}: magazine direction`);
    } else assert.ok(w.shellTime || w.name === 'revolver' || w.taser, `${w.name} has a magazine`);
    if (g.bolt) assert.ok(nearest(part(g.mesh, GUN_BOLT), g.bolt) < 1.2, `${w.name}: bolt point off the bolt`);
    if (w.shellTime) assert.ok(nearest(part(g.mesh, GUN_ROOT), g.port) < 1, `${w.name}: loading port off the gun`);
  });
  // Grips rake back: the bottom of a pistol grip is behind its top.
  const glock = buildGun('glock');
  assert.ok(glock.mag[0] < -0.5 && glock.magDir[0] < 0);
});

Deno.test('gun tops: the lighter paint keeps every corner\'s ink id, its shape, and leaves wood and light parts alone', () => {
  const id = (u, o) => (u[o] * 7 + u[o + 1] * 13 + u[o + 2] * 29) % 127;
  const lathe = () => new MeshBuilder().bevel(0.1).color(finish([0.17, 0.18, 0.205], FINISH.METAL)).box(4, 1, 1)
    .color(finish([0.34, 0.19, 0.1], FINISH.WOOD)).box(1, 1, 1, 0, 0, 3).color([0.55, 0.57, 0.6]).box(1, 1, 1, 0, 0, 6).build();
  const a = lathe(), b = lightTops(lathe()), ua = new Uint8Array(a.data), ub = new Uint8Array(b.data);
  let painted = 0;
  for (let o = 0; o < ua.length; o += MESH_STRIDE) {
    assert.equal(id(ub, o + 16), id(ua, o + 16));
    const changed = [16, 17, 18].some((c) => ua[o + c] !== ub[o + c]);
    for (let c = 0; c < MESH_STRIDE; c++) if (c < 16 || c > 18) assert.equal(ub[o + c], ua[o + c]);
    if (!changed) continue;
    painted++;
    assert.ok(new Float32Array(a.data)[o / 4 + 2] < 1 && ub[o + 16] > ua[o + 16], 'only the dark box, lighter');
  }
  assert.ok(painted >= 6, `${painted} corners`);
});
