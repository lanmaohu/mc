import {validRuleState} from '../sky/ruleEngine.js';
import {migrateWorkshop, validSnapshot} from './workshopStore.js';
import {equipCape,hallHistory,honorFor,migrateThunder,recordHall} from './thunderRecords.js';
import {friendlyReport} from '../sky/series.js';
import {migrateJourney, growth, improve, paySand, unlockedFloor, saveFloor, endlessBoards} from './arcadeJourneyRecords.js';
import {beijingDay, initializeSeasons, settleSeason, seasonStats} from './arcadeSeason.js';
import {mergeProgress} from '../arcade/campaign.js';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';

const version = 2;
const digest = payload => createHash('sha256').update(payload).digest('hex');
const supported = mode => mode === 'bed' || mode === 'journey';
const ownsSeat = p => !p.bot && !p.left && !p.returned;
const keyOf = m => m.practice ? ['practice',m.practice,m.difficulty,m.variant].join('-') : m.mode === 'bed' ? ['bed', m.size, m.variant].join('-') : 'journey-' + (m.journey?.count||m.players.length) + (m.difficulty==='hard'?'-hard':'');
const recentMode = "CASE WHEN json_valid(data) THEN json_extract(data,'$.mode') END IN ('bed','journey')";
const rankedBeds = "('bed-1-classic','bed-1-magic','bed-2-classic','bed-2-magic')";

function rewards(m, p) {
  const items = [...(p.rewards || [])];
  for (const {id, stage, title, relic, skin} of m.journey?.awards || []) {
    if (id === p.id && !items.some(r => r.stage === stage)) items.push({stage, title, relic, skin});
  }
  return items;
}

export function results(m, finish) {
  if (!supported(m.mode)) throw new RangeError('玩法已下线');
  if(m.dojo||m.series)return [];
  return m.players.filter(p => !p.bot).map(p => {
    const winner = !p.left && !finish.abort && !finish.draw && (finish.winner
      ? p.team === finish.winner : !!finish.winners?.includes(p.id));
    const s = p.stats || {};
    const report = {
      game:m.id, mode:m.mode, group:keyOf(m), ms:m.time, kills:p.kills || 0, beds:p.beds || 0,
      deaths:s.deaths ?? p.deaths ?? 0, damage:s.damage ?? p.damage ?? 0, resources:s.resources ?? 0,
      healing:s.healing ?? 0, taken:s.taken ?? 0, rescues:s.rescues ?? 0, revives:s.revives ?? 0,
      rewards:rewards(m,p), points:0, secondary:0, name:p.name, player:p.id, reason:finish.reason, winner,
      label:finish.abort ? '已中止' : p.left ? '已离开' : finish.draw ? '平局' : winner ? '获胜' : '战败'
    };
    if(m.mode==='bed'){
      report.mapId=m.mapId||'palace';
      report.duty=p.duty||'';
      if(m.variant==='magic')report.flags=s.flags||0;
      const quit=m.players.some(q=>q.left);
      report.cause=finish.abort?'abort':quit?'leave':finish.reason?.startsWith('时间到')?'timeout':
        finish.draw?'draw':'elimination';
      if(report.cause==='elimination'&&finish.reason==='对方全员出局'&&!winner)report.reason='我方全员出局';
      if(quit&&!finish.abort)report.reason=p.left?'你已离场':finish.draw?'有人退赛，双方平局':
        m.players.some(q=>q.team===p.team&&q.left)?'队友离场，比赛结束':'对方离场，比赛结束';
    }
    if(m.journey?.attempt){
      const s=m.journey;
      report.game=m.id+'/'+s.attempt;
      report.ms=Math.max(0,s.now-s.startedAt);
      if(m.secret){
        report.group='thunder';
        report.secret=true;
        report.winner=!finish.abort&&!!s.victors?.includes(p.id);
        report.label=finish.abort?'已中止':p.left?'已离开':report.winner?'降伏鸣雷大王':'挑战失败';
        return report;
      }
      report.chapter=s.stage;report.difficulty=m.difficulty;
      if(s.teamCombo?.count)report.combos=s.teamCombo.count;
      report.stars=p.earnedStage?(p.starResult?.stars??s.stars):0;
      if(p.starResult)report.starResult=p.starResult;
      if(!finish.abort)report.label=p.earnedStage?'通关':s.phase==='cleared'?'本关未获进度':p.left?'已离开':'挑战失败';
    }
    if (finish.abort || m.workshop) return report;
    if (m.mode === 'bed') {
      report.points = Number(winner);
      report.secondary = report.beds;
      if (m.players.some(q => q.left || q.practice)) report.ignore = '有人退赛';
      else if (m.time < 60000) report.ignore = '对局未满 60 秒';
      else if (!(m.hostile || m.players.some(q => q.beds))) report.ignore = '没有有效交战或拆床';
    } else {
      report.points = m.journey ? p.earnedStage || 0 : p.progress?.cleared?.length || 0;
      if (!report.points) report.ignore = '本次没有新增通关';
      if(!m.journey?.attempt)report.label = '已通 ' + (p.progress?.cleared?.length || 0) + ' 关';
    }
    return report;
  });
}

// The main world can share generation receipts without starting a game session.
export function openArcadeDatabase(saveDir) {
  const dir = path.join(saveDir, '.arcade');
  mkdirSync(dir, {recursive:true, mode:0o700});
  const {DatabaseSync} = createRequire(import.meta.url)('node:sqlite');
  const db = new DatabaseSync(path.join(dir, 'arcade.sqlite'));
  try {
    db.exec('PRAGMA busy_timeout=800; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;');
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}

// A seat is specific to a room + account. No account identity is sent to a match.
export class ArcadeStore {
  constructor(saveDir, clock = () => Date.now()) {
    this.clock = clock;
    const db = this.db = openArcadeDatabase(saveDir);
    try {
      this.seasonStart = this.atomic(() => {
        this.migrate();
        migrateWorkshop(db);
        migrateJourney(db);
        migrateThunder(db);
        return initializeSeasons(db, this.clock());
      });
    } catch (err) {
      db.close();
      throw err;
    }
  }

  migrate() {
    const db = this.db;
    const columns = db.prepare('PRAGMA table_info(live)').all();
    if (columns.length && !columns.some(c => c.name === 'game')) {
      // Old single-table snapshots cannot participate in the new protocol.
      // Archive their original bytes. Keep every restore flag until world re-entry.
      db.exec('ALTER TABLE live RENAME TO live_v1');
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS seats(room TEXT, owner TEXT, id TEXT UNIQUE, progress TEXT, restore INTEGER DEFAULT 0, PRIMARY KEY(room,owner));
      CREATE UNIQUE INDEX IF NOT EXISTS room_seat ON seats(room,id);
      CREATE TABLE IF NOT EXISTS live(room TEXT, game TEXT, version INTEGER, payload TEXT, PRIMARY KEY(room,game));
      CREATE TABLE IF NOT EXISTS live_seats(
        room TEXT NOT NULL, game TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY(room,id),
        FOREIGN KEY(room,id) REFERENCES seats(room,id),
        FOREIGN KEY(room,game) REFERENCES live(room,game) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS match_seats ON live_seats(room,game);
      CREATE TABLE IF NOT EXISTS quarantine(room TEXT, version INTEGER, payload TEXT);
      CREATE TABLE IF NOT EXISTS friendly(room TEXT,id TEXT,series TEXT,data TEXT,PRIMARY KEY(room,id,series));
      CREATE TABLE IF NOT EXISTS recent(id TEXT, game TEXT, data TEXT, PRIMARY KEY(id,game));
      CREATE TABLE IF NOT EXISTS board(room TEXT, kind TEXT, id TEXT, name TEXT, score INTEGER, extra INTEGER, stamp INTEGER, PRIMARY KEY(room,kind,id));
      CREATE TABLE IF NOT EXISTS final(game TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS first_awards(
        room TEXT, id TEXT, difficulty TEXT, stage INTEGER, kind TEXT,
        PRIMARY KEY(room,id,difficulty,stage,kind)
      );
      CREATE TABLE IF NOT EXISTS practice_intro(id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS daily(pool TEXT, day INTEGER, count INTEGER, PRIMARY KEY(pool,day));
    `);
  }

  close() { this.db.close(); }

  seat(room,owner,create=true) {
    const query = this.db.prepare('SELECT id,progress,restore FROM seats WHERE room=? AND owner=?');
    let row = query.get(room,owner);
    if (!row && !create) return null;
    if (!row) {
      this.db.prepare('INSERT OR IGNORE INTO seats(room,owner,id) VALUES(?,?,?)').run(room,owner,randomUUID());
      row = query.get(room,owner);
    }
    const progress = JSON.parse(row.progress);
    // Do not leak legacy time-trial data into a lobby, match or progress check.
    if (progress) delete progress.best;
    return {id:row.id, progress, restore:!!row.restore};
  }

  honor(room,id){return honorFor(this.db,room,id);}
  cape(room,id,worn){return equipCape(this.db,room,id,worn);}
  growth(room,id){return growth(this,room,id);}
  improve(room,id,a){return improve(this,room,id,a);}
  unlockedFloor(room,id,record,strategy){return unlockedFloor(this.db,room,id,record,strategy);}

  introPlayed(id){
    return !!this.db.prepare('SELECT 1 FROM practice_intro WHERE id=?').get(id);
  }

  restored(id) {
    this.db.prepare('UPDATE seats SET restore=0 WHERE id=? AND NOT EXISTS (SELECT 1 FROM live_seats WHERE id=?)').run(id,id);
  }

  load(room) { return this.loadAll(room)[0] ?? null; }

  loadAll(room) {
    const games = [];
    const rows = this.db.prepare('SELECT game,version,payload FROM live WHERE room=? ORDER BY rowid').all(room);
    for (const row of rows) {
      const seats = this.db.prepare('SELECT id FROM live_seats WHERE room=? AND game=?').all(room,row.game);
      const match = decode(row,seats);
      if (match) {
        games.push(match);
      } else {
        this.atomic(() => {
          this.db.prepare('INSERT INTO quarantine(room,version,payload) VALUES(?,?,?)').run(room,row.version,row.payload);
          const floor = this.db.prepare('SELECT * FROM endless_checkpoint WHERE room=? AND game=?').get(room,row.game);
          const prior = floor && decode(floor,seats);
          if(prior?.endless && prior.journey?.phase==='cleared'){
            this.db.prepare('UPDATE live SET version=?,payload=? WHERE room=? AND game=?')
              .run(floor.version,floor.payload,room,row.game);
            games.push(prior);
          }else this.remove(room,row.game);
        });
      }
    }
    return games;
  }

  remove(room,game) {
    this.db.prepare('DELETE FROM live WHERE room=? AND game=?').run(room,game);
  }

  atomic(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const value = fn();
      this.db.exec('COMMIT');
      return value;
    } catch (err) {
      // Older supported Node builds do not expose isTransaction.
      if (this.db.isTransaction !== false) this.db.exec('ROLLBACK');
      throw err;
    }
  }

  save(room,m,{enter=false,finish=false,replace}={}) {
    this.atomic(() => {
      if (!m) {
        // Compatibility for old single-match callers. Never guess between tables.
        const games = this.db.prepare('SELECT game FROM live WHERE room=?').all(room);
        if (games.length > 1) throw new Error('必须指定要退出的比赛');
        if (games.length) this.remove(room,games[0].game);
        return;
      }
      if (!supported(m.mode) || !m.id) throw new RangeError('玩法已下线或对局无效');
      const active = m.players.filter(ownsSeat);
      if (replace) {
        const previous = this.db.prepare('SELECT id FROM live_seats WHERE room=? AND game=?').all(room,replace);
        if (replace === m.id || previous.length !== active.length || !previous.every(s => active.some(p => s.id === p.id))) {
          throw new Error('换边成员已变更');
        }
        this.remove(room,replace);
      }
      if (enter) {
        const mark = this.db.prepare('UPDATE seats SET restore=1 WHERE room=? AND id=?');
        for (const p of active) mark.run(room,p.id);
        if(!m.workshop&&m.mode==='bed'&&m.practice&&m.difficulty==='easy'){
          const started=this.db.prepare('INSERT OR IGNORE INTO practice_intro(id) VALUES(?)');
          for(const p of active)started.run(p.id);
        }
      }
      if (m.mode === 'journey' && !m.endless && !m.dojo && !m.secret) {
        const today=beijingDay(this.clock());
        for (const p of active) if (p.progress) {
          this.saveJourney(room,m,p);
          paySand(this.db,room,m,p,today);
        }
      }
      // One row for each attempt, even if the party retries or ends a
      // seven-stage session without ever playing another chapter.
      if(m.secret)recordHall(this.db,room,m,this.clock());
      else if(!m.dojo&&!m.endless&&m.journey?.attempt){
        if(m.reports?.length){
          const first=m.reports[0].game;
          this.record(room,{...m,id:first,result:m.result||{abort:false}});
        }
      }else if (finish&&!m.workshop&&!m.endless&&!m.dojo) this.record(room,m);
      const data = JSON.stringify(m), payload=JSON.stringify({data,check:digest(data)});
      this.db.prepare(`INSERT INTO live(room,game,version,payload) VALUES(?,?,?,?)
        ON CONFLICT(room,game) DO UPDATE SET version=excluded.version,payload=excluded.payload`)
        .run(room,m.id,version,payload);
      if(m.endless)saveFloor(this.db,room,m,version,payload);

      // Restore, progression, receipts, reports and seat ownership commit together.
      // A unique key also rejects concurrent acquisition through another DB handle.
      this.db.prepare('DELETE FROM live_seats WHERE room=? AND game=?').run(room,m.id);
      const claim = this.db.prepare('INSERT INTO live_seats(room,game,id) VALUES(?,?,?)');
      for (const p of active) claim.run(room,m.id,p.id);
    });
  }

  saveJourney(room,m,p) {
    if (p.earnedStage) {
      p.rewards = rewards(m,p);
      this.db.prepare(`INSERT INTO board VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(room,kind,id) DO UPDATE SET score=excluded.score,name=excluded.name,stamp=excluded.stamp
        WHERE excluded.score > board.score`).run(room,keyOf(m),p.id,p.name,p.earnedStage,0,Date.now());
    }
    // Keep the retired fields on disk only. A departed seat may already be
    // progressing in a different match, so only current players reach this code.
    const old = this.db.prepare('SELECT progress FROM seats WHERE room=? AND id=?').get(room,p.id);
    const prior = JSON.parse(old?.progress ?? 'null');
    const progress = {...prior,...(m.journey?.attempt?mergeProgress(prior,p.progress):p.progress)};
    if(m.journey?.attempt&&m.journey.awards.some(r=>r.id===p.id)){
      const claim=this.db.prepare('INSERT OR IGNORE INTO first_awards VALUES(?,?,?,?,?)');
      for(const award of m.journey.awards){
        if(award.id!==p.id)continue;
        for(const kind of ['title','relic','skin','seal']){
          if(kind==='seal'?m.difficulty!=='hard':!!award[kind])claim.run(room,p.id,m.difficulty,award.stage,kind);
        }
      }
    }
    if (prior?.best) progress.best = prior.best;
    this.db.prepare('UPDATE seats SET progress=? WHERE room=? AND id=?')
      .run(JSON.stringify(progress),room,p.id);
  }

  record(room,m) {
    if(m.workshop)return;
    if (!supported(m.mode)) throw new RangeError('玩法已下线');
    if(m.secret)return;
    if(m.series){
      const insert=this.db.prepare('INSERT OR IGNORE INTO friendly VALUES(?,?,?,?)');
      const trim=this.db.prepare('DELETE FROM friendly WHERE room=? AND id=? AND rowid NOT IN (SELECT rowid FROM friendly WHERE room=? AND id=? ORDER BY rowid DESC LIMIT 10)');
      for(const p of m.players){
        insert.run(room,p.id,m.series.id,JSON.stringify(friendlyReport(m,p)));
        trim.run(room,p.id,room,p.id);
      }
      return;
    }
    if (!this.db.prepare('INSERT OR IGNORE INTO final VALUES(?)').run(m.id).changes) return;
    const now = this.clock(), today = beijingDay(now);
    const limited = m.mode === 'bed';
    let count, over = false;
    if (limited && !m.practice && !m.result.abort && !m.reports.some(r => r.ignore)) {
      const group = room + '|bed|' + m.players.filter(p=>!p.bot).map(p => p.id).sort().join(',');
      this.db.prepare('DELETE FROM daily WHERE day<?').run(today-1);
      const quota = this.db.prepare(`INSERT INTO daily VALUES(?,?,1)
        ON CONFLICT(pool,day) DO UPDATE SET count=count+1 WHERE count<3 RETURNING count`).get(group,today);
      count = quota?.count ?? 3;
      over = !quota;
    }
    for (const r of m.reports) {
      if (over) r.ignore = '同组今日已计 3 场';
      if (limited) r.season = settleSeason(this,room,m,r,now,count);
      if (!r.ignore && !m.result.abort && (r.points || limited)) {
        const prior = this.db.prepare('SELECT score,extra FROM board WHERE room=? AND kind=? AND id=?').get(room,r.group,r.player);
        const score = r.points + (limited ? prior?.score || 0 : 0);
        const extra = r.secondary + (limited ? prior?.extra || 0 : 0);
        if (!prior || score > prior.score || (limited && extra > prior.extra)) {
          this.db.prepare('INSERT OR REPLACE INTO board VALUES(?,?,?,?,?,?,?)').run(room,r.group,r.player,r.name,score,extra,now);
        }
      }
      this.db.prepare('INSERT OR IGNORE INTO recent VALUES(?,?,?)').run(r.player,m.id,JSON.stringify({...r,stamp:now}));
      this.db.prepare(`DELETE FROM recent WHERE rowid IN (
        SELECT rowid FROM recent WHERE id=? AND ${recentMode} ORDER BY rowid DESC LIMIT -1 OFFSET 10
      )`).run(r.player);
    }
  }

  wins(room,id) {
    return this.db.prepare(`SELECT COALESCE(sum(score),0) AS n FROM board
      WHERE room=? AND id=? AND kind IN ${rankedBeds}`).get(room,id).n;
  }

  stats(room,id) {
    const recent = this.db.prepare(`SELECT data FROM recent WHERE id=? AND ${recentMode}
      AND NOT EXISTS (SELECT 1 FROM seats WHERE id=? AND room<>?)
      ORDER BY rowid DESC LIMIT 10`).all(id,id,room).map(row => JSON.parse(row.data));
    const rows = this.db.prepare(`SELECT kind,id,name,score,extra,
      rank() OVER(PARTITION BY kind ORDER BY score DESC,extra DESC) pos FROM board
      WHERE room=? AND (kind IN ${rankedBeds} OR kind GLOB 'practice-*-*-*' OR kind IN ('journey-1','journey-2','journey-3','journey-4','journey-1-hard','journey-2-hard','journey-3-hard','journey-4-hard'))
      ORDER BY kind,pos,stamp`).all(room);
    const boards = Object.create(null);
    for (const r of rows) {
      const list = boards[r.kind] ??= [];
      if (list.length < 10 || r.id === id) list.push({name:r.name,score:r.score,extra:r.extra,pos:r.pos,self:r.id===id});
    }
    const friendly=this.db.prepare('SELECT data FROM friendly WHERE room=? AND id=? ORDER BY rowid DESC LIMIT 10')
      .all(room,id).map(r=>JSON.parse(r.data));
    const thunder=hallHistory(this.db,room,id);
    return {recent,boards,...(thunder.length?{thunder}:{}),...(friendly.length?{friendly}:{}),endless:endlessBoards(this.db,room,id),strategy:endlessBoards(this.db,room,id,true),wins:this.wins(room,id),season:seasonStats(this,room,id)};
  }
}

function decode(row,seats) {
  try {
    const {data,check} = JSON.parse(row.payload);
    if (row.version !== version || typeof data !== 'string' || digest(data) !== check) return null;
    const m = JSON.parse(data);
    if (m?.id !== row.game || !supported(m.mode) || !Number.isFinite(m.time) ||
        !Array.isArray(m.players) || !m.players.length || m.players.length > 4 ||
        !m.players.every(p => p.id && [p.x,p.y,p.z,p.hp].every(Number.isFinite)) ||
        new Set(m.players.map(p => p.id)).size !== m.players.length) return null;
    if(!validSnapshot(m)||!validRuleState(m))return null;
    const active = m.players.filter(ownsSeat);
    if (active.length !== seats.length || !seats.every(s => active.some(p => p.id === s.id))) return null;
    return m;
  } catch {
    return null;
  }
}
