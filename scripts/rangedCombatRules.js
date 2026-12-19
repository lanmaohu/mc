export const BOW_SLOT = 10;
export const BOW_CHARGE_MS = 1000;
export const BOW_DAMAGE = 20;
export const BOW_RANGE = 24;
export const BOW_SPEED = 26;
export const BOW_GRAVITY = 6;

const AXES = ['x', 'y', 'z'];

function normalizeZero(value) {
  return value === 0 ? 0 : value;
}

function isFiniteVector(vector) {
  return vector !== null
    && typeof vector === 'object'
    && AXES.every((axis) => Number.isFinite(vector[axis]));
}

function readTargets(targets) {
  if (!Array.isArray(targets)) return null;

  const validTargets = [];
  for (const target of targets) {
    if (target === null
      || typeof target !== 'object'
      || target.id === null
      || target.id === undefined
      || !isFiniteVector(target.min)
      || !isFiniteVector(target.max)) {
      return null;
    }

    if (AXES.some((axis) => target.min[axis] > target.max[axis])) {
      return null;
    }

    validTargets.push(target);
  }
  return validTargets;
}

function segmentDelta(from, to) {
  const delta = {
    x: to.x - from.x,
    y: to.y - from.y,
    z: to.z - from.z
  };
  return AXES.every((axis) => Number.isFinite(delta[axis])) ? delta : null;
}

// Voxel cells are centered on integer coordinates. At an exact cell face,
// start in the cell the ray enters so the traversal has a positive exit time.
function startingCell(position, direction) {
  if (direction > 0) return normalizeZero(Math.floor(position + 0.5));
  if (direction < 0) return normalizeZero(Math.ceil(position - 0.5));
  return normalizeZero(Math.floor(position + 0.5));
}

function crossingTime(position, direction, cell, step) {
  if (step === 0) return Infinity;
  const boundary = cell + step * 0.5;
  return (boundary - position) / direction;
}

function traceBlocks(from, delta, solidAt, limit) {
  const cell = AXES.map((axis) => startingCell(from[axis], delta[axis]));
  const step = AXES.map((axis) => Math.sign(delta[axis]));
  const next = AXES.map((axis, index) =>
    crossingTime(from[axis], delta[axis], cell[index], step[index])
  );

  if (solidAt(cell[0], cell[1], cell[2])) {
    return { x: cell[0], y: cell[1], z: cell[2], t: 0 };
  }

  let entry = 0;
  while (true) {
    const crossing = Math.min(next[0], next[1], next[2]);
    if (!(crossing >= 0 && crossing <= limit)) return null;

    let moved = false;
    for (let index = 0; index < AXES.length; index += 1) {
      if (next[index] !== crossing) continue;

      const advanced = cell[index] + step[index];
      // Large coordinates can lose unit precision. Refuse to spin in place.
      if (advanced === cell[index]) return null;
      cell[index] = normalizeZero(advanced);
      next[index] = crossingTime(
        from[AXES[index]],
        delta[AXES[index]],
        cell[index],
        step[index]
      );
      moved = true;
    }

    if (!moved) return null;
    entry = normalizeZero(crossing);
    if (solidAt(cell[0], cell[1], cell[2])) {
      return { x: cell[0], y: cell[1], z: cell[2], t: entry };
    }
  }
}

function targetEntryTime(from, delta, target) {
  let entry = 0;
  let exit = 1;

  for (const axis of AXES) {
    const origin = from[axis];
    const direction = delta[axis];
    const minimum = target.min[axis];
    const maximum = target.max[axis];

    if (direction === 0) {
      if (origin < minimum || origin > maximum) return null;
      continue;
    }

    let near = (minimum - origin) / direction;
    let far = (maximum - origin) / direction;
    if (near > far) [near, far] = [far, near];

    entry = Math.max(entry, near);
    exit = Math.min(exit, far);
    if (entry > exit) return null;
  }

  return normalizeZero(entry);
}

function nearestTarget(from, delta, targets) {
  let nearest = null;
  for (const target of targets) {
    const t = targetEntryTime(from, delta, target);
    if (t === null || (nearest !== null && t >= nearest.t)) continue;
    nearest = { id: target.id, t };
  }
  return nearest;
}

export function scoreTransfer(balance) {
  if (!Number.isSafeInteger(balance) || balance < 0) return 0;
  return Math.floor(balance / 10);
}

export function bowShotReady(startedAt, lastShotAt, now) {
  if (!Number.isFinite(startedAt)
    || !Number.isFinite(now)
    || (lastShotAt !== null && !Number.isFinite(lastShotAt))) {
    return false;
  }

  if (now - startedAt < BOW_CHARGE_MS) return false;
  return lastShotAt === null || now - lastShotAt >= BOW_CHARGE_MS;
}

export function consumeArrow(count) {
  if (!Number.isSafeInteger(count) || count <= 0) return null;
  return count - 1;
}

export function sweepImpact(from, to, targets, solidAt) {
  if (!isFiniteVector(from)
    || !isFiniteVector(to)
    || typeof solidAt !== 'function') {
    return null;
  }

  const validTargets = readTargets(targets);
  if (validTargets === null) return null;

  const delta = segmentDelta(from, to);
  if (delta === null
    || (delta.x === 0 && delta.y === 0 && delta.z === 0)) {
    return null;
  }

  const target = nearestTarget(from, delta, validTargets);
  const limit = target === null ? 1 : target.t;
  const block = traceBlocks(from, delta, solidAt, limit);

  if (block !== null) {
    return { kind: 'block', x: block.x, y: block.y, z: block.z, t: block.t };
  }
  if (target !== null) {
    return { kind: 'target', id: target.id, t: target.t };
  }
  return null;
}
