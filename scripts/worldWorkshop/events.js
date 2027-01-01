import { terrainBlocks } from '../voxelTerrain.js';
import { MOB_TYPES } from '../mobs/mobRegistry.js';

const eventTargets = {
  mine: { coalOre: '天然煤矿', ironOre: '天然铁矿', diamondOre: '天然钻石矿' },
  build: { stone: '石头', tree: '原木', dirt: '泥土', sand: '沙子' },
  kill: Object.fromEntries(['patrolZombie', 'boneArcher', 'ironWarden', 'arrowWraith', 'wingBomber']
    .map(key => [key, MOB_TYPES[key].name])),
};
const anyTarget = { mine: '天然矿', build: '建造', kill: '击杀敌怪' };
const sourceTypes = {
  mine: ['natural'], build: ['manual'], kill: ['natural', 'workshop', 'other']
};

function targetIds(kind) {
  return new Map(Object.keys(eventTargets[kind]).map(key => [terrainBlocks[key].id, key]));
}
const ores = targetIds('mine');
const materials = targetIds('build');

export function progressLabel({kind, target}) {
  return target === 'any' ? anyTarget[kind] : eventTargets[kind][target];
}

export function validEvent(event) {
  const { id, kind, target, source, x, y, z } = event ?? {};
  if (!(Number.isSafeInteger(id) || (typeof id === 'string' && id.length > 0 && id.length <= 512)) ||
      typeof kind !== 'string' || !Object.hasOwn(eventTargets, kind) ||
      typeof target !== 'string' || !Object.hasOwn(eventTargets[kind], target) ||
      !sourceTypes[kind].includes(source)) return false;
  if (kind === 'kill') return [x,y,z].every(v => v === undefined || Number.isFinite(v));
  return [x,y,z].every(Number.isSafeInteger);
}

// Feed only committed, permitted edits. Capture provenance before writing the
// cell: replacing ore with an identical block must not restore its natural origin.
export function blockEvent({ id, x, y, z, before, after, natural, edited, action }) {
  const cell = { id, x, y, z };
  if (action === 'pickaxe' && edited === false && before === natural && after === terrainBlocks.empty.id) {
    const event = { ...cell, kind: 'mine', target: ores.get(before), source: 'natural' };
    if (validEvent(event)) return event;
  }
  if (action === 'place' && before === terrainBlocks.empty.id) {
    const event = { ...cell, kind: 'build', target: materials.get(after), source: 'manual' };
    if (validEvent(event)) return event;
  }
  return null;
}

// Only the credited killer receives this event, never assists or spectators.
export function killEvent({ id, target, source, x, y, z }) {
  const event = { id, kind: 'kill', target, source, x, y, z };
  return validEvent(event) ? event : null;
}

export function matchesEvent({trigger, effect}, event) {
  if (trigger.kind !== event.kind ||
      (trigger.target !== 'any' && trigger.target !== event.target)) return false;
  // Filter before counting, so summoned enemies cannot advance a material
  // reward or a weather threshold even when the final kill is natural.
  if (event.kind === 'kill' && event.source !== 'natural') {
    return effect.kind !== 'drop' && effect.kind !== 'weather';
  }
  return true;
}
