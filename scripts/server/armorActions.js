import { healthUpgrade } from '../healthRules.js';
import { blockEditKey } from '../multiplayer/blockEdits.js';
import { ARMOR_ITEM_KEYS, getArmorChange, normalizeArmor } from '../armorRules.js';
import { appendSalvageLedger } from '../salvageLedger.js';

const ARMOR_ACTIONS = ['craft', 'equip', 'unequip', 'upgrade', 'mine', 'health'];

function validKey(action, key) {
  return action === 'mine' || action === 'health' ? key === 'diamond' : ARMOR_ITEM_KEYS.includes(key);
}

function isArmorRequestId(id) {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id);
}

export function readArmorReceipt(raw, savedSequence) {
  if (!isArmorRequestId(raw?.id) || !ARMOR_ACTIONS.includes(raw.action) ||
      !validKey(raw.action, raw.key) || !Number.isSafeInteger(raw.sequence) ||
      raw.sequence < 1 || raw.sequence > savedSequence) return undefined;
  return { id: raw.id, action: raw.action, key: raw.key, sequence: raw.sequence };
}

function snapshot(profile) {
  const armorStock = Object.fromEntries(['diamond', ...ARMOR_ITEM_KEYS].map(key =>
    [key, profile?.inventory[key] ?? 0]));
  return { armor: normalizeArmor(profile?.armor), salvageLedger: profile?.salvageLedger ?? {}, armorStock };
}

export function createArmorActions({ room, activeOwner, ownsProfileWrite, readProfileForSave, saveRoom, sendJson, canMine, publishMine, publishArmor, publishHealth, inArena }) {
  return (player, msg) => {
    const { id, action, key, saveSequence } = msg;
    if (!isArmorRequestId(id)) return;
    const respond = fields => sendJson(player.socket, { type: 'armor_result', id, ...fields });
    const owner = activeOwner(player);
    const session = player.saveSession;
    if (!player.armorSupported || !owner || !session || typeof msg.saveSession !== 'string' ||
        msg.saveSession !== player.saveSessionToken || !ownsProfileWrite(player, owner, msg) ||
        !Number.isSafeInteger(saveSequence) || saveSequence < 1) {
      return respond({ ok: false, reason: 'not_ready' });
    }

    const previous = room.profiles.get(owner);
    const receipt = session.armorReceipt;
    if (receipt?.id === id && receipt.sequence === saveSequence && receipt.action === action && receipt.key === key) {
      return respond({ ok: true, ...snapshot(previous) });
    }
    if (saveSequence <= session.savedSequence || receipt?.id === id) {
      return respond({ ok: false, reason: 'stale', ...snapshot(previous) });
    }
    if (!ARMOR_ACTIONS.includes(action) || !validKey(action, key) ||
        !msg.inventory || typeof msg.inventory !== 'object' || Array.isArray(msg.inventory)) {
      return respond({ ok: false, reason: 'invalid', ...snapshot(previous) });
    }

    const profile = readProfileForSave(owner, msg, player.name);
    if ((action !== 'mine' && inArena?.(player)) ||
        (action === 'upgrade' && player.isDead) ||
        (action === 'health' && (!player.combatSupported || player.isDead || player.pvpDead ||
          msg.combatVersion !== player.combatVersion))) {
      return respond({ ok: false, reason: 'not_ready', ...snapshot(previous) });
    }
    let edit;
    if (action === 'mine') {
      const { x, y, z } = msg.cell ?? {};
      const cell = { x, y, z };
      if (![x, y, z].every(Number.isSafeInteger) || y < 1 || y >= 32 || player.slot !== 0 ||
          !player.isActive || player.isDead || Math.hypot(x - player.x, y - player.y, z - player.z) > 4 ||
          room.blockChanges.has(blockEditKey(cell)) || !canMine(player, cell, msg.arenaRound) ||
          !Number.isSafeInteger(profile.inventory.diamond + 1)) {
        return respond({ ok: false, reason: 'invalid', ...snapshot(previous) });
      }
      edit = { ...cell, blockId: 0 };
    }
    const change = edit ? { ok: true, armor: profile.armor, delta: { diamond: 1 } }
      : action === 'health'
        ? healthUpgrade(profile.inventory, profile.armor, player.hp, previous?.maxHealth)
        : getArmorChange(profile.inventory, profile.armor, action, key);
    if (!change.ok) return respond({ ...change, ...snapshot(previous) });
    const ledger = appendSalvageLedger(profile.salvageLedger, change.delta);
    if (!ledger) return respond({ ok: false, reason: 'invalid', ...snapshot(previous) });
    for (const [item, delta] of Object.entries(change.delta)) profile.inventory[item] += delta;
    if (change.vitality) Object.assign(profile, change.vitality);
    profile.armor = change.armor;
    profile.salvageLedger = ledger;

    const previousSequence = session.savedSequence;
    session.armorReceipt = { id, action, key, sequence: saveSequence };
    session.savedSequence = saveSequence;
    room.profiles.set(owner, profile);
    if (edit) room.blockChanges.set(blockEditKey(edit), edit);
    if (saveRoom() === null) {
      if (edit) room.blockChanges.delete(blockEditKey(edit));
      session.armorReceipt = receipt;
      session.savedSequence = previousSequence;
      if (previous) room.profiles.set(owner, previous);
      else room.profiles.delete(owner);
      return respond({ ok: false, reason: 'save_failed', ...snapshot(previous) });
    }

    if (change.vitality) publishHealth(player, change.vitality);
    if (edit) publishMine(edit,player);
    if (['equip', 'unequip', 'upgrade'].includes(action)) publishArmor(player);
    respond({ ok: true, ...snapshot(profile) });
  };
}
