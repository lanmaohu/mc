export const FIST_DAMAGE = 3;
export const FIST_RANGE = 4.5;
export const FIST_INTERVAL = 0.5;

export function isFistOwner(key) {
  return key === 'HYF' || key === 'HB';
}

// Grid cells are centered on integer coordinates.
export function traceFistTerrain(world, from, to, isSolid, skipOrigin = false) {
  const start = [from.x + 0.5, from.y + 0.5, from.z + 0.5];
  const delta = [to.x - from.x, to.y - from.y, to.z - from.z];
  const cell = start.map(Math.floor);
  const step = delta.map(Math.sign);
  const stride = delta.map((value) => Math.abs(1 / value));
  const next = delta.map((value, axis) =>
    value === 0 ? Infinity : (cell[axis] + (step[axis] > 0 ? 1 : 0) - start[axis]) / value);

  let skip = skipOrigin;
  while (true) {
    const id = world.getTerrainBlockId(...cell);
    if (!skip && (id == null || isSolid(id))) {
      return { x: cell[0], y: cell[1], z: cell[2], id };
    }
    skip = false;

    const crossing = Math.min(...next);
    if (crossing > 1) return null;
    for (let axis = 0; axis < 3; axis++) {
      if (next[axis] === crossing) {
        cell[axis] += step[axis];
        next[axis] += stride[axis];
      }
    }
  }
}

export function fistAim(world, pose, reach, isSolid) {
  const horizontal = Math.cos(pose.pitch);
  const end = {
    x: pose.x + Math.sin(pose.yaw) * horizontal * reach,
    y: pose.y + Math.sin(pose.pitch) * reach,
    z: pose.z + Math.cos(pose.yaw) * horizontal * reach
  };
  return traceFistTerrain(world, pose, end, isSolid);
}

export function selectFistTarget(world, origin, mobs, isSolid) {
  let closest = null;
  let bestDistance = FIST_RANGE ** 2;
  for (const mob of mobs) {
    if (mob.state === 'dead' || mob.hp <= 0) continue;
    const target = { x: mob.position.x, y: mob.position.y + mob.height / 2, z: mob.position.z };
    const distance = (target.x - origin.x) ** 2 + (target.y - origin.y) ** 2 + (target.z - origin.z) ** 2;
    if (distance > bestDistance || (distance === bestDistance && closest && mob.mobId >= closest.mobId)) continue;
    if (traceFistTerrain(world, origin, target, isSolid, true)) continue;
    closest = mob;
    bestDistance = distance;
  }
  return closest;
}
