import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../scripts/server/arcadeGame.js';
import { visibleGame } from '../scripts/server/arcadeSession.js';
import { MAPS } from '../scripts/sky/maps.js';
import { solid, reserved } from '../scripts/sky/board.js';
import { bridgePlan, buildAction } from '../scripts/sky/construction.js';
import { bridgeRoute } from '../scripts/arcade/bridgeRoute.js';
import { btn, controls } from '../scripts/arcade/panels.js';
import { marketClick, marketSheet } from '../scripts/arcade/market.js';
import { bedGuide, liveMap, updateMap } from '../scripts/arcade/tacticalMap.js';

const center = MAPS.palace.mines.find(p=>p.id==='center');
function game(mapId='rainbow',team='red',size=2){
  const people=Array.from({length:size*2},(_,i)=>({id:'s'+i,team:i<size?'red':'blue'}));
  const m=createGame({id:'g',mode:'bed',variant:'classic',mapId,size,seed:42},people);
  m.stage='play';m.time=65000;m.countdown=0;
  const p=m.players.find(q=>q.team===team);
  Object.assign(p,{x:MAPS[mapId].bases[team].edge,z:0,y:.5,grounded:true,pitch:-.15});
  Object.assign(p.bag,{cloud:6,wood:8,stone:2});
  return {m,p,view:visibleGame(m,p)};
}

function client(m){
  const actions=[],elements={};
  const app={m,item:'cloud',yaw:0,actions,
    setPage(page){this.page=page;},
    close(){this.page='';},
    paint(){updateMap(this);},
    el(key){return elements[key]??={querySelectorAll:()=>[]};},
    action(kind,fields){this.pending={kind,...fields};actions.push(this.pending);}};
  marketClick(app,'market/pings');
  return app;
}

const details=a=>a.el('.ca-route-details').innerHTML;

for(const team of ['red','blue'])for(const [map,cost] of Object.entries({palace:13,rainbow:8,ring:9})){
  test('A2 '+map+' '+team+' counts only real missing tiles and can be built with 1–4 block confirms',()=>{
    const {p,m,view}=game(map,team);
    const baseline=JSON.stringify(view);
    const r=bridgeRoute(view,center);
    assert.equal(JSON.stringify(view),baseline);
    assert.equal(r.needed,cost);
    assert.equal(r.path.filter(q=>q.fill).length,cost);
    assert.deepEqual(r.gaps,map==='rainbow'?[4,4]:[cost]);
    const turns=r.path.filter((q,i)=>i&&q.dir!==r.path[i-1].dir);
    assert.equal(turns.length,map==='rainbow'?2:0);
    p.bag.cloud=cost;
    // Walk the proposed path in order. The actual placement code must accept
    // every advertised gap, including the final 1-tile segments.
    for(let i=0;i<r.path.length;i++){
      const q=r.path[i];
      assert.equal(Math.abs(p.x-q.x)+Math.abs(p.z-q.z),1);
      for(const y of [1,2])assert.equal(solid(m,{...q,y}),null);
      if(!solid(m,{...q,y:0})){
        assert.ok(q.fill&&!reserved({...q,y:0},m));
        let n=1;
        while(n<4&&r.path[i+n]?.fill&&r.path[i+n].dir===q.dir)n++;
        p.yaw=Math.atan2(p.x-q.x,p.z-q.z);
        const plan=bridgePlan(m,p,'cloud',n);
        assert.ok(plan.ok,plan.reason);
        assert.deepEqual(plan.cells,r.path.slice(i,i+n).map(({x,z})=>({x,y:0,z})));
        const done=buildAction(m,p,{...plan,type:'bridge'});
        assert.ok(done.ok,done.reason);
        m.time+=800;
      }
      Object.assign(p,{x:q.x,z:q.z});
    }
    assert.equal(p.bag.cloud,0);
    assert.equal(bridgeRoute(visibleGame(m,p),center).needed,0);
  });
}

test('A2 avoids low roofs, exposes obstructions, reuses existing bridges and never targets an enemy',()=>{
  const {view:m}=game('palace');
  for(let x=-19;x<=-7;x++)m.blocks[x+',0,1']='wood';
  const clear=bridgeRoute(m,center);
  assert.equal(clear.needed,0);
  assert.equal(clear.path.length,22);
  assert.equal(bridgeRoute(m,center),clear);
  const original=liveMap(m,0,clear);
  const enemy=m.players.find(q=>q.team!==m.me.team);
  Object.assign(enemy,{x:-14,z:1,y:.5});
  assert.equal(liveMap(m,0,bridgeRoute(m,center)),original);
  delete m.blocks['-13,0,1'];
  const changed=bridgeRoute(m,center);
  assert.equal(changed.needed,1);
  assert.match(liveMap(m,0,changed),/ffdc68/);
  for(const y of [1,2,3]){
    m.blocks['-13,'+y+',1']='stone';
    const route=bridgeRoute(m,center);
    assert.equal(route.needed,y===3?1:3);
    assert.equal(route.path.some(p=>p.x===-13&&p.z===1),y===3);
    delete m.blocks['-13,'+y+',1'];
  }
  // Protected island tiles remain walkable, and a gap outside the floor
  // cannot be treated as a walkable elevated bridge.
  m.blocks['-13,3,1']='wood';
  assert.equal(bridgeRoute(m,center).needed,1);
});

test('A2 private preview, switching materials and cancelling do not move, spend or send',()=>{
  const {view:m}=game(), a=client(m);
  const before=JSON.stringify(m);
  marketClick(a,'market/pin/center');
  assert.match(marketSheet(a,btn).foot,/发给队友/);
  assert.match(marketSheet(a,btn).foot,/只看路线/);
  assert.match(details(a),/接力岛.*4 \+ 4/);
  assert.match(details(a),/还差 2 块/);
  assert.match(details(a),/云块 · 需 8 块 · 有 6 块/);
  assert.match(bedGuide(a),/中岛.*缺2/);
  assert.doesNotMatch(bedGuide(a),/已发/);
  const plan=bridgeRoute(m,center);
  marketClick(a,'market/material/wood');
  assert.equal(a.item,'wood');
  assert.match(details(a),/云木 · 需 8 块 · 有 8 块.*材料充足/);
  marketClick(a,'market/material/stone');
  assert.equal(bridgeRoute(m,center),plan);
  assert.match(details(a),/还差 6 块/);
  assert.deepEqual(a.actions,[]);
  assert.equal(JSON.stringify(m),before);
  m.me.bag.stone=7;a.paint();
  assert.match(details(a),/还差 1 块/);
  marketClick(a,'market/unpin');
  assert.equal(bedGuide(a),'');
  assert.match(details(a),/选择目的地/);
  assert.doesNotMatch(a.el('.ca-atlas').innerHTML,/polyline/);
});

test('A2 only explicit dispatch sends a team command; solo and rapid replays are suppressed',()=>{
  const a=client(game().view);
  marketClick(a,'market/pin/south');
  marketClick(a,'market/ping/south');
  marketClick(a,'market/ping/south');
  assert.deepEqual(a.actions,[{kind:'ping',item:'south'}]);
  assert.equal(a.page,'');
  a.pending=null;a.m.tactics.nextPing=a.m.time+2000;
  marketClick(a,'market/pings');
  marketClick(a,'market/ping/help');
  assert.equal(a.actions.length,1);
  const waiting=marketSheet(a,btn).body;
  a.m.time+=2000;
  assert.equal(marketSheet(a,btn).body,waiting);
  marketClick(a,'market/ping/help');
  assert.equal(a.actions.at(-1).item,'help');
  const solo=client(game('rainbow','blue',1).view);
  marketClick(solo,'market/pin/center');
  assert.match(details(solo),/还差 2 块/);
  assert.doesNotMatch(marketSheet(solo,btn).body,/发给队友|直接呼叫/);
  marketClick(solo,'market/ping/center');
  assert.deepEqual(solo.actions,[]);
});

test('A1/A2 teammate acknowledgement expires, is escaped, and never replaces urgent battle indicators',()=>{
  const a=client(game().view), m=a.m;
  m.tactics.orderAck={item:'home',text:'收到，我回防 <x>',until:m.time+5000};
  m.threat=true;
  a.paint();
  assert.match(a.el('.ca-map-ack').innerHTML,/收到，我回防 &lt;x&gt;/);
  const hud=controls(a);
  assert.match(hud.guide,/收到，我回防 &lt;x&gt;/);
  assert.match(hud.alert,/拆你的床/);
  m.time+=5000;a.paint();
  assert.equal(a.el('.ca-map-ack').innerHTML,'');
  assert.equal(bedGuide(a),'');
});

test('A2 blocked, off-deck or out-of-zone routes are explained and never promise zero cost',()=>{
  const {view:m}=game('palace'), a=client(m);
  for(const goal of [null,{x:1.5,z:0},{x:0,z:NaN}])assert.match(bridgeRoute(m,goal).reason,/重新选择/);
  marketClick(a,'market/pin/center');
  for(const key of ['-20,1,1','-20,2,-1','-19,2,0','-21,1,0'])m.blocks[key]='wood';
  a.paint();assert.match(details(a),/没有可走的平路/);
  assert.doesNotMatch(details(a),/需 0 块/);
  m.blocks={};m.me.y=1.5;a.paint();
  assert.match(details(a),/站回岛面/);
  m.me.y=.5;m.me.x=-19.3;a.paint(); // feet still overlap the last solid cell
  assert.match(details(a),/需 13 块/);
  m.me.x=-18;a.paint();assert.match(details(a),/站回岛面/);
  m.me.x=0;
  marketClick(a,'market/pin/north');
  assert.match(details(a),/需 7 块/);
  m.time=840000;a.paint();
  assert.match(details(a),/目标已在圈外/);
  m.me.x=-20;a.paint();
  assert.match(details(a),/你在安全区外/);
  marketClick(a,'market/unpin');assert.equal(a.waypoint,null);
});

test('A2 30 breaks and repairs across map reopenings refresh amounts without replacing the action sheet',t=>{
  const a=client(game('palace').view),m=a.m;
  marketClick(a,'market/pin/center');
  const body=marketSheet(a,btn).body;
  let slowest=0;
  for(let i=0;i<30;i++){
    a.close();marketClick(a,'market/pings');
    const key=(-19+i%13)+',0,0';
    const start=performance.now();
    m.blocks[key]='cloud';a.paint();
    assert.match(details(a),/需 12 块/);
    delete m.blocks[key];a.paint();
    assert.match(details(a),/需 13 块/);
    assert.equal(body,marketSheet(a,btn).body);
    slowest=Math.max(slowest,performance.now()-start);
  }
  t.diagnostic('30 次开合及 60 次重算，单轮最慢 '+slowest.toFixed(2)+' 毫秒');
  assert.ok(slowest<500);
});
