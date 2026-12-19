import { ARROW_RECIPE_COST } from './bowFlight.js';
import { terrainBlocks } from './voxelTerrain.js';
import * as THREE from 'three';
import { createToolMaterials } from './toolTextures.js';
import { FIST_BLOCK_ID, PLACEABLE_ITEM_KEYS } from './inventoryModel.js';
import { POLLUTION_BLOCK_ID } from './pollutionRules.js';
import { LARGE_CASTLE_SPAWNER_ID } from './largeCastleLayout.js';
import { MONSTER_BLOCK_ID } from './monsterBlockItems.js';
import { BED_BLOCK_IDS } from './bedBlocks.js';
import { bedBlockModels } from './bedPresentation.js';

const textureLoader = new THREE.TextureLoader();
const toolMats = createToolMaterials();

function loadTexture(path) {
  const texture = textureLoader.load(path);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestMipmapLinearFilter;
  texture.generateMipmaps = true;
  return texture;
}

const textures = {
  cactusSide: loadTexture('textures/cactus_side.png'),
  cactusTop: loadTexture('textures/cactus_top.png'),
  dirt: loadTexture('textures/dirt.png'),
  grass: loadTexture('textures/grass.png'),
  grassSide: loadTexture('textures/grass_side.png'),
  coalOre: loadTexture('textures/coal_ore.png'),
  ironOre: loadTexture('textures/iron_ore.png'),
  jungleTreeSide: loadTexture('textures/jungle_tree_side.png'),
  jungleTreeTop: loadTexture('textures/jungle_tree_top.png'),
  jungleLeaves: loadTexture('textures/jungle_leaves.png'),
  leaves: loadTexture('textures/leaves.png'),
  treeSide: loadTexture('textures/tree_side.png'),
  treeTop: loadTexture('textures/tree_top.png'),
  sand: loadTexture('textures/sand.png'),
  snow: loadTexture('textures/snow.png'),
  snowSide: loadTexture('textures/snow_side.png'),
  stone: loadTexture('textures/stone.png'),
  fist: loadTexture('textures/fist.png'),
  pollution: loadTexture('textures/pollution.png'),
  monsterBlock: loadTexture('textures/monster_block.png'),
};

const monsterBlockMaterial = new THREE.MeshLambertMaterial({
  map: textures.monsterBlock, emissive: 0x632a88, emissiveIntensity: 0.28
});

export const blocks = {
  ...bedBlockModels,
  empty: {
    ...terrainBlocks.empty,
    name: 'empty',
    visible: false
  },
  grass: {
    ...terrainBlocks.grass,
    name: 'grass',
    material: [
      new THREE.MeshLambertMaterial({ map: textures.grassSide }), // right
      new THREE.MeshLambertMaterial({ map: textures.grassSide }), // left
      new THREE.MeshLambertMaterial({ map: textures.grass }), // top
      new THREE.MeshLambertMaterial({ map: textures.dirt }), // bottom
      new THREE.MeshLambertMaterial({ map: textures.grassSide }), // front
      new THREE.MeshLambertMaterial({ map: textures.grassSide })  // back
    ]
  },
  dirt: {
    ...terrainBlocks.dirt,
    name: 'dirt',
    material: new THREE.MeshLambertMaterial({ map: textures.dirt })
  },
  stone: {
    ...terrainBlocks.stone,
    name: 'stone',
    material: new THREE.MeshLambertMaterial({ map: textures.stone }),
    scale: { x: 30, y: 30, z: 30 },
    scarcity: 0.8
  },
  coalOre: {
    ...terrainBlocks.coalOre,
    name: 'coal_ore',
    material: new THREE.MeshLambertMaterial({ map: textures.coalOre })
  },
  ironOre: {
    ...terrainBlocks.ironOre,
    name: 'iron_ore',
    material: new THREE.MeshLambertMaterial({ map: textures.ironOre })
  },
  tree: {
    ...terrainBlocks.tree,
    name: 'tree',
    visible: true,
    material: [
      new THREE.MeshLambertMaterial({ map: textures.treeSide }), // right
      new THREE.MeshLambertMaterial({ map: textures.treeSide }), // left
      new THREE.MeshLambertMaterial({ map: textures.treeTop }), // top
      new THREE.MeshLambertMaterial({ map: textures.treeTop }), // bottom
      new THREE.MeshLambertMaterial({ map: textures.treeSide }), // front
      new THREE.MeshLambertMaterial({ map: textures.treeSide })  // back
    ]
  },
  leaves: {
    ...terrainBlocks.leaves,
    name: 'leaves',
    visible: true,
    material: new THREE.MeshLambertMaterial({ map: textures.leaves })
  },
  sand: {
    ...terrainBlocks.sand,
    name: 'sand',
    visible: true,
    material: new THREE.MeshLambertMaterial({ map: textures.sand })
  },
  cloud: {
    ...terrainBlocks.cloud,
    name: 'cloud',
    visible: true,
    material: new THREE.MeshBasicMaterial({ color: 0xf0f0f0 })
  },
  snow: {
    ...terrainBlocks.snow,
    name: 'snow',
    material: [
      new THREE.MeshLambertMaterial({ map: textures.snowSide }), // right
      new THREE.MeshLambertMaterial({ map: textures.snowSide }), // left
      new THREE.MeshLambertMaterial({ map: textures.snow }), // top
      new THREE.MeshLambertMaterial({ map: textures.dirt }), // bottom
      new THREE.MeshLambertMaterial({ map: textures.snowSide }), // front
      new THREE.MeshLambertMaterial({ map: textures.snowSide })  // back
    ]
  },
  jungleTree: {
    ...terrainBlocks.jungleTree,
    name: 'jungleTree',
    material: [
      new THREE.MeshLambertMaterial({ map: textures.jungleTreeSide }), // right
      new THREE.MeshLambertMaterial({ map: textures.jungleTreeSide }), // left
      new THREE.MeshLambertMaterial({ map: textures.jungleTreeTop }),  // top
      new THREE.MeshLambertMaterial({ map: textures.jungleTreeTop }),  // bottom
      new THREE.MeshLambertMaterial({ map: textures.jungleTreeSide }), // front
      new THREE.MeshLambertMaterial({ map: textures.jungleTreeSide })  // back
    ]
  },
  jungleLeaves: {
    ...terrainBlocks.jungleLeaves,
    name: 'jungleLeaves',
    material: new THREE.MeshLambertMaterial({ map: textures.jungleLeaves })
  },
  cactus: {
    ...terrainBlocks.cactus,
    name: 'cactus',
    material: [
      new THREE.MeshLambertMaterial({ map: textures.cactusSide }), // right
      new THREE.MeshLambertMaterial({ map: textures.cactusSide }), // left
      new THREE.MeshLambertMaterial({ map: textures.cactusTop }),  // top
      new THREE.MeshLambertMaterial({ map: textures.cactusTop }),  // bottom
      new THREE.MeshLambertMaterial({ map: textures.cactusSide }), // front
      new THREE.MeshLambertMaterial({ map: textures.cactusSide })  // back
    ]
  },
  jungleGrass: {
    ...terrainBlocks.jungleGrass,
    name: 'jungleGrass',
    material: [
      new THREE.MeshLambertMaterial({ color: 0x80c080, map: textures.grassSide }), // right
      new THREE.MeshLambertMaterial({ color: 0x80c080, map: textures.grassSide }), // left
      new THREE.MeshLambertMaterial({ color: 0x80c080, map: textures.grass }), // top
      new THREE.MeshLambertMaterial({ color: 0x80c080, map: textures.dirt }), // bottom
      new THREE.MeshLambertMaterial({ color: 0x80c080, map: textures.grassSide }), // front
      new THREE.MeshLambertMaterial({ color: 0x80c080, map: textures.grassSide })  // back
    ]
  },
  ladder: {
    ...terrainBlocks.ladder,
    name: 'ladder',
    visible: true,
    isSolid: false,
    isOpaque: false,
    geometry: new THREE.BoxGeometry(0.84, 1.0, 0.12),
    material: toolMats.ladder
  },
  torch: {
    ...terrainBlocks.torch,
    name: 'torch',
    visible: true,
    isSolid: false,
    isOpaque: false,
    geometry: new THREE.BoxGeometry(0.16, 0.68, 0.16),
    material: toolMats.torch
  },
  doorClosed: {
    id: 17,
    name: 'door_closed',
    visible: true,
    isSolid: true,
    isOpaque: false,
    geometry: new THREE.BoxGeometry(0.96, 1.0, 0.16),
    material: toolMats.door
  },
  doorOpen: {
    ...terrainBlocks.doorOpen,
    name: 'door_open',
    visible: true,
    isSolid: false,
    isOpaque: false,
    geometry: new THREE.BoxGeometry(0.96, 1.0, 0.16),
    material: toolMats.door
  },
  tnt: {
    id: 19,
    name: 'tnt',
    visible: true,
    isSolid: true,
    isOpaque: true,
    material: toolMats.tnt
  },
  fist: {
    id: FIST_BLOCK_ID,
    name: 'fist',
    visible: true,
    isSolid: true,
    isOpaque: true,
    material: new THREE.MeshLambertMaterial({ map: textures.fist })
  },
  castleSpawner: {
    id: LARGE_CASTLE_SPAWNER_ID,
    name: 'castle_spawner',
    visible: true,
    isSolid: true,
    isOpaque: true,
    material: monsterBlockMaterial
  },
  monsterBlock: {
    id: MONSTER_BLOCK_ID,
    name: 'monster_block',
    visible: true,
    isSolid: true,
    isOpaque: true,
    material: monsterBlockMaterial
  },
  pollution: {
    id: POLLUTION_BLOCK_ID,
    name: 'pollution',
    visible: true,
    isSolid: true,
    isOpaque: true,
    material: new THREE.MeshLambertMaterial({ map: textures.pollution })
  }
};

export const resources = [
  blocks.stone,
  blocks.coalOre,
  blocks.ironOre
];

const NON_OPAQUE_IDS = new Set([
  ...BED_BLOCK_IDS,
  blocks.empty.id,
  blocks.cloud.id,
  blocks.ladder.id,
  blocks.torch.id,
  blocks.doorClosed.id,
  blocks.doorOpen.id
]);

export { isSolidBlockId } from './voxelTerrain.js';

export function isOpaqueBlockId(id) {
  return Boolean(id) && !NON_OPAQUE_IDS.has(id);
}

export const CRAFTING_RECIPES = [
  { key: 'arrow', name: '箭头', icon: '➶', outputCount: 1, cost: ARROW_RECIPE_COST,
    desc: '选中弓并按住攻击键蓄力，每次发射消耗 1 支' },
  { key: 'bed', name: '床', icon: '🛏️', outputCount: 1, cost: { tree: 3, leaves: 2 },
    desc: '横放两格，用武器击床设为重生点，晚上可睡觉' },
  { key: 'pollution', name: '污染方块', icon: '🟪', outputCount: 1, cost: { dirt: 2, coal: 1 },
    desc: '放置后会把接触处周围的普通方块变为同一种材料' },
  { key: 'fist', name: '拳头方块', icon: '✊', outputCount: 1, cost: { stone: 4, tree: 2 }, desc: '自动攻击 4.5 格内怪物的防御炮台，放好后用 9 号武器击打认主' },
  { key: 'ladder', name: '梯子', icon: '🪜', outputCount: 4, cost: { tree: 2 }, desc: '贴墙摆放，靠近按 W / 空格攀爬矿洞与高墙' },
  { key: 'torch', name: '火把', icon: '🔥', outputCount: 4, cost: { tree: 1, coal: 1 }, desc: '插在地面或墙上，照亮黑夜与地下矿洞' },
  { key: 'door', name: '木门', icon: '🚪', outputCount: 1, cost: { tree: 3 }, desc: '自动建造 2 格高门，右键或按 E 开关，关门挡怪' },
  { key: 'tnt', name: '炸药 TNT', icon: '🧨', outputCount: 2, cost: { coal: 2, sand: 2 }, desc: '放好后右键或按 E 点燃，2.5 秒爆炸开矿炸怪' }
];

export const RESOURCE_NAMES = {
  arrow: '箭头',
  coal: '煤炭',
  iron: '铁矿石',
  dirt: '泥土',
  tree: '原木',
  stone: '石头',
  sand: '沙子',
  ladder: '梯子',
  torch: '火把',
  door: '木门',
  tnt: 'TNT',
  fist: '拳头方块',
  pollution: '污染方块',
  monsterBlock: '怪兽方块',
  bed: '床',
  grass: '草方块',
  leaves: '树叶',
  snow: '雪块',
  apple: '仙桃',
  castleKey: '城堡钥匙'
};

const craftedItems = new Set(CRAFTING_RECIPES.map((recipe) => recipe.key));

export const PLACEABLE_ITEMS = Object.fromEntries(PLACEABLE_ITEM_KEYS.map((key) => [key, {
  key,
  name: RESOURCE_NAMES[key],
  blockId: blocks[key === 'door' ? 'doorClosed' : key].id,
  crafted: craftedItems.has(key),
}]));

const BLOCK_DROP_MAP = {
  [blocks.coalOre.id]: 'coal',
  [blocks.ironOre.id]: 'iron',
  [blocks.grass.id]: 'grass',
  [blocks.jungleGrass.id]: 'grass',
  [blocks.dirt.id]: 'dirt',
  [blocks.snow.id]: 'snow',
  [blocks.tree.id]: 'tree',
  [blocks.jungleTree.id]: 'tree',
  [blocks.leaves.id]: 'leaves',
  [blocks.jungleLeaves.id]: 'leaves',
  [blocks.stone.id]: 'stone',
  [blocks.sand.id]: 'sand',
  [blocks.ladder.id]: 'ladder',
  [blocks.torch.id]: 'torch',
  [blocks.doorClosed.id]: 'door',
  [blocks.doorOpen.id]: 'door',
  [blocks.tnt.id]: 'tnt',
  [blocks.fist.id]: 'fist',
  [blocks.pollution.id]: 'pollution'
};

export function getBlockDrops(blockId, { natural = true } = {}) {
  const item = BLOCK_DROP_MAP[blockId];
  const drops = item ? [item] : [];
  if (natural && (item === 'leaves' || blockId === blocks.cactus.id)) {
    const peachChance = item === 'leaves' ? 0.25 : 0.35;
    if (Math.random() < peachChance) drops.push('apple');
  }
  return drops;
}
