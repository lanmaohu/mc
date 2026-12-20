import { getSalvageChange } from './craftingRules.js';
import { readSalvageLedger, reconcileSalvageInventory } from './salvageLedger.js';

export class SalvageController {
  #pending = null;
  #sequence = 0;
  #supported = false;

  constructor(player, mpClient, saveManager) {
    this.player = player;
    this.mpClient = mpClient;
    this.saveManager = saveManager;
  }

  get actionPending() { return this.#pending !== null; }

  initialize(supported, profile) {
    this.#supported = supported === true;
    if (this.#supported) this.reconcile(profile);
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
    this.player.applyArrowInventory(change);
  }

  request(key, quantity) {
    const result = getSalvageChange(this.player.inventory, key, quantity);
    if (!result.ok) return result;
    const mp = this.mpClient;
    if (!mp.connected && mp.canUseOfflineTnt()) {
      const inventory = Object.fromEntries(Object.entries(result.delta).map(([item, change]) =>
        [item, (this.player.inventory[item] ?? 0) + change]));
      return this.saveManager.commitOfflineArrowInventory(inventory)
        ? { ok: true } : { ok: false, reason: 'save_failed' };
    }
    if (!this.#supported || !mp.isPollutionProfileReady() || mp.isBlockInventoryActionPending() ||
        mp.isDoorActionPending() || mp.isWeaponUpgradePending()) return { ok: false, reason: 'not_ready' };
    const id = `salvage-${Date.now()}-${++this.#sequence}`;
    const payload = mp.prepareProfileSave({
      ...this.player.serializeProgress(), name: this.player.playerName, updatedAt: Date.now()
    });
    return new Promise(resolve => {
      this.#pending = { id, resolve, timer: setTimeout(() => mp.socket?.close(), 4000) };
      mp.sendBowCommand({ ...payload, type: 'craft_salvage', id, key, quantity }, true);
    });
  }

  receive(msg) {
    if (this.#pending?.id !== msg.id) return;
    if (msg.salvageLedger) this.#apply(msg.salvageLedger, msg.arrows);
    this.#finish(msg);
  }

  disconnect() {
    this.#supported = false;
    this.#finish({ ok: false, reason: 'not_ready' });
  }

  #finish(result) {
    if (!this.#pending) return;
    const { resolve, timer } = this.#pending;
    this.#pending = null;
    clearTimeout(timer);
    resolve(result);
  }
}
