import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, advance, ownData, action, readInput } from '../scripts/server/arcadeGame.js';
import { damage } from '../scripts/sky/powers.js';
import { results } from '../scripts/server/arcadeStore.js';
import { feedback } from '../scripts/arcade/feedback.js';
import { visibleGame } from '../scripts/server/roomArcade.js';

function arena(mode='bed') {
  const m=createGame({mode,id:'demo',size:1,variant:'magic'},['red','blue'].map((team,i)=>({
    id:team,name:team,role:i?'tangseng':'shaseng',team:mode==='bed'?team:'red'
  })));
  m.stage='play'; m.countdown=0;
  return m;
}

test('A1 retired games cannot be instantiated, even without the lobby',()=>{
  for(const mode of ['island','siege','race','floors']) assert.throws(()=>arena(mode), /unknown arcade mode/);
});

test('A4 authoritative combat effects never credit overkill, armor or over-heal',()=>{
  const m=arena(), [a,b]=m.players;
  a.armor=1;
  assert.ok(action(m,a,{seq:1,type:'skill'}).ok);
  assert.equal(damage(m,b,a,20),6);
  assert.equal(a.stats.taken,6);
  assert.equal(b.stats.damage,6);
  assert.deepEqual(a.feedback.map(e=>[e.kind,e.value]),[['shield',10],['hurt',6]]);
  assert.ok(Number.isFinite(a.feedback[1].yaw));
  assert.equal(b.feedback[0].value,6);
  assert.equal(a.hp,94);
  a.hp=3;
  assert.equal(damage(m,b,a,20),3);
  advance(m,new Map());
  const [loss,win]=results(m,{winner:'blue'});
  assert.equal(loss.deaths,1);
  assert.equal(win.damage,9);
  assert.equal(loss.taken,9);
  assert.ok(visibleGame(m,b).players.every(q=>!q.stats&&!q.feedback));
  const c=arena('journey'),[receiver,healer]=c.players;
  for(let i=0;i<300;i++)advance(c,new Map());
  receiver.hp=91;
  const heal={seq:1,type:'skill'};
  assert.ok(action(c,healer,heal).ok);
  assert.ok(action(c,healer,heal).ok);
  assert.equal(receiver.hp,100);
  assert.equal(healer.stats.healing,9);
  assert.deepEqual(receiver.feedback.map(e=>[e.kind,e.value]),[['heal',9]]);
});

test('A4 bounded, replay-stable feedback, bow charge and release',()=>{
  const m=arena(), [p]=m.players;
  for(let i=0;i<40;i++)feedback(p,'hit',1,m.time);
  const before = ownData(m,p);
  assert.equal(before.feedback.length,16);
  assert.deepEqual(before.feedback.map(e=>e.id),Array.from({length:16},(_,i)=>i+25));
  assert.deepEqual(ownData(m,p),before);
  p.bow=true;p.bag.arrow=4;
  const attack=new Map([[p.id,readInput({attack:true,bow:true,yaw:p.yaw})]]);
  for(let i=0;i<20;i++)advance(m,attack);
  assert.equal(ownData(m,p).chargeMs,950);
  assert.equal(p.bag.arrow,4);
  advance(m,attack);
  assert.equal(p.bag.arrow,3);
  advance(m,new Map());
  assert.equal(ownData(m,p).chargeMs,0);
  for(let i=0;i<12;i++)advance(m,new Map());
  assert.deepEqual(ownData(m,p).feedback,[]);
});
