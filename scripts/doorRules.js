import { MIN_BUILD_Y } from './worldBounds.js';
import { isSolidBlockId } from './voxelTerrain.js';
const DOOR_CLOSED = 17;
const DOOR_OPEN = 18;
export const ROOM_DOOR_DROP_MS = 180000;

export function isWithinDoorDropReach(position, drop) {
  return Math.hypot(position.x - drop.x, position.y - 0.95 - drop.y, position.z - drop.z) < 3.2;
}

export function readDoorCollected(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

function isSafeCoordinate(value) {
  return Number.isSafeInteger(value);
}

function isValidDoorPosition(position, height) {
  return Boolean(
    position &&
      isSafeCoordinate(position.x) &&
      isSafeCoordinate(position.y) &&
      isSafeCoordinate(position.z) &&
      isSafeCoordinate(height) &&
      position.y >= MIN_BUILD_Y &&
      position.y < height
  );
}

function cellAt(x, y, z, blockId) {
  return { x, y, z, blockId };
}

function overlapsCell(overlaps, cell) {
  if (overlaps.length >= 3) return Boolean(overlaps(cell.x, cell.y, cell.z));
  return Boolean(overlaps(cell));
}

export function isDoorBlock(blockId) {
  return blockId === DOOR_CLOSED || blockId === DOOR_OPEN;
}

// Inspect both jambs at both heights. In open space the door faces its builder.
export function doorAxis(read, { x, y, z }, aim = { x: 0, z: 1 }) {
  let score = 0;
  for (const level of [y, y + 1]) {
    for (const side of [-1, 1]) {
      const across = read(x + side, level, z);
      const along = read(x, level, z + side);
      if (isSolidBlockId(across) || isDoorBlock(across)) score++;
      if (isSolidBlockId(along) || isDoorBlock(along)) score--;
    }
  }
  if (score) return score > 0 ? 'x' : 'z';
  return Math.abs(aim.x) > Math.abs(aim.z) ? 'z' : 'x';
}

export function doorPose(axis, open) {
  // Both orientations rotate around the same corner, entirely inside one cell.
  return (axis === 'x') !== open
    ? { dx: 0, dz: -0.4, rotation: 0 }
    : { dx: -0.4, dz: 0, rotation: -Math.PI / 2 };
}

export function getDoorPlacement(getBlockId, position, height, overlaps = () => false) {
  if (
    typeof getBlockId !== 'function' ||
    typeof overlaps !== 'function' ||
    !isValidDoorPosition(position, height) || position.y + 1 >= height
  ) {
    return null;
  }

  const { x, y, z } = position;
  if (getBlockId(x, y, z) !== 0 || getBlockId(x, y + 1, z) !== 0) return null;

  const bottom = cellAt(x, y, z, DOOR_CLOSED);
  const top = cellAt(x, y + 1, z, DOOR_CLOSED);
  if (overlapsCell(overlaps, bottom) || overlapsCell(overlaps, top)) return null;
  return [bottom, top];
}

export function getDoorCells(getBlockId, getDoorBase, position, height) {
  if (
    typeof getBlockId !== 'function' ||
    typeof getDoorBase !== 'function' ||
    !isValidDoorPosition(position, height)
  ) {
    return [];
  }

  const { x, y, z } = position;
  const targetId = getBlockId(x, y, z);
  if (!isDoorBlock(targetId)) return [];

  const base = getDoorBase(x, y, z);
  if (base !== undefined) {
    if (!isSafeCoordinate(base) || (y !== base && y !== base + 1)) {
      return [cellAt(x, y, z, targetId)];
    }

    const counterpartY = y === base ? base + 1 : base;
    if (counterpartY < MIN_BUILD_Y || counterpartY >= height) {
      return [cellAt(x, y, z, targetId)];
    }

    const counterpartId = getBlockId(x, counterpartY, z);
    if (
      !isDoorBlock(counterpartId) ||
      getDoorBase(x, counterpartY, z) !== base
    ) {
      return [cellAt(x, y, z, targetId)];
    }

    const bottomId = y === base ? targetId : counterpartId;
    const topId = y === base ? counterpartId : targetId;
    return [cellAt(x, base, z, bottomId), cellAt(x, base + 1, z, topId)];
  }

  const ids = new Map([[y, targetId]]);
  let bottom = y;
  let top = y;

  while (bottom - 1 >= MIN_BUILD_Y) {
    const nextY = bottom - 1;
    const nextId = getBlockId(x, nextY, z);
    if (!isDoorBlock(nextId) || getDoorBase(x, nextY, z) !== undefined) break;
    ids.set(nextY, nextId);
    bottom = nextY;
  }

  while (top + 1 < height) {
    const nextY = top + 1;
    const nextId = getBlockId(x, nextY, z);
    if (!isDoorBlock(nextId) || getDoorBase(x, nextY, z) !== undefined) break;
    ids.set(nextY, nextId);
    top = nextY;
  }

  const pairBottom = bottom + Math.floor((y - bottom) / 2) * 2;
  if (pairBottom + 1 > top) {
    return [cellAt(x, y, z, targetId)];
  }

  return [
    cellAt(x, pairBottom, z, ids.get(pairBottom)),
    cellAt(x, pairBottom + 1, z, ids.get(pairBottom + 1))
  ];
}
