import test from 'node:test';
import assert from 'node:assert/strict';
import { WeatherSchedule } from '../scripts/weatherSchedule.js';
import { createRoomEncounters } from '../scripts/server/worldEncounters.js';
import { encounterBlocked, encounterZones, findEncounterSpawns } from '../scripts/worldWorkshop/encounterTerrain.js';
import { TORCH_BLOCK_ID } from '../scripts/inventoryModel.js';

const spawn = { kind: 'spawn', mob: 'patrolZombie', amount: 3 };
const storm = { kind: 'weather', phase: 'storm', duration: 20 };
const spot = () => ({ x: 0, z: 0 });
const player = { id: 'owner', x: 160, y: 7.25, z: 160, joined: true };
const context = { player, runId: 'run1' };

function setup(limits = {}) {
  let clock = 1000;
  const schedule = new WeatherSchedule();
  const messages = [], changes = [];
  const room = {
    weather: { schedule }, dayNight: { dayCount: 1 },
    players: new Map([[player.id, player]]), homes: { plots: [] },
    blockChanges: { get: key => ({ blockId: Number(key.split(',')[1]) <= 5 ? 3 : 0 }) }
  };
  const e = createRoomEncounters(room, {
    limits, now: () => clock, random: () => 0.5, sendJson: (_, message) => messages.push(message),
    weatherChanged: () => changes.push(schedule.snapshot())
  });
  return { room, e, schedule, messages, changes, advance: ms => { clock += ms; e.tick(); } };
}

test('bounded search obeys every player, room distance, partial success and static/dynamic protection', () => {
  const { room, e, messages } = setup();
  const second = { ...player, id: 'second', x: 149 };
  room.players.set(second.id, second);
  assert.equal(e.apply(spawn, context).ok, true);
  assert.equal(messages.length, 2);
  const batch = messages[0].mobs;
  assert.equal(batch.length, 3);
  for (const m of batch) {
    assert.ok(Math.hypot(m.x - player.x, m.z - player.z) <= 16);
    for (const p of room.players.values()) assert.ok(Math.hypot(m.x - p.x, m.z - p.z) >= 6);
    assert.equal(m.y, 5.5);
  }
  const { id, x, z } = batch[0];
  assert.equal(e.canAttack(id, player), true);
  room.homes.plots.push({ x, z });
  assert.equal(e.canAttack(id, player), false);
  e.tick();
  assert.ok(!messages.at(-1).mobs.some(m => m.id === id));
  const zones = encounterZones({ arena: { site: { x: 300, y: 6, z: 300 } }, homes: room.homes });
  for (const target of [{ x: 32, z: 32 }, { x: 32, z: -216 }, { x: 301, z: 315 }, { x, z }]) {
    assert.ok(encounterBlocked(zones, target));
  }
  assert.ok(encounterBlocked(zones, { x: x + 14, z }, undefined, 4));
  assert.ok(!encounterBlocked(zones, { x: x + 15, z }, undefined, 4));
  assert.ok(encounterBlocked(zones, { x: x - 20, z }, { x: x + 20, z }));
});

test('unsafe terrain, lit enclosed rooms and blocked bodies are rejected within sixteen attempts', () => {
  let attempts = 0;
  const world = { chunkSize: { height: 32 } };
  function find(getTerrainBlockId, mob = 'patrolZombie') {
    world.getTerrainBlockId = getTerrainBlockId;
    attempts = -1; // Rotation does not consume a candidate.
    return findEncounterSpawns({ world, player, players: [player], occupied: [], zones: [], mob,
      count: 3, random: () => { attempts++; return 0.5; } });
  }
  const isolated = (x, z) => x === 149 && z === 160;
  const room = torch => (x, y, z) => !isolated(x, z) || y < 6 || y >= 8 ? 3 : y === 6 ? torch : 0;
  assert.equal(find(room(0)).length, 1);
  assert.equal(attempts, 16);
  assert.equal(find(room(TORCH_BLOCK_ID)).length, 0);
  assert.equal(find(room(0), 'ironWarden').length, 0);
  assert.equal(find((_x, y) => y <= 4 ? 3 : 0).length, 0);
  assert.equal(find(() => null).length, 0);
  assert.equal(find((_x, y) => y <= 5 ? 13 : 0).length, 0);
  const { room: singleRoom, e, messages } = setup();
  const floor = room(0);
  singleRoom.blockChanges.get = key => ({ blockId: floor(...key.split(',').map(Number)) });
  assert.match(e.apply(spawn, context).message, /1 只.*安全位置不足/);
  assert.equal(messages[0].mobs.length, 1);
});

test('one batch per room, cap across runs and host changes, expiry, stale death and stop', () => {
  const { e, messages, room, advance } = setup();
  assert.ok(e.apply(spawn, context).ok);
  const first = messages.at(-1).mobs;
  assert.equal(e.apply(spawn, { ...context, runId: 'run2' }).ok, false);
  advance(29_999);
  assert.equal(e.apply(spawn, context).ok, false);
  advance(1);
  assert.match(e.apply(spawn, { ...context, runId: 'run2' }).message, /1 只.*上限/);
  room.hostId = 'second';
  assert.equal(e.state().mobs, 4);
  const victim = { mobId: first[0].id, typeKey: spawn.mob };
  assert.equal(e.kill({ ...victim, typeKey: 'boneArcher' }), null);
  assert.equal(e.kill(victim).workshopSource, 'workshop');
  assert.equal(e.kill(victim), null);
  assert.equal(e.filterMobs(first).length, 2);
  advance(15_000);
  assert.equal(e.state().mobs, 1);
  assert.deepEqual(e.filterMobs(first), []);
  e.stop('run1');
  assert.equal(e.state().mobs, 1);
  e.stop('run2');
  assert.equal(e.state().mobs, 0);
  assert.deepEqual(messages.at(-1).mobs, []);
  assert.equal(e.apply(spawn, context).ok, false);
});

test('night cap includes ordinary mobs and settlement uses the recorded source, never a kill packet override', () => {
  const { e } = setup();
  const natural = { id: 'mob_A', x: 50, y: 6.5, z: 50, typeKey: 'patrolZombie', workshopSource: 'natural' };
  const list = Array.from({ length: 6 }, (_, i) => ({ ...natural, id: 'mob_' + i, workshopSource: 'other' }));
  e.filterMobs([natural, ...list]);
  assert.match(e.apply(spawn, context).message, /上限/);
  assert.equal(e.kill({ mobId: natural.id, typeKey: spawn.mob }).workshopSource, 'natural');
  assert.match(e.apply(spawn, context).message, /1 只/);
  assert.equal(e.kill({ mobId: 'mob_0', typeKey: spawn.mob, workshopSource: 'natural' }).workshopSource, 'other');
  assert.equal(e.kill({ mobId: 'unknown', typeKey: spawn.mob, workshopSource: 'natural' }).workshopSource, 'other');
});

test('storm restores exact natural phase, cancels old warnings, and issues full fresh warnings with unique IDs', () => {
  const schedule = new WeatherSchedule({ initialPhase: 'storm' });
  schedule.advance(100, spot);
  const original = schedule.snapshot();
  assert.ok(original.warning);
  assert.ok(schedule.startWorkshop(storm, 'a'));
  assert.equal(schedule.snapshot().warning, null);
  assert.equal(schedule.advance(2000, spot).impact, null);
  const next = schedule.snapshot().warning;
  assert.ok(next.id > original.warning.id);
  assert.equal(next.impactInMs, 3000);
  assert.equal(schedule.advance(2999, spot).impact, null);
  assert.equal(schedule.advance(1, spot).impact.id, next.id);
  schedule.advance(7000, spot);
  const cancelled = schedule.snapshot().warning;
  assert.ok(cancelled);
  assert.equal(schedule.stopWorkshop('wrong'), false);
  assert.ok(schedule.stopWorkshop('a'));
  assert.deepEqual(schedule.snapshot(), { ...original, warning: null });
  assert.equal(schedule.advance(10_000, spot).impact, null);
  const restored = schedule.snapshot().warning;
  assert.ok(restored.id > cancelled.id);
  assert.equal(restored.impactInMs, 3000);
});

test('weather duration, conflict, stop, wall-clock expiry, 45-second cooldown and rainbow freeze', () => {
  const { e, schedule, changes, advance } = setup();
  schedule.advance(12_000, spot);
  const previous = schedule.snapshot();
  assert.ok(e.apply(storm, context).ok);
  assert.equal(changes.length, 1);
  assert.equal(e.apply(storm, context).ok, false);
  schedule.advance(20_000, spot);
  advance(20_000);
  assert.equal(e.state().weather, null);
  assert.deepEqual(schedule.snapshot(), previous);
  advance(44_999);
  assert.equal(e.apply(storm, context).ok, false);
  advance(1);
  assert.ok(e.apply(storm, context).ok);
  advance(3_000);
  assert.equal(e.state().weather.remaining, 17);
  e.stop('run1');
  assert.equal(e.state().weather, null);
  assert.equal(e.apply(storm, context).ok, false);
  assert.equal(changes.length, 3);
  advance(45_000);
  assert.ok(e.apply(storm, context).ok);
  advance(20_000);
  assert.deepEqual(schedule.snapshot(), previous);
  const rainbow = new WeatherSchedule({ random: () => 0 });
  rainbow.advance(106_000, spot);
  const remaining = rainbow.rainbowMs;
  assert.ok(remaining > 0);
  assert.ok(rainbow.startWorkshop({ phase: 'rain', duration: 10 }, 'rain'));
  assert.equal(rainbow.rainbowMs, 0);
  rainbow.advance(10_250, spot);
  assert.equal(rainbow.rainbowMs, remaining - 250);
});

test('empty room recreation retains cooldowns without restoring the old monsters or weather', () => {
  const limits = {};
  const before = setup(limits);
  assert.ok(before.e.apply(spawn, context).ok);
  assert.ok(before.e.apply(storm, context).ok);
  before.e.stop(context.runId);
  const after = setup(limits);
  assert.deepEqual(after.e.state(), { mobs: 0, weather: null });
  assert.match(after.e.apply(spawn, context).message, /30 秒/);
  assert.match(after.e.apply(storm, context).message, /45 秒/);
  after.advance(45_000);
  assert.ok(after.e.apply(storm, context).ok);
  assert.ok(after.e.apply(spawn, context).ok);
});
