import * as fort from '../sky/bastion.js';
import { checkRules } from '../sky/workshopRules.js';
import { checkCards } from '../sky/workshopCards.js';
import { clearRuleEffects, clearRuleState, initRuleState } from '../sky/ruleEngine.js';
import * as cache from '../sky/cache.js';
import {startSeries} from '../sky/series.js';
import { trainingEvent } from '../sky/training.js';
import {leader} from '../arcade/campaign.js';
import { botTick } from '../sky/bots.js';
import { tickBeacon } from '../sky/beacon.js';
import { buildAction } from '../sky/construction.js';
import { tacticalAction, tickTactics, invalidateOrders } from '../sky/tactics.js';
import { feedback, count, received } from '../arcade/feedback.js';
import * as board from '../sky/board.js';
import { matchMap } from '../sky/maps.js';
import * as round from '../sky/round.js';
import * as market from '../sky/economy.js';
import * as magic from '../sky/powers.js';
import * as journey from '../arcade/journey.js';
import { add,cell,coord,dist,eye,facing,look,obstructed,pick,position,lineOfSight,move,clamp } from '../arcade/motion.js';

const ok={ok:true};
const fail=reason=>({ok:false,reason});
const alive=p=>p.online&&!p.left&&!p.out&&!p.eliminated&&!p.respawnAt&&p.hp>0;
export const participants=m=>m.players.filter(p=>!p.bot&&!p.left&&(m.series||(!p.out||m.mode==='journey')&&!p.eliminated));
const notice=(m,text,team)=>{if(text)m.news={at:m.time,text,team};};
export function createGame(settings,people){
  if (settings.workshop !== undefined) {
    const { workshop, mode, variant, mapId, mapChoice, bestOf, practice, difficulty, size } = settings;
    const rules = checkRules(workshop?.rules);
    const cards = checkCards(workshop?.cards === undefined && workshop?.format === 1 ? [] : workshop?.cards);
    if (!rules || !cards || workshop.format !== (cards.length ? 2 : 1) || mode !== 'bed' || variant !== 'magic' ||
        (mapId !== undefined && mapId !== 'palace') || (mapChoice !== undefined && mapChoice !== 'palace') ||
        (bestOf !== undefined && bestOf !== 1) ||
        (practice && (practice !== 'solo' || size !== 1 || difficulty !== 'normal'))) {
      throw new RangeError('工坊规则或对局设置无效');
    }
    // Never retain a mutable reference to the draft or invitation.
    settings = { ...settings, mapId: 'palace', mapChoice: 'palace',
      workshop: Object.freeze({ ...workshop, rules: Object.freeze(rules),
        ...(workshop.cards !== undefined ? {cards: Object.freeze(cards.map(Object.freeze))} : {}) }) };
  }
  if(settings.practice){
    const allies=settings.practice==='ally'?1:0;
    if(settings.mode!=='bed'||people.length!==settings.size-allies||people.some(p=>p.team!=='red'))
      throw Error('练习队伍人数无效');
    people=people.concat(Array.from({length:settings.size+allies},(_,i)=>({
      id:'cpu-'+i,team:i<allies?'red':'blue',bot:true,
      name:'电脑 · '+['逐云','流星','飞羽'][i],role:['wukong','bajie','shaseng'][i]
    })));
  }
  const players=people.map((p,i)=>({
    id:p.id,team:p.team,name:p.name,role:p.role,...(settings.mode==='journey'&&p.honor?{honor:p.honor,wearCape:!!p.honor.worn}:{}),
    ...(settings.mode==='journey'&&p.growth?{growth:p.growth}:{}),progress:p.progress||{cleared:[],unlocked:1},relic:p.relic||'',
    ...(settings.mode==='bed'?{duty:p.duty}:{}),...(p.bot?{bot:true}:{}),online:true,hp:100,x:0,y:.5,z:4+i,vy:0,pitch:0,yaw:p.team==='red'?-Math.PI/2:Math.PI/2,
    remaining:45000,seq:0,receipts:[],stats:{}
  }));
  const m={...settings,players,version:1,time:0,shots:[],stage:'countdown',countdown:5000};
  switch(m.mode){
    case 'bed':{
      Object.assign(m,round.createRound({id:m.id,players,size:m.size,variant:m.variant}));
      const map=matchMap(m);
      m.mapId=map.id;m.mapVersion=map.version;
      m.mines=market.makeMines(map.mines);
      cache.initCache(m);
      fort.initBastion(m);
      initRuleState(m);
      m.players.forEach((p,i)=>{Object.assign(p,{...players[i],...p});market.kit(p);Object.assign(p,board.safeSpawn(m,p));});
      break;
    }
    case 'journey':journey.create(m,{stage:m.chapter||undefined,seed:m.seed});break;
    default:throw Error('unknown arcade mode');
  }
  for(const p of m.players) {
    if(m.mode==='journey')p.yaw=Math.atan2(p.x,p.z);
    p.grounded=true;
  }
  startSeries(m);
  return m;
}

export function terrain(m){
  switch(m.mode){
    case 'bed':return (x,y,z)=>board.solid(m,{x,y,z});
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
  const blast=type==='arrow'&&cache.hasBlast(m,p);
  if(!blast&&((fire?m.variant!=='magic':!p.bow)||!p.bag[type]))return fail(fire?'没有火焰弹':'需要弓和箭');
  if((p.shotAt||0)>m.time)return fail('准备中');
  if(blast)cache.consumeBlast(m,p);else p.bag[type]--;
  p.shotAt=m.time+400;
  magic.active(p);
  m.shots.push({...eye(p),type,kind:type,...(blast?{blast:true}:{}),owner:p.id,team:p.team,aim:look(p.yaw,p.pitch),range:fire?20:24});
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
      const target=m.players.find(q=>alive(q)&&q.team!==s.team&&(!s.blast||!(q.veilUntil>m.time))&&Math.abs(q.y+.85-s.y)<.95&&Math.hypot(q.x-s.x,q.z-s.z)<.46);
      const wall=solid(c.x,c.y,c.z);
      if(!target&&!wall&&s.range>0)continue;
      if(s.blast){
        if(wall||target)cache.detonateCache(m,source,s,solid);
        return false;
      }
      if(s.type==='arrow'){
        if(wall==='tower')fort.arrowTower(m,source,c);
        else if(!wall&&target&&magic.combatHit(m,source,target,20,'arrow'))push(target,s,1);
      }else{
        board.blast(m,s,'fireball');
        for(const q of m.players){
          if(alive(q)&&q.team!==s.team&&dist({...position(q),y:q.y+.8},s)<=2&&magic.combatHit(m,source,q,15,'fireball'))push(q,s,2);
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
  return dest&&board.inZone(dest,m.time,m)?dest:null;
}
function bedAction(m,p,a,solid){
  const {type,item}=a;
  if(type==='bastion')return fort.bastionAction(m,p,a);
  if(['buy','trap','chest','ping'].includes(type))return tacticalAction(m,p,a);
  if(type==='edge'){p.safeEdge=!p.safeEdge;return ok;}
  if(type==='bridge'||type==='wrap'){
    const result=buildAction(m,p,a);
    if(result.ok)magic.active(p);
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
    if(m.time-p.bridgeAt<750)return fail('搭桥间隔 0.75 秒');
    const n=Number.isInteger(a.n)&&a.n>=1&&a.n<=4?a.n:1;
    const {start,dir}=facing(p,solid,n);
    if(!start||!['cloud','wood','stone'].includes(item))return fail('瞄准方块或站到桥头');
    if(n>1&&a.origin!==coord(start))return fail('起点变化，请重新预览');
    const res=board.place(m,p,board.bridge(start,dir,n),item);
    if(res.ok){p.bridgeAt=m.time;magic.active(p);}
    return res;
  }
  return fail('当前操作不可用');
}

function act(m,p,a,solid){
  if(m.mode==='journey'&&['next','retry','equip','handover','prepareNow','blessing','mirror','vote','leaveMirror','endlessPick','endlessBoon','endlessNext'].includes(a.type)){
    return journey.act(m,p,{type:a.type,target:a.target},m.time);
  }
  if(!alive(p))return fail('请等待复活');
  if(m.mode==='bed')return bedAction(m,p,a,solid);
  if(m.mode==='journey'){
    const d=look(p.yaw);
    const pos=a.type==='skill'?{x:d.x,z:d.z}:cell(add(p,d,2));
    return journey.act(m,p,{type:a.type,target:a.target,x:pos.x,z:pos.z},m.time);
  }
  return fail('本局没有这项操作');
}
export function action(m,p,a){
  if(!a||!Number.isSafeInteger(a.seq)||a.seq<1||typeof a.type!=='string'||
    [a.item,a.origin,a.target,a.token].some(k=>k!==undefined&&(typeof k!=='string'||k.length>90||['__proto__','constructor','prototype'].includes(k))))return fail('无效操作');
  const signature=JSON.stringify([a.type,a.item,a.origin,a.target,a.n,a.token]);
  if(a.seq<=p.seq)return p.receipts.find(x=>x.seq===a.seq&&x.signature===signature)?.result??fail('操作已过期');
  const raw=act(m,p,a,terrain(m));
  if(raw?.ok&&m.mode==='bed'&&!p.bot)trainingEvent(m,p,{type:a.type,item:a.item});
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
    const game=journey;
    const t=(!charging&&(m.journey?.webs.find(q=>q.player===p.id)||m.journey?.mobs.find(q=>q.kind==='cage'&&q.player===p.id))) || pick(p,game.targets(m),solid,charging?24:3.2);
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
  if(q){if(magic.melee(m,p,q,true)?.ok)push(q,p,.7);}
  else fort.meleeTower(m,p,solid);
}
function excavate(m,p,u,solid,ruleEvents) {
  const target=u.dig?facing(p,solid).target:null;
  const team=target&&board.bedAt(m,target.hit);
  // Holding dig across a bed shield must not start a new channel. Digging
  // the outer blocks remains available while the shield is up.
  if(!u.dig||!team||team!==p.shieldHold)delete p.shieldHold;
  if(team&&team!==p.team&&fort.isShielded(m,team))p.shieldHold=team;
  if(team&&p.shieldHold===team){p.dig=p.mining=null;return;}
  if(team&&team!==p.team&&!p.dig){
    notice(m,'有人在拆你的床！',team);
  }
  const attempt=round.digBed(m,p,team,team?Math.max(target.t,dist(p,target.hit)):Infinity);
  if(attempt.broken){
    ruleEvents?.push({type:'break',actor:p,lost:attempt.broken});
    fort.clearFallen(m);
    notice(m,attempt.message);
    for(const q of m.players) feedback(q,'bed',q.team===attempt.broken?-1:1,m.time);
  }
  if(!target||team||!['cloud','wood','stone'].includes(target.type)||dist(p,target.hit)>3){
    p.mining=null;return;
  }
  magic.active(p);
  const key=coord(target.hit);
  const duration=market.digTime(m,p,target.type,target.hit);
  if(p.mining?.key!==key||p.mining.kind!==target.type||p.mining.duration!==duration){
    p.mining={key,start:m.time,kind:target.type,duration};
  }
  if(m.time-p.mining.start>=p.mining.duration){board.breakBlock(m,target.hit);p.mining=null;}
}
const restInput=p=>({yaw:p.yaw,pitch:p.pitch,forward:0,side:0});
export function readInput(data){
  const num=(v,cap)=>Number.isFinite(v)?clamp(v,-cap,cap):0;
  return {yaw:num(data.yaw,Math.PI*2),pitch:num(data.pitch,1.55),forward:num(data.forward,1),
    side:num(data.side,1),crouch:!!data.crouch,jump:!!data.jump,attack:!!data.attack,dig:!!data.dig,bow:!!data.bow};
}
export function advance(m,inputs){
  if(m.ruleState && (m.paused || m.result || m.stage!=='play'))return m.result;
  m.time+=50;
  if(m.mode==='bed'){
    const phase=round.phase(m);
    fort.clearFallen(m);
    if(phase.result)return phase.result;
    if (phase.events.length) notice(m, phase.events.join(' · '));
    tickTactics(m);
    if(m.practice)botTick(m,inputs,(p,cmd)=>action(m,p,{...cmd,seq:p.seq+1}));
  }
  const solid=terrain(m);
  for(const p of m.players){
    if(!alive(p))continue;
    if(m.time>inputs.get(p.id)?.validUntil)inputs.delete(p.id);
    const input=inputs.get(p.id)??restInput(p);
    if(input.side||input.forward)p.movedAt=m.time;
    if(m.time<(p.webUntil||0)||m.journey?.mobs.some(e=>e.kind==='cage'&&e.player===p.id&&e.hp>0)){swing(m,p,input,solid);continue;}
    if(m.endless?.boonUntil||['failed','cleared'].includes(m.journey?.phase))continue;
    move(p,input,solid,m,()=>p.doubleUntil>m.time&&!p.extra);
    if(m.mode==='journey'){
      const bound=m.journey?.thunder?.half??14;
      p.x=clamp(p.x,-bound,bound);p.z=clamp(p.z,-bound,bound);
      if(p.y< -5){received(p,p.hp,m.time);p.hp=0;p.y=.5;}
    }
    swing(m,p,input,solid);
  }
  switch(m.mode){
    case 'bed':{
      const ruleEvents=m.ruleState?[]:null;
      updateShots(m,solid);
      round.storm(m,(pos,time)=>board.inZone(pos,time,m));
      for(const team of magic.teamTick(m,(x,z)=>board.ground(x,z,m))||[])notice(m,'敌人进入我方基地！',team);
      for(const p of m.players)if(alive(p)){
        magic.itemTick(m,p,{grounded:p.grounded,spawn:safePearl(m,p)});
        excavate(m,p,inputs.get(p.id)||{},solid,ruleEvents);
      }
      for(const drop of market.mineTick(m)){
        const recipient=m.players.find(q=>q.id===drop.id);
        count(recipient,'resources');
        if(recipient&&!recipient.bot)trainingEvent(m,recipient,drop);
      }
      fort.tickBastion(m);
      const settled=round.settle(m,board.safeSpawn,market.kit,ruleEvents);
      if(settled.events.length)invalidateOrders(m);
      for(const e of settled.events)notice(m,e);
      if(!settled.result){tickBeacon(m);cache.tickCache(m);}
      return settled.result;
    }
    case 'journey':{
      journey.step(m,m.time);
      if(m.endless&&m.journey.phase==='failed')return {reason:m.journey.reason};
    }
  }
  return null;
}
export function disconnectGame(m,p){
  p.buildEpoch=(p.buildEpoch||0)+1;
  delete p.shieldHold;
  p.online=false;p.dig=p.channel=p.mining=p.charge=null;
  if(m.mode==='journey')journey.disconnect(m,p);
  else if(m.mode==='bed'){invalidateOrders(m);cache.interruptCache(m,p);}
}
export function ownData(m,p){
  return {...p,receipts:undefined,feedbackId:undefined,enemyDamage:undefined,
    ...(m.ruleState?{speedLayers:undefined}:{}),
    chargeMs:p.charge==null?0:clamp(m.time-p.charge,0,1000),
    feedback:(p.feedback||[]).filter(e=>m.time-e.at<1600)};
}
export function verdict(m,p){
  clearRuleEffects(m,p);
  p.left=true;p.out=true;p.online=false;p.hp=0;p.respawnAt=null;
  if(m.mode==='journey'){p.eligible=false;leader(m);}
  if(m.mode==='bed')invalidateOrders(m);
  if(m.endless)return {reason:'队员离场，无尽挑战结束'};
  const remaining=participants(m);
  if(m.ruleState&&!remaining.some(q=>q.team===p.team))clearRuleState(m);
  if(!remaining.length&&m.mode==='journey'&&m.players.some(q=>q.earnedStage))return {reason:'已保存通关进度'};
  if(!remaining.length)return {abort:true,reason:'本局已中止'};
  if(m.mode==='bed'){
    if(!remaining.some(q=>q.team===p.team))return {winner:p.team==='red'?'blue':'red',reason:'对方全员离场'};
  }
}
