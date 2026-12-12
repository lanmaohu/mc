import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DataStore } from '../scripts/dataStore.js';
import { readOfflineWorld, restoreOfflineDoors, saveOfflineWorld } from '../scripts/offlineWorld.js';
import { attachMultiplayerWebSocket } from '../scripts/server/mpServerPlugin.js';

class LocalWebSocket extends EventEmitter {
  received = [];
  writable = true;

  write(chunk) {
    if (typeof chunk === 'string') return;
    const size = chunk[1] & 127;
    const offset = size === 127 ? 10 : size === 126 ? 4 : 2;
    const message = JSON.parse(chunk.subarray(offset).toString());
    this.received.push(message);
  }

  send(message) {
    const body = Buffer.from(JSON.stringify(message));
    const long = body.length >= 126;
    const header = Buffer.alloc(long ? 4 : 2);
    header[0] = 0x81;
    header[1] = long ? 126 : body.length;
    if (long) header.writeUInt16BE(body.length, 2);
    this.emit('data', Buffer.concat([header, body]));
  }

  getMessage(type) {
    return this.received.filter((message) => message.type === type).at(-1);
  }

  setNoDelay() {}
  end() {
    this.writable = false;
    this.emit('close');
  }
  destroy() { this.end(); }
}

function setup(t) {
  const saveDir = mkdtempSync(join(tmpdir(), 'mc-door-room-'));
  let server;
  const restart = () => {
    server?.emit('close');
    server = new EventEmitter();
    attachMultiplayerWebSocket(server, { saveDir });
  };
  restart();
  t.after(() => {
    server.emit('close');
    rmSync(saveDir, { recursive: true, force: true });
  });

  return {
    connect(name, saveSession, room = 'default') {
      const socket = new LocalWebSocket();
      server.emit('upgrade', {
        url: '/mp-ws?room=' + room,
        headers: { 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' }
      }, socket, Buffer.alloc(0));
      socket.send({ type: 'join', name, profileSaveSessions: true, roomDoorActions: true, retrySafeSaveSessions: true, saveSession });
      return socket;
    },
    readDisk(room = 'default') {
      return JSON.parse(readFileSync(join(saveDir, 'room_' + room + '.json')));
    },
    restart,
    saveDir
  };
}

function action(socket, requestId, verb, y, door, saveSequence, x = 32) {
  socket.send({
    type: 'door_action', requestId, action: verb, doorPosition: { x, y, z: 35 },
    position: {x:32,y:22.25,z:32}, inventory: { door }, saveSequence, saveSession: socket.getMessage('init').saveSession
  });
}

function confirm(host, ok) {
  const check = host.getMessage('door_place_check');
  assert.ok(check);
  host.send({ type: 'door_place_result', targetId: check.targetId, requestId: check.requestId, ok });
}

test('placing a complete door saves both cells and one debit before confirming, even with competing players', (t) => {
  const { connect, readDisk, restart } = setup(t);
  const host = connect('Host');
  const guest = connect('Guest');
  for (const socket of [host, guest]) {
    socket.send({ type: 'player_update', x:32, y:22.25, z:32 });
    action(socket, socket.getMessage('init').profileName, 'place', 21, 2, 1);
  }
  confirm(host, true);
  assert.equal(guest.getMessage('door_result')?.ok, true);
  const hostId = host.getMessage('init').selfId;
  host.send({ type:'door_place_result', targetId:hostId, requestId:'Host', ok:true });
  assert.equal(host.getMessage('door_result')?.ok, false);
  assert.equal(readDisk().profiles.GUEST.inventory.door, 1);
  assert.deepEqual(readDisk().profiles.GUEST.position, {x:32,y:22.25,z:32});
  assert.equal(readDisk().profiles.HOST, undefined);
  assert.deepEqual(readDisk().blocks, [[32,21,35,17,{doorBase:21}],[32,22,35,17,{doorBase:21}]]);
  action(guest, 'Guest', 'place', 21, 2, 1);
  assert.equal(guest.getMessage('door_result')?.ok, true);
  assert.equal(readDisk().profiles.GUEST.inventory.door, 1);
  const token = guest.getMessage('init').saveSession;
  restart();
  const returned = connect('Guest', token);
  assert.equal(returned.getMessage('init').doorReceipt?.requestId, 'Guest');
  assert.deepEqual(returned.getMessage('init').blocks.map(b=>b.doorBase), [21,21]);
});

test('a rejected ceiling, blocked standing space and failed write leave the door and inventory untouched', (t) => {
  const { connect, readDisk, saveDir } = setup(t);
  const host = connect('Host');
  host.send({ type: 'player_update', x:32, y:22.25, z:32 });
  action(host, 'ceiling', 'place', 21, 2, 1);
  confirm(host, false);
  assert.equal(host.getMessage('door_result')?.reason, 'blocked');
  assert.deepEqual(readDisk().blocks, []);
  const guest = connect('Guest');
  guest.send({ type: 'player_update', x:32, y:22.25, z:35 });
  action(host, 'occupied', 'place', 21, 2, 2);
  assert.equal(host.getMessage('door_result')?.reason, 'blocked');
  guest.end();
  action(host, 'write', 'place', 21, 2, 3);
  const backup = saveDir + '.backup';
  renameSync(saveDir, backup);
  writeFileSync(saveDir, 'force failed mkdir/save');
  try {
    confirm(host, true);
    assert.equal(host.getMessage('door_result')?.reason, 'save_failed');
  } finally {
    rmSync(saveDir, {force:true});
    renameSync(backup, saveDir);
  }
  assert.equal(readDisk().profiles.HOST, undefined);
  assert.deepEqual(readDisk().blocks, []);
  action(host, 'write', 'place', 21, 2, 3);
  confirm(host, true);
  assert.equal(host.getMessage('door_result')?.ok, true);
  assert.equal(readDisk().profiles.HOST.inventory.door, 1);
  assert.equal(readDisk().blocks.length, 2);
});

test('opening or mining a legacy stacked door does not affect the other pair', (t) => {
  const {connect,readDisk} = setup(t);
  const host = connect('Host');
  host.send({ type:'player_update', x:32,y:22.25,z:32 });
  for(let y=21;y<=24;y++) host.send({type:'block_change',x:32,y,z:35,blockId:17});
  action(host,'toggle','toggle',22,0,1);
  assert.deepEqual(readDisk().blocks.map(b=>b[3]),[18,18,17,17]);
  assert.equal(host.getMessage('door_blocks').edits.length,2);
  action(host,'mine','break',23,0,2);
  assert.deepEqual(readDisk().blocks.map(b=>b[3]),[18,18,0,0]);
  assert.equal(host.getMessage('door_result').action,'break');
});
test('offline placement commits both block cells and matching tags in the same world snapshot', (t) => {
  const values = new Map();
  globalThis.localStorage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  globalThis.window = { location: { host: 'door-test' } };
  t.after(() => { delete globalThis.localStorage; delete globalThis.window; });
  const makeWorld = () => {
    const dataStore = new DataStore();
    return {
      dataStore, params: {}, chunkSize: { width: 32, height: 32 },
      worldToChunkCoords: (x, y, z) => ({ chunk: { x: 0, z: 0 }, block: { x, y, z } }),
      getTerrainBlockId: (x, y, z) => dataStore.get(0, 0, x, y, z)
    };
  };
  const world = makeWorld();
  const edits = [21, 22].map(y => ({ x: 4, y, z: 5, blockId: 17, doorBase: 21 }));
  assert.equal(saveOfflineWorld(world, null, edits), true);
  const restored = makeWorld();
  const snapshot = readOfflineWorld();
  restored.dataStore.data = snapshot.data;
  restoreOfflineDoors(restored, snapshot);
  assert.deepEqual(edits.map(e => restored.getTerrainBlockId(e.x,e.y,e.z)), [17,17]);
  assert.deepEqual([...restored.doorBases.values()].map(e => e.doorBase), [21,21]);
});
