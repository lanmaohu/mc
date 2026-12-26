import assert from 'node:assert/strict';
import test from 'node:test';
import {
  POLLUTION_BLOCK_ID,
  POLLUTION_CHANCES,
  POLLUTION_DELAY_MS,
  isPollutionPosition,
  planPollutionStep,
  pollutionReadCells
} from '../scripts/pollutionRules.js';

function reader(cells) {
  return (x, y, z) => cells.get(`${x},${y},${z}`) ?? 0;
}

function fixedRandom(...values) {
  let index = 0;
  return () => values[Math.min(index++, values.length - 1)] ?? 0;
}

function throwingRandom() {
  return () => {
    throw new Error('random must not be called');
  };
}

test('pollution constants and safe integer positions match the integration contract', () => {
  assert.equal(POLLUTION_BLOCK_ID, 21);
  assert.equal(POLLUTION_DELAY_MS, 1000);
  assert.deepEqual(POLLUTION_CHANCES, [0.50, 0.25, 0.15, 0.10, 0.05, 0]);

  assert.equal(isPollutionPosition({ x: -10, y: 1, z: 20 }), true);
  assert.equal(isPollutionPosition({ x: 10, y: 31, z: -20 }), true);
  for (const position of [
    null,
    { x: 0, y: -4, z: 0 },
    { x: 0, y: 32, z: 0 },
    { x: 0, y: 1.5, z: 0 },
    { x: Number.MAX_SAFE_INTEGER + 1, y: 2, z: 0 }
  ]) {
    assert.equal(isPollutionPosition(position), false);
  }
});

test('read cells form unique Manhattan diamonds and use radius 2 only initially', () => {
  const initial = pollutionReadCells({ position: { x: 5, y: 7, z: -3 }, templateId: null, round: 0 });
  const followUp = pollutionReadCells({ position: { x: 5, y: 7, z: -3 }, templateId: 2, round: 1 });

  assert.equal(initial.length, 25);
  assert.equal(followUp.length, 7);
  assert.deepEqual(initial[0], { x: 5, y: 7, z: -3 });
  assert.deepEqual(followUp[0], { x: 5, y: 7, z: -3 });
  assert.equal(new Set(initial.map(({x, y, z}) => `${x},${y},${z}`)).size, initial.length);
  assert.ok(initial.some(({x, y, z}) => x === 7 && y === 7 && z === -3));
  assert.ok(!initial.some(({x, y, z}) => x === 7 && y === 7 && z === -2));
  assert.ok(followUp.every(({x, y, z}) => Math.abs(x - 5) + Math.abs(y - 7) + Math.abs(z + 3) <= 1));
});

test('equal contact areas use the random draw instead of adjacent support', () => {
  const cells = new Map([
    ['0,5,0', 21],
    ['1,5,0', 2],
    ['-1,5,0', 3],
    ['1,4,0', 2],
    ['1,5,1', 2],
    ['2,5,0', 8]
  ]);

  const result = planPollutionStep(
    { position: { x: 0, y: 5, z: 0 }, templateId: null, round: 0 },
    reader(cells),
    () => 0.999
  );

  assert.deepEqual(result, {
    edits: [
      { x: 0, y: 5, z: 0, blockId: 2 },
      { x: 2, y: 5, z: 0, blockId: 2 }
    ],
    next: null
  });
});

test('larger physical contact wins, while equal areas select either candidate', () => {
  const cells = new Map([['0,5,0', 21], ['1,5,0', 3], ['-1,5,0', 2], ['-1,4,0', 2]]);
  const job = { position: { x: 0, y: 5, z: 0 }, templateId: null, round: 0 };
  const weighted = planPollutionStep(job, reader(cells), throwingRandom(), x => x === 1 ? 0.5 : 1);
  assert.equal(weighted.edits[0].blockId, 2);
  assert.equal(planPollutionStep(job, reader(cells), () => 0).edits[0].blockId, 2);
  assert.equal(planPollutionStep(job, reader(cells), () => 0.99).edits[0].blockId, 3);
});

test('the exact whitelist converts, while protected and same-template blocks remain', () => {
  const conversions = [
    [0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [6, 0], [7, 0], [8, 0],
    [10, 0], [11, 0], [12, 0], [13, 0], [14, 0], [15, 0], [16, 0],
    [17, 0], [18, 0], [19, 0], [20, 0]
  ];
  const eligible = new Set([1, 2, 3, 6, 7, 8, 10, 11, 12, 14]);

  for (const [blockId] of conversions) {
    const cells = new Map([
      ['0,5,0', 21],
      ['1,5,0', blockId]
    ]);
    const result = planPollutionStep(
      { position: { x: 0, y: 5, z: 0 }, templateId: null, round: 0 },
      reader(cells),
      () => 0.999
    );

    if (!eligible.has(blockId)) {
      assert.deepEqual(result, { edits: [], next: null }, `block ${blockId} must not seed pollution`);
      continue;
    }
    assert.deepEqual(
      result,
      { edits: [{ x: 0, y: 5, z: 0, blockId }], next: null },
      `block ${blockId}`
    );
  }

  const floor = new Map([['0,-3,0', 21], ['0,-4,0', 2]]);
  assert.deepEqual(
    planPollutionStep(
      { position: { x: 0, y: -3, z: 0 }, templateId: null, round: 0 },
      reader(floor),
      throwingRandom()
    ),
    { edits: [], next: null }
  );
});

test('the source converts even when there are no eligible unlike targets', () => {
  const cells = new Map([
    ['0,5,0', 21],
    ['1,5,0', 2],
    ['-1,5,0', 0],
    ['0,6,0', 4],
    ['0,4,0', 19]
  ]);

  const result = planPollutionStep(
    { position: { x: 0, y: 5, z: 0 }, templateId: 2, round: 2 },
    reader(cells),
    throwingRandom()
  );

  assert.deepEqual(result, {
    edits: [{ x: 0, y: 5, z: 0, blockId: 2 }],
    next: null
  });
});

test('missing source or initial template produces no edits and no continuation', () => {
  const missingSource = new Map([['0,5,0', 3], ['1,5,0', 2]]);
  assert.deepEqual(
    planPollutionStep(
      { position: { x: 0, y: 5, z: 0 }, templateId: null, round: 0 },
      reader(missingSource),
      throwingRandom()
    ),
    { edits: [], next: null }
  );

  const noTemplate = new Map([['0,5,0', 21], ['1,5,0', 4], ['-1,5,0', 13]]);
  assert.deepEqual(
    planPollutionStep(
      { position: { x: 0, y: 5, z: 0 }, templateId: null, round: 0 },
      reader(noTemplate),
      throwingRandom()
    ),
    { edits: [], next: null }
  );
});

test('all six round chances are exact and every continuation has one pollution cell', () => {
  const initialCells = new Map([
    ['0,5,0', 21],
    ['1,5,0', 2],
    ['2,5,0', 8]
  ]);
  const initialJob = { position: { x: 0, y: 5, z: 0 }, templateId: null, round: 0 };
  const initialSuccess = planPollutionStep(
    initialJob,
    reader(initialCells),
    fixedRandom(POLLUTION_CHANCES[0] - 1e-9, 0)
  );
  assert.deepEqual(initialSuccess, {
    edits: [
      { x: 0, y: 5, z: 0, blockId: 2 },
      { x: 2, y: 5, z: 0, blockId: 21 }
    ],
    next: {
      position: { x: 2, y: 5, z: 0 },
      templateId: 2,
      round: 1
    }
  });
  assert.equal(
    planPollutionStep(
      initialJob,
      reader(initialCells),
      fixedRandom(POLLUTION_CHANCES[0])
    ).next,
    null
  );

  for (let round = 1; round < POLLUTION_CHANCES.length; round++) {
    const chance = POLLUTION_CHANCES[round];
    const cells = new Map([
      ['0,5,0', 21],
      ['1,5,0', 8],
      ['-1,5,0', 3]
    ]);
    const job = { position: { x: 0, y: 5, z: 0 }, templateId: 2, round };

    if (chance === 0) {
      assert.deepEqual(
        planPollutionStep(job, reader(cells), throwingRandom()),
        {
          edits: [
            { x: 0, y: 5, z: 0, blockId: 2 },
            { x: -1, y: 5, z: 0, blockId: 2 },
            { x: 1, y: 5, z: 0, blockId: 2 }
          ],
          next: null
        }
      );
      continue;
    }

    const success = planPollutionStep(job, reader(cells), fixedRandom(chance - 1e-9, 0));
    assert.equal(success.next?.round, round + 1);
    assert.deepEqual(success.next?.position, { x: -1, y: 5, z: 0 });
    assert.equal(success.next?.templateId, 2);
    assert.equal(success.edits.filter(({blockId}) => blockId === 21).length, 1);

    const failure = planPollutionStep(job, reader(cells), fixedRandom(chance));
    assert.equal(failure.next, null);
    assert.equal(failure.edits.some(({blockId}) => blockId === 21), false);
  }
});

test('the continuation roll selects exactly one changed cell while all others use the template', () => {
  const cells = new Map([
    ['0,5,0', 21],
    ['1,5,0', 3],
    ['-1,5,0', 8],
    ['0,4,0', 1],
    ['0,5,1', 14]
  ]);

  const result = planPollutionStep(
    { position: { x: 0, y: 5, z: 0 }, templateId: 2, round: 1 },
    reader(cells),
    fixedRandom(0, 0.99)
  );

  assert.deepEqual(result, {
    edits: [
      { x: 0, y: 5, z: 0, blockId: 2 },
      { x: -1, y: 5, z: 0, blockId: 2 },
      { x: 1, y: 5, z: 0, blockId: 2 },
      { x: 0, y: 4, z: 0, blockId: 2 },
      { x: 0, y: 5, z: 1, blockId: 21 }
    ],
    next: {
      position: { x: 0, y: 5, z: 1 },
      templateId: 2,
      round: 2
    }
  });
});

test('radius and protected cells never produce diagonal, y-zero, ore, or special edits', () => {
  const cells = new Map([
    ['3,10,4', 21],
    ['4,10,5', 2],
    ['3,9,4', 2],
    ['4,10,4', 4],
    ['2,10,4', 13],
    ['3,10,5', 19],
    ['3,11,4', 15],
    ['3,8,4', 2],
    ['5,10,4', 2]
  ]);

  assert.deepEqual(
    planPollutionStep(
      { position: { x: 3, y: 10, z: 4 }, templateId: null, round: 0 },
      reader(cells),
      () => 0.999
    ),
    {
      edits: [{ x: 3, y: 10, z: 4, blockId: 2 }],
      next: null
    }
  );
});
