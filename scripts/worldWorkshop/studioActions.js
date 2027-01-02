import { chatLength } from '../chatRules.js';
import { playSelection } from './panelRemix.js';

// An example describes a new rule, even when a work is already open.
export function composeAction(view, append) {
  const active = !!view.snapshot.cards.length;
  const canRevise = !!(view.canRevise || view.canRetry);
  const revise = active && !append && canRevise;
  const ai = revise || !!view.canGenerate;
  const full = active && !revise && view.snapshot.cards.length >= 5;
  const length = chatLength(view.input);

  const label = revise ? (view.canRetry ? '重试修改' : 'AI 修改（1 次）')
    : ai ? (active ? 'AI 添加（1 次）' : 'AI 生成（1 次）')
    : active ? '免费加这条' : '免费生成规则';
  const localLabel = active ? '按格式免费添加' : '按格式免费生成';
  const title = !active ? '② 或者自己写一句新规则'
    : full ? '规则已满（5/5）'
    : revise ? '继续对话改这套玩法' : '添加一条新规则';

  let hint;
  if (full) {
    hint = append && canRevise
      ? '已有 5 条规则，不能再添加；清空例句即可对话修改，或点「调参数」修改/移除。'
      : '已有 5 条规则，请先点规则旁的「调参数」修改或移除一条。';
  } else if (revise) {
    hint = '继续说怎么改会消耗 1 次；改完点上方「开始玩」才会更新生效。';
  } else if (ai) {
    hint = active
      ? '输入新规则（耗 1 次），或点旁边的免费添加按格式解析。'
      : '点主按钮让 AI 自由理解想法（耗 1 次）；也可按例句格式免费生成。';
  } else {
    hint = active
      ? '按例句格式添加一条新规则（不限次数）；点上方「开始玩」才会生效。'
      : '按例句格式写，不限次数（只生成草稿，不会立刻改动世界）。';
  }

  const placeholder = !active
    ? '想玩什么？试试「天黑时夜视 20 秒」（只生成草稿，不会立刻改动世界）'
    : revise ? '想怎么改？比如「时间改长一点」（改完点「开始玩」生效）'
    : full ? '已有 5 条规则，点规则旁的「调参数」来修改'
    : '再加一条规则，比如「天亮时夜视 10 秒」（不改动已有规则）';

  return {
    label, localLabel, title, hint, ai, revise, length, full,
    disabled:!!view.busy || !view.input.trim() || length > 200 || full,
    placeholder,
  };
}

export function startButtonLabel(game) {
  if (!game || game.issue) return '开始玩';
  if (game.vote) return '发起全房投票开始';
  if (game.blocked?.length) return '只开可用规则';
  if (game.running) return '替换并开始玩';
  if (game.confirm) return '确认并开始玩';
  return '开始玩（立即生效）';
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
