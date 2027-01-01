import test from 'node:test';
import assert from 'node:assert/strict';
import { examples, v2Examples } from '../scripts/worldWorkshop/draft.js';
import { parseLocal } from '../scripts/worldWorkshop/rules.js';
import { playPlan, presetCards, presets } from '../scripts/worldWorkshop/playOptions.js';

const jump = presetCards(0);
const heal = presetCards(1);
const night = presetCards(2);
const drop = parseLocal(v2Examples[1].text).cards;

test('each preset produces the advertised rules locally and independently', () => {
  assert.deepEqual(presets.map(item => item.name), ['跳跳石', '打怪回血', '雷夜守村']);
  assert.deepEqual(jump, [{
    format: 2, trigger: { kind: 'build', target: 'stone', count: 1 }, condition: 'any',
    effect: { kind: 'jump', percent: 50, duration: 6 },
  }]);
  assert.deepEqual(heal, [{
    format: 2, trigger: { kind: 'kill', target: 'any', count: 1 }, condition: 'any',
    effect: { kind: 'heal', amount: 10 },
  }]);
  assert.equal(presets[2].text, v2Examples[0].text);
  assert.deepEqual(night, [
    { format: 2, trigger: { kind: 'night' }, condition: 'any', effect: { kind: 'weather', phase: 'storm', duration: 20 } },
    { format: 2, trigger: { kind: 'night' }, condition: 'any', effect: { kind: 'spawn', mob: 'patrolZombie', amount: 3 } },
    ...heal,
  ]);
  const selected = presetCards(2);
  selected[1].effect.amount = 1;
  selected.pop();
  assert.deepEqual(presetCards(2), night);
  assert.deepEqual(presetCards(-1), []);
  assert.deepEqual(presetCards(presets.length), []);
});

test('personal play starts directly unless replacing a running game', () => {
  for (const mode of ['solo', 'freeplay', 'survival']) {
    for (const cards of [jump, heal]) {
      assert.deepEqual(playPlan(cards, { mode }), {
        allowed: cards, blocked: [], shared: false, issue: '', confirm: false, vote: false, night: false,
      });
      assert.equal(playPlan(cards, { mode, running: true }).confirm, true);
    }
  }
  const legacy = parseLocal(examples[0].text).cards;
  assert.equal(playPlan(legacy, { mode: 'solo' }).night, true);
});

test('each shared effect requires confirmation even in solo, with voting only in freeplay', () => {
  for (const cards of [[night[0]], [night[1]], night, drop]) {
    for (const mode of ['solo', 'freeplay']) {
      assert.deepEqual(playPlan(cards, { mode }), {
        allowed: cards, blocked: [], shared: true, issue: '', confirm: true,
        vote: mode === 'freeplay', night: cards !== drop,
      });
    }
  }
});

test('survival blocks the whole preset, allowing only explicit partial draft confirmation', () => {
  const mode = 'survival';
  for (const partial of [undefined, false, 'true']) {
    const plan = playPlan(night, { mode, partial, running: true });
    assert.match(plan.issue, /生存房.*天气.*怪物/);
    assert.equal(plan.confirm, false);
  }
  const plan = playPlan(night, { mode, partial: true });
  assert.deepEqual(plan, {
    allowed: heal, blocked: night.slice(0, 2), shared: false, issue: '', confirm: true, vote: false, night: false,
  });
  plan.allowed[0].effect.amount = 5;
  assert.deepEqual(night, presetCards(2));
  const blocked = playPlan(drop, { mode, partial: true });
  assert.match(blocked.issue, /掉落/);
  assert.equal(blocked.confirm, false);
  assert.match(playPlan(parseLocal('每击杀1只怪，回复15点生命。').cards, { mode }).issue, /最多回复 10 点/);
});

test('an active game or vote locks its owner and new shared starts, leaving other players free to play solo', () => {
  const mode = 'freeplay';
  for (const [key, reason] of [['proposal', /投票/], ['shared', /停止共享/]]) {
    for (const own of [true, false]) {
      const room = { [key]: { own } };
      const plan = playPlan(night, { mode, room });
      assert.match(plan.issue, reason);
      assert.equal(plan.confirm, false);
      const personal = playPlan(jump, { mode, room });
      if (own) assert.match(personal.issue, reason);
      else assert.equal(personal.issue, '');
    }
  }
});

test('no replacement or partial start with empty, invalid or duplicate rules or an unknown room mode', () => {
  for (const cards of [null, [], [{}, ...jump], [...jump, ...jump]]) {
    const plan = playPlan(cards, { mode: 'solo', partial: true, running: true });
    assert.ok(plan.issue);
    assert.deepEqual(plan.allowed, []);
    assert.equal(plan.confirm, false);
  }
  assert.match(playPlan(jump, { mode: 'connecting', partial: true }).issue, /房间模式/);
});
