import test from 'node:test';
import assert from 'node:assert/strict';
import { action, advance, createGame, disconnectGame } from '../scripts/server/arcadeGame.js';
import { visibleGame } from '../scripts/server/arcadeSession.js';
import { results } from '../scripts/server/arcadeStore.js';
import { create, hit, ground, step } from '../scripts/arcade/journey.js';
import { floorPlan, lamps } from '../scripts/arcade/endless.js';
import { btn, controls, playSheet } from '../scripts/arcade/panels.js';
import { campaignMap, goalsFor, mapState } from '../scripts/arcade/campaignPanel.js';

const all=[1,2,3,4,5,6,7];
const idle=new Map();
const clone=o=>JSON.parse(JSON.stringify(o));
function journey(n=1,floor=0,chapter=1){
  const seats=Array.from({length:n},(_,i)=>({id:'p'+i,name:'行者'+i,role:i===0?'tangseng':'steve',
    progress:{cleared:all,hard:{cleared:all}}}));
  const m=createGame({mode:'journey',id:'road',chapter,...(floor?{endlessStart:1}:{})},seats);
  m.stage='play';m.countdown=0;
  if(floor){
    m.endless.completed=floor-1;
    create(m);
  }
  m.time=m.journey.until;
  step(m,m.time);
  return m;
}
function attack(m,p,weapon,after=0,who='boss'){
  m.journey.now=m.time+=after;
  return hit(m,p,who,weapon,m.time);
}
const nearBoss=m=>m.players.forEach((p,i)=>Object.assign(p,{x:m.journey.boss.x+i*.4,z:m.journey.boss.z+2}));
const hud=(m,i=0)=>controls({m:visibleGame(m,m.players[i]),yaw:0});

test('P3 solo combo works in either order, inclusive deadline, 16 s rest and chapter reset',()=>{
  for(const [one,two] of [['sword','bow'],['bow','sword']]){
    const m=journey(),[p]=m.players;
    nearBoss(m);
    assert.ok(attack(m,p,one).ok);
    const old=m.journey.teamCombo;
    assert.match(hud(m).guide,/合击/);
    assert.ok(attack(m,p,two,4000).ok);
    assert.equal(old.count,1);
    assert.equal(old.readyAt,m.time+16000);
    assert.match(hud(m).guide,/合击成功/);
    assert.equal(results(m,{winners:[p.id]})[0].combos,1);
    assert.ok(attack(m,p,one,1000).ok);
    assert.ok(attack(m,p,two,1000).ok);
    assert.equal(old.count,1);
    assert.ok(attack(m,p,one,14000).ok);
    assert.ok(attack(m,p,two,1000).ok);
    assert.equal(old.count,2);
    create(m,{now:m.time});
    assert.equal(m.journey.teamCombo,undefined);
  }
  const m=journey(),[p]=m.players;
  nearBoss(m);
  attack(m,p,'sword');attack(m,p,'bow',4001);
  assert.equal(m.journey.teamCombo.count,0);
});

test('P3 living teammates coordinate on real boss, excluding failed hits, other targets and offline seats',()=>{
  const m=journey(4),[p,q,u,v]=m.players;
  assert.equal(attack(m,p,'sword').ok,false);
  nearBoss(m);
  m.journey.mobs.push({id:'stone',kind:'stone',x:p.x,y:.5,z:p.z-1,hp:40});
  assert.ok(attack(m,p,'sword',0,'stone').ok);
  assert.equal(m.journey.teamCombo,undefined);
  assert.ok(attack(m,p,'bow',1000).ok);
  assert.match(hud(m).guide,/等队友接近战/);
  assert.match(hud(m,1).guide,/接近战/);
  assert.equal(attack(m,p,'sword').ok,false);
  assert.ok(attack(m,p,'sword',1000).ok);
  assert.equal(m.journey.teamCombo.count,0);
  u.energy=96;v.hp=0;
  const en=p.energy;
  assert.ok(attack(m,q,'bow',1000).ok);
  assert.equal(m.journey.teamCombo.count,1);
  assert.equal(p.energy,en+10);
  assert.equal(u.energy,100);
  assert.equal(v.energy,0);
  const c=clone(m);
  attack(c,c.players[0],'bow',16000);
  disconnectGame(c,c.players[0]);
  attack(c,c.players[1],'sword',800);
  assert.equal(c.journey.teamCombo.count,1);
  const run=journey(1,5);
  nearBoss(run);
  attack(run,run.players[0],'bow');attack(run,run.players[0],'sword',1100);
  assert.equal(run.journey.teamCombo,undefined);
});

test('P3 aid bearing survives personal danger and points to a web, cage, injury or rescue',()=>{
  const m=journey(2,0,6),[p,q]=m.players;
  m.journey.webs=[{id:'string',player:q.id,hp:2}];
  assert.match(hud(m).guide,/帮忙破网 →2格/);
  m.journey.webs=[];
  m.journey.mobs=[{kind:'cage',hp:20,player:q.id}];
  assert.match(hud(m).guide,/帮拆骨牢/);
  m.journey.mobs=[];
  q.hp=20;
  assert.match(hud(m).guide,/队友 ♥20/);
  p.energy=100;q.hp=0;q.out=true;
  assert.match(hud(m).guide,/大招可救/);
  q.online=false;
  assert.equal(hud(m).guide,'');
});

test('P3 three formations rotate, all enemy and lamp sites stay on real ground',()=>{
  for(const n of [1,2,3,4]){
    const sites=new Set();
    for(let f=1;f<=45;f++){
      const m=journey(n,f);
      for(const t of [...m.journey.mobs,...lamps])assert.ok(ground(m,t.x,t.z));
      assert.equal(m.journey.mobs.length<=6,true);
      assert.equal(m.endless.lamps,[2,4].includes(f%5));
      if(f%5===1)sites.add(JSON.stringify(m.journey.mobs.map(e=>[e.x,e.z])));
      if(f%5===0)assert.equal(floorPlan(f).formation,null);
    }
    assert.equal(sites.size,3);
  }
});

const toLamp=(p,i)=>Object.assign(p,{x:lamps[i].x,z:lamps[i].z,grounded:true,y:.5});
function frames(m,count){
  for(let i=0;i<count;i++)advance(m,idle);
}

test('P3 simultaneous lamp choices are individual, checkpointed, idempotent and private',()=>{
  const m=journey(4,4),[p,q,r,t]=m.players;
  toLamp(p,0);toLamp(q,1);toLamp(r,0);toLamp(t,1);
  p.hp=80;q.energy=94;r.hp=99;t.energy=0;
  frames(m,20);
  assert.equal(p.hp,80);
  assert.equal(q.energy,94);
  assert.match(hud(m).guide,/回春灯 95%/);
  const replay=clone(m);
  for(const state of [m,replay]){
    const [a,b,c,d]=state.players;
    frames(state,1);
    assert.deepEqual([a.hp,b.energy,c.hp,d.energy],[92,100,100,15]);
    assert.equal(a.lamp.lit-a.lamp.start,1000);
    assert.equal(visibleGame(state,b).players[0].lamp,undefined);
    assert.equal(visibleGame(state,a).me.lamp.gain,12);
    const again=clone(state);
    toLamp(again.players[0],1);again.players[1].hp=20;toLamp(again.players[1],0);
    frames(again,30);
    assert.equal(again.players[0].energy,0);
    assert.equal(again.players[1].hp,20);
    state.journey.mobs=[];
    frames(state,1);
    assert.equal(state.endless.completed,4);
    const sheet=playSheet({m:visibleGame(state,a),page:'chapter'});
    assert.match(sheet.body,/下一层.*首领.*山石巨人/);
    for(const player of state.players)assert.ok(action(state,player,{seq:1,type:'endlessNext'}).ok);
    assert.equal(state.endless.floor,5);
    assert.ok(state.players.every(q=>!q.lamp));
    assert.deepEqual([a.hp,b.energy,c.hp,d.energy],[92,100,100,15]);
  }
});

test('P3 lamps cannot be farmed by standing on a full stat, jumping, leaving the ring or arriving too late',()=>{
  const m=journey(1,4),[p]=m.players;
  assert.match(hud(m).guide,/回血.*格.*能量.*格/);
  toLamp(p,0);
  frames(m,30);
  assert.equal(p.lamp,undefined);
  p.hp=50;frames(m,19);
  advance(m,new Map([[p.id,{yaw:0,pitch:0,forward:0,side:0,jump:true}]]));
  assert.equal(p.lamp,undefined);
  frames(m,22);
  assert.equal(p.hp,50);
  p.x=0;frames(m,1);
  assert.equal(p.lamp,undefined);
  toLamp(p,1);
  frames(m,21);
  assert.equal(p.energy,15);
  assert.equal(p.hp,50);
  const late=journey(1,4);
  frames(late,380);toLamp(late.players[0],1);frames(late,25);
  assert.equal(late.players[0].lamp,undefined);
  assert.equal(late.players[0].energy,0);
});

test('P3 expedition recommendations honor shared unlocks, daily cap and independent difficulties',()=>{
  const growth={mainLeft:3,mirrorLeft:1,claimed:{normal:[1,3],hard:[2]},
    endlessBest:{1:{floor:12,elapsed:12340},2:{floor:4,elapsed:11800}}};
  const a={opts:{difficulty:'normal'},selected:['z'],lobby:{growth,endlessStart:11,
    players:[{id:'z',name:'行者',unlocks:{normal:3,hard:2},endlessStart:1}],
    progress:{cleared:all,stars:{1:3,2:1,3:3},hard:{cleared:[1],stars:{1:1}}}}};
  const pick=()=>goalsFor(mapState(a),growth);
  assert.equal(pick().star,2);
  assert.equal(pick().sand,2);
  assert.ok(!pick().available(4));
  assert.match(campaignMap(a,btn),/补星拿灵砂 · 第 2 关/);
  a.opts.difficulty='hard';
  assert.equal(pick().sand,1);
  assert.equal(pick().star,1);
  growth.mainLeft=0;
  assert.equal(pick().sand,undefined);
  assert.doesNotMatch(campaignMap(a,btn),/灵砂 \+1/);
  a.opts.chapter=1;
  assert.match(campaignMap(a,btn),/已达上限/);
  a.opts.endlessStart=1;
  assert.match(campaignMap(a,btn),/2 人组个人最佳 · 第 4 层/);
  a.selected=[];
  assert.match(campaignMap(a,btn),/1 人组个人最佳 · 第 12 层/);
});
