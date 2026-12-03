// Measures the player models (client/models/players.js) against a man's proportions, so a
// change to the bodies is judged by numbers as well as by eye (tools/model_sheet.js shows them):
//
// deno run --allow-read tools/model_measure.js
//
// Everything is read from the built meshes in their bind pose (a T-pose: the arms along y,
// x forward, z up, feet at 0) and the skeleton's joints, as a share of the figure's height to
// the crown, beside the same share of a man 175.6 cm tall (approx., written from memory and not
// yet checked against the data: means of US Army men, ANSUR II, and Drillis and Contini's
// segment lengths; limb widths are circumferences / pi; the shoulder joints are compared with
// the breadth across the acromion tips, which lie outside the joints' centers; the shoulder's
// top under the chin is the chin's height less the acromion's).
// The models wear clothes, so widths a little over 1 are right (a loose sleeve adds 1-3 cm,
// a plate carrier 3-6 cm of depth); "!" marks a ratio under 0.8 or over 1.3.

import { buildPlayer } from '../client/models/players.js';
import { PLAYER_SKELETON as S } from '../client/anim/skeleton.js';
import { MESH_STRIDE } from '../client/gl/meshkit.js';

const MAN = 175.6; // cm
// [name, a man's measure in cm]
const REF = {
  'head height (chin to crown)': 23.0, 'head breadth': 15.5, 'head length': 19.8, 'shoulder joints apart': 40.5,
  'shoulders across the deltoids': 50.0, 'chest breadth': 33.5, 'chest depth': 25.5, 'waist breadth': 32.0, 'waist depth': 24.0,
  'hips across': 35.5, 'upper arm length': 32.7, 'forearm length': 25.6, 'thigh length': 43.0, 'shin length': 43.2,
  'upper arm width': 10.5, 'forearm width': 9.5, 'wrist width (glove cuff)': 5.6, 'thigh width': 19.0, 'knee width': 12.0, 'calf width': 12.3,
  'hand breadth': 9.0, 'foot length': 27.0, 'shoulder top below the chin': 8.2,
};

const joint = (name) => {
  const i = S.index[name] ?? S.names.indexOf(name);
  return [S.bind[i * 3], S.bind[i * 3 + 1], S.bind[i * 3 + 2]];
};

// The extent of the mesh where the plane axis = c cuts it: [x, y, z] spans of the points where
// its triangles' edges cross the plane, of the triangles keep(point, bone) accepts.
function section(m, axis, c, keep = () => true) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], P = m.positions;
  for (let t = 0; t < m.count; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = (t + e) * 3, b = (t + (e + 1) % 3) * 3, da = P[a + axis] - c, db = P[b + axis] - c;
      if (da * db > 0 || da === db) continue;
      const f = da / (da - db), p = [0, 1, 2].map((k) => P[a + k] + (P[b + k] - P[a + k]) * f);
      if (!keep(p, m.bone[t])) continue;
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], p[k]);
        hi[k] = Math.max(hi[k], p[k]);
      }
    }
  }
  return Object.assign([0, 1, 2].map((k) => Math.max(0, hi[k] - lo[k])), { hi });
}

function measure(team, helmet) {
  const built = buildPlayer(team, helmet);
  const u8 = new Uint8Array(built.data), bone = new Uint8Array(built.count);
  for (let v = 0; v < built.count; v++) bone[v] = u8[v * MESH_STRIDE + 15];
  const m = { ...built, bone };
  const B = (name) => S.index[name] ?? S.names.indexOf(name);
  const head = B('head_0'), hand = B('hand_L'), ankle = B('ankle_L');
  const arm = new Set([B('clavicle_L'), B('arm_upper_L'), B('arm_lower_L'), B('hand_L')]);
  const leg = new Set([B('leg_upper_L'), B('leg_lower_L'), B('ankle_L')]);
  if (helmet) return { ...measure(team, false), helmet: true }; // (the head and body under the helmet are the same)
  let crown = 0, chin = Infinity;
  for (let v = 0; v < m.count; v++) {
    const x = m.positions[v * 3], y = m.positions[v * 3 + 1], z = m.positions[v * 3 + 2];
    if (bone[v] !== head) continue;
    crown = Math.max(crown, z);
    if (x > 2.5 && Math.abs(y) < 1.5) chin = Math.min(chin, z);
  }
  const skull = section(m, 2, 66.5, (_p, b) => b === head); // (above the ears and the eyes)
  const [, sy, sz] = joint('arm_upper_L'), [, ey] = joint('arm_lower_L'), [, hy] = joint('hand_L');
  const [, , kz] = joint('leg_lower_L'), [, , az] = joint('ankle_L'), [, , hz] = joint('leg_upper_L');
  const onArm = (p, b) => arm.has(b) && Math.abs(p[2] - sz) < 7, onLeg = (p, b) => leg.has(b) && p[1] > 0;
  const width = (s, a, b) => (s[a] + s[b]) / 2; // (the mean of two widths across a limb)
  const upper = section(m, 1, sy + 5, onArm), fore = section(m, 1, ey + 3.2, onArm), wrist = section(m, 1, hy - 0.9, onArm);
  const atJoint = section(m, 1, sy + 1, onArm);
  const chest = section(m, 2, 50), waist = section(m, 2, 42), hips = section(m, 2, 35);
  const thigh = section(m, 2, 30, onLeg), knee = section(m, 2, kz, onLeg), calf = section(m, 2, 15.5, onLeg);
  const handBox = section(m, 1, hy + 1.6, (_p, b) => b === hand), foot = section(m, 1, joint('ankle_L')[1], (_p, b) => b === ankle);
  const units = {
    'head height (chin to crown)': crown - chin, 'head breadth': skull[1], 'head length': skull[0],
    'shoulder joints apart': 2 * sy, 'shoulders across the deltoids': 2 * (sy + atJoint[2] / 2),
    'chest breadth': chest[1], 'chest depth': chest[0], 'waist breadth': waist[1], 'waist depth': waist[0], 'hips across': hips[1],
    'upper arm length': ey - sy, 'forearm length': hy - ey, 'thigh length': hz - kz, 'shin length': kz - az,
    'upper arm width': width(upper, 0, 2), 'forearm width': width(fore, 0, 2), 'wrist width (glove cuff)': width(wrist, 0, 2),
    'thigh width': width(thigh, 0, 1), 'knee width': width(knee, 0, 1), 'calf width': width(calf, 0, 1),
    'hand breadth': Math.max(handBox[0], handBox[2]), 'foot length': foot[0],
    'shoulder top below the chin': chin - section(m, 1, sy, (p) => Math.abs(p[2] - sz) < 7).hi[2], // (over the joint, clothes and straps included)
  };
  return { crown, units };
}

const figures = [['T', false], ['CT', true]].map(([team, helmet]) => [team, measure(team, helmet)]);
const pad = (s, n) => String(s).padEnd(n);
console.log(`${pad('', 30)}${pad('man', 8)}${figures.map(([t]) => pad(`${t} units`, 10) + pad(`${t} ratio`, 10)).join('')}`);
for (const [name, cm] of Object.entries(REF)) {
  const share = cm / MAN;
  let row = `${pad(name, 30)}${pad(`${(share * 100).toFixed(1)}%`, 8)}`;
  for (const [, f] of figures) {
    const u = f.units[name], r = u / f.crown / share;
    row += pad(u.toFixed(1), 10) + pad(`${r.toFixed(2)}${r < 0.8 || r > 1.3 ? ' !' : ''}`, 10);
  }
  console.log(row);
}
console.log(`(height to the crown: ${figures.map(([t, f]) => `${t} ${f.crown.toFixed(1)}`).join(', ')} units; ` +
  `a man's share in % of his height; ratio = the model's share / the man's)`);
