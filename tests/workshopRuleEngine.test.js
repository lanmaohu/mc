import test from 'node:test';
import assert from 'node:assert/strict';
import { action, advance, createGame, ownData, readInput, verdict } from '../scripts/server/arcadeGame.js';
import { BASES, safeSpawn } from '../scripts/sky/board.js';
import { damage } from '../scripts/sky/powers.js';
import { kit } from '../scripts/sky/economy.js';
import { settle } from '../scripts/sky/round.js';
import { DEFAULT_RULES } from '../scripts/sky/workshopRules.js';
import { validRuleState } from '../scripts/sky/ruleEngine.js';

const timer = (effect, values = {}) => ({
  id: effect, event: 'timer', every: 30, target: 'all', condition: 'any', effect, ...values,
});
const on = (event, effect, values = {}) => ({
  id: event + effect, event, target: 'self', condition: 'any', effect, ...values,
});
const giant = timer('giant', { target: 'random', seconds: 10 });
const bolt = timer('lightning', { target: 'random', amount: 20 });
const veil = on('kill', 'veil', { seconds: 10 });
const jump = on('respawn', 'double', { seconds: 10 });
const copy = m => JSON.parse(JSON.stringify(m));

function start(cards, { size = 1, solo = false, seed = 77, format = 2 } = {}) {
  const people = Array.from({ length: solo ? 1 : size * 2 }, (_, i) =>
    ({ id: 'p' + i, team: i % 2 ? 'blue' : 'red', role: 'tangseng' }));
  const m = createGame({
    mode: 'bed', id: 'game', variant: 'magic', size, seed,
    ...(solo ? {practice: 'solo', difficulty: 'normal'} : {}),
    workshop: {format, id: 'test', version: solo ? 0 : 1, author: '作者', creator: 'p0',
      name: '规则测试', rules: {...DEFAULT_RULES}, cards},
  }, people);
  return Object.assign(m, {stage: 'play', countdown: 0});
}

function at(m, time, inputs = new Map()) {
  m.time = time - 50;
  return advance(m, inputs);
}

const request = (m, p, args) => action(m, p, { ...args, seq: p.seq + 1 });
const close = (a,b) => assert.ok(Math.abs(a - b) < 1e-8, a + ' vs ' + b);

test('V2-01/05 · only format 2 accepts cards, frozen cards never share an editable draft', () => {
  const draft = copy(giant);
  const m = start([draft]);
  draft.seconds = 15;
  assert.equal(m.workshop.cards[0].seconds, 10);
  assert.ok(Object.isFrozen(m.workshop.cards[0]));
  for (const invalid of [[], null, [{ ...giant, every: 10 }], [giant, giant]]) {
    assert.throws(() => start(invalid), RangeError);
  }
  assert.throws(() => start([giant], {format: 1}), RangeError);
  const legacy = start([], {format: 1});
  at(legacy, 30000);
  assert.equal(legacy.ruleState, undefined);
  assert.ok(validRuleState(legacy));
  assert.deepEqual(m.cache, legacy.cache);
  assert.ok(validRuleState(m));
  const fresh = start(m.workshop.cards);
  at(m, 30000);
  assert.deepEqual(fresh.ruleState.ticks, [0]);
  assert.deepEqual(fresh.players.map(p => p.maxHp), [100, 100]);
});

for (const solo of [false, true]) {
  test('V2-05 · deterministic 29.95/30/40/60s boundaries, pause and resume ' + (solo ? 'bot' : 'PvP'), () => {
    const m = start([giant], {solo});
    const inputs = new Map();
    m.stage = 'countdown';
    advance(m, inputs);
    assert.equal(m.time, 0);
    m.stage = 'play';
    at(m, 29950, inputs);
    assert.deepEqual(m.ruleState.ticks, [0]);
    m.paused = true;
    advance(m, inputs);
    assert.equal(m.time, 29950);
    m.paused = false;
    advance(m, inputs);
    assert.deepEqual(m.ruleState.ticks, [1]);
    assert.equal(m.players.filter(p => p.maxHp === 200).length, 1);
    assert.equal(m.players.find(p => p.giantUntil).giantUntil, 40000);
    assert.deepEqual(m.ruleState.log, solo ? [{at: 30000, text: '巨人 · 已触发'}] : []);
    const twin = copy(m);
    assert.ok(validRuleState(twin));
    for (const game of [m, twin]) {
      at(game, 39950);
      assert.equal(game.players.filter(p => p.maxHp === 200).length, 1);
      advance(game, new Map());
      assert.equal(game.players.filter(p => p.maxHp === 200).length, 0);
      at(game, 60000);
      assert.deepEqual(game.ruleState.ticks, [2]);
      assert.equal(game.players.filter(p => p.maxHp === 200).length, 1);
    }
    assert.deepEqual(twin.players.map(p => p.giantUntil), m.players.map(p => p.giantUntil));
    assert.ok(validRuleState(m));
  });
}

test('V2-05 · seed and stable id select all seats, no effect on the chest deck or other cards', () => {
  const seen = new Set();
  for (let seed = 1; seed <= 20; seed++) {
    const m = start([giant], {seed, size: 2});
    const twin = start([bolt, giant], {seed, size: 2});
    at(m, 30000);
    at(twin, 30000);
    const id = m.players.find(p => p.giantUntil).id;
    assert.equal(twin.players.find(p => p.giantUntil).id, id);
    assert.deepEqual(twin.cache, m.cache);
    seen.add(id);
  }
  assert.equal(seen.size, 4);
});

test('V2-05/06 · skip empty rounds, do not retrigger at one timestamp, keep only five private judgements', () => {
  const m = start([timer('heal', {target:'random', condition:'hp25', amount:10})], {solo:true});
  at(m, 30000);
  assert.deepEqual(m.ruleState.log, [{at:30000, text:'回血 · 无人符合，已跳过'}]);
  const p = m.players[0];
  p.hp = 10;
  settle(m, safeSpawn, kit);
  assert.equal(p.hp, 10);
  at(m, 60000);
  assert.equal(p.hp, 20);
  settle(m, safeSpawn, kit);
  assert.equal(p.hp, 20);
  for (let t = 90000; t <= 210000; t += 30000) at(m, t);
  assert.deepEqual(m.ruleState.log.map(row => row.at), [210000,180000,150000,120000,90000]);
  assert.ok(validRuleState(m));
});

test('V2-06 · rewards follow the confirmed kill and the actual respawn, never logging in or quitting', () => {
  const m = start([veil, jump, on('kill','heal',{target:'team',amount:15})], {size:2});
  const [red, blue, ally, other] = m.players;
  red.hp = ally.hp = other.hp = 60;
  damage(m, red, blue, 100);
  at(m, 50);
  assert.equal(red.kills, 1);
  assert.equal(red.veilUntil, 10050);
  assert.equal(ally.veilUntil, 0);
  assert.deepEqual(m.players.map(p => p.hp), [75,0,75,60]);
  assert.deepEqual(m.ruleState.ticks, [1,0,1]);
  assert.equal(blue.respawnAt, 5050);
  at(m, 5000);
  assert.equal(blue.doubleUntil, 0);
  m.teams.blue.bed = false;
  at(m, 5050);
  assert.equal(blue.doubleUntil, 15050);
  assert.equal(blue.protectedUntil, 7050);
  ally.online = false;
  advance(m, new Map());
  ally.online = true;
  advance(m, new Map());
  verdict(m, ally);
  assert.deepEqual(m.ruleState.ticks, [1,1,1]);
  assert.ok(validRuleState(m));
});

test('V2-06 · simultaneous kills settle both deaths before grants and only surviving teammates receive boosts', () => {
  const m = start([veil, on('kill','speed',{target:'team',amount:20,seconds:8})], {size:2});
  const [red, blue, ally, other] = m.players;
  damage(m, red, blue, 100);
  damage(m, blue, red, 100);
  advance(m, new Map());
  assert.deepEqual(m.players.map(p => p.kills), [1,1,0,0]);
  assert.deepEqual(m.players.map(p => p.speedPct), [0,0,20,20]);
  assert.ok(m.players.every(p => !p.veilUntil));
  assert.equal(ally.speedUntil, other.speedUntil);
  assert.deepEqual(m.ruleState.ticks, [2,2]);
  assert.ok(validRuleState(m));
});

test('V2-06 · suicide and lethal tower fire never grant a recent attacker a kill effect', () => {
  const m = start([veil]);
  const [red, blue] = m.players;
  damage(m, red, blue, 90);
  damage(m, blue, blue, 10, 'tnt');
  advance(m, new Map());
  assert.equal(red.kills, 0);
  at(m, 5050);
  Object.assign(red, BASES.red.shop);
  red.bag.diamond = 10;
  assert.ok(request(m, red, {type:'bastion',item:'north'}).ok);
  Object.assign(blue, {x:-20,y:.5,z:-5, protectedUntil:0});
  damage(m, red, blue, 95);
  for (let i = 0; i < 45 && blue.hp; i++) advance(m, new Map());
  assert.equal(blue.deaths, 2);
  assert.equal(red.veilUntil, 0);
  assert.deepEqual(m.ruleState.ticks, [0]);
});

test('V2-06 · digging tags breaker, team and losing side once, automatic bed expiry tags nobody', () => {
  const cards = [
    on('break', 'speed', {target:'lost',condition:'bedless',amount:20,seconds:15}),
    on('break', 'giant', {seconds:8}),
    on('break', 'double', {target:'team',condition:'bed',seconds:10}),
  ];
  const m = start(cards, {size:2});
  const blue = m.players[1];
  Object.assign(blue, {x:-21,z:0});
  const dig = readInput({dig:true,yaw:Math.PI/2,pitch:-Math.atan2(1.05,2)});
  const inputs = new Map([[blue.id,dig]]);
  for (let i = 0; i < 52; i++) advance(m, inputs);
  assert.equal(blue.beds, 1);
  assert.deepEqual(m.ruleState.ticks, [1,1,1]);
  assert.deepEqual(m.players.map(p => p.maxHp), [100,200,100,100]);
  assert.deepEqual(m.players.map(p => p.speedPct), [20,0,20,0]);
  assert.deepEqual(m.players.map(p => p.doubleUntil), [0,12550,0,12550]);
  at(m, 600000);
  assert.ok(!m.teams.red.bed && !m.teams.blue.bed);
  assert.deepEqual(m.ruleState.ticks, [1,1,1]);
  assert.ok(validRuleState(m));
});

test('V2-07 · giant scales current/max HP, heals over 100, never stacks, rounds up and expires before judgement', () => {
  const m = start([{...giant,target:'all'}, on('kill', 'giant', {seconds:15})]);
  const [p, q] = m.players;
  p.hp = 60;
  at(m, 30000);
  assert.equal(p.hp, 120);
  assert.equal(p.maxHp, 200);
  damage(m, q, p, 31);
  assert.equal(p.hp, 89);
  at(m, 40000);
  assert.equal(p.hp, 45);
  assert.equal(p.maxHp, 100);
  p.hp = 60;
  at(m, 60000);
  assert.ok(request(m, p, {type:'skill'}).ok);
  assert.equal(p.hp, 150);
  p.bag.heal = 1;
  assert.ok(request(m, p, {type:'use',item:'heal'}).ok);
  at(m, 63000);
  assert.equal(p.hp, 180);
  m.teams.red.upgrades.aura = true;
  p.auraMs = 950;
  advance(m, new Map());
  assert.equal(p.hp, 182);
  damage(m, p, q, 200);
  at(m, 65000);
  assert.equal(q.maxHp, 100);
  assert.equal(q.giantUntil, 0);
  assert.equal(p.hp, 182);
  assert.equal(p.giantUntil, 80000);
  at(m, 70000);
  assert.equal(p.maxHp, 200);
  at(m, 80000);
  assert.equal(p.maxHp, 100);
  const duel = start([on('kill','giant',{seconds:15})], {size:2});
  const [a, b, c, d] = duel.players;
  at(duel, 889950);
  a.hp = 60;
  damage(duel, a, d, 100);
  c.hp = 0; // Both teams have a single survivor when time runs out.
  at(duel, 890000);
  assert.equal(a.hp, 120);
  assert.equal(b.hp, 100);
  assert.equal(at(duel, 900000).winner, 'blue');
  assert.equal(a.hp, 60);
  assert.ok(validRuleState(duel));
});

test('V2-06/07 · inclusive HP threshold, maximum heal, merge after giant, no order effect', () => {
  const cards = [
    timer('heal',{condition:'hp50',amount:15}), timer('heal',{condition:'bed',id:'small',amount:10}),
    timer('giant',{condition:'hp50',seconds:10}), timer('speed',{condition:'hp50',seconds:8,amount:25}),
  ];
  for (const ordered of [cards,[...cards].reverse()]) {
    const m = start(ordered);
    const [p, q] = m.players;
    p.hp = 50;
    q.hp = 51;
    at(m, 30000);
    assert.deepEqual([p.maxHp,p.hp,p.speedPct], [200,115,25]);
    assert.deepEqual([q.maxHp,q.hp,q.speedPct], [100,61,0]);
    assert.ok(validRuleState(m));
  }
  const boosted = start([
    timer('giant', {every:20,seconds:14}), timer('heal',{condition:'hp50',amount:15}),
  ]);
  boosted.players[0].hp = 50;
  boosted.players[1].hp = 51;
  at(boosted, 20000);
  at(boosted, 30000);
  assert.deepEqual(boosted.players.map(p => p.hp), [115,102]);
});

test('V2-07 · speed rolls back after stronger effect, applies to crouch and slow but not push or jump', () => {
  const m = start([
    timer('speed',{seconds:20,amount:15}), timer('speed',{id:'faster',seconds:5,amount:30,condition:'bed'}),
  ]);
  at(m, 30000);
  const p = m.players[0];
  assert.equal(p.speedPct, 30);
  assert.equal(p.speedUntil, 35000);
  p.slowUntil = 32000;
  p.kx = .2;
  const x = p.x;
  advance(m, new Map([[p.id,readInput({yaw:-Math.PI/2,forward:1,crouch:true,jump:true})]]));
  close(p.x - x, 1.65 * .05 * 1.3 * .5 + .2);
  close(p.vy, 7.6);
  assert.equal(ownData(m, p).speedLayers, undefined);
  assert.ok(validRuleState(m));
  const resumed = copy(m);
  at(resumed, 35000);
  assert.equal(resumed.players[0].speedPct, 15);
  assert.equal(resumed.players[0].speedUntil, 50000);
  at(resumed, 50000);
  assert.equal(resumed.players[0].speedPct, 0);
  assert.ok(validRuleState(resumed));
});

test('V2-07 · item and rule durations share clocks and one extra jump per flight, death clears all', () => {
  const m = start([
    timer('veil',{seconds:10}), timer('double',{seconds:8}), on('kill','double',{seconds:20}),
    timer('speed',{seconds:10,amount:15}), timer('giant',{seconds:10}),
  ]);
  const [p,q] = m.players;
  p.bag.double = p.bag.veil = 1;
  at(m, 23950);
  assert.ok(request(m, p,{type:'use',item:'double'}).ok);
  at(m, 26950);
  assert.ok(request(m, p,{type:'use',item:'veil'}).ok);
  at(m, 30000);
  assert.equal(p.veilUntil, 40000);
  assert.equal(p.doubleUntil, 46950);
  p.bag.veil = 1;
  assert.ok(request(m, p,{type:'use',item:'veil'}).ok);
  // Start a second test case with a potion already about to complete.
  p.channel.start = 27100;
  at(m, 30100);
  assert.equal(p.veilUntil, 40000);
  const jumpNow = game => advance(game, new Map([[p.id,readInput({jump:true})]]));
  jumpNow(m);
  assert.ok(!p.grounded && !p.extra);
  jumpNow(m);
  assert.ok(p.extra);
  damage(m, p, q, 200);
  jumpNow(m);
  assert.equal(p.doubleUntil, 50250);
  assert.ok(p.extra);
  close(p.vy, 6.4);
  const resumed = copy(m);
  jumpNow(resumed);
  close(resumed.players[0].vy, 5.2);
  advance(m, new Map([[p.id,readInput({attack:true})]]));
  assert.equal(p.veilUntil, 0);
  damage(m, null, p, 200);
  advance(m, new Map());
  assert.deepEqual([p.maxHp,p.hp,p.speedPct,p.giantUntil,p.doubleUntil,p.veilUntil,p.extra], [100,0,0,0,0,0,false]);
  assert.ok(validRuleState(m));
});

test('V2-07 · rule invisibility interrupts flag/chest participation and breaks on taking damage', () => {
  const m = start([timer('veil',{every:100,seconds:10})]);
  const [p] = m.players;
  Object.assign(p,{x:0,z:1});
  at(m, 100000);
  assert.equal(p.veilUntil, 110000);
  assert.deepEqual(m.cache.rounds[0].holds, []);
  damage(m,null,p,5);
  assert.equal(p.veilUntil, 0);
  advance(m, new Map());
  assert.equal(m.cache.rounds[0].holds.length, 1);

  const flag = start([timer('veil',{every:50,seconds:10})]);
  Object.assign(flag.players[0], {x:0,z:18});
  at(flag, 45000);
  assert.equal(flag.beacon.team, 'red');
  at(flag, 50000);
  assert.equal(flag.beacon.team, undefined);
  assert.equal(flag.beacon.wonAt, undefined);
});

test('V2-08 · lightning draws only a grounded eligible seat, locks a point for 2s and strikes once through restart', () => {
  const m = start([bolt], {size:2});
  const [a,b,c,d] = m.players;
  a.veilUntil = 33000;
  b.protectedUntil = 33000;
  c.y = 3;
  d.x = 27;
  d.z = 3;
  at(m, 30000);
  assert.deepEqual(m.ruleState.warning, {x:27,y:.5,z:3,at:32000,amount:20});
  assert.ok(validRuleState(m));
  Object.assign(d, {x:29.01});
  Object.assign(a, {x:27,z:3});
  Object.assign(b, {x:27,z:3});
  Object.assign(c, {x:25,z:3,y:.5});
  const before = copy(m.blocks);
  at(m, 31950);
  assert.ok(m.players.every(p => p.hp === 100));
  m.paused = true;
  advance(m, new Map());
  assert.equal(m.time, 31950);
  const resumed = copy(m);
  resumed.paused = false;
  assert.ok(validRuleState(resumed));
  advance(resumed, new Map());
  assert.deepEqual(resumed.players.map(p => p.hp), [80,100,80,100]);
  assert.equal(resumed.ruleState.warning, null);
  assert.equal(resumed.players[0].veilUntil, 0);
  assert.ok(resumed.players.every(p => !p.kx && !p.kz));
  assert.deepEqual(resumed.blocks, before);
  assert.ok(validRuleState(resumed));
  const again = copy(resumed);
  advance(again, new Map());
  assert.deepEqual(again.players.map(p => p.hp), [80,100,80,100]);
});

test('V2-08 · vertical edge, armor, innate shield, cache shield and no eligible warning', () => {
  const m = start([bolt], {size:2});
  for (const p of m.players) p.protectedUntil = 31000;
  at(m, 30000);
  assert.equal(m.ruleState.warning, null);
  at(m, 60000);
  const {x,y,z} = m.ruleState.warning;
  const [a,b,c,d] = m.players;
  for (const p of m.players) Object.assign(p, {x,y,z});
  a.y += 2;
  b.y += 2.01;
  c.armor = 1;
  c.shieldUntil = 65000;
  d.cacheShield = 15;
  d.cacheShieldUntil = 65000;
  m.time = 62000;
  settle(m,safeSpawn,kit);
  assert.deepEqual(m.players.map(p => p.hp), [80,100,94,95]);
  assert.deepEqual(m.ruleState.ticks, [2]);
});

test('V2-08 · lethal lightning erases combat tags and never grants a kill or loot, later respawn still triggers', () => {
  const m = start([bolt,veil,jump]);
  const [a,b] = m.players;
  b.protectedUntil = 31000;
  at(m, 30000);
  a.bag.iron = 10;
  damage(m,b,a,85);
  at(m, 32000);
  assert.equal(a.hp, 0);
  assert.equal(b.kills, 0);
  assert.equal(b.bag.iron, 0);
  assert.equal(b.veilUntil, 0);
  assert.deepEqual(m.ruleState.ticks,[1,0,0]);
  at(m, 37000);
  assert.equal(a.doubleUntil, 47000);
  assert.deepEqual(m.ruleState.ticks,[1,0,1]);
  const finish = start([bolt]);
  at(finish, 30000);
  assert.ok(finish.ruleState.warning);
  finish.teams.red.bed = false;
  finish.players[0].hp = 0;
  assert.ok(advance(finish, new Map()));
  assert.equal(finish.ruleState.warning, null);
  assert.ok(validRuleState(finish));
});

test('V2-08/09 · reject bad effect, clock, log and pending circle data at restore', () => {
  const m = start([bolt, giant, timer('speed',{seconds:15,amount:25})]);
  at(m, 30000);
  assert.ok(validRuleState(copy(m)));
  for (const mutate of [
    q => delete q.ruleState, q => q.ruleState.seed++, q => q.ruleState.ticks[0] = 0,
    q => q.ruleState.warning.at++, q => q.ruleState.warning.x = 80,
    q => q.ruleState.warning.id = 'p1', q => q.ruleState.warning.amount = 30,
    q => q.ruleState.log.push({text:'伪造',at:30000}),
    q => q.players[0].maxHp = 999, q => q.players[1].hp = 999,
    q => q.players[0].speedLayers[30] = 90000, q => delete q.players[1].extra,
    q => q.players[1].doubleUntil = 90000, q => q.time = -5,
  ]) {
    const invalid = copy(m);
    mutate(invalid);
    assert.ok(!validRuleState(invalid), String(mutate));
  }
});
