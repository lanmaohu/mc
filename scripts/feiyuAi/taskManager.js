import {
  HARVEST_RESOURCES,
  HARVEST_RESOURCE_NAMES,
  HARVEST_DEFAULT_COUNT,
  HARVEST_MAX_COUNT
} from './harvestRules.js';

export const MAX_QUEUE_SIZE = 5;

const ACTION_NAMES = Object.freeze({
  follow: '跟随主人',
  stay: '原地等待',
  guard: '守卫',
  attack: '战斗',
  build: '建造',
  undo_build: '撤销建造',
  chat: '聊天'
});

function copy(value) {
  return value == null ? value : structuredClone(value);
}

function normalizeTask(input) {
  if (!input || typeof input !== 'object') return null;

  if (input.action === 'gather') {
    if (!HARVEST_RESOURCES.includes(input.resource)) return null;

    const count = Number.isFinite(input.count)
      ? Math.max(1, Math.min(HARVEST_MAX_COUNT, Math.floor(input.count)))
      : HARVEST_DEFAULT_COUNT;

    return {
      action: 'gather',
      resource: input.resource,
      count,
      earned: 0,
      target: count
    };
  }

  if (!Object.hasOwn(ACTION_NAMES, input.action)) return null;

  return copy(input);
}

function describeTask(task) {
  if (task.action === 'gather') {
    const name = HARVEST_RESOURCE_NAMES[task.resource];
    return `采集${name} ${task.earned}/${task.target}`;
  }

  return ACTION_NAMES[task.action];
}

export class TaskManager {
  static MAX_QUEUE_SIZE = MAX_QUEUE_SIZE;

  #activeTask = null;
  #queue = [];
  #nextTaskId = 1;
  #completedCount = 0;

  constructor() {
    this.state = 'idle';
    this.pauseReason = null;
    this.interruptReason = null;
  }

  #setState(state, reason = null) {
    this.state = state;
    this.pauseReason = state === 'paused' ? reason : null;
    this.interruptReason = state === 'interrupted' ? reason : null;
  }

  #promoteNext() {
    this.#activeTask = this.#queue.shift() ?? null;

    if (!this.#activeTask) {
      this.#setState('idle');
    } else if (this.state === 'idle') {
      this.#setState('running');
    }

    // A queue edit must not implicitly undo a pause or interruption.
  }

  enqueue(tasks, { replace = false } = {}) {
    const inputs = Array.isArray(tasks) ? tasks : [tasks];
    const normalized = inputs.map(normalizeTask).filter(Boolean);

    // Validate and copy the entire batch before changing the active task,
    // its settled credits, the queue, or the next task ID.
    if (normalized.length === 0) {
      return {
        ok: false,
        added: 0,
        rejected: inputs.length,
        active: this.getActiveTask(),
        queueLength: this.#queue.length
      };
    }

    if (replace) this.stop();

    let added = 0;

    for (const task of normalized) {
      const occupied = this.#queue.length + (this.#activeTask ? 1 : 0);

      if (occupied >= MAX_QUEUE_SIZE) break;

      task.taskId = this.#nextTaskId++;
      this.#queue.push(task);
      added++;
    }

    if (!this.#activeTask && this.#queue.length > 0) {
      this.#promoteNext();
    }

    return {
      ok: added > 0,
      added,
      rejected: inputs.length - added,
      active: this.getActiveTask(),
      queueLength: this.#queue.length
    };
  }

  pause(reason = 'manual') {
    if (!this.#activeTask) {
      return { ok: false, message: '目前没有正在执行的任务' };
    }

    this.#setState('paused', reason);

    return {
      ok: true,
      task: this.getActiveTask(),
      message: `已暂停：${describeTask(this.#activeTask)}`
    };
  }

  resume() {
    if (
      !this.#activeTask ||
      (this.state !== 'paused' && this.state !== 'interrupted')
    ) {
      return { ok: false, message: '目前没有可以继续的任务' };
    }

    this.#setState('running');

    return {
      ok: true,
      task: this.getActiveTask(),
      message: `继续${describeTask(this.#activeTask)}`
    };
  }

  skip(resource) {
    let skipped = 0;

    if (resource !== undefined) {
      const matches = task => (
        task?.action === 'gather' && task.resource === resource
      );

      this.#queue = this.#queue.filter(task => {
        if (!matches(task)) return true;
        skipped++;
        return false;
      });

      if (matches(this.#activeTask)) {
        skipped++;
        this.#promoteNext();
      }
    } else if (this.#activeTask) {
      skipped = 1;
      this.#promoteNext();
    }

    const active = this.getActiveTask();

    return {
      ok: skipped > 0,
      skipped,
      active,
      message: skipped > 0
        ? `已跳过 ${skipped} 个任务${active ? `，接下来${describeTask(active)}` : ''}`
        : '没有找到可以跳过的任务'
    };
  }

  stop() {
    const stoppedCount = this.#queue.length + (this.#activeTask ? 1 : 0);

    this.#activeTask = null;
    this.#queue = [];
    this.#setState('idle');

    return { ok: true, stoppedCount };
  }

  interruptForThreat(reason = 'monster') {
    if (this.state !== 'running' || !this.#activeTask) {
      return { ok: false, message: '当前任务无需中断' };
    }

    this.#setState('interrupted', reason);

    return {
      ok: true,
      task: this.getActiveTask(),
      message: '发现危险，暂时中断任务'
    };
  }

  recoverFromThreat() {
    if (this.state !== 'interrupted') {
      return { ok: false, message: '没有需要自动恢复的任务' };
    }

    return this.resume();
  }

  recordGatherCredit(taskId, delta = 1) {
    const task = this.#activeTask;

    const matches = (
      task?.action === 'gather' &&
      task.taskId === taskId
    );

    const amount = Number.isFinite(delta)
      ? Math.max(0, Math.floor(delta))
      : 0;

    const increment = matches
      ? Math.min(amount, task.target - task.earned)
      : 0;

    // Credits belong to this task, not to the owner's inventory balance.
    // Late authoritative settlement is allowed while paused/interrupted.
    if (increment > 0) task.earned += increment;

    return {
      credited: increment > 0,
      completed: matches && task.earned >= task.target,
      earned: matches ? task.earned : 0,
      target: matches ? task.target : 0,
      task: matches ? copy(task) : null
    };
  }

  advance() {
    if (!this.#activeTask) return null;

    this.#completedCount++;
    this.#promoteNext();

    return this.getActiveTask();
  }

  getActiveTask() {
    return copy(this.#activeTask);
  }

  getQueue() {
    return copy(this.#queue);
  }

  getSnapshot() {
    return {
      state: this.state,
      pauseReason: this.pauseReason,
      interruptReason: this.interruptReason,
      activeTask: this.getActiveTask(),
      queue: this.getQueue(),
      queueLength: this.#queue.length,
      completedCount: this.#completedCount
    };
  }

  formatStatusText() {
    if (!this.#activeTask) return '目前空闲';

    const description = describeTask(this.#activeTask);
    const remaining = this.#queue.length > 0
      ? `，后面还有 ${this.#queue.length} 个任务`
      : '';

    if (this.state === 'paused') {
      return `已暂停：${description}${remaining}`;
    }

    if (this.state === 'interrupted') {
      return `因危险暂时中断：${description}${remaining}`;
    }

    return `正在${description}${remaining}`;
  }
}
