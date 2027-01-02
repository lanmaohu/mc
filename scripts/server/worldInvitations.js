import fs from 'node:fs';
import path from 'node:path';
import { createHmac, randomBytes } from 'node:crypto';
import { check, DAY, digest } from './privateAccountRules.js';
import { opaqueId, denied } from './worldDirectory.js';

export const invalid = '邀请已使用或失效，请房主另发一条邀请';
export const pending = '正在确认邀请，请稍后重试';
const unavailable = '邀请服务暂时不可用，请联系管理员';
const tokenPattern = /^v5_[A-Za-z0-9_-]{32}$/;

// Keep the retry key outside SQLite. An old link is verified by its digest
// even if the owner loses their copy or the retry key is later rotated.
function readKey(dir) {
  const folder = path.join(dir,'.private');
  fs.mkdirSync(folder,{mode:0o700,recursive:true});
  const safe = stat => stat.uid === process.getuid() && !(stat.mode & 0o077);
  const parent = fs.lstatSync(folder);
  check(parent.isDirectory() && safe(parent),unavailable,503);
  const file = path.join(folder,'world-invites.key');
  try { fs.writeFileSync(file,randomBytes(32),{mode:0o600,flag:'wx',flush:true}); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  const fd = fs.openSync(file,fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    check(safe(stat) && stat.isFile() && stat.size === 32 && stat.nlink === 1,unavailable,503);
    return fs.readFileSync(fd);
  } finally { fs.closeSync(fd); }
}

// Every mutation is called under BEGIN IMMEDIATE. A server restart fences the
// preceding WS service, releasing only uncommitted reservations.
export function openWorldInvitations(a,saveDir,directory) {
  const boot = opaqueId();
  a.atomic(() => {
    a.db.exec(`
      CREATE TABLE IF NOT EXISTS world_runtime(id INTEGER PRIMARY KEY CHECK(id=1), boot TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS world_invites(
        inviteId TEXT PRIMARY KEY NOT NULL, worldId TEXT NOT NULL REFERENCES world_directory,
        issuer INTEGER NOT NULL REFERENCES accounts, requestHash TEXT NOT NULL,
        hash TEXT UNIQUE NOT NULL, createdAt INTEGER NOT NULL, expiresAt INTEGER NOT NULL,
        state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','used','revoked')),
        holdId TEXT, heldBy INTEGER REFERENCES accounts, until INTEGER,
        usedBy INTEGER REFERENCES accounts, usedAt INTEGER, usedEpoch INTEGER,
        UNIQUE(worldId,issuer,requestHash));
      CREATE INDEX IF NOT EXISTS world_open_invites ON world_invites(worldId,state,expiresAt);
      UPDATE world_invites SET holdId=NULL,heldBy=NULL,until=NULL WHERE holdId IS NOT NULL;
    `);
    a.run('INSERT OR REPLACE INTO world_runtime VALUES(1,?)',boot);
  });
  const generation = a.db.prepare('SELECT 1 FROM world_runtime WHERE id=1 AND boot=?');
  const running = () => !!generation.get(boot);
  const live = link => link?.state === 'open' && link.expiresAt > a.now();
  function lookup(token) {
    if (typeof token !== 'string' || !tokenPattern.test(token)) return;
    const link = a.one('SELECT * FROM world_invites WHERE hash=?',digest(token));
    if (link && directory.world(link.worldId)?.host === link.issuer) return link;
  }
  function preview(token) {
    const link = running() && lookup(token);
    const status = live(link) ? 'ok' : 'invalid';
    return link && directory.resolve(link.worldId) ? {status,worldId:link.worldId} : {status};
  }

  function invite(row,requestId) {
    check(typeof requestId === 'string' && /^[A-Za-z0-9_-]{8,96}$/.test(requestId),'邀请请求无效');
    const {worldId,host} = row, createdAt = a.now();
    const requestHash = digest(requestId);
    const old = a.one('SELECT * FROM world_invites WHERE worldId=? AND issuer=? AND requestHash=?',
      worldId,host,requestHash);
    check(!old || live(old),invalid,409);
    const inviteId = old?.inviteId ?? opaqueId();
    const expiresAt = old?.expiresAt ?? createdAt + DAY;
    const token = 'v5_' + createHmac('sha256',readKey(saveDir))
      .update(JSON.stringify([worldId,host,inviteId,requestId,expiresAt])).digest('base64url').slice(0,32);
    if (old) check(old.hash === digest(token),unavailable,503);
    else {
      a.run(`INSERT INTO world_invites(inviteId,worldId,issuer,requestHash,hash,createdAt,expiresAt)
        VALUES(?,?,?,?,?,?,?)`,inviteId,worldId,host,requestHash,digest(token),createdAt,expiresAt);
      a.audit('world_invite',host);
    }
    return {inviteId,token,expiresAt};
  }

  function manage(row) {
    const members = a.db.prepare(`SELECT m.memberId,p.nickname,m.joinedAt
      FROM world_members m JOIN world_appearances p ON p.room=? AND p.account=m.account AND p.owner=m.owner
      WHERE m.worldId=? AND m.revoked=0 AND m.account<>? ORDER BY m.joinedAt DESC,m.rowid DESC`)
      .all(row.room,row.worldId,row.host).map(m => ({...m}));
    const invites = a.db.prepare(`SELECT inviteId,createdAt,expiresAt FROM world_invites
      WHERE worldId=? AND issuer=? AND state='open' AND expiresAt>? ORDER BY createdAt DESC,rowid DESC`)
      .all(row.worldId,row.host,a.now()).map(i => ({...i}));
    return {...directory.card(row,row.host),members,invites};
  }

  function control(user, action, data) {
    const identity = directory.current(user);
    const row = directory.world(data?.worldId);
    check(row,denied,403);
    const member = directory.membership(row,identity.account);
    const host = row.host === identity.account;
    check(member && !member.revoked && (action === 'leave' ? !host : host),denied,403);
    switch (action) {
      case 'manage': return manage(row);
      case 'invite':
        directory.verify(row);
        return invite(row,data.requestId);
      case 'revoke':
        check(typeof data.inviteId === 'string' && a.run(`UPDATE world_invites SET state='revoked',
          holdId=NULL,heldBy=NULL,until=NULL WHERE worldId=? AND issuer=? AND inviteId=?
          AND state='open' AND expiresAt>?`,row.worldId,row.host,data.inviteId,a.now()).changes,invalid,409);
        break;
      case 'visibility':
        check(typeof data.listed === 'boolean','参观设置无效');
        if (!!row.listed !== data.listed) {
          a.run('UPDATE world_directory SET listed=?,revision=revision+1 WHERE worldId=?',
            Number(data.listed),row.worldId);
        }
        break;
      case 'leave':
      case 'remove': {
        const memberId = host ? data.memberId : member.memberId;
        check(typeof memberId === 'string' && a.run(`UPDATE world_members SET revoked=1,epoch=epoch+1
          WHERE worldId=? AND memberId=? AND account IS NOT ? AND revoked=0`,
          row.worldId,memberId,row.host).changes,denied,403);
        break;
      }
      default: check(false,'没有该操作',404);
    }
    a.audit('world_' + action,identity.account);
    return {ok:true};
  }

  function hold(link,id,account,until) {
    check(a.run(`UPDATE world_invites SET holdId=?,heldBy=?,until=? WHERE inviteId=?
      AND state='open' AND expiresAt>? AND (holdId IS NULL OR until<=?)`,
      id,account,until,link.inviteId,a.now(),a.now()).changes,pending,409);
  }
  function release(id,account) {
    return !!a.run(`UPDATE world_invites SET holdId=NULL,heldBy=NULL,until=NULL
      WHERE holdId=? AND heldBy=? AND state='open'`,id,account).changes;
  }
  function held({inviteId,id,user}) {
    return a.one(`SELECT 1 FROM world_invites WHERE inviteId=? AND worldId=? AND holdId=? AND heldBy=?
      AND state='open' AND expiresAt>? AND until>?`,inviteId,user.worldId,id,user.account,a.now(),a.now());
  }
  function consume({inviteId,id},user,row) {
    const now = a.now();
    check(a.run(`UPDATE world_invites SET state='used',usedBy=?,usedAt=?,usedEpoch=?,
      holdId=NULL,heldBy=NULL,until=NULL WHERE inviteId=? AND worldId=? AND issuer=?
      AND holdId=? AND heldBy=? AND state='open' AND expiresAt>? AND until>?`,
      user.account,now,user.epoch,inviteId,row.worldId,row.host,id,user.account,now,now).changes,invalid,409);
    a.audit('world_join',user.account);
  }
  return {running,lookup,live,preview,control,hold,held,release,consume};
}
