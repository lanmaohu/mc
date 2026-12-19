import * as THREE from 'three';
import { VoxelTerrain } from './voxelTerrain.js';
import { blocks, isSolidBlockId, isOpaqueBlockId } from './blocks';

const geometry = new THREE.BoxGeometry();
const BLOCK_BY_ID = new Map(
  Object.values(blocks)
    .filter((b) => b.id !== blocks.empty.id)
    .map((b) => [b.id, b])
);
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
  }

  /**
   * Pulls any changes from the data store and applies them to the data model
   */
  loadPlayerChanges() {
    for (let x = 0; x < this.size.width; x++) {
      for (let y = 0; y < this.size.height; y++) {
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
    const material = new THREE.MeshLambertMaterial({
      color: 0x9090e0,
      transparent: true,
      opacity: 0.5,
      side: THREE.DoubleSide
    });

    const waterMesh = new THREE.Mesh(new THREE.PlaneGeometry(), material);
    waterMesh.rotateX(-Math.PI / 2.0);
    waterMesh.position.set(
      this.size.width / 2,
      this.params.terrain.waterOffset + 0.4,
      this.size.width / 2
    );
    waterMesh.scale.set(this.size.width, this.size.width, 1);
    waterMesh.layers.set(1);

    this.add(waterMesh);
  }

  #hasSolidAt(x, y, z) {
    const block = this.getBlock(x, y, z);
    return block ? isSolidBlockId(block.id) : false;
  }

  #doorSpansX(x, y, z) {
    if (this.#hasSolidAt(x - 1, y, z) || this.#hasSolidAt(x + 1, y, z)) return true;
    if (this.#hasSolidAt(x, y, z - 1) || this.#hasSolidAt(x, y, z + 1)) return false;
    const belowId = this.getBlock(x, y - 1, z)?.id;
    if (belowId === blocks.doorClosed.id || belowId === blocks.doorOpen.id) {
      if (this.#hasSolidAt(x - 1, y - 1, z) || this.#hasSolidAt(x + 1, y - 1, z)) return true;
      if (this.#hasSolidAt(x, y - 1, z - 1) || this.#hasSolidAt(x, y - 1, z + 1)) return false;
    }
    return true;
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
    } else if (blockId === blocks.doorClosed.id) {
      rotY = this.#doorSpansX(x, y, z) ? 0 : Math.PI / 2;
    } else if (blockId === blocks.doorOpen.id) {
      if (this.#doorSpansX(x, y, z)) {
        px = x - 0.40;
        pz = z + 0.40;
        rotY = Math.PI / 2;
      } else {
        px = x + 0.40;
        pz = z - 0.40;
        rotY = 0;
      }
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

    const maxCount = this.size.width * this.size.width * this.size.height;
    const exposedById = new Map();

    for (let x = 0; x < this.size.width; x++) {
      for (let y = 0; y < this.size.height; y++) {
        for (let z = 0; z < this.size.width; z++) {
          const blockId = this.getBlock(x, y, z).id;
          if (blockId === blocks.empty.id) continue;

          if (blockId === blocks.torch.id) {
            this.#torchKeys.add(`${x},${y},${z}`);
            this.onTorchChange?.(this.position.x + x, y, this.position.z + z, true);
          }

          if (!isOpaqueBlockId(blockId) || !this.isBlockObscured(x, y, z)) {
            let list = exposedById.get(blockId);
            if (!list) {
              list = [];
              exposedById.set(blockId, list);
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
      const noCastShadow = blockId === blocks.cloud.id || blockId === blocks.torch.id || blockId === blocks.ladder.id;
      const mesh = new THREE.InstancedMesh(blockGeo, blockType.material, capacity);
      mesh.name = blockId;
      mesh.castShadow = !noCastShadow;
      mesh.receiveShadow = blockId !== blocks.cloud.id;

      for (let i = 0; i < list.length; i++) {
        const { x, y, z } = list[i];
        this.#computeInstanceMatrix(x, y, z, blockId, matrix);
        mesh.setMatrixAt(i, matrix);
        this.setBlockInstanceId(x, y, z, i);
      }

      mesh.count = list.length;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      this.add(mesh);
    }
  }

  #ensureMeshForBlock(blockId) {
    const existing = this.children.find((m) => m.name === blockId);
    const blockType = BLOCK_BY_ID.get(blockId);
    if (!blockType) return null;

    const noCastShadow = blockId === blocks.cloud.id || blockId === blocks.torch.id || blockId === blocks.ladder.id;
    const blockGeo = blockType.geometry || geometry;
    if (!existing) {
      const mesh = new THREE.InstancedMesh(blockGeo, blockType.material, 64);
      mesh.name = blockId;
      mesh.count = 0;
      mesh.castShadow = !noCastShadow;
      mesh.receiveShadow = blockId !== blocks.cloud.id;
      this.add(mesh);
      return mesh;
    }

    if (existing.count >= existing.instanceMatrix.count) {
      const maxCount = this.size.width * this.size.width * this.size.height;
      if (existing.instanceMatrix.count >= maxCount) return null;

      const nextCap = Math.min(maxCount, existing.instanceMatrix.count * 2 + 64);
      const grown = new THREE.InstancedMesh(blockGeo, blockType.material, nextCap);
      grown.name = blockId;
      grown.count = existing.count;
      grown.castShadow = !noCastShadow;
      grown.receiveShadow = blockId !== blocks.cloud.id;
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
    const mesh = this.children.find((instanceMesh) => instanceMesh.name === block.id);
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
      const mesh = this.#ensureMeshForBlock(block.id);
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
    if (this.inBounds(x, y, z)) {
      this.data[x][y][z].id = id;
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
    if (this.inBounds(x, y, z)) {
      this.data[x][y][z].instanceId = instanceId;
    }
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
      y >= 0 && y < this.size.height &&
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
      isOpaqueBlockId(down) &&
      isOpaqueBlockId(left) &&
      isOpaqueBlockId(right) &&
      isOpaqueBlockId(forward) &&
      isOpaqueBlockId(back)
    );
  }

  disposeInstances() {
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
