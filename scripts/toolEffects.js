import * as THREE from 'three';
import { blocks, getBlockDrops } from './blocks.js';
import { hasWorldEdit } from './offlineWorld.js';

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

  igniteTNT(x, y, z, fuseSeconds = 2.5, triggerPlayer = null) {
    if (this.activeTNTs.some((t) => t.x === x && t.y === y && t.z === z)) {
      return false;
    }

    const block = this.world.getBlock(x, y, z);
    if (!block || block.id !== blocks.tnt.id) return false;

    this.world.removeBlock(x, y, z);
    this.sound?.playFuse?.();

    const root = new THREE.Group();
    root.position.set(x, y, z);

    const tntMesh = new THREE.Mesh(TNT_BOX, blocks.tnt.material);
    tntMesh.castShadow = true;
    root.add(tntMesh);

    const flashMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0
    });
    const flashMesh = new THREE.Mesh(TNT_FLASH_BOX, flashMat);
    root.add(flashMesh);

    this.group.add(root);
    this.activeTNTs.push({
      x,
      y,
      z,
      mesh: root,
      flashMat,
      fuse: fuseSeconds,
      maxFuse: fuseSeconds,
      sparkTimer: 0,
      triggerPlayer
    });

    return true;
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

  #detonateTNT(tnt, localPlayer) {
    this.sound?.playExplosion?.();
    const center = new THREE.Vector3(tnt.x, tnt.y, tnt.z);

    // 1. 爆炸火花与烟尘粒子
    const colors = [0xf97316, 0xfde047, 0xdc2626, 0x475569];
    for (let i = 0; i < 26; i++) {
      const color = colors[i % colors.length];
      const vel = new THREE.Vector3(
        (Math.random() - 0.5) * 14,
        3 + Math.random() * 9,
        (Math.random() - 0.5) * 14
      );
      this.#spawnParticle(SPARK_BOX, center, vel, color, 0.45 + Math.random() * 0.35, 14);
    }

    // 2. 破坏半径 2.55 内的方块（保护 y <= 0 基岩，支持相邻 TNT 连锁引爆）
    const r = 2;
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dz = -r; dz <= r; dz++) {
          if (dx * dx + dy * dy + dz * dz > 6.5) continue;
          const bx = tnt.x + dx;
          const by = tnt.y + dy;
          const bz = tnt.z + dz;
          if (by <= 0 || by >= this.world.chunkSize.height) continue;

          const block = this.world.getBlock(bx, by, bz);
          if (!block || block.id === blocks.empty.id || block.id === blocks.cloud.id) continue;

          if (block.id === blocks.tnt.id) {
            this.igniteTNT(bx, by, bz, 0.35, tnt.triggerPlayer);
            continue;
          }

          const position = { x: bx, y: by, z: bz };
          const drops = getBlockDrops(block.id, { natural: !hasWorldEdit(this.world, position) });
          this.world.removeBlock(bx, by, bz);

          for (const dropType of drops) {
            const isOre = dropType === 'coal' || dropType === 'iron';
            if (isOre || Math.random() < 0.35) {
              this.dropManager?.spawnDrop(position, dropType);
            }
          }
        }
      }
    }

    // 3. 范围伤害怪物
    this.mobManager?.applyExplosionDamage?.(center, 5.5, 65, localPlayer);

    // 4. 伤害靠近爆炸中心的玩家并击退
    if (localPlayer && !localPlayer.isDead) {
      const playerCenter = new THREE.Vector3(
        localPlayer.position.x,
        localPlayer.position.y - localPlayer.height * 0.5,
        localPlayer.position.z
      );
      const diff = playerCenter.clone().sub(center);
      const dist = diff.length();
      if (dist < 4.0) {
        const dmg = Math.round(22 * (1 - dist / 4.0));
        if (dmg > 0) {
          const knockDir = new THREE.Vector3(diff.x, 0, diff.z);
          if (knockDir.lengthSq() < 0.001) knockDir.set(1, 0, 0);
          knockDir.normalize();
          localPlayer.takeDamage(dmg, knockDir, 10, 'TNT 爆炸');
        }
      }
    }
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

    // 2. 更新引燃中的 TNT
    for (let i = this.activeTNTs.length - 1; i >= 0; i--) {
      const tnt = this.activeTNTs[i];
      tnt.fuse -= dt;

      const elapsed = tnt.maxFuse - tnt.fuse;
      const blink = Math.sin(elapsed * (10 + elapsed * 7)) > 0;
      tnt.flashMat.opacity = blink ? 0.68 : 0;

      const pulse = 1 + Math.max(0, 1 - tnt.fuse / tnt.maxFuse) * 0.12 * Math.abs(Math.sin(elapsed * 16));
      tnt.mesh.scale.setScalar(pulse);

      tnt.sparkTimer -= dt;
      if (tnt.sparkTimer <= 0) {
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

      if (tnt.fuse <= 0) {
        this.group.remove(tnt.mesh);
        tnt.flashMat.dispose();
        this.activeTNTs.splice(i, 1);
        this.#detonateTNT(tnt, localPlayer);
      }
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
