import fs from 'node:fs';
import path from 'node:path';
import { AccountError, check, digest } from './privateAccountRules.js';
import { isOriginalRoom, privateRoomPath } from './privateWorlds.js';
import { preserveLayout } from '../wonders/terrain.js';
import { BEDROCK_ID, MIN_BUILD_Y } from '../worldBounds.js';
import { isDoorBlock } from '../doorRules.js';

const width = 32;
const origin = x => Math.floor(x / width) * width;
const unavailable = '世界存档暂时读不到，请联系房主恢复后再来。';
const closed = '这张地图没有公开，参观已结束。';
const fields = new Set(['worldId', 'viewer', 'x', 'z', 'known']);

// Only reconstructible terrain edits belong on this wire. In particular, don't
// serialize block objects (sign text, owner IDs, receipts) or room snapshots.
function project(blocks, layout, cx, cz) {
  const chunks = new Map();
  for (let x = cx - width; x <= cx + width; x += width) {
    for (let z = cz - width; z <= cz + width; z += width) {
      chunks.set(x + ',' + z, { x, z, blocks: [] });
    }
  }
  const edited = new Set();
  for (const block of blocks.values()) {
    const [x, y, z, id, detail] = Array.isArray(block) ? block :
      [block?.x, block?.y, block?.z, block?.blockId, block];
    check([x, y, z, id].every(Number.isSafeInteger) && y >= MIN_BUILD_Y && id !== BEDROCK_ID, unavailable, 503);
    if (y >= 32 || id < 0 || id > 52 || id === 22) continue;
    const key = origin(x) + ',' + origin(z);
    const chunk = chunks.get(key);
    if (!chunk) continue;
    const cell = [x, y, z, id];
    if (isDoorBlock(id) && (detail?.doorBase === y || detail?.doorBase === y - 1)) {
      cell.push(detail.doorBase);
      if (detail.doorAxis === 'x' || detail.doorAxis === 'z') cell.push(detail.doorAxis);
    }
    chunk.blocks.push(cell);
    edited.add(chunk);
  }
  const preserved = new Set(preserveLayout(layout, edited));
  for (const [key, chunk] of chunks) {
    // Even old preservation lists must be clipped to the current window.
    chunk.terrain = preserved.has(key) ? 0 : preserved.has('v1:' + key) ? 1 : 2;
    chunk.version = digest(JSON.stringify(chunk)).slice(0, 24);
  }
  return [...chunks.values()];
}

function savedView(saveDir, key, previous, cx, cz) {
  try {
    const privateFile = privateRoomPath(saveDir, key);
    const file = privateFile || path.join(saveDir, 'room_' + key + '.json');
    if (privateFile) check(fs.lstatSync(path.dirname(file)).isDirectory());
    const stat = fs.lstatSync(file);
    check(stat.isFile());
    const stamp = [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':');
    if (previous?.stamp === stamp) return previous;
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const profiles = data?.profiles && typeof data.profiles === 'object' && !Array.isArray(data.profiles);
    check(data && (data.version === undefined || data.version === 1) &&
      (data.blocks === undefined ? profiles : Array.isArray(data.blocks)) &&
      (!privateFile || (data.worldMode === 'survival' && profiles)));
    return { stamp, chunks: project(data.blocks ?? [], data, cx, cz) };
  } catch {
    throw new AccountError(unavailable, 503);
  }
}

function liveView(blocks, previous, cx, cz) {
  const revision = blocks.revision;
  if (Number.isSafeInteger(revision) && previous?.source?.deref() === blocks &&
      previous.revision === revision) return previous;
  return { source: new WeakRef(blocks), revision,
    chunks: project(blocks, { wildVersion: 2, wildPreserve: blocks.wildPreserve ?? [] }, cx, cz) };
}

// These short-lived counters have no connection to a player or a game lease.
// The viewer ID is only a rate-limit key. It never authorizes another request.
function audience(now) {
  const visits = new Map(), sources = new Map();
  return (world, viewer, source) => {
    const time = now();
    for (const [id, item] of sources) if (item.until <= time) sources.delete(id);
    const rate = sources.get(source) ?? { count: 0, until: time + 1000 };
    check(++rate.count <= 10 && (sources.has(source) || sources.size < 256), '参观过于频繁，请稍后再试。', 429);
    sources.set(source, rate);
    const key = JSON.stringify([source, viewer, world]);
    let count = 0;
    for (const [id, item] of visits) {
      if (item.until <= time) visits.delete(id);
      else if (item.world === world) count++;
    }
    check(visits.has(key) || (count < 24 && visits.size < 96), '参观人数已满，请稍后再来。', 429);
    visits.set(key, { world, until: time + 6000 });
  };
}

// The caller must resolve the catalog entry afresh on EVERY request. getRoom
// must be the live map lookup, never the game's room loader or constructor.
export function createWorldViewer({ saveDir, getRoom, now = Date.now }) {
  const visit = audience(now);
  const cache = new Map();
  let cachedCells = 0;
  function discard(key) {
    const entry = cache.get(key);
    if (entry) cachedCells -= entry.cells;
    cache.delete(key);
  }
  return function readScene(world, data, source) {
    check((world?.listed === true || world?.listed === 1) && world.worldId &&
      (isOriginalRoom(world.room) || privateRoomPath(saveDir, world.room)), closed, 404);
    check(data && typeof data === 'object' && !Array.isArray(data), '参观请求无效。');
    const { worldId, viewer = 'default', x = 32, z = 32, known = {} } = data;
    check(worldId === world.worldId && Object.keys(data).every(field => fields.has(field)) &&
      typeof viewer === 'string' && /^[\w-]{1,64}$/.test(viewer) &&
      [x, z].every(value => Number.isSafeInteger(value) && Math.abs(value) <= 32768) &&
      known && typeof known === 'object' && !Array.isArray(known) && Object.keys(known).length <= 9,
      '参观请求无效。');
    visit(worldId, viewer, source);
    const cx = origin(x), cz = origin(z);
    const key = world.room + ':' + cx + ',' + cz;
    const previous = cache.get(key);
    const live = getRoom(world.room);
    const entry = live ? liveView(live.blockChanges, previous, cx, cz) :
      savedView(saveDir, world.room, previous, cx, cz);
    if (entry !== previous) {
      discard(key);
      entry.cells = entry.chunks.reduce((sum, chunk) => sum + chunk.blocks.length, 0);
      cache.set(key, entry);
      cachedCells += entry.cells;
      while (cache.size > 48 || cachedCells > 250000) discard(cache.keys().next().value);
    }
    const chunks = entry.chunks.map(chunk => known[chunk.x + ',' + chunk.z] === chunk.version ?
      { x: chunk.x, z: chunk.z, version: chunk.version } : chunk);
    return { visibilityVersion: world.visibilityVersion, chunks };
  };
}
