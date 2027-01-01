import { INVENTORY_KEYS } from '../inventoryModel.js';
import { appendSalvageLedger } from '../salvageLedger.js';

const validId = value => typeof value === 'string' && /^[\w.:-]{1,128}$/.test(value);
const validReward = ({item, amount}) =>
  ['iron', 'coal', 'tree', 'stone'].includes(item) && Number.isInteger(amount) && amount >= 1 && amount <= 3;

export function readWorldRewardReceipt(raw, savedSequence) {
  if (!validId(raw?.requestId) || !validId(raw.dropId) || !validReward(raw) ||
      !Number.isSafeInteger(raw.sequence) || raw.sequence < 1 ||
      !Number.isSafeInteger(savedSequence) || raw.sequence > savedSequence) return undefined;
  const {requestId, dropId, item, amount, sequence} = raw;
  return {requestId, dropId, item, amount, sequence};
}

function validProgress({inventory, salvageLedger}) {
  return inventory && typeof inventory === 'object' && !Array.isArray(inventory) &&
    INVENTORY_KEYS.every(key => Number.isSafeInteger(inventory[key]) && inventory[key] >= 0) &&
    salvageLedger && typeof salvageLedger === 'object' && !Array.isArray(salvageLedger) &&
    Object.entries(salvageLedger).every(([key, n]) => INVENTORY_KEYS.includes(key) && Number.isSafeInteger(n));
}

// Only the owner's active drop collection can supply a drop, after checking
// distance and expiry. A call without it can acknowledge a lost reply but can
// never create a reward. The save session and profile share one atomic file.
export function createWorldRewardPickup({ room, activeOwner, ownsProfileWrite, readProfileForSave, saveRoom }) {
  return (player, msg, drop) => {
    const owner = activeOwner(player);
    const session = player.saveSession;
    const {requestId, dropId, saveSession, saveSequence} = msg;
    if (!owner || !session || !player.worldRulesV2 || room.worldMode !== 'freeplay' ||
        typeof saveSession !== 'string' || !saveSession || player.saveSessionToken !== saveSession ||
        !ownsProfileWrite(player, owner, msg) || !Number.isSafeInteger(saveSequence) || saveSequence < 1)
      return { ok: false, reason: 'not_ready' };
    if (!validId(requestId) || !validId(dropId)) return { ok: false, reason: 'invalid' };

    const previous = room.profiles.get(owner);
    const receipt = session.worldRewardReceipt;
    const saved = session.savedSequence;
    if (receipt?.requestId === requestId && receipt.dropId === dropId && receipt.sequence === saveSequence) {
      return { ok: true, duplicate: true, item: receipt.item, amount: receipt.amount,
        salvageLedger: { ...previous?.salvageLedger } };
    }
    if (receipt?.requestId === requestId || receipt?.dropId === dropId || saveSequence <= saved)
      return { ok: false, reason: 'stale' };
    if (!drop || drop.id !== dropId) return { ok: false, reason: 'unavailable' };
    if (player.isDead || player.pvpDead || player.arenaInside) return { ok: false, reason: 'not_ready' };
    if (!validReward(drop) || !validProgress(msg)) return { ok: false, reason: 'invalid' };

    // Reconcile any older material transactions before adding this one. Later
    // autosaves prepared before this ACK carry the old ledger; readProfileForSave
    // will add the outstanding delta without losing concurrent ordinary mining.
    const {item, amount} = drop;
    const profile = readProfileForSave(owner, msg, player.name);
    const count = profile.inventory[item] + amount;
    const ledger = appendSalvageLedger(profile.salvageLedger, { [item]: amount });
    if (!Number.isSafeInteger(count) || !ledger) return { ok: false, reason: 'invalid' };

    const hadReceipt = Object.hasOwn(session, 'worldRewardReceipt');
    session.savedSequence = saveSequence;
    session.worldRewardReceipt = { requestId, dropId, item, amount, sequence: saveSequence };
    room.profiles.set(owner, { ...profile, inventory: { ...profile.inventory, [item]: count }, salvageLedger: ledger });
    let committed;
    try {
      committed = saveRoom() !== null;
    } catch {
      committed = false;
    }
    if (!committed) {
      session.savedSequence = saved;
      if (hadReceipt) session.worldRewardReceipt = receipt;
      else delete session.worldRewardReceipt;
      if (previous) room.profiles.set(owner, previous);
      else room.profiles.delete(owner);
      return { ok: false, reason: 'save_failed' };
    }
    return { ok: true, item, amount, salvageLedger: { ...ledger } };
  };
}
