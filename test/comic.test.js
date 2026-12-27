// The comic renderer's GL-free contracts: every scene shader writes the whole G-buffer,
// decals paint only the albedo, the flags agree between JS and GLSL, every material class
// has its ink, the per-map light level is a percentile of the lightmap, and the opaque
// bulk of the world draws with a shader that never discards.
import assert from 'node:assert/strict';
import {
  GBUFFER_SHADERS, WORLD_VS, WORLD_FS, WORLD_SOLID_FS, GLASS_VS, GLASS_DOTS_FS, DECAL_FS, SHADOW_FS, COMPOSITE_FS, INK_FS, INK_CELL_FS, INK_MASK_FS, INK_TILE, INK_CELL, INK_REACH, G_FLAGS,
} from '../client/gl/shaders.js';
import { FlashLights, MAX_FLASHES } from '../client/gl/flashes.js';
import { EffectDraws } from '../client/gl/skinned.js';
import { Blasts } from '../client/gl/blast.js';
import { clock } from '../client/clock.js';
import { boxWorld, BIG } from './worlds.js';
import { fullLight, cloudMap } from '../client/gl/renderer.js';
import { buildMapMesh, VERTEX_STRIDE, Atlas, ATLAS_MAX_H } from '../client/mapmesh.js';
import { parseBSP } from '../shared/bsp.js';
import { box } from '../shared/bspwriter.js';
import { yard, W } from './harness.js';
import { MAT, FLAG_ALPHATEST } from '../shared/materials.js';

const outputs = (src) => [...new Set([...src.matchAll(/layout\(location ?= ?(\d)\) out vec[24]/g)].map((m) => +m[1]))].sort();

// The outputs a shader keeps with DEPTH_PACKED defined or not.
const variant = (src, packed) => {
  const on = [true];
  const out = [];
  for (const line of src.split('\n')) {
    const t = line.trim();
    if (t === '#ifdef DEPTH_PACKED') on.push(packed);
    else if (t === '#ifndef DEPTH_PACKED') on.push(!packed);
    else if (t === '#else' && on.length > 1) on.push(!on.pop());
    else if (t === '#endif' && on.length > 1) on.pop();
    else if (on.every(Boolean)) out.push(line);
  }
  return out.join('\n');
};

Deno.test('comic: every G-buffer shader writes all three targets through gbuffer()', () => {
  for (const [name, src] of Object.entries(GBUFFER_SHADERS)) {
    // The depth target: a half float, or 24 bits of an RGBA8 where those are missing.
    for (const packed of [false, true]) assert.deepEqual(outputs(variant(src, packed)), [0, 1, 2], name);
    assert.match(variant(src, false), /layout\(location = 2\) out vec2 o_depth;/, name);
    assert.match(variant(src, true), /layout\(location = 2\) out vec4 o_depth;/, name);
    const main = src.slice(src.lastIndexOf('void main()'));
    assert.match(main, /gbuffer\(/, `${name} never calls gbuffer()`);
  }
  for (const src of [COMPOSITE_FS, INK_FS]) {
    const main = src.slice(src.indexOf('void main()'));
    assert.doesNotMatch(main, /\.a & G_|uvec4/, 'the print reads depth texels through DTEX only');
  }
  // The ink pass runs per G-buffer texel (or, r_ink_lowres, per canvas pixel at the texel
  // under it) and reads the normals; the composite per canvas pixel: the depth and flags from
  // the texel under it, the color plate and the ink filtered between texels at any other
  // render scale (texel for texel at the canvas's, and for an ink the canvas's size).
  const ink = INK_FS.slice(INK_FS.indexOf('void main()'));
  assert.match(ink, /ivec2 p = ivec2\(gl_FragCoord\.xy \* u_istep\);/);
  assert.match(ink, /ntex\(/);
  assert.match(ink, /o_ink = vec4\(edge/);
  // A far character's ring is as wide as the ink lines (in G-buffer texels).
  assert.match(ink, /int w = max\(1, int\(u_line \* u_gscale \+ 0\.5\)\);/);
  const comp = COMPOSITE_FS.slice(COMPOSITE_FS.indexOf('void main()'));
  assert.doesNotMatch(comp, /u_normal|ntex\(/, 'the composite needs no normals');
  assert.match(comp, /ivec2\(frag \* u_gscale\)/);
  assert.match(comp, /bool exact = u_gscale\.x == 1\.0;/);
  assert.match(comp, /exact \? texelFetch\(u_albedo[^\n]*: textureLod\(u_albedo/); // filtered between texels off the exact scale, through the mipmaps over 2x
  // The ink texel for texel at the canvas's own scale or when it is the canvas's size
  // (r_ink_lowres), else filtered.
  assert.match(comp, /bool inkExact = exact \|\| u_inklow > 0\.0;/);
  assert.match(comp, /inkExact \? texelFetch\(u_ink, ip[^\n]*: textureLod\(u_ink/);
  // Smooth ink (r_inkaa): only where the ink is read texel for texel, not filtered.
  assert.match(comp, /if \(inkExact && u_inkaa > 0\.0 && u_line > 0\.0\) edge = smoothInk\(ip, edge\);/);
  const smooth = COMPOSITE_FS.slice(COMPOSITE_FS.indexOf('float smoothInk('), COMPOSITE_FS.indexOf('void main()'));
  assert.match(smooth, /if \(m >= 1\.0\) return m;/, 'a pixel on a line keeps its ink, with no fetches');
  assert.equal((smooth.match(/inkOf\(/g) || []).length, 4, 'the four direct neighbors');
});

Deno.test('comic: a tile the ink skips cannot hold a line', () => {
  // The mask reaches as far round a tile as the ink reads, by the same function.
  const spacing = /int spacing\(uint flags\) \{[^}]*\}/;
  assert.equal(INK_MASK_FS.match(spacing)[0], INK_FS.match(spacing)[0]);
  assert.match(INK_FS, /int s = spacing\(fc\);/);
  assert.ok(INK_MASK_FS.includes(`int s = spacing(0u), m = (s + ${INK_CELL - 1}) / ${INK_CELL};`));
  for (const i of ['i', 'j']) assert.ok(INK_MASK_FS.includes(`${i} < ${INK_TILE / INK_CELL / 2} + m;`), 'the cells of a tile and m round it');
  // One odd texel in a fetch of four moves it by a quarter: at the largest step the mask lets
  // through, the silhouette's sum (12 such steps), an id and a crease stay under their starts.
  const plane = +INK_CELL_FS.match(/PLANE = ([\d.]+)/)[1];
  assert.ok(plane * 4 * 12 < +INK_FS.match(/eD = smoothstep\(([\d.]+)/)[1]);
  const [normal, , , id] = INK_CELL_FS.match(/hi - lo, vec4\(([^)]*)\)/)[1].split(',').map(Number);
  assert.ok(id * 4 < 1 / 255);
  assert.ok((normal * 4 * 2) ** 2 * 3 < +INK_FS.match(/eN = smoothstep\(([\d.]+)/)[1]);
  // How far past a cell that holds was tried by hand on made-up G-buffers, so neither may grow
  // without trying again (INK_CELL_FS).
  assert.ok(plane <= 0.0007 && INK_REACH <= 16);
  // What has flags is inked whole: a bold line reaches farther than spacing(0u), and TAA's mark
  // of what moves would be lost.
  assert.match(INK_CELL_FS, /\(fhi == 0\.0 \|\| sky\)/);
});

Deno.test("comic: the world shader moves only the movers' slots, without TAA's jitter", () => {
  // The killables' slots come after the movers' (shared/doors.js entitySlots), and only the
  // movers' matrix rows are uploaded: a test on the base alone moved the killables by unset
  // rows (de_inkwell's poster at the origin) and flagged them G_MOVING.
  const main = WORLD_VS.slice(WORLD_VS.indexOf('void main()'));
  assert.equal((main.match(/slot > u_moverBase/g) || []).length, 1, 'one test of the base');
  assert.match(main, /bool mover = slot > u_moverBase && slot <= u_moverEnd;/);
  assert.match(main, /if \(mover\) \{/);
  assert.match(main, /a_mat\.y \| \(mover \? 256u : 0u\)/);
  // G_MOVING keeps no TAA history, so the movers are drawn where the unjittered view puts them.
  const at = main.indexOf('gl_Position = u_viewProj');
  assert.ok(at > 0 && main.indexOf('if (mover) gl_Position.xy -= u_jitter * gl_Position.w;') > at);
});

Deno.test('comic: decals paint the albedo target only', () => {
  assert.deepEqual(outputs(DECAL_FS), [0]);
  assert.deepEqual(outputs(SHADOW_FS), [0], 'contact shadows: the light in its alpha');
});

Deno.test('comic: flash lights fade out, the live ones packed first, the newest replacing the nearest end', () => {
  const f = new FlashLights();
  f.add(1, 2, 3, 100, 1, 1, 10);
  f.add(4, 5, 6, 200, 0.5, 0.1, 10);
  f.update(10.05);
  assert.equal(f.count, 2);
  assert.ok(Math.abs(f.k[0] - 0.95) < 1e-6 && Math.abs(f.k[1] - 0.25) < 1e-6, 'linear fades');
  f.update(10.5); // the short one is gone: the long one stays first
  assert.equal(f.count, 1);
  assert.deepEqual([...f.pos.slice(0, 4)], [1, 2, 3, 100]);
  for (let i = 0; i < MAX_FLASHES; i++) f.add(i, 0, 0, 10, 1, 2 + i, 10.5);
  f.update(10.6);
  assert.equal(f.count, MAX_FLASHES);
  assert.ok(![...f.pos].some((v, i) => i % 4 === 3 && v === 100), 'the one ending soonest made room');
  f.update(100);
  assert.equal(f.count, 0);
});

Deno.test('comic: held lights (fires) stay while refreshed, come first, and leave the flashes the rest', () => {
  const f = new FlashLights();
  f.hold(7, 1, 1, 1, 300, 0.5);
  f.update(1);
  assert.equal(f.count, 1);
  assert.deepEqual([...f.pos.slice(0, 4)], [1, 1, 1, 300]);
  f.hold(7, 1, 1, 2, 300, 0.4); // refreshed: kept, moved
  f.hold(8, 5, 5, 5, 200, 0.3);
  f.hold(9, 9, 9, 9, 200, 0.3); // a third: no room (MAX_HELD)
  for (let i = 0; i < MAX_FLASHES; i++) f.add(i, 0, 0, 10, 1, 1, 1);
  f.update(1.1);
  assert.equal(f.count, MAX_FLASHES);
  assert.deepEqual([...f.pos.slice(0, 8)], [1, 1, 2, 300, 5, 5, 5, 200], 'the two held first');
  assert.ok(Math.abs(f.k[0] - 0.4) < 1e-6 && Math.abs(f.k[2] - 0.9) < 1e-6, 'held strength as given, flashes fading');
  f.hold(8, 5, 5, 5, 200, 0.3); // 7 not refreshed: dropped
  f.update(1.2);
  assert.deepEqual([...f.pos.slice(0, 4)], [5, 5, 5, 200]);
  assert.equal(f.count, MAX_FLASHES, 'one held, the flashes in the rest');
  f.clear();
  f.update(1.3);
  assert.equal(f.count, 0);
});

Deno.test('comic: the G-buffer flags agree between JS and GLSL', () => {
  for (const src of [WORLD_FS, COMPOSITE_FS]) {
    for (const [name, value] of Object.entries(G_FLAGS)) {
      const m = src.match(new RegExp(`const uint G_${name} = (\\d+)u;`));
      assert.ok(m, `G_${name} missing`);
      assert.equal(+m[1], value, `G_${name}`);
    }
  }
});

Deno.test('comic: every material class has its branch in the world shader', () => {
  const classes = Object.values(MAT);
  const last = Math.max(...classes);
  for (const id of classes) {
    if (id === last) continue; // the fall-through at the end
    assert.match(WORLD_FS, new RegExp(`mat == ${id}u\\)`), `material ${id}`);
  }
  assert.doesNotMatch(WORLD_FS, new RegExp(`mat == ${last}u\\)`));
});

Deno.test('comic: the fully lit level is a percentile of the lit lightmap texels', () => {
  const texel = (rgba, i, v, a = 255) => rgba.set([v, v, v, a], i * 4);
  const rgba = new Uint8Array(140 * 4);
  for (let i = 0; i < 75; i++) texel(rgba, i, 100);
  for (let i = 75; i < 100; i++) texel(rgba, i, 200);
  for (let i = 100; i < 120; i++) texel(rgba, i, 250, 0); // atlas gaps: ignored
  for (let i = 120; i < 140; i++) texel(rgba, i, 0); // unlit texels: ignored
  assert.ok(Math.abs(fullLight(rgba) - Math.pow(100 / 255, 0.6) * 1.45) < 1e-9);
  assert.equal(fullLight(new Uint8Array(16)), 1.25, 'no lightmap: the default');
  const dark = new Uint8Array(4 * 4);
  for (let i = 0; i < 4; i++) texel(dark, i, 3);
  assert.equal(fullLight(dark), 0.5, 'a black map still prints its brightest as dark');
});

// de_aztec has alpha-tested faces (foliage, grates); skipped without the map.
const aztec = (() => {
  try {
    return Deno.readFileSync(new URL('../maps/de_aztec.bsp', import.meta.url)).buffer;
  } catch {
    return null;
  }
})();

Deno.test({ name: 'comic: alpha-tested faces draw apart; the opaque bulk never discards', ignore: !aztec, fn: () => {
  // Every discard goes through CUT, which SOLID turns into nothing.
  const code = WORLD_FS.replace(/\/\/.*$/gm, '').replace('#define CUT discard', '');
  assert.doesNotMatch(code, /discard/);
  assert.match(WORLD_FS, /#ifdef SOLID\n#define CUT\n#else\n#define CUT discard\n#endif/);
  assert.ok(WORLD_SOLID_FS.startsWith('#version 300 es\n#define SOLID\n'));
  const mesh = buildMapMesh(parseBSP(aztec));
  assert.ok(mesh.cutoutCount > 0, 'aztec has alpha-tested faces');
  const flags = new Uint8Array(mesh.vertices);
  const cut = (i) => (flags[mesh.indices[i] * VERTEX_STRIDE + 37] & FLAG_ALPHATEST) !== 0;
  for (let i = 0; i < mesh.opaqueCount; i++) assert.ok(!cut(i), 'opaque range');
  for (let i = mesh.opaqueCount; i < mesh.opaqueCount + mesh.cutoutCount; i++) assert.ok(cut(i), 'alpha-tested range');
} });

Deno.test('comic: the sky cloud map wraps round and has whole clouds with a lit top and a shaded base', () => {
  const w = 1024, h = 512, n = cloudMap(), at = (x, y, k = 0) => n[(y * w + x) * 2 + k];
  assert.equal(n.length, w * h * 2);
  assert.deepEqual(cloudMap(), n, 'deterministic');
  let cloud = 0, lit = 0;
  for (let y = 0; y < h; y++) {
    assert.ok(Math.abs(at(0, y) - at(w - 1, y)) < 40, `a seam at row ${y}`);
    for (let x = 0; x < w; x++) {
      if (at(x, y) <= 127) continue;
      cloud++;
      if (at(x, y, 1) > 127) lit++;
    }
  }
  // Nothing on the first and last rows (the horizon, and SKY_FS stops at sin 0.9 = row 479).
  for (let x = 0; x < w; x++) assert.ok(at(x, 5) < 128 && at(x, 475) < 128);
  assert.ok(cloud / (w * h) > 0.05 && cloud / (w * h) < 0.3, `cloud share ${cloud / (w * h)}`);
  assert.ok(lit / cloud > 0.6 && lit / cloud < 0.95, `lit share ${lit / cloud}`);
});

// A crafted map's faces can each ask for a 256 x 256 lightmap rectangle out of one block of
// light: the atlas grew to gigabytes. It stops at ATLAS_MAX_H (the rest take the grey block).
Deno.test('the lightmap atlas stops growing at its limit', () => {
  const atlas = new Atlas(1024);
  let placed = 0;
  for (let i = 0; i < 1000; i++) if (atlas.alloc(256, 256)) placed++;
  assert.ok(placed > 0 && placed < 1000);
  assert.ok(atlas.height <= ATLAS_MAX_H, `${atlas.height}`);
});

Deno.test('wall marks: walls that stand still only (lines on ceilings, sliding over a moving door)', () => {
  const fn = WORLD_FS.slice(WORLD_FS.indexOf('float wallMarks('), WORLD_FS.indexOf('vec3 crispLight('));
  assert.match(fn, /abs\(n\.z\) > 0\.7/);
  assert.match(fn, /\(flags & 256u\) != 0u\) return 0\.0/);
});

Deno.test('comic: flash lights whose reach misses the view are left out', () => {
  const view = new Float32Array([0, 0, 1, 1, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -8, 0]); // from the origin along +x, 90 degrees
  const f = new FlashLights();
  f.hold(1, -300, 0, 0, 200, 0.5); // behind
  f.hold(2, 300, 0, 0, 200, 0.4);
  f.add(-300, 0, 0, 350, 1, 1, 0); // behind, reaching past the eye
  f.add(0, 900, 0, 100, 1, 1, 0); // beside
  f.update(0, view);
  assert.deepEqual([f.count, f.pos[0], f.pos[4], f.pos[7]], [2, 300, -300, 350]);
  f.hold(1, -300, 0, 0, 200, 0.5);
  f.hold(2, 300, 0, 0, 200, 0.4);
  f.update(0);
  assert.equal(f.count, 4, 'all without a view, the held one behind not forgotten');
});

Deno.test('comic: effects in sight are drawn before the world, the rest after it, nearest first, none behind us', () => {
  const view = new Float32Array([0, 0, 1, 1, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -8, 0]);
  const gl = new Proxy({}, { get: () => () => 1 });
  const d = new EffectDraws(gl, 8, 4), drawn = [];
  d.renderer = { begin() {}, end() {}, draw: (_mesh, model) => drawn.push(model[12]) };
  d.world = boxWorld([{ min: [490, 50, -200], max: [500, 400, 200] }]);
  const add = (effect, x, y, floor = 0) => {
    const i = d.n++, m = d.model[i];
    m[0] = m[5] = m[10] = m[15] = 1;
    m[12] = x;
    m[13] = y;
    d.mesh[i] = { radius: 10 };
    d.effect[i] = effect;
    d.onFloor[i] = floor;
    if (effect >= 0) d.middle.set([x, y, 0], effect * 3);
  };
  add(0, 400, 0);
  add(0, 380, 0, 1); // a pool on the floor: after the shadows there
  add(1, 300, 0);
  add(2, 600, 200); // behind the box
  add(3, -300, 0); // behind us
  add(-1, 350, 0); // a grenade in flight
  d.drawFirst(view);
  assert.deepEqual(drawn, [300, 400]);
  d.draw(view);
  assert.deepEqual(drawn, [300, 400, 350, 380, 600]);
  d.vis = { seesBox: (b) => b[0] < 500 }; // the one behind the box in no visible leaf
  drawn.length = 0;
  d.drawFirst(view);
  d.draw(view);
  assert.deepEqual(drawn, [300, 400, 350, 380]);
});

Deno.test("comic: an explosion's fire pops before its smoke, which stays under the ceiling", () => {
  const gl = new Proxy({}, { get: () => () => 1 }), eye = new Float32Array([0, 0, 1, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1]);
  const b = new Blasts(gl, eye), was = clock.fx, top = 150;
  b.world = boxWorld([{ min: [-BIG, -BIG, top], max: [BIG, BIG, BIG] }]);
  b.renderer = { begin() {}, end() {}, draw() {} };
  const at = (t) => {
    clock.fx = t;
    b.drawFirst(eye);
    let smoke = 0, high = -Infinity;
    for (let i = 0; i < b.n; i++) {
      if (b.emissive[i]) continue;
      smoke++;
      high = Math.max(high, b.model[i][14]);
    }
    return [b.n - smoke, smoke, high];
  };
  clock.fx = 0;
  b.add(0, 0, 0, 1, null, true);
  assert.deepEqual(at(0.1).slice(0, 2), [3, 0], 'the fire alone');
  for (const t of [0.8, 2, 4]) {
    const [, smoke, high] = at(t);
    assert.ok(smoke > 0 && high < top, `${t} s: ${smoke} puffs, up to ${high}`);
  }
  clock.fx = was;
});

Deno.test('comic: glass takes its depth first, with the vertices and dots its color has', () => {
  assert.match(GLASS_VS, /invariant gl_Position;/); // (the color pass tests for the same depth)
  const cell = /screenAt\(gl_FragCoord\.xy, v_col\.a, SCREEN_CELL\) < 0\.5\) (CUT|discard);/;
  assert.match(WORLD_FS, cell);
  assert.match(GLASS_DOTS_FS, cell);
  // Plain depth only with a single opacity: a faint pane in front would hide a denser one's dots.
  const mesh = (alphas) => buildMapMesh(yard((map) => alphas.forEach((a, i) =>
    map.brushEntity({ classname: 'func_wall', rendermode: '2', renderamt: `${a}` }, [box(-64, i * 32, 0, 64, i * 32 + 8, 96, 'glass_med')]))));
  assert.ok(mesh([90, 90]).transAlike);
  assert.ok(!mesh([70, 90]).transAlike);
});

Deno.test('comic: planes print apart: floors and walls across y lightest, across x darker, ceilings darkest', () => {
  const mesh = buildMapMesh(yard((map) => map.world.push(box(-64, -64, 128, 64, 64, 160, W))));
  const n = new Int8Array(mesh.vertices), c = new Uint8Array(mesh.vertices), red = {};
  for (let v = 0; v < mesh.numVerts; v++) {
    const b = v * VERTEX_STRIDE;
    // (the box's own faces, all of one texture; the sky's have no normal)
    if (Math.abs(new Float32Array(mesh.vertices, b, 1)[0]) === 64) red[[n[b + 28], n[b + 29], n[b + 30]]] = c[b + 32];
  }
  assert.equal(red['0,0,127'], red['0,127,0']);
  assert.equal(red['127,0,0'], red['-127,0,0']);
  assert.ok(red['0,0,127'] > red['127,0,0'] && red['127,0,0'] > red['0,0,-127'], JSON.stringify(red));
});
