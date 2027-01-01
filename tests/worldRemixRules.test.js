import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEdits, checkRows, freeChoices } from '../scripts/worldWorkshop/remixRules.js';
import { parseLocal, toRule } from '../scripts/worldWorkshop/rules.js';

const cave = '每挖3块天然铁矿，100%概率额外掉落1个铁矿。每挖3块天然铁矿，生成1只暗影骨弓手。每击败1只怪，回血10点。';
const rowsFor = text => parseLocal(text).cards.map((card, i) => ({ id: 'r' + (i + 1), card }));
const update = (id, patch) => ({ op: 'update', id, patch });
const remove = id => ({ op: 'remove', id });
const add = card => ({ op: 'add', card });
const coal = { trigger: { target: 'coalOre' } };
const three = update('r2', { effect: { amount: 3 } });
const night = rowsFor('入夜时夜视20秒')[0].card;
const weather = rowsFor('入夜时雷暴20秒')[0].card;

function rejected(result) {
  assert.deepEqual(Object.keys(result), ['issue']);
  assert.match(result.issue, /[\u4e00-\u9fff]/);
}

test('RM-03/04 · the six cave turns continue from the current preview and preserve unrelated fields', () => {
  const original = rowsFor(cave);
  let rows = original, nextId = 4;
  function choose(pattern, ids, context) {
    const option = freeChoices(rows, context).find(choice => pattern.test(choice.label));
    assert.ok(option, String(pattern));
    const result = applyEdits(rows, option.ops, nextId);
    assert.deepEqual(result.changedIds, ids);
    assert.equal(checkRows(result.rows), true);
    ({ rows, nextId } = result);
  }
  choose(/来 3 只/, ['r2']);
  const expected = structuredClone(original);
  expected[1].card.effect.amount = 3;
  assert.deepEqual(rows, expected);
  choose(/换成亡灵巡逻兵/, ['r2']);
  expected[1].card.effect.mob = 'patrolZombie';
  assert.deepEqual(rows, expected);
  choose(/铁矿换成煤矿/, ['r1', 'r2']);
  expected[0].card.trigger.target = expected[1].card.trigger.target = 'coalOre';
  expected[0].card.effect.item = 'coal';
  assert.deepEqual(rows, expected);

  const vision = { reason: 'vision' };
  const choices = freeChoices(rows, vision);
  assert.deepEqual(choices.map(c => c.label), ['每挖 3 块天然煤矿，夜视 20 秒', '入夜时，夜视 20 秒']);
  assert.deepEqual(toRule(choices[1].ops[0].card), toRule(night));
  assert.deepEqual(rows, expected);
  choose(/天然煤矿/, ['r4'], vision);
  expected.push({ id: 'r4', card: { format: 2, trigger: { kind: 'mine', target: 'coalOre', count: 3 },
    condition: 'any', effect: { kind: 'vision', duration: 20 } } });
  assert.deepEqual(rows, expected);
  choose(/去掉回血/, ['r3']);
  expected.splice(2, 1);
  assert.deepEqual(rows, expected);
  assert.equal(nextId, 5);
  assert.deepEqual(original, rowsFor(cave));
});

test('RM-03 · explicit targets stay local, implicit ore drops follow the ore in both directions', () => {
  const rows = rowsFor(cave);
  const scoped = freeChoices(rows, { reason: 'target', targetId: 'r1' });
  assert.ok(scoped.every(c => c.ops.every(op => op.id === 'r1')));
  const swap = scoped.find(c => c.label.includes('煤矿'));
  const result = applyEdits(rows, swap.ops);
  assert.deepEqual(result.changedIds, ['r1']);
  assert.deepEqual(result.rows.slice(1), rows.slice(1));
  assert.equal(result.rows[0].card.effect.item, 'coal');
  const back = applyEdits(result.rows, [update('r1', { trigger: { target: 'ironOre' } })]);
  assert.deepEqual(back.rows, rows);
  assert.deepEqual(applyEdits(rows, [update('r1', { ...coal, effect: { item: 'coal' } })]), result);
  assert.deepEqual(applyEdits(rows, [update('r2', coal)]).rows[0], rows[0]);
  for (const item of ['iron', 'diamond', null, undefined])
    rejected(applyEdits(rows, [three, update('r1', { ...coal, effect: { item } })]));
  assert.deepEqual(rows, rowsFor(cave));
});

test('RM-03 · clarification offers concrete, applicable edits only for the selected target', () => {
  const rows = rowsFor(cave);
  const difficulty = freeChoices(rows, { reason: 'difficulty' });
  assert.deepEqual(difficulty.map(c => c.ops), [[three], [update('r2', { trigger: { count: 2 } })]]);
  assert.deepEqual(freeChoices(rows, { reason: 'amount' }).map(c => c.ops), [[three]]);
  assert.deepEqual(freeChoices(rows, { reason: 'amount', targetId: 'r1' }), []);
  assert.deepEqual(freeChoices(rows, { reason: 'vision', targetId: 'r99' }), []);
  assert.deepEqual(freeChoices(rows, { reason: 'start' }), []);
  const harder = applyEdits(rows, [three]).rows;
  assert.deepEqual(freeChoices(harder, { reason: 'amount' }), []);
  const half = applyEdits(harder, [update('r2', { condition: 'half', trigger: { count: 4 } })]).rows;
  const [choice] = freeChoices(half, { reason: 'vision', targetId: 'r2' });
  assert.equal(choice.ops[0].card.condition, 'half');
  assert.deepEqual(choice.ops[0].card.trigger, half[1].card.trigger);
  assert.match(choice.label, /4 块天然铁矿.*一半.*20 秒/);
  const miner = rowsFor('每挖1块天然煤矿，夜视20秒。入夜时夜视20秒。');
  const vision = freeChoices(miner, { reason: 'vision' });
  assert.deepEqual(vision.map(c => c.ops[0].card.trigger.kind), ['mine', 'night']);
  assert.ok(vision.every(c => !applyEdits(miner, c.ops).issue));
});

test('RM-03 · vision choices keep the requested duration even when a trigger is unavailable', () => {
  const rows = rowsFor(cave);
  for (const duration of [1, 15, 30]) {
    const choices = freeChoices(rows, { reason: 'vision', duration });
    assert.deepEqual(choices.map(c => c.label), [
      '每挖 3 块天然铁矿，夜视 ' + duration + ' 秒', '入夜时，夜视 ' + duration + ' 秒',
    ]);
    for (const { ops } of choices)
      assert.deepEqual(applyEdits(rows, ops).rows.at(-1).card.effect, { kind: 'vision', duration });
  }
  const timed = rowsFor('每10秒加速20%持续4秒。入夜时夜视15秒。');
  assert.deepEqual(freeChoices(timed, { reason: 'vision', duration: 15, targetId: 'r1' }), []);
});

test('RM-03 · ambiguous spawn amounts offer only matching rows and preserve their original numbers', () => {
  const rows = rowsFor(cave + '入夜时生成3只亡灵巡逻兵。');
  const context = { reason: 'target', amount: 2 };
  const choices = freeChoices(rows, context);
  assert.deepEqual(choices.map(c => c.label), ['第 2 条：每次来 2 只暗影骨弓手', '第 4 条：每次来 2 只亡灵巡逻兵']);
  assert.deepEqual(choices.map(c => c.ops), ['r2', 'r4'].map(id => [update(id, { effect: { amount: 2 } })]));
  assert.deepEqual(freeChoices(rows, { ...context, targetId: 'r2' }), [choices[0]]);
  assert.deepEqual(freeChoices(rows, { ...context, targetId: 'r1' }), []);
  assert.deepEqual(freeChoices(rows, { ...context, amount: 1 }).map(c => c.ops), [[update('r4', { effect: { amount: 1 } })]]);
  assert.deepEqual(freeChoices(rows, { ...context, amount: 3 }).map(c => c.ops), [[three]]);
});

test('RM-03 · known mobs and vision triggers constrain every free option', () => {
  const rows = rowsFor(cave + '入夜时生成3只暗影骨弓手。');
  for (const mob of ['patrolZombie', 'ironWarden', 'boneArcher']) {
    const choices = freeChoices(rows, { reason: 'target', mob });
    assert.deepEqual(choices.map(c => c.ops), mob === 'boneArcher' ? [] :
      ['r2', 'r4'].map(id => [update(id, { effect: { mob } })]));
  }
  for (const trigger of [{ kind: 'mine', target: 'coalOre', count: 3 }, { kind: 'every', interval: 5 }]) {
    const choices = freeChoices(rows, { reason: 'vision', trigger });
    assert.ok(choices.length);
    for (const { ops } of choices) assert.deepEqual(applyEdits(rows, ops).rows.at(-1).card.trigger, trigger);
  }
});

test('RM-05 · clarification values are strict integers scoped to their reason and plain fields', () => {
  const rows = rowsFor(cave);
  for (const context of [
    { duration: 15 }, { amount: 2 }, { reason: 'target', duration: 15 }, { reason: 'vision', amount: 2 },
    { reason: 'amount', amount: 2 }, { reason: 'target', amount: 2, duration: 15 },
    { reason: 'vision', duration: 15, extra: true },
    { reason: 'target', mob: 'constructor' }, { reason: 'target', mob: 'ironWarden', amount: 2 },
    { reason: 'amount', mob: 'patrolZombie' }, { reason: 'target', trigger: { kind: 'night' } },
    { reason: 'vision', trigger: { kind: 'night' }, duration: 15 },
    ...[{ kind: 'night', effect: {} }, { kind: 'drink', count: 1 }, { kind: 'every', interval: 6 },
      { get kind() { throw Error('read'); } }, Object.defineProperty({}, 'kind', { value: 'night' })]
      .map(trigger => ({ reason: 'vision', trigger })),
    { reason: 'target', get amount() { throw Error('read'); } },
    Object.defineProperty({ reason: 'vision' }, 'duration', { value: 15 }),
    ...[0, 31, 1.5, '15', NaN, Infinity, null, undefined].map(duration => ({ reason: 'vision', duration })),
    ...[0, 4, 1.5, '2', NaN, Infinity, null, undefined].map(amount => ({ reason: 'target', amount })),
  ]) assert.deepEqual(freeChoices(rows, context), []);
});

test('RM-04/05 · five rows can be updated, removed or exchanged without recycling identifiers', () => {
  const full = applyEdits(rowsFor(cave), [add(night), add(weather)]).rows;
  assert.equal(full.length, 5);
  assert.deepEqual(applyEdits(full, [three]).changedIds, ['r2']);
  rejected(applyEdits(full, [add({ ...night, duration: 25 })]));
  assert.deepEqual(freeChoices(full, { reason: 'vision' }), []);
  assert.ok(freeChoices(full).every(c => c.ops.every(op => op.op !== 'add')));
  const less = applyEdits(full, [remove('r5')]);
  assert.equal(less.rows.length, 4);
  assert.equal(less.nextId, 6);
  const again = applyEdits(less.rows, [add(weather)], less.nextId);
  assert.deepEqual(again.changedIds, ['r6']);
  assert.equal(again.nextId, 7);
  const swap = applyEdits(full, [add({ ...night, duration: 25 }), remove('r4')], 12);
  assert.deepEqual(swap.rows.map(r => r.id), ['r1', 'r2', 'r3', 'r5', 'r12']);
  assert.equal(swap.nextId, 13);
  rejected(applyEdits([full[0]], [remove('r1')]));
  for (const n of [0, -1, 1.5, '7', NaN, Number.MAX_SAFE_INTEGER])
    rejected(applyEdits(less.rows, [add(weather)], n));
});

test('RM-04 · V1 and V2 cards share patch semantics and never alias the source or the proposal', () => {
  const rows = rowsFor('每10秒加速20%持续4秒。入夜时夜视20秒。');
  rows[1].card = toRule(rows[1].card);
  const ops = [update('r1', { condition: 'half', trigger: { interval: 15 }, effect: { percent: 35 } }), add(weather)];
  const result = applyEdits(rows, ops);
  assert.deepEqual(result.rows[0].card, { ...rows[0].card, interval: 15, percent: 35, half: true });
  assert.deepEqual(result.rows[1], rows[1]);
  result.rows[1].card.effect.duration = 1;
  result.rows[2].card.effect.duration = 10;
  assert.equal(rows[1].card.effect.duration, 20);
  assert.equal(weather.effect.duration, 20);
  rejected(applyEdits(rows, [add(night)]));
  rejected(applyEdits(rows, [update('r1', { effect: { duration: 10 } })]));
  rejected(applyEdits(rows, [update('r2', { effect: { kind: 'spawn', amount: 2 } })]));
});

test('RM-05 · invalid, repeated or ineffective operations reject the entire batch', () => {
  const rows = rowsFor(cave);
  for (const ops of [
    [], [null], [three, remove('r9')], [remove('r1'), remove('r1')], [three, remove('r2')],
    [add(night), update('r4', { condition: 'half' })], [three, add(rows[0].card)],
    [add(weather), add({ ...weather, trigger: { kind: 'dawn' } })],
    [update('r2', { effect: { amount: 1 } })], [remove('r3'), add(rows[2].card)],
    [three, update('r1', { trigger: { target: 'diamondOre' } })],
    [three, update('r1', { effect: { chance: 55 } })], [three, update('r3', { effect: { amount: 11 } })],
    [three, update('r1', { trigger: { count: 51 } })], [three, update('r3', { condition: 'always' })],
    ...[10, 0, 1.5, '3', Infinity, NaN].map(amount => [remove('r3'), update('r2', { effect: { amount } })]),
  ]) rejected(applyEdits(rows, ops));
  assert.deepEqual(rows, rowsFor(cave));
});

test('RM-05 · identifiers and data shapes exclude selection, hidden fields, accessors and executable content', () => {
  const rows = rowsFor(cave);
  const getter = (obj, key) => Object.defineProperty(obj, key, { enumerable: true, get() { throw Error('read'); } });
  const hidden = Object.defineProperty({ ...night }, 'duration', { enumerable: false });
  rejected(applyEdits(rows, [add(hidden)]));
  for (const invalid of [
    null, [], new Array(1), getter([...rows], 0), Object.assign([...rows], { extra: 1 }),
    [...rows, rows[0]], [{ ...rows[0], selected: true }], [getter({ ...rows[0] }, 'card')], [{ id: 'r1', card: hidden }],
    [{ id: 'r1', card: { ...night, code: 'run()' } }], [{ id: 'r1', card: getter({ ...night }, 'when') }],
    ...['', 'r0', 'r01', 'r-1', 'r1\n', 'r1.x', 'constructor', 'r99999999999999999', 1].map(id => [{ id, card: night }]),
  ]) {
    assert.equal(checkRows(invalid), false);
    rejected(applyEdits(invalid, [three]));
    assert.deepEqual(freeChoices(invalid), []);
  }
  for (const ops of [
    getter([three], 0), [getter({ ...three }, 'op')], [getter({ ...three }, 'id')], [Object.create(three)],
    [{ ...add(night), id: 'r8' }], [{ ...add(night), nextId: 77 }], [{ op: 'start' }],
    [{ ...three, path: 'r1.effect' }], [Object.defineProperty({ ...three }, 'hidden', { value: 1 })],
    [{ ...three, [Symbol()]: 1 }], [update('r2', getter({}, 'effect'))],
    ...[{}, { effect: {} }, { trigger: null }, { id: 'r3' }, { selected: true }, { format: 2 },
      { effect: { mob: 'https://example.com' } }, { effect: { amount: 2, code: 'start()' } },
      { effect: getter({}, 'amount') }, { effect: JSON.parse('{"amount":2,"__proto__":{"start":1}}') },
      { 'effect.amount': 2 }, { trigger: { target: 'constructor' } },
    ].map(patch => [update('r2', patch)]),
  ]) rejected(applyEdits(rows, ops));
});

test('RM-03/05 · every offered free edit is valid against the current version', () => {
  for (const text of [cave, '每击败1只怪，回血10点。', '每5秒夜视4秒。', '每挖1块天然煤矿，夜视20秒。',
    '每放1块原木，加速40%持续6秒。每放1块石头，跳高50%持续6秒。',
    '入夜时夜视20秒。入夜时雷暴20秒。入夜时生成3只亡灵巡逻兵。',
    '每60秒雷暴15秒。每35秒生成2只亡灵巡逻兵。每挖3块天然煤矿，生成1只暗影骨弓手。']) {
    const rows = rowsFor(text);
    assert.ok(freeChoices(rows).length, text);
    for (const reason of [undefined, 'vision', 'target', 'difficulty', 'amount']) {
      for (const { label, ops } of freeChoices(rows, { reason })) {
        assert.ok(label);
        assert.equal(checkRows(applyEdits(rows, ops).rows), true, label);
      }
    }
  }
});
