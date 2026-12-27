import test from 'node:test';
import assert from 'node:assert/strict';
import { BASES, breakBlock, key, reserved, solid } from '../scripts/sky/board.js';
import { bridgePlan, wrapPlan, buildAction } from '../scripts/sky/construction.js';
import { move } from '../scripts/arcade/motion.js';
import { received } from '../scripts/arcade/feedback.js';
import { createGame, terrain } from '../scripts/server/arcadeGame.js';
import { visibleGame } from '../scripts/server/arcadeSession.js';

function game() {
  const people = ['red','red','blue','blue'].map((team,i) => ({team,id:'p'+i}));
  const m = createGame({mode:'bed',size:2,variant:'classic',id:'construction'},people);
  m.stage='play';
  return m;
}
function request(plan) {
  const {n,item,origin,token,dir} = plan;
  return {type:dir?'bridge':'wrap', n,item,origin,token};
}
function reject(m,p,a) {
  const before = structuredClone(m);
  const result = buildAction(m,p,a);
  assert.equal(result.ok,false);
  assert.deepEqual(m,before,'failure must leave materials, timers and terrain intact');
  return result.reason;
}
function confirm(m,p,plan) {
  const before = p.bag[plan.item], old = {...m.blocks};
  const result = buildAction(m,p,request(plan));
  assert.ok(result.ok,result.reason);
  assert.equal(before-p.bag[plan.item],plan.cells.length);
  for (const c of plan.cells) {
    assert.equal(old[key(c)],undefined);
    old[key(c)] = plan.item;
  }
  assert.deepEqual(m.blocks,old);
}
function nearBed(p) {
  Object.assign(p,{x:Math.sign(p.x)*25,y:.5,z:-2,bag:{cloud:128,wood:128,stone:128}});
}
function edge(p) { Object.assign(p,{x:-20,y:.5,z:0,yaw:-Math.PI/2}); }

test('13-cell bridge: auto takes the last three cells, manual 4 fails without retargeting', () => {
  for (const i of [0,2]) {
    const m=game(),p=m.players[i],side=Math.sign(p.x);
    p.x=20*side;
    for (const n of [4,4,2]) {
      const view=visibleGame(m,p);
      const plan=bridgePlan(view,view.me,'cloud',n);
      assert.equal(plan.cells.length,n);
      confirm(m,p,plan);
      p.x-=side*n;
      m.time+=750;
    }
    assert.equal(p.bag.cloud,6);
    const fixed=bridgePlan(m,p,'cloud',4);
    assert.equal(fixed.ok,false);
    assert.equal(fixed.cells.length,4);
    assert.match(fixed.reason,/固定/);
    reject(m,p,{type:'bridge',item:'cloud',n:4});
    const auto=bridgePlan(m,p,'cloud');
    assert.equal(auto.cells.length,3);
    assert.equal(auto.n,0);
    confirm(m,p,auto);
    assert.equal(p.bag.cloud,3);
    assert.equal(Object.keys(m.blocks).length,13);
    m.time+=750;
    assert.equal(bridgePlan(m,p,'cloud').ok,false);
  }
});

test('binding a preview to its original line, quantity, item, hit state and connection', () => {
  for (const change of [
    (m,p) => { p.yaw=0; },
    (m,p) => { p.z++; },
    (m,p) => { p.online=false; },
    (m,p) => { p.buildEpoch=1; },
    (m,p) => { p.deaths++; },
    (m,p) => { received(p,1,m.time); },
    (m,p) => { p.bag.cloud=3; },
    m => { m.blocks['-17,0,0']='wood'; },
    m => { m.blocks['-19,2,0']='wood'; },
    m => { Object.assign(m.players[1],{x:-18,y:.5,z:0}); },
    m => { Object.assign(m.players[1],{x:-18,y:-.2,z:0}); },
    m => { m.paused=true; },
    (_m,_p,a) => { a.n=3; },
    (_m,_p,a) => { a.origin='-1,0,0'; },
    (_m,_p,a) => { a.item='stone'; },
    (_m,_p,a) => { a.token=undefined; },
  ]) {
    const m=game(),p=m.players[0];
    edge(p); p.bag.stone=10;
    const plan=bridgePlan(m,p,'cloud',0);
    assert.ok(plan.ok);
    const a=request(plan);
    change(m,p,a);
    reject(m,p,a);
  }
});

test('building cannot leave the map, cross protected mine lanes or borrow six-block skill range', () => {
  const m=game(),p=m.players[0];
  edge(p);
  for (const n of [null,-1,1.3,5,6,'1',Infinity]) assert.equal(bridgePlan(m,p,'cloud',n).ok,false);
  assert.equal(bridgePlan(m,p,'iron',2).ok,false);
  Object.assign(p,{x:-32,yaw:Math.PI/2});
  assert.equal(bridgePlan(m,p,'cloud',0).ok,false);
  Object.assign(p,{x:-27,y:1.5,z:-4,yaw:-Math.PI/2});
  m.blocks['-27,1,-4']='wood';
  assert.match(bridgePlan(m,p,'cloud',2).reason,/保护区/);
  Object.assign(p,{x:-20,y:.5,z:-1,pitch:-Math.PI/3});
  const hand=bridgePlan(m,p,'cloud',1);
  assert.ok(hand.ok,hand.reason);
  assert.equal(hand.cells.length,1);
  confirm(m,p,hand);
});

test('human and computer bridge cadence is at most once per 750ms, even at time zero', () => {
  for (const bot of [false,true]) {
    const m=game(),p=m.players[0];
    p.bot=bot; edge(p);
    confirm(m,p,bridgePlan(m,p,'cloud'));
    p.x+=4;
    const next=bridgePlan(m,p,'cloud',2);
    m.time=749;
    assert.match(reject(m,p,request(next)),/0.75/);
    m.time=750;
    confirm(m,p,next);
    assert.equal(p.bridgeAt,750);
  }
});

test('symmetric wrap shells follow face distance, preserve the merchant and mine paths and charge each missing cell once', () => {
  const m=game();
  for (const p of [m.players[0],m.players[2]]) {
    nearBed(p);
    const base=BASES[p.team];
    for (const [index,item] of ['cloud','wood','stone'].entries()) {
      const view=visibleGame(m,p);
      const plan=wrapPlan(view,view.me,item);
      assert.ok(plan.ok,plan.reason);
      assert.equal(plan.cells.length,[8,18,30][index]);
      for (const c of plan.cells) {
        assert.ok(c.y>=1 && !reserved(c));
        const d=Math.min(...base.beds.map(b=>Math.abs(c.x-b.x)+Math.abs(c.y-b.y)+Math.abs(c.z-b.z)));
        assert.equal(d,index+1);
      }
      confirm(m,p,plan);
      assert.equal(wrapPlan(m,p,item).cells.length,0);
    }
    for (let z=-4;z<=4;z++) for (const y of [1,2]) {
      assert.equal(solid(m,{x:base.x,z,y}),null);
    }
  }
});

test('wrap is atomic across competing repairs, existing materials, shortages and sealed holes', () => {
  const m=game(),[p,q]=m.players;
  nearBed(p); nearBed(q); q.z=3;
  assert.equal(wrapPlan(m,p,'wood').ok,false);
  const first=wrapPlan(m,p,'cloud');
  m.blocks[key(first.cells[0])]='stone';
  reject(m,p,request(first));
  const a=wrapPlan(m,p,'cloud'), b=wrapPlan(m,q,'cloud');
  assert.equal(a.cells.length,7);
  assert.ok(b.ok,b.reason);
  p.bag.cloud=6;
  reject(m,p,request(a));
  p.bag.cloud=7;
  confirm(m,p,a);
  assert.equal(p.bag.cloud,0);
  reject(m,q,request(b));
  const wood=wrapPlan(m,p,'wood');
  confirm(m,p,wood);
  breakBlock(m,first.cells[0]);
  const sealed=wrapPlan(m,q,'cloud');
  assert.equal(sealed.ok,false);
  assert.match(sealed.reason,/封住/);
  const outer=wood.cells.find(c=>Math.abs(c.x-first.cells[0].x)+Math.abs(c.z-first.cells[0].z)+Math.abs(c.y-first.cells[0].y)===1);
  breakBlock(m,outer);
  const patch=wrapPlan(m,q,'cloud');
  assert.equal(patch.cells.length,1);
  confirm(m,q,patch);
});

test('a changed hole at equal cost, hidden occupant, trapped player, distant bed or broken bed invalidates wrap', () => {
  const m=game(),[p,q,r]=m.players;
  nearBed(p);
  const [a,b]=wrapPlan(m,p,'cloud').cells;
  m.blocks[key(a)]='wood';
  const cmd=request(wrapPlan(m,p,'cloud'));
  breakBlock(m,a); m.blocks[key(b)]='wood';
  reject(m,p,cmd);
  delete m.blocks[key(b)];
  Object.assign(r,{x:a.x,z:a.z,veilUntil:1000});
  const v=visibleGame(m,p);
  const preview=wrapPlan(v,v.me,'cloud');
  assert.ok(preview.ok);
  reject(m,p,request(preview));
  Object.assign(r,BASES.blue.spawns[0]);
  // The existing roof prevents jumping out when a new block closes the exit.
  Object.assign(q,{x:-21,y:.5,z:0});
  for (const [x,z] of [[-20,0],[-21,1],[-21,-1]]) {
    for (const y of [1,2]) m.blocks[key({x,y,z})]='wood';
  }
  m.blocks['-21,3,0']='wood';
  assert.match(reject(m,p,request(preview)),/通道/);
  Object.assign(p,BASES.red.spawns[0]);
  assert.match(reject(m,p,request(preview)),/靠近/);
  nearBed(p); m.teams.red.bed=false;
  assert.match(reject(m,p,request(preview)),/破坏/);
});

test('edge guard blocks only voluntary movement, allows falling if the bridge breaks and never cancels knockback', () => {
  const m=game(),p=m.players[0];
  edge(p);
  const walk=() => move(p,{yaw:p.yaw,pitch:0,forward:1,side:0},terrain(m),m);
  p.safeEdge=true;
  for(let i=0;i<20;i++)walk();
  assert.ok(p.grounded && p.x>-20 && p.x<-19);
  assert.equal(bridgePlan(m,p,'cloud').origin,'-19,0,0');
  p.kx=.5;
  walk();
  assert.ok(!p.grounded && p.y<.5);
  Object.assign(p,{x:-17,y:.5,grounded:true,kx:0,vy:0});
  m.blocks['-17,0,0']='cloud';
  breakBlock(m,{x:-17,y:0,z:0});
  walk();
  assert.ok(!p.grounded && p.y<.5);
  edge(p);
  p.safeEdge=false;
  for(let i=0;i<5;i++)walk();
  assert.ok(!p.grounded);
});

test('ice halves walk speed for exactly four seconds and preserves knockback', () => {
  const m=game(),p=m.players[0];
  p.slowUntil=4000;
  for(const [time,scale] of [[0,.5],[3950,.5],[4000,1]]) {
    Object.assign(p,{x:-29,kx:.25}); m.time=time;
    move(p,{yaw:p.yaw,pitch:0,forward:1,side:0},terrain(m),m);
    assert.ok(Math.abs(p.x+29-.25-.275*scale)<1e-8);
  }
});

test('B2 — selectable lengths, actual obstruction message and inclusive three-block bed range',()=>{
  for(const length of [1,2,3,4]){
    const m=game(),[p]=m.players;edge(p);
    const plan=bridgePlan(m,p,'cloud',length);
    assert.ok(plan.ok,plan.reason);
    assert.equal(plan.cells.length,length);confirm(m,p,plan);
  }
  const m=game(),[p]=m.players;
  Object.assign(p,{x:-23,y:.5,z:-Math.sqrt(8.75)});
  const layer=wrapPlan(m,p,'cloud');
  assert.ok(layer.ok,layer.reason);
  p.z-=.001;
  assert.match(reject(m,p,request(layer)),/3 格/);
  edge(p);m.blocks['-17,0,0']='wood';
  assert.match(bridgePlan(m,p,'cloud',3).reason,/遇到障碍/);
});
