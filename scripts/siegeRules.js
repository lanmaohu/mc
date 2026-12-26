const ABSENT_GRACE_MS = 10_000;

export function canStartSiege({
  naturalNight,
  day,
  lastDay,
  present,
  routeOpen
}) {
  return naturalNight === true &&
    day !== lastDay &&
    present > 0 &&
    routeOpen === true;
}

export function startSiege(count) {
  return {
    hp: 3,
    wave: 0,
    perWave: Math.min(3, Math.max(1, count)),
    arrived: [],
    absentSince: null,
    outcome: null,
    reason: null
  };
}

function copySiege(state) {
  return {
    hp: state.hp,
    wave: state.wave,
    perWave: state.perWave,
    arrived: [...state.arrived],
    absentSince: state.absentSince,
    outcome: state.outcome,
    reason: state.reason
  };
}

function finish(next, outcome, reason) {
  next.outcome = outcome;
  next.reason = reason;
  return next;
}

export function stepSiege(state, {
  now,
  progress,
  arrivals,
  present,
  dawn,
  abort
}) {
  const next = copySiege(state);
  if (next.outcome !== null) return next;

  if (abort) return finish(next, 'abort', abort);

  const dueWave = progress < 0.3 ? 1 : progress < 0.6 ? 2 : 3;
  next.wave = Math.max(next.wave, dueWave);

  const arrived = new Set(next.arrived);
  for (const id of arrivals) {
    if (arrived.has(id)) continue;
    arrived.add(id);
    next.arrived.push(id);
    next.hp = Math.max(0, next.hp - 1);
  }
  if (next.hp === 0) return finish(next, 'loss', 'flag');

  if (present <= 0) {
    if (next.absentSince === null) next.absentSince = now;
    if (now - next.absentSince >= ABSENT_GRACE_MS) {
      return finish(next, 'abort', 'empty');
    }
  } else {
    next.absentSince = null;
  }

  if (dawn) {
    return present > 0 ?
      finish(next, 'win', 'dawn') :
      finish(next, 'abort', 'empty');
  }

  return next;
}
