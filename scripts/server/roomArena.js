import { normalizeHotbar } from '../inventoryModel.js';
import { RoomBlocks } from './roomBlocks.js';
import {
  ARENA_LAYOUT_VERSION, ARENA_LEAF_ID, arenaBlockId, arenaCanEdit, arenaContains, arenaCoverEdits,
  arenaCoverId, arenaInReach, arenaPlayerOverlaps, arenaProtects, buildArenaEdits,
  createArenaSite, findArenaSafePosition, prepareArenaUpgrade, readArenaSite
} from '../arenaRules.js';
import { bedParts } from '../bedState.js';
import { isWithinCastleVolume } from '../castleBuilder.js';
import { CARPET_BLOCK_ID } from '../carpetRules.js';
import { blockEditKey } from '../multiplayer/blockEdits.js';
import { isSolidBlockId } from '../voxelTerrain.js';

const SEARCH_RETRY_MS = 10000;

export function readRoomArena(raw) {
  const site = readArenaSite(raw?.site);
  if (!site || !Number.isSafeInteger(raw.round) || raw.round < 1) return null;
  return { site, round: raw.round, ...(raw.version === ARENA_LAYOUT_VERSION ? { version: raw.version } : {}) };
}

export function visibleArenaBlock(edit, arenaSupported, carpetSupported = arenaSupported) {
  if (!arenaSupported && edit.blockId === ARENA_LEAF_ID) return { ...edit, blockId: 7 };
  if (!carpetSupported && edit.blockId === CARPET_BLOCK_ID) return { ...edit, blockId: 0 };
  return edit;
}

function insideBuild(site, cell) {
  return cell != null && arenaCanEdit(site, cell.x, cell.y, cell.z);
}

export function createRoomArena({
  room, saveRoom, broadcast, sendJson, naturalBlockId, isReserved = () => false, now = Date.now
}) {
  let nextSearchAt = 0;

  function snapshot(player) {
    if (!room.arena) return null;
    const { site, round, version } = room.arena;
    return { site, round, ...(player?.worldModesSupported ? { inside: inArena(player) } : {}),
      ...(version !== undefined && (!player || player.arenaLayoutSupported) ? { version } : {}) };
  }

  function currentBlockId(x, y, z) {
    const site = room.arena?.site;
    return room.blockChanges.get(blockEditKey({ x, y, z }))?.blockId ??
      arenaBlockId(site, x, y, z) ?? naturalBlockId(x, y, z);
  }

  function relocatePlayers(edits, exclude = null) {
    const site = room.arena.site;
    const active = [...room.players.values()].filter(player => player !== exclude && player.joined && !player.isDead);
    const relocations = new Map();
    const solids = edits.filter(edit => isSolidBlockId(edit.blockId));
    for (const player of active) {
      if (!solids.some(cell => arenaPlayerOverlaps(player, cell))) continue;
      const position = findArenaSafePosition(site, player, currentBlockId, active.filter(other => other !== player));
      if (!position) continue;
      Object.assign(player, position);
      if (player.arenaLayoutSupported) player.arenaPositionRound = room.arena.round;
      relocations.set(player.id, position);
    }
    return relocations;
  }

  function ensure(player) {
    if (!player?.arenaSupported || room.arena?.version === ARENA_LAYOUT_VERSION) return snapshot();
    const requestedAt = now();
    if (requestedAt < nextSearchAt) return snapshot();
    nextSearchAt = requestedAt + SEARCH_RETRY_MS;

    const before = room.blockChanges;
    const previous = room.arena;
    const active = [...room.players.values()].filter(actor => actor.joined && actor.isActive && !actor.isDead);
    const site = previous?.site ?? createArenaSite({
      getBlockId: naturalBlockId,
      isEdited: (x, y, z) => before.has(blockEditKey({ x, y, z })),
      isReserved: (x, y, z) => isReserved(x, y, z) || isWithinCastleVolume(room.castle, { x, y, z }) || active.some(actor =>
        Math.abs(actor.x - x) < 1 && Math.abs(actor.z - z) < 1 &&
        y >= actor.y - 2 && y <= actor.y + 1)
    });
    if (!site) return null;
    const baseId = (x, y, z) => before.get(blockEditKey({ x, y, z }))?.blockId ?? naturalBlockId(x, y, z);
    const { beds, tnt, pollution } = room;
    const upgrade = previous ? prepareArenaUpgrade(site, baseId, beds, tnt, pollution) : null;
    const edits = upgrade?.edits ?? buildArenaEdits(site, naturalBlockId);
    if (upgrade) Object.assign(room, { beds: upgrade.beds, tnt: upgrade.tnt, pollution: upgrade.pollution });
    room.arena = { site, round: previous?.round ?? 1, version: ARENA_LAYOUT_VERSION };
    room.blockChanges = new RoomBlocks(before);
    for (const edit of edits) room.blockChanges.set(blockEditKey(edit), edit);
    if (saveRoom(room) === null) {
      Object.assign(room, { arena: previous, blockChanges: before, beds, tnt, pollution });
      return snapshot();
    }
    const moves = relocatePlayers(edits);
    for (const peer of room.players.values()) {
      if (!peer.joined) continue;
      if (peer.arenaSupported) sendJson(peer.socket, { type: 'arena_state', ...snapshot(peer) });
      const position = moves.get(peer.id);
      if (position) sendJson(peer.socket, { type: 'arena_relocate', arenaRound: room.arena.round, position });
      sendJson(peer.socket, {
        type: 'tnt_blocks',
        edits: edits.map(edit => visibleArenaBlock(edit, peer.arenaSupported, peer.carpetSupported))
      });
    }
    return snapshot();
  }

  function inArena(player) {
    return Boolean(player?.arenaSupported) && arenaContains(room.arena?.site, player.x, player.y, player.z);
  }

  function canEdit(player, x, y, z, round) {
    if (arenaProtects(room.arena?.site, x, y, z)) return false;
    if (!arenaCanEdit(room.arena?.site, x, y, z)) return true;
    return inArena(player) && player.isActive && !player.isDead && round === room.arena.round;
  }

  function breakCover(player, message) {
    const { x, y, z, arenaRound } = message;
    if (!player.joined || !player.arenaLayoutSupported || !player.isActive || player.isDead || player.slot !== 0 ||
        !inArena(player) || room.arena?.version !== ARENA_LAYOUT_VERSION || arenaRound !== room.arena.round ||
        ![x, y, z].every(Number.isSafeInteger) || !arenaInReach(player, { x, y, z })) return false;
    const id = arenaCoverId(room.arena.site, x, y, z);
    if (id === undefined || currentBlockId(x, y, z) !== id) return false;
    const edit = { x, y, z, blockId: 0 };
    const key = blockEditKey(edit);
    const previous = room.blockChanges.get(key);
    room.blockChanges.set(key, edit);
    if (saveRoom(room) === null) {
      if (previous) room.blockChanges.set(key, previous);
      else room.blockChanges.delete(key);
      return false;
    }
    broadcast({ type: 'block_change', ...edit, fromId: player.id });
    return true;
  }

  function updatePresence(player, entryHotbar) {
    if (!player) return false;
    const inside = inArena(player);
    if (inside !== Boolean(player.arenaInside)) {
      player.arenaInside = inside;
      // A layout edited immediately before entry may not have reached autosave yet.
      const saved = room.profiles?.get(player.saveSession?.profileKey);
      player.arenaHotbar = inside ? normalizeHotbar(entryHotbar ?? saved?.hotbar) : undefined;
      player.arenaGeneration = (player.arenaGeneration ?? 0) + 1;
      if (player.joined && player.arenaSupported) {
        sendJson(player.socket, { type: 'arena_presence', ...snapshot(player), inside });
      }
    }
    return inside;
  }

  function tntSnapshot(player) {
    const owner = player.saveSession?.profileKey;
    const tnt = room.tnt ?? {};
    const serverNow = now();
    return {
      serverNow, fuses: tnt.fuses ?? [], effects: tnt.effects ?? [],
      drops: (tnt.drops ?? []).filter(drop => drop.owner === owner && drop.expiresAt > serverNow &&
        (player.carpetSupported || drop.type !== 'carpet')),
      collected: room.profiles?.get(owner)?.tntCollected ?? {}
    };
  }

  function stageDeath(player, expectedRound = room.arena?.round) {
    return inArena(player) ? stageReset(expectedRound, player) : null;
  }

  function stageReset(expectedRound, player = null) {
    if (!room.arena || expectedRound !== room.arena.round || room.arena.round >= Number.MAX_SAFE_INTEGER) return null;
    const previousArena = room.arena;
    const previousBlocks = room.blockChanges;
    const previousBeds = room.beds;
    const previousTnt = room.tnt;
    const previousPollution = room.pollution;
    const { site, version } = previousArena;
    const edits = [];
    const removedFists = [];
    room.blockChanges = new RoomBlocks(previousBlocks);
    for (const [key, block] of previousBlocks) {
      if (!block.blockId || !insideBuild(site, block)) continue;
      const edit = { x: block.x, y: block.y, z: block.z, blockId: 0 };
      room.blockChanges.set(key, edit);
      edits.push(edit);
      if (block.fist) removedFists.push(edit);
    }

    const covers = version === ARENA_LAYOUT_VERSION ? arenaCoverEdits(site, currentBlockId) : [];
    for (const edit of covers) {
      room.blockChanges.set(blockEditKey(edit), edit);
      edits.push(edit);
    }

    if (previousBeds) {
      const beds = previousBeds.beds.filter(bed => !bedParts(bed).some(cell => insideBuild(site, cell)));
      const bedIds = new Set(beds.map(bed => bed.id));
      const claims = previousBeds.claims.filter(claim => bedIds.has(claim.bed));
      room.beds = { ...previousBeds, beds, claims };
    }
    if (previousTnt) {
      const fuses = previousTnt.fuses.filter(fuse => !insideBuild(site, fuse));
      const effects = previousTnt.effects.filter(effect => !insideBuild(site, effect.fuse));
      room.tnt = { ...previousTnt, fuses, effects };
    }
    if (previousPollution) {
      const jobs = previousPollution.jobs.filter(job => !insideBuild(site, job.position));
      room.pollution = { ...previousPollution, jobs };
    }

    room.arena = { ...previousArena, round: expectedRound + 1 };
    let pending = true;
    return {
      commit() {
        if (!pending) return;
        pending = false;
        const beds = room.beds ? { beds: room.beds.beds, claims: room.beds.claims } : undefined;
        const pollution = room.pollution ? { jobs: room.pollution.jobs, serverNow: now() } : undefined;
        const moves = relocatePlayers(covers, player);
        for (const block of removedFists) broadcast({ type: 'fist_state', block });
        for (const peer of room.players.values()) {
          if (!peer.joined) continue;
          const tnt = tntSnapshot(peer);
          if (peer.arenaSupported) {
            sendJson(peer.socket, { type: 'arena_reset', ...snapshot(peer), edits, beds, tnt, pollution, position: moves.get(peer.id) });
          } else {
            if (edits.length) sendJson(peer.socket, { type: 'tnt_blocks', edits });
            if (beds && peer.bedsSupported) sendJson(peer.socket, { type: 'bed_state', state: beds, now: now() });
            sendJson(peer.socket, { type: 'tnt_state', tnt });
            if (pollution) sendJson(peer.socket, { type: 'pollution_state', ...pollution });
          }
        }
      },
      rollback() {
        if (!pending) return;
        pending = false;
        room.arena = previousArena;
        room.blockChanges = previousBlocks;
        room.beds = previousBeds;
        room.tnt = previousTnt;
        room.pollution = previousPollution;
      }
    };
  }

  return { ensure, snapshot, canEdit, breakCover, inArena, updatePresence, stageDeath, stageReset };
}
