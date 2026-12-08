import { DataStore } from './dataStore.js';

const LEGACY_CASTLE_KEY = 'minecraft_offline_castle';

const storageKey = () => `mc_offline_world_${window.location.host || 'local'}`;

function readJson(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

export function readOfflineWorld() {
  const saved = readJson(storageKey());
  return saved?.data && typeof saved.data === 'object' && !Array.isArray(saved.data) ? saved : null;
}

export function readLegacyOfflineCastle() {
  return readJson(LEGACY_CASTLE_KEY);
}

const feiyuStorageKey = (ownerKey) => `mc_offline_feiyu_${window.location.host || 'local'}:${ownerKey}`;

export function readOfflineFeiyu(ownerKey) {
  return readJson(feiyuStorageKey(ownerKey));
}

export function saveOfflineFeiyu(ownerKey, state) {
  try {
    localStorage.setItem(feiyuStorageKey(ownerKey), JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function preserveLegacyOfflineWorld() {
  if (readOfflineWorld()) return;
  const data = readJson(`mc_world_data_${window.location.host || 'local'}`) ?? readJson('minecraft_data');
  if (!data) return;
  writeSnapshot({ params: readJson('minecraft_params'), data, castle: readLegacyOfflineCastle() });
}

function writeSnapshot(snapshot) {
  try {
    localStorage.setItem(storageKey(), JSON.stringify(snapshot));
    return true;
  } catch {
    return false;
  }
}

export function hasWorldEdit(world, edit) {
  const { chunk, block } = world.worldToChunkCoords(edit.x, edit.y, edit.z);
  const width = world.chunkSize.width;
  return world.dataStore.contains(chunk.x * width, chunk.z * width, block.x, block.y, block.z);
}

export function saveOfflineWorld(world, castle, edits = []) {
  let data = world.dataStore.data;
  if (edits.length > 0) {
    const store = new DataStore();
    store.data = { ...data };
    const width = world.chunkSize.width;
    for (const edit of edits) {
      const { chunk, block } = world.worldToChunkCoords(edit.x, edit.y, edit.z);
      store.set(chunk.x * width, chunk.z * width, block.x, block.y, block.z, edit.id);
    }
    data = store.data;
  }
  return writeSnapshot({ params: world.params, data, castle });
}

export function clearOfflineWorld() {
  localStorage.removeItem(storageKey());
  localStorage.removeItem(LEGACY_CASTLE_KEY);
}
