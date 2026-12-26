import assert from 'node:assert/strict';
import test from 'node:test';

import {
  escortObstruction,
  obstructionHint,
} from '../scripts/escortObstruction.js';

const point = { x: 2, y: 4.5, z: -3 };

function terrain(entries) {
  const blocks = new Map(
    entries.map(([x, y, z, id]) => [`${x},${y},${z}`, id]),
  );
  return (x, y, z) => blocks.get(`${x},${y},${z}`) ?? 0;
}

test('only reports the obstruction window and rounds remaining time up', () => {
  const read = terrain([
    [2, 4, -3, 4],
    [2, 5, -3, 9],
  ]);

  assert.equal(escortObstruction(point, 4.999, read), null);
  assert.deepEqual(escortObstruction(point, 5, read), {
    x: 2,
    y: 5,
    z: -3,
    kind: 'dig',
    seconds: 7,
  });
  assert.equal(escortObstruction(point, 12, read), null);

  assert.equal(
    escortObstruction(point, 8.01, read).seconds,
    4,
    '8.01 seconds is rounded up to four remaining seconds',
  );
});

test('does nothing without a path point', () => {
  const read = () => 0;

  assert.equal(escortObstruction(null, 5, read), null);
  assert.equal(escortObstruction(undefined, 8, read), null);
});

test('fills air beneath the point and digs invalid footing', () => {
  assert.deepEqual(
    escortObstruction(point, 9, terrain([])),
    {
      x: 2,
      y: 4,
      z: -3,
      kind: 'fill',
      seconds: 3,
    },
  );
  assert.deepEqual(
    escortObstruction(point, 8, terrain([[2, 4, -3, 7]])),
    {
      x: 2,
      y: 4,
      z: -3,
      kind: 'dig',
      seconds: 4,
    },
  );
});

test('accepts every supported footing and clears the first blocking layer', () => {
  const supportedBlocks = [1, 2, 3, 4, 5, 8, 10, 14, 35];

  for (const footing of supportedBlocks) {
    const onlyFooting = terrain([[2, 4, -3, footing]]);
    assert.equal(escortObstruction(point, 8, onlyFooting), null);

    const overhead = terrain([
      [2, 4, -3, footing],
      [2, 6, -3, 9],
    ]);
    assert.deepEqual(escortObstruction(point, 8, overhead), {
      x: 2,
      y: 6,
      z: -3,
      kind: 'dig',
      seconds: 4,
    });
  }
});

test('selects the first non-air block above legal support', () => {
  const read = terrain([
    [2, 4, -3, 1],
    [2, 5, -3, 0],
    [2, 6, -3, 11],
    [2, 7, -3, 12],
  ]);

  assert.deepEqual(escortObstruction(point, 10, read), {
    x: 2,
    y: 6,
    z: -3,
    kind: 'dig',
    seconds: 2,
  });
});

test('marks the exact clear or fill target as protected', () => {
  const fillTarget = terrain([]);
  assert.deepEqual(
    escortObstruction(
      point,
      10,
      fillTarget,
      (x, y, z) => x === 2 && y === 4 && z === -3,
    ),
    {
      x: 2,
      y: 4,
      z: -3,
      kind: 'protected',
      seconds: 2,
    },
  );

  const blockedAbove = terrain([
    [2, 4, -3, 1],
    [2, 7, -3, 9],
  ]);
  assert.deepEqual(
    escortObstruction(
      point,
      10,
      blockedAbove,
      (x, y, z) => x === 2 && y === 7 && z === -3,
    ),
    {
      x: 2,
      y: 7,
      z: -3,
      kind: 'protected',
      seconds: 2,
    },
  );
});

test('formats hints for actionable and protected results', () => {
  assert.equal(
    obstructionHint({ kind: 'dig', seconds: 7 }),
    '挖开 · 剩 7 秒',
  );
  assert.equal(
    obstructionHint({ kind: 'fill', seconds: 3 }),
    '补地 · 剩 3 秒',
  );
  assert.equal(
    obstructionHint({ kind: 'protected', seconds: 1 }),
    '此处受保护 · 剩 1 秒',
  );
  assert.equal(obstructionHint(null), '');
  assert.equal(obstructionHint({ kind: 'unknown', seconds: 3 }), '');
});
