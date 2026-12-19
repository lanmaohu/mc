import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildLargeCastleLayout, getLargeCastleKingPost, LARGE_CASTLE_SPAWNER_ID } from '../scripts/largeCastleLayout.js';
import { attachMultiplayerWebSocket } from '../scripts/server/mpServerPlugin.js';

class LocalSocket extends EventEmitter {
  seen = [];
  writable = true;

  write(frame) {
    if (typeof frame === 'string') return;
    const size = frame[1] & 127;
    this.seen.push(JSON.parse(frame.subarray(size === 127 ? 10 : size === 126 ? 4 : 2)));
  }

  send(message) {
    const payload = Buffer.from(JSON.stringify(message));
    const header = Buffer.alloc(payload.length < 126 ? 2 : 4);
    header[0] = 0x81;
    header[1] = payload.length < 126 ? payload.length : 126;
    if (header.length === 4) header.writeUInt16BE(payload.length, 2);
    this.emit('data', Buffer.concat([header, payload]));
  }

  messages(type) { return this.seen.filter(message => message.type === type); }
  last(type) { return this.messages(type).at(-1); }
  setNoDelay() {}
  end() {
    if (!this.writable) return;
    this.writable = false;
    this.emit('close');
  }
  destroy() { this.end(); }
}

function setup(t) {
  const saveDir = mkdtempSync(join(tmpdir(), 'mc-large-castle-room-'));
  let now = 1000;
  let server;
  const restart = () => {
    server?.emit('close');
    server = new EventEmitter();
    attachMultiplayerWebSocket(server, { saveDir, largeCastleNow: () => now });
  };
  restart();
  t.after(() => {
    server.emit('close');
    rmSync(saveDir, { recursive: true, force: true });
  });

  return {
    connect(name, support = true) {
      const socket = new LocalSocket();
      server.emit('upgrade', {
        url: '/mp-ws',
        headers: { 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' }
      }, socket, Buffer.alloc(0));
      socket.send({ type: 'join', name, largeCastleSupported: support, atomicCastleGeneration: true });
      return socket;
    },
    advance(milliseconds) { now += milliseconds; },
    read() { return JSON.parse(readFileSync(join(saveDir, 'room_default.json'), 'utf8')); },
    restart,
    saveDir
  };
}

const visit = (socket, site) => socket.send({
  type: 'player_update', x: site.x, y: site.baseY + 0.5, z: site.z, isActive: true, isDead: false
});
const leave = socket => socket.send({ type: 'player_update', x: 32, y: 22, z: 32, isActive: true });
const probe = (socket, positions) => socket.send({ type: 'large_castle_probe', positions });
const finish = (socket, grant, spawned = true) => socket.send({
  type: 'large_castle_spawn_result', token: grant.token, spawned
});

function generate(fixture) {
  const host = fixture.connect('Host');
  leave(host);
  host.send({ type: 'large_castle_generate' });
  const generated = host.last('large_castle_generated');
  assert.ok(generated);
  return { host, site: generated.site, blocks: generated.blocks };
}

test('a single room-wide clock rotates through all five blocks and persists the 25-monster limit', t => {
  const fixture = setup(t);
  const { host, site, blocks } = generate(fixture);
  const guest = fixture.connect('Guest');
  assert.deepEqual(guest.last('init').largeCastleSite, site);
  assert.equal(blocks.filter(block => block.blockId === LARGE_CASTLE_SPAWNER_ID).length, 5);
  const oldClient = fixture.connect('Old', false);
  assert.equal(oldClient.last('init').blocks.some(block => block.blockId === LARGE_CASTLE_SPAWNER_ID), false);

  const { spawners } = buildLargeCastleLayout(site);
  const positions = spawners.map(point => point.positions[0]);
  visit(host, site);
  visit(guest, site);
  probe(host, positions);
  fixture.advance(4999);
  probe(host, positions);
  assert.equal(host.messages('large_castle_spawn').length, 0);

  fixture.advance(1);
  probe(guest, positions);
  assert.equal(guest.messages('large_castle_spawn').length, 0);
  for (let count = 1; count <= 5; count++) {
    probe(host, positions);
    const grant = host.last('large_castle_spawn');
    assert.equal(grant.slot, (count - 1) % 5);
    assert.equal(grant.sequence, count);
    assert.equal(fixture.read().largeCastle.progress.count, count - 1);
    finish(guest, grant);
    assert.equal(fixture.read().largeCastle.progress.count, count - 1);
    finish(host, grant);
    finish(host, grant);
    assert.equal(fixture.read().largeCastle.progress.count, count);
    fixture.advance(5000);
  }

  host.end();
  probe(guest, positions);
  assert.equal(guest.messages('large_castle_spawn').length, 0);
  fixture.advance(5000);
  probe(guest, positions);
  finish(guest, guest.last('large_castle_spawn'));
  assert.equal(fixture.read().largeCastle.progress.count, 6);

  fixture.restart();
  const reopened = fixture.connect('Host');
  visit(reopened, site);
  for (let count = 7; count <= 25; count++) {
    fixture.advance(5000);
    probe(reopened, positions);
    const grant = reopened.last('large_castle_spawn');
    assert.equal(grant.sequence, count);
    finish(reopened, grant);
  }
  fixture.advance(30000);
  probe(reopened, positions);
  assert.equal(reopened.messages('large_castle_spawn').length, 19);
  assert.equal(fixture.read().largeCastle.progress.count, 25);
  assert.equal(fixture.read().largeCastle.pending, null);
});

test('destroyed blocks, blocked exits, inactive rooms and failed saves do not consume spawn quota', t => {
  const fixture = setup(t);
  const { host, site } = generate(fixture);
  const { spawners } = buildLargeCastleLayout(site);
  const positions = spawners.map(point => point.positions[0]);
  const [removed, blocked, usable] = spawners;
  const edit = ({ x, y, z }, blockId) => host.send({ type: 'block_change', x, y, z, blockId });
  edit(removed, 0);
  for (const lane of blocked.exit) edit(lane, 3);
  visit(host, site);
  fixture.advance(2000);
  leave(host);
  fixture.advance(30000);
  probe(host, positions);
  visit(host, site);
  fixture.advance(4999);
  probe(host, positions);
  assert.equal(host.messages('large_castle_spawn').length, 0);

  fixture.advance(1);
  probe(host, positions);
  const grant = host.last('large_castle_spawn');
  assert.equal(grant.slot, spawners.indexOf(usable));
  assert.equal(grant.sequence, 1);
  const originalDir = fixture.saveDir + '-backup';
  renameSync(fixture.saveDir, originalDir);
  // A file at the directory path makes the real atomic write fail.
  const file = join(originalDir, 'room_default.json');
  renameSync(file, fixture.saveDir);
  try {
    finish(host, grant);
  } finally {
    renameSync(fixture.saveDir, file);
    renameSync(originalDir, fixture.saveDir);
  }
  assert.equal(fixture.read().largeCastle.progress.count, 0);
  fixture.advance(250);
  probe(host, positions);
  assert.deepEqual(host.last('large_castle_spawn'), grant);
  finish(host, grant);
  assert.equal(fixture.read().largeCastle.progress.count, 1);
  assert.ok(fixture.read().blocks.some(([x, y, z, id]) =>
    x === removed.x && y === removed.y && z === removed.z && id === 0));
});

test('only a spawner within 50 horizontal blocks may spawn, including an approaching guest outside the walls', t => {
  const fixture = setup(t);
  const { host, site } = generate(fixture);
  const guest = fixture.connect('Guest');
  const { spawners } = buildLargeCastleLayout(site);
  const [closest] = spawners;
  const positions = spawners.map(point => point.positions[0]);
  const stand = (distance, isDead = false) => guest.send({
    type: 'player_update', x: closest.x - distance, y: site.baseY + 2, z: closest.z, isActive: true, isDead
  });
  stand(50.001);
  fixture.advance(30000);
  probe(host, positions);
  stand(50, true);
  fixture.advance(30000);
  probe(host, positions);
  assert.equal(host.messages('large_castle_spawn').length, 0);
  stand(50);
  fixture.advance(4000);
  stand(51);
  fixture.advance(30000);
  stand(50);
  fixture.advance(4999);
  probe(host, positions);
  assert.equal(host.messages('large_castle_spawn').length, 0);
  fixture.advance(1);
  probe(host, positions);
  assert.equal(host.last('large_castle_spawn').slot, 0);
  assert.equal(host.last('large_castle_spawn').sequence, 1);
});

test('legacy castles receive the central room once without replacing player edits or resetting progress', t => {
  const fixture = setup(t);
  const { host, site } = generate(fixture);
  host.end();
  const path = join(fixture.saveDir, 'room_default.json');
  const save = fixture.read();
  delete save.largeCastle.throneRoom;
  delete save.largeCastle.kingHealth;
  save.largeCastle.progress = { count: 13, nextSlot: 3 };
  const post = getLargeCastleKingPost(site);
  const roof = save.blocks.find(block => block[0] === post.x && block[1] === site.baseY + 6 && block[2] === post.z);
  roof[3] = 0;
  const edit = save.blocks.find(block => block[0] === post.x + 4 && block[1] === site.baseY + 1 && block[2] === post.z);
  edit[3] = 6;
  writeFileSync(path, JSON.stringify(save));
  fixture.restart();
  const reopened = fixture.connect('Host');
  const guest = fixture.connect('Guest');
  const migrated = fixture.read();
  const read = (blocks, target) => blocks.find(block => block.slice(0, 3).join() === target.slice(0, 3).join())?.[3];
  assert.equal(read(migrated.blocks, roof), 3);
  assert.equal(read(migrated.blocks, edit), 6);
  assert.equal(migrated.largeCastle.throneRoom, true);
  assert.equal(migrated.largeCastle.progress.count, 13);
  assert.equal(reopened.last('init').largeCastleKingHealth, 360);

  guest.send({ type: 'large_castle_king_health', hp: 0 });
  assert.equal(fixture.read().largeCastle.kingHealth, 360);
  reopened.send({ type: 'large_castle_king_health', hp: 100 });
  assert.equal(guest.last('large_castle_king_health').hp, 100);
  reopened.send({ type: 'large_castle_king_health', hp: 0 });
  assert.equal(fixture.read().largeCastle.kingHealth, 0);
  reopened.end();
  guest.end();
  fixture.restart();
  assert.equal(fixture.connect('Host').last('init').largeCastleKingHealth, 0);
});
