import assert from 'node:assert/strict';
import test from 'node:test';
import { TntController } from '../scripts/tntController.js';
import {
  applyOfflineTntPickup, readOfflineTntReceipts, readTntState
} from '../scripts/tntState.js';

const WORLD_KEY = 'mc_offline_world_localhost';
const PROFILE_KEY = 'mc_save_profile_SOLO';
const drop = {
  id: 'drop-stable-1',
  x: 40,
  y: 9.72,
  z: 40,
  type: 'iron',
  owner: 'SOLO',
  expiresAt: 9_999_999_999_999
};

class MemoryStorage {
  entries = new Map();
  failProfileWrite = false;

  getItem(key) { return this.entries.get(key) ?? null; }
  setItem(key, value) {
    if (this.failProfileWrite && key === PROFILE_KEY) throw new Error('profile storage full');
    this.entries.set(key, String(value));
  }
  removeItem(key) { this.entries.delete(key); }
}

function setWindow(host) {
  globalThis.window = { location: { host } };
}

function seed(storage, tnt, { iron = 0, health = 90 } = {}) {
  storage.setItem(PROFILE_KEY, JSON.stringify({
    name: 'SOLO',
    inventory: { iron },
    health,
    tntCollected: {},
    offlineTntReceipts: [],
    updatedAt: 1
  }));
  storage.setItem(WORLD_KEY, JSON.stringify({
    params: {},
    data: {},
    castle: null,
    fists: [],
    doors: [],
    tnt: readTntState(tnt)
  }));
}

function storedWorld(storage) {
  return JSON.parse(storage.getItem(WORLD_KEY));
}

function openGame(storage) {
  setWindow('localhost');
  const profile = JSON.parse(storage.getItem(PROFILE_KEY));
  const resources = [];
  const inventoryListeners = [];
  const player = {
    playerName: 'SOLO',
    isActive: true,
    isDead: false,
    maxHealth: 100,
    health: profile.health ?? 100,
    position: { x: drop.x, y: drop.y + 0.95, z: drop.z },
    inventory: { ...profile.inventory },
    offlineTntReceipts: readOfflineTntReceipts(profile.offlineTntReceipts),
    addResource(type, amount) {
      resources.push([type, amount]);
      if (type === 'apple') this.health = Math.min(this.maxHealth, this.health + amount * 20);
      else this.inventory[type] += amount;
      for (const listener of inventoryListeners) listener(this.inventory);
    },
    serializeProgress() {
      return {
        inventory: { ...this.inventory },
        health: this.health,
        offlineTntReceipts: [...this.offlineTntReceipts]
      };
    },
    restoreProgress(next) {
      this.inventory = { ...next.inventory };
      this.health = next.health ?? 100;
      this.offlineTntReceipts = readOfflineTntReceipts(next.offlineTntReceipts);
    }
  };
  const world = {
    offlineTnt: readTntState(storedWorld(storage).tnt),
    failCleanup: false
  };
  const mpClient = {
    hasSharedWorld: false,
    connected: false,
    canUseOfflineTnt: () => true,
    saveLocalCastleWorld() {
      if (world.failCleanup && (world.offlineTnt?.pendingPickups?.length ?? 0) === 0) return false;
      const snapshot = storedWorld(storage);
      storage.setItem(WORLD_KEY, JSON.stringify({ ...snapshot, tnt: world.offlineTnt }));
      return true;
    },
    applyTntEdits() {}
  };
  const saveManager = {
    profileHydrated: true,
    saveNowCalls: 0,
    commitOfflineTntPickup(claim) {
      if (claim.owner !== player.playerName || claim.world !== 'localhost') return false;
      const result = applyOfflineTntPickup(player.serializeProgress(), claim, player.maxHealth);
      if (!result) return false;
      if (!result.applied) return true;
      try {
        storage.setItem(PROFILE_KEY, JSON.stringify({
          ...result.progress,
          name: player.playerName,
          updatedAt: 2
        }));
      } catch {
        return false;
      }
      player.offlineTntReceipts = result.progress.offlineTntReceipts;
      player.addResource(result.receipt.type, 1);
      if (result.receipt.type === 'apple') player.health = result.progress.health;
      else player.inventory[result.receipt.type] = result.progress.inventory[result.receipt.type];
      return true;
    },
    saveNow() { this.saveNowCalls += 1; },
    loadNow() {
      const snapshot = storedWorld(storage);
      world.offlineTnt = readTntState(snapshot.tnt);
      player.restoreProgress(JSON.parse(storage.getItem(PROFILE_KEY)));
      this.onOfflineTntProfileHydrated?.();
    }
  };
  const tnt = new TntController({
    world,
    player,
    mpClient,
    toolEffects: {
      syncTntFuses() {},
      planTntExplosion() { return { cells: [], loot: [] }; },
      showTntExplosion() {}
    },
    dropManager: { applyTntDrops() {}, animateTntDrops() {} },
    hud: { showToast() {} },
    saveManager
  });
  return { world, player, saveManager, tnt, resources };
}

test('offline pickup receipts add materials and apply the same capped apple healing once', (t) => {
  t.after(() => { delete globalThis.window; });
  assert.deepEqual(readTntState({ drops: [drop] }).pendingPickups, []);
  assert.deepEqual(readOfflineTntReceipts(undefined), []);
  const claim = {
    dropId: drop.id, owner: drop.owner, world: 'localhost', type: drop.type, stagedAt: 10
  };
  const iron = applyOfflineTntPickup(
    { inventory: { iron: 2 }, health: 90, tntCollected: { iron: 7 }, offlineTntReceipts: [] },
    claim,
    100
  );
  assert.equal(iron.applied, true);
  assert.equal(iron.progress.inventory.iron, 3);
  assert.deepEqual(iron.progress.tntCollected, { iron: 7 });
  assert.equal(iron.progress.offlineTntReceipts[0].dropId, drop.id);
  assert.equal(applyOfflineTntPickup(iron.progress, claim, 100).applied, false);

  const apple = { ...claim, dropId: 'drop-apple', type: 'apple' };
  assert.equal(applyOfflineTntPickup({ inventory: {}, health: 90 }, apple, 100).progress.health, 100);
  assert.equal(applyOfflineTntPickup({ inventory: {}, health: 100 }, apple, 100).progress.health, 100);
});

test('a failed character write leaves the drop staged, then hydration retries it once', (t) => {
  t.after(() => { delete globalThis.window; });
  const storage = new MemoryStorage();
  seed(storage, { drops: [drop] }, { iron: 0 });

  const first = openGame(storage);
  first.saveManager.loadNow();
  storage.failProfileWrite = true;
  first.tnt.update(0);

  assert.equal(first.player.inventory.iron, 0);
  assert.equal(first.resources.length, 0);
  assert.equal(first.saveManager.saveNowCalls, 0);
  assert.equal(storedWorld(storage).tnt.drops[0].id, drop.id);
  assert.equal(storedWorld(storage).tnt.pendingPickups[0].dropId, drop.id);
  assert.equal(JSON.parse(storage.getItem(PROFILE_KEY)).inventory.iron, 0);

  storage.failProfileWrite = false;
  const reopened = openGame(storage);
  reopened.saveManager.loadNow();

  assert.equal(reopened.player.inventory.iron, 1);
  assert.equal(reopened.resources.filter(([type]) => type === 'iron').length, 1);
  assert.equal(reopened.player.offlineTntReceipts[0].dropId, drop.id);
  assert.equal(storedWorld(storage).tnt.drops.length, 0);
  assert.equal(storedWorld(storage).tnt.pendingPickups.length, 0);
  assert.equal(JSON.parse(storage.getItem(PROFILE_KEY)).inventory.iron, 1);

  const reopenedAgain = openGame(storage);
  reopenedAgain.saveManager.loadNow();
  assert.equal(reopenedAgain.player.inventory.iron, 1);
  assert.equal(reopenedAgain.resources.length, 0);
});

test('a saved receipt deduplicates retry when world cleanup fails', (t) => {
  t.after(() => { delete globalThis.window; });
  const storage = new MemoryStorage();
  seed(storage, { drops: [drop] }, { iron: 0 });
  const game = openGame(storage);
  game.saveManager.loadNow();
  game.world.failCleanup = true;

  game.tnt.update(0);
  assert.equal(game.player.inventory.iron, 1);
  assert.equal(game.resources.length, 1);
  assert.equal(game.saveManager.saveNowCalls, 0);
  assert.equal(storedWorld(storage).tnt.pendingPickups.length, 1);
  assert.equal(storedWorld(storage).tnt.drops.length, 1);
  assert.equal(JSON.parse(storage.getItem(PROFILE_KEY)).offlineTntReceipts.length, 1);

  game.world.failCleanup = false;
  game.saveManager.loadNow();
  assert.equal(game.player.inventory.iron, 1);
  assert.equal(game.resources.length, 1);
  assert.equal(storedWorld(storage).tnt.pendingPickups.length, 0);
  assert.equal(storedWorld(storage).tnt.drops.length, 0);
});

test('pending pickups from another owner or world stay isolated during hydration', (t) => {
  t.after(() => { delete globalThis.window; });
  const storage = new MemoryStorage();
  const otherOwner = { ...drop, id: 'drop-owner', owner: 'ALICE' };
  const otherWorld = { ...drop, id: 'drop-world' };
  seed(storage, {
    drops: [otherOwner, otherWorld],
    pendingPickups: [
      { dropId: otherOwner.id, owner: 'ALICE', world: 'localhost', type: 'iron', stagedAt: 1 },
      { dropId: otherWorld.id, owner: 'SOLO', world: 'other-host', type: 'iron', stagedAt: 2 }
    ]
  });

  const game = openGame(storage);
  game.saveManager.loadNow();
  assert.equal(game.resources.length, 0);
  assert.equal(game.world.offlineTnt.pendingPickups.length, 2);
  assert.equal(game.world.offlineTnt.drops.length, 2);
});
