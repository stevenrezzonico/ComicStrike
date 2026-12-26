// Shader compilation helpers.

// Lines put after every shader's #version (the G-buffer's DEPTH_PACKED, where half-float
// targets are missing; set by GBuffer before any scene shader compiles).
export const shaderDefines = { prefix: '' };

function shader(gl, type, src) {
  const sh = gl.createShader(type);
  if (shaderDefines.prefix) src = src.replace('#version 300 es\n', `#version 300 es\n${shaderDefines.prefix}`);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  return sh;
}

// The programs whose link nobody has waited for yet (settlePrograms).
const pending = new Set();

// p: the WebGLProgram; loc: its uniforms' locations by name. The browser compiles and links on
// threads of its own until it is asked how that went (a status, a uniform's location), and then
// waits for it: asked after each program, they were built one after the other, 1.5 s of a cold
// start. So nothing is asked before `loc` is first read.
class Program {
  constructor(gl, vs, fs, uniforms) {
    this.gl = gl;
    this.uniforms = uniforms;
    this.at = null;
    this.shaders = [shader(gl, gl.VERTEX_SHADER, vs), shader(gl, gl.FRAGMENT_SHADER, fs)];
    this.p = gl.createProgram();
    for (const sh of this.shaders) gl.attachShader(this.p, sh);
    gl.linkProgram(this.p);
    gl.flush(); // sent to the GPU process now, not when the page next waits for it
    pending.add(this);
  }

  get loc() {
    return this.at === null ? this.settle() : this.at;
  }

  settle() {
    const { gl, p } = this;
    pending.delete(this);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      if (gl.isContextLost()) throw new Error('program link failed: the WebGL context was lost');
      for (const sh of this.shaders) {
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(`shader compile failed:\n${gl.getShaderInfoLog(sh)}`);
      }
      throw new Error(`program link failed:\n${gl.getProgramInfoLog(p)}`);
    }
    const loc = {};
    for (const u of this.uniforms) loc[u] = gl.getUniformLocation(p, u);
    this.shaders = null;
    return (this.at = loc);
  }
}

export function program(gl, vs, fs, uniforms) {
  return new Program(gl, vs, fs, uniforms);
}

// Waits for every program still building and throws the log of one that failed (at map load:
// a broken shader shows there, not when its effect is first drawn).
export function settlePrograms() {
  for (const p of pending) p.settle();
}
