import { CASTLE_HALF, CASTLE_MAX_DISTANCE, CASTLE_MIN_DISTANCE, CASTLE_SPAWN } from './castleBuilder.js';
import { FEIYU_LANDMARK_SITES } from './feiyuLandmarkLayout.js';

const SURFACE_IDS = new Set([1, 2, 3, 8, 10, 14]);
const CLOUD_ID = 9;
const CHUNK_EDGE_MARGIN = 3;

function isProtectedSurface(x, z) {
  const distance = Math.hypot(x - CASTLE_SPAWN.x, z - CASTLE_SPAWN.z);
  const castleMargin = Math.SQRT2 * CASTLE_HALF + 2;
  return distance <= 12 ||
    (distance >= CASTLE_MIN_DISTANCE - castleMargin && distance <= CASTLE_MAX_DISTANCE + castleMargin) ||
    FEIYU_LANDMARK_SITES.some(site => Math.abs(x - site.x) <= 16 && Math.abs(z - site.z) <= 16);
}

function findDrySurface(x, z, height, waterY, readBlock) {
  for (let y = height - 1; y > waterY; y--) {
    const id = readBlock(x, y, z);
    if (id === 0 || id === CLOUD_ID) continue;
    // Leave two cells above the new block for a standing mob.
    return y <= height - 4 && SURFACE_IDS.has(id) ? y + 1 : null;
  }
  return null;
}

export function findNaturalMonsterBlock({ seed, originX, originZ, width, height, waterY, readBlock }) {
  const span = width - 2 * CHUNK_EDGE_MARGIN;
  if (span <= 0) return null;
  const area = span * span;
  const hash = Math.imul(originX + (seed | 0), 73856093) ^ Math.imul(originZ - (seed | 0), 19349663);
  const first = (hash >>> 0) % area;

  for (let offset = 0; offset < area; offset++) {
    const index = (first + offset) % area;
    const x = index % span + CHUNK_EDGE_MARGIN;
    const z = Math.floor(index / span) + CHUNK_EDGE_MARGIN;
    if (isProtectedSurface(originX + x, originZ + z)) continue;
    const y = findDrySurface(x, z, height, waterY, readBlock);
    if (y !== null) return { x, y, z };
  }
  return null;
}
