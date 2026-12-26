// Meshes built off the page's thread, which would otherwise build them during a game: a body
// takes 5-40 ms on a laptop (18 of them after the page's start), a weapon's two hands 5-15 ms
// as it is first drawn from its holster, several dropped frames on a slow CPU.
// Out, at once: { body: 'T' | 'CT' | 'CTH', variant, level, mesh } for every look of the bodies
// but the first (client/gl/playermodels.js addBody).
// In: { team: 'T' | 'CT', variant }: a look of the first-person hands. Out, for each weapon:
// { hands: weapon id, team, variant, curls, meshes: [left, right] } (client/gl/viewmodel.js
// addHands); a mesh is null where the look's last one with its handKey was already sent.

import { buildPlayer, VARIANT_COUNT, LOD_NEAR, LOD_MID, LOD_FAR } from './models/players.js';
import { buildHand, handKey } from './models/arms.js';
import { buildGun } from './models/guns.js';
import { indexMesh } from './gl/meshkit.js';
import { fitHands } from './anim/handfit.js';
import { WEAPONS } from '../shared/weapons.js';

const curls = []; // per weapon id, fitted once for every look

// Only the bytes used (indexMesh leaves its array as long as the unindexed mesh).
function indexed(built) {
  const m = indexMesh(built.data, built.count);
  m.vertices = m.vertices.slice();
  return m;
}
const buffers = (m) => (m ? [m.vertices.buffer, m.indices.buffer] : []);

onmessage = (e) => {
  const { team, variant } = e.data, sent = new Set();
  WEAPONS.forEach((w, id) => {
    if (!w) return;
    curls[id] ||= fitHands(id, buildGun(w.name));
    const meshes = curls[id].map((c, s) => {
      const key = handKey(s, c);
      if (sent.has(key)) return null;
      sent.add(key);
      return indexed(buildHand(team, c, s === 0, variant));
    });
    postMessage({ hands: id, team, variant, curls: curls[id], meshes }, meshes.flatMap(buffers));
  });
};

for (let variant = 1; variant < VARIANT_COUNT; variant++) {
  for (const body of ['T', 'CT', 'CTH']) {
    for (const level of [LOD_FAR, LOD_MID, LOD_NEAR]) {
      const mesh = indexed(buildPlayer(body === 'T' ? 'T' : 'CT', body === 'CTH', level, variant));
      postMessage({ body, variant, level, mesh }, buffers(mesh));
    }
  }
}
