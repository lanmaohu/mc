import assert from 'node:assert/strict';
import test from 'node:test';
import {roomQuests} from '../scripts/server/roomQuests.js';
import {RecordsView} from '../scripts/snow/recordsView.js';
import {decodePersonal} from '../scripts/personalSync.js';
import {DEFAULT_HOTBAR} from '../scripts/inventoryModel.js';
import {rallyRequest} from '../scripts/server/roomRally.js';

const actor=(name,z)=>({name,id:name,x:0,y:12.25,z,joined:true,isActive:true,questsSupported:true,questV3:true,questP4:true,socket:[],saveSession:{}});
const personal={version:27,layouts:{build:DEFAULT_HOTBAR,combat:['torch','tnt','carpet','stone','dirt','ladder','bed','tree'],explore:['torch','bed','ladder','door','carpet','stone','sign','dirt']},
  places:['我的家','城堡南门','钻石矿洞','竞技场','滑雪场'].map((name,i)=>({id:'p'+(i+1),x:100+i,y:14,z:21+i,name})),
  bests:Object.fromEntries(['bunny','slalom','jump','solo','duo'].map(group=>[group,{cs:2586,speed:50,gates:0,jumps:0,pads:0}]))};

function setup(delta=true) {
  let time=0,seq=0;
  const a=actor('A',22),b=actor('B',62);
  a.questP4=delta;
  b.questP4=false;
  const room={dayNight:{dayCount:2,timeOfDay:0},largeCastle:{site:{x:0,z:0,baseY:10}},profiles:new Map(),
    players:new Map([a,b].map(p=>[p.name,p])),quests:{records:[['A',{won:true,personal}]]},writes:0};
  const read=(x,y,z)=>room.barrier?.(x,y,z) ?? (y===10?3:0);
  const runtime=roomQuests({room,activeOwner:p=>p.name,read,saveRoom:()=>room.fail?null:++room.writes,
    now:()=>time,sendJson:(s,m)=>s.push(structuredClone(m))});
  const act=(p,action,data={})=>{
    runtime.handle(p,{action,round:runtime.game.round(),request:'r'+(++seq),trip:runtime.game.escort.run?.id??'',...data});
    return p.socket.at(-1);
  };
  const trip=()=>{act(a,'escortStart'); act(b,'escortJoin');};
  const step=(ms=100)=>{time+=ms;runtime.tick();};
  return {a,b,act,room,trip,step,runtime};
}

test('A1 lost start receipt, failed finish write, concurrent retry and lost success receipt resolve exactly once',async t=>{
  const nodes={};
  const old=globalThis.document;
  t.after(()=>{globalThis.document=old});
  globalThis.document={getElementById:k=>nodes[k]??={}};
  const {a,act,room,step}=setup();
  Object.assign(a,{snowRide:'ski',x:2,z:-280});
  let finishes=0,registered=true;
  const client={panel:{pageKey:'original'},generation:0,send:async(op,data)=>{
    if (op==='start') {
      if (registered) assert.equal(act(a,'personal',{op,...data}).error,'');
      return {error:'save_failed'};
    }
    const response=act(a,'personal',{op,...data});
    finishes++;
    return finishes===2 ? {error:'save_failed'}:response;
  }};
  const park={ride:{mode:'ski',id:'jump',progress:1,time:11.28,bestSpeed:14,gates:1,jumps:1}};
  const view=new RecordsView(park,{quests:{personal:client}});
  const settle=()=>new Promise(r=>setImmediate(r));
  const retry=()=>nodes['snow-retry'].onclick();
  view.start(park.ride);
  a.z=-164;
  step(12000);
  room.fail=true;
  view.cross(park.ride);
  await settle();
  assert.equal(finishes,1);
  assert.equal(nodes['snow-retry'].hidden,false);
  room.fail=false;
  await Promise.all([retry(),retry()]);
  assert.equal(finishes,2);
  assert.equal(room.writes,1);
  await retry();
  assert.equal(room.writes,1);
  assert.match(nodes['snow-record'].textContent,/11.28/);
  assert.equal(nodes['snow-retry'].hidden,true);
  registered=false;
  a.personalRide=null;
  park.ride={...park.ride,recorded:false};
  view.start(park.ride);
  view.cross(park.ride);
  await settle();
  assert.match(nodes['snow-record'].textContent,/未登记/);
  assert.equal(nodes['snow-retry'].hidden,true);
  client.generation++;
  await retry();
  assert.equal(finishes,4);
  assert.equal(room.writes,1);
});

test('A2 100 complete escort frames at 10 Hz, UTF-8 incl initial full state and all personal updates',()=>{
  function sample(delta) {
    const {a,b,trip,runtime,step}=setup(delta);
    trip();
    a.socket.length=0;
    a.personalVersion=undefined;
    for(let i=0;i<100;i++) {
      const {x,z}=runtime.game.escort.run.at;Object.assign(a,{x,z});step();
    }
    assert.equal(a.socket.length,100);
    assert.doesNotMatch(JSON.stringify(b.socket),/我的家|钻石矿洞/);
    let snapshot;
    const states=a.socket.map(m=>{
      snapshot=decodePersonal(m.state,snapshot);
      assert.equal(snapshot.personal.places.length,5);
      return snapshot;
    });
    return {states,bytes:a.socket.reduce((n,m)=>n+Buffer.byteLength(JSON.stringify(m)),0)};
  }
  const base=sample(false),current=sample(true);
  assert.deepEqual(current.states,base.states);
  console.log('A2 bytes',base.bytes,current.bytes);
  assert.ok(current.bytes<=base.bytes/2);
});

test('A2 changed profile before ack, omitted unchanged data, sync request and identity replacement',()=>{
  const {a,b,act,step,runtime}=setup();
  step();
  assert.equal(a.socket.at(-1).state.personal.version,27);
  act(a,'personal',{op:'delete',id:'p1',version:27});
  assert.equal(a.socket.at(-2).state.personal.places.length,4);
  assert.equal(a.socket.at(-1).type,'quest_ack');
  act(a,'personal',{op:'delete',id:'bogus',version:27});
  assert.equal(Object.hasOwn(a.socket.at(-2).state,'personal'),false);
  act(a,'refreshPersonal');
  assert.equal(a.socket.at(-1).state.personal.version,28);
  const before=a.socket.length;
  step(500);step(500);
  assert.equal(a.socket.length,before);
  a.name='C';
  step(500);
  assert.equal(a.socket.at(-1).state.personal,null);
  assert.equal(a.socket.at(-1).owner,'C');
  assert.equal(runtime.game.record('A').personal.version,28);
  assert.equal(b.socket[0].state.pv,undefined);
});

test('A3 obstruction shared with participants only, exit, repair and second 12s blockage',()=>{
  const {a,b,act,room,step,trip,runtime}=setup();
  const observer=actor('C',30);
  room.players.set('C',observer);
  trip();
  const next=runtime.game.escort.run.path[0];
  const last=p=>p.socket.filter(m=>m.type==='quest_state').at(-1)?.state.escort;
  room.barrier=(_x,y,z)=>z===next.z && y>=11 && y<15 ? 3 : undefined;
  step(4900);
  assert.equal(last(a).obstruction,undefined);
  step(100);
  assert.equal(last(a).obstruction.kind,'dig');
  assert.equal(last(a).obstruction.seconds,7);
  assert.deepEqual(last(a).obstruction,last(b).obstruction);
  assert.equal(last(observer).obstruction,undefined);
  act(b,'escortExit');
  assert.equal(last(b).obstruction,undefined);
  room.barrier=null;
  step(310);
  assert.equal(last(a).obstruction,undefined);
  room.barrier=(_x,_y,z)=>z===next.z?0:undefined;
  step(5100);
  assert.equal(last(a).obstruction.kind,'fill');
  step(6800);
  assert.equal(last(a).obstruction.seconds,1);
  step(101);
  assert.equal(runtime.game.escort.run,null);
});

test('A4 safe, unknown, solid ceiling, empty, hidden, double warning and new fuse at confirmation',()=>{
  const {a,b,room}=setup();
  const ctx={room,activeOwner:p=>p.name,read:(x,y,z)=>y===10?3:0};
  const send=(confirm=false,at=100)=>rallyRequest(ctx,a,{request:'one',target:'B',confirm},at);
  const safe=send();
  assert.equal(safe.position.y,12.25);
  for(const value of [0,null,3]) {
    ctx.read=()=>value;
    assert.deepEqual(send(),{error:'unsafe'});
  }
  ctx.read=(_x,y)=>y===10?3:0;
  room.arena={site:{x:-10,y:10,z:50},round:8};
  room.tnt={fuses:[{x:0,y:11,z:62,id:'old'}]};
  assert.deepEqual(send(),{warn:true,arena:true,tnt:true});
  room.tnt.fuses.push({x:0,y:11,z:62,id:'new'});
  assert.equal(send(true,200).error,'expired');
  send(); b.isCrouching=true;
  assert.deepEqual(send(true,300),{error:'hidden'});
  b.isCrouching=false;
  send(); assert.equal(send(true,8100).error,'expired');
  send(); assert.ok(send(true,8099).position);
  assert.equal(send(true,8100).error,'expired');
  for(const field of ['isDead','isInvisible']) {
    b[field]=true;assert.deepEqual(send(),{error:'hidden'});b[field]=false;
  }
  send();ctx.read=()=>3;
  assert.equal(send(true,1000).error,'unsafe');
  assert.equal(a.z,22);
});

for(const [group,x] of Object.entries({bunny:-27,slalom:-13,jump:2,solo:77})) {
  test('A1 '+group+' original ticket, retry guard, quit, room/owner change and replacement',()=>{
    const {a,act,step,room}=setup();
    const start=id=>{Object.assign(a,{snowRide:group==='solo'?'sled':'ski',x,z:-280});
      assert.equal(act(a,'personal',{op:'start',group,id}).error,'');
      a.z=-164;step(12000);};
    const finish=(id,time=10)=>act(a,'personal',{op:'finish',id,group,result:{time,speed:30,finished:true,gates:0,jumps:0,pads:0}});
    start('one');
    room.fail=true;
    assert.equal(finish('one').error,'save_failed');
    room.fail=false;
    assert.equal(finish('one',6).value.best.cs,1000);
    assert.equal(finish('one',5).value.best.cs,1000);
    start('quit');a.snowRide=null;
    assert.equal(finish('quit').error,'stale');
    start('old');start('current');
    assert.equal(finish('old').error,'stale');
    a.name='new';
    assert.equal(finish('current').error,'stale');
    a.name='A';a.personalRide=undefined;
    assert.equal(finish('current').error,'stale');
    assert.equal(room.writes,1);
  });
}

test('A2 escort changes layouts and places, initial snapshot for a replacement client',()=>{
  const {a,b,room,trip,act,step}=setup();
  trip();step();
  const change=fields=>{
    const previous=a.socket.filter(m=>m.state).at(-1).state;
    const response=act(a,'personal',{...fields,version:previous.pv});
    assert.equal(response.error,'');
    assert.equal(a.socket.at(-2).state.personal.version,previous.pv+1);
    assert.ok(a.socket.at(-2).state.escort.joined);
  };
  change({op:'save',slot:'combat',overwrite:true,slots:DEFAULT_HOTBAR});
  change({op:'rename',id:'p1',name:'村庄'});
  const next=actor('A',22); room.players.set('A',next);
  step();
  assert.deepEqual(next.socket[0].state.personal,a.socket.at(-2).state.personal);
  assert.doesNotMatch(JSON.stringify(b.socket),/村庄/);
});

test('A3 immediate obstruction change, automatic reroute and eight block boundary',()=>{
  const {a,trip,runtime,step,room}=setup();
  trip();
  const e=runtime.game.escort, at=e.run.at, next=e.run.path[0];
  Object.assign(a,{...at,x:at.x+8});step(0);assert.equal(e.near('A'),true);
  a.x+=0.01;
  room.barrier=(_x,y,z)=>z===next.z&&y>10&&y<16?3:undefined;
  step(5000);assert.equal(e.near('A'),false);
  assert.equal(e.snapshot('A').obstruction.kind,'dig');
  room.barrier=(_x,y,z)=>z===next.z?0:undefined;
  step(100);assert.equal(e.snapshot('A').obstruction.kind,'fill');
  room.barrier=(x,y,z)=>x===next.x&&z===next.z&&y>10&&y<16?3:undefined;
  step(400);assert.equal(e.snapshot('A').obstruction,undefined);
  assert.equal(e.run.stuck,false);
});

test('A4 offline, absent, inactive and hidden all produce an identical non-locating result',()=>{
  const {a,b,room}=setup();
  const attempt=()=>assert.deepEqual(rallyRequest({room,activeOwner:p=>p?.name},a,{request:'first',target:'B'},0),{error:'hidden'});
  b.isActive=false;attempt();b.isActive=true;b.joined=false;attempt();
  room.players.delete('B');attempt();
});
