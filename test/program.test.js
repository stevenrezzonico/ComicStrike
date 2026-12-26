import assert from 'node:assert/strict';
import { program, settlePrograms } from '../client/gl/program.js';

// A WebGL2 context that only counts what makes the page wait for a link; a shader holding
// 'broken' does not compile.
function fakeGL() {
  const gl = { waits: 0, COMPILE_STATUS: 1, LINK_STATUS: 2, VERTEX_SHADER: 3, FRAGMENT_SHADER: 4 };
  gl.createShader = () => ({});
  gl.shaderSource = (s, src) => (s.src = src);
  gl.createProgram = () => ({ shaders: [] });
  gl.attachShader = (p, s) => p.shaders.push(s);
  gl.compileShader = gl.linkProgram = gl.flush = () => {};
  const ok = (s) => !s.src.includes('broken');
  gl.getShaderParameter = (s) => (gl.waits++, ok(s));
  gl.getProgramParameter = (p) => (gl.waits++, p.shaders.every(ok));
  gl.getUniformLocation = (_p, u) => (gl.waits++, `at ${u}`);
  gl.getShaderInfoLog = (s) => `log of ${s.src}`;
  gl.getProgramInfoLog = () => 'link log';
  gl.isContextLost = () => false;
  return gl;
}

Deno.test('program: nothing waits for a link before every program is started, then each is asked once', () => {
  const gl = fakeGL();
  const a = program(gl, 'vs', 'fs', ['u_a']), b = program(gl, 'vs', 'fs2', ['u_b']);
  assert.equal(gl.waits, 0);
  assert.equal(a.loc.u_a, 'at u_a');
  settlePrograms();
  const waits = gl.waits;
  assert.equal(b.loc.u_b, 'at u_b');
  assert.ok(a.loc === a.loc);
  settlePrograms();
  assert.equal(gl.waits, waits);
});

Deno.test('program: a shader that does not compile throws its log at the map load and at every use', () => {
  const p = program(fakeGL(), 'vs', 'broken fs', ['u_a']);
  assert.throws(settlePrograms, /shader compile failed:\nlog of broken fs/);
  assert.throws(() => p.loc, /log of broken fs/);
  settlePrograms(); // the next load is not stopped by it
});
