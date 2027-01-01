import { add, dist, eye, look, ray } from '../arcade/motion.js';
import { feedback } from '../arcade/feedback.js';
import { BASES, key, occupied, solid } from './board.js';
import { damage } from './powers.js';
import { DEFAULT_RULES, rulesFor } from './workshopRules.js';

export const TOWER_HP = 60, TOWER_RANGE = 7;
export const TOWER_PERIOD = DEFAULT_RULES.towerIntervalMs, TOWER_DAMAGE = DEFAULT_RULES.towerDamage;
export const WINGS = Object.freeze({ north: '北翼', south: '南翼' });
export const DEFENSE_COST = Object.freeze({ north: 4, south: 4, shield: 3 });
const teams = ['red', 'blue'];
const enabled = m => m.mode === 'bed' && m.variant === 'magic' && !!m.bastion;
const running = m => enabled(m) && m.stage === 'play' && !m.result && !m.paused;
const alive = p => p.online && !p.out && !p.left && !p.eliminated && !p.respawnAt && p.hp > 0 && p.y >= -8;
const deadline = m => rulesFor(m).bedMinute * 60000;
const defendable = (m, team) => m.time < deadline(m) && !!m.teams[team]?.bed;
const deny = reason => ({ ok: false, reason });

// New matches only. A checkpoint with no bastion field keeps the old shop.
export function initBastion(m) {
  if (m.mode === 'bed' && m.variant === 'magic' && m.time === 0 && !m.bastion) {
    m.bastion = { red: {}, blue: {}, arrows: [] };
  }
}

export function towerSite(team, wing) {
  return { x: BASES[team].beds[0].x, z: wing === 'north' ? -5 : 5 };
}

const cells = ({ x, z }) => [1, 2, 3].map(y => ({ x, y, z }));

export function isShielded(m, team) {
  return enabled(m) && teams.includes(team) && defendable(m, team) && m.bastion[team].shieldUntil > m.time;
}

// Re-evaluate against the current authoritative state for every purchase.
// Client-side previews use only the actors already visible to that player.
export function bastionQuote(m, p, item) {
  if (!enabled(m) || !Object.hasOwn(DEFENSE_COST, item)) return deny('本局未开放该防御');
  if (!running(m) || !alive(p)) return deny('当前无法购买');
  if (!defendable(m, p.team)) return deny('守护床已毁');
  const base = m.bastion[p.team];
  if (item === 'shield') {
    if (isShielded(m, p.team)) return deny('床盾生效中');
    if (base.shieldAt > m.time) return deny('床盾冷却中');
  } else {
    if (base.tower) return deny('全队已有箭塔');
    if (base.towerAt > m.time) return deny('重建冷却中');
    if (cells(towerSite(p.team, item)).some(c => solid(m, c) || occupied(m, c))) {
      return deny('塔位有障碍');
    }
  }
  if (!(dist(p, BASES[p.team].shop) <= 3)) return deny('请靠近自家肥鱼商人');
  const cost = DEFENSE_COST[item];
  if (!(p.bag.diamond >= cost)) return deny('还差 ' + (cost - p.bag.diamond) + ' 钻石');
  return { ok: true, cost };
}

// The enclosing server action persists the seat's sequence receipt together
// with this charge. No client-supplied coordinates, team or prices are used.
export function bastionAction(m, p, a) {
  if (a.n !== undefined && a.n !== 1) return deny('一次只能购买一件防御');
  const offer = bastionQuote(m, p, a.item);
  if (!offer.ok) return offer;
  const base = m.bastion[p.team];
  p.bag.diamond -= offer.cost;
  if (a.item === 'shield') {
    base.shieldUntil = Math.min(deadline(m), m.time + 8000);
    base.shieldAt = m.time + 60000;
    for (const q of m.players) {
      if (q.dig?.team !== p.team) continue;
      q.dig = null;
      // Replace the recent team alarm as well as the live threat flag.
      m.news = { at: m.time, team: p.team, text: '床盾已开启，拆床已中断' };
    }
    return { ok: true, message: '床盾已开启' };
  }
  base.tower = { ...towerSite(p.team, a.item), wing: a.item, hp: TOWER_HP, readyAt: m.time + rulesFor(m).towerIntervalMs };
  // The reserved material is solid to walking, building, sight and shots.
  // It is outside the board's destructible material whitelist.
  for (const c of cells(base.tower)) m.blocks[key(c)] = 'tower';
  return { ok: true, message: WINGS[a.item] + '箭塔已建 · 全队 1 / 1' };
}

function removeTower(m, team) {
  const base = m.bastion[team];
  if (base.tower) {
    for (const c of cells(base.tower)) if (m.blocks[key(c)] === 'tower') delete m.blocks[key(c)];
    delete base.tower;
  }
  m.bastion.arrows = m.bastion.arrows.filter(s => s.team !== team);
}

// Also called before movement on the forced bed-destruction tick.
export function clearFallen(m) {
  if (!enabled(m)) return;
  for (const team of teams) {
    const base = m.bastion[team];
    if (defendable(m, team)) continue;
    if (base.tower) removeTower(m, team);
    delete base.shieldUntil;
    delete base.shieldAt;
    delete base.towerAt;
  }
}

function strike(m, p, c, amount) {
  if (!running(m) || !p || !c || c.y < 1 || c.y > 3 || m.blocks[key(c)] !== 'tower') return false;
  const team = p.team === 'red' ? 'blue' : 'red';
  const base = m.bastion[team], t = base.tower;
  if (!t || t.x !== c.x || t.z !== c.z || !defendable(m, team)) return false;
  const loss = Math.min(t.hp, Math.round(amount * (p.weakUntil > m.time ? .7 : 1)));
  t.hp -= loss;
  feedback(p, 'hit', loss, m.time);
  m.hostile = true;
  if (!t.hp) {
    removeTower(m, team);
    base.towerAt = m.time + 30000;
    m.news = { at: m.time, text: (team === 'red' ? '红日' : '蓝月') + WINGS[t.wing] + '箭塔已拆除' };
  }
  return true;
}

export function meleeTower(m, p, block) {
  if (!running(m) || !alive(p) || p.nextHit > m.time) return false;
  const target = ray(eye(p), look(p.yaw, p.pitch), 3, block);
  if (target?.type !== 'tower') return false;
  const amount = (p.sword ? 30 : 20) * (m.teams[p.team].upgrades.sharp ? 1.2 : 1);
  if (!strike(m, p, target.hit, amount)) return false;
  p.nextHit = m.time + 600;
  return true;
}

// Only ordinary arrows enter here, after the projectile collision check.
export function arrowTower(m, p, c) {
  return strike(m, p, c, 20);
}

const distance = (t, p) => Math.hypot(t.x - p.x, t.z - p.z, p.y - .5);
const enemy = (m, team, t, p) => p.team !== team && alive(p) && !(p.veilUntil > m.time) &&
  !(p.protectedUntil > m.time) && distance(t, p) <= TOWER_RANGE;
const cover = (m, t) => (x, y, z) => x === t.x && z === t.z && y >= 1 && y <= 3
  ? null : solid(m, { x, y, z });

function fire(m, team, t) {
  const muzzle = { x: t.x, y: 2.25, z: t.z };
  const candidates = m.players.filter(p => enemy(m, team, t, p));
  candidates.sort((a, b) => distance(t, a) - distance(t, b));
  for (const p of candidates) {
    const to = { x: p.x, y: p.y + (p.crouch ? .73 : .89), z: p.z };
    const len = dist(muzzle, to);
    if (!len) continue;
    const aim = { x: (to.x - t.x) / len, y: (to.y - muzzle.y) / len, z: (to.z - t.z) / len };
    if (ray(muzzle, aim, len, cover(m, t))) continue;
    // A fixed direction, not a homing target or a player identifier.
    m.bastion.arrows.push({ ...muzzle, team, aim, at: m.time, range: Math.max(TOWER_RANGE, len) });
    t.readyAt = m.time + rulesFor(m).towerIntervalMs;
    return;
  }
}

// Intersect the swept segment with the standing or crouching body. Clip
// against the first voxel face before testing any players, including cover
// that was built after the shot was fired.
function crossing(s, p, limit) {
  let first = 0, last = limit;
  for (const [axis, lo, hi] of [['x', p.x - .3, p.x + .3], ['z', p.z - .3, p.z + .3],
    ['y', p.y, p.y + (p.crouch ? 1.46 : 1.78)]]) {
    const v = s.aim[axis];
    if (!v) {
      if (s[axis] < lo || s[axis] > hi) return Infinity;
      continue;
    }
    const a = (lo - s[axis]) / v, b = (hi - s[axis]) / v;
    first = Math.max(first, Math.min(a, b));
    last = Math.min(last, Math.max(a, b));
    if (first > last) return Infinity;
  }
  return first;
}

function fly(m, s) {
  const t = m.bastion[s.team].tower;
  if (!t) return false;
  const step = Math.min((m.time - s.at) * .018, s.range);
  if (step <= 0) return true;
  const wall = ray(s, s.aim, step, cover(m, t));
  let hit, nearest = wall?.t ?? Infinity;
  for (const q of m.players) {
    if (!enemy(m, s.team, t, q)) continue;
    const at = crossing(s, q, step);
    if (at < nearest) { hit = q; nearest = at; }
  }
  if (hit) {
    // A tower is a team structure. Never apply the builder's personal
    // modifiers, reveal them, or credit player-only damage, kills or loot.
    damage(m, { id: null, team: s.team, x: t.x, z: t.z, hp: 0 }, hit, rulesFor(m).towerDamage, 'arrow');
    return false;
  }
  if (wall || step >= s.range) return false;
  Object.assign(s, add(s, s.aim, step));
  s.range -= step;
  s.at = m.time;
  return true;
}

export function tickBastion(m) {
  if (!running(m)) return;
  clearFallen(m);
  m.bastion.arrows = m.bastion.arrows.filter(s => fly(m, s));
  for (const team of teams) {
    const base = m.bastion[team];
    if (base.towerAt <= m.time) delete base.towerAt;
    if (base.shieldAt <= m.time) delete base.shieldAt;
    if (base.shieldUntil <= m.time) delete base.shieldUntil;
    if (base.tower?.readyAt <= m.time) fire(m, team, base.tower);
  }
}

export function publicBastion(m, me) {
  if (!enabled(m) || m.result || m.stage === 'interval') return;
  const v = { arrows: m.bastion.arrows.map(({ x, y, z, team }) => ({ x, y, z, team })) };
  for (const team of teams) {
    const base = m.bastion[team], side = v[team] = {};
    if (!defendable(m, team)) continue;
    if (base.tower) {
      const { x, z, wing, hp } = base.tower;
      side.tower = { x, z, wing, hp };
    }
    if (isShielded(m, team)) side.shieldUntil = base.shieldUntil;
    if (team === me.team) {
      if (base.shieldAt > m.time) side.shieldAt = base.shieldAt;
      if (base.towerAt > m.time) side.towerAt = base.towerAt;
    }
  }
  return v;
}
