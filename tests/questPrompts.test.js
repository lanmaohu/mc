import assert from 'node:assert/strict';
import test from 'node:test';
import {
  needsSleepConfirmation,
  questPage,
  sameSleepContext
} from '../scripts/questPrompts.js';

const sleepContext = {
  owner: 'player-a',
  session: 'room-1',
  bedId: 'bed-7',
  round: 'waiting:3',
  day: 3,
  outcome: 'sleep'
};

function ticket(overrides = {}) {
  return { ...sleepContext, issuedAt: 1000, ...overrides };
}

test('sleep confirmation opens only for an active sleep or trapped result', () => {
  assert.equal(needsSleepConfirmation('sleep', true), true);
  assert.equal(needsSleepConfirmation('trapped', true), true);

  for (const active of [false, 1, 'true', null, undefined]) {
    assert.equal(needsSleepConfirmation('sleep', active), false);
    assert.equal(needsSleepConfirmation('trapped', active), false);
  }
  for (const outcome of ['explode', 'cancel', '', null, undefined]) {
    assert.equal(needsSleepConfirmation(outcome, true), false);
    assert.equal(needsSleepConfirmation(outcome, false), false);
  }
});

test('sleep and trapped tickets require every context field to match', () => {
  assert.equal(sameSleepContext(ticket(), { ...sleepContext }, 1000), true);
  assert.equal(
    sameSleepContext(ticket({ outcome: 'trapped' }), { ...sleepContext, outcome: 'trapped' }, 1000),
    true
  );

  const changes = {
    owner: 'player-b',
    session: 'room-2',
    bedId: 'bed-8',
    round: 'waiting:4',
    day: 4,
    outcome: 'trapped'
  };
  for (const [field, value] of Object.entries(changes)) {
    assert.equal(sameSleepContext(ticket(), { ...sleepContext, [field]: value }, 1000), false);
  }
});

test('a sleep confirmation is valid only in its half-open ten-second window', () => {
  const issued = ticket({ issuedAt: 5000 });
  assert.equal(sameSleepContext(issued, sleepContext, 4999), false);
  assert.equal(sameSleepContext(issued, sleepContext, 5000), true);
  assert.equal(sameSleepContext(issued, sleepContext, 14999), true);
  assert.equal(sameSleepContext(issued, sleepContext, 15000), false);
  assert.equal(sameSleepContext(issued, sleepContext, 15001), false);
});

test('malformed or incomplete sleep contexts are rejected', () => {
  for (const invalid of [null, undefined, [], {}, { ...sleepContext, owner: '' }]) {
    assert.equal(sameSleepContext(invalid, sleepContext, 1000), false);
    assert.equal(sameSleepContext(ticket(), invalid, 1000), false);
  }

  const invalidContexts = [
    { owner: 1 },
    { session: null },
    { bedId: '' },
    { round: 2 },
    { day: -1 },
    { day: 1.5 },
    { outcome: 'explode' }
  ];
  for (const change of invalidContexts) {
    assert.equal(sameSleepContext(ticket(change), { ...sleepContext, ...change }, 1000), false);
  }

  assert.equal(sameSleepContext({ ...sleepContext }, sleepContext, 1000), false);
  for (const issuedAt of [null, '1000', NaN, Infinity, -Infinity]) {
    assert.equal(sameSleepContext(ticket({ issuedAt }), sleepContext, 1000), false);
  }
  for (const now of [null, '1000', NaN, Infinity, -Infinity]) {
    assert.equal(sameSleepContext(ticket(), sleepContext, now), false);
  }
});

test('a matching report or trip notice has priority over every remembered state', () => {
  const state = {
    report: { id: 'raid-9' },
    trip: { id: 'escort-4' },
    escort: { joined: true },
    joined: true,
    active: true
  };
  assert.equal(questPage(state, 'home', { page: 'siege', id: 'raid-9' }), 'siege');
  assert.equal(questPage(state, 'arena', { page: 'escort', id: 'escort-4' }), 'escort');
});

test('joined escort, then joined active siege, outrank the remembered page', () => {
  assert.equal(
    questPage({ escort: { joined: true }, joined: true, active: true }, 'case', null),
    'escort'
  );
  assert.equal(questPage({ escort: { joined: false }, joined: true, active: true }, 'home'), 'siege');
  assert.equal(
    questPage({ escort: { joined: true }, joined: false, active: false }, 'arena'),
    'escort'
  );
  assert.equal(questPage({ escort: { joined: false }, joined: true, active: false }, 'arena'), 'arena');
});

test('stale, duplicate, wrong-kind, and malformed notices are ignored without mutation', () => {
  const state = {
    report: { id: 'raid-new' },
    trip: { id: 'escort-new' },
    escort: { joined: false },
    joined: false,
    active: false
  };
  const frozen = structuredClone(state);
  Object.freeze(state.report);
  Object.freeze(state.trip);
  Object.freeze(state.escort);
  Object.freeze(state);

  const stale = { page: 'siege', id: 'raid-old' };
  const first = questPage(state, 'home', stale);
  const repeated = questPage(state, 'home', stale);
  assert.equal(first, 'home');
  assert.equal(repeated, first);
  assert.deepEqual(state, frozen);

  assert.equal(questPage(state, 'case', { page: 'siege', id: 'escort-new' }), 'case');
  assert.equal(questPage(state, 'arena', { page: 'escort', id: 'raid-new' }), 'arena');
  assert.equal(questPage(state, 'home', { page: 'home', id: 'raid-new' }), 'home');
  assert.equal(questPage(state, 'home', { page: 'siege', id: '' }), 'home');
  assert.equal(questPage(state, 'home', { page: 'siege', id: undefined }), 'home');
});

test('remembered pages use the real journey tab keys and otherwise fall back to siege', () => {
  for (const page of ['siege', 'escort', 'home', 'arena', 'case']) {
    assert.equal(questPage({}, page), page);
  }
  for (const page of ['navigation', 'collection', 'unknown', '', null, undefined]) {
    assert.equal(questPage({}, page), 'siege');
  }
  assert.equal(questPage(null, 'arena'), 'arena');
  assert.equal(questPage(null, 'collection'), 'siege');
});
