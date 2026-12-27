// All operations act on one serializable match draft. Persist the draft and
// its receipt together before publishing the transaction to the buyer.
const STOCK = [
  ['cloud', '阵营云块', 4, 'iron', 16, 128, '搭桥，基础镐 0.4 秒拆除'],
  ['wood', '云木', 4, 'gold', 8, 128, '防御层，基础镐 1.2 秒拆除'],
  ['stone', '云石', 12, 'iron', 12, 128, '防御层，基础镐 2 秒拆除'],
  ['pick', '铁镐', 4, 'gold', 1, 1, '搭建块挖掘时间减半', 'pick', 1],
  ['sword', '强化近战', 7, 'gold', 1, 1, '近战提升至 30 点', 'sword', 1],
  ['ironArmor', '铁甲', 2, 'diamond', 1, 1, '战斗减伤 20%', 'armor', 1],
  ['diamondArmor', '钻石甲', 4, 'emerald', 1, 1, '战斗减伤 40%', 'armor', 2],
  ['bow', '弓', 12, 'gold', 1, 1, '蓄力 1 秒，箭另购', 'bow', true],
  ['arrow', '箭', 2, 'gold', 8, 128, '每射一支消耗一支'],
  ['tnt', 'TNT', 4, 'gold', 1, 4, '点燃后 2.5 秒炸桥破防'],
  ['heal', '恢复药水', 1, 'emerald', 1, 4, '连续喝 3 秒回 30 点生命'],
  ['fireball', '火焰弹', 30, 'iron', 1, 2, '摧毁云块和云木，可反弹一次'],
  ['veil', '短隐药水', 2, 'emerald', 1, 2, '连续喝 3 秒，隐身 8 秒'],
  ['double', '二段跳药水', 2, 'emerald', 1, 2, '连续喝 3 秒，二段跳 20 秒'],
  ['pearl', '回云珠', 4, 'emerald', 1, 2, '原地引导 1.5 秒回到基地'],
].map(([id, name, price, currency, qty, cap, description, slot, level]) => ({
  id, name, price, currency, qty, cap, description, ...(slot ? { slot, level } : {}),
  keep: slot === 'armor' || slot === 'pick',
}));

const UPGRADES = [
  ['sharp', '锋利', 4, '近战伤害提高 20%'],
  ['protection', '保护', 4, '战斗额外减伤 10%'],
  ['haste', '急迫', 2, '搭建块挖掘速度提高 30%'],
  ['factory', '资源工厂', 4, '新周期起铁金产速翻倍'],
  ['alarm', '入侵警报', 1, '敌人进入基地时通知全队'],
  ['aura', '治疗光环', 3, '自家岛面每秒回 2 点生命'],
].map(([id, name, price, description]) => ({
  id, name, price, currency: 'diamond', qty: 1, cap: 1, description, keep: true, team: true,
}));

export const NAMES = { iron: '铁', gold: '金', diamond: '钻石', emerald: '绿宝石' };
const ORES = {
  iron: { cap: 32, interval: 1000 },
  gold: { cap: 12, interval: 6000 },
  diamond: { cap: 4, interval: 20000, speedAt: 180000, faster: 15000 },
  emerald: { cap: 4, interval: 30000, speedAt: 360000, faster: 20000 },
};

export function catalog(m) {
  const stock = m.variant === 'magic' ? STOCK : STOCK.slice(0, 11);
  return m.size === 2 || m.variant === 'magic' ? [...stock, ...UPGRADES] : [...stock];
}

export function kit(p) {
  p.bag = {
    iron: 0, gold: 0, diamond: 0, emerald: 0,
    cloud: 16, wood: 0, stone: 0, tnt: 0, arrow: 0, heal: 0,
    fireball: 0, veil: 0, double: 0, pearl: 0,
  };
  p.slowUntil = p.weakUntil = p.blindUntil = 0;
  p.bow = false;
  p.sword = 0;
  p.pick ??= 0;
  p.armor ??= 0;
  return p;
}

function canAct(p) {
  return !p.left && !p.out && !p.respawnAt && p.hp > 0 && p.y >= -8;
}

function distance(p, q) {
  return Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
}

// shop is the authoritative BASES[p.team].shop, never client coordinates.
export function quote(m, p, id, shop, groups = 1) {
  const item = catalog(m).find(goods => goods.id === id);
  if (!item) return { ok: false, reason: '本局未开放该商品' };
  const { slot, price, currency, qty, cap } = item;
  const held = item.team ? Number(!!m.teams[p.team].upgrades[id])
    : slot ? Number(p[slot] >= item.level) : p.bag[id];
  // Maximum is a concrete number shown at confirmation. Never silently shrink
  // an order if balances, loadout or available space changed in the meantime.
  const max = Math.max(0, Math.min(Math.floor((cap - held) / qty), Math.floor(p.bag[currency] / price)));
  const valid = Number.isSafeInteger(groups) && groups > 0 && ([1, 2, 4].includes(groups) || groups === max);
  const cost = valid ? groups * price : 0;
  const shortage = Math.max(0, cost - p.bag[currency]);
  let reason;
  if (!valid) reason = '组数已变化，请重新选择';
  else if (m.result || m.paused) reason = '对局未进行';
  else if (!canAct(p)) reason = '阵亡或离场后无法购买';
  else if (!shop || (shop.team && shop.team !== p.team)
    || !(distance(p, shop) <= 3)) reason = '请靠近自家肥鱼商人';
  else if (groups > 1 && (slot || item.team)) reason = '此商品只能购买一件';
  else if (held + qty * groups > cap) {
    if (item.team) reason = '队友已购买';
    else if (slot) reason = '已有同级或更好的装备';
    else reason = '背包放不下整组';
  } else if (shortage > 0) reason = '还差 ' + shortage + ' ' + NAMES[currency];
  return { ok: !reason, ...(reason ? { reason } : {}), item, held, shortage, cost, groups, max };
}

export function buy(m, p, id, requestId, shop, matchId = m.id, groups = 1) {
  if (matchId !== m.id || !(Number.isSafeInteger(requestId) && requestId >= 0
    || typeof requestId === 'string' && requestId.length > 0 && requestId.length <= 128)) {
    return { ok: false, reason: '购买请求已过期或编号无效' };
  }
  const key = JSON.stringify([p.id, requestId]);
  const receipt = m.shopReceipts?.[key];
  if (receipt) return receipt.id === id && (receipt.groups ?? 1) === groups ? receipt : { ok: false, reason: '请求编号已用于其他商品' };

  const offer = quote(m, p, id, shop, groups);
  if (!offer.item) return offer;
  const { currency, slot, level, qty, team } = offer.item;
  if (offer.ok) {
    p.bag[currency] -= offer.cost;
    if (team) m.teams[p.team].upgrades[id] = true;
    else if (slot) p[slot] = level;
    else p.bag[id] += qty * groups;
  }
  const result = {
    id, requestId, groups, ok: offer.ok, currency, balance: p.bag[currency],
    ...(offer.ok ? { qty: qty * groups, cost: offer.cost } : { reason: offer.reason }),
  };
  m.shopReceipts ??= {};
  m.shopReceipts[key] = result;
  return result;
}

export function digTime(m, p, kind) {
  if (kind === 'bed') return 2500;
  if (!['wood', 'stone', 'cloud'].includes(kind)) return Infinity;
  const base = { cloud: 400, wood: 1200, stone: 2000 }[kind];
  const factor = (p.pick ? 2 : 1) * (m.teams[p.team].upgrades.haste ? 1.3 : 1);
  return Math.ceil(base / factor / 50) * 50;
}

export function makeMines(sites) {
  return sites.map(site => ({
    ...site, count: 0, cap: ORES[site.kind].cap, nextAt: ORES[site.kind].interval,
    arrivals: [], last: null,
  }));
}

function period(m, mine, start) {
  const ore = ORES[mine.kind];
  if (mine.team && m.teams[mine.team].upgrades.factory) return ore.interval / 2;
  return start >= ore.speedAt ? ore.faster : ore.interval;
}

// Arrival times and the tie-break cursor are part of the checkpoint. A
// competitor who stays on the generator keeps their place in the queue.
function collect(m, mine, picked) {
  const nearby = [];
  for (const p of m.players) {
    if (!canAct(p)) continue;
    const d = distance(p, mine);
    if (d <= 1.5) {
      const prior = mine.arrivals.find(a => a.id === p.id);
      nearby.push({ p, d, at: prior?.at ?? m.time });
    }
  }
  mine.arrivals = nearby.map(({ p, at }) => ({ id: p.id, at }));
  if (!nearby.length || !mine.count) return;
  nearby.sort((a, b) => a.at - b.at || a.d - b.d);
  const first = nearby[0];
  const ties = nearby.filter(a => a.at === first.at && a.d === first.d);
  let i = (ties.findIndex(a => a.p.id === mine.last) + 1) % ties.length;
  while (mine.count > 0) {
    const p = ties[i].p;
    p.bag[mine.kind]++;
    mine.count--;
    mine.last = p.id;
    picked.push({ id: p.id, mine: mine.id, kind: mine.kind });
    i = (i + 1) % ties.length;
  }
  if (mine.nextAt === null) mine.nextAt = m.time + period(m, mine, m.time);
}

export function mineTick(m) {
  const picked = [];
  if (m.paused || m.result) return picked;
  for (const mine of m.mines) {
    // Use the scheduled completion time, not the polling time. If the mine
    // was full there is no production debt, even after a long absence.
    while (mine.nextAt !== null && mine.nextAt <= m.time) {
      const due = mine.nextAt;
      mine.count++;
      mine.nextAt = mine.count >= mine.cap ? null : due + period(m, mine, due);
    }
    collect(m, mine, picked);
  }
  return picked;
}
