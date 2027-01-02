import { encounterBlocked } from '../worldWorkshop/encounterTerrain.js';
import { isWorkshopMob } from '../worldWorkshop/encounters.js';
import { inPark } from '../snow/layout.js';
import { combatTarget } from '../bowFlight.js';
import * as THREE from 'three';
import { LARGE_CASTLE_KING_TYPE } from '../largeCastleLayout.js';
import { nightMobCap, nightThemeMob, pickNaturalNightMob } from '../nightPacing.js';
import { FIST_DAMAGE } from '../fistRules.js';
import { CASTLE_GUARD_ID_PREFIX } from '../castleState.js';
import { isWithinCastleVolume } from '../castleBuilder.js';
import { ANIMAL_RULES } from '../animalDefinitions.js';
import { blocks, isSolidBlockId } from '../blocks';
import { canSpawnOnFloor, getSpawnBodyBounds, getSpawnFloorY, isSpawnFloorBlock } from '../spawnTerrain.js';
import { directAttackDamage } from '../potions.js';
import { BOW_TIERS, readBowTier, getWeaponStats } from '../weaponTiers.js';
import { createIndoorSpawnSearch, canSpawnInNightTerrain, INDOOR_SPAWN_MAX_DISTANCE, INDOOR_SPAWN_MAX_HEIGHT_DIFF,
  INDOOR_SPAWN_MIN_DISTANCE } from './indoorSpawn.js';
import { MOB_TYPES } from './mobRegistry';
import { VoxelAnimal } from './voxelAnimal';
import { ARROW_GRAVITY, MOB_BASE_HEIGHT, MOB_BASE_RADIUS, VoxelMob, createMobArrow, isSolidBlockAt } from './voxelMob';

const CENTER_SCREEN = new THREE.Vector2(0, 0);
const PARTICLE_GEO = new THREE.BoxGeometry(0.16, 0.16, 0.16);
const ANIMAL_GROUND_IDS = new Set([blocks.grass.id, blocks.jungleGrass.id, blocks.sand.id, blocks.snow.id]);
const GROUND_NEIGHBORS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const WORLD_SPAWN_X = 32;
const WORLD_SPAWN_Z = 32;
const FRONTAL_SHIELD_DOT = 0.5; // cos(60°)
const SHIELD_ANGLE_TOLERANCE = 1e-12;
const INDOOR_SPAWN_INTERVAL = 12;
const INDOOR_TERRAIN_READS_PER_FRAME = 192;

function meleeDamageAgainstShield(mob, damage, attackerPosition) {
  const reduction = mob.config.frontalMeleeReduction;
  if (!reduction || !attackerPosition) return damage;

  const dx = attackerPosition.x - mob.position.x;
  const dz = attackerPosition.z - mob.position.z;
  const distance = Math.hypot(dx, dz);
  if (!Number.isFinite(distance) || distance === 0) return damage;

  const yaw = mob.rotation.y;
  const alignment = (dx * Math.sin(yaw) + dz * Math.cos(yaw)) / distance;
  return alignment >= FRONTAL_SHIELD_DOT - SHIELD_ANGLE_TOLERANCE
    ? Math.round(damage * (1 - reduction)) : damage;
}

function mobIsInsideRoom(mob, containsCell) {
  const { position: { x, y, z }, radius, height } = mob;
  const { minX, maxX, minY, maxY, minZ, maxZ } = getSpawnBodyBounds(x, y, z, radius, height);
  for (let bx = minX; bx <= maxX; bx++) {
    for (let by = minY; by <= maxY; by++) {
      for (let bz = minZ; bz <= maxZ; bz++) {
        if (containsCell(bx, by, bz)) return true;
      }
    }
  }
  return false;
}

function traceArrowTerrain(world, from, movement) {
  const start = [from.x + 0.5, from.y + 0.5, from.z + 0.5];
  const delta = [movement.x, movement.y, movement.z];
  const cell = start.map(Math.floor);
  const step = delta.map(Math.sign);
  const interval = delta.map((value) => Math.abs(1 / value));
  const next = delta.map((value, axis) => value === 0 ? Infinity :
    (cell[axis] + (step[axis] > 0 ? 1 : 0) - start[axis]) / value);

  let time = 0;
  while (time <= 1) {
    if (isSolidBlockAt(world, ...cell)) return time;
    time = Math.min(...next);
    if (time > 1) break;
    for (let axis = 0; axis < 3; axis++) {
      if (next[axis] !== time) continue;
      cell[axis] += step[axis];
      next[axis] += interval[axis];
    }
  }
  return Infinity;
}

function traceArrowTarget(target, from, movement) {
  const { position, height, radius = 0.5 } = target;
  const offsetX = from.x - position.x;
  const offsetZ = from.z - position.z;
  const horizontalSpeed = movement.x ** 2 + movement.z ** 2;
  const outsideRadius = offsetX ** 2 + offsetZ ** 2 - (radius + 0.18) ** 2;
  let entry = 0;
  let exit = 1;

  if (horizontalSpeed === 0) {
    if (outsideRadius > 0) return Infinity;
  } else {
    const along = offsetX * movement.x + offsetZ * movement.z;
    const discriminant = along ** 2 - horizontalSpeed * outsideRadius;
    if (discriminant < 0) return Infinity;
    const span = Math.sqrt(discriminant);
    entry = Math.max(entry, (-along - span) / horizontalSpeed);
    exit = Math.min(exit, (-along + span) / horizontalSpeed);
  }

  const feet = position.y - height;
  const top = position.y + 0.1;
  if (movement.y === 0) {
    if (from.y < feet || from.y > top) return Infinity;
  } else {
    const first = (feet - from.y) / movement.y;
    const second = (top - from.y) / movement.y;
    entry = Math.max(entry, Math.min(first, second));
    exit = Math.min(exit, Math.max(first, second));
  }
  return entry <= exit ? entry : Infinity;
}

/**
 * 怪物管理器：负责刷怪、攻击射线命中判定、弓箭投射物、粒子特效与联机房主同步
 */
export class MobManager {
  mobs = [];
  animals = new Map();
  projectiles = [];
  particles = [];

  kills = 0;
  score = 0;
  spawnTimer = 1.5;

  // 联机状态：房主负责刷怪与 AI 计算；非房主接收同步状态
  #isHost = true;
  #workshopIds = new Set();
  #workshopZones = [];
  #workshopRevision = 0;
  animalsAuthoritative = true;
  remotePlayers = [];

  onMobKilled = null;
  onAnimalKilled = null;
  onClientHitMob = null;
  onHostMobKilled = null;
  onCastleGuardHealthChanged = null;
  onHostAssistHit = null;
  onHostSpawnProjectile = null;
  onHostRemoveProjectile = null;
  onHostHitRemotePlayer = null;
  onClientRequestSpawnMob = null;
  getCompanionTargets = null;
  getLocalAttackerIdentity = null;
  onMonsterHit = null;

  damageNumbers = [];
  #mobIdNamespace = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
  #nextMobId = 1;
  #nextProjectileId = 1;
  #nextVolleyId = 1;
  #raycaster = new THREE.Raycaster();
  #pendingAnimalDeaths = new Set();
  #indoorSpawnTimer = INDOOR_SPAWN_INTERVAL;
  #indoorAttempt = null;

  get isHost() {
    return this.#isHost;
  }

  set isHost(value) {
    if (value && !this.#isHost) {
      for (const mob of this.mobs) {
        if (mob.config.frontalMeleeReduction || isWorkshopMob(mob.mobId)) mob.takeSimulationAuthority();
      }
    }
    this.#isHost = value;
  }

  /**
   * @param {THREE.Scene} scene
   * @param {import('../world').World} world
   * @param {import('../sound').SoundFX} sound
   */
  constructor(scene, world, sound) {
    this.scene = scene;
    this.world = world;
    this.sound = sound;

    // 重要：怪物组直接放在 scene 下，绝对不能放进 world，防止干扰地形 InstancedMesh 射线检测
    this.mobGroup = new THREE.Group();
    this.projectileGroup = new THREE.Group();
    this.particleGroup = new THREE.Group();

    this.scene.add(this.mobGroup);
    this.scene.add(this.projectileGroup);
    this.scene.add(this.particleGroup);
  }

  /**
   * 在给定水平坐标 (x, z) 扫描安全的实心地表高度（避开云朵、树叶与水面）
   * @param {number} x
   * @param {number} z
   * @returns {number | null}
   */
  findSafeGroundY(x, z) {
    const bx = Math.floor(x + 0.5);
    const bz = Math.floor(z + 0.5);
    if (this.world.getBlock(bx, 0, bz) === null) return null;

    const minSurfaceY = this.world.params.terrain.waterOffset + 1;
    for (let y = 28; y >= minSurfaceY; y--) {
      const block = this.world.getBlock(bx, y, bz);
      if (!block) continue;
      const id = block.id;
      if (isSpawnFloorBlock(id)) {
        const above1 = this.world.getBlock(bx, y + 1, bz);
        const above2 = this.world.getBlock(bx, y + 2, bz);
        if (above1 && !isSolidBlockId(above1.id) && above2 && !isSolidBlockId(above2.id)) {
          return y + 0.5;
        }
      }
    }
    return null;
  }

  #findAnimalGroundY(x, z) {
    const minY = Math.floor(this.world.params.terrain.waterOffset) + 1;
    for (let y = this.world.chunkSize.height - 1; y >= minY; y--) {
      const id = this.world.getTerrainBlockId(x, y, z);
      if (id === blocks.empty.id || id === blocks.cloud.id) continue;
      if (!ANIMAL_GROUND_IDS.has(id) || y >= this.world.chunkSize.height - 2) return null;

      const { chunk, block: local } = this.world.worldToChunkCoords(x, y, z);
      const width = this.world.chunkSize.width;
      if (this.world.dataStore.contains(chunk.x * width, chunk.z * width, local.x, local.y, local.z)) return null;
      return y + 0.5;
    }
    return null;
  }

  findAnimalSpawnCandidates(remaining, player) {
    const players = this.#getActiveTargets(player).map((target) => target.position);
    const occupied = Array.from(this.animals.values())
      .filter((animal) => animal.state !== 'dead')
      .map((animal) => animal.position);
    const positions = [];

    for (const [typeKey, rule] of Object.entries(ANIMAL_RULES)) {
      const count = Math.min(rule.count, Math.max(0, Math.floor(remaining?.[typeKey] ?? 0)));
      let herd = null;
      for (let attempt = 0, found = 0; found < count && attempt < 48; attempt++) {
        const nearHerd = herd && attempt % 4 !== 0;
        const angle = Math.random() * Math.PI * 2;
        const distance = nearHerd ? 2 + Math.random() * 4 : 12 + Math.random() * 24;
        const x = Math.round((nearHerd ? herd.x : WORLD_SPAWN_X) + Math.cos(angle) * distance);
        const z = Math.round((nearHerd ? herd.z : WORLD_SPAWN_Z) + Math.sin(angle) * distance);
        if (players.some((pos) => Math.hypot(pos.x - x, pos.z - z) < 5)) continue;
        if (occupied.some((pos) => Math.hypot(pos.x - x, pos.z - z) < 1.6)) continue;

        const y = this.#findAnimalGroundY(x, z);
        if (y === null) continue;
        const walkable = GROUND_NEIGHBORS.filter(([dx, dz]) => {
          const neighborY = this.#findAnimalGroundY(x + dx, z + dz);
          return neighborY !== null && Math.abs(neighborY - y) <= 1;
        });
        if (walkable.length < 2) continue;

        const position = { typeKey, x, y, z };
        herd = position;
        occupied.push(position);
        positions.push(position);
        found += 1;
      }
    }
    return positions;
  }

  serializeAnimals() {
    return Array.from(this.animals.values())
      .filter((animal) => animal.state !== 'dead')
      .map((animal) => ({
        id: animal.mobId,
        typeKey: animal.config.id,
        x: Number(animal.position.x.toFixed(2)),
        y: Number(animal.position.y.toFixed(2)),
        z: Number(animal.position.z.toFixed(2)),
        yaw: Number(animal.rotation.y.toFixed(2)),
        hp: animal.hp,
        state: animal.state
      }));
  }

  applyAnimalSnapshot(animals, { replace = false } = {}) {
    if (!Array.isArray(animals)) return;
    if (replace) {
      for (const animal of this.animals.values()) this.#removeAnimal(animal);
      this.#pendingAnimalDeaths.clear();
    }

    const simulatesAnimals = this.isHost && this.animalsAuthoritative;
    const ids = new Set();
    for (const data of animals) {
      if (!data?.id || !Object.hasOwn(ANIMAL_RULES, data.typeKey) || data.hp <= 0 || data.state === 'dead') continue;
      ids.add(data.id);
      const existing = this.animals.get(data.id);
      if (existing) {
        if (!simulatesAnimals && existing.state !== 'dead') existing.setSnapshot(data);
        continue;
      }

      const animal = new VoxelAnimal(data.id, data.typeKey);
      animal.setSnapshot(data, true);
      this.animals.set(animal.mobId, animal);
      this.mobGroup.add(animal);
    }

    for (const [id, animal] of this.animals) {
      if (!ids.has(id)) {
        this.#pendingAnimalDeaths.delete(id);
        animal.startDeath();
      }
    }
  }

  #removeAnimal(animal) {
    this.mobGroup.remove(animal);
    animal.dispose();
    this.animals.delete(animal.mobId);
  }

  #getActiveTargets(localPlayer) {
    const targets = [];
    if (localPlayer && !localPlayer.isDead) {
      targets.push({
        id: 'local',
        isInvisible: localPlayer.potions?.active('invisibilityPotion') === true,
        isRemote: false,
        isDead: false,
        position: localPlayer.position,
        height: localPlayer.height,
        radius: localPlayer.radius
      });
    }
    for (const rp of this.remotePlayers) {
      if (rp && !rp.isDead) {
        targets.push({
          id: rp.playerId,
          isInvisible: rp.isInvisible,
          isRemote: true,
          isDead: false,
          position: rp.targetPosition,
          height: rp.height,
          radius: rp.radius
        });
      }
    }
    return targets.concat(this.getCompanionTargets?.() ?? []);
  }

  #findNearbyMobSpawn(typeKey, centerPos, floorY, minDist, maxDist, { natural = false } = {}) {
    for (let attempt = 0; attempt < 12; attempt++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = minDist + Math.random() * (maxDist - minDist);
      const tx = centerPos.x + Math.cos(angle) * dist;
      const tz = centerPos.z + Math.sin(angle) * dist;
      if (natural && inPark(tx, tz)) continue;
      if (this.canSpawnMobAt(typeKey, tx, floorY, tz)) {
        const position = new THREE.Vector3(tx, floorY, tz);
        if (natural && !canSpawnInNightTerrain(this.world, position)) continue;
        return position;
      }
    }
    return null;
  }

  spawnRandomMobNearPlayer(player, dayCount = 1, minDist = 14, maxDist = 25, type = null) {
    if (!this.isHost) return null;
    const cfg = MOB_TYPES[type ?? pickNaturalNightMob(dayCount)];
    const floorY = getSpawnFloorY(player.position.y - player.height);
    const position = this.#findNearbyMobSpawn(cfg.id, player.position, floorY, minDist, maxDist, { natural: true });
    return position ? this.#createMob(cfg, position, null, undefined, 'natural') : null;
  }

  spawnNightVanguard(player, dayCount) {
    if (!this.isHost) return;
    this.spawnTimer = 3.5;
    const target = this.#getActiveTargets(player).find((actor) => !actor.isCompanion);
    if (!target) return;
    const slots = Math.min(3, nightMobCap(dayCount, this.remotePlayers.length) - this.mobs.length);
    for (let index = 0; index < slots; index++) {
      const theme = index === 0 ? nightThemeMob(dayCount) : null;
      const themedMob = theme && this.spawnRandomMobNearPlayer(target, dayCount, 14, 22, theme);
      if (!themedMob) this.spawnRandomMobNearPlayer(target, dayCount, 14, 22);
    }
  }

  resetIndoorSpawning() {
    this.#indoorSpawnTimer = INDOOR_SPAWN_INTERVAL;
    this.#indoorAttempt = null;
  }

  #indoorPositionAvailable(position, radius, height, target, players, castleSite) {
    if (!target || inPark(position.x, position.z) || isWithinCastleVolume(castleSite, position) ||
        Math.abs(target.position.y - target.height - position.y) > INDOOR_SPAWN_MAX_HEIGHT_DIFF ||
        Math.hypot(target.position.x - position.x, target.position.z - position.z) > INDOOR_SPAWN_MAX_DISTANCE ||
        players.some(({ position: player }) =>
          Math.hypot(player.x - position.x, player.z - position.z) < INDOOR_SPAWN_MIN_DISTANCE)) {
      return false;
    }

    const overlaps = (actor) => actor.state !== 'dead' &&
      position.y < actor.position.y + actor.height && position.y + height > actor.position.y &&
      Math.hypot(position.x - actor.position.x, position.z - actor.position.z) < radius + actor.radius;
    return !this.mobs.some(overlaps) && !Array.from(this.animals.values()).some(overlaps);
  }

  #indoorRoomOccupied(containsCell) {
    return this.mobs.some((mob) => mob.state !== 'dead' && mobIsInsideRoom(mob, containsCell));
  }

  updateIndoorSpawning(dt, player, dayCount, castleSite) {
    const players = this.#getActiveTargets(player).filter((target) => !target.isCompanion);
    if (!this.isHost || players.length === 0) {
      this.resetIndoorSpawning();
      return null;
    }

    const revision = this.world.terrainRevision;
    const cap = nightMobCap(dayCount, this.remotePlayers.length);
    if (!this.#indoorAttempt) {
      this.#indoorSpawnTimer -= dt;
      if (this.#indoorSpawnTimer > 0) return null;
      this.#indoorSpawnTimer = INDOOR_SPAWN_INTERVAL;
      if (this.mobs.length >= cap) return null;

      const target = players[Math.floor(Math.random() * players.length)];
      const center = { x: target.position.x, y: target.position.y - target.height, z: target.position.z };
      const typeKey = pickNaturalNightMob(dayCount);
      const scale = MOB_TYPES[typeKey].visual?.scale ?? 1;
      const radius = MOB_BASE_RADIUS * scale;
      const height = MOB_BASE_HEIGHT * scale;
      const search = createIndoorSpawnSearch({
        world: this.world, center, radius, height,
        isCandidate: (position) =>
          this.#indoorPositionAvailable(position, radius, height, target, players, castleSite),
        hasLivingMob: (containsCell) => this.#indoorRoomOccupied(containsCell)
      });
      this.#indoorAttempt = { revision, targetId: target.id, search, typeKey, radius, height };
    }

    const { search, typeKey, targetId, radius, height, revision: started } = this.#indoorAttempt;
    const target = players.find(({ id }) => id === targetId);
    // All reads in a multi-frame enclosure proof must refer to the same terrain revision.
    if (started !== revision || !target || this.mobs.length >= cap) {
      this.#indoorAttempt = null;
      return null;
    }

    const result = search.advance(INDOOR_TERRAIN_READS_PER_FRAME);
    if (result.status === 'pending') return null;
    this.#indoorAttempt = null;
    if (result.status !== 'found' || started !== this.world.terrainRevision ||
        !this.#indoorPositionAvailable(result.position, radius, height, target, players, castleSite) ||
        this.#indoorRoomOccupied(result.containsCell)) return null;

    const { x, y, z } = result.position;
    return this.spawnMobAtPosition(typeKey, new THREE.Vector3(x, y, z), { source: 'natural' });
  }

  canSpawnMobAt(typeKey, x, y, z) {
    if (!Object.hasOwn(MOB_TYPES, typeKey)) return false;
    const scale = MOB_TYPES[typeKey].visual?.scale ?? 1;
    return canSpawnOnFloor(this.world, x, y, z, MOB_BASE_RADIUS * scale, MOB_BASE_HEIGHT * scale);
  }

  /**
   * 在精确坐标定点刷怪（城堡守卫/王怪用：塔内楼层不能用贴地扫描，会落到屋顶）
   * @param {string} typeKey
   * @param {THREE.Vector3} pos 脚底坐标（楼层方块 y + 0.5）
   */
  spawnMobAtPosition(typeKey, pos, { id = null, health, source } = {}) {
    if (!this.isHost || isWorkshopMob(id) || (id !== null && this.mobs.some((mob) => mob.mobId === id)) ||
        !this.canSpawnMobAt(typeKey, pos.x, pos.y, pos.z)) return null;
    return this.#createMob(MOB_TYPES[typeKey], pos.clone(), id, health, source);
  }

  restoreSleepingMob(typeKey, reference, id, health) {
    const type = MOB_TYPES[typeKey];
    if (!this.isHost || !type || isWorkshopMob(id) || this.mobs.some(mob => String(mob.mobId) === id)) return null;
    return this.#createMob(type, reference.clone(), id, Math.min(type.maxHealth, health));
  }

  restoreCastleGuard(mob, health) {
    if (health > 0) {
      mob.restoreHealth(health);
    } else {
      mob.takeDamage(mob.hp, null, 0);
    }
  }

  spawnMobAtCoords(typeKey, x, y, z) {
    if (typeKey === 'castleKing' || typeKey === LARGE_CASTLE_KING_TYPE) return null;
    return this.spawnMobAtPosition(typeKey, new THREE.Vector3(x, y, z));
  }

  /**
   * 在玩家面朝前方刷出指定类型怪物（用于按 B 快捷试玩和调试面板测试）
   * @param {string} typeKey
   * @param {import('../player').Player} player
   * @param {number} distance
   */
  spawnSpecificMob(typeKey, player, distance = 7) {
    if (typeKey === 'castleKing' || typeKey === LARGE_CASTLE_KING_TYPE || !Object.hasOwn(MOB_TYPES, typeKey)) return null;
    const forward = new THREE.Vector3();
    player.camera.getWorldDirection(forward);
    forward.y = 0;
    if (forward.lengthSq() < 0.001) forward.set(0, 0, -1);
    forward.normalize();

    const targetX = player.position.x + forward.x * distance;
    const targetZ = player.position.z + forward.z * distance;
    const floorY = getSpawnFloorY(player.position.y - player.height);
    const position = this.canSpawnMobAt(typeKey, targetX, floorY, targetZ)
      ? new THREE.Vector3(targetX, floorY, targetZ)
      : this.#findNearbyMobSpawn(typeKey, player.position, floorY, 6, 6);
    if (!position) return null;

    if (this.isHost) return this.#createMob(MOB_TYPES[typeKey], position);
    if (this.onClientRequestSpawnMob) {
      this.onClientRequestSpawnMob(typeKey, position.x, position.y, position.z);
      return { config: MOB_TYPES[typeKey] };
    }
    return null;
  }

  #createMob(config, spawnPos, forcedId = null, health, source = 'other') {
    const mobId = forcedId ?? `mob_${this.#mobIdNamespace}_${this.#nextMobId++}`;
    const mob = new VoxelMob(config, spawnPos, mobId, health);
    mob.workshopSource = isWorkshopMob(mobId) ? 'workshop' : source;
    if (typeof mobId === 'string' && mobId.startsWith(CASTLE_GUARD_ID_PREFIX)) {
      mob.onHealthChanged = () => this.onCastleGuardHealthChanged?.(mob, mob.hp);
    }
    this.mobs.push(mob);
    this.mobGroup.add(mob);
    this.spawnParticles(
      new THREE.Vector3(spawnPos.x, spawnPos.y + 1, spawnPos.z),
      config.visual.eyeColor ?? 0xa855f7,
      8
    );
    return mob;
  }

  #handleMobKilled(mob, player, attackerName, attackerId, attackerProfileKey, fist) {
    if (mob instanceof VoxelAnimal) {
      if (this.onAnimalKilled) this.#pendingAnimalDeaths.add(mob.mobId);
      this.onAnimalKilled?.(mob);
      this.spawnParticles(mob.position.clone().add(new THREE.Vector3(0, mob.height * 0.5, 0)), mob.visual.body, 10);
      return;
    }
    if (isWorkshopMob(mob.mobId)) {
      this.sound?.playMobDeath();
      this.onHostMobKilled?.(mob, attackerName, attackerId, attackerProfileKey, fist);
      return;
    }
    this.kills += 1;
    this.score += mob.config.scoreValue ?? 25;
    if (mob.config.healOnKill && !fist) {
      player?.heal?.(mob.config.healOnKill);
    }
    this.sound?.playMobDeath();
    this.spawnParticles(
      new THREE.Vector3(mob.position.x, mob.position.y + 1, mob.position.z),
      mob.config.visual.eyeColor ?? 0xffffff,
      14
    );
    this.onMobKilled?.(mob, attackerName, fist);
    this.onHostMobKilled?.(mob, attackerName, attackerId, attackerProfileKey, fist);
  }

  #canHitMob(mob) {
    return mob && mob.state !== 'dead' && (!(mob instanceof VoxelAnimal) || !this.isHost || this.animalsAuthoritative);
  }

  spawnDamageNumber(position, text, color = '#ffffff') {
    if (typeof document === 'undefined') return;
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 48;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (ctx.font !== undefined) ctx.font = 'bold 28px "PingFang SC", "Microsoft YaHei", sans-serif';
    if (ctx.textAlign !== undefined) ctx.textAlign = 'center';
    if (ctx.textBaseline !== undefined) ctx.textBaseline = 'middle';
    if (typeof ctx.strokeText === 'function') {
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.lineWidth = 5;
      ctx.strokeText(String(text), canvas.width / 2, canvas.height / 2);
    }
    ctx.fillStyle = color;
    ctx.fillText(String(text), canvas.width / 2, canvas.height / 2);

    const texture = new THREE.CanvasTexture(canvas);
    texture.minFilter = THREE.LinearFilter;
    const mat = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(
      position.x + (Math.random() - 0.5) * 0.45,
      position.y + 0.35,
      position.z + (Math.random() - 0.5) * 0.45
    );
    sprite.scale.set(1.5, 0.45, 1);
    this.particleGroup.add(sprite);
    this.damageNumbers.push({ sprite, texture, mat, life: 0.72, maxLife: 0.72, vy: 1.55 });
  }

  #updateDamageNumbers(dt) {
    for (let i = this.damageNumbers.length - 1; i >= 0; i--) {
      const entry = this.damageNumbers[i];
      entry.life -= dt;
      entry.sprite.position.y += entry.vy * dt;
      entry.vy *= Math.exp(-3 * dt);
      entry.mat.opacity = Math.max(0, entry.life / entry.maxLife);
      if (entry.life <= 0) {
        this.particleGroup.remove(entry.sprite);
        entry.texture.dispose();
        entry.mat.dispose();
        this.damageNumbers.splice(i, 1);
      }
    }
  }

  #applyPlayerHit(mob, player, stats, knockDir, attacker, assistSource, meleePosition) {
    const previousHealth = mob.hp;
    const damage = meleeDamageAgainstShield(mob, stats.damage, meleePosition);
    const blocked = damage < stats.damage;
    const killed = mob.takeDamage(damage, knockDir, stats.knockback, stats.lift);
    if (mob instanceof VoxelMob) {
      const popPos = mob.position.clone().add(new THREE.Vector3(0, mob.height * 0.9, 0));
      if (blocked) {
        this.sound?.playShieldBlock?.();
        this.spawnParticles(popPos, 0x93c5fd, 10);
        this.spawnDamageNumber(popPos, `格挡 ${damage}`, '#93c5fd');
      } else if (stats.awakened) {
        this.spawnDamageNumber(popPos, `${damage}!`, '#fde047');
      } else {
        this.spawnDamageNumber(popPos, `${damage}`, '#ffffff');
      }
    }
    if (assistSource && !isWorkshopMob(mob.mobId) && mob instanceof VoxelMob && mob.hp < previousHealth) {
      this.onHostAssistHit?.(mob, attacker.attackerProfileKey, assistSource);
    }
    if (killed) {
      this.#handleMobKilled(mob, player, attacker.attackerName, attacker.attackerId, attacker.attackerProfileKey);
    } else if (stats.fireDuration > 0 && mob instanceof VoxelMob) {
      mob.igniteFromWeapon(attacker);
    }
    return killed;
  }

  /**
   * 玩家挥动武器/工具时检测准星方向是否命中怪物（纯合作模式：不会误伤队友）
   * @param {import('../player').Player} player
   * @param {{ damage: number, reach: number, knockback: number }} weaponStats
   * @returns {{ hit: boolean, killed: boolean, mob: VoxelMob | null }}
   */
  tryPlayerAttack(player, weaponStats) {
    this.#raycaster.setFromCamera(CENTER_SCREEN, player.camera);
    this.#raycaster.near = 0;
    this.#raycaster.far = weaponStats.reach;
    this.#raycaster.layers.set(0);

    const hits = this.#raycaster.intersectObjects(this.mobGroup.children, true);
    const validHit = hits.find(
      (h) => !h.object.userData?.ignoreRaycast && this.#canHitMob(h.object.userData?.mob)
    );

    if (!validHit) {
      return { hit: false, killed: false, mob: null };
    }

    // 检查怪物与玩家之间是否隔着实心方块墙
    const worldHits = this.#raycaster.intersectObject(this.world, true);
    if (worldHits.length > 0 && worldHits[0].distance < validHit.distance) {
      return { hit: false, killed: false, mob: null };
    }

    const mob = validHit.object.userData.mob;
    const knockDir = new THREE.Vector3(
      mob.position.x - player.position.x,
      0,
      mob.position.z - player.position.z
    );
    if (knockDir.lengthSq() < 0.0001) {
      player.camera.getWorldDirection(knockDir);
      knockDir.y = 0;
    }
    knockDir.normalize();

    if (weaponStats.awakened) {
      this.sound?.playCritHit?.();
      this.spawnParticles(validHit.point, 0xffd700, 16);
      this.spawnParticles(validHit.point, 0xffffff, 8);
    } else {
      this.sound?.playHit();
      this.spawnParticles(validHit.point, 0xff4d4d, 7);
    }

    const weapon = Number.isInteger(weaponStats.weaponTier) ? 'slot9'
      : player.activeSlot === 0 ? 'slot0' : undefined;
    // 非房主客户端命中怪物时发送攻击请求给房主裁决
    if (!this.isHost) {
      mob.hitFlashTimer = 0.16;
      this.onClientHitMob?.({
        mobId: mob.mobId,
        damage: weaponStats.damage,
        knockX: knockDir.x,
        knockZ: knockDir.z,
        knockback: weaponStats.knockback,
        ...(weapon ? { weapon } : {})
      });
      return { hit: true, killed: false, mob };
    }

    const attacker = this.getLocalAttackerIdentity?.() ?? { attackerName: player.playerName, attackerId: 'local' };
    const stats = weapon && player.potions?.active('attackPotion')
      ? { ...weaponStats, damage: directAttackDamage(weaponStats.damage, true) } : weaponStats;
    const killed = this.#applyPlayerHit(mob, player, stats, knockDir, attacker, weapon,
      weapon ? player.position : undefined);
    return { hit: true, killed, mob };
  }

  /**
   * 房主收到队友客户端发来的打怪请求后应用伤害
   */
  applyClientMobDamage({ mobId, damage, knockX, knockZ, knockback, weapon, weaponTier, bowTier, attackBoosted, assistSource,
    attackerName, attackerId, attackerProfileKey }, hostPlayer) {
    if (!this.isHost) return;
    const mob = this.animals.get(mobId) ?? this.mobs.find((m) => m.mobId === mobId);
    if (!this.#canHitMob(mob)) return;

    const dir = new THREE.Vector3(knockX || 0, 0, knockZ || 0);
    if (dir.lengthSq() > 0.0001) dir.normalize();

    this.spawnParticles(
      new THREE.Vector3(mob.position.x, mob.position.y + 1, mob.position.z),
      0xff4d4d,
      6
    );
    const baseStats = weapon === 'slot9' && Number.isInteger(weaponTier)
      ? getWeaponStats(weaponTier)
      : weapon === 'bow' ? { ...BOW_TIERS[readBowTier({ bowTier })], knockback: 0 }
      : { damage, knockback: knockback ?? 6 };
    // Sword and bow tiers are reconstructed locally. Pickaxe damage already came from the room.
    const stats = (weapon === 'slot9' || weapon === 'bow') && attackBoosted
      ? { ...baseStats, damage: directAttackDamage(baseStats.damage, true) } : baseStats;
    const meleePosition = attackerId && (weapon === 'slot9' || assistSource === 'slot0')
      ? this.remotePlayers.find((player) => player.playerId === attackerId)?.targetPos
      : undefined;
    const attacker = { attackerName: attackerName || '队友', attackerId, attackerProfileKey };
    const killed = this.#applyPlayerHit(mob, hostPlayer, stats, dir, attacker, assistSource, meleePosition);
    if (!killed && weapon === 'poisonPotion') mob.applyPoison?.(attacker);
  }

  attackWithFist(mob, player, fist) {
    if (!this.isHost || !this.mobs.includes(mob) || !this.#canHitMob(mob)) return false;
    this.sound?.playFistPunch?.();
    if (mob.takeDamage(FIST_DAMAGE, null, 0)) {
      const offline = !fist.claimId;
      if (offline && !isWorkshopMob(mob.mobId)) player.heal(mob.config.healOnKill ?? 0);
      this.#handleMobKilled(mob, player, fist.ownerKey, offline ? 'local' : null, fist.ownerKey, fist);
    }
    return true;
  }

  attackWithCompanion(mob, ownerActor, localPlayer, damage = 15) {
    const validTarget = this.mobs.includes(mob) || this.animals.get(mob?.mobId) === mob;
    if (!this.isHost || !validTarget || !this.#canHitMob(mob) ||
        !ownerActor?.id || !Number.isFinite(damage) || damage <= 0) return false;

    const knockDir = ownerActor.position ? mob.position.clone().sub(ownerActor.position).setY(0).normalize() : null;
    const killed = mob.takeDamage(damage, knockDir, 2.5);
    this.spawnParticles(mob.position.clone().add(new THREE.Vector3(0, 1, 0)), 0x99ebed, 5);
    if (killed) this.#handleMobKilled(mob, localPlayer, ownerActor.name ?? ownerActor.playerName, ownerActor.id);
    return true;
  }

  /**
   * 处理 TNT 爆炸对周边怪物的范围伤害与击退
   * @param {THREE.Vector3} center
   * @param {number} radius
   * @param {number} maxDamage
   * @param {import('../player').Player} player
   */
  planExplosionDamage(center, radius, maxDamage) {
    const hits = [];
    for (const mob of [...this.mobs, ...this.animals.values()]) {
      if (!this.#canHitMob(mob)) continue;
      const dx = mob.position.x - center.x;
      const dy = mob.position.y + mob.height * 0.5 - center.y;
      const dz = mob.position.z - center.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > radius) continue;
      const damage = Math.max(15, Math.round(maxDamage * (1 - dist / (radius + 0.8))));
      hits.push({ id: mob.mobId, hp: mob.hp, damage });
    }
    return hits;
  }

  applyExplosionDamage(center, radius, maxDamage, player, attacker = this.getLocalAttackerIdentity?.()) {
    this.applyPlannedExplosion(center, this.planExplosionDamage(center, radius, maxDamage), player, attacker);
  }

  applyPlannedExplosion(center, hits, player, attacker, { effectId, recovering = false } = {}) {
    const applied = [];
    for (const hit of hits) {
      const mob = this.animals.get(hit.id) ?? this.mobs.find(item => item.mobId === hit.id);
      if (!mob) {
        // Unlike a sleeping guard, a retired workshop ID can never come back.
        if (isWorkshopMob(hit.id)) applied.push(hit.id);
        continue;
      }
      applied.push(hit.id);
      if (!this.#canHitMob(mob) || (effectId && mob.lastTntEffect === effectId)) continue;
      if (effectId) mob.lastTntEffect = effectId;

      // A replacement host can adopt health from the just-confirmed hit.
      const damage = recovering ? Math.min(hit.damage, mob.hp - Math.max(0, hit.hp - hit.damage)) : hit.damage;
      if (damage <= 0) continue;
      const knockDir = new THREE.Vector3(mob.position.x - center.x, 0, mob.position.z - center.z);
      if (knockDir.lengthSq() < 0.001) knockDir.set(1, 0, 0);
      knockDir.normalize();
      this.spawnParticles(mob.position.clone().add(new THREE.Vector3(0, 1, 0)), 0xff6b35, 10);

      if (!this.isHost) {
        mob.hitFlashTimer = 0.2;
        this.onClientHitMob?.({
          mobId: mob.mobId, damage, knockX: knockDir.x, knockZ: knockDir.z, knockback: 12
        });
        continue;
      }

      if (mob.takeDamage(damage, knockDir, 12)) {
        this.#handleMobKilled(mob, player, attacker?.attackerName ?? player?.playerName,
          attacker ? attacker.attackerId : 'local', attacker?.attackerProfileKey);
      }
    }
    return applied;
  }

  bowTargets() {
    return this.mobs.filter(mob => this.#canHitMob(mob)).map(mob =>
      combatTarget(mob.mobId, mob.position, mob.radius, mob.height));
  }

  // Room lifecycle messages authorize membership. Motion snapshots can never
  // recreate an expired entity or launch a projectile from a stopped run.
  syncWorkshop({ mobs, zones, revision }) {
    if (!Array.isArray(mobs) || !Array.isArray(zones) || !Number.isSafeInteger(revision) ||
        revision <= this.#workshopRevision) return;
    this.#workshopRevision = revision;
    this.#workshopZones = zones;
    const active = new Set();
    for (const entry of mobs) {
      const { id, typeKey, x, y, z, hp } = entry;
      if (!isWorkshopMob(id) || !['patrolZombie', 'boneArcher', 'ironWarden'].includes(typeKey) ||
          ![x, y, z].every(Number.isFinite) || active.has(id)) continue;
      active.add(id);
      if (!this.#workshopIds.has(id)) this.#createMob(MOB_TYPES[typeKey], new THREE.Vector3(x, y, z), id, hp);
    }
    this.#workshopIds = active;
    for (const mob of [...this.mobs]) {
      if (isWorkshopMob(mob.mobId) && !active.has(mob.mobId)) this.removeMob(mob);
    }
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const id = this.projectiles[i].hitMeta?.workshopMobId;
      if (id && !active.has(id)) this.#removeProjectile(i);
    }
  }

  clearWorkshopMobs() {
    this.syncWorkshop({mobs:[],zones:[],revision:this.#workshopRevision+1});
    this.#workshopRevision = 0;
  }

  serializeMobs() {
    return this.mobs.map((m) => ({
      id: m.mobId,
      typeKey: m.config.id,
      workshopSource: m.workshopSource,
      x: Number(m.position.x.toFixed(2)),
      y: Number(m.position.y.toFixed(2)),
      z: Number(m.position.z.toFixed(2)),
      yaw: Number(m.rotation.y.toFixed(2)),
      hp: Math.ceil(m.hp),
      state: m.state,
      swinging: m.swingTimer > 0,
      // 飞翼炸弹怪引信进度（其他怪恒为 0）：供非房主客户端显示闪烁预警
      fuse: Number((m.fuseTimer ?? 0).toFixed(2)),
      ...(m.poison ? { poison: {
        ticks: m.poison.ticks, attacker: m.poison.attacker, delay: Math.max(0, m.poison.nextAt - performance.now())
      } } : {}),
      ...(m.weaponBurn ? { weaponBurn: { ...m.weaponBurn } } : {})
    }));
  }

  applyMobsSync(mobList) {
    if (this.isHost || !Array.isArray(mobList)) return;

    const seenIds = new Set();
    for (const data of mobList) {
      const id = data?.id;
      if (!id && id !== 0) continue;
      if (isWorkshopMob(id) && !this.#workshopIds.has(id)) continue;
      seenIds.add(id);
      let mob = this.mobs.find((m) => m.mobId === id);
      if (!mob && data.state !== 'dead') {
        const cfg = MOB_TYPES[data.typeKey] ?? MOB_TYPES.patrolZombie;
        mob = this.#createMob(cfg, new THREE.Vector3(data.x, data.y, data.z), id, undefined,
          data.workshopSource === 'natural' ? 'natural' : 'other');
      }
      if (mob) {
        mob.applyRemoteSync(data);
      }
    }

    for (let i = this.mobs.length - 1; i >= 0; i--) {
      const mob = this.mobs[i];
      if (!seenIds.has(mob.mobId) && !this.#workshopIds.has(mob.mobId) && mob.state !== 'dead') {
        this.mobGroup.remove(mob);
        mob.dispose();
        this.mobs.splice(i, 1);
      }
    }
  }

  spawnProjectile = ({ origin, direction, speed, damage, knockbackForce, ownerName, projectileId, volleyId, arrowIndex,
    workshopMobId, fromNetwork = false }) => {
    if (workshopMobId && !this.#workshopIds.has(workshopMobId)) return;
    if (!origin || !direction ||
        ![origin.x, origin.y, origin.z, direction.x, direction.y, direction.z, speed, damage].every(Number.isFinite) ||
        speed <= 0 || damage <= 0) return;

    const originVec = origin instanceof THREE.Vector3 ? origin : new THREE.Vector3(origin.x, origin.y, origin.z);
    const dirVec = direction instanceof THREE.Vector3
      ? direction
      : new THREE.Vector3(direction.x, direction.y, direction.z);

    const mesh = createMobArrow();
    mesh.position.copy(originVec);
    const velocity = dirVec.clone().multiplyScalar(speed);
    mesh.lookAt(originVec.clone().add(velocity));
    this.projectileGroup.add(mesh);

    const authoritative = this.isHost && !fromNetwork;
    const id = projectileId ?? (authoritative ? `arrow_${this.#mobIdNamespace}_${this.#nextProjectileId++}` : null);
    const hitMeta = workshopMobId ? { workshopMobId } : volleyId ? { volleyId, arrowIndex } : undefined;
    this.projectiles.push({
      id,
      mesh,
      velocity,
      damage,
      knockbackForce,
      ownerName,
      hitMeta,
      authoritative,
      life: 3.5
    });
    if (arrowIndex == null || arrowIndex === 0) this.sound?.playBowShoot();

    if (authoritative) {
      this.onHostSpawnProjectile?.({
        origin: { x: originVec.x, y: originVec.y, z: originVec.z },
        direction: { x: dirVec.x, y: dirVec.y, z: dirVec.z },
        speed,
        damage,
        knockbackForce,
        ownerName,
        projectileId: id,
        ...hitMeta
      });
    }
  };

  spawnVolley = (arrows) => {
    const volleyId = `volley_${this.#mobIdNamespace}_${this.#nextVolleyId++}`;
    arrows.forEach((arrow, arrowIndex) => this.spawnProjectile({ ...arrow, volleyId, arrowIndex }));
  };

  removeRemoteProjectile(projectileId) {
    if (!projectileId) return;
    const index = this.projectiles.findIndex((projectile) => !projectile.authoritative && projectile.id === projectileId);
    if (index >= 0) this.#removeProjectile(index);
  }

  #removeProjectile(index) {
    const [projectile] = this.projectiles.splice(index, 1);
    this.projectileGroup.remove(projectile.mesh);
    if (this.isHost && projectile.authoritative) this.onHostRemoveProjectile?.(projectile.id);
  }

  #routeMonsterHit(player, target, damage, knockDir, force, sourceName, hitMeta) {
    if (this.onMonsterHit) {
      this.onMonsterHit(target, damage, knockDir, force, sourceName, hitMeta);
    } else if (target.isRemote) {
      this.onHostHitRemotePlayer?.(target.id, damage, knockDir, force, sourceName, hitMeta);
    } else if (!target.isCompanion) {
      player.takeDamage(damage, knockDir, force, sourceName, hitMeta);
    }
  }

  spawnParticles = (origin, colorHex = 0xffffff, count = 6) => {
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= 120) {
        const oldest = this.particles.shift();
        this.particleGroup.remove(oldest.mesh);
        oldest.mesh.material.dispose();
      }
      const mat = new THREE.MeshBasicMaterial({ color: colorHex });
      const mesh = new THREE.Mesh(PARTICLE_GEO, mat);
      mesh.position.copy(origin);
      this.particleGroup.add(mesh);

      this.particles.push({
        mesh,
        velocity: new THREE.Vector3(
          (Math.random() - 0.5) * 5,
          2 + Math.random() * 4,
          (Math.random() - 0.5) * 5
        ),
        life: 0.45 + Math.random() * 0.25
      });
    }
  };

  #updateWorkshopMob(mob, dt, player, dayNight, callbacks) {
    const zones = this.#workshopZones;
    const workshopMobId = mob.mobId;
    const start = mob.position.clone();
    if (encounterBlocked(zones, start)) return;
    const allowed = target => !target.isCompanion && !encounterBlocked(zones, mob.position, target.position);
    mob.update(dt, player, this.world, dayNight, {
      ...callbacks,
      getTargets: () => callbacks.getTargets().filter(allowed),
      spawnProjectile: shot => this.spawnProjectile({ ...shot, workshopMobId }),
      onWeaponBurnHit: undefined,
      onHitTarget: (target, damage, knockDir, force, name) => {
        if (allowed(target)) this.#routeMonsterHit(player, target, damage, knockDir, force, name, { workshopMobId });
      }
    });
    if (encounterBlocked(zones, start, mob.position, mob.radius)) {
      mob.position.copy(start);
      mob.knockbackVel.set(0, 0, 0);
    }
  }

  /**
   * 每帧更新刷怪计时、怪物 AI、弓箭投射物与粒子效果
   */
  update(dt, player, dayNight) {
    if (this.isHost) {
      const targets = this.#getActiveTargets(player).filter((target) => !target.isCompanion);
      // 夜晚自动按波次上限在任意存活玩家周围刷怪
      if (dayNight.isNight && targets.length > 0) {
        const cap = nightMobCap(dayNight.dayCount, this.remotePlayers.length);
        const interval = Math.max(2.0, 4.5 - dayNight.dayCount * 0.3);
        this.spawnTimer -= dt;
        if (this.spawnTimer <= 0 && this.mobs.length < cap) {
          const pickedTarget = targets[Math.floor(Math.random() * targets.length)];
          this.spawnRandomMobNearPlayer(pickedTarget, dayNight.dayCount);
          this.spawnTimer = interval;
        }
      }

      const callbacks = {
        spawnProjectile: this.spawnProjectile,
        spawnVolley: this.spawnVolley,
        spawnParticles: this.spawnParticles,
        onWeaponBurnHit: (mob, { attackerProfileKey }) =>
          this.onHostAssistHit?.(mob, attackerProfileKey, 'burn'),
        onPoisonKilled: (mob, { attackerName, attackerId, attackerProfileKey }) =>
          this.#handleMobKilled(mob, player, attackerName, attackerId, attackerProfileKey),
        onWeaponBurnKilled: (mob, { attackerName, attackerId, attackerProfileKey }) =>
          this.#handleMobKilled(mob, player, attackerName, attackerId, attackerProfileKey),
        onAmbientDeath: (mob) => {
          if (mob.onHealthChanged) this.onCastleGuardHealthChanged?.(mob, 0);
        },
        getTargets: () => this.#getActiveTargets(player),
        onHitTarget: (target, damage, knockDir, knockbackForce, sourceName) =>
          this.#routeMonsterHit(player, target, damage, knockDir, knockbackForce, sourceName)
      };

      for (let i = this.mobs.length - 1; i >= 0; i--) {
        const mob = this.mobs[i];
        mob.onFuseTick = (_m, progress) => {
          if (player.position.distanceToSquared(mob.position) <= 20 * 20) {
            this.sound?.playFuseTick?.(progress);
          }
        };
        if (isWorkshopMob(mob.mobId)) this.#updateWorkshopMob(mob, dt, player, dayNight, callbacks);
        else mob.update(dt, player, this.world, dayNight, callbacks);

        const nearAnyPlayer = [player.position, ...this.remotePlayers.map((rp) => rp.position)].some((pos) => {
          const dSq = (mob.position.x - pos.x) ** 2 + (mob.position.z - pos.z) ** 2;
          return dSq <= 65 * 65;
        });

        if (mob.readyToRemove || (!nearAnyPlayer && !mob.bedRest && !mob.throneSite && !isWorkshopMob(mob.mobId))) {
          this.mobGroup.remove(mob);
          mob.dispose();
          this.mobs.splice(i, 1);
        }
      }
    } else {
      for (let i = this.mobs.length - 1; i >= 0; i--) {
        const mob = this.mobs[i];
        mob.updateRemote(dt, this.spawnParticles);
        if (mob.readyToRemove) {
          this.mobGroup.remove(mob);
          mob.dispose();
          this.mobs.splice(i, 1);
        }
      }
    }

    for (const animal of this.animals.values()) {
      if (this.isHost && this.animalsAuthoritative) {
        animal.update(dt, this.world);
      } else if (!this.isHost || animal.state === 'dead') {
        animal.updateRemote(dt);
      }
      if (animal.readyToRemove && !this.#pendingAnimalDeaths.has(animal.mobId)) {
        this.#removeAnimal(animal);
      }
    }

    this.#updateProjectiles(dt, player);
    this.#updateParticles(dt);
    this.#updateDamageNumbers(dt);
  }

  #updateProjectiles(dt, player) {
    if (this.projectiles.length === 0) return;
    const targets = this.isHost ? this.#getActiveTargets(player) : [];
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      const time = Math.min(dt, p.life);
      p.life -= dt;
      const movement = p.velocity.clone().multiplyScalar(time);
      movement.y -= 0.5 * ARROW_GRAVITY * time ** 2;
      p.velocity.y -= ARROW_GRAVITY * time;
      const source = p.hitMeta?.workshopMobId;
      if (source && (!this.#workshopIds.has(source) ||
          encounterBlocked(this.#workshopZones, p.mesh.position, p.mesh.position.clone().add(movement)))) {
        this.#removeProjectile(i);
        continue;
      }
      const terrainTime = traceArrowTerrain(this.world, p.mesh.position, movement);
      let contactTime = terrainTime;
      let contact = null;
      if (p.authoritative) {
        for (const target of targets) {
          if (!target || target.isDead || (source && (target.isCompanion ||
              encounterBlocked(this.#workshopZones, target.position)))) continue;
          const hitTime = traceArrowTarget(target, p.mesh.position, movement);
          if (hitTime < contactTime) {
            contactTime = hitTime;
            contact = target;
          }
        }
      }

      p.mesh.position.addScaledVector(movement, Math.min(contactTime, 1));
      p.mesh.lookAt(p.mesh.position.clone().add(p.velocity));
      if (contact) {
        const knockDir = new THREE.Vector3(p.velocity.x, 0, p.velocity.z).normalize();
        this.#routeMonsterHit(player, contact, p.damage, knockDir, p.knockbackForce, p.ownerName, p.hitMeta);
        this.spawnParticles(p.mesh.position, 0xff4444, 5);
      }
      if (p.life <= 0 || contactTime <= 1) this.#removeProjectile(i);
    }
  }

  #updateParticles(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      pt.velocity.y -= 14 * dt;
      pt.mesh.position.addScaledVector(pt.velocity, dt);
      pt.mesh.scale.setScalar(Math.max(0.1, pt.life * 1.8));
      if (pt.life <= 0) {
        this.particleGroup.remove(pt.mesh);
        pt.mesh.material.dispose();
        this.particles.splice(i, 1);
      }
    }
  }

  clearMobsNear(center, radius) {
    const rSq = radius * radius;
    for (let i = this.mobs.length - 1; i >= 0; i--) {
      const mob = this.mobs[i];
      const dSq = (mob.position.x - center.x) ** 2 + (mob.position.z - center.z) ** 2;
      if (dSq <= rSq && !mob.throneSite) {
        this.mobGroup.remove(mob);
        mob.dispose();
        this.mobs.splice(i, 1);
      }
    }
  }

  removeMob(mob) {
    const index = this.mobs.indexOf(mob);
    if (index < 0) return;
    this.mobGroup.remove(mob);
    mob.dispose();
    this.mobs.splice(index, 1);
  }

  clearAllMobs() {
    this.#workshopRevision = 0;
    this.#workshopZones = [];
    this.#workshopIds.clear();
    this.resetIndoorSpawning();
    for (const mob of this.mobs) {
      this.mobGroup.remove(mob);
      mob.dispose();
    }
    this.mobs = [];
    for (const p of this.projectiles) {
      this.projectileGroup.remove(p.mesh);
    }
    this.projectiles = [];
  }
}
