import { v2Examples } from './draft.js';
import { activation } from './panelTune.js';
import { checkCards, parseLocal, restriction, toRule } from './rules.js';

export const presets = Object.freeze([
  {
    name: '跳跳石',
    text: '每放 1 块石头，跳高 50% 持续 6 秒。',
    summary: '放 1 块石头，6 秒内跳高 50%。',
  },
  {
    name: '打怪回血',
    text: '每击败 1 只怪，回复 10 点生命。',
    summary: '每打败 1 只怪，回 10 点血。',
  },
  {
    ...v2Examples[0],
    summary: '下次天黑有 20 秒雷暴，最多来 3 只巡逻兵。每打败 1 只怪回 10 点血。',
  },
].map(Object.freeze));

export function presetCards(index) {
  return parseLocal(presets[index]?.text).cards;
}

// Keep both groups for the preview. An issue blocks the whole selection.
export function playPlan(cards, { mode, running, room, partial = false }) {
  const clean = checkCards(cards);
  const { allowed, blocked, shared } = activation(clean ?? [], mode);
  const { shared: current, proposal } = room ?? {};
  let issue = '';
  if (!clean) issue = '规则无效或重复，请重新选择。';
  else if (!clean.length) issue = '请先选择至少一条规则。';
  else if (current && (current.own || shared)) issue = '请先停止共享玩法，再启用新玩法。';
  else if (proposal && (proposal.own || shared)) issue = '正在投票，请等待结果。';
  else if (blocked.length && (partial !== true || !allowed.length)) {
    issue = [...new Set(blocked.map(card => restriction(card, mode)))].join('');
  } else if (allowed.some(card => card.trigger?.kind === 'drink') && !allowed.some(card => card.effect.kind === 'potion')) {
    issue = '饮用玩法需要搭配工坊药水。请在草稿里添加并勾选一瓶药水。';
  }
  return {
    allowed, blocked, shared, issue,
    confirm: !issue && Boolean(shared || running || blocked.length),
    vote: shared && mode === 'freeplay',
    night: allowed.some(card => toRule(card).trigger.kind === 'night'),
  };
}
