import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { attachMultiplayerWebSocket } from '../scripts/server/mpServerPlugin.js';

const pose = { x: 32, y: 22.25, z: 32, maxHp: 100, isActive: true, isDead: false };
const food = (id, typeKey = 'cow') => ({
  id, typeKey, x: 32, y: 21.3, z: 32, expiresAt: Date.now() + 90000
});

class RoomSocket extends EventEmitter {
  writable = true;
  messages = [];
  constructor(ignored) { super(); this.ignored = ignored; }
  setNoDelay() {}
  write(frame) {
    if (!Buffer.isBuffer(frame) || frame[0] !== 0x81) return;
    const size = frame[1] & 127;
    const offset = size < 126 ? 2 : size === 126 ? 4 : 10;
    const message = JSON.parse(frame.subarray(offset).toString());
    if (!this.ignored.includes(message.type)) this.messages.push(message);
  }
  last(type) { return this.messages.findLast(message => message.type === type); }
  send(type, fields = {}) {
    const body = Buffer.from(JSON.stringify({ type, ...fields }));
    const header = body.length < 126 ? Buffer.from([0x81, body.length]) :
      Buffer.from([0x81, 126, body.length >> 8, body.length & 255]);
    this.emit('data', Buffer.concat([header, body]));
  }
  close() { this.writable = false; this.emit('close'); }
}

function setup(t, drops = [food('food-1')]) {
  const root = mkdtempSync(join(tmpdir(), 'mc-wildlife-'));
  const saveDir = join(root, 'saves');
  mkdirSync(saveDir);
  const file = join(saveDir, 'room_audit.json');
  writeFileSync(file, JSON.stringify({
    wildlife: { drops },
    profiles: { DINER: { name: 'Diner', health: 50, inventory: { iron: 3 } } }
  }));
  const server = new EventEmitter();
  attachMultiplayerWebSocket(server, { saveDir });
  t.after(() => {
    server.emit('close');
    rmSync(root, { recursive: true, force: true });
  });
  return {
    saveDir, root,
    read: () => JSON.parse(readFileSync(file, 'utf8')),
    connect(name, hp = 50, { ignored = [], saveSession, wildlifeHealing = 0 } = {}) {
      const socket = new RoomSocket(ignored);
      server.emit('upgrade', {
        url: '/mp-ws?room=audit', headers: { 'sec-websocket-key': 'fixture' }
      }, socket, Buffer.alloc(0));
      socket.send('join', { name, saveSession, retrySafeSaveSessions: true, profileSaveSessions: true });
      socket.send('player_update', { ...pose, hp, wildlifeHealing });
      return socket;
    }
  };
}

function profile(socket, seq, health, wildlifeHealing = 0) {
  return {
    name: socket.last('init').profileName, saveSession: socket.last('init').saveSession,
    saveSequence: seq, health, wildlifeHealing, inventory: { iron: 3 }
  };
}

test('food consumption and healing survive a lost reply, host handoff and a stale save', t => {
  const fixture = setup(t);
  const diner = fixture.connect('Diner', 50, { ignored: ['wildlife_heal'] });
  const other = fixture.connect('Other');
  diner.send('wildlife_pickup', { id: 'food-1', ...profile(diner, 1, 50) });
  assert.equal(other.last('wildlife_state').wildlife.drops.length, 0);
  assert.equal(fixture.read().profiles.DINER.health, 62);
  assert.equal(fixture.read().profiles.DINER.wildlifeHealing, 12);
  other.send('wildlife_pickup', { id: 'food-1', ...profile(other, 1, 50) });
  assert.ok(other.last('wildlife_pickup_rejected'));
  assert.equal(fixture.read().profiles.OTHER, undefined);

  diner.close();
  assert.equal(other.last('host_change').hostId, other.last('init').selfId);
  const returned = fixture.connect('Diner', 62, {
    saveSession: diner.last('init').saveSession, wildlifeHealing: 12
  });
  assert.equal(returned.last('init').savedProfile.health, 62);
  assert.equal(returned.last('init').wildlife.drops.length, 0);
  returned.send('wildlife_pickup', { id: 'food-1', ...profile(returned, 1, 50) });
  assert.equal(returned.last('wildlife_pickup_rejected').wildlifeHealing, 12);
  returned.send('save_progress', { ...profile(returned, 2, 50), manual: true });
  assert.equal(fixture.read().profiles.DINER.health, 62);
  returned.send('save_progress', { ...profile(returned, 3, 44, 12), manual: true });
  assert.equal(fixture.read().profiles.DINER.health, 44);
  assert.equal(fixture.read().profiles.DINER.inventory.iron, 3);
});

test('failed food writes leave the drop claimable, and near-full health only credits the missing amount', t => {
  const fixture = setup(t);
  const diner = fixture.connect('Diner', 100);
  const other = fixture.connect('Other');
  diner.send('wildlife_pickup', { id: 'food-1', ...profile(diner, 1, 100) });
  assert.ok(diner.last('wildlife_pickup_rejected'));
  assert.equal(fixture.read().wildlife.drops.length, 1);
  diner.send('player_update', { ...pose, hp: 95, wildlifeHealing: 0 });

  const held = join(fixture.root, 'held');
  renameSync(fixture.saveDir, held);
  writeFileSync(fixture.saveDir, '');
  try {
    diner.send('wildlife_pickup', { id: 'food-1', ...profile(diner, 1, 95) });
    assert.equal(diner.last('wildlife_heal'), undefined);
    assert.equal(other.last('wildlife_state'), undefined);
  } finally {
    rmSync(fixture.saveDir);
    renameSync(held, fixture.saveDir);
  }
  assert.equal(fixture.read().wildlife.drops.length, 1);
  assert.equal(fixture.read().profiles.DINER.health, 50);
  diner.send('wildlife_pickup', { id: 'food-1', ...profile(diner, 1, 95) });
  assert.equal(diner.last('wildlife_heal').wildlifeHealing, 5);
  assert.equal(fixture.read().profiles.DINER.health, 100);
  assert.equal(fixture.read().wildlife.drops.length, 0);
});
