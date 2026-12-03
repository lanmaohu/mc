import {
  ANIMAL_RULES,
  WILDLIFE_DROP_LIFETIME_MS,
  WILDLIFE_PICKUP_RADIUS,
  WILDLIFE_PLAYER_PICKUP_Y_OFFSET
} from './animalDefinitions.js';

const species = Object.keys(ANIMAL_RULES);
const totalCapacity = species.reduce((total, typeKey) => total + ANIMAL_RULES[typeKey].count, 0);

function animalRule(typeKey) {
  return Object.hasOwn(ANIMAL_RULES, typeKey) ? ANIMAL_RULES[typeKey] : null;
}

function hasPosition(value) {
  return value && Number.isFinite(value.x) && Number.isFinite(value.y) && Number.isFinite(value.z);
}

function readAnimalPose(value) {
  return {
    x: value.x,
    y: value.y,
    z: value.z,
    yaw: Number.isFinite(value.yaw) ? value.yaw : 0,
    state: value.state === 'flee' ? 'flee' : 'patrol'
  };
}

export function createWildlifeState(saved, now = Date.now()) {
  const refillDay = Number.isSafeInteger(saved?.refillDay) && saved.refillDay > 0 ? saved.refillDay : 0;
  const remaining = Object.fromEntries(species.map((typeKey) => [typeKey, 0]));
  const animals = [];
  const drops = [];
  const seen = new Set();
  const savedAnimals = Array.isArray(saved?.animals) ? saved.animals : [];
  const savedDrops = Array.isArray(saved?.drops) ? saved.drops : [];
  let nextManualAnimalId = Number.isSafeInteger(saved?.nextManualAnimalId) && saved.nextManualAnimalId > 0
    ? saved.nextManualAnimalId
    : 1;

  for (const value of [...savedAnimals, ...savedDrops]) {
    if (typeof value?.id !== 'string') continue;
    const sequence = Number(/^(?:food-)?animal-manual-(\d+)$/.exec(value.id)?.[1]);
    if (Number.isSafeInteger(sequence)) nextManualAnimalId = Math.max(nextManualAnimalId, sequence + 1);
  }

  for (const value of savedAnimals) {
    const rule = animalRule(value?.typeKey);
    if (!rule || !hasPosition(value) || typeof value.id !== 'string' || seen.has(value.id)) continue;
    if (value.state === 'dead' || !Number.isFinite(value.hp) || value.hp <= 0) continue;
    if (animals.filter((animal) => animal.typeKey === value.typeKey).length >= rule.count) continue;
    seen.add(value.id);
    animals.push({ id: value.id, typeKey: value.typeKey, ...readAnimalPose(value), hp: Math.min(value.hp, rule.maxHp) });
  }

  for (const typeKey of species) {
    const count = saved?.remaining?.[typeKey];
    if (refillDay > 0 && Number.isSafeInteger(count)) {
      const living = animals.filter((animal) => animal.typeKey === typeKey).length;
      remaining[typeKey] = Math.max(0, Math.min(count, ANIMAL_RULES[typeKey].count - living));
    }
  }

  // A legacy manual spawn could reuse a live animal's future food ID or an existing drop ID.
  for (const animal of animals) seen.add(`food-${animal.id}`);
  const savedDropIds = new Set(savedDrops.map((drop) => drop?.id));
  let restoredDropSequence = 1;
  for (const value of savedDrops) {
    if (!animalRule(value?.typeKey) || !hasPosition(value) || typeof value.id !== 'string') continue;
    if (!Number.isFinite(value.expiresAt) || value.expiresAt <= now) continue;
    let id = value.id;
    if (seen.has(id)) {
      do {
        id = `food-restored-${restoredDropSequence++}`;
      } while (seen.has(id) || savedDropIds.has(id));
    }
    seen.add(id);
    drops.push({ id, typeKey: value.typeKey, x: value.x, y: value.y, z: value.z, expiresAt: value.expiresAt });
  }

  return { refillDay, remaining, animals, drops, nextManualAnimalId };
}

export function wildlifeRefillBudget(state, dayCount) {
  if (dayCount <= state.refillDay) return { ...state.remaining };

  return Object.fromEntries(species.map((typeKey) => {
    const living = state.animals.filter((animal) => animal.typeKey === typeKey).length;
    return [typeKey, Math.max(0, ANIMAL_RULES[typeKey].count - living)];
  }));
}

export function refillWildlife(state, dayCount, candidates) {
  if (!Number.isSafeInteger(dayCount) || dayCount <= 0 || dayCount < state.refillDay) return false;
  let changed = false;
  if (dayCount > state.refillDay) {
    state.remaining = wildlifeRefillBudget(state, dayCount);
    state.refillDay = dayCount;
    changed = true;
  }

  const spawnCandidates = Array.isArray(candidates) ? candidates.slice(0, totalCapacity) : [];
  return addWildlifeAnimals(state, spawnCandidates, dayCount) > 0 || changed;
}

function addWildlifeAnimals(state, candidates, dayCount = null) {
  let spawned = 0;
  for (const candidate of candidates) {
    const typeKey = candidate?.typeKey;
    const rule = animalRule(typeKey);
    if (!rule || !hasPosition(candidate)) continue;
    const living = state.animals.filter((animal) => animal.typeKey === typeKey).length;
    const remaining = state.remaining[typeKey];
    if (living >= rule.count || (dayCount !== null && remaining <= 0)) continue;

    const id = dayCount === null
      ? `animal-manual-${state.nextManualAnimalId++}`
      : `animal-${dayCount}-${typeKey}-${rule.count - remaining + 1}`;
    state.animals.push({ id, typeKey, ...readAnimalPose(candidate), hp: rule.maxHp });
    state.remaining[typeKey] = Math.max(0, remaining - 1);
    spawned += 1;
  }
  return spawned;
}

export function moveWildlife(state, poses) {
  if (!Array.isArray(poses)) return [];
  const updated = [];
  for (const pose of poses.slice(0, totalCapacity)) {
    if (!hasPosition(pose) || !Number.isFinite(pose.hp) || pose.hp <= 0) continue;
    const animal = state.animals.find(({ id }) => id === pose.id);
    if (!animal) continue;
    Object.assign(animal, readAnimalPose(pose), { hp: Math.min(animal.hp, pose.hp) });
    updated.push(animal);
  }
  return updated;
}

export function killWildlifeAnimal(state, id, position, now = Date.now()) {
  const index = state.animals.findIndex((animal) => animal.id === id);
  if (index === -1) return null;

  const [animal] = state.animals.splice(index, 1);
  const { x, y, z } = hasPosition(position) ? position : animal;
  const drop = {
    id: `food-${animal.id}`,
    typeKey: animal.typeKey,
    x,
    y: y + 0.35,
    z,
    expiresAt: now + WILDLIFE_DROP_LIFETIME_MS
  };
  state.drops.push(drop);
  return drop;
}

export function claimWildlifeDrop(state, id, player, now = Date.now()) {
  if (!hasPosition(player) || player.isDead || player.isActive === false) return null;
  if (!Number.isFinite(player.hp) || !Number.isFinite(player.maxHp) || player.hp <= 0 || player.hp >= player.maxHp) return null;

  const index = state.drops.findIndex((drop) => drop.id === id && drop.expiresAt > now);
  if (index === -1) return null;

  const drop = state.drops[index];
  const distance = Math.hypot(
    player.x - drop.x,
    player.y - WILDLIFE_PLAYER_PICKUP_Y_OFFSET - drop.y,
    player.z - drop.z
  );
  if (distance > WILDLIFE_PICKUP_RADIUS) return null;

  state.drops.splice(index, 1);
  return drop;
}

export function pruneWildlifeDrops(state, now = Date.now()) {
  const livingDrops = state.drops.filter((drop) => drop.expiresAt > now);
  if (livingDrops.length === state.drops.length) return false;
  state.drops = livingDrops;
  return true;
}

export function spawnWildlifeNow(state, candidates) {
  return addWildlifeAnimals(state, Array.isArray(candidates) ? candidates : []);
}
