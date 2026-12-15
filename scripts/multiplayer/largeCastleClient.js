import { Vector3 } from 'three';
import {
  buildLargeCastleLayout, findLargeCastleSite, isInsideLargeCastle, isLargeCastleExitOpen,
  isLargeCastleSite, LARGE_CASTLE_SPAWNER_ID
} from '../largeCastleLayout.js';
import {
  advanceLargeCastleSpawnClock, createLargeCastleSpawnClock, createLargeCastleSpawnState,
  findLargeCastleSpawn, largeCastleMobId, recordLargeCastleSpawn
} from '../largeCastleSpawn.js';

const MOB_TYPE = 'patrolZombie';
const RETRY_SEARCH_SECONDS = 10;
const PROBE_SECONDS = 0.25;
const samePosition = (a, b) => a != null && b != null && a.x === b.x && a.y === b.y && a.z === b.z;

export class LargeCastleClient {
  #clock = createLargeCastleSpawnClock();
  #layout = null;
  #roomSite = null;
  #exhausted = false;
  #untilSearch = 0;
  #untilProbe = 0;
  #lastResult = null;

  constructor(world, player, mobs) {
    this.world = world;
    this.player = player;
    this.mobs = mobs;
  }

  restoreOffline(saved) {
    this.world.offlineLargeCastle = isLargeCastleSite(saved?.site) ? {
      site: saved.site,
      progress: createLargeCastleSpawnState(saved.progress)
    } : null;
    this.#layout = this.world.offlineLargeCastle ? buildLargeCastleLayout(saved.site) : null;
    this.resetAuthority();
    this.#untilSearch = 0;
  }

  setRoomSite(site, exhausted = false) {
    this.#exhausted = exhausted;
    this.#roomSite = isLargeCastleSite(site) ? site : null;
    this.#layout = this.#roomSite ? buildLargeCastleLayout(this.#roomSite) : null;
    this.resetAuthority();
    this.#untilSearch = 0;
  }

  markExhausted() {
    this.#exhausted = true;
  }

  resetAuthority() {
    this.#clock = createLargeCastleSpawnClock();
    this.#untilProbe = 0;
    this.#lastResult = null;
  }

  #readBlock = (x, y, z) => this.world.getTerrainBlockId(x, y, z);

  #usable(spawner) {
    return this.#readBlock(spawner.x, spawner.y, spawner.z) === LARGE_CASTLE_SPAWNER_ID &&
      isLargeCastleExitOpen(spawner, this.#readBlock);
  }

  #available({ x, y, z }) {
    if (!this.mobs.canSpawnMobAt(MOB_TYPE, x, y, z)) return false;
    const occupied = ({ position, isDead, state }) => !isDead && state !== 'dead' &&
      Math.abs(position.y - y) < 1.8 && Math.hypot(position.x - x, position.z - z) < 1;
    return !occupied(this.player) && !this.mobs.remotePlayers.some(occupied) && !this.mobs.mobs.some(occupied);
  }

  #searchOffline(save, announce) {
    const world = this.world;
    const edited = Object.keys(world.dataStore.data).map(key => {
      const [chunkX, chunkZ, x, y, z] = key.split(',').map(Number);
      return { x: chunkX + x, y, z: chunkZ + z };
    });
    const site = findLargeCastleSite({
      seed: world.params.seed,
      getTerrainBlockId: this.#readBlock,
      waterY: world.params.terrain.waterOffset,
      protectedSites: [{ ...this.player.position, radius: 1 }],
      hasEditsInBounds: bounds => edited.some(({ x, y, z }) =>
        x >= bounds.minX && x <= bounds.maxX && y >= bounds.minY && y <= bounds.maxY &&
        z >= bounds.minZ && z <= bounds.maxZ)
    });
    if (!site) return;
    const layout = buildLargeCastleLayout(site);
    world.offlineLargeCastle = { site, progress: createLargeCastleSpawnState() };
    if (!save(layout.blocks)) {
      world.offlineLargeCastle = null;
      return;
    }
    world.applyStructureEdits(layout.blocks);
    this.#layout = layout;
    announce(site);
  }

  updateOffline(dt, save, announce) {
    const castle = this.world.offlineLargeCastle;
    const active = this.player.isActive && !this.player.isDead;
    if (!castle) {
      this.#untilSearch -= dt;
      if (active && this.#untilSearch <= 0) {
        this.#untilSearch = RETRY_SEARCH_SECONDS;
        this.#searchOffline(save, announce);
      }
      return;
    }
    if (!advanceLargeCastleSpawnClock(this.#clock, dt,
      active && isInsideLargeCastle(castle.site, this.player.position), castle.progress)) return;

    const attempt = findLargeCastleSpawn(castle.progress, this.#layout.spawners, spawner =>
      this.#usable(spawner) ? spawner.positions.find(position => this.#available(position)) : null);
    if (!attempt) return;

    const { x, y, z } = attempt.position;
    const mob = this.mobs.spawnMobAtPosition(MOB_TYPE, new Vector3(x, y, z), { id: largeCastleMobId(attempt.sequence) });
    if (!mob) return;
    this.world.offlineLargeCastle = { site: castle.site, progress: recordLargeCastleSpawn(castle.progress, attempt) };
    if (!save()) {
      this.world.offlineLargeCastle = castle;
      this.mobs.removeMob(mob);
    }
  }

  updateRoomHost(dt, send) {
    if (!this.#layout) {
      this.#untilSearch -= dt;
      if (this.player.isActive && this.#untilSearch <= 0) {
        this.#untilSearch = RETRY_SEARCH_SECONDS;
        send({ type: 'large_castle_generate' });
      }
      return;
    }
    if (this.#exhausted) return;
    const visitors = [this.player, ...this.mobs.remotePlayers];
    if (!visitors.some(player => player.isActive !== false && !player.isDead &&
      isInsideLargeCastle(this.#roomSite, player.position))) return;

    this.#untilProbe -= dt;
    if (this.#untilProbe > 0) return;
    this.#untilProbe = PROBE_SECONDS;
    const positions = this.#layout.spawners.map(spawner => this.#usable(spawner)
      ? spawner.positions.find(position => this.#available(position)) ?? null
      : null);
    send({ type: 'large_castle_probe', positions });
  }

  fulfillRoomSpawn({ token, slot, sequence, position, mobId }, send) {
    const spawner = this.#layout?.spawners[slot];
    if (!spawner || typeof token !== 'string' || !mobId || mobId !== largeCastleMobId(sequence) ||
        !spawner.positions.some(point => samePosition(point, position))) return;

    if (this.#lastResult?.token !== token) {
      let spawned = this.mobs.mobs.some(mob => mob.mobId === mobId);
      if (!spawned && this.#usable(spawner) && this.#available(position)) {
        const { x, y, z } = position;
        spawned = Boolean(this.mobs.spawnMobAtPosition(MOB_TYPE, new Vector3(x, y, z), { id: mobId }));
      }
      this.#lastResult = { token, spawned };
    }
    send({ type: 'large_castle_spawn_result', ...this.#lastResult });
  }
}
