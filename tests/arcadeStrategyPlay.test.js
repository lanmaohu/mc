import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, action, advance, readInput } from '../scripts/server/arcadeGame.js';
import { visibleGame } from '../scripts/server/arcadeSession.js';
import { create } from '../scripts/arcade/journey.js';
import { elitePlan } from '../scripts/arcade/elites.js';
import { harm } from '../scripts/arcade/heroes.js';
import { strategyPilot } from './arcadeStrategyPilot.js';

function game(count,seed,start=1){
  const seats=Array.from({length:count},(_,i)=>({
    id:'p'+i,name:'行者'+i,role:'tangseng',progress:{cleared:[1,2,3,4,5,6,7]}
  }));
  const m=createGame({id:'strategy',mode:'journey',endlessStart:start,strategy:true,seed},seats);
  // Session normally completes this countdown before handing off to advance.
  m.stage='play';m.countdown=0;
  return m;
}

for(const count of [1,4])test('P4 B3 + B4 | client-only input every 100 ms through floors 1–21, '+count+' players',()=>{
  const m=game(count,42),r=m.endless;
  const before=m.players.map(p=>structuredClone(p.progress));
  const completed=[],traits=new Set(),picks=[],seats=new Set();
  let elapsed=0,held=[];
  // Only controls from the per-seat view enter the simulation. No floor,
  // position, reward, timer or enemy is changed by this run.
  for(let frame=0;frame<9000;frame++){
    const s=m.journey;
    assert.notEqual(s.phase,'failed',s.reason);
    assert.ok(s.mobs.length<=6);
    if(s.elite)traits.add(s.elite.kind);
    if(s.phase==='cleared'&&r.completed>completed.length){
      completed.push(r.completed);
      elapsed+=r.lastMs;
      assert.equal(r.elapsed,elapsed);
      assert.equal(m.players.some(p=>p.starResult||p.earnedStage),false);
      for(const p of m.players){
        assert.equal(p.boons?.length||0,Math.min(3,Math.floor((r.floor-1)/5)));
        assert.ok(!p.out);
      }
      if(r.completed===20)held=m.players.map(p=>[...p.boons]);
      if(r.completed===21)break;
    }
    const views=m.players.map(p=>visibleGame(m,p));
    const plans=views.map((v,seat)=>{
      assert.ok(v.players.every(q=>!q.boonPick&&!q.boons));
      if(v.endless.boonUntil){
        assert.equal(v.endless.pickUntil,0);
        assert.equal(Object.keys(v.endless.choices).length,count);
        assert.equal(v.me.boonPick.options.length,3);
        assert.equal(v.endless.votes.length,0);
        if(v.endless.floor===20&&!v.me.boonPick.choice){
          // Use all three outcomes from a full hand in the same party.
          if(seat===0)return {action:{type:'endlessBoon',target:'20-'+v.me.boonPick.options[0]+'-'+v.me.boons[1]}};
          if(seat===1)return {action:{type:'endlessBoon',target:'20-keep'}};
          if(seat===2)return {}; // Take no action for 15 seconds.
        }
      }
      return strategyPilot(v);
    });
    const inputs=new Map();
    for(const [i,p] of m.players.entries()){
      const plan=plans[i];
      if(plan.input){
        inputs.set(p.id,readInput(plan.input));
        if(plan.input.attack)seats.add(p.id);
      }
      if(!plan.action)continue;
      const result=action(m,p,{...plan.action,seq:p.seq+1});
      assert.ok(result.ok,r.floor+' '+plan.action.type+' '+result.message);
      if(plan.action.type==='endlessBoon'){
        picks.push([r.floor,p.id]);
        assert.equal(p.boonPick.automatic,false);
      }
    }
    advance(m,inputs);advance(m,inputs);
  }
  assert.deepEqual(completed,Array.from({length:21},(_,i)=>i+1));
  assert.equal(seats.size,count);
  assert.equal(r.practice,false);
  assert.equal(r.strategy,true);
  assert.deepEqual([...traits].sort(),['blast','drain','shield','split']);
  assert.deepEqual(picks,[5,10,15,20].flatMap(floor=>m.players.flatMap((p,i)=>floor===20&&i===2?[]:[[floor,p.id]])));
  assert.notEqual(m.players[0].boons[1],held[0][1]);
  assert.equal(m.players[0].boonPick.removed,held[0][1]);
  if(count===4){
    for(const i of [1,2]){
      const p=m.players[i];
      assert.deepEqual(p.boons,held[i]);
      assert.equal(p.boonPick.choice,'keep');
      assert.equal(p.boonPick.automatic,i===2);
    }
  }
  assert.deepEqual(m.players.map(p=>p.progress),before);
});

test('P4 B3 | a practice draft blocks ready and movement, replay cannot spend the second pick',()=>{
  const m=game(1,97,11),p=m.players[0],s=m.journey,r=m.endless;
  const initial=[p.x,p.z];
  const first={...strategyPilot(visibleGame(m,p)).action,seq:1};
  assert.equal(first.type,'endlessBoon');
  assert.ok(action(m,p,first).ok);
  assert.equal(r.boonFloor,10);
  assert.ok(action(m,p,first).ok);
  assert.equal(p.boons.length,1);
  assert.equal(action(m,p,{type:'prepareNow',seq:2}).ok,false);
  assert.equal(action(m,p,{...first,seq:3}).ok,false);
  for(let i=0;i<40;i++)advance(m,new Map([[p.id,readInput({forward:1,attack:true})]]));
  assert.deepEqual([p.x,p.z],initial);
  assert.equal(s.phase,'prepare');
  const second=strategyPilot(visibleGame(m,p)).action;
  assert.ok(action(m,p,{...second,seq:4}).ok);
  assert.equal(r.boonUntil,0);
  assert.equal(s.until-s.now,15000);
  assert.equal(new Set(p.boons).size,2);
  assert.equal(r.practice,true);
  assert.equal(p.damage,0);
});

// Fixtures below isolate real weapon input and secondary hit resolution at
// exact lethal thresholds. Floor 7 has archers that hold still while aiming.
function scene(kind,boons,shield=false){
  let seed=0;
  while(seed<1000&&elitePlan(seed,7).kind!==kind)seed++;
  const m=game(1,seed),p=m.players[0];
  m.endless.completed=6;
  p.boons=boons;
  if(shield)m.endless.choices[p.id]='shield';
  const s=create(m,{seed,now:0}),e=s.mobs.find(q=>q.elite);
  assert.equal(e.elite,kind);
  while(s.phase==='prepare')advance(m,new Map());
  Object.assign(p,{x:0,z:2.2,hp:60});
  Object.assign(e,{x:0,z:0});
  const others=s.mobs.filter(q=>q!==e);
  s.mobs=[e];
  return {m,s,p,e,others};
}

function shoot(m,e,bow=false){
  const p=m.players[0],yaw=Math.atan2(p.x-e.x,p.z-e.z);
  const input=readInput({attack:true,bow,yaw,pitch:-.23});
  for(let i=0;i<(bow?21:1);i++)advance(m,new Map([[p.id,input]]));
}
function waitUntil(m,time){
  while(m.time<time)advance(m,new Map());
}

test('P4 B3 + B4 | direct breaker strips elite shield before HP, flame burns on the exact next second',()=>{
  const {m,p,e}=scene('shield',['flame','focus','breaker']);
  const hp=e.hp;
  shoot(m,e);
  const hitAt=m.time;
  assert.equal(e.eliteShield,0);
  assert.equal(e.hp,hp-3);
  assert.equal(p.damage,3);
  assert.equal(p.energy,4);
  waitUntil(m,hitAt+950);
  assert.equal(e.hp,hp-3);
  for(let n=1;n<=3;n++){
    waitUntil(m,hitAt+n*1000);
    assert.equal(e.hp,hp-3-2*n);
    assert.equal(p.damage,3+2*n);
    assert.equal(p.energy,4);
  }
  assert.deepEqual(p.boonFires,[]);
});

test('P4 B3 + B4 | flame killing the last split elite delays victory, no spring from a burn or the children',()=>{
  const {m,p,e,s}=scene('split',['flame','spring','focus']);
  e.hp=22;
  shoot(m,e);
  assert.equal(e.hp,2);
  const energy=p.energy;
  waitUntil(m,m.time+1000);
  assert.equal(s.phase,'fight');
  assert.equal(s.mobs.length,2);
  assert.ok(s.mobs.every(q=>q.splitChild&&q.hp===e.maxHp/4));
  assert.equal(p.energy,energy);
  assert.equal(p.hp,60);
  for(const kid of [...s.mobs]){
    waitUntil(m,Math.max(p.attackAt,p.swungAt));
    shoot(m,kid);
    assert.equal(p.hp,60);
  }
  assert.equal(s.phase,'cleared');
  assert.equal(m.endless.completed,7);
});

test('P4 B3 + B4 | thunder kills a split elite and another archer, exactly one direct kill heals',()=>{
  const {m,p,e,s,others:[primary,second]}=scene('split',['thunder','focus','spring']);
  Object.assign(primary,{x:0,z:0,hp:15});
  Object.assign(e,{x:1,hp:8});
  Object.assign(second,{x:-2,z:0,hp:4});
  s.mobs.push(primary,second);
  shoot(m,primary,true);
  assert.equal(p.damage,27);
  assert.equal(p.energy,8);
  assert.equal(p.hp,65);
  assert.equal(s.phase,'fight');
  assert.equal(s.mobs.length,2);
  assert.ok(s.mobs.every(k=>k.splitChild&&k.hp===e.maxHp/4));
});

test('P4 B3 + B4 | thunder into a shield consumes only shield and never gets breaker again',()=>{
  const {m,p,e,s,others:[primary]}=scene('shield',['thunder','breaker','focus']);
  Object.assign(primary,{x:0,z:0,hp:20});
  e.x=2;s.mobs.push(primary);
  shoot(m,primary,true);
  assert.equal(primary.hp,5);
  assert.equal(p.damage,15);
  assert.equal(e.eliteShield,12);
  assert.equal(e.hp,e.maxHp);
  assert.equal(p.energy,8);
});

test('P4 B3 + B4 | heart protects before supply and a drain elite only recovers from effective loss',()=>{
  const {m,p,e}=scene('drain',['heart'],true);
  e.hp-=10;
  const hp=e.hp;
  assert.deepEqual(p.barriers.map(b=>b.hp),[10,20]);
  assert.equal(harm(m,p,10,true,e),0);
  assert.equal(e.hp,hp);
  assert.deepEqual(p.barriers.map(b=>b.hp),[0,20]);
  assert.equal(harm(m,p,25,true,e),5);
  assert.equal(e.hp,hp+1);
  assert.equal(p.hp,55);
});

test('P4 B3 + B4 | a burn can arm the last blast without prematurely clearing its floor',()=>{
  const {m,p,e,s}=scene('blast',['flame','spring']);
  e.hp=22;
  shoot(m,e);
  waitUntil(m,m.time+1000);
  const warning=s.warnings[0];
  assert.equal(warning.kind,'blast');
  assert.equal(warning.at-m.time,1500);
  assert.equal(p.hp,60);
  waitUntil(m,warning.at-50);
  assert.equal(s.phase,'fight');
  assert.equal(m.endless.completed,6);
  advance(m,new Map());
  assert.equal(p.hp,39);
  assert.equal(s.phase,'cleared');
  assert.equal(m.endless.completed,7);
});
