import test from 'node:test';
import assert from 'node:assert/strict';

import {
  HARVEST_RESOURCES,
  HARVEST_RESOURCE_NAMES,
  HARVEST_BLOCK_TO_RESOURCE,
  HARVEST_DEFAULT_COUNT,
  HARVEST_MAX_COUNT,
  SCAN_RADII,
  EXPLORE_MAX_RADIUS,
  SPAWN_PROTECTION_RADIUS,
  WONDER_PROTECTION_RADIUS,
  RARE_BLOCK_IDS,
  HARVEST_REACH,
  HARVEST_MIN_INTERVAL_MS,
  isHarvestableBlockId,
  isSpawnProtectedCell,
  isProtectedWonderCell,
  isSupportingLivingPlayer,
  isExposedToAir,
  canAutoHarvestCell
} from '../scripts/feiyuAi/harvestRules.js';

import {
  WorldPerception,
  buildExploreAnchors
} from '../scripts/feiyuAi/worldPerception.js';

import {
  TaskManager,
  MAX_QUEUE_SIZE
} from '../scripts/feiyuAi/taskManager.js';

import { GatherSkill } from '../scripts/feiyuAi/gatherSkill.js';
import { BEDROCK_ID, BEDROCK_Y } from '../scripts/worldBounds.js';

const ORIGIN = Object.freeze({ x: 0, y: 5, z: 0 });

function pos(x, y = 5, z = 0) {
  return { x, y, z };
}

function cellKey(x, y, z) {
  return `${x},${y},${z}`;
}

function flatWorld() {
  const blocks = new Map();

  return {
    worldHeight: 32,

    getBlockId(x, y, z) {
      if (y < BEDROCK_Y || y >= 32) return null;
      return blocks.get(cellKey(x, y, z)) ?? (y < 5 ? 1 : 0);
    },

    setBlock(x, y, z, blockId) {
      blocks.set(cellKey(x, y, z), blockId);
    }
  };
}

function gatherTask(resource = 'tree', target = 3, taskId = 1, earned = 0) {
  return {
    action: 'gather',
    resource,
    taskId,
    count: target,
    target,
    earned
  };
}

function gatherEnv(world, extra = {}) {
  return {
    ...world,
    feiyuPos: { ...ORIGIN },
    ownerPos: { ...ORIGIN },
    players: [],
    mobs: [],
    ...extra
  };
}

function assertRejected(overrides, reason) {
  const result = canAutoHarvestCell({
    ...ORIGIN,
    blockId: 6,
    ...overrides
  });

  assert.deepEqual(result, { ok: false, reason });
}

test('harvest constants and all six resource mappings are shared and frozen', () => {
  assert.deepEqual(HARVEST_RESOURCES, [
    'tree', 'stone', 'dirt', 'sand', 'coal', 'iron'
  ]);

  assert.deepEqual(HARVEST_RESOURCE_NAMES, {
    tree: '原木',
    stone: '石头',
    dirt: '泥土',
    sand: '沙子',
    coal: '煤炭',
    iron: '铁矿'
  });

  assert.deepEqual(HARVEST_BLOCK_TO_RESOURCE, {
    6: 'tree',
    11: 'tree',
    3: 'stone',
    2: 'dirt',
    8: 'sand',
    4: 'coal',
    5: 'iron'
  });

  for (const value of [
    HARVEST_RESOURCES,
    HARVEST_RESOURCE_NAMES,
    HARVEST_BLOCK_TO_RESOURCE,
    SCAN_RADII,
    RARE_BLOCK_IDS
  ]) {
    assert.equal(Object.isFrozen(value), true);
  }

  assert.equal(HARVEST_DEFAULT_COUNT, 20);
  assert.equal(HARVEST_MAX_COUNT, 200);
  assert.deepEqual(SCAN_RADII, [24, 40, 64, 96]);
  assert.equal(EXPLORE_MAX_RADIUS, 96);
  assert.equal(SPAWN_PROTECTION_RADIUS, 12);
  assert.equal(WONDER_PROTECTION_RADIUS, 10);
  assert.equal(HARVEST_REACH, 5.5);
  assert.equal(HARVEST_MIN_INTERVAL_MS, 350);
  assert.deepEqual([...RARE_BLOCK_IDS], [35, 46, 52]);

  for (const [id, resource] of Object.entries(HARVEST_BLOCK_TO_RESOURCE)) {
    const blockId = Number(id);

    assert.equal(isHarvestableBlockId(blockId), true);
    assert.equal(isHarvestableBlockId(blockId, resource), true);

    assert.deepEqual(
      canAutoHarvestCell({ ...ORIGIN, blockId, resource }),
      { ok: true, resource }
    );

    assert.deepEqual(
      canAutoHarvestCell({ ...ORIGIN, blockId }),
      { ok: true, resource }
    );

    const wrongResource = resource === 'tree' ? 'stone' : 'tree';

    assert.equal(isHarvestableBlockId(blockId, wrongResource), false);
    assertRejected({ blockId, resource: wrongResource }, 'unsupported');
  }
});

test('rare blocks, bedrock, air and unknown block IDs cannot be harvested', () => {
  for (const blockId of [
    35,
    46,
    52,
    BEDROCK_ID,
    0,
    1,
    999,
    -1,
    NaN,
    null,
    undefined,
    'constructor'
  ]) {
    assert.equal(isHarvestableBlockId(blockId), false);
    assertRejected({ blockId }, 'unsupported');
  }
});

test('harvest authority validates coordinates, bedrock and exclusive world height', () => {
  for (const invalid of [
    { x: NaN },
    { y: Infinity },
    { z: -Infinity },
    { x: 1.5 },
    { y: 5.1 },
    { z: 3.25 },
    { x: Number.MAX_SAFE_INTEGER + 1 },
    { z: Number.MIN_SAFE_INTEGER - 1 },
    { y: BEDROCK_Y },
    { y: BEDROCK_Y - 1 },
    { y: 32 },
    { y: 20, worldHeight: 20 },
    { worldHeight: NaN }
  ]) {
    assertRejected(invalid, 'invalid');
  }

  for (const y of [BEDROCK_Y + 1, 0, 1, 31]) {
    assert.deepEqual(
      canAutoHarvestCell({ x: 0, y, z: 0, blockId: 3 }),
      { ok: true, resource: 'stone' }
    );
  }

  assert.equal(
    canAutoHarvestCell({ ...ORIGIN, y: 40, worldHeight: 64, blockId: 3 }).ok,
    true
  );
});

test('all explicit protection flags reject with deterministic reasons', () => {
  const rules = [
    ['hasPlayerEdit', 'player_edit'],
    ['inHome', 'home'],
    ['inWonder', 'wonder'],
    ['inCastle', 'castle'],
    ['inLandmark', 'landmark'],
    ['inSnow', 'snow'],
    ['inArena', 'arena'],
    ['spawnProtected', 'spawn']
  ];

  for (const [flag, reason] of rules) {
    assertRejected({ [flag]: true }, reason);
  }

  // With all subsequent rules also failing, the first rule must win.
  for (let i = 0; i < rules.length; i++) {
    const flags = Object.fromEntries(
      rules.slice(i).map(([flag]) => [flag, true])
    );

    assertRejected({
      ...flags,
      players: [pos(0, 6)],
      requireExposed: true,
      getBlockId: () => 1
    }, rules[i][1]);
  }

  assertRejected({
    x: NaN,
    blockId: 35,
    hasPlayerEdit: true
  }, 'invalid');

  assertRejected({
    blockId: 35,
    hasPlayerEdit: true
  }, 'unsupported');

  assertRejected({
    players: [pos(0, 6)],
    requireExposed: true,
    getBlockId: () => 1
  }, 'supporting_player');
});

test('spawn protection uses inclusive voxel-box boundaries and custom spawn positions', () => {
  assert.equal(isSpawnProtectedCell(32, 32), true);
  assert.equal(isSpawnProtectedCell(20, 20), true);
  assert.equal(isSpawnProtectedCell(44, 44), true);
  assert.equal(isSpawnProtectedCell(19, 32), false);
  assert.equal(isSpawnProtectedCell(32, 45), false);

  assertRejected({ x: 44, z: 44 }, 'spawn');
  assertRejected({ spawn: { x: 12, z: -12 } }, 'spawn');

  assert.deepEqual(
    canAutoHarvestCell({
      x: 32,
      y: 5,
      z: 32,
      blockId: 6,
      spawn: { x: 100, z: 100 }
    }),
    { ok: true, resource: 'tree' }
  );
});

test('wonder protection covers all 405 elder logs at every trunk height', () => {
  const elder = { kind: 'elder', x: 100, y: 5, z: 100 };
  const logs = [];

  // A 5 × 5 trunk across 16 levels, plus five branch logs.
  for (let dy = 0; dy <= 15; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        logs.push(pos(elder.x + dx, elder.y + dy, elder.z + dz));
      }
    }
  }

  for (let dz = -2; dz <= 2; dz++) {
    logs.push(pos(elder.x + 3, elder.y + 12, elder.z + dz));
  }

  assert.equal(logs.length, 405);

  for (const log of logs) {
    assert.equal(
      isProtectedWonderCell(log.x, log.y, log.z, [elder]),
      true
    );

    assertRejected({
      ...log,
      blockId: 6,
      wonders: [elder]
    }, 'wonder');
  }

  assert.equal(isProtectedWonderCell(110, -3, 100, [elder]), true);
  assert.equal(isProtectedWonderCell(111, 15, 100, [elder]), false);
});

test('wonder protection accepts every finite site, not only known wonder kinds', () => {
  for (const kind of ['elder', 'oasis', 'fossil', 'cap', 'isle', 'future']) {
    const wonders = [{ kind, x: 6, y: 25, z: 8 }];

    assert.equal(isProtectedWonderCell(0, 5, 0, wonders), true);
    assertRejected({ wonders }, 'wonder');
  }

  assert.equal(
    isProtectedWonderCell(0, 5, 0, [
      null,
      { kind: 'elder', x: NaN, z: 0 },
      { kind: 'oasis', x: 0, z: Infinity },
      { kind: 'isle' }
    ]),
    false
  );

  assert.equal(isProtectedWonderCell(0, 5, 0), false);
});

test('supporting-player guard handles feet positions, heights, living state and iterables', () => {
  const living = [
    pos(0, 6),
    pos(0.75, 5.1, -0.75),
    pos(0, 6.5),
    { ...pos(0, 7.75), height: 1.75, hp: 10 },
    { ...pos(0, 6), height: null }
  ];

  for (const player of living) {
    assert.equal(
      isSupportingLivingPlayer(ORIGIN, new Set([player])),
      true
    );

    assertRejected({ players: [player] }, 'supporting_player');
  }

  const notSupported = [
    { ...pos(0, 6), isDead: true },
    { ...pos(0, 6), hp: 0 },
    { ...pos(0, 6), hp: -1 },
    pos(0.751, 6),
    pos(0, 6, -0.751),
    pos(0, 5.09),
    pos(0, 6.51),
    { ...pos(0, 6), height: 1.75 }
  ];

  assert.equal(isSupportingLivingPlayer(ORIGIN, notSupported), false);
  assert.equal(isSupportingLivingPlayer(ORIGIN, undefined), false);

  assert.equal(
    isSupportingLivingPlayer(ORIGIN, [
      ...notSupported,
      ...living
    ]),
    true
  );

  assert.equal(
    canAutoHarvestCell({
      ...ORIGIN,
      blockId: 3,
      players: notSupported
    }).ok,
    true
  );
});

test('air exposure accepts exactly the five loaded upper and horizontal faces', () => {
  const faces = [
    [0, 1, 0],
    [1, 0, 0],
    [-1, 0, 0],
    [0, 0, 1],
    [0, 0, -1]
  ];

  for (const [dx, dy, dz] of faces) {
    const read = (x, y, z) => (
      x === dx && y === 5 + dy && z === dz ? 0 : 1
    );

    assert.equal(isExposedToAir(read, 0, 5, 0), true);

    assert.equal(
      canAutoHarvestCell({
        ...ORIGIN,
        blockId: 3,
        requireExposed: true,
        getBlockId: read
      }).ok,
      true
    );
  }

  for (const read of [
    () => 1,
    () => null,
    () => undefined,
    (x, y, z) => x === 0 && y === 4 && z === 0 ? 0 : 1,
    (x, y, z) => x === 1 && y === 6 && z === 0 ? 0 : 1,
    (x, y) => y === 6 ? null : 1
  ]) {
    assert.equal(isExposedToAir(read, 0, 5, 0), false);

    assertRejected({
      requireExposed: true,
      getBlockId: read
    }, 'not_exposed');
  }

  assert.equal(isExposedToAir(undefined, 0, 5, 0), false);

  assert.equal(
    canAutoHarvestCell({
      ...ORIGIN,
      blockId: 3,
      requireExposed: false,
      getBlockId: () => 1
    }).ok,
    true
  );
});

test('progressive perception discovers resources at 24 → 40 → 64 → 96 blocks', () => {
  const perception = new WorldPerception();
  const world = flatWorld();

  for (const x of [24, 40, 64, 96, 97]) {
    world.setBlock(x, 5, 0, 6);
  }

  for (const radius of SCAN_RADII) {
    const result = perception.scanForResource(world, ORIGIN, 'tree');

    assert.equal(result.scannedRadius, radius);
    assert.equal(result.exhausted, false);
    assert.equal(result.candidates.length, 1);

    const candidate = result.candidates[0];

    assert.deepEqual(candidate, {
      x: radius,
      y: 5,
      z: 0,
      blockId: 6,
      resource: 'tree',
      dist: radius,
      score: radius
    });

    world.setBlock(radius, 5, 0, 0);
  }

  const exhausted = perception.scanForResource(world, ORIGIN, 'tree');

  assert.equal(exhausted.scannedRadius, 96);
  assert.equal(exhausted.exhausted, true);
  assert.deepEqual(exhausted.candidates, []);
});

test('perception supports an explicit radius index, bounded custom radii and read budgets', () => {
  const perception = new WorldPerception();
  const world = flatWorld();

  world.setBlock(35, 5, 0, 6);
  world.setBlock(97, 5, 0, 6);

  const first = perception.scanForResource(world, ORIGIN, 'tree', {
    radiusIndex: 0
  });

  assert.equal(first.scannedRadius, 24);
  assert.equal(first.exhausted, false);
  assert.deepEqual(first.candidates, []);

  const second = perception.scanForResource(world, ORIGIN, 'tree', {
    radiusIndex: 1
  });

  assert.equal(second.scannedRadius, 40);
  assert.deepEqual(second.candidates.map(cell => cell.x), [35]);

  world.setBlock(35, 5, 0, 0);

  const bounded = perception.scanForResource(world, ORIGIN, 'tree', {
    radii: [200]
  });

  assert.equal(bounded.scannedRadius, 96);
  assert.equal(bounded.exhausted, true);
  assert.deepEqual(bounded.candidates, []);

  let reads = 0;

  const limited = perception.scanForResource({
    getBlockId() {
      reads++;
      return 3;
    }
  }, ORIGIN, 'stone', { maxChecks: 37 });

  assert.equal(reads, 37);
  assert.equal(limited.exhausted, false);
  assert.deepEqual(limited.candidates, []);

  reads = 0;

  perception.scanForResource({
    getBlockId() {
      reads++;
      return 0;
    }
  }, ORIGIN, 'tree', { maxChecks: 0 });

  assert.equal(reads, 0);
});

test('perception resumes inside exposure checks without skipping or duplicating cells', () => {
  const perception = new WorldPerception();
  const world = flatWorld();

  world.setBlock(0, 5, 0, 6);
  world.setBlock(0, 6, 0, 1);
  world.setBlock(1, 5, 0, 1);
  world.setBlock(-1, 5, 0, 1);
  world.setBlock(0, 5, 1, 1);
  world.setBlock(0, 15, 0, 6);

  const expected = perception.scanForResource(world, ORIGIN, 'tree', {
    radii: [0]
  });

  assert.equal(expected.done, true);
  assert.equal(expected.nextCursor, null);
  assert.deepEqual(expected.candidates.map(cell => cell.y), [5, 15]);

  let reads = 0;
  const env = {
    ...world,
    getBlockId(x, y, z) {
      reads++;
      return world.getBlockId(x, y, z);
    }
  };

  let cursor = null;
  let result;
  const candidates = [];

  for (let tick = 0; tick < 40; tick++) {
    reads = 0;
    result = perception.scanForResource(env, ORIGIN, 'tree', {
      radii: [0],
      maxChecks: 1,
      cursor
    });

    assert.ok(reads <= 1);
    assert.equal(result.checks, reads);
    candidates.push(...result.candidates);

    if (result.done) break;

    assert.equal(result.exhausted, false);
    assert.ok(result.nextCursor);
    cursor = result.nextCursor;
  }

  assert.equal(result.done, true);
  assert.equal(result.nextCursor, null);
  assert.equal(result.exhausted, false);
  assert.deepEqual(candidates, expected.candidates);
});

test('perception resumes across radius boundaries and only exhausts a complete scan', () => {
  const perception = new WorldPerception();
  const world = flatWorld();

  world.setBlock(9, 5, 0, 6);

  for (const present of [true, false]) {
    if (!present) world.setBlock(9, 5, 0, 0);

    let cursor = null;
    let result;
    const candidates = [];

    for (let tick = 0; tick < 100; tick++) {
      result = perception.scanForResource(world, ORIGIN, 'tree', {
        radii: [2, 5, 10],
        maxChecks: 73,
        cursor
      });

      assert.ok(result.checks <= 73);
      candidates.push(...result.candidates);

      if (result.done) break;

      assert.equal(result.exhausted, false);
      assert.ok(result.nextCursor);
      cursor = result.nextCursor;
    }

    assert.equal(result.done, true);
    assert.equal(result.scannedRadius, 10);
    assert.equal(result.exhausted, !present);
    assert.deepEqual(candidates.map(cell => cell.x), present ? [9] : []);
  }
});

test('perception respects the vertical window and the loaded world height', () => {
  const perception = new WorldPerception();
  const origin = pos(0, 12);
  const resources = new Set([5, 6, 22, 23, 31, 32]);

  const env = {
    worldHeight: 32,
    getBlockId(x, y, z) {
      return x === 0 && z === 0 && resources.has(y) ? 6 : 0;
    }
  };

  const result = perception.scanForResource(env, origin, 'tree', {
    radii: [1]
  });

  assert.deepEqual(
    result.candidates.map(cell => cell.y).sort((a, b) => a - b),
    [6, 22]
  );

  const high = perception.scanForResource(env, pos(0, 30), 'tree', {
    radii: [1]
  });

  assert.deepEqual(high.candidates.map(cell => cell.y), [31]);

  const low = perception.scanForResource({
    getBlockId(x, y, z) {
      return x === 0 && z === 0 && y <= 1 ? 6 : 0;
    }
  }, pos(0, 2), 'tree', { radii: [1] });

  assert.deepEqual(low.candidates.map(cell => cell.y), [1]);
});

test('underground ore is ignored until a loaded face becomes exposed', () => {
  const perception = new WorldPerception();
  const world = flatWorld();

  world.setBlock(2, 2, 0, 4);
  world.setBlock(3, 5, 0, 4);

  let result = perception.scanForResource(world, ORIGIN, 'coal', {
    radii: [6]
  });

  assert.deepEqual(
    result.candidates.map(({ x, y }) => [x, y]),
    [[3, 5]]
  );

  // Opening only the bottom does not expose a permitted mining face.
  world.setBlock(2, 1, 0, 0);

  result = perception.scanForResource(world, ORIGIN, 'coal', {
    radii: [6]
  });

  assert.equal(result.candidates.length, 1);

  world.setBlock(2, 3, 0, 0);

  result = perception.scanForResource(world, ORIGIN, 'coal', {
    radii: [6]
  });

  assert.equal(result.candidates.length, 2);
  assert.ok(result.candidates.some(cell => cell.x === 2 && cell.y === 2));
});

test('stone, coal and iron prefer Manhattan-distance-two vein continuation', () => {
  for (const [resource, blockId] of [
    ['stone', 3],
    ['coal', 4],
    ['iron', 5]
  ]) {
    const perception = new WorldPerception();
    const world = flatWorld();

    world.setBlock(2, 5, 0, blockId);
    world.setBlock(10, 5, 0, blockId);
    world.setBlock(11, 5, 0, blockId);

    const ordinary = perception.scanForResource(
      world,
      ORIGIN,
      resource,
      { radii: [16] }
    );

    assert.deepEqual(ordinary.candidates.map(cell => cell.x), [2, 10, 11]);

    const continued = perception.scanForResource(
      world,
      ORIGIN,
      resource,
      { radii: [16], veinAnchor: pos(8) }
    );

    assert.deepEqual(continued.candidates.map(cell => cell.x), [10, 2, 11]);
    assert.ok(continued.candidates[0].score < continued.candidates[1].score);
    assert.equal(continued.candidates[0].dist, 10);

    const fromEnv = perception.scanForResource(
      { ...world, veinAnchor: pos(8) },
      ORIGIN,
      resource,
      { radii: [16] }
    );

    assert.equal(fromEnv.candidates[0].x, 10);
  }
});

test('tree, dirt and sand keep ordinary distance ranking despite a vein anchor', () => {
  for (const [resource, blockId] of [
    ['tree', 6],
    ['dirt', 2],
    ['sand', 8]
  ]) {
    const perception = new WorldPerception();
    const world = flatWorld();

    world.setBlock(2, 5, 0, blockId);
    world.setBlock(10, 5, 0, blockId);

    const result = perception.scanForResource(world, ORIGIN, resource, {
      radii: [12],
      veinAnchor: pos(9)
    });

    assert.deepEqual(result.candidates.map(cell => cell.x), [2, 10]);
  }
});

test('perception applies callback guards, wonders, player support and shortcut vetoes', () => {
  const perception = new WorldPerception();
  const world = flatWorld();

  for (let x = 1; x <= 13; x++) {
    world.setBlock(x, 5, 0, 6);
  }

  const env = {
    ...world,
    hasPlayerEdit: x => x === 1,
    inHome: x => x === 2,
    inWonder: x => x === 3,
    inCastle: x => x === 4,
    inLandmark: x => x === 5,
    inSnow: x => x === 6,
    inArena: x => x === 7,
    spawnProtected: x => x === 8,
    isProtectedCell: x => {
      if (x === 9) return true;
      if (x === 10) return 'server_guard';
      return false;
    },
    players: new Set([pos(11, 6)]),
    wonders: [{ kind: 'elder', x: 23, y: 5, z: 0 }]
  };

  const result = perception.scanForResource(env, ORIGIN, 'tree', {
    radii: [16]
  });

  assert.deepEqual(result.candidates.map(cell => cell.x), [12]);

  const protectedSpawn = perception.scanForResource({
    ...world,
    spawn: { x: 2, z: 0 }
  }, ORIGIN, 'tree', { radii: [16] });

  assert.deepEqual(protectedSpawn.candidates, []);
});

test('single-use wonder and player iterators protect every candidate and scan page', () => {
  const perception = new WorldPerception();
  const world = flatWorld();

  for (const x of [1, 2, 3, 4, 5]) {
    world.setBlock(x, 5, 0, 6);
  }

  const makeEnv = () => ({
    ...world,
    wonders: [{ kind: 'elder', ...pos(14) }].values(),
    players: [pos(2, 6), pos(3, 6)].values()
  });

  const full = perception.scanForResource(makeEnv(), ORIGIN, 'tree', {
    radii: [6]
  });

  assert.deepEqual(full.candidates.map(cell => cell.x), [1]);

  const env = makeEnv();
  let cursor = null;
  const candidates = [];
  let done = false;

  for (let tick = 0; tick < 100; tick++) {
    const result = perception.scanForResource(env, ORIGIN, 'tree', {
      radii: [6],
      maxChecks: 31,
      cursor
    });

    candidates.push(...result.candidates);
    done = result.done;
    if (done) break;
    cursor = result.nextCursor;
  }

  assert.equal(done, true);
  assert.deepEqual(candidates.map(cell => cell.x), [1]);
});

test('GatherSkill shares iterator snapshots between scanning and target revalidation', () => {
  const world = flatWorld();

  world.setBlock(1, 5, 0, 6);
  world.setBlock(2, 5, 0, 6);
  world.setBlock(4, 5, 0, 6);

  const player = pos(2, 6);
  const elder = { kind: 'elder', ...pos(14) };
  const skill = new GatherSkill();
  const env = gatherEnv(world, {
    players: [player].values(),
    wonders: [elder].values(),
    onHarvest() {
      assert.fail('protected resources must never be dispatched');
    }
  });

  skill.startTask(gatherTask(), ORIGIN);
  skill.step(0.1, env);

  assert.equal(skill.getStatus().targetCell.x, 1);

  player.x = 1;

  assert.equal(skill.step(1, env).reason, 'supporting_player');

  player.x = 2;
  skill.step(1, env);

  assert.equal(skill.getStatus().targetCell, null);
  assert.equal(skill.getStatus().pendingHarvest, false);

  // A fresh iterable supplied by the environment must replace the snapshot.
  env.players = [].values();
  env.wonders = [].values();
  skill.startTask(gatherTask('tree', 3, 2), ORIGIN);
  skill.step(0.1, env);

  assert.equal(skill.getStatus().targetCell.x, 2);

  env.wonders = [{ kind: 'elder', ...pos(2) }].values();
  assert.equal(skill.step(1, env).reason, 'wonder');
});

test('failure blacklist and recent danger zones expire independently', () => {
  let now = 1000;

  const perception = new WorldPerception({
    now: () => now,
    failureCooldownMs: 30000,
    dangerRadius: 3,
    dangerCooldownMs: 15000
  });

  const world = flatWorld();

  for (const x of [2, 7, 14]) {
    world.setBlock(x, 5, 0, 6);
  }

  perception.markFailed(pos(2), 'unreachable');
  perception.markDanger(pos(7));

  assert.equal(perception.isCoolingDown(pos(2)), true);
  assert.equal(perception.isCoolingDown(pos(2, 6)), false);
  assert.equal(perception.isNearDanger(pos(10)), true);
  assert.equal(perception.isNearDanger(pos(11)), false);

  const scan = () => perception.scanForResource(
    world,
    ORIGIN,
    'tree',
    { radii: [16] }
  ).candidates.map(cell => cell.x);

  assert.deepEqual(scan(), [14]);

  now += 14999;
  assert.deepEqual(scan(), [14]);

  now++;
  assert.equal(perception.isNearDanger(pos(7)), false);
  assert.equal(perception.isCoolingDown(pos(2)), true);
  assert.deepEqual(scan(), [7, 14]);

  now += 15000;
  perception.clearExpired();

  assert.equal(perception.isCoolingDown(pos(2)), false);
  assert.deepEqual(scan(), [2, 7, 14]);

  const liveDanger = perception.scanForResource({
    ...world,
    dangers: [pos(2)]
  }, ORIGIN, 'tree', { radii: [16] });

  assert.deepEqual(liveDanger.candidates.map(cell => cell.x), [7, 14]);
});

test('exploration anchors form a deterministic bounded outward spiral', () => {
  const perception = new WorldPerception();
  const origin = pos(-12, 7, 18);

  const anchors = perception.buildExploreAnchors(origin);

  assert.deepEqual(anchors, buildExploreAnchors(origin));
  assert.deepEqual(anchors, perception.buildExploreAnchors(origin));
  assert.deepEqual(anchors[0], { x: 4, z: 18 });

  const keys = new Set(anchors.map(anchor => `${anchor.x},${anchor.z}`));
  assert.equal(keys.size, anchors.length);

  const distances = anchors.map(anchor =>
    Math.hypot(anchor.x - origin.x, anchor.z - origin.z)
  );

  assert.ok(distances.every(dist => dist > 0 && dist <= 96));
  assert.equal(Math.max(...distances), 96);

  for (const radius of [16, 32, 48, 64, 80, 96]) {
    assert.ok(distances.includes(radius));
  }

  assert.deepEqual(buildExploreAnchors(origin, 0), []);

  assert.ok(
    buildExploreAnchors(origin, 500, 20).every(anchor =>
      Math.hypot(anchor.x - origin.x, anchor.z - origin.z) <= 96
    )
  );

  assert.ok(
    buildExploreAnchors(origin, 30, 16).some(anchor =>
      Math.hypot(anchor.x - origin.x, anchor.z - origin.z) === 30
    )
  );
});

test('fractional scan origins include padded edge columns and exclude the exact outside disk', () => {
  const perception = new WorldPerception();
  const world = flatWorld();
  const origin = pos(0.25);

  // This column lies inside the rounded first disk but outside the
  // actual first disk. It must not disappear between successive radii.
  world.setBlock(-24, 5, 0, 6);

  const annulus = perception.scanForResource(world, origin, 'tree');

  assert.equal(annulus.scannedRadius, 40);
  assert.deepEqual(annulus.candidates.map(cell => cell.x), [-24]);

  world.setBlock(-24, 5, 0, 0);
  world.setBlock(89, 5, 36, 6);
  world.setBlock(-96, 5, 0, 6);

  assert.ok(89 ** 2 + 36 ** 2 > EXPLORE_MAX_RADIUS ** 2);
  assert.ok(Math.hypot(89 - origin.x, 36) < EXPLORE_MAX_RADIUS);

  const disk = perception.scanForResource(world, origin, 'tree', {
    radii: [EXPLORE_MAX_RADIUS]
  });

  assert.equal(disk.done, true);
  assert.equal(disk.exhausted, false);
  assert.deepEqual(
    disk.candidates.map(({ x, y, z }) => ({ x, y, z })),
    [pos(89, 5, 36)]
  );
});

test('GatherSkill final paginated disk covers a fractional starting position', () => {
  const origin = pos(0.25);
  const world = flatWorld();
  const skill = new GatherSkill({
    maxChecks: 10000,
    harvestIntervalSec: 0
  });

  world.setBlock(89, 5, 36, 6);

  const env = gatherEnv(world, {
    feiyuPos: pos(90, 5, 36)
  });

  skill.startTask(gatherTask(), origin);
  skill.exploreAnchors = [];

  let result;
  let scanningTicks = 0;

  for (let tick = 0; tick < 100; tick++) {
    result = skill.step(0.1, env);

    assert.notEqual(result.status, 'exhausted');
    if (result.directive) break;

    assert.equal(result.state, 'scanning');
    scanningTicks++;
  }

  assert.ok(scanningTicks > 1);
  assert.equal(result.directive.type, 'harvest');
  assert.deepEqual(result.directive.cell, {
    ...pos(89, 5, 36),
    blockId: 6,
    resource: 'tree'
  });
});

test('moving perception cannot extend the original 96-block exploration boundary', () => {
  const perception = new WorldPerception();
  const world = flatWorld();

  world.setBlock(96, 5, 0, 6);
  world.setBlock(97, 5, 0, 6);

  const result = perception.scanForResource(world, pos(90), 'tree', {
    radii: [16],
    exploreOrigin: ORIGIN
  });

  assert.deepEqual(result.candidates.map(cell => cell.x), [96]);
});

test('TaskManager normalizes gather tasks, assigns monotonic IDs and caps total occupancy at five', () => {
  const manager = new TaskManager();

  assert.equal(MAX_QUEUE_SIZE, 5);
  assert.equal(TaskManager.MAX_QUEUE_SIZE, 5);
  assert.equal(manager.formatStatusText(), '目前空闲');

  const result = manager.enqueue([
    { action: 'gather', resource: 'tree', count: 50, earned: 49, taskId: 900 },
    { action: 'gather', resource: 'stone' },
    { action: 'gather', resource: 'coal', count: 999 },
    { action: 'gather', resource: 'iron', count: -5 },
    { action: 'follow' },
    { action: 'stay' }
  ]);

  assert.equal(result.ok, true);
  assert.equal(result.added, 5);
  assert.equal(result.rejected, 1);

  assert.deepEqual(manager.getActiveTask(), {
    action: 'gather',
    resource: 'tree',
    count: 50,
    earned: 0,
    target: 50,
    taskId: 1
  });

  const snapshot = manager.getSnapshot();

  assert.equal(snapshot.state, 'running');
  assert.equal(snapshot.queueLength, 4);
  assert.equal(snapshot.completedCount, 0);
  assert.deepEqual(snapshot.queue.map(task => task.taskId), [2, 3, 4, 5]);
  assert.equal(snapshot.queue[0].target, HARVEST_DEFAULT_COUNT);
  assert.equal(snapshot.queue[1].target, HARVEST_MAX_COUNT);
  assert.equal(snapshot.queue[2].target, 1);
  assert.equal(snapshot.queue[3].action, 'follow');

  assert.equal(manager.enqueue({ action: 'guard' }).ok, false);

  manager.enqueue({ action: 'stay' }, { replace: true });

  assert.equal(manager.getActiveTask().taskId, 6);
  assert.equal(manager.getActiveTask().action, 'stay');
  assert.deepEqual(manager.getQueue(), []);
});

test('TaskManager accepts all supported non-gather actions and rejects unsupported actions', () => {
  const manager = new TaskManager();

  for (const action of [
    'follow', 'stay', 'guard', 'attack', 'build', 'undo_build', 'chat'
  ]) {
    const result = manager.enqueue({
      action,
      payload: { text: '测试', position: pos(3) }
    }, { replace: true });

    assert.equal(result.ok, true);
    assert.equal(manager.getActiveTask().action, action);
    assert.deepEqual(manager.getActiveTask().payload.position, pos(3));
  }

  manager.stop();

  const invalid = manager.enqueue([
    { action: 'gather', resource: 'diamond', count: 10 },
    { action: 'unknown' },
    null
  ]);

  assert.equal(invalid.ok, false);
  assert.equal(invalid.added, 0);
  assert.equal(manager.getSnapshot().state, 'idle');
});

test('TaskManager invalid replacement preserves active credits, queue, state and IDs', () => {
  const manager = new TaskManager();

  manager.enqueue([
    { action: 'gather', resource: 'tree', count: 8 },
    { action: 'guard' },
    { action: 'stay' }
  ]);

  const active = manager.getActiveTask();

  manager.recordGatherCredit(active.taskId, 5);
  manager.pause('owner');

  const before = manager.getSnapshot();

  for (const invalid of [
    { action: 'gather', resource: 'diamond' },
    [null, { action: 'unknown' }],
    []
  ]) {
    const result = manager.enqueue(invalid, { replace: true });

    assert.equal(result.ok, false);
    assert.equal(result.added, 0);
    assert.equal(result.queueLength, 2);
    assert.deepEqual(result.active, before.activeTask);
    assert.deepEqual(manager.getSnapshot(), before);
  }

  const replacement = manager.enqueue([
    { action: 'gather', resource: 'diamond' },
    { action: 'gather', resource: 'coal', count: 4 },
    { action: 'follow' }
  ], { replace: true });

  assert.equal(replacement.ok, true);
  assert.equal(replacement.added, 2);
  assert.equal(replacement.rejected, 1);
  assert.equal(replacement.active.taskId, 4);
  assert.equal(replacement.active.resource, 'coal');
  assert.equal(replacement.active.earned, 0);
  assert.equal(manager.getQueue()[0].taskId, 5);
  assert.equal(manager.getSnapshot().state, 'running');
});

test('TaskManager snapshots and input tasks are isolated deep copies', () => {
  const manager = new TaskManager();

  const build = {
    action: 'build',
    plan: { cells: [pos(1), pos(2)] }
  };

  manager.enqueue([
    build,
    { action: 'chat', payload: { text: '你好' } }
  ]);

  build.plan.cells[0].x = 999;

  const active = manager.getActiveTask();
  const queue = manager.getQueue();
  const snapshot = manager.getSnapshot();

  active.plan.cells[0].x = 500;
  queue[0].payload.text = 'changed';
  snapshot.activeTask.plan.cells.length = 0;
  snapshot.queue.length = 0;
  snapshot.state = 'idle';

  assert.deepEqual(manager.getActiveTask().plan.cells, [pos(1), pos(2)]);
  assert.equal(manager.getQueue()[0].payload.text, '你好');
  assert.equal(manager.getSnapshot().state, 'running');
  assert.equal(manager.getSnapshot().queueLength, 1);
});

test('TaskManager preserves earned progress across pause/resume and reports Chinese status', () => {
  const manager = new TaskManager();

  manager.enqueue([
    { action: 'gather', resource: 'tree', count: 50 },
    { action: 'guard' },
    { action: 'stay' }
  ]);

  const { taskId } = manager.getActiveTask();

  manager.recordGatherCredit(taskId, 42);

  assert.equal(
    manager.formatStatusText(),
    '正在采集原木 42/50，后面还有 2 个任务'
  );

  assert.equal(manager.pause().ok, true);

  const paused = manager.getSnapshot();

  assert.equal(paused.state, 'paused');
  assert.equal(paused.pauseReason, 'manual');
  assert.equal(paused.interruptReason, null);
  assert.equal(paused.activeTask.earned, 42);
  assert.equal(paused.queueLength, 2);

  assert.equal(
    manager.formatStatusText(),
    '已暂停：采集原木 42/50，后面还有 2 个任务'
  );

  const resumed = manager.resume();

  assert.equal(resumed.ok, true);
  assert.equal(resumed.task.taskId, taskId);
  assert.equal(resumed.task.earned, 42);
  assert.equal(manager.getSnapshot().state, 'running');
  assert.equal(manager.getSnapshot().pauseReason, null);
  assert.equal(manager.resume().ok, false);
});

test('TaskManager credits only matching active gather tasks independently of inventory changes', () => {
  const manager = new TaskManager();
  const inventory = { tree: 100 };

  manager.enqueue([
    { action: 'gather', resource: 'tree', count: 5 },
    { action: 'gather', resource: 'tree', count: 10 }
  ]);

  const active = manager.getActiveTask();
  const queued = manager.getQueue()[0];

  assert.equal(manager.recordGatherCredit(queued.taskId, 5).credited, false);

  const first = manager.recordGatherCredit(active.taskId, 2);

  assert.equal(first.credited, true);
  assert.equal(first.completed, false);
  assert.equal(first.earned, 2);
  assert.equal(first.target, 5);

  inventory.tree -= 80;
  assert.equal(manager.getActiveTask().earned, 2);

  inventory.tree += 300;
  assert.equal(inventory.tree, 320);
  assert.equal(manager.getActiveTask().earned, 2);

  for (const delta of [-3, 0, NaN, Infinity, 0.5]) {
    assert.equal(
      manager.recordGatherCredit(active.taskId, delta).credited,
      false
    );
  }

  assert.equal(manager.getActiveTask().earned, 2);

  manager.pause();

  const late = manager.recordGatherCredit(active.taskId);

  assert.equal(late.earned, 3);
  assert.equal(manager.getSnapshot().state, 'paused');

  manager.resume();

  const final = manager.recordGatherCredit(active.taskId, 1000);

  assert.equal(final.credited, true);
  assert.equal(final.completed, true);
  assert.equal(final.earned, 5);
  assert.equal(final.task.earned, 5);

  final.task.earned = -100;
  assert.equal(manager.getActiveTask().earned, 5);
  assert.equal(manager.recordGatherCredit(active.taskId).credited, false);

  // Completion credit does not discard the task before its return/report.
  assert.equal(manager.getActiveTask().taskId, active.taskId);

  const next = manager.advance();

  assert.equal(next.taskId, queued.taskId);
  assert.equal(next.earned, 0);
  assert.equal(manager.getSnapshot().completedCount, 1);
  assert.equal(manager.recordGatherCredit(active.taskId).credited, false);

  manager.advance();

  assert.equal(manager.getSnapshot().completedCount, 2);
  assert.equal(manager.getSnapshot().state, 'idle');
  assert.equal(manager.advance(), null);
});

test('TaskManager skips current tasks and all matching resources without counting them as completed', () => {
  const manager = new TaskManager();

  manager.enqueue([
    { action: 'gather', resource: 'tree', count: 5 },
    { action: 'gather', resource: 'stone', count: 5 },
    { action: 'gather', resource: 'tree', count: 10 },
    { action: 'guard' },
    { action: 'gather', resource: 'iron', count: 2 }
  ]);

  const trees = manager.skip('tree');

  assert.equal(trees.ok, true);
  assert.equal(trees.skipped, 2);
  assert.equal(trees.active.resource, 'stone');

  assert.deepEqual(
    manager.getQueue().map(task => task.action),
    ['guard', 'gather']
  );

  const absent = manager.skip('coal');

  assert.equal(absent.ok, false);
  assert.equal(absent.skipped, 0);
  assert.equal(absent.active.resource, 'stone');

  manager.pause();

  const current = manager.skip();

  assert.equal(current.skipped, 1);
  assert.equal(current.active.action, 'guard');
  assert.equal(manager.getSnapshot().state, 'paused');

  const iron = manager.skip('iron');

  assert.equal(iron.skipped, 1);
  assert.equal(iron.active.action, 'guard');

  manager.skip();

  assert.equal(manager.getSnapshot().state, 'idle');
  assert.equal(manager.getSnapshot().completedCount, 0);
  assert.equal(manager.skip().ok, false);
});

test('TaskManager threat interruption and recovery never override manual pause', () => {
  const manager = new TaskManager();

  assert.equal(manager.interruptForThreat().ok, false);
  assert.equal(manager.recoverFromThreat().ok, false);

  manager.enqueue([
    { action: 'gather', resource: 'coal', count: 10 },
    { action: 'follow' }
  ]);

  const { taskId } = manager.getActiveTask();
  manager.recordGatherCredit(taskId, 4);

  assert.equal(manager.interruptForThreat().ok, true);
  assert.equal(manager.getSnapshot().state, 'interrupted');
  assert.equal(manager.getSnapshot().interruptReason, 'monster');
  assert.match(manager.formatStatusText(), /中断.*煤炭 4\/10/);

  assert.equal(manager.interruptForThreat('another').ok, false);
  assert.equal(manager.getSnapshot().interruptReason, 'monster');

  const recovery = manager.recoverFromThreat();

  assert.equal(recovery.ok, true);
  assert.equal(recovery.task.earned, 4);
  assert.equal(manager.getSnapshot().state, 'running');
  assert.equal(manager.getSnapshot().queueLength, 1);
  assert.equal(manager.getSnapshot().interruptReason, null);

  manager.pause('owner');

  assert.equal(manager.interruptForThreat().ok, false);
  assert.equal(manager.recoverFromThreat().ok, false);
  assert.equal(manager.getSnapshot().state, 'paused');
  assert.equal(manager.getSnapshot().pauseReason, 'owner');

  manager.resume();
  manager.interruptForThreat();
  manager.pause();

  assert.equal(manager.recoverFromThreat().ok, false);
  assert.equal(manager.getSnapshot().state, 'paused');
  assert.equal(manager.getSnapshot().interruptReason, null);

  assert.equal(manager.resume().task.earned, 4);
});

test('TaskManager stop clears active, queued and interrupted state immediately', () => {
  const manager = new TaskManager();

  manager.enqueue([
    { action: 'gather', resource: 'iron', count: 10 },
    { action: 'guard' },
    { action: 'stay' }
  ]);

  const oldId = manager.getActiveTask().taskId;

  manager.interruptForThreat();

  assert.deepEqual(manager.stop(), { ok: true, stoppedCount: 3 });

  assert.deepEqual(manager.getSnapshot(), {
    state: 'idle',
    pauseReason: null,
    interruptReason: null,
    activeTask: null,
    queue: [],
    queueLength: 0,
    completedCount: 0
  });

  assert.equal(manager.resume().ok, false);
  assert.equal(manager.recoverFromThreat().ok, false);
  assert.equal(manager.recordGatherCredit(oldId).credited, false);
  assert.deepEqual(manager.stop(), { ok: true, stoppedCount: 0 });

  manager.enqueue({ action: 'follow' });

  assert.ok(manager.getActiveTask().taskId > oldId);
  assert.equal(
    manager.recordGatherCredit(manager.getActiveTask().taskId).credited,
    false
  );
});

test('GatherSkill completes scan → explore → approach → settlement → vein continuation → return', () => {
  const world = flatWorld();
  const manager = new TaskManager();
  const perception = new WorldPerception({ now: () => 0 });
  const skill = new GatherSkill({ perception });

  manager.enqueue({ action: 'gather', resource: 'stone', count: 2 });

  const originalTask = manager.getActiveTask();
  const phases = new Set();
  const harvests = [];
  const progress = [];
  const messages = [];
  const completions = [];
  let revealed = false;
  let pendingRequest = null;

  const env = gatherEnv(world, {
    onMove(next) {
      env.feiyuPos = { ...next };

      if (!revealed && skill.getStatus().exploring) {
        // Simulate terrain becoming loaded during exploration.
        revealed = true;
        world.setBlock(12, 5, 0, 3);
        world.setBlock(13, 5, 0, 3);
      }
    },

    canHarvest(x, y, z, blockId, resource) {
      assert.equal(world.getBlockId(x, y, z), blockId);
      assert.equal(resource, 'stone');

      const { x: fx, y: fy, z: fz } = env.feiyuPos;

      assert.ok(Math.hypot(x - fx, y - fy, z - fz) <= HARVEST_REACH);

      return { ok: true };
    },

    onHarvest(cell, task, requestId) {
      assert.equal(pendingRequest, null);
      assert.equal(task.taskId, originalTask.taskId);
      assert.ok(requestId);

      pendingRequest = { cell, task, requestId };
      harvests.push(cell.x);
    },

    onProgress(info) {
      progress.push(info);
    },

    onSay(text) {
      messages.push(text);
    },

    onComplete(task, status) {
      completions.push({ task, status });
      manager.advance();
    }
  });

  skill.startTask(originalTask, ORIGIN);

  for (let tick = 0; tick < 150 && skill.getStatus().active; tick++) {
    const result = skill.step(0.1, env);
    phases.add(result.state);

    if (result.state === 'returning') {
      assert.equal(result.directive.type, 'follow');
      assert.deepEqual(result.directive.targetPos, ORIGIN);
    }

    if (!pendingRequest) continue;

    const { cell, task, requestId } = pendingRequest;
    const requestCount = harvests.length;

    assert.equal(skill.getStatus().pendingHarvest, true);

    // A second tick cannot issue a concurrent request.
    const locked = skill.step(1, env);

    assert.equal(locked.pendingHarvest, true);
    assert.equal(harvests.length, requestCount);

    assert.equal(
      skill.confirmHarvest(task.taskId + 999, {
        requestId, ok: true, earned: 99
      }),
      false
    );

    assert.equal(skill.getStatus().pendingHarvest, true);

    world.setBlock(cell.x, cell.y, cell.z, 0);

    const credit = manager.recordGatherCredit(task.taskId);

    assert.equal(
      skill.confirmHarvest(task.taskId, {
        requestId,
        ok: true,
        resource: 'stone',
        earned: credit.earned,
        completed: credit.completed
      }),
      true
    );

    pendingRequest = null;

    assert.equal(skill.getStatus().pendingHarvest, false);
    assert.equal(skill.getStatus().targetCell, null);

    if (credit.earned === 1) {
      // This new isolated stone is closer, but the second stone is
      // adjacent to the confirmed first block and should win.
      world.setBlock(4, 5, 0, 3);
    }
  }

  assert.equal(revealed, true);

  for (const phase of [
    'exploring', 'approaching', 'harvesting', 'returning', 'completed'
  ]) {
    assert.ok(phases.has(phase), `missing phase: ${phase}`);
  }

  assert.deepEqual(harvests, [12, 13]);
  assert.deepEqual(progress.map(info => info.earned), [1, 2]);
  assert.deepEqual(progress.map(info => info.completed), [false, true]);

  assert.deepEqual(messages, ['主人！2 个石头都搞定啦！']);
  assert.equal(completions.length, 1);
  assert.equal(completions[0].status, 'completed');
  assert.equal(completions[0].task.earned, 2);

  assert.equal(skill.getStatus().active, false);
  assert.equal(skill.getStatus().phase, 'completed');
  assert.equal(skill.getStatus().earned, 2);
  assert.equal(originalTask.earned, 0);
  assert.equal(manager.getSnapshot().completedCount, 1);
  assert.equal(manager.getSnapshot().state, 'idle');

  skill.step(1, env);

  assert.equal(messages.length, 1);
  assert.equal(completions.length, 1);
});

test('GatherSkill waits for the configured interval and supports synchronous offline confirmation', () => {
  const world = flatWorld();
  world.setBlock(2, 5, 0, 6);

  const skill = new GatherSkill();
  const task = gatherTask('tree', 1, 17);
  let requests = 0;

  const env = gatherEnv(world, {
    onHarvest(cell, current, requestId) {
      requests++;

      assert.equal(skill.getStatus().pendingHarvest, true);
      assert.equal(current.earned, 0);

      world.setBlock(cell.x, cell.y, cell.z, 0);

      assert.equal(
        skill.confirmHarvest(current.taskId, {
          requestId,
          ok: true,
          resource: 'tree',
          earned: 1,
          completed: true
        }),
        true
      );
    }
  });

  skill.startTask(task, ORIGIN);

  skill.step(0.2, env);
  skill.step(0.14, env);

  assert.equal(requests, 0);
  assert.equal(skill.getStatus().earned, 0);

  skill.step(0.02, env);

  assert.equal(requests, 1);
  assert.equal(skill.getStatus().pendingHarvest, false);
  assert.equal(skill.getStatus().earned, 1);
  assert.equal(skill.step(0.1, env).status, 'completed');
});

test('GatherSkill serializes requests, ignores stale confirmations and blacklists failed targets', () => {
  let now = 0;
  const perception = new WorldPerception({ now: () => now });
  const world = flatWorld();

  world.setBlock(2, 5, 0, 6);
  world.setBlock(3, 5, 0, 6);
  world.setBlock(4, 5, 0, 6);

  const skill = new GatherSkill({
    perception,
    harvestIntervalSec: 0
  });

  const requests = [];

  const env = gatherEnv(world, {
    onHarvest(cell, task, requestId) {
      requests.push({ ...cell, requestId });
    }
  });

  skill.startTask(gatherTask('tree', 3, 8), ORIGIN);

  skill.step(0, env);
  skill.step(1, env);
  skill.step(1, env);

  assert.deepEqual(requests.map(cell => cell.x), [2]);
  assert.equal(skill.getStatus().pendingHarvest, true);

  assert.equal(skill.confirmHarvest(999, {
    requestId: requests[0].requestId, ok: true
  }), false);
  assert.equal(skill.getStatus().pendingHarvest, true);

  skill.confirmHarvest(8, {
    requestId: requests[0].requestId, ok: false, reason: 'cooldown'
  });

  assert.equal(skill.getStatus().pendingHarvest, false);
  assert.equal(skill.getStatus().lastReason, 'cooldown');
  assert.equal(perception.isCoolingDown(pos(2)), false);

  skill.step(0, env);

  assert.deepEqual(requests.map(cell => cell.x), [2, 2]);
  assert.notEqual(requests[0].requestId, requests[1].requestId);

  // Even a retry of the identical cell belongs to a different dispatch.
  assert.equal(skill.confirmHarvest(8, {
    requestId: requests[0].requestId, ok: true, earned: 3
  }), false);
  assert.equal(skill.getStatus().pendingHarvest, true);
  assert.equal(skill.getStatus().earned, 0);

  skill.confirmHarvest(8, {
    requestId: requests[1].requestId, ok: false, reason: 'player_edit'
  });

  assert.equal(perception.isCoolingDown(pos(2)), true);
  assert.equal(skill.getStatus().targetCell, null);
  assert.equal(skill.getStatus().earned, 0);

  assert.equal(skill.confirmHarvest(8, {
    requestId: requests[1].requestId, ok: true, earned: 100
  }), false);

  skill.step(0, env);

  assert.deepEqual(requests.map(cell => cell.x), [2, 2, 3]);

  skill.confirmHarvest(8, {
    requestId: requests[2].requestId, ok: false, reason: 'unreachable'
  });

  assert.equal(perception.isCoolingDown(pos(3)), true);

  skill.step(0, env);

  assert.deepEqual(requests.map(cell => cell.x), [2, 2, 3, 4]);

  skill.confirmHarvest(8, {
    requestId: requests[3].requestId,
    ok: true,
    resource: 'iron',
    earned: 3,
    completed: true
  });

  assert.equal(skill.getStatus().earned, 0);
  assert.equal(skill.getStatus().lastReason, 'resource_mismatch');
  assert.equal(perception.isCoolingDown(pos(4)), true);

  now += 30000;

  assert.equal(perception.isCoolingDown(pos(2)), false);
  assert.equal(perception.isCoolingDown(pos(3)), false);
  assert.equal(perception.isCoolingDown(pos(4)), false);

  skill.step(0, env);

  assert.equal(requests.at(-1).x, 2);
});

test('GatherSkill rejects missing and stale same-task request IDs without touching settlement', () => {
  const world = flatWorld();
  const skill = new GatherSkill({ harvestIntervalSec: 0 });
  const requests = [];
  const progress = [];

  world.setBlock(2, 5, 0, 3);
  world.setBlock(3, 5, 0, 3);

  const env = gatherEnv(world, {
    onHarvest(cell, task, requestId) {
      requests.push({ cell, task, requestId });
    },
    onProgress(info) {
      progress.push(info);
    }
  });

  skill.startTask(gatherTask('stone', 2, 71), ORIGIN);

  const first = skill.step(0, env);

  assert.equal(first.directive.requestId, requests[0].requestId);
  assert.match(requests[0].requestId, /^hg_\d+$/);

  world.setBlock(2, 5, 0, 0);

  assert.equal(skill.confirmHarvest(71, {
    requestId: requests[0].requestId,
    ok: true,
    earned: 1
  }), true);

  skill.step(0, env);

  assert.equal(requests.length, 2);
  assert.ok(
    Number(requests[1].requestId.slice(3)) >
    Number(requests[0].requestId.slice(3))
  );

  const pending = skill.pending;
  const anchor = { ...skill.veinAnchor };
  const before = skill.getStatus();

  for (const result of [
    { ok: true, earned: 2 },
    { requestId: null, ok: true, completed: true },
    { requestId: requests[0].requestId, ok: true, earned: 2 },
    { requestId: 'unknown', ok: false, reason: 'player_edit' }
  ]) {
    assert.equal(skill.confirmHarvest(71, result), false);
    assert.equal(skill.pending, pending);
    assert.deepEqual(skill.veinAnchor, anchor);
    assert.deepEqual(skill.getStatus(), before);
    assert.equal(progress.length, 1);
  }

  assert.equal(skill.confirmHarvest(71, {
    requestId: requests[1].requestId,
    ok: true,
    earned: 2
  }), true);

  assert.equal(skill.getStatus().earned, 2);
  assert.equal(skill.veinAnchor.x, 3);
  assert.equal(progress.length, 2);
});

test('GatherSkill times out lost confirmations and ignores their late settlement', () => {
  let now = 0;
  const perception = new WorldPerception({ now: () => now });
  const skill = new GatherSkill({
    perception,
    harvestIntervalSec: 0,
    pendingTimeoutSec: 1
  });

  const world = flatWorld();
  world.setBlock(2, 5, 0, 6);
  world.setBlock(3, 5, 0, 6);

  const requests = [];
  const messages = [];
  const progress = [];

  const env = gatherEnv(world, {
    onHarvest(cell, task, requestId) {
      requests.push({ cell, task, requestId });
    },
    onSay(text) {
      messages.push(text);
    },
    onProgress(info) {
      progress.push(info);
    }
  });

  skill.startTask(gatherTask('tree', 2, 72), ORIGIN);
  skill.step(0, env);

  assert.equal(skill.step(0.5, env).pendingHarvest, true);
  assert.equal(requests.length, 1);

  const timeout = skill.step(0.6, env);

  assert.equal(timeout.reason, 'confirmation_timeout');
  assert.equal(skill.getStatus().lastReason, 'confirmation_timeout');
  assert.equal(skill.getStatus().pendingHarvest, false);
  assert.equal(skill.getStatus().targetCell, null);
  assert.equal(skill.getStatus().earned, 0);
  assert.equal(skill.veinAnchor, null);
  assert.equal(perception.isCoolingDown(pos(2)), true);
  assert.equal(perception.failedCells.get(cellKey(2, 5, 0)).reason, 'timeout');
  assert.equal(messages.length, 1);
  assert.match(messages[0], /确认/);
  assert.deepEqual(progress, []);

  skill.step(0, env);

  assert.deepEqual(requests.map(request => request.cell.x), [2, 3]);
  assert.notEqual(requests[0].requestId, requests[1].requestId);

  assert.equal(skill.confirmHarvest(72, {
    requestId: requests[0].requestId,
    ok: true,
    earned: 2,
    completed: true
  }), false);

  assert.equal(skill.getStatus().pendingHarvest, true);
  assert.equal(skill.getStatus().earned, 0);

  assert.equal(skill.confirmHarvest(72, {
    requestId: requests[1].requestId,
    ok: true,
    earned: 1
  }), true);

  assert.equal(skill.getStatus().earned, 1);
  assert.equal(skill.veinAnchor.x, 3);
  assert.equal(progress.length, 1);

  now += 30000;
  assert.equal(perception.isCoolingDown(pos(2)), false);
});

test('GatherSkill default settlement deadline also advances during a threat', () => {
  const world = flatWorld();
  world.setBlock(2, 5, 0, 6);

  const skill = new GatherSkill({ harvestIntervalSec: 0 });
  const env = gatherEnv(world);

  skill.startTask(gatherTask(), ORIGIN);
  skill.step(0, env);

  env.mobs = [{ ...pos(2), hostile: true }];

  assert.equal(skill.step(9, env).state, 'threat');
  assert.equal(skill.getStatus().pendingHarvest, true);

  assert.equal(skill.step(1.1, env).state, 'threat');
  assert.equal(skill.getStatus().pendingHarvest, false);
  assert.equal(skill.getStatus().lastReason, 'confirmation_timeout');
  assert.equal(skill.getStatus().earned, 0);
  assert.equal(skill.perception.isCoolingDown(pos(2)), true);
});

test('GatherSkill revalidates protection, exposure and authoritative vetoes before harvesting', () => {
  const world = flatWorld();
  const perception = new WorldPerception({ now: () => 0 });

  for (const x of [2, 3, 4, 5]) {
    world.setBlock(x, 5, 0, 6);
  }

  const skill = new GatherSkill({ perception });
  const requests = [];
  let edited = false;

  const env = gatherEnv(world, {
    hasPlayerEdit: x => edited && x === 2,
    onHarvest(cell) {
      requests.push(cell);
    }
  });

  skill.startTask(gatherTask(), ORIGIN);

  skill.step(0.1, env);

  assert.equal(skill.getStatus().targetCell.x, 2);

  edited = true;

  const edit = skill.step(1, env);

  assert.equal(edit.reason, 'player_edit');
  assert.equal(perception.isCoolingDown(pos(2)), true);
  assert.equal(requests.length, 0);

  skill.step(0.1, env);

  assert.equal(skill.getStatus().targetCell.x, 3);

  // Close the remaining exposed faces after target selection.
  world.setBlock(3, 6, 0, 1);
  world.setBlock(3, 5, 1, 1);
  world.setBlock(3, 5, -1, 1);

  const enclosed = skill.step(1, env);

  assert.equal(enclosed.reason, 'not_exposed');
  assert.equal(requests.length, 0);

  env.canHarvest = () => ({ ok: false, reason: 'home' });

  const veto = skill.step(1, env);

  assert.equal(veto.reason, 'home');
  assert.equal(perception.isCoolingDown(pos(4)), true);
  assert.equal(requests.length, 0);

  env.canHarvest = () => true;

  skill.step(1, env);

  assert.equal(requests.length, 1);
  assert.equal(requests[0].x, 5);
});

test('GatherSkill detects changed blocks and supporting players during approach', () => {
  const world = flatWorld();
  const perception = new WorldPerception({ now: () => 0 });
  const skill = new GatherSkill({ perception });

  world.setBlock(8, 5, 0, 4);
  world.setBlock(10, 5, 0, 4);

  const env = gatherEnv(world);

  skill.startTask(gatherTask('coal'), ORIGIN);

  assert.equal(skill.step(0.1, env).state, 'approaching');
  assert.equal(skill.getStatus().targetCell.x, 8);

  world.setBlock(8, 5, 0, 0);

  assert.equal(skill.step(0.1, env).reason, 'changed');
  assert.equal(perception.isCoolingDown(pos(8)), true);

  skill.step(0.1, env);

  assert.equal(skill.getStatus().targetCell.x, 10);

  env.players = [pos(10, 6)];

  assert.equal(skill.step(0.1, env).reason, 'supporting_player');
  assert.equal(perception.isCoolingDown(pos(10)), true);
});

test('GatherSkill blacklists unreachable targets instead of moving through unloaded terrain', () => {
  const perception = new WorldPerception({ now: () => 0 });
  const skill = new GatherSkill({ perception });

  const env = gatherEnv({
    getBlockId(x, y, z) {
      if (x === 9 && y === 5 && z === 0) return 5;
      return y >= 5 ? 0 : null;
    }
  });

  skill.startTask(gatherTask('iron'), ORIGIN);

  const result = skill.step(1, env);

  assert.equal(result.reason, 'unreachable');
  assert.equal(perception.isCoolingDown(pos(9)), true);
  assert.equal(skill.getStatus().targetCell, null);
  assert.equal(skill.getStatus().pendingHarvest, false);
});

test('GatherSkill detects movement stalls and chooses the next candidate', () => {
  const world = flatWorld();
  const perception = new WorldPerception({ now: () => 0 });

  world.setBlock(8, 5, 0, 3);
  world.setBlock(10, 5, 0, 3);

  const skill = new GatherSkill({
    perception,
    maxConsecutiveFailures: 2
  });

  let moves = 0;

  const env = gatherEnv(world, {
    onMove() {
      // The movement executor is blocked; actual position never changes.
      moves++;
    }
  });

  skill.startTask(gatherTask('stone'), ORIGIN);

  assert.equal(skill.step(0.1, env).state, 'approaching');
  assert.equal(skill.step(0.1, env).state, 'approaching');

  const stalled = skill.step(0.1, env);

  assert.equal(stalled.reason, 'stalled');
  assert.equal(moves, 2);
  assert.equal(perception.isCoolingDown(pos(8)), true);

  skill.step(0.1, env);

  assert.equal(skill.getStatus().targetCell.x, 10);
  assert.equal(skill.getStatus().phase, 'approaching');
});

test('GatherSkill retries budget-truncated navigation on non-scan approach ticks', () => {
  const world = flatWorld();
  const skill = new GatherSkill();
  const normalBudget = skill.maxChecks;
  let reads = 0;

  world.setBlock(8, 5, 0, 6);

  const env = gatherEnv(world, {
    getBlockId(x, y, z) {
      reads++;
      return world.getBlockId(x, y, z);
    }
  });

  skill.startTask(gatherTask(), ORIGIN);

  const first = skill.step(0.1, env);

  assert.equal(first.state, 'approaching');
  assert.equal(first.directive.type, 'move');
  assert.equal(skill.getStatus().targetCell.x, 8);

  // Leave only the last exposure face open. Validation can consume
  // all six reads before navigation has inspected a single voxel.
  world.setBlock(8, 6, 0, 1);
  world.setBlock(9, 5, 0, 1);
  world.setBlock(7, 5, 0, 1);
  world.setBlock(8, 5, 1, 1);
  skill.maxChecks = 6;

  for (let tick = 0; tick < 6; tick++) {
    reads = 0;
    const retry = skill.step(0.1, env);

    assert.ok(reads <= skill.maxChecks);
    assert.equal(retry.state, 'approaching');
    assert.equal(retry.directive, undefined);
    assert.equal(skill.getStatus().targetCell.x, 8);
    assert.equal(skill.perception.isCoolingDown(pos(8)), false);
    assert.equal(skill.getStatus().lastReason, null);
  }

  skill.maxChecks = normalBudget;

  const resumed = skill.step(0.1, env);

  assert.equal(resumed.state, 'approaching');
  assert.equal(resumed.directive.type, 'move');
  assert.equal(skill.perception.isCoolingDown(pos(8)), false);
});

test('GatherSkill retains the best stationary scan candidate across pages and revalidates it', () => {
  for (const invalidate of [false, true]) {
    const world = flatWorld();
    const skill = new GatherSkill({
      maxChecks: 512,
      harvestIntervalSec: 0
    });

    const requests = [];

    world.setBlock(1, 5, 0, 3);
    world.setBlock(4, 5, 0, 3);

    const env = gatherEnv(world, {
      onHarvest(cell) {
        requests.push(cell.x);
      }
    });

    skill.startTask(gatherTask('stone'), ORIGIN);
    skill.veinAnchor = pos(5);

    // The isolated stone is on page one; the continuation is on page
    // two, followed by many empty pages in the same stationary radius.
    assert.equal(skill.step(0, env).state, 'scanning');
    assert.equal(skill.bestScanCandidate.x, 1);
    assert.ok(skill.scanCursor);
    assert.equal(skill.getStatus().targetCell, null);
    assert.deepEqual(requests, []);

    assert.equal(skill.step(0, env).state, 'scanning');
    assert.equal(skill.bestScanCandidate.x, 4);
    assert.ok(skill.bestScanCandidate.score < 0);
    assert.equal(skill.getStatus().targetCell, null);
    assert.deepEqual(requests, []);

    if (invalidate) world.setBlock(4, 5, 0, 0);

    let result;

    for (let tick = 0; tick < 100; tick++) {
      result = skill.step(0, env);
      if (result.directive || result.reason) break;
      assert.equal(result.state, 'scanning');
      assert.deepEqual(requests, []);
    }

    assert.equal(skill.scanCursor, null);
    assert.equal(skill.bestScanCandidate, null);

    if (invalidate) {
      assert.equal(result.reason, 'changed');
      assert.equal(skill.getStatus().targetCell, null);
      assert.equal(skill.getStatus().pendingHarvest, false);
      assert.deepEqual(requests, []);
    } else {
      assert.equal(result.directive.type, 'harvest');
      assert.equal(result.directive.cell.x, 4);
      assert.deepEqual(requests, [4]);
    }
  }
});

test('GatherSkill bounds stationary terrain reads and resumes until the outer disk is checked', () => {
  const maxChecks = 10000;
  const skill = new GatherSkill({ maxChecks });
  let reads = 0;
  let reachedOuterEdge = false;
  let moves = 0;
  let scanningTicks = 0;

  const env = gatherEnv({
    getBlockId(x, y, z) {
      reads++;
      if (x === 96 && y === 5 && z === 0) reachedOuterEdge = true;
      return 0;
    }
  }, {
    onMove() {
      assert.equal(reachedOuterEdge, true);
      moves++;
    },
    onComplete() {
      assert.fail('a truncated initial scan must not report exhaustion');
    }
  });

  skill.startTask(gatherTask(), ORIGIN);

  for (let tick = 0; tick < 100 && moves === 0; tick++) {
    reads = 0;
    const result = skill.step(0.1, env);

    assert.ok(reads <= maxChecks, `terrain reads: ${reads}`);
    assert.equal(skill.getStatus().active, true);

    if (result.state === 'scanning') {
      scanningTicks++;
      assert.ok(skill.scanCursor);
      assert.equal(moves, 0);
    }
  }

  assert.ok(scanningTicks > 1);
  assert.equal(reachedOuterEdge, true);
  assert.equal(moves, 1);
  assert.equal(skill.scanCursor, null);
});

test('GatherSkill checks entire fallback exploration segments while permitting outward escape', () => {
  for (const [remembered, live, blocked] of [
    [pos(8), [], true],
    [pos(1), [], true],
    [pos(-1), [pos(8)], true],
    [pos(-1), [], false]
  ]) {
    const perception = new WorldPerception({
      now: () => 0,
      dangerRadius: 7
    });

    perception.markDanger(remembered);

    const skill = new GatherSkill({ perception });
    const moves = [];

    // No standable floor forces the direct 16-block fallback.
    const env = gatherEnv({
      getBlockId: () => 0
    }, {
      dangers: live.values(),
      onMove(next) {
        moves.push(next);
      }
    });

    skill.startTask(gatherTask(), ORIGIN);
    skill.exploreAnchors = [{ x: 16, z: 0 }];

    assert.equal(perception.isNearDanger(pos(16), live), false);

    const result = skill.step(0.1, env);

    assert.equal(result.state, 'exploring');
    assert.equal(skill.exploreCursor, blocked ? 1 : 0);

    if (blocked) {
      assert.equal(result.reason, 'danger');
      assert.equal(result.directive, undefined);
      assert.deepEqual(moves, []);
    } else {
      assert.equal(result.directive.type, 'move');
      assert.deepEqual(moves, [pos(16)]);
    }
  }
});

test('GatherSkill skips remembered and live dangerous exploration anchors', () => {
  const perception = new WorldPerception({
    now: () => 0,
    dangerRadius: 1
  });

  perception.markDanger(pos(16));

  const skill = new GatherSkill({ perception });
  const moves = [];
  const env = gatherEnv({
    getBlockId: () => 0
  }, {
    dangers: [pos(11, 5, 11)].values(),
    onMove(next) {
      moves.push(next);
    }
  });

  skill.startTask(gatherTask(), ORIGIN);

  for (let tick = 0; tick < 40 && moves.length === 0; tick++) {
    skill.step(0.1, env);
  }

  assert.deepEqual(moves, [pos(0, 5, 16)]);
  assert.equal(skill.exploreCursor, 2);
});

test('GatherSkill rejects dangerous approach steps but can move outward from danger', () => {
  for (const remembered of [true, false]) {
    const world = flatWorld();
    world.setBlock(10, 5, 0, 6);

    const perception = new WorldPerception({
      now: () => 0,
      dangerRadius: 0.25
    });

    const skill = new GatherSkill({ perception });
    const moves = [];
    const env = gatherEnv(world, {
      onMove(next) {
        moves.push(next);
      }
    });

    skill.startTask(gatherTask(), ORIGIN);

    assert.equal(skill.step(0.1, env).state, 'approaching');
    assert.equal(moves.length, 1);

    const blockedStep = moves[0];

    if (remembered) {
      perception.markDanger(blockedStep);
    } else {
      env.dangers = [blockedStep].values();
    }

    const blocked = skill.step(0.1, env);

    assert.equal(blocked.reason, 'danger');
    assert.equal(moves.length, 1);
    assert.equal(skill.getStatus().targetCell, null);
  }

  const world = flatWorld();
  world.setBlock(10, 5, 0, 6);

  const perception = new WorldPerception({
    now: () => 0,
    dangerRadius: 4
  });

  perception.markDanger(pos(-1));

  const skill = new GatherSkill({ perception });
  const env = gatherEnv(world);

  skill.startTask(gatherTask(), ORIGIN);

  const outward = skill.step(0.1, env);

  assert.equal(outward.state, 'approaching');
  assert.equal(perception.isNearDanger(ORIGIN), true);
  assert.ok(outward.directive.targetPos.x > 0);
});

test('GatherSkill skips an exploration route whose first waypoint enters danger', () => {
  const world = flatWorld();
  const perception = new WorldPerception({
    now: () => 0,
    dangerRadius: 0.25
  });

  const skill = new GatherSkill({ perception });
  const moves = [];
  const env = gatherEnv(world, {
    onMove(next) {
      moves.push(next);
    }
  });

  skill.startTask(gatherTask(), ORIGIN);

  for (let tick = 0; tick < 40 && moves.length === 0; tick++) {
    skill.step(0.1, env);
  }

  assert.equal(moves.length, 1);

  const blockedStep = moves[0];
  const oldCursor = skill.exploreCursor;

  perception.markDanger(blockedStep);

  const blocked = skill.step(0.1, env);

  assert.equal(blocked.reason, 'danger');
  assert.equal(moves.length, 1);
  assert.ok(skill.exploreCursor > oldCursor);
});

test('GatherSkill detects only living hostile threats and emits battle or retreat directives', () => {
  const world = flatWorld();
  world.setBlock(2, 5, 0, 6);

  const perception = new WorldPerception({ now: () => 0 });
  const skill = new GatherSkill({ perception });
  const requests = [];

  const dead = { ...pos(1), hostile: true, hp: 0 };
  const friendly = { ...pos(1), hostile: false, hp: 10 };
  const far = { ...pos(8), hostile: true, hp: 10 };
  const hostile = { ...pos(7), hostile: true, hp: 10 };
  const nearest = { ...pos(3), isHostile: true, hp: 5 };

  const env = gatherEnv(world, {
    mode: 'battle',
    mobs: [dead, friendly, far, hostile, nearest],
    onHarvest(cell) {
      requests.push(cell);
    }
  });

  skill.startTask(gatherTask(), ORIGIN);

  const battle = skill.step(1, env);

  assert.equal(battle.state, 'threat');
  assert.equal(battle.mob, nearest);
  assert.equal(battle.directive.type, 'attack');
  assert.equal(battle.directive.mob, nearest);
  assert.equal(perception.isNearDanger(pos(3)), true);
  assert.equal(requests.length, 0);

  env.mode = 'defense';
  env.mobs = [hostile];

  const retreat = skill.step(1, env);

  assert.equal(retreat.state, 'threat');
  assert.equal(retreat.mob, hostile);
  assert.equal(retreat.directive.type, 'follow');
  assert.deepEqual(retreat.directive.targetPos, ORIGIN);

  env.mode = 'peaceful';
  env.mobs = [dead, friendly, far];

  let cleared = skill.step(1, env);

  assert.notEqual(cleared.state, 'threat');

  // Finishing the stationary scan can now take several bounded ticks.
  for (let tick = 0; tick < 40 && cleared.state === 'scanning'; tick++) {
    cleared = skill.step(0.1, env);
    assert.equal(requests.length, 0);
  }

  // The monster has gone, but its recent danger zone still protects
  // the nearby resource from an immediate return.
  assert.equal(requests.length, 0);
  assert.equal(skill.getStatus().exploring, true);
});

test('GatherSkill preserves the pending settlement lock across threat interruption', () => {
  const world = flatWorld();
  world.setBlock(2, 5, 0, 6);

  const skill = new GatherSkill({ harvestIntervalSec: 0 });
  let requests = 0;
  let requestId;

  const env = gatherEnv(world, {
    onHarvest(cell, task, id) {
      requestId = id;
      requests++;
    }
  });

  skill.startTask(gatherTask('tree', 1, 42), ORIGIN);
  skill.step(0, env);

  assert.equal(requests, 1);
  assert.equal(skill.getStatus().pendingHarvest, true);

  env.mobs = [{ ...pos(2), hostile: true, hp: 10 }];

  assert.equal(skill.step(1, env).state, 'threat');
  assert.equal(skill.getStatus().pendingHarvest, true);

  assert.equal(
    skill.confirmHarvest(42, {
      requestId, ok: true, earned: 1, completed: true
    }),
    true
  );

  assert.equal(skill.getStatus().earned, 1);

  env.mobs = [];

  assert.equal(skill.step(1, env).status, 'completed');
  assert.equal(requests, 1);
});

test('GatherSkill final budgeted scan discovers newly revealed resources between outer anchors', () => {
  const world = flatWorld();
  const perception = new WorldPerception({ now: () => 0 });
  const maxChecks = 25000;
  const skill = new GatherSkill({ perception, maxChecks });

  // Exercise the outer-ring coverage gap without traversing every inner
  // anchor. The resource is farther than 24 blocks from this waypoint.
  perception.buildExploreAnchors = () => [{ x: 96, z: 0 }];

  let revealed = false;
  let reads = 0;
  let finalScanTicks = 0;
  let found = false;
  let completions = 0;

  const env = gatherEnv({
    getBlockId(x, y, z) {
      reads++;
      return revealed ? world.getBlockId(x, y, z) : 0;
    }
  }, {
    onMove(next) {
      env.feiyuPos = { ...next };

      if (!revealed) {
        assert.deepEqual(next, pos(96));
        revealed = true;
        world.setBlock(88, 5, 36, 6);
      }
    },
    onComplete() {
      completions++;
    }
  });

  skill.startTask(gatherTask('tree', 1, 81), ORIGIN);

  for (let tick = 0; tick < 100 && !found; tick++) {
    reads = 0;
    const result = skill.step(0.1, env);

    assert.ok(reads <= maxChecks, `terrain reads: ${reads}`);
    assert.notEqual(result.status, 'exhausted');

    if (revealed && skill.exploreCursor === 1 && result.state === 'scanning') {
      finalScanTicks++;
    }

    const target = skill.getStatus().targetCell;

    if (target) {
      assert.deepEqual(
        { x: target.x, y: target.y, z: target.z },
        pos(88, 5, 36)
      );
      found = true;
    }
  }

  assert.equal(revealed, true);
  assert.ok(finalScanTicks > 1);
  assert.equal(found, true);
  assert.equal(completions, 0);
  assert.equal(skill.getStatus().active, true);
});

test('GatherSkill exhausts the 96-block spiral and reports exact partial progress once', () => {
  const perception = new WorldPerception({ now: () => 0 });
  const skill = new GatherSkill({ perception });
  const visited = [];
  const messages = [];
  const completions = [];

  // No standable loaded path: the movement adapter accepts the fallback
  // waypoint directly, allowing every exploration anchor to be exercised.
  const env = gatherEnv({
    getBlockId: () => 0
  }, {
    onMove(next) {
      visited.push({ ...next });
      env.feiyuPos = { ...next };
    },

    onSay(text) {
      messages.push(text);
    },

    onComplete(task, status) {
      completions.push({ task, status });
    },

    onHarvest() {
      assert.fail('an empty world must never produce a harvest request');
    }
  });

  skill.startTask(gatherTask('iron', 10, 9, 3), ORIGIN);

  const anchors = perception.buildExploreAnchors(ORIGIN);
  let terminal;

  let scanningTicks = 0;

  for (let i = 0; i < 250; i++) {
    const result = skill.step(0.1, env);

    if (!skill.getStatus().active) {
      terminal = result;
      break;
    }

    if (result.state === 'scanning') {
      scanningTicks++;
      assert.equal(result.directive, undefined);
      continue;
    }

    assert.equal(result.state, 'exploring');
    assert.equal(result.directive.type, 'move');
    assert.equal(skill.getStatus().exploring, true);
  }

  assert.ok(scanningTicks > 1);
  assert.ok(terminal, 'the bounded initial, local and final scans must finish');
  assert.equal(terminal.status, 'exhausted');
  assert.equal(terminal.task.earned, 3);

  assert.deepEqual(
    visited.map(({ x, z }) => ({ x, z })),
    anchors
  );

  assert.ok(
    visited.every(point =>
      Math.hypot(point.x - ORIGIN.x, point.z - ORIGIN.z) <= 96
    )
  );

  assert.ok(
    visited.some(point =>
      Math.hypot(point.x - ORIGIN.x, point.z - ORIGIN.z) === 96
    )
  );

  assert.deepEqual(messages, [
    '附近 96 格找遍啦，已采集 3/10 个铁矿，实在找不到更多了～'
  ]);

  assert.equal(completions.length, 1);
  assert.equal(completions[0].status, 'exhausted');
  assert.equal(completions[0].task.earned, 3);
  assert.equal(completions[0].task.target, 10);

  const status = skill.getStatus();

  assert.equal(status.active, false);
  assert.equal(status.phase, 'exhausted');
  assert.equal(status.exploring, false);
  assert.equal(status.pendingHarvest, false);
  assert.equal(status.lastReason, 'exhausted');

  skill.step(1, env);

  assert.equal(messages.length, 1);
  assert.equal(completions.length, 1);
});

test('GatherSkill returns to the owner before announcing an already-settled task', () => {
  const world = flatWorld();
  const skill = new GatherSkill();
  const messages = [];

  const env = gatherEnv(world, {
    feiyuPos: pos(10),
    onMove(next) {
      env.feiyuPos = { ...next };
    },
    onSay(text) {
      messages.push(text);
    },
    onHarvest() {
      assert.fail('a fully credited task must not harvest again');
    }
  });

  skill.startTask(gatherTask('sand', 20, 31, 20), pos(10));

  const first = skill.step(0.1, env);

  assert.equal(first.state, 'returning');
  assert.equal(first.directive.type, 'follow');
  assert.deepEqual(first.directive.targetPos, ORIGIN);
  assert.deepEqual(messages, []);

  for (let i = 0; i < 20 && skill.getStatus().active; i++) {
    skill.step(0.1, env);
  }

  assert.equal(skill.getStatus().phase, 'completed');
  assert.deepEqual(messages, ['主人！20 个沙子都搞定啦！']);
});

test('GatherSkill discards blocked return breadcrumbs and completes with settled credits', () => {
  const skill = new GatherSkill({ maxConsecutiveFailures: 2 });
  const messages = [];
  const completions = [];
  const moves = [];

  // Only the breadcrumb has a standable floor. There is no direct path
  // from the current position, and the adapter cannot move Feiyu.
  const env = gatherEnv({
    getBlockId(x, y, z) {
      return x === 6 && y === 4 && z === 0 ? 1 : 0;
    }
  }, {
    feiyuPos: pos(10),
    onMove(next) {
      moves.push(next);
    },
    onSay(text) {
      messages.push(text);
    },
    onComplete(task, status) {
      completions.push({ task, status });
    },
    onHarvest() {
      assert.fail('a blocked return must not dispatch another harvest');
    }
  });

  skill.startTask(gatherTask('sand', 20, 91, 20), pos(10));
  skill.breadcrumbs.push(pos(6));

  let terminal;

  for (let tick = 0; tick < 15; tick++) {
    const result = skill.step(0.5, env);

    if (!skill.getStatus().active) {
      terminal = result;
      break;
    }

    assert.equal(result.state, 'returning');
    assert.equal(skill.getStatus().earned, 20);
  }

  assert.ok(terminal, 'a stalled return must have a bounded deadline');
  assert.equal(terminal.status, 'completed');
  assert.equal(terminal.task.earned, 20);
  assert.equal(skill.getStatus().lastReason, 'return_blocked');
  assert.equal(skill.getStatus().active, false);
  assert.equal(skill.breadcrumbs.length, 0);
  assert.ok(moves.length > 0);
  assert.deepEqual(messages, [
    '主人！20 个沙子采齐啦，我这边有点绕不过去，你来看看～'
  ]);
  assert.equal(completions.length, 1);
  assert.equal(completions[0].status, 'completed');
  assert.equal(completions[0].task.earned, 20);

  skill.step(10, env);

  assert.equal(messages.length, 1);
  assert.equal(completions.length, 1);
});

test('GatherSkill rebases return progress when the owner moves away', () => {
  const skill = new GatherSkill();
  const messages = [];
  const env = gatherEnv(flatWorld(), {
    ownerPos: pos(4),
    onSay(text) {
      messages.push(text);
    }
  });

  skill.startTask(gatherTask('tree', 3, 93, 3), ORIGIN);

  // Establish a best distance of four, then nearly expire the watchdog.
  assert.equal(skill.step(0.1, env).state, 'returning');
  assert.equal(skill.step(4, env).state, 'returning');

  // Mutate the existing position object to exercise snapshot isolation.
  env.ownerPos.x = 20;

  const displaced = skill.step(1, env);

  assert.equal(displaced.state, 'returning');
  assert.deepEqual(displaced.directive.targetPos, pos(20));

  // Closing from 20 to 10 over five seconds is real progress even
  // though the original four-block distance has not been beaten.
  for (const x of [2, 4, 6, 8, 10]) {
    env.feiyuPos.x = x;
    const result = skill.step(1, env);

    assert.equal(result.state, 'returning');
    assert.equal(skill.getStatus().active, true);
    assert.equal(skill.getStatus().lastReason, null);
    assert.deepEqual(messages, []);
  }

  env.feiyuPos.x = 18;

  const terminal = skill.step(1, env);

  assert.equal(terminal.status, 'completed');
  assert.equal(skill.getStatus().lastReason, null);
  assert.deepEqual(messages, ['主人！3 个原木都搞定啦！']);
});

test('GatherSkill return progress resets the blocked-return deadline', () => {
  const skill = new GatherSkill();
  const env = gatherEnv(flatWorld(), { feiyuPos: pos(15) });

  skill.startTask(gatherTask('tree', 3, 92, 3), pos(15));

  for (const x of [15, 13, 11, 9, 7, 5]) {
    env.feiyuPos = pos(x);
    assert.equal(skill.step(2, env).state, 'returning');
    assert.equal(skill.getStatus().active, true);
  }

  env.feiyuPos = pos(2);

  const terminal = skill.step(1, env);

  assert.equal(terminal.status, 'completed');
  assert.equal(skill.getStatus().lastReason, null);
  assert.equal(terminal.task.earned, 3);
});

test('GatherSkill reset and replacement discard old targets, timers and pending confirmations', () => {
  const world = flatWorld();
  world.setBlock(2, 5, 0, 6);
  world.setBlock(3, 5, 0, 5);

  const skill = new GatherSkill();
  const requests = [];

  const env = gatherEnv(world, {
    onHarvest(cell, task, requestId) {
      requests.push({ cell, task, requestId });
    }
  });

  skill.startTask(gatherTask('tree', 3, 1), ORIGIN);
  skill.step(1, env);

  assert.equal(skill.getStatus().pendingHarvest, true);

  skill.startTask(gatherTask('iron', 5, 2, 1), ORIGIN);

  assert.deepEqual(skill.getStatus(), {
    active: true,
    phase: 'scanning',
    taskId: 2,
    resource: 'iron',
    earned: 1,
    target: 5,
    targetCell: null,
    exploring: false,
    pendingHarvest: false,
    lastReason: null
  });

  assert.equal(skill.confirmHarvest(1, {
    requestId: requests[0].requestId, ok: true, earned: 3
  }), false);

  skill.step(0.1, env);

  assert.equal(requests.length, 1);

  const status = skill.getStatus();
  status.targetCell.x = 999;

  assert.equal(skill.getStatus().targetCell.x, 3);

  skill.step(0.3, env);

  assert.equal(requests.length, 2);
  assert.equal(requests[1].task.taskId, 2);
  assert.notEqual(requests[0].requestId, requests[1].requestId);

  assert.equal(skill.confirmHarvest(2, {
    requestId: requests[0].requestId, ok: true, earned: 5
  }), false);
  assert.equal(skill.getStatus().pendingHarvest, true);

  skill.confirmHarvest(2, {
    requestId: requests[1].requestId, ok: true, resource: 'iron', earned: 0
  });

  assert.equal(skill.getStatus().earned, 1);

  skill.reset();

  assert.deepEqual(skill.getStatus(), {
    active: false,
    phase: 'idle',
    taskId: null,
    resource: null,
    earned: 0,
    target: 0,
    targetCell: null,
    exploring: false,
    pendingHarvest: false,
    lastReason: null
  });

  assert.equal(skill.confirmHarvest(2, {
    requestId: requests[1].requestId, ok: true, earned: 5
  }), false);
  assert.deepEqual(skill.step(1, env), { state: 'idle' });
});
