import { EFFECTS } from '../sky/workshopCards.js';

const seconds = ms=>Math.ceil(ms/1000)+' 秒';
const clock = ms=>[Math.floor(ms/60000),Math.floor(ms/1000)%60].map(n=>String(n).padStart(2,'0')).join(':');
const escape = s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
export const ruleMatch = m=>m.mode==='bed' && m.workshop?.format===2;

function nextEvent(m) {
  let at=900000;
  const labels=new Set();
  for (const card of m.workshop.cards) {
    if (card.event!=='timer') continue;
    const period=card.every*1000;
    const due=m.time + period - m.time%period;
    if (due>=900000 || due>at) continue;
    if (due<at) labels.clear();
    at=due;
    labels.add(card.effect==='lightning'?'落雷预警':EFFECTS[card.effect].label);
  }
  if (!labels.size) return '';
  const [first]=labels;
  const event=labels.size>1 ? first+'等 '+labels.size+' 项' : first;
  return '<span class="ca-rule-next">下次'+event+' <b>'+seconds(at-m.time)+'</b></span>';
}

// Advance only on authoritative match snapshots. Pausing never consumes a buff.
export function ruleStatus(m) {
  if (!ruleMatch(m) || m.result || m.countdown) return '';
  const p=m.me, t=m.time;
  const alive=p.hp>0 && !p.out && !p.eliminated && !p.respawnAt;
  const chips=[nextEvent(m)];
  if (alive) {
    for (const [label,until] of [
      ['巨人',p.giantUntil],['隐身',p.veilUntil],
      ['加速 +'+p.speedPct+'%',p.speedUntil],['二段跳',p.doubleUntil]
    ]) if (until>t) chips.push('<span>'+label+' <b>'+seconds(until-t)+'</b></span>');
  }
  const warning=m.ruleState?.warning;
  const danger=!m.paused && alive && warning?.at>t && inCircle(p,warning);
  if (!m.paused && warning?.at>t && !danger) {
    chips.push('<span class="ca-rule-next">⚡ '+seconds(warning.at-t)+'后落雷</span>');
  }
  const hp=alive?'<meter aria-label="生命" min="0" max="'+(p.maxHp??100)+'" value="'+p.hp+'"></meter>':'';
  return '<span class="ca-rule-status'+(danger?' ca-rule-danger':'')+'">'+hp+chips.join('')+'</span>';
}

const inCircle=(p,w)=>Math.abs(p.y-w.y)<=2 && (p.x-w.x)**2+(p.z-w.z)**2<=4;

export function ruleAlert(m) {
  if (!ruleMatch(m) || m.result || m.paused || m.countdown) return '';
  const w=m.ruleState?.warning, p=m.me;
  if (!(w?.at>m.time) || p.hp<=0 || p.out || p.eliminated || p.respawnAt || !inCircle(p,w)) return '';
  return '⚠　'+seconds(w.at-m.time)+'后落雷，快离开黄圈！';
}

export function ruleHelp(m) {
  if (!ruleMatch(m)) return '';
  let html='<p>按 C 或点下方视角按钮切换人称。巨人外观放大，碰撞和攻击距离不变。</p>';
  if (!m.workshop.mine || m.practice!=='solo') return html;
  const rows=(m.ruleState?.log ?? []).slice(0,5);
  html+='<h3>试玩 · 最近 5 次规则判定</h3>';
  if (!rows.length) return html+'<p>等待首次触发。这里只记录你的试玩对局。</p>';
  return html+'<ol class="ca-rule-log">'+rows.map(({at,text})=>
    '<li><b>'+clock(at)+'</b>'+escape(text)+'</li>').join('')+'</ol>';
}
