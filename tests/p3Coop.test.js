import assert from 'node:assert/strict';
import test from 'node:test';
import {roomQuests} from '../scripts/server/roomQuests.js';
import {escortHint} from '../scripts/questProgress.js';

const player = (name,z,questV3=true)=>({name,x:0,y:12,z,joined:true,isActive:true,
  questsSupported:true,questV3,socket:{messages:[]}});
function roomWithTrip() {
  let now=0;
  const a=player('A',22),b=player('B',62),c=player('C',50),d=player('D',20,false);
  const room={dayNight:{dayCount:2,timeOfDay:0},largeCastle:{site:{x:0,z:0,baseY:10}},
    profiles:new Map(),players:new Map([a,b,c,d].map(p=>[p.name,p])),
    quests:{records:[['A',{won:true}]]}};
  const runtime=roomQuests({room,activeOwner:p=>p.name,read:(x,y,z)=>y===10?3:0,
    saveRoom:()=>true,now:()=>now,sendJson:(s,m)=>s.messages.push(structuredClone(m))});
  const act=(p,action)=>runtime.handle(p,{action,round:runtime.game.round(),request:action,
    trip:runtime.game.escort.run?.id??''});
  act(a,'escortStart'); act(b,'escortJoin');
  const step=()=>{now+=100;runtime.tick();};
  return {room,a,b,c,d,runtime,act,step};
}
const states=p=>p.socket.messages.filter(m=>m.type==='quest_state');
const last=p=>states(p).at(-1).state;

test('P3 A1/A3 personal hints, independent thresholds, mixed clients and no private progress for spectators',()=>{
  const {a,b,c,d,act,runtime,step}=roomWithTrip();
  act(d,'escortJoin');
  for(let i=0;i<55;i++) {a.z=runtime.game.escort.run.at.z;step();}
  assert.ok(last(d).event?.joined);
  assert.deepEqual(last(d).event,last(d).escort);
  assert.equal(last(b).event,undefined);
  assert.equal(last(b).escort.wait,false);
  assert.match(escortHint(b,0,last(b).escort),/格/);
  assert.equal(last(b).progress.seconds,0);
  assert.equal(last(a).progress.seconds,5);
  assert.equal(last(c).progress,undefined);
  assert.equal(last(c).escort.joined,false);
  a.z=d.z=90;
  step();
  assert.equal(last(b).escort.wait,true);
  const point=last(b).escort.flag;
  Object.assign(b,point,{z:point.z+8});
  assert.doesNotMatch(escortHint(b,0,last(b).escort),/格/);
  const r=runtime.game.escort.run;
  r.path=[]; Object.assign(b,point);
  r.stats.get('A').kills=1;
  step();
  assert.equal(last(a).trip.outcome,'win');
  assert.match(last(a).trip.miss,/8 格/);
  assert.match(last(b).trip.miss,/不足/);
  assert.equal(last(c).trip,undefined);
  assert.equal(last(a).progress,undefined);
});

test('P3 A1 two players, 10 seconds, smaller UTF-8 quest traffic despite personal progress',()=>{
  const {a,b,c,d,room,runtime,step}=roomWithTrip();
  room.players.delete(c.name);room.players.delete(d.name);
  b.socket.messages=[];
  for(let i=0;i<100;i++) {
    a.x=runtime.game.escort.run.at.x; a.z=runtime.game.escort.run.at.z; step();
  }
  const frames=states(b);
  assert.equal(frames.length,100);
  const bytes=frames.reduce((n,m)=>n+Buffer.byteLength(JSON.stringify(m)),0);
  const original=frames.reduce((n,{state})=>{
    const {progress,...legacy}=state;
    return n+Buffer.byteLength(JSON.stringify({type:'quest_state',state:{...legacy,event:legacy.escort}}));
  },0);
  console.log('P3 100 frames, legacy bytes',original,'new bytes',bytes);
  assert.ok(bytes<original && bytes<70974);
  assert.ok(frames.every(f=>!f.state.escort.wait && /格/.test(escortHint(b,0,f.state.escort))));
});

test('P3 A3/A5 existing cup and flag are not duplicated and teammates never get personal data',()=>{
  const {runtime,step,a,b}=roomWithTrip();
  const w=runtime.game;
  w.edit('A',{death:{id:77,x:7531,y:9,z:2025},report:{id:'private-a'},escorted:true});
  const r=w.escort.run;
  r.stats.get('A').seconds=17;
  step();
  assert.equal(last(a).progress.seconds,17);
  assert.equal(last(b).progress.seconds,0);
  assert.equal(last(b).report,undefined);
  assert.equal(last(b).death,undefined);
  assert.doesNotMatch(JSON.stringify(b.socket.messages),/private-a|7531/);
  const before=last(a).unlocks;
  assert.deepEqual(before,{cup:true,flag:true,title:true});
  r.path=[];
  step();
  assert.equal(last(a).trip.credit,true);
  assert.deepEqual(last(a).unlocks,before);
  assert.equal(w.data.records.filter(([key])=>key==='A').length,1);
  for(const name of ['A','B']) assert.equal(w.command(name,{action:'join',round:w.round()}),'');
  const clock={dayCount:2,timeOfDay:.61};
  Object.assign(a,{x:0,y:12,z:12});
  w.tick(clock);
  for(const id of w.mobs.keys())w.hit('A',id,80);
  w.tick({dayCount:3,timeOfDay:0});
  assert.equal(w.snapshot('A').report.won,true);
  assert.deepEqual(w.snapshot('A').unlocks,before);
  assert.equal(w.data.records.filter(([key])=>key==='A').length,1);
  assert.match(w.snapshot('B').report.miss,/天亮/);
  assert.equal(w.snapshot('B').death,undefined);
});

test('P3 A1 follower crosses the 8 block boundary twice and the party stops for obstacles',()=>{
  const {a,b,runtime,step}=roomWithTrip();
  const run=runtime.game.escort.run;
  const hint=()=>escortHint(b,0,last(b).escort);
  step();assert.match(hint(),/格/);
  Object.assign(b,run.at,{z:run.at.z+8});
  assert.doesNotMatch(hint(),/格/);
  b.z+=.01;assert.match(hint(),/9 格/);
  a.z=b.z=100;
  step();assert.match(hint(),/靠近/);
  runtime.game.read=(_x,y,z)=>y===10||z===23?3:0;
  for(let i=0;i<55;i++)step();
  assert.equal(last(b).escort.warn,true);
  assert.match(hint(),/清障.*格/);
});
