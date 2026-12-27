import { targetGuide } from './rallyView.js';

const TARGET_KINDS = new Set(['gate', 'bed', 'death', 'place', 'nature']);

function isPoint(value) {
  return value !== null &&
    typeof value === 'object' &&
    Number.isFinite(value.x) &&
    Number.isFinite(value.y) &&
    Number.isFinite(value.z);
}

function isValidId(id) {
  return (typeof id === 'string' && id.length > 0) ||
    (typeof id === 'number' && Number.isFinite(id));
}

function readTarget(value) {
  if (!TARGET_KINDS.has(value?.kind) || !isPoint(value) || !isValidId(value.id)) return null;
  return {
    kind: value.kind,
    x: value.x,
    y: value.y,
    z: value.z,
    id: value.id
  };
}

function readDeathPoint(value) {
  if (!isPoint(value) || !isValidId(value.id)) return null;
  return { x: value.x, y: value.y, z: value.z, id: value.id };
}

export function selectTarget(kind, points) {
  if (!TARGET_KINDS.has(kind) || points === null || typeof points !== 'object') return null;
  const point = readDeathPoint(points[kind]);
  return point ? { kind, ...point } : null;
}

export function followTarget(target, points, position, yaw) {
  const selected = readTarget(target);
  if (!selected) return null;

  const current = selectTarget(selected.kind, points);
  if (!current || current.id !== selected.id) return null;
  return targetGuide(position, yaw, current);
}

export function deathPoint(previous, position, id) {
  const prior = readDeathPoint(previous);
  if (!isValidId(id) || !isPoint(position)) return prior;
  if (prior && prior.id === id) return prior;
  return { x: position.x, y: position.y, z: position.z, id };
}
