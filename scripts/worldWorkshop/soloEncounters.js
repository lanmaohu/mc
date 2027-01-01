import { createEncounters } from './encounters.js';
import { encounterZones } from './encounterTerrain.js';

export function createSoloEncounters({ mobManager, weather, player, dayNight, mpClient, drawObjects, onAura, now, random }) {
  const { world } = mobManager;
  const actor = () => ({ id: 'local', x: player.position.x, y: player.position.y, z: player.position.z,
    height: player.height, isDead: player.isDead });
  const encounters = createEncounters({
    world, now, random,
    getWeather: () => weather,
    getDay: () => dayNight.dayCount,
    getPlayers: () => [actor()],
    getZones: () => encounterZones({ arena: { site: world.arenaSite }, castle: mpClient?.castleGuidanceState,
      largeCastle: world.offlineLargeCastle, homes: mpClient?.community?.data }),
    playing: () => player.isActive && !player.isDead && !player.interactionModalOpen && !player.bedRest &&
      !player.arenaRestricted && !player.snowRide && !mpClient?.arcade?.active && !mpClient?.arcade?.page &&
      !globalThis.document?.hidden,
    damage: (_, amount, name) => player.takeDamage(amount, null, 0, name, { kind: 'workshop' }),
    heal(_, amount) {
      const before = player.health;
      player.heal(amount);
      return player.health - before;
    },
    aura: (_, effects) => onAura?.(effects),
    getOccupants: () => mobManager.mobs
      .filter(mob => mob.state !== 'dead' && mob.workshopSource !== 'workshop').map(mob => mob.position),
    publish: msg => msg.type === 'workshop_objects' ? drawObjects?.(msg.objects) : mobManager.syncWorkshop(msg)
  });
  return {
    ...encounters,
    apply: (effect, { runId, event }) => encounters.apply(effect, { runId, event, player: actor() }),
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
