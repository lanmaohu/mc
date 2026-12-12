export const ASSIST_WINDOW_MS = 10_000;

// Keep only recent damage from room-confirmed players. The room, rather than
// a host connection, owns this ledger so an election cannot wipe an assist.
export class AssistLedger {
  #hits = new Map();

  record(mobId, ownerKey, now) {
    const hits = this.#hits.get(mobId)?.players ?? new Map();
    for (const [key, timestamp] of hits) {
      if (now - timestamp > ASSIST_WINDOW_MS) hits.delete(key);
    }
    hits.set(ownerKey, now);
    // Refresh the mob's position so expired buckets can be removed in order.
    this.#hits.delete(mobId);
    this.#hits.set(mobId, { updatedAt: now, players: hits });
    for (const [key, bucket] of this.#hits) {
      if (now - bucket.updatedAt <= ASSIST_WINDOW_MS) break;
      this.#hits.delete(key);
    }
  }

  settle(mobId, finisher, baseScore, now) {
    const points = this.preview(mobId, finisher, baseScore, now);
    this.#hits.delete(mobId);
    return points;
  }

  preview(mobId, finisher, baseScore, now) {
    const players = this.#hits.get(mobId)?.players;
    if (!players || !finisher) return [];
    const eligible = [...players].filter(([ownerKey, timestamp]) =>
      ownerKey !== finisher && now - timestamp <= ASSIST_WINDOW_MS
    );
    if (!eligible.length) return [];

    eligible.sort(([leftKey, leftTime], [rightKey, rightTime]) =>
      rightTime - leftTime || (leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0)
    );
    const budget = Math.floor(baseScore / 10);
    const share = Math.floor(budget / eligible.length);
    const remainder = budget % eligible.length;
    return eligible.flatMap(([ownerKey], index) => {
      const points = share + Number(index < remainder);
      return points > 0 ? [{ ownerKey, points }] : [];
    });
  }
}
