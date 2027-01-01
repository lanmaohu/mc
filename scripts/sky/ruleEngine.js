import { restored } from '../arcade/feedback.js';
import { MAPS } from './maps.js';
import { damage } from './powers.js';
import { checkCards, EFFECTS } from './workshopCards.js';

const WARNING_MS = 2000;
const LIMIT_MS = 900000;
const ratios = { hp25: 25, hp50: 50, hp75: 75 };
const alive = p => p.online && !p.left && !p.out && !p.eliminated && !p.respawnAt && p.hp > 0 && p.y >= -8;
const describe = (card, applied) => EFFECTS[card.effect].label + (applied ? ' · 已触发' : ' · 无人符合，已跳过');

export function initRuleState(m) {
  if (m.workshop?.format !== 2) return;
  m.ruleState = { seed: m.seed >>> 0, ticks: m.workshop.cards.map(() => 0), warning: null, log: [] };
  for (const p of m.players) {
    p.giantUntil = 0;
    p.maxHp = 100;
    p.speedLayers = {};
    p.speedPct = p.speedUntil = 0;
    p.extra = false;
  }
}

function normalSize(p) {
  if (p.giantUntil) {
    p.maxHp = 100;
    p.hp = Math.ceil(p.hp / 2);
    p.giantUntil = 0;
  }
}

export function clearRuleEffects(m, p) {
  if (!m.ruleState) return;
  normalSize(p);
  p.speedLayers = {};
  p.speedPct = p.speedUntil = p.veilUntil = p.doubleUntil = 0;
  p.extra = p.doubleUsed = false;
}

export function clearRuleState(m) {
  if (!m.ruleState) return;
  m.ruleState.warning = null;
  for (const p of m.players) clearRuleEffects(m, p);
}

// Keep the longest expiry at each legal strength. Dropping a stronger
// boost may reveal a weaker, still active one.
function refreshSpeed(p, time) {
  p.speedPct = p.speedUntil = 0;
  for (const [pct, until] of Object.entries(p.speedLayers)) {
    if (until <= time) delete p.speedLayers[pct];
    else if (Number(pct) > p.speedPct) {
      p.speedPct = Number(pct);
      p.speedUntil = until;
    }
  }
}

export function expireRuleEffects(m) {
  for (const p of m.players) {
    if (p.giantUntil && p.giantUntil <= m.time) normalSize(p);
    if (p.speedUntil) refreshSpeed(p, m.time);
    if (p.doubleUntil <= m.time) p.doubleUntil = 0;
    if (p.veilUntil <= m.time) p.veilUntil = 0;
  }
}

// A warning stores a point, never a player id. Consume it before damage
// so no second pass can hit the same circle or award an old combat tag.
export function strikeLightning(m) {
  const point = m.ruleState.warning;
  if (!point || point.at > m.time) return;
  m.ruleState.warning = null;
  for (const p of m.players) {
    if (!alive(p) || Math.abs(point.y - p.y) > 2 ||
        (point.x - p.x) ** 2 + (point.z - p.z) ** 2 > 4) continue;
    damage(m, null, p, point.amount, 'lightning');
    if (p.hp <= 0) p.lastHit = p.enemyDamage = null;
  }
}

// Each draw depends only on the match seed and this card's own clock.
// The final integer mix spreads consecutive timestamps across seats.
function pick(players, seed, id, tick) {
  let x = seed;
  for (let i = 0; i < id.length; i++) x = Math.imul(x ^ id.charCodeAt(i), 16777619);
  x ^= tick;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  const unit = ((x ^ (x >>> 16)) >>> 0) / 0x100000000;
  return players[Math.floor(unit * players.length)];
}

function eligible(m, card, event, p) {
  if (!alive(p)) return false;
  if (card.target === 'self' && event.actor !== p) return false;
  if (card.target === 'team' && event.actor.team !== p.team) return false;
  if (card.target === 'lost' && event.lost !== p.team) return false;
  if (card.effect === 'lightning' && (!p.grounded || p.veilUntil > m.time || p.protectedUntil > m.time)) return false;
  switch (card.condition) {
    case 'any': return true;
    case 'bed': return m.teams[p.team].bed;
    case 'bedless': return !m.teams[p.team].bed;
    default: return p.hp * 100 <= p.maxHp * ratios[card.condition];
  }
}

function apply(m, p, effects) {
  let heal = 0;
  for (const card of effects) {
    const until = m.time + (card.seconds ?? 0) * 1000;
    switch (card.effect) {
      case 'heal': heal = Math.max(heal, card.amount); break;
      case 'giant':
        if (!p.giantUntil) {
          p.maxHp = 200;
          p.hp *= 2;
        }
        p.giantUntil = Math.max(p.giantUntil, until);
        break;
      case 'speed':
        p.speedLayers[card.amount] = Math.max(p.speedLayers[card.amount] ?? 0, until);
        refreshSpeed(p, m.time);
        break;
      case 'double': p.doubleUntil = Math.max(p.doubleUntil, until); break;
      case 'veil': p.veilUntil = Math.max(p.veilUntil, until); break;
    }
  }
  if (heal) restored(p, heal, m.time);
}

// Eligibility is frozen after deaths/respawns and before ANY grants. The
// event list is frame-local. Effects cannot enqueue further rule events.
export function resolveRules(m, events) {
  const state = m.ruleState;
  let grants;
  function collect(card, event, tick) {
    const candidates = m.players.filter(p => eligible(m, card, event, p));
    if (m.practice) {
      state.log.unshift({ at: m.time, text: describe(card, candidates.length > 0) });
      if (state.log.length > 5) state.log.pop();
    }
    if (!candidates.length) return;
    const targets = card.target === 'random' ? [pick(candidates, state.seed, card.id, tick)] : candidates;
    if (card.effect === 'lightning') {
      const { x, y, z } = targets[0];
      state.warning = { x, y, z, at: m.time + WARNING_MS, amount: card.amount };
      return;
    }
    grants ??= new Map();
    for (const p of targets) {
      if (!grants.has(p)) grants.set(p, []);
      grants.get(p).push(card);
    }
  }

  const cards = m.workshop.cards;
  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    if (card.event === 'timer') {
      const period = card.every * 1000;
      const tick = Math.floor(m.time / period);
      if (tick <= state.ticks[i]) continue;
      state.ticks[i] = tick;
      if (m.time % period === 0) collect(card, null, tick);
    } else {
      for (const event of events) {
        if (event.type === card.event) collect(card, event, ++state.ticks[i]);
      }
    }
  }
  if (grants) for (const [p, effects] of grants) apply(m, p, effects);
}

// Rehydrate the saved simulation exactly or reject it; synthesizing missing
// fields here could repeat a reward, lose a warning or grant an extra jump.
function validSeat(p, cards, time) {
  const deadline = (at, seconds) => Number.isSafeInteger(at) && at % 50 === 0 &&
    (at === 0 || (at > time && at <= time + seconds * 1000));
  const maxDuration = (effect, min = 0) => Math.max(min, ...cards.filter(c => c.effect === effect).map(c => c.seconds));
  if (typeof p.extra !== 'boolean' || !Number.isInteger(p.hp) || p.hp < 0 || p.hp > p.maxHp ||
      p.maxHp !== (p.giantUntil ? 200 : 100) || !deadline(p.giantUntil, maxDuration('giant')) ||
      !deadline(p.veilUntil, maxDuration('veil', 8)) || !deadline(p.doubleUntil, maxDuration('double', 20)) ||
      !p.speedLayers || Array.isArray(p.speedLayers) || typeof p.speedLayers !== 'object') return false;
  if ((p.left || p.out || p.respawnAt || !p.hp) && (p.giantUntil || p.speedPct || p.veilUntil || p.doubleUntil)) return false;
  let top = 0;
  for (const [pct, until] of Object.entries(p.speedLayers)) {
    if (!until || !cards.some(c => c.effect === 'speed' && String(c.amount) === pct && deadline(until, c.seconds))) return false;
    top = Math.max(top, Number(pct));
  }
  return top === p.speedPct && (p.speedLayers[top] ?? 0) === p.speedUntil;
}

export function validRuleState(m) {
  if (m.workshop?.format !== 2) return !Object.hasOwn(m, 'ruleState');
  const cards = checkCards(m.workshop.cards);
  const { time, ruleState: s } = m;
  if (!cards?.length || !s || !Number.isSafeInteger(time) || time < 0 || time > LIMIT_MS || time % 50 ||
      (m.seed !== undefined && !Number.isSafeInteger(m.seed)) || s.seed !== (m.seed >>> 0) ||
      !Array.isArray(s.ticks) || s.ticks.length !== cards.length ||
      !Array.isArray(s.log) || s.log.length > (m.practice ? 5 : 0) ||
      !Array.isArray(m.players) || !m.players.every(p => p && validSeat(p, cards, time))) return false;
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i], n = s.ticks[i];
    if (!Number.isSafeInteger(n) || n < 0 || n > m.players.length * (time / 50)) return false;
    if (c.event === 'timer') {
      const period = c.every * 1000;
      if (n > Math.floor(time / period) || n < Math.floor((time - (m.result ? 50 : 0)) / period)) return false;
    }
  }
  if (!s.log.every(entry => Number.isInteger(entry?.at) && Object.keys(entry).length === 2 && entry.at >= 0 && entry.at <= time &&
      cards.some(c => entry.text === describe(c, true) || entry.text === describe(c, false)))) return false;
  if (s.warning === null) return true;
  const card = cards.find(c => c.effect === 'lightning');
  if (!card || !s.warning || m.result) return false;
  const { at, amount, x, y, z } = s.warning, bounds = MAPS.palace.bounds;
  return Object.keys(s.warning).length === 5 && [x, y, z].every(Number.isFinite) &&
    Math.abs(x) <= bounds.x && Math.abs(z) <= bounds.z && y >= .5 && y <= bounds.height + .5 &&
    amount === card.amount && at > time && at <= time + WARNING_MS &&
    at === s.ticks[cards.indexOf(card)] * card.every * 1000 + WARNING_MS && at > WARNING_MS;
}
