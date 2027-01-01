import { terrainBlocks as blocks, isSolidBlockId } from '../voxelTerrain.js';

const MAX_CONNECTED_CELLS = 512;
export const QUERY_UNAVAILABLE = Symbol('query-unavailable');
export const PENDING = Object.freeze({ status: 'pending' });
export const OPEN_SKY = Symbol('open-sky');

const NEIGHBORS = Object.freeze([
  [1, 0, 0],
  [-1, 0, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
  [0, 1, 0] // Last in, first out: find open sky quickly for outdoor night spawns.
]);

export function cellKey(x, y, z) {
  return `${x},${y},${z}`;
}

// Both the multi-frame indoor search and night waves use the same room boundaries.
// Queue the starting cell too: a torch can be at the candidate's feet.
export function createRoomScan(start, worldHeight) {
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
