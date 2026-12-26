// The G-buffer every scene shader draws into (GBUFFER in client/gl/shaders.js), read
// back by the composite pass: three color targets plus a depth renderbuffer, at the
// render resolution (the canvas's, or less: the print reads it per canvas pixel).
//   0: albedo rgb, light (RGBA8; filtered: at a lower render scale the print reads it
//      between texels)
//   1: normal xyz, object id (RGBA8)
//   2: DEPTH_NEAR / linear depth, G_ flags (RG16F: the print reads the depth of a dozen
//      neighbors a pixel, and a float is read as it is; packed into 24 bits of an RGBA8
//      it cost a third of the print pass to decode). Where half-float targets are
//      missing (EXT_color_buffer_half_float), the shaders pack it (DEPTH_PACKED).
// The color targets are never cleared: every pixel is written each frame (the world,
// else the sky fill at the far plane), and clearing them cost a fifth of the GPU frame.

import { shaderDefines } from './program.js';
import { INK_TILE, INK_CELL } from './shaders.js';

// The share of the depth range, from the near end, the first-person view is drawn into
// (client/gl/viewmodel.js): it goes first and hides what comes after it, whatever its
// depth. The world keeps the whole range, so its depths stay as they were: only what lies
// within 0.07 units past the near plane is nearer than the view.
export const VIEW_DEPTH = 1 / 64;

const CLEAR_Z = new Float32Array([1]);

export class GBuffer {
  constructor(gl) {
    this.gl = gl;
    this.fb = gl.createFramebuffer();
    this.inkFb = gl.createFramebuffer();
    this.ink = null;
    this.cellFb = gl.createFramebuffer();
    this.cells = null;
    this.maskFb = gl.createFramebuffer();
    this.mask = null;
    this.tex = [null, null, null];
    this.z = null;
    this.width = 0;
    this.height = 0;
    this.all = [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2];
    this.albedoOnly = [gl.COLOR_ATTACHMENT0, gl.NONE, gl.NONE];
    // Either extension makes RG16F renderable (Safari exposes only the float one).
    this.packed = !(gl.getExtension('EXT_color_buffer_half_float') || gl.getExtension('EXT_color_buffer_float'));
    if (this.packed) shaderDefines.prefix += '#define DEPTH_PACKED\n';
    this.linear = gl.createSampler(); // INK_CELL_FS reads four texels a fetch
    gl.samplerParameteri(this.linear, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.samplerParameteri(this.linear, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.samplerParameteri(this.linear, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.samplerParameteri(this.linear, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  // mips: the color plate and the ink get full mip chains (supersampling over 2x: the
  // composite reads them through `textureLod`, a box filter over the texels under a pixel).
  // marks: the ink target keeps INK_FS's moving mark in g (TAA; else R8, a byte less).
  // iw, ih: the ink target's size, the G-buffer's unless the ink runs at the canvas's
  // (r_ink_lowres; then one level, read texel for texel).
  resize(w, h, mips = false, marks = false, iw = w, ih = h) {
    if (w === this.width && h === this.height && mips === this.mips && marks === this.marks && iw === this.inkW &&
      ih === this.inkH) return;
    const gl = this.gl;
    this.width = w;
    this.height = h;
    this.mips = mips;
    this.marks = marks;
    this.inkW = iw;
    this.inkH = ih;
    const levels = mips ? 1 + Math.floor(Math.log2(Math.max(w, h))) : 1;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
    for (let i = 0; i < 3; i++) {
      if (this.tex[i]) gl.deleteTexture(this.tex[i]);
      const t = this.tex[i] = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, i === 0 ? levels : 1, i === 2 && !this.packed ? gl.RG16F : gl.RGBA8, w, h);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, i === 0 ? (mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR) : gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, i === 0 ? gl.LINEAR : gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0);
    }
    if (this.z) gl.deleteRenderbuffer(this.z);
    this.z = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.z);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.z);
    gl.drawBuffers(this.all);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`G-buffer incomplete (0x${status.toString(16)})`);
    // The ink pass's target (INK_FS): the line coverage per texel, filtered when the
    // composite reads it at another resolution, and whether that texel's line comes from
    // something moving (for TAA).
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.inkFb);
    if (this.ink) gl.deleteTexture(this.ink);
    const ink = this.ink = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, ink);
    const own = iw === w && ih === h;
    gl.texStorage2D(gl.TEXTURE_2D, own ? levels : 1, marks ? gl.RG8 : gl.R8, iw, ih);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips && own ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, ink, 0);
    const inkStatus = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (inkStatus !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`ink target incomplete (0x${inkStatus.toString(16)})`);
    // The ink pass's tiles that can hold a line, and the cells they are found from
    // (INK_CELL_FS, INK_MASK_FS).
    this.cellW = Math.ceil(w / INK_CELL);
    this.cellH = Math.ceil(h / INK_CELL);
    this.cells = this.markTarget(this.cellFb, this.cells, this.cellW, this.cellH, gl.LINEAR);
    this.maskW = Math.ceil(w / INK_TILE);
    this.maskH = Math.ceil(h / INK_TILE);
    this.mask = this.markTarget(this.maskFb, this.mask, this.maskW, this.maskH, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  markTarget(fb, old, w, h, filter) {
    const gl = this.gl, t = gl.createTexture();
    if (old) gl.deleteTexture(old);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return t;
  }

  // The mip chains of the color plate and (with lines) the ink the composite reads this
  // frame: the G-buffer's own, or an anti-aliasing pass's (client/gl/antialias.js).
  buildMips(albedo, ink) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, albedo);
    gl.generateMipmap(gl.TEXTURE_2D);
    if (ink) {
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, ink);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
  }

  // Binds the ink target for the ink pass (no depth test).
  beginInk() {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.inkFb);
    gl.viewport(0, 0, this.inkW, this.inkH);
  }

  // Binds it for drawing and clears the depth (the color targets get overwritten whole).
  begin() {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
    gl.viewport(0, 0, this.width, this.height);
    gl.clearBufferfv(gl.DEPTH, 0, CLEAR_Z);
  }

  // Draws that only paint the albedo (decals): the other targets stay as they are.
  albedo(only) {
    const gl = this.gl;
    gl.drawBuffers(only ? this.albedoOnly : this.all);
    gl.colorMask(true, true, true, !only); // keep the light in alpha
  }

  // Textures on units 0..2 (the targets) and 3 (the ink) for the ink pass and the composite.
  bindTextures() {
    const gl = this.gl;
    for (let i = 0; i < 3; i++) {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, this.tex[i]);
    }
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.ink);
  }
}
