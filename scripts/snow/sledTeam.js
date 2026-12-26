const REPLAY_WINDOW = 15000;
const choices = new Set(['same', 'swap', 'cancel']);
const votes = new Set(['same', 'swap']);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isTimestamp = value => Number.isFinite(value) && value >= 0;
const isRound = value => Number.isFinite(value) && value > 0;

export function boostSpeed(speed, hitAt, pressedAt, used = false) {
  if (!Number.isFinite(speed) || speed < 0 || speed > 23 ||
    !isTimestamp(hitAt) || !isTimestamp(pressedAt) || used !== false) {
    return null;
  }
  const timing = pressedAt - hitAt;
  if (timing < -800 || timing > 250) return null;
  return Math.min(23, speed * 1.12);
}

export function validPress(previous, seq, expectedRound, round, seat) {
  return Number.isSafeInteger(previous) && previous >= 0 &&
    Number.isSafeInteger(seq) && seq > 0 && seq > previous &&
    isRound(expectedRound) && round === expectedRound && seat === 'rear';
}

function validPoll(poll) {
  return isObject(poll) && isRound(poll.round) && isTimestamp(poll.until) &&
    (poll.front === null || votes.has(poll.front)) &&
    (poll.rear === null || votes.has(poll.rear));
}

function activePoll(poll, front, rear) {
  return { round: poll.round, until: poll.until, front, rear };
}

export function voteReplay(poll, seat, choice, round, now) {
  if (poll !== null && !validPoll(poll)) return { poll: null, decision: 'invalid' };
  if ((seat !== 'front' && seat !== 'rear') || !choices.has(choice) ||
    !isRound(round) || !isTimestamp(now)) {
    return { poll, decision: 'invalid' };
  }
  if (poll && poll.round !== round) return { poll, decision: 'invalid' };
  if (poll && now >= poll.until) return { poll: null, decision: 'cancel' };
  if (choice === 'cancel') return { poll: null, decision: 'cancel' };

  const base = poll || { round, until: now + REPLAY_WINDOW, front: null, rear: null };
  const front = seat === 'front' ? choice : base.front;
  const rear = seat === 'rear' ? choice : base.rear;
  if (front !== null && rear !== null) {
    return {
      poll: front === rear ? null : activePoll(base, front, rear),
      decision: front === rear ? front : 'conflict'
    };
  }
  return { poll: activePoll(base, front, rear), decision: 'wait' };
}
