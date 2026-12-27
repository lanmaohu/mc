import { BEDROCK_Y } from './worldBounds.js';
import { PEACH_CANOPY } from './wildland.js';
import { CASTLE_BLOCK, CASTLE_SPAWN } from './castleBuilder.js';
import { FEIYU_LANDMARK_SITES } from './feiyuLandmarkLayout.js';
import { bedParts } from './bedState.js';

export const ARENA_LEAF_ID = 34;
export const ARENA_WIDTH = 32;
export const ARENA_DEPTH = 24;
export const ARENA_LAYOUT_VERSION = 2;
export const ARENA_WALL_HEIGHT = 12;
export const ARENA_ROOF_HEIGHT = ARENA_WALL_HEIGHT + 1;
export const ARENA_HEDGE_HEIGHT = 6;
export const ARENA_INTERACTION_REACH = 4.5;
export const ARENA_BUILD_HEIGHT = 7;
export const ARENA_PRESENCE_TOP = ARENA_ROOF_HEIGHT - 0.5;

const WORLD_HEIGHT = 32;
const FOUNDATION_DEPTH = 2;
const CLEARANCE_HEIGHT = 15;
const GATE_HEIGHT = 3;
const GATE_CENTER_Z = ARENA_DEPTH / 2;
const WATER_TOP = 4;
const MAX_GROUND_CHANGE = 3;
const GROUND_IDS = new Set([1, 2, 3, 4, 5, 8, 10, 14]);
const NATURAL_COVER_IDS = new Set([0, 6, 7, 9, 11, 12, 13, ...PEACH_CANOPY]);
const WALKABLE_AIR = new Set([CASTLE_BLOCK.empty, 9]);
const SEARCH_RINGS = [
  [24, 32], [28, 32], [32, 36], [32, 40], [32, 44], [40, 40]
];
const LANDMARK_CLEARANCE = 14;
// Every large castle candidate is at least 80 blocks out along one axis.
// Its 22-block half width leaves the spawn-side square through 57 untouched.
const LARGE_CASTLE_SAFE_HALF = 57;

// Coordinates are relative to the floor. The north and south routes are
// rows 8–10 and 15–17, with clear turning space beside both gates.
const COVER_LAYOUT = [
  ['wall', 5, 3, 3, 3, 2], ['wall', 26, 3, 3, 3, 3],
  ['wall', 5, 20, 3, 3, 3], ['wall', 26, 20, 3, 3, 2],
  ['hut', 11, 3, 4, 4, 4], ['hut', 19, 3, 4, 4, 3],
  ['hut', 11, 19, 4, 4, 3], ['hut', 19, 19, 4, 4, 4],
  ['deck', 9, 11, 5, 4, 5], ['deck', 19, 11, 6, 4, 6]
];
const blockKey = (x, y, z) => x + ',' + y + ',' + z;
const coverBlocks = new Map();
for (const [type, x, z, width, depth, height] of COVER_LAYOUT) {
  for (let dx = 0; dx < width; dx++) {
    for (let dz = 0; dz < depth; dz++) {
      const top = type === 'deck' ? (x < ARENA_WIDTH / 2 ? dx + 1 : width - dx) : height;
      for (let y = 1; y <= top; y++) {
        if (type === 'hut' && y < top) {
          const endWall = dx === 0 || dx === width - 1;
          if (endWall ? (dz === 1 && y <= 2) : (dz > 0 && dz < depth - 1)) continue;
        }
        const cell = { x: x + dx, y, z: z + dz, blockId: type === 'hut' ? 6 : CASTLE_BLOCK.stone };
        coverBlocks.set(blockKey(cell.x, cell.y, cell.z), cell);
      }
    }
  }
}

export function arenaCoverId(site, x, y, z) {
  if (!site || y <= site.y || y > site.y + 6) return undefined;
  return coverBlocks.get(blockKey(x - site.x, y - site.y, z - site.z))?.blockId;
}

export function arenaCoverEdits(site, getBlockId) {
  const edits = [];
  for (const relative of coverBlocks.values()) {
    const cell = { x: site.x + relative.x, y: site.y + relative.y, z: site.z + relative.z };
    if (getBlockId?.(cell.x, cell.y, cell.z) !== relative.blockId) edits.push({ ...cell, blockId: relative.blockId });
  }
  return edits;
}

export function arenaSignAnchor(site) {
  return site ? { x: site.x + 1, y: site.y + 2, z: site.z + 14 } : null;
}

export function arenaInReach(position, target, distance = ARENA_INTERACTION_REACH) {
  return Boolean(position && target) && Math.hypot(position.x - target.x, position.y - target.y, position.z - target.z) <= distance;
}

function isSignClearance(site, x, y, z) {
  return x === site.x + 1 && z === site.z + 14 && (y === site.y + 1 || y === site.y + 2);
}

function isHedge(site, x, y, z) {
  const dx = x - site.x;
  return y > site.y && y <= site.y + ARENA_HEDGE_HEIGHT &&
    (z === site.z + 1 || z === site.z + ARENA_DEPTH) && ((dx >= 8 && dx <= 11) || (dx >= 22 && dx <= 25));
}

function isArenaLight(site, x, y, z) {
  if (z !== site.z + 6 && z !== site.z + 18) return false;
  return (y === site.y + 5 && (x === site.x + 1 || x === site.x + ARENA_WIDTH)) ||
    (y === site.y + 12 && (x === site.x + 8 || x === site.x + 16 || x === site.x + 24));
}

export function readArenaSite(raw) {
  const { x, y, z } = raw ?? {};
  if (![x, y, z].every(Number.isSafeInteger) ||
      x >= Number.MAX_SAFE_INTEGER - ARENA_WIDTH - 1 ||
      z >= Number.MAX_SAFE_INTEGER - ARENA_DEPTH - 1 ||
      y - FOUNDATION_DEPTH < 1 || y + ARENA_ROOF_HEIGHT >= WORLD_HEIGHT) return null;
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
    y > site.y && y <= site.y + ARENA_BUILD_HEIGHT &&
    arenaCoverId(site, x, y, z) === undefined && !isHedge(site, x, y, z) &&
    !isSignClearance(site, x, y, z) && !isArenaLight(site, x, y, z);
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
    insideFootprint(site, x, z) && y > BEDROCK_Y && y < WORLD_HEIGHT &&
    !arenaCanEdit(site, x, y, z);
}

export function arenaCanAffect(site, origin, { x, y, z }) {
  return !arenaProtects(site, x, y, z) &&
    arenaCanEdit(site, x, y, z) === arenaCanEdit(site, origin.x, origin.y, origin.z);
}

// Undefined means the arena does not replace the natural cell. Air still belongs to the
// arena, so a round reset can restore a build site without consulting terrain.
export function arenaBlockId(site, x, y, z) {
  if (!site || !insideFootprint(site, x, z) || y < site.y - FOUNDATION_DEPTH ||
      y > Math.min(site.y + CLEARANCE_HEIGHT, WORLD_HEIGHT - 1)) return undefined;
  if (y <= site.y || y === site.y + ARENA_ROOF_HEIGHT) return CASTLE_BLOCK.stone;
  const cover = arenaCoverId(site, x, y, z);
  if (cover !== undefined) return cover;
  if (isArenaLight(site, x, y, z)) return CASTLE_BLOCK.torch;
  if (isHedge(site, x, y, z)) return ARENA_LEAF_ID;
  const westOrEast = westOrEastEdge(site, x);
  const boundary = westOrEast || z === site.z || z === site.z + ARENA_DEPTH + 1;
  if (boundary && y <= site.y + ARENA_WALL_HEIGHT &&
      !(westOrEast && gateLane(site, z) && y <= site.y + GATE_HEIGHT)) return ARENA_LEAF_ID;
  return CASTLE_BLOCK.empty;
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

export function buildArenaUpgradeEdits(site, getBlockId) {
  return buildArenaEdits(site, getBlockId).filter(({ x, y, z, blockId }) =>
    isSignClearance(site, x, y, z) || (blockId !== CASTLE_BLOCK.empty && y > site.y &&
      (y > site.y + 4 || arenaCoverId(site, x, y, z) !== undefined || isHedge(site, x, y, z))));
}

export function prepareArenaUpgrade(site, getBlockId, beds, tnt, pollution) {
  const edits = buildArenaUpgradeEdits(site, getBlockId);
  const keys = new Set(edits.map(({ x, y, z }) => blockKey(x, y, z)));
  const replaced = cell => keys.has(blockKey(cell.x, cell.y, cell.z));
  if (beds) {
    const keptBeds = beds.beds.filter(bed => {
      const parts = bedParts(bed);
      if (!parts.some(replaced)) return true;
      for (const cell of parts) {
        if (replaced(cell) || !arenaCanEdit(site, cell.x, cell.y, cell.z)) continue;
        edits.push({ x: cell.x, y: cell.y, z: cell.z, blockId: 0 });
        keys.add(blockKey(cell.x, cell.y, cell.z));
      }
      return false;
    });
    const ids = new Set(keptBeds.map(bed => bed.id));
    beds = { ...beds, beds: keptBeds, claims: beds.claims.filter(claim => ids.has(claim.bed)) };
  }
  if (tnt) {
    tnt = { ...tnt, fuses: tnt.fuses.filter(fuse => !replaced(fuse)),
      effects: tnt.effects.filter(effect => !replaced(effect.fuse)) };
  }
  if (pollution) {
    const transactions = pollution.transactions?.filter(entry => entry.delta > 0 || !replaced(entry.position));
    pollution = { ...pollution, jobs: pollution.jobs.filter(job => !replaced(job.position)),
      ...(transactions ? { transactions } : {}) };
  }
  return { edits, beds, tnt, pollution };
}

const PLAYER_HEIGHT = 1.75;
const PLAYER_RADIUS = 0.5;

export function arenaPlayerOverlaps(position, cell) {
  const dx = Math.max(0, Math.abs(position.x - cell.x) - 0.5);
  const dz = Math.max(0, Math.abs(position.z - cell.z) - 0.5);
  return Math.hypot(dx, dz) < PLAYER_RADIUS && position.y > cell.y - 0.5 &&
    position.y - PLAYER_HEIGHT < cell.y + 0.5;
}

export function findArenaSafePosition(site, position, getBlockId, occupied = []) {
  let nearest = null;
  let nearestDistance = Infinity;
  // The two corridors provide reliable standing space after a round reset.
  // During a migration, retain open columns around any surviving player builds.
  for (let x = site.x + 1; x <= site.x + ARENA_WIDTH; x++) {
    for (let z = site.z + 1; z <= site.z + ARENA_DEPTH; z++) {
      const distance = Math.hypot(position.x - x, position.z - z);
      if (distance >= nearestDistance) continue;
      for (let floor = site.y; floor < site.y + ARENA_ROOF_HEIGHT - 2; floor++) {
        if (!getBlockId(x, floor, z) || getBlockId(x, floor + 1, z) || getBlockId(x, floor + 2, z)) continue;
        const candidate = { x, y: floor + PLAYER_HEIGHT + 0.51, z };
        if (occupied.some(other => Math.abs(other.y - candidate.y) < PLAYER_HEIGHT &&
            Math.hypot(other.x - x, other.z - z) < PLAYER_RADIUS * 2)) continue;
        nearest = candidate;
        nearestDistance = distance;
        break;
      }
    }
  }
  return nearest;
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
