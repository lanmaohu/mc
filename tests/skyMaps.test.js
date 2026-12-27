import { test } from 'node:test';
import assert from 'node:assert/strict';
import { action, advance, createGame, readInput, terrain } from '../scripts/server/arcadeGame.js';
import { MAPS, MAP_IDS, mapFor, matchMap, pickMap } from '../scripts/sky/maps.js';
import { ground, inZone, key, reserved, solid } from '../scripts/sky/board.js';
import { mapPreview } from '../scripts/sky/mapPreview.js';
import { bridgePlan, wrapPlan } from '../scripts/sky/construction.js';
import { eye } from '../scripts/arcade/motion.js';
import { chestPoint } from '../scripts/sky/tactics.js';

const teams=['red','blue'];
function match(mapId,variant='classic',size=1,practice,difficulty){
  const seats=practice?(practice==='duo'?2:1):2*size;
  return createGame({mode:'bed',mapId,size,variant,id:'map-'+mapId,seed:321,practice,difficulty},
    Array.from({length:seats},(_,i)=>({id:'p'+i,team:teams[+(i>=size)],role:'steve'})));
}

test('P1-1 | three equal roll intervals, fixed choices, legacy saves and immutable descriptors',()=>{
  const eps=Number.EPSILON;
  for(const [i,id] of MAP_IDS.entries()){
    assert.equal(pickMap('random',i/3),id);
    assert.equal(pickMap('random',(i+1)/3-eps),id);
    assert.equal(pickMap(id,.99),id);
    const m=match(id);
    assert.equal(m.mapVersion,1);
    assert.equal(matchMap(m).seed,321);
    assert.throws(()=>{mapFor(m).islands[0].x=99;},TypeError);
    assert.match(mapPreview(id),new RegExp(MAPS[id].name));
    assert.ok(mapPreview('random').includes(MAPS[id].name));
    m.blocks['-19,0,-1']='wood';
    const copy=JSON.parse(JSON.stringify(m));
    assert.deepEqual(matchMap(copy),matchMap(m));
    assert.deepEqual(copy.blocks,m.blocks);
    assert.notEqual(copy.blocks,m.blocks);
    assert.deepEqual(match(id).blocks,{});
  }
  for(const bad of [NaN,-.001,1,Infinity])assert.throws(()=>pickMap('random',bad),RangeError);
  assert.equal(mapFor({seed:0,mapChoice:'random'}),MAPS.palace);
  assert.equal(mapFor({mapId:'constructor'}),MAPS.palace);
  const [palace,rainbow,ring]=MAP_IDS.map(id=>terrain(match(id)));
  assert.deepEqual([palace,rainbow,ring].map(f=>f(13,0,4)),[null,'island',null]);
  assert.deepEqual([palace,rainbow,ring].map(f=>f(9,0,0)),[null,null,'island']);
  assert.deepEqual([palace,rainbow,ring].map(f=>f(4,0,4)),['island','island',null]);
  assert.equal(mapPreview('<script>').includes('<script>'),false);
});

// Independent searches on the actual voxel graph: count steps once, then
// charge only for missing ground. Beds and protected gaps cannot be crossed.
function prices(m,team,slot,steps){
  const {bases,mines,bounds}=mapFor(m),base=bases[team],from=base.spawns[slot];
  const id=(x,z)=>(x+bounds.x)*64+z+bounds.z;
  const cost=new Map([[id(from.x,from.z),0]]),queues=[[from]];
  for(let i=0;i<queues.length;i++)for(const p of queues[i]||[]){
    if(cost.get(id(p.x,p.z))!==i)continue;
    for(const [dx,dz] of [[0,1],[0,-1],[1,0],[-1,0]]){
      const x=p.x+dx,z=p.z+dz;
      if(Math.abs(x)>bounds.x||Math.abs(z)>bounds.z||solid(m,{x,y:1,z}))continue;
      const gap=!ground(x,z,m);
      if(gap&&reserved({x,y:0,z},m))continue;
      const value=i+Number(steps||gap);
      if((cost.get(id(x,z))??Infinity)<=value)continue;
      cost.set(id(x,z),value);
      (queues[value]??=[]).push({x,z});
    }
  }
  const all=[base.shop,base.chest,...mines.filter(s=>!s.team||s.team===team)];
  return all.map(a=>{const n=cost.get(id(a.x,a.z));assert.ok(Number.isFinite(n));return n;});
}

for(const mapId of MAP_IDS){
  test('P1-1 | '+mapId+' mirrored cost to shops, chests and every resource; protected exits and closing zone',t=>{
    const m=match(mapId,'classic',2),map=mapFor(m);
    assert.equal(m.mines.length,7);
    assert.equal(new Set(m.mines.map(s=>s.kind)).size,4);
    const surface=new Set();
    for(const {x,z,r,rx=r,rz=r} of map.islands){
      for(let a=x-rx;a<=x+rx;a++)for(let b=z-rz;b<=z+rz;b++){
        const k=a+','+b;
        assert.ok(!surface.has(k));surface.add(k);
      }
    }
    for(let x=-34;x<=34;x++)for(let z=-24;z<=24;z++){
      assert.equal(surface.has(x+','+z),!!ground(x,z,m));
      assert.equal(!!ground(x,z,m),!!ground(-x,z,m));
      assert.equal(reserved({x,y:1,z},m),reserved({x:-x,y:1,z},m));
    }
    for(const slot of [0,1])for(const bySteps of [true,false]){
      const red=prices(m,'red',slot,bySteps);
      assert.deepEqual(prices(m,'blue',slot,bySteps),red);
      t.diagnostic((bySteps?'steps':'blocks')+' '+slot+' '+red);
    }
    for(const team of teams){
      const base=map.bases[team],p=m.players.find(p=>p.team===team);
      assert.deepEqual(base.chest,chestPoint(team));
      Object.assign(p,{x:Math.sign(base.x)*25,z:-2});
      Object.assign(p.bag,{cloud:128,wood:128,stone:128});
      for(const [i,item] of ['cloud','wood','stone'].entries()){
        const plan=wrapPlan(m,p,item);
        assert.ok(plan.ok,plan.reason);
        assert.equal(plan.cells.length,[8,18,30][i]);
        assert.ok(action(m,p,{type:'wrap',item,token:plan.token,seq:p.seq+1}).ok);
      }
      for(let z=-4;z<=4;z++)for(const y of [1,2]){
        assert.equal(solid(m,{x:base.x,y,z}),null);
      }
      assert.ok(inZone(base.spawns[0],720000,m));
      assert.ok(!inZone(base.spawns[0],840000,m));
    }
    for(let k=-6;k<=6;k++)for(const [x,z] of [[0,k],[k,0]]){
      assert.ok(ground(x,z,m)&&inZone({x,z},840000,m));
    }
  });
}

// Cross the advertised routes in both directions with actual inputs and
// ordinary spending. Compare each bridge preview to all committed voxels.
function crossing(m,team,lane,expected){
  const p=m.players.find(p=>p.team===team),s=team==='red'?1:-1;
  const step=input=>advance(m,new Map([[p.id,readInput(input)]]));
  const walk=(x,z)=>{
    for(let i=0;i<300;i++){
      const d=Math.hypot(x-p.x,z-p.z);
      if(d<1e-5)return;
      step({yaw:Math.atan2(p.x-x,p.z-z),forward:Math.min(1,d/.275)});
      assert.ok(!p.respawnAt&&!p.out&&!m.result);
    }
    assert.fail('unreachable '+[x,z]+' from '+[p.x,p.z]);
  };
  walk(-29*s,4);walk(-25*s,4);
  for(let i=0;i<80;i++)step({});
  walk(-25*s,-4);
  assert.ok(action(m,p,{seq:p.seq+1,type:'buy',item:'cloud'}).ok);
  walk(-25*s,lane);walk(-20*s,lane);
  const yaw=-s*Math.PI/2;
  for(let x=-20;x<20;){
    while(x<20&&solid(m,{x:(x+1)*s,y:0,z:lane}))x++;
    walk(x*s,lane);
    if(x===20)break;
    do step({yaw});while(m.time-p.bridgeAt<750);
    const plan=bridgePlan(m,p,'cloud');
    assert.ok(plan.ok,plan.reason);
    const {item,n,origin,token}=plan;
    const res=action(m,p,{seq:p.seq+1,type:'bridge',item,n,origin,token});
    assert.ok(res.ok,res.message);
    for(const c of plan.cells)assert.equal(m.blocks[key(c)],item);
    x+=plan.cells.length;
    walk(x*s,lane);
  }
  assert.equal(Object.keys(m.blocks).length,expected);
  assert.equal(p.bag.cloud,32-expected);
  walk(21*s,lane);walk(21*s,-1);
  for(let i=0;i<=50;i++)step({yaw:Math.atan2(-2*s,-1),pitch:Math.atan2(1-eye(p).y,Math.sqrt(5)),dig:true});
  assert.equal(p.beds,1);
  walk(27*s,-1);
  const target=m.players.find(q=>q.team!==team);
  for(let i=0;i<6;i++)step({yaw,attack:true});
  assert.ok(target.hp<100||target.out,'enemy takes direct damage');
  walk(21*s,-1);walk(21*s,lane);walk(-21*s,lane);
  assert.equal(ground(p.x,p.z,m),team);
}

for(const [id,route,blocks] of [['palace',-2,26],['rainbow',-4,16],['ring',-1,18]]){
  for(const size of [1,2])for(const variant of ['classic','magic']){
    test('P1-1 | '+id+' '+variant+' '+size+'v'+size+' bridge, attack and return from either side',()=>{
      crossing(match(id,variant,size),'red',route,blocks);
      crossing(match(id,variant,size),'blue',id==='rainbow'?-route:route,blocks);
    });
  }
  for(const difficulty of ['easy','normal','hard'])for(const practice of ['solo','ally','duo']){
    test('P1-1 | '+[id,practice,difficulty].join(' ')+' computers can build, fight and reach the other base',t=>{
      const m=match(id,'classic',practice==='solo'?1:2,practice,difficulty);
      const inputs=new Map(),blue=m.players.filter(q=>q.team==='blue');
      let crossing,raid,firstBuild;
      while(m.time<140000&&!m.result){
        advance(m,inputs);
        if(blue.some(p=>p.bridgeAt))firstBuild??=m.time;
        if(blue.some(p=>p.x<0))crossing??=m.time;
        if(blue.some(p=>p.x<=-20))raid??=m.time;
      }
      assert.ok(firstBuild&&raid&&m.hostile);
      if(difficulty==='easy')assert.ok(crossing>=60000&&raid<90000);
      assert.ok(m.result?.winner);
      t.diagnostic('first bridge '+firstBuild+', crossing '+crossing+', base '+raid+', result '+m.time);
    });
  }
}

for(const mapId of MAP_IDS){
  test('P1-1 | '+mapId+' severed crossing after restore, one-block repair and zero-block detour',()=>{
    for(const repair of [true,false]){
      const m=match(mapId,'classic',1,'solo','easy');
      m.time=80000;m.duelAt=60000;
      m.teams.red.bed=m.teams.blue.bed=false;
      Object.assign(m.players[0],{x:29,z:-1,veilUntil:300000});
      Object.assign(m.players[1],{x:-29,z:-1});
      m.players[1].bag.cloud=Number(repair);
      const [primary,alternate]=mapFor(m).lanes;
      const lanes=repair?[primary]:[primary,alternate];
      for(const z of lanes)for(let x=-19;x<=19;x++)if(!ground(x,z,m))m.blocks[key({x,y:0,z})]='cloud';
      const cut=key({x:-17,y:0,z:primary});
      delete m.blocks[cut];
      const restored=JSON.parse(JSON.stringify(m)),bot=restored.players[1];
      while(bot.x<20&&restored.time<125000&&!restored.result)advance(restored,new Map());
      assert.ok(bot.x>=20);
      assert.equal(bot.deaths,0);
      assert.equal(bot.bag.cloud,0);
      assert.equal(restored.blocks[cut],repair?'cloud':undefined);
    }
  });
}

test('P1-1 | ring has four safe spokes, an open outer circuit and two side approaches',()=>{
  const m=match('ring');
  for(const sign of [-1,1]){
    for(let i=-10;i<=10;i++){
      assert.equal(ground(9*sign,i,m),'ring');
      assert.equal(ground(i,9*sign,m),'ring');
    }
    for(let i=3;i<=7;i++){
      assert.equal(ground(0,i*sign,m),'spoke');
      assert.equal(ground(i*sign,0,m),'spoke');
      assert.equal(ground(i*sign,5,m),null);
    }
    for(let i=11;i<=13;i++){
      assert.equal(ground(0,i*sign,m),'spur');
      assert.ok(reserved({x:0,y:1,z:i*sign},m));
    }
  }
});
