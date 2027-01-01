import { createEncounters } from './encounters.js';
import { encounterZones } from './encounterTerrain.js';

export function createSoloEncounters({ mobManager, weather, player, dayNight, now, random }) {
  const { world } = mobManager;
  const actor = () => ({ id: 'local', x: player.position.x, y: player.position.y, z: player.position.z,
    height: player.height, isDead: player.isDead });
  const encounters = createEncounters({
    world, now, random,
    getWeather: () => weather,
    getDay: () => dayNight.dayCount,
    getPlayers: () => [actor()],
    getZones: () => encounterZones({ arena: { site: world.arenaSite } }),
    getOccupants: () => mobManager.mobs
      .filter(mob => mob.state !== 'dead' && mob.workshopSource !== 'workshop').map(mob => mob.position),
    publish: msg => mobManager.syncWorkshop(msg)
  });
  return {
    ...encounters,
    apply: (effect, { runId }) => encounters.apply(effect, { runId, player: actor() }),
    tick() {
      if (encounters.state().mobs) {
        encounters.filterMobs(mobManager.mobs.filter(mob => mob.workshopSource === 'workshop')
          .map(mob => ({ id: mob.mobId, typeKey: mob.config.id, x: mob.position.x, y: mob.position.y,
            z: mob.position.z, hp: mob.hp, state: mob.state })));
      }
      encounters.tick();
    }
  };
}
