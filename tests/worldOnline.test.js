import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import { historyPlan, migrateHistory } from '../scripts/server/worldHistory.js';
import { seedLegacy } from './helpers/guestRecovery.js';
import { at, createLab, denied, friend, onDisk, password } from './helpers/guestOnline.js';

const beam = { x: 162, y: 25, z: 161, blockId: 6 };
const deck = { ...beam, x: 163 };
const world = worldId => ({ target: 'world', worldId });
const list = client => client.ok('world-list', {});
const iron = peer => peer.init.savedProfile?.inventory.iron;
const link = (owner, worldId, requestId = randomUUID()) => owner.ok('world-invite', { worldId, requestId });
const manage = (owner, worldId) => owner.ok('world-manage', { worldId });
const credentials = { username: '小禾_01', password: '0007' };

async function guest(lab) {
  const client = lab.browser();
  await client.guest();
  return client;
}

async function setup(t) {
  const lab = createLab(t);
  await lab.start({ worlds: true });
  const owner = await guest(lab);
  assert.equal((await owner.state()).worldsEnabled, true);
  const { worldId, host, listed } = await owner.ok('world-create', {});
  assert.ok(worldId && host && listed);
  return { lab, owner, worldId };
}

test('W03 both players see one another and build, then rejoin their saved world independently', async t => {
  const { lab, owner, worldId } = await setup(t);
  const host = await owner.join(world(worldId));
  const player = await guest(lab);
  const { token } = await link(owner, worldId);
  const [visitor, joined] = await Promise.all([player.join(friend(token)), host.wait('player_join')]);
  assert.equal(joined.player.id, visitor.init.selfId);
  assert.deepEqual(visitor.init.players.map(p => p.id), [host.init.selfId]);
  assert.equal(visitor.game.room, host.game.room);
  assert.notEqual(visitor.game.owner, host.game.owner);
  assert.ok(visitor.game.guest && !visitor.game.host);
  const cards = await list(player);
  assert.deepEqual(cards.created, []);
  assert.deepEqual(cards.joined.map(w => w.worldId), [worldId]);
  await host.edit(beam, visitor);
  await visitor.edit(deck, host);
  await host.save(13);
  await visitor.save(19);
  await host.leave();
  await visitor.save(23);
  await visitor.leave();
  const saved = lab.read(host.game.room);
  for (const cell of [beam, deck]) assert.ok(onDisk(saved, cell));
  await lab.stop();
  await lab.start({ worlds: true });
  for (const [client, peer, amount] of [[player, visitor, 23], [owner, host, 13]]) {
    await client.state();
    const back = await client.join(world(worldId));
    assert.equal(back.game.owner, peer.game.owner);
    assert.equal(iron(back), amount);
    for (const cell of [beam, deck]) assert.ok(back.init.blocks.some(b => at(b, cell)));
    await back.leave();
  }
});

test('W03 previews, cancellation and incomplete spawn never claim an invitation; only one racing editor wins', async t => {
  const { lab, owner, worldId } = await setup(t);
  const requestId = randomUUID();
  const invitation = await link(owner, worldId, requestId);
  assert.deepEqual(await link(owner, worldId, requestId), invitation);
  const target = friend(invitation.token);
  const scanner = lab.browser();
  await scanner.state();
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await scanner.ok('world-preview', { token: invitation.token }), { status: 'ok', worldId });
  }
  assert.equal((await scanner.state()).user, null);
  const pair = await Promise.all([guest(lab), guest(lab)]);
  const pending = await pair[0].enter(target);
  assert.equal(pending.preparing, true);
  await pair[0].ok('cancel-entry', { ticket: pending.ticket });
  await pair[0].connect(pending, { reject: true });
  const incomplete = await pair[1].enter(target);
  await pair[1].connect(incomplete, { prepared: async (peer, region) => {
    assert.deepEqual(Object.keys(region).sort(), ['blocks', 'nonce', 'type', 'wildPreserve', 'x', 'z']);
    assert.deepEqual((await list(pair[1])).joined, []);
    assert.equal((await manage(owner, worldId)).invites.length, 1);
    await peer.exchange({ type: 'join', privateWorldV1: true, profileSaveSessions: true, worldModesSupported: true,
      ticket: incomplete.ticket, name: incomplete.owner, spawnNonce: 'stale' }, 'closed');
  } });
  assert.deepEqual((await manage(owner, worldId)).members, []);
  assert.deepEqual(Object.keys(lab.read(incomplete.room).profiles), []);
  const responses = await Promise.all(pair.map(client => client.request('enter', target)));
  assert.equal(responses.filter(r => r.status === 200 && r.body.ticket).length, 1);
  const index = responses.findIndex(r => r.status === 200);
  const winner = pair[index], other = pair[1 - index];
  denied(responses[1 - index]);
  const editor = await winner.connect(responses[index].body);
  assert.equal(editor.init.hostId, editor.init.selfId, 'first editor simulates the owner-absent world');
  assert.equal(editor.game.host, false);
  await editor.edit(beam);
  await editor.save(29);
  await editor.drop();
  const back = await editor.reconnect();
  assert.equal(iron(back), 29);
  await back.leave();
  await lab.stop();
  await lab.start({ worlds: true });
  await Promise.all([owner, winner, other].map(client => client.state()));
  const info = await manage(owner, worldId);
  assert.equal(info.members.length, 1);
  assert.deepEqual(info.invites, []);
  denied(await other.request('enter', target));
  denied(await other.request('enter', world(worldId)));
  assert.deepEqual((await list(other)).joined, []);
  const restored = await winner.join(target);
  assert.equal(restored.game.owner, editor.game.owner);
  assert.equal(iron(restored), 29);
  assert.deepEqual(Object.keys(lab.read(editor.game.room).profiles), [editor.game.owner]);
  assert.equal(lab.admin.one("SELECT count(*) AS n FROM audit WHERE action='world_join'").n, 1);
});

test('W06 a pending revoke, removal and voluntary exit stop old tickets without erasing prior progress', async t => {
  const { lab, owner, worldId } = await setup(t);
  const player = await guest(lab), other = await guest(lab);
  const first = await link(owner, worldId), second = await link(owner, worldId);
  assert.notEqual(first.token, second.token);
  const pending = await other.enter(friend(first.token));
  await owner.ok('world-revoke', { worldId, inviteId: first.inviteId });
  await other.connect(pending, { reject: true });
  denied(await other.request('enter', friend(first.token)));
  denied(await owner.request('world-leave', { worldId }));
  const host = await owner.join(friend(second.token));
  assert.ok(host.game.host && !host.game.preparing);
  const editor = await player.join(friend(second.token));
  await editor.edit(deck, host);
  await editor.save(32);
  const [{ memberId }] = (await manage(owner, worldId)).members;
  for (const op of ['manage', 'remove', 'invite', 'visibility']) {
    denied(await player.request('world-' + op, { worldId, memberId, requestId: randomUUID(), listed: false }));
  }
  await Promise.all([editor.wait('closed'), owner.ok('world-remove', { worldId, memberId })]);
  assert.ok([401, 403, 409].includes((await player.beacon(editor)).status));
  await player.connect(editor.game, { reject: true });
  for (const client of [player, other]) denied(await client.request('enter', friend(second.token)));
  denied(await player.request('enter', world(worldId)));
  assert.deepEqual((await list(player)).joined, []);
  const third = await link(owner, worldId);
  const back = await player.join(friend(third.token));
  assert.equal(back.game.owner, editor.game.owner);
  assert.equal(iron(back), 32);
  assert.ok(back.init.blocks.some(b => at(b, deck)));
  await player.connect(editor.game, { reject: true });
  await back.save(33);
  await Promise.all([back.wait('closed'), player.ok('world-leave', { worldId })]);
  for (const client of [player, other]) denied(await client.request('enter', friend(third.token)));
  assert.deepEqual((await manage(owner, worldId)).members, []);
  assert.equal(lab.read(host.game.room).profiles[editor.game.owner].inventory.iron, 33);
  await host.save(46);
});

test('W01/W04 registration leaves a viewer read-only and visibility survives restart without affecting editors', async t => {
  const { lab, owner, worldId } = await setup(t);
  const host = await owner.join(world(worldId));
  const active = await guest(lab), watcher = await guest(lab);
  const used = await link(owner, worldId), unused = await link(owner, worldId);
  const editor = await active.join(friend(used.token));
  await editor.edit(beam, host);
  const center = { worldId, x: beam.x, z: beam.z };
  const lobby = async () => (await watcher.ok('world-lobby', {})).worlds.map(w => w.worldId);
  assert.deepEqual(await lobby(), [worldId]);
  const scene = await watcher.ok('world-scene', center);
  assert.deepEqual(Object.keys(scene).sort(), ['chunks', 'visibilityVersion']);
  assert.ok(scene.chunks.some(c => onDisk(c, beam)));
  assert.equal((await watcher.change('bind', credentials)).guest, false);
  assert.deepEqual(await watcher.ok('world-scene', center), scene);
  denied(await watcher.request('enter', world(worldId)));
  denied(await watcher.request('enter', friend(used.token)));
  await watcher.connect(editor.game, { reject: true });
  assert.ok([401, 403, 409].includes((await watcher.beacon(editor)).status));
  assert.deepEqual((await list(watcher)).joined, []);
  assert.deepEqual(await watcher.ok('world-preview', { token: used.token }), { status: 'invalid', worldId });
  await owner.ok('world-visibility', { worldId, listed: false });
  assert.deepEqual(await lobby(), []);
  assert.equal((await watcher.request('world-scene', center)).status, 404);
  assert.deepEqual(await watcher.ok('world-preview', { token: used.token }), { status: 'invalid' });
  await editor.edit(deck, host);
  await editor.save(26);
  await editor.leave();
  await host.leave();
  await lab.stop();
  await lab.start({ worlds: true });
  await Promise.all([watcher, active, owner].map(client => client.state()));
  assert.deepEqual(await lobby(), []);
  assert.equal((await watcher.request('world-scene', center)).status, 404);
  const back = await active.join(friend(unused.token));
  assert.equal(iron(back), 26);
  assert.deepEqual((await manage(owner, worldId)).invites.map(i => i.inviteId), [unused.inviteId]);
  const invited = await watcher.join(friend(unused.token));
  assert.ok(!invited.game.guest && !invited.game.host);
  await invited.save(7);
  await owner.ok('world-visibility', { worldId, listed: true });
  assert.deepEqual(await lobby(), [worldId]);
  assert.ok((await watcher.ok('world-scene', center)).chunks.some(c => onDisk(c, deck)));
});

test('W05 bind an editor in place, then log in on a new device without merging another account', async t => {
  const { lab, owner, worldId } = await setup(t);
  const player = await guest(lab);
  const home = await player.ok('world-create', {});
  const before = await player.join(friend((await link(owner, worldId)).token));
  const guestTag = (await player.state()).user.identityTag;
  assert.ok(guestTag && guestTag === before.game.identityTag);
  await before.save(15);
  const membership = (await manage(owner, worldId)).members;
  const oldCookie = player.fork();
  const registered = await player.change('bind', { ...credentials, ticket: before.game.ticket });
  assert.ok(!registered.guest && registered.hasHome);
  assert.ok(registered.identityTag && registered.identityTag !== guestTag);
  assert.equal((await oldCookie.state()).user, null);
  assert.deepEqual((await manage(owner, worldId)).members, membership);
  await before.edit(beam);
  await before.save(18);
  await before.leave();
  const fresh = lab.browser();
  await fresh.state();
  denied(await fresh.request('login', { ...credentials, password: '7' }));
  await fresh.change('login', credentials);
  const cards = await list(fresh);
  assert.deepEqual(cards.created.map(w => w.worldId), [home.worldId]);
  assert.deepEqual(cards.joined.map(w => w.worldId), [worldId]);
  const after = await fresh.join(world(worldId));
  assert.equal(after.game.owner, before.game.owner);
  assert.equal(iron(after), 18);
  assert.ok(after.init.blocks.some(b => at(b, beam)));
  await after.leave();
  const different = { ...credentials, username: '另一个玩家' };
  await (await guest(lab)).change('bind', different);
  await fresh.change('login', different);
  assert.deepEqual(await list(fresh), { created: [], joined: [] });
  denied(await fresh.request('enter', world(worldId)));
  denied(await fresh.request('enter', world(home.worldId)));
});

test('W07 all eight seats, including a disconnected seat, block a ninth editor without consuming the link', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { lab, owner, worldId } = await setup(t);
  const host = await owner.join(world(worldId));
  const links = await Promise.all(Array.from({ length: 8 }, () => link(owner, worldId)));
  const peers = [];
  for (const { token } of links.slice(0, 7)) peers.push(await (await guest(lab)).join(friend(token)));
  await host.partyWhere(p => p.count === 8 && p.capacity === 8);
  const ninth = await guest(lab), last = links.at(-1);
  const expectFull = async () => {
    const result = await ninth.request('enter', friend(last.token));
    assert.equal(result.status, 409);
    assert.match(result.body.error, /没有位置.*邀请还没用掉/);
    assert.deepEqual((await manage(owner, worldId)).invites.map(i => i.inviteId), [last.inviteId]);
    assert.deepEqual((await list(ninth)).joined, []);
  };
  await expectFull();
  await Promise.all([peers[0].drop(), host.wait('player_leave', m => m.id === peers[0].init.selfId)]);
  await expectFull();
  const resumed = await peers[0].reconnect();
  await resumed.leave();
  const final = await ninth.join(friend(last.token));
  assert.equal(final.init.players.length, 7);
  assert.deepEqual((await manage(owner, worldId)).invites, []);
  await final.edit(deck, host);
  await Promise.all([final.drop(), host.wait('player_leave', m => m.id === final.init.selfId)]);
  const check = async () => (await ninth.ok('check', { ticket: final.game.ticket })).ok;
  now += 89_999;
  assert.equal(await check(), true);
  now++;
  assert.equal(await check(), false);
  await ninth.connect(final.game, { reject: true });
});

test('W03/W07 first save failure after spawn releases the invitation and does not grant editing', async t => {
  const { lab, owner, worldId } = await setup(t);
  const invitation = await link(owner, worldId);
  const applicant = await guest(lab);
  const game = await applicant.enter(friend(invitation.token));
  const file = lab.file(game.room);
  const rename = fs.renameSync;
  let failed = false;
  await applicant.connect(game, {
    reject: true,
    prepared() {
      t.mock.method(fs, 'renameSync', (source, destination) => {
        if (!failed && destination === file) {
          failed = true;
          throw new Error('simulated first admission save failure');
        }
        return rename(source, destination);
      });
    }
  });
  assert.ok(failed, 'the storage fault must happen on final admission');
  assert.deepEqual((await list(applicant)).joined, []);
  const info = await manage(owner, worldId);
  assert.deepEqual(info.members, []);
  assert.deepEqual(info.invites.map(i => i.inviteId), [invitation.inviteId]);
  assert.equal(lab.admin.one('SELECT 1 FROM private_members WHERE room=? AND owner=?', game.room, game.owner), undefined);
  assert.equal(lab.read(game.room).profiles[game.owner], undefined);
  denied(await applicant.request('enter', world(worldId)));
  const next = await guest(lab);
  const editor = await next.join(friend(invitation.token));
  await editor.save(22);
  assert.equal((await manage(owner, worldId)).members.length, 1);
});

test('W02 HB, HYF and ST return to the original room, alongside an invited guest who binds there', async t => {
  const lab = createLab(t);
  const legacy = seedLegacy(lab.dir);
  const data = JSON.parse(fs.readFileSync(legacy.file));
  data.profiles.ST = { ...legacy.dormant, name: 'ST', inventory: { iron: 12 } };
  data.personalScores.ST = 52;
  const original = JSON.stringify(data);
  fs.writeFileSync(legacy.file, original);
  const members = ['HB', 'HYF', 'ST'].map(owner => ({ owner, username: 'returning_' + owner }));
  for (const { owner, username } of members) {
    const { code } = lab.admin.issue({ owner });
    const { preview } = lab.admin.preview(code);
    await lab.admin.register({ code, preview, username, password });
  }
  const plan = historyPlan(lab.dir, { room: 'default', name: 'HB 的世界', hostOwner: 'HB', members });
  for (let i = 0; i < 2; i++) assert.equal(migrateHistory(lab.admin, plan).verified, 3);
  assert.equal(fs.readFileSync(legacy.file, 'utf8'), original);
  await lab.start({ worlds: true });
  const clients = {};
  for (const { owner, username } of members) {
    const client = clients[owner] = lab.browser();
    await client.change('login', { username, password });
  }
  const { HB, HYF, ST } = clients;
  const [card] = (await list(HB)).created;
  const { worldId } = card;
  assert.ok(card.host && card.listed);
  assert.deepEqual((await HB.ok('world-lobby', {})).worlds, [{ worldId, name: 'HB 的世界' }]);
  for (const client of [HYF, ST]) {
    assert.deepEqual(await list(client), { created: [], joined: [{ ...card, host: false }] });
    denied(await client.request('world-invite', { worldId, requestId: randomUUID() }));
  }
  const fresh = await HB.ok('world-create', {});
  assert.notEqual(fresh.worldId, worldId);
  assert.equal((await list(HB)).created.length, 2);
  assert.equal(fs.readFileSync(legacy.file, 'utf8'), original);
  legacy.check();
  const peers = [];
  for (const id of ['HYF', 'ST', 'HB']) {
    const peer = await clients[id].join(world(worldId));
    assert.equal(peer.game.host, id === 'HB');
    assert.equal(peer.game.room, 'default');
    assert.equal(peer.game.owner, id);
    assert.equal(peer.init.players.length, peers.length);
    assert.equal(iron(peer), data.profiles[id].inventory.iron);
    assert.equal(peer.init.feiyu.personalScore, data.personalScores[id]);
    assert.deepEqual(peer.init.savedProfile.position, legacy.dormant.position);
    assert.equal(peer.init.savedProfile.armor.head, 'ironHelmet');
    assert.ok(peer.init.blocks.some(b => at(b, { x: 160, y: 25, z: 160, blockId: 3 })));
    peers.push(peer);
  }
  const newcomer = await guest(lab);
  const invited = await newcomer.join(friend((await link(HB, worldId)).token));
  assert.equal(invited.game.room, 'default');
  assert.ok(invited.game.guest && !invited.game.host && !invited.game.privateWorld);
  await invited.edit(beam, peers[0]);
  await invited.save(14);
  await newcomer.change('bind', { ...credentials, ticket: invited.game.ticket });
  await invited.save(17);
  await invited.leave();
  const next = lab.browser();
  await next.change('login', credentials);
  const restored = await next.join(world(worldId));
  assert.equal(restored.game.owner, invited.game.owner);
  assert.equal(iron(restored), 17);
  assert.ok(restored.init.blocks.some(b => at(b, beam)));
  legacy.check();

  const st = (await manage(HB, worldId)).members.find(m => m.nickname === 'ST');
  await HB.ok('world-visibility', { worldId, listed: false });
  await Promise.all([peers[1].wait('closed'), HB.ok('world-remove', { worldId, memberId: st.memberId })]);
  await lab.stop();
  // Leaving the rollout switch off on a migrated server must not revive
  // the legacy entry point for a removed editor.
  await lab.start({ enabled: false, invites: false, bind: false });
  const flags = await ST.state();
  assert.equal(flags.worldsEnabled, true);
  assert.equal(flags.guestEnabled, false);
  assert.deepEqual((await list(ST)).joined, []);
  denied(await ST.request('enter', { role: 'steve' }));
  denied(await ST.request('enter', world(worldId)));
  await HYF.state();
  const returning = await HYF.join(world(worldId));
  assert.equal(returning.game.owner, 'HYF');
  assert.equal(iron(returning), data.profiles.HYF.inventory.iron);
  await returning.save(39);
  await returning.leave();
  await HB.state();
  assert.equal((await manage(HB, worldId)).listed, false);
  assert.deepEqual((await HB.ok('world-lobby', {})).worlds.map(w => w.worldId), [fresh.worldId]);
});

test('W02/W07 old general codes grant nothing, a named claim works, and a live missing original stays missing', async t => {
  const lab = createLab(t);
  const legacy = seedLegacy(lab.dir);
  const { code } = lab.admin.issue();
  const { kind, preview } = lab.admin.preview(code);
  assert.equal(kind, 'new');
  await lab.start({ worlds: true });
  const player = lab.browser();
  await player.state();
  for (const [op, body] of [['preview', { code }], ['register', { ...credentials, code, preview }]]) {
    const result = await player.request(op, body);
    denied(result);
    assert.equal(result.status, 409);
    assert.equal(result.body.preview, undefined);
  }
  assert.equal(lab.admin.one('SELECT count(*) AS n FROM bindings').n, 0);
  const user = await player.register('claimed_HYF', { owner: 'HYF' });
  assert.ok(user.legacy);
  const [card] = (await list(player)).joined;
  const peer = await player.join(world(card.worldId));
  assert.equal(peer.game.owner, 'HYF');
  assert.equal(iron(peer), 37);
  await peer.save(43);
  const backup = legacy.file + '.preserved';
  fs.renameSync(legacy.file, backup);
  const [ended] = await Promise.all([
    peer.exchange(peer.progress({ type: 'save_progress', manual: true, inventory: { iron: 99 } }), 'account_end'),
    peer.wait('closed')
  ]);
  await peer.client.connect(peer.game, { reject: true });
  assert.equal(fs.existsSync(legacy.file), false);
  assert.equal(JSON.parse(fs.readFileSync(backup)).profiles.HYF.inventory.iron, 43);
  fs.renameSync(backup, legacy.file);
  const back = await peer.reconnect();
  assert.equal(iron(back), 43);
  assert.match(ended.message, /恢复/);
});

test('W07 interrupted destination join resumes the source, then a confirmed handover saves the old world', async t => {
  const { lab, owner, worldId } = await setup(t);
  const player = await guest(lab);
  const source = await player.join({ target: 'home' });
  await source.save(8);
  const { token } = await link(owner, worldId);
  const conflict = await player.ok('enter', friend(token));
  assert.equal(conflict.conflict, 'online');
  assert.ok(!conflict.ticket && conflict.challenge);
  const transfer = await player.enter({ ...friend(token), confirm: conflict.challenge });
  await Promise.all([
    source.wait('account_resume'),
    player.connect(transfer, { prepared: peer => peer.drop() })
  ]);
  assert.deepEqual((await list(player)).joined, []);
  await source.save(9);
  source.inventory.iron = 10;
  const [destination] = await Promise.all([player.join(friend(token), true), source.wait('closed')]);
  assert.notEqual(source.game.room, destination.game.room);
  assert.equal(lab.read(source.game.room).profiles[source.game.owner].inventory.iron, 10);
  assert.deepEqual((await list(player)).joined.map(w => w.worldId), [worldId]);
  await destination.save(21);
});

test('W03 the same ticket recovers a committed join when the client missed its init receipt', async t => {
  const { lab, owner, worldId } = await setup(t);
  const applicant = await guest(lab);
  const { token } = await link(owner, worldId);
  const game = await applicant.enter(friend(token));
  assert.ok(game.preparing);
  assert.equal((await applicant.ok('check', { ticket: game.ticket })).preparing, true);
  await applicant.connect(game, { prepared: async (peer, region) => {
    peer.send({ type: 'join', privateWorldV1: true, profileSaveSessions: true, worldModesSupported: true,
      ticket: game.ticket, name: game.owner, spawnNonce: region.nonce });
    // Close immediately, without awaiting init or learning the save session.
    await peer.drop();
  } });
  assert.equal((await manage(owner, worldId)).members.length, 1);
  const checked = await applicant.ok('check', { ticket: game.ticket });
  assert.ok(checked.ok);
  assert.equal(checked.preparing, false);
  // A WS retry can race the HTTP check and still believe it has to prepare.
  let admitted = false;
  const restored = await applicant.connect(game, { observe(message) {
    if (message.type === 'world_admitted') admitted = true;
  } });
  assert.ok(admitted);
  assert.equal(restored.init.profileName, game.owner);
  await restored.save(25);
  const other = await guest(lab);
  denied(await other.request('enter', friend(token)));
  assert.equal(lab.admin.one("SELECT count(*) AS n FROM audit WHERE action='world_join'").n, 1);
});

test('W03 two valid invitations for same-named guests admit independent editors', async t => {
  const { lab, owner, worldId } = await setup(t);
  const pair = await Promise.all([guest(lab), guest(lab)]);
  // Force a collision from the nickname generator. Both reservations must be
  // staged before either guest joins, just like two overlapping map loads.
  lab.admin.run("UPDATE private_identities SET nickname='同名好友' WHERE account NOT IN (SELECT host FROM private_worlds)");
  const links = await Promise.all(pair.map(() => link(owner, worldId)));
  const games = await Promise.all(pair.map((client, i) => client.enter(friend(links[i].token))));
  const first = await pair[0].connect(games[0]);
  const second = await pair[1].connect(games[1]);
  await first.edit(beam, second);
  await second.edit(deck, first);
  const { members } = await manage(owner, worldId);
  assert.equal(members.length, 2);
  assert.notEqual(members[0].nickname, members[1].nickname);
  assert.notEqual(first.game.owner, second.game.owner);
});
