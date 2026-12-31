import { STAGES } from './campaign.js';
import { dojoHint, dojoMoves, dojoName } from './dojo.js';
import { bearing } from './motion.js';

const escapeHtml=text=>String(text||'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const notes={
  rock:'三个光圈同时落石。先等落点锁定，再按箭头方向走出所有光圈。',
  charge:'让你和首领的连线对准身后的石柱。看到冲锋路线后横移，既要引它撞柱，也要躲开。',
  current:'氧气开始减少后，游进任意气泡。遇到水流时先躲开冲击路线。',
  clone:'三道身影里只有真身脚下有黑影。瞄准后贴近挥剑，或切换弓箭，长按攻击 1 秒。',
  fire:'火浪到达时要双脚站在青色石台上。跳起或站在临时安全区都不算。',
  web:'看到光圈就横移。被困时切回近战，按住攻击，在 3 秒内连打两下。'
};

export function dojoEntry(stage,btn,disabled=false){
  const moves=dojoMoves(stage);
  if(!moves.length)return '';
  const single=moves.length===1;
  const buttons=moves.map(move=>btn('dojo/'+move,single?'练这一招':dojoName(move),'',disabled)).join('');
  return '<div class="ca-daily"><div><b>'+(single?dojoName(moves[0]):'分段练习')+
    '</b><small>单人 · 每次 30 秒 · 不计成绩</small></div>'+buttons+'</div>';
}

export function dojoStatus(m){
  return '练习 · '+STAGES[m.journey.stage-1].name+' · '+dojoName(m.dojo);
}

export function dojoAlert(m){
  const s=m.journey,p=m.me;
  if(s.phase!=='fight')return '';
  if(m.dojo==='web'&&s.webs.length){
    const w=s.webs[0],left=Math.max(0,(w.createdAt+3000-s.now)/1000);
    return '近战破网 '+(2-w.hp)+'/2 · 剩 '+left.toFixed(1)+' 秒';
  }
  if(m.dojo==='current'&&s.bubbles.length){
    const distance=o=>Math.hypot(o.x-p.x,o.z-p.z);
    const nearest=s.bubbles.reduce((a,b)=>distance(a)<=distance(b)?a:b);
    return '进入气泡补氧 '+bearing(p,nearest);
  }
  return dojoHint(m.dojo);
}

export function dojoPanel(a,btn){
  const {m}=a,s=m.journey;
  const done=s.phase==='cleared'||s.phase==='failed';
  const title=dojoStatus(m);
  if(m.result)return {
    title,body:'<div class="ca-line">练习已结束，正式进度保留。</div>',
    foot:btn('exit','返回世界')+btn('returnLobby','回大厅','gold')
  };
  const heading=s.phase==='cleared'?'✓ 破招成功':done?'这招还可以再练':'练习进行中';
  const message=done?escapeHtml(s.reason):dojoAlert(m);
  const busy=!!(m.paused||a.pending);
  return {
    title,
    body:'<div class="ca-chapter"><strong>'+heading+'</strong>　'+(s.hard?'困难':'普通')+
      ' · 第 '+s.attempt+' 次<div role="status">'+message+'</div></div>'+
      '<div class="ca-line">'+notes[m.dojo]+'</div>'+
      '<p>每次练习 30 秒，不扣正式复活次数，不发奖励、不计星级和排行。</p>',
    foot:done?btn('returnLobby','回大厅')+btn('dojoReturn','挑战原关','',busy)+
      btn('do/retry','再练 30 秒','gold',busy):btn('close','继续练习','gold')
  };
}
