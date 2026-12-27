import test from 'node:test';
import assert from 'node:assert/strict';
import { action, advance, createGame } from '../scripts/server/arcadeGame.js';
import { visibleGame } from '../scripts/server/arcadeSession.js';
import { results } from '../scripts/server/arcadeStore.js';
import { tickBeacon, publicBeacon, onFlag, flagSite } from '../scripts/sky/beacon.js';
import { MAP_IDS } from '../scripts/sky/maps.js';
import { bedGuide, liveMap } from '../scripts/arcade/tacticalMap.js';
import { bearing } from '../scripts/arcade/motion.js';
import { btn, controls } from '../scripts/arcade/panels.js';
import { marketClick, marketSheet } from '../scripts/arcade/market.js';
import { botTick } from '../scripts/sky/bots.js';

function game(mapId='palace',size=2,variant='magic') {
  const seats=Array.from({length:size*2},(_,i)=>({id:'s'+i,team:i<size?'red':'blue',name:'玩家'+i}));
  const m=createGame({id:'sky',mode:'bed',variant,size,mapId,seed:42},seats);
  m.stage='play';
  m.countdown=0;
  return m;
}
const tick=(m,time)=>{m.time=time;tickBeacon(m);return publicBeacon(m);};
const enter=(p,x=0)=>Object.assign(p,{x,z:-18,y:.5,grounded:true});

for(const id of MAP_IDS)for(const size of [1,2])test('P3 cloud flag · '+id+' '+size+'v'+size,()=>{
  const m=game(id,size);
  const p=m.players.at(-1);
  assert.equal(tick(m,29950),undefined);
  assert.equal(tick(m,30000).site,'north');
  enter(p,2);
  assert.equal(tick(m,44950).since,undefined);
  const before=p.bag.diamond;
  for(let i=0;i<100;i++)advance(m,new Map());
  assert.equal(m.beacon.since,45000);
  assert.equal(p.bag.diamond,before);
  assert.equal(m.beacon.wonAt,undefined);
  const saved=JSON.parse(JSON.stringify(m));
  for(const state of [m,saved]){
    advance(state,new Map());
    assert.equal(state.beacon.wonAt,50000);
    const winner=state.players.at(-1);
    assert.equal(winner.bag.diamond,before+2);
    assert.equal(winner.stats.flags,1);
    assert.equal(results(state,{winner:'blue'}).at(-1).flags,1);
    assert.match(bedGuide({m:visibleGame(state,winner)}),/你夺旗/);
    assert.equal(tick(state,54000),undefined);
    tick(state,74950);
    assert.equal(winner.bag.diamond,before+2);
    assert.equal(tick(state,120000).site,'south');
    assert.equal(flagSite(state).z,18);
    assert.equal(tick(state,165000),undefined);
    assert.equal(tick(state,210000).site,'north');
    assert.equal(tick(state,570000),undefined);
  }
});

test('P3 flag needs one visible living side at ground level, contest resets, relay does not accelerate',()=>{
  const m=game(),[p,q,e]=m.players;
  enter(p,2.5);enter(q,1);
  const b=tick(m,45000);
  assert.ok(onFlag(p,flagSite(m)));
  enter(p,2.51);
  assert.equal(tick(m,48000).since,45000);
  enter(e);
  assert.equal(tick(m,49950).contested,true);
  assert.equal(b.since,undefined);
  e.veilUntil=100000;
  assert.equal(tick(m,50000).team,'red');
  assert.equal(visibleGame(m,q).players.some(other=>other.id===e.id),false);
  assert.deepEqual(Object.keys(b).sort(),['closes','contested','opens','since','site','team']);
  enter(p,1.1);
  tick(m,54950);
  assert.equal(p.bag.diamond+q.bag.diamond,0);
  tick(m,55000);
  assert.deepEqual([p.bag.diamond,q.bag.diamond,e.bag.diamond],[0,2,0]);
  assert.match(bedGuide({m:visibleGame(m,p)}),/队友夺旗/);
  assert.equal(visibleGame(m,e).players.some(q=>q.lastFlagAt),false);
  tick(m,55000);
  assert.equal(q.bag.diamond,2);
});

test('P3 flag excludes invalid occupants, pauses, expired events, last duels and classic matches',()=>{
  for(const mod of [{grounded:false},{y:1.5},{y:-1},{online:false},{left:true},{eliminated:true},
    {hp:0},{respawnAt:51000},{out:true},{x:2.501},{veilUntil:51000}]){
    const m=game(),p=enter(m.players[0]);
    tick(m,45000);
    Object.assign(p,mod);
    assert.equal(tick(m,49500).since,undefined,JSON.stringify(mod));
    assert.equal(p.bag.diamond,0);
  }
  const m=game(),p=enter(m.players[0]);
  m.paused=true;
  assert.equal(tick(m,45000),undefined);
  m.paused=false;
  tick(m,70000);
  assert.equal(tick(m,75000),undefined);
  assert.equal(p.bag.diamond,0);
  m.teams.red.bed=m.teams.blue.bed=false;
  assert.equal(tick(m,135000),undefined);
  assert.equal(tick(game('palace',1,'classic'),45000),undefined);
});

test('P3 map uses actual bridge tiles, only friendly positions and team-only bearings independent of danger',()=>{
  const m=game(),[p,q,e]=m.players;
  tick(m,44900);
  m.blocks={'-12,0,3':'cloud','10,2,2':'wood'};
  assert.ok(action(m,q,{seq:1,type:'ping',item:'south'}).ok);
  assert.equal(action(m,q,{seq:2,type:'ping',item:'north'}).ok,false);
  e.dig={team:'red'};
  const mine=visibleGame(m,p),other=visibleGame(m,e);
  assert.equal(mine.tactics.pingSite,'south');
  assert.equal(other.tactics.pingSite,undefined);
  assert.equal(other.tactics.ping,null);
  const hud=controls({m:mine,yaw:0});
  assert.match(hud.alert,/拆你的床/);
  assert.match(hud.guide,/队友 · 南钻岛.*北旗/);
  const chart=liveMap(mine,0);
  assert.match(chart,/M-12.5 2.5h1v1h-1Z/);
  assert.doesNotMatch(chart,/M9.5 1.5/);
  e.x=18;e.z=5;
  assert.equal(liveMap(visibleGame(m,p),0),chart);
  q.x=-11;
  assert.notEqual(liveMap(visibleGame(m,p),0),chart);
  tick(m,49900);
  assert.equal(visibleGame(m,p).tactics.pingSite,undefined);
  for(const [x,z,arrow] of [[0,-1,'↑'],[1,0,'→'],[0,1,'↓'],[-1,0,'←']]){
    assert.equal(bearing({x:0,z:0},{x,z},0),arrow+'1格');
  }
});

test('P3 solo pins are local, toggleable and cost no action',()=>{
  const m=game('ring',1,'classic');
  const a={m:visibleGame(m,m.players[0]),yaw:0,setPage(){},close(){}};
  marketClick(a,'market/pings');
  assert.match(marketSheet(a,btn).body,/market\/pin\/north/);
  marketClick(a,'market/pin/north');
  assert.match(controls(a).guide,/北钻岛/);
  marketClick(a,'market/pin/north');
  assert.equal(controls(a).guide,'');
  assert.equal(m.players[0].seq,0);
});

test('P3 a computer teammate follows a side call using normal steering',()=>{
  const m=createGame({mode:'bed',size:2,variant:'magic',id:'test',practice:'ally',difficulty:'normal'},
    [{id:'a',team:'red'}]);
  const [p,q]=m.players;
  Object.assign(q,{x:0,z:-15,y:.5});
  const inputs=new Map();
  assert.ok(action(m,p,{seq:1,type:'ping',item:'north'}).ok);
  botTick(m,inputs,()=>({ok:false}));
  assert.deepEqual(q.ai.command.to,{x:0,z:-18});
  assert.ok(inputs.get(q.id).forward>0);
});
