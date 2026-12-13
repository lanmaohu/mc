/**
 * 石城堡宝库的权威状态（纯逻辑，无渲染/网络依赖，服务端与客户端共用）
 * ---------------------------------------------------------
 * 与 wildlifeState.js 同风格：服务端房间存档与离线本地存档各持一份，
 * 所有状态迁移都走下面的纯函数，便于校验与自测。
 *
 * 流程：未生成 →（房主选址搭建）已生成 →（玩家接近）守卫已刷出
 *      →（王怪被击杀）钥匙掉落 →（持钥匙点宝箱）宝箱已开启（只能开一次）
 */

import { CASTLE_GUARD_SLOTS, CASTLE_GUARD_TYPES, CASTLE_KING_GUARD_SLOT } from './castleBuilder.js';
import { MOB_TYPES } from './mobs/mobRegistry.js';

export const CASTLE_GUARD_ID_PREFIX = 'castle_guard_';
const ordinarySlots = CASTLE_GUARD_SLOTS.slice(0, CASTLE_KING_GUARD_SLOT);
const maxGuardHealth = (slot) => MOB_TYPES[CASTLE_GUARD_TYPES[slot]].maxHealth;
const LEGACY_GUARD_HEALTH = { patrolZombie: 60, boneArcher: 45 };

export function castleGuardId(state, slot) {
  return CASTLE_GUARD_ID_PREFIX + [state.x, state.z, state.baseY, slot].join('_');
}

export function getCastleGuardSlot(state, mobId) {
  if (!state?.generated || typeof mobId !== 'string' || !mobId.startsWith(CASTLE_GUARD_ID_PREFIX)) return null;
  return ordinarySlots.find((slot) => castleGuardId(state, slot) === mobId) ?? null;
}

export function setCastleGuardHealth(state, slot, health) {
  if (!state?.generated || !ordinarySlots.includes(slot) || !Number.isFinite(health) || health < 0) return false;
  const previous = state.guardHealth?.[slot];
  if (!Number.isFinite(previous)) return false;
  const next = Math.ceil(health);
  if (next >= previous) return false;
  state.guardHealth[slot] = next;
  return true;
}

/** 钥匙在玩家背包中的资源键（blocks.js RESOURCE_NAMES 与 player.inventory 同步） */
export const CASTLE_KEY_RESOURCE = 'castleKey';
export const CASTLE_KEY_PICKUP_RADIUS = 1.6;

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

function readKeyPosition(value) {
  if (!value || ![value.x, value.y, value.z].every(Number.isFinite) || value.y < 0 || value.y > 64) return null;
  return { x: value.x, y: value.y, z: value.z };
}

function readId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 64 ? value : null;
}

export function createCastleState(saved) {
  const info = saved?.generated ? readCastleInfo(saved) : null;
  const kingDead = Boolean(info && saved.kingDead);
  const chestOpened = Boolean(info && saved.chestOpened);
  const keyHolder = kingDead && !chestOpened ? readId(saved.keyHolder) : null;
  const keyDrop = kingDead && !chestOpened && !keyHolder ? readKeyPosition(saved.keyDrop) : null;
  const offlineReward = chestOpened && readId(saved.offlineReward?.id) && readId(saved.offlineReward?.holder)
    ? { id: saved.offlineReward.id, holder: saved.offlineReward.holder }
    : null;
  let guardSlots = [];
  if (info && (saved.guardsSpawned || (kingDead && !Array.isArray(saved.guardSlots)))) {
    guardSlots = [...CASTLE_GUARD_SLOTS];
  } else if (info && Array.isArray(saved.guardSlots)) {
    guardSlots = CASTLE_GUARD_SLOTS.filter((slot) => saved.guardSlots.includes(slot));
  }
  // null is an unused post, zero is a confirmed defeat, and positive values restore remaining HP.
  const guardHealth = ordinarySlots.map((slot) => {
    if (!info) return null;
    if (Array.isArray(saved.guardHealth)) {
      const health = saved.guardHealth[slot];
      return typeof health === 'number' && Number.isFinite(health) && health >= 0
        ? Math.min(maxGuardHealth(slot), Math.ceil(health))
        : null;
    }
    if (kingDead || chestOpened) return 0;
    // Older saves only recorded which guards had appeared, using the pre-balance starting health.
    return guardSlots.includes(slot)
      ? (LEGACY_GUARD_HEALTH[CASTLE_GUARD_TYPES[slot]] ?? maxGuardHealth(slot)) : null;
  });
  return {
    generated: Boolean(info),
    x: info?.x ?? null,
    z: info?.z ?? null,
    baseY: info?.baseY ?? null,
    chest: info?.chest ?? null,
    guardsSpawned: guardSlots.length === CASTLE_GUARD_SLOTS.length,
    guardSlots,
    guardHealth,
    kingDead,
    chestOpened,
    keyDrop,
    keyHolder,
    offlineReward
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

export function markCastleGuardsSpawned(state, slots = CASTLE_GUARD_SLOTS) {
  if (!state?.generated || !Array.isArray(slots)) return false;
  const previous = state.guardSlots ?? [];
  const next = CASTLE_GUARD_SLOTS.filter((slot) => previous.includes(slot) || slots.includes(slot));
  let changed = next.length !== previous.length;
  for (const slot of ordinarySlots) {
    if (!slots.includes(slot) || state.guardHealth[slot] !== null) continue;
    state.guardHealth[slot] = maxGuardHealth(slot);
    changed = true;
  }
  if (!changed) return false;
  state.guardSlots = next;
  state.guardsSpawned = next.length === CASTLE_GUARD_SLOTS.length;
  return true;
}

export function markCastleKingDead(state, keyPosition) {
  if (!state?.generated || state.kingDead) return false;
  state.kingDead = true;
  if (!state.chestOpened) {
    state.keyDrop = readKeyPosition(keyPosition) ?? recoveryKeyPosition(state);
  }
  return true;
}

function recoveryKeyPosition({ chest }) {
  return { x: chest.x, y: chest.y - 0.15, z: chest.z + 1 };
}

export function recoverCastleKey(state, legacyHolder = null) {
  if (!state.kingDead || state.chestOpened || state.keyDrop || state.keyHolder) return false;
  state.keyHolder = readId(legacyHolder);
  if (!state.keyHolder) state.keyDrop = recoveryKeyPosition(state);
  return true;
}

export function releaseCastleKey(state, holder) {
  if (!holder || state.keyHolder !== holder || state.chestOpened) return false;
  state.keyHolder = null;
  state.keyDrop = recoveryKeyPosition(state);
  return true;
}

export function isWithinCastleKeyReach(position, keyDrop) {
  return keyDrop != null && Math.hypot(
    position.x - keyDrop.x,
    position.y - 0.9 - keyDrop.y,
    position.z - keyDrop.z
  ) <= CASTLE_KEY_PICKUP_RADIUS;
}

export function claimCastleKey(state, holder, position) {
  if (!readId(holder) || state.keyHolder || !isWithinCastleKeyReach(position, state.keyDrop)) return false;
  state.keyHolder = holder;
  state.keyDrop = null;
  return true;
}

export function tryOpenCastleChest(state, holder) {
  if (!holder || state.keyHolder !== holder || state.chestOpened) return false;
  state.chestOpened = true;
  state.keyHolder = null;
  return true;
}

export function addCastleRewards(inventory) {
  for (const [type, amount] of Object.entries(CASTLE_CHEST_REWARDS)) {
    inventory[type] = (inventory[type] ?? 0) + amount;
  }
}

export function reconcileCastleInventory(progress, saved, { legacy = false } = {}) {
  const inventory = { ...progress.inventory, [CASTLE_KEY_RESOURCE]: saved?.inventory?.[CASTLE_KEY_RESOURCE] ?? 0 };
  const castleRewardId = readId(saved?.castleRewardId);
  if (castleRewardId && progress.castleRewardId !== castleRewardId) {
    if (legacy) {
      for (const type of Object.keys(CASTLE_CHEST_REWARDS)) {
        inventory[type] = saved.inventory[type];
      }
    } else {
      addCastleRewards(inventory);
    }
  }
  return { ...progress, castleRewardId, inventory };
}
