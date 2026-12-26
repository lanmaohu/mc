import test from 'node:test';
import assert from 'node:assert/strict';
import { boostSpeed, validPress, voteReplay } from '../scripts/snow/sledTeam.js';

test('boostSpeed accepts the inclusive press window and caps at 23', () => {
  assert.equal(boostSpeed(10, 1000, 200, false), 10 * 1.12);
  assert.equal(boostSpeed(10, 1000, 1250), 10 * 1.12);
  assert.equal(boostSpeed(0, 0, 0), 0);
  assert.equal(boostSpeed(23, 1000, 1000), 23);
});

test('boostSpeed rejects invalid, used, and out-of-window presses', () => {
  assert.equal(boostSpeed(-0.01, 1000, 1000), null);
  assert.equal(boostSpeed(23.01, 1000, 1000), null);
  assert.equal(boostSpeed(10, -1, 0), null);
  assert.equal(boostSpeed(10, 0, Infinity), null);
  assert.equal(boostSpeed(10, 1000, 199), null);
  assert.equal(boostSpeed(10, 1000, 1251), null);
  assert.equal(boostSpeed(10, 1000, 1000, true), null);
});

test('validPress requires a newer safe sequence in the expected rear-seat round', () => {
  assert.equal(validPress(0, 1, 3, 3, 'rear'), true);
  assert.equal(validPress(4, 5, 3.5, 3.5, 'rear'), true);
  assert.equal(validPress(4, 4, 3, 3, 'rear'), false);
  assert.equal(validPress(4, 3, 3, 3, 'rear'), false);
  assert.equal(validPress(-1, 1, 3, 3, 'rear'), false);
  assert.equal(validPress(0, Number.MAX_SAFE_INTEGER + 1, 3, 3, 'rear'), false);
  assert.equal(validPress(0, 1, 3, 4, 'rear'), false);
  assert.equal(validPress(0, 1, 0, 0, 'rear'), false);
  assert.equal(validPress(0, 1, 3, 3, 'front'), false);
});

test('voteReplay reaches agreement in either seat order and clears the poll', () => {
  const first = voteReplay(null, 'front', 'same', 2, 100);
  assert.deepEqual(first, {
    poll: { round: 2, until: 15100, front: 'same', rear: null },
    decision: 'wait'
  });
  assert.deepEqual(voteReplay(first.poll, 'rear', 'same', 2, 500), {
    poll: null,
    decision: 'same'
  });

  const rearFirst = voteReplay(null, 'rear', 'swap', 3, 0);
  assert.deepEqual(voteReplay(rearFirst.poll, 'front', 'swap', 3, 10), {
    poll: null,
    decision: 'swap'
  });
});

test('voteReplay retains disagreements, clears cancellations, and expires at the boundary', () => {
  const first = voteReplay(null, 'front', 'same', 1, 1000);
  assert.deepEqual(voteReplay(first.poll, 'rear', 'swap', 1, 2000), {
    poll: { ...first.poll, rear:'swap' },
    decision: 'conflict'
  });
  assert.deepEqual(voteReplay(first.poll, 'rear', 'cancel', 1, 2000), {
    poll: null,
    decision: 'cancel'
  });
  assert.deepEqual(voteReplay(first.poll, 'rear', 'same', 1, 16000), {
    poll: null,
    decision: 'cancel'
  });
  assert.equal(voteReplay(first.poll, 'front', 'same', 1, 15999).decision, 'wait');
});

test('duplicate votes are idempotent and never extend the first-vote window', () => {
  const first = voteReplay(null, 'front', 'same', 5, 250);
  const duplicate = voteReplay(first.poll, 'front', 'same', 5, 14000);
  assert.deepEqual(duplicate, {
    poll: { round: 5, until: 15250, front: 'same', rear: null },
    decision: 'wait'
  });
  const changed = voteReplay(duplicate.poll, 'front', 'swap', 5, 15000);
  assert.deepEqual(changed.poll, {
    round: 5, until: 15250, front: 'swap', rear: null
  });
  assert.deepEqual(voteReplay(changed.poll, 'rear', 'swap', 5, 15250), {
    poll: null,
    decision: 'cancel'
  });
});

test('voteReplay rejects stale rounds without disturbing the active poll', () => {
  const first = voteReplay(null, 'rear', 'same', 4, 100);
  assert.deepEqual(voteReplay(first.poll, 'front', 'same', 3, 200), {
    poll: first.poll,
    decision: 'invalid'
  });
});

test('voteReplay rejects malformed input and clears a malformed poll', () => {
  assert.deepEqual(voteReplay(null, 'middle', 'same', 1, 0), {
    poll: null,
    decision: 'invalid'
  });
  assert.deepEqual(voteReplay(null, 'front', 'maybe', 1, 0), {
    poll: null,
    decision: 'invalid'
  });
  assert.deepEqual(voteReplay(null, 'front', 'same', 0, 0), {
    poll: null,
    decision: 'invalid'
  });
  assert.deepEqual(voteReplay(null, 'front', 'same', 1, -1), {
    poll: null,
    decision: 'invalid'
  });
  assert.deepEqual(voteReplay({ round: 1 }, 'front', 'same', 1, 0), {
    poll: null,
    decision: 'invalid'
  });
});
