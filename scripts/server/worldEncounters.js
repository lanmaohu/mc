import { MOB_TYPES } from '../mobs/mobRegistry.js';
import { blockEditKey } from '../multiplayer/blockEdits.js';
import { createEncounters, isWorkshopMob } from '../worldWorkshop/encounters.js';
import { encounterZones } from '../worldWorkshop/encounterTerrain.js';
import { naturalBlockId } from './combatTerrain.js';

export function createRoomEncounters(room, { sendJson, publishPlayer, onRewind, now, random, weatherChanged, limits = {} }) {
  const players = () => [...room.players.values()].filter(p => p.joined);
  const editAt = (x, y, z) => room.blockChanges.get(blockEditKey({ x, y, z }));
  let ordinary = new Map();
  const encounters = createEncounters({
    world: {
      chunkSize: { height: 32 },
      editAt,
      getTerrainBlockId(x, y, z) {
        return editAt(x, y, z)?.blockId ?? naturalBlockId(x, y, z, room.blockChanges.wildPreserve);
      }
    },
    getPlayers: players,
    playing: p => room.worldRules.playing(p),
    powerPlaying: p => room.worldMode === 'freeplay' && p.worldPowers === true &&
      p.joined && room.players.get(p.id) === p && room.worldRules.playing(p),
    onPower(p, { health, ...msg }) {
      const changedForm = msg.form !== undefined && msg.form !== p.workshopForm;
      if (msg.position) {
        if (msg.kind === 'rewind' && !room.combatRuntime.rewindPlayer(p, health)) return false;
        Object.assign(p, msg.position);
        p.workshopMotionId = (p.workshopMotionId ?? 0) + 1;
        msg.motionId = p.workshopMotionId;
        if (msg.kind === 'rewind') onRewind?.(p);
      }
      if (changedForm) p.workshopForm = msg.form;
      sendJson(p.socket, msg);
      if (changedForm || msg.position) publishPlayer?.(p);
    },
    damage: (p, amount, name) => room.combatRuntime.workshopDamage(p, amount, name),
    heal(p, amount) {
      const before = p.hp;
      room.combatRuntime.healPlayer(p, amount);
      return p.hp - before;
    },
    aura: (p, effects) => sendJson(p.socket, { type: 'workshop_aura', effects }),
    getDay: () => room.dayNight.dayCount,
    getZones: () => encounterZones(room),
    getWeather: () => room.weather?.schedule,
    getOccupants: () => [...ordinary.values()],
    publish: msg => { for (const p of players()) sendJson(p.socket, msg); },
    now, random, weatherChanged, limits
  });
  return {
    ...encounters,
    filterMobs(list, supportsSources = true) {
      const filtered = encounters.filterMobs(list);
      const next = new Map();
      for (const entry of filtered) {
        if (entry?.id == null || isWorkshopMob(entry.id) || entry.state === 'dead' ||
            ![entry.x, entry.y, entry.z].every(Number.isFinite)) continue;
        const { id, typeKey, x, y, z } = entry;
        if (!Object.hasOwn(MOB_TYPES,typeKey) || (ordinary.has(id) && ordinary.get(id).typeKey !== typeKey)) continue;
        const source = !supportsSources ? 'other' : ordinary.get(id)?.workshopSource ??
          (String(id).startsWith('mob_') && entry.workshopSource === 'natural' ? 'natural' : 'other');
        next.set(id, { id, typeKey, x, y, z, workshopSource: source });
      }
      ordinary = next;
      return filtered;
    },
    kill(msg) {
      if (isWorkshopMob(msg.mobId)) return encounters.kill(msg);
      const mob = ordinary.get(msg.mobId);
      if (mob && mob.typeKey !== msg.typeKey) return null;
      ordinary.delete(msg.mobId);
      // Unknown origin (e.g. a legacy host or first-frame kill) cannot mint materials.
      return mob ?? { id: msg.mobId, typeKey: msg.typeKey, workshopSource: 'other', untracked:true };
    }
  };
}
