// The load guard (client/loadguard.js): a tab that dies while loading leaves a mark nobody holds,
// which the next page finds once; a tab still loading holds its mark's lock and is no crash;
// and the step to a lighter video setting.
import assert from 'node:assert/strict';
import { LoadGuard, lighterVideo, SCALE_STEPS } from '../client/loadguard.js';

// localStorage's interface over a Map.
function fakeStorage() {
  const m = new Map();
  return {
    get length() {
      return m.size;
    },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    map: m,
  };
}

// navigator.locks for one origin: exclusive locks by name; `die(names)` drops what a dead tab
// held, as the browser does.
function fakeLocks() {
  const held = new Map(); // name -> queue of waiting callbacks' starters
  const locks = {
    held,
    query: () => Promise.resolve({ held: [...held.keys()].map((name) => ({ name })) }),
    request(name, cb) {
      return new Promise((resolve, reject) => {
        const run = () => {
          held.set(name, []);
          Promise.resolve(cb()).then((v) => {
            const queue = held.get(name) || [];
            held.delete(name);
            resolve(v);
            if (queue.length) queue.shift()();
          }, reject);
        };
        if (held.has(name)) held.get(name).push(run);
        else run();
      });
    },
    die(name) {
      held.delete(name);
    },
  };
  return locks;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

Deno.test('load guard: a tab that died while loading is found once, its mark taken away', async () => {
  const storage = fakeStorage(), locks = fakeLocks();
  const a = new LoadGuard(storage, locks);
  a.begin();
  await tick();
  assert.equal(storage.length, 1, 'marked while loading');
  const b = new LoadGuard(storage, locks);
  assert.equal(await b.crashed(), false, 'a tab still loading holds its lock: no crash');
  assert.equal(storage.length, 1);
  locks.die(a.key); // the tab is gone, its lock with it, its mark left behind
  assert.equal(await b.crashed(), true);
  assert.equal(storage.length, 0);
  assert.equal(await b.crashed(), false, 'found once');
});

Deno.test('load guard: a load that ends or settles leaves no mark and lets its lock go', async () => {
  const storage = fakeStorage(), locks = fakeLocks();
  const a = new LoadGuard(storage, locks);
  a.begin();
  await tick();
  a.end();
  await tick();
  assert.equal(storage.length, 0);
  assert.equal(locks.held.size, 0);
  // Ended before the lock came: nothing is marked when it comes.
  a.begin();
  a.end();
  await tick();
  assert.equal(storage.length, 0);
  assert.equal(locks.held.size, 0);
  // Two loads in a row (a map change): one mark, gone after the end.
  a.begin();
  await tick();
  a.begin();
  await tick();
  assert.equal(storage.length, 1);
  a.end();
  await tick();
  assert.equal(storage.length, 0);
  assert.equal(await new LoadGuard(storage, locks).crashed(), false);
});

Deno.test('load guard: without Web Locks nothing is marked or found', async () => {
  const storage = fakeStorage();
  const a = new LoadGuard(storage, null);
  a.begin();
  await tick();
  assert.equal(storage.length, 0);
  storage.setItem('comicstrike.loading.x', '1');
  assert.equal(await a.crashed(), false);
});

Deno.test('lighter video: Sharp off first, then the render resolution one step down, then nothing', () => {
  const cvar = (v) => ({
    value: v,
    get number() {
      return this.value;
    },
    get bool() {
      return this.value !== 0;
    },
    set(x) {
      this.value = x;
    },
  });
  const cv = { r_hidpi: cvar(1), mat_viewportscale: cvar(2) };
  assert.match(lighterVideo(cv), /every screen pixel/);
  assert.equal(cv.r_hidpi.number, 0);
  assert.equal(cv.mat_viewportscale.number, 2);
  assert.match(lighterVideo(cv), /1\.5x/);
  assert.equal(cv.mat_viewportscale.number, 1.5);
  cv.mat_viewportscale.set(1.25); // a slider value between steps goes to the next lower one
  lighterVideo(cv);
  assert.equal(cv.mat_viewportscale.number, 1);
  cv.mat_viewportscale.set(SCALE_STEPS[SCALE_STEPS.length - 1]);
  assert.equal(lighterVideo(cv), '');
});
