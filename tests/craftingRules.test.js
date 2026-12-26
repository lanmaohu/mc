import { PotionController, POTION_KEYS, readPotionEffects, damageAfterResistance, isInvulnerable } from '../scripts/potions.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { ARROW_RECIPE_COST } from '../scripts/bowFlight.js';
import {
  ARROW_RECIPE_OUTPUT,
  CRAFTING_RECIPES,
  getSalvageChange,
  previewSalvage
} from '../scripts/craftingRules.js';

const recipe = (key) => CRAFTING_RECIPES.find((entry) => entry.key === key);

test('one log makes two signs and each potion takes one leaf and one ingredient', () => {
  assert.deepEqual(recipe('sign').cost, { tree: 1 });
  assert.equal(recipe('sign').outputCount, 2);
  const ingredients = { healthPotion: 'stone', jumpPotion: 'tree', speedPotion: 'sand', doubleJumpPotion: 'dirt',
    invisibilityPotion: 'door', attackPotion: 'torch', resistancePotion: 'iron' };
  for (const [key, ingredient] of Object.entries(ingredients)) {
    assert.deepEqual(recipe(key).cost, { leaves: 1, [ingredient]: 1 });
    assert.equal(recipe(key).outputCount, 1);
  }
});

test('a three-second drink consumes one bottle, effects coexist and refresh, death cancels', () => {
  const potions = new PotionController();
  const player = {
    health: 45, inventory: { healthPotion: 1, speedPotion: 2, jumpPotion: 1, doubleJumpPotion: 1 },
    spendResource(key) { return this.inventory[key]-- > 0; },
    heal(amount) { this.health += amount; }
  };
  assert.equal(potions.start('healthPotion', player, 0), true);
  assert.equal(potions.start('jumpPotion', player, 500), false);
  potions.update(player, 2999);
  assert.equal(player.health, 45);
  assert.equal(player.inventory.healthPotion, 1);
  potions.update(player, 3000);
  assert.equal(player.health, 75);
  assert.equal(player.inventory.healthPotion, 0);
  for (const [index, key] of ['speedPotion', 'jumpPotion', 'speedPotion'].entries()) {
    const start = (index + 1) * 4000;
    assert.ok(potions.start(key, player, start));
    potions.update(player, start + 3000);
  }
  assert.ok(potions.active('speedPotion', 70000));
  assert.ok(potions.active('jumpPotion', 70000));
  assert.equal(potions.active('jumpPotion', 71000), false);
  assert.equal(potions.active('speedPotion', 75000), false);
  potions.start('doubleJumpPotion', player, 76000);
  player.isDead = true;
  potions.update(player, 79000);
  assert.equal(player.inventory.doubleJumpPotion, 1);
  assert.equal(potions.drinking, null);
});

test('stealth and strength consume one bottle after three seconds and refresh separately', () => {
  const potions = new PotionController();
  const player = {
    inventory: { invisibilityPotion: 2, attackPotion: 1 },
    spendResource(key) { return this.inventory[key]-- > 0; }
  };
  for (const [time, key] of [[0, 'invisibilityPotion'], [4000, 'attackPotion'], [8000, 'invisibilityPotion']]) {
    const stock = player.inventory[key];
    assert.ok(potions.start(key, player, time));
    potions.update(player, time + 2999);
    assert.equal(player.inventory[key], stock);
    assert.equal(potions.update(player, time + 3000), key);
    assert.equal(player.inventory[key], stock - 1);
    assert.equal(potions.effects[key], time + 63000);
  }
  assert.ok(potions.active('attackPotion', 66999));
  assert.equal(potions.active('attackPotion', 67000), false);
  assert.ok(potions.active('invisibilityPotion', 70999));
  assert.equal(potions.active('invisibilityPotion', 71000), false);
  potions.reset();
  assert.deepEqual(potions.effects, {});
});

test('every timed potion lasts exactly 60 seconds and refreshing never adds remaining time', () => {
  for (const key of POTION_KEYS.filter(k => k !== 'healthPotion')) {
    const potions = new PotionController();
    const player = { inventory: { [key]: 2 }, spendResource(k) { return this.inventory[k]-- > 0; } };
    for (const start of [0, 10000]) {
      assert.ok(potions.start(key, player, start));
      const count = player.inventory[key];
      potions.update(player, start + 2999);
      assert.equal(player.inventory[key], count);
      assert.equal(potions.update(player, start + 3000), key);
      assert.equal(player.inventory[key], count - 1);
      assert.equal(potions.effects[key], start + 63000);
      assert.ok(potions.active(key, start + 62999));
      assert.equal(potions.active(key, start + 63000), false);
    }
    assert.deepEqual(readPotionEffects(potions.effects, 72000), { [key]: 73000 });
    assert.deepEqual(readPotionEffects(potions.effects, 73000), {});
    assert.deepEqual(readPotionEffects({ [key]: 999999 }, 1000), { [key]: 61000 });
  }
  assert.deepEqual(readPotionEffects({ healthPotion: 999999 }, 1000), {});
});

test('diamond immunity uses the actual worn pieces and the three-second drink timer', () => {
  const armor = { head: 'diamondHelmet', chest: 'diamondChestplate', legs: 'diamondLeggings', feet: 'diamondBoots' };
  const potions = new PotionController();
  const p = { inventory: { resistancePotion: 2 }, spendResource(key) { return this.inventory[key]-- > 0; } };
  assert.ok(potions.start('resistancePotion', p, 0));
  potions.update(p, 2999);
  assert.equal(isInvulnerable(armor, potions.effects, 2999), false);
  potions.update(p, 3000);
  assert.ok(isInvulnerable(armor, potions.effects, 3000));
  for (const slot of Object.keys(armor)) {
    assert.equal(isInvulnerable({ ...armor, [slot]: null }, potions.effects, 3001), false);
  }
  assert.ok(isInvulnerable(armor, potions.effects, 62999));
  assert.equal(isInvulnerable(armor, potions.effects, 63000), false);
  assert.ok(potions.start('resistancePotion', p, 50000));
  potions.update(p, 53000);
  assert.ok(isInvulnerable(armor, potions.effects, 112999));
  assert.equal(isInvulnerable(armor, potions.effects, 113000), false);
});

test('resistance rounds remaining damage and expires even without a HUD update', () => {
  const effects = { resistancePotion: 63000 };
  assert.equal(damageAfterResistance(100, effects, 62999), 60);
  assert.equal(damageAfterResistance(100, effects, 63000), 100);
  assert.equal(damageAfterResistance(60, effects, 62999), 36);
  assert.equal(damageAfterResistance(18, effects, 62999), 11);
  assert.equal(damageAfterResistance(1, effects, 62999), 1);
  assert.equal(damageAfterResistance(0, effects, 62999), 0);
});

test('the shared recipe catalog preserves the original recipes and includes carpet and armor', () => {
  assert.equal(CRAFTING_RECIPES.length, 23);
  assert.deepEqual(CRAFTING_RECIPES.map(({ key }) => key), [
    'arrow', 'bed', 'pollution', 'fist', 'ladder', 'torch', 'door', 'tnt', 'carpet',
    'sign', 'healthPotion', 'jumpPotion', 'speedPotion', 'doubleJumpPotion', 'invisibilityPotion', 'attackPotion', 'resistancePotion',
    'harmPotion', 'poisonPotion', 'ironHelmet', 'ironChestplate', 'ironLeggings', 'ironBoots'
  ]);

  assert.equal(ARROW_RECIPE_OUTPUT, 2);
  assert.deepEqual(recipe('arrow'), {
    key: 'arrow',
    name: '箭头',
    icon: '➶',
    outputCount: 2,
    cost: ARROW_RECIPE_COST,
    desc: '选中弓并按住攻击键蓄力，每次发射消耗 1 支'
  });
  assert.equal(recipe('arrow').cost, ARROW_RECIPE_COST);
  assert.deepEqual(recipe('bed'), {
    key: 'bed',
    name: '床',
    icon: '🛏️',
    outputCount: 1,
    cost: { tree: 3, leaves: 2 },
    desc: '横放两格，用武器击床设为重生点，晚上可睡觉'
  });
  assert.deepEqual(recipe('pollution'), {
    key: 'pollution',
    name: '污染方块',
    icon: '🟪',
    outputCount: 1,
    cost: { dirt: 2, coal: 1 },
    desc: '放置后会把接触处周围的普通方块变为同一种材料'
  });
  assert.deepEqual(recipe('fist'), {
    key: 'fist',
    name: '拳头方块',
    icon: '✊',
    outputCount: 1,
    cost: { stone: 4, tree: 2 },
    desc: '自动攻击 4.5 格内怪物的防御炮台，放好后用 9 号武器击打认主'
  });
  assert.deepEqual(recipe('ladder'), {
    key: 'ladder',
    name: '梯子',
    icon: '🪜',
    outputCount: 4,
    cost: { tree: 2 },
    desc: '贴墙摆放，靠近按 W / 空格攀爬矿洞与高墙'
  });
  assert.deepEqual(recipe('torch'), {
    key: 'torch',
    name: '火把',
    icon: '🔥',
    outputCount: 4,
    cost: { tree: 1, coal: 1 },
    desc: '插在地面或墙上，照亮黑夜与地下矿洞'
  });
  assert.deepEqual(recipe('door'), {
    key: 'door',
    name: '木门',
    icon: '🚪',
    outputCount: 1,
    cost: { tree: 3 },
    desc: '自动建造 2 格高门，右键或按 E 开关，关门挡怪'
  });
  assert.deepEqual(recipe('tnt'), {
    key: 'tnt',
    name: '炸药 TNT',
    icon: '🧨',
    outputCount: 2,
    cost: { coal: 2, sand: 2 },
    desc: '右键或按 E 点燃，2.5 秒后爆炸，会炸伤队友'
  });
  assert.deepEqual(recipe('carpet'), {
    key: 'carpet',
    name: '地毯',
    icon: '🟩',
    outputCount: 1,
    cost: { leaves: 1 },
    desc: '铺在承重方块上，站稳后每秒恢复 1 点生命'
  });
  assert.deepEqual(CRAFTING_RECIPES.slice(-4).map(({ outputCount, cost }) => [outputCount, cost.iron]),
    [[1, 5], [1, 8], [1, 7], [1, 4]]);
  assert.deepEqual(previewSalvage(recipe('ironHelmet'), 1), { iron: 3 });
  assert.equal(Object.isFrozen(CRAFTING_RECIPES), true);
});

test('salvage preview floors seventy percent independently for each material', () => {
  assert.deepEqual(previewSalvage(recipe('arrow'), 10), { tree: 3, stone: 3 });
  assert.deepEqual(previewSalvage(recipe('bed'), 2), { tree: 4, leaves: 2 });
  assert.deepEqual(previewSalvage(recipe('pollution'), 1), { dirt: 1 });
  assert.deepEqual(previewSalvage(recipe('fist'), 2), { stone: 5, tree: 2 });
  assert.deepEqual(previewSalvage(recipe('ladder'), 10), { tree: 3 });
  assert.deepEqual(previewSalvage(recipe('torch'), 10), { tree: 1, coal: 1 });
  assert.deepEqual(previewSalvage(recipe('door'), 10), { tree: 21 });
  assert.deepEqual(previewSalvage(recipe('tnt'), 10), { coal: 7, sand: 7 });
  assert.deepEqual(previewSalvage(recipe('carpet'), 2), { leaves: 1 });
});

test('salvage preview represents zero and omits zero-valued materials', () => {
  assert.deepEqual(previewSalvage(recipe('arrow'), 0), {});
  assert.deepEqual(previewSalvage(recipe('arrow'), 1), {});
  assert.deepEqual(previewSalvage(recipe('arrow'), 2), {});
  assert.deepEqual(previewSalvage(recipe('ladder'), 2), {});
  assert.deepEqual(previewSalvage(recipe('carpet'), 1), {});
});

test('salvage preview rejects malformed recipes, quantities, and non-safe costs', () => {
  const valid = { outputCount: 1, cost: { tree: 1 } };
  for (const candidate of [
    null,
    [],
    { cost: { tree: 1 } },
    { outputCount: 0, cost: { tree: 1 } },
    { outputCount: -1, cost: { tree: 1 } },
    { outputCount: 1.5, cost: { tree: 1 } },
    { outputCount: Number.MAX_SAFE_INTEGER + 1, cost: { tree: 1 } },
    { outputCount: 1, cost: null },
    { outputCount: 1, cost: [] },
    { outputCount: 1, cost: { tree: 0 } },
    { outputCount: 1, cost: { tree: -1 } },
    { outputCount: 1, cost: { tree: 1.5 } },
    { outputCount: 1, cost: { tree: Number.MAX_SAFE_INTEGER + 1 } },
    { outputCount: 1, cost: { '': 1 } }
  ]) {
    assert.equal(previewSalvage(candidate, 1), null);
  }

  for (const quantity of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, '1', null]) {
    assert.equal(previewSalvage(valid, quantity), null);
  }
});

test('salvage arithmetic is exact across safe integer and overflow boundaries', () => {
  const largeCost = {
    outputCount: 1,
    cost: { tree: Number.MAX_SAFE_INTEGER }
  };
  assert.deepEqual(previewSalvage(largeCost, 1), {
    tree: 6305039478318693
  });

  const exactMaximum = {
    outputCount: 7,
    cost: { tree: Number.MAX_SAFE_INTEGER }
  };
  assert.deepEqual(previewSalvage(exactMaximum, 10), {
    tree: Number.MAX_SAFE_INTEGER
  });
  assert.equal(previewSalvage(exactMaximum, 11), null);
  assert.equal(previewSalvage({
    outputCount: 1,
    cost: { tree: Number.MAX_SAFE_INTEGER }
  }, Number.MAX_SAFE_INTEGER), null);
});

test('a salvage change consumes stock and adds only the previewed refunds', () => {
  const inventory = { arrow: 15, tree: 4, stone: 1, leaves: 7 };
  const before = structuredClone(inventory);

  assert.deepEqual(getSalvageChange(inventory, 'arrow', 10), {
    ok: true,
    delta: { tree: 3, stone: 3, arrow: -10 }
  });
  assert.deepEqual(getSalvageChange({ ...inventory, carpet: 2 }, 'carpet', 2), {
    ok: true,
    delta: { leaves: 1, carpet: -2 }
  });
  assert.deepEqual(inventory, before);
});

test('salvage changes report stock, empty, and invalid outcomes explicitly', () => {
  assert.deepEqual(getSalvageChange({ arrow: 9 }, 'arrow', 10), {
    ok: false,
    reason: 'stock'
  });
  assert.deepEqual(getSalvageChange({}, 'arrow', 1), {
    ok: false,
    reason: 'stock'
  });
  assert.deepEqual(getSalvageChange({ arrow: 2 }, 'arrow', 2), {
    ok: false,
    reason: 'empty'
  });
  assert.deepEqual(getSalvageChange({ carpet: 1 }, 'carpet', 1), {
    ok: false,
    reason: 'empty'
  });

  for (const [inventory, key, quantity] of [
    [null, 'arrow', 1],
    [[], 'arrow', 1],
    [{ arrow: 1 }, 'missing', 1],
    [{ arrow: 1 }, 'arrow', 0],
    [{ arrow: 1 }, 'arrow', -1],
    [{ arrow: 1 }, 'arrow', 1.5],
    [{ arrow: 1 }, 'arrow', Number.MAX_SAFE_INTEGER + 1],
    [{ arrow: undefined }, 'arrow', 1],
    [{ arrow: null }, 'arrow', 1],
    [{ arrow: -1 }, 'arrow', 1],
    [{ arrow: 1.5 }, 'arrow', 1],
    [{ arrow: '1' }, 'arrow', 1],
    [{ arrow: 10, tree: undefined }, 'arrow', 10],
    [{ arrow: 10, tree: -1 }, 'arrow', 10]
  ]) {
    assert.deepEqual(getSalvageChange(inventory, key, quantity), {
      ok: false,
      reason: 'invalid'
    });
  }
});

test('salvage changes refuse material additions that leave the safe integer range', () => {
  assert.deepEqual(getSalvageChange({
    arrow: 10,
    tree: Number.MAX_SAFE_INTEGER - 2,
    stone: 0
  }, 'arrow', 10), {
    ok: false,
    reason: 'invalid'
  });
  assert.deepEqual(getSalvageChange({
    arrow: 10,
    tree: Number.MAX_SAFE_INTEGER - 3,
    stone: 0
  }, 'arrow', 10), {
    ok: true,
    delta: { tree: 3, stone: 3, arrow: -10 }
  });
});
