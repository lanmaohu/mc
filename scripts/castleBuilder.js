/**
 * 石城堡的选址与搭建图纸（纯逻辑，可独立自测）
 * ---------------------------------------------------------
 * 造型仿 Minecraft 掠夺者前哨站：7×7 石塔、三层、顶部雉堞，
 * 内部梯子直通顶层宝库，宝库中央有王座区与宝箱台。
 *
 * 本模块不 import blocks.js（避免自测时拖入 THREE 贴图加载），
 * 方块 id 在此镜像一份，改 blocks.js 的 id 时必须同步这里：
 *   empty=0, stone=3, ironOre=5（宝箱）, ladder=15, torch=16, doorClosed=17
 * 宝箱说明：宝箱用「铁矿石方块」充当——它是现有方块里外观最醒目
 * （银白矿石斑点）且没有任何自带交互（不像 TNT 会被点燃、木门会开关），
 * 点击交互由 player.js 的 onChestInteract 钩子按坐标拦截，
 * 镐子挖掘路径同样先过该钩子，所以宝箱不会被误挖成铁矿石掉落。
 */

import { PEACH_CANOPY } from './wildland.js';

export const CASTLE_BLOCK = Object.freeze({
  empty: 0,
  stone: 3,
  chest: 5, // blocks.ironOre.id —— 见上方说明
  ladder: 15,
  torch: 16,
  doorClosed: 17
});

export const CASTLE_SPAWN = Object.freeze({ x: 32, z: 32 });
export const CASTLE_MIN_DISTANCE = 35;
export const CASTLE_MAX_DISTANCE = 50;
export const CASTLE_HALF = 3; // 占地 7×7，中心到边 3 格
const CASTLE_FOUNDATION_OFFSET = -2;
const CASTLE_TOP_OFFSET = 14;
export const CASTLE_GUARD_TRIGGER_RADIUS = 40;
export const CASTLE_KING_GUARD_SLOT = 6;
export const CASTLE_GUARD_SLOTS = Object.freeze(Array.from({ length: CASTLE_KING_GUARD_SLOT + 1 }, (_, slot) => slot));
export const CASTLE_GUARD_TYPES = Object.freeze([
  'patrolZombie', 'patrolZombie', 'boneArcher', 'patrolZombie', 'boneArcher', 'patrolZombie', 'castleKing'
]);

export function isWithinCastleVolume(site, { x, y, z }) {
  return Boolean(site?.generated) && Math.abs(x - site.x) <= CASTLE_HALF + 0.5 &&
    Math.abs(z - site.z) <= CASTLE_HALF + 0.5 &&
    y >= site.baseY + CASTLE_FOUNDATION_OFFSET - 0.5 && y <= site.baseY + CASTLE_TOP_OFFSET + 0.5;
}

export function isCastleSite(site) {
  if (!site || ![site.x, site.z, site.baseY].every(Number.isSafeInteger)) return false;
  // 选址之后会把中心坐标取整。
  const distance = Math.hypot(site.x - CASTLE_SPAWN.x, site.z - CASTLE_SPAWN.z);
  return distance >= CASTLE_MIN_DISTANCE - 1 && distance <= CASTLE_MAX_DISTANCE + 1 &&
    site.baseY >= 2 && site.baseY <= 17;
}

// 地表判定：这些方块出现在柱子顶部说明是树冠/树干/仙人掌，换个地方
const OBSTRUCT_IDS = new Set([7, 12, 6, 11, 13, ...PEACH_CANOPY]);
// 可以作地基的地面方块
const GROUND_IDS = new Set([1, 14, 2, 8, 10, 3, 4, 5]); // grass, jungleGrass, dirt, sand, snow, stone, coalOre, ironOre
const CLOUD_ID = 9;

/**
 * 扫描一根柱子的地表高度（最高的可站立地面方块 y），不可用时返回 null。
 * @param {{ getTerrainBlockId(x,y,z): number|null, chunkSize:{height:number} }} terrain
 */
export function findSurfaceY(terrain, x, z, minSurfaceY = 6) {
  const height = terrain.chunkSize.height;
  for (let y = height - 1; y >= minSurfaceY; y--) {
    const id = terrain.getTerrainBlockId(x, y, z);
    if (id === null || id === undefined) return null;
    if (id === CASTLE_BLOCK.empty || id === CLOUD_ID) continue;
    if (OBSTRUCT_IDS.has(id)) return null;
    return GROUND_IDS.has(id) ? y : null;
  }
  return null;
}

/**
 * 在出生点 35~50 格环带内随机选址：要求 7×7 范围内地表平整（高差 ≤1）、
 * 基准面不太高（塔顶不能顶破世界高度 32）、不是玩家改过的地块。
 * @param {object} terrain 同 findSurfaceY，另需 dataStore.contains（可选）
 * @param {() => number} rng 0~1 随机源（自测可注入固定种子）
 * @returns {{ x:number, z:number, baseY:number } | null}
 */
export function findCastleSite(terrain, rng = Math.random, { minSurfaceY = 6, maxBaseY = 17, attempts = 240 } = {}) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const angle = rng() * Math.PI * 2;
    const dist = CASTLE_MIN_DISTANCE + rng() * (CASTLE_MAX_DISTANCE - CASTLE_MIN_DISTANCE);
    const cx = Math.round(CASTLE_SPAWN.x + Math.cos(angle) * dist);
    const cz = Math.round(CASTLE_SPAWN.z + Math.sin(angle) * dist);

    let baseY = -1;
    let ok = true;
    for (let dx = -CASTLE_HALF; dx <= CASTLE_HALF && ok; dx++) {
      for (let dz = -CASTLE_HALF; dz <= CASTLE_HALF && ok; dz++) {
        const surface = findSurfaceY(terrain, cx + dx, cz + dz, minSurfaceY);
        if (surface === null) { ok = false; break; }
        if (baseY === -1) baseY = surface;
        else if (Math.abs(surface - baseY) > 1) { ok = false; break; }
        baseY = Math.max(baseY, surface);
      }
    }
    if (!ok || baseY > maxBaseY) continue;

    // 任一柱子被玩家改过（dataStore 有记录）就换址，避免城堡压掉玩家建筑
    if (typeof terrain.dataStoreContains === 'function') {
      let touched = false;
      for (let dx = -CASTLE_HALF; dx <= CASTLE_HALF && !touched; dx++) {
        for (let dz = -CASTLE_HALF; dz <= CASTLE_HALF && !touched; dz++) {
          for (let y = Math.max(0, baseY - 1); y <= baseY + CASTLE_TOP_OFFSET && y < terrain.chunkSize.height; y++) {
            if (terrain.dataStoreContains(cx + dx, y, cz + dz)) { touched = true; break; }
          }
        }
      }
      if (touched) continue;
    }

    return { x: cx, z: cz, baseY };
  }
  return null;
}

function getCastleGuardPosts({ x, z, baseY }) {
  const floorY = baseY + 1;
  return [
    { x: x - 1, y: floorY + 0.5, z: z + 1 },
    { x: x + 2, y: floorY + 0.5, z: z - 1 },
    { x: x + 2, y: floorY + 4.5, z: z + 2 },
    { x: x - 2, y: floorY + 4.5, z: z - 2 },
    { x: x - 2, y: floorY + 8.5, z: z - 1 },
    { x: x + 2, y: floorY + 8.5, z: z - 1 },
    { x, y: floorY + 8.5, z: z + 1 }
  ].map((post, slot) => ({ ...post, typeKey: CASTLE_GUARD_TYPES[slot] }));
}

/**
 * 为每名守卫选择原楼层内最近的可用岗位。国王优先，保证宝库进度可继续。
 * @param {{ x:number, z:number, baseY:number }} site
 * @param {(typeKey:string, x:number, y:number, z:number) => boolean} canSpawn
 * @param {number[]} slots 尚未派出守卫的岗位编号
 * @returns {{slot:number, typeKey:string, x:number, y:number, z:number}[]}
 */
export function findCastleGuardPosts(site, canSpawn, slots = CASTLE_GUARD_SLOTS) {
  const preferred = getCastleGuardPosts(site).map((post, slot) => ({ ...post, slot }));
  const king = preferred.pop();
  const posts = [];
  const innerHalf = CASTLE_HALF - 1;

  for (const post of [king, ...preferred]) {
    if (!slots.includes(post.slot)) continue;
    let best = null;
    let bestDistanceSq = Infinity;
    for (let x = site.x - innerHalf; x <= site.x + innerHalf; x++) {
      for (let z = site.z - innerHalf; z <= site.z + innerHalf; z++) {
        const distanceSq = (x - post.x) ** 2 + (z - post.z) ** 2;
        if (distanceSq >= bestDistanceSq) continue;
        if (posts.some((p) => p.y === post.y && p.x === x && p.z === z)) continue;
        if (!canSpawn(post.typeKey, x, post.y, z)) continue;
        best = { slot: post.slot, typeKey: post.typeKey, x, y: post.y, z };
        bestDistanceSq = distanceSq;
      }
    }
    if (best) posts.push(best);
  }
  return posts;
}

/**
 * 由选址生成完整搭建图纸：方块清单（已去重）、守卫岗位、宝箱坐标。
 * 楼层结构（floorY = baseY + 1 为一层地板）：
 *   一层 floorY..+3 → 夹层板 +4 → 二层 +5..+7 → 夹层板 +8
 *   → 宝库 +9..+11 → 屋顶板 +12 → 雉堞 +13
 * @param {{ x:number, z:number, baseY:number }} site
 * @returns {{ blocks: {x,y,z,id}[], guardPosts: {typeKey,x,y,z}[], chest: {x,y,z} }}
 */
export function buildCastleLayout(site) {
  const cx = site.x;
  const cz = site.z;
  const baseY = site.baseY;
  const floorY = baseY + 1;
  const minX = cx - CASTLE_HALF;
  const maxX = cx + CASTLE_HALF;
  const minZ = cz - CASTLE_HALF;
  const maxZ = cz + CASTLE_HALF;

  const map = new Map();
  const put = (x, y, z, id) => map.set(`${x},${y},${z}`, { x, y, z, id });
  const B = CASTLE_BLOCK;

  // 地基找平：低洼柱子用石头填到 baseY
  for (let x = minX; x <= maxX; x++) {
    for (let z = minZ; z <= maxZ; z++) {
      for (let y = baseY + CASTLE_FOUNDATION_OFFSET; y <= baseY; y++) put(x, y, z, B.stone);
    }
  }

  // 一层地板（整块 7×7）
  for (let x = minX; x <= maxX; x++) {
    for (let z = minZ; z <= maxZ; z++) put(x, floorY, z, B.stone);
  }

  // 四面墙 floorY+1 .. floorY+11
  const isPerimeter = (x, z) => x === minX || x === maxX || z === minZ || z === maxZ;
  for (let y = floorY + 1; y <= floorY + 11; y++) {
    for (let x = minX; x <= maxX; x++) {
      for (let z = minZ; z <= maxZ; z++) {
        if (isPerimeter(x, z)) put(x, y, z, B.stone);
      }
    }
  }

  // 入口：南墙（maxZ）中央两格高，装一扇木门（上下两块）
  put(cx, floorY + 1, maxZ, B.doorClosed);
  put(cx, floorY + 2, maxZ, B.doorClosed);

  // 瞭望窗：东西墙在二层与宝库层各开一格（从图纸里删掉该墙块）
  for (const wy of [floorY + 6, floorY + 10]) {
    map.delete(`${minX},${wy},${cz}`);
    map.delete(`${maxX},${wy},${cz}`);
  }

  // 夹层楼板（内圈 5×5），梯子口留空
  const ladderX = cx - 1;
  const ladderZ = minZ + 1;
  for (const slabY of [floorY + 4, floorY + 8]) {
    for (let x = minX + 1; x <= maxX - 1; x++) {
      for (let z = minZ + 1; z <= maxZ - 1; z++) {
        if (x === ladderX && z === ladderZ) continue;
        put(x, slabY, z, B.stone);
      }
    }
  }

  // 梯子：一层直通宝库（贴北墙内侧）
  for (let y = floorY + 1; y <= floorY + 9; y++) put(ladderX, y, ladderZ, B.ladder);

  // 屋顶板（整块 7×7）+ 雉堞（垛口：隔一放一，角上必放）
  for (let x = minX; x <= maxX; x++) {
    for (let z = minZ; z <= maxZ; z++) put(x, floorY + 12, z, B.stone);
  }
  for (let x = minX; x <= maxX; x++) {
    for (let z = minZ; z <= maxZ; z++) {
      if (!isPerimeter(x, z)) continue;
      const isCorner = (x === minX || x === maxX) && (z === minZ || z === maxZ);
      if (isCorner || (x + z) % 2 === 0) put(x, baseY + CASTLE_TOP_OFFSET, z, B.stone);
    }
  }

  // 宝库：北侧石台 + 宝箱（铁矿石块），两侧墙边火把照明
  const chest = { x: cx, y: floorY + 10, z: minZ + 1 };
  put(cx, floorY + 9, minZ + 1, B.stone); // 宝箱台
  put(chest.x, chest.y, chest.z, B.chest);
  put(cx - 2, floorY + 10, minZ + 1, B.torch);
  put(cx + 2, floorY + 10, minZ + 1, B.torch);
  put(cx + 2, floorY + 2, maxZ - 1, B.torch); // 一层照明

  return { blocks: [...map.values()], guardPosts: getCastleGuardPosts(site), chest };
}

/**
 * 把图纸写入世界（走 world.addBlock：自动落盘存档 + 联机同步，和玩家放方块同一条路）
 * @returns {number} 实际写入的方块数
 */
export function placeCastle(world, layout, notify = true) {
  let placed = 0;
  for (const block of layout.blocks) {
    world.addBlock(block.x, block.y, block.z, block.id, notify);
    placed += 1;
  }
  return placed;
}
