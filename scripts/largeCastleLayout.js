import { CASTLE_BLOCK, CASTLE_SPAWN } from './castleBuilder.js';
import { PEACH_CANOPY } from './wildland.js';
import { FEIYU_LANDMARK_SITES } from './feiyuLandmarkLayout.js';
import { MONSTER_BLOCK_ID } from './monsterBlockItems.js';

export const LARGE_CASTLE_SPAWNER_ID = 23;
export const LARGE_CASTLE_KING_TYPE = 'largeCastleKing';
export const LARGE_CASTLE_KING_ID = 'large_castle_king';

const THRONE_HALF = 4;
const THRONE_ROOF = 6;

const HALF = 22;
const FOUNDATION_DEPTH = 7;
const TOWER_TOP = 11;
const CLEARANCE_TOP = 13;
const WORLD_HEIGHT = 32;
const GROUND_IDS = new Set([1, 2, 3, 4, 5, 8, 10, 14]);
const NATURAL_COVER_IDS = new Set([0, 6, 7, 9, 11, 12, 13, ...PEACH_CANOPY, MONSTER_BLOCK_ID]);
const PASSABLE_IDS = new Set([0, 9, 15, 16, 18]);
const TOWERS = [
  { x: -18, z: 18, direction: { x: 1, z: 0 } },
  { x: -18, z: -18, direction: { x: 1, z: 0 } },
  { x: 18, z: -18, direction: { x: -1, z: 0 } },
  { x: 18, z: 18, direction: { x: -1, z: 0 } }
];
const HALL = { x: 0, z: -10, direction: { x: 0, z: 1 } };

// The footprint at these offsets clears both the old castle's complete search ring
// and the fixed Feiyu landmarks. Seeded rotation picks between nearby sites first.
const OFFSETS = [
  [[80, 56], [56, 80], [-56, 80], [-80, 56], [-80, -56], [-56, -80], [56, -80], [80, -56]],
  [[112, 64], [64, 112], [-64, 112], [-112, 64], [-112, -64], [-64, -112], [64, -112], [112, -64]],
  [[136, 0], [136, 96], [96, 136], [0, 136], [-96, 136], [-136, 96],
    [-136, 0], [-136, -96], [-96, -136], [0, -136], [96, -136], [136, -96]]
];

function overlapsPoint(bounds, point, radius) {
  return point.x + radius >= bounds.minX && point.x - radius <= bounds.maxX &&
    point.z + radius >= bounds.minZ && point.z - radius <= bounds.maxZ;
}

export function getLargeCastleBounds({ x, z, baseY }) {
  return {
    minX: x - HALF, maxX: x + HALF,
    minY: baseY - FOUNDATION_DEPTH, maxY: Math.min(WORLD_HEIGHT - 1, baseY + CLEARANCE_TOP),
    minZ: z - HALF, maxZ: z + HALF
  };
}

export function isLargeCastleSite(site) {
  if (!site || ![site.x, site.z, site.baseY].every(Number.isSafeInteger)) return false;
  const bounds = getLargeCastleBounds(site);
  return bounds.minY >= 1 && site.baseY + TOWER_TOP < WORLD_HEIGHT &&
    OFFSETS.some(ring => ring.some(([dx, dz]) => site.x === CASTLE_SPAWN.x + dx && site.z === CASTLE_SPAWN.z + dz));
}

export function isInsideLargeCastle(site, position) {
  if (!site || !position) return false;
  const bounds = getLargeCastleBounds(site);
  return position.x >= bounds.minX - 0.5 && position.x <= bounds.maxX + 0.5 &&
    position.z >= bounds.minZ - 0.5 && position.z <= bounds.maxZ + 0.5 &&
    position.y >= site.baseY + 0.5 && position.y <= site.baseY + TOWER_TOP + 1.5;
}

function naturalGround(getBlockId, x, z) {
  for (let y = WORLD_HEIGHT - 1; y >= 1; y--) {
    const id = getBlockId(x, y, z);
    if (GROUND_IDS.has(id)) return y;
    if (!NATURAL_COVER_IDS.has(id)) return null;
  }
  return null;
}

function getFloorLimits({ x, z }, getBlockId, waterY) {
  let lower = Math.max(FOUNDATION_DEPTH + 1, waterY + 1);
  let upper = WORLD_HEIGHT - TOWER_TOP - 1;
  const apronZ = z + HALF + 1;
  const gateGround = [-1, 0, 1].map(dx => naturalGround(getBlockId, x + dx, apronZ));
  // Keep the whole approach within stepping height of the gate.
  for (const ground of gateGround) {
    if (ground === null || ground <= waterY) return null;
    lower = Math.max(lower, ground - 1);
    upper = Math.min(upper, ground + 1);
  }

  for (let dx = -HALF; dx <= HALF; dx++) {
    for (let dz = -HALF; dz <= HALF; dz++) {
      const ground = naturalGround(getBlockId, x + dx, z + dz);
      if (ground === null || ground <= waterY) return null;
      // The terrace can cut three blocks into a hill and the skirt reaches the low side.
      lower = Math.max(lower, ground - 3);
      upper = Math.min(upper, ground + FOUNDATION_DEPTH + 1);
      if (lower > upper) return null;
    }
  }

  const preferred = Math.max(lower, Math.min(upper, gateGround[1]));
  const isApproachOpen = (floor) => gateGround.some((ground, lane) => {
    for (let y = ground + 1; y <= Math.max(floor, ground) + 2; y++) {
      if (!PASSABLE_IDS.has(getBlockId(x + lane - 1, y, apronZ))) return false;
    }
    return true;
  });
  return { lower, upper, preferred, isApproachOpen };
}

export function isLargeCastleTerrainSuitable(site, getTerrainBlockId, waterY = 4) {
  if (!isLargeCastleSite(site)) return false;
  const limits = getFloorLimits(site, getTerrainBlockId, waterY);
  return Boolean(limits && site.baseY >= limits.lower && site.baseY <= limits.upper &&
    limits.isApproachOpen(site.baseY));
}

export function findLargeCastleSite({
  seed = 0, getTerrainBlockId, hasEditsInBounds = () => false, protectedSites = [], waterY = 4
}) {
  for (const ring of OFFSETS) {
    const first = (seed >>> 0) % ring.length;
    for (let step = 0; step < ring.length; step++) {
      const [dx, dz] = ring[(first + step) % ring.length];
      const x = CASTLE_SPAWN.x + dx;
      const z = CASTLE_SPAWN.z + dz;
      const limits = getFloorLimits({ x, z }, getTerrainBlockId, waterY);
      if (!limits?.isApproachOpen(limits.preferred)) continue;
      const site = { x, z, baseY: limits.preferred };
      const bounds = getLargeCastleBounds(site);
      if (FEIYU_LANDMARK_SITES.some(point => overlapsPoint(bounds, point, 14)) ||
          protectedSites.some(point => overlapsPoint(bounds, point, point.radius ?? 4)) ||
          hasEditsInBounds({ ...bounds, maxZ: bounds.maxZ + 1 })) continue;
      return site;
    }
  }
  return null;
}

export function buildLargeCastleThroneRoom(site) {
  const { x, z, baseY } = site;
  const blocks = [];
  for (let dx = -THRONE_HALF; dx <= THRONE_HALF; dx++) {
    for (let dz = -THRONE_HALF; dz <= THRONE_HALF; dz++) {
      const edge = Math.abs(dx) === THRONE_HALF || Math.abs(dz) === THRONE_HALF;
      const door = Math.abs(dz) === THRONE_HALF && Math.abs(dx) <= 1;
      const put = (dy) => blocks.push({ x: x + dx, y: baseY + dy, z: z + dz, id: CASTLE_BLOCK.stone });
      if (edge) {
        for (let y = door ? 4 : 1; y < THRONE_ROOF; y++) put(y);
      }
      put(THRONE_ROOF);
    }
  }
  return blocks;
}

export function isInsideThroneRoom(site, position) {
  return Math.abs(position.x - site.x) < THRONE_HALF &&
    Math.abs(position.z - site.z) < THRONE_HALF &&
    position.y >= site.baseY + 0.5 && position.y < site.baseY + THRONE_ROOF - 0.5;
}

export function getLargeCastleKingPost(site) {
  return { x: site.x, y: site.baseY + 0.5, z: site.z };
}

export function buildLargeCastleLayout(site) {
  const { x: cx, z: cz, baseY } = site;
  const blocks = new Map();
  const { empty, stone } = CASTLE_BLOCK;
  const bounds = getLargeCastleBounds(site);
  const clearance = bounds.maxY - baseY;
  const put = (x, y, z, id = stone) => blocks.set(`${x},${y},${z}`, {
    x: cx + x, y: baseY + y, z: cz + z, id
  });

  for (let x = -HALF; x <= HALF; x++) {
    for (let z = -HALF; z <= HALF; z++) {
      put(x, 0, z);
      // Clear the canopy above cut and filled ground as well as the walkable space.
      for (let y = 1; y <= clearance; y++) put(x, y, z, empty);
      if (Math.abs(x) !== HALF && Math.abs(z) !== HALF) continue;

      for (let y = -FOUNDATION_DEPTH; y < 0; y++) put(x, y, z);
      const gate = Math.abs(x) <= 1 && z === HALF;
      for (let y = gate ? 4 : 1; y <= 5; y++) put(x, y, z);
      if ((x + z) % 2 === 0) put(x, 6, z);
    }
  }

  function addRoom({ x, z, direction }, halfX, halfZ, roofY, battlements) {
    for (let dx = -halfX; dx <= halfX; dx++) {
      for (let dz = -halfZ; dz <= halfZ; dz++) {
        const edge = Math.abs(dx) === halfX || Math.abs(dz) === halfZ;
        for (let y = 1; y < roofY; y++) put(x + dx, y, z + dz, edge ? stone : empty);
        put(x + dx, roofY, z + dz);
        if (battlements && edge && (dx + dz) % 2 === 0) put(x + dx, roofY + 1, z + dz);
      }
    }
    const doorX = x + direction.x * halfX;
    const doorZ = z + direction.z * halfZ;
    const exit = [];
    for (let lane = -1; lane <= 1; lane++) {
      const laneX = doorX + direction.z * lane;
      const laneZ = doorZ + direction.x * lane;
      for (let y = 1; y <= 3; y++) put(laneX, y, laneZ, empty);
      exit.push({ x: cx + laneX, y: baseY + 1, z: cz + laneZ });
    }
    if (battlements) {
      const slitX = x - direction.x * halfX;
      put(slitX, 6, z, empty);
      put(slitX, 7, z, empty);
    }
    put(x, 1, z, LARGE_CASTLE_SPAWNER_ID);
    // The near-door pair gives the group a clear path out of the room.
    const positions = [-1, 1].flatMap(lane =>
      [2, -2].map(depth => ({
        x: cx + x + direction.x * depth + direction.z * lane,
        y: baseY + 0.5,
        z: cz + z + direction.z * depth + direction.x * lane
      }))
    );
    return { x: cx + x, y: baseY + 1, z: cz + z, positions, exit, direction };
  }

  const towers = TOWERS.map(tower => addRoom(tower, 4, 4, 10, true));
  const hall = addRoom(HALL, 6, 5, 6, false);
  for (const block of buildLargeCastleThroneRoom(site)) {
    put(block.x - cx, block.y - baseY, block.z - cz, block.id);
  }
  const spawners = [towers[0], towers[1], hall, towers[2], towers[3]];
  return { blocks: [...blocks.values()], spawners, bounds };
}

export function isLargeCastleExitOpen(spawner, getBlockId) {
  const direction = spawner.direction;
  return spawner.exit.some(lane => {
    for (let depth = -1; depth <= 1; depth++) {
      const x = lane.x + direction.x * depth;
      const z = lane.z + direction.z * depth;
      const floor = getBlockId(x, lane.y - 1, z);
      if (floor == null || PASSABLE_IDS.has(floor) ||
          !PASSABLE_IDS.has(getBlockId(x, lane.y, z)) ||
          !PASSABLE_IDS.has(getBlockId(x, lane.y + 1, z))) return false;
    }
    return true;
  });
}
