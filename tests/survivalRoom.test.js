import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { CARPET_BLOCK_ID, CARPET_TOP, carpetHealing, isStandingOnCarpet } from '../scripts/carpetRules.js';
import { attachMultiplayerWebSocket } from '../scripts/server/mpServerPlugin.js';
import { TNT_BLOCK_ID } from '../scripts/tntState.js';

const wallId = 34;
const carpet = { x: 8, y: 20, z: -12 };
const sentry = { x: 9, y: 21, z: -12, blockId: 3 };
const matches = (cell, id = cell.blockId) => msg =>
  msg.x === cell.x && msg.y === cell.y && msg.z === cell.z && msg.blockId === id;
const hasHealing = ({ msgs }) => msgs.some(msg => msg.type === 'combat_state' && msg.healing);

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'mc-survival-'));
  const file = join(dir, 'room_survival.json');
  await writeFile(file, JSON.stringify({
    blocks: [[carpet.x, carpet.y - 1, carpet.z, 3], [carpet.x, carpet.y, carpet.z, CARPET_BLOCK_ID]],
    profiles: { ALICE: { inventory: { carpet: 14, leaves: 1, tree: 2, stone: 2, arrow: 4 } } },
    personalScores: { BOB: 100 }
  }));
  const sockets = new Set();
  let server;
  const start = async () => {
    server = createServer();
    attachMultiplayerWebSocket(server, { saveDir: dir });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  };
  const stop = async () => {
    await Promise.all([...sockets].map(socket => socket.readyState >= 2 ? null : new Promise(resolve => {
      socket.addEventListener('close', resolve, { once: true });
      socket.close();
    })));
    sockets.clear();
    if (server?.listening) await new Promise(resolve => server.close(resolve));
  };
  await start();
  t.after(async () => {
    await stop();
    await rm(dir, { recursive: true, force: true });
  });

  return {
    async connect(name, token, legacy = false, position) {
      const socket = new WebSocket(`ws://127.0.0.1:${server.address().port}/mp-ws?room=survival`);
      const msgs = [];
      sockets.add(socket);
      socket.addEventListener('message', ({ data }) => msgs.push(JSON.parse(data)));
      const send = (type, fields = {}) => socket.send(JSON.stringify({ ...fields, type }));
      async function next(type, filter = () => true, timeout = 4000) {
        const deadline = Date.now() + timeout;
        while (Date.now() < deadline) {
          const index = msgs.findIndex(msg => msg.type === type && filter(msg));
          if (index !== -1) return msgs.splice(index, 1)[0];
          await delay(10);
        }
        assert.fail(`${name} missing ${type}. Recent messages: ${JSON.stringify(msgs.slice(-4)).slice(0, 900)}`);
      }
      await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }));
      send('join', { name, saveSession: token, profileSaveSessions: true, combatSupported: true,
        retrySafeSaveSessions: true, arenaSupported: !legacy, carpetSupported: !legacy, salvageSupported: !legacy,
        durableDoorDrops: !legacy, ...position });
      const init = await next('init');
      const pose = (cell, fields = {}) => send('player_update', {
        ...cell, combatVersion: init.combat.version, isActive: true, isDead: false, hp: 100, ...fields
      });
      const close = () => new Promise(resolve => {
        socket.addEventListener('close', resolve, { once: true });
        socket.close();
      });
      return { init, msgs, send, next, pose, close };
    },
    read: async () => JSON.parse(await readFile(file, 'utf8')),
    restart: async () => { await stop(); await start(); },
    async failWrites(fn) {
      const held = file + '.held';
      await rename(file, held);
      await mkdir(file);
      try { return await fn(); }
      finally { await rm(file, { recursive: true }); await rename(held, file); }
    }
  };
}

test('salvage survives write failure, concurrent stale inventory, replay and restart', async t => {
  const room = await fixture(t);
  const alice = await room.connect('Alice');
  const base = { name: 'Alice', saveSession: alice.init.saveSession, inventory: alice.init.savedProfile.inventory,
    salvageLedger: {}, health: 100, combatVersion: alice.init.combat.version };
  const run = (player, id, saveSequence, key, quantity) => {
    player.send('craft_salvage', { ...base, id, saveSequence, key, quantity });
    return player.next('salvage_result', msg => msg.id === id);
  };

  assert.equal((await run(alice, 'no-refund', 1, 'arrow', 2)).reason, 'empty');
  assert.equal((await room.failWrites(() => run(alice, 'batch', 1, 'carpet', 10))).reason, 'save_failed');
  assert.equal((await room.read()).profiles.ALICE.inventory.carpet, 14);
  const first = run(alice, 'batch', 1, 'carpet', 10);
  const stale = run(alice, 'concurrent', 2, 'carpet', 10);
  assert.deepEqual((await first).salvageLedger, { carpet: -10, leaves: 7 });
  assert.equal((await stale).reason, 'stock');
  assert.equal((await run(alice, 'batch', 1, 'carpet', 10)).ok, true);
  const arrows = await run(alice, 'arrows', 3, 'arrow', 4);
  assert.equal(arrows.arrows, 0);
  assert.deepEqual(arrows.salvageLedger, { arrow: -4, carpet: -10, leaves: 7, tree: 1, stone: 1 });
  await room.restart();
  const restored = await room.connect('Alice', alice.init.saveSession);
  assert.equal((await run(restored, 'arrows', 3, 'arrow', 4)).ok, true);
  const { inventory } = restored.init.savedProfile;
  assert.deepEqual([inventory.carpet, inventory.leaves, inventory.arrow, inventory.tree, inventory.stone],
    [4, 8, 0, 3, 3]);
});

test('two players build and fight in the arena, clear rounds once and preserve walls and outside edits', async t => {
  const room = await fixture(t);
  const alice = await room.connect('Alice');
  let bob = await room.connect('Bob');
  const legacy = await room.connect('Legacy', undefined, true);
  const { site, round } = alice.init.arena;
  assert.deepEqual(bob.init.arena, { site, round });
  assert.equal(legacy.init.arena, undefined);
  assert.equal(legacy.init.blocks.some(edit => edit.blockId === wallId || edit.blockId === CARPET_BLOCK_ID), false);
  assert.ok(alice.init.blocks.some(edit => edit.blockId === wallId));

  const inA = { x: site.x + 12, y: site.y + 2.25, z: site.z + 10 };
  const inB = { ...inA, z: inA.z + 2 };
  const wall = { x: site.x, y: site.y + 1, z: site.z + 3 };
  const buildA = { x: inA.x + 3, y: site.y + 1, z: inA.z, blockId: 3 };
  const buildB = { ...buildA, z: buildA.z + 1, blockId: TNT_BLOCK_ID };
  const outside = { ...inA, x: site.x - 3 };

  alice.send('block_change', sentry);
  await bob.next('block_change', matches(sentry));
  alice.pose(inA, { slot: 9, pitch: -0.2, swingSeq: 1, arenaRound: round });
  bob.pose(inB, { hp: 10, arenaRound: round });
  assert.equal((await alice.next('arena_presence')).inside, true);
  assert.equal((await bob.next('arena_presence')).inside, true);
  alice.send('combat_toggle', { enabled: false });
  const forced = await alice.next('combat_toggle');
  assert.equal(forced.arenaInside, true);
  assert.equal(forced.enabled, false);

  alice.send('block_change', { ...wall, blockId: 0, arenaRound: round });
  await alice.next('block_change', matches(wall, wallId));
  alice.send('block_change', { ...buildA, arenaRound: round });
  bob.send('block_change', { ...buildB, arenaRound: round });
  await bob.next('block_change', matches(buildA));
  await alice.next('block_change', matches(buildB));

  bob.pose(outside, { hp: 0, isDead: true, arenaRound: round });
  assert.equal((await bob.next('arena_presence')).inside, false);
  await alice.next('player_state', ({ player }) => player.id === bob.init.selfId && player.isDead);
  alice.send('request_sync', { name: 'Alice' });
  const unreset = await alice.next('sync_snapshot');
  assert.equal(unreset.arena.round, round);
  assert.ok([buildA, buildB].every(build => unreset.blocks.some(matches(build))));
  assert.equal(alice.msgs.some(msg => msg.type === 'arena_reset'), false);

  const oldBob = bob;
  await oldBob.close();
  await alice.next('player_leave', msg => msg.id === oldBob.init.selfId);
  bob = await room.connect('Bob', oldBob.init.saveSession, false, inB);
  assert.equal(bob.init.saveSessionResumed, true);
  assert.notEqual(bob.init.selfId, oldBob.init.selfId);
  assert.deepEqual(bob.init.arena, { site, round });
  assert.equal(bob.init.combat.arenaInside, true);
  assert.ok([buildA, buildB].every(build => bob.init.blocks.some(matches(build))));
  bob.pose(inB, { hp: 10, arenaRound: round });
  await alice.next('player_state', ({ player }) => player.id === bob.init.selfId && player.hp === 10);
  bob.send('combat_toggle', { enabled: false });
  assert.equal((await bob.next('combat_toggle')).arenaInside, true);

  await room.failWrites(async () => {
    alice.send('combat_melee', { arenaRound: round });
    assert.equal((await alice.next('combat_notice')).reason, 'save_failed');
  });
  await delay(450);
  alice.pose(inA, { slot: 9, pitch: -0.2, swingSeq: 2, arenaRound: round });
  alice.send('combat_melee', { arenaRound: round });
  const reset = await alice.next('arena_reset');
  assert.equal(reset.round, round + 1);
  assert.deepEqual(reset.edits.map(({ z }) => z).sort(), [buildA.z, buildB.z].sort());
  assert.equal((await bob.next('arena_reset')).round, round + 1);
  assert.equal((await bob.next('combat_state', msg => msg.dead)).points, -10);

  alice.send('block_change', { ...buildA, arenaRound: round });
  await alice.next('block_change', matches(buildA, 0));
  alice.send('block_change', { ...buildA, arenaRound: round + 1 });
  await bob.next('block_change', matches(buildA));
  alice.pose(inA, { hp: 0, isDead: true, arenaRound: round });
  await delay(90);
  assert.equal(alice.msgs.some(msg => msg.type === 'arena_reset'), false);
  alice.pose(inA, { arenaRound: round + 1 });
  alice.pose(inA, { hp: 0, isDead: true, arenaRound: round + 1 });
  const secondReset = await alice.next('arena_reset');
  assert.equal(secondReset.round, round + 2);
  assert.deepEqual(secondReset.edits, [{ x: buildA.x, y: buildA.y, z: buildA.z, blockId: 0 }]);
  for (const cleared of [reset, secondReset]) {
    assert.ok(cleared.edits.every(edit => edit.blockId === 0));
    assert.deepEqual(cleared.tnt.drops, []);
    assert.deepEqual(cleared.tnt.fuses, []);
  }
  assert.equal(alice.msgs.some(msg => msg.type === 'tnt_exploded'), false);
  const clearedWorld = await room.read();
  assert.deepEqual(clearedWorld.tnt.drops, []);
  assert.deepEqual(clearedWorld.doorDrops, []);
  assert.equal(clearedWorld.profiles.ALICE.inventory.carpet, alice.init.savedProfile.inventory.carpet);

  alice.pose(outside, { arenaRound: round + 2 });
  assert.equal((await alice.next('arena_presence', msg => !msg.inside)).inside, false);
  alice.send('combat_toggle', { enabled: false });
  assert.equal((await alice.next('combat_toggle')).enabled, false);
  await room.restart();
  const restored = await room.connect('Alice', alice.init.saveSession);
  assert.equal(restored.init.arena.round, round + 2);
  assert.ok(restored.init.blocks.some(matches(sentry)));
  assert.ok(restored.init.blocks.some(matches(wall, wallId)));
  assert.ok(restored.init.blocks.some(matches(buildA, 0)));
  assert.equal((await room.read()).personalScores.ALICE, 10);
});

test('carpet grants one server-authoritative health point after a continuous second', async t => {
  const room = await fixture(t);
  const alice = await room.connect('Alice');
  const bob = await room.connect('Bob');
  const feetPose = { ...carpet, y: carpet.y + CARPET_TOP + 1.75 };
  alice.pose(feetPose, { hp: 80 });
  await delay(480);
  alice.pose({ ...feetPose, y: feetPose.y + 0.8 }, { hp: 80 });
  await delay(85);
  assert.equal(alice.msgs.some(msg => msg.type === 'combat_state' && msg.healing), false);
  alice.pose(feetPose, { hp: 80 });
  await delay(550);
  assert.equal(alice.msgs.some(msg => msg.type === 'combat_state' && msg.healing), false);
  const healed = await alice.next('combat_state', msg => msg.healing);
  assert.equal(healed.hp, 81);
  assert.equal((await bob.next('player_state', msg => msg.player.id === alice.init.selfId && msg.player.hp === 81)).player.hp, 81);
  alice.pose({ ...feetPose, x: feetPose.x + 2 }, { hp: 81, combatVersion: healed.version });
  await delay(1100);
  assert.equal(alice.msgs.some(msg => msg.type === 'combat_state' && msg.healing), false);
});

test('one same-room reconnect resets carpet healing with both players inside the arena', async t => {
  const room = await fixture(t);
  const alice = await room.connect('Alice');
  const bob = await room.connect('Bob');
  const { site, round } = alice.init.arena;
  const covered = { x: site.x + 8, y: site.y + 1, z: site.z + 8, blockId: CARPET_BLOCK_ID };
  const feetPose = { x: covered.x, y: covered.y + CARPET_TOP + 1.75, z: covered.z };
  bob.pose({ ...feetPose, z: covered.z + 2 }, { arenaRound: round });
  alice.pose(feetPose, { hp: 80, arenaRound: round });
  assert.equal((await bob.next('arena_presence')).inside, true);
  assert.equal((await alice.next('arena_presence')).inside, true);
  alice.send('block_change', { ...covered, arenaRound: round });
  await bob.next('block_change', matches(covered));
  await delay(600);
  assert.equal(hasHealing(alice), false);

  await alice.close();
  await bob.next('player_leave', msg => msg.id === alice.init.selfId);
  const returned = await room.connect('Alice', alice.init.saveSession, false, feetPose);
  assert.equal(returned.init.saveSessionResumed, true);
  assert.equal(returned.init.combat.arenaInside, true);
  assert.deepEqual(returned.init.arena, { site, round });
  assert.ok(returned.init.blocks.some(matches(covered)));
  returned.pose(feetPose, { hp: 80, arenaRound: round });
  const hpSeenByBob = hp => bob.next('player_state', ({ player }) => player.id === returned.init.selfId && player.hp === hp);
  await hpSeenByBob(80);
  await delay(520);
  assert.equal(hasHealing(returned), false, 'the pre-disconnect 0.6 seconds are discarded');
  const healed = await returned.next('combat_state', msg => msg.healing);
  assert.equal(healed.hp, 81);
  assert.equal((await hpSeenByBob(81)).player.hp, 81);
});

test('carpet timing is continuous across adjacent covered cells and resets in the air', () => {
  const y = 12;
  const position = { x: 2.49, z: 8, y: y + CARPET_TOP + 1.75 };
  const get = (x, by, z) => by === y && z === 8 && [2, 3].includes(x) ? CARPET_BLOCK_ID : 0;
  assert.equal(isStandingOnCarpet(get, position, 1.75), true);
  assert.equal(isStandingOnCarpet(get, { ...position, x: 2.51 }, 1.75), true);
  assert.equal(isStandingOnCarpet(get, { ...position, y: position.y + 0.05 }, 1.75), false);
  assert.deepEqual(carpetHealing(0, 990, true), { remainingMs: 990, points: 0 });
  assert.deepEqual(carpetHealing(990, 200, false), { remainingMs: 0, points: 0 });
  assert.deepEqual(carpetHealing(990, 2010, true), { remainingMs: 0, points: 3 });
});
