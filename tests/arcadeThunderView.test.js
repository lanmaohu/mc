import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, Group, Vector3 } from 'three';
import { createGame } from '../scripts/server/arcadeGame.js';
import { bearing, look } from '../scripts/arcade/motion.js';
import { drawJourney } from '../scripts/arcade/journeyView.js';
import { thunderGoal, thunderSetup, thunderStart, thunderTick } from '../scripts/arcade/thunder.js';
import { syncCape, thunderStatus } from '../scripts/arcade/thunderView.js';

function hall(size=1) {
  const seats=Array.from({length:size},(_,i)=>({id:'seat'+i,role:'steve',name:'行者'+i,
    progress:{cleared:[1,2,3,4,5,6,7]}}));
  const m=createGame({id:'view',mode:'journey',chapter:7,seed:1},seats);
  const s=m.journey, p=m.players[0];
  Object.assign(m,{secret:true,me:p,countdown:0,stage:'play'});
  thunderSetup(m);
  s.phase='fight';
  thunderStart(m);
  const t=s.thunder;
  const tick=(at=t.nextAt)=>{
    m.time=s.now=at;
    thunderTick(m,m.players,{hurt:()=>{}});
  };
  return {m,s,p,t,tick};
}

function render(m) {
  const boxes=[],labels=[],circles=[],ghosts=[];
  const view={
    box(...args){(this.fading?ghosts:boxes).push(args);},
    label(x,y,z,text){labels.push(text);},
    circle(o,color){circles.push({o,color});}
  };
  const snapshot=JSON.stringify(m);
  drawJourney(view,m);
  assert.equal(JSON.stringify(m),snapshot);
  assert.ok(!view.fading&&ghosts.length<=192);
  assert.ok(boxes.length<4096);
  assert.ok([...ghosts,...boxes].every(args=>args.every(Number.isFinite)));
  return {boxes,labels,circles,ghosts};
}

test('C2 the danger strip has browser-independent waiting, paused and finished states and ignores normal journeys',()=>{
  assert.equal(thunderStatus({secret:false}),null);
  assert.match(thunderStatus({secret:true}).status,/等待/);
  const {m,s}=hall();
  s.phase='prepare';
  assert.match(thunderStatus(m).status,/锁定后撤离/);
  s.phase='fight';m.paused=true;
  assert.match(thunderStatus(m).status,/暂停/);
  m.paused=false;
  assert.match(thunderStatus(m).status,/70%/);
  assert.ok(render(m).labels.some(t=>t.includes('鸣雷大王')));
  s.phase='cleared';
  assert.match(thunderStatus(m).status,/已败/);
  m.secret=false;
  assert.equal(thunderStatus(m),null);
  assert.ok(render(m).labels.some(t=>t.includes('雷音寺')));
});

test('C2 indicator, ground chevrons, highlighted conductor and moving mark agree with the server after a turn',()=>{
  const {m,s,p,t,tick}=hall(4);
  tick();
  assert.equal(t.phase,'mark');
  assert.equal(t.target,p.id);
  const goal=thunderGoal(s,p);
  assert.equal(goal,t.pillars[t.lit]);
  const call=thunderStatus(m,0);
  assert.ok(call.danger&&call.status.includes(bearing(p,goal,0)));
  assert.match(call.status,/引雷到亮柱.*2.0秒/);
  assert.ok(thunderStatus(m,Math.PI).status.includes(bearing(p,goal,Math.PI)));
  assert.notEqual(call.status,thunderStatus(m,Math.PI).status);
  const ally=thunderStatus({...m,me:m.players[1]},0);
  assert.match(ally.status,/队友引雷/);
  assert.doesNotMatch(ally.status,/seat|行者/);
  p.crouch=true;
  assert.match(thunderStatus(m).guide,/松开蹲键/);
  const {boxes,circles}=render(m);
  assert.ok(circles.some(q=>q.o===goal&&q.o.radius===2));
  assert.ok(circles.some(q=>q.o===s.warnings[0]&&q.o.radius===1.4));
  const [a,b]=boxes.filter(q=>q[3]===0x56ffd5&&q[1]===.79);
  const dx=(a[0]+b[0])/2-p.x,dz=(a[2]+b[2])/2-p.z;
  assert.ok(Math.abs(dx*(goal.z-p.z)-dz*(goal.x-p.x))<1e-7);
  assert.ok(dx*(goal.x-p.x)+dz*(goal.z-p.z)>0);
  Object.assign(p,{x:goal.x,z:goal.z});
  tick(t.nextAt-50);
  assert.match(thunderStatus(m).status,/已到亮柱/);
  assert.deepEqual([s.warnings[0].x,s.warnings[0].z],[p.x,p.z]);
  assert.ok(render(m).ghosts.length>0);
});

test('C2 exact locked footprint stays put after moving; broken armour is distinct from a missed lure',()=>{
  for(const success of [false,true]){
    const {m,s,p,t,tick}=hall();
    tick();
    if(success)Object.assign(p,thunderGoal(s,p));
    tick();
    const [w]=s.warnings;
    const point={...w};
    assert.equal(w.kind,'thunder');
    assert.match(thunderStatus(m).status,/雷击锁定.*出红圈.*1.0秒/);
    assert.ok(thunderStatus(m).danger);
    p.x-=2;
    tick(t.nextAt-500);
    assert.deepEqual(w,point);
    const frame=render(m);
    assert.ok(frame.circles.some(q=>q.o===w&&q.color===0xff4546));
    assert.match(thunderStatus(m).status,/已出红圈.*0.5秒/);
    assert.ok(!thunderStatus(m).danger);
    tick();
    const status=thunderStatus(m);
    assert.match(status.status,success?/已破甲.*6.0秒/:/未破甲/);
    assert.match(status.guide,/上石台/);
    assert.equal(render(m).circles.length,0);
  }
});

test('C2 both waves show two precise safety disks, no flash and no safe advice to an airborne player',()=>{
  const {m,s,p,t,tick}=hall();
  s.boss.hp=s.boss.maxHp/2;
  for(let i=0;i<4;i++)tick();
  const pair=structuredClone(s.platforms);
  for(const n of [1,2]){
    assert.equal(t.wave,n);
    if(n===2)assert.notDeepEqual(s.platforms,pair);
    const {circles,boxes}=render(m);
    assert.deepEqual(circles.map(q=>q.o),s.platforms);
    assert.ok(circles.every(q=>q.color===0x56ffd5&&q.o.radius===2));
    assert.equal(boxes.filter(q=>q[3]===0x197577||q[3]===0x319d99).length,38);
    assert.match(thunderStatus(m).status,n===1?/踏光避浪.*上亮台/:/二重雷浪.*上亮台/);
    if(n===1)assert.match(thunderStatus(m).guide,/换台/);
    tick(t.nextAt-1000);
    assert.deepEqual(render(m).boxes,boxes);
    Object.assign(p,{x:s.platforms[0].x,z:s.platforms[0].z,y:.5,grounded:false});
    assert.ok(thunderStatus(m).danger);
    assert.match(thunderStatus(m).status,/落地站稳/);
    p.grounded=true;
    assert.match(thunderStatus(m).status,/已上台/);
    assert.ok(!thunderStatus(m).danger);
    tick();
  }
  assert.equal(render(m).circles.length,0);
  assert.match(thunderStatus(m).guide,/引雷/);
});

test('C2 a close king fades without filling the reticle with another name; court and rig do not alter gameplay',()=>{
  const {m,p}=hall();
  Object.assign(p,{x:0,z:1.7});
  const frame=render(m);
  assert.ok(frame.ghosts.length>30);
  assert.equal(frame.labels.length,0);
  assert.ok(frame.ghosts.some(q=>q[3]===0xffc73f));
});

test('C2 cape follows the interpolated rig, reuses a single batch, respects visibility and disposes on unequip',()=>{
  const actor=new Group();
  actor.bodyGroup=new Group();actor.add(actor.bodyGroup);
  const p=Object.freeze({wearCape:true,role:'wukong',hp:80});
  syncCape(actor,p);
  const [cape]=actor.bodyGroup.children;
  assert.equal(cape.name,'流云雷纹');
  assert.ok(cape.isInstancedMesh&&cape.count>30&&cape.instanceColor);
  for(const yaw of [0,Math.PI/2,-Math.PI,1.2]){
    actor.rotation.y=yaw;
    syncCape(actor,p);
    assert.equal(actor.bodyGroup.children.length,1);
    assert.equal(actor.bodyGroup.children[0],cape);
    actor.updateMatrixWorld();
    const f=look(yaw),facing=new Vector3(f.x,0,f.z);
    const bounds=new Box3().setFromObject(cape);
    assert.ok(bounds.getCenter(new Vector3()).dot(facing)<0);
    assert.ok(bounds.min.y>0&&bounds.max.y<1.5);
    assert.ok(actor.bodyGroup.getWorldDirection(new Vector3()).dot(facing)>.999);
  }
  let disposed=0;
  for(const object of [cape,cape.geometry,cape.material])object.addEventListener('dispose',()=>disposed++);
  syncCape(actor,{...p,wearCape:false});
  assert.equal(disposed,3);
  assert.equal(actor.bodyGroup.children.length,0);
  syncCape(actor,{...p,wearCape:1});
  assert.equal(actor.bodyGroup.children.length,0);
  actor.isInvisible=true;
  syncCape(actor,p);
  assert.equal(actor.bodyGroup.children.length,0);
  actor.isInvisible=false;
  syncCape(actor,p);
  assert.equal(actor.bodyGroup.children.length,1);
  syncCape(actor,null);
  assert.equal(actor.bodyGroup.children.length,0);
  syncCape(null,null);
});
