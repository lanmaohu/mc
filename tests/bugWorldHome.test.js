import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';

const root = new URL('../', import.meta.url);
const read = file => readFileSync(new URL(file, root), 'utf8');
const frontend = [
  'README.md', 'scripts/worldViews.js', 'scripts/guestViews.js', 'scripts/accountEntry.js'
];
const flags = {
  worldsEnabled:true, guestEnabled:true, inviteEnabled:true, bindEnabled:true
};
const bundle = (await build({
  stdin: {
    contents: "export * from './scripts/worldViews.js'; export * from './scripts/guestViews.js';",
    resolveDir: realpathSync(root)
  },
  bundle:true, write:false, format:'iife', globalName:'views',
  loader:{ '.svg':'text', '.css':'empty' }
})).outputFiles[0].text;

// Minimal DOM for the view templates; textContent never parses markup.
class MockNode {
  nodes = [];
  attrs = new Map();
  listeners = new Map();

  constructor(tag = '#document', document) {
    this.tag = tag;
    this.ownerDocument = document ?? this;
  }

  createElement(tag) { return new MockNode(tag, this.ownerDocument); }
  get isConnected() { return this.ownerDocument.contains(this); }
  getAttribute(key) { return this.attrs.get(key) ?? null; }
  setAttribute(key, value) { this.attrs.set(key, String(value)); }
  get className() { return this.getAttribute('class') ?? ''; }
  set className(value) { this.setAttribute('class', value); }
  get hidden() { return this.attrs.has('hidden'); }
  set hidden(value) {
    if (value) this.setAttribute('hidden', '');
    else this.attrs.delete('hidden');
  }

  get textContent() { return this.nodes.map(n => n.textContent ?? n).join(''); }
  set textContent(value) { this.replaceChildren(String(value)); }

  append(...nodes) {
    for (const node of nodes) {
      if (node instanceof MockNode) node.parentNode = this;
      this.nodes.push(node);
    }
  }

  replaceChildren(...nodes) {
    for (const node of this.nodes) {
      if (node instanceof MockNode) node.parentNode = null;
    }
    this.nodes = [];
    this.append(...nodes);
  }

  set innerHTML(html) {
    this.replaceChildren();
    let parent = this;
    for (const token of html.match(/<!--[\s\S]*?-->|<[^>]+>|[^<]+/g) ?? []) {
      if (token[0] !== '<') {
        parent.append(token);
        continue;
      }
      if (/^<[!?]/.test(token)) continue;
      if (token.startsWith('</')) {
        parent = parent.parentNode;
        continue;
      }
      const [, tag, attrs] = /^<([\w:-]+)([^>]*)>/.exec(token);
      const node = this.ownerDocument.createElement(tag);
      for (const [, key, a, b, c] of attrs.matchAll(/([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
        node.setAttribute(key, a ?? b ?? c ?? '');
      }
      parent.append(node);
      if (!token.endsWith('/>') && !/^(input|img|br|hr|meta|link)$/i.test(tag)) parent = node;
    }
  }

  matches(selector) {
    if (selector.startsWith('.')) return this.className.split(/\s+/).includes(selector.slice(1));
    if (selector.startsWith('[')) {
      const [key, value] = selector.slice(1, -1).split('=');
      return value === undefined ? this.attrs.has(key) :
        this.getAttribute(key) === value.replace(/^["']|["']$/g, '');
    }
    return this.tag === selector;
  }

  *descendants() {
    for (const node of this.nodes) {
      if (!(node instanceof MockNode)) continue;
      yield node;
      yield* node.descendants();
    }
  }

  querySelectorAll(selector) {
    return selector.split(/\s+/).reduce((nodes, part) =>
      nodes.flatMap(node => [...node.descendants()].filter(child => child.matches(part))), [this]);
  }

  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }

  contains(node) {
    for (; node; node = node.parentNode) if (node === this) return true;
    return false;
  }

  focus() {
    this.ownerDocument.activeElement = this;
    this.emit('focusin');
  }

  handlers(type, capture = false) {
    const key = type + ':' + capture;
    if (!this.listeners.has(key)) this.listeners.set(key, new Set());
    return this.listeners.get(key);
  }

  addEventListener(type, fn, capture) { this.handlers(type, capture).add(fn); }
  removeEventListener(type, fn, capture) { this.handlers(type, capture).delete(fn); }

  emit(type, key) {
    const event = {
      type, key, target:this, stopped:false,
      stopPropagation() { this.stopped = true; }
    };
    const path = [];
    for (let node = this; node; node = node.parentNode) path.push(node);
    for (const capture of [true, false]) {
      for (const node of capture ? [...path].reverse() : path) {
        for (const fn of [...node.handlers(type, capture)]) fn.call(node, event);
        if (!capture && node['on' + type]) event.result = node['on' + type](event);
        if (event.stopped) return event;
      }
    }
    return event;
  }

  click() { return this.emit('click').result; }
}

function setup() {
  const document = new MockNode();
  const views = runInNewContext(bundle + '\n;views', { document });
  const find = selector => document.querySelector(selector);
  const calls = [];
  const created = { worldId:'mine', name:'桥边的家', host:true, listed:true };
  const joined = { worldId:'friend', name:'朋友的小树屋', host:false };
  const ui = {
    find,
    display(html) { document.innerHTML = '<div class="wrap">' + html + '</div>'; },
    bind() { calls.push('bind'); },
    async api(key) {
      calls.push(key);
      if (key === 'world-list') return { created:[created], joined:[joined] };
      if (key === 'world-lobby') return { worlds:[created] };
      throw Error('Unexpected endpoint: ' + key);
    }
  };
  return { document, views, ui, find, calls };
}

test('BW-1: rename the brand without renaming 黄金小虫子', () => {
  for (const file of ['index.html', ...frontend]) {
    const source = read(file);
    assert.match(source, /虫子的世界/, file);
    assert.doesNotMatch(source, /小虫子的世界/, file);
  }
  assert.match(read('scripts/wonders/rules.js'), /黄金小虫子/);
});

test('BW-2: frontend has no solo entry and network failures offer retry', () => {
  for (const file of frontend) {
    assert.doesNotMatch(read(file), /本机单机|data-solo/, file);
  }
  const { views, ui, find } = setup();
  const offline = views.firstVisit(false);
  assert.match(offline, /暂时连不上游戏服务器/);
  assert.doesNotMatch(offline, /本机单机|data-solo/);
  ui.display(offline);
  assert.equal(find('[data-retry]').textContent, '重新连接');
  assert.equal(find('[data-solo]'), null);
  assert.equal(find('[data-start]'), null);
  assert.doesNotMatch(views.invitationCard('network'), /本机单机|data-solo/);
});

test('BW-3: first visit exposes login, primary start, lobby and invitation actions', async () => {
  const { views, ui, find, calls, document } = setup();
  await views.showWorldHome({ ...flags, user:null }, ui);
  assert.equal(find('.w-heading h1').textContent, '虫子的世界');
  assert.equal(find('.w-hero-card h2').textContent, '虫子的世界');
  assert.equal(find('.w-heading [data-login]').textContent, '登录');
  const start = find('.w-hero-card [data-start]');
  assert.equal(start.textContent, '开始游戏');
  assert.match(start.className, /\bprimary\b/);
  for (const [key, label] of [['lobby', '大厅逛逛'], ['paste', '粘贴邀请链接']]) {
    const button = find(`.w-hero-links [data-${key}]`);
    assert.equal(button.textContent, label);
    assert.doesNotMatch(button.className, /\bprimary\b/);
  }
  assert.equal(find('[data-solo]'), null);
  assert.doesNotMatch(document.textContent, /本机单机|小虫子的世界/);
  assert.deepEqual(calls, []);

  await find('[data-lobby]').click();
  assert.deepEqual(calls, ['world-lobby']);
  assert.equal(find('[data-public] h3').textContent, '桥边的家');
  assert.ok(find('[data-visit]'));
  assert.equal(find('[data-enter]'), null);
  await find('[data-back]').click();
  assert.equal(document.activeElement, find('[data-lobby]'));
});

test('BW-3: returning guest has safe identity, distinct world groups and accessible menu', async () => {
  const { views, ui, find, calls, document } = setup();
  const user = { nickname:'<img src=x>阿果', guest:true, hasHome:true };
  await views.showWorldHome({ ...flags, user }, ui);

  assert.deepEqual(calls, ['world-list']);
  assert.equal(find('.w-created h3').textContent, '桥边的家');
  assert.equal(find('.w-joined h3').textContent, '朋友的小树屋');
  assert.equal(find('[data-solo]'), null);
  const bar = find('.w-bind-bar');
  assert.ok(bar.querySelector('[data-bind]'));
  assert.equal(bar.querySelector('br'), null);
  assert.doesNotMatch(bar.textContent, /[\r\n]/);

  const toggle = find('.w-heading [data-menu]');
  const menu = find('.w-menu');
  const bind = menu.querySelector('[data-menu-bind]');
  assert.equal(toggle.ownerDocument, document);
  assert.equal(toggle.querySelector('[data-user]').textContent, user.nickname);
  assert.ok(toggle.textContent.includes(user.nickname));
  assert.equal(find('img'), null);

  function checkMenu(open) {
    assert.equal(toggle.getAttribute('aria-expanded'), String(open));
    assert.equal(menu.hidden, !open);
    assert.equal(document.handlers('click', true).size, Number(open));
    assert.equal(document.handlers('focusin', true).size, Number(open));
  }

  checkMenu(false);
  toggle.click();
  checkMenu(true);
  assert.equal(document.activeElement, bind);
  const escape = bind.emit('keydown', 'Escape');
  assert.equal(escape.stopped, true);
  checkMenu(false);
  assert.equal(document.activeElement, toggle);

  toggle.click();
  checkMenu(true);
  find('.w-heading h1').focus();
  checkMenu(false);

  toggle.click();
  checkMenu(true);
  bind.click();
  checkMenu(false);
  assert.deepEqual(calls, ['world-list', 'bind']);

  toggle.click();
  checkMenu(true);
  menu.click();
  checkMenu(true);
  find('.w-heading h1').click();
  checkMenu(false);
  assert.deepEqual(calls, ['world-list', 'bind']);

  toggle.click();
  checkMenu(true);
  toggle.click();
  checkMenu(false);
});

test('BW-4: login and registration share two correctly selected auth tabs', () => {
  const { views, ui, find } = setup();
  const login = views.authTabs('login', true);
  const registration = views.bindingView('', true, false);
  for (const [active, html] of [['login', login], ['register', registration]]) {
    ui.display(html);
    const tabs = find('[role=tablist]');
    assert.ok(tabs);
    assert.equal(tabs.querySelectorAll('[role=tab]').length, 2);
    for (const key of ['login', 'register']) {
      const tab = tabs.querySelector(`[data-tab-${key}]`);
      assert.equal(tab.getAttribute('aria-selected'), String(key === active));
    }
  }
  assert.ok(registration.includes(views.authTabs('register')));
  assert.match(registration, /注册保留进度/);
  assert.match(registration, /不会合并进度或转移编辑权/);
  assert.doesNotMatch(registration, /仍需要邀请/);
});

// Execute only the requested account view, without booting the game or networking.
function accountView(name, overrides = {}) {
  const { views, ui, find } = setup();
  const source = read('scripts/accountEntry.js')
    .match(new RegExp(`^function ${name}\\([\\s\\S]*?^}`, 'm'))?.[0];
  assert.ok(source, `Missing ${name}()`);
  runInNewContext(source + `\n${name}()`, {
    ...views, ...ui, features:flags, user:{ nickname:'阿果' }, csrf:'token',
    currentGame:null, picker:null, portraits:{},
    credentials:() => '', submitButton:() => '',
    back:text => views.action('back', text),
    startRegistration() {}, report() {}, logout() {}, bind() {}, createRolePicker() {},
    ...overrides
  });
  return { source, find };
}

test('BW-4: login offers auth tabs, password reset and original-save recovery', () => {
  const { source, find } = accountView('login');
  assert.match(source, /\bauthTabs\s*\(\s*['"]login['"]/);
  assert.doesNotMatch(source, /preview\.html/);
  assert.equal(find('[data-tab-login]').getAttribute('aria-selected'), 'true');
  assert.equal(find('[data-tab-register]').getAttribute('aria-selected'), 'false');
  assert.equal(find('[data-reset]').textContent, '忘记密码');
  assert.equal(find('[data-invite]').textContent, '老玩家原档找回');
  assert.equal(find('[data-back]').hidden, false);

  const noBind = accountView('login', {
    features:{ ...flags, guestEnabled:true, bindEnabled:false }, user:null
  });
  assert.equal(noBind.find('[data-tab-register]'), null);

  const noGuest = accountView('login', {
    features:{ ...flags, guestEnabled:false, guestAvailable:false, bindEnabled:true }, user:null
  });
  assert.equal(noGuest.find('[data-tab-register]'), null);
  assert.equal(noGuest.find('[data-back]').hidden, false);

  const legacyOnly = accountView('login', {
    features:{ ...flags, worldsEnabled:false, guestEnabled:false, guestAvailable:false }, user:null
  });
  assert.equal(legacyOnly.find('[data-back]').hidden, true);
});

test('BW-4: bindAccount uses unified two-tab dialog both on home and in-game', () => {
  const source = read('scripts/accountEntry.js');
  assert.match(source, /bindingView\(credentials\(true, false, true\), features\.worldsEnabled, false\)/);
  assert.match(source, /if \(!features\.bindEnabled\) return;/);
});

test('BW-5: role selection exposes editable nickname and character preview', () => {
  const { source, find } = accountView('select');
  assert.match(source, /<label>游戏昵称<input name="nickname"/);
  const input = find('[name=nickname]');
  assert.equal(input.parentNode.tag, 'label');
  assert.equal(input.parentNode.textContent, '游戏昵称');
  assert.equal(input.parentNode.hidden, false);
  assert.equal(input.hidden, false);
  assert.notEqual(input.getAttribute('type'), 'hidden');
  assert.equal(input.value, '阿果');
  assert.equal(find('.role-preview-link').getAttribute('href'), './preview.html');
});

test('BW-6: home and account CSS provide touch targets and narrow-screen layouts', () => {
  const world = read('scripts/worldViews.css');
  const account = read('scripts/accountEntry.css');
  assert.match(world, /min-height\s*:\s*44px\b/);
  assert.match(world, /\.w-hero-card\s*\{/);
  assert.match(world, /\.w-menu\s*\{/);
  assert.match(world, /\.w-bind-bar\s*\{[^}]*flex-wrap\s*:\s*nowrap/);
  assert.match(account, /--honey\s*:\s*var\(--a\)/);
  assert.match(account, /\b44px\b/);
  assert.match(account, /\.auth-help\b/);
  assert.match(account, /\.role-preview-link\b/);
  for (const css of [world, account]) {
    assert.match(css, /@media[^{]*\(\s*max-width\s*:\s*\d{2,3}(?:\.\d+)?(?:px|rem|em)\s*\)[^{]*\{/i);
  }
});
