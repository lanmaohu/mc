import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { ArcadeStore } from '../scripts/server/arcadeStore.js';
import { digest } from '../scripts/server/accounts.js';
import { auditRooms } from '../scripts/server/legacy.js';
import { changeWork, listWorks } from '../scripts/server/workshopStore.js';
import { DEFAULT_RULES } from '../scripts/sky/workshopRules.js';
import { presetCards } from '../scripts/worldWorkshop/playOptions.js';
import { seedLegacy, manifest } from './helpers/guestRecovery.js';
import {
  at, createLab, denied, deviceId, fillRoom, friend, home, invite, onDisk, password, pickup, updateCookies
} from './helpers/guestOnline.js';

const oldCredentials = { username: 'old_player', password };
const bound = { username: '小禾_01', password };
const house = { x: 162, y: 25, z: 161, blockId: 3 };
const bridge = { x: 163, y: 25, z: 161, blockId: 3 };
const count = lab => lab.admin.one('SELECT count(*) AS n FROM accounts').n;
const iron = peer => peer.init.savedProfile?.inventory.iron;
const ticket = peer => ({ ticket: peer.game.ticket });

async function setup(t) {
  const lab = createLab(t);
  await lab.start();
  const state = await lab.browser().state();
  assert.equal(state.user, null);
  for (const flag of ['guestEnabled', 'inviteEnabled', 'bindEnabled']) {
    assert.equal(state[flag], true, 'online integration must expose state.' + flag);
  }
  assert.equal(typeof state.guestAvailable, 'boolean');
  return lab;
}

async function guest(lab) {
  const client = lab.browser();
  const user = await client.guest();
  assert.equal(user.hasHome, false);
  assert.equal(user.hasOriginal, false);
  assert.equal(user.role, 'steve');
  return client;
}

function assertHome(peer) {
  assert.equal(peer.game.privateWorld, true);
  assert.equal(peer.game.host, true);
  assert.equal(peer.game.party.capacity, 8);
  assert.equal(peer.init.worldMode, 'survival');
}

test('baseline G01 / G06 cookie rotation retains independent nonce, guest and account cookies', () => {
  const jar = new Map(), headers = new Headers();
  for (const value of ['mc_nonce=n; HttpOnly', 'mc_guest=g==; Max-Age=7776000', 'mc_sid=s; Path=/'])
    headers.append('Set-Cookie', value);
  updateCookies(jar, headers);
  assert.deepEqual(Object.fromEntries(jar), { mc_nonce: 'n', mc_guest: 'g==', mc_sid: 's' });
  const logout = new Headers();
  logout.append('Set-Cookie', 'mc_sid=gone; Max-Age=0');
  logout.append('Set-Cookie', 'mc_nonce=n2; Path=/; SameSite=Strict');
  updateCookies(jar, logout);
  assert.deepEqual(Object.fromEntries(jar), { mc_nonce: 'n2', mc_guest: 'g==' });
});

test('baseline G07 / G10 cold copy restores old ownership, dormant saves, workshop and unused codes', async t => {
  const lab = createLab(t);
  const { check } = seedLegacy(lab.dir);
  const rooms = auditRooms(lab.dir);
  assert.deepEqual(rooms[1].orphaned, ['ORPHAN']);
  const { code } = lab.admin.issue({ owner: 'HYF' });
  const { preview } = lab.admin.preview(code);
  const login = await lab.admin.register({ ...oldCredentials, code, preview });
  const original = lab.admin.choose(digest(login.token), { role: 'shaseng' });
  const reserved = lab.admin.issue({ room: 'inactive', owner: 'HYF' });
  const unused = lab.admin.issue();
  const revoked = lab.admin.issue();
  lab.admin.revoke(revoked.id);
  assert.throws(() => lab.admin.issue({ room: 'inactive', owner: 'ORPHAN' }));
  assert.throws(() => lab.admin.issue({ owner: 'HYF' }));
  const store = new ArcadeStore(lab.dir);
  const owner = String(original.account);
  try {
    const work = changeWork(store, owner, { requestId: 'draft1', action: 'save', name: '旧作品',
      version: 0, rules: DEFAULT_RULES, cards: [] });
    assert.ok(work.savedId);
  } finally { store.close(); }
  check();
  const before = manifest(lab.dir);
  const evidence = await lab.restore();
  assert.ok(evidence.sqliteChecked >= 2);
  assert.deepEqual(auditRooms(lab.dir), rooms);
  const restored = await lab.admin.login(oldCredentials);
  const user = lab.admin.identity(digest(restored.token));
  for (const key of ['account', 'owner', 'room', 'role', 'nickname', 'legacy']) assert.equal(user[key], original[key]);
  assert.equal(lab.admin.preview(reserved.code).kind, 'legacy');
  assert.equal(lab.admin.preview(unused.code).kind, 'new');
  assert.throws(() => lab.admin.preview(revoked.code));
  assert.throws(() => lab.admin.preview(code));
  const copy = new ArcadeStore(lab.dir);
  try {
    const [work] = listWorks(copy.db, owner);
    assert.deepEqual(work.rules, DEFAULT_RULES);
    assert.equal(work.name, '旧作品');
    assert.equal(listWorks(copy.db, 'unrelated').length, 0);
  } finally { copy.close(); }
  const file = path.join(lab.dir, 'room_inactive.json');
  fs.appendFileSync(file, ' ');
  assert.notEqual(manifest(lab.dir)['room_inactive.json'], before['room_inactive.json'], 'negative checksum control');
  check(); // Deliberately changed only the restored copy.
  t.diagnostic(JSON.stringify({ ...evidence, ownership: true, workshop: true, mutationDetected: true }));
});

test('baseline G07 missing and damaged original records never fall back to a namesake', async t => {
  const lab = createLab(t);
  const { file } = seedLegacy(lab.dir);
  const { code } = lab.admin.issue({ owner: 'HYF' });
  const { preview } = lab.admin.preview(code);
  const { token } = await lab.admin.register({ ...oldCredentials, code, preview });
  const choose = () => lab.admin.choose(digest(token), { role: 'steve' });
  fs.renameSync(file, file + '.preserved');
  assert.throws(choose);
  assert.ok(!fs.existsSync(file));
  fs.writeFileSync(file, '{broken');
  assert.throws(choose);
  assert.equal(fs.readFileSync(file, 'utf8'), '{broken');
  assert.equal(lab.admin.identity(digest(token)).room, 'default');
});

test('baseline HTTP G07 original claim, ordinary code, change of role, inactive room and WS pickup', async t => {
  const lab = createLab(t);
  const legacy = seedLegacy(lab.dir);
  await lab.start();
  const a = lab.browser(), b = lab.browser();
  const user = await a.register(oldCredentials.username, { owner: 'HYF' });
  assert.equal(user.role, 'wukong');
  const original = await a.join({ role: 'shaseng' });
  assert.equal(original.game.room, 'default');
  assert.equal(original.game.owner, 'HYF');
  assert.equal(original.init.feiyu.personalScore, 81);
  assert.equal(iron(original), 37);
  assert.equal(original.init.savedProfile.inventory.diamond, 6);
  assert.equal(original.init.savedProfile.armor.head, 'ironHelmet');
  assert.equal(original.init.savedProfile.weaponTier, 2);
  assert.equal(original.init.savedProfile.health, 69);
  assert.deepEqual(original.init.savedProfile.position, legacy.dormant.position);
  assert.ok(original.init.blocks.some(b => at(b, { ...house, x: 160, z: 160 })));
  await b.register('new_player');
  const fresh = await b.join({ role: 'steve' });
  assert.notEqual(fresh.game.owner, 'HYF');
  assert.notEqual(fresh.game.owner, 'HB');
  assert.equal(iron(fresh) ?? 0, 0);
  await fresh.edit(bridge, original);
  await pickup(fresh, original, { x: 160, y: 25, z: 163 });
  await fresh.save(7);
  await fresh.leave();
  await original.leave();
  const again = lab.browser();
  assert.equal((await again.change('login', oldCredentials)).role, 'shaseng');
  const back = await again.join({ role: 'shaseng' });
  assert.equal(back.game.owner, original.game.owner);
  assert.equal(iron(back), 37);
  const saved = JSON.parse(fs.readFileSync(legacy.file));
  assert.equal(saved.profiles[fresh.game.owner].doorCollected, 1);
  assert.equal(saved.profiles[fresh.game.owner].inventory.door, 1);
  assert.ok(onDisk(saved, bridge));
  legacy.check();
});

test('G01 / G08 two first tabs share one identity and home, device alone cannot recover it', async t => {
  const lab = await setup(t);
  const a = lab.browser();
  await a.state();
  const b = a.fork();
  await b.state();
  assert.equal(count(lab), 0);
  const device = deviceId();
  const attempts = await Promise.all([a, b].map(c => c.request('guest-start', { device })));
  assert.ok(attempts.some(r => r.status === 200 && r.body.ok));
  for (const r of attempts) if (r.status !== 200) denied(r);
  assert.equal(count(lab), 1);
  assert.equal(lab.rooms().length, 0);
  const active = [a, b][attempts.findIndex(r => r.status === 200)];
  const tab = active.fork();
  for (const client of [active, tab]) assert.ok((await client.state()).user.guest);
  const entries = await Promise.all([active, tab].map(c => c.request('enter', home)));
  assert.ok(entries.some(r => r.body.ticket));
  for (const r of entries) {
    if (r.status !== 200) denied(r);
    else assert.ok(r.body.ticket || r.body.conflict);
  }
  assert.equal(lab.rooms().length, 1);
  const p = await active.join(home, true);
  assertHome(p);
  assert.equal(p.game.role, 'steve');
  for (const r of entries) if (r.body.ticket) assert.equal(r.body.room, p.game.room);
  await p.save(17);
  await p.leave();
  const other = lab.browser();
  await other.state();
  const replay = await other.request('guest-start', { device });
  if (replay.status === 200) {
    const different = (await other.state()).user;
    assert.ok(different?.guest && !different.hasHome);
    assert.notEqual((await other.enter(home)).room, p.game.room);
  } else {
    denied(replay);
    assert.equal((await other.state()).user, null);
  }
  assert.ok((await tab.state()).user.savedAt > 0);
  const restored = await tab.join(home);
  assert.equal(restored.game.owner, p.game.owner);
  assert.equal(iron(restored), 17);
});

test('G02 autosave survives disconnect and a stale save sequence cannot overwrite it', async t => {
  const lab = await setup(t);
  const client = await guest(lab), peer = await client.join(home);
  const read = () => lab.read(peer.game.room).profiles[peer.game.owner];
  const stale = peer.progress({ type: 'save_progress', inventory: { iron: 2 } });
  const started = performance.now();
  peer.inventory.iron = 24;
  peer.send(peer.progress({ type: 'save_progress' }));
  while (read()?.inventory.iron !== 24) {
    assert.ok(performance.now() - started < 25000, 'autosave never reached disk');
    await delay(50);
  }
  const observedMs = Math.round(performance.now() - started);
  peer.send(stale);
  await peer.edit(house);
  assert.equal(read().inventory.iron, 24);
  await peer.drop();
  const back = await peer.reconnect();
  assert.equal(iron(back), 24);
  assert.ok(back.init.blocks.some(b => at(b, house)));
  t.diagnostic(JSON.stringify({ autosaveObservedMs: observedMs, replayIgnored: true }));
});

test('G03 / G04 / G08 private preview, build together, rotation, stop, new invitation and separate bags', async t => {
  const lab = await setup(t);
  const owner = await guest(lab), reader = lab.browser();
  const host = await owner.join(home);
  assertHome(host);
  assert.equal(host.game.party.inviting, false);
  await host.edit(house);
  await host.save(35);
  const start = Date.now(), copied = await invite(host);
  const { token, expiresAt } = copied;
  assert.ok(expiresAt >= start + 86400000 && expiresAt <= Date.now() + 86400000);
  const repeat = await invite(host);
  assert.ok(repeat.token === token && repeat.expiresAt === expiresAt);
  await reader.state();
  for (let i = 0; i < 3; i++) {
    const preview = await reader.preview(token);
    assert.deepEqual(Object.keys(preview).sort(), ['capacity', 'count', 'expiresAt', 'nickname', 'status']);
    assert.equal(preview.status, 'ok');
    assert.equal(preview.nickname, host.game.nickname);
    assert.equal(preview.count, 1);
    assert.equal(preview.expiresAt, expiresAt);
    assert.equal(preview.capacity, 8);
  }
  assert.equal((await reader.preview(deviceId())).status, 'invalid');
  assert.equal((await reader.state()).user, null);
  assert.equal(count(lab), 1);
  assert.equal(lab.rooms().length, 1);
  denied(await reader.request('bind', { ...bound, token }));
  await reader.guest();
  const visitor = await reader.join(friend(token));
  assert.equal(visitor.game.host, false);
  assert.equal(visitor.game.hostNickname, host.game.nickname);
  assert.equal(visitor.game.room, host.game.room);
  assert.notEqual(visitor.game.owner, host.game.owner);
  assert.ok(visitor.init.blocks.some(b => at(b, house)));
  assert.equal(lab.rooms().length, 1);
  assert.equal((await reader.state()).user.hasHome, false);
  for (const action of ['invite-copy', 'invite-rotate', 'invite-stop'])
    denied(await reader.request(action, ticket(visitor)), action);
  denied(await reader.request('invite-copy', ticket(host)));
  await reader.connect(host.game, { reject: true });
  await visitor.edit(bridge, host);
  await visitor.save(11);
  const next = await invite(host, 'invite-rotate');
  assert.ok(next.token !== token);
  assert.equal((await reader.preview(token)).status, 'invalid');
  await host.edit({ ...house, y: 26 }, visitor);
  await Promise.all([visitor.drop(), host.wait('player_leave', m => m.id === visitor.init.selfId)]);
  const returned = await visitor.reconnect();
  assert.equal(iron(returned), 11);
  await returned.save(12);
  const stopped = returned.wait('closed');
  await Promise.all([stopped, owner.ok('invite-stop', ticket(host)).then(r => assert.ok(r.ok))]);
  assert.equal((await reader.preview(next.token)).status, 'invalid');
  denied(await reader.request('enter', friend(next.token)));
  await reader.connect(returned.game, { resume: returned.init.saveSession, reject: true });
  assert.equal(lab.read(host.game.room).profiles[returned.game.owner].inventory.iron, 12);
  const own = await reader.join(home, true);
  assert.notEqual(own.game.room, host.game.room);
  assert.notEqual(iron(own), 12);
  await own.save(49);
  const fresh = await invite(host);
  const visiting = await reader.join(friend(fresh.token), true);
  assert.equal(iron(visiting), 12);
  assert.equal(visiting.game.owner, visitor.game.owner);
  await visiting.leave();
  const back = await reader.join(home);
  assert.equal(iron(back), 49);
  const world = lab.read(host.game.room);
  assert.equal(world.profiles[host.game.owner].inventory.iron, 35);
  assert.ok(onDisk(world, house) && onDisk(world, bridge));
  assert.equal(lab.rooms().length, 2);
});

test('G05 / G10 eight live sockets, concurrent ninth refusal, reserved seat and host recovery', async t => {
  const lab = await setup(t);
  const { peers, token, ninth } = await fillRoom(lab);
  const [host, observer] = peers, eighth = peers.at(-1);
  await eighth.save(88);
  await Promise.all([eighth.drop(), host.wait('player_leave', m => m.id === eighth.init.selfId)]);
  assert.equal((await ninth.preview(token)).status, 'full');
  denied(await ninth.request('enter', friend(token)));
  const resumed = await eighth.reconnect();
  assert.equal(iron(resumed), 88);
  assert.equal(resumed.init.players.length, 7);
  await resumed.leave();
  await host.partyWhere(p => p.count === 7);
  const [, offline] = await Promise.all([host.drop(), observer.partyWhere(p => !p.online && p.until > 0)]);
  assert.ok(offline.until > 0);
  const probe = lab.browser();
  await probe.state();
  assert.equal((await probe.preview(token)).status, 'offline');
  const paused = { ...bridge, y: 27 };
  observer.send({ type: 'block_change', ...paused });
  denied(await ninth.request('enter', friend(token)), 'join with host offline');
  const back = await host.reconnect();
  await observer.partyWhere(p => p.online && p.count === 7);
  await observer.edit(bridge, back);
  assert.ok(!onDisk(lab.read(host.game.room), paused), 'guest mutated the offline world');
  const replacement = await ninth.join(friend(token));
  assert.equal(replacement.init.players.length, 7);
  t.diagnostic(JSON.stringify({ simultaneous: 8, lastSeatWinners: 1, ninthRejected: true,
    reservedSeat: true, hostResumed: true, releasedSeatReused: true }));
});

test('G06 / G08 bind in place with a visitor, transfer to a clean device, revoke stale writes', async t => {
  const lab = await setup(t);
  const owner = await guest(lab), visitor = await guest(lab);
  const host = await owner.join(home);
  const { token } = await invite(host);
  const builder = await visitor.join(friend(token));
  await builder.save(6);
  await host.save(23);
  await host.edit(house, builder);
  const stale = owner.fork();
  const user = await owner.change('bind', { ...bound, ...ticket(host) });
  assert.ok(!user.guest && user.hasHome && !user.hasOriginal);
  assert.ok(owner.has('mc_sid'));
  assert.equal((await stale.state()).user, null);
  assert.ok([401, 403, 409].includes((await stale.beacon(host)).status));
  assert.ok((await invite(host)).token === token, 'binding rotated a live invitation');
  await builder.edit(bridge, host);
  await host.save(31);
  assert.equal((await visitor.preview(token)).count, 2);
  await builder.leave();
  const phone = lab.browser();
  await phone.state();
  denied(await phone.request('login', { ...bound, password: password.slice(3) }));
  const onPhone = await phone.change('login', bound);
  assert.ok(!onPhone.guest && !onPhone.hasOriginal && onPhone.hasHome);
  const moved = await phone.join(home, true);
  assertHome(moved);
  assert.equal(moved.game.room, host.game.room);
  assert.equal(moved.game.owner, host.game.owner);
  assert.equal(moved.game.role, host.game.role);
  assert.equal(iron(moved), 31);
  assert.ok([house, bridge].every(cell => moved.init.blocks.some(b => at(b, cell))));
  assert.ok([401, 403, 409].includes((await owner.beacon(host)).status));
  await phone.connect({ ...moved.game, room: 'default' }, { reject: true });
  await moved.save(32);
  const world = lab.read(moved.game.room);
  assert.equal(world.profiles[host.game.owner].inventory.iron, 32);
  assert.equal(world.profiles[builder.game.owner].inventory.iron, 6);
  assert.equal(lab.rooms().length, 1);
});

test('G06 visitor with no home binds on return, concurrent names cannot create two accounts', async t => {
  const lab = await setup(t);
  const host = await (await guest(lab)).join(home);
  const { token } = await invite(host);
  const visitor = await guest(lab);
  const player = await visitor.join(friend(token));
  await player.save(27);
  await player.leave();
  const clients = [visitor, visitor.fork()];
  const names = [bound, { ...bound, username: '小禾_02' }];
  await Promise.all(clients.map(c => c.state()));
  const attempts = await Promise.all(clients.map((c, i) => c.request('bind', names[i])));
  assert.equal(attempts.filter(r => r.status === 200 && r.body.ok).length, 1);
  const winner = attempts.findIndex(r => r.status === 200);
  denied(attempts[1 - winner]);
  await Promise.all(clients.map(c => c.state()));
  assert.equal(count(lab), 2);
  const another = lab.browser();
  const user = await another.change('login', names[winner]);
  assert.ok(!user.guest && !user.hasHome && !user.hasOriginal);
  const back = await another.join(friend(token));
  assert.equal(back.game.owner, player.game.owner);
  assert.equal(iron(back), 27);
  assert.equal(lab.rooms().length, 1);
  denied(await another.request('invite-copy', ticket(back)));
});

test('G06 / G07 old login suspends guest, logout restores it, forgetting revokes access only', async t => {
  const lab = createLab(t);
  const legacy = seedLegacy(lab.dir);
  await lab.start();
  const old = lab.browser();
  await old.register(oldCredentials.username, { owner: 'HYF' });
  await old.change('logout', {});
  const client = await guest(lab);
  const first = await client.join(home);
  await first.save(56);
  await first.leave();
  await client.state();
  denied(await client.request('bind', oldCredentials));
  assert.ok((await client.state()).user.guest);
  denied(await client.request('login', { ...oldCredentials, password: 'wrong-password' }));
  assert.ok((await client.state()).user.guest);
  const account = await client.change('login', oldCredentials);
  assert.ok(account.hasOriginal && !account.guest);
  const original = await client.join({ role: 'wukong' });
  assert.equal(original.game.room, 'default');
  assert.equal(iron(original), 37);
  denied(await client.request('invite-copy', ticket(original)));
  await original.leave();
  const independent = await client.join(home);
  assertHome(independent);
  assert.notEqual(independent.game.room, first.game.room);
  assert.notEqual(iron(independent), 37);
  await independent.save(18);
  await independent.leave();
  const resumed = await client.change('logout', {});
  assert.ok(resumed?.guest);
  const back = await client.join(home);
  assert.equal(back.game.room, first.game.room);
  assert.equal(iron(back), 56);
  await back.leave();
  const copy = client.fork();
  assert.equal(await client.change('forget-guest', {}), null);
  assert.equal((await copy.state()).user, null);
  assert.equal(lab.read(first.game.room).profiles[first.game.owner].inventory.iron, 56);
  assert.equal(JSON.parse(fs.readFileSync(legacy.file)).profiles.HYF.inventory.iron, 37);
  legacy.check();
});

test('G08 invalid CSRF and origin, cross-owner writes and preview flood leave online saves usable', async t => {
  const lab = await setup(t), browser = lab.browser();
  await browser.state();
  for (const headers of [{ 'X-MC-CSRF': 'bad' }, { origin: 'http://127.0.0.1:1' }]) {
    const response = await browser.request('guest-start', { device: deviceId() }, headers);
    assert.equal(response.status, 403);
    denied(response);
  }
  assert.equal(count(lab), 0);
  const host = await (await guest(lab)).join(home);
  const { token } = await invite(host);
  const visitor = await guest(lab), p = await visitor.join(friend(token));
  await host.save(19);
  await visitor.connect({ ...p.game, room: 'default' }, { reject: true });
  assert.ok([401, 403, 409].includes((await visitor.beacon(host)).status));
  const leaked = [];
  p.observe = m => {
    if (['profile_data', 'sync_snapshot', 'profile_reset_ack'].includes(m.type)) leaked.push(m.type);
  };
  for (const type of ['request_profile', 'request_sync', 'reset_profile', 'save_progress']) {
    p.send(p.progress({ type, name: host.game.owner, manual: true, inventory: { iron: 999 } }));
  }
  await p.save(7); // Ordered WS barrier for all four requests.
  assert.deepEqual(leaked, []);
  let throttled = 0;
  for (let i = 1; i <= 100; i++) {
    const { status, body } = await browser.request('invite-preview', { token: deviceId() });
    if (status === 429) {
      assert.match(body.error, /\p{Script=Han}/u);
      throttled = i;
      break;
    }
    assert.equal(status, 200);
    assert.equal(body.status, 'invalid');
  }
  assert.ok(throttled, 'invalid previews never throttled');
  assert.equal(count(lab), 2);
  await p.save(8);
  const world = lab.read(host.game.room);
  assert.equal(world.profiles[host.game.owner].inventory.iron, 19);
  assert.equal(world.profiles[p.game.owner].inventory.iron, 8);
  t.diagnostic(JSON.stringify({ previewFirst429: throttled, onlineSaveDuringThrottle: true }));
});

test('G08 survival guest can run a local rule but cannot start restricted effects or use paid AI', async t => {
  const lab = createLab(t);
  // Advertise a configured provider while trapping every non-lab fetch before server startup.
  const request = globalThis.fetch;
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (new URL(url).origin === lab.origin) return request(url, options);
    calls++;
    throw Error('external fetch forbidden');
  });
  await lab.start({ testModel: true });
  const peer = await (await guest(lab)).join(home);
  const action = (requestId, fields) => peer.exchange({ type: 'world_workshop', requestId, ...fields },
    'world_workshop', m => m.requestId === requestId);
  const local = await action('local-1', { action: 'start', name: '跳跳石', cards: presetCards(0) });
  assert.ok(local.ownRun);
  const restricted = await action('local-2', { action: 'start', name: '雷夜', cards: presetCards(2) });
  assert.match(restricted.message, /生存/);
  assert.ok(!restricted.shared);
  const result = await action('paid-1', { action: 'suggest', text: '每次建造都跳得更高', cards: [] });
  assert.ok(result.error);
  const revised = await action('paid-2', { action: 'revise', text: '改成跳高 20%', sessionId: 'test.001',
    baseRevision: 1, rows: [{ id: 'r1', card: presetCards(0)[0] }], nextId: 2 });
  assert.ok(revised.error);
  assert.equal(calls, 0);
});

test('G02 / G10 failed write, retry, cold restart, selective shutdown and full restore', async t => {
  const lab = createLab(t);
  const legacy = seedLegacy(lab.dir);
  await lab.start();
  const old = lab.browser();
  await old.register(oldCredentials.username, { owner: 'HYF' });
  const client = await guest(lab);
  const host = await client.join(home);
  await host.edit(house);
  const { room, owner } = host.game;
  const file = lab.file(room);
  await host.save(42);
  fs.renameSync(file, file + '.preserved');
  fs.mkdirSync(file);
  try {
    const failure = await host.exchange(host.progress({ type: 'save_progress', manual: true,
      inventory: { iron: 43 } }), 'save_ack', m => m.manual);
    assert.equal(failure.ok, false);
    assert.ok(!failure.savedAt);
    assert.equal(JSON.parse(fs.readFileSync(file + '.preserved')).profiles[owner].inventory.iron, 42);
  } finally {
    fs.rmdirSync(file);
    fs.renameSync(file + '.preserved', file);
  }
  await host.save(43);
  assert.equal(lab.read(room).profiles[owner].inventory.iron, 43);
  // Keep the ticket live right up to shutdown, so a rejection proves restart invalidation.
  assert.ok((await client.ok('check', ticket(host))).ok);
  const evidence = await lab.restore();
  assert.equal(evidence.privateRooms, 1);
  await lab.start({ invites: false });
  const state = await client.state();
  assert.ok(state.user?.guest && state.user.hasHome);
  assert.equal(state.inviteEnabled, false);
  assert.equal(state.bindEnabled, true);
  await client.connect(host.game, { resume: host.init.saveSession, reject: true });
  const recovered = await client.join(home);
  assert.equal(iron(recovered), 43);
  assert.equal(recovered.game.owner, owner);
  assert.equal(recovered.game.room, room);
  assert.ok(recovered.init.blocks.some(b => at(b, house)));
  const noInvite = await client.request('invite-copy', ticket(recovered));
  assert.ok(noInvite.status >= 400 && noInvite.body.error && !noInvite.body.token);
  await recovered.save(44);
  await recovered.leave();
  await lab.stop();
  await lab.start({ bind: false });
  const flags = await client.state();
  assert.equal(flags.inviteEnabled, true);
  assert.equal(flags.bindEnabled, false);
  const noBind = await client.request('bind', bound);
  assert.ok(noBind.status >= 400 && noBind.body.error && !noBind.body.ok);
  assert.ok((await client.state()).user.guest);
  await lab.stop();
  await lab.start({ enabled: false, invites: false, bind: false });
  const newcomer = lab.browser();
  assert.equal((await newcomer.state()).guestEnabled, false);
  const blocked = await newcomer.request('guest-start', { device: deviceId() });
  assert.ok(blocked.status >= 400 && blocked.body.error);
  assert.equal((await newcomer.state()).user, null);
  await old.change('login', oldCredentials);
  const original = await old.join({ role: 'wukong' });
  assert.equal(iron(original), 37);
  await original.leave();
  assert.equal(lab.read(room).profiles[owner].inventory.iron, 44);
  assert.equal(lab.rooms().length, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(lab.dir, 'room_default.json'))).profiles.HB, legacy.dormant);
  legacy.check();
  t.diagnostic(JSON.stringify({ ...evidence, failedWriteRejected: true, retry: true, restoredIron: 43,
    savedAfterRestore: 44, oldLoginAfterShutdown: true }));
});

test('G02 private save receipts cover the same owner, room and committed block sequence', async t => {
  const lab = await setup(t);
  const host = await (await guest(lab)).join(home);
  const visitor = await (await guest(lab)).join(friend((await invite(host)).token));
  const writerId = 'd'.repeat(32);
  const blockFence = { [writerId]:1 };
  const first = host.progress({type:'save_progress', manual:true, privateProgress:true,
    inventory:{iron:9}, room:host.game.room, blockFence});
  const receive = packet => host.exchange(packet,'save_ack', m => m.saveSequence === packet.saveSequence);
  const build = (peer, block) => peer.exchange({type:'block_changes',writerId,sequence:1,
    edits:[block],progress:peer.progress({room:peer.game.room})}, 'block_changes_ack', m => m.writerId === writerId);
  assert.equal((await receive(first)).ok,false);
  await build(visitor,bridge);
  assert.equal((await receive(first)).ok,false,'another player cannot satisfy this receipt');
  await build(host,house);
  first.saveSequence = host.progress().saveSequence;
  assert.equal((await receive({...first,room:'default'})).ok,false);
  const ack = await receive(first);
  assert.ok(ack.ok && ack.savedAt > 0);
  assert.equal(ack.room,host.game.room);
  assert.deepEqual(ack.blockFence,blockFence);
  assert.equal(lab.read(host.game.room).profiles[host.game.owner].inventory.iron,9);
  assert.equal((await receive(first)).ok,true,'retrying the same snapshot is safe');
  await host.save(14,{privateProgress:true,room:host.game.room,blockFence:{}});
  assert.equal((await receive(first)).ok,false);
  assert.equal(lab.read(host.game.room).profiles[host.game.owner].inventory.iron,14);
});

test('G03 the active invitation follows a host nickname edit without rotating its link', async t => {
  const lab = await setup(t);
  const a = await guest(lab), host = await a.join(home);
  const {token} = await invite(host);
  const nickname = '橙子小屋';
  const response = await a.request('appearance',{...ticket(host),nickname,role:host.game.role});
  assert.equal(response.status,200);
  assert.equal((await a.preview(token)).nickname,nickname);
  assert.equal((await invite(host)).token,token);
});

test('G02 a paid placement and inventory decrement survive disconnect as one write', async t => {
  const lab = await setup(t);
  const player = await (await guest(lab)).join(home);
  await player.save(5);
  player.inventory.iron = 4;
  await player.edit(house);
  const saved = lab.read(player.game.room);
  assert.equal(saved.profiles[player.game.owner].inventory.iron,4);
  assert.ok(saved.blocks.some(b => b[0] === house.x && b[1] === house.y && b[2] === house.z && b[3] === house.blockId));
  await player.drop();
  const back = await player.reconnect();
  assert.equal(iron(back),4);
  assert.ok(back.init.blocks.some(b => at(b,house)));
});

test('G07 missing first original created by a regular account cannot be recreated on restart', async t => {
  const lab = await setup(t);
  const client = lab.browser();
  await client.register('regular');
  const first = await client.join({role:'steve'});
  await first.save(13);
  await first.leave();
  await lab.stop();
  const file = path.join(lab.dir,'room_default.json');
  fs.renameSync(file,file+'.backup');
  await lab.start();
  await client.state();
  assert.equal((await client.request('enter',{role:'steve'})).status,503);
  assert.equal(fs.existsSync(file),false);
  assert.equal(JSON.parse(fs.readFileSync(file+'.backup')).profiles[first.game.owner].inventory.iron,13);
});

test('G03 retry retains a departing guest’s latest inventory on a transient disk failure', async t => {
  const lab = await setup(t);
  const host = await (await guest(lab)).join(home);
  const visitor = await (await guest(lab)).join(friend((await invite(host)).token));
  await visitor.save(8);
  visitor.inventory.iron = 17;
  const file = lab.file(host.game.room);
  const original = fs.renameSync;
  let failed = 0;
  t.mock.method(fs,'renameSync',(source,dest) => {
    if (dest === file && !failed++) throw Error('simulated first write failure');
    return original(source,dest);
  });
  const ended = visitor.wait('private_end');
  await host.client.ok('invite-stop',ticket(host));
  assert.match((await ended).message,/已保存/);
  assert.ok(failed >= 2);
  assert.equal(lab.read(host.game.room).profiles[visitor.game.owner].inventory.iron,17);
});

test('G05 abandoned self-link transfer marks the owner offline even before the new WS opens', async t => {
  const lab = await setup(t);
  const client = await guest(lab), host = await client.join(home);
  const {token} = await invite(host);
  const outsider = await guest(lab);
  const next = await client.enter(friend(token), true);
  assert.equal(next.host,true);
  assert.equal((await outsider.preview(token)).status,'offline');
  const rejoined = await client.connect(next);
  assert.equal((await outsider.preview(token)).count,1);
  await rejoined.save(18);
});

test('G06 a second tab signing out saves a bound player before ending their active session', async t => {
  const lab = await setup(t);
  const client = await guest(lab);
  const playing = await client.join(home);
  await playing.save(3);
  await client.change('bind',{...bound,...ticket(playing)});
  playing.inventory.iron = 25;
  const sibling = client.fork();
  const left = playing.wait('account_end');
  await sibling.change('logout',{});
  await left;
  assert.equal(lab.read(playing.game.room).profiles[playing.game.owner].inventory.iron,25);
  assert.equal((await client.state()).user,null);
});

test('G10 missing rollout switches keep creation, invitations and binding off', async t => {
  const lab = createLab(t);
  await lab.start({unsetSwitches:true});
  const client = lab.browser();
  const state = await client.state();
  assert.ok(!state.guestEnabled && !state.bindEnabled && !state.inviteEnabled);
  denied(await client.request('guest-start',{device:deviceId()}));
  assert.equal(count(lab),0);
});

test('G04 losing the target reservation mid-handover leaves the source playable', async t => {
  const lab = await setup(t);
  const user = await guest(lab), source = await user.join(home);
  const target = await (await guest(lab)).join(home);
  const {token} = await invite(target);
  const goal = friend(token);
  const {challenge} = await user.ok('enter',goal);
  assert.ok(challenge);
  source.deferHandover = true;
  const pending = source.wait('account_save');
  const switching = user.request('enter',{...goal,confirm:challenge});
  const {nonce} = await pending;
  await target.drop();
  const reopened = await target.reconnect();
  assert.equal((await user.preview(token)).status,'ok');
  const resume = source.wait('account_resume');
  source.send(source.progress({type:'save_progress',manual:true,handover:nonce}));
  assert.equal((await switching).status,409);
  await resume;
  await source.save(28);
  assert.equal(lab.read(source.game.room).profiles[source.game.owner].inventory.iron,28);
  await reopened.save(7);
});

test('G04 rotated target after ticket issuance resumes the original visit without needing its link', async t => {
  const lab = await setup(t);
  const a = await (await guest(lab)).join(home), b = await (await guest(lab)).join(home);
  const client = await guest(lab);
  const visiting = await client.join(friend((await invite(a)).token));
  await invite(a,'invite-rotate');
  const admission = await client.enter(friend((await invite(b)).token),true);
  const resumed = visiting.wait('account_resume');
  await invite(b,'invite-rotate');
  await client.connect(admission,{reject:true});
  await resumed;
  await visiting.save(41);
  assert.equal(lab.read(a.game.room).profiles[visiting.game.owner].inventory.iron,41);
  assert.equal((await invite(a)).token.length,32);
});

test('G05 an existing visitor seat resumes even when the link rotates before WS admission', async t => {
  const lab = await setup(t);
  const owner = await (await guest(lab)).join(home), client = await guest(lab);
  const goal = friend((await invite(owner)).token);
  const visitor = await client.join(goal);
  await visitor.save(12);
  const moving = await client.enter(goal,true);
  await invite(owner,'invite-rotate');
  const next = await client.connect(moving);
  assert.equal(iron(next),12);
  assert.equal(next.game.owner,visitor.game.owner);
});

test('G07 a WS retry cannot overwrite a missing original after its last player disconnected', async t => {
  const lab = await setup(t);
  const user = lab.browser();
  await user.register('regular_other',{room:'second'});
  const player = await user.join({role:'steve'});
  await player.save(63);
  await player.drop();
  await delay(100);
  const file = path.join(lab.dir,'room_second.json');
  fs.renameSync(file,file+'.safety');
  await user.connect(player.game,{resume:player.init.saveSession,reject:true});
  assert.equal(fs.existsSync(file),false);
});

test('G04 a disconnected source can resume using its ticket before a provisional switch commits', async t => {
  const lab = await setup(t);
  const a = await (await guest(lab)).join(home), b = await (await guest(lab)).join(home);
  const client = await guest(lab);
  const visiting = await client.join(friend((await invite(a)).token));
  await visiting.save(33);
  await invite(a,'invite-rotate');
  const admission = await client.enter(friend((await invite(b)).token),true);
  await visiting.drop();
  const restored = await visiting.reconnect();
  assert.equal(iron(restored),33);
  await invite(b,'invite-rotate');
  await client.connect(admission,{reject:true});
  await restored.save(34);
  assert.equal(lab.read(a.game.room).profiles[visiting.game.owner].inventory.iron,34);
});

test('G05 a logged-in visitor with an existing seat may open a full invitation on a second device', async t => {
  const lab = await setup(t);
  const {peers,token,ninth} = await fillRoom(lab);
  const returning = peers[7], current = returning.client;
  await returning.save(14);
  await returning.leave();
  await current.change('bind',bound);
  const back = await current.join(friend(token));
  await back.drop();
  const phone = lab.browser();
  await phone.change('login',bound);
  assert.equal((await ninth.preview(token)).status,'full');
  const card = await phone.preview(token);
  assert.equal(card.status,'ok');
  assert.equal(card.count,8);
  const moved = await phone.join(friend(token),true);
  assert.equal(iron(moved),14);
  assert.equal(moved.game.owner,returning.game.owner);
  assert.equal((await ninth.preview(token)).status,'full');
});

test('G04 source reconnect preceding the old close event is still seated past 90 seconds', async t => {
  const clock = Date.now;
  let elapsed = 0;
  t.mock.method(Date,'now',()=>clock()+elapsed);
  const lab = await setup(t);
  const a = await (await guest(lab)).join(home), b = await (await guest(lab)).join(home);
  const client = await guest(lab);
  const source = await client.join(friend((await invite(a)).token));
  await source.save(53);
  const admission = await client.enter(friend((await invite(b)).token),true);
  // Deliberately keep the source socket open while its replacement authenticates.
  const closed = source.wait('closed');
  const restored = await source.reconnect();
  await closed;
  await client.connect(admission,{reject:true});
  assert.equal(iron(restored),53);
  elapsed = 95000;
  assert.equal((await client.ok('check',ticket(restored))).ok,true);
  await restored.save(54);
  assert.equal(lab.read(a.game.room).profiles[source.game.owner].inventory.iron,54);
});
