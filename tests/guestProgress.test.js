import assert from 'node:assert/strict';
import test from 'node:test';
import { Texture, TextureLoader } from 'three';
import { BlockEditOutbox } from '../scripts/multiplayer/blockEdits.js';

const loadTexture = TextureLoader.prototype.load;
TextureLoader.prototype.load = () => new Texture();
const { SaveManager } = await import('../scripts/saveManager.js');
TextureLoader.prototype.load = loadTexture;

const START = 1_800_000_000_000;
const WRITER = 'a'.repeat(32);
const ROOM = 'pw_a';
const OWNER = 'P12345';

function browser(t, { savedAt = START - 3000, room = ROOM } = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: START });
  const tick = ms => t.mock.timers.tick(ms);
  function global(name, value) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    });
  }
  const status = {}, statuses = [], sent = [], beacons = [], accesses = [];
  const storage = new Proxy({}, { get(_, key) { accesses.push(key); throw Error('private profile leaked'); } });
  global('document', Object.assign(new EventTarget(), {
    visibilityState: 'visible', getElementById: id => id === 'save-status-text' ? status : null, querySelectorAll: () => []
  }));
  global('window', new EventTarget());
  global('localStorage', storage);
  global('sessionStorage', storage);
  global('navigator', { sendBeacon(url, blob) { beacons.push({ url, blob }); return true; } });
  const game = {
    privateWorld: true, guest: true, host: true, owner: OWNER, room, ticket: 'ticket', csrf: 'csrf',
    saveStatus: data => statuses.push(data), lockInput(value) { this.transferring = value; }
  };
  global('mcGame', game);

  const outbox = new BlockEditOutbox(null, room, WRITER);
  outbox.markSharedWorld();
  let inventoryChanged, blockChanged, sequence = 0;
  const player = {
    playerName: OWNER, position: { x: 32, y: 12, z: 32 }, height: 1.75, isActive: true,
    addInventoryListener(fn) { inventoryChanged = fn; },
    restoreProgress(data) {
      this.inventory = { ...data.inventory };
      this.position = { ...data.position };
      this.armor = { ...data.armor };
      this.pickupRoom = data.pickupRoom;
      inventoryChanged();
      return true;
    },
    serializeProgress() {
      return { inventory: { ...this.inventory }, position: { ...this.position }, armor: { ...this.armor } };
    }
  };
  const world = {
    getBlock() { return { id: 0 }; },
    addBlockChangeListener(fn) { blockChanged = fn; }
  };
  const mp = {
    connected: true, gameplayRoomKey: room, accountGame: game, token: 'session-a',
    isProfileSaveBlocked: () => false, isBlockInventoryActionPending() { return this.blocked; },
    isWeaponUpgradePending: () => false, isDoorActionPending: () => false,
    getProfileSaveSessionToken() { return this.token; },
    prepareProfileSave(data) { return { ...data, saveSession: this.token, saveSequence: ++sequence }; },
    flushPendingBlockEdits() { outbox.seal(); },
    privateBlockBatches() { return outbox.batches(); },
    sendSaveProgress(data) {
      if (this.failSend) return false;
      sent.push({ ...data, sentAt: Date.now() });
      return true;
    }
  };
  const manager = new SaveManager({ world, player, mpClient: mp });
  function init(overrides = {}) {
    mp.onInitReceived({
      room, profileName: OWNER, saveSession: mp.token, privateSavedAt: savedAt,
      worldSavedAt: START + 99999,
      savedProfile: { name: OWNER, inventory: { stone: 3 }, armor: { chest: 'iron' }, position: { x: 32, y: 12, z: 32 } },
      ...overrides
    });
  }
  function ack(data = sent.at(-1), overrides = {}) {
    const { name: profileName, room, saveSession, saveSequence, blockFence } = data;
    mp.onSaveAck({ type: 'save_ack', profileName, room, saveSession, saveSequence, blockFence,
      ok: true, savedAt: Date.now(), ...overrides });
  }
  function block(x, notify = true) {
    if (notify) outbox.record({ x, y: 7, z: 4, blockId: 3 });
    blockChanged(x, 7, 4, 3, notify);
    mp.flushPendingBlockEdits();
  }
  init();
  return { tick, game, mp, player, outbox, block, inventoryChanged, init, ack, manager, sent,
    status, statuses, last: () => statuses.at(-1), beacons, accesses };
}

test('private hydration and idle movement use only this room, never offline caches or another player’s save time', t => {
  const b = browser(t);
  assert.deepEqual(b.last(), { state: 'saved', savedAt: START - 3000 });
  assert.equal(b.statuses.length, 1);
  assert.equal(b.player.pickupRoom, ROOM);
  assert.equal(b.player.armor.chest, 'iron');
  b.block(42, false); // peer broadcast or server correction
  b.player.position.x = 54;
  b.tick(28999);
  assert.equal(b.sent.length, 0);
  b.tick(1);
  assert.equal(b.sent.length, 1);
  assert.equal(b.sent[0].position.x, 54);
  assert.deepEqual(b.last(), { state: 'saving', savedAt: START - 3000 });
  b.tick(300);
  b.ack();
  assert.equal(b.last().savedAt, START + 29300);
  assert.match(b.status.textContent, /^已保存 \d\d:\d\d$/);
  b.player.isActive = false;
  b.tick(30000);
  assert.equal(b.sent.length, 1);
  assert.deepEqual(b.accesses, []);
});

test('a quiet inventory saves after 1.5 s, continuous inventory and building have bounded batches', t => {
  const b = browser(t);
  b.inventoryChanged();
  b.tick(1499);
  assert.equal(b.sent.length, 0);
  b.tick(1);
  assert.equal(b.sent.length, 1);
  b.ack();
  for (const kind of ['inventory', 'blocks']) {
    let lastConfirmation = Date.now();
    const start = b.sent.length;
    for (let n = 1; n <= 55; n++) {
      if (kind === 'inventory') {
        b.player.inventory.stone++;
        b.inventoryChanged();
      } else b.block(n);
      b.tick(250);
      const request = b.sent.at(-1);
      if (request.sentAt > lastConfirmation) {
        assert.ok(Date.now() - lastConfirmation <= 5000);
        if (kind === 'blocks') assert.ok(request.blockFence[WRITER] > 0);
        b.ack();
        lastConfirmation = Date.now();
      }
    }
    assert.ok(b.sent.length - start >= 3);
    b.tick(1500);
    b.ack();
    assert.equal(b.last().state, 'saved');
    assert.equal(b.sent.at(-1).inventory.stone, b.player.inventory.stone);
  }
  assert.equal(b.sent.at(-1).blockFence[WRITER], 55);
  assert.deepEqual(b.accesses, []);
});

test('binding waits for the exact personal and block receipt, including changes while waiting', async t => {
  const b = browser(t);
  b.block(1);
  b.block(2);
  const done = b.game.flushPrivate();
  const also = b.game.flushPrivate();
  assert.equal(b.sent.length, 1);
  assert.equal(b.sent[0].blockFence[WRITER], 2);
  for (const patch of [
    { type: 'weapon_upgrade_result' }, { room: 'pw_b' }, { profileName: 'P987' }, { saveSequence: 2 },
    { saveSession: 'old' }, { savedAt: null }, { savedAt: START - 9000 }, { blockFence: undefined },
    { blockFence: { [WRITER]: 1 } }, { blockFence: {}, blockCount: 9999 }
  ]) b.ack(b.sent[0], patch);
  b.mp.onSaveAck({ type: 'save_ack', manual: true, ok: true, savedAt: START, profileName: OWNER });
  assert.deepEqual(b.last(), { state: 'saving', savedAt: START - 3000 });
  b.block(3);
  b.ack();
  assert.deepEqual(b.last(), { state: 'saving', savedAt: START });
  b.tick(1);
  assert.equal(b.sent.length, 2);
  assert.equal(b.sent[1].blockFence[WRITER], 3);
  b.ack(b.sent[0], { savedAt: START + 8888 });
  assert.equal(b.last().state, 'saving');
  b.ack();
  assert.equal(await done, START + 1);
  assert.equal(await also, START + 1);
  assert.equal(b.last().state, 'saved');
});

test('disk failure, a dropped ACK and a failed send preserve last success and retry the same sequence', async t => {
  const b = browser(t);
  const failed = assert.rejects(b.game.flushPrivate(), /还没存好/);
  b.ack(undefined, { ok: false, reason: 'disk' });
  await failed;
  assert.deepEqual(b.last(), { state: 'failed', savedAt: START - 3000 });
  assert.match(b.status.textContent, /正在重试.*上次保存/);
  b.tick(1000);
  assert.equal(b.sent.length, 2);
  assert.equal(b.sent[1].saveSequence, b.sent[0].saveSequence);
  b.tick(3000);
  assert.equal(b.last().state, 'failed');
  b.tick(1000);
  assert.equal(b.sent[2].saveSequence, b.sent[0].saveSequence);
  b.ack();
  assert.deepEqual(b.last(), { state: 'saved', savedAt: Date.now() });
  b.mp.failSend = true;
  await assert.rejects(b.game.flushPrivate());
  b.mp.failSend = false;
  b.tick(1000);
  b.ack();
  assert.equal(b.last().state, 'saved');
  const missing = assert.rejects(b.game.flushPrivate());
  b.tick(3000);
  await missing;
  assert.equal(b.last().state, 'failed');
  b.player.inventory.stone = 16;
  b.inventoryChanged();
  b.tick(1000);
  assert.equal(b.sent.at(-1).inventory.stone, 16);
  b.ack();
  b.tick(6000);
  assert.equal(b.last().state, 'saved');
});

test('pending inventory action settles before flush, timeout rejects and existing transfer stays separate', async t => {
  const b = browser(t);
  b.mp.blocked = true;
  const done = b.game.flushPrivate();
  b.tick(600);
  assert.equal(b.sent.length, 0);
  b.player.inventory.stone = 7;
  b.inventoryChanged();
  b.mp.blocked = false;
  b.tick(80);
  assert.equal(b.sent[0].inventory.stone, 7);
  b.ack();
  await done;
  b.mp.guidePending = true;
  const blocked = assert.rejects(b.game.flushPrivate());
  b.tick(8000);
  await blocked;
  assert.equal(b.sent.length, 1);
  b.mp.guidePending = false;
  b.game.transfer.start('nonce');
  assert.equal(b.sent.at(-1).handover, 'nonce');
  assert.equal(b.game.transferring, true);
  b.game.transfer.stop('nonce');
  assert.equal(b.game.transferring, false);
});

test('leaving sends one ordered fence per attempt via WS and beacon, neither transport implies success', async t => {
  const b = browser(t);
  b.block(2);
  b.player.inventory.stone = 5;
  b.inventoryChanged();
  document.visibilityState = 'hidden';
  document.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new Event('pagehide'));
  window.dispatchEvent(new Event('beforeunload'));
  assert.equal(b.beacons.length, 3);
  for (const [index, { url, blob }] of b.beacons.entries()) {
    assert.equal(url, '/api/save-profile');
    const payload = JSON.parse(await blob.text());
    const { sentAt, ...request } = b.sent[index];
    assert.deepEqual(payload, { ...request, ticket: b.game.ticket, csrf: b.game.csrf });
    assert.equal(payload.room, ROOM);
    assert.equal(payload.blockFence[WRITER], 1);
    assert.equal(payload.inventory.stone, 5);
  }
  assert.deepEqual(b.last(), { state: 'saving', savedAt: START - 3000 });
  assert.equal(new Set(b.sent.map(packet => packet.saveSequence)).size, 1);
  b.player.position.x++;
  window.dispatchEvent(new Event('pagehide'));
  assert.equal(b.sent.at(-1).saveSequence, 2);
  b.ack(b.sent[0]);
  assert.equal(b.last().state, 'saving');
  b.ack();
  assert.equal(b.last().state, 'saved');
  b.mp.blocked = true;
  window.dispatchEvent(new Event('pagehide'));
  assert.equal(b.beacons.length, 4);
  b.player.inventory.stone = 9;
  b.mp.blocked = false;
  b.tick(80);
  assert.equal(b.beacons.length, 5);
  assert.equal(JSON.parse(await b.beacons.at(-1).blob.text()).inventory.stone, 9);
  assert.deepEqual(b.accesses, []);
});

test('disconnect rejects a flush immediately and reconnect does not replay a former session or another room', async t => {
  const b = browser(t);
  const pending = assert.rejects(b.game.flushPrivate(), /连接已改变/);
  b.mp.connected = false;
  b.mp.onConnectionChange(false);
  await pending;
  b.ack();
  b.tick(10000);
  assert.equal(b.sent.length, 1);
  assert.deepEqual(b.last(), { state: 'offline', savedAt: START - 3000 });
  assert.equal(b.game.paused, true);
  assert.equal(b.manager.profileHydrated, false);
  await assert.rejects(b.game.flushPrivate());
  b.mp.connected = true;
  b.mp.onConnectionChange(true);
  b.mp.token = 'session-b';
  b.init({ room: 'pw_b' });
  b.init({ saveSession: 'session-a' });
  b.init({ savedProfile: { name: 'OTHER' } });
  assert.equal(b.manager.profileHydrated, false);
  b.init({ privateSavedAt: START, savedProfile: { name: OWNER, inventory: { stone: 9 }, position: b.player.position } });
  assert.equal(b.player.inventory.stone, 9);
  assert.equal(b.manager.profileHydrated, true);
  b.ack(b.sent[0], { savedAt: Date.now() });
  assert.equal(b.last().savedAt, START);
  b.inventoryChanged();
  globalThis.mcGame = { ...b.game, room: 'pw_other', saveStatus: () => assert.fail('stale callback') };
  b.tick(40000);
  window.dispatchEvent(new Event('pagehide'));
  assert.equal(b.sent.length, 1);
  assert.equal(b.beacons.length, 0);
  assert.deepEqual(b.accesses, []);
});

test('fresh private entry never trusts room time, unscoped block acknowledgement or missing block wiring', async t => {
  const b = browser(t, { savedAt: null });
  assert.deepEqual(b.last(), { state: 'saving', savedAt: null });
  b.tick(1500);
  b.ack();
  b.block(4);
  delete b.mp.privateBlockBatches;
  await assert.rejects(b.game.flushPrivate());
  assert.equal(b.last().state, 'failed');
  assert.equal(b.sent.length, 1);
  assert.deepEqual(b.accesses, []);
});

test('a delayed ACK advances the previous batch while newer activity stays pending, a busy stream cannot mask timeout', t => {
  const b = browser(t);
  b.inventoryChanged();
  b.tick(1500);
  b.player.inventory.stone = 8;
  b.inventoryChanged();
  b.tick(1700);
  assert.equal(b.sent.length, 1);
  b.ack();
  assert.deepEqual(b.last(), { state: 'saving', savedAt: Date.now() });
  b.tick(1);
  assert.equal(b.sent.length, 2);
  assert.equal(b.sent[1].inventory.stone, 8);
  b.player.inventory.stone = 7;
  b.inventoryChanged();
  b.tick(1500);
  assert.equal(b.sent.length, 2);
  b.tick(1500);
  assert.equal(b.last().state, 'failed');
  b.tick(1000);
  assert.equal(b.sent[2].inventory.stone, 7);
  b.ack();
  assert.equal(b.last().state, 'saved');
});

test('an action consuming a newer sequence forces a fresh snapshot, stale failures cannot invalidate it', t => {
  const b = browser(t);
  b.game.save();
  b.ack(undefined, { ok: false, reason: 'stale' });
  b.player.inventory.stone = 11;
  b.tick(1000);
  assert.equal(b.sent[1].saveSequence, 2);
  assert.equal(b.sent[1].inventory.stone, 11);
  b.ack();
  b.ack(b.sent[0], { ok: false, reason: 'disk' });
  assert.equal(b.last().state, 'saved');
  b.tick(4000);
  assert.equal(b.sent.length, 2);
});

test('private block outboxes can resume in memory but do not restore across sessions or rooms', async t => {
  const b = browser(t);
  const { createPrivateBlockOutbox } = await import('../scripts/privateProgress.js');
  const live = createPrivateBlockOutbox(b.game);
  live.record({ x: 2, y: 7, z: 5, blockId: 1 });
  assert.equal(live.seal(), true);
  const [first] = live.batches();
  assert.equal(first.sequence, 1);
  assert.equal(live.pendingEdits().size, 1);
  for (const game of [b.game, { ...b.game, room: 'pw_other' }, { ...b.game, owner: 'OTHER' }]) {
    const next = createPrivateBlockOutbox(game);
    assert.equal(next.pendingEdits().size, 0);
    next.record({ x: 2, y: 7, z: 5, blockId: 2 });
    next.seal();
    assert.equal(next.acknowledge(first), false);
    assert.notEqual([...next.batches()][0].writerId, first.writerId);
  }
  assert.equal(live.acknowledge(first), true);
  assert.deepEqual(b.accesses, []);
});

test('private saves cannot import offline inventory or resume from unconfirmed room metadata', t => {
  const b = browser(t);
  assert.equal(b.manager.commitOfflineInventory({ stone: 450 }), false);
  assert.equal(b.manager.stageOfflineWorldItem(), false);
  assert.equal(b.player.inventory.stone, 3);
  b.init({ privatePending: true, worldSavedAt: START + 80000 });
  assert.deepEqual(b.last(), { state: 'saving', savedAt: START - 3000 });
  b.tick(1500);
  b.ack();
  assert.equal(b.last().savedAt, Date.now());
  assert.deepEqual(b.accesses, []);
});

test('a replayed placement does not refund inventory on reconnect and fences the handover', t => {
  const b = browser(t);
  b.block(51);
  const batch = Array.from(b.outbox.batches())[0];
  batch.progress = b.mp.prepareProfileSave({name:OWNER,room:ROOM,inventory:{stone:2}});
  b.init({saveSessionResumed:true,saveSessionSequence:0});
  assert.equal(b.player.inventory.stone,2);
  b.tick(4000);
  assert.equal(b.sent.at(-1).inventory.stone,2);
  b.game.transfer.start('handover-nonce');
  const final = b.sent.at(-1);
  assert.equal(final.privateProgress,true);
  assert.equal(final.room,ROOM);
  assert.equal(final.blockFence[WRITER],1);
  assert.equal(final.inventory.stone,2);
  b.game.transfer.stop();
  b.init({saveSessionSequence:batch.progress.saveSequence});
  assert.equal(b.player.inventory.stone,3,'newer server snapshot wins');
});
