import { normalizeHotbar } from './inventoryModel.js';

const LAYOUT_KEYS = ['build', 'combat', 'explore'];
const layoutKeySet = new Set(LAYOUT_KEYS);

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function stockCount(inventory, item) {
  if (item === null || !isObject(inventory) || !Object.hasOwn(inventory, item)) return 0;
  const count = inventory[item];
  return typeof count === 'number' && Number.isFinite(count) ? Math.max(0, count) : 0;
}

export function readLayouts(raw) {
  const layouts = {};
  if (!isObject(raw)) return layouts;

  for (const key of LAYOUT_KEYS) {
    if (Object.hasOwn(raw, key) && Array.isArray(raw[key])) {
      layouts[key] = normalizeHotbar(raw[key]);
    }
  }
  return layouts;
}

export function saveLayout(raw, key, slots, overwrite = false) {
  if (!layoutKeySet.has(key) || !Array.isArray(slots)) return { error: 'layout_invalid' };

  const layouts = readLayouts(raw);
  if (Object.hasOwn(layouts, key) && !overwrite) return { error: 'confirm_layout' };

  layouts[key] = normalizeHotbar(slots);
  return { layouts };
}

export function layoutPreview(slots, inventory) {
  return normalizeHotbar(slots).map((item) => ({
    item,
    count: stockCount(inventory, item),
  }));
}
