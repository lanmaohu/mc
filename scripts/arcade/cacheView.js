import { CACHE_HOLD, CACHE_RADIUS, CACHE_SITE } from '../sky/cache.js';

const prize = { blast: '爆破箭 ×1', shield: '临时护盾', boost: '资源加速' };
const seconds = ms => Math.max(0, Math.ceil(ms / 1000)) + '秒';
const chest = '<svg aria-hidden="true" width="18" height="14" viewBox="0 0 18 14" style="vertical-align:-2px">' +
  '<path fill="#592924" d="M0 1h2V0h14v1h2v13H0z"/><path fill="#e78a28" d="M2 2h14v3H2zM2 7h14v5H2z"/>' +
  '<path fill="#ffdf70" d="M3 2h12v1H3zM3 7h2v5H3zM13 7h2v5h-2zM7 5h4v4H7z"/><path fill="#6a3420" d="M8 6h2v2H8z"/></svg>';

export function blastReady(m) {
  return m.mode === 'bed' && m.variant === 'magic' && !m.result && m.stage !== 'interval' && m.me.blastUntil > m.time;
}

export function cacheBuff(m) {
  const p = m.me, t = m.time;
  if (m.result || m.stage === 'interval' || m.mode !== 'bed' || m.variant !== 'magic') return '';
  if (blastReady(m)) return '　爆破箭 ×1 ' + seconds(p.blastUntil - t);
  if (p.cacheShieldUntil > t) return '　护盾 ' + p.cacheShield + ' · ' + seconds(p.cacheShieldUntil - t);
  if (m.cache?.boostUntil > t) {
    const rate = m.teams[p.team].upgrades?.factory ? '2' : '1.5';
    return '　铁金 ×' + rate + ' · ' + seconds(m.cache.boostUntil - t);
  }
  return '';
}

export function cacheHint(m) {
  const c = m.cache, p = m.me, t = m.time;
  if (!c?.prize || m.result) return '';
  const name = prize[c.prize];
  if (c.who) {
    const who = c.who === 'self' ? '你' : c.who === 'ally' ? '队友' : '对方';
    if (c.who === 'self' && c.prize === 'blast') return blastReady(m) ? '你获得爆破箭 · 远程蓄力发射' : '爆破箭已发射';
    const extra = c.added == null ? '' : c.added ? ' · 基地 +' + c.added + '铁' : ' · 铁矿已满';
    return who + '获得' + name + extra;
  }
  const head = '中岛宝箱 · ' + name + ' · ';
  if (t < c.opens) return head + seconds(c.opens - t) + '后开启';
  if (c.contested) return head + '争夺中，进度清零';
  if ((c.since ?? t) + CACHE_HOLD >= c.closes) return head + '时间不足 · 余' + seconds(c.closes - t);
  if (c.since != null) return head + '站稳 ' + Math.floor((t - c.since) / 1000) + ' / 3秒';
  if (p.veilUntil > t && Math.hypot(p.x - CACHE_SITE.x, p.z - CACHE_SITE.z) <= CACHE_RADIUS) {
    return head + '隐身时不能夺宝';
  }
  return head + '站稳3秒 · 余' + seconds(c.closes - t);
}

// Share the guide rail with flags, leaving the higher-priority danger alert
// and touch controls available even during an uninterrupted capture.
export function cacheGuide(m) {
  const text = cacheHint(m);
  if (!text) return '';
  const c = m.cache;
  const meter = c.since == null || c.since + CACHE_HOLD >= c.closes ? '' : '<progress aria-label="夺宝进度" max="' + CACHE_HOLD +
    '" value="' + (m.time - c.since) + '" style="display:block;width:100%;height:7px;accent-color:#ffce64"></progress>';
  return '<strong' + (c.contested ? ' style="color:#ff9981"' : '') + '>' + chest + ' ' + text + meter + '</strong>';
}

export function drawCache(view, m) {
  if (m.result || m.stage === 'interval') return;
  // The server already filters the actor list for invisibility and spectators.
  for (const p of m.players) {
    if (p.id === m.me.id || p.id === m.follow || !p.online || p.left || p.out || p.respawnAt || p.eliminated) continue;
    if (p.cacheShieldUntil > m.time) {
      view.label(p.x, p.y + 2.77, p.z, '护盾 ' + seconds(p.cacheShieldUntil - m.time), .42);
    }
  }
  for (const s of m.shots) {
    if (s.blast) view.box(s.x, s.y, s.z, 0xff5037, .24, .24, .24, m.time / 150);
  }
  const c = m.cache;
  if (!c?.opens || c.who || m.time >= c.closes) return;
  const { x, z } = CACHE_SITE;
  const color = c.contested ? 0xff644a : c.since != null ? 0x47ebd2 : 0xffcf51;
  view.circle({ x, z, radius: CACHE_RADIUS }, color, .57);
  const upcoming = m.time < c.opens;
  const timer = upcoming ? seconds(c.opens - m.time) + '后' : c.contested ? '争夺中' : seconds(c.closes - m.time);
  if (Math.hypot(m.me.x-x,m.me.z-z)>3) view.label(x, 3.15, z, prize[c.prize] + ' · ' + timer, .63);
  if (upcoming) return;
  // Gold bands and a latch facing both approaches, matching the HUD glyph.
  view.box(x, .91, z, 0x562b27, .81, .72, .91);
  view.box(x, .79, z, 0xc46925, .84, .36, .94);
  view.box(x, 1.16, z, 0xe88b28, .84, .18, .94);
  for (const side of [-1, 1]) {
    view.box(x, .92, z + side * .32, 0xffbe40, .86, .74, .09);
    view.box(x + side * .434, 1.01, z, 0xffde69, .08, .23, .23);
    view.box(x + side * .48, 1.01, z, 0x553324, .02, .09, .07);
  }
}
