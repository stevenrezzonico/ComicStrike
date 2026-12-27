import assert from 'node:assert/strict';
import { analyze } from '../tools/texanalysis.js';
import { encodeRecord, textureRecord, withOriginalColor, TF_LINES } from '../client/texcolors.js';
import { classify, MAT } from '../shared/materials.js';
import { readMiptex } from '../tools/wad.js';

// Deterministic pseudo-random texel noise.
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9 >>> 0) / 4294967296);
}

// Builds a texture from color(x, y) -> [r, g, b, a].
function texture(name, w, h, color) {
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgba.set(color(x, y), (y * w + x) * 4);
  return { name, w, h, rgba };
}

Deno.test('texture analysis: running-bond bricks repeat in rows and per row', () => {
  const r = rng(1);
  const shade = Array.from({ length: 64 }, () => 0.8 + 0.4 * r());
  const a = analyze(texture('brickwall', 128, 128, (x, y) => {
    const row = y >> 4, bx = x + (row & 1) * 16; // 8 rows of 16, bricks 32 wide, offset half a brick
    if (y % 16 < 2 || bx % 32 < 2) return [200, 200, 190, 255]; // light mortar
    const k = shade[(row * 4 + (bx >> 5)) % 64] * (0.9 + 0.2 * r());
    return [150 * k, 60 * k, 45 * k, 255];
  }));
  assert.equal(a.ny, 8);
  assert.equal(a.nx, 4);
  assert.ok(a.mean[0] > a.mean[2] * 1.5, 'brick red dominates');
});

Deno.test('texture analysis: planks are rows without columns; plain noise has no lines', () => {
  const r = rng(2);
  const planks = analyze(texture('woodplank', 64, 128, (_x, y) => {
    if (y % 32 < 2) return [40, 25, 15, 255];
    const k = 0.85 + 0.3 * r();
    return [130 * k, 90 * k, 55 * k, 255];
  }));
  assert.equal(planks.ny, 4);
  assert.equal(planks.nx, 0);

  const sand = analyze(texture('sand', 64, 64, () => {
    const k = 0.8 + 0.4 * r();
    return [170 * k, 140 * k, 100 * k, 255];
  }));
  assert.equal(sand.ny, 0);
  assert.equal(sand.nx, 0);
  assert.ok(Math.abs(sand.mean[0] - 170) < 8 && Math.abs(sand.mean[2] - 100) < 8);
});

Deno.test('texture analysis: a wainscot stays out of the wall color; holes out of a grate', () => {
  const r = rng(4);
  const wall = analyze(texture('wall_wood', 64, 128, (_x, y) => {
    const k = 0.92 + 0.16 * r();
    return y >= 88 && y < 120 ? [150 * k, 80 * k, 20 * k, 255] : [180 * k, 180 * k, 180 * k, 255];
  }));
  assert.equal(wall.bands.length, 1);
  assert.ok(Math.abs(wall.bands[0].start - 88 / 128) < 0.02 && Math.abs(wall.bands[0].end - 120 / 128) < 0.02);
  assert.ok(Math.abs(wall.mean[0] - wall.mean[2]) < 4, `gray wall ${wall.mean}`);

  const grate = analyze(texture('{grate', 64, 64, (x, y) => (x % 16 < 4 || y % 16 < 4 ? [90, 90, 85, 255] : [0, 0, 255, 0])));
  assert.ok(Math.abs(grate.mean[2] - 85) < 1, 'transparent texels are not averaged in');
  assert.equal(grate.ny, 4);
});

Deno.test('texture colors: records, the generated table, and pattern correction', () => {
  const rec = encodeRecord({ mean: [10.4, 200.6, 300], ny: 0, nx: 3 });
  assert.deepEqual([...rec], [10, 201, 255, TF_LINES]);

  const sand = textureRecord('-0sand');
  if (sand) { // the committed table (tools/gen_texturedata.js) covers CS 1.6's dust sand
    assert.ok(sand[0] > sand[2], 'sand is warm');
    const m = withOriginalColor(classify('-0sand'), '-0sand');
    assert.deepEqual([m.r, m.g, m.b], [sand[0], sand[1], sand[2]]);
  }
  assert.equal(textureRecord('no_such_texture_xyz'), null);
  const plain = withOriginalColor(classify('no_such_brick'), 'no_such_brick');
  assert.equal(plain.mat, MAT.BRICK, 'unknown names keep their class');
});

// An 8 x 8 miptex named `name` (latin1 bytes, up to 16): the header, the four mips, the
// palette count and the palette.
function miptex(name) {
  const buf = new Uint8Array(40 + 64 + 16 + 4 + 1 + 2 + 768), dv = new DataView(buf.buffer);
  for (let i = 0; i < Math.min(16, name.length); i++) buf[i] = name.charCodeAt(i);
  dv.setUint32(16, 8, true);
  dv.setUint32(20, 8, true);
  [40, 104, 120, 124].forEach((o, i) => dv.setUint32(24 + i * 4, o, true));
  return buf;
}

Deno.test('texture names: only GoldSrc names reach the generated table (a quote was code in it)', () => {
  assert.equal(readMiptex(miptex('crate08'), 0).name, 'crate08');
  assert.equal(readMiptex(miptex('{ladder1'), 0).name, '{ladder1');
  for (const bad of ["a'+eval(x)+'", 'a\\b', 'two words', 'été']) assert.equal(readMiptex(miptex(bad), 0), null, bad);
});

Deno.test('texture names: a short key does not misread a longer word', () => {
  // (each was printed, shot and walked on as the wrong surface: cs_italy's stucco borders as
  // planks, de_inferno's crate tops as fully lit lamps, a wallpaper and murals as posters)
  const cases = [['wlstuccobrdr', MAT.PLASTER], ['wlpaper', MAT.PLASTER], ['muralarc', MAT.PLASTER], ['plaster_salmon1', MAT.PLASTER],
    ['eastcratelgtp', MAT.CRATE], ['tk_litecrate1', MAT.CRATE], ['wdwall12864', MAT.WOOD], ['stonetrim02a', MAT.STONE],
    ['cuiflrf', MAT.PLASTER], ['sge_bld1_rf', MAT.ROOF], ['{out_net1', MAT.GRATE], ['+0~tnnl_lgt1', MAT.LIGHT]];
  for (const [name, mat] of cases) assert.equal(classify(name).mat, mat, name);
  assert.equal(classify('eastcratelgtp').flags & 2, 0, 'a crate top is not drawn fully lit');
});

Deno.test('a liquid no map or WAD here measured has the water\'s color, not the first rule\'s', () => {
  // (wallpaper went first in the rules, and the water of fy_extrapool and fy_snow_pool beige)
  const c = classify('!sla_wat12');
  assert.equal(c.mat, MAT.WATER);
  assert.ok(c.b > c.r * 1.5 && c.g > c.r * 1.3, `${c.r} ${c.g} ${c.b}`);
});

Deno.test('texture classes: a railing wall, a wood panel and a silo are drawn as what they are, the class itself kept', () => {
  const drawn = (n) => withOriginalColor(classify(n), n).mat;
  assert.equal(drawn('railing_3'), MAT.CONCRETE);
  assert.equal(drawn('fifties_cmp3c'), MAT.METAL);
  assert.equal(drawn('panelwood'), MAT.WOOD);
  assert.equal(drawn('out_grating2'), MAT.GRATE, 'an opaque grate stays one');
  assert.equal(classify('railing_3').mat, MAT.GRATE, 'what bullets go through');
});
