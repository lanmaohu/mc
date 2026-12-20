import { CASTLE_BLOCK, CASTLE_SPAWN } from './castleBuilder.js';
import { FEIYU_LANDMARK_SITES } from './feiyuLandmarkLayout.js';

export const ARENA_LEAF_ID = 34;
export const ARENA_WIDTH = 32;
export const ARENA_DEPTH = 24;
export const ARENA_WALL_HEIGHT = 4;
export const ARENA_BUILD_HEIGHT = 7;
export const ARENA_PRESENCE_TOP = ARENA_BUILD_HEIGHT + 5;

const WORLD_HEIGHT = 32;
const FOUNDATION_DEPTH = 2;
const CLEARANCE_HEIGHT = 15;
const GATE_HEIGHT = 3;
const GATE_CENTER_Z = ARENA_DEPTH / 2;
const WATER_TOP = 4;
const MAX_GROUND_CHANGE = 3;
const GROUND_IDS = new Set([1, 2, 3, 4, 5, 8, 10, 14]);
const NATURAL_COVER_IDS = new Set([0, 6, 7, 9, 11, 12, 13]);
const WALKABLE_AIR = new Set([CASTLE_BLOCK.empty, 9]);
const SEARCH_RINGS = [
  [24, 32], [28, 32], [32, 36], [32, 40], [32, 44], [40, 40]
];
const LANDMARK_CLEARANCE = 14;
// Every large castle candidate is at least 80 blocks out along one axis.
// Its 22-block half width leaves the spawn-side square through 57 untouched.
const LARGE_CASTLE_SAFE_HALF = 57;

export function readArenaSite(raw) {
  const { x, y, z } = raw ?? {};
  if (![x, y, z].every(Number.isSafeInteger) ||
      x >= Number.MAX_SAFE_INTEGER - ARENA_WIDTH - 1 ||
      z >= Number.MAX_SAFE_INTEGER - ARENA_DEPTH - 1 ||
      y - FOUNDATION_DEPTH < 1 || y + ARENA_BUILD_HEIGHT >= WORLD_HEIGHT) return null;
  return { x, y, z };
}

export function getArenaBounds(site) {
  return {
    minX: site.x, maxX: site.x + ARENA_WIDTH + 1,
    minY: site.y - FOUNDATION_DEPTH, maxY: Math.min(WORLD_HEIGHT - 1, site.y + CLEARANCE_HEIGHT),
    minZ: site.z, maxZ: site.z + ARENA_DEPTH + 1
  };
}

// Block edits use voxel centers; a combat actor enters when its center crosses
// the inside face of the perimeter. Camera height includes room above builds.
export function arenaContains(site, x, y, z) {
  return Boolean(site) && x >= site.x + 0.5 && x < site.x + ARENA_WIDTH + 0.5 &&
    z >= site.z + 0.5 && z < site.z + ARENA_DEPTH + 0.5 &&
    y >= site.y + 0.5 && y < site.y + ARENA_PRESENCE_TOP;
}

export function arenaCanEdit(site, x, y, z) {
  return Boolean(site) && Number.isInteger(x) && Number.isInteger(y) && Number.isInteger(z) &&
    x > site.x && x <= site.x + ARENA_WIDTH && z > site.z && z <= site.z + ARENA_DEPTH &&
    y > site.y && y <= site.y + ARENA_BUILD_HEIGHT;
}

function insideFootprint(site, x, z) {
  return x >= site.x && x <= site.x + ARENA_WIDTH + 1 &&
    z >= site.z && z <= site.z + ARENA_DEPTH + 1;
}

function westOrEastEdge(site, x) {
  return x === site.x || x === site.x + ARENA_WIDTH + 1;
}

function gateLane(site, z) {
  return Math.abs(z - site.z - GATE_CENTER_Z) <= 1;
}

export function arenaProtects(site, x, y, z) {
  return Boolean(site) && Number.isInteger(x) && Number.isInteger(y) && Number.isInteger(z) &&
    insideFootprint(site, x, z) && y > 0 && y < WORLD_HEIGHT &&
    !arenaCanEdit(site, x, y, z);
}

export function arenaCanAffect(site, origin, { x, y, z }) {
  return !arenaProtects(site, x, y, z) &&
    arenaCanEdit(site, x, y, z) === arenaCanEdit(site, origin.x, origin.y, origin.z);
}

// Undefined means the arena does not replace the natural cell. Air still belongs to the
// arena, so a round reset can restore a build site without consulting terrain.
export function arenaBlockId(site, x, y, z) {
  if (arenaCanEdit(site, x, y, z)) return CASTLE_BLOCK.empty;
  if (!arenaProtects(site, x, y, z) || y < site.y - FOUNDATION_DEPTH ||
      y > site.y + CLEARANCE_HEIGHT) return undefined;
  if (y <= site.y) return CASTLE_BLOCK.stone;
  if (y > site.y + ARENA_WALL_HEIGHT ||
      (westOrEastEdge(site, x) && gateLane(site, z) && y <= site.y + GATE_HEIGHT)) {
    return CASTLE_BLOCK.empty;
  }
  return ARENA_LEAF_ID;
}

export function buildArenaEdits(rawSite, getBlockId) {
  const site = readArenaSite(rawSite);
  if (!site) return [];
  const { minX, maxX, minY, maxY, minZ, maxZ } = getArenaBounds(site);
  const blocks = [];
  for (let x = minX; x <= maxX; x++) {
    for (let z = minZ; z <= maxZ; z++) {
      for (let y = minY; y <= maxY; y++) {
        const blockId = arenaBlockId(site, x, y, z);
        if (blockId !== getBlockId?.(x, y, z)) blocks.push({ x, y, z, blockId });
      }
    }
  }
  return blocks;
}

function naturalGround(getBlockId, x, z) {
  for (let y = WORLD_HEIGHT - 1; y > WATER_TOP; y--) {
    const id = getBlockId(x, y, z);
    if (GROUND_IDS.has(id)) return y;
    if (!NATURAL_COVER_IDS.has(id)) break;
  }
  return null;
}

function nearLandmark(x, z) {
  return FEIYU_LANDMARK_SITES.some(site =>
    x <= site.x + LANDMARK_CLEARANCE && x + ARENA_WIDTH + 1 >= site.x - LANDMARK_CLEARANCE &&
    z <= site.z + LANDMARK_CLEARANCE && z + ARENA_DEPTH + 1 >= site.z - LANDMARK_CLEARANCE);
}

function floorHeight(x, z, getBlockId, isOccupied) {
  let lower = WATER_TOP + 1;
  let upper = WORLD_HEIGHT - CLEARANCE_HEIGHT - 1;
  const approachHeights = [];
  // Check approaches before scanning the footprint. Each gate must have
  // three clear, dry lanes, all within the player's existing one-block step.
  for (const gateX of [x - 1, x + ARENA_WIDTH + 2]) {
    for (let dz = -1; dz <= 1; dz++) {
      const laneZ = z + GATE_CENTER_Z + dz;
      const ground = naturalGround(getBlockId, gateX, laneZ);
      if (ground === null || ground + GATE_HEIGHT >= WORLD_HEIGHT) return null;
      for (let y = ground; y <= ground + GATE_HEIGHT; y++) {
        if (isOccupied(gateX, y, laneZ) ||
            (y > ground && !WALKABLE_AIR.has(getBlockId(gateX, y, laneZ)))) return null;
      }
      approachHeights.push(ground);
      lower = Math.max(lower, ground - 1);
      upper = Math.min(upper, ground + 1);
    }
  }
  if (lower > upper) return null;
  for (let bx = x; bx <= x + ARENA_WIDTH + 1; bx++) {
    for (let bz = z; bz <= z + ARENA_DEPTH + 1; bz++) {
      const ground = naturalGround(getBlockId, bx, bz);
      if (ground === null) return null;
      lower = Math.max(lower, ground - MAX_GROUND_CHANGE);
      upper = Math.min(upper, ground + MAX_GROUND_CHANGE);
      if (lower > upper) return null;
    }
  }
  const average = Math.round(approachHeights.reduce((sum, height) => sum + height, 0) / approachHeights.length);
  return Math.max(lower, Math.min(upper, average));
}

export function createArenaSite({ getBlockId, isEdited = () => false, isReserved = () => false } = {}) {
  if (typeof getBlockId !== 'function') return null;
  const isOccupied = (x, y, z) => isEdited(x, y, z) || isReserved(x, y, z);
  for (const [a, b] of SEARCH_RINGS) {
    const positions = [[a, b], [b, a], [-b, a], [-a, b], [-a, -b], [-b, -a], [b, -a], [a, -b]];
    for (const [dx, dz] of positions) {
      const x = CASTLE_SPAWN.x + dx - ARENA_WIDTH / 2;
      const z = CASTLE_SPAWN.z + dz - ARENA_DEPTH / 2;
      if (nearLandmark(x, z) || Math.abs(dx) + ARENA_WIDTH / 2 + 1 > LARGE_CASTLE_SAFE_HALF ||
          Math.abs(dz) + ARENA_DEPTH / 2 + 1 > LARGE_CASTLE_SAFE_HALF) continue;
      const y = floorHeight(x, z, getBlockId, isOccupied);
      if (y === null) continue;
      const site = { x, y, z };
      const { minX, maxX, minZ, maxZ } = getArenaBounds(site);
      let occupied = false;
      for (let bx = minX; bx <= maxX && !occupied; bx++) {
        for (let bz = minZ; bz <= maxZ && !occupied; bz++) {
          for (let by = 1; by < WORLD_HEIGHT; by++) {
            if (!isOccupied(bx, by, bz)) continue;
            occupied = true;
            break;
          }
        }
      }
      if (!occupied) return site;
    }
  }
  return null;
}
