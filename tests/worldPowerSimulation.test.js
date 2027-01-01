import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { createRoomCombat } from '../scripts/server/roomCombat.js';
import { createRoomEncounters } from '../scripts/server/worldEncounters.js';
import { blockEvent } from '../scripts/worldWorkshop/events.js';
import { createSoloEncounters } from '../scripts/worldWorkshop/soloEncounters.js';

const teleport = { kind: 'teleport', distance: 12 };
const rewind = { kind: 'rewind', seconds: 1 };
const wolf = { kind: 'transform', form: 'wolf', duration: 3 };
const cards = [teleport, rewind, wolf].map(part => ({ effect: { kind: 'potion', effects: [part] } }));
const start = { x: 160, y: 14.25, z: 160 };
const runId = 'approved';

function solo() {
  const edits = new Map(), messages = [];
  const set = (x, y, z, id) => edits.set([x, y, z].join(), id);
  const world = { chunkSize: { height: 32 }, getTerrainBlockId(x, y, z) {
    const key = [x, y, z].join();
    return edits.has(key) ? edits.get(key) : (y === 12 ? 3 : 0);
  } };
  const aim = new Vector3(0, 0, 1);
  const player = { position: { ...start }, camera: { getWorldDirection: out => out.copy(aim) },
    isActive: true, health: 70, maxHealth: 100, inventory: { coal: 2 } };
  let clock = 0;
  const encounters = createSoloEncounters({ player, mobManager: { world }, now: () => clock,
    onPower(msg) {
      messages.push(msg);
      if (msg.position) Object.assign(player.position, msg.position);
      if (msg.health) player.health = msg.health;
    }
  });
  const at = time => { clock = time; encounters.tick(); };
  const apply = part => encounters.apply(part, { runId });
  encounters.beginPowers(runId, cards);
  return { player, aim, messages, encounters, world, set, at, apply };
}

test('WP-2 | facing follows the camera, stops before feet/head walls, sweeps diagonal corners', () => {
  for (const y of [13, 14]) {
    const { aim, player, set, apply } = solo();
    aim.set(-0.5, 0.9, 0);
    set(155, y, 160, 3);
    assert.ok(apply(teleport).ok);
    assert.deepEqual(player.position, { ...start, x: 156 });
  }
  const { aim, player, messages, set, apply } = solo();
  aim.set(1, 0, 1);
  set(160, 13, 161, 3);
  assert.equal(apply(teleport).ok, false);
  assert.deepEqual(messages, []);
  set(160, 13, 161, 0);
  assert.ok(apply(teleport).ok);
  assert.ok(Math.abs(Math.hypot(player.position.x - 160, player.position.z - 160) - 12) < 1e-8);
});

test('WP-2 | reject void, unsafe floor, unloaded terrain and protected crossings; keep farthest safe cell', () => {
  const { player, world, set, apply, at } = solo();
  set(160, 12, 172, 0);
  set(160, 12, 171, 13); // cactus
  set(160, 12, 170, 33); // carpet without a valid floor
  assert.ok(apply(teleport).ok);
  assert.deepEqual(player.position, { ...start, z: 169 });
  at(1000);
  set(160, 14, 170, null);
  assert.equal(apply(teleport).ok, false);
  player.position = { ...start, x: 32, z: 25 };
  assert.equal(apply(teleport).ok, false);
  player.position = { ...start };
  world.params = { terrain: { waterOffset: 12 } };
  assert.equal(apply(teleport).ok, false);
  assert.deepEqual(player.position, start);
});

test('WP-2 | solo restores position and HP only, shares one motion lock and rechecks historical air', () => {
  const { player, messages, set, apply, at } = solo();
  assert.match(apply(rewind).message, /历史不足/);
  assert.ok(apply(teleport).ok);
  player.health = 50;
  player.inventory.coal = 8;
  at(999);
  assert.equal(apply(rewind).ok, false);
  at(1000);
  set(160, 14, 160, 3);
  assert.equal(apply(rewind).ok, false);
  assert.equal(player.health, 50);
  set(160, 14, 160, 0);
  assert.ok(apply(rewind).ok);
  assert.deepEqual(player.position, start);
  assert.equal(player.health, 70);
  assert.equal(player.inventory.coal, 8);
  assert.equal(apply(teleport).ok, false);
  assert.deepEqual(messages.map(m => m.kind), ['teleport', 'rewind']);
});

test('WP-2 | rolling ten-second history, unsafe samples, deaths and fresh runs', () => {
  const { player, encounters, apply, at } = solo();
  for (let i = 1; i <= 100; i++) {
    player.position.x = 160 + i;
    player.position.y = i === 95 ? 15 : start.y;
    player.health = i;
    at(i * 200);
  }
  assert.match(apply(rewind).message, /不安全/);
  assert.ok(apply({ ...rewind, seconds: 10 }).ok);
  assert.deepEqual(player.position, { ...start, x: 210 });
  assert.equal(player.health, 50);
  player.isDead = true;
  player.health = 0;
  at(20_100);
  assert.equal(apply(rewind).ok, false);
  player.isDead = false;
  player.health = 5;
  at(21_000);
  assert.match(apply(rewind).message, /历史不足/);
  at(22_000);
  encounters.stop(runId);
  assert.equal(apply(rewind).ok, false);
  encounters.beginPowers(runId, cards);
  assert.match(apply(rewind).message, /历史不足/);
  assert.equal(player.health, 5);
});

function roomFixture() {
  let clock = 0;
  const sent = [], published = [], sync = [];
  const room = { worldMode: 'freeplay', blockChanges: new Map(), profiles: new Map(), players: new Map(),
    worldRules: { playing: p => p.isActive && !p.workshopPaused && !p.isDead } };
  const sendJson = (id, msg) => sent.push({ id, ...msg });
  const publishPlayer = p => published.push([p.id, p.workshopForm, p.workshopMotionId]);
  room.combatRuntime = createRoomCombat({ room, sendJson, publishPlayer, activeOwner: p => p.id, saveRoom: () => true });
  room.encounters = createRoomEncounters(room, { sendJson, publishPlayer, now: () => clock,
    onRewind: p => sync.push([p.id, p.hp, p.z]) });
  function add(id, hp, x) {
    const p = { ...start, x, id, socket: id, joined: true, yaw: 0, combatSupported: true, worldPowers: true, isActive: true };
    room.players.set(id, p);
    room.profiles.set(id, { health: hp, inventory: { coal: 7 } });
    room.combatRuntime.loadPlayer(p, room.profiles.get(id));
    return p;
  }
  const owner = add('owner', 45, 165);
  const guest = add('guest', 80, 160);
  for (const { x } of [owner, guest]) for (let z = 160; z <= 184; z++) {
    for (const y of [12, 13, 14]) room.blockChanges.set([x, y, z].join(), { blockId: y === 12 ? 3 : 0 });
  }
  const apply = (player, part, event) => room.encounters.apply(part, { player, runId, event });
  const at = time => { clock = time; room.encounters.tick(); };
  room.encounters.beginPowers(runId, cards);
  return { owner, guest, room, sent, published, sync, apply, at };
}

test('WP-3 | only the entering visitor receives an area effect and landing on a second gate cannot chain', () => {
  const { owner, guest, sent, published, apply, at } = roomFixture();
  const effect = { kind: 'block', name: '星门', shape: 'ring', color: '#113366',
    delay: 0, duration: 0, rest: 0, radius: 1, effects: [teleport, wolf] };
  for (const z of [160, 172]) {
    const event = blockEvent({ id: z, x: 160, y: 12, z, action: 'place', before: 0, after: 3 });
    assert.ok(apply(owner, effect, event).ok);
  }
  at(0);
  assert.deepEqual([owner.z, owner.workshopForm, owner.workshopMotionId], [160, undefined, undefined]);
  assert.deepEqual([guest.z, guest.workshopForm, guest.workshopMotionId], [172, 'wolf', 1]);
  assert.ok(sent.filter(m => m.type === 'workshop_power').every(m => m.id === guest.id));
  assert.deepEqual(published.map(([id]) => id), ['guest', 'guest']);
  at(1000);
  assert.equal(guest.z, 172);
  assert.ok(apply(guest, teleport).ok);
  assert.equal(guest.workshopMotionId, 2);
});

test('WP-3 | room rewind syncs absolute combat HP in both directions, isolated by actor and version', () => {
  const { owner, guest, room, sent, sync, apply, at } = roomFixture();
  owner.hp = 90;
  guest.hp = 20;
  guest.z = owner.z = 164;
  at(1000);
  for (const p of [owner, guest]) assert.ok(apply(p, rewind).ok);
  assert.deepEqual(sync, [['owner', 45, 160], ['guest', 80, 160]]);
  assert.deepEqual(sent.filter(m => m.rewind).map(m => [m.id, m.hp, m.version, m.hit]),
    [['owner', 45, 2, undefined], ['guest', 80, 2, undefined]]);
  assert.deepEqual(sent.filter(m => m.kind === 'rewind').map(m => [m.motionId, m.position.x, m.health]),
    [[1, 165, undefined], [1, 160, undefined]]);
  assert.deepEqual(room.profiles.get('owner'), { health: 45, inventory: { coal: 7 } });
  assert.equal(room.combatRuntime.workshopDamage(owner, 20, '棘'), true);
  owner.hp = 1;
  assert.equal(room.combatRuntime.workshopDamage(owner, 20, '棘'), true);
  assert.equal(apply(owner, rewind).ok, false);
  assert.equal(room.combatRuntime.rewindPlayer(owner, 100), false);
  assert.equal(owner.hp, 0);
});

test('WP-3/4 | latest form replaces the old, ticks once per second and restores on expiry, death or stop', () => {
  const { guest, sent, published, apply, room, at } = roomFixture();
  assert.ok(apply(guest, wolf).ok);
  at(999);
  at(1000);
  at(1500);
  assert.ok(apply(guest, { ...wolf, form: 'rabbit', duration: 2 }).ok);
  room.encounters.stop('unrelated');
  at(3000);
  assert.equal(guest.workshopForm, 'rabbit');
  at(3500);
  assert.deepEqual(sent.map(m => [m.form, m.remaining, Boolean(m.message)]), [
    ['wolf', 3, true], ['wolf', 2, false], ['rabbit', 2, true], ['rabbit', 1, false], [null, 0, true]
  ]);
  assert.deepEqual(published.map(row => row[1]), ['wolf', 'rabbit', null]);
  assert.ok(apply(guest, { ...wolf, form: 'cat' }).ok);
  guest.isDead = true;
  at(3600);
  assert.equal(guest.workshopForm, null);
  guest.isDead = false;
  assert.ok(apply(guest, wolf).ok);
  room.encounters.stop(runId);
  assert.equal(guest.workshopForm, null);
  assert.equal(apply(guest, wolf).ok, false);
});

test('WP-3 | no application in survival, on old clients, during pause, or after leaving', () => {
  const { owner, room, sent, apply } = roomFixture();
  room.worldMode = 'survival';
  assert.equal(apply(owner, wolf).ok, false);
  room.worldMode = 'freeplay';
  for (const [key, value] of [['worldPowers', false], ['workshopPaused', true], ['joined', false]]) {
    const before = owner[key];
    owner[key] = value;
    assert.equal(apply(owner, teleport).ok, false);
    owner[key] = before;
  }
  room.players.delete(owner.id);
  assert.equal(apply(owner, wolf).ok, false);
  assert.deepEqual(sent, []);
});
