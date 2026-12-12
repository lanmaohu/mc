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
      position.y >= 1 &&
      position.y + 1 < height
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

export function getDoorPlacement(getBlockId, position, height, overlaps = () => false) {
  if (
    typeof getBlockId !== 'function' ||
    typeof overlaps !== 'function' ||
    !isValidDoorPosition(position, height)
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
    if (counterpartY < 1 || counterpartY >= height) {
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

  while (bottom - 1 >= 1) {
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
