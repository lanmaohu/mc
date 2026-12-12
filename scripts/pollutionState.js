import { RNG } from './rng.js';
import {
  POLLUTION_DELAY_MS, POLLUTION_CHANCES, isPollutionPosition, planPollutionStep
} from './pollutionRules.js';

export const isPollutionRequestId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id);

const count = value => Number.isSafeInteger(value) && value > 0 ? value : 0;

export function readPollutionLedger(value) {
  return { placed: count(value?.placed), mined: count(value?.mined) };
}

export function pollutionLedgerDelta(value, observed) {
  return Math.max(0, value.mined - observed.mined) - Math.max(0, value.placed - observed.placed);
}

export function readPollutionState(value) {
  const jobs = Array.isArray(value?.jobs) ? value.jobs.filter(job => isPollutionRequestId(job?.id) &&
    isPollutionPosition(job.position) && Number.isSafeInteger(job.seed) && Number.isFinite(job.dueAt) &&
    Number.isInteger(job.round) && job.round >= 0 && job.round < POLLUTION_CHANCES.length) : [];
  const transactions = Array.isArray(value?.transactions) ? value.transactions.filter(item =>
    isPollutionRequestId(item?.id) && isPollutionPosition(item.position) &&
    typeof item.owner === 'string' && item.owner.length <= 16 &&
    (item.delta === 1 || item.delta === -1)) : [];
  return { jobs, transactions };
}

export function newPollutionJob(id, position, seed, now) {
  return { id, position, seed, dueAt: now + POLLUTION_DELAY_MS, templateId: null, round: 0 };
}

export function settlePollutionJob(state, job, read, now) {
  const rng = new RNG(job.seed);
  const result = planPollutionStep(job, read, () => rng.random());
  const jobs = state.jobs.filter(item => item.id !== job.id);
  if (result.next) jobs.push({
    ...result.next, id: job.id, seed: Math.floor(rng.random() * 0x100000000), dueAt: now + POLLUTION_DELAY_MS
  });
  return { state: { ...state, jobs }, edits: result.edits };
}
