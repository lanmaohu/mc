const armorItems = [
  { key: 'ironHelmet', slot: 'head', name: '铁头盔', iron: 5, reduction: 10 },
  { key: 'ironChestplate', slot: 'chest', name: '铁胸甲', iron: 8, reduction: 15 },
  { key: 'ironLeggings', slot: 'legs', name: '铁护腿', iron: 7, reduction: 10 },
  { key: 'ironBoots', slot: 'feet', name: '铁靴', iron: 4, reduction: 5 }
];

export const ARMOR_ITEMS = Object.freeze(
  armorItems.map((item) => Object.freeze({ ...item }))
);
export const ARMOR_ITEM_KEYS = Object.freeze(
  ARMOR_ITEMS.map((item) => item.key)
);
export const ARMOR_SLOTS = Object.freeze(
  ARMOR_ITEMS.map((item) => item.slot)
);

const ITEMS_BY_KEY = new Map(
  ARMOR_ITEMS.map((item) => [item.key, item])
);
const ITEMS_BY_SLOT = new Map(
  ARMOR_ITEMS.map((item) => [item.slot, item])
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
    const expectedKey = ITEMS_BY_SLOT.get(slot).key;
    armor[slot] = source
      && Object.hasOwn(source, slot)
      && source[slot] === expectedKey
      ? expectedKey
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
    !['craft', 'equip', 'unequip'].includes(action)
    || !item
    || !hasValidCounts(inventory)
  ) {
    return { ok: false, reason: 'invalid' };
  }

  const normalized = normalizeArmor(armor);
  const itemCount = countOf(inventory, item.key);

  if (action === 'craft') {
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

    return {
      ok: true,
      delta: { [item.key]: -1 },
      armor: { ...normalized, [item.slot]: item.key }
    };
  }

  if (normalized[item.slot] === null) {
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
