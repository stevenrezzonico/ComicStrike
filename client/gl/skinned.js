// Skinned model drawing: one VAO per built mesh (client/gl/meshkit.js), indexed (shared
// vertices: indexMesh), one draw call per model instance with its bone matrices
// (client/anim/skeleton.js Pose.skin; only as many as the mesh uses are sent).
// Models wind counter-clockwise (the world is clockwise, GoldSrc), so the front face
// flips around the draws.

import { program } from './program.js';
import { SKINNED_VS, SKINNED_FS, SKINNED_SHADOW_FS } from './shaders.js';
import { MESH_STRIDE, indexMesh } from './meshkit.js';
import { MAX_BONES } from '../anim/skeleton.js';
import { sphereInViewAt } from './mat4.js';
import { Trace, traceHull, HULL_POINT } from '../../shared/trace.js';

// Sun-ish direction for the two tones: from above, slightly in front.
const LIGHT_DIR = (() => {
  const v = [0.35, 0.25, 0.9];
  const l = Math.hypot(...v);
  return new Float32Array(v.map((x) => x / l));
})();

// Lifted map light that prints fully lit (no halftone dots): set per map from its
// lightmap (Renderer.loadMap), shared by every model.
export const mapLight = { full: 1.25 };

// Camera position of a view-projection matrix (column-major): the point every row but
// depth maps to zero (clip x = y = w = 0). Rim and shine need it; no allocation.
export function eyeOf(out, m) {
  // Rows x, y, w: a . (p, 1) = 0, three equations in p, by Cramer's rule.
  const a0 = m[0], a1 = m[4], a2 = m[8], a3 = m[12];
  const b0 = m[1], b1 = m[5], b2 = m[9], b3 = m[13];
  const c0 = m[3], c1 = m[7], c2 = m[11], c3 = m[15];
  const det = a0 * (b1 * c2 - b2 * c1) - a1 * (b0 * c2 - b2 * c0) + a2 * (b0 * c1 - b1 * c0);
  if (Math.abs(det) < 1e-12) return out.fill(0);
  out[0] = -(a3 * (b1 * c2 - b2 * c1) - a1 * (b3 * c2 - b2 * c3) + a2 * (b3 * c1 - b1 * c3)) / det;
  out[1] = -(a0 * (b3 * c2 - b2 * c3) - a3 * (b0 * c2 - b2 * c0) + a2 * (b0 * c3 - b3 * c0)) / det;
  out[2] = -(a0 * (b1 * c3 - b3 * c1) - a1 * (b0 * c3 - b3 * c0) + a3 * (b0 * c1 - b1 * c0)) / det;
  return out;
}

// Skin for meshes drawn rigidly (guns, props): every bone at its bind pose.
export const IDENTITY_SKIN = new Float32Array(MAX_BONES * 16);
for (let i = 0; i < MAX_BONES; i++) for (let k = 0; k < 4; k++) IDENTITY_SKIN[i * 16 + k * 5] = 1;

export class SkinnedMesh {
  // built: a MeshBuilder's mesh, or one indexed already (indexMesh; client/meshworker.js).
  constructor(gl, built) {
    const ix = built.indices ? built : indexMesh(built.data, built.count);
    this.count = ix.indices.length;
    this.indexType = ix.indices.BYTES_PER_ELEMENT === 2 ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT;
    this.bones = ix.bones; // bone matrices its vertices use
    this.shell = false; // drawn from its inside too (a smoke cloud with the camera in it)
    const v = new Float32Array(ix.vertices.buffer, 0, ix.vertexCount * MESH_STRIDE / 4);
    let far = 0;
    for (let i = 0; i < v.length; i += MESH_STRIDE / 4) far = Math.max(far, v[i] * v[i] + v[i + 1] * v[i + 1] + v[i + 2] * v[i + 2]);
    this.radius = Math.sqrt(far); // its farthest vertex from the origin (as built, bones at rest)
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    this.vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, ix.vertices, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, MESH_STRIDE, 0);
    gl.enableVertexAttribArray(1);
    // The normal read as 4 bytes (the 4th is the bone byte, unused here): Direct3D 11 has no
    // 3-byte vertex format, so ANGLE converted every mesh's buffer on the CPU at its first draw.
    gl.vertexAttribPointer(1, 4, gl.BYTE, true, MESH_STRIDE, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribIPointer(2, 1, gl.UNSIGNED_BYTE, MESH_STRIDE, 15);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, MESH_STRIDE, 16); // rgb, finish
    gl.enableVertexAttribArray(4);
    // Second bone, its weight, the pattern coordinate (read as 4 bytes, like the normal).
    gl.vertexAttribIPointer(4, 4, gl.UNSIGNED_BYTE, MESH_STRIDE, 20);
    this.ibo = gl.createBuffer(); // kept by the VAO
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ix.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
  }

  // Frees its GPU memory (a gun look replaced by another).
  dispose(gl) {
    gl.deleteVertexArray(this.vao);
    gl.deleteBuffer(this.vbo);
    gl.deleteBuffer(this.ibo);
  }
}

// Every draw gets the next object id (the shader mixes in each vertex color), so the ink
// outlines each model and each part. Shared by all renderers: ids differ across them too.
let nextId = 0;

// One program for every renderer (viewmodel, player models, grenade effects, blasts): each
// copy paid the driver's first-draw setup again, mid-game. begin() sets all its uniforms.
const programs = new WeakMap();
function skinnedProgram(gl) {
  let p = programs.get(gl);
  if (!p) {
    p = program(gl, SKINNED_VS, SKINNED_FS, ['u_viewProj', 'u_bones', 'u_light', 'u_lightDir',
      'u_emissive', 'u_white', 'u_id', 'u_lightFull', 'u_eye', 'u_flags']);
    programs.set(gl, p);
  }
  return p;
}

// The bones go up already in world space (model x skin): a mat4 product per bone here
// instead of one per vertex (the models pass is vertex-bound: 9 players are ~40,000
// vertices a frame).
function foldBones(b, model, skin, n) {
  for (let i = 0; i < n; i++) {
    const o = i * 16;
    for (let c = 0; c < 4; c++) {
      const s0 = skin[o + c * 4], s1 = skin[o + c * 4 + 1], s2 = skin[o + c * 4 + 2], s3 = skin[o + c * 4 + 3];
      for (let r = 0; r < 4; r++) {
        b[o + c * 4 + r] = model[r] * s0 + model[4 + r] * s1 + model[8 + r] * s2 + model[12 + r] * s3;
      }
    }
  }
  return b;
}

export class SkinnedRenderer {
  constructor(gl) {
    this.gl = gl;
    this.emissive = 0;
    this.white = 0;
    this.eye = new Float32Array(3);
    this.flags = 0; // G_FLAGS on every pixel drawn (G_FLAGS.VIEW: the first-person view)
    this.prog = skinnedProgram(gl);
    this.bones = new Float32Array(MAX_BONES * 16); // model x skin, per draw
  }

  // Changes the G_FLAGS of the next draws (between begin and end).
  setFlags(flags) {
    if (flags !== this.flags) this.gl.uniform1ui(this.prog.loc.u_flags, (this.flags = flags));
  }

  begin(viewProj) {
    const gl = this.gl;
    gl.useProgram(this.prog.p);
    gl.uniformMatrix4fv(this.prog.loc.u_viewProj, false, viewProj);
    gl.uniform3fv(this.prog.loc.u_eye, eyeOf(this.eye, viewProj));
    gl.uniform1ui(this.prog.loc.u_flags, this.flags);
    gl.uniform3fv(this.prog.loc.u_lightDir, LIGHT_DIR);
    gl.uniform1f(this.prog.loc.u_emissive, (this.emissive = 0));
    gl.uniform1f(this.prog.loc.u_white, (this.white = 0));
    gl.uniform1f(this.prog.loc.u_lightFull, mapLight.full);
    gl.frontFace(gl.CCW);
  }

  // model: mat4 (model space -> world); skin: Pose.skin (or IDENTITY_SKIN); light: rgb
  // multiplier; emissive: 1 glows unlit; white: 0..1 toward white (spawn protection).
  draw(mesh, model, skin, light, emissive = 0, white = 0) {
    const gl = this.gl;
    if (emissive !== this.emissive) gl.uniform1f(this.prog.loc.u_emissive, (this.emissive = emissive));
    if (white !== this.white) gl.uniform1f(this.prog.loc.u_white, (this.white = white));
    gl.uniform1ui(this.prog.loc.u_id, (nextId = (nextId + 1) & 1023));
    gl.uniformMatrix4fv(this.prog.loc.u_bones, false, foldBones(this.bones, model, skin, mesh.bones), 0, mesh.bones * 16);
    gl.uniform3fv(this.prog.loc.u_light, light);
    gl.bindVertexArray(mesh.vao);
    if (mesh.shell && !effectPerf.shells) gl.disable(gl.CULL_FACE);
    gl.drawElements(gl.TRIANGLES, mesh.count, mesh.indexType, 0);
    if (!mesh.shell) return;
    if (!effectPerf.shells) {
      gl.enable(gl.CULL_FACE);
      return;
    }
    // The inside after the outside, so whatever the outside covers is not shaded twice.
    gl.cullFace(gl.FRONT);
    gl.drawElements(gl.TRIANGLES, mesh.count, mesh.indexType, 0);
    gl.cullFace(gl.BACK);
  }

  end() {
    const gl = this.gl;
    gl.bindVertexArray(null);
    gl.frontFace(gl.CW);
  }
}

// Temporary switches for measuring (client/gl/grenadefx.js and blast.js show them as `perf`):
// first: effects in sight before the world; sort: nearest first; cull: only what the view
// holds; shells: a cloud's outside before its inside.
export const effectPerf = { first: true, sort: true, cull: true, shells: true };

const HIDDEN = 0, FIRST = 1, REST = 2; // when an effect is drawn
const BESIDE = 140; // an effect this near is drawn first with no look (about a smoke's radius)
const KEY = 4096; // a sort key: whole units of distance times this, plus the draw

// The opaque draws of the effects (GrenadeFx, Blasts): smoke, fires, explosions can cover
// the screen, so whatever they hide should not be shaded first. An effect the camera has a
// clear line to is drawn before the world (drawFirst), the rest after it (draw: a wall may
// hide them), the nearest draw first, none outside the view.
export class EffectDraws {
  // At most `draws` draws of `effects` effects.
  constructor(gl, draws, effects) {
    this.renderer = new SkinnedRenderer(gl);
    this.perf = effectPerf;
    this.world = null; // the CollisionWorld and WorldVis (main sets them with the map)
    this.vis = null;
    // Per frame: what to draw.
    this.n = 0;
    this.mesh = new Array(draws).fill(null);
    this.model = Array.from({ length: draws }, () => new Float32Array(16));
    this.light = Array.from({ length: draws }, () => new Float32Array(3));
    this.emissive = new Uint8Array(draws);
    this.effect = new Int16Array(draws); // the effect a draw belongs to, -1: none (drawn after the world)
    this.onFloor = new Uint8Array(draws); // lies on the floor: after the marks and shadows printed there
    this.middle = new Float64Array(effects * 3); // the effects' middles
    this.reach = new Float64Array(effects); // how far their draws in view reach from there
    this.when = new Uint8Array(effects);
    this.key = new Float64Array(draws); // -1: out of the view
    this.order = new Float64Array(draws);
    this.eye = new Float32Array(3);
    this.ball = new Float64Array(4);
    this.box = new Float64Array(6);
    this.trace = new Trace();
  }

  // Before the world is drawn.
  drawFirst(viewProj) {
    if (!this.n) return;
    eyeOf(this.eye, viewProj);
    this.reach.fill(0);
    for (let i = 0; i < this.n; i++) this.place(viewProj, i);
    for (let e = 0; e < this.when.length; e++) this.when[e] = this.reach[e] > 0 ? this.sight(e * 3) : HIDDEN;
    this.run(viewProj, FIRST);
  }

  // After the world, decals and shadows.
  draw(viewProj) {
    if (!this.n) return;
    if (this.vis && this.perf.cull) {
      const b = this.box, m = this.middle;
      for (let e = 0; e < this.when.length; e++) {
        if (this.when[e] !== REST) continue;
        for (let c = 0; c < 3; c++) {
          b[c] = m[e * 3 + c] - this.reach[e];
          b[c + 3] = m[e * 3 + c] + this.reach[e];
        }
        if (!this.vis.seesBox(b)) this.when[e] = HIDDEN;
      }
    }
    this.run(viewProj, REST);
  }

  // Draw i's sort key, -1 out of the view, and its part of its effect's reach.
  place(viewProj, i) {
    const m = this.model[i], b = this.ball, s = this.mesh[i].radius;
    b[0] = m[12]; b[1] = m[13]; b[2] = m[14];
    b[3] = s * Math.sqrt(Math.max(m[0] * m[0] + m[1] * m[1] + m[2] * m[2], m[4] * m[4] + m[5] * m[5] + m[6] * m[6],
      m[8] * m[8] + m[9] * m[9] + m[10] * m[10]));
    if (this.perf.cull && !sphereInViewAt(viewProj, b)) {
      this.key[i] = -1;
      return;
    }
    const dx = b[0] - this.eye[0], dy = b[1] - this.eye[1], dz = b[2] - this.eye[2];
    // A round thing by its near side, a flat one facing the camera (emissive) by its middle.
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) - (this.emissive[i] ? 0 : b[3]);
    this.key[i] = this.perf.sort ? Math.floor(Math.max(d, 0)) * KEY + i : i;
    const e = this.effect[i];
    if (e < 0) return;
    const q = this.middle, ex = b[0] - q[e * 3], ey = b[1] - q[e * 3 + 1], ez = b[2] - q[e * 3 + 2];
    this.reach[e] = Math.max(this.reach[e], Math.sqrt(ex * ex + ey * ey + ez * ez) + b[3]);
  }

  // FIRST with a clear line to the effect whose middle is at o in `middle`, else REST.
  sight(o) {
    const q = this.middle, e = this.eye;
    if (!this.perf.first || !this.world) return REST;
    const dx = q[o] - e[0], dy = q[o + 1] - e[1], dz = q[o + 2] - e[2];
    if (dx * dx + dy * dy + dz * dz < BESIDE * BESIDE) return FIRST;
    traceHull(this.world, HULL_POINT, e[0], e[1], e[2], q[o], q[o + 1], q[o + 2], this.trace);
    return this.trace.fraction === 1 ? FIRST : REST;
  }

  run(viewProj, when) {
    let k = 0;
    for (let i = 0; i < this.n; i++) {
      if (this.key[i] < 0) continue;
      const e = this.effect[i], w = e < 0 ? REST : this.when[e];
      if ((w === FIRST && this.onFloor[i] ? REST : w) === when) this.order[k++] = this.key[i];
    }
    if (!k) return;
    if (this.perf.sort) this.order.subarray(0, k).sort();
    const r = this.renderer;
    r.begin(viewProj);
    for (let j = 0; j < k; j++) {
      const i = this.order[j] % KEY;
      r.draw(this.mesh[i], this.model[i], IDENTITY_SKIN, this.light[i], this.emissive[i]);
    }
    r.end();
  }
}

const shadowPrograms = new WeakMap();

// Sun shadows of characters (client/gl/playermodels.js): a body drawn flattened onto its
// floor along the sun (the flattening folded into its model matrix, shared/sun.js
// shadowMatrix), writing only the albedo target's light, blended by MIN to `level`: a
// sunlit floor darkens to the shade level, a floor already darker stays, and limbs over
// each other never darken it twice. Printed as shade dots like the map's own shadows.
export class SkinnedShadows {
  constructor(gl) {
    this.gl = gl;
    let p = shadowPrograms.get(gl);
    if (!p) shadowPrograms.set(gl, (p = program(gl, SKINNED_VS, SKINNED_SHADOW_FS, ['u_viewProj', 'u_bones', 'u_level'])));
    this.prog = p;
    this.bones = new Float32Array(MAX_BONES * 16);
    this.level = -1;
  }

  begin(viewProj, gbuf) {
    const gl = this.gl;
    gl.useProgram(this.prog.p);
    gl.uniformMatrix4fv(this.prog.loc.u_viewProj, false, viewProj);
    this.level = -1;
    gbuf.albedo(true);
    gl.colorMask(false, false, false, true); // the light only
    gl.enable(gl.BLEND);
    gl.blendEquationSeparate(gl.FUNC_ADD, gl.MIN);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE); // flattened, half the triangles face down
  }

  // mesh: a SkinnedMesh; model: its model matrix with the flattening folded in; level: the
  // light (0..1) the floor takes under it at most.
  draw(mesh, model, skin, level) {
    const gl = this.gl;
    if (level !== this.level) gl.uniform1f(this.prog.loc.u_level, (this.level = level));
    gl.uniformMatrix4fv(this.prog.loc.u_bones, false, foldBones(this.bones, model, skin, mesh.bones), 0, mesh.bones * 16);
    gl.bindVertexArray(mesh.vao);
    gl.drawElements(gl.TRIANGLES, mesh.count, mesh.indexType, 0);
  }

  end(gbuf) {
    const gl = this.gl;
    gl.bindVertexArray(null);
    gl.enable(gl.CULL_FACE);
    gl.depthMask(true);
    gl.blendEquation(gl.FUNC_ADD);
    gl.disable(gl.BLEND);
    gbuf.albedo(false);
  }
}

// The light the world shader prints (WORLD_FS: the lifted lightmap's brightness over the
// map's full level, to the 0.8) from a lightmap sample (0..255 rgb).
export function printedLight(rgb) {
  const lum = 1.45 * (0.3 * Math.pow(rgb[0] / 255, 0.6) + 0.59 * Math.pow(rgb[1] / 255, 0.6) + 0.11 * Math.pow(rgb[2] / 255, 0.6));
  return Math.pow(Math.min(1, lum / mapLight.full), 0.8);
}

// Model brightness from a lightmap sample (0..255 rgb), lifted like the world shader's
// pow(lm, 0.6) * 1.45, with a floor so models never vanish in black corners.
export function modelLight(out, rgb) {
  for (let c = 0; c < 3; c++) out[c] = Math.max(0.25, Math.min(1.6, Math.pow(rgb[c] / 255, 0.6) * 1.45));
  return out;
}
