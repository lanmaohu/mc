import test from 'node:test';
import assert from 'node:assert/strict';

import {
  FEIYU_MAX_PLAN_STEPS,
  FEIYU_QUICK_COMMANDS,
  MAX_BUILD_BLOCKS,
  MAX_INPUT_LENGTH,
  parseFeiyuLocal,
  validateFeiyuPlan
} from '../scripts/feiyuAi/planner.js';

import {
  HARVEST_RESOURCES,
  HARVEST_DEFAULT_COUNT,
  HARVEST_MAX_COUNT,
  HARVEST_MIN_INTERVAL_MS,
  HARVEST_REACH,
  isProtectedWonderCell,
  isSupportingLivingPlayer
} from '../scripts/feiyuAi/harvestRules.js';

import {
  FEIYU_AI_SYSTEM_PROMPT,
  parseFeiyuModelReply
} from '../scripts/server/feiyuAiModel.js';

import {
  createFeiyuGatherServer
} from '../scripts/server/feiyuGatherServer.js';

import {
  appendSalvageLedger,
  readSalvageLedger,
  reconcileSalvageInventory
} from '../scripts/salvageLedger.js';

import { blockEditKey } from '../scripts/multiplayer/blockEdits.js';

const CELL = Object.freeze({ x: 112, y: 8, z: 112 });

const BLOCK_IDS = {
  tree: 6,
  stone: 3,
  dirt: 2,
  sand: 8,
  coal: 4,
  iron: 5
};

function gather(resource = 'tree', count = 20) {
  return { action: 'gather', resource, count };
}

function local(text, context = {}) {
  const result = parseFeiyuLocal(text, context);

  assert.equal(result.source, 'local', text);
  assert.ok(result.reply.length > 0, text);

  const validated = validateFeiyuPlan({
    reply: result.reply,
    plan: result.plan
  });

  assert.ok(validated, `Invalid local plan: ${text}`);
  assert.deepEqual(validated.plan, result.plan, text);

  return result;
}

function model(plan) {
  return parseFeiyuModelReply(JSON.stringify({
    reply: '大肥鱼收到！',
    plan
  }));
}

function validate(plan) {
  return validateFeiyuPlan({ reply: '收到！', plan });
}

test('V2 extends the plan limit without changing V1 build and quick-command limits', () => {
  assert.equal(FEIYU_MAX_PLAN_STEPS, 5);
  assert.equal(FEIYU_QUICK_COMMANDS.length, 10);
  assert.equal(MAX_BUILD_BLOCKS, 180);
  assert.equal(MAX_INPUT_LENGTH, 160);
  assert.equal(HARVEST_DEFAULT_COUNT, 20);
  assert.equal(HARVEST_MAX_COUNT, 200);

  assert.deepEqual(HARVEST_RESOURCES, [
    'tree', 'stone', 'dirt', 'sand', 'coal', 'iron'
  ]);
});

test('local planner recognizes every collection resource and Chinese synonym', () => {
  const resources = {
    tree: ['原木', '木头', '木材', '树', '木'],
    stone: ['石头', '石块', '岩石', '石'],
    dirt: ['泥土', '土块', '土'],
    sand: ['沙子', '细沙', '砂', '沙'],
    coal: ['煤炭', '煤矿', '煤块', '煤'],
    iron: ['铁矿', '铁矿石', '铁块', '铁']
  };

  for (const [resource, words] of Object.entries(resources)) {
    for (const word of words) {
      const text = `帮我采集${word}`;

      assert.deepEqual(
        local(text).plan,
        [gather(resource, HARVEST_DEFAULT_COUNT)],
        text
      );
    }
  }

  for (const verb of [
    '采', '采集', '砍', '伐', '收集', '挖', '找', '弄', '搞', '来', '要'
  ]) {
    const text = `${verb}50个木头`;
    assert.deepEqual(local(text).plan, [gather('tree', 50)], text);
  }

  assert.deepEqual(local('去砍五棵树').plan, [gather('tree', 5)]);
  assert.deepEqual(local('来点木材').plan, [gather('tree', 20)]);
  assert.deepEqual(local('采集原木30个').plan, [gather('tree', 30)]);
  assert.deepEqual(local('挖三块铁矿石').plan, [gather('iron', 3)]);
});

test('local planner parses Arabic and Chinese quantities and bounds large requests', () => {
  const cases = [
    ['采木头', 20],
    ['采集 1 个原木', 1],
    ['采集 50 个原木', 50],
    ['采集100个原木', 100],
    ['采集200个原木', 200],
    ['采集201个原木', 200],
    ['采集999999个原木', 200],
    ['采集一个原木', 1],
    ['采集两个原木', 2],
    ['采集三个原木', 3],
    ['采集五个原木', 5],
    ['采集十个原木', 10],
    ['采集十五个原木', 15],
    ['采集二十个原木', 20],
    ['采集三十个原木', 30],
    ['采集五十个原木', 50],
    ['采集九十九个原木', 99],
    ['采集一百个原木', 100],
    ['采集一百五原木', 150],
    ['采集一百五个原木', 150],
    ['采集原木一百五', 150],
    ['采集一百零五原木', 105],
    ['采集一百零五个原木', 105],
    ['采集一百〇五个原木', 105],
    ['采集一百一十个原木', 110],
    ['采集一百二十三个原木', 123],
    ['采集一百五十个原木', 150],
    ['采集两百五个原木', 200],
    ['采集二百个原木', 200],
    ['采集两百个原木', 200],
    ['采集三百个原木', 200]
  ];

  for (const [text, count] of cases) {
    assert.deepEqual(local(text).plan, [gather('tree', count)], text);
  }

  for (const text of [
    '采集0个原木',
    '采集零个原木',
    '采集-5个原木',
    '采集1.5个原木',
    '采集5e2个原木'
  ]) {
    assert.deepEqual(local(text).plan, [], text);
  }
});

test('local collection queues preserve order, repeated resources and five-step limit', () => {
  assert.deepEqual(
    local('先帮我采集 30 个原木，再采集 50 个石头，然后回来保护我').plan,
    [
      gather('tree', 30),
      gather('stone', 50),
      { action: 'guard' }
    ]
  );

  assert.deepEqual(
    local('先砍十个木头，再挖二十个石头，然后采三块煤炭，再采五个铁矿，最后跟着我').plan,
    [
      gather('tree', 10),
      gather('stone', 20),
      gather('coal', 3),
      gather('iron', 5),
      { action: 'follow' }
    ]
  );

  assert.deepEqual(
    local('采木头，再采木头，再采石头，再采泥土，再采细沙，再采铁矿').plan,
    [
      gather('tree'),
      gather('tree'),
      gather('stone'),
      gather('dirt'),
      gather('sand')
    ]
  );

  // Singleton actions remain deduplicated.
  assert.deepEqual(local('跟着我，过来，再跟我走').plan, [
    { action: 'follow' }
  ]);

  assert.equal(validate([
    { action: 'stay' },
    { action: 'stay' }
  ]), null);
});

test('local planner recognizes pause, resume, skip and status controls', () => {
  const cases = {
    pause: ['停一下', '暂停', '先歇会', '等一下', '暂停任务'],
    resume: ['继续', '继续吧', '继续任务', '接着采', '接着干', '恢复任务'],
    skip: ['跳过', '不要采了', '别采了', '不采了'],
    status: [
      '你现在采了多少',
      '采了多少',
      '进度怎么样',
      '任务进度',
      '采完了吗',
      '干到哪了'
    ]
  };

  for (const [action, inputs] of Object.entries(cases)) {
    for (const text of inputs) {
      assert.deepEqual(local(text).plan, [{ action }], text);
    }
  }

  const targeted = [
    ['不要采石头了', 'stone'],
    ['别采原木了', 'tree'],
    ['不采煤炭了', 'coal'],
    ['跳过铁矿石', 'iron'],
    ['别采集泥土了', 'dirt'],
    ['跳过沙子', 'sand']
  ];

  for (const [text, resource] of targeted) {
    assert.deepEqual(
      local(text).plan,
      [{ action: 'skip', resource }],
      text
    );
  }
});

test('local planner deduplicates singleton controls and preserves repeatable actions', () => {
  for (const [text, action] of [
    ['暂停，暂停任务', 'pause'],
    ['继续，继续任务', 'resume'],
    ['进度，进度怎么样', 'status'],
    ['任务进度，进度怎么样', 'status']
  ]) {
    assert.deepEqual(local(text).plan, [{ action }], text);
  }

  assert.deepEqual(
    local('暂停，暂停任务，继续，继续任务，任务进度，进度怎么样').plan,
    [{ action: 'pause' }, { action: 'resume' }, { action: 'status' }]
  );

  assert.deepEqual(
    local('打怪，打怪，盖小屋，造座塔').plan.map(step => step.action),
    ['attack', 'attack', 'build', 'build']
  );

  assert.deepEqual(local('跳过，跳过').plan, [
    { action: 'skip' },
    { action: 'skip' }
  ]);
});

test('glowstone construction intent is distinct from rare-resource acquisition', () => {
  for (const [text, template] of [
    ['我要用萤石造个爱心', 'heart'],
    ['我要拿萤石盖座塔', 'tower'],
    ['我要使用萤石建一座桥', 'bridge'],
    ['用萤石造个爱心', 'heart']
  ]) {
    assert.deepEqual(local(text).plan, [{
      action: 'build',
      template,
      material: 'glowstone',
      size: 5,
      anchor: 'player_front'
    }], text);
  }

  for (const text of [
    '我要萤石',
    '我要采集萤石',
    '我要挖萤石造个爱心',
    '收集萤石',
    '先采集原木，再挖萤石造个爱心',
    '我要用萤石造个爱心，然后采集萤石',
    '先挖萤石，再用萤石造个爱心'
  ]) {
    const result = local(text);
    assert.deepEqual(result.plan, [], text);
    assert.match(result.reply, /稀有矿物/u, text);
  }
});

test('rare gathering is refused without breaking glowstone builds or combat safeguards', () => {
  for (const rare of ['钻石', '紫水晶', '幸运方块', '雷击木', '萤石']) {
    for (const text of [
      `帮我挖${rare}`,
      `采集10个${rare}`,
      `先采原木，再挖${rare}，最后跟我走`
    ]) {
      const result = local(text);
      assert.deepEqual(result.plan, [], text);
      assert.match(result.reply, /肥鱼|咕噜/u, text);
    }
  }

  assert.deepEqual(
    local('采木头，挖石头，采煤，采铁，采沙，再挖钻石').plan,
    []
  );

  const build = local('在我前面用萤石造个爱心').plan[0];
  assert.equal(build.action, 'build');
  assert.equal(build.material, 'glowstone');
  assert.equal(build.template, 'heart');

  const context = {
    nearby: {
      players: [
        { id: 'wood', name: '木头', hp: 20, dist: 2 },
        { id: 'ming', name: '小明', hp: 20, dist: 2 }
      ]
    }
  };

  assert.deepEqual(local('砍木头', context).plan, [gather('tree')]);

  assert.deepEqual(local('砍玩家木头', context).plan, [
    { action: 'attack', targetKind: 'player', targetId: 'wood' }
  ]);

  assert.deepEqual(local('砍小明', context).plan, [
    { action: 'attack', targetKind: 'player', targetId: 'ming' }
  ]);

  for (const text of [
    '别攻击小明',
    '打印：采集30个原木',
    '他说：先挖煤，再砍树',
    '不要在我回家之后再砍树',
    '不要砍树',
    '不许再挖铁矿'
  ]) {
    assert.deepEqual(local(text, context).plan, [], text);
  }
});

test('planner validates exact V2 shapes, defaults and safe integer bounds', () => {
  const valid = [
    gather('tree', 1),
    gather('stone', 200),
    { action: 'pause' },
    { action: 'resume' },
    { action: 'skip', resource: 'coal' }
  ];

  assert.deepEqual(validate(valid).plan, valid);

  assert.deepEqual(
    validate([{ action: 'gather', resource: 'tree' }]).plan,
    [gather('tree', 20)]
  );

  assert.deepEqual(validate([{ action: 'skip' }]).plan, [
    { action: 'skip' }
  ]);

  assert.deepEqual(validate([{ action: 'status' }]).plan, [
    { action: 'status' }
  ]);

  assert.equal(validate([...valid, { action: 'status' }]), null);

  const invalid = [
    { action: 'gather' },
    gather('diamond', 1),
    gather('glowstone', 1),
    gather('tree', 0),
    gather('tree', -1),
    gather('tree', 201),
    gather('tree', 1.25),
    gather('tree', '20'),
    gather('tree', null),
    gather('tree', NaN),
    gather('tree', Infinity),
    { action: 'gather', resource: 'tree', count: undefined },
    { ...gather(), x: 1 },
    { ...gather(), earned: 100 },
    { ...gather(), taskId: 'forged' },
    { action: 'pause', resource: 'tree' },
    { action: 'resume', count: 10 },
    { action: 'status', extra: true },
    { action: 'skip', resource: null },
    { action: 'skip', resource: 'diamond' },
    { action: 'skip', count: 1 }
  ];

  for (const step of invalid) {
    assert.equal(validate([step]), null, JSON.stringify(step));
  }

  let calls = 0;
  const getter = { action: 'gather', resource: 'tree' };

  Object.defineProperty(getter, 'count', {
    enumerable: true,
    get() {
      calls++;
      return 20;
    }
  });

  assert.equal(validate([getter]), null);
  assert.equal(calls, 0);

  const raw = gather('tree', 17);
  const copied = validate([raw]);
  raw.count = 100;
  assert.equal(copied.plan[0].count, 17);
});

test('LLM system prompt documents V2 resource, control and refusal vocabulary', () => {
  for (const word of [
    'gather', 'pause', 'resume', 'skip', 'status',
    'tree', 'stone', 'dirt', 'sand', 'coal', 'iron',
    'diamond', 'amethyst', 'lucky', 'thunderwood', 'glowstone',
    '20', '200'
  ]) {
    assert.ok(FEIYU_AI_SYSTEM_PROMPT.includes(word), word);
  }

  assert.match(FEIYU_AI_SYSTEM_PROMPT, /0–5/u);
  assert.match(
    FEIYU_AI_SYSTEM_PROMPT,
    /只有 attack、build、gather、skip 可以重复/u
  );
  assert.match(
    FEIYU_AI_SYSTEM_PROMPT,
    /follow、stay、guard、undo_build、chat、pause、resume、status 在同一 plan 中各自最多出现一次/u
  );
});

test('LLM schema accepts five-step V2 plans and supplies omitted collection count', () => {
  const plan = [
    gather('tree', 1),
    gather('stone', 200),
    { action: 'pause' },
    { action: 'resume' },
    { action: 'status' }
  ];

  assert.deepEqual(model(plan).plan, plan);

  for (const resource of HARVEST_RESOURCES) {
    assert.deepEqual(
      model([{ action: 'gather', resource }]).plan,
      [gather(resource)]
    );

    assert.deepEqual(
      model([{ action: 'skip', resource }]).plan,
      [{ action: 'skip', resource }]
    );
  }

  assert.deepEqual(model([{ action: 'skip' }]).plan, [
    { action: 'skip' }
  ]);

  const repeated = Array.from({ length: 5 }, () => gather('tree', 10));
  assert.deepEqual(model(repeated).plan, repeated);

  assert.equal(model([...plan, { action: 'skip' }]), null);
});

test('model and planner agree on V1 singleton actions and repeatable queue operations', () => {
  const singletons = [
    { action: 'follow' },
    { action: 'stay' },
    { action: 'guard' },
    { action: 'undo_build' },
    { action: 'chat', text: '收到！' },
    { action: 'pause' },
    { action: 'resume' },
    { action: 'status' }
  ];

  for (const step of singletons) {
    assert.ok(model([step]), step.action);
    assert.ok(validate([step]), step.action);

    for (const plan of [
      [step, step],
      [step, gather(), step]
    ]) {
      assert.equal(validate(plan), null, step.action);
      assert.equal(model(plan), null, step.action);
    }
  }

  // Uniqueness is by action name, not equality of the full payload.
  const chats = [
    { action: 'chat', text: '第一句' },
    { action: 'chat', text: '第二句' }
  ];
  assert.equal(validate(chats), null);
  assert.equal(model(chats), null);

  for (const step of [
    { action: 'attack', targetKind: 'mob' },
    { action: 'build', template: 'heart', material: 'glowstone', size: 5, anchor: 'player_front' },
    gather('tree', 10),
    { action: 'skip' },
    { action: 'skip', resource: 'stone' }
  ]) {
    const plan = [step, step];
    assert.deepEqual(validate(plan).plan, plan, step.action);
    assert.deepEqual(model(plan).plan, plan, step.action);
  }
});

test('LLM schema rejects invalid resources, counts, unknown fields and unsafe wire tokens', () => {
  const invalid = [
    { action: 'gather' },
    { action: 'gather', count: 1 },
    gather('diamond', 1),
    gather('amethyst', 1),
    gather('lucky', 1),
    gather('thunderwood', 1),
    gather('glowstone', 1),
    gather('snow', 1),
    gather('tree', 0),
    gather('tree', -1),
    gather('tree', 201),
    gather('tree', 2.5),
    gather('tree', '20'),
    gather('tree', null),
    gather('tree', true),
    { ...gather(), blockId: 6 },
    { ...gather(), inventoryCount: 999 },
    { ...gather(), position: { x: 1 } },
    { ...gather(), taskId: 'gt_1' },
    { action: 'pause', ownerKey: 'PLAYER' },
    { action: 'resume', enabled: true },
    { action: 'skip', resource: 'diamond' },
    { action: 'skip', resource: null },
    { action: 'skip', count: 1 },
    { action: 'status', text: 'hello' }
  ];

  for (const step of invalid) {
    assert.equal(
      model([{ action: 'follow' }, step]),
      null,
      JSON.stringify(step)
    );
  }

  const malformed = [
    '{"action":"gather","resource":"tree","count":1,"count":2}',
    '{"action":"gather","resource":"tree","count":1,"\\u0063ount":2}',
    '{"action":"gather","resource":"tree","resource":"stone","count":1}',
    '{"action":"gather","resource":"tree","count":1e2}',
    '{"action":"gather","resource":"tree","count":1.0000000000000000001}',
    '{"action":"gather","resource":"tree","count":20,"__proto__":{}}',
    '{"action":"gather","resource":"tree","constructor":{}}',
    '{"action":"skip","resource":"tree","prototype":true}',
    '{"action":"pause","action":"resume"}'
  ];

  for (const step of malformed) {
    const content = `{"reply":"收到！","plan":[${step}]}`;
    assert.equal(parseFeiyuModelReply(content), null, step);
  }

  // Existing JSON integer-valued decimal compatibility is retained.
  assert.equal(
    parseFeiyuModelReply(
      '{"reply":"收到！","plan":[{"action":"gather","resource":"tree","count":20.0}]}'
    ).plan[0].count,
    20
  );

  assert.equal({}.polluted, undefined);
});

function makePlayer(id, ownerKey) {
  return {
    id,
    name: ownerKey,
    socket: { id },
    joined: true,
    isActive: true,
    isDead: false,
    hp: 20,
    maxHp: 20,
    slot: 0,
    x: CELL.x + 15,
    y: CELL.y + 2.25,
    z: CELL.z + 15,
    saveSession: { profileKey: ownerKey }
  };
}

function makeProfile(name, tree = 0) {
  return {
    name,
    inventory: {
      tree,
      stone: 0,
      dirt: 0,
      sand: 0,
      coal: 0,
      iron: 0,
      diamond: 3
    },
    salvageLedger: readSalvageLedger(),
    health: 20,
    updatedAt: 1
  };
}

function fixture() {
  const host = makePlayer('p_host', 'HOST');
  const owner = makePlayer('p_owner', 'OWNER');
  const other = makePlayer('p_other', 'OTHER');

  const room = {
    hostId: host.id,
    players: new Map([host, owner, other].map(player => [player.id, player])),
    profiles: new Map(),
    feiyuCompanions: new Map(),
    blockChanges: new Map(),
    castle: null,
    largeCastle: null,
    arena: null
  };

  room.blockChanges.wildPreserve = ['preserved-test-chunk'];

  for (const player of room.players.values()) {
    const key = player.saveSession.profileKey;

    room.profiles.set(key, makeProfile(key));
    room.feiyuCompanions.set(key, {
      hp: 30,
      position: { ...CELL }
    });
  }

  const sent = [];
  const broadcasts = [];
  const saves = [];
  const terrainReads = [];
  const wonderReads = [];

  const environment = {
    clock: 10_000,
    saveFails: false,
    saveThrows: false,
    blockId: BLOCK_IDS.tree,
    wonders: [],
    home: false,
    park: false,
    snow: false,
    arena: false,
    landmarks: [],
    restricted: new Set()
  };

  let requestSeq = 0;

  function getActiveOwnerKey(currentRoom, player) {
    if (!player?.joined ||
        player.removed ||
        currentRoom.players.get(player.id) !== player) {
      return null;
    }

    return player.saveSession?.profileKey ?? null;
  }

  function activeOwners(currentRoom) {
    const owners = new Map();

    for (const player of currentRoom.players.values()) {
      const key = getActiveOwnerKey(currentRoom, player);
      if (key) owners.set(key, player);
    }

    return owners;
  }

  function ownsProfile(currentRoom, player, key) {
    return getActiveOwnerKey(currentRoom, player) === key;
  }

  function sendJson(socket, payload) {
    // Mirror the real socket boundary rather than holding live references
    // to mutable server objects.
    sent.push({
      socket,
      payload: structuredClone(payload)
    });
  }

  const server = createFeiyuGatherServer({
    room,
    sendJson,

    broadcast(payload) {
      broadcasts.push(structuredClone(payload));

      for (const player of room.players.values()) {
        if (player.joined) sendJson(player.socket, payload);
      }
    },

    saveRoom(currentRoom) {
      assert.equal(currentRoom, room);

      saves.push({
        blocks: structuredClone([...currentRoom.blockChanges.entries()]),
        profiles: structuredClone([...currentRoom.profiles.entries()])
      });

      if (environment.saveThrows) throw new Error('simulated save error');
      return environment.saveFails ? null : environment.clock;
    },

    activeOwners,
    getActiveOwnerKey,
    ownsProfile,

    readProfileForSave(currentRoom, key, payload, name) {
      assert.equal(currentRoom, room);
      assert.equal(name, key);
      assert.deepEqual(payload.inventory, {});
      return makeProfile(name);
    },

    naturalBlockId(x, y, z, preserve) {
      terrainReads.push({ x, y, z, preserve });
      return environment.blockId;
    },

    naturalWonders(x, z, preserve) {
      wonderReads.push({ x, z, preserve });
      return environment.wonders;
    },

    landAt(currentRoom, cell) {
      assert.equal(currentRoom, room);
      assert.ok(Number.isSafeInteger(cell.x));
      assert.ok(Number.isSafeInteger(cell.z));
      return environment.home ? { owner: 'HOME_OWNER' } : null;
    },

    inPark() {
      return environment.park;
    },

    protectedSnowCell() {
      return environment.snow;
    },

    arenaProtects(site) {
      assert.equal(site, room.arena.site);
      return environment.arena;
    },

    isCastleSite(site) {
      return Number.isFinite(site?.x) && Number.isFinite(site?.z);
    },

    FEIYU_LANDMARK_SITES: environment.landmarks,
    appendSalvageLedger,
    blockEditKey,
    now: () => environment.clock,
    isRestricted: player => environment.restricted.has(player.id)
  });

  function messages(player, type) {
    return sent
      .filter(item => item.socket === player.socket &&
        (!type || item.payload.type === type))
      .map(item => item.payload);
  }

  function sync(player = owner, ownerKey = owner.saveSession.profileKey) {
    return messages(player, 'feiyu_task_sync')
      .filter(payload => payload.ownerKey === ownerKey)
      .at(-1);
  }

  function task(action, extra = {}, player = owner) {
    const requestId = `task_${++requestSeq}`;
    server.handleTask(player, {
      type: 'feiyu_task',
      requestId,
      action,
      ...extra
    });

    return sync(player, player.saveSession?.profileKey);
  }

  function enqueue(tasks = [gather('tree', 3)], player = owner, replace = true) {
    return task('enqueue', { tasks, replace }, player);
  }

  function harvest(extra = {}, caller = host) {
    const ownerKey = extra.ownerKey ?? owner.saveSession?.profileKey ?? 'OWNER';
    const active = server.tasksByOwner.get(ownerKey)?.activeTask;

    const request = {
      type: 'feiyu_harvest',
      requestId: `harvest_${++requestSeq}`,
      ownerKey,
      taskId: active?.taskId ?? 'gt_999',
      resource: active?.resource ?? 'tree',
      ...CELL,
      ...extra
    };

    const before = sent.length;
    server.handleHarvest(caller, request);

    const response = sent.slice(before).find(item =>
      item.socket === caller.socket &&
      item.payload.type === 'feiyu_harvest_result'
    );

    assert.ok(response, `Missing result for ${JSON.stringify(request)}`);
    return response.payload;
  }

  function tick(ms = HARVEST_MIN_INTERVAL_MS) {
    environment.clock += ms;
  }

  return {
    room,
    host,
    owner,
    other,
    sent,
    saves,
    broadcasts,
    terrainReads,
    wonderReads,
    environment,
    server,
    messages,
    sync,
    task,
    enqueue,
    harvest,
    tick
  };
}

test('non-host owner enqueues a queue and only its owner and room host receive the snapshot', () => {
  const f = fixture();

  const snapshot = f.enqueue([
    gather('tree', 3),
    gather('stone', 5),
    { action: 'guard' }
  ]);

  assert.equal(snapshot.type, 'feiyu_task_sync');
  assert.equal(snapshot.ownerKey, 'OWNER');
  assert.equal(snapshot.hostId, f.host.id);
  assert.equal(snapshot.state, 'running');
  assert.ok(snapshot.revision > 0);
  assert.ok(snapshot.message);

  assert.equal(snapshot.activeTask.action, 'gather');
  assert.equal(snapshot.activeTask.resource, 'tree');
  assert.equal(snapshot.activeTask.target, 3);
  assert.equal(snapshot.activeTask.earned, 0);
  assert.match(snapshot.activeTask.taskId, /^gt_\d+$/);

  assert.equal(snapshot.queue.length, 2);
  assert.equal(snapshot.queue[0].resource, 'stone');
  assert.equal(snapshot.queue[0].target, 5);
  assert.equal(snapshot.queue[0].earned, 0);
  assert.equal(snapshot.queue[1].action, 'guard');

  assert.equal(
    new Set([
      snapshot.activeTask.taskId,
      ...snapshot.queue.map(step => step.taskId)
    ]).size,
    3
  );

  assert.deepEqual(f.sync(f.host, 'OWNER'), snapshot);
  assert.equal(f.messages(f.other, 'feiyu_task_sync').length, 0);
  assert.equal(Object.hasOwn(snapshot, 'salvageLedger'), false);
  assert.equal(Object.hasOwn(snapshot, 'inventory'), false);
  assert.equal(f.saves.length, 0);
});

test('task protocol rejects invalid input atomically without replacing a valid queue', () => {
  const f = fixture();
  const original = f.enqueue([gather('tree', 5)]);
  const before = structuredClone(f.server.tasksByOwner.get('OWNER'));

  const invalid = [
    [],
    null,
    {},
    [null],
    [{ action: 'gather', resource: 'tree' }],
    [gather('diamond', 1)],
    [gather('tree', 0)],
    [gather('tree', 201)],
    [gather('tree', 1.5)],
    [gather('tree', '20')],
    [{ ...gather(), earned: 20 }],
    [{ ...gather(), target: 200 }],
    [{ ...gather(), taskId: 'gt_forged' }],
    [{ ...gather(), inventory: { tree: 999 } }],
    [{ action: 'attack', targetKind: 'mob' }],
    [{ action: 'build', template: 'house', material: 'tree' }],
    [{ action: 'pause' }],
    [{ action: 'guard' }],
    [{ action: 'stay' }, gather('tree', 3)],
    [gather(), { action: 'guard' }, { action: 'follow' }],
    [gather(), { action: 'guard', resource: 'tree' }],
    Array.from({ length: 6 }, () => gather('tree', 1))
  ];

  for (const tasks of invalid) {
    f.task('enqueue', { tasks, replace: true });

    assert.deepEqual(
      f.server.tasksByOwner.get('OWNER'),
      before,
      JSON.stringify(tasks)
    );

    assert.deepEqual(f.sync(), original);
  }

  f.task('enqueue', { tasks: [gather()], replace: 'yes' });
  f.task('enqueue', { tasks: [gather()], ownerKey: 'OTHER' });
  f.task('skip', { resource: 'diamond' });
  f.task('unknown');

  assert.deepEqual(f.server.tasksByOwner.get('OWNER'), before);
  assert.equal(f.server.tasksByOwner.has('OTHER'), false);

  for (const requestId of ['', 'bad id', 'x'.repeat(65), null, 123]) {
    f.task('stop', { requestId });
    assert.deepEqual(f.server.tasksByOwner.get('OWNER'), before);
  }

  f.owner.joined = false;
  f.task('stop');
  assert.deepEqual(f.server.tasksByOwner.get('OWNER'), before);

  f.owner.joined = true;
  f.owner.saveSession = null;
  f.server.handleTask(f.owner, {
    type: 'feiyu_task',
    requestId: 'missing_session',
    action: 'stop'
  });

  assert.deepEqual(f.server.tasksByOwner.get('OWNER'), before);
});

test('append retains existing progress, replacement allocates fresh task IDs and total queue is bounded', () => {
  const f = fixture();
  const first = f.enqueue([gather('tree', 4)]);

  assert.equal(f.harvest().ok, true);

  const appended = f.enqueue([
    gather('stone', 2),
    gather('sand', 3)
  ], f.owner, false);

  assert.equal(appended.activeTask.taskId, first.activeTask.taskId);
  assert.equal(appended.activeTask.earned, 1);
  assert.equal(appended.queue.length, 2);

  f.enqueue([
    gather('coal', 4),
    gather('iron', 5),
    gather('dirt', 6)
  ], f.owner, false);

  assert.deepEqual(f.sync(), appended);

  const replaced = f.enqueue([gather('iron', 2)]);

  assert.notEqual(replaced.activeTask.taskId, first.activeTask.taskId);
  assert.equal(replaced.activeTask.resource, 'iron');
  assert.equal(replaced.activeTask.earned, 0);
  assert.equal(replaced.queue.length, 0);

  assert.equal(f.room.profiles.get('OWNER').inventory.tree, 1);

  assert.equal(f.harvest({
    taskId: first.activeTask.taskId,
    resource: 'tree'
  }).reason, 'no_task');

  // Replacing the queue must not reset the per-owner harvest cooldown.
  f.environment.blockId = BLOCK_IDS.iron;
  assert.equal(f.harvest({ x: CELL.x + 1 }).reason, 'cooldown');
});

test('appending preserves a paused task, its progress and pause reason until explicit replacement', () => {
  const f = fixture();

  f.enqueue([gather('tree', 4)]);
  assert.equal(f.harvest().earned, 1);

  const paused = f.task('pause');
  const entry = f.server.tasksByOwner.get('OWNER');

  assert.equal(entry.pauseReason, 'manual');

  const appended = f.enqueue([
    gather('stone', 2),
    { action: 'guard' }
  ], f.owner, false);

  assert.equal(appended.state, 'paused');
  assert.equal(entry.pauseReason, 'manual');
  assert.deepEqual(appended.activeTask, paused.activeTask);
  assert.equal(appended.activeTask.earned, 1);
  assert.equal(appended.queue.length, 2);
  assert.equal(appended.queue[0].resource, 'stone');
  assert.equal(appended.queue[1].action, 'guard');
  assert.ok(appended.revision > paused.revision);
  assert.deepEqual(f.sync(f.host, 'OWNER'), appended);

  f.tick();
  assert.equal(f.harvest({ x: CELL.x + 1 }).reason, 'no_task');

  const replaced = f.enqueue([gather('tree', 2)]);
  assert.equal(replaced.state, 'running');
  assert.equal(entry.pauseReason, null);
  assert.notEqual(replaced.activeTask.taskId, paused.activeTask.taskId);
  assert.deepEqual(replaced.queue, []);
});

test('atomic settlement commits a natural block, inventory, ledger and private owner result', () => {
  const f = fixture();

  f.room.profiles.set('OWNER', makeProfile('OWNER', 7));

  const original = f.room.profiles.get('OWNER');
  const originalLedger = structuredClone(original.salvageLedger);
  const initial = f.enqueue([gather('tree', 2)]);
  const result = f.harvest();

  assert.equal(result.ok, true);
  assert.equal(result.ownerKey, 'OWNER');
  assert.equal(result.taskId, initial.activeTask.taskId);
  assert.equal(result.resource, 'tree');
  assert.equal(result.earned, 1);
  assert.equal(result.target, 2);
  assert.equal(result.completed, false);

  const expectedEdit = { ...CELL, blockId: 0 };
  const key = blockEditKey(CELL);

  assert.deepEqual(f.room.blockChanges.get(key), expectedEdit);

  const next = f.room.profiles.get('OWNER');

  assert.notEqual(next, original);
  assert.notEqual(next.inventory, original.inventory);
  assert.equal(next.inventory.tree, 8);
  assert.equal(next.inventory.diamond, 3);
  assert.equal(original.inventory.tree, 7);
  assert.deepEqual(original.salvageLedger, originalLedger);

  assert.deepEqual(
    next.salvageLedger,
    appendSalvageLedger(structuredClone(originalLedger), { tree: 1 })
  );

  assert.equal(f.saves.length, 1);
  assert.deepEqual(new Map(f.saves[0].blocks).get(key), expectedEdit);
  assert.deepEqual(new Map(f.saves[0].profiles).get('OWNER'), next);

  assert.deepEqual(f.broadcasts, [
    { type: 'block_change', ...expectedEdit }
  ]);

  for (const player of [f.host, f.owner, f.other]) {
    assert.deepEqual(f.messages(player, 'block_change'), f.broadcasts);
  }

  const privateResult = f.messages(f.owner, 'feiyu_harvest_result').at(-1);
  const hostResult = f.messages(f.host, 'feiyu_harvest_result').at(-1);

  assert.equal(privateResult.inventoryCount, 8);
  assert.equal(privateResult.earned, 1);
  assert.deepEqual(privateResult.salvageLedger, next.salvageLedger);

  assert.equal(Object.hasOwn(hostResult, 'salvageLedger'), false);
  assert.equal(Object.hasOwn(hostResult, 'inventoryCount'), false);
  assert.equal(f.messages(f.other, 'feiyu_harvest_result').length, 0);

  assert.deepEqual(hostResult, result);

  const updated = f.sync();
  assert.equal(updated.activeTask.earned, 1);
  assert.ok(updated.revision > initial.revision);
  assert.deepEqual(f.sync(f.host, 'OWNER'), updated);

  assert.equal(f.terrainReads.length, 1);
  assert.equal(f.wonderReads.length, 1);

  assert.equal(
    f.terrainReads[0].preserve,
    f.room.blockChanges.wildPreserve
  );

  assert.equal(
    f.wonderReads[0].preserve,
    f.room.blockChanges.wildPreserve
  );
});

test('the owner/host receives exactly one result containing its own ledger', () => {
  const f = fixture();

  f.enqueue([gather('tree', 1)], f.host);

  const result = f.harvest({ ownerKey: 'HOST' });

  assert.equal(result.ok, true);
  assert.equal(result.completed, true);
  assert.equal(result.inventoryCount, 1);
  assert.ok(Object.hasOwn(result, 'salvageLedger'));

  assert.equal(f.messages(f.host, 'feiyu_harvest_result').length, 1);
  assert.equal(f.messages(f.owner, 'feiyu_harvest_result').length, 0);

  const final = f.sync(f.host, 'HOST');
  assert.equal(final.state, 'completed');
  assert.equal(final.activeTask, null);
  assert.deepEqual(final.queue, []);
});

test('all six natural resource mappings settle through the same authoritative transaction', () => {
  for (const [resource, blockId] of [
    ...Object.entries(BLOCK_IDS),
    ['tree', 11]
  ]) {
    const f = fixture();

    f.environment.blockId = blockId;
    f.enqueue([gather(resource, 1)]);

    const result = f.harvest();

    assert.equal(result.ok, true, `${resource}:${blockId}`);
    assert.equal(result.completed, true);
    assert.equal(result.earned, 1);
    assert.equal(f.room.profiles.get('OWNER').inventory[resource], 1);

    assert.deepEqual(
      f.room.profiles.get('OWNER').salvageLedger,
      appendSalvageLedger(readSalvageLedger(), { [resource]: 1 })
    );
  }
});

test('save failure restores the exact previous profile, ledger, earned count and harvest timestamp', () => {
  for (const failure of ['saveFails', 'saveThrows']) {
    const f = fixture();
    f.room.profiles.set('OWNER', makeProfile('OWNER', 9));

    const initial = f.enqueue([gather('tree', 2)]);
    const profile = f.room.profiles.get('OWNER');
    const before = structuredClone(profile);
    const entry = f.server.tasksByOwner.get('OWNER');

    f.environment[failure] = true;

    const failed = f.harvest();

    assert.equal(failed.ok, false);
    assert.equal(failed.reason, 'save_failed');
    assert.equal(f.room.blockChanges.has(blockEditKey(CELL)), false);

    assert.equal(f.room.profiles.get('OWNER'), profile);
    assert.deepEqual(profile, before);
    assert.deepEqual(profile.salvageLedger, before.salvageLedger);

    assert.equal(entry.activeTask.earned, 0);
    assert.equal(entry.lastHarvestAt, null);
    assert.equal(entry.state, 'running');
    assert.equal(entry.revision, initial.revision);

    assert.equal(f.broadcasts.length, 0);
    assert.equal(f.messages(f.owner, 'feiyu_harvest_result').length, 0);
    assert.deepEqual(f.sync(), initial);

    // The same cell can immediately be retried: no phantom cooldown,
    // committed edit, inventory increment or task completion survived.
    f.environment[failure] = false;

    const retried = f.harvest();

    assert.equal(retried.ok, true);
    assert.equal(retried.earned, 1);
    assert.equal(f.room.profiles.get('OWNER').inventory.tree, 10);
    assert.equal(f.broadcasts.length, 1);
  }
});

test('a failed final harvest does not advance to the following task', () => {
  const f = fixture();

  f.enqueue([
    gather('tree', 2),
    gather('stone', 1),
    { action: 'guard' }
  ]);

  assert.equal(f.harvest().ok, true);
  const snapshot = f.sync();
  const profile = f.room.profiles.get('OWNER');
  const timestamp = f.server.tasksByOwner.get('OWNER').lastHarvestAt;

  f.tick();
  f.environment.saveFails = true;

  const failed = f.harvest({ x: CELL.x + 1 });

  assert.equal(failed.reason, 'save_failed');
  assert.equal(f.room.profiles.get('OWNER'), profile);
  assert.equal(f.room.blockChanges.size, 1);
  assert.deepEqual(f.sync(), snapshot);

  const entry = f.server.tasksByOwner.get('OWNER');

  assert.equal(entry.activeTask.earned, 1);
  assert.equal(entry.activeTask.resource, 'tree');
  assert.equal(entry.lastHarvestAt, timestamp);
  assert.equal(entry.queue.length, 2);

  f.environment.saveFails = false;

  const retried = f.harvest({ x: CELL.x + 1 });

  assert.equal(retried.completed, true);
  assert.equal(retried.earned, 2);
  assert.equal(f.sync().activeTask.resource, 'stone');
  assert.equal(f.sync().activeTask.earned, 0);
});

test('first-profile creation is server-owned and is removed again on save failure', () => {
  const f = fixture();
  f.room.profiles.delete('OWNER');
  f.enqueue([gather('tree', 1)]);

  f.environment.saveFails = true;
  assert.equal(f.harvest().reason, 'save_failed');
  assert.equal(f.room.profiles.has('OWNER'), false);
  assert.equal(f.room.blockChanges.size, 0);

  f.environment.saveFails = false;

  const result = f.harvest();

  assert.equal(result.ok, true);
  assert.equal(f.room.profiles.get('OWNER').inventory.tree, 1);
  assert.equal(f.room.profiles.get('OWNER').name, 'OWNER');
});

test('two companions racing for the same natural block settle exactly once', () => {
  const f = fixture();

  f.enqueue([gather('tree', 3)], f.owner);
  f.enqueue([gather('tree', 3)], f.other);

  const first = f.harvest({ ownerKey: 'OWNER' });
  const second = f.harvest({ ownerKey: 'OTHER' });

  assert.equal(first.ok, true);
  assert.equal(second.ok, false);
  assert.equal(second.reason, 'player_edit');

  assert.equal(f.room.blockChanges.size, 1);
  assert.equal(f.room.blockChanges.get(blockEditKey(CELL)).blockId, 0);

  assert.equal(f.room.profiles.get('OWNER').inventory.tree, 1);
  assert.equal(f.room.profiles.get('OTHER').inventory.tree, 0);

  assert.equal(f.server.tasksByOwner.get('OWNER').activeTask.earned, 1);
  assert.equal(f.server.tasksByOwner.get('OTHER').activeTask.earned, 0);

  assert.equal(f.server.tasksByOwner.get('OTHER').lastHarvestAt, null);
  assert.equal(f.broadcasts.length, 1);
  assert.equal(f.saves.length, 1);

  // The losing request must fail before reading or crediting terrain.
  assert.equal(f.terrainReads.length, 1);
});

test('external inventory spending cannot change the task earned counter', () => {
  const f = fixture();
  f.room.profiles.set('OWNER', makeProfile('OWNER', 10));

  f.enqueue([gather('tree', 3)]);

  assert.equal(f.harvest().earned, 1);
  assert.equal(f.room.profiles.get('OWNER').inventory.tree, 11);

  const afterFirst = f.room.profiles.get('OWNER');

  // Simulate a separately committed crafting/building transaction.
  f.room.profiles.set('OWNER', {
    ...afterFirst,
    inventory: { ...afterFirst.inventory, tree: 3 }
  });

  f.tick();

  const second = f.harvest({ x: CELL.x + 1 });

  assert.equal(second.ok, true);
  assert.equal(second.earned, 2);
  assert.equal(second.completed, false);
  assert.equal(f.room.profiles.get('OWNER').inventory.tree, 4);
  assert.equal(f.sync().activeTask.earned, 2);

  const afterSecond = f.room.profiles.get('OWNER');

  f.room.profiles.set('OWNER', {
    ...afterSecond,
    inventory: { ...afterSecond.inventory, tree: 0 }
  });

  f.tick();

  const third = f.harvest({ x: CELL.x + 2 });

  assert.equal(third.earned, 3);
  assert.equal(third.completed, true);
  assert.equal(f.room.profiles.get('OWNER').inventory.tree, 1);
  assert.equal(f.sync().state, 'completed');
});

test('stale client inventory is reconciled against the real server salvage ledger', () => {
  const f = fixture();
  f.room.profiles.set('OWNER', makeProfile('OWNER', 10));

  const staleProfile = structuredClone(f.room.profiles.get('OWNER'));

  f.enqueue([gather('tree', 3)]);
  assert.equal(f.harvest().ok, true);

  f.tick();
  assert.equal(f.harvest({ x: CELL.x + 1 }).ok, true);

  const current = f.room.profiles.get('OWNER');

  assert.equal(current.inventory.tree, 12);

  // Match readProfileForSave: project the client inventory, then apply
  // the authoritative delta since its last acknowledged ledger.
  const staleInventory = { ...staleProfile.inventory };

  const patch = reconcileSalvageInventory(
    staleInventory,
    readSalvageLedger(staleProfile.salvageLedger),
    readSalvageLedger(current.salvageLedger)
  );

  Object.assign(staleInventory, patch);

  assert.equal(staleInventory.tree, 12);

  // An up-to-date client must not receive those credits a second time.
  const acknowledged = { ...current.inventory };

  Object.assign(acknowledged, reconcileSalvageInventory(
    acknowledged,
    readSalvageLedger(current.salvageLedger),
    readSalvageLedger(current.salvageLedger)
  ));

  assert.equal(acknowledged.tree, 12);

  // A stale client that spent three wood before receiving the two
  // credits should retain the spending as well as the new credits.
  const spentInventory = { ...staleProfile.inventory, tree: 7 };

  Object.assign(spentInventory, reconcileSalvageInventory(
    spentInventory,
    readSalvageLedger(staleProfile.salvageLedger),
    readSalvageLedger(current.salvageLedger)
  ));

  assert.equal(spentInventory.tree, 9);
});

test('pause, resume, targeted skip, status and stop preserve credited inventory', () => {
  const f = fixture();

  f.enqueue([
    gather('tree', 3),
    gather('stone', 5),
    gather('iron', 2),
    { action: 'guard' }
  ]);

  assert.equal(f.harvest().earned, 1);

  const paused = f.task('pause');

  assert.equal(paused.state, 'paused');
  assert.equal(paused.activeTask.earned, 1);
  assert.equal(f.server.tasksByOwner.get('OWNER').pauseReason, 'manual');

  f.tick();

  assert.equal(f.harvest({ x: CELL.x + 1 }).reason, 'no_task');

  const queried = f.task('status');

  assert.equal(queried.state, 'paused');
  assert.equal(queried.revision, paused.revision);
  assert.equal(queried.activeTask.earned, 1);
  assert.match(queried.message, /1\/3/u);

  const skippedFuture = f.task('skip', { resource: 'stone' });

  assert.equal(skippedFuture.state, 'paused');
  assert.equal(skippedFuture.activeTask.resource, 'tree');
  assert.equal(skippedFuture.activeTask.earned, 1);
  assert.equal(skippedFuture.queue.length, 2);
  assert.equal(skippedFuture.queue[0].resource, 'iron');

  const resumed = f.task('resume');

  assert.equal(resumed.state, 'running');
  assert.equal(resumed.activeTask.earned, 1);

  const skippedCurrent = f.task('skip', { resource: 'tree' });

  assert.equal(skippedCurrent.activeTask.resource, 'iron');
  assert.equal(skippedCurrent.activeTask.earned, 0);
  assert.equal(skippedCurrent.state, 'running');

  const oldId = skippedCurrent.activeTask.taskId;
  const stopped = f.task('stop');

  assert.equal(stopped.state, 'idle');
  assert.equal(stopped.activeTask, null);
  assert.deepEqual(stopped.queue, []);
  assert.equal(f.room.profiles.get('OWNER').inventory.tree, 1);
  assert.equal(f.room.blockChanges.size, 1);

  assert.equal(f.harvest({
    x: CELL.x + 1,
    resource: 'iron',
    taskId: oldId
  }).reason, 'no_task');

  f.task('resume');

  assert.equal(f.sync().state, 'idle');
  assert.equal(f.sync().activeTask, null);
  assert.equal(f.saves.length, 1);
});

test('task-bound skip rejects stale IDs without consuming the next same-resource task', () => {
  const f = fixture();
  const initial = f.enqueue([
    gather('tree', 1),
    gather('tree', 2),
    gather('tree', 3)
  ]);

  const taskId = initial.activeTask.taskId;
  const advanced = f.task('skip', {
    requestId: 'bound_skip',
    taskId
  });

  assert.deepEqual(advanced.activeTask, initial.queue[0]);
  assert.deepEqual(advanced.queue, [initial.queue[1]]);

  f.task('skip', { requestId: 'delayed_skip', taskId });

  assert.deepEqual(f.messages(f.owner, 'feiyu_task_result').at(-1), {
    type: 'feiyu_task_result',
    requestId: 'delayed_skip',
    ok: false,
    reason: 'stale'
  });

  assert.deepEqual(f.task('status'), advanced);
  assert.deepEqual(f.sync(f.host, 'OWNER'), advanced);

  const unbound = { requestId: 'unbound_skip' };
  const once = f.task('skip', unbound);

  assert.deepEqual(once.activeTask, initial.queue[1]);
  assert.deepEqual(once.queue, []);
  assert.deepEqual(f.task('skip', unbound), once);
  assert.deepEqual(f.task('status'), once);

  f.task('stop');
  f.task('skip', {
    requestId: 'stopped_skip',
    taskId: once.activeTask.taskId
  });

  assert.equal(f.messages(f.owner, 'feiyu_task_result').at(-1).reason, 'stale');
  assert.equal(f.sync().state, 'idle');
});

test('resource-targeted skips require the task ID and resource to match the same task', () => {
  const f = fixture();
  const initial = f.enqueue([
    gather('tree', 1),
    gather('tree', 2),
    gather('stone', 3),
    gather('tree', 4)
  ]);

  assert.equal(f.harvest().completed, true);
  const advanced = f.sync();

  assert.deepEqual(advanced.activeTask, initial.queue[0]);
  assert.deepEqual(advanced.queue, initial.queue.slice(1));

  for (const [requestId, resource, taskId] of [
    ['completed_skip', 'tree', initial.activeTask.taskId],
    ['wrong_resource_skip', 'stone', advanced.activeTask.taskId],
    ['wrong_queued_skip', 'tree', advanced.queue[0].taskId]
  ]) {
    f.task('skip', { requestId, resource, taskId });

    assert.deepEqual(f.messages(f.owner, 'feiyu_task_result').at(-1), {
      type: 'feiyu_task_result',
      requestId,
      ok: false,
      reason: 'stale'
    });

    assert.deepEqual(f.task('status'), advanced);
    assert.deepEqual(f.sync(f.host, 'OWNER'), advanced);
  }

  // An exact queued ID must not consume the active same-resource task.
  const skippedFuture = f.task('skip', {
    resource: 'tree',
    taskId: advanced.queue[1].taskId
  });

  assert.deepEqual(skippedFuture.activeTask, advanced.activeTask);
  assert.deepEqual(skippedFuture.queue, [advanced.queue[0]]);

  const skippedCurrent = f.task('skip', {
    resource: 'tree',
    taskId: advanced.activeTask.taskId
  });

  assert.deepEqual(skippedCurrent.activeTask, advanced.queue[0]);
  assert.deepEqual(skippedCurrent.queue, []);
});

test('mutation receipts are owner-scoped, bounded and unaffected by status queries', () => {
  const f = fixture();
  const append = {
    requestId: 'append_once',
    tasks: [gather('tree', 2)],
    replace: false
  };

  const first = f.task('enqueue', append);
  assert.deepEqual(f.task('enqueue', append), first);
  assert.deepEqual(first.queue, []);

  // Another authenticated owner may independently use the same ID.
  const other = f.task('enqueue', append, f.other);
  assert.equal(other.ownerKey, 'OTHER');
  assert.equal(other.activeTask.resource, 'tree');
  assert.notEqual(other.activeTask.taskId, first.activeTask.taskId);

  // The original receipt remains among the last 32 mutations.
  for (let index = 0; index < 31; index++) {
    f.enqueue([gather('stone', 3)]);
  }

  const replaced = f.sync();

  for (let index = 0; index < 40; index++) {
    assert.deepEqual(f.task('status'), replaced);
  }

  assert.deepEqual(f.task('enqueue', append), replaced);

  // A 33rd distinct mutation evicts the oldest receipt.
  f.enqueue([gather('stone', 4)]);
  const appended = f.task('enqueue', append);

  assert.equal(appended.activeTask.resource, 'stone');
  assert.equal(appended.queue.length, 1);
  assert.equal(appended.queue[0].resource, 'tree');
  assert.deepEqual(f.task('enqueue', append), appended);
});

test('replayed controls cannot pause, resume or stop a later queue', () => {
  const f = fixture();
  f.enqueue();

  const pause = { requestId: 'pause_once' };
  const resume = { requestId: 'resume_once' };
  const stop = { requestId: 'stop_once' };

  f.task('pause', pause);
  const running = f.task('resume', resume);
  assert.deepEqual(f.task('pause', pause), running);

  const paused = f.task('pause');
  assert.deepEqual(f.task('resume', resume), paused);

  f.task('stop', stop);
  const replacement = f.enqueue([gather('iron', 5)]);

  assert.deepEqual(f.task('stop', stop), replacement);
  assert.deepEqual(f.task('status'), replacement);
});

test('untargeted skip advances once and preserves a paused queue', () => {
  const f = fixture();

  f.enqueue([
    gather('tree', 1),
    gather('stone', 2),
    gather('coal', 3)
  ]);

  f.task('pause');

  const skipped = f.task('skip');

  assert.equal(skipped.state, 'paused');
  assert.equal(skipped.activeTask.resource, 'stone');
  assert.equal(skipped.queue.length, 1);

  const unchanged = f.task('skip', { resource: 'iron' });

  assert.deepEqual(unchanged, skipped);
  assert.equal(f.harvest().reason, 'no_task');
});

test('completed tasks advance in order and expose the final posture without permitting further harvests', () => {
  for (const action of ['follow', 'stay', 'guard']) {
    const f = fixture();

    const initial = f.enqueue([
      gather('tree', 1),
      gather('stone', 1),
      { action }
    ]);

    const first = f.harvest();

    assert.equal(first.completed, true);
    assert.equal(first.earned, 1);

    const secondTask = f.sync().activeTask;

    assert.equal(secondTask.resource, 'stone');
    assert.notEqual(secondTask.taskId, initial.activeTask.taskId);

    f.environment.blockId = BLOCK_IDS.stone;
    f.tick();

    const second = f.harvest({ x: CELL.x + 1 });

    assert.equal(second.completed, true);
    assert.equal(second.earned, 1);

    const final = f.sync();

    assert.equal(final.state, 'completed');
    assert.equal(final.activeTask.action, action);
    assert.deepEqual(final.queue, []);
    assert.equal(f.sync(f.host, 'OWNER').activeTask.action, action);

    f.tick();

    assert.equal(f.harvest({
      x: CELL.x + 2,
      taskId: secondTask.taskId,
      resource: 'stone'
    }).reason, 'no_task');

    assert.equal(f.room.profiles.get('OWNER').inventory.tree, 1);
    assert.equal(f.room.profiles.get('OWNER').inventory.stone, 1);
    assert.equal(f.saves.length, 2);
  }
});

test('non-host callers, unjoined hosts and stale host objects cannot harvest', () => {
  const f = fixture();
  f.enqueue();

  assert.equal(f.harvest({}, f.owner).reason, 'not_host');
  assert.equal(f.harvest({}, f.other).reason, 'not_host');

  f.host.joined = false;
  assert.equal(f.harvest({}, f.host).reason, 'not_host');
  f.host.joined = true;

  const staleHost = {
    ...f.host,
    socket: { id: 'stale_host_socket' }
  };

  assert.equal(f.harvest({}, staleHost).reason, 'not_host');
  assert.equal(f.room.blockChanges.size, 0);
  assert.equal(f.saves.length, 0);
});

test('harvest rejects malformed coordinates, forged IDs and invalid resources', () => {
  const f = fixture();
  f.enqueue();

  const invalid = [
    { requestId: '' },
    { requestId: 'bad id' },
    { requestId: 'x'.repeat(65) },
    { requestId: 123 },
    { ownerKey: '' },
    { ownerKey: 'x'.repeat(17) },
    { ownerKey: 'bad\nowner' },
    { ownerKey: 123 },
    { taskId: '' },
    { taskId: 'bad task' },
    { taskId: 123 },
    { x: 1.5 },
    { y: '8' },
    { z: null },
    { x: NaN },
    { y: Infinity },
    { z: Number.MAX_SAFE_INTEGER + 1 },
    { resource: 'diamond' },
    { resource: 'glowstone' },
    { resource: null }
  ];

  for (const fields of invalid) {
    const result = f.harvest(fields);
    assert.equal(result.reason, 'invalid', JSON.stringify(fields));
  }

  assert.equal(f.harvest({ taskId: 'gt_999' }).reason, 'no_task');
  assert.equal(f.harvest({ resource: 'stone' }).reason, 'no_task');
  assert.equal(f.harvest({ ownerKey: 'MISSING' }).reason, 'no_companion');

  assert.equal(f.room.blockChanges.size, 0);
  assert.equal(f.saves.length, 0);
  assert.equal(f.terrainReads.length, 0);
});

test('harvesting requires an active owner and a living companion', () => {
  const f = fixture();
  f.enqueue();

  const companion = f.room.feiyuCompanions.get('OWNER');

  f.room.feiyuCompanions.delete('OWNER');
  assert.equal(f.harvest().reason, 'no_companion');

  f.room.feiyuCompanions.set('OWNER', { ...companion, hp: 0 });
  assert.equal(f.harvest().reason, 'no_companion');

  f.room.feiyuCompanions.set('OWNER', { ...companion, hp: -1 });
  assert.equal(f.harvest().reason, 'no_companion');

  f.room.feiyuCompanions.set('OWNER', companion);

  f.owner.joined = false;
  assert.equal(f.harvest().reason, 'no_companion');

  f.owner.joined = true;
  f.owner.saveSession = null;
  assert.equal(f.harvest().reason, 'no_companion');

  assert.equal(f.room.blockChanges.size, 0);
  assert.equal(f.saves.length, 0);
});

test('3D reach is checked against the authoritative companion position', () => {
  const f = fixture();

  f.enqueue();

  assert.equal(f.harvest({ x: CELL.x + 6 }).reason, 'too_far');
  assert.equal(f.harvest({ y: CELL.y + 6 }).reason, 'too_far');
  assert.equal(f.harvest({ z: CELL.z + 6 }).reason, 'too_far');

  assert.equal(
    f.harvest({ x: CELL.x + 4, y: CELL.y + 4 }).reason,
    'too_far'
  );

  const companion = f.room.feiyuCompanions.get('OWNER');

  companion.position = { ...CELL, x: CELL.x + HARVEST_REACH + 0.001 };
  assert.equal(f.harvest().reason, 'too_far');

  companion.position = { ...CELL, x: CELL.x + HARVEST_REACH };
  assert.equal(f.harvest().ok, true);

  assert.equal(f.saves.length, 1);
});

test('cooldown is per owner and permits the exact minimum interval', () => {
  const f = fixture();
  f.environment.clock = 0;

  f.enqueue([gather('tree', 3)], f.owner);
  f.enqueue([gather('tree', 3)], f.other);

  assert.equal(f.harvest().ok, true);

  assert.equal(
    f.harvest({ x: CELL.x + 1 }).reason,
    'cooldown'
  );

  // Another companion has its own independent cooldown.
  assert.equal(f.harvest({
    ownerKey: 'OTHER',
    x: CELL.x + 2
  }).ok, true);

  f.tick(HARVEST_MIN_INTERVAL_MS - 1);

  assert.equal(f.harvest({ x: CELL.x + 1 }).reason, 'cooldown');

  f.tick(1);

  assert.equal(f.harvest({ x: CELL.x + 1 }).ok, true);
  assert.equal(f.room.profiles.get('OWNER').inventory.tree, 2);
  assert.equal(f.room.profiles.get('OTHER').inventory.tree, 1);
});

test('profile cooldown survives disconnect and reconnect on a different socket', () => {
  const f = fixture();
  f.environment.clock = 0;

  f.enqueue([gather('tree', 3)]);
  assert.equal(f.harvest().ok, true);

  f.server.removePlayer(f.owner, 'OWNER');
  f.room.players.delete(f.owner.id);
  f.owner.joined = false;

  assert.equal(f.server.tasksByOwner.has('OWNER'), false);

  const returning = makePlayer('p_returning', 'OWNER');
  f.room.players.set(returning.id, returning);
  f.enqueue([gather('tree', 3)], returning);

  const next = { ownerKey: 'OWNER', x: CELL.x + 1 };

  assert.equal(f.harvest(next).reason, 'cooldown');

  f.tick(HARVEST_MIN_INTERVAL_MS - 1);
  assert.equal(f.harvest(next).reason, 'cooldown');
  assert.equal(f.room.profiles.get('OWNER').inventory.tree, 1);
  assert.equal(f.saves.length, 1);

  f.tick(1);
  assert.equal(f.harvest(next).ok, true);
  assert.equal(f.room.profiles.get('OWNER').inventory.tree, 2);
  assert.equal(f.saves.length, 2);
});

test('player-placed blocks and previous air edits are never harvested', () => {
  for (const blockId of [6, 3, 0]) {
    const f = fixture();
    f.enqueue();

    const placed = { ...CELL, blockId };
    const key = blockEditKey(CELL);

    f.room.blockChanges.set(key, placed);

    const result = f.harvest();

    assert.equal(result.reason, 'player_edit');
    assert.equal(f.room.blockChanges.get(key), placed);
    assert.equal(f.terrainReads.length, 0);
    assert.equal(f.saves.length, 0);
    assert.equal(f.room.profiles.get('OWNER').inventory.tree, 0);
  }
});

test('host-supplied block metadata cannot override authoritative terrain', () => {
  for (const blockId of [0, BLOCK_IDS.stone, 51, 52, 999]) {
    const f = fixture();

    f.environment.blockId = blockId;
    f.enqueue([gather('tree', 2)]);

    const result = f.harvest({
      blockId: BLOCK_IDS.tree,
      inventoryCount: 999,
      earned: 999,
      hasPlayerEdit: false
    });

    assert.equal(result.ok, false, String(blockId));
    assert.equal(f.room.blockChanges.size, 0);
    assert.equal(f.saves.length, 0);
    assert.equal(f.room.profiles.get('OWNER').inventory.tree, 0);
    assert.equal(f.server.tasksByOwner.get('OWNER').activeTask.earned, 0);
  }
});

test('home, castle, large castle, bridge, landmark, snow and arena protections are authoritative', () => {
  const cases = [
    ['player home', f => {
      f.environment.home = true;
    }],

    ['generated castle', f => {
      f.room.castle = {
        generated: true,
        x: CELL.x,
        z: CELL.z,
        baseY: CELL.y
      };
    }],

    ['castle inclusive boundary', f => {
      f.room.castle = {
        generated: true,
        x: CELL.x - 16,
        z: CELL.z + 16,
        baseY: CELL.y
      };
    }],

    ['large castle', f => {
      f.room.largeCastle = {
        site: { x: CELL.x - 25, z: CELL.z - 25 }
      };
    }],

    ['large castle bridge', f => {
      f.room.largeCastle = {
        site: { x: CELL.x - 11, z: CELL.z - 70 }
      };
    }],

    ['Feiyu landmark', f => {
      f.environment.landmarks.push({
        x: CELL.x - 12,
        z: CELL.z + 12
      });
    }],

    ['snow park', f => {
      f.environment.park = true;
    }],

    ['protected snow cell', f => {
      f.environment.snow = true;
    }],

    ['arena site', f => {
      f.room.arena = { site: { ...CELL } };
      f.environment.arena = true;
    }]
  ];

  for (const [name, configure] of cases) {
    const f = fixture();
    configure(f);

    const initial = f.enqueue();
    const original = f.room.profiles.get('OWNER');
    const result = f.harvest();

    assert.equal(result.ok, false, name);
    assert.ok(result.reason, name);

    assert.equal(f.room.blockChanges.size, 0, name);
    assert.equal(f.room.profiles.get('OWNER'), original, name);
    assert.equal(original.inventory.tree, 0, name);
    assert.equal(f.saves.length, 0, name);
    assert.equal(f.broadcasts.length, 0, name);
    assert.deepEqual(f.sync(), initial, name);

    const entry = f.server.tasksByOwner.get('OWNER');

    assert.equal(entry.activeTask.earned, 0, name);
    assert.equal(entry.lastHarvestAt, null, name);
  }
});

test('spawn protection is applied even when terrain is otherwise harvestable', () => {
  const f = fixture();
  const spawn = { x: 32, y: 8, z: 32 };

  f.room.feiyuCompanions.get('OWNER').position = { ...spawn };
  f.enqueue();

  const result = f.harvest(spawn);

  assert.equal(result.ok, false);
  assert.ok(result.reason);
  assert.equal(f.room.blockChanges.size, 0);
  assert.equal(f.saves.length, 0);
  assert.equal(f.room.profiles.get('OWNER').inventory.tree, 0);
});

test('elder 千年神树 wonder cells are protected through the shared wonder rules', () => {
  const f = fixture();

  const elder = {
    type: 'elder',
    kind: 'elder',
    id: 'elder',
    x: CELL.x,
    y: CELL.y,
    z: CELL.z,
    baseY: CELL.y - 1,
    center: { ...CELL },
    position: { ...CELL }
  };

  f.environment.wonders = [elder];

  assert.equal(
    isProtectedWonderCell(
      CELL.x, CELL.y, CELL.z, f.environment.wonders
    ),
    true,
    'The elder fixture must represent a protected wonder cell'
  );

  f.enqueue();

  const result = f.harvest();

  assert.equal(result.ok, false);
  assert.ok(result.reason);
  assert.equal(f.room.blockChanges.size, 0);
  assert.equal(f.saves.length, 0);
  assert.equal(f.broadcasts.length, 0);
  assert.equal(f.room.profiles.get('OWNER').inventory.tree, 0);
});

test('the supporting block beneath any joined living player is protected', () => {
  const f = fixture();

  // Multiplayer positions are measured at eye height. A solid voxel is
  // centered at its integer coordinate, with its top at y + 0.5.
  Object.assign(f.other, {
    x: CELL.x,
    y: CELL.y + 0.5 + 1.75,
    z: CELL.z
  });

  assert.equal(
    isSupportingLivingPlayer(CELL, [{ ...f.other, height: 1.75 }]),
    true,
    'The fixture must place the living player on the candidate block'
  );

  f.enqueue();

  const result = f.harvest();

  assert.equal(result.ok, false);
  assert.ok(result.reason);
  assert.equal(f.room.blockChanges.size, 0);
  assert.equal(f.saves.length, 0);

  f.other.isDead = true;
  f.other.hp = 0;

  // No cooldown is charged for the earlier protection rejection.
  assert.equal(f.harvest().ok, true);
});

test('an unjoined player cannot indefinitely reserve a supporting block', () => {
  const f = fixture();

  Object.assign(f.other, {
    joined: false,
    x: CELL.x,
    y: CELL.y + 2.25,
    z: CELL.z
  });

  f.enqueue();

  assert.equal(f.harvest().ok, true);
  assert.equal(f.messages(f.other, 'block_change').length, 0);
});

test('castle and landmark protection does not extend beyond the declared bounds', () => {
  const f = fixture();

  f.room.castle = {
    generated: true,
    x: CELL.x + 17,
    z: CELL.z,
    baseY: CELL.y
  };

  f.room.largeCastle = {
    site: { x: CELL.x + 26, z: CELL.z }
  };

  f.environment.landmarks.push({
    x: CELL.x - 13,
    z: CELL.z
  });

  f.enqueue();

  assert.equal(f.harvest().ok, true);
});

test('an owner entering arena or duel cannot continue harvesting through a different host', () => {
  const f = fixture();

  f.enqueue();
  f.environment.restricted.add(f.owner.id);

  assert.equal(f.harvest().reason, 'restricted');
  assert.equal(f.saves.length, 0);

  f.environment.restricted.delete(f.owner.id);
  f.environment.restricted.add(f.host.id);

  assert.equal(f.harvest().reason, 'restricted');
  assert.equal(f.saves.length, 0);

  f.environment.restricted.clear();

  assert.equal(f.harvest().ok, true);
});

test('host migration resynchronizes every running and paused queue without restarting progress', () => {
  const f = fixture();

  const nextHost = makePlayer('p_new_host', 'NEW_HOST');

  f.room.players.set(nextHost.id, nextHost);
  f.room.profiles.set('NEW_HOST', makeProfile('NEW_HOST'));

  f.enqueue([
    gather('tree', 3),
    gather('stone', 2)
  ], f.owner);

  assert.equal(f.harvest().ok, true);

  f.enqueue([
    gather('coal', 4),
    { action: 'stay' }
  ], f.other);

  f.task('pause', {}, f.other);

  const running = f.sync(f.owner, 'OWNER');
  const paused = f.sync(f.other, 'OTHER');

  const oldHost = f.host;

  f.room.hostId = nextHost.id;
  f.server.syncAllToHost(nextHost);

  const migrated = f.messages(nextHost, 'feiyu_task_sync');

  assert.equal(migrated.length, 2);

  const byOwner = new Map(
    migrated.map(snapshot => [snapshot.ownerKey, snapshot])
  );

  assert.deepEqual(byOwner.get('OWNER'), {
    ...running,
    hostId: nextHost.id
  });

  assert.deepEqual(byOwner.get('OTHER'), {
    ...paused,
    hostId: nextHost.id
  });

  assert.equal(byOwner.get('OWNER').activeTask.earned, 1);
  assert.equal(byOwner.get('OTHER').state, 'paused');

  assert.equal(f.harvest({
    x: CELL.x + 1
  }, oldHost).reason, 'not_host');

  f.tick();

  const resumed = f.harvest({
    x: CELL.x + 1
  }, nextHost);

  assert.equal(resumed.ok, true);
  assert.equal(resumed.earned, 2);
  assert.equal(Object.hasOwn(resumed, 'salvageLedger'), false);
  assert.equal(Object.hasOwn(resumed, 'inventoryCount'), false);

  assert.equal(f.harvest({
    ownerKey: 'OTHER',
    x: CELL.x + 2
  }, nextHost).reason, 'no_task');

  assert.equal(f.room.profiles.get('OWNER').inventory.tree, 2);
});

test('host migration retains completed final postures until stopped or replaced', () => {
  for (const action of ['follow', 'stay', 'guard']) {
    const f = fixture();

    f.enqueue([gather('tree', 1), { action }]);
    assert.equal(f.harvest().completed, true);

    const completed = f.sync();
    assert.equal(completed.state, 'completed');
    assert.equal(completed.activeTask.action, action);
    assert.deepEqual(completed.queue, []);

    f.room.hostId = f.other.id;
    f.server.syncAllToHost(f.other);

    assert.deepEqual(f.messages(f.other, 'feiyu_task_sync'), [{
      ...completed,
      hostId: f.other.id
    }]);

    // A second migration must retain the same posture ID and revision.
    f.room.hostId = f.host.id;
    f.server.syncAllToHost(f.host);
    assert.deepEqual(f.sync(f.host, 'OWNER'), completed);

    const replacement = f.enqueue([gather('stone', 2)]);
    f.room.hostId = f.other.id;
    f.server.syncAllToHost(f.other);

    assert.deepEqual(f.sync(f.other, 'OWNER'), {
      ...replacement,
      hostId: f.other.id
    });

    f.task('stop');
    const before = f.sent.length;

    f.room.hostId = f.host.id;
    f.server.syncAllToHost(f.host);
    assert.equal(f.sent.length, before);
  }
});

test('stopping or disconnecting clears a completed posture before host migration', () => {
  for (const cleanup of ['stop', 'disconnect']) {
    const f = fixture();

    f.enqueue([gather('tree', 1), { action: 'guard' }]);
    assert.equal(f.harvest().completed, true);
    assert.equal(f.sync().activeTask.action, 'guard');

    if (cleanup === 'stop') {
      f.task('stop');
    } else {
      f.server.removePlayer(f.owner, 'OWNER');
      f.room.players.delete(f.owner.id);
      f.owner.joined = false;
    }

    const before = f.sent.length;
    f.room.hostId = f.other.id;
    f.server.syncAllToHost(f.other);

    assert.equal(f.sent.length, before, cleanup);
  }
});

test('host migration excludes stopped and completed queues without postures and ignores unauthorized recipients', () => {
  const f = fixture();

  f.enqueue([gather('tree', 1)], f.owner);
  assert.equal(f.harvest().completed, true);

  f.enqueue([gather('tree', 5)], f.other);
  f.task('stop', {}, f.other);

  const before = f.sent.length;

  f.server.syncAllToHost(f.other);
  assert.equal(f.sent.length, before);

  f.room.hostId = f.other.id;
  f.server.syncAllToHost(f.other);

  assert.equal(f.sent.length, before);
});

test('owner disconnect aborts incomplete work, notifies the host and preserves committed credits', () => {
  const f = fixture();

  const original = f.enqueue([
    gather('tree', 4),
    gather('stone', 2)
  ]);

  assert.equal(f.harvest().ok, true);

  const profile = f.room.profiles.get('OWNER');
  const ledger = structuredClone(profile.salvageLedger);
  const key = blockEditKey(CELL);
  const before = f.sent.length;

  // Mirrors mpServerPlugin: cleanup happens before removing the player.
  f.server.removePlayer(f.owner, 'OWNER');

  f.room.players.delete(f.owner.id);
  f.owner.joined = false;

  assert.equal(f.server.tasksByOwner.has('OWNER'), false);

  const notifications = f.sent.slice(before).filter(item =>
    item.socket === f.host.socket &&
    item.payload.type === 'feiyu_task_sync'
  );

  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].payload.ownerKey, 'OWNER');
  assert.equal(notifications[0].payload.state, 'idle');
  assert.equal(notifications[0].payload.activeTask, null);
  assert.deepEqual(notifications[0].payload.queue, []);

  assert.equal(f.room.profiles.get('OWNER'), profile);
  assert.equal(profile.inventory.tree, 1);
  assert.deepEqual(profile.salvageLedger, ledger);
  assert.deepEqual(f.room.blockChanges.get(key), { ...CELL, blockId: 0 });

  f.tick();

  assert.equal(f.harvest({
    ownerKey: 'OWNER',
    taskId: original.activeTask.taskId,
    resource: 'tree',
    x: CELL.x + 1
  }).reason, 'no_companion');

  assert.equal(f.saves.length, 1);
  assert.equal(f.broadcasts.length, 1);

  // Duplicate disconnect callbacks must remain harmless.
  const sentCount = f.sent.length;
  f.server.removePlayer(f.owner, 'OWNER');
  assert.equal(f.sent.length, sentCount);
});

test('a surviving host switching profiles receives the cleared snapshot and retains its cooldown', () => {
  const f = fixture();

  f.enqueue([
    gather('tree', 3),
    gather('stone', 2)
  ], f.host);

  assert.equal(f.harvest({ ownerKey: 'HOST' }).ok, true);

  const active = f.sync(f.host, 'HOST');
  const before = f.sent.length;

  f.host.saveSession.profileKey = 'SWITCHED';
  f.server.removePlayer(f.host, 'HOST');

  assert.equal(f.host.joined, true);
  assert.equal(f.room.hostId, f.host.id);
  assert.equal(f.server.tasksByOwner.has('HOST'), false);

  const notifications = f.sent.slice(before);
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].socket, f.host.socket);

  const cleared = notifications[0].payload;
  assert.equal(cleared.type, 'feiyu_task_sync');
  assert.equal(cleared.ownerKey, 'HOST');
  assert.equal(cleared.hostId, f.host.id);
  assert.equal(cleared.state, 'idle');
  assert.equal(cleared.activeTask, null);
  assert.deepEqual(cleared.queue, []);
  assert.ok(cleared.revision > active.revision);

  // Switching back and creating a fresh queue cannot bypass the cooldown.
  f.host.saveSession.profileKey = 'HOST';
  f.enqueue([gather('tree', 2)], f.host);

  const next = { ownerKey: 'HOST', x: CELL.x + 1 };
  assert.equal(f.harvest(next).reason, 'cooldown');
  assert.equal(f.room.profiles.get('HOST').inventory.tree, 1);

  f.tick();
  assert.equal(f.harvest(next).ok, true);
  assert.equal(f.room.profiles.get('HOST').inventory.tree, 2);
});

test('disconnecting the old host does not clear another owner’s active task', () => {
  const f = fixture();

  const queued = f.enqueue([gather('tree', 3)], f.owner);

  f.server.removePlayer(f.host, 'HOST');
  f.room.players.delete(f.host.id);
  f.host.joined = false;

  f.room.hostId = f.other.id;
  f.server.syncAllToHost(f.other);

  const migrated = f.sync(f.other, 'OWNER');

  assert.equal(migrated.state, 'running');
  assert.equal(migrated.activeTask.taskId, queued.activeTask.taskId);
  assert.equal(migrated.activeTask.earned, 0);

  assert.equal(f.harvest({}, f.other).ok, true);
  assert.equal(f.room.profiles.get('OWNER').inventory.tree, 1);
});

test('separate room instances cannot share task progress or harvested cells', () => {
  const first = fixture();
  const second = fixture();

  first.enqueue([gather('tree', 3)]);
  second.enqueue([gather('tree', 3)]);

  assert.equal(first.harvest().ok, true);

  assert.equal(first.room.profiles.get('OWNER').inventory.tree, 1);
  assert.equal(second.room.profiles.get('OWNER').inventory.tree, 0);

  assert.equal(first.room.blockChanges.size, 1);
  assert.equal(second.room.blockChanges.size, 0);

  assert.equal(first.sync().activeTask.earned, 1);
  assert.equal(second.sync().activeTask.earned, 0);

  assert.equal(second.harvest().ok, true);
  assert.equal(second.room.profiles.get('OWNER').inventory.tree, 1);
});
