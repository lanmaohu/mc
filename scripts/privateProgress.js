import { BlockEditOutbox, isBlockBatchId } from './multiplayer/blockEdits.js';

const QUIET_MS = 1500;
const MAX_BATCH_MS = 3500; // Leave room for the round trip and atomic write within 5 s.
const ACK_MS = 3000;
const RETRY_MS = 1000;
const ACTION_POLL_MS = 80;
const FLUSH_MS = 8000;

export function blockFence(batches) {
  const latest = new Map();
  for (const batch of batches) {
    if (!isBlockBatchId(batch)) throw Error('无效的方块批次');
    latest.set(batch.writerId, Math.max(latest.get(batch.writerId) ?? 0, batch.sequence));
  }
  return Object.fromEntries(latest);
}

function timestamp(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

// Private sessions can reconnect with their existing in-memory outbox. A
// different session must never import edits left by an older tab or device.
export function createPrivateBlockOutbox({ room, owner }) {
  const writer = Array.from(crypto.getRandomValues(new Uint8Array(16)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  const records = new Map();
  const outbox = new BlockEditOutbox({
    get length() { return records.size; },
    key: index => [...records.keys()][index],
    getItem: key => records.get(key) ?? null,
    setItem: (key, value) => records.set(key, value),
    removeItem: key => records.delete(key)
  }, 'private:' + room + ':' + owner, writer);
  outbox.markSharedWorld();
  return outbox;
}

// One instance belongs to one game. No private snapshot, ticket or save token is
// put in the offline / legacy profile stores, including on a failed write.
export class PrivateProgress {
  #session;
  #savedAt = null;
  #status;
  #dirtySince;
  #dueAt;
  #blocksChanged = false;
  #leaving = false;
  #next;
  #pending;
  #barrier;
  #failed = false;
  #positionTimer;

  constructor({ game, mpClient, player, render }) {
    this.game = game;
    this.room = game.room;
    this.owner = game.owner;
    this.mp = mpClient;
    this.player = player;
    this.render = render;
    game.flushPrivate = async () => this.flush();
  }

  get current() {
    const { game, room, owner, player, mp } = this;
    return !!room && !!owner && globalThis.mcGame === game && game.privateWorld === true &&
      !game.ended && game.room === room && game.owner === owner && player.playerName === owner &&
      (!mp.gameplayRoomKey || mp.gameplayRoomKey === room) && !mp.isProfileSaveBlocked(owner);
  }

  get ready() {
    return this.current && this.mp.connected && !!this.#session &&
      this.mp.getProfileSaveSessionToken(this.owner) === this.#session;
  }

  get busy() {
    return !!this.#pending || this.#dirtySince !== undefined || !!this.#barrier;
  }

  #show(state) {
    if (globalThis.mcGame !== this.game || this.game.room !== this.room || this.game.owner !== this.owner) return;
    if (this.#status?.state === state && this.#status.savedAt === this.#savedAt) return;
    this.#status = { state, savedAt: this.#savedAt };
    this.render(this.#status);
    globalThis.mcGame?.saveStatus?.({ ...this.#status });
  }

  accepts(msg) {
    return this.current && (msg.room ?? this.mp.gameplayRoomKey) === this.room &&
      msg.profileName === this.owner &&
      (!msg.savedProfile || msg.savedProfile.name === this.owner);
  }

  init(msg) {
    this.#stop();
    this.#session = msg.saveSession;
    // worldSavedAt can advance on another player's save, even on a mere join.
    const time = timestamp(msg.privateSavedAt);
    if (time) this.#savedAt = Math.max(this.#savedAt ?? 0, time);
    if (!this.ready) return this.disconnect();
    const pending = Array.from(this.mp.privateBlockBatches?.() ?? []).length > 0;
    if (pending || msg.privatePending || !this.#savedAt) this.changed(pending);
    else this.#show('saved');
    this.#positionTimer = setInterval(() => {
      if (!this.current) return this.#stop();
      if (this.player.isActive && !this.mp.arcade?.active) this.save();
    }, 29000);
  }

  disconnect() {
    this.#stop();
    this.#show('offline');
  }

  #stop() {
    clearTimeout(this.#next);
    clearTimeout(this.#pending?.timer);
    clearInterval(this.#positionTimer);
    this.#pending = this.#session = this.#dirtySince = this.#dueAt = undefined;
    this.#blocksChanged = this.#failed = this.#leaving = false;
    this.#finish(Error('连接已改变，请重连后重试'));
  }

  #schedule(ms) {
    clearTimeout(this.#next);
    this.#next = setTimeout(() => this.#attempt(), ms);
  }

  changed(block = false) {
    if (!this.ready || this.mp.arcade?.active) return;
    this.#blocksChanged ||= block;
    const now = Date.now();
    this.#dirtySince ??= now;
    this.#dueAt = Math.min(now + QUIET_MS, this.#dirtySince + MAX_BATCH_MS);
    if (this.#failed || this.#barrier) return;
    this.#show('saving');
    this.#schedule(Math.max(0, this.#dueAt - now));
  }

  #blocked() {
    const mp = this.mp;
    return mp.arcade?.active || mp.isBlockInventoryActionPending() || mp.isWeaponUpgradePending() ||
      mp.isDoorActionPending() || mp.guidePending;
  }

  save({ leave = false } = {}) {
    if (!this.ready || this.mp.arcade?.active) return false;
    this.#dirtySince ??= Date.now();
    this.#leaving ||= leave;
    return this.#attempt(true);
  }

  #attempt(immediate = false) {
    clearTimeout(this.#next);
    if (!this.ready) {
      this.disconnect();
      return false;
    }
    // Debounced autosaves must not keep cancelling the previous ACK deadline.
    // A forced snapshot (leave, flush, potion) can still go out immediately.
    if (!immediate && this.#pending?.timer) return false;
    const mp = this.mp;
    try {
      mp.flushPendingBlockEdits();
      if (this.#blocked()) {
        if (Date.now() - this.#dirtySince >= MAX_BATCH_MS) this.#show('failed');
        else if (!this.#failed) this.#show('saving');
        this.#schedule(ACTION_POLL_MS);
        return false;
      }
      // A new snapshot supersedes the previous one. A lost ACK alone retries
      // exactly the same sequence, never a pickup, purchase or block action.
      if (this.#dirtySince !== undefined || !this.#pending) {
        if (this.#blocksChanged && !mp.privateBlockBatches) throw Error('缺少方块确认范围');
        const snapshot = {
          ...this.player.serializeProgress(), blockFence: blockFence(mp.privateBlockBatches?.() ?? [])
        };
        // Mobile browsers can fire visibilitychange, pagehide and beforeunload
        // for a single exit. One unchanged snapshot needs only one sequence.
        const leaveKey = this.#leaving && JSON.stringify(snapshot);
        if (!leaveKey || leaveKey !== this.#pending?.leaveKey) {
          const payload = mp.prepareProfileSave({
            ...snapshot, name: this.owner, updatedAt: Date.now(),
            room: this.room, privateProgress: true, manual: true
          });
          if (payload.saveSession !== this.#session || !Number.isSafeInteger(payload.saveSequence) ||
              payload.saveSequence < 1) throw Error('保存会话已失效');
          clearTimeout(this.#pending?.timer);
          this.#pending = { payload, leaveKey };
        }
        this.#dirtySince = this.#dueAt = undefined;
        this.#blocksChanged = false;
      }
      const request = this.#pending;
      clearTimeout(request.timer);
      request.timer = setTimeout(() => this.#fail(request), ACK_MS);
      if (!this.#failed) this.#show('saving');
      let sent;
      try {
        sent = mp.sendSaveProgress(request.payload);
      } finally {
        if (this.#leaving) this.#beacon(request.payload);
        this.#leaving = false;
      }
      if (!sent && this.#pending === request) this.#fail(request);
      return !!sent;
    } catch {
      this.#fail(this.#pending);
      return false;
    }
  }

  #beacon(payload) {
    if (!this.ready || !this.game.ticket || !this.game.csrf) return;
    try {
      const blob = new Blob([JSON.stringify({
        ...payload, ticket: this.game.ticket, csrf: this.game.csrf
      })], { type: 'text/plain' });
      navigator.sendBeacon?.('/api/save-profile', blob);
    } catch { /* Only the matching WebSocket receipt can confirm this snapshot. */ }
  }

  #fail(request) {
    if (this.#pending !== request) return;
    clearTimeout(request?.timer);
    if (request) request.timer = undefined;
    this.#failed = true;
    this.#finish(Error('还没存好，请留在当前世界重试'));
    this.#show('failed');
    this.#schedule(RETRY_MS);
  }

  acknowledge(msg) {
    const request = this.#pending;
    if (!request || !this.ready || msg.type !== 'save_ack' ||
        msg.room !== this.room || msg.profileName !== this.owner ||
        msg.saveSession !== this.#session || msg.saveSequence !== request.payload.saveSequence) return;
    if (msg.ok !== true) {
      // A newer server-side inventory action may have consumed this sequence.
      if (msg.reason === 'stale') this.#dirtySince ??= Date.now();
      return this.#fail(request);
    }
    if (!timestamp(msg.savedAt) || msg.savedAt < this.#savedAt || !msg.blockFence ||
        typeof msg.blockFence !== 'object' || Array.isArray(msg.blockFence) ||
        !Object.entries(request.payload.blockFence).every(([id, seq]) => msg.blockFence[id] === seq)) return;
    clearTimeout(request.timer);
    clearTimeout(this.#next);
    this.#pending = undefined;
    this.#failed = false;
    this.#savedAt = msg.savedAt;
    if (this.#dirtySince !== undefined || (this.#barrier && this.#blocked())) {
      this.#show('saving');
      this.#dirtySince ??= Date.now();
      this.#schedule(this.#barrier ? 0 : Math.max(0, (this.#dueAt ?? 0) - Date.now()));
      return;
    }
    this.#show('saved');
    this.#finish();
  }

  #finish(error) {
    if (!this.#barrier) return;
    const { timer, resolve, reject } = this.#barrier;
    this.#barrier = undefined;
    clearTimeout(timer);
    if (error) reject(error);
    else resolve(this.#savedAt);
  }

  async flush() {
    if (!this.ready || this.mp.arcade?.active) throw Error('当前无法保存，请重连或返回世界后重试');
    if (this.#barrier) return this.#barrier.promise;
    const barrier = {};
    barrier.promise = new Promise((resolve, reject) => {
      Object.assign(barrier, { resolve, reject, timer: setTimeout(() => this.#fail(this.#pending), FLUSH_MS) });
    });
    this.#barrier = barrier;
    this.save();
    return barrier.promise;
  }
}
