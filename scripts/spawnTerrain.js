import { BEDROCK_Y } from './worldBounds.js';
import { PEACH_CANOPY } from './wildland.js';
import { blocks, isSolidBlockId } from './blocks.js';

export function getSpawnFloorY(feetY) {
  return Math.floor(feetY) + 0.5;
}

export function getSpawnBodyBounds(x, feetY, z, radius, height) {
  const minX = Math.floor(x - radius + 0.5);
  const maxX = Math.ceil(x + radius + 0.5) - 1;
  const minZ = Math.floor(z - radius + 0.5);
  const maxZ = Math.ceil(z + radius + 0.5) - 1;
  const minY = Math.floor(feetY + 0.5);
  const maxY = Math.ceil(feetY + height + 0.5) - 1;
  return { minX, maxX, minZ, maxZ, minY, maxY };
}

export function isSpawnSpaceClear(world, x, feetY, z, radius, height) {
  const { minX, maxX, minZ, maxZ, minY, maxY } = getSpawnBodyBounds(x, feetY, z, radius, height);
  if (![minX, maxX, minZ, maxZ, minY, maxY].every(Number.isSafeInteger) || minY <= BEDROCK_Y) return false;

  for (let by = minY; by <= maxY && by < world.chunkSize.height; by++) {
    for (let bx = minX; bx <= maxX; bx++) {
      for (let bz = minZ; bz <= maxZ; bz++) {
        const id = world.getTerrainBlockId(bx, by, bz);
        if (id == null || isSolidBlockId(id)) return false;
      }
    }
  }
  return true;
}

export function isSpawnFloorBlock(id) {
  return isSolidBlockId(id) && id !== blocks.leaves.id && id !== blocks.jungleLeaves.id &&
    !PEACH_CANOPY.includes(id) && id !== blocks.tnt.id;
}

export function canSpawnOnFloor(world, x, feetY, z, radius, height) {
  const bx = Math.round(x);
  const bz = Math.round(z);
  const floor = Math.floor(feetY);
  if (
    !Number.isSafeInteger(bx) || !Number.isSafeInteger(bz) ||
    feetY !== floor + 0.5 || floor < BEDROCK_Y || floor >= world.chunkSize.height
  ) return false;

  const id = world.getTerrainBlockId(bx, floor, bz);
  return isSpawnFloorBlock(id) && isSpawnSpaceClear(world, x, feetY, z, radius, height);
}
