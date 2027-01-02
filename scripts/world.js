import { preserveLayout } from './wonders/terrain.js';
import { protectedSnowCell } from './snow/layout.js';
import { arenaCanEdit, arenaContains, arenaProtects } from './arenaRules.js';
import { createTerrainParams } from './voxelTerrain.js';
import { BEDROCK_Y, subsoilId } from './worldBounds.js';
import * as THREE from 'three';
import { WorldChunk } from './worldChunk';
import { DataStore } from './dataStore';
import { blocks } from './blocks';

const TERRAIN_CACHE_LIMIT = 24;

export class World extends THREE.Group {
  doorBases = new Map();
  arenaSite = null;
  arenaRound = null;

  canEditTerrain(x, y, z, position) {
    if (y <= BEDROCK_Y || y >= this.chunkSize.height) return false;
    if (this.homeCanEdit?.(x,z,position)===false) return false;
    if (position && this.teamCanEdit?.(x,y,z)===false) return false;
    if (protectedSnowCell(x, y, z) || arenaProtects(this.arenaSite, x, y, z)) return false;
    if (!arenaCanEdit(this.arenaSite, x, y, z) || !position) return true;
    return arenaContains(this.arenaSite, position.x, position.y, position.z);
  }

  /**
   * Whether or not we want to load the chunks asynchronously
   */
  asyncLoading = true;

  /**
  * The number of chunks to render around the player.
  * When this is set to 0, the chunk the player is on
  * is the only one that is rendered. If it is set to 1,
  * the adjacent chunks are rendered; if set to 2, the
  * chunks adjacent to those are rendered, and so on.
  */
  drawDistance = 3;

  chunkSize = {
    width: 32,
    height: 32
  };

  params = createTerrainParams();

  dataStore = new DataStore();
  maxChunksPerFrame = 2;
  #chunkBuildQueue = [];
  #viewWindow = null;
  #terrainBlockIds = new Map();
  #terrainRevision = 0;
  #blockChangeListeners = [];
  onBlockChanged = null;
  strikes = new Set();
  onTorchChange = null;
  onSave = null;
  onLoad = null;
  customSaveHandler = null;
  customLoadHandler = null;

  constructor(seed = 0) {
    super();
    this.seed = seed;

    document.addEventListener('keydown', (ev) => {
      switch (ev.code) {
        case 'F1':
          this.save();
          break;
        case 'F2':
          this.load();
          break;
      }
    });
  }

  get terrainRevision() {
    return this.#terrainRevision;
  }

  addBlockChangeListener(fn) {
    if (typeof fn === 'function') {
      this.#blockChangeListeners.push(fn);
    }
  }

  /**
   * Saves the world data to local storage
   */
  save() {
    if (this.customSaveHandler) {
      this.customSaveHandler();
      return;
    }
    localStorage.setItem('minecraft_params', JSON.stringify(this.params));
    localStorage.setItem('minecraft_data', JSON.stringify(this.dataStore.data));
    this.onSave?.();
    document.getElementById('status').innerHTML = 'GAME SAVED';
    setTimeout(() => document.getElementById('status').innerHTML = '', 3000);
  }

  /**
   * Loads the game from disk
   */
  load() {
    if (this.customLoadHandler) {
      this.customLoadHandler();
      return;
    }
    const savedParams = localStorage.getItem('minecraft_params');
    const savedData = localStorage.getItem('minecraft_data');
    if (!savedParams || !savedData) return;

    this.params = JSON.parse(savedParams);
    this.dataStore.data = JSON.parse(savedData);
    this.onLoad?.();
    document.getElementById('status').innerHTML = 'GAME LOADED';
    setTimeout(() => document.getElementById('status').innerHTML = '', 3000);
    this.generate();
  }

  /**
   * Regenerate the world data model and the meshes
   */
  generate(clearCache = false, preparedSpawn = null) {
    this.#terrainRevision++;
    if (clearCache) {
      this.strikes.clear();
      this.dataStore.clear();
    }

    this.params.wildPreserve = clearCache ? [] : preserveLayout(this.params, this.dataStore.data, true);
    this.params.wildVersion = 2;
    this.#terrainBlockIds.clear();
    if (preparedSpawn) this.remove(preparedSpawn);
    this.disposeChunks();
    if (preparedSpawn) this.add(preparedSpawn);

    const coords = [];
    for (let x = -this.drawDistance; x <= this.drawDistance; x++) {
      for (let z = -this.drawDistance; z <= this.drawDistance; z++) {
        coords.push({ x, z });
      }
    }
    coords.sort((a, b) => {
      const da = (a.x - 1) ** 2 + (a.z - 1) ** 2;
      const db = (b.x - 1) ** 2 + (b.z - 1) ** 2;
      return da - db;
    });

    for (const c of coords) {
      this.generateChunk(c.x, c.z);
    }
  }

  /**
   * 按每帧预算分批构建队列中距离玩家最近的区块，防止移动端同时构建大量区块造成卡顿或闪退
   * @param {THREE.Vector3 | null} playerPos
   * @param {number} budget
   */
  processChunkQueue(playerPos, budget = this.maxChunksPerFrame) {
    if (this.#chunkBuildQueue.length === 0) return;

    this.#chunkBuildQueue = this.#chunkBuildQueue.filter(
      (chunk) => chunk.parent === this && !chunk.loaded
    );
    if (this.#chunkBuildQueue.length === 0) return;

    if (playerPos) {
      const half = this.chunkSize.width * 0.5;
      this.#chunkBuildQueue.sort((a, b) => {
        const dxa = a.position.x + half - playerPos.x;
        const dza = a.position.z + half - playerPos.z;
        const dxb = b.position.x + half - playerPos.x;
        const dzb = b.position.z + half - playerPos.z;
        return dxa * dxa + dza * dza - (dxb * dxb + dzb * dzb);
      });
    }

    const startTime = performance.now();
    let built = 0;
    while (built < budget && this.#chunkBuildQueue.length > 0) {
      const chunk = this.#chunkBuildQueue.shift();
      chunk.generate();
      built++;
      if (performance.now() - startTime > 12) break;
    }
  }

  /**
   * Updates the visible portions of the world based on the
   * current player position
   * @param {Player} player 
   */
  update(player) {
    const { position } = player;
    const x = Math.floor(position.x / this.chunkSize.width);
    const z = Math.floor(position.z / this.chunkSize.width);
    const range = this.drawDistance;
    const last = this.#viewWindow;
    // Movement within the same chunk only changes the build priority.
    if (!last || last.x !== x || last.z !== z || last.range !== range) {
      const visible = this.getVisibleChunks(player);
      this.removeUnusedChunks(visible);
      for (const chunk of this.getChunksToAdd(visible)) this.generateChunk(chunk.x, chunk.z);
      // getVisibleChunks lists complete columns, from west to east. Keep
      // direct references to queued chunks too; they finish loading in place.
      const chunks = visible.map(({ x, z }) => this.getChunk(x, z));
      this.#viewWindow = { x, z, range, chunks, stride: range * 2 + 1 };
    }
    this.processChunkQueue(position);
  }

  /**
   * Returns an array containing the coordinates of the chunks that 
   * are currently visible to the player
   * @param {Player} player 
   * @returns {{ x: number, z: number}[]}
   */
  getVisibleChunks(player) {
    const visibleChunks = [];

    const coords = this.worldToChunkCoords(
      player.position.x,
      player.position.y,
      player.position.z
    );

    const chunkX = coords.chunk.x;
    const chunkZ = coords.chunk.z;

    for (let x = chunkX - this.drawDistance; x <= chunkX + this.drawDistance; x++) {
      for (let z = chunkZ - this.drawDistance; z <= chunkZ + this.drawDistance; z++) {
        visibleChunks.push({ x, z });
      }
    }

    return visibleChunks;
  }

  /**
   * Returns an array containing the coordinates of the chunks that 
   * are not yet loaded and need to be added to the scene
   * @param {{ x: number, z: number}[]} visibleChunks 
   * @returns {{ x: number, z: number}[]}
   */
  getChunksToAdd(visibleChunks) {
    return visibleChunks.filter(({ x, z }) => !this.getChunk(x, z));
  }

  /**
   * Removes current loaded chunks that are no longer visible to the player
   * @param {{ x: number, z: number}[]} visibleChunks 
   */
  removeUnusedChunks(visibleChunks) {
    const keep = new Set(visibleChunks.map(({ x, z }) => this.getChunk(x, z)));
    for (const chunk of [...this.children]) {
      if (!keep.has(chunk)) this.#unloadChunk(chunk);
    }
  }

  #unloadChunk(chunk) {
    this.#viewWindow = null;
    chunk.disposeInstances();
    this.remove(chunk);
  }

  /**
   * Generates the chunk at the (x, z) coordinates
   * @param {number} x 
   * @param {number} z
   */
  generateChunk(x, z) {
    if (this.getChunk(x, z)) return;
    const chunk = new WorldChunk(this.chunkSize, this.params, this.dataStore);
    chunk.doorBases = this.doorBases;
    chunk.readNeighbor = (x, y, z) => this.getTerrainBlockId(x, y, z);
    chunk.position.set(
      x * this.chunkSize.width,
      0,
      z * this.chunkSize.width);
    chunk.userData = { x, z };
    chunk.onTorchChange = (wx, wy, wz, active) => {
      this.onTorchChange?.(wx, wy, wz, active);
    };

    if (this.asyncLoading) {
      this.#chunkBuildQueue.push(chunk);
    } else {
      chunk.generate();
    }

    this.#viewWindow = null;
    this.add(chunk);
  }

  /**
   * Gets the block data at (x, y, z)
   * @param {number} x 
   * @param {number} y 
   * @param {number} z 
   * @returns {{id: number, instanceId: number} | null}
   */
  getBlock(x, y, z) {
    const { width } = this.chunkSize;
    const cx = Math.floor(x / width), cz = Math.floor(z / width);
    const chunk = this.getChunk(cx, cz);
    return chunk?.loaded ? chunk.getBlock(x - cx * width, y, z - cz * width) : null;
  }

  // Wildlife simulation reads terrain independently of the local view distance.
  getTerrainBlockId(x, y, z) {
    const { width, height } = this.chunkSize;
    if (y < BEDROCK_Y || y >= height) return null;
    if (y === BEDROCK_Y) return blocks.bedrock.id;

    const { chunk, block: local } = this.worldToChunkCoords(x, y, z);
    const rendered = this.getChunk(chunk.x, chunk.z);
    if (rendered?.loaded) return rendered.getBlock(local.x, y, local.z)?.id ?? null;

    const originX = chunk.x * width;
    const originZ = chunk.z * width;
    const changedId = this.dataStore.get(originX, originZ, local.x, y, local.z);
    if (changedId !== undefined) return changedId;
    if (y < 0) return subsoilId(y);

    const { ids } = this.#getNaturalTerrain(chunk.x, chunk.z);
    return ids[(local.x * height + y) * width + local.z];
  }

  #getNaturalTerrain(chunkX, chunkZ) {
    const key = `${chunkX},${chunkZ}`;
    const cached = this.#terrainBlockIds.get(key);
    if (cached) return cached;

    const { width, height } = this.chunkSize;
    const terrain = new WorldChunk(this.chunkSize, this.params, this.dataStore);
    terrain.position.set(chunkX * width, 0, chunkZ * width);
    terrain.generateTerrainData();

    const ids = new Uint16Array(width * height * width);
    let index = 0;
    for (const slice of terrain.data) {
      for (const row of slice) {
        for (const block of row) ids[index++] = block.id;
      }
    }
    if (this.#terrainBlockIds.size >= TERRAIN_CACHE_LIMIT) {
      this.#terrainBlockIds.delete(this.#terrainBlockIds.keys().next().value);
    }
    const info = { ids };
    this.#terrainBlockIds.set(key, info);
    return info;
  }

  getMonsterBlockSources(positions, radius) {
    const { width } = this.chunkSize;
    const nearbyChunks = new Map();
    const sources = new Map();
    const radiusSq = radius ** 2;

    for (const player of positions) {
      if (!Number.isFinite(player.x) || !Number.isFinite(player.z) ||
          Math.abs(player.x) > Number.MAX_SAFE_INTEGER - radius ||
          Math.abs(player.z) > Number.MAX_SAFE_INTEGER - radius) continue;
      for (let x = Math.floor((player.x - radius) / width); x <= Math.floor((player.x + radius) / width); x++) {
        for (let z = Math.floor((player.z - radius) / width); z <= Math.floor((player.z + radius) / width); z++) {
          nearbyChunks.set(`${x},${z}`, { x, z });
        }
      }
    }

    const collect = (block) => {
      if (block && positions.some(player => (block.x - player.x) ** 2 + (block.z - player.z) ** 2 <= radiusSq)) {
        sources.set(`${block.x},${block.y},${block.z}`, block);
      }
    };
    for (const { x, z } of nearbyChunks.values()) {
      for (const placed of this.dataStore.getMonsterBlocks(x * width, z * width)) collect(placed);
    }
    return [...sources.values()];
  }

  /**
   * Returns the coordinates of the block at world (x,y,z)
   *  - `chunk` is the coordinates of the chunk containing the block
   *  - `block` is the coordinates of the block relative to the chunk
   * @param {number} x 
   * @param {number} y 
   * @param {number} z 
   * @returns {{
   *  chunk: { x: number, z: number},
   *  block: { x: number, y: number, z: number}
   * }}
   */
  worldToChunkCoords(x, y, z) {
    const chunkCoords = {
      x: Math.floor(x / this.chunkSize.width),
      z: Math.floor(z / this.chunkSize.width)
    };

    const blockCoords = {
      x: x - this.chunkSize.width * chunkCoords.x,
      y,
      z: z - this.chunkSize.width * chunkCoords.z
    };

    return {
      chunk: chunkCoords,
      block: blockCoords
    }
  }

  /**
   * Returns the WorldChunk object at the specified coordinates
   * @param {number} chunkX
   * @param {number} chunkZ
   * @returns {WorldChunk | null}
   */
  getChunk(chunkX, chunkZ) {
    const view = this.#viewWindow;
    if (view) {
      if (!Number.isInteger(chunkX) || !Number.isInteger(chunkZ)) return;
      const i = chunkX - view.x + view.range;
      const j = chunkZ - view.z + view.range;
      if (i < 0 || j < 0 || i >= view.stride || j >= view.stride) return;
      return view.chunks[i * view.stride + j];
    }
    // During initial generation and structural edits the window is incomplete.
    return this.children.find(({ userData }) => userData.x === chunkX && userData.z === chunkZ);
  }

  // Apply the saved edit batch immediately and rebuild only affected visible chunks.
  applyStructureEdits(edits) {
    const width = this.chunkSize.width;
    const affected = new Map();
    for (const edit of edits) {
      if (edit.y <= BEDROCK_Y) continue;
      this.strikes.delete([edit.x,edit.y,edit.z].join(','));
      const { chunk, block } = this.worldToChunkCoords(edit.x, edit.y, edit.z);
      this.dataStore.set(chunk.x * width, chunk.z * width, block.x, block.y, block.z, edit.id ?? edit.blockId);
      affected.set(`${chunk.x},${chunk.z}`, chunk);
    }
    this.#terrainRevision++;
    for (const { x, z } of affected.values()) {
      const chunk = this.getChunk(x, z);
      if (!chunk?.loaded) continue;
      this.#unloadChunk(chunk);
      this.generateChunk(x, z);
    }
  }

  disposeChunks() {
    this.#chunkBuildQueue = [];
    this.#viewWindow = null;
    for (const chunk of this.children) chunk.disposeInstances();
    this.clear();
  }

  /**
   * Adds a new block at (x,y,z) of type `blockId`
   * @param {number} x 
   * @param {number} y 
   * @param {number} z 
   * @param {number} blockId 
   * @param {boolean} notify
   */
  addBlock(x, y, z, blockId, notify = true, door = null) {
    if (y <= BEDROCK_Y || blockId === blocks.bedrock.id) return;
    if (notify && !this.canEditTerrain(x, y, z)) return;
    this.#terrainRevision++;
    this.strikes.delete([x,y,z].join(','));
    if (door && Number.isSafeInteger(door.doorBase)) this.doorBases.set(`${x},${y},${z}`, door);
    else this.doorBases.delete(`${x},${y},${z}`);
    const coords = this.worldToChunkCoords(x, y, z);
    const chunkWorldX = coords.chunk.x * this.chunkSize.width;
    const chunkWorldZ = coords.chunk.z * this.chunkSize.width;
    this.dataStore.set(chunkWorldX, chunkWorldZ, coords.block.x, coords.block.y, coords.block.z, blockId);

    const chunk = this.getChunk(coords.chunk.x, coords.chunk.z);
    if (chunk && chunk.loaded) {
      chunk.addBlock(
        coords.block.x,
        coords.block.y,
        coords.block.z,
        blockId
      );

      // Hide neighboring blocks if they are completely obscured
      this.hideBlock(x - 1, y, z);
      this.hideBlock(x + 1, y, z);
      this.hideBlock(x, y - 1, z);
      this.hideBlock(x, y + 1, z);
      this.hideBlock(x, y, z - 1);
      this.hideBlock(x, y, z + 1);
    }

    if (notify) {
      this.onBlockChanged?.(x, y, z, blockId);
    }
    for (const fn of this.#blockChangeListeners) {
      fn(x, y, z, blockId, notify);
    }
  }

  /**
   * Removes the block at (x, y, z) and sets it to empty
   * @param {number} x 
   * @param {number} y 
   * @param {number} z 
   * @param {boolean} notify
   */
  removeBlock(x, y, z, notify = true) {
    if (y <= BEDROCK_Y) return;
    if (notify && !this.canEditTerrain(x, y, z)) return;
    this.strikes.delete([x,y,z].join(','));
    this.doorBases.delete(`${x},${y},${z}`);
    const coords = this.worldToChunkCoords(x, y, z);

    this.#terrainRevision++;

    const chunkWorldX = coords.chunk.x * this.chunkSize.width;
    const chunkWorldZ = coords.chunk.z * this.chunkSize.width;
    this.dataStore.set(chunkWorldX, chunkWorldZ, coords.block.x, coords.block.y, coords.block.z, blocks.empty.id);

    const chunk = this.getChunk(coords.chunk.x, coords.chunk.z);
    if (chunk && chunk.loaded) {
      chunk.removeBlock(
        coords.block.x,
        coords.block.y,
        coords.block.z
      );

      // Reveal adjacent neighbors if they are hidden
      this.revealBlock(x - 1, y, z);
      this.revealBlock(x + 1, y, z);
      this.revealBlock(x, y - 1, z);
      this.revealBlock(x, y + 1, z);
      this.revealBlock(x, y, z - 1);
      this.revealBlock(x, y, z + 1);
    }

    if (notify) {
      this.onBlockChanged?.(x, y, z, blocks.empty.id);
    }
    for (const fn of this.#blockChangeListeners) {
      fn(x, y, z, blocks.empty.id, notify);
    }
  }

  /**
   * Reveals the block at (x,y,z) by adding a new mesh instance
   * @param {number} x 
   * @param {number} y 
   * @param {number} z 
   */
  revealBlock(x, y, z) {
    const coords = this.worldToChunkCoords(x, y, z);
    const chunk = this.getChunk(coords.chunk.x, coords.chunk.z);

    if (chunk && chunk.loaded) {
      chunk.addBlockInstance(
        coords.block.x,
        coords.block.y,
        coords.block.z
      )
    }
  }

  /**
   * Hides the block at (x,y,z) by removing the mesh instance
   * @param {number} x 
   * @param {number} y 
   * @param {number} z 
   */
  hideBlock(x, y, z) {
    const coords = this.worldToChunkCoords(x, y, z);
    const chunk = this.getChunk(coords.chunk.x, coords.chunk.z);

    if (chunk && chunk.loaded && chunk.isBlockObscured(coords.block.x, coords.block.y, coords.block.z)) {
      chunk.deleteBlockInstance(
        coords.block.x,
        coords.block.y,
        coords.block.z
      )
    }
  }
}
