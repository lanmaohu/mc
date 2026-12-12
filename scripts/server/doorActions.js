import { getDoorCells, getDoorPlacement, isDoorBlock } from '../doorRules.js';
import { blockEditKey } from '../multiplayer/blockEdits.js';

const HEIGHT = 32;
const REQUEST_LIFETIME = 4000;
const ACTIONS = new Set(['place', 'toggle', 'break']);

function validPosition(position) {
  return position && [position.x, position.y, position.z].every(Number.isSafeInteger) &&
    position.y >= 1 && position.y < HEIGHT;
}

export function readDoorBase(block, meta) {
  const base = meta?.doorBase;
  return isDoorBlock(block.blockId) && Number.isSafeInteger(base) && base >= 1 && base < HEIGHT &&
    (block.y === base || block.y === base + 1) ? base : undefined;
}

export function readDoorReceipt(receipt, savedSequence) {
  if (!receipt || typeof receipt.requestId !== 'string' || !ACTIONS.has(receipt.action) ||
      !Number.isSafeInteger(receipt.saveSequence) || receipt.saveSequence < 1 ||
      receipt.saveSequence > savedSequence) return undefined;
  return {
    requestId: receipt.requestId,
    saveSequence: receipt.saveSequence,
    action: receipt.action,
    ...(receipt.action === 'toggle' ? { open: receipt.open === true } : {})
  };
}

function overlapsPlayer(player, { x, y, z }) {
  if (!player.joined || player.isDead) return false;
  const dx = Math.max(0, Math.abs(player.x - x) - 0.5);
  const dz = Math.max(0, Math.abs(player.z - z) - 0.5);
  return player.y > y - 0.5 && player.y - 1.75 < y + 0.5 && dx * dx + dz * dz < 0.25;
}

export function createDoorActions({ room, sendJson, saveRoom, readProfileForSave, ownsProfile }) {
  const requests = room.doorRequests ??= new Map();
  const readCell = (x, y, z) => room.blockChanges.get(blockEditKey({ x, y, z }));
  const getBlockId = (x, y, z) => readCell(x, y, z)?.blockId ?? 0;
  const getDoorBase = (x, y, z) => readCell(x, y, z)?.doorBase;
  const overlaps = cell => [...room.players.values()].some(player => overlapsPlayer(player, cell));

  function result(player, requestId, data) {
    sendJson(player.socket, { type: 'door_result', requestId, ...data });
  }

  function finish(player, message, cells, open) {
    const session = player.saveSession;
    const profileKey = session?.profileKey;
    if (!ownsProfile(room, player, profileKey) || session.savedSequence >= message.saveSequence) {
      result(player, message.requestId, { ok: false, reason: 'stale' });
      return;
    }
    if (!cells?.length) {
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
    const previousCells = cells.map(block => [blockEditKey(block), readCell(block.x, block.y, block.z)]);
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
      session.doorReceipt = previousReceipt;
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
    result(player, receipt.requestId, { ok: true, ...receipt, savedAt });
  }

  return {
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
      if (session.savedSequence >= saveSequence || player.isDead ||
          Math.hypot(player.x - position.x, player.y - position.y, player.z - position.z) > 6.5) {
        result(player, requestId, { ok: false, reason: 'blocked' });
        return;
      }
      if (action === 'place') {
        const host = room.players.get(room.hostId);
        if (!host?.joined || !getDoorPlacement(getBlockId, position, HEIGHT, overlaps)) {
          result(player, requestId, { ok: false, reason: 'blocked' });
          return;
        }
        requests.set(player.id, { message, session, hostId: host.id, expires: Date.now() + REQUEST_LIFETIME });
        sendJson(host.socket, { type: 'door_place_check', requestId, targetId: player.id, position });
      } else {
        const cells = getDoorCells(getBlockId, getDoorBase, position, HEIGHT);
        const open = getBlockId(position.x, position.y, position.z) === 17;
        const blockId = action === 'break' ? 0 : open ? 18 : 17;
        const edits = cells.map(cell => ({
          ...cell, blockId, ...(blockId ? { doorBase: getDoorBase(cell.x, cell.y, cell.z) ?? cells[0].y } : {})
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
      finish(target, message, edits && edits.map(edit => ({ ...edit, doorBase: message.doorPosition.y })));
    },
    remove(id) {
      requests.delete(id);
    }
  };
}
