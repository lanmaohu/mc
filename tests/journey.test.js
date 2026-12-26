import test from 'node:test';
import assert from 'node:assert/strict';
import {QuestWorld} from '../scripts/questWorld.js';
import {bedEdits} from '../scripts/bedState.js';

const site = {x:0,z:0,baseY:10};
const day = {timeOfDay:0,dayCount:1};
function fixture(data={records:[['A',{won:true}],['B',{won:true}]]}) {
  let now=0, disk=data, fail=false;
  const terrain = new Map();
  const read = (x,y,z)=>terrain.get([x,y,z].join()) ?? (y===10 ? 3:0);
  const game = new QuestWorld({clock:day,data,read,now:()=>now,persist(next){
    if(fail) return false;
    disk=structuredClone(next);
    return true;
  }});
  const actors = new Map([...'ABCDE'].map(k=>[k,{name:k,x:0,y:12,z:22,alive:true}]));
  const a = actors.get('A'),b=actors.get('B');
  const context = {};
  const refresh = ()=>game.updateContext(site,actors,context);
  refresh();
  function advance(ms,clock=day,skip=''){
    now+=ms;refresh();game.tick(clock,skip);
  }
  function act(action,key='A',args={}) {
    return game.command(key,{action,round:game.round(),trip:game.escort.run?.id??'',...args});
  }
  return {game,act,a,b,actors,terrain,context,refresh,advance,save:()=>disk,fail:value=>{fail=value;}};
}

test('B1 personal claims require current bed, two intact halves and matching owner',()=>{
  const {game,context,terrain,refresh}=fixture();
  const bed={id:'home',x:20,y:11,z:60,direction:1,owner:'A'};
  context.beds={beds:[bed],claims:[{owner:'A',bed:'home'}]};
  assert.equal(game.snapshot('A').bed,null);
  for(const e of bedEdits(bed,true))terrain.set([e.x,e.y,e.z].join(),e.blockId);
  refresh();
  assert.equal(game.snapshot('A').bed.id,'home');
  assert.equal(game.snapshot('B').bed,null);
  terrain.delete('20,11,61');
  assert.equal(game.snapshot('A').bed,null);
  game.died('A',bed);
  assert.equal(game.snapshot('A').death.z,60);
  assert.equal(game.snapshot('B').death,undefined);
  game.died('A',{x:1,y:3,z:4});
  assert.equal(game.snapshot('A').death.z,4);
});

test('B3 siege unlock survives JSON load, four participants, two waves, no last-second credit',()=>{
  const {game,actors,act,advance,save}=fixture({});
  act('join');
  const night={timeOfDay:0.6,dayCount:1};
  actors.get('A').z=12;
  for(let i=0;i<52;i++)advance(100,night);
  advance(100,{...day,dayCount:2});
  const env=fixture(JSON.parse(JSON.stringify(save())));
  const w=env.game;
  assert.equal(w.snapshot('A').unlocks.cup,true);
  assert.ok(env.act('escortStart','B'));
  assert.equal(env.act('join'),'');
  assert.equal(env.act('escortStart'),'');
  assert.ok(env.act('escortStart','A'));
  assert.equal(env.act('escortJoin','B'),'');
  assert.equal(env.act('escortJoin','C'),'');
  assert.equal(env.act('escortJoin','D'),'');
  assert.match(env.act('escortJoin','E'),/已满/);
  env.actors.get('C').z=100;
  const r=w.escort.run;
  let waves=[];
  for(let i=0;i<600 && w.escort.run;i++) {
    for(const p of [env.a,env.b])Object.assign(p,r.at);
    if(r.progress>=0.96)Object.assign(env.actors.get('C'),r.at);
    env.advance(100);
    if(w.mobs.size) {
      waves.push([r.state.wave,w.mobs.size]);
      for(const id of [...w.mobs.keys()]) {
        assert.ok(w.hit('A',id,40));assert.ok(!w.hit('A',id,40));
      }
    }
  }
  assert.deepEqual(waves,[[1,2],[2,2]]);
  assert.equal(w.snapshot('A').trip.outcome,'win');
  assert.equal(w.snapshot('A').joined,true);
  assert.deepEqual(w.snapshot('A').unlocks,{cup:true,flag:true,title:true});
  assert.deepEqual(w.snapshot('B').unlocks,{cup:false,flag:true,title:false});
  for(const key of ['C','D'])assert.equal(w.snapshot(key).unlocks.flag,false);
  assert.ok(!w.mobs.size && !w.escort.run);
  assert.ok(env.act('escortStart'));
  env.advance(15000);
  Object.assign(env.a,{x:0,y:11.5,z:22});
  assert.equal(env.act('escortStart'),'');
  assert.equal(env.act('escortExit'),'');
  assert.equal(w.snapshot('A').trip.outcome,'abort');
  assert.equal(w.snapshot('A').unlocks.title,true);
});

test('B3 detour, warning, cleared route, blocked abort and invalid start',()=>{
  const {game,terrain,advance,act}=fixture();
  terrain.set('0,12,23',3);
  terrain.set('1,12,23',3);
  terrain.set('-1,12,23',3);
  for(let x=-12;x<=12;x++)terrain.set([x,12,23].join(),3);
  assert.match(act('escortStart'),/安全路线/);
  terrain.clear();assert.equal(act('escortStart'),'');
  terrain.set('0,12,23',3);
  advance(100);
  assert.ok(game.escort.run.path.some(p=>p.x!==0));
  terrain.clear();
  const block=()=>{ for(let x=-12;x<=12;x++) for(let z=23;z<=34;z++)terrain.set([x,12,z].join(),3); };
  block();for(let i=0;i<70;i++)advance(100);
  assert.equal(game.snapshot('A').escort.warn,true);
  terrain.clear();advance(500);assert.equal(game.snapshot('A').escort.warn,false);
  block();for(let i=0;i<140 && game.escort.run;i++)advance(100);
  assert.equal(game.snapshot('A').trip.outcome,'abort');
  assert.equal(game.mobs.size,0);
});

test('B3 time, online grace, skip, night and unattended fish never leave task enemies',()=>{
  for(const reason of ['time','disconnect','skip','night','hearts']){
    const {game,actors,act,advance,a}=fixture();
    assert.equal(act('escortStart'),'');
    if(reason==='time'){a.z=100;advance(59000);assert.equal(game.snapshot('A').escort.seconds,1);advance(1000);}
    if(reason==='disconnect'){
      actors.clear();advance(14999);assert.ok(game.escort.run);
      actors.set('A',a);advance(1);actors.clear();advance(15000);
    }
    if(reason==='skip')advance(1,day,'manual');
    if(reason==='night')advance(1,{...day,timeOfDay:0.6});
    if(reason==='hearts'){
      for(let i=0;i<600 && game.escort.run;i++){Object.assign(a,game.escort.run.at);advance(100);}
    }
    assert.equal(game.snapshot('A').trip.outcome,['hearts','time'].includes(reason)?'loss':'abort');
    assert.equal(game.mobs.size,0);
    assert.equal(game.escort.run,null);
    assert.equal(game.snapshot('A').unlocks.flag,false);
  }
});

test('B4 first placement wins, failure is retryable, supports and building edits retract without losing unlocks',()=>{
  const {game,act,advance,terrain,a,b,fail,save}=fixture({records:[['A',{won:true,escorted:true}],['B',{won:true}]]});
  Object.assign(a,{x:45,z:62});Object.assign(b,{x:45,z:62});
  const point={x:45,y:11,z:64},cup={item:'cup',point};
  Object.assign(a,{x:32,z:-218});
  assert.match(act('place','A',{item:'cup',point:{x:32,y:11,z:-216}}),/保护区/);
  Object.assign(a,{x:45,z:62});
  assert.equal(act('wear'),'');
  assert.ok(act('wear','B'));
  assert.ok(act('place','B',{item:'flag',point}));
  fail(true);assert.equal(act('place','A',cup),'save_failed');
  assert.equal(game.snapshot('A').exhibits.length,0);
  fail(false);
  assert.equal(act('place','A',cup),'');
  assert.ok(act('place','A',cup));
  assert.ok(act('place','B',cup));
  assert.ok(act('recall','B',cup));
  assert.equal(game.snapshot('B').exhibits.length,1);
  assert.deepEqual(game.snapshot('B').display,{});
  terrain.set('45,10,64',0);advance(500);
  assert.equal(game.snapshot('A').exhibits.length,0);
  assert.ok(act('place','A',cup));
  terrain.clear();assert.equal(act('place','A',cup),'');
  terrain.set('45,11,64',2);advance(500);
  assert.equal(game.snapshot('A').exhibits.length,0);
  terrain.clear();assert.equal(act('place','A',cup),'');
  a.z=0;assert.equal(act('recall','A',cup),'');
  assert.ok(act('recall','A',cup));
  assert.ok(act('place','A',cup));
  assert.equal(fixture(save()).game.snapshot('A').title,true);
  assert.equal(act('removeTitle'),'');
  assert.equal(game.snapshot('A').title,false);
  assert.equal(game.snapshot('A').unlocks.cup,true);
});

test('B3 exactly 75 seconds, near boundary and no durable unlock until a failed result is saved',()=>{
  const {game,act,advance,a,fail,save}=fixture();
  advance(1,{...day,timeOfDay:.230});
  assert.match(act('escortStart'),/清晨/);
  advance(1,{...day,timeOfDay:.225});
  assert.equal(act('escortStart'),'');
  const r=game.escort.run;
  Object.assign(a,r.at);a.x+=8.01;advance(100);
  assert.equal(r.at.z,22);
  Object.assign(a,r.at);a.x+=8;advance(100);
  assert.ok(r.at.z>22);
  fail(true);
  for(let i=0;i<500 && game.escort.run;i++) {
    Object.assign(a,r.at);advance(100);
    for(const id of game.mobs.keys())game.hit('A',id,40);
  }
  assert.ok(game.snapshot('A').failed);
  assert.equal(game.snapshot('A').unlocks.flag,false);
  assert.equal(game.snapshot('A').won,true);
  assert.equal(act('retry'),'save_failed');
  fail(false);assert.equal(act('retry'),'');
  assert.equal(act('retry'),'');
  assert.equal(fixture(save()).game.snapshot('A').unlocks.title,true);
  assert.equal(save().records.filter(([k])=>k==='A').length,1);
});

test('B3 a nearby corpse cannot move the fish, night abort clears live mobs and retry rechecks the daylight',()=>{
  const {game,a,act,advance}=fixture();
  assert.equal(act('escortStart'),'');
  for(let i=0;i<180 && !game.mobs.size;i++){
    Object.assign(a,game.escort.run.at);
    advance(100);
  }
  assert.equal(game.mobs.size,2);
  const at={...game.escort.run.at};
  Object.assign(a,at,{alive:false});
  for(let i=0;i<5;i++) advance(100);
  assert.deepEqual(game.escort.run.at,at);
  assert.equal(game.snapshot('A').escort.wait,true);
  advance(100,{timeOfDay:.6,dayCount:1});
  assert.equal(game.snapshot('A').trip.outcome,'abort');
  assert.match(game.snapshot('A').trip.reason,/夜间/);
  assert.equal(game.snapshot('A').cooldown,15);
  assert.equal(game.mobs.size,0);
  assert.equal(game.snapshot('A').event,null);
  Object.assign(a,{x:0,y:12,z:22,alive:true});
  advance(15000,{timeOfDay:.23,dayCount:2});
  assert.equal(game.snapshot('A').cooldown,0);
  assert.equal(act('escortStart'),'等下一个清晨');
  advance(100,{timeOfDay:0,dayCount:3});
  assert.equal(act('escortStart'),'');
});
