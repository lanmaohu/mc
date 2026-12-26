import test from 'node:test';
import assert from 'node:assert/strict';

import {
  duelStep,
  newDuel,
} from '../scripts/duelRules.js';

function enterFight(state, now) {
  let next = duelStep(state, { type: 'accept', side: 1, round: state.round }, now);
  next = duelStep(next, { type: 'ready', side: 0, round: next.round }, now + 10);
  next = duelStep(next, { type: 'ready', side: 1, round: next.round }, now + 20);
  const fight = duelStep(next, { type: 'tick', round: next.round }, now + 3_020);
  assert.equal(fight.phase, 'fight');
  return fight;
}

test('newDuel initializes the invite and rejects unsupported formats', () => {
  const state = newDuel(3, 50, 1_000);

  assert.deepEqual(
    {
      best: state.best,
      scored: state.scored,
      phase: state.phase,
      until: state.until,
      round: state.round,
      wins: state.wins,
      draws: state.draws,
      ready: state.ready,
      offline: state.offline,
      winner: state.winner,
    },
    {
      best: 3,
      scored: 50,
      phase: 'invite',
      until: 16_000,
      round: 1,
      wins: [0, 0],
      draws: 0,
      ready: [false, false],
      offline: [false, false],
      winner: null,
    },
  );

  assert.throws(() => newDuel(2, 50, 1_000), RangeError);
});

test('invite, accept, ready, countdown and fight enforce time boundaries', () => {
  const invited = newDuel(1, 10, 0);

  assert.equal(
    duelStep(invited, { type: 'accept', side: 0, round: 1 }, 1),
    invited,
  );
  assert.equal(
    duelStep(invited, { type: 'accept', side: 1, round: 1 }, 15_000),
    invited,
  );

  const ready = duelStep(
    invited,
    { type: 'accept', side: 1, round: 1 },
    14_999,
  );
  assert.equal(ready.phase, 'ready');
  assert.equal(ready.until, 44_999);

  const oneReady = duelStep(
    ready,
    { type: 'ready', side: 0, round: 1 },
    20_000,
  );
  assert.deepEqual(oneReady.ready, [true, false]);
  assert.equal(
    duelStep(oneReady, { type: 'ready', side: 0, round: 1 }, 20_001),
    oneReady,
  );

  const countdown = duelStep(
    oneReady,
    { type: 'ready', side: 1, round: 1 },
    20_001,
  );
  assert.equal(countdown.phase, 'countdown');
  assert.equal(countdown.until, 23_001);
  assert.equal(duelStep(countdown, { type: 'tick' }, 23_000), countdown);

  const fight = duelStep(countdown, { type: 'tick' }, 23_001);
  assert.equal(fight.phase, 'fight');
  assert.equal(fight.until, 203_001);
});

test('decline and idle-phase timeouts close at the correct boundary', () => {
  const invited = newDuel(1, 10, 0);
  assert.equal(
    duelStep(invited, { type: 'decline', side: 0, round: 1 }, 1).phase,
    'closed',
  );
  assert.equal(duelStep(invited, { type: 'tick', round: 1 }, 14_999), invited);
  assert.equal(
    duelStep(invited, { type: 'tick', round: 1 }, 15_000).phase,
    'closed',
  );

  const ready = duelStep(
    newDuel(1, 10, 0),
    { type: 'accept', side: 1, round: 1 },
    0,
  );
  assert.equal(duelStep(ready, { type: 'tick', round: 1 }, 29_999), ready);
  assert.equal(
    duelStep(ready, { type: 'tick', round: 1 }, 30_000).phase,
    'closed',
  );
});

test('settle awards one death and starts a fresh ready phase for the next round', () => {
  const fight = enterFight(newDuel(3, 25, 0), 0);

  const next = duelStep(
    fight,
    { type: 'settle', side: 0, round: 1, dead: [true, false] },
    10_000,
  );

  assert.equal(next.phase, 'ready');
  assert.equal(next.round, 2);
  assert.deepEqual(next.wins, [0, 1]);
  assert.equal(next.draws, 0);
  assert.deepEqual(next.ready, [false, false]);
  assert.equal(next.until, 40_000);
  assert.equal(next.winner, null);
});

test('best-of-one finishes after one win, while best-of-three needs two wins', () => {
  const oneRoundFight = enterFight(newDuel(1, 10, 0), 0);
  const oneRoundDone = duelStep(
    oneRoundFight,
    { type: 'settle', side: 1, round: 1, dead: [false, true] },
    10_000,
  );

  assert.equal(oneRoundDone.phase, 'result');
  assert.equal(oneRoundDone.until, 25_000);
  assert.equal(oneRoundDone.winner, 0);
  assert.deepEqual(oneRoundDone.wins, [1, 0]);

  let bestOfThree = enterFight(newDuel(3, 10, 0), 0);
  bestOfThree = duelStep(
    bestOfThree,
    { type: 'settle', side: 0, round: 1, dead: [false, true] },
    10_000,
  );
  bestOfThree = duelStep(
    bestOfThree,
    { type: 'ready', side: 0, round: 2 },
    11_000,
  );
  bestOfThree = duelStep(
    bestOfThree,
    { type: 'ready', side: 1, round: 2 },
    12_000,
  );
  bestOfThree = duelStep(bestOfThree, { type: 'tick' }, 15_000);
  bestOfThree = duelStep(
    bestOfThree,
    { type: 'settle', side: 1, round: 2, dead: [true, false] },
    50_000,
  );

  assert.equal(bestOfThree.phase, 'ready');
  assert.equal(bestOfThree.round, 3);
  assert.deepEqual(bestOfThree.wins, [1, 1]);

  bestOfThree = duelStep(
    bestOfThree,
    { type: 'ready', side: 0, round: 3 },
    51_000,
  );
  bestOfThree = duelStep(
    bestOfThree,
    { type: 'ready', side: 1, round: 3 },
    52_000,
  );
  bestOfThree = duelStep(bestOfThree, { type: 'tick' }, 55_000);
  bestOfThree = duelStep(
    bestOfThree,
    { type: 'settle', side: 1, round: 3, dead: [true, false] },
    60_000,
  );

  assert.equal(bestOfThree.phase, 'result');
  assert.equal(bestOfThree.winner, 1);
  assert.deepEqual(bestOfThree.wins, [1, 2]);
});

test('double deaths and fight timeout are draws with at most one replay', () => {
  const firstFight = enterFight(newDuel(1, 10, 0), 0);
  const firstDraw = duelStep(
    firstFight,
    { type: 'settle', side: 0, round: 1, dead: [true, true] },
    10_000,
  );

  assert.equal(firstDraw.phase, 'ready');
  assert.equal(firstDraw.round, 2);
  assert.equal(firstDraw.draws, 1);
  assert.deepEqual(firstDraw.wins, [0, 0]);

  const replay = enterFight(firstDraw, 11_000);
  const secondDraw = duelStep(replay, { type: 'tick' }, replay.until);

  assert.equal(secondDraw.phase, 'result');
  assert.equal(secondDraw.winner, null);
  assert.equal(secondDraw.draws, 2);
  assert.deepEqual(secondDraw.wins, [0, 0]);

  const timerDrawStart = enterFight(newDuel(3, 10, 0), 0);
  const timerDraw = duelStep(
    timerDrawStart,
    { type: 'tick' },
    timerDrawStart.until,
  );
  assert.equal(timerDraw.phase, 'ready');
  assert.equal(timerDraw.draws, 1);
  assert.deepEqual(timerDraw.wins, [0, 0]);
});

test('invalid, duplicate, stale-round and future-round events preserve identity', () => {
  const fight = enterFight(newDuel(1, 10, 0), 0);

  assert.equal(
    duelStep(
      fight,
      { type: 'settle', side: 0, round: 1, dead: [false, false] },
      10_000,
    ),
    fight,
  );
  assert.equal(
    duelStep(
      fight,
      { type: 'settle', side: 0, round: 2, dead: [true, false] },
      10_000,
    ),
    fight,
  );

  const draw = duelStep(
    fight,
    { type: 'settle', side: 0, round: 1, dead: [true, true] },
    10_000,
  );
  assert.equal(
    duelStep(
      draw,
      { type: 'settle', side: 1, round: 1, dead: [true, true] },
      10_001,
    ),
    draw,
  );
  assert.equal(
    duelStep(draw, { type: 'ready', side: 0, round: 1 }, 10_002),
    draw,
  );

  const oneReady = duelStep(
    draw,
    { type: 'ready', side: 0, round: 2 },
    10_003,
  );
  assert.equal(
    duelStep(oneReady, { type: 'ready', side: 0, round: 2 }, 10_004),
    oneReady,
  );
});

test('disconnect pauses and return resumes the same remaining time', () => {
  const fight = enterFight(newDuel(1, 10, 0), 0);
  const paused = duelStep(
    fight,
    { type: 'disconnect', side: 0, round: 1 },
    10_000,
  );

  assert.equal(paused.phase, 'pause');
  assert.equal(paused.until, 20_000);
  assert.deepEqual(paused.offline, [true, false]);
  assert.equal(
    duelStep(paused, { type: 'disconnect', side: 0, round: 1 }, 11_000),
    paused,
  );

  const returned = duelStep(
    paused,
    { type: 'return', side: 0, round: 1 },
    13_000,
  );
  assert.equal(returned.phase, 'fight');
  assert.equal(returned.until, fight.until - 10_000 + 13_000);
  assert.deepEqual(returned.offline, [false, false]);
});

test('disconnect edge cases close both-offline, invite, result and expire to a loss', () => {
  const invited = newDuel(1, 10, 0);
  const inviteClosed = duelStep(
    invited,
    { type: 'disconnect', side: 1, round: 1 },
    1,
  );
  assert.equal(inviteClosed.phase, 'closed');

  const fight = enterFight(newDuel(1, 10, 0), 0);
  const paused = duelStep(
    fight,
    { type: 'disconnect', side: 1, round: 1 },
    10_000,
  );
  assert.equal(
    duelStep(paused, { type: 'disconnect', side: 0, round: 1 }, 11_000).phase,
    'closed',
  );
  assert.equal(duelStep(paused, { type: 'tick' }, 19_999), paused);

  const forfeited = duelStep(paused, { type: 'tick' }, 20_000);
  assert.equal(forfeited.phase, 'result');
  assert.equal(forfeited.winner, 0);
  assert.equal(forfeited.until, 35_000);

  const resultClosed = duelStep(
    forfeited,
    { type: 'disconnect', side: 0, round: 1 },
    21_000,
  );
  assert.equal(resultClosed.phase, 'closed');
});

test('a pending rematch is closed by disconnect', () => {
  const fight = enterFight(newDuel(1, 10, 0), 0);
  const result = duelStep(
    fight,
    { type: 'settle', side: 0, round: 1, dead: [true, false] },
    10_000,
  );
  const pending = duelStep(
    result,
    { type: 'rematch', side: 0, round: 1 },
    11_000,
  );

  const closed = duelStep(
    pending,
    { type: 'disconnect', side: 1, round: 1 },
    12_000,
  );
  assert.equal(closed.phase, 'closed');
  assert.equal(closed.until, 12_000);
});

test('leave forfeits the whole match and pause timeout awards the opponent', () => {
  const fight = enterFight(newDuel(3, 10, 0), 0);
  const left = duelStep(
    fight,
    { type: 'leave', side: 0, round: 1 },
    10_000,
  );

  assert.equal(left.phase, 'result');
  assert.equal(left.winner, 1);
  assert.equal(left.until, 25_000);

  const paused = duelStep(
    fight,
    { type: 'disconnect', side: 0, round: 1 },
    10_000,
  );
  const expired = duelStep(paused, { type: 'tick' }, 20_000);
  assert.equal(expired.phase, 'result');
  assert.equal(expired.winner, 1);
});

test('rematch requires both sides before timeout and resets match state', () => {
  const fight = enterFight(newDuel(3, 75, 0), 0);
  const done = duelStep(
    fight,
    { type: 'settle', side: 0, round: 1, dead: [true, true] },
    10_000,
  );
  const result = duelStep(
    duelStep(
      duelStep(
        duelStep(done, { type: 'ready', side: 0, round: 2 }, 11_000),
        { type: 'ready', side: 1, round: 2 },
        12_000,
      ),
      { type: 'tick' },
      15_000,
    ),
    { type: 'tick' },
    195_000,
  );

  assert.equal(result.phase, 'result');
  assert.equal(result.winner, null);

  const oneRematch = duelStep(
    result,
    { type: 'rematch', side: 0, round: 2 },
    196_000,
  );
  assert.equal(oneRematch.phase, 'result');
  assert.equal(
    duelStep(oneRematch, { type: 'rematch', side: 0, round: 2 }, 196_001),
    oneRematch,
  );

  const restarted = duelStep(
    oneRematch,
    { type: 'rematch', side: 1, round: 2 },
    197_000,
  );
  assert.equal(restarted.phase, 'ready');
  assert.equal(restarted.best, 3);
  assert.equal(restarted.scored, 75);
  assert.equal(restarted.round, 3);
  assert.equal(restarted.until, 227_000);
  assert.equal(restarted.draws, 0);
  assert.deepEqual(restarted.wins, [0, 0]);
  assert.deepEqual(restarted.ready, [false, false]);
  assert.equal(restarted.winner, null);
});

test('rematch can be declined or expire, and ready expiration closes', () => {
  const fight = enterFight(newDuel(1, 10, 0), 0);
  const result = duelStep(
    fight,
    { type: 'settle', side: 0, round: 1, dead: [true, false] },
    10_000,
  );
  const oneRematch = duelStep(
    result,
    { type: 'rematch', side: 0, round: 1 },
    11_000,
  );

  assert.equal(
    duelStep(oneRematch, { type: 'decline', side: 1, round: 1 }, 12_000).phase,
    'closed',
  );
  assert.equal(oneRematch.phase, 'result');
  assert.equal(duelStep(oneRematch, { type: 'tick' }, 24_999), oneRematch);
  assert.equal(duelStep(oneRematch, { type: 'tick' }, 25_000).phase, 'closed');

  const restarted = duelStep(
    oneRematch,
    { type: 'rematch', side: 1, round: 1 },
    13_000,
  );
  assert.equal(duelStep(restarted, { type: 'tick' }, 42_999), restarted);
  assert.equal(duelStep(restarted, { type: 'tick' }, 43_000).phase, 'closed');
});

test('duelStep does not mutate frozen states', () => {
  const invited = newDuel(1, 10, 0);
  Object.freeze(invited.wins);
  Object.freeze(invited.ready);
  Object.freeze(invited.offline);
  Object.freeze(invited.rematch);
  Object.freeze(invited);

  const ready = duelStep(
    invited,
    { type: 'accept', side: 1, round: 1 },
    100,
  );

  assert.notEqual(ready, invited);
  assert.equal(invited.phase, 'invite');
  assert.equal(ready.phase, 'ready');
  assert.notEqual(ready.ready, invited.ready);
  assert.notEqual(ready.wins, invited.wins);
});
