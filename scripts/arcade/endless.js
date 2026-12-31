import {resolveElites,blastPending} from './elites.js';
import {beginBoons} from './boons.js';
import { progress } from './campaign.js';
import { escapeRoute, threatened } from './journeySafety.js';
import { restored } from './feedback.js';

const waves=['melee','ranged','mixed','rescue','boss'];
const formations=[
  {name:'前阵',sites:[[-3,-2],[3,-2],[0,-8],[-7,-6],[7,-6],[0,-12]],guide:[0,3]},
  {name:'双翼',sites:[[-7,2],[7,2],[-4,-6],[4,-6],[-8,-9],[8,-9]],guide:[-3,1]},
  {name:'雁行',sites:[[0,0],[-3,-3],[3,-3],[-6,-6],[6,-6],[0,-10]],guide:[3,1]},
];
export const LAMP_TIME=20000, LIGHT_MS=1000;
export const lamps=[
  {kind:'heal',name:'回春灯',amount:12,x:-6,z:5,radius:1.5},
  {kind:'energy',name:'聚气灯',amount:15,x:6,z:5,radius:1.5}
];
const bonus=['heal','shield','energy'];
const distance=(p,q)=>Math.hypot(p.x-q.x,p.z-q.z);
const fail=message=>({ok:false,message});
const ok=message=>({ok:true,message});

export function floorPlan(floor){
  const index=(floor-1)%5, group=Math.floor((floor-1)/5);
  const scale=Math.min(10,group);
  const boss=index===4;
  return {floor,boss,pattern:waves[index],stage:boss?group%7+1:[1,4,6,1][index],
    formation:boss?null:formations[group%formations.length].name,lamps:index===1||index===3,
    hpPercent:100+10*scale,damagePercent:100+5*scale,duration:boss?180000:90000};
}

// Return only the data which survives a floor transition. The scene, casts,
// summons, protection and other temporary effects are rebuilt from scratch.
export function startFloor(m,team){
  const start=m.endlessStart;
  if(![1,6,11].includes(start)||m.difficulty==='hard'||team.some(p=>progress(p.progress).cleared.length!==7)){
    throw new RangeError('无尽挑战需全队普通七关通关');
  }
  const run=m.endless??={...(m.strategy?{strategy:true}:{}),start,count:team.length,practice:start>1,completed:start-1,elapsed:0};
  for(const p of team){delete p.lamp;delete p.supplyReceipt;}
  const carry=team.map(p=>run.floor?{
    hp:p.hp,energy:p.energy,revives:p.revives,out:p.out,reviveAt:p.reviveAt,
    selfSaved:p.selfSaved,stats:p.stats,damage:p.damage,remaining:p.remaining,
    floorShield:run.choices[p.id]==='shield'?20:0
  }:null);
  Object.assign(run,floorPlan(run.completed+1),{pickUntil:0,choices:{},votes:[]});
  return carry;
}

function grantShield(p,until){
  if(!p.floorShield||p.hp<=0)return;
  p.barriers.push({owner:null,hp:p.floorShield,until});
  p.floorShield=0;
}

export function prepareFloor(m,team,carry){
  const s=m.journey,run=m.endless;
  if(carry[0]){
    s.until=s.startedAt=s.now+2000;
    team.forEach((p,i)=>{
      Object.assign(p,carry[i],{mistakeUntil:0});
      grantShield(p,s.startedAt+run.duration);
    });
  }
  const b=s.boss;
  b.hp=b.maxHp=run.boss?Math.round(b.hp*run.hpPercent/100):0;
  if(run.boss)return;
  const rescue=run.pattern==='rescue';
  const count=Math.min(rescue?5:6,2+team.length+(run.pattern==='mixed'?1:0));
  const {sites,guide}=formations.find(f=>f.name===run.formation);
  for(let i=0;i<count;i++){
    const [x,z]=sites[i];
    const ranged=run.pattern==='ranged'||(run.pattern!=='melee'&&i%2===1);
    const hp=Math.round((ranged?20:30)*run.hpPercent/100);
    s.mobs.push({id:'guard'+i,kind:ranged?'archer':'stone',name:ranged?'弓手':'石卫',hp,maxHp:hp,
      x,z,y:.5,guarded:rescue});
  }
  if(rescue){
    const hp=Math.round(40*run.hpPercent/100);
    s.mobs.unshift({id:'guide',kind:'cage',name:'救出引路人',hp,maxHp:hp,x:guide[0],z:guide[1],y:.5});
  }
}

// Two optional, personal pickups. Standing in a full-stat lamp never uses
// the choice. Progress belongs to the seat, including across recovery.
function lightLamps(m,party){
  const s=m.journey;
  for(const p of m.players){
    if(p.lamp?.lit)continue;
    const lamp=s.now<s.startedAt+LAMP_TIME && party.includes(p) && p.grounded &&
      Math.abs(p.y-.5)<.05 && lamps.find(l=>distance(l,p)<=l.radius);
    if(!lamp || (lamp.kind==='heal'?p.hp>=p.maxHp:p.energy>=100)){
      delete p.lamp;
      continue;
    }
    if(p.lamp?.kind!==lamp.kind)p.lamp={kind:lamp.kind,start:s.now};
    if(s.now-p.lamp.start<LIGHT_MS)continue;
    p.lamp.lit=s.now;
    if(lamp.kind==='heal')p.lamp.gain=restored(p,lamp.amount,s.now);
    else{
      const energy=p.energy;
      p.energy=Math.min(100,energy+lamp.amount);
      p.lamp.gain=p.energy-energy;
    }
  }
}

export function scaledDamage(run,amount){
  return run?amount*run.damagePercent/100:amount;
}

// Archers lock their shot to a visible footprint. Retire a mark if its
// shooter dies. Validate the whole volley, including overlapped circles.
function volley(m,party,archers,ctx){
  if(blastPending(m))return;
  const s=m.journey;
  if(s.warnings.length){
    s.warnings=s.warnings.filter(w=>archers.some(e=>e.id===w.shooter));
    if(!s.warnings.length||s.now<s.warnings[0].at)return;
    for(const p of party){
      const hit=s.warnings.find(w=>threatened(s,w,p));
      if(hit)ctx.hurt(m,p,8,true,archers.find(e=>e.id===hit.shooter));
    }
    s.warnings=[];
  }
  if(!archers.length||!party.length||s.now<s.volleyAt)return;
  s.warnings=archers.slice(0,party.length).map((e,i)=>{
    const p=party[(i+s.casts)%party.length];
    return {kind:'arrow',text:'箭雨将至 · 离开光圈',x:p.x,z:p.z,radius:1.8,at:s.now+1500,windup:1500,shooter:e.id};
  });
  if(party.some(p=>escapeRoute(s,p).state==='blocked')){
    s.warnings=[];
    s.volleyAt=s.now+250;
  }else{
    s.casts++;
    s.volleyAt=s.now+4000;
  }
}

export function waveTick(m,party,ctx){
  const s=m.journey;
  if(m.endless.lamps)lightLamps(m,party);
  // A teammate can clear a boss during the five-second revival timer.
  // Hold that player's chosen shield until they return, once per floor.
  for(const p of party)grantShield(p,s.until);
  if(!s.volleyAt){
    s.volleyAt=s.startedAt+2000;
    for(const e of s.mobs)e.attackAt=s.startedAt+1500;
  }
  resolveElites(m,party,ctx);
  s.mobs=s.mobs.filter(e=>e.hp>0);
  if(s.mobs[0]?.kind==='cage')return;
  for(const e of s.mobs)e.guarded=false;
  volley(m,party,s.mobs.filter(e=>e.kind==='archer'),ctx);
  for(const e of s.mobs){
    if(e.kind==='archer')continue;
    const live=party.filter(p=>p.hp>0);
    const p=(e.tauntUntil>s.now&&live.find(q=>q.id===e.tauntId))||
      live.sort((a,b)=>distance(a,e)-distance(b,e))[0];
    if(!p)break;
    const d=distance(p,e);
    if(d>1.5){
      const x=(p.x-e.x)/d*.1,z=(p.z-e.z)/d*.1;
      // The two bridge chasms run north to south. If a straight step
      // falls in a gap, follow the edge to the nearest open end.
      if(ctx.ground(m,e.x+x,e.z+z)){e.x+=x;e.z+=z;}
      else e.z+=e.z<.5?-.1:.1;
    }
    if(s.now>=e.attackAt&&distance(e,p)<=1.8){
      ctx.hurt(m,p,6,true,e);
      e.attackAt=s.now+2000;
    }
  }
}

export function clearFloor(m){
  const run=m.endless,s=m.journey;
  run.completed=run.floor;
  run.lastMs=s.now-s.startedAt;
  run.elapsed+=run.lastMs;
  run.pickUntil=run.boss?s.now+10000:0;
  for(const p of m.players){
    p.floorShield=0;
    p.barriers=[];
    if(run.pickUntil&&supplyDefault(p)==='skip')run.choices[p.id]='skip';
  }
}

export function supplyAvailable(p,key){
  if(p.out||p.left||p.hp<=0&&!p.reviveAt)return false;
  if(key==='shield')return true;
  if(key==='heal')return p.hp>0&&p.hp<p.maxHp;
  return key==='energy'&&p.hp>0&&p.energy<100;
}

export function supplyDefault(p){
  return ['heal','energy','shield'].find(key=>supplyAvailable(p,key))||'skip';
}

function choose(run,p,key,now,automatic=false){
  run.choices[p.id]=key;
  if(key==='skip')return;
  // A pending revival can reserve a shield, never restore a life here.
  let gain=20;
  if(key==='heal')gain=restored(p,30,now);
  if(key==='energy'){
    const before=p.energy;
    p.energy=Math.min(100,before+30);
    gain=p.energy-before;
  }
  p.supplyReceipt={floor:run.floor,automatic,gain};
}

export function expirePicks(m,now){
  const run=m.endless;
  if(!run.pickUntil||now<run.pickUntil)return;
  for(const p of m.players)if(!Object.hasOwn(run.choices,p.id))choose(run,p,supplyDefault(p),now,true);
  run.pickUntil=0;
  beginBoons(m,now);
}

export function floorAction(m,p,{type,target},now,create){
  const s=m.journey,run=m.endless;
  if(!run||s.phase!=='cleared')return fail('请先完成本层');
  expirePicks(m,now);
  if(run.boonUntil)return fail('请先完成强化选择');
  if(type==='endlessPick'){
    if(!run.pickUntil||Object.hasOwn(run.choices,p.id)||!bonus.includes(target))return fail('本层补给不可重复选择');
    if(!supplyAvailable(p,target))return fail('此项补给当前无效，请选择其他补给');
    choose(run,p,target,now);
    if(m.players.every(q=>Object.hasOwn(run.choices,q.id))){
      run.pickUntil=0;
      beginBoons(m,now);
    }
    return ok('补给已选择');
  }
  if(m.strategy&&run.pickUntil)return fail('请等待全队补给后再选强化');
  if(run.pickUntil&&!Object.hasOwn(run.choices,p.id))return fail('请先选择补给');
  if(m.players.some(q=>q.left||q.online===false))return fail('等待队友重连');
  if(!run.votes.includes(p.id))run.votes.push(p.id);
  if(run.votes.length===run.count){
    create(m,{seed:s.seed,now});
    return ok('进入第 '+run.floor+' 层');
  }
  return ok('已就绪，等待队友');
}
