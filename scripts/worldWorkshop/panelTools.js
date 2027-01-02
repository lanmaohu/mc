import { openLibrary, workName } from './draft.js';
import { describeCard, isInvention, restriction } from './rules.js';
import { paintShape } from './panelArt.js';
import { checkEdit, fillTuner, readTuner, tunerMarkup } from './panelTune.js';
import { effectLabel } from './panelView.js';

function node(tag, text = '', className = '') {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

export function createPanelTools({ root, studio, scope, mode, dismiss, load, notify }) {
  let listeners;

  function clear() {
    listeners?.abort();
    listeners = null;
    root.replaceChildren();
  }

  function finish(message) {
    clear();
    dismiss();
    notify(message);
  }

  function open(kind, index = -1, retry) {
    clear();
    listeners = new AbortController();
    const { signal } = listeners;
    const owner = scope();
    const { snapshot, revision } = studio.view();
    const title = node('h3', kind === 'works' ? '我的作品（本机保存）' : kind === 'save' ? '存到作品库（仅存草稿）'
      : index === -1 ? '手动搭一条规则' : '调参数（第 ' + (index + 1) + ' 条）');
    const message = node('p', '', 'warning');
    message.setAttribute('role', 'status');
    root.append(title);

    function button(tool, text, click, style) {
      const el = node('button', text, style);
      el.type = 'button';
      el.dataset.tool = tool;
      el.addEventListener('click', () => {
        if (el.disabled || !root.contains(el)) return;
        if (owner !== scope() || revision !== studio.view().revision) {
          finish('当前作品已切换，请重新打开。');
          return;
        }
        click(el);
      }, { signal });
      return el;
    }

    // One confirmation, directly below its trigger, even in a long library.
    let cancel;
    function ask(trigger, question, label, commit) {
      cancel?.();
      const bar = node('div', '', 'row tool-confirm');
      const back = button('cancel', '取消', () => { cancel(); trigger.focus(); });
      bar.append(node('strong', question), back, button('confirm', label, commit, 'danger'));
      trigger.disabled = true;
      trigger.parentElement.after(bar);
      cancel = () => {
        bar.remove();
        trigger.disabled = false;
        cancel = null;
      };
      back.focus({ preventScroll: true });
      bar.scrollIntoView({ block: 'nearest' });
    }

    if (kind === 'tune') {
      const adding = index === -1;
      const form = node('form');
      form.id = 'ww-tuner';
      form.noValidate = true;
      form.innerHTML = tunerMarkup;
      form.addEventListener('submit', e => e.preventDefault(), { signal });
      const art = form.querySelector('#ww-art');
      const limit = node('p', '', 'warning');
      const actions = node('div', '', 'row tool-actions');
      const apply = button('commit', adding ? '添加规则' : '应用修改', () => {
        const card = check();
        if (card) edit(card);
      }, 'primary');
      if (!adding) actions.append(button('remove', '移除', el =>
        ask(el, '移除这条规则？', '确认移除', () => edit(null)), 'danger'));
      actions.append(apply);
      root.append(form, limit, message, actions);

      function edit(card) {
        if (!studio.edit(index, card)) return finish('规则未能更新，请重试。');
        finish(!card ? '已移除规则' : adding ? '已添加规则' : '规则已更新');
      }

      function check() {
        cancel?.();
        const rule = readTuner(form, mode());
        art.hidden = !isInvention(rule);
        if (!art.hidden) paintShape(art, rule.effect);
        const { card, issue } = checkEdit(rule, snapshot.cards, adding ? undefined : index);
        limit.textContent = issue ? '' : restriction(card, mode());
        message.className = issue ? 'warning' : 'result';
        message.textContent = issue || describeCard(card);
        apply.disabled = Boolean(issue);
        return issue ? null : card;
      }

      fillTuner(form, snapshot.cards[index]);
      check();
      form.addEventListener('input', check, { signal });
      form.addEventListener('change', check, { signal });
      return;
    }

    let library;
    try {
      library = openLibrary(owner);
    } catch {
      message.textContent = '无法读取本机作品，仍可编辑和试玩。';
      root.append(message);
      return;
    }
    if (library.damagedCount) root.append(node('p', '已隔离 ' + library.damagedCount + ' 件损坏的作品。', 'warning'));
    message.textContent = retry?.message ?? '';

    // Retain the opened library through confirmation. Its write guard checks
    // both versions against the original snapshot before touching storage.
    function write(operation, name) {
      try {
        operation();
        return true;
      } catch {
        open(kind, index, { name, message: '保存空间不足或作品已更改，请核对后重试。' });
        return false;
      }
    }

    if (kind === 'works') {
      const list = node('div', '', 'stack');
      list.id = 'ww-works';
      root.append(message, list);
      if (!library.works.length) list.append(node('p', '还没有保存的作品，编辑好点「存到作品库」即可存下来。'));
      for (const work of library.works) {
        const row = node('div', '', 'row tool-work');
        const summary = node('div');
        summary.append(node('strong', work.name), node('p', work.cards.map(effectLabel).join('、')));
        const choose = button('load', '载入', () => load(work));
        const remove = button('delete', '删除', el => ask(el, '删除「' + work.name + '」？', '确认删除', () => {
          if (write(() => library.remove(work.name))) open('works');
        }), 'danger');
        choose.setAttribute('aria-label', '载入作品 ' + work.name);
        remove.setAttribute('aria-label', '删除作品 ' + work.name);
        row.append(summary, choose, remove);
        list.append(row);
      }
      return;
    }

    const row = node('div', '', 'row tool-save');
    const input = node('input');
    input.id = 'ww-work-name';
    input.type = 'text';
    input.maxLength = 256;
    input.autocomplete = 'off';
    input.placeholder = '作品名，1–20 字';
    input.setAttribute('aria-label', '作品名称');
    input.value = retry?.name ?? snapshot.name;
    const save = button('save', '保存', el => {
      const name = workName(input.value);
      if (!name) {
        message.textContent = '请输入 1–20 字的作品名称。';
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        return;
      }
      function commit() {
        if (!write(() => library.save({ ...snapshot, name }), name)) return;
        studio.saved(name);
        finish('已保存「' + name + '」');
      }
      if (library.works.some(work => work.name === name)) ask(el, '覆盖「' + name + '」？', '确认覆盖', commit);
      else commit();
    }, 'primary');
    save.disabled = !snapshot.cards.length;
    input.addEventListener('input', () => {
      cancel?.();
      message.textContent = '';
      input.removeAttribute('aria-invalid');
    }, { signal });
    input.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.repeat || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      save.click();
    }, { signal });
    row.append(input, save);
    root.append(row, message);
    input.focus({ preventScroll: true });
    input.select();
  }

  return { open, clear };
}
