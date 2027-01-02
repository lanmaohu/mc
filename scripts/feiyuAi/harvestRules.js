import { isSolidBlockId } from '../voxelTerrain.js';
import { BEDROCK_Y } from '../worldBounds.js';

export const HARVEST_RESOURCES = Object.freeze([
  'tree', 'stone', 'dirt', 'sand', 'coal', 'iron'
]);

export const HARVEST_RESOURCE_NAMES = Object.freeze({
  tree: '原木',
  stone: '石头',
  dirt: '泥土',
  sand: '沙子',
  coal: '煤炭',
  iron: '铁矿'
});

export const HARVEST_BLOCK_TO_RESOURCE = Object.freeze({
  6: 'tree',
  11: 'tree',
  3: 'stone',
  2: 'dirt',
  8: 'sand',
  4: 'coal',
  5: 'iron'
});

export const HARVEST_DEFAULT_COUNT = 20;
export const HARVEST_MAX_COUNT = 200;
export const SCAN_RADII = Object.freeze([24, 40, 64, 96]);
export const EXPLORE_MAX_RADIUS = 96;
export const SPAWN_PROTECTION_RADIUS = 12;
export const WONDER_PROTECTION_RADIUS = 10;
export const RARE_BLOCK_IDS = Object.freeze(new Set([35, 46, 52]));
export const HARVEST_REACH = 5.5;
export const HARVEST_MIN_INTERVAL_MS = 350;

const EXPOSED_OFFSETS = Object.freeze([
  [0, 1, 0],
  [1, 0, 0],
  [-1, 0, 0],
  [0, 0, 1],
  [0, 0, -1]
]);

export function isHarvestableBlockId(blockId, resource) {
  if (!Number.isSafeInteger(blockId) || RARE_BLOCK_IDS.has(blockId)) {
    return false;
  }

  const mapped = HARVEST_BLOCK_TO_RESOURCE[blockId];

  return mapped !== undefined &&
    (resource === undefined || mapped === resource);
}

export function isSpawnProtectedCell(x, z, spawn = { x: 32, z: 32 }) {
  return (
    Math.abs(x - spawn.x) <= SPAWN_PROTECTION_RADIUS &&
    Math.abs(z - spawn.z) <= SPAWN_PROTECTION_RADIUS
  );
}

export function isProtectedWonderCell(x, y, z, wonders) {
  // Protect the entire vertical column, including tall elder tree trunks.
  for (const site of wonders ?? []) {
    if (!Number.isFinite(site?.x) || !Number.isFinite(site?.z)) {
      continue;
    }

    if (Math.hypot(x - site.x, z - site.z) <= WONDER_PROTECTION_RADIUS) {
      return true;
    }
  }

  return false;
}

export function isSupportingLivingPlayer(cell, players) {
  for (const player of players ?? []) {
    if (!player || player.isDead || (player.hp != null && player.hp <= 0)) {
      continue;
    }

    const feetY = player.height != null
      ? player.y - (player.height ?? 1.75)
      : player.y;

    if (
      Math.abs(player.x - cell.x) <= 0.75 &&
      Math.abs(player.z - cell.z) <= 0.75 &&
      feetY >= cell.y + 0.1 &&
      feetY <= cell.y + 1.5
    ) {
      return true;
    }
  }

  return false;
}

export function isExposedToAir(getBlockId, x, y, z) {
  if (typeof getBlockId !== 'function') return false;

  for (const [dx, dy, dz] of EXPOSED_OFFSETS) {
    const id = getBlockId(x + dx, y + dy, z + dz);

    // An unloaded neighbor is not evidence of an exposed face.
    if (id != null && !isSolidBlockId(id)) return true;
  }

  return false;
}

export function canAutoHarvestCell(ctx = {}) {
  const {
    x,
    y,
    z,
    blockId,
    resource,
    worldHeight = 32,
    requireExposed = false,
    getBlockId
  } = ctx;

  if (
    !Number.isSafeInteger(x) ||
    !Number.isSafeInteger(y) ||
    !Number.isSafeInteger(z) ||
    !Number.isFinite(worldHeight) ||
    y <= BEDROCK_Y ||
    y >= worldHeight
  ) {
    return { ok: false, reason: 'invalid' };
  }

  if (!isHarvestableBlockId(blockId, resource)) {
    return { ok: false, reason: 'unsupported' };
  }

  if (ctx.hasPlayerEdit) return { ok: false, reason: 'player_edit' };
  if (ctx.inHome) return { ok: false, reason: 'home' };

  if (ctx.inWonder || isProtectedWonderCell(x, y, z, ctx.wonders)) {
    return { ok: false, reason: 'wonder' };
  }

  if (ctx.inCastle) return { ok: false, reason: 'castle' };
  if (ctx.inLandmark) return { ok: false, reason: 'landmark' };
  if (ctx.inSnow) return { ok: false, reason: 'snow' };
  if (ctx.inArena) return { ok: false, reason: 'arena' };

  if (ctx.spawnProtected || isSpawnProtectedCell(x, z, ctx.spawn)) {
    return { ok: false, reason: 'spawn' };
  }

  if (isSupportingLivingPlayer({ x, y, z }, ctx.players)) {
    return { ok: false, reason: 'supporting_player' };
  }

  if (requireExposed && !isExposedToAir(getBlockId, x, y, z)) {
    return { ok: false, reason: 'not_exposed' };
  }

  return {
    ok: true,
    resource: HARVEST_BLOCK_TO_RESOURCE[blockId]
  };
}
