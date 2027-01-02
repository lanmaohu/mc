import { randomBytes } from 'node:crypto';
import { check, fold, roles, validName } from './privateAccountRules.js';
import { isOriginalRoom, isPrivateRoom, verifyWorld } from './privateWorlds.js';

export const opaqueId = () => randomBytes(16).toString('hex');
export const denied = '没有这个世界的编辑资格，请房主另发邀请';
export const recovery = '世界存档暂时无法读取，请联系管理员恢复';
const duplicate = '昵称已使用，请换一个';

export function installDirectory(a) {
  a.db.exec(`
    CREATE TABLE IF NOT EXISTS world_directory(
      worldId TEXT PRIMARY KEY NOT NULL, room TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
      host INTEGER REFERENCES accounts, listed INTEGER NOT NULL DEFAULT 1 CHECK(listed IN (0,1)),
      revision INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS world_members(
      worldId TEXT NOT NULL REFERENCES world_directory, account INTEGER NOT NULL REFERENCES accounts,
      owner TEXT NOT NULL, memberId TEXT UNIQUE NOT NULL, joinedAt INTEGER NOT NULL,
      epoch INTEGER NOT NULL DEFAULT 1, revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1)),
      PRIMARY KEY(worldId, account), UNIQUE(worldId,owner));
    CREATE INDEX IF NOT EXISTS world_members_by_account ON world_members(account,revoked);
    -- Older identities must still resolve exactly one binding on login. New
    -- profiles on original maps therefore have their own compatibility index.
    CREATE TABLE IF NOT EXISTS world_profiles(
      account INTEGER NOT NULL REFERENCES accounts, room TEXT NOT NULL REFERENCES world_directory(room),
      owner TEXT NOT NULL, nickname TEXT NOT NULL, alias TEXT NOT NULL, role TEXT NOT NULL,
      PRIMARY KEY(account,room), UNIQUE(room,owner), UNIQUE(room,alias));
    CREATE TRIGGER IF NOT EXISTS protect_world_profiles_insert BEFORE INSERT ON bindings
    WHEN EXISTS (SELECT 1 FROM world_profiles p WHERE p.room=NEW.room AND
      (p.account=NEW.account OR p.owner=NEW.owner OR p.alias=NEW.alias))
    BEGIN SELECT RAISE(ABORT, 'Reserved profile'); END;
    CREATE TRIGGER IF NOT EXISTS protect_world_profiles_update BEFORE UPDATE OF alias,owner,room,account ON bindings
    WHEN EXISTS (SELECT 1 FROM world_profiles p WHERE p.room=NEW.room AND
      (p.account=NEW.account OR p.owner=NEW.owner OR p.alias=NEW.alias))
    BEGIN SELECT RAISE(ABORT, 'Reserved profile'); END;
    CREATE VIEW IF NOT EXISTS world_appearances AS
      SELECT account,room,owner,nickname,alias,role,legacy,'bindings' AS source FROM bindings
      UNION ALL SELECT account,room,owner,nickname,alias,role,0,'world_profiles' FROM world_profiles
      UNION ALL SELECT account,room,owner,nickname,alias,role,0,'private_members' FROM private_members;
  `);
}

// Run in the caller's transaction. An existing tombstone is a decision, even
// when the source binding still exists, and never a reason to re-enrol someone.
export function registerWorld(a, room, name, host) {
  const world = a.one('SELECT * FROM world_directory WHERE room=?', room);
  if (world) {
    check(host == null || host === world.host, recovery, 503);
    return world;
  }
  const worldId = opaqueId();
  a.run('INSERT INTO world_directory(worldId,room,name,host) VALUES(?,?,?,?)', worldId,room,name,host);
  return a.one('SELECT * FROM world_directory WHERE worldId=?', worldId);
}

export function registerMember(a, world, {account,owner}) {
  const existing = a.one('SELECT * FROM world_members WHERE worldId=? AND account=?', world.worldId, account);
  if (existing) {
    check(existing.owner === owner, recovery, 503);
    return;
  }
  a.run('INSERT INTO world_members(worldId,account,owner,memberId,joinedAt) VALUES(?,?,?,?,?)',
    world.worldId,account,owner,opaqueId(),a.now());
}

export function openWorldDirectory(a, saveDir) {
  installDirectory(a);
  function current(user) {
    const identity = a.identity(user?.token);
    check(identity && identity.account === user.account, '登录已失效，请重新登录', 401);
    return identity;
  }

  function importHome(row) {
    check(isPrivateRoom(row.room), recovery, 503);
    const world = registerWorld(a,row.room,row.nickname + ' 的世界',row.account);
    registerMember(a,world,row);
    return world;
  }
  function importOriginal(row) {
    check(isOriginalRoom(row.room), recovery, 503);
    const world = registerWorld(a,row.room,'原来的世界',null);
    registerMember(a,world,row);
    return world;
  }

  // Only the actual private home, never the historical visitor roster.
  a.atomic(() => {
    for (const row of a.db.prepare(`SELECT m.* FROM private_worlds w
      JOIN private_members m ON w.host=m.account AND w.room=m.room
      WHERE w.state='ready' AND NOT EXISTS (SELECT 1 FROM world_directory d WHERE d.room=w.room)`).all()) {
      importHome(row);
    }
    for (const row of a.db.prepare(`SELECT b.* FROM bindings b
      WHERE NOT EXISTS (SELECT 1 FROM world_members m JOIN world_directory d USING(worldId)
        WHERE m.account=b.account AND b.room=d.room)`).all()) {
      importOriginal(row);
    }
  });

  function sync(identity) {
    if (identity.hasOriginal) importOriginal(identity);
    if (identity.hasHome) {
      const home = a.one(`SELECT m.* FROM private_worlds w JOIN private_members m
        ON w.host=m.account AND w.room=m.room WHERE w.host=? AND w.state='ready'`,identity.account);
      if (home) importHome(home);
    }
  }

  // Unassigned original rooms are playable by verified bindings, but stay
  // out of the lobby and cannot issue invitations until ownership is checked.
  const usable = `SELECT d.*, w.state,w.creation, p.nickname AS hostName FROM world_directory d
    LEFT JOIN private_worlds w ON w.room=d.room
    LEFT JOIN world_members h ON h.worldId=d.worldId AND h.account=d.host AND h.revoked=0
    LEFT JOIN accounts a ON a.id=h.account AND a.disabled=0
    LEFT JOIN world_appearances p ON p.room=d.room AND p.account=a.id AND p.owner=h.owner
    WHERE (d.host IS NULL OR p.nickname IS NOT NULL)
      AND (w.room IS NULL OR (w.state='ready' AND w.host=d.host))`;
  function world(id) {
    if (typeof id !== 'string') return;
    const row = a.one(usable + ' AND d.worldId=?',id);
    if (row && (row.state ? isPrivateRoom(row.room) : isOriginalRoom(row.room))) return row;
  }
  function verify(row) {
    check(row, recovery, 503);
    if (isPrivateRoom(row.room)) {
      check(row.state === 'ready' && verifyWorld(a,saveDir,row), recovery, 503);
    } else {
      const inventory = a.originalCatalog(row.room);
      check(!row.host || inventory.exists, recovery, 503);
      return inventory;
    }
  }
  function card(row, account) {
    return {worldId:row.worldId,name:row.name,host:row.host === account,listed:!!(row.host && row.listed)};
  }
  function list(user) {
    const result = {created:[],joined:[]};
    if (!user) return result;
    const identity = current(user);
    a.atomic(() => sync(identity));
    const rows = a.db.prepare(usable + ` AND EXISTS (SELECT 1 FROM world_members m
      WHERE m.worldId=d.worldId AND m.account=? AND m.revoked=0)
      ORDER BY d.rowid`).all(identity.account);
    for (const row of rows) {
      const item = card(row,identity.account);
      (item.host ? result.created : result.joined).push(item);
    }
    return result;
  }
  function lobby() {
    return a.db.prepare(usable + ' AND d.host IS NOT NULL AND d.listed=1 ORDER BY d.rowid DESC')
      .all().map(({worldId,name}) => ({worldId,name}));
  }
  function resolve(id) {
    const row = world(id);
    if (!row?.host || !row.listed) return null;
    return {worldId:row.worldId,room:row.room,name:row.name,listed:true,
      visibilityVersion:row.revision,privateWorld:isPrivateRoom(row.room)};
  }

  const permission = a.db.prepare(`SELECT m.epoch FROM world_members m JOIN world_directory d USING(worldId)
    LEFT JOIN private_worlds w ON w.room=d.room
    LEFT JOIN accounts h ON h.id=d.host
    WHERE m.worldId=? AND m.account=? AND m.owner=? AND m.revoked=0 AND d.room=?
      AND m.epoch=? AND (d.host IS NULL OR h.disabled=0)
      AND ((?=0 AND w.room IS NULL) OR (?=1 AND w.state='ready' AND w.host=d.host))
      AND COALESCE(d.host=m.account,0)=?`);
  function active(user, credentialChecked = false) {
    if (!user?.worldId || !user.epoch || (!credentialChecked && a.identity(user.token)?.account !== user.account)) return false;
    const privateRoom = Number(isPrivateRoom(user.room));
    return !!user.privateWorld === !!privateRoom && !!permission.get(user.worldId,user.account,user.owner,
      user.room,user.epoch,privateRoom,privateRoom,Number(user.host));
  }
  function membership(row, account) {
    return a.one('SELECT * FROM world_members WHERE worldId=? AND account=?',row.worldId,account);
  }
  function appearance(room, account) {
    return a.one('SELECT * FROM world_appearances WHERE room=? AND account=?',room,account);
  }
  function taken(row, inventory, alias, owner) {
    return inventory?.reserved(alias,owner) || a.one(`SELECT 1 FROM world_appearances
      WHERE room=? AND (owner=? OR alias=?) AND owner<>?`,row.room,alias,alias,owner ?? '');
  }
  function newProfile(identity,row,inventory,reserved) {
    let owner;
    do { owner = '~' + randomBytes(7).toString('hex').toUpperCase(); }
    while (taken(row,inventory,owner));
    let nickname = identity.nickname;
    while (reserved(fold(nickname)) || taken(row,inventory,fold(nickname))) nickname = '伙伴' + randomBytes(4).toString('hex');
    return {owner,nickname,alias:fold(nickname),role:identity.role || 'steve',legacy:0};
  }

  // Both old profiles and synthetic new ones can be staged. A presence in
  // world_appearances alone never gives permission to join or save.
  function stage(identity, row, claim = false, reserved = () => false) {
    const member = membership(row,identity.account);
    const authorized = member && !member.revoked;
    check(authorized || (claim && row.host && row.host !== identity.account),denied,403);
    const inventory = verify(row);
    let profile = appearance(row.room,identity.account);
    if (member) check(profile && profile.owner === member.owner, recovery,503);
    if (!profile) profile = newProfile(identity,row,inventory,reserved);
    if (profile.legacy) inventory.lookup(profile.owner);
    const {owner,nickname,alias,role,legacy} = profile;
    return {...identity,owner,nickname,alias,role:role || 'steve',legacy,
      worldId:row.worldId,worldName:row.name,listed:!!(row.host && row.listed),
      room:row.room,privateWorld:isPrivateRoom(row.room),
      host:row.host === identity.account,epoch:member?.epoch ?? 0};
  }
  function grant(user, row) {
    const member = membership(row,user.account);
    check((member?.epoch ?? 0) === user.epoch && (!member || member.revoked),denied,403);
    const inventory = verify(row);
    const profile = appearance(row.room,user.account);
    if (profile) {
      check(profile.owner === user.owner && profile.alias === user.alias, recovery,503);
      if (profile.legacy) inventory.lookup(profile.owner);
    } else {
      check(!member && !taken(row,inventory,user.owner) && !taken(row,inventory,user.alias),duplicate,409);
      const table = isPrivateRoom(row.room) ? 'private_members' : 'world_profiles';
      a.run(`INSERT INTO ${table}(account,room,owner,nickname,alias,role) VALUES(?,?,?,?,?,?)`,
        user.account,row.room,user.owner,user.nickname,user.alias,user.role);
    }
    if (member) {
      check(a.run(`UPDATE world_members SET epoch=epoch+1, revoked=0, joinedAt=?,memberId=?
        WHERE worldId=? AND account=? AND epoch=? AND revoked=1 AND owner=?`,
        a.now(),opaqueId(),row.worldId,user.account,user.epoch,user.owner).changes,denied,403);
    } else registerMember(a,row,user);
    return {...user,epoch:user.epoch + 1};
  }
  function choose(user, data) {
    check(data && typeof data === 'object' && !Array.isArray(data),'请选择角色');
    return a.atomic(() => {
      check(active(user),denied,403);
      const row = world(user.worldId), inventory = verify(row);
      const profile = appearance(row.room,user.account);
      check(profile && profile.owner === user.owner,recovery,503);
      if (profile.legacy) inventory.lookup(profile.owner);
      const role = data.role === undefined ? profile.role || 'steve' : data.role;
      check(roles.includes(role),'请选择角色');
      check(data.nickname === undefined || typeof data.nickname === 'string','请输入游戏昵称');
      const nickname = !data.nickname || data.nickname === profile.nickname ?
        profile.nickname : validName(data.nickname);
      const alias = fold(nickname);
      check(!taken(row,inventory,alias,user.owner),duplicate,409);
      // source is a constant in the view, never a client-supplied identifier.
      check(a.run(`UPDATE ${profile.source} SET nickname=?,alias=?,role=? WHERE account=? AND room=? AND owner=?`,
        nickname,alias,role,user.account,row.room,user.owner).changes,recovery,503);
      return {...user,nickname,alias,role};
    });
  }
  return {current,importHome,importOriginal,world,card,list,lobby,resolve,active,
    membership,stage,grant,choose,verify};
}
