import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, action, advance, ownData, readInput } from '../scripts/server/arcadeGame.js';
import { COURSES, racePlatform } from '../scripts/arcade/races.js';
import { ISLAND } from '../scripts/arcade/island.js';

// Tests exercise the room simulation after the server's countdown, using only
// movement controls and targetable actions. No teleportation or bag injections.
function start(mode, count = 1, course = 0, saved = null) {
  const players = Array.from({ length: count }, (_, i) => ({ id: 'seat-' + i, name: 'player-' + i, role: 'steve', team: 'red' }));
  const m = createGame({ id: 'play', mode, seed: 0, size: 1, variant: 'classic', course }, players, saved);
  m.stage = 'play';
  m.countdown = 0;
  return m;
}

function step(m, input = {}) {
  return advance(m, new Map([[m.players[0].id, readInput(input)]]));
}

function steer(p, target) {
  const dx = target.x - p.x, dz = target.z - p.z;
  return { yaw: Math.atan2(-dx, -dz), forward: Math.min(1, Math.hypot(dx, dz) / 0.275) };
}

function walk(m, target) {
  const p = m.players[0];
  for (let i = 0; i < 250; i++) {
    const control = steer(p, target);
    if (control.forward < 0.00001) return;
    step(m, control);
    assert.ok(p.grounded, 'ground lost at ' + [p.x, p.y, p.z]);
  }
  assert.fail('no path from ' + [p.x, p.z] + ' to ' + [target.x, target.z]);
}

for (const [course, track] of COURSES.entries()) {
  test('P1 — complete ' + track.name + ' with normal movement and scheduled jumps', () => {
    const m = start('race', 1, course);
    const [p] = m.players;
    const dynamic = pad => pad.type === 'moving' || pad.type === 'blink';
    for (let i = 1; i < track.platforms.length; i++) {
      const from = track.platforms[i - 1], to = track.platforms[i];
      walk(m, { x: from.x + 0.825, z: racePlatform(from, m.time).z });
      if (!dynamic(from) && dynamic(to)) {
        while (m.time % 3000) step(m);
      }
      const aim = racePlatform(to, m.time + (to.y > from.y ? 550 : 700));
      for (let j = 0; j < 20; j++) {
        step(m, { ...steer(p, aim), jump: j === 0 });
        if (p.race.done || p.grounded) break;
      }
      if (!p.race.done) {
        assert.ok(p.grounded, 'missed jump to ' + i);
        assert.equal(p.y, to.y + 0.5);
        assert.ok(Math.abs(p.x - to.x) < 1.5);
      }
    }
    for (let i = 0; i < 8 && !p.race.done; i++) step(m, { yaw: -Math.PI / 2, forward: 1 });
    assert.ok(p.race.done);
    assert.equal(p.race.practice, false);
    assert.equal(p.race.flag, track.flags.length);
    assert.ok(p.race.finish > 0 && p.race.finish < 36_000);
    assert.deepEqual(m.race.result.winners, [p.id]);
  });
}

test('X1, X2 — moving survivor uses three boosts while stationary rival falls through every layer', () => {
  const m = start('floors', 2);
  const [runner, rival] = m.players;
  const layers = new Set([rival.y]);
  let result;
  for (let i = 0; i < 150 && !result; i++) {
    const t = (i + 1) * 0.05;
    const target = { x: 7 * Math.cos(0.7 * t), z: 7 * Math.sin(0.7 * t) };
    const jump = i < 75 && [0, 7, 8].includes(i % 25);
    result = step(m, { ...steer(runner, target), jump });
    if (rival.grounded) layers.add(rival.y);
  }
  assert.deepEqual([...layers], [0.5, -5.5, -11.5]);
  assert.equal(runner.jumps, 0);
  assert.equal(rival.eliminated, true);
  assert.deepEqual(result.winners, [runner.id]);
});

test('Y1, Y2 — aim, harvest, build a bridge, carry seeds home, harvest and reopen', () => {
  const m = start('island');
  const [p] = m.players;
  const bag = () => ownData(m, p).bag;
  function perform(type, item, aim) {
    if (aim) {
      const dx = aim.x - p.x, dz = aim.z - p.z;
      step(m, { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(aim.y - p.y - 1.55, Math.hypot(dx, dz)) });
    }
    const result = action(m, p, { seq: p.seq + 1, type, item });
    assert.ok(result.ok, [type, item, JSON.stringify(aim), result.message].join(' '));
    step(m);
    step(m);
  }
  const plant = (item, x, z) => perform('place', item, { x, y: 0.45, z });
  const chop = x => {
    for (let y = 1; y <= 3; y++) perform('mine', undefined, { x, y, z: 2 });
  };

  chop(2);
  assert.equal(bag().wood, 3);
  perform('craft', 'plank');
  perform('craft', 'sapling');
  plant('sapling', -2, 2);
  for (const [i, item] of ['water', 'lava'].entries()) {
    perform('take', item);
    const { x, z } = ISLAND.slots[i];
    plant(item, x, z);
  }
  for (let i = 0; i < 16; i++) {
    for (let j = 0; j < 80; j++) step(m);
    perform('mine', undefined, ISLAND.generator);
  }
  assert.equal(bag().stone, 16);
  perform('upgrade');
  chop(-2);
  assert.equal(bag().wood, 5);
  for (let i = 0; i < 5; i++) perform('craft', 'plank');
  for (let i = 0; i < 8; i++) perform('craft', 'bridge');
  assert.equal(bag().bridge, 32);
  walk(m, { x: 4, z: 0 });
  for (let x = 5; x <= 36; x++) {
    perform('place', 'bridge', { x, y: p.y + 1.55, z: 0 });
    walk(m, { x, z: 0 });
  }
  walk(m, { x: 37, z: 0 });
  perform('seeds');
  assert.equal(bag().seed, 4);
  walk(m, { x: 0, z: 0 });
  perform('mine', undefined, ISLAND.slots[0]);
  walk(m, { x: -1, z: 1 });
  plant('water', -2, 2);
  for (const [x, z] of [[-3, 2], [-2, 1], [-2, 3], [-1, 2]]) plant('seed', x, z);
  assert.ok(m.island.progress.blueprint);
  for (let j = 0; j < 1800; j++) step(m);
  perform('mine', undefined, { x: -2, y: 1, z: 1 });
  assert.equal(bag().crop, 1);
  const restored = start('island', 1, 0, JSON.parse(JSON.stringify(m.island)));
  assert.deepEqual(ownData(restored, restored.players[0]).bag, bag());
  assert.equal(restored.island.progress.bridges, 32);
  assert.equal(restored.island.blocks['-2,1,2'], 'water');
});
