import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BASES, ISLANDS, MINES, bedAt, blast, breakBlock, bridge, ground,
  inZone, key, place, reserved, safeSpawn, solid, zone,
} from '../scripts/sky/board.js';

function game() {
  return {
    variant: 'magic', blocks: {}, teams: { red: { bed: true }, blue: { bed: true } },
    players: ['red', 'red', 'blue', 'blue'].map((team, i) => ({
      id: String(i), team, hp: 100, role: 'steve', ...BASES[team].spawns[i % 2],
      bag: { cloud: 16, wood: 8, stone: 12 },
    })),
  };
}

test('five mirrored islands, seven generators and four protected spawn cells', () => {
  const m = game();
  const counts = {};
  for (let x = -34; x <= 34; x++) {
    for (let z = -24; z <= 24; z++) {
      const id = ground(x, z);
      if (id) counts[id] = (counts[id] ?? 0) + 1;
      assert.equal(!!id, !!ground(-x, z));
      assert.equal(reserved({ x, y: 1, z }), reserved({ x: -x, y: 1, z }));
    }
  }
  assert.equal(ISLANDS.length, 5);
  assert.deepEqual(counts, { red: 169, blue: 169, center: 169, north: 81, south: 81 });
  assert.equal(MINES.length, 7);
  for (const mine of MINES) assert.ok(ground(mine.x, mine.z) && reserved(mine));
  assert.equal(new Set(m.players.map(p => key(safeSpawn(m, p)))).size, 4);
  for (const p of m.players) {
    assert.deepEqual(safeSpawn(m, p), { x: p.x, y: 0.5, z: p.z });
    for (let x = p.x - 1; x <= p.x + 1; x++) {
      for (let z = p.z - 1; z <= p.z + 1; z++) assert.ok(reserved({ x, y: 8, z }));
    }
  }
  Object.assign(m.players[3], BASES.red.spawns[0]);
  const replacement = safeSpawn(m, m.players[0]);
  assert.ok(reserved(replacement));
  for (const p of m.players.slice(1)) assert.notEqual(key(replacement), key(p));
});

test('both straight routes consume exactly 13 blocks with a 4-cell preview limit', () => {
  for (const dir of [1, -1]) {
    const m = game(), p = m.players[dir === 1 ? 0 : 2];
    p.x = -20 * dir;
    p.z = 0;
    const direction = { x: dir, z: 0 };
    for (const n of [4, 4, 4, 1]) {
      const start = { x: p.x + dir, y: 0, z: 0 };
      const line = bridge(start, direction, n);
      assert.equal(place(m, p, bridge(start, direction, 5)).ok, false);
      const before = structuredClone(m);
      assert.ok(place(m, p, line, 'cloud', { preview: true }).ok);
      assert.deepEqual(m, before);
      assert.ok(place(m, p, line).ok);
      p.x += n * dir;
    }
    assert.equal(ground(p.x + dir, p.z), 'center');
    assert.equal(p.bag.cloud, 3);
    assert.equal(Object.keys(m.blocks).length, 13);
    assert.ok(breakBlock(m, { x: p.x, y: 0, z: 0 }).ok);
    assert.equal(p.bag.cloud, 3);
  }
});

test('skill and regular placement are atomic across gaps, corners, collisions and limits', () => {
  const m = game(), p = m.players[0];
  Object.assign(p, { x: -20, z: 0, protectedUntil: 100, veilUntil: 500 });
  const cells = bridge({ x: -19, y: 0, z: 0 }, { x: 1, z: 0 }, 6);
  assert.equal(place(m, p, cells).ok, false);
  assert.equal(place(m, p, [cells[1]]).ok, false);
  assert.equal(place(m, p, [cells[0], cells[2]]).ok, false);
  assert.equal(place(m, p, [cells[0], cells[1], { ...cells[1], z: 1 }]).ok, false);
  assert.equal(place(m, p, [{ x: -20, y: 1, z: 0 }]).ok, false);
  assert.equal(place(m, p, [{ x: -20, y: -1, z: 0 }]).ok, false);
  assert.equal(place(m, p, [{ x: -19.1, y: 0, z: 0 }]).ok, false);
  m.variant = 'classic';
  assert.equal(place(m, p, cells, 'cloud', { skill: true }).ok, false);
  m.variant = 'magic';
  m.blocks[key(cells[5])] = 'wood';
  assert.equal(place(m, p, cells, 'cloud', { skill: true }).ok, false);
  assert.equal(p.bag.cloud, 16);
  assert.equal(p.veilUntil, 500);
  assert.equal(Object.keys(m.blocks).length, 1);
  delete m.blocks[key(cells[5])];
  p.bag.cloud = 5;
  assert.equal(place(m, p, cells, 'cloud', { skill: true }).ok, false);
  p.bag.cloud = 6;
  assert.ok(place(m, p, cells, 'cloud', { skill: true }).ok);
  assert.equal(p.bag.cloud + p.veilUntil + p.protectedUntil, 0);
  assert.equal(Object.keys(m.blocks).length, 6);
});

test('bed sides and top accept fortifications, both halves survive mining and TNT', () => {
  const m = game(), p = m.players[0];
  Object.assign(p, { x: -25, z: 0 });
  const bed = BASES.red.beds[0];
  for (const c of BASES.red.beds) {
    assert.equal(bedAt(m, c), 'red');
    assert.equal(place(m, p, [c]).ok, false);
    assert.equal(breakBlock(m, c).ok, false);
  }
  assert.ok(place(m, p, [{ ...bed, y: 2 }], 'stone').ok);
  assert.ok(place(m, p, [{ ...bed, x: -24 }], 'wood').ok);
  assert.ok(place(m, p, [{ ...bed, z: -1 }], 'cloud').ok);
  assert.equal(blast(m, bed, 'fireball').length, 2);
  m.blocks['-20,1,0'] = 'cloud';
  m.blocks['-19,1,0'] = 'stone';
  assert.equal(blast(m, bed).length, 2);
  assert.deepEqual(m.blocks, { '-19,1,0': 'stone' });
  assert.equal(solid(m, bed), 'bed');
  assert.equal(solid(m, { ...bed, y: 0 }), 'island');
  assert.equal(breakBlock(m, { ...bed, y: 0 }).ok, false);
  m.teams.red.bed = false;
  assert.equal(solid(m, bed), null);
  assert.equal(place(m, p, [bed]).ok, false);
});

test('safe rectangle starts at twelve minutes and stops exactly at central island', () => {
  assert.deepEqual(zone(720000), { x: 34, z: 24 });
  assert.deepEqual(zone(780000), { x: 20.25, z: 15.25 });
  assert.deepEqual(zone(840000), { x: 6.5, z: 6.5 });
  assert.ok(inZone({ x: -6.5, z: 6.5 }, 900000));
  assert.equal(inZone({ x: 0, z: -6.51 }, 840000), false);
});
