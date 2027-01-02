import test from 'node:test';
import assert from 'node:assert/strict';

import { terrainBlocks } from '../scripts/voxelTerrain.js';
import { parseFeiyuLocal } from '../scripts/feiyuAi/planner.js';
import { MATERIAL_BLOCK_IDS } from '../scripts/feiyuAi/blueprints.js';
import {
  findVoxelPath,
  isStandable,
  standableStart
} from '../scripts/feiyuAi/pathfinding.js';
import {
  BUILD_INTERVAL_SECONDS,
  MAX_UNDO_BATCHES,
  STUCK_TIMEOUT_SECONDS,
  FeiyuTaskExecutor
} from '../scripts/feiyuAi/executor.js';

function key(x, y, z) {
  return `${x},${y},${z}`;
}

function makeWorld() {
  const cells = new Map();
  const protectedCells = new Set();
  const unloaded = new Set();

  return {
    cells,
    protectedCells,
    unloaded,

    getTerrainBlockId(x, y, z) {
      const cell = key(x, y, z);

      if (unloaded.has(cell)) return null;
      if (cells.has(cell)) return cells.get(cell);

      return y <= 0 ? terrainBlocks.stone.id : terrainBlocks.empty.id;
    },

    setTerrainBlockId(x, y, z, blockId) {
      cells.set(key(x, y, z), blockId);
      return true;
    },

    canEditTerrain(x, y, z) {
      return !protectedCells.has(key(x, y, z));
    }
  };
}

function makeEnv(overrides = {}) {
  const world = makeWorld();

  const events = {
    placed: [],
    removed: [],
    attacks: [],
    consumed: [],
    reservations: [],
    rollbacks: [],
    teleports: [],
    speech: [],
    edits: []
  };

  const env = {
    world,
    events,
    mode: 'solo',
    friendlyFire: false,
    feiyuPos: { x: 0, y: 1, z: 0 },
    playerPos: { x: 0, y: 1, z: 0 },
    playerHeight: 0,
    playerYaw: 0,
    inventory: {
      tree: 100,
      stone: 100,
      dirt: 100,
      sand: 100
    },
    mobs: [],
    animals: [],
    players: [],

    isPlayerOverlapping() {
      return false;
    },

    isFeiyuOverlapping() {
      return false;
    },

    onPlaceBlock(x, y, z, blockId, material) {
      events.placed.push({ x, y, z, blockId, material });
      return env.world.setTerrainBlockId(x, y, z, blockId);
    },

    onRemoveBlock(x, y, z) {
      events.removed.push({ x, y, z });

      return env.world.setTerrainBlockId(
        x,
        y,
        z,
        terrainBlocks.empty.id
      );
    },

    onAttackTarget(target, damage) {
      events.attacks.push({ target, damage });
      target.hp -= damage;
    },

    onConsumeInventory(stockKey, count) {
      const charge = { key: stockKey, count };
      const inventory = env.inventory;

      // Reservations must happen before a placement callback. Keep a
      // separate record of attempts and committed inventory deductions.
      events.reservations.push(charge);

      inventory[stockKey] -= count;
      events.consumed.push(charge);

      return () => {
        const index = events.consumed.indexOf(charge);

        if (index < 0) return;

        inventory[stockKey] += count;
        events.consumed.splice(index, 1);
        events.rollbacks.push(charge);
      };
    },

    onTeleportFallback(position) {
      events.teleports.push({ ...position });
      env.feiyuPos = { ...position };
    },

    onSpeech(text) {
      events.speech.push(text);
    },

    onBlockEdit(x, y, z, blockId) {
      events.edits.push({ x, y, z, blockId });
    },

    ...overrides
  };

  return env;
}

function request(...plan) {
  return { reply: '收到！', plan, source: 'local' };
}

function build(ops, material = 'stone', anchor = 'player_front') {
  return {
    action: 'build',
    ops,
    material,
    anchor
  };
}

function voxel(x = 0, y = 0, z = 0, material) {
  const operation = { op: 'voxel', at: [x, y, z] };

  if (material) operation.material = material;

  return operation;
}

function line(from, to, material) {
  const operation = { op: 'line', from, to };

  if (material) operation.material = material;

  return operation;
}

function attack(targetId) {
  const action = { action: 'attack', targetKind: 'mob' };

  if (targetId !== undefined) action.targetId = targetId;

  return action;
}

function tick(executor, env, count = 1) {
  for (let index = 0; index < count; index++) {
    executor.update(BUILD_INTERVAL_SECONDS, env);
  }
}

function assertWalkablePath(world, from, path, maxStep = 1) {
  let previous = from;

  for (const point of path) {
    assert.ok(isStandable(world, point.x, point.y, point.z));

    const horizontal =
      Math.abs(point.x - previous.x) +
      Math.abs(point.z - previous.z);

    assert.equal(horizontal, 1);
    assert.ok(Math.abs(point.y - previous.y) <= maxStep);

    previous = point;
  }
}

test('executor constants match the timing and history budgets', () => {
  assert.equal(BUILD_INTERVAL_SECONDS, 0.14);
  assert.equal(MAX_UNDO_BATCHES, 5);
  assert.equal(STUCK_TIMEOUT_SECONDS, 3);
});

test('A* returns no waypoints when already in range', () => {
  const world = makeWorld();
  const from = { x: 0, y: 1, z: 0 };

  assert.deepEqual(findVoxelPath(world, from, from), []);

  assert.deepEqual(findVoxelPath(world, from, {
    x: 1,
    y: 1,
    z: 0
  }), []);

  assert.deepEqual(findVoxelPath(world, from, {
    x: 8,
    y: 1,
    z: 0
  }, { maxNodes: 0 }), []);
});

test('A* routes around a two-high wall with cardinal standable steps', () => {
  const world = makeWorld();
  const from = { x: 0, y: 1, z: 0 };
  const to = { x: 4, y: 1, z: 0 };

  for (let z = -2; z <= 2; z++) {
    world.setTerrainBlockId(2, 1, z, terrainBlocks.stone.id);
    world.setTerrainBlockId(2, 2, z, terrainBlocks.stone.id);
  }

  const path = findVoxelPath(world, from, to, { stopDistance: 0 });

  assert.ok(path.length > 4);
  assert.deepEqual(path.at(-1), to);
  assert.ok(path.some(point => Math.abs(point.z) >= 3));
  assert.ok(path.every(point => point.x !== 2 || Math.abs(point.z) >= 3));

  assertWalkablePath(world, from, path);
});

test('A* steps up and down one block, but maxStep zero prevents climbing', () => {
  const world = makeWorld();
  const originalGet = world.getTerrainBlockId.bind(world);

  world.getTerrainBlockId = (x, y, z) => {
    if (z !== 0 || x < 0 || x > 3) return null;
    return originalGet(x, y, z);
  };

  world.setTerrainBlockId(1, 1, 0, terrainBlocks.stone.id);

  const from = { x: 0, y: 1, z: 0 };
  const to = { x: 3, y: 1, z: 0 };

  const path = findVoxelPath(world, from, to, {
    stopDistance: 0,
    maxStep: 1
  });

  assert.deepEqual(path, [
    { x: 1, y: 2, z: 0 },
    { x: 2, y: 1, z: 0 },
    { x: 3, y: 1, z: 0 }
  ]);

  assertWalkablePath(world, from, path);

  assert.deepEqual(findVoxelPath(world, from, to, {
    stopDistance: 0,
    maxStep: 0
  }), []);
});

test('A* respects two-block head clearance and loaded terrain boundaries', () => {
  const world = makeWorld();

  assert.equal(isStandable(world, 0, 1, 0), true);

  world.setTerrainBlockId(0, 2, 0, terrainBlocks.stone.id);
  assert.equal(isStandable(world, 0, 1, 0), false);

  world.setTerrainBlockId(0, 2, 0, terrainBlocks.torch.id);
  assert.equal(isStandable(world, 0, 1, 0), true);

  world.unloaded.add(key(0, 2, 0));
  assert.equal(isStandable(world, 0, 1, 0), false);

  const unloadedWorld = {
    getTerrainBlockId(x) {
      return x % 2 === 0 ? null : undefined;
    }
  };

  assert.doesNotThrow(() => {
    assert.deepEqual(findVoxelPath(
      unloadedWorld,
      { x: 0, y: 1, z: 0 },
      { x: 10, y: 1, z: 0 }
    ), []);
  });

  assert.deepEqual(findVoxelPath(null, {}, {}), []);
});

test('A* returns a bounded partial path when the node budget is exhausted', () => {
  const world = makeWorld();
  const from = { x: 0, y: 1, z: 0 };
  const to = { x: 100, y: 1, z: 0 };

  const path = findVoxelPath(world, from, to, {
    maxNodes: 4,
    stopDistance: 0
  });

  assert.ok(path.length > 0);
  assert.ok(path.length <= 4);
  assert.ok(path.at(-1).x > 0);
  assert.ok(path.at(-1).x < to.x);

  assertWalkablePath(world, from, path);
});

test('A* avoids an unreachable goal and returns the nearest reachable cell', () => {
  const world = makeWorld();
  const originalGet = world.getTerrainBlockId.bind(world);

  world.getTerrainBlockId = (x, y, z) => {
    if (x > 3 || x < 0 || z !== 0) return undefined;
    return originalGet(x, y, z);
  };

  const from = { x: 0, y: 1, z: 0 };

  const path = findVoxelPath(
    world,
    from,
    { x: 10, y: 1, z: 0 },
    { stopDistance: 0 }
  );

  assert.deepEqual(path.at(-1), { x: 3, y: 1, z: 0 });
  assertWalkablePath(world, from, path);
});

test('A* hard-clamps oversized expansion budgets to 160', () => {
  const from = { x: 0, y: 1, z: 0 };
  const to = { x: 1000, y: 1, z: 0 };

  function run(maxNodes) {
    let furthestRead = 0;
    let reads = 0;

    const world = {
      getTerrainBlockId(x, y, z) {
        reads++;
        furthestRead = Math.max(furthestRead, x);

        assert.ok(x <= 160, 'expanded past the hard node ceiling');
        assert.ok(reads < 10000, 'unbounded terrain reads');

        if (x < 0 || z !== 0) return null;

        return y <= 0 ? terrainBlocks.stone.id : terrainBlocks.empty.id;
      }
    };

    const path = findVoxelPath(world, from, to, {
      maxNodes,
      maxStep: 0,
      stopDistance: 0
    });

    return { path, furthestRead, reads };
  }

  const reference = run(160);

  assert.ok(reference.path.length > 0);
  assert.ok(reference.path.length <= 160);
  assert.equal(reference.furthestRead, 160);

  for (const budget of [161, 1000000, Number.MAX_VALUE, Infinity]) {
    assert.deepEqual(run(budget), reference);
  }
});

test('A* clamps zero and negative budgets to one expansion', () => {
  const from = { x: 0, y: 1, z: 0 };
  const to = { x: 1, y: 1, z: 0 };

  for (const maxNodes of [-Infinity, -100, 0, 0.9, 1]) {
    assert.deepEqual(findVoxelPath(makeWorld(), from, to, {
      maxNodes,
      stopDistance: 0
    }), [to]);
  }
});

test('A* never climbs or drops two cells even with inflated maxStep', () => {
  const from = { x: 0, y: 1, z: 0 };
  const to = { x: 2, y: 3, z: 0 };

  const world = {
    getTerrainBlockId(x, y, z) {
      if (x < 0 || x > 2 || z !== 0) return null;

      const ground = x === 0 ? 0 : 2;

      return y <= ground ? terrainBlocks.stone.id : terrainBlocks.empty.id;
    }
  };

  for (const maxStep of [1, 2, 50, 1000000, Infinity]) {
    assert.deepEqual(findVoxelPath(world, from, to, {
      maxStep,
      stopDistance: 0
    }), []);

    const descending = findVoxelPath(world, to, from, {
      maxStep,
      stopDistance: 0
    });

    assertWalkablePath(world, to, descending);
    assert.ok(descending.every(point => point.y === 3));
  }
});

test('A* negative maxStep becomes zero and fractional maxStep is floored', () => {
  const world = makeWorld();
  const originalGet = world.getTerrainBlockId.bind(world);

  world.getTerrainBlockId = (x, y, z) => {
    if (z !== 0 || x < 0 || x > 2) return null;
    return originalGet(x, y, z);
  };

  world.setTerrainBlockId(1, 1, 0, terrainBlocks.stone.id);

  for (const maxStep of [-10, -Infinity, 0, 0.99]) {
    assert.deepEqual(findVoxelPath(
      world,
      { x: 0, y: 1, z: 0 },
      { x: 2, y: 1, z: 0 },
      { maxStep, stopDistance: 0 }
    ), []);
  }
});

test('A* rejects unloaded floor, body or head without visiting adjacent cells', () => {
  const from = { x: 0, y: 1, z: 0 };
  const to = { x: 5, y: 1, z: 0 };

  for (const missingY of [0, 1, 2]) {
    for (const missingValue of [null, undefined]) {
      const reads = [];

      const world = {
        getTerrainBlockId(x, y, z) {
          reads.push({ x, y, z });

          if (x === 0 && z === 0 && y === missingY) {
            return missingValue;
          }

          return y <= 0 ? terrainBlocks.stone.id : terrainBlocks.empty.id;
        }
      };

      assert.deepEqual(findVoxelPath(world, from, to), []);

      assert.ok(reads.length > 0);
      assert.ok(reads.every(point => point.x === 0 && point.z === 0));
      assert.equal(standableStart(world, from), null);
    }
  }
});

test('A* rejects loaded but obstructed and unsupported start cells', () => {
  const from = { x: 0, y: 1, z: 0 };
  const to = { x: 6, y: 1, z: 0 };

  for (const [y, id] of [
    [0, terrainBlocks.empty.id],
    [1, terrainBlocks.stone.id],
    [2, terrainBlocks.stone.id]
  ]) {
    const world = makeWorld();

    world.setTerrainBlockId(0, y, 0, id);

    assert.deepEqual(findVoxelPath(world, from, to), []);
    assert.equal(standableStart(world, from), null);
  }
});

test('A* rejects dangerous extreme heights before reading terrain', () => {
  const world = {
    getTerrainBlockId() {
      assert.fail('unsafe coordinates must be rejected before terrain access');
    }
  };

  for (const y of [
    Number.MAX_SAFE_INTEGER,
    Number.MAX_SAFE_INTEGER - 15,
    Number.MIN_SAFE_INTEGER,
    Number.MIN_SAFE_INTEGER + 15,
    Number.MAX_VALUE,
    -Number.MAX_VALUE
  ]) {
    const unsafe = { x: 0, y, z: 0 };
    const safe = { x: 3, y: 1, z: 0 };

    assert.equal(isStandable(world, 0, y, 0), false);
    assert.equal(standableStart(world, unsafe), null);

    assert.deepEqual(findVoxelPath(world, unsafe, safe), []);
    assert.deepEqual(findVoxelPath(world, safe, unsafe), []);
  }
});

test('A* clearance remains bounded near the supported safe-integer limit', () => {
  const base = Number.MAX_SAFE_INTEGER - 20;
  let reads = 0;

  const world = {
    getTerrainBlockId(x, y, z) {
      reads++;

      assert.ok(reads < 500);
      assert.ok(Number.isSafeInteger(y));

      if (z !== 0 || x < 0 || x > 2) return null;

      const floor = x === 1 ? base : base - 1;

      return y <= floor ? terrainBlocks.stone.id : terrainBlocks.empty.id;
    }
  };

  const from = { x: 0, y: base, z: 0 };
  const to = { x: 2, y: base, z: 0 };

  const path = findVoxelPath(world, from, to, {
    maxStep: Number.MAX_VALUE,
    stopDistance: 0
  });

  assert.deepEqual(path, [
    { x: 1, y: base + 1, z: 0 },
    to
  ]);

  assertWalkablePath(world, from, path);
});

test('executor starts idle and handles immediate posture commands', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv();

  assert.deepEqual(executor.getStatus(), {
    state: 'idle',
    reply: '',
    progress: { done: 0, total: 0 },
    label: '',
    targetId: null,
    targetKind: null,
    canUndo: false,
    undoCount: 0,
    mode: 'solo'
  });

  assert.deepEqual(executor.getMotionDirective(), { type: 'none' });

  for (const [action, state] of [
    ['follow', 'following'],
    ['stay', 'staying'],
    ['guard', 'guarding']
  ]) {
    const response = executor.enqueuePlan(request({ action }), env);

    assert.equal(response.ok, true);
    assert.equal(response.accepted, 1);
    assert.equal(response.rejected, 0);
    assert.equal(executor.getStatus().state, state);
    assert.deepEqual(executor.getMotionDirective(), { type: action });

    executor.update(2, env);
    assert.equal(executor.getStatus().state, state);
  }

  executor.stop('休息一下');

  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(executor.getStatus().reply, '休息一下');
  assert.deepEqual(executor.getMotionDirective(), { type: 'none' });
});

test('chat is immediate and does not interrupt a running build', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv();

  executor.enqueuePlan(request(build([
    line([0, 0, 0], [2, 0, 0])
  ])), env);

  tick(executor, env);

  const chat = executor.enqueuePlan(request({
    action: 'chat',
    text: '肥鱼正在施工！'
  }), env);

  assert.equal(chat.ok, true);
  assert.equal(chat.reply, '肥鱼正在施工！');
  assert.equal(executor.getStatus().state, 'building');
  assert.equal(env.events.speech.at(-1), '肥鱼正在施工！');

  tick(executor, env, 2);
  assert.equal(env.events.placed.length, 3);
});

test('malformed plans are rejected without invoking accessors or interrupting work', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv();

  executor.enqueuePlan(request({ action: 'follow' }), env);

  const bad = executor.enqueuePlan({
    reply: 'bad',
    plan: [{ action: 'attack', targetKind: 'mob', damage: 999 }]
  }, env);

  assert.equal(bad.ok, false);
  assert.equal(bad.accepted, 0);
  assert.equal(bad.rejected, 1);
  assert.equal(executor.getStatus().state, 'following');

  let getterCalls = 0;
  const raw = { plan: [], source: 'local' };

  Object.defineProperty(raw, 'reply', {
    enumerable: true,
    get() {
      getterCalls++;
      return 'bad';
    }
  });

  assert.equal(executor.enqueuePlan(raw, env).ok, false);
  assert.equal(getterCalls, 0);

  assert.equal(executor.enqueuePlan({
    ...request({ action: 'stay' }),
    extra: 'unknown'
  }, env).ok, false);
});

test('local parser output can be enqueued directly', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv();

  const response = executor.enqueuePlan(parseFeiyuLocal('跟着我走'), env);

  assert.equal(response.ok, true);
  assert.equal(executor.getStatus().state, 'following');
  assert.equal(executor.getMotionDirective().type, 'follow');

  const greeting = executor.enqueuePlan(parseFeiyuLocal('你好'), env);

  assert.equal(greeting.ok, true);
  assert.equal(greeting.accepted, 0);
  assert.equal(executor.getStatus().state, 'following');
});

test('build places one cell per 0.14 seconds and tracks progress', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv();

  const response = executor.enqueuePlan(request(build([
    line([-1, 0, 0], [1, 0, 0])
  ], 'tree')), env);

  assert.equal(response.ok, true);
  assert.equal(response.accepted, 1);
  assert.equal(executor.getStatus().state, 'building');

  assert.deepEqual(executor.getStatus().progress, {
    done: 0,
    total: 3
  });

  executor.update(0.13, env);
  assert.equal(env.events.placed.length, 0);

  executor.update(0.01, env);
  assert.equal(env.events.placed.length, 1);

  assert.deepEqual(executor.getStatus().progress, {
    done: 1,
    total: 3
  });

  assert.equal(executor.getStatus().canUndo, true);

  executor.update(0.139, env);
  assert.equal(env.events.placed.length, 1);

  executor.update(0.001, env);
  assert.equal(env.events.placed.length, 2);

  tick(executor, env);

  assert.equal(env.events.placed.length, 3);
  assert.equal(env.events.edits.length, 3);
  assert.equal(executor.getStatus().state, 'idle');

  assert.deepEqual(executor.getStatus().progress, {
    done: 3,
    total: 3
  });

  assert.deepEqual(env.events.placed.map(block => [
    block.x,
    block.y,
    block.z,
    block.material
  ]), [
    [-1, 1, 2, 'tree'],
    [0, 1, 2, 'tree'],
    [1, 1, 2, 'tree']
  ]);

  assert.ok(env.events.placed.every(block =>
    block.blockId === terrainBlocks.tree.id
  ));

  assert.equal(env.events.consumed.length, 0);
  assert.match(executor.getStatus().reply, /完工|放了/u);
});

test('large dt catches up eligible build ticks without exceeding the blueprint', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv();

  executor.enqueuePlan(request(build([
    line([-2, 0, 0], [2, 0, 0])
  ])), env);

  executor.update(BUILD_INTERVAL_SECONDS * 3, env);
  assert.equal(env.events.placed.length, 3);

  executor.update(10, env);

  assert.equal(env.events.placed.length, 5);
  assert.equal(executor.getStatus().state, 'idle');

  executor.update(100, env);
  assert.equal(env.events.placed.length, 5);
});

test('exact catch-up multiples cannot leave a free placement tick after travel', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv();

  executor.enqueuePlan(request(build([voxel(), voxel(8)])), env);

  // Subtracting the first placement interval from 0.42 leaves a value
  // infinitesimally below two intervals before the movement modulo.
  executor.update(0.42, env);

  assert.equal(env.events.placed.length, 1);
  assert.equal(executor.getStatus().state, 'building');
  assert.equal(executor.getMotionDirective().type, 'move');
  assert.equal(executor.active.elapsed, 0);

  env.feiyuPos = { x: 7, y: 1, z: 2 };
  executor.update(0, env);
  assert.equal(env.events.placed.length, 1);

  executor.update(0.139, env);
  assert.equal(env.events.placed.length, 1);

  executor.update(0.001, env);
  assert.equal(env.events.placed.length, 2);
  assert.equal(executor.getStatus().state, 'idle');
});

test('catch-up discard preserves a genuine fractional placement interval', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv();

  executor.enqueuePlan(request(build([voxel(), voxel(8)])), env);
  executor.update(0.47, env);

  assert.equal(env.events.placed.length, 1);
  assert.ok(Math.abs(executor.active.elapsed - 0.05) < 1e-9);

  env.feiyuPos = { x: 7, y: 1, z: 2 };
  executor.update(0.089, env);
  assert.equal(env.events.placed.length, 1);

  executor.update(0.001, env);
  assert.equal(env.events.placed.length, 2);
  assert.equal(executor.getStatus().state, 'idle');
});

test('build order is ground-up and placement events include real material IDs', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv();

  executor.enqueuePlan(request(build([
    voxel(0, 2, 0, 'glowstone'),
    voxel(0, 1, 0, 'snow'),
    voxel(0, 0, 0, 'sand')
  ])), env);

  tick(executor, env, 3);

  assert.deepEqual(env.events.placed.map(block => block.y), [1, 2, 3]);

  assert.deepEqual(env.events.placed.map(block => block.blockId), [
    MATERIAL_BLOCK_IDS.sand,
    MATERIAL_BLOCK_IDS.snow,
    MATERIAL_BLOCK_IDS.glowstone
  ]);
});

test('player-front and Feiyu-front anchors use cardinal yaw and ground height', () => {
  const playerExecutor = new FeiyuTaskExecutor();

  const playerEnv = makeEnv({
    playerPos: { x: 5.2, y: 2.8, z: 3.1 },
    playerHeight: 1.8,
    playerYaw: Math.PI / 2,
    feiyuPos: { x: 5, y: 1, z: 3 }
  });

  playerExecutor.enqueuePlan(request(build([voxel()])), playerEnv);
  tick(playerExecutor, playerEnv);

  assert.deepEqual(playerEnv.events.placed[0], {
    x: 7,
    y: 1,
    z: 3,
    blockId: terrainBlocks.stone.id,
    material: 'stone'
  });

  const feiyuExecutor = new FeiyuTaskExecutor();

  const feiyuEnv = makeEnv({
    playerPos: { x: 100, y: 1, z: 100 },
    feiyuPos: { x: 4, y: 1, z: 7 },
    feiyuYaw: Math.PI
  });

  feiyuExecutor.enqueuePlan(request(build(
    [voxel()],
    'tree',
    'feiyu_front'
  )), feiyuEnv);

  tick(feiyuExecutor, feiyuEnv);

  assert.deepEqual(feiyuEnv.events.placed[0], {
    x: 4,
    y: 1,
    z: 5,
    blockId: terrainBlocks.tree.id,
    material: 'tree'
  });
});

test('build skips solids, protected cells, unloaded cells and both overlaps', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv();

  env.world.setTerrainBlockId(-3, 1, 2, terrainBlocks.tree.id);
  env.world.protectedCells.add(key(-2, 1, 2));
  env.world.unloaded.add(key(3, 1, 2));

  env.isPlayerOverlapping = (x, y, z) => x === -1 && y === 1 && z === 2;
  env.isFeiyuOverlapping = (x, y, z) => x === 1 && y === 1 && z === 2;

  executor.enqueuePlan(request(build([
    line([-3, 0, 0], [3, 0, 0])
  ])), env);

  tick(executor, env, 7);

  assert.deepEqual(env.events.placed.map(block => block.x), [0, 2]);

  assert.equal(
    env.world.getTerrainBlockId(-3, 1, 2),
    terrainBlocks.tree.id
  );

  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(executor.getStatus().undoCount, 1);
  assert.match(executor.getStatus().reply, /跳过5/u);

  const undo = executor.undoLastBuild(env);

  assert.equal(undo.removed, 2);
  assert.equal(env.events.removed.length, 2);
});

test('non-solid occupied blocks are never overwritten or destroyed by undo', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv({
    mode: 'survival',
    inventory: { stone: 5 }
  });

  const occupied = [
    terrainBlocks.torch,
    terrainBlocks.ladder,
    terrainBlocks.openDoor,
    terrainBlocks.doorOpen
  ].filter(block => block && block.id !== terrainBlocks.empty.id);

  assert.ok(occupied.length > 0);

  const existing = occupied.slice(0, 3);

  existing.forEach((block, index) => {
    env.world.setTerrainBlockId(index - 2, 1, 2, block.id);
  });

  const ops = existing.map((block, index) => voxel(index - 2));
  ops.push(voxel(2));

  executor.enqueuePlan(request(build(ops)), env);
  executor.update(10, env);

  assert.deepEqual(env.events.placed.map(block => block.x), [2]);
  assert.equal(env.events.consumed.length, 1);
  assert.equal(env.inventory.stone, 4);

  const undo = executor.undoLastBuild(env);

  assert.equal(undo.removed, 1);
  assert.deepEqual(env.events.removed, [{ x: 2, y: 1, z: 2 }]);

  existing.forEach((block, index) => {
    assert.equal(
      env.world.getTerrainBlockId(index - 2, 1, 2),
      block.id
    );
  });

  assert.equal(env.inventory.stone, 4);
});

test('a failed placement is not recorded, charged or undoable', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mode: 'survival',
    inventory: { stone: 2 },
    onPlaceBlock() {
      return false;
    }
  });

  executor.enqueuePlan(request(build([voxel()])), env);
  tick(executor, env);

  assert.equal(env.inventory.stone, 2);
  assert.equal(env.events.consumed.length, 0);
  assert.equal(env.events.reservations.length, 1);
  assert.equal(env.events.rollbacks.length, 1);
  assert.equal(env.events.edits.length, 0);
  assert.equal(executor.getStatus().canUndo, false);

  assert.equal(executor.undoLastBuild(env).ok, false);
});

test('direct inventory deductions roll back when placement rejects', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mode: 'survival',
    inventory: { stone: 2 },
    onConsumeInventory: undefined,
    onPlaceBlock() {
      assert.equal(env.inventory.stone, 1);
      return false;
    }
  });

  executor.enqueuePlan(request(build([voxel()])), env);
  tick(executor, env);

  assert.equal(env.inventory.stone, 2);
  assert.equal(env.events.edits.length, 0);
  assert.equal(executor.getStatus().canUndo, false);
});

test('legacy shared inventory callback is rolled back after rejected placement', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mode: 'survival',
    inventory: { stone: 2 },
    onConsumeInventory(stockKey, count) {
      env.inventory[stockKey] -= count;
    },
    onPlaceBlock() {
      return false;
    }
  });

  executor.enqueuePlan(request(build([voxel()])), env);
  tick(executor, env);

  assert.equal(env.inventory.stone, 2);
  assert.equal(executor.getStatus().canUndo, false);
});

test('rejected placement refunds only the acknowledged replacement snapshot', () => {
  const executor = new FeiyuTaskExecutor();
  const original = { stone: 3 };
  const replacement = { stone: 2 };
  let placements = 0;

  const env = makeEnv({
    mode: 'survival',
    inventory: original,
    onConsumeInventory() {
      env.inventory = replacement;
      return true;
    },
    onPlaceBlock() {
      placements++;
      assert.equal(env.inventory, replacement);
      assert.equal(replacement.stone, 2);
      return false;
    }
  });

  executor.enqueuePlan(request(build([voxel()])), env);
  tick(executor, env);

  assert.equal(placements, 1);
  assert.equal(original.stone, 3);
  assert.equal(env.inventory, replacement);
  assert.equal(replacement.stone, 3);
  assert.equal(executor.getStatus().canUndo, false);
});

test('direct rollback never writes into a detached inventory snapshot', () => {
  const executor = new FeiyuTaskExecutor();
  const original = { stone: 2 };
  const env = makeEnv({
    mode: 'survival',
    inventory: original,
    onConsumeInventory: undefined,
    onPlaceBlock() {
      env.inventory = { stone: 1 };
      return false;
    }
  });

  executor.enqueuePlan(request(build([voxel()])), env);
  tick(executor, env);

  assert.equal(original.stone, 1);
  assert.equal(env.inventory.stone, 1);
});

test('replacement during consumption cannot inherit a detached rollback closure', () => {
  const executor = new FeiyuTaskExecutor();
  const original = { stone: 2 };
  const env = makeEnv({ mode: 'survival', inventory: original });
  const consume = env.onConsumeInventory;
  let replacement;
  let placements = 0;

  env.onConsumeInventory = (...args) => {
    const rollback = consume(...args);

    replacement = { ...env.inventory };
    env.inventory = replacement;

    return rollback;
  };

  env.onPlaceBlock = () => {
    placements++;
    assert.equal(env.inventory, replacement);
    assert.equal(replacement.stone, 1);
    return false;
  };

  executor.enqueuePlan(request(build([voxel()])), env);
  tick(executor, env);

  assert.equal(placements, 1);
  assert.equal(env.events.reservations.length, 1);
  assert.equal(env.events.rollbacks.length, 0);
  assert.equal(env.events.consumed.length, 1);
  assert.equal(original.stone, 1);
  assert.notEqual(replacement, original);
  assert.equal(env.inventory, replacement);
  assert.deepEqual(replacement, { stone: 1 });
  assert.equal(env.events.edits.length, 0);
  assert.equal(executor.getStatus().canUndo, false);
  assert.equal(executor.getStatus().state, 'idle');
});

test('explicit rollback never refunds an inventory detached during rejected placement', () => {
  const executor = new FeiyuTaskExecutor();
  const original = { stone: 2 };
  const replacement = { stone: 1 };

  // The default consumption provider returns a rollback capturing original.
  const env = makeEnv({
    mode: 'survival',
    inventory: original,
    onPlaceBlock() {
      assert.equal(original.stone, 1);
      env.inventory = replacement;
      return false;
    }
  });

  executor.enqueuePlan(request(build([voxel()])), env);
  tick(executor, env);

  assert.equal(env.inventory, replacement);
  assert.equal(original.stone, 1);
  assert.equal(replacement.stone, 1);
  assert.equal(env.events.reservations.length, 1);
  assert.equal(env.events.rollbacks.length, 0);
  assert.equal(env.events.edits.length, 0);
  assert.equal(executor.getStatus().canUndo, false);
});

test('explicit rollback restores an uncommitted external reservation', () => {
  const executor = new FeiyuTaskExecutor();
  let externalStock = 1;
  let rollbacks = 0;

  const env = makeEnv({
    mode: 'survival',
    inventory: Object.freeze({ stone: 1 }),
    onConsumeInventory(stockKey, count) {
      externalStock -= count;
      return () => {
        externalStock += count;
        rollbacks++;
      };
    },
    onPlaceBlock() {
      assert.equal(externalStock, 0);
      return false;
    }
  });

  executor.enqueuePlan(request(build([voxel()])), env);
  tick(executor, env);

  assert.equal(externalStock, 1);
  assert.equal(rollbacks, 1);
  assert.equal(env.inventory.stone, 1);
  assert.equal(executor.getStatus().canUndo, false);
});

test('rejected placement independently restores external stock and a mutable local debit', () => {
  const executor = new FeiyuTaskExecutor();
  const inventory = { stone: 1 };
  let externalStock = 1;
  let rollbacks = 0;
  let placements = 0;

  const env = makeEnv({
    mode: 'survival',
    inventory,

    onConsumeInventory(stockKey, count) {
      assert.equal(stockKey, 'stone');
      assert.equal(count, 1);
      assert.equal(inventory.stone, 1);

      externalStock -= count;

      return () => {
        externalStock += count;
        rollbacks++;
      };
    },

    onPlaceBlock() {
      placements++;
      assert.equal(externalStock, 0);
      assert.equal(env.inventory, inventory);
      assert.equal(env.inventory.stone, 0);
      return false;
    }
  });

  executor.enqueuePlan(request(build([voxel()])), env);
  tick(executor, env);

  assert.equal(placements, 1);
  assert.equal(rollbacks, 1);
  assert.equal(externalStock, 1);
  assert.equal(env.inventory, inventory);
  assert.equal(env.inventory.stone, 1);
  assert.equal(env.events.edits.length, 0);
  assert.equal(executor.getStatus().canUndo, false);
  assert.equal(executor.getStatus().state, 'idle');
});

test('boolean acknowledgement refunds external stock and a separate local debit exactly once', () => {
  for (const frozen of [false, true]) {
    const executor = new FeiyuTaskExecutor();
    const inventory = frozen ? Object.freeze({ stone: 2 }) : { stone: 2 };
    let externalStock = 2;
    let placements = 0;
    const refunds = [];

    const env = makeEnv({
      mode: 'survival',
      inventory,

      onConsumeInventory(stockKey, count) {
        assert.equal(stockKey, 'stone');
        externalStock -= count;
        return true;
      },

      onRefundInventory(stockKey, count) {
        refunds.push({ key: stockKey, count });
        externalStock += count;
      },

      onPlaceBlock() {
        placements++;
        assert.equal(externalStock, 1);
        assert.equal(inventory.stone, frozen ? 2 : 1);
        return false;
      }
    });

    executor.enqueuePlan(request(build([voxel()])), env);
    tick(executor, env, 2);

    assert.equal(placements, 1);
    assert.deepEqual(refunds, [{ key: 'stone', count: 1 }]);
    assert.equal(externalStock, 2);
    assert.equal(inventory.stone, 2);
    assert.equal(env.inventory, inventory);
    assert.equal(env.events.edits.length, 0);
    assert.equal(executor.getStatus().canUndo, false);
    assert.equal(executor.getStatus().state, 'idle');
  }
});

test('boolean refund rechecks local ownership and never refunds a detached reservation', () => {
  for (const detachAt of ['placement', 'refund']) {
    const executor = new FeiyuTaskExecutor();
    const original = { stone: 2 };
    const replacement = { stone: 1 };
    let externalStock = 2;
    let refunds = 0;

    const env = makeEnv({
      mode: 'survival',
      inventory: original,

      onConsumeInventory(stockKey, count) {
        externalStock -= count;
        return true;
      },

      onRefundInventory(stockKey, count) {
        refunds++;
        externalStock += count;
        if (detachAt === 'refund') env.inventory = replacement;
      },

      onPlaceBlock() {
        assert.equal(original.stone, 1);
        if (detachAt === 'placement') env.inventory = replacement;
        return false;
      }
    });

    executor.enqueuePlan(request(build([voxel()])), env);
    tick(executor, env);

    assert.equal(refunds, detachAt === 'refund' ? 1 : 0);
    assert.equal(externalStock, detachAt === 'refund' ? 2 : 1);
    assert.equal(original.stone, 1);
    assert.equal(replacement.stone, 1);
    assert.equal(env.inventory, replacement);
    assert.equal(executor.getStatus().canUndo, false);
  }
});

test('provider compensation cannot double-refund a shared slot or duplicate a rollback closure', () => {
  for (const closure of [false, true]) {
    const executor = new FeiyuTaskExecutor();
    const inventory = { stone: 2 };
    let refunds = 0;
    let rollbacks = 0;

    const env = makeEnv({
      mode: 'survival',
      inventory,

      onConsumeInventory(stockKey, count) {
        inventory[stockKey] -= count;

        if (!closure) return true;

        return () => {
          rollbacks++;
          inventory[stockKey] += count;
        };
      },

      onRefundInventory(stockKey, count) {
        refunds++;
        inventory[stockKey] += count;
      },

      onPlaceBlock() {
        assert.equal(inventory.stone, 1);
        return false;
      }
    });

    executor.enqueuePlan(request(build([voxel()])), env);
    tick(executor, env);

    assert.equal(rollbacks, closure ? 1 : 0);
    assert.equal(refunds, closure ? 0 : 1);
    assert.equal(inventory.stone, 2);
    assert.equal(executor.getStatus().canUndo, false);
  }
});

test('confirmed in-place debit survives synchronous stop on rejected placement', () => {
  const executor = new FeiyuTaskExecutor();
  const inventory = { stone: 2 };
  let placements = 0;

  const env = makeEnv({
    mode: 'survival',
    inventory,

    onConsumeInventory(stockKey, count) {
      inventory[stockKey] -= count;
      return true;
    },

    onPlaceBlock() {
      placements++;
      assert.equal(inventory.stone, 1);
      executor.stop('取消未提交的放置');
      return false;
    }
  });

  executor.enqueuePlan(request(
    build([voxel(), voxel(1)]),
    { action: 'follow' }
  ), env);

  executor.update(10, env);

  assert.equal(placements, 1);
  assert.equal(env.inventory, inventory);
  assert.equal(inventory.stone, 2);
  assert.equal(env.world.getTerrainBlockId(0, 1, 2), terrainBlocks.empty.id);
  assert.equal(env.events.edits.length, 0);
  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(executor.getStatus().reply, '取消未提交的放置');
  assert.equal(executor.getStatus().canUndo, false);

  tick(executor, env);
  assert.equal(placements, 1);
  assert.equal(inventory.stone, 2);
});

test('confirmed debit cancellation cannot overwrite changed, detached or replacement-owned stock', () => {
  for (const change of ['count', 'detach', 'replace']) {
    const executor = new FeiyuTaskExecutor();
    const original = { stone: 2 };
    const replacement = { stone: 1 };

    const env = makeEnv({
      mode: 'survival',
      inventory: original,

      onConsumeInventory(stockKey, count) {
        original[stockKey] -= count;
        return true;
      },

      onPlaceBlock() {
        assert.equal(original.stone, 1);

        if (change === 'replace') {
          executor.enqueuePlan(request(build([voxel(2)])), env);
        } else {
          executor.stop();
          if (change === 'count') original.stone = 7;
          if (change === 'detach') env.inventory = replacement;
        }

        return false;
      }
    });

    executor.enqueuePlan(request(build([voxel()])), env);
    tick(executor, env);

    assert.equal(original.stone, change === 'count' ? 7 : 1);
    assert.equal(replacement.stone, 1);
    assert.equal(env.inventory, change === 'detach' ? replacement : original);
    assert.equal(executor.getStatus().canUndo, false);
    assert.equal(executor.getStatus().state, change === 'replace' ? 'building' : 'idle');
    assert.equal(env.events.edits.length, 0);
  }
});

test('combined provider and local reservations never refund a detached snapshot', () => {
  const executor = new FeiyuTaskExecutor();
  const original = { stone: 1 };
  const replacement = { stone: 0 };
  let externalStock = 1;
  let rollbacks = 0;

  const env = makeEnv({
    mode: 'survival',
    inventory: original,

    onConsumeInventory(stockKey, count) {
      externalStock -= count;

      return () => {
        externalStock += count;
        rollbacks++;
      };
    },

    onPlaceBlock() {
      assert.equal(original.stone, 0);
      env.inventory = replacement;
      return false;
    }
  });

  executor.enqueuePlan(request(build([voxel()])), env);
  tick(executor, env);

  assert.equal(rollbacks, 0);
  assert.equal(externalStock, 0);
  assert.equal(original.stone, 0);
  assert.equal(env.inventory, replacement);
  assert.equal(replacement.stone, 0);
  assert.equal(executor.getStatus().canUndo, false);
});

test('local refund rechecks ownership after the provider rollback', () => {
  const executor = new FeiyuTaskExecutor();
  const original = { stone: 1 };
  const replacement = { stone: 0 };
  let externalStock = 1;

  const env = makeEnv({
    mode: 'survival',
    inventory: original,

    onConsumeInventory(stockKey, count) {
      externalStock -= count;

      return () => {
        externalStock += count;
        env.inventory = replacement;
      };
    },

    onPlaceBlock() {
      assert.equal(original.stone, 0);
      return false;
    }
  });

  executor.enqueuePlan(request(build([voxel()])), env);
  tick(executor, env);

  assert.equal(externalStock, 1);
  assert.equal(env.inventory, replacement);
  assert.equal(original.stone, 0);
  assert.equal(replacement.stone, 0);
  assert.equal(executor.getStatus().canUndo, false);
});

test('local refund never overwrites a subsequently changed inventory count', () => {
  const executor = new FeiyuTaskExecutor();
  let externalStock = 1;

  const env = makeEnv({
    mode: 'survival',
    inventory: { stone: 1 },

    onConsumeInventory(stockKey, count) {
      externalStock -= count;

      return () => {
        externalStock += count;
      };
    },

    onPlaceBlock() {
      assert.equal(env.inventory.stone, 0);
      env.inventory.stone = 7;
      return false;
    }
  });

  executor.enqueuePlan(request(build([voxel()])), env);
  tick(executor, env);

  assert.equal(externalStock, 1);
  assert.equal(env.inventory.stone, 7);
  assert.equal(executor.getStatus().canUndo, false);
});

test('recursive update during consumption cannot commit or refund the in-flight cell', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv({ mode: 'survival', inventory: { stone: 2 } });
  const consume = env.onConsumeInventory;
  let nestedStatus;

  env.onConsumeInventory = (...args) => {
    const rollback = consume(...args);

    // Restore the provider so an unguarded nested update could place the cell.
    env.onConsumeInventory = consume;
    nestedStatus = executor.update(BUILD_INTERVAL_SECONDS, env);

    return rollback;
  };

  executor.enqueuePlan(request(build([voxel()])), env);
  const before = executor.getStatus();

  tick(executor, env);

  assert.deepEqual(nestedStatus, before);
  assert.equal(env.events.reservations.length, 1);
  assert.equal(env.events.consumed.length, 1);
  assert.equal(env.events.rollbacks.length, 0);
  assert.equal(env.inventory.stone, 1);
  assert.equal(env.events.placed.length, 1);
  assert.equal(env.events.edits.length, 1);
  assert.equal(env.world.getTerrainBlockId(0, 1, 2), terrainBlocks.stone.id);
  assert.equal(executor.getStatus().undoCount, 1);
  assert.equal(executor.getStatus().state, 'idle');
});

test('a re-entrant consumption refusal cannot refund the replacement build', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv({ mode: 'survival', inventory: { stone: 2 } });
  const consume = env.onConsumeInventory;

  env.onConsumeInventory = () => {
    env.onConsumeInventory = consume;
    executor.enqueuePlan(request(build([voxel(1)])), env);
    tick(executor, env);
    return false;
  };

  executor.enqueuePlan(request(build([voxel()])), env);
  tick(executor, env);

  // The recursive tick is ignored; the replacement owns the next outer tick.
  assert.equal(env.events.placed.length, 0);
  assert.equal(env.inventory.stone, 2);
  assert.equal(executor.getStatus().state, 'building');
  tick(executor, env);

  assert.deepEqual(env.events.placed.map(block => block.x), [1]);
  assert.equal(env.events.consumed.length, 1);
  assert.equal(env.inventory.stone, 1);
  assert.equal(executor.getStatus().undoCount, 1);
});

test('missing edit callbacks fall back to world setters', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv();

  delete env.onPlaceBlock;
  delete env.onRemoveBlock;

  executor.enqueuePlan(request(build([voxel()])), env);
  tick(executor, env);

  assert.equal(env.world.getTerrainBlockId(0, 1, 2), terrainBlocks.stone.id);
  assert.equal(executor.getStatus().canUndo, true);

  const result = executor.undoLastBuild(env);

  assert.equal(result.removed, 1);
  assert.equal(env.world.getTerrainBlockId(0, 1, 2), terrainBlocks.empty.id);
});

test('over-budget primitive builds are rejected before any world mutation', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv();

  const result = executor.enqueuePlan(request(build([
    { op: 'box', from: [-8, 0, -8], to: [8, 12, 8] }
  ])), env);

  assert.equal(result.ok, false);
  assert.equal(result.accepted, 0);
  assert.equal(result.rejected, 1);
  assert.match(result.reply, /180/u);

  executor.update(100, env);

  assert.equal(env.events.placed.length, 0);
  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(executor.getStatus().undoCount, 0);
});

test('queued builds are budget-validated before the preceding task finishes', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mobs: [{ id: 'a', x: 1, y: 1, z: 0, hp: 15 }]
  });

  const result = executor.enqueuePlan(request(
    attack(),
    build([{ op: 'box', from: [-8, 0, -8], to: [8, 12, 8] }])
  ), env);

  assert.equal(result.accepted, 1);
  assert.equal(result.rejected, 1);
  assert.match(result.reply, /180/u);
  assert.equal(executor.getStatus().state, 'attacking');

  executor.update(1, env);

  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(env.events.placed.length, 0);
});

test('queued Feiyu-front builds resolve post-combat position and yaw', () => {
  const executor = new FeiyuTaskExecutor();
  const target = { id: 'a', x: 8, y: 1, z: 0, hp: 15 };

  const env = makeEnv({
    mobs: [target],
    feiyuYaw: 0
  });

  executor.enqueuePlan(request(
    attack(),
    build([voxel(0, 0, 1)], 'tree', 'feiyu_front')
  ), env);

  assert.equal(executor.getStatus().state, 'attacking');

  // Simulate pursuit and a quarter-turn during combat.
  env.feiyuPos = { x: 7, y: 1, z: 0 };
  env.feiyuYaw = Math.PI / 2;

  executor.update(0.2, env);

  assert.equal(target.hp, 0);
  assert.equal(executor.getStatus().state, 'building');
  assert.equal(env.events.placed.length, 0);

  tick(executor, env);

  assert.deepEqual(env.events.placed[0], {
    x: 10,
    y: 1,
    z: 0,
    blockId: terrainBlocks.tree.id,
    material: 'tree'
  });
});

test('queued player-front builds use the player anchor at activation', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mobs: [{ id: 'a', x: 1, y: 1, z: 0, hp: 15 }]
  });

  executor.enqueuePlan(request(
    attack(),
    build([voxel()])
  ), env);

  env.playerPos = { x: 2, y: 1, z: 1 };
  env.playerYaw = Math.PI;

  executor.update(0.1, env);
  tick(executor, env);

  assert.deepEqual(env.events.placed[0], {
    x: 2,
    y: 1,
    z: -1,
    blockId: terrainBlocks.stone.id,
    material: 'stone'
  });
});

test('undo then build measures ground after the old structure is removed', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv();

  executor.enqueuePlan(request(build([voxel()], 'tree')), env);
  tick(executor, env);

  assert.equal(env.world.getTerrainBlockId(0, 1, 2), terrainBlocks.tree.id);

  const result = executor.enqueuePlan(request(
    { action: 'undo_build' },
    build([voxel()], 'stone')
  ), env);

  assert.equal(result.accepted, 2);
  assert.equal(env.events.removed.length, 1);
  assert.equal(executor.getStatus().state, 'building');

  tick(executor, env);

  assert.equal(env.events.placed.at(-1).y, 1);
  assert.equal(env.world.getTerrainBlockId(0, 1, 2), terrainBlocks.stone.id);
  assert.equal(env.world.getTerrainBlockId(0, 2, 2), terrainBlocks.empty.id);
});

test('queued build does not read terrain or require an anchor at enqueue', () => {
  const executor = new FeiyuTaskExecutor();
  const target = { id: 'a', x: 1, y: 1, z: 0, hp: 15 };

  const env = makeEnv({
    mobs: [target],
    playerPos: null
  });

  const originalRead = env.world.getTerrainBlockId.bind(env.world);

  let reads = 0;

  env.world.getTerrainBlockId = (...args) => {
    reads++;
    return originalRead(...args);
  };

  const result = executor.enqueuePlan(request(
    attack(),
    build([voxel()])
  ), env);

  assert.equal(result.accepted, 2);
  assert.equal(reads, 0);

  env.playerPos = { x: 1, y: 1, z: 0 };

  executor.update(0.1, env);

  assert.ok(reads > 0);

  tick(executor, env);

  assert.equal(env.events.placed.length, 1);
  assert.equal(env.events.placed[0].x, 1);
});

test('undo removes only matching, editable blocks and consumes the batch', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv();

  executor.enqueuePlan(request(build([
    line([-1, 0, 0], [1, 0, 0])
  ], 'tree')), env);

  tick(executor, env, 3);

  env.world.setTerrainBlockId(-1, 1, 2, terrainBlocks.sand.id);
  env.world.protectedCells.add(key(1, 1, 2));

  const result = executor.undoLastBuild(env);

  assert.equal(result.ok, true);
  assert.equal(result.removed, 1);
  assert.equal(result.skipped, 2);

  assert.deepEqual(env.events.removed, [{ x: 0, y: 1, z: 2 }]);

  assert.equal(env.world.getTerrainBlockId(-1, 1, 2), terrainBlocks.sand.id);
  assert.equal(env.world.getTerrainBlockId(1, 1, 2), terrainBlocks.tree.id);

  assert.equal(executor.getStatus().canUndo, false);
  assert.equal(executor.getStatus().undoCount, 0);

  const empty = executor.undoLastBuild(env);

  assert.equal(empty.ok, false);
  assert.equal(empty.removed, 0);
  assert.equal(empty.skipped, 0);
});

test('undo history keeps only the five newest successful batches', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv();

  for (let index = 0; index < 7; index++) {
    env.playerPos = { x: index * 4, y: 1, z: 0 };
    env.feiyuPos = { ...env.playerPos };

    executor.enqueuePlan(request(build([voxel()])), env);
    tick(executor, env);

    assert.equal(
      executor.getStatus().undoCount,
      Math.min(index + 1, MAX_UNDO_BATCHES)
    );
  }

  assert.equal(executor.getStatus().undoCount, 5);

  for (let index = 6; index >= 2; index--) {
    const result = executor.undoLastBuild(env);

    assert.equal(result.removed, 1);
    assert.equal(env.events.removed.at(-1).x, index * 4);
  }

  assert.equal(executor.getStatus().canUndo, false);
  assert.equal(executor.undoLastBuild(env).ok, false);

  assert.equal(env.world.getTerrainBlockId(0, 1, 2), terrainBlocks.stone.id);
  assert.equal(env.world.getTerrainBlockId(4, 1, 2), terrainBlocks.stone.id);
});

test('stop cancels queued work but preserves undo for a partially built batch', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv();

  executor.enqueuePlan(request(
    build([line([-1, 0, 0], [1, 0, 0])]),
    { action: 'guard' }
  ), env);

  tick(executor, env);

  executor.stop('取消施工');

  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(executor.getStatus().canUndo, true);
  assert.equal(executor.getStatus().reply, '取消施工');

  executor.update(10, env);

  assert.equal(env.events.placed.length, 1);
  assert.equal(executor.getStatus().state, 'idle');

  const undo = executor.undoLastBuild(env);

  assert.equal(undo.removed, 1);
  assert.equal(env.events.removed.length, 1);
});

test('undo_build command works immediately, including during construction', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv();

  executor.enqueuePlan(request(build([
    line([0, 0, 0], [2, 0, 0])
  ])), env);

  tick(executor, env);

  const result = executor.enqueuePlan(request({
    action: 'undo_build'
  }), env);

  assert.equal(result.ok, true);
  assert.equal(env.events.removed.length, 1);
  assert.equal(executor.getStatus().canUndo, false);
  assert.equal(executor.getStatus().state, 'idle');

  executor.update(10, env);

  assert.equal(env.events.placed.length, 1);
});

test('survival consumes stock once per successful placement and reports shortage', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mode: 'survival',
    inventory: { tree: 2, stone: 0, dirt: 0, sand: 0 }
  });

  executor.enqueuePlan(request(build([
    line([-2, 0, 0], [2, 0, 0])
  ], 'tree')), env);

  tick(executor, env, 2);

  assert.equal(env.events.placed.length, 2);
  assert.equal(env.inventory.tree, 0);

  assert.deepEqual(env.events.consumed, [
    { key: 'tree', count: 1 },
    { key: 'tree', count: 1 }
  ]);

  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(executor.getStatus().mode, 'survival');
  assert.equal(executor.getStatus().undoCount, 1);

  assert.match(executor.getStatus().reply, /材料不足/u);
  assert.match(executor.getStatus().reply, /原木/u);
  assert.match(executor.getStatus().reply, /2个方块/u);

  executor.update(10, env);

  assert.equal(env.events.placed.length, 2);
  assert.equal(env.inventory.tree, 0);
});

test('survival undo never refunds or invokes inventory consumption again', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mode: 'survival',
    inventory: { tree: 3, stone: 0, dirt: 0, sand: 0 }
  });

  executor.enqueuePlan(request(build([
    line([-1, 0, 0], [1, 0, 0])
  ], 'tree')), env);

  tick(executor, env, 3);

  assert.equal(env.inventory.tree, 0);
  assert.equal(env.events.consumed.length, 3);

  const before = { ...env.inventory };
  const result = executor.undoLastBuild(env);

  assert.equal(result.removed, 3);
  assert.equal(result.skipped, 0);
  assert.deepEqual(env.inventory, before);
  assert.equal(env.events.consumed.length, 3);
  assert.equal(env.events.reservations.length, 3);
  assert.equal(env.events.rollbacks.length, 0);
  assert.match(result.message, /不返还/u);

  executor.enqueuePlan(request(build([voxel()], 'tree')), env);
  tick(executor, env);

  assert.equal(env.events.placed.length, 3);
  assert.equal(env.inventory.tree, 0);
});

test('survival skips snow and glowstone while continuing available materials', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mode: 'survival',
    inventory: {
      tree: 1,
      stone: 1,
      dirt: 0,
      sand: 0,
      snow: 999,
      glowstone: 999
    }
  });

  executor.enqueuePlan(request(build([
    voxel(-2, 0, 0, 'snow'),
    voxel(-1, 0, 0, 'tree'),
    voxel(0, 0, 0, 'glowstone'),
    voxel(1, 0, 0, 'stone'),
    voxel(2, 0, 0, 'sand')
  ])), env);

  tick(executor, env, 5);

  assert.deepEqual(env.events.placed.map(block => block.material), [
    'tree', 'stone'
  ]);

  assert.deepEqual(env.events.consumed, [
    { key: 'tree', count: 1 },
    { key: 'stone', count: 1 }
  ]);

  assert.equal(env.inventory.tree, 0);
  assert.equal(env.inventory.stone, 0);
  assert.equal(env.inventory.snow, 999);
  assert.equal(env.inventory.glowstone, 999);

  assert.match(executor.getStatus().reply, /雪块/u);
  assert.match(executor.getStatus().reply, /萤石/u);
  assert.match(executor.getStatus().reply, /沙子/u);

  const result = executor.undoLastBuild(env);

  assert.equal(result.removed, 2);
  assert.equal(env.inventory.tree, 0);
  assert.equal(env.inventory.stone, 0);
});

test('an entirely unavailable survival blueprint finishes early without undo history', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mode: 'survival',
    inventory: {}
  });

  executor.enqueuePlan(request({
    action: 'build',
    template: 'heart',
    material: 'glowstone',
    size: 9
  }), env);

  executor.update(0.01, env);

  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(executor.getStatus().canUndo, false);
  assert.equal(env.events.placed.length, 0);
  assert.equal(env.events.consumed.length, 0);
  assert.equal(env.events.teleports.length, 0);

  assert.match(executor.getStatus().reply, /材料不足/u);
  assert.match(executor.getStatus().reply, /萤石/u);
});

test('survival supports mutable inventory without a consumption callback', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mode: 'survival',
    inventory: { stone: 1 }
  });

  delete env.onConsumeInventory;

  executor.enqueuePlan(request(build([
    line([0, 0, 0], [2, 0, 0])
  ])), env);

  tick(executor, env, 3);

  assert.equal(env.events.placed.length, 1);
  assert.equal(env.inventory.stone, 0);
  assert.match(executor.getStatus().reply, /材料不足/u);

  executor.undoLastBuild(env);

  assert.equal(env.inventory.stone, 0);
});

test('survival rejects immutable, non-plain and inherited inventory without a provider', () => {
  const readonly = {};

  Object.defineProperty(readonly, 'stone', {
    value: 5,
    enumerable: true,
    writable: false
  });

  class Inventory {
    constructor() {
      this.stone = 5;
    }
  }

  const array = [];
  array.stone = 5;

  const inventories = [
    Object.freeze({ stone: 5 }),
    Object.seal({ stone: 5 }),
    Object.preventExtensions({ stone: 5 }),
    readonly,
    Object.create({ stone: 5 }),
    new Inventory(),
    array
  ];

  for (const inventory of inventories) {
    const executor = new FeiyuTaskExecutor();

    const env = makeEnv({
      mode: 'survival',
      inventory,
      onConsumeInventory: undefined
    });

    executor.enqueuePlan(request(build([voxel()])), env);

    assert.doesNotThrow(() => executor.update(10, env));

    assert.equal(inventory.stone, 5);
    assert.equal(env.events.placed.length, 0);
    assert.equal(env.events.edits.length, 0);
    assert.equal(executor.getStatus().canUndo, false);
    assert.equal(executor.getStatus().state, 'idle');
    assert.match(executor.getStatus().reply, /材料不足/u);
  }
});

test('survival rejects accessor inventory without invoking getters or setters', () => {
  for (const hasSetter of [false, true]) {
    let reads = 0;
    let writes = 0;
    const inventory = {};

    Object.defineProperty(inventory, 'stone', {
      enumerable: true,
      configurable: true,
      get() {
        reads++;
        return 10;
      },
      set: hasSetter
        ? () => {
            writes++;
          }
        : undefined
    });

    const executor = new FeiyuTaskExecutor();

    const env = makeEnv({
      mode: 'survival',
      inventory,
      onConsumeInventory: undefined
    });

    executor.enqueuePlan(request(build([voxel()])), env);
    executor.update(1, env);

    assert.equal(reads, 0);
    assert.equal(writes, 0);
    assert.equal(env.events.placed.length, 0);
    assert.equal(executor.getStatus().canUndo, false);
  }
});

test('survival verifies that a direct inventory write actually commits', () => {
  for (const writeResult of [false, true]) {
    const inventory = new Proxy({ stone: 3 }, {
      set() {
        // Either reject the write or claim success without applying it.
        return writeResult;
      }
    });

    const executor = new FeiyuTaskExecutor();

    const env = makeEnv({
      mode: 'survival',
      inventory,
      onConsumeInventory: undefined
    });

    executor.enqueuePlan(request(build([voxel()])), env);

    assert.doesNotThrow(() => executor.update(1, env));

    assert.equal(inventory.stone, 3);
    assert.equal(env.events.placed.length, 0);
    assert.equal(executor.getStatus().canUndo, false);
  }
});

test('survival aborts a material before placement when consumption rejects or throws', () => {
  for (const throws of [false, true]) {
    const executor = new FeiyuTaskExecutor();
    const calls = [];

    const env = makeEnv({
      mode: 'survival',
      inventory: { stone: 3, tree: 1 },

      onConsumeInventory(stockKey, count) {
        calls.push(stockKey);

        if (stockKey === 'stone') {
          if (throws) throw new Error('inventory unavailable');
          return false;
        }

        env.inventory[stockKey] -= count;
        return true;
      }
    });

    executor.enqueuePlan(request(build([
      voxel(-1, 0, 0, 'stone'),
      voxel(0, 0, 0, 'stone'),
      voxel(1, 0, 0, 'tree')
    ])), env);

    assert.doesNotThrow(() => executor.update(10, env));

    assert.deepEqual(calls, ['stone', 'tree']);
    assert.equal(env.inventory.stone, 3);
    assert.equal(env.inventory.tree, 0);

    assert.deepEqual(
      env.events.placed.map(block => block.material),
      ['tree']
    );

    assert.equal(env.events.edits.length, 1);
    assert.match(executor.getStatus().reply, /石头/u);

    const undo = executor.undoLastBuild(env);

    assert.equal(undo.removed, 1);
    assert.equal(env.inventory.tree, 0);
    assert.equal(env.inventory.stone, 3);
    assert.deepEqual(calls, ['stone', 'tree']);
  }
});

test('survival rolls back a callback that debits and then refuses or throws', () => {
  for (const throws of [false, true]) {
    const executor = new FeiyuTaskExecutor();

    const env = makeEnv({
      mode: 'survival',
      inventory: { stone: 2 },

      onConsumeInventory(stockKey, count) {
        env.inventory[stockKey] -= count;

        if (throws) throw new Error('failure after debit');

        return false;
      }
    });

    executor.enqueuePlan(request(build([voxel()])), env);
    executor.update(1, env);

    assert.equal(env.inventory.stone, 2);
    assert.equal(env.events.placed.length, 0);
    assert.equal(env.events.edits.length, 0);
    assert.equal(executor.getStatus().canUndo, false);
  }
});

test('survival accepts an explicitly acknowledged external inventory debit', () => {
  const executor = new FeiyuTaskExecutor();
  let externalStock = 1;

  const env = makeEnv({
    mode: 'survival',
    inventory: Object.freeze({ stone: 1 }),

    onConsumeInventory(stockKey, count) {
      assert.equal(stockKey, 'stone');

      if (externalStock < count) return false;

      externalStock -= count;
      return true;
    }
  });

  executor.enqueuePlan(request(build([
    voxel(),
    voxel(1)
  ])), env);

  executor.update(1, env);

  assert.equal(env.events.placed.length, 1);
  assert.equal(externalStock, 0);
  assert.equal(env.inventory.stone, 1);
  assert.equal(executor.getStatus().canUndo, true);

  assert.equal(executor.undoLastBuild(env).removed, 1);
  assert.equal(externalStock, 0);
});

test('a no-op provider cannot enable free placement against frozen inventory', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mode: 'survival',
    inventory: Object.freeze({ stone: 10 }),
    onConsumeInventory() {}
  });

  executor.enqueuePlan(request(build([voxel()])), env);
  executor.update(1, env);

  assert.equal(env.events.placed.length, 0);
  assert.equal(env.events.edits.length, 0);
  assert.equal(executor.getStatus().canUndo, false);
});

test('frozen inventory with a throwing default consumption provider fails cleanly', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mode: 'survival',
    inventory: Object.freeze({ stone: 5 })
  });

  executor.enqueuePlan(request(build([voxel()])), env);

  assert.doesNotThrow(() => executor.update(1, env));

  assert.equal(env.inventory.stone, 5);
  assert.equal(env.events.placed.length, 0);
  assert.equal(executor.getStatus().canUndo, false);
});

test('survival consumption precedes placement and never double-deducts', () => {
  const executor = new FeiyuTaskExecutor();
  const order = [];

  const env = makeEnv({
    mode: 'survival',
    inventory: { stone: 2 },

    onConsumeInventory(stockKey, count) {
      order.push('consume');
      env.inventory[stockKey] -= count;
    },

    onPlaceBlock(x, y, z, blockId) {
      order.push('place');

      assert.equal(env.inventory.stone, 1);

      return env.world.setTerrainBlockId(x, y, z, blockId);
    },

    onBlockEdit() {
      order.push('edit');
    }
  });

  executor.enqueuePlan(request(build([voxel()])), env);
  tick(executor, env);

  assert.deepEqual(order, ['consume', 'place', 'edit']);
  assert.equal(env.inventory.stone, 1);
  assert.equal(executor.getStatus().undoCount, 1);
});

test('consumption cannot cause placement over newly occupied terrain', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mode: 'survival',
    inventory: { stone: 2 },

    onConsumeInventory(stockKey, count) {
      env.inventory[stockKey] -= count;
      env.world.setTerrainBlockId(0, 1, 2, terrainBlocks.torch.id);
    }
  });

  executor.enqueuePlan(request(build([voxel()])), env);
  tick(executor, env);

  assert.equal(env.inventory.stone, 2);
  assert.equal(env.events.placed.length, 0);
  assert.equal(env.world.getTerrainBlockId(0, 1, 2), terrainBlocks.torch.id);
  assert.equal(executor.getStatus().canUndo, false);
});

test('placement rechecks occupancy and editability after overlap callbacks', () => {
  for (const mode of ['solo', 'freeplay', 'survival']) {
    for (const callback of ['isPlayerOverlapping', 'isFeiyuOverlapping']) {
      const executor = new FeiyuTaskExecutor();
      const env = makeEnv({ mode, inventory: { stone: 2 } });
      let checks = 0;

      env[callback] = (x, y, z) => {
        checks++;
        // In survival, mutate during the final, post-reservation overlap check.
        if (mode === 'survival' && checks === 1) return false;
        if (callback === 'isPlayerOverlapping') {
          env.world.setTerrainBlockId(x, y, z, terrainBlocks.torch.id);
        } else {
          env.world.protectedCells.add(key(x, y, z));
        }
        return false;
      };

      executor.enqueuePlan(request(build([voxel()])), env);
      tick(executor, env);

      const expected = callback === 'isPlayerOverlapping'
        ? terrainBlocks.torch.id
        : terrainBlocks.empty.id;
      assert.equal(env.world.getTerrainBlockId(0, 1, 2), expected);
      assert.equal(env.events.placed.length, 0);
      assert.equal(env.events.edits.length, 0);
      assert.equal(env.inventory.stone, 2);
      assert.equal(env.events.consumed.length, 0);
      assert.equal(executor.getStatus().canUndo, false);
    }
  }
});

test('freeplay and solo ignore survival inventory restrictions', () => {
  for (const mode of ['solo', 'freeplay']) {
    const executor = new FeiyuTaskExecutor();

    const env = makeEnv({
      mode,
      inventory: {}
    });

    executor.enqueuePlan(request(build([
      voxel(0, 0, 0, 'glowstone'),
      voxel(1, 0, 0, 'snow')
    ])), env);

    tick(executor, env, 2);

    assert.equal(env.events.placed.length, 2);
    assert.equal(env.events.consumed.length, 0);
    assert.deepEqual(env.inventory, {});
  }
});

test('mob attack chooses nearest living target, applies 15 damage and respects cooldown', () => {
  const executor = new FeiyuTaskExecutor();

  const near = { id: 'near', x: 2, y: 1, z: 0, hp: 30 };
  const far = { id: 'far', x: 5, y: 1, z: 0, hp: 100 };
  const dead = { id: 'dead', x: 1, y: 1, z: 0, hp: 0 };

  const env = makeEnv({ mobs: [far, dead, near] });

  const result = executor.enqueuePlan(request(attack()), env);

  assert.equal(result.ok, true);
  assert.equal(executor.getStatus().state, 'attacking');
  assert.equal(executor.getStatus().targetId, 'near');
  assert.equal(executor.getStatus().targetKind, 'mob');
  assert.equal(executor.getMotionDirective().type, 'attack');

  executor.update(0.01, env);

  assert.equal(env.events.attacks.length, 1);
  assert.equal(env.events.attacks[0].target, near);
  assert.equal(env.events.attacks[0].damage, 15);
  assert.equal(near.hp, 15);
  assert.equal(far.hp, 100);

  executor.update(1.19, env);
  assert.equal(env.events.attacks.length, 1);

  executor.update(0.01, env);

  assert.equal(env.events.attacks.length, 2);
  assert.equal(near.hp, 0);
  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(executor.getStatus().targetId, null);
  assert.equal(executor.getMotionDirective().type, 'none');

  assert.match(executor.getStatus().reply, /搞定|肥鱼/u);
});

test('a synchronously replaced attack inherits the global cooldown', () => {
  const executor = new FeiyuTaskExecutor();
  const calls = [];
  const env = makeEnv({
    mobs: [
      { id: 'a', x: 1, y: 1, z: 0, hp: 100 },
      { id: 'b', x: 2, y: 1, z: 0, hp: 100 }
    ],
    onAttackTarget(target) {
      calls.push(target.id);
      if (target.id === 'a') {
        executor.enqueuePlan(request(attack('b')), env);
        executor.update(0, env);
      }
      return false;
    }
  });

  executor.enqueuePlan(request(attack('a')), env);
  executor.update(0, env);
  assert.equal(executor.getStatus().targetId, 'b');
  assert.deepEqual(calls, ['a']);

  executor.update(1.19, env);
  assert.deepEqual(calls, ['a']);
  executor.update(0.01, env);
  assert.deepEqual(calls, ['a', 'b']);
});

test('animal attack matches species and explicit target IDs without retargeting', () => {
  const executor = new FeiyuTaskExecutor();

  const cow = { id: 'cow-1', species: 'cow', x: 1, y: 1, z: 0, hp: 30 };
  const pig = { id: 'pig-1', species: 'pig', x: 2, y: 1, z: 0, hp: 30 };
  const pig2 = { id: 'pig-2', species: 'pig', x: 1, y: 1, z: 1, hp: 30 };

  const env = makeEnv({ animals: [cow, pig, pig2] });

  executor.enqueuePlan(request({
    action: 'attack',
    targetKind: 'animal',
    species: 'pig',
    targetId: 'pig-1'
  }), env);

  executor.update(0.1, env);

  assert.equal(env.events.attacks.length, 1);
  assert.equal(env.events.attacks[0].target, pig);
  assert.equal(pig.hp, 15);
  assert.equal(pig2.hp, 30);
  assert.equal(cow.hp, 30);

  env.animals = [cow, pig2];

  executor.update(2, env);

  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(env.events.attacks.length, 1);
  assert.match(executor.getStatus().reply, /不见/u);

  executor.enqueuePlan(request({
    action: 'attack',
    targetKind: 'animal',
    species: 'pig'
  }), env);

  assert.equal(executor.getStatus().targetId, 'pig-2');
});

test('player attacks are immediately rejected in solo or without friendly fire', () => {
  for (const [mode, friendlyFire] of [
    ['solo', false],
    ['solo', true],
    ['freeplay', false],
    ['survival', false]
  ]) {
    const executor = new FeiyuTaskExecutor();
    const player = { id: 'p1', x: 1, y: 1, z: 0, hp: 100 };

    const env = makeEnv({
      mode,
      friendlyFire,
      players: [player]
    });

    const result = executor.enqueuePlan(request({
      action: 'attack',
      targetKind: 'player',
      targetId: 'p1'
    }), env);

    assert.equal(result.ok, false);
    assert.equal(result.accepted, 0);
    assert.equal(result.rejected, 1);
    assert.match(result.reply, /不能打自己人|友伤/u);

    assert.equal(executor.getStatus().state, 'idle');
    assert.equal(executor.getMotionDirective().type, 'none');

    executor.update(10, env);

    assert.equal(env.events.attacks.length, 0);
    assert.equal(player.hp, 100);
  }
});

test('allowed player attack stops immediately when friendly fire is disabled', () => {
  const executor = new FeiyuTaskExecutor();
  const player = { id: 'p1', x: 1, y: 1, z: 0, hp: 100 };

  const env = makeEnv({
    mode: 'freeplay',
    friendlyFire: true,
    players: [player]
  });

  const result = executor.enqueuePlan(request({
    action: 'attack',
    targetKind: 'player',
    targetId: 'p1'
  }), env);

  assert.equal(result.ok, true);

  executor.update(0.01, env);

  assert.equal(player.hp, 85);
  assert.equal(env.events.attacks.length, 1);

  env.friendlyFire = false;

  executor.update(2, env);

  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(player.hp, 85);
  assert.equal(env.events.attacks.length, 1);
  assert.match(executor.getStatus().reply, /友伤/u);
});

test('mixed plan rejects unsafe player attack but executes independent build', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv();

  const result = executor.enqueuePlan(request(
    { action: 'attack', targetKind: 'player' },
    build([voxel()])
  ), env);

  assert.equal(result.ok, true);
  assert.equal(result.accepted, 1);
  assert.equal(result.rejected, 1);
  assert.equal(executor.getStatus().state, 'building');

  tick(executor, env);

  assert.equal(env.events.placed.length, 1);
  assert.equal(env.events.attacks.length, 0);
});

test('out-of-range targets are not acquired and tracked targets obey the leash', () => {
  const executor = new FeiyuTaskExecutor();

  const target = { id: 'mob:1', x: 21, y: 1, z: 0, hp: 100 };
  const env = makeEnv({ mobs: [target] });

  executor.enqueuePlan(request(attack()), env);

  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(env.events.attacks.length, 0);

  target.x = 10;

  executor.enqueuePlan(request(attack()), env);

  assert.equal(executor.getStatus().state, 'attacking');
  assert.equal(executor.getMotionDirective().type, 'move');

  target.x = 29;

  executor.update(0.1, env);

  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(env.events.attacks.length, 0);
  assert.match(executor.getStatus().reply, /远/u);
});

test('an explicit missing target ID never silently switches to another mob', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mobs: [{ id: 'other', x: 1, y: 1, z: 0, hp: 100 }]
  });

  executor.enqueuePlan(request(attack('missing')), env);
  executor.update(2, env);

  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(env.events.attacks.length, 0);
});

test('explicit target IDs use 20 for acquisition and 28 only for pursuit', () => {
  const executor = new FeiyuTaskExecutor();

  const target = { id: 'a', x: 21, y: 1, z: 0, hp: 100 };

  const env = makeEnv({
    mobs: [
      target,
      { id: 'near', x: 1, y: 1, z: 0, hp: 100 }
    ]
  });

  for (const x of [20.01, 21, 24, 28]) {
    target.x = x;

    executor.enqueuePlan(request(attack('a')), env);

    assert.equal(executor.getStatus().state, 'idle');
    assert.equal(executor.getStatus().targetId, null);
    assert.equal(env.events.attacks.length, 0);
  }

  target.x = 20;

  executor.enqueuePlan(request(attack('a')), env);

  assert.equal(executor.getStatus().state, 'attacking');
  assert.equal(executor.getStatus().targetId, 'a');

  for (const x of [21, 24, 28]) {
    target.x = x;
    executor.update(0.1, env);

    assert.equal(executor.getStatus().state, 'attacking');
    assert.equal(executor.getStatus().targetId, 'a');
  }

  target.x = 28.01;
  executor.update(0.1, env);

  assert.equal(executor.getStatus().state, 'idle');
  assert.match(executor.getStatus().reply, /远/u);
});

test('the executor excludes all supported dead entity representations', () => {
  for (const flags of [
    { state: 'dead' },
    { isDead: true },
    { dead: true },
    { alive: false },
    { hp: 0 },
    { health: 0 },
    { hp: 15, health: -1 }
  ]) {
    const executor = new FeiyuTaskExecutor();

    const dead = { id: 'dead', x: 1, y: 1, z: 0, hp: 30, ...flags };
    const live = { id: 'live', x: 2, y: 1, z: 0, hp: 30 };

    const env = makeEnv({ mobs: [dead, live] });

    executor.enqueuePlan(request(attack()), env);

    assert.equal(executor.getStatus().targetId, 'live');

    executor.enqueuePlan(request(attack('dead')), env);

    assert.equal(executor.getStatus().state, 'idle');
    assert.equal(env.events.attacks.length, 0);
  }
});

test('changing a tracked entity to dead ends pursuit without attacking it', () => {
  for (const flags of [
    { state: 'dead' },
    { isDead: true },
    { health: 0 }
  ]) {
    const executor = new FeiyuTaskExecutor();
    const target = { id: 'a', x: 1, y: 1, z: 0, hp: 100 };

    const env = makeEnv({ mobs: [target] });

    executor.enqueuePlan(request(
      attack(),
      { action: 'follow' }
    ), env);

    Object.assign(target, flags);

    executor.update(0.1, env);

    assert.equal(env.events.attacks.length, 0);
    assert.equal(executor.getStatus().state, 'following');
  }
});

test('a missing attack provider advances immediately without pursuing a target', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mobs: [{ id: 'a', x: 15, y: 1, z: 0, hp: 100 }],
    onAttackTarget: undefined
  });

  const result = executor.enqueuePlan(request(
    attack(),
    build([voxel()])
  ), env);

  assert.equal(result.accepted, 2);
  assert.equal(executor.getStatus().state, 'building');
  assert.equal(executor.getStatus().targetId, null);

  assert.ok(env.events.speech.includes(
    '我现在还没法动手呀，先陪你跑吧！'
  ));

  assert.equal(env.events.teleports.length, 0);

  tick(executor, env);

  assert.equal(env.events.placed.length, 1);
  assert.equal(executor.getStatus().state, 'idle');
});

test('removing the attack provider during pursuit ends that step immediately', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mobs: [{ id: 'a', x: 12, y: 1, z: 0, hp: 100 }]
  });

  executor.enqueuePlan(request(
    attack(),
    { action: 'guard' }
  ), env);

  assert.equal(executor.getStatus().state, 'attacking');

  delete env.onAttackTarget;

  executor.update(0, env);

  assert.equal(executor.getStatus().state, 'guarding');
  assert.equal(executor.getStatus().reply, '我现在还没法动手呀，先陪你跑吧！');
  assert.equal(env.events.teleports.length, 0);
});

test('five ineffective attack attempts advance to the next task', () => {
  for (const providerResult of [undefined, true]) {
    const executor = new FeiyuTaskExecutor();
    const target = { id: 'a', x: 1, y: 1, z: 0, hp: 100 };

    let calls = 0;

    const env = makeEnv({
      mobs: [target],

      onAttackTarget() {
        calls++;
        return providerResult;
      }
    });

    executor.enqueuePlan(request(
      attack(),
      build([voxel()])
    ), env);

    for (let index = 0; index < 4; index++) {
      executor.update(1.2, env);

      assert.equal(executor.getStatus().state, 'attacking');
    }

    executor.update(1.2, env);

    assert.equal(calls, 5);
    assert.equal(target.hp, 100);
    assert.equal(executor.getStatus().state, 'building');
    assert.match(executor.getStatus().reply, /泡泡|收鳍/u);

    tick(executor, env);

    assert.equal(env.events.placed.length, 1);
    assert.equal(calls, 5);
  }
});

test('three consecutive refused or throwing attacks terminate cleanly', () => {
  for (const throws of [false, true]) {
    const executor = new FeiyuTaskExecutor();
    let calls = 0;

    const env = makeEnv({
      mobs: [{ id: 'a', x: 1, y: 1, z: 0, hp: 100 }],

      onAttackTarget() {
        calls++;

        if (throws) throw new Error('damage rejected');

        return false;
      }
    });

    executor.enqueuePlan(request(
      attack(),
      { action: 'follow' }
    ), env);

    for (let index = 0; index < 3; index++) {
      assert.doesNotThrow(() => executor.update(1.2, env));
    }

    assert.equal(calls, 3);
    assert.equal(executor.getStatus().state, 'following');
    assert.match(executor.getStatus().reply, /泡泡|收鳍/u);

    executor.update(100, env);

    assert.equal(calls, 3);
  }
});

test('oscillating HP cannot reset the overall attack deadline', () => {
  const executor = new FeiyuTaskExecutor();
  let calls = 0;
  const env = makeEnv({
    mobs: [{ id: 'a', x: 1, y: 1, z: 0, hp: 100 }],
    onAttackTarget(target) {
      calls++;
      target.hp = target.hp === 100 ? 99 : 100;
      return false;
    }
  });

  executor.enqueuePlan(request(attack(), build([voxel()])), env);
  for (let index = 0; index < 16; index++) executor.update(1.2, env);

  assert.equal(calls, 16);
  assert.equal(executor.getStatus().state, 'attacking');
  executor.update(0.8, env);

  assert.equal(executor.getStatus().state, 'building');
  tick(executor, env);
  assert.equal(env.events.placed.length, 1);
  assert.equal(calls, 16);
});

test('attack rejection count resets after a non-rejected attempt', () => {
  const executor = new FeiyuTaskExecutor();
  const results = [false, false, true, false, false];
  let calls = 0;

  const env = makeEnv({
    mobs: [{ id: 'a', x: 1, y: 1, z: 0, hp: 100 }],

    onAttackTarget() {
      return results[calls++];
    }
  });

  executor.enqueuePlan(request(attack()), env);

  for (let index = 0; index < 4; index++) {
    executor.update(1.2, env);

    assert.equal(executor.getStatus().state, 'attacking');
  }

  executor.update(1.2, env);

  assert.equal(calls, 5);
  assert.equal(executor.getStatus().state, 'idle');
});

test('real damage resets ineffective-attempt limits for hp and health targets', () => {
  for (const field of ['hp', 'health']) {
    const executor = new FeiyuTaskExecutor();

    const target = {
      id: 'a',
      x: 1,
      y: 1,
      z: 0,
      [field]: 100
    };

    let calls = 0;

    const env = makeEnv({
      mobs: [target],

      onAttackTarget(entity) {
        calls++;
        entity[field] -= 10;
      }
    });

    executor.enqueuePlan(request(attack()), env);

    for (let index = 0; index < 9; index++) {
      executor.update(1.2, env);

      assert.equal(executor.getStatus().state, 'attacking');
    }

    executor.update(1.2, env);

    assert.equal(calls, 10);
    assert.equal(target[field], 0);
    assert.equal(executor.getStatus().state, 'idle');
    assert.match(executor.getStatus().reply, /搞定/u);
  }
});

test('damage delivered between updates resets ineffective attack progress', () => {
  const executor = new FeiyuTaskExecutor();
  const target = { id: 'a', x: 1, y: 1, z: 0, hp: 100 };

  let calls = 0;

  const env = makeEnv({
    mobs: [target],

    onAttackTarget() {
      calls++;
    }
  });

  executor.enqueuePlan(request(attack()), env);

  for (let index = 0; index < 4; index++) executor.update(1.2, env);

  assert.equal(calls, 4);

  target.hp = 85;

  for (let index = 0; index < 4; index++) {
    executor.update(1.2, env);

    assert.equal(executor.getStatus().state, 'attacking');
  }

  executor.update(1.2, env);

  assert.equal(calls, 9);
  assert.equal(executor.getStatus().state, 'idle');
});

test('replacement target snapshots with decreasing health count as damage', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mobs: [{ id: 'a', x: 1, y: 1, z: 0, health: 7 }],

    onAttackTarget(target) {
      env.mobs = [{ ...target, health: target.health - 1 }];
    }
  });

  executor.enqueuePlan(request(attack('a')), env);

  for (let index = 0; index < 6; index++) {
    executor.update(1.2, env);

    assert.equal(executor.getStatus().state, 'attacking');
  }

  executor.update(1.2, env);

  assert.equal(env.mobs[0].health, 0);
  assert.equal(executor.getStatus().state, 'idle');
});

test('distant build emits path waypoints and never places remotely', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    playerPos: { x: 10, y: 1, z: 0 }
  });

  executor.enqueuePlan(request(build([voxel()])), env);

  executor.update(0.5, env);

  const directive = executor.getMotionDirective();

  assert.equal(directive.type, 'move');
  assert.ok(directive.position);

  assertWalkablePath(env.world, env.feiyuPos, [directive.position]);

  assert.equal(env.events.placed.length, 0);
  assert.equal(env.events.teleports.length, 0);

  for (let index = 0; index < 20; index++) {
    const move = executor.getMotionDirective();

    if (move.type === 'move') {
      env.feiyuPos = { ...move.position };
    }

    executor.update(0.2, env);

    if (executor.getStatus().state === 'idle') break;
  }

  assert.equal(env.events.placed.length, 1);
  assert.equal(env.events.teleports.length, 0);
  assert.equal(executor.getStatus().state, 'idle');
});

test('fractional attack start inside rounded stop radius emits direct movement', () => {
  const executor = new FeiyuTaskExecutor();

  const target = { id: 'a', x: 2, y: 1, z: 0, hp: 30 };

  const env = makeEnv({
    feiyuPos: { x: -0.45, y: 1, z: 0 },
    mobs: [target]
  });

  assert.deepEqual(findVoxelPath(env.world, env.feiyuPos, target, {
    stopDistance: 2.15
  }), []);

  executor.enqueuePlan(request(attack()), env);

  assert.deepEqual(executor.getMotionDirective(), {
    type: 'move',
    position: { x: 2, y: 1, z: 0 }
  });

  executor.update(0.1, env);

  assert.equal(env.events.attacks.length, 0);

  env.feiyuPos.x = -0.3;
  executor.update(0.1, env);

  assert.equal(env.events.attacks.length, 1);
  assert.equal(env.events.teleports.length, 0);
});

test('fractional build start inside rounded stop radius emits direct movement', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    feiyuPos: { x: -0.49, y: 1, z: -0.49 },
    playerPos: { x: 4, y: 1, z: -1 }
  });

  const goal = { x: 4, y: 1, z: 1 };

  assert.ok(Math.hypot(4.49, 1.49) > 4.5);

  assert.deepEqual(findVoxelPath(env.world, env.feiyuPos, goal, {
    stopDistance: 4.25
  }), []);

  executor.enqueuePlan(request(build([voxel()])), env);
  tick(executor, env);

  assert.deepEqual(executor.getMotionDirective(), {
    type: 'move',
    position: goal
  });

  assert.equal(env.events.placed.length, 0);

  env.feiyuPos = { x: 0, y: 1, z: 0 };
  tick(executor, env);

  assert.equal(env.events.placed.length, 1);
  assert.equal(env.events.teleports.length, 0);
});

test('replacement during standableStart preserves the new motion directive', () => {
  const executor = new FeiyuTaskExecutor();
  const target = { id: 'a', x: 2, y: 1, z: 0, hp: 30 };
  const env = makeEnv({
    feiyuPos: { x: -0.45, y: 1, z: 0 },
    mobs: [target]
  });
  const read = env.world.getTerrainBlockId.bind(env.world);
  let reads = 0;

  // Calibrate A* reads so cancellation occurs in the subsequent start probe.
  env.world.getTerrainBlockId = (...args) => {
    reads++;
    return read(...args);
  };
  assert.deepEqual(findVoxelPath(env.world, env.feiyuPos, target, {
    maxNodes: 160, stopDistance: 2.15, maxStep: 1
  }), []);
  const pathReads = reads;
  reads = 0;

  env.world.getTerrainBlockId = (...args) => {
    if (++reads === pathReads + 1) {
      executor.enqueuePlan(request({ action: 'guard' }), env);
    }
    return read(...args);
  };

  executor.enqueuePlan(request(attack()), env);

  assert.equal(executor.getStatus().state, 'guarding');
  assert.deepEqual(executor.getMotionDirective(), { type: 'guard' });
});

test('fractional movement fallback never bypasses an unloaded start cell', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    feiyuPos: { x: -0.45, y: 1, z: 0 },
    mobs: [{ id: 'a', x: 2, y: 1, z: 0, hp: 30 }]
  });

  env.world.unloaded.add(key(0, 1, 0));

  executor.enqueuePlan(request(attack()), env);

  assert.deepEqual(executor.getMotionDirective(), { type: 'none' });

  executor.update(0.1, env);

  assert.deepEqual(executor.getMotionDirective(), { type: 'none' });
  assert.equal(env.events.attacks.length, 0);
});

test('stuck build recovers after three seconds at a standable position', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    playerPos: { x: 12, y: 1, z: 0 }
  });

  executor.enqueuePlan(request(build([voxel()])), env);

  executor.update(STUCK_TIMEOUT_SECONDS - 0.01, env);

  assert.equal(env.events.teleports.length, 0);
  assert.equal(env.events.placed.length, 0);

  executor.update(0.01, env);

  assert.equal(env.events.teleports.length, 1);
  assert.equal(env.events.placed.length, 0);

  const landing = env.events.teleports[0];

  assert.ok(isStandable(env.world, landing.x, landing.y, landing.z));

  const separation = Math.hypot(
    landing.x - 12,
    landing.y - 1,
    landing.z - 2
  );

  assert.ok(separation <= 4.5);
  assert.ok(separation >= 1);

  tick(executor, env);

  assert.equal(env.events.placed.length, 1);
  assert.equal(executor.getStatus().state, 'idle');
});

test('unreachable build gracefully skips a cell when no recovery is available', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    playerPos: { x: 15, y: 1, z: 0 }
  });

  delete env.onTeleportFallback;

  executor.enqueuePlan(request(build([voxel()])), env);

  executor.update(STUCK_TIMEOUT_SECONDS, env);

  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(executor.getStatus().canUndo, false);
  assert.equal(env.events.placed.length, 0);
  assert.match(executor.getStatus().reply, /跳过/u);
});

test('stuck attack uses a safe fallback and attacks only after entering range', () => {
  const executor = new FeiyuTaskExecutor();
  const target = { id: 'mob:1', x: 12, y: 1, z: 0, hp: 30 };

  const env = makeEnv({ mobs: [target] });

  executor.enqueuePlan(request(attack()), env);

  assert.equal(executor.getMotionDirective().type, 'move');

  executor.update(2.9, env);

  assert.equal(env.events.teleports.length, 0);
  assert.equal(env.events.attacks.length, 0);

  executor.update(0.1, env);

  assert.equal(env.events.teleports.length, 1);
  assert.equal(env.events.attacks.length, 0);

  const position = env.events.teleports[0];

  assert.ok(isStandable(env.world, position.x, position.y, position.z));

  assert.ok(Math.hypot(
    position.x - target.x,
    position.y - target.y,
    position.z - target.z
  ) <= 2.4);

  executor.update(0.1, env);

  assert.equal(env.events.attacks.length, 1);
  assert.equal(target.hp, 15);
  assert.equal(executor.getMotionDirective().type, 'attack');
});

test('actual movement resets the stuck timer', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mobs: [{ id: 'mob:1', x: 15, y: 1, z: 0, hp: 30 }]
  });

  executor.enqueuePlan(request(attack()), env);

  executor.update(2.5, env);

  env.feiyuPos = { x: 1, y: 1, z: 0 };
  executor.update(0.2, env);

  executor.update(2.5, env);

  assert.equal(env.events.teleports.length, 0);

  executor.update(0.5, env);

  assert.equal(env.events.teleports.length, 1);
});

test('smooth movement away from the goal during a detour does not teleport', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mobs: [{ id: 'a', x: 12, y: 1, z: 0, hp: 30 }]
  });

  executor.enqueuePlan(request(attack()), env);

  // Eight seconds of continuous perpendicular movement increases the
  // straight-line distance on every update.
  for (let index = 1; index <= 16; index++) {
    env.feiyuPos = { x: 0, y: 1, z: index * 0.25 };

    executor.update(0.5, env);

    assert.equal(executor.getStatus().state, 'attacking');
    assert.equal(env.events.teleports.length, 0);
  }

  assert.equal(env.events.attacks.length, 0);
});

test('slow perpendicular detours cross voxels without false stuck recovery', () => {
  for (const startZ of [0, 0.4]) {
    const executor = new FeiyuTaskExecutor();
    const env = makeEnv({
      feiyuPos: { x: 0, y: 1, z: startZ },
      mobs: [{ id: 'a', x: 12, y: 1, z: startZ, hp: 30 }]
    });

    executor.enqueuePlan(request(attack()), env);

    // Six seconds at 0.1 blocks per half-second, without goal improvement.
    // The offset start also exercises a complete five-second voxel crossing.
    for (let index = 1; index <= 12; index++) {
      env.feiyuPos.z = startZ + index * 0.1;
      executor.update(0.5, env);

      assert.equal(env.events.teleports.length, 0);
      assert.equal(executor.getStatus().state, 'attacking');
    }

    assert.equal(env.events.attacks.length, 0);
  }
});

test('following A* around a wide wall never triggers false stuck recovery', () => {
  const executor = new FeiyuTaskExecutor();

  const target = { id: 'a', x: 8, y: 1, z: 0, hp: 15 };
  const env = makeEnv({ mobs: [target] });

  for (let z = -4; z <= 4; z++) {
    for (const y of [1, 2]) {
      env.world.setTerrainBlockId(2, y, z, terrainBlocks.stone.id);
    }
  }

  executor.enqueuePlan(request(attack()), env);

  let maxDetour = 0;
  let steps = 0;

  for (let index = 0; index < 40; index++) {
    const directive = executor.getMotionDirective();

    if (directive.type === 'move') {
      assertWalkablePath(env.world, env.feiyuPos, [directive.position]);

      env.feiyuPos = { ...directive.position };
      maxDetour = Math.max(maxDetour, Math.abs(env.feiyuPos.z));
      steps++;
    }

    executor.update(1, env);

    assert.equal(env.events.teleports.length, 0);

    if (executor.getStatus().state === 'idle') break;
  }

  assert.ok(maxDetour >= 5);
  assert.ok(steps >= 10);
  assert.equal(target.hp, 0);
  assert.equal(executor.getStatus().state, 'idle');
});

test('new standable cells inside existing bounds sustain a slow U-shaped build detour', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv({
    playerPos: { x: 12, y: 1, z: -2 }
  });

  // A two-high U opens toward negative X. The route must first move
  // away from the goal, then return along z=2 inside its existing bounds.
  for (const y of [1, 2]) {
    for (let x = -4; x <= 1; x++) {
      env.world.setTerrainBlockId(x, y, -1, terrainBlocks.stone.id);
      env.world.setTerrainBlockId(x, y, 1, terrainBlocks.stone.id);
    }

    env.world.setTerrainBlockId(1, y, 0, terrainBlocks.stone.id);
  }

  const route = [];

  for (let x = -1; x >= -5; x--) route.push({ x, y: 1, z: 0 });
  route.push({ x: -5, y: 1, z: 1 });
  route.push({ x: -5, y: 1, z: 2 });

  for (let x = -4; x <= 8; x++) route.push({ x, y: 1, z: 2 });

  assertWalkablePath(env.world, env.feiyuPos, route);

  executor.enqueuePlan(request(build([voxel()])), env);
  executor.update(0, env);

  const travel = executor.active.travel;
  assert.ok(travel.visitedCells instanceof Set);
  assert.equal(travel.visitedCells.size, 1);

  for (const point of route) {
    env.feiyuPos = { ...point };
    executor.update(1, env);

    assert.equal(env.events.teleports.length, 0);

    if (point.z === 2 && point.x >= -4 && point.x <= 0) {
      assert.equal(executor.getStatus().state, 'building');
      assert.equal(executor.active.travel, travel);
      assert.equal(travel.noExpansionSeconds, 0);
      assert.deepEqual(travel.bounds, {
        minX: -5, maxX: 0,
        minY: 1, maxY: 1,
        minZ: 0, maxZ: 2
      });
    }
  }

  assert.equal(env.events.placed.length, 1);
  assert.equal(env.events.edits.length, 1);
  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(executor.getStatus().canUndo, true);
});

test('revisiting a bounded route never replenishes voxel novelty credit', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv({
    playerPos: { x: 12, y: 1, z: -2 },
    onTeleportFallback: undefined
  });

  executor.enqueuePlan(request(build([voxel()])), env);

  const route = [
    [0, 0], [-1, 0], [-2, 0], [-2, 1],
    [-2, 2], [-1, 2], [0, 2], [0, 1]
  ];

  for (const [x, z] of route) {
    env.feiyuPos = { x, y: 1, z };
    executor.update(0.5, env);
  }

  const travel = executor.active.travel;
  assert.equal(travel.visitedCells.size, route.length);
  assert.equal(travel.noExpansionSeconds, 0);

  for (let index = 0; index < route.length; index++) {
    const [x, z] = route[index];
    env.feiyuPos = { x, y: 1, z };
    executor.update(0.5, env);

    assert.equal(executor.getStatus().state, 'building');
    assert.equal(travel.visitedCells.size, route.length);
    assert.equal(travel.noExpansionSeconds, (index + 1) * 0.5);
  }

  env.feiyuPos = { x: 0, y: 1, z: 0 };
  executor.update(0.5, env);

  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(env.events.placed.length, 0);
  assert.equal(executor.getStatus().canUndo, false);
  assert.match(executor.getStatus().reply, /跳过/u);
});

test('visited-cell memory is capped per goal without evicting earlier visits', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv({
    playerPos: { x: 12, y: 1, z: -2 }
  });

  executor.enqueuePlan(request(build([voxel()])), env);
  executor.update(0, env);

  const travel = executor.active.travel;
  const firstCell = [...travel.visitedCells][0];

  for (let index = 1; index <= 260; index++) {
    env.feiyuPos = { x: 0, y: 1, z: index };
    executor.update(0.01, env);

    assert.ok(travel.visitedCells.size <= 256);
  }

  assert.equal(executor.getStatus().state, 'building');
  assert.equal(travel.visitedCells.size, 256);
  assert.equal(travel.visitedCells.has(firstCell), true);
  assert.equal(env.events.teleports.length, 0);

  env.feiyuPos = { x: 0, y: 1, z: 0 };
  executor.update(0.5, env);

  assert.equal(travel.visitedCells.size, 256);
  assert.equal(travel.noExpansionSeconds, 0.5);
});

test('small repeated oscillations trigger recovery after 4.5 seconds', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mobs: [{ id: 'a', x: 12, y: 1, z: 0, hp: 30 }]
  });

  executor.enqueuePlan(request(attack()), env);

  for (let index = 0; index < 8; index++) {
    env.feiyuPos = {
      x: 0,
      y: 1,
      z: index % 2 === 0 ? 0.2 : 0
    };

    executor.update(0.5, env);

    assert.equal(env.events.teleports.length, 0);
  }

  env.feiyuPos = { x: 0, y: 1, z: 0 };

  executor.update(0.5, env);

  assert.equal(env.events.teleports.length, 1);
  assert.equal(env.events.attacks.length, 0);

  executor.update(0.1, env);

  assert.equal(env.events.attacks.length, 1);
});

test('0.45-block swings within one rounded voxel cannot evade recovery', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv({
    mobs: [{ id: 'a', x: 12, y: 1, z: 0, hp: 30 }]
  });

  executor.enqueuePlan(request(attack()), env);

  for (let index = 0; index < 9; index++) {
    env.feiyuPos.z = index % 2 === 0 ? 0.45 : -0.45;
    executor.update(0.5, env);
    assert.equal(env.events.teleports.length, index === 8 ? 1 : 0);
  }

  assert.equal(env.events.attacks.length, 0);
  executor.update(0.1, env);
  assert.equal(env.events.attacks.length, 1);
});

test('bouncing between two distinct voxels recovers after 4.5 seconds', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv({
    mobs: [{ id: 'a', x: 12, y: 1, z: 0, hp: 30 }]
  });

  executor.enqueuePlan(request(attack()), env);

  // Repeated samples in each voxel must not erase the previous distinct one.
  for (let index = 0; index < 9; index++) {
    env.feiyuPos.z = index % 4 < 2 ? 1 : 0;
    executor.update(0.5, env);

    assert.equal(env.events.teleports.length, index === 8 ? 1 : 0);
  }

  assert.equal(env.events.attacks.length, 0);
  executor.update(0.1, env);
  assert.equal(env.events.attacks.length, 1);
});

test('three-voxel oscillation cannot stall a distant build indefinitely', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv({
    // The player-front offset puts the fixed build goal at (12, 1, 0).
    playerPos: { x: 12, y: 1, z: -2 }
  });

  // Simulate a host that acknowledges recovery without moving Feiyu.
  env.onTeleportFallback = position => {
    env.events.teleports.push({ ...position });
  };

  executor.enqueuePlan(request(build([voxel()])), env);

  const offsets = [0.51, 0, -0.51, 0];

  for (let index = 0; index < 24; index++) {
    env.feiyuPos.z = offsets[index % offsets.length];
    executor.update(0.5, env);

    if (executor.getStatus().state === 'idle') break;
  }

  assert.equal(env.events.teleports.length, 1);
  assert.equal(env.events.placed.length, 0);
  assert.equal(env.events.edits.length, 0);
  assert.equal(executor.getStatus().state, 'idle');
  assert.deepEqual(executor.getStatus().progress, { done: 1, total: 1 });
  assert.equal(executor.getStatus().canUndo, false);
  assert.deepEqual(executor.getMotionDirective(), { type: 'none' });
  assert.match(executor.getStatus().reply, /跳过/u);
});

test('three-voxel reach crossings preserve travel and partial in-range placement time', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv({
    // The player-front offset puts the fixed build goal at (12, 1, 0).
    playerPos: { x: 12, y: 1, z: -2 },
    feiyuPos: { x: 7.51, y: 1, z: 0.51 }
  });

  executor.enqueuePlan(request(build([voxel()])), env);

  const offsets = [0.51, 0, -0.51, 0];
  let travel;

  for (let index = 0; index < offsets.length; index++) {
    env.feiyuPos.z = offsets[index];

    const separation = Math.hypot(12 - env.feiyuPos.x, env.feiyuPos.z);
    assert.equal(separation <= 4.5, index % 2 === 1);

    executor.update(0.1, env);

    if (index === 0) {
      travel = executor.active.travel;
      assert.ok(travel);
    }

    if (index < 3) {
      assert.equal(executor.getStatus().state, 'building');
      assert.equal(executor.active.travel, travel);
      assert.equal(env.events.placed.length, 0);
    }

    if (index === 1) {
      // The in-range waiting sample must update the same travel envelope.
      assert.equal(travel.bounds.minZ, 0);
      assert.equal(travel.bounds.maxZ, 0.51);
      assert.ok(Math.abs(executor.active.elapsed - 0.1) < 1e-9);
    }

    if (index === 2) {
      assert.equal(travel.bounds.minZ, -0.51);
      assert.ok(Math.abs(executor.active.elapsed - 0.1) < 1e-9);
    }
  }

  assert.equal(env.events.teleports.length, 0);
  assert.equal(env.events.placed.length, 1);
  assert.equal(env.events.edits.length, 1);
  assert.deepEqual(env.events.placed[0], {
    x: 12,
    y: 1,
    z: 0,
    blockId: terrainBlocks.stone.id,
    material: 'stone'
  });
  assert.equal(executor.getStatus().state, 'idle');
  assert.deepEqual(executor.getStatus().progress, { done: 1, total: 1 });
  assert.equal(executor.getStatus().canUndo, true);
});

test('an 18-voxel bounded perimeter walk recovers once and skips an unreachable build', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv({
    playerPos: { x: 12, y: 1, z: -2 }
  });

  // Acknowledge recovery without moving, so a second timeout must skip.
  env.onTeleportFallback = position => {
    env.events.teleports.push({ ...position });
  };

  const perimeter = [];

  for (let x = 0; x > -4; x--) perimeter.push([x, 0]);
  for (let z = 0; z < 5; z++) perimeter.push([-4, z]);
  for (let x = -4; x < 0; x++) perimeter.push([x, 5]);
  for (let z = 5; z > 0; z--) perimeter.push([0, z]);

  assert.equal(perimeter.length, 18);
  assert.equal(new Set(perimeter.map(([x, z]) => key(x, 1, z))).size, 18);

  executor.enqueuePlan(request(build([voxel()])), env);

  for (let index = 0; index < perimeter.length * 4; index++) {
    const [x, z] = perimeter[index % perimeter.length];
    env.feiyuPos = { x, y: 1, z };

    executor.update(0.25, env);

    if (index < perimeter.length) {
      assert.equal(env.events.teleports.length, 0);
      assert.equal(executor.getStatus().state, 'building');
    }

    if (index === perimeter.length - 1) {
      assert.deepEqual(executor.active.travel.bounds, {
        minX: -4, maxX: 0,
        minY: 1, maxY: 1,
        minZ: 0, maxZ: 5
      });
    }

    if (executor.getStatus().state === 'idle') break;
  }

  assert.equal(env.events.teleports.length, 1);
  assert.equal(env.events.placed.length, 0);
  assert.equal(env.events.edits.length, 0);
  assert.equal(executor.getStatus().state, 'idle');
  assert.deepEqual(executor.getStatus().progress, { done: 1, total: 1 });
  assert.equal(executor.getStatus().canUndo, false);
  assert.deepEqual(executor.getMotionDirective(), { type: 'none' });
  assert.match(executor.getStatus().reply, /跳过/u);
});

test('sub-threshold perpendicular steps accumulate into continuous expansion', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv({
    playerPos: { x: 12, y: 1, z: -2 }
  });

  executor.enqueuePlan(request(build([voxel()])), env);

  for (let index = 0; index < 120; index++) {
    env.feiyuPos.z = index * 0.01;
    executor.update(0.1, env);

    assert.equal(executor.getStatus().state, 'building');
    assert.equal(env.events.teleports.length, 0);
    assert.equal(env.events.placed.length, 0);
  }

  assert.ok(Math.abs(executor.active.travel.bounds.maxZ - 1.19) < 1e-9);

  env.feiyuPos = { x: 10, y: 1, z: 0 };
  tick(executor, env);

  assert.equal(env.events.placed.length, 1);
  assert.equal(env.events.teleports.length, 0);
  assert.equal(executor.getStatus().state, 'idle');
});

test('a long monotonic perpendicular build detour does not trigger recovery', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv({
    playerPos: { x: 12, y: 1, z: -2 }
  });

  executor.enqueuePlan(request(build([voxel()])), env);

  // Each full voxel crossing takes five seconds, longer than the
  // oscillation timeout, while straight-line goal distance increases.
  for (let index = 0; index < 60; index++) {
    env.feiyuPos.z = index * 0.1;
    executor.update(0.5, env);

    assert.equal(executor.getStatus().state, 'building');
    assert.equal(env.events.teleports.length, 0);
    assert.equal(env.events.placed.length, 0);
  }

  env.feiyuPos = { x: 10, y: 1, z: 0 };
  tick(executor, env);

  assert.equal(env.events.placed.length, 1);
  assert.equal(env.events.teleports.length, 0);
  assert.equal(executor.getStatus().state, 'idle');
});

test('a moving target cannot reset the stationary companion timeout', () => {
  const executor = new FeiyuTaskExecutor();

  const target = { id: 'a', x: 15, y: 1, z: 0, hp: 30 };
  const env = makeEnv({ mobs: [target] });

  executor.enqueuePlan(request(attack()), env);

  for (let index = 0; index < 5; index++) {
    target.x -= 0.25;
    executor.update(0.5, env);

    assert.equal(env.events.teleports.length, 0);
  }

  target.x -= 0.25;
  executor.update(0.5, env);

  assert.equal(env.events.teleports.length, 1);
});

test('unapplied teleport fallback cannot trap an attack in an endless retry loop', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mobs: [{ id: 'mob:1', x: 12, y: 1, z: 0, hp: 30 }]
  });

  env.onTeleportFallback = position => {
    env.events.teleports.push({ ...position });
  };

  executor.enqueuePlan(request(attack()), env);

  executor.update(STUCK_TIMEOUT_SECONDS, env);
  executor.update(STUCK_TIMEOUT_SECONDS, env);

  assert.equal(env.events.teleports.length, 1);
  assert.equal(env.events.attacks.length, 0);
  assert.equal(executor.getStatus().state, 'idle');
});

test('multi-step attack then build advances only after target completion', () => {
  const executor = new FeiyuTaskExecutor();

  const target = { id: 'mob:1', x: 1, y: 1, z: 0, hp: 30 };
  const env = makeEnv({ mobs: [target] });

  const response = executor.enqueuePlan(request(
    attack('mob:1'),
    build([voxel(0, 0, 0, 'tree')])
  ), env);

  assert.equal(response.ok, true);
  assert.equal(response.accepted, 2);
  assert.equal(executor.getStatus().state, 'attacking');

  executor.update(0.1, env);

  assert.equal(target.hp, 15);
  assert.equal(env.events.placed.length, 0);
  assert.equal(executor.getStatus().state, 'attacking');

  executor.update(1.2, env);

  assert.equal(target.hp, 0);
  assert.equal(env.events.attacks.length, 2);
  assert.equal(env.events.placed.length, 0);
  assert.equal(executor.getStatus().state, 'building');
  assert.equal(executor.getStatus().targetId, null);

  tick(executor, env);

  assert.equal(env.events.placed.length, 1);
  assert.equal(env.events.placed[0].material, 'tree');
  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(executor.getStatus().undoCount, 1);

  assert.ok(env.events.speech.some(text => /搞定/u.test(text)));
  assert.ok(env.events.speech.some(text => /完工/u.test(text)));
});

test('missing target advances immediately to the next task', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv();

  const result = executor.enqueuePlan(request(
    { action: 'attack', targetKind: 'animal', species: 'pig' },
    build([voxel()]),
    { action: 'follow' }
  ), env);

  assert.equal(result.accepted, 3);
  assert.equal(executor.getStatus().state, 'building');

  tick(executor, env);

  assert.equal(env.events.placed.length, 1);
  assert.equal(env.events.attacks.length, 0);
  assert.equal(executor.getStatus().state, 'following');
  assert.deepEqual(executor.getMotionDirective(), { type: 'follow' });
});

test('stop clears both active attack and pending construction', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mobs: [{ id: 'mob:1', x: 2, y: 1, z: 0, hp: 100 }]
  });

  executor.enqueuePlan(request(
    attack(),
    build([voxel()])
  ), env);

  executor.stop('取消任务');
  executor.update(10, env);

  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(executor.getStatus().reply, '取消任务');
  assert.equal(env.events.attacks.length, 0);
  assert.equal(env.events.placed.length, 0);
  assert.deepEqual(executor.getMotionDirective(), { type: 'none' });
});

test('onBlockEdit cancellation stops catch-up placement without losing undo', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv();

  const notify = env.onBlockEdit;

  env.onBlockEdit = (...args) => {
    notify(...args);
    executor.stop('编辑回调取消');
  };

  executor.enqueuePlan(request(
    build([line([-2, 0, 0], [2, 0, 0])]),
    { action: 'guard' }
  ), env);

  executor.update(10, env);

  assert.equal(env.events.placed.length, 1);
  assert.equal(env.events.edits.length, 1);
  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(executor.getStatus().reply, '编辑回调取消');
  assert.deepEqual(executor.getStatus().progress, { done: 0, total: 0 });
  assert.equal(executor.getStatus().canUndo, true);

  assert.ok(!env.events.speech.some(text => /完工|施工结束/u.test(text)));

  executor.update(10, env);

  assert.equal(env.events.placed.length, 1);

  env.onBlockEdit = notify;

  assert.equal(executor.undoLastBuild(env).removed, 1);
});

test('onBlockEdit replacement preserves the new task and its progress', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv();

  const notify = env.onBlockEdit;

  env.onBlockEdit = (...args) => {
    notify(...args);
    env.onBlockEdit = notify;

    executor.enqueuePlan(request(
      build([voxel(1), voxel(2)], 'tree')
    ), env);
  };

  executor.enqueuePlan(request(
    build([voxel(-2), voxel(-1), voxel()]),
    { action: 'guard' }
  ), env);

  executor.update(10, env);

  assert.equal(env.events.placed.length, 1);
  assert.equal(executor.getStatus().state, 'building');
  assert.deepEqual(executor.getStatus().progress, { done: 0, total: 2 });
  assert.equal(executor.getStatus().reply, '收到！');

  tick(executor, env, 2);

  assert.deepEqual(env.events.placed.map(block => block.material), [
    'stone', 'tree', 'tree'
  ]);

  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(executor.getStatus().undoCount, 2);
});

test('onPlaceBlock cancellation prevents notification and further placement', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mode: 'survival',
    inventory: { stone: 4 }
  });

  const place = env.onPlaceBlock;

  env.onPlaceBlock = (...args) => {
    const success = place(...args);

    executor.stop('放置回调取消');

    return success;
  };

  executor.enqueuePlan(request(
    build([line([-1, 0, 0], [1, 0, 0])]),
    { action: 'follow' }
  ), env);

  executor.update(10, env);

  assert.equal(env.events.placed.length, 1);
  assert.equal(env.events.edits.length, 0);
  assert.equal(env.inventory.stone, 3);
  assert.equal(env.events.consumed.length, 1);
  assert.equal(executor.getStatus().canUndo, true);
  assert.equal(executor.getStatus().reply, '放置回调取消');
  assert.equal(executor.getStatus().state, 'idle');
  assert.deepEqual(executor.getStatus().progress, { done: 0, total: 0 });

  assert.equal(executor.undoLastBuild(env).removed, 1);
  assert.equal(env.inventory.stone, 3);
});

test('onConsumeInventory cancellation aborts placement and rolls back reservation', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mode: 'survival',
    inventory: { stone: 3 }
  });

  const consume = env.onConsumeInventory;

  env.onConsumeInventory = (...args) => {
    const rollback = consume(...args);

    executor.stop('库存回调取消');

    return rollback;
  };

  executor.enqueuePlan(request(
    build([voxel(), voxel(1)]),
    { action: 'guard' }
  ), env);

  executor.update(10, env);

  assert.equal(env.inventory.stone, 3);
  assert.equal(env.events.reservations.length, 1);
  assert.equal(env.events.rollbacks.length, 1);
  assert.equal(env.events.consumed.length, 0);

  assert.equal(env.events.placed.length, 0);
  assert.equal(env.events.edits.length, 0);
  assert.equal(executor.getStatus().canUndo, false);
  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(executor.getStatus().reply, '库存回调取消');
  assert.deepEqual(executor.getStatus().progress, { done: 0, total: 0 });
});

test('onConsumeInventory replacement cannot continue the previous builder', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mode: 'survival',
    inventory: { stone: 2, tree: 1 }
  });

  const consume = env.onConsumeInventory;

  env.onConsumeInventory = (...args) => {
    const rollback = consume(...args);

    env.onConsumeInventory = consume;

    executor.enqueuePlan(request(
      build([voxel(2)], 'tree')
    ), env);

    return rollback;
  };

  executor.enqueuePlan(request(
    build([voxel(), voxel(1)])
  ), env);

  executor.update(10, env);

  assert.equal(env.inventory.stone, 2);
  assert.equal(env.events.placed.length, 0);
  assert.deepEqual(executor.getStatus().progress, { done: 0, total: 1 });

  tick(executor, env);

  assert.equal(env.events.placed.length, 1);
  assert.equal(env.events.placed[0].material, 'tree');
  assert.equal(env.inventory.tree, 0);
});

test('onAttackTarget cancellation cannot emit completion or activate queued work', () => {
  const executor = new FeiyuTaskExecutor();

  const target = { id: 'a', x: 1, y: 1, z: 0, hp: 15 };

  const env = makeEnv({
    mobs: [target],

    onAttackTarget(entity, damage) {
      entity.hp -= damage;
      executor.stop('攻击回调取消');
    }
  });

  executor.enqueuePlan(request(
    attack(),
    build([voxel()])
  ), env);

  executor.update(1, env);

  assert.equal(target.hp, 0);
  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(executor.getStatus().reply, '攻击回调取消');
  assert.deepEqual(executor.getStatus().progress, { done: 0, total: 0 });
  assert.deepEqual(executor.getMotionDirective(), { type: 'none' });

  assert.ok(!env.events.speech.some(text => /搞定/u.test(text)));

  executor.update(10, env);

  assert.equal(env.events.placed.length, 0);
});

test('onAttackTarget replacement preserves the newly activated build', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mobs: [{ id: 'a', x: 1, y: 1, z: 0, hp: 15 }],

    onAttackTarget(target) {
      target.hp = 0;

      executor.enqueuePlan(request(
        build([voxel(), voxel(1)], 'tree')
      ), env);
    }
  });

  executor.enqueuePlan(request(
    attack(),
    { action: 'guard' }
  ), env);

  executor.update(1, env);

  assert.equal(executor.getStatus().state, 'building');
  assert.deepEqual(executor.getStatus().progress, { done: 0, total: 2 });
  assert.equal(executor.getStatus().reply, '收到！');
  assert.equal(env.events.placed.length, 0);

  tick(executor, env, 2);

  assert.equal(env.events.placed.length, 2);
  assert.equal(executor.getStatus().state, 'idle');
});

test('onSpeech cancellation at enqueue prevents activation of the cancelled plan', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    onSpeech() {
      executor.stop('说话时取消');
    }
  });

  executor.enqueuePlan(request(
    build([voxel()]),
    { action: 'follow' }
  ), env);

  executor.update(10, env);

  assert.equal(executor.getStatus().reply, '说话时取消');
  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(env.events.placed.length, 0);
  assert.deepEqual(executor.getMotionDirective(), { type: 'none' });
});

test('onSpeech cancellation at completion does not advance the old queue', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv();

  env.onSpeech = text => {
    env.events.speech.push(text);

    if (/完工/u.test(text)) executor.stop('完工时取消');
  };

  executor.enqueuePlan(request(
    build([voxel()]),
    { action: 'follow' }
  ), env);

  tick(executor, env);

  assert.equal(env.events.placed.length, 1);
  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(executor.getStatus().reply, '完工时取消');
  assert.deepEqual(executor.getStatus().progress, { done: 0, total: 0 });
  assert.equal(executor.getStatus().canUndo, true);
});

test('onSpeech replacement at completion retains the replacement posture', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv();

  env.onSpeech = text => {
    env.events.speech.push(text);

    if (/完工/u.test(text)) {
      executor.enqueuePlan({
        reply: '新任务',
        plan: [{ action: 'guard' }]
      }, env);
    }
  };

  executor.enqueuePlan(request(
    build([voxel()]),
    { action: 'follow' }
  ), env);

  tick(executor, env);

  assert.equal(executor.getStatus().state, 'guarding');
  assert.equal(executor.getStatus().reply, '新任务');
  assert.deepEqual(executor.getMotionDirective(), { type: 'guard' });
});

test('cancellation during an immediate missing-target reply stops queued builds', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv();

  env.onSpeech = text => {
    if (/目标不见/u.test(text)) executor.stop('取消后续任务');
  };

  executor.enqueuePlan(request(
    attack(),
    build([voxel()])
  ), env);

  executor.update(10, env);

  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(executor.getStatus().reply, '取消后续任务');
  assert.equal(env.events.placed.length, 0);
});

test('undo cancellation during terrain checks preserves the unprocessed entry', () => {
  for (const method of ['canEditTerrain', 'getTerrainBlockId']) {
    const executor = new FeiyuTaskExecutor();
    const env = makeEnv();
    executor.enqueuePlan(request(build([voxel()])), env);
    tick(executor, env);

    const original = env.world[method];
    env.world[method] = (...args) => {
      executor.stop('撤回检查取消');
      return original.apply(env.world, args);
    };

    const result = executor.undoLastBuild(env);
    env.world[method] = original;

    assert.equal(result.removed, 0);
    assert.equal(env.events.removed.length, 0);
    assert.equal(env.events.edits.length, 1);
    assert.equal(env.world.getTerrainBlockId(0, 1, 2), terrainBlocks.stone.id);
    assert.equal(executor.getStatus().reply, '撤回检查取消');
    assert.equal(executor.getStatus().canUndo, true);
    assert.equal(executor.undoLastBuild(env).removed, 1);
  }
});

test('cancellation during an undo edit preserves remaining entries and stops the queue', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mode: 'survival',
    inventory: { stone: 3 }
  });

  executor.enqueuePlan(request(build([
    line([-1, 0, 0], [1, 0, 0])
  ])), env);

  tick(executor, env, 3);

  assert.equal(env.inventory.stone, 0);

  const notify = env.onBlockEdit;

  env.onBlockEdit = (...args) => {
    notify(...args);
    executor.stop('撤回时取消');
  };

  executor.enqueuePlan(request(
    { action: 'undo_build' },
    { action: 'follow' }
  ), env);

  assert.equal(env.events.removed.length, 1);
  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(executor.getStatus().reply, '撤回时取消');
  assert.equal(executor.getStatus().canUndo, true);

  env.onBlockEdit = notify;

  const remaining = executor.undoLastBuild(env);

  assert.equal(remaining.removed, 2);
  assert.equal(executor.getStatus().canUndo, false);
  assert.equal(env.inventory.stone, 0);
  assert.equal(env.events.rollbacks.length, 0);
});

test('teleport callback cancellation cannot overwrite the stop directive', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    mobs: [{ id: 'a', x: 12, y: 1, z: 0, hp: 15 }],

    onTeleportFallback() {
      executor.stop('传送时取消');
    }
  });

  executor.enqueuePlan(request(
    attack(),
    build([voxel()])
  ), env);

  executor.update(STUCK_TIMEOUT_SECONDS, env);

  assert.equal(executor.getStatus().state, 'idle');
  assert.equal(executor.getStatus().reply, '传送时取消');
  assert.deepEqual(executor.getMotionDirective(), { type: 'none' });

  executor.update(10, env);

  assert.equal(env.events.placed.length, 0);
  assert.equal(env.events.attacks.length, 0);
});

test('status and movement position snapshots cannot mutate executor state', () => {
  const executor = new FeiyuTaskExecutor();

  const env = makeEnv({
    playerPos: { x: 12, y: 1, z: 0 }
  });

  executor.enqueuePlan(request(build([voxel()])), env);
  executor.update(0.1, env);

  const status = executor.getStatus();
  const motion = executor.getMotionDirective();

  status.progress.done = 999;
  motion.position.x = 999;

  assert.equal(executor.getStatus().progress.done, 0);
  assert.notEqual(executor.getMotionDirective().position.x, 999);
});

test('negative and non-finite dt do not grant free build ticks', () => {
  const executor = new FeiyuTaskExecutor();
  const env = makeEnv();

  executor.enqueuePlan(request(build([voxel()])), env);

  executor.update(-5, env);
  executor.update(NaN, env);
  executor.update(Infinity, env);
  executor.update(0, env);

  assert.equal(env.events.placed.length, 0);

  tick(executor, env);

  assert.equal(env.events.placed.length, 1);
  assert.equal(executor.getStatus().state, 'idle');
});
