import assert from 'node:assert/strict';
import test from 'node:test';
import { action, advance, createGame, readInput } from '../scripts/server/arcadeGame.js';

const distance = (p, q) => Math.hypot(q.x - p.x, q.z - p.z);
const act = (m, p, type, target) => action(m, p, { seq: p.seq + 1, type, target });
function arena(mode, n, role = 'steve', hard=false) {
  const seats = Array.from({ length: n }, (_, i) => ({ id: 'seat-' + i, role, name: '玩家' + i,progress:hard?{cleared:[1,2,3,4,5,6,7]}:undefined }));
  const m = createGame({ id: 'test-' + mode, mode, seed: 1, difficulty:hard?'hard':'normal' }, seats);
  // The surrounding lobby normally releases the simulation at countdown zero.
  m.stage = 'play';
  m.countdown = 0;
  return m;
}

function input(p, target, forward, attack = false, bow = false) {
  const yaw = Math.atan2(p.x - target.x, p.z - target.z);
  const pitch = Math.atan2((target.y ?? 0.5) - p.y - 0.65, distance(p, target));
  return readInput({ yaw, pitch, forward, attack, bow });
}

const idle = new Map();
function advanceUntil(m, time) {
  let result;
  while (!result && m.time < time) result = advance(m, idle);
  return result;
}

function campaign(n,hard=false) {
  const m = arena('journey', n, 'tangseng',hard);
  const p = m.players[0];
  for (let i = 0; i < 7600 && m.journey.phase !== 'failed'; i++) advance(m, idle);
  assert.equal(m.journey.phase, 'failed');
  assert.ok(act(m, p, 'retry').ok);
  let result;
  for (let stage = 1; stage <= 7; stage++) {
    const s = m.journey;
    assert.equal(s.stage, stage);
    if(hard){
      for(const q of m.players){
        for(const id of q.loadout.slice())assert.ok(act(m,q,'equip',id).ok);
        assert.ok(act(m,q,'equip','shard').ok);
        assert.ok(act(m,q,'equip',stage===3?'water':stage>3?'pill':'gourd').ok);
      }
    }else if(stage===2){
      for (const q of m.players) assert.ok(act(m, q, 'equip', 'gold').ok);
    }
    advanceUntil(m, s.until);
    assert.equal(s.phase, 'fight');
    while (s.phase === 'fight') {
      const inputs = new Map();
      for (const q of m.players) {
        if (q.hp <= 0) continue;
        if (q.hp <= 60 && m.time >= q.skillAt) act(m, q, 'skill');
        const d = distance(q, s.boss);
        const motion = d > 2.6 ? 1 : d < 2 ? -1 : 0;
        const command=input(q,s.boss,motion,true,d>8);
        if(hard&&stage===4){
          command.side=.65;
          if(s.mobs.some(e=>e.player===q.id))command.bow=false;
        }
        inputs.set(q.id,command);
      }
      result = advance(m, inputs);
    }
    assert.equal(s.boss.hp, 0);
    if (stage === 7) assert.equal(s.boss.phase, 3);
    assert.equal(s.phase, 'cleared');
    assert.equal(s.awards.length, n);
    assert.ok(m.players.every(q => (hard?q.progress.hard.cleared.length:q.progress.seals) === stage));
    assert.equal(s.boss.maxHp,(300+100*stage)*(5+3*(n-1))/5*(hard?1.5:1));
    assert.ok(s.stars>=1&&s.stars<=3);
    console.log('journey clear',m.difficulty,n,stage,s.now-s.startedAt,s.stars);
    if(s.wander?.until)for(const q of m.players)assert.ok(act(m,q,'blessing','skip').ok);
    if (stage < 7) assert.ok(act(m, p, 'next').ok);
  }
  assert.ok(m.players.every(q => q.progress.skin === '取经归来'));
  assert.equal(result,null); // The party keeps its seats to catch up after stage seven.
  assert.ok(act(m,p,'retry').ok);
  assert.equal(m.journey.stage,7);
}

for (let n = 1; n <= 4; n++) {
  test('journey wipes, retries and clears seven chapters, party size ' + n, () => campaign(n));
}

for(const n of [1,4]){
  test('hard journey uses legal gear and combat to clear all seven stages, party size '+n,()=>campaign(n,true));
}
