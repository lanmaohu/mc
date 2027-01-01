import { chatLength } from '../chatRules.js';
import { playSelection } from './panelRemix.js';

// An example describes a new rule, even when a work is already open.
export function composeAction(view, append) {
  const active = !!view.snapshot.cards.length;
  const revise = active && !append && (view.canRevise || view.canRetry);
  const ai = revise || view.canGenerate;
  const full = active && !revise && view.snapshot.cards.length >= 5;
  const length = chatLength(view.input);
  const label = revise ? (view.canRetry ? '重试修改' : 'AI 修改 · 1 次')
    : (ai ? 'AI ' : '免费') + (active ? '添加' : '生成') + (ai ? ' · 1 次' : '');
  return {
    label, ai, revise, length, full,
    disabled:view.busy || !view.input.trim() || length > 200 || full,
    placeholder:!active ? '想玩什么？试试「天黑时夜视 20 秒」'
      : revise ? '想怎么改？可以接着说…'
      : full ? '已有 5 条，点规则旁的编辑来修改' : '再加一条规则，比如「天亮时夜视 10 秒」',
  };
}

export function playRequest({snapshot, revision}, mode, status) {
  return playSelection('draft', snapshot, { mode, running:status.running, room:status.room }, revision);
}

export function reviewText(game) {
  const hints = [];
  const has = kind => game.allowed.some(card => card.effect?.kind === kind);
  if (game.running) hints.push('将替换你正在玩的玩法。');
  if (game.blocked.length) hints.push('生存房受限的 ' + game.blocked.length + ' 条仅保留在作品中。');
  if (game.skipped.length) hints.push('未勾选的 ' + game.skipped.length + ' 条不会生效。');
  if (game.night) hints.push('入夜效果要等下次天黑。');
  if (has('block')) hints.push('自创方块会影响靠近它的所有人。');
  if (has('weather') || has('spawn')) hints.push('怪物和雷击可能造成伤害。');
  if (game.vote) hints.push('多人时需要在 20 秒内全员同意，任何人都能停止。个人效果、药水和掉落只归你。');
  if (!hints.length) hints.push('确认开始「' + game.name + '」？');
  return {
    text:hints.join(''),
    label:game.vote ? '发起确认' : game.blocked.length ? '只玩可用规则' : game.running ? '确认替换' : '确认开始',
  };
}

export function nextCover(key, index, count) {
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  const step = {ArrowLeft:-1, ArrowUp:-1, ArrowRight:1, ArrowDown:1}[key];
  return step ? (index + count + step) % count : null;
}
