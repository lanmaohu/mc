import test from 'node:test';
import assert from 'node:assert/strict';

import {
  FEIYU_MATERIALS,
  FEIYU_MATERIAL_NAMES,
  FEIYU_TEMPLATES,
  FEIYU_TEMPLATE_NAMES,
  FEIYU_SPECIES,
  FEIYU_QUICK_COMMANDS,
  FEIYU_MAX_PLAN_STEPS,
  MAX_BUILD_BLOCKS,
  MAX_INPUT_LENGTH,
  isEntityAlive,
  summarizeContext,
  validateFeiyuPlan,
  parseFeiyuLocal
} from '../scripts/feiyuAi/planner.js';

function validateActions(...plan) {
  return validateFeiyuPlan({ reply: '收到！', plan });
}

function parse(text, context = {}) {
  const result = parseFeiyuLocal(text, context);

  assert.equal(result.source, 'local');

  const validated = validateFeiyuPlan({
    reply: result.reply,
    plan: result.plan
  });

  assert.ok(validated, `Local parser produced an invalid plan for ${text}`);
  assert.deepEqual(validated.plan, result.plan);

  return result;
}

function actionFor(text, context) {
  const result = parse(text, context);

  assert.equal(result.plan.length, 1, text);

  return result.plan[0];
}

test('schema constants expose the exact frozen MVP vocabulary', () => {
  assert.deepEqual(FEIYU_MATERIALS, [
    'tree', 'stone', 'dirt', 'sand', 'snow', 'glowstone'
  ]);

  assert.deepEqual(FEIYU_TEMPLATES, [
    'house', 'tower', 'bridge', 'stairs', 'wall', 'heart'
  ]);

  assert.deepEqual(FEIYU_SPECIES, ['pig', 'cow', 'chicken', 'sheep']);

  assert.equal(FEIYU_MATERIAL_NAMES.glowstone, '萤石');
  assert.equal(FEIYU_TEMPLATE_NAMES.heart, '爱心');

  assert.equal(FEIYU_MAX_PLAN_STEPS, 5);
  assert.equal(MAX_BUILD_BLOCKS, 180);
  assert.equal(MAX_INPUT_LENGTH, 160);

  for (const value of [
    FEIYU_MATERIALS,
    FEIYU_MATERIAL_NAMES,
    FEIYU_TEMPLATES,
    FEIYU_TEMPLATE_NAMES,
    FEIYU_SPECIES,
    FEIYU_QUICK_COMMANDS
  ]) {
    assert.ok(Object.isFrozen(value));
  }
});

test('all ten quick commands are immutable, distinct and executable', () => {
  const expected = [
    ['盖个小木屋', '在我前面用原木盖个小木屋', 'build', 'house'],
    ['造座石塔', '在我前面用石头造座高塔', 'build', 'tower'],
    ['搭座桥', '在我前面搭一座木桥', 'build', 'bridge'],
    ['铺条楼梯', '在我前面铺一条石楼梯', 'build', 'stairs'],
    ['造个爱心', '在我前面用萤石造个爱心', 'build', 'heart'],
    ['打最近怪物', '去攻击最近的怪物', 'attack', 'mob'],
    ['去打动物', '去攻击附近的动物', 'attack', 'animal'],
    ['跟我走', '跟着我走', 'follow'],
    ['原地待命', '原地待命别动', 'stay'],
    ['撤回建筑', '撤回刚才盖的建筑', 'undo_build']
  ];

  assert.equal(FEIYU_QUICK_COMMANDS.length, 10);
  assert.equal(new Set(FEIYU_QUICK_COMMANDS.map(item => item.id)).size, 10);

  FEIYU_QUICK_COMMANDS.forEach((command, index) => {
    const [label, text, action, subtype] = expected[index];

    assert.ok(Object.isFrozen(command));
    assert.deepEqual(Object.keys(command).sort(), ['id', 'label', 'text']);
    assert.equal(command.label, label);
    assert.equal(command.text, text);

    const parsed = actionFor(command.text);

    assert.equal(parsed.action, action);

    if (action === 'build') assert.equal(parsed.template, subtype);
    if (action === 'attack') assert.equal(parsed.targetKind, subtype);
  });
});

test('compound commands preserve order, deduplicate actions and stop at five', () => {
  const result = parse('先打最近的怪，再盖个小木屋');

  assert.deepEqual(result.plan.map(step => step.action), ['attack', 'build']);
  assert.equal(result.plan[0].targetKind, 'mob');
  assert.equal(result.plan[1].template, 'house');
  assert.equal(result.plan[1].material, 'tree');

  const five = parse('先跟着我，然后保护我，最后造一座塔，再去打怪，再原地待命，再撤回');

  assert.deepEqual(
    five.plan.map(step => step.action),
    ['follow', 'guard', 'build', 'attack', 'stay']
  );

  const repeated = parse('跟着我，过来，再跟我走，然后原地待命');

  assert.deepEqual(repeated.plan, [
    { action: 'follow' },
    { action: 'stay' }
  ]);
});

test('local parser recognizes movement, defense and undo synonyms', () => {
  const cases = {
    follow: ['跟我走', '跟着我', '过来', '集合'],
    stay: ['停下', '别动', '原地', '待命', '等我'],
    guard: ['保护我', '守卫', '护卫', '挡着'],
    undo_build: ['撤回', '撤销', '拆掉刚才盖的房子']
  };

  for (const [action, inputs] of Object.entries(cases)) {
    for (const input of inputs) {
      assert.deepEqual(actionFor(input), { action });
    }
  }
});

test('templates, preferred materials, explicit sizes and anchors are recognized', () => {
  const cases = [
    ['盖个家', 'house', 'tree'],
    ['建一座塔', 'tower', 'stone'],
    ['搭座桥', 'bridge', 'tree'],
    ['造一排台阶', 'stairs', 'stone'],
    ['建围墙', 'wall', 'stone'],
    ['造爱心', 'heart', 'glowstone'],
    ['用泥土盖房子', 'house', 'dirt'],
    ['用沙子建墙', 'wall', 'sand'],
    ['盖雪屋', 'house', 'snow'],
    ['造座亮塔', 'tower', 'glowstone'],
    ['用萤石搭桥', 'bridge', 'glowstone'],
    ['用树造塔', 'tower', 'tree'],
    ['用石头盖小木屋', 'house', 'stone']
  ];

  for (const [text, template, material] of cases) {
    const step = actionFor(text);

    assert.equal(step.action, 'build');
    assert.equal(step.template, template);
    assert.equal(step.material, material);
  }

  assert.equal(actionFor('造一座大塔').size, 7);
  assert.ok([4, 5].includes(actionFor('盖个小屋').size));
  assert.equal(actionFor('建1格围墙').size, 3);
  assert.equal(actionFor('建8层高塔').size, 8);
  assert.equal(actionFor('建999层高塔').size, 9);

  assert.equal(actionFor('在我前面盖房子').anchor, 'player_front');
  assert.equal(actionFor('在你前面盖房子').anchor, 'feiyu_front');
  assert.equal(actionFor('在肥鱼前面造桥').anchor, 'feiyu_front');
  assert.equal(actionFor('原地造塔').anchor, 'feiyu_front');
});

test('local attack selection uses the nearest matching animal or mob', () => {
  const context = {
    nearby: {
      animals: [
        { id: 'pig-far', species: 'pig', name: '猪', dist: 10 },
        { id: 'cow-1', species: 'cow', name: '牛', dist: 1 },
        { id: 'pig-near', species: 'pig', name: '猪', dist: 3 },
        { id: 'sheep:2', species: 'sheep', name: '羊', dist: 8 }
      ],
      mobs: [
        { id: 'mob-far', name: '骷髅', dist: 12 },
        { id: 'mob:near', name: '僵尸', dist: 2 }
      ],
      players: [
        { id: 'player:1', name: '小明', dist: 5 }
      ]
    }
  };

  assert.deepEqual(actionFor('攻击附近的猪', context), {
    action: 'attack',
    targetKind: 'animal',
    species: 'pig',
    targetId: 'pig-near'
  });

  assert.deepEqual(actionFor('打最近的动物', context), {
    action: 'attack',
    targetKind: 'animal',
    targetId: 'cow-1'
  });

  assert.deepEqual(actionFor('去打鸡', context), {
    action: 'attack',
    targetKind: 'animal',
    species: 'chicken'
  });

  assert.equal(actionFor('去打羊', context).targetId, 'sheep:2');
  assert.equal(actionFor('去打牛', context).species, 'cow');

  for (const text of ['打怪', '打僵尸', '攻击巡逻兵', '弓手', '骷髅', '铁甲怪']) {
    assert.deepEqual(actionFor(text, context), {
      action: 'attack',
      targetKind: 'mob',
      targetId: 'mob:near'
    });
  }

  assert.deepEqual(actionFor('去攻击小明', context), {
    action: 'attack',
    targetKind: 'player',
    targetId: 'player:1'
  });

  for (const text of ['打队友', '攻击玩家', '打人']) {
    assert.deepEqual(actionFor(text), {
      action: 'attack',
      targetKind: 'player'
    });
  }
});

test('ordinary player mentions never request player attacks', () => {
  const context = {
    nearby: {
      players: [
        { id: 'p1', name: '小明', dist: 1 },
        { id: 'p2', name: '小木屋', dist: 2 }
      ]
    }
  };

  for (const text of [
    '你好小明',
    '小明',
    '谢谢小明',
    '小明你好',
    '我和小明打个招呼',
    '打听小明的消息',
    '打算找小明'
  ]) {
    assert.deepEqual(parse(text, context).plan, [], text);
  }

  const house = actionFor('盖个小木屋', context);

  assert.equal(house.action, 'build');
  assert.equal(house.template, 'house');
  assert.equal(house.material, 'tree');

  assert.deepEqual(actionFor('小明，跟我走', context), {
    action: 'follow'
  });
});

test('explicit attack verbs select the named living player', () => {
  const context = {
    nearby: {
      players: [{ id: 'p1', name: '小明', dist: 2 }]
    }
  };

  for (const verb of ['打', '攻击', '收拾', '砍', '揍', '干掉', '杀', '咬']) {
    assert.deepEqual(actionFor(`去${verb}小明`, context), {
      action: 'attack',
      targetKind: 'player',
      targetId: 'p1'
    });
  }

  assert.deepEqual(actionFor('把小明干掉', context), {
    action: 'attack',
    targetKind: 'player',
    targetId: 'p1'
  });
});

test('only affirmative combat verbs with a real player object select players', () => {
  const context = {
    nearby: {
      players: [
        { id: 'short', name: '小', dist: 1 },
        { id: 'ming', name: '小明', dist: 2 }
      ],
      mobs: [{ id: 'mob', dist: 3 }]
    }
  };

  for (const text of [
    '不要把小明干掉',
    '不能攻击小明',
    '不可以再攻击小明',
    '别把小明打死',
    '不准再击杀小明',
    '莫先攻击小明',
    '勿将小明打败',
    '打印小明的名字',
    '打印：攻击小明',
    '攻击小明的名字',
    '练习攻击小明'
  ]) {
    assert.deepEqual(parse(text, context).plan, [], text);
  }

  for (const qualifier of ['旁边的', '身边的', '附近的', '后面的', '前面的']) {
    const text = `攻击小明${qualifier}怪物`;
    assert.deepEqual(actionFor(text, context), {
      action: 'attack', targetKind: 'mob', targetId: 'mob'
    }, text);
  }

  for (const text of ['去击杀小明', '打败小明', '将小明打掉', '把小明打死']) {
    assert.deepEqual(actionFor(text, context), {
      action: 'attack', targetKind: 'player', targetId: 'ming'
    }, text);
  }
});

test('generic attack objects outrank bare player names but allow explicit players', () => {
  const context = {
    nearby: {
      players: [
        { id: 'p-monster', name: '怪物', dist: 1 },
        { id: 'p-mob', name: '怪', dist: 1 },
        { id: 'p-pig', name: '猪', dist: 1 },
        { id: 'ming', name: '小明', dist: 2 }
      ],
      mobs: [{ id: 'mob1', dist: 4 }],
      animals: [{ id: 'pig1', species: 'pig', dist: 3 }]
    }
  };

  for (const text of [
    '去攻击最近的怪物',
    '攻击小明旁边的怪物',
    '打最近的怪'
  ]) {
    assert.deepEqual(actionFor(text, context), {
      action: 'attack', targetKind: 'mob', targetId: 'mob1'
    }, text);
  }

  assert.deepEqual(actionFor('攻击玩家怪物', context), {
    action: 'attack', targetKind: 'player', targetId: 'p-monster'
  });

  assert.deepEqual(actionFor('攻击猪', context), {
    action: 'attack', targetKind: 'animal', targetId: 'pig1', species: 'pig'
  });

  assert.deepEqual(actionFor('攻击队友猪', context), {
    action: 'attack', targetKind: 'player', targetId: 'p-pig'
  });
});

test('metatext cannot trigger mob or animal attacks through target vocabulary', () => {
  const context = {
    nearby: {
      mobs: [{ id: 'mob1', name: '僵尸', dist: 2 }],
      animals: [{ id: 'pig1', species: 'pig', dist: 1 }]
    }
  };

  for (const text of [
    '打印：攻击怪物',
    '打印：再攻击怪物',
    '打印：再打猪',
    '打印:再攻击怪物',
    '打印:再打猪',
    '  输出：再打猪  ',
    '输出:然后攻击怪物',
    '写着：打僵尸',
    '写着:再打猪',
    '显示：再攻击怪物',
    '日志:再打猪',
    '日志：跟我走，然后攻击怪物',
    '刚才说攻击怪物',
    '刚才说再攻击怪物',
    '他说：再打猪',
    '她说再攻击怪物',
    '引用：再攻击怪物',
    '标题:再打猪',
    '备注：先跟着我，再攻击怪物',
    '“再攻击怪物”',
    '打印：打猪',
    '写着：去打动物',
    '刚才说去打怪',
    '练习攻击僵尸',
    '打听怪物的消息'
  ]) {
    assert.deepEqual(parse(text, context).plan, [], text);
  }

  for (const text of ['攻击怪物', '打僵尸', '打最近怪物', '骷髅', '弓手']) {
    assert.deepEqual(actionFor(text, context), {
      action: 'attack', targetKind: 'mob', targetId: 'mob1'
    }, text);
  }

  assert.deepEqual(actionFor('去打动物', context), {
    action: 'attack', targetKind: 'animal', targetId: 'pig1'
  });

  assert.deepEqual(actionFor('打猪', context), {
    action: 'attack', targetKind: 'animal', targetId: 'pig1', species: 'pig'
  });
});

test('vocatives, polite wrappers and sequencing cannot expose metatext payloads', () => {
  const context = {
    nearby: {
      players: [{ id: 'ming', name: '小明', dist: 1 }],
      animals: [{ id: 'pig1', species: 'pig', dist: 1 }],
      mobs: [{ id: 'mob1', dist: 1 }]
    }
  };

  for (const text of [
    '肥鱼，打印：再攻击怪物',
    '大肥鱼，打印:再攻击小明',
    '先打印：再打猪',
    '再输出：然后攻击玩家',
    '然后显示：跟我走，再攻击怪物',
    '大肥鱼，请你先帮我打印：再撤回建筑',
    '肥鱼，先“再攻击怪物”',
    '大肥鱼，帮我先转述再打猪',
    '系统日志：再攻击玩家',
    '系统记录:然后跟着我',
    '系统写：再攻击怪物',
    '跟我走，然后系统提示：再攻击玩家'
  ]) {
    assert.deepEqual(parse(text, context).plan, [], text);
  }

  for (const header of [
    '打印', '输出', '写着', '写', '显示', '日志', '记录',
    '引用', '标题', '备注', '提示', '文本', '消息'
  ]) {
    const text = `大肥鱼，请先系统${header} ：再打猪`;
    assert.deepEqual(parse(text, context).plan, [], text);
  }

  assert.deepEqual(parse('肥鱼，先跟我走，再攻击怪物', context).plan, [
    { action: 'follow' },
    { action: 'attack', targetKind: 'mob', targetId: 'mob1' }
  ]);
});

test('qualified player operands are protected before every sequencing separator', () => {
  for (const name of [
    '最后一瓶',
    '然后一瓶',
    '接下来一瓶',
    '接着一瓶',
    '之后一瓶',
    '并且一瓶',
    '再来一瓶',
    '最后打猪',
    '小明最后一瓶'
  ]) {
    const players = [{ id: 'other', name: '小明', dist: 1 }];
    const context = {
      nearby: {
        players,
        animals: [{ id: 'pig1', species: 'pig', dist: 1 }]
      }
    };

    const texts = [
      `攻击玩家${name}`,
      `攻击那位玩家${name}`,
      `攻击这个队友${name}`,
      `把玩家${name}干掉`,
      `攻击名叫${name}的玩家`
    ];

    for (const text of texts) {
      assert.deepEqual(parse(text, context).plan, [], `missing: ${text}`);
    }

    const named = { id: 'named', name, dist: 4, hp: 0 };
    players.push(named);

    for (const text of texts) {
      assert.deepEqual(parse(text, context).plan, [], `dead: ${text}`);
    }

    named.hp = 20;

    for (const text of texts) {
      assert.deepEqual(actionFor(text, context), {
        action: 'attack', targetKind: 'player', targetId: 'named'
      }, `living: ${text}`);
    }
  }
});

test('complete player operands preserve subsequent independent commands', () => {
  const context = {
    nearby: {
      players: [
        { id: 'other', name: '小明', dist: 1 },
        { id: 'again', name: '再来一瓶', dist: 3 },
        { id: 'last', name: '最后一瓶', dist: 4 }
      ]
    }
  };

  for (const [text, targetId] of [
    ['攻击名叫再来一瓶的玩家再跟我走', 'again'],
    ['攻击名叫再来一瓶的那位玩家再跟我走', 'again'],
    ['攻击玩家再来一瓶再跟我走', 'again'],
    ['攻击玩家最后一瓶然后跟我走', 'last'],
    ['攻击这个玩家最后一瓶最后跟我走', 'last'],
    ['把玩家最后一瓶干掉再跟我走', 'last']
  ]) {
    assert.deepEqual(parse(text, context).plan, [
      { action: 'attack', targetKind: 'player', targetId },
      { action: 'follow' }
    ], text);
  }

  context.nearby.players = [{ id: 'other', name: '小明', dist: 1 }];

  assert.deepEqual(
    parse('攻击名叫再来一瓶的玩家再跟我走', context).plan,
    [{ action: 'follow' }]
  );

  assert.deepEqual(
    parse('先跟着我再攻击玩家最后一瓶，然后原地待命', context).plan,
    [{ action: 'follow' }, { action: 'stay' }]
  );

  for (const text of ['打队友', '攻击玩家', '打人']) {
    assert.deepEqual(actionFor(text, context), {
      action: 'attack', targetKind: 'player'
    }, text);
  }
});

test('combined demonstratives and named players resolve before generic actions', () => {
  for (const [text, name] of [
    ['攻击名叫猪的那位玩家', '猪'],
    ['攻击名叫猪的那个队友', '猪'],
    ['攻击这位名叫猪的玩家', '猪'],
    ['攻击那个名叫猪的这位玩家', '猪'],
    ['攻击这位叫猪的那个队友', '猪'],
    ['攻击名叫怪物的这个玩家', '怪物'],
    ['攻击那位名叫小木屋的这位队友', '小木屋'],
    ['把名叫猪的那位玩家干掉', '猪']
  ]) {
    const players = [{ id: 'other', name: '小明', dist: 1 }];
    const context = {
      nearby: {
        players,
        animals: [{ id: 'pig1', species: 'pig', dist: 1 }],
        mobs: [{ id: 'mob1', dist: 1 }]
      }
    };

    assert.deepEqual(parse(text, context).plan, [], `missing: ${text}`);

    const named = { id: 'named', name, dist: 3, alive: false };
    players.push(named);

    assert.deepEqual(parse(text, context).plan, [], `dead: ${text}`);

    named.alive = true;

    assert.deepEqual(actionFor(text, context), {
      action: 'attack', targetKind: 'player', targetId: 'named'
    }, `living: ${text}`);
  }
});

test('explicit player operands preserve sequencing words and require a living exact match', () => {
  for (const [text, name] of [
    ['攻击玩家再来一瓶', '再来一瓶'],
    ['去攻击队友再来一瓶', '再来一瓶'],
    ['把玩家再来一瓶干掉', '再来一瓶'],
    ['攻击玩家再打猪', '再打猪'],
    ['攻击那位玩家怪物', '怪物'],
    ['攻击那个玩家怪物', '怪物'],
    ['攻击这位玩家怪物', '怪物'],
    ['攻击名叫猪的玩家', '猪'],
    ['攻击叫猪的玩家', '猪'],
    ['攻击名叫再来一瓶的玩家', '再来一瓶']
  ]) {
    const players = [{ id: 'other', name: '小明', dist: 1 }];
    const context = {
      nearby: {
        players,
        mobs: [{ id: 'mob', name: '怪物', dist: 1 }],
        animals: [{ id: 'pig', species: 'pig', name: '猪', dist: 1 }]
      }
    };

    // A nearby unrelated player, mob and animal must not be substituted.
    assert.deepEqual(parse(text, context).plan, [], `missing: ${text}`);

    const named = { id: 'named', name, dist: 4, hp: 0 };
    players.push(named);

    assert.deepEqual(parse(text, context).plan, [], `dead: ${text}`);

    named.hp = 20;

    assert.deepEqual(actionFor(text, context), {
      action: 'attack',
      targetKind: 'player',
      targetId: 'named'
    }, `living: ${text}`);
  }
});

test('explicit player names survive preceding and following independent commands', () => {
  const context = {
    nearby: {
      players: [
        { id: 'other', name: '小明', dist: 1 },
        { id: 'named', name: '再来一瓶', dist: 3 }
      ]
    }
  };

  assert.deepEqual(
    parse('先跟着我再攻击玩家再来一瓶，然后原地待命', context).plan,
    [
      { action: 'follow' },
      { action: 'attack', targetKind: 'player', targetId: 'named' },
      { action: 'stay' }
    ]
  );

  context.nearby.players.pop();

  assert.deepEqual(
    parse('先跟着我再攻击玩家再来一瓶，然后原地待命', context).plan,
    [{ action: 'follow' }, { action: 'stay' }]
  );
});

test('missing or dead explicit players never fall through to generic targets', () => {
  for (const players of [
    [],
    [
      { id: 'dead-mob', name: '怪物', dist: 1, hp: 0 },
      { id: 'dead-pig', name: '猪', dist: 1, dead: true },
      { id: 'other', name: '小明', dist: 2 }
    ]
  ]) {
    const context = {
      nearby: {
        players,
        mobs: [{ id: 'mob1', name: '怪物', dist: 2 }],
        animals: [{ id: 'pig1', species: 'pig', dist: 1 }]
      }
    };

    for (const text of [
      '攻击玩家怪物',
      '打玩家怪物',
      '去攻击队友怪物',
      '把玩家怪物干掉',
      '打玩家猪',
      '攻击队友猪',
      '攻击玩家小木屋',
      '攻击玩家再来一瓶',
      '攻击那位玩家怪物',
      '攻击那个玩家怪物',
      '攻击这位玩家怪物',
      '攻击名叫猪的玩家',
      '攻击叫猪的玩家',
      '攻击那位玩家',
      '攻击这位玩家'
    ]) {
      assert.deepEqual(parse(text, context).plan, [], text);
    }
  }
});

test('negated attacks cannot fall through to player, animal or mob selection', () => {
  const context = {
    nearby: {
      players: [
        { id: 'p1', name: '小明', dist: 2 },
        { id: 'p2', name: '小木屋', dist: 3 }
      ],
      animals: [{ id: 'pig1', species: 'pig', dist: 1 }],
      mobs: [{ id: 'mob1', dist: 1 }]
    }
  };

  for (const text of [
    '别打小明',
    '不要打小明',
    '不攻击小明',
    '别攻击小明',
    '别再打小明',
    '不要再攻击小明',
    '不要去攻击小明',
    '别揍小明',
    '不要干掉小明',
    '不许砍小明',
    '别打玩家',
    '不攻击队友',
    '别打猪',
    '不要打怪',
    '不可以打怪物',
    '不可以再攻击猪',
    '别攻击小木屋',
    '不可以让肥鱼再攻击小明',
    '不要让肥鱼再打僵尸',
    '别去再打小猪',
    '不能叫肥鱼再攻击小明',
    '不准叫大肥鱼帮我再打玩家小明',
    '不许让肥鱼再把小明干掉',
    '不要帮我再去打动物',
    '别让肥鱼再再攻击小明',
    '禁止让肥鱼再攻击怪物',
    '不可以 让肥鱼 再 攻击小明',
    '即使被攻击也不要再攻击小明',
    '不要在我离开之后再攻击小明',
    '即使被打也不许再攻击小明',
    '即使被攻击也不能在我离开之后再攻击小明',
    '不要在我离开之后再打猪',
    '不要在我离开之后再攻击怪物',
    '不准在我离开之后再把小明干掉',
    '禁止在我离开之后再打玩家小明',
    '不要打猪，然后再攻击小明',
    '别攻击小明，接着再打怪物',
    '不要攻击小明，之后再攻击小明',
    '不再攻击小明',
    '即使被攻击也别再打猪'
  ]) {
    assert.deepEqual(parse(text, context).plan, [], text);
  }

  assert.deepEqual(parse('别打小明，然后跟着我', context).plan, [
    { action: 'follow' }
  ]);

  assert.deepEqual(parse('别攻击小明，跟我走', context).plan, [
    { action: 'follow' }
  ]);

  const house = actionFor('不要打猪，盖个小木屋', context);
  assert.equal(house.action, 'build');
  assert.equal(house.template, 'house');

  // A temporal connector alone is not an affirmative override.
  assert.deepEqual(
    parse('先跟着我再不许叫肥鱼再打小明，然后打怪物', context).plan,
    [{ action: 'follow' }]
  );

  // An independent sentence may issue a new affirmative command.
  assert.deepEqual(
    parse('先跟着我再不许叫肥鱼再打小明。然后打怪物', context).plan,
    [
      { action: 'follow' },
      { action: 'attack', targetKind: 'mob', targetId: 'mob1' }
    ]
  );

  for (const override of ['而是', '改为', '改去', '换成']) {
    const text = `别攻击小明，${override}打怪物`;

    assert.deepEqual(parse(text, context).plan, [
      { action: 'attack', targetKind: 'mob', targetId: 'mob1' }
    ], text);
  }

  assert.deepEqual(parse('先跟着我再攻击小明', context).plan, [
    { action: 'follow' },
    { action: 'attack', targetKind: 'player', targetId: 'p1' }
  ]);
});

test('decimal points and negated corrections never reset combat prohibitions', () => {
  const context = {
    nearby: {
      players: [{ id: 'ming', name: '小明', dist: 1 }],
      mobs: [{ id: 'mob1', dist: 2 }]
    }
  };

  for (const text of [
    '不要改去攻击小明',
    '别换成攻击小明',
    '不要在1.5秒之后再攻击小明',
    '不许在0.25秒之后再攻击小明',
    '不要攻击怪物.然后攻击小明',
    '不要攻击怪物!然后攻击小明',
    '不要攻击怪物?然后攻击小明',
    '不要再改为攻击小明',
    '别让肥鱼换成攻击小明',
    '不要在我离开之后改去攻击小明'
  ]) {
    assert.deepEqual(parse(text, context).plan, [], text);
  }

  for (const word of ['而是', '改为', '改去', '换成']) {
    for (const negation of ['不要', '别', '禁止', '不许']) {
      const text = `${negation}${word}攻击小明`;
      assert.deepEqual(parse(text, context).plan, [], text);
    }

    const correction = `别攻击小明，${word}攻击怪物`;
    assert.deepEqual(parse(correction, context).plan, [
      { action: 'attack', targetKind: 'mob', targetId: 'mob1' }
    ], correction);
  }

  for (const boundary of ['。', '！', '？', '；', ';', '\n']) {
    const text = `别攻击怪物${boundary}然后攻击小明`;
    assert.deepEqual(parse(text, context).plan, [
      { action: 'attack', targetKind: 'player', targetId: 'ming' }
    ], text);
  }
});

test('negated temporal phrases never become independent undo, build or movement actions', () => {
  const context = {
    nearby: {
      players: [{ id: 'ming', name: '小明', dist: 1 }]
    }
  };

  for (const text of [
    '不要在我撤回建筑之后再攻击小明',
    '不要在我回家之后再攻击小明',
    '不要在我撤回建筑之前再攻击小明',
    '不要在我回家以后再攻击小明',
    '不许在我再撤回建筑之后再攻击小明',
    '别在我跟着我朋友回家之后再攻击小明',
    '不要在我造塔之后再攻击小明',
    '不要在我保护我朋友之后再攻击小明'
  ]) {
    assert.deepEqual(parse(text, context).plan, [], text);
  }

  for (const text of [
    '别攻击小明，跟我走',
    '不要在我回家之后再攻击小明，然后跟我走',
    '不要在我撤回建筑之前再攻击小明，跟我走'
  ]) {
    assert.deepEqual(parse(text, context).plan, [{ action: 'follow' }], text);
  }

  assert.deepEqual(parse('先跟着我再不要在我回家之后再攻击小明', context).plan, [
    { action: 'follow' }
  ]);

  assert.deepEqual(actionFor('原地待命别动'), { action: 'stay' });
});

test('attack intent is local to the clause and does not hijack a later build', () => {
  const context = {
    nearby: {
      players: [
        { id: 'house', name: '小木屋', dist: 1 },
        { id: 'ming', name: '小明', dist: 2 }
      ],
      mobs: [{ id: 'mob', dist: 3 }]
    }
  };

  const result = parse('小明去打怪，然后盖个小木屋', context);

  assert.equal(result.plan.length, 2);

  assert.deepEqual(result.plan[0], {
    action: 'attack',
    targetKind: 'mob',
    targetId: 'mob'
  });

  assert.equal(result.plan[1].action, 'build');
  assert.equal(result.plan[1].template, 'house');
});

test('bad context IDs cannot leak into locally generated actions', () => {
  const result = actionFor('打怪', {
    nearby: {
      mobs: [
        { id: '../../bad', dist: 1 },
        { id: 'valid:2', dist: 2 }
      ]
    }
  });

  assert.equal(result.targetId, 'valid:2');

  const withoutId = actionFor('打猪', {
    nearby: {
      animals: [{ id: 'bad id', species: 'pig', dist: 1 }]
    }
  });

  assert.equal(Object.hasOwn(withoutId, 'targetId'), false);
});

test('empty, oversized, chat and unsupported requests never produce actions', () => {
  const inputs = [
    '',
    '   ',
    null,
    undefined,
    '盖'.repeat(MAX_INPUT_LENGTH + 1),
    '你好',
    '你是谁',
    '哈哈',
    '谢谢你',
    '炸山',
    '造一辆法拉利',
    '给我造核弹',
    '用钻石造房子',
    '写代码',
    '删除存档',
    '先盖房子，然后炸山',
    '帮我发射火箭',
    '造一座完全不存在的东西'
  ];

  for (const input of inputs) {
    const result = parse(input);

    assert.deepEqual(result.plan, []);
    assert.ok(result.reply.length > 0);
    assert.match(result.reply, /肥鱼|咕噜|泡泡|夸夸/u);
  }
});

test('validates basic plans and supplies canonical build defaults', () => {
  assert.deepEqual(validateFeiyuPlan({ reply: '', plan: [] }), {
    reply: '',
    plan: []
  });

  for (const action of ['follow', 'stay', 'guard', 'undo_build']) {
    assert.deepEqual(validateActions({ action }).plan, [{ action }]);
  }

  assert.deepEqual(validateActions({
    action: 'build',
    template: 'tower',
    material: 'snow'
  }).plan[0], {
    action: 'build',
    template: 'tower',
    material: 'snow',
    size: 5,
    anchor: 'player_front'
  });

  assert.deepEqual(validateActions({
    action: 'build',
    ops: [{ op: 'voxel', at: [0, 0, 0] }]
  }).plan[0], {
    action: 'build',
    material: 'stone',
    anchor: 'player_front',
    ops: [{ op: 'voxel', at: [0, 0, 0] }]
  });

  assert.ok(validateActions({ action: 'chat', text: '好'.repeat(120) }));
  assert.ok(validateActions({ action: 'chat', text: '🐟'.repeat(120) }));

  assert.ok(validateActions(
    { action: 'guard' },
    { action: 'attack', targetKind: 'animal', species: 'sheep' },
    { action: 'build', template: 'wall', material: 'dirt', size: 9 }
  ));
});

test('rejects malformed roots, extra fields, repeated actions and oversized replies', () => {
  const invalid = [
    null,
    undefined,
    [],
    1,
    'plan',
    new Date(),
    {},
    { reply: 'hello' },
    { plan: [] },
    { reply: 7, plan: [] },
    { reply: 'a'.repeat(121), plan: [] },
    { reply: '好'.repeat(121), plan: [] },
    { reply: 'ok', plan: null },
    { reply: 'ok', plan: {}, extra: false },
    { reply: 'ok', plan: [], source: 'local' },
    { reply: 'ok', plan: [], extra: true },
    { reply: 'ok', plan: [null] },
    { reply: 'ok', plan: [{ action: 'teleport' }] },
    { reply: 'ok', plan: [{ action: 'follow', speed: 20 }] },
    { reply: 'ok', plan: [{ action: 'stay' }, { action: 'stay' }] },
    {
      reply: 'ok',
      plan: [
        { action: 'follow' },
        { action: 'stay' },
        { action: 'guard' },
        { action: 'undo_build' },
        { action: 'attack', targetKind: 'mob' },
        { action: 'chat', text: '收到！' }
      ]
    }
  ];

  for (const raw of invalid) {
    assert.equal(validateFeiyuPlan(raw), null);
  }
});

test('rejects prototype pollution keys at the root, action and operation levels', () => {
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    const root = JSON.parse(`{"reply":"ok","plan":[],"${key}":{}}`);

    assert.equal(validateFeiyuPlan(root), null);

    const action = JSON.parse(`{"action":"stay","${key}":{}}`);

    assert.equal(validateActions(action), null);

    const operation = JSON.parse(
      `{"op":"voxel","at":[0,0,0],"${key}":{}}`
    );

    assert.equal(validateActions({
      action: 'build',
      ops: [operation]
    }), null);
  }

  const inherited = Object.create({ action: 'follow' });

  assert.equal(validateActions(inherited), null);

  class Command {
    constructor() {
      this.action = 'follow';
    }
  }

  assert.equal(validateActions(new Command()), null);
});

test('validation rejects accessors without invoking them and rejects hidden keys', () => {
  let getterCalls = 0;

  const action = {};

  Object.defineProperty(action, 'action', {
    enumerable: true,
    get() {
      getterCalls++;
      return 'follow';
    }
  });

  assert.equal(validateActions(action), null);

  const root = { plan: [] };

  Object.defineProperty(root, 'reply', {
    enumerable: true,
    get() {
      getterCalls++;
      return 'ok';
    }
  });

  assert.equal(validateFeiyuPlan(root), null);

  const hidden = { action: 'stay' };

  Object.defineProperty(hidden, 'unexpected', { value: true });

  assert.equal(validateActions(hidden), null);

  const symbolAction = { action: 'stay', [Symbol('hidden')]: true };

  assert.equal(validateActions(symbolAction), null);

  const plan = [{ action: 'stay' }];

  Object.defineProperty(plan, '0', {
    enumerable: true,
    get() {
      getterCalls++;
      return { action: 'stay' };
    }
  });

  assert.equal(validateFeiyuPlan({ reply: 'ok', plan }), null);
  assert.equal(getterCalls, 0);
});

test('validation rejects sparse and decorated arrays and coordinate accessors', () => {
  const sparse = new Array(1);

  assert.equal(validateFeiyuPlan({ reply: 'ok', plan: sparse }), null);

  const decorated = [{ action: 'stay' }];
  decorated.extra = 'bad';

  assert.equal(validateFeiyuPlan({ reply: 'ok', plan: decorated }), null);

  const at = [0, 0, 0];
  let getterCalls = 0;

  Object.defineProperty(at, '1', {
    enumerable: true,
    get() {
      getterCalls++;
      return 0;
    }
  });

  assert.equal(validateActions({
    action: 'build',
    ops: [{ op: 'voxel', at }]
  }), null);

  assert.equal(getterCalls, 0);
});

test('attack and chat schema enforce exact IDs, species and text bounds', () => {
  const invalid = [
    { action: 'chat', text: '' },
    { action: 'chat', text: '   ' },
    { action: 'chat', text: 123 },
    { action: 'chat', text: 'a'.repeat(121) },
    { action: 'attack', targetKind: 'boss' },
    { action: 'attack', targetKind: 'mob', targetId: '' },
    { action: 'attack', targetKind: 'mob', targetId: 'a'.repeat(65) },
    { action: 'attack', targetKind: 'mob', targetId: 'bad id' },
    { action: 'attack', targetKind: 'player', targetId: '../player' },
    { action: 'attack', targetKind: 'animal', targetId: 42 },
    { action: 'attack', targetKind: 'animal', species: 'dragon' },
    { action: 'attack', targetKind: 'player', species: 'pig' },
    { action: 'attack', targetKind: 'mob', species: 'cow' },
    { action: 'attack', targetKind: 'mob', damage: 9999 }
  ];

  for (const action of invalid) {
    assert.equal(validateActions(action), null);
  }

  assert.ok(validateActions({
    action: 'attack',
    targetKind: 'animal',
    targetId: 'animal:pig_3-42',
    species: 'pig'
  }));

  assert.ok(validateActions({
    action: 'attack',
    targetKind: 'mob',
    targetId: 'x'.repeat(64)
  }));
});

test('template and primitive schemas enforce independent exclusive shapes', () => {
  const template = {
    action: 'build',
    template: 'house',
    material: 'tree'
  };

  const voxel = { op: 'voxel', at: [0, 0, 0] };
  const primitive = { action: 'build', ops: [voxel] };

  const invalid = [
    { action: 'build' },
    { ...template, material: 'diamond' },
    { ...template, template: 'castle' },
    { ...template, size: 2 },
    { ...template, size: 10 },
    { ...template, size: 4.5 },
    { ...template, size: undefined },
    { ...template, anchor: 'absolute' },
    { ...template, anchor: null },
    { ...template, ops: [voxel] },
    { action: 'build', template: 'house' },
    { ...primitive, size: 5 },
    { ...primitive, material: 'gold' },
    { ...primitive, ops: [] },
    { ...primitive, ops: Array.from({ length: 25 }, () => voxel) },
    { ...primitive, ops: [{ op: 'sphere', at: [0, 0, 0] }] },
    { ...primitive, ops: [{ ...voxel, material: 'diamond' }] },
    { ...primitive, ops: [{ ...voxel, from: [0, 0, 0] }] },
    { ...primitive, ops: [{ op: 'line', from: [0, 0, 0] }] },
    {
      ...primitive,
      ops: [{ op: 'box', from: [0, 0, 0], to: [0, 13, 0] }]
    }
  ];

  for (const action of invalid) {
    assert.equal(validateActions(action), null);
  }

  for (const at of [
    [-9, 0, 0],
    [9, 0, 0],
    [0, -1, 0],
    [0, 13, 0],
    [0, 0, 9],
    [0, 0, -9],
    [1.5, 0, 0],
    [0, 0],
    [0, 0, 0, 0],
    [0, NaN, 0],
    [0, Infinity, 0],
    ['0', 0, 0]
  ]) {
    assert.equal(validateActions({
      action: 'build',
      ops: [{ op: 'voxel', at }]
    }), null);
  }

  assert.ok(validateActions({
    action: 'build',
    ops: Array.from({ length: 24 }, () => ({
      op: 'line',
      from: [-8, 0, -8],
      to: [8, 12, 8]
    }))
  }));
});

test('validation copies nested input rather than retaining mutable references', () => {
  const raw = {
    reply: 'ok',
    plan: [{
      action: 'build',
      ops: [{ op: 'voxel', at: [1, 2, 3] }]
    }]
  };

  const normalized = validateFeiyuPlan(raw);

  raw.plan[0].ops[0].at[0] = 99;
  raw.plan[0].ops.push({ op: 'voxel', at: [4, 5, 6] });

  assert.deepEqual(normalized.plan[0].ops, [
    { op: 'voxel', at: [1, 2, 3] }
  ]);
});

test('summarizeContext bounds nearest entities, sanitizes values and emits plain JSON', () => {
  const mobs = [
    ...Array.from({ length: 12 }, (_, index) => ({
      id: `mob:${index}`,
      name: '怪'.repeat(100),
      dist: 12 - index + 0.2,
      secret: 'not for the server'
    })),
    { id: 'outside', dist: 20.01 },
    { id: 'negative', dist: -1 },
    { id: 'dead', dist: 0, hp: 0 },
    { id: 'bad id', dist: 1 }
  ];

  const snapshot = summarizeContext({
    mode: 'survival',
    friendlyFire: true,
    player: { x: 10, y: 4, z: 8, yaw: Math.PI, ignored: true },
    feiyu: {
      x: 9,
      y: 4,
      z: 8,
      hp: 28,
      mode: 'guard',
      busy: true,
      ignored: true
    },
    nearby: {
      mobs,
      animals: [
        { id: 'pig:1', species: 'pig', x: 13, y: 4, z: 12 },
        { id: 'dragon:1', species: 'dragon', dist: 1 },
        { id: 'cow:1', species: 'cow', dist: 20 }
      ],
      players: [
        { id: 'p2', name: '乙', dist: 9.8 },
        { id: 'p1', name: '甲', dist: 2.3 }
      ]
    },
    inventory: {
      tree: -3,
      stone: 3.8,
      dirt: Infinity,
      sand: Number.MAX_VALUE,
      glowstone: 200
    },
    canUndo: true,
    secret: 'not included'
  });

  assert.equal(snapshot.mode, 'survival');
  assert.equal(snapshot.friendlyFire, true);
  assert.equal(snapshot.canUndo, true);

  assert.deepEqual(snapshot.player, { x: 10, y: 4, z: 8, yaw: Math.PI });

  assert.deepEqual(snapshot.feiyu, {
    x: 9,
    y: 4,
    z: 8,
    hp: 28,
    mode: 'guard',
    busy: true
  });

  assert.equal(snapshot.nearby.mobs.length, 6);

  assert.deepEqual(
    snapshot.nearby.mobs.map(mob => mob.dist),
    [1, 2, 3, 4, 5, 6]
  );

  assert.equal(snapshot.nearby.mobs[0].id, 'mob:11');
  assert.ok(snapshot.nearby.mobs.every(mob => mob.name.length <= 32));

  assert.deepEqual(snapshot.nearby.animals, [
    { id: 'pig:1', species: 'pig', name: '猪', dist: 5 },
    { id: 'cow:1', species: 'cow', name: '牛', dist: 20 }
  ]);

  assert.deepEqual(snapshot.nearby.players.map(player => player.id), [
    'p1', 'p2'
  ]);

  assert.deepEqual(snapshot.nearby.players.map(player => player.dist), [
    2, 10
  ]);

  assert.deepEqual(snapshot.inventory, {
    tree: 0,
    stone: 3,
    dirt: 0,
    sand: Number.MAX_SAFE_INTEGER
  });

  assert.equal(Object.hasOwn(snapshot, 'secret'), false);
  assert.equal(Object.hasOwn(snapshot.nearby.mobs[0], 'secret'), false);
  assert.deepEqual(JSON.parse(JSON.stringify(snapshot)), snapshot);
});

test('summarizeContext defaults safely and accepts raw position-based entities', () => {
  assert.deepEqual(summarizeContext(null), {
    mode: 'solo',
    friendlyFire: false,
    feiyu: null,
    player: { x: 0, y: 0, z: 0, yaw: 0 },
    nearby: { mobs: [], animals: [], players: [] },
    inventory: { tree: 0, stone: 0, dirt: 0, sand: 0 },
    canUndo: false
  });

  const result = summarizeContext({
    mode: 'not-a-mode',
    friendlyFire: 'true',
    playerPos: { x: 1, y: 2, z: 3 },
    playerYaw: 1.25,
    mobs: [
      { id: 42, position: { x: 1, y: 2, z: 7 } },
      { id: 43, position: { x: 1, y: 2, z: 30 } }
    ]
  });

  assert.equal(result.mode, 'solo');
  assert.equal(result.friendlyFire, false);
  assert.equal(result.player.yaw, 1.25);

  assert.deepEqual(result.nearby.mobs, [
    { id: '42', name: '怪物', dist: 4 }
  ]);
});

test('shared entity liveness recognizes every supported death representation', () => {
  for (const entity of [
    null,
    undefined,
    false,
    123,
    { dead: true },
    { isDead: true },
    { alive: false },
    { state: 'dead' },
    { hp: 0 },
    { hp: -1 },
    { health: 0 },
    { health: -10 },
    { hp: 100, health: 0 },
    { hp: 0, health: 100 }
  ]) {
    assert.equal(isEntityAlive(entity), false);
  }

  for (const entity of [
    {},
    { hp: 1 },
    { health: 1 },
    { state: 'idle', isDead: false },
    { hp: NaN, health: Infinity },
    { id: 'summary', dist: 2 }
  ]) {
    assert.equal(isEntityAlive(entity), true);
  }
});

test('snapshot and local targeting consistently exclude dead entities', () => {
  const deathFlags = [
    { state: 'dead' },
    { isDead: true },
    { dead: true },
    { alive: false },
    { hp: 0 },
    { health: 0 }
  ];

  const dead = deathFlags.map((flags, index) => ({
    id: `dead:${index}`,
    name: '小明',
    species: 'pig',
    dist: 1,
    ...flags
  }));

  const live = {
    id: 'live',
    name: '小明',
    species: 'pig',
    dist: 5,
    hp: 20,
    health: 20
  };

  const entries = [...dead, live];

  const context = {
    nearby: {
      mobs: entries,
      animals: entries,
      players: entries
    }
  };

  const snapshot = summarizeContext(context);

  for (const kind of ['mobs', 'animals', 'players']) {
    assert.deepEqual(
      snapshot.nearby[kind].map(entity => entity.id),
      ['live']
    );
  }

  assert.equal(actionFor('打怪', context).targetId, 'live');
  assert.equal(actionFor('打猪', context).targetId, 'live');
  assert.equal(actionFor('攻击小明', context).targetId, 'live');

  assert.deepEqual(parse('攻击小明', {
    nearby: { players: dead }
  }).plan, []);
});
