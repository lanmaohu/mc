import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { CARPET_BLOCK_ID, CARPET_TOP, carpetHealing, isStandingOnCarpet } from '../scripts/carpetRules.js';
import { attachMultiplayerWebSocket } from './roomFixture.js';
import { CRAFTING_RECIPES } from '../scripts/craftingRules.js';
import { HOTBAR_KEYS } from '../scripts/inventoryModel.js';
import { TNT_BLOCK_ID } from '../scripts/tntState.js';
import { GLOWSTONE_ID, PEACH_LEAVES_ID } from '../scripts/wildland.js';

const wallId = 34;
const carpet = { x: 8, y: 20, z: -12 };
const sentry = { x: 9, y: 21, z: -12, blockId: 3 };
const matches = (cell, id = cell.blockId) => msg =>
  msg.x === cell.x && msg.y === cell.y && msg.z === cell.z && msg.blockId === id;
const hasHealing = ({ msgs }) => msgs.some(msg => msg.type === 'combat_state' && msg.healing);

async function fixture(t,save={}) {
  const dir = await mkdtemp(join(tmpdir(), 'mc-survival-'));
  const file = join(dir, 'room_survival.json');
  await writeFile(file, JSON.stringify({
    blocks: [[carpet.x, carpet.y - 1, carpet.z, 3], [carpet.x, carpet.y, carpet.z, CARPET_BLOCK_ID]],
    profiles: { ALICE: { inventory: { carpet: 14, leaves: 1, tree: 2, stone: 2, arrow: 4 } } },
    personalScores: { BOB: 100 }, ...save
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

test('peach leaves and glowstone sync between builders and survive restart and legacy inventory saves', async t => {
  const room = await fixture(t);
  const alice = await room.connect('Alice');
  const bob = await room.connect('Bob');
  const placed = [
    { ...sentry, blockId: GLOWSTONE_ID },
    { ...sentry, y: sentry.y + 1, blockId: PEACH_LEAVES_ID }
  ];
  for (const cell of placed) {
    alice.send('block_change', cell);
    await bob.next('block_change', matches(cell));
  }
  const save = async (client, saveSequence, data) => {
    client.send('save_progress', {
      name: 'Alice', saveSession: client.init.saveSession, saveSequence, manual: true,
      health: 100, combatVersion: client.init.combat.version, ...data
    });
    assert.equal((await client.next('save_ack')).ok, true);
  };
  const hotbar = ['glowstone', 'peachLeaves', null, null, null, null, null, null];
  await save(alice, 1, { hotbar, inventory: { ...alice.init.savedProfile.inventory, glowstone: 2, peachLeaves: 3 } });
  await room.restart();
  const returned = await room.connect('Alice', alice.init.saveSession, true);
  assert.deepEqual(returned.init.savedProfile.hotbar, hotbar);
  for (const cell of placed) assert.ok(returned.init.blocks.some(matches(cell)));
  await save(returned, 2, { inventory: { tree: 2 } });
  const restored = (await room.read()).profiles.ALICE;
  assert.deepEqual(restored.hotbar, hotbar);
  assert.equal(restored.inventory.glowstone, 2);
  assert.equal(restored.inventory.peachLeaves, 3);
});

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

  const inA = { x: site.x + 15, y: site.y + 2.25, z: site.z + 10 };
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
  alice.pose(feetPose, { hp: 80, arenaRound: round, entryHotbar: ['carpet'], slot: 1, heldItemKey: 'carpet' });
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

test('all 23 recipes commit a full batch and replay only once, including after restart', async t => {
  const room = await fixture(t);
  const support = { batchCraftSupported: true, armorSupported: true };
  const alice = await room.connect('Alice', undefined, false, support);
  assert.equal(alice.init.batchCraftSupported, true);
  const token = alice.init.saveSession;
  let profile = alice.init.savedProfile;
  const inventory = { ...profile.inventory };
  for (const recipe of CRAFTING_RECIPES) {
    for (const key of Object.keys(recipe.cost)) inventory[key] = 200;
  }
  profile = { ...profile, inventory, hotbar: Array(8).fill(null) };
  let sequence = 0;
  const run = (user, msg) => {
    user.send('craft_batch', msg);
    return user.next('craft_result', r => r.id === msg.id);
  };
  const expected = { ...inventory };
  let last;
  for (const { key, cost, outputCount } of CRAFTING_RECIPES) {
    const request = { ...profile, saveSession: token, saveSequence: ++sequence, quantity: 2, key,
      id: 'batch-' + sequence, delta: { tree: 99999 }, combatVersion: alice.init.combat.version };
    const result = await run(alice, request);
    assert.equal(result.ok, true, key);
    for (const [item, amount] of Object.entries(cost)) expected[item] -= 2 * amount;
    expected[key] += 2 * outputCount;
    assert.deepEqual(await run(alice, request), result);
    assert.equal((await run(alice, { ...request, quantity: 1 })).reason, 'stale');
    const disk = await room.read();
    profile = disk.profiles.ALICE;
    assert.deepEqual(profile.inventory, expected, key);
    assert.equal(profile.arrowCraftCount, 2);
    assert.equal(profile.hotbar.filter(Boolean).every(item => HOTBAR_KEYS.includes(item)), true);
    assert.equal(disk.profileSaveSessions.ALICE.craftReceipt.id, request.id);
    last = request;
  }
  assert.deepEqual(profile.hotbar, ['bed', 'pollution', 'fist', 'ladder', 'torch', 'door', 'tnt', 'carpet']);
  assert.deepEqual(Object.values(profile.armor).filter(Boolean), []);
  await room.restart();
  const bob = await room.connect('Alice', token, false, support);
  assert.equal(bob.init.craftReceipt.id, last.id);
  assert.equal((await run(bob, last)).ok, true);
  assert.deepEqual(bob.init.savedProfile.inventory, expected);
  assert.deepEqual((await room.read()).profiles.ALICE.inventory, expected);
});

test('failed batch rolls back sequence and stock, stale snapshots reconcile without double charging', async t => {
  const room = await fixture(t);
  const a = await room.connect('Alice', undefined, false, { batchCraftSupported: true });
  const base = { ...a.init.savedProfile, saveSession: a.init.saveSession, combatVersion: a.init.combat.version,
    inventory: { ...a.init.savedProfile.inventory, tree: 6, stone: 4, iron: 10, coal: 2 } };
  async function run(id, key, quantity, saveSequence, extra) {
    a.send('craft_batch', { ...base, id, key, quantity, saveSequence, ...extra });
    return a.next('craft_result', r => r.id === id);
  }
  for (const n of [0, -1, 1.5, '2', Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal((await run('bad', 'torch', n, 1)).reason, 'invalid');
  }
  assert.equal((await run('large', 'arrow', 5, 1)).reason, 'materials');
  assert.equal((await run('token', 'arrow', 1, 1, {saveSession: 'old'})).reason, 'not_ready');
  assert.equal((await room.failWrites(() => run('arrows', 'arrow', 4, 1))).reason, 'save_failed');
  assert.equal((await room.read()).profiles.ALICE.inventory.arrow, 4);
  assert.equal((await run('arrows', 'arrow', 4, 1)).arrows, 12);
  assert.equal((await run('over', 'arrow', 1, 2)).reason, 'materials');
  assert.equal((await run('torches', 'torch', 2, 2)).itemCount, 8);
  assert.equal((await run('old', 'torch', 2, 1)).reason, 'stale');
  assert.equal((await run('again', 'torch', 1, 3)).reason, 'materials');
  assert.equal((await room.failWrites(() => run('iron', 'ironHelmet', 2, 3))).reason, 'save_failed');
  assert.equal((await run('iron', 'ironHelmet', 2, 3)).itemCount, 2);
  const { inventory } = (await room.read()).profiles.ALICE;
  assert.deepEqual([inventory.arrow, inventory.tree, inventory.stone, inventory.torch, inventory.ironHelmet, inventory.iron],
    [12, 0, 0, 8, 2, 0]);
});

test('wild discoveries share terrain, verify real positions, save independently and survive server restart', async t=>{
  const room=await fixture(t);
  const args={questsSupported:true};
  const a=await room.connect('Alice',undefined,false,args);
  const b=await room.connect('Bob',undefined,false,args);
  assert.deepEqual(a.init.wildPreserve,['0,-32']);
  assert.deepEqual(a.init.wildPreserve,b.init.wildPreserve);
  const cell={x:-29,z:-22,y:8.25};
  const request=(client,id)=>client.send('quest_action',{action:'wild',request:id,kind:'beetle',x:cell.x,z:cell.z});
  a.pose(cell); b.pose({...cell,x:24});
  request(a,'claim'); request(b,'distant');
  assert.equal((await a.next('quest_ack')).error,'');
  assert.equal((await b.next('quest_ack')).error,'not_ready');
  await a.next('quest_state',m=>m.state.finds?.beetle==='金甲徽章');
  b.pose(cell); request(b,'near');
  assert.equal((await b.next('quest_ack')).error,'');
  await room.restart();
  const back=await room.connect('Alice',undefined,false,args);
  await back.next('quest_state',m=>m.state.finds?.beetle==='金甲徽章');
  assert.deepEqual(back.init.wildPreserve,a.init.wildPreserve);
});

test('both peers can approach all eight discoveries, share weather, host time, ore and grotto edits', async t=>{
  const {WeatherSchedule}=await import('../scripts/weatherSchedule.js');
  const {drawScene}=await import('../scripts/wonders/models.js');
  const {clockSeconds}=await import('../scripts/wonders/rules.js');
  const {naturalWonders}=await import('../scripts/server/combatTerrain.js');
  // Drive a room through rain and thunder without a two-minute sleep.
  const advance=WeatherSchedule.prototype.advance;
  const fast=new WeatherSchedule({random:()=>.2});
  t.mock.method(WeatherSchedule.prototype,'advance',function(dt,spot){
    if(!fast.rainbowMs) {
      for(let i=0;i<106;i++) advance.call(fast,1000,spot);
      Object.defineProperty(this,'rainbowMs',{get:()=>fast.rainbowMs});
      this.snapshot=()=>fast.snapshot();
      return {changed:true};
    }
    return advance.call(fast,dt,spot);
  });
  const room=await fixture(t);
  const args={questsSupported:true};
  const a=await room.connect('Alice',undefined,false,args), b=await room.connect('Bob',undefined,false,args);
  const peers=[a,b];
  for(const c of peers) c.pose({x:27,z:-14,y:13.25});
  const sky=await Promise.all(peers.map(c=>c.next('weather_sync',m=>m.weather.rainbowMs>0)));
  assert.deepEqual(sky[0].weather,sky[1].weather);
  const clock={dayCount:1,timeOfDay:.71,action:'heartbeat'};
  a.send('time_sync',clock);
  const second=await b.next('time_sync',m=>m.timeOfDay===clock.timeOfDay);
  const frames=[clock,second].map(c=>{
    const boxes=[];
    drawScene((...args)=>boxes.push(args),{kind:'fox'},clockSeconds(c),c,false);
    return boxes;
  });
  assert.ok(frames[0].length>10);
  assert.deepEqual(frames[0],frames[1]);
  for(const [x,y,z] of [[-16,11,80],[-16,10,80],[-46,11,-17]]) {
    const edit={x,y,z,blockId:0};
    a.send('block_change',edit);
    await b.next('block_change',matches(edit));
  }
  for(const [kind,x,z] of [['falls',-48,-12],['grotto',-48,-18],['geode',-16,80],['fox',27,-14],
    ['meteor',56,44],['bow',-80,60],['beetle',-29,-22],['bloom',19,78]]) {
    const p=naturalWonders(x,z).find(v=>v.kind===kind);
    for(const c of peers) {
      c.pose({x,y:p.y+2.25,z});
      c.send('quest_action',{action:'wild',request:kind,kind,x,z});
      assert.equal((await c.next('quest_ack',v=>v.request===kind)).error,'',kind);
      await c.next('quest_state',v=>!!v.state.finds?.[kind]);
    }
  }
  await room.restart();
  for(const name of ['Alice','Bob']){
    const back=await room.connect(name,undefined,false,args);
    const result=await back.next('quest_state',m=>m.state.finds?.bow);
    assert.equal(Object.keys(result.state.finds).length,8);
    assert.equal(result.state.finds.bow,'七彩宝匣');
    assert.ok(back.init.blocks.some(matches({x:-16,y:11,z:80},0)));
  }
});

test('two explorers share sky bridges, fossil excavation and spring healing but keep their own mountain stamps',async t=>{
  const room=await fixture(t);
  const args={questsSupported:true};
  const a=await room.connect('Alice',undefined,false,args), b=await room.connect('Bob',undefined,false,args);
  const basin={x:48,y:12.25,z:144};
  a.pose(basin,{hp:80});
  assert.equal((await a.next('combat_state',m=>m.healing)).hp,83);
  await b.next('player_state',m=>m.player.id===a.init.selfId && m.player.hp===83);
  for(const [x,y,z,blockId] of [[81,10,113,0],[81,9,113,0],[81,8,113,0],[-124,4,-137,0],
    ...Array.from({length:12},(_,i)=>[-80,14+i,54,3])]){
    const edit={x,y,z,blockId};
    a.send('block_change',edit);
    await b.next('block_change',matches(edit));
  }
  for(const [kind,x,y,z] of [['oasis',48,10,144],['elder',111,25,-15],['fossil',81,7,113],['cap',-16,19,-80],
    ['isle',-80,25,48],['turtle',-124,3,-137],['wings',-87,9,148],['aurora',-49,6,3]]){
    if(kind==='aurora'){
      a.send('time_sync',{action:'heartbeat',dayCount:2,timeOfDay:.77});
      await b.next('time_sync',v=>v.dayCount===2);
    }
    for(const c of [a,b]){
      c.pose({x,y:y+2.25,z});
      c.send('quest_action',{action:'wild',request:kind,kind,x,z});
      assert.equal((await c.next('quest_ack',v=>v.request===kind)).error,'',kind);
      await c.next('quest_state',v=>!!v.state.finds?.[kind]);
    }
  }
  await room.restart();
  for(const name of ['Alice','Bob']){
    const c=await room.connect(name,undefined,false,args);
    const state=(await c.next('quest_state',v=>!!v.state.finds?.aurora)).state;
    assert.equal(Object.keys(state.finds).length,9);
    assert.equal(state.finds.bloom,'百花笺');
    assert.equal(state.finds.wings,'金蝶书签');
    assert.ok(c.init.blocks.some(matches({x:-80,y:25,z:54},3)));
  }
});

test('moonlit discoveries sync strikes and dragon growth across two explorers and a restart',async t=>{
  const {WeatherSchedule}=await import('../scripts/weatherSchedule.js');
  const room=await fixture(t);
  const args={questsSupported:true,crouchSupported:true};
  const a=await room.connect('Alice',undefined,false,args), b=await room.connect('Bob',undefined,false,args);
  const realNow=Date.now;
  let elapsed=0;
  t.mock.method(Date,'now',()=>realNow()+elapsed);
  a.send('time_sync',{action:'heartbeat',dayCount:1,timeOfDay:.29});
  await b.next('time_sync',v=>v.timeOfDay===.29);
  a.pose({x:44,y:13.25,z:-70});
  for(const y of [11,10]){
    const edit={x:44,y,z:-70,blockId:0};
    a.send('block_change',edit);
    await b.next('block_change',matches(edit));
  }
  await a.next('quest_state',v=>v.state.finds?.luck==='好运金币');
  b.pose({x:44,y:11.25,z:-70});
  b.send('quest_action',{action:'wild',kind:'luck',request:'old-pit',x:44,z:-70});
  assert.equal((await b.next('quest_ack',v=>v.request==='old-pit')).error,'not_ready');
  a.pose({x:20,y:15.25,z:45});
  const tree={x:20,y:14,z:43,blockId:52};
  let issued=false;
  const weather=t.mock.method(WeatherSchedule.prototype,'advance',function(){
    if(issued) return {changed:false};
    issued=true;
    return {changed:true,impact:{id:10,x:20,z:43}};
  });
  const rng=t.mock.method(Math,'random',()=>.1);
  await Promise.all([a,b].map(c=>c.next('block_change',matches(tree))));
  rng.mock.restore();
  weather.mock.restore();
  for(const [kind,x,y,z] of [['air',47,13,13],['bottle',-27,3,-11],
    ['thunder',20,14,43],['egg',-61,9,-15],['deer',68,9,-11],['moon',5,14,73]]){
    if(kind==='deer'){
      a.send('time_sync',{action:'heartbeat',dayCount:3,timeOfDay:.72});
      await b.next('time_sync',v=>v.dayCount===3);
    }
    for(const c of [a,b]){
      c.pose(kind==='thunder'?{x,y:y+1.25,z:z+2}:{x,y:y+2.25,z});
      c.send('quest_action',{action:'wild',request:kind,kind,x,z,y});
      assert.equal((await c.next('quest_ack',v=>v.request===kind)).error,'',kind);
      await c.next('quest_state',v=>!!v.state.finds?.[kind]);
    }
  }
  const point={x:27,y:12,z:-14};
  const pos={x:27,y:13.25,z:-12};
  a.pose(pos);
  a.send('quest_action',{action:'dragon',request:'lay',op:'set',point});
  assert.equal((await a.next('quest_ack',v=>v.request==='lay')).error,'');
  const sees=predicate=>b.next('quest_state',v=>v.state.creatures?.some(predicate));
  await sees(c=>c.x===27 && c.y===12 && c.z===-14);
  elapsed=31000;
  await a.next('quest_state',v=>v.state.companion?.state==='young');
  await sees(c=>c.id===a.init.selfId && !c.large);
  elapsed=91000;
  await a.next('quest_state',v=>v.state.companion?.state==='adult');
  a.send('quest_action',{action:'dragon',request:'ride',op:'ride'});
  assert.equal((await a.next('quest_ack',v=>v.request==='ride')).error,'');
  await sees(c=>c.id===a.init.selfId && c.large && c.ride);
  b.msgs.length=0;
  a.pose(pos,{isCrouching:true});
  await b.next('quest_state',v=>!v.state.creatures);
  a.pose(pos);
  await sees(c=>c.id===a.init.selfId && c.ride);
  await room.restart();
  for(const name of ['Alice','Bob']){
    const c=await room.connect(name,undefined,false,args);
    const state=(await c.next('quest_state',v=>!!v.state.finds?.moon)).state;
    assert.equal(Object.keys(state.finds).length,name==='Alice'?8:6);
    assert.equal(!!state.finds.luck,name==='Alice');
    assert.equal(c.init.blocks.find(matches(tree)).struck,true);
    assert.equal(state.companion.state,name==='Alice'?'adult':'carry');
    assert.equal(state.companion.ride,false);
    assert.ok(c.init.blocks.some(matches(tree)));
    assert.ok(c.init.blocks.some(matches({x:44,y:10,z:-70},0)));
  }
});

test('device handoff merges all four scenic visits and rejects manually placed thunderwood',async t=>{
  const r=await fixture(t),args={questsSupported:true};
  const a=await r.connect('Alice',undefined,false,args),b=await r.connect('Bob',undefined,false,args);
  const merge=async(c,ids)=>{
    c.send('quest_action',{request:'nature-'+ids[0],action:'nature',ids});
    assert.equal((await c.next('quest_ack')).error,'');
  };
  await merge(a,['pond','pine']);
  await merge(b,['vein']);
  a.pose({x:27,y:13.25,z:-12});
  const wood={x:27,y:12,z:-14,blockId:52,struck:true};
  a.send('block_change',wood);
  assert.ok(!(await b.next('block_change',matches(wood))).struck);
  a.send('quest_action',{request:'placed',action:'wild',kind:'thunder',...wood});
  assert.equal((await a.next('quest_ack')).error,'not_ready');
  await r.restart();
  const next=await r.connect('Alice',undefined,false,args);
  await next.next('quest_state',m=>m.state.scenery?.length===2);
  await merge(next,['peach','vein']);
  assert.deepEqual((await next.next('quest_state',m=>m.state.scenery?.length===4)).state.scenery,['peach','pond','pine','vein']);
  const other=await r.connect('Bob',undefined,false,args);
  assert.deepEqual((await other.next('quest_state',m=>!!m.state.scenery)).state.scenery,['vein']);
});

test('racing block batches grant the first real lucky removal once, including after replay and restart',async t=>{
  const r=await fixture(t),args={questsSupported:true};
  const a=await r.connect('Alice',undefined,false,args),b=await r.connect('Bob',undefined,false,args);
  const edits=[11,10].map(y=>({x:44,y,z:-70,blockId:0}));
  for(const c of [a,b]) c.pose({x:44,y:13.25,z:-70});
  const batch=(c,id)=>c.send('block_changes',{writerId:id.repeat(32),sequence:1,edits});
  batch(a,'a');batch(b,'b');
  for(const c of [a,b])await c.next('block_changes_ack');
  batch(a,'a');await a.next('block_changes_ack');
  await r.restart();
  const winners=[];
  for(const name of ['Alice','Bob']){
    const c=await r.connect(name,undefined,false,args);
    if((await c.next('quest_state')).state.finds?.luck)winners.push(name);
  }
  assert.equal(winners.length,1);
});

test('on one device, only legacy visits matching the room AND owner reach the server, solo stays separate',async t=>{
  const {NatureJournal,journalScope}=await import('../scripts/natureJournal.js');
  const store=new Map(),original=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)
  }});
  t.after(()=>original?Object.defineProperty(globalThis,'localStorage',original):delete globalThis.localStorage);
  const solo='mc:nature:0:mc:quest-tab:["solo",null,"ALICE"]';
  const mine='mc:nature:0:mc:quest-tab:["survival","ALICE","ALICE"]';
  store.set(solo,'["peach"]');
  store.set(mine,'["pine"]');
  store.set('mc:nature:0:mc:quest-tab:["other","ALICE","ALICE"]','["vein"]');
  store.set('mc:nature:0:mc:quest-tab:["survival","BOB","ALICE"]','["vein"]');
  const book=new NatureJournal();
  const load=game=>book.scan({params:{seed:0},children:[]},{x:0,y:0,z:0},journalScope(game,!game,'Alice'),false);
  load(null);
  assert.deepEqual([...book.seen],['peach']);
  const r=await fixture(t),args={questsSupported:true};
  const a=await r.connect('Alice',undefined,false,args);
  a.send('quest_action',{request:'cloud',action:'nature',ids:['pond']});
  const cloud=await a.next('quest_state',m=>m.state.scenery?.includes('pond'));
  load({room:'survival',owner:'ALICE'});
  assert.equal(book.key,mine);
  const ids=book.merge(cloud.state.scenery);
  assert.deepEqual(ids,['pine']);
  a.send('quest_action',{request:'merge',action:'nature',ids});
  await a.next('quest_ack',m=>m.request==='merge' && !m.error);
  await r.restart();
  const other=await r.connect('Alice',undefined,false,args);
  assert.deepEqual((await other.next('quest_state',m=>!!m.state.scenery)).state.scenery,['pond','pine']);
  load(null);
  assert.deepEqual([...book.seen],['peach']);
  assert.deepEqual(JSON.parse(store.get(mine)),['pine','pond']);
});
test('pre-refinement room pins previously edited rib and island chunks once for all peers',async t=>{
  const r=await fixture(t,{wildPreserve:[],blocks:[[86,18,114,3],[-78,25,49,0]]});
  const expected=['v1:64,96','v1:-96,32'];
  const a=await r.connect('Alice'),b=await r.connect('Bob');
  for(const peer of [a,b]) assert.deepEqual(peer.init.wildPreserve,expected);
  await r.restart();
  const c=await r.connect('Alice');
  assert.deepEqual(c.init.wildPreserve,expected);
  assert.equal((await r.read()).wildVersion,2);
});

test('a shared obstruction affects both explorers, and a turtle can be recorded without mining its iron',async t=>{
  const room=await fixture(t);
  const connect=name=>room.connect(name,undefined,false,{questsSupported:true});
  const a=await connect('Alice'),b=await connect('Bob');
  const change=async edit=>{
    a.send('block_change',edit);
    await b.next('block_change',matches(edit));
  };
  let sequence=0;
  const trySite=async (peer,kind,x,z,error)=>{
    const request=kind+'-'+(++sequence);
    peer.send('quest_action',{action:'wild',request,kind,x,z});
    assert.equal((await peer.next('quest_ack',m=>m.request===request)).error,error);
    if(!error) await peer.next('quest_state',m=>!!m.state.finds?.[kind]);
  };
  a.pose({x:-122,y:5.25,z:-137});
  b.pose({x:-126,y:5.25,z:-137});
  await change({x:-123,y:5,z:-137,blockId:3});
  await trySite(a,'turtle',-124,-137,'not_ready');
  await trySite(b,'turtle',-124,-137,'');
  await change({x:-123,y:5,z:-137,blockId:0});
  await trySite(a,'turtle',-124,-137,'');
  await change({x:24,y:11,z:-14,blockId:0});
  for(const c of [a,b]){
    c.pose({x:27,y:13.25,z:-14});
    await trySite(c,'fox',27,-14,'not_ready');
  }
  await room.restart();
  for(const name of ['Alice','Bob']){
    const c=await connect(name);
    const state=(await c.next('quest_state',m=>!!m.state.finds?.turtle)).state;
    assert.equal(state.finds.turtle,'玄龟甲片');
    assert.ok(!state.finds.fox);
    assert.ok(!c.init.blocks.some(p=>p.x===-124 && p.y===4 && p.z===-137));
  }
});
