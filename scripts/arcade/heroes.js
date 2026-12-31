import {eliteDrain} from './elites.js';
import { relicEffect, goldStyle } from './relics.js';
import { count, received, restored } from './feedback.js';

const online = p => p && !p.left && p.online !== false;
const alive = p => online(p) && !p.out && p.hp > 0;
const dist = (p, q) => Math.hypot(p.x - q.x, p.z - q.z);
const ok = message => ({ ok: true, message });
const fail = message => ({ ok: false, message });
const equipped = (p, relic) => p.loadout?.includes(relic);
const mobile = e => e.hp > 0 && e.kind !== 'cage';
const cooldown = { steve: 30000, wukong: 35000, bajie: 40000, shaseng: 50000, tangseng: 45000 };

// The campaign verifies ownership and unlocks. Recompute from the selected
// slots every time, so repeatedly equipping the pill cannot grant more lives.
export function gear(m, p, items) {
  if (!Array.isArray(items) || items.length > 2 || new Set(items).size !== items.length) {
    return fail('最多装备两件不同法宝');
  }
  if (p.progress && items.some(item => !p.progress.relics?.includes(item))) {
    return fail('尚未解锁此法宝');
  }
  p.loadout = [...items];
  p.relic = items[0] || '';
  p.goldStyle = goldStyle(p);
  p.maxOxygen = p.oxygen = equipped(p, 'water') ? relicEffect(p,'water') * 1000 : 12000;
  p.revives = !m.secret && equipped(p, 'pill') ? 3 : 2;
  return ok('法宝已更新');
}

export function heroReset(m, p) {
  const s = m.journey;
  s.summons ??= [];
  const hp = p.role === 'bajie' ? 130 : 100;
  Object.assign(p, {
    hp, maxHp: hp, energy: 0, energySecond: -1, energyUnits: 0,
    selfSaved: false, protectedUntil: 0, tauntUntil: 0, shieldUntil: 0, barriers: [],
    fanAt: 0, skillAt: 0, gourdAt: 0, blocks: p.role === 'steve' ? 12 : 0
  });
  // A new attempt must not inherit stale or unowned slots from a snapshot.
  const candidates = Array.isArray(p.loadout) ? p.loadout : [p.relic];
  const owned = Array.isArray(p.progress?.relics) ? p.progress.relics : [];
  gear(m, p, [...new Set(candidates.filter(k => owned.includes(k)))].slice(0, 2));
}

export function power(p, weapon) {
  if (weapon === 'bow') return 15;
  return 20 + (p.role === 'wukong' ? 3 : 0) + (equipped(p, 'shard') ? relicEffect(p,'shard') : 0);
}

// Twelfths represent both thirds and quarters exactly. Keep the same
// per-second budget across damage, healing, shielding and ultimate casts.
export function gain(p, kind, value, now) {
  if (!alive(p) || !Number.isFinite(value) || value <= 0 || p.energy >= 100) return;
  if (kind !== 'shield' && kind !== 'heal' && kind !== 'hit') return;
  const second = Math.floor(now / 1000);
  if (second !== p.energySecond) {
    p.energySecond = second;
    p.energyUnits = 0;
  }
  const units = Math.min(Math.round(value * (kind === 'shield' ? 3 : 4)), 120 - p.energyUnits);
  p.energyUnits += units;
  p.energy = Math.min(1200, Math.round(p.energy * 12) + units) / 12;
}

function prune(p, now) {
  if (p.barriers?.length) p.barriers = p.barriers.filter(b => b.hp > 0 && now < b.until);
}

export function harm(m, p, amount, combat = true, source) {
  const s = m.journey, now = s.now;
  if (!alive(p) || !Number.isFinite(amount) || amount <= 0 || now < p.protectedUntil) return 0;
  // Environmental hazards are not attacks. Only an actual enemy hit funds
  // energy, never the player's own abilities, fall, lava or breath timer.
  const enemy = combat && (!source || !m.players.includes(source) &&
    !(source.team && source.team === p.team) && !source.owner);
  const incoming = amount * (enemy && s.hard ? 1.2 : 1);
  let reduced = incoming;
  if (p.role === 'shaseng') reduced *= .9;
  if (combat && now < p.shieldUntil) reduced *= .4;
  if (combat && now < p.tauntUntil) reduced *= .5;
  let damage = Math.max(1, Math.round(reduced));
  const saved = Math.max(0, Math.min(p.hp, Math.round(incoming)) - Math.min(p.hp, damage));
  if (enemy) gain(p, 'shield', saved, now);
  prune(p, now);
  let absorbed = 0;
  for (const shield of p.barriers) {
    const block = Math.min(shield.hp, damage);
    shield.hp -= block;
    absorbed += block;
    damage -= block;
    const caster = m.players.find(q => q.id === shield.owner);
    if (enemy && caster) gain(caster, 'shield', block, now);
    if (!damage) break;
  }
  const loss = Math.min(p.hp, damage);
  received(p, loss, now, source, saved + absorbed);
  p.hp -= loss;
  if(enemy)eliteDrain(m,source,loss);
  return loss;
}

function shove(m, p, e, ctx) {
  const dx = e.x - p.x, dz = e.z - p.z;
  return ctx.slide(m, e, dx || (!dz ? 1 : 0), dz, 3);
}

function skill(m, p, input, ctx) {
  const s = m.journey;
  if (s.now < p.skillAt) return fail('神通冷却中');
  switch (p.role) {
    case 'steve': {
      const gap = s.gaps.find(g => !g.bridged && (!input.target || input.target === g.id) && dist(g, p) <= 3);
      if (p.blocks < 4 || !gap) return fail('请靠近标记的断口，需 4 块');
      for (const g of s.gaps) if (gap.x === g.x) g.bridged = true;
      p.blocks -= 4;
      return ok('临时桥已搭好');
    }
    case 'wukong':
      if (s.now < p.webUntil || !Number.isFinite(input.x) || !Number.isFinite(input.z) ||
          !ctx.slide(m, p, input.x, input.z, 8, true)) return fail('此处无法突进');
      return ok('筋斗云');
    case 'bajie': {
      const enemies = [s.boss, ...s.clones, ...s.mobs].filter(e =>
        mobile(e) && dist(p, e) <= 3 && ctx.visible(s, p, e));
      if (!enemies.length) return fail('附近没有可见敌人');
      for (const e of enemies) shove(m, p, e, ctx);
      return ok('横扫千军');
    }
    case 'shaseng':
      p.shieldUntil = s.now + 5000;
      return ok('护盾生效 5 秒');
    case 'tangseng':
      for (const q of m.players) {
        if (alive(q) && dist(p, q) <= 5 && ctx.visible(s, p, q)) {
          gain(p, 'heal', restored(q, 36, s.now, p), s.now);
        }
      }
      return ok('佛光普照');
    default:
      return fail('神通不可用');
  }
}

function taunt(m, p, ctx) {
  const s = m.journey;
  for (const e of s.mobs) {
    if (mobile(e) && dist(p, e) <= 6 && ctx.visible(s, p, e)) {
      e.tauntId = p.id;
      e.tauntUntil = p.tauntUntil;
    }
  }
}

function revive(m, p, ctx) {
  ctx.reset(m, p);
  p.hp = Math.round(p.maxHp / 2);
  p.reviveAt = 0;
  p.out = false;
  count(p, 'revives');
}

export function selfRescue(m, p, ctx) {
  const s = m.journey;
  if (s.count !== 1 || p.role !== 'tangseng' || !online(p) || p.hp > 0 || p.reviveAt ||
      p.revives > 0 || p.selfSaved || p.energy !== 100) return false;
  p.selfSaved = true;
  p.energy = 0;
  revive(m, p, ctx);
  p.protectedUntil = s.now + 2000;
  return true;
}

function ultimate(m, p, input, ctx) {
  const s = m.journey;
  if (p.energy !== 100) return fail('能量尚未蓄满');
  switch (p.role) {
    case 'wukong':
    case 'steve': {
      const tower = p.role === 'steve';
      if (tower && (!p.grounded || !ctx.ground(m, p.x, p.z) || ctx.blocked(m, p.x, p.z))) {
        return fail('请站在空旷的地面上');
      }
      const until = s.now + (tower ? 15000 : 10000);
      const kind = tower ? 'tower' : 'monkey';
      s.summons = s.summons.filter(e => e.owner !== p.id);
      for (const side of tower ? [0] : [-1, 1]) {
        s.summons.push({ kind, side, owner: p.id, x: p.x, y: p.y, z: p.z, until, nextAt: s.now });
      }
      return ok(tower ? '箭塔已就位' : '分身助战');
    }
    case 'bajie':
      p.tauntUntil = s.now + 8000;
      taunt(m, p, ctx);
      return ok('护身嘲讽 8 秒');
    case 'shaseng':
      for (const q of m.players) {
        if (!alive(q)) continue;
        prune(q, s.now);
        const prev = q.barriers.find(b => b.owner === p.id);
        if (prev) {
          prev.hp = Math.max(40, prev.hp);
          prev.until = s.now + 12000;
        } else q.barriers.push({ owner: p.id, hp: 40, until: s.now + 12000 });
      }
      return ok('全队获得 40 点护盾');
    case 'tangseng': {
      if (s.count === 1) return fail('单人满能后，复活次数耗尽时自动自救');
      const q = m.players.find(t => t.id === input.target && t !== p && online(t) &&
        t.hp <= 0 && (t.reviveAt || t.out));
      if (!q) return fail('请选择在线阵亡队友');
      revive(m, q, ctx);
      count(p, 'rescues');
      return ok('队友重返战场');
    }
    default:
      return fail('大招不可用');
  }
}

function fan(m, p, ctx) {
  const s = m.journey;
  if (!equipped(p, 'fan')) return fail('请佩戴芭蕉扇');
  if (s.now < p.fanAt) return fail('芭蕉扇冷却中');
  let moved = false;
  for (const e of s.mobs) {
    if (!mobile(e) || dist(p, e) > 5 || !ctx.visible(s, p, e)) continue;
    if ((p.x - e.x) * Math.sin(p.yaw) + (p.z - e.z) * Math.cos(p.yaw) > 0) {
      moved = shove(m, p, e, ctx) || moved;
    }
  }
  if (!moved) return fail('前方 5 格没有可击退的小怪');
  p.fanAt = s.now + relicEffect(p,'fan') * 1000;
  return ok('芭蕉扇');
}

export function heroAct(m, p, input, ctx) {
  const s = m.journey;
  if (!s || !m.players.includes(p) || !alive(p) || s.phase !== 'fight' || s.now >= s.until) {
    return fail('当前无法操作');
  }
  if (input.type === 'skill') {
    const result = skill(m, p, input, ctx);
    if (result.ok) p.skillAt = s.now + cooldown[p.role] * (equipped(p, 'lotus') ? 100 - relicEffect(p,'lotus') : 100) / 100;
    return result;
  }
  if (input.type === 'ultimate') {
    const result = ultimate(m, p, input, ctx);
    if (result.ok) p.energy = 0;
    return result;
  }
  if (input.type === 'fan') return fan(m, p, ctx);
  return fail('当前无法操作');
}

function summonTick(m, e, ctx) {
  const s = m.journey, p = m.players.find(q => q.id === e.owner);
  if (!alive(p)) return;
  const tower = e.kind === 'tower';
  if (!tower) {
    const x = p.x + Math.cos(p.yaw || 0) * e.side * .85;
    const z = p.z - Math.sin(p.yaw || 0) * e.side * .85;
    const safe = ctx.ground(m, x, z) && !ctx.blocked(m, x, z);
    Object.assign(e, { x: safe ? x : p.x, y: p.y, z: safe ? z : p.z });
  }
  if (s.now < e.nextAt || s.warnings[0]?.kind === 'transition') return;
  // Helpers can follow a player's confirmed reveal, but cannot identify
  // the boss themselves or refresh the two-second window with their hits.
  const hidden = s.clones.length && !(s.boss.revealUntil > s.now);
  const targets = hidden ? s.mobs : [s.boss, ...s.mobs];
  const origin = tower ? e : p;
  const target = targets.filter(q => q.hp > 0 && dist(origin, q) <= (tower ? 9 : 3) &&
    ctx.visible(s, origin, q) && ctx.visible(s, e, q)).sort((a, b) => dist(e, a) - dist(e, b))[0];
  if (!target) return;
  e.nextAt = s.now + (tower ? 1000 : 600);
  ctx.strike(m, p, target, tower ? 12 : power(p, 'sword') * .35, true);
}

export function heroTick(m, ctx) {
  const s = m.journey;
  if (s.phase !== 'fight') return;
  for (const p of m.players) {
    prune(p, s.now);
    if (alive(p) && p.tauntUntil > s.now) taunt(m, p, ctx);
    if (!equipped(p, 'gourd')) continue;
    p.gourdAt ||= s.startedAt + 10000;
    if (s.now >= p.gourdAt) {
      p.gourdAt = s.now + 10000;
      if (alive(p)) restored(p, relicEffect(p,'gourd'), s.now);
    }
  }
  s.summons = s.summons.filter(e => s.now < e.until);
  for (const e of s.summons) summonTick(m, e, ctx);
}
