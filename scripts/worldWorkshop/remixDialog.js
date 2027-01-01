import { chatLength } from '../chatRules.js';
import { workName } from './draft.js';
import { describeCard, restriction, toRule } from './rules.js';
import { effectLabel } from './panelView.js';

const utf8 = new TextEncoder();
const localHint = '现在可以自己改数字或换怪物。';

// Use the same vocabulary and V1/V2 conversion as the editor. Keep the condition
// with the trigger so a change of condition is visible even for identical effects.
function parts(card) {
  const rule = toRule(card);
  const words = describeCard(card).replace('每击杀', '每打败').replace('每放置', '每放')
    .replace('入夜时', '下次天黑时').replace('在我附近生成', '附近来')
    .replace(/回复 (\d+) 点生命/, '回 $1 点血').replace(/。$/, '').split('，');
  const when = words.splice(0, rule.condition === 'half' ? 2 : 1).join('，');
  return [when, words.join('，') + (rule.effect.kind === 'drop' ? '，只有你能捡' : '')];
}

function phrases({ rows, choices }) {
  const rules = rows.map(({ card }) => toRule(card));
  const has = kind => rules.some(r => r.effect.kind === kind);
  const spawn = rules.find(r => r.effect.kind === 'spawn')?.effect;
  const ore = rules.find(r => r.trigger.kind === 'mine')?.trigger.target;
  const ideas = [];
  if (spawn && spawn.amount !== 3) ideas.push('每次来 3 只');
  if (spawn && spawn.mob !== 'patrolZombie') ideas.push('换成亡灵巡逻兵');
  if (ore === 'ironOre') ideas.push('把铁矿换成煤矿');
  if (ore === 'coalOre') ideas.push('把煤矿换成铁矿');
  if (!has('vision') && rows.length < 5) ideas.push('再加夜视');
  if (has('heal') && rows.length > 1) ideas.push('去掉回血');
  if (!ideas.length && !choices.length) ideas.push('更难一点');
  return [...new Set([...ideas, ...choices.map(c => c.label)])].slice(0, 3);
}

export function createRemixDialog(root, { session, onTry, onBack, onSaved, mode }) {
  const doc = root.ownerDocument;
  const checks = new Map();
  let composing = false, changesOnly, expanded = false, lastQuestion, state;
  let logKey, ruleKey, choiceKey, sampleKey;

  function el(tag, className, ...children) {
    const node = doc.createElement(tag);
    node.className = className;
    for (const child of children) {
      if (typeof child === 'string') node.textContent = child;
      else node.append(child);
    }
    return node;
  }
  const box = (name, ...children) => el('div', 'rm-' + name, ...children);
  function button(label, run, className = '') {
    const node = el('button', className, label);
    node.type = 'button';
    node.addEventListener('click', () => { if (!composing && !node.disabled) run(); });
    return node;
  }

  const title = el('h3', 'rm-title', '改成我喜欢的');
  title.tabIndex = -1;
  const name = el('span', 'rm-name');
  const undo = button('撤销上一步', () => session.undo());
  const restore = button('恢复原版', () => session.restore());
  const toolbar = box('toolbar', button('‹ 返回', onBack), title, name, undo, restore);

  const log = box('log');
  log.setAttribute('role', 'log');
  log.setAttribute('aria-label', '最近的对话');
  log.tabIndex = 0;
  const feedback = el('p', 'rm-feedback');
  feedback.setAttribute('role', 'status');
  const retry = button('再试一次', () => session.retry());
  const cancel = button('取消等待', () => session.cancel());
  const free = button('自己改 · 免费', () => { expanded = !expanded; render(); });
  const choices = box('options');
  const samples = box('samples');
  const sampleHint = el('p', '', '点一句填到下面。发送后，追问和失败也可能计次。');
  const input = el('textarea', 'rm-input');
  input.setAttribute('aria-label', '说一句你想怎么改');
  input.placeholder = '说一句你想怎么改';
  input.rows = 2;
  input.maxLength = 4096;
  input.enterKeyHint = 'send';
  const count = el('span', 'rm-count');
  const send = button('发送 · 用 1 次', submit, 'rm-send');
  const composer = box('composer', input, box('line', count, send));
  const chat = box('chat', log, feedback, box('tools', free, retry, cancel), choices,
    samples, sampleHint, composer);

  const heading = box('line', el('h3', '', '现在怎么玩'), el('span', 'tag gold', '预览中 · 还没开玩'));
  const delta = button('只看变化', () => { changesOnly = true; render(); });
  const full = button('完整效果', () => { changesOnly = false; render(); });
  const tabs = box('tabs', delta, full);
  const cards = box('cards');
  const kept = el('p', 'rm-kept');
  const hint = el('p', 'rm-hint');
  const play = button('试试这个玩法', onTry, 'primary');
  const save = button('另存为新玩法', openSave);
  const actions = box('actions', play, save);
  const saveName = el('input', 'rm-save-name');
  saveName.type = 'text';
  saveName.autocomplete = 'off';
  saveName.maxLength = 256;
  saveName.placeholder = '新玩法名称，1 至 20 字';
  saveName.setAttribute('aria-label', '新玩法名称');
  const saveError = el('p', 'warning');
  saveError.setAttribute('role', 'status');
  const confirm = button('确认保存', saveAs, 'primary');
  const naming = box('naming', el('h4', '', '另存为新玩法'), el('p', '', '起个新名字，原作品会保留。'),
    saveName, saveError, box('actions', confirm, button('取消', closeSave)));
  const preview = box('preview', heading, tabs, cards, kept, hint, actions, naming,
    el('p', '', '试玩不会自动保存。另存后，可以在本机「我的作品」里找到它。'));
  root.classList.add('ww-remix');
  root.replaceChildren(toolbar, box('body', chat, preview));

  function renderLog(history) {
    const key = JSON.stringify(history);
    if (key === logKey) return;
    logKey = key;
    log.replaceChildren();
    for (const [index, { text, reply }] of history.entries()) {
      if (text) log.append(box('me', el('b', '', '你'), el('span', '', text)));
      const latest = index === history.length - 1 && state.changes.length && !state.question;
      if (reply) log.append(box('reply', el('b', '', latest ? '本轮变化' : '工坊'), el('span', '', reply)));
    }
    if (!history.length) log.append(box('reply', el('b', '', '工坊'),
      el('span', '', '想改哪里？每次只改眼前的副本，原版不会变。')));
    log.scrollTop = log.scrollHeight;
  }

  function ruleNode({ id, card }, index, change) {
    const removed = index < 0;
    const label = removed ? '已移除' : !change ? (state.changes.length ? '未变' : '效果')
      : change.before ? '刚改' : '新增';
    const row = el(removed ? 'div' : 'label', change ? 'rm-rule rm-changed' : 'rm-rule');
    const badge = el('span', 'tag' + (change ? ' gold' : ''));
    if (!removed) {
      const ordinal = '第 ' + (index + 1) + ' 条';
      badge.append(el('span', 'rm-number', ordinal));
      const check = el('input', '');
      check.type = 'checkbox';
      check.setAttribute('aria-label', '试玩时选用' + ordinal + '，' + describeCard(card));
      check.addEventListener('change', () => session.toggle(index));
      checks.set(id, check);
      row.append(check);
    }
    const now = parts(card);
    const before = change?.before && !removed ? parts(change.before) : [];
    const detail = el('span', 'rm-detail');
    const phrase = i => el(change && now[i] !== before[i] ? 'strong' : 'span', '', now[i]);
    detail.append(phrase(0), el('span', 'rm-arrow', ' → '), phrase(1));
    const was = before.filter((part, i) => part !== now[i]);
    if (was.length) detail.append(el('small', '', '原来是' + was.join(' → ')));
    badge.append(el('span', '', label));
    row.append(badge, detail);
    return row;
  }

  function renderPreview() {
    const { rows, selected, changes, busy } = state;
    const only = !!changes.length && (changesOnly ?? globalThis.matchMedia?.('(max-width: 760px)').matches ?? false);
    const changed = new Map(changes.map(c => [c.id, c]));
    delta.disabled = !changes.length;
    delta.setAttribute('aria-pressed', only);
    full.setAttribute('aria-pressed', !only);
    full.textContent = '完整效果 · ' + rows.length + '/5';
    const key = JSON.stringify([rows, changes, only]);
    if (ruleKey !== key) {
      ruleKey = key;
      checks.clear();
      cards.replaceChildren();
      for (const [index, row] of rows.entries()) {
        const change = changed.get(row.id);
        if (!only || change) cards.append(ruleNode(row, index, change));
      }
      const removed = changes.filter(c => !c.after);
      if (removed.length) cards.append(box('removed', ...removed.map(c => ruleNode({ card:c.before }, -1, c))));
    }
    const unchanged = [], issues = new Set();
    const room = mode();
    rows.forEach(({ id, card }, i) => {
      const check = checks.get(id);
      if (check) {
        check.checked = selected[i];
        check.disabled = busy;
      }
      if (!changed.has(id)) unchanged.push(effectLabel(card));
      const reason = selected[i] && restriction(card, room);
      if (reason) issues.add(reason);
    });
    kept.textContent = changes.length && unchanged.length ? unchanged.join('、') + '没变。' : '';
    const picked = selected.filter(Boolean).length;
    hint.textContent = !picked ? '请在完整效果里勾选要试玩的效果。'
      : issues.size ? [...issues].join('') + '可以继续改或另存。'
      : '试玩只用勾选的 ' + picked + ' 条。' + (rows.length === 5 ? '已满 5 条，还能改或删。' : '');
    hint.classList.toggle('warning', !picked || !!issues.size);
    play.disabled = busy || !picked || !!issues.size;
    save.disabled = confirm.disabled = busy;
  }

  function updateCount() {
    const length = chatLength(input.value);
    const tooLong = length > 200 || utf8.encode(input.value).length > 4096;
    const quota = Number.isInteger(state.remaining) ? '剩 ' + state.remaining + ' 次 · ' : '';
    count.textContent = quota + length + '/200 字' + (tooLong ? '，请缩短' : '');
    input.setAttribute('aria-invalid', tooLong);
    send.disabled = !length || tooLong || input.readOnly;
  }

  function submit() {
    if (!send.disabled && !composing) session.submit();
  }

  function edit(text) {
    session.setInput(text);
    retry.hidden = true;
    updateCount();
  }

  function choose(index) {
    const focused = choices.children[index] === doc.activeElement;
    session.choose(index);
    // A local edit can replace every button or close the clarification.
    if (!focused || !state) return;
    const next = choices.hidden ? (free.hidden ? title : free)
      : choices.children[Math.min(index, choices.children.length - 1)];
    next.focus({ preventScroll:true });
  }

  function renderChat() {
    const { available, remaining, history, question, message, canRetry, busy } = state;
    const solo = mode() === 'solo';
    const ai = !solo && available && remaining > 0;
    const local = solo ? '单机模式' : remaining === 0 ? 'AI 剩 0 次' : 'AI 暂不可用';
    // A clarification opens its free answers immediately. Keeping the preview
    // simply folds the answers away, without choosing or sending anything.
    const ask = !busy && question && state.choices.length ? question : '';
    if (lastQuestion !== ask) {
      lastQuestion = ask;
      expanded = !!ask;
    }
    const prompt = ask && !expanded ? '这次保持原样。' : question;
    const notice = busy ? '正在想改法，取消后不会应用这次改动。' :
      [prompt, message !== question && (ai || message !== localHint) && message,
        canRetry && '上一次请求可能已用掉 1 次。', !ai && local + '，' + localHint].filter(Boolean).join(' ');
    feedback.textContent = notice;
    retry.hidden = !canRetry || busy;
    cancel.hidden = !busy;
    const direct = !ai && !ask;
    free.hidden = direct || busy || !state.choices.length;
    free.textContent = ask ? (expanded ? '保持原样' : '重新选择 · 免费') : '自己改 · 免费';
    free.setAttribute('aria-expanded', expanded);
    choices.hidden = busy || !(direct || expanded) || !state.choices.length;
    const labels = state.choices.map(c => c.label);
    const key = JSON.stringify(labels);
    if (choiceKey !== key) {
      choiceKey = key;
      choices.replaceChildren(...labels.map((label, i) => button(label + ' · 免费', () => choose(i))));
    }
    const ideas = ai && !question && !busy ? phrases(state) : [];
    samples.hidden = sampleHint.hidden = !ideas.length;
    const next = JSON.stringify(ideas);
    if (sampleKey !== next) {
      sampleKey = next;
      samples.replaceChildren(...ideas.map(text => button(text, () => {
        input.value = text;
        edit(text);
        input.focus();
      })));
    }
    if (!composing && input.value !== state.input) input.value = state.input;
    composer.hidden = !ai && !busy && !input.value;
    input.readOnly = busy || !ai;
    send.textContent = busy ? '正在生成…' : '发送 · 用 1 次';
    updateCount();
    renderLog(history);
  }

  function render() {
    state = session.view();
    if (!state.active) return reset();
    name.textContent = (state.name || '未命名玩法') + ' · 原版没变' + (state.dirty ? ' · 未保存' : '');
    undo.disabled = !state.canUndo;
    restore.disabled = !state.canUndo && !state.dirty;
    renderPreview();
    renderChat();
  }

  function openSave() {
    actions.hidden = true;
    naming.hidden = false;
    saveError.textContent = '';
    saveName.focus();
    naming.scrollIntoView({ block: 'nearest' });
  }

  function closeSave() {
    naming.hidden = true;
    actions.hidden = false;
    saveName.value = '';
    save.focus();
  }

  function saveAs() {
    if (confirm.disabled) return;
    const value = workName(saveName.value);
    if (!value) saveError.textContent = '请输入 1 至 20 字的新名字。';
    else if (!session.saveAs(value)) saveError.textContent = session.view().message;
    else {
      closeSave();
      onSaved();
    }
  }

  input.addEventListener('input', () => { if (state) edit(input.value); });
  saveName.addEventListener('input', () => { saveError.textContent = ''; });
  for (const field of [input, saveName]) {
    field.addEventListener('compositionstart', () => { composing = true; });
    field.addEventListener('keydown', e => {
      if (composing || e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (!e.repeat) field === input ? submit() : saveAs();
      } else if (field === saveName && e.key === 'Escape') {
        e.preventDefault();
        closeSave();
      }
    });
    // The parent sizes the dialog to visualViewport. Keep the action beside
    // the focused field reachable after the soft keyboard has resized it.
    const group = field === input ? composer : naming;
    const reveal = () => {
      if (doc.activeElement !== field) return;
      const dialog = group.closest?.('dialog.short');
      if (!dialog) return group.scrollIntoView({ block: 'nearest' });
      // WebKit may move only the caret into view. Keep the attached action
      // inside the same visible area, including during rotation.
      const area = dialog.getBoundingClientRect();
      const rect = group.getBoundingClientRect();
      if (rect.bottom > area.bottom - 6) dialog.scrollTop += rect.bottom - area.bottom + 6;
      else if (rect.top < area.top + 6) dialog.scrollTop += rect.top - area.top - 6;
    };
    const resized = () => {
      reveal();
      requestAnimationFrame(reveal);
    };
    field.addEventListener('focus', () => globalThis.visualViewport?.addEventListener('resize', resized));
    field.addEventListener('blur', () => globalThis.visualViewport?.removeEventListener('resize', resized));
    field.addEventListener('compositionend', () => { composing = false; reveal(); });
  }
  for (const group of [tabs, choices, samples]) group.addEventListener('keydown', e => {
    const step = { ArrowRight:1, ArrowLeft:-1, ArrowDown:1, ArrowUp:-1 }[e.key];
    if (!step || composing || e.isComposing) return;
    const buttons = [...group.children].filter(b => !b.disabled);
    if (!buttons.length) return;
    e.preventDefault();
    const next = buttons[(buttons.indexOf(e.target) + step + buttons.length) % buttons.length];
    next.focus();
    if (group === tabs) next.click();
  });

  function focus() {
    const target = !naming.hidden ? saveName : !input.readOnly && globalThis.matchMedia?.('(pointer: fine)').matches ? input : title;
    target.focus({ preventScroll: true });
  }

  function reset() {
    composing = expanded = actions.hidden = false;
    naming.hidden = true;
    changesOnly = state = lastQuestion = ruleKey = logKey = sampleKey = choiceKey = undefined;
    checks.clear();
    input.value = saveName.value = '';
    for (const node of [name, log, cards, feedback, saveError, samples, choices, kept, hint, count]) node.replaceChildren();
    root.scrollTop = 0;
  }

  reset();
  return { render, focus, reset, openSave };
}
