const sleepOutcomes = new Set(['sleep', 'trapped']);
const pages = new Set(['siege', 'escort', 'home', 'nature', 'arena', 'case']);
const sleepContextFields = ['owner', 'session', 'bedId', 'round', 'day', 'outcome'];
const confirmationWindowMs = 10000;

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isIdentifier = value => typeof value === 'string' && value.length > 0;

function hasSleepContext(value) {
  if (!isRecord(value)) return false;
  for (const field of sleepContextFields) {
    if (!Object.hasOwn(value, field)) return false;
  }
  return isIdentifier(value.owner) &&
    isIdentifier(value.session) &&
    isIdentifier(value.bedId) &&
    isIdentifier(value.round) &&
    Number.isSafeInteger(value.day) &&
    value.day >= 0 &&
    sleepOutcomes.has(value.outcome);
}

export function needsSleepConfirmation(outcome, active) {
  return active === true && sleepOutcomes.has(outcome);
}

export function sameSleepContext(ticket, current, now) {
  if (!hasSleepContext(ticket) ||
      !hasSleepContext(current) ||
      !Object.hasOwn(ticket, 'issuedAt') ||
      typeof ticket.issuedAt !== 'number' ||
      !Number.isFinite(ticket.issuedAt) ||
      typeof now !== 'number' ||
      !Number.isFinite(now)) {
    return false;
  }

  const age = now - ticket.issuedAt;
  if (age < 0 || age >= confirmationWindowMs) return false;
  return sleepContextFields.every(field => ticket[field] === current[field]);
}

export function questPage(state, remembered, notice) {
  const current = isRecord(state) ? state : {};
  if (isRecord(notice) &&
      (notice.page === 'siege' || notice.page === 'escort') &&
      isIdentifier(notice.id)) {
    const result = notice.page === 'siege' ? current.report : current.trip;
    if (isRecord(result) && result.id === notice.id) return notice.page;
  }
  if (isRecord(current.escort) && current.escort.joined === true) return 'escort';
  if (current.joined === true && current.active === true) return 'siege';
  if (pages.has(remembered)) return remembered;
  return 'siege';
}
