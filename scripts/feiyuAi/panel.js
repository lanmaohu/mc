import { chatLength } from '../chatRules.js';
import { FEIYU_QUICK_COMMANDS, MAX_INPUT_LENGTH } from './planner.js';
import { HARVEST_RESOURCE_NAMES } from './harvestRules.js';

const MAX_LOG_MESSAGES = 20;

const GATHER_QUICK_COMMANDS = Object.freeze([
  '采 20 原木',
  '挖 20 石头',
  '挖 10 煤矿',
  '挖 10 铁矿',
  '暂停',
  '继续',
  '跳过'
]);

const QUEUE_ACTION_NAMES = Object.freeze({
  follow: '跟随主人',
  stay: '原地待命',
  guard: '守卫主人',
  attack: '攻击目标',
  build: '建造',
  undo_build: '撤回建筑',
  chat: '对话'
});

function resourceName(resource) {
  return typeof resource === 'string' &&
    Object.hasOwn(HARVEST_RESOURCE_NAMES, resource)
    ? HARVEST_RESOURCE_NAMES[resource]
    : String(resource ?? '');
}

function queueTaskText(task) {
  if (task?.action === 'gather') {
    const name = resourceName(task.resource);
    const count = task.target ?? task.count;

    return `采集${name}${Number.isSafeInteger(count) ? ` × ${count}` : ''}`;
  }

  return Object.hasOwn(QUEUE_ACTION_NAMES, task?.action)
    ? QUEUE_ACTION_NAMES[task.action]
    : '待执行任务';
}

const ACTIVATION_KEYS = new Set([
  'Enter', 'NumpadEnter', ' ', 'Space', 'Spacebar'
]);

const ISOLATED_EVENTS = [
  'pointerdown', 'pointerup', 'pointermove', 'pointercancel',
  'mousedown', 'mouseup', 'mousemove',
  'click', 'dblclick', 'auxclick', 'contextmenu',
  'wheel', 'touchstart', 'touchmove', 'touchend', 'touchcancel',
  'compositionstart', 'compositionupdate', 'compositionend'
];

function element(tag, { id, className, text, attrs } = {}) {
  const node = document.createElement(tag);

  if (id) node.id = id;
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;

  for (const [key, value] of Object.entries(attrs ?? {})) {
    node.setAttribute(key, String(value));
  }

  return node;
}

function button(action, label, callback, attrs = {}) {
  const node = element('button', {
    text: label,
    attrs: { type: 'button', 'data-act': action, ...attrs }
  });

  node.addEventListener('click', event => {
    event.stopPropagation();
    if (!node.disabled) callback?.();
  });

  return node;
}

function isolate(node, isolateKey = () => true) {
  for (const type of ISOLATED_EVENTS) {
    node.addEventListener(type, event => event.stopPropagation());
  }

  for (const type of ['keydown', 'keyup', 'keypress']) {
    node.addEventListener(type, event => {
      if (isolateKey(event)) event.stopPropagation();
    });
  }
}

function setText(node, text) {
  const next = String(text ?? '');
  if (node.textContent !== next) node.textContent = next;
}

function setHidden(node, hidden) {
  const next = Boolean(hidden);
  if (node.hidden !== next) node.hidden = next;
}

function setDisabled(node, disabled) {
  const next = Boolean(disabled);
  if (node.disabled !== next) node.disabled = next;
}

function statusText(state, pending, label, done, total) {
  if (pending) return '正在听你的指令…';

  switch (state) {
    case 'gathering':
      return `正在${label || '采集'}${total ? ` ${done}/${total}` : ''}`;
    case 'paused':
      return `已暂停 · ${label || '采集'}${total ? ` ${done}/${total}` : ''}`;
    case 'building':
      return `正在盖${label || '建筑'}${total ? ` (${done}/${total})` : ''}`;
    case 'attacking':
      return `正在${label || '攻击目标'}`;
    case 'following':
      return '正在跟随你';
    case 'guarding':
      return '正在守卫你';
    case 'staying':
      return '原地待命';
    default:
      return '等你指挥';
  }
}

export function createFeiyuAiPanel({
  onSend,
  onStop,
  onPause,
  onResume,
  onUndo,
  onSummon,
  onClose
} = {}) {
  const dialog = element('dialog', {
    id: 'feiyu-ai-panel',
    attrs: { 'aria-labelledby': 'fa-title' }
  });

  const header = element('header', { className: 'fa-header' });

  const title = element('h2', {
    id: 'fa-title',
    text: '🐟 大肥鱼 AI 指挥'
  });

  const quota = element('span', {
    id: 'fa-quota',
    text: '本地模式'
  });

  const closeButton = button('close', '×', requestClose, {
    'aria-label': '关闭肥鱼指挥'
  });

  header.append(title, quota, closeButton);

  const body = element('div', { className: 'fa-body' });

  const guide = element('section', { id: 'fa-unsummoned' });

  guide.append(
    element('p', {
      text: '还没有召唤肥鱼哦！发送指令时会自动尝试唤到你面前，也可以先点下方按钮。'
    }),
    button('summon', '一键召唤大肥鱼 (H)', onSummon)
  );

  const chips = element('div', {
    id: 'fa-chips',
    className: 'fa-chips',
    attrs: {
      role: 'group',
      'aria-label': '快捷指令'
    }
  });

  for (const command of FEIYU_QUICK_COMMANDS) {
    chips.append(
      button('quick', command.label, () => onSend?.(command.text), {
        'data-command-id': command.id,
        title: command.text
      })
    );
  }

  const gatherChips = element('div', {
    id: 'fa-gather-chips',
    className: 'fa-gather-chips',
    attrs: {
      role: 'group',
      'aria-label': '采集和队列控制'
    }
  });

  for (const command of GATHER_QUICK_COMMANDS) {
    gatherChips.append(
      button('gather-quick', command, () => onSend?.(command), {
        title: command
      })
    );
  }

  const queueRegion = element('section', {
    id: 'fa-queue',
    attrs: {
      'aria-label': '当前任务和等待队列'
    }
  });

  const queueText = element('div', {
    className: 'fa-queue-text'
  });

  const queueProgress = element('div', {
    className: 'fa-queue-progress',
    attrs: {
      role: 'progressbar',
      'aria-label': '当前采集进度',
      'aria-valuemin': '0',
      'aria-valuemax': '100'
    }
  });

  const queueFill = element('i', { className: 'fa-queue-fill' });
  queueProgress.append(queueFill);
  queueRegion.append(queueText, queueProgress);
  queueRegion.hidden = true;

  const log = element('div', {
    id: 'fa-log',
    attrs: {
      role: 'log',
      'aria-live': 'polite',
      'aria-relevant': 'additions',
      'aria-label': '肥鱼对话记录',
      tabindex: '0'
    }
  });

  body.append(guide, chips, gatherChips, queueRegion, log);

  const composer = element('div', { className: 'fa-composer' });

  const input = element('textarea', {
    id: 'fa-input',
    attrs: {
      rows: '2',
      maxlength: '256',
      spellcheck: 'false',
      autocomplete: 'off',
      'aria-label': '给大肥鱼的指令',
      'aria-describedby': 'fa-count',
      placeholder: '跟大肥鱼说一句话（如：在我面前搭一座石头高塔）'
    }
  });

  const sendGroup = element('div', { className: 'fa-send-group' });

  const count = element('span', {
    id: 'fa-count',
    text: `0/${MAX_INPUT_LENGTH}`
  });

  const send = button('send', '发送', submitInput);
  send.disabled = true;

  sendGroup.append(count, send);
  composer.append(input, sendGroup);

  const footer = element('footer', { className: 'fa-footer' });

  const stop = button('stop', '停止当前任务', onStop);
  const undo = button('undo', '撤回建筑', onUndo);

  const feedback = element('div', {
    id: 'fa-feedback',
    attrs: {
      role: 'status',
      'aria-live': 'polite'
    }
  });

  footer.append(stop, undo, feedback);
  dialog.append(header, body, composer, footer);

  const bubble = element('aside', {
    id: 'feiyu-ai-bubble',
    attrs: { 'aria-label': '大肥鱼任务状态' }
  });

  bubble.hidden = true;

  const bubbleHeader = element('div', { className: 'fa-bubble-header' });

  const bubbleTitle = element('strong', {
    text: '🐟 大肥鱼'
  });

  const bubbleStatus = element('span', {
    id: 'fa-bubble-status'
  });

  bubbleHeader.append(bubbleTitle, bubbleStatus);

  const bubbleReply = element('p', {
    id: 'fa-bubble-reply'
  });

  const bar = element('div', {
    className: 'fa-bar',
    attrs: {
      role: 'progressbar',
      'aria-label': '任务进度',
      'aria-valuemin': '0',
      'aria-valuemax': '100'
    }
  });

  const fill = element('i');
  bar.append(fill);

  // Keep the V1 build progress element unchanged.
  const gatherProgress = element('div', {
    className: 'fa-bubble-progress',
    attrs: {
      role: 'progressbar',
      'aria-label': '采集进度',
      'aria-valuemin': '0',
      'aria-valuemax': '100'
    }
  });

  const gatherFill = element('i', {
    className: 'fa-bubble-fill'
  });

  gatherProgress.append(gatherFill);
  gatherProgress.hidden = true;

  const bubbleCredit = element('p', {
    id: 'fa-bubble-credit',
    className: 'fa-bubble-credit'
  });

  bubbleCredit.hidden = true;

  const bubbleActions = element('div', {
    className: 'fa-bubble-actions'
  });

  const bubbleUndo = button('bubble-undo', '撤回', onUndo);
  const bubbleStop = button('bubble-stop', '停止', onStop);
  const bubblePause = button('bubble-pause', '暂停', onPause);
  const bubbleResume = button('bubble-resume', '继续', onResume);

  bubbleUndo.hidden = true;
  bubbleStop.hidden = true;
  bubblePause.hidden = true;
  bubbleResume.hidden = true;

  bubbleActions.append(
    bubbleUndo,
    bubblePause,
    bubbleResume,
    bubbleStop
  );

  bubble.append(
    bubbleHeader,
    bubbleReply,
    bar,
    gatherProgress,
    bubbleCredit,
    bubbleActions
  );

  isolate(dialog);

  // While the dialog is modal, isolate all keyboard input. Otherwise
  // a focused bubble button should consume only its activation keys.
  isolate(bubble, event =>
    isOpen() ||
    ACTIVATION_KEYS.has(event.key) ||
    ACTIVATION_KEYS.has(event.code)
  );

  document.body.append(dialog, bubble);

  const win = document.defaultView ?? globalThis.window;
  const viewport = win?.visualViewport;

  let composing = false;
  let imeKey = false;
  let previousProgress = -1;
  let previousGatherProgress = -1;
  let previousFeedback = '';

  function isOpen() {
    return dialog.hasAttribute('open');
  }

  function fitViewport() {
    const height = viewport?.height ?? win?.innerHeight ?? 800;
    const offset = viewport?.offsetTop ?? 0;

    dialog.style.setProperty('--fa-vh', `${Math.floor(height)}px`);
    dialog.style.setProperty('--fa-top', `${Math.floor(offset)}px`);
    dialog.classList.toggle('short', height <= 540);
  }

  function updateCount() {
    const length = chatLength(input.value ?? '');
    const invalid = length > MAX_INPUT_LENGTH;

    setText(count, `${length}/${MAX_INPUT_LENGTH}`);
    count.classList.toggle('over', invalid);

    input.setAttribute('aria-invalid', String(invalid));
    setDisabled(send, composing || invalid || length < 1);
  }

  function submitInput() {
    if (composing || imeKey) return;

    const text = (input.value ?? '').trim();
    const length = chatLength(text);

    if (length < 1 || length > MAX_INPUT_LENGTH) {
      updateCount();
      return;
    }

    if (onSend?.(text) === false) return;

    input.value = '';
    updateCount();
    input.focus?.({ preventScroll: true });
  }

  function requestClose() {
    onClose?.();

    // Also support a standalone panel without a controller callback.
    if (isOpen()) close();
  }

  input.addEventListener('input', updateCount);

  input.addEventListener('compositionstart', () => {
    composing = true;
    updateCount();
  });

  input.addEventListener('compositionend', () => {
    composing = false;
    imeKey = false;
    updateCount();
  });

  dialog.addEventListener('keydown', event => {
    imeKey = Boolean(event.isComposing || event.keyCode === 229);

    if (composing || imeKey) return;

    if (event.key === 'Escape') {
      event.preventDefault();
      if (!event.repeat) requestClose();
      return;
    }

    if (
      event.code === 'F6' &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      event.preventDefault();
      if (!event.repeat) requestClose();
      return;
    }

    if (
      event.target === input &&
      event.key === 'Enter' &&
      !event.shiftKey
    ) {
      event.preventDefault();
      if (!event.repeat) submitInput();
    }
  });

  dialog.addEventListener('keyup', () => {
    imeKey = false;
  });

  // Native dialog cancellation must not bypass the IME guard or
  // leave the player's interaction-modal lock behind.
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    event.stopPropagation();

    if (!composing && !imeKey) requestClose();
  });

  function open() {
    if (isOpen()) return;

    composing = false;
    imeKey = false;

    fitViewport();

    if (typeof dialog.showModal === 'function') {
      dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }

    viewport?.addEventListener?.('resize', fitViewport);
    viewport?.addEventListener?.('scroll', fitViewport);
    win?.addEventListener?.('resize', fitViewport);

    updateCount();
    log.scrollTop = log.scrollHeight;

    // Avoid opening the soft keyboard before a touch user can choose
    // one of the quick commands.
    if (!win?.matchMedia?.('(pointer: coarse)').matches) {
      input.focus?.({ preventScroll: true });
    }
  }

  function close() {
    if (!isOpen()) return;

    composing = false;
    imeKey = false;

    viewport?.removeEventListener?.('resize', fitViewport);
    viewport?.removeEventListener?.('scroll', fitViewport);
    win?.removeEventListener?.('resize', fitViewport);

    if (typeof dialog.close === 'function') {
      dialog.close();
    } else {
      dialog.removeAttribute('open');
    }
  }

  function appendMessage(role, text, meta = {}) {
    if (typeof text !== 'string' || !text) return;

    const user = role === 'user' || role === 'player';
    const online = !user && (role === 'ai' || meta.source === 'ai');

    const row = element('div', {
      className: `fa-message ${user ? 'fa-user' : online ? 'fa-ai' : 'fa-local'}`
    });

    const sender = element('strong', {
      text: user ? '你' : online ? '大肥鱼 · AI' : '大肥鱼 · 本地'
    });

    const content = element('span', { text });

    row.append(sender, content);
    log.append(row);

    while (log.children.length > MAX_LOG_MESSAGES) {
      log.firstElementChild.remove();
    }

    log.scrollTop = log.scrollHeight;
  }

  function clearLog() {
    log.textContent = '';
    input.value = '';

    composing = false;
    imeKey = false;
    previousFeedback = '';

    setText(feedback, '');
    setText(bubbleReply, '');
    setText(bubbleCredit, '');
    setText(queueText, '');
    setHidden(bubbleCredit, true);
    setHidden(queueRegion, true);
    setHidden(gatherProgress, true);
    setHidden(bubblePause, true);
    setHidden(bubbleResume, true);
    setHidden(bubble, true);

    previousGatherProgress = -1;
    updateCount();
  }

  function render({
    summoned = false,
    aiEnabled = false,
    aiRemaining = null,
    aiProvider = '',
    state = 'idle',
    label = '',
    progress = {},
    resource = null,
    activeTask = null,
    queue = [],
    canResume = state === 'paused',
    lastCreditText = '',
    reply = '',
    canUndo = false,
    pending = false,
    feedback: feedbackText = '',
    available = true
  } = {}) {
    const online = aiEnabled &&
      Number.isSafeInteger(aiRemaining) &&
      aiRemaining > 0;

    const quotaText = online
      ? `AI · 今日余 ${aiRemaining} 次`
      : '本地模式';

    setText(quota, quotaText);

    const providerTitle = online && aiProvider ? aiProvider : '';
    if (quota.title !== providerTitle) quota.title = providerTitle;

    setHidden(guide, summoned);

    const active = state !== 'idle' || pending;
    const total = Number.isFinite(progress.total)
      ? Math.max(0, progress.total)
      : 0;

    const done = Number.isFinite(progress.done)
      ? Math.max(0, Math.min(total, progress.done))
      : 0;

    const gathering = state === 'gathering' || state === 'paused';
    const taskLabel = gathering
      ? label || `采集${resourceName(resource)}`
      : label;

    const status = statusText(state, pending, taskLabel, done, total);

    setDisabled(stop, !active);
    setDisabled(undo, !canUndo);

    setHidden(bubbleStop, !active);
    setHidden(bubbleUndo, !canUndo);
    setHidden(bubblePause, state !== 'gathering');
    setHidden(bubbleResume, state !== 'paused' || !canResume);
    setHidden(bubbleActions, !active && !canUndo);

    setText(bubbleStatus, status);

    const waiting = Array.isArray(queue)
      ? queue.filter(task =>
          task &&
          (
            activeTask?.taskId == null ||
            task.taskId !== activeTask.taskId
          )
        ).slice(0, 5)
      : [];

    const showQueue = gathering || waiting.length > 0;
    const queueParts = [];

    if (gathering) {
      queueParts.push(
        `${taskLabel}${total ? ` ${done}/${total}` : ''}`
      );
    }

    for (const task of waiting) {
      queueParts.push(queueTaskText(task));
    }

    const queueCount = waiting.length + (gathering ? 1 : 0);

    setText(
      queueText,
      showQueue
        ? `队列 ${gathering ? 1 : 0}/${queueCount} · ${queueParts.join(' → ')}`
        : ''
    );

    setHidden(queueRegion, !showQueue);

    const showGatherProgress = gathering && total > 0;
    const gatherPercent = showGatherProgress
      ? Math.round(done / total * 100)
      : 0;

    setHidden(gatherProgress, !showGatherProgress);
    setHidden(queueProgress, !showGatherProgress);

    if (previousGatherProgress !== gatherPercent) {
      previousGatherProgress = gatherPercent;
      gatherFill.style.width = `${gatherPercent}%`;
      queueFill.style.width = `${gatherPercent}%`;

      gatherProgress.setAttribute('aria-valuenow', String(gatherPercent));
      queueProgress.setAttribute('aria-valuenow', String(gatherPercent));
    }

    const credit = typeof lastCreditText === 'string'
      ? Array.from(lastCreditText).slice(0, 100).join('')
      : '';

    setText(bubbleCredit, credit);
    setHidden(bubbleCredit, !credit);

    const characters = Array.from(String(reply ?? ''));
    const snippet = characters.length > 70
      ? `${characters.slice(0, 70).join('')}…`
      : characters.join('');

    setText(bubbleReply, snippet);
    setHidden(bubbleReply, !snippet);

    const showProgress = state === 'building' && total > 0;
    const percent = showProgress ? Math.round(done / total * 100) : 0;

    setHidden(bar, !showProgress);

    if (previousProgress !== percent) {
      previousProgress = percent;
      fill.style.width = `${percent}%`;
      bar.setAttribute('aria-valuenow', String(percent));
    }

    const nextFeedback = feedbackText || (active ? status : '');

    if (nextFeedback !== previousFeedback) {
      previousFeedback = nextFeedback;
      setText(feedback, nextFeedback);
    }

    setHidden(
      bubble,
      !available ||
      !summoned ||
      (!active && !canUndo && !snippet && !credit)
    );
  }

  render();

  return {
    open,
    close,
    isOpen,
    render,
    appendMessage,
    clearLog
  };
}
