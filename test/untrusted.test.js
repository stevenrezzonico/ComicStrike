// Maps from outside (a player's own file, a room on the server): validateBSP must turn away
// every file the engine could not run safely, and a file it lets through must play.
import assert from 'node:assert/strict';
import { parseBSP, parseUntrustedBSP, validateBSP, BSP_LIMITS, CONTENTS_EMPTY, CONTENTS_WATER } from '../shared/bsp.js';
import {
  Trace, traceHull, pointContents, CollisionWorld, HULL_POINT, HULL_STAND, HULL_DUCK, hullFits, fitSearch, fitsNearA, rotationFromAngles,
} from '../shared/trace.js';
import { box } from '../shared/bspwriter.js';
import { PS_ORIGIN } from '../shared/pmove.js';
import { yard, seeded, walker } from './harness.js';
import { Host } from '../server/host.js';

const MAPS = new URL('../maps/', import.meta.url);
const PLAYGROUND = Deno.readFileSync(new URL('de_playground.bsp', MAPS)); // tracked: always there

Deno.test('every map in maps/ passes the checks', () => {
  for (const e of Deno.readDirSync(MAPS)) {
    if (!e.name.endsWith('.bsp')) continue;
    assert.doesNotThrow(() => parseUntrustedBSP(Deno.readFileSync(new URL(e.name, MAPS)).buffer), e.name);
  }
});

Deno.test('broken indices, cycles, deep trees and far coordinates are turned away', () => {
  const fresh = () => parseBSP(PLAYGROUND.slice().buffer);
  const cases = {
    'node child out of range': (b) => { b.nodesI16[2] = b.numNodes; },
    'node cycle': (b) => { b.nodesI16[1 * 12 + 2] = 0; b.nodesI16[2] = 1; },
    'self loop': (b) => { b.clipnodesI16[2] = 0; },
    'clipnode contents': (b) => { b.clipnodesI16[2] = -40; },
    'leaf out of range': (b) => { b.nodesI16[3] = -b.numLeaves - 1; },
    'edge vertex': (b) => { b.edges[0] = 65535; },
    'surfedge': (b) => { b.surfedges[0] = 1e6; },
    'face texinfo': (b) => { b.facesI16[5] = b.numTexinfo; },
    'face edges': (b) => { b.facesI16[4] = 2; },
    'far vertex': (b) => { b.vertices[0] = 1e6; },
    'nan vertex': (b) => { b.vertices[1] = NaN; },
    'texinfo texture': (b) => { b.texinfoI[8] = b.numTextures; },
    'model head node': (b) => { b.modelsI[9] = b.numNodes; },
    'entity model': (b) => { b.entities.push({ classname: 'func_wall', model: `*${b.numModels}` }); },
    'infinite key': (b) => { b.entities.push({ classname: 'func_breakable', explodemagnitude: '1e39' }); },
    'overflowing key': (b) => { b.entities.push({ classname: 'func_door', speed: '1e999' }); },
    'huge vector': (b) => { b.entities.push({ classname: 'light', origin: '0 1e40 0' }); },
    'tabbed vector': (b) => { b.entities.push({ classname: 'info_player_start', origin: '0\t1e39\t0' }); },
    'huge fourth word': (b) => { b.entities.push({ classname: 'light', _light: ' 255 255 255 1e39' }); },
    'model named twice': (b) => { b.entities.push({ classname: 'func_wall', model: '*1' }); },
    'leaf faces': (b) => { b.leavesI16[1 * 14 + 11] = b.marksurfaces.length + 1; },
    'shared surfedges': (b) => {
      for (let f = 0; f < b.numFaces; f++) { b.facesI32[f * 5 + 1] = 0; b.facesI16[f * 10 + 4] = 200; }
    },
    'overlapping node faces': (b) => {
      for (let i = 0; i < 2; i++) { b.nodesI16[i * 12 + 10] = 0; b.nodesI16[i * 12 + 11] = b.numFaces; }
    },
    'long name': (b) => { b.entities.push({ classname: 'trigger_relay', targetname: 'n'.repeat(BSP_LIMITS.name + 1) }); },
    'long relay key': (b) => { b.entities.push({ classname: 'multi_manager', ['n'.repeat(BSP_LIMITS.name + 1)]: '0' }); },
    'model 0 leaf count': (b) => { b.modelsI[13] = b.numLeaves; },
  };
  assert.doesNotThrow(() => validateBSP(fresh()));
  const words = fresh();
  words.entities.push({ classname: 'trigger_relay', targetname: '1door', target: 'Infinity_room', delay: '0.5' });
  assert.doesNotThrow(() => validateBSP(words), 'names that start with digits or spell numbers are words');
  for (const [what, spoil] of Object.entries(cases)) {
    const b = fresh();
    spoil(b);
    assert.throws(() => validateBSP(b), /^Error: bsp: /, what);
  }
  const deep = fresh();
  assert.throws(() => validateBSP(deep, { ...BSP_LIMITS, depth: 3 }), /too deep/);
  assert.throws(() => validateBSP(fresh(), { ...BSP_LIMITS, models: 2 }), /too many models/);
  assert.throws(() => validateBSP(fresh(), { ...BSP_LIMITS, headSquares: 100 }), /too deep together/);
  const { entityBytes: _, ...rest } = BSP_LIMITS;
  assert.doesNotThrow(() => parseBSP(PLAYGROUND.slice().buffer, { ...rest, entityBytes: 1 << 20 }));
  assert.throws(() => parseBSP(PLAYGROUND.slice().buffer, { ...rest, entityBytes: 100 }), /entity text is too long/);
  assert.throws(() => parseUntrustedBSP(new Uint8Array(64).buffer), /bsp: /, 'not a map');
});

// Each node's levels count wherever it is met: a chain written children first (allowed:
// compilers share subtrees) passed at any depth, and a trace across one past the limit hung.
// A hull 0 node with two parents made the client's per-frame walk exponential.
Deno.test('a tree written children first is held to the depth, and nodes are not shared', () => {
  const fresh = () => parseBSP(PLAYGROUND.slice().buffer);
  assert.doesNotThrow(() => validateBSP(fresh(), { ...BSP_LIMITS, depth: 30 }));
  const chain = fresh();
  for (let k = 0; k < 40; k++) { // clipnode k's child is k - 1
    chain.clipnodesI16[k * 4 + 2] = k ? k - 1 : -1;
    chain.clipnodesI16[k * 4 + 3] = -2;
  }
  assert.throws(() => validateBSP(chain, { ...BSP_LIMITS, depth: 30 }), /clipnode tree too deep/);
  const shared = fresh();
  let i = 0;
  while (shared.nodesI16[i * 12 + 2] < 0 || shared.nodesI16[i * 12 + 3] < 0) i++; // a node over two nodes
  shared.nodesI16[i * 12 + 3] = shared.nodesI16[i * 12 + 2];
  assert.throws(() => validateBSP(shared), /node \d+ shared/);
});

// A trace may walk every model whose bounds it meets: 511 models on one 256-deep chain were
// 131k nodes a trace. Their levels, summed per hull, are held to BSP_LIMITS.heads, and the
// water volumes are tested by their bounds before their trees.
Deno.test('model trees too deep together are turned away, and volumes are met by their bounds first', () => {
  const fresh = () => parseBSP(PLAYGROUND.slice().buffer);
  const L = { ...BSP_LIMITS, heads: 182 }; // the playground's own most, hulls 1-3
  assert.doesNotThrow(() => validateBSP(fresh(), L));
  const shared = fresh();
  for (let m = 1; m < shared.numModels; m++) shared.modelsI[m * 16 + 10] = shared.modelsI[10]; // hull 1: the world's tree
  assert.throws(() => validateBSP(shared, L), /hull 1 model trees too deep together/);

  const world = CollisionWorld.fromBSP(parseUntrustedBSP(PLAYGROUND.slice().buffer));
  const B = world.bounds, j = world.water[0] * 6;
  let p = null; // a point in the pool, on a 16-unit grid of the volume's bounds
  for (let x = B[j]; x <= B[j + 3] && !p; x += 16) {
    for (let y = B[j + 1]; y <= B[j + 4] && !p; y += 16) {
      for (let z = B[j + 2]; z <= B[j + 5] && !p; z += 16) if (pointContents(world, x, y, z) === CONTENTS_WATER) p = [x, y, z];
    }
  }
  assert.ok(p, 'water in the pool');
  for (const k of [0, 3]) B[j + k] += 4096; // the bounds moved off: the tree is no longer asked
  assert.equal(pointContents(world, p[0], p[1], p[2]), CONTENTS_EMPTY);
});

// Only a value's first words are numbers to the game: a value of millions of them was split
// and checked word by word (seconds on the server's thread at every room upload).
Deno.test('a huge entity value is turned away at once', () => {
  const b = parseBSP(PLAYGROUND.slice().buffer);
  b.entities.push({ classname: 'info_target', message: '1 '.repeat(4e6) });
  const t0 = performance.now();
  assert.throws(() => validateBSP(b), /entity key message too long/);
  assert.ok(performance.now() - t0 < 100, `${performance.now() - t0} ms`);
});

// A trace toward an infinite point (setpos 1e39 is Infinity as a float32) gets NaN fractions;
// backing out of the solid compared NaN < 0 and never ended, freezing every game.
Deno.test('a trace toward an infinite or NaN point ends', () => {
  const log = console.log;
  console.log = () => {};
  try {
    const host = new Host({ loadMap: () => parseBSP(PLAYGROUND.slice().buffer), listMaps: () => ['x'], readCfg: () => null, print: () => {} });
    host.start('x');
    const tr = new Trace();
    for (const hull of [HULL_POINT, HULL_STAND]) {
      for (const end of [Infinity, -Infinity, NaN]) traceHull(host.game.world, hull, 0, 0, 64, 0, end, 64, tr);
    }
  } finally {
    console.log = log;
  }
});

// Random bytes changed in the playground: each file is turned away or plays 200 ticks with
// bots, no tick failing (a tick that throws is caught by Host.step and reported).
Deno.test('fuzz: a mangled map is refused or plays', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
  const realError = console.error;
  let errors = 0, played = 0;
  console.error = () => errors++;
  const log = console.log;
  console.log = () => {};
  try {
    for (let n = 0; n < 24; n++) {
      const bytes = PLAYGROUND.slice();
      for (let i = 1 + Math.floor(rnd() * 20); i > 0; i--) bytes[Math.floor(rnd() * bytes.length)] = Math.floor(rnd() * 256);
      let bsp;
      try {
        bsp = parseUntrustedBSP(bytes.buffer);
      } catch {
        continue;
      }
      const host = new Host({ loadMap: () => bsp, listMaps: () => ['x'], readCfg: () => null, print: () => {} });
      host.start('x');
      host.con.exec('bot_quota 4');
      for (let t = 0; t < 200; t++) host.step(host.game);
      played++;
    }
  } finally {
    console.error = realError;
    console.log = log;
  }
  assert.ok(played > 3, `some files got through (${played})`);
  assert.equal(errors, 0, 'no tick failed');
});

// Each leaf's faces are walked every frame it is in view: 1,497 leaves naming all 65,535
// marksurfaces were 311 ms a frame.
Deno.test('leaves do not share marksurfaces', () => {
  const b = parseBSP(Deno.readFileSync(new URL('cs_polaris.bsp', MAPS)).buffer); // (ours with visibility: it has some)
  assert.doesNotThrow(() => validateBSP(b));
  for (const i of [1, 2]) {
    b.leavesI16[i * 14 + 10] = 0;
    b.leavesI16[i * 14 + 11] = b.marksurfaces.length;
  }
  assert.throws(() => validateBSP(b), /leaves share faces/);
});

Deno.test('fitsNearA answers as the full trace does, and gives up after its walks', () => {
  const bsp = parseBSP(PLAYGROUND.slice().buffer), world = CollisionWorld.fromBSP(bsp), rand = seeded(5), A = new Float64Array(3);
  for (let i = 1; i < world.ents.length; i += 2) { // half of the entities turned
    const e = world.ents[i];
    world.setTransform(i, e.ox, e.oy, e.oz, rotationFromAngles(0, i * 23, 0));
  }
  let solid = 0;
  for (let n = 0; n < 6000; n++) {
    const e = n % world.ents.length, B = world.bounds;
    for (let k = 0; k < 3; k++) {
      const lo = e ? B[e * 6 + k] : bsp.modelsF[k], hi = e ? B[e * 6 + 3 + k] : bsp.modelsF[3 + k];
      A[k] = lo - 20 + rand() * (hi - lo + 40);
    }
    const hull = [HULL_POINT, HULL_STAND, HULL_DUCK][n % 3], fits = hullFits(world, hull, A[0], A[1], A[2]);
    if (n % 5 === 0) fitSearch();
    assert.equal(fitsNearA(world, hull, A), fits, `${A} hull ${hull}`);
    solid += fits ? 0 : 1;
  }
  assert.ok(solid > 500 && solid < 5500, `${solid} of 6000 solid`);
});

// A player inside hundreds of func_walls tried 109 places against every one, each command:
// 16 of them were 280 ms a tick, on a map with nothing crafted in it.
Deno.test('a player stuck in hundreds of brush entities walks a bounded number of trees', () => {
  const bsp = yard((map) => {
    for (let k = 0; k < 100; k++) map.brushEntity({ classname: 'func_wall' }, [box(-1000, -500, 20 + k * 0.01, 1000, 500, 120, 'steel')]);
  });
  const { game, c, run, put } = walker(bsp);
  put(0, 0, 0);
  // Every tree walked reads its entity's kind first.
  let reads = 0;
  for (let i = 1; i < game.world.ents.length; i++) {
    const e = game.world.ents[i], kind = e.kind;
    Object.defineProperty(e, 'kind', { get: () => (reads++, kind), configurable: true });
  }
  run(4);
  assert.ok(Math.abs(c.player.ps.f[PS_ORIGIN]) < 1, 'still stuck');
  assert.ok(reads / 4 < 109 * 100 / 4, `${reads / 4} entities a command`);
});
