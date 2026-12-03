// First-person arms on the view arm rig (client/anim/skeleton.js ARMS_SKELETON), built
// in its bind pose: arms pointing forward, palms facing in. Sleeves and gloves in the
// team's colors (client/models/players.js): the T's jacket sleeves and fingerless
// gloves, the CT's navy sleeves and black gloves. Sleeves taper to the wrist with a
// rolled end and a few fold marks (buildArms). Hands are their own meshes (buildHand),
// shaped around what they hold: a rounded palm, four jointed fingers curled from the
// knuckles around the front of the held object to its far side, the thumb along it; the
// curl is fitted to the object (a pistol grip, a handguard, the other hand), so fingers
// never pass through it. A held object's center sits HAND_GRIP ahead of the wrist and
// HAND_GRIP_IN in from the palm's axis (client/anim/viewanim.js places hands by these).

import { MeshBuilder, FINISH, finish, shade } from '../gl/meshkit.js';
import { ARMS_SKELETON as A } from '../anim/skeleton.js';
import { LOOKS, SKIN } from './players.js';
import { HAND_GRIP, HAND_GRIP_IN, GRIP_CURL, FLAT_CURL, fingerJoints, segment } from './handshape.js';

export { HAND_GRIP, HAND_GRIP_IN, GRIP_CURL, FLAT_CURL, fingerJoints };

const bind = (name) => {
  const i = A.bone(name);
  return [A.bind[i * 3], A.bind[i * 3 + 1], A.bind[i * 3 + 2]];
};

// Sleeves of both arms. team: 'T' or 'CT'.
export function buildArms(team) {
  const L = LOOKS[team];
  const b = new MeshBuilder().bevel(0.3);
  b.mirror((m) => {
    // The right arm (y < 0); the mirror makes the left.
    const [sx, sy, sz] = bind('arm_upper_R'), [ex] = bind('arm_lower_R'), [hx] = bind('hand_R');
    m.color(L.jacket).bone(A.bone('arm_upper_R')).push().translate(sx - 2, sy, sz).rotate(90)
      .capsule(2.6, ex - sx + 3, 12, 2).pop();
    // Forearm: a sleeve bulging below the elbow, tapering to a rolled end at the wrist.
    const fl = hx - ex - 1.4;
    m.bone(A.bone('arm_lower_R')).push().translate(ex - 0.5, sy, sz).rotate(90)
      .lathe([[2.35, 0], [2.5, fl * 0.3], [2.15, fl * 0.75], [1.95, fl]], 12).pop();
    m.color(shade(L.jacket, 1.18)).push().translate(ex - 0.5 + fl - 1.1, sy, sz).rotate(90)
      .lathe([[1.98, 0], [2.2, 0.3], [2.2, 0.9], [1.95, 1.2]], 12).pop();
    // Fold marks: thin lens shapes on the sleeve's top and outer side, below the elbow;
    // their outlines print as crease strokes.
    m.color(shade(L.jacket, 0.78));
    for (const [at, roll, tilt, s] of [[2.2, 15, 25, 1.5], [4.2, 70, -20, 1.3], [6.4, -25, 30, 1.1]]) {
      m.push().translate(ex + at, sy, sz).rotate(0, 0, roll).translate(0, 0, 2.3).rotate(0, tilt, 0)
        .scale(s, 0.12, 0.12).sphere(1, 6, 3).pop();
    }
    // Glove cuff over the wrist.
    m.color(L.gloves).push().translate(hx - 2.1, sy, sz).rotate(90).lathe([[1.85, 0], [1.98, 0.4], [1.78, 2.6]], 12).pop();
  }, 1, A.mirror);
  return b.build();
}

// One hand holding `curl` (GRIP_CURL, FLAT_CURL or a fitted one), on its hand bone; left:
// the left hand (the right one mirrored). team: 'T' or 'CT'.
export function buildHand(team, curl = GRIP_CURL, left = false) {
  const L = LOOKS[team];
  const skin = finish(SKIN, FINISH.SKIN);
  const fingers = team === 'T' ? skin : L.gloves;
  const b = new MeshBuilder().bevel(0.3);
  if (left) {
    b.scale(1, -1, 1);
    b.boneMap = A.mirror;
  }
  const [hx, sy, sz] = bind('hand_R');
  b.color(L.gloves).bone(A.bone('hand_R')).push().translate(hx, sy, sz);
  // Palm toward +y.
  b.rbox(3.6, 1.15, 3.0, 0.5, 1.75, -0.05, -0.05);
  if (team === 'T') b.color(shade(L.gloves, 1.45)).rbox(0.7, 1.25, 3.1, 0.25, 0.7, -0.05, -0.05, 1); // strap
  else b.color(shade(L.gloves, 1.6)).rbox(1.6, 0.4, 2.2, 0.18, 2.3, -0.62, -0.05, 1); // knuckle pad
  const j = fingerJoints(curl);
  j.fingers.forEach((p, i) => {
    const r = j.radius[i];
    b.color(L.gloves);
    segment(b, p[0], p[1], r);
    b.color(fingers);
    segment(b, p[1], p[2], r * 0.95);
    segment(b, p[2], p[3], r * 0.88, 2);
  });
  b.color(L.gloves);
  segment(b, j.thumb[0], j.thumb[1], 0.42);
  b.color(fingers);
  segment(b, j.thumb[1], j.thumb[2], 0.37, 2);
  b.pop();
  return b.build();
}
