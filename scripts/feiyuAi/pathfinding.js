import { isSolidBlockId } from '../voxelTerrain.js';

const DIRECTIONS = Object.freeze([
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1]
]);

const MAX_NODE_EXPANSIONS = 160;
const MAX_STEP_HEIGHT = 1;
const MAX_SAFE_Y = Number.MAX_SAFE_INTEGER - 16;

function validPosition(position) {
  return (
    Number.isFinite(position?.x) &&
    Number.isFinite(position?.y) &&
    Number.isFinite(position?.z) &&
    Math.abs(position.x) <= Number.MAX_SAFE_INTEGER &&
    Math.abs(position.y) <= MAX_SAFE_Y &&
    Math.abs(position.z) <= Number.MAX_SAFE_INTEGER
  );
}

function validCell(x, y, z) {
  return (
    Number.isSafeInteger(x) &&
    Number.isSafeInteger(y) &&
    Number.isSafeInteger(z) &&
    Math.abs(y) <= MAX_SAFE_Y
  );
}

function boundedInteger(value, minimum, maximum, fallback) {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return fallback;
  }

  return Math.max(minimum, Math.min(maximum, Math.floor(value)));
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function keyOf(x, y, z) {
  return `${x},${y},${z}`;
}

function clearCell(world, x, y, z) {
  const id = world.getTerrainBlockId(x, y, z);

  // Missing terrain is never equivalent to air.
  return id != null && !isSolidBlockId(id);
}

function hasClearance(world, x, y, z, extraHeight) {
  // Iterate over small relative offsets, never over absolute world heights.
  // extraHeight is an internal value bounded to zero or one.
  for (let offset = 0; offset <= extraHeight + 1; offset++) {
    if (!clearCell(world, x, y + offset, z)) return false;
  }

  return true;
}

export function isStandable(world, x, y, z) {
  if (typeof world?.getTerrainBlockId !== 'function') return false;
  if (!validCell(x, y, z)) return false;

  const floor = world.getTerrainBlockId(x, y - 1, z);

  return (
    floor != null &&
    isSolidBlockId(floor) &&
    hasClearance(world, x, y, z, 0)
  );
}

// Shared with the executor so an empty path caused by rounding can be
// distinguished from an invalid, obstructed or unloaded starting cell.
export function standableStart(world, from) {
  if (!validPosition(from)) return null;

  const x = Math.round(from.x);
  const y = Math.round(from.y);
  const z = Math.round(from.z);

  return isStandable(world, x, y, z) ? { x, y, z } : null;
}

function canTraverse(world, current, x, y, z) {
  if (!validCell(x, y, z)) return false;

  const delta = y - current.y;

  if (Math.abs(delta) > MAX_STEP_HEIGHT) return false;

  const floor = world.getTerrainBlockId(x, y - 1, z);

  if (floor == null || !isSolidBlockId(floor)) return false;

  // Stepping down requires clearance at the previous head height too.
  if (!hasClearance(world, x, y, z, Math.max(0, -delta))) {
    return false;
  }

  // Stepping up requires clearance above the current head.
  if (delta > 0) {
    return clearCell(world, current.x, current.y + 2, current.z);
  }

  return true;
}

function reconstruct(node) {
  const path = [];

  while (node?.parent) {
    path.push({ x: node.x, y: node.y, z: node.z });
    node = node.parent;
  }

  path.reverse();
  return path;
}

function takeLowestCost(open) {
  let bestIndex = 0;

  for (let index = 1; index < open.length; index++) {
    const candidate = open[index];
    const best = open[bestIndex];

    if (
      candidate.f < best.f ||
      (candidate.f === best.f && candidate.h < best.h)
    ) {
      bestIndex = index;
    }
  }

  const node = open[bestIndex];
  const tail = open.pop();

  if (bestIndex < open.length) open[bestIndex] = tail;

  return node;
}

export function findVoxelPath(
  world,
  from,
  to,
  { maxNodes = 160, stopDistance = 1.5, maxStep = 1 } = {}
) {
  if (typeof world?.getTerrainBlockId !== 'function') return [];
  if (!validPosition(from) || !validPosition(to)) return [];

  const budget = boundedInteger(
    maxNodes,
    1,
    MAX_NODE_EXPANSIONS,
    MAX_NODE_EXPANSIONS
  );

  const radius = Number.isFinite(stopDistance)
    ? Math.max(0, stopDistance)
    : 1.5;

  const stepHeight = boundedInteger(
    maxStep,
    0,
    MAX_STEP_HEIGHT,
    MAX_STEP_HEIGHT
  );

  const cell = standableStart(world, from);

  // In particular, never expand through an unloaded start into a loaded
  // neighboring chunk.
  if (!cell) return [];

  if (distance(from, to) <= radius) return [];

  const start = {
    ...cell,
    g: 0,
    parent: null
  };

  start.h = distance(start, to);
  start.f = start.h;
  start.key = keyOf(start.x, start.y, start.z);

  if (start.h <= radius) return [];

  const open = [start];
  const bestCosts = new Map([[start.key, 0]]);
  const closed = new Set();

  let closest = start;
  let expanded = 0;

  // These are the only possible vertical transitions, regardless of the
  // values supplied by a caller.
  const offsets = stepHeight === 0 ? [0] : [0, 1, -1];

  while (open.length > 0 && expanded < budget) {
    const current = takeLowestCost(open);

    if (closed.has(current.key)) continue;
    if (current.g !== bestCosts.get(current.key)) continue;

    closed.add(current.key);
    expanded++;

    if (current.h <= radius) return reconstruct(current);

    // A partial path ends at a settled node, not at an unexpanded frontier
    // node. A one-node budget therefore settles just the starting cell.
    if (
      current.h < closest.h ||
      (current.h === closest.h && current.g < closest.g)
    ) {
      closest = current;
    }

    for (const [dx, dz] of DIRECTIONS) {
      const x = current.x + dx;
      const z = current.z + dz;

      if (!Number.isSafeInteger(x) || !Number.isSafeInteger(z)) continue;

      for (const dy of offsets) {
        const y = current.y + dy;

        if (!validCell(x, y, z)) continue;

        const key = keyOf(x, y, z);

        if (closed.has(key)) continue;

        const g = current.g + Math.hypot(1, dy);
        const previousCost = bestCosts.get(key);

        if (previousCost !== undefined && g >= previousCost) continue;
        if (!canTraverse(world, current, x, y, z)) continue;

        const h = Math.hypot(x - to.x, y - to.y, z - to.z);

        const node = {
          x,
          y,
          z,
          key,
          g,
          h,
          f: g + h,
          parent: current
        };

        bestCosts.set(key, g);
        open.push(node);

        // Exact arrival needs no additional expansion.
        if (h === 0) return reconstruct(node);
      }
    }
  }

  return reconstruct(closest);
}
