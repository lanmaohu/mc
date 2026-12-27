import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ISLAND, initIsland, islandAction, islandBag, islandBlocks, islandSolid, stepIsland
} from '../scripts/arcade/island.js';

function open(ids = ['owner'], saved = null, time = 0) {
  const m = { time, players: ids.map(id => ({ id, online: true, left: false })) };
  initIsland(m, saved);
  return m;
}
const save = m => JSON.parse(JSON.stringify(m.island));
const run = (m, elapsed) => { m.time += elapsed; return stepIsland(m); };
const bag = (m, i = 0) => islandBag(m, m.players[i]);
const act = (m, a, i = 0) => islandAction(m, m.players[i], a);
const mine = (x, y, z) => ({ type: 'mine', x, y, z });
const put = (item, x, y, z) => ({ type: 'place', item, x, y, z });
const craft = item => ({ type: 'craft', item });
const stand = (m, x, z, y = 0.5) => Object.assign(m.players[0], { x, y, z, grounded: true });

function accepted(m, a, i = 0) {
  const result = act(m, a, i);
  assert.equal(result.ok, true, JSON.stringify(a) + ' ' + result.reason);
}

function rejected(m, a, i = 0) {
  const before = save(m);
  assert.equal(act(m, a, i).ok, false, JSON.stringify(a));
  assert.deepEqual(save(m), before, 'rejection left the island unchanged');
}

function setupGenerator(m) {
  for (const [i, item] of ['water', 'lava'].entries()) {
    accepted(m, { type: 'take', item });
    accepted(m, { type: 'place', item, ...ISLAND.slots[i] });
  }
}

test('Y1 — 7×7 start island, tools, safe spawns and immutable landmarks', () => {
  const m = open(Array.from({ length: 8 }, (_, i) => 'member-' + i));
  assert.equal(islandBlocks(m).filter(b => b.y === 0).length, 49);
  assert.equal(new Set(m.players.map(p => p.x + ',' + p.z)).size, 8);
  m.players.forEach((p, i) => {
    assert.equal(bag(m, i).axe, 1);
    assert.equal(bag(m, i).pick, 1);
    assert.ok(islandSolid(m, p.x, 0, p.z));
    assert.equal(islandSolid(m, p.x, 1, p.z), false);
  });
  for (const [x, y, z] of [[0, 0, 0], [-2, 1, 0], [3, 1, -1], [0, 0, -2], [-1, 0, -2]]) {
    rejected(m, mine(x, y, z));
  }
  accepted(m, mine(2, 1, 2));
  rejected(m, put('wood', 0, 1, 0));
  rejected(m, put('wood', 0, 1, -2));
  rejected(m, put('wood', -1, 1, -2));
  rejected(m, put('wood', 0.01, 1, 2));
  rejected(m, put('wood', 5, 1, 1));
  rejected(m, put('wood', 2, 10, 1));
  rejected(m, craft('toString'));
  rejected(m, { type: 'store', item: 'axe' });
  rejected(m, { type: 'store', item: 'wood', amount: -1 });
});

test('Y1 — tree needs clearance and 60s of active growth, including across a save', () => {
  let m = open();
  accepted(m, mine(2, 1, 2));
  accepted(m, craft('plank'));
  assert.equal(bag(m).plank, 4);
  accepted(m, craft('sapling'));
  accepted(m, put('sapling', 2, 1, 2));
  run(m, 59_950);
  assert.equal(islandBlocks(m).find(b => b.type === 'sapling').remaining, 50);
  const previous = save(m);
  m = open(['owner'], previous, 500_000);
  run(m, 50);
  assert.equal(m.island.blocks['2,1,2'], 'sapling', 'old tree still occupies the canopy');
  stand(m, 2, 1);
  accepted(m, mine(2, 2, 2));
  accepted(m, mine(2, 3, 2));
  for (let x = 1; x <= 3; x++) {
    for (let z = 1; z <= 3; z++) accepted(m, mine(x, 4, z));
  }
  accepted(m, mine(2, 5, 2));
  run(m, 50);
  assert.equal(m.island.blocks['2,1,2'], 'wood');
  assert.equal(m.island.blocks['2,5,2'], 'leaves');
  assert.equal(previous.blocks['2,1,2'], 'sapling', 'restored progress does not mutate the old snapshot');
});

test('Y1 — renewable generation, no banking extra stones, no counting recycled stone', () => {
  const m = open();
  setupGenerator(m);
  assert.equal(islandSolid(m, -1, 1, -2), false);
  run(m, 3950);
  assert.equal(islandSolid(m, 0, 1, -2), false);
  run(m, 50);
  assert.equal(islandSolid(m, 0, 1, -2), true);
  run(m, 12_000);
  accepted(m, mine(0, 1, -2));
  rejected(m, mine(0, 1, -2));
  assert.equal(m.island.progress.mined, 1);
  accepted(m, put('stone', 2, 1, 0));
  accepted(m, mine(2, 1, 0));
  assert.equal(m.island.progress.mined, 1);
  run(m, 3950);
  accepted(m, mine(-1, 1, -2));
  run(m, 5000);
  accepted(m, put('water', -1, 1, -2));
  run(m, 3950);
  assert.equal(islandSolid(m, 0, 1, -2), false);
  run(m, 50);
  assert.equal(islandSolid(m, 0, 1, -2), true);
});

test('Y1 — complete progression from starting resources to blueprint and harvest', () => {
  const m = open();
  setupGenerator(m);
  rejected(m, { type: 'upgrade' });
  rejected(m, { type: 'seeds' });
  // Harvest the original tree. Replant on a new site.
  for (let y = 1; y <= 3; y++) accepted(m, mine(2, y, 2));
  accepted(m, craft('plank'));
  accepted(m, craft('sapling'));
  accepted(m, put('sapling', -2, 1, 2));
  for (let i = 0; i < 16; i++) {
    assert.equal(m.island.progress.side, false);
    run(m, 4000);
    accepted(m, mine(0, 1, -2));
  }
  assert.equal(m.island.progress.side, true);
  assert.equal(m.island.blocks['39,1,0'], 'supply');
  assert.equal(bag(m).stone, 16);
  accepted(m, { type: 'upgrade' });
  assert.equal(islandSolid(m, 4, 0, 0), true);
  assert.equal(bag(m).stone, 0);
  rejected(m, { type: 'upgrade' });
  for (let y = 1; y <= 3; y++) accepted(m, mine(-2, y, 2));
  while (bag(m).wood > 0) accepted(m, craft('plank'));
  for (let i = 0; i < 8; i++) accepted(m, craft('bridge'));
  assert.equal(bag(m).bridge, 32);
  stand(m, 4, 0);
  accepted(m, put('bridge', 5, 0, 0));
  accepted(m, mine(5, 0, 0));
  for (let x = 5; x <= 36; x++) {
    stand(m, x - 1, 0);
    accepted(m, put('bridge', x, 0, 0));
    assert.equal(m.island.progress.bridges, x - 4);
  }
  rejected(m, { type: 'seeds' });
  stand(m, 37, 0);
  accepted(m, { type: 'seeds' });
  rejected(m, { type: 'seeds' });
  assert.equal(bag(m).seed, 4);
  rejected(m, put('seed', 38, 1, 0));
  stand(m, 0, 0);
  run(m, 50);
  accepted(m, mine(-1, 1, -2));
  stand(m, -1, 1);
  accepted(m, put('water', -2, 1, 2));
  for (let i = 0; i < 4; i++) {
    accepted(m, put('seed', -2, 1, 1));
    accepted(m, mine(-2, 1, 1));
  }
  assert.equal(m.island.progress.blueprint, false, 'uprooted seedlings cannot unlock a reward');
  for (const [x, z] of [[-3, 2], [-2, 1], [-2, 3], [-1, 2]]) accepted(m, put('seed', x, 1, z));
  assert.equal(m.island.progress.blueprint, true);
  run(m, 89_950);
  accepted(m, mine(-2, 1, 2));
  run(m, 120_000);
  assert.equal(islandBlocks(m).filter(b => b.type === 'seed' && b.remaining === 50).length, 4);
  accepted(m, put('water', -2, 1, 2));
  run(m, 50);
  assert.equal(islandBlocks(m).filter(b => b.type === 'crop').length, 4);
  accepted(m, mine(-3, 1, 2));
  assert.equal(bag(m).crop, 1);
  assert.equal(bag(m).seed, 1);
  accepted(m, put('seed', -3, 1, 2));
  assert.equal(open(['owner'], save(m)).island.progress.blueprint, true);
});

test('Y2 — source recovery scans active and offline bags, is atomic and survives reopening', () => {
  let m = open(['owner', 'friend', 'guest']);
  accepted(m, { type: 'take', item: 'water' }, 1);
  accepted(m, { type: 'take', item: 'lava' }, 2);
  rejected(m, { type: 'take', item: 'water' });
  rejected(m, { type: 'recover' }, 1);
  m.players[1].left = true;
  rejected(m, { type: 'store', item: 'water' }, 1);
  m = open(['owner', 'guest'], save(m));
  accepted(m, { type: 'recover' });
  assert.equal(m.island.chest.water, 1);
  assert.equal(m.island.chest.lava, 1);
  rejected(m, { type: 'recover' });
  m = open(['owner', 'guest', 'friend'], save(m));
  assert.equal(bag(m, 2).water, 0);
  assert.equal(bag(m, 1).lava, 0);
  rejected(m, put('water', -1, 1, -2), 2);
  accepted(m, { type: 'take', item: 'water' }, 2);
  run(m, 59_950);
  rejected(m, { type: 'recover' });
  run(m, 50);
  accepted(m, { type: 'recover' });
  run(m, 60_000);
  rejected(m, { type: 'recover' });
  accepted(m, { type: 'take', item: 'water' });
  accepted(m, put('water', -1, 1, -2));
  rejected(m, { type: 'recover' });
});

test('Y2 — depleted wood and lost source get minimum relief, no reset or second payout', () => {
  const m = open();
  for (let y = 1; y <= 3; y++) {
    accepted(m, mine(2, y, 2));
    accepted(m, craft('plank'));
  }
  rejected(m, { type: 'recover' });
  for (let i = 0; i < 6; i++) accepted(m, craft('bridge'));
  m.island.chest.lava = 0;
  accepted(m, { type: 'recover' });
  assert.equal(m.island.chest.sapling, 1);
  assert.equal(m.island.chest.lava, 1);
  assert.equal(bag(m).bridge, 24);
  accepted(m, { type: 'take', item: 'sapling' });
  accepted(m, put('sapling', -1, 1, 1));
  run(m, 60_000);
  assert.equal(m.island.blocks['-1,1,1'], 'wood');
  rejected(m, { type: 'recover' });
});

test('Y2 — island ownership, identity, ignored foreign edits, corrupted saves and bag conservation', () => {
  const a = open(['a', '__proto__', 'toString']);
  const b = open(['b', '__proto__']);
  accepted(a, { type: 'take', item: 'water' }, 1);
  accepted(a, { type: 'store', item: 'water' }, 1);
  accepted(a, { type: 'take', item: 'water' }, 2);
  assert.equal(bag(a, 1).water + bag(a, 2).water + a.island.chest.water, 1);
  assert.equal(bag(b, 1).water, 0);
  assert.equal(b.island.chest.water, 1);
  assert.equal(islandAction(b, a.players[1], { type: 'take', item: 'water' }).ok, false);
  rejected(b, { type: 'take', owner: 'a', item: 'water' }, 1);
  const saved = save(a);
  assert.throws(() => open(['b', 'a'], saved));
  assert.throws(() => open(['a'], { ...saved, version: 7 }));
  assert.throws(() => open(['a'], { ...saved, chest: { ...saved.chest, water: 1 } }));
  assert.throws(() => open(['a', 'a']));
  const recovered = open(['a', 'toString', '__proto__'], saved);
  assert.equal(bag(recovered, 1).water, 1);
  assert.equal(bag(recovered, 2).water, 0);
});

test('Y2 — island owner pause, return after 3s, retain bag and finish on owner departure', () => {
  const m = open(['owner', 'friend']);
  setupGenerator(m);
  accepted(m, mine(2, 1, 2));
  const [owner] = m.players;
  owner.online = false;
  run(m, 10_000);
  assert.equal(m.island.charge, 0);
  rejected(m, mine(2, 2, 2), 1);
  owner.online = true;
  owner.y = -10;
  run(m, 50);
  assert.equal(owner.respawnAt, m.time + 3000);
  rejected(m, craft('plank'));
  run(m, 2950);
  assert.equal(owner.y, -10);
  run(m, 50);
  assert.equal(owner.y, 0.5);
  assert.equal(m.island.blocks[[owner.x, 0, owner.z].join()], 'core');
  assert.equal(bag(m).wood, 1);
  owner.left = true;
  assert.ok(run(m, 50).reason);
});
