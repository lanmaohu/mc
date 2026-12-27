import { shapeWilds } from './wonders/terrain.js';
import { SimplexNoise } from 'three/examples/jsm/math/SimplexNoise.js';
import { generateSnowPark, inPark } from './snow/layout.js';
import { PEACH_LEAVES_ID, RIPE_PEACH_ID, GLOWSTONE_ID } from './wildland.js';
import { RNG } from './rng.js';
import { TORCH_BLOCK_ID } from './inventoryModel.js';

export const terrainBlocks = {
  empty: { id: 0 },
  grass: { id: 1 },
  dirt: { id: 2 },
  stone: { id: 3 },
  coalOre: { id: 4, scale: { x: 8, y: 6, z: 8 }, scarcity: 0.42 },
  ironOre: { id: 5, scale: { x: 7, y: 6, z: 7 }, scarcity: 0.50 },
  diamondOre: { id: 35, rarity: 0.992 },
  tree: { id: 6 },
  leaves: { id: 7 },
  peachLeaves: { id: PEACH_LEAVES_ID },
  ripePeach: { id: RIPE_PEACH_ID },
  glowstone: { id: GLOWSTONE_ID },
  sand: { id: 8 },
  cloud: { id: 9 },
  snow: { id: 10 },
  jungleGrass: { id: 14 },
  jungleTree: { id: 11 },
  jungleLeaves: { id: 12 },
  cactus: { id: 13 },
  ladder: { id: 15 },
  torch: { id: TORCH_BLOCK_ID },
  doorOpen: { id: 18 },
};

export function getCoordinateHash(seed, x, y, z) {
  let hash = seed >>> 0;
  hash = Math.imul(hash ^ (x | 0), 0x85ebca6b);
  hash = Math.imul(hash ^ (y | 0), 0xc2b2ae35);
  hash = Math.imul(hash ^ (z | 0), 0x27d4eb2f);
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x7feb352d);
  hash ^= hash >>> 15;
  return (hash >>> 0) / 4294967296;
}

// Use world coordinates and independent salts. Consuming the terrain RNG here
// would move existing trees, clouds and other resources in old saves.
function shallowDeposit(seed, x, z) {
  if (inPark(x, z, 16) || (x - 32) ** 2 + (z - 32) ** 2 <= 36) return null;
  const size = 20;
  const u = Math.floor(x / size), v = Math.floor(z / size);
  const dx = x - (u * size + 3 + Math.floor(14 * getCoordinateHash(seed, u, 101, v)));
  const dz = z - (v * size + 3 + Math.floor(14 * getCoordinateHash(seed, u, 102, v)));
  if (dx * dx + dz * dz > 0.65 + 3.75 * getCoordinateHash(seed, x, 103, z)) return null;
  const kind = getCoordinateHash(seed, u, 104, v);
  return kind < 0.36 ? terrainBlocks.coalOre.id : kind < 0.64 ? terrainBlocks.ironOre.id : GLOWSTONE_ID;
}

const NON_SOLID_IDS = new Set([
  terrainBlocks.empty.id, terrainBlocks.cloud.id, terrainBlocks.ladder.id,
  terrainBlocks.torch.id, terrainBlocks.doorOpen.id
]);

export function isSolidBlockId(id) {
  return Boolean(id) && !NON_SOLID_IDS.has(id);
}

export function createTerrainParams() {
  return {
    seed: 0,
    terrain: {
      scale: 100,
      magnitude: 8,
      offset: 10,
      waterOffset: 4
    },
    biomes: {
      scale: 500,
      variation: {
        amplitude: 0.2,
        scale: 50
      },
      tundraToTemperate: 0.25,
      temperateToJungle: 0.5,
      jungleToDesert: 0.75
    },
    trees: {
      trunk: {
        minHeight: 4,
        maxHeight: 7
      },
      canopy: {
        minRadius: 3,
        maxRadius: 3,
        density: 0.7 // Vary between 0.0 and 1.0
      },
      frequency: 0.005
    },
    clouds: {
      scale: 30,
      density: 0.3
    }
  };
}

export class VoxelTerrain {
  constructor(size, params, position) {
    this.size = size;
    this.params = params;
    this.position = position;
  }

  generate() {
    const rng = new RNG(this.params.seed);
    const { width, height } = this.size;
    this.data = Array.from({ length: width }, () =>
      Array.from({ length: height }, () =>
        Array.from({ length: width }, () => ({ id: terrainBlocks.empty.id, instanceId: null }))));
    this.generateTerrain(rng);
    this.generateClouds(rng);
    generateSnowPark(this);
    this.wonders = shapeWilds(this, getCoordinateHash);
    return this.data;
  }

  getBlock(x, y, z) {
    return this.data[x]?.[y]?.[z] ?? null;
  }

  setBlockId(x, y, z, id) {
    const block = this.getBlock(x, y, z);
    if (block) block.id = id;
  }

  /**
   * Get the biome at the local chunk coordinates (x,z)
   * @param {SimplexNoise} simplex
   * @param {number} x
   * @param {number} z
   */
  getBiome(simplex, x, z) {
    let noise = 0.5 * simplex.noise(
      (this.position.x + x) / this.params.biomes.scale,
      (this.position.z + z) / this.params.biomes.scale
    ) + 0.5;

    noise += this.params.biomes.variation.amplitude * (simplex.noise(
      (this.position.x + x) / this.params.biomes.variation.scale,
      (this.position.z + z) / this.params.biomes.variation.scale
    ));

    if (noise < this.params.biomes.tundraToTemperate) {
      return 'Tundra';
    } else if (noise < this.params.biomes.temperateToJungle) {
      return 'Temperate';
    } else if (noise < this.params.biomes.jungleToDesert) {
      return 'Jungle';
    } else {
      return 'Desert';
    }
  }

  /**
   * Generates the terrain data for the world
   */
  generateTerrain(rng) {
    const simplex = new SimplexNoise(rng);
    for (let x = 0; x < this.size.width; x++) {
      for (let z = 0; z < this.size.width; z++) {
        const biome = this.getBiome(simplex, x, z);

        // Compute the noise value at this x-z location
        const value = simplex.noise(
          (this.position.x + x) / this.params.terrain.scale,
          (this.position.z + z) / this.params.terrain.scale
        );

        // Scale the noise based on the magnitude/offset
        const scaledNoise = this.params.terrain.offset +
          this.params.terrain.magnitude * value;

        // Computing the height of the terrain at this x-z location
        let height = Math.floor(scaledNoise);

        // Clamping height between 0 and max height
        height = Math.max(0, Math.min(height, this.size.height - 1));

        // Fill in all blocks at or below the terrain height
        for (let y = this.size.height; y >= 0; y--) {
          if (y <= this.params.terrain.waterOffset && y === height) {
            this.setBlockId(x, y, z, terrainBlocks.sand.id);
          } else if (y === height) {
            let groundBlockType;
            if (biome === 'Desert') {
              groundBlockType = terrainBlocks.sand.id;
            } else if (biome === 'Temperate') {
              groundBlockType = terrainBlocks.grass.id;
            } else if (biome === 'Tundra') {
              groundBlockType = terrainBlocks.snow.id;
            } else if (biome === 'Jungle') {
              groundBlockType = terrainBlocks.jungleGrass.id;
            }

            this.setBlockId(x, y, z, groundBlockType);

            // Randomly generate a tree
            if (rng.random() < this.params.trees.frequency) {
              this.generateTree(rng, biome, x, height + 1, z);
            }
          } else if (y < height && this.getBlock(x, y, z).id === terrainBlocks.empty.id) {
            const depthFromSurface = height - y;
            this.generateResourceIfNeeded(simplex, x, y, z, depthFromSurface, biome);
          }
        }
      }
    }
  }

  /**
   * 按离地表的深度分层生成地下材质：
   * - 浅表 1~3 格：泥土（沙漠或水下为沙子），陆地第一层偶有浅矿
   * - 4 格及以下：岩石层（石头为主，镶嵌煤矿、铁矿和深层钻石矿）
   * @param {SimplexNoise} simplex
   * @param {number} x
   * @param {number} y
   * @param {number} z
   * @param {number} depthFromSurface
   * @param {string} biome
   */
  generateResourceIfNeeded(simplex, x, y, z, depthFromSurface = 1, biome = 'Temperate') {
    if (depthFromSurface <= 3) {
      const soilId = (biome === 'Desert' || y <= this.params.terrain.waterOffset)
        ? terrainBlocks.sand.id
        : terrainBlocks.dirt.id;
      const deposit = depthFromSurface === 1 && y >= this.params.terrain.waterOffset && y >= 1
        ? shallowDeposit(this.params.seed, this.position.x + x, this.position.z + z)
        : null;
      this.setBlockId(x, y, z, deposit ?? soilId);
      return;
    }

    // 第 4 层及更深处默认全部为坚硬石头
    let blockId = terrainBlocks.stone.id;

    const coalValue = simplex.noise3d(
      (this.position.x + x) / terrainBlocks.coalOre.scale.x,
      (this.position.y + y) / terrainBlocks.coalOre.scale.y,
      (this.position.z + z) / terrainBlocks.coalOre.scale.z
    );
    if (coalValue > terrainBlocks.coalOre.scarcity) {
      blockId = terrainBlocks.coalOre.id;
    }

    if (depthFromSurface >= 5) {
      const ironValue = simplex.noise3d(
        (this.position.x + x + 137) / terrainBlocks.ironOre.scale.x,
        (this.position.y + y + 53) / terrainBlocks.ironOre.scale.y,
        (this.position.z + z + 211) / terrainBlocks.ironOre.scale.z
      );
      const ironThreshold = y <= 5 ? terrainBlocks.ironOre.scarcity - 0.08 : terrainBlocks.ironOre.scarcity;
      if (ironValue > ironThreshold) {
        blockId = terrainBlocks.ironOre.id;
      }
    }

    if (
      blockId === terrainBlocks.stone.id &&
      depthFromSurface >= 8 &&
      y >= 1 &&
      getCoordinateHash(
        this.params.seed,
        this.position.x + x,
        this.position.y + y,
        this.position.z + z
      ) > terrainBlocks.diamondOre.rarity
    ) {
      blockId = terrainBlocks.diamondOre.id;
    }

    this.setBlockId(x, y, z, blockId);
  }

  /**
   * Creates a tree appropriate for the biome at (x, y, z)
   * @param {string} biome
   * @param {number} x
   * @param {number} y
   * @param {number} z
   */
  generateTree(rng, biome, x, y, z) {
    const minH = this.params.trees.trunk.minHeight;
    const maxH = this.params.trees.trunk.maxHeight;
    const h = Math.round(minH + (maxH - minH) * rng.random());

    for (let treeY = y; treeY < y + h; treeY++) {
      if (biome === 'Temperate' || biome === 'Tundra') {
        this.setBlockId(x, treeY, z, terrainBlocks.tree.id);
      } else if (biome === 'Jungle') {
        this.setBlockId(x, treeY, z, terrainBlocks.jungleTree.id);
      } else if (biome === 'Desert') {
        this.setBlockId(x, treeY, z, terrainBlocks.cactus.id);
      }
    }

    // Generate canopy centered on the top of the tree
    if (biome === 'Temperate' || biome === 'Jungle') {
      this.generateTreeCanopy(biome, x, y + h, z, rng);
    }
  }

  generateTreeCanopy(biome, centerX, centerY, centerZ, rng) {
    const minR = this.params.trees.canopy.minRadius;
    const maxR = this.params.trees.canopy.maxRadius;
    const r = Math.round(minR + (maxR - minR) * rng.random());
    const wx = this.position.x + centerX, wz = this.position.z + centerZ;
    const grove = getCoordinateHash(this.params.seed, Math.floor(wx / 28), 105, Math.floor(wz / 28));
    const peach = !inPark(wx, wz, 20) &&
      getCoordinateHash(this.params.seed, wx, 106, wz) < (grove < 0.32 ? 0.8 : 0.08);

    for (let x = -r; x <= r; x++) {
      for (let y = -r; y <= r; y++) {
        for (let z = -r; z <= r; z++) {
          const n = rng.random();

          // Make sure the block is within the canopy radius
          if (x * x + y * y + z * z > r * r) continue;
          // Don't overwrite an existing block
          const block = this.getBlock(centerX + x, centerY + y, centerZ + z);
          if (block && block.id !== terrainBlocks.empty.id) continue;
          // Fill in the tree canopy with leaves based on the density parameter
          if (n < this.params.trees.canopy.density) {
            if (peach) {
              const ripe = getCoordinateHash(this.params.seed, wx + x, centerY + y, wz + z) < 0.1;
              this.setBlockId(centerX + x, centerY + y, centerZ + z, ripe ? RIPE_PEACH_ID : PEACH_LEAVES_ID);
            } else if (biome === 'Temperate') {
              this.setBlockId(centerX + x, centerY + y, centerZ + z, terrainBlocks.leaves.id);
            } else if (biome === 'Jungle') {
              this.setBlockId(centerX + x, centerY + y, centerZ + z, terrainBlocks.jungleLeaves.id);
            }
          }
        }
      }
    }
  }

  /**
   * Creates happy little clouds
   * @param {RNG} rng
   */
  generateClouds(rng) {
    const simplex = new SimplexNoise(rng);
    for (let x = 0; x < this.size.width; x++) {
      for (let z = 0; z < this.size.width; z++) {
        const value = (simplex.noise(
          (this.position.x + x) / this.params.clouds.scale,
          (this.position.z + z) / this.params.clouds.scale
        ) + 1) * 0.5;

        if (value < this.params.clouds.density) {
          this.setBlockId(x, this.size.height - 1, z, terrainBlocks.cloud.id);
        }
      }
    }
  }
}
