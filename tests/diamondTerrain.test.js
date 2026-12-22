import { ARENA_LEAF_ID } from '../scripts/arenaRules.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createTerrainParams,
  isSolidBlockId,
  terrainBlocks,
  VoxelTerrain
} from '../scripts/voxelTerrain.js';

const SAMPLE_SEEDS = [0, 1, 17, 42, 2026];
const GROUND_IDS = new Set([
  terrainBlocks.grass.id,
  terrainBlocks.dirt.id,
  terrainBlocks.sand.id,
  terrainBlocks.snow.id,
  terrainBlocks.jungleGrass.id
]);

function generateChunk(seed, chunkX, chunkZ) {
  const params = createTerrainParams();
  params.seed = seed;
  const terrain = new VoxelTerrain(
    { width: 32, height: 32 },
    params,
    { x: chunkX * 32, y: 0, z: chunkZ * 32 }
  );
  return terrain.generate();
}

function chunkIds(data) {
  return data.map(column => column.map(row => row.map(block => block.id)));
}

function getSurfaceHeight(data, x, z) {
  for (let y = 31; y >= 0; y--) {
    if (GROUND_IDS.has(data[x][y][z].id)) return y;
  }
  return null;
}

function selectResource({
  seed = 0,
  worldX = 0,
  y = 1,
  z = 0,
  depthFromSurface = 8,
  noiseReturns = [-1, -1]
} = {}) {
  const params = createTerrainParams();
  params.seed = seed;
  const terrain = new VoxelTerrain(
    { width: 1, height: 32 },
    params,
    { x: worldX, y: 0, z: 0 }
  );
  terrain.data = Array.from({ length: 1 }, () =>
    Array.from({ length: 32 }, () =>
      Array.from({ length: 1 }, () => ({
        id: terrainBlocks.empty.id,
        instanceId: null
      }))));

  let noiseIndex = 0;
  terrain.generateResourceIfNeeded(
    { noise3d: () => noiseReturns[noiseIndex++] ?? -1 },
    0,
    y,
    z,
    depthFromSurface,
    'Temperate'
  );
  return terrain.getBlock(0, y, z).id;
}

function findSelection(seed, blockId, y = 1, depthFromSurface = 8) {
  for (let worldX = 0; worldX < 2000; worldX++) {
    if (selectResource({ seed, worldX, y, depthFromSurface }) === blockId) {
      return worldX;
    }
  }
  return null;
}

function selectionSignature(seed) {
  return Array.from({ length: 64 }, (_, worldX) =>
    selectResource({ seed, worldX, y: 1, depthFromSurface: 8 }));
}

const seedSamples = new Map();

function getSeedSample(seed) {
  if (seedSamples.has(seed)) return seedSamples.get(seed);

  const counts = {
    coalOre: 0,
    ironOre: 0,
    diamondOre: 0,
    stone: 0
  };
  const diamondPositions = [];
  const depthViolations = [];
  let baseStoneDepthCells = 0;

  for (let chunkX = -1; chunkX <= 1; chunkX++) {
    for (let chunkZ = -1; chunkZ <= 1; chunkZ++) {
      const data = generateChunk(seed, chunkX, chunkZ);
      for (let x = 0; x < 32; x++) {
        for (let z = 0; z < 32; z++) {
          const surfaceHeight = getSurfaceHeight(data, x, z);
          assert.notEqual(surfaceHeight, null, 'generated column must have natural ground');

          for (let y = 0; y < surfaceHeight; y++) {
            const id = data[x][y][z].id;
            const depthFromSurface = surfaceHeight - y;
            const worldX = chunkX * 32 + x;
            const worldZ = chunkZ * 32 + z;

            if (id === terrainBlocks.diamondOre.id) {
              counts.diamondOre++;
              diamondPositions.push(`${worldX},${y},${worldZ}`);
              if (depthFromSurface < 8 || y < 1) {
                depthViolations.push({ worldX, y, worldZ, depthFromSurface });
              }
            } else if (id === terrainBlocks.ironOre.id) {
              counts.ironOre++;
            } else if (id === terrainBlocks.coalOre.id) {
              counts.coalOre++;
            } else if (id === terrainBlocks.stone.id) {
              counts.stone++;
            }

            if (
              id === terrainBlocks.stone.id &&
              depthFromSurface >= 8 &&
              y >= 1
            ) {
              baseStoneDepthCells++;
            }
          }
        }
      }
    }
  }

  const sample = {
    counts,
    diamondPositions,
    depthViolations,
    baseStoneDepthCells
  };
  seedSamples.set(seed, sample);
  return sample;
}

test('DA-01 registers diamond ore as a distinct solid terrain block', () => {
  assert.notEqual(terrainBlocks.diamondOre.id, ARENA_LEAF_ID);
  assert.equal(isSolidBlockId(terrainBlocks.diamondOre.id), true);

  assert.equal(
    new Set(Object.values(terrainBlocks).map(block => block.id)).size,
    Object.values(terrainBlocks).length,
    'diamond ore must not reuse another terrain block id'
  );
});

test('DA-01 is deterministic from seed and world coordinates without consuming terrain randomness', () => {
  assert.deepEqual(selectionSignature(17), selectionSignature(17));
  assert.notDeepEqual(selectionSignature(17), selectionSignature(18));
  assert.notDeepEqual(selectionSignature(17), selectionSignature(42));

  const originalRarity = terrainBlocks.diamondOre.rarity;
  let withoutDiamonds;
  try {
    terrainBlocks.diamondOre.rarity = 1;
    withoutDiamonds = chunkIds(generateChunk(0, 0, 0));
  } finally {
    terrainBlocks.diamondOre.rarity = originalRarity;
  }

  const withDiamonds = chunkIds(generateChunk(0, 0, 0));
  let diamondCount = 0;
  for (let x = 0; x < withDiamonds.length; x++) {
    for (let y = 0; y < withDiamonds[x].length; y++) {
      for (let z = 0; z < withDiamonds[x][y].length; z++) {
        if (withDiamonds[x][y][z] === terrainBlocks.diamondOre.id) {
          diamondCount++;
          withDiamonds[x][y][z] = terrainBlocks.stone.id;
        }
      }
    }
  }

  assert.ok(diamondCount > 0);
  assert.deepEqual(
    withDiamonds,
    withoutDiamonds,
    'diamonds must replace only stone and leave every other generated block unchanged'
  );
});

test('DA-01 diamonds are rare across seeds and remain fewer than iron in the sampled world', () => {
  const signatures = new Set();
  for (const seed of SAMPLE_SEEDS) {
    const sample = getSeedSample(seed);
    const { counts } = sample;

    assert.ok(counts.diamondOre > 0, `seed ${seed} should contain findable diamonds`);
    assert.ok(
      counts.diamondOre < counts.ironOre,
      `seed ${seed} diamonds (${counts.diamondOre}) should be fewer than iron (${counts.ironOre})`
    );
    assert.ok(
      counts.stone > counts.diamondOre,
      `seed ${seed} should retain ordinary deep stone`
    );
    signatures.add(sample.diamondPositions.join('|'));
  }

  assert.equal(signatures.size, SAMPLE_SEEDS.length, 'different seeds should change placements');
  assert.ok(
    getSeedSample(0).counts.diamondOre >= 20,
    'seed 0 should have enough sparse diamonds to be findable in the default world'
  );
});

test('DA-01 limits diamonds to y >= 1 and at least eight blocks below natural ground', () => {
  for (const seed of SAMPLE_SEEDS) {
    const sample = getSeedSample(seed);
    assert.deepEqual(sample.depthViolations, [], `seed ${seed} generated an invalid diamond`);
    assert.ok(sample.counts.diamondOre > 0, `seed ${seed} needs diamond samples`);
    assert.ok(
      sample.baseStoneDepthCells > sample.counts.diamondOre,
      `seed ${seed} should keep unaffected deep stone`
    );
  }
});

test('DA-01 replaces only remaining deep stone after coal and iron selection', () => {
  const worldX = findSelection(0, terrainBlocks.diamondOre.id);
  assert.notEqual(worldX, null, 'test setup needs a coordinate where the diamond hash wins');

  assert.equal(
    selectResource({ worldX, y: 1, depthFromSurface: 8 }),
    terrainBlocks.diamondOre.id
  );
  assert.equal(
    selectResource({ worldX, y: 1, depthFromSurface: 7 }),
    terrainBlocks.stone.id,
    'depth seven must remain stone'
  );
  assert.equal(
    selectResource({ worldX, y: 0, depthFromSurface: 8 }),
    terrainBlocks.stone.id,
    'bedrock-level y=0 must remain stone'
  );

  assert.equal(
    selectResource({
      worldX,
      y: 1,
      depthFromSurface: 8,
      noiseReturns: [terrainBlocks.coalOre.scarcity + 0.01, -1]
    }),
    terrainBlocks.coalOre.id,
    'coal must not be replaced by diamond'
  );
  assert.equal(
    selectResource({
      worldX,
      y: 1,
      depthFromSurface: 8,
      noiseReturns: [-1, terrainBlocks.ironOre.scarcity + 0.01]
    }),
    terrainBlocks.ironOre.id,
    'iron must not be replaced by diamond'
  );
  assert.equal(
    selectResource({ worldX, y: 1, depthFromSurface: 3 }),
    terrainBlocks.sand.id,
    'soil must not be replaced by diamond'
  );
});

test('DA-01 regenerates the same chunk identically', () => {
  assert.deepEqual(
    chunkIds(generateChunk(37, 4, -2)),
    chunkIds(generateChunk(37, 4, -2))
  );
});
