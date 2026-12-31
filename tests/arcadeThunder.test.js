import test from 'node:test';
import assert from 'node:assert/strict';
import { action, advance, createGame, readInput, terrain } from '../scripts/server/arcadeGame.js';
import { visibleGame } from '../scripts/server/arcadeSession.js';
import { move } from '../scripts/arcade/motion.js';
import { thunderDamage, thunderGoal } from '../scripts/arcade/thunder.js';
import { thunderPilot } from './arcadeThunderPilot.js';

const chapters=[1,2,3,4,5,6,7];
const roles=['steve','wukong','bajie','shaseng','tangseng'];
const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const idle=new Map();
function arena(count=1,seed=42,role='steve'){
  const seats=Array.from({length:count},(_,i)=>({
    id:'p'+i,name:'行者'+i,role,
    progress:{cleared:chapters,stars:Object.fromEntries(chapters.map(n=>[n,2]))}
  }));
  const m=createGame({secret:true,id:'hall',mode:'journey',chapter:7,difficulty:'normal',seed},seats);
  // The session does the network countdown outside the game simulation.
  m.stage='play';
  m.countdown=0;
  return m;
}

const command=(m,p,a)=>action(m,p,{...a,seq:p.seq+1});
function until(m,time,keys){
  while(m.time<time&&['prepare','fight'].includes(m.journey.phase)){
    advance(m,keys?new Map([[m.players[0].id,readInput(keys)]]):idle);
  }
}

function fight(count=1){
  const m=arena(count);
  for(const p of m.players)assert.ok(command(m,p,{type:'prepareNow'}).ok);
  until(m,m.journey.until);
  const s=m.journey,t=s.thunder;
  assert.equal(s.phase,'fight');
  assert.equal(s.until-s.now,180000);
  return {m,s,t,p:m.players[0]};
}

function follow(m){
  const p=m.players[0],goal=thunderGoal(m.journey,p);
  if(!goal)return advance(m,idle);
  const d=distance(p,goal);
  advance(m,new Map([[p.id,readInput({forward:(p.z-goal.z)/d,side:(goal.x-p.x)/d})]]));
}

for(const count of [1,4])test('P4 C2 | '+count+' seats defeat the king with public snapshots and 100 ms inputs for each class',()=>{
  for(const role of roles){
    const m=arena(count,42,role),s=m.journey,t=s.thunder;
    const before=structuredClone(m.players.map(p=>p.progress));
    assert.equal(s.boss.name,'鸣雷大王');
    assert.equal(s.boss.maxHp,1200+(count-1)*800);
    const marked=new Set(),waves=new Set();
    for(let frame=0;frame<2000&&['prepare','fight'].includes(s.phase);frame++){
      if(t.phase==='mark')marked.add(t.target);
      if(t.phase==='wave')waves.add(t.wave);
      const plans=m.players.map(p=>thunderPilot(visibleGame(m,p)));
      const inputs=new Map();
      for(const [i,p] of m.players.entries()){
        const plan=plans[i];
        if(plan.action)assert.ok(command(m,p,plan.action).ok);
        if(plan.input)inputs.set(p.id,readInput(plan.input));
      }
      advance(m,inputs);
      advance(m,inputs);
    }
    assert.equal(s.phase,'cleared',s.reason);
    assert.equal(s.boss.hp,0);
    assert.ok(s.now-s.startedAt<180000);
    assert.ok(t.breaks>=2);
    // A high damage party can finish before the fourth cast.
    assert.ok(marked.size>=Math.min(3,count));
    assert.deepEqual([...marked],m.players.slice(0,marked.size).map(p=>p.id));
    assert.deepEqual([...waves],[1,2]);
    assert.ok(m.players.every(p=>p.damage>0&&p.revives===2&&!p.stats.taken&&!p.earnedStage));
    assert.deepEqual(s.victors,m.players.map(p=>p.id));
    assert.deepEqual(m.players.map(p=>p.progress),before);
    assert.deepEqual(s.awards,[]);
    assert.equal(s.teamCombo,undefined);
  }
});

test('P4 C2 | locked position follows for 2 seconds, freezes for 1, then the exact 6-second opening expires',()=>{
  const {m,s,t,p}=fight();
  assert.equal(thunderDamage(m,20),6);
  until(m,t.nextAt);
  const marked=s.now,origin={x:p.x,z:p.z};
  assert.equal(t.phase,'mark');
  assert.equal(t.target,p.id);
  assert.equal(s.warnings[0].at,marked+2000);
  while(s.now<marked+1950){
    follow(m);
    assert.equal(t.phase,'mark');
    assert.equal(distance(s.warnings[0],p),0);
  }
  assert.ok(distance(p,origin)>1);
  follow(m);
  assert.equal(t.phase,'locked');
  const lock=structuredClone(s.warnings[0]);
  assert.equal(lock.windup,1000);
  assert.equal(lock.at,marked+3000);
  assert.ok(distance(lock,t.pillars[t.lit])<=2);
  while(s.now<lock.at-50){
    follow(m);
    assert.deepEqual(s.warnings[0],lock);
  }
  assert.ok(distance(lock,p)>lock.radius);
  assert.equal(thunderDamage(m,20),6);
  follow(m);
  assert.equal(t.last,'broken');
  assert.equal(t.breaks,1);
  assert.equal(p.hp,100);
  assert.equal(thunderDamage(m,20),20);
  assert.equal(t.brokenUntil,lock.at+6000);
  until(m,t.brokenUntil-50);
  assert.equal(thunderDamage(m,20),20);
  advance(m,idle);
  assert.equal(thunderDamage(m,20),6);
  assert.equal(t.phase,'cooldown');
});

test('P4 C2 | wrong pillar or staying in lightning fails the break, next cast still gives a chance',()=>{
  for(const mistake of ['stay','wrong','both']){
    const {m,s,t,p}=fight();
    until(m,t.nextAt);
    while(t.phase==='mark'){
      if(mistake==='stay')follow(m);
      else advance(m,idle);
    }
    assert.equal(distance(s.warnings[0],t.pillars[t.lit])<=2,mistake==='stay');
    while(t.phase==='locked'){
      if(mistake==='wrong')follow(m);
      else advance(m,idle);
    }
    assert.equal(p.hp,mistake==='wrong'?100:75);
    assert.equal(t.last,'missed');
    assert.equal(t.brokenUntil,0);
    assert.equal(thunderDamage(m,20),6);
    until(m,t.nextAt);
    until(m,t.nextAt);
    until(m,t.nextAt);
    assert.equal(t.phase,'mark');
    while(['mark','locked'].includes(t.phase))follow(m);
    assert.equal(t.last,'broken');
    assert.equal(t.breaks,1);
  }
});

test('P4 C2 | a missing mark restarts at 2 seconds, a restored lock never moves or changes player',()=>{
  const {m,s,p,t}=fight(3);
  until(m,t.nextAt+1450);
  assert.equal(t.target,p.id);
  p.online=false;
  advance(m,idle);
  assert.equal(t.target,m.players[1].id);
  assert.equal(t.nextAt-s.now,2000);
  until(m,t.nextAt+250);
  assert.equal(t.phase,'locked');
  const loaded=JSON.parse(JSON.stringify(m));
  loaded.players[0].online=true;
  const copy=structuredClone(s.warnings);
  until(loaded,t.nextAt-50);
  assert.deepEqual(loaded.journey.warnings,copy);
  advance(loaded,idle);
  assert.equal(loaded.journey.thunder.last,'missed');
  assert.equal(loaded.players[1].hp,75);
  assert.equal(loaded.players[2].hp,100);
  assert.equal(loaded.journey.warnings.length,0);
});

test('P4 C2 | four living seats rotate, concentration attacks affect all players in the locked circle',()=>{
  const {m,s,t}=fight(4);
  const order=[];
  for(const p of m.players)Object.assign(p,{x:0,z:2});
  while(order.length<4&&s.phase==='fight'){
    if(t.phase==='mark'&&order.at(-1)!==t.target)order.push(t.target);
    if(t.phase==='wave'){
      for(const p of m.players)Object.assign(p,{x:s.platforms[0].x,z:s.platforms[0].z});
    }else if(t.phase==='cooldown'){
      for(const p of m.players)Object.assign(p,{x:0,z:2});
    }
    advance(m,idle);
  }
  assert.deepEqual(order,m.players.map(p=>p.id));
  assert.deepEqual(m.players.map(p=>p.hp),[25,25,25,25]);
});

test('P4 C2 | the exact half-HP boundary switches to another pair for a full two seconds, jumping is unsafe',()=>{
  for(const extra of [1,0,-1]){
    const {m,s,t}=fight(4);
    until(m,s.startedAt+8500);
    assert.equal(t.phase,'wave');
    assert.equal(t.wave,1);
    assert.equal(t.nextAt-s.now,2000);
    assert.equal(s.platforms.length,2);
    const pair=structuredClone(s.platforms);
    const other=t.platforms.filter(q=>!s.platforms.includes(q));
    assert.equal(other.length,2);
    s.boss.hp=s.boss.maxHp/2+extra;
    until(m,t.nextAt-50);
    for(const [i,p] of m.players.entries()){
      const spot=[pair[0],pair[1],other[0],{x:0,z:0}][i];
      Object.assign(p,{x:spot.x,z:spot.z,hp:100});
    }
    advance(m,new Map([[m.players[1].id,readInput({jump:true})]]));
    assert.deepEqual(m.players.map(p=>p.hp),[100,80,80,80]);
    if(extra<=0){
      assert.equal(t.wave,2);
      assert.equal(t.phase,'wave');
      assert.deepEqual(s.platforms,other);
      assert.equal(t.nextAt-s.now,2000);
      until(m,t.nextAt-50);
      assert.equal(m.players[0].hp,100);
      advance(m,idle);
      assert.deepEqual(m.players.map(p=>p.hp),[80,60,80,60]);
    }
    assert.equal(t.phase,'cooldown');
    assert.equal(s.platforms.length,0);
    assert.equal(s.warnings.length,0);
  }
});

test('P4 C2 | from every half-block grid point both pairs are reached on foot in under two seconds',()=>{
  const {m,s,t}=fight();
  const solid=terrain(m);
  assert.equal(t.half,7);
  assert.equal(t.pillars.length,4);
  assert.equal(s.gaps.length+s.pillars.length,0);
  t.phase='wave';
  for(const pair of [0,1]){
    s.platforms=t.platforms.slice(pair*2,pair*2+2);
    const [a,b]=s.platforms;
    // Continuous upper bound across both half-rectangles, including the
    // bisector. Tangent entry costs less than 1.5 s without obstructions.
    assert.equal(a.x,-t.half/2);assert.equal(b.x,t.half/2);
    assert.equal(a.z,b.z);
    const maxWalk=Math.hypot(t.half/2,t.half+Math.abs(a.z))-Math.min(a.radius,b.radius);
    assert.ok(maxWalk<5.5*1.5);
    for(let x=-7;x<=7;x+=.5)for(let z=-7;z<=7;z+=.5){
      const p={x,z,hp:100,y:.5,grounded:true};
      let ticks=0;
      while(ticks<36){
        const goal=thunderGoal(s,p);
        if(!goal)break;
        // Ordinary eight-direction keys sampled every 100 ms, no jump,
        // sprint, dash, hero skill, relocation, invulnerability or teleport.
        const dx=goal.x-p.x,dz=goal.z-p.z;
        const snap=Math.tan(Math.PI/8);
        const input=readInput({side:Math.abs(dx)>Math.abs(dz)*snap?Math.sign(dx):0,
          forward:Math.abs(dz)>Math.abs(dx)*snap?-Math.sign(dz):0});
        for(let i=0;i<2;i++)move(p,input,solid,m,()=>false);
        ticks+=2;
      }
      assert.ok(s.platforms.some(o=>distance(p,o)<=o.radius),JSON.stringify([pair,x,z,p.x,p.z]));
      assert.ok(p.grounded&&p.y===.5);
    }
  }
});

test('P4 C2 | one-second escape works even at corners and a crouching player can exit a fresh lock',()=>{
  const {m,s,t,p}=fight();
  t.phase='locked';
  for(const x of [-7,0,7])for(const z of [-7,0,7]){
    Object.assign(p,{x,z,y:.5,grounded:true});
    s.warnings=[{kind:'thunder',x,z,radius:1.4}];
    for(let i=0;i<20;i++){
      const goal=thunderGoal(s,p);
      if(!goal)break;
      const d=distance(p,goal);
      move(p,readInput({side:(goal.x-p.x)/d,forward:(p.z-goal.z)/d,crouch:true}),terrain(m),m,()=>false);
    }
    assert.equal(thunderGoal(s,p),null);
    assert.ok(distance(s.warnings[0],p)>1.4);
    assert.ok(Math.max(Math.abs(p.x),Math.abs(p.z))<=7);
  }
});

for(const count of [1,4])test('P4 C2 | same frame king and all '+count+' seats die, wipe precedes victory',()=>{
  const {m,s,t}=fight(count);
  for(const p of m.players)Object.assign(p,{x:0,z:2,hp:25,revives:0});
  until(m,s.startedAt+4450);
  assert.equal(t.phase,'locked');
  assert.equal(t.nextAt-s.now,50);
  s.boss.hp=1;
  const inputs=new Map(m.players.map(p=>[p.id,readInput({yaw:0,pitch:-.3,attack:true})]));
  advance(m,inputs);
  assert.equal(s.boss.hp,0);
  assert.ok(m.players.every(p=>p.hp===0&&p.out));
  assert.equal(s.phase,'failed');
  assert.deepEqual(s.victors,[]);
  assert.deepEqual(s.awards,[]);
});

test('P4 C2 | 180 seconds without attacking times out, a retry starts clean with campaign progress intact',()=>{
  const {m,s,p}=fight();
  const original=structuredClone(p.progress);
  while(s.phase==='fight'){
    const {input}=thunderPilot(visibleGame(m,p));
    advance(m,new Map([[p.id,readInput({...input,attack:false})]]));
  }
  assert.equal(s.now-s.startedAt,180000);
  assert.equal(s.phase,'failed');
  assert.match(s.reason,/180/);
  assert.equal(s.boss.hp,1200);
  assert.deepEqual(s.victors,[]);
  assert.ok(command(m,p,{type:'retry'}).ok);
  assert.equal(m.journey.phase,'prepare');
  assert.equal(m.journey.thunder.breaks,0);
  assert.equal(m.journey.thunder.brokenUntil,0);
  assert.deepEqual(m.journey.warnings,[]);
  assert.equal(p.revives,2);
  assert.deepEqual(p.progress,original);
});

test('P4 C2 | entering the arena never carries ordinary hazards or permits walking past its boundary',()=>{
  for(const count of [1,2,3,4]){
    const {m,s,p}=fight(count);
    assert.equal(s.boss.maxHp,1200+(count-1)*800);
    assert.equal(s.platforms.length+s.gaps.length+s.pillars.length+s.lava.length,0);
    until(m,s.now+1000,{forward:-1});
    assert.equal(p.z,7);
    assert.equal(p.grounded,true);
    assert.ok(!s.mobs.length&&!s.clones.length);
  }
});

test('P4 C2 | capture and danger edges are inclusive, a near miss stays armored',()=>{
  for(const [offset,escape,broken,hp] of [[2,1.401,true,100],[2.001,1.401,false,100],[2,1.4,false,75]]){
    const {m,s,t,p}=fight();
    until(m,t.nextAt);
    const pillar=t.pillars[t.lit];
    const axis=pillar.x?'x':'z',cross=axis==='x'?'z':'x';
    p[axis]=pillar[axis]-Math.sign(pillar[axis])*offset;
    p[cross]=0;
    until(m,t.nextAt);
    assert.equal(t.phase,'locked');
    p[cross]=escape;
    until(m,t.nextAt);
    assert.equal(t.last,broken?'broken':'missed');
    assert.equal(p.hp,hp);
    assert.equal(s.boss.hp,s.boss.maxHp);
  }
});

test('P4 C2 | armor applies to direct weapon hits, a deployed tower keeps its own damage',()=>{
  const {m,s,p}=fight();
  p.x=0;p.z=2;
  const attack=new Map([[p.id,readInput({attack:true,pitch:-.3})]]);
  advance(m,attack);
  assert.equal(s.boss.maxHp-s.boss.hp,6);
  p.energy=100;
  assert.ok(command(m,p,{type:'ultimate'}).ok);
  advance(m,idle);
  assert.equal(s.boss.maxHp-s.boss.hp,6+12);
  assert.equal(p.energy,0);
});
