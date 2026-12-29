import { resetClock } from './worldClock.js';
import { randomUUID } from 'node:crypto';
import { isBedBlock } from '../bedBlocks.js';
import { needsSleepConfirmation, sameSleepContext } from '../questPrompts.js';
import { bedSleepDecision, claimBed, sleepDawnDue } from '../bedRules.js';
import {
  BED_ACTION_REACH, BED_ID, bedEdits, bedKey, bedParts, bedTerrain, canMobUseBed, findBed,
  isBedSolid, readBedState, removeBed, selectBed, validBedPosition
} from '../bedState.js';

const actions = new Set(['place', 'claim', 'sleep', 'break']);
const night = room => room.dayNight.timeOfDay >= 0.6;
const useDistance = (actor, cell) => Math.hypot(actor.x - cell.x, actor.y - cell.y, actor.z - cell.z);
const publicState = ({ beds, claims }) => ({ beds, claims });

function sampleCells(bed) {
  return bedParts(bed).flatMap(cell => [-1, 0, 1].map(dy => ({ ...cell, y: cell.y + dy })));
}

function aimsAtBed(player, bed, getBlock) {
  if (!Number.isFinite(player.yaw) || !Number.isFinite(player.pitch)) return false;
  const dx = Math.sin(player.yaw) * Math.cos(player.pitch);
  const dy = Math.sin(player.pitch);
  const dz = Math.cos(player.yaw) * Math.cos(player.pitch);
  const targets = bedParts(bed);
  for (let distance = 0.08; distance <= BED_ACTION_REACH; distance += 0.08) {
    const x = player.x + dx * distance, y = player.y + dy * distance, z = player.z + dz * distance;
    const bx = Math.floor(x + 0.5), by = Math.floor(y + 0.5), bz = Math.floor(z + 0.5);
    if (targets.some(cell => cell.x === bx && cell.y === by && cell.z === bz)) {
      if (y <= by - 0.035) return true;
    } else if (isBedSolid(getBlock(bx, by, bz))) return false;
  }
  return false;
}

export function createBedActions({ room, sendJson, broadcast, saveRoom, ownsProfileWrite, readProfileForSave,
  isProtected = () => false, canEdit = () => true }) {
  const checks = new Map();
  const responses = new Map();
  let pendingDawn = null;
  const confirmations = new WeakMap();
  function editable(player,bed,round) {
    const parts=bedParts(bed);
    // Breaking an outside support must never shatter the protected half of a bed.
    return parts.every(cell=>isProtected(cell)===isProtected(parts[0]) && canEdit(player,cell,round));
  }

  const apply = (state, edits = [], profileWrite = null, clock = null) => {
    const previous = room.beds;
    const previousClock = room.dayNight;
    const blocks = edits.map(block => [bedKey(block), room.blockChanges.get(bedKey(block))]);
    const previousProfile = profileWrite && room.profiles.get(profileWrite.owner);
    const previousSequence = profileWrite?.session.savedSequence;
    const previousReceipt = profileWrite?.session.bedReceipt;
    room.beds = state;
    if (clock) room.dayNight = clock;
    for (const block of edits) room.blockChanges.set(bedKey(block), block);
    if (profileWrite) {
      const { owner, session, sequence, profile } = profileWrite;
      room.profiles.set(owner, profile);
      session.savedSequence = sequence;
      session.bedReceipt = profileWrite.receipt;
    }
    if (saveRoom(room) === null) {
      room.beds = previous;
      room.dayNight = previousClock;
      for (const [key, block] of blocks) {
        if (block) room.blockChanges.set(key, block);
        else room.blockChanges.delete(key);
      }
      if (profileWrite) {
        if (previousProfile) room.profiles.set(profileWrite.owner, previousProfile);
        else room.profiles.delete(profileWrite.owner);
        profileWrite.session.savedSequence = previousSequence;
        profileWrite.session.bedReceipt = previousReceipt;
      }
      return false;
    }
    broadcast({ type: 'bed_state', state: publicState(state), edits, now: Date.now() });
    return true;
  };

  const reply = (player, msg, reason = null, count = null, remember = false) => {
    const data = { type: 'bed_result', id: msg.id, action: msg.action, ok: !reason, reason, count };
    if (remember) responses.set(player.id, data);
    sendJson(player.socket, data);
  };

  const canAct = (player, msg) => {
    const session = player.saveSession;
    return session && player.isActive && !player.isDead && ownsProfileWrite(room, player, session.profileKey, msg) &&
      Number.isSafeInteger(msg.saveSequence) && msg.saveSequence > session.savedSequence;
  };

  function settle(player, message, expected, values, pose) {
    if (!canAct(player, message)) return reply(player, message, 'stale');
    const state = readBedState(room.beds);
    const { action, target } = message;
    const { saveSession: session } = player;
    const owner = session.profileKey;
    const placing = action === 'place';
    const bed = placing ? expected : findBed(state, target);
    if (!bed || (!placing && bed.id !== expected.id)) return reply(player, message, 'missing');
    if (!editable(player, bed, message.arenaRound)) {
      return reply(player, message, 'blocked');
    }
    const samples = new Map(sampleCells(bed).map((cell, index) => [bedKey(cell), values[index]]));
    const blockAt = (x, y, z) => {
      const key = bedKey({ x, y, z });
      return room.blockChanges.get(key)?.blockId ?? samples.get(key);
    };
    const terrain = bedTerrain(bed, blockAt);
    if (!placing && !bedEdits(bed, true).every(cell => blockAt(cell.x, cell.y, cell.z) === cell.blockId)) {
      return reply(player, message, 'missing');
    }

    if (action === 'claim') {
      if (pose.slot !== 9 || pose.swingSeq <= (player.lastBedSwing ?? -1) ||
          !aimsAtBed(pose, bed, blockAt)) return reply(player, message, 'blocked');
      player.lastBedSwing = pose.swingSeq;
      if (claimBed(bed.owner, owner) !== owner) return reply(player, message, 'claimed');
      selectBed(state, bed, owner);
      return reply(player, message, apply(state) ? null : 'save_failed', null, true);
    }

    if (action === 'sleep') {
      if (!aimsAtBed(pose, bed, blockAt)) return reply(player, message, 'blocked');
      if (!night(room)) return reply(player, message, 'day');
      if (bed.sleeper || state.beds.some(entry => entry.sleeper?.actor === owner)) {
        return reply(player, message, 'occupied');
      }
      if (bed.owner !== owner) return reply(player, message, bed.owner ? 'claimed' : 'unclaimed');
      if (!terrain.supported) return reply(player, message, 'blocked');
      const outcome = bedSleepDecision({ night: true, available: true, ...terrain });
      const run = room.questRuntime?.game.run;
      const context = {owner, session: player.id, bedId: bed.id, round: run?.id,
        day: room.dayNight.dayCount, outcome};
      const now = Date.now();
      if (message.confirmSleep !== undefined) {
        const ticket = confirmations.get(player);
        confirmations.delete(player);
        if (!ticket || ticket.profile !== session || ticket.token !== message.confirmSleep ||
            !sameSleepContext(ticket, context, now)) return reply(player, message, 'sleep_expired');
      } else if (needsSleepConfirmation(outcome, !!run)) {
        if (!player.questV3) return reply(player, message, 'sleep_update');
        const token = randomUUID();
        confirmations.set(player, {...context, issuedAt:now, token, profile:session});
        const data = {type:'bed_result', id:message.id, action, ok:false, reason:'confirm_sleep',
          token, expiresAt:now + 10000, trapped:outcome === 'trapped', round:run.id};
        responses.set(player.id, data);
        return sendJson(player.socket, data);
      }
      if (outcome === 'explode') {
        const ok = shatter(state, bed, true);
        return reply(player, message, ok ? null : 'save_failed', null, true);
      }
      const startedAt = Date.now();
      bed.sleeper = { kind: 'player', actor: owner, trapped: outcome === 'trapped', startedAt, day: room.dayNight.dayCount };
      const ok = apply(state);
      if (ok && pendingDawn?.day !== room.dayNight.dayCount) {
        pendingDawn = { day: room.dayNight.dayCount, startedAt };
      }
      return reply(player, message, ok ? null : 'save_failed', null, true);
    }

    const profile = readProfileForSave(room, owner, message, player.name);
    const parts = bedParts(bed);
    if (placing) {
      const occupied = parts.some(cell => [...room.players.values()].some(actor => actor.joined && !actor.isDead &&
        Math.abs(actor.x - cell.x) < 0.95 && Math.abs(actor.z - cell.z) < 0.95 &&
        actor.y > cell.y - 0.5 && actor.y - 1.75 < cell.y - 0.07));
      if (!terrain.supported || occupied || profile.inventory.bed < 1 ||
          parts.some(cell => blockAt(cell.x, cell.y, cell.z) !== 0)) {
        return reply(player, message, 'blocked');
      }
      state.beds.push(bed);
    } else {
      if (pose.slot !== 0 || !aimsAtBed(pose, bed, blockAt)) return reply(player, message, 'blocked');
      removeBed(state, bed);
    }
    profile.inventory.bed += placing ? -1 : 1;
    const success = apply(state, bedEdits(bed, placing), { owner, session, sequence: message.saveSequence, profile,
      receipt: { id: message.id, action, sequence: message.saveSequence, count: profile.inventory.bed } });
    reply(player, message, success ? null : 'save_failed', success ? profile.inventory.bed : null, success);
  }

  function shatter(state, bed, explode = false) {
    removeBed(state, bed);
    const edits = bedEdits(bed, false).filter(cell =>
      isBedBlock(room.blockChanges.get(bedKey(cell))?.blockId));
    const ok = apply(state, edits);
    if (ok && explode) {
      const parts = bedParts(bed);
      broadcast({ type: 'bed_explosion', center: {
        x: (parts[0].x + parts[1].x) / 2, y: bed.y, z: (parts[0].z + parts[1].z) / 2
      } });
    }
    return ok;
  }

  function scheduleCheck(player, message, bed, extras = {}) {
    const host = room.players.get(room.hostId);
    if (!host?.joined) return false;
    const token = randomUUID();
    checks.set(player.id, { token, hostId: host.id, bed, message, expires: Date.now() + 2600, ...extras });
    sendJson(host.socket, { type: 'bed_check', token, playerId: player.id, cells: sampleCells(bed) });
    return true;
  }

  function commitMob(record, values, now) {
    const state = readBedState(room.beds);
    const bed = state.beds.find(entry => entry.id === record.bed.id);
    const { mob } = record;
    if (!bed || bedParts(bed).some(isProtected) || bed.owner || bed.sleeper || !night(room) || state.beds.some(entry => entry.sleeper?.actor === mob.id)) return;
    const samples = new Map(sampleCells(bed).map((cell, index) => [bedKey(cell), values[index]]));
    const terrain = bedTerrain(bed, (x, y, z) =>
      room.blockChanges.get(bedKey({ x, y, z }))?.blockId ?? samples.get(bedKey({ x, y, z })));
    if (!terrain.supported) return;
    const outcome = bedSleepDecision({ night: true, available: true, ...terrain });
    if (outcome === 'explode') return shatter(state, bed, true);
    bed.sleeper = { kind: 'mob', actor: mob.id, trapped: outcome === 'trapped', startedAt: now, day: room.dayNight.dayCount };
    bed.sleeper.mobType = mob.typeKey;
    bed.sleeper.hp = mob.hp;
    apply(state);
  }

  return {
    snapshot: () => publicState(room.beds),
    request(player, message) {
      if (message.action === 'cancel_sleep') {
        if (confirmations.get(player)?.token === message.confirmSleep) confirmations.delete(player);
        return;
      }
      if (!BED_ID.test(message.id ?? '') || !actions.has(message.action) || !validBedPosition(message.target)) return;
      const receipt = player.saveSession?.bedReceipt;
      if (receipt?.id === message.id && receipt.sequence === message.saveSequence && receipt.action === message.action &&
          ownsProfileWrite(room, player, player.saveSession.profileKey, message)) {
        return reply(player, message, null, receipt.count, true);
      }
      const previous = responses.get(player.id);
      if (previous?.id === message.id) return sendJson(player.socket, previous);
      if (checks.get(player.id)?.message?.id === message.id) return;
      if ((message.action === 'place' && player.arenaHotbar && !player.arenaHotbar.includes('bed')) ||
          !canAct(player, message) || useDistance(player, message.target) > BED_ACTION_REACH + 0.8) {
        return reply(player, message, 'blocked');
      }
      const placing = message.action === 'place';
      const bed = placing
        ? { id: randomUUID(), ...message.target, direction: message.direction, owner: null }
        : findBed(room.beds, message.target);
      if (!bed || (!placing && bed.id !== message.bedId) || bedParts(bed).length !== 2 ||
          bedParts(bed).some(cell => !validBedPosition(cell))) {
        return reply(player, message, 'missing');
      }
      if (!editable(player, bed, message.arenaRound)) {
        return reply(player, message, 'blocked');
      }
      const pose = { x: player.x, y: player.y, z: player.z, yaw: player.yaw, pitch: player.pitch,
        swingSeq: player.swingSeq ?? 0, slot: player.slot };
      if (!scheduleCheck(player, message, bed, { pose })) reply(player, message, 'blocked');
    },
    confirm(player, message) {
      const record = checks.get(message.playerId);
      if (player.id !== room.hostId || !record || record.hostId !== player.id || record.token !== message.token) return;
      checks.delete(message.playerId);
      if (Date.now() > record.expires || !Array.isArray(message.values) || message.values.length !== 6 ||
          !message.values.every(id => Number.isInteger(id) && id >= 0 && id <= 65535)) return;
      if (record.mob) return commitMob(record, message.values, Date.now());
      const target = room.players.get(message.playerId);
      if (target) settle(target, record.message, record.bed, message.values, record.pose);
    },
    mobAction(player, message) {
      if (!player.joined || player.id !== room.hostId) return;
      const state = readBedState(room.beds);
      const bed = state.beds.find(entry => entry.id === message.bedId);
      if (!bed) return;
      const mob = message.mob;
      if (message.action === 'wake' && bed.sleeper?.kind === 'mob' && bed.sleeper.actor === mob?.id &&
          (!bed.sleeper.trapped || message.dead === true)) {
        delete bed.sleeper;
        return apply(state);
      }
      if (message.action !== 'sleep' || bedParts(bed).some(isProtected) || bed.owner || bed.sleeper || !night(room) || checks.has(player.id) ||
          !mob || typeof mob.id !== 'string' || !BED_ID.test(mob.id) || !canMobUseBed(mob.typeKey) ||
          !Number.isFinite(mob.hp) || mob.hp <= 0 || !bedParts(bed).some(cell => useDistance(mob, cell) < 1.9)) return;
      scheduleCheck(player, null, bed, { mob });
    },
    edit(cell) {
      const state = readBedState(room.beds);
      const bed = findBed(state, cell) ?? findBed(state, { ...cell, y: cell.y + 1 });
      if (bed && ((bed.y === cell.y && !isBedBlock(cell.blockId)) ||
          (bed.y === cell.y + 1 && !isBedSolid(cell.blockId)))) return shatter(state, bed);
      const above = findBed(state, { ...cell, y: cell.y - 1 });
      if (above?.sleeper && !above.sleeper.trapped && isBedSolid(cell.blockId)) {
        above.sleeper.trapped = true;
        apply(state);
      }
    },
    playerDeath(player) {
      if (!player.joined || !player.isDead || !player.saveSession) return;
      const state = readBedState(room.beds);
      const own = state.beds.find(bed => bed.sleeper?.kind === 'player' &&
        bed.sleeper.actor === player.saveSession.profileKey);
      if (own) {
        delete own.sleeper;
        apply(state);
      }
    },
    remove(player) {
      checks.delete(player.id);
      responses.delete(player.id);
      for (const [id, check] of checks) if (check.hostId === player.id) checks.delete(id);
    },
    tick(now) {
      for (const [id, record] of checks) {
        if (now <= record.expires) continue;
        checks.delete(id);
        const player = room.players.get(id);
        if (player && record.message) reply(player, record.message, 'blocked');
      }
      if (!room.beds.beds.some(bed => bed.sleeper)) {
        pendingDawn = null;
        return;
      }
      const state = readBedState(room.beds);
      const actors = new Map([...room.players.values()].filter(p => p.joined && p.saveSession)
        .map(p => [p.saveSession.profileKey, p]));
      let changed = false;
      let eligible = false;
      const inNight = night(room);
      for (const bed of state.beds) {
        const sleeper = bed.sleeper;
        if (!sleeper) continue;
        const actor = sleeper.kind === 'player' && actors.get(sleeper.actor);
        if (actor?.isDead || (!sleeper.trapped && (!inNight || (sleeper.kind === 'player' && !actor)))) {
          delete bed.sleeper;
          changed = true;
        } else if (actor?.isActive && sleeper.day === room.dayNight.dayCount) eligible = true;
      }
      if (!inNight || pendingDawn?.day !== room.dayNight.dayCount || !eligible) {
        pendingDawn = null;
      }
      const skip = sleepDawnDue({
        now, startedAt: pendingDawn?.startedAt, isNight: inNight, nightDay: pendingDawn?.day,
        currentDay: room.dayNight.dayCount, eligible
      });
      if (!skip) {
        if (changed) apply(state);
        return;
      }
      const clock = { ...room.dayNight, timeOfDay: 0, dayCount: room.dayNight.dayCount + 1 };
      for (const bed of state.beds) if (bed.sleeper && !bed.sleeper.trapped) delete bed.sleeper;
      if (apply(state, [], null, clock)) {
        pendingDawn = null;
        resetClock(room);
        room.questRuntime?.tick('sleep');
        broadcast({ type: 'time_sync', timeOfDay: 0, dayCount: clock.dayCount, action: 'bed_dawn' });
      }
    }
  };
}
