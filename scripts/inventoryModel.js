import { ARMOR_ITEM_KEYS } from './armorRules.js';
import { THROW_KEYS } from './throwPotions.js';
import { POTION_KEYS } from './potions.js';

export const SIGN_BLOCK_ID = 36;
export const THUNDERWOOD_ID = 52;
export const TORCH_BLOCK_ID = 16;
export const FIST_BLOCK_ID = 20;

export const DEFAULT_HOTBAR = Object.freeze([
  'dirt', 'tree', 'stone', 'sand', 'ladder', 'torch', 'door', 'tnt',
]);

export const PLACEABLE_ITEM_KEYS = Object.freeze([
  ...DEFAULT_HOTBAR, 'grass', 'leaves', 'snow', 'fist', 'pollution', 'monsterBlock', 'bed', 'carpet', 'sign',
  'peachLeaves', 'glowstone', 'thunderwood',
]);

export const HOTBAR_KEYS = Object.freeze([...PLACEABLE_ITEM_KEYS, ...THROW_KEYS]);

export const INVENTORY_KEYS = Object.freeze([
  'coal', 'iron', 'diamond', 'cactus', ...HOTBAR_KEYS, 'castleKey', 'arrow', ...POTION_KEYS, ...ARMOR_ITEM_KEYS,
]);

const hotbarItems = new Set(HOTBAR_KEYS);

export function normalizeHotbar(layout) {
  if (!Array.isArray(layout)) return [...DEFAULT_HOTBAR];

  const usedItems = new Set();
  return DEFAULT_HOTBAR.map((_, index) => {
    const item = layout[index];
    if (!hotbarItems.has(item) || usedItems.has(item)) return null;
    usedItems.add(item);
    return item;
  });
}

export function assignHotbarItem(layout, slot, item) {
  const hotbar = normalizeHotbar(layout);
  if (!Number.isInteger(slot) || slot < 1 || slot > hotbar.length) return hotbar;
  if (item !== null && !hotbarItems.has(item)) return hotbar;

  const index = slot - 1;
  const previousIndex = item === null ? -1 : hotbar.indexOf(item);
  if (previousIndex !== -1) hotbar[previousIndex] = hotbar[index];
  hotbar[index] = item;
  return hotbar;
}
