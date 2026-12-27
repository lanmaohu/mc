import { BASES } from '../sky/board.js';
import { catalog, NAMES, quote } from '../sky/economy.js';
import { chestPoint, PINGS, trapsAllowed, trapQuote, TRAPS } from '../sky/tactics.js';

const TABS = { stars: '★ 常用', blocks: '建筑', arms: '武器', armor: '防御', items: '道具', team: '团队' };
const DEFAULTS = ['cloud', 'wood', 'stone', 'sword', 'arrow', 'heal'];
const retention = it => it.keep ? '阵亡保留' : '阵亡清空';
const row = s => '<div class="ca-row">' + s + '</div>';
const line = s => '<div class="ca-line">' + s + '</div>';
const chosen = v => v ? 'chosen' : '';
const close = btn => btn('close', '继续游戏');
const menu = btn => btn('market/list', '‹ 商店');

function category(it) {
  if (it.team) return 'team';
  if (it.slot === 'armor') return 'armor';
  if (['cloud', 'wood', 'stone', 'pick'].includes(it.id)) return 'blocks';
  if (['sword', 'bow', 'arrow'].includes(it.id)) return 'arms';
  return 'items';
}

function state(a) {
  const m = a.m;
  if (a.market?.game === m.id && a.market) return a.market;
  const key = 'cloud.arcade.favorites.' + m.me.id + '.' + m.variant + '.' + m.size;
  const ids = catalog(m).map(it => it.id);
  let stars = [...DEFAULTS];
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(saved)) stars = [...new Set(saved.filter(k => ids.includes(k)))].slice(0, 6);
  } catch { /* The current session can still use favorites without storage. */ }
  return a.market = { game: m.id, tab: 'stars', panel: 'list', box: 'private', ore: 'iron', key, stars };
}

function saveStars(s) {
  try { localStorage.setItem(s.key, JSON.stringify(s.stars)); } catch { /* Session only. */ }
}

function funds(p) {
  return '<div class="ca-funds">' + Object.entries(NAMES).map(([k, name]) =>
    '<span>' + name + ' <b>' + p.bag[k] + '</b></span>').join('') + '</div>';
}

function trapItems(a, btn) {
  const { m } = a, slots = m.tactics?.traps || [];
  const order = slots.map(k => TRAPS[k].name).join(' → ') || '空';
  return '<h3>基地陷阱　' + slots.length + ' / 3</h3>' +
    line(order + '<small>按顺序触发一次 · 同一敌人须离岛并间隔 10 秒</small>') +
    '<div class="ca-products">' + Object.entries(TRAPS).map(([id, it]) => {
      const q = trapQuote(m, m.me, id, slots);
      return btn('market/trap/' + id, it.name + '　' + it.price + ' 钻石<small>' + it.effect +
        '</small><strong>' + (q.reason || '点击布置') + '</strong>', '', !q.ok || !!a.pending);
    }).join('') + '</div>';
}

function browse(a, s, btn) {
  const { m } = a, p = m.me;
  const tabs = '<div class="ca-market-tabs">' + Object.entries(TABS).map(([id, text]) =>
    btn('market/tab/' + id, text, chosen(id === s.tab), id === 'team' && !trapsAllowed(m))).join('') + '</div>';
  let content = '';
  if (s.tab === 'stars') {
    content += '<div class="ca-funds"><span>常用 ' + s.stars.length + ' / 6</span>' + btn('market/defaults', '恢复默认') + '</div>';
    if (!s.stars.length) content += line('从其他分栏选择商品，点 ☆ 加入常用。');
  } else if (s.tab === 'team' && trapsAllowed(m)) content += trapItems(a, btn) + '<h3>共享强化</h3>';
  const products = catalog(m).map(it => {
    const favorite = s.stars.includes(it.id);
    const visible = s.tab === 'stars' ? favorite : s.tab === category(it);
    const q = quote(m, p, it.id, BASES[p.team].shop);
    const label = it.name + (it.qty > 1 ? ' × ' + it.qty : '') +
      '<small>' + it.price + ' ' + NAMES[it.currency] + ' / 组 · ' + retention(it) +
      '</small><strong>' + (q.reason || '选择数量 ›') + '</strong>';
    return '<div' + (visible ? '' : ' hidden') + '>' + btn('buy/' + it.id, label, '', !!a.pending) +
      btn('market/star/' + it.id, (favorite ? '★' : '☆') + '<span class="ca-sr">' +
        (favorite ? '移出' : '加入') + '常用 · ' + it.name + '</span>', favorite ? 'ca-star' : '') + '</div>';
  }).join('');
  content += '<div class="ca-products">' + products + '</div>';
  if (s.tab === 'blocks' || s.tab === 'stars') content += row(btn('wrap/cloud', '预览包床 ›'));
  return { title: '肥鱼商店', body: funds(p) + tabs + content,
    foot: close(btn) + btn('market/box', '箱子') + (m.size === 2 ? btn('market/pings', '标记') : '') };
}

function details(a, s, btn) {
  const { m } = a, p = m.me;
  const q = quote(m, p, s.item, BASES[p.team].shop, s.count);
  const it = q.item, currency = NAMES[it.currency];
  const counts = [1, 2, 4].map(n => btn('market/count/' + n, n + ' 组', chosen(n === s.count),
    n > 1 && !!(it.team || it.slot))).join('');
  const total = it.price * s.count + ' ' + currency;
  return { title: '确认购买 · ' + it.name, body: funds(p) +
    line(it.description + '<small>每组 ' + it.qty + ' 件 · 单价 ' + it.price + ' ' + currency + ' · ' + retention(it) + '</small>') +
    row(counts + btn('market/count/max', '最大 ' + q.max + ' 组', '', !q.max)) +
    line(s.count + ' 组，共 ' + s.count * it.qty + ' 件　<strong>总计 ' + total + '</strong>' +
      '<small>' + (q.reason || '支付后剩余 ' + (p.bag[it.currency] - q.cost) + ' ' + currency) + '</small>'),
    foot: menu(btn) + btn('market/pay', a.pending ? '等候回执' : '支付 ' + total, 'gold', !q.ok || !!a.pending) };
}

function chest(a, s, btn) {
  const { m } = a, p = m.me, location = chestPoint(p.team);
  const nearby = Math.hypot(p.x - location.x, p.y - location.y, p.z - location.z) <= 3;
  const box = m.tactics?.[s.box + 'Box'] || {};
  const held = p.bag[s.ore], stored = box[s.ore] || 0;
  const options = Object.entries(NAMES).map(([id, label]) => btn('market/ore/' + id,
    label + '<small>' + (box[id] || 0) + ' / 128</small>', chosen(id === s.ore))).join('');
  const move = (key, text, n) => btn('market/' + key + '/' + n, text + ' ' + n, '', n < 1 || !!a.pending || !nearby);
  return { title: '基地资源箱', body: funds(p) + row(btn('market/box/private', '私人箱', chosen(s.box === 'private')) +
      (m.size === 2 ? btn('market/box/team', '团队箱', chosen(s.box === 'team')) : '')) +
    line('箱内资源阵亡保留，终局清空。' + (nearby ? '' : '<small>请靠近自家商人旁的箱子，距离不超过 3 格。</small>')) +
    '<div class="ca-market-ores">' + options + '</div>' +
    row(move('store', '存入', stored === 128 || !held ? 0 : 1) + move('store', '最多存', Math.min(held, 128 - stored)) +
      move('take', '取出', stored ? 1 : 0) + move('take', '全部取', stored)),
    foot: menu(btn) + close(btn) };
}

function signals(a, btn) {
  const { m } = a;
  const wait = Math.ceil(((m.tactics?.nextPing || 0) - m.time) / 1000);
  const alone = !m.players.some(p => p.id !== m.me.id && p.team === m.me.team && !p.left);
  return { title: '队伍标记', body: line(alone ? '没有在场队友' : wait > 0 ? wait + ' 秒后可再发' : '仅队友可见 · 保留 5 秒') +
    row(Object.entries(PINGS).map(([k, text]) => btn('market/ping/' + k, text, '', alone || wait > 0 || !!a.pending)).join('')),
    foot: menu(btn) + close(btn) };
}

export function marketSheet(a, btn) {
  const s = state(a);
  if (s.panel === 'details') return details(a, s, btn);
  if (s.panel === 'box') return chest(a, s, btn);
  if (s.panel === 'pings') return signals(a, btn);
  return browse(a, s, btn);
}

export function marketClick(a, key) {
  const [cmd, op, id] = key.split('/');
  if (a.m?.mode !== 'bed' || a.m.result || !['buy', 'market', 'gear', 'shop'].includes(cmd)) return false;
  const s = state(a);
  if (cmd === 'shop' || cmd === 'gear') { s.panel = 'list'; return false; }
  if (cmd === 'buy') {
    s.panel = 'details'; s.item = op; s.count = 1;
  } else if (op === 'pay') {
    // Leave the confirmation state before dispatch. Even an immediate ack
    // cannot turn two taps on a single confirmation into distinct purchases.
    if (s.panel !== 'details' || a.pending) return true;
    s.panel = 'list';
    a.action('buy', { item: s.item, n: s.count });
  } else if (op === 'count') {
    s.count = id === 'max' ? quote(a.m, a.m.me, s.item, BASES[a.m.me.team].shop).max || 1 : Number(id);
    a.paint(); return true;
  } else if (op === 'star' || op === 'defaults') {
    if (op === 'defaults') s.stars = [...DEFAULTS];
    else if (s.stars.includes(id)) s.stars = s.stars.filter(k => k !== id);
    else if (s.stars.length < 6) s.stars.push(id);
    else a.toast('常用已满，请先移出一件商品');
    saveStars(s);
    a.paint(); return true;
  } else if (op === 'tab') s.tab = id;
  else if (op === 'ping' || op === 'trap') {
    if (a.pending) return true;
    a.action(op, { item: id });
    if (op === 'ping') a.close();
    return true;
  } else if (op === 'ore') s.ore = id;
  else if (op === 'store' || op === 'take') {
    if (!a.pending) a.action('chest', { item: s.ore, origin: op, target: s.box, n: Number(id) });
    return true;
  } else {
    s.panel = op;
    if (op === 'box' && id) s.box = id;
  }
  a.setPage('shop');
  return true;
}
