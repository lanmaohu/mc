import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ArcadeStore} from '../scripts/server/arcadeStore.js';
import {createGame} from '../scripts/server/arcadeGame.js';

const room='journey-room', cleared=[1,2,3,4,5,6,7], record={cleared,hard:{cleared},stars:{1:3}};
function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'sand-'));
  let now=Date.parse('2026-12-01T15:59:59Z');
  const db=new ArcadeStore(dir,()=>now), other=new ArcadeStore(dir,()=>now);
  t.after(()=>{db.close();other.close();rmSync(dir,{force:true,recursive:true});});
  const seat=i=>({id:db.seat(room,'seat'+i).id,name:'修行者'+i,role:'wukong',progress:record});
  const [a,b]=[seat(1),seat(2)];
  let n=0;
  function win(stage,difficulty='normal',mirror=false){
    const m=createGame({id:'story'+(++n),mode:'journey',chapter:stage,difficulty},[a]);
    m.players[0].earnedStage=stage;
    Object.assign(m.journey,{phase:'cleared',awarded:true,mirror:mirror?{state:'won',ids:[a.id]}:undefined});
    db.save(room,m);db.save(room,m);
    db.remove(room,m.id);
    return m;
  }
  const pocket=()=>other.growth(room,a.id);
  return {a,b,db,other,pocket,win,tomorrow(){now+=1000;}};
}

test('P2 | sand cap is six main plus two mirror, separate tracks, midnight cannot replay even zero payout',t=>{
  const {a,db,pocket,win,tomorrow}=fixture(t);
  const first=win(4,'normal',true);
  assert.deepEqual(first.players[0].lastSand,{main:1,mirror:1});
  const second=win(4,'normal',true);
  assert.deepEqual(second.players[0].lastSand,{main:0,mirror:1});
  const third=win(4,'hard',true);
  assert.deepEqual(third.players[0].lastSand,{main:1,mirror:0});
  for(const stage of [1,2,3,5,6,7])win(stage);
  assert.equal(pocket().sand,8);
  assert.ok(pocket().mirrorTitle);
  assert.equal(pocket().mainLeft+pocket().mirrorLeft,0);
  assert.equal(db.growth('elsewhere',db.seat('elsewhere','seat1').id).sand,0);
  tomorrow();
  for(const m of [first,second,third]){db.save(room,m);db.remove(room,m.id);}
  assert.deepEqual([pocket().sand,pocket().mainLeft,pocket().mirrorLeft],[8,6,2]);
  win(4,'hard',true);
  assert.equal(pocket().sand,10);
  assert.equal(db.db.prepare('SELECT sum(amount) total FROM sand_receipts WHERE id=?').get(a.id).total,10);
});

test('P3 | only successful sand payouts light the matching chapter for its owner and Beijing day',t=>{
  const {a,b,db,pocket,win,tomorrow}=fixture(t);
  const again=win(4,'normal',true);
  win(4,'hard');win(4,'normal');
  assert.deepEqual(pocket().claimed,{normal:[4],hard:[4]});
  for(const stage of [2,1,5,3,7])win(stage);
  assert.deepEqual(pocket().claimed,{normal:[1,2,3,4,5],hard:[4]});
  const empty={normal:[],hard:[]};
  assert.deepEqual(db.growth(room,b.id).claimed,empty);
  assert.deepEqual(db.growth('somewhere-else',a.id).claimed,empty);
  tomorrow();
  db.save(room,again);db.remove(room,again.id);
  assert.deepEqual(pocket().claimed,empty);
  assert.equal(pocket().mainLeft,6);
});

test('P2 | two database handles share one version, one upgrade, ownership, costs, locks and rollback',t=>{
  const {a,b,db,other,pocket,win}=fixture(t);
  const up=(store,version,relic='shard',id=a.id)=>store.improve(room,id,{op:'upgrade',version,relic});
  assert.match(up(other,0,'gold',b.id),/未获得/);
  for(const i of [1,2])win(i);
  const version=pocket().version;
  assert.match(up(db,version),/成功/);
  assert.match(up(other,version),/刷新/);
  assert.match(up(other,pocket().version),/不足/);
  assert.equal(pocket().sand,0);
  for(const i of [3,4,5,6])win(i);
  assert.equal(pocket().sand,4);
  const m=createGame({id:'play',mode:'journey',chapter:2},[a]);
  db.save(room,m,{enter:true});
  assert.match(up(other,pocket().version),/离开/);
  db.remove(room,m.id);
  db.db.exec("CREATE TRIGGER deny BEFORE INSERT ON relic_growth BEGIN SELECT RAISE(ABORT,'rollback'); END");
  assert.throws(()=>up(db,pocket().version),/rollback/);
  assert.equal(pocket().sand,4);
  db.db.exec('DROP TRIGGER deny');
  assert.match(up(other,pocket().version),/成功/);
  assert.match(up(db,pocket().version),/最高/);
  assert.deepEqual([pocket().levels.shard,pocket().sand],[3,0]);
  db.improve(room,a.id,{op:'gold',hideGold:true,version:pocket().version});
  assert.ok(pocket().hideGold);
});

test('P2 | corrupt live snapshot falls back to completed floor including choices, scope, tie time and practice isolation',t=>{
  const {a,b,db,other}=fixture(t);
  function save(id,party,floor,elapsed,start=1){
    const m=createGame({id,mode:'journey',endlessStart:start},party);
    Object.assign(m.endless,{completed:floor,floor,elapsed,choices:{[a.id]:'shield'}});
    m.journey.phase='cleared';
    db.save(room,m,{enter:true});
    return m;
  }
  const m=save('run',[a,b],5,32000);
  m.journey.phase='fight';m.endless.floor=6;m.endless.choices={};
  db.save(room,m);
  assert.equal(other.load(room).endless.floor,6);
  db.db.prepare("UPDATE live SET payload='broken' WHERE game=?").run(m.id);
  const restored=other.load(room);
  assert.equal(restored.endless.completed,5);
  assert.equal(restored.journey.phase,'cleared');
  assert.equal(restored.endless.choices[a.id],'shield');
  assert.equal(db.load(room).endless.floor,5);
  assert.equal(db.db.prepare('SELECT count(*) n FROM quarantine').get().n,1);
  db.remove(room,m.id);
  assert.equal(db.db.prepare('SELECT count(*) n FROM endless_checkpoint').get().n,0);
  for(const args of [['A',[a],5,29000],['B',[b],5,30000],['C',[a],5,31000],['D',[a],15,10000,6]]){
    const game=save(...args);db.remove(room,game.id);
  }
  const stats=db.stats(room,a.id);
  assert.deepEqual(stats.endless[1].map(p=>[p.floor,p.elapsed,p.pos]),[[5,29000,1],[5,30000,2]]);
  assert.deepEqual(stats.endless[2].map(p=>p.pos),[1,1]);
  assert.equal(db.unlockedFloor(room,a.id,record),6);
  assert.deepEqual(db.growth(room,a.id).endlessBest[1],{floor:5,elapsed:29000});
  assert.deepEqual(db.growth(room,b.id).endlessBest[1],{floor:5,elapsed:30000});
  assert.deepEqual(db.stats('elsewhere',a.id).endless,{});
  assert.equal(db.growth(room,a.id).sand,0);
  assert.equal(db.seat(room,'seat1').progress,null);
});
