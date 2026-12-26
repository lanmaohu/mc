import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CRAFTING_RECIPES,
  maxCraftCount,
  minimumSalvageCount,
  previewCraft,
  previewSalvage,
  recipeCategory
} from '../scripts/craftingRules.js';

const recipe = (key) => CRAFTING_RECIPES.find((entry) => entry.key === key);

test('recipe categories partition the 23 recipes without changing their order', () => {
  const expected = {
    building: ['bed', 'pollution', 'ladder', 'torch', 'door', 'carpet', 'sign'],
    combat: ['arrow', 'fist', 'tnt'],
    potion: [
      'healthPotion', 'jumpPotion', 'speedPotion', 'doubleJumpPotion',
      'invisibilityPotion', 'attackPotion', 'resistancePotion',
      'harmPotion', 'poisonPotion'
    ],
    armor: ['ironHelmet', 'ironChestplate', 'ironLeggings', 'ironBoots']
  };

  assert.deepEqual(
    CRAFTING_RECIPES.map(({ key }) => [key, recipeCategory(key)]),
    ['arrow', 'bed', 'pollution', 'fist', 'ladder', 'torch', 'door', 'tnt', 'carpet',
      'sign', 'healthPotion', 'jumpPotion', 'speedPotion', 'doubleJumpPotion',
      'invisibilityPotion', 'attackPotion', 'resistancePotion', 'harmPotion',
      'poisonPotion', 'ironHelmet', 'ironChestplate', 'ironLeggings', 'ironBoots']
      .map((key) => [
        key,
        Object.entries(expected).find(([, keys]) => keys.includes(key))[0]
      ])
  );
  assert.deepEqual(
    Object.fromEntries(Object.keys(expected).map((category) => [
      category,
      CRAFTING_RECIPES.filter(({ key }) => recipeCategory(key) === category).map(({ key }) => key)
    ])),
    expected
  );
  for (const invalid of ['', 'missing', 'Arrow', null, undefined, 1, {}, []]) {
    assert.equal(recipeCategory(invalid), null);
  }
});

test('maximum craft counts cover all recipes and use the tightest material limit', () => {
  for (const { key, cost } of CRAFTING_RECIPES) {
    const inventory = Object.fromEntries(
      Object.entries(cost).map(([resource, amount]) => [resource, amount * 2])
    );
    assert.equal(maxCraftCount(inventory, key), 2, key);
    assert.equal(previewCraft(inventory, key, 2).ok, true, key);
    assert.equal(previewCraft(inventory, key, 3).ok, false, key);
  }

  assert.equal(maxCraftCount({ tree: 6, stone: 4 }, 'arrow'), 4);
  assert.equal(maxCraftCount({ tree: 2, coal: 2 }, 'torch'), 2);
  assert.equal(maxCraftCount({ iron: 10 }, 'ironHelmet'), 2);
  assert.equal(maxCraftCount({}, 'arrow'), 0);
});

test('maximum craft counts stop before total output or stored inventory overflows', () => {
  assert.equal(maxCraftCount({
    tree: 10,
    stone: 10,
    arrow: Number.MAX_SAFE_INTEGER - 3
  }, 'arrow'), 1);
  assert.equal(maxCraftCount({
    tree: 10,
    stone: 10,
    arrow: Number.MAX_SAFE_INTEGER - 1
  }, 'arrow'), 0);

  const minimumCapped = maxCraftCount({
    tree: Number.MAX_SAFE_INTEGER,
    stone: Number.MAX_SAFE_INTEGER
  }, 'arrow');
  assert.equal(minimumCapped, Math.floor(Number.MAX_SAFE_INTEGER / 2));
  assert.equal(previewCraft({
    tree: Number.MAX_SAFE_INTEGER,
    stone: Number.MAX_SAFE_INTEGER
  }, 'arrow', minimumCapped).ok, true);
  assert.equal(previewCraft({
    tree: Number.MAX_SAFE_INTEGER,
    stone: Number.MAX_SAFE_INTEGER
  }, 'arrow', minimumCapped + 1), null);
});

test('batch previews cover all 23 recipes and match the matching inventory delta', () => {
  for (const { key, cost, outputCount } of CRAFTING_RECIPES) {
    const inventory = Object.fromEntries(
      Object.entries(cost).map(([resource, amount]) => [resource, amount * 2 + 3])
    );
    inventory[key] = 5;
    const before = structuredClone(inventory);
    const expectedCost = Object.fromEntries(
      Object.entries(cost).map(([resource, amount]) => [resource, amount * 2])
    );
    const expectedDelta = Object.fromEntries(
      Object.entries(expectedCost).map(([resource, amount]) => [resource, -amount])
    );
    expectedDelta[key] = outputCount * 2;

    assert.deepEqual(previewCraft(inventory, key, 2), {
      ok: true,
      cost: expectedCost,
      output: outputCount * 2,
      missing: {},
      delta: expectedDelta
    }, key);
    assert.deepEqual(inventory, before, key);
  }

  assert.deepEqual(previewCraft({ tree: 6, stone: 4 }, 'arrow', 4), {
    ok: true,
    cost: { tree: 4, stone: 4 },
    output: 8,
    missing: {},
    delta: { tree: -4, stone: -4, arrow: 8 }
  });
  assert.deepEqual(previewCraft({ tree: 2, coal: 2 }, 'torch', 2), {
    ok: true,
    cost: { tree: 2, coal: 2 },
    output: 8,
    missing: {},
    delta: { tree: -2, coal: -2, torch: 8 }
  });
  assert.deepEqual(previewCraft({ iron: 10 }, 'ironHelmet', 2), {
    ok: true,
    cost: { iron: 10 },
    output: 2,
    missing: {},
    delta: { iron: -10, ironHelmet: 2 }
  });
});

test('insufficient materials keep the full preview and list only shortages', () => {
  const inventory = { tree: 2, stone: 3, arrow: 5 };
  const before = structuredClone(inventory);
  assert.deepEqual(previewCraft(inventory, 'arrow', 3), {
    ok: false,
    cost: { tree: 3, stone: 3 },
    output: 6,
    missing: { tree: 1 },
    delta: {}
  });
  assert.deepEqual(inventory, before);

  assert.deepEqual(previewCraft({}, 'bed', 1), {
    ok: false,
    cost: { tree: 3, leaves: 2 },
    output: 1,
    missing: { tree: 3, leaves: 2 },
    delta: {}
  });
});

test('batch previews refuse overflow without changing inventory', () => {
  const inventory = {
    tree: 10,
    stone: 10,
    arrow: Number.MAX_SAFE_INTEGER - 3
  };
  const before = structuredClone(inventory);
  assert.deepEqual(previewCraft(inventory, 'arrow', 2), {
    ok: false,
    cost: { tree: 2, stone: 2 },
    output: 4,
    missing: {},
    delta: {}
  });
  assert.deepEqual(inventory, before);
  assert.equal(previewCraft({
    tree: Number.MAX_SAFE_INTEGER,
    leaves: Number.MAX_SAFE_INTEGER
  }, 'bed', Number.MAX_SAFE_INTEGER), null);
});

test('minimum salvage counts agree with floored seventy-percent previews for all recipes', () => {
  const expected = {
    arrow: 3,
    bed: 1,
    pollution: 1,
    fist: 1,
    ladder: 3,
    torch: 6,
    door: 1,
    tnt: 2,
    carpet: 2,
    sign: 3,
    healthPotion: 2,
    jumpPotion: 2,
    speedPotion: 2,
    doubleJumpPotion: 2,
    invisibilityPotion: 2,
    attackPotion: 2,
    resistancePotion: 2,
    harmPotion: 2,
    poisonPotion: 2,
    ironHelmet: 1,
    ironChestplate: 1,
    ironLeggings: 1,
    ironBoots: 1
  };

  for (const entry of CRAFTING_RECIPES) {
    const minimum = expected[entry.key];
    assert.equal(minimumSalvageCount(entry.key), minimum, entry.key);
    assert.deepEqual(previewSalvage(entry, minimum - 1), {}, entry.key);
    assert.notDeepEqual(previewSalvage(entry, minimum), {}, entry.key);
  }

  assert.deepEqual(previewSalvage(recipe('torch'), 6), { tree: 1, coal: 1 });
  assert.deepEqual(previewSalvage(recipe('arrow'), 3), { tree: 1, stone: 1 });
  assert.deepEqual(previewSalvage(recipe('healthPotion'), 2), { leaves: 1, stone: 1 });
  assert.deepEqual(previewSalvage(recipe('pollution'), 1), { dirt: 1 });
});

test('new workbench helpers reject invalid keys, counts, and inventories at boundaries', () => {
  const invalidInventories = [
    null,
    undefined,
    [],
    'inventory',
    { tree: -1 },
    { tree: 1.5 },
    { tree: Number.MAX_SAFE_INTEGER + 1 },
    { tree: '1' },
    { tree: null },
    { tree: undefined },
    { tree: 1, stone: NaN },
    { tree: 1, unrelated: -1 }
  ];
  for (const inventory of invalidInventories) {
    assert.equal(maxCraftCount(inventory, 'arrow'), 0);
    assert.equal(previewCraft(inventory, 'arrow', 1), null);
  }

  for (const key of ['missing', '', 'Arrow', null, undefined, 1, {}, []]) {
    assert.equal(maxCraftCount({ tree: 1, stone: 1 }, key), 0);
    assert.equal(previewCraft({ tree: 1, stone: 1 }, key, 1), null);
    assert.equal(minimumSalvageCount(key), null);
  }

  for (const count of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '1', null, undefined, NaN, Infinity]) {
    assert.equal(previewCraft({ tree: 1, stone: 1 }, 'arrow', count), null);
  }
});
