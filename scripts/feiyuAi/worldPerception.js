import {
  HARVEST_BLOCK_TO_RESOURCE,
  SCAN_RADII,
  EXPLORE_MAX_RADIUS,
  canAutoHarvestCell,
  isExposedToAir
} from './harvestRules.js';

const VEIN_RESOURCES = new Set(['stone', 'coal', 'iron']);

const PROTECTION_FLAGS = Object.freeze([
  'hasPlayerEdit',
  'inHome',
  'inWonder',
  'inCastle',
  'inLandmark',
  'inSnow',
  'inArena',
  'spawnProtected'
]);

let columnOffsets;

// A single-use iterator may be shared by multiple scan pages and by
// target revalidation. Keep its snapshot only as long as it is reachable.
const iteratorSnapshots = new WeakMap();

function snapshotIterable(values) {
  if (Array.isArray(values)) return values;
  if (!values) return [];

  // Reusable collections such as Sets can change between ticks.
  if (typeof values.next !== 'function') return [...values];

  if (!iteratorSnapshots.has(values)) {
    iteratorSnapshots.set(values, [...values]);
  }

  return iteratorSnapshots.get(values);
}

export function snapshotHarvestGuards(env) {
  return {
    wonders: snapshotIterable(env.wonders),
    players: snapshotIterable(env.players),
    dangers: snapshotIterable(env.dangers)
  };
}

function cellKey(cell) {
  return `${cell.x},${cell.y},${cell.z}`;
}

function validPosition(pos) {
  return (
    Number.isFinite(pos?.x) &&
    Number.isFinite(pos?.y) &&
    Number.isFinite(pos?.z)
  );
}

function distanceSquared(a, b) {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  const dy = Number.isFinite(a.y) && Number.isFinite(b.y)
    ? a.y - b.y
    : 0;

  return dx * dx + dy * dy + dz * dz;
}

export function compareHarvestCandidates(a, b) {
  return a.score - b.score ||
    a.dist - b.dist ||
    a.x - b.x ||
    a.y - b.y ||
    a.z - b.z;
}

// Rounding the origin can shift a column by up to sqrt(0.5) blocks.
// Enumerate a padded disk and test exact membership against the live origin.
function getColumnOffsets() {
  if (columnOffsets) return columnOffsets;

  const offsets = [];
  const limit = Math.ceil(EXPLORE_MAX_RADIUS) + 1;

  for (let dx = -limit; dx <= limit; dx++) {
    for (let dz = -limit; dz <= limit; dz++) {
      const d2 = dx * dx + dz * dz;

      if (d2 <= limit * limit) {
        offsets.push({ dx, dz, d2 });
      }
    }
  }

  offsets.sort((a, b) =>
    a.d2 - b.d2 || a.dx - b.dx || a.dz - b.dz
  );

  columnOffsets = offsets;
  return columnOffsets;
}

function normalizeRadii(radii) {
  const normalized = new Set();

  for (const radius of radii) {
    if (Number.isFinite(radius) && radius >= 0) {
      normalized.add(Math.min(EXPLORE_MAX_RADIUS, radius));
    }
  }

  return [...normalized].sort((a, b) => a - b);
}

function verticalLevels(originY, worldHeight) {
  const low = Math.max(1, Math.ceil(originY - 6));
  const high = Math.min(
    Math.floor(worldHeight - 1),
    Math.floor(originY + 10)
  );

  if (
    !Number.isSafeInteger(low) ||
    !Number.isSafeInteger(high) ||
    high < low
  ) {
    return [];
  }

  const levels = [];

  for (let y = low; y <= high; y++) {
    levels.push(y);
  }

  // A bounded scan should inspect levels near Feiyu's feet first.
  levels.sort((a, b) =>
    Math.abs(a - originY) - Math.abs(b - originY) || a - b
  );

  return levels;
}

function isVeinContinuation(cell, anchor) {
  return validPosition(anchor) && (
    Math.abs(cell.x - anchor.x) +
    Math.abs(cell.y - anchor.y) +
    Math.abs(cell.z - anchor.z)
  ) <= 2;
}

// Resolve environment callbacks into the plain flags consumed by the
// shared client/server rules. The gather executor also uses this helper
// when revalidating a previously selected cell.
export function harvestCellContext(env, cell, guards = env) {
  const { x, y, z, blockId, resource } = cell;

  const context = {
    x,
    y,
    z,
    blockId,
    resource,
    worldHeight: env.worldHeight,
    spawn: env.spawn,
    wonders: guards.wonders,
    players: guards.players
  };

  for (const key of PROTECTION_FLAGS) {
    context[key] = typeof env[key] === 'function'
      ? env[key](x, y, z)
      : env[key];
  }

  return context;
}

export function buildExploreAnchors(
  origin,
  maxRadius = EXPLORE_MAX_RADIUS,
  step = 16
) {
  if (!Number.isFinite(origin?.x) || !Number.isFinite(origin?.z)) {
    return [];
  }

  const limit = Number.isFinite(maxRadius)
    ? Math.min(EXPLORE_MAX_RADIUS, Math.max(0, Math.floor(maxRadius)))
    : EXPLORE_MAX_RADIUS;

  const stride = Number.isFinite(step) && step > 0
    ? Math.max(1, Math.floor(step))
    : 16;

  const anchors = [];
  const visited = new Set();

  // One clockwise revolution per ring. Diagonal offsets are rounded
  // inward so even the outermost waypoint remains inside the disk.
  for (let radius = Math.min(stride, limit); radius > 0;) {
    const d = Math.floor(radius / Math.SQRT2);

    const offsets = [
      [radius, 0],
      [d, d],
      [0, radius],
      [-d, d],
      [-radius, 0],
      [-d, -d],
      [0, -radius],
      [d, -d]
    ];

    for (const [dx, dz] of offsets) {
      if (dx === 0 && dz === 0) continue;

      const key = `${dx},${dz}`;
      if (visited.has(key)) continue;

      visited.add(key);
      anchors.push({ x: origin.x + dx, z: origin.z + dz });
    }

    if (radius === limit) break;
    radius = Math.min(limit, radius + stride);
  }

  return anchors;
}

export class WorldPerception {
  constructor({
    now = () => Date.now(),
    failureCooldownMs = 30000,
    dangerRadius = 7,
    dangerCooldownMs = 15000
  } = {}) {
    this.now = now;
    this.failureCooldownMs = Math.max(0, failureCooldownMs);
    this.dangerRadius = Math.max(0, dangerRadius);
    this.dangerCooldownMs = Math.max(0, dangerCooldownMs);

    this.failedCells = new Map();
    this.dangerSpots = new Map();
  }

  markFailed(cell, reason = 'failed') {
    if (!validPosition(cell)) return;

    this.failedCells.set(cellKey(cell), {
      reason,
      expiresAt: this.now() + this.failureCooldownMs
    });
  }

  isCoolingDown(cell) {
    if (!validPosition(cell)) return false;

    const key = cellKey(cell);
    const entry = this.failedCells.get(key);

    if (!entry) return false;

    if (entry.expiresAt <= this.now()) {
      this.failedCells.delete(key);
      return false;
    }

    return true;
  }

  markDanger(pos) {
    if (!Number.isFinite(pos?.x) || !Number.isFinite(pos?.z)) {
      return;
    }

    const spot = {
      x: pos.x,
      y: pos.y,
      z: pos.z,
      expiresAt: this.now() + this.dangerCooldownMs
    };

    this.dangerSpots.set(cellKey(spot), spot);
  }

  isNearDanger(pos, dangers = [], from = null) {
    if (!Number.isFinite(pos?.x) || !Number.isFinite(pos?.z)) {
      return false;
    }

    const radiusSquared = this.dangerRadius * this.dangerRadius;

    // A movement step may leave a danger zone gradually, but must not
    // enter another zone or move closer to a danger already surrounding it.
    const unsafe = spot => {
      const nextDistance = distanceSquared(pos, spot);

      return nextDistance <= radiusSquared && (
        !from || nextDistance <= distanceSquared(from, spot)
      );
    };

    if (this.dangerSpots.size > 0) {
      const now = this.now();

      for (const [key, spot] of this.dangerSpots) {
        if (spot.expiresAt <= now) {
          this.dangerSpots.delete(key);
          continue;
        }

        if (unsafe(spot)) {
          return true;
        }
      }
    }

    for (const danger of dangers ?? []) {
      const spot = danger?.pos ?? danger?.position ?? danger;

      if (
        Number.isFinite(spot?.x) &&
        Number.isFinite(spot?.z) &&
        unsafe(spot)
      ) {
        return true;
      }
    }

    return false;
  }

  isSegmentDangerous(from, to, dangers = []) {
    const live = snapshotIterable(dangers);

    if (this.dangerSpots.size === 0 && live.length === 0) return false;

    const steps = Math.max(
      1,
      Math.ceil(Math.sqrt(distanceSquared(from, to)))
    );

    // Compare each sample with its predecessor so an existing danger
    // zone can be exited gradually without allowing entry into another.
    let previous = from;

    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const sample = i === steps ? to : {
        x: from.x + (to.x - from.x) * t,
        y: from.y + (to.y - from.y) * t,
        z: from.z + (to.z - from.z) * t
      };

      if (this.isNearDanger(sample, live, previous)) return true;
      previous = sample;
    }

    return false;
  }

  clearExpired() {
    const now = this.now();

    for (const [key, entry] of this.failedCells) {
      if (entry.expiresAt <= now) this.failedCells.delete(key);
    }

    for (const [key, entry] of this.dangerSpots) {
      if (entry.expiresAt <= now) this.dangerSpots.delete(key);
    }
  }

  scanForResource(env, origin, resource, opts = {}) {
    this.clearExpired();

    const candidates = [];
    const radii = normalizeRadii(opts.radii ?? SCAN_RADII);
    const worldHeight = env?.worldHeight ?? 32;
    const empty = {
      candidates,
      scannedRadius: 0,
      exhausted: true,
      done: true,
      nextCursor: null,
      checks: 0
    };

    if (
      typeof env?.getBlockId !== 'function' ||
      !validPosition(origin) ||
      !resource ||
      radii.length === 0 ||
      !Number.isFinite(worldHeight)
    ) {
      return empty;
    }

    const centerX = Math.round(origin.x);
    const centerZ = Math.round(origin.z);
    const levels = verticalLevels(origin.y, worldHeight);

    if (
      !Number.isSafeInteger(centerX) ||
      !Number.isSafeInteger(centerZ) ||
      levels.length === 0
    ) {
      return empty;
    }

    const singleRadius = Number.isFinite(opts.radiusIndex);

    const startIndex = singleRadius
      ? Math.max(0, Math.min(
          radii.length - 1,
          Math.floor(opts.radiusIndex)
        ))
      : 0;

    const maxChecks = Number.isFinite(opts.maxChecks)
      ? Math.max(0, Math.floor(opts.maxChecks))
      : Infinity;

    const offsets = getColumnOffsets();
    const veinAnchor = opts.veinAnchor ?? env.veinAnchor;
    const preferVein = VEIN_RESOURCES.has(resource);
    const exploreOrigin = opts.exploreOrigin;
    const guards = opts.guards ?? snapshotHarvestGuards(env);
    const cursor = opts.cursor;

    // A cursor belongs to one fixed origin, resource and set of radii.
    // Padded offset ranges overlap, but their exact scan annuli do not.
    let radiusIndex = cursor?.radiusIndex ?? startIndex;
    let columnIndex = cursor?.columnIndex ?? 0;
    let levelIndex = cursor?.levelIndex ?? 0;
    let partial = cursor?.partial ?? null;
    const previouslyFound = cursor?.found ?? false;

    let checks = 0;
    let truncated = false;
    let scannedRadius = 0;

    // Exposure queries count against the same budget as cell reads.
    const read = (x, y, z) => {
      if (checks >= maxChecks) {
        truncated = true;
        return null;
      }

      checks++;
      return env.getBlockId(x, y, z);
    };

    scan:
    for (; radiusIndex < radii.length; radiusIndex++) {
      const radius = radii[radiusIndex];
      const radiusSquared = radius * radius;
      const paddedSquared = (Math.ceil(radius) + 1) ** 2;
      const innerSquared = radiusIndex > startIndex
        ? radii[radiusIndex - 1] ** 2
        : -1;
      scannedRadius = radius;

      for (;
        columnIndex < offsets.length &&
        offsets[columnIndex].d2 <= paddedSquared;
        columnIndex++
      ) {
        const { dx, dz } = offsets[columnIndex];
        const x = centerX + dx;
        const z = centerZ + dz;

        if (!Number.isSafeInteger(x) || !Number.isSafeInteger(z)) {
          continue;
        }

        const d2 = (x - origin.x) ** 2 + (z - origin.z) ** 2;

        if (d2 > radiusSquared || d2 <= innerSquared) continue;

        // Moving the scan center during exploration must not extend
        // the task's original exploration boundary.
        if (
          exploreOrigin &&
          Math.hypot(x - exploreOrigin.x, z - exploreOrigin.z) >
            EXPLORE_MAX_RADIUS
        ) {
          continue;
        }

        for (; levelIndex < levels.length; levelIndex++) {
          if (checks >= maxChecks) {
            truncated = true;
            break scan;
          }

          const y = levels[levelIndex];
          const saved = partial;
          partial = null;

          const blockId = saved?.blockId ?? read(x, y, z);

          if (
            blockId == null ||
            HARVEST_BLOCK_TO_RESOURCE[blockId] !== resource
          ) {
            continue;
          }

          const cell = { x, y, z, blockId, resource };

          if (this.isCoolingDown(cell)) continue;
          if (this.isNearDanger(cell, guards.dangers)) continue;

          // A page may end between the block read and any of its five
          // exposure reads. Replay that prefix without charging it twice.
          const faces = saved ? saved.faces.slice() : [];
          let faceIndex = 0;

          const exposed = isExposedToAir((fx, fy, fz) => {
            if (faceIndex < faces.length) return faces[faceIndex++];

            const id = read(fx, fy, fz);
            if (!truncated) faces[faceIndex++] = id;
            return id;
          }, x, y, z);

          if (truncated) {
            partial = { blockId, faces };
            break scan;
          }

          if (!exposed) continue;
          if (env.isProtectedCell?.(x, y, z)) continue;

          const context = harvestCellContext(env, cell, guards);

          if (!canAutoHarvestCell(context).ok) continue;

          const dist = Math.sqrt(distanceSquared(cell, origin));

          // Lower scores are better. A confirmed neighboring ore face
          // takes precedence over isolated blocks in the same scan.
          const continuation = preferVein &&
            isVeinContinuation(cell, veinAnchor);

          const score = dist - (
            continuation ? EXPLORE_MAX_RADIUS + 1 : 0
          );

          candidates.push({ ...cell, score, dist });
        }

        levelIndex = 0;
      }

      if (previouslyFound || candidates.length > 0 || singleRadius) break;

      // Reconsider the padded boundary on the next radius. Columns
      // already read are excluded by the exact inner-distance check.
      const rewindSquared = Math.max(0, radius - 1) ** 2;

      while (
        columnIndex > 0 &&
        offsets[columnIndex - 1].d2 >= rewindSquared
      ) {
        columnIndex--;
      }
    }

    candidates.sort(compareHarvestCandidates);

    const found = previouslyFound || candidates.length > 0;

    return {
      candidates,
      scannedRadius,
      checks,
      done: !truncated,
      nextCursor: truncated
        ? { radiusIndex, columnIndex, levelIndex, partial, found }
        : null,
      exhausted: (
        !found &&
        !truncated &&
        scannedRadius === radii[radii.length - 1]
      )
    };
  }

  buildExploreAnchors(
    origin,
    maxRadius = EXPLORE_MAX_RADIUS,
    step = 16
  ) {
    return buildExploreAnchors(origin, maxRadius, step);
  }
}
