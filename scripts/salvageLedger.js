import { INVENTORY_KEYS } from './inventoryModel.js';

export function readSalvageLedger(raw) {
  return Object.fromEntries(INVENTORY_KEYS.flatMap(key =>
    Number.isSafeInteger(raw?.[key]) && raw[key] !== 0 ? [[key, raw[key]]] : []));
}

export function appendSalvageLedger(previous, delta) {
  const next = { ...previous };
  for (const [key, amount] of Object.entries(delta)) {
    const total = (next[key] ?? 0) + amount;
    if (!Number.isSafeInteger(total)) return null;
    if (total) next[key] = total;
    else delete next[key];
  }
  return next;
}

export function reconcileSalvageInventory(inventory, from, to) {
  if (!from) return {};
  const change = {};
  for (const key of INVENTORY_KEYS) {
    const delta = (to[key] ?? 0) - (from[key] ?? 0);
    if (delta !== 0) change[key] = Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, (inventory[key] ?? 0) + delta));
  }
  return change;
}
