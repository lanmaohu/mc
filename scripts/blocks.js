import { ARMOR_ITEMS } from './armorRules.js';
import { CARPET_BLOCK_ID, CARPET_HEIGHT, CARPET_TOP } from './carpetRules.js';
import { ARENA_LEAF_ID } from './arenaRules.js';
import { CRAFTING_RECIPES } from './craftingRules.js';
export { CRAFTING_RECIPES } from './craftingRules.js';
import { ICE, GLACIER, CRYSTAL, LANTERN, FIR, POWDER } from './snow/layout.js';
import { terrainBlocks } from './voxelTerrain.js';
import { BEDROCK_ID } from './worldBounds.js';
import * as THREE from 'three';
import { createToolMaterials } from './toolTextures.js';
import { THROW_POTIONS } from './throwPotions.js';
import { POTIONS } from './potions.js';
import { FIST_BLOCK_ID, SIGN_BLOCK_ID, THUNDERWOOD_ID, PLACEABLE_ITEM_KEYS } from './inventoryModel.js';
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
  texture.minFilter = THREE.NearestFilter;
  return texture;
}

const ripples = loadTexture('textures/river.svg');
ripples.wrapS = ripples.wrapT = THREE.RepeatWrapping;
ripples.repeat.set(4, 4);
export const waterMaterial = new THREE.MeshLambertMaterial({
  map: ripples, transparent: true, opacity: 0.66, side: THREE.DoubleSide
});

const textures = {
  cactusSide: loadTexture('textures/cactus_side.png'),
  cactusTop: loadTexture('textures/cactus_top.png'),
  dirt: loadTexture('textures/dirt.png'),
  grass: loadTexture('textures/grass.png'),
  grassSide: loadTexture('textures/grass_side.png'),
  coalOre: loadTexture('textures/coal_ore.png'),
  diamondOre: loadTexture('textures/diamond_ore.svg'),
  ironOre: loadTexture('textures/iron_ore.png'),
  jungleTreeSide: loadTexture('textures/jungle_tree_side.png'),
  jungleTreeTop: loadTexture('textures/jungle_tree_top.png'),
  jungleLeaves: loadTexture('textures/jungle_leaves.png'),
  leaves: loadTexture('textures/leaves.png'),
  peachLeaves: loadTexture('textures/peach_leaves.svg'),
  ripePeach: loadTexture('textures/ripe_peach.svg'),
  glowstone: loadTexture('textures/glowstone.svg'),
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

const carpetGeometry = new THREE.BoxGeometry(1, CARPET_HEIGHT, 1);
carpetGeometry.translate(0, CARPET_TOP - CARPET_HEIGHT / 2, 0);

function createCarpetTexture() {
  const size = 16;
  const yarn = [[83, 136, 53], [112, 162, 67], [132, 180, 82], [156, 202, 100]];
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const warpOnTop = (Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0;
      const shade = warpOnTop ? 2 + x % 2 : y % 2;
      pixels.set([...yarn[shade], 255], (y * size + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function iceMaterial(base, rim, shine) {
  const pixels = new Uint8Array(16 * 16 * 4);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const edge = x === 0 || y === 0;
      const glint = [6, 7, 10, 20].includes(x + y);
      const color = edge ? rim : glint ? shine : base;
      pixels.set([color >> 16, color >> 8 & 255, color & 255, 255], (y * 16 + x) * 4);
    }
  }
  const map = new THREE.DataTexture(pixels, 16, 16);
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;
  return new THREE.MeshPhongMaterial({ map, shininess: 65, specular: 0x8dcfff,
    emissive: base, emissiveIntensity: 0.19 });
}

function bedrockMaterial() {
  const pixels = new Uint8Array(16 * 16 * 4);
  const shades = [28, 44, 62, 83, 112];
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const seam = (y + Math.floor(x / 4)) % 5 === 0;
      const v = seam ? 18 : shades[(x * 13 + y * 7 + (x ^ y) * 3 + x * y) % shades.length];
      pixels.set([v, v + 4, v + 12, 255], (y * 16 + x) * 4);
    }
  }
  const map = new THREE.DataTexture(pixels, 16, 16);
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;
  return new THREE.MeshLambertMaterial({ map });
}

const doorGeometry = new THREE.BoxGeometry(0.96, 1, 0.16);
// Mirror the back UVs so the handle and hinges stay on the same physical sides.
const doorUV = doorGeometry.getAttribute('uv');
for (let i = 20; i < 24; i++) doorUV.setX(i, 1 - doorUV.getX(i));

export const blocks = {
  mushroomStem:{id:48,name:'菌柄',material:new THREE.MeshLambertMaterial({color:0xfbe7bf})},
  ivory:{id:49,name:'古兽骨',material:iceMaterial(0xe2caaa,0xffedc7,0xb8a288)},
  mushroomCap:{id:50,name:'荧光菌伞',material:new THREE.MeshLambertMaterial({color:0xfc4a68,emissive:0x9c174b})},
  lucky:{id:51,name:'幸运方块',material:iceMaterial(0xebae13,0xffed78,0xc57b1f)},
  thunderwood:{id:THUNDERWOOD_ID,name:'雷击木',material:new THREE.MeshLambertMaterial({
    map:loadTexture('textures/thunderwood.svg'),emissive:0x262046
  })},
  amethyst: {id:47, name:'紫水晶', material:iceMaterial(0x9041e4,0xf4c3ff,0x692cd8)},
  bedrock: { id: BEDROCK_ID, name: '基岩', material: bedrockMaterial() },
  lakeIce: { id: ICE, name: '湖冰', material: iceMaterial(0x7bc9f6, 0x9fddff, 0x8cd5ff) },
  glacier: { id: GLACIER, name: '冰砖', material: iceMaterial(0x57c6ec, 0xb1f5ff, 0x83dffe) },
  crystal: { id: CRYSTAL, name: '蓝冰', material: iceMaterial(0x3669c0, 0x598dea, 0x497ed6) },
  lantern: { id: LANTERN, name: '冰灯', material: new THREE.MeshBasicMaterial({ color: 0xffd476 }) },
  fir: { id: FIR, name: '雪松', material: new THREE.MeshLambertMaterial({ color: 0x246058 }) },
  powder: { id: POWDER, name: '积雪', material: new THREE.MeshLambertMaterial({
    map: textures.snow, emissive: 0x1d365c, emissiveIntensity: 0.45
  }) },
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
  diamondOre: {
    ...terrainBlocks.diamondOre,
    name: 'diamond_ore',
    material: new THREE.MeshLambertMaterial({ map: textures.diamondOre })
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
  peachLeaves: {
    ...terrainBlocks.peachLeaves,
    name: 'peachLeaves',
    material: new THREE.MeshLambertMaterial({
      map: textures.peachLeaves, emissiveMap: textures.peachLeaves, emissive: 0xffffff, emissiveIntensity: 0.08
    })
  },
  ripePeach: {
    ...terrainBlocks.ripePeach,
    name: 'ripePeach',
    material: new THREE.MeshLambertMaterial({
      map: textures.ripePeach, emissiveMap: textures.ripePeach, emissive: 0xffffff, emissiveIntensity: 0.08
    })
  },
  glowstone: {
    ...terrainBlocks.glowstone,
    name: 'glowstone',
    material: new THREE.MeshLambertMaterial({
      map: textures.glowstone, emissiveMap: textures.glowstone,
      emissive: 0xffffff, emissiveIntensity: 0.65
    })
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
    geometry: doorGeometry,
    upperMaterial: toolMats.doorUpper,
    material: toolMats.door
  },
  doorOpen: {
    ...terrainBlocks.doorOpen,
    name: 'door_open',
    visible: true,
    isSolid: false,
    isOpaque: false,
    geometry: doorGeometry,
    upperMaterial: toolMats.doorUpper,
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
  },
  carpet: {
    id: CARPET_BLOCK_ID,
    name: '地毯',
    geometry: carpetGeometry,
    material: new THREE.MeshLambertMaterial({ map: createCarpetTexture() })
  },
  sign: {
    id: SIGN_BLOCK_ID,
    name: '告示牌',
    material: new THREE.MeshLambertMaterial({ map: loadTexture('textures/sign.svg') })
  },
  arenaLeaf: {
    id: ARENA_LEAF_ID,
    name: '竞技场叶墙',
    material: new THREE.MeshLambertMaterial({ map: textures.leaves, color: 0xacdf74 })
  },

};

export const resources = [
  blocks.stone,
  blocks.coalOre,
  blocks.ironOre
];

const NON_OPAQUE_IDS = new Set([
  ...BED_BLOCK_IDS,
  CARPET_BLOCK_ID,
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

export const RESOURCE_NAMES = {
  ...Object.fromEntries(ARMOR_ITEMS.map(({ key, name }) => [key, name])),
  sign: '告示牌',
  cactus: '仙人掌',
  ...Object.fromEntries([...POTIONS, ...THROW_POTIONS].map(({ key, name }) => [key, name])),
  arrow: '箭头',
  coal: '煤炭',
  iron: '铁矿石',
  diamond: '钻石',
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
  carpet: '地毯',
  grass: '草方块',
  leaves: '树叶',
  peachLeaves: '桃花叶',
  glowstone: '萤石',
  thunderwood:'雷击木',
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
  [blocks.cactus.id]: 'cactus',
  [blocks.coalOre.id]: 'coal',
  [blocks.ironOre.id]: 'iron',
  [blocks.grass.id]: 'grass',
  [blocks.jungleGrass.id]: 'grass',
  [blocks.dirt.id]: 'dirt',
  [blocks.snow.id]: 'snow',
  [POWDER]: 'snow',
  [FIR]: 'leaves',
  [blocks.tree.id]: 'tree',
  [blocks.jungleTree.id]: 'tree',
  [blocks.leaves.id]: 'leaves',
  [blocks.jungleLeaves.id]: 'leaves',
  [blocks.peachLeaves.id]: 'peachLeaves',
  [blocks.ripePeach.id]: 'peachLeaves',
  [blocks.glowstone.id]: 'glowstone',
  [blocks.thunderwood.id]:'thunderwood',
  [blocks.stone.id]: 'stone',
  [blocks.sand.id]: 'sand',
  [blocks.ladder.id]: 'ladder',
  [blocks.torch.id]: 'torch',
  [blocks.doorClosed.id]: 'door',
  [blocks.doorOpen.id]: 'door',
  [blocks.tnt.id]: 'tnt',
  [blocks.fist.id]: 'fist',
  [blocks.pollution.id]: 'pollution',
  [blocks.sign.id]: 'sign',
  [blocks.carpet.id]: 'carpet'
};

export function getBlockDrops(blockId, { natural = true } = {}) {
  const item = BLOCK_DROP_MAP[blockId];
  const drops = item ? [item] : [];
  if(natural && blockId===51) drops.push(['glowstone','iron','coal','peachLeaves'][Math.floor(Math.random()*4)]);
  if(blockId===48 || blockId===50) drops.push('leaves');
  if(blockId===49) drops.push('stone');
  if (blockId === blocks.amethyst.id) drops.push('glowstone');
  if (natural && blockId === blocks.ripePeach.id) drops.push('apple');
  if (natural && (item === 'leaves' || blockId === blocks.cactus.id)) {
    const peachChance = item === 'leaves' ? 0.25 : 0.35;
    if (Math.random() < peachChance) drops.push('apple');
  }
  return drops;
}
