import { SimplexNoise } from 'three/examples/jsm/math/SimplexNoise.js';
import { RNG } from './rng.js';

// Mirrors the natural ground height in WorldChunk.generateTerrain. The room
// server only needs the supporting ground, not biome materials, trees or meshes.
export function createLargeCastleTerrainReader({
  seed = 0, terrain: { scale = 100, magnitude = 8, offset = 10 } = {}
} = {}) {
  const noise = new SimplexNoise(new RNG(seed));
  let lastX;
  let lastZ;
  let height;
  return (x, y, z) => {
    if (x !== lastX || z !== lastZ) {
      height = Math.max(0, Math.min(31, Math.floor(offset + magnitude * noise.noise(x / scale, z / scale))));
      lastX = x;
      lastZ = z;
    }
    return y <= height ? 3 : 0;
  };
}
