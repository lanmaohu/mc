import { chatLength } from '../chatRules.js';
import { describeCard, isInvention, restriction } from './rules.js';
import { paintShape } from './panelArt.js';
import { openLibrary, workName, WorldDraft } from './draft.js';
import { cardNode, markup, modeNames, previewName, allExamples, workNode } from './panelView.js';
import { featured, getPlayCards, presets, presetCards, playPlan } from './playOptions.js';
import { createRemixHome } from './remixHome.js';
import { createRemixDialog } from './remixDialog.js';
import { createRemixBinding, playSelection } from './panelRemix.js';
import { batchIssue, checkEdit, fillTuner, readTuner } from './panelTune.js';
import { createStatus } from './panelStatus.js';
import './panel.css';
import './remixHome.css';
import './remixDialog.css';

function containEvents(root) {
  for (const type of [
    'keydown','keyup','keypress','pointerdown','pointerup','pointermove','pointercancel',
    'mousedown','mouseup','mousemove','touchstart','touchend','touchmove','touchcancel',
    'wheel','click','dblclick','contextmenu',
  ]) root.addEventListener(type, e => e.stopPropagation());
}

export function createWorldPanel({
  onStart, onStop, onClose, onInspect, onVote, onStopShared, onDrink,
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
  const confirmBar = $('section[data-page="works"] footer');
  const choices = [...dialog.querySelectorAll('[data-act="choose"]')];
  const binding = createRemixBinding({ online, send, scope }, renderPrompt, renderRemix);
  const { proposals, session } = binding;
  const status = createStatus({ dialog, hud, field, button, mode, onInspect, onStopShared, onVote, onStop, onDrink });
  const home = createRemixHome(field('home'), {
    items:featured, onTry:id => reviewImpact(id),
    onRemix:id => editCopy(builtIn(id)), onCreate:() => openPrompt(false),
    onMore:() => page('classic'), onClose,
  });
  const remix = createRemixDialog(field('remix'), {
    session, mode, onTry:() => reviewImpact(), onBack:() => leaveCopy(() => page(origin)),
    onSaved:() => refreshLibrary('已另存为「' + session.name + '」。'),
  });
  $('.wwh-bar').append(field('shortcuts'));
  $('.rm-preview > .rm-actions').before(field('remix-note'));
  let draft, owner, library, confirmation, editIndex, review, composing = false, previousPage;
  let choice = 0, origin, afterDiscard, appendMode;

  function page(name, focus) {
    dialog.dataset.page = name;
    dialog.scrollTop = 0;
    for (const node of dialog.querySelectorAll('.panes > section[data-page]')) node.hidden = node.dataset.page !== name;
    $('header').hidden = ['home','remix','leave'].includes(name);
    const trigger = button('status');
    if (name === 'home') field('shortcuts').prepend(trigger);
    else if (name === 'remix') $('.rm-toolbar').append(trigger);
    else button('close').before(trigger);
    $('nav').hidden = !['draft','add','works'].includes(name);
    for (const tab of dialog.querySelectorAll('nav button')) tab.setAttribute('aria-pressed',tab.dataset.act === name);
    if (name !== 'status') {
      confirmation = null;
      confirmBar.hidden = true;
    }
    const pane = $('section[data-page="' + name + '"]');
    const scroll = pane.querySelector('.scroll');
    if (scroll) scroll.scrollTop = 0;
    if (name === 'home') {
      button('resume').hidden = !session.syncScope();
      field('home').scrollTop = 0;
    }
    if (name === 'remix') renderRemix();
    if (name === 'prompt') renderPrompt();
    if (dialog.open) {
      if (name === 'home') return home.focus();
      if (name === 'remix') return remix.focus();
      const target = focus || (name === 'classic' ? choices[choice] : pane);
      if (target === pane) pane.tabIndex = -1;
      target.focus({preventScroll:true});
    }
  }

  function environment() {
    return {mode:mode(), running:status.running, room:status.room};
  }

  function plan(cards, partial = false) {
    return playPlan(cards,{...environment(), partial});
  }

  function renderHome() {
    home.update(environment());
    const {issue, shared, blocked} = plan(presetCards(choice));
    const restricted = blocked.length && mode() === 'survival';
    const hint = field('home-hint');
    hint.classList.toggle('warning', !!issue);
    hint.textContent = restricted ? issue + '可以改副本，或选「打怪回血」。'
      : issue || (shared ? mode() === 'freeplay' ? '会影响整个房间。先看详情，再请大家同意。'
        : '雷电和怪物可能伤到你。开始前可以先看详情。' : '');
    button('play').disabled = !!issue;
    button('play').textContent = issue ? '暂时不能玩' : shared ? '查看玩法' : '开始玩';
  }

  function choose(index) {
    choice = index;
    choices.forEach((el,i) => {
      el.setAttribute('aria-pressed',i === choice);
      el.tabIndex = i === choice ? 0 : -1;
    });
    renderHome();
  }

  function openPrompt(append) {
    appendMode = append && !!draft.current.cards.length;
    if (!append || !proposals.owner) {
      prompt.value = '';
      proposals.open();
    } else proposals.clear();
    page('prompt');
  }

  function renderPrompt() {
    const { available, preview, message, pending } = proposals;
    const busy = pending?.action === 'suggest';
    const count = chatLength(prompt.value);
    const invalid = !count || count > 200;
    field('quota').textContent = online() ? proposals.status : '单机 · 免费';
    field('count').textContent = count + ' / 200';
    prompt.setAttribute('aria-invalid',count > 200);
    prompt.placeholder = '写下方块、药水或玩法的名字和效果。比如做瓶向前传送 6 格、变成狼 8 秒的药水。';
    dialog.querySelectorAll('[data-act="sample"]').forEach(el =>
      el.setAttribute('aria-pressed',prompt.value === allExamples[el.dataset.index].text));
    button('generate').hidden = !available;
    button('generate').disabled = busy || invalid;
    button('generate').classList.toggle('primary',!preview);
    button('generate').textContent = busy ? '正在想办法…' : '请 AI 生成';
    button('local').disabled = invalid;
    button('local').classList.toggle('primary',!available && !preview);
    field('help').textContent = available ? '请 AI 生成会用 1 次，' +
      (appendMode ? '会带上草稿里的规则，生成可追加的效果。' : '只发送这段话，从空白开始。')
      : '按例句免费生成。先看预览，再决定要不要玩。';
    field('help').hidden = !!preview && !available;
    field('feedback').classList.toggle('warning',!!message || count > 200);
    const feedback = message.replaceAll('本地解析','按示例生成').replaceAll('手调','自己编辑')
      .replace(/第 (\d+) 条的句式不支持，请参照示例或手动调整。/, '没看懂第 $1 句。点上面的例子，改改数字再试。');
    field('feedback').textContent = count > 200 ? '超过 200 字了，删掉一些再试。'
      : busy ? 'AI 正在读你的想法。你也可以按示例免费生成。' : feedback;
    const firstPreview = preview && $('.preview').hidden;
    field('source').textContent = preview?.source === 'AI 建议' ? 'AI 建议' : '按示例生成';
    $('.preview').hidden = $('section[data-page="prompt"] footer').hidden = !preview;
    field('suggestions').replaceChildren(...(preview?.cards || []).map((card,index) =>
      cardNode(card,mode(),{index,selected:preview.selected[index],preview:true})));
    renderSelection();
    if (firstPreview && dialog.dataset.page === 'prompt') {
      $('.preview').scrollIntoView({block:'start'});
    } else if (message && !preview && !busy && dialog.dataset.page === 'prompt') {
      field('feedback').scrollIntoView({block:'nearest'});
    }
  }

  function picked() {
    const preview = proposals.preview;
    return preview ? preview.cards.filter((_,i) => preview.selected[i]) : [];
  }

  function renderSelection() {
    if (!proposals.preview) return;
    const cards = picked();
    const {issue,shared,night} = plan(cards);
    const conflict = batchIssue([...draft.current.cards,...cards]);
    button('direct').disabled = !!issue;
    button('direct').textContent = shared ? '查看玩法' : '直接开始';
    field('preview-hint').textContent = !cards.length ? '请选一个想玩的效果。'
      : issue || (shared ? '开始前会让你确认影响。' : night ? '入夜的效果要等下次天黑。' : '只玩上面选中的效果。');
    field('preview-hint').classList.toggle('warning',!!issue);
    button('apply').textContent = draft.current.cards.length ? '加入草稿' : '去编辑';
    button('apply').disabled = !cards.length || !!conflict;
    field('add-hint').textContent = conflict ? '不能加入草稿。' + conflict + '仍可单独修改这份预览。' : '';
  }

  function renderState() {
    const {allowed,blocked,issue} = plan(draft.playable(),true);
    const count = allowed.length;
    field('state').textContent = !count && !blocked.length ? '先选一条想玩的规则。'
      : issue || (blocked.length ? '有些规则在这里不能用，原稿会保留。'
      : status.running ? '开始前会让你确认是否换掉正在玩的玩法。' : '');
    button('start').textContent = blocked.length ? (count ? '只玩可用的 ' + count + ' 条' : '当前房间不可用') : '开始玩';
    button('start').disabled = !!issue;
    field('total').textContent = '已选 ' + (count + blocked.length) + '/5 条';
    renderHome();
    renderSelection();
    renderRemix();
  }

  function renderDraft() {
    const { name, cards, selected } = draft.current;
    field('mode').textContent = modeNames[mode()] || '连接中';
    field('name').textContent = name;
    button('draft').textContent = '草稿 ' + cards.length + '/5';
    button('undo').disabled = !draft.history.length;
    button('undo').textContent = draft.history.length ? '撤销 (' + draft.history.length + ')' : '撤销';
    field('empty').hidden = !!cards.length;
    button('remix-draft').hidden = !cards.length;
    field('save-open').disabled = !cards.length;
    dialog.querySelectorAll('[data-act="add"]').forEach(el => { el.disabled = cards.length >= 5; });
    field('cards').replaceChildren(...cards.map((card,index) => cardNode(card,mode(),{index,selected:selected[index]})));
    renderState();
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
    const rule = readTuner(form,mode());
    const art = field('art');
    art.hidden = !isInvention(rule);
    if (!art.hidden) paintShape(art,rule.effect);
    const {card,issue} = checkEdit(rule,draft.current.cards,editIndex);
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
    refreshLibrary(message);
  }

  function refreshLibrary(message) {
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

  function builtIn(id) {
    const item = featured.find(entry => entry.id === id) || presets.find(entry => entry.id === id);
    return {name:item.name, cards:getPlayCards(id)};
  }

  function generated() {
    return {name:previewName(picked(),prompt.value) || '我的新玩法', ...proposals.preview};
  }

  function editCopy(source) {
    const from = dialog.dataset.page;
    const enter = () => {
      if (owner !== scope() || !dialog.open) return;
      remix.reset();
      if (!binding.enter(source)) return page(from);
      origin = from;
      page('remix');
    };
    // A previous playtest can leave an unsaved copy even after the panel closed.
    if (source && session.view().dirty) leaveCopy(enter);
    else enter();
  }

  function leaveCopy(next) {
    session.pause();
    if (!session.view().dirty) return next();
    afterDiscard = next;
    page('leave',button('continue'));
  }

  function continueCopy() {
    afterDiscard = null;
    page('remix');
  }

  function renderRemix() {
    if (dialog.dataset.page !== 'remix') return;
    remix.render();
    const game = selection('remix');
    if (!game) return;
    const {issue, blocked, skipped} = game;
    // The dialog already explains card restrictions. Room locks are panel state.
    const locked = !!issue && !blocked.length && game.allowed.length > 0;
    field('remix-note').textContent = locked ? issue + '可在上方查看工坊动态。'
      : skipped.length ? '未勾选的 ' + skipped.length + ' 条不会启用，另存时会保留。' : '';
    const play = $('.rm-preview > .rm-actions .primary');
    play.inert = locked;
    if (locked) play.disabled = true;
  }

  function selection(from, id) {
    let source;
    if (from === 'home') source = builtIn(id);
    else if (from === 'classic') source = builtIn(presets[choice].id);
    else if (from === 'prompt') source = proposals.preview && generated();
    else if (from === 'remix') source = session.snapshot();
    else if (from === 'draft') source = draft.current;
    return playSelection(from,source,environment(),from === 'remix' ? session.revision : undefined);
  }

  function start(game) {
    if (!dialog.open || owner !== scope() || !game || game.issue) return;
    const result = onStart(game.allowed,game.name);
    if (result === true || result === 'pending') return onClose();
    const error = {classic:'home-hint',prompt:'preview-hint',draft:'state',review:'review-error',remix:'remix-note'};
    const hint = dialog.dataset.page === 'home' ? $('.wwh-hint') : field(error[dialog.dataset.page]);
    hint.textContent = '未能开始。请检查连接和房间版本，或先把玩法存到本机。';
  }

  function reviewImpact(id) {
    if (!dialog.open || owner !== scope()) return;
    const from = dialog.dataset.page;
    if (from === 'remix') {
      if (session.pending) return;
      session.pause();
    }
    const game = selection(from,id);
    if (!game || game.issue) return renderState();
    if (!game.confirm) return start(game);
    review = game;
    button('accept').disabled = false;
    const {allowed,blocked,skipped,vote,running,night,name} = game;
    field('review-error').textContent = '';
    field('review-title').textContent = blocked.length ? '只玩可用的规则？' : '要开始「' + name + '」吗？';
    const hints = [];
    if (running) hints.push('开始后会换掉你正在玩的玩法。');
    if (blocked.length) hints.push('只开启下面 ' + allowed.length + ' 条个人规则，其余留在草稿里。');
    if (skipped.length) hints.push('只开启勾选的效果，未选的 ' + skipped.length + ' 条不会生效。');
    if (night) hints.push('入夜的效果要等下次天黑。');
    if (vote) {
      if (allowed.some(c => c.effect?.kind === 'block')) hints.push('自创方块会影响所有靠近的玩家。');
      if (allowed.some(c => ['weather','spawn'].includes(c.effect?.kind))) hints.push('怪物和雷击可能伤到大家。');
      hints.push('个人规则、药水和额外掉落只归你。多人时，发起人已算一票，20 秒内须全员同意。拒绝、超时或成员变化会取消。只有你时，确认就能开始。任何人都能停止。');
    }
    field('review-hint').textContent = hints.join('') || '看看下面的变化，再决定要不要开始。';
    field('review-cards').replaceChildren(...allowed.map(card => cardNode(card,mode())));
    field('skipped').textContent = skipped.length ? '未勾选，暂不开启：' + skipped.map(describeCard).join('') : '';
    field('blocked').replaceChildren(...blocked.map(card => cardNode(card,mode())));
    button('accept').textContent = vote ? '请大家确认' : blocked.length ? '只开启个人规则' : running ? '确认替换' : '确认开始';
    page('review',button('cancel-review'));
  }

  function accept() {
    if (!review || dialog.dataset.page !== 'review') return;
    const fresh = selection(review.from,$('.wwh-card[aria-pressed=true]').dataset.play);
    if (!fresh || fresh.issue || JSON.stringify(fresh) !== JSON.stringify(review)) {
      field('review-error').textContent = fresh?.issue || '玩法或房间有变化，请返回后重新确认。';
      button('accept').disabled = true;
      button('cancel-review').focus();
      return;
    }
    start(fresh);
  }

  function inspect() {
    if (dialog.dataset.page === 'leave') return;
    if (dialog.dataset.page !== 'status') previousPage = dialog.dataset.page;
    page('status');
    status.inspect();
  }

  function exit(next) {
    const from = dialog.dataset.page === 'status' ? previousPage : dialog.dataset.page;
    if (from === 'remix' || (from === 'review' && review?.from === 'remix')) leaveCopy(next);
    else next();
  }

  const actions = {
    close: () => exit(onClose), stop:onStop, works: () => showLibrary(), draft: () => page('draft'),
    home: () => exit(() => page('home')),
    settings: () => page('draft'),
    choose,
    play: () => reviewImpact(),
    prompt: () => openPrompt(dialog.dataset.page !== 'classic'),
    create: () => openPrompt(false),
    'remix-classic': () => editCopy(builtIn(presets[choice].id)),
    'remix-work': i => editCopy(library.works[i]),
    'remix-preview': () => editCopy(generated()),
    'remix-draft': () => editCopy(draft.current),
    resume: () => editCopy(),
    continue: continueCopy,
    'save-copy'() { continueCopy(); remix.openSave(); },
    discard() {
      const next = afterDiscard;
      afterDiscard = null;
      session.clear();
      remix.reset();
      next();
    },
    sample(i) {
      prompt.value = allExamples[i].text;
      $('details').open = false;
      describe();
      if (matchMedia('(pointer: fine)').matches) prompt.focus();
    },
    direct:reviewImpact,
    local: () => proposals.local(prompt.value),
    generate: () => proposals.generate(prompt.value, appendMode ? draft.current.cards : []),
    apply() {
      const cards = picked();
      if (cards.length && draft.append(cards,previewName(cards,prompt.value))) commitDraft();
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
    accept,
    'cancel-review':() => page(review.from),
    status:inspect,
    back:() => page(previousPage),
    agree:() => status.vote(true),
    decline:() => status.vote(false),
    'stop-shared':status.stopShared,
  };

  $('.choices').addEventListener('keydown', e => {
    const step = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-1,ArrowDown:1}[e.key];
    if (!step || e.isComposing || composing) return;
    e.preventDefault();
    choose((choice + step + choices.length) % choices.length);
    choices[choice].focus();
  });
  dialog.addEventListener('keydown', e => {
    if (e.code !== 'F8' || e.repeat || e.isComposing || composing || e.keyCode === 229 ||
        e.target.closest('input,textarea,[contenteditable]')) return;
    e.preventDefault();
    if (owner === scope()) inspect();
  });
  // Home and remix own their button handlers. Guard them before they receive the click.
  dialog.addEventListener('click', e => {
    if (!dialog.open || owner !== scope() || composing || e.target.closest('[hidden]')) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);
  dialog.addEventListener('click', e => {
    const target = e.target.closest('button[data-act]');
    if (!target || target.disabled || !Object.hasOwn(actions,target.dataset.act)) return;
    actions[target.dataset.act](Number(target.dataset.index));
  });
  dialog.addEventListener('change', ({ target }) => {
    if (!dialog.open || owner !== scope()) return;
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
  dialog.addEventListener('cancel', e => {
    e.preventDefault();
    if (composing) return;
    if (dialog.dataset.page === 'leave') continueCopy();
    else if (dialog.dataset.page === 'review') actions['cancel-review']();
    else if (dialog.dataset.page === 'status' && previousPage !== 'home') actions.back();
    else actions.close();
  });
  prompt.addEventListener('input', describe);
  form.addEventListener('input', checkTune);
  form.addEventListener('submit', e => e.preventDefault());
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
      clear();
      owner = scope();
      draft = new WorldDraft();
    }
    home.select('jump');
    choose(0);
    renderDraft();
    page('home');
    update(state);
    const p = status.room.proposal;
    if (inspectRoom || (p && !p.voted && !p.own)) inspect();
    dialog.showModal();
    viewport();
    if (dialog.dataset.page === 'home') home.focus();
    globalThis.visualViewport?.addEventListener('resize', viewport);
    globalThis.visualViewport?.addEventListener('scroll', viewport);
  }

  function close() {
    binding.close();
    afterDiscard = confirmation = review = null;
    origin = 'home';
    composing = false;
    dialog.close();
    if (hud.contains(document.activeElement)) document.activeElement.blur();
    globalThis.visualViewport?.removeEventListener('resize', viewport);
    globalThis.visualViewport?.removeEventListener('scroll', viewport);
  }

  function clear() {
    binding.close();
    session.clear();
    remix.reset();
    owner = draft = library = afterDiscard = confirmation = review = null;
    prompt.value = workInput.value = '';
    for (const id of ['name','works','cards','work-message','confirm-message','suggestions',
      'feedback','review-title','review-cards','blocked','skipped','remix-note']) field(id).replaceChildren();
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

  return { open, close, clear, receive:binding.receive, update, roomState };
}
