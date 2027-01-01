import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { hash, verify } from '@node-rs/argon2';
import { check, digest, fold, validName, password, roles, DAY, pwConfig } from './privateAccountRules.js';
import { PrivateAccounts } from './privateAccounts.js';
import { isOriginalRoom } from './privateWorlds.js';

export { AccountError, check, digest, fold } from './privateAccountRules.js';
export { privateRoomPath } from './privateWorlds.js';

const require = createRequire(import.meta.url);
export const secret = () => randomBytes(24).toString('base64url');
const invalid = '此码无效或已过期，请联系管理员重新领取';
const duplicate = '昵称已保留或已使用，请另填游戏昵称';
const loginAccount = `SELECT a.* FROM accounts a WHERE a.disabled=0 AND NOT EXISTS
  (SELECT 1 FROM private_identities i WHERE i.account=a.id AND i.kind='guest')`;

export class Accounts {
  constructor(directory, catalog, now = Date.now) {
    this.catalog = catalog;
    this.now = now;
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const { DatabaseSync } = require('node:sqlite');
    const file = path.join(directory, 'accounts.sqlite');
    this.db = new DatabaseSync(file);
    fs.chmodSync(file, 0o600);
    this.db.exec(`
      PRAGMA foreign_keys=ON;
      PRAGMA busy_timeout=5000;
      PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS accounts(id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE,
        password TEXT NOT NULL, disabled INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS bindings(account INTEGER REFERENCES accounts, room TEXT NOT NULL,
        owner TEXT NOT NULL, legacy INTEGER NOT NULL, nickname TEXT NOT NULL, alias TEXT NOT NULL,
        role TEXT, PRIMARY KEY(account,room), UNIQUE(room,owner), UNIQUE(room,alias));
      CREATE TABLE IF NOT EXISTS codes(id INTEGER PRIMARY KEY, token TEXT UNIQUE, room TEXT NOT NULL,
        owner TEXT, target INTEGER REFERENCES accounts, expires INTEGER NOT NULL, state TEXT DEFAULT 'open',
        receipt TEXT, kind TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, account INTEGER REFERENCES accounts,
        expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS audit(at INTEGER, action TEXT, subject INTEGER);
      CREATE TABLE IF NOT EXISTS original_rooms(room TEXT PRIMARY KEY NOT NULL);
    `);
    this.private = new PrivateAccounts(this, path.dirname(directory));
  }
  one(sql, ...params) { return this.db.prepare(sql).get(...params); }
  run(sql, ...params) { return this.db.prepare(sql).run(...params); }
  audit(action, id) { this.run('INSERT INTO audit VALUES(?,?,?)', this.now(), action, id); }
  atomic(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  issue({ room = 'default', owner = null, reset = null, replace = null } = {}) {
    return this.atomic(() => {
      if (replace !== null) {
        const old = this.one("SELECT * FROM codes WHERE id=? AND state!='used'", replace);
        check(old, '此码已使用或不存在');
        ({ room, owner, target: reset } = old);
        this.revoke(old.id);
      }
      check(isOriginalRoom(room) && !(reset !== null && owner !== null), '发码参数有误');
      if (reset !== null) {
        check(this.one(loginAccount + ' AND a.id=?', reset), '账号不可用');
        this.run("UPDATE codes SET state='revoked' WHERE target=? AND state='open'", reset);
      } else if (owner !== null) {
        this.catalog(room).lookup(owner);
        check(!this.one('SELECT account FROM bindings WHERE room=? AND owner=?', room, owner), '该存档已有归属');
        this.run("UPDATE codes SET state='revoked' WHERE room=? AND owner=? AND state='open'", room, owner);
      }
      const code = secret();
      const kind = reset !== null ? 'reset' : owner !== null ? 'legacy' : 'new';
      const expires = this.now() + (reset !== null ? 900000 : 7 * DAY);
      const {lastInsertRowid: id} = this.run(
        'INSERT INTO codes(token,room,owner,target,expires,kind) VALUES(?,?,?,?,?,?)',
        digest(code), room, owner, reset, expires, kind);
      this.audit('issue', id);
      return { id, kind, code, expires };
    });
  }
  revoke(id) {
    this.run("UPDATE codes SET state='revoked' WHERE id=? AND state='open'", id);
    this.audit('revoke', id);
  }
  disable(account) {
    this.atomic(() => {
      check(this.run('UPDATE accounts SET disabled=1 WHERE id=?', account).changes, '找不到账号');
      this.run('DELETE FROM sessions WHERE account=?', account);
      this.run("UPDATE guest_devices SET state='forgotten' WHERE account=? AND state IN ('active','sleeping')", account);
      this.run("UPDATE codes SET state='revoked' WHERE target=? AND state='open'", account);
      this.audit('disable', account);
    });
  }
  code(value, reset = false) {
    const row = this.one("SELECT * FROM codes WHERE token=? AND state='open' AND expires>?",
      digest(String(value ?? '').trim()), this.now());
    check(row && isOriginalRoom(row.room) && (row.kind === 'reset') === reset, invalid);
    if (reset) check(this.one(loginAccount + ' AND a.id=?', row.target), invalid);
    return row;
  }
  preview(code) {
    const row = this.code(code);
    const summary = row.owner ? this.catalog(row.room).lookup(row.owner) : null;
    return { kind: row.kind, summary, preview: digest(JSON.stringify([row.id, row.token, summary])) };
  }
  originalCatalog(room) {
    const catalog = this.catalog(room);
    // A new invitation may legitimately precede the first room write. Once we
    // have seen a save, its disappearance must never look like a fresh room.
    if (catalog.exists) this.run('INSERT OR IGNORE INTO original_rooms VALUES(?)', room);
    else if (catalog.exists === false) {
      check(!this.one(`SELECT 1 FROM original_rooms WHERE room=?
        UNION ALL SELECT 1 FROM bindings WHERE room=? AND legacy=1`, room, room),
        '原存档无法读取，请联系管理员', 503);
    }
    return catalog;
  }
  nickname(room, owner, value, catalog, original) {
    const name = value === original ? original : validName(value);
    const alias = fold(name);
    check(!catalog.reserved(alias, owner) &&
      !this.one('SELECT account FROM bindings WHERE room=? AND (alias=? OR owner=?) AND owner<>?',
        room, alias, alias, owner), duplicate);
    return name;
  }
  async register(data) {
    const username = validName(data.username);
    this.code(data.code);
    const encoded = await password(data.password);
    return this.atomic(() => {
      const row = this.code(data.code);
      const {summary, preview} = this.preview(data.code);
      check(data.preview === preview, '存档有变化，请重新核对');
      check(!this.one('SELECT id FROM accounts WHERE username=?', fold(username)), '用户名已使用，请换一个');
      const catalog = this.originalCatalog(row.room);
      let owner = row.owner;
      if (!owner) {
        do { owner = '~' + randomBytes(7).toString('hex').toUpperCase(); }
        while (catalog.reserved(owner) || this.one('SELECT account FROM bindings WHERE room=? AND owner=?', row.room, owner));
      }
      const name = this.nickname(row.room, owner, summary?.name || data.nickname || username, catalog, summary?.name);
      const {lastInsertRowid: id} = this.run('INSERT INTO accounts(username,password) VALUES(?,?)', fold(username), encoded);
      this.run('INSERT INTO bindings VALUES(?,?,?,?,?,?,?)', id, row.room, owner, Number(!!summary),
        name, fold(name), summary?.role ?? null);
      this.run("UPDATE codes SET state='used', receipt=? WHERE id=?", digest(preview), row.id);
      this.audit('register', id);
      return this.session(id, false);
    });
  }
  async reset(data) {
    this.code(data.code, true);
    const encoded = await password(data.password);
    this.atomic(() => {
      const row = this.code(data.code, true);
      check(this.run('UPDATE accounts SET password=? WHERE id=? AND disabled=0', encoded, row.target).changes, invalid);
      this.run('DELETE FROM sessions WHERE account=?', row.target);
      this.run("UPDATE codes SET state='used' WHERE id=?", row.id);
      this.audit('reset', row.target);
    });
  }
  async login(data) {
    const failed = '用户名或密码错误';
    const user = this.one(loginAccount + ' AND a.username=?', fold(String(data.username ?? '')));
    const input = String(data.password ?? '').slice(0, 512);
    const matches = user ? await verify(user.password, input) : await hash(input, pwConfig).then(() => false);
    return this.atomic(() => {
      check(matches && this.one(loginAccount + ' AND a.id=? AND a.password=?',
        user.id, user.password), failed, 401);
      return this.session(user.id, data.remember === true);
    });
  }
  session(id, remember) {
    check(this.one(loginAccount + ' AND a.id=?', id), '账号不可用', 401);
    const token = secret();
    check(!this.one('SELECT 1 FROM guest_devices WHERE token=?', digest(token)));
    this.run('DELETE FROM sessions WHERE expires<=?', this.now());
    this.run('INSERT INTO sessions VALUES(?,?,?)', digest(token), id, this.now() + (remember ? 30 : 0.5) * DAY);
    this.audit('login', id);
    return { token, remember };
  }
  identity(key) {
    return this.private.identity(key);
  }
  logout(key) {
    this.atomic(() => {
      this.run('DELETE FROM sessions WHERE token=?', key);
      this.run(`UPDATE guest_devices SET state='sleeping',generation=generation+1
        WHERE token=? AND state='active'`, key);
    });
  }
  choose(key, { nickname, role }) {
    return this.atomic(() => {
      const user = this.identity(key);
      check(user, '请重新登录', 401);
      check(user.hasOriginal, '请从私人世界入口进入', 403);
      check(roles.includes(role), '请选择角色');
      const catalog = this.originalCatalog(user.room);
      if (user.legacy) catalog.lookup(user.owner);
      const name = this.nickname(user.room, user.owner, nickname || user.nickname, catalog, user.nickname);
      this.run('UPDATE bindings SET nickname=?, alias=?, role=? WHERE account=? AND room=?',
        name, fold(name), role, user.account, user.room);
      return this.identity(key);
    });
  }
}
