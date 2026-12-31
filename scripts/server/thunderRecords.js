import {hallAccess,THUNDER_TITLE,THUNDER_CAPE} from '../arcade/secret.js';

export function migrateThunder(db){
  // Do not overload campaign first-award slots. A player can keep both
  // 取经归来 and the cape, even after replaying chapter seven on an older client.
  db.exec(`
    CREATE TABLE IF NOT EXISTS thunder_honor(
      room TEXT, id TEXT, game TEXT NOT NULL, worn INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(room,id));
    CREATE TABLE IF NOT EXISTS thunder_reports(
      room TEXT, id TEXT, game TEXT, data TEXT NOT NULL, PRIMARY KEY(room,id,game));
  `);
}

export function honorFor(db,room,id){
  const row=db.prepare('SELECT worn FROM thunder_honor WHERE room=? AND id=?').get(room,id);
  return row ? {title:THUNDER_TITLE,cape:THUNDER_CAPE,worn:!!row.worn} : null;
}

export function equipCape(db,room,id,worn){
  if(typeof worn!=='boolean')return '请选择佩戴或收起披风';
  const edit=db.prepare('UPDATE thunder_honor SET worn=? WHERE room=? AND id=?').run(+worn,room,id);
  if(!edit.changes)return '首次通关听雷殿后解锁披风';
  return worn?'已披上流云雷纹':'披风已收起';
}

export function hallHistory(db,room,id){
  return db.prepare('SELECT data FROM thunder_reports WHERE room=? AND id=? ORDER BY rowid DESC LIMIT 10')
    .all(room,id).map(r=>JSON.parse(r.data));
}

// Invoked inside ArcadeStore.save's live-match transaction. A checkpoint
// retried after a lost response resolves to the same attempt, not a new prize.
export function recordHall(db,room,m,stamp){
  const s=m.journey;
  if(!s||!['cleared','failed'].includes(s.phase)||!m.reports?.length)return;
  const insert=db.prepare('INSERT OR IGNORE INTO thunder_honor(room,id,game) VALUES(?,?,?)');
  const report=db.prepare('INSERT OR IGNORE INTO thunder_reports VALUES(?,?,?,?)');
  const trim=db.prepare('DELETE FROM thunder_reports WHERE room=? AND id=? AND rowid NOT IN (SELECT rowid FROM thunder_reports WHERE room=? AND id=? ORDER BY rowid DESC LIMIT 10)');
  for(const r of m.reports){
    const p=m.players.find(p=>p.id===r.player);
    if(!p||p.left||!p.eligible||p.bot)continue;
    if(r.winner&&s.phase==='cleared'&&s.victors?.includes(p.id)&&hallAccess(p.progress).ok){
      const game=m.id+'/'+s.attempt;
      insert.run(room,p.id,game);
      const saved=db.prepare('SELECT game,worn FROM thunder_honor WHERE room=? AND id=?').get(room,p.id);
      p.wearCape=!!saved.worn;
      p.honor={title:THUNDER_TITLE,cape:THUNDER_CAPE,worn:p.wearCape};
      if(saved.game===game){
        const grant={id:p.id,title:THUNDER_TITLE,skin:THUNDER_CAPE};
        if(!s.awards.some(a=>a.id===p.id))s.awards.push(grant);
        r.rewards=[{title:grant.title,skin:grant.skin}];
      }
    }
    report.run(room,p.id,r.game,JSON.stringify({...r,stamp}));
    trim.run(room,p.id,room,p.id);
  }
}
