// Load-time conversion of BSP faces into one interleaved vertex buffer, one index
// buffer (opaque, alpha-tested, sky and translucent ranges, in that order: the opaque bulk
// is drawn by a shader that never discards, so the GPU can skip hidden pixels early) and a
// lightmap atlas built
// from the BSP lighting lump. Runs once per map; nothing here touches the frame loop.

import {
  faceTexinfo, faceNumEdges, facePlane, faceSide, faceLightOfs, faceStyle,
  faceVertex, modelFirstFace, modelNumFaces, entityModelIndex, parseVec3, BSP_LIMITS,
} from '../shared/bsp.js';
import { MAX_BREAKABLES } from '../shared/breakables.js';
import { entitySlots } from '../shared/doors.js';
import { classify, isSkipped, MAT, FLAG_ALPHATEST, FLAG_ENTITY, FLAG_FULLBRIGHT } from '../shared/materials.js';
import { withOriginalColor } from './texcolors.js';

// Vertex layout (40 bytes):
//  0 pos   f32x3     12 uv f32x2 (texture tiles)   20 lm f32x2 (atlas 0..1)
// 28 nrm   i8x3 norm, scroll i8 (tiles/s x SCROLL_UNIT along s)   32 col u8x4 norm (rgb, alpha)
// 36 mat   u8x4 int (material, flags, seed, slot: breakable, then door / button, or 0)
export const VERTEX_STRIDE = 40;

const TEX_SPECIAL = 1; // texinfo flag: sky / water / no lightmap
// Conveyor faces with a texture named scroll* slide along the texture's s axis at the
// conveyor's speed over the texture's width, as in GoldSrc (mappers line s up with the
// push: fy_buzzkill's belts, de_torn's flowing water). The rate rides in the normal's
// spare byte, 1 / SCROLL_UNIT tiles a second a step (WORLD_VS).
export const SCROLL_UNIT = 8;
const ATLAS_W = 1024;
// The atlas grows to this height at most (32 MB): a crafted map's faces can share one block
// of light while each asks for a rectangle of its own, which grew the atlas to gigabytes.
// Faces past it take the grey block. Real maps: up to 4096 (cs_polaris).
export const ATLAS_MAX_H = 8192;

// Brush entities that are never visible.
const HIDDEN_CLASSES = new Set([
  'func_buyzone', 'func_bomb_target', 'func_hostage_rescue', 'func_escapezone',
  'func_vip_safetyzone', 'func_ladder', 'func_mortar_field', 'func_friction', 'env_bubbles',
]);

// Shelf packer for lightmap rectangles.
export class Atlas {
  constructor(width) {
    this.width = width;
    this.height = 64;
    this.data = new Uint8Array(width * this.height * 4);
    this.x = 0;
    this.y = 0;
    this.shelf = 0;
  }

  // The rectangle's corner [x, y], or null when the atlas is full (ATLAS_MAX_H).
  alloc(w, h) {
    const wrap = this.x + w + 1 > this.width;
    if ((wrap ? this.y + this.shelf + 1 : this.y) + h + 1 > ATLAS_MAX_H) return null;
    if (wrap) {
      this.y += this.shelf + 1;
      this.x = 0;
      this.shelf = 0;
    }
    while (this.y + h + 1 > this.height) this.grow();
    const rx = this.x;
    const ry = this.y;
    this.x += w + 1;
    if (h > this.shelf) this.shelf = h;
    return [rx, ry];
  }

  grow() {
    const next = new Uint8Array(this.width * this.height * 2 * 4);
    next.set(this.data);
    this.data = next;
    this.height *= 2;
  }
}

function collectModels(bsp) {
  const out = [{ model: 0, ox: 0, oy: 0, oz: 0, alpha: 255, slot: 0, speed: 0 }];
  const origin = new Float32Array(3);
  const slotOf = entitySlots(bsp);
  for (let ei = 0; ei < bsp.entities.length; ei++) {
    const e = bsp.entities[ei];
    const m = entityModelIndex(e);
    if (m <= 0) continue;
    const cls = e.classname || '';
    if (cls.startsWith('trigger_') || HIDDEN_CLASSES.has(cls)) continue;

    const mode = +(e.rendermode || 0);
    let alpha = 255;
    if (mode === 1 || mode === 2 || mode === 3 || mode === 5) {
      alpha = e.renderamt === undefined ? 255 : +e.renderamt;
      if (alpha <= 0) continue;
    }
    parseVec3(e.origin, origin);
    // A conveyor's speed (HL SDK CFuncConveyor: 100 when not set).
    const speed = cls === 'func_conveyor' ? +(e.speed || 0) || 100 : 0;
    out.push({ model: m, ox: origin[0], oy: origin[1], oz: origin[2], alpha, slot: slotOf.get(ei) || 0, speed });
  }
  return out;
}

// How light a face's color prints by the way it faces, as a comic artist separates planes:
// floors and walls across y a little lighter, walls across x darker, ceilings darkest. In
// sunlight, and in even shade, the lightmap leaves them all one tone.
function planeTone(nx, nz) {
  return 1.06 - 0.17 * Math.abs(nx) - 0.2 * Math.max(0, -nz);
}

export function buildMapMesh(bsp) {
  // Name classes pick the pattern; colors come from the original textures when known.
  const materials = bsp.textureNames.map((n) => (isSkipped(n) ? null : withOriginalColor(classify(n), n)));
  const skyTex = bsp.textureNames.map((n) => n === 'sky');
  const models = collectModels(bsp);

  // Pass 1: count vertices / indices so buffers are allocated exactly once.
  let numVerts = 0;
  let numIdx = 0;
  for (const m of models) {
    const first = modelFirstFace(bsp, m.model);
    const n = modelNumFaces(bsp, m.model);
    for (let f = first; f < first + n; f++) {
      const tex = bsp.texinfoI[faceTexinfo(bsp, f) * 10 + 8];
      if (!materials[tex] && !skyTex[tex]) continue;
      const ne = faceNumEdges(bsp, f);
      numVerts += ne;
      numIdx += (ne - 2) * 3;
    }
  }

  const vbuf = new ArrayBuffer(numVerts * VERTEX_STRIDE);
  const vf = new Float32Array(vbuf);
  const vi8 = new Int8Array(vbuf);
  const vu8 = new Uint8Array(vbuf);
  const opaque = new Uint32Array(numIdx);
  const cutout = new Uint32Array(numIdx);
  const trans = new Uint32Array(numIdx);
  const sky = new Uint32Array(numIdx);
  let nOpaque = 0;
  let nCutout = 0;
  let nTrans = 0;
  let nSky = 0;

  const atlas = new Atlas(ATLAS_W);
  // Reserve a 2x2 mid-grey block for faces without lightmaps.
  const [gx, gy] = atlas.alloc(2, 2);
  for (let y = 0; y < 2; y++) {
    for (let x = 0; x < 2; x++) {
      const p = ((gy + y) * atlas.width + gx + x) * 4;
      atlas.data.set([160, 160, 160, 255], p);
    }
  }

  // Average albedo per breakable slot (rgb sum, face count), for debris colors.
  const slotColor = new Float32Array((MAX_BREAKABLES + 1) * 4);

  // A face's corners in texture space, as many as validateBSP lets a face have (64 gave NaN
  // texture coordinates past the 64th).
  const sArr = new Float32Array(BSP_LIMITS.faceEdges);
  const tArr = new Float32Array(BSP_LIMITS.faceEdges);
  let v = 0;
  // Where each world face's opaque triangles start in the index buffer (-1: none), and how
  // many indices they take: the visible world is drawn from these (client/gl/worldvis.js).
  const faceFirst = new Int32Array(bsp.numFaces).fill(-1);
  const faceCount = new Uint16Array(bsp.numFaces);
  let worldOpaque = 0, faint = 255, dense = 0; // (the see-through faces' least and most opacity)

  for (const m of models) {
    const first = modelFirstFace(bsp, m.model);
    const nfaces = modelNumFaces(bsp, m.model);
    for (let f = first; f < first + nfaces; f++) {
      const ti = faceTexinfo(bsp, f);
      const tex = bsp.texinfoI[ti * 10 + 8];
      const ne = faceNumEdges(bsp, f);

      // Sky brushes: position only. Drawn with the sky shader so they hide whatever
      // lies behind them, as GoldSrc does.
      if (skyTex[tex]) {
        const base = v;
        for (let i = 0; i < ne; i++, v++) {
          const vi = faceVertex(bsp, f, i) * 3;
          vf[v * 10] = bsp.vertices[vi] + m.ox;
          vf[v * 10 + 1] = bsp.vertices[vi + 1] + m.oy;
          vf[v * 10 + 2] = bsp.vertices[vi + 2] + m.oz;
          vf[v * 10 + 5] = gx + 1;
          vf[v * 10 + 6] = gy + 1;
        }
        for (let i = 1; i < ne - 1; i++) {
          sky[nSky++] = base;
          sky[nSky++] = base + i;
          sky[nSky++] = base + i + 1;
        }
        continue;
      }

      const mat = materials[tex];
      if (!mat) continue;

      const tf = bsp.texinfoF;
      const tw = bsp.textureSize[tex * 2];
      const th = bsp.textureSize[tex * 2 + 1];

      // Texture-space coordinates and lightmap extents.
      let smin = Infinity, smax = -Infinity, tmin = Infinity, tmax = -Infinity;
      for (let i = 0; i < ne; i++) {
        const vi = faceVertex(bsp, f, i) * 3;
        const x = bsp.vertices[vi], y = bsp.vertices[vi + 1], z = bsp.vertices[vi + 2];
        const s = x * tf[ti * 10] + y * tf[ti * 10 + 1] + z * tf[ti * 10 + 2] + tf[ti * 10 + 3];
        const t = x * tf[ti * 10 + 4] + y * tf[ti * 10 + 5] + z * tf[ti * 10 + 6] + tf[ti * 10 + 7];
        sArr[i] = s;
        tArr[i] = t;
        if (s < smin) smin = s;
        if (s > smax) smax = s;
        if (t < tmin) tmin = t;
        if (t > tmax) tmax = t;
      }
      const lmMinS = Math.floor(smin / 16);
      const lmMinT = Math.floor(tmin / 16);
      const lmW = Math.ceil(smax / 16) - lmMinS + 1;
      const lmH = Math.ceil(tmax / 16) - lmMinT + 1;

      const lightOfs = faceLightOfs(bsp, f);
      const hasLm = lightOfs >= 0 && faceStyle(bsp, f, 0) !== 255 &&
        !(bsp.texinfoI[ti * 10 + 9] & TEX_SPECIAL) &&
        lightOfs + lmW * lmH * 3 <= bsp.lighting.length && lmW <= 256 && lmH <= 256;

      let rx = gx, ry = gy;
      const at = hasLm ? atlas.alloc(lmW, lmH) : null;
      if (at) {
        [rx, ry] = at;
        for (let y = 0; y < lmH; y++) {
          for (let x = 0; x < lmW; x++) {
            const src = lightOfs + (y * lmW + x) * 3;
            const dst = ((ry + y) * atlas.width + rx + x) * 4;
            atlas.data[dst] = bsp.lighting[src];
            atlas.data[dst + 1] = bsp.lighting[src + 1];
            atlas.data[dst + 2] = bsp.lighting[src + 2];
            atlas.data[dst + 3] = 255;
          }
        }
      }

      // Plane normal (flipped for back-side faces).
      const pi = facePlane(bsp, f) * 5;
      const sign = faceSide(bsp, f) ? -1 : 1;
      const nx = Math.round(bsp.planesF[pi] * sign * 127);
      const ny = Math.round(bsp.planesF[pi + 1] * sign * 127);
      const nz = Math.round(bsp.planesF[pi + 2] * sign * 127);

      const alpha = mat.mat === MAT.WATER ? Math.min(m.alpha, 150) : m.alpha;
      const tone = alpha < 255 || mat.flags & FLAG_FULLBRIGHT ? 1 : planeTone(nx / 127, nz / 127);
      const scroll = m.speed && bsp.textureNames[tex].startsWith('scroll')
        ? Math.max(-127, Math.min(127, Math.round(m.speed / tw * SCROLL_UNIT))) : 0;
      const base = v;
      for (let i = 0; i < ne; i++, v++) {
        const vi = faceVertex(bsp, f, i) * 3;
        const o = v * 10; // float index (40 bytes / 4)
        const b = v * VERTEX_STRIDE;
        vf[o] = bsp.vertices[vi] + m.ox;
        vf[o + 1] = bsp.vertices[vi + 1] + m.oy;
        vf[o + 2] = bsp.vertices[vi + 2] + m.oz;
        vf[o + 3] = sArr[i] / tw;
        vf[o + 4] = tArr[i] / th;
        if (at) {
          vf[o + 5] = rx + 0.5 + (sArr[i] / 16 - lmMinS);
          vf[o + 6] = ry + 0.5 + (tArr[i] / 16 - lmMinT);
        } else {
          vf[o + 5] = gx + 1;
          vf[o + 6] = gy + 1;
        }
        vi8[b + 28] = nx;
        vi8[b + 29] = ny;
        vi8[b + 30] = nz;
        vi8[b + 31] = scroll;
        vu8[b + 32] = Math.min(255, mat.r * tone);
        vu8[b + 33] = Math.min(255, mat.g * tone);
        vu8[b + 34] = Math.min(255, mat.b * tone);
        vu8[b + 35] = alpha;
        vu8[b + 36] = mat.mat;
        vu8[b + 37] = mat.flags | (m.model ? FLAG_ENTITY : 0);
        vu8[b + 38] = mat.seed;
        vu8[b + 39] = m.slot;
      }
      if (m.slot) {
        slotColor[m.slot * 4] += mat.r;
        slotColor[m.slot * 4 + 1] += mat.g;
        slotColor[m.slot * 4 + 2] += mat.b;
        slotColor[m.slot * 4 + 3]++;
      }

      const translucent = alpha < 255, cut = !translucent && (mat.flags & FLAG_ALPHATEST) !== 0;
      const dst = translucent ? trans : cut ? cutout : opaque;
      let n = translucent ? nTrans : cut ? nCutout : nOpaque;
      for (let i = 1; i < ne - 1; i++) {
        dst[n++] = base;
        dst[n++] = base + i;
        dst[n++] = base + i + 1;
      }
      if (translucent) {
        nTrans = n;
        faint = Math.min(faint, alpha);
        dense = Math.max(dense, alpha);
      }
      else if (cut) nCutout = n;
      else {
        if (m.model === 0) {
          faceFirst[f] = nOpaque;
          faceCount[f] = n - nOpaque;
        }
        nOpaque = n;
      }
    }
    if (m.model === 0) worldOpaque = nOpaque; // the world's opaque faces come first
  }

  // Normalize lightmap coordinates now that the atlas size is final.
  const invW = 1 / atlas.width;
  const invH = 1 / atlas.height;
  for (let i = 0; i < numVerts; i++) {
    vf[i * 10 + 5] *= invW;
    vf[i * 10 + 6] *= invH;
  }

  const indices = new Uint32Array(nOpaque + nCutout + nSky + nTrans);
  indices.set(opaque.subarray(0, nOpaque), 0);
  indices.set(cutout.subarray(0, nCutout), nOpaque);
  indices.set(sky.subarray(0, nSky), nOpaque + nCutout);
  // (last first: the color pass keeps the last of faces at the same depth, and the first is meant)
  for (let i = 0; i < nTrans; i += 3) indices.set(trans.subarray(i, i + 3), indices.length - i - 3);

  const breakableColors = new Uint8Array((MAX_BREAKABLES + 1) * 3);
  for (let k = 0; k <= MAX_BREAKABLES; k++) {
    const n = slotColor[k * 4 + 3];
    for (let c = 0; c < 3; c++) breakableColors[k * 3 + c] = n ? slotColor[k * 4 + c] / n : 128;
  }

  return {
    vertices: vbuf,
    numVerts,
    indices,
    opaqueCount: nOpaque,
    worldOpaqueCount: worldOpaque, // the first opaque indices are the world's (model 0)
    faceFirst,
    faceCount,
    cutoutCount: nCutout, // alpha-tested ('{' textures: holes)
    skyCount: nSky,
    transCount: nTrans,
    transAlike: faint === dense, // one opacity: they all print the same dots (Renderer.render)
    lightmap: { width: atlas.width, height: atlas.height, data: atlas.data },
    breakableColors, // rgb per breakable slot
  };
}
