const MIN_DAY_SECONDS = 75;
const MIN_ROUTE_LENGTH = 36;
const MAX_ROUTE_LENGTH = 48;
const BLOCKED_WARNING_SECONDS = 5;
const BLOCKED_ABORT_SECONDS = 12;
const DISCONNECT_GRACE_SECONDS = 15;
const ESCORT_TIME_LIMIT_SECONDS = 60;

export function escortStartError({
  won = false,
  distance = Number.POSITIVE_INFINITY,
  secondsLeft = 0,
  active = false,
  night = false,
  cooldown = 0,
  length = 0
} = {}) {
  if (won !== true) return '尚未取得守城胜利';
  if (night === true) return '夜间守城期间不能发起护送';
  if (active === true) return '本房间已有进行中的护送';
  if (!Number.isFinite(distance) || distance < 0 || distance > 5) {
    return '发起者需在南门 5 格内';
  }
  if (!Number.isFinite(secondsLeft) || secondsLeft < MIN_DAY_SECONDS) {
    return '等下一个清晨';
  }
  if (!Number.isFinite(cooldown) || cooldown > 0) {
    return '护送结束后需等待 15 秒才能重试';
  }
  if (
    !Number.isFinite(length) ||
    length < MIN_ROUTE_LENGTH ||
    length > MAX_ROUTE_LENGTH
  ) {
    return '当前地形不适合护送';
  }
  return '';
}

function copyState(state) {
  const source = state && typeof state === 'object' ? state : {};
  return {
    elapsed: Number.isFinite(source.elapsed) ? source.elapsed : 0,
    blocked: Number.isFinite(source.blocked) ? source.blocked : 0,
    disconnected: Number.isFinite(source.disconnected)
      ? source.disconnected
      : 0,
    hearts: Number.isFinite(source.hearts) ? source.hearts : 3,
    wave: Number.isFinite(source.wave) ? source.wave : 0,
    outcome:
      source.outcome === 'win' ||
      source.outcome === 'abort' ||
      source.outcome === 'loss'
        ? source.outcome
        : '',
    reason: typeof source.reason === 'string' ? source.reason : '',
    warning: source.warning === true
  };
}

function finish(state, outcome, reason) {
  state.outcome = outcome;
  state.reason = reason;
  state.warning = false;
  return state;
}

export function escortStep(state, input = {}) {
  const next = copyState(state);
  if (next.outcome !== '') return next;

  const dt =
    Number.isFinite(input.dt) && input.dt > 0 ? input.dt : 0;
  const progress =
    Number.isFinite(input.progress) ? input.progress : 0;
  const arrivals =
    Number.isFinite(input.arrivals) && input.arrivals > 0
      ? Math.floor(input.arrivals)
      : 0;

  next.elapsed += dt;

  const dueWave = progress >= 2 / 3 ? 2 : progress >= 1 / 3 ? 1 : 0;
  next.wave = Math.max(next.wave, dueWave);

  next.hearts = Math.max(0, next.hearts - arrivals);

  next.blocked = input.blocked === true ? Math.round((next.blocked + dt)*1e6)/1e6 : 0;
  next.warning =
    input.blocked === true && next.blocked >= BLOCKED_WARNING_SECONDS;

  next.disconnected =
    input.online === true ? 0 : next.disconnected + dt;

  if (next.hearts === 0) {
    return finish(next, 'loss', '肥鱼生命耗尽');
  }
  if (input.skip === true) {
    return finish(next, 'abort', '时间发生跳变');
  }
  if (input.night === true) {
    return finish(next, 'abort', '已经切换为夜间');
  }
  if (input.empty === true) {
    return finish(next, 'abort', '参与者已全部退出');
  }
  if (next.blocked >= BLOCKED_ABORT_SECONDS) {
    return finish(next, 'abort', '路线持续堵塞');
  }
  if (next.disconnected >= DISCONNECT_GRACE_SECONDS) {
    return finish(next, 'abort', '参与者掉线超过 15 秒');
  }
  if (next.elapsed >= ESCORT_TIME_LIMIT_SECONDS) {
    return finish(next, 'loss', '护送超时');
  }
  if (
    progress >= 1 &&
    input.near === true &&
    input.online === true
  ) {
    return finish(next, 'win', '护送成功');
  }

  return next;
}

export function escortEligible({
  seconds = 0,
  kills = 0,
  near = false
} = {}) {
  if (near !== true) return false;
  return (
    (Number.isFinite(seconds) && seconds >= 5) ||
    (Number.isFinite(kills) && kills > 0)
  );
}
