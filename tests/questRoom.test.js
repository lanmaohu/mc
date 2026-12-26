import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { attachMultiplayerWebSocket } from './roomFixture.js';

class LocalSocket extends EventEmitter {
  seen = [];
  writable = true;

  write(frame) {
    if (typeof frame === 'string') return;
    const size = frame[1] & 127;
    this.seen.push(JSON.parse(frame.subarray(size === 127 ? 10 : size === 126 ? 4 : 2)));
  }

  send(message) {
    const payload = Buffer.from(JSON.stringify(message));
    const header = Buffer.alloc(payload.length < 126 ? 2 : 4);
    header[0] = 0x81;
    header[1] = payload.length < 126 ? payload.length : 126;
    if (header.length === 4) header.writeUInt16BE(payload.length, 2);
    this.emit('data', Buffer.concat([header, payload]));
  }

  messages(type) { return this.seen.filter(message => message.type === type); }
  last(type) { return this.messages(type).at(-1); }
  setNoDelay() {}
  end() {
    if (!this.writable) return;
    this.writable = false;
    this.emit('close');
  }
  destroy() { this.end(); }
}

function setup(t) {
  const saveDir = mkdtempSync(join(tmpdir(), 'mc-large-castle-room-'));
  let now = 1000;
  let server;
  const restart = () => {
    server?.emit('close');
    server = new EventEmitter();
    attachMultiplayerWebSocket(server, { saveDir, largeCastleNow: () => now, questNow: () => now, combatNow: () => now });
  };
  restart();
  t.after(() => {
    server.emit('close');
    rmSync(saveDir, { recursive: true, force: true });
  });

  return {
    connect(name, support = true) {
      const socket = new LocalSocket();
      server.emit('upgrade', {
        url: '/mp-ws',
        headers: { 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' }
      }, socket, Buffer.alloc(0));
      socket.send({ type: 'join', name, crouchSupported:true, profileSaveSessions:true, combatSupported:true, questsSupported:support, largeCastleSupported: support, atomicCastleGeneration: true });
      return socket;
    },
    advance(milliseconds) { now += milliseconds; },
    read() { return JSON.parse(readFileSync(join(saveDir, 'room_default.json'), 'utf8')); },
    restart,
    saveDir
  };
}

const leave = socket => socket.send({ type: 'player_update', x: 32, y: 22, z: 32, isActive: true });
function generate(fixture) {
  const host = fixture.connect('Host');
  leave(host);
  host.send({ type: 'large_castle_generate' });
  const generated = host.last('large_castle_generated');
  assert.ok(generated);
  return { host, site: generated.site, blocks: generated.blocks };
}

const sync = (p,timeOfDay,dayCount=1,action='heartbeat') => p.send({type:'time_sync',timeOfDay,dayCount,action});
const state = p => p.last('quest_state')?.state;
const enroll = (p, request='one') => p.send({type:'quest_action',action:'join',request,round:state(p)?.round ?? 'waiting:-1'});
const place = (p,s,dx=0,dz=12) => p.send({type:'player_update',x:s.x+dx,y:s.baseY+2.25,z:s.z+dz,yaw:0,pitch:-0.12,
  slot:9,swingSeq:4,isActive:true,isDead:false,combatVersion:0});

test('A1–A5 room uses active identity and natural day, resets no king, points or ordinary blocks',t=>{
  const f=setup(t);
  const {host,site}=generate(f);
  const guest=f.connect('Guest');
  const old=f.connect('Legacy',false);
  place(host,site,0,19);place(guest,site);
  const before=f.read();
  enroll(host);enroll(host);
  assert.equal(state(host).roster.length,1);
  sync(host,0.60);
  assert.equal(state(host).event.hp,3);
  host.send({type:'combat_melee'});
  sync(host,0.61);
  assert.equal(state(host).event.mobs[0].hp,10);
  enroll(guest);assert.equal(state(guest).event.hp,3);
  assert.equal(state(old),undefined);
  host.end();f.advance(100);sync(guest,0.65);
  for(let i=0;i<53;i++){f.advance(100);sync(guest,0.66+i/1000);}
  sync(guest,0,2);
  assert.equal(state(guest).report.outcome,'win');
  assert.equal(state(guest).won,true);
  assert.equal(state(guest).event,null);
  const saved=f.read();
  assert.equal(saved.largeCastle.kingHealth,before.largeCastle.kingHealth);
  assert.deepEqual(saved.largeCastle.progress,before.largeCastle.progress);
  assert.deepEqual(saved.personalScores,before.personalScores);
  assert.deepEqual(saved.blocks,before.blocks);
  assert.equal(saved.quests.records.length,2);
  const report=state(guest).report;
  guest.end();old.end();f.restart();
  const restored=f.connect('Guest');sync(restored,0,2);enroll(restored,'again');
  assert.deepEqual(state(restored).report,report);
});

test('A1/A5 concurrent commands, stale round and anonymous crouching teammate',async t=>{
  const f=setup(t);
  const {host,site}=generate(f);
  const guest=f.connect('Guest');
  place(host,site);place(guest,site);
  await Promise.all([host,guest].map(async p=>enroll(p)));
  guest.send({type:'player_update',isActive:true,isCrouching:true});
  sync(host,0.45);
  const list=state(host).roster;
  assert.deepEqual(list,[{name:'Host',role:''},{name:'匿名队友',role:''}]);
  sync(host,0.6);
  guest.send({type:'quest_action',action:'leave',request:'old',round:'waiting:-1'});
  assert.equal(guest.last('quest_ack').error,'stale');
  assert.equal(state(host).roster.length,2);
  guest.send({type:'quest_action',action:'leave',request:'now',round:state(guest).round});
  sync(host,0,2);
  assert.equal(state(guest).won,false);
  assert.equal(state(host).report.outcome,'win');
});
