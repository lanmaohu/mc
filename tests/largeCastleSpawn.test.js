import assert from 'node:assert/strict';
import test from 'node:test';
import {
  advanceLargeCastleSpawnClock,
  createLargeCastleSpawnClock,
  createLargeCastleSpawnState,
  findLargeCastleSpawn,
  largeCastleMobId,
  recordLargeCastleSpawn
} from '../scripts/largeCastleSpawn.js';

const spawners = Array.from({ length: 5 }, (_, x) => ({ positions: [{ x, y: 9.5, z: 12 }] }));
const firstPosition = (spawner) => spawner.positions[0];

test('the castle clock schedules one round every five active seconds', () => {
  const state = createLargeCastleSpawnState();
  const clock = createLargeCastleSpawnClock();

  for (let frame = 0; frame < 299; frame++) {
    assert.equal(advanceLargeCastleSpawnClock(clock, 1 / 60, true, state), false);
  }
  assert.equal(advanceLargeCastleSpawnClock(clock, 1 / 60, true, state), true);
  assert.equal(advanceLargeCastleSpawnClock(clock, 12, true, state), true);
  assert.equal(advanceLargeCastleSpawnClock(clock, 3, true, state), false);
  assert.equal(advanceLargeCastleSpawnClock(clock, 2, true, state), true);
});

test('leaving the castle discards time and reentry starts a fresh five seconds', () => {
  const state = createLargeCastleSpawnState({ count: 3, nextSlot: 3 });
  const clock = createLargeCastleSpawnClock();

  assert.equal(advanceLargeCastleSpawnClock(clock, 4, true, state), false);
  assert.equal(advanceLargeCastleSpawnClock(clock, 90, false, state), false);
  assert.equal(advanceLargeCastleSpawnClock(clock, 1, true, state), false);
  assert.equal(advanceLargeCastleSpawnClock(clock, 4, true, state), true);
  assert.equal(state.count, 3);
});

test('one available spawner per round rotates through all five positions', () => {
  let state = createLargeCastleSpawnState();
  const clock = createLargeCastleSpawnClock();
  const slots = [];

  for (let second = 1; second <= 25; second++) {
    if (!advanceLargeCastleSpawnClock(clock, 1, true, state)) continue;
    const attempt = findLargeCastleSpawn(state, spawners, firstPosition);
    slots.push(attempt.slot);
    assert.equal(attempt.sequence, second / 5);
    assert.deepEqual(attempt.position, spawners[attempt.slot].positions[0]);
    state = recordLargeCastleSpawn(state, attempt);
  }
  assert.deepEqual(slots, [0, 1, 2, 3, 4]);
  assert.deepEqual(state, { count: 5, nextSlot: 0 });
});

test('blocked spawners are skipped, and unavailable rounds leave progress intact', () => {
  let state = createLargeCastleSpawnState({ count: 7, nextSlot: 3 });
  const calls = [];
  const attempt = findLargeCastleSpawn(state, spawners, (spawner, slot) => {
    calls.push(slot);
    return slot === 1 ? firstPosition(spawner) : null;
  });
  assert.deepEqual(calls, [3, 4, 0, 1]);
  assert.equal(state.count, 7);

  state = recordLargeCastleSpawn(state, attempt);
  assert.deepEqual(state, { count: 8, nextSlot: 2 });
  const unavailableCalls = [];
  assert.equal(findLargeCastleSpawn(state, spawners, (_, slot) => {
    unavailableCalls.push(slot);
    return null;
  }), null);
  assert.deepEqual(unavailableCalls, [2, 3, 4, 0, 1]);
  assert.deepEqual(state, { count: 8, nextSlot: 2 });
  assert.equal(recordLargeCastleSpawn(state, attempt), null);
});

test('a reload or handoff preserves progress and permanently enforces the 25-mob cap', () => {
  let state = createLargeCastleSpawnState({ count: 23, nextSlot: 4 });
  const id24 = largeCastleMobId(24);
  const firstAttempt = findLargeCastleSpawn(state, spawners, firstPosition);
  state = recordLargeCastleSpawn(state, firstAttempt);
  state = createLargeCastleSpawnState(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(state, { count: 24, nextSlot: 0 });

  const clock = createLargeCastleSpawnClock();
  assert.equal(advanceLargeCastleSpawnClock(clock, 5, true, state), true);
  const finalAttempt = findLargeCastleSpawn(state, spawners, firstPosition);
  assert.equal(finalAttempt.sequence, 25);
  assert.notEqual(id24, largeCastleMobId(finalAttempt.sequence));

  state = createLargeCastleSpawnState(recordLargeCastleSpawn(state, finalAttempt));
  assert.equal(advanceLargeCastleSpawnClock(clock, 300, true, state), false);
  assert.equal(findLargeCastleSpawn(state, spawners, firstPosition), null);
  assert.equal(recordLargeCastleSpawn(state, { slot: 2, sequence: 26 }), null);
  assert.equal(largeCastleMobId(26), null);
});

test('missing and invalid progress becomes safe persisted state', () => {
  assert.deepEqual(createLargeCastleSpawnState(), { count: 0, nextSlot: 0 });
  assert.deepEqual(createLargeCastleSpawnState({ count: -2, nextSlot: 6 }), { count: 0, nextSlot: 0 });
  assert.deepEqual(createLargeCastleSpawnState({ count: 12 }), { count: 12, nextSlot: 2 });
  assert.deepEqual(createLargeCastleSpawnState({ count: 30, nextSlot: 1 }), { count: 25, nextSlot: 1 });
});
