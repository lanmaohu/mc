import {progress} from './campaign.js';

export const HALL_STARS=14;
export const THUNDER_TITLE='踏雷行者';
export const THUNDER_CAPE='流云雷纹';

// Only the owner sees these details. Lobbies expose just the final boolean
// for friends. Neither hard-mode stars nor an unlocked stage imply a clear.
export function hallAccess(record){
  const book=progress(record);
  const total=Object.values(book.stars).reduce((a,b)=>a+b,0);
  const need=Math.max(0,HALL_STARS-total),cleared=book.cleared.includes(7);
  const catchUp=book.cleared.filter(n=>(book.stars[n]||0)<3)
    .sort((a,b)=>(book.stars[a]||0)-(book.stars[b]||0))[0];
  return {total,cleared,need,ok:cleared&&!need,chapter:cleared?catchUp:book.unlocked};
}

export function hallRetry(m,p,now,create){
  const s=m.journey,party=m.players.filter(q=>!q.left);
  if(!['cleared','failed'].includes(s.phase))return {ok:false,message:'本次挑战还没结束'};
  if(party.some(q=>!q.online||!q.remaining))return {ok:false,message:'等待队友重连或保位结束'};
  if(party.some(q=>!hallAccess(q.progress).ok))return {ok:false,message:'有队友未解锁听雷殿，请返回地图'};
  // Each attempt needs fresh consent from every remaining participant.
  const votes=s.retryIds??=[];
  if(!votes.includes(p.id))votes.push(p.id);
  if(!party.every(q=>votes.includes(q.id)))return {ok:true,message:'已同意再战，等待队友'};
  create(m,{seed:s.seed+1,stage:7,now});
  return {ok:true,message:'再战听雷殿'};
}

export function hallComplete(m,phase){
  const s=m.journey;
  s.victors=[];
  if(phase!=='cleared')return;
  for(const p of m.players){
    if(!p.left&&p.online!==false&&p.eligible&&p.remaining>0&&hallAccess(p.progress).ok)s.victors.push(p.id);
  }
}
