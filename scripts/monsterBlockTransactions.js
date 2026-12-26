import { MIN_BUILD_Y } from './worldBounds.js';
export const isMonsterBlockRequestId = id => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id);

const count = value => Number.isSafeInteger(value) && value > 0 ? value : 0;

export function readMonsterBlockLedger(value) {
  return { placed: count(value?.placed), mined: count(value?.mined) };
}

export function monsterBlockLedgerDelta(value, observed) {
  return Math.max(0, value.mined - observed.mined) - Math.max(0, value.placed - observed.placed);
}

export function isMonsterBlockPosition(position) {
  return position != null && [position.x, position.y, position.z].every(Number.isSafeInteger) &&
    position.y >= MIN_BUILD_Y && position.y < 32 && Math.abs(position.x) <= Number.MAX_SAFE_INTEGER - 32 &&
    Math.abs(position.z) <= Number.MAX_SAFE_INTEGER - 32;
}

export function readOfflineMonsterBlocks(value) {
  return Array.isArray(value) ? value.filter(transaction =>
    isMonsterBlockRequestId(transaction?.id) && isMonsterBlockPosition(transaction.position) &&
    typeof transaction.owner === 'string' && transaction.owner.length > 0 && transaction.owner.length <= 16 &&
    (transaction.delta === 1 || transaction.delta === -1)) : [];
}
