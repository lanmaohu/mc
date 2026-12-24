import test from 'node:test';
import assert from 'node:assert/strict';
import { startThrow, advanceThrow, predictThrow, splashTargets } from '../scripts/throwFlight.js';
import { combatTarget } from '../scripts/bowFlight.js';
import { PotionController } from '../scripts/potions.js';
import { CRAFTING_RECIPES } from '../scripts/craftingRules.js';
import { normalizeHotbar, assignHotbarItem, INVENTORY_KEYS, PLACEABLE_ITEM_KEYS } from '../scripts/inventoryModel.js';

test('throwable bottles craft singly, fit slots 1–8, are not blocks and cannot be drunk', () => {
  let hotbar = normalizeHotbar();
  for (const [key, material, slot] of [['harmPotion', 'coal', 1], ['poisonPotion', 'cactus', 8]]) {
    const recipe = CRAFTING_RECIPES.find(r => r.key === key);
    assert.deepEqual(recipe.cost, { leaves: 1, [material]: 1 });
    assert.equal(recipe.outputCount, 1);
    assert.ok(INVENTORY_KEYS.includes(key));
    assert.ok(!PLACEABLE_ITEM_KEYS.includes(key));
    hotbar = assignHotbarItem(hotbar, slot, key);
    assert.equal(normalizeHotbar(hotbar)[slot - 1], key);
    assert.equal(new PotionController().start(key, { inventory: { [key]: 1 } }), false);
  }
});

const origin = { x: 0, y: 2, z: 0 };
const aim = { x: 1, y: 0, z: 0 };
const ground = (x, y) => y === 0;
const target = (id, x, z = 0) => combatTarget(id, { x, y: 0.5, z }, 0.5, 1.9);

test('the arc guide matches actual hits at different frame rates, on the floor and a target box', () => {
  for (const targets of [[], [target(1, 4)]]) {
    const preview = predictThrow(origin, aim, targets, ground);
    for (const dt of [1 / 60, 0.07, 0.15]) {
      const shot = startThrow(origin, aim);
      let hit;
      for (let i = 0; i < 180 && !hit; i++) hit = advanceThrow(shot, dt, targets, ground);
      assert.deepEqual(shot.position, preview);
      assert.equal(hit.kind, targets.length ? 'target' : 'block');
      if (targets.length) assert.equal(preview.x, 3.5);
      else assert.equal(preview.y, 0.5);
    }
  }
});

test('splash hits nearby bodies once and stops at cover or outside two blocks', () => {
  const shot = startThrow(origin, aim);
  const targets = [target(1, 4), target(2, 4, 1.5), target(3, 4, 2.6), target(4, 5.8)];
  const wall = x => x === 5;
  const hit = advanceThrow(shot, 1, targets, wall);
  assert.deepEqual(splashTargets(shot, hit, targets, wall).map(t => t.id), [1, 2]);
  const blocked = startThrow(origin, aim);
  const impact = advanceThrow(blocked, 1, [targets[3]], wall);
  assert.equal(impact.kind, 'block');
  assert.deepEqual(splashTargets(blocked, impact, [targets[3]], wall), []);
});
