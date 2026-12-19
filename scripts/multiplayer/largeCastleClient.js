import { Vector3 } from 'three';
import {
  buildLargeCastleLayout, buildLargeCastleThroneRoom, findLargeCastleSite, getLargeCastleKingPost,
  isLargeCastleExitOpen, isLargeCastleSite, LARGE_CASTLE_KING_ID, LARGE_CASTLE_KING_TYPE, LARGE_CASTLE_SPAWNER_ID
} from '../largeCastleLayout.js';
import {
  advanceLargeCastleSpawnClock, createLargeCastleSpawnClock, createLargeCastleSpawnState,
  findLargeCastleSpawn, largeCastleMobId, readLargeCastleKingHealth, recordLargeCastleSpawn
} from '../largeCastleSpawn.js';

import { isWithinMonsterBlockRange } from '../monsterBlockSpawn.js';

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
  #roomKingHealth = 0;
  #untilKingReport = 0;
  #observedKingHealth = Infinity;

  get activeSite() {
    return this.#roomSite ?? this.world.offlineLargeCastle?.site ?? null;
  }

  constructor(world, player, mobs) {
    this.world = world;
    this.player = player;
    this.mobs = mobs;
  }

  restoreOffline(saved) {
    this.world.offlineLargeCastle = isLargeCastleSite(saved?.site) ? {
      site: saved.site,
      progress: createLargeCastleSpawnState(saved.progress),
      throneRoom: saved.throneRoom === true,
      kingHealth: readLargeCastleKingHealth(saved.kingHealth)
    } : null;
    this.#layout = this.world.offlineLargeCastle ? buildLargeCastleLayout(saved.site) : null;
    this.resetAuthority();
    this.#untilSearch = 0;
  }

  setRoomSite(site, exhausted = false, kingHealth) {
    this.#exhausted = exhausted;
    this.#roomSite = isLargeCastleSite(site) ? site : null;
    this.setRoomKingHealth(kingHealth);
    this.#layout = this.#roomSite ? buildLargeCastleLayout(this.#roomSite) : null;
    this.resetAuthority();
    this.#untilSearch = 0;
  }

  setRoomKingHealth(hp) {
    this.#roomKingHealth = readLargeCastleKingHealth(hp);
  }

  markExhausted() {
    this.#exhausted = true;
  }

  resetAuthority() {
    this.#clock = createLargeCastleSpawnClock();
    this.#untilProbe = 0;
    this.#untilKingReport = 0;
    this.#observedKingHealth = Infinity;
    this.#lastResult = null;
  }

  #hasNearbyVisitor(spawner, visitors) {
    return visitors.some(player => player.isActive !== false && !player.isDead &&
      isWithinMonsterBlockRange(spawner, player.targetPosition ?? player.position));
  }

  #syncKing(site, savedHealth) {
    const king = this.mobs.mobs.find(mob => mob.mobId === LARGE_CASTLE_KING_ID);
    if (savedHealth <= 0) {
      if (king && king.state !== 'dead') this.mobs.removeMob(king);
      return 0;
    }
    if (king) {
      king.throneSite = site;
      if (king.hp > savedHealth) king.restoreHealth?.(savedHealth);
      return king.state === 'dead' ? 0 : readLargeCastleKingHealth(king.hp ?? savedHealth);
    }
    const { x, y, z } = getLargeCastleKingPost(site);
    const kingPosition = new Vector3(x, y, z);
    const newKing = this.mobs.spawnMobAtPosition(LARGE_CASTLE_KING_TYPE, kingPosition,
      { id: LARGE_CASTLE_KING_ID, health: savedHealth });
    if (newKing) newKing.throneSite = site;
    return savedHealth;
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
    world.offlineLargeCastle = { site, progress: createLargeCastleSpawnState(), throneRoom: true, kingHealth: readLargeCastleKingHealth() };
    if (!save(layout.blocks)) {
      world.offlineLargeCastle = null;
      return;
    }
    world.applyStructureEdits(layout.blocks);
    this.#layout = layout;
    announce(site);
  }

  updateOffline(dt, save, announce) {
    let castle = this.world.offlineLargeCastle;
    const active = this.player.isActive && !this.player.isDead;
    if (!castle) {
      this.#untilSearch -= dt;
      if (active && this.#untilSearch <= 0) {
        this.#untilSearch = RETRY_SEARCH_SECONDS;
        this.#searchOffline(save, announce);
      }
      return;
    }
    if (!castle.throneRoom) {
      const edits = buildLargeCastleThroneRoom(castle.site)
        .filter(block => this.#readBlock(block.x, block.y, block.z) === 0);
      this.world.offlineLargeCastle = { ...castle, throneRoom: true };
      if (!save(edits)) {
        this.world.offlineLargeCastle = castle;
        return;
      }
      this.world.applyStructureEdits(edits);
      castle = this.world.offlineLargeCastle;
    }
    const kingHealth = this.#syncKing(castle.site, Math.min(castle.kingHealth, this.#observedKingHealth));
    this.#observedKingHealth = kingHealth;
    if (kingHealth < castle.kingHealth) {
      this.world.offlineLargeCastle = { ...castle, kingHealth };
      if (!save()) this.world.offlineLargeCastle = castle;
      else castle = this.world.offlineLargeCastle;
    }
    const nearby = spawner => this.#hasNearbyVisitor(spawner, [this.player]) && this.#usable(spawner);
    if (!advanceLargeCastleSpawnClock(this.#clock, dt,
      active && this.#layout.spawners.some(nearby), castle.progress)) return;

    const attempt = findLargeCastleSpawn(castle.progress, this.#layout.spawners, spawner =>
      nearby(spawner) ? spawner.positions.find(position => this.#available(position)) : null);
    if (!attempt) return;

    const { x, y, z } = attempt.position;
    const mob = this.mobs.spawnMobAtPosition(MOB_TYPE, new Vector3(x, y, z), { id: largeCastleMobId(attempt.sequence) });
    if (!mob) return;
    this.world.offlineLargeCastle = { ...castle, progress: recordLargeCastleSpawn(castle.progress, attempt) };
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
    const kingHealth = this.#syncKing(this.#roomSite, Math.min(this.#roomKingHealth, this.#observedKingHealth));
    this.#observedKingHealth = kingHealth;
    this.#untilKingReport -= dt;
    if (kingHealth < this.#roomKingHealth && this.#untilKingReport <= 0) {
      this.#untilKingReport = 0.5;
      send({ type: 'large_castle_king_health', hp: kingHealth });
    }
    if (this.#exhausted) return;
    const visitors = [this.player, ...this.mobs.remotePlayers];
    const nearby = spawner => this.#hasNearbyVisitor(spawner, visitors) && this.#usable(spawner);
    if (!this.#layout.spawners.some(nearby)) return;

    this.#untilProbe -= dt;
    if (this.#untilProbe > 0) return;
    this.#untilProbe = PROBE_SECONDS;
    const positions = this.#layout.spawners.map(spawner => nearby(spawner)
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
      if (!spawned && this.#hasNearbyVisitor(spawner, [this.player, ...this.mobs.remotePlayers]) &&
          this.#usable(spawner) && this.#available(position)) {
        const { x, y, z } = position;
        spawned = Boolean(this.mobs.spawnMobAtPosition(MOB_TYPE, new Vector3(x, y, z), { id: mobId }));
      }
      this.#lastResult = { token, spawned };
    }
    send({ type: 'large_castle_spawn_result', ...this.#lastResult });
  }
}
