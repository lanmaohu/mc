import * as board from '../sky/board.js';
import * as round from '../sky/round.js';
import * as market from '../sky/economy.js';
import * as magic from '../sky/powers.js';
import * as siege from '../arcade/defense.js';
import * as journey from '../arcade/journey.js';
import { initIsland, islandSolid, islandBag, islandAction, stepIsland, islandBlocks } from '../arcade/island.js';
import { initFloors, floorSolid, floorBoost, stepFloors, floorBlocks } from '../arcade/floors.js';
import { initRace, raceSolid, resetRunner, stepRace, raceBlocks } from '../arcade/races.js';
import { add,cell,coord,dist,eye,facing,look,obstructed,pick,position,lineOfSight,move,clamp } from '../arcade/motion.js';

const ok={ok:true};
const fail=reason=>({ok:false,reason});
const alive=p=>p.online&&!p.left&&!p.out&&!p.eliminated&&!p.respawnAt&&p.hp>0&&!p.race?.done;
export const participants=m=>m.players.filter(p=>!p.left&&(!p.out||m.mode==='journey')&&!p.eliminated&&!p.race?.done);
const coop=m=>m.mode==='siege'?siege:journey;
const notice=(m,text,team)=>{if(text)m.news={at:m.time,text,team};};
export function createGame(settings,people,island){
  const players=people.map((p,i)=>({
    id:p.id,team:p.team,name:p.name,role:p.role,progress:p.progress||{cleared:[],unlocked:1},relic:p.relic||'',
    online:true,hp:100,x:0,y:.5,z:4+i,vy:0,pitch:0,yaw:p.team==='red'?-Math.PI/2:Math.PI/2,
    remaining:45000,seq:0,receipts:[],bestSplits:p.bestSplits
  }));
  const m={...settings,players,version:1,time:0,shots:[],stage:'countdown',countdown:settings.mode==='race'?3000:5000};
  switch(m.mode){
    case 'bed':{
      Object.assign(m,round.createRound({id:m.id,players,size:m.size,variant:m.variant}));
      m.mines=market.makeMines(board.MINES);
      m.players.forEach((p,i)=>{Object.assign(p,{...players[i],...p});market.kit(p);Object.assign(p,board.safeSpawn(m,p));});
      break;
    }
    case 'siege': siege.create(m,{seed:m.seed});break;
    case 'journey':journey.create(m,{stage:m.chapter||undefined});break;
    case 'island':initIsland(m,island,m.players[0].id);break;
    case 'race':initRace(m,m.course);break;
    case 'floors':initFloors(m,m.seed);break;
    default:throw Error('unknown arcade mode');
  }
  for(const p of m.players) {
    if(m.mode==='race'||m.mode==='island')p.yaw=-Math.PI/2;
    if(['siege','journey','floors'].includes(m.mode))p.yaw=Math.atan2(p.x,p.z);
    p.grounded=true;
  }
  return m;
}

export function terrain(m){
  switch(m.mode){
    case 'bed':return (x,y,z)=>board.solid(m,{x,y,z});
    case 'island':return (x,y,z)=>islandSolid(m,x,y,z);
    case 'floors':return (x,y,z)=>floorSolid(m,x,y,z);
    case 'race':return (x,y,z)=>raceSolid(m,x,y,z);
    case 'siege':return (x,y,z)=>y===0?Math.max(Math.abs(x),Math.abs(z))<=21:
      y>0&&y<=2&&siege.blocked(m,x,z);
    case 'journey':return (x,y,z)=>y===0?Math.max(Math.abs(x),Math.abs(z))<=15&&journey.ground(m,x,z):
      y>0&&y<=2&&journey.blocked(m,x,z);
  }
}

function push(q,from,force) {
  const len=Math.hypot(q.x-from.x,q.z-from.z)||1;
  q.kx=(q.x-from.x)/len*force*.29;
  q.kz=(q.z-from.z)/len*force*.29;
}
function shoot(m,p,type){
  const fire=type==='fireball';
  if((fire?m.variant!=='magic':!p.bow)||!p.bag[type])return fail(fire?'没有火焰弹':'需要弓和箭');
  if((p.shotAt||0)>m.time)return fail('准备中');
  p.bag[type]--;p.shotAt=m.time+400;
  magic.active(p);
  m.shots.push({...eye(p),type,kind:type,owner:p.id,team:p.team,aim:look(p.yaw,p.pitch),range:fire?20:24});
  return ok;
}
function updateShots(m,solid){
  m.shots=m.shots.filter(s=>{
    const source=m.players.find(p=>p.id===s.owner);
    if(s.type==='tnt'){
      if(s.at>m.time)return true;
      board.blast(m,s,'tnt');
      for(const q of m.players){
        if(!alive(q)||dist(q,s)>=4||(q.team===s.team&&q!==source))continue;
        magic.damage(m,source,q,Math.max(1,Math.round(50*(1-dist(q,s)/4))),'tnt');
      }
      notice(m,'TNT 爆炸');return false;
    }
    for(let i=0;i<(s.type==='arrow'?8:4);i++){
      Object.assign(s,add(s,s.aim,.15));s.range-=.15;
      const c=cell(s);
      const target=m.players.find(q=>alive(q)&&q.team!==s.team&&Math.abs(q.y+.85-s.y)<.95&&Math.hypot(q.x-s.x,q.z-s.z)<.46);
      const wall=solid(c.x,c.y,c.z);
      if(!target&&!wall&&s.range>0)continue;
      if(s.type==='arrow'){
        if(!wall&&target&&magic.damage(m,source,target,20,'arrow'))push(target,s,1);
      }else{
        board.blast(m,s,'fireball');
        for(const q of m.players){
          if(alive(q)&&q.team!==s.team&&dist({...position(q),y:q.y+.8},s)<=2&&magic.damage(m,source,q,15,'fireball'))push(q,s,2);
        }
      }
      return false;
    }
    return true;
  });
}
function skill(m,p,solid) {
  let dash=position(p),bridge;
  if(p.role==='wukong'){
    const f=look(p.yaw);
    for(let i=1;i<=40;i++){
      const pt=add(p,f,i*.2);
      if(Math.abs(pt.x)>34||Math.abs(pt.z)>24||obstructed(solid,pt.x,pt.y,pt.z)||
        m.players.some(q=>q!==p&&alive(q)&&dist(q,pt)<.68))break;
      dash=pt;
    }
  }
  if(p.role==='steve'){
    const {start,dir}=facing(p,solid,6);
    bridge=board.bridge(start,dir,6);
    const res=board.place(m,p,bridge,'cloud',{skill:true,preview:true});
    if(!res.ok)return res;
  }
  const res=magic.cast(m,p,{visible:(a,b)=>lineOfSight(a,b,solid),dash,bridge});
  if(res.ok){
    for(const k of res.pushes||[])push(m.players.find(q=>q.id===k.id),p,k.distance);
    for(const c of res.bridge||[])m.blocks[coord(c)]='cloud';
  }
  return res;
}

function safePearl(m,p){
  const dest=board.safeSpawn(m,p);
  return dest&&board.inZone(dest,m.time)?dest:null;
}
function bedAction(m,p,a,solid){
  const {type,item}=a;
  if(type==='buy'){
    const result=market.buy(m,p,item,String(a.seq),board.BASES[p.team].shop,m.id);
    // The authoritative sequence ledger below also covers retries after reconnect.
    // Avoid carrying a second, unbounded log of rejected purchases in checkpoints.
    if(m.shopReceipts)delete m.shopReceipts[JSON.stringify([p.id,String(a.seq)])];
    return result;
  }
  if(type==='skill')return skill(m,p,solid);
  if(type==='use'){
    if(item==='fireball')return shoot(m,p,item);
    if(item==='tnt'){
      const t=facing(p,solid).target;
      if(!p.bag.tnt||!t?.before||dist(p,t.hit)>3)return fail('请瞄准 3 格内方块点燃 TNT');
      p.bag.tnt--;magic.active(p);
      m.shots.push({...t.before,owner:p.id,team:p.team,type:'tnt',at:m.time+2500});return ok;
    }
    if(!['heal','pearl','double','veil'].includes(item))return fail('请选择药水或道具');
    return magic.useItem(m,p,item,{grounded:p.grounded,spawn:safePearl(m,p)});
  }
  if(type==='place'){
    const n=Number.isInteger(a.n)&&a.n>=1&&a.n<=4?a.n:1;
    const {start,dir}=facing(p,solid,n);
    if(!start||!['cloud','wood','stone'].includes(item))return fail('瞄准方块或站到桥头');
    if(n>1&&a.origin!==coord(start))return fail('起点变化，请重新预览');
    const res=board.place(m,p,board.bridge(start,dir,n),item);
    if(res.ok)magic.active(p);
    return res;
  }
  return fail('当前操作不可用');
}

function act(m,p,a,solid){
  if(m.mode==='race'&&a.type==='reset'&&!p.race.done){resetRunner(m,p);return ok;}
  if(m.mode==='journey'&&['next','retry','equip'].includes(a.type)){
    if(a.type!=='equip'&&m.players.find(q=>!q.left&&q.online)!==p)return fail('由队长选择下一关');
    return journey.act(m,p,{type:a.type,target:a.target},m.time);
  }
  if(m.mode==='siege'&&['start','stop'].includes(a.type))return siege.act(m,p,{type:a.type},m.time);
  if(!alive(p))return fail('请等待复活');
  if(m.mode==='bed')return bedAction(m,p,a,solid);
  const {target,start}=facing(p,solid);
  if(m.mode==='island'){
    const pos=a.type==='mine'?facing(p,(x,y,z)=>m.island.blocks[[x,y,z]]).target?.hit:a.type==='place'?start:target?.hit;
    if(['mine','place'].includes(a.type)&&(!pos||dist(p,pos)>4))return fail('请瞄准附近的方块');
    return islandAction(m,p,{type:a.type,item:a.item,amount:1,...pos});
  }
  if(m.mode==='siege'||m.mode==='journey'){
    const d=look(p.yaw);
    const pos=a.type==='skill'?{x:d.x,z:d.z}:cell(add(p,d,2));
    return coop(m).act(m,p,{type:a.type,target:a.target,x:pos.x,z:pos.z},m.time);
  }
  return fail('本局没有这项操作');
}
export function action(m,p,a){
  if(!a||!Number.isSafeInteger(a.seq)||a.seq<1||typeof a.type!=='string'||
    [a.item,a.origin,a.target].some(k=>k!==undefined&&(typeof k!=='string'||k.length>90||['__proto__','constructor','prototype'].includes(k))))return fail('无效操作');
  const signature=JSON.stringify([a.type,a.item,a.origin,a.target,a.n]);
  if(a.seq<=p.seq)return p.receipts.find(x=>x.seq===a.seq&&x.signature===signature)?.result??fail('操作已过期');
  const raw=act(m,p,a,terrain(m));
  const result={ok:!!raw?.ok,message:raw?.message||raw?.reason||(raw?.ok?'已完成':'操作不可用')};
  p.seq=a.seq;
  p.receipts.push({seq:a.seq,signature,result});
  if(p.receipts.length>16)p.receipts.shift();
  return result;
}

function swing(m,p,u,solid) {
  if(u.tap){u.tap=false;u={...u,attack:true};}
  const charging=u.bow&&u.attack;
  if(charging)p.charge??=m.time;
  if(!charging)p.charge=null;
  if((!u.attack||charging&&m.time-p.charge<1000)||m.time<(p.swungAt||0))return;
  p.swungAt=m.time+(charging?1000:600);p.swing=(p.swing||0)+1;
  if(charging)p.charge=m.time;
  if(m.mode!=='bed'){
    const game=coop(m);
    const t=(!charging&&m.journey?.webs.find(q=>q.player===p.id)) || pick(p,game.targets(m),solid,charging?24:3.2);
    if(t)game.hit(m,p,t.id,charging?'bow':'sword',m.time);
    return;
  }
  if(charging){shoot(m,p,'arrow');return;}
  magic.active(p);
  const projectile=m.shots.find(s=>{
    if(s.type!=='fireball'||s.team===p.team)return false;
    const v=eye(p),d=look(p.yaw,p.pitch),len=dist(v,s);
    return len<=2&&dist(add(v,d,len),s)<.48&&lineOfSight(p,{...s,y:s.y-.9},solid);
  });
  if(projectile&&magic.reflect(m,p,projectile,true)?.ok){
    Object.assign(projectile,{aim:look(p.yaw,p.pitch),owner:p.id,team:p.team});return;
  }
  const q=pick(p,m.players.filter(q=>alive(q)&&q.team!==p.team),solid,3);
  if(q&&magic.melee(m,p,q,true)?.ok)push(q,p,.7);
}
function excavate(m,p,u,solid) {
  const target=u.dig?facing(p,solid).target:null;
  const team=target&&board.bedAt(m,target.hit);
  if(team&&team!==p.team&&!p.dig){
    notice(m,'有人在拆你的床！',team);
  }
  const attempt=round.digBed(m,p,team,team?Math.max(target.t,dist(p,target.hit)):Infinity);
  if(attempt.broken)notice(m,attempt.message);
  if(!target||team||!['cloud','wood','stone'].includes(target.type)||dist(p,target.hit)>3){
    p.mining=null;return;
  }
  magic.active(p);
  const key=coord(target.hit);
  if(p.mining?.key!==key)p.mining={key,start:m.time,duration:market.digTime(m,p,target.type)};
  if(m.time-p.mining.start>=p.mining.duration){board.breakBlock(m,target.hit);p.mining=null;}
}
const restInput=p=>({yaw:p.yaw,pitch:p.pitch,forward:0,side:0});
export function readInput(data){
  const num=(v,cap)=>Number.isFinite(v)?clamp(v,-cap,cap):0;
  return {yaw:num(data.yaw,Math.PI*2),pitch:num(data.pitch,1.55),forward:num(data.forward,1),
    side:num(data.side,1),crouch:!!data.crouch,jump:!!data.jump,attack:!!data.attack,dig:!!data.dig,bow:!!data.bow};
}
export function advance(m,inputs){
  m.time+=50;
  if(m.mode==='bed'){
    const phase=round.phase(m);
    if(phase.result)return phase.result;
    for(const e of phase.events)notice(m,e);
  }
  const solid=terrain(m);
  for(const p of m.players){
    if(!alive(p))continue;
    if(m.time>inputs.get(p.id)?.validUntil)inputs.delete(p.id);
    const input=inputs.get(p.id)??restInput(p);
    if(input.side||input.forward)p.movedAt=m.time;
    if(m.time<(p.webUntil||0)){swing(m,p,input,solid);continue;}
    if(['failed','cleared'].includes(m.journey?.phase))continue;
    move(p,input,solid,m,()=>m.mode==='floors'?floorBoost(m,p):p.doubleUntil>m.time&&!p.extra);
    if(['siege','journey'].includes(m.mode)){
      const bound=m.mode==='siege'?20:14;
      p.x=clamp(p.x,-bound,bound);p.z=clamp(p.z,-bound,bound);
      if(p.y< -5){p.hp=0;p.y=.5;}
    }
    if(['bed','siege','journey'].includes(m.mode))swing(m,p,input,solid);
  }
  switch(m.mode){
    case 'bed':{
      updateShots(m,solid);
      round.storm(m,board.inZone);
      for(const team of magic.teamTick(m,board.ground)||[])notice(m,'敌人进入我方基地！',team);
      for(const p of m.players)if(alive(p)){
        magic.itemTick(m,p,{grounded:p.grounded,spawn:safePearl(m,p)});
        excavate(m,p,inputs.get(p.id)||{},solid);
      }
      market.mineTick(m);
      const settled=round.settle(m,board.safeSpawn,market.kit);
      for(const e of settled.events)notice(m,e);
      return settled.result;
    }
    case 'island':return stepIsland(m);
    case 'floors':return stepFloors(m);
    case 'race':return stepRace(m);
    case 'siege':{
      const s=siege.step(m,m.time);
      if(s.phase==='ended')return {reason:s.reason||'围城结束',winners:[]};
      break;
    }
    case 'journey':{
      const s=journey.step(m,m.time);
      if(s.phase==='cleared'){
        for(const reward of s.awards){
          const p=m.players.find(q=>q.id===reward.id);
          if(p)p.earnedStage=Math.max(p.earnedStage||0,reward.stage);
        }
      }
      if(s.phase==='cleared'&&s.stage===7)return {reason:'七关通关',winners:m.players.filter(p=>!p.left&&p.online&&p.eligible).map(p=>p.id)};
    }
  }
  return null;
}
export function disconnectGame(m,p){
  p.online=false;p.dig=p.channel=p.mining=p.charge=null;
  if(m.mode==='race'&&!p.race.done)resetRunner(m,p,true);
  if(m.mode==='journey')journey.disconnect(m,p);
  if(m.mode==='siege')siege.disconnect(m,p);
}
export function blocksFor(m){
  switch(m.mode){
    case 'island':return islandBlocks(m);
    case 'race':return raceBlocks(m);
    case 'floors':return floorBlocks(m);
    default:return [];
  }
}
export function ownData(m,p){
  return {...p,bag:m.mode==='island'?islandBag(m,p):p.bag,receipts:undefined,bestSplits:undefined};
}
export function verdict(m,p){
  p.left=true;p.out=true;p.online=false;p.hp=0;p.respawnAt=null;
  const remaining=participants(m);
  if(!remaining.length&&m.mode==='journey'&&m.players.some(q=>q.earnedStage))return {reason:'已保存通关进度'};
  if(!remaining.length && m.mode!=='race')return {abort:true,reason:'本局已中止'};
  if(m.mode==='bed'){
    if(!remaining.some(q=>q.team===p.team))return {winner:p.team==='red'?'blue':'red',reason:'对方全员离场'};
  }else if(m.mode==='floors'){
    p.eliminated=true;
    if(remaining.length===1)return {winners:[remaining[0].id],reason:'最后一人'};
  }else if(m.mode==='island'&&m.players[0]===p)return {reason:'岛主已保存并离开'};
  if(m.mode==='race'&&!remaining.length)return {winners:[],reason:'比赛结束'};
}
