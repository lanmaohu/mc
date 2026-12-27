// The server clock defines both calendar boundaries. A season follows the
// actual start of play, while the group quota follows successful settlement.
const DAY = 86400000, OFFSET = 8 * 3600000, LENGTH = 30;
export const beijingDay = ts => Math.floor((ts + OFFSET) / DAY);
const startOfDay = ts => beijingDay(ts) * DAY - OFFSET;
const numberAt = (start, ts) => 1 + Math.floor(Math.max(0, ts - start) / (DAY * LENGTH));
const bands = [
  ['青铜', 0], ['白银', 100], ['黄金', 250], ['钻石', 450], ['云巅', 700]
];
function rating(score, peak) {
  const band = bands.findLastIndex(([,min]) => score >= min);
  const [tier, floor] = bands[band], [next, goal] = bands[band+1] || [];
  return {tier, floor, next, goal, best:bands[peak][0]};
}

// Called under ArcadeStore's BEGIN IMMEDIATE on first launch and migration.
// The epoch is shared across rooms and is never recomputed upon reopening.
export function initializeSeasons(db, now) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS season_config(
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), startMs INTEGER NOT NULL, version INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS season_score(
      room TEXT, season INTEGER, kind TEXT, id TEXT, name TEXT,
      score INTEGER, wins INTEGER, beds INTEGER, streak INTEGER, peak INTEGER,
      PRIMARY KEY(room,season,kind,id)
    );
    CREATE TABLE IF NOT EXISTS season_receipt(
      game TEXT, id TEXT, data TEXT NOT NULL, PRIMARY KEY(game,id)
    );
    CREATE TABLE IF NOT EXISTS season_award(
      room TEXT, season INTEGER, id TEXT, kind TEXT, reward TEXT, game TEXT,
      PRIMARY KEY(room,season,id,kind,reward)
    );
  `);
  db.prepare('INSERT OR IGNORE INTO season_config VALUES(1,?,1)').run(startOfDay(now));
  const {startMs,version} = db.prepare('SELECT startMs,version FROM season_config WHERE singleton=1').get();
  if (version !== 1 || !Number.isSafeInteger(startMs) || startOfDay(startMs) !== startMs) {
    throw new Error('赛季规则版本或起点无效');
  }
  return startMs;
}

const hasTrail = (db, room, number, id) =>
  !!db.prepare("SELECT 1 FROM season_award WHERE room=? AND season=? AND id=? AND kind='*' AND reward='trail'").get(room,number,id);

// The legacy win table and this ledger share one INSERT into final and one
// quota decision. Only a completed, eligible human match reaches scoring.
export function settleSeason(store, room, m, r, now, count) {
  const {db,seasonStart} = store, id = r.player, kind = r.group;
  const number = numberAt(seasonStart, m.seasonStartedAt ?? now);
  const reason = m.practice ? '人机练习单独排行' : m.result.abort ? '比赛中止' : r.ignore;
  if (reason) return {number,delta:0,reason,count};
  const old = db.prepare('SELECT * FROM season_score WHERE room=? AND season=? AND kind=? AND id=?')
    .get(room,number,kind,id) || {score:0,wins:0,beds:0,streak:0,peak:-1};
  const streak = r.winner ? old.streak + 1 : 0;
  const score = Math.max(0, old.score + (r.winner ? (streak >= 3 ? 24 : 20) : m.result.draw ? 0 : -10));
  const wins = old.wins + Number(r.winner), beds = old.beds + r.beds;
  const peak = Math.max(old.peak,bands.findLastIndex(([,min]) => score >= min));
  const award = db.prepare('INSERT OR IGNORE INTO season_award VALUES(?,?,?,?,?,?)');
  if (peak > old.peak) {
    award.run(room,number,id,kind,bands[peak][0],m.id);
  }
  // One trail for the entire room season, regardless of format or rematch.
  const newTrail = streak === 3 && !!award.run(room,number,id,'*','trail',m.id).changes;
  const receipt = {number,count,delta:score-old.score,score,wins,beds,streak,
    ...rating(score,peak),promoted:peak>0 && peak>old.peak,trail:hasTrail(db,room,number,id),newTrail};
  db.prepare('INSERT INTO season_receipt VALUES(?,?,?)').run(m.id,id,JSON.stringify(receipt));
  db.prepare('INSERT OR REPLACE INTO season_score VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(room,number,kind,id,r.name,score,wins,beds,streak,peak);
  return receipt;
}

export function seasonStats(store, room, id) {
  const {db,seasonStart} = store, now = store.clock();
  const number = numberAt(seasonStart,now);
  const daysLeft = Math.min(LENGTH,Math.ceil((seasonStart + number * LENGTH * DAY - now) / DAY));
  const boards = Object.create(null);
  const trails = new Set(db.prepare(`SELECT id FROM season_award WHERE room=? AND season=? AND kind='*' AND reward='trail'`)
    .all(room,number).map(r=>r.id));
  const rows = db.prepare(`
    SELECT * FROM (
      SELECT kind,id,name,score,wins,beds,streak,peak,
        rank() OVER(PARTITION BY kind ORDER BY score DESC,wins DESC,beds DESC) pos,
        row_number() OVER(PARTITION BY kind ORDER BY score DESC,wins DESC,beds DESC,id) slot
      FROM season_score WHERE room=? AND season=?
    ) WHERE slot<=10 OR id=? ORDER BY kind,slot`).all(room,number,id);
  for (const row of rows) {
    const {kind,id:seat,slot,peak,...item} = row;
    const self = seat === id;
    (boards[kind] ??= []).push({...item,...rating(item.score,peak),self,trail:trails.has(seat)});
  }
  const pastTrails = new Set(db.prepare(`SELECT season FROM season_award
    WHERE room=? AND id=? AND season<? AND kind='*' AND reward='trail'`).all(room,id,number).map(r=>r.season));
  const past = db.prepare(`SELECT season AS number,kind,score,peak FROM season_score
    WHERE room=? AND id=? AND season<? ORDER BY season DESC,kind`).all(room,id,number)
    .map(({number,kind,score,peak})=>({number,kind,score,best:bands[peak][0],trail:pastTrails.has(number)}));
  return {number,daysLeft,boards,past};
}
