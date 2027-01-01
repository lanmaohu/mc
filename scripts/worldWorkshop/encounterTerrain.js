import { getArenaBounds } from '../arenaRules.js';
import { CASTLE_SPAWN } from '../castleBuilder.js';
import { FEIYU_LANDMARK_SITES } from '../feiyuLandmarkLayout.js';
import { MOB_BASE_HEIGHT, MOB_BASE_RADIUS, MOB_TYPES } from '../mobs/mobRegistry.js';
import { canSpawnInNightTerrain } from '../mobs/nightTerrain.js';
import { PARK } from '../snow/layout.js';
import { isSolidBlockId } from '../voxelTerrain.js';

const square = ({ x, z }, radius) => ({
  minX: x - radius, maxX: x + radius, minZ: z - radius, maxZ: z + radius
});

// Only geometry goes on the wire. No owner, inventory or plot metadata.
export function encounterZones({ homes, arena, castle, largeCastle }) {
  const zones = [
    square(CASTLE_SPAWN, 6),
    square(PARK, 73),
    { minX: PARK.x - 9, maxX: PARK.x + 9, minZ: PARK.z + 64, maxZ: PARK.z + 89 },
    { minX: 29, maxX: 35, minZ: -144, maxZ: 32 },
    ...FEIYU_LANDMARK_SITES.map(site => square(site, 10)),
    ...(homes?.plots ?? []).map(plot => square(plot, 10))
  ];
  if (arena?.site) zones.push(getArenaBounds(arena.site));
  if (castle?.generated) zones.push(square(castle, 16));
  const big = largeCastle?.site;
  if (big) zones.push(square(big, 25), {
    minX: big.x - 11, maxX: big.x + 11, minZ: big.z, maxZ: big.z + 70
  });
  return zones;
}

// Intersect the complete horizontal segment, including both endpoints.
// Even a fast knockback or a long arrow step cannot skip over a protected area.
export function encounterBlocked(zones, start, end = start, margin = 0) {
  if (![start?.x, start?.z, end?.x, end?.z].every(Number.isFinite)) return true;
  const pad = margin + 0.5;
  return zones.some(({ minX, minZ, maxX, maxZ }) => {
    const dx = end.x - start.x, dz = end.z - start.z;
    if (!dx && (start.x < minX - pad || start.x > maxX + pad)) return false;
    if (!dz && (start.z < minZ - pad || start.z > maxZ + pad)) return false;
    const x1 = dx ? (minX - pad - start.x) / dx : 0;
    const x2 = dx ? (maxX + pad - start.x) / dx : 1;
    const z1 = dz ? (minZ - pad - start.z) / dz : 0;
    const z2 = dz ? (maxZ + pad - start.z) / dz : 1;
    return Math.max(0, Math.min(x1, x2), Math.min(z1, z2)) <= Math.min(1, Math.max(x1, x2), Math.max(z1, z2));
  });
}

const FLOOR_IDS = new Set([1, 2, 3, 4, 5, 6, 8, 10, 11, 14, 35]);
function landing(world, x, z, base, scale) {
  const half = Math.floor(0.5 + MOB_BASE_RADIUS * scale);
  const height = Math.ceil(MOB_BASE_HEIGHT * scale);
  for (const offset of [0, 1, -1, 2, -2, 3, -3, 4, -4]) {
    const y = base + offset;
    // No underwater landings or partially unloaded bodies.
    if (y <= (world.params?.terrain?.waterOffset ?? 4) || y + height >= world.chunkSize.height ||
        !FLOOR_IDS.has(world.getTerrainBlockId(x, y, z))) continue;
    let clear = true;
    for (let dx = -half; dx <= half && clear; dx++) {
      for (let dz = -half; dz <= half && clear; dz++) {
        for (let dy = 1; dy <= height; dy++) {
          const id = world.getTerrainBlockId(x + dx, y + dy, z + dz);
          if (id == null || isSolidBlockId(id)) { clear = false; break; }
        }
      }
    }
    if (!clear) continue;
    const position = { x, y: y + 0.5, z };
    return canSpawnInNightTerrain(world, position) ? position : null;
  }
  return null;
}

export function findEncounterSpawns({ world, player, players, occupied, zones, mob, count, random }) {
  const positions = [];
  const rotation = random() * Math.PI * 2;
  const base = Math.floor(player.y - (player.height ?? 1.75));
  for (let i = 0; i < 16 && positions.length < count; i++) {
    // Stride across the circle so early successes do not cluster on one side.
    const angle = rotation + (i * 7 % 16) * Math.PI / 8;
    const distance = 6.5 + 9 * random();
    const x = Math.round(player.x + Math.cos(angle) * distance);
    const z = Math.round(player.z + Math.sin(angle) * distance);
    const away = actor => Math.hypot(actor.x - x, actor.z - z);
    const pos = { x, z };
    if (away(player) > 16 || players.some(actor => away(actor) < 6) ||
        occupied.some(actor => away(actor) < 2) || positions.some(actor => away(actor) < 2) ||
        encounterBlocked(zones, pos, pos, 4)) continue;
    const result = landing(world, x, z, base, MOB_TYPES[mob].visual.scale);
    if (result) positions.push(result);
  }
  return positions;
}
