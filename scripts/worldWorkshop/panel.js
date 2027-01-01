import { allExamples, cardNode, markup, modeNames } from './panelView.js';
import { featured, getPlayCards, presets } from './playOptions.js';
import { createStudio } from './studioSession.js';
import { createPanelTools } from './panelTools.js';
import { composeAction, nextCover, playRequest, reviewText } from './studioActions.js';
import { createStatus } from './panelStatus.js';
import { describeCard } from './rules.js';
import './panel.css';
import './panelTools.css';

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

  const field = id => dialog.querySelector('#ww-' + id);
  const button = action => dialog.querySelector('[data-act="' + action + '"]');
  const prompt = field('prompt');
  const status = createStatus({ dialog, hud, field, button, mode, onInspect, onStopShared, onVote, onStop, onDrink });
  const studio = createStudio({ online, send, scope }, render);
  const tools = createPanelTools({ root:field('tools'), studio, scope, mode, dismiss, load, notify });
  let owner, slot = '', confirmation, composing = false, append = false;
  let toolKind, drawn, question, feedback = '', returnFocus;
  const current = () => dialog.open && owner === scope();
  const reveal = el => el.scrollIntoView({block:'nearest', inline:'nearest'});
  const play = view => playRequest(view, mode(), status);

  // There is one optional section, never a stack of pages. The prompt stays mounted.
  function expand(name) {
    if (slot) field(slot).hidden = true;
    if (slot === 'examples') field(slot).querySelector('details').open = false;
    if (slot === 'tools') tools.clear();
    if (slot === 'confirm') {
      confirmation = null;
      field('confirm-message').textContent = '';
    }
    if (!slot && name) returnFocus = document.activeElement;
    slot = dialog.dataset.slot = name;
    field('slots').hidden = !name;
    button('dismiss').hidden = name === 'confirm';
    if (name) field(name).hidden = false;
    render();
    if (name) requestAnimationFrame(() => {
      if (current() && slot === name) {
        const target = field('slots');
        if (target.offsetHeight > field('body').clientHeight) target.scrollIntoView({block:'start'});
        else reveal(target);
      }
    });
  }

  function dismiss() {
    expand('');
    if (returnFocus?.isConnected && returnFocus.offsetWidth && !returnFocus.disabled) {
      returnFocus.focus({preventScroll:true});
    }
    returnFocus = null;
  }

  function notify(message) {
    feedback = message;
    field('feedback').textContent = message;
  }

  function ask(text, label, accept) {
    expand('confirm');
    confirmation = accept;
    field('confirm-message').textContent = text;
    button('accept').textContent = label;
    button('cancel').focus({preventScroll:true});
  }

  function load(snapshot) {
    const view = studio.view();
    const replace = () => {
      dismiss();
      append = false;
      feedback = '';
      if (!snapshot) studio.reset();
      else if (!studio.load(snapshot)) return notify('无法打开这个作品，请重新选择。');
      field('body').scrollTop = 0;
      focusEditor();
    };
    if (view.dirty || view.input.trim()) {
      ask('当前修改还没保存，' + (snapshot ? '要打开「' + snapshot.name + '」吗？' : '要重新开始吗？'),
        snapshot ? '替换草稿' : '重新开始', replace);
    } else replace();
  }

  function focusEditor() {
    if (matchMedia('(pointer: fine)').matches) prompt.focus({preventScroll:true});
    else button('close').focus({preventScroll:true});
  }

  function renderComposer(view) {
    const active = !!view.snapshot.cards.length;
    const action = composeAction(view, append);
    const locked = slot === 'confirm' || slot === 'tools';
    const submit = button('generate');
    submit.classList.toggle('primary', !active);
    submit.textContent = view.busy ? '处理中…' : action.label;
    submit.disabled = locked || action.disabled;
    submit.title = action.ai ? '发出请求后，追问、失败或取消也可能使用 1 次。' : '按例句格式在本机解析';
    const local = button('local');
    local.hidden = !action.ai || view.busy || (active && view.snapshot.cards.length >= 5);
    local.textContent = active ? '免费添加' : '免费生成';
    local.disabled = locked || action.disabled;
    prompt.placeholder = action.placeholder;
    prompt.setAttribute('aria-invalid',String(action.length > 200));
    prompt.readOnly = locked || view.busy;
    if (!composing && prompt.value !== view.input) prompt.value = view.input;
    field('count').textContent = action.length ? action.length + '/200' : '';
    field('quota').textContent = !online() ? '' : view.remaining == null ? '本地模式' : '今日余 ' + view.remaining + ' 次';
    field('feedback').textContent = action.length > 200 ? '最多 200 字，请缩短描述。' : feedback || view.message || '';
    button('more').textContent = active ? '例子与手调' : '更多例子';
    button('more').setAttribute('aria-expanded', String(slot === 'examples'));
  }

  function renderChoices(view) {
    const list = field('choices');
    field('question').textContent = view.question || '';
    list.replaceChildren(...view.choices.map(({label}, index) => {
      const el = document.createElement('button');
      el.dataset.act = 'choose';
      el.dataset.index = index;
      el.disabled = view.busy;
      el.textContent = label;
      return el;
    }));
    const log = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = '修改记录';
    log.append(summary);
    const line = text => {
      const p = document.createElement('p');
      p.textContent = text;
      log.append(p);
    };
    for (const {before,after} of view.changes ?? []) {
      line([before ? describeCard(before) : '新增', after ? describeCard(after) : '已移除'].join(' → '));
    }
    for (const {text,reply} of view.history ?? []) line(text + ' · ' + reply);
    field('history').replaceChildren(...(log.childElementCount > 1 ? [log] : []));
    button('restore').disabled = view.busy || !view.canUndo;
  }

  function render() {
    if (!current()) return;
    const view = studio.view();
    const { snapshot, revision, busy } = view;
    const active = !!snapshot.cards.length;
    if (!active || !view.input) append = false;
    const locked = busy || slot === 'confirm' || slot === 'tools';
    dialog.dataset.active = String(active);
    field('mode').textContent = modeNames[mode()];
    field('current').hidden = !active;
    field('featured').hidden = active;
    field('name').textContent = snapshot.name || '我的玩法';
    if (drawn !== revision) {
      drawn = revision;
      const cards = field('cards');
      const focused = cards.contains(document.activeElement) ? document.activeElement.dataset : null;
      cards.replaceChildren(...snapshot.cards.map((card,index) =>
        cardNode(card,mode(),{index,selected:snapshot.selected[index]})));
      if (focused?.act === 'toggle') cards.querySelector('[data-index="' + focused.index + '"][data-act=toggle]')?.focus({preventScroll:true});
    }
    for (const key of ['save','new','more','quick']) button(key).disabled = locked;
    button('works').disabled = busy || slot === 'confirm';
    button('status').setAttribute('aria-expanded',String(slot === 'status'));
    button('works').setAttribute('aria-expanded',String(slot === 'tools' && toolKind === 'works'));
    button('undo').disabled = locked || !view.canUndo;
    button('undo-empty').hidden = active || !view.canUndo;
    button('undo-empty').disabled = locked;
    button('quick').setAttribute('aria-expanded',String(slot === 'quick'));
    button('add').disabled = snapshot.cards.length >= 5;
    for (const el of dialog.querySelectorAll('[data-act=play],[data-act=toggle],[data-act=edit]')) el.disabled = locked;
    const game = play(view);
    button('start').disabled = locked || !!game.issue;
    field('state').textContent = !active ? '' : game.issue ||
      (game.blocked.length ? '有 ' + game.blocked.length + ' 条受限，只能开启可用规则。' : '');
    renderComposer(view);
    const next = view.question || '';
    const changed = next !== question;
    question = next;
    if (slot === 'quick') renderChoices(view);
    else if (changed && next && !slot) expand('quick');
  }

  function submit(local) {
    const view = studio.view();
    const action = composeAction(view,append);
    if (action.disabled || composing || slot === 'confirm' || slot === 'tools') return;
    if (slot) dismiss();
    feedback = '';
    if (!local && action.revise) studio.revise();
    else studio.generate(local || !action.ai, !!view.snapshot.cards.length);
  }

  function start(game) {
    if (!current() || !game || game.issue || studio.view().busy) return;
    const result = onStart(game.allowed,game.name);
    if (result === true || result === 'pending') onClose();
    else notify('未能开始，请检查连接和房间版本。');
  }

  function review() {
    const game = play(studio.view());
    if (game.issue) return render();
    if (!game.confirm) return start(game);
    const {text,label} = reviewText(game);
    ask(text,label,() => {
      const fresh = play(studio.view());
      dismiss();
      if (JSON.stringify(game) !== JSON.stringify(fresh)) {
        return notify(fresh.issue || '玩法或房间已变化，请重新确认。');
      }
      start(fresh);
    });
  }

  function inspect() {
    expand('status');
    status.inspect();
  }

  function openTool(kind, index) {
    toolKind = kind;
    expand('tools');
    tools.open(kind,index);
  }

  const actions = {
    close:onClose, dismiss, cancel:dismiss, accept:() => confirmation?.(),
    works:() => slot === 'tools' && toolKind === 'works' ? dismiss() : openTool('works'), save:() => openTool('save'),
    edit:index => openTool('tune',index), add:() => openTool('tune',-1),
    new:() => load(null), start:review,
    undo:() => { dismiss(); studio.undo(); },
    'undo-empty':() => actions.undo(),
    restore:() => { dismiss(); studio.restore(); },
    more:() => slot === 'examples' ? dismiss() : expand('examples'),
    quick:() => slot === 'quick' ? dismiss() : expand('quick'),
    choose:index => { dismiss(); studio.choose(index); },
    play(_, id) {
      const item = [...featured, ...presets].find(option => option.id === id);
      if (item) load({name:item.name, cards:getPlayCards(id)});
    },
    sample(index) {
      const text = allExamples[index]?.text;
      if (!text) return;
      append = true;
      studio.setInput(text);
      dismiss();
      prompt.focus();
      prompt.setSelectionRange(text.length,text.length);
      reveal(prompt);
    },
    local:() => submit(true), generate:() => submit(false),
    status:() => slot === 'status' ? dismiss() : inspect(),
    agree:() => status.vote(true), decline:() => status.vote(false),
    stop:onStop, 'stop-shared':status.stopShared,
  };

  dialog.addEventListener('click', e => {
    if (!current() || composing || e.target.closest('[hidden]')) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);
  dialog.addEventListener('click', e => {
    const target = e.target.closest('button[data-act]');
    if (!target || target.disabled || !Object.hasOwn(actions,target.dataset.act)) return;
    feedback = '';
    actions[target.dataset.act](Number(target.dataset.index),target.dataset.play);
  });
  dialog.addEventListener('change', ({target}) => {
    if (current() && target.dataset.act === 'toggle' && !target.disabled) {
      feedback = '';
      studio.toggle(Number(target.dataset.index));
    }
  });
  function input() {
    if (!current() || composing) return;
    feedback = '';
    if (!prompt.value) append = false;
    studio.setInput(prompt.value);
    renderComposer(studio.view());
  }
  prompt.addEventListener('input',input);
  dialog.addEventListener('compositionstart', () => { composing = true; });
  dialog.addEventListener('compositionend', e => {
    composing = false;
    if (e.target === prompt) input();
  });
  dialog.addEventListener('keydown', e => {
    if (!current() || composing || e.isComposing || e.keyCode === 229 || e.repeat) return;
    if (e.target === prompt && e.key === 'Enter' && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      if (!button('generate').disabled) submit(false);
    } else if (e.code === 'F8' && !e.target.closest('input, textarea, [contenteditable]')) {
      e.preventDefault();
      actions.status();
    } else if (field('featured').contains(e.target)) {
      const covers = [...field('featured').querySelectorAll('[data-play]')];
      const index = nextCover(e.key,covers.indexOf(e.target),covers.length);
      if (index !== null) {
        e.preventDefault();
        covers[index].focus();
      }
    }
  });
  dialog.addEventListener('cancel', e => {
    e.preventDefault();
    if (composing) return;
    if (slot) dismiss();
    else onClose();
  });

  function viewport() {
    const view = globalThis.visualViewport;
    if (!view || !dialog.open) return;
    dialog.style.setProperty('--view-h', view.height + 'px');
    dialog.style.setProperty('--view-y', view.offsetTop + 'px');
    dialog.classList.toggle('short', view.height < 510);
    const el = document.activeElement;
    if (view.height < 510 && dialog.contains(el) && el.matches('input,textarea,select')) reveal(el);
  }

  function open(state, inspectRoom = false) {
    if (owner != null && owner !== scope()) clear();
    owner = scope();
    status.update(state);
    studio.open();
    // Avoid opening the mobile keyboard before the player chooses to type.
    button('close').autofocus = true;
    dialog.showModal();
    viewport();
    field('body').scrollTop = 0;
    render();
    const p = status.room.proposal;
    if (inspectRoom || (p && !p.voted && !p.own)) inspect();
    else focusEditor();
    globalThis.visualViewport?.addEventListener('resize', viewport);
    globalThis.visualViewport?.addEventListener('scroll', viewport);
  }

  function close() {
    dialog.close();
    studio.close();
    expand('');
    returnFocus = null;
    composing = false;
    feedback = '';
    if (hud.contains(document.activeElement)) document.activeElement.blur();
    globalThis.visualViewport?.removeEventListener('resize', viewport);
    globalThis.visualViewport?.removeEventListener('scroll', viewport);
  }

  function clear() {
    owner = drawn = question = null;
    append = false;
    studio.clear();
    status.reset();
    tools.clear();
    prompt.value = '';
    for (const id of ['name','cards','feedback','state','history','choices','question','confirm-message',
      'message','room-name','author','room-cards','details','live']) field(id).replaceChildren();
  }

  function update(state) {
    const changed = status.running !== !!state.running;
    status.update(state);
    if (changed) render();
  }

  function roomState(next) {
    const previous = status.room;
    status.roomState(next);
    if (!current()) return;
    const p = next?.proposal;
    if (p && p.proposalId !== previous.proposal?.proposalId && !p.own && !p.voted && !slot && !composing) inspect();
    else if (previous.proposal?.proposalId !== p?.proposalId || previous.shared?.runId !== next?.shared?.runId) render();
  }

  return { open, close, clear, receive:studio.receive, update, roomState };
}
