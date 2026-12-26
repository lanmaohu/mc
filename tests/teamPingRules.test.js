import test from 'node:test';
import assert from 'node:assert/strict';

import {
  pingAlive,
  pingWait,
  sortPings,
} from '../scripts/teamPingRules.js';

test('pingWait enforces the three-second interval at its boundary', () => {
  assert.equal(pingWait([1_000], 2_500), 1_500);
  assert.equal(pingWait([1_000], 3_999), 1);
  assert.equal(pingWait([1_000], 4_000), 0);
  assert.equal(pingWait([], 4_000), 0);
});

test('pingWait limits a rolling window to three sends, allowing the boundary', () => {
  const sent = [3_000, 1_000, 2_000];
  const snapshot = [...sent];

  assert.equal(pingWait(sent, 10_500), 500);
  assert.equal(pingWait(sent, 10_999), 1);
  assert.equal(pingWait(sent, 11_000), 0);
  assert.deepEqual(sent, snapshot);
});

test('pingWait ignores sends aged out of the rolling window', () => {
  const sent = [1_000, 4_000, 8_000];

  assert.equal(pingWait(sent, 11_000), 0);
  assert.equal(pingWait([9_000, 10_000, 11_000], 11_500), 7_500);
});

test('pingAlive accepts only supported kinds and expires at thirty seconds', () => {
  for (const kind of ['meet', 'danger', 'help', 'resource']) {
    assert.equal(pingAlive({ at: 1_000, kind }, 30_999), true);
    assert.equal(pingAlive({ at: 1_000, kind }, 31_000), false);
  }

  assert.equal(pingAlive({ at: 1_000, kind: 'other' }, 2_000), false);
  assert.equal(pingAlive(null, 2_000), false);
  assert.equal(pingAlive({ at: 2_000, kind: 'meet' }, 1_999), false);
});

test('sortPings orders by priority and then newest without mutating the input', () => {
  const list = [
    { id: 'old-danger', kind: 'danger', at: 10 },
    { id: 'new-resource', kind: 'resource', at: 100 },
    { id: 'new-help', kind: 'help', at: 80 },
    { id: 'new-meet', kind: 'meet', at: 70 },
    { id: 'new-danger', kind: 'danger', at: 20 },
  ];
  const snapshot = list.map((ping) => ({ ...ping }));

  const sorted = sortPings(list);

  assert.deepEqual(
    sorted.map((ping) => ping.id),
    ['new-danger', 'old-danger', 'new-help', 'new-meet', 'new-resource'],
  );
  assert.notEqual(sorted, list);
  assert.deepEqual(list, snapshot);
});
