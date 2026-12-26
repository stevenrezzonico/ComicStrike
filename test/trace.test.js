import assert from 'node:assert/strict';
import { CollisionWorld, Trace, traceHull, lineClear, HULL_POINT } from '../shared/trace.js';
import { loadMap, seeded } from './harness.js';

Deno.test('trace: lineClear says what the whole trace says, on a map of many brush entities', () => {
  const world = CollisionWorld.fromBSP(loadMap('cs_polaris')), rnd = seeded(5), tr = new Trace();
  const b = loadMap('cs_polaris').entities.filter((e) => e.classname.startsWith('info_player')).map((e) => e.origin.split(' ').map(Number));
  const near = () => b[Math.floor(rnd() * b.length)].map((v, i) => v + (rnd() - 0.5) * (i < 2 ? 1500 : 60));
  let clear = 0, byEntity = 0;
  for (let i = 0; i < 4000; i++) {
    const p = near(), q = near();
    traceHull(world, HULL_POINT, ...p, ...q, tr);
    assert.equal(lineClear(world, ...p, ...q), tr.fraction >= 1, `${p} to ${q}`);
    if (tr.fraction >= 1) clear++;
    else if (tr.ent > 0) byEntity++;
  }
  assert.ok(clear > 100 && byEntity > 100, `${clear} clear, ${byEntity} stopped by a brush entity`);
});
