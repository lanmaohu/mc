import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { attachMultiplayerWebSocket } from '../scripts/server/mpServerPlugin.js';
import { IRON_SHOVEL_SLOT, MONSTER_BLOCK_ID } from '../scripts/monsterBlockItems.js';
import { LARGE_CASTLE_SPAWNER_ID } from '../scripts/largeCastleLayout.js';
import { getTntBlastCells, prepareTntDetonation } from '../scripts/tntState.js';

const natural = { x: 42, y: 11, z: 31 };
const placed = { x: 41, y: 11, z: 31 };
const castle = { x: 43, y: 11, z: 31 };
const pose = { x: 42, y: 12.75, z: 33.25, isActive: true, isDead: false };
const id = sequence => sequence.toString(16).padStart(32, '0');

class RoomSocket extends EventEmitter {
  writable = true;
  messages = [];
  setNoDelay() {}
  write(frame) {
    if (!Buffer.isBuffer(frame) || frame[0] !== 0x81) return;
    const size = frame[1] & 127;
    const offset = size < 126 ? 2 : size === 126 ? 4 : 10;
    this.messages.push(JSON.parse(frame.subarray(offset).toString()));
  }
  last(type) { return this.messages.findLast(message => message.type === type); }
  send(type, fields = {}) {
    const body = Buffer.from(JSON.stringify({ type, ...fields }));
    const header = body.length < 126 ? Buffer.from([0x81, body.length]) :
      Buffer.from([0x81, 126, body.length >> 8, body.length & 255]);
    this.emit('data', Buffer.concat([header, body]));
  }
  close() {
    if (!this.writable) return;
    this.writable = false;
    this.emit('close');
  }
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'mc-monster-blocks-'));
  const saves = join(root, 'saves');
  const roomFile = join(saves, 'room_mb_test.json');
  mkdirSync(saves);
  writeFileSync(roomFile, JSON.stringify({ blocks: [[castle.x, castle.y, castle.z, LARGE_CASTLE_SPAWNER_ID]] }));
  let app;
  let sockets = [];
  function restart() {
    for (const socket of sockets) socket.close();
    sockets = [];
    app?.emit('close');
    app = new EventEmitter();
    attachMultiplayerWebSocket(app, { saveDir: saves });
  }
  restart();
  t.after(() => {
    for (const socket of sockets) socket.close();
    app.emit('close');
    rmSync(root, { recursive: true, force: true });
  });
  return {
    restart,
    read: () => JSON.parse(readFileSync(roomFile, 'utf8')),
    failWrites(callback) {
      const held = join(root, 'held');
      renameSync(saves, held);
      writeFileSync(saves, '');
      try { callback(); }
      finally {
        rmSync(saves);
        renameSync(held, saves);
      }
    },
    connect(name, saveSession, supports = true) {
      const socket = new RoomSocket();
      sockets.push(socket);
      app.emit('upgrade', {
        url: '/mp-ws?room=mb_test', headers: { 'sec-websocket-key': 'test' }
      }, socket, Buffer.alloc(0));
      socket.send('join', { name, saveSession, profileSaveSessions: true, retrySafeSaveSessions: true,
        monsterBlocksSupported: supports });
      socket.send('player_update', { ...pose, slot: IRON_SHOVEL_SLOT });
      return socket;
    }
  };
}

function request(socket, action, sequence, serial, target, stock = 0, monsterBlockLedger = { placed: 0, mined: 0 }) {
  return { action, target, requestId: id(serial), saveSequence: sequence, saveSession: socket.last('init').saveSession,
    inventory: { monsterBlock: stock }, monsterBlockLedger, position: pose };
}

function confirm(host, message, blockId) {
  host.send('monster_block_check_result', {
    requestId: message.requestId, targetId: message.targetId, blockId
  });
}

function savedId(save, target) {
  return save.blocks.find(([x, y, z]) => x === target.x && y === target.y && z === target.z)?.[3];
}

test('concurrent natural mining, receipt replay, placement and reload persist exactly once', t => {
  const app = fixture(t);
  const host = app.connect('Host');
  const guest = app.connect('Guest');
  const guestToken = guest.last('init').saveSession;
  const a = request(guest, 'break', 1, 11, natural);
  guest.send('monster_block_action', a);
  const guestCheck = host.last('monster_block_check');
  host.send('monster_block_action', request(host, 'break', 1, 12, natural));
  const hostCheck = host.last('monster_block_check');
  confirm(host, guestCheck, MONSTER_BLOCK_ID);
  confirm(host, hostCheck, MONSTER_BLOCK_ID);
  guest.send('monster_block_action', a);
  assert.equal(guest.last('monster_block_result').ok, true);
  assert.equal(host.last('monster_block_result').ok, false);
  assert.equal(app.read().profiles.GUEST.inventory.monsterBlock, 1);
  assert.equal(savedId(app.read(), natural), 0);

  guest.send('player_update', { ...pose, slot: 2, heldItemKey: 'monsterBlock' });
  const b = request(guest, 'place', 2, 13, placed, 1, { placed: 0, mined: 1 });
  guest.send('monster_block_action', b);
  app.failWrites(() => confirm(host, host.last('monster_block_check'), 0));
  assert.equal(guest.last('monster_block_result').ok, false);
  assert.equal(savedId(app.read(), placed), undefined);
  assert.equal(app.read().profiles.GUEST.inventory.monsterBlock, 1);

  guest.send('monster_block_action', b);
  confirm(host, host.last('monster_block_check'), 0);
  assert.equal(guest.last('monster_block_result').ok, true);
  guest.send('monster_block_action', b);
  assert.equal(guest.last('monster_block_result').ok, true);
  assert.equal(savedId(app.read(), placed), MONSTER_BLOCK_ID);
  assert.equal(app.read().profiles.GUEST.inventory.monsterBlock, 0);
  assert.equal(app.read().profiles.GUEST.monsterBlockLedger.placed, 1);

  app.restart();
  const browser = app.connect('Guest', guestToken);
  const snapshot = browser.last('init');
  assert.equal(snapshot.monsterBlockReceipt.id, b.requestId);
  assert.equal(snapshot.savedProfile.inventory.monsterBlock, 0);
  assert.equal(snapshot.blocks.find(block => block.x === natural.x && block.y === natural.y && block.z === natural.z).blockId, 0);
  assert.equal(snapshot.blocks.find(block => block.x === placed.x && block.y === placed.y && block.z === placed.z).blockId, MONSTER_BLOCK_ID);
  assert.deepEqual(snapshot.savedProfile.monsterBlockLedger, { placed: 1, mined: 1 });
  browser.send('monster_block_action', b);
  assert.equal(browser.last('monster_block_result').ok, true);
  const legacy = app.connect('Legacy', undefined, false);
  assert.equal(legacy.last('init').blocks.find(({ x, y, z }) => x === placed.x && y === placed.y && z === placed.z).blockId, 3);
});

test('harvesting a castle block requires a shovel and a failed save leaves it collectible', t => {
  const app = fixture(t);
  const host = app.connect('Host');
  const mine = request(host, 'break', 1, 31, castle);
  host.send('player_update', { ...pose, slot: 0 });
  host.send('monster_block_action', mine);
  assert.equal(host.last('monster_block_result').ok, false);
  host.send('player_update', { ...pose, slot: IRON_SHOVEL_SLOT });
  app.failWrites(() => host.send('monster_block_action', mine));
  assert.equal(host.last('monster_block_result').ok, false);
  assert.equal(savedId(app.read(), castle), LARGE_CASTLE_SPAWNER_ID);
  host.send('monster_block_action', mine);
  assert.equal(host.last('monster_block_result').ok, true);
  assert.equal(savedId(app.read(), castle), 0);
  assert.equal(app.read().profiles.HOST.inventory.monsterBlock, 1);
});


test('a blast can destroy the block without issuing a shovel-only item', () => {
  const fuse = { ...natural, id: 'test-fuse', owner: 'HOST', dueAt: 0 };
  const state = { fuses: [fuse], drops: [] };
  const cells = getTntBlastCells(fuse).map(cell => ({
    ...cell, blockId: cell.x === fuse.x && cell.y === fuse.y && cell.z === fuse.z ? MONSTER_BLOCK_ID : 0
  }));
  const loot = [{ x: fuse.x, y: fuse.y + 0.7, z: fuse.z, fromY: fuse.y, type: 'monsterBlock' }];
  assert.equal(prepareTntDetonation(state, fuse, cells, loot, () => 'test', 0), null);
  const result = prepareTntDetonation(state, fuse, cells, [], () => 'test', 0);
  assert.deepEqual(result.edits, [{ ...natural, blockId: 0 }]);
  assert.deepEqual(result.state.drops, []);
});
