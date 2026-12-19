import assert from 'node:assert/strict';
import test from 'node:test';
import { MonsterBlockController } from '../scripts/monsterBlockController.js';
import { TORCH_BLOCK_ID } from '../scripts/inventoryModel.js';
import { MONSTER_BLOCK_ID } from '../scripts/monsterBlockItems.js';

const source = { x: 10, y: 7, z: 12 };
const destination = { x: 11, y: 7, z: 12 };
const key = ({ x, y, z }) => [x, y, z].join(',');

function fixture() {
  const before = { [key(source)]: MONSTER_BLOCK_ID };
  const disk = { edits: { ...before }, transactions: [], receipts: new Set(), inventory: 0 };
  const edits = { ...before };
  const listeners = [];
  const player = { playerName: 'Player', isActive: true, isDead: false, inventory: { monsterBlock: 0 },
    position: { x: 12, y: 9, z: 15 } };
  const world = {
    offlineMonsterBlocks: [],
    chunkSize: { height: 32 },
    params: { terrain: { waterOffset: 4 } },
    addBlockChangeListener(listener) { listeners.push(listener); },
    getTerrainBlockId(x, y, z) { return edits[key({ x, y, z })] ?? 0; },
    getMonsterBlockSources() { return [source, destination].filter(point => edits[key(point)] === MONSTER_BLOCK_ID); },
  };
  const mobManager = {
    remotePlayers: [], mobs: [],
    canSpawnMobAt: () => true,
    spawnMobAtPosition(_type, position) {
      this.mobs.push({ position, state: 'patrol' });
      return true;
    }
  };
  let failWorld = false;
  let failProfile = false;
  let simulate = true;
  const mpClient = {
    connected: false,
    canUseOfflineTnt: () => true,
    canSimulateMonsterBlocks: () => simulate,
    saveLocalCastleWorld(changes) {
      if (failWorld) return false;
      disk.transactions = structuredClone(world.offlineMonsterBlocks);
      for (const edit of changes) disk.edits[key(edit)] = edit.blockId;
      return true;
    },
    applyTntEdits(changes) {
      for (const edit of changes) {
        edits[key(edit)] = edit.blockId;
        for (const listener of listeners) listener(edit.x, edit.y, edit.z, edit.blockId);
      }
    }
  };
  const saveManager = {
    profileHydrated: true,
    stageOfflineWorldItem: () => true,
    commitOfflineMonsterBlock(transaction) {
      if (disk.receipts.has(transaction.id)) return false;
      if (failProfile) return null;
      disk.inventory += transaction.delta;
      disk.receipts.add(transaction.id);
      player.inventory.monsterBlock = disk.inventory;
      return true;
    }
  };
  const open = () => new MonsterBlockController({ world, player, mobManager, mpClient, saveManager });
  return {
    disk, world, mobManager, player, mpClient, open,
    failWorld(value) { failWorld = value; },
    failProfile(value) { failProfile = value; },
    simulate(value) { simulate = value; }
  };
}

test('an offline world write and a profile receipt survive a reload between mining and adding inventory', () => {
  const game = fixture();
  const first = game.open();
  game.failProfile(true);
  assert.equal(first.act('break', source), true);
  assert.equal(game.disk.inventory, 0);
  assert.equal(game.disk.edits[key(source)], 0);
  assert.equal(game.disk.transactions.length, 1);

  game.failProfile(false);
  game.world.offlineMonsterBlocks = structuredClone(game.disk.transactions);
  const reopened = game.open();
  reopened.update(0.25);
  assert.equal(game.disk.inventory, 1);
  assert.equal(game.disk.transactions.length, 0);
  reopened.update(0.25);
  assert.equal(game.player.inventory.monsterBlock, 1);
  game.failWorld(true);
  assert.equal(reopened.act('place', destination), false);
  assert.equal(game.disk.inventory, 1);
  assert.equal(game.disk.edits[key(destination)], undefined);
  game.failWorld(false);
  assert.equal(reopened.act('place', destination), true);
  assert.equal(game.disk.inventory, 0);
  assert.equal(game.disk.edits[key(destination)], MONSTER_BLOCK_ID);
});

test('a new room host waits five full seconds and an adjacent torch pauses spawning under a roof', () => {
  const game = fixture();
  const client = game.open();
  game.mpClient.connected = true;
  game.simulate(false);
  client.update(5);
  assert.equal(game.mobManager.mobs.length, 0);
  game.simulate(true);
  client.resetSpawning();
  client.update(0.25);
  client.update(4.75);
  assert.equal(game.mobManager.mobs.length, 0);
  const torch = { ...source, x: source.x - 1 };
  game.mpClient.applyTntEdits([{ ...source, y: 12, blockId: 3 }]);
  client.update(0.25);
  assert.equal(game.mobManager.mobs.length, 1);
  game.mobManager.mobs.length = 0;
  game.mpClient.applyTntEdits([{ ...torch, blockId: TORCH_BLOCK_ID }]);
  client.update(10);
  assert.equal(game.mobManager.mobs.length, 0);
  game.mpClient.applyTntEdits([{ ...torch, blockId: 0 }]);
  client.update(0.25);
  client.update(4.75);
  game.mpClient.applyTntEdits([{ ...torch, blockId: TORCH_BLOCK_ID }, { ...torch, blockId: 0 }]);
  client.update(0.25);
  client.update(4.75);
  assert.equal(game.mobManager.mobs.length, 0);
  client.update(0.25);
  assert.equal(game.mobManager.mobs.length, 1);
});
