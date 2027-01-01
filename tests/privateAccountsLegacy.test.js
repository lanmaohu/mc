import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { digest, secret } from '../scripts/server/accounts.js';
import { openAccounts, auditRooms, privateRoomPath } from '../scripts/server/legacy.js';

const password = '0004';
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'guest-originals-'));
  const file = room => path.join(dir,'room_'+room+'.json');
  for (const room of ['default','other']) {
    const original = {
      profiles:{
        HYF:{name:'HYF',inventory:{diamond:room==='default'?4:9},armor:{head:'diamondHelmet'},
          health:68,weaponTier:3,hotbar:[1,4],potionEffects:{healingPotion:12},x:39,y:4,z:8},
        HB:{name:'HB',inventory:{apple:2},custom:{unclaimed:true}}
      },
      profileSaveSessions:{HYF:{savedSequence:3}},personalScores:{HYF:17,ORPHAN:4},
      feiyuCompanions:{HYF:{hp:4}},homes:{owner:'HYF'},beds:[{owner:'ST'}],blocks:[[1,3,2,4]]
    };
    fs.writeFileSync(file(room),JSON.stringify(original,null,2));
  }
  const a = openAccounts(dir);
  t.after(() => {
    if (a.db.isOpen) a.db.close();
    fs.rmSync(dir,{recursive:true,force:true});
  });
  function register(username,invite = a.issue(),extra = {}) {
    const {code} = invite;
    return a.register({...extra,username,password,code,...a.preview(code)});
  }
  const admin = (...args) => spawnSync(process.execPath,
    [fileURLToPath(new URL('../scripts/server/accountAdmin.js',import.meta.url)),...args], {
      env:{MC_SAVE_DIR:dir}, cwd:dir, encoding:'utf8'
    });
  return {a,dir,file,register,admin};
}

test('original claims, unclaimed players, orphan references and same names in two rooms are isolated from private accounts', async t => {
  const {a,dir,register,file} = fixture(t);
  const before = auditRooms(dir);
  const initial = ['default','other'].map(room => fs.readFileSync(file(room)));
  const savedCode = a.issue({room:'other',owner:'HB'});
  const summary = a.preview(savedCode.code);
  const first = await register('first_old',a.issue({owner:'HYF'}));
  const second = await register('second_old',a.issue({room:'other',owner:'HYF'}));
  const left = a.choose(digest(first.token), {nickname:'同名玩家',role:'shaseng'});
  const right = a.choose(digest(second.token), {nickname:'同名玩家',role:'wukong'});
  assert.equal(left.hasOriginal,true);
  assert.equal(left.hasHome,false);
  assert.equal(left.guest,false);
  assert.equal(left.owner,right.owner);
  assert.notEqual(left.account,right.account);
  assert.equal(left.room,'default');
  assert.equal(right.room,'other');
  const oldBindings = a.db.prepare('SELECT * FROM bindings ORDER BY account').all();
  const home = a.private.choose(a.private.home(left),{nickname:'新家昵称',role:'bajie'});
  const visitor = a.private.member(right,home.room);
  assert.equal(home.hasOriginal,true);
  assert.equal(home.legacy,0);
  assert.notEqual(home.owner,left.owner);
  assert.equal(visitor.hasOriginal,true);
  assert.equal(visitor.hasHome,false);
  assert.equal(visitor.host,false);
  assert.equal(a.private.home(visitor).host,true);
  assert.deepEqual(a.identity(left.token),{...left,hasHome:true});
  assert.deepEqual(a.identity(right.token),{...right,hasHome:true});
  assert.deepEqual(a.db.prepare('SELECT * FROM bindings ORDER BY account').all(),oldBindings);
  assert.equal(a.private.home(left).nickname,'新家昵称');
  assert.throws(() => a.private.choose(left,{role:'bajie'}));
  const guest = a.private.start(secret());
  assert.throws(() => a.private.member(guest,'default'));
  assert.throws(() => a.private.member(guest,'other'));
  assert.throws(() => a.choose(guest.token,{role:'steve'}));
  const bound = await a.private.bind(guest,{username:'HYF',password,room:'other',owner:'HYF',account:right.account});
  const account = a.identity(digest(bound.token));
  assert.equal(account.account,guest.account);
  assert.equal(account.hasOriginal,false);
  assert.equal(account.room,null);
  assert.throws(() => a.private.member(account,'default'));
  assert.throws(() => a.choose(account.token,{role:'wukong'}));
  assert.equal(a.one('SELECT COUNT(*) AS n FROM bindings WHERE account=?',guest.account).n,0);
  assert.deepEqual(a.preview(savedCode.code),summary);
  assert.throws(() => a.issue({owner:'HYF'}));
  assert.throws(() => a.issue({owner:'ORPHAN'}));
  const invite = a.issue();
  await assert.rejects(register('fresh',invite,{nickname:'HB'}),/昵称/);
  await assert.rejects(register('fresh',invite,{nickname:'ORPHAN'}),/昵称/);
  const normal = await register('fresh',invite,{nickname:'新玩家',room:home.room,owner:'HYF'});
  const fresh = a.identity(digest(normal.token));
  assert.equal(fresh.room,'default');
  assert.match(fresh.owner,/^~[A-F0-9]{14}$/);
  assert.equal(fresh.legacy,0);
  const claimed = await register('other_hb',savedCode);
  const recovered = a.identity(digest(claimed.token));
  assert.equal(recovered.room,'other');
  assert.equal(recovered.owner,'HB');
  assert.equal(recovered.legacy,1);
  assert.deepEqual(auditRooms(dir),before);
  assert.deepEqual(['default','other'].map(room => fs.readFileSync(file(room))),initial);
});

test('old sessions stay on the original binding after restart, and ambiguous or damaged originals never fall back to home', async t => {
  const {a,dir,file,register} = fixture(t);
  const original = await register('oldie',a.issue({owner:'HYF'}));
  const normal = await register('ordinary');
  const user = a.choose(digest(original.token),{role:'tangseng'});
  const home = a.private.home(user);
  a.db.close();
  const b = openAccounts(dir);
  try {
    const old = b.identity(user.token);
    assert.equal(old.room,'default');
    assert.equal(old.role,'tangseng');
    assert.equal(b.private.home(old).room,home.room);
    const saved = fs.readFileSync(file('default'));
    fs.unlinkSync(file('default'));
    assert.throws(() => b.choose(user.token,{role:'bajie'}),/原存档/);
    assert.throws(() => b.choose(digest(normal.token),{role:'steve'}),/原存档/);
    assert.equal(fs.existsSync(file('default')),false);
    assert.equal(b.private.home(old).room,home.room);
    for (const body of ['{"profiles":{}}','{"profiles":[]}','{"profiles":{"HYF":{},"hyf":{}}}','{']) {
      fs.writeFileSync(file('default'),body);
      assert.throws(() => b.choose(user.token,{role:'bajie'}));
      assert.equal(fs.readFileSync(file('default'),'utf8'),body);
      assert.equal(b.identity(user.token).role,'tangseng');
    }
    fs.writeFileSync(file('default'),saved);
    b.run(`INSERT INTO bindings(account,room,owner,legacy,nickname,alias,role)
      VALUES(?,'other','HYF',1,'HYF','HYF','steve')`,user.account);
    assert.equal(b.identity(user.token),undefined);
    assert.throws(() => b.choose(user.token,{role:'steve'}));
    assert.throws(() => b.private.home(old));
    assert.equal(b.one('SELECT COUNT(*) AS n FROM private_worlds').n,1);
  } finally { b.db.close(); }
});

test('additive upgrade of a pre-private database preserves active cookies, invite receipts and role choices', async t => {
  const {a,dir,register} = fixture(t);
  const registration = await register('unchanged',a.issue({room:'other',owner:'HYF'}));
  const old = a.choose(digest(registration.token),{role:'tangseng',nickname:'旧昵称'});
  const {code} = a.issue({room:'default',owner:'HB'});
  const preview = a.preview(code);
  const tables = ['accounts','bindings','codes','sessions','audit'];
  const snapshot = service => tables.map(table => service.db.prepare('SELECT * FROM '+table).all());
  const before = snapshot(a);
  // Remove only the new, unused schema in this isolated fixture, leaving the
  // five original tables with real Argon2 credentials and an open claim.
  a.db.exec(`DROP TABLE private_members; DROP TABLE private_worlds;
    DROP TABLE guest_devices; DROP TABLE private_identities; DROP TABLE original_rooms;`);
  a.db.close();
  const upgraded = openAccounts(dir);
  try {
    assert.deepEqual(snapshot(upgraded),before);
    assert.deepEqual(upgraded.identity(old.token),old);
    assert.deepEqual(upgraded.preview(code),preview);
    const home = upgraded.private.home(old);
    assert.deepEqual(snapshot(upgraded),before);
    const session = await upgraded.login({username:'unchanged',password});
    const restored = upgraded.identity(digest(session.token));
    assert.equal(restored.room,'other');
    assert.equal(restored.role,'tangseng');
    assert.equal(restored.nickname,'旧昵称');
    assert.equal(upgraded.private.home(restored).owner,home.owner);
    assert.deepEqual(upgraded.db.prepare('PRAGMA foreign_key_check').all(),[]);
    assert.equal(upgraded.one('PRAGMA integrity_check').integrity_check,'ok');
  } finally { upgraded.db.close(); }
});

test('old registration, reset, claim and reissue cannot assign a private room or log in a guest', async t => {
  const {a,register,dir,admin} = fixture(t);
  const host = a.private.home(a.private.start(secret()));
  const file = privateRoomPath(dir,host.room);
  const saved = fs.readFileSync(file);
  const internal = a.one('SELECT username FROM accounts WHERE id=?',host.account).username;
  await assert.rejects(a.login({username:internal,password:'!'}),/用户名或密码/);
  assert.throws(() => a.issue({reset:host.account}));
  assert.throws(() => a.session(host.account,false));
  for (const room of [host.room,host.room.toUpperCase(),'g_'+'b'.repeat(32)]) {
    assert.throws(() => a.issue({room}));
    assert.throws(() => a.issue({room,owner:host.owner}));
  }
  // Recheck even previously issued rows at the point of use.
  const code = a.issue();
  const preview = a.preview(code.code);
  a.run('UPDATE codes SET room=? WHERE id=?',host.room,code.id);
  assert.throws(() => a.preview(code.code));
  assert.throws(() => a.issue({replace:code.id}));
  await assert.rejects(a.register({...preview,username:'unsafe',password,code:code.code}));
  const original = await register('original');
  const oldUser = a.identity(digest(original.token));
  const reset = a.issue({reset:oldUser.account});
  a.run('UPDATE codes SET target=? WHERE id=?',host.account,reset.id);
  await assert.rejects(a.reset({code:reset.code,password}));
  assert.throws(() => a.issue({replace:reset.id}));
  assert.equal(admin('new',host.room).status,1);
  assert.equal(admin('claim',host.room,host.owner).status,1);
  assert.equal(admin('reset',String(host.account)).status,1);
  const status = JSON.parse(admin('status').stdout);
  assert.ok(status.every(row => row.room !== host.room && row.target !== host.account));
  const list = admin('list');
  assert.equal(list.status,0,list.stderr);
  assert.deepEqual(JSON.parse(list.stdout).map(row => row.id),[oldUser.account]);
  assert.ok(!list.stdout.includes(internal));
  assert.equal(JSON.parse(admin('inventory').stdout).some(row => row.room===host.room),false);
  assert.deepEqual(fs.readFileSync(file),saved);
  assert.equal(a.identity(host.token).guest,true);
  assert.equal(a.one('SELECT COUNT(*) AS n FROM bindings').n,1);
});

test('account login does not merge or destroy guest recovery, and guest-to-account conversion respects existing usernames', async t => {
  const {a,register} = fixture(t);
  const original = await register('Taken');
  const user = a.identity(digest(original.token));
  const raw = secret();
  const guest = a.private.home(a.private.start(raw));
  await assert.rejects(a.private.bind(guest,{username:'taKEN',password}),/用户名/);
  await assert.rejects(a.login({username:'taken',password:'bad'}));
  assert.deepEqual(a.identity(guest.token),guest);
  const oldLogin = await a.login({username:'taken',password});
  a.logout(guest.token);
  const loggedIn = a.identity(digest(oldLogin.token));
  assert.equal(loggedIn.account,user.account);
  assert.equal(loggedIn.room,user.room);
  assert.equal(a.identity(guest.token),undefined);
  a.logout(loggedIn.token);
  const resumed = a.private.start(raw);
  assert.equal(resumed.account,guest.account);
  assert.equal(resumed.room,guest.room);
  assert.notEqual(resumed.account,loggedIn.account);
  await a.private.bind(resumed,{username:'Other_Name',password});
  const invite = a.issue();
  await assert.rejects(register('other_name',invite),/用户名/);
  assert.equal(a.preview(invite.code).kind,'new');
});

test('bound accounts support admin reset and disable without exposing rooms, dropping saves or restoring stale credentials', async t => {
  const {a,dir,admin} = fixture(t);
  const raw = secret();
  const host = a.private.home(a.private.start(raw));
  const file = privateRoomPath(dir,host.room);
  const content = fs.readFileSync(file);
  const login = await a.private.bind(host,{username:'NewUser',password});
  const session = a.identity(digest(login.token));
  const list = JSON.parse(admin('list').stdout);
  assert.deepEqual(list.map(row => row.id),[host.account]);
  assert.equal(list[0].room,null);
  assert.equal(list[0].owner,null);
  const reset = a.issue({reset:host.account});
  await a.reset({code:reset.code,password:'0005'});
  assert.equal(a.identity(session.token),undefined);
  assert.throws(() => a.private.home(session));
  assert.throws(() => a.private.start(raw));
  await assert.rejects(a.login({username:'newuser',password}));
  const fresh = await a.login({username:'newuser',password:'0005'});
  const restored = a.identity(digest(fresh.token));
  assert.equal(restored.owner,host.owner);
  const unused = a.issue({reset:host.account});
  assert.equal(admin('disable',String(host.account),'--keep-save').status,0);
  assert.equal(a.identity(restored.token),undefined);
  assert.throws(() => a.private.home(restored));
  assert.throws(() => a.private.member(a.private.start(secret()),host.room));
  assert.throws(() => a.issue({reset:host.account}));
  await assert.rejects(a.reset({code:unused.code,password}));
  await assert.rejects(a.login({username:'newuser',password:'0005'}));
  assert.deepEqual(fs.readFileSync(file),content);
  assert.equal(a.one('SELECT host FROM private_worlds WHERE room=?',host.room).host,host.account);
});
