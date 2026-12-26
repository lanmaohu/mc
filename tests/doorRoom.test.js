import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DataStore } from '../scripts/dataStore.js';
import { readOfflineWorld, restoreOfflineDoors, saveOfflineWorld } from '../scripts/offlineWorld.js';
import { attachMultiplayerWebSocket } from './roomFixture.js';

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
    connect(name, saveSession, room = 'default', durableDoorDrops = false) {
      const socket = new LocalWebSocket();
      server.emit('upgrade', {
        url: '/mp-ws?room=' + room,
        headers: { 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' }
      }, socket, Buffer.alloc(0));
      socket.send({ type: 'join', name, profileSaveSessions: true, roomDoorActions: true, durableDoorDrops, retrySafeSaveSessions: true, saveSession });
      return socket;
    },
    readDisk(room = 'default') {
      return JSON.parse(readFileSync(join(saveDir, 'room_' + room + '.json')));
    },
    restart,
    saveDir
  };
}

function action(socket, requestId, verb, y, door, saveSequence, x = 32, doorAxis) {
  socket.send({
    type: 'door_action', requestId, action: verb, doorPosition: { x, y, z: 35, doorAxis },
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

test('door axis survives either half being toggled and a restart, and occupants prevent closing', t => {
  const { connect, restart, readDisk } = setup(t);
  const owner = connect('Owner');
  const guest = connect('Guest');
  owner.send({ type: 'player_update', x: 32, y: 22.25, z: 32 });
  action(owner, 'new', 'place', 21, 1, 1, 32, 'z');
  confirm(owner, true);
  action(owner, 'open', 'toggle', 22, 0, 2);
  assert.deepEqual(guest.getMessage('door_blocks').edits.map(c => [c.y, c.blockId, c.doorAxis]),
    [[21, 18, 'z'], [22, 18, 'z']]);
  guest.send({ type: 'player_update', x: 32, y: 22.25, z: 35 });
  action(owner, 'occupied', 'toggle', 21, 0, 3);
  assert.equal(owner.getMessage('door_result').reason, 'blocked');
  assert.deepEqual(readDisk().blocks.map(b => b[3]), [18, 18]);
  guest.send({ type: 'player_update', x: 32, y: 22.25, z: 33 });
  action(owner, 'close', 'toggle', 21, 0, 4);
  assert.equal(owner.getMessage('door_result').ok, true);
  restart();
  const back = connect('Owner', owner.getMessage('init').saveSession);
  assert.deepEqual(back.getMessage('init').blocks.map(c => [c.y, c.blockId, c.doorAxis]),
    [[21, 17, 'z'], [22, 17, 'z']]);
});

test('underground mining and profile survive a room restart without exposing the void', t => {
  const { connect, restart, readDisk } = setup(t);
  const host = connect('Digger');
  const position = { x: 32, y: -1.75, z: 32 };
  host.send({ type: 'player_update', ...position });
  for (const y of [0, -1, -2, -3, -4]) {
    host.send({ type: 'block_change', x: 32, y, z: 32, blockId: 0 });
  }
  assert.equal(host.getMessage('block_change').blockId, 43);
  for (const y of [-3, -2]) host.send({ type: 'block_change', x: 32, y, z: 35, blockId: 0 });
  const token = host.getMessage('init').saveSession;
  host.send({
    type: 'door_action', requestId: 'underground', action: 'place',
    doorPosition: { x: 32, y: -3, z: 35, doorAxis: 'x' },
    position, inventory: { door: 1 }, saveSequence: 1, saveSession: token
  });
  confirm(host, true);
  assert.equal(host.getMessage('door_result').ok, true);
  assert.deepEqual(readDisk().profiles.DIGGER.position, position);
  restart();
  const init = connect('Digger', token).getMessage('init');
  assert.deepEqual(init.savedProfile.position, position);
  assert.deepEqual(init.blocks.filter(b => b.z === 32).map(b => b.y), [0, -1, -2, -3]);
  assert.deepEqual(init.blocks.filter(b => b.z === 35).map(b => b.doorBase), [-3, -3]);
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
  const edits = [21, 22].map(y => ({ x: 4, y, z: 5, blockId: 17, doorBase: 21, doorAxis: 'z' }));
  assert.equal(saveOfflineWorld(world, null, edits), true);
  const restored = makeWorld();
  const snapshot = readOfflineWorld();
  restored.dataStore.data = snapshot.data;
  restoreOfflineDoors(restored, snapshot);
  assert.deepEqual(edits.map(e => restored.getTerrainBlockId(e.x,e.y,e.z)), [17,17]);
  assert.deepEqual([...restored.doorBases.values()].map(e => e.doorBase), [21,21]);
  assert.deepEqual([...restored.doorBases.values()].map(e => e.doorAxis), ['z','z']);
});

test('a mined door remains claimable by its miner after a lost reply, handoff and restart', t => {
  const fixture = setup(t);
  const miner = fixture.connect('Miner', undefined, 'durable', true);
  const mate = fixture.connect('Mate', undefined, 'durable', true);
  miner.send({ type: 'player_update', x:32, y:22.25, z:32, isActive: true });
  for (let y = 21; y <= 24; y++) miner.send({ type:'block_change', x:32, y, z:35, blockId:17 });
  action(miner, 'mine', 'break', 22, 0, 1);
  assert.equal(miner.getMessage('door_result').durableDrop, true);
  assert.deepEqual(fixture.readDisk('durable').blocks.map(block => block[3]), [0,0,17,17]);
  const drop = miner.getMessage('door_drops').drops[0];
  assert.equal(drop.y, 20.72);
  assert.equal(fixture.readDisk('durable').doorDrops[0].id, drop.id);
  assert.deepEqual(mate.getMessage('init').doorDrops.drops, []);
  action(miner, 'mine', 'break', 22, 0, 1);
  assert.equal(miner.getMessage('door_result').ok, true);
  action(miner, 'mine-again', 'break', 22, 0, 2);
  assert.equal(miner.getMessage('door_result').ok, false);
  assert.deepEqual(fixture.readDisk('durable').doorDrops.map(item => item.id), [drop.id]);

  const token = miner.getMessage('init').saveSession;
  miner.end();
  assert.equal(mate.getMessage('host_change').hostId, mate.getMessage('init').selfId);
  mate.end();
  fixture.restart();
  const returned = fixture.connect('Miner', token, 'durable', true);
  assert.equal(returned.getMessage('init').doorDrops.drops[0].id, drop.id);
  assert.equal(returned.getMessage('init').doorReceipt.durableDrop, true);
  returned.send({ type: 'player_update', x:32, y:22.25, z:33, isActive: true });
  const request = {
    type: 'door_drop_pickup', id: drop.id, saveSession: token, saveSequence: 2,
    doorCollected: 0, inventory: { door: 0 }
  };
  returned.send(request);
  returned.send({ ...request, saveSequence: 3 });
  assert.equal(returned.getMessage('door_drops').collected, 1);
  assert.deepEqual(fixture.readDisk('durable').doorDrops, []);
  returned.send({ ...request, type:'save_progress', name:'Miner', saveSequence:4, manual:true });
  assert.equal(fixture.readDisk('durable').profiles.MINER.inventory.door, 1);
  assert.equal(fixture.readDisk('durable').profiles.MINER.doorCollected, 1);
  returned.end();
  fixture.restart();
  const secondReturn = fixture.connect('Miner', token, 'durable', true);
  const recovered = secondReturn.getMessage('init');
  assert.equal(recovered.savedProfile.inventory.door, 1);
  assert.deepEqual(recovered.doorDrops.drops, []);
  secondReturn.send({ type: 'player_update', x:32, y:22.25, z:33, isActive: true });
  secondReturn.send({ ...request, saveSequence: 5 });
  assert.equal(secondReturn.getMessage('door_drops').collected, 1);
  assert.equal(fixture.readDisk('durable').profiles.MINER.inventory.door, 1);
});

test('failed door break and pickup do not consume either the door or its saved drop', t => {
  const fixture = setup(t);
  const miner = fixture.connect('Miner', undefined, 'retry', true);
  miner.send({ type: 'player_update', x:32, y:22.25, z:33, isActive: true });
  action(miner, 'place', 'place', 21, 1, 1);
  confirm(miner, true);
  const held = fixture.saveDir + '.held';
  function withoutStorage(fn) {
    renameSync(fixture.saveDir, held);
    writeFileSync(fixture.saveDir, '');
    try { fn(); }
    finally {
      rmSync(fixture.saveDir, { force: true });
      renameSync(held, fixture.saveDir);
    }
  }
  withoutStorage(() => action(miner, 'break', 'break', 21, 0, 2));
  assert.equal(miner.getMessage('door_result').reason, 'save_failed');
  assert.deepEqual(fixture.readDisk('retry').blocks.map(block => block[3]), [17,17]);
  assert.deepEqual(fixture.readDisk('retry').doorDrops, []);
  action(miner, 'break', 'break', 21, 0, 2);
  const drop = miner.getMessage('door_drops').drops[0];
  const request = {
    type: 'door_drop_pickup', id: drop.id, saveSession: miner.getMessage('init').saveSession,
    saveSequence: 3, doorCollected: 0, inventory: { door: 0 }
  };
  withoutStorage(() => miner.send(request));
  assert.equal(miner.getMessage('door_drops').drops[0].id, drop.id);
  assert.equal(fixture.readDisk('retry').profiles.MINER.inventory.door, 0);
  miner.send(request);
  assert.equal(fixture.readDisk('retry').profiles.MINER.inventory.door, 1);
  assert.deepEqual(fixture.readDisk('retry').doorDrops, []);
});
