import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { Scene, Texture, TextureLoader, Vector3 } from 'three';
import { createServer as createViteServer } from 'vite';
import { buildCastleLayout } from '../scripts/castleBuilder.js';
import { createCastleState } from '../scripts/castleState.js';
import { DataStore } from '../scripts/dataStore.js';
import { LARGE_CASTLE_SPAWNER_ID } from '../scripts/largeCastleLayout.js';
import { MONSTER_BLOCK_ID } from '../scripts/monsterBlockItems.js';
import { MonsterBlockController } from '../scripts/monsterBlockController.js';

const OFFLINE_SAVE = 'mc_offline_world_localhost';
const SHARED_WORLD = { type: 'init', profileName: 'HB', selfId: 'p1', hostId: 'p1', players: [],
  castle: createCastleState(), atomicCastleGeneration: true, blocks: [] };

class Storage {
  entries = new Map();
  get length() { return this.entries.size; }
  key(index) { return [...this.entries.keys()][index] ?? null; }
  getItem(key) { return this.entries.get(key) ?? null; }
  setItem(key, value) { this.entries.set(key, value); }
  removeItem(key) { this.entries.delete(key); }
}

class Socket extends EventTarget {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 3;
  readyState = Socket.CONNECTING;
  sent = [];
  open() {
    this.readyState = Socket.OPEN;
    this.dispatchEvent(new Event('open'));
  }
  close() {
    this.readyState = Socket.CLOSED;
    this.dispatchEvent(new Event('close'));
  }
  send(text) { this.sent.push(JSON.parse(text)); }
  receive(msg) {
    this.dispatchEvent(Object.assign(new Event('message'), { data: JSON.stringify(msg) }));
  }
}

async function createBrowserFixture(t, { usePlayer = false } = {}) {
  const vite = await createViteServer({
    configFile: false,
    server: { middlewareMode: true, hmr: { server: new EventEmitter() }, watch: null }
  });
  t.after(() => vite.close());
  const loadTexture = TextureLoader.prototype.load;
  TextureLoader.prototype.load = () => new Texture();
  let MultiplayerClient, SaveManager, Player;
  try {
    ({ MultiplayerClient } = await vite.ssrLoadModule('/scripts/multiplayer/mpClient.js'));
    ({ SaveManager } = await vite.ssrLoadModule('/scripts/saveManager.js'));
    if (usePlayer) ({ Player } = await vite.ssrLoadModule('/scripts/player.js'));
  } finally {
    TextureLoader.prototype.load = loadTexture;
  }

  const globals = new Map();
  const setGlobal = (name, value) => {
    if (!globals.has(name)) globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  };
  const timers = [];
  const timeout = globalThis.setTimeout;
  const interval = globalThis.setInterval;
  setGlobal('setTimeout', (...args) => {
    const timer = timeout(...args);
    timers.push(timer);
    return timer;
  });
  setGlobal('setInterval', (...args) => {
    const timer = interval(...args);
    timers.push(timer);
    return timer;
  });
  setGlobal('crypto', webcrypto);
  setGlobal('WebSocket', Socket);
  const random = Math.random;
  t.after(() => {
    Math.random = random;
    for (const timer of timers) clearTimeout(timer);
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });

  return (storage = new Storage()) => {
    setGlobal('localStorage', storage);
    setGlobal('sessionStorage', new Storage());
    setGlobal('navigator', { maxTouchPoints: 0 });
    setGlobal('document', Object.assign(new EventTarget(), {
      visibilityState: 'visible', getElementById: () => null, querySelectorAll: () => []
    }));
    setGlobal('window', Object.assign(new EventTarget(), {
      location: { protocol: 'http:', host: 'localhost', search: '' }
    }));
    const listenerList = [];
    const dataStore = new DataStore();
    const world = Object.assign(new Scene(), {
      params: { terrain: { waterOffset: 0 } },
      chunkSize: { width: 32, height: 32 },
      dataStore,
      worldToChunkCoords(x, y, z) { return { chunk: { x: 0, z: 0 }, block: { x, y, z } }; },
      addBlockChangeListener(listener) { listenerList.push(listener); },
      addBlock(x, y, z, id, notify = true) {
        dataStore.set(0, 0, x, y, z, id);
        for (const listener of listenerList) listener(x, y, z, id, notify);
      },
      removeBlock(x, y, z, notify = true) { this.addBlock(x, y, z, 0, notify); },
      applyStructureEdits(edits) {
        for (const { x, y, z, id, blockId } of edits) dataStore.set(0, 0, x, y, z, id ?? blockId);
      },
      getTerrainBlockId(x, y, z) { return dataStore.get(0, 0, x, y, z) ?? (y <= 10 ? 3 : 0); },
      canEditTerrain: () => true,
      getBlock(x, y, z) { return { id: this.getTerrainBlockId(x, y, z) }; },
      generate(clear) { if (clear) dataStore.clear(); }
    });
    document.body = { ownerDocument: document };
    const player = usePlayer ? new Player(new Scene(), world) : {
      isActive: true, position: new Vector3(32, 13, 32), velocity: new Vector3(), height: 1.75,
      camera: { getWorldDirection: (direction) => direction.set(0, 0, -1) },
      inventory: { castleKey: 0 }, applyOfflineCastleInventory: () => false,
      addInventoryListener() {}, restoreProgress: () => false,
      serializeProgress: () => ({ inventory: {} }), resetProgress() {}
    };
    const dayNight = { isNight: true, dayCount: 1, skipToDay() {}, skipToNight() {} };
    const mobManager = {
      mobs: [],
      applyAnimalSnapshot() {},
      indoorSteps: [],
      indoorResets: 0,
      updateIndoorSpawning(_dt, player) { this.indoorSteps.push(player); },
      resetIndoorSpawning() { this.indoorResets++; },
      canSpawnMobAt: () => false,
      spawnMobAtPosition: () => null,
      clearAllMobs() { this.mobs = []; }
    };
    const hud = { showBanner() {} };
    const client = new MultiplayerClient({}, world, player, dayNight, mobManager, hud);
    const save = new SaveManager({ world, player, mpClient: client, dayNight, mobManager, hud });
    if (usePlayer) {
      player.fallbackActive = true;
      player.position.set(30, 13, 30);
      client.monsterBlockController = new MonsterBlockController({
        world, player, mpClient: client, saveManager: save, mobManager, hud
      });
    }
    return { world, player, client, mobManager, save, storage };
  };
}

test('pickaxe collects castle and re-placed monster blocks once and persists offline receipts', async t => {
  const openGame = await createBrowserFixture(t, { usePlayer: true });
  const { player, world, client, save, storage } = openGame();
  client.socket.close();
  save.loadNow();
  const target = new Vector3(28, 12, 30);
  world.addBlock(...target.toArray(), LARGE_CASTLE_SPAWNER_ID, false);
  const counts = [];
  player.addInventoryListener(inventory => counts.push(inventory.monsterBlock));
  player.onKeyDown({ code: 'Digit0', key: '0' });
  player.selectedCoords = target;
  player.primaryAction();
  assert.equal(world.getBlock(...target.toArray()).id, 0);
  assert.deepEqual(counts, [1]);

  player.assignHotbar(1, 'monsterBlock');
  player.selectSlot(1);
  player.selectedCoords = target;
  player.secondaryAction();
  assert.equal(world.getBlock(...target.toArray()).id, MONSTER_BLOCK_ID);
  assert.equal(player.inventory.monsterBlock, 0);
  player.selectSlot(0);
  player.selectedCoords = target;
  player.primaryAction();
  assert.equal(player.inventory.monsterBlock, 1);
  const reopened = openGame(storage);
  reopened.client.socket.close();
  reopened.save.loadNow();
  assert.equal(reopened.player.inventory.monsterBlock, 1);
  assert.equal(reopened.player.offlineMonsterBlockReceipts.length, 3);
  assert.equal(reopened.world.getBlock(...target.toArray()).id, 0);
});

test('online pickaxe waits for confirmation and replaying the ledger does not duplicate inventory', async t => {
  const openGame = await createBrowserFixture(t, { usePlayer: true });
  const { player, world, client } = openGame();
  const target = { x: 28, y: 12, z: 30 };
  const socket = client.socket;
  socket.open();
  socket.receive({ ...SHARED_WORLD, monsterBlocksSupported: true, saveSession: 'miner',
    blocks: [{ ...target, blockId: LARGE_CASTLE_SPAWNER_ID }] });
  player.selectSlot(0);
  player.selectedCoords = new Vector3(target.x, target.y, target.z);
  player.primaryAction();
  player.primaryAction();
  const actions = socket.sent.filter(msg => msg.type === 'monster_block_action');
  assert.equal(actions.length, 1);
  assert.equal(actions[0].action, 'break');
  assert.deepEqual(actions[0].target, target);
  assert.equal(world.getTerrainBlockId(target.x, target.y, target.z), LARGE_CASTLE_SPAWNER_ID);
  assert.equal(player.inventory.monsterBlock, 0);
  const ledger = { mined: 1, placed: 0 };
  socket.receive({ type: 'block_change', ...target, blockId: 0 });
  socket.receive({ type: 'monster_block_result', ok: true, requestId: actions[0].requestId, ledger });
  assert.equal(player.inventory.monsterBlock, 1);
  const saved = player.serializeProgress();
  assert.deepEqual(saved.monsterBlockLedger, ledger);
  player.resetProgress();
  player.restoreProgress(saved);
  player.applyMonsterBlockLedger(ledger);
  assert.equal(player.inventory.monsterBlock, 1);
  player.assignHotbar(1, 'monsterBlock');
  player.selectSlot(1);
  player.selectedCoords = new Vector3(target.x, target.y, target.z);
  player.secondaryAction();
  const placement = socket.sent.findLast(msg => msg.type === 'monster_block_action');
  assert.equal(placement.action, 'place');
  assert.equal(socket.sent.findLast(msg => msg.type === 'player_update').heldItemKey, 'monsterBlock');
  assert.equal(player.inventory.monsterBlock, 1);
  socket.receive({ type: 'block_change', ...target, blockId: MONSTER_BLOCK_ID });
  socket.receive({ type: 'monster_block_result', ok: true, requestId: placement.requestId,
    ledger: { mined: 1, placed: 1 } });
  assert.equal(player.inventory.monsterBlock, 0);
  assert.equal(player.getHeldPlacementKey(), null);
});

test('standalone castles survive early reload and stay separate from shared worlds', async (t) => {
  const openGame = await createBrowserFixture(t);
  Math.random = () => 0;

  const first = openGame();
  first.client.socket.close();
  first.client.update(1.1);
  const saved = JSON.parse(first.storage.getItem(OFFLINE_SAVE));
  const chest = saved.castle.chest;
  const chestId = (game) => game.world.getBlock(chest.x, chest.y, chest.z).id;
  assert.equal(saved.castle.generated, true);
  assert.equal(chestId(first), 5);
  assert.equal(first.storage.getItem('mc_world_data_localhost'), null);

  const reloaded = openGame(first.storage);
  reloaded.client.socket.close();
  reloaded.client.update(1.1);
  assert.equal(chestId(reloaded), 5);
  assert.equal(reloaded.player.onChestInteract(chest.x, chest.y, chest.z), true);
  reloaded.mobManager.mobs.push({ config: { id: 'castleKing' }, state: 'patrol' });

  reloaded.client.reconnectIfNeeded();
  reloaded.client.socket.open();
  reloaded.client.socket.receive(SHARED_WORLD);
  assert.equal(chestId(reloaded), 0);
  assert.equal(reloaded.mobManager.mobs.length, 0);
  assert.deepEqual(JSON.parse(reloaded.storage.getItem(OFFLINE_SAVE)).castle.chest, chest);
  reloaded.client.update(1.1);
  assert.ok(reloaded.client.socket.sent.find((msg) => msg.type === 'castle_generated'));
  assert.equal(chestId(reloaded), 0);

  reloaded.client.socket.close();
  const sharedEdit = { x: 5, y: 12, z: 5 };
  reloaded.world.addBlock(sharedEdit.x, sharedEdit.y, sharedEdit.z, 3);
  reloaded.save.resetCurrentProfile();
  reloaded.client.update(1.1);
  assert.equal(chestId(reloaded), 5);
  assert.equal(reloaded.world.getBlock(sharedEdit.x, sharedEdit.y, sharedEdit.z).id, 0);

  reloaded.client.reconnectIfNeeded();
  reloaded.client.socket.open();
  reloaded.client.socket.receive(SHARED_WORLD);
  assert.equal(chestId(reloaded), 0);
  assert.equal(reloaded.world.getBlock(sharedEdit.x, sharedEdit.y, sharedEdit.z).id, 3);
  assert.ok(reloaded.client.socket.sent.find((msg) => msg.type === 'block_changes'));
});

test('legacy orphaned castle marker is repaired without rebuilding deliberately changed blocks', async (t) => {
  const openGame = await createBrowserFixture(t);
  const site = { x: 67, z: 32, baseY: 10 };
  const { chest } = buildCastleLayout(site);
  const castle = JSON.stringify({ ...site, chest, generated: true });
  const recoverable = openGame();
  recoverable.storage.setItem('minecraft_offline_castle', castle);
  recoverable.client.socket.close();
  recoverable.client.update(1.1);
  assert.equal(recoverable.world.getBlock(chest.x, chest.y, chest.z).id, 5);
  assert.equal(JSON.parse(recoverable.storage.getItem(OFFLINE_SAVE)).castle.generated, true);

  const changed = openGame();
  changed.storage.setItem('minecraft_offline_castle', castle);
  changed.storage.setItem('minecraft_data', JSON.stringify({ [[0, 0, chest.x, chest.y, chest.z].join(',')]: 0 }));
  changed.client.socket.close();
  changed.client.update(1.1);
  assert.equal(changed.world.getBlock(chest.x, chest.y, chest.z).id, 0);
});

test('indoor spawning waits for room init and stays paused during a shared disconnect', async (t) => {
  const openGame = await createBrowserFixture(t);
  const { client, mobManager, player } = openGame();
  client.socket.open();
  client.update(0.1);
  assert.deepEqual(mobManager.indoorSteps, []);

  client.socket.receive(SHARED_WORLD);
  client.update(0.1);
  assert.deepEqual(mobManager.indoorSteps, [player]);

  player.isActive = false;
  client.update(0.1);
  assert.deepEqual(mobManager.indoorSteps, [player, null]);

  const previousResets = mobManager.indoorResets;
  client.socket.close();
  client.update(0.1);
  assert.deepEqual(mobManager.indoorSteps, [player, null]);
  assert.ok(mobManager.indoorResets > previousResets);
});
