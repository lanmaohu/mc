import assert from 'node:assert/strict';
import test from 'node:test';
import { ASSIST_WINDOW_MS, AssistLedger } from '../scripts/assistScore.js';

test('confirmed damage counts at 10 seconds, expires after it, and settles once', () => {
  const ledger = new AssistLedger();
  ledger.record('on-time', 'HELPER', 500);
  ledger.record('expired', 'HELPER', 499);
  assert.deepEqual(ledger.settle('on-time', 'KILLER', 30, 500 + ASSIST_WINDOW_MS),
    [{ ownerKey: 'HELPER', points: 3 }]);
  assert.deepEqual(ledger.settle('on-time', 'KILLER', 30, 500 + ASSIST_WINDOW_MS), []);
  assert.deepEqual(ledger.settle('expired', 'KILLER', 30, 500 + ASSIST_WINDOW_MS), []);
});

test('assists split a fixed budget by most recent hit and then by stable role', () => {
  const ledger = new AssistLedger();
  ledger.record('monster', 'ZED', 101);
  ledger.record('monster', 'ANNE', 101);
  ledger.record('monster', 'CHRIS', 100);
  ledger.record('monster', 'CHRIS', 102);
  ledger.record('monster', 'KILLER', 103);
  assert.deepEqual(ledger.settle('monster', 'KILLER', 25, 150), [
    { ownerKey: 'CHRIS', points: 1 }, { ownerKey: 'ANNE', points: 1 }
  ]);

  ledger.record('sunburn', 'ANNE', 150);
  assert.deepEqual(ledger.settle('sunburn', null, 30, 151), []);
});
