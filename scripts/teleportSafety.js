export function visibleTeammate(player) {
  return (
    player !== null &&
    player !== undefined &&
    player.isActive === true &&
    !player.isDead &&
    !player.isCrouching &&
    !player.isInvisible &&
    player.isLocatable !== false
  );
}

export function landingRisk(center, inArena, fuses) {
  const ids = new Set();

  for (const fuse of fuses) {
    const dx = fuse.x - center.x;
    const dy = fuse.y - center.y;
    const dz = fuse.z - center.z;
    if (dx * dx + dy * dy + dz * dz < 16) ids.add(String(fuse.id));
  }

  return {
    arena: Boolean(inArena),
    ids: [...ids].sort(),
  };
}

function sameNonEmptyString(left, right) {
  return (
    typeof left === 'string' &&
    left.length > 0 &&
    typeof right === 'string' &&
    right.length > 0 &&
    left === right
  );
}

function sameNumber(left, right) {
  return (
    typeof left === 'number' &&
    typeof right === 'number' &&
    left === right
  );
}

function sameCoordinates(left, right) {
  return (
    sameNumber(left.x, right.x) &&
    sameNumber(left.y, right.y) &&
    sameNumber(left.z, right.z)
  );
}

function riskIsSubset(afterRisk, beforeRisk) {
  if (
    !afterRisk ||
    !beforeRisk ||
    typeof afterRisk.arena !== 'boolean' ||
    typeof beforeRisk.arena !== 'boolean' ||
    !Array.isArray(afterRisk.ids) ||
    !Array.isArray(beforeRisk.ids) ||
    (afterRisk.arena && !beforeRisk.arena)
  ) {
    return false;
  }

  const beforeIds = new Set(beforeRisk.ids);
  return afterRisk.ids.every((id) => beforeIds.has(id));
}

export function canConfirmLanding(before, after, now) {
  if (!before || !after) return false;
  if (!sameNonEmptyString(before.target, after.target)) return false;
  if (!sameNonEmptyString(before.session, after.session)) return false;
  if (!sameCoordinates(before, after)) return false;
  if (!sameNumber(before.round, after.round)) return false;
  if (typeof now !== 'number' || typeof before.at !== 'number') return false;

  const elapsed = now - before.at;
  if (!(elapsed >= 0 && elapsed < 8000)) return false;
  return riskIsSubset(after.risk, before.risk);
}
