import { BEDROCK_Y } from './worldBounds.js';
import { TORCH_BLOCK_ID } from './inventoryModel.js';

export const MONSTER_BLOCK_ACTIVATION_RADIUS = 50;
export const MONSTER_BLOCK_SPAWN_RADIUS = 12;
export const MONSTER_BLOCK_SPAWN_LIMIT = 4;
export const MONSTER_BLOCK_SPAWN_INTERVAL = 5;

const ADJACENT_FACES = [
  [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]
];
const CLOCK_EPSILON = 1e-9;

function isSource(source) {
  return Boolean(
    source &&
      Number.isSafeInteger(source.x) &&
      Number.isSafeInteger(source.y) &&
      Number.isSafeInteger(source.z)
  );
}

function sourceKey(source) {
  return `${source.x},${source.y},${source.z}`;
}

function isLiving(entity) {
  return Boolean(entity) && entity.isDead !== true && entity.state !== 'dead';
}

function hasPosition(entity) {
  const position = entity?.position;
  return Boolean(
    position &&
      Number.isFinite(position.x) &&
      Number.isFinite(position.y) &&
      Number.isFinite(position.z)
  );
}

export function isWithinMonsterBlockRange(source, position) {
  if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.z)) return false;
  return (position.x - source.x) ** 2 + (position.z - source.z) ** 2 <= MONSTER_BLOCK_ACTIVATION_RADIUS ** 2;
}

function isActivePlayerNear(source, players) {
  for (const player of players) {
    if (
      !isLiving(player) ||
      player.isActive === false ||
      !hasPosition(player)
    ) {
      continue;
    }

    if (isWithinMonsterBlockRange(source, player.position)) return true;
  }
  return false;
}

function liveEnemyCount(source, mobs) {
  let count = 0;
  const radiusSquared = MONSTER_BLOCK_SPAWN_RADIUS * MONSTER_BLOCK_SPAWN_RADIUS;

  for (const mob of mobs) {
    if (!isLiving(mob) || !hasPosition(mob)) continue;

    const dx = mob.position.x - source.x;
    const dy = mob.position.y - source.y;
    const dz = mob.position.z - source.z;
    if (dx * dx + dy * dy + dz * dz <= radiusSquared + CLOCK_EPSILON) {
      count++;
    }
  }
  return count;
}

function getTorchStatus(source, worldHeight, getBlockId) {
  if (
    !Number.isSafeInteger(worldHeight) ||
    source.y <= BEDROCK_Y ||
    source.y >= worldHeight ||
    typeof getBlockId !== 'function'
  ) {
    return 'unknown';
  }

  let missing = false;
  for (const [dx, dy, dz] of ADJACENT_FACES) {
    const y = source.y + dy;
    if (y < BEDROCK_Y || y >= worldHeight) continue;
    const blockId = getBlockId(source.x + dx, y, source.z + dz);
    if (blockId === TORCH_BLOCK_ID) return 'blocked';
    if (!Number.isSafeInteger(blockId)) missing = true;
  }
  return missing ? 'unknown' : 'open';
}

/**
 * Pure clock and eligibility coordinator for regular monster-block spawners.
 *
 * `spawn(source)` owns safe footprint and position checks. It returns whether
 * placement succeeded and, on success, must synchronously append the new mob
 * to the shared `mobs` array before returning so later sources see that mob.
 */
export class MonsterBlockSpawner {
  #timers = new Map();

  reset() {
    this.#timers.clear();
  }

  onBlockChanged(x, y, z, blockId) {
    if (!this.#timers.size) return;
    this.#timers.delete(sourceKey({ x, y, z }));
    // Even a torch placed and removed between scans must restart the countdown.
    if (blockId !== TORCH_BLOCK_ID) return;
    for (const [dx, dy, dz] of ADJACENT_FACES) {
      this.#timers.delete(sourceKey({ x: x + dx, y: y + dy, z: z + dz }));
    }
  }

  /**
   * Returns whether at least one source spawned during this update.
   *
   * The callback is deliberately called with only the source. Safe placement
   * and footprint validation belong to the callback; this module only owns
   * deterministic activation, timing, torch, and population rules.
   */
  update(
    dt,
    {
      sources = [],
      players = [],
      mobs = [],
      getBlockId,
      worldHeight,
      sampleAtEnd = false,
      spawn
    } = {}
  ) {
    const validSources = [];
    const currentKeys = new Set();

    for (const source of Array.isArray(sources) ? sources : []) {
      if (!isSource(source)) continue;
      const key = sourceKey(source);
      if (currentKeys.has(key)) continue;
      currentKeys.add(key);
      validSources.push(source);
    }

    for (const key of this.#timers.keys()) {
      if (!currentKeys.has(key)) this.#timers.delete(key);
    }

    const advance = Number.isFinite(dt) && dt > 0;
    const playerList = Array.isArray(players) ? players : [];
    const mobList = Array.isArray(mobs) ? mobs : [];
    let spawned = false;

    for (const source of validSources) {
      const key = sourceKey(source);
      let timer = this.#timers.get(key);
      if (!timer) {
        timer = { elapsed: 0, eligible: false };
        this.#timers.set(key, timer);
      }

      const torch = getTorchStatus(source, worldHeight, getBlockId);
      const active = isActivePlayerNear(source, playerList);
      const capped =
        liveEnemyCount(source, mobList) >= MONSTER_BLOCK_SPAWN_LIMIT;
      if (torch === 'blocked' || !active || capped) {
        timer.elapsed = 0;
        timer.eligible = false;
        continue;
      }

      if (torch === 'unknown') {
        timer.eligible = false;
        continue;
      }
      // Only count intervals that began with an eligible source.
      const countedInterval = !sampleAtEnd || timer.eligible;
      timer.eligible = true;
      if (!advance || !countedInterval) continue;
      timer.elapsed += dt;
      if (timer.elapsed + CLOCK_EPSILON < MONSTER_BLOCK_SPAWN_INTERVAL) continue;

      // A late tick tries only once. The callback resets the next full period,
      // so elapsed time from a blocked frame can never create catch-up spawns.
      timer.elapsed = 0;
      if (typeof spawn === 'function' && spawn(source) === true) {
        spawned = true;
      }
    }

    return spawned;
  }
}
