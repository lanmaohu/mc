import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { attachMultiplayerWebSocket } from './roomFixture.js';
import { bedParts, safeBedSpawn } from '../scripts/bedState.js';

const origin = { x: 15, y: 12, z: 15 };
const key = ({ x, y, z }) => `${x},${y},${z}`;

async function startRoom(t, survival = false) {
  const saveDir = await mkdtemp(join(tmpdir(), 'mc-bed-room-'));
  const server = createServer();
  if (survival) await writeFile(join(saveDir, 'room_bed_test.json'), JSON.stringify({
    worldMode:'survival', dayNight:{ dayCount:1, timeOfDay:0.65 }
  }));
  attachMultiplayerWebSocket(server, { saveDir, defaultMode:survival ? undefined : 'freeplay' });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const connections = [];
  const blocks = new Map();
  const supports = new Map();
  const address = `ws://127.0.0.1:${server.address().port}/mp-ws?room=bed_test`;
  t.after(async () => {
    await Promise.all(connections.map(socket => socket.readyState > 1 ? undefined :
      new Promise(resolve => { socket.addEventListener('close', resolve, { once: true }); socket.close(); })));
    await new Promise(resolve => server.close(resolve));
    await rm(saveDir, { recursive: true, force: true });
  });
  let host;
  let holdChecks = false;
  const getBlock = cell => blocks.get(key(cell)) ?? supports.get(key(cell)) ?? (cell.y === origin.y - 1 ? 3 : 0);
  async function connect(name, token, v3=false) {
    const socket = new WebSocket(address);
    connections.push(socket);
    const inbox = [];
    const send = (type, fields = {}) => socket.send(JSON.stringify({ ...fields, type }));
    socket.addEventListener('message', ({ data }) => {
      const msg = JSON.parse(data);
      inbox.push(msg);
      if (socket === host && msg.type === 'bed_check' && !holdChecks) {
        send('bed_check_result', { playerId: msg.playerId, token: msg.token,
          values: msg.cells.map(getBlock) });
      }
      if (msg.type === 'bed_state') {
        for (const edit of msg.edits) blocks.set(key(edit), edit.blockId);
      }
    });
    const wait = async (predicate, timeout = 5000) => {
      const deadline = Date.now() + timeout;
      while (Date.now() < deadline) {
        const message = inbox.find(predicate);
        if (message) return message;
        await delay(15);
      }
      assert.fail(`Timed out for ${name}; recent messages: ${inbox.slice(-12).map(m => m.type + (m.reason ? ':' + m.reason : '')).join(', ')}`);
    };
    await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }));
    host ??= socket;
    send('join', { name, questV3:v3, questsSupported:v3, largeCastleSupported:v3,
      atomicCastleGeneration:v3, combatSupported:v3, worldModesSupported:true, saveSession: token, profileSaveSessions: true, retrySafeSaveSessions: true, bedsSupported: true });
    const init = await wait(m => m.type === 'init');
    return { socket, inbox, send, wait, init };
  }
  const pose = (client, point, slot, swingSeq = 1) => client.send('player_update', {
    x: point.x, y: point.y + 1.25, z: point.z + 2, yaw: Math.PI,
    pitch: -Math.atan2(1.55, 2), slot, isActive: true, isDead: false, swingSeq
  });
  const action = (client, verb, point, serial, { bed, stock = 0, sequence = serial, confirmSleep } = {}) => {
    const id = `action-${serial}`;
    client.send('bed_action', { id, action: verb, target: point, direction: 0,
      bedId: bed?.id, confirmSleep, saveSession: client.init.saveSession, saveSequence: sequence, inventory: { bed: stock } });
    return client.wait(m => m.type === 'bed_result' && m.id === id);
  };
  const read = async () => JSON.parse(await readFile(join(saveDir, 'room_bed_test.json'), 'utf8'));
  return { connect, pose, action, read, blocks, supports, hold: () => { holdChecks = true; },
    resume: () => { holdChecks = false; },
    confirm: (client, request) => client.send('bed_check_result', {
      playerId: request.playerId, token: request.token, values: request.cells.map(getBlock)
    }) };
}

test('beds synchronize placement, one owner, trapped sleep, dawn, rejoin and whole-bed breaking', async (t) => {
  const room = await startRoom(t);
  const host = await room.connect('Host');
  const guest = await room.connect('Guest');
  room.pose(host, origin, 3);
  const placed = await room.action(host, 'place', origin, 1, { stock: 1 });
  assert.equal(placed.ok, true);
  assert.equal(placed.count, 0);
  let data = await room.read();
  const bed = data.beds.beds[0];
  assert.equal(data.blocks.filter(([, , , blockId]) => blockId === 25 || blockId === 26).length, 2);
  room.pose(host, origin, 9);
  room.pose(guest, origin, 9);
  const oldCheckCount = host.inbox.filter(msg => msg.type === 'bed_check').length;
  room.hold();
  const winner = room.action(host, 'claim', origin, 2, { bed });
  const loser = room.action(guest, 'claim', origin, 3, { bed });
  await host.wait(() => host.inbox.filter(msg => msg.type === 'bed_check').length === oldCheckCount + 2);
  const requests = host.inbox.filter(msg => msg.type === 'bed_check').slice(oldCheckCount);
  room.confirm(host, requests.find(request => request.playerId === host.init.selfId));
  room.confirm(host, requests.find(request => request.playerId === guest.init.selfId));
  room.resume();
  assert.equal((await winner).ok, true);
  assert.equal((await loser).reason, 'claimed');
  assert.equal((await room.action(host, 'sleep', origin, 4, { bed })).reason, 'day');

  room.supports.set(key({ ...origin, y: origin.y + 1 }), 3);
  host.send('time_sync', { action: 'skip_night', timeOfDay: 0.65, dayCount: 1 });
  assert.equal((await room.action(host, 'sleep', origin, 5, { bed })).ok, true);
  await guest.wait(m => m.type === 'bed_state' && m.state.beds[0]?.sleeper?.trapped);
  await guest.wait(m => m.type === 'time_sync' && m.action === 'bed_dawn');
  data = await room.read();
  assert.equal(data.dayNight.dayCount, 2);
  assert.equal(data.beds.beds[0].sleeper.trapped, true);

  const token = host.init.saveSession;
  await new Promise(resolve => { host.socket.addEventListener('close', resolve, { once: true }); host.socket.close(); });
  const joined = await room.connect('Host', token);
  assert.equal(joined.init.beds.beds[0].sleeper.actor, 'HOST');
  assert.deepEqual(joined.init.beds.claims, [{ owner: 'HOST', bed: bed.id }]);

  const head = bedParts(bed)[0];
  const getBlock = (x, y, z) => room.blocks.get(key({ x, y, z })) ?? (y === origin.y - 1 ? 3 : 0);
  assert.ok(safeBedSpawn(bed, getBlock));
  room.pose(guest, head, 0);
  guest.socket.addEventListener('message', ({ data: raw }) => {
    const msg = JSON.parse(raw);
    if (msg.type === 'bed_check') guest.send('bed_check_result', {
      token: msg.token, playerId: msg.playerId, values: msg.cells.map(({ x, y, z }) => getBlock(x, y, z))
    });
  });
  const broken = await room.action(guest, 'break', head, 6, { bed });
  assert.equal(broken.ok, true);
  assert.equal(broken.count, 1);
  assert.equal((await room.action(guest, 'break', head, 6, { bed })).count, 1);
  await joined.wait(m => m.type === 'bed_state' && !m.state.beds.length);
  const final = await room.read();
  assert.deepEqual(final.beds.beds, []);
  assert.deepEqual(final.beds.claims, []);
  assert.equal(final.profiles.GUEST.inventory.bed, 1);
  assert.equal(safeBedSpawn(bed, getBlock), null);
});

test('a covered sand bed explodes immediately and does not advance the room clock', async (t) => {
  const room = await startRoom(t);
  const host = await room.connect('Host');
  room.supports.set(key({ ...origin, y: origin.y - 1 }), 8);
  room.supports.set(key({ ...origin, y: origin.y + 1 }), 3);
  room.pose(host, origin, 3);
  assert.equal((await room.action(host, 'place', origin, 1, { stock: 1 })).ok, true);
  const bed = (await room.read()).beds.beds[0];
  room.pose(host, origin, 9);
  assert.equal((await room.action(host, 'claim', origin, 2, { bed })).ok, true);
  assert.equal((await room.action(host, 'sleep', origin, 3, { bed })).reason, 'day');
  assert.equal((await room.read()).beds.beds[0].id, bed.id);
  host.send('time_sync', { action: 'skip_night', timeOfDay: 0.65, dayCount: 1 });
  assert.equal((await room.action(host, 'sleep', origin, 4, { bed })).ok, true);
  await host.wait(m => m.type === 'bed_explosion');
  const save = await room.read();
  assert.equal(save.dayNight.timeOfDay, 0.65);
  assert.deepEqual(save.beds.beds, []);
  assert.equal(save.profiles.HOST.inventory.bed, 0);
  assert.equal(host.inbox.some(m => m.type === 'bed_state' && m.state.beds.some(entry => entry.sleeper)), false);
});

test('two valid sleepers share one dawn; late cover and stale bed IDs keep their own state', async (t) => {
  const room = await startRoom(t);
  const host = await room.connect('Host');
  const guest = await room.connect('Guest');
  const second = { ...origin, x: origin.x + 5 };
  room.pose(host, origin, 3);
  room.pose(guest, second, 3);
  assert.equal((await room.action(host, 'place', origin, 10, { stock: 1 })).count, 0);
  assert.equal((await room.action(guest, 'place', second, 11, { stock: 1 })).count, 0);
  const saved = await room.read();
  const first = saved.beds.beds.find(bed => bed.x === origin.x);
  const other = saved.beds.beds.find(bed => bed.x === second.x);
  room.pose(host, origin, 9, 2);
  room.pose(guest, second, 9, 2);
  assert.equal((await room.action(host, 'claim', origin, 12, { bed: first })).ok, true);
  assert.equal((await room.action(guest, 'claim', second, 13, { bed: other })).ok, true);

  host.send('time_sync', { timeOfDay: 0.55, dayCount: 1, action: 'heartbeat' });
  assert.equal((await room.action(host, 'sleep', origin, 14, { bed: first })).reason, 'day');
  assert.equal((await room.read()).beds.beds.some(bed => bed.sleeper), false);
  host.send('time_sync', { timeOfDay: 0.65, dayCount: 1, action: 'skip_night' });
  assert.equal((await room.action(host, 'sleep', origin, 15, { bed: first })).ok, true);
  assert.equal((await room.action(guest, 'sleep', second, 16, { bed: other })).ok, true);
  await host.wait(m => m.type === 'bed_state' && m.state.beds.every(bed => bed.sleeper && !bed.sleeper.trapped));

  const overHead = { ...bedParts(first)[0], y: origin.y + 1, blockId: 3 };
  guest.send('block_changes', {
    writerId: 'abcdef00000000000000000000000000', sequence: 1, edits: [overHead]
  });
  await host.wait(m => m.type === 'bed_state' && m.state.beds.find(bed => bed.id === first.id)?.sleeper?.trapped);
  const dawn = await guest.wait(m => m.type === 'time_sync' && m.action === 'bed_dawn');
  assert.equal(dawn.dayCount, 2);
  await delay(180);
  assert.equal(guest.inbox.filter(m => m.type === 'time_sync' && m.action === 'bed_dawn').length, 1);
  const sleepers = (await room.read()).beds.beds;
  assert.equal(sleepers.find(bed => bed.id === first.id).sleeper.trapped, true);
  assert.equal(sleepers.find(bed => bed.id === other.id).sleeper, undefined);

  room.pose(guest, origin, 0);
  assert.equal((await room.action(guest, 'break', origin, 17, { bed: first })).count, 1);
  room.pose(guest, origin, 3);
  assert.equal((await room.action(guest, 'place', origin, 18, { stock: 1 })).count, 0);
  const replacement = (await room.read()).beds.beds.find(bed => bed.x === origin.x);
  assert.notEqual(replacement.id, first.id);
  room.pose(guest, origin, 0);
  assert.equal((await room.action(guest, 'break', origin, 19, { bed: first })).reason, 'missing');
  assert.equal((await room.read()).beds.beds.find(bed => bed.x === origin.x).id, replacement.id);
});

test('simultaneous placement and simultaneous mining of one bed charge and grant once', async (t) => {
  const room = await startRoom(t);
  const host = await room.connect('Host');
  const guest = await room.connect('Guest');

  async function concurrent(action, serial, bed) {
    const oldCount = host.inbox.filter(msg => msg.type === 'bed_check').length;
    room.hold();
    const first = room.action(host, action, origin, serial, { bed, stock: Number(action === 'place') });
    const second = room.action(guest, action, origin, serial + 1, { bed, stock: Number(action === 'place') });
    await host.wait(() => host.inbox.filter(msg => msg.type === 'bed_check').length === oldCount + 2);
    const requests = host.inbox.filter(msg => msg.type === 'bed_check').slice(oldCount);
    for (const client of [host, guest]) room.confirm(host, requests.find(req => req.playerId === client.init.selfId));
    room.resume();
    return Promise.all([first, second]);
  }

  room.pose(host, origin, 3);
  room.pose(guest, origin, 3);
  const [placed, refused] = await concurrent('place', 30);
  assert.equal(placed.count, 0);
  assert.equal(refused.ok, false);
  const { beds: [bed] } = (await room.read()).beds;
  room.pose(host, origin, 0);
  room.pose(guest, origin, 0);
  const [broken, rejected] = await concurrent('break', 32, bed);
  assert.equal(broken.count, 1);
  assert.equal(rejected.ok, false);
  assert.deepEqual((await room.read()).beds.beds, []);
  assert.equal((await room.read()).profiles.HOST.inventory.bed, 1);
  assert.equal((await room.action(host, 'break', origin, 32, { bed })).count, 1);
});

test('survival refuses manual dawn but a bed advances once and rebases natural heartbeats', async t => {
  const room = await startRoom(t, true);
  const host = await room.connect('Host');
  const guest = await room.connect('Guest');
  assert.equal(host.init.worldMode, 'survival');
  host.send('time_sync', { action:'skip_day', timeOfDay:0, dayCount:2 });
  await host.wait(m => m.type === 'world_denied');
  room.pose(host, origin, 3);
  assert.ok((await room.action(host, 'place', origin, 1, { stock:1 })).ok);
  const bed = (await room.read()).beds.beds[0];
  room.pose(host, origin, 9, 2);
  assert.ok((await room.action(host, 'claim', origin, 2, { bed })).ok);
  assert.ok((await room.action(host, 'sleep', origin, 3, { bed })).ok);
  await guest.wait(m => m.type === 'time_sync' && m.action === 'bed_dawn');
  assert.equal((await room.read()).dayNight.dayCount, 2);
  host.send('time_sync',{ action:'heartbeat', timeOfDay:0.001, dayCount:2 });
  await guest.wait(m => m.type === 'time_sync' && m.action === 'heartbeat' && m.dayCount === 2);
});

test('P3 A2 nonparticipant must confirm before interrupting two defenders; stale, cancel, replay',async t=>{
  const room=await startRoom(t);
  const defender=await room.connect('Guard',undefined,true);
  const friend=await room.connect('Backup',undefined,true);
  const sleeper=await room.connect('Home',undefined,true);
  room.pose(defender,origin,9);
  defender.send('large_castle_generate');
  const {site}=await defender.wait(m=>m.type==='large_castle_generated');
  room.pose(sleeper,origin,3);
  assert.ok((await room.action(sleeper,'place',origin,1,{stock:1})).ok);
  const bed=(await room.read()).beds.beds[0];
  room.pose(sleeper,origin,9);
  assert.ok((await room.action(sleeper,'claim',origin,2,{bed})).ok);
  for(const p of [defender,friend]) {
    p.send('player_update',{x:site.x,y:site.baseY+2.25,z:site.z+12,slot:9,isActive:true,isDead:false});
    p.send('quest_action',{action:'join',round:'waiting:-1',request:'join'});
    const ack=await p.wait(m=>m.type==='quest_ack');assert.ok(!ack.error);
  }
  defender.send('time_sync',{timeOfDay:0.61,action:'heartbeat',dayCount:1});
  await sleeper.wait(m=>m.type==='quest_state' && m.state.active);
  const sleep=(n,token)=>room.action(sleeper,'sleep',origin,n,{bed,confirmSleep:token});
  room.pose(friend,origin,9);
  assert.equal((await room.action(friend,'sleep',origin,31,{bed})).reason,'claimed');
  const first=await sleep(3);
  assert.equal(first.reason,'confirm_sleep');
  assert.ok(first.token);
  assert.ok(!(await room.read()).beds.beds[0].sleeper);
  assert(!friend.inbox.some(m=>m.token===first.token));
  sleeper.send('bed_action',{action:'cancel_sleep',confirmSleep:first.token});
  assert.equal((await sleep(4,first.token)).reason,'sleep_expired');
  const second=await sleep(5);
  room.supports.set(key({...origin,y:origin.y+1}),3);
  assert.equal((await sleep(6,second.token)).reason,'sleep_expired');
  const covered=await sleep(7);assert.ok(covered.trapped);
  room.supports.clear();
  assert.equal((await sleep(8,covered.token)).reason,'sleep_expired');
  const accepted=await sleep(9);assert.equal(accepted.trapped,false);
  assert.equal((await sleep(10,accepted.token)).ok,true);
  assert.equal((await room.action(friend,'sleep',origin,32,{bed})).reason,'occupied');
  assert.equal((await sleep(11,accepted.token)).ok,false);
  await friend.wait(m=>m.type==='quest_state' && m.state.report?.reason==='sleep',6000);
  assert.equal(sleeper.inbox.filter(m=>m.type==='time_sync'&&m.action==='bed_dawn').length,1);
  assert.equal((await room.read()).dayNight.dayCount,2);
});
