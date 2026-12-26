// Match DayNightCycle's 120 s day and 30 s night. Allow packet jitter once,
// not a fresh time advance on every heartbeat. Only the active simulator may send it.
function seconds({ timeOfDay: t, dayCount }) {
  return 150 * dayCount + (t < 0.6 ? t * 200 : 120 + (t - 0.6) * 75);
}

export function resetClock(room, now = performance.now()) {
  room.heartbeat = { at: now, spare: 0.75 };
}

export function acceptHeartbeat(room, player, msg, now = performance.now()) {
  if (player.id !== room.hostId || msg.action !== 'heartbeat' ||
      !Number.isSafeInteger(msg.dayCount) || !Number.isFinite(msg.timeOfDay) ||
      msg.timeOfDay < 0 || msg.timeOfDay >= 1 || msg.dayCount < room.dayNight.dayCount) return false;
  if (!room.heartbeat) resetClock(room, now);
  const { at, spare } = room.heartbeat;
  const available = Math.max(0, now - at) / 1000 + spare;
  const advance = seconds(msg) - seconds(room.dayNight);
  if (advance < 0 || advance > available) return false;
  room.heartbeat = { at: now, spare: Math.min(0.75, available - advance) };
  return true;
}
