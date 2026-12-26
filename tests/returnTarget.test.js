import assert from 'node:assert/strict';
import test from 'node:test';
import { targetGuide } from '../scripts/rallyView.js';
import {
  deathPoint,
  followTarget,
  selectTarget
} from '../scripts/returnTarget.js';

test('selectTarget copies valid choices and reports every missing choice', () => {
  const points = {
    gate: { x: 12, y: 20, z: -4, id: 'south-gate', extra: 'ignored' },
    bed: { x: 3, y: 18, z: 9, id: 'bed-7' },
    death: { x: -8, y: 14, z: 16, id: 'death-2' }
  };
  const snapshot = structuredClone(points);

  assert.deepEqual(selectTarget('gate', points), {
    kind: 'gate', x: 12, y: 20, z: -4, id: 'south-gate'
  });
  assert.deepEqual(selectTarget('bed', points), {
    kind: 'bed', x: 3, y: 18, z: 9, id: 'bed-7'
  });
  assert.deepEqual(selectTarget('death', points), {
    kind: 'death', x: -8, y: 14, z: 16, id: 'death-2'
  });
  assert.deepEqual(points, snapshot);

  for (const kind of ['unknown', '', null, undefined]) assert.equal(selectTarget(kind, points), null);
  for (const value of [null, undefined, {}, { x: 0, y: 1 }, { x: 0, y: 1, z: 2 }, { x: 0, y: 1, z: 2, id: '' }]) {
    assert.equal(selectTarget('bed', { bed: value }), null);
  }
  assert.equal(selectTarget('bed', null), null);
});

test('followTarget delegates to the shared guide while the chosen point is still current', () => {
  const points = {
    gate: { x: 0, y: 10, z: -10, id: 'gate' },
    bed: { x: 3, y: 12, z: 0, id: 'bed-1' },
    death: { x: 8, y: 10, z: 8, id: 'death-1' }
  };
  const position = { x: 0, y: 10, z: 0 };
  const selected = selectTarget('bed', points);

  assert.deepEqual(
    followTarget(selected, points, position, Math.PI / 2),
    targetGuide(position, Math.PI / 2, points.bed)
  );
  assert.equal(followTarget(selected, points, position, 0).arrived, true);
  assert.equal(followTarget(selected, points, { x: 0, y: 10, z: 0.01 }, 0).arrived, false);

  const moved = { ...points, bed: { ...points.bed, x: 4 } };
  assert.deepEqual(
    followTarget(selected, moved, position, 0),
    targetGuide(position, 0, moved.bed)
  );
});

test('followTarget withdraws removed, rebound, and other-room targets', () => {
  const position = { x: 0, y: 10, z: 0 };
  const original = {
    bed: { x: 3, y: 10, z: 0, id: 'bed-1' },
    gate: { x: 0, y: 10, z: 8, id: 'gate-a' },
    death: { x: 5, y: 10, z: 0, id: 'death-1' }
  };
  const selected = selectTarget('bed', original);

  assert.equal(followTarget(selected, { ...original, bed: null }, position, 0), null);
  assert.equal(
    followTarget(selected, { ...original, bed: { ...original.bed, id: 'bed-2' } }, position, 0),
    null
  );
  assert.equal(
    followTarget(selected, {
      bed: { x: 30, y: 10, z: 3, id: 'bed-new-room' },
      gate: { x: 0, y: 10, z: 8, id: 'gate-b' },
      death: null
    }, position, 0),
    null
  );
  assert.equal(followTarget({ ...selected, kind: 'other' }, original, position, 0), null);
  assert.equal(followTarget(selected, original, position, NaN), null);
});

test('deathPoint keeps the first location for duplicate confirmation and replaces it for a new death', () => {
  const firstPosition = { x: 4, y: 18, z: -2, extra: 'ignored' };
  const first = deathPoint(null, firstPosition, 'death-9');
  assert.deepEqual(first, { x: 4, y: 18, z: -2, id: 'death-9' });

  const duplicate = deathPoint(first, { x: 90, y: 20, z: 90 }, 'death-9');
  assert.deepEqual(duplicate, first);
  assert.notEqual(duplicate, first);

  const second = deathPoint(first, { x: 12, y: 19, z: 7 }, 'death-10');
  assert.deepEqual(second, { x: 12, y: 19, z: 7, id: 'death-10' });
  assert.deepEqual(first, { x: 4, y: 18, z: -2, id: 'death-9' });

  assert.deepEqual(deathPoint(first, null, 'death-11'), first);
  assert.deepEqual(deathPoint(first, { x: 1, y: 2, z: 3 }, ''), first);
  assert.equal(deathPoint(null, { x: NaN, y: 0, z: 0 }, 'bad'), null);
});
