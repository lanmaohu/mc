import assert from 'node:assert/strict';
import test from 'node:test';

import {
  recoveryAction,
  recoveryStatus,
  sameRun,
} from '../scripts/rideRecovery.js';

test('recoveryAction finishes only for started or unresolved saves', () => {
  for (const error of ['', undefined, 'save_failed', 'not_ready']) {
    assert.equal(recoveryAction(error), 'finish');
  }

  for (const error of ['stale', 'unregistered', 'network', null]) {
    assert.equal(recoveryAction(error), 'expired');
  }
});

test('recoveryStatus distinguishes success, terminal failure, and retry', () => {
  assert.deepEqual(recoveryStatus(''), { retry: false, text: '' });
  assert.deepEqual(recoveryStatus(undefined), { retry: false, text: '' });
  assert.deepEqual(recoveryStatus('unregistered'), {
    retry: false,
    text: '本局未登记，成绩未保存',
  });
  assert.deepEqual(recoveryStatus('stale'), {
    retry: false,
    text: '本轮已失效，未写入纪录',
  });

  for (const error of ['save_failed', 'not_ready', 'network', null]) {
    assert.deepEqual(recoveryStatus(error), {
      retry: true,
      text: '个人纪录未保存，请重试',
    });
  }
});

test('sameRun requires a non-empty id and matching active session keys', () => {
  const ride = {
    ticket: 'ticket-7',
    sessionKey: 'session-a',
    session: { panel: { pageKey: 'session-a' } },
  };

  assert.equal(sameRun(ride, 'ticket-7', 'session-a'), true);
  assert.equal(
    sameRun(
      {
        ticket: 0,
        sessionKey: 'session-a',
        session: { panel: { pageKey: 'session-a' } },
      },
      0,
      'session-a',
    ),
    true,
  );
});

test('sameRun rejects missing, mismatched, and cross-role old data', () => {
  const ride = {
    ticket: 'ticket-7',
    sessionKey: 'session-a',
    session: { panel: { pageKey: 'session-a' } },
  };

  assert.equal(sameRun(ride, '', 'session-a'), false);
  assert.equal(sameRun(ride, undefined, 'session-a'), false);
  assert.equal(sameRun(ride, 'ticket-8', 'session-a'), false);
  assert.equal(sameRun(ride, 'ticket-7', 'session-b'), false);
  assert.equal(sameRun(ride, 'ticket-7', ''), false);
  assert.equal(sameRun(ride, 'ticket-7', undefined), false);
  assert.equal(
    sameRun(
      {
        ...ride,
        session: { panel: { pageKey: 'session-b' } },
      },
      'ticket-7',
      'session-a',
    ),
    false,
  );
  assert.equal(
    sameRun(
      {
        ticket: 'ticket-7',
        sessionKey: 'session-a',
      },
      'ticket-7',
      'session-a',
    ),
    false,
  );
  assert.equal(sameRun(null, 'ticket-7', 'session-a'), false);
});
