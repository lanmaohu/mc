import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { terrainBlocks } from '../scripts/voxelTerrain.js';

import {
  HARVEST_RESOURCES,
  HARVEST_RESOURCE_NAMES,
  HARVEST_MAX_COUNT
} from '../scripts/feiyuAi/harvestRules.js';

import {
  FEIYU_QUICK_COMMANDS,
  parseFeiyuLocal
} from '../scripts/feiyuAi/planner.js';

import { WorldPerception } from '../scripts/feiyuAi/worldPerception.js';
import { FeiyuTaskExecutor } from '../scripts/feiyuAi/executor.js';
import { FeiyuAiController } from '../scripts/feiyuAi/controller.js';
import { HostGatherRunner } from '../scripts/feiyuAi/hostGatherRunner.js';
import { createFeiyuAiPanel } from '../scripts/feiyuAi/panel.js';

const AIR = terrainBlocks.empty.id;
const ORIGIN = Object.freeze({ x: 0, y: 10, z: 0 });
const OWNER = Object.freeze({ x: -1, y: 11.5, z: 0 });

const mpSource = readFileSync(
  new URL('../scripts/multiplayer/mpClient.js', import.meta.url),
  'utf8'
);

const mainSource = readFileSync(
  new URL('../scripts/main.js', import.meta.url),
  'utf8'
);

const panelSource = readFileSync(
  new URL('../scripts/feiyuAi/panel.js', import.meta.url),
  'utf8'
);

function key(x, y, z) {
  return `${x},${y},${z}`;
}

function plan(...steps) {
  return {
    reply: '收到！',
    plan: steps
  };
}

function gather(resource, count = 1) {
  return { action: 'gather', resource, count };
}

function makeWorld() {
  const blocks = new Map();
  const protectedCells = new Set();
  const removals = [];
  const placements = [];

  return {
    blocks,
    protectedCells,
    removals,
    placements,
    chunkSize: { width: 16, height: 32 },

    getTerrainBlockId(x, y, z) {
      if (y < 0 || y >= 32) return null;
      return blocks.get(key(x, y, z)) ?? AIR;
    },

    canEditTerrain(x, y, z) {
      return y > 0 &&
        y < 32 &&
        !protectedCells.has(key(x, y, z));
    },

    removeBlock(x, y, z) {
      const address = key(x, y, z);

      if (!this.canEditTerrain(x, y, z) || !blocks.has(address)) {
        return false;
      }

      removals.push({ x, y, z, blockId: blocks.get(address) });
      blocks.delete(address);

      return true;
    },

    addBlock(x, y, z, blockId) {
      if (!this.canEditTerrain(x, y, z)) return false;

      placements.push({ x, y, z, blockId });
      blocks.set(key(x, y, z), blockId);

      return true;
    }
  };
}

// Resolve resource-to-voxel mappings through the approved perception
// API rather than duplicating the production resource ID table.
const resourceBlocks = new Map();

function blockFor(resource) {
  if (resourceBlocks.has(resource)) return resourceBlocks.get(resource);

  const ids = new Set(
    Object.values(terrainBlocks)
      .map(block => block?.id)
      .filter(id => Number.isSafeInteger(id) && id !== AIR)
  );

  const perception = new WorldPerception();

  for (const id of ids) {
    const getBlockId = (x, y, z) =>
      x === 2 && y === 10 && z === 0 ? id : AIR;

    const env = {
      feiyuPos: ORIGIN,
      ownerPos: OWNER,
      players: [],
      mobs: [],
      height: 32,
      worldHeight: 32,
      chunkHeight: 32,
      getBlockId,
      canEdit: () => true,
      isProtectedCell: () => false
    };

    const scan = perception.scanForResource(
      env,
      ORIGIN,
      resource,
      { radii: [3], maxChecks: 4000 }
    );

    const candidate = scan.candidates.find(cell =>
      cell.x === 2 &&
      cell.y === 10 &&
      cell.z === 0 &&
      cell.resource === resource
    );

    if (candidate) {
      resourceBlocks.set(resource, id);
      return id;
    }
  }

  assert.fail(`No harvestable terrain block found for ${resource}`);
}

function seed(world, resource, x = 2, z = 0) {
  const blockId = blockFor(resource);
  world.blocks.set(key(x, 10, z), blockId);
  return blockId;
}

function runUntil(tick, predicate, limit = 100) {
  for (let i = 0; i < limit; i++) {
    if (predicate()) return;
    tick();
  }

  assert.ok(predicate(), 'Expected transition did not occur');
}

function makeExecutorFixture() {
  const executor = new FeiyuTaskExecutor();
  const world = makeWorld();
  const speech = [];
  const edits = [];

  const inventory = Object.fromEntries(
    HARVEST_RESOURCES.map(resource => [resource, 0])
  );

  const env = {
    world,
    inventory,
    feiyuPos: { ...ORIGIN },
    playerPos: { ...OWNER },
    playerHeight: 1.8,
    mode: 'solo',
    feiyuMode: 'peaceful',
    mobs: [],
    players: [],
    onSpeech: text => speech.push(text),
    onBlockEdit: (...args) => edits.push(args)
  };

  return {
    executor,
    world,
    env,
    inventory,
    speech,
    edits,
    tick: () => executor.update(0.25, env)
  };
}

function makeControllerFixture({ online = false, guest = false } = {}) {
  const world = makeWorld();
  const directives = [];
  const messages = [];
  const taskMessages = [];
  const aiMessages = [];
  const renders = [];
  const credits = [];

  let now = 10000;
  let opened = false;
  let callbacks;

  const player = {
    playerName: 'ALICE',
    position: { ...OWNER },
    height: 1.8,
    radius: 0.3,
    yaw: 0,
    isDead: false,
    interactionModalOpen: false,
    inventory: Object.fromEntries(
      HARVEST_RESOURCES.map(resource => [resource, 0])
    ),

    startPlaying() {},

    setInteractionModalOpen(value) {
      this.interactionModalOpen = value;
    },

    addResource(resource, count) {
      credits.push({ resource, count });
      this.inventory[resource] += count;
      return true;
    }
  };

  const feiyu = {
    ownerKey: 'ALICE',
    own: {
      hp: 100,
      position: { ...ORIGIN },
      mode: 'peaceful',
      yaw: 0
    },

    setTaskDirective(ownerKey, directive) {
      directives.push({
        ownerKey,
        directive: structuredClone(directive)
      });
    }
  };

  const mpClient = {
    connected: online,
    solo: !online,
    selfId: 'alice-connection',
    hostId: 'host-connection',
    accountGame: online
      ? { guest, room: 'room-a', ended: false }
      : null,
    worldMode: 'survival',
    remotePlayersMap: new Map(),

    sendFeiyuAi(payload) {
      aiMessages.push(structuredClone(payload));
      return true;
    },

    sendFeiyuTask(payload) {
      taskMessages.push(structuredClone(payload));
      return true;
    }
  };

  const mobManager = { mobs: [], animals: new Map() };

  const controller = new FeiyuAiController({
    player,
    world,
    feiyu,
    mobManager,
    mpClient,
    now: () => now,

    createPanel(options) {
      callbacks = options;

      return {
        open() { opened = true; },
        close() { opened = false; },
        isOpen() { return opened; },
        clearLog() { messages.length = 0; },

        appendMessage(role, text, meta) {
          messages.push({ role, text, meta });
        },

        render(view) {
          renders.push(structuredClone(view));
        }
      };
    }
  });

  return {
    controller,
    player,
    world,
    feiyu,
    mobManager,
    mpClient,
    directives,
    messages,
    taskMessages,
    aiMessages,
    renders,
    credits,
    callbacks,
    view: () => renders.at(-1),

    tick(dt = 0.25) {
      now += dt * 1000;
      controller.update(dt);
    }
  };
}

function submitOnlinePlan(f, ...steps) {
  f.controller.aiEnabled = true;
  f.controller.aiRemaining = 10;

  assert.equal(f.controller.submit('挖 20 石头'), true);

  const command = f.aiMessages.at(-1);

  assert.equal(command.action, 'command');
  assert.equal(f.controller.receive({
    type: 'feiyu_ai',
    action: 'command',
    requestId: command.requestId,
    ...plan(...steps)
  }), true);
}

function makeHostFixture({ now, onExhausted } = {}) {
  const world = makeWorld();
  const sent = [];
  const directives = [];
  const particles = [];

  const companions = new Map([
    ['ALICE', {
      hp: 100,
      position: { ...ORIGIN },
      mode: 'peaceful'
    }],
    ['BOB', {
      hp: 100,
      position: { x: 12, y: 10, z: 0 },
      mode: 'peaceful'
    }]
  ]);

  const owners = new Map([
    ['ALICE', {
      id: 'a',
      position: { ...OWNER },
      height: 1.8,
      isDead: false
    }],
    ['BOB', {
      id: 'b',
      position: { x: 11, y: 11.5, z: 0 },
      height: 1.8,
      isDead: false
    }]
  ]);

  const player = {
    playerName: 'ALICE',
    position: { ...OWNER },
    inventory: {}
  };

  const feiyu = {
    ownerKey: 'ALICE',
    own: companions.get('ALICE'),
    companions,

    setTaskDirective(ownerKey, directive) {
      directives.push({
        ownerKey,
        directive: structuredClone(directive)
      });
    }
  };

  const mpClient = {
    connected: true,
    host: true,
    selfId: 'host-connection',

    canSimulateFeiyu() {
      return this.host;
    },

    sendFeiyuHarvest(payload) {
      sent.push(structuredClone(payload));
      return true;
    }
  };

  const mobManager = { mobs: [] };

  const runner = new HostGatherRunner({
    world,
    player,
    feiyu,
    mpClient,
    mobManager,
    now,
    onExhausted,
    getOwners: () => owners,
    toolEffects: {
      spawnBlockBreakParticles(...args) {
        particles.push(args);
      }
    }
  });

  return {
    runner,
    world,
    player,
    mpClient,
    mobManager,
    companions,
    owners,
    directives,
    sent,
    particles,
    tick: () => runner.update(0.25)
  };
}

function sync(ownerKey, taskId, resource, extra = {}) {
  return {
    type: 'feiyu_task_sync',
    ownerKey,
    hostId: 'host-connection',
    state: 'running',
    revision: 1,
    queue: [],
    activeTask: {
      ...gather(resource, 3),
      taskId,
      target: 3,
      earned: 0
    },
    ...extra
  };
}

test('V2 exposes exactly six approved harvest resources', () => {
  assert.equal(HARVEST_RESOURCES.length, 6);

  for (const resource of HARVEST_RESOURCES) {
    assert.ok(HARVEST_RESOURCE_NAMES[resource]);
    assert.ok(Number.isSafeInteger(blockFor(resource)));
  }
});

for (const resource of HARVEST_RESOURCES) {
  test(`offline executor harvests ${resource} and credits exactly once`, () => {
    const f = makeExecutorFixture();

    seed(f.world, resource);

    const accepted = f.executor.enqueuePlan(
      plan(gather(resource)),
      f.env
    );

    assert.equal(accepted.ok, true);
    assert.equal(accepted.accepted, 1);

    const initial = f.executor.getStatus();

    assert.equal(initial.state, 'gathering');
    assert.equal(initial.resource, resource);
    assert.deepEqual(initial.progress, { done: 0, total: 1 });
    assert.equal(initial.queueLength, 0);

    runUntil(f.tick, () => f.inventory[resource] === 1);

    assert.equal(f.world.removals.length, 1);
    assert.equal(f.world.getTerrainBlockId(2, 10, 0), AIR);

    assert.deepEqual(f.edits, [
      [2, 10, 0, AIR]
    ]);

    runUntil(f.tick, () => f.executor.state === 'idle');

    for (let i = 0; i < 10; i++) f.tick();

    assert.equal(f.inventory[resource], 1);
    assert.equal(f.world.removals.length, 1);
  });

  test(`offline controller credits ${resource} through player.addResource`, () => {
    const f = makeControllerFixture();
    const name = HARVEST_RESOURCE_NAMES[resource];

    seed(f.world, resource);

    const commands = [
      `采集1个${name}`,
      `采集1${name}`,
      `采1${name}`,
      `挖1${name}`
    ];

    const command = commands.find(text => {
      const parsed = parseFeiyuLocal(text, {});

      return parsed.plan.some(step =>
        step.action === 'gather' &&
        step.resource === resource &&
        step.count === 1
      );
    });

    assert.ok(command, `Local planner should recognize ${name}`);
    assert.equal(f.controller.submit(command), true);

    runUntil(f.tick, () => f.credits.length === 1);

    assert.deepEqual(f.credits, [{ resource, count: 1 }]);
    assert.equal(f.player.inventory[resource], 1);
    assert.equal(f.aiMessages.length, 0);
    assert.equal(f.taskMessages.length, 0);
    assert.match(f.view().lastCreditText, /\+1，已放入你的背包/);
  });
}

test('earned survives concurrent owner spending, pause and resume', () => {
  const f = makeExecutorFixture();
  const [resource, next] = HARVEST_RESOURCES;

  seed(f.world, resource);
  seed(f.world, resource, 2, 1);

  f.env.onGatherCredit = (key, count) => {
    f.inventory[key] += count;

    // An unrelated owner action spends the new material immediately.
    f.inventory[key] -= count;
    return true;
  };

  f.executor.enqueuePlan(plan(
    gather(resource, 2),
    gather(next, 5),
    { action: 'guard' }
  ), f.env);

  runUntil(f.tick, () => f.world.removals.length === 1);

  assert.equal(f.inventory[resource], 0);
  assert.equal(f.executor.getStatus().progress.done, 1);
  assert.equal(f.executor.getStatus().queueLength, 2);

  const skill = f.executor.gatherSkill;
  const id = f.executor.active.taskId;

  f.executor.enqueuePlan(plan({ action: 'pause' }), f.env);

  assert.equal(f.executor.state, 'paused');
  assert.equal(f.executor.getStatus().canResume, true);
  assert.deepEqual(f.executor.getMotionDirective(), { type: 'none' });

  for (let i = 0; i < 30; i++) f.tick();

  assert.equal(f.world.removals.length, 1);
  assert.equal(f.executor.getStatus().progress.done, 1);

  f.executor.enqueuePlan(plan({ action: 'status' }), f.env);

  assert.match(f.speech.at(-1), /已暂停/);
  assert.match(f.speech.at(-1), /1\/2/);
  assert.equal(f.executor.gatherSkill, skill);

  f.executor.enqueuePlan(plan({ action: 'resume' }), f.env);

  assert.equal(f.executor.state, 'gathering');
  assert.equal(f.executor.gatherSkill, skill);
  assert.equal(f.executor.active.taskId, id);

  runUntil(f.tick, () => f.world.removals.length === 2);

  assert.equal(f.executor.getStatus().progress.done, 2);
  assert.equal(f.inventory[resource], 0);

  runUntil(f.tick, () => f.executor.getStatus().resource === next);
  assert.equal(f.executor.getStatus().progress.done, 0);

  f.executor.enqueuePlan(plan({ action: 'skip' }), f.env);

  assert.equal(f.executor.state, 'guarding');
  assert.deepEqual(f.executor.getMotionDirective(), { type: 'guard' });
});

test('skip(resource) removes matching pending tasks without restarting active skill', () => {
  const f = makeExecutorFixture();
  const [a, b, c] = HARVEST_RESOURCES;

  f.executor.enqueuePlan(plan(
    gather(a, 3),
    gather(b, 4),
    gather(c, 5),
    gather(b, 6),
    { action: 'stay' }
  ), f.env);

  const skill = f.executor.gatherSkill;

  f.executor.enqueuePlan(plan({
    action: 'skip',
    resource: b
  }), f.env);

  const status = f.executor.getStatus();

  assert.equal(f.executor.gatherSkill, skill);
  assert.equal(status.resource, a);
  assert.equal(status.queueLength, 2);
  assert.equal(status.queue[0].resource, c);
  assert.equal(status.queue[1].action, 'stay');

  status.queue[0].count = 99999;

  assert.equal(f.executor.getStatus().queue[0].count, 5);

  f.executor.enqueuePlan(plan({ action: 'pause' }), f.env);
  f.executor.enqueuePlan(plan({ action: 'skip' }), f.env);

  assert.equal(f.executor.state, 'paused');
  assert.equal(f.executor.getStatus().resource, c);
  assert.equal(f.executor.getStatus().canResume, true);

  f.executor.enqueuePlan(plan({ action: 'resume' }), f.env);

  assert.equal(f.executor.state, 'gathering');
});

test('targeted skip removes only matching gathers waiting behind V1 work', () => {
  const f = makeExecutorFixture();
  const [a, b] = HARVEST_RESOURCES;
  const build = { action: 'build' };
  const attack = { action: 'attack', targetKind: 'mob' };
  const guard = { action: 'guard' };
  const queue = f.executor.queue;

  // These steps have not yet reached _advance's TaskManager handoff.
  f.executor.active = build;
  f.executor.state = 'building';
  f.executor.motion = { type: 'stay' };
  queue.push(gather(a, 20), attack, gather(b, 3), gather(a, 5), guard);

  assert.equal(f.executor.taskManager.getActiveTask(), null);

  const result = f.executor.enqueuePlan(plan({
    action: 'skip',
    resource: a
  }), f.env);

  assert.equal(result.ok, true);
  assert.equal(f.executor.active, build);
  assert.equal(f.executor.state, 'building');
  assert.equal(f.executor.queue, queue);
  assert.deepEqual(queue, [attack, gather(b, 3), guard]);
  assert.deepEqual(f.executor.getMotionDirective(), { type: 'stay' });
  assert.equal(f.executor.gatherSkill, null);

  assert.equal(f.executor.cancelGathering(f.env), true);
  assert.equal(f.executor.active, build);
  assert.deepEqual(queue, [attack, guard]);
  assert.equal(f.executor.cancelGathering(f.env), false);
});

test('leading skip acts on the previous gather before enqueuing new work', () => {
  const f = makeExecutorFixture();
  const [a, b] = HARVEST_RESOURCES;

  f.executor.enqueuePlan(plan(gather(a, 3)), f.env);
  const previousSkill = f.executor.gatherSkill;

  const result = f.executor.enqueuePlan(plan(
    { action: 'skip' },
    gather(b, 20)
  ), f.env);

  assert.equal(result.ok, true);
  assert.equal(result.accepted, 2);
  assert.equal(f.executor.state, 'gathering');
  assert.notEqual(f.executor.gatherSkill, previousSkill);
  assert.equal(f.executor.getStatus().resource, b);
  assert.deepEqual(f.executor.getStatus().progress, { done: 0, total: 20 });
});

test('interleaved controls cannot skip work appearing later in a plan', () => {
  const f = makeExecutorFixture();
  const [a, b] = HARVEST_RESOURCES;

  const result = f.executor.enqueuePlan(plan(
    gather(a, 3),
    { action: 'skip', resource: b },
    gather(b, 4),
    { action: 'pause' },
    { action: 'status' }
  ), f.env);

  assert.equal(result.ok, true);
  assert.equal(result.accepted, 5);

  const status = f.executor.getStatus();

  assert.equal(status.state, 'paused');
  assert.equal(status.resource, a);
  assert.equal(status.queueLength, 1);
  assert.equal(status.queue[0].resource, b);
  assert.equal(status.queue[0].count, 4);
  assert.match(f.speech.at(-1), /暂停/);

  f.executor.enqueuePlan(plan(
    { action: 'resume' },
    { action: 'skip' }
  ), f.env);

  assert.equal(f.executor.state, 'gathering');
  assert.equal(f.executor.getStatus().resource, b);
});

test('stop cancels gather and all pending steps immediately', () => {
  const f = makeExecutorFixture();
  const [a, b] = HARVEST_RESOURCES;

  seed(f.world, a);

  f.executor.enqueuePlan(plan(
    gather(a, 2),
    gather(b, 5),
    { action: 'guard' }
  ), f.env);

  f.executor.update(0.001, f.env);
  f.executor.stop();

  for (let i = 0; i < 20; i++) f.tick();

  assert.equal(f.executor.state, 'idle');
  assert.equal(f.executor.active, null);
  assert.equal(f.executor.gatherSkill, null);
  assert.equal(f.executor.taskManager.getActiveTask(), null);
  assert.deepEqual(f.executor.taskManager.getQueue(), []);
  assert.deepEqual(f.executor.getMotionDirective(), { type: 'none' });
  assert.equal(f.world.removals.length, 0);
  assert.equal(f.inventory[a], 0);
});

test('protected, rejected and no-op removals never produce gather credit', () => {
  const resource = HARVEST_RESOURCES[0];

  for (const variant of ['protected', 'rejected', 'noop']) {
    const f = makeExecutorFixture();

    seed(f.world, resource);

    if (variant === 'protected') {
      f.world.protectedCells.add(key(2, 10, 0));
    } else if (variant === 'rejected') {
      f.env.onRemoveBlock = () => false;
    } else {
      f.env.onRemoveBlock = () => undefined;
    }

    f.executor.enqueuePlan(plan(gather(resource)), f.env);

    for (let i = 0; i < 8; i++) f.tick();

    assert.equal(f.inventory[resource], 0, variant);
    assert.equal(f.world.removals.length, 0, variant);
    assert.equal(f.edits.length, 0, variant);

    f.executor.stop();
  }
});

test('failed gather credit restores the removed terrain block', () => {
  const f = makeExecutorFixture();
  const resource = HARVEST_RESOURCES[0];
  const id = seed(f.world, resource);

  f.env.onGatherCredit = () => false;

  f.executor.enqueuePlan(plan(gather(resource)), f.env);

  runUntil(f.tick, () => f.world.removals.length === 1);

  assert.equal(f.world.getTerrainBlockId(2, 10, 0), id);
  assert.equal(f.inventory[resource], 0);
  assert.equal(f.executor.getStatus().progress.done, 0);
});

test('offline Chinese commands and quick pills require no AI connection', () => {
  const f = makeControllerFixture();

  assert.equal(f.controller.open(), true);
  assert.equal(f.player.interactionModalOpen, true);

  assert.equal(f.controller.submit('采 20 原木'), true);
  assert.equal(f.view().state, 'gathering');
  assert.equal(f.view().progress.total, 20);

  const taskId = f.controller.executor.active.taskId;

  f.controller.submit('暂停');

  assert.equal(f.view().state, 'paused');
  assert.equal(f.view().canResume, true);

  f.controller.submit('查看进度');

  assert.equal(f.controller.executor.active.taskId, taskId);
  assert.equal(f.view().state, 'paused');
  assert.match(f.messages.at(-1).text, /暂停/);

  f.controller.submit('继续');

  assert.equal(f.view().state, 'gathering');

  // Dismissing the command dialog resumes play without losing the
  // non-modal task bubble.
  f.callbacks.onClose();

  assert.equal(f.player.interactionModalOpen, false);
  assert.equal(f.view().state, 'gathering');

  f.controller.submit('跳过');

  assert.equal(f.view().state, 'idle');

  f.controller.submit('挖 20 石头');
  assert.equal(f.view().state, 'gathering');

  f.controller.stop();

  assert.equal(f.view().state, 'idle');
  assert.equal(f.aiMessages.length, 0);
  assert.equal(f.taskMessages.length, 0);
});

test('explicit close and restricted session cancel local gathering', () => {
  const f = makeControllerFixture();

  f.controller.open();
  f.controller.submit('采 20 原木');
  f.controller.close(false);

  assert.equal(f.controller.executor.state, 'idle');
  assert.equal(f.player.interactionModalOpen, false);

  f.controller.submit('挖 20 石头');
  f.player.isDead = true;
  f.tick();

  assert.equal(f.controller.executor.state, 'idle');
  assert.equal(f.controller.executor.taskManager.getActiveTask(), null);
  assert.equal(f.view().available, false);
  assert.equal(f.view().lastCreditText, '');
});

test('close(false) removes gathers behind a build without stopping the build', () => {
  const f = makeControllerFixture();
  const executor = f.controller.executor;
  const resource = HARVEST_RESOURCES[0];
  const guard = { action: 'guard' };

  // A build ready to finish on its next update exercises the real
  // _advance transition without depending on a particular blueprint.
  const build = {
    action: 'build',
    blocks: [],
    index: 0,
    batch: [],
    skipped: 0,
    shortage: new Set()
  };

  executor.active = build;
  executor.state = 'building';
  executor.motion = { type: 'stay' };
  executor.queue.push(gather(resource, 20), guard);

  seed(f.world, resource);
  assert.equal(f.controller.open(), true);
  assert.equal(f.controller.close(false), true);

  assert.equal(executor.active, build);
  assert.equal(executor.state, 'building');
  assert.deepEqual(executor.queue, [guard]);
  assert.equal(executor.taskManager.getActiveTask(), null);

  f.tick();

  assert.equal(executor.state, 'guarding');
  assert.deepEqual(executor.getMotionDirective(), { type: 'guard' });
  assert.equal(executor.gatherSkill, null);
  assert.deepEqual(f.world.removals, []);
  assert.deepEqual(f.credits, []);
});

test('close(false) cancels managed gathers but preserves their V1 tail', () => {
  const f = makeControllerFixture();
  const executor = f.controller.executor;
  const [a, b] = HARVEST_RESOURCES;

  executor.enqueuePlan(plan(
    gather(a, 3),
    gather(b, 4),
    { action: 'guard' }
  ), { feiyuPos: ORIGIN });

  executor.enqueuePlan(plan({ action: 'pause' }));
  assert.equal(executor.state, 'paused');

  f.controller.close(false);

  assert.equal(executor.state, 'guarding');
  assert.equal(executor.gatherSkill, null);
  assert.equal(executor.taskManager.getActiveTask(), null);
  assert.deepEqual(executor.taskManager.getQueue(), []);
  assert.deepEqual(executor.getMotionDirective(), { type: 'guard' });
  assert.deepEqual(f.directives.at(-1).directive, { type: 'guard' });
});

test('close(false) preserves V1 posture until a real restriction occurs', () => {
  const f = makeControllerFixture();

  f.controller.executor.enqueuePlan(plan({ action: 'guard' }));
  f.tick();

  const executor = f.controller.executor;

  assert.equal(executor.state, 'guarding');
  assert.equal(f.controller.close(false), false);
  assert.equal(f.controller.executor, executor);
  assert.equal(executor.state, 'guarding');
  assert.deepEqual(executor.getMotionDirective(), { type: 'guard' });
  assert.deepEqual(f.directives.at(-1).directive, { type: 'guard' });

  f.player.arenaRestricted = true;
  f.controller.close(false);

  assert.equal(executor.state, 'idle');
  assert.notEqual(f.controller.executor, executor);
  assert.equal(f.controller.executor.state, 'idle');
  assert.deepEqual(f.directives.at(-1).directive, { type: 'none' });
});

test('valid-scope close(false) does not cancel V1 build or attack', () => {
  for (const [action, state] of [
    ['build', 'building'],
    ['attack', 'attacking']
  ]) {
    const f = makeControllerFixture();
    const executor = f.controller.executor;
    const active = { action };

    // Isolate the controller's close policy from V1 construction and
    // target acquisition, which are covered by the executor suite.
    executor.active = active;
    executor.state = state;

    assert.equal(f.controller.close(false), false);
    assert.equal(executor.active, active);
    assert.equal(executor.state, state);

    f.mpClient.worldGeneration = 2;
    f.controller.close(false);

    assert.equal(executor.active, null);
    assert.equal(executor.state, 'idle');
  }
});

test('explicit close stops a cached server gather but dismissal does not', () => {
  const f = makeControllerFixture({ online: true, guest: true });

  f.controller.receiveTaskSync(sync('ALICE', 2, HARVEST_RESOURCES[0]));

  assert.equal(f.controller.open(), true);
  assert.equal(f.taskMessages.length, 0);

  f.callbacks.onClose();

  assert.equal(f.view().state, 'gathering');
  assert.equal(f.taskMessages.length, 0);

  assert.equal(f.controller.close(false), false);
  assert.deepEqual(f.taskMessages.map(msg => msg.action), ['stop']);
  assert.equal(f.controller.serverTask, null);
  assert.equal(f.view().state, 'idle');
});

test('close before discovery stops a late owner gather without cancelling V1', () => {
  const resource = HARVEST_RESOURCES[0];

  for (const snapshot of [
    sync('ALICE', 7, resource),
    sync('ALICE', 7, resource, { state: 'paused' }),
    sync('ALICE', 7, resource, {
      state: 'paused',
      activeTask: null,
      queue: [{ ...gather(resource, 20), taskId: 8 }]
    })
  ]) {
    const f = makeControllerFixture({ online: true, guest: true });

    f.controller.receiveTaskSync(sync('ALICE', 1, resource));
    f.player.snowRide = { id: 'sled' };
    f.tick();
    f.player.snowRide = null;

    assert.equal(f.controller.serverTask, null);
    assert.equal(f.controller.open(), true);

    f.controller.executor.enqueuePlan(plan({ action: 'guard' }));

    assert.equal(f.controller.close(false), true);
    assert.equal(f.controller.pendingServerGatherStop, true);
    assert.deepEqual(f.taskMessages.map(msg => msg.action), ['status']);

    assert.equal(f.controller.receiveTaskSync({
      ...snapshot,
      ownerKey: 'BOB'
    }), false);

    assert.equal(f.controller.receiveTaskSync({
      ...snapshot,
      hostId: 'previous-host'
    }), false);

    assert.equal(f.controller.pendingServerGatherStop, true);
    assert.equal(f.taskMessages.length, 1);

    assert.equal(f.controller.receiveTaskSync(snapshot), true);
    assert.deepEqual(
      f.taskMessages.map(msg => msg.action),
      ['status', 'stop']
    );

    assert.equal(typeof f.taskMessages[1].requestId, 'string');
    assert.notEqual(
      f.taskMessages[0].requestId,
      f.taskMessages[1].requestId
    );

    assert.equal(f.controller.pendingServerGatherStop, false);
    assert.equal(f.controller.awaitingTaskStop, true);
    assert.equal(f.controller.serverTask, null);
    assert.equal(f.controller.executor.state, 'guarding');
    assert.equal(f.view().state, 'guarding');

    // Repeated running snapshots cannot restore or stop the queue twice.
    assert.equal(f.controller.receiveTaskSync(snapshot), false);
    assert.equal(f.taskMessages.length, 2);

    assert.equal(f.controller.receiveTaskSync({
      ownerKey: 'ALICE',
      state: 'idle',
      revision: 2
    }), true);

    assert.equal(f.controller.awaitingTaskStop, false);
    assert.equal(f.controller.executor.state, 'guarding');
  }
});

test('deferred server gather stop expires on scope change, submit or idle', () => {
  const resource = HARVEST_RESOURCES[0];

  for (const reset of ['scope', 'submit', 'enqueue', 'idle']) {
    const f = makeControllerFixture({ online: true, guest: true });

    f.controller.open();
    f.controller.close(false);

    assert.equal(f.controller.pendingServerGatherStop, true, reset);

    if (reset === 'scope') {
      f.mpClient.accountGame.room = 'room-b';
      f.tick();
    } else if (reset === 'submit') {
      assert.equal(f.controller.submit('任务状态'), true);
    } else if (reset === 'enqueue') {
      assert.equal(f.controller.submit('挖 20 石头'), true);
      assert.equal(f.taskMessages.at(-1).action, 'enqueue');
    } else {
      assert.equal(f.controller.receiveTaskSync({
        ownerKey: 'ALICE',
        state: 'idle',
        revision: 1
      }), true);
    }

    assert.equal(f.controller.pendingServerGatherStop, false, reset);
    assert.equal(f.controller.receiveTaskSync(sync('ALICE', 9, resource, {
      revision: 2
    })), true);

    assert.equal(f.view().state, 'gathering', reset);
    assert.equal(
      f.taskMessages.some(msg => msg.action === 'stop'),
      false,
      reset
    );
  }
});

test('ordinary dismissal does not arm a deferred server gather stop', () => {
  const f = makeControllerFixture({ online: true, guest: true });

  f.controller.open();
  f.callbacks.onClose();

  assert.equal(f.controller.pendingServerGatherStop, false);
  assert.equal(f.controller.receiveTaskSync(
    sync('ALICE', 1, HARVEST_RESOURCES[0])
  ), true);

  assert.equal(f.view().state, 'gathering');
  assert.deepEqual(f.taskMessages.map(msg => msg.action), ['status']);
});

test('online guest plans locally but routes gather through room authority', () => {
  const f = makeControllerFixture({ online: true, guest: true });

  assert.equal(f.controller.submit('采 20 原木'), true);

  assert.equal(f.aiMessages.length, 0);
  assert.equal(f.taskMessages.length, 1);

  const message = f.taskMessages[0];

  assert.equal(message.action, 'enqueue');
  assert.equal(message.replace, true);
  assert.equal(message.tasks[0].action, 'gather');
  assert.equal(message.tasks[0].count, 20);

  assert.equal(f.controller.executor.state, 'idle');
  assert.equal(f.controller.executor.gatherSkill, null);

  for (let i = 0; i < 10; i++) f.tick();

  assert.equal(f.world.removals.length, 0);
  assert.equal(f.credits.length, 0);
});

test('online owner receives only its queue, progress and credit hints', () => {
  const f = makeControllerFixture({ online: true });
  const [a, b] = HARVEST_RESOURCES;

  const initial = sync('ALICE', 7, a, {
    queue: [
      { ...gather(b, 10), taskId: 8, earned: 0, target: 10 },
      { action: 'guard', taskId: 9 }
    ]
  });

  assert.equal(f.controller.receiveTaskSync(initial), true);
  assert.equal(f.view().resource, a);
  assert.equal(f.view().queueLength, 2);

  const viewCount = f.renders.length;

  assert.equal(
    f.controller.receiveTaskSync(sync('BOB', 11, b)),
    false
  );

  assert.equal(f.renders.length, viewCount);

  assert.equal(f.controller.receiveHarvestResult({
    type: 'feiyu_harvest_result',
    ownerKey: 'BOB',
    requestId: 'hg_bob',
    taskId: 11,
    resource: b,
    ok: true,
    earned: 1,
    target: 3
  }), false);

  assert.equal(f.view().lastCreditText, '');

  assert.equal(f.controller.receiveHarvestResult({
    type: 'feiyu_harvest_result',
    ownerKey: 'ALICE',
    requestId: 'hg_alice',
    taskId: 7,
    resource: a,
    ok: true,
    earned: 2,
    target: 3,
    salvageLedger: { version: 2 }
  }, { credited: true }), true);

  assert.equal(f.view().progress.done, 2);
  assert.match(f.view().lastCreditText, /\+1，已放入你的背包/);

  // The controller does not independently award inventory.
  assert.equal(f.player.inventory[a], 0);
  assert.equal(f.credits.length, 0);

  const paused = {
    ...initial,
    state: 'paused',
    revision: 2,
    message: '已暂停'
  };

  assert.equal(f.controller.receiveTaskSync(paused), true);
  assert.equal(f.view().state, 'paused');
  assert.equal(f.view().canResume, true);

  // A stale earned value cannot undo the receipt already displayed.
  assert.equal(f.view().progress.done, 2);

  assert.equal(f.controller.receiveTaskSync(initial), false);
  assert.equal(f.view().state, 'paused');

  f.controller.receiveTaskSync({
    ...initial,
    revision: 3,
    state: 'completed',
    activeTask: { action: 'guard', taskId: 9 },
    queue: []
  });

  assert.equal(f.view().state, 'guarding');
  assert.equal(f.view().queueLength, 0);

  f.tick(4);

  assert.equal(f.view().lastCreditText, '');
});

test('online leading skip appends adjacent gather and posture work', () => {
  const f = makeControllerFixture({ online: true });
  const [a, b] = HARVEST_RESOURCES;

  f.controller.receiveTaskSync(sync('ALICE', 1, a));

  submitOnlinePlan(f,
    { action: 'skip' },
    gather(b, 20),
    { action: 'guard' }
  );

  assert.deepEqual(
    f.taskMessages.map(({ requestId, ...message }) => message),
    [
      { action: 'skip' },
      {
        action: 'enqueue',
        replace: false,
        tasks: [gather(b, 20), { action: 'guard' }]
      }
    ]
  );

  assert.equal(f.controller.executor.state, 'idle');
  assert.equal(f.controller.executor.gatherSkill, null);
  assert.equal(f.view().feedback, '');
});

test('online interleaved controls preserve batch order and replacement policy', () => {
  const f = makeControllerFixture({ online: true });
  const [a, b] = HARVEST_RESOURCES;

  submitOnlinePlan(f,
    gather(a, 3),
    { action: 'skip', resource: b },
    { action: 'pause' },
    gather(b, 4),
    { action: 'guard' }
  );

  assert.deepEqual(
    f.taskMessages.map(({ requestId, ...message }) => message),
    [
      { action: 'enqueue', replace: true, tasks: [gather(a, 3)] },
      { action: 'skip', resource: b },
      { action: 'pause' },
      {
        action: 'enqueue',
        replace: false,
        tasks: [gather(b, 4), { action: 'guard' }]
      }
    ]
  );

  assert.equal(new Set(f.taskMessages.map(msg => msg.requestId)).size, 4);
  assert.ok(f.taskMessages.every(msg => typeof msg.requestId === 'string'));
  assert.equal(f.controller.executor.state, 'idle');
  assert.equal(f.controller.executor.gatherSkill, null);
  assert.equal(f.view().resource, a);
  assert.deepEqual(f.view().queue, [gather(b, 4), { action: 'guard' }]);
});

test('mixed online controls and posture without a gather stay server-side', () => {
  const f = makeControllerFixture({ online: true });

  f.controller.executor.enqueuePlan = () => {
    assert.fail('Mixed server plans must not enter the local executor');
  };

  submitOnlinePlan(f,
    { action: 'resume' },
    { action: 'status' },
    { action: 'stay' }
  );

  assert.deepEqual(
    f.taskMessages.map(({ requestId, ...message }) => message),
    [
      { action: 'resume' },
      { action: 'status' },
      { action: 'enqueue', replace: false, tasks: [{ action: 'stay' }] }
    ]
  );

  assert.equal(f.controller.executor.state, 'idle');
});

test('failed mixed-plan control does not fall back locally or send later work', () => {
  const f = makeControllerFixture({ online: true });

  f.controller.executor.enqueuePlan(plan({ action: 'guard' }));
  f.controller.executor.enqueuePlan = () => {
    assert.fail('Refused mixed server controls must not execute locally');
  };

  f.mpClient.sendFeiyuTask = payload => {
    f.taskMessages.push(structuredClone(payload));
    return false;
  };

  submitOnlinePlan(f,
    { action: 'skip' },
    gather(HARVEST_RESOURCES[0], 20)
  );

  assert.deepEqual(f.taskMessages.map(msg => msg.action), ['skip']);
  assert.equal(f.controller.executor.state, 'guarding');
  assert.equal(f.controller.executor.gatherSkill, null);
  assert.match(f.view().feedback, /失败/);
});

test('online queue controls bypass AI even when quota is available', () => {
  const f = makeControllerFixture({ online: true });
  const resource = HARVEST_RESOURCES[0];

  f.controller.aiEnabled = true;
  f.controller.aiRemaining = 20;

  f.controller.receiveTaskSync(sync('ALICE', 1, resource));

  assert.equal(f.controller.submit('暂停'), true);
  assert.equal(f.controller.submit('继续'), true);
  assert.equal(f.controller.skip(resource), true);
  assert.equal(f.controller.submit('任务状态'), true);
  assert.equal(f.controller.stop(), true);

  assert.deepEqual(
    f.taskMessages.map(message => message.action),
    ['pause', 'resume', 'skip', 'status', 'stop']
  );

  assert.equal(f.taskMessages[2].resource, resource);

  assert.equal(
    new Set(f.taskMessages.map(message => message.requestId)).size,
    5
  );

  assert.equal(f.aiMessages.length, 0);
  assert.equal(f.controller.aiRemaining, 20);
  assert.equal(f.view().state, 'idle');
});

test('online controls and panel discovery work without a cached queue', () => {
  const f = makeControllerFixture({ online: true, guest: true });
  const resource = HARVEST_RESOURCES[0];

  f.controller.receiveTaskSync(sync('ALICE', 1, resource));
  f.player.snowRide = { id: 'sled' };
  f.tick();

  assert.equal(f.controller.serverTask, null);
  assert.equal(f.controller.open(), false);
  assert.equal(f.taskMessages.length, 0);

  f.player.snowRide = null;

  assert.equal(f.controller.open(), true);
  assert.equal(f.controller.open(), true);
  assert.deepEqual(f.taskMessages.map(msg => msg.action), ['status']);

  assert.equal(f.controller.pause(), true);
  assert.equal(f.controller.resume(), true);
  assert.equal(f.controller.skip(resource), true);
  assert.equal(f.controller.status(), true);
  assert.equal(f.controller.stop(), true);

  assert.deepEqual(
    f.taskMessages.map(msg => msg.action),
    ['status', 'pause', 'resume', 'skip', 'status', 'stop']
  );

  assert.equal(f.taskMessages[3].resource, resource);
  assert.equal(new Set(f.taskMessages.map(msg => msg.requestId)).size, 6);
  assert.ok(f.taskMessages.every(msg => typeof msg.requestId === 'string'));
  assert.equal(f.aiMessages.length, 0);
  assert.equal(f.controller.executor.state, 'idle');
  assert.equal(f.controller.executor.gatherSkill, null);

  // An earlier running snapshot must not resurrect a stopped queue.
  assert.equal(f.controller.receiveTaskSync(sync('ALICE', 1, resource)), false);
  assert.equal(f.controller.receiveTaskSync({
    ownerKey: 'ALICE',
    state: 'idle',
    revision: 2
  }), true);
  assert.equal(f.controller.awaitingTaskStop, false);
});

test('V1 local work remains controllable without a working task transport', () => {
  for (const send of [undefined, () => false]) {
    const f = makeControllerFixture({ online: true, guest: true });

    f.mpClient.sendFeiyuTask = send;
    f.controller.executor.enqueuePlan(plan({ action: 'guard' }));

    assert.equal(f.controller.status(), true);
    assert.equal(f.controller.executor.state, 'guarding');
    assert.equal(f.controller.stop(), true);
    assert.equal(f.controller.executor.state, 'idle');
    assert.equal(f.controller.awaitingTaskStop, false);
  }
});

test('failed controls cannot locally advance a cached server queue', () => {
  const f = makeControllerFixture({ online: true, guest: true });
  const resource = HARVEST_RESOURCES[0];

  f.controller.receiveTaskSync(sync('ALICE', 8, resource));
  f.mpClient.sendFeiyuTask = () => false;

  assert.equal(f.controller.skip(), false);
  assert.equal(f.controller.stop(), false);
  assert.equal(f.controller.serverTask.activeTask.taskId, 8);
  assert.equal(f.view().state, 'gathering');
  assert.equal(f.controller.executor.gatherSkill, null);
  assert.match(f.view().feedback, /失败/);
});

test('failed multiplayer transport never falls back to local harvesting', () => {
  const f = makeControllerFixture({ online: true, guest: true });

  f.mpClient.sendFeiyuTask = () => false;

  f.controller.submit('采 20 原木');

  assert.equal(f.controller.executor.state, 'idle');
  assert.equal(f.controller.executor.gatherSkill, null);
  assert.match(f.view().feedback, /失败/);

  for (let i = 0; i < 5; i++) f.tick();

  assert.deepEqual(f.world.removals, []);
  assert.deepEqual(f.credits, []);
});

test('server queue and credit UI are cleared on room change', () => {
  const f = makeControllerFixture({ online: true });
  const resource = HARVEST_RESOURCES[0];

  f.controller.receiveTaskSync(sync('ALICE', 4, resource));

  f.controller.receiveHarvestResult({
    ownerKey: 'ALICE',
    taskId: 4,
    requestId: 'hg_scope',
    ok: true,
    resource,
    earned: 1
  }, { credited: true });

  assert.match(f.view().lastCreditText, /\+1，已放入你的背包/);

  f.mpClient.accountGame.room = 'room-b';
  f.tick();

  assert.equal(f.controller.serverTask, null);
  assert.equal(f.controller.taskRevision, null);
  assert.equal(f.view().state, 'idle');
  assert.equal(f.view().lastCreditText, '');
});

test('host exhaustion reports partial progress and retries only twice', () => {
  let now = 1000;
  let scans = 0;
  const reports = [];
  const controls = [];

  const f = makeHostFixture({
    now: () => now,
    onExhausted: report => reports.push(report)
  });

  const resource = HARVEST_RESOURCES[0];
  const initial = sync('BOB', 4, resource);
  initial.activeTask.earned = 1;

  f.mpClient.sendFeiyuTask = message => {
    controls.push(message);
    return true;
  };

  assert.equal(f.runner.receiveSync(initial), true);

  const entry = f.runner.entries.get('BOB');

  // Simulate completion of each expensive 96-block scan deterministically.
  entry.skill = {
    active: true,
    task: { ...entry.task },

    startTask(task) {
      this.task = { ...task };
      this.active = true;
      this.phase = 'scanning';
    },

    step() {
      scans++;
      this.active = false;
      this.phase = 'exhausted';
      return { state: 'exhausted' };
    }
  };

  for (let attempt = 0; attempt <= 2; attempt++) {
    f.tick();

    assert.equal(scans, attempt + 1);
    assert.equal(entry.exhausted, true);
    assert.equal(entry.retries, attempt);
    assert.equal(entry.retryAt, now + 15000);
    assert.equal(reports.length, attempt + 1);

    assert.deepEqual(reports.at(-1), {
      ownerKey: 'BOB',
      taskId: 4,
      resource,
      earned: 1,
      target: 3,
      exhausted: true
    });

    assert.deepEqual(f.directives.at(-1), {
      ownerKey: 'BOB',
      directive: { type: 'none' }
    });

    // Repeated authoritative syncs cannot bypass the cooldown.
    assert.equal(f.runner.receiveSync({
      ...initial,
      revision: attempt + 2
    }), true);

    assert.equal(entry.skill.active, false);

    now += 14999;
    f.tick();

    assert.equal(scans, attempt + 1);
    assert.equal(reports.length, attempt + 1);

    now++;
  }

  const directiveCount = f.directives.length;

  for (let i = 0; i < 20; i++) {
    now += 60000;
    f.tick();
  }

  assert.equal(scans, 3);
  assert.equal(reports.length, 3);
  assert.equal(entry.exhausted, true);
  assert.equal(entry.retries, 2);
  assert.equal(f.directives.length, directiveCount);
  assert.deepEqual(controls, []);
  assert.deepEqual(f.sent, []);

  // A genuinely new task gets a fresh skill and retry budget.
  seed(f.world, resource, 14);
  assert.equal(f.runner.receiveSync(sync('BOB', 5, resource, {
    revision: 5
  })), true);

  assert.equal(entry.exhausted, false);
  assert.equal(entry.retries, 0);
  assert.equal(entry.retryAt, 0);

  runUntil(f.tick, () => f.sent.length === 1);

  assert.equal(f.sent[0].taskId, 5);
  assert.deepEqual(controls, []);
});

test('main propagates every remote arena and snow restriction to the runner', () => {
  const f = makeHostFixture();
  const resource = HARVEST_RESOURCES[0];

  const remote = {
    ...f.owners.get('BOB'),
    playerId: 'b',
    name: 'bob'
  };

  f.mpClient.remotePlayersMap = new Map([['b', remote]]);

  const source = sourceBetween(
    mainSource,
    'function getFeiyuOwners() {',
    'function updateFeiyuCompanions(dt) {'
  );

  f.runner.getOwners = new Function(
    'feiyu',
    'player',
    'mpClient',
    `${source}\nreturn getFeiyuOwners;`
  )(f.runner.feiyu, f.player, f.mpClient);

  seed(f.world, resource, 14);
  f.runner.receiveSync(sync('BOB', 3, resource));

  for (const flag of ['arenaRestricted', 'inArena', 'duel', 'snowRide']) {
    remote[flag] = { active: true };

    const owner = f.runner.getOwners().get('BOB');

    assert.equal(owner.arenaRestricted, flag !== 'snowRide', flag);
    assert.equal(owner.snowRide, flag === 'snowRide', flag);

    for (let i = 0; i < 5; i++) f.tick();

    assert.deepEqual(f.directives.at(-1), {
      ownerKey: 'BOB',
      directive: { type: 'none' }
    });

    assert.equal(f.sent.length, 0, flag);
    delete remote[flag];
  }

  const owner = f.runner.getOwners().get('BOB');

  assert.equal(owner.arenaRestricted, false);
  assert.equal(owner.snowRide, false);

  runUntil(f.tick, () => f.sent.length === 1);
  assert.equal(f.sent[0].ownerKey, 'BOB');
});

test('host runner independently dispatches host and friend harvest requests', () => {
  const f = makeHostFixture();
  const [a, b] = HARVEST_RESOURCES;

  const aliceBlock = seed(f.world, a, 2);
  const bobBlock = seed(f.world, b, 14);

  assert.equal(f.runner.receiveSync(sync('ALICE', 1, a)), true);
  assert.equal(f.runner.receiveSync(sync('BOB', 1, b)), true);

  assert.equal(f.runner.entries.size, 2);

  runUntil(f.tick, () => f.sent.length === 2);

  const alice = f.sent.find(message => message.ownerKey === 'ALICE');
  const bob = f.sent.find(message => message.ownerKey === 'BOB');

  assert.ok(alice);
  assert.ok(bob);

  assert.equal(alice.resource, a);
  assert.equal(alice.x, 2);
  assert.equal(bob.resource, b);
  assert.equal(bob.x, 14);
  assert.notEqual(alice.requestId, bob.requestId);

  assert.ok(f.directives.some(item => item.ownerKey === 'ALICE'));
  assert.ok(f.directives.some(item => item.ownerKey === 'BOB'));

  const aliceSkill = f.runner.entries.get('ALICE').skill;
  const bobSkill = f.runner.entries.get('BOB').skill;

  // Repeated frames before a receipt must not duplicate dispatch.
  for (let i = 0; i < 5; i++) f.tick();

  assert.equal(f.sent.length, 2);

  assert.equal(f.runner.receiveHarvestResult({
    ...alice,
    ownerKey: 'BOB',
    ok: true,
    earned: 1
  }), false);

  assert.ok(aliceSkill.pending);
  assert.ok(bobSkill.pending);

  // Room terrain replication may arrive before the result.
  f.world.blocks.delete(key(alice.x, alice.y, alice.z));

  assert.equal(f.runner.receiveHarvestResult({
    ...alice,
    ok: true,
    earned: 1,
    target: 3,
    completed: false
  }), true);

  assert.equal(aliceSkill.task.earned, 1);
  assert.equal(aliceSkill.pending, null);
  assert.ok(bobSkill.pending);

  assert.deepEqual(f.particles[0], [
    alice.x,
    alice.y,
    alice.z,
    aliceBlock
  ]);

  assert.equal(f.runner.receiveHarvestResult({
    ...bob,
    ok: true,
    earned: 1,
    target: 3,
    completed: false
  }), true);

  assert.equal(bobSkill.task.earned, 1);
  assert.deepEqual(f.particles[1], [
    bob.x,
    bob.y,
    bob.z,
    bobBlock
  ]);

  assert.equal(f.runner.receiveHarvestResult({
    ...bob,
    ok: true,
    earned: 1
  }), false);

  assert.equal(f.particles.length, 2);

  // The host never removes terrain or awards inventory locally.
  assert.equal(f.world.removals.length, 0);
  assert.deepEqual(f.player.inventory, {});
});

test('ordinary earned sync preserves the skill, pending request and cooldown', () => {
  const f = makeHostFixture();
  const resource = HARVEST_RESOURCES[0];

  seed(f.world, resource);

  const initial = sync('ALICE', 17, resource);

  f.runner.receiveSync(initial);

  runUntil(f.tick, () => f.sent.length === 1);

  const entry = f.runner.entries.get('ALICE');
  const skill = entry.skill;
  const pending = skill.pending;

  f.runner.receiveSync({
    ...initial,
    revision: 2,
    activeTask: { ...initial.activeTask, earned: 1 }
  });

  assert.equal(entry.skill, skill);
  assert.equal(skill.pending, pending);
  assert.equal(skill.task.earned, 1);

  f.runner.receiveSync({
    ...initial,
    revision: 3,
    state: 'paused'
  });

  assert.equal(entry.skill, skill);
  assert.equal(entry.state, 'paused');
  assert.deepEqual(f.directives.at(-1).directive, { type: 'none' });

  for (let i = 0; i < 20; i++) f.tick();

  assert.equal(f.sent.length, 1);

  f.runner.receiveHarvestResult({
    ...f.sent[0],
    ok: true,
    earned: 2,
    completed: false
  });

  assert.equal(skill.task.earned, 2);

  f.runner.receiveSync({
    ...initial,
    revision: 4,
    state: 'running',
    activeTask: { ...initial.activeTask, earned: 2 }
  });

  assert.equal(entry.skill, skill);
  assert.equal(entry.state, 'running');

  assert.equal(f.runner.receiveSync(initial), false);
  assert.equal(entry.skill.task.earned, 2);
});

test('only retired dispatches expire during a long task-level pause', () => {
  const f = makeHostFixture();
  const [a, b] = HARVEST_RESOURCES;

  seed(f.world, a, 2);
  seed(f.world, b, 14);

  const alice = sync('ALICE', 1, a);
  const bob = sync('BOB', 2, b);

  f.runner.receiveSync(alice);
  f.runner.receiveSync(bob);

  runUntil(f.tick, () => f.sent.length === 2);

  const live = f.sent.find(msg => msg.ownerKey === 'ALICE');
  const retired = f.sent.find(msg => msg.ownerKey === 'BOB');
  const skill = f.runner.entries.get('ALICE').skill;

  f.runner.receiveSync({
    ...alice,
    state: 'paused',
    revision: 2
  });

  f.runner.receiveSync({
    ...bob,
    state: 'idle',
    activeTask: null,
    revision: 2
  });

  assert.equal(f.runner.inFlight.size, 2);

  f.runner.update(16);
  f.runner.update(60);

  assert.equal(f.runner.inFlight.has(live.requestId), true);
  assert.equal(f.runner.inFlight.has(retired.requestId), false);
  assert.equal(skill.pending.requestId, live.requestId);
  assert.equal(f.sent.length, 2);

  const receipt = {
    ...live,
    ok: true,
    earned: 1,
    completed: false
  };

  assert.equal(f.runner.receiveHarvestResult(receipt), true);
  assert.equal(f.runner.receiveHarvestResult(receipt), false);
  assert.equal(skill.pending, null);
  assert.equal(skill.task.earned, 1);
  assert.equal(f.runner.inFlight.size, 0);
  assert.equal(f.particles.length, 1);
  assert.equal(f.runner.entries.get('ALICE').state, 'paused');

  assert.equal(f.runner.receiveHarvestResult({
    ...retired,
    ok: true,
    earned: 1
  }), false);

  assert.equal(f.particles.length, 1);
});

test('host rejects mismatched successful receipts before skill confirmation', () => {
  const f = makeHostFixture();
  const [resource, other] = HARVEST_RESOURCES;
  const blockId = seed(f.world, resource);

  f.runner.receiveSync(sync('ALICE', 3, resource));
  runUntil(f.tick, () => f.sent.length === 1);

  const receipt = {
    ...f.sent[0],
    ok: true,
    earned: 1,
    completed: false
  };

  const dispatch = f.runner.inFlight.get(receipt.requestId);
  const skill = dispatch.skill;
  const pending = skill.pending;
  const confirm = skill.confirmHarvest;
  let confirmations = 0;

  skill.confirmHarvest = () => {
    confirmations++;
    return false;
  };

  for (const mismatch of [
    { resource: other },
    { x: receipt.x + 1 },
    { y: receipt.y + 1 },
    { z: receipt.z + 1 },
    { x: undefined }
  ]) {
    assert.equal(f.runner.receiveHarvestResult({
      ...receipt,
      ...mismatch
    }), false);

    assert.equal(confirmations, 0);
    assert.equal(f.runner.inFlight.get(receipt.requestId), dispatch);
    assert.equal(skill.pending, pending);
    assert.equal(skill.task.earned, 0);
    assert.equal(f.particles.length, 0);
  }

  // Even a correctly correlated receipt must retain the dispatch if
  // the skill rejects it while its request is still pending.
  assert.equal(f.runner.receiveHarvestResult(receipt), false);
  assert.equal(confirmations, 1);
  assert.equal(f.runner.inFlight.get(receipt.requestId), dispatch);
  assert.equal(skill.pending, pending);

  skill.confirmHarvest = confirm;

  assert.equal(f.runner.receiveHarvestResult(receipt), true);
  assert.equal(skill.pending, null);
  assert.equal(skill.task.earned, 1);
  assert.equal(f.runner.inFlight.has(receipt.requestId), false);
  assert.deepEqual(f.particles, [
    [receipt.x, receipt.y, receipt.z, blockId]
  ]);

  assert.equal(f.runner.receiveHarvestResult(receipt), false);
  assert.equal(f.particles.length, 1);
});

test('failed harvest receipt clears its lock without break particles', () => {
  const f = makeHostFixture();
  const resource = HARVEST_RESOURCES[0];

  seed(f.world, resource);
  f.runner.receiveSync(sync('ALICE', 3, resource));

  runUntil(f.tick, () => f.sent.length === 1);

  const skill = f.runner.entries.get('ALICE').skill;

  assert.equal(f.runner.receiveHarvestResult({
    ...f.sent[0],
    ok: false,
    reason: 'protected'
  }), true);

  assert.equal(skill.pending, null);
  assert.equal(skill.task.earned, 0);
  assert.equal(f.particles.length, 0);
});

test('final posture applies once per revision, including after task promotion', () => {
  const f = makeHostFixture();
  const resource = HARVEST_RESOURCES[0];

  f.runner.receiveSync(sync('BOB', 2, resource));

  const completed = {
    ownerKey: 'BOB',
    state: 'completed',
    activeTask: { action: 'guard', taskId: 3 },
    queue: [],
    revision: 9
  };

  f.runner.receiveSync(completed);
  f.runner.receiveSync(completed);
  f.runner.receiveSync(completed);

  assert.equal(
    f.directives.filter(item =>
      item.ownerKey === 'BOB' &&
      item.directive.type === 'guard'
    ).length,
    1
  );

  f.runner.receiveSync({ ...completed, revision: 10 });

  assert.equal(
    f.directives.filter(item => item.directive.type === 'guard').length,
    2
  );

  f.runner.receiveSync({
    ownerKey: 'BOB',
    state: 'idle',
    revision: 11,
    activeTask: null,
    queue: []
  });

  assert.deepEqual(f.directives.at(-1), {
    ownerKey: 'BOB',
    directive: { type: 'none' }
  });
});

test('final sync before receipt still produces exactly one break effect', () => {
  const f = makeHostFixture();
  const resource = HARVEST_RESOURCES[0];

  seed(f.world, resource);

  f.runner.receiveSync(sync('ALICE', 1, resource, {
    activeTask: {
      ...gather(resource),
      taskId: 1,
      target: 1,
      earned: 0
    }
  }));

  runUntil(f.tick, () => f.sent.length === 1);

  f.runner.receiveSync({
    ownerKey: 'ALICE',
    state: 'completed',
    activeTask: { action: 'follow', taskId: 2 },
    revision: 2,
    queue: []
  });

  const result = {
    ...f.sent[0],
    ok: true,
    earned: 1,
    target: 1,
    completed: true
  };

  assert.equal(f.runner.receiveHarvestResult(result), true);
  assert.equal(f.runner.receiveHarvestResult(result), false);
  assert.equal(f.particles.length, 1);
  assert.equal(f.directives.at(-1).directive.type, 'follow');
});

test('host threat directives chase in battle and retreat in peaceful mode', () => {
  const f = makeHostFixture();
  const resource = HARVEST_RESOURCES[0];

  f.runner.receiveSync(sync('ALICE', 1, resource));

  f.mobManager.mobs = [
    {
      mobId: 'dead',
      hp: 0,
      state: 'dead',
      position: { x: 0, y: 10, z: 0 }
    },
    {
      mobId: 'enemy',
      hp: 30,
      hostile: true,
      position: { x: 2, y: 10, z: 1 }
    }
  ];

  f.companions.get('ALICE').mode = 'battle';
  f.tick();

  assert.equal(f.directives.at(-1).directive.type, 'attack');

  assert.deepEqual(
    f.directives.at(-1).directive.position,
    { x: 2, y: 10, z: 1 }
  );

  f.companions.get('ALICE').mode = 'peaceful';
  f.tick();

  assert.equal(f.directives.at(-1).directive.type, 'follow');

  f.companions.get('ALICE').mode = 'defense';
  f.tick();

  assert.equal(f.directives.at(-1).directive.type, 'follow');
  assert.equal(f.sent.length, 0);
});

test('host runner releases all authority on demotion and disconnect', () => {
  const f = makeHostFixture();
  const resource = HARVEST_RESOURCES[0];

  seed(f.world, resource);
  f.runner.receiveSync(sync('ALICE', 1, resource));

  runUntil(f.tick, () => f.sent.length === 1);

  assert.equal(f.runner.inFlight.size, 1);

  f.mpClient.host = false;
  f.tick();

  assert.equal(f.runner.entries.size, 0);
  assert.equal(f.runner.inFlight.size, 0);

  assert.equal(f.runner.receiveSync(sync('BOB', 2, resource)), false);

  assert.equal(f.runner.receiveHarvestResult({
    ...f.sent[0],
    ok: true,
    earned: 1
  }), false);

  f.mpClient.host = true;

  assert.equal(f.runner.receiveSync(sync('BOB', 2, resource)), true);

  f.mpClient.connected = false;
  f.tick();

  assert.equal(f.runner.entries.size, 0);
  assert.equal(f.particles.length, 0);

  f.runner.reset();
  f.runner.clear();

  assert.equal(f.runner.entries.size, 0);
});

// mpClient imports the browser-only renderer, input and scene graph.
// Execute its actual V2 methods and switch cases in a minimal class
// harness instead of replacing them with handwritten transport logic.
function sourceBetween(source, start, end) {
  const first = source.indexOf(start);

  assert.notEqual(first, -1, `Missing source anchor: ${start}`);

  const last = source.indexOf(end, first + start.length);

  assert.notEqual(last, -1, `Missing source anchor: ${end}`);

  return source.slice(first, last);
}

function makeProtocolClient() {
  const methods = sourceBetween(
    mpSource,
    '  sendFeiyuTask(payload) {',
    '  #applyFeiyuSnapshot(snapshot) {'
  );

  const handlers = sourceBetween(
    mpSource,
    "      case 'feiyu_task_sync': {",
    "      case 'feiyu_summon_check': {"
  );

  const source = `
    return class ProtocolClient {
      #feiyuHarvestReceipts = new Set();

      connected = true;
      partyPaused = false;
      host = true;
      accountGame = { guest: true, ended: false };
      sent = [];

      canSimulateFeiyu() {
        return this.host;
      }

      #send(message) {
        this.sent.push(structuredClone(message));
        return true;
      }

      ${methods}

      receive(msg) {
        switch (msg.type) {
          ${handlers}
          default: break;
        }
      }
    };
  `;

  const ProtocolClient = new Function(
    'HARVEST_RESOURCES',
    'HARVEST_RESOURCE_NAMES',
    'HARVEST_MAX_COUNT',
    'normalizeProfileKey',
    source
  )(
    HARVEST_RESOURCES,
    HARVEST_RESOURCE_NAMES,
    HARVEST_MAX_COUNT,
    value => String(value ?? '').trim().toUpperCase().slice(0, 16)
  );

  const client = new ProtocolClient();

  client.feiyu = { ownerKey: 'ALICE' };

  return client;
}

test('mpClient task guards and outbound field allowlist', () => {
  const client = makeProtocolClient();
  const resource = HARVEST_RESOURCES[0];

  const payload = {
    action: 'enqueue',
    requestId: 'task_1',
    replace: true,
    ownerKey: 'MALLORY',
    type: 'world_workshop',
    forged: true,
    tasks: [
      {
        ...gather(resource, 5),
        taskId: 999,
        earned: 999,
        forged: true
      },
      { action: 'guard', forged: true }
    ]
  };

  assert.equal(client.sendFeiyuTask(payload), true);

  assert.deepEqual(client.sent[0], {
    type: 'feiyu_task',
    action: 'enqueue',
    requestId: 'task_1',
    replace: true,
    tasks: [
      gather(resource, 5),
      { action: 'guard' }
    ]
  });

  for (const invalid of [
    null,
    [],
    { ...payload, action: 'invent' },
    { ...payload, requestId: '' },
    { ...payload, requestId: 'bad request id' },
    { ...payload, requestId: 'x'.repeat(65) },
    { ...payload, tasks: [] },
    { ...payload, tasks: Array(6).fill(gather(resource)) },
    { ...payload, tasks: [gather('unknown')] },
    { ...payload, tasks: [gather(resource, 0)] },
    { ...payload, tasks: [gather(resource, 1.5)] },
    { ...payload, tasks: [gather(resource, HARVEST_MAX_COUNT + 1)] },
    { ...payload, tasks: [{ action: 'attack' }] },
    { ...payload, tasks: [{ action: 'build' }] },
    { ...payload, replace: 'yes' }
  ]) {
    assert.equal(client.sendFeiyuTask(invalid), false);
  }

  client.host = false;

  // Non-host owners still submit their own queues.
  assert.equal(client.sendFeiyuTask(payload), true);

  assert.equal(client.sendFeiyuTask({
    action: 'skip',
    requestId: 'task_2',
    resource,
    amount: 999,
    ownerKey: 'OTHER'
  }), true);

  assert.deepEqual(client.sent.at(-1), {
    type: 'feiyu_task',
    action: 'skip',
    requestId: 'task_2',
    resource
  });

  client.partyPaused = true;
  assert.equal(client.sendFeiyuTask(payload), false);

  client.partyPaused = false;
  client.connected = false;
  assert.equal(client.sendFeiyuTask(payload), false);

  client.connected = true;
  client.accountGame.ended = true;
  assert.equal(client.sendFeiyuTask(payload), false);
});

test('mpClient harvest send is host-only and validates every coordinate', () => {
  const client = makeProtocolClient();

  const payload = {
    requestId: 'hg_1',
    ownerKey: 'BOB',
    taskId: 7,
    resource: HARVEST_RESOURCES[0],
    x: -12,
    y: 10,
    z: 25
  };

  assert.equal(client.sendFeiyuHarvest({
    ...payload,
    inventoryCount: 999,
    earned: 999,
    salvageLedger: { forged: true }
  }), true);

  assert.deepEqual(client.sent[0], {
    type: 'feiyu_harvest',
    ...payload
  });

  for (const patch of [
    { requestId: '' },
    { requestId: 'bad id' },
    { ownerKey: '' },
    { ownerKey: ' ' },
    { ownerKey: 'a'.repeat(17) },
    { taskId: 0 },
    { taskId: -1 },
    { taskId: null },
    { resource: 'unknown' },
    { x: 0.5 },
    { y: NaN },
    { z: Infinity },
    { x: Number.MAX_SAFE_INTEGER + 1 }
  ]) {
    assert.equal(client.sendFeiyuHarvest({
      ...payload,
      ...patch
    }), false);
  }

  client.host = false;
  assert.equal(client.sendFeiyuHarvest(payload), false);

  client.host = true;
  client.connected = false;
  assert.equal(client.sendFeiyuHarvest(payload), false);

  client.connected = true;
  client.partyPaused = true;
  assert.equal(client.sendFeiyuHarvest(payload), false);

  assert.equal(client.sent.length, 1);
});

test('mpClient routes sync and receipt independently of AI and workshop', () => {
  const client = makeProtocolClient();
  const calls = [];
  const resource = HARVEST_RESOURCES[0];

  client.worldWorkshop = {
    receive() {
      assert.fail('V2 messages must not be routed to the workshop');
    }
  };

  client.feiyuAi = {
    receive() {
      assert.fail('V2 messages must not enter V1 AI response handling');
    },

    receiveTaskSync(msg) {
      calls.push(['owner-sync', msg]);
    },

    receiveHarvestResult(msg) {
      calls.push(['owner-result', msg]);
    }
  };

  client.feiyuGatherRunner = {
    receiveSync(msg) {
      calls.push(['runner-sync', msg]);
    },

    receiveHarvestResult(msg) {
      calls.push(['runner-result', msg]);
    }
  };

  const task = sync('BOB', 1, resource);

  const receipt = {
    type: 'feiyu_harvest_result',
    requestId: 'hg_1',
    ownerKey: 'BOB',
    taskId: 1,
    ok: true,
    resource,
    earned: 1,
    target: 3
  };

  client.receive(task);
  client.receive(receipt);

  assert.deepEqual(calls, [
    ['owner-sync', task],
    ['runner-sync', task],
    ['runner-result', receipt],
    ['owner-result', receipt]
  ]);

  client.connected = false;
  client.receive(task);
  client.receive(receipt);

  assert.equal(calls.length, 4);
});

test('standalone harvest progress never treats a ledger as confirmed credit', () => {
  const f = makeControllerFixture({ online: true });
  const resource = HARVEST_RESOURCES[0];

  f.controller.receiveTaskSync(sync('ALICE', 7, resource));

  const receipt = {
    ownerKey: 'ALICE',
    requestId: 'hg_legacy',
    taskId: 7,
    resource,
    ok: true,
    earned: 1
  };

  assert.equal(f.controller.receiveHarvestResult(receipt), true);
  assert.equal(f.view().progress.done, 1);
  assert.equal(f.view().lastCreditText, '');

  const privateReceipt = {
    ...receipt,
    earned: 2,
    salvageLedger: { version: 1 }
  };

  assert.equal(f.controller.receiveHarvestResult(privateReceipt), true);
  assert.equal(f.view().progress.done, 2);
  assert.equal(f.view().lastCreditText, '');

  for (const options of [
    { credited: false },
    { credited: 1 },
    { credited: 'true' },
    {},
    null
  ]) {
    f.controller.receiveHarvestResult(privateReceipt, options);
    assert.equal(f.view().lastCreditText, '');
    assert.equal(f.view().progress.done, 2);
  }

  f.controller.receiveHarvestResult(privateReceipt, { credited: true });
  assert.match(f.view().lastCreditText, /\+1，已放入你的背包/);
  assert.equal(f.view().progress.done, 2);
  assert.equal(f.player.inventory[resource], 0);
  assert.deepEqual(f.credits, []);
});

test('credit bubble follows successful deduplicated inventory reconciliation', () => {
  const f = makeControllerFixture({ online: true });
  const client = makeProtocolClient();
  const resource = HARVEST_RESOURCES[0];
  const creditedFlags = [];
  const toasts = [];

  client.player = f.player;
  client.hud = { showToast: text => toasts.push(text) };

  client.feiyuAi = {
    receiveTaskSync: msg => f.controller.receiveTaskSync(msg),

    receiveHarvestResult(msg, options) {
      creditedFlags.push(options.credited);
      return f.controller.receiveHarvestResult(msg, options);
    }
  };

  client.receive(sync('ALICE', 7, resource));

  const receipt = {
    type: 'feiyu_harvest_result',
    ownerKey: 'ALICE',
    requestId: 'hg_credit',
    taskId: 7,
    resource,
    ok: true,
    earned: 1,
    inventoryCount: 1,
    salvageLedger: { version: 1 }
  };

  // Progress is independent of private inventory reconciliation.
  client.receive({ ...receipt, salvageLedger: null });
  assert.equal(f.view().progress.done, 1);
  assert.equal(f.view().lastCreditText, '');

  client.receive(receipt);
  assert.equal(f.view().lastCreditText, '');

  client.salvageController = { reconcile: () => false };
  client.receive(receipt);

  client.salvageController = {
    reconcile() {
      throw new Error('Reconciliation failed');
    }
  };

  client.receive(receipt);

  client.salvageController = { reconcile: () => undefined };
  client.receive(receipt);

  assert.deepEqual(creditedFlags, [false, false, false, false, false]);
  assert.equal(f.player.inventory[resource], 0);
  assert.equal(f.view().lastCreditText, '');
  assert.equal(toasts.length, 0);

  let reconciliations = 0;

  client.salvageController = {
    reconcile(profile) {
      reconciliations++;
      f.player.inventory[resource] = profile.inventory[resource];
      return true;
    }
  };

  client.receive(receipt);

  assert.equal(creditedFlags.at(-1), true);
  assert.equal(reconciliations, 1);
  assert.equal(f.player.inventory[resource], 1);
  assert.equal(toasts.length, 1);
  assert.match(f.view().lastCreditText, /\+1，已放入你的背包/);

  // A duplicate must not extend or resurrect a previously valid hint.
  f.tick(3);
  client.receive(receipt);

  assert.equal(creditedFlags.at(-1), false);

  f.tick(1);
  assert.equal(f.view().lastCreditText, '');

  client.receive(receipt);
  client.receive({ ...receipt, earned: 2 });

  assert.equal(creditedFlags.at(-1), false);
  assert.equal(f.view().lastCreditText, '');
  assert.equal(f.view().progress.done, 2);
  assert.equal(reconciliations, 1);
  assert.equal(toasts.length, 1);
  assert.equal(f.player.inventory[resource], 1);
});

test('owner-only salvage reconciliation and toast occur exactly once', () => {
  const client = makeProtocolClient();
  const resource = HARVEST_RESOURCES[0];
  const ledgerCalls = [];
  const patches = [];
  const toasts = [];

  client.player = {
    playerName: 'ALICE',
    inventory: { [resource]: 4, unrelated: 17 },
    salvageLedger: { version: 1 },

    applyInventoryChange(patch) {
      patches.push(structuredClone(patch));
      Object.assign(this.inventory, patch);
    }
  };

  // The production salvage controller owns the ledger-delta arithmetic.
  // This spy verifies that mpClient delegates one profile reconciliation
  // and never independently increments or replaces the inventory.
  client.salvageController = {
    reconcile(profile) {
      ledgerCalls.push(structuredClone(profile));

      client.player.salvageLedger = structuredClone(profile.salvageLedger);

      client.player.applyInventoryChange({
        [resource]: profile.inventory[resource]
      });

      return true;
    }
  };

  client.hud = {
    showToast(text) {
      toasts.push(text);
    }
  };

  const result = {
    type: 'feiyu_harvest_result',
    requestId: 'hg_14',
    ownerKey: 'ALICE',
    taskId: 7,
    ok: true,
    resource,
    earned: 1,
    target: 3,
    salvageLedger: { version: 2 },
    inventoryCount: 5
  };

  // The ordinary non-owner host receipt has no private ledger.
  const { salvageLedger, inventoryCount, ...publicReceipt } = result;

  client.receive({ ...publicReceipt, ownerKey: 'BOB' });
  client.receive({ ...result, ownerKey: 'BOB' });
  client.receive({ ...result, ok: false });
  client.receive({ ...result, salvageLedger: null });

  assert.equal(ledgerCalls.length, 0);
  assert.equal(patches.length, 0);
  assert.equal(toasts.length, 0);

  client.receive(result);
  client.receive(result);

  assert.equal(ledgerCalls.length, 1);
  assert.equal(patches.length, 1);
  assert.equal(toasts.length, 1);

  assert.deepEqual(client.player.salvageLedger, { version: 2 });
  assert.equal(client.player.inventory[resource], 5);
  assert.equal(client.player.inventory.unrelated, 17);

  assert.equal(
    toasts[0],
    `${HARVEST_RESOURCE_NAMES[resource]} +1，已放入你的背包`
  );
});

test('host demotion and lifecycle cleanup are wired in mpClient', () => {
  const hostChange = sourceBetween(
    mpSource,
    "      case 'host_change': {",
    "      case 'block_change': {"
  );

  assert.match(
    hostChange,
    /if\s*\(!this\.canSimulateFeiyu\(\)\)\s*\{[\s\S]*?feiyuGatherRunner\?\.clear\?\.\(\)/
  );

  const disconnect = sourceBetween(
    mpSource,
    '    const onDisconnect = () => {',
    "    sock.addEventListener('close', onDisconnect);"
  );

  assert.match(disconnect, /feiyuGatherRunner\?\.clear\?\.\(\)/);

  assert.match(
    mainSource,
    /mpClient\.feiyuGatherRunner\s*=\s*new HostGatherRunner/
  );

  const update = sourceBetween(
    mainSource,
    'function updateFeiyuCompanions(dt) {',
    'function animate() {'
  );

  assert.match(update, /mpClient\.canSimulateFeiyu\(\)/);
  assert.match(update, /feiyuGatherRunner\.update\(dt\)/);

  assert.ok(
    update.indexOf('feiyuGatherRunner.update(dt)') <
      update.indexOf('feiyu.simulate(dt')
  );
});

// Minimal DOM implementation for panel behavior. No browser globals or
// CSS loader are required when importing the panel module in Node.
class TestElement {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.listeners = new Map();
    this.className = '';
    this.id = '';
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    this._text = '';
    this.style = {
      setProperty(name, value) {
        this[name] = value;
      }
    };

    this.classList = {
      toggle: (name, force) => {
        const names = new Set(this.className.split(/\s+/).filter(Boolean));
        const enabled = force ?? !names.has(name);

        if (enabled) names.add(name);
        else names.delete(name);

        this.className = [...names].join(' ');
        return enabled;
      }
    };
  }

  get textContent() {
    return this._text + this.children.map(child => child.textContent).join('');
  }

  set textContent(value) {
    this._text = String(value);

    for (const child of this.children) child.parentNode = null;
    this.children = [];
  }

  set innerHTML(value) {
    assert.fail(`Unsafe HTML assignment: ${value}`);
  }

  get firstElementChild() {
    return this.children[0] ?? null;
  }

  get scrollHeight() {
    return this.children.length * 30;
  }

  append(...children) {
    for (const child of children) {
      child.parentNode = this;
      this.children.push(child);
    }
  }

  remove() {
    if (!this.parentNode) return;

    const children = this.parentNode.children;
    const index = children.indexOf(this);

    if (index >= 0) children.splice(index, 1);

    this.parentNode = null;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name) {
    return this.attributes.has(name);
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  addEventListener(type, handler) {
    const list = this.listeners.get(type) ?? [];
    list.push(handler);
    this.listeners.set(type, list);
  }

  focus() {
    if (globalThis.document) globalThis.document.activeElement = this;
  }

  dispatch(type, init = {}) {
    const event = {
      type,
      target: this,
      defaultPrevented: false,
      stopped: false,

      stopPropagation() {
        this.stopped = true;
      },

      preventDefault() {
        this.defaultPrevented = true;
      },

      ...init
    };

    let node = this;

    while (node) {
      for (const listener of node.listeners.get(type) ?? []) {
        listener(event);
      }

      if (event.stopped) break;
      node = node.parentNode;
    }

    return event;
  }

  click() {
    return this.dispatch('click');
  }
}

function descendants(node) {
  return [
    node,
    ...node.children.flatMap(child => descendants(child))
  ];
}

function withPanel(run) {
  const originalDocument = Object.getOwnPropertyDescriptor(
    globalThis,
    'document'
  );

  const body = new TestElement('body');
  const document = {
    body,
    activeElement: null,
    createElement: tag => new TestElement(tag),
    defaultView: {
      innerHeight: 800,
      addEventListener() {},
      removeEventListener() {},
      matchMedia: () => ({ matches: false })
    }
  };

  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: document
  });

  try {
    const sent = [];
    const actions = [];

    const panel = createFeiyuAiPanel({
      onSend(text) {
        sent.push(text);
        return true;
      },
      onPause: () => actions.push('pause'),
      onResume: () => actions.push('resume'),
      onStop: () => actions.push('stop'),
      onUndo: () => actions.push('undo')
    });

    const find = predicate => {
      const node = descendants(body).find(predicate);
      assert.ok(node, 'Expected panel element was not found');
      return node;
    };

    const byId = id => find(node => node.id === id);

    const byClass = name => find(node =>
      node.className.split(/\s+/).includes(name)
    );

    const byAction = action => find(node =>
      node.getAttribute('data-act') === action
    );

    return run({
      panel,
      sent,
      actions,
      document,
      body,
      byId,
      byClass,
      byAction
    });
  } finally {
    if (originalDocument) {
      Object.defineProperty(globalThis, 'document', originalDocument);
    } else {
      delete globalThis.document;
    }
  }
}

test('panel preserves ten original V1 chips and adds seven V2 pills', () => {
  withPanel(({ byId, byClass, sent }) => {
    const original = byId('fa-chips');
    const gatherChips = byClass('fa-gather-chips');

    assert.equal(original.children.length, 10);
    assert.equal(FEIYU_QUICK_COMMANDS.length, 10);

    assert.deepEqual(
      original.children.map(node => node.textContent),
      FEIYU_QUICK_COMMANDS.map(command => command.label)
    );

    for (const child of original.children) {
      assert.equal(child.getAttribute('data-act'), 'quick');
    }

    const expected = [
      '采 20 原木',
      '挖 20 石头',
      '挖 10 煤矿',
      '挖 10 铁矿',
      '暂停',
      '继续',
      '跳过'
    ];

    assert.equal(gatherChips.children.length, 7);

    assert.deepEqual(
      gatherChips.children.map(node => node.textContent),
      expected
    );

    for (const button of gatherChips.children) button.click();

    assert.deepEqual(sent, expected);

    assert.equal(
      original.parentNode.children.indexOf(gatherChips),
      original.parentNode.children.indexOf(original) + 1
    );
  });
});

test('panel renders queue, live progress, pause/resume/stop and credits', () => {
  withPanel(({ panel, actions, byId, byClass, byAction }) => {
    const [a, b] = HARVEST_RESOURCES;

    const queueRegion = byId('fa-queue');
    const bubble = byId('feiyu-ai-bubble');
    const progress = byClass('fa-bubble-progress');
    const fill = byClass('fa-bubble-fill');

    assert.equal(queueRegion.hidden, true);
    assert.equal(bubble.hidden, true);

    const view = {
      summoned: true,
      state: 'gathering',
      resource: a,
      progress: { done: 42, total: 50 },
      queue: [
        { ...gather(b, 100), taskId: 2 },
        { action: 'guard', taskId: 3 }
      ],
      lastCreditText: '原木 +1，已放入你的背包'
    };

    panel.render(view);

    assert.equal(queueRegion.hidden, false);
    assert.equal(bubble.hidden, false);
    assert.equal(progress.hidden, false);
    assert.equal(fill.style.width, '84%');
    assert.equal(progress.getAttribute('aria-valuenow'), '84');

    assert.match(queueRegion.textContent, /队列 1\/3/);
    assert.match(queueRegion.textContent, /42\/50/);
    assert.match(queueRegion.textContent, /× 100/);
    assert.match(queueRegion.textContent, /→/);

    assert.ok(queueRegion.textContent.includes(
      HARVEST_RESOURCE_NAMES[a]
    ));

    assert.ok(queueRegion.textContent.includes(
      HARVEST_RESOURCE_NAMES[b]
    ));

    assert.equal(byClass('fa-queue-fill').style.width, '84%');
    assert.equal(byId('fa-bubble-credit').textContent, view.lastCreditText);

    const pause = byAction('bubble-pause');
    const resume = byAction('bubble-resume');
    const stop = byAction('bubble-stop');

    assert.equal(pause.hidden, false);
    assert.equal(resume.hidden, true);
    assert.equal(stop.hidden, false);

    pause.click();

    panel.render({
      ...view,
      state: 'paused',
      canResume: true
    });

    assert.equal(pause.hidden, true);
    assert.equal(resume.hidden, false);
    assert.equal(progress.hidden, false);
    assert.equal(fill.style.width, '84%');

    resume.click();

    panel.render({
      ...view,
      progress: { done: 50, total: 50 }
    });

    assert.equal(fill.style.width, '100%');

    stop.click();

    assert.deepEqual(actions, ['pause', 'resume', 'stop']);

    panel.render({
      summoned: true,
      state: 'idle',
      progress: { done: 0, total: 0 },
      queue: []
    });

    assert.equal(queueRegion.hidden, true);
    assert.equal(bubble.hidden, true);
    assert.equal(progress.hidden, true);
    assert.equal(byId('fa-bubble-credit').hidden, true);
  });
});

test('panel uses textContent for untrusted queue, reply and credit text', () => {
  withPanel(({ panel, body, byId }) => {
    const attack = '<img src=x onerror="globalThis.pwned=true">';

    panel.render({
      summoned: true,
      state: 'gathering',
      resource: attack,
      reply: attack,
      lastCreditText: attack,
      progress: { done: 1, total: 3 },
      queue: [{ action: 'gather', resource: attack, count: 10 }]
    });

    assert.equal(byId('fa-bubble-credit').textContent, attack);
    assert.equal(byId('fa-bubble-reply').textContent, attack);
    assert.ok(byId('fa-queue').textContent.includes(attack));

    assert.equal(
      descendants(body).some(node => node.tagName === 'IMG'),
      false
    );

    assert.doesNotMatch(panelSource, /\.innerHTML\s*=/);
    assert.doesNotMatch(panelSource, /insertAdjacentHTML\s*\(/);
    assert.doesNotMatch(panelSource, /import\s+['"][^'"]+\.css['"]/);
  });
});

test('bubble controls consume activation keys but allow gameplay F6', () => {
  withPanel(({ panel, body, document, byAction }) => {
    panel.render({
      summoned: true,
      state: 'gathering',
      resource: HARVEST_RESOURCES[0],
      progress: { done: 1, total: 10 }
    });

    const pause = byAction('bubble-pause');

    let f6Count = 0;

    body.addEventListener('keydown', event => {
      if (event.code === 'F6') f6Count++;
    });

    pause.focus();

    assert.equal(document.activeElement, pause);

    const f6 = pause.dispatch('keydown', {
      key: 'F6',
      code: 'F6'
    });

    assert.equal(f6.stopped, false);
    assert.equal(f6Count, 1);

    const enter = pause.dispatch('keydown', {
      key: 'Enter',
      code: 'Enter'
    });

    assert.equal(enter.stopped, true);

    const space = pause.dispatch('keyup', {
      key: ' ',
      code: 'Space'
    });

    assert.equal(space.stopped, true);
    assert.equal(pause.click().stopped, true);

    panel.open();

    const modalF6 = pause.dispatch('keydown', {
      key: 'F6',
      code: 'F6'
    });

    assert.equal(modalF6.stopped, true);
    assert.equal(f6Count, 1);

    panel.close();
  });
});

test('V1 build progress and undo behavior remain available', () => {
  withPanel(({ panel, byClass, byAction, actions }) => {
    panel.render({
      summoned: true,
      state: 'building',
      label: '石塔',
      progress: { done: 5, total: 10 },
      canUndo: true
    });

    const buildBar = byClass('fa-bar');

    assert.equal(buildBar.hidden, false);
    assert.equal(buildBar.children[0].style.width, '50%');
    assert.equal(byClass('fa-bubble-progress').hidden, true);
    assert.equal(byAction('bubble-pause').hidden, true);
    assert.equal(byAction('bubble-resume').hidden, true);
    assert.equal(byAction('bubble-undo').hidden, false);

    byAction('bubble-undo').click();

    assert.deepEqual(actions, ['undo']);
  });
});
