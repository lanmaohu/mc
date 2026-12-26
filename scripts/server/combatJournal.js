import { arenaReports } from '../arenaReport.js';
import { withRecords, withDeath } from '../questRecords.js';

// Called after the arena has staged its single reset but before the room save.
// Running totals change only on commit. Death points and the final report
// share the same durable write as HP, transfers and restored terrain.
export function combatJournal(room,game,activeOwner) {
  let totals = new Map();
  let round = room.arena?.round;
  return function stage(hits, origin, reset) {
    const patches = new Map();
    const expected = room.arena?.round - (reset ? 1 : 0);
    const current = round===expected ? totals : new Map();
    const next = new Map(current);
    const rows = [];
    for (const {target,key,source,sourceKey,points,impulse,previous} of hits) {
      if (!key) continue;
      if (target.isDead) patches.set(key,{death:withDeath(game.record(key),target).death});
      if (!room.arenaRuntime?.inArena(target)) continue;
      const both = source && room.arenaRuntime.inArena(source);
      const kind = impulse ? 'counter' : ['melee','arrow','other'].includes(origin)
        ? origin : ['burn','poison'].includes(origin) ? 'other' : 'throw';
      rows.push({from:both ? sourceKey : null,to:key,kind,before:previous?.hp,after:target.hp,
        kill:!!both && target.isDead,transfer:both ? points : 0});
    }
    if (reset) {
      for (const p of room.players.values()) {
        if (room.arenaRuntime.inArena(p) && activeOwner(p)) rows.push({to:activeOwner(p)});
      }
    }
    const deaths = hits.filter(h=>h.target.isDead);
    const reason = deaths.length>1 ? '反击双杀，场地已重置' :
      origin==='other' ? '场内阵亡，场地已重置' : '对战阵亡，场地已重置';
    for (const [key,row] of arenaReports(rows,reason)) {
      const prior = current.get(key);
      if (prior) {
        for (const k of ['dealt','taken','kills','net']) row[k] += prior[k];
        for (const k of Object.keys(row.sources)) row.sources[k] += prior.sources[k];
      }
      next.set(key,row);
    }
    if (reset) {
      for (const [key,row] of next) patches.set(key,{...patches.get(key),duel:{...row,reason}});
    }
    const before = room.quests;
    if (patches.size) room.quests = withRecords(game.data,patches);
    return {
      rollback() { room.quests = before; },
      commit() {
        round = room.arena?.round;
        totals = reset ? new Map() : next;
        if (!patches.size) return;
        game.data = room.quests;
        if (game.pending) game.pending = withRecords(game.pending,patches);
        game.revision++;
      }
    };
  };
}
