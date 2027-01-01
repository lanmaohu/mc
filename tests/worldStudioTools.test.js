import assert from 'node:assert/strict';
import test from 'node:test';
import { openLibrary } from '../scripts/worldWorkshop/draft.js';
import { createPanelTools } from '../scripts/worldWorkshop/panelTools.js';
import { powerExamples } from '../scripts/worldWorkshop/panelView.js';
import { parseLocal } from '../scripts/worldWorkshop/rules.js';

const powers = powerExamples.map(({ text }) => parseLocal(text).cards[0]);
const legacy = parseLocal('入夜时夜视 20 秒。').cards[0];
const work = (name, cards = [legacy]) => ({ name, cards, selected: cards.map((_, i) => i % 2 === 0) });

// Use real events and the existing form reader. Only the controls accessed by
// the reader need a stand-in for HTMLFormControlsCollection in Node.
class Element extends EventTarget {
  dataset = {};
  style = {};
  children = [];
  constructor(tag) {
    super();
    if (tag === 'form') {
      const fields = this.elements = {};
      fields.namedItem = name => fields[name] ??= { name, options: [], dataset: {} };
      for (const name of ['target', 'shape', 'subject']) fields.namedItem(name);
      const tips = {};
      this.querySelector = id => tips[id] ??= new Element();
      this.querySelectorAll = () => [];
    }
  }
  append(...nodes) {
    for (const child of nodes) child.parentElement = this;
    this.children.push(...nodes);
  }
  replaceChildren() { this.children = []; }
  remove() { this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1); }
  after(node) {
    node.parentElement = this.parentElement;
    const siblings = this.parentElement.children;
    siblings.splice(siblings.indexOf(this) + 1, 0, node);
  }
  all() { return [this, ...this.children.flatMap(child => child.all())]; }
  contains(el) { return this.all().includes(el); }
  setAttribute(name, value) { this[name] = value; }
  removeAttribute(name) { delete this[name]; }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
  select() {}
  focus() {}
  scrollIntoView() {}
}

function fixture(t, snapshot = work('初稿')) {
  const files = new Map();
  const storage = { getItem: key => files.get(key) ?? null, setItem: (key, value) => files.set(key, value) };
  for (const [key, value] of Object.entries({ document: { createElement: tag => new Element(tag) }, localStorage: storage })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }
  const root = new Element();
  const state = { owner: 'solo', revision: 0, mode: 'solo', snapshot };
  const studio = {
    view: () => structuredClone(state),
    saved(name) { state.saved = name; },
    edit(index, card) { state.edit = { index, card }; return true; }
  };
  const tools = createPanelTools({
    root, studio, scope: () => state.owner, mode: () => state.mode,
    load: w => { state.loaded = w; }, notify: m => { state.notice = m; }, dismiss: () => { state.closed = true; }
  });
  const find = name => root.all().find(el => el.dataset.tool === name || el.id === 'ww-' + name);
  const click = name => find(name).click();
  const text = () => root.all().map(n => n.textContent).join(' ');
  return { ...tools, root, state, files, find, click, text };
}

test('SM-3 | naming guards IME, cancels stale overwrite and commits only a confirmed name', t => {
  const { open, find, click, state, root } = fixture(t, work('原名', powers));
  openLibrary('solo').save(work('原名'));
  open('save');
  const input = find('work-name');
  input.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Enter', isComposing: true }));
  assert.equal(find('confirm'), undefined);
  click('save');
  const previous = find('confirm');
  input.value = '   ';
  input.dispatchEvent(new Event('input'));
  assert.equal(find('confirm'), undefined);
  previous.click();
  click('save');
  assert.equal(input['aria-invalid'], 'true');
  assert.deepEqual(openLibrary('solo').works, [work('原名')]);
  input.value = ' 原名 ';
  input.dispatchEvent(new Event('input'));
  click('save');
  click('confirm');
  assert.equal(state.saved, '原名');
  assert.equal(state.closed, true);
  assert.equal(root.children.length, 0);
  assert.deepEqual(openLibrary('solo').works, [work('原名', powers)]);
});

test('SM-3/4 | editable V1 work and all V2 powers survive save/load, including selection and literal names', t => {
  const current = work('<b>月影</b>', powers);
  const { open, click, state, files, root } = fixture(t, current);
  openLibrary('solo').save(work('经典'));
  const old = files.get('world-workshop:solo');
  open('save');
  click('save');
  assert.equal(files.get('world-workshop:solo'), old);
  assert.deepEqual(openLibrary('solo').works, [current, work('经典')]);
  open('works');
  assert.ok(root.all().some(el => el.textContent === current.name && !el.innerHTML));
  click('load');
  assert.deepEqual(state.loaded, current);
  click('delete');
  click('cancel');
  assert.equal(openLibrary('solo').works.length, 2);
  click('delete');
  click('confirm');
  assert.deepEqual(openLibrary('solo').works, [work('经典')]);
  state.owner = 'account';
  open('works');
  assert.ok(!root.all().some(el => el.textContent === '经典'));
});

test('SM-3 | two-tab races on overwrite and delete preserve newer data and allow fresh confirmation', t => {
  const { open, click, state, find, text } = fixture(t);
  openLibrary('solo').save(work('初稿'));
  open('save');
  click('save');
  const newer = work('初稿', powers);
  openLibrary('solo').save(newer);
  click('confirm');
  assert.equal(state.saved, undefined);
  assert.equal(find('work-name').value, '初稿');
  assert.match(text(), /已更改/);
  assert.deepEqual(openLibrary('solo').works, [newer]);
  open('works');
  click('delete');
  openLibrary('solo').save(work('新作品'));
  click('confirm');
  assert.deepEqual(openLibrary('solo').works, [work('新作品'), newer]);
  assert.equal(find('confirm'), undefined);
  assert.match(text(), /已更改/);
});

test('SM-3 | stale scope, stale draft, closed slot and malformed storage cannot write or load', t => {
  const { open, clear, state, files, click, find, text } = fixture(t);
  open('save');
  state.owner = 'new';
  click('save');
  assert.equal(files.size, 0);
  open('save');
  state.revision++;
  click('save');
  assert.equal(files.size, 0);
  openLibrary('new').save(work('旧房间'));
  open('works');
  const stale = find('load');
  clear();
  stale.click();
  assert.equal(state.loaded, undefined);
  files.set('world-workshop:new', '{');
  open('save');
  assert.equal(find('save'), undefined);
  assert.match(text(), /无法读取/);
  assert.equal(files.get('world-workshop:new'), '{');
});

test('SM-3 | manual addition uses batch validation and appends with index -1', t => {
  const { open, click, find, state, text } = fixture(t, work('空白', []));
  open('tune', -1);
  click('commit');
  assert.equal(state.edit.index, -1);
  state.snapshot = work('重复', [state.edit.card]);
  open('tune', -1);
  assert.equal(find('commit').disabled, true);
  assert.match(text(), /重复/);
  assert.equal(find('remove'), undefined);
  const form = find('tuner');
  form.elements.duration.value = '5';
  form.dispatchEvent(new Event('change'));
  assert.equal(find('commit').disabled, false);
  click('commit');
  assert.equal(state.edit.card.duration, 5);
});

test('SM-3/4 | tune a saved wolf into a rabbit in survival, preserve other powers, confirm removal', t => {
  const { open, click, find, state, text } = fixture(t, work('三种能力', powers));
  state.mode = 'survival';
  open('tune', 1);
  const form = find('tuner');
  assert.equal(form.elements.form1.value, 'wolf');
  form.elements.form1.value = 'rabbit';
  form.dispatchEvent(new Event('input'));
  assert.match(text(), /生存房/);
  click('commit');
  const expected = structuredClone(powers[1]);
  expected.effect.effects[0].form = 'rabbit';
  assert.deepEqual(state.edit, { index: 1, card: expected });
  assert.deepEqual(state.snapshot, work('三种能力', powers));
  open('tune', 2);
  click('remove');
  click('confirm');
  assert.deepEqual(state.edit, { index: 2, card: null });
});
