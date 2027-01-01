import { rulesFor } from '../sky/workshopRules.js';
import { BASES } from '../sky/board.js';
import { bastionQuote, DEFENSE_COST, isShielded, TOWER_HP, TOWER_RANGE, WINGS } from '../sky/bastion.js';
import { trapQuote, TRAPS } from '../sky/tactics.js';

const seconds = ms => Math.ceil(Math.max(0, ms) / 1000) + '秒';
const art = paths => '<svg aria-hidden="true" viewBox="0 0 24 24" shape-rendering="crispEdges">' + paths + '</svg>';
const towerArt = art('<path fill="#7996b7" d="M3 1h4v4h3V1h4v4h3V1h4v7h-2v11h2v4H3v-4h2V8H3z"/>' +
  '<path fill="#bde4ff" d="M3 1h3v4h4V1h3v4h4V1h3v6H3zM6 9h2v10H6z"/>' +
  '<path fill="#28415f" d="M3 7h18v2H3zM9 12h6v5H9zM4 18h16v2H4z"/><path fill="#ffcd5b" d="M10 13h4v2h-4z"/>');
const iceArt = art('<path fill="#6c9afb" d="M12 1h9l-7 9h6L6 24l3-11H4z"/>' +
  '<path fill="#b6f4ff" d="M12 1h6l-7 10h5L8 20l3-9H7z"/>');
const shieldArt = art('<path fill="#7190ec" d="M3 3h6V1h6v2h6v11h-3v4h-3v3h-2v2h-2v-2H9v-3H6v-4H3z"/>' +
  '<path fill="#8aeaff" d="M5 5h5V3h4v2h5v8h-3v3h-2v2h-4v-2H8v-3H5z"/><path fill="#fff" d="M7 6h4v2H9v4H7z"/>');

export function bastionPanel(a, btn) {
  const rules = rulesFor(a.m);
  const { m } = a, p = m.me, base = m.bastion[p.team], t = base.tower;
  const waiting = !!a.pending || !!a.hold || m.paused || m.stage !== 'play';
  const ready = base.towerAt > m.time ? seconds(base.towerAt - m.time) : '';
  const slots = m.tactics?.traps || [], ice = trapQuote(m, p, 'ice', slots);
  const shield = bastionQuote(m, p, 'shield');
  const shieldText = isShielded(m, p.team) ? '生效中 ' + seconds(base.shieldUntil - m.time)
    : base.shieldAt > m.time ? '冷却 ' + seconds(base.shieldAt - m.time)
    : shield.reason || DEFENSE_COST.shield + ' 钻石开启';
  const iceText = slots.includes('ice') ? '已布置' : ice.reason || TRAPS.ice.price + ' 钻石布置';
  let hint = '';
  const positions = Object.keys(WINGS).map(wing => {
    const q = bastionQuote(m, p, wing);
    const blocked = q.reason === '塔位有障碍';
    const state = t ? (t.wing === wing ? '已建' : '已满') : ready ? '待重建'
      : blocked ? '有障碍' : DEFENSE_COST[wing] + ' 钻石';
    if (blocked) hint = '请移开方块或让出塔位';
    else if (q.reason && !hint) hint = q.reason;
    return btn('market/bastion/' + wing, WINGS[wing] + ' · ' + state, q.ok ? 'gold' : '', !q.ok || waiting);
  }).join('');
  if (t) hint = WINGS[t.wing] + '生命 ' + t.hp + ' / ' + TOWER_HP;
  if (ready) hint = ready + '后可重建';
  const result = t ? '<div class="ca-fort-built">' + WINGS[t.wing] + '已建 · 全队共用一座。被拆后 30 秒可重建。</div>' : '';
  const queue = slots.map(k => TRAPS[k].name).join(' → ') || '空';
  const status = a.hold ? '等待连接恢复' : a.pending ? '已提交，等待回执' : '';
  const body = '<section class="ca-fort"><div class="ca-fort-main">' +
    '<div class="ca-fort-title"><b>选择箭塔位置　' + (t ? 1 : 0) + ' / 1</b><strong>持有 ' + p.bag.diamond + ' 钻石</strong></div>' +
    '<div class="ca-fort-sites"><div>' + towerArt + '<b>自动箭塔</b><small>射程 ' + TOWER_RANGE + ' 格</small></div>' +
    '<div>' + positions + (hint ? '<small>' + hint + '</small>' : '') + '</div></div>' +
    '<small>60 生命 · 每 ' + rules.towerIntervalMs/1000 + ' 秒射击一次 · 伤害 ' + rules.towerDamage + ' 点。用方块挡箭，绕到另一翼用近战或弓拆塔。</small></div>' +
    result + (status ? '<strong role="status">' + status + '</strong>' : '') +
    '<div class="ca-fort-pair"><div><b>' + iceArt + '冰冻陷阱</b><span>移动减速 50%<br>持续 4 秒</span>' +
    btn('market/trap/ice', iceText, '', !ice.ok || waiting) + '</div><div><b>' + shieldArt +
    '床盾</b><span>阻止拆床 8 秒<br>冷却 60 秒</span>' +
    btn('market/bastion/shield', shieldText, '', !shield.ok || waiting) + '</div></div>' +
    '<div class="ca-fort-tip">箭塔看不见隐身者。床盾只保护床，护床方块仍能拆。' + rules.bedMinute + ' 分钟时床照常消失，箭塔同时停机。</div>' +
    '<div class="ca-fort-queue">基地陷阱 ' + slots.length + ' / 3　' + queue +
    '<small>按顺序触发。进入「团队」还能布置失明与虚弱陷阱。</small></div></section>';
  return { title: '神通商店 · 基地防御', body,
    foot: btn('market/list', '‹ 商店') + btn('market/tab/team', '团队 · 全部陷阱') };
}

export function shieldStatus(m) {
  if (!m.bastion || m.result || m.stage === 'interval') return '';
  return ['red', 'blue'].map(team => isShielded(m, team) ?
    (team === 'red' ? '　红床盾 ' : '　蓝床盾 ') + seconds(m.bastion[team].shieldUntil - m.time) : '').join('');
}

const colors = { red: 0xff674b, blue: 0x4484ff };
function tower(view, t, team) {
  const { x, z } = t, color = colors[team];
  view.circle({ x, z, radius: TOWER_RANGE }, color, .565);
  view.box(x, .75, z, 0x516580, .99, .5, .99);
  view.box(x, 1.94, z, 0x91b5d3, .86, 1.91, .86);
  view.box(x, 1, z, color, .96, .17, .96);
  view.box(x, 2.79, z, 0x2f4767, .99, .21, .99);
  view.box(x, 3, z, 0xc0e4f9, .99, .27, .99);
  for (const a of [-1, 1]) {
    for (const b of [-1, 1]) view.box(x + a * .34, 3.3, z + b * .34, 0x92afce, .3, .36, .3);
    view.box(x + a * .435, 2.22, z, 0x223756, .04, .46, .48);
    view.box(x + a * .46, 2.25, z, 0xffc960, .04, .15, .26);
    view.box(x, 2.22, z + a * .435, 0x223756, .48, .46, .04);
    view.box(x, 2.25, z + a * .46, 0xffc960, .26, .15, .04);
  }
  view.label(x, 4, z, (team === 'red' ? '红' : '蓝') + WINGS[t.wing] + '箭塔 ' + t.hp + '/' + TOWER_HP, .51);
}

export function drawBastion(view, m) {
  if (!m.bastion || m.result || m.stage === 'interval') return;
  for (const team of ['red', 'blue']) {
    const base = m.bastion[team];
    if (base.tower) tower(view, base.tower, team);
    if (!isShielded(m, team)) continue;
    const x = BASES[team].beds[0].x;
    for (const dx of [-.55, .55]) for (const z of [-.55, 1.55]) {
      view.box(x + dx, 1.2, z, 0x6be9ff, .09, 1.4, .09);
      view.box(x + dx, 1.93, z, 0xe2ffff, .15, .15, .15);
    }
    view.label(x, 2.75, .5, '床盾 ' + seconds(base.shieldUntil - m.time), .43);
  }
  for (const s of m.bastion.arrows) {
    view.box(s.x, s.y, s.z, colors[s.team], .18, .18, .18);
    view.box(s.x, s.y, s.z, 0xffdc81, .24, .08, .24);
  }
}
