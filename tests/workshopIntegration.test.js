import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ArcadeStore } from '../scripts/server/arcadeStore.js';
import { changeWork, listWorks, loadWork } from '../scripts/server/workshopStore.js';
import { openArcade, visibleGame } from '../scripts/server/roomArcade.js';
import { DEFAULT_RULES } from '../scripts/sky/workshopRules.js';
import {fixture,until} from './authenticatedRoom.js';

const rules={...DEFAULT_RULES,bedMinute:5,firstChestSec:60,chestIntervalSec:60,towerDamage:16};
const draft={name:'五分钟攻防',rules,version:0};
let serial=0;
const packet=(action,args)=>({action,requestId:'workshop-'+(++serial),...args});
function temp(t){
  const dir=mkdtempSync(join(tmpdir(),'sky-workshop-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('SKY-05 names, capacity, lost acknowledgements, cross-account access, stale edits and historical versions',t=>{
  const dir=temp(t);
  let store=new ArcadeStore(dir);
  t.after(()=>store.close());
  const save=(args)=>changeWork(store,1,packet('save',{...draft,...args}));
  for(const name of ['', '  ','🌙'.repeat(17),'a\nb','a\tb','\u200b'])
    assert.ok(save({name}).error);
  const first=packet('save',draft);
  const {savedId:id}=changeWork(store,1,first);
  assert.ok(id);
  store.close();
  store=new ArcadeStore(dir);
  const db=store.db;
  assert.equal(changeWork(store,1,first).savedId,id);
  assert.ok(changeWork(store,1,{...first,name:'other'}).error);
  assert.equal(listWorks(db,1).length,1);
  assert.deepEqual(listWorks(db,2),[]);
  assert.equal(loadWork(db,2,id,1),null);
  assert.ok(changeWork(store,2,packet('delete',{id,version:1})).error);
  assert.ok(changeWork(store,2,packet('save',{...draft,id,version:1})).error);
  assert.ok(save({name:'  五分钟攻防 '}).error);
  assert.ok(save({rules:{...rules,towerDamage:50}}).error);
  assert.equal(save({id,version:1}).savedId,id);
  assert.equal(save({id,version:1,rules:{...rules,towerDamage:12}}).savedId,id);
  assert.ok(save({id,version:1}).error);
  const v1=listWorks(db,1)[0].versions[1];
  save({...v1,id,version:2});
  assert.deepEqual(loadWork(db,1,id,3).rules,rules);
  for(let version=3;version<14;version++)save({id,version,name:'第'+version+'次修改'});
  assert.deepEqual(listWorks(db,1)[0].versions.map(v=>v.version),[14,13,12,11,10,9,8,7,6,5]);
  for(let i=0;i<19;i++)assert.ok(save({name:'作品'+i}).savedId);
  assert.match(save({name:'满了'}).error,/20/);
  const del=packet('delete',{id,version:14});
  assert.equal(changeWork(store,1,del).savedId,null);
  assert.equal(changeWork(store,1,del).savedId,null);
  assert.equal(loadWork(db,1,id,14),null);
  assert.ok(save({name:'🌙'.repeat(16)}).savedId);
});

function game(t,workshopV2=false) {
  const dir=temp(t), room={key:'workshop',players:new Map(),profiles:new Map()};
  const g={room,now:100000};
  g.open=()=>{
    room.players.clear();
    g.store=new ArcadeStore(dir,()=>g.now);
    g.server=openArcade({room,storage:g.store,manual:true,now:()=>g.now,
      sendJson:(socket,msg)=>socket.messages.push(structuredClone(msg)),
      saveRoom:()=>true,detach:c=>room.players.delete(c.id),allow:c=>c.hp>0});
  };
  g.open();
  t.after(()=>g.server.close());
  g.connect=id=>{
    const owner='player'+id;
    const c={id,workshopV2,workshopV1:true,joined:true,hp:90,name:owner,grant:{user:{owner,account:id}},
      socket:{messages:[],writableLength:0,end(){this.ended=true;}},saveSession:{profileKey:owner}};
    room.players.set(id,c);
    room.profiles.set(owner,{updatedAt:1,position:{x:32,y:22,z:32}});
    const entry=g.server.identify(c);
    c.last=what=>c.socket.messages.findLast(msg=>msg.what===what);
    c.send=(op,args)=>g.server.handle(c,{op,game:c.last('state')?.data.id,...args});
    c.work=(action,args)=>{c.send('workshop',packet(action,args));return c.last('workshop');};
    if(entry.resume){assert.ok(g.server.attach(c));c.send('sync');}
    else c.send('lobby');
    return c;
  };
  g.step=ms=>{while(ms>0){const delta=Math.min(250,ms);g.now+=delta;g.server.tick();ms-=delta;}};
  g.start=(players,fail=false)=>{
    const game=players[0].last('lobby').table.id;
    for(const c of players.slice(1))c.send('accept',{game});
    for(const c of players)c.send('ready',{game});
    for(const c of players){
      assert.equal(c.last('save').game,game);
      g.server.saved(c,game,!(fail&&c===players.at(-1)));
    }
    if(fail)return;
    const matchId=players[0].last('state').data.id;
    for(const c of players)c.send('sync',{game:matchId});
    return matchId;
  };
  return g;
}

test('SKY-06/07/08 four seats lock v1 despite deletion, simultaneous official match, restart and rematch',t=>{
  const g=game(t);
  const [a,b,c,d,e,f]=[1,2,3,4,5,6].map(g.connect);
  const id=a.work('save',draft).savedId;
  const players=[a,b,c,d];
  const invite={id,version:1,size:2,others:[b,c,d].map(p=>p.arcId)};
  a.work('play',invite);
  assert.ok(a.last('lobby').table.workshop.mine);
  for(const peer of [b,c,d]){
    const w=peer.last('lobby').table.workshop;
    assert.equal(w.mine,false);
    assert.equal(w.id,undefined);
    assert.deepEqual(w.rules,rules);
  }
  assert.equal(e.last('lobby').table,null);
  assert.equal(a.work('save',{...draft,rules:DEFAULT_RULES,id,version:1}).works[0].version,2);
  assert.equal(a.work('delete',{id,version:2}).works.length,0);
  const gameId=g.start(players);
  e.send('create',{mode:'bed',size:1,variant:'magic',others:[f.arcId]});
  const official=g.start([e,f]);
  g.step(6350);
  const custom=g.server.matches.find(m=>m.id===gameId);
  assert.ok(custom.time>0);
  const matches=g.server.matches;
  const normal=matches.find(m=>m.id===official);
  assert.equal(normal.workshop,undefined);
  assert.deepEqual(normal.cache.rounds.map(x=>x.opens),[100000,280000,460000]);
  assert.deepEqual(custom.cache.rounds.map(x=>x.opens),[60000,120000,180000]);
  g.server.flush();
  const at=custom.time;
  g.server.close();g.now+=60000;g.open();
  const restored=g.server.matches.find(m=>m.id===gameId);
  assert.deepEqual(restored.workshop.rules,rules);
  assert.deepEqual(restored.cache,custom.cache);
  assert.equal(restored.time,at);
  const peers=[1,2,3,4].map(g.connect);
  assert.equal(peers[0].last('state').data.workshop.version,1);
  assert.equal(peers[1].last('state').data.workshop.mine,false);
  g.step(4000);
  assert.equal(restored.paused,false);
  assert.equal(g.server.matches.find(m=>m.id===official).paused,true);
  restored.time=899950;restored.hostile=true;
  g.step(100);
  assert.equal(restored.stage,'result');
  for(const p of peers)p.send('again',{game:gameId});
  const next=g.server.matches.find(m=>m.workshop);
  assert.notEqual(next.id,gameId);
  assert.deepEqual(next.workshop,restored.workshop);
  assert.equal(next.stage,'countdown');
  for(const table of ['final','board','recent','first_awards','practice_intro'])
    assert.equal(g.store.db.prepare('SELECT count(*) n FROM '+table).get().n,0);
  assert.equal(g.store.wins(g.room.key,a.arcId),0);
  for(const p of peers)assert.deepEqual(g.store.stats(g.room.key,p.arcId).recent,[]);
});

test('SKY-06 rejects unsupported clients, forged options and failed saves, releases expired invites',t=>{
  const g=game(t),a=g.connect(1),b=g.connect(2);
  const id=a.work('save',draft).savedId;
  const invite={id,version:1,size:1,others:[b.arcId]};
  b.work('play',{...invite,others:[a.arcId]});
  for(const extra of [{rules},{bestOf:3},{variant:'classic'},{version:2},{size:2},{mapId:'palace'}])
    a.work('play',{...invite,...extra});
  b.workshopV1=false;
  a.work('play',invite);
  assert.ok(!g.server.active);
  b.workshopV1=true;
  for(const why of ['decline','timeout','ready','failed']){
    a.work('play',invite);
    const game=a.last('lobby').table.id;
    if(why==='decline')b.send('cancel',{game});
    if(why==='timeout')g.step(15001);
    if(why==='ready'){b.send('accept',{game});g.step(30001);}
    if(why==='failed')g.start([a,b],true);
    assert.equal(g.server.active,false);
    assert.equal(g.server.blocks(a.grant.user.owner),false);
    assert.ok(!a.arcLock);
  }
});

test('SKY-06/08 authenticated WebSocket invite, ownership, leave and world inventory recovery', {timeout:30000},async t=>{
  const {login,world}=await fixture(t);
  const owner=await login('sky_owner'), guest=await login('sky_guest');
  const a=await owner.connect(await owner.enter(),{workshopV1:true});
  const b=await guest.connect(await guest.enter(),{workshopV1:true});
  assert.equal(a.init.workshopV1,true);
  a.arcade('workshop',packet('save',draft));
  const {savedId:id}=await a.wait('workshop'); assert.ok(id);
  b.arcade('workshop',packet('list',{owner:a.game.owner}));
  assert.deepEqual((await b.wait('workshop')).works,[]);
  a.arcade('workshop',packet('play',{id,version:1,size:1,others:[b.id]}));
  const table=await until(()=>b.arc('lobby')?.table,'invited');
  b.arcade('accept',{game:table.id});
  for(const p of [a,b])p.arcade('ready',{game:table.id});
  for(const p of [a,b]){await p.wait('save');p.save(1,13,{arcadeEntry:table.id});}
  await Promise.all([a.wait('state'),b.wait('state')]);
  assert.deepEqual(b.state.workshop.rules,rules);
  assert.equal(a.state.workshop.mine,true);
  a.arcade('exit');await a.wait('return');
  const reentered=await owner.connect(a.game,{workshopV1:true});
  assert.ok(reentered.init.restoredArcade);
  assert.equal(world().profiles[a.game.owner].inventory.iron,13);
  reentered.arcade('workshop',packet('list'));
  assert.equal((await reentered.wait('workshop')).works[0].id,id);
  reentered.arcade('history');
  assert.deepEqual((await reentered.wait('history')).recent,[]);
  const device=await login('sky_owner',true);
  const challenge=await device.enter();
  assert.equal(challenge.conflict,'online');
  const transfer=device.enter({confirm:challenge.challenge});
  const {nonce}=await until(()=>reentered.latest('account_save'),'handover');
  reentered.save(2,13,{handover:nonce});
  const next=await device.connect(await transfer,{workshopV1:true});
  next.arcade('workshop',packet('list'));
  assert.deepEqual((await next.wait('workshop')).works[0].rules,rules);
});

test('SKY-07/08 bad workshop snapshots release world restores without affecting an older official match',t=>{
  const g=game(t),a=g.connect(1),b=g.connect(2);
  a.work('play',{practice:'solo',rules});
  const custom=g.start([a]);
  b.send('create',{mode:'bed',variant:'magic',size:1,practice:'solo',difficulty:'normal',others:[]});
  const normal=g.start([b]);
  g.step(6100);
  g.server.flush();
  const bad=g.store.loadAll(g.room.key).find(m=>m.id===custom);
  assert.deepEqual(bad.workshop.rules,rules);
  bad.workshop.rules.towerDamage=99;
  g.store.save(g.room.key,bad);
  const visible=g.store.loadAll(g.room.key);
  assert.deepEqual(visible.map(m=>m.id),[normal]);
  assert.equal(visible[0].workshop,undefined);
  assert.equal(g.store.db.prepare('SELECT COUNT(*) n FROM quarantine').get().n,1);
  const recovered=g.store.seat(g.room.key,a.name);
  assert.ok(recovered.restore);
  g.store.restored(recovered.id);
  assert.equal(g.store.seat(g.room.key,a.name).restore,false);
  assert.equal(g.store.seat(g.room.key,b.name).restore,true);
  assert.deepEqual(g.store.stats(g.room.key,recovered.id).recent,[]);
});

test('SKY-08/09 saved works launch with generation disabled after restart, wins and losses stay private',t=>{
  const previous=process.env.WORKSHOP_AI_ENABLED;
  t.after(()=>{if(previous===undefined)delete process.env.WORKSHOP_AI_ENABLED;else process.env.WORKSHOP_AI_ENABLED=previous;});
  const g=game(t);
  const id=g.connect(1).work('save',draft).savedId;
  g.server.close();
  process.env.WORKSHOP_AI_ENABLED='0';
  g.open();
  const a=g.connect(1),b=g.connect(2);
  assert.equal(a.work('list').enabled,false);
  const before=[a,b].map(p=>[g.store.stats(g.room.key,p.arcId),g.store.seat(g.room.key,p.name).progress,g.store.growth(g.room.key,p.arcId)]);
  a.work('play',{id,version:1,size:1,others:[b.arcId]});
  const match=g.start([a,b]);
  g.step(6200);
  assert.equal(g.server.match.stage,'play');
  assert.deepEqual(g.server.match.workshop.rules,rules);
  a.send('exit',{game:match});
  assert.ok(a.last('return'));
  assert.equal(b.last('state').data.report.winner,true);
  b.send('exit',{game:match});
  assert.ok(b.last('return'));
  assert.equal(g.server.active,false);
  assert.equal(g.store.db.prepare('SELECT COUNT(*) n FROM workshop_generations').get().n,0);
  for(const [i,p] of [a,b].entries()){
    assert.ok(g.store.seat(g.room.key,p.name).restore);
    g.server.restored(p);
    assert.equal(g.server.blocks(p.name),false);
    assert.deepEqual([g.store.stats(g.room.key,p.arcId),g.store.seat(g.room.key,p.name).progress,g.store.growth(g.room.key,p.arcId)],before[i]);
    assert.equal(g.store.introPlayed(p.arcId),false);
  }
});

// V2 uses the same lobby and recovery path. Keep old clients in the tests.
const giant={id:'r1',event:'timer',every:30,target:'random',condition:'any',effect:'giant',seconds:10};
const bolt={id:'r2',event:'timer',every:30,target:'random',condition:'any',effect:'lightning',amount:20};
const customCards=[giant,bolt];

test('V2-01/09 migrate pre-card versions, recover a damaged latest version without losing other works',t=>{
  const dir=temp(t);
  let store=new ArcadeStore(dir);
  const work=changeWork(store,1,packet('save',draft));
  const id=work.savedId;
  store.db.exec('ALTER TABLE workshop_versions DROP COLUMN format; ALTER TABLE workshop_versions DROP COLUMN cards;');
  store.close();
  store=new ArcadeStore(dir);
  t.after(()=>store.close());
  assert.deepEqual(loadWork(store.db,1,id,1).cards,[]);
  const save=packet('save',{...draft,id,version:1,cards:[giant]});
  assert.equal(changeWork(store,1,save).savedId,id);
  assert.equal(changeWork(store,1,save).savedId,id);
  assert.ok(changeWork(store,1,{...save,cards:[bolt]}).error);
  assert.ok(changeWork(store,2,packet('save',{...save,version:2})).error);
  assert.equal(loadWork(store.db,2,id,2),null);
  assert.ok(changeWork(store,1,packet('save',{...draft,id,version:1,cards:[]})).error);
  assert.deepEqual(listWorks(store.db,1,false),[]);
  assert.ok(changeWork(store,1,packet('save',{...draft,id,version:2})).error);
  assert.ok(changeWork(store,1,packet('delete',{id,version:2}),false).error);
  const latest=listWorks(store.db,1)[0];
  assert.deepEqual(latest.versions.map(v=>v.cards),[[giant],[]]);
  const other=changeWork(store,1,packet('save',{...draft,name:'新作',cards:[bolt]})).savedId;
  assert.ok(other);
  store.db.prepare("UPDATE workshop_versions SET cards='[bad' WHERE id=? AND version=2").run(id);
  assert.equal(loadWork(store.db,1,id,2),null);
  const recovered=listWorks(store.db,1);
  assert.equal(recovered.find(v=>v.id===id).corrupt,true);
  assert.deepEqual(recovered.find(v=>v.id===other).cards,[bolt]);
  const original=latest.versions.at(-1);
  assert.equal(changeWork(store,1,packet('save',{...original,id,version:2})).savedId,id);
  assert.deepEqual(loadWork(store.db,1,id,3).cards,[]);
  assert.ok(changeWork(store,1,packet('save',{...draft,id,version:3,cards:[{...giant,every:1}]})).error);
});

test('V2-05/07/08/09 four seats lock cards across edits, offline freeze and restart mid-warning, no rank on rematch',t=>{
  const g=game(t,true);
  const players=[1,2,3,4].map(g.connect), [owner,b,c,d]=players;
  const id=owner.work('save',{...draft,cards:customCards}).savedId;
  const invite={id,version:1,size:2,others:[b,c,d].map(p=>p.arcId)};
  d.workshopV2=false;
  owner.work('play',invite);
  assert.equal(g.server.active,false);
  d.workshopV2=true;
  owner.work('play',{...invite,cards:[]});
  assert.equal(g.server.active,false);
  owner.work('play',invite);
  assert.deepEqual(d.last('lobby').table.workshop.cards,customCards);
  assert.equal(d.last('lobby').table.workshop.id,undefined);
  owner.work('save',{...draft,id,version:1,cards:[]});
  owner.work('delete',{id,version:2});
  const gameId=g.start(players);
  g.step(35050);
  const match=g.server.match;
  assert.equal(match.workshop.format,2);
  assert.deepEqual(match.workshop.cards,customCards);
  assert.deepEqual(match.ruleState.ticks,[1,1]);
  assert.ok(match.ruleState.warning);
  const growing=match.players.find(p=>p.maxHp===200);
  assert.ok(growing);
  const enemy=match.players.find(p=>p.team!==growing.team);
  const view=()=>visibleGame(match,enemy);
  assert.equal(view().players.find(p=>p.id===growing.id).maxHp,200);
  assert.deepEqual(Object.keys(view().ruleState),['warning']);
  assert.equal(view().me.speedLayers,undefined);
  growing.veilUntil=match.time+3000;
  growing.movedAt=match.time;
  assert.equal(view().players.some(p=>p.id===growing.id),false);
  assert.deepEqual(view().tracks,[]);
  enemy.out=true;
  assert.equal(view().players.some(p=>p.id===growing.id),false);
  enemy.out=false;
  growing.veilUntil=0;
  g.server.flush();
  g.server.close();g.now+=60000;g.open();
  const before=g.server.match;
  assert.equal(before.time,match.time);
  assert.deepEqual(before.ruleState,match.ruleState);
  const old={grant:owner.grant,workshopV1:true};
  assert.equal(g.server.identify(old).workshopV2,true);
  assert.equal(g.server.attach(old),false);
  const peers=[1,2,3,4].map(g.connect);
  g.step(6100);
  assert.ok(before.time>=32000);
  assert.equal(before.ruleState.warning,null);
  assert.deepEqual(before.ruleState.ticks,[1,1]);
  const health=before.players.map(p=>p.hp);
  assert.ok(health.some((n,i)=>n<before.players[i].maxHp));
  g.step(100);
  assert.deepEqual(before.players.map(p=>p.hp),health);
  before.time=899950;before.hostile=true;g.step(100);
  assert.equal(before.stage,'result');
  for(const p of peers)p.send('again',{game:gameId});
  const next=g.server.match;
  assert.notEqual(next.id,gameId);
  assert.deepEqual(next.workshop.cards,customCards);
  assert.deepEqual(next.ruleState.ticks,[0,0]);
  assert.ok(next.players.every(p=>p.maxHp===100 && p.hp===100));
  assert.equal(g.store.wins(g.room.key,owner.arcId),0);
  assert.deepEqual(g.store.stats(g.room.key,owner.arcId).recent,[]);
});

test('V2-01/05/09 bad runtime state is quarantined, other sessions and inventory flags survive',t=>{
  const g=game(t,true), a=g.connect(1),b=g.connect(2);
  a.work('play',{practice:'solo',rules,cards:customCards});
  const custom=g.start([a]);
  b.send('create',{mode:'bed',variant:'magic',size:1,practice:'solo',difficulty:'normal',others:[]});
  const normal=g.start([b]);
  g.step(35100);
  const match=g.server.matches.find(m=>m.id===custom);
  assert.equal(visibleGame(match,match.players[0]).ruleState.log.length,2);
  g.server.flush();
  const bad=g.store.loadAll(g.room.key).find(m=>m.id===custom);
  bad.ruleState.ticks=[0,0];
  g.store.save(g.room.key,bad);
  assert.deepEqual(g.store.loadAll(g.room.key).map(m=>m.id),[normal]);
  assert.ok(g.server.blocks(a.name));
  assert.equal(g.store.db.prepare('SELECT COUNT(*) n FROM quarantine').get().n,1);
});

test('V2-09 authenticated clients save and invite, require every save, then re-enter with unchanged inventory', {timeout:30000},async t=>{
  const {login,world}=await fixture(t);
  const owner=await login('v2_owner'), guest=await login('v2_guest');
  const caps={workshopV1:true,workshopV2:true};
  const a=await owner.connect(await owner.enter(),caps), b=await guest.connect(await guest.enter(),caps);
  assert.equal(a.init.workshopV2,true);
  a.arcade('workshop',packet('save',{...draft,cards:customCards}));
  const {savedId:id}=await a.wait('workshop');assert.ok(id);
  a.arcade('workshop',packet('play',{id,version:1,size:1,others:[b.id]}));
  const table=await until(()=>b.arc('lobby')?.table,'invited');
  assert.deepEqual(table.workshop.cards,customCards);
  b.arcade('accept',{game:table.id});
  for(const p of [a,b])p.arcade('ready',{game:table.id});
  for(const p of [a,b]){await p.wait('save');assert.ok(!a.state?.id);p.save(1,13,{arcadeEntry:table.id});}
  await Promise.all([a.wait('state'),b.wait('state')]);
  assert.deepEqual(b.state.workshop.cards,customCards);
  assert.equal(b.state.workshop.mine,false);
  assert.equal(b.state.ruleState.log,undefined);
  a.arcade('exit');await a.wait('return');
  const reentered=await owner.connect(a.game,caps);
  assert.ok(reentered.init.restoredArcade);
  assert.equal(world().profiles[a.game.owner].inventory.iron,13);
  reentered.arcade('workshop',packet('list'));
  assert.deepEqual((await reentered.wait('workshop')).works[0].cards,customCards);
  reentered.arcade('history');
  assert.deepEqual((await reentered.wait('history')).recent,[]);
});
