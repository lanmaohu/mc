import assert from 'node:assert/strict';
import test from 'node:test';
import { move, pick } from '../scripts/arcade/motion.js';
import { terrain, createGame, action, advance, readInput } from '../scripts/server/arcadeGame.js';
import { act, step, RELICS } from '../scripts/arcade/journey.js';
import { gear, power, heroTick } from '../scripts/arcade/heroes.js';
import { startEvents, tickEvents } from '../scripts/arcade/encounters.js';
import { drawGold, drawMirror } from '../scripts/arcade/mirrorView.js';
import { relicLevel, relicCost } from '../scripts/arcade/relics.js';
import { relicSheet, resultEvents } from '../scripts/arcade/relicPanel.js';
import { btn } from '../scripts/arcade/panels.js';

const cleared=[1,2,3,4,5,6,7];
const clone=m=>JSON.parse(JSON.stringify(m));
const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
function game(chapter=4,n=1,seed=1,level=1){
  const growth={levels:Object.fromEntries(Object.keys(RELICS).map(id=>[id,level])),sand:2};
  const m=createGame({mode:'journey',chapter,seed,id:'mirror-test'},Array.from({length:n},(_,i)=>({
    id:'member'+i,role:'tangseng',name:'行者'+i,progress:{cleared,hard:{cleared}},growth
  })));
  m.stage='play';m.countdown=0;
  for(const p of m.players)p.growth=clone(growth);
  return m;
}
const use=(m,p,type,target)=>action(m,p,{seq:p.seq+1,type,target});
function aim(p,e,bow){
  const d=distance(p,e);
  return readInput({forward:bow?0:d>2.6?1:d<2?-1:0,attack:true,bow,
    pitch:Math.atan2(e.y-p.y-.65,d),yaw:Math.atan2(p.x-e.x,p.z-e.z)});
}
function playChapter(m){
  const s=m.journey;
  while(s.phase==='prepare')advance(m,new Map());
  while(s.phase==='fight'){
    const inputs=new Map();
    for(const p of m.players){
      if(p.hp<=0)continue;
      if(p.hp<63&&m.time>=p.skillAt)use(m,p,'skill');
      const command=aim(p,s.boss,distance(p,s.boss)>8);
      // Withhold the swing when a clone would cross the sight line.
      const next={...p},solid=terrain(m);
      move(next,command,solid,m);
      const seen=pick(next,[s.boss,...s.clones],solid,command.bow?24:3.2);
      if(seen&&seen!==s.boss)command.attack=false;
      inputs.set(p.id,command);
    }
    advance(m,inputs);
  }
  assert.equal(s.phase,'cleared');
}
function arrow(m,correct){
  const p=m.players[0],s=m.journey;
  const e=s.mirror.targets.find(e=>e.reflection===correct);
  const t=m.time;
  while(m.time<t+1050&&s.phase==='mirror')advance(m,new Map([[p.id,aim(p,e,true)]]));
}

test('legacy levels, upgrade costs, gold visibility and shortage preview',()=>{
  assert.equal(relicLevel({},'gold'),1);
  assert.deepEqual([1,2,3].map(relicCost),[2,4,0]);
  const m=game(1,1,1,2),p=m.players[0];
  const sheet=relicSheet({lobby:p,relicChoice:'shard'},btn);
  assert.match(sheet.body,/二级 → 三级/);
  assert.match(sheet.body,/近战伤害 \+4.*近战伤害 \+5/);
  assert.match(sheet.body,/还差 2/);
  assert.match(sheet.foot,/disabled>灵砂不足/);
  p.growth.hideGold=true;
  gear(m,p,['gold']);
  assert.equal(p.goldStyle,0);
  let calls=0;
  drawGold({box:()=>calls++},p,100);
  assert.equal(calls,0);
});

for(const n of [1,2,3])test('all nine relics at level '+n+' use absolute values, two slots and only one extra revive',()=>{
  const m=game(5,1,1,n),p=m.players[0],s=m.journey;
  gear(m,p,['gold','shard']);
  assert.equal(p.goldStyle,n);
  let boxes=0;
  drawGold({box:()=>boxes++},p,500);
  assert.equal(boxes,[1,4,8][n-1]);
  assert.equal(power(p,'sword'),22+n);
  assert.equal(power(p,'bow'),15);
  assert.equal(gear(m,p,['shard','water','fan']).ok,false);
  gear(m,p,['water','fire']);
  assert.equal(p.maxOxygen,14000+n*2000);
  step(m,15000);p.z=3;step(m,16000);
  assert.equal(100-p.hp,4-n);

  const f=game(1,1,1,n),q=f.players[0];
  gear(f,q,['lotus','fan']);step(f,15000);
  f.journey.mobs=[{x:q.x,y:.5,z:q.z-2,hp:10,kind:'boar'}];
  assert.ok(act(f,q,{type:'fan'}).ok);
  assert.equal(q.fanAt-15000,33000-n*3000);
  assert.ok(act(f,q,{type:'skill'}).ok);
  assert.equal(q.skillAt-15000,45000*[85,82,80][n-1]/100);

  const river=game(3,1,1,n),r=river.players[0];
  gear(river,r,['needle','gourd']);
  step(river,23000);
  const start={...r};
  step(river,24500);
  assert.ok(Math.abs(distance(r,start)-3*(.45-n*.05))<.0001);
  r.hp=50;river.journey.now=25000;heroTick(river,{});
  assert.equal(r.hp,54+n);

  const pill=game(1,1,1,n),a=pill.players[0],trial=pill.journey;
  gear(pill,a,['pill']);gear(pill,a,[]);gear(pill,a,['pill']);
  assert.equal(a.revives,3);
  step(pill,15000);
  for(const lives of [2,1,0]){
    a.hp=0;step(pill,trial.now+50);step(pill,trial.now+5000);
    assert.equal(a.revives,lives);
    assert.equal(a.barriers[0]?.hp||0,lives?0:(n-1)*10);
    if(a.barriers.length)assert.equal(a.barriers[0].until,trial.now+5000);
  }
  step(pill,trial.now+5000);assert.equal(a.barriers.length,0);
  a.hp=0;step(pill,trial.now+50);
  assert.equal(trial.phase,'failed');
  assert.ok(s.phase==='fight');
});

test('first clear draw is per expedition, stable on retry, never endless, 25% across independent seeds',()=>{
  let hits=0;
  for(let seed=0;seed<10000;seed++){
    const m={journey:{phase:'cleared',stage:1,seed,now:100},players:[{earnedStage:1}]};
    startEvents(m);
    if(m.journey.wander)hits++;
    m.journey={phase:'cleared',stage:1,seed:seed+1,now:100};
    startEvents(m);assert.equal(m.journey.wander,undefined);
    m.journey={phase:'cleared',stage:2,seed:1,now:200};
    m.players[0].earnedStage=2;m.endless={};
    startEvents(m);assert.equal(m.journey.wander,undefined);
  }
  console.log('wandering encounters per 10,000 seeds',hits);
  assert.ok(hits>2300&&hits<2700);
});

test('solo and team win main chapter by movement and combat, identify three reflections by charged bow after one miss',()=>{
  for(const size of [1,2,3,4]){
    let m=game(4,size,5);
    playChapter(m);
    const s=m.journey;
    assert.ok(s.wander?.until);
    assert.equal(s.mirror?.state,'available');
    const before=clone(m.players.map(p=>[p.progress,p.starResult,p.stats,p.hp,p.revives]));
    const attempt=s.attempt;
    for(const [i,p] of m.players.entries())assert.ok(use(m,p,'blessing',i?'energy':'shield').ok);
    assert.ok(!use(m,m.players[0],'blessing','energy').ok);
    if(size>1)assert.ok(!use(m,m.players[1],'mirror','yes').ok);
    assert.ok(use(m,m.players[0],'mirror','yes').ok);
    for(const p of m.players.slice(1)){
      assert.equal(s.phase,'cleared');
      assert.ok(use(m,p,'vote','yes').ok);
    }
    assert.equal(s.phase,'mirror');
    assert.equal(s.mirror.targets.length,3);
    const halfWidth=Math.tan(37*Math.PI/180)*390/844;
    for(const p of m.players){
      assert.deepEqual(p.feedback,[]);
      for(const target of s.mirror.targets){
        const x=target.x-p.x,z=p.z-target.z;
        const ahead=z*Math.cos(p.yaw)-x*Math.sin(p.yaw);
        assert.ok(Math.abs(x*Math.cos(p.yaw)+z*Math.sin(p.yaw))+.9<ahead*halfWidth);
      }
    }
    let labels=0;
    drawMirror({box(){},label(){labels++;}},{journey:s,me:m.players[0]});
    assert.equal(labels,1);
    const real=s.mirror.targets.find(e=>e.reflection).x;
    arrow(m,false);
    assert.equal(m.players[0].hp,90);
    assert.equal(s.mirror.round,1);
    assert.notEqual(s.mirror.targets.find(e=>e.reflection).x,real);
    m=clone(m);
    for(let i=1;i<=3;i++){
      assert.equal(m.journey.mirror.round,i);
      arrow(m,true);
    }
    assert.equal(m.journey.mirror.state,'won');
    assert.equal(m.journey.phase,'cleared');
    assert.equal(m.journey.attempt,attempt);
    assert.deepEqual(m.journey.mirror.ids,m.players.map(p=>p.id));
    assert.deepEqual(clone(m.players.map(p=>[p.progress,p.starResult,p.stats,p.hp,p.revives])),before);
    assert.ok(!use(m,m.players[0],'mirror','yes').ok);
    const p=m.players[0];
    p.lastSand={main:1,mirror:1};p.growth.mirrorTitle=true;
    assert.match(resultEvents({...m,me:p},btn),/本次灵砂 \+2.*余额 2.*镜月洞.*称号「镜月」/);
    assert.ok(use(m,p,'next').ok);
    assert.equal(p.barriers.length,0);
    assert.equal(p.energy,0);
    step(m,m.journey.until);
    assert.equal(p.barriers[0].until-m.journey.now,20000);
    assert.equal(p.barriers[0].hp,15);
    if(size>1)assert.equal(m.players[1].energy,20);
    assert.ok(m.players.every(p=>!p.blessing));
    console.log('mirror party',size,'main+mirror ms',m.time,'rounds',3);
  }
});

test('encounter deadlines, disconnection, skipped votes, lost attempts and surrender return the same settlement',()=>{
  let m=game(4,2,5);
  playChapter(m);
  assert.equal(tickEvents(m,9999),false);
  assert.ok(use(m,m.players[0],'blessing','shield').ok);
  m=clone(m);
  assert.equal(tickEvents(m,1),true);
  assert.equal(m.players[1].blessing,'skip');
  assert.ok(use(m,m.players[0],'mirror','yes').ok);
  const saved=clone(m);
  assert.equal(tickEvents(m,14999),false);
  m.players[1].online=false;
  assert.ok(tickEvents(m,1));
  assert.equal(m.journey.mirror.state,'skipped');
  m.players[1].online=true;
  assert.ok(!use(m,m.players[1],'vote','yes').ok);
  m=clone(saved);
  m.players[0].online=false;
  assert.ok(use(m,m.players[1],'vote','yes').ok);
  assert.equal(m.journey.phase,'cleared');
  m.players[0].online=true;
  assert.ok(tickEvents(m,1));
  assert.equal(m.journey.phase,'mirror');
  m=clone(saved);
  assert.ok(use(m,m.players[1],'vote','no').ok);
  assert.equal(m.journey.mirror.state,'skipped');
  for(const reason of ['timeout','defeat','leave']){
    m=clone(saved);
    assert.ok(use(m,m.players[1],'vote','yes').ok);
    if(reason==='timeout')step(m,m.journey.until);
    if(reason==='leave')assert.ok(use(m,m.players[0],'leaveMirror').ok);
    if(reason==='defeat'){
      for(const p of m.players)p.hp=0;
      step(m,m.journey.now+50);
    }
    assert.equal(m.journey.phase,'cleared');
    assert.equal(m.journey.mirror.state,'lost');
    assert.equal(m.players[0].blessing,'shield');
    assert.deepEqual(m.players.map(p=>p.progress),saved.players.map(p=>p.progress));
    assert.deepEqual(m.journey.awards,saved.journey.awards);
    assert.ok(!use(m,m.players[0],'mirror','yes').ok);
  }
});
