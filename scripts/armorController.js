import { getArmorChange, normalizeArmor } from './armorRules.js';
import { readSalvageLedger, reconcileSalvageInventory } from './salvageLedger.js';

export class ArmorController {
  #supported = false;
  #pending = null;
  #sequence = 0;
  #scope = Math.random().toString(36).slice(2);

  constructor(player, mpClient, saveManager) {
    this.player = player;
    this.mpClient = mpClient;
    this.saveManager = saveManager;
  }

  get actionPending() { return this.#pending !== null; }

  initialize(supported, profile) {
    this.#supported = supported === true;
    this.reconcile(profile);
  }

  reconcile(profile) {
    if (!this.#supported || !profile) return;
    const armor = normalizeArmor(profile.armor);
    const ledger = readSalvageLedger(profile.salvageLedger);
    const patch = reconcileSalvageInventory(this.player.inventory, this.player.salvageLedger, ledger);
    delete patch.arrow;
    this.player.applyArmorInventory(patch, armor, ledger);
  }

  request(action, key) {
    const { player, mpClient: mp, saveManager } = this;
    if (player.isDead || this.actionPending || mp.isBlockInventoryActionPending() ||
        mp.isDoorActionPending() || mp.isWeaponUpgradePending()) return { ok: false, reason: 'not_ready' };
    const change = getArmorChange(player.inventory, player.armor, action, key);
    if (!change.ok) return change;
    if (!mp.connected && !mp.hasSharedWorld && mp.canUseOfflineTnt()) {
      const patch = Object.fromEntries(Object.entries(change.delta).map(([item, delta]) =>
        [item, (player.inventory[item] ?? 0) + delta]));
      return saveManager.commitOfflineArmorInventory(patch, change.armor)
        ? { ok: true } : { ok: false, reason: 'save_failed' };
    }
    if (!this.#supported || !mp.isPollutionProfileReady()) return { ok: false, reason: 'not_ready' };

    const id = `armor-${this.#scope}-${++this.#sequence}`;
    const name = player.playerName;
    const payload = mp.prepareProfileSave({ ...player.serializeProgress(), name, updatedAt: Date.now() });
    if (!payload.saveSession || !Number.isSafeInteger(payload.saveSequence)) return { ok: false, reason: 'not_ready' };
    const socket = mp.socket;
    return new Promise(resolve => {
      this.#pending = { id, name, resolve, timer: setTimeout(() => {
        this.#finish({ ok: false, reason: 'timeout' });
        if (mp.socket === socket) socket?.close();
      }, 4000) };
      mp.sendBowCommand({ ...payload, type: 'armor_action', id, action, key }, true);
    });
  }

  receive(msg) {
    if (this.#pending?.id !== msg.id) return;
    if (this.player.playerName !== this.#pending.name) {
      this.#finish({ ok: false, reason: 'stale' });
      return;
    }
    if (msg.armor && msg.salvageLedger) this.reconcile(msg);
    this.#finish(msg);
  }

  disconnect() {
    this.#supported = false;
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
