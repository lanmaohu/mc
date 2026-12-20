export const CROUCH_SPEED_MULTIPLIER = 0.30;

const AXIS_TOLERANCE = 0.1;
const MOVEMENT_EPSILON = 0.00001;

// Keep the original takeoff cell for the duration of one crossing.
export function crouchGapStep(previous, position, crossing) {
  const dx = position.x - previous.x;
  const dz = position.z - previous.z;
  const axis = Math.abs(dx) >= Math.abs(dz) ? 'x' : 'z';
  const lateralAxis = axis === 'x' ? 'z' : 'x';
  const forward = axis === 'x' ? dx : dz;
  const lateral = axis === 'x' ? dz : dx;
  if (Math.abs(forward) < MOVEMENT_EPSILON || Math.abs(lateral) > Math.abs(forward) * AXIS_TOLERANCE) {
    return null;
  }

  const direction = Math.sign(forward);
  const alongCell = Math.round(position[axis]);
  const lane = Math.round(position[lateralAxis]);
  if (crossing) {
    if (crossing.axis !== axis || crossing.direction !== direction || crossing.lane !== lane ||
        alongCell !== crossing.start + direction) return null;
    return crossing;
  }

  const start = Math.round(previous[axis]);
  if (alongCell !== start + direction || Math.round(previous[lateralAxis]) !== lane) return null;
  return { axis, direction, start, lane };
}

export function inspectCrouchGap(crossing, readTop, footY) {
  const { axis, direction, start, lane } = crossing;
  const top = (along, level) => axis === 'x' ? readTop(along, level, lane) : readTop(lane, level, along);
  const gap = start + direction;
  const landing = gap + direction;
  const candidate = Math.floor(footY + 0.51);
  for (const level of [candidate, candidate - 1]) {
    const startTop = top(start, level);
    if (!Number.isFinite(startTop) || Math.abs(startTop - footY) > 0.02) continue;
    const floor = top(gap, level - 1);
    if (top(gap, level) === null && top(landing, level) === startTop &&
        Number.isFinite(floor) && Math.abs(floor - (startTop - 1)) < 0.02) return startTop;
    return null;
  }
  return null;
}
