import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getEventListeners } from 'node:events';
import {
  HUD_HINTS_STORAGE_KEY,
  HUD_COORDS_STORAGE_KEY,
  readHudPrefs,
  writeHudPrefs,
  initGameUiPrefs
} from '../scripts/gameUiPrefs.js';
import { bindArenaControls } from '../scripts/arenaControls.js';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const html = read('index.html');
const css = read('style.css').replace(/\/\*[\s\S]*?\*\//g, '');
const playerSource = read('scripts/player.js');
const backpackSource = read('scripts/backpackUI.js');
const forgeSource = read('scripts/forgeUI.js');
const mainSource = read('scripts/main.js');

/*
 * A small structural index for this project's static HTML. Unlike slicing at
 * the first </div>, this handles nested containers, SVG, details and templates.
 * Script/style contents are excluded so JS strings and CSS selectors cannot
 * accidentally count as markup.
 */
function indexMarkup(source) {
  const markup = source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(
      /(<(script|style)\b[^>]*>)[\s\S]*?(<\/\2\s*>)/gi,
      '$1$3'
    );

  const voidTags = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
    'link', 'meta', 'param', 'source', 'track', 'wbr'
  ]);
  const root = { tag: '#document', attrs: {}, children: [] };
  const stack = [root];
  const ids = [];
  const tags = /<(\/?)([a-z][\w:-]*)\b((?:[^<>"']|"[^"]*"|'[^']*')*)>/gi;

  for (const match of markup.matchAll(tags)) {
    const [, closing, rawTag, rawAttrs] = match;
    const tag = rawTag.toLowerCase();

    if (closing) {
      const node = stack.pop();
      assert.equal(node?.tag, tag, `Unexpected closing tag </${tag}>`);
      node.text = markup
        .slice(node.contentStart, match.index)
        .replace(/<[^>]+>/g, '')
        .trim();
      continue;
    }

    const attrs = Object.create(null);
    const attrPattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
    for (const attr of rawAttrs.matchAll(attrPattern)) {
      const name = attr[1].toLowerCase();
      const value = attr[2] ?? attr[3] ?? attr[4] ?? '';
      if (name === 'id') ids.push(value);
      attrs[name] = value;
    }

    const node = {
      tag,
      attrs,
      children: [],
      text: '',
      contentStart: match.index + match[0].length
    };
    stack.at(-1).children.push(node);

    if (!voidTags.has(tag) && !/\/\s*$/.test(rawAttrs)) {
      stack.push(node);
    }
  }

  assert.equal(stack.length, 1, 'Static HTML contains unclosed elements');
  return { root, ids };
}

const { root: page, ids: allIds } = indexMarkup(html);

function descendants(scope) {
  return scope.children.flatMap(child => [child, ...descendants(child)]);
}

function byId(id, scope = page) {
  const node = descendants(scope).find(child => child.attrs.id === id);
  const parent = scope.attrs.id ? `#${scope.attrs.id}` : scope.tag;
  assert.ok(node, `Missing #${id} inside ${parent}`);
  return node;
}

function hasClass(node, name) {
  return (node.attrs.class ?? '').split(/\s+/).includes(name);
}

function withClass(scope, name) {
  return descendants(scope).filter(node => hasClass(node, name));
}

function oneWithClass(scope, name) {
  const matches = withClass(scope, name);
  assert.equal(matches.length, 1, `Expected exactly one .${name}`);
  return matches[0];
}

function requireIds(scope, names) {
  for (const name of names.trim().split(/\s+/)) byId(name, scope);
}

function assertVisibleMarkup(node) {
  assert.equal(Object.hasOwn(node.attrs, 'hidden'), false, 'Unexpected hidden attribute');
  assert.notEqual(node.attrs['aria-hidden'], 'true');
  assert.doesNotMatch(node.attrs.style ?? '', /display\s*:\s*none/i);
}

/*
 * Inspect individual selector/declaration pairs, including grouped selectors.
 * This avoids matching an unrelated display:none elsewhere in the stylesheet.
 */
const cssRules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .flatMap(([, selectors, declarations]) =>
    selectors.split(/,(?![^()]*\))/).map(selector => ({
      selector: selector.trim().replace(/\s+/g, ' '),
      declarations,
      display: declarations.match(/(?:^|;)\s*display\s*:\s*([\w-]+)/i)?.[1]
    }))
  );

function hides(pattern) {
  return cssRules.some(rule =>
    pattern.test(rule.selector) && rule.display === 'none'
  );
}

function shows(pattern) {
  return cssRules.some(rule =>
    pattern.test(rule.selector) &&
    /^(?:block|inline|flex|inline-flex|grid|inline-grid|initial|revert)$/.test(rule.display ?? '')
  );
}

function hasCssRule(selector, declaration) {
  return cssRules.some(rule =>
    (typeof selector === 'string' ? rule.selector === selector : selector.test(rule.selector)) &&
    declaration.test(rule.declarations)
  );
}

// UI-1 -----------------------------------------------------------------------

test('UI-1: the survival topbar contains status indicators, not action buttons', () => {
  const top = byId('survival-top');

  requireIds(top, `
    phase-badge phase-timer weather-badge nearby-mobs
    castle-key-badge crouch-status
  `);

  const topIds = new Set(descendants(top).map(node => node.attrs.id));
  for (const id of [
    'btn-backpack-open',
    'btn-team-damage',
    'btn-feiyu-summon',
    'btn-tp-teammate',
    'mp-status'
  ]) {
    assert.equal(topIds.has(id), false, `#${id} must not occupy the topbar`);
  }

  const actions = byId('hud-desktop-actions');
  requireIds(actions, `
    btn-backpack-open btn-forge-open btn-hud-menu btn-hud-mute
  `);

  assert.match(byId('btn-backpack-open', actions).text, /背包/);
  assert.match(byId('btn-forge-open', actions).text, /制作/);
  assert.match(byId('btn-hud-menu', actions).text, /菜单/);
  assert.doesNotMatch(html, /!\s*背包/);
});

test('UI-1: healthy multiplayer status is hidden while connection warnings remain available', () => {
  const status = byId('mp-status');
  assert.equal(status.attrs.role, 'status');

  const warningOnly = /^#survival-header #mp-status(?:\[data-hud-warning\]|:is\(\s*\[data-hud-warning\]\s*\)):not\(\[hidden\]\)$/;
  assert.ok(hides(/^(?:#survival-header )?#mp-status$/), 'Hide #mp-status by default');
  assert.ok(shows(warningOnly), 'Expose non-hidden HUD warnings');
  for (const { selector, display } of cssRules) {
    if (display && display !== 'none' && selector.includes('#survival-header #mp-status')) {
      assert.match(selector, warningOnly, 'Only data-hud-warning may expose #mp-status');
    }
  }

  const badge = read('scripts/multiplayer/mpClient.js')
    .match(/#updateStatusBadge\(\)\s*\{[\s\S]*?\n  \}/)?.[0] ?? '';
  assert.match(badge, /el\.toggleAttribute\(\s*['"]data-hud-warning['"]\s*,\s*!this\.connected\s*&&\s*!this\.solo\s*\)/);
  assert.equal(
    badge.match(/el\.dataset\.state\s*=\s*([^;]+)/)?.[1].replace(/\s+/g, ' '),
    "this.connected ? 'connected' : this.solo ? 'solo' : this.#kickedDuplicate ? 'duplicate' : 'offline'"
  );
  assert.doesNotMatch(mainSource, /syncConnectionBadge|mpStatus\.textContent|\/离线\|未连接/);

  // The account first-entry branch later in animate() still owns its start label.
  const pauseTick = mainSource.match(/function animate\(\)\s*\{[\s\S]*?nextPauseSummaryAt\s*=\s*0;/)?.[0] ?? '';
  assert.match(pauseTick, /uiPrefs\.syncPauseSummary\(\)/);
  assert.doesNotMatch(pauseTick, /syncPauseMenu|btn-start-game|\.textContent\s*=/);
  assert.doesNotMatch(mainSource, /startGameButton\.textContent\s*=/);
  assert.match(playerSource, /button\.textContent\s*=\s*['"]▶ 继续游戏['"]/);
});

test('UI-1: desktop widths below 901px retain the backpack I shortcut', () => {
  assert.ok(descendants(byId('btn-backpack-open')).some(node =>
    node.tag === 'kbd' && node.text === 'I'
  ));
  assert.ok(hides(/^body:not\(\.touch-mode\) #hud-desktop-actions button:not\(#btn-backpack-open\) kbd$/));
  assert.equal(hides(/^body:not\(\.touch-mode\) #hud-desktop-actions (?:button |#btn-backpack-open )?kbd$/), false);
});

// UI-2 -----------------------------------------------------------------------

test('UI-2: the toolbar divider separates assignable slots from fixed tools', () => {
  const toolbar = byId('toolbar');
  const children = toolbar.children;

  const slot8 = children.findIndex(node => node.attrs.id === 'toolbar-8');
  const divider = children.findIndex(node => hasClass(node, 'toolbar-divider'));
  const slot0 = children.findIndex(node => node.attrs.id === 'toolbar-0');

  assert.ok(slot8 >= 0, 'Missing toolbar-8');
  assert.ok(slot0 >= 0, 'Missing toolbar-0');
  assert.equal(withClass(toolbar, 'toolbar-divider').length, 1);
  assert.ok(slot8 < divider && divider < slot0, 'Expected 8 → divider → 0');

  for (let slot = 1; slot <= 8; slot++) {
    const element = byId(`toolbar-${slot}`, toolbar);
    byId(`toolbar-count-${slot}`, element);
    assert.ok(children.indexOf(element) < divider);
  }

  requireIds(toolbar, 'toolbar-0 toolbar-9 toolbar-10 toolbar-count-10');
});

test('UI-2: score and resource mirrors remain hidden and coordinates are opt-in', () => {
  const bottom = byId('survival-bottom');

  requireIds(bottom, 'hp-wrap hp-bar-bg hp-bar-fill hp-text');

  for (const id of ['score-wrap', 'resource-wrap']) {
    const element = byId(id, bottom);
    assert.ok(Object.hasOwn(element.attrs, 'hidden'), `#${id} needs hidden`);
    assert.ok(
      hides(new RegExp(`#${id}(?![\\w-])`)),
      `Missing CSS hiding #${id}`
    );
  }

  requireIds(byId('score-wrap'), 'score-kills score-points feiyu-personal-score');
  requireIds(byId('resource-wrap'), 'res-coal res-iron');
  byId('info-player-position', byId('info'));

  assert.ok(hides(/#info(?![\w-])/), '#info must be hidden by default');
  assert.ok(
    shows(/body\.show-coords\b[^{}]*#info(?![\w-])/) ||
    hides(/body:not\(\.show-coords\)[^{}]*#info(?![\w-])/),
    'body.show-coords must control coordinate visibility'
  );
});

// UI-3 -----------------------------------------------------------------------

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return values.get(key) ?? null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    }
  };
}

function throwingStorage() {
  const fail = () => {
    throw new DOMException('Storage access denied', 'SecurityError');
  };
  return { getItem: fail, setItem: fail };
}

class MockElement extends EventTarget {
  constructor(textContent = '') {
    super();
    this.textContent = textContent;
    this.hidden = false;
    this.attributes = new Map();
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  emit(type = 'click') {
    const event = new Event(type);
    let stopped = false;
    event.stopPropagation = () => { stopped = true; };
    this.dispatchEvent(event);
    return stopped;
  }
}

function mockDocument() {
  const initial = {
    'hud-key-hints': '',
    'btn-dismiss-hints': '',
    'toggle-hud-hints': '',
    'toggle-hud-coords': '',
    'pause-summary-meta': '',
    overlay: '',
    'score-kills': '击杀: 3',
    'score-points': '队伍积分: 28',
    'feiyu-personal-score': '',
    'res-coal': '7',
    'res-iron': '11',
    'info-player-position': '坐标: 12, 32, -4'
  };

  const elements = Object.fromEntries(
    Object.entries(initial).map(([id, text]) => [id, new MockElement(text)])
  );
  const classes = new Set();

  const document = {
    getElementById(id) {
      return elements[id] ?? null;
    },
    body: {
      classList: {
        toggle(name, enabled) {
          if (enabled) classes.add(name);
          else classes.delete(name);
          return classes.has(name);
        },
        contains(name) {
          return classes.has(name);
        }
      }
    }
  };

  return { document, elements };
}

test('UI-3: readHudPrefs and writeHudPrefs preserve defaults and partial updates', () => {
  assert.equal(HUD_HINTS_STORAGE_KEY, 'bugworld_hud_hints_hidden');
  assert.equal(HUD_COORDS_STORAGE_KEY, 'bugworld_show_coords');

  const storage = memoryStorage();
  assert.deepEqual(readHudPrefs(storage), {
    hintsHidden: false,
    showCoords: false
  });

  writeHudPrefs(storage, { hintsHidden: true, showCoords: true });
  assert.equal(storage.getItem('bugworld_hud_hints_hidden'), '1');
  assert.equal(storage.getItem('bugworld_show_coords'), '1');
  assert.deepEqual(readHudPrefs(storage), {
    hintsHidden: true,
    showCoords: true
  });

  writeHudPrefs(storage, { hintsHidden: false });
  assert.equal(storage.getItem(HUD_HINTS_STORAGE_KEY), '0');
  assert.equal(storage.getItem(HUD_COORDS_STORAGE_KEY), '1');

  writeHudPrefs(storage, { showCoords: false });
  assert.equal(storage.getItem(HUD_COORDS_STORAGE_KEY), '0');

  writeHudPrefs(storage, { hintsHidden: '1', showCoords: null });
  assert.deepEqual(readHudPrefs(storage), {
    hintsHidden: false,
    showCoords: false
  });

  storage.setItem(HUD_HINTS_STORAGE_KEY, 'unexpected');
  storage.setItem(HUD_COORDS_STORAGE_KEY, 'true');
  assert.deepEqual(readHudPrefs(storage), {
    hintsHidden: false,
    showCoords: false
  });
});

test('UI-3: SecurityError does not prevent preferences from working in memory', () => {
  const storage = throwingStorage();

  assert.deepEqual(readHudPrefs(storage), {
    hintsHidden: false,
    showCoords: false
  });
  assert.doesNotThrow(() =>
    writeHudPrefs(storage, { hintsHidden: true, showCoords: true })
  );

  const { document, elements } = mockDocument();
  const prefs = initGameUiPrefs({ storage, document });

  assert.doesNotThrow(() => elements['btn-dismiss-hints'].emit());
  assert.doesNotThrow(() => elements['toggle-hud-coords'].emit());
  assert.equal(elements['hud-key-hints'].hidden, true);
  assert.equal(document.body.classList.contains('show-coords'), true);
  assert.deepEqual(prefs.getPrefs(), { hintsHidden: true, showCoords: true });

  assert.doesNotThrow(() => prefs.destroy());
});

test('UI-3: persisted preferences initialize hints, coordinate class, switches and summary', () => {
  const storage = memoryStorage({
    bugworld_hud_hints_hidden: '1',
    bugworld_show_coords: '1'
  });
  const { document, elements } = mockDocument();
  const prefs = initGameUiPrefs({ storage, document });

  assert.equal(elements['hud-key-hints'].hidden, true);
  assert.equal(document.body.classList.contains('show-coords'), true);
  assert.equal(elements['toggle-hud-hints'].getAttribute('aria-checked'), 'false');
  assert.equal(elements['toggle-hud-coords'].getAttribute('aria-checked'), 'true');
  assert.equal(
    elements['pause-summary-meta'].textContent,
    '击杀: 3 · 队伍积分: 28 · 煤炭: 7 · 铁矿: 11 · 坐标: 12, 32, -4'
  );

  const snapshot = prefs.getPrefs();
  snapshot.hintsHidden = false;
  assert.equal(prefs.getPrefs().hintsHidden, true, 'Preferences are returned as a copy');

  prefs.destroy();
});

test('UI-3: dismissing and restoring hints persists state and stops propagation', () => {
  const storage = memoryStorage();
  const { document, elements } = mockDocument();
  const changes = [];
  const prefs = initGameUiPrefs({
    storage,
    document,
    onStartHintsChange: visible => changes.push(visible)
  });

  const hints = elements['hud-key-hints'];
  const dismiss = elements['btn-dismiss-hints'];
  const hintsSwitch = elements['toggle-hud-hints'];

  assert.equal(hints.hidden, false);
  assert.equal(hintsSwitch.getAttribute('aria-checked'), 'true');

  storage.setItem(HUD_COORDS_STORAGE_KEY, '1');
  assert.equal(dismiss.emit(), true, 'Dismiss click must stop propagation');
  assert.equal(hints.hidden, true);
  assert.equal(storage.getItem('bugworld_hud_hints_hidden'), '1');
  assert.equal(storage.getItem(HUD_COORDS_STORAGE_KEY), '1', 'Hints must not overwrite a newer coordinate preference');
  assert.equal(hintsSwitch.getAttribute('aria-checked'), 'false');

  assert.equal(hintsSwitch.emit(), true, 'Switch click must stop propagation');
  assert.equal(hints.hidden, false);
  assert.equal(storage.getItem('bugworld_hud_hints_hidden'), '0');
  assert.equal(storage.getItem(HUD_COORDS_STORAGE_KEY), '1');
  assert.equal(hintsSwitch.getAttribute('aria-checked'), 'true');
  assert.deepEqual(changes, [false, true]);

  prefs.destroy();
});

test('UI-3: coordinate switch toggles body.show-coords and persists both states', () => {
  const storage = memoryStorage();
  const { document, elements } = mockDocument();
  const prefs = initGameUiPrefs({ storage, document });
  const control = elements['toggle-hud-coords'];

  assert.equal(document.body.classList.contains('show-coords'), false);
  assert.equal(control.getAttribute('aria-checked'), 'false');

  storage.setItem(HUD_HINTS_STORAGE_KEY, '1');
  assert.equal(control.emit(), true);
  assert.equal(document.body.classList.contains('show-coords'), true);
  assert.equal(control.getAttribute('aria-checked'), 'true');
  assert.equal(storage.getItem('bugworld_show_coords'), '1');
  assert.equal(storage.getItem(HUD_HINTS_STORAGE_KEY), '1', 'Coordinates must not overwrite a newer hints preference');

  assert.equal(control.emit(), true);
  assert.equal(document.body.classList.contains('show-coords'), false);
  assert.equal(control.getAttribute('aria-checked'), 'false');
  assert.equal(storage.getItem('bugworld_show_coords'), '0');
  assert.equal(storage.getItem(HUD_HINTS_STORAGE_KEY), '1');

  prefs.destroy();
});

test('UI-3: coordinate opt-in excludes snow riding and throw aiming on desktop and touch', () => {
  for (const prefix of ['body.show-coords:not(.touch-mode)', 'body.touch-mode.show-coords']) {
    const selector = `${prefix}:not(.snow-riding):not(.aiming-throw) #survival-header #info:not([hidden])`;
    assert.ok(cssRules.some(rule =>
      rule.selector === selector && rule.display && rule.display !== 'none'
    ), `Missing guarded coordinate rule: ${selector}`);
  }
  assert.equal(shows(/\.show-coords(?::not\(\.touch-mode\))? #survival-header #info/), false);
});

test('UI-3: pause summary mirrors current score, resources and position without stale fields', () => {
  const { document, elements } = mockDocument();
  const prefs = initGameUiPrefs({ storage: memoryStorage(), document });

  elements['score-kills'].textContent = '击杀: 12';
  elements['score-points'].textContent = '队伍积分: 145';
  elements['feiyu-personal-score'].textContent = '个人积分: 42';
  elements['res-coal'].textContent = ' 24 ';
  elements['res-iron'].textContent = '0';
  elements['info-player-position'].textContent = '坐标: -15, 20, 88';

  prefs.syncPauseSummary();

  assert.equal(
    elements['pause-summary-meta'].textContent,
    '击杀: 12 · 队伍积分: 145 · 个人积分: 42 · 煤炭: 24 · 铁矿: 0 · 坐标: -15, 20, 88'
  );

  elements['feiyu-personal-score'].textContent = '';
  elements['info-player-position'].textContent = '';
  prefs.syncPauseSummary();
  assert.equal(
    elements['pause-summary-meta'].textContent,
    '击杀: 12 · 队伍积分: 145 · 煤炭: 24 · 铁矿: 0'
  );

  prefs.destroy();
});

test('UI-3: input guards stop HUD taps and destroy removes every registered listener', () => {
  const storage = memoryStorage();
  const { document, elements } = mockDocument();
  const prefs = initGameUiPrefs({ storage, document });
  const controls = [
    elements['btn-dismiss-hints'],
    elements['toggle-hud-hints'],
    elements['toggle-hud-coords']
  ];
  const eventTypes = ['pointerdown', 'mousedown', 'touchstart', 'click'];

  for (const node of controls) {
    for (const type of eventTypes) {
      assert.ok(getEventListeners(node, type).length > 0, `Missing ${type} listener`);
      if (type !== 'click') {
        assert.equal(node.emit(type), true, `${type} must stop propagation`);
      }
    }
  }

  assert.doesNotThrow(() => prefs.destroy());
  assert.doesNotThrow(() => prefs.destroy(), 'Repeated cleanup should be safe');

  for (const node of controls) {
    for (const type of eventTypes) {
      assert.equal(getEventListeners(node, type).length, 0, `Leaked ${type} listener`);
      assert.equal(node.emit(type), false);
    }
  }

  assert.equal(elements['hud-key-hints'].hidden, false);
  assert.equal(document.body.classList.contains('show-coords'), false);
  assert.equal(storage.getItem(HUD_HINTS_STORAGE_KEY), null);
  assert.equal(storage.getItem(HUD_COORDS_STORAGE_KEY), null);
});

test('UI-3: missing optional DOM and storage do not throw', () => {
  assert.doesNotThrow(() => {
    const prefs = initGameUiPrefs({ document: null, storage: null });
    prefs.refresh();
    prefs.syncPauseSummary();
    prefs.destroy();
  });
});

test('UI-3: keyboard hints are suppressed in touch, snow riding and throw aiming modes', () => {
  const hints = byId('hud-key-hints');
  byId('btn-dismiss-hints', hints);

  for (const mode of ['touch-mode', 'snow-riding', 'aiming-throw']) {
    assert.ok(
      cssRules.some(rule =>
        rule.display === 'none' &&
        rule.selector.includes(`.${mode}`) &&
        rule.selector.includes('#hud-key-hints')
      ),
      `Missing body.${mode} rule hiding #hud-key-hints`
    );
  }

  assert.match(mainSource, /initGameUiPrefs\s*\(/);
  assert.match(mainSource, /uiPrefs\.syncPauseSummary\s*\(/);
});

// UI-4 -----------------------------------------------------------------------

test('UI-4: touch toolbar height uses the overridden touch slot size', () => {
  assert.ok(hasCssRule(
    'body.touch-mode',
    /--ui-toolbar-height\s*:\s*calc\(\s*var\(--ui-slot\)\s*\+\s*12px\s*\)/
  ));
});

test('UI-4/UI-7: the open drawer and forge isolate background HUD interactions', () => {
  const drawer = 'body:has(#touch-more-drawer:not([hidden]))';
  const drawerBackground = `${drawer} :is(#toolbar-container, #hud-key-hints)`;
  const forge = 'body:has(#forge-modal:not(.forge-modal-hidden))';
  const forgeBackground = `${forge} :is(#survival-header, #toolbar-container, #toolbar, #hud-key-hints)`;
  const disabled = /pointer-events\s*:\s*none\s*!important/;

  assert.ok(hasCssRule(`${drawer} #survival-header`, /z-index\s*:\s*30\b/));
  assert.ok(hasCssRule(drawerBackground, /visibility\s*:\s*hidden/));
  assert.ok(hasCssRule(drawerBackground, /pointer-events\s*:\s*none/));
  assert.ok(hasCssRule(`${drawer} #toolbar`, disabled));
  assert.ok(hasCssRule('#forge-modal', /z-index\s*:\s*120\b/));
  assert.ok(hasCssRule(forgeBackground, disabled));
});

test('UI-4: touch drawer groups common actions, companions and world settings', () => {
  const drawer = byId('touch-more-drawer');
  const groups = withClass(drawer, 'touch-drawer-group');

  assert.equal(groups.length, 3);
  assert.ok(groups.every(group => group.tag === 'section'));
  assert.ok(Object.hasOwn(drawer.attrs, 'hidden'));

  const expected = [
    {
      title: '常用玩法',
      ids: 'btn-touch-workshop line-toggle team-ping'
    },
    {
      title: '伙伴与视野',
      ids: 'btn-touch-cam btn-touch-tp btn-touch-feiyu btn-touch-return-spawn'
    },
    {
      title: '世界状态与规则',
      ids: 'touch-detail'
    }
  ];

  for (const [index, group] of groups.entries()) {
    const heading = group.children.find(node => node.tag === 'h3');
    assert.ok(heading, `Missing heading for drawer group ${index + 1}`);
    assert.equal(heading.text, expected[index].title);
    assert.equal(group.attrs['aria-labelledby'], heading.attrs.id);
    requireIds(group, expected[index].ids);
  }

  const fold = oneWithClass(groups[2], 'touch-drawer-fold');
  assert.equal(fold.tag, 'details');
  assert.equal(Object.hasOwn(fold.attrs, 'open'), false);
  assert.ok(fold.children.some(node => node.tag === 'summary'));

  requireIds(fold, `
    btn-touch-night btn-touch-day btn-touch-spawn btn-touch-animals
  `);
});

test('UI-4: touch quick actions and original control IDs remain available', () => {
  const controls = byId('touch-controls');
  const quickBar = byId('touch-quick-bar', controls);

  requireIds(quickBar, `
    btn-touch-forge btn-touch-backpack btn-touch-more btn-touch-pause
  `);

  requireIds(controls, `
    btn-touch-workshop line-toggle team-ping btn-touch-cam btn-touch-tp
    btn-touch-feiyu btn-touch-return-spawn touch-detail
    touch-joystick-zone touch-joystick-base touch-joystick-knob
    touch-actions btn-touch-crouch btn-touch-place btn-touch-jump btn-touch-action
  `);

  const more = byId('btn-touch-more', quickBar);
  assert.equal(more.attrs['aria-controls'], 'touch-more-drawer');
  assert.equal(more.attrs['aria-expanded'], 'false');
});

// UI-5 -----------------------------------------------------------------------

test('UI-5: pause menu retains a direct start button and five feature actions', () => {
  const instructions = byId('instructions', byId('overlay'));
  const header = oneWithClass(instructions, 'pause-header-bar');

  requireIds(header, 'pause-title pause-summary-meta');

  const start = byId('btn-start-game', instructions);
  assert.equal(start.tag, 'button');
  assert.ok(
    instructions.children.includes(start),
    '#btn-start-game must remain a direct child for online first-entry mode'
  );

  const features = oneWithClass(instructions, 'pause-feature-grid');
  const buttons = descendants(features).filter(node => node.tag === 'button');

  assert.equal(buttons.length, 5);
  assert.deepEqual(
    buttons.map(node => node.attrs.id).sort(),
    [
      'btn-pause-backpack',
      'btn-pause-forge',
      'btn-world-workshop',
      'btn-quests',
      'btn-arcade'
    ].sort()
  );

  for (const button of buttons) {
    assert.equal(button.attrs.type, 'button');
    assertVisibleMarkup(button);
  }
});

test('UI-5: pause actions resume play before summoning Feiyu or teleporting', () => {
  const handler = id =>
    mainSource.split(`getElementById('${id}')?.addEventListener('click',`)[1]?.split('});')[0] ?? '';
  const feiyu = handler('btn-pause-feiyu');
  const teleport = handler('btn-pause-tp');

  for (const action of [feiyu, teleport]) {
    assert.match(action, /event\.stopPropagation\(\)/);
    assert.match(action, /if\s*\(player\.isDead\s*\|\|\s*player\.arenaRestricted\s*\|\|\s*player\.interactionModalOpen\)\s*return;\s*player\.startPlaying\(false\);/);
  }
  assert.match(feiyu, /player\.startPlaying\(false\);\s*summonFeiyu\(\);/);
  assert.doesNotMatch(feiyu, /mpClient\.summonFeiyu/);
  assert.match(teleport, /player\.startPlaying\(false\);\s*mpClient\.teleportToTeammate\(\);/);
});

test('UI-5: name controls and preference actions are outside collapsed accordions', () => {
  const instructions = byId('instructions');
  const names = oneWithClass(instructions, 'mp-name-bar');
  const prefs = oneWithClass(instructions, 'pause-pref-row');

  assertVisibleMarkup(names);
  assertVisibleMarkup(prefs);
  assert.ok(instructions.children.includes(names));
  assert.ok(instructions.children.includes(prefs));

  requireIds(names, `
    player-name-input btn-name-hb btn-name-hyf btn-name-st btn-name-ts
  `);
  requireIds(prefs, `
    btn-return-spawn btn-pause-tp btn-pause-feiyu return-spawn-status
    toggle-hud-hints toggle-hud-coords
    btn-sound-mute sound-volume-slider sound-volume-label
  `);

  const hints = byId('toggle-hud-hints', prefs);
  const coords = byId('toggle-hud-coords', prefs);
  assert.equal(hints.attrs.role, 'switch');
  assert.equal(coords.attrs.role, 'switch');
  assert.equal(hints.attrs['aria-controls'], 'hud-key-hints');
  assert.equal(coords.attrs['aria-controls'], 'info');
  assert.equal(hints.attrs['aria-checked'], 'true');
  assert.equal(coords.attrs['aria-checked'], 'false');

  const accordions = withClass(instructions, 'pause-accordion');
  assert.equal(accordions.length, 2);
  for (const accordion of accordions) {
    assert.equal(accordion.tag, 'details');
    assert.equal(Object.hasOwn(accordion.attrs, 'open'), false);
    assert.equal(accordion.children[0]?.tag, 'summary');
  }
});

test('UI-5: overlay tap guard protects interactive pause-menu regions', () => {
  const guard = playerSource.match(
    /\bshouldIgnoreOverlayTap\s*(?:=\s*)?(?:\([^)]*\)|[\w$]+)\s*(?:=>\s*)?(?:\{[\s\S]*?\n\s*\}|[^;]+;)/
  )?.[0];

  assert.ok(guard, 'Missing shouldIgnoreOverlayTap implementation');

  // Also allow the guard to reference a separately declared selector list.
  const referencedSelectors = [...playerSource.matchAll(
    /\b(?:const|let)\s+([\w$]+)\s*=\s*(\[[\s\S]*?\](?:\.join\([^)]*\))?|['"`][^;]+?['"`])\s*;/g
  )]
    .filter(([, name]) => new RegExp(`\\b${name}\\b`).test(guard))
    .map(([, , value]) => value);

  const guardSource = [guard, ...referencedSelectors].join('\n');

  for (const selector of [
    'details',
    'summary',
    '.g-menu',
    '.pause-accordion',
    '.pause-pref-row',
    '.pause-feature-grid'
  ]) {
    assert.ok(
      guardSource.includes(selector),
      `shouldIgnoreOverlayTap must ignore ${selector}`
    );
  }
});

test('UI-5: space navigation uses a descendant selector inside the pause accordion', () => {
  const navigation = oneWithClass(byId('instructions'), 'yfh-space-nav');
  assert.equal(navigation.tag, 'nav');

  const inlineScripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
    .map(([, source]) => source)
    .join('\n');

  assert.match(
    inlineScripts,
    /querySelector\(\s*['"]#instructions\s+\.yfh-space-nav['"]\s*\)/
  );
  assert.doesNotMatch(inlineScripts, /#instructions\s*>\s*\.yfh-space-nav/);
});

// UI-6 -----------------------------------------------------------------------

test('UI-6: backpack preserves its functional regions and accessible instructions', () => {
  const dialog = byId('backpack-dialog');
  assert.equal(dialog.tag, 'dialog');
  assert.equal(dialog.attrs['aria-labelledby'], 'backpack-title');
  assert.equal(dialog.attrs['aria-describedby'], 'backpack-instructions');

  requireIds(dialog, `
    btn-backpack-go-forge backpack-title backpack-instructions
    health-upgrade health-limit health-cost health-result
    backpack-armor-title backpack-armor-toggle backpack-armor-total
    backpack-armor-grid backpack-materials backpack-item-desc
    backpack-resources backpack-hotbar-title backpack-hotbar backpack-result
    potion-shelf potion-list
  `);

  assert.equal(byId('backpack-title', dialog).text, '🎒 背包');
  assert.equal(
    byId('backpack-instructions', dialog).text,
    '点一下物品，再点下方 1–8 号格装备（双击快装）。0 号铁镐、9 号神兵固定。'
  );

  const header = oneWithClass(dialog, 'backpack-header');
  const bridge = byId('btn-backpack-go-forge', header);
  const index = header.children.indexOf(bridge);
  const closeForm = header.children[index + 1];

  assert.equal(bridge.tag, 'button');
  assert.equal(bridge.attrs.type, 'button');
  assert.equal(bridge.text, '去制作工作台 →');
  assert.ok(hasClass(bridge, 'touch-pill'));
  assert.ok(hasClass(bridge, 'backpack-go-forge'));
  assert.equal(closeForm?.tag, 'form');
  assert.equal(closeForm.attrs.method, 'dialog');
  assert.ok(closeForm.children.some(node => node.attrs.type === 'submit'));

  const armor = oneWithClass(dialog, 'backpack-armor');
  const heading = oneWithClass(armor, 'backpack-armor-heading');
  const grid = byId('backpack-armor-grid', armor);
  const toggle = byId('backpack-armor-toggle', heading);

  assert.equal(toggle.attrs['aria-controls'], 'backpack-armor-grid');
  assert.equal(toggle.attrs['aria-expanded'], 'false');
  assert.ok(
    armor.children.indexOf(grid) > armor.children.indexOf(heading),
    'Armor grid must stay below the heading'
  );
});

test('UI-6: backpack bridge guards pending armor changes and opens forge after closing', () => {
  assert.match(backpackSource, /this\.onOpenForge\s*=\s*null\s*;/);

  const bridge = backpackSource.match(
    /getElementById\(['"]btn-backpack-go-forge['"]\)[\s\S]*?addEventListener\(['"]click['"][\s\S]*?\n\s*\}\);/
  )?.[0];

  assert.ok(bridge, 'Missing backpack-to-forge click handler');
  assert.match(
    bridge,
    /if\s*\(\s*this\.#armorPending\s*\|\|\s*this\.player\.arenaRestricted\s*\)\s*return/
  );
  assert.match(
    bridge,
    /this\.close\(\);\s*this\.onOpenForge\?\.\(\);/
  );

  assert.match(
    backpackSource,
    /writeText\(\s*badge\s*,\s*`\$\{slotIndex\s*\+\s*1\}号格`\s*\)/
  );
  assert.doesNotMatch(backpackSource, /`#\$\{slotIndex\s*\+\s*1\}`/);

  assert.match(mainSource, /forgeUI\.onOpenBackpack\s*=\s*openBackpack\s*;/);
  assert.match(
    mainSource,
    /backpack\.onOpenForge\s*=\s*\(\)\s*=>\s*\{\s*if\s*\(\s*!player\.isDead\s*&&\s*!player\.arenaRestricted\s*&&\s*!player\.interactionModalOpen\s*\)\s*forgeUI\.open\(\);/
  );
});

test('UI-6: synchronous modal handoff cannot be undone by a queued native close event', () => {
  const closeMethod = backpackSource.match(
    /\n\s*close\(\)\s*\{([\s\S]*?)\n  \}/
  )?.[1];

  assert.ok(closeMethod, 'Missing BackpackUI.close()');
  assert.match(closeMethod, /this\.dialog\.close\(\)/);
  assert.match(closeMethod, /this\.#releaseModalLock\(\)/);

  const release = backpackSource.match(
    /#releaseModalLock\(\)\s*\{([\s\S]*?)\n  \}/
  )?.[1];

  assert.ok(release, 'Missing modal ownership release');
  assert.match(release, /!this\.#ownsModalLock/);
  assert.match(release, /this\.isOpen\(\)/);
  assert.match(release, /this\.#ownsModalLock\s*=\s*false/);
  assert.match(release, /this\.player\.setInteractionModalOpen\(false\)/);
  assert.match(backpackSource, /this\.#ownsModalLock\s*=\s*true/);
  assert.match(
    backpackSource,
    /addEventListener\(['"]close['"],\s*\(\)\s*=>\s*this\.#releaseModalLock\(\)\)/
  );
});

test('UI-6: backpack exposes selected, equipped and awaiting-assignment visual states', () => {
  assert.ok(hasCssRule(
    /#backpack-dialog.*\.backpack-material\[aria-pressed=["']true["']\]/,
    /var\(--ui-honey\)/
  ));
  assert.ok(hasCssRule(
    /#backpack-dialog.*\.backpack-armor-card\.is-equipped/,
    /var\(--ui-mint\)/
  ));
  assert.ok(hasCssRule(
    /#backpack-dialog.*\.backpack-slot\.awaiting-assign/,
    /dashed\s+var\(--ui-honey\)/
  ));
  assert.ok(hasCssRule(
    /#backpack-dialog::backdrop/,
    /backdrop-filter\s*:\s*blur\(/
  ));
});

// UI-7 -----------------------------------------------------------------------

test('UI-7: workbench preserves mode controls, panels and the complete crafting contract', () => {
  const forge = byId('forge-modal');
  assert.equal(forge.attrs.role, 'dialog');
  assert.equal(forge.attrs['aria-modal'], 'true');
  assert.ok(hasClass(forge, 'forge-modal-hidden'));

  const header = oneWithClass(forge, 'forge-header');
  assert.equal(header.children.find(node => node.tag === 'h2')?.text, '🔨 制作工作台');
  requireIds(header, 'forge-diamond btn-forge-close');

  requireIds(forge, `
    forge-res-tree forge-res-stone forge-res-dirt forge-res-leaves
    forge-res-sand forge-res-coal forge-res-iron
    forge-craft-panel forge-salvage-panel forge-enhance-panel
  `);

  const modes = oneWithClass(forge, 'forge-modes');
  const modeButtons = modes.children.filter(node => node.tag === 'button');

  assert.deepEqual(
    modeButtons.map(node => node.attrs['data-forge-mode']),
    ['craft', 'salvage', 'enhance']
  );
  assert.deepEqual(modeButtons.map(node => node.text), ['制作', '分解', '强化']);

  for (const button of modeButtons) {
    const mode = button.attrs['data-forge-mode'];
    assert.equal(button.attrs['aria-controls'], `forge-${mode}-panel`);
    assert.equal(button.attrs['aria-pressed'], String(mode === 'craft'));
    const panel = byId(`forge-${mode}-panel`, forge);
    assert.equal(Object.hasOwn(panel.attrs, 'hidden'), mode !== 'craft');
  }

  const craft = byId('forge-craft-panel', forge);
  requireIds(craft, `
    craft-filters craft-available workbench craft-grid craft-empty craft-clear
    craft-details craft-title craft-desc craft-stepper craft-count
    craft-max craft-costs craft-output craft-confirm
    forge-craft-hint btn-forge-go-backpack
  `);

  const filters = byId('craft-filters', craft);
  assert.deepEqual(
    filters.children
      .filter(node => Object.hasOwn(node.attrs, 'data-category'))
      .map(node => node.attrs['data-category']),
    ['all', 'building', 'combat', 'potion', 'armor']
  );

  const stepper = byId('craft-stepper', craft);
  assert.deepEqual(
    stepper.children
      .filter(node => Object.hasOwn(node.attrs, 'data-step'))
      .map(node => node.attrs['data-step']),
    ['-1', '1']
  );

  assert.ok(Object.hasOwn(byId('craft-empty', craft).attrs, 'hidden'));
  assert.ok(Object.hasOwn(byId('btn-forge-go-backpack', craft).attrs, 'hidden'));
});

test('UI-7: salvage and enhancement retain all original IDs and targets', () => {
  const forge = byId('forge-modal');
  const salvage = byId('forge-salvage-panel', forge);
  const enhance = byId('forge-enhance-panel', forge);

  requireIds(salvage, `
    salvage-available salvage-clear forge-salvage-item forge-salvage-quantity
    salvage-minimum salvage-select-min forge-salvage-preview
    btn-forge-salvage forge-salvage-result
  `);

  assert.equal(byId('forge-salvage-item', salvage).tag, 'select');
  assert.equal(byId('forge-salvage-quantity', salvage).attrs.type, 'number');

  const targets = oneWithClass(enhance, 'forge-targets');
  assert.deepEqual(
    targets.children.map(node => node.attrs['data-target']),
    ['weapon', 'bow', 'head', 'chest', 'legs', 'feet']
  );

  const armor = byId('forge-armor', enhance);
  requireIds(armor, `
    armor-art armor-single armor-total armor-effect
    armor-hint btn-armor-upgrade armor-feedback
  `);

  const weapon = byId('forge-weapon', enhance);
  requireIds(weapon, `
    forge-weapon-icon forge-weapon-name forge-stat-damage forge-stat-arrow
    forge-stat-next-damage forge-stat-desc
    cost-coal-item cost-coal-text cost-iron-item cost-iron-text
    btn-forge-awaken forge-upgrade-result
  `);

  assert.ok(Object.hasOwn(armor.attrs, 'hidden'));
  assertVisibleMarkup(weapon);
});

test('UI-7: recipe affordability uses distinct mint and coral states', () => {
  assert.match(
    forgeSource,
    /owned\.className\s*=\s*max\s*\?\s*['"]wb-ready['"]\s*:\s*['"]wb-short['"]/
  );
  assert.match(
    forgeSource,
    /row\.className\s*=\s*shortage\s*\?\s*['"]wb-short['"]\s*:\s*['"]wb-ready['"]/
  );
  assert.match(
    forgeSource,
    /output\.className\s*=\s*preview\?\.ok\s*\?\s*['"]wb-ready['"]\s*:\s*['"]wb-short['"]/
  );

  assert.ok(hasCssRule(
    /#forge-modal.*\.wb-ready/,
    /color\s*:\s*var\(--ui-mint\)/
  ));
  assert.ok(hasCssRule(
    /#forge-modal.*\.wb-short/,
    /color\s*:\s*var\(--ui-danger\)/
  ));
  assert.ok(hasCssRule(
    /#forge-modal.*#craft-grid.*\.craft-card\[aria-pressed=["']true["']\]/,
    /var\(--ui-honey\)/
  ));
  assert.ok(hasCssRule(
    /#forge-modal.*#craft-confirm$/,
    /var\(--ui-honey-dark\)/
  ));

  assert.match(forgeSource, /this\.onOpenBackpack\?\.\(\)/);
  assert.match(forgeSource, /去背包饮用/);
  assert.match(forgeSource, /去背包装备/);
});

test('UI-6/UI-7: dialogs retain touch sizing, focus rings, scrolling and hidden states', () => {
  for (const id of ['backpack-dialog', 'forge-modal']) {
    assert.ok(
      cssRules.some(rule =>
        rule.selector.includes(`#${id}`) &&
        rule.selector.includes('button') &&
        /min-width\s*:\s*44px/.test(rule.declarations) &&
        /min-height\s*:\s*44px/.test(rule.declarations)
      ),
      `#${id} needs 44 × 44 minimum touch targets`
    );

    assert.ok(
      cssRules.some(rule =>
        rule.selector.includes(`#${id}`) &&
        rule.selector.includes(':focus-visible') &&
        /var\(--ui-honey\)/.test(rule.declarations)
      ),
      `#${id} needs a visible honey-gold keyboard focus ring`
    );

    assert.ok(
      cssRules.some(rule =>
        rule.selector.includes(`#${id}`) &&
        /overscroll-behavior\s*:\s*contain/.test(rule.declarations) &&
        /touch-action\s*:\s*pan-y/.test(rule.declarations)
      ),
      `#${id} needs contained vertical touch scrolling`
    );
  }

  assert.ok(hides(/#backpack-dialog:not\(\[open\]\)/));
  assert.ok(hides(/#forge-modal\.forge-modal-hidden/));
  assert.ok(hides(/\[hidden\]$/));
  assert.match(css, /@media\s*\(max-width:\s*600px\)/);
  assert.match(css, /@media\s*\(max-height:\s*480px\)/);
});

test('UI-7: arena capture guards block restricted bridges while leaving the HUD menu usable', t => {
  const listeners = new Map();
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      addEventListener(type, listener, options) {
        listeners.set(type, { listener, options });
      }
    }
  });

  t.after(() => {
    if (previousWindow) {
      Object.defineProperty(globalThis, 'window', previousWindow);
    } else {
      delete globalThis.window;
    }
  });

  const player = { arenaRestricted: true };
  const warnings = [];
  bindArenaControls({
    player,
    hud: { showToast: text => warnings.push(text) }
  });

  for (const type of ['keydown', 'pointerdown', 'touchstart', 'mousedown', 'click']) {
    assert.ok(listeners.has(type), `Missing arena ${type} capture guard`);
    assert.equal(listeners.get(type).options.capture, true);
  }

  function simulateClick(id) {
    let prevented = false;
    let stopped = false;
    const target = {
      closest(selectors) {
        const matches = selectors.split(',').map(selector => selector.trim());
        return matches.includes(`#${id}`) ? this : null;
      }
    };

    listeners.get('click').listener({
      type: 'click',
      target,
      preventDefault() { prevented = true; },
      stopImmediatePropagation() { stopped = true; }
    });

    return { prevented, stopped };
  }

  const locked = [
    'btn-pause-forge',
    'btn-backpack-go-forge',
    'btn-pause-tp',
    'btn-pause-feiyu'
  ];

  for (const id of locked) {
    byId(id);
    assert.deepEqual(
      simulateClick(id),
      { prevented: true, stopped: true },
      `Arena must lock #${id}`
    );
  }

  assert.equal(warnings.length, locked.length);

  assert.deepEqual(
    simulateClick('btn-hud-menu'),
    { prevented: false, stopped: false },
    'Arena must not lock #btn-hud-menu'
  );
  assert.equal(warnings.length, locked.length);

  player.arenaRestricted = false;
  for (const id of locked) {
    assert.deepEqual(
      simulateClick(id),
      { prevented: false, stopped: false },
      `Arena must release #${id} outside a duel`
    );
  }
});

test('UI-7: static compatibility IDs remain available across HUD and gameplay surfaces', () => {
  // Explicit static DOM contract: dynamically created quest, layout and supply
  // nodes are intentionally not required to exist in index.html.
  const compatibility = {
    application: `
      account-screen app status crosshair damage-arc damage-flash
      center-prompts bed-prompt notice-hint notice-touch feiyu-greet-hint
      feiyu-touch-actions btn-feiyu-greet btn-feiyu-shop fist-status-hint
      bed-sleep-status
    `,
    survival: `
      survival-header compass-bar compass-track compass-center
      survival-top phase-badge phase-timer weather-badge crouch-status
      nearby-mobs mob-counter castle-key-badge
      hud-desktop-actions btn-backpack-open btn-forge-open
      btn-hud-menu btn-hud-mute mp-status hud-service-controls
      btn-tp-teammate btn-feiyu-summon btn-team-damage feiyu-status
      hit-feedback shield-feedback arena-status
      boss-hp-bar boss-hp-name boss-hp-text boss-hp-fill
      play-objective play-objective-text btn-skip-first-night
      lightning-warning lightning-countdown lightning-announcement
      event-banner event-banner-title event-banner-sub
      info info-player-position survival-bottom hp-wrap hp-bar-bg
      hp-bar-fill hp-text score-wrap score-kills score-points
      feiyu-personal-score resource-wrap res-coal res-iron
      teammate-markers hud-toast held-item-label
    `,
    touch: `
      touch-controls touch-quick-bar btn-touch-forge btn-touch-backpack
      btn-touch-more btn-touch-pause touch-more-drawer
      touch-group-play touch-group-team touch-group-world
      btn-touch-workshop line-toggle team-ping btn-touch-cam
      btn-touch-tp btn-touch-feiyu btn-touch-return-spawn touch-detail
      btn-touch-night btn-touch-day btn-touch-spawn btn-touch-animals
      touch-joystick-zone touch-joystick-base touch-joystick-knob
      touch-actions btn-touch-crouch btn-touch-place
      btn-touch-jump btn-touch-action
    `,
    toolbar: `
      backpack-utility-icons bow-charge toolbar-container toolbar
      toolbar-0 toolbar-1 toolbar-2 toolbar-3 toolbar-4 toolbar-5
      toolbar-6 toolbar-7 toolbar-8 toolbar-9 toolbar-10
      toolbar-count-1 toolbar-count-2 toolbar-count-3 toolbar-count-4
      toolbar-count-5 toolbar-count-6 toolbar-count-7 toolbar-count-8
      toolbar-count-10 hud-key-hints btn-dismiss-hints
    `,
    pause: `
      overlay instructions pause-title pause-summary-meta btn-start-game
      btn-pause-backpack btn-pause-forge btn-world-workshop
      btn-quests btn-arcade player-name-input
      btn-name-hb btn-name-hyf btn-name-st btn-name-ts
      btn-return-spawn btn-pause-tp btn-pause-feiyu return-spawn-status
      btn-sound-mute sound-volume-slider sound-volume-label
      toggle-hud-hints toggle-hud-coords
      save-status-text btn-save-now btn-load-now
      btn-pause-skip-first-night btn-replay-guide
      btn-toggle-debug btn-reset-save weather-test-controls
    `,
    gameplayDialogs: `
      death-overlay death-card fatal-hit death-summary respawn-btn
      sign-dialog sign-title sign-text sign-status sign-cancel sign-save
      throw-button save-warning potion-hud
      notice-dialog notice-title notice-quests notice-history notice-text
      notice-count notice-close notice-publish notice-status
      feiyu-shop feiyu-shop-title feiyu-shop-balance
      feiyu-shop-status feiyu-shop-result
    `,
    backpack: `
      backpack-dialog backpack-title btn-backpack-go-forge
      backpack-instructions health-limit health-cost health-upgrade
      health-result backpack-armor-title backpack-armor-toggle
      backpack-armor-total backpack-armor-grid potion-shelf potion-list
      backpack-materials backpack-item-desc backpack-resources
      backpack-hotbar-title backpack-hotbar backpack-result
    `,
    workbench: `
      forge-modal forge-diamond btn-forge-close
      forge-res-tree forge-res-stone forge-res-dirt forge-res-leaves
      forge-res-sand forge-res-coal forge-res-iron
      forge-craft-panel craft-filters craft-available workbench
      craft-grid craft-empty craft-clear craft-details craft-title
      craft-desc craft-stepper craft-count craft-max craft-costs
      craft-output craft-confirm forge-craft-hint btn-forge-go-backpack
      forge-salvage-panel salvage-available salvage-clear
      forge-salvage-item forge-salvage-quantity salvage-minimum
      salvage-select-min forge-salvage-preview btn-forge-salvage
      forge-salvage-result forge-enhance-panel
      forge-armor armor-art armor-single armor-total armor-effect
      armor-hint btn-armor-upgrade armor-feedback
      forge-weapon forge-weapon-icon forge-weapon-name
      forge-stat-damage forge-stat-arrow forge-stat-next-damage
      forge-stat-desc cost-coal-item cost-coal-text
      cost-iron-item cost-iron-text btn-forge-awaken forge-upgrade-result
    `
  };

  const available = new Set(allIds);
  for (const [area, names] of Object.entries(compatibility)) {
    const missing = names.trim().split(/\s+/).filter(id => !available.has(id));
    assert.deepEqual(missing, [], `Missing ${area} compatibility IDs: ${missing.join(', ')}`);
  }
});

test('UI-7: index.html contains no empty or duplicate id attributes', () => {
  const occurrences = new Map();

  for (const id of allIds) {
    assert.ok(id.trim().length > 0, 'Empty id attribute');
    occurrences.set(id, (occurrences.get(id) ?? 0) + 1);
  }

  const duplicates = [...occurrences]
    .filter(([, count]) => count > 1)
    .map(([id, count]) => `${id} × ${count}`);

  assert.deepEqual(duplicates, [], `Duplicate DOM IDs: ${duplicates.join(', ')}`);
  assert.equal(occurrences.size, allIds.length);
});
