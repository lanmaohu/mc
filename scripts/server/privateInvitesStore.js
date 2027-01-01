import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AccountError, digest, secret } from './accounts.js';

const DAY = 24 * 60 * 60 * 1000;
const unavailable = () => new AccountError('邀请服务暂时不可用，请稍后再试', 503);

// The key never goes into SQLite. Never follow a link, overwrite an existing key
// or silently accept a partial write, a shared file or overly broad permissions.
function loadKey(saveDir) {
  const dir = path.join(saveDir, '.private');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const safe = stat => !(stat.mode & 0o077) && stat.uid === process.getuid();
  const parent = fs.lstatSync(dir);
  if (!parent.isDirectory() || !safe(parent)) return null;
  const file = path.join(dir, 'invites.key');
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  try {
    fs.writeFileSync(file, randomBytes(32), { flag: 'wx', mode: 0o600, flush: true });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const fd = fs.openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || !safe(stat) || stat.size !== 32) return null;
    return fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function context(link) {
  return Buffer.from(JSON.stringify([link.room, link.account, link.nickname, link.hash, link.expiresAt]));
}

function seal(key, link, token) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(context(link));
  const data = Buffer.concat([cipher.update(token, 'ascii'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]);
}

function recover(key, link) {
  // 12-byte IV, 16-byte authentication tag and 32 ASCII bytes from secret().
  if (!key || !link || link.sealed?.length !== 12 + 16 + 32) return null;
  try {
    const data = Buffer.from(link.sealed);
    const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
    cipher.setAuthTag(data.subarray(12, 28));
    cipher.setAAD(context(link));
    const token = Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('ascii');
    return digest(token) === link.hash ? token : null;
  } catch {
    return null;
  }
}

// There is one authoritative WS service per game database. A new boot fences
// the preceding instance, including delayed writes from its timers and sockets.
export function openInviteStore(db, saveDir, at) {
  let key;
  try { key = loadKey(saveDir); } catch { key = null; }
  const instance = secret();
  const keyId = key && createHash('sha256').update(key).digest('hex');
  db.exec(`
    CREATE TABLE IF NOT EXISTS private_invite_runtime(
      id INTEGER PRIMARY KEY CHECK(id=1), instance TEXT NOT NULL, keyId TEXT);
    CREATE TABLE IF NOT EXISTS private_invites(
      room TEXT PRIMARY KEY, account INTEGER NOT NULL, nickname TEXT NOT NULL,
      hash TEXT UNIQUE NOT NULL, expiresAt INTEGER NOT NULL, sealed BLOB NOT NULL);
    CREATE INDEX IF NOT EXISTS private_invites_expiry ON private_invites(expiresAt);
  `);
  const runtime = db.prepare('SELECT instance, keyId FROM private_invite_runtime WHERE id=1');
  const current = () => runtime.get()?.instance === instance;
  function atomic(fn) {
    db.exec('SAVEPOINT private_invites_write');
    try {
      const result = fn();
      db.exec('RELEASE private_invites_write');
      return result;
    } catch (error) {
      db.exec('ROLLBACK TO private_invites_write; RELEASE private_invites_write');
      throw error;
    }
  }
  atomic(() => {
    const previous = runtime.get();
    // A replacement key must never re-enable links issued with a lost key.
    if (key && previous?.keyId !== keyId) db.exec('DELETE FROM private_invites');
    db.prepare('DELETE FROM private_invites WHERE expiresAt<=?').run(at);
    db.prepare('INSERT OR REPLACE INTO private_invite_runtime VALUES(1,?,?)')
      .run(instance, keyId ?? previous?.keyId ?? null);
  });
  const byRoom = db.prepare('SELECT * FROM private_invites WHERE room=? AND expiresAt>?');
  const byHash = db.prepare('SELECT * FROM private_invites WHERE hash=? AND expiresAt>?');
  function write(fn) {
    return atomic(() => {
      if (!current()) throw unavailable();
      return fn();
    });
  }
  return {
    current,
    find(hash, time) {
      const link = key && byHash.get(hash, time);
      return recover(key, link) ? link : null;
    },
    room(room, time) {
      const link = key && byRoom.get(room, time);
      return recover(key, link) ? link : null;
    },
    rename(link, nickname) {
      const token = recover(key, link);
      if (!token) throw unavailable();
      const sealed = seal(key, { ...link, nickname }, token);
      write(() => db.prepare('UPDATE private_invites SET nickname=?, sealed=? WHERE room=? AND hash=?')
        .run(nickname, sealed, link.room, link.hash));
    },
    copy(room, account, nickname, rotate, time) {
      if (!key) throw unavailable();
      return write(() => {
        const old = byRoom.get(room, time);
        if (old && old.account !== account) throw new AccountError('无法操作此邀请', 409);
        if (old && !rotate) {
          const token = recover(key, old);
          if (!token) throw unavailable();
          return { token, expiresAt: old.expiresAt };
        }
        const token = secret();
        const link = { room, account, nickname, hash: digest(token), expiresAt: time + DAY };
        db.prepare(`INSERT INTO private_invites
          (room, account, nickname, hash, expiresAt, sealed) VALUES(?,?,?,?,?,?)
          ON CONFLICT(room) DO UPDATE SET account=excluded.account, nickname=excluded.nickname,
            hash=excluded.hash, expiresAt=excluded.expiresAt, sealed=excluded.sealed`)
          .run(room, account, nickname, link.hash, link.expiresAt, seal(key, link, token));
        return { token, expiresAt: link.expiresAt };
      });
    },
    stop(room, account) {
      return write(() => db.prepare('DELETE FROM private_invites WHERE room=? AND account=?')
        .run(room, account).changes);
    },
    sweep(time) {
      return write(() => db.prepare('DELETE FROM private_invites WHERE expiresAt<=? RETURNING room').all(time));
    }
  };
}
