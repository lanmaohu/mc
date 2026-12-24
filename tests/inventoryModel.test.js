import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { MeshLambertMaterial, Scene, Texture, TextureLoader } from 'three';
import { DataStore } from '../scripts/dataStore.js';
import {
  DEFAULT_HOTBAR,
  FIST_BLOCK_ID,
  INVENTORY_KEYS,
  PLACEABLE_ITEM_KEYS,
  assignHotbarItem,
  normalizeHotbar,
} from '../scripts/inventoryModel.js';

const loadTexture = TextureLoader.prototype.load;
TextureLoader.prototype.load = () => new Texture();
const { CRAFTING_RECIPES, blocks, getBlockDrops, isOpaqueBlockId, isSolidBlockId, PLACEABLE_ITEMS } =
  await import('../scripts/blocks.js');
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

test('fist catalog entry is a placeable opaque block with its own inventory image', () => {
  const texture = readFileSync(new URL('../public/textures/fist.png', import.meta.url));
  const recipe = CRAFTING_RECIPES.find(({ key }) => key === 'fist');

  assert.equal(FIST_BLOCK_ID, 20);
  assert.equal(blocks.fist.id, FIST_BLOCK_ID);
  assert.equal(blocks.fist.material instanceof MeshLambertMaterial, true);
  assert.equal(blocks.fist.material.map instanceof Texture, true);
  assert.equal(isSolidBlockId(blocks.fist.id), true);
  assert.equal(isOpaqueBlockId(blocks.fist.id), true);
  assert.deepEqual(texture.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  assert.equal(texture.readUInt32BE(16), 16);
  assert.equal(texture.readUInt32BE(20), 16);

  assert.ok(INVENTORY_KEYS.includes('fist'));
  assert.ok(PLACEABLE_ITEM_KEYS.includes('fist'));
  assert.equal(DEFAULT_HOTBAR.includes('fist'), false);
  assert.equal(assignHotbarItem(DEFAULT_HOTBAR, 1, 'fist')[0], 'fist');
  assert.equal(DEFAULT_HOTBAR[0], 'dirt');
  assert.deepEqual(PLACEABLE_ITEMS.fist, {
    key: 'fist',
    name: '拳头方块',
    blockId: FIST_BLOCK_ID,
    crafted: true,
  });
  assert.equal(recipe.name, '拳头方块');
  assert.equal(recipe.outputCount, 1);
  assert.deepEqual(recipe.cost, { stone: 4, tree: 2 });
});

test('fist blocks drop their matching material from every source', () => {
  assert.deepEqual(getBlockDrops(blocks.fist.id), ['fist']);
  assert.deepEqual(getBlockDrops(blocks.fist.id, { natural: false }), ['fist']);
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
  assert.deepEqual(getBlockDrops(blocks.cactus.id), ['cactus', 'apple']);
  assert.deepEqual(getBlockDrops(blocks.cactus.id, { natural: false }), ['cactus']);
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
    ['7,5,8', blocks.leaves.id], ['9,5,8', blocks.leaves.id],
  ]);
  const world = {
    dataStore,
    chunkSize: { width: 16, height: 32 },
    worldToChunkCoords: (x, y, z) => ({ chunk: { x: 0, z: 0 }, block: { x, y, z } }),
    canEditTerrain: () => true,
    getTerrainBlockId: (x, y, z) => terrain.get(`${x},${y},${z}`) ?? blocks.empty.id,
  };
  const effects = new ToolEffectsManager(new Scene(), world, null, null, null);
  const { loot } = effects.planTntExplosion({ x: 8, y: 5, z: 8 });
  assert.deepEqual(loot.map(({ x, type }) => [x, type]), [[7, 'leaves'], [7, 'apple'], [9, 'leaves']]);
});

test('diamond ore is distinct from existing blocks and has no second generic pickup path', () => {
  const id = blocks.diamondOre.id;
  assert.equal(Object.values(blocks).filter(block => block.id === id).length, 1);
  assert.deepEqual(getBlockDrops(id), []);
  assert.ok(INVENTORY_KEYS.includes('diamond'));
  assert.ok(!PLACEABLE_ITEM_KEYS.includes('diamond'));
  assert.ok(!CRAFTING_RECIPES.some(recipe => recipe.key.startsWith('diamond')));
  assert.equal(normalizeHotbar(['diamond'])[0], null);
});
