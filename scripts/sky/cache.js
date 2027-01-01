import { add, cell, dist, ray } from '../arcade/motion.js';
import { breakBlock, ground, key } from './board.js';
import { boostMines } from './economy.js';
import { damage } from './powers.js';
import { chestTimes, rulesFor } from './workshopRules.js';

// This lane is reserved on all three maps. The chest is a marker, never a
// solid voxel, and the central emerald generator at (0,0) stays accessible.
export const CACHE_SITE = Object.freeze({ x: 0, y: .5, z: 1 });
export const CACHE_RADIUS = 2, CACHE_HOLD = 3000;
const warning = 5000, duration = 20000;
const enabled = m => m.mode === 'bed' && m.variant === 'magic' && m.stage !== 'interval' && !!m.cache;
const current = m => m.cache.rounds.find(r => m.time >= r.opens - warning && m.time < r.closes);
const alive = p => !p.left && !p.out && !p.eliminated && !p.respawnAt && p.hp > 0 && p.y >= -8;
const distance = p => Math.hypot(p.x - CACHE_SITE.x, p.z - CACHE_SITE.z);

// Only called for a fresh match. Old saves without a schedule stay on the
// previous rules. Draw without replacement once, checkpoint the actual deck.
export function initCache(m) {
  if (m.mode !== 'bed' || m.variant !== 'magic' || m.cache || m.time > 0) return;
  const deck = ['blast', 'shield', 'boost'];
  let roll = (m.seed ^ (m.seed >>> 16)) >>> 0;
  const rounds = chestTimes(rulesFor(m)).map(seconds => {
    const opens = seconds * 1000;
    const index = roll % deck.length;
    roll = Math.floor(roll / deck.length);
    return { opens, closes: opens + duration, prize: deck.splice(index, 1)[0] };
  });
  m.cache = { rounds };
}

// Connection handoff interrupts only the affected seat. Already granted
// effects run on match time and survive a pause or a restored checkpoint.
export function interruptCache(m, p) {
  if (!enabled(m)) return;
  const r = current(m);
  if (!r?.holds) return;
  const seat = m.players.indexOf(p);
  r.holds = p ? r.holds.filter(h => h.seat !== seat) : [];
  r.contested = false;
}

function grant(m, r, seat) {
  const p = m.players[seat];
  r.winner = seat;
  r.wonAt = m.time;
  delete r.holds;
  delete r.contested;
  if (r.prize === 'blast') p.blastUntil = m.time + 30000;
  if (r.prize === 'shield') {
    p.cacheShield = 20;
    p.cacheShieldUntil = m.time + 12000;
  }
  if (r.prize === 'boost') r.added = boostMines(m, p.team);
}

// After movement, projectiles, production and all deaths have settled.
// One timer per fixed seat prevents relays, even with simultaneous inputs.
export function tickCache(m) {
  if (!enabled(m) || m.paused || m.result) return;
  for (const p of m.players) {
    if (p.blastUntil <= m.time || !alive(p)) delete p.blastUntil;
    if (p.cacheShieldUntil <= m.time || !alive(p)) {
      delete p.cacheShield;
      delete p.cacheShieldUntil;
    }
  }
  for (const team of Object.values(m.teams)) {
    if (team.cacheBoostUntil <= m.time) delete team.cacheBoostUntil;
  }
  for (const closed of m.cache.rounds) {
    if (closed.holds && m.time >= closed.closes) {
      delete closed.holds;
      delete closed.contested;
    }
  }
  const r = current(m);
  if (!r || r.wonAt || m.time < r.opens) return;
  const here = m.players.filter(p => p.online && alive(p) && !(p.veilUntil > m.time) &&
    p.grounded && Math.abs(p.y - CACHE_SITE.y) < .05 && distance(p) <= CACHE_RADIUS);
  r.contested = here.some(p => p.team !== here[0].team);
  const prior = r.holds || [];
  r.holds = [];
  if (r.contested) return;
  for (const p of here) {
    // A running player still contests. Do not keep starting a fresh timer
    // (and committing a checkpoint) on every 50 ms step through the circle.
    if (p.kx || p.kz || p.movedAt === m.time) continue;
    const seat = m.players.indexOf(p);
    const held = prior.find(h => h.seat === seat);
    r.holds.push(held && Math.hypot(held.x - p.x, held.z - p.z) < .01
      ? held : { seat, x: p.x, z: p.z, since: m.time });
  }
  const ready = r.holds.filter(h => m.time - h.since >= CACHE_HOLD);
  ready.sort((a, b) => a.since - b.since ||
    distance(m.players[a.seat]) - distance(m.players[b.seat]) || a.seat - b.seat);
  if (ready.length) grant(m, r, ready[0].seat);
}

// No future prizes, positions, identities or other players' hold timers.
export function publicCache(m, me) {
  if (!enabled(m) || m.result) return;
  const r = current(m);
  const boostUntil = m.teams[me.team].cacheBoostUntil;
  const v = boostUntil > m.time ? { boostUntil } : {};
  if (!r || (r.wonAt && m.time - r.wonAt >= 2400)) return v.boostUntil ? v : undefined;
  const { opens, closes, prize } = r;
  if (r.wonAt) {
    const winner = m.players[r.winner];
    const who = winner.id === me.id ? 'self' : winner.team === me.team ? 'ally' : 'enemy';
    return { ...v, prize, who, ...(who !== 'enemy' && prize === 'boost' ? { added: r.added } : {}) };
  }
  const mine = r.holds?.find(h => m.players[h.seat].id === me.id);
  return { ...v, opens, closes, prize, contested: !!r.contested, ...(mine ? { since: mine.since } : {}) };
}

export function hasBlast(m, p) {
  return enabled(m) && !m.paused && !m.result && p.online && alive(p) && p.blastUntil > m.time;
}

export function consumeBlast(m, p) {
  if (!hasBlast(m, p)) return false;
  delete p.blastUntil;
  return true;
}

// The projectile advances in 0.15-block substeps. Stop just outside the
// impacted face so that the wall shields the far side but not the near side.
function impact(shot, solid) {
  const c = cell(shot);
  if (!solid(c.x, c.y, c.z) || !shot.aim) return shot;
  const before = add(shot, shot.aim, -.15);
  const hit = ray(before, shot.aim, .15001, solid);
  return add(before, shot.aim, Math.max(0, (hit?.t ?? 0) - .0001));
}

export function detonateCache(m, source, shot, solid) {
  if (!enabled(m) || m.paused || m.result || !source) return [];
  const at = impact(shot, solid);
  // Test every line of sight before removing any cover. A shot already in
  // flight is resolved even if the shooter died in the meantime.
  for (const q of m.players) {
    if (!q.online || !alive(q) || q.team === source.team || q.veilUntil > m.time) continue;
    if (source.blindUntil > m.time && Math.hypot(q.x - source.x, q.z - source.z) > 4) continue;
    const target = { x: q.x, y: q.y + .85, z: q.z };
    const delta = { x: target.x - at.x, y: target.y - at.y, z: target.z - at.z };
    if (dist(at, target) <= 2 && !ray(at, delta, 1, solid)) damage(m, source, q, 20, 'arrow');
  }
  // Only the open-air deck at y=0 is a bridge. Never route this through
  // the wider TNT/fireball blast, which can also dismantle bed defences.
  const deck = [];
  for (let x = Math.ceil(at.x - 2); x <= at.x + 2; x++) {
    for (let z = Math.ceil(at.z - 2); z <= at.z + 2; z++) {
      const c = { x, y: 0, z };
      if (dist(at, c) <= 2 && !ground(x, z, m) && m.blocks[key(c)] === 'cloud') deck.push(c);
    }
  }
  deck.sort((a, b) => dist(at, a) - dist(at, b) || a.x - b.x || a.z - b.z);
  return deck.slice(0, 3).filter(c => breakBlock(m, c).ok);
}
