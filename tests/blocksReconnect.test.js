import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Texture, TextureLoader, Vector3 } from 'three';
import { createServer as createViteServer } from 'vite';
import { ICE, PARK } from '../scripts/snow/layout.js';
import { BlockEditOutbox } from '../scripts/multiplayer/blockEdits.js';
import { attachMultiplayerWebSocket } from './roomFixture.js';

const FIRST_WRITER = 'a'.repeat(32);
const SECOND_WRITER = 'b'.repeat(32);
const WALL = { x: 4, y: 5, z: 6, blockId: 3 };

class MemoryStorage {
  entries = new Map();

  get length() { return this.entries.size; }
  key(index) { return [...this.entries.keys()][index] ?? null; }
  getItem(key) { return this.entries.get(key) ?? null; }
  setItem(key, value) { this.entries.set(key, value); }
  removeItem(key) { this.entries.delete(key); }
}

test('persisted edits survive a reload and concurrent tabs without importing a new offline world', () => {
  const storage = new MemoryStorage();
  const firstTab = new BlockEditOutbox(storage, 'default', FIRST_WRITER);
  firstTab.record(WALL);
  firstTab.seal();
  assert.equal([...firstTab.batches()].length, 0);
  firstTab.markSharedWorld();

  const secondTab = new BlockEditOutbox(storage, 'default', SECOND_WRITER);
  const door = { ...WALL, x: 5, blockId: 17 };
  firstTab.record(WALL);
  firstTab.seal();
  secondTab.record(door);
  secondTab.seal();
  const reopened = new BlockEditOutbox(storage, 'default', 'c'.repeat(32));
  assert.deepEqual([...reopened.pendingEdits().values()].sort((a, b) => a.x - b.x), [WALL, door]);
  assert.equal(reopened.acknowledge({ writerId: FIRST_WRITER, sequence: 1 }), true);
  assert.equal(reopened.acknowledge({ writerId: FIRST_WRITER, sequence: 1 }), false);

  reopened.detachWorld();
  const resetTab = new BlockEditOutbox(storage, 'default', FIRST_WRITER);
  assert.equal(resetTab.hasSharedWorld, false);
  resetTab.record(WALL);
  resetTab.seal();
  assert.deepEqual([...resetTab.pendingEdits().values()], [door]);
});

class TestSocket extends EventEmitter {
  destroyed = false;
  writable = true;
  messages = [];

  setNoDelay() {}

  write(frame) {
    if (typeof frame === 'string') return;
    const length = frame[1] & 0x7f;
    const start = length === 126 ? 4 : length === 127 ? 10 : 2;
    const message = JSON.parse(frame.subarray(start).toString('utf8'));
    this.messages.push(message);
    this.emit('message', message);
  }

  send(message) {
    const payload = Buffer.from(JSON.stringify(message));
    const mask = Buffer.from([1, 2, 3, 4]);
    const offset = payload.length < 126 ? 2 : 4;
    const frame = Buffer.alloc(offset + mask.length + payload.length);
    frame[0] = 0x81;
    frame[1] = 0x80 | (offset === 2 ? payload.length : 126);
    if (offset === 4) frame.writeUInt16BE(payload.length, 2);
    mask.copy(frame, offset);
    for (let index = 0; index < payload.length; index++) {
      frame[offset + mask.length + index] = payload[index] ^ mask[index % mask.length];
    }
    this.emit('data', frame);
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit('close');
  }

  waitForAck() {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for saved block edits')), 2_000);
      const onMessage = (message) => {
        if (message.type !== 'block_changes_ack') return;
        clearTimeout(timer);
        this.off('message', onMessage);
        resolve(message);
      };
      this.on('message', onMessage);
    });
  }
}

function joinRoom(server, name) {
  const socket = new TestSocket();
  server.emit('upgrade', {
    url: '/mp-ws',
    headers: { 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' }
  }, socket);
  socket.send({ type: 'join', name });
  assert.ok(socket.messages.some((msg) => msg.type === 'init'));
  return socket;
}

test('server confirms durable edits and a restart cannot replay a lost ACK over a teammate edit', async (t) => {
  const saveDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-block-edits-'));
  t.after(() => fs.rm(saveDir, { recursive: true, force: true }));
  const savePath = path.join(saveDir, 'room_default.json');
  await fs.writeFile(savePath, JSON.stringify({ version: 1, blocks: [[8, 5, 6, 3]] }));

  let server = new EventEmitter();
  attachMultiplayerWebSocket(server, { saveDir });
  const first = joinRoom(server, 'BuilderOne');
  const second = joinRoom(server, 'BuilderTwo');
  const initial = { type: 'block_changes', writerId: FIRST_WRITER, sequence: 1, edits: [WALL] };
  first.send(initial);
  assert.equal(first.messages.some((msg) => msg.type === 'block_changes_ack'), false);
  assert.equal(second.messages.find((msg) => msg.type === 'block_change').blockId, 3);
  first.destroy();

  const replacement = { ...WALL, blockId: 0 };
  const acknowledged = second.waitForAck();
  second.send({ type: 'block_changes', writerId: SECOND_WRITER, sequence: 1, edits: [replacement] });
  await acknowledged;
  const saved = JSON.parse(await fs.readFile(savePath, 'utf8'));
  assert.deepEqual(saved.blocks, [[8, 5, 6, 3], [4, 5, 6, 0]]);
  assert.equal(saved.blockEditSequences[FIRST_WRITER], 1);
  assert.equal(saved.blockEditSequences[SECOND_WRITER], 1);
  second.destroy();
  server.emit('close');

  server = new EventEmitter();
  attachMultiplayerWebSocket(server, { saveDir });
  const returning = joinRoom(server, 'BuilderOne');
  const witness = joinRoom(server, 'Witness');
  t.after(() => {
    returning.destroy();
    witness.destroy();
    server.emit('close');
  });
  returning.send(initial);
  assert.deepEqual(returning.messages.find((msg) => msg.type === 'block_changes_ack')?.edits, [replacement]);
  assert.equal(witness.messages.some((msg) => msg.type === 'block_change'), false);
  witness.send({ type: 'request_sync', name: 'Witness' });
  const snapshot = witness.messages.find((msg) => msg.type === 'sync_snapshot');
  assert.deepEqual(snapshot.blocks.at(-1), replacement);
});

class BrowserSocket extends EventTarget {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 3;
  readyState = BrowserSocket.CONNECTING;
  sent = [];

  open() {
    this.readyState = BrowserSocket.OPEN;
    this.dispatchEvent(new Event('open'));
  }

  close() {
    this.readyState = BrowserSocket.CLOSED;
    this.dispatchEvent(new Event('close'));
  }

  send(text) {
    this.sent.push(JSON.parse(text));
  }

  receive(message) {
    this.dispatchEvent(Object.assign(new Event('message'), { data: JSON.stringify(message) }));
  }
}

function worldStub() {
  const listeners = [];
  const key = (x, y, z) => [x, y, z].join(',');
  const dataStore = {
    data: {},
    clear() { this.data = {}; },
    set(_chunkX, _chunkZ, x, y, z, id) { this.data[key(x, y, z)] = id; }
  };
  const world = {
    params: {},
    chunkSize: { width: 32, height: 32 },
    dataStore,
    addBlockChangeListener(listener) { listeners.push(listener); },
    worldToChunkCoords(x, y, z) { return { chunk: { x: 0, z: 0 }, block: { x, y, z } }; },
    addBlock(x, y, z, id, notify = true) {
      dataStore.set(0, 0, x, y, z, id);
      for (const listener of listeners) listener(x, y, z, id, notify);
    },
    removeBlock(x, y, z, notify = true) { this.addBlock(x, y, z, 0, notify); },
    getBlock(x, y, z) { return { id: dataStore.data[key(x, y, z)] ?? 0 }; },
    generate() {}
  };
  return world;
}

async function mockBrowser(t, solo = false) {
  const vite = await createViteServer({
    configFile: false,
    server: { middlewareMode: true, hmr: { server: new EventEmitter() }, watch: null }
  });
  t.after(() => vite.close());
  const loadTexture = TextureLoader.prototype.load;
  TextureLoader.prototype.load = () => new Texture();
  let MultiplayerClient;
  let SaveManager;
  try {
    ({ MultiplayerClient } = await vite.ssrLoadModule('/scripts/multiplayer/mpClient.js'));
    ({ SaveManager } = await vite.ssrLoadModule('/scripts/saveManager.js'));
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
  t.after(() => {
    for (const timer of timers) clearTimeout(timer);
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });

  const storage = new MemoryStorage();
  setGlobal('localStorage', storage);
  setGlobal('sessionStorage', new MemoryStorage());
  setGlobal('navigator', { maxTouchPoints: 0 });
  setGlobal('crypto', webcrypto);
  setGlobal('WebSocket', BrowserSocket);
  if (solo) setGlobal('mcGame', { offline:true });

  function openGame() {
    const doc = Object.assign(new EventTarget(), {
      visibilityState: 'visible',
      getElementById: () => null,
      querySelectorAll: () => []
    });
    const window = Object.assign(new EventTarget(), {
      location: { protocol: 'http:', host: 'localhost', search: '' }
    });
    setGlobal('document', doc);
    setGlobal('window', window);
    const world = worldStub();
    const player = {
      position: new Vector3(32, 10, 32),
      height: 1.75,
      isActive: false,
      camera: { getWorldDirection: (direction) => direction.set(0, 0, -1) },
      addInventoryListener() {},
      stone: 0,
      coal: 0,
      iron: 0,
      weaponTier: 0,
      restoreProgress(progress) {
        this.stone = progress.inventory?.stone ?? 0;
        this.coal = progress.inventory?.coal ?? 0;
        this.iron = progress.inventory?.iron ?? 0;
        this.weaponTier = progress.weaponTier ?? 0;
        return false;
      },
      serializeProgress() {
        return {
          inventory: { stone: this.stone, coal: this.coal, iron: this.iron },
          position: { x: 32, y: 10, z: 32 },
          weaponTier: this.weaponTier
        };
      },
      applyWeaponUpgrade(tier, cost) {
        if (this.weaponTier + 1 !== tier || this.coal < cost || this.iron < cost) return false;
        this.coal -= cost;
        this.iron -= cost;
        this.weaponTier = tier;
        return true;
      }
    };
    const dayNight = { skipToNight() {}, skipToDay() {} };
    const mobManager = { resetIndoorSpawning() {} };
    const hud = {};
    const mpClient = new MultiplayerClient({}, world, player, dayNight, mobManager, hud);
    const saveManager = new SaveManager({ world, player, mpClient, dayNight, mobManager, hud });
    return { window, socket: mpClient.socket, world, player, saveManager, mpClient };
  }
  return { openGame, storage };
}

const init = { type: 'init', profileName: 'HB', selfId: 'p1', hostId: 'p1', players: [] };

test('MW-02/06 only authenticated clients can request world suggestions; disconnect clears the controller once', async t => {
  const {openGame} = await mockBrowser(t);
  const {mpClient, socket} = openGame();
  const status = {action:'status', requestId:'check'};
  const received = [];
  let resets = 0;
  mpClient.worldWorkshop = {receive: msg => received.push(msg), reset: () => resets++};
  assert.equal(mpClient.sendWorldWorkshop(status), false);
  socket.open();
  socket.receive(init);
  assert.equal(mpClient.sendWorldWorkshop(status), false);
  mpClient.accountGame = {disconnected(){}};
  assert.equal(mpClient.sendWorldWorkshop({...status, type:'arcade', name:'hidden', chat:'secret'}), true);
  assert.deepEqual(socket.sent.at(-1), {type:'world_workshop', ...status});
  const reply = {type:'world_workshop', ...status, enabled:true, remaining:10};
  socket.receive(reply);
  socket.dispatchEvent(new Event('error'));
  socket.close();
  socket.receive(reply);
  assert.equal(resets, 1);
  assert.deepEqual(received, [reply]);
  assert.equal(mpClient.sendWorldWorkshop(status), false);
});

test('MW-02 unauthenticated sandbox cannot spend an account quota by supplying account identifiers', async t => {
  const saveDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-world-workshop-'));
  const server = new EventEmitter();
  attachMultiplayerWebSocket(server, {saveDir});
  const socket = joinRoom(server, 'BuilderOne');
  t.after(async () => {
    socket.destroy();
    server.emit('close');
    await fs.rm(saveDir, {recursive:true, force:true});
  });
  socket.send({type:'world_workshop', action:'suggest', requestId:'test', owner:1, account:1, cards:[], text:'入夜时夜视 10 秒'});
  const response = socket.messages.find(m => m.type==='world_workshop');
  assert.equal(response.enabled, false);
  assert.match(response.error, /登录/);
  assert.ok(!(await fs.readdir(saveDir)).includes('.arcade'));
});

test('a returning browser replays its edits after room init and overlays a cloud Load until ACK', async (t) => {
  const { openGame, storage } = await mockBrowser(t);
  const before = openGame();
  before.socket.open();
  before.socket.receive(init);
  before.socket.close();
  before.world.addBlock(WALL.x, WALL.y, WALL.z, WALL.blockId);
  assert.equal(before.socket.sent.some((msg) => msg.type === 'block_changes'), false);
  before.window.dispatchEvent(new Event('pagehide'));

  const after = openGame();
  after.socket.open();
  assert.equal(after.socket.sent.some((msg) => msg.type === 'block_changes'), false);
  after.socket.receive({ ...init, blocks: [{ ...WALL, blockId: 0 }] });
  const queued = after.socket.sent.find((msg) => msg.type === 'block_changes');
  assert.deepEqual(queued?.edits, [WALL]);
  assert.equal(after.world.getBlock(WALL.x, WALL.y, WALL.z).id, 3);
  after.saveManager.saveNow();
  after.saveManager.loadNow();
  after.socket.receive({ type: 'sync_snapshot', profileName: 'HB', blocks: [] });
  assert.equal(after.world.getBlock(WALL.x, WALL.y, WALL.z).id, 3);

  const { writerId, sequence } = queued;
  after.socket.receive({ type: 'block_changes_ack', writerId, sequence, edits: [{ ...WALL, blockId: 0 }] });
  assert.equal(after.world.getBlock(WALL.x, WALL.y, WALL.z).id, 0);
  assert.equal([...new BlockEditOutbox(storage, 'default', SECOND_WRITER).batches()].length, 0);
});

test('a resumed tab keeps an intentionally empty offline inventory while replaying construction', async (t) => {
  const { openGame, storage } = await mockBrowser(t);
  const savedProfile = { name: 'HB', inventory: { stone: 1 }, updatedAt: 1_000 };
  const before = openGame();
  before.socket.open();
  before.socket.receive({ ...init, savedProfile, saveSession: 'same-tab' });
  assert.equal(before.player.stone, 1);

  before.socket.close();
  before.player.stone = 0;
  before.world.addBlock(WALL.x, WALL.y, WALL.z, WALL.blockId);
  before.window.dispatchEvent(new Event('pagehide'));
  const localSave = JSON.parse(storage.getItem('mc_save_profile_HB'));
  assert.equal(localSave.inventory.stone, 0);
  assert.ok(localSave.updatedAt > savedProfile.updatedAt);
  assert.equal(localSave.saveSession, undefined);

  const after = openGame();
  after.socket.open();
  assert.equal(after.socket.sent.find((msg) => msg.type === 'join')?.saveSession, 'same-tab');
  after.socket.receive({
    ...init,
    savedProfile: { ...savedProfile, updatedAt: localSave.updatedAt + 60_000 },
    saveSession: 'same-tab', saveSessionSequence: 0, saveSessionResumed: true
  });

  const replayed = after.socket.sent.find((msg) => msg.type === 'block_changes');
  assert.deepEqual(replayed?.edits, [WALL]);
  assert.equal(after.player.stone, 0);
  assert.equal(after.socket.sent.find((msg) => msg.type === 'save_progress')?.inventory.stone, 0);
});

test('a fresh owner loads cloud progress even if the previous local save has a later timestamp', async (t) => {
  const { openGame, storage } = await mockBrowser(t);
  storage.setItem('mc_save_profile_HB', JSON.stringify({
    name: 'HB', inventory: { stone: 99 }, updatedAt: 2_000
  }));
  const game = openGame();
  game.socket.open();
  game.socket.receive({ ...init, saveSession: 'new-owner', saveSessionResumed: false,
    savedProfile: { name: 'HB', inventory: { stone: 15 }, updatedAt: 1_000 }
  });
  assert.equal(game.player.stone, 15);
  assert.equal(JSON.parse(storage.getItem('mc_save_profile_HB')).inventory.stone, 15);
  assert.equal(game.socket.sent.some((msg) => msg.type === 'save_progress'), false);
});

test('another offline save after reloading replaces the earlier tab checkpoint', async (t) => {
  const { openGame, storage } = await mockBrowser(t);
  const savedProfile = { name: 'HB', inventory: { stone: 2 }, updatedAt: 1_000 };
  const original = openGame();
  original.socket.open();
  original.socket.receive({ ...init, savedProfile, saveSession: 'same-tab', saveSessionSequence: 0 });
  original.socket.close();
  original.player.stone = 1;
  original.world.addBlock(WALL.x, WALL.y, WALL.z, WALL.blockId);
  original.window.dispatchEvent(new Event('pagehide'));

  const offline = openGame();
  offline.saveManager.loadNow();
  assert.equal(offline.player.stone, 1);
  offline.player.stone = 0;
  offline.world.addBlock(WALL.x + 1, WALL.y, WALL.z, WALL.blockId);
  offline.window.dispatchEvent(new Event('pagehide'));
  const localSave = JSON.parse(storage.getItem('mc_save_profile_HB'));
  assert.equal(localSave.inventory.stone, 0);

  const reconnected = openGame();
  reconnected.socket.open();
  reconnected.socket.receive({
    ...init,
    savedProfile: { ...savedProfile, updatedAt: localSave.updatedAt + 60_000 },
    saveSession: 'same-tab', saveSessionSequence: 0, saveSessionResumed: true
  });
  assert.equal(reconnected.player.stone, 0);
  assert.equal(reconnected.socket.sent.find((msg) => msg.type === 'save_progress')?.inventory.stone, 0);
  assert.equal(reconnected.world.getBlock(WALL.x, WALL.y, WALL.z).id, WALL.blockId);
  assert.equal(reconnected.world.getBlock(WALL.x + 1, WALL.y, WALL.z).id, WALL.blockId);
});

test('a newer local snapshot stays usable when the tab checkpoint cannot be updated', async (t) => {
  const { openGame } = await mockBrowser(t);
  const savedProfile = { name: 'HB', inventory: { stone: 2 }, updatedAt: 1_000 };
  const original = openGame();
  original.socket.open();
  original.socket.receive({ ...init, savedProfile, saveSession: 'same-tab', saveSessionSequence: 0 });
  original.socket.close();
  original.player.stone = 1;
  original.window.dispatchEvent(new Event('pagehide'));

  const setItem = sessionStorage.setItem.bind(sessionStorage);
  sessionStorage.setItem = (key, value) => {
    if (key === 'mc_tab_profile_HB') throw new Error('Tab save storage is full');
    setItem(key, value);
  };
  original.player.stone = 0;
  original.window.dispatchEvent(new Event('pagehide'));

  const reconnected = openGame();
  reconnected.socket.open();
  reconnected.socket.receive({ ...init, savedProfile, saveSession: 'same-tab', saveSessionSequence: 0,
    saveSessionResumed: true });
  assert.equal(reconnected.player.stone, 0);
  assert.equal(reconnected.socket.sent.find((msg) => msg.type === 'save_progress')?.inventory.stone, 0);
});

test('an upgrade with a lost reply resumes without rolling back existing backpack gains', async (t) => {
  const { openGame } = await mockBrowser(t);
  const game = openGame();
  const profile = { name: 'HB', inventory: { stone: 1, coal: 24, iron: 24 }, updatedAt: 1_000 };
  const session = { saveSession: 'same-tab', saveSessionSequence: 0, saveSessionResumed: false };
  game.socket.open();
  game.socket.receive({ ...init, ...session, savedProfile: profile });

  const first = game.mpClient.requestWeaponUpgrade(1);
  const firstRequest = game.socket.sent.find((msg) => msg.type === 'weapon_upgrade');
  const firstResult = {
    type: 'weapon_upgrade_result', requestId: firstRequest.requestId,
    profileName: 'HB', ok: true, weaponTier: 1, cost: 6
  };
  game.socket.receive(firstResult);
  game.socket.receive(firstResult);
  assert.equal((await first).ok, true);
  assert.equal(game.player.coal, 18);

  const pending = game.mpClient.requestWeaponUpgrade(2);
  const pendingRequest = game.socket.sent.findLast((msg) => msg.type === 'weapon_upgrade');
  let posted = false;
  navigator.sendBeacon = () => (posted = true);
  game.player.stone = 7;
  game.saveManager.saveNow(false);
  game.window.dispatchEvent(new Event('pagehide'));
  assert.equal(posted, false);
  assert.equal(game.socket.sent.some((msg) => msg.type === 'save_progress'), false);

  game.socket.close();
  assert.equal((await pending).reason, 'not_ready');
  game.mpClient.reconnectIfNeeded();
  const resumedSocket = game.mpClient.socket;
  resumedSocket.open();
  resumedSocket.receive({
    ...init, ...session, saveSessionResumed: true, saveSessionSequence: pendingRequest.saveSequence,
    savedProfile: { ...profile, inventory: { stone: 1, coal: 6, iron: 6 }, weaponTier: 2 }
  });
  assert.equal(game.player.weaponTier, 2);
  const resumedSave = resumedSocket.sent.find((msg) => msg.type === 'save_progress');
  assert.deepEqual(resumedSave.inventory, { stone: 7, coal: 6, iron: 6 });
  assert.equal(resumedSave.weaponTier, 2);
});

test('a sled offer reaches teammates, locks both positions to their seats and clears on disconnect', async t => {
  const saveDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-sled-'));
  const server = new EventEmitter();
  attachMultiplayerWebSocket(server, { saveDir });
  const driver = joinRoom(server, 'Driver');
  const rider = joinRoom(server, 'Rider');
  const witness = joinRoom(server, 'Witness');
  t.after(async () => {
    for (const socket of [driver,rider,witness]) socket.destroy();
    server.emit('close');
    await fs.rm(saveDir, { recursive: true, force: true });
  });
  const state = name => witness.messages.findLast(m => m.type === 'player_state' && m.player.name === name).player;
  const position = { type: 'player_update', x: PARK.x, y: 10, z: PARK.z, isActive: true };
  driver.send(position);
  rider.send(position);
  driver.send({ type:'sled_action', action:'open' });
  const id = state('Driver').sledOffer;
  assert.ok(id);
  assert.equal(state('Driver').sledSeat, 'front');
  rider.send({ type:'sled_action', action:'join', id });
  assert.equal(state('Rider').sledSeat, 'rear');
  assert.equal(state('Driver').sledOffer, undefined);
  const initial = state('Rider');
  rider.send({ ...position, x: 32, z: 32, sled: { id, turn:1, push:1, loaded:true } });
  assert.equal(state('Rider').z, initial.z);
  assert.ok(state('Rider').z < state('Driver').z);
  assert.equal(state('Rider').snowRide, 'sled');
  driver.destroy();
  assert.equal(rider.messages.findLast(m => m.type === 'sled_end').id, id);
  assert.equal(state('Rider').sledSeat, undefined);
  assert.equal(state('Rider').snowRide, null);
});

test('snow equipment is visible to teammates only inside the park and tracks reject edits', async t => {
  const saveDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-snow-room-'));
  const server = new EventEmitter();
  attachMultiplayerWebSocket(server, { saveDir });
  const rider = joinRoom(server, 'Rider');
  const witness = joinRoom(server, 'Witness');
  t.after(async () => {
    rider.destroy();
    witness.destroy();
    server.emit('close');
    await fs.rm(saveDir, { recursive: true, force: true });
  });
  const pose = (snowRide, z = PARK.z) => {
    rider.send({ type: 'player_update', x: PARK.x, y: 12, z, isActive: true, snowRide });
    return witness.messages.findLast(msg => msg.type === 'player_state').player.snowRide;
  };
  for (const mode of ['ski', 'slide', 'sled']) assert.equal(pose(mode), mode);
  assert.equal(pose('unknown'), null);
  assert.equal(pose('sled', 32), null);
  const lake = { x: PARK.x, y: 7, z: PARK.z + 51, blockId: 0 };
  rider.send({ type: 'block_change', ...lake });
  assert.equal(witness.messages.some(msg => msg.type === 'block_change' && msg.z === lake.z), false);
  assert.equal(rider.messages.findLast(msg => msg.type === 'block_change').blockId, ICE);
});

test('solo autosave and pagehide keep legacy inventory and terrain together under quota failure', async t => {
  const { openGame, storage } = await mockBrowser(t,true);
  const worldKey='mc_offline_world_localhost';
  storage.setItem('mc_player_name','HB');
  storage.setItem('mc_save_profile_HB',JSON.stringify({name:'HB',inventory:{stone:5}}));
  const { window, world, player, saveManager, mpClient }=openGame();
  saveManager.restoreOfflineProgress();
  assert.equal(player.stone,5);
  saveManager.saveNow(false);
  const checkpoint=storage.getItem(worldKey);
  assert.equal(JSON.parse(checkpoint).profiles.HB.inventory.stone,5);
  const write=storage.setItem.bind(storage);
  storage.setItem=(key,value)=>{
    if(key===worldKey) throw Error('quota');
    write(key,value);
  };
  player.stone--;
  world.addBlock(4,5,6,3);
  saveManager.saveNow(false);
  window.dispatchEvent(new Event('pagehide'));
  assert.equal(mpClient.onPlayerNameWillChange('HB','ST'),false);
  assert.equal(saveManager.profileHydrated,true);
  assert.equal(storage.getItem(worldKey),checkpoint);
  storage.setItem=write;
  saveManager.saveNow(false);
  const after=openGame();
  after.saveManager.restoreOfflineProgress();
  assert.equal(after.player.stone,4);
  assert.equal(after.world.getBlock(4,5,6).id,3);
});
