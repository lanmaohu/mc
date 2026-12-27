import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, advance, readInput, terrain } from '../scripts/server/arcadeGame.js';
import { escapeRoute, threatened, walkable, warningHint } from '../scripts/arcade/journeySafety.js';
import { cameraPose, insideCompanion, eyeVisible, readPerspective, savePerspective } from '../scripts/arcade/journeyCamera.js';
import { drawJourney } from '../scripts/arcade/journeyView.js';
import { eye, pick } from '../scripts/arcade/motion.js';

function scene(chapter=1,difficulty='normal'){
  const cleared=[1,2,3,4,5,6,7];
  const m=createGame({mode:'journey',chapter,difficulty},
    [{id:'p',role:'steve',progress:{cleared,hard:{cleared}}}]);
  const s=m.journey,p=m.players[0];
  s.phase='fight';s.startedAt=0;s.until=360000;
  s.boss.castAt=50;s.boss.attackAt=10000;
  return {m,s,p};
}

test('P3 a nearby party member clears the camera only on overlap, in both perspectives',()=>{
  const {s,p}=scene();
  const first=eye(p),third=cameraPose(s,p,0,0,true);
  assert.equal(insideCompanion(first,p),true);
  assert.equal(insideCompanion(third,p),false);
  assert.equal(insideCompanion(first,{...p,x:p.x+.8}),false);
  assert.equal(insideCompanion(first,{...p,y:p.y-1}),false);
  assert.equal(insideCompanion(third,{...third,y:third.y-1.5}),true);
});

test('All 14 first strikes leave an escape via normal server inputs, including vortex drag',()=>{
  for(const difficulty of ['normal','hard'])for(let stage=1;stage<=7;stage++){
    const {s,m,p}=scene(stage,difficulty);
    advance(m,new Map());
    const fixed=structuredClone(s.warnings),at=fixed[0].at;
    assert.ok(at-m.time>=1500);
    const route=escapeRoute(s,p);
    assert.ok(['move','hold'].includes(route.state));
    const health=p.hp;
    for(let i=0;m.time<at;i++){
      assert.deepEqual(s.warnings,fixed);
      const input=readInput({yaw:p.yaw,
        side:i<route.tick?route.dx*Math.cos(p.yaw)-route.dz*Math.sin(p.yaw):0,
        forward:i<route.tick?-route.dx*Math.sin(p.yaw)-route.dz*Math.cos(p.yaw):0});
      input.validUntil=at;
      advance(m,new Map([[p.id,input]]));
      assert.ok(walkable(s,p));
      assert.equal(p.heat,0);
    }
    assert.equal(p.hp,health,difficulty+' '+stage);
    assert.ok(!fixed.some(w=>threatened(s,w,p)));
  }
});

test('Direction uses local yaw, actual walk speed, elapsed time and overlap',()=>{
  const {s,p}=scene();
  Object.assign(p,{x:0,z:0,yaw:0});
  s.warnings=[{kind:'rock',x:1,z:0,radius:2,at:1500}];
  assert.match(warningHint(s,p,0),/^← 向左躲落石 · 1.5秒/);
  assert.match(warningHint(s,p,Math.PI),/^→ 向右/);
  assert.match(warningHint(s,p,Math.PI/2),/^↑ 向前/);
  assert.equal(escapeRoute(s,p,1300).state,'move');
  assert.equal(escapeRoute(s,{...p,crouch:true},1300).state,'blocked');
  assert.equal(escapeRoute(s,{...p,slowUntil:2000},1300).state,'blocked');
  assert.doesNotMatch(warningHint(s,p,0,1460),/[←→↑↓↖↗↙↘]/);
  s.warnings.push({kind:'poison',x:-2,z:0,radius:1.6,at:1500});
  const route=escapeRoute(s,p);
  assert.equal(route.state,'move');
  assert.ok(s.warnings.every(w=>!threatened(s,w,route)));
  assert.equal(escapeRoute(s,{...p,z:9}).state,'hold');
});

test('A fire escape cannot cross a gap, pillar, lava or a second active warning',()=>{
  const {s,p}=scene();
  Object.assign(p,{x:0,z:0,yaw:0});
  s.warnings=[{kind:'fire',at:1500}];
  s.platforms=[{x:-4,z:0,radius:1}];
  s.gaps=[{x:-2,z:0,bridged:false}];
  assert.equal(escapeRoute(s,p).state,'blocked');
  s.gaps[0].bridged=true;
  assert.equal(escapeRoute(s,p).state,'move');
  s.pillars=[{x:-2,z:0,radius:1}];
  assert.equal(escapeRoute(s,p).state,'blocked');
  s.pillars=[];
  s.lava=[{x:-2,z:0,width:1,depth:2}];
  assert.equal(escapeRoute(s,p).state,'blocked');
  s.lava=[];
  s.warnings.push({kind:'web',x:-2,z:0,radius:.7,at:1500});
  assert.equal(escapeRoute(s,p).state,'blocked');
});

test('Rescue takes precedence. Unsolvable attacks defer before locking; traps permit a full walk',()=>{
  const {s,p,m}=scene(5);
  const pads=s.platforms;
  s.platforms=[];
  advance(m,new Map());
  assert.equal(s.warnings.length,0);
  assert.equal(s.casts,0);
  s.platforms=pads;
  p.webUntil=2050;
  while(m.time<300)advance(m,new Map());
  assert.ok(s.warnings[0].at>=p.webUntil+1500);
  assert.match(warningHint(s,p,0),/破网/);
  p.webUntil=0;
  s.mobs=[{kind:'cage',player:p.id,hp:20,until:2200}];
  assert.match(warningHint(s,p,0),/骨牢/);
});

test('Camera preference is device-local, boom retracts near walls and eye targeting is unchanged',()=>{
  const prior=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  const storage=new Map();
  try{
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
      getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)
    }});
    assert.equal(readPerspective(),false);
    savePerspective(true);assert.equal(readPerspective(),true);
    savePerspective(false);assert.equal(readPerspective(),false);
  }finally{
    if(prior)Object.defineProperty(globalThis,'localStorage',prior);
    else delete globalThis.localStorage;
  }
  const {m,s,p}=scene(2);
  Object.assign(p,{x:0,z:0,yaw:0,pitch:0});
  const first=cameraPose(s,p,0,0,false);
  assert.deepEqual({x:first.x,y:first.y,z:first.z},eye(p));
  const targets=[{x:0,y:.5,z:-2}];
  const hit=()=>pick(p,targets,terrain(m),3);
  assert.equal(hit(),targets[0]);
  const q=cameraPose(s,p,0,0,true);
  assert.ok(q.boom>3&&q.y>first.y);
  assert.equal(hit(),targets[0]);
  p.z=10;
  assert.ok(cameraPose(s,p,0,0,true).boom<1);
  p.x=5;p.z=14;
  assert.ok(cameraPose(s,p,0,0,true).boom<.4);
  p.x=0;p.z=-10;
  targets[0].z=-14;
  cameraPose(s,p,0,0,true);
  assert.equal(pick(p,targets,terrain(m),6),undefined);
  assert.equal(eyeVisible(s,p,targets[0]),false);
  for(const third of [true,false]){
    cameraPose(s,p,0,0,third);
    assert.equal(eyeVisible(s,p,targets[0]),false);
  }
});

test('Only nearby figure geometry fades. Shadow, windup tell and ground rings remain opaque',()=>{
  const {m,s,p}=scene();
  Object.assign(s.boss,{x:p.x,z:p.z-2});
  advance(m,new Map());
  const faded=[],solid=[],rings=[];
  const view={box(...values){(this.fading?faded:solid).push(values);},
    circle(o){assert.ok(!this.fading);rings.push(o);},label(){}};
  drawJourney(view,{...m,me:p});
  assert.ok(faded.length>10);
  assert.ok(solid.some(o=>o[3]===0x221930));
  assert.ok(solid.some(o=>o[3]===0xffb845));
  assert.ok(s.warnings.every(w=>rings.includes(w)));
  s.boss.z=-8;faded.length=0;
  drawJourney(view,{...m,me:p});
  assert.equal(faded.length,0);
});

test('A corner cut off by a temple pillar gets a locked refuge, never a stalled wave',()=>{
  const {m,s,p}=scene(7);
  s.boss.move='fire';s.boss.phase=3;
  Object.assign(p,{x:0,z:14,yaw:0});
  const before=structuredClone(s.platforms);
  advance(m,new Map());
  const wave=s.warnings[0];
  assert.equal(wave.kind,'fire');
  assert.ok(wave.refuges?.length);
  assert.equal(threatened(s,wave,p),false);
  assert.equal(escapeRoute(s,p).state,'hold');
  const hp=p.hp;
  while(m.time<wave.at)advance(m,new Map());
  assert.equal(p.hp,hp);
  assert.deepEqual(s.platforms,before);
  assert.equal(s.casts,1);
});
