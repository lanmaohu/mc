import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { ArmorController } from '../scripts/armorController.js';
import { IRON_ARMOR, ARMOR_ITEM_KEYS, armorReduction, normalizeArmor } from '../scripts/armorRules.js';
import { attachMultiplayerWebSocket } from './roomFixture.js';

async function makeRoom(t, profile = { inventory: { iron: 24 } }) {
  const dir = await mkdtemp(join(tmpdir(), 'mc-armor-'));
  const file = join(dir, 'room_armor_test.json');
  await writeFile(file, JSON.stringify({ profiles: { ALICE: profile } }));
  const sockets = new Set();
  let server;

  async function start() {
    server = createServer();
    attachMultiplayerWebSocket(server, { saveDir: dir });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
  }

  async function stop() {
    await Promise.all([...sockets].map(socket => socket.readyState === WebSocket.CLOSED ? null : new Promise(resolve => {
      socket.addEventListener('close', resolve, { once: true });
      socket.close();
    })));
    sockets.clear();
    await new Promise(resolve => server.close(resolve));
  }

  t.after(async () => {
    if (server?.listening) await stop();
    await rm(dir, { recursive: true, force: true });
  });
  await start();

  async function connect({ saveSession, legacy = false, arena = false, name = 'Alice' } = {}) {
    const socket = new WebSocket(`ws://127.0.0.1:${server.address().port}/mp-ws?room=armor_test`);
    sockets.add(socket);
    const messages = [];
    socket.addEventListener('message', ({ data }) => messages.push(JSON.parse(data)));
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });

    const send = (type, fields) => socket.send(JSON.stringify({ ...fields, type }));
    async function next(type, match = () => true) {
      const limit = Date.now() + 1800;
      while (Date.now() < limit) {
        const i = messages.findIndex(msg => msg.type === type && match(msg));
        if (i >= 0) return messages.splice(i, 1)[0];
        await delay(10);
      }
      assert.fail(`Missing ${type}: ${JSON.stringify(messages.slice(-5)).slice(0, 800)}`);
    }
    send('join', { name, saveSession, profileSaveSessions: true, retrySafeSaveSessions: true,
      arenaSupported: arena, arenaLayoutSupported: arena, worldModesSupported: arena, batchCraftSupported: arena,
      combatSupported: true, salvageSupported: true, ...(legacy ? {} : { armorSupported: true }) });
    const init = await next('init');
    return { init, send, next };
  }

  return {
    connect,
    read: async () => JSON.parse(await readFile(file, 'utf8')),
    restart: async () => { await stop(); await start(); },
    async failWrites(fn) {
      const backup = file + '.held';
      await rename(file, backup);
      await mkdir(file);
      try { return await fn(); } finally {
        await rm(file, { recursive: true, force: true });
        await rename(backup, file);
      }
    }
  };
}

test('actions use the canonical stock and slots across craft, equip, salvage, replay and restart', async t => {
  const room = await makeRoom(t);
  let client = await room.connect();
  const base = { name: 'Alice', inventory: client.init.savedProfile.inventory, health: 100,
    saveSession: client.init.saveSession, combatVersion: client.init.combat.version, salvageLedger: {} };
  const armor = (id, saveSequence, action, key, fields) => {
    client.send('armor_action', { ...base, id, saveSequence, action, key, ...fields });
    return client.next('armor_result', msg => msg.id === id);
  };
  const salvage = (id, saveSequence, key) => {
    client.send('craft_salvage', { ...base, id, saveSequence, key, quantity: 1 });
    return client.next('salvage_result', msg => msg.id === id);
  };

  const helmet = 'ironHelmet';
  const boots = 'ironBoots';
  assert.equal((await armor('bad-owner', 1, 'craft', helmet, { saveSession: 'wrong' })).reason, 'not_ready');
  const writeFailure = await room.failWrites(() => armor('first', 1, 'craft', helmet));
  assert.equal(writeFailure.reason, 'save_failed');
  assert.deepEqual(writeFailure.armor, normalizeArmor());
  let onDisk = await room.read();
  assert.equal(onDisk.profiles.ALICE.inventory.iron, 24);
  assert.equal(onDisk.profileSaveSessions.ALICE.savedSequence, 0);

  assert.equal((await armor('first', 1, 'craft', helmet)).ok, true);
  assert.equal((await armor('first', 1, 'craft', helmet)).ok, true);
  assert.equal((await armor('old', 1, 'craft', boots)).reason, 'stale');
  onDisk = await room.read();
  assert.equal(onDisk.profiles.ALICE.inventory.iron, 19);
  assert.equal(onDisk.profiles.ALICE.inventory[helmet], 1);

  // Deliberately send the original 24-iron snapshot for every new transaction.
  for (const [i, item] of IRON_ARMOR.slice(1).entries()) {
    const sequence = i + 2;
    assert.equal((await armor(`piece-${sequence}`, sequence, 'craft', item.key)).ok, true);
  }
  const competing = await Promise.all([armor('excess-a', 5, 'craft', boots), armor('excess-b', 6, 'craft', helmet)]);
  assert.deepEqual(competing.map(result => result.reason), ['materials', 'materials']);
  onDisk = await room.read();
  assert.equal(onDisk.profiles.ALICE.inventory.iron, 0);
  assert.deepEqual(ARMOR_ITEM_KEYS.map(key => onDisk.profiles.ALICE.inventory[key]), [1, 1, 1, 1, 0, 0, 0, 0]);

  for (const [i, item] of IRON_ARMOR.entries()) {
    const sequence = i + 7;
    assert.equal((await armor(`equip-${sequence}`, sequence, 'equip', item.key)).ok, true);
  }
  assert.equal((await armor('equipped-twice', 11, 'equip', helmet)).reason, 'equipped');
  assert.equal((await salvage('wrong-salvage', 12, helmet)).reason, 'stock');
  onDisk = await room.read();
  assert.equal(armorReduction(onDisk.profiles.ALICE.armor), 40);
  assert.deepEqual(ARMOR_ITEM_KEYS.map(key => onDisk.profiles.ALICE.inventory[key]), [0, 0, 0, 0, 0, 0, 0, 0]);

  const failedUnequip = await room.failWrites(() => armor('remove', 13, 'unequip', boots));
  assert.equal(failedUnequip.reason, 'save_failed');
  assert.equal(armorReduction(failedUnequip.armor), 40);
  assert.equal((await armor('remove', 13, 'unequip', boots)).ok, true);

  await room.restart();
  client = await room.connect({ saveSession: base.saveSession });
  assert.equal(client.init.saveSessionResumed, true);
  assert.equal(client.init.savedProfile.inventory[boots], 1);
  assert.equal(armorReduction(client.init.savedProfile.armor), 35);
  assert.equal((await armor('remove', 13, 'unequip', boots)).ok, true);

  await room.restart();
  client = await room.connect({ saveSession: base.saveSession, legacy: true });
  client.send('save_progress', { name: base.name, saveSession: base.saveSession, saveSequence: 14, manual: true,
    health: 100, combatVersion: client.init.combat.version, inventory: { iron: 0 },
    salvageLedger: { iron: -24 } });
  assert.equal((await client.next('save_ack')).ok, true);
  onDisk = await room.read();
  assert.equal(onDisk.profiles.ALICE.inventory[boots], 1);
  assert.equal(armorReduction(onDisk.profiles.ALICE.armor), 35);

  await room.restart();
  client = await room.connect({ saveSession: base.saveSession });
  assert.equal((await salvage('salvage-boots', 15, boots)).ok, true);
  client.send('save_progress', { ...base, saveSequence: 16, manual: true, combatVersion: client.init.combat.version });
  assert.equal((await client.next('save_ack')).ok, true);
  onDisk = await room.read();
  assert.equal(onDisk.profiles.ALICE.inventory.iron, 2);
  assert.equal(onDisk.profiles.ALICE.inventory[boots], 0);
  assert.equal(armorReduction(onDisk.profiles.ALICE.armor), 35);
});

function makeController({ connected = false } = {}) {
  const player = { playerName: 'Alice', inventory: { iron: 5 }, armor: normalizeArmor(), salvageLedger: {},
    serializeProgress() { return { inventory: this.inventory, armor: this.armor, salvageLedger: this.salvageLedger }; },
    applyArmorInventory(patch, armor, ledger = this.salvageLedger) {
      Object.assign(this.inventory, patch);
      Object.assign(this, { armor, salvageLedger: ledger });
    } };
  const mp = { connected, hasSharedWorld: connected, canUseOfflineTnt: () => !mp.connected && !mp.hasSharedWorld,
    isBlockInventoryActionPending: () => false, isDoorActionPending: () => false,
    isWeaponUpgradePending: () => false, isPollutionProfileReady: () => mp.connected,
    prepareProfileSave: payload => ({ ...payload, saveSession: 'session', saveSequence: 1 }),
    sendBowCommand: payload => { mp.request = payload; } };
  let saveFailed = false;
  const saves = { commitOfflineArmorInventory(patch, armor) {
    if (saveFailed) return false;
    player.applyArmorInventory(patch, armor);
    return true;
  } };
  const controller = new ArmorController(player, mp, saves);
  return { controller, player, mp, failSave() { saveFailed = true; } };
}

test('offline changes apply only through the local save transaction', () => {
  const { controller, player, failSave } = makeController();
  assert.equal(controller.request('craft', 'ironHelmet').ok, true);
  assert.deepEqual(player.inventory, { iron: 0, ironHelmet: 1 });
  assert.equal(controller.request('equip', 'ironHelmet').ok, true);
  assert.equal(player.armor.head, 'ironHelmet');
  assert.equal(player.inventory.ironHelmet, 0);
  failSave();
  assert.equal(controller.request('unequip', 'ironHelmet').reason, 'save_failed');
  assert.equal(player.armor.head, 'ironHelmet');
  assert.equal(player.inventory.ironHelmet, 0);
});

test('lost armor reply is recovered from the canonical profile without a second spend', async () => {
  const { controller, player, mp } = makeController({ connected: true });
  controller.initialize(true, player.serializeProgress());
  const pending = controller.request('craft', 'ironHelmet');
  assert.equal(mp.request.type, 'armor_action');
  assert.equal(controller.request('craft', 'ironHelmet').reason, 'not_ready');
  controller.receive({ id: 'stale', armor: normalizeArmor(), salvageLedger: { iron: -5, ironHelmet: 1 } });
  assert.equal(player.inventory.iron, 5);
  controller.disconnect();
  assert.equal((await pending).reason, 'disconnected');
  const canonical = { armor: normalizeArmor(), salvageLedger: { iron: -5, ironHelmet: 1 } };
  controller.initialize(true, canonical);
  controller.reconcile(canonical);
  assert.deepEqual(player.inventory, { iron: 0, ironHelmet: 1 });
});

test('two miners share one gem, stale saves cannot mint stock, upgrade survives replay and restart', async t => {
  const room = await makeRoom(t);
  const cell = { x: -63, y: 2, z: 62 };
  const players = await Promise.all(['Alice', 'Bob'].map(async name => {
    const c = await room.connect({ name });
    c.send('player_update', { ...cell, y: 4, slot: 0, isActive: true });
    const act = (n, action, key, extra = {}) => {
      c.send('armor_action', { name, saveSession: c.init.saveSession, saveSequence: n, id: 'a' + n,
        inventory: { iron: 8, diamond: 99 }, cell, action, key, ...extra });
      return c.next('armor_result', m => m.id === 'a' + n);
    };
    return { act, name, c };
  }));
  const mine = p => p.act(1, 'mine', 'diamond');
  assert.equal((await room.failWrites(() => mine(players[0]))).reason, 'save_failed');
  const results = await Promise.all(players.map(mine));
  assert.equal(results.filter(r => r.ok).length, 1);
  const winner = players[results.findIndex(r => r.ok)];
  assert.equal((await mine(winner)).armorStock.diamond, 1);
  for (const { c } of players) await c.next('block_change', m => m.x === cell.x && m.blockId === 0);
  const key = 'ironChestplate';
  assert.equal((await winner.act(2, 'craft', key)).ok, true);
  assert.equal((await winner.act(3, 'equip', key)).ok, true);
  const upgrade = () => winner.act(4, 'upgrade', key);
  const failed = await room.failWrites(upgrade);
  assert.equal(failed.armorStock.diamond, 1);
  assert.equal(failed.armor.chest, key);
  assert.equal((await upgrade()).armor.chest, 'diamondChestplate');
  assert.equal((await upgrade()).armorStock.diamond, 0);
  assert.equal((await winner.act(5, 'upgrade', key)).ok, false);
  await room.restart();
  const { init } = await room.connect({ name: winner.name, saveSession: winner.c.init.saveSession });
  assert.equal(init.savedProfile.inventory.diamond, 0);
  assert.equal(init.savedProfile.armor.chest, 'diamondChestplate');
  assert.ok(init.blocks.some(b => b.x === cell.x && b.y === cell.y && b.z === cell.z && b.blockId === 0));
});

test('offline mining stages the world first, restores on write failure and rejects a second hit', async () => {
  const { player, controller, mp, failSave } = makeController();
  const { terrainBlocks } = await import('../scripts/voxelTerrain.js');
  let block = terrainBlocks.diamondOre.id;
  const cell = { x: 2, y: 2, z: 2 };
  player.activeSlot = 0;
  player.inventory.diamond = 0;
  player.world = { getBlock: () => ({ id: block }), removeBlock: () => { block = 0; } };
  let persisted = block;
  mp.saveLocalCastleWorld = edits => { persisted = edits?.[0].blockId ?? block; return true; };
  assert.ok((await controller.mineDiamond(cell)).ok);
  assert.equal((await controller.mineDiamond(cell)).ok, false);
  assert.deepEqual([block, persisted, player.inventory.diamond], [0, 0, 1]);
  block = terrainBlocks.diamondOre.id;
  failSave();
  assert.equal((await controller.mineDiamond(cell)).reason, 'save_failed');
  assert.equal(persisted, terrainBlocks.diamondOre.id);
  assert.equal(player.inventory.diamond, 1);
});

test('stationary peers see committed equipment, never private inventory or rejected changes', async t => {
  const room = await makeRoom(t, { inventory: { ironChestplate: 2, diamond: 1 } });
  const observer = await room.connect({ name: 'Bob' });
  const alice = await room.connect();
  const empty = { head: null, chest: null, legs: null, feet: null };
  const joined = (await observer.next('player_join')).player;
  assert.deepEqual(joined.armorAppearance, empty);
  for (const key of ['inventory', 'armorStock', 'saveSession', 'salvageLedger']) {
    assert.ok(!Object.hasOwn(joined, key));
  }
  const act = async (n, action, key = 'ironChestplate') => {
    alice.send('armor_action', { id: 'wear-' + n, name: 'Alice', inventory: {},
      saveSession: alice.init.saveSession, saveSequence: n, action, key });
    return alice.next('armor_result', m => m.id === 'wear-' + n);
  };
  const state = async (chest) => {
    const msg = await observer.next('player_state', m => m.player.id === joined.id);
    assert.deepEqual(msg.player.armorAppearance, { ...empty, chest });
  };
  const start = performance.now();
  assert.equal((await act(1, 'equip')).ok, true);
  await state('iron');
  assert.ok(performance.now() - start < 1000);
  assert.equal((await room.failWrites(() => act(2, 'upgrade'))).reason, 'save_failed');
  assert.equal((await act(2, 'equip')).ok, false);
  // Send a movement packet as an ordering barrier, also attempting to spoof equipment.
  alice.send('player_update', { swingSeq: 14, armorAppearance: { chest: 'diamond' } });
  const packet = await observer.next('player_state');
  assert.equal(packet.player.swingSeq, 14);
  assert.equal(packet.player.armorAppearance.chest, 'iron');
  assert.equal((await act(3, 'upgrade')).ok, true);
  await state('diamond');
  const late = await room.connect({ name: 'Charlie' });
  assert.equal(late.init.players.find(p => p.id === joined.id).armorAppearance.chest, 'diamond');
  assert.equal((await act(4, 'equip')).ok, true);
  await state('iron');
  assert.equal((await act(5, 'unequip')).ok, true);
  await state(null);
  assert.equal((await act(6, 'equip', 'diamondChestplate')).ok, true);
  await state('diamond');
  await room.restart();
  const resumed = await room.connect({ saveSession: alice.init.saveSession });
  const peer = await room.connect({ name: 'Bob', saveSession: observer.init.saveSession });
  assert.equal(peer.init.players[0].armorAppearance.chest, 'diamond');
  resumed.send('reset_profile', { name: 'Alice', saveSequence: 7, saveSession: resumed.init.saveSession });
  assert.equal((await resumed.next('profile_reset_ack')).ok, true);
  assert.deepEqual((await peer.next('player_state')).player.armorAppearance, empty);
});

test('first iron import is broadcast only after a successful save', async t => {
  const room = await makeRoom(t);
  const observer = await room.connect();
  const newcomer = await room.connect({ name: 'Bob' });
  const save = () => {
    newcomer.send('save_progress', { name: 'Bob', saveSession: newcomer.init.saveSession,
      saveSequence: 1, manual: true, inventory: {}, armor: { head: 'ironHelmet', chest: 'diamondChestplate' } });
    return newcomer.next('save_ack');
  };
  assert.equal((await room.failWrites(save)).ok, false);
  newcomer.send('player_update', { swingSeq: 9 });
  const before = (await observer.next('player_state')).player;
  assert.equal(before.swingSeq, 9);
  assert.equal(before.armorAppearance.head, null);
  assert.equal((await save()).ok, true);
  assert.deepEqual((await observer.next('player_state')).player.armorAppearance,
    { head: 'iron', chest: null, legs: null, feet: null });
});

test('offline health upgrades reject missing stock, a failed save, death and a full cap', () => {
  const { player, controller, failSave } = makeController();
  const upgrade = () => controller.request('health', 'diamond');
  Object.assign(player, { health: 87, maxHealth: 100 });
  assert.equal(upgrade().reason, 'materials');
  player.inventory.diamond = 1;
  player.isDead = true;
  assert.equal(upgrade().reason, 'not_ready');
  player.isDead = false;
  player.maxHealth = 200;
  assert.equal(upgrade().reason, 'limit');
  player.maxHealth = 100;
  failSave();
  assert.equal(upgrade().reason, 'save_failed');
  assert.deepEqual([player.health, player.maxHealth, player.inventory.diamond], [87, 100, 1]);
});

test('diamond health raises both values once per saved stone, respects 200 and survives restart', async t => {
  const room = await makeRoom(t, { health: 36, inventory: { diamond: 6 } });
  const { init, send, next } = await room.connect();
  const base = { name: 'Alice', saveSession: init.saveSession, maxHealth: 200, inventory: { diamond: 99 } };
  let version = init.combat.version;
  assert.equal(init.combat.maxHp, 100);
  const upgrade = (n, combatVersion = version) => {
    send('armor_action', { ...base, action: 'health', key: 'diamond', id: 'life-' + n, saveSequence: n, combatVersion });
    return next('armor_result');
  };
  assert.equal((await room.failWrites(() => upgrade(1))).reason, 'save_failed');
  assert.equal((await upgrade(1, version - 1)).reason, 'not_ready');
  for (let n = 1; n <= 5; ++n) {
    assert.equal((await upgrade(n)).armorStock.diamond, 6 - n);
    const state = await next('combat_state');
    assert.deepEqual([state.hp, state.maxHp, state.version], [36 + 20 * n, 100 + 20 * n, version + 1]);
    assert.equal((await upgrade(n, version)).armorStock.diamond, 6 - n);
    version = state.version;
  }
  assert.equal((await upgrade(6)).reason, 'limit');
  send('save_progress', { ...base, maxHealth: 100, health: 136, manual: true, saveSequence: 7, combatVersion: version });
  assert.equal((await next('save_ack')).ok, true);
  await room.restart();
  const { init: restored } = await room.connect({ saveSession: base.saveSession });
  assert.deepEqual([restored.combat.maxHp, restored.combat.hp, restored.savedProfile.inventory.diamond], [200, 136, 1]);
});

test('arena locks the entry hotbar, accepts equipped bottles and restores crafting and upgrades on exit', async t => {
  const inventory = { diamond: 1, iron: 5, harmPotion: 1, poisonPotion: 1, tree: 1, stone: 1 };
  const room = await makeRoom(t, { inventory });
  const { init, send, next } = await room.connect({ arena: true });
  const { site, round: arenaRound } = init.arena;
  const base = { name: 'Alice', saveSession: init.saveSession, arenaRound,
    combatVersion: init.combat.version, inventory, health: 100 };
  const pos = { x: site.x + 4, y: site.y + 2.25, z: site.z + 9, isActive: true, arenaRound };
  const enter = { ...pos, entryHotbar: ['poisonPotion', 'stone'], slot: 1, heldItemKey: 'poisonPotion' };
  send('player_update', enter);
  await next('arena_presence', m => m.inside);
  const cell = { x: pos.x, y: site.y + 5, z: pos.z, arenaRound };
  send('block_change', { ...cell, blockId: 3 });
  assert.equal((await next('block_change', m => m.y === cell.y)).blockId, 3);
  send('block_change', { ...cell, blockId: 2 });
  assert.equal((await next('block_change', m => m.y === cell.y)).blockId, 3);
  const life = { ...base, key: 'diamond', action: 'health', id: 'health', saveSequence: 1 };
  send('armor_action', life);
  assert.equal((await next('armor_result')).reason, 'not_ready');
  send('craft_batch', { ...base, id: 'helmet', saveSequence: 2, key: 'ironHelmet', quantity: 1 });
  assert.equal((await next('craft_result')).reason, 'not_ready');
  send('bow_craft', { ...base, id: 'arrows', saveSequence: 3 });
  assert.equal((await next('bow_result')).reason, 'not_ready');
  send('feiyu_summon', { requestId: 'summon' });
  assert.equal((await next('feiyu_result')).ok, false);
  send('animal_spawn_request', { requestId: 'animal' });
  assert.equal((await next('animal_spawn_result')).ok, false);
  send('player_update', { ...enter, heldItemKey: 'harmPotion', entryHotbar: ['harmPotion'] });
  send('combat_throw', { ...base, item: 'harmPotion', hotbar: ['harmPotion'], id: 'bad', saveSequence: 4 });
  assert.equal((await next('bow_result')).ok, false);
  send('player_update', enter);
  send('combat_throw', { ...base, item: 'poisonPotion', hotbar: enter.entryHotbar, id: 'good', saveSequence: 5 });
  const thrown = await next('bow_result');
  assert.deepEqual([thrown.ok, thrown.count], [true, 0]);
  send('player_update', { ...pos, x: site.x - 2 });
  await next('arena_presence', m => !m.inside);
  send('armor_action', { ...life, inventory: { ...inventory, poisonPotion: 0 }, saveSequence: 6 });
  assert.equal((await next('armor_result')).ok, true);
  const upgrade = await next('combat_state');
  assert.equal(upgrade.maxHp, 120);
  send('bow_craft', { ...base, inventory: { ...inventory, poisonPotion: 0 }, combatVersion: upgrade.version,
    health: 120, saveSequence: 7, id: 'arrows2' });
  assert.equal((await next('bow_result')).ok, true);
});
