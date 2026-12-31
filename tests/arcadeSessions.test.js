import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {unlocks} from '../scripts/keepsakeRules.js';
import {ArcadeStore} from '../scripts/server/arcadeStore.js';
import {openArcade} from '../scripts/server/roomArcade.js';

const last=(c,what)=>c.socket.messages.findLast(v=>v.what===what);
const owner=i=>'owner-'+i;

function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'parallel-arcade-'));
  const room={key:'world',players:new Map(),profiles:new Map()};
  const f={room,clock:100000};
  let serial=0;
  f.open=()=>{
    room.players.clear();
    f.db=new ArcadeStore(dir);
    f.server=openArcade({
      room,storage:f.db,manual:true,now:()=>f.clock,
      sendJson:(socket,msg)=>socket.messages.push(structuredClone(msg)),
      detach:c=>room.players.delete(c.id),saveRoom:()=>true,
      allow:c=>!c.hidden&&!c.crouch&&c.hp>0
    });
  };
  f.open();
  t.after(()=>{f.server.close();rmSync(dir,{recursive:true,force:true});});
  f.ms=ms=>{
    while(ms>0){
      const d=Math.min(ms,250);
      f.clock+=d;f.server.tick();ms-=d;
    }
  };
  f.send=(c,op,extra={})=>f.server.handle(c,{op,game:c.game,...extra});
  f.sync=(c,id)=>{
    c.game=id;f.send(c,'sync');
    assert.equal(last(c,'state').data.id,id);
  };
  f.join=i=>{
    const key=owner(i);
    if(!room.profiles.has(key))room.profiles.set(key,{inventory:{iron:100+i},position:{x:i,y:2,z:3}});
    const c={id:++serial,joined:true,name:'玩家'+i,hp:100,grant:{user:{owner:key,role:'steve'}},
      saveSession:{profileKey:key},socket:{messages:[],end(){this.ended=true;}}};
    room.players.set(c.id,c);
    const s=f.server.identify(c);
    if(s.resume){
      assert.ok(f.server.attach(c));
      assert.ok(last(c,'state').full);
      f.sync(c,last(c,'state').data.id);
    }else if(s.restore)f.server.restored(c);
    return c;
  };
  f.invite=(mode,...cs)=>{
    f.send(cs[0],'create',{mode,size:cs.length/2,others:cs.slice(1).map(c=>c.arcId)});
    const table=last(cs[0],'lobby').table;
    assert.ok(table);
    assert.equal(table.deadline,cs.length>1?15000:30000);
    return table.id;
  };
  f.ready=(game,...cs)=>{
    for(const c of cs.slice(1))f.send(c,'accept',{game});
    for(const c of cs)f.send(c,'ready',{game});
    for(const c of cs)assert.equal(last(c,'save').game,game);
  };
  f.launch=(game,...cs)=>{
    f.ready(game,...cs);
    for(const c of cs)f.server.saved(c,game,true);
    const id=last(cs[0],'state').data.id;
    for(const c of cs)f.sync(c,id);
    return id;
  };
  f.enter=(mode,...cs)=>f.launch(f.invite(mode,...cs),...cs);
  f.match=c=>f.server.matches.find(m=>m.id===c.game);
  f.drop=c=>{c.removed=true;f.server.remove(c);};
  f.restart=()=>{f.server.close();f.clock+=300000;f.open();};
  f.players=Array.from({length:6},(_,i)=>f.join(i));
  return f;
}

test('A1, A2, A3 | reserve disjoint invitations, retire old clients, preserve the world',t=>{
  const f=fixture(t),[a,b,c,d,e,g]=f.players;
  for(const mode of ['siege','floors','race','island']){
    f.send(e,'create',{mode,others:[]});
    assert.match(last(e,'notice').message,/下线.*更新/);
    assert.equal(f.server.active,false);
  }
  const bed=f.invite('bed',a,b);
  f.send(d,'create',{mode:'journey',others:[e.arcId,b.arcId]});
  assert.match(last(d,'notice').message,/忙/);
  assert.equal(last(e,'lobby'),undefined,'no partial invitation');
  e.hidden=true;g.crouch=true;
  f.send(c,'lobby');
  assert.deepEqual(last(c,'lobby').players.map(p=>p.id),[d.arcId]);
  const quest=f.invite('journey',c,d);
  f.send(b,'cancel',{game:quest});
  assert.match(last(b,'notice').message,/失效/);
  const world=structuredClone(f.room.profiles);
  f.launch(bed,a,b);
  f.launch(quest,c,d);
  f.ms(5050);
  assert.equal(f.server.matches.length,2);
  assert.equal(f.room.players.size,2);
  assert.equal(f.match(a).mode,'bed');
  assert.equal(f.match(c).mode,'journey');
  assert.notEqual(a.game,c.game);
  e.hidden=false;g.crouch=false;
  f.send(e,'lobby');
  assert.equal(last(e,'lobby').roomBusy,false);
  assert.equal(last(e,'lobby').activeGames,2);
  assert.equal(last(e,'lobby').wins,0);
  assert.deepEqual(last(e,'lobby').players.map(q=>q.id),[g.arcId]);
  f.send(a,'exit',{game:c.game});
  f.send(e,'exit',{game:c.game});
  f.send(b,'action',{game:c.game,action:'skill',seq:1});
  assert.equal(last(b,'ack'),undefined);
  assert.ok(!f.match(c).result);
  f.room.profiles.get(owner(4)).inventory.iron++;
  world.get(owner(4)).inventory.iron++;
  f.drop(a);f.ms(1530);
  assert.ok(f.match(b).paused);
  assert.equal(f.match(b).time,50);
  assert.ok(f.match(c).time>=1550);
  assert.equal(f.db.loadAll('world').length,2);
  assert.deepEqual(f.room.profiles,world);
  const fresh=f.join(0);
  assert.equal(fresh.game,a.game);
  assert.equal(f.match(fresh).players[0].remaining,43470);
  f.ms(3000);
  f.send(fresh,'exit');
  f.send(b,'exit');
  assert.deepEqual(f.server.matches.map(m=>m.id),[c.game]);
  assert.deepEqual(f.db.loadAll('world').map(m=>m.id),[c.game]);
  const back=f.join(0);
  f.send(back,'history',{player:c.arcId});
  assert.equal(last(back,'history').recent[0].game,a.game);
  assert.deepEqual(f.room.profiles,world);
});

test('A3 | invitation cancellation and expired or stale save callbacks affect only that roster',t=>{
  const f=fixture(t),[a,b,c,d]=f.players;
  const bed=f.invite('bed',a,b),other=f.invite('bed',c,d);
  f.ready(bed,a,b);
  f.server.saved(a,bed,true);
  assert.equal(a.arcLock,bed);
  f.server.saved({...b},bed,true);
  f.server.saved(b,other,true);
  assert.equal(f.server.matches.length,0);
  a.hp--;
  f.server.saved(b,bed,true);
  assert.equal(a.arcLock,null);
  assert.equal(f.server.matches.length,0);
  f.launch(other,c,d);
  const again=f.invite('bed',a,b);
  f.ready(again,a,b);
  f.server.saved(b,again,true);
  f.clock+=8000;
  f.server.saved(a,again,true);
  assert.equal(b.arcLock,null);
  assert.equal(f.server.matches.length,1);
  assert.ok(f.server.owns(d));
  const third=f.invite('bed',a,b);
  f.ms(15000);
  assert.equal(f.server.matches.length,1);
  f.send(a,'accept',{game:third});
  assert.match(last(a,'notice').message,/失效/);
});

test('A3 | same-mode concurrent games, socket takeover, observer departure and rematch',t=>{
  const f=fixture(t),[a,b,c,d,e,g]=f.players;
  f.enter('bed',a,b,e,g);
  f.enter('bed',c,d);
  f.ms(5000);
  const oldGame=c.game;
  const replacement=f.join(2);
  assert.ok(c.socket.ended);
  f.server.remove(c);
  f.send(c,'exit');
  assert.ok(f.server.owns(replacement));
  assert.equal(f.server.handover(c),false);
  assert.ok(f.server.handover(replacement));
  // Eliminate one player without eliminating their team.
  const first=f.match(a);
  first.teams.red.bed=false;first.players[0].hp=0;
  f.ms(50);
  assert.ok(first.players[0].out);
  f.drop(a);f.ms(100);
  assert.equal(first.paused,false);
  assert.equal(first.time,150);
  const other=f.match(replacement);
  other.time=899950;
  f.ms(50);
  assert.equal(other.stage,'result');
  assert.ok(other.rematch);
  f.send(replacement,'again');
  f.send(replacement,'again');
  f.send(g,'again',{game:oldGame});
  assert.deepEqual(other.votes,[replacement.arcId]);
  f.send(d,'again');
  const swapped=last(d,'state').data.id;
  assert.notEqual(swapped,oldGame);
  f.clock+=110;
  for(const player of [replacement,d])f.sync(player,swapped);
  assert.ok(f.match(d).players.every(p=>p.remaining===45000));
  assert.deepEqual(f.match(d).players.map(p=>p.team),['blue','red']);
  f.send(d,'exit',{game:oldGame});
  assert.equal(f.server.matches.length,2);
  assert.deepEqual(f.db.loadAll('world').map(m=>m.id).sort(),[swapped,a.game].sort());
  assert.ok(f.server.owns(b));
});

test('A3 | a rejected checkpoint pauses just that game, a database outage pauses all',t=>{
  const f=fixture(t),[a,b,c,d]=f.players;
  f.enter('bed',a,b);f.enter('journey',c,d);
  f.ms(5000);f.server.flush();
  f.db.db.exec("CREATE TEMP TRIGGER fault BEFORE INSERT ON live WHEN NEW.game='"+a.game+"' BEGIN SELECT RAISE(ABORT,'one'); END;");
  f.send(a,'action',{action:'buy',item:'cloud',seq:1});
  assert.ok(last(a,'hold'));
  assert.equal(last(a,'ack'),undefined);
  assert.equal(last(c,'hold'),undefined);
  f.ms(1000);
  assert.equal(f.match(a).time,0);
  assert.equal(f.match(c).time,1000);
  f.db.db.exec('DROP TRIGGER fault');
  f.ms(500);
  assert.equal(last(a,'state').full,true);
  assert.equal(f.match(a).players[0].seq,0);
  f.server.flush();
  const before=f.server.matches.map(m=>m.time);
  f.db.db.exec('PRAGMA query_only=ON');
  f.send(c,'action',{action:'skill',seq:1});
  for(const peer of [a,b,c,d])assert.ok(last(peer,'hold'));
  f.ms(1900);
  assert.deepEqual(f.server.matches.map(m=>m.time),before);
  f.db.db.exec('PRAGMA query_only=OFF');
  f.ms(1100);
  for(const peer of [a,b,c,d])assert.equal(last(peer,'state').full,true);
  f.ms(100);
  assert.deepEqual(f.server.matches.map(m=>m.time),before.map(n=>n+100));
});

test('A3 | simultaneous persisted matches rehydrate independently, only the missing one aborts',t=>{
  const f=fixture(t),[a,b,c,d]=f.players;
  f.enter('bed',a,b);f.enter('journey',c,d);
  f.ms(5250);f.server.flush();
  f.restart();
  const back=f.join(0),party=f.join(2);
  f.join(3);
  assert.equal(back.game,a.game);
  assert.equal(party.game,c.game);
  assert.equal(f.server.matches.length,2);
  f.ms(3000);
  assert.equal(f.match(back).paused,true);
  assert.equal(f.match(party).paused,false);
  f.ms(42000);
  assert.ok(f.match(back).result.abort);
  assert.equal(f.match(back).players[0].remaining,45000);
  assert.ok(f.match(party).time>40000);
  assert.equal(f.db.stats('world',b.arcId).recent[0].label,'已中止');
  f.send(back,'exit');
  assert.deepEqual(f.db.loadAll('world').map(m=>m.id),[party.game]);
});

test('A3 | initial network latency is free, only one grace period, repeated drops charge real time',t=>{
  const f=fixture(t),[a,b]=f.players;
  const id=f.invite('bed',a,b);
  f.ready(id,a,b);
  f.server.saved(a,id,true);
  f.server.saved(b,id,true);
  const game=f.server.match;
  f.clock+=4;f.sync(a,game.id);
  f.clock+=200;f.sync(b,game.id);
  assert.deepEqual(game.players.map(p=>p.remaining),[45000,45000]);
  f.drop(a);
  f.clock+=1050;
  const next=f.join(0);
  assert.equal(game.players[0].remaining,43950);
  f.drop(next);
  f.clock+=380;
  f.join(0);
  assert.equal(game.players[0].remaining,43570);
});

test('A3 | restart deadline wins a sync tie and the 3s countdown starts at the last timely sync',t=>{
  const f=fixture(t),[a,b,c,d]=f.players;
  f.enter('bed',a,b);f.enter('bed',c,d);
  f.ms(5000);f.server.flush();f.restart();
  const onTime=f.join(0),late=f.join(2);
  f.ms(44950);
  f.clock+=49;
  f.join(1);
  f.clock++;
  f.join(3); // The interval has not fired yet at 45 seconds.
  assert.ok(f.match(late).result.abort);
  f.ms(2998);
  assert.ok(f.match(onTime).paused);
  f.ms(1);
  assert.equal(f.match(onTime).paused,false);
  assert.equal(f.match(onTime).time,0);
});

test('B1 — practice reserves human seats only, all formats survive a simultaneous restart',t=>{
  const f=fixture(t);
  for(const [i,practice] of ['solo','ally','duo'].entries()){
    const members=[f.join(10+i)];
    if(practice==='duo')members.push(f.join(30));
    const [a,b]=members;
    f.send(a,'create',{mode:'bed',practice,size:i?2:1,difficulty:'normal',others:b?[b.arcId]:[]});
    const table=last(a,'lobby').table;
    assert.ok(table.players.every(p=>p.team==='red'));
    f.launch(table.id,...members);
    const m=f.match(a);
    assert.equal(m.players.filter(q=>q.bot).length,[1,3,2][i]);
    assert.equal(Object.keys(m.origin).length,members.length);
    assert.ok(m.players.filter(q=>!q.bot).every(q=>q.team==='red'));
  }
  f.ms(6400);
  for(const m of f.server.matches)assert.ok(m.players.some(q=>q.ai)&&!m.paused&&m.time>0);
  f.restart();
  const a=f.join(10),b=f.join(11),c=f.join(12);
  f.ms(4200);
  assert.equal(f.match(c).paused,true);
  for(const q of [a,b])assert.ok(!f.match(q).paused&&f.match(q).players.every(p=>p.online));
  f.join(30);f.ms(3200);assert.ok(!f.match(c).paused);
  const before=f.match(b).time;
  f.drop(b);f.ms(2100);
  assert.equal(f.server.matches.find(m=>m.id===b.game).time,before);
  const again=f.join(11);f.ms(3300);assert.equal(f.match(again).players.length,4);
  f.send(again,'exit');f.ms(500);assert.ok(!f.match(again));
});

test('B1 — invalid practice requests never create a seat or a bot for a missing human',t=>{
  const f=fixture(t),a=f.join(0);
  for(const [practice,difficulty] of [['duo','hard'],['solo','god'],['unknown','easy'],['ally','normal']]){
    f.send(a,'create',{mode:'bed',practice,difficulty,size:1,others:[]});
    assert.match(last(a,'notice').message,/人数|练习/);
  }
  assert.equal(f.server.active,false);
});

test('B3 — shop receipt survives five identical packets and a cold restart',t=>{
  const f=fixture(t),a=f.join(0),b=f.join(1);
  f.enter('bed',a,b);f.ms(5100);
  const seat=c=>f.match(c).players.find(p=>p.id===c.arcId);
  const p=seat(a);
  Object.assign(p,{x:-26,z:-4,y:.5});
  p.bag.iron=8;
  const buy={action:'buy',item:'cloud',seq:1,n:2};
  for(let i=0;i<5;i++){
    f.send(a,'action',buy);
    assert.ok(last(a,'ack').ok,last(a,'ack').message);
    assert.deepEqual([p.bag.iron,p.bag.cloud],[0,48]);
  }
  f.restart();
  const c=f.join(0);f.join(1);f.ms(3100);
  f.send(c,'action',buy);
  assert.ok(last(c,'ack').ok);
  assert.deepEqual([seat(c).bag.iron,seat(c).bag.cloud],[0,48]);
  f.send(c,'action',{...buy,n:1});
  assert.equal(last(c,'ack').ok,false);
});

function startCampaign(t,stage=1,difficulty='normal'){
  const f=fixture(t),[a,b]=f.players;
  const prefix=n=>Array.from({length:n},(_,i)=>i+1);
  for(const p of [a,b]){
    const book={cleared:prefix(difficulty==='hard'?7:stage-1),hard:{cleared:prefix(stage-1)}};
    f.db.db.prepare('UPDATE seats SET progress=? WHERE id=?').run(JSON.stringify(book),p.arcId);
  }
  f.send(a,'create',{mode:'journey',others:[b.arcId],difficulty,chapter:0});
  const table=last(a,'lobby').table;assert.equal(table.chapter,stage);
  f.launch(table.id,a,b);
  f.ms(20000);
  const m=f.match(a);
  assert.equal(m.journey.phase,'fight');
  f.win=(seed=1)=>{
    // Fix this fixture's branch for legacy immediate retry tests. Separate
    // cases exercise the encounter, timeout and recovery with a hit seed.
    m.journey.seed=seed;
    // Only the final tick is synthetic. Whole boss runs use movement and weapons in CoopPlay.
    m.journey.boss.hp=0;m.journey.boss.phase=3;
    f.ms(50);assert.equal(m.journey.phase,'cleared');
    f.ms(100);
  };
  f.order=(c,action,seq,target)=>{f.send(c,'action',{seq,action,target});return last(c,'ack');};
  return {f,a,b,m};
}

for(const stage of [1,7])for(const difficulty of ['normal','hard']){
  test('C4 — reconnect before victory preserves the grant at '+difficulty+' '+stage,t=>{
    const {f,a,b,m}=startCampaign(t,stage,difficulty);
    f.drop(b);f.ms(1000);
    const c=f.join(1);
    assert.equal(m.players[1].remaining,44000);assert.ok(m.players[1].eligible);
    f.win();
    assert.deepEqual(m.journey.awards.map(x=>x.id),[a.arcId,c.arcId]);
    // Synthetic completion before a special move cannot award the challenge star.
    assert.equal(f.db.stats('world',c.arcId).recent[0].stars,2);
    assert.equal(f.db.stats('world',c.arcId).recent[0].group,'journey-2'+(difficulty==='hard'?'-hard':''));
    assert.equal(m.stage,'play');
    f.order(a,'retry',1);assert.equal(m.journey.attempt,2);
    f.order(c,'retry',1);assert.equal(m.journey.attempt,2);
    assert.equal(m.players[1].remaining,45000);
  });

  test('C4 — missed '+difficulty+' '+stage+' can be repeated by the party, reports kept per attempt',t=>{
    const {f,a,b,m}=startCampaign(t,stage,difficulty);
    f.drop(b);f.ms(1000);f.win();
    assert.deepEqual(m.journey.awards.map(x=>x.id),[a.arcId]);
    assert.equal(f.order(a,'retry',1).ok,false);
    const c=f.join(1);f.ms(200);
    const reply=f.order(a,'next',2);assert.equal(reply.ok,false);
    if(stage===1)assert.match(reply.message,/玩家1.*未解锁/);
    f.ms(100);
    assert.equal(f.order(a,'retry',3).ok,true);
    assert.equal(f.order(a,'retry',3).ok,true);
    assert.equal(m.journey.attempt,2);
    f.ms(15000);f.win();
    assert.deepEqual(m.journey.awards.map(x=>x.id),[c.arcId]);
    assert.equal(m.journey.stage,stage);
    const count=()=>f.db.db.prepare('SELECT count(*) n FROM first_awards').get().n;
    const n=count();assert.ok(n>=2);
    f.server.flush();f.server.flush();
    assert.equal(count(),n);
    for(const p of [a,c]){
      const rows=f.db.stats('world',p.arcId).recent;
      assert.equal(rows.length,2);
      assert.equal(rows.filter(r=>r.rewards.length===1).length,1);
    }
    f.send(a,'finish');
    assert.equal(m.stage,'result');
    assert.equal(f.db.stats('world',c.arcId).recent.length,2);
  });
}

test('C4 — leader handover, cumulative disconnect budget, all missing freeze and expiry wins the tie',t=>{
  const {f,a,b,m}=startCampaign(t);
  assert.ok(f.order(a,'handover',1,b.arcId).ok);
  assert.equal(m.leader,b.arcId);
  f.drop(b);assert.equal(m.leader,a.arcId);
  f.ms(1000);f.drop(a);const clock=m.time;
  f.ms(5000);assert.equal(m.time,clock);
  const c=f.join(0),d=f.join(1);
  f.ms(3000);assert.equal(m.time,clock);
  assert.equal(m.players[1].remaining,39000);
  assert.equal(m.leader,c.arcId);
  f.drop(d);f.ms(500);const e=f.join(1);
  assert.equal(m.players[1].remaining,38500);
  f.drop(e);
  // Simultaneous expiry and last hit. Advance the wall clock without
  // simulating the final combat step until the exact grace deadline.
  f.clock+=38500;m.journey.boss.hp=0;
  f.server.tick();assert.ok(m.players[1].left);
  assert.equal(m.players[1].remaining,0);
  f.ms(100);assert.deepEqual(m.journey.awards.map(q=>q.id),[c.arcId]);
  assert.equal(f.db.seat('world',owner(1)).progress.cleared.length,0);
});

test('C4 — a locked friend blocks hard mode and the roster is checked again after saves',t=>{
  const f=fixture(t),[a,b]=f.players;
  const update=(c,cleared)=>f.db.db.prepare('UPDATE seats SET progress=? WHERE id=?').run(JSON.stringify({cleared}),c.arcId);
  update(a,[1,2,3,4,5,6,7]);
  const choose={mode:'journey',others:[b.arcId],difficulty:'hard'};
  f.send(a,'create',choose);assert.match(last(a,'notice').message,/未解锁/);
  update(b,[1,2,3,4,5,6,7]);f.send(a,'create',choose);
  const tId=last(a,'lobby').table.id;
  f.ready(tId,a,b);
  update(b,[]);f.server.saved(a,tId,true);f.server.saved(b,tId,true);
  assert.equal(f.server.match,null);
  assert.match(last(a,'cancel').message,/进度变化/);
});

test('C4 — separate absence budgets survive an all-offline freeze',t=>{
  const {f,a,b,m}=startCampaign(t);
  f.drop(b);f.ms(5000);f.drop(a);
  const clock=m.time;
  f.ms(40000);
  assert.equal(m.players[1].left,true);
  assert.equal(m.players[0].remaining,5000);
  assert.equal(m.time,clock);
  const again=f.join(0);assert.equal(f.match(again).id,m.id);
  f.ms(3100);assert.ok(m.time>clock);
});

test('P0 | practice rematch requires every human, valid origin and fresh equipment',t=>{
  const f=fixture(t);
  for(const [i,practice] of ['solo','ally','duo'].entries()){
    const a=f.join(10+i),b=practice==='duo'?f.join(30):null;
    const humans=b?[a,b]:[a];
    f.send(a,'create',{mode:'bed',practice,size:i?2:1,difficulty:'easy',others:b?[b.arcId]:[]});
    const old=f.launch(last(a,'lobby').table.id,...humans);
    f.ms(5200);
    const m=f.match(a);
    m.players[0].bag.iron=71;m.players[0].armor=2;
    m.time=899950;f.ms(50);
    assert.ok(m.canRetryPractice&&!m.rematch);
    f.send(a,'retryPractice');
    if(b){
      f.send(a,'retryPractice');
      assert.deepEqual(m.votes,[a.arcId]);
      assert.equal(f.match(a).id,old);
      f.send(b,'retryPractice');
    }
    const id=last(a,'state').data.id;
    assert.notEqual(id,old);
    for(const q of humans)f.sync(q,id);
    const next=f.match(a);
    assert.equal(next.practice,practice);
    assert.equal(next.difficulty,'easy');
    assert.equal(next.players.length,i?4:2);
    assert.equal(next.players[0].bag.iron,0);
    assert.equal(next.players[0].bag.cloud,16);
    assert.equal(next.players[0].seq,0);
    assert.deepEqual(next.origin,m.origin);
    f.send(a,'retryPractice',{game:old});
    assert.equal(f.match(a).id,id);
  }
});

test('P0 | a missing save or end of the 15 s window blocks practice rematch',t=>{
  const f=fixture(t);
  for(const i of [0,1]){
    const a=f.players[i];
    f.send(a,'create',{mode:'bed',practice:'solo',size:1,difficulty:'hard',others:[]});
    const id=f.launch(last(a,'lobby').table.id,a);
    f.ms(5200);
    const m=f.match(a);m.time=899950;f.ms(50);
    if(!i)f.room.profiles.delete(a.saveSession.profileKey);
    else f.clock=m.returnAt;
    f.send(a,'retryPractice');
    assert.equal(f.match(a).id,id);
    assert.deepEqual(m.votes,[]);
  }
});

test('P0 | journey preparation shortens once, cancels readiness on gear change and freezes offline',t=>{
  const f=fixture(t),[a,b]=f.players;
  f.enter('journey',a,b);f.ms(5200);
  const m=f.match(a),s=m.journey;
  const vote=(c,seq,action='prepareNow')=>f.send(c,'action',{seq,action,target:''});
  vote(a,1);vote(a,1);
  assert.deepEqual(s.readyIds,[a.arcId]);assert.equal(s.until,15000);
  f.ms(100);vote(a,2,'equip');
  assert.deepEqual(s.readyIds,[]);
  f.ms(100);vote(b,1);
  f.drop(a);f.ms(2500);assert.equal(s.until,15000);
  const back=f.join(0);f.ms(3300);
  vote(back,3);
  assert.equal(s.until,m.time+2000);
  const deadline=s.until;
  f.ms(200);
  vote(b,2,'equip');assert.equal(last(b,'ack').ok,false);
  vote(back,4);assert.equal(s.until,deadline);
  f.ms(1750);assert.equal(s.phase,'prepare');
  f.ms(50);assert.equal(s.phase,'fight');assert.equal(s.startedAt,deadline);
  assert.equal(s.boss.castAt,s.startedAt+8000);
  f.ms(200);vote(b,3);assert.equal(s.startedAt,deadline);
});

test('P0 | solo journey can start early, normal deadline still works',t=>{
  const f=fixture(t),[a,b]=f.players;
  for(const c of [a,b])f.enter('journey',c);
  f.ms(5200);f.send(a,'action',{seq:1,action:'prepareNow'});
  f.ms(2000);
  assert.equal(f.match(a).journey.phase,'fight');
  assert.equal(f.match(b).journey.phase,'prepare');
  f.ms(13000);
  assert.equal(f.match(b).journey.startedAt,15000);
});

test('P0 | bed last elimination gives both clients their own report',t=>{
  const f=fixture(t),[a,b]=f.players;
  f.enter('bed',a,b);f.ms(5200);
  const m=f.match(a);
  m.teams.blue.bed=false;m.players[1].hp=0;f.ms(50);
  for(const [c,label,reason] of [[a,'获胜','对方全员出局'],[b,'战败','我方全员出局']]){
    const r=last(c,'state').data.report;
    assert.deepEqual([r.label,r.reason,r.cause],[label,reason,'elimination']);
  }
});

for(const mapId of ['palace','rainbow','ring'])for(const variant of ['classic','magic'])for(const size of [1,2]){
  test('P1 | fixed map and personal duties survive launch and rematch '+[mapId,variant,size].join(' '),t=>{
    const f=fixture(t),group=f.players.slice(0,size*2),[a,b]=group;
    f.send(a,'create',{mode:'bed',mapChoice:mapId,variant,size,others:group.slice(1).map(c=>c.arcId)});
    const table=last(a,'lobby').table,game=table.id;
    for(const c of group.slice(1)){
      assert.equal(last(c,'lobby').table.mapId,mapId);
      f.send(c,'accept',{game});
    }
    f.send(a,'duty',{game,target:'guard'});
    f.send(a,'ready',{game});
    f.send(a,'duty',{game,target:'builder'});
    assert.equal(last(a,'lobby').table.players[0].ready,false);
    f.send(b,'duty',{game,target:'builder'});
    f.send(b,'duty',{game,target:'__proto__'});
    assert.match(last(b,'notice').message,/无效/);
    for(const c of group)f.send(c,'ready',{game});
    for(const c of group)f.server.saved(c,game,true);
    const id=last(a,'state').data.id;
    for(const c of group){
      f.sync(c,id);
      assert.equal(last(c,'state').data.mapId,mapId);
      assert.equal(last(c,'state').data.mapVersion,1);
    }
    const m=f.match(a);
    assert.equal(m.variant,variant);assert.equal(m.mapId,mapId);
    assert.deepEqual(m.players.map(p=>p.bag.cloud),size===2?[20,20,16,16]:[20,20]);
    f.ms(5100);
    f.send(a,'duty',{target:'raider'});
    assert.equal(m.players[0].duty,'builder');
    m.time=899950;f.ms(50);
    for(const c of group)f.send(c,'again');
    const next=last(b,'state').data;
    assert.notEqual(next.id,id);
    assert.equal(next.mapId,mapId);
    assert.equal(next.me.team,'red');
    assert.equal(next.me.duty,'builder');
    assert.equal(next.me.bag.cloud,20);
  });
}

test('P1 | first easy practice stays on palace and does not advance on a cancelled invite',t=>{
  const f=fixture(t),[a]=f.players;
  const open=c=>{
    f.send(c,'create',{mode:'bed',practice:'solo',size:1,difficulty:'easy',others:[],mapChoice:'ring'});
    return last(c,'lobby').table;
  };
  const t1=open(a);
  assert.equal(t1.mapId,'palace');f.send(a,'cancel',{game:t1.id});
  const t2=open(a);assert.equal(t2.intro,true);f.launch(t2.id,a);
  assert.equal(f.match(a).players[0].duty,'');
  f.send(a,'exit');f.restart();
  const back=f.join(0);
  assert.equal(open(back).mapId,'ring');
});

test('P1 | simultaneous maps, placements and last rush persist without a reroll at reconnect or restart',t=>{
  const f=fixture(t);
  const host=(i,mapChoice)=>{
    const [a,b]=f.players.slice(i,i+2);
    f.send(a,'create',{mode:'bed',mapChoice,size:1,others:[b.arcId]});
    const t=last(a,'lobby').table;
    f.launch(t.id,a,b);
    assert.equal(f.match(a).mapId,t.mapId);
    return f.match(a);
  };
  const rows=[host(0,'rainbow'),host(2,'ring'),host(4,'random')];
  f.ms(5300);
  for(const [index,m] of rows.entries()){
    m.time=89950;m.blocks['-19,0,'+index]='cloud';
  }
  f.ms(50);
  const saved=rows.map(m=>JSON.parse(JSON.stringify([m.id,m.mapId,m.blocks,m.rush])));
  assert.ok(rows.every(m=>m.rush));
  const transfer=f.join(2);
  assert.equal(last(transfer,'state').data.mapId,'ring');
  assert.deepEqual(f.match(transfer).blocks,rows[1].blocks);
  f.restart();
  for(const i of [0,1,2]){
    const c=f.join(i*2);f.join(i*2+1);
    const m=f.match(c);
    assert.deepEqual(JSON.parse(JSON.stringify([m.id,m.mapId,m.blocks,m.rush])),saved[i]);
  }
});

test('P1 | only the server chooses a random map and rematch draws again',t=>{
  const f=fixture(t),[a,b]=f.players;
  f.send(a,'create',{mode:'bed',size:1,mapChoice:'unknown',others:[b.arcId]});
  assert.match(last(a,'notice').message,/地图/);
  const roll=t.mock.method(Math,'random',()=>.34);
  f.send(a,'create',{mode:'bed',size:1,mapId:'palace',others:[b.arcId]});
  const table=last(a,'lobby').table;
  assert.equal(table.mapId,'rainbow');
  f.launch(table.id,a,b);f.ms(5200);
  f.match(a).time=899950;f.ms(50);
  roll.mock.mockImplementation(()=>.9999);
  f.send(a,'again');f.send(b,'again');
  assert.equal(last(a,'state').data.mapId,'ring');
});

test('P1 | each ally sees their own best and receives the correct persisted attempt',t=>{
  const {f,a,b,m}=startCampaign(t);
  m.players[0].stats.deaths=1;
  f.win(); // boss dies before the first cast
  for(const [i,c] of [a,b].entries()){
    const expected=i+1;
    const row=f.db.stats('world',c.arcId).recent[0];
    assert.equal(row.stars,expected);
    assert.equal(row.starResult.challenge,false);
    assert.equal(row.starResult.clean,!!i);
    f.sync(c,m.id);
    const v=last(c,'state').data;
    assert.equal(v.journey.stars,expected);
    assert.equal(v.players[i].starResult.best,expected);
    assert.equal(v.players[1-i].starResult.best,undefined);
    assert.equal(v.players[1-i].starResult.stars,3-expected);
    assert.equal(v.players[1-i].progress,undefined);
    assert.equal(v.report.stars,expected);
  }
  f.order(a,'retry',1);
  assert.equal(m.journey.attempt,2);
  for(const p of m.players){
    assert.ok(!p.starResult);
    assert.equal(p.challenge.count,0);
  }
});

test('P1 | ore rush is visible to both teams then frozen and only issued once after recovery',t=>{
  const f=fixture(t),[a,b]=f.players;
  f.enter('bed',a,b);f.ms(5100);
  const m=f.match(a),mine=m.mines.find(s=>s.kind==='emerald');
  m.time=79950;mine.count=0;mine.nextAt=120000;
  f.ms(50);
  for(const p of [a,b]){
    f.sync(p,m.id);
    assert.deepEqual(last(p,'state').data.rush,{number:1,due:90000,issued:false,added:0});
  }
  f.drop(b);f.ms(8000);
  assert.equal(m.time,80000);
  const peer=f.join(1);f.ms(3000);f.ms(9950);
  assert.equal(mine.count,0);
  f.ms(50);
  assert.equal(mine.count,2);assert.equal(m.rush.added,2);
  f.sync(peer,m.id);assert.ok(last(peer,'state').data.rush.issued);
  f.restart();
  const c=f.join(0);f.join(1);f.ms(3300);
  assert.equal(f.match(c).mines.find(s=>s.kind==='emerald').count,2);
});

test('P2 | recorded encounter survives a restart and blocks early retry, choice timeout releases both players',t=>{
  const {f,a,b,m}=startCampaign(t);
  f.win(7);
  assert.ok(m.journey.wander.until);
  assert.ok(!f.order(a,'retry',1).ok);
  f.send(b,'finish');f.send(a,'finish');assert.equal(m.stage,'play');
  f.ms(100);
  assert.ok(f.order(a,'blessing',2,'energy').ok);
  const deadline=m.journey.wander.until;
  f.server.flush();f.restart();
  const c=f.join(0),d=f.join(1);
  f.ms(3450);
  const match=f.match(d);
  assert.equal(match.journey.wander.until,deadline);
  f.sync(c,match.id);
  const state=last(c,'state').data;
  assert.equal(state.me.blessing,'energy');
  assert.equal(state.me.growth.sand,1);
  assert.ok(state.players.every(p=>!p.growth&&!p.blessing));
  f.ms(10000);
  assert.equal(match.players[1].blessing,'skip');
  assert.equal(match.journey.wander.until,0);
  assert.equal(f.db.growth('world',c.arcId).sand,1);
  f.send(c,'action',{action:'next',seq:3});
  f.ms(15000);
  assert.equal(match.players[0].energy,20);
  assert.equal(match.players[0].blessing,undefined);
});

const seven={cleared:[1,2,3,4,5,6,7],stars:{1:3}};
function unlock(f,c,record=seven){
  f.db.db.prepare('UPDATE seats SET progress=? WHERE id=?').run(JSON.stringify(record),c.arcId);
}
function launchFloors(f,a,b){
  for(const peer of [a,b])unlock(f,peer);
  f.send(a,'create',{mode:'journey',others:[b.arcId],endlessStart:1});
  const table=last(a,'lobby').table;
  assert.equal(table.endlessStart,1);
  f.launch(table.id,a,b);f.ms(20000);
  return f.match(a);
}
test('P2 | minimum floor qualification checked on invitation and again after the two saves',t=>{
  const f=fixture(t),[a,b]=f.players;
  const invite=endlessStart=>f.send(a,'create',{mode:'journey',others:[b.arcId],endlessStart});
  unlock(f,a);
  invite(1);assert.match(last(a,'notice').message,/全队/);
  unlock(f,b);
  f.db.db.prepare('INSERT INTO endless_board VALUES(?,?,?,?,?,?)').run('world',a.arcId,1,'A',11,50000);
  for(const n of [6,11,2,-1,'1']){
    invite(n);assert.equal(f.server.active,false);
    assert.match(last(a,'notice').message,/全队/);
  }
  f.db.db.prepare('INSERT INTO endless_board VALUES(?,?,?,?,?,?)').run('world',b.arcId,2,'B',5,31000);
  invite(11);assert.equal(f.server.active,false);
  invite(6);
  const id=last(a,'lobby').table.id;
  f.ready(id,a,b);f.server.saved(a,id,true);
  unlock(f,b,{cleared:[1,2,3,4,5,6]});
  f.server.saved(b,id,true);
  assert.match(last(a,'cancel').message,/资格变化/);
  assert.equal(f.server.active,false);
  assert.equal(f.db.load('world'),null);
});
test('P2 | storage failure rolls back floor, board and choices together, then recovers, pauses and ends the party',t=>{
  const f=fixture(t),[a,b]=f.players;
  const m=launchFloors(f,a,b),db=f.db.db;
  const stars=()=>f.db.seat('world',owner(0)).progress;
  const board=()=>f.db.stats('world',a.arcId).endless;
  f.server.flush();
  db.exec("CREATE TRIGGER refuse BEFORE INSERT ON endless_board BEGIN SELECT RAISE(ABORT,'full'); END");
  m.journey.mobs=[];f.ms(50);
  assert.ok(last(a,'hold'));
  assert.deepEqual(board(),{});
  assert.equal(f.db.load('world').endless.completed,0);
  db.exec('DROP TRIGGER refuse');
  f.ms(1550);
  const restored=f.match(a);
  restored.journey.mobs=[];f.ms(100);
  assert.equal(board()[2].find(r=>r.self).floor,1);
  for(const c of [a,b])f.send(c,'action',{action:'endlessNext',seq:1});
  f.ms(2250);
  assert.equal(restored.endless.floor,2);
  f.drop(b);f.ms(2500);
  assert.ok(restored.paused);
  const frozen=restored.time;
  f.ms(1250);assert.equal(restored.time,frozen);
  const other=f.join(1);f.ms(3500);assert.ok(!restored.paused);
  f.send(other,'exit');
  assert.equal(restored.stage,'result');
  assert.equal(board()[2][0].floor,1);
  assert.deepEqual(stars(),seven);
  assert.equal(f.db.growth('world',a.arcId).sand,0);
  assert.equal(f.db.stats('world',a.arcId).recent.length,0);
});
test('P2 | unselected party members default to heal, replay cannot change a confirmed gift, timeout ends run',t=>{
  const f=fixture(t),[a,b]=f.players;
  const m=launchFloors(f,a,b);
  Object.assign(m.endless,{floor:5,boss:true,completed:4});
  m.journey.boss.hp=0;m.players[1].hp=30;
  f.ms(50);
  assert.equal(m.endless.completed,5);
  f.send(a,'action',{action:'endlessPick',target:'shield',seq:1});
  f.ms(150);
  f.sync(b,m.id);
  assert.equal(last(b,'state').data.endless.choices[a.arcId],true);
  f.ms(10000);
  assert.equal(m.players[1].hp,60);
  assert.equal(m.endless.pickUntil,0);
  f.send(a,'action',{action:'endlessPick',target:'energy',seq:2});
  assert.equal(last(a,'ack').ok,false);
  f.drop(b);f.ms(45000);
  assert.equal(m.stage,'result');
  assert.equal(f.db.stats('world',a.arcId).endless[2][0].floor,5);
});

test('P4 A3 | practice seat is solo, scoped to unlocked chapters, never grants campaign credit',t=>{
  const f=fixture(t),[a,b]=f.players;
  const create=(options={})=>f.send(a,'create',{mode:'journey',chapter:1,others:[],dojo:'rock',...options});
  for(const options of [{others:[b.arcId]},{chapter:2,dojo:'charge'},{difficulty:'hard'},
    {dojo:'web'},{mode:'bed',size:1,others:[b.arcId]},{dojo:42},{dojo:null}]){
    create(options);assert.ok(last(a,'notice').message);assert.ok(!last(a,'lobby')?.table);
  }
  const before=f.db.seat('world',owner(0)).progress;
  const stats=f.db.stats('world',a.arcId);
  const world=structuredClone(f.room.profiles);
  create();
  const table=last(a,'lobby').table;
  assert.equal(table.dojo,'rock');
  const first=f.launch(table.id,a);
  const play=f.match(a);
  assert.equal(play.dojo,'rock');
  assert.equal(play.countdown,0);
  f.ms(6000);
  assert.equal(play.journey.phase,'failed');
  assert.equal(play.reports?.length||0,0);
  f.send(a,'finish');assert.equal(play.result,undefined);
  f.send(a,'action',{seq:1,action:'retry'});
  assert.equal(play.journey.attempt,2);
  f.ms(600);
  f.restart();
  const res=f.join(0);
  assert.equal(res.game,first);
  f.ms(12000);
  const restored=f.match(res);
  assert.equal(restored.dojo,'rock');
  assert.equal(restored.journey.phase,'failed');
  assert.deepEqual(f.db.seat('world',owner(0)).progress,before);
  assert.deepEqual(f.db.stats('world',res.arcId),stats);
  assert.deepEqual(f.room.profiles,world);
  f.send(res,'dojoReturn');
  const next=last(res,'state').data;
  assert.notEqual(next.id,first);assert.equal(next.dojo,undefined);
  f.sync(res,next.id);
  const story=f.match(res);
  assert.equal(story.journey.stage,1);
  assert.equal(story.journey.phase,'prepare');
  assert.equal(story.players[0].revives,2);
  f.ms(5000);
  f.send(res,'dojo',{move:'rock'});
  assert.equal(f.match(res),story);
  story.journey.phase='failed';
  f.send(res,'dojo',{move:'clone'});assert.equal(f.match(res),story);
  f.send(res,'dojo',{move:'rock'});
  const drill=last(res,'state').data;
  assert.equal(drill.dojo,'rock');assert.notEqual(drill.id,next.id);
  f.sync(res,drill.id);f.send(res,'exit',{lobby:true});
  assert.ok(last(res,'return'));assert.deepEqual(f.room.profiles,world);
});

test('P4 A3 | a failed co-op expedition cannot change the whole party to a single-seat drill',t=>{
  const f=fixture(t),[a,b]=f.players;
  f.enter('journey',a,b);f.ms(5100);
  const fight=f.match(a);
  fight.journey.phase='failed';
  f.send(a,'dojo',{move:'rock'});
  assert.match(last(a,'notice').message,/单人/);
  assert.equal(f.match(b),fight);
  assert.equal(fight.dojo,undefined);
});


test('P4 A3 | normal handshake latency is not a disconnect, but a lost seat still times out',t=>{
  const f=fixture(t),[a,b]=f.players;
  function pending(c){
    f.send(c,'create',{mode:'journey',chapter:1,others:[],dojo:'rock'});
    const id=last(c,'lobby').table.id;
    f.ready(id,c);f.server.saved(c,id,true);
    c.game=last(c,'state').data.id;
    return f.match(c);
  }
  const drill=pending(a),late=pending(b);
  f.ms(200);assert.equal(drill.time,0);assert.ok(!drill.paused);
  f.sync(a,a.game);f.ms(2200);
  assert.equal(drill.time,2200);
  assert.ok(drill.journey.warnings.length>0);
  assert.equal(drill.players[0].remaining,45000);
  f.ms(1700);
  assert.ok(late.paused);assert.equal(late.time,0);
  assert.equal(late.players[0].remaining,44900);
  f.ms(44900);assert.equal(late.result.abort,true);
});

function friendly(f,players,extra={}){
  const [a,...others]=players;
  f.send(a,'create',{mode:'bed',size:players.length/2,bestOf:3,mapChoice:'random',others:others.map(q=>q.arcId),...extra});
  const table=last(a,'lobby').table;
  assert.equal(table.bestOf,3);
  f.launch(table.id,...players);
  const m=f.match(a);assert.equal(m.mapId,table.mapId);
  f.ms(5050);return m;
}
function eliminate(f,m,team){
  m.teams[team].bed=false;
  for(const p of m.players)if(p.team===team)p.hp=0;
  f.ms(50);
}
test('B1 | 2v2 series locks map and seats across a restart, pause, ready replay and 2-1 settlement',t=>{
  const f=fixture(t),seats=f.players.slice(0,4);
  const m=friendly(f,seats);
  eliminate(f,m,'blue');
  assert.equal(m.stage,'interval');assert.equal(m.series.wait,10000);
  for(const p of seats){
    const v=last(p,'state').data;
    assert.equal(v.series.mine,v.me.team==='red'?1:0);
    assert.equal(v.series.theirs,1-v.series.mine);
  }
  f.send(seats[0],'seriesReady');f.send(seats[0],'seriesReady');
  assert.equal(m.series.ready.length,1);
  f.drop(seats[1]);f.ms(2000);assert.ok(m.paused);assert.equal(m.series.wait,10000);
  f.restart();const fresh=seats.map((_,i)=>f.join(i));
  f.ms(3200);const restored=f.match(fresh[0]);
  assert.equal(restored.stage,'interval');
  assert.equal(restored.series.rounds.length,1);
  for(const q of fresh)f.send(q,'seriesReady');
  function arrive(){
    const id=last(fresh[0],'state').data.id;
    for(const q of fresh){
      assert.equal(last(q,'state').data.id,id);f.sync(q,id);
    }
    const g=f.match(fresh[0]);
    assert.equal(g.mapId,m.mapId);assert.equal(f.db.loadAll('world').length,1);
    f.ms(5050);return g;
  }
  const second=arrive();
  assert.notEqual(second.id,m.id);
  assert.equal(second.players[0].team,'blue');
  assert.equal(second.series.round,2);
  f.send(fresh[0],'exit',{game:m.id});
  assert.equal(second.stage,'play');
  eliminate(f,second,'blue');
  f.ms(9999);assert.equal(second.stage,'interval');assert.equal(second.series.wait,1);
  f.ms(1);const third=arrive();assert.equal(third.series.round,3);
  eliminate(f,third,'blue');
  assert.equal(third.stage,'result');assert.equal(third.result.winner,'red');
  assert.equal(third.rematch,false);
  f.db.save('world',third,{finish:true});
  for(const q of fresh){
    const s=f.db.stats('world',q.arcId);
    assert.equal(s.recent.length,0);assert.equal(s.wins,0);
    assert.equal(s.friendly.length,1);assert.equal(s.friendly[0].rounds.length,3);
    assert.equal(s.friendly[0].mvp.length,4);
  }
  assert.equal(f.db.db.prepare('SELECT COUNT(*) n FROM daily').get().n,0);
});
test('B1 | even a spectator leaving forfeits the whole series and no MVP is awarded',t=>{
  const f=fixture(t),[a,b,c,d]=f.players;
  const m=friendly(f,[a,b,c,d]);
  m.teams.red.bed=false;m.players[0].hp=0;f.ms(50);
  assert.ok(m.players[0].out);
  f.send(a,'exit');assert.equal(m.result.winner,'blue');assert.ok(m.result.forfeit);
  assert.equal(m.series.mvp,undefined);assert.ok(last(a,'return'));
  assert.equal(f.db.stats('world',c.arcId).friendly[0].label,'战败');
});
test('B1 | interval disconnection uses the remaining 45s per round and simultaneous loss aborts',t=>{
  const f=fixture(t),[a,b,c,d]=f.players;
  const m=friendly(f,[a,b]);eliminate(f,m,'blue');
  f.drop(b);f.ms(44999);assert.equal(m.series.wait,10000);assert.ok(!m.result);
  f.ms(1);assert.equal(m.result.winner,'red');assert.ok(m.result.forfeit);
  const r=friendly(f,[c,d]);f.drop(c);f.drop(d);f.ms(45000);
  assert.ok(r.result.abort);assert.equal(r.series.mvp,undefined);
});
test('B1 | practice, journey and malformed best-of settings do not create a series',t=>{
  const f=fixture(t),[a,b]=f.players;
  for(const opts of [{bestOf:2},{bestOf:'3'},{mode:'journey'},{practice:'solo',difficulty:'easy',others:[]}]){
    f.send(a,'create',{mode:'bed',bestOf:3,size:1,others:[b.arcId],...opts});
    assert.match(last(a,'notice').message,/三局两胜/);
  }
});

test('B3 | old classic scores cannot qualify for 奇策 practice, two private drafts restore at the same time',t=>{
  const f=fixture(t),[a,b]=f.players;
  for(const q of [a,b]){
    unlock(f,q);
    f.db.db.prepare('INSERT INTO endless_board VALUES(?,?,?,?,?,?)').run('world',q.arcId,1,'old',14,12000);
  }
  const create=(strategy=true)=>f.send(a,'create',{mode:'journey',others:[b.arcId],endlessStart:11,strategy});
  create();assert.match(last(a,'notice').message,/无尽/);
  f.send(a,'lobby');const waiting=last(a,'lobby');
  assert.equal(waiting.endlessStart,11);assert.equal(waiting.strategyStart,1);
  for(const q of [a,b]){
    f.db.db.prepare('INSERT INTO strategy_board VALUES(?,?,?,?,?,?)').run('world',q.arcId,2,'fresh',10,9000);
  }
  create();f.launch(last(a,'lobby').table.id,a,b);
  f.ms(5500);
  const g=f.match(a),draft=structuredClone(g.players[0].boonPick);
  assert.equal(g.endless.boonUntil-g.time,14500);assert.equal(draft.floor,5);
  f.send(a,'action',{seq:1,action:'endlessNext'});assert.equal(last(a,'ack').ok,false);
  f.ms(100);f.send(a,'action',{seq:2,action:'endlessBoon',target:'5-'+draft.options[1]});
  assert.ok(last(a,'ack').ok);assert.deepEqual(g.players[0].boons,[draft.options[1]]);
  const second=structuredClone(g.players[1].boonPick);
  f.restart();
  const x=f.join(0),y=f.join(1);
  const restored=f.match(x);
  assert.deepEqual(restored.players[0].boons,[draft.options[1]]);
  assert.deepEqual(restored.players[1].boonPick,second);
  assert.ok(last(y,'state').data.players.every(q=>!q.boonPick&&!q.boons));
  f.ms(3000);f.ms(restored.endless.boonUntil-restored.time);
  assert.equal(restored.players[0].boonPick.floor,10);
  assert.deepEqual(restored.players[1].boons,[second.options[0]]);
  f.send(x,'action',{seq:3,action:'endlessBoon',target:'5-'+draft.options[0]});
  assert.equal(last(x,'ack').ok,false);
  f.ms(15000);
  assert.equal(restored.endless.boonUntil,0);assert.equal(restored.players[1].boons.length,2);
  assert.equal(restored.journey.phase,'prepare');assert.equal(restored.journey.until-restored.time,15000);
  f.send(x,'exit');
  for(const p of restored.players)assert.deepEqual(p.boons,[]);
  const records=f.db.growth('world',a.arcId);
  assert.equal(records.endlessBest[1].floor,14);assert.equal(records.strategyBest[2].floor,10);
});
test('B3 | boss supply then strategy, lockout, pause, recovery, records and simultaneous timeout',t=>{
  const f=fixture(t),[a,b]=f.players;
  for(const q of [a,b])unlock(f,q);
  f.send(a,'create',{mode:'journey',endlessStart:1,strategy:true,others:[b.arcId]});
  f.launch(last(a,'lobby').table.id,a,b);f.ms(20000);
  const m=f.match(a);
  Object.assign(m.endless,{floor:5,boss:true,completed:4});
  m.journey.boss.hp=0;f.ms(50);
  assert.equal(m.endless.pickUntil,m.time+10000);
  assert.ok(!m.endless.boonUntil);
  f.send(a,'action',{action:'endlessPick',target:'shield',seq:1});
  f.ms(200);f.send(a,'action',{action:'endlessNext',seq:2});
  assert.equal(last(a,'ack').ok,false);
  f.ms(9800);assert.equal(m.endless.boonUntil,m.time+15000);
  const t0=m.time;
  const offers=m.players.map(p=>p.boonPick.options.slice());
  f.drop(b);f.ms(8000);assert.equal(m.time,t0);
  const y=f.join(1);f.ms(3000);f.ms(14999);
  assert.equal(m.players[1].boons.length,0);
  f.send(a,'action',{action:'endlessBoon',target:'5-'+offers[0][2],seq:3});
  f.ms(1);f.send(y,'action',{action:'endlessBoon',target:'5-'+offers[1][2],seq:1});
  assert.equal(last(y,'ack').ok,false);
  assert.deepEqual(m.players.map(q=>q.boons),[[offers[0][2]],[offers[1][0]]]);
  const stats=f.db.stats('world',a.arcId);
  assert.deepEqual(stats.endless,{});assert.equal(stats.strategy[2][0].floor,5);
  assert.equal(f.db.unlockedFloor('world',a.arcId,seven,true),6);
  assert.equal(f.db.unlockedFloor('world',a.arcId,seven,false),1);
  assert.deepEqual(f.db.stats('another',a.arcId).strategy,{});
});


test('G2 A3 | leave failed co-op, choose a solo move, preserve world achievements and the original party',t=>{
  const f=fixture(t),[a,b]=f.players;
  f.room.quests={records:[[owner(0),{won:true,escorted:true,title:true,display:{cup:[20,12,3]}}]]};
  const before=structuredClone(f.room.quests);
  f.enter('journey',a,b);
  f.ms(20500);const party=f.match(a);
  party.journey.until=party.time+50;f.ms(50);
  assert.equal(party.journey.phase,'failed');
  f.send(a,'dojo',{move:'rock'});assert.equal(f.match(a),party);
  f.send(a,'exit');assert.ok(last(a,'return'));
  const back=f.join(0);f.send(back,'lobby');assert.ok(last(back,'lobby'));
  const stats=f.db.stats('world',back.arcId),growth=f.db.growth('world',back.arcId);
  f.send(back,'create',{mode:'journey',chapter:1,dojo:'rock',others:[]});
  f.launch(last(back,'lobby').table.id,back);
  f.ms(5000);
  assert.equal(f.match(back).dojo,'rock');assert.equal(f.match(b),party);
  assert.ok(!party.players[1].left&&party.players[1].online);
  f.send(back,'exit');assert.ok(last(back,'return'));
  assert.deepEqual(f.db.stats('world',back.arcId),stats);
  assert.deepEqual(f.db.growth('world',back.arcId),growth);
  assert.deepEqual(f.room.quests,before);
  assert.deepEqual(unlocks(f.room.quests.records[0][1]),{cup:true,flag:true,title:true});
});

const hallBook={cleared:[1,2,3,4,5,6,7],stars:{1:2,2:2,3:2,4:2,5:2,6:2,7:2}};
const hallRequest=(f,a,others=[],extra={})=>f.send(a,'create',{mode:'journey',secret:true,others:others.map(p=>p.arcId),...extra});
function openHall(f,...players){
  for(const c of players)unlock(f,c,hallBook);
  const [a,...others]=players;
  hallRequest(f,a,others);
  const t=last(a,'lobby').table;
  assert.equal(t.secret,true);assert.equal(t.chapter,7);
  f.launch(t.id,...players);
  f.ms(20000);
  return f.match(a);
}
test('P4 C2 | 13 ordinary stars, missing last clear, 14 stars and mixed teams reveal only readiness',t=>{
  const f=fixture(t),[a,b,c]=f.players;
  unlock(f,a,hallBook);
  unlock(f,b,{...hallBook,stars:{...hallBook.stars,7:1},hard:hallBook});
  unlock(f,c,{...hallBook,cleared:[1,2,3,4,5,6],stars:{...hallBook.stars,1:3,2:3}});
  f.send(a,'lobby');
  const peers=last(a,'lobby').players;
  for(const partner of [b,c]){
    const v=peers.find(p=>p.id===partner.arcId);
    assert.equal(v.hallOpen,false);
    for(const k of ['stars','cleared','honor','progress','title','total','need'])assert.ok(!(k in v));
    hallRequest(f,a,[partner]);
    const note=last(a,'notice').message;
    assert.match(note,/全员/);assert.doesNotMatch(note,/13|玩家/);
    assert.ok(!last(partner,'lobby'));
  }
  for(const extra of [{mode:'bed',size:1},{chapter:2},{strategy:true,endlessStart:1},{dojo:'rock'},{difficulty:'hard'},{secret:1}]){
    hallRequest(f,a,[],extra);
    assert.equal(f.server.active,false);
  }
  f.send(b,'cape',{worn:true});
  assert.match(last(b,'notice').message,/解锁/);
  unlock(f,b,hallBook);
  hallRequest(f,a,[b]);
  const invitation=last(b,'lobby').table;
  assert.equal(invitation.secret,true);
  f.send(a,'ready',{game:invitation.id});
  assert.equal(last(a,'save'),undefined);
  f.ready(invitation.id,a,b);
  unlock(f,b,seven);
  for(const q of [a,b])f.server.saved(q,invitation.id,true);
  assert.match(last(a,'cancel').message,/资格/);
  assert.equal(f.server.active,false);
  assert.equal(f.db.seat('world',owner(0)).restore,false);
});

test('P4 C2 | secret failure and consensual retry never touch mainline, wander, mirror, sand or leaderboards',t=>{
  const f=fixture(t),[a,b]=f.players;
  const prior=structuredClone(f.room.profiles);
  const m=openHall(f,a,b);
  const before=f.db.growth('world',a.arcId);
  assert.equal(m.journey.boss.hp,2000);
  m.journey.until=m.time+50;
  f.ms(50);
  assert.equal(m.journey.phase,'failed');
  assert.equal(f.db.honor('world',a.arcId),null);
  assert.equal(f.db.stats('world',a.arcId).thunder[0].winner,false);
  assert.equal(m.players[0].earnedStage,0);
  f.send(a,'dojo',{move:'rock'});
  assert.equal(f.match(a),m);
  for(const [i,action] of ['next','mirror','blessing','endlessNext','endlessPick'].entries()){
    f.ms(100);f.send(a,'action',{action,seq:i+1});
    assert.equal(last(a,'ack').ok,false);
  }
  for(const i of [6,6,7]){
    f.ms(100);f.send(a,'action',{action:'retry',seq:i});
    assert.equal(m.journey.attempt,1);
    assert.deepEqual(m.journey.retryIds,[a.arcId]);
  }
  f.send(b,'action',{action:'retry',seq:1});
  assert.equal(m.journey.attempt,2);
  assert.equal(m.journey.phase,'prepare');
  assert.equal(m.players[0].revives,2);
  f.ms(15000);m.journey.boss.hp=0;f.ms(50);
  assert.equal(m.journey.phase,'cleared');
  assert.equal(m.journey.wander,undefined);assert.equal(m.journey.mirror,undefined);
  assert.equal(m.journey.awards.length,2);
  assert.deepEqual(f.db.growth('world',a.arcId),before);
  for(const q of [a,b]){
    const stats=f.db.stats('world',q.arcId);
    assert.equal(stats.wins,0);
    assert.deepEqual(stats.recent,[]);
    assert.equal(stats.thunder.length,2);
    assert.equal(stats.thunder[0].rewards.length,1);
    assert.equal(last(q,'state').data.journey.awards.length,1);
    assert.equal(last(q,'state').data.report.winner,true);
    assert.equal(last(q,'state').data.me.progress.skin,'取经归来');
    assert.equal(last(q,'state').data.me.honor.title,'踏雷行者');
  }
  assert.deepEqual(f.room.profiles,prior);
  assert.deepEqual(f.db.seat('world',owner(0)).progress,hallBook);
  for(const table of ['first_awards','sand_receipts','endless_board','strategy_board','board','final']){
    assert.equal(f.db.db.prepare('SELECT count(*) n FROM '+table).get().n,0,table);
  }
});

test('P4 C2 | first reward, duplicate write, repeat victory and a new device retain one toggleable cape',t=>{
  const f=fixture(t),a=f.players[0],m=openHall(f,a);
  m.journey.boss.hp=0;f.ms(50);
  const same=structuredClone(m);
  for(let i=0;i<4;i++)f.db.save('world',same);
  assert.equal(f.db.stats('world',a.arcId).thunder.length,1);
  assert.equal(f.db.db.prepare('SELECT count(*) n FROM thunder_honor').get().n,1);
  f.restart();
  const next=f.join(0);f.ms(3500);
  const restored=f.match(next);
  assert.equal(restored.journey.phase,'cleared');
  assert.equal(restored.journey.awards.length,1);
  assert.equal(restored.players[0].honor.cape,'流云雷纹');
  f.send(next,'action',{action:'retry',seq:1});
  f.ms(15000);
  restored.journey.boss.hp=0;f.ms(50);
  assert.equal(restored.journey.phase,'cleared');
  assert.deepEqual(restored.journey.awards,[]);
  assert.equal(f.db.stats('world',next.arcId).thunder[0].rewards.length,0);
  assert.equal(f.db.stats('world',next.arcId).thunder.length,2);
  assert.equal(f.db.db.prepare('SELECT count(*) n FROM thunder_honor').get().n,1);
  f.send(next,'finish');f.send(next,'exit');
  const device=f.join(0);
  f.send(device,'lobby');
  assert.equal(last(device,'lobby').honor.worn,true);
  f.send(device,'cape',{worn:false});
  f.send(device,'cape',{worn:false});
  assert.equal(last(device,'lobby').honor.worn,false);
  assert.equal(last(device,'lobby').progress.skin,'取经归来');
  f.send(device,'history');
  assert.equal(last(device,'history').thunder.length,2);
  f.drop(device);
  const again=f.join(0);
  f.send(again,'lobby');
  assert.equal(last(again,'lobby').honor.worn,false);
  assert.equal(f.db.honor('elsewhere',again.arcId),null);
  f.send(again,'cape',{worn:true});
  f.send(again,'create',{mode:'journey',chapter:1,others:[]});
  f.launch(last(again,'lobby').table.id,again);
  const me=last(again,'state').data.me;
  assert.equal(me.wearCape,true);
  assert.equal(me.maxHp,100);assert.equal(me.revives,2);
  assert.equal(me.progress.skin,'取经归来');
});

test('P4 C2 | lost seat pauses the lightning clock, an early exit receives no honor',t=>{
  const f=fixture(t),[a,b,c]=f.players;
  const m=openHall(f,a,b,c);
  assert.equal(m.journey.boss.hp,2800);
  f.ms(3650);
  const warn=structuredClone(m.journey.warnings[0]),time=m.time;
  assert.equal(warn.kind,'thunder');
  f.drop(c);f.ms(5000);
  assert.equal(m.time,time);
  const again=f.join(2);
  assert.deepEqual(last(again,'state').data.journey.warnings[0],warn);
  f.ms(3000);assert.equal(m.time,time);
  f.send(b,'exit');
  m.journey.boss.hp=0;f.ms(50);
  assert.equal(m.journey.awards.length,2);
  assert.equal(f.db.honor('world',b.arcId),null);
  assert.equal(f.db.stats('world',b.arcId).thunder,undefined);
  assert.ok(f.db.honor('world',again.arcId));
});

test('P4 B3 | a party must clear all seven normal stages before starting strategy mode',t=>{
  const f=fixture(t),[a,b]=f.players;
  unlock(f,a,hallBook);unlock(f,b,{...hallBook,cleared:[1,2,3,4,5,6],unlocked:7});
  f.send(a,'create',{mode:'journey',strategy:true,endlessStart:1,others:[b.arcId]});
  assert.match(last(a,'notice').message,/全队需通关普通七关/);
  assert.equal(f.server.active,false);
});


test('P4 C1 | a live bed shield and tower survive a lost purchase ack, handoff and cold restart',t=>{
  const f=fixture(t),seats=f.players.slice(0,4),[a,b,c]=seats;
  const m=friendly(f,seats,{variant:'magic',mapChoice:'palace'});
  const [host,,ally]=m.players;
  for(const p of [host,ally]){
    Object.assign(p,{x:-26,y:.5,z:-4});p.bag.diamond=7;
  }
  for(const q of [a,c])f.send(q,'action',{seq:1,action:'bastion',item:'south'});
  assert.ok(last(a,'ack').ok);
  assert.equal(last(c,'ack').ok,false);
  f.ms(150);f.send(a,'action',{seq:2,action:'bastion',item:'shield'});
  assert.ok(last(a,'ack').ok);
  assert.equal(host.bag.diamond,0);
  assert.equal(ally.bag.diamond,7);
  f.ms(1300);
  const expires=m.bastion.red.shieldUntil;
  assert.equal(expires-m.time,6700);
  f.drop(b);f.ms(3500);
  const replacement=f.join(1);
  const v=last(replacement,'state').data;
  assert.equal(v.bastion.red.shieldUntil-v.time,6700);
  assert.equal(v.bastion.red.tower.hp,60);
  assert.equal(v.bastion.red.shieldAt,undefined);
  f.ms(3000);
  f.restart();const joined=seats.map((_,i)=>f.join(i));f.ms(3000);
  const next=f.match(joined[0]);
  assert.equal(next.bastion.red.shieldUntil-next.time,6700);
  assert.equal(next.blocks['-23,1,5'],'tower');
  f.send(joined[0],'action',{seq:2,action:'bastion',item:'shield'});
  assert.equal(last(joined[0],'ack').ok,true);
  assert.equal(next.bastion.red.shieldUntil,expires);
  assert.equal(next.players[0].bag.diamond,0);
  f.ms(6700);
  assert.equal(next.bastion.red.shieldUntil,undefined);
  assert.equal(next.bastion.red.shieldAt-next.time,52000);
  f.send(joined[2],'action',{seq:2,action:'bastion',item:'shield'});
  assert.equal(last(joined[2],'ack').ok,false);
  assert.equal(next.players[2].bag.diamond,7);
});

test('P4 C2 | a failed transaction cannot award the cape without a report or duplicate it on retry',t=>{
  const f=fixture(t),[a,b]=f.players,m=openHall(f,a,b);
  const count=table=>f.db.db.prepare('SELECT count(*) n FROM '+table).get().n;
  // Interrupt only the private history write. The next save must retry the
  // authoritative tick, without granting either player anything early.
  f.db.db.exec("CREATE TEMP TRIGGER deny_report BEFORE INSERT ON thunder_reports BEGIN SELECT RAISE(ABORT,'test'); END;");
  m.journey.boss.hp=0;f.ms(50);
  assert.ok(last(a,'hold'));
  assert.equal(count('thunder_honor'),0);assert.equal(count('thunder_reports'),0);
  assert.ok(!last(a,'state').data.report);
  f.db.db.exec('DROP TRIGGER deny_report');
  f.ms(1700);
  const retry=f.match(a);
  assert.equal(retry.journey.phase,'fight');
  retry.journey.boss.hp=0;f.ms(50);
  assert.equal(count('thunder_honor'),2);
  assert.equal(count('thunder_reports'),2);
  assert.equal(retry.journey.awards.length,2);
  f.db.save('world',retry);
  assert.equal(retry.journey.awards.length,2);
  for(const q of [a,b]){
    const stats=f.db.stats('world',q.arcId);
    assert.equal(stats.thunder[0].rewards.length,1);assert.equal(stats.thunder.length,1);
  }
});
