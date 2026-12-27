import { MONSTER_BLOCK_ID } from './monsterBlockItems.js';

// Chunk origins and local cell coordinates form the key in existing saves.
export function storedBlockKey(chunkX, chunkZ, blockX, blockY, blockZ) {
  return `${chunkX},${chunkZ},${blockX},${blockY},${blockZ}`;
}

export class DataStore {
  #data = {};
  // Only keys are indexed. Keep a single source of block IDs and the exact
  // original JSON format, including zero-valued edits for mined cells.
  #chunkKeys = new Map();
  #monsterBlocks = new Map();

  get data() {
    return this.#data;
  }

  set data(value) {
    this.#data = value;
    this.#chunkKeys.clear();
    this.#monsterBlocks.clear();
    for (const key of Object.keys(value)) {
      const [chunkX, chunkZ, x, y, z] = key.split(',').map(Number);
      // Ignore malformed keys that a direct lookup would never have matched.
      if (![chunkX, chunkZ, x, y, z].every(Number.isSafeInteger) ||
          key !== storedBlockKey(chunkX, chunkZ, x, y, z)) continue;
      this.#indexKey(chunkX, chunkZ, key);
      if (value[key] === MONSTER_BLOCK_ID) this.#addMonsterBlock(chunkX, chunkZ, x, y, z, key);
    }
  }

  #indexKey(chunkX, chunkZ, key) {
    const origin = `${chunkX},${chunkZ}`;
    let keys = this.#chunkKeys.get(origin);
    if (!keys) {
      keys = new Set();
      this.#chunkKeys.set(origin, keys);
    }
    keys.add(key);
  }

  *editsInChunk(chunkX, chunkZ) {
    const keys = this.#chunkKeys.get(`${chunkX},${chunkZ}`);
    if (!keys) return;
    for (const key of keys) {
      const id = this.#data[key];
      if (id === undefined) continue;
      const [, , x, y, z] = key.split(',');
      yield { x: Number(x), y: Number(y), z: Number(z), id };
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
    const key = storedBlockKey(chunkX, chunkZ, blockX, blockY, blockZ);
    return this.data[key] !== undefined;
  }

  get(chunkX, chunkZ, blockX, blockY, blockZ) {
    const key = storedBlockKey(chunkX, chunkZ, blockX, blockY, blockZ);
    const blockId = this.data[key];
    return blockId;
  }

  set(chunkX, chunkZ, blockX, blockY, blockZ, blockId) {
    const key = storedBlockKey(chunkX, chunkZ, blockX, blockY, blockZ);
    if (this.#data[key] === undefined && Number.isSafeInteger(blockX) &&
        Number.isSafeInteger(blockY) && Number.isSafeInteger(blockZ)) {
      this.#indexKey(chunkX, chunkZ, key);
    }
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
}
