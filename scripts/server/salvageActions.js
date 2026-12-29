import { planCraft } from '../batchCraft.js';
import { getSalvageChange } from '../craftingRules.js';
import { appendSalvageLedger } from '../salvageLedger.js';

export function createSalvageActions({ room, activeOwner, ownsProfileWrite, readProfileForSave, saveRoom, sendJson }) {
  return (player, msg) => {
    const { id, key, quantity, saveSequence } = msg;
    const craft = msg.type === 'craft_batch';
    if (craft && !player.batchCraftSupported) return;
    if (!player.salvageSupported || typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(id)) return;
    const respond = fields => sendJson(player.socket, { type: craft ? 'craft_result' : 'salvage_result', id, ...fields });
    const owner = activeOwner(player);
    const session = player.saveSession;
    if (!owner || !ownsProfileWrite(player, owner, msg) || !Number.isSafeInteger(saveSequence)) {
      return respond({ ok: false, reason: 'not_ready' });
    }
    const previous = room.profiles.get(owner);
    const receiptKey = craft ? 'craftReceipt' : 'salvageReceipt';
    const oldReceipt = session[receiptKey];
    const snapshot = (profile) => ({
      salvageLedger: profile?.salvageLedger ?? {}, arrows: profile?.inventory?.arrow ?? 0,
      ...(craft && { arrowCraftCount: profile?.arrowCraftCount ?? 0, hotbar: profile?.hotbar,
        itemCount: profile?.inventory?.[key] })
    });
    if (oldReceipt?.id === id && oldReceipt.sequence === saveSequence &&
        oldReceipt.key === key && oldReceipt.quantity === quantity) {
      return respond({ ok: true, ...snapshot(previous) });
    }
    if (saveSequence <= session.savedSequence || oldReceipt?.id === id) {
      return respond({ ok: false, reason: 'stale', ...snapshot(previous) });
    }
    if (player.arenaInside) return respond({ ok: false, reason: 'not_ready' });
    const profile = readProfileForSave(owner, msg, player.name);
    const result = craft ? planCraft(profile, key, quantity) : getSalvageChange(profile.inventory, key, quantity);
    if (!result.ok) return respond({ ...result, ...snapshot(previous) });
    const ledger = appendSalvageLedger(profile.salvageLedger, craft ? result.ledgerDelta : result.delta);
    if (!ledger) return respond({ ok: false, reason: 'invalid' });
    if (craft) {
      Object.assign(profile.inventory, result.inventory);
      profile.hotbar = result.hotbar;
      profile.arrowCraftCount = result.arrowCraftCount;
    } else {
      for (const [item, delta] of Object.entries(result.delta)) profile.inventory[item] += delta;
    }
    profile.salvageLedger = ledger;
    const oldSequence = session.savedSequence;
    session[receiptKey] = { id, sequence: saveSequence, key, quantity };
    session.savedSequence = saveSequence;
    room.profiles.set(owner, profile);
    if (saveRoom() === null) {
      session.savedSequence = oldSequence;
      session[receiptKey] = oldReceipt;
      if (previous) room.profiles.set(owner, previous);
      else room.profiles.delete(owner);
      return respond({ ok: false, reason: 'save_failed' });
    }
    respond({ ok: true, ...snapshot(profile) });
  };
}
