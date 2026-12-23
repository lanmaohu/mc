import {
  BOW_GRAVITY, BOW_RANGE, BOW_SPEED, sweepImpact
} from './rangedCombatRules.js';

export const ARROW_RECIPE_OUTPUT = 2;
export const ARROW_RECIPE_COST = Object.freeze({ tree: 1, stone: 1 });
export const PLAYER_COMBAT_HEIGHT = 1.75;
export const PLAYER_COMBAT_RADIUS = 0.5;
export const MOB_COMBAT_HEIGHT = 1.85;
export const MOB_COMBAT_RADIUS = 0.42;

export function aimDirection(yaw, pitch) {
  const horizontal = Math.cos(pitch);
  return { x: Math.sin(yaw) * horizontal, y: Math.sin(pitch), z: Math.cos(yaw) * horizontal };
}

export function translate(point, direction, distance) {
  return {
    x: point.x + direction.x * distance,
    y: point.y + direction.y * distance,
    z: point.z + direction.z * distance
  };
}

export function combatTarget(id, { x, y, z }, radius, height) {
  return {
    id,
    min: { x: x - radius, y, z: z - radius },
    max: { x: x + radius, y: y + height, z: z + radius }
  };
}

export function createArrowFlight(position, direction, speed = BOW_SPEED) {
  return {
    position: { x: position.x, y: position.y, z: position.z },
    velocity: translate({ x: 0, y: 0, z: 0 }, direction, speed),
    remaining: BOW_RANGE
  };
}

export function advanceArrowFlight(arrow, elapsed, targets, solidAt) {
  const { position, velocity, remaining } = arrow;
  const delta = { x: velocity.x * elapsed, y: (velocity.y - BOW_GRAVITY * elapsed / 2) * elapsed, z: velocity.z * elapsed };
  const distance = Math.hypot(delta.x, delta.y, delta.z);
  const fraction = distance > remaining ? remaining / distance : 1;
  const end = translate(position, delta, fraction);
  const impact = sweepImpact(position, end, targets, solidAt);
  arrow.position = impact ? translate(position, delta, impact.t * fraction) : end;
  arrow.velocity.y -= BOW_GRAVITY * elapsed * fraction;
  arrow.remaining = Math.max(0, remaining - distance);
  return impact ?? (arrow.remaining === 0 ? { kind: 'range' } : null);
}

export function craftArrowInventory(inventory) {
  if (Object.entries(ARROW_RECIPE_COST).some(([key, cost]) =>
    !Number.isSafeInteger(inventory[key]) || inventory[key] < cost)) return null;
  const count = (inventory.arrow ?? 0) + ARROW_RECIPE_OUTPUT;
  if (!Number.isSafeInteger(count) || count <= 0) return null;
  return {
    tree: inventory.tree - ARROW_RECIPE_COST.tree,
    stone: inventory.stone - ARROW_RECIPE_COST.stone,
    arrow: count
  };
}

export function readArrowCraftCount(count) {
  return Number.isSafeInteger(count) && count >= 0 ? count : 0;
}

export function reconcileArrowCraftMaterials(inventory, from, to) {
  const consumed = Math.max(0, readArrowCraftCount(to) - readArrowCraftCount(from));
  return {
    tree: Math.max(0, (inventory.tree ?? 0) - consumed * ARROW_RECIPE_COST.tree),
    stone: Math.max(0, (inventory.stone ?? 0) - consumed * ARROW_RECIPE_COST.stone)
  };
}
