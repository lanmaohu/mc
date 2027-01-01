import { key, solid } from './board.js';
import { layers } from './construction.js';
import { rulesFor } from './workshopRules.js';

export const DUTIES = Object.freeze({builder:'建筑师',raider:'突击手',guard:'守卫'});
const materials = ['cloud', 'wood', 'stone'];
const bridgeMs = [400, 1200, 2000];
const bedMs = [1500, 2500, 4000];

// A manual block and a repaired block occupy the same shell. Never trust
// a client-supplied bed flag or make a whole bridge as strong as the wall.
const shellTeam = new Map();
for (const [team, shells] of Object.entries(layers)) {
  for (const shell of shells) for (const cell of shell) shellTeam.set(key(cell), team);
}

export function wrapStrength(m, p, item) {
  const index = materials.indexOf(item);
  if (index < 0) return null;
  const shell = layers[p.team][index];
  const total = shell.length;
  const filled = shell.filter(cell => solid(m, cell)).length;
  return {layer:index+1, total, filled, needed:total-filled, held:p.bag[item],
    bedMs:bedMs[index], bridgeMs:bridgeMs[index]};
}

export function blockTime(m, p, kind, cell) {
  if (kind === 'bed') return rulesFor(m).digMs;
  const index = materials.indexOf(kind);
  if (index < 0) return Infinity;
  const owner = cell && shellTeam.get(key(cell));
  const wall = owner && m.teams[owner].bed;
  const ms = wall ? bedMs[index] : bridgeMs[index];
  // Both duty and haste use tenths. Keep the division exact until the
  // single rounding operation at the 50 ms simulation boundary.
  const labor = !wall && p.duty === 'raider' ? 9 : 10;
  const speed = (p.pick ? 2 : 1) * (m.teams[p.team].upgrades.haste ? 13 : 10);
  return Math.ceil(ms * labor / (speed * 50)) * 50;
}

const interval = 90000, warning = 10000;

// Run after ordinary production and before collection. Both sources share
// the generator's cap, arrival queue, tie cursor and full-mine restart rule.
export function addRush(m, mine) {
  const number = Math.floor((m.time + warning) / interval);
  const due = number * interval;
  if (!number || due >= 900000) return;
  if ((m.rush?.number ?? 0) < number) {
    // Don't backfill a missed event on an older, already running checkpoint.
    if (m.time > due) return;
    m.rush = {number, due, issued:false, added:0};
  }
  const e = m.rush;
  if (e.number !== number || e.issued || m.time < e.due) return;
  e.issued = true;
  e.added = Math.min(2, mine.cap - mine.count);
  mine.count += e.added;
  if (mine.count === mine.cap) mine.nextAt = null;
}

export function rushHint(m) {
  const e = m.rush;
  if (!e || m.result) return '';
  const left = e.due - m.time;
  if (!e.issued && left > 0 && left <= warning) {
    return '中岛加矿 +2 绿宝石 · ' + Math.ceil(left / 1000) + ' 秒';
  }
  if (e.issued && left <= 0 && left > -2400) {
    return e.added ? '中岛加矿 +' + e.added + ' 绿宝石' : '中岛矿已满';
  }
  return '';
}
