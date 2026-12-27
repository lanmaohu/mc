import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { ArcadeStore, results } from '../scripts/server/arcadeStore.js';

const room = 'blue';
const dbPath = dir => join(dir, '.arcade', 'arcade.sqlite');
function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'v2-matches-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  return dir;
}

function match(store, id, owners, mode = 'bed', key = room) {
  const players = owners.map((name,i) => ({
    id:store.seat(key,name).id, name, team:i % 2 ? 'blue' : 'red',
    x:0, y:1, z:4, hp:100, seq:0, receipts:[], stats:{},
    progress:{unlocked:1,cleared:[]}
  }));
  return {
    id, mode, stage:'play', players, variant:'classic', size:1, time:61000, hostile:true,
    ...(mode === 'journey' ? {journey:{awards:[]}} : {})
  };
}

function open(t,dir=scratch(t)) {
  const store = new ArcadeStore(dir);
  t.after(() => store.close());
  return store;
}

function seedV1(dir) {
  mkdirSync(join(dir,'.arcade'));
  const db = new DatabaseSync(dbPath(dir));
  db.exec(`
    CREATE TABLE live(room TEXT PRIMARY KEY, version INTEGER, payload TEXT);
    CREATE TABLE seats(room TEXT, owner TEXT, id TEXT UNIQUE, progress TEXT, restore INTEGER DEFAULT 0, PRIMARY KEY(room,owner));
    CREATE TABLE island(host TEXT PRIMARY KEY, data TEXT);
    CREATE TABLE recent(id TEXT, game TEXT, data TEXT, PRIMARY KEY(id,game));
    CREATE TABLE board(room TEXT, kind TEXT, id TEXT, name TEXT, score INTEGER, extra INTEGER, stamp INTEGER, PRIMARY KEY(room,kind,id));
    INSERT INTO live VALUES('blue',1,'{"mode":"island","unfinished":true}');
    INSERT INTO live VALUES('old',1,'broken snapshot');
    INSERT INTO island VALUES('seat1','{"blocks":18}');
    INSERT INTO seats VALUES('blue','Ada','seat1','{"best":{"2":59},"unlocked":3,"cleared":[1,2]}',1);
    INSERT INTO seats VALUES('blue','Bo','seat2','{"best":{"0":1},"unlocked":1,"cleared":[]}',0);
  `);
  const add = (mode,game) => db.prepare('INSERT INTO recent VALUES(?,?,?)')
    .run('seat1',game,JSON.stringify({mode,game,player:'seat1'}));
  for (let i=0; i<10; ++i) add(i % 2 ? 'bed' : 'journey','active-'+i);
  for (const mode of ['race','siege','floors','island']) add(mode,'old-'+mode);
  db.exec("INSERT INTO recent VALUES('seat1','bad','{');");
  for (const kind of ['bed-1-classic','bed-2-magic','journey-1','race-0-1','floors','siege-3','island-1']) {
    db.prepare('INSERT INTO board VALUES(?,?,?,?,?,?,?)').run(room,kind,'seat1','Ada',3,0,7);
  }
  db.close();
  writeFileSync(join(dir,'world.json'), '{"inventory":{"wood":45},"score":23}');
}

test('A1 migrating a cold copy twice preserves original files, archives unfinished games and filters old history before limiting',t=>{
  const dir = scratch(t);
  seedV1(dir);
  const copy = join(dir,'copy');
  cpSync(join(dir,'.arcade'),join(copy,'.arcade'),{recursive:true});
  cpSync(join(dir,'world.json'),join(copy,'world.json'));
  const backup = readFileSync(dbPath(dir));
  for (let n=0; n<2; n++) {
    const store = new ArcadeStore(copy);
    try {
      const db = store.db;
      assert.deepEqual(store.loadAll(room),[]);
      assert.deepEqual(store.loadAll('old'),[]);
      assert.deepEqual(store.seat(room,'Ada'),{id:'seat1',progress:{unlocked:3,cleared:[1,2]},restore:true});
      assert.deepEqual(store.seat(room,'Bo'),{id:'seat2',progress:{unlocked:1,cleared:[]},restore:false});
      assert.equal(db.prepare('SELECT count(*) AS n FROM seats').get().n,2);
      assert.equal(db.prepare('SELECT count(*) AS n FROM live_v1').get().n,2);
      assert.equal(db.prepare('SELECT payload FROM live_v1 WHERE room=?').get(room).payload,'{"mode":"island","unfinished":true}');
      assert.equal(db.prepare('SELECT data FROM island').get().data,'{"blocks":18}');
      assert.equal(db.prepare('SELECT count(*) AS n FROM live_seats').get().n,0);
      assert.equal(db.prepare('SELECT count(*) AS n FROM final').get().n,0);
      const {boards,recent,wins} = store.stats(room,'seat1');
      assert.deepEqual(Object.keys(boards),['bed-1-classic','bed-2-magic','journey-1']);
      assert.equal(wins,6);
      assert.deepEqual(recent.map(r=>r.game),Array.from({length:10},(_,i)=>'active-'+(9-i)));
      assert.deepEqual(store.stats(room,'seat2').recent,[]);
      assert.deepEqual(store.stats('different-room','seat1').recent,[]);
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    } finally { store.close(); }
  }
  const store = open(t,copy);
  store.restored('seat1');
  assert.equal(store.seat(room,'Ada').restore,false);
  const m = match(store,'chapter',['Ada'],'journey');
  m.players[0].progress = {cleared:[1,2,3],unlocked:4};
  store.save(room,m,{enter:true});
  assert.deepEqual(store.seat(room,'Ada').progress,{cleared:[1,2,3],unlocked:4});
  assert.deepEqual(JSON.parse(store.db.prepare('SELECT progress FROM seats WHERE id=?').get('seat1').progress).best,{'2':59});
  assert.deepEqual(readFileSync(join(copy,'world.json')),readFileSync(join(dir,'world.json')));
  assert.deepEqual(readFileSync(dbPath(dir)),backup);
  for (const mode of ['race','siege','floors','island']) {
    assert.throws(()=>store.save(room,{...m,mode},{enter:true}),/下线/);
    assert.throws(()=>results({...m,mode},{}),/下线/);
  }
  assert.deepEqual(store.loadAll(room),[m]);
});

test('A3 second connection cannot claim another game’s seats, and a rematch atomically replaces just one game',t=>{
  const dir = scratch(t);
  const a = open(t,dir);
  const b = open(t,dir);
  const first = match(a,'first',['one','two']);
  const other = match(b,'other',['three','four']);
  const conflict = match(a,'conflict',['new','two'],'journey');
  a.save(room,first,{enter:true});
  b.save(room,other,{enter:true});
  assert.throws(()=>b.save(room,conflict,{enter:true}),/UNIQUE/);
  assert.equal(a.seat(room,'new').restore,false);
  assert.deepEqual(a.loadAll(room),[first,other]);
  assert.throws(()=>a.save(room,null),/指定/);
  a.restored(first.players[0].id);
  assert.equal(b.seat(room,'one').restore,true);
  const again = match(b,'again',['two','one']);
  a.db.exec("CREATE TEMP TRIGGER fail BEFORE INSERT ON live WHEN NEW.game='again' BEGIN SELECT RAISE(ABORT,'replacement failed'); END");
  assert.throws(()=>a.save(room,again,{enter:true,replace:first.id}),/replacement failed/);
  assert.throws(()=>b.save(room,again,{enter:true,replace:other.id}),/成员/);
  assert.deepEqual(b.loadAll(room),[first,other]);
  a.db.exec('DROP TRIGGER fail');
  b.save(room,again,{enter:true,replace:first.id});
  assert.deepEqual(a.loadAll(room),[other,again]);
  a.remove('other-room','again');
  assert.deepEqual(a.loadAll(room),[other,again]);
  a.remove(room,'again');
  assert.deepEqual(b.loadAll(room),[other]);
  assert.equal(b.seat(room,'one').restore,true);
  b.restored(first.players[0].id);
  assert.equal(a.seat(room,'one').restore,false);
  assert.deepEqual(a.db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('A3 restart and bad snapshot quarantine keep healthy game receipts, lossless world return and occupancy isolated',t=>{
  const dir = scratch(t);
  const db = new ArcadeStore(dir);
  const a = match(db,'battle',['one','two']);
  const b = match(db,'chapter',['three','four'],'journey');
  a.players[0].seq = 7;
  a.players[0].receipts = [{seq:7,ok:true}];
  db.save(room,a,{enter:true});
  db.save(room,b,{enter:true});
  db.close();
  const store = open(t,dir);
  assert.deepEqual(store.loadAll(room),[a,b]);
  store.db.prepare('UPDATE live SET payload=? WHERE game=?').run('broken snapshot',b.id);
  assert.deepEqual(store.loadAll(room),[a]);
  assert.deepEqual(store.loadAll(room),[a]);
  assert.equal(store.db.prepare('SELECT count(*) n FROM quarantine').get().n,1);
  assert.deepEqual(store.db.prepare('SELECT game FROM live_seats').all().map(r=>r.game),[a.id,a.id]);
  assert.equal(store.seat(room,'three').restore,true);
  store.restored(b.players[0].id);
  assert.equal(store.seat(room,'three').restore,false);
  assert.equal(store.seat(room,'one').restore,true);
});

test('A2/A3 failed saves cannot debit, settle, duplicate reports or affect a parallel game',t=>{
  const store = open(t);
  const a = match(store,'battle',['one','two']);
  const b = match(store,'second',['three','four'],'journey');
  store.save(room,a,{enter:true});
  store.save(room,b,{enter:true});
  store.db.exec("CREATE TEMP TRIGGER block BEFORE INSERT ON live WHEN NEW.game='battle' BEGIN SELECT RAISE(ABORT,'disk busy'); END");
  const p = a.players[0];
  p.stats = {deaths:2,damage:332,resources:126,taken:189};
  p.kills = 4;
  p.beds = 1;
  a.result = {winner:'red'};
  a.reports = results(a,a.result);
  assert.throws(()=>store.save(room,a,{finish:true}),/disk busy/);
  b.time += 100;
  store.save(room,b);
  assert.deepEqual(store.stats(room,p.id).recent,[]);
  assert.equal(store.wins(room,p.id),0);
  assert.equal(store.load(room).players[0].kills,undefined);
  assert.equal(store.loadAll(room)[1].time,b.time);
  store.db.exec('DROP TRIGGER block');
  store.save(room,a,{finish:true});
  store.save(room,a,{finish:true});
  const {recent,wins} = store.stats(room,p.id);
  assert.equal(recent.length,1);
  assert.equal(wins,1);
  const r = recent[0];
  assert.deepEqual([r.game,r.winner,r.beds,r.ms,r.kills,r.deaths,r.damage,r.resources,r.taken],['battle',true,1,a.time,4,2,332,126,189]);
  assert.equal(store.db.prepare('SELECT count FROM daily').get().count,1);
});

test('A2/A3 journey awards are private, survive chapter changes and a departed player’s new progress cannot be overwritten',t=>{
  const store = open(t);
  const m = match(store,'chapter1',['one','two'],'journey');
  const [p,q] = m.players;
  p.stats = {damage:57,healing:32,taken:15,rescues:2,revives:1};
  const award = {stage:1,title:'破山行者',relic:'gold',skin:''};
  m.journey.awards = [{id:p.id,...award}];
  p.earnedStage = 1;
  p.progress = {cleared:[1],unlocked:2};
  store.save(room,m,{enter:true});
  store.save(room,m);
  m.journey.awards = [];
  p.left = true;
  store.save(room,m);
  const newGame = match(store,'chapter2',['one'],'journey');
  newGame.players[0].progress = {cleared:[1,2],unlocked:3};
  store.save(room,newGame,{enter:true});
  m.result = {winners:[q.id]};
  m.reports = results(m,m.result);
  store.save(room,m,{finish:true});
  assert.deepEqual(store.seat(room,'one').progress,{cleared:[1,2],unlocked:3});
  const r = store.stats(room,p.id).recent[0];
  assert.deepEqual([r.damage,r.healing,r.taken,r.rescues,r.revives],[57,32,15,2,1]);
  assert.deepEqual(r.rewards,[award]);
  assert.deepEqual(store.stats(room,q.id).recent[0].rewards,[]);
});

test('A3 abrupt process death while settling retains both committed checkpoints without publishing the interrupted win',t=>{
  const dir = scratch(t);
  const db = new ArcadeStore(dir);
  const first = match(db,'battle',['one','two']);
  const other = match(db,'other',['three'],'journey');
  db.save(room,first,{enter:true});
  db.save(room,other,{enter:true});
  db.close();
  // Only the disposable child process can be killed. Stop just after it wrote
  // the score and report but before committing the new match checkpoint.
  const url = new URL('../scripts/server/arcadeStore.js',import.meta.url).href;
  const worker = spawnSync(process.execPath,['--input-type=module','-e',`
    const { ArcadeStore,results } = await import(process.argv[1]);
    const store = new ArcadeStore(process.argv[2]);
    const [battle,other] = store.loadAll('blue');
    other.time += 500;
    store.save('blue',other);
    battle.stage = 'result';
    battle.result = {winner:'red'};
    battle.reports = results(battle,battle.result);
    const record = store.record.bind(store);
    store.record = (room,m) => {
      record(room,m);
      if (store.wins(room,m.players[0].id) !== 1) throw Error('failed to reach transaction boundary');
      process.kill(process.pid,'SIGKILL');
    };
    store.save('blue',battle,{finish:true});
  `,url,dir],{encoding:'utf8',timeout:10000});
  assert.equal(worker.error,undefined);
  assert.equal(worker.signal,'SIGKILL',worker.stderr);
  const recovered = open(t,dir);
  other.time += 500;
  assert.deepEqual(recovered.loadAll(room),[first,other]);
  assert.equal(recovered.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.equal(recovered.db.prepare('SELECT count(*) AS n FROM final').get().n,0);
  assert.equal(recovered.seat(room,'one').restore,true);
  const {recent,wins} = recovered.stats(room,first.players[0].id);
  assert.equal(wins,0);
  assert.deepEqual(recent,[]);
});
