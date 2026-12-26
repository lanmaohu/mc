import assert from 'node:assert/strict';
import test from 'node:test';
import {
  escortEligible,
  escortStartError,
  escortStep
} from '../scripts/escortRules.js';

const initial = () => ({
  elapsed: 0,
  blocked: 0,
  disconnected: 0,
  hearts: 3,
  wave: 0
});

const frame = (overrides = {}) => ({
  dt: 0,
  near: true,
  online: true,
  blocked: false,
  progress: 0,
  arrivals: 0,
  skip: false,
  night: false,
  empty: false,
  ...overrides
});

test('escort start accepts exact boundaries and explains every blocker', () => {
  const ready = {
    won: true,
    distance: 5,
    secondsLeft: 75,
    active: false,
    night: false,
    cooldown: 0,
    length: 36
  };

  assert.equal(escortStartError(ready), '');
  assert.equal(escortStartError({ ...ready, length: 48 }), '');
  assert.match(escortStartError({ ...ready, won: false }), /守城/);
  assert.match(escortStartError({ ...ready, distance: 5.01 }), /南门/);
  assert.equal(
    escortStartError({ ...ready, secondsLeft: 74.99 }),
    '等下一个清晨'
  );
  assert.match(escortStartError({ ...ready, active: true }), /已有/);
  assert.match(escortStartError({ ...ready, night: true }), /夜间/);
  assert.match(escortStartError({ ...ready, cooldown: 0.1 }), /15 秒/);
  assert.match(escortStartError({ ...ready, length: 35.9 }), /地形/);
  assert.match(escortStartError({ ...ready, length: 48.1 }), /地形/);
  assert.match(escortStartError({ ...ready, length: Number.NaN }), /地形/);
});

test('a paused escort keeps its countdown and never mutates caller state', () => {
  const before = initial();
  const input = frame({ dt: 1, near: false, progress: 0 });
  const after = escortStep(before, input);

  assert.deepEqual(before, initial());
  assert.notStrictEqual(after, before);
  assert.deepEqual(after, {
    ...initial(),
    elapsed: 1,
    outcome: '',
    reason: '',
    warning: false
  });
  assert.equal(input.progress, 0, 'movement remains externally managed');
  assert.equal(
    'companions' in after,
    false,
    'runtime pets and other companions stay outside this rule state'
  );
});

test('route progress raises cumulative wave counts without regressing', () => {
  let state = escortStep(initial(), frame({ progress: 0.33 }));
  assert.equal(state.wave, 0);

  state = escortStep(state, frame({ progress: 1 / 3 }));
  assert.equal(state.wave, 1);
  state = escortStep(state, frame({ progress: 0.5 }));
  assert.equal(state.wave, 1);
  state = escortStep(state, frame({ progress: 2 / 3 }));
  assert.equal(state.wave, 2);
  state = escortStep(state, frame({ progress: 0.1 }));
  assert.equal(state.wave, 2);

  const jumped = escortStep(initial(), frame({ progress: 0.9 }));
  assert.equal(jumped.wave, 2, 'the caller can spawn both due waves');
});

test('blocked routes warn after five seconds, reset on clearing, and abort at twelve', () => {
  let state = escortStep(initial(), frame({ dt: 4.9, blocked: true }));
  assert.equal(state.warning, false);
  assert.equal(state.outcome, '');

  state = escortStep(state, frame({ dt: 0.1, blocked: true }));
  assert.equal(state.blocked, 5);
  assert.equal(state.warning, true);
  assert.equal(state.outcome, '');

  state = escortStep(state, frame({ dt: 1, blocked: false }));
  assert.equal(state.blocked, 0);
  assert.equal(state.warning, false);
  assert.equal(state.elapsed, 6);

  state = escortStep(state, frame({ dt: 11.9, blocked: true }));
  assert.equal(state.outcome, '');
  state = escortStep(state, frame({ dt: 0.1, blocked: true }));
  assert.equal(state.outcome, 'abort');
  assert.equal(state.reason, '路线持续堵塞');
  assert.equal(state.warning, false);
});

test('losing the last heart is a loss before every other terminal condition', () => {
  const state = escortStep(initial(), frame({
    dt: 60,
    progress: 1,
    arrivals: 3,
    skip: true,
    night: true,
    empty: true,
    blocked: true,
    online: false
  }));

  assert.equal(state.hearts, 0);
  assert.equal(state.outcome, 'loss');
  assert.equal(state.reason, '肥鱼生命耗尽');

  const partial = escortStep(initial(), frame({ arrivals: 9 }));
  assert.equal(partial.hearts, 0, 'hearts never become negative');
});

test('all participants get a fifteen-second disconnect grace and reconnect resets it', () => {
  let state = escortStep(initial(), frame({ dt: 10, online: false }));
  assert.equal(state.outcome, '');
  assert.equal(state.disconnected, 10);

  state = escortStep(state, frame({ dt: 4.9, online: false }));
  assert.equal(state.outcome, '');
  state = escortStep(state, frame({ dt: 0.1, online: true }));
  assert.equal(state.outcome, '');
  assert.equal(state.disconnected, 0);

  state = escortStep(state, frame({ dt: 14.9, online: false }));
  assert.equal(state.outcome, '');
  state = escortStep(state, frame({ dt: 0.1, online: false }));
  assert.equal(state.outcome, 'abort');
  assert.equal(state.reason, '参与者掉线超过 15 秒');
});

test('skip, night, exit, and timeout terminate or retry under the documented rules', () => {
  for (const overrides of [
    { skip: true },
    { night: true },
    { empty: true }
  ]) {
    const stopped = escortStep(initial(), frame(overrides));
    assert.equal(stopped.outcome, 'abort');
    const stale = escortStep(stopped, frame({
      dt: 60,
      progress: 1
    }));
    assert.deepEqual(stale, stopped, 'a terminal round cannot change later');
  }

  const timedOut = escortStep(initial(), frame({ dt: 60 }));
  assert.equal(timedOut.outcome, 'loss');
  assert.equal(timedOut.reason, '护送超时');

  const retried = escortStep(initial(), frame({
    dt: 1,
    progress: 1
  }));
  assert.equal(retried.outcome, 'win');
  assert.equal(retried.reason, '护送成功');
});

test('arrival needs both a survivor nearby and online participants', () => {
  const alone = escortStep(initial(), frame({
    dt: 1,
    progress: 1,
    near: false,
    online: true
  }));
  assert.equal(alone.outcome, '');

  const offline = escortStep(alone, frame({
    dt: 1,
    progress: 1,
    near: true,
    online: false
  }));
  assert.equal(offline.outcome, '');

  const won = escortStep(offline, frame({
    dt: 1,
    progress: 1
  }));
  assert.equal(won.outcome, 'win');
  assert.equal(won.elapsed, 3);
});

test('participation requires final presence plus five nearby seconds or an event kill', () => {
  assert.equal(escortEligible({ seconds: 5, kills: 0, near: true }), true);
  assert.equal(escortEligible({ seconds: 0, kills: 1, near: true }), true);
  assert.equal(escortEligible({ seconds: 4.9, kills: 0, near: true }), false);
  assert.equal(escortEligible({ seconds: 12, kills: 2, near: false }), false);
  assert.equal(escortEligible({ seconds: -1, kills: -1, near: true }), false);
});
