export const BASE_HEALTH = 100;
export const HEALTH_STEP = 20;
export const MAX_HEALTH = 200;

export function readMaxHealth(value) {
  return Number.isInteger(value) && value >= BASE_HEALTH && value <= MAX_HEALTH &&
    (value - BASE_HEALTH) % HEALTH_STEP === 0 ? value : BASE_HEALTH;
}

export function healthUpgrade(inventory, armor, health, maxHealth) {
  const limit = readMaxHealth(maxHealth);
  if (limit === MAX_HEALTH) return { ok: false, reason: 'limit' };
  if (!Number.isSafeInteger(inventory?.diamond) || inventory.diamond < 1) {
    return { ok: false, reason: 'materials' };
  }
  if (!Number.isFinite(health) || health <= 0) return { ok: false, reason: 'not_ready' };
  return {
    ok: true, delta: { diamond: -1 }, armor,
    vitality: { maxHealth: limit + HEALTH_STEP, health: Math.min(health, limit) + HEALTH_STEP }
  };
}
