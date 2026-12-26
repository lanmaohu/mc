import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomSleds } from '../scripts/server/roomSleds.js';
import { PARK } from '../scripts/snow/layout.js';
import { sledSeat } from '../scripts/snow/rides.js';

function room(t) {
  let clock = 0;
  const sleds = createRoomSleds({
    height: 1.75, now: () => clock,
    sendJson: (socket, msg) => { socket.last = structuredClone(msg); },
    publishPlayer() {}
  });
  t.after(sleds.close);
  const [a,b,c] = ['a','b','c'].map(id => ({
    id, joined: true, isActive: true, x: PARK.x, z: PARK.z, socket: {}
  }));
  const open = () => {
    sleds.action(a, { action: 'open' });
    return a.sledOffer;
  };
  const join = (id, who = b) => sleds.action(who, { action: 'join', id });
  function tick(ms = 50, front = {}, rear = {}) {
    clock += ms;
    for (const [p, data] of [[a,front],[b,rear]]) {
      if (data && p.sledSeat) sleds.update(p, { x: p.x, z: p.z,
        sled: { id: p.socket.last.id, loaded: true, ...data } });
    }
    sleds.tick();
    return a.socket.last;
  }
  return { a,b,c,open,join,tick,sleds };
}

test('waiting and boarding are voluntary, room-local and exclusive to two active park visitors', t => {
  const {a,b,c,open,join,tick,sleds} = room(t);
  a.z = 32;
  assert.equal(open(), undefined);
  a.z = PARK.z;
  const id = open();
  assert.equal(a.sledSeat, 'front');
  assert.equal(tick(3000).run.time, 0);
  room(t).join(id);
  assert.equal(a.sledOffer, id);
  b.isDead = true;
  join(id);
  assert.equal(b.socket.last.type, 'sled_unavailable');
  b.isDead = false;
  join(id);
  assert.equal(b.sledSeat, 'rear');
  assert.equal(a.sledOffer, null);
  join(id,c);
  assert.equal(c.socket.last.type, 'sled_unavailable');
  assert.equal(c.sledSeat, undefined);
  for (let i=0; i<55; i++) tick(50, {}, {loaded:false});
  assert.equal(a.socket.last.ready, 2);
  sleds.action(b, {action:'leave', id});
  assert.equal(a.socket.last.type,'sled_end');
  assert.equal(a.sledSeat, null);
  const next = open();
  assert.notEqual(id, next);
  join(id,b);
  assert.equal(b.sledSeat, null);
  assert.equal(a.sledOffer, next);
});

test('only the driver steers, accelerates and drifts, with shared results and two votes for a replay', t => {
  const {a,b,open,join,tick,sleds} = room(t);
  const id = open();
  join(id);
  for (let i=0;i<60;i++) tick(50, {}, {turn:-1,push:-1,jump:true});
  assert.equal(a.socket.last.run.x,45);
  assert.equal(a.socket.last.run.drift,false);
  assert.ok(a.socket.last.run.speed>1);
  for (let i=0;i<10;i++) tick(50,{turn:1,push:1,jump:true},{turn:-1});
  const run = a.socket.last.run;
  assert.ok(run.x<45 && run.drift);
  assert.ok(Math.abs(Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)-1.14)<1e-6);
  assert.equal(sledSeat(run,'front').z > sledSeat(run,'rear').z,true);
  for (let i=0;i<500 && !a.socket.last.run.finished;i++) tick(50,{push:1});
  assert.ok(a.socket.last.run.finished);
  assert.deepEqual(a.socket.last, b.socket.last);
  for (const p of [b,b]) sleds.action(p,{action:'again',id});
  assert.equal(a.socket.last.replay,b.id);
  assert.ok(a.socket.last.run.finished);
  sleds.action(a,{action:'again',id});
  assert.equal(a.socket.last.ready,2);
  assert.equal(a.socket.last.run.time,0);
  assert.equal(a.socket.last.run.finished,false);
  assert.equal(a.sledSeat,'front');
  assert.equal(b.sledSeat,'rear');
});

test('stale input, death, disconnect and unresponsive clients cannot strand a partner', t => {
  for (const cause of ['stale','death','leave','timeout','loading']) {
    const {a,b,open,join,tick,sleds} = room(t);
    join(open());
    if (cause === 'death') b.isDead=true;
    if (cause === 'leave') sleds.remove(a);
    if (cause === 'timeout') tick(5100,{},null);
    if (cause === 'stale') tick(5100,{id:'old'});
    if (cause === 'loading') for (let i=0;i<16;i++) tick(1000,{}, {loaded:false});
    tick();
    assert.equal(a.sledSeat,null,cause);
    assert.equal(b.sledSeat,null,cause);
    assert.equal(b.socket.last.type,'sled_end',cause);
  }
});

test('team replay keeps votes until a match, cancellation or timeout and rejects delayed controls',t=>{
  const {a,b,open,join,tick,sleds} = room(t);
  a.sledTeam = b.sledTeam = true;
  const id = open();
  join(id);
  const input = {round:1,push:1};
  for(let i=0;i<700 && !a.socket.last.run.finished;i++) tick(50,input,{round:1});
  assert.ok(a.socket.last.run.finished);
  assert.equal(a.socket.last.team.boosts,0);
  const choice = (p,choice,ballot=0)=>sleds.action(p,{action:'again',choice,id,round:1,ballot});
  choice(a,'swap');
  choice(a,'swap');
  choice(b,'same');
  assert.equal(a.socket.last.team.decision,'conflict');
  const time = a.socket.last.run.time;
  for(let i=0;i<60;i++) tick(250,input,input);
  assert.equal(a.socket.last.team.poll,null);
  assert.equal(a.socket.last.run.time,time);
  choice(b,'swap');
  assert.equal(a.socket.last.round,1);
  choice(a,'same',1);
  choice(b,'cancel',1);
  assert.equal(a.socket.last.team.ballot,2);
  for(const p of [a,a,b,b]) choice(p,'swap',2);
  assert.equal(a.socket.last.round,2);
  assert.equal(b.sledSeat,'front');
  assert.equal(a.sledSeat,'rear');
  sleds.action(a,{action:'leave',round:1,id});
  for(let i=0;i<16;i++) tick(250,{round:2},input);
  assert.equal(a.socket.last.ready,2);
  for(let i=0;i<8;i++) tick(250,{round:2},{round:2});
  assert.equal(a.socket.last.run.time,0);
  tick(100,{round:2,jump:true,turn:1},{round:2});
  assert.equal(a.socket.last.run.drift,false);
  tick(100,{round:2},{round:2,jump:true,turn:1});
  assert.equal(a.socket.last.run.drift,true);
  assert.ok(a.socket.last.run.x<45);
});

test('mixed versions cannot exchange seats and keep the legacy replay',t=>{
  const {a,b,open,join,tick,sleds} = room(t);
  a.sledTeam = true;
  const id = open();
  join(id);
  for(let i=0;i<700 && !a.socket.last.run.finished;i++) tick(50,{push:1});
  assert.ok(a.socket.last.run.finished);
  assert.equal(a.socket.last.team,undefined);
  sleds.action(a,{action:'again',choice:'swap',id});
  sleds.action(b,{action:'again',id});
  assert.equal(a.sledSeat,'front');
  assert.equal(a.socket.last.ready,2);
});
