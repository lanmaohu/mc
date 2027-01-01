import { nightMobCap } from '../nightPacing.js';
import { createObjects } from './objects.js';
import { createPowers, isPower } from './powers.js';
import { encounterBlocked, findEncounterSpawns } from './encounterTerrain.js';

const MOB_LIFE_MS = 45_000;
const BATCH_INTERVAL_MS = 30_000;
const WEATHER_COOLDOWN_MS = 45_000;
const refused = message => ({ ok: false, message });
const left = (until, now) => Math.max(0, Math.ceil((until - now) / 1000));
export const isWorkshopMob = id => typeof id === 'string' && id.startsWith('ww_');

// A single instance belongs to the world, not an author, rule or simulation host.
// Stop releases live effects but deliberately keeps both cooldowns.
export function createEncounters({
  world, getZones, getPlayers, getDay, getOccupants, getWeather, publish,
  playing, damage, heal, aura, onPower, powerPlaying = playing,
  limits = {}, weatherChanged = () => {}, now = Date.now, random = Math.random
}) {
  const mobs = new Map();
  const powers = createPowers({ world, getZones, getPlayers, playing: powerPlaying, onPower, now });
  const objects = createObjects({ world, getZones, getPlayers, publish, playing, damage, heal, aura,
    enterPower: powers.enter, limits, now });
  const namespace = crypto.getRandomValues(new Uint32Array(2)).join('_');
  let revision = 0;
  let nextId = 1;
  limits.nextBatch ??= 0;
  limits.nextWeather ??= 0;
  let weather = null;
  let zones = [];

  function sync() {
    publish({ type: 'workshop_mobs', revision: ++revision, zones: mobs.size ? zones : [],
      mobs: Array.from(mobs.values(), ({ id, typeKey, x, y, z, hp }) => ({ id, typeKey, x, y, z, hp })) });
  }

  function endWeather(end) {
    const changed = getWeather()?.stopWorkshop(weather.runId);
    limits.nextWeather = end + WEATHER_COOLDOWN_MS;
    weather = null;
    if (changed) weatherChanged();
  }

  function maintain(time) {
    if (weather && (time >= weather.until || !getWeather()?.workshopActive)) {
      endWeather(Math.min(time, weather.until));
    }
    if (!mobs.size) return;
    const updated = getZones();
    let changed = JSON.stringify(updated) !== JSON.stringify(zones);
    zones = updated;
    for (const [id, mob] of mobs) {
      if (time >= mob.until || encounterBlocked(zones, mob)) {
        mobs.delete(id);
        changed = true;
      }
    }
    if (changed) sync();
  }

  function tick() {
    const time = now();
    maintain(time);
    powers.tick(time);
    // Only a world update may apply area effects. Saving damage can release
    // queued block events and re-enter apply() before that transaction ends.
    objects.tick(time);
  }

  function stop(runId) {
    powers.stop(runId);
    objects.stop(runId);
    if (weather && weather.runId === runId) endWeather(Math.min(now(), weather.until));
    const before = mobs.size;
    for (const [id, mob] of mobs) if (mob.runId === runId) mobs.delete(id);
    if (before !== mobs.size) sync();
  }

  function apply(effect, { runId, player, event }) {
    const time = now();
    maintain(time);
    if (runId == null) return refused('作品已停用');
    if (isPower(effect)) return powers.apply(effect, player, runId, time);
    if (effect.kind === 'block') return objects.place(effect, event, runId, time);
    if (effect.kind === 'weather') {
      if (weather) return refused('工坊天气正在生效，本次跳过');
      if (time < limits.nextWeather) return refused('天气冷却还剩 ' + left(limits.nextWeather, time) + ' 秒');
      if (!getWeather()?.startWorkshop(effect, runId)) return refused('当前天气不可切换');
      weather = { runId, phase: effect.phase, until: time + effect.duration * 1000 };
      weatherChanged();
      return { ok: true };
    }
    if (effect.kind !== 'spawn' || !['patrolZombie', 'boneArcher', 'ironWarden'].includes(effect.mob) ||
        ![1, 2, 3].includes(effect.amount)) return refused('无效的怪物或数量');
    if (time < limits.nextBatch) return refused('刷怪冷却还剩 ' + left(limits.nextBatch, time) + ' 秒');
    if (!player || player.isDead || ![player.x, player.y, player.z].every(Number.isFinite)) {
      return refused('请在主世界安全落地后重试');
    }
    const players = getPlayers();
    const occupants = getOccupants();
    const active = [...mobs.values()];
    const count = Math.min(effect.amount, 8 - mobs.size,
      4 - active.filter(mob => mob.owner === player.id).length,
      nightMobCap(getDay(), Math.max(0, players.length - 1)) - occupants.length - mobs.size);
    if (count <= 0) return refused('怪物数量已达上限');
    zones = getZones();
    const positions = findEncounterSpawns({
      world, player, players, occupied: occupants.concat(active), zones, mob: effect.mob, count, random
    });
    if (!positions.length) return refused('附近没有安全位置，请远离保护区或到开阔地带');
    limits.nextBatch = time + BATCH_INTERVAL_MS;
    for (const pos of positions) {
      const id = 'ww_' + namespace + '_' + nextId++;
      mobs.set(id, { id, runId, owner: player.id, typeKey: effect.mob, ...pos,
        workshopSource: 'workshop', until: time + MOB_LIFE_MS });
    }
    sync();
    const reason = positions.length < count ? '安全位置不足' : '怪物数量达到上限';
    return { ok: true, message: '已生成 ' + positions.length + ' 只' +
      (positions.length < effect.amount ? '，其余因' + reason + '跳过' : '') };
  }

  function canAttack(id, target) {
    const mob = mobs.get(id);
    return !!mob && now() < mob.until && !!target && !encounterBlocked(getZones(), mob, target);
  }

  function kill({ mobId, typeKey }) {
    const mob = mobs.get(mobId);
    if (!mob || (typeKey != null && typeKey !== mob.typeKey)) return null;
    mobs.delete(mobId);
    sync();
    return now() < mob.until ? mob : null;
  }

  // A simulation host supplies motion and combat state only. A stale snapshot
  // cannot create a new entity, change its type, or extend its lifetime.
  function filterMobs(list) {
    const snapshot = [];
    const seen = new Set();
    let removed = false;
    for (const entry of list) {
      if (!isWorkshopMob(entry?.id)) {
        snapshot.push(entry);
        continue;
      }
      const mob = mobs.get(entry.id);
      if (!mob || seen.has(entry.id) || mob.typeKey !== entry.typeKey) continue;
      if (entry.state === 'dead' || entry.hp <= 0 || now() >= mob.until ||
          !Number.isFinite(entry.y) || encounterBlocked(zones, mob, entry)) {
        mobs.delete(entry.id);
        removed = true;
        continue;
      }
      seen.add(entry.id);
      Object.assign(mob, { x: entry.x, y: entry.y, z: entry.z, hp: entry.hp });
      snapshot.push({ ...entry, workshopSource: 'workshop' });
    }
    if (removed) sync();
    return snapshot;
  }

  function state() {
    return { mobs: mobs.size, weather: weather ? { phase: weather.phase, remaining: left(weather.until, now()) } : null };
  }

  return { apply, stop, tick, state, filterMobs, canAttack, kill, beginPowers: powers.begin, clearPowers: powers.clear };
}
