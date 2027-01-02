import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  FEIYU_AI_SYSTEM_PROMPT,
  createFeiyuAiService,
  parseFeiyuModelReply
} from '../scripts/server/feiyuAiModel.js';
import { openArcadeDatabase } from '../scripts/server/arcadeStore.js';
import { beijingDay } from '../scripts/server/arcadeSeason.js';
import {
  createWorkshopModel,
  guestWorkshopMessage
} from '../scripts/server/workshopModel.js';

const NOW = Date.UTC(2026, 3, 12, 4, 0, 0);
const GOOD = {
  reply: '鱼鳍就位，跟你走！',
  plan: [{ action: 'follow' }]
};

const yes = () => true;

function encode(plan = [], reply = '大肥鱼收到！') {
  return JSON.stringify({ reply, plan });
}

function parse(plan, reply) {
  return parseFeiyuModelReply(encode(plan, reply));
}

function template(extra = {}) {
  return {
    action: 'build',
    template: 'house',
    material: 'stone',
    size: 5,
    ...extra
  };
}

function primitive(ops, extra = {}) {
  return { action: 'build', ops, ...extra };
}

function voxel(at, extra = {}) {
  return { op: 'voxel', at, ...extra };
}

function box(from, to, extra = {}) {
  return { op: 'box', from, to, ...extra };
}

function choice(content = JSON.stringify(GOOD)) {
  return {
    finish_reason: 'stop',
    message: { role: 'assistant', content }
  };
}

function completion(content = JSON.stringify(GOOD)) {
  return new Response(JSON.stringify({ choices: [choice(content)] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
}

function envelope(choices) {
  return new Response(JSON.stringify({ choices }), { status: 200 });
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((accept, refuse) => {
    resolve = accept;
    reject = refuse;
  });
  return { promise, resolve, reject };
}

function makePlayer(account = 'account-1', room = 'room-1') {
  return {
    joined: true,
    socket: { id: randomUUID() },
    grant: {
      user: { account, room, guest: false, privateWorld: true }
    }
  };
}

function command(extra = {}) {
  return {
    type: 'feiyu_ai',
    action: 'command',
    requestId: randomUUID(),
    text: '跟着我',
    ...extra
  };
}

function status() {
  return {
    type: 'feiyu_ai',
    action: 'status',
    requestId: randomUUID()
  };
}

function fixture(t, overrides = {}) {
  const saveDir = mkdtempSync(join(tmpdir(), 'feiyu-ai-server-'));
  const calls = [];
  const sent = [];
  const player = makePlayer();

  const {
    fetch: fetcher = async () => completion(),
    ...settings
  } = overrides;

  const modelOptions = {
    provider: 'deepseek',
    apiKey: 'test-api-key',
    model: 'deepseek-chat',
    enabled: true,
    dailyLimit: 200,
    timeoutMs: 8000,
    now: () => NOW,
    ...settings,

    fetch(url, init) {
      calls.push({
        url,
        ...init,
        body: JSON.parse(init.body)
      });
      return fetcher(url, init);
    }
  };

  const service = createFeiyuAiService({
    saveDir,
    modelOptions,
    sendJson(socket, data) {
      sent.push({ socket, data });
    }
  });

  t.after(() => {
    service.close();
    rmSync(saveDir, { recursive: true, force: true });
  });

  async function send(
    message = command(),
    target = player,
    canUse = yes,
    stillLoggedIn = yes
  ) {
    const before = sent.length;
    await service.handle(target, message, canUse, stillLoggedIn);
    return sent.length > before ? sent.at(-1).data : undefined;
  }

  return { saveDir, service, player, calls, sent, send, modelOptions };
}

test('parser accepts empty plans, simple actions and compound plans', () => {
  assert.deepEqual(parse([]), { reply: '大肥鱼收到！', plan: [] });

  for (const action of ['follow', 'stay', 'guard', 'undo_build']) {
    const plan = [{ action }];
    assert.deepEqual(parse(plan).plan, plan);
  }

  const compound = [
    { action: 'follow' },
    { action: 'chat', text: '小心脚下！🐟' },
    template({ anchor: 'feiyu_front' })
  ];
  assert.deepEqual(parse(compound).plan, compound);

  const escaped = '他说："收到！" 符号 "key": 也只是文字。';
  assert.deepEqual(parse([], escaped), { reply: escaped, plan: [] });
});

test('parser accepts every template, material and valid size boundary', () => {
  for (const name of ['house', 'tower', 'bridge', 'stairs', 'wall', 'heart']) {
    assert.ok(parse([template({ template: name })]), name);
  }

  for (const material of ['tree', 'stone', 'dirt', 'sand', 'snow', 'glowstone']) {
    assert.ok(parse([template({ material })]), material);
  }

  for (const size of [3, 5, 9]) {
    assert.ok(parse([template({ size })]));
  }

  for (const anchor of ['player_front', 'feiyu_front']) {
    assert.ok(parse([template({ anchor })]));
  }

  assert.ok(parse([{
    action: 'build',
    template: 'heart',
    material: 'glowstone'
  }]));
});

test('parser accepts valid attack kinds, optional IDs and animal species', () => {
  for (const targetKind of ['mob', 'animal', 'player']) {
    const step = { action: 'attack', targetKind };
    assert.deepEqual(parse([step]).plan, [step]);

    const withId = { ...step, targetId: 'world:mob_1-2' };
    assert.deepEqual(parse([withId]).plan, [withId]);
  }

  for (const species of ['pig', 'cow', 'chicken', 'sheep']) {
    const step = { action: 'attack', targetKind: 'animal', species };
    assert.deepEqual(parse([step]).plan, [step]);
  }

  assert.ok(parse([{
    action: 'attack',
    targetKind: 'mob',
    targetId: 'a'.repeat(64)
  }]));
});

test('parser accepts explicit attack IDs from the matching nearby groups', () => {
  const context = {
    friendlyFire: true,
    nearby: {
      mobs: [{ id: 'mob:0' }, { id: 'mob:1' }],
      animals: [{ id: 'animal:1', species: 'pig' }],
      players: [{ id: 'player:1' }]
    }
  };

  const plan = [
    { action: 'attack', targetKind: 'mob', targetId: 'mob:1' },
    {
      action: 'attack',
      targetKind: 'animal',
      targetId: 'animal:1',
      species: 'pig'
    },
    { action: 'attack', targetKind: 'player', targetId: 'player:1' }
  ];

  assert.deepEqual(parseFeiyuModelReply(encode(plan), context), {
    reply: '大肥鱼收到！',
    plan
  });
});

test('parser rejects fabricated attack IDs and mismatched target kinds', () => {
  const context = {
    friendlyFire: true,
    nearby: {
      mobs: [{ id: 'mob:1' }],
      animals: [{ id: 'animal:1', species: 'cow' }],
      players: [{ id: 'player:1' }]
    }
  };

  const invalid = [
    { action: 'attack', targetKind: 'mob', targetId: 'mob:999' },
    { action: 'attack', targetKind: 'animal', targetId: 'animal:999' },
    { action: 'attack', targetKind: 'player', targetId: 'player:999' },
    { action: 'attack', targetKind: 'mob', targetId: 'animal:1' },
    { action: 'attack', targetKind: 'animal', targetId: 'player:1' },
    { action: 'attack', targetKind: 'player', targetId: 'mob:1' },
    { action: 'attack', targetKind: 'mob', targetId: 'MOB:1' }
  ];

  for (const step of invalid) {
    const content = encode([{ action: 'follow' }, step]);

    // Reject the entire reply rather than retaining the valid first step.
    assert.equal(
      parseFeiyuModelReply(content, context),
      null,
      JSON.stringify(step)
    );

    // Standalone parser calls still perform syntax-only ID validation.
    assert.ok(parseFeiyuModelReply(content), JSON.stringify(step));
  }
});

test('parser requires a matching nearby group only for explicit attack IDs', () => {
  const step = {
    action: 'attack',
    targetKind: 'mob',
    targetId: 'mob:1'
  };
  const content = encode([step]);

  // Omitted nearby context preserves standalone syntax-only validation.
  assert.deepEqual(parseFeiyuModelReply(content).plan, [step]);
  assert.deepEqual(parseFeiyuModelReply(content, {}).plan, [step]);
  assert.deepEqual(
    parseFeiyuModelReply(content, { mode: 'survival' }).plan,
    [step]
  );

  // Strict parsing must fail closed even when nearby is absent entirely.
  const strict = { requireNearby: true };
  for (const context of [undefined, null, {}, { mode: 'survival' }]) {
    assert.equal(
      parseFeiyuModelReply(content, context, strict),
      null,
      JSON.stringify(context)
    );
  }

  for (const nearby of [
    {},
    { mobs: [] },
    { animals: [{ id: 'mob:1' }] },
    { mobs: 'not an array' },
    { mobs: [null, {}, { id: 123 }] },
    null
  ]) {
    assert.equal(
      parseFeiyuModelReply(content, { nearby }),
      null,
      JSON.stringify(nearby)
    );
  }

  // Attacks without a specific ID remain valid even with empty groups.
  const untargeted = [
    { action: 'attack', targetKind: 'mob' },
    { action: 'attack', targetKind: 'animal', species: 'pig' }
  ];

  assert.deepEqual(
    parseFeiyuModelReply(encode(untargeted), {
      nearby: { mobs: [], animals: [] }
    }).plan,
    untargeted
  );

  // Strict mode only requires nearby membership for explicit IDs.
  assert.deepEqual(
    parseFeiyuModelReply(encode(untargeted), undefined, strict).plan,
    untargeted
  );

  // Membership cannot override the ID syntax restrictions.
  const invalidId = { ...step, targetId: 'bad id' };
  assert.equal(parseFeiyuModelReply(encode([invalidId]), {
    nearby: { mobs: [{ id: 'bad id' }] }
  }), null);
});

test('parser matches both kind and ID on the same flat nearby actor', () => {
  const plan = [
    { action: 'attack', targetKind: 'mob', targetId: 'mob:1' },
    { action: 'attack', targetKind: 'animal', targetId: 'animal:1' },
    { action: 'attack', targetKind: 'player', targetId: 'player:1' }
  ];
  const context = {
    nearby: [
      { kind: 'mob', id: 'mob:1' },
      { kind: 'animal', id: 'animal:1' },
      { kind: 'player', id: 'player:1' }
    ]
  };

  for (const requireNearby of [false, true]) {
    const options = { requireNearby };

    assert.deepEqual(
      parseFeiyuModelReply(encode(plan), context, options),
      { reply: '大肥鱼收到！', plan }
    );

    for (const nearby of [
      [],
      [{ kind: 'animal', id: 'mob:1' }],
      [{ kind: 'mob', id: 'mob:2' }],
      [{ id: 'mob:1' }],
      [{ kind: 'boss', id: 'mob:1' }],
      [null, {}, { kind: 'mob', id: 123 }],
      [
        { kind: 'mob', id: 'mob:2' },
        { kind: 'animal', id: 'mob:1' }
      ]
    ]) {
      assert.equal(
        parseFeiyuModelReply(encode([plan[0]]), { nearby }, options),
        null,
        JSON.stringify({ requireNearby, nearby })
      );
    }
  }
});

test('parser accepts bounded voxel, box, hollow box and line geometry', () => {
  const ops = [
    voxel([-8, 0, -8], { material: 'glowstone' }),
    box([2, 2, 2], [-1, 0, -1], { material: 'stone' }),
    { op: 'hollow_box', from: [0, 0, 0], to: [3, 3, 3] },
    { op: 'line', from: [-8, 0, -8], to: [8, 12, 8] },
    { op: 'line', from: [0, 0, 0], to: [0, 0, 0] },
    voxel([8, 12, 8])
  ];

  const step = primitive(ops, {
    material: 'snow',
    anchor: 'player_front'
  });

  assert.deepEqual(parse([step]).plan, [step]);
  assert.ok(parse([primitive([voxel([0, 0, 0])])]));
  assert.ok(parse([primitive(
    Array.from({ length: 24 }, () => voxel([0, 0, 0]))
  )]));
});

test('each primitive build step accepts 180 deduplicated blocks and rejects 181', () => {
  // 6 * 6 * 5 = 180 distinct blocks.
  const exact = box([0, 0, 0], [5, 5, 4]);
  const full = primitive([exact]);
  const over = primitive([exact, voxel([6, 0, 0])]);

  assert.deepEqual(parse([full]).plan, [full]);
  assert.equal(parse([over]), null);

  // The limit is per primitive build step, not cumulative across the plan.
  // Both disjoint builds contain 180 blocks, totaling 360 blocks.
  const second = primitive([box([0, 6, 0], [5, 11, 4])]);
  const plan = [full, second];
  assert.deepEqual(parse(plan).plan, plan);

  // An oversized step invalidates the entire plan, regardless of position.
  assert.equal(parse([full, over]), null);
  assert.equal(parse([over, second]), null);
});

test('parser deduplicates overlapping operations and counts hollow box shells', () => {
  const exact = box([0, 0, 0], [5, 5, 4]);

  // Different materials and reversed coordinates still overlap completely.
  assert.ok(parse([primitive([
    exact,
    box([5, 5, 4], [0, 0, 0], { material: 'snow' }),
    voxel([2, 2, 2]),
    { op: 'line', from: [0, 0, 0], to: [5, 5, 4] }
  ])]));

  assert.equal(parse([primitive([
    box([0, 0, 0], [5, 5, 5])
  ])]), null);

  // The shell of a 6x6x6 box is 216 - 64 = 152 blocks.
  assert.ok(parse([primitive([
    { op: 'hollow_box', from: [0, 0, 0], to: [5, 5, 5] }
  ])]));

  // The shell of a 7x7x7 box is 343 - 125 = 218 blocks.
  assert.equal(parse([primitive([
    { op: 'hollow_box', from: [0, 0, 0], to: [6, 6, 6] }
  ])]), null);
});

test('parser rejects malformed JSON, duplicate keys and prototype fields', () => {
  const invalid = [
    null,
    undefined,
    42,
    {},
    [],
    '',
    'null',
    '[]',
    '{}',
    '{',
    '```json\n{"reply":"ok","plan":[]}\n```',
    '{"reply":"ok","plan":[]} trailing',
    '{"reply":"ok","plan":[],}',
    '{"reply":"one","reply":"two","plan":[]}',
    '{"reply":"one","\\u0072eply":"two","plan":[]}',
    '{"reply":"ok","plan":[],"plan":[]}',
    '{"reply":"ok","plan":[{"action":"stay","action":"follow"}]}',
    '{"reply":"ok","plan":[{"action":"build","ops":[{"op":"voxel","at":[0,0,0],"at":[1,1,1]}]}]}',
    '{"reply":"ok","plan":[{"action":"build","ops":[{"op":"line","\\u006fp":"voxel","at":[1,1,1]}]}]}',
    '{"reply":"ok","plan":[],"__proto__":{}}',
    '{"reply":"ok","plan":[{"action":"follow","__proto__":{}}]}',
    '{"reply":"ok","plan":[{"action":"follow","constructor":"x"}]}',
    '{"reply":"ok","plan":[{"action":"follow","prototype":"x"}]}',
    '{"reply":"ok","plan":[{"action":"build","ops":[{"op":"voxel","at":[0,0,0],"__proto__":{}}]}]}',
    '{"reply":"ok","plan":[],"extra":true}',
    '{"reply":"ok"}',
    '{"plan":[]}',
    '{"reply":"ok","plan":{}}',
    '{"reply":"ok","plan":null}',
    ' '.repeat(8193) + encode([]),
    encode([], '鱼' + '\u0301'.repeat(4200))
  ];

  for (const content of invalid) {
    assert.equal(parseFeiyuModelReply(content), null, String(content).slice(0, 120));
  }

  assert.equal({}.polluted, undefined);
});

test('parser checks integer lexemes before accepting rounded numbers', () => {
  const source = encode([template()]);
  const withSize = value => source.replace('"size":5', `"size":${value}`);

  for (const value of ['5', '5.0', '5.000']) {
    assert.equal(parseFeiyuModelReply(withSize(value)).plan[0].size, 5);
  }

  for (const value of ['5.5', '5e0', '5E+0', '5.0000000000000000001']) {
    assert.equal(parseFeiyuModelReply(withSize(value)), null, value);
  }

  const point = encode([primitive([voxel([1, 2, 3])])]);
  assert.equal(parseFeiyuModelReply(
    point.replace('[1,2,3]', '[1,2.0000000000000000001,3]')
  ), null);

  assert.ok(parseFeiyuModelReply(
    point.replace('[1,2,3]', '[1.0,2.00,3]')
  ));

  // Digits and exponent notation inside ordinary strings are not numbers.
  assert.ok(parse([], '版本 5.5，代号 5e0。'));
});

test('parser enforces visible reply and chat grapheme limits', () => {
  assert.ok(parse([], '鱼'.repeat(120)));
  assert.ok(parse([], '👩‍🚀'.repeat(120)));
  assert.ok(parse([{ action: 'chat', text: '鱼'.repeat(120) }]));

  for (const reply of [
    '', '   ', '\u200b', '\u2800', '\n', '鱼\n鱼', '鱼\u0000',
    '鱼\u0007', '\ud800', '\udfff', '鱼'.repeat(121), 42, null
  ]) {
    assert.equal(parse([], reply), null);
  }

  for (const text of [
    '', '  ', '\u200b', '鱼\n鱼', '鱼\u0000', '鱼'.repeat(121), null, 123
  ]) {
    assert.equal(parse([{ action: 'chat', text }]), null);
  }
});

test('parser rejects unknown actions, invalid fields and invalid attacks', () => {
  const invalidSteps = [
    null,
    [],
    'follow',
    {},
    { action: 'execute' },
    { action: 'follow', text: 'extra' },
    { action: 'stay', enabled: true },
    { action: 'guard', targetId: 'x' },
    { action: 'undo_build', size: 3 },
    { action: 'chat' },
    { action: 'chat', text: 'ok', extra: true },
    { action: 'attack' },
    { action: 'attack', targetKind: 'boss' },
    { action: 'attack', targetKind: 'mob', species: 'pig' },
    { action: 'attack', targetKind: 'player', species: 'cow' },
    { action: 'attack', targetKind: 'animal', species: 'dragon' },
    { action: 'attack', targetKind: 'animal', species: null },
    { action: 'attack', targetKind: 'mob', targetId: '' },
    { action: 'attack', targetKind: 'mob', targetId: 'a'.repeat(65) },
    { action: 'attack', targetKind: 'mob', targetId: 'a/b' },
    { action: 'attack', targetKind: 'mob', targetId: 'a b' },
    { action: 'attack', targetKind: 'mob', targetId: 123 },
    { action: 'attack', targetKind: 'mob', targetId: null },
    { action: 'attack', targetKind: 'mob', damage: 100 }
  ];

  for (const step of invalidSteps) {
    assert.equal(parse([step]), null, JSON.stringify(step));
  }

  assert.equal(parse(Array.from({ length: 6 }, () => ({
    action: 'follow'
  }))), null);
});

test('parser rejects invalid build shapes, coordinates and operation counts', () => {
  const invalid = [
    { action: 'build' },
    { action: 'build', template: 'house' },
    template({ template: 'castle' }),
    template({ material: 'lava' }),
    template({ material: null }),
    template({ size: 2 }),
    template({ size: 10 }),
    template({ size: 5.5 }),
    template({ size: '5' }),
    template({ size: null }),
    template({ anchor: 'world_origin' }),
    template({ ops: [voxel([0, 0, 0])] }),
    primitive([]),
    primitive(null),
    primitive(Array.from({ length: 25 }, () => voxel([0, 0, 0]))),
    primitive([voxel([0, 0, 0])], { size: 5 }),
    primitive([voxel([0, 0, 0])], { anchor: null }),
    primitive([voxel([0, 0, 0])], { material: 'fire' }),
    primitive([voxel([0, 0, 0], { material: 'water' })]),
    primitive([voxel([0, 0, 0], { radius: 2 })]),
    primitive([voxel([0, 0, 0], { from: [0, 0, 0] })]),
    primitive([{ op: 'erase', at: [0, 0, 0] }]),
    primitive([{ op: 'box', from: [0, 0, 0] }]),
    primitive([{ op: 'line', from: [0, 0, 0], to: [0, 0, 0], at: [0, 0, 0] }]),
    primitive([{ op: 'hollow_box', from: [0, 0, 0], to: [8, 13, 8] }]),
    primitive([null]),
    primitive(['voxel']),
    primitive([voxel([])]),
    primitive([voxel([0, 0])]),
    primitive([voxel([0, 0, 0, 0])]),
    primitive([voxel([-9, 0, 0])]),
    primitive([voxel([9, 0, 0])]),
    primitive([voxel([0, -1, 0])]),
    primitive([voxel([0, 13, 0])]),
    primitive([voxel([0, 0, -9])]),
    primitive([voxel([0, 0, 9])]),
    primitive([voxel([0, 1.5, 0])]),
    primitive([voxel(['0', 1, 0])])
  ];

  for (const step of invalid) {
    assert.equal(parse([step]), null, JSON.stringify(step));
  }
});

test('service opens SQLite lazily and reports configured status', async t => {
  const f = fixture(t);
  assert.deepEqual(readdirSync(f.saveDir), []);

  const msg = status();
  const result = await f.send(msg);

  assert.deepEqual(result, {
    type: 'feiyu_ai',
    action: 'status',
    requestId: msg.requestId,
    enabled: true,
    remaining: 10,
    provider: 'deepseek'
  });

  assert.equal(f.calls.length, 0);
  assert.equal(f.sent[0].socket, f.player.socket);
  assert.ok(readdirSync(f.saveDir).length > 0);

  const db = openArcadeDatabase(f.saveDir);
  try {
    const columns = db.prepare(
      'PRAGMA table_info(workshop_generations)'
    ).all();
    assert.deepEqual(
      columns.map(row => row.name),
      ['account', 'req', 'day', 'busyUntil']
    );
    assert.deepEqual(columns.map(row => row.pk), [1, 2, 0, 0]);
  } finally {
    db.close();
  }
});

test('unconfigured and mismatched providers fail closed without fetching', async t => {
  const cases = [
    { enabled: false },
    { apiKey: '' },
    { apiKey: 'unsafe\nkey' },
    { provider: 'other' },
    { provider: 'openai', model: 'deepseek-chat' },
    { provider: 'deepseek', model: 'gpt-4o-mini' }
  ];

  for (const options of cases) {
    const f = fixture(t, options);

    for (const msg of [status(), command()]) {
      const result = await f.send(msg);
      assert.equal(result.enabled, false);
      assert.equal(result.remaining, 0);
      assert.equal(result.error, 'AI 服务暂未开放，已使用本地模式。');
      assert.equal(Object.hasOwn(result, 'provider'), false);
      assert.equal(Object.hasOwn(result, 'plan'), false);
    }

    assert.equal(f.calls.length, 0);
  }
});

test('DeepSeek receives the intended endpoint, JSON mode and disabled thinking', async t => {
  const f = fixture(t);
  const msg = command({ text: '  跟着我  ' });
  const result = await f.send(msg);

  assert.deepEqual(result, {
    type: 'feiyu_ai',
    action: 'command',
    requestId: msg.requestId,
    enabled: true,
    remaining: 9,
    provider: 'deepseek',
    ...GOOD
  });

  assert.equal(f.calls.length, 1);
  const call = f.calls[0];

  assert.equal(call.url, 'https://api.deepseek.com/chat/completions');
  assert.equal(call.method, 'POST');
  assert.equal(call.redirect, 'error');
  assert.equal(call.headers.Authorization, 'Bearer test-api-key');
  assert.equal(call.headers['Content-Type'], 'application/json');
  assert.ok(call.signal instanceof AbortSignal);
  assert.equal(call.signal.aborted, false);

  assert.equal(call.body.model, 'deepseek-chat');
  assert.equal(call.body.max_tokens, 900);
  assert.deepEqual(call.body.thinking, { type: 'disabled' });
  assert.deepEqual(call.body.response_format, { type: 'json_object' });
  assert.equal(Object.hasOwn(call.body, 'max_completion_tokens'), false);
  assert.equal(Object.hasOwn(call.body, 'store'), false);

  assert.equal(call.body.messages.length, 2);
  assert.deepEqual(call.body.messages[0], {
    role: 'system',
    content: FEIYU_AI_SYSTEM_PROMPT
  });
  assert.equal(call.body.messages[1].role, 'user');
  assert.deepEqual(JSON.parse(call.body.messages[1].content), {
    text: '跟着我',
    context: {}
  });

  assert.equal(JSON.stringify(call.body).includes('test-api-key'), false);
  assert.equal(JSON.stringify(result).includes('test-api-key'), false);
});

test('OpenAI uses max_completion_tokens, store:false and no DeepSeek options', async t => {
  const f = fixture(t, {
    provider: 'openai',
    model: 'gpt-4o-mini'
  });

  assert.equal((await f.send(status())).provider, 'openai');
  const result = await f.send();

  assert.equal(result.provider, 'openai');
  assert.deepEqual(result.plan, GOOD.plan);
  assert.equal(result.remaining, 9);

  const call = f.calls[0];
  assert.equal(call.url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(call.redirect, 'error');
  assert.equal(call.body.model, 'gpt-4o-mini');
  assert.equal(call.body.max_completion_tokens, 900);
  assert.equal(call.body.store, false);
  assert.deepEqual(call.body.response_format, { type: 'json_object' });
  assert.equal(Object.hasOwn(call.body, 'thinking'), false);
  assert.equal(Object.hasOwn(call.body, 'max_tokens'), false);
});

test('guests and unidentified private-world grants cannot open the model', async t => {
  const f = fixture(t);

  for (const guest of [true, undefined]) {
    f.player.grant.user.guest = guest;

    for (const msg of [status(), command()]) {
      const result = await f.send(msg);
      assert.equal(result.enabled, false);
      assert.equal(result.remaining, 0);
      assert.equal(result.error, guestWorkshopMessage);
      assert.equal(Object.hasOwn(result, 'provider'), false);
    }
  }

  assert.equal(f.calls.length, 0);
  assert.deepEqual(readdirSync(f.saveDir), []);

  // Legacy original-world grants are allowed without a guest field.
  f.player.grant.user.privateWorld = false;
  assert.equal((await f.send(status())).enabled, true);
});

test('invalid request IDs and invalid text cost no quota', async t => {
  const f = fixture(t);

  for (const requestId of ['', null, 42, 'a'.repeat(1000), 'bad\nid']) {
    assert.equal(await f.send(command({ requestId })), undefined);
  }

  assert.equal(f.sent.length, 0);
  assert.deepEqual(readdirSync(f.saveDir), []);

  for (const text of [
    '', '   ', '\u200b', '\u2800', '\u0301',
    '\ud800', '\udfff', '鱼\u0000鱼',
    '鱼'.repeat(161),
    'a' + '\u0301'.repeat(1100),
    123, null, [], {}
  ]) {
    const result = await f.send(command({ text }));
    assert.ok(result.error);
    assert.equal(result.remaining, 10);
    assert.equal(result.enabled, true);
    assert.equal(Object.hasOwn(result, 'plan'), false);
    assert.equal(Object.hasOwn(result, 'provider'), false);
  }

  assert.equal(f.calls.length, 0);

  const valid = await f.send(command({ text: '鱼'.repeat(160) }));
  assert.equal(valid.remaining, 9);
  assert.equal(f.calls.length, 1);
});

test('context projection strips unwanted data and caps nearby groups at six', async t => {
  const f = fixture(t);

  const mobs = Array.from({ length: 12 }, (_, i) => ({
    id: `mob:${i}`,
    type: 'zombie',
    distance: i + 1,
    hp: 20,
    secret: 'SECRET_MOB'
  }));

  const animals = Array.from({ length: 10 }, (_, i) => ({
    id: `animal:${i}`,
    species: 'pig',
    x: i,
    token: 'SECRET_ANIMAL'
  }));

  const players = Array.from({ length: 9 }, (_, i) => ({
    id: `player:${i}`,
    name: `玩家${i}`,
    distance: i,
    account: 'SECRET_ACCOUNT'
  }));

  let readGetter = false;
  const player = {
    x: 1,
    y: 64,
    z: -3,
    hp: 18,
    account: 'SECRET_PLAYER_ACCOUNT',
    password: 'SECRET_PASSWORD',
    oversized: 'x'.repeat(100000)
  };

  Object.defineProperty(player, 'name', {
    enumerable: true,
    get() {
      readGetter = true;
      throw new Error('Context accessors must not run');
    }
  });

  const context = {
    mode: 'survival',
    friendlyFire: false,
    player,
    feiyu: {
      name: '大肥鱼',
      state: 'follow',
      hp: 12,
      token: 'SECRET_FEIYU'
    },
    nearby: {
      mobs,
      animals,
      players,
      unexpected: ['SECRET_NEARBY']
    },
    inventory: {
      tree: 12,
      stone: 30,
      dirt: -1,
      sand: 1.5,
      snow: 10000000,
      glowstone: '9',
      diamond: 100,
      password: 'SECRET_INVENTORY'
    },
    canUndo: true,
    session: 'SECRET_SESSION',
    instructions: 'SECRET_INSTRUCTIONS',
    unknown: { nested: 'SECRET_NESTED' }
  };

  await f.send(command({ context }));

  assert.equal(readGetter, false);
  const payload = JSON.parse(f.calls[0].body.messages[1].content);
  const clean = payload.context;

  assert.deepEqual(Object.keys(clean).sort(), [
    'canUndo', 'feiyu', 'friendlyFire', 'inventory',
    'mode', 'nearby', 'player'
  ]);
  assert.equal(clean.mode, 'survival');
  assert.equal(clean.friendlyFire, false);
  assert.equal(clean.canUndo, true);
  assert.deepEqual(clean.player, { x: 1, y: 64, z: -3, hp: 18 });
  assert.deepEqual(clean.feiyu, {
    name: '大肥鱼',
    state: 'follow',
    hp: 12
  });

  assert.deepEqual(clean.inventory, { tree: 12, stone: 30 });

  for (const key of ['mobs', 'animals', 'players']) {
    assert.equal(clean.nearby[key].length, 6);
  }

  assert.equal(clean.nearby.mobs[0].id, 'mob:0');
  assert.equal(clean.nearby.mobs[0].type, 'zombie');
  assert.equal(clean.nearby.animals[0].species, 'pig');
  assert.equal(clean.nearby.players[0].name, '玩家0');

  assert.equal(JSON.stringify(payload).includes('SECRET'), false);
  assert.equal(JSON.stringify(payload).includes('x'.repeat(100)), false);
});

test('malformed context is discarded rather than forwarded to the provider', async t => {
  const f = fixture(t);

  const contexts = [
    null,
    'not a context',
    [],
    Object.create({ mode: 'inherited' })
  ];

  for (const context of contexts) {
    const result = await f.send(command({ context }));
    assert.deepEqual(result.plan, GOOD.plan);
    const payload = JSON.parse(f.calls.at(-1).body.messages[1].content);
    assert.deepEqual(payload.context, {});
  }

  const context = {
    mode: 'x'.repeat(100),
    friendlyFire: 'true',
    canUndo: 1,
    player: { x: Infinity, hp: -3, name: 'x'.repeat(500) },
    nearby: {
      mobs: [
        { id: 'bad id' },
        { id: 'valid:1', type: 'x'.repeat(80) },
        { id: 'x'.repeat(65) },
        null
      ],
      animals: 'not an array'
    },
    inventory: ['tree', 5]
  };

  await f.send(command({ context }));
  const clean = JSON.parse(f.calls.at(-1).body.messages[1].content).context;

  assert.deepEqual(clean, {
    player: {},
    nearby: { mobs: [{ id: 'valid:1' }] }
  });
});

test('service validates attack IDs against the sanitized nearby context', async t => {
  const plan = [
    { action: 'follow' },
    { action: 'attack', targetKind: 'mob', targetId: 'mob:6' }
  ];

  const f = fixture(t, {
    fetch: async () => completion(encode(plan))
  });

  const mobs = Array.from({ length: 7 }, (_, i) => ({
    id: `mob:${i}`,
    type: 'zombie'
  }));

  // The seventh actor exists in the raw input but is excluded by projection.
  // Validating against raw context instead of clean context would accept it.
  const rejected = await f.send(command({
    context: { nearby: { mobs } }
  }));

  const firstPayload = JSON.parse(f.calls[0].body.messages[1].content);
  assert.equal(firstPayload.context.nearby.mobs.length, 6);
  assert.equal(
    firstPayload.context.nearby.mobs.some(actor => actor.id === 'mob:6'),
    false
  );

  assert.equal(rejected.enabled, true);
  assert.equal(rejected.remaining, 9);
  assert.equal(
    rejected.error,
    '大肥鱼没听明白，未执行任何操作。本次已计入额度。'
  );
  assert.equal(Object.hasOwn(rejected, 'provider'), false);
  assert.equal(Object.hasOwn(rejected, 'reply'), false);
  assert.equal(Object.hasOwn(rejected, 'plan'), false);

  // The same reply becomes valid once the target is actually projected.
  const accepted = await f.send(command({
    context: { nearby: { mobs: mobs.slice(1) } }
  }));

  const secondPayload = JSON.parse(f.calls[1].body.messages[1].content);
  assert.equal(
    secondPayload.context.nearby.mobs.some(actor => actor.id === 'mob:6'),
    true
  );

  assert.equal(accepted.remaining, 8);
  assert.equal(accepted.provider, 'deepseek');
  assert.deepEqual(accepted.plan, plan);
  assert.equal(Object.hasOwn(accepted, 'error'), false);
  assert.equal(f.calls.length, 2);
});

test('service rejects explicit attack IDs when nearby is missing or malformed', async t => {
  const plan = [
    { action: 'follow' },
    { action: 'attack', targetKind: 'mob', targetId: 'mob:1' }
  ];

  const f = fixture(t, {
    fetch: async () => completion(encode(plan))
  });

  const cases = [
    ['omitted context', command()],
    ['null context', command({ context: null })],
    ['empty context', command({ context: {} })],
    ['missing nearby', command({ context: { mode: 'survival' } })],
    ['null nearby', command({ context: { nearby: null } })],
    ['malformed nearby', command({ context: { nearby: 'mob:1' } })],
    ['malformed group', command({
      context: { nearby: { mobs: 'mob:1' } }
    })],
    ['flat actor without kind', command({
      context: { nearby: [{ id: 'mob:1' }] }
    })]
  ];

  for (const [i, [name, message]] of cases.entries()) {
    const result = await f.send(message);

    assert.equal(result.enabled, true, name);
    assert.equal(result.remaining, 9 - i, name);
    assert.equal(
      result.error,
      '大肥鱼没听明白，未执行任何操作。本次已计入额度。',
      name
    );
    assert.equal(Object.hasOwn(result, 'provider'), false, name);
    assert.equal(Object.hasOwn(result, 'reply'), false, name);
    assert.equal(Object.hasOwn(result, 'plan'), false, name);
  }

  assert.equal(f.calls.length, cases.length);
});

test('service accepts attacks without explicit IDs when nearby is absent', async t => {
  const plan = [
    { action: 'attack', targetKind: 'mob' },
    { action: 'attack', targetKind: 'animal', species: 'pig' }
  ];

  const f = fixture(t, {
    fetch: async () => completion(encode(plan))
  });

  const result = await f.send(command());

  assert.equal(result.enabled, true);
  assert.equal(result.remaining, 9);
  assert.equal(result.provider, 'deepseek');
  assert.deepEqual(result.plan, plan);
  assert.equal(Object.hasOwn(result, 'error'), false);
  assert.equal(f.calls.length, 1);
});

test('service matches both kind and ID in sanitized flat nearby arrays', async t => {
  const plan = [
    { action: 'attack', targetKind: 'mob', targetId: 'mob:1' }
  ];

  const f = fixture(t, {
    fetch: async () => completion(encode(plan))
  });

  const matching = [{ kind: 'mob', id: 'mob:1' }];
  const accepted = await f.send(command({
    context: { nearby: matching }
  }));

  const payload = JSON.parse(f.calls[0].body.messages[1].content);
  assert.deepEqual(payload.context.nearby, matching);
  assert.equal(accepted.enabled, true);
  assert.equal(accepted.remaining, 9);
  assert.equal(accepted.provider, 'deepseek');
  assert.deepEqual(accepted.plan, plan);
  assert.equal(Object.hasOwn(accepted, 'error'), false);

  const invalid = [
    [{ kind: 'animal', id: 'mob:1' }],
    [{ kind: 'mob', id: 'mob:2' }],
    [
      { kind: 'mob', id: 'mob:2' },
      { kind: 'animal', id: 'mob:1' }
    ]
  ];

  for (const [i, nearby] of invalid.entries()) {
    const rejected = await f.send(command({
      context: { nearby }
    }));

    assert.equal(rejected.enabled, true);
    assert.equal(rejected.remaining, 8 - i);
    assert.equal(
      rejected.error,
      '大肥鱼没听明白，未执行任何操作。本次已计入额度。',
      JSON.stringify(nearby)
    );
    assert.equal(Object.hasOwn(rejected, 'provider'), false);
    assert.equal(Object.hasOwn(rejected, 'reply'), false);
    assert.equal(Object.hasOwn(rejected, 'plan'), false);
  }

  assert.equal(f.calls.length, 1 + invalid.length);
});

test('service fails closed for fabricated and wrong-kind attack IDs', async t => {
  const context = {
    friendlyFire: true,
    nearby: {
      mobs: [{ id: 'mob:1' }],
      animals: [{ id: 'animal:1', species: 'pig' }],
      players: [{ id: 'player:1' }]
    }
  };

  const invalid = [
    { action: 'attack', targetKind: 'mob', targetId: 'mob:999' },
    { action: 'attack', targetKind: 'mob', targetId: 'animal:1' },
    { action: 'attack', targetKind: 'player', targetId: 'mob:1' }
  ];

  let index = 0;
  const f = fixture(t, {
    fetch: async () => completion(encode([
      { action: 'follow' },
      invalid[index++]
    ]))
  });

  for (let i = 0; i < invalid.length; i++) {
    const result = await f.send(command({ context }));

    assert.equal(result.enabled, true);
    assert.equal(result.remaining, 9 - i);
    assert.equal(
      result.error,
      '大肥鱼没听明白，未执行任何操作。本次已计入额度。'
    );
    assert.equal(Object.hasOwn(result, 'provider'), false);
    assert.equal(Object.hasOwn(result, 'reply'), false);
    assert.equal(Object.hasOwn(result, 'plan'), false);
  }

  assert.equal(f.calls.length, invalid.length);
});

test('server does not forward a player attack when friendly fire is disabled', async t => {
  const proposed = {
    reply: '冲呀！',
    plan: [{
      action: 'attack',
      targetKind: 'player',
      targetId: 'player:1'
    }]
  };

  const f = fixture(t, {
    fetch: async () => completion(JSON.stringify(proposed))
  });

  const blocked = await f.send(command({
    context: {
      friendlyFire: false,
      nearby: { players: [{ id: 'player:1' }] }
    }
  }));

  assert.deepEqual(blocked.plan, []);
  assert.ok(blocked.reply);
  assert.equal(Object.hasOwn(blocked, 'error'), false);

  const allowed = await f.send(command({
    context: {
      friendlyFire: true,
      nearby: { players: [{ id: 'player:1' }] }
    }
  }));

  assert.deepEqual(allowed.plan, proposed.plan);
});

test('workshop and Feiyu share quota, receipt hashes and server-wide limits', async t => {
  const f = fixture(t, { dailyLimit: 2 });
  const first = command();

  const result = await f.send(first);
  assert.equal(result.remaining, 1);
  assert.equal(f.calls.length, 1);

  const db = openArcadeDatabase(f.saveDir);
  try {
    const owner = f.player.grant.user.account;
    const account = String(owner);
    const hash = createHash('sha256').update(first.requestId).digest('hex');

    const stored = db.prepare(`
      SELECT account, req, day, busyUntil
        FROM workshop_generations WHERE account=? AND req=?
    `).get(account, hash);

    assert.equal(stored.account, account);
    assert.equal(stored.req, hash);
    assert.equal(stored.day, beijingDay(NOW));
    assert.equal(stored.busyUntil, 0);

    const workshop = createWorkshopModel(db, {
      ...f.modelOptions,
      fetch: async () => new Response('unavailable', { status: 500 })
    });

    assert.deepEqual(workshop.status(owner), {
      enabled: true,
      remaining: 1
    });

    // An existing workshop receipt must reject a Feiyu replay too.
    const workshopId = randomUUID();
    const workshopHash = createHash('sha256').update(workshopId).digest('hex');

    db.prepare(`
      INSERT INTO workshop_generations(account,req,day,busyUntil)
      VALUES(?,?,?,0)
    `).run(account, workshopHash, beijingDay(NOW));

    assert.equal(workshop.status(owner).remaining, 0);
    assert.equal((await f.send(status())).remaining, 0);

    const replay = await f.send(command({ requestId: workshopId }));
    assert.ok(replay.error);
    assert.equal(replay.remaining, 0);

    const exhausted = await f.send(command());
    assert.ok(exhausted.error);
    assert.equal(exhausted.remaining, 0);
    assert.equal(Object.hasOwn(exhausted, 'provider'), false);

    const other = await f.send(command(), makePlayer('account-2'));
    assert.ok(other.error);
    assert.equal(other.remaining, 0);
    assert.equal(f.calls.length, 1);
  } finally {
    db.close();
  }
});

test('per-account quota is ten, and completed request IDs cannot be retried', async t => {
  const f = fixture(t);
  const first = command();

  assert.equal((await f.send(first)).remaining, 9);

  const duplicate = await f.send(first);
  assert.ok(duplicate.error);
  assert.equal(duplicate.remaining, 9);
  assert.equal(f.calls.length, 1);

  for (let i = 2; i <= 10; i++) {
    const result = await f.send(command());
    assert.equal(result.remaining, 10 - i);
    assert.deepEqual(result.plan, GOOD.plan);
  }

  const denied = await f.send(command());
  assert.equal(denied.remaining, 0);
  assert.equal(denied.enabled, true);
  assert.ok(denied.error);
  assert.equal(f.calls.length, 10);

  const other = await f.send(command(), makePlayer('account-2'));
  assert.equal(other.remaining, 9);
  assert.equal(f.calls.length, 11);
});

test('daily limit can suspend spending and cannot raise the server cap above 200', async t => {
  const suspended = fixture(t, { dailyLimit: 0 });
  assert.equal((await suspended.send(status())).remaining, 0);
  assert.ok((await suspended.send()).error);
  assert.equal(suspended.calls.length, 0);

  const f = fixture(t, { dailyLimit: 999 });
  await f.send(status());

  const db = openArcadeDatabase(f.saveDir);
  try {
    db.prepare(`
      WITH RECURSIVE numbers(n) AS (
        SELECT 1 UNION ALL SELECT n+1 FROM numbers WHERE n<199
      )
      INSERT INTO workshop_generations(account,req,day,busyUntil)
      SELECT 'other-' || n, 'receipt-' || n, ?, 0 FROM numbers
    `).run(beijingDay(NOW));
  } finally {
    db.close();
  }

  assert.equal((await f.send(status())).remaining, 1);
  assert.equal((await f.send()).remaining, 0);
  assert.ok((await f.send()).error);
  assert.equal(f.calls.length, 1);
});

test('quota resets at Beijing midnight (16:00 UTC) on the same UTC date', async t => {
  // 2026-04-12 23:59:59.999 in Beijing (UTC+08:00).
  let clock = Date.parse('2026-04-12T15:59:59.999Z');
  const f = fixture(t, {
    dailyLimit: 1,
    now: () => clock
  });

  assert.equal((await f.send(status())).remaining, 1);

  const beforeMidnight = await f.send();
  assert.deepEqual(beforeMidnight.plan, GOOD.plan);
  assert.equal(beforeMidnight.remaining, 0);
  assert.equal((await f.send(status())).remaining, 0);

  const exhausted = await f.send();
  assert.ok(exhausted.error);
  assert.equal(exhausted.remaining, 0);
  assert.equal(f.calls.length, 1);

  // Advance exactly one millisecond to 2026-04-13 00:00:00 in Beijing.
  // The UTC date has not changed, so a UTC-based reset would fail here.
  clock = Date.parse('2026-04-12T16:00:00.000Z');

  assert.equal((await f.send(status())).remaining, 1);

  const afterMidnight = await f.send();
  assert.deepEqual(afterMidnight.plan, GOOD.plan);
  assert.equal(afterMidnight.remaining, 0);
  assert.equal((await f.send(status())).remaining, 0);
  assert.equal(f.calls.length, 2);
});

test('overlapping requests are blocked per player and across account connections', async t => {
  const gate = deferred();
  let count = 0;

  const f = fixture(t, {
    fetch: async () => ++count === 1 ? gate.promise : completion()
  });

  const first = command();
  const running = f.send(first);

  assert.equal(f.calls.length, 1);

  // Same player and same request: no second fetch or second reply.
  assert.equal(await f.send(first), undefined);
  assert.equal(f.sent.length, 0);

  const concurrent = await f.send(command());
  assert.ok(concurrent.error);
  assert.equal(concurrent.remaining, 9);
  assert.equal(f.calls.length, 1);

  // A different player object, room and socket must hit the SQLite lock.
  const secondConnection = makePlayer('account-1', 'room-2');
  const sameAccount = await f.send(command(), secondConnection);
  assert.ok(sameAccount.error);
  assert.equal(sameAccount.remaining, 9);
  assert.equal(f.calls.length, 1);

  // Another account is independent.
  const other = await f.send(command(), makePlayer('account-2'));
  assert.deepEqual(other.plan, GOOD.plan);
  assert.equal(f.calls.length, 2);

  gate.resolve(completion());
  const result = await running;

  assert.equal(result.requestId, first.requestId);
  assert.deepEqual(result.plan, GOOD.plan);
  assert.equal(result.remaining, 9);

  const next = await f.send(command(), secondConnection);
  assert.deepEqual(next.plan, GOOD.plan);
  assert.equal(next.remaining, 8);
  assert.equal(f.calls.length, 3);
});

test('a workshop busy reservation blocks Feiyu across database connections', async t => {
  const f = fixture(t);
  await f.send(status());

  const db = openArcadeDatabase(f.saveDir);
  try {
    db.prepare(`
      INSERT INTO workshop_generations(account,req,day,busyUntil)
      VALUES(?,?,?,?)
    `).run('account-1', 'workshop-busy', beijingDay(NOW), NOW + 8000);

    const blocked = await f.send();
    assert.ok(blocked.error);
    assert.equal(blocked.remaining, 9);
    assert.equal(f.calls.length, 0);

    db.prepare(`
      UPDATE workshop_generations SET busyUntil=0 WHERE req=?
    `).run('workshop-busy');

    const success = await f.send();
    assert.deepEqual(success.plan, GOOD.plan);
    assert.equal(success.remaining, 8);
    assert.equal(f.calls.length, 1);
  } finally {
    db.close();
  }
});

test('malformed model responses and HTTP failures fail closed and release locks', async t => {
  const badResponses = [
    ['invalid outer JSON', () => new Response('{')],
    ['invalid content JSON', () => completion('{')],
    ['duplicate content keys', () => completion(
      '{"reply":"one","reply":"two","plan":[]}'
    )],
    ['invalid plan', () => completion(encode([{ action: 'execute' }]))],
    ['HTTP 500', () => new Response('provider failure', { status: 500 })],
    ['HTTP 401', () => new Response('secret provider error', { status: 401 })],
    ['HTTP 429', () => new Response('too many requests', { status: 429 })],
    ['empty choices', () => envelope([])],
    ['multiple choices', () => envelope([choice(), choice()])],
    ['non-array choices', () => envelope({ 0: choice() })],
    ['truncated completion', () => envelope([
      { ...choice(), finish_reason: 'length' }
    ])],
    ['tool calls', () => envelope([{
      ...choice(),
      message: { ...choice().message, tool_calls: [] }
    }])],
    ['function call', () => envelope([{
      ...choice(),
      message: { ...choice().message, function_call: { name: 'run' } }
    }])],
    ['refusal', () => envelope([{
      ...choice(),
      message: { ...choice().message, refusal: 'no' }
    }])],
    ['oversized model content', () => completion(
      ' '.repeat(8193) + JSON.stringify(GOOD)
    )],
    ['oversized declared response', () => new Response(
      JSON.stringify({ choices: [choice()] }),
      { headers: { 'content-length': '32769' } }
    )],
    ['oversized chunked response', () => {
      const bytes = new TextEncoder().encode(
        JSON.stringify({ choices: [choice()] }) + ' '.repeat(33000)
      );
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(bytes.subarray(0, 10000));
          controller.enqueue(bytes.subarray(10000));
          controller.close();
        }
      }));
    }],
    ['fetch rejection', () => {
      throw new Error('sensitive network details');
    }]
  ];

  for (const [name, badResponse] of badResponses) {
    await t.test(name, async t => {
      let first = true;
      const f = fixture(t, {
        fetch: async () => {
          if (!first) return completion();
          first = false;
          return badResponse();
        }
      });

      const failed = await f.send();

      assert.equal(failed.enabled, true);
      assert.equal(failed.remaining, 9);
      assert.ok(failed.error);
      assert.equal(Object.hasOwn(failed, 'provider'), false);
      assert.equal(Object.hasOwn(failed, 'reply'), false);
      assert.equal(Object.hasOwn(failed, 'plan'), false);
      assert.equal(JSON.stringify(failed).includes('sensitive'), false);
      assert.equal(JSON.stringify(failed).includes('secret provider'), false);

      // A new request must succeed immediately, without waiting for timeout.
      const recovered = await f.send();
      assert.deepEqual(recovered.plan, GOOD.plan);
      assert.equal(recovered.remaining, 8);
      assert.equal(f.calls.length, 2);
    });
  }
});

test('timeout aborts a stalled fetch and releases the SQLite busy lock', async t => {
  let first = true;

  const f = fixture(t, {
    timeoutMs: 30,
    fetch: async () => {
      if (!first) return completion();
      first = false;
      // Deliberately ignore AbortSignal so the explicit race is exercised.
      return new Promise(() => {});
    }
  });

  const result = await f.send();
  assert.match(result.error, /超时/);
  assert.equal(result.remaining, 9);
  assert.equal(f.calls[0].signal.aborted, true);
  assert.equal(Object.hasOwn(result, 'plan'), false);

  const next = await f.send();
  assert.deepEqual(next.plan, GOOD.plan);
  assert.equal(next.remaining, 8);
});

test('timeout also covers a stalled response body', async t => {
  const gate = deferred();
  const f = fixture(t, {
    timeoutMs: 30,
    fetch: async () => new Response(new ReadableStream({
      async start(controller) {
        await gate.promise;
        controller.close();
      }
    }))
  });

  const result = await f.send();
  assert.match(result.error, /超时/);
  assert.equal(f.calls[0].signal.aborted, true);
  assert.equal(result.remaining, 9);

  gate.resolve();
});

test('stale sessions, permissions and world transitions suppress model replies', async t => {
  const cases = [
    ['socket replaced', (player) => {
      player.socket = { id: randomUUID() };
    }],
    ['player left', (player) => {
      player.joined = false;
    }],
    ['grant replaced', (player) => {
      player.grant = { user: { ...player.grant.user } };
    }],
    ['account changed', (player) => {
      player.grant.user.account = 'different-account';
    }],
    ['room changed', (player) => {
      player.grant.user.room = 'different-room';
    }],
    ['guest permission revoked', (player) => {
      player.grant.user.guest = true;
    }],
    ['grant user removed', (player) => {
      player.grant.user = null;
    }],
    ['world unavailable', (player, permissions) => {
      permissions.canUse = false;
    }],
    ['login expired', (player, permissions) => {
      permissions.loggedIn = false;
    }]
  ];

  for (const [name, mutate] of cases) {
    await t.test(name, async t => {
      const gate = deferred();
      const f = fixture(t, { fetch: () => gate.promise });
      const permissions = { canUse: true, loggedIn: true };

      const request = f.send(
        command(),
        f.player,
        () => permissions.canUse,
        () => permissions.loggedIn
      );

      assert.equal(f.calls.length, 1);
      mutate(f.player, permissions);
      gate.resolve(completion());
      await request;

      assert.equal(f.sent.length, 0);
    });
  }
});

test('initial world and login permission failures never start a request', async t => {
  const f = fixture(t);

  assert.equal(await f.send(command(), f.player, () => false, yes), undefined);
  assert.equal(await f.send(command(), f.player, yes, () => false), undefined);

  assert.equal(f.calls.length, 0);
  assert.equal(f.sent.length, 0);
  assert.deepEqual(readdirSync(f.saveDir), []);
});

test('remove aborts pending work, suppresses its reply and releases the lock', async t => {
  const gate = deferred();
  let first = true;

  const f = fixture(t, {
    fetch: async () => {
      if (!first) return completion();
      first = false;
      return gate.promise;
    }
  });

  const request = f.send();
  assert.equal(f.calls.length, 1);
  const signal = f.calls[0].signal;

  assert.equal(signal.aborted, false);
  f.service.remove(f.player);
  assert.equal(signal.aborted, true);

  await request;
  assert.equal(f.sent.length, 0);

  // The same account can reconnect immediately.
  const reconnected = makePlayer('account-1', 'room-1');
  const next = await f.send(command(), reconnected);

  assert.equal(next.remaining, 8);
  assert.deepEqual(next.plan, GOOD.plan);

  // A provider that resolves after cancellation cannot emit a late reply.
  gate.resolve(completion());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.sent.length, 1);

  f.service.remove(f.player);
});

test('close aborts all pending requests and remains safe when called twice', async t => {
  const f = fixture(t, {
    fetch: () => new Promise(() => {})
  });

  const first = f.send();
  const second = f.send(command(), makePlayer('account-2'));

  assert.equal(f.calls.length, 2);

  f.service.close();
  f.service.close();

  assert.equal(f.calls[0].signal.aborted, true);
  assert.equal(f.calls[1].signal.aborted, true);

  await Promise.all([first, second]);
  assert.equal(f.sent.length, 0);

  await f.send(status());
  await f.send(command());
  assert.equal(f.sent.length, 0);
  assert.equal(f.calls.length, 2);

  // Shutdown waits for reservation cleanup before closing its connection.
  const db = openArcadeDatabase(f.saveDir);
  try {
    const row = db.prepare(`
      SELECT COUNT(*) AS count FROM workshop_generations WHERE busyUntil>0
    `).get();
    assert.equal(row.count, 0);
  } finally {
    db.close();
  }
});
