import assert from 'node:assert/strict';
import test from 'node:test';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ArcadeStore,results} from '../scripts/server/arcadeStore.js';
import {createGame} from '../scripts/server/arcadeGame.js';
import {openSession,visibleGame} from '../scripts/server/arcadeSession.js';
import {lobbySheet,playSheet} from '../scripts/arcade/panels.js';

const epoch = Date.parse('2026-12-12T16:00:00Z'), DAY = 86400000;
const classic = 'bed-1-classic';
function fixture(t) {
  const f = {dir:mkdtempSync(join(tmpdir(),'arcade-season-')), now:epoch+18000001};
  f.clock = () => f.now;
  f.open = () => { f.store?.close(); f.store = new ArcadeStore(f.dir,f.clock); };
  f.open();
  t.after(()=>{f.store.close();rmSync(f.dir,{recursive:true,force:true});});
  let index=0;
  f.history=(room='a',id='A')=>f.store.stats(room,id);
  f.play=({room='a',ids=['A','B'],quit,bed=0,reverse,name,id='match'+index++,...rest}={})=>{
    const m={
      id,mode:'bed',variant:'classic',size:ids.length/2,seasonStartedAt:f.now-60000,
      time:60000,hostile:true,result:{winner:'red'},...rest,
      players:ids.map((p,i)=>({id:p,name:i?p:name||p,team:i%2?'blue':'red',beds:i?0:bed,left:quit===p}))
    };
    if(reverse)m.players.reverse();
    m.reports=results(m,m.result);
    f.store.atomic(()=>f.store.record(room,m));
    return m.reports.find(r=>r.player===ids[0]);
  };
  f.one=sql=>f.store.db.prepare(sql).get().n;
  return f;
}

test('P2-1 eligibility excludes bots, departures, aborts, idle and short matches with distinct reasons', t=>{
  const f=fixture(t);
  for(const [opts,pattern] of [
    [{time:59999},/60 秒/],[{hostile:false},/有效交战/],[{quit:'B'},/退赛/],
    [{result:{abort:true}},/中止/],[{practice:'duo',difficulty:'easy'},/人机/]
  ]){
    const report=f.play(opts);
    assert.match(report.season.reason,pattern);
    assert.equal(report.season.delta,0);
    assert.match(playSheet({m:{mode:'bed',result:{},report,wait:10000}}).body,pattern);
  }
  assert.equal(f.one('SELECT count(*) n FROM daily'),0);
  assert.equal(f.one('SELECT count(*) n FROM season_score'),0);
  assert.equal(f.play({hostile:false,bed:1}).season.score,20);
  assert.equal(f.history().wins,1);
  assert.equal(f.history().recent.length,6);
});

test('P2-1 win streak, zero floor, draw reset, loss reset and one trail per season',t=>{
  const f=fixture(t);
  const play=options=>f.play(options).season;
  assert.equal(play().delta,20);
  assert.equal(play().score,40);
  assert.equal(play({time:59999}).delta,0);
  const third=play({id:'third'});
  assert.deepEqual([third.score,third.delta,third.newTrail,third.streak,third.count],[64,24,true,3,3]);
  assert.equal(f.history('a','B').recent[0].season.score,0);
  f.open();
  const before=f.history();
  play({id:'third'});
  assert.deepEqual(f.history(),before);
  assert.match(play({reverse:true,mapId:'other',variant:'magic'}).reason,/同组/);
  assert.equal(f.history().wins,3);
  assert.equal(play({ids:['A','C']}).score,88);
  const draw=play({ids:['A','C'],result:{draw:true}});
  assert.deepEqual([draw.score,draw.delta,draw.streak],[88,0,0]);
  assert.equal(play({ids:['A','C']}).delta,20);
  const lost=play({ids:['A','D'],result:{winner:'blue'}});
  assert.deepEqual([lost.score,lost.delta,lost.streak,lost.best,lost.tier],[98,-10,0,'白银','青铜']);
  for(let i=0;i<3;i++)assert.equal(play({ids:['A','E'],variant:'magic'}).newTrail,false);
  assert.equal(f.one("SELECT count(*) n FROM season_award WHERE reward='trail'"),1);
  assert.equal(f.history().season.boards['bed-1-magic'].find(q=>q.self).score,64);
});

test('P2-1 sorted four-seat quota independent of map, variant and side, reset at Beijing midnight',t=>{
  const f=fixture(t);
  f.now=epoch+DAY-1;
  const ids=['A','B','C','D'];
  f.play({ids});
  f.play({ids:['D','A','B','C'],mapId:'other'});
  f.play({ids,variant:'magic'});
  f.open();
  assert.match(f.play({ids,reverse:true}).season.reason,/已计 3 场/);
  assert.equal(f.play({ids:['A','B','C','E']}).season.count,1);
  assert.equal(f.play({ids,room:'b'}).season.score,20);
  assert.equal(f.history('b').wins,1);
  assert.equal(f.history().season.boards['bed-2-magic'].find(r=>r.self).score,20);
  assert.equal(f.history().season.boards['bed-2-classic'].find(r=>r.self).score,30);
  f.now++;
  assert.equal(f.play({ids}).season.count,1);
  assert.equal(f.one('SELECT max(count) n FROM daily'),3);
});

test('P2-1 tied ranks, bed tiebreaker, top ten plus self, highest badge, replay-safe season rollover', t=>{
  const f=fixture(t);
  for(const id of ['A','C','D']) f.play({ids:[id,'B'],bed:id==='A'?1:0});
  assert.deepEqual(f.history().season.boards[classic].map(q=>q.pos),[1,2,2,4]);
  for(let i=0;i<12;i++)f.play({ids:['X'+i,'B']});
  const rows=f.history('a','B').season.boards[classic];
  assert.equal(rows.length,11);
  assert.equal(rows.at(-1).self,true);
  assert.equal(rows.at(-1).pos,16);
  assert.ok(rows.every(q=>!Object.hasOwn(q,'id')));
  const seen=new Set(['青铜']);
  for(let i=0;i<30;i++)seen.add(f.play({ids:['A','x'+i]}).season.tier);
  assert.deepEqual([...seen],['青铜','白银','黄金','钻石','云巅']);
  assert.equal(f.store.seasonStart,epoch);
  f.now=epoch+DAY*30-1;
  assert.equal(f.history().season.daysLeft,1);
  f.now++; f.open();
  assert.equal(f.store.seasonStart,epoch);
  assert.equal(f.history().season.daysLeft,30);
  assert.equal(f.history().season.number,2);
  assert.equal(f.history().season.boards[classic],undefined);
  assert.deepEqual(f.history().season.past.map(q=>[q.number,q.best,q.trail]),[[1,'云巅',true]]);
  assert.equal(f.play({id:'late'}).season.number,1);
  f.play({id:'late'});
  const next=f.play({seasonStartedAt:f.now,name:'<img onerror=fail>'}).season;
  assert.deepEqual([next.count,next.score,next.streak,next.trail],[2,20,1,false]);
  assert.equal(f.history().wins,33);
  const panels=seasonTab=>lobbySheet({page:'stats',lobby:{},history:f.history(),seasonTab}).body;
  assert.match(panels('past'),/第 1 季.*云巅.*青云尾迹/);
  assert.match(panels('board'),/第 2 赛季.*&lt;img/);
  assert.doesNotMatch(panels('board'),/<img/);
});

test('P2-1 actual countdown, pause, reconnect and recovery preserve season and hide cosmetics in play',t=>{
  const f=fixture(t);
  const db=f.store, key='world';
  const people=['red','blue'].map(team=>({team,id:db.seat(key,team).id,name:team,role:'steve'}));
  const peers=people.map(p=>({arcId:p.id,joined:true,socket:{}}));
  const options={db,key,now:f.clock,send(){},detach(){},storageIssue(e){throw e;}};
  const sync=(session,c)=>session.handle(c,{op:'sync',game:session.match.id});
  const tick=(session,ms)=>{while(ms>0){const dt=Math.min(250,ms);f.now+=dt;session.tick();ms-=dt;}};
  function start(id){
    const game=createGame({id,mode:'bed',size:1,variant:'classic'},people);
    db.save(key,game,{enter:true});
    const s=openSession({...options,game});
    s.enter(peers);
    for(const c of peers)sync(s,c);
    return s;
  }
  f.now=epoch+DAY*30-6000;
  let s=start('before');
  tick(s,5000);
  const began=epoch+DAY*30-1000;
  assert.equal(db.load(key).seasonStartedAt,began);
  assert.doesNotMatch(JSON.stringify(visibleGame(s.match,s.match.players[0])),/season|trail|青云/);
  s.remove(peers[1]);tick(s,2000);
  assert.equal(s.match.time,0);
  s=openSession({...options,game:db.load(key),recovering:true});
  for(const c of peers){s.attach(c);sync(s,c);}
  tick(s,3000);
  assert.equal(s.match.seasonStartedAt,began);
  s.match.hostile=true;s.match.time=899950;s.match.players[1].hp=90;
  tick(s,50);
  const h=db.stats(key,people[0].id);
  assert.equal(h.season.number,2);
  assert.deepEqual(h.season.past.map(q=>[q.number,q.score]),[[1,20]]);
  assert.equal(h.recent[0].season.number,1);
  db.remove(key,'before');
  f.now=epoch+DAY*60-5000;
  s=start('after');
  tick(s,5000);
  assert.equal(db.load(key).seasonStartedAt,epoch+DAY*60);
  s.match.hostile=true;s.match.time=899950;
  tick(s,50);
  assert.equal(db.stats(key,people[0].id).recent[0].season.number,3);
});

test('P2-1 fault after reward rolls back quota, both boards and all receipts; retry credits once',t=>{
  const f=fixture(t);
  f.play(); f.play();
  f.store.db.exec("CREATE TEMP TRIGGER fail BEFORE INSERT ON recent WHEN NEW.id='B' BEGIN SELECT RAISE(ABORT,'stop'); END");
  assert.throws(()=>f.play({id:'retry'}),/stop/);
  assert.equal(f.history().wins,2);
  assert.equal(f.one('SELECT count n FROM daily'),2);
  assert.equal(f.one('SELECT count(*) n FROM season_receipt'),4);
  assert.equal(f.one("SELECT count(*) n FROM season_award WHERE reward='trail'"),0);
  f.open();
  assert.equal(f.play({id:'retry'}).season.newTrail,true);
  f.play({id:'retry'});
  assert.equal(f.history().wins,3);
  assert.equal(f.one('SELECT count(*) n FROM season_receipt'),6);
  assert.equal(f.one("SELECT count(*) n FROM season_award WHERE reward='trail'"),1);
});

test('P2-1 eight writers race 64 distinct games and 64 replays for three shared slots',async t=>{
  const f=fixture(t);
  const module=new URL('../scripts/server/arcadeStore.js',import.meta.url).href;
  const script=`
    import {ArcadeStore,results} from ${JSON.stringify(module)};
    const db=new ArcadeStore(process.argv[1],()=>Number(process.argv[2]));
    const index=Number(process.argv[3]);
    const players=[{id:'A',team:'red',name:'A'},{id:'B',team:'blue',name:'B'}];
    process.once('message',()=>{
      for(let i=0;i<16;i++){
        const m={id:'race-'+(index%4)+'-'+i,mode:'bed',size:1,variant:'classic',time:60000,
          players,result:{winner:'red'},hostile:true};
        m.reports=results(m,m.result);
        db.atomic(()=>db.record('a',m));
      }
      db.close();
      process.disconnect();
    });
    process.send('ready');
  `;
  const writers=Array.from({length:8},(_,i)=>{
    const child=spawn(process.execPath,['--input-type=module','-e',script,f.dir,String(f.now),String(i)],
      {stdio:['ignore','ignore','inherit','ipc']});
    const done=once(child,'exit').then(([code])=>{assert.equal(code,0);return 'exit';});
    const ready=Promise.race([once(child,'message').then(([msg])=>msg),done]);
    return {child,ready,done};
  });
  t.after(()=>{for(const {child} of writers)if(child.exitCode===null)child.kill();});
  await Promise.all(writers.map(async w=>assert.equal(await w.ready,'ready')));
  for(const w of writers)w.child.send('start');
  await Promise.all(writers.map(w=>w.done));
  assert.equal(f.one('SELECT count(*) n FROM final'),64);
  assert.equal(f.one('SELECT count n FROM daily'),3);
  assert.equal(f.one('SELECT count(*) n FROM season_receipt'),6);
  assert.equal(f.one("SELECT count(*) n FROM season_award WHERE reward='trail'"),1);
  const stats=f.history(),mine=stats.season.boards[classic].find(q=>q.self);
  assert.deepEqual([stats.wins,mine.score,mine.streak,mine.trail],[3,64,3,true]);
  assert.equal(stats.recent.length,10);
});
