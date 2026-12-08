import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  FEIYU_BATTLE_DURATION_MS,
  FEIYU_MAX_HP,
  FEIYU_RESPAWN_DELAY_MS,
  expireFeiyuMode,
  harmFeiyu,
  purchaseFeiyuMode,
  summonFeiyu
} from '../scripts/feiyuState.js';
import { attachMultiplayerWebSocket } from '../scripts/server/mpServerPlugin.js';

const playerPose = { x: 32, y: 12.25, z: 32, yaw: 0, slot: 9, isActive: true };
const companionPosition = { x: 32, y: 10.5, z: 34.5 };

class RoomSocket extends EventEmitter {
  writable = true;
  messages = [];

  setNoDelay() {}

  write(frame) {
    if (!Buffer.isBuffer(frame) || frame[0] !== 0x81) return;
    const length = frame[1] & 0x7f;
    const headerSize = length < 126 ? 2 : length === 126 ? 4 : 10;
    this.messages.push(JSON.parse(frame.subarray(headerSize).toString('utf8')));
    this.emit('received');
  }

  send(type, fields = {}) {
    const payload = Buffer.from(JSON.stringify({ type, ...fields }));
    const header = payload.length < 126
      ? Buffer.from([0x81, payload.length])
      : Buffer.from([0x81, 126, payload.length >> 8, payload.length & 0xff]);
    this.emit('data', Buffer.concat([header, payload]));
  }

  last(type) {
    return this.messages.findLast((message) => message.type === type);
  }

  close() {
    this.writable = false;
    this.emit('close');
  }
}

function setupRoom(t, saved = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mc-feiyu-room-'));
  const saveDir = join(dir, 'saves');
  const savePath = join(saveDir, 'room_feiyu-test.json');
  mkdirSync(saveDir);
  writeFileSync(savePath, JSON.stringify(saved));
  let server;
  let connections = [];
  function close() {
    for (const socket of connections) socket.close();
    connections = [];
    server?.emit('close');
  }
  function restart() {
    close();
    server = new EventEmitter();
    attachMultiplayerWebSocket(server, { saveDir });
  }
  restart();
  t.after(() => {
    close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    dir, saveDir, restart,
    read: () => JSON.parse(readFileSync(savePath, 'utf8')),
    connect(name, saveSession) {
      const socket = new RoomSocket();
      connections.push(socket);
      server.emit('upgrade', {
        url: '/mp-ws?room=feiyu-test',
        headers: { 'sec-websocket-key': 'test' }
      }, socket, Buffer.alloc(0));
      socket.send('join', { name, saveSession, retrySafeSaveSessions: true, profileSaveSessions: true, ...playerPose });
      socket.send('player_update', playerPose);
      return socket;
    }
  };
}

function acceptFeiyuPlacement(host, check = host.last('feiyu_summon_check')) {
  const { targetId, requestId } = check;
  host.send('feiyu_summon_check_result', { targetId, requestId, position: companionPosition, yaw: Math.PI });
}

function summon(host, owner) {
  owner.send('feiyu_summon', { requestId: 'summon' });
  assert.equal(host.last('feiyu_summon_check').targetId, owner.last('init').selfId);
  acceptFeiyuPlacement(host);
  assert.equal(owner.last('feiyu_result').ok, true);
}

test('Feiyu modes time out and a dead companion revives at full HP only after one minute', () => {
  const buddy = summonFeiyu(null, companionPosition, Math.PI, 1_000);
  assert.deepEqual(purchaseFeiyuMode(buddy, 149, 'battle', 1_000), { ok: false, reason: 'insufficient_points' });
  const { companion: battle, balance } = purchaseFeiyuMode(buddy, 400, 'battle', 1_000);
  assert.equal(balance, 250);
  assert.equal(battle.battleEndsAt, 1_000 + FEIYU_BATTLE_DURATION_MS);
  const moved = summonFeiyu(harmFeiyu(battle, 10), { x: 33, y: 10.5, z: 34.5 }, 0, 2_000);
  assert.equal(moved.hp, 90);
  assert.equal(moved.battleEndsAt, battle.battleEndsAt);
  assert.equal(expireFeiyuMode(battle, battle.battleEndsAt).mode, 'idle');

  const { companion: defense } = purchaseFeiyuMode(battle, balance, 'defense', 3_000);
  assert.equal(expireFeiyuMode(defense, 4_000_000).mode, 'defense');
  const down = harmFeiyu(defense, FEIYU_MAX_HP, 4_000);
  assert.equal(down.hp, 0);
  assert.equal(down.respawnAt, 4_000 + FEIYU_RESPAWN_DELAY_MS);
  assert.equal(summonFeiyu(down, companionPosition, 0, down.respawnAt - 1), null);
  const revived = summonFeiyu(down, companionPosition, 0, down.respawnAt);
  assert.equal(revived.hp, FEIYU_MAX_HP);
  assert.equal(revived.mode, 'idle');
});

test('guest animal clicks are checked by the host once and remain on the requested floor', (t) => {
  const room = setupRoom(t);
  const host = room.connect('Host');
  const guest = room.connect('Guest');
  const targetId = guest.last('init').selfId;
  const candidate = { typeKey: 'pig', x: 32, y: 10.5, z: 35.5 };
  guest.send('animal_spawn_request', { requestId: 'first' });
  guest.send('animal_spawn_request', { requestId: 'second' });
  assert.deepEqual(host.messages.filter(({ type }) => type === 'animal_spawn_check').map(({ requestId }) => requestId),
    ['first', 'second']);

  guest.send('animal_spawn_check_result', { requestId: 'first', targetId, animal: candidate });
  assert.equal(guest.last('animal_spawn_result'), undefined);
  host.send('animal_spawn_check_result', { requestId: 'first', targetId, animal: { ...candidate, y: 11.5 } });
  assert.equal(guest.last('animal_spawn_result').reason, 'no_space');
  host.send('animal_spawn_check_result', { requestId: 'second', targetId, animal: candidate });
  assert.equal(guest.last('animal_spawn_result').ok, true);
  host.send('animal_spawn_check_result', { requestId: 'second', targetId, animal: candidate });
  guest.send('animal_spawn_request', { requestId: 'second' });
  assert.equal(host.last('wildlife_state').wildlife.animals.length, 1);
  assert.equal(guest.last('wildlife_state').wildlife.animals[0].y, 10.5);
});

test('an ordinary summoned Feiyu follows her owner on both sides of the room', (t) => {
  const room = setupRoom(t);
  const host = room.connect('Host');
  const guest = room.connect('Guest');
  summon(host, guest);
  assert.equal(host.last('feiyu_state').companions[0].mode, 'idle');
  const pose = { ownerKey: 'GUEST', position: { ...companionPosition, z: 35 }, yaw: Math.PI / 2 };
  host.send('feiyu_motion', { companions: [pose] });
  assert.deepEqual(guest.last('feiyu_motion').companions, [pose]);
  guest.send('feiyu_motion', { companions: [{ ...pose, position: { ...pose.position, z: 44 } }] });
  guest.send('request_sync');
  assert.deepEqual(guest.last('sync_snapshot').feiyu.companions[0].position, pose.position);
  assert.equal(guest.last('sync_snapshot').feiyu.companions[0].mode, 'idle');
});

test('legacy kill messages can advance the team score once without granting personal points', (t) => {
  const room = setupRoom(t, { sharedScore: { kills: 3, score: 90 } });
  const host = room.connect('LegacyHost');
  const guest = room.connect('Guest');
  const oldMessage = { mobName: '亡灵巡逻兵', attackerName: 'Guest', kills: 4, score: 120 };
  host.send('mob_killed', { ...oldMessage, score: 10000 });
  assert.equal(guest.last('mob_killed'), undefined);
  host.send('mob_killed', oldMessage);
  host.send('mob_killed', oldMessage);
  assert.equal(guest.messages.filter(({ type }) => type === 'mob_killed').length, 1);
  assert.equal(guest.last('mob_killed').score, 120);
  assert.equal(guest.last('mob_killed').scoreValue, 30);
  guest.send('request_sync');
  assert.equal(guest.last('sync_snapshot').feiyu.personalScore, 0);
  assert.equal(guest.last('sync_snapshot').sharedScore.score, 120);
});

test('room gives only the killer personal points and atomically persists Feiyu purchases', (t) => {
  const room = setupRoom(t, { sharedScore: { kills: 18, score: 1400 } });
  const host = room.connect('Host');
  const guest = room.connect('Guest');
  const attackerId = guest.last('init').selfId;
  const saveSession = guest.last('init').saveSession;
  assert.equal(guest.last('init').sharedScore.score, 1400);
  assert.equal(guest.last('init').feiyu.personalScore, 0);
  guest.send('mob_killed', { mobId: 'untrusted', typeKey: 'castleKing', attackerId });
  const kill = { mobId: 'boss-1', typeKey: 'castleKing', attackerId, scoreValue: 1_000_000 };
  host.send('mob_killed', kill);
  host.send('mob_killed', kill);
  assert.equal(guest.last('mob_killed').score, 1700);
  assert.equal(guest.last('feiyu_state').personalScore, 300);
  assert.equal(host.last('feiyu_state').personalScore, 0);
  summon(host, guest);

  const backup = join(room.dir, 'old-saves');
  renameSync(room.saveDir, backup);
  writeFileSync(room.saveDir, 'simulate a save error');
  const purchase = { requestId: 'battle-1', mode: 'battle' };
  guest.send('feiyu_purchase', purchase);
  assert.equal(guest.last('feiyu_result').reason, 'save_failed');
  guest.send('request_sync');
  assert.equal(guest.last('sync_snapshot').feiyu.personalScore, 300);
  assert.equal(guest.last('sync_snapshot').feiyu.companions[0].mode, 'idle');
  rmSync(room.saveDir);
  renameSync(backup, room.saveDir);

  guest.send('feiyu_purchase', purchase);
  guest.send('feiyu_purchase', purchase);
  assert.equal(guest.last('feiyu_result').ok, true);
  assert.equal(room.read().personalScores.GUEST, 150);
  assert.equal(room.read().feiyuCompanions.GUEST.mode, 'battle');
  room.restart();
  const rejoined = room.connect('Guest', saveSession);
  assert.equal(rejoined.last('init').feiyu.personalScore, 150);
  rejoined.send('feiyu_purchase', purchase);
  assert.equal(rejoined.last('feiyu_result').ok, true);
  assert.equal(room.read().personalScores.GUEST, 150);
});

test('defense absorbs lethal damage for its owner and keeps each arrow distinct', (t) => {
  const room = setupRoom(t, { personalScores: { GUEST: 240 } });
  const host = room.connect('Host');
  const guest = room.connect('Guest');
  summon(host, guest);
  guest.send('feiyu_purchase', { requestId: 'guard-1', mode: 'defense' });
  assert.equal(guest.last('feiyu_state').personalScore, 0);
  const guarded = { targetId: guest.last('init').selfId, damage: 100, feiyuCanGuard: true, volleyId: 'volley-1', arrowIndex: 0 };
  host.send('player_damaged_by_mob', guarded);
  assert.equal(guest.last('player_damaged_by_mob'), undefined);
  assert.equal(room.read().feiyuCompanions.GUEST.hp, 0);
  host.send('player_damaged_by_mob', guarded);
  assert.equal(guest.last('player_damaged_by_mob'), undefined);
  host.send('player_damaged_by_mob', { ...guarded, damage: 5, arrowIndex: 1 });
  assert.equal(guest.last('player_damaged_by_mob').damage, 5);
  assert.equal(guest.last('player_damaged_by_mob').arrowIndex, 1);
  guest.send('feiyu_summon', { requestId: 'while-dead' });
  assert.equal(guest.last('feiyu_result').reason, 'cooldown');

  host.close();
  assert.equal(guest.last('host_change').hostId, guest.last('init').selfId);
  assert.equal(guest.last('feiyu_state').companions[0].respawnAt, room.read().feiyuCompanions.GUEST.respawnAt);
});

test('a reconnecting owner with a finished cooldown revives the saved companion safely', async (t) => {
  const dead = harmFeiyu(summonFeiyu(null, companionPosition, Math.PI), 100, Date.now() - 61_000);
  const room = setupRoom(t, { feiyuCompanions: { GUEST: dead } });
  const host = room.connect('Host');
  assert.deepEqual(host.last('init').feiyu.companions, []);
  const guest = room.connect('Guest');
  assert.equal(guest.last('init').feiyu.companions[0].hp, 0);

  const request = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Feiyu respawn placement was not requested')), 2_000);
    const onMessage = () => {
      const check = host.last('feiyu_summon_check');
      if (!check) return;
      clearTimeout(timeout);
      host.off('received', onMessage);
      resolve(check);
    };
    host.on('received', onMessage);
    onMessage();
  });
  assert.match(request.requestId, /^respawn-/);
  acceptFeiyuPlacement(host, request);
  assert.equal(room.read().feiyuCompanions.GUEST.hp, FEIYU_MAX_HP);
  assert.equal(guest.last('feiyu_state').companions[0].mode, 'idle');
});
