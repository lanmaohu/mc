import {test} from 'node:test';
import assert from 'node:assert/strict';
import {action,advance,createGame,disconnectGame,readInput} from '../scripts/server/arcadeGame.js';
import {visibleGame} from '../scripts/server/arcadeSession.js';
import {dojoMoves,validDojo} from '../scripts/arcade/dojo.js';
import {dojoEntry,dojoPanel,dojoStatus,dojoAlert} from '../scripts/arcade/dojoPanel.js';
import {escapeRoute} from '../scripts/arcade/journeySafety.js';
import {step} from '../scripts/arcade/journey.js';
import {btn} from '../scripts/arcade/panels.js';

const stages=[1,2,3,4,5,6,7],roles=['steve','wukong','tangseng','bajie','shaseng'];
const player=role=>({id:'p',role,progress:{cleared:stages,stars:{1:3,2:2},hard:{cleared:stages,stars:{4:1}}}});
const create=(chapter,dojo,difficulty='normal',role='wukong',seed=1)=>
  createGame({mode:'journey',chapter,difficulty,dojo,id:'practice',seed},[player(role)]);
const view=m=>visibleGame(m,m.players[0]);
const command=(m,type,target)=>action(m,m.players[0],{type,target,seq:m.players[0].seq+1});
function to(m,time,keys={}){
  while(m.time<time&&m.journey.phase==='fight'){
    advance(m,new Map([['p',readInput(keys)]]));
  }
}
function noCredit(m,original){
  const s=m.journey,p=m.players[0];
  assert.equal(p.earnedStage,0);
  assert.equal(p.starResult,null);
  assert.deepEqual(p.progress,original);
  assert.deepEqual(s.awards,[]);
  assert.deepEqual(p.rewards,[]);
  assert.equal(s.awarded,undefined);
  assert.equal(s.stars,undefined);
  assert.equal(s.teamCombo,undefined);
  assert.equal(s.mirror,undefined);
  assert.equal(s.wander,undefined);
  assert.equal(p.revives,2);
  assert.equal(p.reviveAt,0);
}

// Drive only real controls from rendered hints, locked warnings and the
// visible shadow. The player never sends an enemy id or a pass result.
function controls({me:p,journey:s},wrong=false){
  if(s.dojo==='clone'){
    const body=[...s.clones,s.boss].find(e=>e.shadow!==wrong);
    const range=Math.hypot(body.x-p.x,body.z-p.z);
    return readInput({yaw:Math.atan2(p.x-body.x,p.z-body.z),pitch:Math.atan2(-.65,range),attack:true,bow:true});
  }
  if(s.dojo==='current'){
    const distance=q=>Math.hypot(q.x-p.x,q.z-p.z);
    const nearest=s.bubbles.reduce((a,b)=>distance(a)<distance(b)?a:b);
    return readInput({yaw:Math.atan2(p.x-nearest.x,p.z-nearest.z),forward:1});
  }
  const route=escapeRoute(s,p,s.now,0);
  return route.state==='move'?readInput({forward:-route.dz,side:route.dx}):readInput({});
}
function play(m,wrong=false){
  for(let i=0;i<600&&m.journey.phase==='fight';i++){
    const input=controls(view(m),wrong);
    advance(m,new Map([['p',input]]));
  }
}

for(const difficulty of ['normal','hard'])for(const chapter of stages)for(const move of dojoMoves(chapter)){
  test('P4 A3 | '+difficulty+' '+chapter+' '+move+' · five roles practise via movement and attacks',()=>{
    for(const [seed,role] of roles.entries()){
      const m=create(chapter,move,difficulty,role,seed);
      const p=m.players[0],s=m.journey,original=structuredClone(p.progress);
      assert.equal(m.stage,'play');assert.equal(m.countdown,0);
      assert.equal(s.phase,'fight');assert.equal(s.until-s.startedAt,30000);
      assert.equal(s.hard,difficulty==='hard');
      assert.equal(s.boss.move,move);
      assert.ok(s.boss.castAt<=3000);
      if(chapter===7)assert.equal(s.boss.phase,dojoMoves(7).indexOf(move)+1);
      play(m);
      assert.equal(s.phase,'cleared',s.reason);
      assert.equal(p.challenge.count,1);
      assert.ok(s.reason);
      noCredit(m,original);
      assert.equal(command(m,'next').ok,false);
      assert.equal(command(m,'blessing','skip').ok,false);
      assert.equal(command(m,'endlessNext').ok,false);
      const retry={seq:p.seq+1,type:'retry'};
      assert.ok(action(m,p,retry).ok);
      const second=m.journey;
      assert.ok(action(m,p,retry).ok);
      assert.equal(m.journey,second);
      assert.equal(second.attempt,2);
      assert.equal(second.dojo,move);
      assert.equal(second.until-m.time,30000);
      assert.equal(second.phase,'fight');
      assert.equal(command(m,'retry').ok,false);
      assert.equal(p.challenge.count,0);
      noCredit(m,original);
    }
  });
}

test('P4 A3 | validate level, mode, selected move and ownership before entering',()=>{
  assert.deepEqual(stages.map(dojoMoves),[['rock'],['charge'],['current'],['clone'],['fire'],['web'],['rock','charge','fire']]);
  for(const bad of [0,-1,'1',8,NaN,'__proto__'])assert.deepEqual(dojoMoves(bad),[]);
  for(const bad of [false,{},'','__proto__','web'])assert.equal(validDojo(7,bad),false);
  const game={mode:'journey',dojo:'charge',chapter:2,difficulty:'normal',id:'duo'};
  const solo=player('wukong');
  assert.throws(()=>createGame(game,[{id:'p'}]),/未解锁/);
  assert.throws(()=>createGame({...game,difficulty:'hard'},[{id:'p',progress:{cleared:[1,2]}}]),/未解锁/);
  assert.throws(()=>createGame(game,[solo,{...solo,id:'q'}]),/单人/);
  assert.throws(()=>createGame({...game,endlessStart:1},[solo]),/单人/);
  assert.throws(()=>create(2,'clone'),/招式/);
  assert.throws(()=>create(7,'rock','legend'),/招式/);
});

test('P4 A3 | standing still cannot win any lesson, even if the boss hits a pillar',()=>{
  const reasons={rock:/落石/,charge:/横移/,current:/缺氧/,clone:/30 秒/,fire:/石台/,web:/3 秒/};
  for(const difficulty of ['normal','hard'])for(const chapter of stages)for(const move of dojoMoves(chapter)){
    const m=create(chapter,move,difficulty),s=m.journey,p=m.players[0];
    const original=structuredClone(p.progress);
    to(m,2200);
    assert.equal(s.warnings[0]?.kind,move);
    assert.equal(s.warnings[0].at-m.time,1500);
    if(move==='charge')assert.ok(s.warnings[0].collision);
    to(m,30000);
    assert.ok(s.now<=30000);
    assert.equal(s.phase,'failed');
    assert.match(s.reason,reasons[move]);
    if(move==='clone')assert.equal(s.now,30000);
    if(move==='rock')assert.equal(p.hp,difficulty==='hard'?76:80);
    noCredit(m,original);
    assert.ok(command(m,'retry').ok);
    assert.equal(m.journey.phase,'fight');
    assert.equal(m.journey.reason,'');
    assert.ok(m.players[0].hp===m.players[0].maxHp);
    play(m);assert.equal(m.journey.phase,'cleared');
    noCredit(m,original);
  }
});

test('P4 A3 | wrong body fails immediately and retries put the shadow in another spot',()=>{
  for(const seed of [0,1,2]){
    const m=create(4,'clone','hard','wukong',seed),s=m.journey;
    const before=[s.boss.x,s.boss.z];
    play(m,true);
    assert.equal(s.phase,'failed');
    assert.ok(s.now<=1050);
    assert.match(s.reason,/分身/);
    assert.ok(command(m,'retry').ok);
    assert.notDeepEqual([m.journey.boss.x,m.journey.boss.z],before);
    assert.equal(m.players[0].mistakeUntil,0);
    play(m);assert.equal(m.journey.phase,'cleared');
  }
});

test('P4 A3 | a missed charge or landing in the air cannot pass a phase',()=>{
  for(const chapter of [2,7]){
    const m=create(chapter,'charge');
    to(m,1000,{side:1});
    to(m,2200);
    assert.equal(m.journey.warnings[0].collision,false);
    play(m);
    assert.equal(m.journey.phase,'failed');
    assert.match(m.journey.reason,/没有撞/);
  }
  const fire=create(7,'fire');
  to(fire,2200);
  while(fire.time<3550)advance(fire,new Map([['p',controls(view(fire))]]));
  to(fire,3700,{jump:true});
  assert.ok(!fire.players[0].grounded);
  assert.equal(fire.journey.phase,'failed');
});

test('P4 A3 | web break at three seconds is accepted, one step later fails',()=>{
  for(const delta of [3000,3050]){
    const m=create(6,'web','hard');
    to(m,3700);
    assert.equal(m.journey.webs.length,1);
    const created=m.journey.webs[0].createdAt;
    to(m,3800,{attack:true});
    assert.equal(m.journey.webs[0].hp,1);
    to(m,created+delta-50);
    to(m,created+delta,{attack:true});
    assert.equal(m.journey.phase,delta===3000?'cleared':'failed');
    assert.ok(!m.players[0].webUntil);
    assert.equal(m.journey.webs.length,0);
  }
});

test('P4 A3 | a restored locked telegraph resumes and falling costs no campaign lives',()=>{
  const m=create(7,'rock'),p=m.players[0],original=structuredClone(p.progress);
  to(m,2400);
  const frozen=structuredClone(m.journey.warnings);
  disconnectGame(m,p);
  const saved=JSON.parse(JSON.stringify(m));
  step(saved,70000);
  assert.equal(saved.journey.now,2400);
  assert.deepEqual(saved.journey.warnings,frozen);
  saved.players[0].online=true;
  play(saved);
  assert.equal(saved.journey.phase,'cleared');
  noCredit(saved,original);
  const fall=create(4,'clone');
  to(fall,30000,{side:1,forward:1});
  assert.equal(fall.journey.phase,'failed');
  assert.match(fall.journey.reason,/倒地/);
  assert.equal(fall.players[0].hp,0);
  noCredit(fall,original);
  assert.ok(command(fall,'retry').ok);
  assert.equal(fall.players[0].hp,100);
});

test('P4 A3 | selection, live HUD help, result buttons and recovery use separate states',()=>{
  assert.match(dojoEntry(4,btn),/练这一招/);
  assert.match(dojoEntry(4,btn,true),/disabled/);
  assert.equal(dojoEntry(8,btn),'');
  for(const move of dojoMoves(7))assert.match(dojoEntry(7,btn),new RegExp('data-k="dojo/'+move+'"'));
  const m=create(6,'web');
  const screen=()=>({...view(m),dojo:m.dojo});
  assert.match(dojoStatus(screen()),/练习.*盘丝洞/);
  assert.match(dojoAlert(screen()),/3 秒/);
  assert.match(dojoPanel({m:screen()},btn).foot,/继续练习/);
  to(m,3950);
  assert.match(dojoAlert(screen()),/破网 0\/2/);
  to(m,4500,{attack:true});
  assert.match(dojoAlert(screen()),/破网 1\/2/);
  to(m,4800,{attack:true});
  const done=dojoPanel({m:screen()},btn);
  assert.match(done.body,/破招成功/);
  assert.match(done.foot,/dojoReturn/);
  assert.match(done.foot,/do\/retry/);
  assert.doesNotMatch(done.foot,/do\/next|finish/);
  assert.match(dojoPanel({m:screen(),pending:{}},btn).foot,/disabled/);
  assert.match(dojoPanel({m:{...screen(),result:{abort:true}}},btn).body,/正式进度保留/);
});
