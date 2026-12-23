export const DRINK_MS = 3000;
export const EFFECT_MS = 60000;

export const POTIONS = [
  { key: 'healthPotion', name: '恢复药水', icon: '❤️', ingredient: 'stone', effect: '恢复 30 点生命' },
  { key: 'jumpPotion', name: '跳跃提升药水', icon: '🪶', ingredient: 'tree', effect: '跳跃高度 +20%' },
  { key: 'speedPotion', name: '速度药水', icon: '⚡', ingredient: 'sand', effect: '移动速度 +30%' },
  { key: 'doubleJumpPotion', name: '二段跳药水', icon: '🪽', ingredient: 'dirt', effect: '起跳后可再跳一次' }
];

export const POTION_KEYS = POTIONS.map(item => item.key);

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
    if (this.drinking || player.bedRest || player.isDead || !POTION_KEYS.includes(key) ||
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
    if (player.isDead || player.bedRest || player.playerName !== drink.name) {
      this.drinking = null;
      return;
    }
    if (now < drink.endsAt) return;
    this.drinking = null;
    if (!player.spendResource(drink.key)) return;
    if (drink.key === 'healthPotion') player.heal(30);
    else this.effects[drink.key] = now + EFFECT_MS;
    return drink.key;
  }
}
