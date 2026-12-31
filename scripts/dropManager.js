import { MIN_DROP_Y } from './worldBounds.js';
import * as THREE from 'three';
import { blocks, isSolidBlockId } from './blocks';
import { isWithinCastleKeyReach } from './castleState.js';
import {
  ANIMAL_RULES,
  WILDLIFE_PICKUP_RADIUS,
  WILDLIFE_PLAYER_PICKUP_Y_OFFSET
} from './animalDefinitions.js';

const DROP_BOX = new THREE.BoxGeometry(0.28, 0.28, 0.28);
const GLOW_BOX = new THREE.BoxGeometry(0.34, 0.34, 0.34);
const APPLE_STEM_BOX = new THREE.BoxGeometry(0.05, 0.09, 0.05);
const APPLE_LEAF_BOX = new THREE.BoxGeometry(0.11, 0.04, 0.07);
const FOOD_COLORS = { pig: 0xe78d86, cow: 0x9d4035, chicken: 0xe0a95b, sheep: 0xa44e64 };
const FOOD_MAGNET_RADIUS = 3.2;
const FOOD_PICKUP_RETRY_SECONDS = 0.3;

/**
 * 掉落物管理器：管理方块与矿石被挖碎后的浮空掉落物、自转悬浮动画、磁吸与玩家拾取
 */
export class DropManager {
  drops = [];
  #wildlifeDrops = new Map();
  #tntDrops = new Map();
  #doorDrops = new Map();
  #wildlifePickupCooldown = 0;
  #castleKeyDrop = null;
  #castleKeyPickupCooldown = 0;
  #foodMaterials;
  #foodTrimMaterial;

  constructor(scene, world, sound) {
    this.scene = scene;
    this.world = world;
    this.sound = sound;

    this.group = new THREE.Group();
    this.scene.add(this.group);

    this.coalMat = new THREE.MeshLambertMaterial({ color: 0x27272a });
    this.ironMat = new THREE.MeshLambertMaterial({ color: 0xe2e8f0 });
    this.keyMat = new THREE.MeshLambertMaterial({ color: 0xffd700 });
    this.glowMat = new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.45 });

    this.appleMat = new THREE.MeshLambertMaterial({ color: 0xef4444 });
    this.appleStemMat = new THREE.MeshLambertMaterial({ color: 0x78350f });
    this.appleLeafMat = new THREE.MeshLambertMaterial({ color: 0x22c55e });
    this.appleGlowMat = new THREE.MeshBasicMaterial({ color: 0xfca5a5, transparent: true, opacity: 0.35 });
    this.#foodMaterials = Object.fromEntries(
      Object.entries(FOOD_COLORS).map(([typeKey, color]) => [typeKey, new THREE.MeshLambertMaterial({ color })])
    );
    this.#foodTrimMaterial = new THREE.MeshLambertMaterial({ color: 0xffe3be });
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

  applyTntDrops(drops) {
    this.#applySavedDrops(this.#tntDrops, drops);
  }

  applyDoorDrops(drops) {
    this.#applySavedDrops(this.#doorDrops, drops, 'door');
  }

  #applySavedDrops(items, drops, type) {
    const seen = new Set(drops.map(drop => drop.id));
    for (const [id, item] of items) {
      if (!seen.has(id)) {
        this.group.remove(item.group);
        items.delete(id);
      }
    }
    for (const drop of drops) {
      if (items.has(drop.id)) continue;
      this.spawnDrop(drop, type ?? drop.type);
      const item = this.drops.pop();
      item.group.position.set(drop.x, drop.y, drop.z);
      items.set(drop.id, { ...item, x: drop.x, y: drop.y, z: drop.z });
    }
  }

  animateTntDrops(dt, playerPos = null) {
    this.#animateSavedDrops(this.#tntDrops, dt, playerPos);
  }

  animateDoorDrops(dt) {
    this.#animateSavedDrops(this.#doorDrops, dt);
  }

  #animateSavedDrops(items, dt, playerPos = null) {
    const targetY = playerPos ? playerPos.y - 0.95 : 0;
    for (const item of items.values()) {
      item.bobPhase += dt * 3.5;
      item.group.rotation.y += dt * 2.2;
      if (playerPos && Number.isFinite(item.x) && Number.isFinite(item.z)) {
        const dx = playerPos.x - item.group.position.x;
        const dy = targetY - item.group.position.y;
        const dz = playerPos.z - item.group.position.z;
        const dist = Math.hypot(dx, dy, dz);
        if (dist < 3.2 && dist > 0.25) {
          const pull = Math.min(dist - 0.2, 10 * dt);
          item.group.position.x += (dx / dist) * pull;
          item.group.position.y += (dy / dist) * pull;
          item.group.position.z += (dz / dist) * pull;
          continue;
        }
        if (dist >= 3.2) {
          item.group.position.x += (item.x - item.group.position.x) * Math.min(1, dt * 8);
          item.group.position.z += (item.z - item.group.position.z) * Math.min(1, dt * 8);
        }
      }
      item.group.position.y = item.y + Math.sin(item.bobPhase) * 0.06;
    }
  }

  applyCastleKeyDrop(position) {
    if (!position) {
      if (this.#castleKeyDrop) this.group.remove(this.#castleKeyDrop.group);
      this.#castleKeyDrop = null;
      return;
    }
    if (!this.#castleKeyDrop) {
      const group = new THREE.Group();
      const key = new THREE.Mesh(DROP_BOX, this.keyMat);
      key.castShadow = true;
      group.add(key, new THREE.Mesh(GLOW_BOX, this.glowMat));
      this.group.add(group);
      this.#castleKeyDrop = { group, phase: 0 };
    }
    const drop = this.#castleKeyDrop;
    drop.position = position;
    drop.group.position.set(position.x, position.y, position.z);
  }

  updateCastleKeyDrop(dt, player, onPickupRequest) {
    this.#castleKeyPickupCooldown = Math.max(0, this.#castleKeyPickupCooldown - dt);
    const drop = this.#castleKeyDrop;
    if (!drop) return;
    drop.phase += dt * 3.5;
    drop.group.rotation.y += dt * 2.2;
    drop.group.position.y = drop.position.y + Math.sin(drop.phase) * 0.06;
    if (this.#castleKeyPickupCooldown === 0 && player.isActive && !player.isDead &&
        isWithinCastleKeyReach(player.position, drop.position)) {
      this.#castleKeyPickupCooldown = FOOD_PICKUP_RETRY_SECONDS;
      onPickupRequest();
    }
  }

  /**
   * 每帧更新物理下落、自转与玩家磁吸
   * @param {number} dt
   * @param {THREE.Vector3} playerPos
   * @param {(type: string) => boolean | void} onPickup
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

      // 1. 距离 < 0.75 米：成功拾取（若返回 false 表示暂不消耗，如满血仙桃）
      if (dist < 0.75) {
        if (drop.refusedApple && this.shouldSkipApplePull?.()) continue;
        const picked = onPickup(drop.type);
        if (picked === false && drop.type === 'apple') drop.refusedApple = true;
        if (picked !== false) {
          this.sound?.playPickup?.();
          this.group.remove(drop.group);
          this.drops.splice(i, 1);
        }
        continue;
      }

      if (drop.refusedApple && dist >= 3.2) drop.refusedApple = false;
      // 2. 距离 < 3.2 米：磁吸飞向玩家（满血时不吸走仙桃）
      if (dist < 3.2) {
        if (drop.type === 'apple' && this.shouldSkipApplePull?.()) continue;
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

        if (drop.group.position.y < MIN_DROP_Y) {
          drop.onGround = true;
          drop.group.position.y = MIN_DROP_Y;
          drop.groundY = MIN_DROP_Y;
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

  applyWildlifeDrops(drops) {
    const currentIds = new Set();
    for (const { id, typeKey, x, y, z } of drops) {
      if (!Object.hasOwn(ANIMAL_RULES, typeKey)) continue;
      currentIds.add(id);
      if (this.#wildlifeDrops.has(id)) continue;

      const group = new THREE.Group();
      const meat = new THREE.Mesh(DROP_BOX, this.#foodMaterials[typeKey]);
      const trim = new THREE.Mesh(DROP_BOX, this.#foodTrimMaterial);
      meat.castShadow = true;
      if (typeKey === 'chicken') {
        meat.scale.set(0.95, 0.75, 0.8);
        trim.scale.set(0.55, 0.3, 0.35);
        trim.position.x = 0.17;
      } else {
        meat.scale.set(1.2, 0.44, 0.83);
        trim.scale.set(0.18, 0.46, 0.83);
        trim.position.x = 0.15;
      }
      group.add(meat, trim);
      group.position.set(x, y, z);
      this.group.add(group);
      this.#wildlifeDrops.set(id, { group, x, y, z, bobPhase: Math.random() * Math.PI * 2 });
    }

    for (const [id, drop] of this.#wildlifeDrops) {
      if (!currentIds.has(id)) {
        this.group.remove(drop.group);
        this.#wildlifeDrops.delete(id);
      }
    }
  }

  updateWildlife(dt, player, onPickupRequest) {
    this.#wildlifePickupCooldown = Math.max(0, this.#wildlifePickupCooldown - dt);
    const pickupPosition = player?.isActive && !player.isDead && player.health < player.maxHealth
      ? player.position
      : null;
    let closestId = null;
    let closestDistance = WILDLIFE_PICKUP_RADIUS;

    for (const [id, drop] of this.#wildlifeDrops) {
      drop.bobPhase += dt * 3.5;
      drop.group.rotation.y += 2.2 * dt;
      drop.group.position.set(drop.x, drop.y + Math.sin(drop.bobPhase) * 0.06, drop.z);
      if (!pickupPosition) continue;

      const dx = pickupPosition.x - drop.x;
      const dy = pickupPosition.y - WILDLIFE_PLAYER_PICKUP_Y_OFFSET - drop.y;
      const dz = pickupPosition.z - drop.z;
      const distance = Math.hypot(dx, dy, dz);
      if (distance >= FOOD_MAGNET_RADIUS || !this.#hasClearWildlifePath(drop, dx, dy, dz, distance)) continue;

      // The visible pull leaves the room's drop position unchanged for pickup checks.
      const pull = (1 - distance / FOOD_MAGNET_RADIUS) * 0.65;
      drop.group.position.x += dx * pull;
      drop.group.position.y += dy * pull;
      drop.group.position.z += dz * pull;
      if (distance <= closestDistance) {
        closestId = id;
        closestDistance = distance;
      }
    }

    if (closestId !== null && this.#wildlifePickupCooldown === 0 && onPickupRequest) {
      this.#wildlifePickupCooldown = FOOD_PICKUP_RETRY_SECONDS;
      onPickupRequest(closestId);
    }
  }

  #hasClearWildlifePath(drop, dx, dy, dz, distance) {
    const steps = Math.max(1, Math.ceil(distance * 5));
    for (let step = 0; step <= steps; step += 1) {
      const fraction = step / steps;
      const block = this.world.getBlock(
        Math.round(drop.x + dx * fraction),
        Math.round(drop.y + dy * fraction),
        Math.round(drop.z + dz * fraction)
      );
      if (!block || isSolidBlockId(block.id)) return false;
    }
    return true;
  }

  dispose() {
    for (const d of this.drops) {
      this.group.remove(d.group);
    }
    this.drops = [];
    this.applyCastleKeyDrop(null);
    this.applyDoorDrops([]);
    this.applyTntDrops([]);
    this.coalMat.dispose();
    this.ironMat.dispose();
    this.keyMat.dispose();
    this.glowMat.dispose();
    this.appleMat.dispose();
    this.appleStemMat.dispose();
    this.appleLeafMat.dispose();
    this.appleGlowMat.dispose();
    this.applyWildlifeDrops([]);
    for (const material of Object.values(this.#foodMaterials)) material.dispose();
    this.#foodTrimMaterial.dispose();
  }
}
