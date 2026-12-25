import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { attachMultiplayerWebSocket } from './roomFixture.js';

async function startRoom(t, profiles = {}) {
  const saveDir = await mkdtemp(join(tmpdir(), 'mc-bow-room-'));
  const save = join(saveDir, 'room_bow_test.json');
  await writeFile(save, JSON.stringify({
    personalScores: { GUEST: 127, SMALL: 8, HOST: 2 },
    profiles: { HOST: { inventory: { tree: 8, stone: 8 } }, ...profiles },
  }));
  const closed = new Set();
  const connections = new Set();
  let server;
  let address;
  let clockAdvance = 0;
  const now = () => Date.now() + clockAdvance;
  const start = async () => {
    server = createServer();
    attachMultiplayerWebSocket(server, { saveDir, combatNow: now });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    address = `ws://127.0.0.1:${server.address().port}/mp-ws?room=bow_test`;
  };
  const close = async (socket) => {
    if (closed.has(socket)) return;
    closed.add(socket);
    if (socket.readyState > 1) return;
    await new Promise(resolve => { socket.addEventListener('close', resolve, { once: true }); socket.close(); });
  };
  const stop = async () => {
    await Promise.all([...connections].map(close));
    if (server?.listening) await new Promise(resolve => server.close(resolve));
  };
  t.after(async () => { await stop(); await rm(saveDir, { recursive: true, force: true }); });
  await start();

  async function connect(name, { token, legacy = false, crouch = false } = {}) {
    const socket = new WebSocket(address);
    connections.add(socket);
    const inbox = [];
    const send = (type, fields = {}) => socket.send(JSON.stringify({ ...fields, type }));
    socket.addEventListener('message', ({ data }) => inbox.push(JSON.parse(data)));
    await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }));
    send('join', { name, saveSession: token, profileSaveSessions: true,
      retrySafeSaveSessions: true, combatSupported: !legacy, crouchSupported: crouch, signsSupported: !legacy });
    let cursor = 0;
    const next = async (type, predicate = () => true, timeout = 2200) => {
      const deadline = Date.now() + timeout;
      while (Date.now() < deadline) {
        const index = inbox.findIndex((msg, i) => i >= cursor && msg.type === type && predicate(msg));
        if (index !== -1) {
          cursor = index + 1;
          return inbox[index];
        }
        await delay(8);
      }
      assert.fail(`${name} timed out waiting for ${type}: ${JSON.stringify(inbox.slice(-6))}`);
    };
    const init = await next('init');
    let version = init.combat?.version;
    let hp = init.combat?.hp ?? 100;
    let craftCount = init.savedProfile?.arrowCraftCount ?? 0;
    const state = async (predicate) => {
      const msg = await next('combat_state', predicate);
      ({ version, hp } = msg);
      return msg;
    };
    const pose = (x, z, fields = {}) => send('player_update', {
      x, y: 40, z, yaw: 0, pitch: 0, slot: 10, hp, combatVersion: version, isActive: true, isDead: false, ...fields
    });
    const toggle = (enabled) => {
      send('combat_toggle', { enabled });
      return next('combat_toggle', msg => msg.enabled === enabled);
    };
    const action = async (verb, id, sequence, inventory = {}, snapshotCraftCount = craftCount) => {
      send(`bow_${verb}`, {
        id, name, saveSequence: sequence, saveSession: init.saveSession, combatVersion: version, health: hp, inventory,
        arrowCraftCount: snapshotCraftCount
      });
      const result = await next('bow_result', msg => msg.id === id);
      craftCount = result.craftCount ?? craftCount;
      return result;
    };
    return { init, send, next, state, pose, toggle, action, inbox, close: () => close(socket) };
  }
  const failWrites = async (operation) => {
    const prior = save + '.backup';
    await rename(save, prior);
    await mkdir(save);
    try { return await operation(); }
    finally { await rm(save, { recursive: true, force: true }); await rename(prior, save); }
  };
  return {
    connect, failWrites, charge: () => { clockAdvance += 1100; },
    read: async () => JSON.parse(await readFile(save, 'utf8')),
    restart: async () => { await stop(); await start(); }
  };
}

test('potions conceal an attacker through melee and bow hits and boost direct damage in the room', async t => {
  const room = await startRoom(t, { HOST: { inventory: { arrow: 1 } } });
  const host = await room.connect('Host');
  const guest = await room.connect('Guest');
  const until = Date.now() + 60000;
  host.send('save_progress', {
    name: 'Host', saveSession: host.init.saveSession, saveSequence: 1, manual: true,
    potionEffects: { invisibilityPotion: until, attackPotion: until }
  });
  assert.ok((await host.next('save_ack')).ok);
  await host.toggle(true);
  guest.pose(401, 403);
  host.pose(401, 401, { slot: 9, pitch: -0.2, swingSeq: 1 });
  await guest.next('player_state', msg => msg.player.isInvisible && msg.player.swingSeq === 1);
  host.send('combat_melee');
  assert.equal((await guest.state()).hp, 64);
  guest.pose(401, 406);
  host.pose(401, 400);
  host.send('bow_start');
  await delay(50);
  room.charge();
  assert.equal((await host.action('fire', 'boost-shot', 2)).arrows, 0);
  assert.equal((await guest.state()).hp, 40);
  host.pose(401, 400, { swingSeq: 2 });
  assert.equal((await guest.next('player_state', msg => msg.player.swingSeq === 2)).player.isInvisible, true);
  host.pose(401, 400, { hp: 0, isDead: true });
  assert.equal((await guest.next('player_state', msg => msg.player.isDead)).player.isInvisible, false);
  host.pose(401, 400, { hp: 100 });
  assert.equal((await guest.next('player_state', msg => !msg.player.isDead)).player.isInvisible, false);
});

test('a stationary invisible guest reappears without submitting another pose', async t => {
  const room = await startRoom(t);
  const host = await room.connect('Host');
  const guest = await room.connect('Guest');
  guest.send('save_progress', { name: 'Guest', saveSession: guest.init.saveSession, saveSequence: 1,
    manual: true, potionEffects: { invisibilityPotion: Date.now() + 500 } });
  const guestPose = msg => msg.player.id === guest.init.selfId;
  await host.next('player_state', msg => guestPose(msg) && msg.player.isInvisible);
  await host.next('player_state', msg => guestPose(msg) && !msg.player.isInvisible);
});

test('late and returning observers see crouch persist across stationary potion expiry', async t => {
  const room = await startRoom(t);
  const host = await room.connect('Host', { crouch: true });
  const observer = await room.connect('Guest');
  const fromHost = msg => msg.player.id === host.init.selfId;
  host.pose(401, 403, { isCrouching: true });
  await observer.next('player_state', msg => fromHost(msg) && msg.player.isCrouching);
  host.send('save_progress', { name: 'Host', saveSession: host.init.saveSession, saveSequence: 1,
    manual: true, potionEffects: { invisibilityPotion: Date.now() + 1200 } });
  await observer.next('player_state', msg => fromHost(msg) && msg.player.isInvisible);
  const late = await room.connect('Small');
  const snapshot = client => client.init.players.find(p => p.id === host.init.selfId);
  assert.equal(snapshot(late).isCrouching, true);
  assert.equal(snapshot(late).isInvisible, true);
  await late.close();
  const expired = await observer.next('player_state', msg => fromHost(msg) && !msg.player.isInvisible, 4000);
  assert.equal(expired.player.isCrouching, true);
  const returning = await room.connect('Small', { token: late.init.saveSession });
  assert.equal(snapshot(returning).isCrouching, true);
  assert.equal(snapshot(returning).isInvisible, false);
  host.pose(401, 403, { isCrouching: false });
  await returning.next('player_state', msg => fromHost(msg) && !msg.player.isCrouching);
});

test('guest melee against monsters uses the saved potion, never a boost flag in the hit request', async t => {
  const room = await startRoom(t);
  const host = await room.connect('Host');
  const guest = await room.connect('Guest');
  const hit = async (slot, id) => {
    guest.pose(401, 403, { slot });
    guest.send('mob_damage', { mobId: id, weapon: 'slot' + slot, attackBoosted: true, damage: 900 });
    return host.next('mob_damage', msg => msg.mobId === id);
  };
  assert.equal((await hit(9, 'normal')).damage, 30);
  guest.send('save_progress', { name: 'Guest', saveSession: guest.init.saveSession, saveSequence: 1,
    manual: true, potionEffects: { attackPotion: Date.now() + 60000 } });
  assert.ok((await guest.next('save_ack')).ok);
  const boosted = await hit(9, 'boosted');
  assert.equal(boosted.damage, 36);
  assert.equal(boosted.attackBoosted, true);
  assert.equal((await hit(0, 'pickaxe')).damage, 18);
  guest.send('save_progress', { name: 'Guest', saveSession: guest.init.saveSession, saveSequence: 2,
    manual: true, potionEffects: { attackPotion: Date.now() - 1 } });
  assert.ok((await guest.next('save_ack')).ok);
  assert.equal((await hit(9, 'expired')).damage, 30);
});

test('bow upgrades persist independently, speed up the shot and burn a teammate four times', async t => {
  const room = await startRoom(t, { HOST: { inventory: { arrow: 1, coal: 36, iron: 36 } } });
  const host = await room.connect('Host');
  const guest = await room.connect('Guest');
  let stock = 36;
  const upgrade = async (tier, amount) => {
    const requestId = 'bow-upgrade-' + tier;
    host.send('weapon_upgrade', {
      requestId, targetTier: tier, bow: true, name: 'Host', inventory: { coal: amount, iron: amount },
      saveSequence: tier, saveSession: host.init.saveSession
    });
    return host.next('weapon_upgrade_result', msg => msg.requestId === requestId);
  };
  for (const tier of [1, 2, 3]) {
    assert.equal((await upgrade(tier, stock)).cost, tier * 6);
    assert.equal((await upgrade(tier, stock)).ok, true);
    stock -= tier * 6;
    const profile = (await room.read()).profiles.HOST;
    assert.equal(profile.bowTier, tier);
    assert.equal(profile.weaponTier, 0);
    assert.equal(profile.inventory.coal, stock);
    assert.equal(profile.inventory.iron, stock);
  }
  assert.equal((await upgrade(4, 50)).reason, 'invalid_tier');
  guest.pose(401, 406);
  host.pose(401, 400);
  await host.toggle(true);
  host.send('bow_start');
  await delay(50);
  room.charge();
  assert.equal((await host.action('fire', 'burn', 5)).arrows, 0);
  assert.equal((await host.next('bow_shot')).velocity.z, 36.4);
  assert.equal((await guest.state()).hp, 68);
  for (const hp of [63, 58, 53, 48]) {
    room.charge();
    assert.equal((await guest.state()).hp, hp);
  }
  await room.restart();
  const rejoined = await room.connect('Host');
  assert.equal(rejoined.init.savedProfile.bowTier, 3);
});

test('sign text syncs, survives restart, and a stale editor cannot overwrite a replacement', async t => {
  const room = await startRoom(t);
  const owner = await room.connect('Host');
  const guest = await room.connect('Guest');
  const cell = { x: 401, y: 22, z: 403 };
  owner.pose(401, 401, { y: 22 });
  owner.send('block_changes', { writerId: 'a'.repeat(32), sequence: 1, edits: [{ ...cell, blockId: 36 }] });
  const [sign] = (await owner.next('block_changes_ack')).edits;
  const message = { ...cell, signId: sign.signId, original: '', text: '矿洞入口 →' };
  owner.send('sign_write', message);
  assert.equal((await owner.next('sign_result')).ok, true);
  assert.equal((await guest.next('block_change', msg => msg.text === message.text)).signId, sign.signId);
  owner.send('sign_write', { ...message, text: '旧草稿' });
  assert.equal((await owner.next('sign_result')).conflict, true);
  await room.restart();
  const client = await room.connect('Host');
  assert.equal(client.init.blocks.find(item => item.signId === sign.signId).text, message.text);
  client.pose(401, 401, { y: 22 });
  client.send('block_changes', { writerId: 'a'.repeat(32), sequence: 2, edits: [{ ...cell, blockId: 36 }] });
  const [replacement] = (await client.next('block_changes_ack')).edits;
  assert.notEqual(replacement.signId, sign.signId);
  assert.equal(replacement.text, '');
  client.send('sign_write', message);
  assert.equal((await client.next('sign_result')).ok, false);
});

test('room crafting and bow use stay atomic and versioned across retry, reconnect and restart', async t => {
  const room = await startRoom(t);
  const host = await room.connect('Host');
  const guest = await room.connect('Guest');
  assert.equal(host.init.savedProfile.inventory.arrow, 0);
  host.pose(400, 400);
  guest.pose(400, 409);
  assert.equal((await host.action('craft', 'a', 1, { tree: 1, stone: 0 })).reason, 'materials');
  const materials = { tree: 8, stone: 8, arrow: 100 };
  assert.equal((await room.failWrites(() => host.action('craft', 'a', 1, materials))).reason, 'save_failed');
  assert.equal((await host.action('craft', 'a', 1, materials)).arrows, 2);
  const { tree, stone, arrow } = (await room.read()).profiles.HOST.inventory;
  assert.deepEqual({ tree, stone, arrow }, { tree: 7, stone: 7, arrow: 2 });
  assert.equal((await host.action('craft', 'a', 1, materials)).arrows, 2);
  host.send('bow_start');
  assert.equal((await host.action('fire', 'b', 2, { tree: 7, stone: 7 })).reason, 'charging');
  host.send('bow_end');
  room.charge();
  assert.equal((await host.action('fire', 'b', 2, { tree: 7, stone: 7 })).reason, 'charging');
  host.send('bow_start');
  await delay(25);
  room.charge();
  assert.equal((await room.failWrites(() => host.action('fire', 'b', 2, { tree: 7, stone: 7 }))).reason, 'save_failed');
  assert.equal(host.inbox.some(msg => msg.type === 'bow_shot'), false);
  assert.equal((await host.action('fire', 'b', 2, { tree: 7, stone: 7 })).arrows, 1);
  const shot = await host.next('bow_shot');
  assert.equal((await guest.next('bow_shot')).id, shot.id);
  assert.equal((await host.action('fire', 'b', 2, { tree: 7, stone: 7 })).arrows, 1);
  await host.toggle(true);
  await guest.next('bow_impact', msg => msg.id === shot.id);
  assert.equal(guest.inbox.some(msg => msg.type === 'combat_state'), false);
  assert.equal(host.inbox.filter(msg => msg.type === 'bow_shot').length, 1);
  host.send('bow_start');
  await delay(25);
  room.charge();
  assert.equal((await host.action('fire', 'c', 3, { tree: 7, stone: 7 })).arrows, 0);
  host.send('bow_start');
  await delay(25);
  room.charge();
  assert.equal((await host.action('fire', 'd', 4, { tree: 7, stone: 7 })).reason, 'empty');

  await room.restart();
  const rejoined = await room.connect('Host', { token: host.init.saveSession });
  assert.equal(rejoined.init.savedProfile.inventory.arrow, 0);
  assert.equal(rejoined.init.combat.receipt.id, 'c');
  assert.equal(rejoined.init.saveSessionResumed, true);
  assert.equal((await rejoined.action('fire', 'c', 3)).arrows, 0);
  assert.equal((await room.read()).profiles.HOST.inventory.tree, 7);
});

test('one direct teammate death transfers points once, survives restart, and leaves team score alone', async t => {
  const room = await startRoom(t);
  const host = await room.connect('Host');
  const guest = await room.connect('Guest');
  const small = await room.connect('Small');
  guest.pose(410, 412, { hp: 10 });
  small.pose(415, 412, { hp: 10 });
  host.pose(410, 410, { slot: 9, pitch: -0.2, swingSeq: 1 });
  host.send('combat_melee');
  await delay(50);
  assert.equal(guest.inbox.some(msg => msg.type === 'combat_state'), false);
  await host.toggle(true);
  await small.next('player_state', msg => msg.player.id === host.init.selfId && msg.player.teamDamage);
  await room.failWrites(async () => {
    host.send('combat_melee');
    assert.equal((await host.next('combat_notice')).reason, 'save_failed');
  });
  assert.equal(guest.inbox.some(msg => msg.type === 'combat_state'), false);
  room.charge();
  host.pose(410, 410, { slot: 9, pitch: -0.2, swingSeq: 2 });
  host.send('combat_melee');
  const killed = await guest.state(msg => msg.dead);
  assert.equal(killed.hp, 0);
  assert.equal(killed.points, -12);
  assert.equal((await host.next('combat_notice')).points, 12);
  guest.pose(410, 412, { combatVersion: killed.version - 1, hp: 100 });
  room.charge();
  host.pose(410, 410, { slot: 9, pitch: -0.2, swingSeq: 2 });
  host.send('combat_melee');
  await delay(40);
  assert.deepEqual((await room.read()).personalScores, { HOST: 14, GUEST: 115, SMALL: 8 });

  room.charge();
  host.pose(415, 410, { slot: 9, pitch: -0.2, swingSeq: 3 });
  host.send('combat_melee');
  assert.equal((await small.state(msg => msg.dead)).points, 0);
  assert.equal((await host.next('combat_notice')).points, 0);
  assert.deepEqual((await room.read()).sharedScore, { kills: 0, score: 0 });

  await room.restart();
  const restored = await room.connect('Guest', { token: guest.init.saveSession });
  assert.equal(restored.init.combat.dead, true);
  assert.equal(restored.init.combat.source, 'Host');
  assert.equal(restored.init.feiyu.personalScore, 115);
  restored.send('combat_respawn');
  assert.equal((await restored.state(msg => !msg.dead)).hp, 100);
  const data = await room.read();
  assert.equal(data.profiles.GUEST.pvpDeath, null);
  assert.deepEqual(data.personalScores, { HOST: 14, GUEST: 115, SMALL: 8 });
});

test('guest arrows respect a wall, an enabling generation, and whichever host currently owns mobs', async t => {
  const room = await startRoom(t);
  const host = await room.connect('Host', { legacy: true });
  const guest = await room.connect('Guest');
  const target = await room.connect('Target');
  let sequence = 0;
  const z = 420;
  await guest.toggle(true);

  async function fire(prefix) {
    const craft = await guest.action('craft', `craft-${prefix}`, ++sequence, { tree: 1, stone: 1 });
    assert.equal(craft.ok, true);
    assert.ok(craft.arrows >= 2);
    guest.send('bow_start');
    await delay(24);
    room.charge();
    assert.equal((await guest.action('fire', `fire-${prefix}`, ++sequence)).arrows, craft.arrows - 1);
    return (await guest.next('bow_shot')).id;
  }

  const wall = { x: 430, y: 28, z: z + 3, blockId: 3 };
  guest.pose(430, z, { y: 28 });
  target.pose(430, z + 11, { y: 28 });
  host.send('block_change', wall);
  await guest.next('block_change', msg => msg.x === wall.x && msg.z === wall.z);
  const blocked = await fire('wall');
  const impact = await guest.next('bow_impact', msg => msg.id === blocked);
  assert.equal(impact.position.z, wall.z - 0.5);
  assert.equal(target.inbox.some(msg => msg.type === 'combat_state'), false);
  host.send('block_change', { ...wall, blockId: 0 });
  await guest.next('block_change', msg => msg.z === wall.z && msg.blockId === 0);

  const revoked = await fire('revoked');
  await guest.toggle(false);
  await guest.toggle(true);
  await guest.next('bow_impact', msg => msg.id === revoked);
  assert.equal(target.inbox.some(msg => msg.type === 'combat_state'), false);

  await fire('hit');
  assert.equal((await target.state()).hp, 80);
  await host.close();
  await guest.next('host_change', msg => msg.hostId === guest.init.selfId);
  target.pose(440, 430, { y: 28 });
  guest.send('mobs_sync', { mobs: [{ id: 'test-mob', typeKey: 'patrolZombie', x: 430, y: 26.5, z: 427, hp: 70 }] });
  await target.next('mobs_sync', msg => msg.mobs.some(mob => mob.id === 'test-mob'));
  await fire('mob');
  assert.equal((await guest.next('mob_damage', msg => msg.mobId === 'test-mob')).damage, 20);
});


test('two distinct craft or fire requests cannot spend the same one-item snapshot', async t => {
  const room = await startRoom(t);
  const client = await room.connect('OneStock');
  client.pose(400, 400);
  const items = { tree: 1, stone: 1, arrow: 0 };
  const packet = { name: 'OneStock', saveSession: client.init.saveSession, inventory: items, arrowCraftCount: 0 };
  client.send('bow_craft', { ...packet, id: 'first-craft', saveSequence: 1 });
  client.send('bow_craft', { ...packet, id: 'second-craft', saveSequence: 2 });
  assert.equal((await client.next('bow_result', msg => msg.id === 'first-craft')).arrows, 2);
  assert.equal((await client.next('bow_result', msg => msg.id === 'second-craft')).reason, 'materials');
  client.send('bow_start');
  await delay(25);
  room.charge();
  client.send('bow_fire', { ...packet, id: 'first-shot', saveSequence: 3 });
  client.send('bow_fire', { ...packet, id: 'second-shot', saveSequence: 4 });
  assert.equal((await client.next('bow_result', msg => msg.id === 'first-shot')).arrows, 1);
  assert.equal((await client.next('bow_result', msg => msg.id === 'second-shot')).reason, 'charging');
  room.charge();
  client.send('bow_start');
  await delay(25);
  room.charge();
  assert.equal((await client.action('fire', 'third-shot', 5, items, 0)).arrows, 0);
  client.send('bow_start');
  await delay(25);
  room.charge();
  assert.equal((await client.action('fire', 'empty-shot', 6, items, 0)).reason, 'empty');
  const { arrow, tree, stone } = (await room.read()).profiles.ONESTOCK.inventory;
  assert.deepEqual({ arrow, tree, stone }, { arrow: 0, tree: 0, stone: 0 });
});

test('two arrows in flight across host handoff settle one death, and a single arrow stops at its first target', async t => {
  const room = await startRoom(t);
  const host = await room.connect('Host', { legacy: true });
  const east = await room.connect('East');
  const south = await room.connect('South');
  const guest = await room.connect('Guest');
  const behind = await room.connect('Behind');
  const stock = { tree: 2, stone: 2 };
  south.pose(430, 420);
  east.pose(435, 425, { yaw: -Math.PI / 2 });
  guest.pose(430, 425, { hp: 10 });
  behind.pose(430, 430);
  await east.toggle(true);
  await south.toggle(true);

  async function draw(player, prefix) {
    assert.equal((await player.action('craft', `${prefix}-craft`, 1, stock)).arrows, 2);
    player.send('bow_start');
  }

  await Promise.all([draw(east, 'east'), draw(south, 'south')]);
  await delay(24);
  room.charge();
  await Promise.all([
    east.action('fire', 'east-fire', 2, { tree: 1, stone: 1 }),
    south.action('fire', 'south-fire', 2, { tree: 1, stone: 1 })
  ]);
  await host.close();
  await east.next('host_change', msg => msg.hostId === east.init.selfId);
  assert.equal((await guest.state(msg => msg.dead)).points, -12);
  await south.next('bow_impact');
  await delay(420);
  const scores = (await room.read()).personalScores;
  assert.equal(scores.GUEST, 115);
  assert.equal((scores.EAST ?? 0) + (scores.SOUTH ?? 0), 12);
  assert.equal(guest.inbox.filter(msg => msg.type === 'combat_state' && msg.dead).length, 1);

  guest.send('combat_respawn');
  await guest.state(msg => !msg.dead);
  guest.pose(443, 425);
  behind.pose(443, 430);
  south.pose(443, 420);
  const observations = behind.inbox.filter(msg => msg.type === 'combat_state').length;
  assert.equal((await south.action('craft', 'line-craft', 3, { tree: 1, stone: 1 })).arrows, 3);
  room.charge();
  await south.action('fire', 'line-fire', 4);
  assert.equal((await guest.state()).hp, 80);
  await delay(330);
  assert.equal(behind.inbox.filter(msg => msg.type === 'combat_state').length, observations);

  south.pose(450, 420);
  assert.equal((await south.action('craft', 'range-craft', 5, { tree: 1, stone: 1 })).arrows, 4);
  room.charge();
  await south.action('fire', 'range-fire', 6);
  const shot = await south.next('bow_shot', msg => msg.position.x === 450);
  const expired = await south.next('bow_impact', msg => msg.id === shot.id);
  assert.equal(expired.hit, false);
  assert.ok(Math.hypot(expired.position.z - 420, expired.position.y - 40) <= 24);
  assert.ok(expired.position.z - 420 > 23);
});

test('melee and bows apply the saved armor once, including a crouching teammate, and death clears crouch', async t => {
  const armor = {
    head: 'ironHelmet', chest: 'ironChestplate', legs: 'ironLeggings', feet: 'ironBoots'
  };
  const room = await startRoom(t, { HOST: { inventory: { arrow: 1 } }, GUEST: { armor } });
  const attacker = await room.connect('Host', { crouch: true });
  const target = await room.connect('Guest', { crouch: true });
  const legacy = await room.connect('Small', { legacy: true });
  target.pose(401, 403, { isCrouching: true });
  const crouched = msg => msg.player.id === target.init.selfId && msg.player.isCrouching;
  assert.equal((await attacker.next('player_state', crouched)).player.x, 401);

  legacy.pose(413, 407, { isCrouching: true });
  const legacyState = await attacker.next('player_state', msg => msg.player.id === legacy.init.selfId);
  assert.equal(legacyState.player.isCrouching, false);

  await attacker.toggle(true);
  attacker.pose(401, 401, { slot: 9, pitch: -0.2, swingSeq: 1 });
  attacker.send('combat_melee');
  assert.equal((await target.state()).hp, 82);
  const afterMelee = await attacker.next('player_state', msg => crouched(msg) && msg.player.hp === 82);
  assert.equal(afterMelee.player.isCrouching, true);

  target.pose(401, 406, { isCrouching: true });
  await attacker.next('player_state', msg => crouched(msg) && msg.player.z === 406);
  attacker.pose(401, 400);
  attacker.send('bow_start');
  await delay(25);
  room.charge();
  const shot = await attacker.action('fire', 'armored-target', 1);
  assert.equal(shot.ok, true);
  assert.equal(shot.arrows, 0);
  assert.equal((await target.state()).hp, 70);

  target.pose(401, 403, { hp: 17, isCrouching: true });
  await attacker.next('player_state', msg => crouched(msg) && msg.player.hp === 17);
  attacker.pose(401, 401, { slot: 9, pitch: -0.2, swingSeq: 2 });
  attacker.send('combat_melee');
  assert.equal((await target.state(msg => msg.dead)).hp, 0);
  const death = await attacker.next('player_state', msg => msg.player.id === target.init.selfId && msg.player.isDead);
  assert.equal(death.player.isCrouching, false);
  assert.deepEqual((await room.read()).profiles.GUEST.armor, armor);

  await room.restart();
  const restored = await room.connect('Guest', { token: target.init.saveSession, crouch: true });
  assert.deepEqual(restored.init.savedProfile.armor, armor);
  restored.send('combat_respawn');
  assert.equal((await restored.state(msg => !msg.dead)).hp, 100);
  assert.deepEqual((await room.read()).profiles.GUEST.armor, armor);
});

test('throwing in a room checks friendly fire and persists one bottle per release across reloads', async t => {
  const room = await startRoom(t, { HOST: { inventory: { harmPotion: 2, poisonPotion: 1 } } });
  const host = await room.connect('Host');
  const guest = await room.connect('Guest');
  const hotbar = ['harmPotion', 'poisonPotion'];
  guest.pose(401, 403);
  await host.next('player_state', msg => msg.player.z === 403);
  async function launch(seq, slot, harmPotion) {
    const item = hotbar[slot - 1];
    host.pose(401, 401, { slot, heldItemKey: item, pitch: -0.2 });
    host.send('combat_throw', {
      id: 'bottle-' + seq, item, name: 'Host', saveSession: host.init.saveSession, saveSequence: seq,
      combatVersion: host.init.combat.version, hotbar, inventory: { harmPotion, poisonPotion: 1 }
    });
    const ack = await host.next('bow_result');
    assert.equal(ack.ok, true);
    assert.equal(ack.item, item);
    assert.equal(ack.count, slot === 1 ? harmPotion - 1 : 0);
    await host.next('combat_splash');
  }
  await launch(1, 1, 2);
  assert.ok(!guest.inbox.some(msg => msg.type === 'combat_state' && msg.hp < 100));
  await host.toggle(true);
  await launch(2, 1, 1);
  assert.equal((await guest.state()).hp, 50);
  await launch(3, 2, 0);
  assert.equal((await guest.state()).hp, 20);
  room.charge();
  assert.equal((await guest.state()).hp, 17);
  await room.restart();
  const again = await room.connect('Host');
  assert.equal(again.init.savedProfile.inventory.harmPotion, 0);
  assert.equal(again.init.savedProfile.inventory.poisonPotion, 0);
  assert.deepEqual(again.init.savedProfile.hotbar.slice(0, 2), hotbar);
});
