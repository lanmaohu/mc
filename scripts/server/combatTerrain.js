import { BEDROCK_Y, subsoilId } from '../worldBounds.js';
import { CARPET_BLOCK_ID, CARPET_HEIGHT } from '../carpetRules.js';
import { blockEditKey } from '../multiplayer/blockEdits.js';
import { createTerrainParams, isSolidBlockId, VoxelTerrain } from '../voxelTerrain.js';

const CHUNK_SIZE = { width: 32, height: 32 };
const CACHE_LIMIT = 48;
const params = createTerrainParams();
const naturalChunks = new Map();

export function naturalBlockId(x, y, z) {
  const { width, height } = CHUNK_SIZE;
  if (y < 0) return subsoilId(y);
  if (y >= height) return 0;
  const origin = { x: Math.floor(x / width) * width, y: 0, z: Math.floor(z / width) * width };
  const key = `${origin.x},${origin.z}`;
  let chunk = naturalChunks.get(key);
  if (!chunk) {
    const terrain = new VoxelTerrain(CHUNK_SIZE, params, origin);
    chunk = Uint16Array.from(terrain.generate().flat(2), (block) => block.id);
    if (naturalChunks.size >= CACHE_LIMIT) naturalChunks.delete(naturalChunks.keys().next().value);
    naturalChunks.set(key, chunk);
  }
  return chunk[((x - origin.x) * height + y) * width + z - origin.z];
}

export function createCombatTerrainReader(getBlockChanges) {
  return (x, y, z) => {
    if (y <= BEDROCK_Y) return true;
    const edit = getBlockChanges().get(blockEditKey({ x, y, z }));
    const blockId = edit?.blockId ?? naturalBlockId(x, y, z);
    return blockId === CARPET_BLOCK_ID ? CARPET_HEIGHT : isSolidBlockId(blockId);
  };
}
