const PING_INTERVAL_MS = 3_000;
const PING_WINDOW_MS = 10_000;
const PING_TTL_MS = 30_000;

const PING_KINDS = new Set(['meet', 'danger', 'help', 'resource']);
const PING_PRIORITY = new Map([
  ['danger', 4],
  ['help', 3],
  ['meet', 2],
  ['resource', 1],
]);

export function pingWait(times, now) {
  if (!Array.isArray(times) || !Number.isFinite(now)) return 0;

  let latest = null;
  const active = [];

  for (const timestamp of times) {
    if (!Number.isFinite(timestamp) || timestamp > now) continue;
    if (latest === null || timestamp > latest) latest = timestamp;
    if (timestamp > now - PING_WINDOW_MS) active.push(timestamp);
  }

  active.sort((left, right) => left - right);

  let wait = latest === null ? 0 : latest + PING_INTERVAL_MS - now;

  if (active.length >= 3) {
    const thirdNewest = active[active.length - 3];
    wait = Math.max(wait, thirdNewest + PING_WINDOW_MS - now);
  }

  return Math.max(0, wait);
}

export function pingAlive(mark, now) {
  if (
    mark === null ||
    typeof mark !== 'object' ||
    !Number.isFinite(mark.at) ||
    !Number.isFinite(now) ||
    !PING_KINDS.has(mark.kind)
  ) {
    return false;
  }

  const age = now - mark.at;
  return age >= 0 && age < PING_TTL_MS;
}

export function sortPings(list) {
  if (!Array.isArray(list)) return [];

  return [...list].sort((left, right) => {
    const leftPriority = PING_PRIORITY.get(left?.kind) ?? 0;
    const rightPriority = PING_PRIORITY.get(right?.kind) ?? 0;
    if (leftPriority !== rightPriority) return rightPriority - leftPriority;

    const leftAt = Number.isFinite(left?.at) ? left.at : -Infinity;
    const rightAt = Number.isFinite(right?.at) ? right.at : -Infinity;
    return rightAt - leftAt;
  });
}
