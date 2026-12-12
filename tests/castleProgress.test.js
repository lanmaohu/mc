import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildCastleLayout } from '../scripts/castleBuilder.js';
import { castleGuardId, createCastleState } from '../scripts/castleState.js';
import { attachMultiplayerWebSocket } from '../scripts/server/mpServerPlugin.js';

const castleSite = { generated: true, x: 10, z: 20, baseY: 10, chest: { x: 10, y: 20, z: 20 } };
const playerPosition = { x: 10, y: 21, z: 21 };
const dropPosition = { x: 10, y: 20.1, z: 21 };

class RoomClient extends EventEmitter {
  writable = true;
  messages = [];

  setNoDelay() {}

  write(frame) {
    if (!Buffer.isBuffer(frame) || frame[0] !== 0x81) return;
    const length = frame[1] & 0x7f;
    const headerSize = length < 126 ? 2 : length === 126 ? 4 : 10;
    this.messages.push(JSON.parse(frame.subarray(headerSize).toString('utf8')));
  }

  send(type, fields = {}) {
    const payload = Buffer.from(JSON.stringify({ type, ...fields }));
    const header = payload.length < 126
      ? Buffer.from([0x81, payload.length])
      : Buffer.from([0x81, 126, payload.length >> 8, payload.length & 0xff]);
    this.emit('data', Buffer.concat([header, payload]));
  }

  last(type) {
    return this.messages.filter((message) => message.type === type).at(-1);
  }

  close() {
    this.writable = false;
    this.emit('close');
  }
}

function startRoom(saveDir) {
  const server = new EventEmitter();
  attachMultiplayerWebSocket(server, { saveDir });
  const connections = [];
  return {
    join(name, fields = {}) {
      const client = new RoomClient();
      connections.push(client);
      server.emit('upgrade', {
        url: '/mp-ws?room=castle-test',
        headers: { 'sec-websocket-key': 'test' }
      }, client, Buffer.alloc(0));
      client.send('join', { name, ...playerPosition, ...fields });
      client.send('player_update', { isActive: true, ...playerPosition });
      return client;
    },
    close() {
      for (const client of connections) client.close();
      server.emit('close');
    }
  };
}

function createRoomFixture(t, castle, profiles = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mc-castle-regression-'));
  const saveDir = join(dir, 'saves');
  mkdirSync(saveDir);
  const roomFile = join(saveDir, 'room_castle-test.json');
  writeFileSync(roomFile, JSON.stringify({ castle, profiles }));
  let room;
  t.after(() => {
    room?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    dir,
    saveDir,
    restart() {
      room?.close();
      room = startRoom(saveDir);
      return room;
    },
    read() {
      return JSON.parse(readFileSync(roomFile, 'utf8'));
    }
  };
}

test('castle key survives restart, is shared, and is granted exactly once', (t) => {
  const fixture = createRoomFixture(t, castleSite);
  const firstRoom = fixture.restart();
  const firstHost = firstRoom.join('Host');
  firstHost.send('castle_king_killed', { keyDrop: dropPosition });
  assert.deepEqual(fixture.read().castle.keyDrop, dropPosition);

  const resumedRoom = fixture.restart();
  const host = resumedRoom.join('Host');
  const guest = resumedRoom.join('Guest');
  assert.deepEqual(guest.last('init').castle.keyDrop, dropPosition);

  guest.send('castle_key_pickup');
  host.send('castle_key_pickup');
  guest.send('castle_key_pickup');

  const saved = fixture.read();
  assert.equal(saved.castle.keyHolder, 'GUEST');
  assert.equal(saved.castle.keyDrop, null);
  assert.equal(saved.profiles.GUEST.inventory.castleKey, 1);
  assert.equal(saved.profiles.HOST, undefined);
  assert.equal(guest.messages.filter((message) => message.type === 'castle_key_picked_up').length, 1);
});

test('room generation publishes castle layout and marker only after both are saved', (t) => {
  const fixture = createRoomFixture(t, createCastleState());
  const room = fixture.restart();
  const host = room.join('Host', { atomicCastleGeneration: true });
  const guest = room.join('Guest', { atomicCastleGeneration: true });
  const legacyGuest = room.join('Legacy');
  assert.equal(host.last('init').atomicCastleGeneration, true);
  const site = { x: 67, z: 32, baseY: 10 };
  const layout = buildCastleLayout(site);

  const backup = join(fixture.dir, 'original-saves');
  renameSync(fixture.saveDir, backup);
  writeFileSync(fixture.saveDir, 'block writes during generation');
  host.send('castle_generated', { castle: site });
  assert.equal(guest.last('castle_state'), undefined);
  assert.equal(legacyGuest.last('block_change'), undefined);
  guest.send('request_sync');
  assert.equal(guest.last('sync_snapshot').castle.generated, false);
  assert.deepEqual(guest.last('sync_snapshot').blocks, []);
  host.send('request_sync', { name: 'Host' });
  assert.equal(host.last('sync_snapshot').castle.generated, false);
  assert.deepEqual(host.last('sync_snapshot').blocks, []);

  rmSync(fixture.saveDir);
  renameSync(backup, fixture.saveDir);
  host.send('castle_generated', { castle: site });
  const update = guest.last('castle_state');
  assert.deepEqual(update.castle.chest, layout.chest);
  assert.deepEqual(update.blocks, layout.blocks.map(({ id, ...edit }) => ({ ...edit, blockId: id })));
  assert.deepEqual(legacyGuest.messages.filter((message) => message.type === 'block_change')
    .map(({ type, ...edit }) => edit), update.blocks);
  assert.deepEqual(legacyGuest.last('castle_state').castle, update.castle);
  assert.equal(fixture.read().castle.generated, true);
  assert.deepEqual(fixture.read().blocks, layout.blocks.map(({ x, y, z, id }) => [x, y, z, id]));

  const resumed = fixture.restart().join('Host');
  assert.deepEqual(resumed.last('init').castle.chest, layout.chest);
  assert.deepEqual(resumed.last('init').blocks, update.blocks);
});

test('chest rewards survive a lost reply and stale inventory save', (t) => {
  const fixture = createRoomFixture(t, { ...castleSite, kingDead: true, keyHolder: 'GUEST' }, {
    GUEST: { name: 'Guest', inventory: { castleKey: 1, stone: 4 } }
  });
  const guest = fixture.restart().join('Guest');
  const beforeOpen = guest.last('init').savedProfile;
  guest.send('castle_chest_open');

  const opened = fixture.read();
  const receipt = opened.profiles.GUEST.castleRewardId;
  assert.equal(typeof receipt, 'string');
  assert.equal(opened.castle.chestOpened, true);
  assert.equal(opened.profiles.GUEST.inventory.castleKey, 0);
  assert.equal(opened.profiles.GUEST.inventory.stone, 36);

  guest.send('save_progress', {
    ...beforeOpen,
    inventory: { ...beforeOpen.inventory, stone: 6 },
    manual: true
  });
  assert.equal(fixture.read().profiles.GUEST.inventory.stone, 38);
  assert.equal(fixture.read().profiles.GUEST.inventory.castleKey, 0);

  const resumed = fixture.restart().join('Guest');
  assert.equal(resumed.last('init').savedProfile.castleRewardId, receipt);
  assert.equal(resumed.last('init').savedProfile.inventory.stone, 38);
  resumed.send('castle_chest_open');
  assert.equal(resumed.last('castle_chest_rejected').reason, 'opened');
  resumed.send('save_progress', {
    ...resumed.last('init').savedProfile,
    inventory: { ...resumed.last('init').savedProfile.inventory, stone: 37 },
    manual: true
  });
  assert.equal(fixture.read().profiles.GUEST.inventory.stone, 37);
});

test('a failed room write leaves the chest available and grants rewards on retry once', (t) => {
  const fixture = createRoomFixture(t, { ...castleSite, kingDead: true, keyHolder: 'GUEST' }, {
    GUEST: { name: 'Guest', inventory: { castleKey: 1, stone: 4 } }
  });
  const guest = fixture.restart().join('Guest');
  const backup = join(fixture.dir, 'original-saves');
  renameSync(fixture.saveDir, backup);
  writeFileSync(fixture.saveDir, 'block writes during first open');
  guest.send('castle_chest_open');
  assert.equal(guest.last('castle_chest_rejected').reason, 'save_failed');
  assert.equal(guest.last('castle_chest_rejected').castle.chestOpened, false);
  assert.equal(guest.last('castle_chest_opened'), undefined);

  rmSync(fixture.saveDir);
  renameSync(backup, fixture.saveDir);
  guest.send('castle_chest_open');
  assert.equal(fixture.read().profiles.GUEST.inventory.stone, 36);
  assert.equal(fixture.read().profiles.GUEST.inventory.castleKey, 0);
  assert.equal(fixture.read().castle.chestOpened, true);
});

test('legacy unopened castle recovers a lost key or preserves its original holder', (t) => {
  const legacy = { ...castleSite, kingDead: true };
  const lostKey = createRoomFixture(t, legacy).restart().join('Guest').last('init');
  assert.ok(lostKey.castle.keyDrop);
  assert.equal(lostKey.castle.keyHolder, null);

  const holder = createRoomFixture(t, legacy, {
    GUEST: { name: 'Guest', inventory: { castleKey: 1 } }
  }).restart().join('Guest').last('init');
  assert.equal(holder.castle.keyDrop, null);
  assert.equal(holder.castle.keyHolder, 'GUEST');
  assert.equal(holder.savedProfile.inventory.castleKey, 1);
});

test('offline castle reward receipt survives local castle serialization', () => {
  const saved = { ...castleSite, kingDead: true, chestOpened: true, offlineReward: { id: 'earned', holder: 'HB' } };
  const state = createCastleState(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(state.offlineReward, saved.offlineReward);
  assert.equal(state.keyHolder, null);
  assert.equal(state.keyDrop, null);
});

test('a castle guard preserves confirmed damage through a host change and respawned room', (t) => {
  const fixture = createRoomFixture(t, castleSite);
  const room = fixture.restart();
  const host = room.join('Host');
  const guest = room.join('Guest');
  host.send('castle_guards_spawned', { slots: [0, 1, 2] });
  const id = castleGuardId(castleSite, 0);
  const defeated = castleGuardId(castleSite, 1);
  const ambient = castleGuardId(castleSite, 2);

  guest.send('castle_guard_health', { mobId: id, hp: 1 });
  assert.equal(fixture.read().castle.guardHealth[0], 60);
  host.send('castle_guard_health', { mobId: id, hp: 43.2 });
  host.send('castle_guard_health', { mobId: id, hp: 59 });
  host.send('castle_guard_health', { mobId: ambient, hp: 0 });

  assert.equal(fixture.read().castle.guardHealth[0], 44);
  assert.equal(fixture.read().castle.guardHealth[2], 0);
  assert.equal(fixture.read().sharedScore.kills, 0);

  const kill = { mobId: defeated, typeKey: 'patrolZombie', attackerId: guest.last('init').selfId };
  host.send('mob_killed', kill);
  host.close();
  assert.equal(guest.last('host_change').castle.guardHealth[0], 44);
  assert.equal(guest.last('host_change').castle.guardHealth[1], 0);
  guest.send('castle_guards_spawned', { slots: [0, 1, 2] });
  guest.send('mob_killed', kill);

  const resumed = fixture.restart().join('Guest');
  assert.deepEqual(resumed.last('init').castle.guardHealth, [44, 0, 0, null, null, null]);
  assert.equal(resumed.last('init').sharedScore.kills, 1);
});

test('guard defeat and its score retry together when a room save fails', (t) => {
  const fixture = createRoomFixture(t, castleSite);
  const room = fixture.restart();
  const host = room.join('Host');
  const guest = room.join('Guest');
  host.send('castle_guards_spawned', { slots: [0] });

  const kill = {
    mobId: castleGuardId(castleSite, 0), typeKey: 'patrolZombie', attackerId: guest.last('init').selfId
  };
  const backup = join(fixture.dir, 'original-saves');
  renameSync(fixture.saveDir, backup);
  writeFileSync(fixture.saveDir, 'block writes when the guard is defeated');
  try {
    host.send('mob_killed', kill);
    assert.equal(guest.last('mob_killed'), undefined);
    assert.equal(guest.last('castle_state').castle.guardHealth[0], 60);
  } finally {
    rmSync(fixture.saveDir);
    renameSync(backup, fixture.saveDir);
  }

  host.close();
  guest.send('mob_killed', kill);
  guest.send('mob_killed', kill);
  assert.equal(fixture.read().castle.guardHealth[0], 0);
  assert.equal(fixture.read().sharedScore.kills, 1);
  assert.equal(guest.messages.filter(({ type }) => type === 'mob_killed').length, 1);
});

test('legacy ordinary guard posts migrate once without reopening old castle progress', (t) => {
  const legacy = { ...castleSite, guardSlots: [0, 2] };
  const fixture = createRoomFixture(t, legacy);
  const host = fixture.restart().join('Host');
  assert.deepEqual(host.last('init').castle.guardHealth, [60, null, 45, null, null, null]);
  host.send('castle_guard_health', { mobId: castleGuardId(castleSite, 0), hp: 0 });
  const rejoined = fixture.restart().join('Host');
  assert.deepEqual(rejoined.last('init').castle.guardHealth, [0, null, 45, null, null, null]);

  const completed = createCastleState({ ...legacy, kingDead: true, chestOpened: true });
  assert.equal(completed.chestOpened, true);
  assert.deepEqual(completed.guardHealth, [0, 0, 0, 0, 0, 0]);
  const held = createCastleState({ ...legacy, kingDead: true, keyHolder: 'GUEST' });
  assert.equal(held.keyHolder, 'GUEST');
  assert.deepEqual(held.guardHealth, completed.guardHealth);
  assert.deepEqual(createCastleState({ ...legacy, kingDead: true }).guardHealth, completed.guardHealth);
});
