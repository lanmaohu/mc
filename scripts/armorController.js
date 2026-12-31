import { healthUpgrade } from './healthRules.js';
import { terrainBlocks } from './voxelTerrain.js';
import { ARMOR_ITEM_KEYS, getArmorChange, normalizeArmor } from './armorRules.js';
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
    const inventory = profile.inventory ?? profile.armorStock;
    if (inventory) {
      for (const key of ['diamond', ...ARMOR_ITEM_KEYS]) {
        if (Number.isSafeInteger(inventory[key])) patch[key] = inventory[key];
      }
    }
    this.player.applyArmorInventory(patch, armor, ledger);
  }

  async mineDiamond(cell) {
    return this.request('mine', 'diamond', cell);
  }

  request(action, key, cell) {
    const { player, mpClient: mp, saveManager } = this;
    if ((action !== 'mine' && player.arenaRestricted) || player.isDead || this.actionPending || mp.isBlockInventoryActionPending() ||
        mp.isDoorActionPending() || mp.isWeaponUpgradePending()) return { ok: false, reason: 'not_ready' };
    const mining = action === 'mine';
    if (mining && (key !== 'diamond' || !cell || player.activeSlot !== 0 ||
        player.world.getBlock(cell.x, cell.y, cell.z)?.id !== terrainBlocks.diamondOre.id ||
        !Number.isSafeInteger(player.inventory.diamond + 1))) {
      return { ok: false, reason: 'invalid' };
    }
    const change = mining
      ? { ok: true, delta: { diamond: 1 }, armor: player.armor }
      : action === 'health' && key === 'diamond'
        ? healthUpgrade(player.inventory, player.armor, player.health, player.maxHealth)
        : getArmorChange(player.inventory, player.armor, action, key);
    if (!change.ok) return change;
    if (!mp.connected && !mp.hasSharedWorld && mp.canUseOfflineTnt()) {
      const patch = Object.fromEntries(Object.entries(change.delta).map(([item, delta]) =>
        [item, (player.inventory[item] ?? 0) + delta]));
      const edits = mining ? [{ ...cell, blockId: 0 }] : undefined;
      if (mining && !mp.solo && !mp.saveLocalCastleWorld(edits)) {
        return { ok: false, reason: 'save_failed' };
      }
      if (!saveManager.commitOfflineArmorInventory(patch, change.armor, change.vitality, edits)) {
        // World edits have only been staged on disk. Re-save the unchanged live world.
        if (mining && !mp.solo) mp.saveLocalCastleWorld();
        return { ok: false, reason: 'save_failed' };
      }
      if (mining) player.world.removeBlock(cell.x, cell.y, cell.z, false);
      return { ok: true };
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
      mp.sendBowCommand({ ...payload, type: 'armor_action', id, action, key, cell }, true);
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
