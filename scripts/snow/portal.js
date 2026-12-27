import { CASTLE_SPAWN } from '../castleBuilder.js';
import { CARPET_BLOCK_ID, CARPET_TOP } from '../carpetRules.js';
import { terrainBlocks } from '../voxelTerrain.js';
import { PARK, POWDER, ICE, DECK } from './layout.js';

// Keep both exits clear of the gates. The player faces the park or the
// outbound gate on arrival, even if their saved bed is somewhere else.
export const SPAWN_GATE = { x: CASTLE_SPAWN.x - 2, z: CASTLE_SPAWN.z - 7, y: 16.5 };
export const PARK_GATE = { x: PARK.x + 5, z: PARK.z + 67, y: DECK };
export const SPAWN_EXIT = { ...CASTLE_SPAWN, y: 15.5 };
export const PARK_EXIT = { x: PARK.x, z: PARK.z + 69, y: DECK };

const floors = new Set([
  ...['grass', 'jungleGrass', 'dirt', 'stone', 'sand', 'snow', 'tree', 'jungleTree',
    'coalOre', 'ironOre', 'diamondOre'].map(key => terrainBlocks[key].id),
  POWDER, ICE, CARPET_BLOCK_ID
]);

// Read the actual save, including unloaded chunks. Only use a clear surface,
// never the bottom of a shaft, a ceiling inside a building or a dangerous block.
export function findSnowLanding(world, target, radius = 4, unsafe = null) {
  let best = null, score = Infinity;
  const minY = Math.floor(world.params.terrain.waterOffset) + 1;
  for (let r = 0; r <= radius; r++) {
    if (r >= score) break;
    for (let dx = -r; dx <= r; dx++) {
      for (let dz = -r; dz <= r; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const x = target.x + dx, z = target.z + dz;
        for (let y = world.chunkSize.height - 1; y >= minY; y--) {
          const id = world.getTerrainBlockId(x, y, z);
          if (id === terrainBlocks.empty.id || id === terrainBlocks.cloud.id) continue;
          if (!floors.has(id) || y + 2 >= world.chunkSize.height) break;
          const feet = y + (id === CARPET_BLOCK_ID ? CARPET_TOP : 0.5);
          const cost = Math.hypot(dx, dz) + Math.abs(feet - target.y);
          if (cost < score && feet >= target.y - 4 && !unsafe?.(x, feet, z)) {
            score = cost;
            best = { x, y: feet, z };
          }
          break;
        }
      }
    }
  }
  return best;
}

export function nearSnowGate(player, gate, radius = 7.5) {
  const { x, y, z } = player.position;
  return !!gate && Math.hypot(x - gate.x, z - gate.z) <= radius &&
    Math.abs(y - player.height - gate.y) <= 3;
}
