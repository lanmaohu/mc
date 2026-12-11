const ENTER_DISTANCE = 8;
const LEAVE_DISTANCE = 10;
const OPENED_NOTICE_MS = 5000;

const CASTLE_HINTS = {
  king: { phase: 'king', text: '城堡之王还没击败' },
  dropped: { phase: 'dropped', text: '钥匙已掉落' },
  self: { phase: 'self', text: '钥匙在你的背包，去宝库开箱' },
  teammate: { phase: 'teammate', text: '队友拿到了钥匙' },
  opened: { phase: 'opened', text: '城堡宝箱已开启' }
};

export class CastleGuidance {
  #key;
  #phase;
  #inside;
  #openedUntil;

  constructor() {
    this.reset();
  }

  reset() {
    this.#key = null;
    this.#phase = null;
    this.#inside = false;
    this.#openedUntil = null;
  }

  update({ castle, position, profileKey, ready = true, now = performance.now() }) {
    if (!ready || !castle?.generated || !position) {
      this.reset();
      return null;
    }

    const key = [castle.x, castle.z, castle.baseY, profileKey].join(':');
    if (this.#key !== key) {
      this.reset();
      this.#key = key;
    }

    const distance = Math.hypot(position.x - castle.x, position.z - castle.z);
    this.#inside = distance <= (this.#inside ? LEAVE_DISTANCE : ENTER_DISTANCE);
    const previous = this.#phase;
    const holdingKey = Boolean(profileKey && castle.keyHolder === profileKey);
    if (castle.chestOpened) {
      this.#phase = 'opened';
    } else if (castle.keyHolder) {
      this.#phase = holdingKey ? 'self' : 'teammate';
    } else if (castle.keyDrop) {
      this.#phase = 'dropped';
    } else {
      this.#phase = castle.kingDead ? null : 'king';
    }

    if (!this.#inside && !holdingKey) {
      this.#openedUntil = null;
      return null;
    }
    if (this.#phase === 'opened') {
      if (previous && previous !== 'opened') this.#openedUntil = now + OPENED_NOTICE_MS;
      if (this.#openedUntil === null || now >= this.#openedUntil) return null;
    } else {
      this.#openedUntil = null;
    }
    return CASTLE_HINTS[this.#phase] ?? null;
  }
}
