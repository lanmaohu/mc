import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canStartSiege,
  startSiege,
  stepSiege
} from '../scripts/siegeRules.js';

const event = (overrides = {}) => ({
  now: 0,
  progress: 0,
  arrivals: [],
  present: 1,
  dawn: false,
  abort: '',
  ...overrides
});

test('siege start checks natural night, one round per night, presence and a route', () => {
  const ready = {
    naturalNight: true,
    day: 7,
    lastDay: -1,
    present: 1,
    routeOpen: true
  };

  assert.equal(canStartSiege(ready), true);
  assert.equal(canStartSiege({ ...ready, naturalNight: false }), false);
  assert.equal(canStartSiege({ ...ready, lastDay: 7 }), false);
  assert.equal(canStartSiege({ ...ready, present: 0 }), false);
  assert.equal(canStartSiege({ ...ready, routeOpen: false }), false);
});

test('siege state starts clean, caps per-wave count and is JSON serializable', () => {
  assert.deepEqual(startSiege(1), {
    hp: 3,
    wave: 0,
    perWave: 1,
    arrived: [],
    absentSince: null,
    outcome: null,
    reason: null
  });
  assert.equal(startSiege(3).perWave, 3);
  assert.equal(startSiege(12).perWave, 3);
  assert.deepEqual(JSON.parse(JSON.stringify(startSiege(2))), startSiege(2));
});

test('waves advance at the 0, 30 and 60 percent boundaries and never regress', () => {
  let state = startSiege(2);
  state = stepSiege(state, event({ now: 1_000, progress: 0 }));
  assert.equal(state.wave, 1);
  state = stepSiege(state, event({ now: 1_001, progress: 0.2999 }));
  assert.equal(state.wave, 1);
  state = stepSiege(state, event({ now: 1_002, progress: 0.3 }));
  assert.equal(state.wave, 2);

  const jumped = stepSiege(
    stepSiege(startSiege(2), event({ now: 2_000, progress: 0 })),
    event({ now: 2_001, progress: 0.61 })
  );
  assert.equal(jumped.wave, 3, 'a clock jump reaches the highest due wave');

  state = stepSiege(jumped, event({ now: 2_002, progress: 0.1 }));
  assert.equal(state.wave, 3, 'an older frame cannot reduce wave progress');
});

test('each active arrival id deducts once, including repeated events in one frame', () => {
  let state = stepSiege(startSiege(2), event({
    now: 100,
    arrivals: ['skeleton-1', 'skeleton-1', 'zombie-2']
  }));
  assert.equal(state.hp, 1);
  assert.deepEqual(state.arrived, ['skeleton-1', 'zombie-2']);

  state = stepSiege(state, event({
    now: 200,
    arrivals: ['skeleton-1']
  }));
  assert.equal(state.hp, 1);
  assert.deepEqual(state.arrived, ['skeleton-1', 'zombie-2']);
});

test('breaking the flag in a frame wins over natural dawn before grace checks', () => {
  const waiting = stepSiege(startSiege(1), event({
    now: 1_000,
    arrivals: ['a', 'b'],
    present: 0
  }));
  assert.deepEqual(waiting, {
    hp: 1,
    wave: 1,
    perWave: 1,
    arrived: ['a', 'b'],
    absentSince: 1_000,
    outcome: null,
    reason: null
  });

  const lost = stepSiege(waiting, event({
    now: 11_000,
    progress: 1,
    arrivals: ['c', 'c'],
    present: 0,
    dawn: true
  }));
  assert.equal(lost.hp, 0);
  assert.deepEqual(lost.arrived, ['a', 'b', 'c']);
  assert.equal(lost.outcome, 'loss');
  assert.equal(lost.reason, 'flag');
});

test('external abort has priority and remains terminal when later frames would decide otherwise', () => {
  const initial = startSiege(2);
  const snapshot = structuredClone(initial);
  const aborted = stepSiege(initial, event({
    now: 500,
    progress: 0.8,
    arrivals: ['flag-breaker'],
    present: 0,
    dawn: true,
    abort: 'manual-time'
  }));

  assert.deepEqual(initial, snapshot, 'input state is not mutated');
  assert.deepEqual(aborted, {
    hp: 3,
    wave: 0,
    perWave: 2,
    arrived: [],
    absentSince: null,
    outcome: 'abort',
    reason: 'manual-time'
  });

  const afterFirstAbort = stepSiege(aborted, event({
    now: 20_000,
    progress: 1,
    arrivals: ['a', 'b', 'c'],
    present: 3,
    dawn: true,
    abort: 'retry'
  }));
  assert.notEqual(afterFirstAbort, aborted);
  assert.deepEqual(afterFirstAbort, aborted, 'the first terminal result cannot be recomputed');
});

test('an empty siege gets exactly 10 seconds, with the deadline frame aborting', () => {
  let state = stepSiege(startSiege(2), event({
    now: 1_000,
    progress: 0.2,
    present: 2
  }));
  state = stepSiege(state, event({
    now: 2_000,
    progress: 0.25,
    present: 0
  }));
  assert.equal(state.absentSince, 2_000);

  state = stepSiege(state, event({
    now: 11_999,
    progress: 0.29,
    present: 0
  }));
  assert.equal(state.outcome, null);
  assert.equal(state.absentSince, 2_000);

  const expired = stepSiege(state, event({
    now: 12_000,
    progress: 0.3,
    present: 0
  }));
  assert.equal(expired.outcome, 'abort');
  assert.equal(expired.reason, 'empty');
  assert.equal(expired.absentSince, 2_000);
});

test('returning during grace clears the absence and keeps the continued clock', () => {
  let state = stepSiege(startSiege(1), event({
    now: 5_000,
    present: 0
  }));
  state = stepSiege(state, event({
    now: 14_999,
    present: 1
  }));
  assert.equal(state.absentSince, null);
  assert.equal(state.outcome, null);
  assert.equal(state.wave, 1);

  state = stepSiege(state, event({
    now: 15_000,
    present: 0
  }));
  assert.equal(state.absentSince, 15_000, 'a new absence starts a new grace window');
  assert.equal(state.outcome, null);
});

test('natural dawn wins only with positive hp and someone present', () => {
  const won = stepSiege(startSiege(1), event({
    now: 30_000,
    progress: 1,
    present: 1,
    dawn: true
  }));
  assert.equal(won.hp, 3);
  assert.equal(won.wave, 3);
  assert.equal(won.outcome, 'win');
  assert.equal(won.reason, 'dawn');

  const emptyDawn = stepSiege(startSiege(1), event({
    now: 30_000,
    progress: 1,
    present: 0,
    dawn: true
  }));
  assert.equal(emptyDawn.outcome, 'abort');
  assert.equal(emptyDawn.reason, 'empty');

  const afterWin = stepSiege(won, event({
    now: 31_000,
    arrivals: ['late', 'late', 'late'],
    present: 0,
    abort: 'changed'
  }));
  assert.deepEqual(afterWin, won);
});
