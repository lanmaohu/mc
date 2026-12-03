import * as THREE from 'three';
import { blocks, isSolidBlockId } from '../blocks';

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);

/**
 * 判断体素整数坐标 (bx, by, bz) 是否是实体方块（未加载区块视作非阻挡）
 * @param {import('../world').World} world
 * @param {number} bx
 * @param {number} by
 * @param {number} bz
 * @returns {boolean}
 */
export function isSolidBlockAt(world, bx, by, bz) {
  if (by < 0) return true;
  if (by >= world.chunkSize.height) return false;
  const block = world.getBlock(bx, by, bz);
  if (!block) return false;
  return isSolidBlockId(block.id);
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
  burnTickTimer = 0;
  sunCheckTimer = 0;
  exposedToSun = true;
  walkPhase = 0;

  patrolTarget = new THREE.Vector3();
  patrolTimer = 0;

  isRemoteControlled = false;
  #remoteTargetPos = new THREE.Vector3();
  #remoteTargetYaw = 0;

  #flashMaterials = [];
  #hpBarCanvas = null;
  #hpBarCtx = null;
  #hpBarTexture = null;
  #hpBarSprite = null;
  #lastRenderedHp = -1;

  /**
   * @param {object} config 来自 mobRegistry.js 的怪物配置
   * @param {THREE.Vector3} spawnPos
   * @param {string | null} mobId 联机同步唯一标识
   */
  constructor(config, spawnPos, mobId = null) {
    super();
    this.config = config;
    this.mobId = mobId;
    this.hp = config.maxHealth;

    const scale = config.visual?.scale ?? 1.0;
    this.mobScale = scale;
    this.height = 1.85 * scale;
    this.radius = 0.42 * scale;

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

    const leftEye = this.#makePart(0.09, 0.06, 0.04, eyeMat, false);
    leftEye.position.set(-0.11, 0.02, 0.225);
    this.headGroup.add(leftEye);

    const rightEye = this.#makePart(0.09, 0.06, 0.04, eyeMat, false);
    rightEye.position.set(0.11, 0.02, 0.225);
    this.headGroup.add(rightEye);
    this.bodyGroup.add(this.headGroup);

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
   * @returns {boolean} 是否在本次攻击中死亡
   */
  takeDamage(amount, knockbackDir, knockbackPower = 6) {
    if (this.state === 'dead') return false;

    this.hp = Math.max(0, this.hp - amount);
    this.hitFlashTimer = 0.16;
    this.#redrawHealthBar();

    const resist = this.config.knockbackResistance ?? 0;
    const effectiveForce = knockbackPower * (1 - resist);
    if (knockbackDir && effectiveForce > 0) {
      this.knockbackVel.x += knockbackDir.x * effectiveForce;
      this.knockbackVel.z += knockbackDir.z * effectiveForce;
      this.vy = Math.max(this.vy, 4.2 * (1 - resist * 0.6));
      this.onGround = false;
    }

    if (this.hp <= 0) {
      this.state = 'dead';
      this.deathTimer = 0.35;
      this.#hpBarSprite.visible = false;
      return true;
    }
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
      const block = world.getBlock(bx, by, bz);
      if (block && block.id !== blocks.empty.id) {
        return true;
      }
    }
    return false;
  }

  /**
   * 每帧更新怪物 AI、物理碰撞、阳光灼烧和肢体动画
   */
  update(dt, player, world, dayNight, callbacks) {
    this.#updateHitFlash(dt);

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

    // 所在区块尚未异步加载完成时暂停物理，避免穿地
    const cx = Math.floor(this.position.x + 0.5);
    const cz = Math.floor(this.position.z + 0.5);
    if (world.getBlock(cx, 0, cz) === null) {
      return;
    }

    // 白天阳光灼烧机制：头顶有任何方块遮挡（透明方块也算）时不灼烧，每 0.4 秒复查一次遮挡
    if (!dayNight.isNight && this.config.burnInSunlight) {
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
    const targets = callbacks.getTargets
      ? callbacks.getTargets()
      : [{ id: 'local', isRemote: false, isDead: player.isDead, position: player.position, height: player.height }];

    let nearestTarget = null;
    let horizDist = Infinity;
    let dx = 0;
    let dz = 0;
    let dy = 0;

    for (const target of targets) {
      if (!target || target.isDead) continue;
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
      }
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
            const eyePos = new THREE.Vector3(
              this.position.x,
              this.position.y + this.height * 0.78,
              this.position.z
            );
            const targetAim = nearestTarget.position.clone().add(new THREE.Vector3(0, -0.25 + horizDist * 0.035, 0));
            const arrowDir = targetAim.sub(eyePos).normalize();
            callbacks.spawnProjectile?.({
              origin: eyePos,
              direction: arrowDir,
              speed: this.config.projectileSpeed ?? 18,
              damage: this.config.damage,
              knockbackForce: this.config.knockbackForce,
              ownerName: this.config.name
            });
          }
        }
      } else {
        // 近战追击逻辑
        if (horizDist > this.config.attackRange * 0.75) {
          moveDirX = nx;
          moveDirZ = nz;
          moveSpeed = this.config.speed;
        }
        if (horizDist <= this.config.attackRange && Math.abs(dy) < 2.2 && this.attackTimer <= 0) {
          this.attackTimer = this.config.attackCooldown;
          this.swingTimer = 0.28;
          if (nearestTarget.isRemote) {
            callbacks.onHitRemotePlayer?.(
              nearestTarget.id,
              this.config.damage,
              new THREE.Vector3(nx, 0, nz),
              this.config.knockbackForce,
              this.config.name
            );
          } else {
            player.takeDamage(
              this.config.damage,
              new THREE.Vector3(nx, 0, nz),
              this.config.knockbackForce,
              this.config.name
            );
          }
        }
      }
    } else {
      this.state = 'patrol';
      this.patrolTimer -= dt;
      const pdx = this.patrolTarget.x - this.position.x;
      const pdz = this.patrolTarget.z - this.position.z;
      const pDist = Math.hypot(pdx, pdz);
      if (this.patrolTimer <= 0 || pDist < 0.8) {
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

    if (this.position.y < 1.5) {
      this.position.y = 1.5;
      this.vy = 0;
      this.onGround = true;
    }

    // 行走与挥舞动画
    const actualHorizSpeed = Math.hypot(totalVx, totalVz);
    this.#animateBody(dt, actualHorizSpeed, this.onGround);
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
  updateRemote(dt) {
    this.#updateHitFlash(dt);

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

  #animateBody(dt, actualHorizSpeed, grounded) {
    if (actualHorizSpeed > 0.25 && grounded) {
      this.walkPhase += dt * Math.min(10, actualHorizSpeed * 2.4);
      const swing = Math.sin(this.walkPhase) * 0.65;
      this.leftLegPivot.rotation.x = swing;
      this.rightLegPivot.rotation.x = -swing;
      this.leftArmPivot.rotation.x = this.config.visual.hasShield ? -0.3 : -swing * 0.7;
    } else {
      this.leftLegPivot.rotation.x *= 0.85;
      this.rightLegPivot.rotation.x *= 0.85;
      this.leftArmPivot.rotation.x = this.config.visual.hasShield ? -0.3 : this.leftArmPivot.rotation.x * 0.85;
    }

    if (this.swingTimer > 0) {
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
    for (const mat of this.#flashMaterials) {
      mat.dispose();
    }
    if (this.#hpBarTexture) this.#hpBarTexture.dispose();
    if (this.#hpBarSprite?.material) this.#hpBarSprite.material.dispose();
  }
}
