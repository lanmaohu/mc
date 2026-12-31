import { MIN_BUILD_Y } from './worldBounds.js';
import { storedBlockKey } from './dataStore.js';
import { isDoorBlock } from './doorRules.js';
import { FIST_BLOCK_ID } from './inventoryModel.js';
import { isFistOwner } from './fistRules.js';
import { blockEditKey } from './multiplayer/blockEdits.js';
import { arenaCanEdit, readArenaSite } from './arenaRules.js';

const LEGACY_CASTLE_KEY = 'minecraft_offline_castle';

export function getOfflineWorldScope() {
  const host = globalThis.window?.location?.host;
  return typeof host === 'string' && host ? host : 'local';
}

const storageKey = () => `mc_offline_world_${getOfflineWorldScope()}`;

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

export function readOfflineArena(raw) {
  const site = readArenaSite(raw?.site);
  if (!site || !Number.isSafeInteger(raw.round) || raw.round < 1) return null;
  const temporary = new Map();
  for (const cell of Array.isArray(raw.temporary) ? raw.temporary : []) {
    if (cell && arenaCanEdit(site, cell.x, cell.y, cell.z)) {
      const { x, y, z } = cell;
      temporary.set(blockEditKey(cell), { x, y, z });
    }
  }
  return { site, round: raw.round, version: raw.version, temporary };
}

export function trackArenaEdit(arena, { x, y, z, id, blockId }) {
  if (!arena || !arenaCanEdit(arena.site, x, y, z)) return;
  const key = blockEditKey({ x, y, z });
  if (id ?? blockId) arena.temporary.set(key, { x, y, z });
  else arena.temporary.delete(key);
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

export function restoreOfflineFists(world, snapshot) {
  world.offlineFists = new Map();
  for (const record of Array.isArray(snapshot?.fists) ? snapshot.fists : []) {
    if (!record || !isFistOwner(record.ownerKey)) continue;
    const { x, y, z, ownerKey } = record;
    if (![x, y, z].every(Number.isSafeInteger) || y < MIN_BUILD_Y || y >= world.chunkSize.height ||
        world.getTerrainBlockId(x, y, z) !== FIST_BLOCK_ID) continue;
    const block = { x, y, z, ownerKey };
    const key = blockEditKey(block);
    world.offlineFists.set(key, { ...block, epoch: key });
  }
}

export function restoreOfflineDoors(world, snapshot) {
  world.doorBases ??= new Map();
  world.doorBases.clear();
  for (const record of Array.isArray(snapshot?.doors) ? snapshot.doors : []) {
    if (!record || ![record.x, record.y, record.z, record.doorBase].every(Number.isSafeInteger) ||
        record.y < MIN_BUILD_Y || record.y >= world.chunkSize.height || record.doorBase < MIN_BUILD_Y ||
        (record.doorBase !== record.y && record.doorBase !== record.y - 1) ||
        !isDoorBlock(world.getTerrainBlockId(record.x, record.y, record.z))) continue;
    world.doorBases.set(blockEditKey(record), record);
  }
}

export function saveOfflineWorld(world, castle, edits = [], previous, profile) {
  // The fallback fields all belong to one snapshot. Parse it at most once,
  // and only if a subsystem hasn't loaded its own data yet.
  const prior = () => {
    if (previous === undefined) previous = readOfflineWorld();
    return previous;
  };
  // Stage writes without building a second spatial index or changing the
  // live world. The caller applies them only after a successful save.
  const data = edits.length ? { ...world.dataStore.data } : world.dataStore.data;
  const changed = new Set();
  const doorBases = new Map(world.doorBases ?? []);
  for (const edit of edits) {
    const { chunk, block } = world.worldToChunkCoords(edit.x, edit.y, edit.z);
    const width = world.chunkSize.width;
    data[storedBlockKey(chunk.x * width, chunk.z * width, block.x, block.y, block.z)] = edit.id ?? edit.blockId;
    const key = blockEditKey(edit);
    changed.add(key);
    if (Number.isSafeInteger(edit.doorBase)) doorBases.set(key, edit);
    else doorBases.delete(key);
  }
  const fists = [...(world.offlineFists?.values() ?? [])]
    .filter(cell => !changed.has(blockEditKey(cell)) && world.getTerrainBlockId(cell.x, cell.y, cell.z) === FIST_BLOCK_ID)
    .map(({ x, y, z, ownerKey }) => ({ x, y, z, ownerKey }));
  const doors = [...doorBases.values()].map(({ x, y, z, doorBase, doorAxis }) => ({ x, y, z, doorBase, doorAxis }));
  const largeCastle = world.offlineLargeCastle === undefined ? prior()?.largeCastle : world.offlineLargeCastle;
  const offlineArena = world.offlineArena;
  const editedArena = offlineArena && edits.length > 0
    ? { ...offlineArena, temporary: new Map(offlineArena.temporary) }
    : offlineArena;
  if (editedArena) {
    for (const edit of edits) trackArenaEdit(editedArena, edit);
  }
  const arena = editedArena === undefined ? prior()?.arena
    : editedArena && { ...editedArena, temporary: [...editedArena.temporary.values()] };
  // One atomic localStorage write commits both inventory and terrain. Keep all
  // solo characters across castle/arena saves, including inactive characters.
  const existing = world.offlineProfiles ?? previous?.profiles;
  const profiles = profile ? { ...existing, [profile.key]: profile.payload } : existing;
  const saved = writeSnapshot({
    profiles,
    params: world.params, data, castle, largeCastle,
    fists, doors, tnt: world.offlineTnt, pollution: world.offlinePollution,
    beds: world.offlineBeds ?? prior()?.beds,
    monsterBlocks: world.offlineMonsterBlocks ?? prior()?.monsterBlocks,
    signs: [...(world.signs?.entries.values() ?? [])].filter(sign =>
      !changed.has(blockEditKey(sign)) && world.getTerrainBlockId(sign.x, sign.y, sign.z) === sign.blockId),
    strikes: [...(world.strikes??[])].filter(key => !changed.has(key)),
    quests: world.offlineQuests ?? prior()?.quests,
    notice: world.offlineNotice ?? prior()?.notice,
    arena
  });
  if (saved && profiles) world.offlineProfiles = profiles;
  if (saved && offlineArena !== undefined) world.offlineArena = editedArena;
  return saved;
}

export function clearOfflineWorld(profiles = {}) {
  if (Object.keys(profiles).length) {
    localStorage.setItem(storageKey(), JSON.stringify({ data: {}, profiles }));
  } else localStorage.removeItem(storageKey());
  localStorage.removeItem(LEGACY_CASTLE_KEY);
}
