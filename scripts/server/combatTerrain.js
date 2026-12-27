import { BEDROCK_Y, subsoilId } from '../worldBounds.js';
import { CARPET_BLOCK_ID, CARPET_HEIGHT } from '../carpetRules.js';
import { blockEditKey } from '../multiplayer/blockEdits.js';
import { createTerrainParams, isSolidBlockId, VoxelTerrain } from '../voxelTerrain.js';

const CHUNK_SIZE = { width: 32, height: 32 };
const CACHE_LIMIT = 48;
const params = createTerrainParams();
const naturalChunks = new Map();

function terrainAt(x,z,blocked) {
  const { width, height } = CHUNK_SIZE;
  const origin = { x: Math.floor(x / width) * width, y: 0, z: Math.floor(z / width) * width };
  const originKey = origin.x+','+origin.z;
  const legacy = blocked?.includes(originKey);
  const v1 = !legacy && blocked?.includes('v1:'+originKey);
  const key = (legacy?'legacy:':v1?'v1:':'')+originKey;
  let chunk = naturalChunks.get(key);
  if (!chunk) {
    const terrain = new VoxelTerrain(CHUNK_SIZE, legacy || v1 ? {...params,wildPreserve:blocked} : params, origin);
    chunk = Uint16Array.from(terrain.generate().flat(2), (block) => block.id);
    chunk.wonders = terrain.wonders;
    if (naturalChunks.size >= CACHE_LIMIT) naturalChunks.delete(naturalChunks.keys().next().value);
    naturalChunks.set(key, chunk);
  }
  return {chunk,origin};
}

export function naturalWonders(x,z,blocked) {
  return terrainAt(x,z,blocked).chunk.wonders;
}

export function naturalBlockId(x,y,z,blocked) {
  if (y < 0) return subsoilId(y);
  const {width,height}=CHUNK_SIZE;
  if (y>=height) return 0;
  const {chunk,origin}=terrainAt(x,z,blocked);
  return chunk[((x - origin.x) * height + y) * width + z - origin.z];
}

export function createCombatTerrainReader(getBlockChanges) {
  return (x, y, z) => {
    if (y <= BEDROCK_Y) return true;
    const edit = getBlockChanges().get(blockEditKey({ x, y, z }));
    const blockId = edit?.blockId ?? naturalBlockId(x, y, z, getBlockChanges().wildPreserve);
    return blockId === CARPET_BLOCK_ID ? CARPET_HEIGHT : isSolidBlockId(blockId);
  };
}
