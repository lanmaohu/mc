import { naturalWonders } from './combatTerrain.js';
import { encodePersonal } from '../personalSync.js';
import { personalAction, finishTandem } from '../personalData.js';
import { combatJournal } from './combatJournal.js';
import { QuestWorld } from '../questWorld.js';

export function roomQuests({room, activeOwner, ownsProfileWrite, readProfileForSave, saveRoom, sendJson, read, now}) {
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
  game.sites=(x,z)=>naturalWonders(x,z,room.blockChanges?.wildPreserve);
  game.wasStruck=(x,y,z)=>room.blockChanges.get([x,y,z].join(','))?.struck===true;
  game.sky=()=>({phase:room.weather?.schedule?.snapshot().phase, rainbow:room.weather?.schedule?.rainbowMs>0});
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
      actors.set(key, {id:p.id, x:p.x, y:p.y, z:p.z, alive: !p.isDead, active:p.isActive,
        hidden: invisible || p.isCrouching, name: p.displayName ?? p.name });
    }
    game.updateContext(room.largeCastle?.site, actors, {arena:room.arena?.site, castle:room.castle?.site, beds:room.beds});
  }

  function publish() {
    for (const [key, p] of clients) {
      const state = game.snapshot(key);
      // The same escort is also the participant's current event. Legacy clients still need both.
      if (p.questV3 && state.escort?.joined && state.event === state.escort) delete state.event;
      // Compare logical snapshots, not first/full versus later/delta frames.
      const serialized = JSON.stringify(p.questP4 ? {...state,personal:state.personal?.version ?? -1} : state);
      if (serialized === p.lastQuest && p.questKey === key) continue;
      const wire = p.questP4 ? encodePersonal(state,p.personalVersion,p.questKey!==key) : state;
      p.personalVersion = wire.pv;
      p.questKey = key;
      p.lastQuest = serialized;
      sendJson(p.socket, {type:'quest_state', state:wire, ...(p.questP4 ? {owner:key} : {})});
    }
  }

  function applyLayout(player,key,msg,hotbar) {
    if (player.arenaInside) return 'not_ready';
    const session = player.saveSession;
    const previousProfile = room.profiles.get(key);
    if (!ownsProfileWrite(player,key,msg) || !Number.isSafeInteger(msg.saveSequence) ||
        msg.saveSequence<=session.savedSequence) return 'stale';
    const profile = previousProfile ?? readProfileForSave(key,{},player.name);
    const previous = session.savedSequence;
    session.savedSequence = msg.saveSequence;
    room.profiles.set(key,{...profile,hotbar});
    if (saveRoom()!==null) return '';
    session.savedSequence = previous;
    if (previousProfile) room.profiles.set(key,previousProfile);
    else room.profiles.delete(key);
    return 'save_failed';
  }

  function tandem(player,id,run) {
    const key = activeOwner(player);
    if (!key) return {error:'stale'};
    return finishTandem(game,key,player,id,run);
  }

  function handle(player, msg) {
    const key = activeOwner(player);
    if (!key || !player.joined || !player.questsSupported ||
        typeof msg.request !== 'string' || !/^[\w.-]{1,80}$/.test(msg.request)) return;
    refresh();
    if (player.questP4 && msg.action==='refreshPersonal') {
      player.lastQuest = player.personalVersion = undefined;
      publish();
      return;
    }
    // Reliable in-order channel. Cache the last receipts per active session.
    if (player.receiptOwner!==key) {
      player.questReceipts = new Map();
      player.receiptOwner = key;
    }
    const seen = player.questReceipts;
    if (!seen.has(msg.request)) {
      const response = msg.action==='personal'
        ? personalAction(game,key,player,msg,slots=>applyLayout(player,key,msg,slots))
        : {error:game.command(key,msg)};
      seen.set(msg.request, response);
      if (seen.size > 64) seen.delete(seen.keys().next().value);
    }
    player.lastQuest = null;
    publish();
    sendJson(player.socket, {type:'quest_ack', request:msg.request, ...seen.get(msg.request)});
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
  function minedLucky(player) {
    const key=activeOwner(player);
    if(!key) return;
    game.minedLucky(key);
    room.quests=game.data;
  }
  return {game, handle, tick, tandem, minedLucky, stage:combatJournal(room,game,activeOwner)};
}
