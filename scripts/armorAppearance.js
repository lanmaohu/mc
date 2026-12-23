import {
  DIAMOND_ARMOR,
  IRON_ARMOR,
  normalizeArmor
} from './armorRules.js';

const MATERIAL_BY_ITEM_KEY = new Map([
  ...IRON_ARMOR.map(({ key }) => [key, 'iron']),
  ...DIAMOND_ARMOR.map(({ key }) => [key, 'diamond'])
]);

export function armorAppearance(raw) {
  const armor = normalizeArmor(raw);

  return Object.fromEntries(
    Object.entries(armor).map(([slot, key]) => [
      slot,
      key === null ? null : MATERIAL_BY_ITEM_KEY.get(key)
    ])
  );
}
