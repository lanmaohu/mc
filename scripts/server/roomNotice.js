import { ARENA_LAYOUT_VERSION, arenaInReach, arenaSignAnchor } from '../arenaRules.js';
import { appendNotice } from '../noticeRules.js';

export function createRoomNotice({ room, sendJson, saveRoom, activeOwner }) {
  function snapshot(player) {
    if (!player.arenaNoticeSupported) return undefined;
    const { revision, messages } = room.notice;
    return { revision, messages };
  }

  function post(player, { requestId, text }) {
    if (!player.arenaNoticeSupported || typeof requestId !== 'string' || requestId.length > 100) return;
    const reply = (ok, reason) => sendJson(player.socket, {
      type: 'arena_notice_result', requestId, ok, reason
    });
    const authorKey = activeOwner(player);
    if (!player.joined || !authorKey) return reply(false, 'not_ready');
    const anchor = arenaSignAnchor(room.arena?.site);
    if (room.arena?.version !== ARENA_LAYOUT_VERSION || !player.isActive || player.isDead ||
        !arenaInReach(player, anchor)) return reply(false, 'out_of_range');

    const previous = room.notice;
    const result = appendNotice(previous, { requestId, authorKey, authorName: player.displayName ?? player.name, text });
    if (!result.ok) return reply(false, result.reason);
    if (result.duplicate) return reply(true);
    room.notice = result.state;
    if (saveRoom(room) === null) {
      room.notice = previous;
      return reply(false, 'save_failed');
    }
    for (const peer of room.players.values()) {
      if (peer.joined && peer.arenaNoticeSupported) {
        sendJson(peer.socket, { type: 'arena_notice_state', notice: snapshot(peer) });
      }
    }
    reply(true);
  }

  return { snapshot, post };
}
