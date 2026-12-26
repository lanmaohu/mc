import { BEDROCK_Y, MIN_BUILD_Y } from './worldBounds.js';
import { BED_DIRECTIONS, BED_TOP, bedBlockId, isBedBlock } from './bedBlocks.js';
import { bedCells, inspectBed } from './bedRules.js';
import { MOB_TYPES } from './mobs/mobRegistry.js';

export const BED_BLAST_RADIUS = 3;
export const BED_BLAST_DAMAGE = 42;
export const BED_ACTION_REACH = 5.5;
export const BED_HEIGHT = 32;
export const BED_WAIT_MS = 3000;
export const BED_ID = /^[a-zA-Z0-9_-]{1,64}$/;
export const BED_OWNER = /^[^\s].{0,15}$/u;
const NON_SOLID = new Set([9, 15, 16, 18]);

export const bedKey = ({ x, y, z }) => `${x},${y},${z}`;
export const bedOwner = name => String(name ?? '').trim().toUpperCase().slice(0, 16) || 'PLAYER';

// Shared with the server, which does not load rendering definitions.
export function isBedSolid(id) {
  return Number.isInteger(id) && id > 0 && !NON_SOLID.has(id);
}

export function canMobUseBed(typeKey) {
  return Object.hasOwn(MOB_TYPES, typeKey) && !MOB_TYPES[typeKey].flies && !['castleKing', 'largeCastleKing'].includes(typeKey);
}

export function bedParts(bed) {
  return bedCells(bed.x, bed.y, bed.z, bed.direction);
}

export function validBedPosition(value) {
  return Boolean(value && Number.isSafeInteger(value.x) && Number.isSafeInteger(value.z) &&
    Math.abs(value.x) < 2 ** 30 && Math.abs(value.z) < 2 ** 30 &&
    Number.isInteger(value.y) && value.y >= MIN_BUILD_Y && value.y < BED_HEIGHT);
}

export function bedTerrain(bed, getBlock) {
  return inspectBed(bedParts(bed), (x, y, z) =>
    y < BEDROCK_Y || y >= BED_HEIGHT ? 0 : getBlock(x, y, z),
  { isSolid: isBedSolid, isSand: id => id === 8 });
}

export function bedEdits(bed, place) {
  return bedParts(bed).map((cell, index) => ({
    ...cell, blockId: place ? bedBlockId(bed.direction, index) : 0
  }));
}

export function bedIsIntact(bed, getBlock) {
  const halves = bedEdits(bed, true);
  return halves.length === 2 && halves.every(cell => getBlock(cell.x, cell.y, cell.z) === cell.blockId);
}

export function readBedState(raw, { restore = false } = {}) {
  const beds = [];
  const claims = [];
  const receipts = [];
  const ids = new Set();
  const positions = new Set();
  for (const source of Array.isArray(raw?.beds) ? raw.beds : []) {
    if (!validBedPosition(source) || !BED_ID.test(source.id ?? '') || ids.has(source.id)) continue;
    const parts = bedParts(source);
    if (parts.length !== 2 || parts.some(cell => positions.has(bedKey(cell)))) continue;
    const { id, x, y, z, direction } = source;
    const owner = typeof source.owner === 'string' && BED_OWNER.test(source.owner) ? source.owner : null;
    const record = { id, x, y, z, direction, owner };
    const occupant = source.sleeper;
    if (occupant && (occupant.kind === 'player' || occupant.kind === 'mob') &&
        typeof occupant.actor === 'string' && occupant.actor.length > 0 && occupant.actor.length <= 64 &&
        (!restore || occupant.trapped === true) &&
        (occupant.kind !== 'player' || occupant.actor === owner)) {
      record.sleeper = {
        kind: occupant.kind, actor: occupant.actor, trapped: occupant.trapped === true,
        startedAt: Number.isFinite(occupant.startedAt) ? occupant.startedAt : 0,
        day: Number.isInteger(occupant.day) ? occupant.day : 0
      };
    }
    if (record.sleeper?.kind === 'mob' && typeof occupant.mobType === 'string' &&
        Number.isFinite(occupant.hp) && occupant.hp > 0) {
      record.sleeper.mobType = occupant.mobType;
      record.sleeper.hp = occupant.hp;
    }
    ids.add(id);
    for (const part of parts) positions.add(bedKey(part));
    beds.push(record);
  }
  for (const claim of Array.isArray(raw?.claims) ? raw.claims : []) {
    if (typeof claim?.owner !== 'string' || !BED_OWNER.test(claim.owner) ||
        !BED_ID.test(claim.bed ?? '') || !beds.some(bed => bed.id === claim.bed && bed.owner === claim.owner) ||
        claims.some(entry => entry.owner === claim.owner)) continue;
    claims.push({ owner: claim.owner, bed: claim.bed });
  }
  for (const receipt of Array.isArray(raw?.receipts) ? raw.receipts : []) {
    if (!BED_ID.test(receipt?.id ?? '') || typeof receipt.owner !== 'string' ||
        !BED_OWNER.test(receipt.owner) || ![-1, 1].includes(receipt.delta) ||
        receipts.some(entry => entry.owner === receipt.owner)) continue;
    receipts.push({ id: receipt.id, owner: receipt.owner, delta: receipt.delta });
  }
  return { beds, claims, receipts };
}

export function selectBed(state, bed, owner) {
  bed.owner = owner;
  const selection = state.claims.find(claim => claim.owner === owner);
  if (selection) selection.bed = bed.id;
  else state.claims.push({ owner, bed: bed.id });
}

export function removeBed(state, bed) {
  state.beds = state.beds.filter(candidate => candidate.id !== bed.id);
  state.claims = state.claims.filter(claim => claim.bed !== bed.id);
}

export function findBed(state, cell) {
  if (!cell) return undefined;
  return state.beds.find(bed => bedParts(bed).some(part =>
    part.x === cell.x && part.y === cell.y && part.z === cell.z));
}

export function bedPose(bed) {
  const [dx, dz] = BED_DIRECTIONS[bed.direction];
  return { x: bed.x - dx * 0.25, y: bed.y + BED_TOP + 0.19, z: bed.z - dz * 0.25,
    direction: bed.direction };
}

export function safeBedSpawn(bed, getBlock) {
  if (!bed || !bedIsIntact(bed, getBlock) || !bedTerrain(bed, getBlock).supported) return null;
  const [head, foot] = bedParts(bed);
  const clear = (x, y, z) => Number.isInteger(getBlock(x, y, z)) && !isBedSolid(getBlock(x, y, z));
  if (!bed.sleeper && clear(head.x, head.y + 1, head.z) && clear(head.x, head.y + 2, head.z)) {
    return { ...head, y: head.y + BED_TOP + 0.05 };
  }
  for (const part of [head, foot]) {
    for (const [dx, dz] of BED_DIRECTIONS) {
      const x = part.x + dx;
      const z = part.z + dz;
      const { y } = part;
      const support = getBlock(x, y - 1, z);
      if (!isBedSolid(support) || isBedBlock(support) || !clear(x, y, z) || !clear(x, y + 1, z)) continue;
      return { x, y: y - 0.45, z };
    }
  }
  return null;
}
