// First-person arms on the view arm rig (client/anim/skeleton.js ARMS_SKELETON), built
// in its bind pose: arms pointing forward, palms facing in. Sleeves and gloves in the
// team's colors (client/models/players.js): the T's jacket sleeves and fingerless
// gloves, the CT's navy sleeves and black gloves. Sleeves taper to a cuff at the wrist,
// with seams and a few fold marks, and carry the glove's cuff, which bends with the wrist
// (buildArms). Hands are their own meshes (buildHand), shaped around what they hold: the
// back of the hand widening to the knuckles, four jointed fingers curled from the
// knuckles around the front of the held object to its far side, the thumb along it; the
// curl is fitted to the object (a pistol grip, a handguard, the other hand), so fingers
// never pass through it. A held object's center sits HAND_GRIP ahead of the wrist and
// HAND_GRIP_IN in from the palm's axis (client/anim/viewanim.js places hands by these).

import { MeshBuilder, FINISH, finish, shade } from '../gl/meshkit.js';
import { ARMS_SKELETON as A } from '../anim/skeleton.js';
import { lookOf, SKIN } from './players.js';
import { HAND_GRIP, HAND_GRIP_IN, GRIP_CURL, FLAT_CURL, fingerJoints, segment } from './handshape.js';

export { HAND_GRIP, HAND_GRIP_IN, GRIP_CURL, FLAT_CURL, fingerJoints };

const bind = (name) => {
  const i = A.bone(name);
  return [A.bind[i * 3], A.bind[i * 3 + 1], A.bind[i * 3 + 2]];
};

// The first-person gloves where the look's are near black (players.js): that black on a black gun was one blob with no
// fingers in it. The CT's mid grey with a dark trim (the knuckle pad, the wrist strap), the T's brown leather.
const GLOVES = { CT: [0.37, 0.365, 0.38], T: [0.36, 0.25, 0.17] };
const TRIM = [0.2, 0.2, 0.215];
const glovesOf = (team, L) => (Math.max(...L.gloves) < 0.2 ? GLOVES[team] : L.gloves);

// Skinning along the arm: stops [[x, bone], ...] in increasing order; a corner blends
// linearly between the two stops around it (a mirrored half remaps both bones).
function along(stops) {
  const bones = stops.map(([, n]) => A.bone(n));
  return (q) => {
    if (q[0] <= stops[0][0]) return [bones[0], bones[0], 0];
    for (let i = 0; i + 1 < stops.length; i++) {
      if (q[0] <= stops[i + 1][0]) return [bones[i], bones[i + 1], (q[0] - stops[i][0]) / (stops[i + 1][0] - stops[i][0])];
    }
    return [bones.at(-1), bones.at(-1), 0];
  };
}

// Sleeves of both arms and the wrists in their glove cuffs. team: 'T' or 'CT'; variant: the
// player's look (players.js lookOf). Each sleeve is
// one tube from the shoulder to the wrist, blended across the elbow: a forearm deeper than
// wide below it, tapering to a cuff. The glove's cuff runs from inside the sleeve's end onto
// the heel of the hand and is blended across the wrist, so it bends with the hand (the rest
// pose's wrist is bent some 70 degrees: a cuff all the forearm's stood off the hand as a block).
// The sleeve is two zones a 255th of a color apart, its upper and lower halves: their borders are the
// seams along the arm (the ink draws a line where two ink ids meet, client/models/players.js).
export function buildArms(team, variant = 0) {
  const L = lookOf(team, variant), ct = team === 'CT', gloves = glovesOf(team, L);
  const b = new MeshBuilder().bevel(0.3);
  b.mirror((m) => {
    // The right arm (y < 0); the mirror makes the left.
    const [sx, sy, sz] = bind('arm_upper_R'), [ex] = bind('arm_lower_R'), [hx] = bind('hand_R');
    const at = (x, a, bb, n = 2) => ({ at: [x, sy, sz], a, b: bb, n });
    const back = shade(L.jacket, 1 + 1 / 255 / Math.max(...L.jacket));
    m.skin(along([[ex - 2.2, 'arm_upper_R'], [ex + 2.2, 'arm_lower_R']])).color(L.jacket)
      .paint((q) => (q[2] < sz - 1e-3 ? back : null)) // (the tube has corners at mid-height: every quad is all one zone)
      .sweep([at(sx - 2, 2.5, 2.6), at(sx + 6, 2.55, 2.7), at(ex - 1, 2.3, 2.45), at(ex + 3.2, 2.4, 2.65), at(ex + 8, 2.1, 2.25),
        at(hx - 2.5, 1.9, 1.98)], 16, [0, 0, 1], 'flat').paint();
    // The cuff: the T's jacket cuff with its tab and button, the CT's knit cuff.
    m.skin(null).bone(A.bone('arm_lower_R')).color(shade(L.jacket, ct ? 0.8 : 1.18))
      .sweep([at(hx - 3.7, 2.02, 2.1), at(hx - 3.3, 2.12, 2.18), at(hx - 2.5, 2.12, 2.18), at(hx - 2.2, 1.96, 2.04)], 12, [0, 0, 1], 'flat');
    if (!ct) {
      m.color(shade(L.jacket, 0.82)).rbox(1.0, 0.3, 1.5, 0.12, hx - 3.0, sy - 2.16, sz + 0.3, 1);
      m.color(L.belt).push().translate(hx - 3.0, sy - 2.3, sz + 0.55).rotate(0, 0, 90).lathe([[0, 0], [0.24, 0], [0.24, 0.1], [0, 0.14]], 6).pop();
    }
    // Fold marks: thin lens shapes on the sleeve's top and outer side, below the elbow;
    // their outlines print as crease strokes.
    m.color(shade(L.jacket, 0.78));
    for (const [x, roll, tilt, s] of [[2.6, 15, 25, 1.5], [4.6, 70, -20, 1.3], [6.8, -25, 30, 1.1]]) {
      m.push().translate(ex + x, sy, sz).rotate(0, 0, roll).translate(0, 0, 2.42 - (x - 2.6) * 0.06).rotate(0, tilt, 0)
        .scale(s, 0.12, 0.12).sphere(1, 6, 3).pop();
    }
    // The glove's cuff over the wrist, onto the heel of the hand (the palm is 1.15 thick and 3 tall there).
    m.skin(along([[hx - 1.2, 'arm_lower_R'], [hx + 0.5, 'hand_R']])).color(gloves)
      .sweep([at(hx - 3.1, 1.74, 1.8), at(hx - 1.5, 1.6, 1.72), at(hx - 0.6, 0.92, 1.56, 2.4), at(hx + 0.4, 0.55, 1.36, 3)], 8, [0, 0, 1], 'flat');
    // (the glove's wrist strap, pulled across the back of the wrist)
    m.skin(null).bone(A.bone('arm_lower_R')).color(ct ? TRIM : shade(gloves, 0.6))
      .sweep([at(hx - 2.75, 1.78, 1.84), at(hx - 2.0, 1.72, 1.8)], 10, [0, 0, 1], 'flat');
  }, 1, A.mirror);
  return b.build();
}

// One hand holding `curl` (GRIP_CURL, FLAT_CURL or a fitted one), on its hand bone; left:
// the left hand (the right one mirrored). team: 'T' or 'CT'.
// Hands `s` (0 left, 1 right) with this key are alike: one mesh for the weapons that share it.
export const handKey = (s, curl) => `${s} ${curl.cy.toFixed(2)} ${curl.r.toFixed(2)}`;

export function buildHand(team, curl = GRIP_CURL, left = false, variant = 0) {
  const L = lookOf(team, variant), gloves = glovesOf(team, L);
  const skin = finish(L.skin || SKIN, FINISH.SKIN);
  const fingers = team === 'T' ? skin : gloves;
  const b = new MeshBuilder().bevel(0.3);
  if (left) {
    b.scale(1, -1, 1);
    b.boneMap = A.mirror;
  }
  const [hx, sy, sz] = bind('hand_R');
  b.color(gloves).bone(A.bone('hand_R')).push().translate(hx, sy, sz);
  // Palm toward +y: the back of the hand widening from the wrist to the knuckles, within the
  // rounded box it was (a ball of the thumb on the palm's side went into grenades and bullpups).
  b.sweep([{ at: [0.15, -0.05, -0.05], a: 1.3, b: 0.56, n: 3 }, { at: [1.7, -0.05, -0.05], a: 1.46, b: 0.58, n: 3 },
    { at: [3.05, -0.05, -0.05], a: 1.5, b: 0.52, n: 3 }], 8, [0, 1, 0]);
  if (team === 'T') b.color(shade(gloves, 0.6)).rbox(0.7, 1.25, 3.1, 0.25, 0.7, -0.05, -0.05, 1); // strap
  else b.color(TRIM).rbox(1.6, 0.4, 2.2, 0.18, 2.3, -0.62, -0.05, 1); // knuckle pad
  const j = fingerJoints(curl);
  j.fingers.forEach((p, i) => {
    const r = j.radius[i];
    b.color(gloves);
    segment(b, p[0], p[1], r);
    b.color(fingers);
    segment(b, p[1], p[2], r * 0.95);
    segment(b, p[2], p[3], r * 0.88, 2);
  });
  b.color(gloves);
  segment(b, j.thumb[0], j.thumb[1], 0.42);
  b.color(fingers);
  segment(b, j.thumb[1], j.thumb[2], 0.37, 2);
  b.pop();
  return b.build();
}
