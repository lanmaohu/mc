export const WEAPON_TIERS = Object.freeze([
  Object.freeze({ damage: 30, reach: 4.5, knockback: 3.5, lift: 0, cost: 0, fireDuration: 0, fireDamage: 0 }),
  Object.freeze({ damage: 52, reach: 4.8, knockback: 4.5, lift: 0, cost: 6, fireDuration: 0, fireDamage: 0 }),
  Object.freeze({ damage: 52, reach: 4.8, knockback: 18, lift: 6, cost: 12, fireDuration: 0, fireDamage: 0 }),
  Object.freeze({ damage: 52, reach: 4.8, knockback: 18, lift: 6, cost: 18, fireDuration: 4, fireDamage: 5 })
]);

export function getWeaponStats(tier) {
  return Number.isInteger(tier) && tier >= 0 && tier < WEAPON_TIERS.length ? WEAPON_TIERS[tier] : WEAPON_TIERS[0];
}

export function readWeaponTier(data) {
  const tier = data?.weaponTier;
  if (Number.isInteger(tier) && tier >= 0 && tier < WEAPON_TIERS.length) return tier;
  return data?.isWeaponAwakened === true || data?.weaponAwakened === true ? 1 : 0;
}
