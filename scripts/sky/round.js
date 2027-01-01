import { count, received } from '../arcade/feedback.js';
import { blockTime, DUTIES } from './defense.js';
import { rulesFor, workshopStages } from './workshopRules.js';
import {isShielded} from './bastion.js';
import { clearRuleEffects, clearRuleState, expireRuleEffects, resolveRules, strikeLightning } from './ruleEngine.js';
const TEAMS = ['red', 'blue'];
const LABEL = { red: '红日', blue: '蓝月' };
const ROLES = ['steve', 'wukong', 'bajie', 'shaseng', 'tangseng'];
const VARIANTS = ['classic', 'magic'];

function validRoster({ size, variant, players }) {
  return [1, 2].includes(size) && VARIANTS.includes(variant)
    && Array.isArray(players) && players.length === size * 2
    && players.every(p => typeof p?.id === 'string' && p.id.length)
    && new Set(players.map(p => p.id)).size === players.length;
}

function seat(p) {
  // Never spread a world player into a round or rematch.
  return {
    id: p.id, name: p.name ?? p.id, team: p.team,
    duty: typeof p.duty === 'string' && Object.hasOwn(DUTIES, p.duty) ? p.duty : '',
    role: ROLES.includes(p.role) ? p.role : 'steve',
  };
}

function fullTeams(table) {
  return TEAMS.every(t => table.players.filter(p => p.team === t).length === table.size);
}

export function createInvite(options, now) {
  if (!validRoster(options)) throw new RangeError('名单必须包含 2 或 4 个不同席位');
  const { id, variant, size, players } = options;
  return {
    id, variant, size, stage: 'invite', version: 1, deadline: now + 15000,
    players: players.map((p, i) => ({
      ...seat(p), team: !i ? 'red' : size === 1 ? 'blue' : null,
      accepted: !i, ready: false, originalRole: seat(p).role,
    })),
  };
}

function cancel(table, reason) {
  table.stage = 'cancelled';
  table.reason = reason;
  return { ok: false, reason };
}

export function lobbyTick(table, now, eligible = () => true) {
  if (table.stage === 'cancelled') return { ok: false, reason: table.reason };
  if (table.stage === 'start') return { ok: true };
  if (!table.players.every(eligible)) return cancel(table, '参赛资格已变化');
  if (table.deadline !== null && now >= table.deadline) {
    if (table.stage !== 'countdown') return cancel(table, '约战已过期');
    table.stage = 'start';
  }
  return { ok: true };
}

// 'saved' and 'failed' are internal events from the room save barrier.
export function lobbyAction(table, id, action, now) {
  const tick = lobbyTick(table, now);
  if (!tick.ok) return tick;
  const { type, version } = action;
  if (version !== undefined && table.version !== version) return { ok: false, reason: '名单已更新' };
  if (table.stage === 'saving' && id === null) {
    if (type === 'failed') return cancel(table, '原世界保存失败');
    if (type === 'saved') {
      table.stage = 'countdown';
      table.deadline = now + 5000;
      return { ok: true };
    }
  }
  const p = table.players.find(q => q.id === id);
  if (!p || table.stage === 'start') return { ok: false, reason: '不在本次约战中' };
  if (type === 'cancel' || type === 'decline') return cancel(table, '约战已取消');
  if (table.stage === 'invite' && type === 'accept' && !p.accepted) {
    p.accepted = true;
    if (table.players.every(q => q.accepted)) {
      table.stage = 'ready';
      table.deadline = now + 30000;
    }
    return { ok: true };
  }
  if (table.stage !== 'ready') return { ok: false, reason: '已应答或不在准备阶段' };
  if (type === 'ready') {
    if (!fullTeams(table)) return { ok: false, reason: '请先选满双方阵营' };
    p.ready = true;
    if (table.players.every(q => q.ready)) {
      table.stage = 'saving';
      table.deadline = null;
    }
    return { ok: true };
  }
  if (type === 'team' && table.size === 2 && (action.team === null || TEAMS.includes(action.team))) {
    if (action.team === p.team) return { ok: true };
    if (action.team && table.players.filter(q => q.team === action.team).length >= table.size) {
      return { ok: false, reason: '阵营已满' };
    }
    p.team = action.team;
  } else if (type === 'variant' && p === table.players[0] && VARIANTS.includes(action.variant)) {
    if (action.variant === table.variant) return { ok: true };
    table.variant = action.variant;
    if (table.variant === 'classic') for (const q of table.players) q.role = q.originalRole;
  } else if (type === 'role' && table.variant === 'magic' && ROLES.includes(action.role)) {
    if (p.role === action.role) return { ok: true };
    p.role = action.role;
  } else if (type === 'duty' && typeof action.duty === 'string'
      && (!action.duty || Object.hasOwn(DUTIES, action.duty))) {
    if (p.duty === action.duty) return { ok: true };
    p.duty = action.duty;
  } else return { ok: false, reason: '无法更改该选项' };
  table.version++;
  for (const q of table.players) q.ready = false;
  return { ok: true };
}

// The caller equips kit(p) and assigns the authoritative spawn for each seat.
export function createRound(options) {
  if (!validRoster(options) || !fullTeams(options)) throw new RangeError('守床双方人数不符');
  const { id, size, variant, players } = options;
  return {
    id, size, variant, time: 0, stageIndex: 0, hostile: false, result: null,
    paused: false, resumeAt: null, blocks: {},
    teams: { red: { bed: true, upgrades: {} }, blue: { bed: true, upgrades: {} } },
    players: players.map(p => ({
      ...seat(p), hp: 100, armor: 0, pick: 0, sword: 0, bow: false,
      kills: 0, beds: 0, deaths: 0, out: false, left: false,
      protectedUntil: 0, respawnAt: 0, skillAt: 0, nextHit: 0, stormMs: 0,
      veilUntil: 0, doubleUntil: 0, shieldUntil: 0, channel: null, dig: null,
      offlineSince: null, offlineMs: 0,
    })),
  };
}

function participating(p) {
  return !p.out && !p.left;
}

function alive(p) {
  return participating(p) && !p.respawnAt && p.hp > 0 && p.y >= -8;
}

function finish(m, winner, reason, aborted = false) {
  if (!m.result) {
    clearRuleState(m);
    m.result = { winner, reason, aborted };
  }
  return m.result;
}

function adjudicate(m, timeout = false) {
  if (m.result) return m.result;
  const [red, blue] = TEAMS.map(team => {
    const members = m.players.filter(p => p.team === team);
    const survivors = members.filter(participating);
    return [
      survivors.length,
      survivors.reduce((sum, p) => sum + Math.max(p.hp, 0), 0),
      members.reduce((sum, p) => sum + p.kills, 0),
    ];
  });
  if (!red[0] || !blue[0]) {
    if (!red[0] && !blue[0]) return finish(m, null, '双方同时出局');
    return finish(m, red[0] ? 'red' : 'blue', '对方全员出局');
  }
  if (!timeout) return null;
  const labels = ['存活人数', '剩余生命', '总击杀数'];
  for (let i = 0; i < red.length; i++) {
    if (red[i] !== blue[i]) return finish(m, red[i] > blue[i] ? 'red' : 'blue', '时间到，比拼' + labels[i]);
  }
  return finish(m, null, '时间到，双方平局');
}

// Call before movement and combat. At 15:00 the previous tick is final.
export function phase(m) {
  const events = [];
  if (!m.paused && !m.result) {
    if (m.ruleState) {
      if (m.time >= 900000) clearRuleState(m);
      else expireRuleEffects(m);
    }
    const stages = workshopStages(rulesFor(m));
    while (m.stageIndex < stages.length && m.time >= stages[m.stageIndex][0]) {
      const [, message, type] = stages[m.stageIndex++];
      events.push(message);
      if (type === 'bed') {
        for (const t of TEAMS) m.teams[t].bed = false;
        for (const p of m.players) p.dig = null;
      }
    }
    if (m.time >= 900000) adjudicate(m, true);
  }
  return { events, result: m.result };
}

function interrupt(p) {
  p.channel = p.dig = p.mining = p.charge = p.preview = null;
}

export function storm(m, inZone, dt = 50) {
  if (m.paused || m.result || m.time <= 720000) return;
  for (const p of m.players) {
    if (!alive(p) || inZone(p, m.time)) {
      p.stormMs = 0;
      continue;
    }
    p.stormMs += Math.min(dt, m.time - 720000);
    const seconds = Math.floor(p.stormMs / 1000);
    if (seconds) {
      p.stormMs %= 1000;
      received(p, Math.min(p.hp, seconds * 5), m.time);
      p.hp = Math.max(0, p.hp - seconds * 5);
      p.lastHurtAt = m.time;
      p.veilUntil = 0;
      interrupt(p);
    }
  }
}

// Call every step after damage. The raycast identifies a team, not a bed
// half. A missing, stale, occluded or released input is always null.
export function digBed(m, p, team, visibleDistance = Infinity) {
  if (isShielded(m,team)) {
    p.dig=null;
    return {ok:false,reason:'床盾生效中'};
  }
  if (m.result || m.paused || !alive(p) || p.lastHurtAt === m.time || !TEAMS.includes(team)
    || p.team === team || !m.teams[team].bed || !(visibleDistance >= 0 && visibleDistance <= 3)) {
    p.dig = null;
    return { ok: false, reason: '拆床已中断' };
  }
  p.protectedUntil = p.veilUntil = 0;
  const duration = blockTime(m, p, 'bed');
  if (p.dig?.team !== team) {
    p.dig = { team, start: m.time, duration };
    return { ok: true, alarm: team, progress: 0 };
  }
  const elapsed = m.time - p.dig.start;
  if (elapsed < duration) return { ok: true, progress: elapsed / duration };
  m.teams[team].bed = false;
  if(m.practice&&!m.teams.red.bed&&!m.teams.blue.bed)m.duelAt=m.time;
  for (const q of m.players) if (q.dig?.team === team) q.dig = null;
  m.hostile = true;
  p.beds++;
  return { ok: true, broken: team, progress: 1, message: LABEL[team] + '的守护床已被拆除' };
}

function die(m, p, kit) {
  clearRuleEffects(m, p);
  p.deaths++;
  count(p, 'deaths');
  interrupt(p);
  p.lastHit = p.enemyDamage = p.loot = null;
  p.hp = p.protectedUntil = p.shieldUntil = p.doubleUntil = p.veilUntil = p.stormMs = 0;
  p.doubleUsed = p.extra = p.grounded = false;
  p.vx = p.vy = p.vz = p.kx = p.kz = p.auraMs = 0;
  p.lastIsland = null;
  kit(p);
  if (m.teams[p.team].bed) p.respawnAt = m.time + 5000;
  else p.out = true;
}

// Freeze the whole tick before resetting anybody's bag or spawning a player.
// A shove can still earn combat credit. Only a lethal hit or actual damage
// followed by a fall transfers ore, and never to a different life.
function deathSnapshot(m, p) {
  const hit = p.lastHit;
  const killer = hit && m.time >= hit.at && m.time - hit.at <= 10000
    && m.players.find(q => q.id === hit.id && q.team !== p.team);
  const source = p.enemyDamage;
  const loot = killer && alive(killer) && killer.online !== false && source?.id === killer.id
    && source.at === hit.at && source.life === killer.deaths
    && (source.lethal || p.y < -8);
  return {p, killer, iron:loot ? Math.min(16, Math.floor(p.bag.iron / 2)) : 0,
    gold:loot ? Math.min(4, Math.floor(p.bag.gold / 2)) : 0};
}

// Resolve ALL deaths before testing victory. A locked respawn survives
// destruction of its bed, and each respawn reserves its own landing cell.
export function settle(m, safeSpawn, kit, ruleEvents = m.ruleState ? [] : null) {
  const events = [];
  if (m.paused || m.result) return { events, result: m.result };
  if (m.ruleState) strikeLightning(m);
  const deaths = m.players.filter(p => participating(p) && !p.respawnAt && !alive(p))
    .map(p => deathSnapshot(m, p));
  for (const {p, killer, iron, gold} of deaths) {
    if (killer) {
      killer.kills++;
      if (!killer.left) ruleEvents?.push({ type: 'kill', actor: killer });
    }
    if (iron || gold) {
      killer.bag.iron += iron;
      killer.bag.gold += gold;
      if (killer.loot?.at !== m.time) killer.loot = {at:m.time, iron:0, gold:0};
      killer.loot.iron += iron;
      killer.loot.gold += gold;
    }
    die(m, p, kit);
    events.push(p.name + (p.out ? ' 已淘汰' : ' 将在 5 秒后复活'));
  }
  for (const p of m.players) {
    if (!participating(p) || !p.respawnAt || m.time < p.respawnAt) continue;
    const spawn = safeSpawn(m, p);
    if (!spawn) continue;
    Object.assign(p, spawn, { hp: 100, grounded: true, respawnAt: 0, protectedUntil: m.time + 2000 });
    ruleEvents?.push({ type: 'respawn', actor: p });
    events.push(p.name + (m.teams[p.team].bed ? ' 已复活' : ' 已复活，最后一命'));
  }
  const result = adjudicate(m);
  if (!result && m.ruleState) resolveRules(m, ruleEvents);
  return { events, result };
}

function forfeit(m, p, reason) {
  clearRuleEffects(m, p);
  p.left = p.out = true;
  p.leftReason = reason;
  p.respawnAt = 0;
  p.offlineSince = null;
  interrupt(p);
}

export function quit(m, p) {
  if (m.result || !participating(p)) return m.result;
  forfeit(m, p, '主动退赛');
  return adjudicate(m);
}

// Wall time is supplied by the room. Never advance m.time during a pause.
// Rehydration after a server restart has its own barrier outside these rules.
export function disconnect(m, p, now) {
  if (m.result || !participating(p) || p.offlineSince !== null) return;
  p.offlineSince = now;
  m.paused = true;
  m.resumeAt = null;
  for (const q of m.players) interrupt(q);
}

export function offlineBudget(p, now) {
  const current = p.offlineSince === null ? 0 : Math.max(0, now - p.offlineSince);
  return Math.max(0, 45000 - p.offlineMs - current);
}

export function pauseTick(m, now, allSynced = true) {
  if (m.paused && !m.result) {
    const active = m.players.filter(participating);
    const offline = active.filter(p => p.offlineSince !== null);
    const expired = offline.filter(p => !offlineBudget(p, now));
    if (expired.length && offline.length === active.length) {
      finish(m, null, '双方均离线且重连超时', true);
    } else {
      for (const p of expired) {
        p.offlineMs = 45000;
        forfeit(m, p, '断线超时');
      }
      if (!adjudicate(m)) {
        if (offline.some(participating) || !allSynced) m.resumeAt = null;
        else {
          m.resumeAt ??= now + 3000;
          if (now >= m.resumeAt) {
            m.paused = false;
            m.resumeAt = null;
          }
        }
      }
    }
  }
  return { paused: m.paused, result: m.result };
}

export function reconnect(m, p, now, allSynced = true) {
  // Expiries win ties against late reconnects.
  if (p.offlineSince !== null) pauseTick(m, now, false);
  if (!m.result && participating(p) && p.offlineSince !== null) {
    p.offlineMs = 45000 - offlineBudget(p, now);
    p.offlineSince = null;
  }
  return pauseTick(m, now, allSynced);
}

export function openRematch(m, now) {
  if (!m.result || m.result.aborted || m.players.some(p => p.left)) return false;
  m.rematch ??= { deadline: now + 15000, votes: [], closed: false };
  return !m.rematch.closed && now < m.rematch.deadline;
}

export function voteRematch(m, id, yes, now, newMatchId) {
  const vote = m.rematch;
  if (!vote || vote.closed || !m.players.some(p => p.id === id)) return null;
  if (!yes || now >= vote.deadline) {
    vote.closed = true;
    return null;
  }
  if (!vote.votes.includes(id)) vote.votes.push(id);
  if (vote.votes.length !== m.players.length || !newMatchId || newMatchId === m.id) return null;
  vote.closed = true;
  return createRound({
    id: newMatchId, size: m.size, variant: m.variant,
    players: m.players.map(p => ({ ...seat(p), team: p.team === 'red' ? 'blue' : 'red' })),
  });
}
