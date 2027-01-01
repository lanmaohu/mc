import { v2Examples } from './draft.js';
import { activation } from './panelTune.js';
import { checkCards, parseLocal, restriction, toRule } from './rules.js';

const stoneJump = '每放 1 块石头，跳高 50% 持续 6 秒。';
const killHeal = '每击败 1 只怪，回复 10 点生命。';

export const featured = Object.freeze([
  {
    id: 'jump', name: '超级跑酷', wish: '我想跨过峡谷',
    summary: '放原木跑更快，放石头跳更高',
    text: '每放 1 块原木，加速 40% 持续 6 秒。' + stoneJump,
  },
  {
    id: 'curse', name: '被诅咒的矿洞', wish: '我想挖矿时来点刺激',
    summary: '挖铁多掉矿，也会引来弓手',
    text: '每挖 3 块天然铁矿，有 100% 概率额外掉落 1 个铁矿。每挖 3 块天然铁矿，在我附近生成 1 只暗影骨弓手。' + killHeal,
  },
  {
    id: 'storm', name: '雷暴生存挑战', wish: '我想挑战最危险的夜晚',
    summary: '天一黑，冒着雷暴打巡逻兵',
    text: '入夜时夜视 20 秒。入夜时雷暴 20 秒。入夜时在我附近生成 3 只亡灵巡逻兵。',
  },
  {
    id: 'heal', name: '残血战神', wish: '我想在危急时刻反击',
    summary: '血量低时跑更快，打败怪物回血',
    text: '受伤时血量不超过一半，加速 50% 持续 5 秒。' + killHeal,
  },
  {
    id: 'mine', name: '矿工的超能力', wish: '我想在地下看清路',
    summary: '挖一块煤矿，夜视 20 秒',
    text: '每挖 1 块天然煤矿，获得 20 秒夜视。',
  },
].map(Object.freeze));

export const presets = Object.freeze([
  {
    id: 'classic-jump',
    name: '跳跳石',
    text: stoneJump,
    summary: '放 1 块石头，6 秒内跳高 50%。',
  },
  {
    id: 'classic-heal',
    name: '打怪回血',
    text: killHeal,
    summary: '每打败 1 只怪，回 10 点血。',
  },
  {
    ...v2Examples[0],
    id: 'classic-storm',
    summary: '下次天黑有 20 秒雷暴，最多来 3 只巡逻兵。每打败 1 只怪回 10 点血。',
  },
].map(Object.freeze));

export function getPlayCards(id) {
  const item = [...featured, ...presets].find(option => option.id === id);
  return parseLocal(item?.text).cards;
}

export function presetCards(index) {
  return getPlayCards(presets[index]?.id);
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
