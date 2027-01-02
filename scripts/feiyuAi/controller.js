import { chatLength } from '../chatRules.js';
import {
  MAX_INPUT_LENGTH,
  parseFeiyuLocal,
  summarizeContext,
  validateFeiyuPlan
} from './planner.js';
import { FeiyuTaskExecutor } from './executor.js';
import { createFeiyuAiPanel } from './panel.js';
import {
  HARVEST_RESOURCES,
  HARVEST_RESOURCE_NAMES
} from './harvestRules.js';

const REQUEST_TIMEOUT_MS = 8500;
const STATUS_TTL_MS = 60_000;
const CREDIT_HINT_MS = 3500;

const QUEUE_CONTROLS = new Set([
  'pause', 'resume', 'skip', 'status'
]);

const SERVER_POSTURES = Object.freeze({
  follow: { state: 'following', label: '跟随' },
  stay: { state: 'staying', label: '待命' },
  guard: { state: 'guarding', label: '守卫' }
});

const LOCAL_ACTIONS = new Set([
  'follow', 'stay', 'guard', 'undo_build',
  'pause', 'resume', 'skip', 'status'
]);

const CONTROL_ALIASES = new Map([
  ['暂停', 'pause'],
  ['暂停采集', 'pause'],
  ['继续', 'resume'],
  ['继续采集', 'resume'],
  ['恢复采集', 'resume'],
  ['跳过', 'skip'],
  ['跳过当前任务', 'skip'],
  ['任务状态', 'status'],
  ['查看状态', 'status'],
  ['查询状态', 'status'],
  ['查看进度', 'status'],
  ['状态', 'status']
]);

function creditText(resource) {
  return `${HARVEST_RESOURCE_NAMES[resource] || resource} +1，已放入你的背包`;
}

function localCommand(text, context) {
  const control = CONTROL_ALIASES.get(text);

  if (control) {
    return { reply: '收到！', plan: [{ action: control }] };
  }

  const parsed = parseFeiyuLocal(text, context);

  // Some local parser versions expect the number and resource name
  // to be adjacent. Keep the readable quick-chip labels unchanged.
  if (
    !parsed.plan.some(step => step.action === 'gather') &&
    /^(采|挖)\s+\d+\s+\S+$/.test(text)
  ) {
    const compact = parseFeiyuLocal(text.replace(/\s+/g, ''), context);

    if (compact.plan.some(step => step.action === 'gather')) {
      return compact;
    }
  }

  return parsed;
}

const FALLBACK_NOTE = 'AI 暂不可用，已切换本地模式执行';

function isLocalFastPath(result) {
  return result.plan.length > 0 &&
    result.plan.every(step => LOCAL_ACTIONS.has(step.action));
}

function validServerGather(task) {
  const target = task?.target ?? task?.count;

  return task?.action === 'gather' &&
    HARVEST_RESOURCES.includes(task.resource) &&
    Number.isSafeInteger(target) &&
    target >= 1;
}

function hasServerGather(snapshot) {
  return validServerGather(snapshot?.activeTask) ||
    (Array.isArray(snapshot?.queue) &&
      snapshot.queue.some(validServerGather));
}

function validPosition(position) {
  return Number.isFinite(position?.x) &&
    Number.isFinite(position?.y) &&
    Number.isFinite(position?.z);
}

/**
 * The game uses mobId and Maps, whereas the approved planner/executor
 * consume arrays with an `id` field. Never modify live game entities
 * just to adapt the two representations.
 */
function collectTargets(collection, kind) {
  const result = [];

  function add(entity, mapKey) {
    if (!entity || typeof entity !== 'object') return;

    const id = kind === 'player'
      ? mapKey ?? entity.playerId ?? entity.id
      : entity.mobId ?? mapKey ?? entity.id;

    if (
      !(typeof id === 'string' && id.length > 0) &&
      !Number.isSafeInteger(id)
    ) return;

    const position = entity.position ??
      entity.pos ??
      entity.mesh?.position ??
      entity.group?.position;

    if (!validPosition(position)) return;

    result.push({
      id,
      kind,
      entity,
      position,
      name: entity.playerName ?? entity.name ?? entity.displayName,
      species: entity.species,
      state: entity.state,
      dead: entity.dead,
      isDead: entity.isDead,
      alive: entity.alive,
      hp: entity.hp,
      health: entity.health
    });
  }

  if (collection instanceof Map) {
    for (const [key, entity] of collection) add(entity, key);
  } else if (Array.isArray(collection)) {
    for (const entity of collection) add(entity);
  }

  return result;
}

function overlapsBlock(position, height, radius, x, y, z) {
  if (!validPosition(position)) return false;

  return Math.abs(position.x - x) < radius + 0.5 &&
    Math.abs(position.z - z) < radius + 0.5 &&
    position.y < y + 0.5 &&
    position.y + height > y - 0.5;
}

function sameValues(a, b) {
  return Boolean(
    a && b &&
    a.length === b.length &&
    a.every((value, index) => Object.is(value, b[index]))
  );
}

export class FeiyuAiController {
  constructor({
    player,
    world,
    feiyu,
    mobManager,
    mpClient,
    hud,
    touchControls,
    createPanel = createFeiyuAiPanel,
    now = Date.now
  }) {
    this.player = player;
    this.world = world;
    this.feiyu = feiyu;
    this.mobManager = mobManager;
    this.mpClient = mpClient;
    this.hud = hud;
    this.touchControls = touchControls;
    this.now = now;

    this.executor = new FeiyuTaskExecutor();

    this.aiEnabled = false;
    this.aiRemaining = null;
    this.aiProvider = '';

    this.pending = null;
    this.statusRequestId = null;
    this.statusRefreshAt = 0;
    this.pendingSummonStatusRetry = false;
    this.wasSummoned = false;
    this.requestSequence = 0;

    this.feedback = '';
    this.taskSource = 'local';

    this.serverTask = null;
    this.taskRevision = null;
    this.awaitingTaskStop = false;
    this.pendingServerGatherStop = false;
    this.lastCreditText = '';
    this.creditUntil = 0;

    this.ownsModal = false;
    this.restricted = false;
    this.scope = this.#scope();
    this.lastView = null;
    this.lastDirective = null;

    this.panel = createPanel({
      onSend: text => this.submit(text),
      onStop: () => this.stop(),
      onPause: () => this.pause(),
      onResume: () => this.resume(),
      onSkip: resource => this.skip(resource),
      onUndo: () => this.undo(),
      onSummon: () => this.summon(),
      onClose: () => this.close(true, true)
    });

    this.#render();
  }

  allowed() {
    const { player, mpClient } = this;

    return Boolean(
      !player.isDead &&
      !player.arenaRestricted &&
      !player.snowRide &&
      !mpClient.transferring &&
      !mpClient.accountGame?.transferring &&
      !mpClient.arcade?.active &&
      !mpClient.arcade?.page &&
      !mpClient.arcade?.transferring &&
      !mpClient.accountGame?.paused &&
      !mpClient.partyPaused &&
      !mpClient.accountGame?.selecting &&
      !mpClient.accountGame?.ended &&
      (
        mpClient.solo ||
        mpClient.connected ||
        (
          !mpClient.accountGame &&
          mpClient.hasSharedWorld === false &&
          mpClient.canSimulateFeiyu?.() === true
        )
      )
    );
  }

  canUseOnlineAi() {
    const { mpClient } = this;

    return Boolean(
      mpClient.accountGame &&
      !mpClient.accountGame.guest &&
      !mpClient.accountGame.ended &&
      !mpClient.partyPaused &&
      mpClient.connected &&
      typeof mpClient.sendFeiyuAi === 'function'
    );
  }

  #scope() {
    const mp = this.mpClient;
    const game = mp.accountGame;

    // Compare stable identifiers, not snapshot object identity.
    const scope = [
      this.feiyu.ownerKey,
      mp.myId,
      mp.selfId,
      mp.gameplayRoomKey,
      game?.room,
      Boolean(mp.solo),
      Boolean(mp.connected),
      Boolean(game),
      Boolean(game?.guest)
    ];

    // The account-game snapshot can change worlds independently of
    // the transport's room, owner and world identifiers.
    for (const source of [mp, game]) {
      if (!source) continue;

      scope.push(
        source.id,
        source.playerId,
        source.roomId,
        source.roomCode,
        source.gameId,
        source.worldId,
        source.accountId,
        source.account?.id,
        source.userId,
        source.sessionId,
        source.session?.id,
        source.connectionId,
        source.generation,
        source.connectionGeneration,
        source.sessionGeneration,
        source.accountGeneration,
        source.worldGeneration
      );
    }

    return scope;
  }

  #checkScope() {
    const next = this.#scope();
    const changed = !sameValues(this.scope, next);
    const restricted = !this.allowed();
    const enteringRestriction = restricted && !this.restricted;

    this.restricted = restricted;

    // Invalidate once on entry, not on every paused/dead frame.
    if (!changed && !enteringRestriction) return !restricted;

    const previousOwner = this.scope[0];
    this.scope = next;
    this.#invalidateSessionState(previousOwner);

    if (changed) this.panel.clearLog();
    this.#closePanel(false);

    return false;
  }

  #invalidateSessionState(previousOwner) {
    this.#cancelPending();
    this.statusRequestId = null;
    this.statusRefreshAt = 0;
    this.pendingSummonStatusRetry = false;
    this.wasSummoned = false;

    if (previousOwner != null) {
      this.feiyu.setTaskDirective?.(previousOwner, { type: 'none' });
    }

    // Unlike Stop, a lifecycle boundary must discard completed builds
    // even when the executor is idle and has no queued work.
    this.executor.stop();
    this.executor = new FeiyuTaskExecutor();

    this.serverTask = null;
    this.taskRevision = null;
    this.awaitingTaskStop = false;
    this.pendingServerGatherStop = false;
    this.lastCreditText = '';
    this.creditUntil = 0;

    this.aiEnabled = false;
    this.aiRemaining = null;
    this.aiProvider = '';
    this.feedback = '';
    this.taskSource = 'local';
    this.lastDirective = null;
    this.lastView = null;
  }

  #mode() {
    return this.mpClient.solo
      ? 'solo'
      : this.mpClient.worldMode ?? 'survival';
  }

  #multiplayer() {
    return Boolean(this.mpClient.connected && !this.mpClient.solo);
  }

  #sendTask(action, fields = {}) {
    if (
      !this.#multiplayer() ||
      typeof this.mpClient.sendFeiyuTask !== 'function'
    ) return false;

    try {
      return this.mpClient.sendFeiyuTask({
        action,
        requestId: this.#nextRequestId(),
        ...fields
      }) !== false;
    } catch {
      return false;
    }
  }

  #sendQueueControl(action, resource) {
    return this.#sendTask(
      action,
      action === 'skip' && resource !== undefined ? { resource } : {}
    );
  }

  #stopServerTask() {
    if (!this.#sendTask('stop')) return false;

    this.pendingServerGatherStop = false;
    this.awaitingTaskStop = true;
    this.serverTask = null;
    this.lastDirective = null;
    this.lastCreditText = '';
    this.creditUntil = 0;

    return true;
  }

  #credit(resource) {
    this.lastCreditText = creditText(resource);
    this.creditUntil = this.now() + CREDIT_HINT_MS;
  }

  #viewStatus() {
    const local = this.executor.getStatus();

    const status = {
      resource: null,
      queue: [],
      queueLength: 0,
      canResume: false,
      ...local
    };

    const remote = this.serverTask;

    if (!remote || !this.#multiplayer()) return status;

    const task = remote.activeTask;
    const posture = task && Object.hasOwn(SERVER_POSTURES, task.action)
      ? SERVER_POSTURES[task.action]
      : null;

    if (remote.state === 'completed' && posture) {
      return {
        ...status,
        ...posture,
        reply: remote.message || '',
        progress: { done: 0, total: 0 }
      };
    }

    if (task?.action !== 'gather') return status;

    const total = task.target ?? task.count ?? 0;
    const done = Math.min(total, Math.max(0, task.earned ?? 0));

    return {
      ...status,
      state: remote.state === 'paused' ? 'paused' : 'gathering',
      label: `采集${HARVEST_RESOURCE_NAMES[task.resource] || task.resource}`,
      reply: remote.message || '',
      activeTask: { ...task },
      resource: task.resource,
      progress: { done, total },
      queue: remote.queue.map(item => ({ ...item })),
      queueLength: remote.queue.length,
      canResume: remote.state === 'paused',
      pauseReason: remote.pauseReason ?? null
    };
  }

  #taskFailure(message = '采集指令发送失败，请稍后重试。') {
    this.feedback = message;
    this.panel.appendMessage('feiyu', message, { source: 'local' });
    this.#render();

    return { ok: false, accepted: 0, rejected: 1, reply: message };
  }

  #previewServerBatch(tasks, replace, reply) {
    // An append must not replace authoritative progress or simulate
    // the effects of intervening controls before the server syncs.
    if (!replace && this.serverTask?.activeTask?.action === 'gather') {
      this.serverTask.queue = [
        ...this.serverTask.queue,
        ...tasks
      ].slice(0, 5);
      return;
    }

    const first = tasks.find(task => task.action === 'gather') ?? tasks[0];

    // Display only: no task ID is invented and no GatherSkill runs
    // on the owner. A posture awaits authoritative completion.
    this.serverTask = {
      state: 'running',
      activeTask: first.action === 'gather'
        ? { ...first, earned: 0, target: first.count }
        : { ...first },
      queue: tasks.slice(tasks.indexOf(first) + 1),
      message: reply
    };
  }

  #enqueueServerTask(steps, reply, source) {
    // Validate the entire plan before sending even a leading control.
    if (
      steps.length < 1 ||
      steps.length > 5 ||
      steps.some(step =>
        step.action !== 'gather' &&
        !Object.hasOwn(SERVER_POSTURES, step.action) &&
        !QUEUE_CONTROLS.has(step.action)
      )
    ) {
      return this.#taskFailure('联机采集和建造、攻击请分开发送。');
    }

    this.pendingServerGatherStop = false;
    let enqueued = false;

    for (let i = 0; i < steps.length;) {
      const step = steps[i];

      if (QUEUE_CONTROLS.has(step.action)) {
        // Mixed plans must never fall back to the local V1 executor.
        if (!this.#sendQueueControl(step.action, step.resource)) {
          return this.#taskFailure();
        }

        i++;
        continue;
      }

      // Only a work batch at the very start of the plan may replace
      // existing work. A leading control operates on the old queue.
      const replace = i === 0;
      const tasks = [];

      while (i < steps.length && !QUEUE_CONTROLS.has(steps[i].action)) {
        const { action, resource, count } = steps[i++];

        tasks.push(action === 'gather'
          ? { action, resource, count }
          : { action });
      }

      if (!this.#sendTask('enqueue', { tasks, replace })) {
        return this.#taskFailure();
      }

      if (!enqueued) {
        this.#cancelWork();
        this.taskSource = source;
        this.awaitingTaskStop = false;
        this.lastCreditText = '';
        this.creditUntil = 0;
        this.lastDirective = null;
        enqueued = true;
      }

      this.#previewServerBatch(tasks, replace, reply);
    }

    if (reply) {
      this.panel.appendMessage('feiyu', reply, { source });
    }

    this.#render();

    return {
      ok: true,
      accepted: steps.length,
      rejected: 0,
      reply
    };
  }

  #control(action, resource) {
    if (
      !this.#checkScope() ||
      !(this.feiyu.own?.hp > 0) ||
      !QUEUE_CONTROLS.has(action)
    ) return false;

    if (
      resource !== undefined &&
      (action !== 'skip' || !HARVEST_RESOURCES.includes(resource))
    ) return false;

    this.#cancelPending();
    this.feedback = '';

    if (this.#multiplayer()) {
      const sent = this.#sendQueueControl(action, resource);

      if (sent) {
        // The authoritative queue may exist before its first sync.
        // Never independently advance it on the owner.
        this.#render();
        return true;
      }

      // A missing/refused transport can only fall back to existing
      // local V1 work, never to a cached or unknown server queue.
      if (
        this.serverTask ||
        this.executor.state === 'idle' ||
        this.executor.active?.action === 'gather'
      ) {
        this.#taskFailure();
        return false;
      }
    }

    const step = resource === undefined
      ? { action }
      : { action, resource };

    const outcome = this.executor.enqueuePlan({
      reply: '收到！',
      plan: [step]
    }, this.#env('local'));

    this.#syncMotion();
    this.#render();

    return outcome.ok;
  }

  pause() {
    return this.#control('pause');
  }

  resume() {
    return this.#control('resume');
  }

  skip(resource) {
    return this.#control('skip', resource);
  }

  status() {
    return this.#control('status');
  }

  receiveTaskSync(msg) {
    if (
      !msg ||
      msg.ownerKey !== this.feiyu.ownerKey ||
      !this.#multiplayer() ||
      !['idle', 'running', 'paused', 'completed'].includes(msg.state)
    ) return false;

    // An init followed immediately by task_sync may precede the first
    // animation frame of the new session.
    this.#checkScope();

    if (!this.allowed() || msg.ownerKey !== this.feiyu.ownerKey) {
      return false;
    }

    if (
      msg.hostId != null &&
      this.mpClient.hostId != null &&
      msg.hostId !== this.mpClient.hostId
    ) return false;

    if (
      Number.isSafeInteger(msg.revision) &&
      this.taskRevision !== null &&
      msg.revision < this.taskRevision
    ) return false;

    const task = msg.activeTask;
    const live = msg.state === 'running' || msg.state === 'paused';
    const stopGather = this.pendingServerGatherStop &&
      live && hasServerGather(msg);

    if (live && !stopGather && !validServerGather(task)) return false;

    if (this.awaitingTaskStop && msg.state !== 'idle') {
      return false;
    }

    if (Number.isSafeInteger(msg.revision)) {
      this.taskRevision = msg.revision;
    }

    if (stopGather) {
      // Discovery completed after an explicit close. Do not install
      // the snapshot or cancel unrelated local V1 work.
      if (!this.#stopServerTask()) {
        this.#taskFailure();
        return false;
      }

      this.#render();
      return true;
    }

    // An idle/completed discovery also resolves the pending close.
    this.pendingServerGatherStop = false;

    const previous = this.serverTask;
    const message = typeof msg.message === 'string'
      ? msg.message.slice(0, 512)
      : '';

    if (
      msg.state === 'idle' ||
      (
        msg.state === 'completed' &&
        !Object.hasOwn(SERVER_POSTURES, task?.action)
      )
    ) {
      this.awaitingTaskStop = false;
      this.serverTask = null;

      if (previous && this.executor.state === 'idle') {
        this.executor.stop(message);
      }

      this.lastDirective = null;
    } else {
      const activeTask = { ...task };

      if (activeTask.action === 'gather') {
        const prior = previous?.activeTask;
        const oldEarned = prior?.taskId != null &&
          prior.taskId === activeTask.taskId
          ? prior.earned ?? 0
          : 0;

        activeTask.target ??= activeTask.count;
        activeTask.earned = Math.min(
          activeTask.target,
          Math.max(
            0,
            oldEarned,
            Number.isSafeInteger(activeTask.earned)
              ? activeTask.earned
              : 0
          )
        );
      }

      const queue = Array.isArray(msg.queue)
        ? msg.queue
            .filter(item =>
              item &&
              typeof item === 'object' &&
              (
                activeTask.taskId == null ||
                item.taskId !== activeTask.taskId
              )
            )
            .slice(0, 5)
            .map(item => ({ ...item }))
        : [];

      if (this.executor.state !== 'idle' || this.executor.active) {
        this.executor.stop();
      }

      this.serverTask = {
        state: msg.state,
        activeTask,
        queue,
        pauseReason: msg.pauseReason ?? null,
        message: message || previous?.message || ''
      };

      // Only the host runner may author the companion's motion.
      this.lastDirective = null;
    }

    if (message) {
      this.feedback = message;

      if (message !== previous?.message) {
        this.panel.appendMessage('feiyu', message, { source: 'local' });
      }
    }

    this.#render();
    return true;
  }

  receiveHarvestResult(msg, options) {
    if (
      !msg ||
      msg.ownerKey !== this.feiyu.ownerKey ||
      !this.#multiplayer() ||
      !this.#checkScope() ||
      !HARVEST_RESOURCES.includes(msg.resource)
    ) return false;

    const task = this.serverTask?.activeTask;

    if (msg.ok === true) {
      // Only mpClient knows whether reconciliation actually committed.
      // Task progress is independent of private inventory credit.
      if (options?.credited === true) this.#credit(msg.resource);

      if (
        task?.action === 'gather' &&
        task.taskId === msg.taskId &&
        task.resource === msg.resource
      ) {
        const total = task.target ?? task.count;

        if (Number.isSafeInteger(msg.earned)) {
          task.earned = Math.max(
            task.earned ?? 0,
            Math.min(total, msg.earned)
          );
        }

        if (msg.completed === true) task.earned = total;
      }
    } else if (
      task?.taskId === msg.taskId &&
      typeof msg.reason === 'string' &&
      msg.reason !== 'cooldown'
    ) {
      this.feedback = '这个方块暂时不能采集，肥鱼会继续寻找。';
    }

    this.#render();
    return true;
  }

  #friendlyFire() {
    const mp = this.mpClient;

    // Freeplay alone is NOT permission to attack teammates.
    return Boolean(mp.canDamageTeammates ?? mp.teamDamageEnabled);
  }

  #nextRequestId() {
    this.requestSequence++;
    return `fa-${Math.trunc(this.now())}-${this.requestSequence}`;
  }

  #send(payload) {
    try {
      return this.mpClient.sendFeiyuAi(payload) !== false;
    } catch {
      return false;
    }
  }

  #requestStatus() {
    if (!this.canUseOnlineAi()) return;

    const requestId = this.#nextRequestId();
    this.pendingSummonStatusRetry = false;
    this.statusRequestId = requestId;
    this.statusRefreshAt = this.now() + REQUEST_TIMEOUT_MS;

    if (!this.#send({ action: 'status', requestId })) {
      this.statusRequestId = null;
      this.statusRefreshAt = 0;
      this.aiEnabled = false;
    }
  }

  #syncSummoned() {
    const summoned = this.feiyu.own?.hp > 0;
    const appeared = summoned && !this.wasSummoned;

    this.wasSummoned = summoned;

    if (
      summoned &&
      (appeared || this.pendingSummonStatusRetry) &&
      this.panel.isOpen()
    ) {
      if (appeared && !this.serverTask) this.#sendTask('status');

      if (this.now() >= this.statusRefreshAt) {
        this.#requestStatus();
      } else if (appeared && this.statusRequestId != null) {
        // Keep the original discovery alive, but allow one retry if
        // it fails or expires after the companion has appeared.
        this.pendingSummonStatusRetry = true;
      }
    }

    return summoned;
  }

  open() {
    this.#checkScope();

    if (this.panel.isOpen()) return true;

    if (
      !this.allowed() ||
      this.player.interactionModalOpen ||
      this.player.bedRest
    ) return false;

    this.touchControls?.cancelInput?.();

    this.player.startPlaying(false);
    this.player.setInteractionModalOpen(true);
    this.ownsModal = true;

    try {
      this.panel.open();
    } catch (error) {
      this.ownsModal = false;
      this.player.setInteractionModalOpen(false);

      if (this.allowed()) this.player.startPlaying(true);
      throw error;
    }

    this.feedback = '';
    this.wasSummoned = this.feiyu.own?.hp > 0;
    this.#requestStatus();

    // Room task discovery is independent of AI access and quota.
    if (this.wasSummoned && !this.serverTask) {
      this.#sendTask('status');
    }

    this.#render();

    return true;
  }

  close(resume = true, keepGather = false) {
    const wasOpen = this.ownsModal || this.panel.isOpen();

    // Actual lifecycle transitions invalidate all work in #checkScope.
    // Within a valid scope, closing the panel must not stop V1 work.
    if (this.#checkScope()) {
      if (!resume && this.#multiplayer()) {
        if (hasServerGather(this.serverTask)) {
          if (!this.#stopServerTask()) this.#taskFailure();
        } else if (!this.serverTask && !this.awaitingTaskStop) {
          // A status response may still be in flight after invalidation.
          this.pendingServerGatherStop = true;
        }
      }

      const activeGather = this.executor.active?.action === 'gather';

      if (
        (!resume || (!keepGather && activeGather)) &&
        this.executor.cancelGathering?.(this.#env())
      ) {
        this.lastCreditText = '';
        this.creditUntil = 0;

        if (activeGather) this.#syncMotion();
      }

      this.#closePanel(resume);
    }

    return wasOpen;
  }

  #closePanel(resume) {
    if (this.panel.isOpen()) this.panel.close();

    if (this.ownsModal) {
      this.ownsModal = false;
      this.player.setInteractionModalOpen(false);

      // Releasing our lock is mandatory; resuming gameplay is not.
      if (resume && this.allowed()) {
        this.player.startPlaying(true);
      }
    }

    // The nonmodal task bubble can be visible with no open dialog.
    this.#render();
  }

  toggle() {
    return this.panel.isOpen() ? this.close(true, true) : this.open();
  }

  summon() {
    if (!this.#checkScope()) return false;

    if (this.#syncSummoned()) {
      this.feedback = '大肥鱼已经在你身边啦！';
      this.#render();
      return true;
    }

    let sent = false;

    try {
      if (typeof this.mpClient.summonFeiyu === 'function') {
        sent = this.mpClient.summonFeiyu() !== false;
      }
    } catch {
      sent = false;
    }

    const summoned = this.#syncSummoned();

    this.feedback = summoned
      ? '大肥鱼来报到啦！'
      : sent
        ? '咕噜～正在召唤大肥鱼，请稍等一下！'
        : '这里有点挤，找块空地再召唤我吧～';

    this.#render();

    return Boolean(sent || summoned);
  }

  #context() {
    const { player, feiyu, mobManager, mpClient } = this;
    const own = feiyu.own;
    const status = this.#viewStatus();

    return summarizeContext({
      player,
      playerYaw: player.yaw ?? player.camera?.rotation?.y ?? 0,
      feiyu: own
        ? {
            position: own.position,
            hp: own.hp,
            mode: own.mode,
            busy: status.state !== 'idle'
          }
        : null,
      mobs: collectTargets(mobManager.mobs, 'mob'),
      animals: collectTargets(mobManager.animals, 'animal'),
      players: collectTargets(mpClient.remotePlayersMap, 'player'),
      inventory: player.inventory,
      mode: this.#mode(),
      friendlyFire: this.#friendlyFire(),
      canUndo: status.canUndo
    });
  }

  submit(text) {
    if (!this.#checkScope()) return false;

    if (typeof text !== 'string' || text.length > 4096) {
      this.feedback = `请输入 1～${MAX_INPUT_LENGTH} 个字的指令。`;
      this.#render();
      return false;
    }

    text = text.trim();

    const length = chatLength(text);

    if (length < 1 || length > MAX_INPUT_LENGTH) {
      this.feedback = `请输入 1～${MAX_INPUT_LENGTH} 个字的指令。`;
      this.#render();
      return false;
    }

    if (!this.#syncSummoned()) {
      this.summon();

      // A network summon is asynchronous. Do not execute a command
      // against a missing companion or replay it in another session.
      if (!(this.feiyu.own?.hp > 0)) {
        const message = '咕噜～等大肥鱼游到你面前，再发一次指令吧！';

        this.panel.appendMessage('feiyu', message, { source: 'local' });
        this.feedback = message;
        this.#render();

        // Preserve the composer text for an easy retry.
        return false;
      }
    }

    // A new user command supersedes an earlier deferred close.
    this.pendingServerGatherStop = false;

    if (/^(停止|停止采集|停止当前任务)$/.test(text)) {
      this.panel.appendMessage('user', text);
      this.stop();
      return true;
    }

    const context = this.#context();
    const local = localCommand(text, context);
    const fastPath = isLocalFastPath(local);

    // New accepted commands supersede outstanding AI responses.
    // A late response must never overwrite a newer posture or undo.
    this.#cancelPending();

    this.panel.appendMessage('user', text);
    this.feedback = '';

    if (
      fastPath ||
      !this.canUseOnlineAi() ||
      !this.aiEnabled ||
      !(this.aiRemaining > 0)
    ) {
      if (
        !fastPath &&
        this.canUseOnlineAi() &&
        this.aiRemaining === 0
      ) {
        this.#fallback({ text, context, local });
      } else {
        this.#execute(local, 'local');
      }

      return true;
    }

    const requestId = this.#nextRequestId();

    const pending = {
      requestId,
      text,
      context,
      local,
      deadline: this.now() + REQUEST_TIMEOUT_MS,
      timer: null
    };

    this.pending = pending;

    pending.timer = globalThis.setTimeout(() => {
      if (this.pending !== pending) return;
      this.#timeout(pending);
    }, REQUEST_TIMEOUT_MS);

    // Node-based tests should not be kept alive by an abandoned timer.
    pending.timer?.unref?.();

    this.#render();

    const sent = this.#send({
      action: 'command',
      requestId,
      text,
      context
    });

    if (!sent && this.pending === pending) {
      this.#cancelPending();
      this.#fallback(pending);
    }

    return true;
  }

  #cancelPending() {
    const pending = this.pending;

    if (!pending) return null;

    this.pending = null;

    if (pending.timer != null) {
      globalThis.clearTimeout(pending.timer);
    }

    return pending;
  }

  #timeout(pending) {
    if (this.pending !== pending) return;

    if (!this.#checkScope()) return;

    this.#cancelPending();

    if (!(this.feiyu.own?.hp > 0)) {
      this.#cancelWork();
      this.#render();
      return;
    }

    this.#fallback(pending);
  }

  #fallback(request) {
    if (!this.allowed() || !(this.feiyu.own?.hp > 0)) return;

    this.feedback = FALLBACK_NOTE;

    this.panel.appendMessage('feiyu', FALLBACK_NOTE, {
      source: 'local'
    });

    const local = request.local ??
      localCommand(request.text, request.context);

    this.#execute(local, 'local');
  }

  #applyQuota(msg) {
    const hasEnabled = typeof msg.enabled === 'boolean';
    const hasRemaining = Number.isSafeInteger(msg.remaining) && msg.remaining >= 0;

    if (hasEnabled) this.aiEnabled = msg.enabled;
    if (hasRemaining) this.aiRemaining = msg.remaining;

    if (hasRemaining && (msg.action === 'command' || hasEnabled)) {
      this.statusRefreshAt = this.now() + STATUS_TTL_MS;
    }

    // Discovery needs a complete snapshot. Either quota field from a
    // correlated command reply supersedes an older status request.
    const authoritative = msg.action === 'status'
      ? hasEnabled && hasRemaining
      : hasEnabled || hasRemaining;

    if (authoritative) {
      this.statusRequestId = null;
      this.pendingSummonStatusRetry = false;
    }

    if (typeof msg.provider === 'string') {
      this.aiProvider = msg.provider.slice(0, 64);
    }
  }

  receive(msg) {
    if (!msg || msg.type !== 'feiyu_ai') return false;

    if (!this.#checkScope()) return false;

    if (msg.action === 'status') {
      if (!this.canUseOnlineAi()) return false;

      if (
        this.statusRequestId == null ||
        msg.requestId !== this.statusRequestId
      ) return false;

      this.statusRequestId = null;
      this.statusRefreshAt = 0;

      if (msg.error || msg.ok === false) {
        this.aiEnabled = false;
      } else {
        this.#applyQuota(msg);
      }

      this.#render();
      return true;
    }

    if (msg.action !== 'command' && msg.action !== 'error') {
      return false;
    }

    const pending = this.pending;

    if (!pending || pending.requestId !== msg.requestId) {
      return false;
    }

    if (this.now() >= pending.deadline) {
      this.#timeout(pending);
      return true;
    }

    this.#cancelPending();

    if (!(this.feiyu.own?.hp > 0)) {
      this.#cancelWork();
      this.#render();
      return false;
    }

    // The reported balance is post-debit. Zero prevents the next
    // submission, but does not reject this command's validated plan.
    this.#applyQuota(msg);

    if (
      msg.action === 'error' ||
      msg.error ||
      msg.ok === false ||
      msg.enabled === false ||
      typeof msg.reply !== 'string' ||
      !Array.isArray(msg.plan) ||
      !this.canUseOnlineAi() ||
      !this.aiEnabled
    ) {
      this.#fallback(pending);
      return true;
    }

    let result = null;

    try {
      result = validateFeiyuPlan({
        reply: msg.reply,
        plan: msg.plan
      });
    } catch {
      result = null;
    }

    if (!result) {
      this.#fallback(pending);
      return true;
    }

    this.feedback = '';
    this.#execute(result, 'ai');

    return true;
  }

  #execute(result, source) {
    const previousSource = this.taskSource;
    const actionable = result.plan.filter(step => step.action !== 'chat');

    if (
      actionable.length &&
      actionable.every(step => QUEUE_CONTROLS.has(step.action))
    ) {
      let accepted = 0;

      for (const step of actionable) {
        if (this.#control(step.action, step.resource)) accepted++;
      }

      return {
        ok: accepted > 0,
        accepted,
        rejected: actionable.length - accepted,
        reply: this.feedback
      };
    }

    if (this.#multiplayer() && actionable.length) {
      if (actionable.some(step =>
        step.action === 'gather' || QUEUE_CONTROLS.has(step.action)
      )) {
        return this.#enqueueServerTask(actionable, result.reply, source);
      }

      if (this.serverTask && !this.#stopServerTask()) {
        return this.#taskFailure();
      }
    }

    if (actionable.length) {
      this.lastCreditText = '';
      this.creditUntil = 0;
    }

    // Speech is emitted synchronously by enqueuePlan(), including
    // validated refusals, chat-only responses and posture replies.
    this.taskSource = source;

    const outcome = this.executor.enqueuePlan(
      result,
      this.#env(source)
    );

    if (
      !outcome.accepted ||
      !result.plan.some(step => step.action !== 'chat')
    ) {
      this.taskSource = previousSource;
    }

    this.#syncMotion();
    this.#render();

    return outcome;
  }

  #cancelWork() {
    const hadPending = Boolean(this.pending);
    const active = this.executor.state !== 'idle' ||
      this.executor.active ||
      this.executor.queue.length > 0;

    // Quota discovery belongs to the session, not the companion task.
    this.#cancelPending();

    if (active || hadPending) this.executor.stop();

    if (this.lastDirective !== null || active) {
      this.feiyu.setTaskDirective?.(
        this.feiyu.ownerKey,
        { type: 'none' }
      );

      this.lastDirective = null;
    }
  }

  stop() {
    if (!this.#checkScope()) return false;

    const hadWork = Boolean(
      this.pending || this.executor.state !== 'idle' || this.serverTask
    );

    // A reconnect or restriction may have cleared only our display
    // cache. The server still needs an explicit stop in that case.
    const sent = this.#stopServerTask();

    if (!sent && this.serverTask && this.#multiplayer()) {
      this.#taskFailure();
      return false;
    }

    this.#cancelWork();

    this.lastCreditText = '';
    this.creditUntil = 0;

    if (hadWork) {
      this.feedback = '已停止当前任务。';

      this.panel.appendMessage('feiyu', '收到！大肥鱼先收鳍啦～', {
        source: 'local'
      });
    }

    this.#render();
    return hadWork || sent;
  }

  undo() {
    if (!this.#checkScope() || !(this.feiyu.own?.hp > 0)) return false;

    this.#cancelPending();
    this.feedback = '';

    const result = this.executor.undoLastBuild(this.#env('local'));

    this.#syncMotion();
    this.#render();

    return result.ok;
  }

  #consumeInventory(key, count) {
    const { player, hud, touchControls } = this;
    const inventory = player.inventory;

    if (
      !inventory ||
      !Object.hasOwn(inventory, key) ||
      !Number.isSafeInteger(count) ||
      count <= 0 ||
      !Number.isSafeInteger(inventory[key]) ||
      inventory[key] < count
    ) return false;

    const before = inventory[key];
    const after = before - count;

    // The executor verifies the debit and accepts a rollback callback.
    // Notify the UI separately; do not double-debit through a second
    // inventory mutation API.
    const notify = () => {
      hud?.updateInventory?.(player.inventory);

      if (touchControls?.enabled) {
        touchControls.updateActionButtonLabel?.(player.activeSlot);
      }
    };

    if (!Reflect.set(inventory, key, after)) return false;
    if (inventory[key] !== after) return false;

    try {
      notify();
    } catch {
      // A presentation failure must not turn a committed debit into
      // an unacknowledged reservation.
    }

    return () => {
      if (
        player.inventory !== inventory ||
        inventory[key] !== after
      ) return;

      if (Reflect.set(inventory, key, before)) {
        try {
          notify();
        } catch {
          // Inventory has already been restored.
        }
      }
    };
  }

  #attackTarget(target, damage) {
    const { mobManager, player, mpClient, feiyu } = this;

    if (
      !this.allowed() ||
      !(feiyu.own?.hp > 0) ||
      !Number.isFinite(damage) ||
      damage <= 0
    ) return false;

    let entity;

    if (target.kind === 'animal') {
      entity = mobManager.animals?.get(target.id);
    } else if (target.kind === 'mob') {
      entity = mobManager.mobs?.find(mob => mob.mobId === target.id);
    } else {
      // Do not implement an unofficial player damage path. In
      // particular, a player ID must never resolve to a mob ID.
      return false;
    }

    // Reject a stale entity reference and ID reuse.
    if (!entity || entity !== target.entity) return false;

    const ownerActor = {
      id: mpClient.myId ??
        mpClient.playerId ??
        mpClient.id ??
        feiyu.ownerKey ??
        player.id,
      name: player.playerName ?? mpClient.playerName ?? player.name,
      playerName: player.playerName ?? mpClient.playerName,
      position: player.position,
      height: player.height,
      isDead: player.isDead
    };

    return mobManager.attackWithCompanion(
      entity,
      ownerActor,
      player,
      damage
    );
  }

  #env(source = this.taskSource) {
    const { player, world, feiyu, mobManager, mpClient } = this;
    const own = feiyu.own;
    const playerHeight = Number.isFinite(player.height)
      ? player.height
      : 1.8;

    return {
      world,

      feiyuPos: own?.position,
      feiyuYaw: own?.yaw,
      feiyuMode: own?.mode ?? 'peaceful',
      ownerPos: player.position,

      playerPos: player.position,
      playerHeight,
      playerYaw: player.yaw ?? player.camera?.rotation?.y ?? 0,

      mode: this.#mode(),
      friendlyFire: this.#friendlyFire(),

      // Lazy live adapters avoid scanning all entities during every
      // building frame. Attack tracking obtains fresh health values
      // after the damage provider returns.
      get mobs() {
        return collectTargets(mobManager.mobs, 'mob');
      },

      get animals() {
        return collectTargets(mobManager.animals, 'animal');
      },

      get players() {
        return collectTargets(mpClient.remotePlayersMap, 'player');
      },

      get inventory() {
        return player.inventory;
      },

      isPlayerOverlapping: (x, y, z) => {
        const pos = player.position;

        if (!validPosition(pos)) return false;

        return overlapsBlock(
          { x: pos.x, y: pos.y - playerHeight, z: pos.z },
          playerHeight,
          player.radius ?? 0.3,
          x, y, z
        );
      },

      isFeiyuOverlapping: (x, y, z) => {
        return overlapsBlock(
          feiyu.own?.position,
          1.9,
          0.55,
          x, y, z
        );
      },

      onPlaceBlock: (x, y, z, blockId, material) => {
        if (!this.allowed()) return false;

        world.addBlock(x, y, z, blockId);

        return world.getTerrainBlockId(x, y, z) === blockId;
      },

      onRemoveBlock: (x, y, z) => {
        if (!this.allowed()) return false;
        return world.removeBlock(x, y, z);
      },

      onGatherCredit: (resource, count) => {
        // Never grant local inventory for an authoritative room task.
        if (
          this.#multiplayer() ||
          !this.allowed() ||
          !HARVEST_RESOURCES.includes(resource) ||
          count !== 1
        ) return false;

        if (typeof player.addResource === 'function') {
          if (player.addResource(resource, 1) === false) return false;
        } else {
          const inventory = player.inventory;
          const before = inventory?.[resource] ?? 0;

          if (
            !inventory ||
            !Number.isSafeInteger(before) ||
            before < 0 ||
            before >= Number.MAX_SAFE_INTEGER ||
            !Reflect.set(inventory, resource, before + 1)
          ) return false;

          this.hud?.updateInventory?.(inventory);
        }

        this.#credit(resource);
        return true;
      },

      onConsumeInventory: (key, count) => {
        if (!this.allowed()) return false;
        return this.#consumeInventory(key, count);
      },

      onAttackTarget: (target, damage) => {
        return this.#attackTarget(target, damage);
      },

      onTeleportFallback: position => {
        if (
          !this.allowed() ||
          !validPosition(position) ||
          !(feiyu.own?.hp > 0) ||
          typeof feiyu.setTaskPosition !== 'function'
        ) return false;

        return feiyu.setTaskPosition(feiyu.ownerKey, position);
      },

      onSpeech: text => {
        this.panel.appendMessage('feiyu', text, { source });
      }
    };
  }

  #syncMotion() {
    const { feiyu, executor } = this;
    const ownerKey = feiyu.ownerKey;

    if (ownerKey == null) return;

    // The owner's idle V1 executor must never overwrite a directive
    // issued by HostGatherRunner, including the final posture.
    if (this.serverTask && this.#multiplayer()) return;

    let directive = executor.getMotionDirective();

    if (directive.type === 'attack') {
      // The approved executor stores the live target rather than a
      // separate position in its attack motion directive.
      const position = directive.position ?? directive.target?.position;

      if (validPosition(position)) {
        directive = {
          type: 'attack',
          position: {
            x: position.x,
            y: position.y,
            z: position.z
          }
        };
      }
    } else if (directive.type === 'move') {
      // A* advances waypoints within 0.15 units. The generic NPC
      // stopping distance of 0.6 would stall at adjacent waypoints.
      directive.stopDistance ??= 0.1;
    } else if (
      directive.type === 'none' &&
      executor.active &&
      executor.state !== 'paused'
    ) {
      // While the executor is waiting for a route/recovery, do not
      // allow legacy battle AI to wander away from the task.
      directive = { type: 'stay' };
    }

    const position = directive.position;

    const signature = [
      ownerKey,
      directive.type,
      position?.x,
      position?.y,
      position?.z,
      directive.stopDistance
    ];

    if (sameValues(signature, this.lastDirective)) return;

    this.lastDirective = signature;
    feiyu.setTaskDirective?.(ownerKey, directive);
  }

  #render() {
    if (this.lastCreditText && this.now() >= this.creditUntil) {
      this.lastCreditText = '';
      this.creditUntil = 0;
    }

    const status = this.#viewStatus();
    const summoned = this.feiyu.own?.hp > 0;
    const available = this.allowed();
    const online = this.canUseOnlineAi() && this.aiEnabled;
    const pending = Boolean(this.pending);

    const signature = [
      summoned,
      available,
      online,
      this.aiRemaining,
      this.aiProvider,
      pending,
      this.feedback,
      status.state,
      status.label,
      status.reply,
      status.progress.done,
      status.progress.total,
      status.canUndo,
      status.resource,
      status.canResume,
      status.pauseReason,
      status.activeTask?.taskId,
      status.queueLength,
      status.queueLength ? JSON.stringify(status.queue) : '',
      this.lastCreditText
    ];

    if (sameValues(this.lastView, signature)) return;

    this.lastView = signature;

    this.panel.render({
      ...status,
      summoned,
      available,
      aiEnabled: online,
      aiRemaining: this.aiRemaining,
      aiProvider: this.aiProvider,
      pending,
      feedback: this.feedback,
      lastCreditText: this.lastCreditText
    });
  }

  update(dt) {
    if (!this.#checkScope()) return;

    if (!this.#syncSummoned()) {
      this.#cancelWork();
      this.lastCreditText = '';
      this.creditUntil = 0;
      this.#render();
      return;
    }

    if (this.pending && this.now() >= this.pending.deadline) {
      this.#timeout(this.pending);
    }

    if (this.pending && !this.canUseOnlineAi()) {
      const pending = this.#cancelPending();
      this.#fallback(pending);
    }

    if (this.executor.active || this.executor.attackCooldown > 0) {
      this.executor.update(dt, this.#env());
    }

    this.#syncMotion();
    this.#render();
  }
}
