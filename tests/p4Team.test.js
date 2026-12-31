import test from 'node:test';
import assert from 'node:assert/strict';
import {roomTeam} from '../scripts/server/roomTeam.js';
import {createRoomArena} from '../scripts/server/roomArena.js';
import {createRoomCombat} from '../scripts/server/roomCombat.js';
import {roomQuests} from '../scripts/server/roomQuests.js';
import {lineAction} from '../scripts/server/roomLine.js';
import {arenaBlockId,arenaCoverEdits} from '../scripts/arenaRules.js';
import {blockEditKey} from '../scripts/multiplayer/blockEdits.js';
import {reconcileSalvageInventory} from '../scripts/salvageLedger.js';
import {lineReason} from '../scripts/lineValidation.js';
import {duelGate} from '../scripts/teamGates.js';

function fixture(counter=false) {
  let time=0,failure=false;
  const site={x:0,z:0,y:10};
  const room={arena:{site,version:2,round:1},players:new Map(),blockChanges:new Map(),profiles:new Map(),personalScores:new Map()};
  const read=(x,y,z)=>room.blockChanges.get(blockEditKey({x,y,z}))?.blockId ?? arenaBlockId(room.arena?.site,x,y,z) ?? (y===10?3:0);
  const put=edit=>room.blockChanges.set(blockEditKey(edit),edit);
  const sendJson=(s,m)=>s.push(structuredClone(m));
  const ctx={room,read,now:()=>time,sendJson,activeOwner:p=>p?.id,saveRoom:()=>failure?null:true,broadcast:()=>{},
    publishScores:()=>{},publishPlayer:()=>{},naturalBlockId:read,ownsProfileWrite:()=>true,
    readProfileForSave:k=>structuredClone(room.profiles.get(k)),random:()=>counter?0:1};
  const arena=ctx.arena=createRoomArena(ctx);
  const team=room.team=roomTeam(ctx);
  const combat=room.combatRuntime=createRoomCombat(ctx);
  function add(id) {
    const p={id,name:id,socket:[],slot:9,joined:true,p4:true,isActive:true,arenaSupported:true,arenaLayoutSupported:true,
      combatSupported:true,maxHp:100,yaw:Math.PI/2,pitch:0,swingSeq:0,saveSession:{savedSequence:0},
      ...duelGate(site,id==='a')};
    const profile={health:67,inventory:{stone:36,arrow:2},hotbar:['stone'],salvageLedger:{}};
    room.profiles.set(id,profile);
    room.players.set(id,p);
    combat.loadPlayer(p,profile);
    return p;
  }
  const a=add('a'),b=add('b');
  const last=p=>p.socket.filter(m=>m.type==='team_state').at(-1);
  const state=()=>last(a)?.duel;
  const act=(p,op,data={})=>team.action(p,{type:'duel_action',id:state()?.id,round:state()?.round,op,...data});
  const tick=ms=>{time+=ms;team.tick();};
  const invite=(scored=true,best=1)=>act(a,'invite',{target:b.id,scored,best});
  const start=(scored,best)=>{
    invite(scored,best);act(b,'accept');
    act(a,'ready');act(b,'ready');
    assert.equal(state().phase,'countdown');
    tick(3000);assert.equal(state().phase,'fight');
    assert.equal(a.hp,100);assert.equal(b.hp,100);
  };
  const swing=()=>{
    Object.assign(a,{x:5,z:9,y:12.25});Object.assign(b,{x:7,z:9,y:12.25});
    for(let x=4;x<=8;x++) put({x,y:12,z:9,blockId:0});
    a.swingSeq++;time+=310;
    combat.handle(a,{type:'combat_melee',arenaRound:room.arena.round});
  };
  const line=(p,m)=>lineAction({...ctx,publish:()=>{},canEdit:(p,c,n)=>arena.canEdit(p,c.x,c.y,c.z,n)&&team.canEdit(p,c)},p,m);
  return {room,ctx,team,arena,a,b,add,put,read,state,last,act,invite,tick,start,swing,line,fail:v=>failure=v};
}

for(const scored of [false,true]) test('B4 one atomic kill, restore terrain and HP, rollback and no duplicate points '+scored,()=>{
  const {a,b,room,state,put,read,start,swing,fail}=fixture();
  a.hp=35;b.hp=61;
  room.personalScores.set('b',109);
  start(scored);
  b.hp=10;
  put({x:16,y:11,z:9,blockId:3});put({x:-3,y:11,z:9,blockId:3});
  const cover=arenaCoverEdits(room.arena.site)[0];
  put({...cover,blockId:0});
  fail(true);swing();
  assert.equal(b.hp,10);assert.equal(state().phase,'fight');assert.equal(room.arena.round,1);
  assert.equal(room.personalScores.get('b'),109);assert.equal(read(16,11,9),3);
  fail(false);swing();
  assert.equal(state().winner,0);assert.deepEqual(state().wins,[1,0]);
  assert.equal(room.arena.round,2);assert.equal(a.hp,35);assert.equal(b.hp,61);
  assert.equal(a.teamDamage,false);
  assert.equal(read(16,11,9),0);assert.equal(read(-3,11,9),3);
  assert.equal(read(cover.x,cover.y,cover.z),cover.blockId);
  assert.equal(room.personalScores.get('b'),scored?99:109);
  assert.equal(room.personalScores.get('a')??0,scored?10:0);
  assert.equal(room.team.settle(['b']),false);assert.equal(room.arena.round,2);
});

test('B4 simultaneous counter deaths and timeout draw, no transfer or infinite replay',()=>{
  const {a,b,room,state,start,swing,tick,act}=fixture(true);
  room.personalScores.set('a',222);room.personalScores.set('b',100);
  room.profiles.get('b').armor={chest:'diamondChestplate'};
  start(true,3);a.hp=4;b.hp=3;swing();
  assert.equal(state().draws,1);assert.equal(state().round,2);
  assert.deepEqual([...room.personalScores.values()],[222,100]);
  act(a,'ready');act(b,'ready');tick(3000);
  tick(180000);assert.equal(state().phase,'result');assert.equal(state().winner,null);
  assert.equal(room.arena.round,3);
});

test('B4 temporary edits block invitations, no countdown actions, outside interference or teleport',()=>{
  const {a,b,room,add,put,state,team,invite,tick,act}=fixture();
  const c=add('c');c.x=10;invite();assert.ok(!state());c.x=-6;
  put({x:14,y:11,z:9,blockId:3});invite();assert.ok(!state());
  room.blockChanges.clear();invite();act(b,'accept');act(a,'ready');act(b,'ready');
  assert.equal(team.canHit(a,b),false);assert.equal(team.canEdit(a,a),false);
  tick(3000);assert.equal(team.canHit(a,b),true);assert.equal(team.canEdit(a,a),true);
  assert.equal(team.canEdit(c,a),false);assert.equal(team.canEdit(c,c),true);
  assert.equal(team.canHit(c,a),false);assert.equal(team.canHit(a,c),false);
  assert.equal(team.excluded(c,a),true);assert.equal(team.blocked(a),true);
  assert.equal(team.outside(a.id,{health:95}).health,67);
  c.x=10;team.position(c,{});assert.ok(c.x<1||c.x>32);
  act(a,'leave');assert.equal(state().winner,1);assert.equal(team.excluded(c,a),false);
});

test('B4 same-owner reconnect resumes, other identity cannot claim, timeout and both gone',()=>{
  const {room,a,b,team,add,start,tick,state,last}=fixture();
  start();tick(1000);b.hp=45;team.disconnect(b);room.players.delete('b');
  add('other');tick(9999);assert.equal(state().phase,'pause');
  const replacement=add('b');tick(0);
  assert.equal(state().phase,'fight');assert.equal(replacement.hp,45);
  team.disconnect(replacement);room.players.delete('b');tick(10000);
  assert.equal(state().winner,0);assert.equal(room.personalScores.size,0);
  const next=fixture();next.start();
  next.team.disconnect(next.a);next.room.players.delete('a');next.team.disconnect(next.b);
  assert.equal(next.last(next.b).duel,null);
});

test('B3 private fixed pings, replacement, rate, withdrawal, legacy, expiry and room isolation',()=>{
  const {team,room,last,tick,a,b,add}=fixture();
  const legacy=add('legacy');legacy.p4=false;
  const mark=(p,kind='danger')=>team.action(p,{type:'team_ping',kind,foot:true,name:'fake',places:['private']});
  mark(a);const first=last(b).pings[0];
  assert.equal(first.name,'a');assert.equal(JSON.stringify(first).includes('private'),false);
  a.x-=2;mark(a);assert.match(a.socket.at(-1).text,/3 秒/);
  assert.deepEqual(last(b).pings,[first]);assert.equal(legacy.socket.length,0);
  tick(3000);mark(a,'meet');assert.equal(last(b).pings.length,1);
  tick(3000);mark(a,'resource');tick(3000);mark(a);assert.match(a.socket.at(-1).text,/1 秒/);
  tick(1000);mark(a);mark(b,'help');assert.deepEqual(last(a).pings.map(m=>m.kind),['danger','help']);
  tick(29900);assert.equal(last(a).pings.length,2);tick(100);assert.equal(last(a).pings.length,0);
  for(const key of ['isCrouching','isDead']) {
    mark(a);a[key]=true;tick(1);assert.equal(last(b).pings.length,0);mark(a);assert.equal(last(b).pings.length,0);a[key]=false;tick(10000);
  }
  mark(a);room.profiles.get('a').potionEffects={invisibilityPotion:999999};
  tick(0);assert.equal(last(b).pings.length,0);
  room.profiles.get('a').potionEffects={};tick(10000);mark(a);
  team.disconnect(a);room.players.delete('a');tick(1);assert.equal(last(b).pings.length,0);
  const other=fixture();other.tick(1);assert.deepEqual(other.last(other.b).pings,[]);
});

function builder(p) {
  Object.assign(p,{slot:1,x:-8,y:12.25,z:30,heldItemKey:'stone'});
  return {id:'test',type:'line_begin',key:'stone',arenaRound:1,axis:'x',length:8,sign:1,saveSequence:1,
    start:{x:-7,y:11,z:29},anchor:{x:-7,y:10,z:29}};
}

test('B2 two builders claim eight cells across chunk edge, duplicates, stale snapshot, rollback',()=>{
  const {line,a,b,room,fail,read}=fixture();
  const msg=builder(a);builder(b);
  msg.start.x=msg.anchor.x=-3;a.x=b.x=-4;
  for(const p of [a,b]) assert.equal(line(p,msg).begun,true);
  a.x=b.x=.5;
  const commit={...msg,type:'line_commit'};
  fail(true);assert.match(line(a,commit).error,/保存失败/);
  assert.equal(room.blockChanges.size,0);assert.equal(room.profiles.get('a').inventory.stone,36);
  a.x=-4;fail(false);line(a,msg);a.x=.5;
  const result=line(a,commit);
  assert.equal(result.ok,true);assert.equal(line(a,{...msg,type:'line_query'}).ok,true);
  assert.equal(line(a,commit).ok,true);
  assert.match(line(b,commit).error,/占用/);
  assert.equal(room.profiles.get('b').inventory.stone,36);
  assert.equal(room.profiles.get('a').inventory.stone,28);
  assert.equal(reconcileSalvageInventory({stone:36},{},result.ledger).stone,28);
  for(let x=-3;x<=4;x++) assert.equal(read(x,11,29),3);
});

test('B2 first obstruction, view, collision, stale round, vertical and invalid whole row',()=>{
  const {line,a,read,room,put}=fixture();
  const m=builder(a);
  for(const length of [9,8]) {
    assert.ok(line(a,m).begun);
    assert.ok(line(a,{...m,type:'line_commit',length}).error);
    assert.equal(room.blockChanges.size,0);
  }
  m.axis='y';m.length=3;assert.ok(line(a,m).begun);
  room.arena.round++;assert.ok(line(a,{...m,type:'line_commit'}).error);
  m.arenaRound=2;assert.ok(line(a,m).begun);
  assert.ok(line(a,{...m,type:'line_commit'}).ok);
  const c={x:-6,y:11,z:28};
  assert.match(lineReason(c,a,read,()=>false,[a]),/保护/);
  assert.match(lineReason(c,a,read,()=>true,[c]),/玩家/);
  put({x:-7,y:12,z:29,blockId:3});
  assert.match(lineReason(c,a,read,()=>true,[a]),/视线/);
});

test('B5 the escort automatically reroutes around a committed column',()=>{
  const {a,room,line,ctx}=fixture();
  room.arena=null;
  Object.assign(room,{dayNight:{dayCount:2,timeOfDay:0},largeCastle:{site:{x:0,z:0,baseY:10}},
    quests:{records:[['a',{won:true}]]}});
  let time=0;
  const runtime=roomQuests({...ctx,now:()=>time});
  const m=builder(a);
  Object.assign(a,{questsSupported:true,questP4:true,questV3:true,x:0,z:22});
  runtime.handle(a,{action:'escortStart',round:runtime.game.round(),request:'escort',trip:''});
  const route=runtime.game.escort.run.path;
  const first={...route[0]};
  Object.assign(m,{axis:'y',length:3,arenaRound:0,start:{x:first.x,y:11,z:first.z},anchor:{x:first.x,y:10,z:first.z}});
  assert.ok(line(a,m).begun);
  assert.ok(line(a,{...m,type:'line_commit'}).ok);
  time=400;runtime.tick();
  assert.notDeepEqual(route[0],first);
});

test('B4 best-of-three starts fresh, gates the next round, and settles twice only',()=>{
  const {room,start,a,b,state,swing,tick,act,team}=fixture();
  room.personalScores.set('b',109);start(true,3);b.hp=1;swing();
  assert.equal(state().round,2);assert.equal(state().phase,'ready');
  assert.equal(team.settle(['b']),false);
  act(b,'ready');act(a,'ready');tick(3000);
  assert.equal(b.hp,100);b.hp=1;swing();
  assert.deepEqual(state().wins,[2,0]);assert.equal(state().winner,0);
  assert.equal(room.personalScores.get('b'),90);
});

test('confirmed gate cleanup restores cover and removes only temporary builds before inviting',()=>{
  const {room,a,b,put,read,state,invite,act,fail,add}=fixture();
  const cover=arenaCoverEdits(room.arena.site)[0];
  put({...cover,blockId:0});
  put({x:14,y:11,z:9,blockId:3});
  put({x:74,y:11,z:9,blockId:3});
  const clear=()=>act(a,'clear',{round:1});
  invite(); assert.ok(!state());
  const other=add('c'); other.x=10;
  clear(); assert.equal(room.arena.round,1);
  other.x=-6;
  room.tnt={fuses:[{x:14,y:11,z:9}],effects:[],drops:[]};
  clear(); assert.equal(room.arena.round,1);
  room.tnt.fuses=[];
  act(a,'clear',{round:2}); assert.equal(room.arena.round,1);
  act(other,'clear',{round:1}); assert.equal(room.arena.round,1);
  fail(true);clear();assert.equal(room.arena.round,1);assert.equal(read(14,11,9),3);
  assert.equal(read(cover.x,cover.y,cover.z),0);
  fail(false);clear();assert.equal(room.arena.round,2);
  assert.equal(read(14,11,9),0);
  assert.equal(read(74,11,9),3);
  assert.equal(read(cover.x,cover.y,cover.z),cover.blockId);
  assert.ok(b.socket.some(event=>event.type==='arena_reset'));
  invite();assert.equal(state().phase,'invite');
  put({x:14,y:11,z:9,blockId:3});
  act(a,'clear',{round:2});assert.equal(room.arena.round,2);
});
