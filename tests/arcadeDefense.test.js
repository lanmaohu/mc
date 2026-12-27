import assert from 'node:assert/strict';
import test from 'node:test';
import { create, step, act, hit, targets, wavePlan, blocked, disconnect } from '../scripts/arcade/defense.js';

function game(n = 1, seed = 1) {
  const m = { players: Array.from({ length: n }, (_, i) => ({ id: 'seat' + i, online: true })) };
  const s = create(m, { seed });
  return { m, s, p: m.players[0], q: m.players[1] };
}

function battle(n = 1, wave = 1) {
  const result = game(n);
  const { m, s } = result;
  const plan = wavePlan(wave, n);
  Object.assign(s, { wave, completed: wave - 1, remaining: plan.total, bossPending: !!plan.bossHp, entry: plan.entry });
  for (const p of m.players) p.completed = wave - 1;
  step(m, 60000);
  return result;
}

function near(p, a) {
  p.x = a.x;
  p.z = a.z;
}

function lastMob(s, x = 1, z = -2) {
  s.remaining = 0;
  s.enemies.length = 1;
  const e = s.enemies[0];
  Object.assign(e, { hp: 20, x, z, next: null });
  return e;
}

test('initial board, wave sizes, rotating roads, seeded replay, 2s batches and live cap including boss', () => {
  for (const n of [0, 9]) assert.throws(() => game(n), RangeError);
  const { m, s, p } = game(8);
  assert.deepEqual([s.core.hp, p.coins, p.hp, p.arrows, s.pads.length, s.slots.length], [300, 40, 100, 16, 16, 24]);
  assert.equal(new Set(m.players.map(q => q.x + ',' + q.z)).size, 8);
  assert.equal(new Set([1, 2, 3, 4].map(i => wavePlan(i, 8).entry.name)).size, 4);
  assert.equal(wavePlan(6, 1).kinds.length, 6);
  assert.equal(wavePlan(6, 1).hp, 60);
  assert.equal(wavePlan(6, 1).damage, 9);
  assert.equal(wavePlan(10, 8).bossHp, 1360);
  assert.equal(wavePlan(1000, 8).total, 60);
  assert.equal(step(m, 59950).enemies.length, 0);
  assert.equal(step(m, 60000).enemies.length, 4);
  assert.equal(step(m, 61950).enemies.length, 4);
  const replay = JSON.parse(JSON.stringify(m));
  step(replay, 62000);
  step(m, 62000);
  assert.equal(targets(m).length, 8);
  assert.deepEqual(JSON.parse(JSON.stringify(m)), replay);
  const full = battle(8, 30);
  // Keep a packed gate alive independently of core damage.
  full.s.core.hp = 100000;
  for (const p of full.m.players) Object.assign(p, { x: 10, z: 10 });
  let max = 0;
  for (let t = 60050; t <= 82000; t += 50) {
    const count = step(full.m, t).enemies.length;
    max = Math.max(max, count);
    assert.ok(count <= 32);
  }
  assert.equal(max, 32);
  assert.ok(full.s.enemies.some(e => e.kind === 'bull'));
  assert.ok(full.s.remaining > 0);
});

test('four sealed gates force a breach, no permanent stall, no building on reserved tiles', () => {
  const { m, s, p } = game(8);
  const wall = (x, z) => act(m, p, { type: 'wall', x, z });
  assert.equal(wall(0, 0).ok, false);
  assert.equal(wall(0, -4).ok, false);
  assert.equal(wall(0.1, -3).ok, false);
  for (const [x, z] of [[0, -6], [0, 6], [-6, 0], [6, 0]]) {
    p.x = x + 1;
    p.z = z + 1;
    assert.match(wall(x, z).message, /破墙/);
    assert.ok(blocked(m, x, z));
    assert.equal(wall(x, z).ok, false);
  }
  assert.equal(p.coins, 20);
  for (const player of m.players) near(player, { x: 9, z: 9 });
  step(m, 80000);
  assert.equal(blocked(m, 0, -6), false);
  assert.equal(s.core.hp, 0);
  assert.equal(s.reason, '核心失守');
  assert.equal(s.completed, 0);
});

test('one tower for two buyers, upgrade only after permanent departure, cap per builder and repair costs', () => {
  const { m, p, q, s } = game(2);
  const pad = s.pads[0];
  near(p, pad);
  near(q, pad);
  const actOn = (player, type, target = pad.id) => act(m, player, { type, target });
  assert.ok(actOn(p, 'tower').ok);
  assert.ok(!actOn(q, 'tower').ok);
  assert.equal(p.coins + q.coins, 50);
  p.online = false;
  assert.ok(!actOn(q, 'upgrade').ok);
  p.left = true;
  assert.ok(actOn(q, 'upgrade').ok);
  assert.deepEqual([pad.tower.damage, pad.tower.range, q.coins], [18, 11, 15]);
  q.coins = 150;
  for (const a of s.pads.slice(1, 4)) {
    near(q, a);
    assert.ok(actOn(q, 'tower', a.id).ok);
  }
  near(q, s.pads[4]);
  assert.ok(!actOn(q, 'tower', s.pads[4].id).ok);
  assert.ok(actOn(q, 'sword').ok && actOn(q, 'bow').ok);
  assert.ok(!actOn(q, 'sword').ok && !actOn(q, 'bow').ok);
  assert.deepEqual([q.coins, q.bow, q.sword], [25, 25, 30]);
  const w = s.walls[0];
  w.hp = 46;
  near(q, w);
  assert.ok(actOn(q, 'repair', w.id).ok);
  assert.deepEqual([q.coins, w.hp], [22, 80]);
  assert.ok(!actOn(q, 'repair', w.id).ok);
});

test('a spike hits three ground units once each, ignores flight, cools down and frees position after eight triggers', () => {
  const { m, s, p } = battle();
  const slot = s.slots[0];
  near(p, slot);
  assert.ok(act(m, p, { type: 'spikes', target: slot.id }).ok);
  assert.ok(!act(m, p, { type: 'frost', target: slot.id }).ok);
  s.enemies.at(-1).kind = 'flyer';
  s.remaining = 0;
  for (const e of s.enemies) {
    near(e, slot);
    e.hp = 300;
    e.attackAt = 90000;
  }
  step(m, 60050);
  assert.deepEqual(s.enemies.map(e => e.hp), [275, 275, 275, 300]);
  assert.equal(slot.trap.uses, 7);
  step(m, 60100);
  assert.equal(slot.trap.uses, 7);
  for (let i = 1; i <= 7; i++) {
    for (const e of s.enemies) near(e, slot);
    // Skip only the elapsed cooldown between independent trigger samples.
    s.now = slot.trap.readyAt - 50;
    step(m, s.now + 50);
  }
  assert.equal(slot.trap, null);
  assert.ok(act(m, p, { type: 'frost', target: slot.id }).ok);
  step(m, s.now + 50);
  assert.equal(s.enemies[0].pace, 0.6);
  assert.equal(s.enemies.at(-1).pace, 1);
  assert.equal(slot.trap.readyAt, s.now + 6000);
});

test('towers shoot nearest visible threat including flyers and award construction owner', () => {
  const { m, s, p, q } = battle(2);
  const pad = s.pads[0];
  near(p, pad);
  assert.ok(act(m, p, { type: 'tower' }).ok);
  const [flyer, other] = s.enemies;
  Object.assign(flyer, { x: 0, z: -3, kind: 'flyer', hp: 12, y: 3 });
  Object.assign(other, { x: 0, z: -5 });
  step(m, 60250);
  assert.equal(pad.tower.shot.target, flyer.id);
  assert.deepEqual([p.coins, q.coins, p.kills, other.hp], [15, 42, 1, 40]);
  assert.ok(!s.enemies.includes(flyer));
});

test('archer economy, range, shield direction, blocked line of sight and throttling', () => {
  const { m, s, p } = battle();
  const e = s.enemies[0];
  Object.assign(e, { kind: 'shield', x: -1, z: -9, dx: 0, dz: 1 });
  const copy = structuredClone(m);
  assert.ok(hit(copy, copy.players[0], e.id, 'bow').ok, 'diagonal sightline through gate');
  p.x = -1;
  assert.ok(!hit(m, p, e.id, 'bow').ok);
  assert.equal(p.arrows, 16);
  p.z = -7;
  assert.ok(hit(m, p, e.id, 'bow').ok);
  assert.ok(!hit(m, p, e.id, 'bow').ok);
  step(m, 60050);
  assert.equal(e.hp, 35);
  step(m, 61950);
  assert.equal(p.arrows, 15);
  step(m, 62000);
  assert.equal(p.arrows, 16);
  near(p, { x: e.x, z: e.z - 1 });
  e.dz = 1;
  e.dx = 0;
  assert.ok(hit(m, p, e.id, 'bow').ok);
  step(m, 62050);
  assert.equal(e.hp, 20);
});

test('team rescue at 3s, interruption on damage, expiration, next-wave recovery and shared core cap', () => {
  const { m, s, p, q } = battle(2);
  near(q, p);
  q.hp = 0;
  step(m, 60050);
  const rescue = () => act(m, p, { type: 'revive', target: q.id });
  assert.ok(rescue().ok);
  const mob = s.enemies[0];
  near(mob, p);
  mob.attackAt = 60100;
  step(m, 60100);
  assert.equal(p.rescue, null);
  near(mob, s.entry);
  assert.ok(rescue().ok);
  step(m, 63050);
  assert.equal(q.hp, 0);
  step(m, 63100);
  assert.equal(q.hp, 50);
  q.hp = 0;
  step(m, 63150);
  const e = lastMob(s);
  e.attackAt = 90000;
  step(m, 78150);
  assert.ok(!rescue().ok);
  near(p, e);
  assert.ok(hit(m, p, e.id).ok);
  step(m, 78200);
  assert.equal(s.phase, 'rest');
  assert.equal(q.hp, 0);
  s.core.hp = 200;
  for (let i = 0; i < 3; i++) assert.ok(act(m, p, { type: 'core' }).ok);
  assert.equal(s.core.hp, 260);
  assert.ok(!act(m, q, { type: 'core' }).ok);
  assert.ok(act(m, p, { type: 'start' }).ok);
  assert.equal(s.phase, 'rest');
  assert.ok(act(m, q, { type: 'start' }).ok);
  assert.equal(s.phase, 'wave');
  assert.equal(q.hp, 100);
});

test('solo self rescue is shared within waves 1-5, refreshed at 6 and does not protect the core', () => {
  const { m, s, p } = battle();
  p.hp = 0;
  step(m, 60050);
  assert.equal(p.reviveAt, 63050);
  step(m, 63000);
  assert.equal(p.hp, 0);
  step(m, 63050);
  assert.equal(p.hp, 50);
  s.wave = 5;
  p.hp = 0;
  step(m, 63100);
  assert.equal(s.reason, '全队倒地');
  const other = battle(1, 6);
  Object.assign(other.p, { selfGroup: 0, hp: 0 });
  step(other.m, 60050);
  assert.equal(other.p.reviveAt, 63050);
  other.s.core.hp = 0;
  step(other.m, 60100);
  assert.equal(other.s.reason, '核心失守');
});

test('fifth-wave charge and lethal blow are simultaneous, core loss takes precedence', () => {
  for (const hp of [35, 36]) {
    const { m, s, p, q } = battle(2, 5);
    const boss = lastMob(s, 0, -5);
    assert.equal(boss.maxHp, 540);
    boss.cast = { kind: 'charge', at: 60050, x: 0, z: -5, endX: 0, endZ: 2, width: 3 };
    s.core.hp = hp;
    Object.assign(p, { x: 0, z: -4 });
    assert.ok(hit(m, p, boss.id).ok);
    step(m, 60050);
    assert.equal(s.completed, hp === 35 ? 4 : 5);
    assert.equal(p.completed, s.completed);
    assert.equal(s.phase, hp === 35 ? 'ended' : 'rest');
    assert.deepEqual([p.hp, p.coins, q.coins], [65, 65, 65]);
    if (hp > 35) {
      for (const player of [p, q]) assert.ok(act(m, player, { type: 'stop' }).ok);
      assert.equal(s.reason, '全员收队');
    }
  }
});

test('boss windup, 2 wall limit, half-health slam and halved frost penalty', () => {
  const { m, p, s } = battle(1, 5);
  const boss = s.enemies[0], slot = s.slots[2];
  near(p, slot);
  near(boss, slot);
  s.remaining = 0;
  s.enemies.length = 1;
  assert.ok(act(m, p, { type: 'frost', target: slot.id }).ok);
  boss.chargeAt = 60050;
  s.walls.push({ hp: 80, x: 0, z: -6 });
  const count = s.walls.length;
  step(m, 60050);
  assert.equal(boss.pace, 0.8);
  assert.deepEqual([boss.cast.kind, boss.cast.at, boss.cast.width], ['charge', 62050, 3]);
  step(m, 62000);
  assert.equal(s.walls.length, count);
  step(m, 62050);
  assert.equal(s.walls.length, count - 2);
  assert.equal(s.core.hp, 300);
  boss.hp = boss.maxHp / 2;
  step(m, 63100);
  assert.equal(boss.cast.kind, 'slam');
  p.x += 4;
  const hp = p.hp;
  step(m, boss.cast.at);
  assert.equal(p.hp, hp);
});

test('disconnect forfeits missed wave and payouts without changing starting difficulty', () => {
  const { m, p, q, s } = battle(2);
  disconnect(m, q);
  q.online = false;
  const e = lastMob(s);
  near(p, e);
  assert.ok(hit(m, p, e.id).ok);
  step(m, 60050);
  assert.deepEqual([p.completed, q.completed, p.coins, q.coins], [1, 0, 45, 40]);
  q.online = true;
  assert.equal(s.count, 2);
  assert.equal(s.remaining, 14);
  assert.equal(step(m, 80000).phase, 'rest');
  assert.equal(step(m, 80050).phase, 'wave');
});

test('bomb timer, burrowing warning, witch healing and player aggro expiry', () => {
  for (const kind of ['bomber', 'digger']) {
    const { m, s, p } = battle();
    near(p, { x: 12, z: 12 });
    for (const [x,z] of [[0, -6], [0, 6], [6, 0], [-6, 0]]) s.walls.push({ x, z, hp: 80 });
    const e = lastMob(s, 0, -7);
    e.kind = kind;
    step(m, 60050);
    assert.equal(e.cast.kind, kind === 'digger' ? 'dig' : 'bomb');
    assert.equal(e.cast.at, 61550);
    step(m, 61500);
    assert.ok(blocked(m, 0, -6));
    assert.equal(e.z, -7);
    step(m, 61550);
    if (kind === 'bomber') {
      assert.ok(!blocked(m, 0, -6));
      assert.ok(!s.enemies.length);
      assert.equal(p.coins, 40);
    } else {
      assert.ok(blocked(m, 0, -6));
      assert.equal(e.z, -5);
    }
  }
  const { m, s, p } = battle();
  const [witch, e] = s.enemies;
  Object.assign(witch, { kind: 'witch', healAt: 60050 });
  e.hp = 20;
  step(m, 60050);
  assert.equal(e.hp, 30);
  assert.equal(witch.healAt, 65050);
  near(e, p);
  step(m, 60100);
  assert.equal(e.aggro.id, p.id);
  step(m, 65100);
  assert.equal(e.aggro, null);
  assert.ok(p.hp < 100);
});
