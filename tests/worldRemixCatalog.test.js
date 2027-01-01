import test from 'node:test';
import assert from 'node:assert/strict';
import { featured, getPlayCards, playPlan, presetCards, presets } from '../scripts/worldWorkshop/playOptions.js';
import { checkCards, parseLocal, toRule } from '../scripts/worldWorkshop/rules.js';

test('RM-01 · featured choices are read-only, ordered and distinct from classics', () => {
  assert.ok(Object.isFrozen(featured));
  assert.deepEqual(featured.map(({ id, name, wish }) => [id, name, wish]), [
    ['jump', '超级跑酷', '我想跨过峡谷'],
    ['curse', '被诅咒的矿洞', '我想挖矿时来点刺激'],
    ['storm', '雷暴生存挑战', '我想挑战最危险的夜晚'],
    ['heal', '残血战神', '我想在危急时刻反击'],
    ['mine', '矿工的超能力', '我想在地下看清路'],
  ]);
  for (const item of featured) {
    assert.ok(Object.isFrozen(item));
    assert.match(item.summary, /^[^\r\n]+$/);
    assert.ok(item.text.trim());
  }
  assert.deepEqual(presets.map(item => item.id), ['classic-jump', 'classic-heal', 'classic-storm']);
  assert.equal(new Set([...featured, ...presets].map(item => item.id)).size, 8);
});

test('RM-02 · all eleven rules match the advertised triggers, conditions and effects', () => {
  const rule = (trigger, effect, condition = 'any') => ({ format: 2, trigger, condition, effect });
  const iron = { kind: 'mine', target: 'ironOre', count: 3 };
  const night = { kind: 'night' };
  const heal = rule({ kind: 'kill', target: 'any', count: 1 }, { kind: 'heal', amount: 10 });
  const expected = {
    jump: [
      rule({ kind: 'build', target: 'tree', count: 1 }, { kind: 'speed', percent: 40, duration: 6 }),
      rule({ kind: 'build', target: 'stone', count: 1 }, { kind: 'jump', percent: 50, duration: 6 }),
    ],
    curse: [
      rule(iron, { kind: 'drop', item: 'iron', amount: 1, chance: 100 }),
      rule(iron, { kind: 'spawn', mob: 'boneArcher', amount: 1 }),
      heal,
    ],
    storm: [
      rule(night, { kind: 'vision', duration: 20 }),
      rule(night, { kind: 'weather', phase: 'storm', duration: 20 }),
      rule(night, { kind: 'spawn', mob: 'patrolZombie', amount: 3 }),
    ],
    heal: [rule({ kind: 'hurt' }, { kind: 'speed', percent: 50, duration: 5 }, 'half'), heal],
    mine: [rule({ kind: 'mine', target: 'coalOre', count: 1 }, { kind: 'vision', duration: 20 })],
  };
  for (const { id, text } of featured) {
    const cards = getPlayCards(id);
    assert.deepEqual(parseLocal(text), { cards, issues: [] }, id);
    assert.deepEqual(checkCards(cards), cards, id);
    assert.deepEqual(cards.map(toRule), expected[id], id);
  }
});

test('RM-01/02 · classic indices still work and editing a copy never changes the catalog', () => {
  presets.forEach(({ id, text }, index) => {
    assert.deepEqual(getPlayCards(id), parseLocal(text).cards);
    assert.deepEqual(presetCards(index), getPlayCards(id));
  });
  for (const { id } of [...featured, ...presets]) {
    const cards = getPlayCards(id);
    const copy = getPlayCards(id);
    assert.notEqual(copy, cards);
    cards.forEach((card, i) => {
      assert.notEqual(copy[i], card);
      if (card.format !== 2) return;
      assert.notEqual(copy[i].trigger, card.trigger);
      assert.notEqual(copy[i].effect, card.effect);
    });
  }
  for (const id of [undefined, 0, 'unknown', '__proto__']) assert.deepEqual(getPlayCards(id), []);
});

test('RM-06 · all five choices use actual room restrictions, confirmations and votes', () => {
  for (const { id } of featured) {
    const cards = getPlayCards(id);
    const shared = id === 'curse' || id === 'storm';
    for (const mode of ['solo', 'freeplay', 'survival']) {
      const plan = playPlan(cards, { mode });
      if (mode === 'survival' && shared) {
        assert.match(plan.issue, id === 'curse' ? /生存房.*掉落.*怪物/ : /生存房.*天气.*怪物/);
        assert.deepEqual(plan.blocked.map(card => toRule(card).effect.kind),
          id === 'curse' ? ['drop', 'spawn'] : ['weather', 'spawn']);
        assert.equal(plan.confirm, false);
        assert.equal(plan.vote, false);
        const partial = playPlan(cards, { mode, partial: true });
        assert.equal(partial.issue, '');
        assert.equal(partial.confirm, true);
        assert.deepEqual(partial.allowed.map(card => toRule(card).effect.kind), [id === 'curse' ? 'heal' : 'vision']);
      } else {
        assert.deepEqual(plan, {
          allowed: cards, blocked: [], shared, issue: '', confirm: shared,
          vote: shared && mode === 'freeplay', night: id === 'storm',
        }, id + ' ' + mode);
      }
    }
  }
});
