import { boonPanel, boonReceipt, boonSummary } from './boonPanel.js';
import { STAGES } from './campaign.js';
import { bearing } from './motion.js';
import { floorPlan, lamps, LIGHT_MS, LAMP_TIME, supplyDefault, supplyAvailable } from './endless.js';

const waveNames={melee:'石卫围攻',ranged:'箭雨阵',mixed:'双面夹击',rescue:'营救引路人'};
const picks={heal:'回血 30',shield:'护盾 20',energy:'能量 30'};
const label=r=>(r.strategy?'奇策':'无尽')+(r.practice?'练习':'')+' · 第 '+r.floor+' 层';

export function lampHint(m,yaw){
  const r=m.endless,s=m.journey,p=m.me;
  if(!r?.lamps)return '';
  const item=p.lamp;
  if(item?.lit)return m.time-item.lit<2400?(item.kind==='heal'?'回春 · 生命':'聚气 · 能量')+
    ' +'+Number(item.gain.toFixed(1)):'';
  const left=s.startedAt+LAMP_TIME-m.time;
  if(left<=0)return '';
  if(item)return lamps.find(l=>l.kind===item.kind).name+' '+Math.floor(100*(m.time-item.start)/LIGHT_MS)+'%';
  if(s.phase==='prepare')return '双灯选一 · 入圈站1秒';
  return lamps.map(l=>(l.kind==='heal'?'回血':'能量')+bearing(p,l,yaw)).join('　')+'　'+Math.ceil(left/1000)+'秒';
}

function preview(next){
  const wave=next.boss?'首领 · '+STAGES[next.stage-1].boss:waveNames[next.pattern]+' · '+next.formation;
  return '<div class="ca-floor-next"><strong>下一层　'+wave+'</strong>'+
    '<small>'+next.duration/1000+' 秒　敌人生命 '+next.hpPercent+'%　伤害 '+next.damagePercent+'%</small>'+
    (next.lamps?'<small>开战后 20 秒内，走进一盏灯的圈内站满 1 秒。每人可选回血 12 或能量 15。</small>':'')+'</div>';
}

export function endlessStatus(m){
  const r=m.endless,s=m.journey;
  const target=r.boss?s.boss.name+' '+s.boss.hp+'<meter min="0" max="'+s.boss.maxHp+'" value="'+s.boss.hp+'"></meter>':
    waveNames[r.pattern]+' · 余 '+s.mobs.filter(e=>e.hp>0&&e.kind!=='cage').length;
  return label(r)+'　'+target;
}

export function endlessTip(m){
  const r=m.endless;
  if(r.boss)return STAGES[m.journey.stage-1].tip;
  if(m.journey.mobs.some(e=>e.kind==='cage'&&e.hp>0))return '先击破金色囚笼救出引路人，再清敌';
  return {melee:'边退边打，清除所有石卫',ranged:'切弓瞄准弓手，箭雨锁定后走出光圈',
    mixed:'先躲开箭雨，再清掉近身石卫',rescue:'引路人已脱险，清除余敌'}[r.pattern];
}

export function endlessGear(m){
  return '<div class="ca-line">'+label(m.endless)+'　'+endlessTip(m)+'</div>'+
    (m.endless.strategy?'<div class="ca-floor-next"><strong>本局强化　'+boonSummary(m.me)+'</strong>'+
      '<small>每过 5 层，先领补给再选强化。最多带三项，挑战结束后清空。</small></div>':'')+
    (m.endless.lamps?'<p>开战后 20 秒内在灯圈站满 1 秒。回春灯加 12 生命，聚气灯加 15 能量，每人二选一，已满不消耗。</p>':'')+
    '<p>每 5 层挑战首领。复活次数、生命与能量跨层保留，额外复活整场只给一次。</p>';
}

export function floorPanel(a,btn){
  const m=a.m,r=m.endless,p=m.me;
  if(r.boonUntil)return boonPanel(a,btn);
  const selected=r.choices[p.id],voted=r.votes.includes(p.id);
  const wait=r.pickUntil&&!selected;
  const seconds=Math.max(0,Math.ceil((r.pickUntil-m.time)/1000));
  const records=r.strategy?p.growth?.strategyBest:p.growth?.endlessBest;
  const record=records?.[r.count];
  const higher=!record||r.completed>record.floor||r.completed===record.floor&&r.elapsed<record.elapsed;
  const best=!records?'':higher?'　·　个人新纪录':'　·　个人最佳 '+record.floor+' 层';
  const summary=r.practice?'第 '+r.start+' 层起步 · 练习不计榜':'正式纪录已保存'+best;
  const fallback=supplyDefault(p);
  const reward=p.supplyReceipt?.floor===r.floor?p.supplyReceipt:null;
  const amount=reward&&selected!=='shield'?' · 实际 '+(reward.gain<.1?'增加不足 0.1':'+'+Number(reward.gain.toFixed(1))):'';
  const gift=selected==='skip'?'<p>本局已出局，无需选择补给。</p>':wait?
    '<div class="ca-row"><strong>选择一项带入第 '+(r.floor+1)+' 层</strong><b>'+seconds+' 秒</b></div>'+
    '<div class="ca-row">'+Object.entries(picks).map(([k,name])=>btn('endlessPick/'+k,name,k===fallback?'gold':'',!!a.pending||!supplyAvailable(p,k))).join('')+'</div>'+
    '<p>超时自动选择'+picks[fallback]+'。已满的选项不可用，护盾仅下层有效。</p>':
    selected?'<p>✓ '+(reward?.automatic?'超时已选':'已选')+picks[selected]+amount+(r.pickUntil?'　等待队友选择 · '+seconds+' 秒':'')+'</p>':'';
  const receipt=p.boonPick?.floor===r.floor?boonReceipt(p):'';
  const boons=r.strategy?'<div class="ca-floor-next"><strong>本局强化　'+boonSummary(p)+'</strong>'+
    (r.pickUntil?'<small>全员补给结束后，每人有 15 秒从三项强化中选一项。</small>':
      receipt?'<small>'+receipt+'</small>':'')+'</div>':'';
  const tally=r.count+' 人组　·　'+(r.elapsed/1000).toFixed(2)+' 秒';
  const next=(voted?'已同意':'继续第 '+(r.floor+1)+' 层')+'　'+r.votes.length+'/'+r.count;
  return {
    title:label(r)+'已过',
    body:'<div class="ca-chapter"><strong>'+tally+'</strong><div>'+summary+'</div>'+
      '<small>♥ '+p.hp+' / '+p.maxHp+'　能量 '+Math.floor(p.energy)+'　剩余复活 '+p.revives+'</small></div>'+
      gift+boons+preview(floorPlan(r.floor+1))+'<p>'+(r.lastMs?'本层 '+(r.lastMs/1000).toFixed(2)+' 秒。':'')+
      '全队同意后继续。任何一人退出，本次挑战将为全队结算。</p>',
    foot:btn('leave','退出并结算')+(wait||r.strategy&&r.pickUntil?'':btn('endlessNext',next,'gold',!!(a.pending||voted||m.paused)))
  };
}
