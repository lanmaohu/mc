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
    connect(name, support = true, arena = false, p4 = false) {
      const socket = new LocalSocket();
      server.emit('upgrade', {
        url: '/mp-ws',
        headers: { 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' }
      }, socket, Buffer.alloc(0));
      socket.send({ type: 'join', name, arenaSupported:arena, arenaLayoutSupported:arena, crouchSupported:true, profileSaveSessions:true, combatSupported:true, questsSupported:support, questV3:p4, questP4:p4, largeCastleSupported: support, atomicCastleGeneration: true });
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

test('B1/B3/B5 room: two guards, personal snapshot, real terrain escort, disconnect and retry',t=>{
  const f=setup(t);
  const {host,site}=generate(f);
  const guest=f.connect('Guest');
  const legacy=f.connect('Legacy',false);
  place(host,site);place(guest,site);
  enroll(host);enroll(guest);
  sync(host,0.60);
  for(let i=0;i<52;i++){ f.advance(100);sync(host,0.61+i/1000); }
  sync(host,0,2);
  assert.equal(state(guest).report.guardSec,5);
  assert.equal(state(host).report.guardSec,5);
  const baseline=f.read();
  place(host,site,0,22);
  place(guest,site,0,22);
  const command=(p,action,request,trip='')=>{
    p.send({type:'quest_action',action,round:state(p).round,request,trip});
    return p.last('quest_ack').error;
  };
  assert.equal(command(host,'escortStart','start'),'');
  const trip=state(host).escort.id;
  assert.ok(trip);
  assert.equal(command(host,'escortStart','start'),'');
  assert.equal(command(guest,'escortJoin','join',trip),'');
  assert.equal(state(guest).escort.count,2);
  assert.equal(state(legacy),undefined);
  legacy.send({type:'quest_action',action:'escortJoin',request:'old-client',round:state(host).round,trip});
  legacy.send({type:'quest_action',action:'wear',request:'old-title',round:state(host).round});
  assert.equal(legacy.last('quest_ack'),undefined);
  assert.equal(legacy.last('quest_state'),undefined);
  assert.equal(state(host).escort.count,2);
  leave(legacy);
  assert.ok(host.last('player_state'));
  guest.end();f.advance(2000);sync(host,.01,2);
  const rejoin=f.connect('Guest');
  place(rejoin,site,0,22);
  f.advance(500);sync(host,.02,2);
  assert.equal(state(rejoin).escort.joined,true);
  assert.equal(command(host,'escortExit','bye',trip),'');
  assert.equal(command(rejoin,'escortExit','bye',trip),'');
  assert.equal(state(host).trip.outcome,'abort');
  assert.equal(command(rejoin,'escortJoin','stale',trip),'stale');
  assert.equal(state(host).event,null);
  const die={type:'player_update',isDead:true,combatVersion:1,isActive:true,x:40,y:15,z:52,hp:0};
  host.send(die);host.send({...die,x:300});
  f.advance(500);sync(host,.03,2);
  assert.equal(state(host).death.x,40);
  assert.equal(state(rejoin).death,undefined);
  const saved=f.read();
  for(const field of ['personalScores','blocks','largeCastle','feiyuCompanions','feiyuPurchaseReceipts'])
    assert.deepEqual(saved[field],baseline[field],field);
  host.end();rejoin.end();legacy.end();f.restart();
  const again=f.connect('Host');
  f.advance(500);sync(again,.04,2);
  assert.equal(state(again).death.x,40);
  assert.equal(state(again).won,true);
  assert.equal(state(again).trip.outcome,'abort');
});

test('B2 room: committed non-PvP reset and private death record survive reconnect and stale round',t=>{
  const f=setup(t);
  const actor=f.connect('Host',true,true);
  const other=f.connect('Guest',true,true);
  const init=actor.last('init');
  const {site,round}=init.arena;
  const at={type:'player_update',x:site.x+2,y:site.y+2.25,z:site.z+14,isActive:true,
    combatVersion:init.combat.version,arenaRound:round};
  actor.send({...at,hp:100,isDead:false});
  actor.send({...at,hp:0,isDead:true});
  f.advance(500);sync(actor,0.01);
  assert.equal(actor.last('arena_reset').round,round+1);
  const record=state(actor).duel;
  assert.deepEqual([record.dealt,record.taken,record.kills,record.net],[0,0,0,0]);
  assert.ok(record.reason.includes('场内阵亡'));
  assert.equal(state(other).death,undefined);
  assert.equal(state(other).duel,undefined);
  actor.send({...at,isDead:true,hp:0,x:99});
  assert.equal(actor.messages('arena_reset').length,1);
  actor.end();other.end();f.restart();
  const next=f.connect('Host',true,true);f.advance(500);sync(next,0.02);
  assert.deepEqual(state(next).duel,record);
  assert.equal(state(next).death.x,at.x);
});

test('B4/B5 room: both owners request the same display slot, only one wins and may recall',async t=>{
  const f=setup(t);
  const {host,site}=generate(f);
  const guest=f.connect('Guest');
  const pair=[host,guest];
  for(const p of pair){place(p,site);enroll(p);}
  sync(host,.60);
  for(let i=0;i<52;i++){f.advance(100);sync(host,.61+i/1000);}
  sync(host,0,2);
  const point={x:site.x,z:site.z+30,y:site.baseY+1};
  const send=(p,action,request)=>{
    p.send({type:'quest_action',action,round:state(p).round,request,item:'cup',point});
    return p.last('quest_ack').error;
  };
  for(const p of pair)assert.ok(state(p).unlocks.cup);
  let results;
  // Real terrain varies with height. The room must reject every empty air tile.
  for(let y=25;y>=6;y--) {
    point.y=y;
    for(const p of pair)p.send({type:'player_update',isActive:true,x:point.x,y:y+1.25,z:point.z-2});
    results=await Promise.all(pair.map(async p=>send(p,'place','show'+y)));
    if(results.includes(''))break;
  }
  assert.equal(results[0],'');
  assert.ok(results[1]);
  assert.equal(send(host,'place','show'+point.y),'');
  assert.equal(state(guest).exhibits.length,1);
  assert.deepEqual(state(guest).display,{});
  assert.ok(send(guest,'recall','steal'));
  leave(host);
  assert.equal(send(host,'recall','recall'),'');
  assert.equal(state(guest).exhibits.length,0);
  assert.equal(state(host).won,true);
});

test('P4 room protocol limits rally to a visible teammate and sends full personal state on owner switch',t=>{
  const world=setup(t);
  const one=world.connect('North',true,true,true);
  const two=world.connect('South',true,true,true);
  leave(one);leave(two);
  const target=one.last('player_join').player.id;
  const ask=request=>one.send({type:'rally_request',request,target});
  ask('safe');
  assert.ok(one.last('rally_result').position);
  two.send({type:'player_update',x:32,y:22,z:32,isActive:true,isCrouching:true});
  ask('hidden');
  assert.deepEqual(one.last('rally_result'),{type:'rally_result',request:'hidden',error:'hidden'});
  assert.equal(two.last('rally_result'),undefined);
  one.send({type:'quest_action',action:'personal',op:'save',slot:'build',slots:['dirt'],version:0,request:'save'});
  assert.equal(one.last('quest_state').state.personal.version,1);
  assert.equal(one.last('quest_state').owner,'NORTH');
  one.send({type:'request_profile',name:'West'});
  one.send({type:'quest_action',action:'refreshPersonal',request:'change'});
  assert.equal(one.last('quest_state').owner,'WEST');
  assert.equal(one.last('quest_state').state.personal,null);
  one.send({type:'request_profile',name:'North'});
  one.send({type:'quest_action',action:'refreshPersonal',request:'back'});
  assert.equal(one.last('quest_state').state.personal.layouts.build[0],'dirt');
  assert.doesNotMatch(JSON.stringify(two.messages('quest_state')),/layouts/);
});
