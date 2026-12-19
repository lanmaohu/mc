const BED_DIRECTION_OFFSETS = [
  { x: 1, z: 0 },
  { x: 0, z: 1 },
  { x: -1, z: 0 },
  { x: 0, z: -1 }
];

function isSafeCoordinate(value) {
  return Number.isSafeInteger(value);
}

function invalidBedInspection() {
  return { supported: false, sand: false, covered: false };
}

function isValidBedCell(cell) {
  return Boolean(
    cell &&
      typeof cell === 'object' &&
      isSafeCoordinate(cell.x) &&
      isSafeCoordinate(cell.y) &&
      isSafeCoordinate(cell.z)
  );
}

function isValidBlockId(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export function bedCells(x, y, z, direction) {
  if (
    !isSafeCoordinate(x) ||
    !isSafeCoordinate(y) ||
    !isSafeCoordinate(z) ||
    !Number.isSafeInteger(direction) ||
    direction < 0 ||
    direction >= BED_DIRECTION_OFFSETS.length
  ) {
    return [];
  }

  const offset = BED_DIRECTION_OFFSETS[direction];
  const headX = x + offset.x;
  const headZ = z + offset.z;
  if (!isSafeCoordinate(headX) || !isSafeCoordinate(headZ)) return [];

  return [
    { x: headX, y, z: headZ },
    { x, y, z }
  ];
}

export function inspectBed(cells, blockAt, classifiers) {
  if (
    !Array.isArray(cells) ||
    cells.length !== 2 ||
    !cells.every(isValidBedCell) ||
    (cells[0].x === cells[1].x &&
      cells[0].y === cells[1].y &&
      cells[0].z === cells[1].z) ||
    typeof blockAt !== 'function' ||
    !classifiers ||
    typeof classifiers !== 'object' ||
    typeof classifiers.isSolid !== 'function' ||
    typeof classifiers.isSand !== 'function'
  ) {
    return invalidBedInspection();
  }

  const belowCells = cells.map((cell) => ({
    x: cell.x,
    y: cell.y - 1,
    z: cell.z
  }));
  const aboveCells = cells.map((cell) => ({
    x: cell.x,
    y: cell.y + 1,
    z: cell.z
  }));
  if (
    !belowCells.every(isValidBedCell) ||
    !aboveCells.every(isValidBedCell)
  ) {
    return invalidBedInspection();
  }

  try {
    const belowIds = belowCells.map(({ x, y, z }) => blockAt(x, y, z));
    const aboveIds = aboveCells.map(({ x, y, z }) => blockAt(x, y, z));
    if (![...belowIds, ...aboveIds].every(isValidBlockId)) {
      return invalidBedInspection();
    }

    const supportChecks = belowIds.map((id) =>
      Boolean(classifiers.isSolid(id))
    );
    const sandChecks = belowIds.map((id) =>
      Boolean(classifiers.isSand(id))
    );
    const coverChecks = aboveIds.map((id) =>
      Boolean(classifiers.isSolid(id))
    );

    return {
      supported: supportChecks.every(Boolean),
      sand: sandChecks.some(Boolean),
      covered: coverChecks.some(Boolean)
    };
  } catch {
    return invalidBedInspection();
  }
}

export function bedSleepDecision(state) {
  const {
    night,
    available,
    supported,
    sand,
    covered
  } = state && typeof state === 'object' ? state : {};

  if (!night) return 'day';
  if (!available || !supported) return 'unavailable';
  if (sand) return 'explode';
  if (covered) return 'trapped';
  return 'sleep';
}

export function claimBed(owner, actor) {
  const ownerIsAbsent = owner === null || owner === undefined;
  return ownerIsAbsent && typeof actor === 'string' && actor.length > 0
    ? actor
    : owner;
}

export function sleepDawnDue(state) {
  if (!state || typeof state !== 'object') return false;

  const {
    now,
    startedAt,
    isNight,
    nightDay,
    currentDay,
    eligible
  } = state;

  if (!eligible || !isNight) return false;
  if (
    nightDay === null ||
    nightDay === undefined ||
    currentDay === null ||
    currentDay === undefined ||
    nightDay !== currentDay
  ) {
    return false;
  }
  if (!Number.isFinite(now) || !Number.isFinite(startedAt)) return false;

  const elapsed = now - startedAt;
  return Number.isFinite(elapsed) && elapsed >= 3000;
}
