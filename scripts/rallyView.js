import { normalizeAngle } from './compassMath.js';

const FOV_HALF_RAD = (95 * Math.PI) / 180;
const VISIBLE_LIMIT = 1.02;
const ARRIVAL_DISTANCE = 3;
const ARRIVAL_HEIGHT = 2;
const ANONYMOUS_NAME = '匿名队友';
const ROLES = new Set(['', 'melee', 'ranged', 'supply']);
const COMPASS_DIRECTIONS = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];

const REPORT_TITLES = {
  win: '城守住了',
  loss: '旗子倒了',
  aborted: '本局中止'
};

const WIN_OUTCOMES = new Set(['win', 'won', 'victory', 'success', 'held', 'defended']);
const LOSS_OUTCOMES = new Set(['loss', 'lost', 'defeat', 'failed', 'fail']);
const ABORT_OUTCOMES = new Set(['abort', 'aborted', 'stop', 'stopped', 'cancel', 'cancelled', 'canceled']);

const REASON_DETAILS = {
  flag: '旗子耐久耗尽',
  empty: '暂时无人到场，等待已超时',
  dawn: '天亮时仍有参战者守城',
  sleep: '有人睡觉跳过了夜晚',
  manual: '手动调整了时间',
  blocked: '路线无法绕行',
  left: '参战者全部主动退出',
  restart: '世界重新载入，本局中止'
};

function isPoint(value) {
  return value !== null &&
    typeof value === 'object' &&
    Number.isFinite(value.x) &&
    Number.isFinite(value.y) &&
    Number.isFinite(value.z);
}

function directionFor(dx, dz) {
  if (dx === 0 && dz === 0) return COMPASS_DIRECTIONS[0];
  const bearing = Math.atan2(dx, -dz);
  const turns = Math.round(bearing / (Math.PI / 4));
  return COMPASS_DIRECTIONS[((turns % 8) + 8) % 8];
}

function nonNegativeInteger(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.floor(value));
}

function reportTitle(outcome, reason) {
  const normalized = typeof outcome === 'string' ? outcome.trim().toLowerCase() : '';
  if (WIN_OUTCOMES.has(normalized)) return REPORT_TITLES.win;
  if (LOSS_OUTCOMES.has(normalized)) return REPORT_TITLES.loss;
  if (ABORT_OUTCOMES.has(normalized)) return REPORT_TITLES.aborted;
  if (normalized === REPORT_TITLES.win) return REPORT_TITLES.win;
  if (normalized === REPORT_TITLES.loss) return REPORT_TITLES.loss;
  if (normalized === REPORT_TITLES.aborted) return REPORT_TITLES.aborted;
  if (!normalized && reason === 'dawn') return REPORT_TITLES.win;
  if (!normalized && reason === 'flag') return REPORT_TITLES.loss;
  return REPORT_TITLES.aborted;
}

/**
 * Produce a public roster without identity or location fields.
 *
 * A hidden or disconnected player is represented by a fresh anonymous row,
 * with no role or location that could be used to identify them.
 */
export function publicRoster(rows) {
  if (!Array.isArray(rows)) return [];
  const roster = [];

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    if (row.hidden) {
      roster.push({ name: ANONYMOUS_NAME, role: '' });
      continue;
    }

    roster.push({
      name: typeof row.name === 'string' ? row.name : '',
      role: ROLES.has(row.role) ? row.role : ''
    });
  }

  return roster;
}

// Journal scans only need the arrival test, not a compass bearing for every site.
export function hasArrived(position, target, horizontalDistance) {
  return isPoint(position) && isPoint(target) &&
    Math.abs(target.y - position.y) <= ARRIVAL_HEIGHT &&
    (horizontalDistance ?? Math.hypot(target.x - position.x, target.z - position.z)) <= ARRIVAL_DISTANCE;
}

/**
 * Describe one rally target using the compass's north = -Z coordinate system.
 */
export function targetGuide(position, yaw, target) {
  if (!isPoint(position) || !isPoint(target) || !Number.isFinite(yaw)) return null;

  const dx = target.x - position.x;
  const dz = target.z - position.z;
  const horizontalDistance = Math.hypot(dx, dz);
  const forwardAngle = Math.atan2(-Math.sin(yaw), -Math.cos(yaw));
  const targetAngle = Math.atan2(dx, dz);
  const delta = normalizeAngle(forwardAngle - targetAngle);
  const normalizedOffset = delta / FOV_HALF_RAD;
  const visible = Math.abs(normalizedOffset) <= VISIBLE_LIMIT;

  return {
    distance: Math.round(horizontalDistance),
    arrived: hasArrived(position, target, horizontalDistance),
    direction: directionFor(dx, dz),
    offset: Math.max(-1, Math.min(1, normalizedOffset)),
    visible,
    turn: visible ? '' : delta < 0 ? '向左转' : '向右转'
  };
}

/**
 * Format the participant-facing settlement without changing its counters.
 */
export function reportView(report) {
  const source = report && typeof report === 'object' ? report : {};
  const reason = typeof source.reason === 'string'
    ? source.reason.trim().toLowerCase()
    : '';

  return {
    title: reportTitle(source.outcome, reason),
    detail: REASON_DETAILS[reason] ?? '本局已结束',
    kills: nonNegativeInteger(source.kills),
    assists: nonNegativeInteger(source.assists),
    guardSec: nonNegativeInteger(source.guardSec)
  };
}
