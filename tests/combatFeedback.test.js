import assert from 'node:assert/strict';
import test from 'node:test';

import {
  potionDescription,
  teamDamageView,
  updateFeedback
} from '../scripts/combatFeedback.js';

test('hit rows use confirmed damage and the requested source names', () => {
  const hits = [
    ['melee', 8, '近战 −8'],
    ['arrow', 13, '箭矢 −13'],
    ['burn', 2, '点燃 −2'],
    ['harmPotion', 8, '瞬间伤害药水 −8'],
    ['poisonPotion', 8, '中毒药水 −8'],
    ['poison', 3, '中毒 −3'],
    ['counter', 5, '钻石胸甲反击 −5'],
    ['monster', 4, '怪物 −4'],
    ['tnt', 7, 'TNT −7']
  ];

  for (const [kind, amount, text] of hits) {
    const result = updateFeedback(null, { kind, amount }, 1000);
    assert.equal(result.rows[0].text, text);
    assert.equal(result.rows[0].expiresAt, 2500);
  }
});

test('invalid and zero damage does not create a row or a direction', () => {
  for (const hit of [null, { kind: 'arrow', amount: 0 },
    { kind: 'arrow', amount: -1 }, { kind: 'unknown', amount: 2 }]) {
    assert.deepEqual(updateFeedback(null, hit, 100), {
      rows: [],
      direction: null,
      directionUntil: 0
    });
  }
});

test('rows expire after 1.5 seconds and the two newest sources are retained', () => {
  let state = updateFeedback(null, { kind: 'melee', amount: 2 }, 1000);
  state = updateFeedback(state, { kind: 'arrow', amount: 3 }, 1100);
  assert.deepEqual(state.rows.map(({ text }) => text), ['箭矢 −3', '近战 −2']);

  state = updateFeedback(state, { kind: 'tnt', amount: 5 }, 1200);
  assert.deepEqual(state.rows.map(({ text }) => text), ['TNT −5', '箭矢 −3']);
  assert.equal(state.rows[0].expiresAt, 2700);

  state = updateFeedback(state, null, 2700);
  assert.deepEqual(state.rows, []);
});

test('poison impact and each later poison tick update one merged row', () => {
  let state = updateFeedback(null, { kind: 'poisonPotion', amount: 30 }, 1000);
  state = updateFeedback(state, { kind: 'poison', amount: 3 }, 1100);
  assert.equal(state.rows.length, 1);
  assert.equal(state.rows[0].text, '中毒 −3');
  assert.equal(state.rows[0].expiresAt, 2600);

  state = updateFeedback(state, { kind: 'poison', amount: 3 }, 2100);
  assert.equal(state.rows.length, 1);
  assert.equal(state.rows[0].text, '中毒 −3');
  assert.equal(state.rows[0].expiresAt, 3600);
});

test('burning ticks merge while direct hits remain bounded to two rows', () => {
  let state = updateFeedback(null, { kind: 'arrow', amount: 10 }, 1000);
  state = updateFeedback(state, { kind: 'burn', amount: 2 }, 1100);
  state = updateFeedback(state, { kind: 'burn', amount: 2 }, 1600);
  assert.deepEqual(state.rows.map(({ text }) => text), ['点燃 −2', '箭矢 −10']);
  assert.equal(state.rows[0].expiresAt, 3100);

  state = updateFeedback(state, { kind: 'melee', amount: 6 }, 1700);
  assert.deepEqual(state.rows.map(({ text }) => text), ['近战 −6', '点燃 −2']);
});

test('eligible player impacts set a direction for exactly 0.6 seconds', () => {
  const state = updateFeedback(null, {
    kind: 'melee',
    amount: 13,
    direction: 'left'
  }, 1000);
  assert.equal(state.direction, 'left');
  assert.equal(state.directionUntil, 1600);
  assert.deepEqual(
    updateFeedback(state, null, 1599).direction,
    'left'
  );
  assert.equal(updateFeedback(state, null, 1600).direction, null);
  assert.equal(updateFeedback(state, null, 1600).directionUntil, 0);
});

test('all direct player hit kinds support cardinal directions', () => {
  for (const kind of ['melee', 'arrow', 'harmPotion', 'poisonPotion']) {
    for (const direction of ['front', 'left', 'right', 'back']) {
      const result = updateFeedback(null, { kind, amount: 3, direction }, 50);
      assert.equal(result.direction, direction);
      assert.equal(result.directionUntil, 650);
    }
  }
});

test('damage over time, counters, and unknown directions never add a sweep', () => {
  for (const kind of ['burn', 'poison', 'counter', 'monster', 'tnt']) {
    const result = updateFeedback(null, {
      kind,
      amount: 3,
      direction: 'back'
    }, 1000);
    assert.equal(result.direction, null);
    assert.equal(result.directionUntil, 0);
  }

  const unknown = updateFeedback(null, {
    kind: 'arrow',
    amount: 3,
    direction: 'north'
  }, 1000);
  assert.equal(unknown.direction, null);
  assert.equal(unknown.directionUntil, 0);
});

test('ongoing damage leaves a recent direct-hit sweep to expire normally', () => {
  let state = updateFeedback(null, {
    kind: 'arrow',
    amount: 10,
    direction: 'right'
  }, 1000);
  state = updateFeedback(state, { kind: 'poison', amount: 3 }, 1100);
  assert.equal(state.direction, 'right');
  assert.equal(state.directionUntil, 1600);
});

test('single-player view is unavailable and never appears pressed', () => {
  assert.deepEqual(teamDamageView({
    online: false,
    ready: true,
    enabled: true,
    inArena: true,
    pending: false
  }), {
    label: '我可攻击队友',
    description: '仅限联机',
    disabled: true,
    pressed: false
  });
});

test('online ready view shows complete state guidance and TNT exception', () => {
  const off = teamDamageView({
    online: true,
    ready: true,
    enabled: false,
    inArena: false,
    pending: false
  });
  assert.equal(off.disabled, false);
  assert.equal(off.pressed, false);
  assert.match(off.description, /只限制我出手，别人仍能攻击我/);
  assert.match(off.description, /TNT 不受开关限制，会炸伤自己和队友/);

  const on = teamDamageView({
    online: true,
    ready: true,
    enabled: true,
    inArena: false,
    pending: false
  });
  assert.equal(on.disabled, false);
  assert.equal(on.pressed, true);
  assert.match(on.description, /击败队友可获得对方 10% 个人积分，向下取整/);
  assert.match(on.description, /97 分转 9 分，9 分转 0 分/);
  assert.match(on.description, /TNT 不受开关限制，会炸伤自己和队友/);
});

test('pending and unready views do not optimistically change confirmed state', () => {
  const pendingOn = teamDamageView({
    online: true,
    ready: true,
    enabled: true,
    inArena: false,
    pending: true
  });
  assert.equal(pendingOn.disabled, true);
  assert.equal(pendingOn.pressed, true);
  assert.match(pendingOn.description, /等待服务器确认/);

  const pendingOff = teamDamageView({
    online: true,
    ready: true,
    enabled: false,
    inArena: false,
    pending: true
  });
  assert.equal(pendingOff.disabled, true);
  assert.equal(pendingOff.pressed, false);

  const unready = teamDamageView({
    online: true,
    ready: false,
    enabled: true,
    inArena: false,
    pending: false
  });
  assert.equal(unready.disabled, true);
  assert.equal(unready.pressed, false);
  assert.match(unready.description, /等待服务器同步/);
});

test('arena view is locked open and restores decision to the server outside state', () => {
  const arena = teamDamageView({
    online: true,
    ready: true,
    enabled: true,
    inArena: true,
    pending: false
  });
  assert.equal(arena.disabled, true);
  assert.equal(arena.pressed, true);
  assert.match(arena.description, /^场内自动开启/);
  assert.match(arena.description, /97 分转 9 分，9 分转 0 分/);
  assert.match(arena.description, /TNT 不受开关限制/);

  const outside = teamDamageView({
    online: true,
    ready: true,
    enabled: false,
    inArena: false,
    pending: false
  });
  assert.equal(outside.disabled, false);
  assert.equal(outside.pressed, false);
  assert.match(outside.description, /只限制我出手，别人仍能攻击我/);
});

test('throwable potion details preserve original text and add PRD limits', () => {
  const harmOriginal = '放入快捷栏，按住瞄准，松手投掷，范围 2 格，立即扣除 50 点生命';
  const harm = potionDescription('harmPotion', harmOriginal);
  assert.ok(harm.startsWith(harmOriginal));
  assert.match(harm, /无视护甲与抗性/);
  assert.match(harm, /瞬间伤害 50 点/);
  assert.equal(potionDescription('harmPotion', harm), harm);

  const poisonOriginal = '放入快捷栏，按住瞄准，松手投掷，范围 2 格，先扣 30 点，随后每秒扣 3 点，持续 10 秒';
  const poison = potionDescription('poisonPotion', poisonOriginal);
  assert.ok(poison.startsWith(poisonOriginal));
  assert.match(poison, /无视护甲与抗性/);
  assert.match(poison, /先造成 30 点伤害/);
  assert.match(poison, /随后每秒 3 点/);
  assert.match(poison, /最多 10 秒/);
  assert.equal(potionDescription('poisonPotion', poison), poison);
});

test('potionDescription leaves every non-throwable description unchanged', () => {
  const original = '任意原始说明';
  assert.equal(potionDescription('healthPotion', original), original);
  assert.equal(potionDescription('arrow', original), original);
  assert.equal(potionDescription(null, original), original);
});
