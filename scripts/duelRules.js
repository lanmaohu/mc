const INVITE_MS = 15_000;
const READY_MS = 30_000;
const COUNTDOWN_MS = 3_000;
const FIGHT_MS = 180_000;
const RESULT_MS = 15_000;
const PAUSE_MS = 10_000;

const ACTIVE_PHASES = new Set(['invite', 'ready', 'countdown', 'fight']);

function validSide(side) {
  return side === 0 || side === 1;
}

function roundAccepted(state, event, required = false) {
  if (event.round === undefined) return !required;
  return Number.isInteger(event.round) && event.round === state.round;
}

function updateState(state, patch) {
  return {
    ...state,
    ...patch,
    wins: patch.wins ? [...patch.wins] : [...state.wins],
    ready: patch.ready ? [...patch.ready] : [...state.ready],
    offline: patch.offline ? [...patch.offline] : [...state.offline],
    rematch: patch.rematch ? [...patch.rematch] : [...state.rematch],
  };
}

function closeState(state, now, patch = {}) {
  return updateState(state, {
    phase: 'closed',
    until: now,
    pause: null,
    ...patch,
  });
}

function resultState(state, winner, now) {
  return updateState(state, {
    phase: 'result',
    until: now + RESULT_MS,
    winner,
    pause: null,
  });
}

function resolveRound(state, outcome, now) {
  const wins = [...state.wins];
  let draws = state.draws;
  let winner = null;

  if (outcome.draw) {
    draws += 1;
  } else {
    wins[outcome.winner] += 1;
  }

  if (outcome.draw && draws >= 2) {
    return resultState(
      updateState(state, { wins, draws }),
      null,
      now,
    );
  }

  const winsNeeded = state.best === 1 ? 1 : 2;
  if (!outcome.draw && wins[outcome.winner] >= winsNeeded) {
    winner = outcome.winner;
    return resultState(
      updateState(state, { wins, draws }),
      winner,
      now,
    );
  }

  return updateState(state, {
    phase: 'ready',
    until: now + READY_MS,
    round: state.round + 1,
    wins,
    draws,
    ready: [false, false],
    winner: null,
    pause: null,
  });
}

export function newDuel(best, scored, now) {
  if (best !== 1 && best !== 3) {
    throw new RangeError('best must be 1 or 3');
  }
  if (!Number.isFinite(now)) {
    throw new RangeError('now must be a finite timestamp');
  }

  return {
    best,
    scored,
    phase: 'invite',
    until: now + INVITE_MS,
    round: 1,
    wins: [0, 0],
    draws: 0,
    ready: [false, false],
    offline: [false, false],
    winner: null,
    rematch: [false, false],
    pause: null,
  };
}

export function duelStep(state, event, now) {
  if (
    state === null ||
    typeof state !== 'object' ||
    event === null ||
    typeof event !== 'object' ||
    !Number.isFinite(now)
  ) {
    return state;
  }

  const settle = event.type === 'settle';
  if (!roundAccepted(state, event, settle)) return state;

  switch (event.type) {
    case 'tick': {
      if (state.phase === 'closed' || now < state.until) return state;

      if (
        state.phase === 'invite' ||
        state.phase === 'ready' ||
        state.phase === 'result'
      ) {
        return closeState(state, now);
      }

      if (state.phase === 'countdown') {
        return updateState(state, {
          phase: 'fight',
          until: state.until + FIGHT_MS,
          pause: null,
        });
      }

      if (state.phase === 'fight') {
        return resolveRound(state, { draw: true }, now);
      }

      if (state.phase === 'pause') {
        const offlineSide = state.offline[0] === true ? 0 : 1;
        return resultState(state, 1 - offlineSide, now);
      }

      return state;
    }

    case 'accept': {
      if (
        state.phase !== 'invite' ||
        event.side !== 1 ||
        now >= state.until
      ) {
        return state;
      }

      return updateState(state, {
        phase: 'ready',
        until: now + READY_MS,
        ready: [false, false],
        pause: null,
      });
    }

    case 'decline': {
      if (
        !validSide(event.side) ||
        (state.phase !== 'invite' && state.phase !== 'result') ||
        now >= state.until
      ) {
        return state;
      }
      return closeState(state, now);
    }

    case 'ready': {
      if (
        state.phase !== 'ready' ||
        !validSide(event.side) ||
        now >= state.until ||
        state.ready[event.side]
      ) {
        return state;
      }

      const ready = [...state.ready];
      ready[event.side] = true;

      if (ready[0] && ready[1]) {
        return updateState(state, {
          phase: 'countdown',
          until: now + COUNTDOWN_MS,
          ready,
        });
      }

      return updateState(state, { ready });
    }

    case 'settle': {
      if (
        state.phase !== 'fight' ||
        !validSide(event.side) ||
        now >= state.until ||
        !Array.isArray(event.dead) ||
        event.dead.length !== 2 ||
        typeof event.dead[0] !== 'boolean' ||
        typeof event.dead[1] !== 'boolean' ||
        (!event.dead[0] && !event.dead[1])
      ) {
        return state;
      }

      if (event.dead[0] && event.dead[1]) {
        return resolveRound(state, { draw: true }, now);
      }

      return resolveRound(
        state,
        { draw: false, winner: event.dead[0] ? 1 : 0 },
        now,
      );
    }

    case 'rematch': {
      if (
        state.phase !== 'result' ||
        !validSide(event.side) ||
        now >= state.until ||
        state.rematch[event.side]
      ) {
        return state;
      }

      const rematch = [...state.rematch];
      rematch[event.side] = true;

      if (!(rematch[0] && rematch[1])) {
        return updateState(state, { rematch });
      }

      return updateState(state, {
        phase: 'ready',
        until: now + READY_MS,
        round: state.round + 1,
        wins: [0, 0],
        draws: 0,
        ready: [false, false],
        offline: [false, false],
        winner: null,
        rematch: [false, false],
        pause: null,
      });
    }

    case 'leave': {
      if (
        !validSide(event.side) ||
        (!ACTIVE_PHASES.has(state.phase) && state.phase !== 'pause') ||
        now >= state.until
      ) {
        return state;
      }

      return resultState(state, 1 - event.side, now);
    }

    case 'disconnect': {
      if (!validSide(event.side)) return state;

      const offline = [...state.offline];
      offline[event.side] = true;

      if (state.phase === 'invite' || state.phase === 'result') {
        if (now >= state.until) return state;
        return closeState(state, now, { offline });
      }

      if (state.phase === 'pause') {
        if (now >= state.until || state.offline[event.side]) return state;
        if (!state.offline[1 - event.side]) return state;
        return closeState(state, now, { offline });
      }

      if (
        !ACTIVE_PHASES.has(state.phase) ||
        state.phase === 'invite' ||
        now >= state.until
      ) {
        return state;
      }

      return updateState(state, {
        phase: 'pause',
        until: now + PAUSE_MS,
        offline,
        pause: {
          phase: state.phase,
          remaining: state.until - now,
        },
      });
    }

    case 'return': {
      if (
        state.phase !== 'pause' ||
        !validSide(event.side) ||
        now >= state.until ||
        !state.offline[event.side] ||
        state.pause === null ||
        (state.pause.phase !== 'ready' &&
          state.pause.phase !== 'countdown' &&
          state.pause.phase !== 'fight')
      ) {
        return state;
      }

      const offline = [...state.offline];
      offline[event.side] = false;

      return updateState(state, {
        phase: state.pause.phase,
        until: now + state.pause.remaining,
        offline,
        pause: null,
      });
    }

    default:
      return state;
  }
}
