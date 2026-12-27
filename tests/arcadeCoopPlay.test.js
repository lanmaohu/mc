import assert from 'node:assert/strict';
import test from 'node:test';
import { action, advance, createGame, readInput } from '../scripts/server/arcadeGame.js';

const distance = (p, q) => Math.hypot(q.x - p.x, q.z - p.z);
const act = (m, p, type, target) => action(m, p, { seq: p.seq + 1, type, target });
function arena(mode, n, role = 'steve') {
  const seats = Array.from({ length: n }, (_, i) => ({ id: 'seat-' + i, role, name: '玩家' + i }));
  const m = createGame({ id: 'test-' + mode, mode, seed: 1 }, seats);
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

function campaign(n) {
  const m = arena('journey', n, 'tangseng');
  const p = m.players[0];
  for (let i = 0; i < 7600 && m.journey.phase !== 'failed'; i++) advance(m, idle);
  assert.equal(m.journey.phase, 'failed');
  assert.ok(act(m, p, 'retry').ok);
  let result;
  for (let stage = 1; stage <= 7; stage++) {
    const s = m.journey;
    assert.equal(s.stage, stage);
    if (stage >= 2) {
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
        inputs.set(q.id, input(q, s.boss, motion, true, d > 8));
      }
      result = advance(m, inputs);
    }
    assert.equal(s.boss.hp, 0);
    if (stage === 7) assert.equal(s.boss.phase, 3);
    assert.equal(s.phase, 'cleared');
    assert.equal(s.awards.length, n);
    assert.ok(m.players.every(q => q.progress.seals === stage));
    if (stage < 7) assert.ok(act(m, p, 'next').ok);
  }
  assert.ok(m.players.every(q => q.progress.skin === '取经归来'));
  assert.deepEqual(result.winners, m.players.map(q => q.id));
}

for (let n = 1; n <= 4; n++) {
  test('journey wipes, retries and clears seven chapters, party size ' + n, () => campaign(n));
}
