import assert from 'node:assert/strict';
import test from 'node:test';
import { PotionController } from '../scripts/potions.js';
import { roomQuests } from '../scripts/server/roomQuests.js';
import { arenaContains } from '../scripts/arenaRules.js';
import { CARPET_HEIGHT } from '../scripts/carpetRules.js';
import { sweepImpact } from '../scripts/rangedCombatRules.js';
import { createRoomCombat, impactDirection } from '../scripts/server/roomCombat.js';

const fullDiamond = {
  head: 'diamondHelmet', chest: 'diamondChestplate', legs: 'diamondLeggings', feet: 'diamondBoots'
};

test('diamond immunity stops melee and counters without registering hits and ends at expiry', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const { player, room, events, swing } = createCombatFixture(() => 0);
  const a = player('A');
  const b = player('B', { x: 7 });
  Object.assign(room.profiles.get('B'), { armor: fullDiamond, potionEffects: { resistancePotion: 61000 } });
  now = 60999;
  swing(a);
  assert.deepEqual([a.hp, b.hp], [100, 100]);
  assert.ok(!events.some(e => e.hit || e.counter));
  assert.deepEqual(events.filter(e=>e.shield),[
    {id:'B',type:'combat_notice',shield:'self'},
    {id:'A',type:'combat_notice',shield:'target'}
  ]);
  Object.assign(room.profiles.get('A'), { armor: fullDiamond, potionEffects: { resistancePotion: 81000 } });
  now++;
  swing(a);
  assert.deepEqual([a.hp, b.hp], [100, 88]);
  assert.ok(!events.some(e => e.counter));
});

test('immune hits do not apply a delayed burn or poison and splash still hits others', () => {
  for (const item of ['harmPotion', 'poisonPotion', 'fireArrow']) {
    const { player, room, combat, events, fire, tick } = createCombatFixture();
    const a = player('A');
    const b = player('B', { x: 7 });
    const c = player('C', { x: 7, z: 6.5 });
    Object.assign(room.profiles.get('B'), { armor: fullDiamond, potionEffects: { resistancePotion: Date.now() + 60000 } });
    if (item === 'fireArrow') {
      room.profiles.get('A').bowTier = 3;
      fire(a);
    } else combat.handle(a, equipBottle(room, a, item));
    tick(150);
    assert.equal(b.hp, 100);
    if (item !== 'fireArrow') assert.ok(c.hp < 100);
    assert.deepEqual(events.filter(e=>e.shield).map(e=>e.id),['B','A']);
    room.profiles.get('B').potionEffects = {};
    tick(11000);
    assert.equal(b.hp, 100);
    assert.ok(!events.some(e => e.id === 'B' && (e.hit || e.poisoned)));
  }
});

test('poison ticks during immunity are consumed and never charged on removal', () => {
  const { player, room, combat, tick, events } = createCombatFixture();
  const a = player('A');
  const b = player('B', { x: 7 });
  combat.handle(a, equipBottle(room, a, 'poisonPotion'));
  tick(150);
  assert.equal(b.hp, 70);
  Object.assign(room.profiles.get('B'), { armor: fullDiamond, potionEffects: { resistancePotion: Date.now() + 60000 } });
  tick(9000);
  assert.ok(!events.some(e=>e.shield));
  assert.equal(b.hp, 70);
  room.profiles.get('B').armor = { ...fullDiamond, feet: 'ironBoots' };
  tick(1000);
  assert.equal(b.hp, 67);
  tick(11000);
  assert.equal(b.hp, 67);
});

function createCombatFixture(random) {
  let time = 0;
  let failSave = false;
  const events = [];
  const room = {
    arena: { site: { x: 0, y: 24, z: 0 }, round: 1 },
    players: new Map(),
    blockChanges: new Map(),
    profiles: new Map(),
    personalScores: new Map(),
  };
  const arena = {
    inArena(player) {
      return player.arenaSupported && arenaContains(room.arena.site, player.x, player.y, player.z);
    },
    stageDeath(player, round) {
      assert.equal(arena.inArena(player), true);
      assert.equal(round, room.arena.round);
      room.arena.round += 1;
      return {
        rollback() { room.arena.round -= 1; },
        commit() { events.push({ type: 'arena_reset' }); }
      };
    }
  };
  room.arenaRuntime = arena;
  const combat = createRoomCombat({
    room, arena, random, now: () => time,
    sendJson: (id, message) => events.push({ id, ...message }),
    broadcast: message => events.push(message),
    saveRoom: () => (failSave ? null : true),
    ownsProfileWrite: () => true,
    readProfileForSave: id => structuredClone(room.profiles.get(id)),
    activeOwner: player => player.id,
    publishScores: () => {},
    publishPlayer: () => {}
  });

  function player(id, fields) {
    const player = {
      id, name: id, socket: id, x: 5, y: 32, z: 5,
      arenaSupported: true, arenaGeneration: 1, combatSupported: true,
      yaw: Math.PI / 2, pitch: 0, slot: 9, swingSeq: 0,
      maxHp: 100, isActive: true, saveSession: { savedSequence: 0 }, ...fields
    };
    const profile = { health: 100, inventory: { arrow: 2 }, arrowCraftCount: 0 };
    room.profiles.set(id, profile);
    room.players.set(id, player);
    combat.loadPlayer(player, profile);
    return player;
  }

  function swing(actor, arenaRound = room.arena.round) {
    actor.swingSeq += 1;
    time += 300;
    combat.handle(actor, { type: 'combat_melee', arenaRound });
  }

  function fire(actor, sequence = 1) {
    actor.slot = 10;
    combat.handle(actor, { type: 'bow_start' });
    time += 1000;
    combat.handle(actor, { type: 'bow_fire', id: `shot-${sequence}`,
      saveSequence: sequence, arenaRound: room.arena.round });
  }

  function tick(elapsedMs) {
    time += elapsedMs;
    combat.tick();
  }

  return { combat, events, fire, player, room, swing, tick, failSave: value => { failSave = value; } };
}

test('arena entry cancels drinking without spending a bottle or clearing previous effects', () => {
  const potions = new PotionController();
  const actor = { inventory: { healthPotion: 1 }, playerName: 'Alice', arenaRestricted: false };
  potions.effects.speedPotion = 5000;
  assert.equal(potions.start('healthPotion', actor, 0), true);
  actor.arenaRestricted = true;
  potions.update(actor, 3000);
  assert.equal(potions.drinking, null);
  assert.equal(potions.active('speedPotion', 3000), true);
  assert.equal(potions.start('healthPotion', actor, 3000), false);
  assert.equal(actor.inventory.healthPotion, 1);
  actor.arenaRestricted = false;
  assert.equal(potions.start('healthPotion', actor, 3001), true);
});

test('combat death, reconnect and respawn keep the permanent health cap', () => {
  const { combat, player, room, swing } = createCombatFixture();
  const attacker = player('Attacker');
  const target = player('Victim', { x: 7 });
  const profile = room.profiles.get(target.id);
  Object.assign(profile, { maxHealth: 180, health: 20 });
  combat.loadPlayer(target, profile);
  swing(attacker);
  assert.equal(target.hp, 0);
  combat.loadPlayer(target, room.profiles.get(target.id));
  assert.equal(target.pvpDead, true);
  combat.handle(target, { type: 'combat_respawn' });
  assert.deepEqual([target.hp, target.maxHp, room.profiles.get(target.id).health], [180, 180, 180]);
});

test('arena forces melee without changing the personal toggle and rolls back incomplete deaths', () => {
  const { combat, events, player, room, swing, failSave } = createCombatFixture();
  const attacker = player('Attacker');
  const victim = player('Victim', { x: 7 });
  room.personalScores.set(victim.id, 100);
  victim.hp = 20;
  assert.equal(attacker.teamDamage, false);
  assert.equal(combat.teamDamageEnabled(attacker), true);
  combat.handle(attacker, { type: 'combat_toggle', enabled: true });
  assert.equal(attacker.teamDamage, false);
  swing(attacker, 0);
  assert.equal(victim.hp, 20);

  failSave(true);
  swing(attacker);
  assert.equal(victim.hp, 20);
  assert.equal(room.arena.round, 1);
  assert.equal(room.personalScores.get(victim.id), 100);
  assert.equal(events.some(event => event.type === 'arena_reset'), false);
  assert.equal(events.some(event => event.hit), false);

  failSave(false);
  swing(attacker);
  assert.equal(victim.hp, 0);
  assert.equal(room.arena.round, 2);
  assert.equal(room.personalScores.get(victim.id), 90);
  assert.equal(room.personalScores.get(attacker.id), 10);
  assert.equal(events.filter(event => event.type === 'arena_reset').length, 1);
  assert.deepEqual(events.find(event => event.type === 'combat_state'), {
    id: victim.id, type: 'combat_state', version: 2, enabled: false, arenaInside: true,
    hp: 0, maxHp: 100, dead: true, source: attacker.name, points: -10, hit: { kind: 'melee', direction: 'back', amount: 20 }
  });
  attacker.x = -1;
  assert.equal(combat.teamDamageEnabled(attacker), false);
  combat.handle(attacker, { type: 'combat_toggle', enabled: true });
  attacker.x = 5;
  combat.handle(attacker, { type: 'combat_toggle', enabled: false });
  attacker.x = -1;
  assert.equal(combat.teamDamageEnabled(attacker), true);
});

test('a melee target across the arena boundary or on the legacy protocol is protected', () => {
  const { combat, player, swing } = createCombatFixture();
  const attacker = player('Attacker', { x: -0.75 });
  combat.handle(attacker, { type: 'combat_toggle', enabled: true });
  const victim = player('Victim', { x: 1.5 });
  swing(attacker);
  assert.equal(victim.hp, 100);
  attacker.x = 0.7;
  victim.arenaSupported = false;
  swing(attacker);
  assert.equal(victim.hp, 100);
  victim.arenaSupported = true;
  swing(attacker);
  assert.equal(victim.hp, 70);
});

test('an outside arrow passing through an arena corner cannot hit another outside player', () => {
  const { combat, events, fire, player, tick } = createCombatFixture();
  const attacker = player('Attacker', { x: -0.2, z: 2, yaw: 3 * Math.PI / 4 });
  const victim = player('Victim', { x: 2, z: -0.2 });
  combat.handle(attacker, { type: 'combat_toggle', enabled: true });
  fire(attacker);
  tick(140);
  assert.equal(victim.hp, 100);
  assert.equal(events.find(event => event.type === 'bow_result')?.ok, true);
});

test('an inside arrow can hit another participant with their personal toggle off', () => {
  const { fire, player, tick } = createCombatFixture();
  const attacker = player('Attacker');
  const victim = player('Victim', { x: 7 });
  fire(attacker);
  tick(100);
  assert.equal(attacker.teamDamage, false);
  assert.equal(victim.hp, 80);
});

test('resistance reduces melee after armor, including retaliation, and clears on death', () => {
  const { player, swing, room, events, combat } = createCombatFixture(() => 0);
  const a = player('A');
  const b = player('B', { x: 7 });
  const until = Date.now() + 60000;
  for (const profile of room.profiles.values()) profile.potionEffects = { resistancePotion: until };
  room.profiles.get('B').armor = { chest: 'diamondChestplate' };
  swing(a);
  assert.equal(b.hp, 86); // 30 -> 24 after armor -> 14
  assert.equal(a.hp, 94);
  assert.equal(events.find(e => e.counter).counterDamage, 6);
  assert.deepEqual(events.filter(e => e.type === 'combat_state' && e.hit).map(e => e.hit), [
    { kind: 'melee', amount: 14, direction: 'back' }, { kind: 'counter', amount: 6 }
  ]);
  b.hp = 10;
  swing(a);
  assert.ok(b.isDead);
  combat.handle(b, { type: 'combat_respawn' });
  assert.deepEqual(room.profiles.get('B').potionEffects, {});
  swing(a);
  assert.equal(b.hp, 76);
});

test('fire arrows check resistance on impact and again for each burn tick', t => {
  let now = 10000;
  t.mock.method(Date, 'now', () => now);
  const { player, room, fire, tick, events } = createCombatFixture();
  const a = player('A');
  const b = player('B', { x: 7 });
  room.profiles.get('A').bowTier = 3;
  fire(a);
  room.profiles.get('B').potionEffects = { resistancePotion: now + 2000 };
  tick(100);
  assert.equal(b.hp, 81);
  now += 1000;
  tick(1000);
  assert.equal(b.hp, 78);
  now += 1000;
  tick(1000);
  assert.equal(b.hp, 73);
  assert.deepEqual(events.filter(e => e.type === 'combat_state' && e.hit).map(e => e.hit), [
    { kind: 'arrow', amount: 19, direction: 'back' }, { kind: 'burn', amount: 3 }, { kind: 'burn', amount: 5 }
  ]);
});

test('inside arrows lose player damage after shooter re-entry or a round reset', () => {
  const { events, fire, player, room, tick } = createCombatFixture();
  const attacker = player('Attacker');
  const victim = player('Victim', { x: 10 });
  fire(attacker);
  tick(100);
  attacker.arenaGeneration += 2;
  tick(100);
  assert.equal(victim.hp, 100);

  fire(attacker, 2);
  tick(100);
  room.arena.round += 1;
  tick(100);
  assert.equal(victim.hp, 100);
  assert.equal(events.filter(event => event.type === 'bow_result' && event.ok).length, 2);
});

test('carpet health is clamped and published without an attack or revival', () => {
  const { combat, events, player, room } = createCombatFixture();
  const actor = player('Actor');
  actor.hp = 98.5;
  assert.equal(combat.healPlayer(actor, 1), true);
  assert.equal(combat.healPlayer(actor, 1), true);
  assert.equal(combat.healPlayer(actor, 1), false);
  assert.equal(room.profiles.get(actor.id).health, 100);
  assert.equal(actor.combatVersion, 3);
  assert.equal(events.at(-1).healing, true);
  assert.equal(events.at(-1).previousHp, 99.5);
  assert.equal(events.at(-1).source, undefined);
  actor.isDead = true;
  actor.hp = 0;
  assert.equal(combat.healPlayer(actor, 1), false);
});

test('a shallow block only intercepts the part of the projectile path within its geometry', () => {
  const carpet = x => (x === 1 ? CARPET_HEIGHT : false);
  const point = (x, y) => ({ x, y, z: 0 });
  assert.equal(sweepImpact(point(0, 0), point(3, 0), [], carpet), null);
  assert.deepEqual(sweepImpact(point(0, -0.4), point(3, -0.4), [], carpet), {
    kind: 'block', x: 1, y: 0, z: 0, t: 1 / 6
  });
  const landing = sweepImpact(point(1, 0.25), point(1, -0.4), [], carpet);
  assert.equal(landing?.kind, 'block');
  assert.ok(Math.abs(landing.t - 0.55 / 0.65) < 1e-10);
});

for (const attack of ['melee', 'arrow']) {
  for (const roll of [0.099, 0.10]) {
    test(`diamond counter resolves once for ${attack} at ${roll}`, () => {
      let rolls = 0;
      const { events, player, room, fire, tick, swing } = createCombatFixture(() => { rolls++; return roll; });
      const a = player('A');
      const b = player('B', { x: 7 });
      room.profiles.get('A').armor = { head: 'diamondHelmet', chest: 'diamondChestplate',
        legs: 'diamondLeggings', feet: 'diamondBoots' };
      room.profiles.get('B').armor = { chest: 'diamondChestplate' };
      swing(a, 0);
      assert.equal(rolls, 0);
      if (attack === 'melee') swing(a);
      else { fire(a); tick(100); }
      assert.equal(rolls, 1);
      assert.equal(b.hp, attack === 'melee' ? 76 : 84);
      assert.equal(a.hp, roll < 0.1 ? 90 : 100);
      assert.deepEqual(events.find(e => e.counter)?.counter, roll < 0.1 ? { x: -1, z: 0 } : undefined);
    });
  }
}

test('diamond retaliation rolls back both deaths and commits one arena reset', () => {
  const { combat, events, player, room, swing, failSave } = createCombatFixture(() => 0);
  const a = player('A');
  const b = player('B', { x: 7 });
  room.profiles.get('B').armor = { chest: 'diamondChestplate' };
  room.personalScores.set('A', 30);
  room.personalScores.set('B', 100);
  a.hp = b.hp = 10;
  failSave(true);
  swing(a);
  assert.deepEqual([a.hp, b.hp, room.arena.round, room.personalScores.get('A')], [10, 10, 1, 30]);
  assert.equal(events.some(e => e.type === 'combat_state'), false);
  failSave(false);
  swing(a);
  assert.deepEqual([a.hp, b.hp, room.personalScores.get('A'), room.personalScores.get('B')], [0, 0, 37, 93]);
  assert.equal(room.profiles.get('A').pvpDeath, 'B');
  assert.equal(events.filter(e => e.type === 'arena_reset').length, 1);
  for (const actor of [a, b]) {
    combat.handle(actor, { type: 'combat_respawn' });
    assert.equal(actor.hp, 100);
  }
});

function equipBottle(room, player, item, count = 1) {
  player.slot = 1;
  player.heldItemKey = item;
  const profile = room.profiles.get(player.id);
  profile.hotbar = [item];
  profile.inventory[item] = count;
  return { type: 'combat_throw', item, saveSequence: 1, id: 'throw-1', arenaRound: room.arena.round };
}

test('harm consumes one bottle only after save, ignores armor and resistance, and cannot hit the thrower', () => {
  const { combat, events, player, room, tick, failSave } = createCombatFixture(() => 0);
  const a = player('A');
  const b = player('B', { x: 7 });
  const c = player('C', { x: 7, z: 6.5 });
  const d = player('D', { x: 12 });
  room.profiles.get('B').armor = { chest: 'diamondChestplate' };
  room.profiles.get('B').potionEffects = { resistancePotion: Date.now() + 60000 };
  const msg = equipBottle(room, a, 'harmPotion');
  failSave(true);
  combat.handle(a, msg);
  assert.equal(room.profiles.get('A').inventory.harmPotion, 1);
  assert.ok(!events.some(e => e.type === 'combat_bottle'));
  failSave(false);
  combat.handle(a, msg);
  combat.handle(a, msg);
  assert.equal(b.hp, 100);
  tick(150);
  assert.deepEqual([a.hp, b.hp, c.hp, d.hp], [100, 50, 50, 100]);
  assert.equal(room.profiles.get('A').inventory.harmPotion, 0);
  combat.handle(a, { ...msg, id: 'throw-2', saveSequence: 2 });
  tick(150);
  assert.equal(events.filter(e => e.type === 'combat_bottle').length, 1);
  assert.equal(events.filter(e => e.type === 'combat_splash').length, 1);
});

test('poison deals 30 on hit plus ten 3-point ticks and no eleventh tick', () => {
  const { combat, player, room, tick, events } = createCombatFixture();
  const a = player('A');
  const b = player('B', { x: 7 });
  combat.handle(a, equipBottle(room, a, 'poisonPotion'));
  tick(150);
  assert.equal(b.hp, 70);
  tick(999);
  assert.equal(b.hp, 70);
  tick(1);
  assert.equal(b.hp, 67);
  assert.deepEqual(events.filter(e => e.type === 'combat_state' && e.hit).map(e => e.hit), [
    { kind: 'poisonPotion', amount: 30, direction: 'back' }, { kind: 'poison', amount: 3 }
  ]);
  tick(8999);
  assert.equal(b.hp, 43);
  tick(1);
  assert.equal(b.hp, 40);
  tick(3000);
  assert.equal(b.hp, 40);
});

test('poison is cleared by a new arena round and poison kills award a score once', () => {
  const { combat, player, room, tick } = createCombatFixture();
  const a = player('A');
  const b = player('B', { x: 7 });
  b.hp = 33;
  room.personalScores.set('B', 100);
  const msg = equipBottle(room, a, 'poisonPotion', 2);
  combat.handle(a, msg);
  tick(150);
  room.arena.round++;
  tick(1000);
  assert.equal(b.hp, 3);
  b.hp = 33;
  combat.handle(a, { ...msg, id: 'throw-2', saveSequence: 2, arenaRound: room.arena.round });
  tick(150);
  tick(1000);
  assert.ok(b.isDead);
  combat.handle(b, { type: 'combat_respawn' });
  tick(12000);
  assert.equal(b.hp, 100);
  assert.equal(room.personalScores.get('A'), 10);
});

test('impact sectors follow camera yaw and the projectile, omitting unknown and overlapping origins', () => {
  const target = { x: 0, z: 0, yaw: 0 };
  for (const [x,z,direction] of [[0,1,'front'], [0,-1,'back'], [-1,0,'right'], [1,0,'left']]) {
    assert.equal(impactDirection(target, { x,z }), direction);
    assert.equal(impactDirection(target, target, { x:-x,z:-z }), direction);
  }
  assert.equal(impactDirection(target, target), undefined);
  assert.equal(impactDirection({ ...target, yaw:NaN }, { x:3,z:4 }), undefined);
  assert.equal(impactDirection({ ...target, yaw:Math.PI / 2 }, { x:0,z:5 }), 'right');
});

test('fatal overkill shows only eight actual HP and an anonymous sector, with no thrower tracking', () => {
  const { combat, player, room, tick, events } = createCombatFixture();
  const a = player('A', { isCrouching:true });
  const b = player('B', { x:7 });
  b.hp = 8;
  room.profiles.get('A').potionEffects = { invisibilityPotion: Date.now()+60000 };
  combat.handle(a, equipBottle(room, a, 'harmPotion'));
  tick(150);
  assert.deepEqual(events.find(e => e.hit)?.hit, { kind:'harmPotion', amount:8, direction:'back' });
  assert.ok(room.profiles.get('A').potionEffects.invisibilityPotion > Date.now());
});

test('outside attacks do not reveal the player, sync is read only and arena lock preserves personal choice', () => {
  const { combat, player, swing, events } = createCombatFixture();
  const a = player('Hidden', { x:50, isCrouching:true });
  const b = player('B', { x:52 });
  combat.handle(a, { type:'combat_toggle', enabled:true, requestId:'1' });
  swing(a);
  const state = events.find(e => e.hit);
  assert.deepEqual(state.hit, { kind:'melee', amount:30 });
  assert.equal(state.source, undefined);
  a.x = 5;
  combat.handle(a, { type:'combat_toggle', enabled:false, requestId:'2' });
  assert.equal(events.at(-1).arenaInside,true);
  a.x = 50;
  combat.handle(a, { type:'combat_toggle_sync', enabled:false, requestId:'3' });
  assert.deepEqual([events.at(-1).enabled, events.at(-1).arenaInside, events.at(-1).requestId],[true,false,'3']);
  assert.equal(b.hp,70);
});

function attachQuests(room){
  room.dayNight={dayCount:1,timeOfDay:0};
  room.questRuntime=roomQuests({room,read:()=>0,saveRoom:()=>true,activeOwner:p=>p.id,sendJson:()=>{}});
  return key=>room.questRuntime.game.snapshot(key);
}

test('B2 confirmed private arena report: overkill, actual transfer, save rollback and single double knock-out',()=>{
  const {combat,player,room,tick,failSave,swing,events}=createCombatFixture(()=>0);
  const state=attachQuests(room);
  const a=player('A'),b=player('B',{x:7});
  b.hp=8;
  room.personalScores.set('B',97);
  combat.handle(a,equipBottle(room,a,'harmPotion'));
  tick(150);
  const first=state('A').duel;
  assert.deepEqual(first.sources,{melee:0,arrow:0,throw:8,counter:0});
  assert.deepEqual([first.dealt,first.kills,first.net,state('B').duel.net,state('B').duel.taken],[8,1,9,-9,8]);
  assert.equal(state('A').death,undefined);
  assert.equal(state('B').death.x,7);
  assert.equal(state('C').duel,undefined);
  combat.handle(b,{type:'combat_respawn'});
  room.profiles.get('B').armor={chest:'diamondChestplate'};
  a.hp=b.hp=10;a.slot=9;
  failSave(true);swing(a);
  assert.deepEqual(state('A').duel,first);
  assert.equal(state('A').death,undefined);
  failSave(false);swing(a);
  assert.equal(events.filter(e=>e.type==='arena_reset').length,2);
  assert.equal(state('B').duel.sources.counter,10);
  assert.equal(state('A').duel.sources.melee,10);
  assert.equal(state('A').duel.kills,1);
  assert.equal(state('B').duel.kills,1);
  assert.equal(state('A').death.x,5);
  assert.ok(state('A').duel.reason.includes('双杀'));
  assert.equal(state('B').death.id,2);
});

test('B2 poison ticks transfer confirmed points, but only bottle damage enters the report',()=>{
  const {combat,player,room,tick}=createCombatFixture();
  const state=attachQuests(room);
  const a=player('A'),b=player('B',{x:7});
  b.hp=33;
  room.personalScores.set('B',97);
  combat.handle(a,equipBottle(room,a,'poisonPotion'));
  tick(150);
  assert.equal(state('A').duel,undefined);
  tick(1000);
  const d=state('A').duel;
  assert.deepEqual([d.sources.throw,d.dealt,d.kills,d.net,state('B').duel.taken],[30,30,1,9,30]);
  tick(20000);
  assert.deepEqual(state('A').duel,d);
});

test('B2 actual arrow damage is private and cannot affect the next reset',()=>{
  const {player,room,fire,tick}=createCombatFixture();
  const state=attachQuests(room);
  const a=player('A'),b=player('B',{x:7});
  b.hp=8;
  fire(a);
  tick(150);
  assert.equal(state('A').duel.sources.arrow,8);
  assert.equal(state('B').duel.taken,8);
  assert.deepEqual(Object.keys(state('B').duel).sort(),['dealt','kills','net','reason','sources','taken']);
  assert.ok(!JSON.stringify(state('B').duel).includes('"A"'));
  tick(10000);
  assert.equal(state('A').duel.kills,1);
});

test('immunity feedback reveals neither identity nor the presence of an invisible target',()=>{
  const {player,room,events,swing}=createCombatFixture();
  const a=player('A'), b=player('B',{x:7});
  player('C',{x:14});
  const until=Date.now()+60000;
  Object.assign(room.profiles.get('B'),{armor:fullDiamond,potionEffects:{
    resistancePotion:until,invisibilityPotion:until
  }});
  swing(a);
  assert.equal(b.hp,100);
  assert.deepEqual(events.filter(e=>e.shield),[{id:'B',type:'combat_notice',shield:'self'}]);
});
