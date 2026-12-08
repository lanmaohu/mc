export const FEIYU_MAX_HP = 100;
export const FEIYU_MODE_PRICES = Object.freeze({ battle: 150, defense: 240 });
export const FEIYU_BATTLE_DURATION_MS = 60_000;
export const FEIYU_RESPAWN_DELAY_MS = 60_000;
export const FEIYU_GUARD_RANGE = 3;
export const FEIYU_REACH = 4.8;

export function readFeiyuPosition(value) {
  if (!value || ![value.x, value.y, value.z].every(Number.isFinite)) return null;
  const { x, y, z } = value;
  return { x, y, z };
}

function validDeadline(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

export function readFeiyuCompanion(raw) {
  const position = readFeiyuPosition(raw?.position);
  if (!position || !Number.isFinite(raw.hp)) return null;
  const hp = Math.min(FEIYU_MAX_HP, Math.max(0, raw.hp));
  const battleEndsAt = validDeadline(raw.battleEndsAt);
  const mode = hp > 0 && (raw.mode === 'defense' || (raw.mode === 'battle' && battleEndsAt))
    ? raw.mode : 'idle';
  return {
    position,
    yaw: Number.isFinite(raw.yaw) ? raw.yaw : 0,
    hp,
    mode,
    battleEndsAt: mode === 'battle' ? battleEndsAt : 0,
    respawnAt: hp === 0 ? validDeadline(raw.respawnAt) : 0
  };
}

export function expireFeiyuMode(companion, now = Date.now()) {
  if (companion?.mode === 'battle' && companion.battleEndsAt <= now) {
    return { ...companion, mode: 'idle', battleEndsAt: 0 };
  }
  return companion;
}

export function summonFeiyu(previous, position, yaw, now = Date.now()) {
  const placement = readFeiyuPosition(position);
  if (!placement || (previous?.hp === 0 && previous.respawnAt > now)) return null;
  const alive = previous?.hp > 0;
  const companion = alive ? expireFeiyuMode(previous, now)
    : { hp: FEIYU_MAX_HP, mode: 'idle', battleEndsAt: 0, respawnAt: 0 };
  return { ...companion, position: placement, yaw: Number.isFinite(yaw) ? yaw : 0 };
}

export function purchaseFeiyuMode(companion, balance, mode, now = Date.now()) {
  if (!Object.hasOwn(FEIYU_MODE_PRICES, mode)) return { ok: false, reason: 'invalid_mode' };
  if (!companion) return { ok: false, reason: 'no_companion' };
  if (companion.hp === 0) return { ok: false, reason: 'cooldown' };
  const current = expireFeiyuMode(companion, now);
  if (current.mode === mode) return { ok: false, reason: 'same_mode' };
  const price = FEIYU_MODE_PRICES[mode];
  if (!Number.isSafeInteger(balance) || balance < price) return { ok: false, reason: 'insufficient_points' };
  return {
    ok: true,
    balance: balance - price,
    companion: {
      ...current,
      mode,
      battleEndsAt: mode === 'battle' ? now + FEIYU_BATTLE_DURATION_MS : 0
    }
  };
}

export function harmFeiyu(companion, damage, now = Date.now()) {
  if (!companion || companion.hp <= 0 || !Number.isFinite(damage) || damage <= 0) return companion;
  const hp = Math.max(0, companion.hp - damage);
  if (hp > 0) return { ...companion, hp };
  return { ...companion, hp: 0, mode: 'idle', battleEndsAt: 0, respawnAt: now + FEIYU_RESPAWN_DELAY_MS };
}
