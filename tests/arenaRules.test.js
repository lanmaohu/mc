import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  ARENA_LAYOUT_VERSION, ARENA_LEAF_ID, arenaCoverEdits, arenaCoverId, arenaPlayerOverlaps, arenaBlockId, arenaCanAffect, arenaCanEdit, arenaContains, arenaProtects, buildArenaEdits,
  createArenaSite, getArenaBounds, readArenaSite
} from '../scripts/arenaRules.js';
import { bedParts } from '../scripts/bedState.js';
import { blockEditKey } from '../scripts/multiplayer/blockEdits.js';
import { createRoomArena, readRoomArena, visibleArenaBlock } from '../scripts/server/roomArena.js';
import { CARPET_BLOCK_ID, isCarpetSupport } from '../scripts/carpetRules.js';
import { LARGE_CASTLE_SPAWNER_ID } from '../scripts/largeCastleLayout.js';
import { MONSTER_BLOCK_ID } from '../scripts/monsterBlockItems.js';
import { POLLUTION_BLOCK_ID } from '../scripts/pollutionRules.js';
import { isSolidBlockId } from '../scripts/voxelTerrain.js';
import { getTntBlastCells, makeTntFuse, prepareTntDetonation, TNT_BLOCK_ID } from '../scripts/tntState.js';
import { attachMultiplayerWebSocket } from '../scripts/server/mpServerPlugin.js';

const site = { x: 40, y: 10, z: 52 };
const flat = (_x, y, _z) => y <= 10 ? 3 : 0;
const at = (x, y, z) => ({ x: site.x + x, y: site.y + y, z: site.z + z });
const key = (x, y, z) => blockEditKey(at(x, y, z));
const point = (x, y, z) => [site.x + x, site.y + y, site.z + z];

test('arena has a solid roof, twelve-block leaf walls, hedges, routes and two 3x3 gates', () => {
  const edits = buildArenaEdits(site);
  const ids = new Map(edits.map(edit => [blockEditKey(edit), edit.blockId]));
  assert.equal(ids.size, edits.length, 'no duplicate coordinates');
  assert.equal(ids.size, 34 * 26 * 18);
  assert.equal(edits.filter(edit => edit.blockId === ARENA_LEAF_ID).length, (34 * 2 + 24 * 2) * 12 - 18 + 16 * 6);
  assert.equal(ids.get(key(1, 0, 1)), 3);
  assert.equal(ids.get(key(32, 7, 24)), 0);
  for (const x of [0, 33]) {
    for (let z = 11; z <= 13; z++) {
      for (let y = 1; y <= 3; y++) {
        assert.equal(ids.get(key(x, y, z)), 0);
        assert.equal(arenaProtects(site, ...point(x, y, z)), true, 'gate air is reserved');
      }
      assert.equal(ids.get(key(x, 4, z)), ARENA_LEAF_ID);
    }
    assert.equal(ids.get(key(x, 2, 10)), ARENA_LEAF_ID);
    assert.equal(ids.get(key(x, 2, 14)), ARENA_LEAF_ID);
  }
  for (let x = 0; x <= 33; x++) {
    for (let z = 0; z <= 25; z++) assert.equal(ids.get(key(x, 13, z)), 3);
  }
  for (let x = 1; x <= 32; x++) {
    for (const z of [8, 9, 10, 15, 16, 17]) {
      for (const y of [1, 2]) assert.equal(ids.get(key(x, y, z)), 0, 'both routes have headroom');
    }
  }
  assert.equal(ids.get(key(8, 6, 1)), ARENA_LEAF_ID);
  assert.equal(ids.get(key(8, 7, 1)), 0);
  const remaining = new Set(arenaCoverEdits(site).map(edit => blockEditKey(edit)));
  const heights = [];
  while (remaining.size) {
    const pending = [remaining.values().next().value];
    let height = 0;
    while (pending.length) {
      const cell = pending.pop();
      if (!remaining.delete(cell)) continue;
      const [x, y, z] = cell.split(',').map(Number);
      height = Math.max(height, y - site.y);
      for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]) {
        pending.push(blockEditKey({ x: x + dx, y: y + dy, z: z + dz }));
      }
    }
    heights.push(height);
  }
  assert.deepEqual(heights.sort((a, b) => a - b), [2,2,3,3,3,3,4,4,5,6]);
});

test('arena camera bounds, fixed structure and temporary build volume are consistent', () => {
  assert.equal(arenaContains(site, ...point(0.499, 2, 12)), false);
  assert.equal(arenaContains(site, ...point(0.5, 2, 12)), true);
  assert.equal(arenaContains(site, ...point(32.499, 2, 12)), true);
  assert.equal(arenaContains(site, ...point(32.5, 2, 12)), false);
  assert.equal(arenaContains(site, ...point(12, 12.49, 12)), true);
  assert.equal(arenaContains(site, ...point(12, 12.5, 12)), false);
  assert.equal(arenaCanEdit(site, ...point(1, 1, 1)), true);
  assert.equal(arenaCanEdit(site, ...point(32, 7, 24)), true);
  assert.equal(arenaCanEdit(site, ...point(32, 8, 24)), false);
  assert.equal(arenaProtects(site, ...point(32, 0, 24)), true);
  assert.equal(arenaProtects(site, ...point(1, -2, 1)), true);
  assert.equal(arenaProtects(site, ...point(1, -3, 1)), true, 'blocks under the foundation are reserved');
  assert.equal(arenaProtects(site, ...point(32, 8, 24)), true);
  assert.equal(arenaProtects(site, ...point(32, 15, 24)), true);
  assert.equal(arenaProtects(site, ...point(32, 16, 24)), true, 'higher natural terrain cannot be replaced');
  assert.equal(arenaBlockId(site, ...point(32, 16, 24)), undefined, 'higher terrain remains as seeded');
  assert.equal(arenaProtects(site, ...point(0, 5, 12)), true, 'walls cannot be built over');
  assert.equal(arenaBlockId(site, ...point(1, 4, 1)), 0);
  assert.equal(arenaBlockId(site, ...point(-1, 4, 1)), undefined);
  assert.equal(readArenaSite({ ...site, y: 25 }), null);
  assert.equal(readArenaSite({ ...site, x: Number.MAX_SAFE_INTEGER }), null);
  assert.equal(readRoomArena(null), null);
  assert.deepEqual(readRoomArena({ site, round: 2 }), { site, round: 2 });
});

test('site selection is deterministic, dry, and avoids building over edits or reserved grounds', () => {
  assert.deepEqual(createArenaSite({ getBlockId: flat }), site);
  const reserved = getArenaBounds(site);
  const within = (x, y, z) => x >= reserved.minX && x <= reserved.maxX &&
    y >= reserved.minY && y <= reserved.maxY && z >= reserved.minZ && z <= reserved.maxZ;
  const alternative = createArenaSite({ getBlockId: flat, isEdited: within });
  assert.ok(alternative);
  assert.notDeepEqual(alternative, site);
  for (const block of buildArenaEdits(alternative)) assert.equal(within(block.x, block.y, block.z), false);
  assert.deepEqual(createArenaSite({ getBlockId: flat, isReserved: within }), alternative);
  assert.equal(createArenaSite({ getBlockId: flat, isReserved: () => true }), null);
  assert.equal(createArenaSite({ getBlockId: (_x, y) => y <= 4 ? 3 : 0 }), null);
  assert.equal(createArenaSite({ getBlockId: (_x, y) => y <= 26 ? 3 : 0 }), null);
});

test('selects another site when either opposing gate lacks clear headroom', () => {
  for (const x of [-1, 34]) {
    const obstructed = (bx, by, bz) =>
      bx === site.x + x && by === site.y + 1 && bz === site.z + 12 ? 6 : flat(bx, by, bz);
    const alternative = createArenaSite({ getBlockId: obstructed });
    assert.ok(alternative);
    assert.notDeepEqual(alternative, site);
  }
});

function fixture(overrides = {}) {
  const player = { id: 'inside', joined: true, arenaSupported: true, isActive: true, socket: {}, ...at(2, 2, 2) };
  const rival = { id: 'outside', joined: true, arenaSupported: true, isActive: true, socket: {}, ...at(-5, 2, 2) };
  const legacy = { id: 'legacy', joined: true, arenaSupported: false, socket: {}, ...at(2, 2, 2) };
  const room = {
    players: new Map([[player.id, player], [rival.id, rival], [legacy.id, legacy]]),
    blockChanges: new Map(),
    arena: { site, round: 1 }, ...overrides
  };
  const messages = [];
  let saved = 0;
  let failed = false;
  let clock = 1000;
  const arena = createRoomArena({
    room, naturalBlockId: flat, now: () => clock,
    saveRoom: () => { if (failed) return null; saved++; return clock; },
    broadcast: payload => messages.push([null, payload]),
    sendJson: (socket, payload) => messages.push([socket, payload])
  });
  return {
    player, rival, legacy, room, arena, messages,
    clock: value => { clock = value; },
    fail: value => { failed = value; },
    saved: () => saved
  };
}

test('arena construction is committed before publication and sends legacy clients known leaves', () => {
  const f = fixture({ arena: null });
  const before = f.room.blockChanges;
  f.player.x = f.rival.x = 32;
  f.fail(true);
  assert.equal(f.arena.ensure(f.legacy), null, 'legacy join does not initialize an arena');
  assert.equal(f.arena.ensure(f.player), null);
  assert.equal(f.room.blockChanges, before);
  assert.deepEqual(f.messages, []);
  f.fail(false);
  f.clock(11000);
  assert.deepEqual(f.arena.ensure(f.player), { site, round: 1, version: ARENA_LAYOUT_VERSION });
  assert.equal(f.saved(), 1);
  const legacyBlocks = f.messages.find(([socket, data]) => socket === f.legacy.socket && data.type === 'tnt_blocks');
  assert.ok(legacyBlocks[1].edits.some(edit => edit.blockId === 7));
  assert.ok(legacyBlocks[1].edits.every(edit => edit.blockId !== ARENA_LEAF_ID));
  assert.deepEqual(f.arena.ensure(f.rival), { site, round: 1, version: ARENA_LAYOUT_VERSION });
  assert.equal(f.saved(), 1, 'reconnect does not regenerate the arena');
});

test('arena presence is a separate generation from the manual toggle and old epochs cannot edit', () => {
  const { arena, player, rival, legacy, messages } = fixture();
  player.teamDamage = false;
  assert.equal(arena.updatePresence(player), true);
  assert.equal(player.arenaGeneration, 1);
  assert.equal(player.teamDamage, false);
  assert.equal(arena.canEdit(player, ...point(4, 1, 4), 1), true);
  assert.equal(arena.canEdit(player, ...point(4, 1, 4), 0), false);
  assert.equal(arena.canEdit(player, ...point(4, 1, 4)), false);
  assert.equal(arena.canEdit(rival, ...point(4, 1, 4), 1), false);
  assert.equal(arena.canEdit(legacy, ...point(4, 1, 4), 1), false);
  assert.equal(arena.canEdit(player, ...point(0, 1, 12), 1), false);
  assert.equal(arena.canEdit(legacy, ...point(-1, 1, 12)), true);
  arena.updatePresence(player);
  assert.equal(messages.length, 1);
  player.x = site.x - 1;
  assert.equal(arena.updatePresence(player), false);
  assert.equal(player.arenaGeneration, 2);
  assert.equal(player.teamDamage, false);
  assert.equal(messages[1][1].inside, false);
});

test('an arena death clears both players’ builds and associated jobs atomically without touching outside', () => {
  const { room, arena, player, rival, messages } = fixture();
  const insideBed = { ...at(8, 1, 8), id: 'inside', direction: 0, owner: 'HOST' };
  const outsideBed = { ...at(-4, 1, -4), id: 'outside', direction: 0, owner: 'RIVAL' };
  const insideFuse = at(6, 1, 6);
  const outsideFuse = at(-2, 1, -2);
  const edits = [
    { ...at(2, 1, 2), blockId: 3 },
    { ...at(3, 1, 3), blockId: 20, fist: { owner: 'OTHER' } },
    { ...insideFuse, blockId: 19 },
    ...bedParts(insideBed).map(cell => ({ ...cell, blockId: 25 })),
    { ...at(0, 1, 1), blockId: ARENA_LEAF_ID },
    { ...at(-2, 1, -2), blockId: 19 }
  ];
  room.blockChanges = new Map(edits.map(edit => [blockEditKey(edit), edit]));
  room.beds = {
    beds: [insideBed, outsideBed],
    claims: [{ owner: 'HOST', bed: 'inside' }, { owner: 'RIVAL', bed: 'outside' }],
    receipts: [{ id: 'placed' }]
  };
  room.tnt = {
    fuses: [insideFuse, outsideFuse], effects: [{ fuse: insideFuse }, { fuse: outsideFuse }],
    drops: [], ignitions: [{ id: 'lit' }]
  };
  room.pollution = { jobs: [{ position: insideFuse }, { position: outsideFuse }] };
  const previous = { blocks: room.blockChanges, beds: room.beds, tnt: room.tnt, pollution: room.pollution };
  assert.equal(arena.stageDeath(rival), null);
  const fail = arena.stageDeath(player, 1);
  assert.equal(room.arena.round, 2);
  assert.deepEqual(messages, [], 'staged data cannot reach clients before save');
  fail.rollback();
  assert.equal(room.arena.round, 1);
  assert.equal(room.blockChanges, previous.blocks);
  assert.equal(room.beds, previous.beds);
  assert.equal(room.tnt, previous.tnt);
  assert.equal(room.pollution, previous.pollution);

  const success = arena.stageDeath(player, 1);
  success.commit();
  success.commit();
  assert.equal(arena.stageDeath(player, 1), null, 'a repeated death in the old round cannot clear new builds');
  assert.equal(room.blockChanges.get(key(2, 1, 2)).blockId, 0);
  assert.equal(room.blockChanges.get(key(3, 1, 3)).blockId, 0);
  assert.equal(room.blockChanges.get(key(0, 1, 1)).blockId, ARENA_LEAF_ID);
  assert.equal(room.blockChanges.get(key(-2, 1, -2)).blockId, 19);
  assert.deepEqual(room.beds.beds, [outsideBed]);
  assert.deepEqual(room.beds.claims, [{ owner: 'RIVAL', bed: 'outside' }]);
  assert.deepEqual(room.beds.receipts, [{ id: 'placed' }]);
  assert.deepEqual(room.tnt.fuses, [outsideFuse]);
  assert.deepEqual(room.tnt.effects, [{ fuse: outsideFuse }]);
  assert.deepEqual(room.tnt.ignitions, [{ id: 'lit' }]);
  assert.deepEqual(room.pollution.jobs, [{ position: outsideFuse }]);
  assert.equal(messages.filter(([socket, payload]) => socket === player.socket && payload.type === 'arena_reset').length, 1);
  assert.equal(messages.find(([, payload]) => payload.type === 'arena_reset')[1].edits.length, 5);
  assert.equal(messages.filter(([, payload]) => payload.type === 'fist_state').length, 1);

  room.blockChanges.set(key(2, 1, 2), edits[0]);
  arena.stageDeath(player, 2).commit();
  assert.equal(room.arena.round, 3);
  assert.equal(room.blockChanges.get(key(2, 1, 2)).blockId, 0);
});

test('old arena migrates in place, preserves unrelated builds, and retries failed persistence', () => {
  const f = fixture();
  const cover = at(5, 1, 3);
  const outside = at(-1, 5, 10);
  const build = at(4, 1, 4);
  for (const cell of [outside, build, cover]) {
    f.room.blockChanges.set(blockEditKey(cell), { ...cell, blockId: 2 });
  }
  const before = f.room.blockChanges;
  f.fail(true);
  assert.equal(f.arena.ensure(f.player).version, undefined);
  assert.equal(f.room.blockChanges, before);
  assert.deepEqual(f.messages, []);
  f.fail(false);
  f.clock(11000);
  assert.deepEqual(f.arena.ensure(f.player), { site, round: 1, version: ARENA_LAYOUT_VERSION });
  assert.equal(f.room.blockChanges.get(blockEditKey(cover)).blockId, 3);
  assert.equal(f.room.blockChanges.get(blockEditKey(outside)).blockId, 2);
  assert.equal(f.room.blockChanges.get(blockEditKey(build)).blockId, 2);
});

test('only a current-round iron pickaxe breaks cover; reset restores it and moves an overlapping survivor', () => {
  const f = fixture({ arena: { site, round: 1, version: ARENA_LAYOUT_VERSION } });
  const cell = at(5, 1, 3);
  Object.assign(f.player, at(4, 2, 3), { arenaLayoutSupported: true, slot: 9 });
  assert.equal(arenaCoverId(site, cell.x, cell.y, cell.z), 3);
  assert.equal(f.arena.canEdit(f.player, cell.x, cell.y, cell.z, 1), false);
  assert.equal(arenaCanAffect(site, at(4, 1, 3), cell), false);
  assert.equal(f.arena.breakCover(f.player, { ...cell, arenaRound: 1 }), false);
  f.player.slot = 0;
  assert.equal(f.arena.breakCover(f.player, { ...cell, arenaRound: 0 }), false);
  f.fail(true);
  assert.equal(f.arena.breakCover(f.player, { ...cell, arenaRound: 1 }), false);
  assert.equal(f.room.blockChanges.has(blockEditKey(cell)), false);
  f.fail(false);
  assert.equal(f.arena.breakCover(f.player, { ...cell, arenaRound: 1 }), true);
  assert.equal(f.arena.breakCover(f.player, { ...cell, arenaRound: 1 }), false);
  assert.equal(f.arena.ensure(f.player).round, 1);
  assert.equal(f.room.blockChanges.get(blockEditKey(cell)).blockId, 0);
  assert.equal(f.arena.stageDeath(f.rival), null);
  Object.assign(f.rival, at(5, 2, 3));
  assert.equal(arenaPlayerOverlaps(f.rival, cell), true);
  f.arena.stageDeath(f.player, 1).commit();
  assert.equal(f.room.blockChanges.get(blockEditKey(cell)).blockId, 3);
  assert.equal(arenaPlayerOverlaps(f.rival, cell), false);
  assert.ok(f.messages.some(([socket, message]) => socket === f.rival.socket &&
    message.type === 'arena_reset' && message.position && message.round === 2));
});

test('legacy arena and carpet fallbacks follow independent capabilities', () => {
  const leaf = { ...at(0, 1, 1), blockId: ARENA_LEAF_ID };
  const carpet = { ...at(1, 1, 1), blockId: CARPET_BLOCK_ID };
  assert.equal(visibleArenaBlock(leaf, false, true).blockId, 7);
  assert.equal(visibleArenaBlock(carpet, false, true), carpet);
  assert.equal(visibleArenaBlock(leaf, true, false), leaf);
  assert.equal(visibleArenaBlock(carpet, true, false).blockId, 0);
});

test('carpets require stable solid supports in both offline and room placement', () => {
  assert.equal(isCarpetSupport(3, isSolidBlockId), true);
  for (const blockId of [0, CARPET_BLOCK_ID, POLLUTION_BLOCK_ID, MONSTER_BLOCK_ID, LARGE_CASTLE_SPAWNER_ID]) {
    assert.equal(isCarpetSupport(blockId, isSolidBlockId), false);
  }
});

test('TNT destroys temporary blocks without affecting terrain or loot across arena boundaries', () => {
  const floor = at(1, 0, 1);
  const wall = at(0, 1, 1);
  const build = at(1, 1, 2);
  const outside = at(-1, 1, 1);
  const origin = at(1, 1, 1);
  const fuse = makeTntFuse('test', origin, 'PLAYER', 0);
  const state = { fuses: [fuse], drops: [] };
  const ids = new Map([[blockEditKey(floor), 3], [blockEditKey(wall), TNT_BLOCK_ID],
    [blockEditKey(build), 3], [blockEditKey(outside), 3]]);
  const cells = getTntBlastCells(fuse).map(cell => ({ ...cell, blockId: ids.get(blockEditKey(cell)) ?? 0 }));
  const loot = [floor, build, outside].map(cell => ({ ...cell, fromY: cell.y, y: cell.y, type: 'stone' }));
  let nextId = 0;
  const result = prepareTntDetonation(state, fuse, cells, loot, () => `next-${++nextId}`, fuse.dueAt,
    cell => !arenaCanAffect(site, origin, cell));
  assert.deepEqual(result.edits, [{ ...build, blockId: 0 }]);
  assert.deepEqual(result.state.fuses, []);
  assert.deepEqual(result.state.drops.map(({ x, y, z }) => ({ x, y, z })), [build]);
  assert.equal(arenaCanAffect(site, outside, build), false);
  assert.equal(arenaCanAffect(site, outside, floor), false);
});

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

  send(type, fields) {
    const body = Buffer.from(JSON.stringify({ type, ...fields }));
    const header = body.length < 126 ? Buffer.from([0x81, body.length]) :
      Buffer.from([0x81, 126, body.length >> 8, body.length & 255]);
    this.emit('data', Buffer.concat([header, body]));
  }
}

test('room WebSocket rejects mixed-round arena edits and preserves old-client corrections after a reset', t => {
  const saveDir = mkdtempSync(join(tmpdir(), 'mc-arena-room-'));
  const file = join(saveDir, 'room_arena-test.json');
  const server = new EventEmitter();
  const leaf = at(0, 1, 1);
  const initial = at(2, 1, 2);
  const fresh = at(3, 1, 3);
  const stale = at(4, 1, 4);
  const outside = at(-2, 1, 2);
  writeFileSync(file, JSON.stringify({
    arena: { site, round: 1 },
    blocks: [[leaf.x, leaf.y, leaf.z, ARENA_LEAF_ID]],
    profiles: { LEGACY: { name: 'Legacy', inventory: { carpet: 4 } } }
  }));
  attachMultiplayerWebSocket(server, { saveDir });
  const sockets = [];
  t.after(() => {
    for (const socket of sockets) {
      socket.writable = false;
      socket.emit('close');
    }
    server.emit('close');
    rmSync(saveDir, { recursive: true, force: true });
  });
  const pose = { ...at(2, 2, 2), isActive: true, hp: 100, isDead: false };
  function connect(name, arenaSupported) {
    const socket = new RoomSocket();
    sockets.push(socket);
    server.emit('upgrade', {
      url: '/mp-ws?room=arena-test', headers: { 'sec-websocket-key': 'test' }
    }, socket, Buffer.alloc(0));
    socket.send('join', { name, profileSaveSessions: true, retrySafeSaveSessions: true,
      combatSupported: arenaSupported, arenaSupported, ...pose });
    return socket;
  }

  const modern = connect('Modern', true);
  const legacy = connect('Legacy', false);
  const init = modern.last('init');
  modern.send('player_update', { ...pose, combatVersion: init.combat.version });
  assert.equal(modern.last('arena_presence').inside, true);
  legacy.send('block_change', { ...leaf, blockId: 0 });
  assert.equal(legacy.last('block_change').blockId, 7, 'legacy receives the authoritative leaf mapping');
  legacy.send('save_progress', { name: 'Legacy', saveSession: legacy.last('init').saveSession, saveSequence: 1,
    manual: true, inventory: { stone: 2 }, health: 100, position: pose });
  assert.equal(legacy.last('save_ack').ok, true);
  modern.send('block_change', { ...initial, blockId: 3, arenaRound: 1 });
  modern.send('block_change', { ...outside, blockId: 3 });
  modern.send('player_update', { ...pose, combatVersion: init.combat.version, hp: 0, isDead: true, arenaRound: 1 });
  assert.equal(modern.last('arena_reset').round, 2);
  assert.deepEqual(modern.last('arena_reset').edits, [{ ...initial, blockId: 0 }]);
  assert.equal(legacy.last('tnt_blocks').edits[0].blockId, 0);

  modern.send('player_update', { ...pose, combatVersion: init.combat.version });
  modern.send('block_changes', { writerId: 'a'.repeat(32), sequence: 1, edits: [
    { ...fresh, blockId: 3, arenaRound: 2 },
    { ...stale, blockId: 3, arenaRound: 1 }
  ] });
  modern.send('save_progress', { name: 'Modern', saveSession: init.saveSession, saveSequence: 1,
    manual: true, inventory: {}, health: 100, position: pose });
  assert.deepEqual(modern.last('block_changes_ack').edits, [{ ...stale, blockId: 0 }]);

  const persisted = JSON.parse(readFileSync(file, 'utf8'));
  const blocks = new Map(persisted.blocks.map(([x, y, z, id]) => [blockEditKey({ x, y, z }), id]));
  assert.equal(persisted.arena.round, 2);
  assert.equal(persisted.profiles.LEGACY.inventory.carpet, 4);
  assert.equal(persisted.profiles.LEGACY.inventory.stone, 2);
  assert.equal(blocks.get(blockEditKey(leaf)), ARENA_LEAF_ID);
  assert.equal(blocks.get(blockEditKey(fresh)), 3);
  assert.equal(blocks.get(blockEditKey(outside)), 3);
  assert.equal(blocks.get(blockEditKey(stale)), undefined);
});

test('room notice syncs exactly once, survives arena death and a server restart, and stays in the room', t => {
  const saveDir = mkdtempSync(join(tmpdir(), 'mc-arena-notice-'));
  const file = join(saveDir, 'room_notice-a.json');
  const savedArena = { site, round: 1, version: ARENA_LAYOUT_VERSION };
  for (const room of ['notice-a', 'notice-b']) {
    writeFileSync(join(saveDir, 'room_' + room + '.json'), JSON.stringify({ arena: savedArena }));
  }
  let server;
  let sockets;
  function startServer() {
    server = new EventEmitter();
    sockets = [];
    attachMultiplayerWebSocket(server, { saveDir });
  }
  function closeServer() {
    for (const socket of sockets) {
      socket.writable = false;
      socket.emit('close');
    }
    sockets = [];
    server.emit('close');
  }
  startServer();
  t.after(() => {
    closeServer();
    rmSync(saveDir, { recursive: true, force: true });
  });
  const nearby = { ...at(2, 2, 14), isActive: true, hp: 100, isDead: false, arenaRound: 1 };
  function connect(name, room, position = nearby, session) {
    const socket = new RoomSocket();
    sockets.push(socket);
    server.emit('upgrade', {
      url: '/mp-ws?room=' + room, headers: { 'sec-websocket-key': 'test' }
    }, socket, Buffer.alloc(0));
    socket.send('join', {
      name, profileSaveSessions: true, retrySafeSaveSessions: true, combatSupported: true, arenaSupported: true,
      arenaLayoutSupported: true, arenaNoticeSupported: true, ...position, saveSession: session
    });
    socket.send('player_update', { ...position, combatVersion: socket.last('init').combat.version });
    return socket;
  }

  const author = connect('小羽', 'notice-a');
  const reader = connect('阿远', 'notice-a');
  const elsewhere = connect('小河', 'notice-b');
  const request = { requestId: 'note-1', text: ' 我从东门绕过去 ' };
  author.send('arena_notice_post', request);
  assert.equal(author.last('arena_notice_result').ok, true);
  const initialNotice = reader.last('arena_notice_state').notice;
  assert.deepEqual(initialNotice, {
    revision: 1, messages: [{ id: 1, authorName: '小羽', text: '我从东门绕过去' }]
  });
  assert.equal(elsewhere.last('arena_notice_state'), undefined);
  author.send('arena_notice_post', request);
  assert.equal(reader.messages.filter(msg => msg.type === 'arena_notice_state').length, 1);

  reader.send('player_update', { ...nearby, ...at(25, 2, 14), combatVersion: reader.last('init').combat.version });
  reader.send('arena_notice_post', { requestId: 'note-2', text: '太远了' });
  assert.equal(reader.last('arena_notice_result').reason, 'out_of_range');

  author.send('player_update', { ...nearby, hp: 0, isDead: true, combatVersion: author.last('init').combat.version });
  assert.equal(reader.last('arena_reset').round, 2);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).notice.messages.length, 1);
  const token = author.last('init').saveSession;
  closeServer();
  startServer();
  const reconnect = connect('小羽', 'notice-a', { ...nearby, arenaRound: 2 }, token);
  assert.deepEqual(reconnect.last('init').arenaNotice, initialNotice);
  reconnect.send('arena_notice_post', request);
  assert.equal(reconnect.last('arena_notice_result').ok, true);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).notice.messages.length, 1);
});
