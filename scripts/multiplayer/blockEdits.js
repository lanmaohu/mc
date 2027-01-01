export const BLOCK_EDIT_BATCH_SIZE = 512;

export function blockEditKey({ x, y, z }) {
  return `${x},${y},${z}`;
}

export function blockBatchKey({ writerId, sequence }) {
  return `${writerId}:${sequence}`;
}

export function isBlockBatchId({ writerId, sequence } = {}) {
  return typeof writerId === 'string' && /^[a-f0-9]{32}$/.test(writerId) &&
    Number.isSafeInteger(sequence) && sequence > 0;
}

export function isBlockEdit(edit) {
  return Boolean(edit) && Number.isSafeInteger(edit.x) && Number.isSafeInteger(edit.y) &&
    Number.isSafeInteger(edit.z) && Number.isSafeInteger(edit.blockId);
}

function compareBatches(left, right) {
  return left.createdAt - right.createdAt || left.writerId.localeCompare(right.writerId) ||
    left.sequence - right.sequence;
}

export class BlockEditOutbox {
  #storage;
  #prefix;
  #writerId;
  #sequence = 0;
  #createdAt = 0;
  #draft = new Map();
  #batches = new Map();
  hasSharedWorld = false;

  constructor(storage, room, writerId) {
    this.#storage = storage;
    this.#prefix = `mc_world_edits_${room}:`;
    this.#writerId = writerId;
    // Private leases reconnect in memory. Another tab or a new entry must
    // never replay this lease's unsaved edits against a newer room snapshot.
    if (!storage) return;
    try {
      const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
      const batches = [];
      for (const key of keys) {
        if (!key?.startsWith(this.#prefix) || key.endsWith(':shared')) continue;
        try {
          const batch = JSON.parse(storage.getItem(key));
          if (batch && isBlockBatchId(batch) && Number.isFinite(batch.createdAt) &&
              batch.edits?.length > 0 && batch.edits.length <= BLOCK_EDIT_BATCH_SIZE &&
              Array.isArray(batch.edits) && batch.edits.every(isBlockEdit) &&
              key === this.#prefix + blockBatchKey(batch)) batches.push(batch);
        } catch {
          // Ignore a damaged record without dropping the other pending edits.
        }
      }
      this.#batches = new Map(batches.sort(compareBatches).map((batch) => [blockBatchKey(batch), batch]));
      this.hasSharedWorld = storage.getItem(this.#prefix + 'shared') === '1';
    } catch {
      // Keep recording in memory if browser storage is unavailable.
    }
  }

  markSharedWorld() {
    this.#setSharedWorld(true);
  }

  detachWorld() {
    this.#setSharedWorld(false);
  }

  #setSharedWorld(shared) {
    this.hasSharedWorld = shared;
    try {
      this.#storage?.setItem(this.#prefix + 'shared', shared ? '1' : '0');
    } catch {
      // Keep the current world mode in memory if storage is unavailable.
    }
  }

  record(edit) {
    if (this.hasSharedWorld && isBlockEdit(edit)) this.#draft.set(blockEditKey(edit), edit);
  }

  markWorkshop(change,runId) {
    const edit = this.#draft.get(blockEditKey(change));
    if (edit && edit.blockId === change.after) edit.workshop = {
      runId, action:change.action, stock:change.stock, remaining:change.remaining
    };
  }

  seal() {
    const edits = [...this.#draft.values()];
    this.#draft.clear();
    let stored = true;
    for (let start = 0; start < edits.length; start += BLOCK_EDIT_BATCH_SIZE) {
      this.#createdAt = Math.max(this.#createdAt, Date.now());
      const batch = {
        writerId: this.#writerId,
        sequence: ++this.#sequence,
        createdAt: this.#createdAt,
        edits: edits.slice(start, start + BLOCK_EDIT_BATCH_SIZE)
      };
      const key = blockBatchKey(batch);
      this.#batches.set(key, batch);
      try {
        this.#storage?.setItem(this.#prefix + key, JSON.stringify(batch));
      } catch {
        stored = false;
      }
    }
    return stored;
  }

  batch(id) {
    return this.#batches.get(blockBatchKey(id));
  }

  batches() {
    return this.#batches.values();
  }

  pendingEdits(include) {
    const edits = new Map();
    for (const batch of this.#batches.values()) {
      for (const edit of batch.edits) {
        if (!include || include(edit)) edits.set(blockEditKey(edit), edit);
      }
    }
    for (const [key, edit] of this.#draft) {
      if (!include || include(edit)) edits.set(key, edit);
    }
    return edits;
  }

  acknowledge(batchId) {
    const key = blockBatchKey(batchId);
    if (!this.#batches.delete(key)) return false;
    try {
      this.#storage?.removeItem(this.#prefix + key);
    } catch {
      // Retrying a stored batch after reload is safe.
    }
    return true;
  }
}
