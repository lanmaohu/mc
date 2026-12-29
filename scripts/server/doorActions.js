import { MIN_BUILD_Y, MIN_DROP_Y } from '../worldBounds.js';
import { randomUUID } from 'node:crypto';
import {
  getDoorCells, getDoorPlacement, isDoorBlock, isWithinDoorDropReach, ROOM_DOOR_DROP_MS
} from '../doorRules.js';
import { blockEditKey } from '../multiplayer/blockEdits.js';

const HEIGHT = 32;
const REQUEST_LIFETIME = 4000;
const ACTIONS = new Set(['place', 'toggle', 'break']);

function validPosition(position) {
  return position && [position.x, position.y, position.z].every(Number.isSafeInteger) &&
    position.y >= MIN_BUILD_Y && position.y < HEIGHT;
}

export function readDoorBase(block, meta) {
  const base = meta?.doorBase;
  return isDoorBlock(block.blockId) && Number.isSafeInteger(base) && base >= MIN_BUILD_Y && base < HEIGHT &&
    (block.y === base || block.y === base + 1) ? base : undefined;
}

export function readDoorDrops(value, now = Date.now()) {
  if (!Array.isArray(value)) return [];
  const ids = new Set();
  return value.filter(drop => {
    if (typeof drop?.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(drop.id) || ids.has(drop.id) ||
        typeof drop.owner !== 'string' || drop.owner.length < 1 || drop.owner.length > 16 ||
        !Number.isSafeInteger(drop.x) || !Number.isFinite(drop.y) || drop.y < MIN_DROP_Y || drop.y >= HEIGHT ||
        !Number.isSafeInteger(drop.z) || !Number.isSafeInteger(drop.expiresAt) || drop.expiresAt <= now) return false;
    ids.add(drop.id);
    return true;
  });
}

export function readDoorReceipt(receipt, savedSequence) {
  if (!receipt || typeof receipt.requestId !== 'string' || !ACTIONS.has(receipt.action) ||
      !Number.isSafeInteger(receipt.saveSequence) || receipt.saveSequence < 1 ||
      receipt.saveSequence > savedSequence) return undefined;
  return {
    requestId: receipt.requestId,
    saveSequence: receipt.saveSequence,
    action: receipt.action,
    ...(receipt.action === 'break' && receipt.durableDrop === true ? { durableDrop: true } : {}),
    ...(receipt.action === 'toggle' ? { open: receipt.open === true } : {})
  };
}

function overlapsPlayer(player, { x, y, z }) {
  if (!player.joined || player.isDead) return false;
  const dx = Math.max(0, Math.abs(player.x - x) - 0.5);
  const dz = Math.max(0, Math.abs(player.z - z) - 0.5);
  return player.y > y - 0.5 && player.y - 1.75 < y + 0.5 && dx * dx + dz * dz < 0.25;
}

export function createDoorActions({ room, sendJson, saveRoom, readProfileForSave, ownsProfile, ownsProfileWrite,
  canEdit = () => true }) {
  const requests = room.doorRequests ??= new Map();
  const readCell = (x, y, z) => room.blockChanges.get(blockEditKey({ x, y, z }));
  const getBlockId = (x, y, z) => readCell(x, y, z)?.blockId ?? 0;
  const getDoorBase = (x, y, z) => readCell(x, y, z)?.doorBase;
  const overlaps = cell => [...room.players.values()].some(player => overlapsPlayer(player, cell));

  function result(player, requestId, data) {
    sendJson(player.socket, { type: 'door_result', requestId, ...data });
  }

  function snapshot(player) {
    const owner = player.saveSession?.profileKey;
    const serverNow = Date.now();
    return {
      name: player.name, serverNow,
      collected: room.profiles.get(owner)?.doorCollected ?? 0,
      drops: room.doorDrops.filter(drop => drop.owner === owner && drop.expiresAt > serverNow)
    };
  }

  function publishDrops(player) {
    sendJson(player.socket, { type: 'door_drops', ...snapshot(player) });
  }

  function finish(player, message, cells, open) {
    const session = player.saveSession;
    const profileKey = session?.profileKey;
    if (!ownsProfile(room, player, profileKey) || session.savedSequence >= message.saveSequence) {
      result(player, message.requestId, { ok: false, reason: 'stale' });
      return;
    }
    if (!cells?.length || !cells.every(cell => canEdit(player, cell, message.arenaRound))) {
      result(player, message.requestId, { ok: false, reason: 'blocked' });
      return;
    }
    const placing = message.action === 'place';
    const previousProfile = room.profiles.get(profileKey);
    const progress = readProfileForSave(room, profileKey, message, player.name);
    if (placing && progress.inventory.door < 1) {
      result(player, message.requestId, { ok: false, reason: 'inventory' });
      return;
    }
    const previousSequence = session.savedSequence;
    const previousReceipt = session.doorReceipt;
    const receipt = { requestId: message.requestId, saveSequence: message.saveSequence, action: message.action };
    if (message.action === 'toggle') receipt.open = open;
    const previousDrops = room.doorDrops;
    if (message.action === 'break' && player.durableDoorDrops) {
      const { x, y, z } = cells[0];
      const now = Date.now();
      receipt.durableDrop = true;
      room.doorDrops = [...readDoorDrops(previousDrops, now), {
        id: randomUUID(), owner: profileKey, x, y: y - 0.28, z, expiresAt: now + ROOM_DOOR_DROP_MS
      }];
    }
    const previousCells = cells.map(block => [blockEditKey(block), readCell(block.x, block.y, block.z)]);
    const finishGuide = placing && room.guides?.get(profileKey) === 'active';
    if (finishGuide) room.guides.set(profileKey, 'completed');
    if (placing) progress.inventory.door--;
    room.profiles.set(profileKey, progress);
    session.savedSequence = receipt.saveSequence;
    session.doorReceipt = receipt;
    for (const block of cells) room.blockChanges.set(blockEditKey(block), block);
    const savedAt = saveRoom(room);
    if (savedAt === null) {
      if (previousProfile) room.profiles.set(profileKey, previousProfile);
      else room.profiles.delete(profileKey);
      session.savedSequence = previousSequence;
      if (finishGuide) room.guides.set(profileKey, 'active');
      session.doorReceipt = previousReceipt;
      room.doorDrops = previousDrops;
      for (const [key, block] of previousCells) {
        if (block) room.blockChanges.set(key, block);
        else room.blockChanges.delete(key);
      }
      result(player, receipt.requestId, { ok: false, reason: 'save_failed' });
      return;
    }
    for (const client of room.players.values()) {
      if (client.roomDoorActions) sendJson(client.socket, { type: 'door_blocks', edits: cells });
      else for (const block of cells) sendJson(client.socket, { type: 'block_change', ...block });
    }
    if (finishGuide) sendJson(player.socket, {type:'guide_state', ok:true, status:'completed'});
    if (receipt.durableDrop) publishDrops(player);
    result(player, receipt.requestId, { ok: true, ...receipt, savedAt });
  }

  return {
    snapshot,
    pickup(player, message) {
      const session = player.saveSession;
      const owner = session?.profileKey;
      if (!player.durableDoorDrops || !ownsProfileWrite(room, player, owner, message) ||
          !player.isActive || player.isDead) return;

      const now = Date.now();
      const previousDrops = room.doorDrops;
      const drop = previousDrops.find(item => item.id === message.id && item.owner === owner && item.expiresAt > now);
      if (!drop || !isWithinDoorDropReach(player, drop) || session.savedSequence >= message.saveSequence) {
        publishDrops(player);
        return;
      }

      const previousProfile = room.profiles.get(owner);
      const previousSequence = session.savedSequence;
      const progress = readProfileForSave(room, owner, message, player.name);
      progress.inventory.door++;
      progress.doorCollected++;
      room.profiles.set(owner, progress);
      room.doorDrops = previousDrops.filter(item => item !== drop && item.expiresAt > now);
      session.savedSequence = message.saveSequence;
      if (saveRoom(room) === null) {
        if (previousProfile) room.profiles.set(owner, previousProfile);
        else room.profiles.delete(owner);
        room.doorDrops = previousDrops;
        session.savedSequence = previousSequence;
      }
      publishDrops(player);
    },
    request(player, message) {
      const { action, doorPosition: position, requestId, saveSequence, saveSession } = message;
      const session = player.saveSession;
      if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(requestId) ||
          !ACTIONS.has(action) || !validPosition(position)) return;
      if (!session || !ownsProfile(room, player, session.profileKey) || !saveSession ||
          player.saveSessionToken !== saveSession || !Number.isSafeInteger(saveSequence)) {
        result(player, requestId, { ok: false, reason: 'not_ready' });
        return;
      }
      if (session.doorReceipt?.requestId === requestId &&
          session.doorReceipt.saveSequence === saveSequence && session.doorReceipt.action === action) {
        result(player, requestId, { ok: true, ...session.doorReceipt, savedAt: room.savedAt });
        return;
      }
      if ((action === 'place' && player.arenaHotbar && !player.arenaHotbar.includes('door')) ||
          session.savedSequence >= saveSequence || player.isDead ||
          Math.hypot(player.x - position.x, player.y - position.y, player.z - position.z) > 6.5) {
        result(player, requestId, { ok: false, reason: 'blocked' });
        return;
      }
      if (action === 'place') {
        const host = room.players.get(room.hostId);
        const edits = getDoorPlacement(getBlockId, position, HEIGHT, overlaps);
        if (!host?.joined || !edits?.every(cell => canEdit(player, cell, message.arenaRound))) {
          result(player, requestId, { ok: false, reason: 'blocked' });
          return;
        }
        requests.set(player.id, { message, session, hostId: host.id, expires: Date.now() + REQUEST_LIFETIME });
        sendJson(host.socket, { type: 'door_place_check', requestId, targetId: player.id, position });
      } else {
        const cells = getDoorCells(getBlockId, getDoorBase, position, HEIGHT);
        const open = getBlockId(position.x, position.y, position.z) === 17;
        const blockId = action === 'break' ? 0 : open ? 18 : 17;
        if (blockId === 17 && cells.some(overlaps)) {
          result(player, requestId, { ok: false, reason: 'blocked' });
          return;
        }
        const axis = readCell(position.x, position.y, position.z)?.doorAxis ??
          (position.doorAxis === 'x' || position.doorAxis === 'z' ? position.doorAxis : undefined);
        const edits = cells.map(cell => ({
          ...cell, blockId, ...(blockId ? { doorBase: getDoorBase(cell.x, cell.y, cell.z) ?? cells[0].y, doorAxis: axis } : {})
        }));
        finish(player, message, edits, open);
      }
    },
    confirm(host, { targetId, requestId, ok }) {
      if (!host.joined || room.hostId !== host.id) return;
      const record = requests.get(targetId);
      const target = room.players.get(targetId);
      if (!target || !record || record.hostId !== host.id || record.message.requestId !== requestId) return;
      requests.delete(targetId);
      if (target.saveSession !== record.session) return;
      const { message } = record;
      const edits = ok === true && Date.now() <= record.expires &&
        getDoorPlacement(getBlockId, message.doorPosition, HEIGHT, overlaps);
      const axis = message.doorPosition.doorAxis;
      finish(target, message, edits && edits.map(edit => ({
        ...edit, doorBase: message.doorPosition.y, ...(axis === 'x' || axis === 'z' ? { doorAxis: axis } : {})
      })));
    },
    remove(id) {
      requests.delete(id);
    }
  };
}
