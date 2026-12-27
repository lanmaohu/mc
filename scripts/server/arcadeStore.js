import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';

const version = 1;
const digest=payload=>createHash('sha256').update(payload).digest('hex');
const day = now => Math.floor((now + 28800000) / 86400000);
const keyOf = (m,p) => {
  switch(m.mode) {
    case 'bed': return ['bed',m.size,m.variant].join('-');
    case 'race': return 'race-'+m.course+'-'+m.players.length;
    case 'floors': return 'floors';
    default: return m.mode+'-'+m.players.length;
  }
};

export function results(m, finish) {
  return m.players.map(p=>{
    const winner = !p.left && !finish.abort && !finish.draw && (finish.winner
      ? p.team===finish.winner : !!finish.winners?.includes(p.id));
    const report = {game:m.id, mode:m.mode, group:keyOf(m,p), ms:m.time, kills:p.kills||0, beds:p.beds||0,
      points:0, secondary:0, name:p.name, player:p.id, reason:finish.reason, winner,
      label:finish.abort?'已中止':p.left?'已离开':finish.draw?'平局':winner?'获胜':'战败'};
    if(finish.abort) return report;
    if(m.mode==='bed'||m.mode==='floors'){
      report.points=Number(winner);
      report.secondary=m.mode==='bed'?report.beds:(p.eliminatedAt??m.time);
      if(m.players.some(q=>q.left || q.practice)) report.ignore='有人退赛';
      else if(m.mode==='bed'?(m.time<60000||!(m.hostile||m.players.some(q=>q.beds))):
        (m.time<30000||m.players.some(q=>q.touched<5))) report.ignore='时长或有效互动不足';
    } else if(m.mode==='race'){
      report.points=p.race.finish??0;
      report.label=!report.points?'未完成':(report.points/100).toFixed(2)+' 秒';
      if(p.race.practice||!report.points) report.ignore='练习或未完成';
    } else if(m.mode==='siege'){
      report.points=p.completed??m.defense.completed;
      report.label='守住 '+report.points+' 波';
    } else if(m.mode==='journey'){
      report.points=m.journey?p.earnedStage||0:p.progress?.cleared?.length||0;
      if(!report.points)report.ignore='本次没有新增通关';
      report.label='已通 '+(p.progress?.cleared?.length||0)+' 关';

    } else report.label='已保存';
    return report;
  });
}

// The account DB, world JSON and arena DB deliberately have independent lifetimes.
// A seat ID is random and is never an account key, token, or world profile name.
export class ArcadeStore {
  constructor(saveDir) {
    const dir=path.join(saveDir,'.arcade');
    mkdirSync(dir,{recursive:true,mode:0o700});
    const {DatabaseSync}=createRequire(import.meta.url)('node:sqlite');
    const db=this.db=new DatabaseSync(path.join(dir,'arcade.sqlite'));
    db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=800;'+
      'CREATE TABLE IF NOT EXISTS seats(room TEXT, owner TEXT, id TEXT UNIQUE, progress TEXT, restore INTEGER DEFAULT 0, PRIMARY KEY(room,owner));'+
      'CREATE TABLE IF NOT EXISTS live(room TEXT PRIMARY KEY, version INTEGER, payload TEXT);'+
      'CREATE TABLE IF NOT EXISTS quarantine(room TEXT, version INTEGER, payload TEXT);'+
      'CREATE TABLE IF NOT EXISTS island(host TEXT PRIMARY KEY, data TEXT);'+
      'CREATE TABLE IF NOT EXISTS recent(id TEXT, game TEXT, data TEXT, PRIMARY KEY(id,game));'+
      'CREATE TABLE IF NOT EXISTS board(room TEXT, kind TEXT, id TEXT, name TEXT, score INTEGER, extra INTEGER, stamp INTEGER, PRIMARY KEY(room,kind,id));'+
      'CREATE TABLE IF NOT EXISTS final(game TEXT PRIMARY KEY);'+
      'CREATE TABLE IF NOT EXISTS daily(pool TEXT, day INTEGER, count INTEGER, PRIMARY KEY(pool,day));');
  }
  close(){ this.db.close(); }
  seat(room,owner) {
    this.db.prepare('INSERT OR IGNORE INTO seats(room,owner,id) VALUES(?,?,?)').run(room,owner,randomUUID());
    const r=this.db.prepare('SELECT id,progress,restore FROM seats WHERE room=? AND owner=?').get(room,owner);
    return {id:r.id,progress:JSON.parse(r.progress),restore:!!r.restore};
  }
  restored(id){ this.db.prepare('UPDATE seats SET restore=0 WHERE id=?').run(id); }
  island(host) {
    const row=this.db.prepare('SELECT data FROM island WHERE host=?').get(host);
    return row?JSON.parse(row.data):null;
  }
  load(room){
    const row=this.db.prepare('SELECT version,payload FROM live WHERE room=?').get(room);
    if(!row)return null;
    try {
      const {data,check}=JSON.parse(row.payload);
      if(typeof data!=='string'||digest(data)!==check)throw Error('invalid checkpoint');
      const m=JSON.parse(data);
      if(row.version===version && m?.id && Array.isArray(m.players) && m.players.length &&
        m.players.length<=8 && m.players.every(p=>p.id&&[p.x,p.y,p.z,p.hp].every(Number.isFinite)) &&
        ['bed','siege','floors','journey','race','island'].includes(m.mode) && Number.isFinite(m.time))return m;
    } catch { /* Preserve the bad snapshot; do not import any fields. */ }
    this.atomic(()=>{
      this.db.prepare('INSERT INTO quarantine SELECT * FROM live WHERE room=?').run(room);
      this.db.prepare('DELETE FROM live WHERE room=?').run(room);
    });
    return null;
  }
  atomic(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try{ const v=fn();this.db.exec('COMMIT');return v; }
    catch(e){ this.db.exec('ROLLBACK');throw e; }
  }
  save(room,m,{enter=false,finish=false}={}){
    this.atomic(()=>{
      if(!m){this.db.prepare('DELETE FROM live WHERE room=?').run(room);return;}
      if(enter) for(const p of m.players)this.db.prepare('UPDATE seats SET restore=1 WHERE id=?').run(p.id);
      if(m.mode==='island'&&m.island)this.db.prepare('INSERT OR REPLACE INTO island VALUES(?,?)')
        .run(m.players[0].id,JSON.stringify(m.island));
      if(m.mode==='journey'||m.mode==='race')for(const p of m.players)if(p.progress){
        if(m.mode==='race'){
          if(!p.race?.finish||p.race.practice)continue;
          const best=p.progress.best??={};
          if(!best[m.course]||p.race.finish<best[m.course].finish)
            best[m.course]={finish:p.race.finish,splits:p.race.splits};
        }
        if(m.mode==='journey'&&p.earnedStage){
          // A chapter's first clear survives later wipes, disconnects and restarts.
          this.db.prepare('INSERT INTO board VALUES(?,?,?,?,?,?,?) ON CONFLICT(room,kind,id) DO UPDATE SET score=excluded.score, name=excluded.name, stamp=excluded.stamp WHERE excluded.score > board.score')
            .run(room,keyOf(m,p),p.id,p.name,p.earnedStage,0,Date.now());
        }
        if(m.mode==='journey'&&!p.progress.best){
          const old=this.db.prepare('SELECT progress FROM seats WHERE id=?').get(p.id);
          p.progress.best=JSON.parse(old?.progress??'null')?.best||{};
        }
        this.db.prepare('UPDATE seats SET progress=? WHERE id=?').run(JSON.stringify(p.progress),p.id);
      }
      if(finish)this.record(room,m);
      const data=JSON.stringify(m);
      this.db.prepare('INSERT OR REPLACE INTO live VALUES(?,?,?)').run(room,version,JSON.stringify({data,check:digest(data)}));
    });
  }
  record(room,m) {
    if(!this.db.prepare('INSERT OR IGNORE INTO final VALUES(?)').run(m.id).changes)return;
    const now=Date.now(), today=day(now);
    const limited=['floors','bed'].includes(m.mode);
    const group=room+'|'+m.mode+'|'+m.players.map(p=>p.id).sort().join(',');
    let over=false;
    if(limited && !m.result.abort && !m.reports.some(r=>r.ignore)){
      this.db.prepare('DELETE FROM daily WHERE day<?').run(today-1);
      const {count}=this.db.prepare('INSERT INTO daily VALUES(?,?,1) ON CONFLICT(pool,day) DO UPDATE SET count=count+1 RETURNING count').get(group,today);
      over=count>3;
    }
    for(const r of m.reports){
      if(over)r.ignore='同组今日已计 3 场';
      if(!r.ignore&&!m.result.abort&&m.mode!=='island'&&(r.points||limited)){
        const prior=this.db.prepare('SELECT score,extra FROM board WHERE room=? AND kind=? AND id=?').get(room,r.group,r.player);
        let score=r.points,extra=r.secondary;
        const better=!prior || (m.mode==='race'?score<prior.score:score>prior.score);
        if(limited){score+=prior?.score||0;extra+=prior?.extra||0;}
        if((limited||better)&&(!prior||prior.score!==score||prior.extra!==extra))this.db.prepare('INSERT OR REPLACE INTO board VALUES(?,?,?,?,?,?,?)')
          .run(room,r.group,r.player,r.name,score,extra,now);
      }
      this.db.prepare('INSERT OR IGNORE INTO recent VALUES(?,?,?)').run(r.player,m.id,JSON.stringify({...r,stamp:now}));
      this.db.prepare('DELETE FROM recent WHERE id=? AND rowid NOT IN (SELECT rowid FROM recent WHERE id=? ORDER BY rowid DESC LIMIT 10)').run(r.player,r.player);
    }
  }
  stats(room,id){
    const recent=this.db.prepare('SELECT data FROM recent WHERE id=? ORDER BY rowid DESC LIMIT 10').all(id).map(r=>JSON.parse(r.data));
    const rows=this.db.prepare("SELECT kind,id,name,score,extra,rank() OVER(PARTITION BY kind ORDER BY CASE WHEN kind LIKE 'race-%' THEN -score ELSE score END DESC,extra DESC) pos FROM board WHERE room=? ORDER BY kind,pos,stamp").all(room);
    const boards=Object.create(null);
    for(const r of rows){
      const list=boards[r.kind]??=[];
      if(list.length<10||r.id===id)list.push({name:r.name,score:r.score,extra:r.extra,pos:r.pos,self:r.id===id});
    }
    return {recent,boards};
  }
}
