import test from 'node:test';
import assert from 'node:assert/strict';
import { advance, createGame, readInput, terrain } from '../scripts/server/arcadeGame.js';
import { visibleGame } from '../scripts/server/arcadeSession.js';
import { create, hit, targets } from '../scripts/arcade/journey.js';
import { harm } from '../scripts/arcade/heroes.js';
import { move } from '../scripts/arcade/motion.js';
import { threatened, walkable } from '../scripts/arcade/journeySafety.js';
import { drawJourney } from '../scripts/arcade/journeyView.js';
import { controls } from '../scripts/arcade/panels.js';
import { absorbElite, blastPending, eliteDrain, elitePlan, promoteElite, traits } from '../scripts/arcade/elites.js';
import { blastHint, blastRoute, eliteHint, elitePreview } from '../scripts/arcade/eliteView.js';

const idle=new Map();
const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
function challenge(size=1,strategy=true) {
  const players=Array.from({length:size},(_,i)=>({id:'p'+i,role:'tangseng',name:'行者'+i,
    progress:{cleared:[1,2,3,4,5,6,7]}}));
  const m=createGame({id:'trial',mode:'journey',endlessStart:1,strategy,seed:42},players);
  m.stage='play'; m.countdown=0;
  return m;
}

// Start a normal ranked run and position it at the requested floor boundary.
// The real floor builder, attack path, movement and finish checks run below.
function floor(m,n,seed=42) {
  m.endless.completed=n-1;
  return create(m,{seed,now:m.time});
}
function scene(kind,n=6,size=1) {
  const m=challenge(size);
  let seed=0;
  while (elitePlan(seed,n)?.kind!==kind && seed<1000) seed++;
  const s=floor(m,n,seed), e=s.mobs.find(q=>q.elite);
  assert.equal(e?.elite,kind);
  while (s.phase==='prepare') advance(m,idle);
  return {m,s,e,p:m.players[0]};
}
function draw(m) {
  const boxes=[],labels=[],rings=[];
  drawJourney({box:(...args)=>boxes.push(args),label:(...args)=>labels.push(args[3]),
    circle:q=>rings.push(q)},visibleGame(m,m.players[0]));
  return {boxes,labels,rings};
}

test('B4 elites use an independent four-trait rotation, leave old saves and boss waves alone',()=>{
  const orders=new Set();
  for(let seed=0;seed<512;seed++) {
    const order=[6,7,8,9].map(f=>elitePlan(seed,f).kind);
    assert.equal(new Set(order).size,4);
    assert.deepEqual([11,12,13,14].map(f=>elitePlan(seed,f).kind),order);
    orders.add(order.join());
  }
  assert.equal(orders.size,24);
  const classic=challenge(1,false);
  assert.ok(!floor(classic,6).elite);
  delete classic.strategy; delete classic.endless.strategy;
  assert.equal(promoteElite(classic),undefined);
  const m=challenge(4);
  for (const n of [1,2,3,4,5,6,7,8,9,10,11,12,13,14,30,31,34,61]) {
    const s=floor(m,n);
    const elites=s.mobs.filter(e=>e.elite);
    assert.ok(s.mobs.length<=6);
    if (n<=5 || n%5===0) {
      assert.equal(elites.length,0);
      assert.equal(elitePreview(m,n),'');
      continue;
    }
    assert.equal(elites.length,1);
    const [e]=elites, base=e.kind==='archer'?20:30;
    assert.equal(e.hp,Math.round(base*m.endless.hpPercent/100)*1.5);
    assert.equal(e.maxHp,e.hp);
    assert.ok(e.name.startsWith(traits[e.elite].name));
    assert.equal(s.elite.first,n<=9);
    const saved=JSON.stringify(m);
    assert.equal(promoteElite(m),undefined);
    assert.equal(JSON.stringify(m),saved);
  }
});

test('B4 only ordinary wave seats qualify; a cage, summon, boss and split child cannot be promoted',()=>{
  const m=challenge(), s=floor(m,9);
  delete s.elite;
  s.mobs=[s.boss,s.mobs[0],
    {kind:'stone',hp:10,id:'guard7',owner:'p0'},
    {kind:'archer',hp:10,id:'guard8',splitChild:true},
    {kind:'stone',hp:10,id:'guard9',summon:true}];
  assert.equal(promoteElite(m),undefined);
  assert.ok(!s.mobs.some(e=>e.elite));
});

test('B4 guarded elite is untouched before rescue; 20 shield points are separate from real HP and damage stats',()=>{
  const {m,s,e,p}=scene('shield',9);
  assert.deepEqual(targets(m).map(q=>q.id),['guide']);
  assert.equal(hit(m,p,e.id,'bow').ok,false);
  assert.equal(absorbElite(e,12),0);
  assert.equal(e.eliteShield,20);
  s.mobs[0].hp=0;
  advance(m,idle);
  assert.ok(!e.guarded);
  const hp=e.hp, dmg=p.damage;
  assert.ok(hit(m,p,e.id,'bow').ok);
  assert.equal(e.hp,hp);
  assert.equal(e.eliteShield,5);
  assert.equal(p.damage,dmg);
  const {boxes,labels}=draw(m);
  assert.ok(labels.some(t=>t.includes('护盾')&&t.includes('盾5')));
  assert.ok(boxes.some(b=>b[3]===0x57edff&&Math.abs(b[4]-1.65/4)<1e-6));
  while(m.time<p.attackAt)advance(m,idle);
  assert.ok(hit(m,p,e.id,'bow').ok);
  assert.equal(e.eliteShield,0);
  assert.equal(e.hp,hp-10);
  assert.equal(p.damage,dmg+10);
  assert.ok(draw(m).labels.some(t=>t.includes('盾破')));
});

test('B4 drain heals 20% of post-barrier HP loss only, caps at five and never revives',()=>{
  const {m,s,e,p}=scene('drain');
  e.hp=10;
  p.barriers=[{hp:15,until:s.now+5000}];
  assert.equal(harm(m,p,10,true,e),0);
  assert.equal(e.hp,10);
  assert.equal(harm(m,p,11,true,e),6);
  assert.equal(e.hp,11.2);
  assert.equal(harm(m,p,40,true,e),40);
  assert.equal(e.hp,16.2);
  assert.equal(eliteDrain(m,{...e},20),0);
  e.hp=e.maxHp-1;
  assert.equal(eliteDrain(m,e,30),1);
  assert.equal(e.hp,e.maxHp);
  p.hp=1;e.hp=2;
  assert.equal(harm(m,p,99,true,e),1);
  assert.equal(e.hp,2.2);
  e.hp=0;
  assert.equal(eliteDrain(m,e,5),0);
  assert.equal(e.hp,0);
});

test('B4 split reserves two seats after all deaths and never spawns half a pair or crosses a gap',()=>{
  for (const [additional,gap,count] of [[0,false,0],[1,false,2],[2,true,0]]) {
    const {m,s,e}=scene('split',6,4);
    assert.equal(s.mobs.length,6);
    e.hp=0;
    if(gap) Object.assign(e,{x:-10,z:0});
    for (const other of s.mobs.filter(q=>q!==e).slice(0,additional))other.hp=0;
    advance(m,idle);
    const kids=s.mobs.filter(q=>q.splitChild);
    assert.equal(kids.length,count);
    assert.ok(s.mobs.length<=6);
    for (const q of kids) {
      assert.ok(walkable(s,q));
      assert.equal(q.maxHp,e.maxHp/4);
      assert.equal(q.hp,q.maxHp);
      assert.ok(!q.elite&&!q.eliteShield&&!q.guarded);
    }
  }
});

test('B4 a last enemy killed by a summoned tower splits before victory, children cannot split again',()=>{
  const {m,s,p,e}=scene('split');
  s.mobs=[e];
  e.hp=1;
  s.summons=[{kind:'tower',owner:p.id,x:e.x,y:.5,z:e.z,until:s.now+2000,nextAt:s.now}];
  advance(m,idle);
  assert.equal(s.phase,'fight');
  assert.equal(m.endless.completed,5);
  assert.equal(s.mobs.length,2);
  assert.ok(s.mobs.every(q=>q.splitChild&&!q.elite&&q.hp===e.maxHp/4));
  assert.notEqual(s.mobs[0].id,s.mobs[1].id);
  for (const q of s.mobs) q.hp=0;
  advance(m,idle);
  assert.equal(s.phase,'cleared');
  assert.equal(m.endless.completed,6);
});

test('B4 blast cancels an overlapping arrow volley, survives serialization, and applies one scaled hit at radius 3',()=>{
  const {m,s,e,p}=scene('blast',7,2);
  const other=m.players[1], archer=s.mobs.find(q=>q!==e);
  Object.assign(p,{x:3,z:0});Object.assign(other,{x:0,z:3.01});
  Object.assign(e,{x:0,z:0,hp:0});
  s.warnings=[{kind:'arrow',shooter:archer.id,x:3,z:0,radius:1.8,at:s.now+50}];
  s.volleyAt=s.now;
  advance(m,idle);
  assert.equal(s.warnings.length,1);
  const [w]=s.warnings;
  assert.equal(w.kind,'blast');
  assert.equal(w.at-s.now,1500);
  assert.equal(w.radius,3);
  assert.equal(p.hp,100);
  assert.equal(controls({m:visibleGame(m,p),yaw:0}).alert.includes('自爆'),true);
  assert.match(blastHint(visibleGame(m,other),0),/圈外安全/);
  assert.ok(draw(m).rings.some(q=>q.kind==='blast'&&q.radius===3));
  const loaded=JSON.parse(JSON.stringify(m));
  while (loaded.time<w.at-50) advance(loaded,idle);
  assert.equal(loaded.players[0].hp,100);
  assert.ok(blastPending(loaded));
  advance(loaded,idle);
  assert.equal(loaded.players[0].hp,79);
  assert.equal(loaded.players[1].hp,100);
  assert.ok(!blastPending(loaded));
  advance(loaded,idle);
  assert.equal(loaded.players[0].hp,79);
});

test('B4 last blast blocks clearing until it fires; same-tick party wipe wins over rewards',()=>{
  for (const escape of [true,false]) {
    const {m,s,e}=scene('blast',6,2);
    s.mobs=[e];
    for (const p of m.players) Object.assign(p,{x:0,z:0,hp:1,revives:0});
    Object.assign(e,{x:0,z:0,hp:0});
    advance(m,idle);
    assert.ok(blastPending(m));
    const at=s.warnings[0].at;
    while(m.time<at) {
      assert.equal(s.phase,'fight');
      assert.equal(m.endless.completed,5);
      const input=escape?new Map(m.players.map(p=>[p.id,readInput({forward:1,yaw:0})])):idle;
      advance(m,input);
    }
    assert.equal(s.phase,escape?'cleared':'failed');
    assert.equal(m.endless.completed,escape?6:5);
    assert.equal(m.endless.pickUntil,0);
    assert.ok(!blastPending(m));
    if(!escape)assert.equal(s.reason,'全队阵亡');
  }
});

test('B4 every walkable blast origin admits a real movement escape, including crouch release at edges and gaps',()=>{
  const {m,s,p}=scene('blast');
  const board=terrain(m);
  const w={kind:'blast',radius:3,at:s.now+1500,windup:1500};
  s.warnings=[w];
  for(let x=-14;x<=14;x++)for(let z=-14;z<=14;z++) {
    Object.assign(w,{x,z});
    if(!walkable(s,w))continue;
    const yaw=(x+z)*Math.PI/13;
    const me={...p,x,z,crouch:true,yaw};
    const view={...m,me};
    const route=blastRoute(view,yaw);
    assert.equal(route.state,'move','origin '+x+','+z);
    assert.ok(route.release);
    assert.match(blastHint(view,yaw),/松开蹲键/);
    const forward=-route.dx*Math.sin(yaw)-route.dz*Math.cos(yaw);
    const side=route.dx*Math.cos(yaw)-route.dz*Math.sin(yaw);
    for(let i=0;i<route.tick;i++)move(me,{forward,side,yaw,pitch:0},board,m);
    assert.ok(route.tick<=30&&walkable(s,me)&&!threatened(s,w,me));
  }
});

test('B4 first counter hint lasts five seconds, does not repeat, and the preceding preview matches the wave',()=>{
  const m=challenge();
  for (let f=6;f<=14;f++) {
    if (f===10)continue;
    const preview=elitePreview(m,f);
    const s=floor(m,f);
    const trait=traits[s.elite.kind];
    assert.ok(preview.includes(trait.name));
    assert.ok(preview.includes(trait.tip));
    while(s.phase==='prepare')advance(m,idle);
    const v=visibleGame(m,m.players[0]);
    assert.equal(eliteHint(v).includes(trait.hint),f<10);
    assert.equal(controls({m:v,yaw:0}).guide.includes(trait.hint),f<10);
    v.time+=5000;
    assert.equal(eliteHint(v),'');
  }
});

test('B4 complete a full rotation by real movement and combat inputs, no forced kills',()=>{
  const visited=new Set();
  for(let n=6;n<=9;n++) {
    const m=challenge(),s=floor(m,n);
    visited.add(s.elite.kind);
    while(s.phase==='prepare')advance(m,idle);
    const [p]=m.players;
    while(s.phase==='fight') {
      const q=targets(m).sort((a,b)=>distance(a,p)-distance(b,p))[0];
      const inputs=new Map();
      if (q&&p.hp>0) {
        const d=distance(p,q);
        inputs.set(p.id,readInput({yaw:Math.atan2(p.x-q.x,p.z-q.z),pitch:Math.atan2(-.65,d),
          forward:d>2.6?1:d<1.8?-1:0,attack:true,bow:d>8}));
      }
      advance(m,inputs);
      assert.ok(s.mobs.length<=6);
    }
    assert.equal(s.phase,'cleared','floor '+n+': '+s.reason);
    assert.equal(m.endless.completed,n);
  }
  assert.equal(visited.size,4);
});
