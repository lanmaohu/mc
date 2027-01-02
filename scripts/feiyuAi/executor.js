import { terrainBlocks, isSolidBlockId } from '../voxelTerrain.js';
import { TaskManager } from './taskManager.js';
import { GatherSkill } from './gatherSkill.js';
import { HARVEST_RESOURCE_NAMES } from './harvestRules.js';
import { stepGatherSkill } from './hostGatherRunner.js';
import {
  FEIYU_MATERIAL_NAMES,
  MAX_BUILD_BLOCKS,
  isEntityAlive,
  validateFeiyuPlan
} from './planner.js';
import {
  MATERIAL_INVENTORY_KEYS,
  cardinalForward,
  compileBlueprint
} from './blueprints.js';
import {
  findVoxelPath,
  isStandable,
  standableStart
} from './pathfinding.js';

export const BUILD_INTERVAL_SECONDS = 0.14;
export const MAX_UNDO_BATCHES = 5;
export const STUCK_TIMEOUT_SECONDS = 3.0;

const BUILD_REACH = 4.5;
const ATTACK_REACH = 2.4;
const ATTACK_COOLDOWN_SECONDS = 1.2;
const ATTACK_DAMAGE = 15;

const MAX_INEFFECTIVE_ATTACKS = 5;
const MAX_REJECTED_ATTACKS = 3;
const MAX_ATTACK_SECONDS = 20;

const TARGET_SEARCH_DISTANCE = 20;
const TARGET_LEASH = 28;

const MOVEMENT_CHECKPOINT_DISTANCE = 0.15;
const TRAVEL_PROGRESS_DISTANCE = 0.05;
const OSCILLATION_TIMEOUT_SECONDS = 4.5;
const WAYPOINT_REACHED_DISTANCE = 0.15;
const MAX_VISITED_CELLS = 256;

const EPSILON = 1e-9;

const DRY_BUILD_ORIGIN = Object.freeze({ x: 0, y: 0, z: 0 });

const FRIENDLY_FIRE_REFUSAL =
  '咱们现在不能打自己人呀！开启友伤切磋或者去打怪物吧～';

const MISSING_ATTACK_PROVIDER =
  '我现在还没法动手呀，先陪你跑吧！';

const INEFFECTIVE_ATTACK_MESSAGE =
  '哎呀，打了半天只打出了一串泡泡！肥鱼先收鳍啦～';

const POSTURES = Object.freeze({
  follow: { state: 'following', label: '跟随' },
  stay: { state: 'staying', label: '待命' },
  guard: { state: 'guarding', label: '守卫' }
});

const TARGET_LABELS = Object.freeze({
  mob: '怪物',
  animal: '动物',
  player: '玩家'
});

const QUEUE_CONTROLS = new Set([
  'pause', 'resume', 'skip', 'status'
]);

function gameMode(env, fallback = 'solo') {
  return ['solo', 'freeplay', 'survival'].includes(env?.mode)
    ? env.mode
    : fallback;
}

function validPosition(position) {
  return (
    Number.isFinite(position?.x) &&
    Number.isFinite(position?.y) &&
    Number.isFinite(position?.z)
  );
}

function positionOf(entity) {
  return entity?.position ?? entity?.pos ?? entity?.mesh?.position ?? entity;
}

function copyPosition(position) {
  return { x: position.x, y: position.y, z: position.z };
}

function distance(a, b) {
  if (!validPosition(a) || !validPosition(b)) return Infinity;

  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function targetIdOf(target) {
  if (typeof target?.id === 'string' && target.id) return target.id;
  if (Number.isSafeInteger(target?.id)) return String(target.id);

  return null;
}

function validTarget(target) {
  return isEntityAlive(target) && validPosition(positionOf(target));
}

function targetList(env, kind) {
  const entries = kind === 'mob'
    ? env.mobs
    : kind === 'animal' ? env.animals : env.players;

  if (Array.isArray(entries)) return entries;
  if (entries instanceof Map) return [...entries.values()];

  return [];
}

function playerAttackAllowed(env, mode) {
  return mode !== 'solo' && env.friendlyFire === true;
}

function findInitialTarget(step, env) {
  const candidates = targetList(env, step.targetKind);

  let nearest = null;
  let nearestDistance = Infinity;

  for (const target of candidates) {
    if (!validTarget(target)) continue;
    if (step.species && target.species !== step.species) continue;

    const separation = distance(env.feiyuPos, positionOf(target));

    // The leash is only available after acquisition. Specifying an ID
    // cannot bypass the initial search radius.
    if (separation > TARGET_SEARCH_DISTANCE) continue;

    if (step.targetId !== undefined) {
      if (targetIdOf(target) === step.targetId) return target;
      continue;
    }

    if (separation < nearestDistance) {
      nearest = target;
      nearestDistance = separation;
    }
  }

  return nearest;
}

function findTrackedTarget(task, env) {
  const entries = targetList(env, task.targetKind);

  const target = entries.find(entry =>
    task.targetId !== null
      ? targetIdOf(entry) === task.targetId
      : entry === task.target
  );

  if (!validTarget(target)) return null;
  if (task.species && target.species !== task.species) return null;

  return target;
}

function targetVitals(target) {
  return {
    hp: Number.isFinite(target.hp) ? target.hp : null,
    health: Number.isFinite(target.health) ? target.health : null
  };
}

// A provider may mutate an existing target or replace it with another
// snapshot carrying the same ID. Compare both supported health fields.
function observeDamage(task, target) {
  const next = targetVitals(target);
  const previous = task.vitals;

  const decreased = Boolean(
    previous &&
    (
      (
        previous.hp !== null &&
        next.hp !== null &&
        next.hp < previous.hp
      ) ||
      (
        previous.health !== null &&
        next.health !== null &&
        next.health < previous.health
      )
    )
  );

  task.vitals = next;

  if (decreased) {
    task.ineffectiveAttacks = 0;
    task.rejectedAttacks = 0;
  }

  return decreased;
}

// Allow the transport-only source field without weakening the strict
// { reply, plan } schema or invoking getters on untrusted input.
function validateRequest(raw) {
  try {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (Object.getPrototypeOf(raw) !== Object.prototype) return null;

    const descriptors = Object.getOwnPropertyDescriptors(raw);

    if (Object.hasOwn(descriptors, 'source')) {
      const source = descriptors.source;

      if (
        !source.enumerable ||
        !Object.hasOwn(source, 'value') ||
        typeof source.value !== 'string'
      ) {
        return null;
      }

      delete descriptors.source;
    }

    const plan = Object.create(Object.prototype, descriptors);
    return validateFeiyuPlan(plan);
  } catch {
    return null;
  }
}

function editable(world, x, y, z) {
  return (
    typeof world?.getTerrainBlockId === 'function' &&
    typeof world?.canEditTerrain === 'function' &&
    Boolean(world.canEditTerrain(x, y, z))
  );
}

function overlaps(env, x, y, z) {
  return Boolean(
    env.isPlayerOverlapping?.(x, y, z) ||
    env.isFeiyuOverlapping?.(x, y, z)
  );
}

function canPlace(env, block) {
  const { world } = env;
  const { x, y, z } = block;

  if (!editable(world, x, y, z)) return false;

  // Non-solid is not synonymous with empty. Torches, ladders, open doors,
  // and other non-solid objects must survive both construction and undo.
  return (
    world.getTerrainBlockId(x, y, z) === terrainBlocks.empty.id &&
    !overlaps(env, x, y, z)
  );
}

// Mutations and notifications are intentionally separate. The executor
// must check cancellation and register committed history between them.
function writeTerrain(env, block, remove = false) {
  const { world } = env;
  const { x, y, z, material } = block;
  const blockId = remove ? terrainBlocks.empty.id : block.blockId;

  let result;

  if (remove && typeof env.onRemoveBlock === 'function') {
    result = env.onRemoveBlock(x, y, z);
  } else if (!remove && typeof env.onPlaceBlock === 'function') {
    result = env.onPlaceBlock(x, y, z, blockId, material);
  } else if (typeof world?.setTerrainBlockId === 'function') {
    result = world.setTerrainBlockId(x, y, z, blockId);
  } else if (typeof world?.setBlockId === 'function') {
    result = world.setBlockId(x, y, z, blockId);
  } else if (remove && typeof world?.removeBlock === 'function') {
    result = world.removeBlock(x, y, z);
  } else if (!remove && typeof world?.addBlock === 'function') {
    result = world.addBlock(x, y, z, blockId);
  } else {
    return false;
  }

  return result !== false;
}

function writableStockDescriptor(inventory, key) {
  if (!inventory || typeof inventory !== 'object') return null;

  const prototype = Object.getPrototypeOf(inventory);

  if (prototype !== Object.prototype && prototype !== null) return null;
  if (!Object.isExtensible(inventory)) return null;

  const descriptor = Object.getOwnPropertyDescriptor(inventory, key);

  if (
    !descriptor ||
    !Object.hasOwn(descriptor, 'value') ||
    descriptor.writable !== true
  ) {
    return null;
  }

  return descriptor;
}

// Obtain a reservation candidate without invoking inventory accessors when
// there is no authoritative consumption provider.
function availableStock(env, material) {
  const key = MATERIAL_INVENTORY_KEYS[material];
  if (!key) return null;

  try {
    const inventory = env.inventory;
    const provider = typeof env.onConsumeInventory === 'function';

    if (!inventory || typeof inventory !== 'object') return null;

    let count;

    if (provider) {
      count = inventory[key];
    } else {
      const descriptor = writableStockDescriptor(inventory, key);

      if (!descriptor) return null;
      count = descriptor.value;
    }

    if (!Number.isSafeInteger(count) || count <= 0) return null;

    return {
      inventory,
      key,
      count,
      afterCount: count - 1,
      provider,
      providerRollback: null,
      legacyDebit: null,
      localDebit: null
    };
  } catch {
    return null;
  }
}

function groundLevel(world, x, estimatedY, z) {
  if (typeof world?.getTerrainBlockId !== 'function') return estimatedY;

  for (let offset = 0; offset <= 12; offset++) {
    const candidates = offset === 0
      ? [estimatedY]
      : offset <= 3
        ? [estimatedY - offset, estimatedY + offset]
        : [estimatedY - offset];

    for (const y of candidates) {
      const floor = world.getTerrainBlockId(x, y - 1, z);
      const cell = world.getTerrainBlockId(x, y, z);

      if (
        floor != null &&
        cell != null &&
        isSolidBlockId(floor) &&
        !isSolidBlockId(cell)
      ) {
        return y;
      }
    }
  }

  return estimatedY;
}

function buildOrigin(step, env) {
  const useFeiyu = step.anchor === 'feiyu_front';
  const suppliedAnchor = validPosition(env.anchor) ? env.anchor : null;

  const anchor = suppliedAnchor ??
    (useFeiyu ? env.feiyuPos : env.playerPos) ??
    env.feiyuPos;

  if (!validPosition(anchor)) return null;

  const yaw = Number.isFinite(suppliedAnchor?.yaw)
    ? suppliedAnchor.yaw
    : useFeiyu && Number.isFinite(env.feiyuYaw)
      ? env.feiyuYaw
      : Number.isFinite(env.playerYaw) ? env.playerYaw : 0;

  const forward = cardinalForward(yaw);
  const x = Math.round(anchor.x) + forward.x * 2;
  const z = Math.round(anchor.z) + forward.z * 2;

  const playerHeight = !useFeiyu &&
    !suppliedAnchor &&
    anchor === env.playerPos &&
    Number.isFinite(env.playerHeight)
    ? Math.max(0, env.playerHeight)
    : 0;

  const estimatedY = Math.round(anchor.y - playerHeight);

  if (
    ![x, estimatedY, z].every(Number.isSafeInteger) ||
    [x, estimatedY, z].some(value =>
      Math.abs(value) > Number.MAX_SAFE_INTEGER - 32
    )
  ) {
    return null;
  }

  const y = groundLevel(env.world, x, estimatedY, z);

  return { origin: { x, y, z }, yaw };
}

function findRecoveryPosition(env, goal, reach) {
  if (!validPosition(goal) || !validPosition(env.feiyuPos)) return null;

  const radius = Math.ceil(reach);

  const center = {
    x: Math.round(goal.x),
    y: Math.round(goal.y),
    z: Math.round(goal.z)
  };

  let nearest = null;
  let bestDistance = Infinity;

  for (let dy = -radius; dy <= radius; dy++) {
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const candidate = {
          x: center.x + dx,
          y: center.y + dy,
          z: center.z + dz
        };

        const toGoal = distance(candidate, goal);

        if (toGoal < 1 || toGoal > reach) continue;

        const fromFeiyu = distance(candidate, env.feiyuPos);
        if (fromFeiyu >= bestDistance) continue;

        const { x, y, z } = candidate;

        if (!isStandable(env.world, x, y, z)) continue;
        if (overlaps(env, x, y, z)) continue;

        nearest = candidate;
        bestDistance = fromFeiyu;
      }
    }
  }

  return nearest;
}

function buildFailureMessage(reason) {
  if (reason === 'too_many_blocks') {
    return `这栋建筑超过${MAX_BUILD_BLOCKS}个方块啦，肥鱼的小鳍搬不动呀！`;
  }

  return '这张图纸有点奇怪，肥鱼看不懂，换一张试试吧～';
}

function resetTravelBounds(travel, { x, y, z }) {
  travel.bounds = {
    minX: x, maxX: x,
    minY: y, maxY: y,
    minZ: z, maxZ: z
  };

  travel.expansionCheckpoint = { ...travel.bounds };
  travel.noExpansionSeconds = 0;
  travel.shuttle = null;
}

// Keep exact floating-point extrema since the last net approach. Compare
// against the last credited expansion so sub-threshold steps accumulate.
function expandTravelBounds(travel, { x, y, z }) {
  const bounds = travel.bounds;
  const previous = travel.expansionCheckpoint;

  bounds.minX = Math.min(bounds.minX, x);
  bounds.maxX = Math.max(bounds.maxX, x);
  bounds.minY = Math.min(bounds.minY, y);
  bounds.maxY = Math.max(bounds.maxY, y);
  bounds.minZ = Math.min(bounds.minZ, z);
  bounds.maxZ = Math.max(bounds.maxZ, z);

  const expansion = Math.max(
    previous.minX - bounds.minX,
    bounds.maxX - previous.maxX,
    previous.minY - bounds.minY,
    bounds.maxY - previous.maxY,
    previous.minZ - bounds.minZ,
    bounds.maxZ - previous.maxZ
  );

  if (expansion + EPSILON < TRAVEL_PROGRESS_DISTANCE) return false;

  travel.expansionCheckpoint = { ...bounds };
  return true;
}

// Preserve the existing 4.5-second deadline for an exact two-position
// shuttle, including dwell at either endpoint. A third distinct position
// starts a new segment. Longer cycles are handled by the bounding box.
function trackShuttle(travel, position, dt) {
  if (!travel.shuttle) {
    travel.shuttle = {
      from: null,
      to: copyPosition(position),
      dwell: 0,
      seconds: 0,
      returned: false
    };
  }

  const shuttle = travel.shuttle;

  if (distance(position, shuttle.to) > EPSILON) {
    if (distance(position, shuttle.from) <= EPSILON) {
      shuttle.returned = true;
    } else {
      shuttle.returned = false;
      shuttle.seconds = shuttle.dwell;
    }

    shuttle.from = shuttle.to;
    shuttle.to = copyPosition(position);
    shuttle.dwell = 0;
  }

  shuttle.dwell += dt;
  shuttle.seconds += dt;
}

// Novelty belongs to the goal, not the current distance checkpoint or
// recovery attempt. Never evict old cells: a long cycle must not repeatedly
// earn credit by pushing its earlier visits out of a sliding window.
function visitTravelCell(travel, world, position) {
  const { visitedCells } = travel;
  if (visitedCells.size >= MAX_VISITED_CELLS) return false;

  const x = Math.round(position.x);
  const y = Math.round(position.y);
  const z = Math.round(position.z);
  const key = `${x},${y},${z}`;

  if (visitedCells.has(key) || !isStandable(world, x, y, z)) return false;

  visitedCells.add(key);
  return true;
}

function newTravel(position, separation) {
  const travel = {
    bestDistance: separation,
    checkpoint: copyPosition(position),
    visitedCells: new Set(),
    waypoint: null,
    waypointIndex: 0,
    stuckSeconds: 0,
    attemptedRecovery: false
  };

  resetTravelBounds(travel, position);
  return travel;
}

function trackTravel(travel, position, separation, dt, newCell) {
  const displacement = distance(position, travel.checkpoint);
  const improved =
    separation < travel.bestDistance - TRAVEL_PROGRESS_DISTANCE;

  const advancedWaypoint = Boolean(
    travel.waypoint &&
    displacement > EPSILON &&
    distance(position, travel.waypoint) <= WAYPOINT_REACHED_DISTANCE
  );

  let expanded = false;

  if (improved) {
    travel.bestDistance = separation;
    resetTravelBounds(travel, position);
  } else {
    expanded = expandTravelBounds(travel, position);

    // A route around a concave obstacle can enter genuinely new cells
    // without extending any of the six continuous extrema.
    travel.noExpansionSeconds = expanded || newCell
      ? 0
      : travel.noExpansionSeconds + dt;

    // Keep the exact two-position deadline independent of novelty.
    trackShuttle(travel, position, dt);
  }

  if (advancedWaypoint) {
    travel.waypointIndex++;
    travel.waypoint = null;
  }

  // A moving target cannot reset the stationary companion's timeout.
  // Conversely, genuine movement on a detour need not improve distance.
  const progressed =
    displacement + EPSILON >= MOVEMENT_CHECKPOINT_DISTANCE ||
    advancedWaypoint ||
    expanded ||
    (improved && displacement > EPSILON);

  if (progressed) {
    travel.checkpoint = copyPosition(position);
    travel.stuckSeconds = 0;
  } else {
    travel.stuckSeconds += dt;
  }
}

export class FeiyuTaskExecutor {
  constructor() {
    this.history = [];
    this.mode = 'solo';
    this.attackCooldown = 0;
    this._undoGeneration = 0;
    this._updating = false;
    this.taskManager = new TaskManager();
    this.gatherSkill = null;
    this.stop();
  }

  stop(reason = '') {
    // Replacing the array also invalidates synchronous queue-processing
    // operations which currently have no active finite task.
    this._undoGeneration++;
    this.taskManager.stop();
    this.gatherSkill = null;
    this.queue = [];
    this.active = null;
    this.state = 'idle';
    this.reply = typeof reason === 'string' ? reason : '';
    this.label = '';
    this.progress = { done: 0, total: 0 };
    this.motion = { type: 'none' };
  }

  getStatus() {
    const attack = this.active?.action === 'attack' ? this.active : null;
    const gathering = this.active?.action === 'gather';
    const snapshot = gathering ? this.taskManager.getSnapshot() : null;

    return {
      state: this.state,
      reply: this.reply,
      progress: { ...this.progress },
      label: this.label,
      targetId: attack?.targetId ?? null,
      targetKind: attack?.targetKind ?? null,
      canUndo: this.history.length > 0,
      undoCount: this.history.length,
      mode: this.mode,
      // Preserve the original V1 status shape outside V2 work.
      ...(snapshot ? {
        resource: snapshot.activeTask?.resource ?? null,
        activeTask: snapshot.activeTask,
        queue: snapshot.queue,
        queueLength: snapshot.queueLength,
        canResume: snapshot.state === 'paused' ||
          snapshot.state === 'interrupted',
        pauseReason: snapshot.pauseReason ?? snapshot.interruptReason
      } : {})
    };
  }

  getMotionDirective() {
    const directive = { ...this.motion };

    if (directive.position) {
      directive.position = copyPosition(directive.position);
    }

    if (directive.targetPos) {
      directive.targetPos = copyPosition(directive.targetPos);
    }

    return directive;
  }

  _say(env, text) {
    const task = this.active;
    const queue = this.queue;

    this.reply = text;

    if (text) env.onSpeech?.(text);

    return this.active === task && this.queue === queue;
  }

  enqueuePlan(raw, env = {}) {
    const request = validateRequest(raw);

    this.mode = gameMode(env, this.mode);

    if (!request) {
      const reply = '咕噜？这条指令不太对劲，肥鱼先不执行啦～';

      this._say(env, reply);

      return { ok: false, reply, accepted: 0, rejected: 1 };
    }

    const tasks = [];
    const refusals = [];

    for (const step of request.plan) {
      if (
        step.action === 'attack' &&
        step.targetKind === 'player' &&
        !playerAttackAllowed(env, this.mode)
      ) {
        refusals.push(FRIENDLY_FIRE_REFUSAL);
        continue;
      }

      if (step.action === 'build') {
        // Structural validation and distinct-cell budget enforcement happen
        // immediately. No live anchor or terrain is captured at enqueue time.
        const validation = compileBlueprint(step, DRY_BUILD_ORIGIN, 0);

        if (!validation.ok) {
          refusals.push(buildFailureMessage(validation.reason));
          continue;
        }
      }

      // validateFeiyuPlan already made a defensive copy of every step.
      tasks.push(step);
    }

    const accepted = tasks.length;
    const rejected = refusals.length;
    const reply = refusals[0] ?? request.reply;
    let planQueue = null;
    let announced = false;

    if (!tasks.length) this._say(env, reply);

    // A control observes only work preceding it. Batch adjacent work to
    // preserve V1 execution and let TaskManager own a gather's queued tail.
    for (let i = 0; i < tasks.length;) {
      const step = tasks[i++];

      if (QUEUE_CONTROLS.has(step.action)) {
        if (!this._queueControl(step, env)) break;
        continue;
      }

      const work = [step];

      while (i < tasks.length && !QUEUE_CONTROLS.has(tasks[i].action)) {
        work.push(tasks[i++]);
      }

      // Replace prior work only when the first new non-chat step is
      // reached, never before leading controls or between later batches.
      if (!planQueue && work.some(task => task.action !== 'chat')) {
        this.stop();
        planQueue = this.queue;
      }

      if (planQueue && this.active?.action === 'gather') {
        const result = this.taskManager.enqueue(work, { replace: false });

        if (!result.ok && !this._say(env, '这条采集任务暂时无法执行。')) {
          break;
        }

        continue;
      }

      if (planQueue) planQueue.push(...work);

      if (!announced) {
        if (!this._say(env, reply)) break;
        announced = true;
      }

      if (!planQueue) {
        // Chat-only batches do not interrupt existing work.
        if (!work.every(task => this._say(env, task.text))) break;
      } else if (!this.active) {
        this._advance(env);

        // A synchronous speech or execution callback may have stopped
        // or replaced the plan. Never execute its remaining controls.
        if (this.queue !== planQueue) break;
      }
    }

    return {
      ok: accepted > 0 || request.plan.length === 0,
      reply: this.reply,
      accepted,
      rejected
    };
  }

  _removeQueuedGathers(resource) {
    let removed = false;

    // Preserve queue identity: enqueuePlan and _advance use it to
    // detect synchronous cancellation or replacement of the plan.
    for (let i = this.queue.length - 1; i >= 0; i--) {
      const task = this.queue[i];

      if (
        task.action !== 'gather' ||
        (resource !== undefined && task.resource !== resource)
      ) continue;

      this.queue.splice(i, 1);
      removed = true;
    }

    return removed;
  }

  _restoreGatherQueue(remaining) {
    // Return V1 steps without TaskManager's scheduler metadata.
    const steps = remaining.map(({ taskId, ...step }) => step);

    this.taskManager.stop();
    this.gatherSkill = null;
    this.queue.unshift(...steps);
  }

  cancelGathering(env = {}) {
    const gathering = this.active?.action === 'gather';

    if (gathering) {
      // Discard the active gather, but recover any V1 work in its tail.
      this._restoreGatherQueue(this.taskManager.getQueue());
    }

    const removed = this._removeQueuedGathers();

    // A build or attack may still own the executor and its motion.
    if (!gathering) return removed;

    this.reply = '';
    this.label = '';
    this.progress = { done: 0, total: 0 };
    this._advance(env);

    return true;
  }

  _queueControl(step, env) {
    const manager = this.taskManager;

    if (step.action === 'status') {
      return this._say(env, manager.formatStatusText());
    }

    // Before _advance reaches the first gather, pending gathers still
    // belong to the V1 queue rather than TaskManager.
    const removed = step.action === 'skip' &&
      step.resource !== undefined &&
      this._removeQueuedGathers(step.resource);

    const result = step.action === 'pause'
      ? manager.pause()
      : step.action === 'resume'
        ? manager.resume()
        : manager.skip(step.resource);

    if (result.ok && this.active?.action === 'gather') {
      const queue = this.queue;
      this._selectGatherTask(env);

      if (this.queue !== queue) return false;
    }

    return this._say(env, removed && !result.ok
      ? `已跳过${HARVEST_RESOURCE_NAMES[step.resource]}的采集任务。`
      : result.message);
  }

  _selectGatherTask(env) {
    const manager = this.taskManager;
    const next = manager.getActiveTask();

    if (next?.action !== 'gather') {
      const remaining = next ? [next, ...manager.getQueue()] : [];

      this._restoreGatherQueue(remaining);
      this._advance(env);
      return;
    }

    if (
      this.active?.action !== 'gather' ||
      this.active.taskId !== next.taskId ||
      !this.gatherSkill
    ) {
      this.active = next;
      this.gatherSkill = new GatherSkill();

      this.gatherSkill.startTask(
        next,
        validPosition(env.feiyuPos) ? env.feiyuPos : null
      );

      this.motion = { type: 'none' };
    } else {
      this.active.earned = next.earned;
    }

    const paused = manager.state === 'paused' ||
      manager.state === 'interrupted';

    this.state = paused ? 'paused' : 'gathering';
    this.label = `采集${HARVEST_RESOURCE_NAMES[next.resource]}`;
    this.progress = { done: next.earned, total: next.target };

    if (paused) this.motion = { type: 'none' };
  }

  _settleGather(task, skill, cell, requestId, env) {
    const { x, y, z, blockId, resource } = cell;
    const { world } = env;
    const manager = this.taskManager;

    const current = () =>
      this.active === task &&
      this.gatherSkill === skill &&
      manager.state === 'running' &&
      skill.pending?.requestId === requestId;

    const confirmFailure = reason => {
      skill.confirmHarvest(task.taskId, {
        requestId,
        ok: false,
        resource,
        reason
      });
    };

    if (!current()) return;

    if (
      resource !== task.resource ||
      !editable(world, x, y, z) ||
      overlaps(env, x, y, z) ||
      world.getTerrainBlockId(x, y, z) !== blockId ||
      !current()
    ) {
      confirmFailure('changed');
      return;
    }

    const creditProvider = typeof env.onGatherCredit === 'function';
    const inventory = env.inventory;

    if (!creditProvider) {
      const count = inventory?.[resource] ?? 0;
      const descriptor = inventory &&
        Object.getOwnPropertyDescriptor(inventory, resource);

      if (
        !inventory ||
        typeof inventory !== 'object' ||
        !Number.isSafeInteger(count) ||
        count < 0 ||
        count >= Number.MAX_SAFE_INTEGER ||
        (descriptor && descriptor.writable !== true) ||
        (!descriptor && !Object.isExtensible(inventory))
      ) {
        confirmFailure('inventory');
        return;
      }
    }

    if (!current()) return;

    let removed = false;
    let usedEditProvider = false;

    try {
      if (
        typeof env.onRemoveBlock === 'function' ||
        typeof world.removeBlock === 'function' ||
        typeof world.setTerrainBlockId === 'function' ||
        typeof world.setBlockId === 'function'
      ) {
        removed = writeTerrain(env, cell, true);
      } else if (typeof env.onBlockEdit === 'function') {
        usedEditProvider = true;
        removed = env.onBlockEdit(x, y, z, terrainBlocks.empty.id) !== false;
      }

      // A void/no-op provider is not a successful harvest.
      removed = removed &&
        world.getTerrainBlockId(x, y, z) === terrainBlocks.empty.id;
    } catch {
      removed = false;
    }

    if (!removed) {
      confirmFailure('changed');
      return;
    }

    let credited = false;

    try {
      if (creditProvider) {
        credited = env.onGatherCredit(resource, 1, { ...cell }) !== false;
      } else {
        const before = inventory[resource] ?? 0;

        credited = env.inventory === inventory &&
          Number.isSafeInteger(before) &&
          before >= 0 &&
          before < Number.MAX_SAFE_INTEGER &&
          Reflect.set(inventory, resource, before + 1);
      }
    } catch {
      credited = false;
    }

    if (!credited) {
      // A rejected credit must not silently consume a resource block.
      // Never overwrite terrain that changed during a callback.
      try {
        if (
          world === env.world &&
          editable(world, x, y, z) &&
          world.getTerrainBlockId(x, y, z) === terrainBlocks.empty.id
        ) {
          if (usedEditProvider) {
            env.onBlockEdit(x, y, z, blockId);
          } else {
            writeTerrain(env, cell);
          }
        }
      } catch {
        // Do not manufacture inventory credit after a failed write.
      }

      confirmFailure('inventory');
      return;
    }

    // Inventory may already have been spent by an inventory listener.
    // Only committed harvest receipts advance task progress.
    if (this.active === task && this.gatherSkill === skill) {
      const credit = manager.recordGatherCredit(task.taskId, 1);

      skill.confirmHarvest(task.taskId, {
        requestId,
        ok: credit.credited,
        resource,
        earned: credit.earned,
        completed: credit.completed,
        reason: credit.credited ? undefined : 'cancelled'
      });

      if (credit.credited) {
        task.earned = credit.earned;
        this.progress = {
          done: credit.earned,
          total: credit.target
        };
      }
    }

    if (!usedEditProvider) {
      env.onBlockEdit?.(x, y, z, terrainBlocks.empty.id);
    }
  }

  _updateGather(task, dt, env) {
    const manager = this.taskManager;
    const skill = this.gatherSkill;

    if (!skill || manager.state === 'paused') return;

    const ownerPos = env.ownerPos ?? env.playerPos;
    const players = [...targetList(env, 'player')];

    if (validPosition(ownerPos)) {
      players.unshift({
        position: ownerPos,
        height: env.playerHeight,
        isDead: false
      });
    }

    const { result, motion } = stepGatherSkill(skill, dt, {
      world: env.world,
      feiyuPos: env.feiyuPos,
      ownerPos,
      players,
      mobs: targetList(env, 'mob'),
      mode: env.feiyuMode ?? env.companionMode ??
        (env.mode === 'battle' ? 'battle' : 'peaceful'),
      canEdit: env.canEdit,
      isProtectedCell: env.isProtectedCell,

      canHarvest: (x, y, z, blockId, resource) => {
        if (
          this.active !== task ||
          this.gatherSkill !== skill ||
          manager.state !== 'running'
        ) return 'cancelled';

        if (overlaps(env, x, y, z)) return 'occupied';

        return env.canHarvest?.(x, y, z, blockId, resource) ?? true;
      },

      onHarvest: (cell, dispatchedTask, requestId) => {
        if (dispatchedTask.taskId !== task.taskId) return;
        this._settleGather(task, skill, cell, requestId, env);
      },

      onSay: text => {
        if (this.active === task && this.gatherSkill === skill) {
          this._say(env, text);
        }
      }
    });

    if (this.active !== task || this.gatherSkill !== skill) return;

    if (manager.state === 'paused') {
      this.motion = { type: 'none' };
      return;
    }

    if (result.state === 'threat') {
      if (manager.state === 'running') manager.interruptForThreat();

      this.state = 'paused';
      this.motion = motion;
      return;
    }

    if (manager.state === 'interrupted') {
      manager.recoverFromThreat();
      this.state = 'gathering';
    }

    this.motion = motion;

    if (
      result.state === 'completed' ||
      result.state === 'exhausted'
    ) {
      manager.advance();
      this._selectGatherTask(env);
    }
  }

  undoLastBuild(env = {}) {
    this.mode = gameMode(env, this.mode);

    if (this.active?.action === 'build') this.stop();

    const activeAtStart = this.active;
    const generation = ++this._undoGeneration;
    const current = () =>
      this._undoGeneration === generation && this.active === activeAtStart;

    const batch = this.history.at(-1);

    if (!batch) {
      const message = '咕噜～还没有可以撤回的建筑呢！';

      this._say(env, message);

      return { ok: false, removed: 0, skipped: 0, message };
    }

    let removed = 0;
    let skipped = 0;

    // Leave unprocessed entries in history if an edit callback cancels
    // the operation. Remove entries top-down.
    while (batch.length > 0 && current()) {
      const entry = batch.at(-1);
      const { x, y, z, blockId } = entry;
      const world = env.world;
      const allowed = editable(world, x, y, z);
      if (!current()) break;

      const matches = allowed && world.getTerrainBlockId(x, y, z) === blockId;
      if (!current()) break;

      // Cancellation during either terrain query must retain this entry.
      batch.pop();

      if (batch.length === 0 && this.history.at(-1) === batch) {
        this.history.pop();
      }

      if (!matches || world !== env.world) {
        skipped++;
        continue;
      }

      const success = writeTerrain(env, entry, true);

      if (success) {
        removed++;
      } else {
        skipped++;
      }

      if (!current()) break;

      if (success) {
        env.onBlockEdit?.(x, y, z, terrainBlocks.empty.id);

        if (!current()) break;
      }
    }

    if (!current()) {
      return {
        ok: removed > 0,
        removed,
        skipped,
        message: this.reply
      };
    }

    // Undo is strictly non-refunding. It does not access reservations,
    // mutate inventory or invoke any inventory callback.
    const note = this.mode === 'survival' ? '生存模式不返还材料哦～' : '';
    const message = `撤回了${removed}个方块，跳过${skipped}个。${note}`;

    this._say(env, message);

    return { ok: removed > 0, removed, skipped, message };
  }

  _advance(env) {
    const queue = this.queue;

    this.active = null;
    this.state = 'idle';
    this.motion = { type: 'none' };

    while (
      this.queue === queue &&
      this.active === null &&
      queue.length > 0
    ) {
      const task = queue.shift();

      if (task.action === 'chat') {
        if (!this._say(env, task.text)) return;
        continue;
      }

      if (task.action === 'undo_build') {
        this.undoLastBuild(env);

        if (this.queue !== queue || this.active !== null) return;
        continue;
      }

      this.progress = { done: 0, total: 0 };

      if (task.action === 'gather') {
        // Once a gather step becomes active, TaskManager owns the
        // remaining plan, including a possible final posture.
        const batch = [task, ...queue.splice(0)];
        const result = this.taskManager.enqueue(batch, { replace: true });

        if (!result.ok) {
          if (!this._say(env, '这条采集任务暂时无法执行。')) return;
          continue;
        }

        this._selectGatherTask(env);
        return;
      }

      if (Object.hasOwn(POSTURES, task.action)) {
        const posture = POSTURES[task.action];

        this.state = posture.state;
        this.label = posture.label;
        this.motion = { type: task.action };

        continue;
      }

      if (task.action === 'build') {
        // Resolve the anchor, orientation and ground only now, after every
        // preceding task has completed its movement and terrain changes.
        const placement = buildOrigin(task, env);

        if (this.queue !== queue || this.active !== null) return;

        if (!placement) {
          if (!this._say(
            env,
            '肥鱼没找到合适的建造位置，靠近一点再试试吧～'
          )) {
            return;
          }

          continue;
        }

        const blueprint = compileBlueprint(
          task,
          placement.origin,
          placement.yaw
        );

        if (!blueprint.ok) {
          if (!this._say(env, buildFailureMessage(blueprint.reason))) {
            return;
          }

          continue;
        }

        this.active = {
          ...task,
          blocks: blueprint.blocks,
          label: blueprint.label,
          index: 0,
          elapsed: 0,
          skipped: 0,
          shortage: new Set(),
          batch: [],
          travel: null
        };

        this.state = 'building';
        this.label = blueprint.label;
        this.progress = { done: 0, total: blueprint.blocks.length };
        this.motion = { type: 'stay' };

        return;
      }

      if (task.action === 'attack') {
        if (
          task.targetKind === 'player' &&
          !playerAttackAllowed(env, this.mode)
        ) {
          if (!this._say(env, FRIENDLY_FIRE_REFUSAL)) return;
          continue;
        }

        if (typeof env.onAttackTarget !== 'function') {
          if (!this._say(env, MISSING_ATTACK_PROVIDER)) return;
          continue;
        }

        const target = findInitialTarget(task, env);

        if (!target) {
          if (!this._say(
            env,
            '咦？目标不见啦！肥鱼找了一圈，只找到了自己的泡泡～'
          )) {
            return;
          }

          continue;
        }

        const active = {
          ...task,
          target,
          targetId: targetIdOf(target),
          vitals: targetVitals(target),
          elapsed: 0,
          ineffectiveAttacks: 0,
          rejectedAttacks: 0,
          travel: null
        };

        this.active = active;
        this.state = 'attacking';
        this.label = `攻击${TARGET_LABELS[task.targetKind]}`;
        this.progress = { done: 0, total: 1 };

        const movement = this._approach(
          active,
          positionOf(target),
          ATTACK_REACH,
          0,
          env
        );

        if (this.active !== active) return;

        if (movement === 'ready') {
          this._setAttackMotion(active, target);
        }

        return;
      }
    }
  }

  _finish(task, env, message) {
    if (this.active !== task) return;

    if (!this._say(env, message)) return;
    if (this.active !== task) return;

    this._advance(env);
  }

  _finishAttack(task, env, message) {
    if (this.active !== task) return;

    this.progress.done = 1;
    this._finish(task, env, message);
  }

  _setAttackMotion(task, target) {
    if (this.active !== task) return;

    this.motion = {
      type: 'attack',
      target,
      targetId: task.targetId,
      targetKind: task.targetKind
    };
  }

  _approach(task, goal, reach, dt, env) {
    const position = env.feiyuPos;
    const separation = distance(position, goal);

    if (!Number.isFinite(separation)) {
      this.motion = { type: 'none' };
      return 'unreachable';
    }

    const ready = separation <= reach;

    // Build travel belongs to the current cell, not to one excursion
    // outside reach. Account for in-range waiting until _nextBuildCell.
    if (!ready || task.action === 'build') {
      if (!task.travel) {
        task.travel = newTravel(position, separation);
      }

      const newCell = visitTravelCell(task.travel, env.world, position);
      if (this.active !== task) return 'cancelled';

      trackTravel(task.travel, position, separation, dt, newCell);
    } else {
      // An attack can resume pursuit after its target leaves reach.
      task.travel = null;
    }

    if (ready) {
      this.motion = { type: 'stay' };
      return 'ready';
    }

    const travel = task.travel;
    const stopDistance = Math.max(0, reach - 0.25);

    const path = findVoxelPath(env.world, position, goal, {
      maxNodes: 160,
      stopDistance,
      maxStep: 1
    });

    if (this.active !== task) return 'cancelled';

    if (path.length > 0) {
      travel.waypoint = copyPosition(path[0]);

      this.motion = {
        type: 'move',
        position: copyPosition(path[0])
      };
    } else {
      travel.waypoint = null;

      // A* may consider the rounded cell close enough even though the
      // actual fractional position is still outside interaction range.
      // Do not treat an unloaded/blocked start as this special case.
      const rounded = standableStart(env.world, position);

      if (this.active !== task) return 'cancelled';

      if (
        rounded &&
        separation > stopDistance &&
        distance(rounded, goal) <= stopDistance
      ) {
        this.motion = {
          type: 'move',
          position: copyPosition(goal)
        };
      } else {
        this.motion = { type: 'none' };
      }
    }

    const stationary =
      travel.stuckSeconds + EPSILON >= STUCK_TIMEOUT_SECONDS;

    const oscillating =
      travel.noExpansionSeconds + EPSILON >= OSCILLATION_TIMEOUT_SECONDS ||
      (
        travel.shuttle?.returned &&
        travel.shuttle.seconds + EPSILON >= OSCILLATION_TIMEOUT_SECONDS
      );

    if (!stationary && !oscillating) return 'moving';

    if (
      !travel.attemptedRecovery &&
      typeof env.onTeleportFallback === 'function'
    ) {
      const landing = findRecoveryPosition(env, goal, reach);

      if (this.active !== task) return 'cancelled';

      if (landing) {
        travel.attemptedRecovery = true;
        travel.stuckSeconds = 0;
        travel.noExpansionSeconds = 0;
        travel.checkpoint = copyPosition(position);
        travel.shuttle = null;
        travel.waypoint = null;

        const result = env.onTeleportFallback(copyPosition(landing));

        if (this.active !== task) return 'cancelled';

        if (result !== false) {
          this.motion = { type: 'move', position: landing };
          return 'moving';
        }
      }
    }

    // A host that ignores teleport requests cannot cause endless retries.
    this.motion = { type: 'none' };
    return 'unreachable';
  }

  _reserveStock(task, env, stock) {
    const { inventory, key, count, afterCount, provider } = stock;

    try {
      const targetBefore = env.inventory;
      if (this.active !== task || targetBefore !== inventory) return false;

      let result;

      if (provider) {
        // A legacy provider may debit this object and then refuse or throw.
        // The expected count and attachment are verified before any refund.
        stock.legacyDebit = { target: targetBefore, afterCount };
        result = env.onConsumeInventory(key, 1);

        const hasRollback = typeof result === 'function';
        const target = env.inventory;

        if (hasRollback) {
          // A provider closure supersedes inferred provider debits, but
          // never supersedes an independent executor-owned local debit.
          stock.legacyDebit = null;

          // A closure cannot transfer ownership to a replacement snapshot.
          if (target === targetBefore) {
            stock.providerRollback = result;
          }
        } else if (result === true && target === targetBefore) {
          // An acknowledged external reservation is independent of whether
          // the provider also changed the attached local inventory slot.
          // Capture exactly one compensator; an explicit closure wins.
          const refund = env.onRefundInventory;

          if (typeof refund === 'function') {
            stock.providerRollback = () => refund.call(env, key, 1);
          }
        }

        if (this.active !== task) return false;
        if (result !== undefined && result !== true && !hasRollback) {
          return false;
        }

        const remaining = target?.[key];

        // Only non-closure debits may adopt an acknowledged replacement.
        // A verified in-place acknowledgement is stronger than tentative
        // inference from a void, refusing or throwing legacy callback.
        if (!hasRollback) {
          const confirmed = result === true &&
            target === inventory &&
            this.active === task;

          stock.legacyDebit = remaining === afterCount
            ? { target, afterCount, confirmed }
            : null;
        }

        if (remaining === afterCount) return true;
        if (remaining !== count) return false;
      }

      const descriptor = writableStockDescriptor(inventory, key);

      if (
        this.active === task &&
        env.inventory === inventory &&
        descriptor &&
        descriptor.value === count
      ) {
        // A provider may have reserved external stock without changing
        // this mutable slot. Record our own deduction independently.
        stock.localDebit = { target: inventory, afterCount };

        return (
          Reflect.set(inventory, key, afterCount) &&
          env.inventory === inventory &&
          inventory[key] === afterCount
        );
      }

      // An immutable snapshot can only be used when its authoritative
      // provider explicitly acknowledges an external debit. A no-op void
      // callback cannot silently make frozen inventory usable.
      return provider && (
        result === true ||
        typeof result === 'function'
      );
    } catch {
      return false;
    }
  }

  _rollbackReservation(task, env, stock) {
    try {
      // An explicit rollback can outlive its task, but only while its
      // original inventory remains attached.
      if (stock.providerRollback && env.inventory === stock.inventory) {
        stock.providerRollback();
      }
    } catch {
      // A failed provider rollback must not suppress a verified local refund.
    }

    try {
      const debit = stock.localDebit ?? stock.legacyDebit;
      if (!debit) return;

      const { target, afterCount } = debit;
      const { key, count } = stock;

      // A confirmed in-place debit survives a plain synchronous stop, but
      // tentative inference and replacement snapshots remain task-bound.
      // Recheck attachment after the provider callback and descriptor read.
      const ownsDebit = () =>
        env.inventory === target &&
        (
          debit === stock.localDebit ||
          this.active === task ||
          (debit.confirmed && this.active === null && this.state === 'idle')
        );

      if (!ownsDebit()) return;

      const slot = Object.getOwnPropertyDescriptor(target, key);

      // The external compensator may already have restored this same slot.
      // Never add a second refund or overwrite a subsequently changed count.
      if (slot?.value !== afterCount || !ownsDebit()) return;

      if (
        debit === stock.legacyDebit &&
        target !== stock.inventory &&
        !stock.providerRollback &&
        typeof env.onRefundInventory === 'function'
      ) {
        env.onRefundInventory(key, 1);
      } else if (slot.writable) {
        Reflect.set(target, key, count);
      }
    } catch {
      // A revoked inventory or failed provider must not trigger a blind refund.
    }
  }

  _recordPlacement(task, block) {
    const { x, y, z, blockId } = block;

    task.batch.push({ x, y, z, blockId });

    if (task.batch.length === 1) {
      this.history.push(task.batch);

      while (this.history.length > MAX_UNDO_BATCHES) {
        this.history.shift();
      }
    }
  }

  _place(task, env, block, stock) {
    const { x, y, z } = block;
    let placed = false;

    try {
      if (stock && !this._reserveStock(task, env, stock)) return 'shortage';
      if (this.active !== task) return 'cancelled';

      // canPlace already checked overlaps. Consumption may have changed
      // them, and any overlap callback may have changed the terrain.
      if (stock && overlaps(env, x, y, z)) return 'skipped';
      if (this.active !== task) return 'cancelled';

      const { world } = env;
      if (!editable(world, x, y, z)) return 'skipped';
      if (this.active !== task) return 'cancelled';
      if (world.getTerrainBlockId(x, y, z) !== terrainBlocks.empty.id) {
        return 'skipped';
      }
      if (world !== env.world) return 'skipped';
      if (this.active !== task) return 'cancelled';

      placed = writeTerrain(env, block);
    } finally {
      if (!placed && stock) this._rollbackReservation(task, env, stock);
    }

    if (this.active !== task) {
      // A successful mutation remains undoable even if its own placement
      // callback synchronously cancelled the remaining task.
      if (placed) this._recordPlacement(task, block);

      return 'cancelled';
    }

    if (!placed) return 'skipped';

    // Register committed history before sending a notification which may
    // stop, replace or immediately undo the current build.
    this._recordPlacement(task, block);

    env.onBlockEdit?.(block.x, block.y, block.z, block.blockId);

    if (this.active !== task) return 'cancelled';

    return 'placed';
  }

  _nextBuildCell(task, skipped = false) {
    if (this.active !== task) return;

    if (skipped) task.skipped++;

    task.index++;
    task.travel = null;
    this.progress.done = task.index;
  }

  _finishBuild(task, env) {
    if (this.active !== task) return;

    const built = task.batch.length;
    const skipped = task.skipped;

    let message;

    if (task.shortage.size > 0) {
      const missing = [...task.shortage]
        .map(material => FEIYU_MATERIAL_NAMES[material])
        .join('、');

      message = `材料不足啦！缺少${missing}，实际放置了${built}个方块，跳过${skipped}个。`;
    } else if (built === 0) {
      message = `这里没法施工呀，肥鱼跳过了${skipped}个方块，一个也没乱放～`;
    } else if (skipped > 0) {
      message = `${task.label}施工结束！放置了${built}个方块，安全跳过${skipped}个～`;
    } else {
      message = `${task.label}完工啦！一共放了${built}个方块，肥鱼厉害吧～`;
    }

    this._finish(task, env, message);
  }

  _updateBuild(task, dt, env) {
    let movementTime = dt;

    while (this.active === task && task.index < task.blocks.length) {
      const block = task.blocks[task.index];

      if (!canPlace(env, block)) {
        this._nextBuildCell(task, true);
        continue;
      }

      if (this.active !== task) return;

      const survival = this.mode === 'survival';

      const stock = survival && !task.shortage.has(block.material)
        ? availableStock(env, block.material)
        : null;

      if (survival && !stock) {
        task.shortage.add(block.material);
        this._nextBuildCell(task, true);
        continue;
      }

      const movement = this._approach(
        task,
        block,
        BUILD_REACH,
        movementTime,
        env
      );

      if (this.active !== task) return;

      // Credit each update at most once, and only while in reach.
      // A brief excursion must not erase an earned partial placement tick.
      if (movement === 'ready') task.elapsed += movementTime;
      movementTime = 0;

      if (movement === 'moving') {
        // Discard surplus catch-up ticks from earlier cells, not fractions.
        // Floating-point modulo can leave an almost-full interval for an
        // exact multiple. Use the same tolerance as the placement gate.
        const remainder = task.elapsed % BUILD_INTERVAL_SECONDS;
        task.elapsed = remainder >= BUILD_INTERVAL_SECONDS - EPSILON
          ? 0
          : remainder;
        return;
      }

      if (movement === 'unreachable') {
        task.elapsed = 0;
        this._nextBuildCell(task, true);
        continue;
      }

      if (movement !== 'ready') return;

      if (task.elapsed + EPSILON < BUILD_INTERVAL_SECONDS) return;

      task.elapsed = Math.max(0, task.elapsed - BUILD_INTERVAL_SECONDS);

      const result = this._place(task, env, block, stock);

      if (this.active !== task || result === 'cancelled') return;

      if (result === 'shortage') {
        // Refusing one material must not prevent other materials from
        // being used, nor repeatedly invoke a failing provider.
        task.shortage.add(block.material);
      }

      this._nextBuildCell(task, result !== 'placed');
    }

    if (this.active === task) {
      this._finishBuild(task, env);
    }
  }

  _updateAttack(task, dt, env) {
    // Unlike the damage counters, this deadline includes pursuit and cooldown.
    task.elapsed += dt;
    if (task.elapsed + EPSILON >= MAX_ATTACK_SECONDS) {
      this._finishAttack(task, env, INEFFECTIVE_ATTACK_MESSAGE);
      return;
    }

    if (
      task.targetKind === 'player' &&
      !playerAttackAllowed(env, this.mode)
    ) {
      this._finishAttack(task, env, FRIENDLY_FIRE_REFUSAL);
      return;
    }

    if (typeof env.onAttackTarget !== 'function') {
      this._finishAttack(task, env, MISSING_ATTACK_PROVIDER);
      return;
    }

    const target = findTrackedTarget(task, env);

    if (!target) {
      this._finishAttack(
        task,
        env,
        '目标已经不见啦！肥鱼收鳍，准备下一个任务～'
      );

      return;
    }

    task.target = target;

    // Also detect damage delivered asynchronously since the last update.
    observeDamage(task, target);

    const position = positionOf(target);

    if (distance(env.feiyuPos, position) > TARGET_LEASH) {
      this._finishAttack(
        task,
        env,
        '跑得也太远啦！肥鱼不追到天边，先回来陪你～'
      );

      return;
    }

    const movement = this._approach(
      task,
      position,
      ATTACK_REACH,
      dt,
      env
    );

    if (this.active !== task) return;

    if (movement === 'moving') return;

    if (movement === 'unreachable') {
      this._finishAttack(
        task,
        env,
        '哎呀，鱼鳍卡住了！这次先放它一马吧～'
      );

      return;
    }

    if (movement !== 'ready') return;

    this._setAttackMotion(task, target);

    if (this.attackCooldown > EPSILON) return;

    let result;

    try {
      this.attackCooldown = ATTACK_COOLDOWN_SECONDS;
      result = env.onAttackTarget(target, ATTACK_DAMAGE);
    } catch {
      // A failed provider call is a rejected attempt, not an infinite
      // exception/retry loop.
      result = false;
    }

    if (this.active !== task) return;

    const after = findTrackedTarget(task, env);

    if (!after) {
      this._finishAttack(
        task,
        env,
        '搞定啦！大肥鱼的鱼鳍可不是摆设哦～'
      );

      return;
    }

    task.target = after;

    if (observeDamage(task, after)) return;

    task.ineffectiveAttacks++;

    task.rejectedAttacks = result === false
      ? task.rejectedAttacks + 1
      : 0;

    if (
      task.ineffectiveAttacks >= MAX_INEFFECTIVE_ATTACKS ||
      task.rejectedAttacks >= MAX_REJECTED_ATTACKS
    ) {
      this._finishAttack(task, env, INEFFECTIVE_ATTACK_MESSAGE);
    }
  }

  update(dt, env = {}) {
    if (this._updating) return this.getStatus();

    this._updating = true;

    try {
      const elapsed = Number.isFinite(dt) ? Math.max(0, dt) : 0;

      this.mode = gameMode(env, this.mode);
      this.attackCooldown = Math.max(0, this.attackCooldown - elapsed);

      const task = this.active;

      if (!task) return;

      if (task.action === 'build') {
        this._updateBuild(task, elapsed, env);
      } else if (task.action === 'attack') {
        this._updateAttack(task, elapsed, env);
      } else if (task.action === 'gather') {
        this._updateGather(task, elapsed, env);
      }
    } finally {
      this._updating = false;
    }
  }
}
