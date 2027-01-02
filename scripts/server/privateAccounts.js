import { randomBytes, randomInt } from 'node:crypto';
import { check, DAY, digest, fold, password, roles, validName } from './privateAccountRules.js';
import { allocateRoom, isOriginalRoom, isPrivateRoom, verifyWorld } from './privateWorlds.js';

export { privateRoomPath, isPrivateRoom } from './privateWorlds.js';

const lifetime = 90 * DAY;
const expired = '登录已失效，请重新登录';
const unavailable = '私人世界暂时不可用，请联系管理员';
const pick = words => words[randomInt(words.length)];
const nickname = () => pick(['晴天','月光','晨风','彩虹','森林','星空','山谷','云端','向阳','雪地']) +
  pick(['小鹿','小熊','松鼠','海豚','小猫','河狸','小兔','海星','小鲸','小羊']);

// An original account has no private_identities row, even after it creates a
// private world. Membership records are durable ownership, never an entry grant.
export class PrivateAccounts {
  constructor(accounts, saveDir) {
    this.accounts = accounts;
    this.saveDir = saveDir;
    accounts.db.exec(`
      CREATE TABLE IF NOT EXISTS private_identities(
        account INTEGER PRIMARY KEY REFERENCES accounts,
        kind TEXT NOT NULL CHECK(kind IN ('guest','bound')), nickname TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS guest_devices(
        token TEXT PRIMARY KEY NOT NULL, account INTEGER NOT NULL UNIQUE REFERENCES private_identities,
        expires INTEGER NOT NULL, generation INTEGER NOT NULL DEFAULT 0,
        state TEXT NOT NULL CHECK(state IN ('active','sleeping','forgotten','bound')));
      CREATE TABLE IF NOT EXISTS private_worlds(
        room TEXT PRIMARY KEY NOT NULL, host INTEGER NOT NULL UNIQUE REFERENCES accounts,
        state TEXT NOT NULL CHECK(state IN ('creating','ready','recovery')), creation TEXT NOT NULL,
        FOREIGN KEY(host,room) REFERENCES private_members(account,room) DEFERRABLE INITIALLY DEFERRED);
      CREATE TABLE IF NOT EXISTS private_members(
        account INTEGER NOT NULL REFERENCES accounts, room TEXT NOT NULL REFERENCES private_worlds,
        owner TEXT NOT NULL, nickname TEXT NOT NULL, alias TEXT NOT NULL, role TEXT NOT NULL,
        PRIMARY KEY(account,room), UNIQUE(room,owner), UNIQUE(room,alias));
    `);
    // Used on each live lease check. Keep this indexed and free of file I/O.
    this.lookup = accounts.db.prepare(`
      WITH credential AS (
        SELECT account,expires,0 AS guest FROM sessions WHERE token=? AND expires>?
        UNION ALL
        SELECT account,expires,1 FROM guest_devices WHERE token=? AND expires>? AND state='active'
      )
      SELECT c.account,c.expires,c.guest,i.kind,i.nickname AS initial,
        b.room,b.owner,b.nickname,b.alias,b.role,b.legacy,
        w.room AS home,m.owner AS homeOwner,m.nickname AS homeName,m.alias AS homeAlias,m.role AS homeRole
      FROM credential c JOIN accounts a ON a.id=c.account AND a.disabled=0
      LEFT JOIN private_identities i ON i.account=c.account
      LEFT JOIN bindings b ON i.kind IS NULL AND b.account=c.account
      LEFT JOIN private_worlds w ON w.host=c.account AND w.state='ready'
      LEFT JOIN private_members m ON m.account=w.host AND m.room=w.room
      WHERE c.guest=COALESCE(i.kind='guest',0)`);
  }

  identity(key) {
    if (typeof key !== 'string') return;
    const now = this.accounts.now();
    const [row, ambiguous] = this.lookup.all(key, now, key, now);
    if (!row || ambiguous) return;
    const hasOriginal = row.kind === null;
    if (hasOriginal && !isOriginalRoom(row.room)) return;
    const hasHome = !!(row.homeOwner && isPrivateRoom(row.home));
    const user = {
      account:row.account, token:key, expires:row.expires, guest:!!row.guest, hasOriginal, hasHome,
      privateWorld:false, host:false, legacy:0
    };
    if (hasOriginal) {
      const {room, owner, nickname, alias, role, legacy} = row;
      return {...user, room, owner, nickname, alias, role, legacy};
    }
    if (hasHome) return {
      ...user, privateWorld:true, host:true, room:row.home, owner:row.homeOwner,
      nickname:row.homeName, alias:row.homeAlias, role:row.homeRole
    };
    return {...user, room:null, owner:null, nickname:row.initial, alias:fold(row.initial), role:'steve'};
  }

  start(rawDeviceKey) {
    check(typeof rawDeviceKey === 'string' && /^[!-~]{32,}$/.test(rawDeviceKey), '设备凭据无效', 401);
    const key = digest(rawDeviceKey);
    const a = this.accounts;
    return a.atomic(() => {
      const now = a.now();
      check(!a.one('SELECT 1 FROM sessions WHERE token=?', key), expired, 401);
      if (a.one('SELECT 1 FROM guest_devices WHERE token=?', key)) {
        check(a.run(`UPDATE guest_devices SET state='active',expires=?
          WHERE token=? AND expires>? AND state IN ('active','sleeping')`,
          now + lifetime, key, now).changes, expired, 401);
      } else {
        const internal = '~G:' + randomBytes(16).toString('hex').toUpperCase();
        const {lastInsertRowid: id} = a.run("INSERT INTO accounts(username,password) VALUES(?,'!')", internal);
        a.run("INSERT INTO private_identities VALUES(?,'guest',?)", id, nickname());
        a.run("INSERT INTO guest_devices(token,account,expires,state) VALUES(?,?,?,'active')", key, id, now + lifetime);
        a.audit('guest', id);
      }
      const user = this.identity(key);
      check(user?.guest, expired, 401);
      return user;
    });
  }

  renew(key) {
    if (typeof key !== 'string') return false;
    const a = this.accounts;
    const now = a.now();
    return !!a.run(`UPDATE guest_devices SET expires=? WHERE token=? AND state='active' AND expires>?
      AND EXISTS (SELECT 1 FROM accounts a JOIN private_identities i ON i.account=a.id
        WHERE a.id=guest_devices.account AND a.disabled=0 AND i.kind='guest')`, now + lifetime, key, now).changes;
  }

  forget(key) {
    if (typeof key !== 'string') return false;
    // Keep the digest as a tombstone. A delayed start must not recreate this guest.
    return !!this.accounts.run(`UPDATE guest_devices SET state='forgotten'
      WHERE token=? AND state IN ('active','sleeping')`, key).changes;
  }

  #current(user) {
    const current = this.identity(user?.token);
    check(current && current.account === user.account, expired, 401);
    return current;
  }

  #binding(user) {
    const current = this.#current(user);
    const homepage = user.room === null && user.owner === null;
    check(current.guest && (homepage || (current.room === user.room && current.owner === user.owner)),
      '请从首页或自己的私人世界绑定账号', 409);
    return this.accounts.one('SELECT generation FROM guest_devices WHERE token=?', current.token).generation;
  }

  async bind(user, { username, password: input }, stillAuthorized = () => true) {
    const a = this.accounts;
    const {token, account, room, owner} = user ?? {};
    const source = {token, account, room, owner};
    const generation = this.#binding(source);
    check(typeof username === 'string', '请输入用户名');
    const name = fold(validName(username));
    const encoded = await password(input);
    return a.atomic(() => {
      check(this.#binding(source) === generation && stillAuthorized(), expired, 401);
      check(!a.one('SELECT 1 FROM accounts WHERE username=?', name), '用户名已使用，请换一个', 409);
      // The unique device digest identifies this one upgrade, including retries
      // after a lost receipt. The plaintext replacement token is never replayed.
      check(a.run(`UPDATE guest_devices SET state='bound' WHERE account=? AND token=?
        AND generation=? AND state='active' AND expires>?`, account, token, generation, a.now()).changes, expired, 401);
      check(a.run("UPDATE private_identities SET kind='bound' WHERE account=? AND kind='guest'", account).changes, expired, 401);
      check(a.run('UPDATE accounts SET username=?,password=? WHERE id=? AND disabled=0',
        name, encoded, account).changes, expired, 401);
      a.run('DELETE FROM sessions WHERE account=?', account);
      a.run("UPDATE codes SET state='revoked' WHERE target=? AND state='open'", account);
      a.audit('bind', account);
      return a.session(account, false);
    });
  }

  #addMember(user, room) {
    const a = this.accounts;
    let name = user.nickname;
    for (let i = 0; a.one('SELECT 1 FROM private_members WHERE room=? AND alias=?', room, fold(name)); i++) {
      check(i < 16, '暂时无法分配昵称，请重试', 503);
      name = nickname() + pick('一二三四五六七八九') + pick('零一二三四五六七八九') + pick('零一二三四五六七八九');
    }
    let owner;
    do { owner = '~' + randomBytes(7).toString('hex').toUpperCase(); }
    while (a.one('SELECT 1 FROM private_members WHERE room=? AND owner=?', room, owner));
    a.run('INSERT INTO private_members(account,room,owner,nickname,alias,role) VALUES(?,?,?,?,?,?)',
      user.account, room, owner, name, fold(name), user.role || 'steve');
  }

  home(user) {
    const a = this.accounts;
    // Commit ownership before touching a file. A crash on either side of
    // publication retries the same reservation, including the same owner.
    const room = a.atomic(() => {
      const current = this.#current(user);
      const existing = a.one('SELECT room FROM private_worlds WHERE host=?', current.account);
      if (existing) return existing.room;
      const room = allocateRoom(a, this.saveDir);
      a.run("INSERT INTO private_worlds(room,host,state,creation) VALUES(?,?,'creating',?)",
        room, current.account, randomBytes(16).toString('hex'));
      this.#addMember(current, room);
      return room;
    });
    return this.#inRoom(user, room, 'home');
  }

  // Only the online layer can authorize a visit. Call after invitation/seat
  // checks on EACH admission, including returns by a previously known member.
  member(user, room) {
    return this.#inRoom(user, room, 'visit');
  }

  choose(user, appearance) {
    check(appearance && typeof appearance === 'object' && !Array.isArray(appearance), '请选择角色');
    return this.#inRoom(user, user?.room, 'choose', appearance);
  }

  #inRoom(user, room, action, appearance) {
    check(isPrivateRoom(room), '私人世界无效', 403);
    const a = this.accounts;
    const result = a.atomic(() => {
      const current = this.#current(user);
      const world = a.one(`SELECT w.* FROM private_worlds w JOIN accounts a ON a.id=w.host
        JOIN private_members m ON m.account=w.host AND m.room=w.room WHERE w.room=? AND a.disabled=0`, room);
      const host = world?.host === current.account;
      check(world && (action !== 'home' || host) &&
        (world.state === 'ready' || (action === 'home' && world.state === 'creating')), unavailable, 409);
      const get = () => a.one('SELECT * FROM private_members WHERE account=? AND room=?', current.account, room);
      let member = get();
      if (action === 'choose') check(member && member.owner === user.owner, '请重新进入私人世界', 403);
      if (!verifyWorld(a, this.saveDir, world)) {
        a.run("UPDATE private_worlds SET state='recovery' WHERE room=?", room);
        return null;
      }
      if (world.state === 'creating') {
        check(a.run("UPDATE private_worlds SET state='ready' WHERE room=? AND state='creating'", room).changes,
          unavailable, 503);
      }
      if (!member) {
        this.#addMember(current, room);
        member = get();
      }
      if (action === 'choose') {
        const role = appearance.role === undefined ? member.role : appearance.role;
        check(roles.includes(role), '请选择角色');
        check(appearance.nickname === undefined || typeof appearance.nickname === 'string', '请输入游戏昵称');
        const name = appearance.nickname ? validName(appearance.nickname) : member.nickname;
        check(!a.one('SELECT 1 FROM private_members WHERE room=? AND alias=? AND account<>?',
          room, fold(name), current.account), '昵称已使用，请换一个', 409);
        a.run('UPDATE private_members SET nickname=?,alias=?,role=? WHERE account=? AND room=?',
          name, fold(name), role, current.account, room);
        member = get();
      }
      return {...current, ...member, legacy:0, privateWorld:true, host, hasHome:host || current.hasHome};
    });
    // Commit quarantine before surfacing the error. A retry cannot recreate a
    // missing ready world or adopt unrelated data from a colliding filename.
    check(result, unavailable, 503);
    return result;
  }
}
