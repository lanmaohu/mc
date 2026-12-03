import * as THREE from 'three';
import { createToolMaterials } from './toolTextures.js';

const textureLoader = new THREE.TextureLoader();
const toolMats = createToolMaterials();

function loadTexture(path) {
  const texture = textureLoader.load(path);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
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
};

export const blocks = {
  empty: {
    id: 0,
    name: 'empty',
    visible: false
  },
  grass: {
    id: 1,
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
    id: 2,
    name: 'dirt',
    material: new THREE.MeshLambertMaterial({ map: textures.dirt })
  },
  stone: {
    id: 3,
    name: 'stone',
    material: new THREE.MeshLambertMaterial({ map: textures.stone }),
    scale: { x: 30, y: 30, z: 30 },
    scarcity: 0.8
  },
  coalOre: {
    id: 4,
    name: 'coal_ore',
    material: new THREE.MeshLambertMaterial({ map: textures.coalOre }),
    scale: { x: 8, y: 6, z: 8 },
    scarcity: 0.42
  },
  ironOre: {
    id: 5,
    name: 'iron_ore',
    material: new THREE.MeshLambertMaterial({ map: textures.ironOre }),
    scale: { x: 7, y: 6, z: 7 },
    scarcity: 0.50
  },
  tree: {
    id: 6,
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
    id: 7,
    name: 'leaves',
    visible: true,
    material: new THREE.MeshLambertMaterial({ map: textures.leaves })
  },
  sand: {
    id: 8,
    name: 'sand',
    visible: true,
    material: new THREE.MeshLambertMaterial({ map: textures.sand })
  },
  cloud: {
    id: 9,
    name: 'cloud',
    visible: true,
    material: new THREE.MeshBasicMaterial({ color: 0xf0f0f0 })
  },
  snow: {
    id: 10,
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
    id: 11,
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
    id: 12,
    name: 'jungleLeaves',
    material: new THREE.MeshLambertMaterial({ map: textures.jungleLeaves })
  },
  cactus: {
    id: 13,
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
    id: 14,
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
    id: 15,
    name: 'ladder',
    visible: true,
    isSolid: false,
    isOpaque: false,
    geometry: new THREE.BoxGeometry(0.84, 1.0, 0.12),
    material: toolMats.ladder
  },
  torch: {
    id: 16,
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
    id: 18,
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
  }
};

export const resources = [
  blocks.stone,
  blocks.coalOre,
  blocks.ironOre
];

const NON_SOLID_IDS = new Set([
  blocks.empty.id,
  blocks.cloud.id,
  blocks.ladder.id,
  blocks.torch.id,
  blocks.doorOpen.id
]);

const NON_OPAQUE_IDS = new Set([
  blocks.empty.id,
  blocks.cloud.id,
  blocks.ladder.id,
  blocks.torch.id,
  blocks.doorClosed.id,
  blocks.doorOpen.id
]);

export function isSolidBlockId(id) {
  return Boolean(id) && !NON_SOLID_IDS.has(id);
}

export function isOpaqueBlockId(id) {
  return Boolean(id) && !NON_OPAQUE_IDS.has(id);
}

export const TOOLBAR_BLOCK_SLOTS = {
  1: { slot: 1, key: 'dirt', blockId: blocks.dirt.id, name: '泥土' },
  2: { slot: 2, key: 'tree', blockId: blocks.tree.id, name: '原木' },
  3: { slot: 3, key: 'stone', blockId: blocks.stone.id, name: '石头' },
  4: { slot: 4, key: 'sand', blockId: blocks.sand.id, name: '沙子' },
  5: { slot: 5, key: 'ladder', blockId: blocks.ladder.id, name: '梯子' },
  6: { slot: 6, key: 'torch', blockId: blocks.torch.id, name: '火把' },
  7: { slot: 7, key: 'door', blockId: blocks.doorClosed.id, name: '木门' },
  8: { slot: 8, key: 'tnt', blockId: blocks.tnt.id, name: 'TNT' }
};

export const CRAFTING_RECIPES = [
  { key: 'ladder', name: '梯子', icon: '🪜', outputCount: 4, cost: { tree: 2 }, desc: '贴墙摆放，靠近按 W / 空格攀爬矿洞与高墙' },
  { key: 'torch', name: '火把', icon: '🔥', outputCount: 4, cost: { tree: 1, coal: 1 }, desc: '插在地面或墙上，照亮黑夜与地下矿洞' },
  { key: 'door', name: '木门', icon: '🚪', outputCount: 1, cost: { tree: 3 }, desc: '自动建造 2 格高门，右键或按 E 开关，关门挡怪' },
  { key: 'tnt', name: '炸药 TNT', icon: '🧨', outputCount: 2, cost: { coal: 2, sand: 2 }, desc: '放好后右键或按 E 点燃，2.5 秒爆炸开矿炸怪' }
];

export const RESOURCE_NAMES = {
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
  apple: '仙桃',
  castleKey: '城堡钥匙'
};

const BLOCK_DROP_MAP = {
  [blocks.coalOre.id]: 'coal',
  [blocks.ironOre.id]: 'iron',
  [blocks.grass.id]: 'dirt',
  [blocks.jungleGrass.id]: 'dirt',
  [blocks.dirt.id]: 'dirt',
  [blocks.snow.id]: 'dirt',
  [blocks.tree.id]: 'tree',
  [blocks.jungleTree.id]: 'tree',
  [blocks.stone.id]: 'stone',
  [blocks.sand.id]: 'sand',
  [blocks.ladder.id]: 'ladder',
  [blocks.torch.id]: 'torch',
  [blocks.doorClosed.id]: 'door',
  [blocks.doorOpen.id]: 'door',
  [blocks.tnt.id]: 'tnt'
};

/**
 * 返回指定方块被挖掘后的掉落资源键（树叶/仙人掌有概率掉落回血仙桃）
 * @param {number} blockId
 * @returns {string | null}
 */
export function getBlockDrop(blockId) {
  if (blockId === blocks.leaves.id || blockId === blocks.jungleLeaves.id) {
    return Math.random() < 0.25 ? 'apple' : null;
  }
  if (blockId === blocks.cactus.id) {
    return Math.random() < 0.35 ? 'apple' : null;
  }
  return BLOCK_DROP_MAP[blockId] ?? null;
}
