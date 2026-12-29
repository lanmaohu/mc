import { planCraft } from './batchCraft.js';
import { ARMOR_ITEM_KEYS } from './armorRules.js';
import { reconcileArrowCraftMaterials } from './bowFlight.js';
import { getSalvageChange } from './craftingRules.js';
import { readSalvageLedger, reconcileSalvageInventory } from './salvageLedger.js';

export class SalvageController {
  #pending = null;
  #sequence = 0;
  #supported = false;
  #batch = false;
  #checking = null;

  get singleOnly() { return this.mpClient.connected && !this.#batch; }

  constructor(player, mpClient, saveManager) {
    this.player = player;
    this.mpClient = mpClient;
    this.saveManager = saveManager;
  }

  get actionPending() { return this.#pending !== null; }

  initialize(supported, profile, message = {}) {
    this.#batch = message.batchCraftSupported === true;
    this.#supported = supported === true;
    if (this.#supported) this.reconcile(profile);
    const pending = this.#checking;
    this.#checking = null;
    if (pending?.name === this.player.playerName) {
      const receipt = message.craftReceipt;
      const applied = receipt && receipt.id === pending.id && receipt.sequence === pending.sequence;
      if (applied) this.#restoreSlot(pending.key, profile?.hotbar);
      const text = applied ? '已核对，制作成功' : '已同步存档，请核对背包';
      this.player.hud?.showToast?.(text, 2200);
      this.onChecked?.(text);
    }
  }

  reconcile(profile) {
    if (!this.#supported || !profile) return;
    this.#apply(profile.salvageLedger, profile.inventory?.arrow);
  }

  #apply(raw, arrows) {
    const next = readSalvageLedger(raw);
    const change = reconcileSalvageInventory(this.player.inventory, this.player.salvageLedger, next);
    if (Number.isSafeInteger(arrows)) change.arrow = arrows;
    this.player.salvageLedger = next;
    this.player.applyInventoryChange(change);
  }

  #restoreSlot(key, hotbar) {
    const slot = hotbar?.indexOf(key) ?? -1;
    if (slot >= 0 && this.player.hotbar[slot] === null && !this.player.hotbar.includes(key)) {
      this.player.assignHotbar(slot + 1, key);
    }
  }

  craft(key, quantity) {
    const { player, mpClient: mp } = this;
    if (player.arenaRestricted || player.isDead || this.#checking || mp.isBlockInventoryActionPending() ||
        mp.isDoorActionPending() || mp.isWeaponUpgradePending()) return { ok: false, reason: 'not_ready' };
    const batch = planCraft(player, key, quantity);
    if (!batch.ok) return batch;
    if (!mp.connected) {
      if (mp.accountGame || mp.hasSharedWorld || !mp.canUseOfflineTnt()) return { ok: false, reason: 'disconnected' };
      return this.saveManager.commitOfflineInventory(batch.inventory, batch)
        ? { ok: true } : { ok: false, reason: 'save_failed' };
    }
    if (!mp.isPollutionProfileReady()) return { ok: false, reason: 'not_ready' };
    if (!this.#batch) {
      if (quantity !== 1) return { ok: false, reason: 'invalid' };
      if (ARMOR_ITEM_KEYS.includes(key)) return player.armorController.request('craft', key);
      if (key === 'arrow') {
        player.bowCombat.craft();
        return { legacy: true };
      }
      const ok = player.craftTool(key);
      if (ok) this.#restoreSlot(key, batch.hotbar);
      return { ok };
    }
    return this.#submit(key, quantity, true);
  }

  request(key, quantity) {
    if (this.player.arenaRestricted) return { ok: false, reason: 'not_ready' };
    const result = getSalvageChange(this.player.inventory, key, quantity);
    if (!result.ok) return result;
    const mp = this.mpClient;
    if (!mp.connected && !mp.accountGame && !mp.hasSharedWorld && mp.canUseOfflineTnt()) {
      const inventory = Object.fromEntries(Object.entries(result.delta).map(([item, change]) =>
        [item, (this.player.inventory[item] ?? 0) + change]));
      return this.saveManager.commitOfflineInventory(inventory)
        ? { ok: true } : { ok: false, reason: 'save_failed' };
    }
    if (!this.#supported || !mp.isPollutionProfileReady() || mp.isBlockInventoryActionPending() ||
        mp.isDoorActionPending() || mp.isWeaponUpgradePending()) return { ok: false, reason: 'not_ready' };
    return this.#submit(key, quantity, false);
  }

  #submit(key, quantity, craft) {
    const mp = this.mpClient;
    const id = `salvage-${Date.now()}-${++this.#sequence}`;
    const payload = mp.prepareProfileSave({
      ...this.player.serializeProgress(), name: this.player.playerName, updatedAt: Date.now()
    });
    if (!payload.saveSession || !Number.isSafeInteger(payload.saveSequence)) return { ok: false, reason: 'not_ready' };
    const socket = mp.socket;
    return new Promise(resolve => {
      this.#pending = { id, key, craft, name: payload.name, sequence: payload.saveSequence, resolve,
        timer: setTimeout(() => {
          if (this.#pending?.id === id && mp.socket === socket) socket.close();
        }, 4000) };
      mp.sendBowCommand({ ...payload, type: craft ? 'craft_batch' : 'craft_salvage', id, key, quantity }, true);
    });
  }

  receive(msg) {
    const pending = this.#pending;
    if (!pending || pending.id !== msg.id || pending.craft !== (msg.type === 'craft_result')) return;
    const { player } = this;
    if (player.playerName !== pending.name) return this.#finish({ ok: false, reason: 'stale' });
    if (pending.craft && msg.ok) {
      const ledger = readSalvageLedger(msg.salvageLedger);
      const patch = reconcileSalvageInventory(player.inventory, player.salvageLedger, ledger);
      if (pending.key === 'arrow') {
        Object.assign(patch, reconcileArrowCraftMaterials(player.inventory, player.arrowCraftCount, msg.arrowCraftCount));
        patch.arrow = msg.arrows;
      }
      if (ARMOR_ITEM_KEYS.includes(pending.key)) patch[pending.key] = msg.itemCount;
      player.salvageLedger = ledger;
      player.applyInventoryChange(patch, msg.arrowCraftCount);
      this.#restoreSlot(pending.key, msg.hotbar);
    } else if (!pending.craft && msg.salvageLedger) this.#apply(msg.salvageLedger, msg.arrows);
    this.#finish(msg);
  }

  disconnect() {
    this.#supported = this.#batch = false;
    if (this.#pending?.craft) {
      const { id, key, name, sequence } = this.#pending;
      this.#checking = { id, key, name, sequence };
    }
    this.#finish({ ok: false, reason: 'disconnected' });
  }

  #finish(result) {
    if (!this.#pending) return;
    const { resolve, timer } = this.#pending;
    this.#pending = null;
    clearTimeout(timer);
    resolve(result);
  }
}
