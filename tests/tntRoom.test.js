import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Scene, Texture, TextureLoader, Vector3 } from 'three';
import { attachMultiplayerWebSocket } from './roomFixture.js';
import { getTntBlastCells, TNT_FUSE_MS, TNT_CHAIN_MS } from '../scripts/tntState.js';
import { TntController } from '../scripts/tntController.js';

const playerPose = { x: 32, y: 12.25, z: 32, yaw: 0, slot: 9, isActive: true };

class RoomSocket extends EventEmitter {
  writable = true;
  messages = [];

  setNoDelay() {}

  write(frame) {
    if (!Buffer.isBuffer(frame) || frame[0] !== 0x81) return;
    const length = frame[1] & 0x7f;
    const headerSize = length < 126 ? 2 : length === 126 ? 4 : 10;
    this.messages.push(JSON.parse(frame.subarray(headerSize).toString('utf8')));
    this.emit('received');
  }

  send(type, fields = {}) {
    const payload = Buffer.from(JSON.stringify({ type, ...fields }));
    const header = payload.length < 126
      ? Buffer.from([0x81, payload.length])
      : Buffer.from([0x81, 126, payload.length >> 8, payload.length & 0xff]);
    this.emit('data', Buffer.concat([header, payload]));
  }

  last(type) {
    return this.messages.findLast((message) => message.type === type);
  }

  close() {
    this.writable = false;
    this.emit('close');
  }
}

function setupRoom(t, saved = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mc-tnt-room-'));
  const saveDir = join(dir, 'saves');
  const savePath = join(saveDir, 'room_tnt-test.json');
  mkdirSync(saveDir);
  writeFileSync(savePath, JSON.stringify(saved));
  let server;
  let connections = [];
  function close() {
    for (const socket of connections) socket.close();
    connections = [];
    server?.emit('close');
  }
  function restart() {
    close();
    server = new EventEmitter();
    attachMultiplayerWebSocket(server, { saveDir });
  }
  restart();
  t.after(() => {
    close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    dir, saveDir, restart,
    read: () => JSON.parse(readFileSync(savePath, 'utf8')),
    connect(name, saveSession) {
      const socket = new RoomSocket();
      connections.push(socket);
      server.emit('upgrade', {
        url: '/mp-ws?room=tnt-test',
        headers: { 'sec-websocket-key': 'test' }
      }, socket, Buffer.alloc(0));
      socket.send('join', { name, saveSession, retrySafeSaveSessions: true, profileSaveSessions: true, ...playerPose });
      socket.send('player_update', playerPose);
      return socket;
    }
  };
}

const start = { x: 32, y: 11, z: 34 };
const neighbor = { ...start, x: 33 };
const ore = { ...start, x: 31 };
const stone = { ...start, z: 33 };
const key = ({ x, y, z }) => `${x},${y},${z}`;
const blockData = [
  [32, 11, 34, 19], [33, 11, 34, 19],
  [31, 11, 34, 5], [32, 11, 33, 3]
];
const blockAt = (saved, cell) => saved.blocks.find(block => key({ x: block[0], y: block[1], z: block[2] }) === key(cell))[3];
function getBlast(saved, fuse, loot = [], hits = []) {
  const blocks = new Map(saved.blocks.map(([x, y, z, id]) => [key({ x, y, z }), id]));
  return {
    id: fuse.id,
    cells: getTntBlastCells(fuse).map(cell => ({ ...cell, blockId: blocks.get(key(cell)) ?? 0 })),
    loot, hits
  };
}

test('TNT clears a five-block sphere, including diagonal boundaries but not the world floor or ceiling', () => {
  const cells = getTntBlastCells(start);
  const keys = new Set(cells.map(key));
  assert.equal(cells.length, 515);
  assert.equal(keys.size, cells.length);
  for (const { x, y, z } of cells) assert.ok(Math.hypot(x - start.x, y - start.y, z - start.z) <= 5);
  assert.ok(keys.has(key({ ...start, x: start.x + 3, z: start.z - 4 })));
  assert.ok(!keys.has(key({ ...start, x: start.x + 5, z: start.z + 1 })));
  for (const y of [-3, 0, 1, 31]) {
    const blast = getTntBlastCells({ ...start, y });
    assert.ok(blast.every(cell => cell.y > -4 && cell.y < 32));
    assert.ok(blast.some(cell => cell.y === y));
  }
});

test('room TNT hits each nearby player once regardless of ownership or team damage setting', async t => {
  t.mock.method(TextureLoader.prototype, 'load', () => new Texture());
  const { ToolEffectsManager } = await import('../scripts/toolEffects.js');
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const edge = { ...start, x: start.x + 5 };
  const beyond = { ...edge, z: edge.z + 1 };
  const room = setupRoom(t, { blocks: [[32, 11, 34, 19], [37, 11, 34, 3], [37, 11, 35, 3]] });
  const owner = room.connect('Igniter');
  const mate = room.connect('Mate');
  owner.send('tnt_ignite', { requestId: 'radius', cell: start });
  const fuse = owner.last('tnt_state').tnt.fuses[0];
  now += TNT_FUSE_MS;
  owner.send('tnt_detonate', getBlast(room.read(), fuse));
  assert.equal(blockAt(room.read(), edge), 0);
  assert.equal(blockAt(room.read(), beyond), 3);
  const explosion = mate.last('tnt_exploded');
  assert.equal(explosion.ownerId, owner.last('init').selfId);
  for (const [socket, enabled, distance, expected] of [
    [owner, false, 0, 50], [mate, false, 0, 50], [mate, true, 0, 50],
    [mate, false, 2, 25], [mate, false, 3.99, 1], [mate, true, 4, 0], [mate, false, 5, 0]
  ]) {
    const hits = [];
    const player = {
      playerName: socket === owner ? 'Igniter' : 'Mate', bowCombat: { teamDamage: enabled },
      height: 1.75, position: new Vector3(start.x + distance, start.y + 0.875, start.z),
      takeDamage(amount) { hits.push(amount); }
    };
    const toolEffects = new ToolEffectsManager(new Scene(), {}, null, null, null);
    const controller = new TntController({
      player, toolEffects, mpClient: { selfId: socket.last('init').selfId }, saveManager: {}
    });
    controller.receiveExplosion(explosion);
    controller.receiveExplosion(explosion);
    assert.deepEqual(hits, expected ? [expected] : []);
  }
});

test('confirmed TNT transfers to the remaining host and chains exactly once across empty room and restart', t => {
  let now = 10_000;
  t.mock.method(Date, 'now', () => now);
  const room = setupRoom(t, { blocks: blockData });
  const igniter = room.connect('Igniter');
  const second = room.connect('Mate');
  const token = igniter.last('init').saveSession;
  igniter.send('tnt_ignite', { requestId: 'original', cell: start });
  assert.equal(igniter.last('tnt_ignite_result').ok, true);
  const fuse = second.last('tnt_state').tnt.fuses[0];
  assert.equal(fuse.dueAt, now + TNT_FUSE_MS);
  assert.equal(blockAt(room.read(), start), 0);

  igniter.close();
  assert.equal(second.last('host_change').hostId, second.last('init').selfId);
  second.send('tnt_detonate', getBlast(room.read(), fuse));
  assert.equal(second.last('tnt_exploded'), undefined);
  now += TNT_FUSE_MS;
  const loot = [{ ...ore, y: 9.72, fromY: ore.y, type: 'iron' }];
  const blast = getBlast(room.read(), fuse, loot);
  second.send('tnt_detonate', blast);
  second.send('tnt_detonate', blast);
  assert.equal(second.messages.filter(message => message.type === 'tnt_exploded').length, 1);
  assert.equal(second.last('tnt_exploded').ownerId, undefined);
  assert.equal(blockAt(room.read(), ore), 0);
  assert.equal(blockAt(room.read(), stone), 0);
  assert.equal(blockAt(room.read(), neighbor), 0);
  assert.equal(second.last('tnt_state').tnt.drops.length, 0);
  const saved = room.read().tnt;
  assert.equal(saved.drops.length, 1);
  assert.equal(saved.fuses[0].dueAt, now + TNT_CHAIN_MS);
  assert.equal(saved.fuses[0].owner, 'IGNITER');
  room.restart();
  now += TNT_CHAIN_MS + 20;
  const returning = room.connect('Igniter', token);
  assert.equal(returning.last('init').tnt.drops.length, 1);
  const chainedFuse = returning.last('init').tnt.fuses[0];
  assert.equal(chainedFuse.id, saved.fuses[0].id);
  const chainedBlast = getBlast(room.read(), chainedFuse);
  returning.send('tnt_detonate', chainedBlast);
  returning.send('tnt_detonate', chainedBlast);
  assert.equal(room.read().tnt.fuses.length, 0);
  assert.equal(room.read().tnt.drops.length, 1);
  assert.equal(returning.messages.filter(message => message.type === 'tnt_exploded').length, 1);

  const drop = room.read().tnt.drops[0];
  returning.send('player_update', { ...playerPose, x: drop.x, y: drop.y + 0.95, z: drop.z });
  returning.send('tnt_pickup', { id: drop.id });
  returning.send('tnt_pickup', { id: drop.id });
  assert.equal(room.read().profiles.IGNITER.inventory.iron, 1);
  assert.equal(room.read().tnt.drops.length, 0);
  // A stale profile snapshot lacking the receipt cannot erase the durable pickup.
  returning.send('save_progress', { name: 'Igniter', saveSession: token, saveSequence: 1, inventory: { iron: 0 }, manual: true });
  assert.equal(room.read().profiles.IGNITER.inventory.iron, 1);
});

test('TNT rejects stale terrain and disk failures, and replays combat receipts with the next authority', t => {
  let now = 40_000;
  t.mock.method(Date, 'now', () => now);
  const room = setupRoom(t, { blocks: blockData });
  const original = room.connect('Original');
  const next = room.connect('Next');
  const hold = join(room.dir, 'paused');
  renameSync(room.saveDir, hold);
  writeFileSync(room.saveDir, '');
  original.send('tnt_ignite', { requestId: 'retry', cell: start });
  assert.equal(original.last('tnt_ignite_result').ok, false);
  assert.equal(next.last('tnt_blocks'), undefined);
  rmSync(room.saveDir);
  renameSync(hold, room.saveDir);
  assert.equal(blockAt(room.read(), start), 19);

  original.send('tnt_ignite', { requestId: 'retry', cell: start });
  assert.equal(original.last('tnt_ignite_result').ok, true);
  const fuse = original.last('tnt_state').tnt.fuses[0];
  now += TNT_FUSE_MS;
  const hits = [{ id: 'castle_guard_0_0_0_0', hp: 55, damage: 20 }];
  const stale = getBlast(room.read(), fuse, [], hits);
  next.send('block_change', { ...stone, blockId: 1 });
  original.send('tnt_detonate', stale);
  assert.equal(original.last('tnt_exploded'), undefined);
  assert.equal(room.read().tnt.fuses[0].id, fuse.id);

  const fresh = { ...stale, cells: stale.cells.map(cell => key(cell) === key(stone) ? { ...cell, blockId: 1 } : cell) };
  const other = getBlast(room.read(), fuse, [], hits);
  next.send('tnt_detonate', fresh);
  assert.equal(original.last('tnt_exploded'), undefined);
  renameSync(room.saveDir, hold);
  writeFileSync(room.saveDir, '');
  original.send('tnt_detonate', fresh);
  assert.equal(original.last('tnt_exploded'), undefined);
  rmSync(room.saveDir);
  renameSync(hold, room.saveDir);
  assert.equal(room.read().tnt.fuses[0].id, fuse.id);
  original.send('tnt_detonate', fresh);
  assert.deepEqual(room.read().tnt.effects[0].hits, hits);
  assert.equal(blockAt(room.read(), stone), 0);
  original.close();
  next.send('request_sync', { name: 'Next' });
  assert.deepEqual(next.last('sync_snapshot').tnt.effects[0].hits, hits);
  next.send('tnt_damage_ack', { id: fuse.id, ids: [hits[0].id] });
  next.send('tnt_damage_ack', { id: fuse.id, ids: [hits[0].id] });
  assert.equal(room.read().tnt.effects.length, 0);
  next.send('tnt_detonate', other);
  assert.equal(next.messages.filter(message => message.type === 'tnt_exploded').length, 1);
});

test('offline fuse resumes ahead of and beyond its original deadline with a single saved identity', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const world = {};
  const player = { playerName: 'Solo', isActive: true, position: { x: 40, y: 17, z: 40 } };
  const saves = [];
  const explosions = [];
  const placed = new Map([[key(start), 19], [key(stone), 3]]);
  const flashes = [];
  let saveAllowed = false;
  const args = {
    world, player,
    mpClient: {
      hasSharedWorld: false, connected: false, canUseOfflineTnt: () => true,
      saveLocalCastleWorld(edits) {
        if (saveAllowed) saves.push({ state: structuredClone(world.offlineTnt), edits });
        return saveAllowed;
      },
      applyTntEdits(edits) { for (const cell of edits) placed.set(key(cell), cell.blockId); }
    },
    toolEffects: {
      syncTntFuses(fuses) { flashes.push(fuses.map(fuse => fuse.id)); },
      planTntExplosion(fuse) {
        return { cells: getTntBlastCells(fuse).map(cell => ({ ...cell, blockId: placed.get(key(cell)) ?? 0 })), loot: [] };
      },
      showTntExplosion(fuse) { explosions.push(fuse.id); }
    },
    saveManager: { profileHydrated: true },
    dropManager: { applyTntDrops() {}, animateTntDrops() {} },
    hud: { showToast() {} }
  };
  const first = new TntController(args);
  assert.equal(first.ignite(start), false);
  assert.equal(placed.get(key(start)), 19);
  saveAllowed = true;
  assert.equal(first.ignite(start), true);
  const fuse = saves.at(-1).state.fuses[0];
  world.offlineTnt = structuredClone(saves.at(-1).state);
  const reopened = new TntController(args);
  now = fuse.dueAt - 1;
  reopened.update(0);
  assert.deepEqual(flashes.at(-1), [fuse.id]);
  assert.deepEqual(explosions, []);
  now = fuse.dueAt + 100;
  reopened.update(0);
  reopened.update(0);
  assert.deepEqual(explosions, [fuse.id]);
  assert.equal(placed.get(key(stone)), 0);
  world.offlineTnt = structuredClone(saves.at(-1).state);
  new TntController(args).update(0);
  assert.deepEqual(explosions, [fuse.id]);
});

test('TNT commits a guard defeat and original attacker score together before changing host', t => {
  let now = 70_000;
  t.mock.method(Date, 'now', () => now);
  const castle = {
    generated: true, x: 70, z: 32, baseY: 15,
    chest: { x: 70, y: 28, z: 32 }, guardSlots: [0, 1],
    guardHealth: [50, 40, null, null, null, null]
  };
  const room = setupRoom(t, { blocks: blockData, castle });
  const original = room.connect('Original');
  const next = room.connect('Next');
  const token = original.last('init').saveSession;
  original.send('tnt_ignite', { requestId: 'guard-blast', cell: start });
  const fuse = original.last('tnt_state').tnt.fuses[0];
  const guard = 'castle_guard_70_32_15_0';
  next.send('player_update', { ...playerPose, slot: 0 });
  original.send('mob_assist_hit', { mobId: guard, ownerKey: 'NEXT', source: 'slot0' });
  now += TNT_FUSE_MS;
  const blast = getBlast(room.read(), fuse, [], [
    { id: guard, hp: 50, damage: 50 },
    { id: 'castle_guard_70_32_15_1', hp: 40, damage: 20 }
  ]);

  const hold = join(room.dir, 'guard-paused');
  renameSync(room.saveDir, hold);
  writeFileSync(room.saveDir, '');
  original.send('tnt_detonate', blast);
  assert.equal(original.last('tnt_exploded'), undefined);
  rmSync(room.saveDir);
  renameSync(hold, room.saveDir);
  assert.deepEqual(room.read().castle.guardHealth.slice(0, 2), [50, 40]);

  original.send('tnt_detonate', blast);
  original.close();
  const saved = room.read();
  assert.deepEqual(saved.castle.guardHealth.slice(0, 2), [0, 20]);
  assert.equal(saved.personalScores.ORIGINAL, 30);
  assert.equal(next.last('mob_killed').serverResolved, true);
  assert.equal(next.last('mob_killed').healOnKill, 6);
  assert.equal(saved.personalScores.NEXT, 3);
  assert.equal(saved.tnt.effects.length, 0);
  assert.equal(saved.scoredMobIds.filter(id => id === guard).length, 1);
  next.send('tnt_detonate', blast);
  next.send('mob_killed', { mobId: guard, typeKey: 'patrolZombie', attackerProfileKey: 'ORIGINAL' });
  assert.equal(room.read().personalScores.ORIGINAL, 30);
  room.restart();
  assert.equal(room.connect('Original', token).last('init').castle.guardHealth[0], 0);
});
