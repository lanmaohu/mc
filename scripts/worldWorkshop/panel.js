import { chatLength } from '../chatRules.js';
import { describeCard, restriction, toRule } from './rules.js';
import { openLibrary, workName, WorldDraft } from './draft.js';
import { Suggestions } from './suggestions.js';
import { cardNode, markup, modeNames, samples, workNode } from './panelView.js';
import { activation, batchIssue, checkEdit, fillTuner, readTuner } from './panelTune.js';
import { createStatus } from './panelStatus.js';
import './panel.css';

function containEvents(root) {
  for (const type of [
    'keydown','keyup','keypress','pointerdown','pointerup','pointermove','pointercancel',
    'mousedown','mouseup','mousemove','touchstart','touchend','touchmove','touchcancel',
    'wheel','click','dblclick','contextmenu',
  ]) root.addEventListener(type, e => e.stopPropagation());
}

export function createWorldPanel({
  onStart, onStop, onClose, onInspect, onVote, onStopShared,
  send, scope, online, mode = () => online() ? 'survival' : 'solo',
}) {
  const dialog = document.createElement('dialog');
  dialog.id = 'world-workshop';
  dialog.setAttribute('aria-labelledby', 'ww-title');
  dialog.innerHTML = markup;
  const hud = document.createElement('aside');
  hud.id = 'world-workshop-hud';
  hud.hidden = true;
  document.body.append(dialog, hud);
  containEvents(dialog);
  containEvents(hud);

  const $ = selector => dialog.querySelector(selector);
  const field = id => $('#ww-' + id);
  const button = action => $('[data-act="' + action + '"]');
  const prompt = field('prompt');
  const workInput = field('work-name');
  const form = field('tuner');
  const confirmBar = $('[data-page="works"] footer');
  const proposals = new Suggestions({ online, send, scope }, renderPrompt);
  const status = createStatus({ dialog, hud, field, button, mode, onInspect, onStopShared, onVote, onStop });
  let draft, owner, library, confirmation, editIndex, review, composing = false, previousPage;

  function page(name) {
    dialog.dataset.page = name;
    dialog.scrollTop = 0;
    for (const node of dialog.querySelectorAll('[data-page]')) node.hidden = node.dataset.page !== name;
    for (const tab of dialog.querySelectorAll('nav button')) tab.setAttribute('aria-pressed',tab.dataset.act === name);
    if (name !== 'status') {
      confirmation = null;
      confirmBar.hidden = true;
    }
    $('[data-page="' + name + '"] .scroll').scrollTop = 0;
  }

  function renderPrompt() {
    const { available, preview, message, pending } = proposals;
    const busy = pending?.action === 'suggest';
    const count = chatLength(prompt.value);
    const invalid = !count || count > 200;
    field('quota').textContent = proposals.status;
    field('count').textContent = count + ' / 200';
    prompt.setAttribute('aria-invalid',count > 200);
    dialog.querySelectorAll('[data-act="sample"]').forEach((el, i) =>
      el.setAttribute('aria-pressed',prompt.value === samples[i].text));
    button('generate').hidden = !available;
    button('generate').disabled = busy || invalid;
    button('generate').textContent = busy ? '生成中…' : '生成 AI 建议';
    button('local').disabled = invalid;
    button('local').classList.toggle('primary',!available);
    field('help').textContent = available ? '本地解析免费。生成 AI 建议只发送描述和草稿卡片，并消耗次数。'
      : '本地解析免费，按示例句式填写。也可直接手调。';
    field('source').textContent = preview?.source || '建议预览';
    field('feedback').classList.toggle('warning',!!message || count > 200);
    field('feedback').textContent = count > 200 ? '描述超过 200 字，请删减后再试。'
      : busy ? '正在生成建议… 你也可以直接使用本地解析。' : message;
    field('empty-preview').hidden = !!preview || busy || !!message;
    field('suggestions').replaceChildren(...(preview?.cards || []).map((card,index) =>
      cardNode(card,mode(),{index,selected:preview.selected[index],preview:true})));
    renderSelection();
  }

  function picked() {
    const preview = proposals.preview;
    return preview ? preview.cards.filter((_,i) => preview.selected[i]) : [];
  }

  function renderSelection() {
    const cards = picked();
    const conflict = batchIssue([...draft.current.cards,...cards]);
    field('picked').hidden = !proposals.preview;
    field('picked').textContent = '已勾选 ' + cards.length + ' 条';
    button('apply').textContent = cards.length ? '应用 ' + cards.length + ' 条到草稿' : '应用到草稿';
    button('apply').disabled = !cards.length || !!conflict;
    field('add-hint').classList.toggle('warning',!!conflict);
    const vote = mode() === 'freeplay' && activation(cards,mode()).shared;
    field('add-hint').textContent = conflict || (vote ? '自由试玩需全员同意才能启用。' : '应用后可手调，需另行启用。');
  }

  function renderState() {
    const {allowed,blocked,shared} = activation(draft.playable(),mode());
    const count = allowed.length;
    const {proposal,shared:current} = status.room;
    const lock = current && (current.own || shared) ? '请先停止共享玩法，再启用新作品。'
      : proposal && (proposal.own || shared) ? '正在投票，请等待结果。' : '';
    field('state').textContent = lock || (blocked.length ? '受限卡留在草稿。单机或自由试玩可用。'
      : !count ? '请先选用规则卡。'
      : shared && mode() === 'freeplay' ? '下一步确认影响，全员同意才会启用。'
      : status.running ? '启用后将替换当前个人玩法。' : '尚未启用，编辑时仍可能受到攻击。');
    button('start').textContent = blocked.length ? (count ? '仅启用 ' + count + ' 条个人规则' : '当前房间不可用') : '在主世界启用';
    button('start').disabled = !count || !!lock;
    field('total').textContent = '已选 ' + (count + blocked.length) + '/5 张';
  }

  function renderDraft() {
    const { name, cards, selected } = draft.current;
    field('mode').textContent = modeNames[mode()] || '连接中';
    field('name').textContent = name;
    button('draft').textContent = '草稿 ' + cards.length + '/5';
    button('undo').disabled = !draft.history.length;
    button('undo').textContent = draft.history.length ? '撤销 (' + draft.history.length + ')' : '撤销';
    field('empty').hidden = !!cards.length;
    field('save-open').disabled = !cards.length;
    dialog.querySelectorAll('[data-act="add"]').forEach(el => { el.disabled = cards.length >= 5; });
    field('cards').replaceChildren(...cards.map((card,index) => cardNode(card,mode(),{index,selected:selected[index]})));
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
    fillTuner(form,card);
    field('tune-title').textContent = card ? '编辑规则 #' + (index + 1) : '添加规则';
    button('commit').textContent = card ? '确认修改' : '加入草稿';
    page('add');
    checkTune();
  }

  function checkTune() {
    const {card,issue} = checkEdit(readTuner(form,mode()),draft.current.cards,editIndex);
    const reason = !issue && restriction(card,mode());
    field('restriction').textContent = reason ? reason + ' 可先保存到本机。' : '';
    field('check').classList.toggle('warning',!!issue);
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
      const warning = library.damagedCount ? '已隔离 ' + library.damagedCount + ' 件损坏作品。' : '';
      field('work-message').textContent = (message || (library.works.length ? '' : '还没有保存的作品。')) + warning;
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
    button('cancel').focus();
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

  function start(cards) {
    if (!cards.length) return;
    const result = onStart(cards,draft.current.name || '未命名作品');
    if (result === true || result === 'pending') onClose();
    else field(dialog.dataset.page === 'review' ? 'review-error' : 'state').textContent =
      status.room.message || '暂时无法启用，请回到主世界探索时再试。';
  }

  function reviewImpact() {
    const {allowed,blocked,shared} = activation(draft.playable(),mode());
    if (!allowed.length) return;
    if (!blocked.length && !shared) return start(allowed);
    review = {mode:mode(),cards:allowed};
    const vote = shared && mode() === 'freeplay';
    field('review-error').textContent = '';
    field('review-title').textContent = blocked.length ? '只启用个人规则？' : '确认影响 · ' + (draft.current.name || '未命名作品');
    const hints = [];
    if (blocked.length) hints.push('只运行以下 ' + allowed.length + ' 条个人规则。受限卡保留在草稿中。');
    if (allowed.some(card => toRule(card).trigger.kind === 'night')) hints.push('入夜规则要等下次入夜才触发。');
    if (vote) hints.push('你是唯一成员时，确认后直接开启。多人需全员同意，任何成员都能停止。再次发起至少间隔 30 秒。');
    if (status.running) hints.push('生效后将替换当前个人玩法。');
    field('review-hint').textContent = hints.join('') || '请核对以下规则对当前世界的影响。';
    field('review-cards').replaceChildren(...allowed.map(card => cardNode(card,mode())));
    field('blocked').replaceChildren(...blocked.map(card => cardNode(card,mode())));
    button('accept').textContent = vote ? '发起全房确认' : blocked.length ? '确认仅启用个人规则' : '确认启用';
    page('review');
  }

  function inspect() {
    if (dialog.dataset.page !== 'status') previousPage = dialog.dataset.page;
    page('status');
    status.inspect();
  }

  const actions = {
    close: onClose, stop:onStop, works: () => showLibrary(), draft: () => page('draft'),
    prompt: () => page('prompt'),
    sample(i) { prompt.value = samples[i].text; describe(); },
    local: () => proposals.local(prompt.value),
    generate: () => proposals.generate(prompt.value, draft.current.cards),
    apply() {
      const cards = picked();
      const sample = samples.find(example => example.text === prompt.value);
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
    start:reviewImpact,
    accept() {
      if (review?.mode !== mode() || button('start').disabled) {
        renderDraft();
        page('draft');
        return;
      }
      start(review.cards);
    },
    status:inspect,
    back:() => page(previousPage),
    agree:() => status.vote(true),
    decline:() => status.vote(false),
    'stop-shared':status.stopShared,
  };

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
      button('undo').textContent = '撤销 (' + draft.history.length + ')';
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
    dialog.classList.toggle('short', view.height < 510);
  }

  function open(state, inspectRoom = false) {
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
    const p = status.room.proposal;
    if (inspectRoom || (p && !p.voted && !p.own)) inspect();
    dialog.showModal();
    viewport();
    globalThis.visualViewport?.addEventListener('resize', viewport);
    globalThis.visualViewport?.addEventListener('scroll', viewport);
  }

  function close() {
    proposals.close();
    composing = false;
    dialog.close();
    if (hud.contains(document.activeElement)) document.activeElement.blur();
    globalThis.visualViewport?.removeEventListener('resize', viewport);
    globalThis.visualViewport?.removeEventListener('scroll', viewport);
  }

  function update(state) {
    const changed = status.running !== state.running;
    status.update(state);
    if (changed && draft) renderState();
  }

  function roomState(next) {
    const {proposal,shared} = status.room;
    status.roomState(next);
    if (draft && dialog.open && (proposal?.proposalId !== next?.proposal?.proposalId || shared?.runId !== next?.shared?.runId)) renderState();
  }

  return { open, close, receive: msg => proposals.receive(msg), update, roomState };
}
