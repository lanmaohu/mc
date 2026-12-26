import { previewCraft } from './craftingRules.js';
import { HOTBAR_KEYS, normalizeHotbar } from './inventoryModel.js';

// Compute the complete mutation before touching the live inventory or save file.
export function planCraft(profile, key, quantity) {
  const batch = previewCraft(profile.inventory, key, quantity);
  if (!batch?.ok) return { ok: false, reason: batch && Object.keys(batch.missing).length ? 'materials' : 'invalid' };
  const inventory = {};
  for (const [item, delta] of Object.entries(batch.delta)) {
    inventory[item] = (profile.inventory[item] ?? 0) + delta;
  }
  const arrowCraftCount = (profile.arrowCraftCount ?? 0) + (key === 'arrow' ? quantity : 0);
  if (!Number.isSafeInteger(arrowCraftCount)) return { ok: false, reason: 'invalid' };
  const hotbar = normalizeHotbar(profile.hotbar);
  if (HOTBAR_KEYS.includes(key) && !hotbar.includes(key)) {
    const slot = hotbar.indexOf(null);
    if (slot >= 0) hotbar[slot] = key;
  }
  // Bow reconciliation already charges materials via the cumulative arrow craft count.
  return { ok: true, inventory, arrowCraftCount, hotbar, ledgerDelta: key === 'arrow' ? {} : batch.delta };
}
