import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRolePicker } from '../scripts/rolePicker.js';

class FakeEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.bubbles = init.bubbles ?? false;
    this.cancelable = init.cancelable ?? true;
    this.key = init.key;
    this.code = init.code;
    this.repeat = init.repeat ?? false;
    this.pointerType = init.pointerType;
    this.defaultPrevented = false;
  }

  preventDefault() {
    if (this.cancelable) this.defaultPrevented = true;
  }
}

class FakeElement {
  constructor(documentRef, tagName) {
    this.ownerDocument = documentRef;
    this.tagName = tagName.toUpperCase();
    this.nodeType = 1;
    this.children = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.listeners = new Map();
    this.className = '';
    this.textContent = '';
    this.disabled = false;
    this.type = '';
    this.tabIndex = 0;
    this.cloneDepth = null;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index === -1) throw new Error('child is not attached');
    this.children.splice(index, 1);
    child.parentNode = null;
    return child;
  }

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) || [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type, listener) {
    const listeners = this.listeners.get(type) || [];
    this.listeners.set(type, listeners.filter(candidate => candidate !== listener));
  }

  dispatchEvent(event) {
    for (const listener of [...(this.listeners.get(event.type) || [])]) {
      listener.call(this, event);
    }
    return !event.defaultPrevented;
  }

  click() {
    if (this.disabled) return;
    this.dispatchEvent(new FakeEvent('click', { bubbles: true }));
  }

  cloneNode(deep = false) {
    const clone = new FakeElement(this.ownerDocument, this.tagName);
    clone.className = this.className;
    clone.cloneDepth = deep;
    clone.textContent = deep ? this.textContent : '';
    for (const [name, value] of this.attributes) clone.attributes.set(name, value);
    if (deep) {
      for (const child of this.children) clone.appendChild(child.cloneNode(true));
    }
    return clone;
  }
}

class FakeDocument {
  createElement(tagName) {
    return new FakeElement(this, tagName);
  }
}

function setup(options) {
  const documentRef = new FakeDocument();
  const container = documentRef.createElement('div');
  const calls = [];
  const picker = createRolePicker(container, {
    ...options,
    onSelect(id) {
      calls.push(id);
      if (options?.onSelect) options.onSelect(id);
    }
  });
  const root = container.children[0];
  const buttons = root.children;
  return { container, root, buttons, calls, picker };
}

function byId(buttons, id) {
  return buttons.find(button => button.getAttribute('data-role-id') === id);
}

function isSelected(button) {
  return button.className.split(/\s+/).includes('role-picker__button--selected');
}

test('renders five native role buttons in the fixed order with names and weapons', () => {
  const { container, root, buttons, picker } = setup();

  assert.equal(container.children.length, 1);
  assert.equal(root.className, 'role-picker');
  assert.equal(root.getAttribute('role'), 'group');
  assert.equal(root.getAttribute('aria-label'), '选择角色');
  assert.deepEqual(
    buttons.map(button => button.getAttribute('data-role-id')),
    ['steve', 'wukong', 'bajie', 'shaseng', 'tangseng']
  );

  const expected = [
    ['普通角色', '铁剑'],
    ['孙悟空', '如意金箍棒'],
    ['猪八戒', '九齿钉耙'],
    ['沙僧', '月牙铲'],
    ['唐僧', '九环锡杖']
  ];
  buttons.forEach((button, index) => {
    assert.equal(button.tagName, 'BUTTON');
    assert.equal(button.type, 'button');
    assert.equal(button.tabIndex, 0);
    assert.equal(button.children[1].textContent, expected[index][0]);
    assert.equal(button.children[2].textContent, expected[index][1]);
    assert.equal(button.getAttribute('aria-pressed'), 'false');
  });

  picker.destroy();
});

test('clones trusted portrait nodes once and never accepts text as a portrait', () => {
  const documentRef = new FakeDocument();
  const container = documentRef.createElement('div');
  const stevePortrait = documentRef.createElement('svg');
  stevePortrait.setAttribute('class', 'static-portrait');
  stevePortrait.appendChild(documentRef.createElement('path'));

  const picker = createRolePicker(container, {
    portraits: { steve: stevePortrait, wukong: '<svg></svg>' }
  });
  const buttons = container.children[0].children;
  const steveClone = buttons[0].children[0].children[0];

  assert.ok(steveClone);
  assert.notEqual(steveClone, stevePortrait);
  assert.equal(steveClone.cloneDepth, true);
  assert.equal(steveClone.getAttribute('class'), 'static-portrait role-picker__artwork');
  assert.equal(stevePortrait.getAttribute('class'), 'static-portrait');
  assert.equal(steveClone.children[0].tagName, 'PATH');
  assert.equal(buttons[1].children[0].children.length, 0);

  picker.destroy();
});

test('click and touch-originated clicks select one role and notify the owner', () => {
  const { buttons, calls, picker } = setup({ selected: 'bajie' });

  assert.equal(isSelected(byId(buttons, 'bajie')), true);
  assert.equal(byId(buttons, 'bajie').getAttribute('aria-pressed'), 'true');

  byId(buttons, 'wukong').click();
  assert.deepEqual(calls, ['wukong']);
  assert.equal(isSelected(byId(buttons, 'wukong')), true);
  assert.equal(isSelected(byId(buttons, 'bajie')), false);

  byId(buttons, 'shaseng').dispatchEvent(new FakeEvent('click', { pointerType: 'touch' }));
  assert.deepEqual(calls, ['wukong', 'shaseng']);
  assert.equal(isSelected(byId(buttons, 'shaseng')), true);

  picker.setSelected('steve');
  assert.equal(isSelected(byId(buttons, 'steve')), true);
  assert.deepEqual(calls, ['wukong', 'shaseng']);

  picker.setSelected(null);
  assert.equal(buttons.some(isSelected), false);
  picker.destroy();
});

test('Enter and Space activate a focused native button exactly once', () => {
  const { buttons, calls, picker } = setup();
  const steve = byId(buttons, 'steve');
  const wukong = byId(buttons, 'wukong');

  const enter = new FakeEvent('keydown', { key: 'Enter' });
  steve.dispatchEvent(enter);
  assert.equal(enter.defaultPrevented, true);
  assert.deepEqual(calls, ['steve']);

  const spaceDown = new FakeEvent('keydown', { key: ' ', code: 'Space' });
  wukong.dispatchEvent(spaceDown);
  assert.equal(spaceDown.defaultPrevented, true);
  assert.deepEqual(calls, ['steve']);

  const spaceUp = new FakeEvent('keyup', { key: ' ', code: 'Space' });
  wukong.dispatchEvent(spaceUp);
  assert.equal(spaceUp.defaultPrevented, true);
  assert.deepEqual(calls, ['steve', 'wukong']);

  const repeatedEnter = new FakeEvent('keydown', { key: 'Enter', repeat: true });
  steve.dispatchEvent(repeatedEnter);
  assert.equal(repeatedEnter.defaultPrevented, true);
  assert.deepEqual(calls, ['steve', 'wukong']);

  picker.destroy();
});

test('busy state disables all activation paths and blocks synchronous re-entry', () => {
  let picker;
  const documentRef = new FakeDocument();
  const container = documentRef.createElement('div');
  const reentrantCalls = [];
  picker = createRolePicker(container, {
    onSelect(id) {
      reentrantCalls.push(id);
      picker.setBusy(true);
    }
  });
  const reentrantButtons = container.children[0].children;
  reentrantButtons[0].click();
  reentrantButtons[1].dispatchEvent(new FakeEvent('click'));
  reentrantButtons[2].dispatchEvent(new FakeEvent('keydown', { key: 'Enter' }));
  reentrantButtons[3].dispatchEvent(new FakeEvent('keyup', { key: ' ', code: 'Space' }));

  assert.deepEqual(reentrantCalls, ['steve']);
  assert.equal(container.children[0].getAttribute('aria-busy'), 'true');
  assert.equal(reentrantButtons.every(button => button.disabled), true);
  assert.equal(reentrantButtons.every(button => button.getAttribute('aria-disabled') === 'true'), true);

  picker.setBusy(false);
  reentrantButtons[1].click();
  assert.deepEqual(reentrantCalls, ['steve', 'wukong']);
  picker.destroy();
});

test('destroy removes the component and all listeners and is idempotent', () => {
  const { container, buttons, calls, picker } = setup({ selected: 'steve' });
  const steve = byId(buttons, 'steve');

  picker.destroy();
  picker.destroy();
  assert.equal(container.children.length, 0);
  steve.click();
  steve.dispatchEvent(new FakeEvent('keydown', { key: 'Enter' }));
  picker.setSelected('wukong');
  picker.setBusy(true);
  assert.deepEqual(calls, []);
});

test('stylesheet keeps the frozen desktop, selected, mobile, and touch sizing contract', () => {
  const css = readFileSync(new URL('../scripts/rolePicker.css', import.meta.url), 'utf8');

  assert.match(css, /\.role-picker\s*\{[^}]*background:\s*#142137/s);
  assert.match(css, /grid-template-columns:\s*repeat\(5,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(css, /gap:\s*14px/);
  assert.match(css, /linear-gradient\(180deg,\s*#1d3754\s+0%,\s*#1b2c44\s+100%\)/);
  assert.match(css, /border:\s*2px solid #394f70/);
  assert.match(css, /border-radius:\s*6px/);
  assert.match(css, /\.role-picker__button--selected\s*\{[^}]*border-color:\s*#ffca52/s);
  assert.match(css, /\.role-picker__button--selected::after\s*\{[^}]*color:\s*#3b2713/s);
  assert.match(css, /\.role-picker__name\s*\{[^}]*font-size:\s*18px/s);
  assert.match(css, /\.role-picker__weapon\s*\{[^}]*font-size:\s*14px/s);
  assert.match(css, /\.role-picker__artwork\s*\{[^}]*width:\s*117px[^}]*height:\s*117px/s);
  assert.match(css, /touch-action:\s*manipulation/);
  assert.match(css, /min-height:\s*44px/);
  assert.match(css, /@media \(max-width: 740px\)\s*\{[\s\S]*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(css, /@media \(max-width: 740px\)\s*\{[\s\S]*gap:\s*8px/);
  assert.match(css, /@media \(max-width: 740px\)\s*\{[\s\S]*width:\s*86px/);
});
