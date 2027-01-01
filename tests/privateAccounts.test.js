import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { digest, secret, AccountError } from '../scripts/server/accounts.js';
import { openAccounts, privateRoomPath } from '../scripts/server/legacy.js';

const day = 86400000;
const credentials = { username:'River_小禾', password:'0004' };
const unauthorized = error => error instanceof AccountError && error.status === 401;

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guest-identity-'));
  const connections = [];
  function connect() {
    const a = openAccounts(dir);
    connections.push(a);
    return a;
  }
  t.after(() => {
    for (const a of connections) if (a.db.isOpen) a.db.close();
    fs.rmSync(dir, {recursive:true, force:true});
  });
  return {dir, connect, a:connect(), raw:secret()};
}

test('two tabs race start and home through separate SQLite writers, even with lost replies', async t => {
  const {dir, a, raw} = fixture(t);
  const gate = new Int32Array(new SharedArrayBuffer(4));
  const module = new URL('../scripts/server/legacy.js', import.meta.url).href;
  const tab = () => new Promise((resolve, reject) => {
    const worker = new Worker(`
      const {parentPort,workerData:{dir,raw,gate,module:source}} = require('node:worker_threads');
      import(source).then(({openAccounts}) => {
        const a = openAccounts(dir);
        try {
          if (Atomics.add(gate,0,1) === 0) Atomics.wait(gate,0,1,5000);
          else Atomics.notify(gate,0);
          const user = a.private.start(raw);
          parentPort.postMessage(a.private.home(user));
        } finally { a.db.close(); }
      });
    `, {eval:true, workerData:{dir, raw, gate, module}});
    worker.once('error', reject);
    worker.once('message', resolve);
    worker.once('exit', code => { if (code) reject(Error('writer failed: ' + code)); });
  });
  const [first, second] = await Promise.all([tab(), tab()]);
  for (const field of ['account','token','room','owner','nickname','role']) assert.equal(first[field], second[field]);
  assert.ok(Number.isSafeInteger(first.account) && first.account > 0);
  assert.equal(first.token, digest(raw));
  assert.equal(first.guest, true);
  assert.equal(first.host, true);
  assert.equal(first.hasHome, true);
  assert.equal(first.hasOriginal, false);
  assert.match(first.nickname, /^[\p{Script=Han}]{2,16}$/u);
  assert.equal(first.role, 'steve');
  assert.equal(a.private.home(a.private.start(raw)).owner, first.owner);
  for (const table of ['accounts','private_identities','guest_devices','private_worlds','private_members']) {
    assert.equal(a.one('SELECT COUNT(*) AS n FROM ' + table).n, 1, table);
  }
  assert.equal(a.one('SELECT COUNT(*) AS n FROM bindings').n, 0);
  assert.equal(a.one('SELECT COUNT(*) AS n FROM sessions').n, 0);
  assert.equal(fs.readdirSync(path.join(dir,'.private')).length, 1);
  assert.deepEqual(a.db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(fs.readFileSync(path.join(dir,'.accounts','accounts.sqlite')).includes(raw), false);
});

test('only a valid device can start, renew or wake a guest and reads never extend the 90-day deadline', t => {
  const {a, raw, connect} = fixture(t);
  let now = 100000;
  a.now = () => now;
  for (const key of [null, 123, '', secret().slice(1)]) assert.throws(() => a.private.start(key), unauthorized);
  assert.equal(a.one('SELECT COUNT(*) AS n FROM accounts').n, 0);
  assert.equal(a.identity(digest(raw)), undefined);
  const user = a.private.start(raw);
  assert.equal(user.room, null);
  assert.equal(user.owner, null);
  assert.equal(user.hasHome, false);
  assert.equal(user.guest, true);
  assert.equal(user.expires, now + 90*day);
  assert.equal(a.identity(raw), undefined);
  assert.equal(a.one('SELECT COUNT(*) AS n FROM private_worlds').n, 0);
  now += 89*day;
  assert.equal(a.identity(user.token).expires, user.expires);
  assert.equal(a.private.renew(user.token), true);
  now += day;
  assert.equal(a.identity(user.token).expires, now + 89*day);
  a.logout(user.token);
  assert.equal(a.identity(user.token), undefined);
  assert.equal(a.private.renew(user.token), false);
  assert.throws(() => a.private.home(user), unauthorized);
  a.db.close();
  const b = connect();
  b.now = () => now;
  const resumed = b.private.start(raw);
  assert.equal(resumed.account, user.account);
  assert.equal(resumed.nickname, user.nickname);
  assert.equal(resumed.expires, now + 90*day);
  now += 90*day;
  assert.equal(b.identity(user.token), undefined);
  assert.equal(b.private.renew(user.token), false);
  assert.throws(() => b.private.start(raw), unauthorized);
  assert.notEqual(b.private.start(secret()).account, user.account);
  assert.equal(b.one('SELECT COUNT(*) AS n FROM accounts').n, 2);
});

test('forget is idempotent, also during sleep, and rejects late starts without deleting progress', t => {
  const {a, dir, connect} = fixture(t);
  for (const sleeping of [true, false]) {
    const raw = secret();
    const host = a.private.home(a.private.start(raw));
    const file = privateRoomPath(dir, host.room);
    const saved = fs.readFileSync(file);
    if (sleeping) a.logout(host.token);
    assert.equal(a.private.forget(host.token), true);
    assert.equal(a.private.forget(host.token), false);
    const other = connect();
    assert.equal(other.identity(host.token), undefined);
    assert.equal(other.private.renew(host.token), false);
    assert.throws(() => other.private.home(host), unauthorized);
    assert.throws(() => other.private.start(raw), unauthorized);
    assert.deepEqual(fs.readFileSync(file), saved);
    assert.equal(other.one('SELECT host FROM private_worlds WHERE room=?', host.room).host, host.account);
  }
});

test('first visiting a friend gives no home or grant on login, even after binding from the homepage', async t => {
  const {a, raw, dir} = fixture(t);
  const home = a.private.home(a.private.start(secret()));
  const guest = a.private.start(raw);
  const friend = a.private.member(guest, home.room);
  assert.equal(friend.host, false);
  assert.equal(friend.hasHome, false);
  assert.equal(friend.privateWorld, true);
  assert.notEqual(friend.owner, home.owner);
  assert.equal(a.identity(guest.token).room, null);
  assert.equal(a.private.member(guest,home.room).owner, friend.owner);
  await assert.rejects(a.private.bind(friend,credentials), /首页/);
  const session = await a.private.bind(a.identity(guest.token), credentials);
  const bound = a.identity(digest(session.token));
  assert.equal(bound.account, guest.account);
  assert.equal(bound.guest, false);
  assert.equal(bound.hasOriginal, false);
  assert.equal(bound.room, null);
  assert.equal(bound.nickname, guest.nickname);
  assert.equal(a.private.member(bound,home.room).owner, friend.owner);
  const mine = a.private.home(bound);
  assert.notEqual(mine.room, home.room);
  assert.notEqual(mine.owner, friend.owner);
  assert.equal(a.identity(bound.token).room, mine.room);
  assert.equal(fs.readdirSync(path.join(dir,'.private')).length, 2);
  assert.throws(() => a.private.member(friend,home.room), unauthorized);
});

test('one device can bind only once across connections, rotate credentials and recover a lost reply on another device', async t => {
  const {dir, a, raw, connect} = fixture(t);
  const guest = a.private.start(raw);
  const host = a.private.choose(a.private.home(guest), {nickname:'小山河',role:'bajie'});
  const friend = a.private.member(a.private.start(secret()), host.room);
  const file = privateRoomPath(dir, host.room);
  const saved = JSON.stringify({version:1,worldMode:'survival',blocks:[[4,2,3,8]],profiles:{
    [host.owner]:{name:host.owner,inventory:{apple:2}}, [friend.owner]:{name:friend.owner,inventory:{wood:5}}
  }});
  fs.writeFileSync(file,saved);
  const b = connect();
  const options = [credentials, {...credentials, username:'第二次'}];
  const replies = await Promise.allSettled([a.private.bind(host,options[0]), b.private.bind(host,options[1])]);
  assert.equal(replies.filter(r => r.status === 'fulfilled').length, 1);
  const index = replies.findIndex(r => r.status === 'fulfilled');
  const {token, remember} = replies[index].value;
  assert.equal(typeof remember, 'boolean');
  assert.notEqual(token, raw);
  assert.equal(a.one('SELECT COUNT(*) AS n FROM accounts').n, 2);
  assert.equal(a.one('SELECT COUNT(*) AS n FROM sessions').n, 1);
  assert.equal(a.one("SELECT COUNT(*) AS n FROM audit WHERE action='bind'").n, 1);
  assert.equal(a.identity(host.token), undefined);
  assert.equal(a.private.renew(host.token), false);
  assert.equal(a.private.forget(host.token), false);
  assert.throws(() => a.private.start(raw), unauthorized);
  assert.throws(() => a.private.choose(host,{role:'steve'}), unauthorized);
  await assert.rejects(b.private.bind(host, options[index]), unauthorized);
  const upgraded = b.identity(digest(token));
  assert.equal(upgraded.guest, false);
  assert.equal(upgraded.hasOriginal, false);
  assert.equal(upgraded.hasHome, true);
  assert.equal(upgraded.host, true);
  assert.equal(upgraded.account, guest.account);
  assert.throws(() => b.private.start(token), unauthorized);
  assert.throws(() => b.choose(upgraded.token,{role:'steve'}), /私人世界/);
  assert.equal(b.private.forget(upgraded.token), false);
  assert.equal(b.private.renew(upgraded.token), false);
  assert.equal(b.identity(upgraded.token).account, upgraded.account);
  a.db.close();
  b.db.close();
  const c = connect();
  await assert.rejects(c.login(options[1-index]), unauthorized);
  await assert.rejects(c.login({...options[index],password:'4'}), unauthorized);
  const login = await c.login({...options[index],remember:true});
  const restored = c.identity(digest(login.token));
  for (const field of ['account','room','owner','role','nickname','host']) assert.equal(restored[field],host[field]);
  assert.equal(c.private.member(friend,host.room).owner, friend.owner);
  assert.equal(c.private.home(restored).owner, host.owner);
  assert.equal(c.one('SELECT COUNT(*) AS n FROM bindings').n,0);
  assert.equal(fs.readFileSync(file,'utf8'), saved);
  assert.throws(() => c.private.start(raw), unauthorized);
  c.logout(restored.token);
  assert.equal(c.identity(restored.token), undefined);
  assert.throws(() => c.private.home(restored), unauthorized);
});

test('validation, name collisions, rollback and a successful retry all preserve the guest primary key', async t => {
  const {a, raw} = fixture(t);
  const user = a.private.start(raw);
  const other = a.private.start(secret());
  for (const username of ['x','A'.repeat(17),'not valid','~G:123']) {
    await assert.rejects(a.private.bind(user,{...credentials, username}), /2–16/);
  }
  for (const password of [1234,'𠮷'.repeat(3),'文'.repeat(129)]) {
    await assert.rejects(a.private.bind(user,{...credentials,password}), /密码/);
  }
  const requests = [credentials, {...credentials,username:credentials.username.toUpperCase()}];
  const results = await Promise.allSettled([a.private.bind(user,requests[0]),a.private.bind(other,requests[1])]);
  assert.equal(results.filter(r => r.status==='fulfilled').length,1);
  const rejected = results.findIndex(r => r.status==='rejected');
  assert.match(results[rejected].reason.message, /用户名/);
  const retry = [user,other][rejected];
  assert.equal(a.identity(retry.token).guest, true);
  const newName = {username:'retry_1',password:'𠮷'.repeat(128)};
  a.db.exec("CREATE TRIGGER reject_session BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT,'failed session'); END;");
  await assert.rejects(a.private.bind(retry,newName), /failed session/);
  assert.deepEqual(a.identity(retry.token),retry);
  assert.equal(a.one("SELECT COUNT(*) AS n FROM accounts WHERE username='RETRY_1'").n,0);
  assert.equal(a.one("SELECT COUNT(*) AS n FROM audit WHERE action='bind'").n,1);
  a.db.exec('DROP TRIGGER reject_session');
  await a.private.bind(retry,newName);
  const login = await a.login(newName);
  assert.equal(a.identity(digest(login.token)).account, retry.account);
});

test('home creation during a homepage upgrade keeps the reservation and retires any pre-upgrade session or reset', async t => {
  const {a,connect,raw} = fixture(t);
  const user = a.private.start(raw);
  const b = connect();
  const stale = digest(secret());
  a.run('INSERT INTO sessions VALUES(?,?,?)',stale,user.account,a.now()+day);
  const code = a.issue();
  a.run("UPDATE codes SET kind='reset',target=? WHERE id=?",user.account,code.id);
  assert.equal(a.identity(stale),undefined);
  await assert.rejects(a.reset({code:code.code,password:'1234'}));
  const upgrade = a.private.bind(user,credentials);
  const reserved = b.private.home(user);
  const session = await upgrade;
  const current = b.identity(digest(session.token));
  assert.equal(current.room,reserved.room);
  assert.equal(current.owner,reserved.owner);
  assert.equal(current.host,true);
  assert.equal(current.guest,false);
  assert.equal(b.identity(stale),undefined);
  assert.equal(b.one('SELECT 1 FROM sessions WHERE token=?',stale),undefined);
  await assert.rejects(b.reset({code:code.code,password:'1234'}));
  assert.equal(b.identity(current.token).account,user.account);
});

test('hashing cannot hold the write lock or complete an upgrade after device or account revocation', async t => {
  const {a, connect} = fixture(t);
  const b = connect();
  let now = 123456;
  a.now = b.now = () => now;
  for (const change of ['sleep','forget','disable','expire']) {
    const raw = secret();
    const user = a.private.start(raw);
    const request = a.private.bind(user, credentials);
    if (change === 'sleep') {
      b.logout(user.token);
      b.private.start(raw);
    }
    if (change === 'forget') b.private.forget(user.token);
    if (change === 'disable') b.disable(user.account);
    if (change === 'expire') now += 90*day;
    await assert.rejects(request, unauthorized);
    if (change !== 'sleep') {
      assert.equal(a.identity(user.token), undefined);
      assert.throws(() => a.private.start(raw), unauthorized);
    }
    assert.equal(a.one('SELECT kind FROM private_identities WHERE account=?',user.account).kind, 'guest');
  }
  assert.equal(a.one('SELECT COUNT(*) AS n FROM sessions').n, 0);
});
