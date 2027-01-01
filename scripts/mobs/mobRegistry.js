export const MOB_BASE_HEIGHT = 1.85;
export const MOB_BASE_RADIUS = 0.42;

/**
 * 自定义怪物配置注册表
 * ---------------------------------------------------------
 * 新手小白想修改怪物数值或新增第 4 种怪物，只需要编辑本文件！
 *
 * 字段说明：
 * - id: 唯一标识（英文）
 * - name: 头顶血条显示的中文名称
 * - attackType: 'melee'（近战追击）或 'ranged'（远程弓箭）
 * - maxHealth: 最大生命值
 * - speed: 移动速度（方块/秒）
 * - damage: 每次攻击造成的伤害
 * - attackRange: 攻击距离（方块）
 * - attackCooldown: 攻击间隔（秒）
 * - detectRange: 发现玩家的索敌距离
 * - knockbackForce: 击退玩家的力度
 * - knockbackResistance: 击退抗性（0 ~ 1，越大越难被击退）
 * - frontalMeleeReduction: 持盾怪正面受到玩家近战直伤时的减免比例（0 ~ 1）
 * - scoreValue: 击杀获得的分数
 * - healOnKill: 击杀后为玩家恢复的生命值
 * - flies: 是否飞行怪（无重力、3D 追击，见 voxelMob 飞行分支）
 * - fuseSeconds / triggerRange / explosionRadius / explosionDamage:
 *   自爆怪（飞翼炸弹怪）的引信秒数、触发距离、爆炸半径与中心伤害
 * - minNight: 第几夜开始出现
 * - spawnWeight: 刷怪权重（越大越容易刷出）
 * - visual: 方块拼装外观（颜色用 0xRRGGBB 十六进制表示）
 */
export const MOB_TYPES = {
  patrolZombie: {
    id: 'patrolZombie',
    name: '亡灵巡逻兵',
    attackType: 'melee',
    maxHealth: 70,
    speed: 3.1,
    damage: 14,
    attackRange: 1.9,
    attackCooldown: 1.1,
    detectRange: 22,
    knockbackForce: 7.0,
    knockbackResistance: 0.15,
    scoreValue: 30,
    healOnKill: 6,
    minNight: 1,
    spawnWeight: 5,
    visual: {
      scale: 1.0,
      skinColor: 0x5d8c5a,
      torsoColor: 0x2f4b66,
      legColor: 0x2a2d3a,
      eyeColor: 0xffe042,
      helmetColor: 0x7b8591,
      weaponType: 'club'
    }
  },

  boneArcher: {
    id: 'boneArcher',
    name: '暗影骨弓手',
    attackType: 'ranged',
    maxHealth: 58,
    speed: 2.7,
    damage: 13,
    attackRange: 18,
    preferredRange: 11,
    minRange: 5.5,
    attackCooldown: 2.1,
    detectRange: 26,
    projectileSpeed: 18,
    knockbackForce: 5.5,
    knockbackResistance: 0.1,
    scoreValue: 45,
    healOnKill: 8,
    minNight: 1,
    spawnWeight: 3,
    visual: {
      scale: 0.96,
      skinColor: 0xdedad0,
      torsoColor: 0x352842,
      legColor: 0x45414d,
      eyeColor: 0xc86bff,
      helmetColor: 0x241930,
      weaponType: 'bow',
      slim: true
    }
  },

  arrowWraith: {
    id: 'arrowWraith',
    name: '悬箭亡灵',
    attackType: 'ranged',
    maxHealth: 72,
    speed: 3.1,
    damage: 5,
    volleySize: 3,
    attackRange: 16,
    preferredRange: 9,
    minRange: 4,
    attackCooldown: 2.0,
    detectRange: 22,
    projectileSpeed: 18,
    knockbackForce: 3.5,
    knockbackResistance: 0.15,
    scoreValue: 60,
    healOnKill: 8,
    minNight: 1,
    spawnWeight: 2,
    visual: {
      scale: 1.0,
      skinColor: 0x5d8c5a,
      torsoColor: 0x2f4b66,
      legColor: 0x2a2d3a,
      eyeColor: 0x9ce8d0,
      helmetColor: 0x7b8591,
      hasArms: false,
      orbitArrows: 8
    }
  },

  castleKing: {
    id: 'castleKing',
    name: '👑 城堡之王',
    attackType: 'melee',
    maxHealth: 360,
    speed: 2.4,
    damage: 26,
    attackRange: 2.6,
    attackCooldown: 1.4,
    detectRange: 30,
    knockbackForce: 12.0,
    knockbackResistance: 0.8,
    frontalMeleeReduction: 0.20,
    scoreValue: 300,
    healOnKill: 30,
    // minNight 设得极大 + spawnWeight 0：永不进夜晚随机刷怪池，只由城堡守卫逻辑定点刷出
    minNight: 9999,
    spawnWeight: 0,
    visual: {
      scale: 1.5,
      skinColor: 0x6b5a43,
      torsoColor: 0x5b2333,
      legColor: 0x2f2430,
      eyeColor: 0xffd700,
      helmetColor: 0x3d3d4d,
      weaponType: 'greatsword',
      hasShield: true,
      hasCrown: true
    }
  },

  wingBomber: {
    id: 'wingBomber',
    name: '💣 飞翼炸弹怪',
    attackType: 'melee',
    maxHealth: 56,
    speed: 3.0,
    // damage 仅为字段占位：它的攻击方式是贴近后自爆，不走近战挥击
    damage: 10,
    attackRange: 3,
    attackCooldown: 1.0,
    detectRange: 24,
    knockbackForce: 9.0,
    knockbackResistance: 0.1,
    scoreValue: 50,
    healOnKill: 8,
    flies: true,
    // 引信与爆炸参数：靠近 3 格开始倒数 3 秒，离开范围计时清零；爆炸不破坏方块
    fuseSeconds: 3,
    triggerRange: 3,
    explosionRadius: 3.5,
    explosionDamage: 32,
    minNight: 2,
    spawnWeight: 2,
    visual: {
      scale: 0.95,
      skinColor: 0x23232b,
      torsoColor: 0x2b2f36,
      legColor: 0x191c21,
      eyeColor: 0xffa726,
      helmetColor: 0x101216,
      wingColor: 0x7d8590,
      hasWings: true,
      bombFuse: true
    }
  },

  ironWarden: {
    id: 'ironWarden',
    name: '铁甲重盾亡灵',
    attackType: 'melee',
    maxHealth: 150,
    speed: 2.3,
    damage: 24,
    attackRange: 2.3,
    attackCooldown: 1.5,
    detectRange: 24,
    knockbackForce: 11.0,
    knockbackResistance: 0.65,
    frontalMeleeReduction: 0.25,
    scoreValue: 100,
    healOnKill: 18,
    minNight: 1,
    spawnWeight: 1.5,
    visual: {
      scale: 1.28,
      skinColor: 0x4c545e,
      torsoColor: 0x363d47,
      legColor: 0x252a32,
      eyeColor: 0xff3b3b,
      helmetColor: 0x8e99a8,
      weaponType: 'greatsword',
      hasShield: true
    }
  }
};

MOB_TYPES.largeCastleKing = {
  ...MOB_TYPES.castleKing,
  id: 'largeCastleKing',
  name: '👑 大城堡之王'
};

/*
 * 【新手教程模板】复制下面这段代码放到上面 MOB_TYPES 对象里（别忘了上一项末尾加逗号），
 * 就能立刻创造你的第 4 个自定义怪物！
 *
 * fireKnight: {
 *   id: 'fireKnight',
 *   name: '烈焰骑士',
 *   attackType: 'melee',
 *   maxHealth: 95,
 *   speed: 3.5,
 *   damage: 16,
 *   attackRange: 2.1,
 *   attackCooldown: 1.0,
 *   detectRange: 24,
 *   knockbackForce: 8.5,
 *   knockbackResistance: 0.35,
 *   scoreValue: 75,
 *   healOnKill: 12,
 *   minNight: 1,
 *   spawnWeight: 2,
 *   visual: {
 *     scale: 1.1,
 *     skinColor: 0xc94a29,
 *     torsoColor: 0x4a1912,
 *     legColor: 0x2b1210,
 *     eyeColor: 0xffcc33,
 *     helmetColor: 0xf28c28,
 *     weaponType: 'greatsword',
 *     hasShield: false
 *   }
 * }
 */
