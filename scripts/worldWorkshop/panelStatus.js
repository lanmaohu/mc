import { cardNode, effectLabel } from './panelView.js';
import { paintShape } from './panelArt.js';
import { baseNames } from './inventions.js';
import { toRule } from './rules.js';

const buildNames = {any:'基础建材',stone:'石头',sand:'沙子',tree:'原木',dirt:'泥土'};
const oreNames = {any:'天然矿',coalOre:'煤矿',ironOre:'铁矿',diamondOre:'钻石矿'};
const mobNames = {any:'怪',patrolZombie:'巡逻兵',boneArcher:'骨弓手',ironWarden:'铁甲亡灵'};
const effectPhrases = {
  speed:'加速',jump:'跳高',vision:'夜视',heal:'回血',
  drop:'额外掉落',spawn:'刷怪',weather:'改天气'
};

export function describeTriggerHint(card) {
  if (!card || typeof card !== 'object') return '';
  const rule = toRule(card);
  if (!rule?.trigger || !rule.effect) return '';

  const {trigger,effect,condition} = rule;
  const {kind,target,count,interval} = trigger;
  if (typeof kind !== 'string' || !kind.trim()) return '';
  if (['build','mine','kill','drink'].includes(kind) && (!Number.isInteger(count) || count <= 0)) return '';
  if (kind === 'every' && (!Number.isInteger(interval) || interval <= 0)) return '';

  const combo = effect.kind === 'combo';
  if (effect.kind === 'block' || effect.kind === 'potion' || combo) {
    if (typeof effect.name !== 'string' || !effect.name.trim()) return '';
  } else if (typeof effect.kind !== 'string' || !Object.hasOwn(effectPhrases,effect.kind)) {
    return '';
  }

  if (effect.kind === 'block') {
    if (typeof target !== 'string' || !Object.hasOwn(baseNames,target)) return '';
    return '放' + baseNames[target] + '造' + effect.name;
  }
  if (effect.kind === 'potion') return '按 F7 或点药瓶喝' + effect.name;

  const phrase = combo ? effect.name : effectPhrases[effect.kind];
  const outcome = '触发' + phrase;
  const afterCount = combo ? outcome : phrase;
  switch (kind) {
    case 'build':
      if (typeof target !== 'string' || !Object.hasOwn(buildNames,target)) return '';
      return '放 ' + count + ' 块' + buildNames[target] + afterCount;
    case 'mine':
      if (typeof target !== 'string' || !Object.hasOwn(oreNames,target)) return '';
      return '挖 ' + count + ' 块' + oreNames[target] + afterCount;
    case 'kill':
      if (typeof target !== 'string' || !Object.hasOwn(mobNames,target)) return '';
      return '击败 ' + count + ' 只' + mobNames[target] + afterCount;
    case 'drink': return combo ? '喝 ' + count + ' 瓶工坊药水' + outcome : '';
    case 'hurt': return '受伤' + outcome + (condition === 'half' ? '(半血以下)' : '');
    case 'night': return '等天黑' + outcome;
    case 'dawn': return '等天亮' + outcome;
    case 'every': return '每 ' + interval + ' 秒' + outcome;
    default: return '';
  }
}

export function triggerHints(cards, max = 2) {
  if (!Array.isArray(cards) || typeof max !== 'number' || !(max > 0)) return [];
  return [...new Set(cards.map(describeTriggerHint).filter(Boolean))].slice(0,max);
}

export function liveSummary(state, room) {
  const {running,next,effects = [],progress = [],notice,encounters} = state;
  const {proposal,shared,message} = room;
  const {weather,mobs} = encounters ?? {};
  const title = proposal ? (proposal.voted ? '等待全员同意' : '邀请投票') + ' · ' + proposal.agreed + '/' + proposal.total + ' · ' + proposal.remaining + ' 秒'
    : shared ? shared.name + ' · 共享中' : running ? '工坊运行中' : '工坊动态';
  const activity = [];
  if (state.form) activity.push(state.form.label + ' · 还剩 ' + state.form.remaining + ' 秒');
  if (running && !notice) {
    if (state.details?.length) {
      // Keep custom block recipes visible even when several rules are waiting.
      const blocks = [], others = [];
      for (const {card,notice:result} of state.details) {
        if (result) continue;
        if (card?.effect?.kind === 'block') blocks.push(card);
        else others.push(card);
      }
      activity.push(...triggerHints([...blocks,...others],3));
    } else if (state.cards?.length) {
      activity.push(...triggerHints(state.cards,2));
    }
  }
  if (weather) activity.push(({storm:'雷暴',rain:'下雨',clear:'晴天'})[weather.phase] + '还剩 ' + weather.remaining + ' 秒');
  if (mobs) activity.push('敌怪 ' + mobs + ' 只');
  for (const item of progress) activity.push(item.label + ' ' + item.count + '/' + item.total);
  for (const item of effects) activity.push(effectLabel(item) + ' ' + item.remaining + ' 秒');
  if (next != null) activity.push('下次 ' + next + ' 秒');
  return {title, activity:activity.join(' · '), recent:message || notice || ''};
}

const setText = (el,value) => {
  if (el.textContent !== value) el.textContent = value;
};

// Keep the same touch target under the player's finger while runtime snapshots arrive.
export function potionBar(root, onDrink) {
  const slots = [];
  function addSlot() {
    const button = document.createElement('button');
    button.dataset.act = 'drink';
    const key = slots.length ? 'Shift+F7' : 'F7';
    button.setAttribute('aria-keyshortcuts',key);
    button.innerHTML = '<i class="pixel-art"></i><span><b></b><small><kbd>' + key + ' · </kbd><em></em></small></span>';
    const slot = {button,icon:button.querySelector('i'),title:button.querySelector('b'),time:button.querySelector('em')};
    button.addEventListener('click', () => {
      if (!button.disabled && button.parentNode === root) onDrink(slot.index);
    });
    slots.push(slot);
    root.append(button);
    return slot;
  }
  return (potions = []) => {
    while (slots.length > potions.length) slots.pop().button.remove();
    for (const [i,potion] of potions.entries()) {
      const slot = slots[i] ?? addSlot();
      const {index,name,remaining} = potion;
      const cooling = remaining > 0;
      if (slot.index !== index) slot.button.dataset.index = slot.index = index;
      if (slot.button.disabled !== cooling) slot.button.disabled = cooling;
      if (slot.name !== name || slot.color !== potion.color || slot.shape !== potion.shape) {
        setText(slot.title,name);
        slot.button.title = name;
        paintShape(slot.icon,potion);
        Object.assign(slot,{name,color:potion.color,shape:potion.shape});
      }
      setText(slot.time,cooling ? '冷却 ' + remaining + ' 秒' : '饮用');
    }
  };
}

// A proposal belongs to a single server-issued id. UI actions never promote it to a running game.
export function createStatus({ dialog, hud, field, button, mode, onInspect, onStopShared, onVote, onStop, onDrink }) {
  let room = {}, state = {running:false}, submitted, detailsKey, roomKey;
  hud.innerHTML = `
    <button data-act="inspect">
      <strong></strong> <kbd>F8</kbd><span></span><span class="result"></span>
    </button>
    <button data-act="stop-shared" class="danger">停止全房玩法</button>
    <button data-act="stop" class="danger">关闭玩法</button>
    <div class="bottles" role="group" aria-label="工坊药水"></div>`;
  const showPotions = potionBar(hud.querySelector('.bottles'),onDrink);
  const inspect = hud.querySelector('[data-act=inspect]');
  const title = inspect.querySelector('strong');
  const activity = inspect.querySelector('span');
  const result = inspect.querySelector('.result');
  const sharedStop = hud.querySelector('[data-act=stop-shared]');
  const personalStop = hud.querySelector('[data-act=stop]');

  function vote(agree) {
    const p = room.proposal;
    if (!p || p.own || p.voted || p.remaining <= 0 || submitted === p.proposalId) return;
    submitted = p.proposalId;
    if (onVote(p.proposalId,agree) === false) submitted = null;
    renderRoom();
  }
  function stopShared() {
    if (room.shared) onStopShared(room.shared.runId);
  }
  inspect.addEventListener('click',() => onInspect());
  sharedStop.addEventListener('click',stopShared);
  personalStop.addEventListener('click',() => onStop());

  function renderRoom() {
    const {proposal:p,shared,message} = room;
    const item = p || shared;
    setText(field('message'),message || '');
    field('room').hidden = field('room-controls').hidden = !item;
    setText(field('status-title'),p ? '房间投票' : shared ? '共享玩法' : '工坊动态');
    if (!item) {
      roomKey = null;
      if (!message && !state.running) setText(field('message'),'当前没有运行中的玩法。');
      return;
    }
    const key = p ? 'p' + p.proposalId : 's' + shared.runId;
    if (roomKey !== key) {
      roomKey = key;
      field('author').textContent = item.author + (p ? ' 发起邀请' : ' 的玩法');
      field('room-name').textContent = item.name || '未命名作品';
      field('room-cards').replaceChildren(...item.cards.map(card => cardNode(card,mode(),{guest:!item.own})));
    }
    field('voting').hidden = !p;
    button('stop-shared').hidden = !shared;
    const voted = p && (p.voted || p.own || submitted === p.proposalId);
    button('agree').hidden = button('decline').hidden = !p || voted || p.remaining <= 0;
    if (!p) return;
    setText(field('tally'),'同意 ' + p.agreed + '/' + p.total);
    setText(field('time'),'剩余 ' + p.remaining + ' 秒');
    field('timer').value = p.remaining;
    setText(field('vote-hint'),(voted ? '等待全员确认。' : '全员同意才开启。') + '拒绝或超时，房间保持原样。');
  }

  function renderLive(summary = liveSummary(state,room)) {
    field('personal').hidden = !state.running && !summary.activity;
    button('stop').hidden = !state.running || room.shared?.own === true;
    if (field('personal').hidden) return;
    setText(field('live'),[summary.activity,state.notice].filter(Boolean).join(' · '));
    const key = JSON.stringify(state.details || []);
    if (detailsKey === key) return;
    detailsKey = key;
    field('details').replaceChildren(...(state.details || []).map(({card,notice}) =>
      cardNode(card,mode(),{notice:notice || '等待触发'})));
  }

  function renderHud() {
    const {proposal,shared,message} = room;
    showPotions(state.running ? state.potions : undefined);
    const visible = !!(state.running || proposal || shared || message || state.notice);
    if (hud.hidden === visible) hud.hidden = !visible;
    const trigger = button('status');
    if (trigger.hidden === visible) trigger.hidden = !visible;
    setText(trigger,proposal ? '去投票 ' + proposal.remaining + 's' : shared ? '共享中 · 查看' : state.running ? '查看运行中' : '运行状态');
    const viewing = dialog.open && dialog.dataset.slot === 'status';
    if (!visible && !viewing) return;
    const summary = liveSummary(state,room);
    setText(title,summary.title);
    setText(activity,summary.activity);
    setText(result,summary.recent);
    if (sharedStop.hidden === !!shared) sharedStop.hidden = !shared;
    const showPersonalStop = !shared && !!state.running;
    if (personalStop.hidden === showPersonalStop) personalStop.hidden = !showPersonalStop;
    if (viewing) renderLive(summary);
  }

  return {
    get room() { return room; },
    get running() { return !!state.running; },
    vote, stopShared,
    reset() {
      submitted = detailsKey = roomKey = null;
      room = {};
      state = {running:false};
      renderHud();
    },
    inspect() {
      renderRoom();
      renderLive();
    },
    update(next) {
      const changed = state.running !== next.running;
      state = next;
      if (changed && dialog.open && dialog.dataset.slot === 'status') renderRoom();
      renderHud();
    },
    roomState(next) {
      room = next || {};
      if (!room.proposal && !room.shared) roomKey = null;
      if (!room.proposal || room.proposal.proposalId !== submitted) submitted = null;
      if (dialog.open && dialog.dataset.slot === 'status') renderRoom();
      renderHud();
    },
  };
}
