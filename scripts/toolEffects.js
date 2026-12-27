import { BEDROCK_Y } from './worldBounds.js';
import * as THREE from 'three';
import { BED_BLAST_DAMAGE, BED_BLAST_RADIUS } from './bedState.js';
import { blocks, getBlockDrops, isSolidBlockId } from './blocks.js';
import { hasWorldEdit } from './offlineWorld.js';
import { getTntBlastCells, TNT_DAMAGE_RADIUS, TNT_MAX_DAMAGE } from './tntState.js';
import { blockEditKey } from './multiplayer/blockEdits.js';

const TNT_BOX = new THREE.BoxGeometry(1, 1, 1);
const TNT_FLASH_BOX = new THREE.BoxGeometry(1.02, 1.02, 1.02);
const SPARK_BOX = new THREE.BoxGeometry(0.16, 0.16, 0.16);
const EMBER_BOX = new THREE.BoxGeometry(0.08, 0.08, 0.08);
const MAX_TORCH_LIGHTS = 6;

/**
 * 生存工具特效管理器：
 * - 火把动态点光源池（最多 6 盏最近火把）+ 跳动火苗余烬粒子
 * - TNT 点燃引信闪烁计时、连锁引爆、炸矿掉落与范围伤害
 */
export class ToolEffectsManager {
  torches = new Map();
  torchLights = [];
  activeTNTs = [];
  particles = [];

  #emberSpawnTimer = 0;

  constructor(scene, world, sound, mobManager, dropManager) {
    this.scene = scene;
    this.world = world;
    this.sound = sound;
    this.mobManager = mobManager;
    this.dropManager = dropManager;

    this.group = new THREE.Group();
    this.scene.add(this.group);

    for (let i = 0; i < MAX_TORCH_LIGHTS; i++) {
      const light = new THREE.PointLight(0xffaa44, 0, 14, 1.6);
      light.visible = false;
      this.scene.add(light);
      this.torchLights.push(light);
    }

    this.world.onTorchChange = (x, y, z, added) => {
      this.setTorch(x, y, z, added);
    };
  }

  setTorch(x, y, z, added) {
    const key = `${x},${y},${z}`;
    if (added) {
      this.torches.set(key, { x, y, z });
    } else {
      this.torches.delete(key);
    }
  }

  igniteTNT(x, y, z) {
    if (this.world.getTerrainBlockId(x, y, z) !== blocks.tnt.id) return false;
    return this.onTntIgnition?.({ x, y, z }) ?? false;
  }

  syncTntFuses(fuses) {
    const ids = new Set(fuses.map(fuse => fuse.id));
    this.activeTNTs = this.activeTNTs.filter(visual => {
      if (ids.has(visual.id)) return true;
      this.group.remove(visual.mesh);
      visual.flashMat.dispose();
      return false;
    });
    for (const fuse of fuses) {
      if (this.activeTNTs.some(visual => visual.id === fuse.id)) continue;
      this.#showTntFuse(fuse);
    }
  }

  #showTntFuse(fuse) {
    const root = new THREE.Group();
    root.position.set(fuse.x, fuse.y, fuse.z);

    const tntMesh = new THREE.Mesh(TNT_BOX, blocks.tnt.material);
    tntMesh.castShadow = true;
    root.add(tntMesh);
    const flashMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0 });
    root.add(new THREE.Mesh(TNT_FLASH_BOX, flashMat));

    this.group.add(root);
    this.activeTNTs.push({ ...fuse, mesh: root, flashMat, sparkTimer: 0 });
    if (fuse.dueAt > Date.now()) this.sound?.playFuse?.();
  }

  planTntExplosion(fuse) {
    const cells = getTntBlastCells(fuse).map(cell => ({
      ...cell, blockId: this.world.getTerrainBlockId(cell.x, cell.y, cell.z)
    }));
    const blastArea = new Set(cells.filter(({ x, y, z }) =>
      this.world.canEditTerrain(x, y, z)).map(blockEditKey));
    const loot = [];
    for (const { x, y, z, blockId } of cells) {
      if (!blockId || blockId === blocks.cloud.id || blockId === blocks.tnt.id ||
          !blastArea.has(blockEditKey({ x, y, z }))) continue;
      const drops = getBlockDrops(blockId, { natural: !hasWorldEdit(this.world, { x, y, z }) });
      if (drops.length === 0) continue;
      let floor = y - 1;
      while (floor > BEDROCK_Y && (blastArea.has(blockEditKey({ x, y: floor, z })) ||
          !isSolidBlockId(this.world.getTerrainBlockId(x, floor, z)))) floor -= 1;
      for (const type of drops) {
        if (type === 'coal' || type === 'iron' || Math.random() < 0.35) {
          loot.push({ x, y: floor + 0.72, z, fromY: y, type });
        }
      }
    }
    return { cells, loot };
  }

  spawnBlockBreakParticles(x, y, z, blockId) {
    const paletteByBlock = {
      [blocks.grass.id]: [0x4f9d3a, 0x7c5a3c, 0x3b7a2c],
      [blocks.jungleGrass.id]: [0x3d8c40, 0x6b4e35],
      [blocks.dirt.id]: [0x7c5a3c, 0x62442c, 0x8f6b47],
      [blocks.stone.id]: [0x8b8f94, 0x6b7075, 0xa2a7ad],
      [blocks.coalOre.id]: [0x6b7075, 0x26292e, 0x8b8f94],
      [blocks.diamondOre.id]: [0x25dee2, 0x8effff, 0x617189],
      [blocks.ironOre.id]: [0x8b8f94, 0xd8c3a5, 0xa2a7ad],
      [blocks.tree.id]: [0x7a5230, 0x5c3c22, 0x9c6e44],
      [blocks.jungleTree.id]: [0x6e4f32, 0x523923],
      [blocks.leaves.id]: [0x3f8f34, 0x52ad45, 0x2d6b24],
      [blocks.jungleLeaves.id]: [0x2f7a2d, 0x439c41],
      [blocks.peachLeaves.id]: [0xffafb8, 0xe66792, 0xffe4d8],
      [blocks.ripePeach.id]: [0xff9066, 0xffb6b1, 0xffecc0],
      [blocks.glowstone.id]: [0x2acac5, 0x86fff5, 0x256972],
      [blocks.sand.id]: [0xe5d39b, 0xd6c07f],
      [blocks.snow.id]: [0xf1f5f9, 0xdbeafe, 0xffffff],
      [blocks.cactus.id]: [0x3b8c3b, 0x2a692a],
      [blocks.tnt.id]: [0xdc2626, 0xf8fafc, 0x991b1b],
      [blocks.monsterBlock.id]: [0x7e22ce, 0x3b0764, 0xc084fc],
      [blocks.castleSpawner.id]: [0x7e22ce, 0x3b0764, 0xc084fc],
      [blocks.pollution.id]: [0xa855f7, 0x6b21a8, 0xe879f9],
      [blocks.fist.id]: [0x94a3b8, 0xf59e0b, 0x64748b]
    };
    const colors = paletteByBlock[blockId] ?? [0x9ca3af, 0x6b7280];
    const center = new THREE.Vector3(x, y, z);
    for (let i = 0; i < 7; i++) {
      const color = colors[i % colors.length];
      const origin = center.clone().add(new THREE.Vector3(
        (Math.random() - 0.5) * 0.55,
        (Math.random() - 0.5) * 0.55,
        (Math.random() - 0.5) * 0.55
      ));
      const vel = new THREE.Vector3(
        (Math.random() - 0.5) * 4.2,
        1.8 + Math.random() * 2.6,
        (Math.random() - 0.5) * 4.2
      );
      this.#spawnParticle(EMBER_BOX, origin, vel, color, 0.36 + Math.random() * 0.22, 11);
    }
  }

  #spawnParticle(geometry, pos, velocity, color, life, gravity = 12) {
    const mat = new THREE.MeshBasicMaterial({ color });
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.position.copy(pos);
    this.group.add(mesh);
    this.particles.push({
      mesh,
      velocity,
      life,
      maxLife: life,
      gravity
    });
  }

  planTntDamage(fuse) {
    return this.mobManager?.planExplosionDamage(fuse, TNT_DAMAGE_RADIUS, TNT_MAX_DAMAGE) ?? [];
  }

  applyTntDamage({ fuse, hits }, player, { recovering, attacker }) {
    return this.mobManager?.applyPlannedExplosion(fuse, hits, player, attacker, {
      effectId: fuse.id, recovering
    }) ?? [];
  }

  showTntExplosion(fuse, localPlayer, { damageMobs, damageSelf, attacker } = {}) {
    const center = new THREE.Vector3(fuse.x, fuse.y, fuse.z);
    this.#showExplosion(center, localPlayer, { damageMobs, damageSelf, attacker,
      mobRadius: TNT_DAMAGE_RADIUS, mobDamage: TNT_MAX_DAMAGE, playerRadius: 4,
      playerDamage: TNT_MAX_DAMAGE, minimumDamage: 1, source: 'TNT 爆炸' });
  }

  showBedExplosion(center, localPlayer, damageMobs) {
    this.#showExplosion(center, localPlayer, { damageMobs, damageSelf: true,
      mobRadius: BED_BLAST_RADIUS, mobDamage: BED_BLAST_DAMAGE, playerRadius: BED_BLAST_RADIUS,
      playerDamage: BED_BLAST_DAMAGE, minimumDamage: 1, source: '床爆炸' });
  }

  #showExplosion(center, localPlayer, { damageMobs, damageSelf, attacker, mobRadius, mobDamage,
    playerRadius, playerDamage, minimumDamage = 0, source }) {
    if (localPlayer.position.distanceToSquared(center) <= 65 ** 2) {
      this.sound?.playExplosion?.();
      const dist = localPlayer.position.distanceTo(center);
      if (dist < 18) {
        localPlayer.addCameraShake?.(Math.min(0.26, (1 - dist / 18) * 0.26));
      }
      const colors = [0xf97316, 0xfde047, 0xdc2626, 0x475569];
      for (let i = 0; i < 26; i += 1) {
        const color = colors[i % colors.length];
        const vel = new THREE.Vector3(
          (Math.random() - 0.5) * 14,
          3 + Math.random() * 9,
          (Math.random() - 0.5) * 14
        );
        this.#spawnParticle(SPARK_BOX, center, vel, color, 0.45 + Math.random() * 0.35, 14);
      }
    }

    if (damageMobs) {
      this.mobManager?.applyExplosionDamage?.(center, mobRadius, mobDamage, localPlayer, attacker);
    }

    if (!damageSelf || localPlayer.isDead) return;
    const diff = localPlayer.position.clone();
    diff.y -= localPlayer.height * 0.5;
    diff.sub(center);
    const dist = diff.length();
    if (dist >= playerRadius) return;
    const damage = Math.max(minimumDamage, Math.round(playerDamage * (1 - dist / playerRadius)));
    const knockDir = new THREE.Vector3(diff.x, 0, diff.z);
    if (knockDir.lengthSq() < 0.001) knockDir.set(1, 0, 0);
    if (damage > 0) localPlayer.takeDamage(damage, knockDir.normalize(), 10, source);
  }

  update(dt, localPlayer) {
    const playerPos = localPlayer?.position;

    // 1. 更新最近 6 盏火把动态光照
    if (playerPos && this.torches.size > 0) {
      const nearby = [];
      for (const t of this.torches.values()) {
        const dx = t.x - playerPos.x;
        const dy = t.y - (playerPos.y - 0.9);
        const dz = t.z - playerPos.z;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq <= 28 * 28) {
          nearby.push({ t, dSq });
        }
      }
      nearby.sort((a, b) => a.dSq - b.dSq);

      const now = performance.now() * 0.001;
      for (let i = 0; i < this.torchLights.length; i++) {
        const light = this.torchLights[i];
        if (i < nearby.length) {
          const { t } = nearby[i];
          light.visible = true;
          light.position.set(t.x, t.y + 0.3, t.z);
          light.intensity = 2.4 + Math.sin(now * 9 + i * 1.7) * 0.25;
        } else {
          light.visible = false;
          light.intensity = 0;
        }
      }

      // 偶发上升火苗余烬粒子（16 米内）
      this.#emberSpawnTimer -= dt;
      if (this.#emberSpawnTimer <= 0) {
        this.#emberSpawnTimer = 0.16;
        for (let i = 0; i < Math.min(4, nearby.length); i++) {
          if (nearby[i].dSq <= 16 * 16 && Math.random() < 0.45) {
            const { t } = nearby[i];
            this.#spawnParticle(
              EMBER_BOX,
              new THREE.Vector3(
                t.x + (Math.random() - 0.5) * 0.12,
                t.y + 0.25,
                t.z + (Math.random() - 0.5) * 0.12
              ),
              new THREE.Vector3((Math.random() - 0.5) * 0.35, 0.9 + Math.random() * 0.6, (Math.random() - 0.5) * 0.35),
              Math.random() < 0.5 ? 0xfacc15 : 0xf97316,
              0.42,
              -0.8
            );
          }
        }
      }
    } else {
      for (const light of this.torchLights) {
        light.visible = false;
        light.intensity = 0;
      }
    }

    // 引信由房间或单机存档计时。这里仅渲染已经确认的引信。
    for (const tnt of this.activeTNTs) {
      const elapsed = Math.min(tnt.duration, Math.max(0, tnt.duration + Date.now() - tnt.dueAt)) / 1000;
      const blink = Math.sin(elapsed * (10 + elapsed * 7)) > 0;
      tnt.flashMat.opacity = blink ? 0.68 : 0;
      const pulse = 1 + (elapsed * 1000 / tnt.duration) * 0.12 * Math.abs(Math.sin(elapsed * 16));
      tnt.mesh.scale.setScalar(pulse);

      tnt.sparkTimer -= dt;
      if (tnt.sparkTimer > 0) continue;
      tnt.sparkTimer = 0.09;
      this.#spawnParticle(
        EMBER_BOX,
        new THREE.Vector3(tnt.x, tnt.y + 0.58, tnt.z),
        new THREE.Vector3((Math.random() - 0.5) * 1.4, 2.2 + Math.random(), (Math.random() - 0.5) * 1.4),
        0xfef08a,
        0.3,
        6
      );
    }

    // 3. 更新粒子生命周期
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      pt.velocity.y -= pt.gravity * dt;
      pt.mesh.position.addScaledVector(pt.velocity, dt);
      pt.mesh.scale.setScalar(Math.max(0.08, pt.life / pt.maxLife));
      if (pt.life <= 0) {
        this.group.remove(pt.mesh);
        pt.mesh.material.dispose();
        this.particles.splice(i, 1);
      }
    }
  }
}
