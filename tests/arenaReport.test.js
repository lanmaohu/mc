import assert from 'node:assert/strict';
import test from 'node:test';
import { arenaReports } from '../scripts/arenaReport.js';

function emptyReport(reason) {
  return {
    dealt: 0,
    taken: 0,
    kills: 0,
    net: 0,
    reason,
    sources: { melee: 0, arrow: 0, throw: 0, counter: 0 }
  };
}

test('arenaReports returns an empty map for missing or empty data', () => {
  assert.deepEqual(arenaReports([], 'clear'), new Map());
  assert.deepEqual(arenaReports(null, 'clear'), new Map());
  assert.deepEqual(arenaReports(undefined, undefined), new Map());
  assert.deepEqual(arenaReports([null, 3, 'bad'], 'clear'), new Map());
});

test('arenaReports uses actual HP loss and records each direct source', () => {
  const hits = [
    { from: 'a', to: 'b', kind: 'melee', before: 30, after: 20, kill: false, transfer: 0 },
    { from: 'b', to: 'a', kind: 'arrow', before: 20, after: 12, kill: false, transfer: 0 },
    { from: 'a', to: 'b', kind: 'throw', before: 8, after: 0, kill: true, transfer: 9 },
    { from: 'b', to: 'a', kind: 'counter', before: 5, after: 2, kill: false, transfer: 0 }
  ];
  const snapshot = structuredClone(hits);
  const reports = arenaReports(hits, 'death');

  assert.deepEqual(reports.get('a'), {
    dealt: 18,
    taken: 11,
    kills: 1,
    net: 9,
    reason: 'death',
    sources: { melee: 10, arrow: 0, throw: 8, counter: 0 }
  });
  assert.deepEqual(reports.get('b'), {
    dealt: 11,
    taken: 18,
    kills: 0,
    net: -9,
    reason: 'death',
    sources: { melee: 0, arrow: 8, throw: 0, counter: 3 }
  });
  assert.deepEqual(hits, snapshot);
  assert.equal(reports.size, 2);
});

test('other, unattributed, invalid, healing, and zero-loss events never add direct damage', () => {
  const hits = [
    { from: 'a', to: 'b', kind: 'other', before: 97, after: 88, kill: true, transfer: 9 },
    { from: null, to: 'c', kind: 'melee', before: 20, after: 4, kill: true, transfer: 3 },
    { from: 'a', to: 'b', kind: 'melee', before: 12, after: 14, kill: false, transfer: -8 },
    { from: 'a', to: 'b', kind: 'arrow', before: 0, after: 0, kill: false, transfer: NaN },
    { from: 'a', to: 'b', kind: 'combust', before: 9, after: 2, kill: false, transfer: 2 }
  ];
  const reports = arenaReports(hits, 'all-dead');

  assert.deepEqual(reports.get('a'), {
    ...emptyReport('all-dead'),
    kills: 1,
    net: 11
  });
  assert.deepEqual(reports.get('b'), {
    ...emptyReport('all-dead'),
    net: -11
  });
  assert.deepEqual(reports.get('c'), {
    ...emptyReport('all-dead'),
    net: -3
  });
  assert.equal(reports.has(null), false);
  assert.equal(reports.size, 3);
});

test('a counter-attack double kill transfers both sides once in the same round report', () => {
  const hits = [
    { from: 'a', to: 'b', kind: 'melee', before: 6, after: 0, kill: true, transfer: 9 },
    { from: 'b', to: 'a', kind: 'counter', before: 5, after: 0, kill: true, transfer: 4 }
  ];
  const reports = arenaReports(hits, 'double-kill');

  assert.deepEqual(reports.get('a'), {
    dealt: 6,
    taken: 5,
    kills: 1,
    net: 5,
    reason: 'double-kill',
    sources: { melee: 6, arrow: 0, throw: 0, counter: 0 }
  });
  assert.deepEqual(reports.get('b'), {
    dealt: 5,
    taken: 6,
    kills: 1,
    net: -5,
    reason: 'double-kill',
    sources: { melee: 0, arrow: 0, throw: 0, counter: 5 }
  });
  assert.equal(reports.size, 2);
});

test('fractional actual HP and transfers remain exact rather than using nominal damage', () => {
  const reports = arenaReports([
    { from: 'a', to: 'b', kind: 'melee', before: 3.75, after: 0.5, kill: false, transfer: 2.5 }
  ], 'manual');

  assert.equal(reports.get('a').dealt, 3.25);
  assert.equal(reports.get('a').net, 2.5);
  assert.equal(reports.get('b').taken, 3.25);
  assert.equal(reports.get('b').net, -2.5);
});
