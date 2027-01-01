import { cardNode, effectLabel } from './panelView.js';
import { paintShape } from './panelArt.js';
import { baseNames } from './inventions.js';

export function liveSummary(state, room) {
  const {running,next,effects = [],progress = [],notice,encounters} = state;
  const {proposal,shared,message} = room;
  const {weather,mobs} = encounters ?? {};
  const title = proposal ? (proposal.voted ? '等待全员同意' : '邀请投票') + ' · ' + proposal.agreed + '/' + proposal.total + ' · ' + proposal.remaining + ' 秒'
    : shared ? shared.name + ' · 共享中' : running ? '工坊运行中' : '工坊动态';
  const activity = [];
  if (state.form) activity.push(state.form.label + ' · 还剩 ' + state.form.remaining + ' 秒');
  if (running && !notice) {
    for (const {card,notice:result} of state.details ?? []) {
      if (card.effect.kind === 'block' && !result)
        activity.push('放' + baseNames[card.trigger.target] + '造' + card.effect.name);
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
    <button data-act="stop-shared" class="danger">停止共享玩法</button>
    <button data-act="stop" class="danger">停用</button>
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
    const viewing = dialog.open && dialog.dataset.slot === 'status';
    if (!visible && !viewing) return;
    const summary = liveSummary(state,room);
    setText(title,summary.title);
    setText(activity,summary.activity);
    setText(result,summary.recent);
    setText(trigger,proposal ? '投票 ' + proposal.remaining + 's' : shared ? '共享中' : state.running ? '运行中' : '动态');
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
