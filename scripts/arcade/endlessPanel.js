import { STAGES } from './campaign.js';

const waveNames={melee:'石卫围攻',ranged:'箭雨阵',mixed:'双面夹击',rescue:'营救引路人'};
const picks={heal:'回血 30',shield:'护盾 20',energy:'能量 30'};
const label=r=>(r.practice?'无尽练习':'无尽')+' · 第 '+r.floor+' 层';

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
    '<p>每 5 层挑战首领。复活次数、生命与能量跨层保留，额外复活整场只给一次。</p>';
}

export function floorPanel(a,btn){
  const m=a.m,r=m.endless,p=m.me;
  const selected=r.choices[p.id],voted=r.votes.includes(p.id);
  const wait=r.pickUntil&&!selected;
  const seconds=Math.max(0,Math.ceil((r.pickUntil-m.time)/1000));
  const best=Number.isInteger(r.best)?'　·　最佳第 '+r.best+' 层':'';
  const summary=r.practice?'第 '+r.start+' 层起步 · 练习不计榜':'正式纪录已保存'+best;
  const gift=wait?
    '<div class="ca-row"><strong>选择一项带入第 '+(r.floor+1)+' 层</strong><b>'+seconds+' 秒</b></div>'+
    '<div class="ca-row">'+Object.entries(picks).map(([k,name])=>btn('endlessPick/'+k,name,k==='heal'?'gold':'',!!a.pending)).join('')+'</div>'+
    '<p>超时自动回血。生命、能量不超过上限，护盾仅下层有效。</p>':
    selected?'<p>✓ 已选'+picks[selected]+(r.pickUntil?'　等待队友选择 · '+seconds+' 秒':'')+'</p>':'';
  const tally=r.count+' 人组　·　'+(r.elapsed/1000).toFixed(2)+' 秒';
  const next=(voted?'已同意':'继续第 '+(r.floor+1)+' 层')+'　'+r.votes.length+'/'+r.count;
  return {
    title:label(r)+'已过',
    body:'<div class="ca-chapter"><strong>'+tally+'</strong><div>'+summary+'</div>'+
      '<small>♥ '+p.hp+' / '+p.maxHp+'　能量 '+Math.floor(p.energy)+'　剩余复活 '+p.revives+'</small></div>'+
      gift+'<p>全队同意后继续。任何一人退出，本次挑战将为全队结算。</p>',
    foot:btn('leave','退出并结算')+(wait?'':btn('endlessNext',next,'gold',!!(a.pending||voted||m.paused)))
  };
}
