import assert from 'node:assert/strict';
import { buildPlayer, VARIANT_COUNT, LOD_FAR } from '../client/models/players.js';
import { buildHand } from '../client/models/arms.js';
import { indexMesh } from '../client/gl/meshkit.js';
import { WEAPONS } from '../shared/weapons.js';

Deno.test('meshworker: every body it owes, and hands for every weapon, the bytes the page would build', async () => {
  const w = new Worker(new URL('../client/meshworker.js', import.meta.url), { type: 'module' });
  const bodies = [], hands = [], weapons = WEAPONS.filter(Boolean).length;
  await new Promise((done, fail) => {
    w.onerror = fail;
    w.onmessage = (e) => {
      (e.data.body ? bodies : hands).push(e.data);
      if (bodies.length === (VARIANT_COUNT - 1) * 9 && hands.length === weapons) done();
    };
    w.postMessage({ team: 'CT', variant: 1 });
  });
  w.terminate();
  const same = (m, built) => {
    const ix = indexMesh(built.data, built.count);
    assert.deepEqual([m.vertexCount, m.bones], [ix.vertexCount, ix.bones]);
    assert.ok(m.vertices.every((b, i) => b === ix.vertices[i]) && m.indices.every((b, i) => b === ix.indices[i]));
    assert.equal(m.indices.length, ix.indices.length);
  };
  const far = bodies.find((b) => b.body === 'CTH' && b.variant === 2 && b.level === LOD_FAR);
  same(far.mesh, buildPlayer('CT', true, LOD_FAR, 2));
  assert.ok(hands[0].meshes[0] && hands[0].meshes[1], 'a look\'s first weapon brings both its hands');
  same(hands[0].meshes[0], buildHand('CT', hands[0].curls[0], true, 1));
});
