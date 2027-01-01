import { MOB_BASE_HEIGHT, MOB_BASE_RADIUS } from './mobRegistry.js';
export { MOB_BASE_HEIGHT, MOB_BASE_RADIUS } from './mobRegistry.js';
import { BEDROCK_Y } from '../worldBounds.js';
import * as THREE from 'three';
import { getLargeCastleKingPost, isInsideThroneRoom } from '../largeCastleLayout.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { blocks, isSolidBlockId } from '../blocks';
import { POISON_DAMAGE, POISON_TICKS } from '../throwPotions.js';
import { WEAPON_TIERS } from '../weaponTiers.js';

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const ARROW_GEO = mergeGeometries([
  new THREE.BoxGeometry(0.055, 0.055, 0.58),
  new THREE.ConeGeometry(0.085, 0.2, 4).rotateX(Math.PI / 2).translate(0, 0, 0.34),
  new THREE.BoxGeometry(0.17, 0.035, 0.18).translate(0, 0, -0.28),
  new THREE.BoxGeometry(0.035, 0.17, 0.18).translate(0, 0, -0.28)
]);
const ARROW_MAT = new THREE.MeshLambertMaterial({ color: 0xe2d5b5 });
const ORBIT_ARROW_MAT = new THREE.MeshBasicMaterial({ color: 0xb0f7df });
const WEAPON_FIRE = WEAPON_TIERS[3];
const FIRE_TICK_SECONDS = 1;
const TIMER_TOLERANCE = 1e-8;
export const ARROW_GRAVITY = 6;

export function createMobArrow() {
  return new THREE.Mesh(ARROW_GEO, ARROW_MAT);
}

/**
 * 判断体素整数坐标 (bx, by, bz) 是否是实体方块，包含未渲染区块的地形和方块改动
 * @param {import('../world').World} world
 * @param {number} bx
 * @param {number} by
 * @param {number} bz
 * @returns {boolean}
 */
export function isSolidBlockAt(world, bx, by, bz) {
  if (by <= BEDROCK_Y) return true;
  if (by >= world.chunkSize.height) return false;
  return isSolidBlockId(world.getTerrainBlockId(bx, by, bz));
}

/**
 * 单个方块怪物的 3D 模型、头顶血条、AI 寻路追击、击退与体素碰撞
 */
export class VoxelMob extends THREE.Group {
  state = 'patrol'; // 'patrol' | 'chase' | 'dead'
  readyToRemove = false;

  vy = 0;
  onGround = false;
  knockbackVel = new THREE.Vector3();

  attackTimer = 0.6;
  swingTimer = 0;
  hitFlashTimer = 0;
  deathTimer = 0;

  // 飞翼炸弹怪专用：引信计时（>0 表示正在倒数）、闪烁相位、自爆标记
  fuseTimer = 0;
  fuseBlinkPhase = 0;
  fuseVisualActive = false;
  exploded = false;
  leftWingPivot = null;
  rightWingPivot = null;
  burnTickTimer = 0;
  sunCheckTimer = 0;
  exposedToSun = true;
  weaponBurn = null;
  poison = null;
  walkPhase = 0;

  patrolTarget = new THREE.Vector3();
  patrolTimer = 0;

  isRemoteControlled = false;
  #remoteTargetPos = new THREE.Vector3();
  #remoteTargetYaw = 0;

  #flashMaterials = [];
  #extraMaterials = [];
  #warningRing = null;
  #fuseTickTimer = 0;
  #meleeWindupTimer = 0;
  #pendingMeleeTarget = null;
  #pendingMeleeDir = new THREE.Vector3();
  #hpBarCanvas = null;
  #hpBarCtx = null;
  #hpBarTexture = null;
  #hpBarSprite = null;
  #lastRenderedHp = -1;
  #orbitArrows = null;
  #orbitPhase = 0;
  #arrowPose = null;
  #weaponFireParticleTimer = 0;
  #flightKnockbackY = 0;

  /**
   * @param {object} config 来自 mobRegistry.js 的怪物配置
   * @param {THREE.Vector3} spawnPos
   * @param {string | null} mobId 联机同步唯一标识
   */
  constructor(config, spawnPos, mobId = null, health = config.maxHealth) {
    super();
    this.config = config;
    this.mobId = mobId;
    this.hp = health;

    const scale = config.visual?.scale ?? 1.0;
    this.mobScale = scale;
    this.height = MOB_BASE_HEIGHT * scale;
    this.radius = MOB_BASE_RADIUS * scale;

    this.position.copy(spawnPos);
    this.#buildModel();
    this.#buildHealthBar();
    this.#pickPatrolTarget();
  }

  #makePart(w, h, d, material, recordFlash = true) {
    const mesh = new THREE.Mesh(UNIT_BOX, material);
    mesh.scale.set(w, h, d);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.mob = this;
    if (recordFlash && !this.#flashMaterials.includes(material)) {
      this.#flashMaterials.push(material);
    }
    return mesh;
  }

  #buildModel() {
    const v = this.config.visual;
    const slim = Boolean(v.slim);
    const limbW = slim ? 0.16 : 0.24;
    const torsoW = slim ? 0.46 : 0.54;
    const torsoD = slim ? 0.24 : 0.28;

    this.bodyGroup = new THREE.Group();
    this.bodyGroup.scale.setScalar(this.mobScale);
    this.add(this.bodyGroup);

    const skinMat = new THREE.MeshLambertMaterial({ color: v.skinColor });
    const torsoMat = new THREE.MeshLambertMaterial({ color: v.torsoColor });
    const legMat = new THREE.MeshLambertMaterial({ color: v.legColor });
    const helmetMat = new THREE.MeshLambertMaterial({ color: v.helmetColor });
    const eyeMat = new THREE.MeshBasicMaterial({ color: v.eyeColor });
    this.#extraMaterials.push(eyeMat);

    // 双腿（枢轴在髋部 y = 0.68）
    this.leftLegPivot = new THREE.Group();
    this.leftLegPivot.position.set(-0.14, 0.68, 0);
    const leftLeg = this.#makePart(limbW, 0.68, limbW, legMat);
    leftLeg.position.y = -0.34;
    this.leftLegPivot.add(leftLeg);
    this.bodyGroup.add(this.leftLegPivot);

    this.rightLegPivot = new THREE.Group();
    this.rightLegPivot.position.set(0.14, 0.68, 0);
    const rightLeg = this.#makePart(limbW, 0.68, limbW, legMat);
    rightLeg.position.y = -0.34;
    this.rightLegPivot.add(rightLeg);
    this.bodyGroup.add(this.rightLegPivot);

    // 躯干
    const torso = this.#makePart(torsoW, 0.68, torsoD, torsoMat);
    torso.position.set(0, 1.02, 0);
    this.bodyGroup.add(torso);

    // 头部 + 头盔帽檐 + 发光眼睛（面部朝向 +Z）
    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 1.58, 0);
    const head = this.#makePart(0.46, 0.46, 0.46, skinMat);
    this.headGroup.add(head);

    const helmet = this.#makePart(0.50, 0.17, 0.50, helmetMat);
    helmet.position.set(0, 0.17, 0);
    this.headGroup.add(helmet);

    // 王冠（仅城堡之王等带 hasCrown 标记的怪物）：金色冠环 + 五个尖角，压在头盔上方
    if (v.hasCrown) {
      const crownMat = new THREE.MeshLambertMaterial({ color: 0xffd700 });
      const crownBand = this.#makePart(0.54, 0.11, 0.54, crownMat);
      crownBand.position.set(0, 0.31, 0);
      this.headGroup.add(crownBand);
      for (const [sx, sz] of [[-0.19, -0.19], [0.19, -0.19], [-0.19, 0.19], [0.19, 0.19], [0, 0]]) {
        const spike = this.#makePart(0.13, 0.17, 0.13, crownMat);
        spike.position.set(sx, 0.44, sz);
        this.headGroup.add(spike);
      }
    }

    // 炸弹引线（仅飞翼炸弹怪等带 bombFuse 标记的怪物）：头顶一截引线 + 橙色火花头
    if (v.bombFuse) {
      const fuseMat = new THREE.MeshLambertMaterial({ color: 0x8a6f4d });
      const fuseSparkMat = new THREE.MeshBasicMaterial({ color: 0xff7722 });
      this.#extraMaterials.push(fuseSparkMat);
      const fuse = this.#makePart(0.09, 0.18, 0.09, fuseMat);
      fuse.position.set(0, 0.36, 0);
      this.headGroup.add(fuse);
      const spark = this.#makePart(0.13, 0.09, 0.13, fuseSparkMat, false);
      spark.position.set(0, 0.48, 0);
      this.headGroup.add(spark);
      const ringRadius = this.config.explosionRadius ?? 3.5;
      const ringGeo = new THREE.RingGeometry(Math.max(0.2, ringRadius - 0.16), ringRadius, 28);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xff3b30,
        transparent: true,
        opacity: 0.0,
        side: THREE.DoubleSide,
        depthWrite: false
      });
      this.#extraMaterials.push(ringMat);
      this.#warningRing = new THREE.Mesh(ringGeo, ringMat);
      this.#warningRing.position.set(0, 0.15, 0);
      this.#warningRing.visible = false;
      this.#warningRing.userData.ignoreRaycast = true;
      this.add(this.#warningRing);
    }

    const leftEye = this.#makePart(0.09, 0.06, 0.04, eyeMat, false);
    leftEye.position.set(-0.11, 0.02, 0.225);
    this.headGroup.add(leftEye);

    const rightEye = this.#makePart(0.09, 0.06, 0.04, eyeMat, false);
    rightEye.position.set(0.11, 0.02, 0.225);
    this.headGroup.add(rightEye);
    this.bodyGroup.add(this.headGroup);

    // 翅膀（仅飞翼炸弹怪等带 hasWings 标记的怪物）：背上两只扁平翅膀，绕 Z 轴扇动（动画在 #animateBody）
    if (v.hasWings) {
      const wingMat = new THREE.MeshLambertMaterial({ color: v.wingColor ?? 0x7d8590 });

      this.leftWingPivot = new THREE.Group();
      this.leftWingPivot.position.set(-0.26, 1.30, -0.10);
      const leftWing = this.#makePart(0.66, 0.07, 0.36, wingMat);
      leftWing.position.set(-0.36, 0, -0.05);
      this.leftWingPivot.add(leftWing);
      this.bodyGroup.add(this.leftWingPivot);

      this.rightWingPivot = new THREE.Group();
      this.rightWingPivot.position.set(0.26, 1.30, -0.10);
      const rightWing = this.#makePart(0.66, 0.07, 0.36, wingMat);
      rightWing.position.set(0.36, 0, -0.05);
      this.rightWingPivot.add(rightWing);
      this.bodyGroup.add(this.rightWingPivot);
    }

    if (v.orbitArrows) {
      this.#orbitArrows = new THREE.InstancedMesh(ARROW_GEO, ORBIT_ARROW_MAT, v.orbitArrows);
      this.#orbitArrows.name = 'FloatingArrows';
      this.#orbitArrows.userData.ignoreRaycast = true;
      this.#orbitArrows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.#arrowPose = new THREE.Object3D();
      this.#arrowPose.scale.setScalar(0.65);
      this.bodyGroup.add(this.#orbitArrows);
      this.#animateOrbitArrows(0);
    }

    if (v.hasArms === false) return;

    // 左臂（枢轴在肩部 y = 1.32）
    const armOffsetX = torsoW / 2 + limbW / 2 + 0.02;
    this.leftArmPivot = new THREE.Group();
    this.leftArmPivot.position.set(-armOffsetX, 1.32, 0);
    const leftArm = this.#makePart(limbW, 0.64, limbW, skinMat);
    leftArm.position.y = -0.26;
    this.leftArmPivot.add(leftArm);

    if (v.hasShield) {
      const shieldMat = new THREE.MeshLambertMaterial({ color: 0x627285 });
      const shieldTrimMat = new THREE.MeshLambertMaterial({ color: 0xc2cad6 });
      const shield = this.#makePart(0.08, 0.62, 0.46, shieldMat);
      shield.position.set(-0.14, -0.28, 0.14);
      this.leftArmPivot.add(shield);
      const boss = this.#makePart(0.10, 0.22, 0.22, shieldTrimMat);
      boss.position.set(-0.14, -0.28, 0.14);
      this.leftArmPivot.add(boss);
    }
    this.bodyGroup.add(this.leftArmPivot);

    // 右臂 + 武器
    this.rightArmPivot = new THREE.Group();
    this.rightArmPivot.position.set(armOffsetX, 1.32, 0);
    const rightArm = this.#makePart(limbW, 0.64, limbW, skinMat);
    rightArm.position.y = -0.26;
    this.rightArmPivot.add(rightArm);
    this.#attachWeapon(v.weaponType);
    this.bodyGroup.add(this.rightArmPivot);
  }

  #attachWeapon(weaponType) {
    if (weaponType === 'club') {
      const woodMat = new THREE.MeshLambertMaterial({ color: 0x6e4a2b });
      const club = this.#makePart(0.14, 0.56, 0.14, woodMat);
      club.position.set(0, -0.52, 0.22);
      club.rotation.x = Math.PI / 2.6;
      this.rightArmPivot.add(club);
    } else if (weaponType === 'bow') {
      const bowMat = new THREE.MeshLambertMaterial({ color: 0x7c5330 });
      const stringMat = new THREE.MeshBasicMaterial({ color: 0xdddddd });
      this.#extraMaterials.push(stringMat);
      const bowUpper = this.#makePart(0.06, 0.36, 0.08, bowMat);
      bowUpper.position.set(0, -0.32, 0.34);
      bowUpper.rotation.x = -0.3;
      const bowLower = this.#makePart(0.06, 0.36, 0.08, bowMat);
      bowLower.position.set(0, -0.60, 0.34);
      bowLower.rotation.x = 0.3;
      const bowString = this.#makePart(0.02, 0.62, 0.02, stringMat, false);
      bowString.position.set(0, -0.46, 0.22);
      this.rightArmPivot.add(bowUpper, bowLower, bowString);
    } else if (weaponType === 'greatsword') {
      const bladeMat = new THREE.MeshLambertMaterial({ color: 0xcbd8e6 });
      const guardMat = new THREE.MeshLambertMaterial({ color: 0x454d59 });
      const hilt = this.#makePart(0.10, 0.26, 0.10, guardMat);
      hilt.position.set(0, -0.52, 0.14);
      hilt.rotation.x = Math.PI / 2.4;
      const guard = this.#makePart(0.28, 0.08, 0.09, guardMat);
      guard.position.set(0, -0.52, 0.28);
      guard.rotation.x = Math.PI / 2.4;
      const blade = this.#makePart(0.12, 0.72, 0.06, bladeMat);
      blade.position.set(0, -0.46, 0.62);
      blade.rotation.x = Math.PI / 2.4;
      this.rightArmPivot.add(hilt, guard, blade);
    }
  }

  #buildHealthBar() {
    this.#hpBarCanvas = document.createElement('canvas');
    this.#hpBarCanvas.width = 256;
    this.#hpBarCanvas.height = 64;
    this.#hpBarCtx = this.#hpBarCanvas.getContext('2d');

    this.#hpBarTexture = new THREE.CanvasTexture(this.#hpBarCanvas);
    this.#hpBarTexture.minFilter = THREE.LinearFilter;

    const spriteMat = new THREE.SpriteMaterial({
      map: this.#hpBarTexture,
      transparent: true,
      depthTest: true,
      fog: false
    });
    this.#hpBarSprite = new THREE.Sprite(spriteMat);
    this.#hpBarSprite.position.set(0, this.height + 0.55, 0);
    this.#hpBarSprite.scale.set(1.9, 0.48, 1);
    this.#hpBarSprite.userData.ignoreRaycast = true;
    this.add(this.#hpBarSprite);

    this.#redrawHealthBar();
  }

  #redrawHealthBar() {
    if (this.#lastRenderedHp === Math.ceil(this.hp)) return;
    this.#lastRenderedHp = Math.ceil(this.hp);

    const ctx = this.#hpBarCtx;
    const w = this.#hpBarCanvas.width;
    const h = this.#hpBarCanvas.height;
    ctx.clearRect(0, 0, w, h);

    // 半透明底板
    ctx.fillStyle = 'rgba(12, 16, 26, 0.78)';
    ctx.fillRect(8, 4, w - 16, h - 8);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(8, 4, w - 16, h - 8);

    // 怪物中文名称
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 20px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(this.config.name, w / 2, 27);

    // 血条背景槽
    const barX = 20;
    const barY = 36;
    const barW = w - 40;
    const barH = 14;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.fillRect(barX, barY, barW, barH);

    // 血量比例与动态配色
    const ratio = Math.max(0, Math.min(1, this.hp / this.config.maxHealth));
    ctx.fillStyle = ratio > 0.5 ? '#4ade80' : ratio > 0.25 ? '#facc15' : '#ef4444';
    ctx.fillRect(barX + 2, barY + 2, (barW - 4) * ratio, barH - 4);

    this.#hpBarTexture.needsUpdate = true;
  }

  #pickPatrolTarget() {
    const angle = Math.random() * Math.PI * 2;
    const dist = 3 + Math.random() * 6;
    this.patrolTarget.set(
      this.position.x + Math.cos(angle) * dist,
      this.position.y,
      this.position.z + Math.sin(angle) * dist
    );
    this.patrolTimer = 2.5 + Math.random() * 3.5;
  }

  /**
   * 对怪物造成伤害并附加击退
   * @param {number} amount
   * @param {THREE.Vector3} knockbackDir 单位水平方向
   * @param {number} knockbackPower
   * @param {number} [lift] 神兵击飞的垂直速度
   * @returns {boolean} 是否在本次攻击中死亡
   */
  takeDamage(amount, knockbackDir, knockbackPower = 6, lift) {
    if (this.state === 'dead') return false;

    const previousHealth = this.hp;
    this.hp = Math.max(0, this.hp - amount);
    this.hitFlashTimer = 0.16;
    this.#redrawHealthBar();

    const resist = this.config.knockbackResistance ?? 0;
    const effectiveForce = knockbackPower * (1 - resist);
    if (knockbackDir && effectiveForce > 0) {
      this.knockbackVel.x += knockbackDir.x * effectiveForce;
      this.knockbackVel.z += knockbackDir.z * effectiveForce;
      const launch = (lift ?? 4.2) * (1 - resist * 0.6);
      if (launch > 0) {
        this.vy = Math.max(this.vy, launch);
        if (this.config.flies && lift !== undefined) this.#flightKnockbackY = Math.max(this.#flightKnockbackY, launch);
        this.onGround = false;
      }
    }

    if (this.hp <= 0) {
      this.state = 'dead';
      this.weaponBurn = null;
      this.poison = null;
      this.deathTimer = 0.35;
      this.#hpBarSprite.visible = false;
      return true;
    }
    if (Math.ceil(this.hp) !== Math.ceil(previousHealth)) this.onHealthChanged?.(this);
    return false;
  }

  restoreHealth(health) {
    if (health <= 0 || health >= this.hp) return;
    this.hp = health;
    this.#redrawHealthBar();
  }

  igniteFromWeapon(attacker) {
    if (this.state === 'dead') return;
    this.weaponBurn = {
      remaining: WEAPON_FIRE.fireDuration,
      nextTick: this.weaponBurn?.nextTick ?? FIRE_TICK_SECONDS,
      attacker
    };
  }

  #showWeaponFire(dt, spawnParticles) {
    if (!this.weaponBurn) {
      this.#weaponFireParticleTimer = 0;
      return;
    }
    this.#weaponFireParticleTimer -= dt;
    if (this.#weaponFireParticleTimer <= 0) {
      this.#weaponFireParticleTimer = 0.25;
      spawnParticles?.(new THREE.Vector3(this.position.x, this.position.y + this.height * 0.65, this.position.z), 0xff7722, 3);
    }
  }

  applyPoison(attacker) {
    this.poison = { ticks: POISON_TICKS, nextAt: performance.now() + 1000, attacker };
  }

  #advancePoison(callbacks) {
    const poison = this.poison;
    if (!poison) return false;
    // Physics caps frame time, but slow rendering must not stretch the poison duration.
    const time = performance.now();
    while (poison.ticks && time >= poison.nextAt) {
      poison.nextAt += 1000;
      poison.ticks--;
      callbacks.spawnParticles?.(this.position.clone().add(new THREE.Vector3(0, 1, 0)), 0x80ee38, 5);
      if (this.takeDamage(POISON_DAMAGE, null, 0)) {
        callbacks.onPoisonKilled?.(this, poison.attacker);
        return true;
      }
    }
    if (!poison.ticks) this.poison = null;
    return false;
  }

  #advanceWeaponBurn(dt, callbacks) {
    this.#showWeaponFire(dt, callbacks.spawnParticles);
    const burn = this.weaponBurn;
    if (!burn) return false;

    const elapsed = Math.min(dt, burn.remaining);
    burn.remaining -= elapsed;
    burn.nextTick -= elapsed;
    while (burn.nextTick <= TIMER_TOLERANCE) {
      burn.nextTick = Math.min(FIRE_TICK_SECONDS, burn.nextTick + FIRE_TICK_SECONDS);
      const previousHealth = this.hp;
      const killed = this.takeDamage(WEAPON_FIRE.fireDamage, null, 0);
      if (this.hp < previousHealth) callbacks.onWeaponBurnHit?.(this, burn.attacker);
      if (killed) {
        callbacks.onWeaponBurnKilled?.(this, burn.attacker);
        return true;
      }
    }
    if (burn.remaining <= TIMER_TOLERANCE) this.weaponBurn = null;
    return false;
  }

  /**
   * 更新受击红闪效果
   */
  #updateHitFlash(dt) {
    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
      const flashColor = this.hitFlashTimer > 0 ? 0x661111 : 0x000000;
      for (const mat of this.#flashMaterials) {
        if (mat.emissive) {
          mat.emissive.setHex(flashColor);
        }
      }
    }
  }

  /**
   * 引信预警视觉（飞翼炸弹怪）：倒数期间身体红白闪烁、频率随进度加快，并轻微膨胀。
   * 与受击红闪共用 flash 材质的 emissive 通道，受击闪的 0.16 秒内让位给受击闪。
   * fuseTimer 由房主逻辑（或联机同步）驱动，本方法只负责表现，房主与客户端共用。
   */
  #updateFuseVisual(dt) {
    const active = this.fuseTimer > 0 && this.state !== 'dead';
    if (!active) {
      if (this.fuseVisualActive) {
        this.fuseVisualActive = false;
        this.fuseBlinkPhase = 0;
        this.#fuseTickTimer = 0;
        if (this.#warningRing) this.#warningRing.visible = false;
        if (this.hitFlashTimer <= 0) {
          for (const mat of this.#flashMaterials) {
            if (mat.emissive) mat.emissive.setHex(0x000000);
          }
        }
        if (this.state !== 'dead') {
          this.bodyGroup.scale.setScalar(this.mobScale);
        }
      }
      return;
    }

    this.fuseVisualActive = true;
    const fuseSeconds = this.config.fuseSeconds ?? 3;
    const progress = Math.min(1, this.fuseTimer / fuseSeconds);
    // 闪烁频率随引信进度从约 3Hz 提升到约 14Hz
    this.fuseBlinkPhase += dt * (3 + progress * 11);
    if (this.hitFlashTimer <= 0) {
      const on = (this.fuseBlinkPhase % 1) < 0.55;
      const color = on ? 0xff2222 : 0x000000;
      for (const mat of this.#flashMaterials) {
        if (mat.emissive) mat.emissive.setHex(color);
      }
    }
    const pulse = 1 + 0.10 * progress * (0.5 + 0.5 * Math.sin(this.fuseBlinkPhase * Math.PI * 2));
    this.bodyGroup.scale.setScalar(this.mobScale * pulse);
    if (this.#warningRing) {
      this.#warningRing.visible = true;
      const ringPulse = 0.25 + 0.45 * (0.5 + 0.5 * Math.sin(this.fuseBlinkPhase * Math.PI * 2));
      this.#warningRing.material.opacity = ringPulse * (0.5 + 0.5 * progress);
      this.#warningRing.scale.setScalar(0.92 + 0.08 * progress);
    }
    this.#fuseTickTimer -= dt;
    if (this.#fuseTickTimer <= 0) {
      this.#fuseTickTimer = Math.max(0.14, 0.52 - progress * 0.36);
      this.onFuseTick?.(this, progress);
    }
  }

  /**
   * 仅检查水平移动后的脚部与躯干范围是否碰到实心方块
   */
  #collidesHorizontally(world, testX, testY, testZ) {
    const r = this.radius;
    const minX = Math.floor(testX - r + 0.5);
    const maxX = Math.floor(testX + r + 0.5);
    const minY = Math.floor(testY + 0.08 + 0.5);
    const maxY = Math.floor(testY + this.height - 0.08 + 0.5);
    const minZ = Math.floor(testZ - r + 0.5);
    const maxZ = Math.floor(testZ + r + 0.5);

    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        for (let z = minZ; z <= maxZ; z++) {
          if (isSolidBlockAt(world, x, y, z)) {
            return true;
          }
        }
      }
    }
    return false;
  }

  /**
   * 如果前方仅高 1 格且上方有空位，自动起跳攀登
   */
  #canStepUpOneBlock(world, testX, testY, testZ) {
    return !this.#collidesHorizontally(world, testX, testY + 1.05, testZ);
  }

  #hasLineOfSight(world, targetPos) {
    const start = new THREE.Vector3(
      this.position.x,
      this.position.y + this.height * 0.82,
      this.position.z
    );
    const dir = targetPos.clone().sub(start);
    const dist = dir.length();
    if (dist < 0.5) return true;
    dir.normalize();

    for (let d = 0.7; d < dist - 0.5; d += 0.5) {
      const p = start.clone().addScaledVector(dir, d);
      const bx = Math.floor(p.x + 0.5);
      const by = Math.floor(p.y + 0.5);
      const bz = Math.floor(p.z + 0.5);
      if (isSolidBlockAt(world, bx, by, bz)) {
        return false;
      }
    }
    return true;
  }

  /**
   * 头顶正上方任意一格有方块就算被遮挡（木块、玻璃等透明方块都算），
   * 只有头顶到天空完全无遮挡时才算暴露在阳光下
   */
  #hasBlockAboveHead(world) {
    const bx = Math.floor(this.position.x + 0.5);
    const bz = Math.floor(this.position.z + 0.5);
    const startY = Math.ceil(this.position.y + this.height);
    for (let by = startY; by < world.chunkSize.height; by++) {
      const blockId = world.getTerrainBlockId(bx, by, bz);
      if (blockId != null && blockId !== blocks.empty.id) {
        return true;
      }
    }
    return false;
  }

  /**
   * 扫描当前水平坐标正下方最近的实心方块顶面高度（飞行巡逻定高用）
   */
  #findGroundTopY(world) {
    const bx = Math.floor(this.position.x + 0.5);
    const bz = Math.floor(this.position.z + 0.5);
    const startY = Math.min(world.chunkSize.height - 1, Math.floor(this.position.y) + 8);
    for (let by = startY; by >= BEDROCK_Y; by--) {
      if (isSolidBlockAt(world, bx, by, bz)) {
        return by + 0.5;
      }
    }
    return 1.5;
  }

  #hitTarget(player, callbacks, target, damage, knockDir, force) {
    if (callbacks.onHitTarget) {
      callbacks.onHitTarget(target, damage, knockDir, force, this.config.name);
    } else if (target.isRemote) {
      callbacks.onHitRemotePlayer?.(target.id, damage, knockDir, force, this.config.name);
    } else if (!target.isCompanion) {
      player.takeDamage(damage, knockDir, force, this.config.name);
    }
  }

  #shootAt(target, horizDist, callbacks) {
    const { projectileSpeed = 18, volleySize, damage, knockbackForce, name } = this.config;
    const eye = new THREE.Vector3(this.position.x, this.position.y + this.height * 0.78, this.position.z);
    const shot = (origin, direction) => ({ origin, direction, speed: projectileSpeed, damage, knockbackForce, ownerName: name });

    if (!volleySize) {
      const aim = target.position.clone().add(new THREE.Vector3(0, -0.25 + horizDist * 0.035, 0));
      callbacks.spawnProjectile?.(shot(eye, aim.sub(eye).normalize()));
      return;
    }

    const side = new THREE.Vector3(Math.cos(this.rotation.y), 0, -Math.sin(this.rotation.y));
    const arrows = [];
    for (let index = 0; index < volleySize; index++) {
      const offset = (index - (volleySize - 1) / 2) * 0.32;
      const origin = eye.clone().addScaledVector(side, offset);
      const aim = target.position.clone().add(new THREE.Vector3(0, -target.height * 0.43, 0));
      const flightTime = Math.hypot(aim.x - origin.x, aim.z - origin.z) / projectileSpeed;
      aim.y += 0.5 * ARROW_GRAVITY * flightTime ** 2;
      arrows.push(shot(origin, aim.sub(origin).normalize()));
    }
    callbacks.spawnVolley?.(arrows);
  }

  /**
   * 飞翼炸弹怪自爆：对半径内每个目标按距离衰减结算伤害与击退，
   * 走与近战攻击完全相同的受伤通道。
   * 爆炸只结算目标伤害与击退，保留玩家建筑。
   * 自爆后自身死亡但不走 mobManager 的击杀结算（#handleMobKilled 只由外部伤害触发），
   * 因此不给分数、不回血、不掉落。
   */
  #explode(player, callbacks) {
    const cfg = this.config;
    const radius = cfg.explosionRadius ?? 3.5;
    const maxDamage = cfg.explosionDamage ?? 26;
    const center = new THREE.Vector3(
      this.position.x,
      this.position.y + this.height * 0.5,
      this.position.z
    );

    // 爆炸粒子：火光 + 余烬 + 烟尘多组齐发
    callbacks.spawnParticles?.(center, 0xff6b35, 18);
    callbacks.spawnParticles?.(center, 0xffd166, 12);
    callbacks.spawnParticles?.(center, 0x555555, 10);

    const targets = callbacks.getTargets
      ? callbacks.getTargets()
      : [{ id: 'local', isRemote: false, isDead: player.isDead, position: player.position, height: player.height }];

    for (const target of targets) {
      if (!target || target.isDead) continue;
      const tCenter = new THREE.Vector3(
        target.position.x,
        target.position.y - target.height * 0.5,
        target.position.z
      );
      const dist = center.distanceTo(tCenter);
      if (dist > radius) continue;

      // 中心伤害最高、随距离线性衰减并保底（与 TNT 炸怪同一衰减口径）
      const damage = Math.max(4, Math.round(maxDamage * (1 - dist / (radius + 0.8))));
      const knockDir = new THREE.Vector3(tCenter.x - center.x, 0, tCenter.z - center.z);
      if (knockDir.lengthSq() < 0.001) knockDir.set(1, 0, 0);
      knockDir.normalize();
      const kb = cfg.knockbackForce ?? 9;

      this.#hitTarget(player, callbacks, target, damage, knockDir, kb);
    }

    this.exploded = true;
    this.hp = 0;
    this.fuseTimer = 0;
    this.state = 'dead';
    this.weaponBurn = null;
    this.poison = null;
    this.deathTimer = 0.35;
    this.#hpBarSprite.visible = false;
  }

  /**
   * 飞行怪专用更新（config.flies）：无重力 3D 追击/巡逻 + 引信状态机。
   * 引信规则：与最近目标的 3D 距离 ≤ triggerRange 才累计计时，离开范围立即清零；
   * 满 fuseSeconds 触发自爆。被外部伤害打死时 state 已是 dead，update 开头就返回，
   * 引信永远不会在死后触发——击杀优先于自爆。
   */
  #updateFlight(dt, world, player, callbacks, nearestTarget, dx, dz, nearestDist3d) {
    const cfg = this.config;
    let desired = null;
    let speed = cfg.speed;

    if (nearestTarget) {
      this.state = 'chase';
      this.rotation.y = Math.atan2(dx, dz);
      const tFeetY = nearestTarget.position.y - nearestTarget.height;
      desired = new THREE.Vector3(
        nearestTarget.position.x,
        tFeetY + nearestTarget.height * 0.55,
        nearestTarget.position.z
      );

      if (nearestDist3d <= (cfg.triggerRange ?? 3)) {
        this.fuseTimer += dt;
        if (this.fuseTimer >= (cfg.fuseSeconds ?? 3)) {
          this.#explode(player, callbacks);
          return;
        }
      } else {
        this.fuseTimer = 0;
      }
    } else {
      this.state = 'patrol';
      this.fuseTimer = 0;
      this.patrolTimer -= dt;
      const pdx = this.patrolTarget.x - this.position.x;
      const pdz = this.patrolTarget.z - this.position.z;
      const pDist = Math.hypot(pdx, pdz);
      if (this.patrolTimer <= 0 || pDist < 0.8) {
        this.#pickPatrolTarget();
      } else {
        this.rotation.y = Math.atan2(pdx, pdz);
      }
      // 出生点附近低空巡逻：保持在地面上方约 2.2 格
      const groundY = this.#findGroundTopY(world);
      desired = new THREE.Vector3(this.patrolTarget.x, groundY + 2.2, this.patrolTarget.z);
      speed = cfg.speed * 0.45;
    }

    // 朝期望点的 3D 速度（到达附近自动减速停住），叠加衰减中的击退速度
    const toX = desired.x - this.position.x;
    const toY = desired.y - this.position.y;
    const toZ = desired.z - this.position.z;
    const dist = Math.hypot(toX, toY, toZ);
    let vx = 0;
    let vy = 0;
    let vz = 0;
    if (dist > 0.15) {
      const s = Math.min(speed, dist / Math.max(dt, 0.001));
      vx = (toX / dist) * s;
      vy = (toY / dist) * s;
      vz = (toZ / dist) * s;
    }
    const decay = Math.exp(-7 * dt);
    this.knockbackVel.multiplyScalar(decay);
    if (this.knockbackVel.lengthSq() < 0.01) this.knockbackVel.set(0, 0, 0);
    vx += this.knockbackVel.x;
    vz += this.knockbackVel.z;
    vy += this.#flightKnockbackY;
    this.#flightKnockbackY *= decay;

    // 逐轴移动与碰撞：水平受阻时先上升越障
    const nextX = this.position.x + vx * dt;
    if (!this.#collidesHorizontally(world, nextX, this.position.y, this.position.z)) {
      this.position.x = nextX;
    } else {
      vy += 3.5;
    }
    const nextZ = this.position.z + vz * dt;
    if (!this.#collidesHorizontally(world, this.position.x, this.position.y, nextZ)) {
      this.position.z = nextZ;
    } else {
      vy += 3.5;
    }
    const nextY = this.position.y + vy * dt;
    if (!this.#collidesHorizontally(world, this.position.x, nextY, this.position.z)) {
      this.position.y = nextY;
    }
    this.position.y = Math.max(1.2, Math.min(world.chunkSize.height - 2, this.position.y));
    this.vy = 0;
    this.onGround = false;

    this.#animateBody(dt, Math.hypot(vx, vz), false);
  }

  /**
   * 每帧更新怪物 AI、物理碰撞、阳光灼烧和肢体动画
   */
  update(dt, player, world, dayNight, callbacks) {
    this.#updateHitFlash(dt);
    this.#updateFuseVisual(dt);

    if (this.state === 'dead') {
      this.deathTimer -= dt;
      const progress = 1 - Math.max(0, this.deathTimer) / 0.35;
      this.bodyGroup.rotation.z = progress * (Math.PI / 2);
      this.bodyGroup.scale.setScalar(this.mobScale * Math.max(0.05, 1 - progress * 0.6));
      if (this.deathTimer <= 0) {
        this.readyToRemove = true;
      }
      return;
    }

    if (this.#advancePoison(callbacks)) return;
    const throne = this.throneSite;
    const getTargets = () => callbacks.getTargets?.() ??
      [{ id: 'local', isRemote: false, isDead: player.isDead, position: player.position, height: player.height }];
    const throneTargets = throne ? getTargets().filter(target => target && !target.isDead && !target.isInvisible && !target.isCompanion &&
      isInsideThroneRoom(throne, target.position)) : null;
    if (throne && (!throneTargets.length || !isInsideThroneRoom(throne, this.position))) {
      this.#returnToThrone();
      if (!throneTargets.length) {
        this.#animateBody(dt, 0, true);
        return;
      }
    }

    // 房主无需渲染队友所在区块即可更新附近怪物
    const cx = Math.floor(this.position.x + 0.5);
    const cz = Math.floor(this.position.z + 0.5);
    if (world.getTerrainBlockId(cx, 0, cz) == null) {
      return;
    }

    if (this.#advanceWeaponBurn(dt, callbacks) || this.bedRest) return;

    // 白天阳光灼烧机制：头顶有任何方块遮挡（透明方块也算）时不灼烧，每 0.4 秒复查一次遮挡
    if (!dayNight.isNight) {
      this.sunCheckTimer -= dt;
      if (this.sunCheckTimer <= 0) {
        this.sunCheckTimer = 0.4;
        this.exposedToSun = !this.#hasBlockAboveHead(world);
      }
      if (this.exposedToSun) {
        this.burnTickTimer += dt;
        if (this.burnTickTimer >= 0.4) {
          this.burnTickTimer = 0;
          callbacks.spawnParticles?.(
            new THREE.Vector3(this.position.x, this.position.y + this.height * 0.7, this.position.z),
            0xff7722,
            3
          );
        }
        if (this.takeDamage(12 * dt, null, 0)) {
          callbacks.onAmbientDeath?.(this);
          callbacks.spawnParticles?.(
            new THREE.Vector3(this.position.x, this.position.y + 1, this.position.z),
            0xffaa33,
            10
          );
          return;
        }
      }
    }

    this.attackTimer = Math.max(0, this.attackTimer - dt);
    if (this.swingTimer > 0) {
      this.swingTimer = Math.max(0, this.swingTimer - dt);
    }

    // 选出探测范围内最近且存活的队友/玩家作为追击目标
    let nearestTarget = null;
    let horizDist = Infinity;
    let nearestDist3d = Infinity;
    let dx = 0;
    let dz = 0;
    let dy = 0;

    for (const target of throneTargets ?? getTargets()) {
      if (!target || target.isDead || target.isInvisible) continue;
      const tFeetY = target.position.y - target.height;
      const tdx = target.position.x - this.position.x;
      const tdz = target.position.z - this.position.z;
      const tdy = tFeetY - this.position.y;
      const dist = Math.hypot(tdx, tdz);
      if (dist < this.config.detectRange && Math.abs(tdy) < 12 && dist < horizDist) {
        horizDist = dist;
        nearestTarget = target;
        dx = tdx;
        dz = tdz;
        dy = tdy;
        // 双方身体中心之间的 3D 距离（飞行怪引信判定用）
        const centerDy = (tFeetY + target.height * 0.5) - (this.position.y + this.height * 0.5);
        nearestDist3d = Math.hypot(tdx, centerDy, tdz);
      }
    }

    // 飞行怪走专用分支（3D 追击 + 引信自爆），不进地面物理/挥击逻辑
    if (this.config.flies) {
      this.#updateFlight(dt, world, player, callbacks, nearestTarget, dx, dz, nearestDist3d);
      return;
    }

    let moveDirX = 0;
    let moveDirZ = 0;
    let moveSpeed = 0;

    if (nearestTarget) {
      this.state = 'chase';
      const targetYaw = Math.atan2(dx, dz);
      this.rotation.y = targetYaw;

      const nx = horizDist > 0.001 ? dx / horizDist : 0;
      const nz = horizDist > 0.001 ? dz / horizDist : 0;

      if (this.config.attackType === 'ranged') {
        const preferred = this.config.preferredRange ?? 11;
        const minRange = this.config.minRange ?? 5.5;
        if (horizDist > preferred) {
          moveDirX = nx;
          moveDirZ = nz;
          moveSpeed = this.config.speed;
        } else if (horizDist < minRange) {
          moveDirX = -nx;
          moveDirZ = -nz;
          moveSpeed = this.config.speed * 0.85;
        }

        if (horizDist <= this.config.attackRange && this.attackTimer <= 0) {
          if (this.#hasLineOfSight(world, nearestTarget.position)) {
            this.attackTimer = this.config.attackCooldown;
            this.swingTimer = 0.25;
            this.#shootAt(nearestTarget, horizDist, callbacks);
          }
        }
      } else {
        // 近战追击逻辑（含短促举臂前摇）
        if (this.#meleeWindupTimer > 0) {
          this.#meleeWindupTimer -= dt;
          if (this.#meleeWindupTimer <= 0) {
            const target = this.#pendingMeleeTarget?.id === nearestTarget.id ? nearestTarget : null;
            this.#pendingMeleeTarget = null;
            if (target && !target.isDead && horizDist <= this.config.attackRange + 0.65 && Math.abs(dy) < 2.4) {
              this.swingTimer = 0.28;
              this.#hitTarget(player, callbacks, target, this.config.damage,
                this.#pendingMeleeDir.clone(), this.config.knockbackForce);
            }
          }
        } else {
          if (horizDist > this.config.attackRange * 0.75) {
            moveDirX = nx;
            moveDirZ = nz;
            moveSpeed = this.config.speed;
          }
          if (horizDist <= this.config.attackRange && Math.abs(dy) < 2.2 && this.attackTimer <= 0) {
            this.attackTimer = this.config.attackCooldown;
            this.#meleeWindupTimer = 0.24;
            this.#pendingMeleeTarget = nearestTarget;
            this.#pendingMeleeDir.set(nx, 0, nz);
          }
        }
      }
    } else {
      this.#meleeWindupTimer = 0;
      this.#pendingMeleeTarget = null;
      this.state = 'patrol';
      this.patrolTimer -= dt;
      const destination = this.bedGoal ?? this.patrolTarget;
      const pdx = destination.x - this.position.x;
      const pdz = destination.z - this.position.z;
      const pDist = Math.hypot(pdx, pdz);
      if (this.bedGoal && pDist > 0.15) {
        this.rotation.y = Math.atan2(pdx, pdz);
        moveDirX = pdx / pDist;
        moveDirZ = pdz / pDist;
        moveSpeed = this.config.speed * 0.55;
      } else if (this.patrolTimer <= 0 || pDist < 0.8) {
        this.#pickPatrolTarget();
      } else {
        this.rotation.y = Math.atan2(pdx, pdz);
        moveDirX = pdx / pDist;
        moveDirZ = pdz / pDist;
        moveSpeed = this.config.speed * 0.45;
      }
    }

    // 速度、击退与重力合成
    const totalVx = moveDirX * moveSpeed + this.knockbackVel.x;
    const totalVz = moveDirZ * moveSpeed + this.knockbackVel.z;
    const decay = Math.exp(-7 * dt);
    this.knockbackVel.multiplyScalar(decay);
    if (this.knockbackVel.lengthSq() < 0.01) this.knockbackVel.set(0, 0, 0);

    // 落水轻微浮力，防止怪物卡在水底
    const waterTop = world.params.terrain.waterOffset + 0.2;
    if (this.position.y < waterTop) {
      this.vy = Math.max(this.vy, 3.2);
    } else {
      this.vy -= 28 * dt;
    }

    // X 轴移动与自动跳上 1 格方块
    const nextX = this.position.x + totalVx * dt;
    if (!this.#collidesHorizontally(world, nextX, this.position.y, this.position.z)) {
      this.position.x = nextX;
    } else if (this.onGround && this.#canStepUpOneBlock(world, nextX, this.position.y, this.position.z)) {
      this.vy = 9.4;
      this.onGround = false;
    } else if (this.state === 'patrol') {
      this.#pickPatrolTarget();
    }

    // Z 轴移动与自动跳上 1 格方块
    const nextZ = this.position.z + totalVz * dt;
    if (!this.#collidesHorizontally(world, this.position.x, this.position.y, nextZ)) {
      this.position.z = nextZ;
    } else if (this.onGround && this.#canStepUpOneBlock(world, this.position.x, this.position.y, nextZ)) {
      this.vy = 9.4;
      this.onGround = false;
    } else if (this.state === 'patrol') {
      this.#pickPatrolTarget();
    }

    // Y 轴垂直物理与着陆判定
    this.position.y += this.vy * dt;
    this.onGround = false;

    const r = this.radius * 0.85;
    const minBX = Math.floor(this.position.x - r + 0.5);
    const maxBX = Math.floor(this.position.x + r + 0.5);
    const minBZ = Math.floor(this.position.z - r + 0.5);
    const maxBZ = Math.floor(this.position.z + r + 0.5);

    if (this.vy <= 0) {
      const footBlockY = Math.floor(this.position.y - 0.02 + 0.5);
      let landed = false;
      for (let x = minBX; x <= maxBX && !landed; x++) {
        for (let z = minBZ; z <= maxBZ && !landed; z++) {
          if (isSolidBlockAt(world, x, footBlockY, z) && this.position.y <= footBlockY + 0.52) {
            this.position.y = footBlockY + 0.5;
            this.vy = 0;
            this.onGround = true;
            landed = true;
          }
        }
      }
    } else {
      const headBlockY = Math.floor(this.position.y + this.height + 0.5);
      let hitCeiling = false;
      for (let x = minBX; x <= maxBX && !hitCeiling; x++) {
        for (let z = minBZ; z <= maxBZ && !hitCeiling; z++) {
          if (isSolidBlockAt(world, x, headBlockY, z) && this.position.y + this.height >= headBlockY - 0.5) {
            this.position.y = headBlockY - 0.5 - this.height;
            this.vy = 0;
            hitCeiling = true;
          }
        }
      }
    }

    if (this.position.y < BEDROCK_Y + 0.5) {
      this.position.y = BEDROCK_Y + 0.5;
      this.vy = 0;
      this.onGround = true;
    }

    if (throne && !isInsideThroneRoom(throne, this.position)) this.#returnToThrone();

    // 行走与挥舞动画
    const actualHorizSpeed = Math.hypot(totalVx, totalVz);
    this.#animateBody(dt, actualHorizSpeed, this.onGround);
  }

  #returnToThrone() {
    const { x, y, z } = getLargeCastleKingPost(this.throneSite);
    this.position.set(x, y, z);
    this.knockbackVel.set(0, 0, 0);
    this.vy = 0;
    this.swingTimer = 0;
    this.onGround = true;
    this.state = 'patrol';
  }

  takeSimulationAuthority() {
    if (!this.isRemoteControlled) return;
    // Resume from the last host snapshot instead of the interpolated render pose.
    this.position.copy(this.#remoteTargetPos);
    this.rotation.y = this.#remoteTargetYaw;
    this.isRemoteControlled = false;
  }

  /**
   * 同步房主传来的怪物状态（仅在非房主客户端运行）
   */
  applyRemoteSync(data) {
    this.#remoteTargetPos.set(data.x, data.y, data.z);
    this.#remoteTargetYaw = data.yaw;

    if (!this.isRemoteControlled) {
      this.position.copy(this.#remoteTargetPos);
      this.rotation.y = data.yaw;
      this.isRemoteControlled = true;
    }

    if (Number.isFinite(data.hp) && data.hp !== this.hp) {
      if (data.hp < this.hp) {
        this.hitFlashTimer = 0.14;
      }
      this.hp = data.hp;
      this.#redrawHealthBar();
    }

    // 引信进度（飞翼炸弹怪）：仅用于客户端预警闪烁表现，逻辑仍在房主
    if (Number.isFinite(data.fuse)) {
      this.fuseTimer = data.fuse;
    }

    const poison = data.poison;
    this.poison = poison && Number.isInteger(poison.ticks) && poison.ticks > 0 && poison.ticks <= POISON_TICKS &&
      Number.isFinite(poison.delay) && poison.delay >= 0 && poison.delay <= 1000 && poison.attacker && typeof poison.attacker === 'object'
      ? { ticks: poison.ticks, nextAt: performance.now() + poison.delay, attacker: { ...poison.attacker } } : null;
    const burn = data.weaponBurn;
    this.weaponBurn = burn && Number.isFinite(burn.remaining) && burn.remaining > 0 &&
      burn.remaining <= WEAPON_FIRE.fireDuration && Number.isFinite(burn.nextTick) &&
      burn.nextTick > 0 && burn.nextTick <= FIRE_TICK_SECONDS && burn.attacker && typeof burn.attacker === 'object'
      ? { remaining: burn.remaining, nextTick: burn.nextTick, attacker: { ...burn.attacker } }
      : null;

    if (data.state === 'dead' && this.state !== 'dead') {
      this.state = 'dead';
      this.deathTimer = 0.35;
      this.#hpBarSprite.visible = false;
    } else if (data.state && data.state !== 'dead') {
      this.state = data.state;
    }

    if (data.swinging && this.swingTimer <= 0) {
      this.swingTimer = 0.28;
    }
  }

  /**
   * 非房主客户端每帧平滑插值怪物位移与动画
   */
  updateRemote(dt, spawnParticles) {
    if (this.bedRest && this.state !== 'dead') return;
    this.#updateHitFlash(dt);
    this.#updateFuseVisual(dt);

    if (this.state === 'dead') {
      this.deathTimer -= dt;
      const progress = 1 - Math.max(0, this.deathTimer) / 0.35;
      this.bodyGroup.rotation.z = progress * (Math.PI / 2);
      this.bodyGroup.scale.setScalar(this.mobScale * Math.max(0.05, 1 - progress * 0.6));
      if (this.deathTimer <= 0) {
        this.readyToRemove = true;
      }
      return;
    }

    // 房主切换后从最后一次同步的剩余时间继续结算。
    this.#showWeaponFire(dt, spawnParticles);

    if (this.swingTimer > 0) {
      this.swingTimer = Math.max(0, this.swingTimer - dt);
    }

    const prevX = this.position.x;
    const prevZ = this.position.z;
    const alpha = 1 - Math.exp(-12 * dt);

    this.position.lerp(this.#remoteTargetPos, alpha);
    let diff = ((this.#remoteTargetYaw - this.rotation.y + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    this.rotation.y += diff * alpha;

    const speed = Math.hypot(this.position.x - prevX, this.position.z - prevZ) / Math.max(0.001, dt);
    this.#animateBody(dt, speed, true);
  }

  #animateOrbitArrows(dt) {
    if (!this.#orbitArrows) return;
    this.#orbitPhase = (this.#orbitPhase + dt * 2.2) % (Math.PI * 2);
    for (let index = 0; index < this.#orbitArrows.count; index++) {
      const angle = this.#orbitPhase + (Math.PI * 2 * index) / this.#orbitArrows.count;
      this.#arrowPose.position.set(Math.cos(angle) * 0.82, 1.08 + Math.sin(angle * 2) * 0.24, Math.sin(angle) * 0.82);
      this.#arrowPose.rotation.set(Math.sin(angle * 2) * 0.25, -angle, 0);
      this.#arrowPose.updateMatrix();
      this.#orbitArrows.setMatrixAt(index, this.#arrowPose.matrix);
    }
    this.#orbitArrows.instanceMatrix.needsUpdate = true;
  }

  #animateBody(dt, actualHorizSpeed, grounded) {
    this.#animateOrbitArrows(dt);
    // 飞行怪：翅膀持续扇动（速度越快扇得越急），双腿悬空微垂，不做地面行走摆动
    if (this.config.flies && this.leftWingPivot && this.rightWingPivot) {
      this.walkPhase += dt * (7 + Math.min(6, actualHorizSpeed * 1.6));
      const flap = Math.sin(this.walkPhase) * 0.55;
      this.leftWingPivot.rotation.z = 0.15 + flap;
      this.rightWingPivot.rotation.z = -0.15 - flap;
      this.leftLegPivot.rotation.x = 0.18 + Math.sin(this.walkPhase * 0.5) * 0.06;
      this.rightLegPivot.rotation.x = 0.18 - Math.sin(this.walkPhase * 0.5) * 0.06;
      this.leftArmPivot.rotation.x *= 0.85;
      this.rightArmPivot.rotation.x = this.state === 'chase' ? -Math.PI / 2.6 : this.rightArmPivot.rotation.x * 0.85;
      return;
    }

    if (actualHorizSpeed > 0.25 && grounded) {
      this.walkPhase += dt * Math.min(10, actualHorizSpeed * 2.4);
      const swing = Math.sin(this.walkPhase) * 0.65;
      this.leftLegPivot.rotation.x = swing;
      this.rightLegPivot.rotation.x = -swing;
      if (this.leftArmPivot) this.leftArmPivot.rotation.x = this.config.visual.hasShield ? -0.3 : -swing * 0.7;
    } else {
      this.leftLegPivot.rotation.x *= 0.85;
      this.rightLegPivot.rotation.x *= 0.85;
      if (this.leftArmPivot) this.leftArmPivot.rotation.x = this.config.visual.hasShield ? -0.3 : this.leftArmPivot.rotation.x * 0.85;
    }

    if (!this.rightArmPivot) return;
    if (this.#meleeWindupTimer > 0) {
      const k = 1 - Math.max(0, this.#meleeWindupTimer) / 0.24;
      this.rightArmPivot.rotation.x = -Math.PI * (0.5 + 0.35 * k);
    } else if (this.swingTimer > 0) {
      this.rightArmPivot.rotation.x = -1.35 * Math.sin((this.swingTimer / 0.28) * Math.PI);
    } else if (this.config.attackType === 'ranged' && this.state === 'chase') {
      this.rightArmPivot.rotation.x = -Math.PI / 2.2;
    } else if (this.state === 'chase') {
      this.rightArmPivot.rotation.x = -Math.PI / 2.6 + Math.sin(this.walkPhase) * 0.2;
    } else {
      this.rightArmPivot.rotation.x = Math.sin(this.walkPhase) * 0.5;
    }
  }

  /**
   * 释放动态纹理与材质，避免内存泄漏
   */
  dispose() {
    this.#orbitArrows?.dispose();
    if (this.#warningRing?.geometry) this.#warningRing.geometry.dispose();
    for (const mat of this.#flashMaterials) {
      mat.dispose();
    }
    for (const mat of this.#extraMaterials) {
      mat.dispose();
    }
    if (this.#hpBarTexture) this.#hpBarTexture.dispose();
    if (this.#hpBarSprite?.material) this.#hpBarSprite.material.dispose();
  }
}
