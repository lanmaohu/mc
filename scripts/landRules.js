export const LAND_COST = { tree: 8, stone: 4, iron: 1 };
export const LAND_ITEMS = ['tree', 'stone', 'dirt', 'sand', 'coal', 'iron'];

const LAND_RADIUS = 10;
const RESERVED_RADIUS = 11;
const MIN_LAND_GAP = 22;
const MAX_STOCK = 99;
const TRANSFER_SIZES = new Set([1, 10]);

function isPoint(value) {
  return value !== null
    && typeof value === 'object'
    && Number.isSafeInteger(value.x)
    && Number.isSafeInteger(value.z);
}

function isItemCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function isStockCount(value) {
  return isItemCount(value) && value <= MAX_STOCK;
}

function isOwner(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function itemCount(container, key) {
  const value = container[key];
  return value === undefined ? 0 : value;
}

export function landContains(land, cell) {
  if (!isPoint(land) || !isPoint(cell)) return false;

  return Math.abs(cell.x - land.x) <= LAND_RADIUS
    && Math.abs(cell.z - land.z) <= LAND_RADIUS;
}

export function landConflict(a, b) {
  if (!isPoint(a) || !isPoint(b)) return false;

  return Math.abs(a.x - b.x) < MIN_LAND_GAP
    && Math.abs(a.z - b.z) < MIN_LAND_GAP;
}

export function landReserved(center, reserved) {
  if (!isPoint(center) || typeof reserved !== 'function') return false;

  for (let dx = -RESERVED_RADIUS; dx <= RESERVED_RADIUS; dx++) {
    for (let dz = -RESERVED_RADIUS; dz <= RESERVED_RADIUS; dz++) {
      if (reserved(center.x + dx, center.z + dz)) return true;
    }
  }

  return false;
}

export function canBuild(land, owner) {
  if (land === null) return true;
  if (land === undefined || typeof land !== 'object' || Array.isArray(land)) return false;
  if (!isOwner(land.owner) || !Array.isArray(land.members)) return false;
  if (land.members.some((member) => !isOwner(member))) return false;
  if (!isOwner(owner)) return false;

  return owner === land.owner || land.members.includes(owner);
}

export function canClaim(inventory) {
  if (
    inventory === null
    || typeof inventory !== 'object'
    || Array.isArray(inventory)
  ) {
    return false;
  }

  return Object.entries(LAND_COST).every(([key, cost]) => {
    const count = itemCount(inventory, key);
    return isItemCount(count) && count >= cost;
  });
}

export function canTransfer(inventory, box, key, amount) {
  if (
    inventory === null
    || typeof inventory !== 'object'
    || Array.isArray(inventory)
    || box === null
    || typeof box !== 'object'
    || Array.isArray(box)
    || !LAND_ITEMS.includes(key)
    || !Number.isSafeInteger(amount)
    || Math.abs(amount) === 0
    || !TRANSFER_SIZES.has(Math.abs(amount))
  ) {
    return false;
  }

  const carried = itemCount(inventory, key);
  const stocked = itemCount(box, key);
  if (!isItemCount(carried) || !isStockCount(stocked)) return false;

  if (amount > 0) {
    return carried >= amount && stocked + amount <= MAX_STOCK;
  }

  const size = -amount;
  return stocked >= size && Number.isSafeInteger(carried + size);
}
