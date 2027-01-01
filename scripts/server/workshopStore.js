import { randomUUID, createHash } from 'node:crypto';
import { chatLength } from '../chatRules.js';
import { checkCards } from '../sky/workshopCards.js';
import { checkRules } from '../sky/workshopRules.js';

export function migrateWorkshop(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS workshop_works (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, version INTEGER NOT NULL,
      stamp INTEGER NOT NULL, UNIQUE(owner, name)
    );
    CREATE TABLE IF NOT EXISTS workshop_versions (
      id TEXT NOT NULL REFERENCES workshop_works(id) ON DELETE CASCADE,
      version INTEGER NOT NULL, name TEXT NOT NULL, rules TEXT NOT NULL,
      PRIMARY KEY(id, version)
    );
    CREATE TABLE IF NOT EXISTS workshop_receipts (
      owner TEXT NOT NULL, request TEXT NOT NULL, fingerprint TEXT NOT NULL, savedId TEXT,
      PRIMARY KEY(owner, request)
    );
  `);
  // A pre-V2 row (including a retained historic version) has six values and no cards.
  const columns = db.prepare('PRAGMA table_info(workshop_versions)').all().map(c=>c.name);
  if(!columns.includes('format')) db.exec('ALTER TABLE workshop_versions ADD COLUMN format INTEGER NOT NULL DEFAULT 1');
  if(!columns.includes('cards')) db.exec("ALTER TABLE workshop_versions ADD COLUMN cards TEXT NOT NULL DEFAULT '[]'");
}

const invalid = error => ({error});
function title(value) {
  if(typeof value !== 'string' || Buffer.byteLength(value)>256 ||
    /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(value))return '';
  const name=value.trim().normalize('NFC');
  return chatLength(name)<=16 && /[^\s\p{Default_Ignorable_Code_Point}\p{Mn}\p{Me}\u2800]/u.test(name) ? name : '';
}

function restore(row) {
  if(!row) return null;
  const head={name:title(row.name)||'损坏的作品',version:row.version};
  try {
    const rules=checkRules(JSON.parse(row.rules)), cards=checkCards(JSON.parse(row.cards));
    if(rules && cards && row.format===(cards.length?2:1) && title(row.name)===row.name)
      return {...head,rules,cards};
  } catch {
    // Isolate this version only. A healthy previous version can still be restored.
  }
  return {...head,corrupt:true};
}

export function listWorks(db,owner,v2=true) {
  const rows=db.prepare(`SELECT w.id,v.version,v.name,v.rules,v.format,v.cards FROM workshop_works w
    JOIN workshop_versions v ON w.id=v.id WHERE w.owner=?
    ORDER BY w.stamp DESC,w.id,v.version DESC`).all(owner);
  const works=new Map();
  for(const row of rows){
    const snapshot=restore(row);
    if(!works.has(row.id))works.set(row.id,{id:row.id,...snapshot,versions:[]});
    works.get(row.id).versions.push(snapshot);
  }
  // A legacy editor must not be able to revert a V2 work by opening an older version.
  return [...works.values()].filter(work=>v2||work.versions.every(v=>!v.corrupt && !v.cards.length));
}

// Never trust a client-supplied name, author, version or balance for an invitation.
function currentVersion(db,owner,id,version) {
  if(typeof id!=='string'||!Number.isSafeInteger(version))return null;
  const row=db.prepare(`SELECT v.version,v.name,v.rules,v.format,v.cards FROM workshop_works w
    JOIN workshop_versions v ON w.id=v.id AND w.version=v.version
    WHERE w.owner=? AND w.id=? AND w.version=?`).get(owner,id,version);
  return restore(row);
}

export function loadWork(db,owner,id,version) {
  const current=currentVersion(db,owner,id,version);
  return current && !current.corrupt ? {id,...current} : null;
}

export function changeWork(store,owner,a,v2=Object.hasOwn(a,'cards')) {
  const {requestId,action,id,version}=a, deleting=action==='delete';
  const supplied=Object.hasOwn(a,'cards');
  const cards=supplied?checkCards(a.cards):[];
  if(!cards || (!v2 && supplied) || (v2 && !deleting && !supplied))
    return invalid('规则卡片无效，请刷新到新版后再试。');
  const format=cards.length?2:1;
  const name=title(a.name), rules=checkRules(a.rules);
  if(!deleting && !name)return invalid('请输入 1–16 个字的单行名称。');
  if(!deleting && !rules)return invalid('六项规则有误，请检查数值和步长。');
  if(!Number.isSafeInteger(version)||version<0||
    (id==null ? deleting||version!==0 : typeof id!=='string'||!id||id.length>64||version===0))
    return invalid('作品版本无效，请刷新我的玩法。');
  const fingerprint=createHash('sha256').update(JSON.stringify(supplied?[action,id,version,name,rules,format,cards]:[action,id,version,name,rules])).digest('hex');
  const db=store.db;
  return store.atomic(()=>{
    const prior=db.prepare('SELECT * FROM workshop_receipts WHERE owner=? AND request=?').get(owner,requestId);
    if(prior)return prior.fingerprint===fingerprint ? {savedId:prior.savedId} : invalid('重复请求内容不一致，请刷新后再试。');
    const current=id && currentVersion(db,owner,id,version);
    if(current && !v2 && (current.corrupt || current.cards.length ||
        db.prepare('SELECT 1 FROM workshop_versions WHERE id=? AND format<>1').get(id)))
      return invalid('此作品含新版规则，请刷新到新版后再操作。');
    if(id&&!current)return invalid('作品已更新或不可用，请刷新列表或另存草稿。');
    const workId=id??randomUUID();
    if(deleting){
      db.prepare('DELETE FROM workshop_works WHERE owner=? AND id=?').run(owner,id);
    }else{
      if(!id && db.prepare('SELECT count(*) n FROM workshop_works WHERE owner=?').get(owner).n>=20)
        return invalid('已经保存了 20 个玩法，请先删除一个。');
      if(db.prepare('SELECT 1 FROM workshop_works WHERE owner=? AND name=? AND id<>?').get(owner,name,workId))
        return invalid('已有同名玩法，请换个名称。');
      const data=JSON.stringify(rules), cardData=JSON.stringify(cards);
      if(!current||current.corrupt||name!==current.name||data!==JSON.stringify(current.rules)||cardData!==JSON.stringify(current.cards)){
        const next=version+1;
        if(id)db.prepare('UPDATE workshop_works SET name=?,version=?,stamp=? WHERE id=? AND owner=?')
          .run(name,next,store.clock(),workId,owner);
        else db.prepare('INSERT INTO workshop_works(id,owner,name,version,stamp) VALUES(?,?,?,?,?)')
          .run(workId,owner,name,next,store.clock());
        db.prepare('INSERT INTO workshop_versions(id,version,name,rules,format,cards) VALUES(?,?,?,?,?,?)')
          .run(workId,next,name,data,format,cardData);
        db.prepare('DELETE FROM workshop_versions WHERE id=? AND version<=?').run(workId,next-10);
      }
    }
    const savedId=deleting?null:workId;
    db.prepare('INSERT INTO workshop_receipts(owner,request,fingerprint,savedId) VALUES(?,?,?,?)')
      .run(owner,requestId,fingerprint,savedId);
    return {savedId};
  });
}

export function validSnapshot(m) {
  if (!Object.hasOwn(m,'workshop')) return true;
  const w=m.workshop;
  const supported = w?.format===1 ? w.cards===undefined || checkCards(w.cards)?.length===0 :
    w?.format===2 && checkCards(w.cards)?.length>0;
  return supported && !!checkRules(w.rules) && !!title(w.name) && typeof w.author==='string' &&
    m.mode==='bed' && m.variant==='magic' && m.mapId==='palace' && !m.series &&
    m.players.some(p=>!p.bot && p.id===w.creator) &&
    (m.practice ? m.practice==='solo' && m.difficulty==='normal' && m.size===1 && w.version===0 :
      typeof w.id==='string' && Number.isSafeInteger(w.version) && w.version>0);
}

export function publicWorkshop(w,seatId) {
  const mine=w.creator===seatId;
  return {format:w.format,...(w.format===2?{cards:w.cards}:{}),mine,...(mine&&w.id?{id:w.id}:{}),name:w.name,author:w.author,version:w.version,rules:w.rules};
}
