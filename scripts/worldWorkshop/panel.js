import { chatLength } from '../chatRules.js';
import { checkCard, checkCards, describeCard } from './rules.js';
import { examples, openLibrary, workName, WorldDraft } from './draft.js';
import { Suggestions } from './suggestions.js';
import { cardNode, effectLabel, markup, workNode } from './panelView.js';
import './panel.css';

function containEvents(root) {
  for (const type of [
    'keydown','keyup','keypress','pointerdown','pointerup','pointermove','pointercancel',
    'mousedown','mouseup','mousemove','touchstart','touchend','touchmove','touchcancel',
    'wheel','click','dblclick','contextmenu',
  ]) root.addEventListener(type, e => e.stopPropagation());
}

export function createWorldPanel({ onStart, onStop, onClose, send, scope, online }) {
  const dialog = document.createElement('dialog');
  dialog.id = 'world-workshop';
  dialog.setAttribute('aria-labelledby', 'ww-title');
  dialog.innerHTML = markup;
  const hud = document.createElement('aside');
  hud.id = 'world-workshop-hud';
  hud.hidden = true;
  hud.innerHTML = '<div><strong></strong><p></p></div><button type="button">停用</button>';
  document.body.append(dialog, hud);
  containEvents(dialog);
  containEvents(hud);

  const hudTitle = hud.querySelector('strong');
  const hudEffects = hud.querySelector('p');
  const $ = selector => dialog.querySelector(selector);
  const field = id => $('#ww-' + id);
  const button = action => $('[data-act="' + action + '"]');
  const prompt = field('prompt');
  const workInput = field('work-name');
  const form = field('tuner');
  const confirmBar = $('[data-page="works"] footer');
  const proposals = new Suggestions({ online, send, scope }, renderPrompt);
  let draft, owner, library, confirmation, editIndex, running = false, composing = false;

  function page(name) {
    dialog.dataset.page = name;
    for (const node of dialog.querySelectorAll('[data-page]')) {
      node.hidden = node.dataset.page !== 'prompt' && node.dataset.page !== (name === 'prompt' ? 'draft' : name);
    }
    for (const tab of dialog.querySelectorAll('nav button')) {
      tab.setAttribute('aria-pressed', tab.dataset.act === name);
    }
    confirmation = null;
    confirmBar.hidden = true;
    $('[data-page="' + name + '"] .scroll').scrollTop = 0;
  }

  function renderPrompt() {
    const { available, preview, message, pending } = proposals;
    const busy = pending?.action === 'suggest';
    const count = chatLength(prompt.value);
    const invalid = !count || count > 200;
    field('quota').textContent = proposals.status;
    field('count').textContent = count + ' / 200';
    prompt.setAttribute('aria-invalid', count > 200);
    dialog.querySelectorAll('[data-act="sample"]').forEach((el, i) =>
      el.setAttribute('aria-pressed', prompt.value === examples[i].text));
    button('generate').hidden = !available;
    button('generate').disabled = busy || invalid;
    button('generate').textContent = busy ? '生成中…' : '生成 AI 建议';
    button('local').disabled = invalid;
    button('local').classList.toggle('primary', !available);
    field('help').textContent = available ? '仅发送描述和草稿卡片。' : '本地解析免费，按示例句式填写。';
    field('source').textContent = preview?.source || '建议卡片';
    field('feedback').classList.toggle('warning', !!message || count > 200);
    field('feedback').textContent = count > 200 ? '描述超过 200 字，请删减后再试。'
      : busy ? '正在生成建议… 你也可以直接使用本地解析。'
      : message || (preview ? '' : '点上方示例填入描述，或写下触发时机、效果和持续时间。');
    field('suggestions').replaceChildren(...(preview?.cards || []).map((card,i) =>
      cardNode(card, i, preview.selected[i], true)));
    renderSelection();
  }

  function picked() {
    const preview = proposals.preview;
    return preview ? preview.cards.filter((_,i) => preview.selected[i]) : [];
  }

  function renderSelection() {
    const cards = picked();
    const combined = [...draft.current.cards, ...cards];
    const conflict = combined.length > 5 ? '最多 5 张，请减少选择。' :
      !checkCards(combined) ? '与已有卡片重复，请取消选择。' : '';
    field('picked').textContent = proposals.preview ? '已选 ' + cards.length + ' / ' + proposals.preview.cards.length : '';
    button('apply').textContent = cards.length ? '应用已选 ' + cards.length + ' 条到草稿 →' : '应用到草稿';
    button('apply').disabled = !cards.length || !!conflict;
    field('add-hint').classList.toggle('warning', !!conflict);
    field('add-hint').textContent = conflict || '先核对建议，应用后仍可手调。';
  }

  function renderState() {
    const count = draft.playable().length;
    field('state').textContent = running ? '规则运行中 · 再次启用将替换现有规则' :
      count ? '尚未启用 · 已选 ' + count + ' 张' : '尚未启用 · 请先选用规则卡';
    button('stop').hidden = !running;
    button('start').disabled = !count;
  }

  function renderDraft() {
    const { name, cards, selected } = draft.current;
    field('total').textContent = cards.length + ' / 5';
    field('name').textContent = name;
    button('draft').textContent = '草稿 ' + cards.length + '/5';
    button('undo').disabled = !draft.history.length;
    button('undo').textContent = draft.history.length ? '↶ 撤销 (' + draft.history.length + ')' : '↶ 撤销';
    field('empty').hidden = !!cards.length;
    field('save-open').disabled = !cards.length;
    dialog.querySelectorAll('[data-act="add"]').forEach(el => { el.disabled = cards.length >= 5; });
    field('cards').replaceChildren(...cards.map((card,i) => cardNode(card, i, selected[i], false)));
    renderState();
    renderSelection();
  }

  function commitDraft() {
    proposals.clear();
    renderPrompt();
    renderDraft();
    page('draft');
  }

  function describe() {
    proposals.clear();
    renderPrompt();
  }

  function tune(index) {
    editIndex = index;
    const card = draft.current.cards[index];
    const fields = form.elements;
    fields.when.value = card?.when || 'every';
    fields.half.value = card?.half ? 'yes' : 'no';
    fields.effect.value = card?.effect || 'speed';
    fields.interval.value = card?.interval || 10;
    fields.percent.value = card?.percent || 20;
    fields.duration.value = card?.duration || 4;
    field('tune-title').textContent = card ? '手调规则 #' + (index + 1) : '新增手调卡';
    button('commit').textContent = card ? '确认修改' : '加入草稿';
    page('add');
    checkTune();
  }

  function checkTune() {
    const { when, half, effect, interval, percent, duration } = form.elements;
    interval.parentElement.hidden = when.value !== 'every';
    percent.parentElement.hidden = effect.value === 'vision';
    for (const input of [interval, percent, duration]) {
      const label = input.value + ' ' + input.dataset.unit;
      input.previousElementSibling.textContent = label;
      input.setAttribute('aria-valuetext', label);
      input.style.setProperty('--fill', 100 * (input.value - input.min) / (input.max - input.min) + '%');
    }
    const card = checkCard({
      when: when.value, half: half.value === 'yes', effect: effect.value,
      interval: when.value === 'every' ? +interval.value : 0,
      percent: effect.value === 'vision' ? 0 : +percent.value, duration: +duration.value,
    });
    const cards = [...draft.current.cards];
    cards[editIndex ?? cards.length] = card;
    const issue = !card ? '持续时间必须短于触发间隔。' : !checkCards(cards) ? '与草稿中的卡片重复。' : '';
    field('check').classList.toggle('warning', !!issue);
    field('check').textContent = issue || describeCard(card);
    button('commit').disabled = !!issue;
    return issue ? null : card;
  }

  function showLibrary(message = '') {
    page('works');
    workInput.value = draft.current.name;
    try {
      library = openLibrary(owner);
      field('works').replaceChildren(...library.works.map(workNode));
      field('work-message').textContent = message || (library.works.length ? '' : '还没有保存的作品。');
    } catch {
      library = null;
      field('works').replaceChildren();
      field('work-message').textContent = '无法读取本机作品。仍可编辑和启用草稿。';
    }
    button('save').disabled = !library || !draft.current.cards.length;
  }

  function confirm(message, label, callback) {
    field('confirm-message').textContent = message;
    button('confirm').textContent = label;
    confirmBar.hidden = false;
    confirmation = callback;
  }

  function changeLibrary(task) {
    try {
      task();
    } catch {
      showLibrary('未能写入，作品可能已更改或空间不足。请核对列表后重试。');
    }
  }

  function save() {
    const name = workName(workInput.value);
    if (!name) {
      field('work-message').textContent = '请输入 1 至 20 字的作品名称。';
      return;
    }
    const write = () => changeLibrary(() => {
      library.save({ ...draft.current, name });
      draft.current.name = name;
      field('name').textContent = name;
      showLibrary('已保存「' + name + '」。');
    });
    if (library.works.some(work => work.name === name)) confirm('覆盖「' + name + '」的原有规则？', '确认覆盖', write);
    else write();
  }

  function stop() {
    onStop();
    update({ running: false });
  }

  const actions = {
    close: onClose, stop, works: () => showLibrary(), draft: () => page('draft'),
    prompt: () => page('prompt'),
    sample(i) { prompt.value = examples[i].text; describe(); },
    local: () => proposals.local(prompt.value),
    generate: () => proposals.generate(prompt.value, draft.current.cards),
    apply() {
      const cards = picked();
      const sample = examples.find(example => example.text === prompt.value);
      if (cards.length && draft.append(cards, sample?.name)) commitDraft();
    },
    undo() { draft.undo(); commitDraft(); },
    add: () => tune(null),
    edit: tune,
    remove(i) { if (draft.edit(i, null)) commitDraft(); },
    commit() {
      const card = checkTune();
      if (card && (editIndex === null ? draft.append([card]) : draft.edit(editIndex, card))) commitDraft();
    },
    save,
    load(i) { if (draft.replace(library.works[i])) commitDraft(); },
    delete(i) {
      const name = library.works[i].name;
      confirm('删除本机作品「' + name + '」？', '确认删除', () => changeLibrary(() => {
        library.remove(name);
        showLibrary('已删除本机作品。草稿不受影响。');
      }));
    },
    confirm() { confirmation?.(); },
    cancel() { confirmation = null; confirmBar.hidden = true; },
    start() {
      const cards = draft.playable();
      if (cards.length && onStart(cards)) onClose();
      else field('state').textContent = '暂时无法启用，请回到主世界探索时再试。';
    },
  };

  hud.querySelector('button').addEventListener('click', stop);
  dialog.addEventListener('click', e => {
    const target = e.target.closest('button[data-act]');
    if (!target || target.disabled || composing || owner !== scope()) return;
    actions[target.dataset.act](Number(target.dataset.index));
  });
  dialog.addEventListener('change', ({ target }) => {
    const index = Number(target.dataset.index);
    if (target.dataset.act === 'pick') {
      proposals.preview.selected[index] = target.checked;
      renderSelection();
    } else if (target.dataset.act === 'toggle') {
      draft.toggle(index);
      button('undo').disabled = false;
      button('undo').textContent = '↶ 撤销 (' + draft.history.length + ')';
      renderState();
    }
  });
  dialog.addEventListener('compositionstart', () => { composing = true; });
  dialog.addEventListener('compositionend', () => { composing = false; });
  dialog.addEventListener('cancel', e => { e.preventDefault(); if (!composing) onClose(); });
  prompt.addEventListener('input', describe);
  form.addEventListener('input', checkTune);
  workInput.addEventListener('input', actions.cancel);

  function viewport() {
    const view = globalThis.visualViewport;
    if (!view || !dialog.open) return;
    dialog.style.setProperty('--view-h', view.height + 'px');
    dialog.style.setProperty('--view-y', view.offsetTop + 'px');
    dialog.classList.toggle('keyboard', view.height + 100 < innerHeight);
  }

  function open(state) {
    if (!draft || owner !== scope()) {
      owner = scope();
      draft = new WorldDraft();
      prompt.value = '';
      workInput.value = '';
    }
    proposals.open();
    renderPrompt();
    renderDraft();
    page(draft.current.cards.length ? 'draft' : 'prompt');
    update(state);
    dialog.showModal();
    viewport();
    globalThis.visualViewport?.addEventListener('resize', viewport);
    globalThis.visualViewport?.addEventListener('scroll', viewport);
  }

  function close() {
    proposals.close();
    composing = false;
    dialog.close();
    globalThis.visualViewport?.removeEventListener('resize', viewport);
    globalThis.visualViewport?.removeEventListener('scroll', viewport);
  }

  function update(state) {
    if (running !== state.running) {
      running = state.running;
      hud.hidden = !running;
      if (draft) renderState();
    }
    if (!running) return;
    const title = '工坊运行中' + (state.next == null ? '' : ' · 下次 ' + state.next + ' 秒');
    const effects = state.effects.map(item => effectLabel(item) + ' ' + item.remaining + '秒').join('　');
    if (hudTitle.textContent !== title) hudTitle.textContent = title;
    if (hudEffects.textContent !== effects) hudEffects.textContent = effects;
  }

  return { open, close, receive: msg => proposals.receive(msg), update };
}
