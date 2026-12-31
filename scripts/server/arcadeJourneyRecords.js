import {progress} from '../arcade/campaign.js';
import {relicCost} from '../arcade/relics.js';
import {beijingDay} from './arcadeSeason.js';

export function migrateJourney(db){
  db.exec(`
    CREATE TABLE IF NOT EXISTS relic_growth(
      room TEXT, id TEXT, sand INTEGER NOT NULL CHECK(sand>=0), levels TEXT, version INTEGER,
      hideGold INTEGER, mirrorTitle INTEGER, PRIMARY KEY(room,id));
    CREATE TABLE IF NOT EXISTS sand_receipts(
      room TEXT, id TEXT, game TEXT, attempt INTEGER, kind TEXT, day INTEGER,
      difficulty TEXT, stage INTEGER, amount INTEGER,
      PRIMARY KEY(room,id,game,attempt,kind));
    CREATE INDEX IF NOT EXISTS sand_day ON sand_receipts(room,id,day,kind);
    CREATE UNIQUE INDEX IF NOT EXISTS sand_first ON sand_receipts(room,id,day,difficulty,stage)
      WHERE kind='main' AND amount=1;
    CREATE TABLE IF NOT EXISTS endless_board(
      room TEXT, id TEXT, size INTEGER, name TEXT, floor INTEGER, elapsed INTEGER,
      PRIMARY KEY(room,id,size));
    CREATE TABLE IF NOT EXISTS strategy_board(
      room TEXT, id TEXT, size INTEGER, name TEXT, floor INTEGER, elapsed INTEGER,
      PRIMARY KEY(room,id,size));
    CREATE TABLE IF NOT EXISTS endless_checkpoint(
      room TEXT, game TEXT, version INTEGER, payload TEXT, PRIMARY KEY(room,game),
      FOREIGN KEY(room,game) REFERENCES live ON DELETE CASCADE);
  `);
}

function balance(db,room,id,day){
  const row=db.prepare('SELECT * FROM relic_growth WHERE room=? AND id=?').get(room,id);
  const progressRow=db.prepare('SELECT progress FROM seats WHERE room=? AND id=?').get(room,id);
  const levels=JSON.parse(row?.levels||'{}');
  const owned=progress(JSON.parse(progressRow?.progress||'null')).relics;
  const spent=db.prepare('SELECT kind,sum(amount) n FROM sand_receipts WHERE room=? AND id=? AND day=? GROUP BY kind').all(room,id,day);
  const left=(k,n)=>n-(spent.find(r=>r.kind===k)?.n||0);
  return {sand:row?.sand||0,version:row?.version||0,hideGold:!!row?.hideGold,mirrorTitle:!!row?.mirrorTitle,
    levels:Object.fromEntries(owned.map(k=>[k,levels[k]||1])),mainLeft:left('main',6),mirrorLeft:left('mirror',2)};
}
function write(db,room,id,b){
  db.prepare('INSERT OR REPLACE INTO relic_growth VALUES(?,?,?,?,?,?,?)')
    .run(room,id,b.sand,JSON.stringify(b.levels),++b.version,+b.hideGold,+b.mirrorTitle);
}

export function growth(store,room,id){
  const {db}=store,day=beijingDay(store.clock());
  const b=balance(db,room,id,day);
  // Only the requesting seat receives these summaries. Use the same
  // positive receipts as settlement, not lifetime clears or local time.
  b.claimed={normal:[],hard:[]};
  const paid=db.prepare(`SELECT difficulty,stage FROM sand_receipts
    WHERE room=? AND id=? AND day=? AND kind='main' AND amount=1 ORDER BY stage`).all(room,id,day);
  for(const row of paid)b.claimed[row.difficulty]?.push(row.stage);
  const best=db.prepare('SELECT size,floor,elapsed FROM endless_board WHERE room=? AND id=?').all(room,id);
  b.endlessBest=Object.fromEntries(best.map(({size,floor,elapsed})=>[size,{floor,elapsed}]));
  const strategy=db.prepare('SELECT size,floor,elapsed FROM strategy_board WHERE room=? AND id=?').all(room,id);
  b.strategyBest=Object.fromEntries(strategy.map(({size,floor,elapsed})=>[size,{floor,elapsed}]));
  return b;
}
export function improve(store,room,id,a){
  return store.atomic(()=>{
    const db=store.db;
    if(db.prepare('SELECT 1 FROM live_seats WHERE room=? AND id=?').get(room,id))return '离开对局后才能修炼';
    const b=growth(store,room,id);
    if(a.version!==b.version)return '进度已变化，已刷新，请重新确认';
    const item=a.op==='gold'?'gold':a.relic;
    if(typeof item!=='string'||!Object.hasOwn(b.levels,item))return '还未获得该法宝';
    if(a.op==='gold'){
      if(typeof a.hideGold!=='boolean')return '外观选择无效';
      b.hideGold=a.hideGold;
    }else{
      if(a.op!=='upgrade')return '修炼请求无效';
      const cost=relicCost(b.levels[item]);
      if(!cost)return '法宝已达到最高等级';
      if(cost>b.sand)return '灵砂不足';
      b.sand-=cost;
      b.levels[item]++;
    }
    write(db,room,id,b);
    return a.op==='gold'?'外观已更新':'修炼成功 · 已升至 '+b.levels[item]+' 级';
  });
}

// Even a zero payout gets a receipt. Replaying the same completed attempt
// after midnight cannot claim a fresh day's reward.
export function paySand(db,room,m,p,day){
  const s=m.journey;
  if(!s?.attempt||!s.awarded||p.earnedStage!==s.stage)return;
  const id=p.id, difficulty=m.difficulty||'normal';
  const b=balance(db,room,id,day);
  const pay=kind=>{
    const key=[room,id,m.id,s.attempt,kind];
    const old=db.prepare('SELECT amount FROM sand_receipts WHERE room=? AND id=? AND game=? AND attempt=? AND kind=?').get(...key);
    if(old)return old.amount;
    const main=kind==='main';
    const duplicate=main&&db.prepare(`SELECT 1 FROM sand_receipts WHERE room=? AND id=? AND day=?
      AND kind='main' AND amount=1 AND difficulty=? AND stage=?`).get(room,id,day,difficulty,s.stage);
    const amount=Number(!duplicate&&(main?b.mainLeft:b.mirrorLeft)>0);
    db.prepare('INSERT INTO sand_receipts VALUES(?,?,?,?,?,?,?,?,?)').run(...key,day,difficulty,s.stage,amount);
    if(amount){
      b.sand++;
      if(main)b.mainLeft--;
      else {b.mirrorLeft--;b.mirrorTitle=true;}
      write(db,room,id,b);
    }
    return amount;
  };
  const won=s.mirror?.state==='won'&&s.mirror.ids.includes(id);
  p.lastSand={main:pay('main'),mirror:won?pay('mirror'):0};
  p.growth=b;
}

// Only these two literal names ever reach SQL. The old table is untouched.
const floorBoard=strategy=>strategy===true?'strategy_board':'endless_board';
export function unlockedFloor(db,room,id,record,strategy=false){
  if(!progress(record).hard.unlocked)return 0;
  const {best}=db.prepare(`SELECT max(floor) best FROM ${floorBoard(strategy)} WHERE room=? AND id=?`).get(room,id);
  return best>=10?11:best>=5?6:1;
}
export function saveFloor(db,room,m,version,payload){
  const e=m.endless;
  if(!e.completed||m.stage==='result'||m.journey.phase!=='cleared')return;
  // Refresh the entire intermission after each selection, including the
  // vote list. Never reconstruct a second shield from a partial record.
  db.prepare('INSERT OR REPLACE INTO endless_checkpoint VALUES(?,?,?,?)').run(room,m.id,version,payload);
  if(e.practice||e.start!==1)return;
  const table=floorBoard(e.strategy);
  const best=db.prepare(`INSERT INTO ${table} VALUES(?,?,?,?,?,?)
    ON CONFLICT(room,id,size) DO UPDATE SET name=excluded.name,floor=excluded.floor,elapsed=excluded.elapsed
    WHERE excluded.floor>${table}.floor OR (excluded.floor=${table}.floor AND excluded.elapsed<${table}.elapsed)`);
  for(const p of m.players)best.run(room,p.id,m.players.length,p.name,e.completed,e.elapsed);
}
export function endlessBoards(db,room,id,strategy=false){
  const places=db.prepare(`SELECT id,name,size,floor,elapsed,rank() OVER(PARTITION BY size ORDER BY floor DESC,elapsed) pos
    FROM ${floorBoard(strategy)} WHERE room=? ORDER BY size,pos,rowid`).all(room);
  const groups={};
  for(const r of places){
    const rows=groups[r.size]??=[];
    if(rows.length<10||r.id===id)rows.push({name:r.name,floor:r.floor,elapsed:r.elapsed,pos:r.pos,self:r.id===id});
  }
  return groups;
}
