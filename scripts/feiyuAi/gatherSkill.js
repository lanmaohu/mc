import {
  HARVEST_RESOURCE_NAMES,
  HARVEST_REACH,
  HARVEST_MIN_INTERVAL_MS,
  EXPLORE_MAX_RADIUS,
  canAutoHarvestCell
} from './harvestRules.js';

import {
  WorldPerception,
  compareHarvestCandidates,
  harvestCellContext,
  snapshotHarvestGuards
} from './worldPerception.js';

import {
  findVoxelPath,
  standableStart
} from './pathfinding.js';

const ANCHOR_STOP_DISTANCE = 1;
const MAX_BREADCRUMBS = 256;
const MOVING_SCAN_CHECKS = 4096;
// Fit a sparse 24-block disk (1,793 columns × 17 levels) plus the
// navigation reserve in a default tick. Explicit budgets still paginate.
const DEFAULT_SCAN_CHECKS = 35000;
const RETURN_NO_PROGRESS_SEC = 4.5;

// Never reuse a dispatch ID when resetting or replacing a skill/task.
let harvestRequestSequence = 0;

function distance(a, b) {
  const dy = Number.isFinite(a?.y) && Number.isFinite(b?.y)
    ? a.y - b.y
    : 0;

  return Math.hypot(a.x - b.x, dy, a.z - b.z);
}

function horizontalDistance(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function sameCell(a, b) {
  return a?.x === b?.x && a?.y === b?.y && a?.z === b?.z;
}

function mobPosition(mob) {
  return mob.pos ?? mob.position ?? mob;
}

function isLivingHostile(mob) {
  if (
    !mob ||
    mob.isDead ||
    mob.dead ||
    (mob.hp ?? mob.health ?? 1) <= 0
  ) {
    return false;
  }

  return mob.hostile ?? mob.isHostile ?? (!mob.friendly && !mob.passive);
}

function nearestThreat(mobs, pos, radius) {
  let nearest = null;
  let nearestDistance = Infinity;

  for (const mob of mobs ?? []) {
    if (!isLivingHostile(mob)) continue;

    const spot = mobPosition(mob);
    if (!Number.isFinite(spot?.x) || !Number.isFinite(spot?.z)) {
      continue;
    }

    const dist = distance(pos, spot);

    if (dist <= radius && dist < nearestDistance) {
      nearest = mob;
      nearestDistance = dist;
    }
  }

  return nearest;
}

function harvestVeto(result) {
  if (result === false) return 'protected';
  if (typeof result === 'string') return result || null;
  if (result?.ok === false) return result.reason || 'protected';
  return null;
}

export class GatherSkill {
  constructor({
    perception = new WorldPerception(),
    harvestIntervalSec = HARVEST_MIN_INTERVAL_MS / 1000,
    maxConsecutiveFailures = 4,
    threatRadius = 7,
    returnStopDist = 2.8,
    maxChecks = DEFAULT_SCAN_CHECKS,
    pendingTimeoutSec = 10
  } = {}) {
    this.perception = perception;
    this.harvestIntervalSec = Math.max(0, harvestIntervalSec);
    this.maxConsecutiveFailures = Math.max(
      1,
      Math.floor(maxConsecutiveFailures)
    );
    this.threatRadius = Math.max(0, threatRadius);
    this.returnStopDist = Math.max(0, returnStopDist);
    // Live target validation needs one block and up to five face reads.
    this.maxChecks = Number.isFinite(maxChecks)
      ? Math.max(6, Math.floor(maxChecks))
      : DEFAULT_SCAN_CHECKS;
    this.pendingTimeoutSec = Number.isFinite(pendingTimeoutSec)
      ? Math.max(0, pendingTimeoutSec)
      : 10;

    this.reset();
  }

  reset() {
    this.task = null;
    this.active = false;
    this.phase = 'idle';
    this.startOrigin = null;
    this.targetCell = null;
    this.veinAnchor = null;
    this.pending = null;
    this.elapsed = 0;
    this.lastReason = null;
    this.exploreAnchors = null;
    this.exploreCursor = 0;
    this._resetScan();
    this.breadcrumbs = [];
    this.returnNoProgressSec = 0;
    this.returnCheckpoint = null;
    this._resetMovement();
  }

  startTask(task, origin) {
    this.reset();

    const target = task.target ?? task.count;

    if (
      !Object.hasOwn(HARVEST_RESOURCE_NAMES, task.resource) ||
      !Number.isSafeInteger(target) ||
      target < 1
    ) {
      throw new TypeError('Invalid gather task');
    }

    const earned = Number.isFinite(task.earned)
      ? Math.max(0, Math.min(target, Math.floor(task.earned)))
      : 0;

    this.task = {
      ...task,
      target,
      earned
    };

    this.startOrigin = origin ? { ...origin } : null;
    this.active = true;
    this.phase = 'scanning';

    return this.getStatus();
  }

  _resetScan() {
    this.scanCursor = null;
    this.scanOrigin = null;
    this.bestScanCandidate = null;
  }

  _resetMovement() {
    this.lastMove = null;
    this.consecutiveFailures = 0;
  }

  _movementStalled(pos) {
    if (!this.lastMove) return false;

    const remaining = distance(pos, this.lastMove.target);

    if (remaining >= this.lastMove.distance - 0.0001) {
      this.consecutiveFailures++;
    } else {
      this.consecutiveFailures = 0;
    }

    return this.consecutiveFailures >= this.maxConsecutiveFailures;
  }

  _move(env, pos, waypoint, phase) {
    const targetPos = { ...waypoint };

    this.phase = phase;
    this.lastMove = {
      target: targetPos,
      distance: distance(pos, targetPos)
    };

    env.onMove?.({ ...targetPos });

    return {
      state: phase,
      directive: { type: 'move', targetPos }
    };
  }

  _recordBreadcrumb(world, pos) {
    const cell = standableStart(world, pos);

    if (!cell || sameCell(this.breadcrumbs.at(-1), cell)) return;

    // Erase loops so a return hint never sends Feiyu around a cycle.
    const previous = this.breadcrumbs.findIndex(item => sameCell(item, cell));

    if (previous !== -1) {
      this.breadcrumbs.length = previous + 1;
      return;
    }

    this.breadcrumbs.push(cell);

    if (this.breadcrumbs.length > MAX_BREADCRUMBS) {
      this.breadcrumbs.shift();
    }
  }

  _finish(env, status, reason = null) {
    const task = { ...this.task };
    const name = HARVEST_RESOURCE_NAMES[task.resource];

    const message = reason === 'return_blocked'
      ? `主人！${task.target} 个${name}采齐啦，我这边有点绕不过去，你来看看～`
      : status === 'completed'
        ? `主人！${task.target} 个${name}都搞定啦！`
        : `附近 ${EXPLORE_MAX_RADIUS} 格找遍啦，已采集 ${task.earned}/${task.target} 个${name}，实在找不到更多了～`;

    // Commit the terminal state before notifying the caller. Reentrant
    // callbacks cannot accidentally complete or announce this task twice.
    this.active = false;
    this.phase = status;
    this.targetCell = null;
    this.pending = null;
    this.elapsed = 0;
    this.lastReason = status === 'exhausted' ? status : reason;
    this._resetScan();
    this._resetMovement();

    env.onSay?.(message);
    env.onComplete?.({ ...task }, status);

    return { state: status, status, task, message };
  }

  _returnToOwner(dt, env, world, pos) {
    const owner = env.ownerPos;
    const remaining = owner ? distance(pos, owner) : 0;

    if (!owner || remaining <= this.returnStopDist) {
      return this._finish(env, 'completed');
    }

    this.phase = 'returning';

    // Compare both Feiyu positions against the current owner position.
    // A displaced owner or a substantial detour also warrants a fresh
    // deadline, but issuing commands without moving does not.
    const checkpoint = this.returnCheckpoint;

    if (
      !checkpoint ||
      distance(owner, checkpoint.owner) >= 0.5 ||
      remaining < distance(checkpoint.pos, owner) - 0.001 ||
      distance(pos, checkpoint.pos) >= 1
    ) {
      this.returnCheckpoint = {
        owner: { ...owner },
        pos: { ...pos }
      };
      this.returnNoProgressSec = 0;
    } else {
      this.returnNoProgressSec += dt;
    }

    if (this._movementStalled(pos)) {
      if (sameCell(this.lastMove.target, this.breadcrumbs.at(-1))) {
        this.breadcrumbs.pop();
      }

      this._resetMovement();
    }

    if (this.returnNoProgressSec >= RETURN_NO_PROGRESS_SEC) {
      return this._finish(env, 'completed', 'return_blocked');
    }

    const path = findVoxelPath(world, pos, owner, {
      stopDistance: this.returnStopDist
    });

    let waypoint = path[0];

    if (!waypoint) {
      // A newly dug face can invalidate a direct route. Walk backwards
      // through still-standable visited cells before falling back to follow.
      while (this.breadcrumbs.length > 0) {
        const previous = this.breadcrumbs.at(-1);

        if (
          distance(pos, previous) <= 0.75 ||
          !standableStart(world, previous)
        ) {
          this.breadcrumbs.pop();
          continue;
        }

        waypoint = previous;
        break;
      }
    }

    this._move(env, pos, waypoint ?? owner, 'returning');

    return {
      state: 'returning',
      directive: { type: 'follow', targetPos: { ...owner } }
    };
  }

  _rejectTarget(reason) {
    this.lastReason = reason;
    this.elapsed = 0;
    this._resetMovement();

    if (reason === 'cooldown') {
      // A rate-limit rejection says nothing about the block's safety.
      this.phase = 'harvesting';
    } else {
      if (this.targetCell) {
        this.perception.markFailed(this.targetCell, reason);
      }

      this.targetCell = null;
      this.phase = 'scanning';
    }

    return { state: this.phase, reason };
  }

  _scan(env, world, pos, guards) {
    const anchor = this.exploreAnchors?.[this.exploreCursor];
    const finalScan = this.exploreAnchors !== null && !anchor;
    const moving = anchor &&
      horizontalDistance(pos, anchor) > ANCHOR_STOP_DISTANCE;

    // Keep stationary pages centered on exactly the same voxel. Travel
    // scans are opportunistic; a new position starts a new local scan.
    if (moving) this._resetScan();

    const origin = finalScan
      ? this.startOrigin
      : (this.scanOrigin ?? pos);

    // Leave room for validation, breadcrumbs and navigation this tick.
    const reserve = Math.min(
      MOVING_SCAN_CHECKS,
      Math.floor(this.maxChecks / 4)
    );

    const opts = {
      veinAnchor: this.veinAnchor,
      exploreOrigin: this.startOrigin,
      guards,
      cursor: this.scanCursor,
      maxChecks: this.maxChecks - reserve
    };

    if (finalScan) {
      // Newly loaded terrain between outer anchors can be beyond the
      // reach of every local scan. Cover the original disk once more.
      opts.radii = [EXPLORE_MAX_RADIUS];
    } else if (anchor) {
      opts.radiusIndex = 0;
      if (moving) {
        opts.maxChecks = Math.min(opts.maxChecks, MOVING_SCAN_CHECKS);
      }
    }

    const result = this.perception.scanForResource(
      env,
      origin,
      this.task.resource,
      opts
    );

    world.remaining -= result.checks ?? 0;

    const pageBest = result.candidates[0];

    if (
      pageBest &&
      (
        !this.bestScanCandidate ||
        compareHarvestCandidates(pageBest, this.bestScanCandidate) < 0
      )
    ) {
      this.bestScanCandidate = pageBest;
    }

    // A later page of this radius may contain a better vein continuation.
    // Keep the winner even when subsequent pages contain no candidates.
    if (!moving && !result.done) {
      this.scanCursor = result.nextCursor;
      this.scanOrigin = { ...origin };
      this.phase = 'scanning';
      return { state: 'scanning' };
    }

    const candidate = this.bestScanCandidate;
    this._resetScan();

    if (!candidate) {
      if (finalScan) return this._finish(env, 'exhausted');

      return this._explore(env, world, pos, guards.dangers);
    }

    const { x, y, z, blockId, resource } = candidate;
    this.targetCell = { x, y, z, blockId, resource };
    this.elapsed = 0;
    this._resetMovement();

    // step() must live-validate even a winner retained from an earlier
    // page before movement or dispatch. Defer if validation cannot fit.
    if (world.remaining < 6) {
      this.phase = 'scanning';
      return { state: 'scanning' };
    }

    return null;
  }

  _explore(env, world, pos, dangers) {
    if (!this.exploreAnchors) {
      this.exploreAnchors = this.perception.buildExploreAnchors(
        this.startOrigin,
        EXPLORE_MAX_RADIUS
      );
    }

    let anchor = this.exploreAnchors[this.exploreCursor];

    while (
      anchor &&
      (
        this.perception.isNearDanger(anchor, dangers, pos) ||
        horizontalDistance(pos, anchor) <= ANCHOR_STOP_DISTANCE ||
        this._movementStalled(pos)
      )
    ) {
      this.exploreCursor++;
      this._resetMovement();
      anchor = this.exploreAnchors[this.exploreCursor];
    }

    if (!anchor) {
      // Start the final coverage pass on a fresh tick, never a second
      // full-budget scan in the same frame.
      this._resetScan();
      this.phase = 'scanning';
      return { state: 'scanning' };
    }

    this._recordBreadcrumb(world, pos);

    const destination = {
      x: anchor.x,
      y: Math.round(pos.y),
      z: anchor.z
    };

    const path = findVoxelPath(world, pos, destination, {
      stopDistance: ANCHOR_STOP_DISTANCE
    });

    // A partial path may end at a chunk boundary. Consume its safe first
    // step, then let the movement adapter request the waypoint directly
    // when no further loaded path is available.
    const waypoint = path[0] ?? destination;

    // An unloaded route can produce a direct fallback many blocks long.
    // Check the entire commanded segment, not just its endpoint.
    if (this.perception.isSegmentDangerous(pos, waypoint, dangers)) {
      this.exploreCursor++;
      this._resetMovement();
      this.phase = 'exploring';
      return { state: 'exploring', reason: 'danger' };
    }

    return this._move(env, pos, waypoint, 'exploring');
  }

  _validateTarget(env, world, guards) {
    const cell = this.targetCell;
    const { x, y, z } = cell;
    const blockId = world.getTerrainBlockId(x, y, z);

    if (blockId !== cell.blockId) return 'changed';

    const protectedCell = env.isProtectedCell?.(x, y, z);

    if (protectedCell) {
      return typeof protectedCell === 'string'
        ? protectedCell
        : 'protected';
    }

    const result = canAutoHarvestCell({
      ...harvestCellContext(env, cell, guards),
      requireExposed: true,
      getBlockId: world.getTerrainBlockId
    });

    if (!result.ok) return result.reason;

    if (this.perception.isCoolingDown(cell)) return 'blacklisted';
    if (this.perception.isNearDanger(cell, guards.dangers)) return 'danger';

    return null;
  }

  _approach(env, world, pos, dangers) {
    this.elapsed = 0;

    if (this._movementStalled(pos)) {
      return this._rejectTarget('stalled');
    }

    // The destination is solid. Stop at a neighboring standable node,
    // not inside the resource voxel itself.
    const path = findVoxelPath(world, pos, this.targetCell, {
      stopDistance: 1.5
    });

    if (path.length === 0) {
      // Validation and breadcrumbs can consume the budget even on ticks
      // without a scan. A truncated search cannot establish unreachability.
      if (world.truncated) {
        // No command was issued, so do not count a stale waypoint as
        // another failed movement attempt on the next retry.
        this._resetMovement();
        this.phase = 'approaching';
        return { state: 'approaching' };
      }

      return this._rejectTarget('unreachable');
    }

    if (this.perception.isNearDanger(path[0], dangers, pos)) {
      return this._rejectTarget('danger');
    }

    return this._move(env, pos, path[0], 'approaching');
  }

  _harvest(dt, env) {
    this.phase = 'harvesting';
    this._resetMovement();
    this.elapsed += dt;

    if (this.elapsed < this.harvestIntervalSec) {
      return { state: 'harvesting' };
    }

    const cell = this.targetCell;
    const { x, y, z, blockId, resource } = cell;

    const veto = harvestVeto(
      env.canHarvest?.(x, y, z, blockId, resource)
    );

    if (veto) return this._rejectTarget(veto);

    this.elapsed = 0;

    // Acquire the lock before dispatch: offline settlement may call
    // confirmHarvest synchronously from inside onHarvest.
    const requestId = `hg_${++harvestRequestSequence}`;

    this.pending = {
      taskId: this.task.taskId,
      requestId,
      waitedSec: 0,
      cell: { ...cell },
      onProgress: info => env.onProgress?.(info)
    };

    const directive = {
      type: 'harvest',
      taskId: this.task.taskId,
      requestId,
      cell: { ...cell }
    };

    env.onHarvest?.({ ...cell }, { ...this.task }, requestId);

    return { state: 'harvesting', directive };
  }

  step(dt, env) {
    if (!this.active) return { state: this.phase };

    const pos = env.feiyuPos;
    const elapsed = Number.isFinite(dt) ? Math.max(0, dt) : 0;

    if (!this.startOrigin) this.startOrigin = { ...pos };

    let timedOut = false;

    if (this.pending) {
      this.pending.waitedSec += elapsed;

      if (this.pending.waitedSec >= this.pendingTimeoutSec) {
        this.pending = null;
        this._rejectTarget('timeout');
        this.lastReason = 'confirmation_timeout';
        timedOut = true;
        env.onSay?.('主人，刚才的采集还没收到确认，我先换个地方找找～');
      }
    }

    const mobs = Array.isArray(env.mobs)
      ? env.mobs
      : Array.from(env.mobs ?? []);
    const mob = nearestThreat(mobs, pos, this.threatRadius);

    if (mob) {
      this.perception.markDanger(mobPosition(mob));
      this.phase = 'threat';
      this.elapsed = 0;
      this._resetMovement();

      const directive = env.mode === 'battle'
        ? { type: 'attack', mob }
        : {
            type: 'follow',
            targetPos: { ...(env.ownerPos ?? pos) }
          };

      return { state: 'threat', mob, directive };
    }

    if (timedOut) {
      return { state: 'scanning', reason: 'confirmation_timeout' };
    }

    const world = {
      remaining: this.maxChecks,
      truncated: false,
      getTerrainBlockId: (x, y, z) => {
        if (world.remaining <= 0) {
          world.truncated = true;
          return null;
        }

        world.remaining--;
        return env.getBlockId(x, y, z);
      }
    };

    if (this.task.earned >= this.task.target) {
      return this._returnToOwner(elapsed, env, world, pos);
    }

    if (this.pending) {
      this.phase = 'harvesting';
      return { state: 'harvesting', pendingHarvest: true };
    }

    const guards = snapshotHarvestGuards(env);
    const hostiles = mobs.filter(isLivingHostile);

    if (hostiles.length > 0) {
      guards.dangers = guards.dangers.concat(hostiles);
    }

    if (!this.targetCell) {
      const action = this._scan(env, world, pos, guards);
      if (action) return action;
    }

    const invalidReason = this._validateTarget(env, world, guards);

    if (invalidReason === 'danger' || invalidReason === 'blacklisted') {
      // Preserve the original expiry rather than extending it every tick.
      this.targetCell = null;
      this.phase = 'scanning';
      this.lastReason = invalidReason;
      this.elapsed = 0;
      this._resetMovement();

      return { state: 'scanning', reason: invalidReason };
    }

    if (invalidReason) return this._rejectTarget(invalidReason);

    this._recordBreadcrumb(world, pos);

    if (distance(pos, this.targetCell) > HARVEST_REACH) {
      return this._approach(env, world, pos, guards.dangers);
    }

    return this._harvest(elapsed, env);
  }

  confirmHarvest(taskId, result = {}) {
    if (
      !this.active ||
      !this.pending ||
      this.pending.taskId !== taskId ||
      this.task.taskId !== taskId ||
      result?.requestId !== this.pending.requestId
    ) {
      return false;
    }

    const { ok, resource, earned, completed, reason } = result;
    const pending = this.pending;
    this.pending = null;

    if (!ok || (resource !== undefined && resource !== this.task.resource)) {
      this._rejectTarget(
        ok ? 'resource_mismatch' : (reason || 'failed')
      );

      return true;
    }

    // An authoritative earned value is an absolute task total, not an
    // inventory delta. Older totals cannot roll back settled progress.
    const nextEarned = completed
      ? this.task.target
      : Number.isFinite(earned)
        ? Math.floor(earned)
        : this.task.earned + 1;

    this.task.earned = Math.max(
      this.task.earned,
      Math.min(this.task.target, nextEarned)
    );

    this.veinAnchor = { ...pending.cell };
    this.targetCell = null;
    this.lastReason = null;
    this.elapsed = 0;
    this.phase = this.task.earned >= this.task.target
      ? 'returning'
      : 'scanning';

    this._resetMovement();

    pending.onProgress({
      taskId: this.task.taskId,
      resource: this.task.resource,
      earned: this.task.earned,
      target: this.task.target,
      completed: this.task.earned >= this.task.target,
      cell: { ...pending.cell }
    });

    return true;
  }

  getStatus() {
    return {
      active: this.active,
      phase: this.phase,
      taskId: this.task?.taskId ?? null,
      resource: this.task?.resource ?? null,
      earned: this.task?.earned ?? 0,
      target: this.task?.target ?? 0,
      targetCell: this.targetCell ? { ...this.targetCell } : null,
      exploring: this.phase === 'exploring',
      pendingHarvest: this.pending !== null,
      lastReason: this.lastReason
    };
  }
}
