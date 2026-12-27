// WebGL2 renderer: one VBO + one index buffer for the whole map, drawn comic style.
// A frame: begin() binds the G-buffer (client/gl/gbuffer.js); render() draws the opaque
// world, sky brushes, sky fill, overlays (decals, debris, players) and see-through faces
// (as a dot screen) into it; the first-person view goes in after a depth clear; then
// composite() prints the whole frame to the canvas in one pass (ink lines, halftone).

import {
  WORLD_VS, WORLD_FS, WORLD_SOLID_FS, GLASS_VS, GLASS_DEPTH_FS, GLASS_DOTS_FS, SKY_MESH_VS, SKY_FILL_VS, SKY_FS, COMPOSITE_VS, COMPOSITE_FS, INK_FS, INK_VS, INK_CELL_FS, INK_MASK_FS, INK_REACH,
} from './shaders.js';
import { VERTEX_STRIDE } from '../mapmesh.js';
import { withOriginalColor } from '../texcolors.js';
import { classify } from '../../shared/materials.js';
import { CONTENTS_WATER, CONTENTS_SLIME, CONTENTS_LAVA } from '../../shared/bsp.js';
import { program } from './program.js';
import { GBuffer } from './gbuffer.js';
import { mapLight } from './skinned.js';
import { GpuTimer, PASS } from './gputimer.js';
import { FrameGate } from './framegate.js';
import { FlashLights } from './flashes.js';
import { Afterimage } from './afterimage.js';
import { WorldVis } from './worldvis.js';
import { clock } from '../clock.js';
import { Antialias, AA, aaBytes } from './antialias.js';
import { jitterClip, invert } from './mat4.js';

// The light that prints fully lit: this share of the map's lit lightmap texels is at or
// below it (sunlit ground and walls on outdoor maps, lamp pools indoors).
const LIGHT_FULL_SHARE = 0.75;
// The widest a world pattern mark prints, half of it as a share of the ink outlines' line
// spacing (WORLD_FS u_mark): a mark a little thinner than an outline.
const MARK_WEIGHT = 0.4;

// Doubles go to WebGL through these and the *fv forms: as arguments of a call they were each
// a new heap number (~25 a frame; the per-frame rules in CLAUDE.md, Phase 15b).
const U1 = new Float32Array(1), U2 = new Float32Array(2), U3 = new Float32Array(3), U4 = new Float32Array(4);

const COMPOSITE_UNIFORMS = ['u_albedo', 'u_depth', 'u_ink', 'u_res', 'u_gscale', 'u_line', 'u_dot', 'u_zoom',
  'u_bands', 'u_lift', 'u_style', 'u_calm', 'u_soft', 'u_dead', 'u_fog', 'u_sight', 'u_inkaa', 'u_inklow', 'u_mapfog',
  'u_blast', 'u_blastR', 'u_blastK', 'u_invViewProj', 'u_eye'];
const NO_INK = new Float32Array(4);
const INK_UNIFORMS = ['u_tiled', 'u_mask', 'u_normal', 'u_depth', 'u_line', 'u_gscale', 'u_istep', 'u_zoom'];
// The media the camera can be in (COMPOSITE_FS u_fog, u_sight): a tone, an e-fold in
// units, the share of it over the first-person view. Water's tone is the map's own.
const VIEW_TINT = 0.25; // a liquid over the first-person view
const SMOKE_FOG = [0.86, 0.86, 0.84, 28, 0]; // the cloud's own grey; about arm's length still shows
const WATER_SIGHT = 160;
const WATER_LIGHT = 0.45; // the water's tone: its brightest channel at least this
const SLIME_FOG = [0.36, 0.5, 0.14, 80, VIEW_TINT];
const LAVA_FOG = [0.92, 0.42, 0.1, 40, VIEW_TINT];
const CLOUD_W = 1024, CLOUD_H = 512; // the sky's cloud map (cloudMap)

// A map's env_fog (CS:CZ's, the css_ ports and de_cache): [r, g, b, density] (0..1 colors) or
// null. Its startdist / enddist are left out: GoldSrc's fog is GL_EXP2 by density alone.
export function fogOf(entities) {
  const e = entities.find((x) => x.classname === 'env_fog');
  const density = e ? +e.density : 0;
  if (!(density > 0)) return null;
  const c = (e.rendercolor || '').trim().split(/\s+/).map(Number);
  const ch = (i) => (Number.isFinite(c[i]) ? Math.min(Math.max(c[i], 0), 255) / 255 : 0.75);
  return [ch(0), ch(1), ch(2), Math.min(density, 0.01)];
}

// Whether the ink pass runs once a canvas pixel (r_ink_lowres `on`) at render scale `s` with
// anti-aliasing mode `aa`: from 2x up (a quarter of its fetches at 2x; the lines lose some of
// the supersampling's smoothing), and not with FXAA, SMAA or TAA, whose passes work on the
// ink at the G-buffer's resolution.
export const lowInkAt = (on, s, aa) => on && s >= 2 - 1e-6 && (aa === AA.OFF || aa === AA.CORNERS);

// The render scale the GPU can hold for a w x h canvas: at most `scale`, within the largest
// texture side and `maxPixels` texels.
export function clampScale(scale, w, h, maxSize, maxPixels) {
  return Math.min(scale, maxSize / w, maxSize / h, Math.sqrt(maxPixels / (w * h)));
}

export class Renderer {
  // lowLatency (r_lowlatency): a desynchronized canvas, presented without the browser's
  // compositor where the browser allows it (Chrome on Windows): a frame less between the
  // mouse and the screen, but the display may scan out while the print is still being
  // written (a tear during fast turns). Off by default. (Before the deferred print,
  // when every pass drew into the canvas, its half-drawn frames flickered.)
  constructor(canvas, lowLatency = false) {
    const gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      depth: false, // the G-buffer has its own; the canvas only gets the composite
      stencil: false,
      powerPreference: 'high-performance',
      desynchronized: lowLatency,
      preserveDrawingBuffer: false,
    });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    // Supersampling (a render scale over 1) is capped by what the GPU can hold: the largest
    // texture and `maxPixels` texels (r_supersample_max; a 5x G-buffer of a 1440p window would
    // be 92 Mpx, ~1.4 GB of targets). `capped` says the scale asked for was cut.
    this.maxSize = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
    this.maxPixels = 64e6;
    this.capped = false;
    this.canvas = canvas;
    this.gbuf = new GBuffer(gl); // first: it sets the shader defines (DEPTH_PACKED)
    const worldUniforms = ['u_viewProj', 'u_lightmap', 'u_time', 'u_zoom', 'u_dot', 'u_lightFull', 'u_mark', 'u_look', 'u_broken',
      'u_moverBase', 'u_moverEnd', 'u_movers', 'u_jitter', 'u_flash', 'u_flashK', 'u_flashN'];
    this.flashes = new FlashLights(); // muzzle flashes and explosions lighting the world
    // The opaque bulk with a shader that never discards; alpha-tested and see-through faces
    // with the one that does.
    this.solid = program(gl, WORLD_VS, WORLD_SOLID_FS, worldUniforms);
    this.world = program(gl, WORLD_VS, WORLD_FS, worldUniforms);
    // Glass and water: their depth alone, then the nearest layer's color (see render()).
    this.glassDepth = program(gl, GLASS_VS, GLASS_DEPTH_FS, worldUniforms);
    this.glassDots = program(gl, GLASS_VS, GLASS_DOTS_FS, worldUniforms);
    this.glass = program(gl, GLASS_VS, WORLD_FS, worldUniforms);
    this.broken = new Uint32Array(8); // bit per breakable slot
    this.movers = null; // shared/doors.js Doors: slots above slotBase are drawn moved
    const skyUniforms = ['u_eye', 'u_horizon', 'u_time', 'u_clouds', 'u_sun', 'u_backdrop'];
    this.skyMesh = program(gl, SKY_MESH_VS, SKY_FS, ['u_viewProj', ...skyUniforms]);
    this.skyFill = program(gl, SKY_FILL_VS, SKY_FS, ['u_invViewProj', ...skyUniforms]);
    // The clouds' map, on unit 1 for the sky (the lightmap keeps unit 0).
    this.cloudTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.cloudTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, CLOUD_W, CLOUD_H, 0, gl.RG, gl.UNSIGNED_BYTE, cloudMap());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    this.comp = program(gl, COMPOSITE_VS, COMPOSITE_FS, COMPOSITE_UNIFORMS);
    this.ink = program(gl, INK_VS, INK_FS, INK_UNIFORMS);
    // (DEPTH_PACKED cannot be read between texels: there every tile is inked)
    this.inkCells = this.gbuf.packed ? null : program(gl, COMPOSITE_VS, INK_CELL_FS, ['u_normal', 'u_depth']);
    this.inkMask = this.gbuf.packed ? null : program(gl, COMPOSITE_VS, INK_MASK_FS, ['u_cells', 'u_depth', 'u_line', 'u_gscale']);
    this.afterimage = new Afterimage(gl); // the flashbang's frozen frame
    // Anti-aliasing besides supersampling (style.aa, r_inkaa). With TAA the world (and the
    // decals on it, overlays marked `jittered`) is drawn `jitter` (normalized device
    // coordinates) off each frame; what moves by itself (models, effects, the first-person
    // view) is not: TAA keeps no history there, and jittered it would shimmer.
    this.aa = new Antialias(gl, !this.gbuf.packed);
    this.jitter = new Float32Array(2);
    this.jViewProj = new Float32Array(16);
    this.jInvViewProj = new Float32Array(16);
    this.timer = new GpuTimer(gl); // GPU time per pass (cl_showfps 3)
    this.gate = new FrameGate(gl); // frames in flight (r_frames_ahead)
    this.emptyVao = gl.createVertexArray();
    this.vao = null;
    this.opaqueCount = 0;
    this.cutoutCount = 0;
    this.skyCount = 0;
    this.transCount = 0;
    this.horizon = new Float32Array([0.76, 0.89, 0.93]);
    this.sun = new Float32Array(3); // toward the map's sun (0: none), for the sky
    this.backdrop = new Float32Array(4); // its far silhouette: color, kind (setSky)
    this.mapFog = new Float32Array(4); // the map's env_fog: color, density (0: none; setSky, fogOf)
    // The print (client/settings.js r_* cvars): comic or plain, ink line width and dot
    // size relative to the screen height, light bands.
    // calm: the radius (px) of the dot-free zone round the screen center (the crosshair);
    // soft: soft shade dots (r_halftone_style 1).
    // dead: 0..1, our death's red-brown print (client/deathpanel.js).
    // smoke: 0..1, the camera inside a smoke cloud: the print fogs over with distance.
    // liquid: the CONTENTS_* the camera is in (water, slime, lava), else 0: the same fog,
    // the liquid's, under a longer sight, and the first-person view tinted.
    // aa: the anti-aliasing mode (client/gl/antialias.js AA).
    // blast: the bomb's shockwave (client/bombfx.js BombFx: its center, front, kill ranges,
    // marks, dome and impact frame), painted while its marks show; null: none.
    this.style = {
      comic: true, ink: 1, inkLow: false, crisp: true, wallMarks: true, dots: 0, bands: 0, lift: 0.3, calm: 0, soft: false, aa: AA.CORNERS, dead: 0, smoke: 0,
      liquid: 0, blast: null,
    };
    // The last render's camera (unjittered), for the composite's world positions.
    this.lowInk = false; // the ink at the canvas's resolution this frame (resize)
    this.invViewProj = new Float32Array(16);
    this.eye = new Float32Array(3);
    this.waterFog = [0.2, 0.33, 0.36, WATER_SIGHT, VIEW_TINT]; // set per map (loadMap)
    // The liquid and smoke the composite's fog uniforms were last given: uploaded only when
    // they change (NaN: again).
    this.fogLiquid = NaN;
    this.fogSmoke = NaN;
    this.novis = false; // r_novis: draw the whole world (no visibility culling)
    this.zoom = 1; // 90 / fov
    // The canvas's size on the page, kept by a ResizeObserver: reading clientWidth every
    // frame forces a layout whenever the DOM changed since the last one (a kill notice, a
    // console line written while the ticks ran).
    this.cssWidth = canvas.clientWidth;
    this.cssHeight = canvas.clientHeight;
    new ResizeObserver((entries) => {
      const r = entries[entries.length - 1].contentRect;
      this.cssWidth = r.width;
      this.cssHeight = r.height;
    }).observe(canvas);

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.frontFace(gl.CW); // GoldSrc faces wind clockwise seen from the front
  }

  // bsp: for the visible-world culling (WorldVis; without it everything is drawn).
  loadMap(mesh, bsp = null) {
    const gl = this.gl;
    // Under water the print fogs toward the map's water as the world prints it (WORLD_FS:
    // lifted and saturated): its first ! texture's measured color, else the class's teal,
    // brightened to WATER_LIGHT at least (de_playground's !watergreen fogged to near black).
    const wn = (bsp && bsp.textureNames.find((n) => n[0] === '!')) || '!water';
    this.fogLiquid = NaN;
    const m = withOriginalColor(classify(wn), wn), wf = this.waterFog;
    for (let k = 0; k < 3; k++) wf[k] = Math.pow((k === 0 ? m.r : k === 1 ? m.g : m.b) / 255, 0.8);
    const grey = wf[0] * 0.3 + wf[1] * 0.59 + wf[2] * 0.11;
    for (let k = 0; k < 3; k++) wf[k] = Math.min(1, Math.max(0, grey + (wf[k] - grey) * 1.25));
    const lift = WATER_LIGHT / Math.max(wf[0], wf[1], wf[2], 0.01);
    if (lift > 1) for (let k = 0; k < 3; k++) wf[k] = Math.min(1, wf[k] * lift);
    // The last map's GPU memory goes now, not whenever garbage collection reaches the
    // wrappers: the editor's 3D view loads a map 400 ms after every edit.
    if (this.vao) gl.deleteVertexArray(this.vao);
    if (this.vbo) gl.deleteBuffer(this.vbo);
    if (this.ibo) gl.deleteBuffer(this.ibo);
    if (this.lightmapTex) gl.deleteTexture(this.lightmapTex);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
    const S = VERTEX_STRIDE;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, S, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, S, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, S, 20);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.BYTE, true, S, 28);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 4, gl.UNSIGNED_BYTE, true, S, 32);
    gl.enableVertexAttribArray(5);
    gl.vertexAttribIPointer(5, 4, gl.UNSIGNED_BYTE, S, 36);

    // The map's ranges, then two regions taking the visible world's indices in turns
    // (WorldVis): one is written while the GPU may still read last frame's.
    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, (mesh.indices.length + 2 * mesh.worldOpaqueCount) * 4, gl.DYNAMIC_DRAW);
    gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, mesh.indices);
    gl.bindVertexArray(null);
    this.visBase = mesh.indices.length;
    this.worldOpaque = mesh.worldOpaqueCount;
    this.visTurn = 0;
    this.vis = bsp ? new WorldVis(bsp, mesh) : null;

    const lm = mesh.lightmap;
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, lm.width, lm.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, lm.data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    this.vao = vao;
    this.vbo = vbo;
    this.ibo = ibo;
    this.lightmapTex = tex;
    this.opaqueCount = mesh.opaqueCount;
    this.cutoutCount = mesh.cutoutCount;
    this.skyCount = mesh.skyCount;
    this.transCount = mesh.transCount;
    this.transAlike = mesh.transAlike;
    mapLight.full = fullLight(lm.data);
    this.afterimage.warm(this.canvas.width, this.canvas.height);
    this.aa.reset();
  }

  // Hides (or restores) a breakable's faces without touching the vertex buffer.
  setBroken(slot, broken) {
    const bit = 1 << (slot & 31);
    if (broken) this.broken[slot >> 5] |= bit;
    else this.broken[slot >> 5] &= ~bit;
  }

  clearBroken() {
    this.broken.fill(0);
  }

  // Doors and buttons (shared/doors.js): their slots take its matrices every frame.
  setMovers(doors) {
    this.movers = doors && doors.count ? doors : null;
  }

  // pixels: canvas pixels per page pixel (r_hidpi); scale: the render (G-buffer) resolution
  // relative to the canvas (mat_viewportscale, r_dynres; over 1 supersamples). The print
  // always runs at the canvas's resolution, so the dots stay crisp at any render scale and
  // the ink is filtered from the G-buffer's.
  resize(scale = 1, pixels = 1) {
    const c = this.canvas;
    const w = Math.max(1, Math.round(this.cssWidth * pixels));
    const h = Math.max(1, Math.round(this.cssHeight * pixels));
    let changed = false;
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
      changed = true;
    }
    // The anti-aliasing targets count against the cap too (TAA: ~30 bytes a texel more).
    const aa = this.style.aa;
    const s = clampScale(scale, w, h, this.maxSize, this.maxPixels * 15 / (15 + aaBytes(aa, !this.gbuf.packed)));
    this.capped = s < scale - 1e-6;
    const gw = Math.max(1, Math.round(w * s)), gh = Math.max(1, Math.round(h * s));
    if (gw !== this.gbuf.width || gh !== this.gbuf.height) changed = true;
    this.lowInk = lowInkAt(this.style.inkLow, s, aa);
    this.gbuf.resize(gw, gh, s > 2 + 1e-6, aa === AA.TAA, this.lowInk ? w : gw, this.lowInk ? h : gh);
    if (changed) this.timer.reset(); // the GPU's work per frame changed: its readings start over
    return w / h;
  }

  // The render scale in effect: G-buffer rows per canvas row.
  get renderScale() {
    return this.gbuf.height / Math.max(1, this.canvas.height);
  }

  // Halftone cell in pixels (0: flat tones), from the screen height like the ink.
  dotSize() {
    return this.style.dots > 0 ? Math.max(3, this.canvas.height / 165) * this.style.dots : 0;
  }

  setWorldUniforms(w, viewProj, time) {
    const gl = this.gl;
    gl.useProgram(w.p);
    gl.uniformMatrix4fv(w.loc.u_viewProj, false, viewProj);
    U1[0] = time;
    gl.uniform1fv(w.loc.u_time, U1);
    U1[0] = this.zoom;
    gl.uniform1fv(w.loc.u_zoom, U1);
    U1[0] = this.dotSize();
    gl.uniform1fv(w.loc.u_dot, U1);
    U1[0] = mapLight.full;
    gl.uniform1fv(w.loc.u_lightFull, U1);
    // (MARK_WEIGHT of the ink's line spacing, as composite() works it out, in G-buffer texels)
    U1[0] = MARK_WEIGHT * Math.max(1, Math.round(this.canvas.height / 540 * (this.style.ink || 1))) * this.renderScale;
    gl.uniform1fv(w.loc.u_mark, U1);
    U2[0] = this.style.crisp ? 1 : 0;
    U2[1] = this.style.wallMarks ? 1 : 0;
    gl.uniform2fv(w.loc.u_look, U2);
    gl.uniform1i(w.loc.u_lightmap, 0);
    gl.uniform4uiv(w.loc.u_broken, this.broken);
    gl.uniform1ui(w.loc.u_moverBase, this.movers ? this.movers.slotBase : 255);
    gl.uniform1ui(w.loc.u_moverEnd, this.movers ? this.movers.slotBase + this.movers.count : 255);
    gl.uniform2fv(w.loc.u_jitter, this.jitter);
    if (this.movers) gl.uniform4fv(w.loc.u_movers, this.movers.matrix, 0, this.movers.count * 12); // the movers there are
    const f = this.flashes;
    gl.uniform1i(w.loc.u_flashN, f.count);
    if (f.count) {
      gl.uniform4fv(w.loc.u_flash, f.pos);
      gl.uniform1fv(w.loc.u_flashK, f.k);
    }
  }

  setSkyUniforms(s, eye, time) {
    const gl = this.gl;
    gl.useProgram(s.p);
    gl.uniform3fv(s.loc.u_eye, eye);
    gl.uniform3fv(s.loc.u_horizon, this.horizon);
    gl.uniform3fv(s.loc.u_sun, this.sun);
    gl.uniform4fv(s.loc.u_backdrop, this.backdrop);
    U1[0] = time;
    gl.uniform1fv(s.loc.u_time, U1);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.cloudTex);
    gl.uniform1i(s.loc.u_clouds, 1);
  }

  // The map's sky: its sun (shared/sun.js sunOf, toward it; null: none) and the far
  // silhouette its name suggests (backdropOf).
  setSky(sun, name, fog = null) {
    this.sun.fill(0);
    if (sun) this.sun.set(sun);
    this.mapFog.fill(0);
    if (fog) this.mapFog.set(fog);
    const b = backdropOf(name);
    this.backdrop.set(b ? [...b.color, b.kind] : [0, 0, 0, 0]);
  }

  // Starts a frame in the G-buffer.
  begin() {
    this.timer.mark(PASS.CLEAR);
    this.gbuf.begin();
  }

  // overlays: objects with draw(viewProj) (decals, debris, players), drawn after the
  // sky and before see-through surfaces; their GPU time counts under their 'pass' (PASS.EFFECTS
  // by default).
  // The time is clock.t (seconds; set by the caller).
  render(viewProj, invViewProj, eye, overlays = null) {
    const gl = this.gl, time = clock.t;
    const still = viewProj; // overlays that move by themselves are drawn without the jitter
    this.invViewProj.set(invViewProj);
    this.eye[0] = eye[0];
    this.eye[1] = eye[1];
    this.eye[2] = eye[2];
    if (this.style.aa === AA.TAA) {
      this.aa.jitterFor(this.gbuf.width, this.gbuf.height, viewProj, invViewProj, this.jitter);
      this.jViewProj.set(viewProj);
      jitterClip(this.jViewProj, this.jitter[0], this.jitter[1]);
      invert(this.jInvViewProj, this.jViewProj);
      viewProj = this.jViewProj;
      invViewProj = this.jInvViewProj;
    } else {
      this.jitter[0] = 0;
      this.jitter[1] = 0;
    }
    const w = this.world;
    const t = this.timer;
    this.flashes.update(time, viewProj);
    // Smoke, fires and explosions in sight before the world: it is not shaded behind them.
    if (overlays) {
      t.mark(PASS.EFFECTS);
      for (let i = 0; i < overlays.length; i++) if (overlays[i].drawFirst) overlays[i].drawFirst(still);
    }
    if (this.vao) {
      t.mark(PASS.WORLD);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.lightmapTex);
      gl.bindVertexArray(this.vao);
      this.setWorldUniforms(this.solid, viewProj, time);
      // The visible world nearest first (r_novis 0), then the brush entities' opaque faces.
      const n = this.vis && !this.novis ? this.vis.update(eye, viewProj) : -1;
      if (this.vis && this.novis) this.vis.on = false; // nothing culled by it, models neither
      if (n < 0) gl.drawElements(gl.TRIANGLES, this.opaqueCount, gl.UNSIGNED_INT, 0);
      else {
        const at = this.visBase + this.visTurn * this.worldOpaque;
        this.visTurn ^= 1;
        if (n > 0) {
          gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, at * 4, this.vis.out, 0, n);
          gl.drawElements(gl.TRIANGLES, n, gl.UNSIGNED_INT, at * 4);
        }
        const rest = this.opaqueCount - this.worldOpaque;
        if (rest > 0) gl.drawElements(gl.TRIANGLES, rest, gl.UNSIGNED_INT, this.worldOpaque * 4);
      }
      // Set either way: see-through faces draw with it too.
      this.setWorldUniforms(w, viewProj, time);
      if (this.cutoutCount > 0) gl.drawElements(gl.TRIANGLES, this.cutoutCount, gl.UNSIGNED_INT, this.opaqueCount * 4);

      // Sky brushes write depth like walls, so nothing behind them shows through.
      if (this.skyCount > 0) {
        t.mark(PASS.SKY);
        this.setSkyUniforms(this.skyMesh, eye, time);
        gl.uniformMatrix4fv(this.skyMesh.loc.u_viewProj, false, viewProj);
        gl.drawElements(gl.TRIANGLES, this.skyCount, gl.UNSIGNED_INT, (this.opaqueCount + this.cutoutCount) * 4);
      }
    }

    // Fill whatever nothing covered (cracks, outside the map): depth LEQUAL on the far plane.
    t.mark(PASS.SKY);
    this.setSkyUniforms(this.skyFill, eye, time);
    gl.uniformMatrix4fv(this.skyFill.loc.u_invViewProj, false, invViewProj);
    gl.bindVertexArray(this.emptyVao);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE); // fullscreen triangle winds CCW
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.CULL_FACE);
    gl.depthMask(true);
    gl.depthFunc(gl.LESS);

    if (overlays) {
      for (let i = 0; i < overlays.length; i++) {
        const o = overlays[i];
        t.mark(o.pass ?? PASS.EFFECTS);
        o.draw(o.jittered ? viewProj : still, this.gbuf);
      }
    }

    // Glass and water: opaque dots of a screen (WORLD_FS), so no sorting or blending. Panes
    // stand behind panes (cs_polaris, up to a dozen) and only the nearest one's dot stays, so
    // the depth goes first and one layer is shaded, not all. Panes of one opacity print the
    // same dots, so on a map with a single one the plain depth does (it stays between the
    // dots, where nothing reads it any more); else the dots' own: a faint pane would take away
    // the tint of a denser one behind it.
    // shortcut: a see-through '{' texture hides the panes behind its own holes (none of the 48 maps
    // here has one), cut the holes in GLASS_DOTS_FS too once a map does.
    if (this.vao && this.transCount > 0) {
      t.mark(PASS.GLASS);
      const at = (this.opaqueCount + this.cutoutCount + this.skyCount) * 4;
      gl.bindVertexArray(this.vao);
      gl.disable(gl.CULL_FACE);
      gl.colorMask(false, false, false, false);
      this.setWorldUniforms(this.transAlike ? this.glassDepth : this.glassDots, viewProj, time);
      gl.drawElements(gl.TRIANGLES, this.transCount, gl.UNSIGNED_INT, at);
      gl.colorMask(true, true, true, true);
      gl.depthFunc(gl.EQUAL);
      gl.depthMask(false);
      this.setWorldUniforms(this.glass, viewProj, time);
      gl.drawElements(gl.TRIANGLES, this.transCount, gl.UNSIGNED_INT, at);
      gl.depthMask(true);
      gl.depthFunc(gl.LESS);
      gl.enable(gl.CULL_FACE);
    }
    gl.bindVertexArray(null);
  }

  // Marks the G-buffer tiles where a line can be (INK_CELL_FS, INK_MASK_FS). Leaves the mask
  // on unit 3.
  markInkTiles(line, gscale) {
    const gl = this.gl, g = this.gbuf, c = this.inkCells, m = this.inkMask;
    gl.bindFramebuffer(gl.FRAMEBUFFER, g.cellFb);
    gl.viewport(0, 0, g.cellW, g.cellH);
    gl.useProgram(c.p);
    gl.uniform1i(c.loc.u_normal, 1);
    gl.uniform1i(c.loc.u_depth, 2);
    gl.bindSampler(1, g.linear);
    gl.bindSampler(2, g.linear);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindSampler(1, null);
    gl.bindSampler(2, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, g.maskFb);
    gl.viewport(0, 0, g.maskW, g.maskH);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, g.cells);
    gl.useProgram(m.p);
    gl.uniform1i(m.loc.u_cells, 3);
    gl.uniform1i(m.loc.u_depth, 2);
    U1[0] = line;
    gl.uniform1fv(m.loc.u_line, U1);
    U1[0] = gscale;
    gl.uniform1fv(m.loc.u_gscale, U1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindTexture(gl.TEXTURE_2D, g.mask);
  }

  // Prints the G-buffer to the canvas: the ink pass at the G-buffer's resolution (INK_FS,
  // skipped with no lines or r_comic 0), then the composite over the canvas. Leaves the
  // canvas bound (crosshair after it).
  composite() {
    const gl = this.gl, st = this.style;
    const h = this.canvas.height;
    const gscale = this.gbuf.width / this.canvas.width;
    const line = st.comic && st.ink > 0 ? Math.max(1, Math.round(h / 540 * st.ink)) : 0;
    this.timer.mark(PASS.INK);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.bindVertexArray(this.emptyVao);
    this.gbuf.bindTextures();
    if (line > 0) {
      // Tiles only at the G-buffer's resolution: for r_ink_lowres's quarter of the texels the
      // mask would cost about what it saves. Nor past the line spacing the mask is good for.
      const ink = this.ink, k = ink.loc, g = this.gbuf;
      const tiled = this.inkMask !== null && !this.lowInk && line * gscale < INK_REACH + 0.5;
      if (tiled) this.markInkTiles(line, gscale);
      g.beginInk();
      gl.useProgram(ink.p);
      gl.uniform1i(k.u_tiled, tiled ? 1 : 0);
      gl.uniform1i(k.u_mask, tiled ? 3 : 1); // (unit 3 else holds the ink target itself)
      gl.uniform1i(k.u_normal, 1);
      gl.uniform1i(k.u_depth, 2);
      U1[0] = line;
      gl.uniform1fv(k.u_line, U1);
      U1[0] = gscale;
      gl.uniform1fv(k.u_gscale, U1);
      U1[0] = this.lowInk ? gscale : 1;
      gl.uniform1fv(k.u_istep, U1);
      U1[0] = this.zoom;
      gl.uniform1fv(k.u_zoom, U1);
      if (tiled) {
        gl.clearBufferfv(gl.COLOR, 0, NO_INK);
        gl.drawArrays(gl.TRIANGLES, 0, g.maskW * g.maskH * 6);
        gl.bindTexture(gl.TEXTURE_2D, g.ink); // unit 3 again, for the anti-aliasing passes
      } else gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    this.timer.mark(PASS.AA);
    const plates = this.aa.run(st.aa, this.gbuf, line > 0);
    this.timer.mark(PASS.PRINT);
    // Over 2x the color plate and the ink are read through their mipmaps (a box filter over
    // the texels under each pixel; LINEAR alone reads 4 of them and aliases).
    if (this.gbuf.mips) this.gbuf.buildMips(plates.albedo, line > 0 && !this.lowInk ? plates.ink : null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, plates.albedo);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, plates.ink);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, h);
    const c = this.comp.loc;
    gl.useProgram(this.comp.p);
    gl.uniform1i(c.u_albedo, 0);
    gl.uniform1i(c.u_depth, 2);
    gl.uniform1i(c.u_ink, 3);
    gl.uniform2f(c.u_res, this.canvas.width, h);
    U2[0] = gscale;
    U2[1] = this.gbuf.height / h;
    gl.uniform2fv(c.u_gscale, U2);
    U1[0] = line;
    gl.uniform1fv(c.u_line, U1);
    U1[0] = this.dotSize();
    gl.uniform1fv(c.u_dot, U1);
    U1[0] = this.zoom;
    gl.uniform1fv(c.u_zoom, U1);
    U1[0] = st.bands;
    gl.uniform1fv(c.u_bands, U1);
    U1[0] = st.lift;
    gl.uniform1fv(c.u_lift, U1);
    gl.uniform1i(c.u_style, st.comic ? 1 : 0);
    U3[0] = this.canvas.width / 2;
    U3[1] = h / 2;
    U3[2] = st.calm;
    gl.uniform3fv(c.u_calm, U3);
    gl.uniform1f(c.u_soft, st.soft ? 1 : 0);
    U1[0] = st.dead;
    gl.uniform1fv(c.u_dead, U1);
    if (st.liquid !== this.fogLiquid || st.smoke !== this.fogSmoke) {
      this.fogLiquid = st.liquid;
      this.fogSmoke = st.smoke;
      const fog = st.liquid === CONTENTS_WATER ? this.waterFog : st.liquid === CONTENTS_SLIME ? SLIME_FOG
        : st.liquid === CONTENTS_LAVA ? LAVA_FOG : SMOKE_FOG;
      gl.uniform4f(c.u_fog, fog[0], fog[1], fog[2], st.liquid ? 1 : st.smoke);
      gl.uniform2f(c.u_sight, fog[3], fog[4]);
    }
    gl.uniform1f(c.u_inkaa, st.aa === AA.CORNERS ? 1 : 0);
    gl.uniform1f(c.u_inklow, this.lowInk ? 1 : 0);
    gl.uniform4fv(c.u_mapfog, this.mapFog);
    const b = st.blast;
    if (b !== null && b.marks > 0) {
      U4[0] = b.x;
      U4[1] = b.y;
      U4[2] = b.z;
      U4[3] = b.front;
      gl.uniform4fv(c.u_blast, U4);
      U4[0] = b.killArmor;
      U4[1] = b.killBare;
      U4[2] = b.range;
      U4[3] = b.marks;
      gl.uniform4fv(c.u_blastR, U4);
      U3[0] = b.impact;
      U3[1] = b.dome;
      // A pixel's width at depth 1: a clip x of 2 / width at clip w 1, turned into the world
      // (the inverse's first column; the clip position scales with the depth).
      const m = this.invViewProj;
      U3[2] = 2 / this.canvas.width * Math.sqrt(m[0] * m[0] + m[1] * m[1] + m[2] * m[2]);
      gl.uniform3fv(c.u_blastK, U3);
      gl.uniformMatrix4fv(c.u_invViewProj, false, this.invViewProj);
      gl.uniform3fv(c.u_eye, this.eye);
    } else {
      U4.fill(0);
      gl.uniform4fv(c.u_blastR, U4);
      U3.fill(0);
      gl.uniform3fv(c.u_blastK, U3);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.enable(gl.CULL_FACE);
    gl.enable(gl.DEPTH_TEST);
  }
}

// The far silhouette round a map's horizon (SKY_FS), by words in its name: dunes for the
// desert maps, a city's skyline for the towns and offices, mountains for the snow and the
// hills; none for the rest (an aim map's void, a playground).
const BACKDROPS = [
  { words: ['dust', 'mirage', 'desert', 'oasis', 'airstrip', 'aztec', 'dune'], kind: 1, color: [0.86, 0.74, 0.55] },
  { words: ['office', 'polaris', 'italy', 'assault', 'estate', 'havana', 'inkwell', 'nuke', 'train', 'overpass',
    'backalley', 'siege', 'chateau', 'india', 'cache'], kind: 2, color: [0.58, 0.63, 0.72] },
  { words: ['snow', 'militia', 'cbble', 'inferno', 'oilrig', 'survivor', 'alpine'], kind: 3, color: [0.6, 0.67, 0.76] },
];
export function backdropOf(name = '') {
  const n = name.toLowerCase();
  return BACKDROPS.find((b) => b.words.some((w) => n.includes(w))) || null;
}

// The sky's clouds (SKY_FS), drawn at load: cumulus of round puffs on a flat base, [middle,
// base, half width] in texels, small ones low over the horizon, big ones above. The map wraps
// round half the horizon (CLOUD_W texels) and is conformal (Mercator), so a circle here is a
// circle in the sky. Two distances a texel, 0.5 on the edge, CLOUD_EDGE texels either way: the
// cloud's outline, and its sunlit part (the same puffs smaller and raised, so the underside
// keeps a scalloped band of shade).
const CLOUDS = [
  [60, 30, 46], [240, 22, 26], [560, 32, 34], [735, 22, 52], [905, 40, 24],
  [170, 118, 58], [480, 84, 40], [845, 132, 70],
  [320, 222, 92], [660, 262, 54], [975, 238, 78], [560, 392, 66],
];
const CLOUD_EDGE = 6;
export function cloudMap(w = CLOUD_W, h = CLOUD_H) {
  const d = new Float32Array(w * h * 2).fill(-CLOUD_EDGE);
  let seed = 11;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const puff = (k, base, x, y, r) => {
    const R = r + CLOUD_EDGE;
    for (let j = Math.max(0, Math.ceil(y - R)); j <= Math.min(h - 1, y + R); j++) {
      for (let i = Math.ceil(x - R); i <= x + R; i++) {
        const at = (j * w + ((i % w) + w) % w) * 2 + k;
        const v = Math.min(r - Math.sqrt((i - x) * (i - x) + (j - y) * (j - y)), j - base);
        if (v > d[at]) d[at] = v;
      }
    }
  };
  for (const [x, base, half] of CLOUDS) {
    const n = 5 + Math.floor(rnd() * 3), lean = (rnd() - 0.5) * 0.9;
    for (let i = 0; i < n + 2; i++) { // a row on the base, then two puffs on top of its middle
      const top = i >= n, t = top ? lean + (i - n - 0.5) * 0.5 : i / (n - 1) * 2 - 1;
      const r = half * (top ? 0.26 + 0.1 * rnd() : (0.17 + 0.2 * (1 - t * t)) * (0.85 + 0.35 * rnd()));
      const px = x + t * half * 0.84, py = base + (top ? half * 0.46 : r * 0.6);
      puff(0, base, px, py, r);
      puff(1, base, px + r * 0.1, py + r * 0.4, r * 0.86);
    }
  }
  const out = new Uint8Array(d.length);
  for (let i = 0; i < d.length; i++) out[i] = Math.round(255 * Math.min(1, 0.5 + d[i] / (2 * CLOUD_EDGE)));
  return out;
}

// The lifted light (WORLD_FS: pow(lm, 0.6) * 1.45) below which LIGHT_FULL_SHARE of the
// lightmap's lit texels fall, from a histogram of their brightness.
export function fullLight(rgba) {
  const hist = new Uint32Array(256);
  let n = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] !== 255) continue; // atlas gaps
    const l = Math.round(0.3 * rgba[i] + 0.59 * rgba[i + 1] + 0.11 * rgba[i + 2]);
    if (l === 0) continue;
    hist[l]++;
    n++;
  }
  let b = 1;
  for (let seen = 0; b < 255; b++) {
    seen += hist[b];
    if (seen >= n * LIGHT_FULL_SHARE) break;
  }
  return n ? Math.max(0.5, Math.pow(b / 255, 0.6) * 1.45) : 1.25;
}
