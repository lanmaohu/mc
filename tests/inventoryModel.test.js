import assert from 'node:assert/strict';
import test from 'node:test';
import { Scene, Texture, TextureLoader } from 'three';
import { DataStore } from '../scripts/dataStore.js';
import { DEFAULT_HOTBAR, INVENTORY_KEYS, assignHotbarItem, normalizeHotbar } from '../scripts/inventoryModel.js';

const loadTexture = TextureLoader.prototype.load;
TextureLoader.prototype.load = () => new Texture();
const { blocks, getBlockDrops, PLACEABLE_ITEMS } = await import('../scripts/blocks.js');
const { ToolEffectsManager } = await import('../scripts/toolEffects.js');
TextureLoader.prototype.load = loadTexture;

test('old profiles keep the eight original items while saved slots are validated', () => {
  const legacy = normalizeHotbar(undefined);
  assert.deepEqual(legacy, ['dirt', 'tree', 'stone', 'sand', 'ladder', 'torch', 'door', 'tnt']);
  assert.notEqual(legacy, DEFAULT_HOTBAR);
  assert.deepEqual(normalizeHotbar(['grass', null, 'grass', 'iron', 'leaves', 'snow', 7]), [
    'grass', null, null, null, 'leaves', 'snow', null, null,
  ]);
  assert.deepEqual(normalizeHotbar(Array(8).fill(null)), Array(8).fill(null));
});

test('assigning an equipped item swaps slots and clearing never changes the input', () => {
  const newMaterial = assignHotbarItem(DEFAULT_HOTBAR, 1, 'grass');
  const swapped = assignHotbarItem(newMaterial, 4, 'grass');
  const cleared = assignHotbarItem(swapped, 4, null);

  assert.equal(DEFAULT_HOTBAR[0], 'dirt');
  assert.equal(newMaterial[0], 'grass');
  assert.equal(swapped[0], 'sand');
  assert.equal(swapped[3], 'grass');
  assert.equal(cleared[3], null);
  assert.deepEqual(assignHotbarItem(swapped, 4, 'castleKey'), swapped);
  assert.deepEqual(assignHotbarItem(swapped, 9, 'snow'), swapped);
});

test('the extra materials drop and can be placed as their matching blocks', (context) => {
  context.mock.method(Math, 'random', () => 0.24);
  for (const [key, sourceIds] of [
    ['grass', [blocks.grass.id, blocks.jungleGrass.id]],
    ['leaves', [blocks.leaves.id, blocks.jungleLeaves.id]],
    ['snow', [blocks.snow.id]],
  ]) {
    assert.ok(INVENTORY_KEYS.includes(key));
    assert.equal(PLACEABLE_ITEMS[key].blockId, blocks[key].id);
    for (const id of sourceIds) assert.deepEqual(getBlockDrops(id, { natural: false }), [key]);
  }

  assert.deepEqual(getBlockDrops(blocks.leaves.id), ['leaves', 'apple']);
  assert.deepEqual(getBlockDrops(blocks.jungleLeaves.id), ['leaves', 'apple']);
  assert.deepEqual(getBlockDrops(blocks.cactus.id), ['apple']);
  assert.deepEqual(getBlockDrops(blocks.cactus.id, { natural: false }), []);
  assert.deepEqual(getBlockDrops(blocks.ironOre.id), ['iron']);
});

test('natural leaves still drop a material without rolling a peach', (context) => {
  context.mock.method(Math, 'random', () => 0.25);
  assert.deepEqual(getBlockDrops(blocks.leaves.id), ['leaves']);
});

test('TNT can drop leaves from both sources, and only natural leaves can also drop a peach', (context) => {
  context.mock.method(Math, 'random', () => 0.2);
  const dataStore = new DataStore();
  dataStore.set(0, 0, 9, 5, 8, blocks.leaves.id);
  const terrain = new Map([
    ['7,5,8', blocks.leaves], ['8,5,8', blocks.tnt], ['9,5,8', blocks.leaves],
  ]);
  const world = {
    dataStore,
    chunkSize: { width: 16, height: 32 },
    worldToChunkCoords: (x, y, z) => ({ chunk: { x: 0, z: 0 }, block: { x, y, z } }),
    getBlock: (x, y, z) => terrain.get(`${x},${y},${z}`),
    removeBlock(x, y, z) {
      terrain.delete(`${x},${y},${z}`);
      dataStore.set(0, 0, x, y, z, blocks.empty.id);
    },
  };
  const drops = [];
  const effects = new ToolEffectsManager(new Scene(), world, null, null, {
    spawnDrop: ({ x }, type) => drops.push([x, type]),
  });

  assert.equal(effects.igniteTNT(8, 5, 8, 0.1), true);
  effects.update(0.2);
  assert.deepEqual(drops, [[7, 'leaves'], [7, 'apple'], [9, 'leaves']]);
  assert.equal(terrain.size, 0);
});
