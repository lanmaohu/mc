import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, home, until } from './authenticatedRoom.js';

const caps = { arcadeV1: false, arcadeV2: false, arcadeP4: false, worldRulesV2: true, combatSupported: true };
const meadow = { x: 160, y: 15.25, z: 160 };
const card = (trigger, effect) => ({ format: 2, condition: 'any', trigger, effect });
const kill = { kind: 'kill', target: 'any', count: 1 };
const cards = [
  card({ kind: 'night' }, { kind: 'weather', phase: 'storm', duration: 20 }),
  card({ kind: 'night' }, { kind: 'spawn', mob: 'patrolZombie', amount: 3 }),
  card(kill, { kind: 'heal', amount: 10 }),
  card(kill, { kind: 'drop', item: 'coal', amount: 1, chance: 100 })
];
const roomState = p => p.messages.findLast(m => m.type === 'world_workshop' && m.action === 'room');
const night = { type: 'time_sync', action: 'skip_night', dayCount: 1, timeOfDay: 0.65 };
const weather = p => p.latest('weather_sync')?.weather;
const monsters = p => p.latest('workshop_mobs')?.mobs;

async function activate(t) {
  const { login } = await fixture(t, { worldModes: '{"default":"freeplay"}', worldRuleRandom: () => 0.5 });
  const first = await login('enc_host');
  const second = await login('enc_owner');
  const host = await first.connect(await first.enter(), caps);
  const owner = await second.connect(await second.enter(), caps);
  assert.equal(host.init.selfId, owner.init.hostId);
  for (const p of [host, owner]) {
    assert.equal(p.init.worldRulesV2, true);
    assert.equal(p.init.worldMode, 'freeplay');
    p.send({ type: 'player_update', ...(p === host ? home : meadow), isActive: true, isDead: false,
      combatVersion: p.init.combat.version, hp: 65, weatherActive: true });
  }
  await until(() => host.latest('player_state')?.player.hp === 65, 'active author');
  owner.send({ type: 'world_workshop', action: 'start', requestId: 'start1', name: '雷夜', cards });
  const proposal = await until(() => roomState(host)?.proposal, 'consent');
  assert.equal(proposal.agreed, 1);
  assert.equal(monsters(host), undefined);
  host.send({ type: 'world_workshop', action: 'vote', proposalId: proposal.proposalId, requestId: 'yes', agree: true });
  const shared = await until(() => roomState(owner)?.shared, 'shared run');
  assert.equal(shared.own, true);
  host.send(night);
  host.send(night);
  await until(() => monsters(owner)?.length && monsters(host)?.length && weather(owner)?.phase === 'storm' &&
    weather(host)?.phase === 'storm', 'storm and spawn on both sockets');
  const mobs = monsters(owner);
  assert.equal(mobs.length, 3);
  assert.deepEqual(monsters(host), mobs);
  assert.equal(new Set(mobs.map(m => m.id)).size, 3);
  assert.equal(owner.messages.filter(m => m.type === 'workshop_mobs').length, 1);
  for (const m of mobs) {
    const distance = Math.hypot(m.x - meadow.x, m.z - meadow.z);
    assert.ok(distance >= 6 && distance <= 16);
  }
  return { host, owner, mobs, runId: shared.runId };
}

test('MW2-03/08/09 | two authenticated players share one wave and storm; kill, boundary, replay and stop', async t => {
  const { host, owner, mobs, runId } = await activate(t);
  const motion = { type: 'mobs_sync', mobs: mobs.map(m => ({ ...m, hp: 70, state: 'patrol' })) };
  host.send(motion);
  await until(() => owner.latest('mobs_sync')?.mobs.length === 3, 'host simulation');
  const [victim, ally, survivor] = mobs;
  const damage = { type: 'player_damaged_by_mob', damage: 8, workshopMobId: victim.id };
  host.send({ ...damage, targetId: host.init.selfId }); // Spawn sanctuary.
  host.send({ ...damage, targetId: owner.init.selfId });
  await until(() => owner.latest('player_damaged_by_mob'), 'outside target');
  assert.equal(host.latest('player_damaged_by_mob'), undefined);

  const settlement = { type: 'mob_killed', mobId: victim.id, typeKey: victim.typeKey, attackerId: owner.init.selfId };
  owner.send(settlement); // Not the simulation host.
  host.send({ ...settlement, mobId: ally.id, attackerId: host.init.selfId });
  await until(() => monsters(owner)?.length === 2, 'teammate kill');
  assert.equal(owner.latest('combat_state')?.healing, undefined);
  host.send(settlement);
  host.send(settlement);
  const healed = await until(() => owner.messages.find(m => m.type === 'combat_state' && m.healing), 'credited kill');
  assert.deepEqual([healed.previousHp, healed.hp], [65, 75]);
  assert.equal(monsters(owner).length, 1);
  assert.equal(monsters(owner)[0].id, survivor.id);
  assert.equal(host.latest('mob_killed'), undefined);
  assert.equal(owner.latest('mob_killed'), undefined);
  assert.equal(owner.messages.some(m => m.type === 'world_workshop' && m.drops?.length), false);

  const refresh = setInterval(() => owner.send({ type: 'player_update', ...meadow, isActive: true, weatherActive: true }), 400);
  t.after(() => clearInterval(refresh));
  const warning = await until(() => weather(owner)?.warning, 'full storm warning');
  // Subtracting two fractional performance timestamps can leave a sub-nanosecond residue.
  assert.ok(Math.abs(warning.impactInMs - 3000) < 1e-6);
  clearInterval(refresh);
  host.send({ type: 'world_workshop', action: 'stop', requestId: 'stop1', runId });
  await until(() => !roomState(owner)?.shared && monsters(owner)?.length === 0 &&
    weather(owner)?.phase === 'clear' && weather(host)?.phase === 'clear', 'member stopped shared run');
  assert.equal(weather(owner).warning, null);
  assert.ok(weather(owner).phaseRemainingMs > 0 && weather(owner).phaseRemainingMs <= 45_000);
  host.send(motion);
  host.send({ ...settlement, mobId: survivor.id });
  host.send({ ...damage, workshopMobId: survivor.id, targetId: owner.init.selfId });
  host.send({ type: 'projectile_spawn', workshopMobId: survivor.id, origin: survivor });
  host.send({ ...night, timeOfDay: 0.74 });
  await until(() => owner.latest('time_sync')?.timeOfDay === 0.74, 'late motion processed');
  assert.deepEqual(owner.latest('mobs_sync').mobs, []);
  assert.equal(owner.latest('projectile_spawn'), undefined);
  assert.equal(owner.messages.filter(m => m.type === 'combat_state' && m.healing).length, 1);
  assert.equal(owner.messages.filter(m => m.type === 'player_damaged_by_mob').length, 1);
  assert.equal(owner.latest('mob_killed'), undefined);
  assert.equal(owner.latest('weather_impact'), undefined);
});

test('MW2-09 | closing the author socket restores natural weather and removes the wave for remaining members', async t => {
  const { host, owner } = await activate(t);
  owner.socket.close();
  await until(() => roomState(host)?.shared === null && monsters(host)?.length === 0 &&
    weather(host)?.phase === 'clear', 'disconnect cleanup');
  assert.equal(weather(host).warning, null);
  assert.equal(host.latest('mob_killed'), undefined);
});

test('MW2-03/06 | only a tracked natural enemy yields a private material, even when the kill packet claims another source', async t => {
  const { host, owner } = await activate(t);
  const actor = owner.init.selfId;
  const natural = { id: 'mob_wild', typeKey: 'patrolZombie', hp: 60, state: 'patrol', ...meadow,
    x: meadow.x - 2, workshopSource: 'natural' };
  const spawner = { ...natural, id: 'mob_test', workshopSource: 'other' };
  host.send({ type: 'mobs_sync', mobs: [natural, spawner] });
  const death = mob => ({ type: 'mob_killed', mobId: mob.id, typeKey: mob.typeKey,
    attackerId: actor, workshopSource: 'natural', x: 0, y: 0, z: 0 });
  host.send(death(spawner));
  await until(() => owner.latest('mob_killed')?.mobId === spawner.id, 'ordinary spawner settlement');
  assert.equal(owner.messages.some(m => m.type === 'world_workshop' && m.drops?.length), false);
  host.send(death(natural));
  host.send(death(natural));
  const drops = await until(() => owner.messages.findLast(m => m.type === 'world_workshop' && m.drops?.length)?.drops,
    'private natural-enemy material');
  assert.equal(drops.length, 1);
  const [{ x, y, z, item, amount }] = drops;
  assert.deepEqual({ x, y, z, item, amount }, { x: natural.x, y: natural.y, z: natural.z, item: 'coal', amount: 1 });
  assert.equal(host.messages.some(m => m.type === 'world_workshop' && m.drops?.length), false);
  assert.equal(owner.messages.filter(m => m.type === 'mob_killed' && m.mobId === natural.id).length, 1);
});

test('MW2-08/09 | survival rejects shared spawn and weather even for an authenticated simulation host', async t => {
  const { login } = await fixture(t, { worldModes: '{"default":"survival"}' });
  const account = await login('enc_survive');
  const peer = await account.connect(await account.enter(), caps);
  assert.equal(peer.init.worldMode, 'survival');
  assert.equal(peer.init.worldRulesV2, true);
  peer.send({ type: 'player_update', ...meadow, isActive: true, isDead: false, weatherActive: true });
  for (const entry of cards.slice(0, 2)) {
    const requestId = 'start-' + entry.effect.kind;
    peer.send({ type: 'world_workshop', action: 'start', name: '生存测试', cards: [entry], requestId });
    const response = await until(() => peer.messages.find(m => m.requestId === requestId), 'survival restriction');
    assert.match(response.message, /生存房/);
    assert.equal(response.proposal, null);
    assert.equal(response.shared, null);
    assert.equal(response.ownRun, null);
  }
  assert.equal(monsters(peer), undefined);
  assert.notEqual(weather(peer)?.phase, 'storm');
});
