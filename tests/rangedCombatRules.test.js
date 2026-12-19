import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BOW_CHARGE_MS,
  BOW_DAMAGE,
  BOW_GRAVITY,
  BOW_RANGE,
  BOW_SLOT,
  BOW_SPEED,
  bowShotReady,
  consumeArrow,
  scoreTransfer,
  sweepImpact
} from '../scripts/rangedCombatRules.js';

const point = (x, y = 0, z = 0) => ({ x, y, z });
const cellKey = (x, y, z) => `${x},${y},${z}`;

function solidAt(...cells) {
  const solid = new Set(cells.map(([x, y, z]) => cellKey(x, y, z)));
  return (x, y, z) => solid.has(cellKey(x, y, z));
}

function target(id, min, max) {
  return { id, min, max };
}

function assertTime(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-12, `expected ${expected}, got ${actual}`);
}

test('ranged combat constants match the approved bow and inventory rules', () => {
  assert.equal(BOW_SLOT, 10);
  assert.equal(BOW_CHARGE_MS, 1000);
  assert.equal(BOW_DAMAGE, 20);
  assert.equal(BOW_RANGE, 24);
  assert.equal(BOW_SPEED, 26);
  assert.equal(BOW_GRAVITY, 6);
});

test('personal score transfer floors ten percent and rejects invalid balances', () => {
  assert.equal(scoreTransfer(0), 0);
  assert.equal(scoreTransfer(9), 0);
  assert.equal(scoreTransfer(10), 1);
  assert.equal(scoreTransfer(19), 1);
  assert.equal(scoreTransfer(99), 9);
  assert.equal(scoreTransfer(Number.MAX_SAFE_INTEGER), 900719925474099);
  assert.equal(scoreTransfer(-10), 0);
  assert.equal(scoreTransfer(10.5), 0);
  assert.equal(scoreTransfer(Number.MAX_SAFE_INTEGER + 1), 0);
  assert.equal(scoreTransfer('100'), 0);
  assert.equal(scoreTransfer(Number.NaN), 0);
});

test('a bow shot requires both a full hold and a full post-shot cooldown', () => {
  assert.equal(bowShotReady(0, null, 999), false);
  assert.equal(bowShotReady(0, null, 1000), true);
  assert.equal(bowShotReady(0, 0, 999), false);
  assert.equal(bowShotReady(0, 0, 1000), true);
  assert.equal(bowShotReady(0, 500, 1499), false);
  assert.equal(bowShotReady(0, 500, 1500), true);
  assert.equal(bowShotReady(500, 0, 1499), false);
  assert.equal(bowShotReady(500, 0, 1500), true);
  assert.equal(bowShotReady(500, 750, 1500), false);
  assert.equal(bowShotReady(500, 500, 1500), true);
  assert.equal(bowShotReady(null, null, 2000), false);
  assert.equal(bowShotReady(undefined, null, 2000), false);
  assert.equal(bowShotReady(0, undefined, 2000), false);
  assert.equal(bowShotReady(0, null, Number.NaN), false);
  assert.equal(bowShotReady(Number.NEGATIVE_INFINITY, null, 2000), false);
});

test('consuming an arrow only succeeds for a positive safe-integer count', () => {
  assert.equal(consumeArrow(1), 0);
  assert.equal(consumeArrow(2), 1);
  assert.equal(consumeArrow(Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER - 1);
  assert.equal(consumeArrow(0), null);
  assert.equal(consumeArrow(-1), null);
  assert.equal(consumeArrow(1.5), null);
  assert.equal(consumeArrow(Number.MAX_SAFE_INTEGER + 1), null);
  assert.equal(consumeArrow('2'), null);
  assert.equal(consumeArrow(null), null);
});

test('sweepImpact rejects zero-length and malformed input', () => {
  const noSolid = () => false;
  const validTarget = target('mob', point(2), point(3, 1, 1));

  assert.equal(sweepImpact(point(0), point(0), [], noSolid), null);
  assert.equal(sweepImpact({ x: 0, y: 0 }, point(1), [], noSolid), null);
  assert.equal(sweepImpact({ x: 0, y: NaN, z: 0 }, point(1), [], noSolid), null);
  assert.equal(sweepImpact(point(0), point(Infinity), [], noSolid), null);
  assert.equal(sweepImpact(point(0), point(1), null, noSolid), null);
  assert.equal(sweepImpact(point(0), point(1), [], null), null);
  assert.equal(sweepImpact(point(0), point(1), [{ min: point(2), max: point(3) }], noSolid), null);
  assert.equal(sweepImpact(
    point(0),
    point(1),
    [target('bad', point(3), point(2))],
    noSolid
  ), null);
  assert.equal(sweepImpact(
    point(0),
    point(1),
    [target('bad', point(2, Number.NaN), point(3))],
    noSolid
  ), null);
  assert.equal(sweepImpact(point(0), point(1), [validTarget], () => false), null);
});

test('solid cells are hit at their exact entry face, not by samples or tunneling', () => {
  const hit = sweepImpact(point(0), point(6), [], solidAt([2, 0, 0], [5, 0, 0]));
  assert.equal(hit.kind, 'block');
  assert.equal(hit.x, 2);
  assert.equal(hit.y, 0);
  assert.equal(hit.z, 0);
  assertTime(hit.t, 1.5 / 6);

  const insideAtStart = sweepImpact(point(0), point(6), [], solidAt([0, 0, 0]));
  assert.deepEqual(insideAtStart, { kind: 'block', x: 0, y: 0, z: 0, t: 0 });

  const endpoint = sweepImpact(point(0), point(6), [], solidAt([6, 0, 0]));
  assert.equal(endpoint.x, 6);
  assertTime(endpoint.t, 5.5 / 6);
});

test('diagonal and face-boundary sweeps visit voxel cells at exact crossings', () => {
  const diagonal = sweepImpact(
    point(0, 0, 0),
    point(4, 4, 0),
    [],
    solidAt([2, 2, 0])
  );
  assert.deepEqual(diagonal, {
    kind: 'block',
    x: 2,
    y: 2,
    z: 0,
    t: 1.5 / 4
  });

  const startsOnFace = sweepImpact(point(0.5, 0, 0), point(-3.5, 0, 0), [], solidAt([-2, 0, 0]));
  assert.equal(startsOnFace.x, -2);
  assertTime(startsOnFace.t, 0.5);

  const travelsAlongFace = sweepImpact(point(0.5, 0, 0), point(0.5, 4, 0), [], solidAt([1, 2, 0]));
  assert.deepEqual(travelsAlongFace, { kind: 'block', x: 1, y: 2, z: 0, t: 1.5 / 4 });
});

test('the nearest target AABB intersection wins and remains inclusive at boundaries', () => {
  const from = point(0, 0, 0);
  const to = point(10, 0, 0);
  const far = target('far', point(5, -1, -1), point(7, 1, 1));
  const near = target('near', point(2, -1, -1), point(3, 1, 1));
  const miss = target('miss', point(1, 2, -1), point(4, 3, 1));

  const nearest = sweepImpact(from, to, [far, miss, near], solidAt());
  assert.equal(nearest.kind, 'target');
  assert.equal(nearest.id, 'near');
  assertTime(nearest.t, 0.2);

  const edge = sweepImpact(
    from,
    to,
    [target('edge', point(4, 0, 0), point(5, 1, 1))],
    solidAt()
  );
  assert.equal(edge.id, 'edge');
  assertTime(edge.t, 0.4);

  const touching = sweepImpact(
    from,
    to,
    [target('corner', point(4, 0, 0), point(4, 1, 1))],
    solidAt()
  );
  assert.equal(touching.id, 'corner');
  assertTime(touching.t, 0.4);

  const atStart = sweepImpact(
    from,
    to,
    [target('start', point(0), point(1, 1, 1))],
    solidAt()
  );
  assert.equal(atStart.id, 'start');
  assert.equal(atStart.t, 0);
});

test('a block before a target stops the projectile and a block wins an exact tie', () => {
  const targetOnEntryFace = target('mob', point(0.5, -1, -1), point(1.5, 1, 1));
  const before = sweepImpact(point(0), point(2), [targetOnEntryFace], solidAt([0, 0, 0]));
  assert.deepEqual(before, { kind: 'block', x: 0, y: 0, z: 0, t: 0 });

  const tied = sweepImpact(point(0), point(2), [targetOnEntryFace], solidAt([1, 0, 0]));
  assert.deepEqual(tied, { kind: 'block', x: 1, y: 0, z: 0, t: 0.25 });
});

test('sweep traversal terminates when cell indices cannot advance', () => {
  const from = point(1e20);
  const to = point(1e20 + 1e6);
  assert.equal(sweepImpact(from, to, [], solidAt()), null);
});
