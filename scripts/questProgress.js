import { escortEligible } from './escortRules.js';
import { targetGuide } from './rallyView.js';

const ESCORT_DISTANCE = 8;
const HEIGHT_LIMIT = 2;
const SECONDS = 5;

const finite = value => typeof value === 'number' && Number.isFinite(value);
const nonNegative = value => finite(value) && value >= 0 ? value : 0;
const positive = value => finite(value) && value > 0;

function isPoint(value) {
  return value !== null &&
    typeof value === 'object' &&
    finite(value.x) &&
    finite(value.y) &&
    finite(value.z);
}

function waveLabel(wave) {
  return wave ? `伏击 ${wave}` : '护送中';
}

/**
 * Produce a short escort HUD hint without consulting the roster or locations
 * of any other participant.
 */
export function escortHint(position, yaw, fish) {
  if (
    !isPoint(position) ||
    !finite(yaw) ||
    !fish ||
    typeof fish !== 'object' ||
    fish.joined !== true ||
    !isPoint(fish.flag) ||
    !Number.isSafeInteger(fish.wave) ||
    fish.wave < 0
  ) return '';

  const guide = targetGuide(position, yaw, fish.flag);
  if (!guide) return '';

  const status = fish.warn === true ? '清障' :
    fish.wait === true ? '靠近' :
      waveLabel(fish.wave);
  const dx = fish.flag.x - position.x;
  const dy = fish.flag.y - position.y;
  const dz = fish.flag.z - position.z;
  const distance = Math.hypot(dx, dy, dz);

  if (distance <= ESCORT_DISTANCE) return status;

  const parts = [
    status,
    guide.turn || guide.direction,
    `${Math.ceil(distance)} 格`
  ];
  if (Math.abs(dy) > HEIGHT_LIMIT) parts.push(`${dy > 0 ? '高' : '低'} ${Math.ceil(Math.abs(dy))} 格`);
  return parts.join(' · ');
}

function displaySeconds(seconds) {
  const capped = Math.min(SECONDS, nonNegative(seconds));
  return Math.floor(capped * 100) / 100;
}

function knownStats(kind, stats) {
  if (!stats || typeof stats !== 'object') return false;
  if (!finite(stats.seconds) || stats.seconds < 0) return false;
  if (!finite(stats.kills) || stats.kills < 0) return false;
  return kind === 'escort' || (finite(stats.assists) && stats.assists >= 0);
}

/**
 * Show time progress and repeat the requirement that must still be met at the
 * finish. The counters are cumulative and are never changed here.
 */
export function contribution(kind, stats) {
  if (kind !== 'siege' && kind !== 'escort') {
    return { met: false, label: '', hint: '' };
  }

  const source = stats && typeof stats === 'object' ? stats : {};
  const timed = escortEligible({
    seconds: source.seconds,
    kills: source.kills,
    near: true
  });
  const met = kind === 'siege' ? timed || positive(source.assists) : timed;
  const noun = kind === 'siege' ? '守旗' : '陪伴';

  return {
    met,
    label: `${noun} ${displaySeconds(source.seconds)}/${SECONDS} 秒`,
    hint: met ? (kind === 'siege' ? '天亮在场' : '陪肥鱼到终点') : ''
  };
}

/**
 * Explain why a team win did not also credit this participant. Incomplete
 * counters are returned without an explanation so legacy reports are not
 * misrepresented as a failure.
 */
export function creditReason(kind, stats, present) {
  if (kind !== 'siege' && kind !== 'escort') return '';
  if (!knownStats(kind, stats)) return '';

  if (present !== true) {
    return kind === 'siege'
      ? '天亮时不在城堡内或未存活参战，不计守旗胜利。'
      : '抵达时不在肥鱼 8 格内，不计陪伴成功。';
  }
  if (contribution(kind, stats).met) return '';

  return kind === 'siege'
    ? '守旗不足 5 秒，且没有击杀或助攻。'
    : '陪伴不足 5 秒，且没有击杀伏击怪。';
}
