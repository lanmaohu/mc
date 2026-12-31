import { BASES, ground } from './board.js';
import { NAMES, buy } from './economy.js';

export const TRAPS = {
  ice: { name: '冰冻', price: 2, field: 'slowUntil', duration: 4000, effect: '移动减速 50% · 4 秒' },
  blind: { name: '失明', price: 3, field: 'blindUntil', duration: 3000, effect: '缩小外围视野 · 3 秒' },
  weak: { name: '虚弱', price: 3, field: 'weakUntil', duration: 5000, effect: '近战和弓伤降低 30% · 5 秒' },
};
export const PINGS = { home: '守家', attack: '进攻', diamond: '抢钻石', help: '求援', enemy: '敌人偷家',
  north: '北钻岛', center: '中岛', south: '南钻岛' };
export const trapsAllowed = m => m.size === 2 || m.variant === 'magic';
export function chestPoint(team) {
  const shop = BASES[team].shop;
  return { ...shop, x: shop.x + Math.sign(shop.x) };
}

const emptyBox = () => ({ iron: 0, gold: 0, diamond: 0, emerald: 0 });
const near = (p, q) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) <= 3;
const living = p => !p.left && !p.out && !p.eliminated && !p.respawnAt && p.hp > 0 && p.y >= -8;
const deny = reason => ({ ok: false, reason });
const success = message => ({ ok: true, message });
const teammate = (m, p) => m.players.find(q => q.id !== p.id && q.team === p.team && !q.left);

// An order belongs to this pair of lives and this connection only. A
// restored or replaced seat must never resume a cached steering command.
function activeOrder(m, caller, bot) {
  const order = bot?.order;
  return order && !m.result && m.time < order.until &&
    caller?.ping?.until === order.until && caller.ping.item === order.item &&
    caller.id === order.caller && caller.online && bot.online && living(caller) && living(bot) &&
    order.life === caller.deaths && order.botLife === bot.deaths &&
    order.epoch === (caller.buildEpoch || 0) && order.botEpoch === (bot.buildEpoch || 0);
}

export function invalidateOrders(m) {
  if (m.mode !== 'bed' || m.practice !== 'ally') return;
  for (const bot of m.players) {
    if (!bot.bot || !bot.order) continue;
    const caller = m.players.find(p => p.id === bot.order.caller);
    if (activeOrder(m, caller, bot)) continue;
    if (caller?.ping?.until === bot.order.until) delete caller.ping;
    delete bot.order;
    if (bot.ai) bot.ai.next = 0;
  }
}

function transfer(m, p, { target, origin, item, n }) {
  if (!near(p, chestPoint(p.team))) return deny('请靠近自家商人旁的箱子');
  if (target !== 'private' && !(target === 'team' && m.size === 2)) return deny('本局没有这个箱子');
  if (!Object.hasOwn(NAMES, item) || !['store', 'take'].includes(origin)
      || !Number.isInteger(n) || n < 1 || n > 128) return deny('请选择要存取的资源和数量');
  const owner = target === 'private' ? p : m.teams[p.team];
  const box = owner.chest ?? emptyBox();
  const store = origin === 'store';
  const [from, to] = store ? [p.bag, box] : [box, p.bag];
  if (from[item] < n) return deny('资源不足，请重新选择数量');
  if (store && box[item] + n > 128) return deny('箱内每类最多存放 128 个');
  from[item] -= n;
  to[item] += n;
  owner.chest = box;
  return success((store ? '已存入 ' : '已取出 ') + n + ' ' + NAMES[item]);
}

export function trapQuote(m, p, id, slots) {
  if (!trapsAllowed(m) || !Object.hasOwn(TRAPS, id)) return deny('本局未开放该陷阱');
  if (!near(p, BASES[p.team].shop)) return deny('请靠近自家肥鱼商人');
  if (slots.includes(id)) return deny('已布置');
  if (slots.length >= 3) return deny('陷阱已满');
  const shortage = TRAPS[id].price - p.bag.diamond;
  if (shortage > 0) return deny('还差 ' + shortage + ' 钻石');
  return { ok: true };
}

// Called inside action's sequence/receipt gate. Never trust a client-supplied
// price, team id, shop position, amount held in a chest or other player's id.
export function tacticalAction(m, p, a) {
  if (m.result || m.paused || !living(p) || p.online === false) return deny('现在无法操作');
  switch (a.type) {
    case 'buy': {
      const seq = String(a.seq);
      const result = buy(m, p, a.item, seq, BASES[p.team].shop, m.id, a.n);
      // The bounded seat ledger includes this operation and survives reconnect.
      if (m.shopReceipts) delete m.shopReceipts[JSON.stringify([p.id, seq])];
      return result.ok ? success('购买成功 · 获得 ' + result.qty + ' 件') : result;
    }
    case 'chest': return transfer(m, p, a);
    case 'ping': {
      const ally = teammate(m, p);
      if (m.size !== 2 || !ally) return deny('没有在场队友');
      if (!Object.hasOwn(PINGS, a.item)) return deny('请选择队伍标记');
      if (p.nextPing > m.time) return deny('每 2 秒可标记一次');
      const order = m.practice === 'ally' && ally.bot && !p.bot;
      if (order && (!living(ally) || !ally.online)) {
        return deny(ally.respawnAt ? '队友正在复活，请稍后再发' : '队友已出局');
      }
      p.nextPing = m.time + 2000;
      p.ping = { item: a.item, text: PINGS[a.item], until: m.time + 5000 };
      if (order) {
        if (ally.order && ally.ai) ally.ai.next = 0;
        ally.order = {
          caller:p.id, seq:a.seq, item:a.item, until:p.ping.until, life:p.deaths, botLife:ally.deaths,
          epoch:p.buildEpoch || 0, botEpoch:ally.buildEpoch || 0,
        };
      }
      return success('已通知队友 · ' + p.ping.text);
    }
    case 'trap': {
      if (a.n !== undefined && a.n !== 1) return deny('一次只能布置一个陷阱');
      const t = m.teams[p.team];
      const offer = trapQuote(m, p, a.item, t.traps || []);
      if (!offer.ok) return offer;
      p.bag.diamond -= TRAPS[a.item].price;
      (t.traps ??= []).push(a.item);
      return success('已布置' + TRAPS[a.item].name + '陷阱');
    }
    default: return deny('当前操作不可用');
  }
}

export function tickTactics(m) {
  if (m.result || m.paused) return;
  invalidateOrders(m);
  // Even a blocked entry consumes the boundary crossing. Waiting on the
  // island or buying a trap with an enemy already inside cannot re-trigger.
  for (const p of m.players) {
    if (p.ping?.until <= m.time) delete p.ping;
    const island = living(p) && ground(p.x, p.z, m);
    const base = island && island !== p.team && m.teams[island];
    const entered = base && p.intruding !== island;
    p.intruding = base ? island : null;
    if (!entered || !base.traps?.length || base.nextTrap > m.time || p.trapImmuneUntil > m.time) continue;
    const trap = TRAPS[base.traps.shift()];
    base.nextTrap = m.time + 4000;
    p.trapImmuneUntil = m.time + 10000;
    p[trap.field] = m.time + trap.duration;
    base.trigger = { text: trap.name + '陷阱触发', until: m.time + 2500 };
  }
}

export function tacticView(m, p) {
  if (m.result || p.left) return {};
  const t = m.teams[p.team];
  const ally = teammate(m, p), ping = ally?.ping;
  const order = activeOrder(m, p, ally) && ally.order;
  return {
    privateBox: { ...(p.chest ?? emptyBox()) },
    teamBox: m.size === 2 ? { ...(t.chest ?? emptyBox()) } : null,
    traps: [...(t.traps || [])],
    ping: ping?.until > m.time ? { text: ping.text, until: ping.until } : null,
    pingSite: ping?.until > m.time ? ping.item : undefined,
    orderAck: order?.text ? {item:order.item, text:order.text, until:order.until} : undefined,
    trigger: t.trigger?.until > m.time ? t.trigger.text : '',
    nextPing: p.nextPing || 0,
    slowUntil: p.slowUntil || 0, blindUntil: p.blindUntil || 0, weakUntil: p.weakUntil || 0,
  };
}

export function clearTactics(m) {
  for (const p of m.players) {
    delete p.ping;
    delete p.order;
    delete p.chest;
  }
  for (const t of Object.values(m.teams)) {
    delete t.chest;
    delete t.traps;
    delete t.trigger;
  }
}
