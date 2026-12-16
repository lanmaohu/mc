import * as THREE from 'three';
import { SimplexNoise } from 'three/examples/jsm/math/SimplexNoise.js';
import { RNG } from './rng';
import { findNaturalMonsterBlock } from './naturalMonsterBlock.js';
import { blocks, resources, isSolidBlockId, isOpaqueBlockId } from './blocks';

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
    const rng = new RNG(this.params.seed);
    this.initializeTerrain();
    this.generateTerrain(rng);
    this.generateClouds(rng);
    const monsterBlock = findNaturalMonsterBlock({
      seed: this.params.seed,
      originX: this.position.x,
      originZ: this.position.z,
      width: this.size.width,
      height: this.size.height,
      waterY: this.params.terrain.waterOffset,
      readBlock: (x, y, z) => this.getBlock(x, y, z)?.id
    });
    this.naturalMonsterBlock = null;
    if (monsterBlock) {
      const { x, y, z } = monsterBlock;
      this.setBlockId(x, y, z, blocks.monsterBlock.id);
      this.naturalMonsterBlock = { x: this.position.x + x, y, z: this.position.z + z };
    }
  }

  /**
    * Initializes an empty world
    */
  initializeTerrain() {
    this.data = [];
    for (let x = 0; x < this.size.width; x++) {
      const slice = [];
      for (let y = 0; y < this.size.height; y++) {
        const row = [];
        for (let z = 0; z < this.size.width; z++) {
          row.push({
            id: blocks.empty.id,
            instanceId: null
          });
        }
        slice.push(row);
      }
      this.data.push(slice);
    }
  }

  /**
   * Get the biome at the local chunk coordinates (x,z)
   * @param {SimplexNoise} simplex 
   * @param {number} x 
   * @param {number} z 
   */
  getBiome(simplex, x, z) {
    let noise = 0.5 * simplex.noise(
      (this.position.x + x) / this.params.biomes.scale,
      (this.position.z + z) / this.params.biomes.scale
    ) + 0.5;

    noise += this.params.biomes.variation.amplitude * (simplex.noise(
      (this.position.x + x) / this.params.biomes.variation.scale,
      (this.position.z + z) / this.params.biomes.variation.scale
    ));

    if (noise < this.params.biomes.tundraToTemperate) {
      return 'Tundra';
    } else if (noise < this.params.biomes.temperateToJungle) {
      return 'Temperate';
    } else if (noise < this.params.biomes.jungleToDesert) {
      return 'Jungle';
    } else {
      return 'Desert';
    }
  }

  /**
   * Generates the terrain data for the world
   */
  generateTerrain(rng) {
    const simplex = new SimplexNoise(rng);
    for (let x = 0; x < this.size.width; x++) {
      for (let z = 0; z < this.size.width; z++) {
        const biome = this.getBiome(simplex, x, z);

        // Compute the noise value at this x-z location
        const value = simplex.noise(
          (this.position.x + x) / this.params.terrain.scale,
          (this.position.z + z) / this.params.terrain.scale
        );

        // Scale the noise based on the magnitude/offset
        const scaledNoise = this.params.terrain.offset +
          this.params.terrain.magnitude * value;

        // Computing the height of the terrain at this x-z location
        let height = Math.floor(scaledNoise);

        // Clamping height between 0 and max height
        height = Math.max(0, Math.min(height, this.size.height - 1));

        // Fill in all blocks at or below the terrain height
        for (let y = this.size.height; y >= 0; y--) {
          if (y <= this.params.terrain.waterOffset && y === height) {
            this.setBlockId(x, y, z, blocks.sand.id);
          } else if (y === height) {
            let groundBlockType;
            if (biome === 'Desert') {
              groundBlockType = blocks.sand.id;
            } else if (biome === 'Temperate') {
              groundBlockType = blocks.grass.id;
            } else if (biome === 'Tundra') {
              groundBlockType = blocks.snow.id;
            } else if (biome === 'Jungle') {
              groundBlockType = blocks.jungleGrass.id;
            }

            this.setBlockId(x, y, z, groundBlockType);

            // Randomly generate a tree
            if (rng.random() < this.params.trees.frequency) {
              this.generateTree(rng, biome, x, height + 1, z);
            }
          } else if (y < height && this.getBlock(x, y, z).id === blocks.empty.id) {
            const depthFromSurface = height - y;
            this.generateResourceIfNeeded(simplex, x, y, z, depthFromSurface, biome);
          }
        }
      }
    }
  }

  /**
   * 按离地表的深度分层生成地下材质：
   * - 浅表 1~3 格：泥土（沙漠或水下为沙子）
   * - 4 格及以下：岩石层（石头为主，镶嵌煤矿脉和深层铁矿脉）
   * @param {SimplexNoise} simplex
   * @param {number} x
   * @param {number} y
   * @param {number} z
   * @param {number} depthFromSurface
   * @param {string} biome
   */
  generateResourceIfNeeded(simplex, x, y, z, depthFromSurface = 1, biome = 'Temperate') {
    if (depthFromSurface <= 3) {
      const soilId = (biome === 'Desert' || y <= this.params.terrain.waterOffset)
        ? blocks.sand.id
        : blocks.dirt.id;
      this.setBlockId(x, y, z, soilId);
      return;
    }

    // 第 4 层及更深处默认全部为坚硬石头
    let blockId = blocks.stone.id;

    const coalValue = simplex.noise3d(
      (this.position.x + x) / blocks.coalOre.scale.x,
      (this.position.y + y) / blocks.coalOre.scale.y,
      (this.position.z + z) / blocks.coalOre.scale.z
    );
    if (coalValue > blocks.coalOre.scarcity) {
      blockId = blocks.coalOre.id;
    }

    if (depthFromSurface >= 5) {
      const ironValue = simplex.noise3d(
        (this.position.x + x + 137) / blocks.ironOre.scale.x,
        (this.position.y + y + 53) / blocks.ironOre.scale.y,
        (this.position.z + z + 211) / blocks.ironOre.scale.z
      );
      const ironThreshold = y <= 5 ? blocks.ironOre.scarcity - 0.08 : blocks.ironOre.scarcity;
      if (ironValue > ironThreshold) {
        blockId = blocks.ironOre.id;
      }
    }

    this.setBlockId(x, y, z, blockId);
  }

  /**
   * Creates a tree appropriate for the biome at (x, y, z)
   * @param {string} biome
   * @param {number} x
   * @param {number} y
   * @param {number} z
   */
  generateTree(rng, biome, x, y, z) {
    const minH = this.params.trees.trunk.minHeight;
    const maxH = this.params.trees.trunk.maxHeight;
    const h = Math.round(minH + (maxH - minH) * rng.random());

    for (let treeY = y; treeY < y + h; treeY++) {
      if (biome === 'Temperate' || biome === 'Tundra') {
        this.setBlockId(x, treeY, z, blocks.tree.id);
      } else if (biome === 'Jungle') {
        this.setBlockId(x, treeY, z, blocks.jungleTree.id);
      } else if (biome === 'Desert') {
        this.setBlockId(x, treeY, z, blocks.cactus.id);
      }
    }

    // Generate canopy centered on the top of the tree
    if (biome === 'Temperate' || biome === 'Jungle') {
      this.generateTreeCanopy(biome, x, y + h, z, rng);
    }
  }

  generateTreeCanopy(biome, centerX, centerY, centerZ, rng) {
    const minR = this.params.trees.canopy.minRadius;
    const maxR = this.params.trees.canopy.maxRadius;
    const r = Math.round(minR + (maxR - minR) * rng.random());

    for (let x = -r; x <= r; x++) {
      for (let y = -r; y <= r; y++) {
        for (let z = -r; z <= r; z++) {
          const n = rng.random();

          // Make sure the block is within the canopy radius
          if (x * x + y * y + z * z > r * r) continue;
          // Don't overwrite an existing block
          const block = this.getBlock(centerX + x, centerY + y, centerZ + z);
          if (block && block.id !== blocks.empty.id) continue;
          // Fill in the tree canopy with leaves based on the density parameter
          if (n < this.params.trees.canopy.density) {
            if (biome === 'Temperate') {
              this.setBlockId(centerX + x, centerY + y, centerZ + z, blocks.leaves.id);
            } else if (biome === 'Jungle') {
              this.setBlockId(centerX + x, centerY + y, centerZ + z, blocks.jungleLeaves.id);
            }
          }
        }
      }
    }
  }

  /**
   * Creates happy little clouds
   * @param {RNG} rng 
   */
  generateClouds(rng) {
    const simplex = new SimplexNoise(rng);
    for (let x = 0; x < this.size.width; x++) {
      for (let z = 0; z < this.size.width; z++) {
        const value = (simplex.noise(
          (this.position.x + x) / this.params.clouds.scale,
          (this.position.z + z) / this.params.clouds.scale
        ) + 1) * 0.5;

        if (value < this.params.clouds.density) {
          this.setBlockId(x, this.size.height - 1, z, blocks.cloud.id);
        }
      }
    }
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
      const mesh = new THREE.InstancedMesh(blockGeo, blockType.material, capacity);
      mesh.name = blockId;
      mesh.castShadow = true;
      mesh.receiveShadow = true;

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
      const maxCount = this.size.width * this.size.width * this.size.height;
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
