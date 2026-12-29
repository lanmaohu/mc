import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LAND_COST,
  LAND_ITEMS,
  landContains,
  landConflict,
  landReserved,
  canBuild,
  canClaim,
  canTransfer,
} from '../scripts/landRules.js';

const center = { x: 40, z: -25 };

test('AC-01: a land covers every 21 by 21 block at any height', () => {
  assert.deepEqual(LAND_COST, { tree: 8, stone: 4, iron: 1 });
  assert.deepEqual(
    LAND_ITEMS,
    ['tree', 'stone', 'dirt', 'sand', 'coal', 'iron'],
  );

  for (let x = center.x - 10; x <= center.x + 10; x += 1) {
    for (let z = center.z - 10; z <= center.z + 10; z += 1) {
      assert.equal(landContains(center, { x, y: 320, z }), true);
    }
  }

  assert.equal(landContains(center, { x: center.x - 11, z: center.z }), false);
  assert.equal(landContains(center, { x: center.x + 11, z: center.z }), false);
  assert.equal(landContains(center, { x: center.x, z: center.z - 11 }), false);
  assert.equal(landContains(center, { x: center.x, z: center.z + 11 }), false);
  assert.equal(landContains(center, { x: 40.5, z: -25 }), false);
  assert.equal(landContains(null, center), false);
});

test('AC-01: conflict includes touching lands but leaves a one-block channel', () => {
  assert.equal(landConflict(center, { x: center.x + 21, z: center.z }), true);
  assert.equal(landConflict(center, { x: center.x, z: center.z - 21 }), true);
  assert.equal(landConflict(center, { x: center.x + 21, z: center.z + 21 }), true);
  assert.equal(landConflict(center, { x: center.x + 22, z: center.z }), false);
  assert.equal(landConflict(center, { x: center.x, z: center.z - 22 }), false);
  assert.equal(landConflict(center, { x: center.x + 22, z: center.z + 22 }), false);
  assert.equal(landConflict(center, { x: center.x + 1.5, z: center.z }), false);
});

test('AC-02: reserved cells are checked in the land and its one-block channel', () => {
  const requested = [];
  assert.equal(
    landReserved(center, (x, z) => {
      requested.push([x, z]);
      return false;
    }),
    false,
  );
  assert.equal(requested.length, 23 * 23);
  assert.deepEqual(requested[0], [center.x - 11, center.z - 11]);
  assert.deepEqual(requested.at(-1), [center.x + 11, center.z + 11]);

  for (const reserved of [
    { x: center.x - 11, z: center.z },
    { x: center.x + 11, z: center.z },
    { x: center.x, z: center.z - 11 },
    { x: center.x, z: center.z + 11 },
  ]) {
    assert.equal(
      landReserved(center, (x, z) => x === reserved.x && z === reserved.z),
      true,
    );
  }

  assert.equal(
    landReserved(center, (x, z) => x === center.x + 12 && z === center.z),
    false,
  );
  assert.equal(landReserved(center, 'not-a-callback'), false);
});

test('AC-03: building is public without a land and restricted otherwise', () => {
  assert.equal(canBuild(null, 'anyone'), true);

  const land = {
    ...center,
    owner: 'owner',
    members: ['builder'],
  };
  assert.equal(canBuild(land, 'owner'), true);
  assert.equal(canBuild(land, 'builder'), true);
  assert.equal(canBuild(land, 'visitor'), false);
  assert.equal(canBuild({ ...land, owner: '' }, ''), false);
  assert.equal(canBuild({ ...land, members: 'builder' }, 'owner'), false);
});

test('AC-04: claiming needs at least every material cost', () => {
  assert.equal(canClaim({ tree: 8, stone: 4, iron: 1 }), true);
  assert.equal(
    canClaim({ tree: 9, stone: 4, iron: 1, dirt: 99, sand: 99, coal: 99 }),
    true,
  );

  assert.equal(canClaim({ tree: 7, stone: 4, iron: 1 }), false);
  assert.equal(canClaim({ tree: 8, stone: 3, iron: 1 }), false);
  assert.equal(canClaim({ tree: 8, stone: 4, iron: 0 }), false);
  assert.equal(canClaim({ tree: -8, stone: 4, iron: 1 }), false);
  assert.equal(canClaim(null), false);
});

test('AC-04: transfers allow only one or ten and obey balances and stock limits', () => {
  const inventory = { tree: 12, iron: 0 };
  const box = { tree: 99, iron: 1 };

  assert.equal(canTransfer(inventory, { tree: 98 }, 'tree', 1), true);
  assert.equal(canTransfer(inventory, { tree: 89 }, 'tree', 10), true);
  assert.equal(canTransfer({ tree: 10 }, box, 'tree', -1), true);
  assert.equal(canTransfer({ tree: 0 }, { tree: 10 }, 'tree', -10), true);
  assert.equal(canTransfer({ tree: 1 }, { tree: 10 }, 'tree', -1), true);

  assert.equal(canTransfer(inventory, box, 'tree', 1), false);
  assert.equal(canTransfer({ tree: 7 }, {}, 'tree', 10), false);
  assert.equal(canTransfer({ tree: 2 }, { tree: 0 }, 'tree', -10), false);
  assert.equal(canTransfer(inventory, { iron: 99 }, 'iron', 1), false);
  assert.equal(canTransfer(inventory, { iron: 100 }, 'iron', -1), false);
  assert.equal(canTransfer(inventory, { tree: -1 }, 'tree', -1), false);
  assert.equal(canTransfer({ tree: -1 }, { tree: 10 }, 'tree', -1), false);
  assert.equal(canTransfer(inventory, box, 'tree', 0), false);
  assert.equal(canTransfer(inventory, box, 'tree', 2), false);
  assert.equal(canTransfer(inventory, box, 'tree', -11), false);
  assert.equal(canTransfer(inventory, box, 'unknown', 1), false);
  assert.equal(canTransfer(inventory, box, 'tree', '1'), false);
  assert.deepEqual(inventory, { tree: 12, iron: 0 });
  assert.deepEqual(box, { tree: 99, iron: 1 });
});
