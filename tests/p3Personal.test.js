import assert from 'node:assert/strict';
import test from 'node:test';
import { roomQuests } from '../scripts/server/roomQuests.js';
import { readQuestSave } from '../scripts/questWorld.js';
import { followTarget, selectTarget } from '../scripts/returnTarget.js';
import { compareRide } from '../scripts/snow/personalBests.js';
import { advanceRide, startRide } from '../scripts/snow/rides.js';
import { GATES, RAMPS } from '../scripts/snow/layout.js';

const member = name=>({name,joined:true,questsSupported:true,questV3:true,socket:[],
  saveSession:{savedSequence:0},x:32,z:32,y:13,isActive:true});
function fixture(quests) {
  let clock = 100, request = 0;
  const a = member('A'), b = member('B');
  const room = {dayNight:{timeOfDay:0,dayCount:0},players:new Map([['A',a],['B',b]]),
    profiles:new Map([['A',{armor:'iron',bowTier:3,inventory:{tree:2},hotbar:['tree']}]]),quests,writes:0};
  const runtime = roomQuests({room,activeOwner:p=>room.players.get(p.name)===p?p.name:null,
    ownsProfileWrite:(p,k,m)=>m.saveSession===k,now:()=>clock,read:()=>0,
    saveRoom:()=>room.fail?null:++room.writes,sendJson:(socket,msg)=>socket.push(structuredClone(msg))});
  const data = p=>runtime.game.record(p.name).personal;
  function send(p,op,extra={}) {
    const msg = {request:String(++request),action:'personal',op,version:data(p)?.version??0,...extra};
    const count = p.socket.length;
    runtime.handle(p,msg);
    return count===p.socket.length ? undefined : p.socket.at(-1);
  }
  return {room,runtime,a,b,data,send,step:ms=>clock+=ms};
}

test('world and owner isolation, retry, session replacement and old saves cannot replace personal data',()=>{
  const {room,runtime,a,b,data,send} = fixture({records:[['A',{title:true}]]});
  assert.equal(data(a),undefined);
  Object.assign(a,{x:137.5,y:24,z:-351});
  const add = {name:'无人公开的私家营地',position:{x:0,y:0,z:0},request:'first',version:0};
  assert.equal(send(a,'add',add).error,'');
  assert.equal(send(a,'add',add).error,'');
  assert.equal(room.writes,1);
  assert.equal(send(a,'add',{...add,request:'other'}).error,'stale');
  assert.equal(data(a).places[0].x,137.5);
  assert.equal(send(a,'save',{slots:['harmPotion','tree',null],slot:'build'}).error,'');
  assert.equal(data(b),undefined);
  assert.doesNotMatch(JSON.stringify(b.socket),/无人公开|137.5|-351|harmPotion/);
  assert.equal(fixture().data(a),undefined);
  const next = member('A');
  room.players.set('A',next);
  assert.equal(send(a,'delete',{id:data(a).places[0].id}),undefined);
  assert.equal(send(next,'rename',{id:data(next).places[0].id,name:'岩洞'}).error,'');
  const restored = fixture(JSON.parse(JSON.stringify(room.quests)));
  assert.deepEqual(restored.data(next),data(a));
  assert.equal(runtime.game.record('A').title,true);
  const damaged = readQuestSave({records:[['A',{personal:{layouts:{build:['stone','stone','bad']},places:'legacy'}}]]});
  assert.deepEqual(damaged.records[0][1].personal.layouts.build,['stone',null,null,null,null,null,null,null]);
  assert.deepEqual(damaged.records[0][1].personal.places,[]);
});

test('only a fresh apply can change exactly slots 1–8; failed saves roll back profile and sequence',()=>{
  const {room,a,send,data} = fixture();
  const slots = ['poisonPotion',null,'tree','sand','torch',null,'stone','door'];
  send(a,'save',{slots,slot:'combat'});
  const old = room.profiles.get('A');
  const apply = {slot:'combat',saveSession:'A',saveSequence:4};
  assert.equal(send(a,'apply',{...apply,saveSession:'B'}).error,'stale');
  room.fail = true;
  assert.equal(send(a,'apply',apply).error,'save_failed');
  assert.equal(send(a,'save',{slot:'combat',slots:[],overwrite:true}).error,'save_failed');
  assert.equal(room.profiles.get('A'),old);
  assert.deepEqual(data(a).layouts.combat,slots);
  assert.equal(a.saveSession.savedSequence,0);
  room.fail = false;
  assert.equal(send(a,'apply',apply).error,'');
  assert.equal(send(a,'apply',apply).error,'stale');
  assert.deepEqual(room.profiles.get('A'),{...old,hotbar:slots});
  assert.equal(send(a,'save',{slot:'combat',slots:[],overwrite:true}).error,'');
  assert.deepEqual(data(a).layouts.combat,Array(8).fill(null));
});

test('same name at a deleted point cannot revive a target; horizontal and height limits are independent',()=>{
  const {a,data,send} = fixture();
  send(a,'add',{name:'井口'});
  const place = data(a).places[0];
  const nav = selectTarget('place',{place});
  for (const [dx,dy,arrived] of [[3,2,true],[3,-2,true],[3.01,0,false],[0,-2.01,false],[0,8,false]]) {
    assert.equal(followTarget(nav,{place},{x:32+dx,y:13+dy,z:32},0).arrived,arrived);
  }
  send(a,'delete',{id:place.id});
  send(a,'add',{name:place.name});
  assert.equal(followTarget(nav,{place:data(a).places[0]},a,0),null);
});

test('ski starts stay fixed across lanes and the timer freezes at the line',()=>{
  const r = startRide('bunny');
  for(const feature of [GATES[0],RAMPS[0]]) {
    Object.assign(r,{x:feature.x,z:feature.z-.01,speed:12,air:0});
    advanceRide(r,{},.03);
  }
  assert.equal(r.id,'bunny');
  assert.deepEqual([r.gates,r.jumps],[1,1]);
  for(let i=0;r.progress<1 && i<1000;i++) advanceRide(r,{push:1},.02);
  assert.equal(r.progress,1);
  assert.equal(r.finished,false);
  const time = r.time;
  advanceRide(r,{},3);
  assert.equal(r.finished,true);
  assert.equal(r.time,time);
  const prev = compareRide({},r.id,{...r,time:11.28,speed:62});
  const faster = compareRide(prev.bests,r.id,{...r,time:10.56,speed:60});
  assert.equal(faster.delta.cs,72);
  assert.equal(faster.bests.bunny.speed,62);
});

test('solo start, crossing, failed save retry, duplicate delivery, abandoned run and invalid sessions',()=>{
  const {a,b,room,data,send,step} = fixture();
  const start = {group:'jump',id:'run1'};
  const finish = {...start,result:{finished:true,speed:60,time:11.28,gates:2,jumps:1}};
  assert.equal(send(a,'finish',finish).error,'stale');
  Object.assign(a,{snowRide:'ski',x:2,z:-280});
  assert.equal(send(a,'start',{...start,group:'duo'}).error,'stale');
  assert.equal(send(a,'start',{...start,group:'slalom'}).error,'stale');
  assert.equal(send(a,'start',start).error,'');
  assert.equal(send(a,'finish',finish).error,'stale');
  assert.equal(send(a,'start',{...start,id:'run2'}).error,'');
  a.z = -164;
  step(12000);
  assert.equal(send(a,'finish',finish).error,'stale');
  assert.equal(data(a),undefined);
  room.fail = true;
  const payload = {...finish,id:'run2'};
  assert.equal(send(a,'finish',payload).error,'save_failed');
  assert.equal(data(a),undefined);
  room.fail = false;
  assert.equal(send(a,'finish',{...payload,result:{...finish.result,time:5}}).value.first,true);
  assert.equal(data(a).bests.jump.cs,1128);
  assert.equal(send(a,'finish',payload).value.first,true);
  assert.equal(room.writes,1);
  assert.doesNotMatch(JSON.stringify(b.socket),/1128|bests/);
});

test('two riders compare a single authoritative finish with separate histories, no shared records',()=>{
  const {a,b,room,runtime,data,send} = fixture();
  const run = {bestSpeed:17,time:11.28,count:3};
  assert.equal(runtime.tandem(a,'t1',run).value.first,true);
  const second = {...run,time:10.56,count:2};
  assert.equal(runtime.tandem(a,'t2',second).value.delta.cs,72);
  room.fail = true;
  assert.equal(runtime.tandem(b,'t2',second).error,'save_failed');
  room.fail = false;
  assert.equal(send(b,'finish',{group:'duo',id:'t2',result:{time:1,pads:3}}).value.first,true);
  assert.equal(data(a).bests.duo.pads,3);
  assert.equal(data(b).bests.duo.pads,2);
  assert.equal(data(b).bests.duo.cs,1056);
  assert.equal(room.writes,3);
  assert.equal(send(b,'finish',{group:'duo',id:'t3'}).error,'stale');
});
