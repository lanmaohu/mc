import { GatherSkill } from './gatherSkill.js';
import {
  HARVEST_RESOURCES,
  HARVEST_MAX_COUNT
} from './harvestRules.js';

const POSTURES = new Set(['follow', 'stay', 'guard']);
const SYNC_STATES = new Set(['idle', 'running', 'paused', 'completed']);
const EXHAUSTED_RETRY_MS = 15_000;
const MAX_EXHAUSTED_RETRIES = 2;

function resetExhaustion(entry) {
  entry.exhausted = false;
  entry.retryAt = 0;
  entry.retries = 0;
}

function validPosition(pos) {
  return Number.isFinite(pos?.x) &&
    Number.isFinite(pos?.y) &&
    Number.isFinite(pos?.z);
}

function copyPosition(pos) {
  return { x: pos.x, y: pos.y, z: pos.z };
}

function positionOf(entity) {
  return entity?.position ??
    entity?.pos ??
    entity?.targetPosition ??
    entity?.mesh?.position ??
    entity?.group?.position ??
    entity;
}

function living(entity) {
  if (!entity || entity.isDead || entity.dead || entity.alive === false) {
    return false;
  }

  if (entity.state === 'dead') return false;
  if (Number.isFinite(entity.hp) && entity.hp <= 0) return false;
  if (Number.isFinite(entity.health) && entity.health <= 0) return false;

  return validPosition(positionOf(entity));
}

function values(collection) {
  if (collection instanceof Map) return [...collection.values()];
  return Array.isArray(collection) ? collection : [];
}

function livingActors(collection) {
  return values(collection).filter(living).map(entity => {
    const position = copyPosition(positionOf(entity));

    return {
      ...position,
      id: entity.id ?? entity.mobId ?? entity.playerId,
      position,
      pos: position,
      height: entity.height,
      radius: entity.radius,
      hp: entity.hp,
      health: entity.health,
      hostile: entity.hostile,
      isHostile: entity.isHostile,
      friendly: entity.friendly,
      passive: entity.passive
    };
  });
}

function validTaskId(id) {
  return (Number.isSafeInteger(id) && id > 0) ||
    (typeof id === 'string' && /^[\w:-]{1,64}$/.test(id));
}

function validGatherTask(task) {
  const target = task?.target ?? task?.count;

  return task?.action === 'gather' &&
    validTaskId(task.taskId) &&
    HARVEST_RESOURCES.includes(task.resource) &&
    Number.isSafeInteger(target) &&
    target >= 1 &&
    target <= HARVEST_MAX_COUNT;
}

function moveDirective(position) {
  const targetPos = copyPosition(position);

  // GatherSkill uses targetPos; the V1 companion adapter uses position.
  return {
    type: 'move',
    targetPos,
    position: { ...targetPos },
    stopDistance: 0.1
  };
}

/**
 * Shared adapter for the local executor and authoritative room host.
 * GatherSkill owns scanning, navigation, threat detection and dispatch
 * timing. This adapter supplies only live world data and game directives.
 *
 * It deliberately never edits terrain or inventory.
 */
export function stepGatherSkill(skill, dt, {
  world,
  feiyuPos,
  ownerPos,
  players = [],
  mobs = [],
  mode = 'peaceful',
  canEdit,
  canHarvest,
  isProtectedCell,
  onHarvest,
  onSay
}) {
  if (
    !skill?.active ||
    !validPosition(feiyuPos) ||
    typeof world?.getTerrainBlockId !== 'function'
  ) {
    return {
      result: { state: 'waiting' },
      motion: { type: 'none' }
    };
  }

  const height = Number.isSafeInteger(world.chunkSize?.height) &&
    world.chunkSize.height > 0
    ? world.chunkSize.height
    : 32;

  const inBounds = (x, y, z) =>
    Number.isSafeInteger(x) &&
    Number.isSafeInteger(y) &&
    Number.isSafeInteger(z) &&
    y >= 0 && y < height;

  const getBlockId = (x, y, z) =>
    inBounds(x, y, z)
      ? world.getTerrainBlockId(x, y, z)
      : null;

  const editable = (x, y, z) => {
    if (!inBounds(x, y, z)) return false;

    if (
      typeof world.canEditTerrain !== 'function' ||
      !world.canEditTerrain(x, y, z)
    ) return false;

    return !canEdit || Boolean(canEdit(x, y, z));
  };

  const protectedCell = (x, y, z) => {
    if (!editable(x, y, z)) return true;
    return isProtectedCell?.(x, y, z) ?? false;
  };

  let motion = { type: 'stay' };

  const livingPlayers = livingActors(players);
  const livingMobs = livingActors(mobs);

  const result = skill.step(dt, {
    world,
    height,
    worldHeight: height,
    chunkHeight: height,
    feiyuPos: copyPosition(feiyuPos),
    ownerPos: validPosition(ownerPos) ? copyPosition(ownerPos) : null,
    players: livingPlayers,
    mobs: livingMobs,
    mode,
    getBlockId,
    canEdit: editable,
    isProtectedCell: protectedCell,

    canHarvest(x, y, z, blockId, resource) {
      if (protectedCell(x, y, z)) return 'protected';
      if (getBlockId(x, y, z) !== blockId) return 'changed';

      return canHarvest?.(x, y, z, blockId, resource) ?? true;
    },

    onMove(targetPos) {
      if (validPosition(targetPos)) {
        motion = moveDirective(targetPos);
      }
    },

    onHarvest,
    onSay
  });

  if (result.state === 'threat') {
    const target = positionOf(result.directive?.mob ?? result.mob);

    if (result.directive?.type === 'attack' && validPosition(target)) {
      motion = {
        type: 'attack',
        position: copyPosition(target),
        targetPos: copyPosition(target)
      };
    } else {
      motion = {
        type: 'follow',
        ...(validPosition(ownerPos)
          ? {
              position: copyPosition(ownerPos),
              targetPos: copyPosition(ownerPos)
            }
          : {})
      };
    }
  } else if (
    result.state === 'completed' ||
    result.state === 'exhausted'
  ) {
    motion = { type: 'none' };
  }

  return { result, motion };
}

export class HostGatherRunner {
  constructor({
    world,
    feiyu,
    mpClient,
    mobManager,
    toolEffects,
    player,
    getOwners,
    canEdit,
    onExhausted,
    now = Date.now
  }) {
    this.world = world;
    this.feiyu = feiyu;
    this.mpClient = mpClient;
    this.mobManager = mobManager;
    this.toolEffects = toolEffects;
    this.player = player;
    this.getOwners = getOwners;
    this.canEdit = canEdit;
    this.onExhausted = onExhausted;
    this.now = now;

    this.entries = new Map();

    // A final queue sync can arrive before its harvest receipt.
    // Retain the dispatch independently until its correlated result.
    this.inFlight = new Map();
  }

  #authoritative() {
    return this.mpClient.connected !== false &&
      !this.mpClient.accountGame?.ended &&
      Boolean(this.mpClient.canSimulateFeiyu?.());
  }

  #directive(ownerKey, directive) {
    this.feiyu.setTaskDirective?.(ownerKey, directive);
  }

  #companion(ownerKey) {
    return this.feiyu.companions?.get?.(ownerKey) ??
      (ownerKey === this.feiyu.ownerKey ? this.feiyu.own : null);
  }

  #position(ownerKey) {
    const position = this.feiyu.getPosition?.(ownerKey) ??
      this.#companion(ownerKey)?.position;

    return validPosition(position) ? position : null;
  }

  #ownerMap() {
    const supplied = this.getOwners?.();

    if (supplied instanceof Map) return supplied;

    const owners = new Map();

    if (Array.isArray(supplied)) {
      for (const owner of supplied) {
        const key = owner?.ownerKey ??
          owner?.name?.trim?.().toUpperCase().slice(0, 16);

        if (key) owners.set(key, owner);
      }
    }

    if (
      this.feiyu.ownerKey &&
      this.player &&
      !owners.has(this.feiyu.ownerKey)
    ) {
      owners.set(this.feiyu.ownerKey, this.player);
    }

    return owners;
  }

  receiveSync(msg) {
    if (!this.#authoritative()) return false;

    const ownerKey = msg?.ownerKey;

    if (
      typeof ownerKey !== 'string' ||
      !ownerKey.trim() ||
      !SYNC_STATES.has(msg.state)
    ) return false;

    if (
      msg.hostId != null &&
      this.mpClient.selfId != null &&
      msg.hostId !== this.mpClient.selfId
    ) return false;

    const previous = this.entries.get(ownerKey);
    const revision = Number.isSafeInteger(msg.revision)
      ? msg.revision
      : null;

    if (
      revision !== null &&
      previous?.revision != null &&
      revision < previous.revision
    ) return false;

    const task = msg.activeTask;

    if (
      (msg.state === 'running' || msg.state === 'paused') &&
      !validGatherTask(task)
    ) return false;

    const entry = previous ?? {
      taskId: null,
      state: 'idle',
      task: null,
      skill: null,
      revision: null,
      lastPostureRevision: null
    };

    entry.revision = revision ?? entry.revision;
    entry.state = msg.state;

    this.entries.set(ownerKey, entry);

    if (msg.state === 'running' || msg.state === 'paused') {
      const target = task.target ?? task.count;

      const sameTask = entry.skill &&
        entry.taskId === task.taskId &&
        entry.task?.resource === task.resource &&
        entry.task?.target === target;

      if (!sameTask) {
        const skill = new GatherSkill();

        skill.startTask({
          ...task,
          target,
          earned: Number.isSafeInteger(task.earned) ? task.earned : 0
        }, this.#position(ownerKey));

        entry.skill = skill;
        entry.taskId = task.taskId;
        resetExhaustion(entry);
      } else {
        // Progress and pause/resume syncs must preserve navigation,
        // outstanding receipts and the bounded exhaustion cooldown.
        if (Number.isSafeInteger(task.earned)) {
          entry.skill.task.earned = Math.max(
            entry.skill.task.earned,
            Math.min(target, task.earned)
          );
        }
      }

      entry.task = { ...entry.skill.task };

      if (msg.state === 'paused') {
        this.#directive(ownerKey, { type: 'none' });
      }

      return true;
    }

    entry.taskId = null;
    entry.skill = null;
    entry.task = task ? { ...task } : null;
    resetExhaustion(entry);

    if (msg.state === 'completed' && POSTURES.has(task?.action)) {
      const postureRevision = revision ??
        `posture:${task.taskId ?? ''}:${task.action}`;

      if (entry.lastPostureRevision !== postureRevision) {
        entry.lastPostureRevision = postureRevision;
        this.#directive(ownerKey, { type: task.action });
      }
    } else {
      this.#directive(ownerKey, { type: 'none' });
    }

    return true;
  }

  receiveHarvestResult(msg) {
    if (!this.#authoritative() || !msg?.requestId) return false;

    const dispatch = this.inFlight.get(msg.requestId);

    if (
      !dispatch ||
      dispatch.ownerKey !== msg.ownerKey ||
      dispatch.taskId !== msg.taskId
    ) return false;

    const { skill, cell } = dispatch;

    // A successful receipt must identify the exact dispatched cell.
    // Reject mismatches before they can consume the skill's pending lock.
    if (
      msg.ok === true &&
      (
        msg.resource !== cell.resource ||
        msg.x !== cell.x ||
        msg.y !== cell.y ||
        msg.z !== cell.z
      )
    ) return false;

    const accepted = skill.confirmHarvest(msg.taskId, {
      requestId: msg.requestId,
      ok: msg.ok === true,
      resource: msg.resource,
      earned: msg.earned,
      completed: msg.completed,
      reason: msg.reason
    });

    if (!accepted) return false;

    this.inFlight.delete(msg.requestId);

    const entry = this.entries.get(msg.ownerKey);

    if (entry?.skill === skill) {
      entry.task = { ...skill.task };
    }

    if (msg.ok === true) {
      // The room block_change may already have replaced this block
      // with air. Use the ID recorded at dispatch, not the current ID.
      this.toolEffects?.spawnBlockBreakParticles?.(
        msg.x,
        msg.y,
        msg.z,
        cell.blockId
      );
    }

    return true;
  }

  update(dt) {
    if (!this.#authoritative()) {
      if (this.entries.size || this.inFlight.size) this.clear();
      return;
    }

    if (
      this.mpClient.partyPaused ||
      this.mpClient.accountGame?.paused ||
      !this.entries.size
    ) return;

    const elapsed = Number.isFinite(dt) ? Math.max(0, dt) : 0;

    for (const [requestId, dispatch] of this.inFlight) {
      if (dispatch.skill.pending?.requestId !== requestId) {
        this.inFlight.delete(requestId);
        continue;
      }

      // A paused live skill still owns its receipt. Only retired skills
      // need an independent grace period for out-of-order final results.
      if (this.entries.get(dispatch.ownerKey)?.skill === dispatch.skill) {
        continue;
      }

      dispatch.age += elapsed;
      if (dispatch.age > 15) this.inFlight.delete(requestId);
    }

    let owners;
    let players;
    const mobs = this.mobManager?.mobs ?? [];

    for (const [ownerKey, entry] of this.entries) {
      if (entry.state !== 'running' || !entry.skill) continue;

      if (entry.exhausted) {
        if (
          entry.retries >= MAX_EXHAUSTED_RETRIES ||
          this.now() < entry.retryAt
        ) continue;
      } else if (!entry.skill.active) {
        continue;
      }

      owners ??= this.#ownerMap();
      players ??= [...owners.values()];

      const skill = entry.skill;
      const companion = this.#companion(ownerKey);
      const feiyuPos = this.#position(ownerKey);
      const owner = owners.get(ownerKey);
      const ownerPos = positionOf(owner);

      if (
        !feiyuPos ||
        !living(owner) ||
        companion?.isDead ||
        companion?.hp === 0 ||
        owner.arenaRestricted ||
        owner.snowRide
      ) {
        this.#directive(ownerKey, { type: 'none' });
        continue;
      }

      // Only consume a retry when the owner and companion can actually
      // participate. Restart from the latest authoritative progress.
      if (entry.exhausted) {
        entry.retries++;
        entry.exhausted = false;
        entry.retryAt = 0;
        skill.startTask({ ...entry.task }, feiyuPos);
      }

      const current = () =>
        this.#authoritative() &&
        this.entries.get(ownerKey) === entry &&
        entry.state === 'running' &&
        entry.skill === skill;

      const { result, motion } = stepGatherSkill(skill, elapsed, {
        world: this.world,
        feiyuPos,
        ownerPos,
        players,
        mobs,
        mode: companion?.mode ?? 'peaceful',

        canEdit: (x, y, z) =>
          !this.canEdit || this.canEdit(x, y, z, ownerKey),

        canHarvest: () => current(),

        onHarvest: (cell, task, requestId) => {
          if (!current()) return;

          const dispatch = {
            ownerKey,
            taskId: task.taskId,
            skill,
            cell: { ...cell },
            age: 0
          };

          this.inFlight.set(requestId, dispatch);

          let sent = false;

          try {
            sent = this.mpClient.sendFeiyuHarvest?.({
              requestId,
              ownerKey,
              taskId: task.taskId,
              x: cell.x,
              y: cell.y,
              z: cell.z,
              resource: task.resource
            }) === true;
          } catch {
            sent = false;
          }

          if (!sent && this.inFlight.get(requestId) === dispatch) {
            this.inFlight.delete(requestId);

            skill.confirmHarvest(task.taskId, {
              requestId,
              ok: false,
              resource: task.resource,
              reason: 'cooldown'
            });
          }
        }
      });

      if (!current()) continue;

      entry.task = { ...skill.task };

      if (result.state === 'exhausted') {
        entry.exhausted = true;
        entry.retryAt = this.now() + EXHAUSTED_RETRY_MS;
        this.#directive(ownerKey, { type: 'none' });

        // Report partial progress without impersonating another owner
        // or advancing a server-authoritative queue on the host.
        this.onExhausted?.({
          ownerKey,
          taskId: entry.taskId,
          resource: entry.task.resource,
          earned: entry.task.earned,
          target: entry.task.target ?? entry.task.count,
          exhausted: true
        });
        continue;
      }

      this.#directive(ownerKey, motion);
    }
  }

  clear() {
    for (const [ownerKey, entry] of this.entries) {
      if (entry.state !== 'idle') {
        this.#directive(ownerKey, { type: 'none' });
      }
    }

    this.entries.clear();
    this.inFlight.clear();
  }

  reset() {
    this.clear();
  }
}
