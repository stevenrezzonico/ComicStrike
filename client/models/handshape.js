// The shape of a hand around what it holds: where the finger and thumb joints lie for a curl
// (fingerJoints) and the rounded segment a joint is drawn as. Shared by the first-person hands
// (client/models/arms.js, fitted per gun by client/anim/handfit.js) and the third-person
// players' hands (client/models/players.js). Units are inches, as the guns'.

export const HAND_GRIP = 1.8;
export const HAND_GRIP_IN = 1.25;

// Curls: the held object's section in each finger's plane, in the hand frame (x from the
// wrist along the hand, y toward the object, z up): an oval centered `cy` in from the
// palm's axis and cx ahead of the wrist (default HAND_GRIP), sliding `slope` along x per
// unit of z (an object lying across the hand at a slant), half-size r across (y) and rx
// along the hand (x, default r); r 0 is a flat hand. The thumb runs along the far side
// of a thin object (a grip), the near side of a big one, or forward along the near side
// (`thumb`: 'side' / 'near' / 'forward'; by r when unset). client/anim/handfit.js fits them to
// each gun.
export const GRIP_CURL = { cy: HAND_GRIP_IN, r: 0.6, rx: 0.85 }; // a pistol grip (deeper than wide)
export const FLAT_CURL = { cy: 0, r: 0, rx: 0 };

// Each finger: its height, thickness and length share. Joints: the knuckle, then three
// segments (the first reaching the curl, the others along it).
const FINGERS = [[1.0, 0.36, 1], [0.33, 0.37, 1.04], [-0.33, 0.35, 0.97], [-0.95, 0.31, 0.84]];
const KNUCKLE = [3.35, 0.2];
const SEGMENTS = [1.15, 0.95]; // middle and outer joint lengths (the index finger)
const CLEARANCE = 0.08; // between a finger's surface and the object

// The finger and thumb joints of a right hand holding `curl`, in the hand frame:
// { fingers: [[knuckle, a, b, tip] per finger], thumb: [base, mid, tip], radius per finger }.
export function fingerJoints(curl) {
  const fingers = FINGERS.map(([z, r, k]) => {
    if (!curl.r) {
      return [[KNUCKLE[0], KNUCKLE[1], z], [KNUCKLE[0] + 1.2 * k, 0.25, z], [KNUCKLE[0] + 2.35 * k, 0.3, z],
        [KNUCKLE[0] + 3.2 * k, 0.32, z]];
    }
    const cx = (curl.cx ?? HAND_GRIP) + (curl.slope || 0) * z, cy = curl.cy;
    const ry = curl.r + r + CLEARANCE, rx = (curl.rx ?? curl.r) + r + CLEARANCE;
    // Around the object from a little past the knuckle's side, as far as the joints reach.
    const a0 = Math.atan2((KNUCKLE[1] - cy) / ry, (KNUCKLE[0] - cx) / rx) + 40 * Math.PI / 180;
    const rad = (rx + ry) / 2, a1 = a0 + SEGMENTS[0] * k / rad, a2 = a1 + SEGMENTS[1] * k / rad;
    const at = (a) => [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry, z];
    return [[KNUCKLE[0], KNUCKLE[1], z], at(a0), at(a1), at(a2)];
  });
  let thumb;
  const side = curl.thumb ? curl.thumb === 'side' : curl.r <= 0.8;
  if (curl.thumb === 'forward') thumb = [[0.9, 0.45, 1.2], [2.1, 0.85, 1.55], [3.3, 0.95, 1.5]]; // along the near side
  else if (!curl.r) thumb = [[0.9, 0.45, 1.2], [1.9, 0.9, 1.9], [2.8, 1.0, 2.2]];
  else if (side) { // along the far side, above the fingers (a grip: the frame's side)
    const y = curl.cy + curl.r + 0.42;
    thumb = [[0.9, 0.45, 1.2], [2.0, y, 1.5], [3.1, y + 0.05, 1.45]];
  } else { // up the near side of a big object and forward along it (+z: toward a muzzle)
    const rad = (curl.rx ?? curl.r) + 0.45, ry = curl.r + 0.45, cy = curl.cy;
    const cx = (z) => (curl.cx ?? HAND_GRIP) + (curl.slope || 0) * z;
    thumb = [[0.9, 0.45, 1.2], [cx(2.1) - rad * 0.86, cy + ry * 0.12, 2.1], [cx(3.3) - rad * 0.78, cy + ry * 0.36, 3.3]];
  }
  return { fingers, thumb, radius: FINGERS.map((f) => f[1]) };
}

// A rounded segment from a to b (points [x, y, z]), radius r, `seg` sides: a finger joint.
export function segment(m, a, b, r, caps = 1, seg = 8) {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const len = Math.hypot(dx, dy, dz);
  const yaw = Math.atan2(dy, dx) * 180 / Math.PI, pitch = 90 - Math.asin(dz / len) * 180 / Math.PI;
  return m.push().translate(...a).rotate(pitch, yaw).translate(0, 0, -r * 0.6).capsule(r, len + r * 1.2, seg, caps).pop();
}
