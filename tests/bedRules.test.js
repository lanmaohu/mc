import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bedCells,
  bedSleepDecision,
  claimBed,
  inspectBed,
  sleepDawnDue
} from '../scripts/bedRules.js';

const EMPTY_INSPECTION = {
  supported: false,
  sand: false,
  covered: false
};

function terrainReader(entries) {
  const blocks = new Map(
    Object.entries(entries).map(([position, id]) => [position, id])
  );
  return (x, y, z) => blocks.get(`${x},${y},${z}`) ?? 0;
}

test('BD-01 bedCells returns the head first in all four directions', () => {
  const cases = [
    [4, 5, 6, 0, { x: 5, y: 5, z: 6 }, { x: 4, y: 5, z: 6 }],
    [4, 5, 6, 1, { x: 4, y: 5, z: 7 }, { x: 4, y: 5, z: 6 }],
    [4, 5, 6, 2, { x: 3, y: 5, z: 6 }, { x: 4, y: 5, z: 6 }],
    [4, 5, 6, 3, { x: 4, y: 5, z: 5 }, { x: 4, y: 5, z: 6 }]
  ];

  for (const [x, y, z, direction, head, foot] of cases) {
    assert.deepEqual(bedCells(x, y, z, direction), [head, foot]);
  }
});

test('BD-01 bedCells rejects invalid input and overflowing head cells', () => {
  const invalidCoordinates = [
    [0.5, 1, 2],
    [1, Number.POSITIVE_INFINITY, 2],
    [1, 2, Number.NaN],
    [Number.MAX_SAFE_INTEGER + 1, 2, 3],
    [1, 2, '3']
  ];
  for (const coordinates of invalidCoordinates) {
    assert.deepEqual(bedCells(...coordinates, 0), []);
  }

  for (const direction of [-1, 4, 1.5, '0', null, undefined]) {
    assert.deepEqual(bedCells(0, 1, 0, direction), []);
  }

  assert.deepEqual(bedCells(Number.MAX_SAFE_INTEGER, 1, 0, 0), []);
  assert.deepEqual(bedCells(Number.MIN_SAFE_INTEGER, 1, 0, 2), []);
  assert.deepEqual(bedCells(Number.MAX_SAFE_INTEGER, 1, 0, 2), [
    { x: Number.MAX_SAFE_INTEGER - 1, y: 1, z: 0 },
    { x: Number.MAX_SAFE_INTEGER, y: 1, z: 0 }
  ]);
});

test('BD-02 inspectBed requires support below both cells', () => {
  const cells = bedCells(4, 5, 6, 0);
  const completeTerrain = {
    '4,4,6': 3,
    '5,4,6': 4
  };

  assert.deepEqual(
    inspectBed(
      cells,
      terrainReader(completeTerrain),
      { isSolid: (id) => id !== 0, isSand: (id) => id === 9 }
    ),
    { supported: true, sand: false, covered: false }
  );

  assert.deepEqual(
    inspectBed(
      cells,
      terrainReader({ '4,4,6': 3 }),
      { isSolid: (id) => id !== 0, isSand: (id) => id === 9 }
    ),
    EMPTY_INSPECTION
  );

  assert.deepEqual(
    inspectBed(
      cells,
      terrainReader({ '5,4,6': 4 }),
      { isSolid: (id) => id !== 0, isSand: (id) => id === 9 }
    ),
    EMPTY_INSPECTION
  );
});

test('BD-02 inspectBed detects sand below either cell and cover above either cell', () => {
  const cells = bedCells(4, 5, 6, 0);
  const classifiers = {
    isSolid: (id) => id === 3,
    isSand: (id) => id === 9
  };

  assert.deepEqual(
    inspectBed(
      cells,
      terrainReader({ '4,4,6': 3, '5,4,6': 9 }),
      classifiers
    ),
    { supported: false, sand: true, covered: false }
  );
  assert.deepEqual(
    inspectBed(
      cells,
      terrainReader({ '4,4,6': 9, '5,4,6': 3 }),
      classifiers
    ),
    { supported: false, sand: true, covered: false }
  );

  for (const cover of ['4,6,6', '5,6,6']) {
    assert.deepEqual(
      inspectBed(
        cells,
        terrainReader({
          '4,4,6': 3,
          '5,4,6': 3,
          [cover]: 3
        }),
        classifiers
      ),
      { supported: true, sand: false, covered: true }
    );
  }
});

test('BD-08 inspectBed fails closed for missing or broken inputs', () => {
  const cells = bedCells(4, 5, 6, 0);
  const blockAt = () => 0;
  const classifiers = {
    isSolid: () => false,
    isSand: () => false
  };

  const brokenCases = [
    [cells, null, classifiers],
    [null, blockAt, classifiers],
    [cells.slice(0, 1), blockAt, classifiers],
    [[cells[0], cells[0]], blockAt, classifiers],
    [[{ x: 0.5, y: 1, z: 0 }, cells[1]], blockAt, classifiers],
    [cells, blockAt, null],
    [cells, blockAt, { isSolid: () => false }],
    [cells, () => undefined, classifiers],
    [cells, () => Number.NaN, classifiers],
    [cells, () => {
      throw new Error('missing world');
    }, classifiers],
    [cells, blockAt, {
      isSolid: () => {
        throw new Error('broken classifier');
      },
      isSand: () => false
    }]
  ];

  for (const args of brokenCases) {
    assert.deepEqual(inspectBed(...args), EMPTY_INSPECTION);
  }

  assert.deepEqual(
    inspectBed(
      [{ x: 0, y: Number.MAX_SAFE_INTEGER, z: 0 }, {
        x: 1,
        y: Number.MAX_SAFE_INTEGER,
        z: 0
      }],
      blockAt,
      classifiers
    ),
    EMPTY_INSPECTION
  );
});

test('BD-03 claimBed only assigns a nonempty actor to an absent owner', () => {
  assert.equal(claimBed(null, 'owner-a'), 'owner-a');
  assert.equal(claimBed(undefined, 'owner-b'), 'owner-b');
  assert.equal(claimBed('owner-a', 'owner-b'), 'owner-a');
  assert.equal(claimBed('', 'owner-b'), '');
  assert.equal(claimBed(null, ''), null);
  assert.equal(claimBed(undefined, '   '), '   ');
  assert.equal(claimBed(null, 42), null);
  assert.equal(claimBed(null, new String('owner-c')), null);
});

test('BD-04 bedSleepDecision applies day, unavailable, explode, trapped, sleep precedence', () => {
  assert.equal(
    bedSleepDecision({
      night: false,
      available: false,
      supported: false,
      sand: true,
      covered: true
    }),
    'day'
  );
  assert.equal(
    bedSleepDecision({
      night: true,
      available: false,
      supported: false,
      sand: true,
      covered: true
    }),
    'unavailable'
  );
  assert.equal(
    bedSleepDecision({
      night: true,
      available: true,
      supported: false,
      sand: false,
      covered: false
    }),
    'unavailable'
  );
  assert.equal(
    bedSleepDecision({
      night: true,
      available: true,
      supported: true,
      sand: false,
      covered: true
    }),
    'trapped'
  );
  assert.equal(
    bedSleepDecision({
      night: true,
      available: true,
      supported: true,
      sand: false,
      covered: false
    }),
    'sleep'
  );
});

test('BD-05 sand takes priority over a covered bed', () => {
  assert.equal(
    bedSleepDecision({
      night: true,
      available: true,
      supported: true,
      sand: true,
      covered: true
    }),
    'explode'
  );
});

test('BD-06 sleepDawnDue triggers inclusively at three seconds on the same night', () => {
  const due = {
    now: 10_000,
    startedAt: 7_000,
    isNight: true,
    nightDay: 2,
    currentDay: 2,
    eligible: true
  };

  assert.equal(sleepDawnDue({ ...due, now: 9_999 }), false);
  assert.equal(sleepDawnDue(due), true);
  assert.equal(sleepDawnDue({ ...due, now: 10_001 }), true);
});

test('BD-06 sleepDawnDue requires eligibility and the unchanged night phase and day', () => {
  const due = {
    now: 10_000,
    startedAt: 7_000,
    isNight: true,
    nightDay: 2,
    currentDay: 2,
    eligible: true
  };

  assert.equal(sleepDawnDue({ ...due, eligible: false }), false);
  assert.equal(sleepDawnDue({ ...due, isNight: false }), false);
  assert.equal(sleepDawnDue({ ...due, currentDay: 3 }), false);
  assert.equal(sleepDawnDue({ ...due, nightDay: 1 }), false);
  assert.equal(sleepDawnDue({ ...due, now: 6_999 }), false);
  assert.equal(sleepDawnDue({ ...due, currentDay: undefined, nightDay: undefined }), false);
  assert.equal(sleepDawnDue({ ...due, now: Number.NaN }), false);
  assert.equal(sleepDawnDue({ ...due, startedAt: Number.POSITIVE_INFINITY }), false);
  assert.equal(sleepDawnDue(null), false);

  assert.equal(sleepDawnDue(due), true);
  assert.equal(sleepDawnDue({ ...due, isNight: false }), false);
  assert.equal(sleepDawnDue({ ...due, currentDay: 3 }), false);
});
