import * as THREE from 'three';
import { ANIMAL_RULES } from '../animalDefinitions.js';
import { isSolidBlockAt } from './voxelMob';

const BOX = new THREE.BoxGeometry(1, 1, 1);
const VISUALS = {
  pig: { height: 1.08, radius: 0.37, speed: 1.05, body: 0xe5979d },
  cow: { height: 1.51, radius: 0.46, speed: 0.85, body: 0xe5d2ae },
  chicken: { height: 0.88, radius: 0.25, speed: 1.2, body: 0xf4eee3 },
  sheep: { height: 1.18, radius: 0.43, speed: 0.95, body: 0xf0e4ce }
};
const EYE = 0x251e1d;
const DEATH_DURATION = 0.32;
const blockCoord = (value) => Math.floor(value + 0.5);

export class VoxelAnimal extends THREE.Group {
  state = 'patrol';
  readyToRemove = false;
  hitFlashTimer = 0;
  #body = new THREE.Group();
  #materials = new Map();
  #legs = [];
  #direction = new THREE.Vector2();
  #moveTimer = 0;
  #fleeTimer = 0;
  #fallSpeed = 0;
  #walkPhase = 0;
  #deathTimer = DEATH_DURATION;
  #target = new THREE.Vector3();
  #targetYaw = 0;
  #hasRemoteTarget = false;

  constructor(id, typeKey) {
    super();
    this.config = { ...ANIMAL_RULES[typeKey], id: typeKey };
    this.mobId = id;
    this.hp = this.config.maxHp;
    this.visual = VISUALS[typeKey];
    this.height = this.visual.height;
    this.radius = this.visual.radius;
    this.add(this.#body);
    this.#buildModel(typeKey);
  }

  #part(w, h, d, x, y, z, color, parent = this.#body) {
    if (!this.#materials.has(color)) {
      this.#materials.set(color, new THREE.MeshLambertMaterial({ color }));
    }
    const part = new THREE.Mesh(BOX, this.#materials.get(color));
    part.scale.set(w, h, d);
    part.position.set(x, y, z);
    part.castShadow = true;
    part.receiveShadow = true;
    part.userData.mob = this;
    parent.add(part);
  }

  #leg(x, y, z, width, length, color, hoof) {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, z);
    this.#body.add(pivot);
    this.#part(width, length, width, 0, -length / 2, 0, color, pivot);
    this.#part(width * 1.05, 0.075, width * 1.25, 0, -length + 0.04, width * 0.13, hoof, pivot);
    this.#legs.push(pivot);
  }

  #quadrupedLegs(x, y, z, width, color, hoof) {
    this.#leg(-x, y, -z, width, y, color, hoof);
    this.#leg(x, y, -z, width, y, color, hoof);
    this.#leg(x, y, z, width, y, color, hoof);
    this.#leg(-x, y, z, width, y, color, hoof);
  }

  #eyes(x, y, z) {
    this.#part(0.075, 0.085, 0.026, -x, y, z, EYE);
    this.#part(0.075, 0.085, 0.026, x, y, z, EYE);
  }

  #buildModel(typeKey) {
    const body = this.visual.body;
    switch (typeKey) {
      case 'pig':
        this.#part(0.69, 0.52, 0.95, 0, 0.54, -0.06, body);
        this.#part(0.50, 0.47, 0.42, 0, 0.73, 0.45, body);
        this.#part(0.33, 0.2, 0.13, 0, 0.66, 0.71, 0xf4acaf);
        this.#part(0.051, 0.06, 0.02, -0.077, 0.675, 0.78, 0x935865);
        this.#part(0.051, 0.06, 0.02, 0.077, 0.675, 0.78, 0x935865);
        this.#part(0.13, 0.18, 0.14, -0.18, 0.99, 0.40, 0xd97e89);
        this.#part(0.13, 0.18, 0.14, 0.18, 0.99, 0.40, 0xd97e89);
        this.#part(0.08, 0.08, 0.14, 0.04, 0.68, -0.58, 0xc96c7a);
        this.#part(0.08, 0.12, 0.08, 0.04, 0.73, -0.63, 0xc96c7a);
        this.#eyes(0.16, 0.84, 0.665);
        this.#quadrupedLegs(0.22, 0.33, 0.34, 0.16, body, 0xa36267);
        break;
      case 'cow': {
        const patch = 0x4a342e;
        this.#part(0.81, 0.66, 1.13, 0, 0.82, -0.12, body);
        this.#part(0.025, 0.38, 0.42, -0.405, 0.87, -0.30, patch);
        this.#part(0.025, 0.27, 0.27, 0.405, 0.78, 0.14, patch);
        this.#part(0.38, 0.026, 0.35, 0.14, 1.15, -0.45, patch);
        this.#part(0.59, 0.54, 0.44, 0, 1.10, 0.48, patch);
        this.#part(0.15, 0.20, 0.025, 0.04, 1.24, 0.705, body);
        this.#part(0.48, 0.22, 0.23, 0, 0.97, 0.72, 0xba8f82);
        this.#part(0.18, 0.12, 0.17, -0.35, 1.22, 0.44, patch);
        this.#part(0.18, 0.12, 0.17, 0.35, 1.22, 0.44, patch);
        this.#part(0.10, 0.17, 0.12, -0.22, 1.42, 0.39, 0xd6c8ae);
        this.#part(0.10, 0.17, 0.12, 0.22, 1.42, 0.39, 0xd6c8ae);
        this.#part(0.09, 0.30, 0.10, 0.13, 0.72, -0.73, patch);
        this.#eyes(0.18, 1.19, 0.718);
        this.#quadrupedLegs(0.27, 0.52, 0.47, 0.19, body, patch);
        break;
      }
      case 'chicken': {
        const yellow = 0xe6a336;
        this.#part(0.42, 0.34, 0.53, 0, 0.37, -0.07, body);
        this.#part(0.34, 0.36, 0.33, 0, 0.62, 0.17, body);
        this.#part(0.11, 0.24, 0.37, -0.22, 0.37, -0.1, 0xd9c8af);
        this.#part(0.11, 0.24, 0.37, 0.22, 0.37, -0.1, 0xd9c8af);
        this.#part(0.24, 0.16, 0.2, 0, 0.48, -0.38, body);
        this.#part(0.19, 0.10, 0.13, 0, 0.60, 0.39, yellow);
        this.#part(0.12, 0.12, 0.08, 0, 0.51, 0.36, 0xc94338);
        this.#part(0.11, 0.12, 0.16, 0, 0.82, 0.18, 0xd3453a);
        this.#eyes(0.10, 0.71, 0.34);
        this.#leg(-0.11, 0.23, -0.03, 0.07, 0.23, yellow, 0xc68526);
        this.#leg(0.11, 0.23, -0.03, 0.07, 0.23, yellow, 0xc68526);
        break;
      }
      case 'sheep': {
        const face = 0x8e786a;
        this.#part(0.80, 0.60, 1.03, 0, 0.68, -0.10, body);
        this.#part(0.78, 0.25, 0.78, 0, 0.98, -0.15, 0xfaedde);
        this.#part(0.13, 0.28, 0.65, -0.41, 0.68, -0.13, 0xe5d7bd);
        this.#part(0.13, 0.26, 0.63, 0.41, 0.71, -0.08, 0xe5d7bd);
        this.#part(0.44, 0.39, 0.43, 0, 0.81, 0.48, face);
        this.#part(0.50, 0.19, 0.40, 0, 1.04, 0.44, body);
        this.#part(0.16, 0.13, 0.14, -0.26, 0.94, 0.47, face);
        this.#part(0.16, 0.13, 0.14, 0.26, 0.94, 0.47, face);
        this.#part(0.24, 0.11, 0.05, 0, 0.71, 0.71, 0xb49a89);
        this.#eyes(0.14, 0.87, 0.701);
        this.#quadrupedLegs(0.24, 0.42, 0.35, 0.15, face, 0x4c3e39);
        break;
      }
    }
  }

  setSnapshot(data, snap = false) {
    this.#target.set(data.x, data.y, data.z);
    this.#targetYaw = data.yaw;
    if (snap || !this.#hasRemoteTarget) {
      this.position.copy(this.#target);
      this.rotation.y = this.#targetYaw;
      this.#fallSpeed = 0;
      this.#moveTimer = 0;
      this.#fleeTimer = 0;
    }
    this.#hasRemoteTarget = true;
    if (data.hp < this.hp) this.hitFlashTimer = 0.14;
    this.hp = data.hp;
    this.state = data.state === 'flee' ? 'flee' : 'patrol';
  }

  startDeath() {
    if (this.state === 'dead') return;
    this.state = 'dead';
    this.hp = 0;
    this.#deathTimer = DEATH_DURATION;
  }

  takeDamage(amount, knockDirection) {
    if (this.state === 'dead' || !Number.isFinite(amount) || amount <= 0) return false;
    this.hp = Math.max(0, this.hp - amount);
    this.hitFlashTimer = 0.17;
    if (this.hp <= 0) {
      this.startDeath();
      return true;
    }
    if (knockDirection && knockDirection.lengthSq() > 0.0001) {
      this.#direction.set(knockDirection.x, knockDirection.z).normalize();
    } else {
      this.#direction.set(Math.sin(this.rotation.y), Math.cos(this.rotation.y));
    }
    this.#fleeTimer = 2.1;
    this.#moveTimer = 0;
    this.state = 'flee';
    return false;
  }

  #canOccupy(world, x, y, z) {
    const minHeight = blockCoord(y + 0.015);
    const maxHeight = blockCoord(y + this.height - 0.03);
    for (let bx = blockCoord(x - this.radius); bx <= blockCoord(x + this.radius); bx++) {
      for (let bz = blockCoord(z - this.radius); bz <= blockCoord(z + this.radius); bz++) {
        if (!world.getBlock(bx, 0, bz)) return false;
        for (let by = minHeight; by <= maxHeight; by++) {
          if (isSolidBlockAt(world, bx, by, bz)) return false;
        }
      }
    }
    return true;
  }

  #hasGroundAt(world, x, y, z) {
    for (let bx = blockCoord(x - this.radius); bx <= blockCoord(x + this.radius); bx++) {
      for (let bz = blockCoord(z - this.radius); bz <= blockCoord(z + this.radius); bz++) {
        if (isSolidBlockAt(world, bx, y, bz)) return true;
      }
    }
    return false;
  }

  #moveTo(world, x, z) {
    const { y } = this.position;
    const floor = blockCoord(y - 0.025);
    if (this.#canOccupy(world, x, y, z)) {
      if (!this.#hasGroundAt(world, x, floor, z) && !this.#hasGroundAt(world, x, floor - 1, z)) return;
      this.position.set(x, y, z);
    } else if (this.#fallSpeed === 0 && this.#hasGroundAt(world, x, floor + 1, z) && this.#canOccupy(world, x, y + 1, z)) {
      this.position.set(x, y + 1, z);
    }
  }

  #applyGravity(dt, world) {
    this.#fallSpeed = Math.max(-14, this.#fallSpeed - 21 * dt);
    const { x, y, z } = this.position;
    const nextY = y + this.#fallSpeed * dt;
    for (let by = blockCoord(y - 0.015); by >= blockCoord(nextY - 0.015); by--) {
      if (this.#hasGroundAt(world, x, by, z)) {
        this.position.y = by + 0.5;
        this.#fallSpeed = 0;
        return;
      }
    }
    this.position.y = nextY;
  }

  update(dt, world) {
    if (!this.#updateAppearance(dt)) return;
    if (!world.getBlock(blockCoord(this.position.x), 0, blockCoord(this.position.z))) return;

    let speed = this.visual.speed;
    this.#fleeTimer = Math.max(0, this.#fleeTimer - dt);
    if (this.#fleeTimer > 0) {
      speed *= 2.4;
    } else {
      this.state = 'patrol';
      this.#moveTimer -= dt;
      if (this.#moveTimer <= 0) {
        if (this.#direction.lengthSq() > 0) {
          this.#direction.set(0, 0);
          this.#moveTimer = 1.0 + Math.random() * 2.4;
        } else {
          const heading = Math.random() * Math.PI * 2;
          this.#direction.set(Math.sin(heading), Math.cos(heading));
          this.#moveTimer = 1.0 + Math.random() * 2.0;
        }
      }
    }

    const { x, z } = this.position;
    if (this.#direction.lengthSq() > 0) {
      this.rotation.y = Math.atan2(this.#direction.x, this.#direction.y);
      this.#moveTo(world, x + this.#direction.x * speed * dt, z);
      this.#moveTo(world, this.position.x, z + this.#direction.y * speed * dt);
    }
    this.#applyGravity(dt, world);
    this.#animateLegs(dt, Math.hypot(this.position.x - x, this.position.z - z) / Math.max(dt, 0.001));
  }

  updateRemote(dt) {
    if (!this.#updateAppearance(dt)) return;
    const { x, z } = this.position;
    const alpha = 1 - Math.exp(-12 * dt);
    this.position.lerp(this.#target, alpha);
    const yaw = this.#targetYaw - this.rotation.y;
    this.rotation.y += Math.atan2(Math.sin(yaw), Math.cos(yaw)) * alpha;
    this.#animateLegs(dt, Math.hypot(this.position.x - x, this.position.z - z) / Math.max(dt, 0.001));
  }

  #updateAppearance(dt) {
    const wasFlashing = this.hitFlashTimer > 0;
    this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
    if (wasFlashing) {
      for (const material of this.#materials.values()) {
        material.emissive.setHex(this.hitFlashTimer > 0 ? 0x661715 : 0x000000);
      }
    }
    if (this.state !== 'dead') return true;
    this.#deathTimer = Math.max(0, this.#deathTimer - dt);
    const progress = 1 - this.#deathTimer / DEATH_DURATION;
    this.#body.rotation.z = (Math.PI / 2) * progress;
    this.#body.scale.setScalar(1 - progress * 0.45);
    this.readyToRemove = this.#deathTimer <= 0;
    if (this.readyToRemove) this.visible = false;
    return false;
  }

  #animateLegs(dt, speed) {
    const stride = Math.min(1, speed / 0.7);
    this.#walkPhase += dt * Math.min(16, speed * 8);
    const swing = Math.sin(this.#walkPhase) * 0.65 * stride;
    this.#legs.forEach((leg, index) => { leg.rotation.x = index % 2 === 0 ? swing : -swing; });
  }

  dispose() {
    for (const material of this.#materials.values()) material.dispose();
  }
}
