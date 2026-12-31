import { restored } from './feedback.js';

// Draws use their own stream, independent of boss attacks and formations.
// Only the owner receives the offer. A draw's floor also identifies the
// transaction, including the two consecutive practice drafts at floor 11.
export const BOONS={
  flame:'烈焰之力',thunder:'雷霆之箭',spring:'回春之术',
  heart:'护心诀',focus:'聚气诀',breaker:'破阵诀'
};
const keys=Object.keys(BOONS);
const duration=15000;
const active=m=>m.strategy===true&&m.endless?.strategy===true&&!m.result;
const live=p=>!p.out&&!p.left&&p.online!==false&&p.hp>0;
const eligible=p=>!p.out&&!p.left&&(p.hp>0||p.reviveAt>0);
const fail=message=>({ok:false,message});

function draw(seed,floor,seat,held){
  const pool=keys.filter(k=>!held.includes(k));
  let state=(seed^Math.imul(floor,0x85ebca6b)^Math.imul(seat+1,0xc2b2ae35))>>>0;
  for(let i=0;i<3;i++){
    state=(state+0x9e3779b9)>>>0;
    let n=Math.imul(state^(state>>>16),0x85ebca6b);
    n=Math.imul(n^(n>>>13),0xc2b2ae35);
    const j=i+((n^(n>>>16))>>>0)%(pool.length-i);
    [pool[i],pool[j]]=[pool[j],pool[i]];
  }
  return pool.slice(0,3);
}

export function resetBoons(m){
  const r=m.endless;
  if(r){
    delete r.boonUntil;
    delete r.boonFloor;
    delete r.boonResumeMs;
    delete r.boonWaiting;
  }
  for(const p of m.players){
    delete p.boonPick;
    delete p.boonFires;
    delete p.boonFocusAt;
    delete p.boonHeartFloor;
    if(m.strategy===true)p.boons=[];
    else delete p.boons;
    if(p.barriers?.length)p.barriers=p.barriers.filter(b=>!b.boon);
  }
}

function open(m,floor,now){
  const r=m.endless,s=m.journey;
  r.boonFloor=floor;
  r.boonUntil=now+duration;
  if(s.phase==='prepare')s.startedAt=s.until=r.boonUntil+r.boonResumeMs;
  m.players.forEach((p,seat)=>{
    p.boons??=[];
    const canPick=eligible(p);
    p.boonPick={floor,options:canPick?draw(s.seed,floor,seat,p.boons):[],
      choice:canPick?'':'skip',removed:'',automatic:false};
  });
  r.boonWaiting=m.players.filter(p=>!p.boonPick.choice).length;
  if(!r.boonWaiting)finishRound(m,now);
}

export function beginBoons(m,now=m.journey?.now){
  if(!active(m)||!Number.isFinite(now))return false;
  const r=m.endless,s=m.journey;
  if(r.boonUntil||r.pickUntil||r.boonFloor>=r.completed)return false;
  if(s.phase==='prepare'){
    if(!r.practice||![6,11].includes(r.start)||r.floor!==r.start||r.completed!==r.start-1)return false;
    r.boonResumeMs=Math.max(0,s.until-now);
    for(const p of m.players)p.boons=[];
    open(m,5,now);
  }else{
    if(s.phase!=='cleared'||!r.boss||r.completed!==r.floor||r.floor%5||
      !m.players.every(p=>Object.hasOwn(r.choices,p.id)))return false;
    open(m,r.completed,now);
  }
  return true;
}

function finishRound(m,now){
  const r=m.endless,s=m.journey;
  r.boonUntil=r.boonWaiting=0;
  if(s.phase!=='prepare')return;
  if(r.boonFloor<r.completed)return open(m,r.boonFloor+5,now);
  s.startedAt=s.until=now+r.boonResumeMs;
  delete r.boonResumeMs;
}

function confirm(p,choice,removed='',automatic=false){
  if(removed)p.boons[p.boons.indexOf(removed)]=choice;
  else if(choice!=='keep'&&choice!=='skip')p.boons.push(choice);
  Object.assign(p.boonPick,{choice,removed,automatic});
}

export function expireBoons(m,now=m.journey?.now){
  if(!active(m)||!Number.isFinite(now))return false;
  const r=m.endless;
  let changed=false;
  // A restored clock may cross both practice deadlines. Anchor the second
  // window to the first deadline, not the first frame after restoration.
  while(r.boonUntil&&now>=r.boonUntil){
    for(const p of m.players){
      if(p.boonPick.choice)continue;
      const choice=!eligible(p)?'skip':p.boons.length===3?'keep':p.boonPick.options[0];
      confirm(p,choice,'',true);
    }
    finishRound(m,r.boonUntil);
    changed=true;
  }
  return changed;
}

export function chooseBoon(m,p,target,now=m.journey?.now){
  if(!active(m)||!Number.isFinite(now)||!m.players.includes(p)||!eligible(p)||p.online===false||m.paused||
      !['prepare','cleared'].includes(m.journey.phase))return fail('当前无法选择强化');
  expireBoons(m,now);
  const r=m.endless,offer=p.boonPick;
  if(!r.boonUntil||!offer||offer.choice||typeof target!=='string')return fail('本轮强化已结束');
  const [floor,choice,removed='']=target.split('-');
  const full=p.boons.length===3;
  const matches=floor===String(offer.floor)&&target===floor+'-'+choice+(removed?'-'+removed:'');
  const valid=choice==='keep'?full&&!removed:offer.options.includes(choice)&&!p.boons.includes(choice)&&
    (full?p.boons.includes(removed):!removed);
  if(!matches||!valid)return fail('请选择本轮可用的强化');
  confirm(p,choice,removed);
  r.boonWaiting--;
  if(!r.boonWaiting)finishRound(m,now);
  return {ok:true,message:choice==='keep'?'已保留原组合':'已选择'+BOONS[choice]};
}

const enemy=e=>!e.guarded&&!e.owner&&!['web','cage','clone','guide','tower'].includes(e.kind);
const fighting=(m,p)=>active(m)&&m.journey.phase==='fight'&&live(p);
export function boonPower(m,p,e,amount){
  return fighting(m,p)&&p.boons?.includes('breaker')&&e.elite&&!e.splitChild&&
    e!==m.journey.boss&&e.kind!=='boss'&&enemy(e)?amount*115/100:amount;
}

function foes(s){
  return s.boss?.hp>0?[s.boss,...s.mobs]:s.mobs;
}

function lightning(m,p,e,damage,ctx){
  const s=m.journey;
  const distance=q=>Math.hypot(q.x-e.x,q.z-e.z);
  // Lock targets before applying either hit. Do not arc into a new split
  // child, a protected rescue wave, or an unrevealed boss among decoys.
  const targets=foes(s).filter(q=>q.id!==e.id&&enemy(q)&&q.hp>0&&distance(q)<=4&&
    (q!==s.boss||!s.clones?.length||q.revealUntil>s.now)&&
    (!ctx.visible||ctx.visible(s,e,q))).sort((a,b)=>distance(a)-distance(b)).slice(0,2);
  targets.forEach((target,i)=>ctx.strike(m,p,target,Math.round(damage/(i?4:2)),'chain'));
}

// Only the direct melee / bow path calls this hook. The two derived damage
// sources still go through ordinary shield, death and elite handling.
export function boonHit(m,p,e,weapon,damage,ctx){
  if(!fighting(m,p)||!p.boons?.length||!enemy(e)||!(damage>0)||
    (weapon!=='sword'&&weapon!=='bow'))return;
  // Weapon input runs before the journey step. Use the impact frame,
  // not the preceding 50 ms simulation boundary, for the first burn tick.
  const now=Math.max(m.journey.now,m.time??0),floor=m.endless.floor;
  if(p.boons.includes('focus')&&!(p.boonFocusAt>now)&&p.energy<100){
    p.energy=Math.min(100,p.energy+3);
    p.boonFocusAt=now+2000;
  }
  if(e.hp<=0&&!e.splitChild&&!e.boonHealed&&p.boons.includes('spring')){
    e.boonHealed=true;
    restored(p,5,now);
  }
  if(weapon==='sword'&&e.hp>0&&p.boons.includes('flame')){
    // Refresh duration without resetting the tick cadence. Rapid sword
    // hits must not postpone the first tick indefinitely.
    const fires=p.boonFires??=[];
    const old=fires.find(b=>b.floor===floor&&b.id===e.id);
    if(old&&old.until>=now)old.until=now+3000;
    else fires.push({id:e.id,floor,next:now+1000,until:now+3000});
  }
  if(weapon==='bow'&&p.boons.includes('thunder'))lightning(m,p,e,damage,ctx);
}

export function boonTick(m,ctx){
  if(!active(m)||m.journey.phase!=='fight')return;
  const s=m.journey,floor=m.endless.floor;
  for(const p of m.players){
    if(live(p)&&p.boons?.includes('heart')&&p.boonHeartFloor!==floor){
      p.boonHeartFloor=floor;
      p.barriers.unshift({owner:null,boon:true,hp:10,until:s.until});
    }
    if(!p.boonFires?.length)continue;
    p.boonFires=p.boonFires.filter(b=>{
      if(b.floor!==floor||!p.boons.includes('flame'))return false;
      const target=foes(s).find(e=>e.id===b.id);
      if(!target||!enemy(target))return false;
      while(target.hp>0&&b.next<=s.now&&b.next<=b.until){
        b.next+=1000;
        if(live(p))ctx.strike(m,p,target,2,'burn');
      }
      return target.hp>0&&b.next<=b.until;
    });
  }
}
