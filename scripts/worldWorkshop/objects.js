import { PLAYER_COMBAT_HEIGHT } from '../bowFlight.js';
import { terrainBlocks } from '../voxelTerrain.js';
import { MIN_BUILD_Y } from '../worldBounds.js';
import { encounterBlocked } from './encounterTerrain.js';
import { validEvent } from './events.js';
import { isPower } from './powers.js';

const MAX_OBJECTS = 20;
const timed = new Set(['speed', 'jump', 'vision']);
const refused = message => ({ ok: false, message });
const left = (end, now) => Math.ceil((end - now) / 1000);

// The player position is at head height. Requiring overlap with the cell's
// vertical extent keeps an area on its own floor, even with a large radius.
function inRange(object, player) {
  const feet = player.y - (player.height ?? PLAYER_COMBAT_HEIGHT);
  return player.y >= object.y - 0.5 && feet <= object.y + 0.5 &&
    Math.hypot(object.x - player.x, object.z - player.z) <= object.radius + 1e-8;
}

// Skip elapsed cycles without queuing old hits. Activation need not have the
// same delay as subsequent rests, and an always-on block has no period.
function advance(object, time) {
  const elapsed = time - object.starts;
  const cycle = elapsed < 0 ? -1 : object.period ? Math.floor(elapsed / object.period) : 0;
  const offset = object.period ? elapsed % object.period : 0;
  const stage = cycle < 0 ? 'waiting' : object.period && offset >= object.duration ? 'rest' : 'active';
  const remaining = cycle < 0 ? left(object.starts, time) :
    left(stage === 'active' ? object.duration : object.period, offset);
  if (cycle !== object.cycle || stage !== object.stage) object.near.clear();
  object.cycle = cycle;
  if (stage === object.stage && remaining === object.remaining) return false;
  object.stage = stage;
  object.remaining = remaining;
  return true;
}

// Each object owns its timed grants. Removing it can reveal a weaker bonus
// from another source without resetting that source's original expiration.
function activeEffects(objects, player, time) {
  const active = new Map();
  for (const object of objects.values()) {
    const start = object.grants.get(player.id);
    if (start === undefined) continue;
    let live = false;
    for (const { kind: effect, percent = 0, duration } of object.buffs) {
      const remaining = left(start + 1000 * duration, time);
      if (player.isDead || remaining <= 0) continue;
      live = true;
      const other = active.get(effect);
      if (!other || percent > other.percent || (percent === other.percent && remaining > other.remaining)) {
        active.set(effect, { effect, percent, remaining });
      }
    }
    if (!live) object.grants.delete(player.id);
  }
  return [...active.values()];
}

// Only accepts checked workshop definitions and committed build events.
export function createObjects({ world, getZones, getPlayers, publish, playing, damage, heal, aura, enterPower, limits, now }) {
  const objects = new Map();
  const lastAura = new Map();
  const heals = limits.objectHeals ??= new Map();

  function sync() {
    publish({ type: 'workshop_objects', objects: Array.from(objects.values(),
      ({ x, y, z, name, color, shape, stage, remaining, radius }) =>
        ({ x, y, z, name, color, shape, stage, remaining, radius })) });
  }

  function syncAuras(time) {
    for (const p of getPlayers()) {
      const effects = activeEffects(objects, p, time);
      const signature = effects.length ? JSON.stringify(effects) : undefined;
      if (signature === lastAura.get(p.id)) continue;
      if (signature) lastAura.set(p.id, signature);
      else lastAura.delete(p.id);
      aura(p, effects);
    }
    if (!objects.size) lastAura.clear();
  }

  function space({ x, y, z, material }) {
    return y > MIN_BUILD_Y && y < world.chunkSize.height &&
      world.getTerrainBlockId(x, y - 1, z) === material &&
      world.getTerrainBlockId(x, y, z) === terrainBlocks.empty.id;
  }

  // A base removed and replaced in the same frame is a different block.
  // Solo emits per-cell changes. Room edits are immutable, so compare their
  // identity as well as the current block IDs when polling the room.
  world.addBlockChangeListener?.((x, y, z) => {
    if (!objects.size) return;
    if (objects.delete([x, y, z].join()) || objects.delete([x, y + 1, z].join())) {
      sync();
      syncAuras(now());
    }
  });

  function refresh(time, zones) {
    let changed = false;
    const before = objects.size;
    for (const [key, object] of objects) {
      const { x, y, z } = object;
      if (!space(object) || encounterBlocked(zones, object) ||
          object.base !== world.editAt?.(x, y - 1, z) || object.above !== world.editAt?.(x, y, z)) {
        objects.delete(key);
        changed = true;
      } else if (advance(object, time)) changed = true;
    }
    if (changed) sync();
    if (before !== objects.size) syncAuras(time);
  }

  function place(effect, event, runId, time) {
    if (!validEvent(event) || event.kind !== 'build') return refused('请手动放置指定建材');
    const zones = getZones();
    // A single saved batch can remove an old base and add a new one.
    refresh(time, zones);
    const { x, z } = event, y = event.y + 1;
    const key = [x, y, z].join();
    const material = terrainBlocks[event.target].id;
    if (objects.has(key)) return refused('这里已有工坊方块');
    if (objects.size >= MAX_OBJECTS) return refused('最多同时放置 20 个工坊方块');
    if (encounterBlocked(zones, event)) return refused('保护区内不能放置工坊方块');
    if (!space({ x, y, z, material })) return refused('请保留底座，并留空上方一格');
    const { name, color, shape, radius, delay, duration, rest, effects } = effect;
    const object = {
      x, y, z, name, color, shape, radius, material, runId,
      starts: time + delay * 1000, duration: duration * 1000, period: (duration + rest) * 1000,
      damage: effects.find(e => e.kind === 'damage')?.amount,
      heal: effects.find(e => e.kind === 'heal')?.amount,
      buffs: effects.filter(e => timed.has(e.kind)).map(e => ({ ...e })),
      powers: effects.filter(isPower).map(e => ({ ...e })),
      near: new Set(), grants: new Map(),
      base: world.editAt?.(x, y - 1, z), above: world.editAt?.(x, y, z)
    };
    advance(object, time);
    objects.set(key, object);
    sync();
    return { ok: true, message: name + (delay ? ' 将在 ' + delay + ' 秒后激活' : ' 已激活') };
  }

  // Avoid farming health by oscillating across a boundary. The allowance is
  // per recipient, shared by all objects and survives replacing the work.
  function restore(player, amount, time) {
    for (const [id, entries] of heals) if (time - entries.at(-1).at >= 60_000) heals.delete(id);
    const key = player.saveSession?.profileKey ?? player.id;
    const history = (heals.get(key) ?? []).filter(hit => time - hit.at < 60_000);
    if (history.length && time - history.at(-1).at < 2000) return;
    const available = 60 - history.reduce((sum, hit) => sum + hit.amount, 0);
    if (available <= 0) return;
    const actual = heal(player, Math.min(available, amount));
    if (actual > 0) heals.set(key, [...history, { at: time, amount: actual }]);
  }

  function tick(time) {
    if (!objects.size) return;
    const zones = getZones();
    // Publish before effects. A fatal hit can synchronously end a solo run.
    refresh(time, zones);
    const players = getPlayers();
    for (const object of objects.values()) {
      if (object.stage !== 'active') continue;
      const previous = object.near;
      object.near = new Set();
      for (const player of players) {
        if (player.isDead || !inRange(object, player) || encounterBlocked(zones, object, player)) continue;
        // Pausing in place must not manufacture another entry on resume.
        const stayed = previous.has(player.id);
        if (!stayed && !playing(player)) continue;
        object.near.add(player.id);
        if (stayed) continue;
        if (object.buffs.length) object.grants.set(player.id, time);
        if (object.heal) restore(player, object.heal, time);
        if (object.damage) damage(player, object.damage, object.name);
        for (const effect of object.powers) enterPower(effect, player, object.runId, time);
      }
    }
    syncAuras(time);
  }

  function stop(runId) {
    const before = objects.size;
    for (const [key, object] of objects) if (object.runId === runId) objects.delete(key);
    if (before !== objects.size) {
      sync();
      syncAuras(now());
    }
  }

  return { place, tick, stop };
}
