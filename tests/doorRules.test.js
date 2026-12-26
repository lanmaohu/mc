import assert from 'node:assert/strict';
import test from 'node:test';
import { doorAxis, doorPose, getDoorCells, getDoorPlacement, isDoorBlock } from '../scripts/doorRules.js';

test('the full frame determines a single hinge, with camera fallback for a tie', () => {
  const base = { x: 0, y: 5, z: 0 };
  const jambs = new Map([['-1,5,0', 3], ['0,6,-1', 3], ['0,6,1', 3]]);
  assert.equal(doorAxis(terrainReader(jambs), base), 'z');
  assert.equal(doorAxis(() => 0, base, { x: 1, z: 0 }), 'z');
  assert.equal(doorAxis(() => 0, base, { x: 0, z: -1 }), 'x');
  for (const axis of ['x', 'z']) {
    const closed = doorPose(axis, false);
    const opened = doorPose(axis, true);
    assert.equal(Math.abs(closed.rotation - opened.rotation), Math.PI / 2);
    for (const pose of [closed, opened]) {
      assert.ok(Math.abs(pose.dx - 0.4 * Math.cos(pose.rotation) + 0.4) < 1e-9);
      assert.ok(Math.abs(pose.dz + 0.4 * Math.sin(pose.rotation) + 0.4) < 1e-9);
    }
  }
});

function terrainReader(cells) {
  return (x, y, z) => cells.get(`${x},${y},${z}`) ?? null;
}

function noDoorBases() {
  return undefined;
}

test('door IDs are limited to closed and open doors', () => {
  assert.equal(isDoorBlock(17), true);
  assert.equal(isDoorBlock(18), true);
  for (const id of [0, 1, 16, 19, null, undefined, '17']) {
    assert.equal(isDoorBlock(id), false);
  }
});

test('placement returns an ordered two-cell door when both cells are clear', () => {
  const seen = [];
  const placement = getDoorPlacement(
    (x, y, z) => {
      seen.push([x, y, z]);
      return 0;
    },
    { x: 4, y: 2, z: -3 },
    8
  );

  assert.deepEqual(placement, [
    { x: 4, y: 2, z: -3, blockId: 17 },
    { x: 4, y: 3, z: -3, blockId: 17 }
  ]);
  assert.deepEqual(seen, [[4, 2, -3], [4, 3, -3]]);
});

test('placement rejects a blocked ceiling or an occupied base', () => {
  const ceiling = new Map([['1,3,1', 3]]);
  assert.equal(
    getDoorPlacement(terrainReader(ceiling), { x: 1, y: 2, z: 1 }, 8),
    null
  );

  const base = new Map([['1,2,1', 3]]);
  assert.equal(
    getDoorPlacement(terrainReader(base), { x: 1, y: 2, z: 1 }, 8),
    null
  );
});

test('placement rejects either cell colliding with an entity', () => {
  const overlaps = (cell) => cell.y === 3;
  assert.equal(
    getDoorPlacement(() => 0, { x: 0, y: 2, z: 0 }, 8, overlaps),
    null
  );
  assert.equal(
    getDoorPlacement(() => 0, { x: 0, y: 3, z: 0 }, 8, (x, y, z) => y === 3 && z === 0),
    null
  );
});

test('placement enforces integer coordinates and the vertical world bounds', () => {
  const clear = () => 0;
  for (const position of [
    { x: 0.5, y: 2, z: 0 },
    { x: 0, y: -4, z: 0 },
    { x: 0, y: 6, z: 0, height: 7 },
    { x: Number.MAX_SAFE_INTEGER + 1, y: 2, z: 0 }
  ]) {
    const height = position.height ?? 7;
    assert.equal(getDoorPlacement(clear, position, height), null);
  }
  assert.deepEqual(getDoorPlacement(clear, { x: 0, y: 1, z: 0 }, 3), [
    { x: 0, y: 1, z: 0, blockId: 17 },
    { x: 0, y: 2, z: 0, blockId: 17 }
  ]);
});

test('legacy columns pair from the bottom while preserving mixed open states', () => {
  const cells = new Map([
    ['2,1,2', 18],
    ['2,2,2', 18],
    ['2,3,2', 17],
    ['2,4,2', 18],
    ['2,5,2', 17],
    ['2,6,2', 0]
  ]);
  const getBlockId = terrainReader(cells);
  const getDoorBase = noDoorBases;

  assert.deepEqual(getDoorCells(getBlockId, getDoorBase, { x: 2, y: 2, z: 2 }, 8), [
    { x: 2, y: 1, z: 2, blockId: 18 },
    { x: 2, y: 2, z: 2, blockId: 18 }
  ]);
  assert.deepEqual(getDoorCells(getBlockId, getDoorBase, { x: 2, y: 4, z: 2 }, 8), [
    { x: 2, y: 3, z: 2, blockId: 17 },
    { x: 2, y: 4, z: 2, blockId: 18 }
  ]);
  assert.deepEqual(getDoorCells(getBlockId, getDoorBase, { x: 2, y: 5, z: 2 }, 8), [
    { x: 2, y: 5, z: 2, blockId: 17 }
  ]);
});

test('legacy runs stop at terrain, world bounds, marks, and unrelated solids', () => {
  const cells = new Map([
    ['0,1,0', 17],
    ['0,2,0', 18],
    ['0,3,0', 3],
    ['0,5,0', 17],
    ['0,6,0', 18]
  ]);
  const getBlockId = terrainReader(cells);
  const marked = new Map([['0,7,0', 5]]);
  const getDoorBase = (x, y, z) => marked.get(`${x},${y},${z}`);

  assert.deepEqual(getDoorCells(getBlockId, getDoorBase, { x: 0, y: 1, z: 0 }, 10), [
    { x: 0, y: 1, z: 0, blockId: 17 },
    { x: 0, y: 2, z: 0, blockId: 18 }
  ]);
  assert.deepEqual(getDoorCells(getBlockId, getDoorBase, { x: 0, y: 6, z: 0 }, 8), [
    { x: 0, y: 5, z: 0, blockId: 17 },
    { x: 0, y: 6, z: 0, blockId: 18 }
  ]);
  assert.deepEqual(getDoorCells(getBlockId, getDoorBase, { x: 0, y: 6, z: 0 }, 7).map(c => c.y), [5, 6]);
  assert.deepEqual(getDoorCells(getBlockId, getDoorBase, { x: 0, y: 7, z: 0 }, 7), []);
});

test('marked stacked doors pair only with their exact same-base counterpart', () => {
  const cells = new Map([
    ['4,1,4', 17],
    ['4,2,4', 18],
    ['4,3,4', 18],
    ['4,4,4', 17]
  ]);
  const bases = new Map([
    ['4,1,4', 1],
    ['4,2,4', 1],
    ['4,3,4', 3],
    ['4,4,4', 3]
  ]);
  const getBlockId = terrainReader(cells);
  const getDoorBase = (x, y, z) => bases.get(`${x},${y},${z}`);

  assert.deepEqual(getDoorCells(getBlockId, getDoorBase, { x: 4, y: 2, z: 4 }, 8), [
    { x: 4, y: 1, z: 4, blockId: 17 },
    { x: 4, y: 2, z: 4, blockId: 18 }
  ]);
  assert.deepEqual(getDoorCells(getBlockId, getDoorBase, { x: 4, y: 3, z: 4 }, 8), [
    { x: 4, y: 3, z: 4, blockId: 18 },
    { x: 4, y: 4, z: 4, blockId: 17 }
  ]);
});

test('marked orphans stay independent beside legacy or mismatched doors', () => {
  const cells = new Map([
    ['6,4,6', 17],
    ['6,5,6', 18],
    ['6,7,6', 17],
    ['6,8,6', 18],
    ['6,9,6', 3]
  ]);
  const bases = new Map([
    ['6,4,6', 4],
    ['6,7,6', 7],
    ['6,8,6', 8]
  ]);
  const getBlockId = terrainReader(cells);
  const getDoorBase = (x, y, z) => bases.get(`${x},${y},${z}`);

  assert.deepEqual(getDoorCells(getBlockId, getDoorBase, { x: 6, y: 4, z: 6 }, 10), [
    { x: 6, y: 4, z: 6, blockId: 17 }
  ]);
  assert.deepEqual(getDoorCells(getBlockId, getDoorBase, { x: 6, y: 5, z: 6 }, 10), [
    { x: 6, y: 5, z: 6, blockId: 18 }
  ]);
  assert.deepEqual(getDoorCells(getBlockId, getDoorBase, { x: 6, y: 7, z: 6 }, 10), [
    { x: 6, y: 7, z: 6, blockId: 17 }
  ]);
  assert.deepEqual(getDoorCells(getBlockId, getDoorBase, { x: 6, y: 8, z: 6 }, 10), [
    { x: 6, y: 8, z: 6, blockId: 18 }
  ]);
});

test('non-door targets and unrelated solids are never returned', () => {
  const cells = new Map([
    ['8,1,8', 3],
    ['8,2,8', 17]
  ]);
  const getBlockId = terrainReader(cells);

  assert.deepEqual(getDoorCells(getBlockId, noDoorBases, { x: 8, y: 1, z: 8 }, 8), []);
  assert.deepEqual(getDoorCells(getBlockId, noDoorBases, { x: 8, y: 2, z: 8 }, 8), [
    { x: 8, y: 2, z: 8, blockId: 17 }
  ]);
});
