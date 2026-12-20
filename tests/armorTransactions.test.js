import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { ArmorController } from '../scripts/armorController.js';
import { ARMOR_ITEMS, ARMOR_ITEM_KEYS, armorReduction, normalizeArmor } from '../scripts/armorRules.js';
import { attachMultiplayerWebSocket } from '../scripts/server/mpServerPlugin.js';

async function makeRoom(t) {
  const dir = await mkdtemp(join(tmpdir(), 'mc-armor-'));
  const file = join(dir, 'room_armor_test.json');
  await writeFile(file, JSON.stringify({ profiles: { ALICE: { inventory: { iron: 24 } } } }));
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

  async function connect({ saveSession, legacy = false } = {}) {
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
    send('join', { name: 'Alice', saveSession, profileSaveSessions: true, retrySafeSaveSessions: true,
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
  for (const [i, item] of ARMOR_ITEMS.slice(1).entries()) {
    const sequence = i + 2;
    assert.equal((await armor(`piece-${sequence}`, sequence, 'craft', item.key)).ok, true);
  }
  const competing = await Promise.all([armor('excess-a', 5, 'craft', boots), armor('excess-b', 6, 'craft', helmet)]);
  assert.deepEqual(competing.map(result => result.reason), ['materials', 'materials']);
  onDisk = await room.read();
  assert.equal(onDisk.profiles.ALICE.inventory.iron, 0);
  assert.deepEqual(ARMOR_ITEM_KEYS.map(key => onDisk.profiles.ALICE.inventory[key]), [1, 1, 1, 1]);

  for (const [i, item] of ARMOR_ITEMS.entries()) {
    const sequence = i + 7;
    assert.equal((await armor(`equip-${sequence}`, sequence, 'equip', item.key)).ok, true);
  }
  assert.equal((await armor('equipped-twice', 11, 'equip', helmet)).reason, 'equipped');
  assert.equal((await salvage('wrong-salvage', 12, helmet)).reason, 'stock');
  onDisk = await room.read();
  assert.equal(armorReduction(onDisk.profiles.ALICE.armor), 40);
  assert.deepEqual(ARMOR_ITEM_KEYS.map(key => onDisk.profiles.ALICE.inventory[key]), [0, 0, 0, 0]);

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
