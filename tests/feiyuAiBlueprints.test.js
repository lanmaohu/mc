import test from 'node:test';
import assert from 'node:assert/strict';

import { terrainBlocks } from '../scripts/voxelTerrain.js';
import { GLOWSTONE_ID } from '../scripts/wildland.js';
import {
  FEIYU_MATERIALS,
  FEIYU_TEMPLATES,
  MAX_BUILD_BLOCKS
} from '../scripts/feiyuAi/planner.js';
import {
  MATERIAL_BLOCK_IDS,
  MATERIAL_INVENTORY_KEYS,
  compileBlueprint
} from '../scripts/feiyuAi/blueprints.js';

const ORIGIN = { x: 0, y: 0, z: 0 };

function coordinateKey(block) {
  return `${block.x},${block.y},${block.z}`;
}

function coordinateSet(blocks) {
  return new Set(blocks.map(coordinateKey));
}

function assertCleanBlueprint(result) {
  assert.equal(result.ok, true, result.reason);
  assert.ok(result.label.length > 0);
  assert.ok(result.blocks.length > 0);
  assert.ok(result.blocks.length <= MAX_BUILD_BLOCKS);

  const unique = coordinateSet(result.blocks);

  assert.equal(unique.size, result.blocks.length);

  for (const block of result.blocks) {
    assert.ok(Number.isSafeInteger(block.x));
    assert.ok(Number.isSafeInteger(block.y));
    assert.ok(Number.isSafeInteger(block.z));
    assert.ok(FEIYU_MATERIALS.includes(block.material));
    assert.equal(block.blockId, MATERIAL_BLOCK_IDS[block.material]);
  }

  const sorted = result.blocks.slice().sort(
    (a, b) => a.y - b.y || a.z - b.z || a.x - b.x
  );

  assert.deepEqual(result.blocks, sorted);
}

function template(name, size = 5, material = 'stone', yaw = 0) {
  return compileBlueprint({
    action: 'build',
    template: name,
    material,
    size
  }, ORIGIN, yaw);
}

function primitive(ops, material = 'stone', origin = ORIGIN, yaw = 0) {
  return compileBlueprint({ action: 'build', ops, material }, origin, yaw);
}

test('material mappings follow terrain definitions including real glowstone', () => {
  assert.ok(Object.isFrozen(MATERIAL_BLOCK_IDS));
  assert.ok(Object.isFrozen(MATERIAL_INVENTORY_KEYS));

  for (const material of FEIYU_MATERIALS) {
    assert.equal(MATERIAL_BLOCK_IDS[material], terrainBlocks[material].id);
  }

  assert.equal(GLOWSTONE_ID, 46);
  assert.equal(MATERIAL_BLOCK_IDS.glowstone, GLOWSTONE_ID);
  assert.equal(MATERIAL_BLOCK_IDS.glowstone, terrainBlocks.glowstone.id);

  assert.deepEqual(MATERIAL_INVENTORY_KEYS, {
    tree: 'tree',
    stone: 'stone',
    dirt: 'dirt',
    sand: 'sand'
  });

  assert.equal(Object.hasOwn(MATERIAL_INVENTORY_KEYS, 'snow'), false);
  assert.equal(Object.hasOwn(MATERIAL_INVENTORY_KEYS, 'glowstone'), false);
});

test('every template compiles at every legal size within the block cap', () => {
  for (const name of FEIYU_TEMPLATES) {
    for (let size = 3; size <= 9; size++) {
      const result = template(name, size, 'tree');

      assertCleanBlueprint(result);

      assert.ok(
        result.blocks.every(block =>
          block.material === 'tree' &&
          block.blockId === terrainBlocks.tree.id
        ),
        `${name}, size ${size}`
      );

      assert.ok(result.blocks.every(block => block.y >= 0));
      assert.ok(result.blocks.every(block => block.z >= 0));
    }
  }
});

test('templates support every legal material and deterministic compilation', () => {
  for (const material of FEIYU_MATERIALS) {
    const first = template('heart', 9, material);
    const second = template('heart', 9, material);

    assertCleanBlueprint(first);
    assert.deepEqual(first, second);

    assert.ok(first.blocks.every(block =>
      block.blockId === terrainBlocks[material].id
    ));
  }
});

test('house is hollow with a two-high near-facing doorway and a roof', () => {
  const result = template('house', 5, 'tree');
  const cells = coordinateSet(result.blocks);

  assert.equal(cells.has('0,0,0'), false);
  assert.equal(cells.has('0,1,0'), false);
  assert.equal(cells.has('0,2,0'), true);

  assert.equal(cells.has('0,0,2'), false);
  assert.equal(cells.has('0,1,2'), false);

  assert.equal(cells.has('0,3,2'), true);
  assert.equal(cells.has('-2,0,2'), true);
  assert.equal(cells.has('2,0,2'), true);
  assert.equal(cells.has('0,0,4'), true);

  assertCleanBlueprint(template('house', 9));
});

test('tower scales vertically and includes a platform and battlements', () => {
  const small = template('tower', 3);
  const large = template('tower', 9);

  const smallHeight = Math.max(...small.blocks.map(block => block.y));
  const largeHeight = Math.max(...large.blocks.map(block => block.y));

  assert.ok(largeHeight > smallHeight);
  assert.equal(largeHeight, 10);

  const cells = coordinateSet(large.blocks);

  assert.equal(cells.has('0,1,2'), false);
  assert.equal(cells.has('0,9,2'), true);
  assert.equal(cells.has('-2,10,0'), true);
  assert.equal(cells.has('-1,10,0'), false);

  assertCleanBlueprint(large);
});

test('bridge has a three-wide forward deck and two low rails', () => {
  const size = 7;
  const result = template('bridge', size, 'tree');
  const cells = coordinateSet(result.blocks);

  for (let z = 0; z < size + 2; z++) {
    assert.ok(cells.has(`-1,0,${z}`));
    assert.ok(cells.has(`0,0,${z}`));
    assert.ok(cells.has(`1,0,${z}`));
    assert.ok(cells.has(`-1,1,${z}`));
    assert.ok(cells.has(`1,1,${z}`));
    assert.equal(cells.has(`0,1,${z}`), false);
  }

  assert.equal(result.blocks.length, (size + 2) * 5);
});

test('stairs have two supported treads at every height', () => {
  const size = 9;
  const result = template('stairs', size);
  const cells = coordinateSet(result.blocks);

  for (let step = 0; step < size; step++) {
    assert.ok(cells.has(`-1,${step},${step}`));
    assert.ok(cells.has(`0,${step},${step}`));
    assert.ok(cells.has(`0,0,${step}`));
    assert.equal(cells.has(`0,${step + 1},${step}`), false);
  }

  assert.equal(result.blocks.length, size * (size + 1));
});

test('wall is three high with alternating top merlons', () => {
  const result = template('wall', 9);
  const cells = coordinateSet(result.blocks);

  for (let index = 0; index < 11; index++) {
    const x = index - 5;

    for (let y = 0; y < 3; y++) {
      assert.ok(cells.has(`${x},${y},0`));
    }

    assert.equal(cells.has(`${x},3,0`), index % 2 === 0);
  }
});

test('heart is vertical, symmetric, tapered and uses glowstone', () => {
  const result = template('heart', 9, 'glowstone');
  const cells = coordinateSet(result.blocks);
  const highest = Math.max(...result.blocks.map(block => block.y));

  assert.ok(result.blocks.every(block => block.z === 0));
  assert.ok(result.blocks.every(block => block.blockId === GLOWSTONE_ID));

  assert.ok(cells.has('0,0,0'));
  assert.equal(result.blocks.filter(block => block.y === 0).length, 1);

  assert.equal(cells.has(`0,${highest},0`), false);
  assert.ok(cells.has(`-1,${highest},0`));
  assert.ok(cells.has(`1,${highest},0`));

  for (const block of result.blocks) {
    assert.ok(cells.has(`${-block.x},${block.y},0`));
  }
});

test('cardinal yaw rotates both forward and lateral axes around snapped origin', () => {
  const origin = { x: 10.2, y: 3.7, z: -4.1 };
  const ops = [{ op: 'voxel', at: [1, 2, 3] }];

  const cases = [
    [0, [11, 6, -1]],
    [Math.PI / 2, [13, 6, -5]],
    [Math.PI, [9, 6, -7]],
    [-Math.PI / 2, [7, 6, -3]],
    [Math.PI * 2, [11, 6, -1]],
    [Math.PI / 2 + 0.1, [13, 6, -5]],
    [-0.2, [11, 6, -1]]
  ];

  for (const [yaw, expected] of cases) {
    const result = primitive(ops, 'stone', origin, yaw);

    assertCleanBlueprint(result);

    const { x, y, z } = result.blocks[0];

    assert.deepEqual([x, y, z], expected);
  }
});

test('bridge extends away from the anchor in each cardinal direction', () => {
  const cases = [
    [0, ['0,0,6', '0,0,0']],
    [Math.PI / 2, ['6,0,0', '0,0,0']],
    [Math.PI, ['0,0,-6', '0,0,0']],
    [-Math.PI / 2, ['-6,0,0', '0,0,0']]
  ];

  for (const [yaw, expected] of cases) {
    const result = template('bridge', 5, 'tree', yaw);
    const cells = coordinateSet(result.blocks);

    for (const key of expected) assert.ok(cells.has(key));
  }
});

test('box expands inclusive endpoints, including reversed bounds', () => {
  const result = primitive([
    { op: 'box', from: [2, 2, 2], to: [0, 0, 0] }
  ], 'dirt');

  assertCleanBlueprint(result);
  assert.equal(result.blocks.length, 27);

  const cells = coordinateSet(result.blocks);

  assert.ok(cells.has('0,0,0'));
  assert.ok(cells.has('1,1,1'));
  assert.ok(cells.has('2,2,2'));
  assert.ok(result.blocks.every(block => block.material === 'dirt'));
});

test('hollow_box removes only the interior and handles degenerate boxes', () => {
  const hollow = primitive([
    { op: 'hollow_box', from: [-1, 0, -1], to: [1, 2, 1] }
  ]);

  assertCleanBlueprint(hollow);
  assert.equal(hollow.blocks.length, 26);

  const cells = coordinateSet(hollow.blocks);

  assert.equal(cells.has('0,1,0'), false);
  assert.equal(cells.has('0,0,0'), true);
  assert.equal(cells.has('0,2,0'), true);

  const flat = primitive([
    { op: 'hollow_box', from: [0, 0, 0], to: [2, 0, 2] }
  ]);

  assert.equal(flat.blocks.length, 9);
});

test('line generates integer-connected 3D cells including both endpoints', () => {
  const result = primitive([
    { op: 'line', from: [-2, 0, 0], to: [2, 4, 4], material: 'sand' }
  ]);

  assertCleanBlueprint(result);
  assert.equal(result.blocks.length, 5);

  const cells = coordinateSet(result.blocks);

  for (let index = 0; index <= 4; index++) {
    assert.ok(cells.has(`${index - 2},${index},${index}`));
  }

  assert.ok(result.blocks.every(block => block.material === 'sand'));

  const reversed = primitive([
    { op: 'line', from: [2, 4, 4], to: [-2, 0, 0] }
  ]);

  assert.deepEqual(coordinateSet(reversed.blocks), cells);

  const point = primitive([
    { op: 'line', from: [-8, 12, 8], to: [-8, 12, 8] }
  ]);

  assert.equal(point.blocks.length, 1);
  assert.equal(coordinateKey(point.blocks[0]), '-8,12,8');
});

test('overlapping operations deduplicate with last material winning', () => {
  const result = primitive([
    { op: 'box', from: [0, 0, 0], to: [2, 0, 0] },
    {
      op: 'line',
      from: [1, 0, 0],
      to: [2, 0, 0],
      material: 'tree'
    },
    { op: 'voxel', at: [2, 0, 0], material: 'glowstone' }
  ], 'stone');

  assertCleanBlueprint(result);
  assert.equal(result.blocks.length, 3);

  assert.deepEqual(result.blocks.map(block => block.material), [
    'stone', 'tree', 'glowstone'
  ]);

  assert.equal(result.blocks[2].blockId, GLOWSTONE_ID);
});

test('compiler accepts direct build specs and supplies primitive defaults', () => {
  const result = compileBlueprint({
    ops: [{ op: 'voxel', at: [0, 0, 0] }]
  }, { x: 4, y: 8, z: -2 });

  assertCleanBlueprint(result);

  assert.deepEqual(result.blocks, [{
    x: 4,
    y: 8,
    z: -2,
    blockId: terrainBlocks.stone.id,
    material: 'stone'
  }]);

  const directTemplate = compileBlueprint({
    template: 'wall',
    material: 'tree'
  }, ORIGIN);

  assert.deepEqual(directTemplate, template('wall', 5, 'tree'));
});

test('compiler rejects out-of-bounds, malformed and mixed build specs', () => {
  const invalid = [
    null,
    {},
    { template: 'unknown', material: 'stone' },
    { template: 'house', material: 'diamond' },
    { template: 'tower', material: 'stone', size: 10 },
    { template: 'wall', material: 'stone', ops: [] },
    { ops: [] },
    { ops: [{ op: 'sphere', at: [0, 0, 0] }] },
    { ops: [{ op: 'voxel', at: [9, 0, 0] }] },
    { ops: [{ op: 'voxel', at: [0, -1, 0] }] },
    { ops: [{ op: 'voxel', at: [0, 13, 0] }] },
    { ops: [{ op: 'voxel', at: [0, 0, -9] }] },
    { ops: [{ op: 'voxel', at: [1.2, 0, 0] }] },
    { ops: [{ op: 'voxel', at: [0, 0, 0], material: 'lava' }] },
    { ops: [{ op: 'box', from: [0, 0, 0], to: [9, 0, 0] }] },
    { ops: [{ op: 'line', from: [0, 0, 0], to: [0, 15, 0] }] }
  ];

  for (const spec of invalid) {
    assert.deepEqual(compileBlueprint(spec, ORIGIN), {
      ok: false,
      reason: 'invalid_spec',
      blocks: []
    });
  }

  assert.deepEqual(compileBlueprint({
    template: 'house',
    material: 'tree'
  }, { x: NaN, y: 0, z: 0 }), {
    ok: false,
    reason: 'invalid_origin',
    blocks: []
  });
});

test('180 unique cells are accepted; 181 or more reject the entire blueprint', () => {
  const exactly180 = {
    op: 'box',
    from: [-4, 0, 0],
    to: [5, 2, 5]
  };

  const accepted = primitive([exactly180]);

  assertCleanBlueprint(accepted);
  assert.equal(accepted.blocks.length, MAX_BUILD_BLOCKS);

  // Repainting one of the existing 180 cells must not use another slot.
  const repaint = primitive([
    exactly180,
    { op: 'voxel', at: [0, 1, 1], material: 'snow' }
  ]);

  assert.equal(repaint.ok, true);
  assert.equal(repaint.blocks.length, MAX_BUILD_BLOCKS);

  const tooMany = primitive([
    exactly180,
    { op: 'voxel', at: [6, 0, 0] }
  ]);

  assert.deepEqual(tooMany, {
    ok: false,
    reason: 'too_many_blocks',
    blocks: []
  });

  const huge = primitive([
    { op: 'box', from: [-8, 0, -8], to: [8, 12, 8] }
  ]);

  assert.deepEqual(huge, {
    ok: false,
    reason: 'too_many_blocks',
    blocks: []
  });
});
