const WINDOW=4000, REST=16000, ENERGY=10;
export const comboRule='近远合击 · 4 秒内用近战和弓箭分别命中首领真身。单人自己换武器，组队需两人接招。存活队员各获至多 10 能量，冷却 16 秒。';
const active=p=>p.online!==false&&!p.left&&!p.out&&p.hp>0;

// At most one mark per seat and weapon. Only a personal hit that actually
// dealt damage to the campaign boss can call this, never a summon or clone.
export function comboHit(m,p,weapon,now){
  const s=m.journey;
  if(m.endless||m.dojo||!active(p)||s.phase!=='fight'||s.teamCombo?.readyAt>now)return;
  const c=s.teamCombo??={hits:[],count:0};
  const solo=m.players.filter(q=>!q.left).length===1;
  pruneCombo(m,now);
  if(c.hits.some(h=>h.weapon!==weapon&&(solo||h.id!==p.id))){
    c.hits=[];
    c.count++;
    c.readyAt=now+REST;
    c.showUntil=now+2200;
    // The ordinary hit has already awarded energy. Store only this seat's
    // extra gain, since an ultimate can spend it before the next snapshot.
    for(const q of m.players){
      delete q.comboReward;
      if(!active(q))continue;
      const before=q.energy;
      q.energy=Math.min(100,before+ENERGY);
      q.comboReward={readyAt:c.readyAt,gain:q.energy-before};
    }
    return;
  }
  c.hits=c.hits.filter(h=>h.id!==p.id||h.weapon!==weapon);
  c.hits.push({id:p.id,weapon,until:now+WINDOW});
}

export function pruneCombo(m,now){
  const c=m.journey.teamCombo;
  if(!c?.hits.length)return;
  c.hits=c.hits.filter(h=>h.until>=now&&m.players.some(q=>q.id===h.id&&active(q)));
}

export function comboHint(m){
  const c=m.journey.teamCombo;
  if(!c)return '';
  if(c.showUntil>m.time){
    const reward=m.me.comboReward;
    if(!reward||reward.readyAt!==c.readyAt)return '合击成功';
    if(reward.gain<=0)return '合击成功 · 能量已满';
    return '合击成功 · 能量 '+(reward.gain<.1?'增加不足 0.1':'+'+Math.round((reward.gain+1e-10)*10)/10);
  }
  if(c.readyAt>m.time)return '合击冷却 '+Math.ceil((c.readyAt-m.time)/1000)+' 秒';
  const group=m.players.filter(q=>!q.left).length>1;
  const mark=c.hits.findLast(h=>h.until>m.time&&(!group||h.id!==m.me.id));
  const own=c.hits.findLast(h=>h.until>m.time);
  const lead=mark||own;
  if(!lead)return c.readyAt&&m.time-c.readyAt<1500?'合击已就绪':'';
  const action=lead.weapon==='bow'?'近战':'弓箭';
  return (mark?'合击 · 接':'等队友接')+action+' '+((lead.until-m.time)/1000).toFixed(1)+'秒';
}
