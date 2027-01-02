import { terrainBlocks } from '../voxelTerrain.js';
import {
  FEIYU_MATERIAL_NAMES,
  FEIYU_TEMPLATE_NAMES,
  MAX_BUILD_BLOCKS,
  validateBuildSpec
} from './planner.js';

export const MATERIAL_BLOCK_IDS = Object.freeze({
  tree: terrainBlocks.tree.id,
  stone: terrainBlocks.stone.id,
  dirt: terrainBlocks.dirt.id,
  sand: terrainBlocks.sand.id,
  snow: terrainBlocks.snow.id,
  glowstone: terrainBlocks.glowstone.id
});

export const MATERIAL_INVENTORY_KEYS = Object.freeze({
  tree: 'tree',
  stone: 'stone',
  dirt: 'dirt',
  sand: 'sand'
});

const CARDINAL_DIRECTIONS = Object.freeze([
  Object.freeze({ x: 0, z: 1 }),
  Object.freeze({ x: 1, z: 0 }),
  Object.freeze({ x: 0, z: -1 }),
  Object.freeze({ x: -1, z: 0 })
]);

// Yaw is in radians. Zero faces +Z, and a positive quarter turn faces +X.
// Local +Z is forward; local +X is perpendicular to forward.
export function cardinalForward(facingYaw = 0) {
  const yaw = Number.isFinite(facingYaw) ? facingYaw : 0;
  const quarterTurns = Math.round((yaw % (Math.PI * 2)) / (Math.PI / 2));
  return CARDINAL_DIRECTIONS[((quarterTurns % 4) + 4) % 4];
}

function failure(reason) {
  return { ok: false, reason, blocks: [] };
}

function snapOrigin(origin) {
  if (![origin?.x, origin?.y, origin?.z].every(Number.isFinite)) return null;

  const x = Math.round(origin.x);
  const y = Math.round(origin.y);
  const z = Math.round(origin.z);

  // Leave room for all possible local blueprint offsets.
  if ([x, y, z].some(value =>
    !Number.isSafeInteger(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER - 32
  )) {
    return null;
  }

  return { x, y, z };
}

function drawHouse(size, put) {
  // A six-by-six footprint keeps even the largest house compact.
  const width = Math.min(size, 6);
  const left = -Math.floor(width / 2);
  const right = left + width - 1;
  const back = width - 1;

  for (let z = 0; z <= back; z++) {
    for (let x = left; x <= right; x++) {
      const perimeter = x === left || x === right || z === 0 || z === back;

      if (perimeter) {
        for (let y = 0; y < 3; y++) {
          // The doorway faces the anchor, on the local near edge.
          if (z === 0 && x === 0 && y < 2) continue;
          put(x, y, z);
        }
      }

      put(x, 3, z);
    }
  }
}

function drawTower(size, put) {
  const radius = size >= 5 ? 2 : 1;
  const width = radius * 2 + 1;
  const height = size;

  for (let z = 0; z < width; z++) {
    for (let x = -radius; x <= radius; x++) {
      const boundary = Math.abs(x) === radius || z === 0 || z === width - 1;

      if (boundary) {
        for (let y = 0; y < height; y++) {
          if (z === 0 && x === 0 && y < 2) continue;
          put(x, y, z);
        }
      }

      // A full observation deck and alternating battlements.
      put(x, height, z);

      if (boundary && (x + radius + z) % 2 === 0) {
        put(x, height + 1, z);
      }
    }
  }
}

function drawBridge(size, put) {
  const length = size + 2;

  for (let z = 0; z < length; z++) {
    for (let x = -1; x <= 1; x++) {
      put(x, 0, z);

      if (x !== 0) {
        put(x, 1, z);
      }
    }
  }
}

function drawStairs(size, put) {
  // The wedge underneath each tread keeps the ramp fully supported.
  for (let z = 0; z < size; z++) {
    for (let y = 0; y <= z; y++) {
      put(-1, y, z);
      put(0, y, z);
    }
  }
}

function drawWall(size, put) {
  const width = size + 2;
  const start = -Math.floor(width / 2);

  for (let index = 0; index < width; index++) {
    const x = start + index;

    for (let y = 0; y < 3; y++) {
      put(x, y, 0);
    }

    if (index % 2 === 0) put(x, 3, 0);
  }
}

function drawHeart(size, put) {
  const radius = Math.max(2, Math.min(4, Math.floor(size / 2)));

  // Bottom-up pixel art: a tapered point, full shoulders and two lobes.
  for (let y = 0; y <= radius; y++) {
    for (let x = -y; x <= y; x++) {
      put(x, y, 0);
    }
  }

  for (let x = -radius; x <= radius; x++) {
    put(x, radius + 1, 0);

    if (x !== 0 && Math.abs(x) < radius) {
      put(x, radius + 2, 0);
    }
  }
}

const TEMPLATE_DRAWERS = Object.freeze({
  house: drawHouse,
  tower: drawTower,
  bridge: drawBridge,
  stairs: drawStairs,
  wall: drawWall,
  heart: drawHeart
});

function drawLine(from, to, material, put) {
  const [x0, y0, z0] = from;
  const dx = to[0] - x0;
  const dy = to[1] - y0;
  const dz = to[2] - z0;
  const steps = Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz));

  if (steps === 0) {
    put(x0, y0, z0, material);
    return;
  }

  // Integer superposition along the dominant axis. Both endpoints are
  // included and successive cells differ by at most one on each axis.
  for (let step = 0; step <= steps; step++) {
    put(
      Math.round(x0 + (dx * step) / steps),
      Math.round(y0 + (dy * step) / steps),
      Math.round(z0 + (dz * step) / steps),
      material
    );
  }
}

function drawBox(from, to, hollow, material, put) {
  const minX = Math.min(from[0], to[0]);
  const minY = Math.min(from[1], to[1]);
  const minZ = Math.min(from[2], to[2]);
  const maxX = Math.max(from[0], to[0]);
  const maxY = Math.max(from[1], to[1]);
  const maxZ = Math.max(from[2], to[2]);

  for (let y = minY; y <= maxY; y++) {
    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        if (
          hollow &&
          x !== minX && x !== maxX &&
          y !== minY && y !== maxY &&
          z !== minZ && z !== maxZ
        ) {
          continue;
        }

        if (!put(x, y, z, material)) return;
      }
    }
  }
}

function drawOperation(operation, defaultMaterial, put) {
  const material = operation.material ?? defaultMaterial;

  switch (operation.op) {
    case 'voxel':
      put(...operation.at, material);
      break;

    case 'line':
      drawLine(operation.from, operation.to, material, put);
      break;

    case 'box':
    case 'hollow_box':
      drawBox(
        operation.from,
        operation.to,
        operation.op === 'hollow_box',
        material,
        put
      );
      break;
  }
}

export function compileBlueprint(spec, origin, facingYaw = 0) {
  const build = validateBuildSpec(spec);
  if (!build) return failure('invalid_spec');

  const base = snapOrigin(origin);
  if (!base) return failure('invalid_origin');

  const forward = cardinalForward(facingYaw);
  const cells = new Map();
  let exceeded = false;

  function put(dx, dy, dz, material = build.material) {
    if (exceeded) return false;

    const x = base.x + dx * forward.z + dz * forward.x;
    const y = base.y + dy;
    const z = base.z - dx * forward.x + dz * forward.z;
    const key = `${x},${y},${z}`;

    // Only distinct cells count towards the budget. Later operations
    // deliberately replace earlier materials at the same coordinates.
    if (!cells.has(key) && cells.size >= MAX_BUILD_BLOCKS) {
      exceeded = true;
      return false;
    }

    cells.set(key, {
      x,
      y,
      z,
      blockId: MATERIAL_BLOCK_IDS[material],
      material
    });

    return true;
  }

  if (build.template) {
    TEMPLATE_DRAWERS[build.template](build.size, put);
  } else {
    for (const operation of build.ops) {
      drawOperation(operation, build.material, put);
      if (exceeded) break;
    }
  }

  if (exceeded) return failure('too_many_blocks');

  const blocks = [...cells.values()].sort(
    (a, b) => a.y - b.y || a.z - b.z || a.x - b.x
  );

  const label = build.template
    ? `${FEIYU_MATERIAL_NAMES[build.material]}${FEIYU_TEMPLATE_NAMES[build.template]}`
    : '自定义建筑';

  return { ok: true, blocks, label };
}
