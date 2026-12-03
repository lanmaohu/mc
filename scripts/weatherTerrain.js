import { isOpaqueBlockId } from './blocks.js';

export function getWeatherSurfaceY(world, x, z) {
  const { chunk, block } = world.worldToChunkCoords(Math.round(x), 0, Math.round(z));
  const column = world.getChunk(chunk.x, chunk.z);
  if (!column?.loaded) return undefined;

  for (let y = world.chunkSize.height - 1; y >= 0; y--) {
    if (isOpaqueBlockId(column.getBlock(block.x, y, block.z)?.id)) return y + 0.5;
  }
  return null;
}
