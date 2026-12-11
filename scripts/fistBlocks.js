import * as THREE from 'three';
import { blocks, isSolidBlockId } from './blocks.js';
import { FIST_BLOCK_ID } from './inventoryModel.js';
import { FIST_INTERVAL, selectFistTarget, traceFistTerrain } from './fistRules.js';
import { blockEditKey } from './multiplayer/blockEdits.js';

const COLORS = { HYF: 0xfcc567, HB: 0x80dfff };
const HINT_REACH = 6;
const PUNCH_DURATION = 0.2;
const PUNCH_FACE = new THREE.Vector3(0, 0, 1);

export class FistBlocks {
  #clock = 0;
  #cooldowns = new Map();
  #markers = new Map();
  #markerGeometry = new THREE.BoxGeometry(1.015, 0.06, 1.015);
  #materials = new Map();
  #entries = new Map();
  #ownerOnline = () => false;
  #aimStart = new THREE.Vector3();
  #aimEnd = new THREE.Vector3();
  #punches = new Map();
  #punchGeometry = new THREE.BoxGeometry(0.68, 0.68, 0.48);

  constructor(scene, world, mobs) {
    this.scene = scene;
    this.world = world;
    this.mobs = mobs;
  }

  #showOwner(key, block, online) {
    const style = online ? block.ownerKey : 'offline';
    let marker = this.#markers.get(key);
    let material = this.#materials.get(style);
    if (!material) {
      material = new THREE.MeshBasicMaterial({ color: COLORS[style] ?? 0x596777 });
      this.#materials.set(style, material);
    }
    if (!marker) {
      marker = new THREE.Mesh(this.#markerGeometry, material);
      marker.position.set(block.x, block.y + 0.37, block.z);
      marker.raycast = () => {};
      this.scene.add(marker);
      this.#markers.set(key, marker);
    } else {
      marker.material = material;
    }
    marker.name = `FistOwner:${block.ownerKey}`;
  }

  getAimHint(camera) {
    camera.getWorldPosition(this.#aimStart);
    camera.getWorldDirection(this.#aimEnd).multiplyScalar(HINT_REACH).add(this.#aimStart);
    const hit = traceFistTerrain(this.world, this.#aimStart, this.#aimEnd, isSolidBlockId);
    if (hit?.id !== FIST_BLOCK_ID || this.#aimStart.distanceToSquared(hit) > HINT_REACH ** 2) return null;

    const owner = this.#entries.get(blockEditKey(hit))?.ownerKey;
    if (!owner) return '拳头方块 · 未认主';
    if (!this.#ownerOnline(owner)) return '拳头方块 · 主人离线';
    return selectFistTarget(this.world, hit, this.mobs.mobs, isSolidBlockId)
      ? null
      : '拳头方块 · 附近没有可攻击的怪物';
  }

  showPunch(block, target) {
    const start = new THREE.Vector3(block.x, block.y, block.z);
    const end = new THREE.Vector3(target.x, target.y, target.z);
    for (const fraction of [0.25, 0.55, 0.85]) {
      this.mobs.spawnParticles(start.clone().lerp(end, fraction), COLORS[block.ownerKey], 3);
    }

    const direction = end.sub(start);
    if (direction.lengthSq() === 0) return;
    direction.normalize();
    const key = blockEditKey(block);
    let mesh = this.#punches.get(key)?.mesh;
    if (!mesh) {
      mesh = new THREE.Mesh(this.#punchGeometry, blocks.fist.material);
      mesh.name = 'FistPunch';
      mesh.raycast = () => {};
      this.scene.add(mesh);
    }
    mesh.position.copy(start);
    mesh.scale.setScalar(0);
    mesh.quaternion.setFromUnitVectors(PUNCH_FACE, direction);
    const faceDistance = 0.5 / Math.max(Math.abs(direction.x), Math.abs(direction.y), Math.abs(direction.z));
    this.#punches.set(key, { mesh, start, direction, faceDistance, elapsed: 0 });
  }

  #updatePunches(dt) {
    for (const [key, punch] of this.#punches) {
      const { start, mesh, direction, faceDistance } = punch;
      punch.elapsed += dt;
      if (punch.elapsed >= PUNCH_DURATION ||
          this.world.getTerrainBlockId(start.x, start.y, start.z) !== FIST_BLOCK_ID) {
        this.scene.remove(mesh);
        this.#punches.delete(key);
        continue;
      }
      const extension = Math.sin(Math.PI * punch.elapsed / PUNCH_DURATION);
      mesh.position.copy(start).addScaledVector(direction, (faceDistance + 0.42) * extension);
      mesh.scale.setScalar(extension);
    }
  }

  update(dt, player, entries, ownerOnline, simulate, onPunch) {
    this.#entries = entries;
    this.#ownerOnline = ownerOnline;
    this.#updatePunches(dt);
    this.#clock += dt;
    const shown = new Set();
    for (const [key, block] of entries) {
      if (!block.ownerKey || this.world.getTerrainBlockId(block.x, block.y, block.z) !== FIST_BLOCK_ID) continue;
      const online = ownerOnline(block.ownerKey);
      if (Math.hypot(player.position.x - block.x, player.position.z - block.z) <= 48) {
        this.#showOwner(key, block, online);
        shown.add(key);
      }
      if (!simulate || !online) continue;
      const cooldown = this.#cooldowns.get(key);
      if (cooldown?.epoch === block.epoch && cooldown.until > this.#clock) continue;
      const target = selectFistTarget(this.world, block, this.mobs.mobs, isSolidBlockId);
      if (!target) continue;
      this.#cooldowns.set(key, { epoch: block.epoch, until: this.#clock + FIST_INTERVAL });
      const impact = { x: target.position.x, y: target.position.y + target.height / 2, z: target.position.z };
      const hp = target.hp;
      this.mobs.attackWithFist(target, player, { key, ...block });
      if (target.hp >= hp) continue;
      this.showPunch(block, impact);
      onPunch(key, block, impact);
    }
    for (const [key, marker] of this.#markers) {
      if (!shown.has(key)) {
        this.scene.remove(marker);
        this.#markers.delete(key);
      }
    }
    for (const key of this.#cooldowns.keys()) {
      if (!simulate || !entries.has(key)) this.#cooldowns.delete(key);
    }
  }
}
