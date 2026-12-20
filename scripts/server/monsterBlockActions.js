import { blockEditKey } from '../multiplayer/blockEdits.js';
import { LARGE_CASTLE_SPAWNER_ID } from '../largeCastleLayout.js';
import { MONSTER_BLOCK_ID } from '../monsterBlockItems.js';
import { isMonsterBlockPosition, isMonsterBlockRequestId } from '../monsterBlockTransactions.js';

export function visibleMonsterBlock(block, supported) {
  return !supported && block.blockId === MONSTER_BLOCK_ID ? { ...block, blockId: 3 } : block;
}

export function createMonsterBlockActions({ room, ownsProfileWrite, readProfileForSave, saveRoom, sendJson,
  canEdit = () => true }) {
  const requests = room.monsterBlockRequests ??= new Map();
  const blockAt = position => room.blockChanges.get(blockEditKey(position));

  function eligible(player, message) {
    return player.monsterBlocksSupported && player.usesSaveSessions && player.isActive && !player.isDead &&
      ownsProfileWrite(room, player, player.saveSession?.profileKey, message) &&
      Math.hypot(player.x - message.target.x, player.y - message.target.y, player.z - message.target.z) <= 4.25 &&
      canEdit(player, message.target, message.arenaRound);
  }

  function respond(player, message, ok) {
    sendJson(player.socket, {
      type: 'monster_block_result', requestId: message.requestId, ok,
      ledger: room.profiles.get(player.saveSession?.profileKey)?.monsterBlockLedger
    });
  }

  function finish(player, message, naturalId) {
    const { action, target, requestId, saveSequence } = message;
    const session = player.saveSession;
    const place = action === 'place';
    const key = blockEditKey(target);
    const previousBlock = blockAt(target);
    const currentId = previousBlock?.blockId ?? naturalId;
    const correctTool = place ? player.slot >= 1 && player.slot <= 8 && player.heldItemKey === 'monsterBlock'
      : player.slot === 0;
    if (!eligible(player, message) || !correctTool || session.savedSequence >= saveSequence ||
        (place ? currentId !== 0 : currentId !== MONSTER_BLOCK_ID && currentId !== LARGE_CASTLE_SPAWNER_ID)) {
      respond(player, message, false);
      return;
    }
    if (place && [...room.players.values()].some(other => other.joined && !other.isDead &&
        Math.abs(other.x - target.x) < 0.99 && Math.abs(other.z - target.z) < 0.99 &&
        other.y > target.y - 0.5 && other.y - 1.75 < target.y + 0.5)) {
      respond(player, message, false);
      return;
    }

    const owner = session.profileKey;
    const previousProfile = room.profiles.get(owner);
    const progress = readProfileForSave(room, owner, message, player.name);
    if (place && progress.inventory.monsterBlock < 1) {
      respond(player, message, false);
      return;
    }
    progress.inventory.monsterBlock += place ? -1 : 1;
    progress.monsterBlockLedger[place ? 'placed' : 'mined']++;
    const previousSequence = session.savedSequence;
    const previousReceipt = session.monsterBlockReceipt;
    const edit = { ...target, blockId: place ? MONSTER_BLOCK_ID : 0 };
    session.savedSequence = saveSequence;
    session.monsterBlockReceipt = { id: requestId, sequence: saveSequence };
    room.profiles.set(owner, progress);
    room.blockChanges.set(key, edit);

    if (saveRoom(room) === null) {
      session.savedSequence = previousSequence;
      session.monsterBlockReceipt = previousReceipt;
      if (previousProfile) room.profiles.set(owner, previousProfile);
      else room.profiles.delete(owner);
      if (previousBlock) room.blockChanges.set(key, previousBlock);
      else room.blockChanges.delete(key);
      respond(player, message, false);
      return;
    }
    for (const member of room.players.values()) {
      if (member.joined) sendJson(member.socket, { type: 'block_change', ...visibleMonsterBlock(edit, member.monsterBlocksSupported) });
    }
    respond(player, message, true);
  }

  return {
    remove(id) { requests.delete(id); },
    request(player, message) {
      const { action, target, requestId, saveSequence } = message;
      if (!(action === 'break' || action === 'place') || !isMonsterBlockPosition(target) ||
          !isMonsterBlockRequestId(requestId) || !Number.isSafeInteger(saveSequence)) return;

      const session = player.saveSession;
      if (ownsProfileWrite(room, player, session?.profileKey, message) &&
          session.monsterBlockReceipt?.id === requestId &&
          session.monsterBlockReceipt.sequence === saveSequence) {
        respond(player, message, true);
        return;
      }
      if (!eligible(player, message) || session.savedSequence >= saveSequence) {
        respond(player, message, false);
        return;
      }
      if (blockAt(target)) {
        requests.delete(player.id);
        finish(player, message);
        return;
      }

      if (action === 'break') {
        respond(player, message, false);
        return;
      }
      const host = room.players.get(room.hostId);
      if (!host?.joined || !host.monsterBlocksSupported) {
        respond(player, message, false);
        return;
      }
      requests.set(player.id, { message, session, hostId: host.id, expires: Date.now() + 4000 });
      sendJson(host.socket, { type: 'monster_block_check', targetId: player.id, requestId, position: target });
    },
    confirm(host, { targetId, requestId, blockId }) {
      const request = requests.get(targetId);
      const player = room.players.get(targetId);
      if (host.id !== room.hostId || request?.hostId !== host.id || request.message.requestId !== requestId ||
          !player?.joined || player.saveSession !== request.session) return;
      requests.delete(targetId);
      if (Date.now() > request.expires) {
        respond(player, request.message, false);
        return;
      }
      finish(player, request.message, Number.isSafeInteger(blockId) ? blockId : undefined);
    }
  };
}
