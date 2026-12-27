import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ArcadeStore,results} from '../scripts/server/arcadeStore.js';
import {visibleGame} from '../scripts/server/arcadeSession.js';
import {action,createGame,disconnectGame} from '../scripts/server/arcadeGame.js';
import {bridgePlan,wrapPlan} from '../scripts/sky/construction.js';
import {chestPoint} from '../scripts/sky/tactics.js';

const people=['red','red','blue','blue'].map((team,i)=>({id:'person'+i,name:'同伴'+i,team,role:'steve'}));
const newMatch=()=>createGame({mode:'bed',id:'round',variant:'magic',size:2},people);
const cmd=(m,p,type,data)=>action(m,p,{type,seq:p.seq+1,...data});

test('B1 — bot scores are independent of human matches and daily count',t=>{
  const dir=mkdtempSync(join(tmpdir(),'practice-')),db=new ArcadeStore(dir);
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
  const p={...people[0],id:db.seat('room','p').id};
  for(const difficulty of ['easy','normal','hard']){
    for(let i=1;i<=4;i++){
      const m=createGame({mode:'bed',id:difficulty+i,variant:'classic',size:1,practice:'solo',difficulty},[p]);
      m.result={winner:'red'};m.time=90000;m.hostile=true;
      m.reports=results(m,m.result);assert.equal(m.reports.length,1);
      db.save('room',m,{finish:true});db.remove('room',m.id);
    }
    const stats=db.stats('room',p.id);
    assert.equal(stats.boards['practice-solo-'+difficulty+'-classic'][0].score,4);
    assert.equal(stats.wins,0);
    assert.equal(db.db.prepare('SELECT count(*) AS n FROM daily').get().n,0);
  }
});

test('B2 — client forecast is atomic, lost handover cannot confirm an outdated plan',()=>{
  const m=newMatch(),[p,q]=m.players;
  Object.assign(p,{x:-25,y:.5,z:-2});Object.assign(q,{x:-25,y:.5,z:-2});
  const plans=[p,q].map(r=>wrapPlan(visibleGame(m,r),r,'cloud'));
  assert.equal(plans[0].cells.length,8);
  assert.ok(cmd(m,p,'wrap',plans[0]).ok);
  assert.ok(!cmd(m,q,'wrap',plans[1]).ok);
  assert.equal(p.bag.cloud+q.bag.cloud,24);
  Object.assign(p,{x:-20,y:.5,z:-1,yaw:-Math.PI/2});
  const plan=bridgePlan(visibleGame(m,p),p,'cloud');
  assert.ok(plan.ok,plan.reason);
  disconnectGame(m,p);p.online=true;
  assert.ok(!cmd(m,p,'bridge',plan).ok);
  assert.equal(p.bag.cloud,8);
});

test('B4 — last shared item is transferred once, personal stores stay private',()=>{
  const m=newMatch(),[p,q,e]=m.players;
  for(const r of [p,q])Object.assign(r,chestPoint('red'));
  p.bag.gold=2;
  const data={item:'gold',origin:'store',target:'team',n:1};
  assert.ok(cmd(m,p,'chest',data).ok);
  assert.ok(cmd(m,p,'chest',{...data,target:'private'}).ok);
  for(const r of [q,p])assert.equal(cmd(m,r,'chest',{...data,origin:'take'}).ok,r===q);
  assert.equal(q.bag.gold,1);
  assert.equal(visibleGame(m,p).tactics.privateBox.gold,1);
  assert.equal(visibleGame(m,q).tactics.privateBox.gold,0);
  assert.equal(visibleGame(m,e).tactics.teamBox.gold,0);
  assert.equal(visibleGame(m,q).players.find(x=>x.id===p.id).chest,undefined);
});

test('B4 — spectate only a living ally, never leak hidden or occluded opponents',()=>{
  const m=newMatch(),[p,q,e]=m.players;
  p.out=true;
  Object.assign(q,{x:0,z:0,y:.5,yaw:-Math.PI/2});
  Object.assign(e,{x:6,z:0,y:.5});
  const seen=()=>visibleGame(m,p).players.some(r=>r.id===e.id);
  assert.equal(visibleGame(m,p).follow,q.id);assert.ok(seen());
  e.veilUntil=1000;e.movedAt=0;
  assert.ok(!seen());assert.deepEqual(visibleGame(m,p).tracks,[]);
  e.veilUntil=0;q.blindUntil=3000;assert.ok(!seen());
  q.blindUntil=0;m.blocks['3,2,0']='wood';m.blocks['3,1,0']='wood';assert.ok(!seen());
  m.blocks={};q.yaw=Math.PI/2;assert.ok(!seen());
  q.left=true;assert.equal(visibleGame(m,p).follow,undefined);assert.ok(!seen());
});
