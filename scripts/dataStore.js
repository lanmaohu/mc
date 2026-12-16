import { MONSTER_BLOCK_ID } from './monsterBlockItems.js';

export class DataStore {
  #data = {};
  #monsterBlocks = new Map();

  get data() {
    return this.#data;
  }

  set data(value) {
    this.#data = value;
    this.#monsterBlocks.clear();
    for (const key of Object.keys(value)) {
      if (value[key] !== MONSTER_BLOCK_ID) continue;
      const [chunkX, chunkZ, x, y, z] = key.split(',').map(Number);
      if ([chunkX, chunkZ, x, y, z].every(Number.isSafeInteger)) {
        this.#addMonsterBlock(chunkX, chunkZ, x, y, z, key);
      }
    }
  }

  getMonsterBlocks(chunkX, chunkZ) {
    return this.#monsterBlocks.get(`${chunkX},${chunkZ}`)?.values() ?? [];
  }

  #addMonsterBlock(chunkX, chunkZ, x, y, z, key) {
    const chunk = `${chunkX},${chunkZ}`;
    if (!this.#monsterBlocks.has(chunk)) this.#monsterBlocks.set(chunk, new Map());
    this.#monsterBlocks.get(chunk).set(key, { x: chunkX + x, y, z: chunkZ + z });
  }

  clear() {
    this.data = {};
  }

  contains(chunkX, chunkZ, blockX, blockY, blockZ) {
    const key = this.#getKey(chunkX, chunkZ, blockX, blockY, blockZ);
    return this.data[key] !== undefined;
  }

  get(chunkX, chunkZ, blockX, blockY, blockZ) {
    const key = this.#getKey(chunkX, chunkZ, blockX, blockY, blockZ);
    const blockId = this.data[key];
    return blockId;
  }

  set(chunkX, chunkZ, blockX, blockY, blockZ, blockId) {
    const key = this.#getKey(chunkX, chunkZ, blockX, blockY, blockZ);
    if (blockId === MONSTER_BLOCK_ID) {
      this.#addMonsterBlock(chunkX, chunkZ, blockX, blockY, blockZ, key);
    } else if (this.data[key] === MONSTER_BLOCK_ID) {
      const chunk = `${chunkX},${chunkZ}`;
      const sources = this.#monsterBlocks.get(chunk);
      sources?.delete(key);
      if (sources?.size === 0) this.#monsterBlocks.delete(chunk);
    }
    this.data[key] = blockId;
  }

  #getKey(chunkX, chunkZ, blockX, blockY, blockZ) {
    return `${chunkX},${chunkZ},${blockX},${blockY},${blockZ}`;
  }
}