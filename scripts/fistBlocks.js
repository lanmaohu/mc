import * as THREE from 'three';
import { isSolidBlockId } from './blocks.js';
import { FIST_BLOCK_ID } from './inventoryModel.js';
import { FIST_INTERVAL, selectFistTarget } from './fistRules.js';

const COLORS = { HYF: 0xfcc567, HB: 0x80dfff };

export class FistBlocks {
  #clock = 0;
  #cooldowns = new Map();
  #markers = new Map();
  #markerGeometry = new THREE.BoxGeometry(1.015, 0.06, 1.015);
  #materials = new Map();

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

  showPunch(block, target) {
    const start = new THREE.Vector3(block.x, block.y, block.z);
    const end = new THREE.Vector3(target.x, target.y, target.z);
    for (const fraction of [0.25, 0.55, 0.85]) {
      this.mobs.spawnParticles(start.clone().lerp(end, fraction), COLORS[block.ownerKey], 3);
    }
  }

  update(dt, player, entries, ownerOnline, simulate, onPunch) {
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
      this.showPunch(block, impact);
      onPunch(key, block, impact);
      this.mobs.attackWithFist(target, player, { key, ...block });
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
