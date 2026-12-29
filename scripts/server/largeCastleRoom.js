import { RoomBlocks } from './roomBlocks.js';
import { randomUUID } from 'node:crypto';
import {
  buildLargeCastleLayout, buildLargeCastleThroneRoom, findLargeCastleSite,
  isLargeCastleExitOpen, isLargeCastleSite, LARGE_CASTLE_SPAWNER_ID
} from '../largeCastleLayout.js';
import {
  createLargeCastleSpawnState, findLargeCastleSpawn, LARGE_CASTLE_SPAWN_INTERVAL_SECONDS,
  LARGE_CASTLE_SPAWN_LIMIT, largeCastleMobId, readLargeCastleKingHealth, recordLargeCastleSpawn
} from '../largeCastleSpawn.js';
import { blockEditKey } from '../multiplayer/blockEdits.js';
import { createLargeCastleTerrainReader } from '../largeCastleTerrain.js';
import { isWithinMonsterBlockRange } from '../monsterBlockSpawn.js';

const INTERVAL_MS = LARGE_CASTLE_SPAWN_INTERVAL_SECONDS * 1000;
const RETRY_MS = 250;
const WALKABLE_IDS = new Set([0, 9, 15, 16, 18]);
const samePosition = (left, right) =>
  left != null && right != null && left.x === right.x && left.y === right.y && left.z === right.z;

export function readLargeCastle(raw) {
  if (!isLargeCastleSite(raw?.site)) return null;
  const { x, z, baseY } = raw.site;
  const site = { x, z, baseY };
  const progress = createLargeCastleSpawnState(raw.progress);
  const candidate = raw.pending;
  let pending = null;
  if (typeof candidate?.token === 'string' && /^[\da-f-]{36}$/.test(candidate.token) &&
      recordLargeCastleSpawn(progress, candidate)) {
    const spawner = buildLargeCastleLayout(site).spawners[candidate.slot];
    const position = spawner?.positions.find(point => samePosition(point, candidate.position));
    if (position) pending = { token: candidate.token, slot: candidate.slot, sequence: candidate.sequence, position };
  }
  return { site, progress, pending, throneRoom: raw.throneRoom === true, kingHealth: readLargeCastleKingHealth(raw.kingHealth) };
}

export function visibleLargeCastleBlock(block, supported) {
  return !supported && block.blockId === LARGE_CASTLE_SPAWNER_ID ? { ...block, blockId: 3 } : block;
}

export function createRoomLargeCastle({ room, sendJson, saveRoom, now }) {
  let nextAt = null;
  let layout = room.largeCastle ? buildLargeCastleLayout(room.largeCastle.site) : null;

  function isHost(player) {
    return player.joined && player.id === room.hostId && player.largeCastleSupported;
  }

  const nearby = spawner => [...room.players.values()].some(player =>
    player.joined && player.isActive && !player.isDead && isWithinMonsterBlockRange(spawner, player));

  function refreshPresence() {
    const active = layout?.spawners.some(spawner =>
      readBlock(spawner.x, spawner.y, spawner.z) === LARGE_CASTLE_SPAWNER_ID && nearby(spawner));
    nextAt = active ? nextAt ?? now() + INTERVAL_MS : null;
  }

  function resetClock() {
    nextAt = null;
    refreshPresence();
  }

  function save(state, blocks) {
    const previousState = room.largeCastle;
    const previousBlocks = room.blockChanges;
    room.largeCastle = state;
    if (blocks) {
      room.blockChanges = new RoomBlocks(previousBlocks);
      for (const block of blocks) room.blockChanges.set(blockEditKey(block), block);
    }
    if (saveRoom(room) !== null) return true;
    room.largeCastle = previousState;
    room.blockChanges = previousBlocks;
    return false;
  }

  function generate(player) {
    if (!isHost(player) || !player.isActive || room.largeCastle || now() < room.largeCastleNextSearch) return;
    room.largeCastleNextSearch = now() + 10000;
    const edits = [...room.blockChanges.values()];
    const protectedSites = [...room.players.values()].filter(member => member.joined)
      .map(member => ({ x: member.x, z: member.z, radius: 1 }));
    for (const home of room.homes?.plots ?? []) {
      protectedSites.push({ x:home.x, z:home.z, radius:16 }, { x:home.x, z:home.z-35, radius:30 });
    }
    const site = findLargeCastleSite({
      seed: 0,
      getTerrainBlockId: createLargeCastleTerrainReader(),
      waterY: 4,
      protectedSites,
      hasEditsInBounds: bounds => edits.some(({ x, y, z }) =>
        x >= bounds.minX && x <= bounds.maxX && y >= bounds.minY && y <= bounds.maxY &&
        z >= bounds.minZ && z <= bounds.maxZ)
    });
    if (!site) return;
    const candidate = buildLargeCastleLayout(site);
    const blocks = candidate.blocks.map(({ id, ...edit }) => ({ ...edit, blockId: id }));
    if (!save({ site, progress: createLargeCastleSpawnState(), pending: null, throneRoom: true,
      kingHealth: readLargeCastleKingHealth() }, blocks)) return;
    layout = candidate;
    for (const client of room.players.values()) {
      if (!client.joined) continue;
      if (client.largeCastleSupported) {
        sendJson(client.socket, { type: 'large_castle_generated', site, blocks, kingHealth: room.largeCastle.kingHealth });
      } else if (client.atomicCastleGeneration) {
        sendJson(client.socket, {
          type: 'castle_state', castle: room.castle,
          blocks: blocks.map(block => visibleLargeCastleBlock(block, false))
        });
      }
    }
    resetClock();
  }

  const readBlock = (x, y, z) => room.blockChanges.get(blockEditKey({ x, y, z }))?.blockId;
  function upgrade() {
    const castle = room.largeCastle;
    if (!castle || castle.throneRoom) return;
    const blocks = buildLargeCastleThroneRoom(castle.site)
      .filter(block => readBlock(block.x, block.y, block.z) === 0)
      .map(({ id, ...block }) => ({ ...block, blockId: id }));
    if (!save({ ...castle, throneRoom: true }, blocks)) return;
    for (const client of room.players.values()) {
      if (client.joined && client.largeCastleSupported) {
        sendJson(client.socket, { type: 'large_castle_throne_room', blocks });
      }
    }
  }

  function kingHealth(player, hp) {
    const castle = room.largeCastle;
    if (!isHost(player) || !castle || !Number.isInteger(hp) || hp < 0 || hp >= castle.kingHealth) return;
    if (!save({ ...castle, kingHealth: hp })) return;
    for (const client of room.players.values()) {
      if (client.joined && client.largeCastleSupported) {
        sendJson(client.socket, { type: 'large_castle_king_health', hp });
      }
    }
  }

  const usable = spawner => readBlock(spawner.x, spawner.y, spawner.z) === LARGE_CASTLE_SPAWNER_ID &&
    isLargeCastleExitOpen(spawner, readBlock);
  function hasSpawnSpace({ x, y, z }) {
    const floorY = Math.floor(y);
    const floor = readBlock(x, floorY, z);
    return floor != null && !WALKABLE_IDS.has(floor) &&
      WALKABLE_IDS.has(readBlock(x, floorY + 1, z)) && WALKABLE_IDS.has(readBlock(x, floorY + 2, z));
  }

  function probe(player, positions) {
    if (!isHost(player) || !layout || !Array.isArray(positions) ||
        positions.length !== layout.spawners.length || room.largeCastle.progress.count >= LARGE_CASTLE_SPAWN_LIMIT) return;
    refreshPresence();
    const time = now();
    if (nextAt === null || time < nextAt) return;
    let { pending } = room.largeCastle;
    if (pending && !nearby(layout.spawners[pending.slot])) {
      if (!save({ ...room.largeCastle, pending: null })) return;
      pending = null;
    }
    if (pending) {
      nextAt = time + RETRY_MS;
    } else {
      nextAt = time + INTERVAL_MS;
      const attempt = findLargeCastleSpawn(room.largeCastle.progress, layout.spawners, (spawner, slot) =>
        nearby(spawner) && usable(spawner) ? spawner.positions.find(point => samePosition(point, positions[slot]) && hasSpawnSpace(point)) : null);
      if (!attempt) return;
      pending = { ...attempt, token: randomUUID() };
      if (!save({ ...room.largeCastle, pending })) return;
      nextAt = time + RETRY_MS;
    }
    sendJson(player.socket, { type: 'large_castle_spawn', ...pending, mobId: largeCastleMobId(pending.sequence) });
  }

  function finish(player, token, spawned) {
    const castle = room.largeCastle;
    if (!isHost(player) || !castle?.pending || castle.pending.token !== token || typeof spawned !== 'boolean') return;
    const progress = spawned ? recordLargeCastleSpawn(castle.progress, castle.pending) : castle.progress;
    if (!progress || !save({ ...castle, progress, pending: null })) return;
    nextAt = nextAt === null ? null : now() + INTERVAL_MS;
    if (progress.count === LARGE_CASTLE_SPAWN_LIMIT) {
      for (const client of room.players.values()) {
        if (client.joined && client.largeCastleSupported) sendJson(client.socket, { type: 'large_castle_exhausted' });
      }
    }
  }

  return { generate, probe, finish, refreshPresence, resetClock, upgrade, kingHealth };
}
