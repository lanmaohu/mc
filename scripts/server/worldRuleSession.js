import { createWorldRuleRoom } from './worldRuleRoom.js';
import { createWorldRewardPickup } from './worldRewardPickup.js';
import { WorldRules } from '../worldWorkshop/runtime.js';
import { createDrops } from '../worldWorkshop/drops.js';
import { blockEvent, killEvent } from '../worldWorkshop/events.js';

export function createRuleLimits() {
  const cache = new Map();
  // Empty named rooms are unloaded immediately. Preserve only transient limits
  // for a little longer than the longest cooldown, never a live proposal/run.
  return {
    forRoom(key) {
      const entry = cache.get(key) ?? {owners:new Map(), nextProposal:new Map(), encounters:{}};
      cache.set(key,entry);
      entry.until = Infinity;
      return entry;
    },
    release(key) {
      const entry = cache.get(key);
      if (entry) entry.until = Date.now()+65000;
    },
    prune() {
      const now = Date.now();
      for (const [key,entry] of cache) if (entry.until <= now) cache.delete(key);
    }
  };
}

export function createWorldRuleSession(context, {canStay, limits, now = Date.now, random = Math.random}) {
  const { room, sendJson, activeOwner } = context;
  const sessions = new Map();
  const saveReward = createWorldRewardPickup(context);
  const canUse = p => canStay(p) && !p.isDead && !p.pvpDead && p.hp > 0;
  const playing = p => canUse(p) && p.isActive && !p.workshopPaused &&
    !room.beds.beds.some(b=>b.sleeper?.actor===activeOwner(p));
  const sample = p => ({night:room.dayNight.timeOfDay >= .60, health:p.hp, maxHealth:p.maxHp});
  const send = (p,data) => sendJson(p.socket,{type:'world_workshop',...data});

  function publish(p, session) {
    const state = session.rules.state();
    const drops = session.drops.list();
    const encounters = room.encounters.state();
    const signature = JSON.stringify([state,drops,encounters]);
    if (session.last === signature) return;
    session.last = signature;
    send(p,{action:'runtime', runId:session.runId, state, drops, encounters});
  }

  function apply(p, {runId,cards}) {
    const key = activeOwner(p);
    const budget = limits.owners.get(key) ?? {};
    limits.owners.set(key,budget);
    const drops = createDrops({limits:budget,runId,now,random});
    const rules = new WorldRules({
      mode:room.worldMode, now, limits:budget,
      apply(effect,event) {
        if (effect.kind === 'heal') {
          const hp = p.hp;
          return {ok:room.combatRuntime.healPlayer(p,effect.amount), amount:p.hp-hp};
        }
        if (effect.kind === 'drop') return drops.roll(effect,event);
        return room.encounters.apply(effect,{player:p,runId,event});
      }
    });
    if (!rules.start(cards,sample(p))) return false;
    room.encounters.beginPowers?.(runId,cards);
    sessions.set(p,{runId,rules,drops,at:now(),drinks:new Set()});
    return true;
  }

  function cleanup(p,runId) {
    sessions.delete(p);
    room.encounters.stop(runId);
  }

  const votes = createWorldRuleRoom(room,{sendJson,now,canUse,canStay,apply,cleanup,nextProposal:limits.nextProposal});

  function tick() {
    votes.tick();
    const time = now();
    for (const [p,s] of sessions) {
      if (playing(p)) s.rules.tick((time-s.at)/1000,sample(p));
      else s.rules.sync(sample(p));
      s.at = time;
      publish(p,s);
    }
  }

  function event(p,runId,event) {
    const s = sessions.get(p);
    if (!event || !s || s.runId !== runId) return;
    const paused = !playing(p);
    // A valid placement can finish saving after the player opens a menu.
    // Only its temporary block belongs to the world. Personal counters must stay paused.
    if (paused && (event.kind !== 'build' || !canUse(p))) return;
    s.rules.event(event,sample(p),{paused});
    publish(p,s);
  }

  function request(p,msg) {
    if (msg.action === 'drink') {
      // The client only nominates a slot. The owner, cooldown, effects and
      // any follow-up rules come from the active, approved room snapshot.
      votes.tick();
      const session = sessions.get(p);
      if (!session || session.runId !== msg.runId || !playing(p) ||
          typeof msg.requestId !== 'string' || !/^[\w.:-]{1,128}$/.test(msg.requestId) ||
          !Number.isSafeInteger(msg.index) || votes.current(p)?.cards[msg.index]?.effect.kind !== 'potion' ||
          session.drinks.has(msg.requestId)) return;
      // A retry of a rejected command must not drink later as history fills up.
      if (session.drinks.size >= 128) session.drinks.delete(session.drinks.values().next().value);
      session.drinks.add(msg.requestId);
      session.rules.drink(msg.index,sample(p));
      publish(p,session);
      return;
    }
    if (msg.action !== 'pickup') return votes.request(p,msg);
    const s = sessions.get(p);
    if (!p.joined || typeof msg.dropId !== 'string' ||
        typeof msg.requestId !== 'string' || !/^[\w.:-]{1,128}$/.test(msg.requestId)) return;
    let result = s && playing(p) && s.runId === msg.runId
      ? s.drops.pickup(msg.dropId,p,drop => saveReward(p,msg,drop))
      : {ok:false,reason:'unavailable'};
    if (result.reason === 'unavailable') result = saveReward(p,msg);
    send(p,{action:'pickup',requestId:msg.requestId,dropId:msg.dropId,...result});
    if (s) publish(p,s);
  }

  return {
    ...votes, tick, request, playing, invalidate: votes.tick,
    // A lower historical health value is not a fresh hit.
    syncHealth(p) { sessions.get(p)?.rules.sync(sample(p)); },
    block(p,runId,change) { event(p,runId,blockEvent(change)); },
    kill(p,mob,runId = sessions.get(p)?.runId) {
      if (p && mob) event(p,runId,killEvent({...mob,target:mob.typeKey,source:mob.workshopSource}));
    }
  };
}
