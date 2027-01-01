import { modeNames } from './panelView.js';
import { playPlan } from './playOptions.js';
import { parseLocal } from './rules.js';

// The home preview groups related effects. The full rules still go to playPlan.
const details = {
  jump: [
    ['放 1 块原木', '6 秒内跑快 40%'],
    ['放 1 块石头', '6 秒内跳高 50%，可以和加速一起用'],
  ],
  curse: [
    ['每挖 3 块天然铁矿', '多掉 1 个铁矿，附近来 1 只暗影骨弓手'],
    ['自己每打败 1 只怪', '回 10 点血'],
  ],
  storm: [
    ['下次天黑时', '看清黑暗中的东西 20 秒，雷暴也持续 20 秒'],
    ['同一次入夜', '附近最多出现 3 只亡灵巡逻兵'],
  ],
  heal: [
    ['受伤后血量不超过一半', '5 秒内跑快 50%'],
    ['自己每打败 1 只怪', '回 10 点血'],
  ],
  mine: [['每挖 1 块天然煤矿', '获得 20 秒夜视']],
};

const limits = {
  curse: '生存房不能额外掉落铁矿或召唤怪物。可以去掉这两项，只保留打怪回血。',
  storm: '生存房不能改变天气或召唤怪物。可以去掉雷暴和巡逻兵，只保留夜视。',
};

export function createRemixHome(root, { items, onTry, onRemix, onCreate, onMore, onClose }) {
  function node(tag, className, text) {
    const el = root.ownerDocument.createElement(tag);
    el.className = className;
    if (text) el.textContent = text;
    return el;
  }
  function button(className, label, action) {
    const el = node('button', className, label);
    el.type = 'button';
    el.addEventListener('click', () => action());
    return el;
  }

  const bar = node('div', 'wwh-bar');
  const modeLabel = node('span', 'wwh-tag wwh-live');
  const close = button('wwh-sub wwh-close', '×', onClose);
  close.setAttribute('aria-label', '关闭工坊');
  bar.append(node('strong', 'wwh-logo', 'AI 创造工坊'), modeLabel,
    node('span', 'wwh-notice', '游戏仍在继续'), button('wwh-sub', '更多', onMore), close);

  const intro = node('div', 'wwh-intro');
  intro.append(node('h2', 'wwh-title', '如果你能改变游戏规则……'),
    node('span', 'wwh-subtitle', '先选一个玩法试试，想改哪里就告诉 AI。'));

  const cards = node('div', 'wwh-cards');
  cards.setAttribute('role', 'group');
  cards.setAttribute('aria-label', '选一个玩法');
  const choices = items.map(({ id, name, text, summary, wish }, index) => {
    const el = button('wwh-card', '', () => select(id));
    el.dataset.play = id;
    const cover = node('span', 'wwh-cover');
    cover.setAttribute('aria-hidden', 'true');
    const caption = node('span', 'wwh-caption');
    const title = node('strong', 'wwh-name', name);
    const limit = node('span', 'wwh-limit');
    title.append(limit);
    caption.append(title, node('span', 'wwh-summary', summary));
    el.append(cover, caption);
    el.addEventListener('keydown', event => {
      if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[event.key];
      if (!step) return;
      event.preventDefault();
      select(choices[(index + step + choices.length) % choices.length].id);
      selected.el.focus();
    });
    cards.append(el);
    return { id, name, wish, el, limit, rules: parseLocal(text).cards };
  });

  const detail = node('div', 'wwh-detail');
  const info = node('div', 'wwh-info');
  info.setAttribute('aria-live', 'polite');
  const heading = node('div', 'wwh-heading');
  const name = node('strong', 'wwh-selected');
  const wish = node('span', 'wwh-wish');
  const scope = node('span', 'wwh-tag');
  const tags = node('div', 'wwh-tags');
  tags.append(scope, node('span', 'wwh-tag wwh-live', '试玩不扣次数'));
  heading.append(name, wish, tags);
  const rules = node('div', 'wwh-rules');
  const hint = node('div', 'wwh-hint');
  info.append(heading, rules);
  hint.setAttribute('role', 'status');
  const actions = node('div', 'wwh-actions');
  const play = button('wwh-play', '试试这个玩法', () => {
    if (!play.disabled) onTry(selected.id);
  });
  const remix = button('wwh-remix', '改成我喜欢的', () => onRemix(selected.id));
  actions.append(play, remix, button('wwh-sub', '创造我自己的玩法', onCreate));
  detail.append(info, hint, actions);
  root.classList.add('ww-remix-home');
  root.replaceChildren(bar, intro, cards, detail);

  let selected, state = { mode: 'solo' };

  // Room updates may repeat. Avoid re-announcing unchanged live regions.
  function setText(el, value) {
    if (el.textContent !== value) el.textContent = value;
  }

  function update({ mode, running, room }) {
    state = { mode, running, room };
    const { issue, shared, blocked } = playPlan(selected.rules, state);
    const restricted = mode === 'survival' && blocked.length > 0;
    setText(modeLabel, modeNames[mode] || '连接中');
    for (const choice of choices) setText(choice.limit, mode === 'survival' && limits[choice.id] ? '受限' : '');
    const area = mode === 'solo' ? '本世界' : '房间里';
    const impact = selected.id === 'storm' ? '会有雷暴和怪物' : '会出现怪物';
    setText(scope, restricted ? '生存房受限' : shared ? area + impact : '只影响你');
    const message = restricted ? limits[selected.id] || issue
      : issue || (running ? '开始前会先确认是否替换正在玩的玩法。' : '');
    setText(hint, message);
    if (issue && root.ownerDocument.activeElement === play) remix.focus();
    play.disabled = !!issue;
  }

  function select(id) {
    const next = choices.find(choice => choice.id === id);
    if (!next || next === selected) return;
    selected = next;
    for (const choice of choices) {
      choice.el.setAttribute('aria-pressed', choice === selected);
      choice.el.tabIndex = choice === selected ? 0 : -1;
    }
    name.textContent = selected.name;
    wish.textContent = selected.wish;
    rules.replaceChildren(...details[id].map(([trigger, effect]) => {
      const row = node('div', 'wwh-rule');
      row.append(node('span', 'wwh-trigger', trigger), node('span', 'wwh-arrow', '→'),
        node('span', 'wwh-effect', effect));
      return row;
    }));
    update(state);
  }

  function focus() {
    root.scrollTop = 0;
    selected.el.focus();
  }

  select('jump');
  return { update, select, focus };
}
