import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { AccountError, Accounts, digest } from '../scripts/server/accounts.js';
import { createPrivateInvites } from '../scripts/server/privateInvites.js';

const ROOM = '独立/世界#A';
const OTHER = '独立/世界#a';
const HOST = 1;
const NAME = '小禾';
const DAY = 86_400_000;
const invalid = { status: 'invalid', nickname: '', count: 0, capacity: 8, expiresAt: 0 };

function fixture(t, prepare) {
  const saveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-invites-'));
  const file = path.join(saveDir, 'test.sqlite');
  const db = new DatabaseSync(file);
  const clock = { time: 1_700_000_000_000 };
  const changes = [], closes = [];
  t.after(() => {
    if (db.isOpen) db.close();
    fs.rmSync(saveDir, { recursive: true, force: true });
  });
  const options = { db, saveDir, now: () => clock.time,
    onChange: room => changes.push(room), onClose: (room, reason) => closes.push([room, reason]) };
  prepare?.(saveDir, db);
  const api = createPrivateInvites(options);
  function start() {
    const hostId = api.open(ROOM, HOST, NAME);
    return { ...api.copy(ROOM, HOST), hostId };
  }
  return { api, clock, changes, closes, options, db, saveDir, file, start };
}

function reject(fn, status = 409) {
  assert.throws(fn, error => {
    assert.ok(error instanceof AccountError);
    assert.equal(error.status, status);
    return true;
  });
}

function join(api, token, account) {
  const { id } = api.reserve(token, account);
  return api.commit(id, account);
}

test('G03/G04: only an authenticated online owner can issue, rotate or stop, even for opaque rooms', t => {
  const { api, db } = fixture(t);
  reject(() => api.copy(ROOM, HOST));
  for (const account of [0, -1, '1', true, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    reject(() => api.open(ROOM, account, NAME));
  }
  api.open(ROOM, HOST, NAME);
  assert.deepEqual(api.status(ROOM), {
    count: 1, capacity: 8, online: true, until: 0, inviting: false, expiresAt: 0
  });
  assert.equal(db.prepare('SELECT count(*) n FROM private_invites').get().n, 0);
  const { token } = api.copy(ROOM, HOST);
  api.open(OTHER, 3, '另一位');
  const other = api.copy(OTHER, 3);
  join(api, token, 2);
  for (const account of [2, 3, token, '1', undefined]) {
    reject(() => api.open(ROOM, account, NAME));
    reject(() => api.copy(ROOM, account));
    reject(() => api.copy(ROOM, account, true));
    reject(() => api.stop(ROOM, account));
  }
  reject(() => api.reserve(ROOM, 4));
  reject(() => api.reserve(token, token));
  reject(() => api.commit(token, 2));
  reject(() => api.resume(OTHER, 2));
  assert.equal(api.active(OTHER, 2), false);
  assert.equal(api.preview(other.token).nickname, '另一位');
  api.stop(ROOM, HOST);
  assert.equal(api.status(OTHER).inviting, true);
  assert.equal(api.preview(other.token).count, 1);
});

test('G04: previews are read-only, including invalid inputs, cancellation and exact expiry', t => {
  const { api, db, changes, start, clock } = fixture(t);
  db.exec(`CREATE TABLE accounts(id INTEGER PRIMARY KEY);
    CREATE TABLE private_members(room TEXT, account INTEGER);
    CREATE TABLE private_worlds(room TEXT, account INTEGER);`);
  const { token, expiresAt } = start();
  const before = db.prepare('SELECT total_changes() n').get().n;
  changes.length = 0;
  for (let i = 0; i < 15; i++) {
    assert.deepEqual(api.preview(token), { status: 'ok', nickname: NAME, count: 1, capacity: 8, expiresAt });
  }
  for (const value of [null, undefined, {}, [token], token + ' ', token + '\n', digest(token),
    token.slice(0, -1), 'Z'.repeat(32), 'x'.repeat(20000)]) {
    assert.deepEqual(api.preview(value), invalid);
  }
  assert.equal(api.cancel('no reservation', 2), false);
  clock.time = expiresAt;
  assert.deepEqual(api.preview(token), invalid);
  assert.deepEqual(changes, []);
  assert.equal(db.prepare('SELECT total_changes() n').get().n, before);
  for (const table of ['accounts', 'private_members', 'private_worlds']) {
    assert.equal(db.prepare('SELECT count(*) n FROM ' + table).get().n, 0);
  }
  assert.equal(api.status(ROOM).count, 1);
  api.sweep();
  assert.deepEqual(changes, [ROOM]);
  assert.equal(db.prepare('SELECT count(*) n FROM private_invites').get().n, 0);
});

test('G03/G05: exactly 24 hours, copying does not renew, expiry only closes new admissions', t => {
  const { api, start, clock, closes } = fixture(t);
  const { token, expiresAt } = start();
  assert.equal(expiresAt, clock.time + DAY);
  join(api, token, 2);
  join(api, token, 3);
  clock.time = expiresAt - 1;
  api.disconnect(ROOM, 2);
  assert.deepEqual(api.copy(ROOM, HOST), { token, expiresAt });
  const { id } = api.reserve(token, 4);
  assert.equal(api.preview(token).count, 4);
  clock.time++;
  assert.deepEqual(api.preview(token), invalid);
  reject(() => api.reserve(token, 5));
  reject(() => api.commit(id, 4));
  assert.equal(api.status(ROOM).count, 3);
  assert.equal(api.status(ROOM).inviting, false);
  assert.equal(api.active(ROOM, 3), true);
  api.resume(ROOM, 2);
  const next = api.copy(ROOM, HOST);
  assert.notEqual(next.token, token);
  assert.equal(next.expiresAt, expiresAt + DAY);
  assert.equal(api.preview(next.token).count, 3);
  assert.deepEqual(closes, []);
});

test('G05: concurrent contenders for seat eight, duplicate requests, held and self seats', async t => {
  const { api, start, clock } = fixture(t);
  const { token } = start();
  for (let account = 2; account <= 7; account++) join(api, token, account);
  api.disconnect(ROOM, 7);
  const attempts = [8, 9, 10, 11, 12, 13, 14, 15];
  const results = await Promise.allSettled(attempts.map(async account => {
    await Promise.resolve();
    const offer = api.reserve(token, account);
    await Promise.resolve();
    assert.deepEqual(api.reserve(token, account), offer);
    return { account, offer };
  }));
  const winners = results.filter(r => r.status === 'fulfilled');
  assert.equal(winners.length, 1);
  for (const result of results.filter(r => r.status === 'rejected')) {
    assert.ok(result.reason instanceof AccountError);
    assert.equal(result.reason.status, 409);
    assert.match(result.reason.message, /位置满/);
  }
  const { account, offer } = winners[0].value;
  assert.equal(api.preview(token).status, 'full');
  assert.equal(api.status(ROOM).count, 8);
  assert.equal(api.active(ROOM, account), false);
  reject(() => api.resume(ROOM, account));
  reject(() => api.commit(offer.id, 21));
  assert.equal(api.cancel(offer.id, 21), false);
  join(api, token, HOST);
  join(api, token, 2);
  assert.equal(api.status(ROOM).count, 8);
  api.commit(offer.id, account);
  reject(() => api.commit(offer.id, account));
  assert.equal(api.cancel(offer.id, account), false);
  assert.equal(api.active(ROOM, account), true);
  clock.time += 89_999;
  reject(() => api.reserve(token, 21));
  clock.time++;
  assert.equal(api.preview(token).count, 7);
  join(api, token, 21);
  assert.equal(api.status(ROOM).count, 8);
  reject(() => api.resume(ROOM, 7));
});

test('G04: a pending target cannot grant access or evict a source, cancellation and expiry allow retry', t => {
  const { api, start, clock, changes } = fixture(t);
  const { token } = start();
  api.open(OTHER, 2, '阿果');
  const offer = api.reserve(token, 2);
  assert.equal(offer.room, ROOM);
  assert.equal(api.active(OTHER, 2), true);
  assert.equal(api.active(ROOM, 2), false);
  clock.time += 29_999;
  assert.deepEqual(api.reserve(token, 2), offer);
  assert.equal(api.status(ROOM).count, 2);
  clock.time++;
  assert.equal(api.preview(token).count, 1);
  reject(() => api.commit(offer.id, 2));
  const retry = api.reserve(token, 2);
  assert.notEqual(retry.id, offer.id);
  assert.equal(api.cancel(offer.id, 2), false);
  assert.equal(api.cancel(retry.id, 2), true);
  reject(() => api.commit(retry.id, 2));
  assert.equal(api.active(OTHER, 2), true);
  api.reserve(token, 2);
  changes.length = 0;
  clock.time += 30_000;
  api.sweep();
  api.sweep();
  assert.deepEqual(changes, [ROOM]);
  const last = api.reserve(token, 2);
  clock.time += 29_999;
  api.commit(last.id, 2);
  assert.equal(api.active(ROOM, 2), true);
});

test('G04: pre-ticket recheck cannot renew or consume a reservation, WS commit rechecks again', t => {
  const { api, start, clock } = fixture(t);
  const { token } = start();
  const pending = api.reserve(token, 2);
  clock.time += 29_999;
  reject(() => api.checkReservation(pending.id, 3));
  assert.deepEqual(api.checkReservation(pending.id, 2), pending);
  assert.equal(api.canWrite(ROOM, 2), false);
  assert.equal(api.active(ROOM, 2), false);
  clock.time++;
  reject(() => api.commit(pending.id, 2));
  assert.equal(api.status(ROOM).count, 1);
  const retry = api.reserve(token, 2);
  api.checkReservation(retry.id, 2);
  const next = api.copy(ROOM, HOST, true);
  reject(() => api.commit(retry.id, 2));
  const last = api.reserve(next.token, 2);
  api.disconnect(ROOM, HOST);
  reject(() => api.checkReservation(last.id, 2));
  api.resume(ROOM, HOST);
  reject(() => api.commit(last.id, 2));
  assert.equal(api.status(ROOM).count, 1);
});

test('G05: live write permission is distinct from a held seat, including guest reconnect during owner absence', t => {
  const { api, start, clock } = fixture(t);
  const { token, hostId } = start();
  const guest = join(api, token, 2);
  assert.equal(api.canWrite(ROOM, 2, guest), true);
  assert.equal(api.canWrite(ROOM, HOST, hostId), true);
  assert.equal(api.canWrite(OTHER, 2), false);
  reject(() => api.resume(ROOM, 2));
  api.disconnect(ROOM, 2, guest);
  assert.equal(api.active(ROOM, 2, guest), true);
  assert.equal(api.canWrite(ROOM, 2), false);
  api.disconnect(ROOM, HOST, hostId);
  clock.time += 85_000;
  const resumed = api.resume(ROOM, 2, guest);
  assert.equal(api.canWrite(ROOM, 2, resumed), false);
  assert.equal(api.canWrite(ROOM, HOST), false);
  const freshHost = api.resume(ROOM, HOST, hostId);
  assert.equal(api.canWrite(ROOM, HOST, freshHost), true);
  assert.equal(api.canWrite(ROOM, 2, resumed), true);
  assert.equal(api.canWrite(ROOM, 2, guest), false);
  const pending = api.reserve(token, 2);
  api.disconnect(ROOM, 2, resumed);
  api.resume(ROOM, 2, resumed);
  reject(() => api.commit(pending.id, 2));
});

test('G03/G05: rotate cancels pending joins, keeps the original game and cannot renew a hold', t => {
  const { api, start, clock, closes } = fixture(t);
  const { token, hostId } = start();
  const id = join(api, token, 2);
  join(api, token, 3);
  const pending = api.reserve(token, 4);
  const until = api.disconnect(ROOM, 2);
  clock.time += 14_000;
  const next = api.copy(ROOM, HOST, true);
  assert.equal(next.expiresAt, clock.time + DAY);
  assert.notEqual(next.token, token);
  assert.deepEqual(api.preview(token), invalid);
  assert.equal(api.preview(next.token).count, 3);
  reject(() => api.commit(pending.id, 4));
  reject(() => api.reserve(token, 4));
  assert.equal(api.active(ROOM, HOST, hostId), true);
  assert.equal(api.active(ROOM, 3), true);
  assert.equal(api.disconnect(ROOM, 2), until);
  clock.time = until - 1;
  api.resume(ROOM, 2, id);
  join(api, next.token, 4);
  assert.deepEqual(closes, []);
});

test('G03: stop revokes all visitors before the callback, including holds and pending joins, never the host', t => {
  const { options, db } = fixture(t);
  const snapshots = [];
  const api = createPrivateInvites({ ...options, onClose(room, reason) {
    snapshots.push([room, reason, api.status(room), ...[1, 2, 3, 4].map(a => api.active(room, a))]);
  } });
  const hostId = api.open(ROOM, HOST, NAME);
  const { token } = api.copy(ROOM, HOST);
  join(api, token, 2);
  const held = join(api, token, 3);
  api.disconnect(ROOM, 3);
  const pending = api.reserve(token, 4);
  api.stop(ROOM, HOST);
  api.stop(ROOM, HOST);
  assert.deepEqual(snapshots, [[ROOM, 'stop',
    { count: 1, capacity: 8, online: true, until: 0, inviting: false, expiresAt: 0 },
    true, false, false, false]]);
  assert.deepEqual(api.preview(token), invalid);
  assert.equal(db.prepare('SELECT count(*) n FROM private_invites').get().n, 0);
  assert.equal(api.active(ROOM, HOST, hostId), true);
  const next = api.copy(ROOM, HOST);
  reject(() => api.commit(pending.id, 4));
  reject(() => api.resume(ROOM, 2));
  reject(() => api.resume(ROOM, 3));
  const fresh = join(api, next.token, 3);
  reject(() => api.resume(ROOM, 3, held));
  assert.equal(api.leave(ROOM, 3, held), false);
  assert.equal(api.active(ROOM, 3, fresh), true);
});

test('G03: stop after expiry still ends the game for visitors whose link has already been purged', t => {
  const { api, start, clock, closes } = fixture(t);
  const { token, expiresAt } = start();
  join(api, token, 2);
  clock.time = expiresAt;
  api.sweep();
  assert.equal(api.canWrite(ROOM, 2), true);
  api.stop(ROOM, HOST);
  assert.equal(api.active(ROOM, 2), false);
  assert.deepEqual(closes, [[ROOM, 'stop']]);
  assert.equal(api.canWrite(ROOM, HOST), true);
});

for (const elapsed of [85_000, 89_999, 90_000, 95_000]) {
  test(`G05: guest hold at ${elapsed}ms, without a timer tick`, t => {
    const { api, start, clock, closes } = fixture(t);
    const { token } = start();
    const id = join(api, token, 2);
    const until = api.disconnect(ROOM, 2, id);
    assert.equal(until, clock.time + 90_000);
    clock.time += elapsed;
    const held = elapsed < 90_000;
    assert.equal(api.active(ROOM, 2), held);
    assert.equal(api.status(ROOM).count, held ? 2 : 1);
    if (held) {
      const resumed = api.resume(ROOM, 2, id);
      assert.equal(api.disconnect(ROOM, 2, id), false);
      assert.equal(api.disconnect(ROOM, 2, resumed), clock.time + 90_000);
      clock.time = until;
      api.sweep();
      assert.equal(api.active(ROOM, 2, resumed), true);
    } else {
      reject(() => api.resume(ROOM, 2, id));
      join(api, token, 2);
      assert.equal(api.leave(ROOM, 2, id), false);
      assert.equal(api.leave(ROOM, 2), true);
      assert.equal(api.status(ROOM).count, 1);
    }
    assert.deepEqual(closes, []);
  });

  test(`G05: owner hold at ${elapsed}ms, strict offline gates and single timeout`, t => {
    const { api, start, clock, closes } = fixture(t);
    const { token, hostId } = start();
    join(api, token, 2);
    const pending = api.reserve(token, 3);
    const until = api.disconnect(ROOM, HOST, hostId);
    assert.equal(until, clock.time + 90_000);
    assert.equal(api.status(ROOM).until, until);
    assert.equal(api.status(ROOM).online, false);
    assert.equal(api.status(ROOM).inviting, false);
    assert.equal(api.preview(token).status, 'offline');
    reject(() => api.copy(ROOM, HOST));
    reject(() => api.copy(ROOM, HOST, true));
    reject(() => api.stop(ROOM, HOST));
    reject(() => api.reserve(token, 4));
    clock.time += 1_000;
    assert.equal(api.disconnect(ROOM, HOST), until);
    clock.time += elapsed - 1_000;
    const held = elapsed < 90_000;
    assert.equal(api.active(ROOM, HOST), held);
    assert.equal(api.active(ROOM, 2), held);
    assert.equal(api.preview(token).count, held ? 2 : 0);
    if (held) {
      api.resume(ROOM, HOST, hostId);
      assert.equal(api.status(ROOM).until, 0);
      assert.equal(api.status(ROOM).online, true);
      assert.equal(api.disconnect(ROOM, HOST, hostId), false);
      clock.time = until;
      api.sweep();
      assert.deepEqual(closes, []);
    } else {
      reject(() => api.resume(ROOM, HOST, hostId));
      reject(() => api.resume(ROOM, 2));
      api.sweep();
      api.sweep();
      assert.deepEqual(closes, [[ROOM, 'timeout']]);
      assert.equal(api.preview(token).status, 'offline');
      api.open(ROOM, HOST, NAME);
      assert.equal(api.status(ROOM).count, 1);
    }
    assert.equal(api.preview(token).status, 'ok');
    reject(() => api.commit(pending.id, 3));
    join(api, token, 3);
  });
}

test('G05: voluntary exit and a rapid reopen before sweep isolate stale host and guest callbacks', t => {
  const { api, start, clock, closes } = fixture(t);
  const { token, hostId } = start();
  const oldGuest = join(api, token, 2);
  const pending = api.reserve(token, 3);
  api.leave(ROOM, HOST);
  assert.deepEqual(closes, [[ROOM, 'leave']]);
  assert.equal(api.status(ROOM).count, 0);
  assert.equal(api.preview(token).status, 'offline');
  reject(() => api.open(ROOM, 2, NAME));
  const host2 = api.open(ROOM, HOST, '新昵称');
  assert.equal(api.preview(token).nickname, '新昵称');
  assert.equal(api.copy(ROOM, HOST).token, token);
  reject(() => api.commit(pending.id, 3));
  reject(() => api.resume(ROOM, 2));
  join(api, token, 2);
  assert.equal(api.disconnect(ROOM, 2, oldGuest), false);
  assert.equal(api.leave(ROOM, HOST, hostId), false);
  api.disconnect(ROOM, HOST, host2);
  clock.time += 90_000;
  const host3 = api.open(ROOM, HOST, NAME);
  join(api, token, 2);
  api.sweep();
  assert.deepEqual(closes, [[ROOM, 'leave'], [ROOM, 'timeout']]);
  assert.equal(api.leave(ROOM, HOST, host2), false);
  assert.equal(api.active(ROOM, HOST, host3), true);
  assert.equal(api.status(ROOM).count, 2);
});

test('G08: the persisted link is encrypted, the owner can recover it after a cold restart, seats cannot', t => {
  const { api, start, db, options, file, saveDir } = fixture(t);
  const { token, expiresAt } = start();
  const member = join(api, token, 2);
  const pending = api.reserve(token, 3);
  const dir = path.join(saveDir, '.private');
  const keyFile = path.join(dir, 'invites.key');
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  assert.equal(fs.statSync(keyFile).mode & 0o777, 0o600);
  const key = fs.readFileSync(keyFile);
  assert.equal(key.length, 32);
  const row = db.prepare('SELECT * FROM private_invites').get();
  assert.equal(row.hash, digest(token));
  assert.equal(Buffer.from(row.sealed).includes(token), false);
  db.close();
  const bytes = fs.readFileSync(file);
  assert.equal(bytes.includes(token), false);
  assert.equal(bytes.includes(key), false);
  const restarted = new DatabaseSync(file);
  t.after(() => restarted.close());
  const next = createPrivateInvites({ ...options, db: restarted });
  assert.deepEqual(fs.readFileSync(keyFile), key);
  assert.deepEqual(next.preview(token), { status: 'offline', nickname: NAME, count: 0, capacity: 8, expiresAt });
  reject(() => next.reserve(token, 2));
  reject(() => next.copy(ROOM, HOST));
  reject(() => next.open(ROOM, 2, NAME));
  next.open(ROOM, HOST, NAME);
  assert.deepEqual(next.copy(ROOM, HOST), { token, expiresAt });
  reject(() => next.commit(pending.id, 3));
  reject(() => next.resume(ROOM, 2, member));
  join(next, token, 2);
  assert.equal(next.status(ROOM).count, 2);
});

test('G08: legacy registration codes, login sessions and private invitations are separate on the same database', t => {
  const saveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-invite-accounts-'));
  const accounts = new Accounts(path.join(saveDir, '.accounts'), () => assert.fail('unexpected legacy lookup'));
  t.after(() => {
    accounts.db.close();
    fs.rmSync(saveDir, { recursive: true, force: true });
  });
  const api = createPrivateInvites({ db: accounts.db, saveDir });
  accounts.db.exec("INSERT INTO accounts(id, username, password) VALUES(1, 'PRIVATE_LOGIN', 'disabled')");
  const legacy = accounts.issue();
  const session = accounts.session(1, false);
  api.open(ROOM, HOST, NAME);
  const { token } = api.copy(ROOM, HOST);
  assert.deepEqual(api.preview(legacy.code), invalid);
  assert.deepEqual(api.preview(session.token), invalid);
  reject(() => api.reserve(legacy.code, 2));
  assert.throws(() => accounts.preview(token), AccountError);
  assert.equal(accounts.identity(digest(token)), undefined);
  assert.equal(api.preview(token).nickname, NAME);
  assert.equal(accounts.preview(legacy.code).kind, 'new');
  assert.equal(accounts.one('SELECT count(*) n FROM accounts').n, 1);
  assert.equal(accounts.one('SELECT count(*) n FROM bindings').n, 0);
  assert.equal(accounts.one('SELECT count(*) n FROM sessions').n, 1);
});

test('G05/G08: starting another instance fences stale actions, including old sweeps and stops', t => {
  const { api, start, options, clock, file, closes } = fixture(t);
  const { token } = start();
  const old = api.reserve(token, 2);
  api.disconnect(ROOM, HOST);
  const db = new DatabaseSync(file);
  t.after(() => db.close());
  const next = createPrivateInvites({ ...options, db });
  assert.equal(api.active(ROOM, HOST), false);
  assert.equal(api.status(ROOM).online, false);
  assert.deepEqual(api.preview(token), invalid);
  next.open(ROOM, HOST, NAME);
  reject(() => api.open(ROOM, HOST, NAME));
  reject(() => api.copy(ROOM, HOST, true));
  reject(() => api.stop(ROOM, HOST));
  reject(() => next.commit(old.id, 2));
  join(next, token, 2);
  clock.time += 95_000;
  api.sweep();
  assert.deepEqual(closes, []);
  assert.equal(next.preview(token).count, 2);
});

test('G08: losing the key invalidates old links, even if the previous key is restored later', t => {
  const { api, start, options, saveDir } = fixture(t);
  const { token } = start();
  const old = api.reserve(token, 2);
  const file = path.join(saveDir, '.private', 'invites.key');
  const key = fs.readFileSync(file);
  fs.unlinkSync(file);
  const next = createPrivateInvites(options);
  next.open(ROOM, HOST, NAME);
  assert.deepEqual(next.preview(token), invalid);
  reject(() => next.reserve(token, 2));
  reject(() => next.commit(old.id, 2));
  const replacement = next.copy(ROOM, HOST);
  assert.notEqual(replacement.token, token);
  assert.notDeepEqual(fs.readFileSync(file), key);
  assert.deepEqual(api.preview(token), invalid);
  fs.writeFileSync(file, key);
  const restored = createPrivateInvites(options);
  assert.deepEqual(restored.preview(token), invalid);
  assert.deepEqual(restored.preview(replacement.token), invalid);
});

for (const problem of ['directory blocked', 'symlink directory', 'symlink key', 'truncated key', 'insecure key']) {
  test('G08: disabled sharing leaves the host operational with ' + problem, t => {
    const { api, saveDir } = fixture(t, dir => {
      const priv = path.join(dir, '.private');
      const file = path.join(priv, 'invites.key');
      const protectedFile = path.join(dir, 'protected');
      fs.writeFileSync(protectedFile, 'unchanged');
      if (problem === 'directory blocked') fs.writeFileSync(priv, 'occupied');
      else if (problem === 'symlink directory') fs.symlinkSync(dir, priv);
      else {
        fs.mkdirSync(priv, { mode: 0o700 });
        if (problem === 'symlink key') fs.symlinkSync(protectedFile, file);
        if (problem === 'truncated key') fs.writeFileSync(file, 'bad', { mode: 0o600 });
        if (problem === 'insecure key') {
          fs.writeFileSync(file, Buffer.alloc(32));
          fs.chmodSync(file, 0o644);
        }
      }
    });
    api.open(ROOM, HOST, NAME);
    assert.throws(() => api.copy(ROOM, HOST), error => {
      assert.ok(error instanceof AccountError);
      assert.equal(error.status, 503);
      assert.equal(error.message.includes(saveDir), false);
      assert.doesNotMatch(error.message, /key|private|SQL/i);
      return true;
    });
    assert.equal(api.status(ROOM).inviting, false);
    assert.equal(api.active(ROOM, HOST), true);
    api.disconnect(ROOM, HOST);
    api.resume(ROOM, HOST);
    assert.deepEqual(api.preview('a'.repeat(32)), invalid);
    assert.equal(fs.readFileSync(path.join(saveDir, 'protected'), 'utf8'), 'unchanged');
    assert.equal(fs.existsSync(path.join(saveDir, 'invites.key')), false);
    api.leave(ROOM, HOST);
  });
}

test('G08: missing database permissions disable sharing without touching other data', t => {
  const { api, db } = fixture(t, (dir, db) => {
    db.exec(`CREATE TABLE unrelated(value INTEGER);
      INSERT INTO unrelated VALUES(42);
      PRAGMA query_only=ON;`);
  });
  api.open(ROOM, HOST, NAME);
  reject(() => api.copy(ROOM, HOST), 503);
  assert.deepEqual(api.preview('a'.repeat(32)), invalid);
  assert.equal(api.active(ROOM, HOST), true);
  assert.equal(db.prepare('SELECT value FROM unrelated').get().value, 42);
});

test('G08: tampering with persisted room, expiry or ciphertext fails closed even between reserve and commit', t => {
  const { api, db, start } = fixture(t);
  const { token, expiresAt } = start();
  const offer = api.reserve(token, 2);
  db.prepare('UPDATE private_invites SET expiresAt=?').run(expiresAt + DAY);
  assert.deepEqual(api.preview(token), invalid);
  reject(() => api.commit(offer.id, 2));
  assert.equal(api.status(ROOM).count, 1);
  reject(() => api.copy(ROOM, HOST), 503);
  db.prepare('UPDATE private_invites SET room=?, expiresAt=?').run(OTHER, expiresAt);
  assert.deepEqual(api.preview(token), invalid);
  db.prepare('UPDATE private_invites SET room=?, sealed=zeroblob(60)').run(ROOM);
  assert.deepEqual(api.preview(token), invalid);
  reject(() => api.reserve(token, 2));
  const next = api.copy(ROOM, HOST, true);
  assert.equal(api.preview(next.token).status, 'ok');
});

test('G03: fault injection rolls back rotate/stop without evicting visitors or losing pending offers', t => {
  const { api, start, db, changes, closes } = fixture(t);
  const { token } = start();
  join(api, token, 2);
  const pending = api.reserve(token, 3);
  changes.length = 0;
  db.exec(`CREATE TRIGGER fail_rotate BEFORE INSERT ON private_invites BEGIN SELECT RAISE(ABORT,'private reason'); END;
    CREATE TRIGGER fail_stop BEFORE DELETE ON private_invites BEGIN SELECT RAISE(ABORT,'private reason'); END;`);
  reject(() => api.copy(ROOM, HOST, true), 503);
  assert.throws(() => api.stop(ROOM, HOST), error =>
    error instanceof AccountError && error.status === 503 && !error.message.includes('private reason'));
  assert.deepEqual(changes, []);
  assert.deepEqual(closes, []);
  assert.equal(api.preview(token).count, 3);
  api.commit(pending.id, 3);
  assert.equal(api.active(ROOM, 2), true);
  db.exec('DROP TRIGGER fail_stop; DROP TRIGGER fail_rotate');
  api.stop(ROOM, HOST);
  assert.deepEqual(closes, [[ROOM, 'stop']]);
  assert.equal(api.status(ROOM).count, 1);
});

test('G08: account, source, device, room and process budgets reset at the server deadline', t => {
  const { api, clock, start } = fixture(t);
  const { token } = start();
  for (let i = 0; i < 60; i++) {
    assert.deepEqual(api.preview('bad', { source: 'source' }), invalid);
    api.preview(token, { source: String(i), device: 'device' });
  }
  reject(() => api.preview('bad', { source: 'source' }), 429);
  reject(() => api.preview(token, { device: 'device' }), 429);
  for (let i = 60; i < 240; i++) api.preview(token);
  reject(() => api.preview(token), 429);
  const offer = api.reserve(token, 2);
  for (let i = 1; i < 30; i++) assert.deepEqual(api.reserve(token, 2), offer);
  reject(() => api.reserve(token, 2), 429);
  api.commit(offer.id, 2);
  for (let i = 1; i < 30; i++) api.copy(ROOM, HOST);
  reject(() => api.copy(ROOM, HOST, true), 429);
  // An overloaded invitation endpoint cannot block revocation or saving existing seats.
  api.stop(ROOM, HOST);
  assert.equal(api.active(ROOM, HOST), true);
  clock.time += 59_999;
  reject(() => api.copy(ROOM, HOST), 429);
  clock.time++;
  const replacement = api.copy(ROOM, HOST);
  assert.equal(api.preview(replacement.token, { device: 'device' }).status, 'ok');
  clock.time += 60_000;
  for (let i = 0; i < 1200; i++) api.preview('invalid-' + i);
  reject(() => api.preview('invalid'), 429);
  assert.equal(api.active(ROOM, HOST), true);
  clock.time += 60_000;
  assert.equal(api.preview(replacement.token).status, 'ok');
  join(api, replacement.token, 2);
});
