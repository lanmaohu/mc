import { DIAMOND_ARMOR } from './armorRules.js';

export const DRINK_MS = 3000;
export const EFFECT_MS = 60000;

export const POTIONS = [
  { key: 'healthPotion', name: '恢复药水', icon: '❤️', ingredient: 'stone', effect: '恢复 30 点生命' },
  { key: 'jumpPotion', name: '跳跃提升药水', icon: '🪶', ingredient: 'tree', effect: '跳跃高度 +20%' },
  { key: 'speedPotion', name: '速度药水', icon: '⚡', ingredient: 'sand', effect: '移动速度 +30%' },
  { key: 'doubleJumpPotion', name: '二段跳药水', icon: '🪽', ingredient: 'dirt', effect: '起跳后可再跳一次' },
  { key: 'invisibilityPotion', name: '隐身药水', icon: '👻', ingredient: 'door', effect: '身体、铁镐和剑隐身，盔甲和其他手持物可见；摆脱怪物追击，攻击不显形' },
  { key: 'attackPotion', name: '攻击药水', icon: '⚔️', ingredient: 'torch', effect: '近战和弓箭直接伤害 +20%' },
  { key: 'resistancePotion', name: '抗性药水', icon: '🛡️', ingredient: 'iron', effect: '护甲结算后再减伤 40%，穿齐钻石套装时无敌' }
];

export const POTION_KEYS = POTIONS.map(item => item.key);

export function hasAttackPotion(profile) {
  return profile?.potionEffects?.attackPotion > Date.now();
}

export function directAttackDamage(damage, boosted) {
  return boosted ? Math.round(damage * 1.2) : damage;
}

// Derive this at impact time so armor changes never restart the potion clock.
export function isInvulnerable(armor, effects, now = Date.now()) {
  return effects?.resistancePotion > now &&
    DIAMOND_ARMOR.every(({ slot, key }) => armor?.[slot] === key);
}

// Apply once to the remaining damage, including hits that bypass armor.
export function damageAfterResistance(amount, effects, now = Date.now()) {
  if (!(effects?.resistancePotion > now) || amount <= 0) return amount;
  return Math.max(1, Math.round(amount * 0.6));
}

export function readPotionEffects(raw, now = Date.now()) {
  const effects = {};
  for (const key of POTION_KEYS) {
    const expiry = raw?.[key];
    if (key !== 'healthPotion' && Number.isSafeInteger(expiry) && expiry > now) {
      effects[key] = Math.min(expiry, now + EFFECT_MS);
    }
  }
  return effects;
}

export class PotionController {
  drinking = null;
  effects = {};
  canJumpAgain = false;

  start(key, player, now = Date.now()) {
    if (player.arenaRestricted || this.drinking || player.bedRest || player.isDead || !POTION_KEYS.includes(key) ||
        !(player.inventory[key] > 0)) return false;
    this.drinking = { key, endsAt: now + DRINK_MS, name: player.playerName };
    return true;
  }

  reset(effects) {
    this.effects = readPotionEffects(effects);
    this.drinking = null;
    this.canJumpAgain = false;
  }

  active(key, now = Date.now()) {
    return this.effects[key] > now;
  }

  update(player, now = Date.now()) {
    const drink = this.drinking;
    if (!drink) return;
    if (player.arenaRestricted || player.isDead || player.bedRest || player.playerName !== drink.name) {
      this.drinking = null;
      return;
    }
    if (now < drink.endsAt) return;
    this.drinking = null;
    if (!player.spendResource(drink.key)) return;
    if (drink.key === 'healthPotion') player.heal(30);
    else this.effects[drink.key] = now + EFFECT_MS;
    player.onPotionApplied?.();
    return drink.key;
  }
}
