/**
 * 石城堡宝库的权威状态（纯逻辑，无渲染/网络依赖，服务端与客户端共用）
 * ---------------------------------------------------------
 * 与 wildlifeState.js 同风格：服务端房间存档与离线本地存档各持一份，
 * 所有状态迁移都走下面的纯函数，便于校验与自测。
 *
 * 流程：未生成 →（房主选址搭建）已生成 →（玩家接近）守卫已刷出
 *      →（王怪被击杀）钥匙掉落 →（持钥匙点宝箱）宝箱已开启（只能开一次）
 */

/** 钥匙在玩家背包中的资源键（blocks.js RESOURCE_NAMES 与 player.inventory 同步） */
export const CASTLE_KEY_RESOURCE = 'castleKey';

/** 宝箱奖励：全部为游戏现有物品，数量给得比较足 */
export const CASTLE_CHEST_REWARDS = Object.freeze({
  tree: 32,
  stone: 32,
  ladder: 12,
  torch: 12,
  door: 2,
  tnt: 4
});

function isInt(value) {
  return Number.isSafeInteger(value);
}

function readCastleInfo(value) {
  if (!value || typeof value !== 'object') return null;
  const { x, z, baseY } = value;
  const chest = value.chest;
  if (!isInt(x) || !isInt(z) || !isInt(baseY)) return null;
  if (!chest || !isInt(chest.x) || !isInt(chest.y) || !isInt(chest.z)) return null;
  return { x, z, baseY, chest: { x: chest.x, y: chest.y, z: chest.z } };
}

export function createCastleState(saved) {
  const info = saved?.generated ? readCastleInfo(saved) : null;
  return {
    generated: Boolean(info),
    x: info?.x ?? null,
    z: info?.z ?? null,
    baseY: info?.baseY ?? null,
    chest: info?.chest ?? null,
    guardsSpawned: Boolean(info && saved.guardsSpawned),
    kingDead: Boolean(info && saved.kingDead),
    chestOpened: Boolean(info && saved.chestOpened)
  };
}

/**
 * 记录城堡已生成（选址 + 宝箱坐标由房主搭建时确定）。重复调用不覆盖。
 * @returns {boolean} 是否发生了状态变化
 */
export function markCastleGenerated(state, info) {
  if (!state || state.generated) return false;
  const clean = readCastleInfo({ ...info, generated: true });
  if (!clean) return false;
  state.generated = true;
  state.x = clean.x;
  state.z = clean.z;
  state.baseY = clean.baseY;
  state.chest = clean.chest;
  return true;
}

export function markCastleGuardsSpawned(state) {
  if (!state?.generated || state.guardsSpawned) return false;
  state.guardsSpawned = true;
  return true;
}

export function markCastleKingDead(state) {
  if (!state?.generated || state.kingDead) return false;
  state.kingDead = true;
  return true;
}

/**
 * 尝试开启宝箱：只有已生成且从未开启过时成功，并原子地标记为已开启。
 * 钥匙的持有校验由调用方负责（服务端查存档背包 / 离线查本地背包）。
 * @returns {boolean} 是否开启成功
 */
export function tryOpenCastleChest(state) {
  if (!state?.generated || state.chestOpened) return false;
  state.chestOpened = true;
  return true;
}
