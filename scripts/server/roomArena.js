import {
  ARENA_LEAF_ID, arenaCanEdit, arenaContains, arenaProtects, buildArenaEdits, createArenaSite, readArenaSite
} from '../arenaRules.js';
import { bedParts } from '../bedState.js';
import { isWithinCastleVolume } from '../castleBuilder.js';
import { CARPET_BLOCK_ID } from '../carpetRules.js';
import { blockEditKey } from '../multiplayer/blockEdits.js';

const SEARCH_RETRY_MS = 10000;

export function readRoomArena(raw) {
  const site = readArenaSite(raw?.site);
  return site && Number.isSafeInteger(raw.round) && raw.round > 0 ? { site, round: raw.round } : null;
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

  function snapshot() {
    return room.arena ? { ...room.arena } : null;
  }

  function ensure(player) {
    if (room.arena || !player?.arenaSupported) return snapshot();
    const requestedAt = now();
    if (requestedAt < nextSearchAt) return null;
    nextSearchAt = requestedAt + SEARCH_RETRY_MS;

    const before = room.blockChanges;
    const active = [...room.players.values()].filter(actor => actor.joined && actor.isActive && !actor.isDead);
    const site = createArenaSite({
      getBlockId: naturalBlockId,
      isEdited: (x, y, z) => before.has(blockEditKey({ x, y, z })),
      isReserved: (x, y, z) => isReserved(x, y, z) || isWithinCastleVolume(room.castle, { x, y, z }) || active.some(actor =>
        Math.abs(actor.x - x) < 1 && Math.abs(actor.z - z) < 1 &&
        y >= actor.y - 2 && y <= actor.y + 1)
    });
    if (!site) return null;
    const edits = buildArenaEdits(site, naturalBlockId);
    const previousArena = room.arena;
    room.arena = { site, round: 1 };
    room.blockChanges = new Map(before);
    for (const edit of edits) room.blockChanges.set(blockEditKey(edit), edit);
    if (saveRoom(room) === null) {
      room.arena = previousArena;
      room.blockChanges = before;
      return null;
    }
    for (const peer of room.players.values()) {
      if (!peer.joined) continue;
      if (peer.arenaSupported) {
        sendJson(peer.socket, { type: 'arena_state', ...snapshot() });
        sendJson(peer.socket, { type: 'tnt_blocks', edits });
      } else {
        sendJson(peer.socket, { type: 'tnt_blocks', edits: edits.map(edit => visibleArenaBlock(edit, false)) });
      }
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

  function updatePresence(player) {
    if (!player) return false;
    const inside = inArena(player);
    if (inside !== Boolean(player.arenaInside)) {
      player.arenaInside = inside;
      player.arenaGeneration = (player.arenaGeneration ?? 0) + 1;
      if (player.joined && player.arenaSupported) {
        sendJson(player.socket, { type: 'arena_presence', ...snapshot(), inside });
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
    if (!inArena(player) || expectedRound !== room.arena.round ||
        room.arena.round >= Number.MAX_SAFE_INTEGER) return null;
    const previousArena = room.arena;
    const previousBlocks = room.blockChanges;
    const previousBeds = room.beds;
    const previousTnt = room.tnt;
    const previousPollution = room.pollution;
    const { site } = previousArena;
    const edits = [];
    const removedFists = [];
    room.blockChanges = new Map(previousBlocks);
    for (const [key, block] of previousBlocks) {
      if (!block.blockId || !insideBuild(site, block)) continue;
      const edit = { x: block.x, y: block.y, z: block.z, blockId: 0 };
      room.blockChanges.set(key, edit);
      edits.push(edit);
      if (block.fist) removedFists.push(edit);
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

    room.arena = { site, round: expectedRound + 1 };
    let pending = true;
    return {
      commit() {
        if (!pending) return;
        pending = false;
        const beds = room.beds ? { beds: room.beds.beds, claims: room.beds.claims } : undefined;
        const pollution = room.pollution ? { jobs: room.pollution.jobs, serverNow: now() } : undefined;
        for (const block of removedFists) broadcast({ type: 'fist_state', block });
        for (const peer of room.players.values()) {
          if (!peer.joined) continue;
          const tnt = tntSnapshot(peer);
          if (peer.arenaSupported) {
            sendJson(peer.socket, { type: 'arena_reset', ...snapshot(), edits, beds, tnt, pollution });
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

  return { ensure, snapshot, canEdit, inArena, updatePresence, stageDeath };
}
