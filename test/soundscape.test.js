// Which sounds other players' rows make (client/soundscape.js), on a stand-in for Sounds.
import assert from 'node:assert/strict';
import { SoundScape } from '../client/soundscape.js';
import { FL_ONLADDER } from '../shared/pmove.js';
import { WEAPONS } from '../shared/weapons.js';
import { MAX_PLAYERS, E_ACTIVE, E_ANIM, E_FIELDS, E_FLAGS, E_HEALTH, E_WEAPON, ANIM_RELOAD } from '../shared/protocol.js';

function scene(liquidAt = null) {
  const heard = [];
  const s = { lx: 0, ly: 0, lz: 0, step() {}, gun() {}, water() {}, land: (_v, kind) => heard.push(`land ${kind}`),
    click: (name) => {
      heard.push(name);
      return { disconnect: () => heard.splice(heard.indexOf(name), 1) };
    } };
  const rows = new Float32Array(MAX_PLAYERS * E_FIELDS);
  rows[E_ACTIVE] = 1;
  rows[E_HEALTH] = 100;
  rows[E_WEAPON] = WEAPONS.findIndex((w) => w && w.name === 'ak47');
  rows[E_FLAGS] = 1;
  return { heard, rows, scape: new SoundScape(s, () => 'hard', liquidAt) };
}

Deno.test('sounds: a reload broken off clicks no more', () => {
  const { heard, rows, scape } = scene();
  rows[E_ANIM] = ANIM_RELOAD;
  scape.others(rows, -1, 0.01);
  assert.equal(heard.length, 3);
  scape.others(rows, -1, 0.01);
  assert.equal(heard.length, 3); // once a reload
  rows[E_ANIM] = 0;
  scape.others(rows, -1, 0.01);
  assert.equal(heard.length, 0);
});

Deno.test('sounds: a jump lands once, a stair does not', () => {
  const { heard, rows, scape } = scene();
  const run = (frames, ground) => {
    rows[E_FLAGS] = ground ? 1 : 0;
    for (let i = 0; i < frames; i++) scape.others(rows, -1, 0.01);
  };
  run(5, true);
  run(6, false); // a step down
  run(5, true);
  assert.deepEqual(heard, []);
  run(70, false); // a jump
  run(5, true);
  assert.deepEqual(heard, ['land hard']);
});

Deno.test('sounds: a swim or a ladder is no fall', () => {
  let wet = true;
  const { heard, rows, scape } = scene(() => wet);
  const run = (flags) => {
    rows[E_FLAGS] = flags;
    for (let i = 0; i < 70; i++) scape.others(rows, -1, 0.01);
  };
  run(0);
  wet = false;
  run(1);
  run(FL_ONLADDER);
  run(1);
  assert.deepEqual(heard, []);
});
