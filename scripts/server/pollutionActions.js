import { randomBytes, randomUUID } from 'node:crypto';
import { blockEditKey } from '../multiplayer/blockEdits.js';
import { LARGE_CASTLE_SPAWNER_ID } from '../largeCastleLayout.js';
import { MONSTER_BLOCK_ID } from '../monsterBlockItems.js';
import { ARENA_LEAF_ID } from '../arenaRules.js';
import { CARPET_BLOCK_ID } from '../carpetRules.js';
import { visibleArenaBlock } from './roomArena.js';
import { POLLUTION_BLOCK_ID, isPollutionPosition, pollutionReadCells } from '../pollutionRules.js';
import { isPollutionRequestId, newPollutionJob, settlePollutionJob } from '../pollutionState.js';

export function createRoomPollution({ room, sendJson, broadcast, saveRoom, ownsProfileWrite, readProfileForSave,
  canEdit = () => true, canSpread = () => true }) {
  const requests = room.pollutionRequests ??= new Map();
  const blockAt = position => room.blockChanges.get(blockEditKey(position));
  const inReach = (player, pos) => Math.hypot(player.x - pos.x, player.y - pos.y, player.z - pos.z) <= 5.1;
  const occupied = ({ x, y, z }) => [...room.players.values()].some(player =>
    player.joined && !player.isDead && Math.abs(player.x - x) < 0.93 && Math.abs(player.z - z) < 0.93 &&
    player.y > y - 0.5 && player.y - 1.75 < y + 0.5);

  function respond(player, message, ok) {
    sendJson(player.socket, {
      type: 'pollution_result', requestId: message.requestId, action: message.action, ok,
      ledger: room.profiles.get(player.saveSession?.profileKey)?.pollutionLedger
    });
  }

  function publish() {
    broadcast({ type: 'pollution_state', jobs: room.pollution.jobs, serverNow: Date.now() });
  }

  function commit(state, edits, updateProfile = null) {
    const previousState = room.pollution;
    const previousBlocks = edits.map(edit => [blockEditKey(edit), blockAt(edit)]);
    room.pollution = state;
    for (const edit of edits) room.blockChanges.set(blockEditKey(edit), edit);
    const rollbackProfile = updateProfile?.();
    if (saveRoom(room) === null) {
      rollbackProfile?.();
      room.pollution = previousState;
      for (const [key, block] of previousBlocks) {
        if (block) room.blockChanges.set(key, block);
        else room.blockChanges.delete(key);
      }
      return false;
    }
    for (const edit of edits) broadcast({ type: 'block_change', ...edit });
    publish();
    return true;
  }

  function finish(player, message, naturalId) {
    const session = player.saveSession;
    const owner = session?.profileKey;
    const { action, target: position } = message;
    const place = action === 'place';
    const id = blockAt(position)?.blockId ?? naturalId;
    if (!ownsProfileWrite(room, player, owner, message) || session.savedSequence >= message.saveSequence ||
        player.isDead || !player.isActive || !inReach(player, position) || !canEdit(player, position, message.arenaRound) ||
        (place ? id !== 0 || occupied(position) : id !== POLLUTION_BLOCK_ID)) {
      respond(player, message, false);
      return;
    }
    const profile = readProfileForSave(room, owner, message, player.name);
    if (place && profile.inventory.pollution < 1) {
      respond(player, message, false);
      return;
    }
    const previousProfile = room.profiles.get(owner);
    const previousSequence = session.savedSequence;
    const previousReceipt = session.pollutionReceipt;
    const jobs = room.pollution.jobs.filter(job => blockEditKey(job.position) !== blockEditKey(position));
    if (place) jobs.push(newPollutionJob(randomUUID(), position, randomBytes(4).readUInt32LE(), Date.now()));
    profile.inventory.pollution += place ? -1 : 1;
    profile.pollutionLedger[place ? 'placed' : 'mined']++;
    const ok = commit({ ...room.pollution, jobs }, [{ ...position, blockId: place ? POLLUTION_BLOCK_ID : 0 }], () => {
      room.profiles.set(owner, profile);
      session.savedSequence = message.saveSequence;
      session.pollutionReceipt = { id: message.requestId, sequence: message.saveSequence };
      return () => {
        if (previousProfile) room.profiles.set(owner, previousProfile);
        else room.profiles.delete(owner);
        session.savedSequence = previousSequence;
        session.pollutionReceipt = previousReceipt;
      };
    });
    respond(player, message, ok);
  }

  return {
    remove(id) { requests.delete(id); },
    request(player, message) {
      const { requestId, action, target: position, saveSequence } = message;
      const session = player.saveSession;
      if (!isPollutionRequestId(requestId) || !isPollutionPosition(position) ||
          !['place', 'break'].includes(action) || !Number.isSafeInteger(saveSequence)) return;
      if (!ownsProfileWrite(room, player, session?.profileKey, message)) {
        respond(player, message, false);
        return;
      }
      if (session.pollutionReceipt?.id === requestId && session.pollutionReceipt.sequence === saveSequence) {
        respond(player, message, true);
        return;
      }
      if ((action === 'place' && player.arenaHotbar && !player.arenaHotbar.includes('pollution')) ||
          !player.isActive || player.isDead || !inReach(player, position) ||
          !canEdit(player, position, message.arenaRound) || session.savedSequence >= saveSequence) {
        respond(player, message, false);
        return;
      }
      const host = room.players.get(room.hostId);
      if (action === 'break' || blockAt(position)) finish(player, message, undefined);
      else if (host?.joined) {
        requests.set(player.id, { message, session, hostId: host.id, until: Date.now() + 4000 });
        sendJson(host.socket, { type: 'pollution_place_check', targetId: player.id, requestId, position });
      } else {
        respond(player, message, false);
      }
    },
    confirm(host, { targetId, requestId, blockId }) {
      const request = requests.get(targetId);
      const player = room.players.get(targetId);
      if (host.id !== room.hostId || request?.hostId !== host.id || request.message.requestId !== requestId ||
          !player?.joined || player.saveSession !== request.session) return;
      requests.delete(targetId);
      if (Date.now() > request.until) {
        respond(player, request.message, false);
        return;
      }
      finish(player, request.message, blockId === 0 ? 0 : undefined);
    },
    step(host, { id, round, cells }) {
      if (!host.joined || host.id !== room.hostId) return;
      const job = room.pollution.jobs.find(job => job.id === id && job.round === round);
      const now = Date.now();
      if (!job || now < job.dueAt) return;
      const expected = pollutionReadCells(job);
      if (!Array.isArray(cells) || cells.length !== expected.length) return;
      const view = new Map();
      for (let index = 0; index < cells.length; index++) {
        const position = expected[index];
        const id = cells[index];
        if (!Number.isSafeInteger(id) || id < 0 || (id > POLLUTION_BLOCK_ID &&
            ![MONSTER_BLOCK_ID, LARGE_CASTLE_SPAWNER_ID, CARPET_BLOCK_ID, ARENA_LEAF_ID].includes(id))) return;
        const edited = blockAt(position);
        if (edited && visibleArenaBlock(edited, host.arenaSupported, host.carpetSupported).blockId !== id) return;
        // Zero excludes fixed terrain and the opposite side of the arena boundary
        // from both spreading and selecting a template for a new pollution job.
        view.set(blockEditKey(position), canSpread(position, job.position) ? edited?.blockId ?? id : 0);
      }
      const chest = room.castle?.chest;
      const result = settlePollutionJob(room.pollution, job, (x, y, z) =>
        chest?.x === x && chest.y === y && chest.z === z ? 5 : view.get(blockEditKey({ x, y, z })), now);
      commit(result.state, result.edits);
    }
  };
}
