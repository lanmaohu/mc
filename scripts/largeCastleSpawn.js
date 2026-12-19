import { MOB_TYPES } from './mobs/mobRegistry.js';
import { LARGE_CASTLE_KING_TYPE } from './largeCastleLayout.js';

export const LARGE_CASTLE_SPAWN_INTERVAL_SECONDS = 5;
export const LARGE_CASTLE_SPAWN_LIMIT = 25;
export const LARGE_CASTLE_SPAWNER_COUNT = 5;
export const LARGE_CASTLE_MOB_ID_PREFIX = 'large_castle_mob_';

const CLOCK_TOLERANCE_SECONDS = 1e-9;

export function readLargeCastleKingHealth(value) {
  const max = MOB_TYPES[LARGE_CASTLE_KING_TYPE].maxHealth;
  return Number.isFinite(value) ? Math.max(0, Math.min(max, Math.ceil(value))) : max;
}

function isSlot(slot) {
  return Number.isInteger(slot) && slot >= 0 && slot < LARGE_CASTLE_SPAWNER_COUNT;
}

export function createLargeCastleSpawnState(raw) {
  const count = Number.isInteger(raw?.count)
    ? Math.min(LARGE_CASTLE_SPAWN_LIMIT, Math.max(0, raw.count))
    : 0;
  return {
    count,
    nextSlot: isSlot(raw?.nextSlot) ? raw.nextSlot : count % LARGE_CASTLE_SPAWNER_COUNT
  };
}

export function createLargeCastleSpawnClock() {
  return { elapsed: 0 };
}

/**
 * Returns whether one round is due. Skipped rounds never accumulate.
 * The caller passes seconds only while the same authority owns the clock.
 */
export function advanceLargeCastleSpawnClock(clock, deltaSeconds, active, state) {
  if (!active || state.count >= LARGE_CASTLE_SPAWN_LIMIT) {
    clock.elapsed = 0;
    return false;
  }
  if (!Number.isFinite(deltaSeconds) || deltaSeconds <= 0) return false;

  clock.elapsed += deltaSeconds;
  if (clock.elapsed + CLOCK_TOLERANCE_SECONDS < LARGE_CASTLE_SPAWN_INTERVAL_SECONDS) return false;

  clock.elapsed = 0;
  return true;
}

/**
 * Tries each slot once in order. The caller decides whether its block,
 * exit and candidate positions are currently usable.
 */
export function findLargeCastleSpawn(state, spawners, getAvailablePosition) {
  if (state.count >= LARGE_CASTLE_SPAWN_LIMIT) return null;

  const sequence = state.count + 1;
  for (let step = 0; step < LARGE_CASTLE_SPAWNER_COUNT; step++) {
    const slot = (state.nextSlot + step) % LARGE_CASTLE_SPAWNER_COUNT;
    const spawner = spawners[slot];
    if (!spawner) continue;

    const position = getAvailablePosition(spawner, slot, sequence);
    if (position && [position.x, position.y, position.z].every(Number.isFinite)) {
      return { slot, sequence, position };
    }
  }
  return null;
}

/** The caller only records successful attempts. The sequence rejects stale acknowledgements. */
export function recordLargeCastleSpawn(state, attempt) {
  if (state.count >= LARGE_CASTLE_SPAWN_LIMIT || attempt?.sequence !== state.count + 1 || !isSlot(attempt.slot)) {
    return null;
  }
  return {
    count: attempt.sequence,
    nextSlot: (attempt.slot + 1) % LARGE_CASTLE_SPAWNER_COUNT
  };
}

export function largeCastleMobId(sequence) {
  return Number.isInteger(sequence) && sequence >= 1 && sequence <= LARGE_CASTLE_SPAWN_LIMIT
    ? LARGE_CASTLE_MOB_ID_PREFIX + sequence
    : null;
}
