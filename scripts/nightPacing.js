import { MOB_TYPES } from './mobs/mobRegistry.js';

const FIRST_NIGHTS = [
  {
    theme: 'patrolZombie',
    types: [['patrolZombie', 100]],
    tip: '关好木门，在门口设防。'
  },
  {
    theme: 'arrowWraith',
    types: [['arrowWraith', 70], ['patrolZombie', 30]],
    tip: '悬箭亡灵会连放三支箭，躲到实心掩体后。'
  },
  {
    theme: 'wingBomber',
    types: [['wingBomber', 50], ['arrowWraith', 30], ['patrolZombie', 20]],
    tip: '给自己留撤退路线，看到飞翼怪引信闪烁时散开。'
  }
];

function firstNightProfile(night) {
  return FIRST_NIGHTS[night - 1];
}

export function nightThemeMob(night) {
  return firstNightProfile(night)?.theme ?? null;
}

export function nightDuskTip(night) {
  return firstNightProfile(night)?.tip ?? '快修建掩体或按 9 切换武器，夜晚怪物即将来袭！';
}

export function pickNaturalNightMob(night, random = Math.random) {
  const themed = firstNightProfile(night)?.types;
  const pool = themed ?? Object.values(MOB_TYPES)
    .filter((config) => night >= (config.minNight ?? 1) && (config.spawnWeight ?? 1) > 0)
    .map(({ id, spawnWeight }) => [id, spawnWeight ?? 1]);
  if (!pool.length) return 'patrolZombie';

  let roll = random() * pool.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [type, weight] of pool) {
    if (roll < weight) return type;
    roll -= weight;
  }
  return pool.at(-1)[0];
}

export function nightMobCap(night, teammates) {
  return Math.min(18, 5 + night * 2 + teammates * 2);
}

export function reserveNightVanguard(dayNight, night) {
  if (!Number.isSafeInteger(night) || night < 1 || night !== dayNight.dayCount ||
      !(dayNight.timeOfDay >= 0.60 && dayNight.timeOfDay < 1) ||
      night <= (dayNight.vanguardDay ?? 0)) return false;
  dayNight.vanguardDay = night;
  return true;
}
