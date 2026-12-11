import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { attachMultiplayerWebSocket } from '../scripts/server/mpServerPlugin.js';

class LocalWebSocket extends EventEmitter {
  received = [];
  writable = true;

  constructor({ dropInit = false } = {}) {
    super();
    this.dropInit = dropInit;
  }

  write(chunk) {
    if (typeof chunk === 'string') return;
    const size = chunk[1] & 127;
    const offset = size === 127 ? 10 : size === 126 ? 4 : 2;
    const message = JSON.parse(chunk.subarray(offset).toString());
    if (this.dropInit && message.type === 'init') return;
    this.received.push(message);
  }

  send(message) {
    const body = Buffer.from(JSON.stringify(message));
    const long = body.length >= 126;
    const header = Buffer.alloc(long ? 4 : 2);
    header[0] = 0x81;
    header[1] = long ? 126 : body.length;
    if (long) header.writeUInt16BE(body.length, 2);
    this.emit('data', Buffer.concat([header, body]));
  }

  getMessage(type) {
    return this.received.filter((message) => message.type === type).at(-1);
  }

  setNoDelay() {}
  end() {
    this.writable = false;
    this.emit('close');
  }
  destroy() { this.end(); }
}

function setup(t) {
  const saveDir = mkdtempSync(join(tmpdir(), 'mc-profile-session-'));
  let server;
  let service;
  const restart = () => {
    server?.emit('close');
    server = new EventEmitter();
    service = attachMultiplayerWebSocket(server, { saveDir });
  };
  restart();
  t.after(() => {
    server.emit('close');
    rmSync(saveDir, { recursive: true, force: true });
  });

  return {
    connect(name, saveSession, room = 'default', { dropInit = false, retrySafe = true } = {}) {
      const socket = new LocalWebSocket({ dropInit });
      server.emit('upgrade', {
        url: '/mp-ws?room=' + room,
        headers: { 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' }
      }, socket, Buffer.alloc(0));
      socket.send({ type: 'join', name, profileSaveSessions: true, retrySafeSaveSessions: retrySafe, saveSession });
      return socket;
    },
    beacon(payload, room = 'default') {
      const request = Object.assign(new EventEmitter(), { url: '/api/save-profile', method: 'POST' });
      const response = { writeHead(status) { this.status = status; }, end() {} };
      assert.equal(service.handleHttpRequest(request, response), true);
      request.emit('data', Buffer.from(JSON.stringify({ room, ...payload })));
      request.emit('end');
      return response.status;
    },
    stored(room = 'default') {
      service.flushAll();
      return JSON.parse(readFileSync(join(saveDir, 'room_' + room + '.json'))).profiles;
    },
    readDisk(room = 'default') {
      return JSON.parse(readFileSync(join(saveDir, 'room_' + room + '.json')));
    },
    restart,
    saveDir
  };
}

function progress(name, saveSession, saveSequence, stone, updatedAt = Date.now()) {
  return { name, saveSession, saveSequence, inventory: { stone }, updatedAt };
}

function save(socket, payload) {
  socket.send({ type: 'save_progress', ...payload, manual: true });
  assert.equal(socket.getMessage('save_ack')?.ok, true);
}

test('an old tab closing after takeover cannot overwrite the new device save', (t) => {
  const { connect, beacon, stored } = setup(t);
  const original = connect('Explorer');
  const first = original.getMessage('init');
  save(original, progress('Explorer', first.saveSession, 1, 2));

  const replacement = connect('EXPLORER');
  const next = replacement.getMessage('init');
  assert.equal(next.saveSessionResumed, false);
  assert.equal(next.savedProfile.inventory.stone, 2);
  assert.ok(original.getMessage('kicked_duplicate'));
  save(replacement, progress('EXPLORER', next.saveSession, 1, 15));

  const delayed = progress('Explorer', first.saveSession, 2, 2, Date.now() + 60_000);
  assert.equal(beacon(delayed), 409);
  assert.equal(stored().EXPLORER.inventory.stone, 15);

  const automaticReconnect = connect('Explorer', first.saveSession);
  assert.equal(automaticReconnect.getMessage('init'), undefined);
  assert.ok(automaticReconnect.getMessage('kicked_duplicate'));
  save(replacement, progress('EXPLORER', next.saveSession, 2, 16));
  assert.equal(stored().EXPLORER.inventory.stone, 16);
});

test('legacy clients can save after socket close and still rotate on resume', (t) => {
  const { connect, beacon, stored } = setup(t);
  const room = 'island';
  const before = connect('Explorer', undefined, room, { retrySafe: false });
  const first = before.getMessage('init');
  save(before, progress('Explorer', first.saveSession, 1, 2));
  before.end();

  assert.equal(beacon(progress('Explorer', first.saveSession, 2, 5), room), 204);
  assert.equal(stored(room).EXPLORER.inventory.stone, 5);

  const after = connect('Explorer', first.saveSession, room, { retrySafe: false });
  const resumed = after.getMessage('init');
  assert.equal(resumed.savedProfile.inventory.stone, 5);
  assert.equal(resumed.saveSessionResumed, true);
  assert.notEqual(resumed.saveSession, first.saveSession);
  save(after, progress('Explorer', resumed.saveSession, 1, 9));
  assert.equal(beacon(progress('Explorer', first.saveSession, 3, 6), room), 409);
  assert.equal(stored(room).EXPLORER.inventory.stone, 9);
});

test('a dropped init reply can be retried with the same ownership and save sequence', (t) => {
  const { connect, beacon, stored } = setup(t);
  const original = connect('Explorer');
  const first = original.getMessage('init');
  save(original, progress('Explorer', first.saveSession, 4, 2));
  original.end();

  const interrupted = connect('Explorer', first.saveSession, 'default', { dropInit: true });
  assert.equal(interrupted.getMessage('init'), undefined);
  interrupted.end();

  const retry = connect('Explorer', first.saveSession);
  const resumed = retry.getMessage('init');
  assert.equal(retry.getMessage('kicked_duplicate'), undefined);
  assert.equal(resumed.saveSession, first.saveSession);
  assert.equal(resumed.saveSessionResumed, true);
  assert.equal(resumed.saveSessionSequence, 4);
  save(retry, progress('Explorer', resumed.saveSession, 6, 9));
  assert.equal(beacon(progress('Explorer', first.saveSession, 5, 6)), 204);
  assert.equal(stored().EXPLORER.inventory.stone, 9);
});

test('room saves recover the last owner and sequence after a server restart', (t) => {
  const { connect, beacon, stored, readDisk, restart } = setup(t);
  const room = 'island';
  const original = connect('Explorer', undefined, room);
  const first = original.getMessage('init');
  save(original, progress('Explorer', first.saveSession, 3, 2));
  original.end();
  restart();

  assert.equal(beacon(progress('Explorer', first.saveSession, 2, 0), room), 204);
  assert.equal(stored(room).EXPLORER.inventory.stone, 2);
  assert.equal(beacon(progress('Explorer', first.saveSession, 4, 4), room), 204);
  assert.equal(stored(room).EXPLORER.inventory.stone, 4);

  const returned = connect('Explorer', first.saveSession, room).getMessage('init');
  assert.equal(returned.saveSession, first.saveSession);
  assert.equal(returned.saveSessionResumed, true);
  assert.equal(returned.saveSessionSequence, 4);
  const replacement = connect('Explorer', undefined, room).getMessage('init');
  const storedOwner = readDisk(room).profileSaveSessions.EXPLORER;
  assert.notEqual(replacement.saveSession, returned.saveSession);
  assert.equal(storedOwner.tokenHash, createHash('sha256').update(replacement.saveSession).digest('hex'));
  assert.equal(storedOwner.savedSequence, 0);
  assert.equal(Object.hasOwn(storedOwner, 'token'), false);

  restart();
  assert.equal(beacon(progress('Explorer', first.saveSession, 5, 8), room), 409);
  assert.ok(connect('Explorer', first.saveSession, room).getMessage('kicked_duplicate'));
  const next = connect('Explorer', replacement.saveSession, room).getMessage('init');
  assert.equal(next.saveSessionResumed, true);
  assert.equal(next.savedProfile.inventory.stone, 4);
});

test('a failed ownership write leaves the previous device active', (t) => {
  const { connect, readDisk, saveDir } = setup(t);
  const original = connect('Explorer');
  const first = original.getMessage('init');
  save(original, progress('Explorer', first.saveSession, 1, 2));
  const backup = saveDir + '-backup';
  renameSync(saveDir, backup);
  try {
    writeFileSync(saveDir, '');
    const replacement = connect('Explorer');
    assert.equal(replacement.writable, false);
    assert.equal(replacement.getMessage('init'), undefined);
    assert.equal(replacement.getMessage('kicked_duplicate'), undefined);
    assert.equal(original.getMessage('kicked_duplicate'), undefined);
  } finally {
    rmSync(saveDir, { force: true });
    renameSync(backup, saveDir);
  }
  save(original, progress('Explorer', first.saveSession, 2, 3));
  assert.equal(readDisk().profiles.EXPLORER.inventory.stone, 3);
});

test('profile name changes and reset preserve ordered saves in the current session', (t) => {
  const { connect, beacon, stored } = setup(t);
  const tab = connect('Explorer');
  const first = tab.getMessage('init');
  save(tab, progress('Explorer', first.saveSession, 1, 2));

  tab.send({ type: 'request_profile', name: 'Builder' });
  const changed = tab.getMessage('profile_data');
  save(tab, progress('Builder', changed.saveSession, 1, 20));
  assert.equal(beacon(progress('Explorer', first.saveSession, 2, 3)), 409);
  assert.equal(stored().EXPLORER.inventory.stone, 2);
  assert.equal(stored().BUILDER.inventory.stone, 20);

  const beforeReset = progress('Builder', changed.saveSession, 2, 21);
  tab.send({ type: 'reset_profile', name: 'Builder', saveSession: changed.saveSession, saveSequence: 3 });
  assert.equal(tab.getMessage('profile_reset_ack')?.ok, true);
  assert.equal(beacon(beforeReset), 204);
  assert.equal(stored().BUILDER, undefined);
});

test('weapon upgrades deduct each tier once, persist through restart, and retain the migrated hotbar', (t) => {
  const { connect, beacon, readDisk, restart } = setup(t);
  const tab = connect('Explorer');
  const { saveSession } = tab.getMessage('init');
  save(tab, {
    name: 'Explorer', saveSession, saveSequence: 1,
    inventory: { coal: 40, iron: 40 }, isWeaponAwakened: true
  });
  assert.equal(readDisk().profiles.EXPLORER.weaponTier, 1);
  assert.deepEqual(readDisk().profiles.EXPLORER.hotbar, [
    'dirt', 'tree', 'stone', 'sand', 'ladder', 'torch', 'door', 'tnt'
  ]);
  const upgrade = {
    type: 'weapon_upgrade', requestId: 'weapon-2', targetTier: 2,
    name: 'Explorer', saveSession, saveSequence: 2,
    hotbar: ['grass', 'tree', 'stone', 'sand', 'ladder', 'torch', 'door', 'tnt'],
    inventory: { coal: 40, iron: 40, grass: 4, leaves: 5, snow: 6 },
  };
  tab.send({ ...upgrade, targetTier: 3 });
  assert.equal(tab.getMessage('weapon_upgrade_result').reason, 'invalid_tier');
  tab.send(upgrade);
  assert.equal(tab.getMessage('weapon_upgrade_result').cost, 12);
  assert.equal(readDisk().profiles.EXPLORER.inventory.coal, 28);
  assert.equal(readDisk().profiles.EXPLORER.inventory.iron, 28);

  tab.end();
  restart();
  const resumed = connect('Explorer', saveSession);
  resumed.send(upgrade);
  assert.equal(resumed.getMessage('weapon_upgrade_result').ok, true);
  assert.equal(readDisk().profiles.EXPLORER.inventory.coal, 28);
  resumed.send({
    ...upgrade, requestId: 'weapon-3', targetTier: 3, saveSequence: 3,
    inventory: { ...upgrade.inventory, coal: 28, iron: 28 }
  });
  assert.equal(resumed.getMessage('weapon_upgrade_result').cost, 18);
  assert.equal(beacon({ ...upgrade, saveSequence: 2 }), 204);
  assert.equal(readDisk().profiles.EXPLORER.inventory.coal, 10);
  assert.equal(readDisk().profiles.EXPLORER.inventory.iron, 10);
  save(resumed, {
    name: 'Explorer', saveSession, saveSequence: 4,
    inventory: { coal: 10, iron: 10 }, isWeaponAwakened: true
  });
  const saved = readDisk().profiles.EXPLORER;
  assert.equal(saved.weaponTier, 3);
  assert.deepEqual(saved.hotbar, upgrade.hotbar);
  assert.deepEqual([saved.inventory.grass, saved.inventory.leaves, saved.inventory.snow], [4, 5, 6]);
});

test('an unsuccessful weapon upgrade leaves both materials and the tier available for retry', (t) => {
  const { connect, readDisk, saveDir } = setup(t);
  const tab = connect('Explorer');
  const { saveSession } = tab.getMessage('init');
  const inventory = { coal: 6, iron: 6 };
  save(tab, { name: 'Explorer', saveSession, saveSequence: 1, inventory });
  const request = {
    type: 'weapon_upgrade', requestId: 'weapon-1', targetTier: 1,
    name: 'Explorer', saveSession, saveSequence: 2, inventory
  };
  tab.send({ ...request, inventory: { coal: 6, iron: 5 } });
  assert.equal(tab.getMessage('weapon_upgrade_result').reason, 'insufficient_materials');
  const backup = saveDir + '-backup';
  renameSync(saveDir, backup);
  try {
    writeFileSync(saveDir, '');
    tab.send(request);
    assert.equal(tab.getMessage('weapon_upgrade_result').reason, 'save_failed');
  } finally {
    rmSync(saveDir, { force: true });
    renameSync(backup, saveDir);
  }
  const before = readDisk().profiles.EXPLORER;
  assert.equal(before.weaponTier, 0);
  assert.equal(before.inventory.coal, 6);
  tab.send(request);
  assert.equal(tab.getMessage('weapon_upgrade_result').ok, true);
  const after = readDisk().profiles.EXPLORER;
  assert.equal(after.weaponTier, 1);
  assert.equal(after.inventory.coal, 0);
  assert.equal(after.inventory.iron, 0);
});

test('teammates receive the actual held item and the server-certified weapon tier', (t) => {
  const { connect } = setup(t);
  const host = connect('Host');
  const guest = connect('Guest');
  const { saveSession } = guest.getMessage('init');
  save(guest, { name: 'Guest', saveSession, saveSequence: 1, inventory: { coal: 12, iron: 12 }, isWeaponAwakened: true });
  guest.send({ type: 'player_update', slot: 1, heldItemKey: 'grass' });
  assert.equal(host.getMessage('player_state').player.heldItemKey, 'grass');
  guest.send({ type: 'player_update', slot: 1, heldItemKey: 'snow' });
  assert.equal(host.getMessage('player_state').player.heldItemKey, 'snow');
  guest.send({ type: 'player_update', slot: 1, heldItemKey: null });
  assert.equal(host.getMessage('player_state').player.heldItemKey, null);
  guest.send({ type: 'mob_damage', mobId: 'mob-1', weapon: 'slot9', weaponTier: 3 });
  assert.equal(host.getMessage('mob_damage'), undefined);

  guest.send({
    type: 'weapon_upgrade', requestId: 'weapon-2', targetTier: 2,
    name: 'Guest', saveSession, saveSequence: 2, inventory: { coal: 12, iron: 12 }
  });
  guest.send({ type: 'player_update', slot: 9, heldItemKey: null, weaponTier: 3 });
  assert.equal(host.getMessage('player_state').player.weaponTier, 2);
  guest.send({ type: 'mob_damage', mobId: 'mob-1', weapon: 'slot9', weaponTier: 3, damage: 1, knockback: 0 });
  const attack = host.getMessage('mob_damage');
  assert.equal(attack.weaponTier, 2);
  assert.equal(attack.damage, 52);
  assert.equal(attack.knockback, 18);
  assert.equal(attack.attackerProfileKey, 'GUEST');
  guest.send({ type: 'mob_damage', mobId: 'mob-1', damage: 30, weaponTier: 3 });
  assert.equal(Object.hasOwn(host.getMessage('mob_damage'), 'weaponTier'), false);
});

test('a burn kill after host handoff credits the disconnected attacker profile', (t) => {
  const { connect } = setup(t);
  const host = connect('Host');
  const nextHost = connect('Witness');
  const guest = connect('Guest');
  const { selfId, saveSession } = guest.getMessage('init');
  save(guest, { name: 'Guest', saveSession, saveSequence: 1, weaponTier: 3 });
  host.send({ type: 'mobs_sync', mobs: [{
    mobId: 'mob-1', weaponBurn: { attacker: { attackerId: selfId, attackerProfileKey: 'GUEST' } }
  }] });
  const burn = nextHost.getMessage('mobs_sync').mobs[0].weaponBurn;
  guest.end();
  host.end();
  const kill = {
    type: 'mob_killed', mobId: 'mob-1', typeKey: 'patrolZombie', ...burn.attacker
  };
  nextHost.send(kill);
  nextHost.send(kill);
  const returning = connect('Guest', saveSession).getMessage('init');
  assert.equal(returning.feiyu.personalScore, 30);
  assert.equal(returning.sharedScore.kills, 1);
});

test('fist ownership survives rejoin and restart, while same-cell replacement invalidates old swings', (t) => {
  const { connect, restart, readDisk } = setup(t);
  const host = connect('Host');
  let hyf = connect('HYF');
  const alias = connect('Wukong');
  const position = { x: 42, y: 20, z: 42 };
  const batch = { type: 'block_changes', writerId: 'f'.repeat(32), sequence: 1,
    edits: [{ ...position, blockId: 20 }] };
  hyf.send(batch);
  const first = host.getMessage('fist_state').block.fist;
  function swing(client, epoch, sequence) {
    client.send({ type: 'player_update', x: 42, y: 20, z: 39, slot: 9, yaw: 0, pitch: 0,
      swingSeq: sequence, hp: 40, maxHp: 100 });
    client.send({ type: 'fist_claim', ...position, epoch, swingSeq: sequence });
  }
  function confirm() {
    const check = host.getMessage('fist_claim_check');
    host.send({ type: 'fist_claim_result', id: check.id, targetId: check.targetId, ok: true });
  }
  swing(alias, first.epoch, 1);
  assert.equal(host.getMessage('fist_claim_check'), undefined);
  alias.end();
  swing(hyf, first.epoch, 1);
  confirm();
  const binding = host.getMessage('fist_state').block.fist;
  assert.equal(binding.ownerKey, 'HYF');

  hyf.send(batch); // A transport retry must not clear ownership.
  assert.deepEqual(host.getMessage('fist_state').block.fist, binding);
  const token = hyf.getMessage('init').saveSession;
  hyf.end();
  hyf = connect('HYF', token);
  assert.deepEqual(hyf.getMessage('init').blocks.find((block) => block.blockId === 20).fist, binding);
  const hb = connect('HB');
  swing(hb, first.epoch, 1);
  confirm();
  const transferred = host.getMessage('fist_state').block.fist;
  assert.equal(transferred.ownerKey, 'HB');
  assert.equal(transferred.epoch, first.epoch);
  swing(hb, first.epoch, 2);
  confirm();
  assert.deepEqual(host.getMessage('fist_state').block.fist, transferred);

  const kill = { type: 'mob_killed', mobId: 'fist-zombie', typeKey: 'patrolZombie',
    fist: { key: '42,20,42', claimId: transferred.claimId } };
  host.end();
  assert.equal(hyf.getMessage('host_change').hostId, hyf.getMessage('init').selfId);
  hyf.send({ type: 'player_update', isActive: true, slot: 0 });
  hyf.send({ type: 'mob_assist_hit', mobId: kill.mobId, ownerKey: 'HYF', source: 'slot0' });
  hyf.send(kill);
  hyf.send(kill);
  const heal = hb.getMessage('mob_killed');
  assert.equal(heal.fistHealedPlayerId, hb.getMessage('init').selfId);
  assert.equal(heal.fistHeal, 6);
  assert.equal(heal.healOnKill, 0);
  assert.equal(hb.getMessage('feiyu_state').personalScore, 30);
  assert.equal(hb.getMessage('mob_assist_awarded'), undefined);
  assert.equal(hyf.getMessage('feiyu_state').personalScore, 3);
  assert.equal(hyf.getMessage('mob_assist_awarded').points, 3);
  assert.equal(hyf.received.filter((msg) => msg.type === 'mob_killed').length, 1);

  hb.send({ type: 'player_update', hp: 0, maxHp: 100, isDead: true });
  hyf.send({ ...kill, mobId: 'fist-while-downed' });
  assert.equal(hb.getMessage('mob_killed').fistHeal, 0);
  assert.equal(hb.getMessage('feiyu_state').personalScore, 60);

  hb.send({ type: 'player_update', hp: 98, maxHp: 100, isDead: false });
  hyf.send({ ...kill, mobId: 'fist-near-full-health' });
  hb.send({ type: 'player_update' });
  assert.equal(hyf.getMessage('player_state').player.hp, 100);
  assert.equal(hb.getMessage('feiyu_state').personalScore, 90);

  hyf.send({ type: 'mob_killed', mobId: 'normal-kill', typeKey: 'patrolZombie',
    attackerId: hyf.getMessage('init').selfId });
  assert.equal(hb.getMessage('mob_killed').healOnKill, 6);
  assert.equal(hb.getMessage('mob_killed').fistOwnerKey, undefined);

  hyf.send({ ...batch, sequence: 2 }); // The outbox merged remove and replace.
  const fresh = hb.getMessage('fist_state').block.fist;
  assert.notEqual(fresh.epoch, first.epoch);
  assert.equal(fresh.ownerKey, undefined);
  swing(hb, first.epoch, 3);
  assert.equal(hyf.getMessage('fist_claim_check'), undefined);
  swing(hb, fresh.epoch, 4);
  const check = hyf.getMessage('fist_claim_check');
  hyf.send({ type: 'fist_claim_result', id: check.id, targetId: check.targetId, ok: true });
  const hbToken = hb.getMessage('init').saveSession;
  assert.deepEqual(readDisk().blocks.find((block) => block[3] === 20).at(-1), { ownerKey: 'HB' });
  restart();
  const reopened = connect('HB', hbToken).getMessage('init');
  assert.equal(reopened.blocks.find((block) => block.blockId === 20).fist.ownerKey, 'HB');
  assert.equal(reopened.feiyu.personalScore, 90);
});

test('assist awards use server-confirmed active weapon hits and preserve the normal kill reward', (t) => {
  const { connect, readDisk } = setup(t);
  const host = connect('Host');
  const helper = connect('Helper');
  const watcher = connect('Watcher');
  const mobId = 'joint-defense';
  helper.send({ type: 'player_update', isActive: true, slot: 0 });
  helper.send({ type: 'mob_damage', mobId, weapon: 'slot0', damage: 15, knockback: 6 });
  assert.equal(host.getMessage('mob_damage').assistSource, 'slot0');
  helper.send({ type: 'mob_damage', mobId, damage: 40, knockback: 12 });
  assert.equal(host.getMessage('mob_damage').assistSource, undefined);

  watcher.send({ type: 'mob_assist_hit', mobId, ownerKey: 'WATCHER', source: 'slot0' });
  host.send({ type: 'mob_assist_hit', mobId, ownerKey: 'WATCHER', source: 'slot0' });
  host.send({ type: 'mob_assist_hit', mobId, ownerKey: 'WATCHER', source: 'fist' });
  host.send({ type: 'mob_assist_hit', mobId, ownerKey: 'HELPER', source: 'slot0' });
  host.send({ type: 'mob_assist_hit', mobId, ownerKey: 'HELPER', source: 'slot0' });
  const death = {
    type: 'mob_killed', mobId, typeKey: 'patrolZombie', attackerId: host.getMessage('init').selfId
  };
  host.send(death);
  host.send(death);
  assert.deepEqual(readDisk().personalScores, { HOST: 30, HELPER: 3 });
  assert.deepEqual(readDisk().sharedScore, { kills: 1, score: 30 });
  assert.ok(readDisk().scoredMobIds.includes(mobId));
  assert.equal(helper.getMessage('mob_killed').healOnKill, 6);
  assert.deepEqual(helper.received.filter(({ type }) => type === 'mob_assist_awarded'), [{
    type: 'mob_assist_awarded', mobId, points: 3
  }]);
  assert.equal(host.getMessage('mob_assist_awarded'), undefined);
  assert.equal(watcher.getMessage('mob_assist_awarded'), undefined);
});

test('a confirmed burn assist survives host handoff, a disconnected helper, failure, and replay', (t) => {
  const { connect, saveDir, readDisk, restart } = setup(t);
  const firstHost = connect('Host');
  const finisher = connect('Finisher');
  const helper = connect('Fire');
  const { saveSession: token } = helper.getMessage('init');
  save(helper, { name: 'Fire', saveSession: token, saveSequence: 1, weaponTier: 3 });
  const mobId = 'handoff-assist';
  helper.end();
  firstHost.send({ type: 'mob_assist_hit', mobId, ownerKey: 'FIRE', source: 'burn' });
  firstHost.end();
  const attackerId = finisher.getMessage('init').selfId;
  assert.equal(finisher.getMessage('host_change').hostId, attackerId);

  const kill = { type: 'mob_killed', mobId, typeKey: 'patrolZombie', attackerId };
  const backup = saveDir + '-before-failure';
  renameSync(saveDir, backup);
  try {
    writeFileSync(saveDir, 'blocked');
    finisher.send(kill);
    assert.equal(finisher.getMessage('mob_killed'), undefined);
    assert.equal(finisher.getMessage('feiyu_state').personalScore, 0);
  } finally {
    rmSync(saveDir, { force: true });
    renameSync(backup, saveDir);
  }

  finisher.send(kill);
  finisher.send(kill);
  assert.equal(finisher.received.filter(({ type }) => type === 'mob_killed').length, 1);
  assert.deepEqual(readDisk().personalScores, { FINISHER: 30, FIRE: 3 });
  assert.ok(readDisk().scoredMobIds.includes(mobId));
  const returned = connect('Fire', token);
  assert.equal(returned.getMessage('init').feiyu.personalScore, 3);

  restart();
  const newHost = connect('Finisher');
  newHost.send({ ...kill, attackerId: newHost.getMessage('init').selfId });
  assert.equal(newHost.getMessage('mob_killed'), undefined);
  assert.equal(newHost.getMessage('init').feiyu.personalScore, 30);
});

test('a night vanguard is granted to the room host at most once per night across election and reload', (t) => {
  const { connect, restart } = setup(t);
  const host = connect('Host');
  const guest = connect('Guest');
  host.send({ type:'time_sync', timeOfDay:0.60, dayCount:2 });
  guest.send({ type:'night_vanguard', dayCount:2 });
  assert.equal(guest.getMessage('night_vanguard_grant'), undefined);
  host.send({ type:'night_vanguard', dayCount:2 });
  host.send({ type:'night_vanguard', dayCount:2 });
  assert.equal(host.received.filter(({type}) => type === 'night_vanguard_grant').length, 1);

  host.end();
  guest.send({ type:'night_vanguard', dayCount:2 });
  assert.equal(guest.getMessage('night_vanguard_grant'), undefined);
  guest.end();
  restart();
  const resumed = connect('Guest');
  assert.equal(resumed.getMessage('init').dayNight.vanguardDay, 2);
  resumed.send({ type:'night_vanguard', dayCount:2 });
  assert.equal(resumed.getMessage('night_vanguard_grant'), undefined);
  resumed.send({ type:'time_sync', timeOfDay:0.60, dayCount:3 });
  resumed.send({ type:'night_vanguard', dayCount:3 });
  assert.equal(resumed.getMessage('night_vanguard_grant')?.dayCount, 3);
});
