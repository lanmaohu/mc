// Per-seat effects and statistics are recorded at the same point as the
// authoritative hit. Snapshots can be retried without recalculating deltas.
export function count(p, key, n = 1) {
  const stats = p.stats ??= {};
  stats[key] = (stats[key] ?? 0) + n;
}

export function feedback(p, kind, value, at, source) {
  if (!value) return;
  const id = p.feedbackId = (p.feedbackId ?? 0) + 1;
  const event = { id, kind, value, at };
  if (source && source !== p && [source.x, source.z, p.x, p.z].every(Number.isFinite)) {
    event.yaw = Math.atan2(p.x - source.x, p.z - source.z);
  }
  const queue = p.feedback ??= [];
  queue.push(event);
  if (queue.length > 16) queue.shift();
}

export function received(p, loss, now, source, blocked = 0) {
  if (blocked > 0) feedback(p, 'shield', blocked, now);
  if (!(loss > 0)) return;
  p.lastHurtAt=now;
  count(p, 'taken', loss);
  feedback(p, 'hurt', loss, now, source);
  if (source && source !== p && source.team && source.team !== p.team) {
    count(source, 'damage', loss);
    feedback(source, 'hit', loss, now);
  }
}

export function restored(p, amount, now, caster, limit = p.maxHp ?? 100) {
  const total = Math.max(0, Math.min(limit - p.hp, amount));
  if (total > 0) {
    p.hp += total;
    feedback(p, 'heal', total, now);
    if (caster) count(caster, 'healing', total);
  }
  return total;
}
