// Player models on the player skeleton (client/anim/skeleton.js), built in the bind
// T-pose, in comic form: a torso, arms and legs swept as single smooth tubes whose
// vertices blend between two bones (the spine bends, elbows and knees fold without
// seams), rounded heads with eyes, clothes in a few flat colors.
// The heights follow the hit boxes (shared/hitgroups.js): head 59..69, chest 41..59, stomach
// 31..42, legs 0..31. The body has a man's widths, so it is narrower than the chest's box (22
// wide: the body 15, 21.6 across the shoulders, whose tops are at 57.4) and the neck narrower
// than the head's (9 wide from 59 up: the neck 4.7). Kit stays inside the boxes (a test keeps
// trunk and leg parts within 0.3 of one): the CT's plates and pouches fill the chest box's
// depth (14), his headset's cups reach 0.37 past the head box's sides, as helmets do over its
// top. The gun in hand is drawn separately (client/models/guns.js).

import { MeshBuilder, FINISH, finish, shade, sweepRing } from '../gl/meshkit.js';
import { PLAYER_SKELETON as S } from '../anim/skeleton.js';
import { fingerJoints, segment } from './handshape.js';

// How a weapon is held (client/anim/playeranim.js).
export const HOLD_RIFLE = 0;
export const HOLD_PISTOL = 1;
export const HOLD_KNIFE = 2;
export const HOLD_C4 = 3;
export const HOLD_TIED = 4; // hostages: hands tied behind the back

const SKIN = [0.78, 0.6, 0.47];
const BLACK = [0.1, 0.1, 0.11];
const EYE = [0.08, 0.07, 0.07];
const EYE_WHITE = [0.93, 0.91, 0.86];
const BROW = [0.13, 0.1, 0.08];
const LIPS = [0.5, 0.29, 0.25];

// Phoenix (the concept's T), an irregular fighter's kit (real-world gear, no group's insignia):
// a red patterned shemagh over the head and face, wrapped round the neck with a corner on the
// chest, an olive field jacket under a canvas chest rig for rifle magazines (chestRig()), tan
// cargo trousers, a red shoulder patch.
const T_LOOK = {
  head: finish([0.56, 0.2, 0.14], FINISH.PATTERN), jacket: [0.37, 0.39, 0.25], shirt: [0.37, 0.39, 0.25],
  vest: [0.24, 0.23, 0.15], pants: [0.6, 0.52, 0.37], gloves: [0.16, 0.13, 0.11], boots: [0.25, 0.18, 0.12],
  belt: [0.2, 0.16, 0.12], patch: [0.72, 0.16, 0.1], toggle: [0.5, 0.36, 0.2],
};
// The CT, a police tactical unit's kit (real-world gear, no unit's insignia): a blue combat
// shirt (its body a darker knit than the sleeves) and trousers, a grey plate carrier (rigid
// plates front and back, a cummerbund, shoulder straps, magazine pouches, a radio), a belt with
// pouches and a drop-leg holster, knee and elbow pads, a navy balaclava, black goggles and a
// headset; a high-cut helmet over them only with ANIM_HELMET, else a watch cap.
// (client/models/arms.js takes jacket and gloves for the first-person sleeves.)
// Told apart by hue and value: a blue uniform, a grey kit, dark gloves, boots and holster, the black
// guns darkest (all near black, he was one dark mass and no shade showed on him). The odd third decimals
// keep every part's ink id apart: two parts that share one have no line between them.
const CT_LOOK = {
  head: [0.204, 0.216, 0.275], jacket: [0.267, 0.341, 0.471], shirt: [0.267, 0.341, 0.471], pants: [0.24, 0.3, 0.424],
  gloves: [0.173, 0.176, 0.188], boots: [0.161, 0.161, 0.2], belt: [0.157, 0.153, 0.165], vest: [0.286, 0.31, 0.337],
  pads: [0.275, 0.286, 0.333], helmet: [0.255, 0.302, 0.31], cap: [0.157, 0.145, 0.145], torso: [0.192, 0.243, 0.353],
  pouch: [0.361, 0.384, 0.404], holster: [0.122, 0.137, 0.137], cups: [0.165, 0.196, 0.165], rail: [0.118, 0.102, 0.137],
  lens: finish([0.42, 0.6, 0.74], FINISH.METAL), mags: finish([0.24, 0.24, 0.26], FINISH.METAL),
};
// Hostage: a civilian in a light blue shirt and grey trousers, bare-headed.
const H_LOOK = {
  head: SKIN, jacket: [0.56, 0.64, 0.74], shirt: [0.56, 0.64, 0.74], pants: [0.3, 0.3, 0.33], gloves: SKIN,
  boots: [0.22, 0.16, 0.11], belt: [0.18, 0.13, 0.09], cap: [0.22, 0.16, 0.1],
};
export const LOOKS = { T: T_LOOK, CT: CT_LOOK, H: H_LOOK };
// Variants (2026-12-04): a team's players are not one man five times. Each team has
// VARIANT_COUNT looks, the first the one above, the others the same kit in other colors of
// real-world gear, so the shapes, bones and hit boxes are one set and a variant is told apart
// at any distance and on every mesh level: the T in a brown jacket over olive trousers, or a
// sand jacket over dark brown ones, each with his own skin (the eye slit, the fingers); the CT
// with his carrier, pouches, pads and helmet in ranger green, or with coyote gloves and boots
// and a lighter shirt. The T's red wrap and the CT's blue stay: a team reads by them.
// variantOf(id) gives a player's by his slot (client-side: nothing is sent); the first-person
// arms take the same look (client/models/arms.js).
const VARIANTS = {
  T: [null, { jacket: [0.37, 0.28, 0.2], shirt: [0.37, 0.28, 0.2], pants: [0.38, 0.4, 0.29], skin: [0.62, 0.45, 0.33] },
    { jacket: [0.56, 0.49, 0.36], shirt: [0.56, 0.49, 0.36], pants: [0.34, 0.28, 0.23], skin: [0.45, 0.31, 0.23] }],
  CT: [null, { vest: [0.267, 0.286, 0.263], pads: [0.243, 0.263, 0.216], pouch: [0.322, 0.38, 0.302], helmet: [0.255, 0.286, 0.251], cups: [0.216, 0.251, 0.227] },
    { gloves: [0.447, 0.384, 0.29], boots: [0.361, 0.286, 0.224], jacket: [0.333, 0.439, 0.541], shirt: [0.333, 0.439, 0.541] }],
};
export const VARIANT_COUNT = 3;
export const variantOf = (id) => id % VARIANT_COUNT;
export const lookOf = (team, variant = 0) => {
  const L = LOOKS[team] || T_LOOK, v = VARIANTS[team] && VARIANTS[team][variant];
  return v ? { ...L, ...v } : L;
};
export { SKIN };

const B = (name) => S.bone(name);
const bind = (name) => {
  const i = S.bone(name);
  return [S.bind[i * 3], S.bind[i * 3 + 1], S.bind[i * 3 + 2]];
};

// Skinning along one coordinate: stops [[coordinate, bone], ...] in increasing order; a
// vertex blends linearly between the two stops around it.
function chain(axis, stops, abs = false) {
  const bones = stops.map(([, n]) => B(n));
  return (q) => {
    const c = abs ? Math.abs(q[axis]) : q[axis];
    if (c <= stops[0][0]) return [bones[0], bones[0], 0];
    for (let i = 0; i + 1 < stops.length; i++) {
      if (c <= stops[i + 1][0]) return [bones[i], bones[i + 1], (c - stops[i][0]) / (stops[i + 1][0] - stops[i][0])];
    }
    return [bones.at(-1), bones.at(-1), 0];
  };
}
const TORSO_SPINE = chain(2, [[36, 'pelvis'], [40, 'spine_0'], [44.5, 'spine_1'], [49, 'spine_2'], [53.5, 'spine_3'],
  [59.5, 'neck_0']]);
// The arm's joints in the bind pose: the shoulder (SY out, SZ up), the elbow and the wrist. The
// skinning below and the mesh are placed from them, so they follow the skeleton.
const [, SY, SZ] = bind('arm_upper_L'), [, EY] = bind('arm_lower_L'), [, HY] = bind('hand_L');
// The torso up the spine, and its shoulder shelf (from 3.75 inside the joints out, over the
// chest) partly on the clavicles, so the top of the shoulder goes with an arm reaching forward.
const TORSO = (q) => {
  const ay = Math.abs(q[1]), w = 0.5 * Math.min(1, Math.max(0, (ay - (SY - 3.75)) / 4)) * Math.min(1, Math.max(0, (q[2] - (SZ - 4)) / 3));
  return w > 0 ? [B('spine_3'), B(q[1] > 0 ? 'clavicle_L' : 'clavicle_R'), w] : TORSO_SPINE(q);
};
// The arm all the upper arm's from just inside its joint: a root blended onto the clavicle
// past the joint stayed behind when the arm hung down and folded into a corner.
const ARM = chain(1, [[SY - 6.25, 'spine_3'], [SY - 2.75, 'clavicle_L'], [SY - 0.55, 'arm_upper_L'], [EY - 2, 'arm_upper_L'],
  [EY + 2, 'arm_lower_L'], [HY - 1.5, 'arm_lower_L'], [HY + 0.5, 'hand_L']], true);
// The deltoid: a cap over the shoulder joint that runs down the upper arm to where the muscle
// ends: its inner end stays with the clavicle (all the arm's, it stood up as a spike when the
// arm hung or went back), over the joint it is more the arm's than the clavicle's (so the
// arm's root stays covered however the arm swings) and all the arm's further down it.
const DELTOID = (q) => {
  const d = Math.abs(q[1]) - SY;
  return [B('clavicle_L'), B('arm_upper_L'), d < 0 ? Math.max(0.15, 0.6 + d * 0.19) : Math.min(1, 0.6 + d * 0.4 / 3.5)];
};
const TAIL = chain(2, [[58.5, 'spine_3'], [63.5, 'head_0']]);
const LEG = chain(2, [[2.5, 'ankle_L'], [5.5, 'leg_lower_L'], [18, 'leg_lower_L'], [22, 'leg_upper_L'],
  [33, 'leg_upper_L'], [38, 'pelvis']]);

// The left arm's and leg's tubes (MeshBuilder.sweep's sections; the leg's sides are counted
// from its outside round by the front, the arm's from its back, the elbow's outside, over the top): the seams and folds on them are laid on their corners.
const ARM_TUBE = [{ at: [0, SY, SZ], a: 2.5, b: 2.2 }, // (its round end centered on the joint: a ball in any turn)
  { at: [0.2, SY + 5.5, SZ], a: 2.55, b: 2.3 },
  { at: [0.1, SY + 9.5, SZ], a: 2.15, b: 2.05 }, { at: [0, EY, SZ], a: 1.95, b: 2.0 }, { at: [0, EY + 2.8, SZ], a: 2.1, b: 2.25 },
  { at: [0, EY + 6.5, SZ], a: 1.8, b: 1.8 }, { at: [0, HY - 2.2, SZ], a: 1.5, b: 1.4 }];
const [, LY] = bind('leg_upper_L'), LEG_UP = [1, 0, 0];
export const MARK = 0.7; // a ridge's shade of its cloth
const LEG_TUBE = [{ at: [0, LY, 37.5], a: 4.3, b: 4.6 }, { at: [0.2, LY + 0.1, 31], a: 4.0, b: 4.3 },
  { at: [0.25, LY, 25], a: 3.4, b: 3.6 }, { at: [0.35, LY, 20], a: 2.85, b: 3.0 }, { at: [-0.25, LY, 16.5], a: 2.95, b: 3.15 },
  { at: [-0.1, LY, 11], a: 2.45, b: 2.55 }, { at: [0, LY, 4.5], a: 2.1, b: 2.15 }];

// Seams and folds are lines, and the ink draws a line wherever two ink ids meet (an id comes from
// a triangle's color): so the cloth of a tube is painted in zones a 255th or two of a color apart, which
// the eye cannot tell and the ids can, and their borders print as seams and folds: one ink line
// at any distance and render scale, on the cloth itself however a joint bends, with no triangle
// added. A border must close a zone, so such a line runs the tube's whole length or from one seam
// to another.
// The steps (in 255ths of red, green, blue) are chosen so that no zone's id is another color's on
// any of the three figures: an id is a color's (7 r + 13 g + 29 b) mod 127, and two parts that
// share one have no line between them (a test keeps it so when a look's colors change).
export const ZONE_STEPS = { pants: [[0, 1, 0], [0, 0, 2], [0, 1, 1]], jacket: [[0, 0, 2], [0, 2, 0], [2, 0, 0]] };
const zones = (c, steps) => [c, ...steps.map((d) => c.map((v, k) => v + d[k] / 255))];
// A tube's middle where its path's coordinate `axis` is v.
function centerOf(tube, axis, v) {
  let i = 0;
  const up = tube.at(-1).at[axis] > tube[0].at[axis] ? 1 : -1;
  while (i + 2 < tube.length && (tube[i + 1].at[axis] - v) * up < 0) i++;
  const p = tube[i].at, q = tube[i + 1].at, t = Math.min(1, Math.max(0, (v - p[axis]) / (q[axis] - p[axis])));
  return [0, 1, 2].map((k) => p[k] + (q[k] - p[k]) * t);
}

// What touches a zone in the same cloth is painted to match it, or the print would draw the line
// where the two pass through each other: the hips and the hems with the legs, the shoulders'
// caps with the sleeves.
// The trousers at a point, their cloth's middle there at x = cx(z): the front; behind, the seat,
// the thigh and the calf. Its borders: an outseam and an inseam, a fold under the seat and one
// behind the knee (where the CT's knee strap lies).
const trousers = (L, cx) => {
  const Z = zones(L.pants, ZONE_STEPS.pants);
  return (q) => (q[0] > cx(q[2]) ? Z[0] : q[2] > LEG_TUBE[1].at[2] ? Z[1] : q[2] > LEG_TUBE[3].at[2] ? Z[2] : Z[3]);
};
const legMiddle = (z) => centerOf(LEG_TUBE, 2, z)[0];
// The jacket or shirt at a point: the sleeve in two pieces from under the shoulder's cap down,
// with seams down the back of the arm, over the elbow, and under it; `halves`: the body and the
// sleeves of each side their own (the hostage's shirt: it buttons down the front, a seam down
// the middle of its back).
const jacket = (L, halves) => {
  const Z = zones(L.jacket, ZONE_STEPS.jacket);
  return (q) => {
    const y = Math.abs(q[1]), side = halves && q[1] < 0 ? 1 : 0;
    return Z[y > SY + 5.5 && q[0] < centerOf(ARM_TUBE, 1, y)[0] && q[2] < SZ ? 2 + side : side];
  };
};

// A fold that ends in the cloth cannot be a zone's border: it is a low ridge through corners of
// the tube's rings, `path` [[ring, side], ...], `half` wide each way and `proud` of the cloth,
// thinning to its ends, in another shade than the cloth (MARK), so the ink outlines it. Only on
// the tube's corners does it stay on the cloth when a joint bends: the tube's face between two
// rings follows its corners, a point laid on it its own place between the bones (half way up a
// face behind the knee, a unit off the cloth when the knee is bent). Narrow, so its two outlines
// are one line: past ~150 units at render scale 1 it is under a pixel and prints as dashes.
function ridge(m, tube, up, seg, path, half, proud) {
  const P = path.map(([i, k]) => {
    const p = sweepRing(tube, i, seg, up).pts[(k + seg) % seg], c = tube[i].at;
    const l = Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]);
    return { p, n: [0, 1, 2].map((j) => (p[j] - c[j]) / l) };
  });
  const rings = P.map(({ p, n }, j) => {
    const a = P[Math.max(0, j - 1)].p, b = P[Math.min(P.length - 1, j + 1)].p, t = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const s = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]], sl = Math.hypot(...s);
    const thin = j === 0 || j === P.length - 1 ? 0.25 : 1, w = half * thin / sl;
    // (the sides a little under the cloth: beside a corner of the tube they would stand off its faces)
    return [[0, 1, 2].map((q) => p[q] + s[q] * w - n[q] * 0.05), [0, 1, 2].map((q) => p[q] + n[q] * proud * thin),
      [0, 1, 2].map((q) => p[q] - s[q] * w - n[q] * 0.05)];
  });
  m.open();
  for (let j = 0; j + 1 < rings.length; j++) {
    const [l0, t0, r0] = rings[j], [l1, t1, r1] = rings[j + 1];
    m.quad(l0, t0, t1, l1).quad(t0, r0, r1, t1);
  }
  return m.close();
}

// The head's profile (radius, height), turned about z at x 1; the far version's coarser.
const HEAD_PROFILE = [[0, 59.4], [2.6, 59.9], [3.4, 60.6], [3.85, 61.6], [4.15, 62.6], [4.25, 63.6], [4.25, 64.6], [4.2, 65.6],
  [3.95, 66.7], [3.5, 67.8], [2.6, 68.8], [1.4, 69.35], [0, 69.5]];
const HEAD_PROFILE_FAR = [[0, 59.4], [2.6, 59.9], [3.7, 61.2], [4.2, 63.2], [4.2, 65.8], [3.6, 67.9], [2.3, 69.1], [0, 69.5]];
const smooth01 = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
// The skull over the turned egg (points about x 1): the back of the head deeper, flatter
// toward the nape, the jaw narrower toward the chin, the underside rising to the nape; with
// `face`, the face flatter in front, a brow ridge and the chin forward. Hair and helmets take
// it without the face.
function headWarp(face) {
  return ([x, y, z0]) => {
    let z = z0;
    let u = x - 1;
    const jaw = smooth01((63.8 - z) / 4);
    if (u < 0) u *= z > 61 ? 1 + 0.06 * smooth01((z - 61) / 2) : 1 - 0.3 * jaw;
    const v = y * (1 - 0.32 * jaw);
    // The skull's base rises from the chin to the nape (the neck shows under it, behind the jaw).
    if (z < 62.3) z += (62.3 - z) * 0.85 * smooth01((1 - u) / 3.2);
    if (face && u > 2.6) {
      u = 2.6 + (u - 2.6) * (1 - 0.3 * smooth01((u - 2.6) / 1.2));
      const front = smooth01(1 - Math.abs(v) / 3);
      u += 0.4 * front * Math.exp(-((z - 66) ** 2) / 0.35) + 0.7 * front * Math.exp(-((z - 60.5) ** 2) / 0.5);
    }
    return [u + 1, v, z];
  };
}
// The hostage's hair: the skull's shape, its lower edge a hairline, high over the forehead,
// (higher on one side: a parting), above the ears at the sides, down to the nape behind.
const hairSkull = headWarp(false);
function hairWarp(p) {
  const [x, y, z] = hairSkull(p), u = x - 1;
  const edge = 62.8 + 2.8 * smooth01((u + 2.4) / 2) + (1.4 + 0.45 * Math.max(-1, Math.min(1, y / 2.2))) * smooth01((u - 1.5) / 1.6);
  return [x, y, z < edge ? edge - (edge - z) * 0.08 : z];
}

// The boot's sole under the ball and toe, and its heel, as top-down outlines that follow
// the foot a little wider (the welt): [x, half width] from the front round one side to the
// back, mirrored across the foot. The far versions coarser.
const SOLE = [[7, 0], [6.78, 1.02], [6.2, 1.82], [5.25, 2.3], [3.9, 2.45], [2.4, 2.25], [0.6, 2.05]];
const SOLE_FAR = [[7, 0], [6.2, 1.82], [3.9, 2.45], [0.6, 2.05]];
const HEEL = [[-0.6, 2], [-1.9, 2.05], [-2.7, 1.6], [-3.1, 0.85], [-3.2, 0]];
const HEEL_FAR = [[-0.6, 2], [-2.6, 1.8], [-3.2, 0]];
// An outline's ring of points at y (the foot's middle), scaled by k about x = cx.
function soleRing(half, y, k = 1, cx = 0) {
  const pts = half.map(([x, w]) => [cx + (x - cx) * k, y + w * k]);
  for (let i = half.length - 1; i >= 0; i--) if (half[i][1] > 0) pts.push([cx + (half[i][0] - cx) * k, y - half[i][1] * k]);
  return pts;
}

// Torso sections up the spine (height, width a across, depth b forward, roundness n: 3 a
// rounded box, 2 an ellipse, and how far forward its middle is): the seat behind the hips, a
// narrow waist, the chest broad and forward, then rounder and narrower over the shoulders,
// sloping into the neck like a trapezius, so the deltoids and the arms make the shoulders'
// outline (a square shelf 10 across poked out past them like pads). A man's widths plus his
// clothes (tools/model_measure.js): the chest was a third too broad.
// The top two end the trapezius at the neck's root, low and no wider than the neck (NECK_R):
// higher and narrower, the round end stood out of a thin neck in the jacket's color, up to the jaw.
const TORSO_SECTIONS = [[35, 6.1, 3.9, 3, -0.2], [37, 7.0, 4.7, 3, -0.4], [41, 6.3, 4.2, 3, 0], [46, 6.7, 4.5, 3, 0.1],
  [51, 7.4, 5.2, 3, 0.3], [SZ - 2.5, SY - 1.05, 5.0, 2.6, 0.1], [SZ + 0.2, SY - 2.25, 4.1, 2.3, -0.1],
  [57.2, 5.2, 3.6, 2.2, -0.1], [58.2, 3.1, 2.8, 2.2, 0]];
const CROTCH = { at: [-0.1, 0, 33.6], a: 4.3, b: 2.7, n: 2.4 }; // the hips' lower end
const torsoAt = (grow = 0, from = 0, to = TORSO_SECTIONS.length) => TORSO_SECTIONS.slice(from, to)
  .map(([z, a, bb, n, x]) => ({ at: [x, 0, z], a: a + grow, b: bb + grow, n }));
// The torso's section at any height between the listed ones, grown by `grow`: bands round it.
function torsoSection(z, grow = 0) {
  let i = 0;
  while (i + 2 < TORSO_SECTIONS.length && TORSO_SECTIONS[i + 1][0] < z) i++;
  const p = TORSO_SECTIONS[i], q = TORSO_SECTIONS[i + 1], t = (z - p[0]) / (q[0] - p[0]), at = (k) => p[k] + (q[k] - p[k]) * t;
  return { at: [at(4), 0, z], a: at(1) + grow, b: at(2) + grow, n: at(3) };
}
// A band round the neck's root (a collar, a scarf): its lower edge the torso's own section at
// z0, `grow` proud of it all round, with as many sides as the torso (16), so the edge is a clean
// line (a ring of its own shape crossed the torso's slope from facet to facet: a ragged edge);
// then rings of half width a and half depth b at the heights given, round the neck.
const NECK_X = 0.2, NECK_R = [[3.0, 0], [2.85, 2.2], [2.7, 4.3]]; // the neck: its middle, its radius by height over 58
const neckBand = (z0, grow, ...rings) => [torsoSection(z0, grow), ...rings.map(([z, a, bb]) => ({ at: [NECK_X, 0, z], a, b: bb, n: 2.2 }))];
const COLLAR = [58, 0.3, [59.1, 3.35, 3.15]]; // a shirt's or a combat shirt's stand collar
// How far forward the torso's surface is at height z, y to the side, grown by `grow`.
const torsoFront = (z, y = 0, grow = 0) => {
  const t = torsoSection(z, grow);
  return t.at[0] + t.b * (1 - Math.min(1, Math.abs(y) / t.a) ** t.n) ** (1 / t.n);
};
// A pouch: an upright rounded block, sx deep, sy wide and sz high about (cx, cy, cz), 28
// triangles (a bevelled box is 108).
const pouch = (m, sx, sy, sz, cx, cy, cz) => m.sweep([{ at: [cx, cy, cz - sz / 2], a: sy / 2, b: sx / 2, n: 4 },
  { at: [cx, cy, cz + sz / 2], a: sy / 2, b: sx / 2, n: 4 }], 8, [1, 0, 0], 'flat');

// The CT's plate carrier (near and middle meshes; the far one keeps a plain vest), skinned up
// the spine like the torso under it, so it bends with it and stays on the chest when it leans
// (plates on one bone would lift off it). Plates as slabs with cut upper corners, proud of a
// cummerbund round the ribs, straps over the shoulders from plate to plate; on the front three
// magazine pouches and an admin pouch, on the back a radio and its antenna. `close` adds what
// is a pixel or two past 250 units: the magazines' tops, webbing rows, a drag handle.
// [height, the plate's outer face (x), half width]
const PLATE_FRONT = [[43.9, 5.05, 4.7], [47.5, 5.6, 5], [51.6, 6.1, 5], [54.7, 5.55, 3.7]];
const PLATE_BACK = [[44.2, -4.85, 4.7], [48, -5.2, 5], [51.8, -5.55, 5], [54.7, -5, 3.7]];
const PLATE_DEPTH = 1.6; // (half: its inner face is inside the body)
const faceAt = (plate, z) => {
  let i = 0;
  while (i + 2 < plate.length && plate[i + 1][0] < z) i++;
  return plate[i][1] + (plate[i + 1][1] - plate[i][1]) * (z - plate[i][0]) / (plate[i + 1][0] - plate[i][0]);
};
// (the strap's middle line over the shoulder, a little off the trapezius, out to y 4.3 beside
// the collar: x, y, z; STRAP_UP is its width's direction, the trapezius's fall from the neck)
const STRAP = [[3.9, 3.4, 54.4], [3.85, 3.4, 55.4], [2.5, 3.9, 57.6], [0, 4.3, 58], [-2.7, 3.9, 57.6], [-4.05, 3.4, 55.4], [-4.3, 3.4, 54.3]];
const STRAP_UP = (s) => [0, s * 0.9, -0.43];
function carrier(b, L, close) {
  b.color(shade(L.vest, 1.2)).sweep([41.8, 46, 48.8].map((z) => torsoSection(z, 0.3)), 16, [1, 0, 0], 'flat'); // cummerbund
  b.color(L.vest);
  for (const [plate, sign] of [[PLATE_FRONT, 1], [PLATE_BACK, -1]]) {
    b.sweep(plate.map(([z, x, a]) => ({ at: [x - sign * PLATE_DEPTH, 0, z], a, b: PLATE_DEPTH, n: 4 })), 12, [1, 0, 0], 'flat');
  }
  for (const s of [-1, 1]) { // (tilted outward down, as the shoulder falls away from the neck)
    b.sweep(STRAP.map(([x, y, z]) => ({ at: [x, s * y, z], a: 0.3, b: 0.9, n: 4 })), 8, STRAP_UP(s), 'flat');
  }
  b.color(L.pouch);
  for (const y of [-3.1, 0, 3.1]) pouch(b, 1.3, 2.7, 3.6, faceAt(PLATE_FRONT, 46.3) + 0.45, y, 46.3); // magazines
  pouch(b, 0.7, 4.6, 2.3, faceAt(PLATE_FRONT, 51.8) + 0.1, 0, 51.8); // admin pouch
  pouch(b, 1.3, 2.5, 3.6, faceAt(PLATE_BACK, 50.9) - 0.4, 3, 50.9); // the radio, high on the back
  b.skin().bone(B('spine_3')).color(L.rail).push().translate(faceAt(PLATE_BACK, 51) - 0.5, 3.7, 52.5).capsule(0.17, 5.1, 5, 1).pop(); // antenna
  b.skin(TORSO);
  if (!close) return;
  b.bevel(0);
  b.color(L.mags);
  for (const y of [-3.1, 0, 3.1]) b.box(0.7, 1.9, 0.9, faceAt(PLATE_FRONT, 48.4) + 0.2, y, 48.4);
  b.color(shade(L.vest, 1.45));
  for (const z of [45.6, 47.4]) b.box(0.24, 8.2, 0.55, faceAt(PLATE_BACK, z) - 0.04, 0, z); // webbing rows
  b.box(0.5, 2.6, 0.8, faceAt(PLATE_BACK, 54.7) - 0.15, 0, 54.5); // drag handle
  b.bevel(0.3);
}

// The T's chest rig over his jacket (every mesh; the far one coarser and without pouches), a
// canvas rig for rifle magazines, front only: a panel round the front of the ribs (a band round
// the torso whose back the warp folds flat inside the body), on it three tall magazine pouches
// with flaps and a small pouch at each side, straps from it over the shoulders that cross on
// the back down to a strap round the waist. And his shemagh's wrap round the neck, a corner of
// it hanging on the chest (the wrap fills the head box's width beside the neck). `close` adds
// the flaps' toggles.
const RIG_CUT = 2.6; // (the panel ends where the torso's surface is this far forward: y about 6.8)
const rigFront = ([x, y, z]) => [x < RIG_CUT ? RIG_CUT + (x - RIG_CUT) * 0.05 : x, y, z];
// (the straps' middle lines, a little off the body, as x, y, z: over the shoulder, out to y 4.5
// beside the scarf; then down the back to the other side)
const RIG_STRAP = [[5.7, 3.4, 50.3], [5.15, 3.4, 52.5], [3.85, 3.4, 55.4], [2.5, 4, 57.5], [0, 4.5, 57.9], [-2.7, 4, 57.5], [-4.05, 3.4, 55.4]];
const RIG_CROSS = [[-4.1, 3.4, 55.5], [-5.05, 2.3, 52.6], [-5.1, 0.6, 49.8], [-4.85, -1.4, 47.2], [-4.6, -3.2, 45]];
const DRAPE = [[3.3, 58, 2.9, 0.5], [4.25, 55.5, 2.6, 0.45], [5.2, 53, 1.5, 0.4], [5.7, 51.3, 0.3, 0.25]]; // x, z, half width, half thickness
function chestRig(b, L, level) {
  const coarse = level === LOD_FAR, seg = coarse ? 8 : 16, sides = coarse ? 4 : 6, n = coarse ? 2 : 4, ends = coarse ? 'flat' : 'round';
  b.color(L.vest).warp(rigFront).sweep([43.3, 46, 50.6].map((z) => torsoSection(z, 0.4)), seg, [1, 0, 0], 'flat').warp();
  if (!coarse) b.sweep([44.3, 45.5].map((z) => torsoSection(z, 0.2)), seg, [1, 0, 0], 'flat'); // the strap round the waist
  for (const s of [-1, 1]) {
    b.sweep(RIG_STRAP.map(([x, y, z]) => ({ at: [x, s * y, z], a: 0.25, b: 0.9, n })), sides, STRAP_UP(s), 'flat');
    b.sweep(RIG_CROSS.map(([x, y, z]) => ({ at: [x - (s > 0 ? 0.12 : 0), s * y, z], a: 0.9, b: 0.2, n })), sides, [-1, 0, 0], 'flat');
  }
  // (a roll round the neck's root, the neck's column showing over it at the sides and behind)
  const wrap = neckBand(57.9, 0.3, [58.6, 3.95, 3.6], [59.4, 3.4, 3.2]);
  b.color(L.head).sweep(coarse ? [wrap[0], wrap[2]] : wrap, coarse ? 6 : 16, [1, 0, 0], 'flat');
  b.sweep(DRAPE.map(([x, z, a, bb]) => ({ at: [x, 0, z], a, b: bb })), coarse ? 4 : 8, [1, 0, 0], ends);
  if (coarse) return;
  for (const y of [-2.9, 0, 2.9]) {
    const x = torsoFront(46.6, y, 0.4);
    pouch(b.color(shade(L.vest, 1.25)).bevel(0.3), 1.5, 2.6, 5.4, x + 0.4, y, 46.6); // a magazine pouch
    b.bevel(0).color(shade(L.vest, 0.8)).box(0.3, 2.75, 2, x + 1.1, y, 48.4); // its flap
    if (level === LOD_NEAR) b.color(L.toggle).box(0.3, 0.45, 1, x + 1.3, y, 47.1);
  }
  b.bevel(0.3).color(shade(L.vest, 1.25));
  for (const s of [-1, 1]) {
    b.push().translate(torsoFront(46.2, 5.3, 0.4) + 0.2, s * 5.3, 46.2).rotate(0, s * 38);
    pouch(b, 1.2, 1.9, 3.4, 0, 0, 0).pop();
  }
}

// The CT's head gear over the balaclava (near and middle meshes), all inside the head's hit
// box: goggles (a frame round the face, its strap back to the ears, one lens), a headset (a
// cup over each ear, a boom microphone on the left), and under `helmet` a high-cut helmet (its
// rim over the ears, lower over the nape, side rails that carry the cups' arms and a mount on
// the brow), else a band over the cap from cup to cup.
const GOGGLES = [[1.9, 4.5, 0.15, 0.45], [3.1, 4, 0.2, 0.5], [4.15, 3.15, 0.42, 0.95], [4.85, 1.7, 0.45, 1], [5.15, 0, 0.45, 0.9]];
const LENS = [[4.7, 2.75], [5.3, 1.5], [5.55, 0]]; // (a little proud of the frame)
const BAND = [[4.4, 65.2], [4.2, 67.3], [2.9, 69.3], [0, 70.15]];
const bothSides = (half, f) => [...half.map((p) => f(p, -1)), ...half.slice(0, -1).reverse().map((p) => f(p, 1))];
function helmetWarp([x, y, z]) { // the high cut: the shell's skirt pulled up into a rim
  const u = x - 1, rim = 66.2 - 2.3 * smooth01((-0.6 - u) / 2.2) - 0.2 * smooth01((u - 1.2) / 1.5);
  return [x, y, z < rim ? rim - (rim - z) * 0.06 : z];
}
function headGear(b, L, helmet) {
  b.color(BLACK).sweep(bothSides(GOGGLES, ([x, y, a, bb], s) => ({ at: [x, s * y, 65], a, b: bb, n: 4 })), 8, [0, 0, 1], 'flat');
  b.color(L.lens).sweep(bothSides(LENS, ([x, y], s) => ({ at: [x, s * y, 65], a: 0.25, b: 0.62, n: 4 })), 8, [0, 0, 1], 'flat');
  b.color(L.cups);
  for (const s of [-1, 1]) b.rbox(2.3, 0.9, 3, 0.4, 0.7, s * 4.42, 63.9, 1); // (0.37 out of the head's box, as the old helmet's sides)
  if (helmet) {
    b.color(L.helmet).warp(helmetWarp).push().translate(1, 0, 0)
      .lathe([[4.55, 63.6], [4.7, 65.2], [4.72, 66.6], [3.95, 68.7], [2.2, 69.9], [0, 70.4]], 16).pop().warp();
  } else {
    b.color(L.rail).sweep(bothSides(BAND, ([y, z], s) => ({ at: [0.7, s * y, z], a: 0.18, b: 0.6, n: 4 })), 8, [1, 0, 0], 'flat');
  }
  b.bevel(0).color(L.rail);
  segment(b, [1.6, 4.5, 62.8], [4.7, 2.4, 61.5], 0.16, 1, 5); // the microphone's boom
  b.push().translate(4.8, 2.3, 61.45).sphere(0.36, 6, 3).pop();
  if (helmet) {
    for (const s of [-1, 1]) b.box(3.4, 0.3, 0.7, 0.9, s * 4.75, 66.95).box(0.4, 0.3, 1.5, 0.7, s * 4.75, 65.95); // rail, the cup's arm
    b.box(0.5, 1.5, 1.3, 5.45, 0, 67.6); // the mount on the brow
  }
  b.bevel(0.3);
}

// The players' hands: closed round a pistol grip (HAND_CURL, handshape.js), HAND_SIZE times the
// first-person hands (a gloved hand beside a sleeved wrist). client/anim/playeranim.js puts the
// gun's grip, its top, PALM ahead of the right wrist on the forearm's axis, where the web of
// the hand lies: so the right hand is bent down at the wrist by the grip's lean (HAND_TILT,
// the rake of the guns' grips) and closes round the grip HAND_DEPTH below its top (no deeper:
// a grenade and the knife's handle are put at the same place, and at 1.4 they lay on top of
// the fist). The left hand closes round the wrist's own axis, a little under it: the
// animator puts that wrist on the handguard, or beside the pistol's grip at its middle.
const PALM = 1.6;
const HAND_SIZE = 1.12;
const HAND_TILT = 20;
const HAND_DEPTH = 0.9;
const HAND_CURL = { cx: 1.8, cy: 1.25, r: 0.6, rx: 0.85 };
const HAND_JOINTS = fingerJoints(HAND_CURL);
const HAND_THUMB = [[0.9, 0.1, 1.2], [2.2, 0.05, 1.6], [3.4, 0.15, 1.55]]; // forward along the palm's top, clear of a receiver

// A body's three meshes, by how far the figure is from the eye (client/gl/playermodels.js: the
// models pass costs by the triangle): LOD_NEAR with everything; LOD_MID without what is under
// a pixel past ~250 units (the fingers: a fist; the CT's small kit); LOD_FAR, the same tubes and bones with fewer
// segments and without the small parts (eyes, pouches, buckle), under 1,700 triangles: from a
// distance it prints the same silhouette.
export const LOD_NEAR = 0, LOD_MID = 1, LOD_FAR = 2;

// team: 'T', 'CT' or 'H' (hostage); helmet: CTs show a helmet only when they own one;
// level: LOD_NEAR, LOD_MID or LOD_FAR.
export function buildPlayer(team, helmet = false, level = LOD_NEAR, variant = 0) {
  const coarse = level === LOD_FAR, close = level === LOD_NEAR;
  const L = lookOf(team, variant), skin = L.skin || SKIN;
  const b = new MeshBuilder().bevel(0.3);
  const fine = !coarse;
  const kit = team === 'CT' && fine; // the CT's gear: carrier(), headGear() and the parts marked below
  const sg = (n) => (coarse ? Math.max(4, Math.round(n * 0.4)) : n); // segments

  // Torso: the trousers' hips, the jacket from the belt up, blended up the spine.
  if (fine) b.paint(trousers(L, (z) => torsoSection(z).at[0]));
  // (the hips end in a small crotch just under the legs' tops: their round end hung 7 under the
  // hip joints, all the pelvis's, and with the thighs folded, crouched or kneeling, it sagged behind them like a diaper)
  b.skin(TORSO).color(L.pants).sweep([CROTCH, ...torsoAt(0, 0, 3)], sg(16), [1, 0, 0], 'flat').paint();
  if (fine && team === 'H') b.paint(jacket(L, true));
  b.color(L.torso || L.jacket).sweep(torsoAt(-0.05, 2), sg(16), [1, 0, 0]).paint();
  b.color(L.belt).sweep([{ at: [-0.15, 0, 39.2], a: 7.0, b: 4.75, n: 3 }, { at: [-0.05, 0, 40.6], a: 6.75, b: 4.55, n: 3 }], sg(16),
    [1, 0, 0], 'flat');
  if (fine) {
    b.color(shade(L.belt, 1.6)).rbox(0.5, 1.6, 1.2, 0.2, 4.6, 0, 39.9, 1); // buckle
  }
  if (kit) {
    carrier(b, L, close);
    b.color(L.torso).sweep(neckBand(...COLLAR), 16, [1, 0, 0], 'flat'); // collar
    b.color(L.pouch);
    for (const y of [3.2, 4.9]) pouch(b, 1, 1.4, 2.6, 4.75 - (y - 3.2) * 0.3, y, 39.8); // pistol magazines on the belt, left
    pouch(b, 1.6, 3.2, 3.4, -5.1, -4.4, 38.6); // a dump pouch behind the right hip
  } else if (team === 'T') {
    chestRig(b, L, level);
  } else if (L.vest) { // the CT's far mesh: a plain vest
    b.color(L.vest).sweep(torsoAt(0.45, 2, 7), sg(16), [1, 0, 0], 'flat');
  } else if (fine) {
    b.color(shade(L.jacket, 1.12)).sweep(neckBand(...COLLAR), 16, [1, 0, 0], 'flat'); // shirt collar
  }
  b.skin();

  // Neck and head. The head is a turned egg the warp shapes into a skull (headWarp): with
  // a face, the far version too; features only on the near one.
  // (the neck up into the skull's base: it shows between the trapezius and the jaw)
  b.bone(B('neck_0')).color(team === 'H' ? SKIN : L.head).push().translate(NECK_X, 0, 58).lathe(NECK_R, sg(12)).pop();
  b.bone(B('head_0')).color(L.head).warp(headWarp(true)).push().translate(1, 0, 0)
    .lathe(coarse ? HEAD_PROFILE_FAR : HEAD_PROFILE, coarse ? sg(16) : 18).pop().warp();
  // Eyes on the face at x0 (its front at eye height): a white with a dark pupil, and a brow
  // above, its inner end lower (a stern look; a negative tilt raises it: afraid).
  const eyes = (z, x0, brow = 0.8, tilt = 12) => {
    if (coarse) return;
    for (const s of [-1, 1]) {
      b.color(EYE_WHITE).push().translate(x0 - 0.05, s * 1.15, z).scale(0.3, 0.52, 0.42).sphere(1, 8, 4).pop();
      b.color(EYE).push().translate(x0 + 0.15, s * 1.1, z).scale(0.12, 0.24, 0.3).sphere(1, 8, 4).pop();
      b.color(BROW).push().translate(x0 + 0.05, s * 1.2, z + brow).rotate(0, 0, s * tilt).box(0.3, 1.4, 0.3).pop();
    }
  };
  if (fine) b.color(L.head).push().translate(4.9, 0, 63.75).rotate(-18, 0, 0).scale(0.55, 0.5, 0.8).sphere(1, 8, 4).pop(); // nose
  if (team === 'H') { // bare head: hair over a hairline, ears, a mouth
    b.color(L.cap).warp(hairWarp).push().translate(0.9, 0, 0).lathe([[4.35, 62.8], [4.5, 64.4], [4.5, 66.4], [3.8, 68.4],
      [2.25, 69.55], [0, 69.95]], sg(16)).pop().warp();
    if (fine) {
      for (const s of [-1, 1]) {
        b.color(SKIN).push().translate(0.9, s * 4.25, 64.2).scale(0.5, 0.35, 0.95).sphere(1, 8, 4).pop();
        b.color(shade(SKIN, 0.72)).push().translate(0.95, s * 4.5, 64.2).scale(0.28, 0.1, 0.55).sphere(1, 8, 4).pop();
      }
      b.color(LIPS).box(0.25, 1.5, 0.22, 4.5, 0, 61.6); // the mouth
    }
    eyes(65.1, 4.8, 0.95, -14);
  } else { // a face cover with an eye slit
    if (!kit) { // (the CT's slit and eyes are behind his goggles)
      b.color(skin).push().translate(4.3, 0, 64.9).scale(0.7, 2.7, 0.85).sphere(1, sg(12), coarse ? 3 : 6).pop();
      eyes(64.95, 4.95, 0.55); // (the brows inside the slit)
    }
    if (team === 'T') { // the shemagh: a muffle over the mouth, a knot and its tail at the back
      b.color(L.head).push().translate(4.0, 0, 61.8).scale(1.1, 3.2, 1.7).sphere(1, sg(12), coarse ? 3 : 6).pop();
      if (fine) b.push().translate(-3.6, 0, 64.6).scale(0.8, 1.2, 1).sphere(1, 10, 5).pop();
      // (the tail hangs: its end stays on the back when the head turns; all the head's, it stood out behind a lowered head)
      b.skin(TAIL).sweep([{ at: [-3.4, 0, 64], a: 2, b: 0.7 }, { at: [-4.1, 0, 60.5], a: 1.9, b: 0.7 }, { at: [-4.3, 0, 57.5], a: 1.5, b: 0.5 }],
        sg(8), [-1, 0, 0]).skin().bone(B('head_0'));
    }
  }
  if (team === 'CT' && !helmet) {
    b.color(L.cap).warp(headWarp(false)).push().translate(1, 0, 0).lathe([[4.35, 65.8], [3.7, 68.6], [2, 69.6], [0, 69.9]],
      sg(16)).pop().warp();
  }
  if (kit) headGear(b, L, helmet);
  else if (team === 'CT') { // the far mesh: a black band with a lens for the goggles, the helmet's shell
    b.color(BLACK).rbox(1, 6.8, 1.5, 0.4, 4.95, 0, 65, 1);
    b.bevel(0).color(L.lens).box(0.3, 4.6, 1, 5.45, 0, 65).bevel(0.3);
    if (helmet) b.color(L.helmet).warp(helmetWarp).push().translate(1, 0, 0).lathe([[4.55, 63.6], [4.72, 66.6], [3.95, 68.7], [2.2, 69.9], [0, 70.4]], sg(16)).pop().warp();
  }

  let hands = 0;
  b.mirror((m) => {
    // Arms (T-pose along +y), a man's widths in a sleeve (they were half as wide again, the
    // forearm as thick as the upper arm): one tube from the joint to the wrist, deeper than
    // wide over the biceps and triceps, narrow at the elbow, the forearm swelling below it and
    // tapering to the wrist; the deltoid a cap over the joint, a little proud of the arm in
    // front, behind and on top, ending inside the arm where the muscle does.
    const [, sy, sz] = bind('arm_upper_L'), [, ey] = bind('arm_lower_L'), [, hy] = bind('hand_L');
    const cap = [{ at: [0.1, sy - 2.4, sz + 0.15], a: 2.2, b: 1.8 },
      { at: [0.15, sy - 0.4, sz + 0.15], a: 2.8, b: 2.2 }, { at: [0.2, sy + 1.6, sz + 0.15], a: 2.85, b: 2.25 },
      { at: [0.2, sy + 3.8, sz + 0.1], a: 2.65, b: 2.25 }, { at: [0.2, sy + 5.8, sz], a: 2.3, b: 2.1 }];
    m.color(L.jacket);
    if (fine) m.paint(jacket(L, team === 'H')).skin(DELTOID).sweep(cap, 12); // (the far version: the arm's round end alone; a cap of 5 sides stood up as a spike)
    m.skin(ARM).sweep(ARM_TUBE, sg(12)).paint();
    if (fine) {
      m.color(shade(L.jacket, team === 'H' ? 1.08 : 1.18)).push().translate(0, hy - 3.2, sz).rotate(0, 0, -90)
        .lathe([[1.62, 0], [1.8, 0.3], [1.8, 1.0], [1.6, 1.3]], 12).pop(); // sleeve end
      if (L.patch) m.color(L.patch).push().translate(0.2, sy + 3.6, sz + 2.42).scale(1.25, 1.25, 0.3).sphere(1, 8, 4).pop();
    }
    if (fine) m.color(L.gloves).push().translate(0, hy - 1.6, sz).rotate(0, 0, -90).lathe([[1.5, 0], [1.6, 0.4], [1.45, 1.8]], 12).pop();
    if (kit) m.color(L.pads).sweep([{ at: [-1.75, ey - 1.5, sz], a: 0.55, b: 1.35, n: 3 }, { at: [-1.9, ey + 0.2, sz], a: 0.6, b: 1.5, n: 3 },
      { at: [-1.8, ey + 1.9, sz], a: 0.55, b: 1.35, n: 3 }], 8); // elbow pad
    m.skin();
    // The hand (see HAND_CURL): the back of the hand widening from the wrist to the knuckles,
    // four fingers of three joints curled from the knuckles round the grip's front to its far
    // side, the thumb forward along the palm's top. Built in the hand's frame (handshape.js: x
    // along the hand, y toward what it holds, z up), which for this left hand is the mesh's
    // y, x and z. The middle and far versions keep a fist, the middle one with a thumb along it.
    const gun = hands++ === 1; // (the mirrored pass: the right hand, the gun's)
    m.bone(B('hand_L'));
    if (!close) {
      m.rbox(3.1, 3.5, 3.1, 1.05, 0, hy + 1.6, sz, 1);
      if (fine) m.push().translate(1.4, hy + 0.6, sz + 0.9).rotate(90, 70).capsule(0.6, 2.4, 8, 2).pop();
    } else {
      const k = HAND_SIZE, tilt = gun ? HAND_TILT * Math.PI / 180 : 0, depth = gun ? HAND_DEPTH : 0.5;
      m.push().translate(0, hy, sz).rotate(0, 90).scale(1, -1, 1) // (the curl's middle onto the grip's axis, `depth` down it)
        .translate(PALM - depth * Math.tan(tilt) - k * HAND_CURL.cx * Math.cos(tilt), -k * HAND_CURL.cy,
          k * HAND_CURL.cx * Math.sin(tilt) - depth).rotate(gun ? HAND_TILT : 0).scale(k);
      m.sweep([{ at: [0.1, -0.05, -0.05], a: 1.1, b: 0.5, n: 3 }, { at: [1.6, -0.05, -0.05], a: 1.4, b: 0.6, n: 3 },
        { at: [3.3, -0.05, -0.05], a: 1.5, b: 0.55, n: 3 }], 6, [0, 1, 0]);
      m.rbox(1.4, 2.0, 2.5, 0.7, 0.15, 0.7, 0.1, 1); // the heel of the hand, out of the cuff, behind the grip
      const bare = team === 'T' ? finish(skin, FINISH.SKIN) : L.gloves; // (the T's gloves are fingerless)
      HAND_JOINTS.fingers.forEach((p, i) => {
        const r = HAND_JOINTS.radius[i];
        segment(m.color(L.gloves), p[0], p[1], r, 1, 5);
        segment(m.color(bare), p[1], p[2], r * 0.95, 1, 5);
        segment(m, p[2], p[3], r * 0.88, 1, 5);
      });
      segment(m.color(L.gloves), HAND_THUMB[0], HAND_THUMB[1], 0.42, 1, 5);
      segment(m.color(bare), HAND_THUMB[1], HAND_THUMB[2], 0.37, 1, 5);
      m.color(L.gloves).pop();
    }

    // Legs, one tube from the hip to the ankle, a man's widths in trousers (the knee and calf
    // were ~1.4 times his): a full thigh narrowing to the knee, the knee forward, the calf
    // swelling behind the shin under it, a narrow ankle.
    const shoe = team === 'H'; // the hostage's low shoes; the others' boots lace up the shin
    const [, ly] = bind('leg_upper_L');
    if (fine) m.paint(trousers(L, legMiddle));
    m.skin(LEG).color(L.pants).sweep(LEG_TUBE, sg(12), LEG_UP).paint();
    // (a fold across the top of the thigh from the crotch: it ends in the cloth, so it is a ridge)
    if (close) ridge(m.color(shade(L.pants, MARK)), LEG_TUBE, LEG_UP, 12, [3, 4, 5, 6].map((k) => [1, k]), 0.16, 0.1);
    if (fine) {
      if (team === 'T') m.color(shade(L.pants, 0.88)).rbox(3.6, 1.5, 4.2, 0.6, 0.1, ly + 3.75, 27, 1); // cargo pocket
      if (L.pads) m.color(L.pads).rbox(1.5, 3.8, 3.9, 0.7, 2.95, ly, 20, 1); // knee pad
    }
    if (kit) { // the knee pad's strap round the leg
      m.color(shade(L.pads, 0.8)).sweep([19.5, 20.5].map((z) => ({ at: [0.33, ly, z], a: 3.07, b: 3.22 })), 10, [1, 0, 0], 'flat');
    }
    if (kit && gun) { // the right thigh: a drop-leg holster on a panel, a strap round the thigh, one up to the belt
      m.color(L.holster).sweep([27.9, 29.1].map((z) => ({ at: [0.22, ly + 0.07, z], a: 3.72 + (z - 25) * 0.1 + 0.25, b: 3.97 + (z - 25) * 0.117 + 0.25 })),
        10, [1, 0, 0], 'flat');
      pouch(m, 3.6, 0.5, 4.8, 0.6, ly + 4, 29.6);
      m.sweep([{ at: [0.75, ly + 4.6, 32.4], a: 0.75, b: 1.35, n: 4 }, { at: [0.2, ly + 4.45, 26.3], a: 0.55, b: 0.85, n: 4 }], 8, [1, 0, 0], 'flat'); // (within 0.3 of the legs' box)
      m.color(L.belt).sweep([{ at: [0.6, ly + 4.3, 31.6], a: 0.15, b: 0.7, n: 4 }, { at: [0.6, ly + 4.5, 36.6], a: 0.15, b: 0.7, n: 4 },
        { at: [0.4, ly + 3.25, 39.9], a: 0.15, b: 0.7, n: 4 }], 8, [1, 0, 0], 'flat');
    }
    // Above the foot: a boot's shaft up the shin (bending with the ankle under it: the leg's
    // skin), laced up a darker tongue, the T's trousers bloused over its top; the hostage's
    // trousers down over low shoes instead.
    if (shoe) {
      if (fine) m.paint(trousers(L, legMiddle));
      m.color(L.pants).push().translate(0, ly, 0).lathe([[2.5, 2.8], [2.45, 3.6], [2.25, 5.4]], sg(12)).pop().paint(); // the hem
    } else {
      m.color(L.boots).push().translate(0.1, ly, 0).lathe([[2.25, 3], [2.6, 8.4], [2.75, 8.8]], sg(12)).pop();
      if (fine) {
        m.color(shade(L.boots, 0.8)).bevel(0).box(0.5, 1.5, 5, 2.4, ly, 6.1); // the tongue
        m.color(shade(L.boots, 1.5));
        for (const z of [4.7, 6.1, 7.5]) m.box(0.15, 1.8, 0.22, 2.7, ly, z); // laces across it
        m.bevel(0.3);
      }
      if (team === 'T') m.paint(fine ? trousers(L, legMiddle) : null).color(L.pants).push().translate(-0.05, ly, 0).lathe([[2.75, 7.6], [3.1, 8.6], [2.75, 9.8]], sg(12)).pop().paint();
    }
    m.skin();
    // The foot: a tube from the heel to a rounded toe, high over the instep, low and wide at
    // the ball (the heel-toe roll turns it about its heel and ball: HEEL, BALL in playeranim.js),
    // on a darker sole a little wider than it (the welt), its heel a block of its own with a
    // gap under the arch. The hostage's shoes are lower over the instep.
    m.bone(B('ankle_L')).color(L.boots).sweep([{ at: [-1.3, ly, 2], a: 1.9, b: 1.75, n: 2.4 },
      { at: [1, ly, shoe ? 2 : 2.35], a: 2.1, b: shoe ? 1.6 : 2, n: 2.4 }, { at: [3.7, ly, 1.7], a: 2.3, b: 1.3, n: 2.4 },
      { at: [5.9, ly, 1.45], a: 2, b: 1, n: 2.2 }], coarse ? 6 : 10, [0, 0, 1]);
    // The sole and the heel from the ground up, the bottom edge rounded (a ring a little
    // inside the outline on the ground), the gap between them under the arch.
    m.color(shade(L.boots, 0.55));
    for (const [half, top, cx] of [[coarse ? SOLE_FAR : SOLE, 0.75, 3.8], [coarse ? HEEL_FAR : HEEL, 1.15, -1.9]]) {
      const ring = soleRing(half, ly);
      m.loft(coarse ? [{ z: 0, pts: ring }, { z: top, pts: ring }] :
        [{ z: 0, pts: soleRing(half, ly, 0.9, cx) }, { z: 0.2, pts: ring }, { z: top, pts: ring }]);
    }
  }, 1, S.mirror);
  return b.build();
}
