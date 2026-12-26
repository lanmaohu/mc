import { combatJournal } from './combatJournal.js';
import { QuestWorld } from '../questWorld.js';

export function roomQuests({room, activeOwner, saveRoom, sendJson, read, now}) {
  const game = new QuestWorld({
    data: room.quests, clock: room.dayNight, read, now,
    persist(next) {
      const before = room.quests;
      room.quests = next;
      if (saveRoom() !== null) return true;
      room.quests = before;
      return false;
    }
  });
  const clients = new Map();

  function refresh() {
    clients.clear();
    const actors = new Map();
    for (const p of room.players.values()) {
      if (!p.joined || !p.questsSupported) continue;
      const key = activeOwner(p);
      if (!key) continue;
      clients.set(key, p);
      const invisible = room.profiles.get(key)?.potionEffects?.invisibilityPotion > Date.now();
      actors.set(key, {x:p.x, y:p.y, z:p.z, alive: !p.isDead, active:p.isActive,
        hidden: invisible || p.isCrouching, name: p.displayName ?? p.name });
    }
    game.updateContext(room.largeCastle?.site, actors, {arena:room.arena?.site, castle:room.castle?.site, beds:room.beds});
  }

  function publish() {
    for (const [key, p] of clients) {
      const state = game.snapshot(key);
      // The same escort is also the participant's current event. Legacy clients still need both.
      if (p.questV3 && state.escort?.joined && state.event === state.escort) delete state.event;
      const serialized = JSON.stringify(state);
      if (serialized === p.lastQuest && p.questKey === key) continue;
      p.questKey = key;
      p.lastQuest = serialized;
      sendJson(p.socket, {type:'quest_state', state});
    }
  }

  function handle(player, msg) {
    const key = activeOwner(player);
    if (!key || !player.joined || !player.questsSupported ||
        typeof msg.request !== 'string' || !/^[\w.-]{1,80}$/.test(msg.request)) return;
    refresh();
    // Reliable in-order channel. Cache the last receipts per active session.
    const seen = player.questReceipts ??= new Map();
    if (!seen.has(msg.request)) {
      const error = game.command(key, msg);
      seen.set(msg.request, error);
      if (seen.size > 64) seen.delete(seen.keys().next().value);
    }
    player.lastQuest = null;
    publish();
    sendJson(player.socket, {type:'quest_ack', request:msg.request, error:seen.get(msg.request)});
  }

  let idleAt = 0;
  function tick(skip) {
    if (game.now()<idleAt && !game.run && !game.escort.run && !game.members.size && !game.pending && !skip &&
        ![...room.players.values()].some(p => p.questsSupported && p.joined && activeOwner(p) && (!p.lastQuest || p.questKey !== activeOwner(p)))) {
      game.clock = {...room.dayNight};
      game.last = game.now();
      return;
    }
    idleAt = game.now()+350;
    refresh();
    game.tick(room.dayNight, skip);
    publish();
  }
  return {game, handle, tick, stage:combatJournal(room,game,activeOwner)};
}
