import { blocks, isSolidBlockId } from '../blocks.js';
import { getSpawnBodyBounds, isSpawnFloorBlock } from '../spawnTerrain.js';

const ROUND_READ_BUDGET = 8192;
const MAX_CANDIDATE_COLUMNS = 64;
const MAX_SAMPLE_ATTEMPTS = MAX_CANDIDATE_COLUMNS * 8;
const MAX_CONNECTED_CELLS = 512;
export const INDOOR_SPAWN_MIN_DISTANCE = 6;
export const INDOOR_SPAWN_MAX_DISTANCE = 22;
export const INDOOR_SPAWN_MAX_HEIGHT_DIFF = 8;
const QUERY_UNAVAILABLE = Symbol('query-unavailable');
const PENDING = Object.freeze({ status: 'pending' });
const OPEN_SKY = Symbol('open-sky');

const NEIGHBORS = Object.freeze([
  [1, 0, 0],
  [-1, 0, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
  [0, 1, 0] // Last in, first out: find open sky quickly for outdoor night spawns.
]);

function cellKey(x, y, z) {
  return `${x},${y},${z}`;
}

function isInsideWorld(y, worldHeight) {
  return y >= 0 && y < worldHeight;
}

// Both the multi-frame indoor search and night waves use the same room boundaries.
// Queue the starting cell too: a torch can be at the candidate's feet.
function createRoomScan(start, worldHeight) {
  const stack = [start];
  const visited = new Set([cellKey(start.x, start.y, start.z)]);
  const connected = new Set();
  let hasTorch = false;

  return function scan(readTerrain) {
    while (stack.length) {
      const { x, y, z } = stack[stack.length - 1];
      const id = readTerrain(x, y, z);
      if (id === QUERY_UNAVAILABLE) return PENDING;
      if (id == null) return null;
      stack.pop();
      if (isSolidBlockId(id)) continue;
      if (id === blocks.torch.id) hasTorch = true;
      connected.add(cellKey(x, y, z));
      if (connected.size > MAX_CONNECTED_CELLS) return null;

      for (const [dx, dy, dz] of NEIGHBORS) {
        const ny = y + dy;
        if (ny >= worldHeight) return OPEN_SKY;
        if (ny < 0) return null;
        const key = cellKey(x + dx, ny, z + dz);
        if (visited.has(key)) continue;
        visited.add(key);
        stack.push({ x: x + dx, y: ny, z: z + dz });
      }
    }
    return { connected, hasTorch };
  };
}

// A night wave can land outdoors or in a verified unlit room. If the search
// reaches its size limit, try a different landing instead of assuming no torch.
export function canSpawnInNightTerrain(world, position) {
  const start = { x: Math.round(position.x), y: Math.floor(position.y) + 1, z: Math.round(position.z) };
  if (start.y >= world.chunkSize.height) return true;
  const scan = createRoomScan(start, world.chunkSize.height);
  const room = scan((x, y, z) => world.getTerrainBlockId(x, y, z));
  return room === OPEN_SKY || room?.hasTorch === false;
}

/**
 * Creates one lazily advanced indoor spawn search. Terrain and dynamic callbacks
 * are only read from advance(), so a frame can stop at an exact query budget and
 * resume the current candidate later.
 */
export function createIndoorSpawnSearch({
  world,
  center,
  radius,
  height,
  isCandidate,
  hasLivingMob,
  random = Math.random
}) {
  if (!world || typeof world.getTerrainBlockId !== 'function' || !world.chunkSize) {
    throw new TypeError('world must expose chunkSize.height and getTerrainBlockId');
  }
  if (
    !center ||
    ![center.x, center.y, center.z].every(Number.isFinite) ||
    !Number.isFinite(radius) ||
    radius <= 0 ||
    !Number.isFinite(height) ||
    height <= 0
  ) {
    throw new TypeError('center, radius and height must describe a valid spawn volume');
  }
  if (typeof isCandidate !== 'function' || typeof hasLivingMob !== 'function') {
    throw new TypeError('isCandidate and hasLivingMob must be synchronous functions');
  }
  if (typeof random !== 'function') throw new TypeError('random must be a function');

  const worldHeight = Number(world.chunkSize.height);
  if (!Number.isSafeInteger(worldHeight) || worldHeight <= 0) {
    throw new TypeError('world.chunkSize.height must be a positive integer');
  }

  let candidates = null;
  let nextColumnIndex = 0;
  let nextFloorIndex = 0;
  let current = null;
  let result = null;
  let roundReadsRemaining = ROUND_READ_BUDGET;
  const terrainCache = new Map();

  function randomUnit() {
    const value = Number(random());
    if (!Number.isFinite(value)) return 0;
    return Math.max(0, Math.min(1 - Number.EPSILON, value));
  }

  function randomInteger(min, max) {
    return min + Math.floor(randomUnit() * (max - min + 1));
  }

  function sampleCandidates() {
    const sampled = [];
    const columns = new Set();
    const anchorX = Math.round(center.x);
    const anchorZ = Math.round(center.z);
    const anchorFloor = Math.floor(center.y - 0.5);
    const minFeetOffset = Math.ceil(center.y - INDOOR_SPAWN_MAX_HEIGHT_DIFF - (anchorFloor + 0.5));
    const maxFeetOffset = Math.floor(center.y + INDOOR_SPAWN_MAX_HEIGHT_DIFF - (anchorFloor + 0.5));

    for (let attempt = 0; attempt < MAX_SAMPLE_ATTEMPTS && sampled.length < MAX_CANDIDATE_COLUMNS; attempt++) {
      const x = anchorX + randomInteger(-INDOOR_SPAWN_MAX_DISTANCE, INDOOR_SPAWN_MAX_DISTANCE);
      const z = anchorZ + randomInteger(-INDOOR_SPAWN_MAX_DISTANCE, INDOOR_SPAWN_MAX_DISTANCE);
      const feetOffset = randomInteger(minFeetOffset, maxFeetOffset);
      const dx = x - center.x;
      const dz = z - center.z;
      const distanceSq = dx * dx + dz * dz;
      if (
        distanceSq < INDOOR_SPAWN_MIN_DISTANCE ** 2 ||
        distanceSq > INDOOR_SPAWN_MAX_DISTANCE ** 2
      ) continue;

      const column = cellKey(x, 0, z);
      if (columns.has(column)) continue;
      columns.add(column);

      sampled.push({
        x, z, firstFloor: anchorFloor + feetOffset,
        minFloor: anchorFloor + minFeetOffset, floorCount: maxFeetOffset - minFeetOffset + 1
      });
    }
    return sampled;
  }

  function finish(nextResult) {
    result = Object.freeze(nextResult);
    current = null;
    return result;
  }

  function invalidateCurrent() {
    current = null;
  }

  function startNextCandidate() {
    if (nextColumnIndex >= candidates.length) {
      finish({ status: 'none' });
      return false;
    }

    const { x, z, firstFloor, minFloor, floorCount } = candidates[nextColumnIndex];
    // Check the randomized floor first, then the rest of the column inside the same height range.
    const floorY = minFloor + (firstFloor - minFloor + nextFloorIndex) % floorCount;
    if (++nextFloorIndex === floorCount) {
      nextColumnIndex++;
      nextFloorIndex = 0;
    }
    current = {
      candidate: { position: { x, y: floorY + 0.5, z }, floorY },
      phase: 'dynamic-check',
      bodyIndex: 0,
      bodyCells: null,
      roofY: null,
      scanRoom: null
    };
    return true;
  }

  return {
    advance(maxReads = ROUND_READ_BUDGET) {
      if (result) return result;

      const requestedReads = Number(maxReads);
      if (!Number.isFinite(requestedReads) || requestedReads <= 0 || roundReadsRemaining <= 0) {
        if (roundReadsRemaining <= 0) finish({ status: 'none' });
        return result ?? PENDING;
      }

      let frameReadsRemaining = Math.max(0, Math.floor(Math.min(requestedReads, ROUND_READ_BUDGET)));
      if (frameReadsRemaining <= 0) return PENDING;
      candidates ??= sampleCandidates();

      const readTerrain = (x, y, z) => {
        if (frameReadsRemaining <= 0) return QUERY_UNAVAILABLE;
        if (roundReadsRemaining <= 0) {
          finish({ status: 'none' });
          return QUERY_UNAVAILABLE;
        }

        frameReadsRemaining--;
        roundReadsRemaining--;
        const key = cellKey(x, y, z);
        if (terrainCache.has(key)) return terrainCache.get(key);

        const id = world.getTerrainBlockId(x, y, z);
        const terrainId = Number.isSafeInteger(id) ? id : null;
        terrainCache.set(key, terrainId);
        return terrainId;
      };

      while (!result) {
        if (!current && !startNextCandidate()) break;
        if (result) break;

        if (current.phase === 'dynamic-check') {
          if (!isCandidate({ ...current.candidate.position })) {
            invalidateCurrent();
            continue;
          }
          current.phase = 'floor';
        }

        if (current.phase === 'floor') {
          const { position, floorY } = current.candidate;
          if (!isInsideWorld(floorY, worldHeight)) {
            invalidateCurrent();
            continue;
          }
          const floorId = readTerrain(position.x, floorY, position.z);
          if (floorId === QUERY_UNAVAILABLE) break;
          if (!isSpawnFloorBlock(floorId)) {
            invalidateCurrent();
            continue;
          }
          current.phase = 'prepare-body';
        }

        if (current.phase === 'prepare-body') {
          const { position } = current.candidate;
          const { minX, maxX, minY, maxY, minZ, maxZ } =
            getSpawnBodyBounds(position.x, position.y, position.z, radius, height);

          if (
            ![minX, maxX, minZ, maxZ, minY, maxY].every(Number.isSafeInteger) ||
            minY < 0 ||
            maxY >= worldHeight ||
            minX > maxX ||
            minZ > maxZ
          ) {
            invalidateCurrent();
            continue;
          }

          const bodyCells = [];
          for (let y = minY; y <= maxY; y++) {
            for (let x = minX; x <= maxX; x++) {
              for (let z = minZ; z <= maxZ; z++) bodyCells.push({ x, y, z });
            }
          }
          current.bodyCells = bodyCells;
          current.bodyIndex = 0;
          current.maxBodyY = maxY;
          current.phase = 'body';
        }

        if (current.phase === 'body') {
          while (current.bodyIndex < current.bodyCells.length) {
            const cell = current.bodyCells[current.bodyIndex];
            const id = readTerrain(cell.x, cell.y, cell.z);
            if (id === QUERY_UNAVAILABLE) break;
            if (id == null || isSolidBlockId(id)) {
              invalidateCurrent();
              break;
            }
            current.bodyIndex++;
          }
          if (result) break;
          if (!current) continue;
          if (current.bodyIndex < current.bodyCells.length) break;
          current.roofY = current.maxBodyY + 1;
          current.phase = 'roof-check';
        }

        if (current.phase === 'roof-check') {
          let roofFound = false;
          while (current.roofY < worldHeight) {
            const id = readTerrain(current.candidate.position.x, current.roofY, current.candidate.position.z);
            if (id === QUERY_UNAVAILABLE) break;
            if (id == null) {
              invalidateCurrent();
              break;
            }
            if (isSolidBlockId(id)) {
              roofFound = true;
              break;
            }
            current.roofY++;
          }
          if (result) break;
          if (!current) continue;
          if (!roofFound) {
            if (current.roofY < worldHeight) break;
            invalidateCurrent();
            continue;
          }
          current.phase = 'connectivity';
          current.scanRoom = createRoomScan({
            x: current.candidate.position.x,
            y: current.candidate.floorY + 1,
            z: current.candidate.position.z
          }, worldHeight);
        }

        if (current.phase === 'connectivity') {
          const room = current.scanRoom(readTerrain);
          if (room === PENDING) break;
          if (!room || room === OPEN_SKY || room.hasTorch) {
            invalidateCurrent();
            continue;
          }
          const { connected } = room;
          const containsCell = (x, y, z) => (
            Number.isSafeInteger(x) &&
            Number.isSafeInteger(y) &&
            Number.isSafeInteger(z) &&
            connected.has(cellKey(x, y, z))
          );
          const position = Object.freeze({ ...current.candidate.position });
          if (!isCandidate({ ...position }) || hasLivingMob(containsCell)) {
            invalidateCurrent();
            continue;
          }

          finish({ status: 'found', position, containsCell });
          break;
        }

        if (frameReadsRemaining <= 0) break;
      }

      return result ?? PENDING;
    }
  };
}
