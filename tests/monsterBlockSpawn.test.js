import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MONSTER_BLOCK_ACTIVATION_RADIUS,
  MONSTER_BLOCK_SPAWN_INTERVAL,
  MONSTER_BLOCK_SPAWN_LIMIT,
  MONSTER_BLOCK_SPAWN_RADIUS,
  MonsterBlockSpawner
} from '../scripts/monsterBlockSpawn.js';

const AIR = 0;
const CLOUD = 9;
const STONE = 1;
const source = { x: 0, y: 4, z: 0 };
const nearbyPlayer = { position: { x: 0, y: 20, z: 0 }, isDead: false };

function openWorld(overrides = {}) {
  return (x, y, z) => overrides[`${x},${y},${z}`] ?? AIR;
}

function makeMobs(count, position = { x: 1, y: 5, z: 1 }) {
  return Array.from({ length: count }, () => ({
    position: { ...position },
    isDead: false
  }));
}

function run(spawner, seconds, state) {
  return spawner.update(seconds, {
    sources: [source],
    players: [nearbyPlayer],
    mobs: [],
    getBlockId: openWorld(),
    worldHeight: 16,
    spawn: () => true,
    ...state
  });
}

test('spawn-rule constants expose the shared 50/12/4/5 contract', () => {
  assert.equal(MONSTER_BLOCK_ACTIVATION_RADIUS, 50);
  assert.equal(MONSTER_BLOCK_SPAWN_RADIUS, 12);
  assert.equal(MONSTER_BLOCK_SPAWN_LIMIT, 4);
  assert.equal(MONSTER_BLOCK_SPAWN_INTERVAL, 5);
});

test('MB-03: terrain must be open through the full column above the source', () => {
  const spawner = new MonsterBlockSpawner();
  let calls = 0;
  const spawn = (spawnSource) => {
    assert.deepEqual(spawnSource, source);
    calls++;
    return true;
  };

  assert.equal(run(spawner, 4, { spawn }), false);
  assert.equal(
    run(spawner, 1, {
      getBlockId: openWorld({ '0,15,0': STONE }),
      spawn
    }),
    false
  );
  assert.equal(run(spawner, 4.99, { spawn }), false);
  assert.equal(calls, 0);
  assert.equal(run(spawner, 0.01, { spawn }), true);
  assert.equal(calls, 1);

  const cloudColumn = new MonsterBlockSpawner();
  let cloudCalls = 0;
  assert.equal(
    run(cloudColumn, 5, {
      getBlockId: openWorld({
        '0,5,0': CLOUD,
        '0,10,0': CLOUD,
        '0,15,0': CLOUD
      }),
      spawn: () => {
        cloudCalls++;
        return true;
      }
    }),
    true
  );
  assert.equal(cloudCalls, 1);
});

test('MB-03: unknown terrain pauses without consuming time, while known covers block', () => {
  const unknown = new MonsterBlockSpawner();
  assert.equal(run(unknown, 4), false);
  assert.equal(
    run(unknown, 1, {
      getBlockId: (x, y, z) =>
        x === 0 && y === 9 && z === 0 ? null : AIR
    }),
    false
  );
  assert.equal(run(unknown, 0.99), false);
  assert.equal(run(unknown, 0.01), true);

  const coverAfterUnknown = new MonsterBlockSpawner();
  assert.equal(run(coverAfterUnknown, 4), false);
  assert.equal(
    run(coverAfterUnknown, 1, {
      getBlockId: (x, y, z) => {
        if (x !== 0 || z !== 0 || y === 10) return AIR;
        if (y === 9) return null;
        return y === 11 ? STONE : AIR;
      }
    }),
    false
  );
  assert.equal(run(coverAfterUnknown, 1), false);
  assert.equal(run(coverAfterUnknown, 4), true);

  const outsideWorld = new MonsterBlockSpawner();
  const reads = [];
  assert.equal(
    run(outsideWorld, 5, {
      getBlockId: (x, y, z) => {
        reads.push(y);
        return AIR;
      },
      worldHeight: 4
    }),
    false
  );
  assert.deepEqual(reads, []);

  for (const worldHeight of [null, 0, 4.5]) {
    const invalidHeight = new MonsterBlockSpawner();
    assert.equal(run(invalidHeight, 5, { worldHeight }), false);
  }
});

test('MB-04: activation uses living active players at horizontal radius 50 inclusive', () => {
  const cases = [
    { name: 'inclusive boundary', position: { x: 50, y: 100, z: 0 }, expected: true },
    { name: 'vertical distance does not matter', position: { x: 14, y: 100, z: 0 }, expected: true },
    { name: 'outside boundary', position: { x: 50.001, z: 0 }, expected: false },
    { name: 'diagonal outside boundary', position: { x: 36, y: 0, z: 36 }, expected: false },
    { name: 'dead flag', position: { x: 2, y: 5, z: 0 }, isDead: true, expected: false },
    { name: 'dead state', position: { x: 2, y: 5, z: 0 }, state: 'dead', expected: false },
    { name: 'inactive', position: { x: 2, y: 5, z: 0 }, isActive: false, expected: false }
  ];

  for (const entry of cases) {
    const spawner = new MonsterBlockSpawner();
    const player = {
      position: {
        x: entry.position.x,
        y: entry.position.y ?? 5,
        z: entry.position.z ?? 0
      },
      isDead: entry.isDead ?? false,
      isActive: entry.isActive
    };
    if (entry.state) player.state = entry.state;
    assert.equal(
      run(spawner, 5, { players: [player], spawn: () => true }),
      entry.expected,
      entry.name
    );
  }

  const diagonal = new MonsterBlockSpawner();
  assert.equal(
    run(diagonal, 5, {
      players: [
        {
          position: { x: Math.hypot(12, 12), y: 0, z: 12 },
          isActive: true,
          isDead: false
        }
      ]
    }),
    true
  );

  const reset = new MonsterBlockSpawner();
  assert.equal(run(reset, 4), false);
  assert.equal(run(reset, 1, { players: [] }), false);
  assert.equal(run(reset, 4.99), false);
  assert.equal(run(reset, 0.01), true);
});

test('MB-04: the four-mob cap is a live-enemy count in a 3D sphere at radius 12 inclusive', () => {
  const noSpawn = () => {
    assert.fail('a capped source must not call spawn');
  };

  for (const position of [
    { x: 12, y: 4, z: 0 },
    { x: -12, y: 4, z: 0 },
    { x: 0, y: -8, z: 0 },
    { x: 0, y: 4, z: -12 },
    { x: Math.hypot(6, 6), y: 4 + 6, z: 6 }
  ]) {
    const spawner = new MonsterBlockSpawner();
    const mobs = [
      ...makeMobs(3),
      { position, isDead: false }
    ];
    assert.equal(run(spawner, 5, { mobs, spawn: noSpawn }), false);
  }

  const sphereNotCube = new MonsterBlockSpawner();
  const outside = makeMobs(4, { x: 9, y: 8, z: 8 });
  assert.equal(run(sphereNotCube, 5, { mobs: outside }), true);

  const livingOnly = new MonsterBlockSpawner();
  const deadMobs = [
    { position: { x: 1, y: 5, z: 1 }, isDead: true },
    { position: { x: 2, y: 5, z: 1 }, state: 'dead' },
    { position: { x: 3, y: 5, z: 1 }, isDead: false }
  ];
  assert.equal(run(livingOnly, 5, { mobs: deadMobs }), true);

  const threeLiving = new MonsterBlockSpawner();
  assert.equal(run(threeLiving, 5, { mobs: makeMobs(3) }), true);
});

test('MB-04: capped sources reset their timer without consuming or catching up time', () => {
  const spawner = new MonsterBlockSpawner();
  let calls = 0;
  const spawn = () => {
    calls++;
    return true;
  };

  assert.equal(run(spawner, 4, { spawn }), false);
  assert.equal(run(spawner, 1, { mobs: makeMobs(4), spawn }), false);
  assert.equal(calls, 0);
  assert.equal(run(spawner, 4.99, { spawn }), false);
  assert.equal(run(spawner, 0.01, { spawn }), true);
  assert.equal(calls, 1);

  const late = new MonsterBlockSpawner();
  assert.equal(run(late, 20, { spawn }), true);
  assert.equal(calls, 2);
  assert.equal(run(late, 4.99, { spawn }), false);
  assert.equal(run(late, 0.01, { spawn }), true);
  assert.equal(calls, 3);
});

test('MB-04: the clock is continuous, one-shot, and a failed attempt starts a new period', () => {
  const frames = new MonsterBlockSpawner();
  let frameCalls = 0;
  const frameSpawn = () => {
    frameCalls++;
    return true;
  };

  for (let frame = 0; frame < 299; frame++) {
    assert.equal(run(frames, 1 / 60, { spawn: frameSpawn }), false);
  }
  assert.equal(run(frames, 1 / 60, { spawn: frameSpawn }), true);
  assert.equal(frameCalls, 1);
  assert.equal(run(frames, 4.99, { spawn: frameSpawn }), false);
  assert.equal(run(frames, 0.01, { spawn: frameSpawn }), true);
  assert.equal(frameCalls, 2);

  const failed = new MonsterBlockSpawner();
  let attempts = 0;
  const reject = () => {
    attempts++;
    return false;
  };
  assert.equal(run(failed, 5, { spawn: reject }), false);
  assert.equal(attempts, 1);
  assert.equal(run(failed, 4.99, { spawn: reject }), false);
  assert.equal(run(failed, 0.01, { spawn: reject }), false);
  assert.equal(attempts, 2);
});

test('same-frame successful spawns are visible to adjacent blocks through the shared mobs array', () => {
  const spawner = new MonsterBlockSpawner();
  const other = { x: 1, y: 4, z: 0 };
  const calls = [];
  const mobs = makeMobs(3);
  const spawn = (spawnSource) => {
    calls.push(spawnSource);
    mobs.push({
      position: { x: spawnSource.x + 0.5, y: spawnSource.y + 1, z: 0.5 },
      isDead: false
    });
    return true;
  };

  assert.equal(
    run(spawner, 5, { sources: [source, other], mobs, spawn }),
    true
  );
  assert.deepEqual(calls, [source]);
  assert.equal(mobs.length, 4);
});

test('stale and duplicate sources cannot resume old timers or double-tick a block', () => {
  const spawner = new MonsterBlockSpawner();
  let calls = 0;
  const spawn = () => {
    calls++;
    return true;
  };

  assert.equal(run(spawner, 4, { spawn }), false);
  assert.equal(
    spawner.update(1, {
      sources: [],
      players: [nearbyPlayer],
      mobs: [],
      getBlockId: openWorld(),
      worldHeight: 16,
      spawn
    }),
    false
  );
  assert.equal(run(spawner, 1, { spawn }), false);
  assert.equal(run(spawner, 4, { spawn }), true);
  assert.equal(calls, 1);

  const duplicate = new MonsterBlockSpawner();
  let duplicateCalls = 0;
  assert.equal(
    run(duplicate, 5, {
      sources: [source, { ...source }],
      spawn: () => {
        duplicateCalls++;
        return true;
      }
    }),
    true
  );
  assert.equal(duplicateCalls, 1);
});

test('MB-03: invalidateColumn resets that column without disturbing other columns', () => {
  const spawner = new MonsterBlockSpawner();
  const east = { x: 8, y: 4, z: 0 };
  let calls = 0;
  const spawn = () => {
    calls++;
    return true;
  };

  assert.equal(run(spawner, 4, { spawn }), false);
  spawner.invalidateColumn(0, 0);
  assert.equal(run(spawner, 4.99, { spawn }), false);
  assert.equal(run(spawner, 0.01, { spawn }), true);
  assert.equal(calls, 1);

  const columns = new MonsterBlockSpawner();
  assert.equal(run(columns, 4, { sources: [source, east], spawn }), false);
  columns.invalidateColumn(0, 0);
  assert.equal(run(columns, 1, { sources: [source, east], spawn }), true);
  assert.equal(calls, 2);
});

test('reset clears every timer and malformed updates do not create attempts', () => {
  const spawner = new MonsterBlockSpawner();
  let calls = 0;
  const spawn = () => {
    calls++;
    return true;
  };

  assert.equal(run(spawner, 4, { spawn }), false);
  spawner.reset();
  assert.equal(run(spawner, 4.99, { spawn }), false);
  assert.equal(run(spawner, 0.01, { spawn }), true);
  assert.equal(calls, 1);
  for (const dt of [0, -1, NaN, Infinity]) {
    assert.equal(run(spawner, dt, { spawn }), false);
  }
  assert.equal(calls, 1);
});

test('a periodic scan waits a full period after it observes a new source or cleared cover', () => {
  const spawner = new MonsterBlockSpawner();
  const state = { sampleAtEnd: true };
  assert.equal(run(spawner, 0.25, state), false);
  assert.equal(run(spawner, 4.75, state), false);
  assert.equal(run(spawner, 0.25, state), true);
  assert.equal(run(spawner, 1, { ...state, getBlockId: openWorld({ '0,15,0': STONE }) }), false);
  assert.equal(run(spawner, 0.25, state), false);
  assert.equal(run(spawner, 4.75, state), false);
  assert.equal(run(spawner, 0.25, state), true);
});
