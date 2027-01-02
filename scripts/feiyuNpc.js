import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneModel } from 'three/addons/utils/SkeletonUtils.js';
import { isSolidBlockId } from './blocks.js';
import { canSpawnOnFloor, getSpawnFloorY, isSpawnSpaceClear } from './spawnTerrain.js';

const HEIGHT = 1.9;
const RADIUS = 0.55;
const TORSO_HEIGHT = 1.3;
const GREETING_RANGE = 3;
const FOLLOW_SPEED = 4.1;
const FOLLOW_DISTANCE = 2.5;
const GUARD_FOLLOW_DISTANCE = 1.75;
const ATTACK_RANGE = 2.2;
const ATTACK_INTERVAL = 1.2;

function hasClearPath(world, from, to) {
  // 方块以整数坐标为中心，按穿越顺序检查，而不是只查线段端点。
  const start = [from.x + 0.5, from.y + 0.5, from.z + 0.5];
  const direction = [to.x - from.x, to.y - from.y, to.z - from.z];
  const voxel = start.map(Math.floor);
  const step = direction.map(Math.sign);
  const spacing = direction.map((delta) => Math.abs(1 / delta));
  const next = direction.map((delta, axis) => {
    if (delta === 0) return Infinity;
    const edge = voxel[axis] + (step[axis] > 0 ? 1 : 0);
    return (edge - start[axis]) / delta;
  });

  while (true) {
    const blockId = world.getTerrainBlockId(...voxel);
    if (blockId == null || isSolidBlockId(blockId)) return false;

    const crossing = Math.min(...next);
    if (crossing >= 1) return true;
    for (let axis = 0; axis < 3; axis++) {
      if (next[axis] === crossing) {
        voxel[axis] += step[axis];
        next[axis] += spacing[axis];
      }
    }
  }
}

const torso = ({ x, y, z }) => ({ x, y: y + TORSO_HEIGHT, z });
const distanceBetween = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const angleDifference = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

function hasRoomToStand(world, x, y, z) {
  return y + HEIGHT <= world.chunkSize.height - 0.5 && canSpawnOnFloor(world, x, y, z, RADIUS, HEIGHT);
}

export function findFeiyuSpawn(world, playerPosition, playerHeight, yaw) {
  if (![playerPosition.x, playerPosition.y, playerPosition.z, playerHeight, yaw].every(Number.isFinite)) return null;
  const y = getSpawnFloorY(playerPosition.y - playerHeight);
  for (const distance of [2.5, 2.25, 2.75, 2, 3]) {
    const x = playerPosition.x + Math.sin(yaw) * distance;
    const z = playerPosition.z + Math.cos(yaw) * distance;
    if (hasRoomToStand(world, x, y, z) && hasClearPath(world, playerPosition, torso({ x, y, z }))) {
      return { x, y, z };
    }
  }
  return null;
}

export function canGreetFeiyu(world, playerPosition, position) {
  const target = torso(position);
  return distanceBetween(playerPosition, target) <= GREETING_RANGE && hasClearPath(world, playerPosition, target);
}

function loadFeiyuModel() {
  return new GLTFLoader().loadAsync(import.meta.env.BASE_URL + 'models/feiyu.glb');
}

function moveOnGround(world, from, toward, stopDistance, dt) {
  const dx = toward.x - from.x;
  const dz = toward.z - from.z;
  const distance = Math.hypot(dx, dz);
  if (distance <= stopDistance) return from;
  const length = Math.min(FOLLOW_SPEED * dt, distance - stopDistance);
  const yaw = Math.atan2(dx, dz);

  for (const offset of [0, Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2]) {
    const x = from.x + Math.sin(yaw + offset) * length;
    const z = from.z + Math.cos(yaw + offset) * length;
    if (hasRoomToStand(world, x, from.y, z)) return { x, y: from.y, z };
    if (hasRoomToStand(world, x, from.y - 1, z) && isSpawnSpaceClear(world, x, from.y, z, RADIUS, HEIGHT)) {
      return { x, y: from.y - 1, z };
    }
    if (isSpawnSpaceClear(world, from.x, from.y + 1, from.z, RADIUS, HEIGHT) &&
        hasRoomToStand(world, x, from.y + 1, z)) return { x, y: from.y + 1, z };
  }
  return from;
}

export class FeiyuCompanions {
  #actors = new Map();
  #taskDirectives = new Map();
  #asset = null;
  #loadStarted = false;
  #aim = new THREE.Raycaster();
  #aimPoint = new THREE.Vector3();
  #aimBox = new THREE.Box3();

  constructor(scene, world, { loadModel = loadFeiyuModel } = {}) {
    this.scene = scene;
    this.world = world;
    this.loadModel = loadModel;
    this.ownerKey = null;
    this.personalScore = 0;
  }

  get snapshot() {
    return { ownerKey: this.ownerKey, personalScore: this.personalScore, companions: [...this.#actors.values()].map(({ state }) => state) };
  }

  get own() {
    return this.#actors.get(this.ownerKey)?.state ?? null;
  }

  setTaskDirective(ownerKey, directive) {
    if (ownerKey == null) return false;

    if (!directive || directive.type === 'none') {
      this.#taskDirectives.delete(ownerKey);
      return true;
    }

    const actor = this.#actors.get(ownerKey);

    if (!actor || actor.state.hp <= 0) return false;

    if (!['stay', 'move', 'attack', 'follow', 'guard'].includes(directive.type)) {
      return false;
    }

    const task = { type: directive.type };
    const position = directive.position ?? directive.target?.position;

    if (directive.type === 'move' || directive.type === 'attack') {
      if (position != null) {
        const { x, y, z } = position;
        if (![x, y, z].every(Number.isFinite)) return false;
        task.position = { x, y, z };
      } else if (directive.type === 'move') {
        return false;
      }
    }

    if (Number.isFinite(directive.stopDistance)) {
      task.stopDistance = Math.max(0, directive.stopDistance);
    }

    this.#taskDirectives.set(ownerKey, task);
    return true;
  }

  setTaskPosition(ownerKey, position) {
    const actor = this.#actors.get(ownerKey);

    if (!actor || actor.state.hp <= 0 || !position) return false;

    const { x, y, z } = position;

    if (![x, y, z].every(Number.isFinite)) return false;

    // The executor has already checked standability and overlap for
    // recovery positions. Never retain a caller-owned position object.
    const next = { x, y, z };

    actor.state = { ...actor.state, position: next };
    actor.group.position.copy(next);

    return true;
  }

  applySnapshot({ ownerKey, personalScore, companions }) {
    if (this.ownerKey !== ownerKey) {
      this.#taskDirectives.delete(this.ownerKey);
    }
    this.ownerKey = ownerKey;
    this.personalScore = personalScore;
    const seen = new Set();
    for (const state of companions) {
      seen.add(state.ownerKey);
      if (state.hp <= 0) this.#taskDirectives.delete(state.ownerKey);
      const actor = this.#actors.get(state.ownerKey);
      if (actor) {
        if (distanceBetween(actor.state.position, state.position) > 1.5 || actor.state.hp === 0) {
          actor.group.position.copy(state.position);
          actor.group.rotation.y = state.yaw;
        }
        actor.state = state;
      } else {
        const group = new THREE.Group();
        group.name = 'FeiyuCompanion';
        group.userData.ownerKey = state.ownerKey;
        group.position.copy(state.position);
        group.rotation.y = state.yaw;
        group.visible = false;
        this.scene.add(group);
        this.#actors.set(state.ownerKey, { state, group, attackTimer: 0, mixer: null });
      }
    }
    for (const [key, actor] of this.#actors) {
      if (seen.has(key)) continue;
      actor.mixer?.stopAllAction();
      this.scene.remove(actor.group);
      this.#actors.delete(key);
      this.#taskDirectives.delete(key);
    }
    if (this.#actors.size > 0 && !this.#loadStarted) void this.#load();
  }

  applyMotion(companions) {
    for (const { ownerKey, position, yaw } of companions) {
      const actor = this.#actors.get(ownerKey);
      if (actor) actor.state = { ...actor.state, position, yaw };
    }
  }

  findSpawn(position, height, yaw) {
    return findFeiyuSpawn(this.world, position, height, yaw);
  }

  canGuard(target, ownerKey) {
    const state = this.#actors.get(ownerKey)?.state;
    if (state?.mode !== 'defense' || state.hp <= 0) return false;
    const protectedTorso = { x: target.position.x, y: target.position.y - target.height + TORSO_HEIGHT, z: target.position.z };
    const companionTorso = torso(state.position);
    return distanceBetween(companionTorso, protectedTorso) <= 3 && hasClearPath(this.world, companionTorso, protectedTorso);
  }

  canGreetFrom(position) {
    const actor = this.#actors.get(this.ownerKey);
    return Boolean(actor?.group.visible && canGreetFeiyu(this.world, position, actor.state.position));
  }

  canOpenFrom(camera, reach) {
    const actor = this.#actors.get(this.ownerKey);
    if (!actor?.group.visible) return false;
    camera.updateMatrixWorld();
    this.#aim.setFromCamera({ x: 0, y: 0 }, camera);
    const { x, y, z } = actor.group.position;
    this.#aimBox.min.set(x - RADIUS, y + 0.05, z - RADIUS);
    this.#aimBox.max.set(x + RADIUS, y + HEIGHT, z + RADIUS);
    const { ray } = this.#aim;
    const hit = ray.intersectBox(this.#aimBox, this.#aimPoint);
    return Boolean(hit && ray.origin.distanceTo(hit) <= reach && hasClearPath(this.world, ray.origin, hit));
  }

  #isBattle(state) {
    return state.mode === 'battle' && state.battleEndsAt > Date.now();
  }

  battleTargets() {
    const targets = [];
    for (const { state } of this.#actors.values()) {
      if (state.hp <= 0 || !this.#isBattle(state)) continue;
      const { x, y, z } = state.position;
      targets.push({
        id: state.ownerKey, isCompanion: true, isDead: false,
        position: new THREE.Vector3(x, y + HEIGHT, z), radius: RADIUS, height: HEIGHT
      });
    }
    return targets;
  }

  simulate(dt, owners, mobManager, localPlayer) {
    const motion = [];
    for (const actor of this.#actors.values()) {
      const state = actor.state;
      const owner = owners.get(state.ownerKey);
      if (!owner || owner.isDead || state.hp <= 0) continue;
      actor.attackTimer = Math.max(0, actor.attackTimer - dt);
      const feet = state.position;
      const directive = this.#taskDirectives.get(state.ownerKey);

      let hostile = null;
      let toward;
      let next;

      if (directive && directive.type !== 'none') {
        // Task motion takes precedence over legacy chasing. Damage for
        // a task attack is exclusively owned by FeiyuTaskExecutor.
        switch (directive.type) {
          case 'stay': {
            next = feet;
            const ownerDistance = Math.hypot(
              owner.position.x - feet.x,
              owner.position.z - feet.z
            );
            toward = ownerDistance <= GREETING_RANGE ? owner.position : feet;
            break;
          }

          case 'move':
            toward = directive.position;
            next = moveOnGround(
              this.world, feet, toward, directive.stopDistance ?? 0.6, dt
            );
            break;

          case 'attack':
            toward = directive.position ?? feet;
            next = directive.position
              ? moveOnGround(this.world, feet, toward, ATTACK_RANGE * 0.75, dt)
              : feet;
            break;

          case 'follow':
            toward = owner.position;
            next = moveOnGround(this.world, feet, toward, FOLLOW_DISTANCE, dt);
            break;

          case 'guard':
            toward = owner.position;
            next = moveOnGround(this.world, feet, toward, GUARD_FOLLOW_DISTANCE, dt);
            break;

          default:
            toward = feet;
            next = feet;
        }
      } else {
        hostile = this.#isBattle(state) ? this.#findHostile(feet, owner, mobManager.mobs) : null;
        toward = hostile ? hostile.position : owner.position;
        const followDistance = state.mode === 'defense' ? GUARD_FOLLOW_DISTANCE : FOLLOW_DISTANCE;
        const stopDistance = hostile ? ATTACK_RANGE * 0.75 : followDistance;
        next = moveOnGround(this.world, feet, toward, stopDistance, dt);
      }

      const x = toward.x - feet.x;
      const z = toward.z - feet.z;
      const yaw = Math.hypot(x, z) > 0.01 ? Math.atan2(x, z) : state.yaw;
      if (next !== feet || Math.abs(angleDifference(state.yaw, yaw)) > 0.01) {
        actor.state = { ...state, position: next, yaw };
        motion.push({ ownerKey: state.ownerKey, position: next, yaw });
      }

      if (hostile && actor.attackTimer === 0 &&
          distanceBetween(next, hostile.position) <= ATTACK_RANGE &&
          hasClearPath(this.world, torso(next), torso(hostile.position))) {
        actor.attackTimer = ATTACK_INTERVAL;
        mobManager.attackWithCompanion(hostile, owner, localPlayer, 15);
      }
    }
    return motion;
  }

  #findHostile(feet, owner, mobs) {
    let closest = null;
    let closestDistance = Infinity;
    const ownerFloor = getSpawnFloorY(owner.position.y - owner.height);
    for (const mob of mobs) {
      if (mob.state === 'dead' || Math.abs(mob.position.y - ownerFloor) > 0.75 ||
          Math.abs(mob.position.y - feet.y) > 0.75 ||
          Math.hypot(mob.position.x - owner.position.x, mob.position.z - owner.position.z) > 8) continue;
      const distance = distanceBetween(feet, mob.position);
      if (distance < closestDistance && hasClearPath(this.world, torso(feet), torso(mob.position))) {
        closest = mob;
        closestDistance = distance;
      }
    }
    return closest;
  }

  async #load() {
    this.#loadStarted = true;
    try {
      const { scene, animations } = await this.loadModel();
      const bounds = new THREE.Box3().setFromObject(scene);
      const height = bounds.max.y - bounds.min.y;
      if (!Number.isFinite(height) || height <= 0) return;

      const scale = HEIGHT / height;
      const center = bounds.getCenter(new THREE.Vector3());
      scene.traverse((object) => {
        if (object.isMesh) {
          object.castShadow = true;
          object.receiveShadow = true;
        }
      });
      this.#asset = {
        scene, scale, offset: new THREE.Vector3(-center.x * scale, -bounds.min.y * scale, -center.z * scale),
        idle: animations?.find((clip) => clip.name === 'Idle')
      };
    } catch (error) {
      console.warn('肥鱼模型加载失败', error);
    }
  }

  update(dt) {
    for (const actor of this.#actors.values()) {
      const { state, group } = actor;
      const { x, y, z } = state.position;
      group.visible = Boolean(this.#asset && state.hp > 0 &&
        this.world.getBlock(Math.floor(x + 0.5), Math.floor(y), Math.floor(z + 0.5)));
      if (!group.visible) continue;
      if (!group.children.length) {
        const { scene, scale, offset, idle } = this.#asset;
        const model = cloneModel(scene);
        const content = new THREE.Group();
        content.scale.setScalar(scale);
        content.position.copy(offset);
        content.add(model);
        group.add(content);
        if (idle) {
          actor.mixer = new THREE.AnimationMixer(model);
          actor.mixer.clipAction(idle).play();
        }
      }
      const blend = Math.min(1, dt * 14);
      group.position.lerp(state.position, blend);
      group.rotation.y += angleDifference(group.rotation.y, state.yaw) * blend;
      actor.mixer?.update(dt);
    }
  }
}
