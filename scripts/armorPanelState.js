import { ARMOR_ITEMS, normalizeArmor } from './armorRules.js';

export function armorPanelHasContent(armor, inventory) {
  const normalized = normalizeArmor(armor);
  const counts = inventory && typeof inventory === 'object' ? inventory : {};

  return ARMOR_ITEMS.some(({ key, slot }) => {
    const available = counts[key];
    return normalized[slot] === key
      || (Number.isFinite(available) && available > 0);
  });
}

export function resetArmorPanelState(hasArmor = false) {
  return {
    expanded: Boolean(hasArmor),
    manuallyControlled: false,
    hadArmor: Boolean(hasArmor),
  };
}

export function syncArmorPanelState(state, hasArmor) {
  const previous = state ?? resetArmorPanelState();
  const expanded = previous.expanded === true;
  const manuallyControlled = previous.manuallyControlled === true;
  const hadArmor = previous.hadArmor === true;

  if (hasArmor && !hadArmor) {
    return {
      expanded: true,
      manuallyControlled: false,
      hadArmor: true,
    };
  }

  if (!hasArmor) {
    return {
      expanded: manuallyControlled && expanded,
      manuallyControlled,
      hadArmor: false,
    };
  }

  return {
    expanded: manuallyControlled ? expanded : true,
    manuallyControlled,
    hadArmor: true,
  };
}

export function toggleArmorPanelState(state, hasArmor) {
  const previous = state ?? resetArmorPanelState(hasArmor);
  return {
    expanded: !previous.expanded,
    manuallyControlled: true,
    hadArmor: Boolean(hasArmor),
  };
}
