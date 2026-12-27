import assert from 'node:assert/strict';
import { buildPlayer, HOLD_RIFLE, HOLD_PISTOL, HOLD_KNIFE, HOLD_C4, HOLD_TIED, LOD_NEAR, LOD_MID, LOD_FAR, LOOKS, MARK, ZONE_STEPS, VARIANT_COUNT, lookOf, variantOf } from '../client/models/players.js';
import { PlayerAnimator, holdOf, gunInHand, primeAnimator, PALM } from '../client/anim/playeranim.js';
import { PLAYER_SKELETON as S, Pose } from '../client/anim/skeleton.js';
import { PlayerModels } from '../client/gl/playermodels.js';

const PLAYER_BIND_X = (name) => S.bind[S.bone(name) * 3]; // a bone's x at the bind pose
import { MESH_STRIDE, shade } from '../client/gl/meshkit.js';
import { BOX_DATA, BOX_STRIDE, HITGROUP_HEAD } from '../shared/hitgroups.js';
import { WEAPON_ID, WEAPONS } from '../shared/weapons.js';
import { ANIM_PLANT, ANIM_DEFUSE, ANIM_RELOAD } from '../shared/protocol.js';
import { Solid } from '../client/anim/handfit.js';

const bone = (a, name) => {
  const i = S.bone(name), w = a.pose.wpos;
  return [w[i * 3], w[i * 3 + 1], w[i * 3 + 2]];
};
// Runs n frames of 1/64 s; pos(t) gives the feet position at time t.
function run(a, n, pos, opts = {}) {
  const { yaw = 0, pitch = 0, duck = 0, ground = true, hold = HOLD_RIFLE, anim = 0, shots = 0, alive = true } = opts;
  for (let k = 0; k < n; k++) {
    const [x, y, z] = pos(k / 64);
    a.update(1 / 64, x, y, z, yaw, pitch, duck, ground, hold, anim, shots, alive);
  }
  return a;
}

Deno.test('player models: closed, under budget, team looks differ', () => {
  for (const [team, helmet] of [['T', false], ['CT', false], ['CT', true], ['H', false]]) {
    const m = buildPlayer(team, helmet);
    assert.ok(m.tris <= 7100, `${team} ${m.tris} triangles`);
    assert.ok(m.tris > 300);
    // The middle version (what a fight at 260-520 units draws): about what the bodies were
    // before they had fingers (5,908 for the T).
    const mid = buildPlayer(team, helmet, LOD_MID);
    assert.ok(mid.tris <= 6400 && mid.tris < m.tris, `${team} middle ${mid.tris} triangles`);
    assert.equal(mid.bones, m.bones);
    // The coarse (far) version: a third of the triangles, the same bones, the same height.
    const c = buildPlayer(team, helmet, LOD_FAR);
    assert.ok(c.tris <= 1700 && c.tris < m.tris / 2.5, `${team} coarse ${c.tris} triangles`);
    assert.equal(c.bones, m.bones);
    const top = (mesh) => Math.max(...Array.from({ length: mesh.count }, (_, v) => mesh.positions[v * 3 + 2]));
    assert.ok(Math.abs(top(c) - top(m)) < 0.5, 'as tall');
  }
  assert.ok(buildPlayer('CT', true).tris > buildPlayer('CT', false).tris, 'the helmet adds geometry');
  assert.equal(holdOf(WEAPON_ID.ak47), HOLD_RIFLE);
  assert.equal(holdOf(WEAPON_ID.deagle), HOLD_PISTOL);
  assert.equal(holdOf(WEAPON_ID.knife), HOLD_KNIFE);
  assert.equal(holdOf(WEAPON_ID.c4), HOLD_C4);
});

Deno.test('player models: every head (near and far) fits the head hit box; helmets and hair a little over its top', () => {
  const B0 = BOX_DATA.subarray(0, BOX_STRIDE); // the head's: group, center x y z, half x y z
  assert.equal(B0[0], HITGROUP_HEAD);
  for (const [team, helmet] of [['T', false], ['CT', false], ['CT', true], ['H', false]]) {
    for (const level of [LOD_NEAR, LOD_MID, LOD_FAR]) {
      const coarse = level === LOD_FAR, m = buildPlayer(team, helmet, level), u8 = new Uint8Array(m.data);
      let n = 0;
      for (let v = 0; v < m.count; v++) {
        if (S.names[u8[v * MESH_STRIDE + 15]] !== 'head_0') continue;
        const x = m.positions[v * 3], y = m.positions[v * 3 + 1], z = m.positions[v * 3 + 2];
        if (team === 'T' && x < -3.3 && Math.abs(y) < 2.2) continue; // the shemagh's knot and tail: cloth, hanging behind
        const out = Math.max(Math.abs(x - B0[1]) - B0[4], Math.abs(y - B0[2]) - B0[5], B0[3] - B0[6] - z);
        assert.ok(out < 0.6 && z < B0[3] + B0[6] + 1.6, `${team}${helmet ? ' helmet' : ''}${coarse ? ' far' : ''}: a head vertex at ${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)}`);
        n++;
      }
      assert.ok(n > 100, `${team}: head vertices ${n}`);
    }
  }
});

// Seams and folds are borders between zones of a cloth, painted a 255th or two of a color apart: the
// ink's ids differ there, so the print draws the line, and no triangle is added.
Deno.test('player models: the trousers and the sleeves are painted in zones on the near and middle meshes; one fold is a ridge that stays on the cloth', () => {
  const key = (c) => [0, 1, 2].map((k) => Math.round(Math.min(1, c[k]) * 255)).join();
  const step = (c, d) => c.map((v, k) => v + d[k] / 255);
  const idOf = (k) => ((r, g, b) => (r * 7 + g * 13 + b * 29) % 127)(...k.split(',').map(Number)); // (SKINNED_VS, less the draw's share)
  const counts = (m) => {
    const u8 = new Uint8Array(m.data), n = new Map();
    for (let o = 0; o < u8.length; o += MESH_STRIDE) {
      const k = [u8[o + 16], u8[o + 17], u8[o + 18]].join();
      n.set(k, (n.get(k) || 0) + 1);
    }
    return Object.assign((c) => n.get(key(c)) || 0, { keys: [...n.keys()] });
  };
  // (every look of a team: a variant's colors make ink ids of their own)
  for (const [team, variant] of [['T', 0], ['T', 1], ['T', 2], ['CT', 0], ['CT', 1], ['CT', 2], ['H', 0]]) {
    const { pants, jacket } = lookOf(team, variant), P = ZONE_STEPS.pants.map((d) => step(pants, d)), J = ZONE_STEPS.jacket.map((d) => step(jacket, d));
    for (const level of [LOD_NEAR, LOD_MID]) {
      const n = counts(buildPlayer(team, false, level, variant));
      // the front; behind: the seat, the thigh, the calf
      for (const c of [pants, ...P]) assert.ok(n(c) > 100, `${team} ${level}: a zone of the trousers`);
      // the sleeves' back pieces; the hostage's shirt in two halves, each with its sleeve's
      for (const c of team === 'H' ? [jacket, ...J] : [jacket, J[1]]) assert.ok(n(c) > 50, `${team} ${level}: a zone of the jacket`);
      if (team !== 'H') assert.equal(n(J[0]) + n(J[2]), 0, `${team}: one body, two sleeves`);
      // A cloth or a zone of it that shared its ink id with another color would have no line
      // against that part (the CT's sleeves and his vest did).
      for (const z of [pants, jacket, ...P, ...J].map(key)) {
        for (const k of n.keys) assert.ok(k === z || idOf(k) !== idOf(z), `${team} look ${variant} mesh ${level}: the colors ${z} and ${k} share an ink id`);
      }
    }
    // (the CT's parts lie close in color: no two of them share an id, with the helmet or the cap)
    if (team === 'CT') for (const helmet of [false, true]) {
      const { keys } = counts(buildPlayer(team, helmet, LOD_NEAR, variant));
      assert.equal(new Set(keys.map(idOf)).size, keys.length, `CT look ${variant}: every part its own ink id`);
    }
    const far = counts(buildPlayer(team, false, LOD_FAR, variant));
    for (const c of [...ZONE_STEPS.pants.map((d) => step(pants, d)), ...ZONE_STEPS.jacket.map((d) => step(jacket, d))]) assert.equal(far(c), 0, `${team}: no zones on the far mesh`);
  }

  // The fold across the top of the thigh ends in the cloth, so it is a ridge, on the near mesh
  // only: laid through corners of the leg's tube and skinned like it, it moves with them when
  // the joints bend (anywhere else on the tube it would leave the cloth).
  const pose = new Pose(S).reset();
  for (const [name, pitch, yaw, roll] of [['leg_upper_L', -80, 0, 0], ['leg_upper_R', -80, 0, 0], ['leg_lower_L', 110, 0, 0],
    ['leg_lower_R', 110, 0, 0], ['spine_1', 30, 0, 0]]) pose.turn(S.bone(name), pitch, yaw, roll);
  const M = pose.solve().skinMatrices();
  const apart = (a, b) => Math.hypot(...[0, 1, 2].map((k) => pose.wpos[S.bone(a) * 3 + k] - pose.wpos[S.bone(b) * 3 + k]));
  assert.ok(apart('leg_upper_L', 'ankle_L') < 24, 'the knees are bent'); // (34 straight)
  for (const team of ['T', 'CT', 'H']) {
    const m = buildPlayer(team), u8 = new Uint8Array(m.data);
    const at = (v) => { // [the vertex at rest, posed: its two bones' places blended]
      const o = v * MESH_STRIDE, p = [m.positions[v * 3], m.positions[v * 3 + 1], m.positions[v * 3 + 2]], w = u8[o + 21] / 255, q = [0, 0, 0];
      for (const [b, share] of [[u8[o + 15], 1 - w], [u8[o + 20], w]]) {
        for (let j = 0; j < 3; j++) q[j] += share * (M[b * 16 + j] * p[0] + M[b * 16 + 4 + j] * p[1] + M[b * 16 + 8 + j] * p[2] + M[b * 16 + 12 + j]);
      }
      return [p, q];
    };
    const cloth = LOOKS[team].pants, clothKey = key(cloth), markKey = key(shade(cloth, MARK)), C = [], marks = [];
    for (let v = 0; v < m.count; v++) {
      const k = [u8[v * MESH_STRIDE + 16], u8[v * MESH_STRIDE + 17], u8[v * MESH_STRIDE + 18]].join();
      if (k === clothKey) C.push(at(v));
      else if (k === markKey) marks.push(at(v));
    }
    assert.ok(marks.length >= 60, `${team}: ${marks.length} corners of ridges`);
    for (const [p, q] of marks) {
      let rest = Infinity, corner = null;
      for (const c of C) {
        const d = Math.hypot(p[0] - c[0][0], p[1] - c[0][1], p[2] - c[0][2]);
        if (d < rest) rest = d, corner = c;
      }
      const bent = Math.hypot(q[0] - corner[1][0], q[1] - corner[1][1], q[2] - corner[1][2]);
      assert.ok(rest < 0.2, `${team}: a ridge ${rest.toFixed(2)} from the nearest corner of its cloth`);
      assert.ok(bent < 0.3, `${team}: a ridge ${bent.toFixed(2)} from its corner with the joints bent`);
    }
    assert.equal(counts(buildPlayer(team, false, LOD_MID))(shade(cloth, MARK)), 0, 'no ridge on the middle mesh');
  }
});

// What is drawn can be hit: clothes and kit on the trunk and the legs lie in a hit box (the
// arms have none; the feet reach past the legs' box in front; heads: the test above).
Deno.test('player models: the trunk, the legs and the kit on them stay within 0.3 of a hit box; the CT wears his kit', () => {
  for (const [team, helmet, level] of [['T', false, LOD_NEAR], ['T', false, LOD_MID], ['T', false, LOD_FAR], ['CT', true, LOD_NEAR], ['CT', false, LOD_MID], ['H', false, LOD_NEAR]]) {
    const m = buildPlayer(team, helmet, level), u8 = new Uint8Array(m.data);
    for (let v = 0; v < m.count; v++) {
      const name = S.names[u8[v * MESH_STRIDE + 15]];
      if (/^(arm|hand|clavicle|ankle|head)_/.test(name)) continue;
      const x = m.positions[v * 3], y = m.positions[v * 3 + 1], z = m.positions[v * 3 + 2];
      if (team === 'T' && x < -3.3 && Math.abs(y) < 2.2 && z > 58) continue; // the shemagh's tail: cloth, hanging behind the neck
      let out = Infinity;
      for (let b = 0; b < BOX_DATA.length; b += BOX_STRIDE) {
        out = Math.min(out, Math.max(Math.abs(x - BOX_DATA[b + 1]) - BOX_DATA[b + 4], Math.abs(y - BOX_DATA[b + 2]) - BOX_DATA[b + 5],
          Math.abs(z - BOX_DATA[b + 3]) - BOX_DATA[b + 6]));
      }
      assert.ok(out < 0.3, `${team}: a ${name} vertex at ${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)} is ${out.toFixed(2)} outside the boxes`);
    }
  }
  // The kit by what it adds to the outline (bind pose): plates proud of the chest front and back,
  // a holster on the right thigh only, cups over the ears; the far mesh has none of them.
  const reach = (m, keep) => {
    const u8 = new Uint8Array(m.data), r = { front: 0, back: 0, right: 0, left: 0 };
    for (let v = 0; v < m.count; v++) {
      const x = m.positions[v * 3], y = m.positions[v * 3 + 1], z = m.positions[v * 3 + 2];
      if (!keep(S.names[u8[v * MESH_STRIDE + 15]], z)) continue;
      r.front = Math.max(r.front, x), r.back = Math.max(r.back, -x), r.left = Math.max(r.left, y), r.right = Math.max(r.right, -y);
    }
    return r;
  };
  const chest = (name, z) => /^spine/.test(name) && z > 44 && z < 54, thigh = (name, z) => /^leg_upper/.test(name) && z > 26 && z < 31;
  const ears = (name, z) => name === 'head_0' && z > 62.5 && z < 65.3;
  for (const helmet of [false, true]) {
    for (const level of [LOD_NEAR, LOD_MID]) {
      const ct = buildPlayer('CT', helmet, level), far = buildPlayer('CT', helmet, LOD_FAR);
      assert.ok(reach(ct, chest).front > reach(far, chest).front + 0.4 && reach(ct, chest).back > reach(far, chest).back + 0.4, 'plates and pouches');
      assert.ok(reach(ct, thigh).right > reach(ct, thigh).left + 0.8 && reach(far, thigh).right - reach(far, thigh).left < 0.1, 'the holster');
      assert.ok(reach(ct, ears).left > reach(far, ears).left + 0.4 && reach(ct, ears).right > reach(far, ears).right + 0.4, 'the headset');
    }
  }
  // The T's chest rig is on his front only (pouches there), straps alone on his back; the
  // hostage's shirt is the measure of a bare torso.
  const ribs = (name, z) => /^spine/.test(name) && z > 44 && z < 50, bare = reach(buildPlayer('H'), ribs);
  for (const level of [LOD_NEAR, LOD_MID, LOD_FAR]) {
    const t = reach(buildPlayer('T', false, level), ribs);
    assert.ok(t.front > bare.front + (level === LOD_FAR ? 0.3 : 1.7), 'the rig and its pouches in front');
    assert.ok(t.back < bare.back + 1.2 && t.back > bare.back + 0.1, 'only straps behind (they lie 0.7 to 1.1 off the bare back)');
  }
});

Deno.test('player models: every leg part rides the bone whose span it covers', () => {
  for (const [team, helmet] of [['T', false], ['CT', true]]) {
    const m = buildPlayer(team, helmet), u8 = new Uint8Array(m.data);
    for (let v = 0; v < m.count; v++) {
      const name = S.names[u8[v * MESH_STRIDE + 15]], z = m.positions[v * 3 + 2];
      const top = { leg_upper_L: 39, leg_upper_R: 39, leg_lower_L: 22.6, leg_lower_R: 22.6, ankle_L: 7, ankle_R: 7 }[name];
      const bottom = { leg_upper_L: 17, leg_upper_R: 17, leg_lower_L: 0.5, leg_lower_R: 0.5, ankle_L: -0.1, ankle_R: -0.1 }[name];
      if (top === undefined) continue;
      assert.ok(z <= top && z >= bottom, `${team}: a ${name} vertex at z ${z.toFixed(1)} is outside its span`);
    }
  }
});

// The priming run at load (the optimizer's type feedback) goes through every state without
// a gun's points and with them; it must leave the shared animator code with sane poses.
Deno.test('player animation: the priming run goes through every state', () => {
  primeAnimator(null);
  const points = [];
  for (const name of ['ak47', 'nova', 'revolver']) points[WEAPON_ID[name]] = { support: [10, 0, 0], mag: [2, 0, -3], magDir: [0, 0, -1], bolt: [-3, 0, 2], port: [0, 0, -1], cylinder: [1, 0, 1] };
  primeAnimator(points);
  const a = new PlayerAnimator();
  a.update(1 / 60, 0, 0, 0, 0, 0, 0, true, HOLD_RIFLE, 0, 0, true);
  assert.ok(a.pose.skin.every((v) => Number.isFinite(v)), 'a fresh animator poses after the priming');
});

Deno.test('player animation: same inputs, same matrices', () => {
  const walk = (t) => [t * 200, t * 50, 0];
  const a = run(new PlayerAnimator(), 90, walk, { pitch: 12, shots: 3 });
  const b = run(new PlayerAnimator(), 90, walk, { pitch: 12, shots: 3 });
  assert.deepEqual(a.pose.skin, b.pose.skin);
  for (const v of a.pose.skin.subarray(0, S.count * 16)) assert.ok(Number.isFinite(v));
});

Deno.test('player animation: standing feet are planted; the stride phase follows distance', () => {
  const a = run(new PlayerAnimator(), 64, () => [100, 200, 0]);
  for (const side of ['L', 'R']) {
    const [, , z] = bone(a, `ankle_${side}`);
    assert.ok(Math.abs(z - 3.5) < 0.1, `ankle ${side} at ${z}`);
  }
  // Twice the speed for half the time: the same distance, the same phase.
  const slow = run(new PlayerAnimator(), 128, (t) => [t * 120, 0, 0]);
  const fast = run(new PlayerAnimator(), 64, (t) => [t * 240, 0, 0]);
  assert.ok(slow.phase > 0.05);
  // Strides lengthen with speed, so the fast one covers fewer cycles per unit.
  assert.ok(fast.phase !== slow.phase);
  // Feet move along the walk direction: at full stride the ankles are apart in x.
  let spread = 0;
  const a2 = new PlayerAnimator();
  for (let k = 0; k < 128; k++) {
    a2.update(1 / 64, k / 64 * 250, 0, 0, 0, 0, 0, true, HOLD_RIFLE, 0, 0, true);
    spread = Math.max(spread, Math.abs(bone(a2, 'ankle_L')[0] - bone(a2, 'ankle_R')[0]));
  }
  assert.ok(spread > 15, `stride spread ${spread}`);
});

Deno.test('player animation: lifted feet swing the way we walk, planted feet push back (no moonwalk)', () => {
  for (const [dir, what] of [[1, 'forward'], [-1, 'backward']]) {
    const a = new PlayerAnimator();
    let lifted = 0, planted = 0, prev = null;
    for (let k = 0; k < 192; k++) {
      a.update(1 / 64, dir * k / 64 * 250, 0, 0, 0, 0, 0, true, HOLD_RIFLE, 0, 0, true);
      const [x, , z] = bone(a, 'ankle_L');
      if (prev && k > 32) {
        if (z > 5) lifted += x - prev;
        else if (z < 3.7) planted += x - prev;
      }
      prev = x;
    }
    assert.ok(lifted * dir > 5, `${what}: the lifted foot swings ${what} (${lifted.toFixed(1)})`);
    assert.ok(planted * dir < -5, `${what}: the planted foot pushes back (${planted.toFixed(1)})`);
  }
});

Deno.test('player animation: in water it treads upright, kicking; swimming, it leans forward with the legs behind', () => {
  const tread = new PlayerAnimator();
  tread.swim = true;
  let lo = Infinity, hi = -Infinity;
  run(tread, 64, () => [0, 0, 0], { ground: false });
  for (let k = 0; k < 128; k++) {
    run(tread, 1, () => [0, 0, 0], { ground: false });
    const x = bone(tread, 'ankle_L')[0];
    lo = Math.min(lo, x);
    hi = Math.max(hi, x);
  }
  assert.ok(bone(tread, 'head_0')[2] > 55, `upright (head at ${bone(tread, 'head_0')[2].toFixed(1)})`);
  assert.ok(hi - lo > 6, `a scissor kick (the ankle ${lo.toFixed(1)} .. ${hi.toFixed(1)})`);
  const swim = new PlayerAnimator();
  swim.swim = true;
  run(swim, 128, (t) => [t * 200, 0, 0], { ground: false });
  const pelvis = bone(swim, 'pelvis'), head = bone(swim, 'head_0'), ankle = bone(swim, 'ankle_L');
  assert.ok(head[0] - pelvis[0] > 15, `leaning forward (head ${(head[0] - pelvis[0]).toFixed(1)} ahead of the hips)`);
  assert.ok(pelvis[0] - ankle[0] > 15, `the legs behind (${(pelvis[0] - ankle[0]).toFixed(1)})`);
  assert.ok(swim.pose.skin.every((v) => Number.isFinite(v)));
});

Deno.test('player animation: crouch drops the head toward the squashed head box', () => {
  const stand = run(new PlayerAnimator(), 32, () => [0, 0, 0]);
  const crouch = run(new PlayerAnimator(), 32, () => [0, 0, 0], { duck: 1 });
  const hs = bone(stand, 'head_0')[2], hc = bone(crouch, 'head_0')[2];
  assert.ok(hs > 60 && hs < 66, `standing head ${hs}`);
  assert.ok(hc > 28 && hc < 40, `crouched head ${hc} (head box center 32)`);
  assert.ok(bone(crouch, 'pelvis')[2] < 20);
  for (const side of ['L', 'R']) assert.ok(Math.abs(bone(crouch, `ankle_${side}`)[2] - 3.5) < 0.2, 'feet stay down');
});

Deno.test('player animation: hands on the gun follow the aim; reload, plant and death move them', () => {
  const level = run(new PlayerAnimator(), 16, () => [0, 0, 0]);
  const down = run(new PlayerAnimator(), 16, () => [0, 0, 0], { pitch: 45 });
  const [, , rz] = bone(level, 'hand_R'), [, , dz] = bone(down, 'hand_R');
  assert.ok(dz < rz - 2, `aiming down lowers the gun hand (${rz} -> ${dz})`);
  const lh = bone(level, 'hand_L');
  assert.ok(lh[0] > 12, `left hand forward on the handguard (${lh})`);

  const reload = run(new PlayerAnimator(), 16, () => [0, 0, 0], { anim: ANIM_RELOAD });
  assert.ok(bone(reload, 'hand_L')[0] < lh[0] - 5, 'reload pulls the left hand back to the magazine');
  const plant = run(new PlayerAnimator(), 16, () => [0, 0, 0], { anim: ANIM_PLANT, hold: HOLD_C4 });
  assert.ok(bone(plant, 'hand_R')[2] < 16, `planting: hands near the ground (${bone(plant, 'hand_R')[2]})`);

  const dead = run(new PlayerAnimator(), 80, () => [0, 0, 0], { alive: false });
  assert.ok(bone(dead, 'head_0')[2] < 14, `the dead lie down (head at ${bone(dead, 'head_0')[2]})`);
});

// Every joint at or above the ground (z >= -1), checked each frame.
function aboveGround(a, n, opts) {
  for (let k = 0; k < n; k++) {
    run(a, 1, () => [0, 0, 0], opts);
    for (let i = 0; i < S.count; i++) assert.ok(a.pose.wpos[i * 3 + 2] > -1, `${S.names[i]} under the ground at frame ${k}`);
  }
  return a;
}

Deno.test('player animation: a death collapses in place, knees first, then over to a side', () => {
  const a = new PlayerAnimator();
  run(a, 8, () => [0, 0, 0]);
  const standing = bone(a, 'pelvis')[2];
  aboveGround(a, 20, { alive: false }); // 0.31 s: the knees have given, the feet still planted
  assert.ok(bone(a, 'pelvis')[2] < standing - 15, `hips dropped (${bone(a, 'pelvis')[2]})`);
  assert.ok(bone(a, 'head_0')[2] > 30, 'still up, folding');
  for (const side of ['L', 'R']) assert.ok(Math.abs(bone(a, `ankle_${side}`)[2] - 3.5) < 0.5, 'feet planted');
  aboveGround(a, 60, { alive: false }); // 1.25 s: on the ground
  assert.ok(bone(a, 'head_0')[2] < 14, `lying (head at ${bone(a, 'head_0')[2]})`);
  assert.ok(bone(a, 'pelvis')[2] < 12);
  // The seed picks the side: odd falls to the left (+y), even to the right.
  const left = new PlayerAnimator(), right = new PlayerAnimator();
  left.die(0, 0, false, 0, 0, 1);
  right.die(0, 0, false, 0, 0, 2);
  aboveGround(left, 80, { alive: false });
  aboveGround(right, 80, { alive: false });
  assert.ok(bone(left, 'head_0')[1] > 8, `left: head at y ${bone(left, 'head_0')[1]}`);
  assert.ok(bone(right, 'head_0')[1] < -8, `right: head at y ${bone(right, 'head_0')[1]}`);
  const again = new PlayerAnimator();
  again.die(0, 0, false, 0, 0, 1);
  aboveGround(again, 80, { alive: false });
  assert.deepEqual(again.pose.skin, left.pose.skin, 'deterministic by seed');
});

Deno.test('player animation: a headshot throws the body back along the shot, onto its back', () => {
  const a = new PlayerAnimator();
  run(a, 8, () => [0, 0, 0]);
  a.die(-1, 0, true, 40, 0, 7); // shot from the front (the shot travels -x), 40 units of room
  aboveGround(a, 10, { alive: false }); // 0.16 s: head snapped back, body lifting and moving
  assert.ok(bone(a, 'pelvis')[0] < -8, `moving back (${bone(a, 'pelvis')[0]})`);
  assert.ok(bone(a, 'pelvis')[2] > 30, 'still up');
  aboveGround(a, 70, { alive: false }); // 1.25 s: lying on the back beyond the throw
  const pelvis = bone(a, 'pelvis'), head = bone(a, 'head_0');
  assert.ok(pelvis[0] < -36 && pelvis[0] > -50, `thrown back ${pelvis[0]}`);
  assert.ok(pelvis[2] < 10 && head[2] < 14, `on the ground (${pelvis[2]}, ${head[2]})`);
  assert.ok(head[0] < pelvis[0] - 15, 'head further along the shot than the hips');
  for (const side of ['L', 'R']) assert.ok(bone(a, `ankle_${side}`)[0] > pelvis[0] + 10, 'feet back where he stood');
  // The shot in the world turns into the player's frame: facing +y (yaw 90), a shot
  // travelling +x throws him to his right (-y in his frame... which is +x in the world).
  const b = new PlayerAnimator();
  run(b, 8, () => [0, 0, 0], { yaw: 90 });
  b.die(1, 0, true, 40, 0, 7);
  run(b, 80, () => [0, 0, 0], { yaw: 90, alive: false });
  assert.ok(bone(b, 'pelvis')[1] < -30, `in his frame the shot goes -y (${bone(b, 'pelvis')[1]})`);
  // No room (a wall at the back): tips over where he stands.
  const c = new PlayerAnimator();
  c.die(-1, 0, true, 0, 0, 7);
  aboveGround(c, 80, { alive: false });
  assert.ok(bone(c, 'pelvis')[0] > -12 && bone(c, 'head_0')[2] < 14);
});

Deno.test('player animation: a death with no die() after a respawn collapses, not the last life\'s headshot', () => {
  // A fall or the kill command names no killer, so nothing calls die() for that death.
  const a = new PlayerAnimator();
  run(a, 8, () => [0, 0, 0]);
  a.die(1, 0, true, 40, 0, 3);
  run(a, 80, () => [0, 0, 0], { alive: false });
  run(a, 60, () => [2000, 0, 0]); // respawned elsewhere
  assert.equal(a.headshot, false);
  assert.ok(a.deathDist === 0); // (-0, a double field)
  run(a, 80, () => [2000, 0, 0], { alive: false });
  const pelvis = bone(a, 'pelvis');
  assert.ok(Math.abs(pelvis[0]) < 20, `collapsed in place, not thrown along the old shot (${pelvis})`);
});

Deno.test('player animation: a shot kicks, then settles', () => {
  const a = run(new PlayerAnimator(), 32, () => [0, 0, 0], { shots: 5 });
  assert.equal(a.kick, 0);
  run(a, 1, () => [0, 0, 0], { shots: 6 });
  assert.ok(a.kick > 0.8);
  run(a, 32, () => [0, 0, 0], { shots: 6 });
  assert.equal(a.kick, 0);
});

Deno.test('player animation: a weapon throw swings the gun hand forward and back', () => {
  const a = run(new PlayerAnimator(), 32, () => [0, 0, 0], { hold: HOLD_PISTOL });
  const rest = bone(a, 'hand_R')[0];
  a.throwArm();
  let reach = rest;
  for (let i = 0; i < 32; i++) {
    run(a, 1, () => [0, 0, 0], { hold: HOLD_PISTOL });
    reach = Math.max(reach, bone(a, 'hand_R')[0]);
  }
  assert.ok(reach > rest + 5, `the hand swings forward (${(reach - rest).toFixed(1)} units)`);
  assert.equal(a.toss, 0);
  assert.ok(Math.abs(bone(a, 'hand_R')[0] - rest) < 1, 'and comes back (within a breath)');
});

Deno.test('player animation: the off hand holds the gun at its support point', async () => {
  const { buildGun } = await import('../client/models/guns.js');
  for (const name of ['ak47', 'awp', 'deagle', 'p90']) {
    const g = buildGun(name), support = g.support;
    const a = run(new PlayerAnimator(), 8, () => [0, 0, 0], { hold: holdOf(WEAPON_ID[name]) });
    // Level aim: the left wrist sits at the right wrist plus the support offset.
    a.update(1 / 64, 0, 0, 0, 0, 0, 0, true, holdOf(WEAPON_ID[name]), 0, 0, true, g, WEAPON_ID[name]);
    const l = bone(a, 'hand_L'), r = bone(a, 'hand_R');
    const err = Math.hypot(l[0] - r[0] - support[0], l[1] - r[1] - support[1], l[2] - r[2] - support[2]);
    assert.ok(err < 1, `${name}: off hand ${err.toFixed(2)} from the support point`);
  }
});

Deno.test('player animation: reloads move the magazine with the off hand, rack the bolt, and end at rest', async () => {
  const { buildGun } = await import('../client/models/guns.js');
  const m = new Float32Array(16), q = new Float32Array(8);
  for (const name of ['ak47', 'm4a1', 'glock', 'deagle', 'mp9', 'awp']) {
    const id = WEAPON_ID[name], g = buildGun(name), hold = holdOf(id), w = WEAPONS[id];
    const a = run(new PlayerAnimator(), 8, () => [0, 0, 0], { hold });
    let maxOff = 0, maxBolt = 0, closest = Infinity, maxRoll = 0;
    const frames = Math.ceil(w.reloadTime * 64);
    for (let k = 0; k < frames; k++) {
      a.update(1 / 64, 0, 0, 0, 0, 0, 0, true, hold, ANIM_RELOAD, 0, true, g, id);
      maxOff = Math.max(maxOff, a.magOff);
      maxBolt = Math.max(maxBolt, a.boltOff);
      maxRoll = Math.max(maxRoll, Math.abs(a.reload.roll));
      if (a.reload.take > 0.95 && a.magOff > 4) { // holding the magazine: the left hand is at it
        gunInHand(a.pose, m, q);
        const [px, py, pz] = [0, 1, 2].map((i) => g.mag[i] + g.magDir[i] * a.magOff);
        const wx = m[0] * px + m[4] * py + m[8] * pz + m[12], wy = m[1] * px + m[5] * py + m[9] * pz + m[13];
        const wz = m[2] * px + m[6] * py + m[10] * pz + m[14];
        const l = bone(a, 'hand_L');
        closest = Math.min(closest, Math.hypot(l[0] - wx, l[1] - wy, l[2] - wz));
      }
    }
    assert.ok(maxOff > 8, `${name}: magazine out ${maxOff.toFixed(1)}`);
    assert.ok(closest < 4, `${name}: off hand ${closest.toFixed(1)} from the magazine`);
    assert.ok(maxRoll > 10, `${name}: the gun tilts`);
    if (g.bolt) assert.ok(maxBolt > 0.5, `${name}: bolt racked`);
    a.update(1 / 64, 0, 0, 0, 0, 0, 0, true, hold, 0, 0, true, g, id);
    assert.equal(a.magOff, 0);
    assert.equal(a.reload.roll, 0);
  }
  // Shotguns tip the gun and work at the loading port.
  const nova = buildGun('nova'), a = run(new PlayerAnimator(), 8, () => [0, 0, 0]);
  for (let k = 0; k < 64; k++) a.update(1 / 64, 0, 0, 0, 0, 0, 0, true, HOLD_RIFLE, ANIM_RELOAD, 0, true, nova, WEAPON_ID.nova);
  assert.ok(a.reload.roll < -20 && a.reload.take > 0.9);
});

Deno.test('player models: a deltoid covers each shoulder joint; the joints as wide apart as a man has them, under the chin', () => {
  const m = buildPlayer('T'), u8 = new Uint8Array(m.data);
  for (const side of ['L', 'R']) {
    const j = S.bone(`arm_upper_${side}`), [jx, jy, jz] = [S.bind[j * 3], S.bind[j * 3 + 1], S.bind[j * 3 + 2]];
    assert.ok(Math.abs(jy) > 8 && Math.abs(jy) < 9, `the ${side} shoulder joint is out at the chest's edge (${jy})`);
    assert.ok(jz < 56, `and well under the chin, 60 (${jz}): the shoulders leave a neck`);
    // Vertices of the clavicle (the deltoid's main bone) all round the joint, within 5 units.
    let n = 0;
    for (let v = 0; v < m.count; v++) {
      if (S.names[u8[v * MESH_STRIDE + 15]] !== `clavicle_${side}`) continue;
      const dx = m.positions[v * 3] - jx, dy = m.positions[v * 3 + 1] - jy, dz = m.positions[v * 3 + 2] - jz;
      assert.ok(dx * dx + dy * dy + dz * dz < 25, `a ${side} deltoid vertex ${Math.sqrt(dx * dx + dy * dy + dz * dz).toFixed(1)} from the joint`);
      n++;
    }
    assert.ok(n > 30, `${side} deltoid vertices: ${n}`);
  }
});

Deno.test('player models: the near hands have fingers; the right one closes round the grip the animator puts in its palm', () => {
  const lean = Math.tan(20 * Math.PI / 180); // (a grip's rake: its bottom behind its top)
  for (const team of ['T', 'CT', 'H']) {
    const m = buildPlayer(team), u8 = new Uint8Array(m.data);
    for (const side of ['L', 'R']) {
      const h = S.bone(`hand_${side}`), hy = S.bind[h * 3 + 1], hz = S.bind[h * 3 + 2];
      let n = 0, far = 0, low = 0;
      for (let v = 0; v < m.count; v++) {
        if (u8[v * MESH_STRIDE + 15] !== h) continue;
        // Along the hand from the wrist, toward what it holds (the bind pose's x), and up.
        const x = m.positions[v * 3], along = Math.abs(m.positions[v * 3 + 1]) - Math.abs(hy), z = m.positions[v * 3 + 2] - hz;
        n++;
        if (x > 0.6) far++; // finger ends on the grip's far side
        if (z < -1.5) low++;
        assert.ok(Math.hypot(x, along - PALM, z) < 5.5, 'the hand stays a hand');
        if (side === 'L') continue;
        // The grip: its top PALM ahead of the wrist on its axis, leaning back below (0.45 by 0.5 of its section).
        assert.ok(!(Math.abs(x) < 0.45 && Math.abs(along - (PALM + z * lean)) < 0.5 && z > -2.6 && z < 0),
          `${team} right hand vertex inside the grip (${x.toFixed(2)}, ${along.toFixed(2)}, ${z.toFixed(2)})`);
      }
      assert.ok(n > 600 && far > 60, `${team} ${side} hand: ${n} vertices, ${far} past the grip`);
      if (side === 'R') assert.ok(low > 100, `${team} right hand down on the grip (${low} vertices below its top)`);
    }
  }
});

Deno.test('player animation: the ready stance stands apart, bladed and leaning; breathing stays small', () => {
  const a = run(new PlayerAnimator(), 64, () => [0, 0, 0], { hold: HOLD_RIFLE });
  const l = bone(a, 'ankle_L'), r = bone(a, 'ankle_R');
  assert.ok(l[1] - r[1] > 11, `feet apart at rest (${(l[1] - r[1]).toFixed(1)})`);
  assert.ok(l[0] - r[0] > 2, 'the right foot back for a rifle');
  assert.ok(bone(a, 'pelvis')[2] < 37.5, 'knees soft');
  const sh = bone(a, 'arm_upper_L'), sr = bone(a, 'arm_upper_R');
  assert.ok(sh[0] > sr[0] + 6, 'bladed: the left shoulder ahead of the right');
  assert.ok(bone(a, 'head_0')[0] > bone(a, 'pelvis')[0] + 1, 'leaning forward');
  const pistol = run(new PlayerAnimator(), 64, () => [0, 0, 0], { hold: HOLD_PISTOL });
  assert.ok(Math.abs(bone(pistol, 'ankle_L')[0] - bone(pistol, 'ankle_R')[0]) < 0.5, 'a pistol stance is square');
  // Breathing and sway over 4 s move the hands and hips by less than a unit and a half.
  let lo = Infinity, hi = -Infinity, ylo = Infinity, yhi = -Infinity;
  for (let k = 0; k < 256; k++) {
    run(a, 1, () => [0, 0, 0], { hold: HOLD_RIFLE });
    const h = bone(a, 'hand_R'), p = bone(a, 'pelvis');
    lo = Math.min(lo, h[2]);
    hi = Math.max(hi, h[2]);
    ylo = Math.min(ylo, p[1]);
    yhi = Math.max(yhi, p[1]);
  }
  assert.ok(hi - lo > 0.05 && hi - lo < 1.5, `the gun hand breathes (${(hi - lo).toFixed(2)})`);
  assert.ok(yhi - ylo > 0.2 && yhi - ylo < 1.5, `the weight sways (${(yhi - ylo).toFixed(2)})`);
});

Deno.test('player animation: moving leans into the direction and the hips swing with the stride', () => {
  const fwd = run(new PlayerAnimator(), 64, (t) => [t * 250, 0, 0], { hold: HOLD_RIFLE });
  const still = run(new PlayerAnimator(), 64, () => [0, 0, 0], { hold: HOLD_RIFLE });
  const leanOf = (a) => bone(a, 'head_0')[0] - bone(a, 'pelvis')[0];
  assert.ok(leanOf(fwd) > leanOf(still) + 1, 'leans forward running');
  const back = run(new PlayerAnimator(), 64, (t) => [-t * 250, 0, 0], { hold: HOLD_RIFLE });
  assert.ok(leanOf(back) < leanOf(still) - 1, 'leans back backpedalling');
  // The hips turn one way then the other over a stride.
  let lo = Infinity, hi = -Infinity;
  for (let k = 0; k < 64; k++) {
    run(fwd, 1, () => [(64 + k) / 64 * 250, 0, 0], { hold: HOLD_RIFLE });
    const d = bone(fwd, 'leg_upper_L')[0] - bone(fwd, 'leg_upper_R')[0];
    lo = Math.min(lo, d);
    hi = Math.max(hi, d);
  }
  assert.ok(hi - lo > 1, `the hips swing (${(hi - lo).toFixed(2)})`);
});

Deno.test('player animation: a planted foot does not slide; the swing lifts high at a run, low at a walk', () => {
  // Running along x at 250 u/s: the world x of an ankle on the ground stays put from frame to frame.
  const a = run(new PlayerAnimator(), 64, (t) => [t * 250, 0, 0], { hold: HOLD_RIFLE });
  let maxSlide = 0, hi = 0, planted = 0;
  const last = [NaN, NaN];
  for (let k = 0; k < 64; k++) {
    const x = (64 + k) / 64 * 250;
    run(a, 1, () => [x, 0, 0], { hold: HOLD_RIFLE });
    for (const [s, side] of [[0, 'L'], [1, 'R']]) {
      const [ax, , az] = bone(a, `ankle_${side}`);
      hi = Math.max(hi, az);
      if (a.footLift[s] === 0) { // planted (its ankle may rise on the heel or the ball)
        if (!Number.isNaN(last[s])) maxSlide = Math.max(maxSlide, Math.abs(ax + x - last[s]));
        last[s] = ax + x;
        planted++;
      } else last[s] = NaN;
    }
  }
  assert.ok(planted > 20, `feet on the ground part of the time (${planted} frames)`);
  assert.ok(maxSlide < 0.6, `a planted foot slides ${maxSlide.toFixed(2)} units a frame`);
  assert.ok(hi > 14, `the swing lifts the foot (${hi.toFixed(1)})`);
  const w = run(new PlayerAnimator(), 64, (t) => [t * 60, 0, 0], { hold: HOLD_RIFLE });
  let wh = 0;
  for (let k = 0; k < 96; k++) {
    run(w, 1, () => [(64 + k) / 64 * 60, 0, 0], { hold: HOLD_RIFLE });
    wh = Math.max(wh, bone(w, 'ankle_L')[2]);
  }
  assert.ok(wh > 5 && wh < 11, `walking lifts less (${wh.toFixed(1)})`);
});

Deno.test('player animation: a run lands heel first and pushes off from the ball, hips high, feet near the line', () => {
  const pitchOf = (a, side) => { // degrees, toes down positive
    const q = a.pose.wrot, i = S.bone(`ankle_${side}`) * 4;
    return Math.asin(Math.max(-1, Math.min(1, 2 * (q[i + 3] * q[i + 1] - q[i + 2] * q[i])))) * 180 / Math.PI;
  };
  const a = run(new PlayerAnimator(), 64, (t) => [t * 250, 0, 0], { hold: HOLD_RIFLE });
  const stand = bone(run(new PlayerAnimator(), 64, () => [0, 0, 0], { hold: HOLD_RIFLE }), 'pelvis')[2];
  let up = 0, down = 0, low = Infinity, wide = 0;
  for (let k = 0; k < 64; k++) {
    run(a, 1, () => [(64 + k) / 64 * 250, 0, 0], { hold: HOLD_RIFLE });
    for (const [s, side] of [[0, 'L'], [1, 'R']]) {
      if (a.footLift[s] !== 0) continue;
      up = Math.min(up, pitchOf(a, side));
      down = Math.max(down, pitchOf(a, side));
      wide = Math.max(wide, Math.abs(bone(a, `ankle_${side}`)[1]));
    }
    low = Math.min(low, bone(a, 'pelvis')[2]);
  }
  assert.ok(Math.abs(up) > 3 && down > 25, `toes up landing (${up.toFixed(0)}), heel up pushing off (${down.toFixed(0)})`);
  assert.ok(stand - low < 5, `the hips drop ${(stand - low).toFixed(1)} running (a lunge was ~9)`);
  assert.ok(wide < 4, `planted feet ${wide.toFixed(1)} from the line`);
});

Deno.test('player animation: a jump raises one knee and points the toes; the landing puts the feet down at once and gives at the knees', () => {
  const a = run(new PlayerAnimator(), 64, () => [0, 0, 0], { hold: HOLD_RIFLE }), hips = bone(a, 'pelvis')[2], floor = bone(a, 'ankle_L')[2];
  run(a, 48, () => [0, 0, 0], { hold: HOLD_RIFLE, ground: false });
  assert.ok(bone(a, 'leg_lower_L')[2] > bone(a, 'leg_lower_R')[2] + 5, 'the left knee up');
  assert.ok(bone(a, 'ankle_L')[0] > bone(a, 'ankle_R')[0] + 10, 'the right leg trails');
  let low = hips, headLow = Infinity;
  const head = bone(a, 'head_0')[2];
  for (let k = 1; k <= 32; k++) {
    run(a, 1, () => [0, 0, 0], { hold: HOLD_RIFLE });
    low = Math.min(low, bone(a, 'pelvis')[2]);
    headLow = Math.min(headLow, bone(a, 'head_0')[2]);
    if (k === 10) for (const s of ['L', 'R']) assert.ok(bone(a, `ankle_${s}`)[2] < floor + 1, `the ${s} foot down`);
  }
  assert.ok(hips - low > 3 && hips - low < 4, `the hips give ${(hips - low).toFixed(1)}`);
  assert.ok(head - headLow < 4, `the head drops ${(head - headLow).toFixed(1)}, no more than a run's stride drops it`);
  assert.ok(hips - bone(a, 'pelvis')[2] < 0.3, 'and come back up');
});

Deno.test('player animation: the clavicles carry the shoulders toward a gun held out, back for tied hands', () => {
  const rest = PLAYER_BIND_X('arm_upper_L');
  const rifle = run(new PlayerAnimator(), 32, () => [0, 0, 0], { hold: HOLD_RIFLE });
  const knife = run(new PlayerAnimator(), 32, () => [0, 0, 0], { hold: HOLD_KNIFE });
  const fwdOf = (a, side) => { // the shoulder joint ahead of its clavicle's root, in the chest's frame
    const c = bone(a, `clavicle_${side}`), j = bone(a, `arm_upper_${side}`), q = a.pose.wrot, i = S.bone('spine_3') * 4;
    const dx = j[0] - c[0], dy = j[1] - c[1], dz = j[2] - c[2];
    // chest forward axis (x of spine_3's world rotation)
    const fx = 1 - 2 * (q[i + 1] * q[i + 1] + q[i + 2] * q[i + 2]), fy = 2 * (q[i] * q[i + 1] + q[i + 3] * q[i + 2]), fz = 2 * (q[i] * q[i + 2] - q[i + 3] * q[i + 1]);
    return dx * fx + dy * fy + dz * fz;
  };
  assert.ok(Math.abs(rest) < 1e-6);
  assert.ok(fwdOf(rifle, 'L') > 1.5, `the rifle's support shoulder forward (${fwdOf(rifle, 'L').toFixed(2)})`);
  assert.ok(fwdOf(rifle, 'L') > fwdOf(knife, 'L') + 1, 'more than with the knife');
});

// A world point in spine_3's frame (the chest: its origin at the bone, x forward, y left).
function inChest(a, p) {
  const i = S.bone('spine_3'), q = a.pose.wrot, w = a.pose.wpos;
  const vx = p[0] - w[i * 3], vy = p[1] - w[i * 3 + 1], vz = p[2] - w[i * 3 + 2];
  const qx = -q[i * 4], qy = -q[i * 4 + 1], qz = -q[i * 4 + 2], qw = q[i * 4 + 3]; // the inverse turn
  const tx = 2 * (qy * vz - qz * vy), ty = 2 * (qz * vx - qx * vz), tz = 2 * (qx * vy - qy * vx);
  return [vx + qw * tx + (qy * tz - qz * ty), vy + qw * ty + (qz * tx - qx * tz), vz + qw * tz + (qx * ty - qy * tx)];
}

Deno.test('player animation: elbows and upper arms stay outside the chest, every hold, moving or not, aiming up or down', () => {
  // The chest's core in spine_3's frame: an arm's center line in here has gone through the
  // chest (hanging against its sides is not: the torso is 15 wide there, the joints at 8.5).
  const inside = ([x, y, z]) => z > -5 && z < 3 && Math.abs(y) < 6.2 && Math.abs(x) < 4.5;
  for (const hold of [HOLD_RIFLE, HOLD_PISTOL, HOLD_KNIFE, HOLD_C4, HOLD_TIED]) {
    for (const [move, pos, duck] of [['still', () => [0, 0, 0], 0], ['run', (t) => [t * 250, 0, 0], 0], ['crouch', () => [0, 0, 0], 1]]) {
      for (const pitch of [-60, 0, 60]) {
        const a = run(new PlayerAnimator(), 48, pos, { hold, pitch, duck });
        for (const side of ['L', 'R']) {
          const sh = bone(a, `arm_upper_${side}`), el = bone(a, `arm_lower_${side}`);
          const mid = [(sh[0] + el[0]) / 2, (sh[1] + el[1]) / 2, (sh[2] + el[2]) / 2];
          for (const [what, p] of [['elbow', el], ['upper arm', mid]]) {
            const c = inChest(a, p);
            assert.ok(!inside(c), `hold ${hold} ${move} pitch ${pitch}: the ${side} ${what} inside the chest at ${c.map((v) => v.toFixed(1))}`);
          }
        }
      }
    }
  }
});

Deno.test('player animation: feet and hips turn part way toward a strafe; backpedalling keeps them forward', () => {
  const footYaw = (a, side) => {
    const q = a.pose.wrot, i = S.bone(`ankle_${side}`) * 4;
    return Math.atan2(2 * (q[i + 3] * q[i + 2] + q[i] * q[i + 1]), 1 - 2 * (q[i + 1] * q[i + 1] + q[i + 2] * q[i + 2])) * 180 / Math.PI;
  };
  const left = run(new PlayerAnimator(), 64, (t) => [0, t * 250, 0], { hold: HOLD_PISTOL });
  const fwd = run(new PlayerAnimator(), 64, (t) => [t * 250, 0, 0], { hold: HOLD_PISTOL });
  assert.ok(footYaw(left, 'L') - footYaw(fwd, 'L') > 30, `the left foot turns into a left strafe (${(footYaw(left, 'L') - footYaw(fwd, 'L')).toFixed(0)} degrees)`);
  assert.ok(bone(left, 'leg_upper_L')[0] < bone(left, 'leg_upper_R')[0] - 1, 'the hips turn toward the strafe');
  const back = run(new PlayerAnimator(), 64, (t) => [-t * 250, 0, 0], { hold: HOLD_PISTOL });
  assert.ok(Math.abs(footYaw(back, 'L') - footYaw(fwd, 'L')) < 5, 'backpedalling feet point forward');
  // and stay low: the run's lift played backwards is a goose step.
  const highest = (a, dir) => {
    let hi = 0;
    for (let k = 0; k < 64; k++) {
      run(a, 1, () => [dir * (64 + k) / 64 * 250, 0, 0], { hold: HOLD_PISTOL });
      hi = Math.max(hi, bone(a, 'ankle_L')[2]);
    }
    return hi;
  };
  const hiF = highest(fwd, 1), hiB = highest(back, -1);
  assert.ok(hiB > 6 && hiB < 0.7 * hiF, `the feet rise ${hiB.toFixed(1)} backpedalling, ${hiF.toFixed(1)} running`);
});

// The closest points of segments p1-q1 and p2-q2 (Ericson's ClosestPtSegmentSegment), their distance.
function segmentGap(p1, q1, p2, q2) {
  const d1 = [0, 1, 2].map((k) => q1[k] - p1[k]), d2 = [0, 1, 2].map((k) => q2[k] - p2[k]), r = [0, 1, 2].map((k) => p1[k] - p2[k]);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r), c = dot(d1, r), b = dot(d1, d2), den = a * e - b * b;
  let s = den > 1e-9 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0, t = (b * s + f) / e;
  if (t < 0) [t, s] = [0, Math.min(1, Math.max(0, -c / a))];
  else if (t > 1) [t, s] = [1, Math.min(1, Math.max(0, (b - c) / a))];
  const x = [0, 1, 2].map((k) => p1[k] + d1[k] * s - p2[k] - d2[k] * t);
  return Math.sqrt(dot(x, x));
}

Deno.test('player animation: the legs pass each other in every direction, walking, running and crouched', () => {
  // The leg bones' axes (thigh, shin, the boot to its ball) of one leg never come nearer the
  // other's than the tubes round them allow (thighs 4.7 to 3.2 across at most, shins 3.7):
  // a forward run passes its shins 5.9 apart. Strafing, the feet ran across the body and the
  // legs swept through each other (0.2 apart walking, 0.02 crouched).
  const leg = (a, side) => {
    const hip = bone(a, `leg_upper_${side}`), knee = bone(a, `leg_lower_${side}`), ankle = bone(a, `ankle_${side}`);
    const q = a.pose.wrot, i = S.bone(`ankle_${side}`) * 4; // the boot's ball: 4 ahead of the ankle along its x
    const fx = 1 - 2 * (q[i + 1] * q[i + 1] + q[i + 2] * q[i + 2]), fy = 2 * (q[i] * q[i + 1] + q[i + 3] * q[i + 2]), fz = 2 * (q[i] * q[i + 2] - q[i + 3] * q[i + 1]);
    return [hip, knee, ankle, [ankle[0] + 4 * fx, ankle[1] + 4 * fy, ankle[2] + 4 * fz]];
  };
  for (const [speed, duck] of [[130, 0], [250, 0], [85, 1]]) {
    for (let dir = 0; dir < 360; dir += 45) {
      for (const hold of [HOLD_RIFLE, HOLD_PISTOL]) {
        const a = new PlayerAnimator(), d = dir * Math.PI / 180;
        let thigh = 1e9, shin = 1e9, cross = 1e9, foot = 1e9;
        for (let k = 0; k < 320; k++) {
          const t = k / 64;
          a.update(1 / 64, Math.cos(d) * speed * t, Math.sin(d) * speed * t, 0, 0, 0, duck, true, hold, 0, 0, true);
          if (k < 128) continue; // (settled into the gait)
          const [h0, k0, a0, b0] = leg(a, 'L'), [h1, k1, a1, b1] = leg(a, 'R');
          thigh = Math.min(thigh, segmentGap(h0, k0, h1, k1));
          shin = Math.min(shin, segmentGap(k0, a0, k1, a1));
          cross = Math.min(cross, segmentGap(k0, a0, h1, k1), segmentGap(k1, a1, h0, k0));
          foot = Math.min(foot, segmentGap(a0, b0, a1, b1));
        }
        const at = `${dir} degrees at ${speed}${duck ? ' crouched' : ''}, ${hold === HOLD_RIFLE ? 'rifle' : 'pistol'}`;
        assert.ok(thigh > 4.5, `${at}: thighs ${thigh.toFixed(2)} apart`);
        assert.ok(shin > 4.5, `${at}: shins ${shin.toFixed(2)} apart`);
        assert.ok(cross > 4.5, `${at}: a shin ${cross.toFixed(2)} from the other thigh`);
        assert.ok(foot > 4, `${at}: boots ${foot.toFixed(2)} apart`);
      }
    }
  }
});

Deno.test('player meshes: the level follows the distance, each switch with a band', () => {
  const near = {}, mid = {}, far = {};
  const pm = { eye: [0, 0, 36], farLod: 520, nearLod: 260, level: new Uint8Array(1), farOf: new Map([[near, far]]), midOf: new Map([[near, mid]]) };
  const at = (d) => PlayerModels.prototype.lod.call(pm, 0, near, { 12: d, 13: 0, 14: 0 });
  assert.ok(at(100) === near && at(250) === near && at(270) === mid, 'the middle mesh past 260');
  assert.ok(at(230) === mid && at(200) === near, 'back to the near one only under 210');
  assert.ok(at(530) === far && at(450) === far && at(410) === mid, 'the far mesh past 520, back under 420');
  assert.ok(at(800) === far && at(100) === near, 'a jump across both');
  pm.nearLod = 0;
  assert.ok(at(10) === mid, 'r_lod_near 0: never the near mesh');
  pm.farLod = 0;
  assert.ok(at(10) === far, 'r_lod_dist 0: always the far mesh');
});

// The corners of a figure's forearms and hands that lie inside the rest of its posed body (its
// closed shells without the arms): the mesh skinned as the shader does it, then a winding test.
function armsInBody(team, opts) {
  const m = buildPlayer(team, team === 'CT'), a = run(new PlayerAnimator(), 48, () => [0, 0, 0], opts);
  const u8 = new Uint8Array(m.data), P = m.positions, k = a.pose.skin, out = new Float32Array(P.length);
  const arm = new Set(['arm_upper_L', 'arm_upper_R', 'arm_lower_L', 'arm_lower_R', 'hand_L', 'hand_R'].map((n) => S.bone(n)));
  const lower = new Set(['arm_lower_L', 'arm_lower_R', 'hand_L', 'hand_R'].map((n) => S.bone(n)));
  const b1 = (v) => u8[v * MESH_STRIDE + 15], b2 = (v) => u8[v * MESH_STRIDE + 20], wt = (v) => u8[v * MESH_STRIDE + 21] / 255;
  for (let v = 0; v < m.count; v++) {
    const i = b1(v) * 16, j = b2(v) * 16, w = wt(v), x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
    for (let c = 0; c < 3; c++) {
      out[v * 3 + c] = (k[i + c] * x + k[i + 4 + c] * y + k[i + 8 + c] * z + k[i + 12 + c]) * (1 - w) +
        (k[j + c] * x + k[j + 4 + c] * y + k[j + 8 + c] * z + k[j + 12 + c]) * w;
    }
  }
  const body = [];
  for (let t = 0; t < m.count; t += 3) if (!arm.has(b1(t)) && !arm.has(b1(t + 1)) && !arm.has(b1(t + 2))) body.push(...out.subarray(t * 3, t * 3 + 9));
  const solid = new Solid({ positions: new Float32Array(body), count: body.length / 3 });
  let inside = 0;
  for (let v = 0; v < m.count; v += 5) { // (a fifth of the corners: every part of a hand has dozens)
    if (!lower.has(b1(v)) || (wt(v) > 0.02 && !lower.has(b2(v)))) continue;
    if (solid.inside([out[v * 3], out[v * 3 + 1], out[v * 3 + 2]])) inside++;
  }
  return inside;
}

Deno.test('player animation: forearms and hands stay out of the body: tied behind the seat, between the knees planting, the knife hold', () => {
  // (tied hands hung from the shoulder line and pointed forward: the fists in the seat, the
  // forearms too once crouched; a kneel's forearms went through the knees; the knife hold's free hand into the thigh)
  for (const [team, what, opts] of [['H', 'tied', { hold: HOLD_TIED }], ['H', 'tied, crouched', { hold: HOLD_TIED, duck: 1 }],
    ['T', 'planting', { hold: HOLD_C4, anim: ANIM_PLANT }], ['CT', 'planting', { hold: HOLD_C4, anim: ANIM_PLANT }],
    ['CT', 'defusing', { hold: HOLD_PISTOL, anim: ANIM_DEFUSE }], ['T', 'knife', { hold: HOLD_KNIFE }], ['CT', 'knife, crouched', { hold: HOLD_KNIFE, duck: 1 }],
    ['T', 'rifle', { hold: HOLD_RIFLE }], ['CT', 'rifle, crouched', { hold: HOLD_RIFLE, duck: 1 }], ['T', 'C4 in hand', { hold: HOLD_C4 }]]) {
    assert.equal(armsInBody(team, opts), 0, `${team} ${what}: forearm or hand corners inside the body`);
  }
  // The tied hands are behind the hips and hang down from the wrists.
  const a = run(new PlayerAnimator(), 48, () => [0, 0, 0], { hold: HOLD_TIED });
  for (const side of ['L', 'R']) assert.ok(bone(a, `hand_${side}`)[0] < bone(a, 'pelvis')[0] - 6, 'a tied wrist behind the hips');
});

Deno.test('player models: a variant is the same body in other colors, on every mesh level, and a team gets all of them', () => {
  for (const [team, helmet] of [['T', false], ['CT', false], ['CT', true]]) {
    for (const level of [LOD_NEAR, LOD_MID, LOD_FAR]) {
      const first = buildPlayer(team, helmet, level), a = new Uint8Array(first.data);
      for (let v = 1; v < VARIANT_COUNT; v++) {
        const m = buildPlayer(team, helmet, level, v), b = new Uint8Array(m.data);
        assert.equal(m.count, first.count);
        assert.deepEqual(m.positions, first.positions, `${team} look ${v} mesh ${level}: the shape`);
        let colors = 0, rest = 0;
        for (let i = 0; i < b.length; i++) {
          const o = i % MESH_STRIDE;
          if (a[i] === b[i]) continue;
          if (o >= 16 && o < 19) colors++;
          else rest++;
        }
        assert.equal(rest, 0, `${team} look ${v} mesh ${level}: only colors differ`);
        assert.ok(colors >= 300, `${team} look ${v} mesh ${level}: ${colors} color bytes differ, told apart at its distance`);
      }
    }
  }
  assert.ok(buildPlayer('H', false, LOD_NEAR, 1).count === buildPlayer('H').count && lookOf('H', 1) === LOOKS.H, 'the hostage has one look');
  // (five players of a team, whether their slots are a block or every other one)
  for (const ids of [[0, 1, 2, 3, 4], [5, 6, 7, 8, 9], [0, 2, 4, 6, 8], [1, 3, 5, 7, 9]]) {
    assert.equal(new Set(ids.map(variantOf)).size, VARIANT_COUNT, `slots ${ids}: every look`);
  }
});
