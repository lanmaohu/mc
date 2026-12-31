import { escapeRoute, walkable } from '../scripts/arcade/journeySafety.js';

const dist=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const command=(type,target)=>({action:target?{type,target}:{type}});
const priority=['spring','heart','breaker','flame','thunder','focus'];

// This helper accepts a single client snapshot. It uses no hidden seat data,
// enemy IDs in commands, random seeds, stored checkpoints or server methods.
export function strategyPilot(m){
  const s=m.journey,r=m.endless,p=m.me;
  if(!s||!r||m.paused||m.result||m.stage!=='play')return {};
  if(r.boonUntil){
    const pick=p.boonPick;
    if(!pick||pick.choice)return {};
    const next=priority.find(k=>pick.options.includes(k));
    const old=priority.findLast(k=>p.boons.includes(k));
    const choice=p.boons.length<3?next:priority.indexOf(old)>priority.indexOf(next)?next+'-'+old:'keep';
    return command('endlessBoon',pick.floor+'-'+choice);
  }
  if(s.phase==='cleared'){
    if(r.pickUntil){
      if(r.choices[p.id])return {};
      return command('endlessPick',p.hp>0&&p.maxHp-p.hp>=20?'heal':'shield');
    }
    return r.votes.includes(p.id)?{}:command('endlessNext');
  }
  if(s.phase==='prepare'){
    if(s.readyIds.includes(p.id)||s.until-m.time<=2000)return {};
    const item=['shard','pill'].find(k=>p.progress?.relics?.includes(k)&&!p.loadout.includes(k));
    if(item&&p.loadout.length<2)return command('equip',item);
    return command('prepareNow');
  }
  if(s.phase!=='fight'||p.hp<=0||p.out)return {};
  const shouldHeal=p.role==='tangseng'&&m.time>=p.skillAt&&
    m.players.some(q=>q.hp>0&&q.hp<=q.maxHp-35&&dist(p,q)<=5);
  const decision=shouldHeal?command('skill'):{};
  const targets=s.mobs.filter(e=>e.hp>0&&!e.guarded);
  if(r.boss){
    const body=[s.boss,...s.clones].find(e=>e.shadow&&e.hp>0);
    if(body)targets.push(body);
  }
  const enemy=targets.sort((a,b)=>dist(p,a)-dist(p,b))[0];
  const d=enemy?dist(p,enemy):Infinity;
  const yaw=enemy?Math.atan2(p.x-enemy.x,p.z-enemy.z):0;
  const pitch=enemy?Math.atan2(enemy.y-p.y-.65,d):0;
  const route=escapeRoute(s,p,s.now,0);
  let forward=0,side=0;
  if(route.state==='move'){
    forward=-route.dx*Math.sin(yaw)-route.dz*Math.cos(yaw);
    side=route.dx*Math.cos(yaw)-route.dz*Math.sin(yaw);
  }else if(enemy&&route.state==='none'){
    forward=d>2.65?1:d<2?-1:0;
    const open=(f,t)=>[.25,.5,.8].every(k=>walkable(s,{
      x:p.x+k*(t*Math.cos(yaw)-f*Math.sin(yaw)),
      z:p.z-k*(t*Math.sin(yaw)+f*Math.cos(yaw))
    }));
    if(forward&&!open(forward,0)){
      side=open(0,1)?1:open(0,-1)?-1:0;
      forward=0;
    }
  }
  const bow=d>8||route.state==='hold'&&d>3;
  decision.input={yaw,pitch,side,forward,attack:!!enemy,bow:!!enemy&&bow};
  return decision;
}
