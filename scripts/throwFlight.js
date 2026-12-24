import { sweepImpact } from './rangedCombatRules.js';
import { translate } from './bowFlight.js';

// Use identical fixed steps for the landing guide, offline play and the room.
const STEP = 1 / 30;
const GRAVITY = 18;
const SPEED = 14;
export const MAX_THROW_STEPS = 180;

export function startThrow({ x, y, z }, direction) {
  return {
    position: { x, y, z },
    velocity: { x: direction.x * SPEED, y: direction.y * SPEED + 2, z: direction.z * SPEED },
    steps: 0, elapsed: 0
  };
}

export function advanceThrow(flight, dt, targets, solidAt, trace) {
  flight.elapsed += dt;
  while (flight.elapsed + 1e-9 >= STEP) {
    flight.elapsed -= STEP;
    const { position, velocity } = flight;
    const end = translate(position, velocity, STEP);
    end.y -= 0.5 * GRAVITY * STEP * STEP;
    velocity.y -= GRAVITY * STEP;
    const hit = sweepImpact(position, end, targets, solidAt);
    if (hit) {
      for (const axis of ['x', 'y', 'z']) end[axis] = position[axis] + (end[axis] - position[axis]) * hit.t;
    }
    flight.position = end;
    flight.steps++;
    trace?.(end);
    if (hit) return hit;
    if (flight.steps >= MAX_THROW_STEPS) return { kind: 'range' };
  }
  return null;
}

export function predictThrow(position, direction, targets, solidAt, trace) {
  const flight = startThrow(position, direction);
  advanceThrow(flight, STEP * MAX_THROW_STEPS, targets, solidAt, trace);
  return flight.position;
}

// Distance to the closest point of the target, so a hit at the feet counts.
// Start just outside the impact face to prevent splashing through a wall.
export function splashTargets(flight, hit, targets, solidAt) {
  if (hit.kind === 'range') return [];
  const { position, velocity } = flight;
  const from = translate(position, velocity, -0.002 / (Math.hypot(velocity.x, velocity.y, velocity.z) || 1));
  return targets.filter(target => {
    if (hit.kind === 'target' && hit.id === target.id) return true;
    const nearest = {};
    for (const axis of ['x', 'y', 'z']) {
      nearest[axis] = Math.max(target.min[axis], Math.min(target.max[axis], position[axis]));
    }
    if (Math.hypot(nearest.x - position.x, nearest.y - position.y, nearest.z - position.z) > 2) return false;
    const center = {
      x: (target.min.x + target.max.x) / 2,
      y: (target.min.y + target.max.y) / 2,
      z: (target.min.z + target.max.z) / 2
    };
    return !sweepImpact(from, center, [], solidAt);
  });
}
