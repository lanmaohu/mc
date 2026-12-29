import { readMaxHealth } from './healthRules.js';
import { BEDROCK_Y, MIN_DROP_Y } from './worldBounds.js';
import { INVENTORY_KEYS } from './inventoryModel.js';

export const TNT_BLOCK_ID = 19;
export const TNT_FUSE_MS = 2500;
export const TNT_CHAIN_MS = 350;
export const TNT_DROP_LIFETIME_MS = 180000;
export const TNT_DROP_REACH = 1.2;
export const TNT_WORLD_HEIGHT = 32;
export const TNT_BLAST_RADIUS = 5;
export const TNT_DAMAGE_RADIUS = 5.5;
export const TNT_MAX_DAMAGE = 50;
const LEGACY_TNT_MAX_DAMAGE = 65;
const cloudId = 9;
const receiptLimit = 256;
const itemTypes = [
  ...INVENTORY_KEYS.filter(key => key !== 'castleKey' && key !== 'tnt' && key !== 'monsterBlock'), 'apple'
];

function isTntId(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9:_-]{1,80}$/.test(value);
}

function isTntWorld(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 160;
}

function pickupKey(value) {
  return `${value.world}\u0000${value.owner}\u0000${value.dropId}`;
}

function readTntPickup(value) {
  if (!isTntId(value?.dropId) || !validOwner(value.owner) || !isTntWorld(value.world) ||
      !itemTypes.includes(value.type) || !Number.isSafeInteger(value.stagedAt)) return null;
  return {
    dropId: value.dropId,
    owner: value.owner,
    world: value.world,
    type: value.type,
    stagedAt: value.stagedAt
  };
}

export function isTntCoordinate(cell) {
  return [cell?.x, cell?.y, cell?.z].every(Number.isSafeInteger) && cell.y > BEDROCK_Y && cell.y < TNT_WORLD_HEIGHT;
}

const sameCell = (a, b) => a.x === b.x && a.y === b.y && a.z === b.z;

export function readTntState(raw) {
  const fuses = Array.isArray(raw?.fuses) ? raw.fuses.filter(value =>
    isTntId(value?.id) && isTntCoordinate(value) && validOwner(value.owner) &&
    Number.isSafeInteger(value.dueAt) && (value.duration === TNT_FUSE_MS || value.duration === TNT_CHAIN_MS)) : [];
  const drops = Array.isArray(raw?.drops) ? raw.drops.filter(value =>
    isTntId(value?.id) && itemTypes.includes(value.type) && Number.isSafeInteger(value.x) &&
    Number.isSafeInteger(value.z) && value.y >= MIN_DROP_Y && value.y < TNT_WORLD_HEIGHT && Number.isSafeInteger(value.expiresAt) && validOwner(value.owner)) : [];
  const ignitions = Array.isArray(raw?.ignitions) ? raw.ignitions.filter(value =>
    isTntId(value?.id) && validOwner(value.owner)).slice(-receiptLimit) : [];
  const effects = Array.isArray(raw?.effects) ? raw.effects.flatMap(value => {
    if (!isTntId(value?.fuse?.id) || !isTntCoordinate(value.fuse) || !validOwner(value.fuse.owner)) return [];
    const hits = readTntDamage(value.hits, LEGACY_TNT_MAX_DAMAGE);
    return hits.length ? [{ fuse: value.fuse, hits, hostId: value.hostId }] : [];
  }).slice(0, 1) : [];
  const seenPickups = new Set();
  const pendingPickups = Array.isArray(raw?.pendingPickups) ? raw.pendingPickups.flatMap(value => {
    const pickup = readTntPickup(value);
    if (!pickup || seenPickups.has(pickupKey(pickup))) return [];
    seenPickups.add(pickupKey(pickup));
    return [pickup];
  }).slice(-receiptLimit) : [];
  return { fuses, drops, ignitions, effects, pendingPickups };
}

function validOwner(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 16;
}

export function makeTntFuse(id, { x, y, z }, owner, now, duration = TNT_FUSE_MS) {
  return { id, x, y, z, owner, duration, dueAt: now + duration };
}

export function igniteTntState(state, id, cell, owner, now) {
  if (!isTntId(id) || !isTntCoordinate(cell) || !validOwner(owner) ||
      state.ignitions.some(record => record.id === id) || state.fuses.some(fuse => sameCell(fuse, cell))) return null;
  const fuse = makeTntFuse(id, cell, owner, now);
  return {
    ...state, fuses: [...state.fuses, fuse], ignitions: [...state.ignitions, { id, owner }].slice(-receiptLimit)
  };
}

export function getTntBlastCells({ x, y, z }) {
  const cells = [];
  const radius = TNT_BLAST_RADIUS;
  for (let dx = -radius; dx <= radius; dx += 1) {
    for (let dy = -radius; dy <= radius; dy += 1) {
      for (let dz = -radius; dz <= radius; dz += 1) {
        if (dx * dx + dy * dy + dz * dz > radius * radius) continue;
        const cell = { x: x + dx, y: y + dy, z: z + dz };
        if (isTntCoordinate(cell)) cells.push(cell);
      }
    }
  }
  return cells;
}

export function prepareTntDetonation(state, fuse, cells, loot, nextId, now, isProtected = () => false) {
  if (!state.fuses.includes(fuse) || now < fuse.dueAt) return null;
  const expected = getTntBlastCells(fuse);
  if (!Array.isArray(cells) || cells.length !== expected.length || !cells.every((cell, i) =>
    cell && sameCell(cell, expected[i]) && Number.isSafeInteger(cell.blockId) && cell.blockId >= 0)) return null;
  if (!Array.isArray(loot) || loot.length > expected.length * 2) return null;
  const destroyed = cells.filter(cell => cell.blockId !== 0 && cell.blockId !== cloudId);
  const drops = [];
  for (const entry of loot) {
    if (!entry || !itemTypes.includes(entry.type) || !Number.isFinite(entry.y) || entry.y < MIN_DROP_Y ||
      !Number.isSafeInteger(entry.fromY) || entry.y > entry.fromY + 0.72 || !destroyed.some(cell =>
        cell.x === entry.x && cell.z === entry.z && cell.y === entry.fromY && cell.blockId !== TNT_BLOCK_ID)) return null;
    if (isProtected({ x: entry.x, y: entry.fromY, z: entry.z })) continue;
    drops.push({ x: entry.x, y: entry.y, z: entry.z, type: entry.type, id: nextId(),
      owner: fuse.owner, expiresAt: now + TNT_DROP_LIFETIME_MS });
  }
  const fuses = state.fuses.filter(item => item.id !== fuse.id);
  const removable = destroyed.filter(cell => !isProtected(cell));
  for (const cell of removable) {
    if (cell.blockId === TNT_BLOCK_ID && !fuses.some(item => sameCell(item, cell))) {
      fuses.push(makeTntFuse(nextId(), cell, fuse.owner, now, TNT_CHAIN_MS));
    }
  }
  return {
    state: { ...state, fuses, drops: [...state.drops.filter(item => item.expiresAt > now), ...drops] },
    edits: removable.map(({ x, y, z }) => ({ x, y, z, blockId: 0 }))
  };
}

export function readTntCollected(raw) {
  const collected = {};
  for (const type of itemTypes) {
    if (Number.isSafeInteger(raw?.[type]) && raw[type] > 0) collected[type] = raw[type];
  }
  return collected;
}

export function reconcileTntCollected(profile, collected) {
  const observed = profile.tntCollected ?? {};
  for (const [type, count] of Object.entries(collected)) {
    const delta = count - (observed[type] ?? 0);
    if (delta <= 0) continue;
    if (type === 'apple') profile.health = Math.min(readMaxHealth(profile.maxHealth), profile.health + delta * 20);
    else profile.inventory[type] += delta;
  }
  profile.tntCollected = collected;
  return profile;
}

export function readOfflineTntReceipts(raw) {
  const seen = new Set();
  return Array.isArray(raw) ? raw.flatMap(value => {
    const receipt = readTntPickup(value);
    if (!receipt || seen.has(pickupKey(receipt))) return [];
    seen.add(pickupKey(receipt));
    return [receipt];
  }).slice(-receiptLimit) : [];
}

function makeOfflineTntPickupClaim(drop, owner, world, now) {
  const claim = readTntPickup({
    dropId: drop?.id,
    owner,
    world,
    type: drop?.type,
    stagedAt: now
  });
  if (!claim || drop.owner !== owner) return null;
  return claim;
}

export function stageOfflineTntPickup(state, drop, owner, world, now) {
  const claim = makeOfflineTntPickupClaim(drop, owner, world, now);
  if (!claim || !Array.isArray(state?.drops) || !state.drops.some(item => item.id === drop.id)) return null;
  const pendingPickups = readTntState(state).pendingPickups;
  if (pendingPickups.some(item => pickupKey(item) === pickupKey(claim))) {
    return { state, claim, changed: false };
  }
  if (pendingPickups.length >= receiptLimit) return null;
  return {
    state: { ...state, pendingPickups: [...pendingPickups, claim] },
    claim,
    changed: true
  };
}

export function settleOfflineTntPickup(state, claim) {
  const pickup = readTntPickup(claim);
  if (!pickup) return null;
  const key = pickupKey(pickup);
  return {
    ...state,
    drops: (state?.drops ?? []).filter(item => item.id !== pickup.dropId),
    pendingPickups: readTntState(state).pendingPickups.filter(item => pickupKey(item) !== key)
  };
}


export function applyOfflineTntPickup(progress, claim, maxHealth = 100) {
  const pickup = readTntPickup(claim);
  if (!pickup || !progress || typeof progress !== 'object') return null;
  const receipts = readOfflineTntReceipts(progress.offlineTntReceipts);
  if (receipts.some(receipt => pickupKey(receipt) === pickupKey(pickup))) {
    return { progress, receipt: pickup, applied: false };
  }

  const next = {
    ...progress,
    inventory: progress.inventory && typeof progress.inventory === 'object'
      ? { ...progress.inventory }
      : {},
    offlineTntReceipts: [...receipts, pickup].slice(-receiptLimit)
  };
  if (pickup.type === 'apple') {
    const cap = Math.max(1, Number(maxHealth) || 100);
    const health = Number(progress.health);
    next.health = Math.min(cap, (Number.isFinite(health) ? health : cap) + 20);
  } else {
    if (!Object.hasOwn(next.inventory, pickup.type)) return null;
    const count = Number(next.inventory[pickup.type]);
    next.inventory[pickup.type] = Number.isFinite(count) && count > 0 ? Math.floor(count) + 1 : 1;
  }
  return { progress: next, receipt: pickup, applied: true };
}

export function readTntDamage(raw, maximum = TNT_MAX_DAMAGE) {
  if (!Array.isArray(raw) || raw.length > 128) return [];
  const seen = new Set();
  return raw.filter(hit => {
    if (!(isTntId(hit?.id) || Number.isSafeInteger(hit?.id)) || !Number.isFinite(hit.hp) ||
        hit.hp <= 0 || hit.hp > 1000 || !Number.isSafeInteger(hit.damage) || hit.damage < 15 ||
        hit.damage > maximum || seen.has(hit.id)) return false;
    seen.add(hit.id);
    return true;
  }).map(({ id, hp, damage }) => ({ id, hp, damage }));
}
