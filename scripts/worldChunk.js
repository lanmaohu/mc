import * as THREE from 'three';
import { doorAxis, doorPose, isDoorBlock } from './doorRules.js';
import { VoxelTerrain } from './voxelTerrain.js';
import { addWildScenery } from './wildScenery.js';
import { BEDROCK_Y, MIN_BUILD_Y, subsoilId } from './worldBounds.js';
import { blocks, isSolidBlockId, isOpaqueBlockId, waterMaterial } from './blocks.js';

const geometry = new THREE.BoxGeometry();
const waterGeometry = new THREE.PlaneGeometry();
const BLOCK_BY_ID = new Map(
  Object.values(blocks)
    .filter((b) => b.id !== blocks.empty.id)
    .map((b) => [b.id, b])
);
// Separate the two materials without introducing new saved door block IDs.
for (const door of [blocks.doorClosed, blocks.doorOpen]) {
  BLOCK_BY_ID.set(door.id + ':upper', { ...door, material: door.upperMaterial ?? door.material });
}
const _rotQuat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _pos = new THREE.Vector3();
const _scale = new THREE.Vector3(1, 1, 1);

export class WorldChunk extends THREE.Group {
  /**
    * @type {{
    *  id: number,
    *  instanceId: number
    * }[][][]}
  */
  data = [];
  #subsoil = [];
  #scenery = null;
  get meadowFlowers() { return this.#scenery?.flowers; }
  get natureSites() { return this.#scenery?.sites; }
  onTorchChange = null;
  #torchKeys = new Set();

  constructor(size, params, dataStore) {
    super();
    this.loaded = false;
    this.size = size;
    this.params = params;
    this.dataStore = dataStore;
  }

  /**
    * Generates the world data and meshes
    */
  generate() {
    this.generateTerrainData();
    this.loadPlayerChanges();
    this.generateMeshes();
    this.loaded = true;
  }

  generateTerrainData() {
    const terrain = new VoxelTerrain(this.size, this.params, this.position);
    this.data = terrain.generate();
    this.wonders = terrain.wonders;
  }

  /**
   * Pulls any changes from the data store and applies them to the data model
   */
  loadPlayerChanges() {
    // Keep negative layers separate from the generator's fixed-size cache.
    const area = this.size.width ** 2;
    this.#subsoil = Array.from({ length: -BEDROCK_Y * area }, (_, i) => ({
      id: subsoilId(BEDROCK_Y + Math.floor(i / area)), instanceId: null
    }));
    for (let x = 0; x < this.size.width; x++) {
      for (let y = MIN_BUILD_Y; y < this.size.height; y++) {
        for (let z = 0; z < this.size.width; z++) {
          if (this.dataStore.contains(this.position.x, this.position.z, x, y, z)) {
            const blockId = this.dataStore.get(this.position.x, this.position.z, x, y, z);
            this.setBlockId(x, y, z, blockId);
          }
        }
      }
    }
  }

  generateWater() {
    const waterMesh = new THREE.Mesh(waterGeometry, waterMaterial);
    waterMesh.rotateX(-Math.PI / 2.0);
    const center = (this.size.width - 1) / 2;
    waterMesh.position.set(center, this.params.terrain.waterOffset + 0.4, center);
    waterMesh.scale.set(this.size.width, this.size.width, 1);
    waterMesh.layers.set(1);

    this.add(waterMesh);
  }

  #hasSolidAt(x, y, z) {
    const block = this.getBlock(x, y, z);
    return block ? isSolidBlockId(block.id) : false;
  }

  #meshKey(x, y, z, cell) {
    if (!isDoorBlock(cell.id)) return cell.id;
    const wx = x + this.position.x, wz = z + this.position.z;
    const saved = this.doorBases?.get(`${wx},${y},${wz}`);
    let base = saved?.doorBase;
    if (!Number.isSafeInteger(base)) {
      // Unmarked legacy doors are paired from the bottom of the column.
      let bottom = y;
      while (isDoorBlock(this.getBlock(x, bottom - 1, z)?.id) &&
          !this.doorBases?.has(`${wx},${bottom - 1},${wz}`)) bottom--;
      base = y - (y - bottom) % 2;
    }
    cell.doorAxis = saved?.doorAxis ?? doorAxis((a, b, c) =>
      this.getBlock(a, b, c)?.id ?? this.readNeighbor?.(a + this.position.x, b, c + this.position.z),
      { x, y: base, z });
    // Keep the original mesh key through a removal, even if the lower half is already gone.
    cell.doorMesh = y === base ? cell.id : cell.id + ':upper';
    return cell.doorMesh;
  }

  #computeInstanceMatrix(x, y, z, blockId, targetMatrix) {
    let px = x;
    let py = y;
    let pz = z;
    let rotY = 0;

    if (blockId === blocks.ladder.id) {
      if (this.#hasSolidAt(x, y, z - 1)) {
        pz = z - 0.42;
        rotY = 0;
      } else if (this.#hasSolidAt(x, y, z + 1)) {
        pz = z + 0.42;
        rotY = Math.PI;
      } else if (this.#hasSolidAt(x - 1, y, z)) {
        px = x - 0.42;
        rotY = Math.PI / 2;
      } else if (this.#hasSolidAt(x + 1, y, z)) {
        px = x + 0.42;
        rotY = -Math.PI / 2;
      }
    } else if (blockId === blocks.torch.id) {
      if (this.#hasSolidAt(x, y - 1, z)) {
        py = y - 0.16;
      } else if (this.#hasSolidAt(x, y, z - 1)) {
        pz = z - 0.38;
      } else if (this.#hasSolidAt(x, y, z + 1)) {
        pz = z + 0.38;
      } else if (this.#hasSolidAt(x - 1, y, z)) {
        px = x - 0.38;
      } else if (this.#hasSolidAt(x + 1, y, z)) {
        px = x + 0.38;
      } else {
        py = y - 0.16;
      }
    } else if (isDoorBlock(blockId)) {
      const pose = doorPose(this.getBlock(x, y, z).doorAxis, blockId === blocks.doorOpen.id);
      px += pose.dx;
      pz += pose.dz;
      rotY = pose.rotation;
    }

    _euler.set(0, rotY, 0);
    _rotQuat.setFromEuler(_euler);
    _pos.set(px, py, pz);
    targetMatrix.compose(_pos, _rotQuat, _scale);
    return targetMatrix;
  }

  /**
    * Generates the 3D representation of the world from the world data
    */
  generateMeshes() {
    this.clear();
    this.#torchKeys.clear();

    this.generateWater();

    const maxCount = this.size.width ** 2 * (this.size.height - BEDROCK_Y);
    const exposedById = new Map();

    for (let x = 0; x < this.size.width; x++) {
      for (let y = BEDROCK_Y; y < this.size.height; y++) {
        for (let z = 0; z < this.size.width; z++) {
          const blockId = this.getBlock(x, y, z).id;
          if (blockId === blocks.empty.id) continue;

          if (blockId === blocks.torch.id) {
            this.#torchKeys.add(`${x},${y},${z}`);
            this.onTorchChange?.(this.position.x + x, y, this.position.z + z, true);
          }

          if (!isOpaqueBlockId(blockId) || !this.isBlockObscured(x, y, z)) {
            const key = this.#meshKey(x, y, z, this.getBlock(x, y, z));
            let list = exposedById.get(key);
            if (!list) {
              list = [];
              exposedById.set(key, list);
            }
            list.push({ x, y, z });
          }
        }
      }
    }

    const matrix = new THREE.Matrix4();
    for (const [blockId, list] of exposedById.entries()) {
      const blockType = BLOCK_BY_ID.get(blockId);
      if (!blockType) continue;

      const blockGeo = blockType.geometry || geometry;
      const capacity = Math.min(maxCount, list.length + 64);
      const mesh = new THREE.InstancedMesh(blockGeo, blockType.material, capacity);
      mesh.name = blockId;
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      for (let i = 0; i < list.length; i++) {
        const { x, y, z } = list[i];
        this.#computeInstanceMatrix(x, y, z, blockType.id, matrix);
        mesh.setMatrixAt(i, matrix);
        this.setBlockInstanceId(x, y, z, i);
      }

      mesh.count = list.length;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      this.add(mesh);
    }
    this.#scenery = addWildScenery(this);
  }

  #ensureMeshForBlock(blockId) {
    const existing = this.children.find((m) => m.name === blockId);
    const blockType = BLOCK_BY_ID.get(blockId);
    if (!blockType) return null;

    const blockGeo = blockType.geometry || geometry;
    if (!existing) {
      const mesh = new THREE.InstancedMesh(blockGeo, blockType.material, 64);
      mesh.name = blockId;
      mesh.count = 0;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.add(mesh);
      return mesh;
    }

    if (existing.count >= existing.instanceMatrix.count) {
      const maxCount = this.size.width ** 2 * (this.size.height - BEDROCK_Y);
      if (existing.instanceMatrix.count >= maxCount) return null;

      const nextCap = Math.min(maxCount, existing.instanceMatrix.count * 2 + 64);
      const grown = new THREE.InstancedMesh(blockGeo, blockType.material, nextCap);
      grown.name = blockId;
      grown.count = existing.count;
      grown.castShadow = true;
      grown.receiveShadow = true;
      grown.instanceMatrix.array.set(
        existing.instanceMatrix.array.subarray(0, existing.count * 16)
      );
      grown.instanceMatrix.needsUpdate = true;
      grown.computeBoundingSphere();

      this.remove(existing);
      existing.dispose();
      this.add(grown);
      return grown;
    }

    return existing;
  }

  /**
  * Gets the block data at (x, y, z)
  * @param {number} x
  * @param {number} y
  * @param {number} z
  * @returns {{id: number, instanceId: number}}
  */
  getBlock(x, y, z) {
    if (this.inBounds(x, y, z)) {
      if (y < 0) return this.#subsoil[((y - BEDROCK_Y) * this.size.width + x) * this.size.width + z];
      return this.data[x][y][z];
    } else {
      return null;
    }
  }

  /**
   * Adds or replaces a block at (x,y,z) with type `blockId`
   * @param {number} x 
   * @param {number} y 
   * @param {number} z 
   * @param {number} blockId 
   */
  addBlock(x, y, z, blockId) {
    if (y <= BEDROCK_Y) return;
    const existing = this.getBlock(x, y, z);
    if (!existing || existing.id === blockId) return;

    if (existing.id === blocks.torch.id) {
      this.#torchKeys.delete(`${x},${y},${z}`);
      this.onTorchChange?.(this.position.x + x, y, this.position.z + z, false);
    }

    if (existing.id !== blocks.empty.id) {
      this.deleteBlockInstance(x, y, z);
    }

    this.setBlockId(x, y, z, blockId);
    this.addBlockInstance(x, y, z);
    this.dataStore.set(this.position.x, this.position.z, x, y, z, blockId);

    if (blockId === blocks.torch.id) {
      this.#torchKeys.add(`${x},${y},${z}`);
      this.onTorchChange?.(this.position.x + x, y, this.position.z + z, true);
    }
  }

  /**
   * Removes the block at (x, y, z)
   * @param {number} x 
   * @param {number} y 
   * @param {number} z 
   */
  removeBlock(x, y, z) {
    if (y <= BEDROCK_Y) return;
    const block = this.getBlock(x, y, z);
    if (block && block.id !== blocks.empty.id) {
      if (block.id === blocks.torch.id) {
        this.#torchKeys.delete(`${x},${y},${z}`);
        this.onTorchChange?.(this.position.x + x, y, this.position.z + z, false);
      }
      this.deleteBlockInstance(x, y, z);
      this.setBlockId(x, y, z, blocks.empty.id);
      this.dataStore.set(this.position.x, this.position.z, x, y, z, blocks.empty.id);
    }
  }

  /**
   * Removes the mesh instance associated with `block` by swapping it
   * with the last instance and decrementing the instance count.
   * @param {number} x 
   * @param {number} y 
   * @param {number} z 
   */
  deleteBlockInstance(x, y, z) {
    const block = this.getBlock(x, y, z);

    if (!block || block.id === blocks.empty.id || block.instanceId === null) return;

    // Get the mesh and instance id of the block
    const key = isDoorBlock(block.id) ? block.doorMesh : block.id;
    const mesh = this.children.find((instanceMesh) => instanceMesh.name === key);
    if (!mesh || mesh.count <= 0) return;
    const instanceId = block.instanceId;

    // Swapping the transformation matrix of the block in the last position
    // with the block that we are going to remove
    const lastMatrix = new THREE.Matrix4();
    mesh.getMatrixAt(mesh.count - 1, lastMatrix);

    // Updating the instance id of the block in the last position to its new instance id
    const v = new THREE.Vector3().setFromMatrixPosition(lastMatrix);
    this.setBlockInstanceId(Math.round(v.x), Math.round(v.y), Math.round(v.z), instanceId);

    // Swapping the transformation matrices
    mesh.setMatrixAt(instanceId, lastMatrix);

    // This effectively removes the last instance from the scene
    mesh.count--;

    // Notify the instanced mesh we updated the instance matrix
    // Also re-compute the bounding sphere so raycasting works
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();

    // Remove the instance associated with the block and update the data model
    this.setBlockInstanceId(x, y, z, null);
  }

  /**
   * Create a new instance for the block at (x,y,z)
   * @param {number} x 
   * @param {number} y 
   * @param {number} z 
   */
  addBlockInstance(x, y, z) {
    const block = this.getBlock(x, y, z);

    // Verify the block exists, it isn't an empty block type, and it doesn't already have an instance
    if (block && block.id !== blocks.empty.id && block.instanceId === null) {
      // Get or lazily allocate/grow the mesh for this block id
      const mesh = this.#ensureMeshForBlock(this.#meshKey(x, y, z, block));
      if (!mesh || mesh.count >= mesh.instanceMatrix.count) return;
      const instanceId = mesh.count++;
      this.setBlockInstanceId(x, y, z, instanceId);

      // Compute the transformation matrix for the new instance and update the instanced
      const matrix = new THREE.Matrix4();
      this.#computeInstanceMatrix(x, y, z, block.id, matrix);
      mesh.setMatrixAt(instanceId, matrix);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }

  /**
    * Sets the block id for the block at (x, y, z)
    * @param {number} x
    * @param {number} y
    * @param {number} z
    * @param {number} id
    */
  setBlockId(x, y, z, id) {
    const cell = this.getBlock(x, y, z);
    if (cell && y > BEDROCK_Y) {
      this.#scenery?.invalidate(x, y, z);
      cell.id = id;
    }
  }


  /**
    * Sets the block instance id for the block at (x, y, z)
    * @param {number} x
    * @param {number} y
    * @param {number} z
    * @param {number} instanceId
    */
  setBlockInstanceId(x, y, z, instanceId) {
    const cell = this.getBlock(x, y, z);
    if (cell) cell.instanceId = instanceId;
  }

  /**
    * Checks if the (x, y, z) coordinates are within bounds
    * @param {number} x
    * @param {number} y
    * @param {number} z
    * @returns {boolean}
    */
  inBounds(x, y, z) {
    if (x >= 0 && x < this.size.width &&
      y >= BEDROCK_Y && y < this.size.height &&
      z >= 0 && z < this.size.width) {
      return true;
    } else {
      return false;
    }
  }

  /**
    * Returns true if this block is completely hidden by other blocks
    * @param {number} x
    * @param {number} y
    * @param {number} z
    * @returns {boolean}
    */
  isBlockObscured(x, y, z) {
    const selfId = this.getBlock(x, y, z)?.id ?? blocks.empty.id;
    if (!isOpaqueBlockId(selfId)) return false;

    const up = this.getBlock(x, y + 1, z)?.id ?? blocks.empty.id;
    const down = this.getBlock(x, y - 1, z)?.id ?? blocks.empty.id;
    const left = this.getBlock(x + 1, y, z)?.id ?? blocks.empty.id;
    const right = this.getBlock(x - 1, y, z)?.id ?? blocks.empty.id;
    const forward = this.getBlock(x, y, z + 1)?.id ?? blocks.empty.id;
    const back = this.getBlock(x, y, z - 1)?.id ?? blocks.empty.id;

    return (
      isOpaqueBlockId(up) &&
      (y === BEDROCK_Y || isOpaqueBlockId(down)) &&
      isOpaqueBlockId(left) &&
      isOpaqueBlockId(right) &&
      isOpaqueBlockId(forward) &&
      isOpaqueBlockId(back)
    );
  }

  disposeInstances() {
    this.#scenery = null;
    if (this.loaded && this.onTorchChange) {
      for (const key of this.#torchKeys) {
        const [x, y, z] = key.split(',').map(Number);
        this.onTorchChange(this.position.x + x, y, this.position.z + z, false);
      }
    }
    this.#torchKeys.clear();
    this.traverse((obj) => {
      if (obj.dispose) obj.dispose();
    });
    this.clear();
  }
}
