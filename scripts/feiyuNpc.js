import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { blocks, isSolidBlockId } from './blocks.js';

const SPAWN_X = 32;
const SPAWN_Z = 32;
const HEIGHT = 1.9;
const TORSO_HEIGHT = 1.3;
const GREETING_RANGE = 3;
const VISIBILITY_RANGE = 26;
const PLACEMENT_CHECK_INTERVAL = 0.4;

const PLACEMENTS = [
  { x: 32, y: 16, z: 25 },
  { x: 26, y: 15, z: 32 },
  { x: 38, y: 15, z: 32 }
];

const GROUND_IDS = new Set([
  blocks.grass.id,
  blocks.jungleGrass.id,
  blocks.dirt.id,
  blocks.stone.id,
  blocks.sand.id,
  blocks.snow.id
]);

function hasRoomForFeiyu(world, x, y, z) {
  // 老存档可以建到出生点旁，为裙摆、耳朵和尾巴一起预留空间。
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      for (let dy = 1; dy <= 2; dy++) {
        if (world.getTerrainBlockId(x + dx, y + dy, z + dz) !== blocks.empty.id) return false;
      }
    }
  }
  return true;
}

export function findFeiyuPlacement(world) {
  for (const { x, y, z } of PLACEMENTS) {
    if (GROUND_IDS.has(world.getTerrainBlockId(x, y, z)) && hasRoomForFeiyu(world, x, y, z)) {
      return { x, y: y + 0.5, z };
    }
  }
  return null;
}

function hasClearPath(world, from, to) {
  // 方块以整数坐标为中心，逐格检查视线实际穿过的方块。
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

export function canGreetFeiyu(world, playerPosition, position) {
  const target = { x: position.x, y: position.y + TORSO_HEIGHT, z: position.z };
  const distance = Math.hypot(target.x - playerPosition.x, target.y - playerPosition.y, target.z - playerPosition.z);
  return distance <= GREETING_RANGE && hasClearPath(world, playerPosition, target);
}

function loadFeiyuModel() {
  return new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}models/feiyu.glb`);
}

export class FeiyuNpc {
  #world;
  #loadModel;
  #group = new THREE.Group();
  #placement = null;
  #placementTimer = 0;
  #loadStarted = false;
  #mixer = null;

  constructor(scene, world, { loadModel = loadFeiyuModel } = {}) {
    this.#world = world;
    this.#loadModel = loadModel;
    this.#group.name = 'FeiyuNpc';
    this.#group.visible = false;
    scene.add(this.#group);
  }

  async #attachModel() {
    try {
      const { scene: model, animations } = await this.#loadModel();
      const bounds = new THREE.Box3().setFromObject(model);
      const height = bounds.max.y - bounds.min.y;
      if (!Number.isFinite(height) || height <= 0) return;

      const scale = HEIGHT / height;
      const center = bounds.getCenter(new THREE.Vector3());
      const content = new THREE.Group();
      content.scale.setScalar(scale);
      content.position.set(-center.x * scale, -bounds.min.y * scale, -center.z * scale);
      content.add(model);
      model.traverse((object) => {
        if (object.isMesh) {
          object.castShadow = true;
          object.receiveShadow = true;
        }
      });

      const idle = animations?.find((clip) => clip.name === 'Idle');
      if (idle) {
        this.#mixer = new THREE.AnimationMixer(model);
        this.#mixer.clipAction(idle).play();
      }
      this.#group.add(content);
    } catch (error) {
      console.warn('肥鱼模型加载失败', error);
    }
  }

  update(dt, playerPosition) {
    if (Math.hypot(playerPosition.x - SPAWN_X, playerPosition.z - SPAWN_Z) > VISIBILITY_RANGE) {
      this.#group.visible = false;
      this.#placementTimer = 0;
      return;
    }

    this.#placementTimer -= dt;
    if (this.#placementTimer <= 0) {
      this.#placement = findFeiyuPlacement(this.#world);
      this.#placementTimer = PLACEMENT_CHECK_INTERVAL;
      if (this.#placement) {
        const { x, y, z } = this.#placement;
        this.#group.position.set(x, y, z);
        this.#group.rotation.y = Math.atan2(SPAWN_X - x, SPAWN_Z - z);
      }
    }

    const placement = this.#placement;
    if (!placement || !this.#world.getBlock(placement.x, placement.y - 0.5, placement.z)) {
      this.#group.visible = false;
      return;
    }

    if (!this.#loadStarted) {
      this.#loadStarted = true;
      void this.#attachModel();
    }
    this.#group.visible = this.#group.children.length > 0;
    if (this.#group.visible) this.#mixer?.update(dt);
  }

  canGreetFrom(playerPosition) {
    return this.#group.visible && canGreetFeiyu(this.#world, playerPosition, this.#placement);
  }
}
