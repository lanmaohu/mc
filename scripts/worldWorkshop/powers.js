import { encounterBlocked, powerDestination, safePowerPosition } from './encounterTerrain.js';

const SAMPLE_MS = 200;
const HISTORY_MS = 10_000;
const MOVE_LOCK_MS = 1_000;
const forms = { wolf: '狼', rabbit: '兔', cat: '猫' };
const refused = message => ({ ok: false, message });
const valid = (value, max) => Number.isInteger(value) && value >= 1 && value <= max;
const alive = p => !p.isDead && !p.pvpDead && Number.isFinite(p.hp) && p.hp > 0;
const located = p => [p.x, p.y, p.z].every(Number.isFinite) &&
  Math.abs(p.x) <= 1e7 && Math.abs(p.z) <= 1e7 && p.y > 0 && p.y <= 128;

export const isPower = effect => ['transform', 'teleport', 'rewind'].includes(effect.kind);

// At most one shared work can be active in a world. A visitor can have a
// private work of their own; starting/stopping it must not reset this clock.
export function createPowers({ world, getZones, getPlayers, playing, onPower, now }) {
  let runId, enabled;
  const histories = new Map();
  const transformed = new Map();
  const lockedUntil = new Map();

  function begin(id, cards) {
    const parts = cards.flatMap(c => c.effect?.effects ?? []).filter(isPower);
    if (!parts.length || id == null || id === runId) return;
    if (runId != null) stop(runId);
    runId = id;
    enabled = new Set(parts.map(e => e.kind));
    tick(now());
  }

  function endForm(player) {
    if (!transformed.delete(player.id)) return;
    onPower(player, { type: 'workshop_power', kind: 'transform', runId,
      form: null, remaining: 0, message: '变身结束，已恢复原形' });
  }

  function clear(player) {
    histories.delete(player.id);
    lockedUntil.delete(player.id);
    endForm(player);
  }

  function stop(id) {
    if (id == null || id !== runId) return;
    if (transformed.size) for (const player of getPlayers()) endForm(player);
    histories.clear();
    transformed.clear();
    lockedUntil.clear();
    enabled = runId = undefined;
  }

  // Store at most 51 samples per player. Record unsafe instants too: skipping
  // them could silently move someone to a different time after jumping.
  function sample(player, time, zones) {
    const history = histories.get(player.id) ?? [];
    if (history.length && time - history.at(-1).at < SAMPLE_MS) return;
    const { x, y, z, hp } = player;
    const position = { x, y, z };
    history.push({ at: time, hp, position: located(player) && safePowerPosition(world, zones, position)
      ? position : null });
    while (history.length > 1 && history[1].at <= time - HISTORY_MS) history.shift();
    histories.set(player.id, history);
  }

  function tick(time) {
    if (!enabled) return;
    const zones = enabled.has('rewind') && getZones();
    for (const player of getPlayers()) {
      if (!alive(player)) { clear(player); continue; }
      if (zones && playing(player)) sample(player, time, zones);
      const state = transformed.get(player.id);
      if (!state) continue;
      const remaining = Math.ceil((state.until - time) / 1000);
      if (remaining <= 0) endForm(player);
      else if (remaining !== state.remaining) {
        state.remaining = remaining;
        onPower(player, { type: 'workshop_power', kind: 'transform', runId, form: state.form, remaining });
      }
    }
  }

  function apply(effect, player, id, time) {
    const { kind, duration, form, seconds, distance } = effect;
    if (id !== runId || !enabled?.has(kind)) return refused('作品已停用');
    if (!player || !alive(player) || !playing(player)) return refused('请回到主世界后重试');
    const msg = { type: 'workshop_power', kind, runId };
    if (kind === 'transform') {
      if (!valid(duration, 30) || !Object.hasOwn(forms, form)) return refused('变身参数无效');
      transformed.set(player.id, { form, remaining: duration, until: time + duration * 1000 });
      msg.form = form;
      msg.remaining = duration;
      msg.message = '变身为' + forms[form] + ' · ' + duration + ' 秒';
      onPower(player, msg);
      return { ok: true, message: msg.message };
    }

    if (time < lockedUntil.get(player.id)) return refused('位移间隔至少 1 秒');
    const zones = getZones();
    if (!located(player) || encounterBlocked(zones, player)) return refused('请离开保护区，在安全位置重试');
    if (kind === 'teleport') {
      if (!valid(distance, 12)) return refused('传送距离无效');
      const target = powerDestination(world, zones, player, distance);
      if (!target) return refused('前方没有安全落点，请换个方向');
      msg.position = target.position;
      msg.message = '已向前传送 ' + target.distance + ' 格' + (target.distance < distance ? '，已在安全处停下' : '');
    } else {
      if (!valid(seconds, 10)) return refused('倒流时间无效');
      const target = time - seconds * 1000;
      const sample = histories.get(player.id)?.findLast(s => s.at <= target);
      if (!sample || target - sample.at > SAMPLE_MS * 2) return refused('历史不足，请活动满 ' + seconds + ' 秒再试');
      if (!sample.position || !safePowerPosition(world, zones, sample.position) ||
          encounterBlocked(zones, player, sample.position)) return refused('倒流位置已不安全，请稍后重试');
      msg.position = { ...sample.position };
      msg.health = Math.min(sample.hp, player.maxHp ?? sample.hp);
      msg.message = '已回到 ' + seconds + ' 秒前 · 生命 ' + msg.health;
    }
    if (onPower(player, msg) === false) return refused('当前无法位移，请稍后重试');
    lockedUntil.set(player.id, time + MOVE_LOCK_MS);
    return { ok: true, message: msg.message };
  }

  // A block's visitor has no personal runtime row on which to read failures.
  function enter(effect, player, id, time) {
    const result = apply(effect, player, id, time);
    if (!result.ok && id === runId && alive(player)) onPower(player, {
      type: 'workshop_power', kind: effect.kind, runId, message: result.message
    });
  }

  return { begin, apply, enter, tick, stop, clear };
}
