import assert from 'node:assert/strict';
import test from 'node:test';
import { action, advance, createGame, readInput, terrain, verdict } from '../scripts/server/arcadeGame.js';
import { coord, eye, facing } from '../scripts/arcade/motion.js';

const EAST = -Math.PI / 2;
const WEST = Math.PI / 2;

// Every scenario starts with the actual loadout. Only send movement/aim,
// request actions and advance the server's 50 ms clock. No inventory,
// position, damage, map or time edits, even in the 10-minute tie test.
function game(size = 1, variant = 'classic', role = 'steve') {
  const people = Array.from({ length: size * 2 }, (_, i) => ({
    id: 'p' + i, name: '玩家' + i, team: i < size ? 'red' : 'blue', role,
  }));
  return createGame({ mode: 'bed', id: 'bed-play', size, variant }, people);
}

function tick(m, actions = []) {
  return advance(m, new Map(actions.map(([p, input]) =>
    [p.id, readInput({ yaw: p.yaw, pitch: 0, ...input })])));
}

function run(m, frames, actions) {
  let result;
  for (let i = 0; i < frames; i++) {
    result = tick(m, actions);
    if (result) break;
  }
  return result;
}

function walk(m, p, x, z) {
  for (let i = 0; i < 260; i++) {
    const dx = x - p.x, dz = z - p.z;
    const remaining = Math.hypot(dx, dz);
    if (remaining < 1e-6) return;
    const yaw = Math.atan2(-dx, -dz);
    tick(m, [[p, { yaw, forward: Math.min(1, remaining / 0.275) }]]);
    assert.ok(!p.respawnAt && !p.out && !m.result, 'unexpected fall on a planned route');
  }
  assert.fail('blocked on route to ' + [x, z] + ' at ' + [p.x, p.y, p.z]);
}

function aim(m, p, { x, y, z }) {
  const yaw = Math.atan2(p.x - x, p.z - z);
  const pitch = Math.atan2(y - eye(p).y, Math.hypot(x - p.x, z - p.z));
  tick(m, [[p, { yaw, pitch }]]);
  return { yaw, pitch };
}

function request(m, p, type, item, more = {}) {
  return action(m, p, { type, item, seq: p.seq + 1, ...more });
}

function perform(m, p, type, item, more) {
  const res = request(m, p, type, item, more);
  assert.ok(res.ok, [type, item, res.message, p.x, p.z].join(' '));
}

function pave(m, p, yaw, groups) {
  tick(m, [[p, { yaw }]]);
  for (const n of groups) {
    const { start, dir } = facing(p, terrain(m), n);
    assert.ok(start, 'route should expose a bridge preview');
    if (n === 6) perform(m, p, 'skill');
    else perform(m, p, 'place', 'cloud', { n, origin: coord(start) });
    walk(m, p, start.x + (n - 1) * dir.x, start.z + (n - 1) * dir.z);
  }
}

function attack(m, p, enemy) {
  for (let i = 0; i < 80 && !enemy.out; i++) {
    // Follow the opponent as each successful hit knocks them back.
    const forward = Math.min(1, Math.max(0, (enemy.x - p.x - 1) / 0.275));
    tick(m, [[p, { yaw: EAST, forward, attack: true }]]);
  }
  assert.ok(enemy.out);
}

for (const size of [1, 2]) {
  for (const variant of ['classic', 'magic']) {
    test(variant + ' ' + size + 'v' + size + ' full game: mine, trade, bridge, destroy bed, eliminate', () => {
      const m = game(size, variant), [p] = m.players;
      assert.equal(new Set(m.players.map(coord)).size, size * 2);
      assert.ok(m.players.every(q => q.bag.cloud === 16 && q.hp === 100));
      assert.equal(request(m, p, 'buy', 'cloud').ok, false);
      walk(m, p, -29, 4);
      walk(m, p, -25, 4);
      run(m, 80);
      assert.ok(p.bag.iron >= 4);
      walk(m, p, -25, -4);
      const buy = { type: 'buy', item: 'cloud', seq: p.seq + 1 };
      const before = p.bag.iron;
      for (let i = 0; i < 5; i++) assert.ok(action(m, p, buy).ok);
      assert.equal(action(m, p, { ...buy, item: 'sword' }).ok, false);
      assert.equal(p.bag.iron, before - 4);
      assert.equal(p.bag.cloud, 32);
      walk(m, p, -25, -1);
      walk(m, p, -20, -1);
      if (variant === 'classic') assert.equal(request(m, p, 'skill').ok, false);
      pave(m, p, EAST, variant === 'magic' ? [6, 4, 3] : [4, 4, 4, 1]);
      assert.equal(p.bag.cloud, 19);
      walk(m, p, 6, -1);
      pave(m, p, EAST, [4, 4, 4, 1]);
      assert.equal(p.bag.cloud, 6);
      assert.equal(Object.keys(m.blocks).length, 26);
      walk(m, p, 21, -1);
      const look = aim(m, p, { x: 23, y: 1, z: 0 });
      const dig = [[p, { ...look, dig: true }]];
      run(m, 49, dig);
      assert.ok(p.dig && m.teams.blue.bed);
      tick(m);
      assert.equal(p.dig, null);
      run(m, 50, dig);
      assert.ok(m.teams.blue.bed);
      run(m, 1, dig);
      assert.equal(m.teams.blue.bed, false);
      assert.equal(p.beds, 1);
      assert.equal(terrain(m)(23, 1, 1), null);
      for (const q of m.players.filter(q => q.team === 'blue')) {
        assert.equal(m.result, null);
        walk(m, p, 27, -1);
        walk(m, p, 27, q.z);
        attack(m, p, q);
      }
      assert.equal(m.result.winner, 'red');
      assert.equal(p.kills, size);
      assert.ok(m.hostile);
    });
  }
}

test('2v2: share a diamond generator and buy sharpness once, even when buyer quits', () => {
  const m = game(2), [a, b, c] = m.players;
  walk(m, a, -20, -1);
  pave(m, a, EAST, [4, 4, 4, 1]);
  walk(m, a, -1, -1);
  walk(m, a, -1, -6);
  walk(m, b, -29, -1);
  walk(m, b, -1, -1);
  walk(m, b, -1, -6);
  pave(m, b, 0, [4, 3]);
  walk(m, a, -1, -13);
  // Enter the same generator on the same tick, at equal distance.
  for (let i = 0; i < 18; i++) {
    tick(m, [a, b].map(p => [p, { yaw: 0, forward: 1 }]));
  }
  run(m, (160000 - m.time) / 50);
  assert.deepEqual([a.bag.diamond, b.bag.diamond], [4, 4]);
  for (const p of [a, b]) {
    walk(m, p, -1, -1);
    walk(m, p, -26, -1);
    walk(m, p, -26, -4);
  }
  perform(m, a, 'buy', 'sharp');
  const retry = request(m, b, 'buy', 'sharp');
  assert.equal(retry.ok, false);
  assert.match(retry.message, /队友已购买/);
  assert.deepEqual([a.bag.diamond, b.bag.diamond], [0, 4]);
  assert.ok(m.teams.red.upgrades.sharp);
  assert.equal(verdict(m, a), undefined);
  walk(m, b, -26, -1);
  walk(m, b, -2, -1);
  walk(m, c, 20, -1);
  pave(m, c, WEST, [4, 4, 4, 1]);
  walk(m, c, 0, -1);
  tick(m, [[b, { yaw: EAST, attack: true }]]);
  assert.equal(c.hp, 76);
});

test('aim and hold bow, arrows hit opponents or walls, TNT fuse leaves original blocks intact', () => {
  const m = game(), [a, b] = m.players;
  walk(m, a, -27, -1);
  walk(m, a, -27, 4);
  run(m, (108000 - m.time) / 50);
  assert.equal(a.bag.gold, 18);
  walk(m, a, -27, -4);
  for (const id of ['bow', 'arrow', 'tnt']) perform(m, a, 'buy', id);
  assert.equal(a.bag.gold, 0);
  walk(m, a, -27, -1);
  walk(m, a, -21, -1);
  walk(m, b, 20, -1);
  pave(m, b, WEST, [4, 4, 4, 1]);
  walk(m, b, -2, -1);
  const draw = [[a, { yaw: EAST, bow: true, attack: true }]];
  run(m, 20, draw);
  assert.equal(a.bag.arrow, 8);
  tick(m, draw);
  assert.equal(a.bag.arrow, 7);
  assert.equal(m.shots.length, 1);
  run(m, 24);
  assert.equal(b.hp, 80);
  assert.ok(b.x > -2);
  for (const y of [0, 1]) {
    if(y)run(m, 14); // Same 750 ms build cadence as a held bridge.
    aim(m, a, { x: -20, y: y + 0.4, z: -1 });
    perform(m, a, 'place', 'cloud', { n: 1 });
  }
  assert.equal(terrain(m)(-20, 2, -1), 'cloud');
  run(m, 21, draw);
  run(m, 24);
  assert.equal(a.bag.arrow, 6);
  assert.equal(b.hp, 80);
  aim(m, a, { x: -21, y: 0, z: -1 });
  perform(m, a, 'use', 'tnt');
  assert.equal(a.bag.tnt, 0);
  run(m, 49);
  assert.equal(a.hp, 100);
  assert.equal(terrain(m)(-20, 2, -1), 'cloud');
  tick(m);
  assert.ok(a.hp < 100);
  assert.equal(terrain(m)(-20, 2, -1), null);
  assert.equal(terrain(m)(-20, 0, -1), 'island');
  assert.ok(m.teams.red.bed && m.teams.blue.bed);
});

test('crouching protects the ledge, falling locks a five-second respawn, two final falls tie', () => {
  const m = game(), [a, b] = m.players;
  run(m, 80, [[a, { yaw: WEST, forward: 1, crouch: true }]]);
  assert.ok(a.grounded && a.x < -32 && !a.respawnAt);
  for (let i = 0; i < 60 && !a.respawnAt; i++) tick(m, [[a, { yaw: WEST, forward: 1 }]]);
  assert.equal(a.respawnAt, m.time + 5000);
  assert.equal(a.deaths, 1);
  run(m, 99);
  assert.equal(a.hp, 0);
  tick(m);
  assert.equal(a.hp, 100);
  assert.equal(a.x, -29);
  assert.equal(a.protectedUntil, m.time + 2000);
  run(m, (600000 - m.time) / 50);
  assert.equal(m.teams.red.bed, false);
  assert.equal(m.teams.blue.bed, false);
  const result = run(m, 80, [[a, { yaw: WEST, forward: 1 }], [b, { yaw: EAST, forward: 1 }]]);
  assert.equal(result.winner, null);
  assert.ok(a.out && b.out);
});

test('a player can reflect one incoming fireball by aiming at it and swinging in range', () => {
  const m = game(1, 'magic'), [a, b] = m.players;
  walk(m, a, -29, 4);
  walk(m, a, -25, 4);
  run(m, (30000 - m.time) / 50);
  walk(m, a, -25, -4);
  perform(m, a, 'buy', 'fireball');
  walk(m, a, -25, -1);
  walk(m, a, -20, -1);
  pave(m, a, EAST, [4, 4, 4, 1]);
  walk(m, a, -4, -1);
  walk(m, b, 20, -1);
  pave(m, b, WEST, [4, 4, 4, 1]);
  walk(m, b, 4, -1);
  perform(m, a, 'use', 'fireball');
  assert.equal(a.bag.fireball, 0);
  run(m, 11);
  assert.equal(m.shots[0].owner, a.id);
  tick(m, [[b, { yaw: WEST, attack: true }]]);
  assert.equal(m.shots[0].owner, b.id);
  assert.ok(m.shots[0].reflected);
  run(m, 14);
  assert.equal(a.hp, 85);
  assert.equal(b.hp, 100);
});

test('charge attack and movement expire with input freshness', () => {
  const m = game(), [a] = m.players;
  const inputs = new Map([[a.id, { ...readInput({ yaw: EAST, forward: 1, attack: true, bow: true }), validUntil: 300 }]]);
  for (let i = 0; i < 6; i++) advance(m, inputs);
  const x = a.x;
  assert.ok(a.charge);
  advance(m, inputs);
  assert.equal(a.x, x);
  assert.equal(a.charge, null);
  assert.equal(inputs.size, 0);
});
