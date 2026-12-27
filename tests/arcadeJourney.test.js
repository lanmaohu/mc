import assert from 'node:assert/strict';
import test from 'node:test';
import {
  create, step, hit, act, targets, commonStage, disconnect, ground, blocked, STAGES
} from '../scripts/arcade/journey.js';

function setup(stage, roles = ['steve']) {
  const m = { players: roles.map((role, i) => ({ role, id: 'seat' + i, online: true, progress: { unlocked: stage } })) };
  const s = create(m);
  return { m, s, p: m.players[0], q: m.players[1] };
}

function battle(stage, roles) {
  const game = setup(stage, roles);
  step(game.m, 15000);
  return game;
}

function finish(m) {
  const s = m.journey;
  const p = m.players.find(p => p.online && p.hp > 0);
  s.boss.hp = 20;
  p.x = s.boss.x + 1;
  p.z = s.boss.z;
  assert.ok(hit(m, p, s.boss.id).ok);
  step(m, s.now + 50);
  assert.equal(s.phase, 'cleared');
}

test('per-stage preparation, exact 1.5s warnings, hard time limit, three lives and same-stage retry', () => {
  for (let n = 1; n <= 7; n++) {
    const { p, s, m } = setup(n);
    assert.ok(!hit(m, p, s.boss.id, 'bow').ok);
    assert.equal(step(m, 14950).phase, 'prepare');
    assert.equal(step(m, 15000).phase, 'fight');
    assert.equal(s.boss.hp, 300 + 100 * n);
    assert.equal(s.until, 375000);
    const timed = structuredClone(m);
    timed.journey.now = 374950;
    assert.equal(step(timed, 375000).reason, '本关超时');
    assert.equal(step(m, 22950).warnings.length, 0);
    assert.equal(step(m, 23000).warnings[0].kind, STAGES[n - 1].move);
    assert.equal(s.warnings[0].at, 24500);
    const replay = JSON.parse(JSON.stringify(m));
    step(m, 24500);
    step(replay, 24500);
    assert.deepEqual(m, replay);
    for (const remaining of [1, 0]) {
      p.hp = 0;
      step(m, s.now + 50);
      assert.equal(p.revives, remaining);
      step(m, s.now + 4950);
      assert.equal(p.hp, 0);
      step(m, s.now + 50);
      assert.equal(p.hp, 100);
    }
    p.hp = 0;
    step(m, s.now + 50);
    assert.equal(s.phase, 'failed');
    assert.equal(s.awards.length, 0);
    assert.ok(!act(m, p, { type: 'next' }).ok);
    assert.ok(act(m, p, { type: 'retry' }).ok);
    assert.deepEqual([m.journey.stage, p.revives, p.hp, p.blocks, p.progress.unlocked], [n, 2, 100, 12, n]);
    assert.equal(m.journey.until, s.now + 15000);
  }
});

test('rock and charge lock their impact area before evasion and allow a three second stun', () => {
  for (const n of [1, 2]) {
    const { m, p, s } = battle(n);
    step(m, 23000);
    if (n === 1) assert.equal(s.warnings.length, 3);
    else {
      assert.ok(blocked(m, 0, 12));
      assert.equal(s.warnings[0].collision, true);
    }
    const hp = p.hp;
    p.x += 8;
    step(m, 24500);
    assert.equal(p.hp, hp);
    assert.equal(s.boss.stunUntil, 27500);
    const x = s.boss.x;
    step(m, 27450);
    assert.equal(s.boss.x, x);
    step(m, 27500);
    assert.notEqual(s.boss.x, x);
  }
});

test('current pushes, 12s oxygen, refill and water relic, no mid-fight equip', () => {
  const { m, p, s } = battle(3);
  step(m, 23000);
  const z = p.z;
  step(m, 24500);
  assert.ok(p.z > z);
  s.boss.stunUntil = 35000;
  step(m, 27000);
  assert.equal(p.oxygen, 0);
  const hp = p.hp;
  step(m, 28000);
  assert.equal(p.hp, hp - 5);
  p.x = p.z = 0;
  step(m, 28050);
  assert.equal(p.oxygen, 12000);
  assert.ok(!act(m, p, { type: 'equip', target: 'gold' }).ok);
  const retry = setup(3);
  assert.ok(!act(retry.m, retry.p, { type: 'equip', target: 'water' }).ok);
  retry.p.progress = { unlocked: 4 };
  create(retry.m, { stage: 3 });
  assert.ok(act(retry.m, retry.p, { type: 'equip', target: 'water' }).ok);
  assert.equal(retry.p.oxygen, 16000);
});

test('the shadow identifies the real boss; fake hits retaliate without damaging allies or boss', () => {
  const { m, p, q, s } = battle(4, ['steve', 'wukong']);
  assert.equal(targets(m).length, 3);
  assert.deepEqual(targets(m).map(t => t.shadow), [true, false, false]);
  assert.ok(!hit(m, p, q.id).ok);
  assert.ok(hit(m, p, s.clones[0].id, 'bow').ok);
  assert.deepEqual([p.hp, q.hp, s.boss.hp], [90, 100, 1120]);
  assert.ok(!hit(m, p, s.boss.id, 'bow').ok);
  assert.ok(hit(m, q, s.boss.id, 'bow').ok);
  assert.ok(targets(m).every(t => t.hp === 1105));
});

test('fire relic mitigates lava only; stone platform dodges fire wave', () => {
  const { m, p, q } = setup(5, ['steve', 'shaseng']);
  p.progress = { unlocked: 6 };
  create(m, { stage: 5 });
  assert.ok(act(m, p, { type: 'equip', target: 'fire' }).ok);
  p.z = q.z = 3;
  step(m, 16000);
  assert.deepEqual([p.hp, q.hp], [97, 95]);
  p.z = q.z = 9;
  step(m, 23000);
  q.x = q.z = 6;
  const before = [p.hp, q.hp];
  step(m, 24500);
  assert.deepEqual([p.hp, q.hp], [before[0] - 20, before[1]]);
});

test('two swings cut a web or it clears on its own in exactly four seconds', () => {
  const { m, p, q, s } = battle(6, ['bajie', 'tangseng']);
  step(m, 24500);
  assert.equal(s.webs.length, 2);
  const web = s.webs[0];
  assert.ok(hit(m, p, web.id).ok);
  assert.equal(web.hp, 1);
  assert.ok(hit(m, q, web.id).ok);
  assert.equal(p.webUntil, 0);
  assert.equal(q.webUntil, 28500);
  step(m, 28450);
  assert.equal(s.webs.length, 1);
  step(m, 28500);
  assert.equal(q.webUntil, 0);
  assert.equal(s.webs.length, 0);
});

test('final boss safely switches from rocks to charges to fire with clones', () => {
  const { m, p, s } = battle(7);
  assert.equal(s.boss.move, 'rock');
  for (const [hp, move, phase] of [[666, 'charge', 2], [333, 'fire', 3]]) {
    s.boss.hp = hp;
    step(m, s.now + 50);
    assert.equal(s.boss.phase, phase);
    assert.equal(s.warnings[0].kind, 'transition');
    assert.ok(!hit(m, p, s.boss.id, 'bow').ok);
    const health = p.hp;
    step(m, s.now + 1550);
    assert.equal(p.hp, health);
    assert.equal(s.warnings[0].kind, move);
  }
  assert.equal(s.clones.length, 2);
});

test('all five skills: bridge, dash, shove, shield, healing; death clears buffs but preserves cooldown', () => {
  const { m, p, s } = battle(1, ['steve', 'wukong', 'bajie', 'shaseng']);
  const [, monkey, pig, monk] = m.players;
  const cast = (p, extra) => act(m, p, { type: 'skill', ...extra });
  assert.ok(!cast(p).ok);
  assert.ok(!ground(m, -10, 0));
  p.x = -9;
  p.z = 0;
  assert.ok(cast(p).ok);
  assert.equal(p.blocks, 6);
  assert.ok(ground(m, -10, 0));
  assert.equal(s.gaps.filter(g => g.bridged).length, 6);
  assert.ok(!cast(p).ok);
  assert.ok(cast(monkey, { x: 0, z: -1 }).ok);
  assert.equal(monkey.z, 1);
  assert.ok(!cast(pig).ok);
  pig.x = 0;
  pig.z = -4;
  assert.ok(cast(pig).ok);
  assert.equal(s.boss.z, -9);
  assert.ok(cast(monk).ok);
  monk.hp = 0;
  step(m, 15050);
  assert.equal(monk.shieldUntil, 0);
  assert.equal(monk.skillAt, 65000);
  const heal = battle(1, ['tangseng', 'steve']);
  heal.p.hp = 90;
  heal.q.hp = 10;
  assert.ok(act(heal.m, heal.p, { type: 'skill' }).ok);
  assert.deepEqual([heal.p.hp, heal.q.hp], [100, 40]);
});

test('four different progress records, guest replay, no skipped stages and no repeated award after reload', () => {
  const m = { players: [6, 4, 7, 5].map((unlocked, i) => ({ id: String(i), online: true, progress: { unlocked } })) };
  assert.equal(commonStage(m.players), 4);
  assert.throws(() => create(m, { stage: 5 }), RangeError);
  const s = create(m);
  assert.deepEqual([s.stage, s.boss.hp], [4, 1960]);
  step(m, 15000);
  finish(m);
  assert.deepEqual(s.awards.map(a => a.id), ['1']);
  assert.deepEqual(m.players.map(p => p.progress.unlocked), [6, 5, 7, 5]);
  const restored = JSON.parse(JSON.stringify(m));
  assert.ok(act(restored, restored.players[0], { type: 'retry' }).ok);
  step(restored, restored.journey.until);
  finish(restored);
  assert.equal(restored.journey.awards.length, 0);
  assert.equal(restored.players[1].progress.seals, 4);
  assert.ok(act(restored, restored.players[0], { type: 'next' }).ok);
  assert.equal(restored.journey.stage, 5);
});

test('only present players with uninterrupted participation advance; reconnect cannot leapfrog', () => {
  const { m, p, q, s } = battle(1, ['steve', 'bajie']);
  q.online = false;
  disconnect(m, q);
  step(m, 16000);
  q.online = true;
  finish(m);
  assert.deepEqual(s.awards.map(a => a.id), [p.id]);
  assert.ok(!act(m, p, { type: 'next' }).ok);
  assert.equal(q.progress.unlocked, 1);
  assert.deepEqual(p.progress.relics, ['gold']);
});

test('last hit with simultaneous death requires a remaining life, seventh clear grants skin once', () => {
  for (const lives of [0, 1]) {
    const { m, s, p } = battle(7);
    s.boss.hp = 20;
    s.boss.phase = 3;
    s.boss.attackAt = 15050;
    p.x = 1;
    p.z = -6;
    p.revives = lives;
    p.hp = 12;
    assert.ok(hit(m, p, s.boss.id).ok);
    step(m, 15050);
    assert.equal(s.phase, lives ? 'cleared' : 'failed');
    assert.equal(p.progress.skin, lives ? '取经归来' : '');
    assert.equal(p.progress.seals, lives ? 7 : 6);
    assert.equal(s.awards.length, lives);
  }
});
