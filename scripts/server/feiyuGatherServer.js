import {
  HARVEST_RESOURCES,
  HARVEST_RESOURCE_NAMES,
  HARVEST_MIN_INTERVAL_MS,
  HARVEST_REACH,
  canAutoHarvestCell
} from '../feiyuAi/harvestRules.js';
import {
  FEIYU_MAX_PLAN_STEPS,
  validateFeiyuPlan
} from '../feiyuAi/planner.js';

const POSTURES = new Set(['follow', 'stay', 'guard']);
const TASK_ACTIONS = new Set([
  'enqueue', 'pause', 'resume', 'skip', 'stop', 'status'
]);
const TASK_REQUEST_CACHE_LIMIT = 32;

const POSTURE_NAMES = {
  follow: '跟随主人',
  stay: '原地待命',
  guard: '保护主人'
};

function validRequestId(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
}

function validOwnerKey(value) {
  // Profile keys in mpServerPlugin are normalized player names, not
  // request IDs. In particular they may contain Chinese characters.
  return typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= 16 &&
    value.trim().length > 0 &&
    !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value);
}

function newEntry() {
  return {
    queue: [],
    activeTask: null,
    state: 'idle',
    pauseReason: null,
    revision: 0,
    lastHarvestAt: null,
    lastMessage: '大肥鱼正在待命，咕噜～'
  };
}

function taskMessage(entry) {
  const task = entry.activeTask;

  if (entry.state === 'completed') {
    return task && POSTURES.has(task.action)
      ? `采集完成！大肥鱼这就${POSTURE_NAMES[task.action]}～`
      : '采集任务全部完成啦，咕噜～';
  }

  if (!task || task.action !== 'gather') {
    return '大肥鱼正在待命，咕噜～';
  }

  const resource = HARVEST_RESOURCE_NAMES[task.resource];
  const progress = `${resource} ${task.earned}/${task.target}`;
  const remaining = entry.queue.filter(step => step.action === 'gather').length;
  const suffix = remaining ? `，还有${remaining}项采集任务` : '';

  return entry.state === 'paused'
    ? `任务已暂停：${progress}${suffix}。`
    : `正在采集：${progress}${suffix}。`;
}

function clearEntry(entry) {
  entry.queue = [];
  entry.activeTask = null;
  entry.state = 'idle';
  entry.pauseReason = null;

  // Stopping/replacing a queue must not bypass the owner's cooldown.
  // Inventory and world edits are already committed independently.
}

function advance(entry) {
  entry.activeTask = entry.queue.shift() ?? null;

  if (entry.activeTask?.action === 'gather') {
    if (entry.state !== 'paused') entry.state = 'running';
    return;
  }

  // A final posture is a one-shot instruction, not another harvest job.
  // Retain it in the completion snapshot so the host can execute it,
  // without keeping an unfinishable queue in the running state.
  entry.state = 'completed';
  entry.pauseReason = null;
}

function inCastleBounds(room, x, z) {
  const castle = room.castle;

  if (castle?.generated &&
      Math.abs(x - castle.x) <= 16 &&
      Math.abs(z - castle.z) <= 16) {
    return true;
  }

  const big = room.largeCastle?.site;
  if (!big) return false;

  const dx = Math.abs(x - big.x);
  const dz = Math.abs(z - big.z);

  return (dx <= 25 && dz <= 25) ||
    (dx <= 11 && z >= big.z && z <= big.z + 70);
}

function livingPlayers(room) {
  return [...room.players.values()].filter(player =>
    player.joined &&
    !player.removed &&
    !player.isDead &&
    !player.pvpDead &&
    !player.dead &&
    player.alive !== false &&
    !(Number.isFinite(player.hp) && player.hp <= 0) &&
    !(Number.isFinite(player.health) && player.health <= 0)
  ).map(player => ({
    x: player.x,
    y: player.y,
    z: player.z,
    isDead: player.isDead,
    hp: player.hp,
    // Multiplayer y is eye height, not feet height.
    height: Number.isFinite(player.height) ? player.height : 1.75
  }));
}

function normalizedTasks(raw) {
  // Reuse the planner's descriptor-based shape validation. In particular,
  // callers cannot submit earned, target, taskId or arbitrary extra fields.
  const normalized = validateFeiyuPlan({ reply: '', plan: raw });

  if (!normalized?.plan.length) return null;

  const { plan } = normalized;

  for (let index = 0; index < plan.length; index++) {
    const step = plan[index];

    if (step.action === 'gather') {
      // The planner supplies defaults. The actual task protocol always
      // requires an explicit integer count.
      if (!Object.hasOwn(raw[index], 'count')) return null;
    } else if (!POSTURES.has(step.action) || index !== plan.length - 1) {
      return null;
    }
  }

  return plan;
}

/**
 * Room-local, synchronous authoritative settlement for Feiyu collection.
 *
 * queue contains pending steps only. activeTask is separate, so advancing
 * cannot accidentally restart the current job during a host migration.
 * No task queue or cooldown is serialized into the world save.
 */
export function createFeiyuGatherServer({
  room,
  sendJson,
  broadcast,
  saveRoom,
  activeOwners,
  getActiveOwnerKey,
  ownsProfile,
  readProfileForSave,
  naturalBlockId,
  naturalWonders,
  landAt,
  inPark,
  protectedSnowCell,
  arenaProtects,
  FEIYU_LANDMARK_SITES,
  appendSalvageLedger,
  blockEditKey,
  now = Date.now,
  isRestricted = () => false
}) {
  const tasksByOwner = new Map();
  const taskRequestsByOwner = new Map();
  const cooldownByOwner = new Map();
  let seq = 0;
  let revision = 0;

  // Cooldowns belong to profiles, not sockets or task queues. Sweep all
  // expired entries, including those belonging to disconnected owners.
  function pruneCooldowns(timestamp) {
    for (const [ownerKey, lastHarvestAt] of cooldownByOwner) {
      if (timestamp - lastHarvestAt >= HARVEST_MIN_INTERVAL_MS) {
        cooldownByOwner.delete(ownerKey);
      }
    }
  }

  function snapshot(ownerKey, entry) {
    // Do not expose mutable task objects, inventory, profile data, or the
    // private salvage ledger through the shared owner/host protocol.
    return {
      type: 'feiyu_task_sync',
      ownerKey,
      hostId: room.hostId,
      queue: entry.queue.map(task => ({ ...task })),
      activeTask: entry.activeTask ? { ...entry.activeTask } : null,
      state: entry.state,
      revision: entry.revision,
      message: entry.lastMessage
    };
  }

  function syncOwner(ownerKey) {
    const entry = tasksByOwner.get(ownerKey);
    if (!entry) return;

    const owner = activeOwners(room).get(ownerKey);
    const host = room.players.get(room.hostId);
    const payload = snapshot(ownerKey, entry);

    if (owner?.joined && !owner.removed) {
      sendJson(owner.socket, payload);
    }

    if (host?.joined && !host.removed && host.id !== owner?.id) {
      sendJson(host.socket, payload);
    }
  }

  function syncAllToHost(hostPlayer) {
    if (!hostPlayer?.joined ||
        hostPlayer.removed ||
        hostPlayer.id !== room.hostId ||
        room.players.get(hostPlayer.id) !== hostPlayer) {
      return;
    }

    const owners = activeOwners(room);

    for (const [ownerKey, entry] of tasksByOwner) {
      // A completed queue may still carry its final posture. Keep its
      // original task ID and revision until replacement, stop or removal.
      const finalPosture = entry.state === 'completed' &&
        POSTURES.has(entry.activeTask?.action);

      if (entry.state !== 'running' &&
          entry.state !== 'paused' &&
          !finalPosture) continue;
      if (!owners.has(ownerKey)) continue;

      sendJson(hostPlayer.socket, snapshot(ownerKey, entry));
    }
  }

  function changed(ownerKey, entry, message = taskMessage(entry)) {
    entry.revision = ++revision;
    entry.lastMessage = message;
    tasksByOwner.set(ownerKey, entry);
    syncOwner(ownerKey);
  }

  function makeTask(step) {
    const taskId = `gt_${++seq}`;

    if (step.action !== 'gather') {
      return { action: step.action, taskId };
    }

    return {
      action: 'gather',
      taskId,
      resource: step.resource,
      count: step.count,
      target: step.count,
      earned: 0
    };
  }

  function handleTask(player, msg) {
    if (!player?.joined || player.removed || !msg || typeof msg !== 'object') {
      return;
    }

    const ownerKey = getActiveOwnerKey(room, player);
    const requestId = msg.requestId;

    if (!validRequestId(requestId)) return;

    const reject = reason => sendJson(player.socket, {
      type: 'feiyu_task_result',
      requestId,
      ok: false,
      reason
    });

    if (!validOwnerKey(ownerKey) ||
        !ownsProfile(room, player, ownerKey) ||
        isRestricted(player)) {
      return reject('not_ready');
    }

    // Identity always comes from the authenticated room session.
    if (Object.hasOwn(msg, 'ownerKey') && msg.ownerKey !== ownerKey) {
      return reject('invalid');
    }

    if (!TASK_ACTIONS.has(msg.action)) return reject('invalid');

    // Queries neither consume nor evict mutation receipts.
    if (msg.action === 'status') return applyTask(ownerKey, msg, reject);

    const recent = taskRequestsByOwner.get(ownerKey) ?? new Map();

    if (recent.has(requestId)) {
      const reason = recent.get(requestId);
      // Replay failures or send the latest authoritative snapshot, never
      // an obsolete snapshot that could undo subsequent progress.
      return reason ? reject(reason) : syncOwner(ownerKey);
    }

    // Reserve the ID before dispatching, including for accepted no-ops.
    // Map insertion order gives us a bounded FIFO receipt cache.
    recent.set(requestId, null);
    if (recent.size > TASK_REQUEST_CACHE_LIMIT) {
      recent.delete(recent.keys().next().value);
    }
    taskRequestsByOwner.set(ownerKey, recent);

    return applyTask(ownerKey, msg, reason => {
      recent.set(requestId, reason);
      return reject(reason);
    });
  }

  function applyTask(ownerKey, msg, reject) {
    const entry = tasksByOwner.get(ownerKey) ?? newEntry();

    switch (msg.action) {
      case 'enqueue': {
        if (Object.hasOwn(msg, 'replace') && typeof msg.replace !== 'boolean') {
          return reject('invalid');
        }

        const steps = normalizedTasks(msg.tasks);
        if (!steps) return reject('invalid');

        const retainCurrent = msg.replace !== true &&
          (entry.state === 'running' || entry.state === 'paused');

        const pending = retainCurrent
          ? [entry.activeTask, ...entry.queue]
          : [];

        // Bound both the individual request and accumulated append queue.
        // A posture is only legal as the single final step.
        if (pending.length + steps.length > FEIYU_MAX_PLAN_STEPS ||
            pending.some(step => step?.action !== 'gather') ||
            (!pending.length && steps[0].action !== 'gather')) {
          return reject('invalid');
        }

        // Allocate IDs only once the complete replacement has validated.
        const combined = [...pending, ...steps.map(makeTask)];

        entry.activeTask = combined[0];
        entry.queue = combined.slice(1);

        // Appending must not implicitly resume a paused task or discard
        // the reason it was paused.
        if (!retainCurrent) {
          entry.state = 'running';
          entry.pauseReason = null;
        }

        return changed(ownerKey, entry);
      }

      case 'pause': {
        if (entry.state !== 'running') {
          if (!tasksByOwner.has(ownerKey)) tasksByOwner.set(ownerKey, entry);
          return syncOwner(ownerKey);
        }

        entry.state = 'paused';
        entry.pauseReason = 'manual';
        return changed(ownerKey, entry);
      }

      case 'resume': {
        if (entry.state !== 'paused' ||
            entry.activeTask?.action !== 'gather') {
          if (!tasksByOwner.has(ownerKey)) tasksByOwner.set(ownerKey, entry);
          return syncOwner(ownerKey);
        }

        entry.state = 'running';
        entry.pauseReason = null;
        return changed(ownerKey, entry);
      }

      case 'skip': {
        const targeted = Object.hasOwn(msg, 'resource');

        if (targeted && !HARVEST_RESOURCES.includes(msg.resource)) {
          return reject('invalid');
        }

        const bound = Object.hasOwn(msg, 'taskId');

        if ((entry.state !== 'running' && entry.state !== 'paused') ||
            entry.activeTask?.action !== 'gather') {
          if (bound) return reject('stale');
          if (!tasksByOwner.has(ownerKey)) tasksByOwner.set(ownerKey, entry);
          return syncOwner(ownerKey);
        }

        // A supplied ID and resource must match the same task. Never
        // fall back to another gather of the same resource.
        const matches = step =>
          step.action === 'gather' &&
          (!targeted || step.resource === msg.resource) &&
          (!bound || step.taskId === msg.taskId);

        if (matches(entry.activeTask)) {
          advance(entry);
        } else {
          // Without a resource, only the active task may be skipped.
          const index = targeted ? entry.queue.findIndex(matches) : -1;

          if (index < 0) return bound ? reject('stale') : syncOwner(ownerKey);
          entry.queue.splice(index, 1);
        }

        return changed(ownerKey, entry);
      }

      case 'stop': {
        clearEntry(entry);
        return changed(
          ownerKey,
          entry,
          '已停止采集，已经获得的资源都保留啦～'
        );
      }

      case 'status': {
        // A query is read-only: it must not restart an interrupted task
        // or change a revision already being processed by the host.
        if (!tasksByOwner.has(ownerKey)) tasksByOwner.set(ownerKey, entry);
        return syncOwner(ownerKey);
      }
    }
  }

  function handleHarvest(hostPlayer, msg) {
    const requestId = msg?.requestId;

    const reject = reason => {
      const response = {
        type: 'feiyu_harvest_result',
        requestId: validRequestId(requestId) ? requestId : undefined,
        ok: false,
        reason
      };

      if (validOwnerKey(msg?.ownerKey)) response.ownerKey = msg.ownerKey;
      if (validRequestId(msg?.taskId)) response.taskId = msg.taskId;

      if (hostPlayer?.socket) sendJson(hostPlayer.socket, response);
      return response;
    };

    if (!hostPlayer?.joined ||
        hostPlayer.removed ||
        hostPlayer.id !== room.hostId ||
        room.players.get(hostPlayer.id) !== hostPlayer) {
      return reject('not_host');
    }

    if (!msg || typeof msg !== 'object') return reject('invalid');

    const { ownerKey, taskId, resource, x, y, z } = msg;

    if (!validRequestId(requestId) ||
        !validOwnerKey(ownerKey) ||
        !validRequestId(taskId) ||
        ![x, y, z].every(Number.isSafeInteger) ||
        !HARVEST_RESOURCES.includes(resource)) {
      return reject('invalid');
    }

    const owner = activeOwners(room).get(ownerKey);
    const companion = room.feiyuCompanions.get(ownerKey);

    if (!owner?.joined ||
        owner.removed ||
        !ownsProfile(room, owner, ownerKey) ||
        !companion ||
        !Number.isFinite(companion.hp) ||
        companion.hp <= 0) {
      return reject('no_companion');
    }

    // A non-host owner may have entered a duel since enqueueing. Checking
    // only the caller's arena membership in the WS router is insufficient.
    if (isRestricted(hostPlayer) || isRestricted(owner)) {
      return reject('restricted');
    }

    const entry = tasksByOwner.get(ownerKey);
    const task = entry?.activeTask;

    if (entry?.state !== 'running' ||
        task?.action !== 'gather' ||
        task.taskId !== taskId ||
        task.resource !== resource ||
        task.earned >= task.target) {
      return reject('no_task');
    }

    const timestamp = now();

    pruneCooldowns(timestamp);
    if (cooldownByOwner.has(ownerKey)) {
      return reject('cooldown');
    }

    const position = companion.position;

    if (![position?.x, position?.y, position?.z].every(Number.isFinite) ||
        Math.hypot(
          x - position.x,
          y - position.y,
          z - position.z
        ) > HARVEST_REACH) {
      return reject('too_far');
    }

    const cell = { x, y, z };
    const key = blockEditKey(cell);

    // A zero-valued edit is just as significant as a placed block: it may
    // represent a harvest already committed by another companion.
    if (room.blockChanges.has(key)) return reject('player_edit');

    const preserve = room.blockChanges.wildPreserve;
    const blockId = naturalBlockId(x, y, z, preserve);

    const decision = canAutoHarvestCell({
      ...cell,
      cell: { ...cell, blockId },
      blockId,
      resource,
      hasPlayerEdit: false,
      inHome: Boolean(landAt(room, { x, z })),
      wonders: naturalWonders(x, z, preserve),
      inCastle: inCastleBounds(room, x, z),
      inLandmark: FEIYU_LANDMARK_SITES.some(site =>
        Math.abs(x - site.x) <= 12 && Math.abs(z - site.z) <= 12
      ),
      inSnow: Boolean(inPark(x, z) || protectedSnowCell(x, y, z)),
      inArena: Boolean(
        room.arena?.site && arenaProtects(room.arena.site, x, y, z)
      ),
      players: livingPlayers(room)
    });

    if (!decision?.ok) {
      return reject(decision?.reason ?? 'protected');
    }

    // Never credit the resource named by the host unless it is also the
    // resource identified by the authoritative natural-block rules.
    if (decision.resource !== resource) return reject('wrong_resource');

    const previousProfile = room.profiles.get(ownerKey);

    // A newly joined owner may have summoned Feiyu before their first
    // progress save. Seed a sanitized profile from server-owned data only.
    const previous = previousProfile ?? readProfileForSave(
      room,
      ownerKey,
      {
        inventory: {},
        health: owner.hp,
        activeSlot: owner.slot,
        position: { x: owner.x, y: owner.y, z: owner.z }
      },
      owner.name ?? ownerKey
    );

    const inventoryCount = (previous?.inventory?.[resource] ?? 0) + 1;

    if (!previous ||
        !Number.isSafeInteger(inventoryCount) ||
        inventoryCount < 1) {
      return reject('invalid_profile');
    }

    // Read the current inventory at settlement time. Spending or acquiring
    // materials in other transactions must never affect task.earned.
    const nextProfile = {
      ...previous,
      inventory: {
        ...previous.inventory,
        [resource]: inventoryCount
      },
      salvageLedger: appendSalvageLedger(
        structuredClone(previous.salvageLedger),
        { [resource]: 1 }
      ),
      updatedAt: timestamp
    };

    const edit = { x, y, z, blockId: 0 };

    // No await or deferred callback is permitted between claiming this
    // cell and committing the world/profile transaction.
    room.blockChanges.set(key, edit);
    room.profiles.set(ownerKey, nextProfile);
    task.earned += 1;

    let savedAt;

    try {
      savedAt = saveRoom(room);
    } catch {
      savedAt = null;
    }

    if (savedAt === null) {
      room.blockChanges.delete(key);

      if (previousProfile === undefined) {
        room.profiles.delete(ownerKey);
      } else {
        room.profiles.set(ownerKey, previousProfile);
      }

      task.earned -= 1;

      return reject('save_failed');
    }

    // Only successful settlements charge the profile cooldown. The entry
    // timestamp remains a diagnostic mirror, not the enforcement source.
    cooldownByOwner.set(ownerKey, timestamp);
    entry.lastHarvestAt = timestamp;

    // Nothing is published before durable settlement succeeds.
    broadcast({ type: 'block_change', ...edit });

    const completed = task.earned >= task.target;
    const result = {
      type: 'feiyu_harvest_result',
      requestId,
      ok: true,
      ownerKey,
      taskId,
      resource,
      x,
      y,
      z,
      earned: task.earned,
      target: task.target,
      completed
    };

    if (completed) advance(entry);

    // The ledger and absolute inventory count are private owner data.
    // Never add them to the object sent to a different room host.
    sendJson(owner.socket, {
      ...result,
      salvageLedger: nextProfile.salvageLedger,
      inventoryCount
    });

    if (hostPlayer.id !== owner.id) {
      sendJson(hostPlayer.socket, result);
    }

    changed(ownerKey, entry);
    return result;
  }

  function removePlayer(_player, ownerKey) {
    if (!ownerKey) return;

    taskRequestsByOwner.delete(ownerKey);
    // A session ending must not cancel an unexpired profile cooldown.
    pruneCooldowns(now());

    const entry = tasksByOwner.get(ownerKey);
    if (!entry) return;

    clearEntry(entry);
    entry.revision = ++revision;
    entry.lastMessage = '主人已离开，采集任务已停止。';

    const host = room.players.get(room.hostId);

    // The host may be switching profiles while its socket remains active.
    // It must discard the old profile's snapshot just like any other host.
    if (host?.joined && !host.removed) {
      sendJson(host.socket, snapshot(ownerKey, entry));
    }

    tasksByOwner.delete(ownerKey);
  }

  return {
    tasksByOwner,
    syncOwner,
    syncAllToHost,
    handleTask,
    handleHarvest,
    removePlayer
  };
}
