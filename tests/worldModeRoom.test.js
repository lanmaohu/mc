import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import fs from 'node:fs';
import { attachMultiplayerWebSocket } from '../scripts/server/mpServerPlugin.js';
import { acceptHeartbeat, resetClock } from '../scripts/server/worldClock.js';

async function fixture(t, worldModes) {
  const saveDir = fs.mkdtempSync(join(tmpdir(), 'mc-mode-'));
  const clients = new Set();
  let server;
  const start = async modes => {
    server = createServer();
    attachMultiplayerWebSocket(server, { saveDir, worldModes:modes, accessFactory:()=>null });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
  };
  const stop = async () => {
    await Promise.all([...clients].map(client => client.close()));
    server.close();
    await once(server, 'close');
  };
  await start(worldModes);
  t.after(async () => { await stop(); fs.rmSync(saveDir, { recursive:true, force:true }); });
  const file = room => join(saveDir, 'room_' + room + '.json');
  async function connect(room, name, supported = true) {
    const ws = new WebSocket('ws://127.0.0.1:' + server.address().port + '/mp-ws?room=' + room);
    const messages = [];
    const send = (type, data) => ws.send(JSON.stringify({ type, ...data }));
    ws.addEventListener('message', e => messages.push(JSON.parse(e.data)));
    const wait = async type => {
      const end = performance.now() + 5000;
      do {
        const index = messages.findIndex(x => x.type === type);
        if (index !== -1) return messages.splice(index,1)[0];
        await new Promise(resolve => setTimeout(resolve,5));
      } while (performance.now() < end);
      assert.fail('Missing ' + type);
    };
    const client = { wait, send, messages, close:async () => {
      clients.delete(client);
      if (ws.readyState !== WebSocket.CLOSED) {
        const closed = once(ws,'close');
        ws.close();
        await closed;
      }
    } };
    clients.add(client);
    await once(ws,'open');
    send('join', { name, worldModesSupported:supported, profileSaveSessions:true, combatSupported:true,
      worldMode:'freeplay', capabilities:{ manual:true } });
    return client;
  }
  return { file, connect, restart:async modes => { await stop(); await start(modes); } };
}

test('new world rejects manual actions and spoofed jumps, transfers the host, supports natural time and reloads', async t => {
  const room = await fixture(t);
  const host = await room.connect('new','A'), guest = await room.connect('new','B');
  const init = await host.wait('init'), other = await guest.wait('init');
  assert.equal(init.worldMode,'survival');
  assert.equal(other.capabilities.manual,false);
  for (const client of [host,guest]) {
    for (const action of ['skip_day','skip_night','sync','heartbeat','bed_dawn',undefined]) {
      client.send('time_sync',{ action, timeOfDay:0.7, dayCount:8 });
      assert.deepEqual((await client.wait('world_denied')).dayNight,init.dayNight);
    }
    for (const type of ['request_spawn_mob','wildlife_spawn']) {
      client.send(type, { typeKey:'patrolZombie', x:10,y:20,z:10 });
      assert.equal((await client.wait('world_denied')).reason,'survival');
    }
    client.send('animal_spawn_request',{ requestId:'abc' });
    const response = await client.wait('animal_spawn_result');
    assert.deepEqual([response.ok,response.requestId,response.reason],[false,'abc','survival']);
  }
  assert.ok(!host.messages.some(m => ['animal_spawn_check','request_spawn_mob','time_sync'].includes(m.type)));
  guest.send('time_sync',{ action:'heartbeat', timeOfDay:0.001, dayCount:1 });
  await guest.wait('world_denied');
  host.send('time_sync',{ action:'heartbeat', timeOfDay:0.001, dayCount:1 });
  assert.equal((await guest.wait('time_sync')).timeOfDay,0.001);
  host.send('wildlife_refill', { dayCount:1, animals:[{ typeKey:'pig', x:1,y:20,z:3 }] });
  const wildlife = (await guest.wait('wildlife_state')).wildlife;
  assert.equal(wildlife.animals[0].typeKey,'pig');
  await host.close();
  const promotion = await guest.wait('host_change');
  assert.deepEqual([promotion.hostId,promotion.worldMode,promotion.capabilities.manual],[other.selfId,'survival',false]);
  const replacement = await room.connect('new','C');
  assert.equal((await replacement.wait('init')).worldMode,'survival');
  guest.send('time_sync',{ action:'heartbeat',timeOfDay:0.002,dayCount:1 });
  assert.equal((await replacement.wait('time_sync')).timeOfDay,0.002);
  guest.send('request_spawn_mob');
  assert.equal((await guest.wait('world_denied')).worldMode,'survival');
  await room.restart();
  assert.equal(JSON.parse(fs.readFileSync(room.file('new'))).worldMode,'survival');
  const returned = await room.connect('new','A');
  assert.equal((await returned.wait('init')).worldMode,'survival');
  const legacy = await room.connect('new','D',false);
  assert.match((await legacy.wait('account_end')).message,/刷新/);
});

test('old saves keep manual controls, including legacy clients, until an explicit per-room override on reload', async t => {
  const room = await fixture(t);
  fs.writeFileSync(room.file('old'),JSON.stringify({ version:1,blocks:[] }));
  const host = await room.connect('old','A',false), guest = await room.connect('old','B');
  assert.equal((await host.wait('init')).worldMode,'freeplay');
  assert.equal((await guest.wait('init')).capabilities.manual,true);
  guest.send('time_sync',{ action:'skip_night',timeOfDay:0.65,dayCount:1 });
  assert.equal((await host.wait('time_sync')).timeOfDay,0.65);
  await room.restart('{"old":"survival","other":"freeplay"}');
  assert.equal(JSON.parse(fs.readFileSync(room.file('old'))).worldMode,'freeplay');
  const survival = await room.connect('old','A'), other = await room.connect('other','B');
  assert.equal((await survival.wait('init')).worldMode,'survival');
  assert.equal((await other.wait('init')).worldMode,'freeplay');
  await room.restart();
  assert.equal((await (await room.connect('old','A')).wait('init')).worldMode,'survival');
});

test('day, night, natural dawn and bed/host rebase use elapsed time without per-message extra credit', () => {
  const player = {id:1};
  const room = { hostId:1, dayNight:{ timeOfDay:0.59,dayCount:5 } };
  const step = (timeOfDay,dayCount,ms) => {
    const ok = acceptHeartbeat(room,player,{action:'heartbeat',timeOfDay,dayCount},ms);
    if (ok) room.dayNight = { timeOfDay,dayCount };
    return ok;
  };
  resetClock(room,0);
  assert.ok(step(0.6,5,2000));
  assert.ok(step(0,6,32000));
  assert.ok(step(0.003,6,32000));
  assert.ok(!step(0.006,6,32000));
  assert.ok(!step(0.7,5,32000));
  assert.ok(step(0.605,6,200000));
  room.dayNight = { timeOfDay:0, dayCount:7 };
  resetClock(room,200001);
  assert.ok(!step(0.8,6,200002));
  assert.ok(!step(0.7,7,200002));
  assert.ok(step(0.01,7,202001));
});
