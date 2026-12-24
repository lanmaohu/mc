import { THROW_HINT, THROW_POTIONS } from './throwPotions.js';
import { POTIONS } from './potions.js';
import { IRON_ARMOR } from './armorRules.js';
import { ARROW_RECIPE_COST, ARROW_RECIPE_OUTPUT } from './bowFlight.js';
export { ARROW_RECIPE_OUTPUT } from './bowFlight.js';

const MAX_SAFE_INTEGER_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

function freezeRecipe(recipe) {
  return Object.freeze({
    ...recipe,
    cost: Object.freeze({ ...recipe.cost })
  });
}

export const CRAFTING_RECIPES = Object.freeze([
  Object.freeze({
    key: 'arrow', name: '箭头', icon: '➶', outputCount: ARROW_RECIPE_OUTPUT,
    cost: ARROW_RECIPE_COST,
    desc: '选中弓并按住攻击键蓄力，每次发射消耗 1 支'
  }),
  freezeRecipe({
    key: 'bed', name: '床', icon: '🛏️', outputCount: 1, cost: { tree: 3, leaves: 2 },
    desc: '横放两格，用武器击床设为重生点，晚上可睡觉'
  }),
  freezeRecipe({
    key: 'pollution', name: '污染方块', icon: '🟪', outputCount: 1, cost: { dirt: 2, coal: 1 },
    desc: '放置后会把接触处周围的普通方块变为同一种材料'
  }),
  freezeRecipe({
    key: 'fist', name: '拳头方块', icon: '✊', outputCount: 1, cost: { stone: 4, tree: 2 },
    desc: '自动攻击 4.5 格内怪物的防御炮台，放好后用 9 号武器击打认主'
  }),
  freezeRecipe({
    key: 'ladder', name: '梯子', icon: '🪜', outputCount: 4, cost: { tree: 2 },
    desc: '贴墙摆放，靠近按 W / 空格攀爬矿洞与高墙'
  }),
  freezeRecipe({
    key: 'torch', name: '火把', icon: '🔥', outputCount: 4, cost: { tree: 1, coal: 1 },
    desc: '插在地面或墙上，照亮黑夜与地下矿洞'
  }),
  freezeRecipe({
    key: 'door', name: '木门', icon: '🚪', outputCount: 1, cost: { tree: 3 },
    desc: '自动建造 2 格高门，右键或按 E 开关，关门挡怪'
  }),
  freezeRecipe({
    key: 'tnt', name: '炸药 TNT', icon: '🧨', outputCount: 2, cost: { coal: 2, sand: 2 },
    desc: '右键或按 E 点燃，2.5 秒后爆炸，会炸伤队友'
  }),
  freezeRecipe({
    key: 'carpet', name: '地毯', icon: '🟩', outputCount: 1, cost: { leaves: 1 },
    desc: '铺在承重方块上，站稳后每秒恢复 1 点生命'
  }),
  freezeRecipe({
    key: 'sign', name: '告示牌', icon: '🪧', outputCount: 2, cost: { tree: 1 },
    desc: '放置后点击写字，用铁镐回收'
  }),
  ...POTIONS.map(({ key, name, icon, ingredient, effect }) => freezeRecipe({
    key, name, icon, outputCount: 1, cost: { leaves: 1, [ingredient]: 1 },
    desc: `背包饮用 3 秒，${effect}${key === 'healthPotion' ? '' : '，持续 60 秒'}`
  })),
  ...THROW_POTIONS.map(({ key, name, icon, cost, effect }) => freezeRecipe({
    key, name, icon, outputCount: 1, cost, desc: `${THROW_HINT}，${effect}`
  })),
  ...IRON_ARMOR.map(({ key, name, iron, reduction }) => freezeRecipe({
    key, name, icon: '🛡️', outputCount: 1, cost: { iron },
    desc: `装备减伤 ${reduction}%`
  }))
]);

const RECIPES_BY_KEY = new Map(CRAFTING_RECIPES.map((recipe) => [recipe.key, recipe]));

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function setOwn(target, key, value) {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true
  });
}

function calculateSalvageAmount(quantity, cost, outputCount) {
  const amount = (BigInt(quantity) * BigInt(cost) * 7n)
    / (BigInt(outputCount) * 10n);
  return amount > MAX_SAFE_INTEGER_BIGINT ? null : amount;
}

export function previewSalvage(recipe, quantity) {
  if (!isRecord(recipe)
    || !Number.isSafeInteger(recipe.outputCount)
    || recipe.outputCount <= 0
    || !Number.isSafeInteger(quantity)
    || quantity < 0
    || !isRecord(recipe.cost)) {
    return null;
  }

  const refunds = [];
  for (const [resource, cost] of Object.entries(recipe.cost)) {
    if (!resource
      || !Number.isSafeInteger(cost)
      || cost <= 0) {
      return null;
    }

    const amount = calculateSalvageAmount(quantity, cost, recipe.outputCount);
    if (amount === null) return null;
    if (amount > 0n) refunds.push([resource, Number(amount)]);
  }

  const preview = {};
  for (const [resource, amount] of refunds) setOwn(preview, resource, amount);
  return preview;
}

function readInventoryCount(inventory, key) {
  if (!Object.hasOwn(inventory, key)) return 0;
  const count = inventory[key];
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}

export function getSalvageChange(inventory, key, quantity) {
  if (!isRecord(inventory)
    || typeof key !== 'string'
    || !Number.isSafeInteger(quantity)
    || quantity <= 0) {
    return { ok: false, reason: 'invalid' };
  }

  const recipe = RECIPES_BY_KEY.get(key);
  if (!recipe) return { ok: false, reason: 'invalid' };

  const refunds = previewSalvage(recipe, quantity);
  if (refunds === null) return { ok: false, reason: 'invalid' };

  const stock = readInventoryCount(inventory, key);
  if (stock === null) return { ok: false, reason: 'invalid' };
  if (stock < quantity) return { ok: false, reason: 'stock' };

  const refundEntries = Object.entries(refunds);
  if (refundEntries.length === 0) return { ok: false, reason: 'empty' };

  const delta = {};
  const startingCounts = new Map([[key, stock]]);
  for (const [resource, amount] of refundEntries) {
    const current = readInventoryCount(inventory, resource);
    if (current === null) return { ok: false, reason: 'invalid' };
    startingCounts.set(resource, current);
    setOwn(delta, resource, amount);
  }

  const itemDelta = (delta[key] ?? 0) - quantity;
  if (itemDelta === 0) {
    delete delta[key];
  } else {
    setOwn(delta, key, itemDelta);
  }

  for (const [resource, change] of Object.entries(delta)) {
    const total = BigInt(startingCounts.get(resource)) + BigInt(change);
    if (total < 0n || total > MAX_SAFE_INTEGER_BIGINT) {
      return { ok: false, reason: 'invalid' };
    }
  }

  return { ok: true, delta };
}
