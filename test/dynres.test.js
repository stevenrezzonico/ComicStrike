// Automatic render resolution (client/dynres.js): late frames lower the scale a step at a
// time down to its floor, clean stretches go back up, failed tries wait longer, and stalls
// or single hitches change nothing.
import assert from 'node:assert/strict';
import { DynamicResolution } from '../client/dynres.js';

// Runs `seconds` of frames `gapMs` apart (or from a function of the time) from `t`.
function run(d, t, seconds, gapMs) {
  const end = t + seconds * 1000;
  while (t < end) {
    const g = typeof gapMs === 'function' ? gapMs(t) : gapMs;
    t += g;
    d.frame(g, t);
  }
  return t;
}

Deno.test('dynres: steady 60 fps keeps full resolution', () => {
  const d = new DynamicResolution();
  run(d, 0, 30, 16.7);
  assert.equal(d.factor, 1);
});

Deno.test('dynres: missed vsyncs lower the scene scale step by step to the floor and no further', () => {
  const d = new DynamicResolution();
  d.min = 0.5;
  let t = run(d, 0, 2.5, 16.7); // past the start hold
  t = run(d, t, 0.6, 33.3);
  assert.equal(d.factor, 0.9, 'one step after the first late window');
  t = run(d, t, 1.6, 33.3);
  assert.ok(d.factor < 0.9 && d.factor >= 0.7, `then one or two more: ${d.factor}`);
  t = run(d, t, 8, 33.3);
  assert.equal(d.factor, 0.5);
  run(d, t, 12, 33.3);
  assert.equal(d.factor, 0.5);
});

Deno.test('dynres: a clean stretch raises it again, a failed try waits twice as long', () => {
  const d = new DynamicResolution();
  let t = run(d, 0, 2.5, 16.7);
  // Late at full scale, on time at 0.9 or lower: the GPU just misses at full resolution.
  const gap = () => (d.factor > 0.9 ? 33.3 : 16.7);
  t = run(d, t, 4, gap); // 0.9
  assert.equal(d.factor, 0.9);
  const before = d.upAfter;
  t = run(d, t, 8, gap); // tries 0.95, which is late: back down, and a longer wait
  assert.equal(d.factor, 0.9);
  assert.ok(d.upAfter > before, `waits longer: ${d.upAfter}`);
  // The scene gets lighter (looking at a wall): up again to full scale.
  run(d, t, 200, 16.7);
  assert.equal(d.factor, 1);
});

Deno.test('dynres: stalls and single hitches change nothing', () => {
  const d = new DynamicResolution();
  let t = run(d, 0, 3, 16.7);
  d.frame(900, t += 900); // a hidden tab, a map load
  t = run(d, t, 3, 16.7);
  t = run(d, t, 10, (x) => (Math.floor(x / 16.7) % 30 === 0 ? 40 : 16.7)); // one late frame in 30
  assert.equal(d.factor, 1);
});

Deno.test('dynres: reset holds judgment after a map load', () => {
  const d = new DynamicResolution();
  run(d, 0, 10, 33.3);
  assert.ok(d.factor < 1);
  d.reset(20000);
  assert.equal(d.factor, 1);
  run(d, 20000, 1.5, 50); // shader compiles and first frames: inside the hold
  assert.equal(d.factor, 1);
});

// With GPU timings: a GPU whose frame takes `ms(factor)` and whose results come back
// `behind(factor)` frames late; every frame is on time (the gaps alone would see nothing).
function runTimed(d, t, seconds, ms, behind = () => 2, log = null) {
  const end = t + seconds * 1000;
  const gpu = { readings: 100, frameMs: 0, behind: 0 };
  while (t < end) {
    t += 16.7;
    gpu.frameMs = ms(d.factor);
    gpu.behind = behind(d.factor);
    if (d.frame(16.7, t, gpu) && log) log.push([t, d.factor]);
  }
  return t;
}

Deno.test('dynres timed: a GPU taking most of the frame steps down before any frame is late, then holds', () => {
  const d = new DynamicResolution();
  const log = [];
  runTimed(d, 0, 60, (f) => 15 * f * f, undefined, log);
  assert.ok(log.every(([, f]) => f === 0.9 || f === 0.95), `settles where it fits with room: ${JSON.stringify(log)}`);
  assert.ok(log.length <= 9, `tries ever less often: ${JSON.stringify(log)}`);
});

Deno.test('dynres timed: results coming back later than at ease (frames queued) step down', () => {
  const d = new DynamicResolution();
  let t = runTimed(d, 0, 5, () => 4); // at ease first (a lighter view): readbacks 2 frames late
  assert.equal(d.factor, 1);
  // Under the GPU-time limit (low clocks read low), but busy and falling behind above 0.8.
  const log = [];
  t = runTimed(d, t, 60, (f) => 12.5 * f * f, (f) => (f > 0.8 ? 3 : 2), log);
  assert.ok(log.some(([, f]) => f === 0.8), `down while behind: ${JSON.stringify(log)}`);
  assert.ok(d.factor <= 0.85 && log.every(([, f]) => f >= 0.75), `and no further: ${JSON.stringify(log)}`);
  const tries = log.filter(([, f], i) => i > 0 && f > log[i - 1][1]).map(([at]) => at);
  for (let i = 2; i < tries.length; i++) assert.ok(tries[i] - tries[i - 1] > tries[i - 1] - tries[i - 2], `each failed try waits longer: ${tries}`);
  const idle = new DynamicResolution();
  runTimed(idle, 0, 30, () => 4, () => 3);
  assert.equal(idle.factor, 1, "a late readback with an idle GPU is the browser's own, not lag");
});

Deno.test('dynres timed: goes up as far as the GPU time fits, a try past that comes back down', () => {
  const d = new DynamicResolution();
  d.reset(0, 2000, 0.5);
  const log = [];
  runTimed(d, 0, 120, (f) => 14.5 * f * f, undefined, log);
  assert.ok(log.slice(-4).every(([, f]) => f >= 0.9 && f <= 1), `up to where the next would not fit: ${JSON.stringify(log)}`);
  const light = new DynamicResolution();
  light.reset(0, 2000, 0.5);
  runTimed(light, 0, 120, (f) => 6 * f * f);
  assert.equal(light.factor, 1, 'a light GPU load climbs back to full');
});

Deno.test('dynres timed: an idle GPU clocked down, reading alike at every scale, still climbs back', () => {
  const d = new DynamicResolution();
  d.most = 2;
  d.min = 0.5;
  d.reset(0, 2000, 0.5);
  runTimed(d, 0, 120, () => 11.3);
  assert.equal(d.factor, 1);
});

Deno.test('dynres timed: reset starts at the remembered scale', () => {
  const d = new DynamicResolution();
  d.reset(0, 2000, 0.75);
  assert.equal(d.factor, 0.75);
  assert.ok(!d.settled(5000) && d.settled(10000));
});

Deno.test('dynres: with a larger most (mat_viewportscale 2) the steps stay 0.05 of the canvas', () => {
  const d = new DynamicResolution();
  d.most = 2;
  d.min = 0.5; // the canvas's own pixels: 1 / most
  let t = run(d, 0, 2.5, 16.7);
  t = run(d, t, 0.6, 33.3);
  assert.equal(d.factor, 0.95, 'a step of 0.1 of the canvas is 0.05 of the factor');
  t = run(d, t, 30, 33.3);
  assert.equal(d.factor, 0.5, "down to the canvas's own pixels, no further");
  run(d, t, 400, 16.7);
  assert.equal(d.factor, 1);
});

Deno.test('dynres timed: a GPU far too slow goes straight to a scale that fits, never below the floor', () => {
  const d = new DynamicResolution();
  d.most = 2;
  d.min = 0.5;
  const log = [];
  runTimed(d, 0, 6, (f) => 4 + 26 * f * f, undefined, log); // 30 ms at 2x
  assert.ok(log[0][1] <= 0.7, `most of the way at once: ${JSON.stringify(log)}`);
  assert.ok(log.length <= 3, `in a few steps: ${JSON.stringify(log)}`);
  const slow = new DynamicResolution();
  slow.most = 2;
  slow.min = 0.5;
  runTimed(slow, 0, 60, (f) => 200 * f * f);
  assert.equal(slow.factor, 0.5);
});
