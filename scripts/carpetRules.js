import { isBedBlock } from './bedBlocks.js';
import { LARGE_CASTLE_SPAWNER_ID } from './largeCastleLayout.js';
import { MONSTER_BLOCK_ID } from './monsterBlockItems.js';
import { POLLUTION_BLOCK_ID } from './pollutionRules.js';

export const CARPET_BLOCK_ID = 33;
export const CARPET_HEIGHT = 0.2;
export const CARPET_TOP = -0.5 + CARPET_HEIGHT;
export const CARPET_HEAL_MS = 1000;

const NON_SUPPORTING_BLOCKS = new Set([
  17, CARPET_BLOCK_ID, POLLUTION_BLOCK_ID, MONSTER_BLOCK_ID, LARGE_CASTLE_SPAWNER_ID
]);

export function isCarpetSupport(id, isSolid) {
  return isSolid(id) && !isBedBlock(id) && !NON_SUPPORTING_BLOCKS.has(id);
}

export function isStandingOnCarpet(getBlockId, position, height) {
  const feet = position.y - height;
  const y = Math.round(feet - CARPET_TOP);
  if (Math.abs(feet - y - CARPET_TOP) > 0.022) return false;
  const x = Math.round(position.x);
  const z = Math.round(position.z);
  return getBlockId(x, y, z) === CARPET_BLOCK_ID;
}

export function carpetHealing(previousMs, elapsedMs, standing) {
  if (!standing) return { remainingMs: 0, points: 0 };
  const total = previousMs + Math.max(0, elapsedMs);
  return { remainingMs: total % CARPET_HEAL_MS, points: Math.floor(total / CARPET_HEAL_MS) };
}
