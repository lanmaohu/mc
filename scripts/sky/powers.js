import { ground } from './board.js';
import { received, restored } from '../arcade/feedback.js';
export const SKILLS = {
  steve: { name: '建造大师', cooldown: 30000, description: '消耗 6 云块，向前架 6 格桥' },
  wukong: { name: '筋斗云', cooldown: 35000, description: '向前突进至多 8 格，遇阻停下' },
  bajie: { name: '横扫千军', cooldown: 40000, description: '将 3 格内可见敌人水平推开 3 格' },
  shaseng: { name: '流沙护盾', cooldown: 50000, description: '5 秒内战斗减伤 60%' },
  tangseng: { name: '佛光普照', cooldown: 45000, description: '自己和 5 格内可见队友恢复 30 点生命' },
};

function fail(reason) {
  return { ok: false, reason };
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function alive(p) {
  return !p.out && !p.left && !p.respawnAt && p.hp > 0 && p.y >= -8;
}

function playable(m, p) {
  return !m.result && !m.paused && alive(p);
}

function enabled(m) {
  return m.variant === 'magic' || m.mode === 'journey';
}

function upgrades(m, p) {
  return m.teams?.[p.team]?.upgrades ?? {};
}

export function active(p) {
  p.protectedUntil = 0;
  p.veilUntil = 0;
}


// The caller performs collision and range checks. In-flight hits still count
// after the shooter dies. Only TNT can harm its caster, never their teammate.
export function damage(m, source, target, amount, kind = 'melee') {
  if (!playable(m, target) || !(amount > 0) || !Number.isFinite(amount)) return 0;
  const environmental = kind === 'storm' || kind === 'void';
  if (!environmental && target.protectedUntil > m.time) return 0;
  if (source && source.team === target.team
    && !(source.id === target.id && kind === 'tnt')) return 0;
  if (source?.weakUntil > m.time && (kind === 'melee' || kind === 'arrow')) amount *= 0.7;
  let unshielded = amount, absorbed = 0;
  if (!environmental) {
    const armor = [1, 0.8, 0.6][target.armor] ?? 1;
    const protection = upgrades(m, target).protection ? 0.9 : 1;
    const guarded = target.duty === 'guard' && source && source.team !== target.team
      && (kind === 'melee' || kind === 'arrow') && m.teams[target.team].bed
      && target.y >= .5 && ground(target.x, target.z, m) === target.team;
    amount *= guarded ? .9 : 1;
    unshielded = Math.round(amount * armor * protection);
    const shield = target.shieldUntil > m.time ? 0.4 : 1;
    amount = Math.max(1, Math.round(amount * armor * protection * shield));
    if (target.cacheShieldUntil > m.time && target.cacheShield > 0) {
      absorbed = Math.min(target.cacheShield, amount);
      amount -= absorbed;
      target.cacheShield -= absorbed;
      if (!target.cacheShield) {
        delete target.cacheShield;
        delete target.cacheShieldUntil;
      }
    }
  }
  const dealt = Math.min(target.hp, amount);
  const prevented = Math.max(0, Math.min(target.hp, unshielded) - Math.min(target.hp, amount + absorbed));
  received(target, dealt, m.time, source, prevented + absorbed);
  target.hp -= dealt;
  target.lastHurtAt = m.time;
  target.dig = target.channel = null;
  target.veilUntil = 0;
  if (m.ruleState && kind === 'tnt' && source === target && !target.hp) {
    target.lastHit = target.enemyDamage = null;
  }
  if (!environmental && source && source.team !== target.team) {
    target.lastHit = { id: source.id, at: m.time };
    target.enemyDamage = dealt > 0 && alive(source)
      ? {id:source.id, at:m.time, life:source.deaths, lethal:target.hp <= 0} : null;
    if(m.practice)m.lastClashAt=m.time;
    m.hostile = true;
  }
  return dealt;
}

// A fully absorbed strike still applies knockback and consumes the attack
// cooldown. Damage statistics and death loot only count actual HP loss.
export function combatHit(m, source, target, amount, kind) {
  const before = target.cacheShield ?? 0;
  return damage(m, source, target, amount, kind) > 0 || before > (target.cacheShield ?? 0);
}

export function melee(m, p, q, visible = true) {
  if (!playable(m, p) || !q || !alive(q) || p.team === q.team || !visible || !(distance(p, q) <= 3)) {
    return fail('没有可击中的敌人');
  }
  if (p.nextHit > m.time) return fail('攻击冷却中');
  active(p);
  const base = p.sword ? 30 : 20;
  const before = q.hp;
  if (!combatHit(m, p, q, upgrades(m, p).sharp ? base * 1.2 : base, 'melee')) return fail('对方处于复活保护');
  p.nextHit = m.time + 600;
  return { ok: true, damage: before - q.hp, pushes: [{ id: q.id, distance: 1 }] };
}

// ctx.dash is the last free point from a swept collision check. ctx.bridge
// must already have passed the board's 6-cell preview, or the marked-gap
// check in a journey stage. Commit its cells exactly once in the same draft.
export function cast(m, p, ctx = {}) {
  if (!enabled(m)) return fail('经典局未开启神通');
  if (!playable(m, p) || !Object.hasOwn(SKILLS, p.role)) return fail('当前无法使用神通');
  if (p.skillAt > m.time) return fail('神通冷却中');
  const result = { ok: true, pushes: [] };
  const visible = ctx.visible ?? (() => true);
  switch (p.role) {
    case 'steve': {
      if (!(p.bag.cloud >= 6)) return fail('至少需要 6 云块');
      if (!Array.isArray(ctx.bridge) || ctx.bridge.length !== 6) return fail('无法连续搭建 6 格');
      result.bridge = ctx.bridge;
      break;
    }
    case 'wukong': {
      const d = ctx.dash && distance(p, ctx.dash);
      if (!(d > 0 && d <= 8 + 1e-8)) return fail('前方无法突进');
      result.dash = { x: ctx.dash.x, y: ctx.dash.y, z: ctx.dash.z };
      break;
    }
    case 'bajie': {
      for (const q of m.players) {
        if (!alive(q) || q.team === p.team || q.protectedUntil > m.time) continue;
        if (distance(p, q) <= 3 && visible(p, q)) result.pushes.push({ id: q.id, distance: 3 });
      }
      if (!result.pushes.length) return fail('附近没有可击退的敌人');
      break;
    }
    case 'tangseng': {
      result.heals = [];
      for (const q of m.players) {
        const limit = m.ruleState ? q.maxHp : 100;
        if (!alive(q) || q.team !== p.team || q.hp >= limit) continue;
        if (q.id === p.id || (distance(p, q) <= 5 && visible(p, q))) {
          result.heals.push({ id: q.id, amount: Math.min(30, limit - q.hp) });
        }
      }
      if (!result.heals.length) return fail('范围内无人需要治疗');
      break;
    }
    case 'shaseng':
      result.shieldUntil = m.time + 5000;
      break;
  }
  if (ctx.preview) return result;
  active(p);
  p.skillAt = m.time + SKILLS[p.role].cooldown;
  if (result.bridge) p.bag.cloud -= 6;
  if (result.dash) Object.assign(p, result.dash);
  if (result.shieldUntil) p.shieldUntil = result.shieldUntil;
  for (const h of result.heals ?? []) restored(m.players.find(q => q.id === h.id), h.amount, m.time, p);
  for (const push of result.pushes) {
    m.players.find(q => q.id === push.id).lastHit = { id: p.id, at: m.time };
  }
  return result;
}

export function reflect(m, p, projectile, aimed = true) {
  const eye = { x: p.x, y: p.y + (p.crouch ? 1.24 : 1.55), z: p.z };
  if (m.variant !== 'magic' || !playable(m, p) || !aimed || p.nextHit > m.time
    || projectile?.kind !== 'fireball' || projectile.reflected
    || projectile.owner === p.id || !(distance(eye, projectile) <= 2)) {
    return fail('无法反弹该火焰弹');
  }
  active(p);
  p.nextHit = m.time + 600;
  projectile.owner = p.id;
  projectile.reflected = true;
  // The caller assigns the defender's current validated aim.
  return { ok: true };
}

function allowedItem(m, p, id) {
  return playable(m, p) && (id === 'heal'
    || (m.variant === 'magic' && ['veil', 'double', 'pearl'].includes(id))) && p.bag[id] > 0;
}

// Supply null instead of spawn if no safe cell is in the current circle.
// Revalidate the destination on each tick, including the completion frame.
export function useItem(m, p, id, { grounded, spawn } = {}) {
  if (!allowedItem(m, p, id)) return fail('当前无法使用该物品');
  if (p.channel) return fail('正在使用其他物品');
  if (id === 'pearl' && (!grounded || !spawn)) return fail('须站在地面，且基地在安全区内');
  p.channel = { id, start: m.time, x: p.x, y: p.y, z: p.z };
  return { ok: true };
}

export function itemTick(m, p, { grounded, spawn } = {}) {
  const ch = p.channel;
  if (!ch || m.paused || m.result) return { ok: false };
  const { id, start } = ch;
  const pearl = id === 'pearl';
  if (!allowedItem(m, p, id) || (Number.isFinite(p.lastHurtAt) && p.lastHurtAt >= start)
    || (pearl && (!grounded || !spawn || distance(p, ch) > 1e-6))) {
    p.channel = null;
    return fail('使用已中断');
  }
  const progress = Math.min(1, (m.time - start) / (pearl ? 1500 : 3000));
  if (progress < 1) return { ok: true, id, progress, done: false };
  p.channel = null;
  p.bag[id]--;
  if (id === 'heal') restored(p, 30, m.time);
  if (id === 'veil') p.veilUntil = Math.max(p.veilUntil ?? 0, m.time + 8000);
  if (id === 'double') p.doubleUntil = Math.max(p.doubleUntil ?? 0, m.time + 20000);
  if (pearl) {
    Object.assign(p, { x: spawn.x, y: spawn.y, z: spawn.z, vx: 0, vy: 0, vz: 0 });
  }
  return { ok: true, id, progress, done: true };
}

export function extraJump(m, p, grounded) {
  if (grounded) p.doubleUsed = false;
  if (grounded || !playable(m, p) || m.variant !== 'magic'
    || !(p.doubleUntil > m.time) || p.doubleUsed) return false;
  p.doubleUsed = true;
  return true;
}

// Emit only the defending team, never the intruder's location. A single
// timestamp per base prevents two simultaneous entrants triggering twice.
export function teamTick(m, ground, dt = 50) {
  const alarms = [];
  if (m.paused || m.result) return alarms;
  for (const p of m.players) {
    const island = alive(p) ? ground(p.x, p.z, m) : null;
    if (island === p.team && Math.abs(p.y - 0.5) < 0.01 && upgrades(m, p).aura) {
      p.auraMs = (p.auraMs ?? 0) + dt;
      restored(p, 2 * Math.floor(p.auraMs / 1000), m.time);
      p.auraMs %= 1000;
    } else p.auraMs = 0;
    const base = island !== p.team && m.teams[island];
    if (base && island !== p.lastIsland && base.upgrades.alarm && !(base.alarmAt > m.time)) {
      base.alarmAt = m.time + 10000;
      alarms.push(island);
    }
    p.lastIsland = island;
  }
  return alarms;
}
