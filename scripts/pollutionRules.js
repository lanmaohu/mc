import { MIN_BUILD_Y } from './worldBounds.js';
import { PEACH_CANOPY } from './wildland.js';
export const POLLUTION_BLOCK_ID = 21;
export const POLLUTION_DELAY_MS = 1000;
export const POLLUTION_CHANCES = Object.freeze([0.50, 0.25, 0.15, 0.10, 0.05, 0]);

const ELIGIBLE_BLOCK_IDS = new Set([1, 2, 3, 6, 7, 8, 10, 11, 12, 14, ...PEACH_CANOPY]);
const DIRECTIONS = [
  { x: -1, y: 0, z: 0 },
  { x: 1, y: 0, z: 0 },
  { x: 0, y: -1, z: 0 },
  { x: 0, y: 1, z: 0 },
  { x: 0, y: 0, z: -1 },
  { x: 0, y: 0, z: 1 }
];

function emptyResult() {
  return { edits: [], next: null };
}

function cellKey(x, y, z) {
  return `${x},${y},${z}`;
}

function isSafeCoordinate(value) {
  return Number.isSafeInteger(value);
}

function isSameCell(a, b) {
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

function manhattanCells(position, radius) {
  const cells = [{ ...position }];
  for (let distance = 1; distance <= radius; distance++) {
    const shell = [];
    for (let dy = -distance; dy <= distance; dy++) {
      for (let dx = -distance; dx <= distance; dx++) {
        for (let dz = -distance; dz <= distance; dz++) {
          if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) !== distance) continue;
          shell.push({
            x: position.x + dx,
            y: position.y + dy,
            z: position.z + dz
          });
        }
      }
    }
    shell.sort((a, b) => a.y - b.y || a.x - b.x || a.z - b.z);
    cells.push(...shell);
  }
  return cells;
}

function isEligibleBlockId(blockId) {
  return ELIGIBLE_BLOCK_IDS.has(blockId);
}

function randomValue(random) {
  const value = random();
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export function isPollutionPosition(position = {}) {
  if (!position) return false;
  const { x, y, z } = position;
  return (
    isSafeCoordinate(x) &&
    isSafeCoordinate(y) &&
    isSafeCoordinate(z) &&
    Math.abs(x) <= Number.MAX_SAFE_INTEGER - 2 && Math.abs(z) <= Number.MAX_SAFE_INTEGER - 2 &&
    y >= MIN_BUILD_Y &&
    y <= 31
  );
}

export function pollutionReadCells(job) {
  if (!job || !isPollutionPosition(job.position)) return [];
  if (!Number.isSafeInteger(job.round) || job.round < 0 || job.round > 5) return [];

  return manhattanCells(job.position, job.round === 0 ? 2 : 1).filter(isPollutionPosition);
}

function randomItem(items, random) {
  if (items.length < 2) return items[0] ?? null;
  return items[Math.min(items.length - 1, Math.floor(randomValue(random) * items.length))];
}

function findInitialCenter(source, ids, area, random) {
  let best = [];
  let maxArea = 0;
  for (const direction of DIRECTIONS) {
    const cell = { x: source.x + direction.x, y: source.y + direction.y, z: source.z + direction.z };
    if (!isPollutionPosition(cell) || !isEligibleBlockId(ids.get(cellKey(cell.x, cell.y, cell.z)))) continue;
    const size = area(cell.x, cell.y, cell.z);
    if (!Number.isFinite(size) || size <= 0 || size < maxArea) continue;
    if (size > maxArea) best = [];
    maxArea = size;
    best.push(cell);
  }
  return randomItem(best, random);
}

function eligibleChanges(center, source, templateId, ids) {
  const changes = [];
  for (const direction of DIRECTIONS) {
    const cell = { x: center.x + direction.x, y: center.y + direction.y, z: center.z + direction.z };
    if (!isPollutionPosition(cell) || isSameCell(cell, source)) continue;
    const id = ids.get(cellKey(cell.x, cell.y, cell.z));
    if (isEligibleBlockId(id) && id !== templateId) changes.push({ ...cell, blockId: templateId });
  }
  return changes;
}

export function planPollutionStep(job, read, random, area = () => 1) {
  if (
    !job ||
    !isPollutionPosition(job.position) ||
    !Number.isSafeInteger(job.round) ||
    job.round < 0 ||
    job.round > 5 ||
    typeof read !== 'function' ||
    typeof random !== 'function'
  ) {
    return emptyResult();
  }

  const isInitial = job.round === 0;
  if (
    (isInitial && job.templateId !== null) ||
    (!isInitial && !isEligibleBlockId(job.templateId))
  ) {
    return emptyResult();
  }

  const ids = new Map();
  for (const cell of pollutionReadCells(job)) {
    ids.set(cellKey(cell.x, cell.y, cell.z), read(cell.x, cell.y, cell.z));
  }

  const source = { ...job.position };
  if (ids.get(cellKey(source.x, source.y, source.z)) !== POLLUTION_BLOCK_ID) {
    return emptyResult();
  }

  let center = source;
  let templateId = job.templateId;

  if (isInitial) {
    center = findInitialCenter(source, ids, area, random);
    if (!center) return emptyResult();
    templateId = ids.get(cellKey(center.x, center.y, center.z));
  }

  const edits = [{ ...source, blockId: templateId }];
  const changes = eligibleChanges(center, source, templateId, ids);
  edits.push(...changes);

  if (changes.length === 0) return { edits, next: null };

  const chance = POLLUTION_CHANCES[job.round];
  if (chance > 0 && randomValue(random) < chance) {
    const changed = randomItem(changes, random);
    changed.blockId = POLLUTION_BLOCK_ID;
    return {
      edits,
      next: {
        position: { x: changed.x, y: changed.y, z: changed.z },
        templateId,
        round: job.round + 1
      }
    };
  }

  return { edits, next: null };
}
