import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planCraft } from '../scripts/batchCraft.js';
import { SalvageController } from '../scripts/salvageController.js';
import { DEFAULT_HOTBAR } from '../scripts/inventoryModel.js';

test('automatic placement never moves items or duplicates an existing shortcut', () => {
  const profile = { hotbar: [...DEFAULT_HOTBAR], inventory: { tree: 3, coal: 3, leaves: 3 } };
  assert.deepEqual(planCraft(profile, 'sign', 2).hotbar, DEFAULT_HOTBAR);
  profile.hotbar[0] = null;
  assert.deepEqual(planCraft(profile, 'torch', 2).hotbar, profile.hotbar);
  assert.equal(planCraft(profile, 'harmPotion', 2).hotbar[0], 'harmPotion');
  assert.equal(profile.hotbar[0], null);
  assert.equal(profile.inventory.tree, 3);
  assert.equal(planCraft({ inventory: { tree: 2, stone: 2 }, arrowCraftCount: Number.MAX_SAFE_INTEGER },
    'arrow', 1).ok, false);
});

test('old server allows only one craft and a disconnected shared world never commits locally', () => {
  let crafts = 0;
  const player = { inventory: { tree: 5 }, hotbar: [...DEFAULT_HOTBAR], craftTool() { crafts++; return true; } };
  const mp = { connected: true, isBlockInventoryActionPending: () => false, isDoorActionPending: () => false,
    isWeaponUpgradePending: () => false, isPollutionProfileReady: () => true, hasSharedWorld: true };
  const controller = new SalvageController(player, mp, {});
  controller.initialize(true, null, {});
  assert.equal(controller.singleOnly, true);
  assert.equal(controller.craft('sign', 2).ok, false);
  assert.equal(controller.craft('sign', 1).ok, true);
  mp.connected = false;
  assert.equal(controller.craft('sign', 1).reason, 'disconnected');
  assert.equal(crafts, 1);
});
