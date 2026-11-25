import * as THREE from 'three';
import { blocks } from './blocks';

const DROP_BOX = new THREE.BoxGeometry(0.28, 0.28, 0.28);
const GLOW_BOX = new THREE.BoxGeometry(0.34, 0.34, 0.34);
const APPLE_STEM_BOX = new THREE.BoxGeometry(0.05, 0.09, 0.05);
const APPLE_LEAF_BOX = new THREE.BoxGeometry(0.11, 0.04, 0.07);

/**
 * 掉落物管理器：管理方块与矿石被挖碎后的浮空掉落物、自转悬浮动画、磁吸与玩家拾取
 */
export class DropManager {
  drops = [];

  constructor(scene, world, sound) {
    this.scene = scene;
    this.world = world;
    this.sound = sound;

    this.group = new THREE.Group();
    this.scene.add(this.group);

    this.coalMat = new THREE.MeshLambertMaterial({ color: 0x27272a });
    this.ironMat = new THREE.MeshLambertMaterial({ color: 0xe2e8f0 });
    this.glowMat = new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.45 });

    this.appleMat = new THREE.MeshLambertMaterial({ color: 0xef4444 });
    this.appleStemMat = new THREE.MeshLambertMaterial({ color: 0x78350f });
    this.appleLeafMat = new THREE.MeshLambertMaterial({ color: 0x22c55e });
    this.appleGlowMat = new THREE.MeshBasicMaterial({ color: 0xfca5a5, transparent: true, opacity: 0.35 });
  }

  /**
   * 生成掉落物
   * @param {{ x: number, y: number, z: number }} pos 产生位置
   * @param {string} type 资源类型
   */
  spawnDrop(pos, type) {
    const root = new THREE.Group();

    if (type === 'coal') {
      const coreMesh = new THREE.Mesh(DROP_BOX, this.coalMat);
      coreMesh.castShadow = true;
      root.add(coreMesh);
    } else if (type === 'iron') {
      const coreMesh = new THREE.Mesh(DROP_BOX, this.ironMat);
      coreMesh.castShadow = true;
      const glow = new THREE.Mesh(GLOW_BOX, this.glowMat);
      root.add(coreMesh, glow);
    } else if (type === 'apple') {
      const coreMesh = new THREE.Mesh(DROP_BOX, this.appleMat);
      coreMesh.castShadow = true;
      const stem = new THREE.Mesh(APPLE_STEM_BOX, this.appleStemMat);
      stem.position.set(0, 0.17, 0);
      const leaf = new THREE.Mesh(APPLE_LEAF_BOX, this.appleLeafMat);
      leaf.position.set(0.05, 0.18, 0);
      const glow = new THREE.Mesh(GLOW_BOX, this.appleGlowMat);
      root.add(coreMesh, stem, leaf, glow);
    } else if (type === 'ladder' || type === 'door' || type === 'torch') {
      const mat =
        type === 'door' ? blocks.doorClosed.material : blocks[type]?.material || this.coalMat;
      const coreMesh = new THREE.Mesh(DROP_BOX, mat);
      if (type === 'torch') {
        coreMesh.scale.set(0.35, 1.0, 0.35);
      } else if (type === 'ladder') {
        coreMesh.scale.set(0.95, 1.1, 0.25);
      } else {
        coreMesh.scale.set(0.8, 1.25, 0.28);
      }
      coreMesh.castShadow = true;
      root.add(coreMesh);
    } else {
      const mat = blocks[type]?.material || this.coalMat;
      const coreMesh = new THREE.Mesh(DROP_BOX, mat);
      coreMesh.castShadow = true;
      root.add(coreMesh);
    }

    root.position.set(pos.x, pos.y + 0.1, pos.z);
    this.group.add(root);

    this.drops.push({
      group: root,
      type,
      velocity: new THREE.Vector3(
        (Math.random() - 0.5) * 1.8,
        2.8 + Math.random() * 0.8,
        (Math.random() - 0.5) * 1.8
      ),
      bobPhase: Math.random() * Math.PI * 2,
      onGround: false,
      groundY: pos.y,
      life: 180
    });
  }

  /**
   * 每帧更新物理下落、自转与玩家磁吸
   * @param {number} dt
   * @param {THREE.Vector3} playerPos
   * @param {(type: string) => void} onPickup
   */
  update(dt, playerPos, onPickup) {
    if (!playerPos) return;
    const playerFeetY = playerPos.y - 1.75;

    for (let i = this.drops.length - 1; i >= 0; i--) {
      const drop = this.drops[i];
      drop.life -= dt;
      if (drop.life <= 0) {
        this.group.remove(drop.group);
        this.drops.splice(i, 1);
        continue;
      }

      // 自转与上下浮动
      drop.bobPhase += dt * 3.5;
      drop.group.rotation.y += 2.2 * dt;
      drop.group.rotation.x = Math.sin(drop.bobPhase * 0.5) * 0.15;

      const dx = playerPos.x - drop.group.position.x;
      const dy = playerFeetY + 0.8 - drop.group.position.y;
      const dz = playerPos.z - drop.group.position.z;
      const dist = Math.hypot(dx, dy, dz);

      // 1. 距离 < 0.75 米：成功拾取
      if (dist < 0.75) {
        this.sound?.playPickup?.();
        onPickup(drop.type);
        this.group.remove(drop.group);
        this.drops.splice(i, 1);
        continue;
      }

      // 2. 距离 < 3.2 米：磁吸飞向玩家
      if (dist < 3.2) {
        const pullSpeed = 14 * dt;
        drop.group.position.x += (dx / dist) * pullSpeed;
        drop.group.position.y += (dy / dist) * pullSpeed;
        drop.group.position.z += (dz / dist) * pullSpeed;
        continue;
      }

      // 3. 正常重力物理
      if (!drop.onGround) {
        drop.velocity.y -= 14 * dt;
        drop.group.position.addScaledVector(drop.velocity, dt);

        if (drop.group.position.y < 0.72) {
          drop.onGround = true;
          drop.group.position.y = 0.72;
          drop.groundY = 0.72;
          drop.velocity.set(0, 0, 0);
          continue;
        }

        if (drop.velocity.y <= 0) {
          const bx = Math.round(drop.group.position.x);
          const by = Math.round(drop.group.position.y - 0.2);
          const bz = Math.round(drop.group.position.z);
          const block = this.world?.getBlock(bx, by, bz);

          if (block && block.id !== blocks.empty.id) {
            drop.onGround = true;
            drop.group.position.y = by + 0.72;
            drop.groundY = drop.group.position.y;
            drop.velocity.set(0, 0, 0);
          }
        }
      } else {
        // 落地后静止微悬浮
        drop.group.position.y = drop.groundY + Math.sin(drop.bobPhase) * 0.06;
      }
    }
  }

  dispose() {
    for (const d of this.drops) {
      this.group.remove(d.group);
    }
    this.drops = [];
    this.coalMat.dispose();
    this.ironMat.dispose();
    this.glowMat.dispose();
    this.appleMat.dispose();
    this.appleStemMat.dispose();
    this.appleLeafMat.dispose();
    this.appleGlowMat.dispose();
  }
}
