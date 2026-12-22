const armorItems = [
  { key: 'ironHelmet', slot: 'head', name: '铁头盔', iron: 5, reduction: 10 },
  { key: 'ironChestplate', slot: 'chest', name: '铁胸甲', iron: 8, reduction: 15 },
  { key: 'ironLeggings', slot: 'legs', name: '铁护腿', iron: 7, reduction: 10 },
  { key: 'ironBoots', slot: 'feet', name: '铁靴', iron: 4, reduction: 5 }
];

export const IRON_ARMOR = Object.freeze(
  armorItems.map((item) => Object.freeze({ ...item }))
);
export const DIAMOND_ARMOR = Object.freeze([
  { key: 'diamondHelmet', slot: 'head', name: '钻石头盔', reduction: 15, effect: '免疫天气落雷伤害' },
  { key: 'diamondChestplate', slot: 'chest', name: '钻石胸甲', reduction: 20,
    effect: '被其他玩家近战或弓箭命中时，有 10% 的几率击飞攻击者，并扣除对方 10 点生命。' },
  { key: 'diamondLeggings', slot: 'legs', name: '钻石护腿', reduction: 15, effect: '跳跃高度 +20%' },
  { key: 'diamondBoots', slot: 'feet', name: '钻石靴子', reduction: 10, effect: '地面移动速度 +20%，包括冲刺' }
].map(Object.freeze));
export const ARMOR_ITEMS = Object.freeze([...IRON_ARMOR, ...DIAMOND_ARMOR]);
export const ARMOR_ITEM_KEYS = Object.freeze(
  ARMOR_ITEMS.map((item) => item.key)
);
export const ARMOR_SLOTS = Object.freeze(
  IRON_ARMOR.map((item) => item.slot)
);

const ITEMS_BY_KEY = new Map(
  ARMOR_ITEMS.map((item) => [item.key, item])
);
const UPGRADES = new Map(
  DIAMOND_ARMOR.map((item) => [item.slot, item])
);

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasValidCounts(inventory) {
  if (!isRecord(inventory)) return false;

  return Object.keys(inventory).every((key) => {
    const count = inventory[key];
    return Number.isSafeInteger(count) && count >= 0;
  });
}

function countOf(inventory, key) {
  return Object.hasOwn(inventory, key) ? inventory[key] : 0;
}

export function normalizeArmor(raw) {
  const armor = {};
  const source = isRecord(raw) ? raw : null;

  for (const slot of ARMOR_SLOTS) {
    armor[slot] = source
      && Object.hasOwn(source, slot)
      && ITEMS_BY_KEY.get(source[slot])?.slot === slot
      ? source[slot]
      : null;
  }

  return armor;
}

export function armorReduction(armor) {
  const normalized = normalizeArmor(armor);
  let reduction = 0;

  for (const slot of ARMOR_SLOTS) {
    const key = normalized[slot];
    if (key !== null) reduction += ITEMS_BY_KEY.get(key).reduction;
  }

  return reduction;
}

export function armorDamage(rawDamage, armor) {
  if (typeof rawDamage !== 'number' || !Number.isFinite(rawDamage)) return 0;
  if (rawDamage <= 0) return 0;

  const reduction = armorReduction(armor);
  if (reduction === 0) return rawDamage;

  const mitigated = rawDamage * (100 - reduction) / 100;
  return Math.max(1, Math.floor(mitigated + 0.5));
}

export function getArmorChange(inventory, armor, action, key) {
  const item = typeof key === 'string' ? ITEMS_BY_KEY.get(key) : null;
  if (
    !['craft', 'equip', 'unequip', 'upgrade'].includes(action)
    || !item
    || !hasValidCounts(inventory)
  ) {
    return { ok: false, reason: 'invalid' };
  }

  const normalized = normalizeArmor(armor);
  const itemCount = countOf(inventory, item.key);

  const worn = normalized[item.slot];
  if (action === 'upgrade') {
    if (!item.iron || worn !== item.key) return { ok: false, reason: 'not_worn' };
    if (countOf(inventory, 'diamond') < 1) return { ok: false, reason: 'materials' };
    return {
      ok: true, delta: { diamond: -1 },
      armor: { ...normalized, [item.slot]: UPGRADES.get(item.slot).key }
    };
  }

  if (action === 'craft') {
    if (!item.iron) return { ok: false, reason: 'invalid' };
    if (countOf(inventory, 'iron') < item.iron) {
      return { ok: false, reason: 'materials' };
    }
    if (itemCount >= Number.MAX_SAFE_INTEGER) {
      return { ok: false, reason: 'overflow' };
    }

    return {
      ok: true,
      delta: { iron: -item.iron, [item.key]: 1 },
      armor: normalized
    };
  }

  if (action === 'equip') {
    if (normalized[item.slot] === item.key) {
      return { ok: false, reason: 'equipped' };
    }
    if (itemCount === 0) {
      return { ok: false, reason: 'stock' };
    }

    if (worn && countOf(inventory, worn) >= Number.MAX_SAFE_INTEGER) {
      return { ok: false, reason: 'overflow' };
    }
    return {
      ok: true,
      delta: worn ? { [item.key]: -1, [worn]: 1 } : { [item.key]: -1 },
      armor: { ...normalized, [item.slot]: item.key }
    };
  }

  if (worn !== item.key) {
    return { ok: false, reason: 'empty' };
  }
  if (itemCount >= Number.MAX_SAFE_INTEGER) {
    return { ok: false, reason: 'overflow' };
  }

  return {
    ok: true,
    delta: { [item.key]: 1 },
    armor: { ...normalized, [item.slot]: null }
  };
}
