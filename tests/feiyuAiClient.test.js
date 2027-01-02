import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as THREE from 'three';

import { createFeiyuAiPanel } from '../scripts/feiyuAi/panel.js';
import { FeiyuAiController } from '../scripts/feiyuAi/controller.js';
import {
  FEIYU_QUICK_COMMANDS,
  parseFeiyuLocal
} from '../scripts/feiyuAi/planner.js';
import { terrainBlocks } from '../scripts/voxelTerrain.js';

function source(path) {
  return readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
}

/**
 * Minimal event-bubbling DOM fixture. No browser, WebGL context,
 * external DOM package or global test dependency is required.
 */
class TestElement {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.id = '';
    this.className = '';
    this.children = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.listeners = new Map();
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    this._text = '';
    this.style = {
      setProperty(key, value) {
        this[key] = value;
      }
    };

    const classes = new Set();

    this.classList = {
      toggle(name, enabled) {
        if (enabled) classes.add(name);
        else classes.delete(name);
      },
      contains(name) {
        return classes.has(name);
      }
    };
  }

  get textContent() {
    return this._text + this.children.map(node => node.textContent).join('');
  }

  set textContent(value) {
    this._text = String(value);
    this.children = [];
  }

  set innerHTML(value) {
    throw new Error(`Unexpected innerHTML write: ${value}`);
  }

  get firstElementChild() {
    return this.children[0] ?? null;
  }

  get scrollHeight() {
    return this.children.length * 30;
  }

  append(...nodes) {
    for (const node of nodes) {
      node.parentNode = this;
      this.children.push(node);
    }
  }

  remove() {
    if (!this.parentNode) return;

    const siblings = this.parentNode.children;
    const index = siblings.indexOf(this);

    if (index !== -1) siblings.splice(index, 1);

    this.parentNode = null;
  }

  setAttribute(key, value) {
    this.attributes.set(key, String(value));
  }

  getAttribute(key) {
    return this.attributes.get(key) ?? null;
  }

  hasAttribute(key) {
    return this.attributes.has(key);
  }

  removeAttribute(key) {
    this.attributes.delete(key);
  }

  addEventListener(type, callback) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(callback);
  }

  emit(type, properties = {}) {
    const event = {
      target: this,
      type,
      defaultPrevented: false,
      stopped: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {
        this.stopped = true;
      },
      ...properties
    };

    let current = this;

    while (current) {
      for (const callback of current.listeners.get(type) ?? []) {
        callback(event);
      }

      if (event.stopped) break;
      current = current.parentNode;
    }

    return event;
  }

  click() {
    if (!this.disabled) this.emit('click');
  }

  focus() {
    document.activeElement = this;
  }

  showModal() {
    this.setAttribute('open', '');
  }

  close() {
    this.removeAttribute('open');
  }
}

function walk(node) {
  return [node, ...node.children.flatMap(walk)];
}

function installDom(t) {
  const previous = globalThis.document;
  const doc = new TestElement('#document');
  const body = new TestElement('body');

  doc.append(body);

  globalThis.document = Object.assign(doc, {
    body,
    activeElement: body,
    createElement: tag => new TestElement(tag),
    getElementById: id => walk(body).find(node => node.id === id),
    defaultView: {
      innerHeight: 800,
      matchMedia: () => ({ matches: false }),
      addEventListener() {},
      removeEventListener() {}
    }
  });

  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });

  return {
    body,
    id: id => document.getElementById(id),
    action: action => walk(body).find(
      node => node.getAttribute('data-act') === action
    )
  };
}

test('panel creates dialog, guide, ten approved chips and isolated controls', t => {
  const { body, id, action } = installDom(t);
  const sent = [];

  let summons = 0;
  let stops = 0;
  let undos = 0;

  const panel = createFeiyuAiPanel({
    onSend: text => sent.push(text),
    onSummon: () => summons++,
    onStop: () => stops++,
    onUndo: () => undos++
  });

  const dialog = id('feiyu-ai-panel');
  const bubble = id('feiyu-ai-bubble');

  assert.equal(body.children.length, 2);
  assert.equal(dialog.tagName, 'DIALOG');
  assert.equal(dialog.getAttribute('aria-labelledby'), 'fa-title');
  assert.equal(id('fa-title').textContent, '🐟 大肥鱼 AI 指挥');
  assert.equal(id('fa-quota').textContent, '本地模式');
  assert.equal(id('fa-unsummoned').hidden, false);
  assert.equal(bubble.hidden, true);

  const chips = id('fa-chips').children;

  assert.equal(chips.length, 10);
  assert.equal(chips.length, FEIYU_QUICK_COMMANDS.length);

  chips.forEach((chip, index) => {
    const command = FEIYU_QUICK_COMMANDS[index];

    assert.equal(chip.getAttribute('data-command-id'), command.id);
    assert.equal(chip.textContent, command.label);

    chip.click();
    assert.equal(sent.at(-1), command.text);
  });

  action('summon').click();
  assert.equal(summons, 1);

  assert.equal(id('fa-input').getAttribute('maxlength'), '256');
  assert.equal(id('fa-input').getAttribute('rows'), '2');
  assert.equal(id('fa-count').textContent, '0/160');

  panel.open();
  assert.equal(panel.isOpen(), true);

  for (const type of [
    'pointerdown', 'pointerup', 'mousedown', 'click',
    'touchstart', 'touchmove', 'wheel', 'keydown', 'keyup'
  ]) {
    assert.equal(id('fa-input').emit(type).stopped, true);
    assert.equal(bubble.emit(type).stopped, true);
  }

  panel.render({
    summoned: true,
    aiEnabled: true,
    aiRemaining: 9,
    state: 'building',
    label: '小屋',
    progress: { done: 12, total: 44 },
    canUndo: true,
    reply: '正在认真盖房子！'
  });

  assert.equal(id('fa-unsummoned').hidden, true);
  assert.equal(id('fa-quota').textContent, 'AI · 今日余 9 次');
  assert.match(id('fa-bubble-status').textContent, /12\/44/);

  const bar = walk(bubble).find(node => node.className === 'fa-bar');

  assert.equal(bar.hidden, false);
  assert.equal(bar.children[0].style.width, '27%');

  assert.equal(action('bubble-stop').hidden, false);
  assert.equal(action('bubble-undo').hidden, false);

  action('bubble-stop').click();
  action('bubble-undo').click();

  assert.equal(stops, 1);
  assert.equal(undos, 1);

  panel.close();
  assert.equal(panel.isOpen(), false);

  panel.render({
    summoned: true,
    state: 'idle',
    canUndo: false,
    reply: '完工啦！'
  });

  assert.equal(action('bubble-stop').hidden, true);
  assert.equal(action('bubble-undo').hidden, true);
  assert.equal(bar.hidden, true);
  assert.equal(bubble.hidden, false);
});

test('focused bubble controls pass gameplay shortcuts but isolate activation keys', t => {
  const { id, action } = installDom(t);
  const panel = createFeiyuAiPanel();

  panel.render({ summoned: true, state: 'following' });

  const stop = action('bubble-stop');

  assert.equal(panel.isOpen(), false);
  assert.equal(id('feiyu-ai-bubble').hidden, false);
  assert.equal(stop.hidden, false);

  stop.focus();
  assert.equal(document.activeElement, stop);

  for (const type of ['keydown', 'keypress', 'keyup']) {
    const reached = [];

    document.addEventListener(type, event => reached.push(event.code));

    assert.equal(
      stop.emit(type, { key: 'F6', code: 'F6' }).stopped,
      false
    );

    assert.equal(
      stop.emit(type, { key: 'w', code: 'KeyW' }).stopped,
      false
    );

    for (const [key, code] of [['Enter', 'Enter'], [' ', 'Space']]) {
      const event = stop.emit(type, { key, code });

      assert.equal(event.stopped, true);
      assert.equal(event.defaultPrevented, false);
    }

    assert.deepEqual(reached, ['F6', 'KeyW']);
  }

  panel.open();

  const modalShortcut = id('fa-input').emit('keydown', {
    key: 'F6',
    code: 'F6'
  });

  assert.equal(modalShortcut.stopped, true);
  assert.equal(modalShortcut.defaultPrevented, true);
  assert.equal(panel.isOpen(), false);
});

test('panel Enter and Escape respect IME, keyCode 229 and Shift+Enter', t => {
  const { id } = installDom(t);
  const sent = [];

  let closed = 0;

  const panel = createFeiyuAiPanel({
    onSend: text => sent.push(text),
    onClose: () => closed++
  });

  panel.open();

  const input = id('fa-input');

  input.value = '盖个小屋';
  input.emit('input');
  assert.equal(id('fa-count').textContent, '4/160');

  input.emit('compositionstart');
  input.emit('keydown', { key: 'Enter' });
  input.emit('keydown', { key: 'Escape' });

  assert.equal(sent.length, 0);
  assert.equal(closed, 0);

  input.emit('compositionend');

  input.emit('keydown', { key: 'Enter', isComposing: true });
  input.emit('keydown', { key: 'Escape', isComposing: true });
  input.emit('keydown', { key: 'Enter', keyCode: 229 });
  input.emit('keydown', { key: 'Escape', keyCode: 229 });

  assert.equal(sent.length, 0);
  assert.equal(closed, 0);

  const cancel = id('feiyu-ai-panel').emit('cancel');
  assert.equal(cancel.defaultPrevented, true);
  assert.equal(closed, 0);

  input.emit('keyup', { key: 'Enter' });
  input.emit('keydown', { key: 'Enter', shiftKey: true });

  assert.equal(sent.length, 0);

  input.emit('keydown', { key: 'Enter' });

  assert.deepEqual(sent, ['盖个小屋']);
  assert.equal(input.value, '');

  input.value = '鱼'.repeat(161);
  input.emit('input');
  input.emit('keydown', { key: 'Enter' });

  assert.equal(sent.length, 1);

  input.emit('keydown', { key: 'Escape' });

  assert.equal(closed, 1);
  assert.equal(panel.isOpen(), false);
});

test('chat uses textContent and retains only the newest twenty messages', t => {
  const { id } = installDom(t);
  const panel = createFeiyuAiPanel();
  const payload = '<img src=x onerror="unexpected()">';

  panel.appendMessage('user', payload);
  panel.appendMessage('feiyu', payload, { source: 'ai' });

  const log = id('fa-log');

  assert.equal(log.children[0].children[1].textContent, payload);
  assert.equal(log.children[1].children[1].textContent, payload);
  assert.equal(log.children[1].children[1].children.length, 0);
  assert.equal(log.children[0].children[0].textContent, '你');
  assert.equal(log.children[1].children[0].textContent, '大肥鱼 · AI');

  for (let i = 0; i < 25; i++) {
    panel.appendMessage('feiyu', `消息${i}`, { source: 'local' });
  }

  assert.equal(log.children.length, 20);
  assert.equal(log.children[0].children[1].textContent, '消息5');
  assert.equal(log.children.at(-1).children[1].textContent, '消息24');

  panel.clearLog();
  assert.equal(log.children.length, 0);
});

function fixture({ online = false, guest = false, realPanel = false } = {}) {
  let now = 10000;
  let opened = false;

  const messages = [];
  const sent = [];
  const renders = [];
  const directives = [];
  const attacks = [];
  const playing = [];
  const blocks = new Map();

  let callbacks;
  let touchCancelled = 0;

  const panel = {
    open() {
      opened = true;
    },
    close() {
      opened = false;
    },
    isOpen() {
      return opened;
    },
    appendMessage(role, text, meta) {
      messages.push({ role, text, meta });
    },
    clearLog() {
      messages.length = 0;
    },
    render(state) {
      renders.push(state);
    }
  };

  const player = {
    id: 'owner',
    playerName: '测试玩家',
    position: { x: 0, y: 1.8, z: 0 },
    height: 1.8,
    yaw: 0,
    inventory: {
      tree: 100, stone: 100, dirt: 100, sand: 100
    },
    isDead: false,
    isActive: true,
    interactionModalOpen: false,
    startPlaying(value) {
      playing.push(value);
      this.isActive = value;
    },
    setInteractionModalOpen(value) {
      this.interactionModalOpen = value;
    }
  };

  const feiyu = {
    ownerKey: 'owner',
    own: {
      hp: 100,
      position: { x: 0, y: 0, z: 0 },
      yaw: 0,
      mode: 'idle'
    },
    setTaskDirective(owner, directive) {
      directives.push({ owner, directive });
    },
    setTaskPosition(owner, position) {
      if (owner !== this.ownerKey) return false;

      this.own.position = { ...position };
      return true;
    }
  };

  const world = {
    canEditTerrain: () => true,
    getTerrainBlockId(x, y, z) {
      return blocks.get(`${x},${y},${z}`) ?? terrainBlocks.empty.id;
    },
    addBlock(x, y, z, id) {
      blocks.set(`${x},${y},${z}`, id);
    },
    removeBlock(x, y, z) {
      return blocks.delete(`${x},${y},${z}`);
    }
  };

  const mobManager = {
    mobs: [],
    animals: new Map(),
    attackWithCompanion(entity, owner, localPlayer, damage) {
      attacks.push({ entity, owner, localPlayer, damage });
      entity.hp -= damage;
      return true;
    }
  };

  const mpClient = {
    connected: online,
    solo: !online,
    worldMode: 'survival',
    myId: 'owner',
    roomId: 'room-a',
    accountGame: online ? { guest } : null,
    arcade: {},
    remotePlayersMap: new Map(),
    sendFeiyuAi(payload) {
      sent.push(payload);
      return true;
    }
  };

  const controller = new FeiyuAiController({
    player,
    world,
    feiyu,
    mobManager,
    mpClient,
    hud: {},
    touchControls: {
      cancelInput() {
        touchCancelled++;
      }
    },
    createPanel(options) {
      callbacks = options;
      return realPanel ? createFeiyuAiPanel(options) : panel;
    },
    now: () => now
  });

  function enableAi(remaining = 8) {
    controller.open();

    const request = sent.findLast(item => item.action === 'status');

    assert.ok(request);

    controller.receive({
      type: 'feiyu_ai',
      action: 'status',
      requestId: request.requestId,
      enabled: true,
      remaining,
      provider: 'test'
    });
  }

  return {
    controller,
    player,
    feiyu,
    world,
    mobManager,
    mpClient,
    messages,
    sent,
    renders,
    directives,
    attacks,
    playing,
    blocks,
    panel: controller.panel,
    callbacks,
    enableAi,
    advance(ms) {
      now += ms;
    },
    get touchCancelled() {
      return touchCancelled;
    }
  };
}

test('offline and guest commands execute locally without AI transport', () => {
  for (const options of [{}, { online: true, guest: true }]) {
    const f = fixture(options);

    assert.equal(f.controller.canUseOnlineAi(), false);

    f.controller.open();
    f.controller.submit('在我前面用原木盖个小木屋');

    assert.equal(f.sent.length, 0);
    assert.equal(f.controller.executor.getStatus().state, 'building');

    assert.equal(
      f.messages.at(-1).text,
      parseFeiyuLocal('在我前面用原木盖个小木屋').reply
    );

    assert.equal(f.messages.at(-1).meta.source, 'local');

    f.controller.stop();
  }
});

test('opening and closing own exactly one interaction modal lock', () => {
  const f = fixture({ online: true });

  assert.equal(f.controller.open(), true);
  assert.equal(f.panel.isOpen(), true);
  assert.equal(f.player.interactionModalOpen, true);
  assert.equal(f.touchCancelled, 1);
  assert.deepEqual(f.playing, [false]);
  assert.equal(f.sent[0].action, 'status');

  f.controller.open();
  assert.equal(f.touchCancelled, 1);

  f.controller.close();

  assert.equal(f.player.interactionModalOpen, false);
  assert.deepEqual(f.playing, [false, true]);

  f.player.bedRest = true;
  assert.equal(f.controller.open(), false);

  f.player.bedRest = false;
  f.player.interactionModalOpen = true;
  assert.equal(f.controller.open(), false);

  f.controller.close();
  assert.equal(f.player.interactionModalOpen, true);
});

test('arcade and transfers release the owned modal without restarting gameplay', () => {
  const flags = [
    f => [f.mpClient.arcade, 'active'],
    f => [f.mpClient.arcade, 'page'],
    f => [f.mpClient, 'transferring'],
    f => [f.mpClient.accountGame, 'transferring']
  ];

  for (const flag of flags) {
    const f = fixture({ online: true });
    const [target, key] = flag(f);

    assert.equal(f.controller.open(), true);
    assert.equal(f.player.interactionModalOpen, true);
    assert.ok(f.controller.statusRequestId);

    target[key] = true;

    assert.equal(f.controller.allowed(), false);
    assert.equal(f.controller.close(), true);
    assert.equal(f.panel.isOpen(), false);
    assert.equal(f.controller.ownsModal, false);
    assert.equal(f.player.interactionModalOpen, false);
    assert.equal(f.controller.statusRequestId, null);
    assert.deepEqual(f.playing, [false]);

    assert.equal(f.controller.open(), false);
    assert.equal(f.controller.submit('跟我走'), false);

    target[key] = false;
    f.controller.update(0.016);

    assert.equal(f.player.interactionModalOpen, false);
    assert.equal(f.controller.open(), true);
    assert.equal(f.player.interactionModalOpen, true);

    f.controller.close();

    assert.equal(f.player.interactionModalOpen, false);
    assert.deepEqual(f.playing, [false, false, true]);
  }
});

test('close hides an existing task bubble immediately during a pause', t => {
  const { id } = installDom(t);
  const f = fixture({ online: true, realPanel: true });

  assert.equal(f.controller.open(), true);
  assert.equal(f.controller.submit('跟我走'), true);
  assert.equal(f.controller.close(), true);

  const bubble = id('feiyu-ai-bubble');

  assert.equal(f.panel.isOpen(), false);
  assert.equal(bubble.hidden, false);
  assert.equal(f.controller.executor.getStatus().state, 'following');

  f.mpClient.accountGame.paused = true;

  // No update frame runs while the game is paused.
  assert.equal(f.controller.close(false), false);
  assert.equal(bubble.hidden, true);
  assert.equal(f.controller.executor.getStatus().state, 'idle');
  assert.equal(f.controller.statusRequestId, null);
  assert.equal(f.directives.at(-1).directive.type, 'none');
});

test('controller rejects invalid lengths and attempts one automatic summon', () => {
  const f = fixture();

  let summons = 0;

  f.feiyu.own = null;
  f.mpClient.summonFeiyu = () => {
    summons++;
    return true;
  };

  assert.equal(f.controller.submit('   '), false);
  assert.equal(f.controller.submit('鱼'.repeat(161)), false);
  assert.equal(summons, 0);

  assert.equal(f.controller.submit('跟我走'), false);
  assert.equal(summons, 1);

  assert.equal(f.controller.executor.getStatus().state, 'idle');
  assert.match(f.messages.at(-1).text, /大肥鱼/);
});

test('status discovery survives unsummoned frames and enables AI without reopening', () => {
  const f = fixture({ online: true });
  const companion = f.feiyu.own;

  f.feiyu.own = null;
  f.mpClient.summonFeiyu = () => {
    f.feiyu.own = companion;
    return true;
  };

  assert.equal(f.controller.open(), true);

  const status = f.sent.at(-1);

  assert.equal(status.action, 'status');

  f.controller.update(0.016);

  assert.equal(f.controller.statusRequestId, status.requestId);

  assert.equal(f.controller.receive({
    type: 'feiyu_ai',
    action: 'status',
    requestId: status.requestId,
    enabled: true,
    remaining: 3,
    provider: 'test'
  }), true);

  assert.equal(f.controller.aiEnabled, true);
  assert.equal(f.controller.aiRemaining, 3);
  assert.equal(f.controller.summon(), true);

  f.controller.update(0.016);

  assert.equal(f.panel.isOpen(), true);
  assert.equal(f.controller.submit('盖个小屋'), true);
  assert.deepEqual(f.sent.map(item => item.action), ['status', 'command']);
  assert.equal(f.controller.pending.requestId, f.sent.at(-1).requestId);
  assert.equal(f.touchCancelled, 1);

  f.controller.stop();
});

test('an asynchronous summon retries unknown or stale status discovery once', () => {
  for (const scenario of ['failed', 'expired', 'lost']) {
    const f = fixture({ online: true });
    const companion = f.feiyu.own;

    f.feiyu.own = null;

    assert.equal(f.controller.open(), true);
    f.controller.update(0.016);

    const first = f.sent.at(-1);

    if (scenario !== 'lost') {
      assert.equal(f.controller.receive({
        type: 'feiyu_ai',
        action: 'status',
        requestId: first.requestId,
        ...(scenario === 'failed'
          ? { error: 'temporarily unavailable' }
          : { enabled: true, remaining: 4 })
      }), true);
    }

    if (scenario === 'expired') f.advance(60_001);
    if (scenario === 'lost') f.advance(8501);

    f.feiyu.own = companion;
    f.controller.update(0.016);
    f.controller.update(0.016);

    assert.deepEqual(
      f.sent.map(item => item.action),
      ['status', 'status'],
      scenario
    );

    const retry = f.sent.at(-1);

    assert.notEqual(retry.requestId, first.requestId);
    assert.equal(f.controller.statusRequestId, retry.requestId);

    assert.equal(f.controller.receive({
      type: 'feiyu_ai',
      action: 'status',
      requestId: first.requestId,
      enabled: true,
      remaining: 99
    }), false);

    assert.equal(f.controller.receive({
      type: 'feiyu_ai',
      action: 'status',
      requestId: retry.requestId,
      enabled: true,
      remaining: 2
    }), true);

    assert.equal(f.controller.aiRemaining, 2);
    assert.equal(f.controller.submit('盖个小屋'), true);
    assert.equal(f.sent.at(-1).action, 'command');

    f.controller.stop();
  }
});

test('a summon during unanswered status discovery retries once at the original timeout', () => {
  const f = fixture({ online: true });
  const companion = f.feiyu.own;

  f.feiyu.own = null;
  f.mpClient.summonFeiyu = () => true;

  assert.equal(f.controller.open(), true);
  assert.equal(f.controller.summon(), true);

  const first = f.sent.at(-1);

  assert.equal(first.action, 'status');

  f.advance(1000);
  f.feiyu.own = companion;
  f.controller.update(0.016);

  f.advance(7499);
  f.controller.update(0.016);

  assert.deepEqual(f.sent.map(item => item.action), ['status']);
  assert.equal(f.controller.statusRequestId, first.requestId);
  assert.equal(f.controller.aiEnabled, false);

  f.advance(2);
  f.controller.update(0.016);
  f.controller.update(0.016);

  assert.deepEqual(f.sent.map(item => item.action), ['status', 'status']);

  const retry = f.sent.at(-1);

  assert.notEqual(retry.requestId, first.requestId);
  assert.equal(f.controller.statusRequestId, retry.requestId);

  assert.equal(f.controller.receive({
    type: 'feiyu_ai',
    action: 'status',
    requestId: retry.requestId,
    enabled: true,
    remaining: 3
  }), true);

  assert.equal(f.controller.aiEnabled, true);
  assert.equal(f.controller.aiRemaining, 3);
  assert.equal(f.controller.statusRequestId, null);

  f.advance(60_001);
  f.controller.update(0.016);

  assert.deepEqual(f.sent.map(item => item.action), ['status', 'status']);
});

test('status requires an outstanding exact non-null request ID across rooms', () => {
  const f = fixture({ online: true });

  assert.equal(f.controller.open(), true);

  const previous = f.sent.at(-1);

  f.mpClient.roomId = 'room-b';
  f.controller.update(0.016);

  assert.equal(f.controller.statusRequestId, null);

  const status = {
    type: 'feiyu_ai',
    action: 'status',
    enabled: true,
    remaining: 99,
    provider: 'previous-session'
  };

  function rejectUncorrelated() {
    const outstanding = f.controller.statusRequestId;

    for (const fields of [
      {},
      { requestId: null },
      { requestId: previous.requestId }
    ]) {
      assert.equal(f.controller.receive({ ...status, ...fields }), false);
      assert.equal(f.controller.statusRequestId, outstanding);
      assert.equal(f.controller.aiEnabled, false);
      assert.equal(f.controller.aiRemaining, null);
      assert.equal(f.controller.aiProvider, '');
    }
  }

  rejectUncorrelated();

  assert.equal(f.controller.open(), true);

  const current = f.sent.at(-1);

  assert.notEqual(current.requestId, previous.requestId);
  assert.equal(f.controller.statusRequestId, current.requestId);

  rejectUncorrelated();

  assert.equal(f.controller.receive({
    ...status,
    requestId: current.requestId,
    remaining: 5,
    provider: 'current-session'
  }), true);

  assert.equal(f.controller.statusRequestId, null);

  assert.equal(f.controller.receive({
    ...status,
    requestId: current.requestId
  }), false);

  assert.equal(f.controller.aiEnabled, true);
  assert.equal(f.controller.aiRemaining, 5);
  assert.equal(f.controller.aiProvider, 'current-session');
});

test('AI command uses sanitized context and validates the correlated response', () => {
  const f = fixture({ online: true });
  f.enableAi();

  f.mobManager.mobs.push({
    mobId: 'mob-1',
    hp: 30,
    position: { x: 1, y: 0, z: 0 },
    privateField: 'must not be transmitted'
  });

  f.mpClient.worldMode = 'freeplay';

  assert.equal(f.controller.submit('给我设计一个漂亮的建筑'), true);

  const command = f.sent.at(-1);

  assert.equal(command.action, 'command');
  assert.equal(command.context.nearby.mobs[0].id, 'mob-1');
  assert.equal(command.context.friendlyFire, false);
  assert.equal(command.context.mode, 'freeplay');

  assert.equal(
    JSON.stringify(command.context).includes('must not be transmitted'),
    false
  );

  assert.equal(
    f.controller.receive({
      type: 'feiyu_ai',
      action: 'command',
      requestId: 'wrong-id',
      reply: '不应执行',
      plan: [{ action: 'stay' }]
    }),
    false
  );

  assert.equal(f.controller.executor.getStatus().state, 'idle');

  f.controller.receive({
    type: 'feiyu_ai',
    action: 'command',
    requestId: command.requestId,
    enabled: true,
    remaining: 7,
    reply: '好呀，我来造一座高塔！',
    plan: [{
      action: 'build',
      template: 'tower',
      material: 'stone',
      size: 5
    }]
  });

  assert.equal(f.controller.aiRemaining, 7);
  assert.equal(f.controller.pending, null);
  assert.equal(f.controller.executor.getStatus().state, 'building');
  assert.equal(f.messages.at(-1).meta.source, 'ai');
  assert.equal(f.directives.at(-1).directive.type, 'stay');

  f.controller.stop();
});

test('posture, stop-word and undo commands never spend AI tokens', () => {
  const f = fixture({ online: true });
  f.enableAi();

  for (const text of [
    '跟我走',
    '跟着我走',
    '原地待命',
    '原地待命别动',
    '停下',
    '保护我',
    '撤回建筑',
    '撤回',
    '撤回刚才盖的建筑'
  ]) {
    assert.equal(f.controller.submit(text), true);

    assert.equal(
      f.sent.filter(item => item.action === 'command').length,
      0
    );
  }

  assert.equal(f.controller.aiRemaining, 8);
  assert.equal(f.controller.pending, null);
});

test('AI errors, malformed plans, disabled AI and quota zero fall back locally', () => {
  const failures = [
    { error: 'provider unavailable' },
    { ok: false },
    { enabled: false },
    { remaining: 0 },
    {
      reply: '不合法的计划',
      plan: [{ action: 'delete_world' }]
    },
    {
      reply: '不合法的坐标',
      plan: [{
        action: 'build',
        ops: [{ op: 'voxel', at: [999, 0, 0] }]
      }]
    },
    {
      reply: '附带非法参数',
      plan: [{ action: 'follow', unexpected: true }]
    }
  ];

  for (const failure of failures) {
    const f = fixture({ online: true });
    f.enableAi();

    f.controller.submit('造座石塔');

    const command = f.sent.at(-1);

    f.controller.receive({
      type: 'feiyu_ai',
      action: 'command',
      requestId: command.requestId,
      ...failure
    });

    assert.equal(f.controller.pending, null);
    assert.equal(f.controller.executor.getStatus().state, 'building');

    assert.ok(
      f.messages.some(message =>
        message.text.includes('AI 暂不可用，已切换本地模式执行')
      )
    );

    assert.equal(f.messages.at(-1).meta.source, 'local');

    f.controller.stop();
  }
});

test('known zero quota skips transport before submitting a build', () => {
  const f = fixture({ online: true });
  f.enableAi(0);

  f.controller.submit('盖个小屋');

  assert.equal(f.sent.filter(item => item.action === 'command').length, 0);
  assert.equal(f.controller.executor.getStatus().state, 'building');
});

test('8.5s timeout falls back once and ignores late AI responses', () => {
  const f = fixture({ online: true });
  f.enableAi();

  f.controller.submit('盖一座房子');

  const command = f.sent.at(-1);

  f.advance(8499);
  f.controller.update(0);

  assert.ok(f.controller.pending);

  f.advance(1);
  f.controller.update(0);

  assert.equal(f.controller.pending, null);
  assert.equal(f.controller.executor.getStatus().state, 'building');

  const before = f.messages.length;

  f.controller.receive({
    type: 'feiyu_ai',
    action: 'command',
    requestId: command.requestId,
    reply: '迟到的回复',
    plan: [{ action: 'stay' }]
  });

  assert.equal(f.messages.length, before);
  assert.equal(f.controller.executor.getStatus().state, 'building');
});

test('a new local posture cancels an outstanding AI command', () => {
  const f = fixture({ online: true });
  f.enableAi();

  f.controller.submit('帮我设计一个建筑');
  const command = f.sent.at(-1);

  f.controller.submit('原地待命');

  assert.equal(f.controller.pending, null);
  assert.equal(f.controller.executor.getStatus().state, 'staying');

  f.controller.receive({
    type: 'feiyu_ai',
    action: 'command',
    requestId: command.requestId,
    reply: '迟到的指令',
    plan: [{ action: 'follow' }]
  });

  assert.equal(f.controller.executor.getStatus().state, 'staying');
});

test('death, arena, snow ride, arcade, logout and room changes cancel work', () => {
  const changes = [
    f => { f.player.isDead = true; },
    f => { f.player.arenaRestricted = true; },
    f => { f.player.snowRide = 'sled'; },
    f => { f.mpClient.arcade.active = true; },
    f => { f.mpClient.transferring = true; },
    f => { f.mpClient.accountGame.transferring = true; },
    f => { f.mpClient.partyPaused = true; },
    f => { f.mpClient.accountGame.paused = true; },
    f => { f.mpClient.accountGame.ended = true; },
    f => { f.mpClient.sessionId = 'new-session'; },
    f => { f.mpClient.generation = 2; },
    f => { f.mpClient.accountGame.accountId = 'new-account'; },
    f => { f.mpClient.accountGame.sessionId = 'new-session'; },
    f => { f.mpClient.accountGame.generation = 2; },
    f => { f.mpClient.connected = false; },
    f => { f.mpClient.accountGame = null; },
    f => { f.mpClient.roomId = 'room-b'; },
    f => { f.feiyu.ownerKey = 'other-owner'; }
  ];

  for (const change of changes) {
    const f = fixture({ online: true });
    f.enableAi();

    f.controller.submit('跟我走');
    f.controller.submit('帮我建一座城堡');

    assert.ok(f.controller.pending);

    change(f);
    f.controller.update(0.016);

    assert.equal(f.panel.isOpen(), false);
    assert.equal(f.controller.pending, null);
    assert.equal(f.controller.executor.getStatus().state, 'idle');

    assert.ok(
      f.directives.some(entry =>
        entry.owner === 'owner' && entry.directive.type === 'none'
      )
    );
  }
});

test('controller resolves live mob and animal entities through companion combat', () => {
  const f = fixture();

  const animal = {
    mobId: 'pig-1',
    species: 'pig',
    hp: 30,
    position: { x: 1, y: 0, z: 0 }
  };

  const mob = {
    mobId: 'mob-1',
    hp: 30,
    position: { x: 1, y: 0, z: 1 }
  };

  f.mobManager.animals.set(animal.mobId, animal);
  f.mobManager.mobs.push(mob);

  f.controller.submit('攻击附近的动物');
  f.controller.update(0.016);

  assert.equal(f.attacks.length, 1);
  assert.equal(f.attacks[0].entity, animal);
  assert.equal(f.attacks[0].localPlayer, f.player);
  assert.equal(f.attacks[0].owner.id, 'owner');
  assert.equal(f.attacks[0].damage, 15);
  assert.equal(animal.hp, 15);

  f.controller.submit('攻击最近的怪物');
  f.controller.update(1.3);

  assert.equal(f.attacks.length, 2);
  assert.equal(f.attacks[1].entity, mob);
  assert.equal(mob.hp, 15);
});

function completeStoneBuild(f, remaining = 7) {
  assert.equal(f.controller.submit('放一个石头方块'), true);

  const request = f.sent.at(-1);

  assert.equal(request.action, 'command');

  const response = {
    type: 'feiyu_ai',
    action: 'command',
    requestId: request.requestId,
    enabled: true,
    remaining,
    reply: '放好啦！',
    plan: [{
      action: 'build',
      material: 'stone',
      ops: [{ op: 'voxel', at: [0, 0, 0] }]
    }]
  };

  assert.equal(f.controller.receive(response), true);
  assert.equal(f.controller.pending, null);
  assert.equal(f.messages.at(-1).meta.source, 'ai');

  f.controller.update(0.15);

  assert.equal(f.blocks.size, 1);
  assert.equal(f.player.inventory.stone, 99);
  assert.equal(f.controller.executor.getStatus().canUndo, true);

  return response;
}

test('completed builds cannot be undone after restricted-state transitions', () => {
  const restrictions = [
    ['death', (f, active) => { f.player.isDead = active; }],
    ['arena', (f, active) => { f.player.arenaRestricted = active; }],
    ['snow ride', (f, active) => {
      f.player.snowRide = active ? 'sled' : null;
    }],
    ['arcade', (f, active) => { f.mpClient.arcade.active = active; }]
  ];

  for (const [name, setRestricted] of restrictions) {
    const f = fixture({ online: true });

    f.enableAi();
    completeStoneBuild(f);

    const previousBlocks = new Map(f.blocks);

    setRestricted(f, true);
    f.controller.update(0.016);

    assert.equal(f.controller.allowed(), false, name);
    assert.equal(f.panel.isOpen(), false, name);
    assert.equal(f.controller.pending, null, name);
    assert.equal(f.controller.executor.getStatus().canUndo, false, name);
    assert.equal(f.controller.executor.getStatus().state, 'idle', name);
    assert.equal(f.renders.at(-1).canUndo, false, name);
    assert.equal(f.directives.at(-1).directive.type, 'none', name);
    assert.equal(f.controller.undo(), false, name);

    setRestricted(f, false);
    f.controller.update(0.016);

    assert.equal(f.controller.allowed(), true, name);
    assert.equal(f.controller.executor.getStatus().canUndo, false, name);
    assert.equal(f.controller.undo(), false, name);
    assert.deepEqual(f.blocks, previousBlocks, name);
    assert.equal(f.player.inventory.stone, 99, name);
  }
});

test('ordinary Stop preserves a completed building for undo', () => {
  const f = fixture({ online: true });

  f.enableAi();
  completeStoneBuild(f);

  assert.equal(f.controller.submit('跟我走'), true);
  assert.equal(f.controller.executor.getStatus().state, 'following');

  assert.equal(f.controller.stop(), true);
  assert.equal(f.controller.executor.getStatus().state, 'idle');
  assert.equal(f.directives.at(-1).directive.type, 'none');

  assert.equal(f.blocks.size, 1);
  assert.equal(f.controller.executor.getStatus().canUndo, true);
  assert.equal(f.controller.undo(), true);
  assert.equal(f.blocks.size, 0);
});

test('changing only accountGame.worldId rejects the previous response and undo', () => {
  const f = fixture({ online: true });

  f.mpClient.accountGame.worldId = 'world-a';
  f.enableAi();
  completeStoneBuild(f);

  const previousBlocks = new Map(f.blocks);
  const owner = f.feiyu.ownerKey;
  const room = f.mpClient.roomId;

  assert.equal(f.controller.submit('给我设计一个漂亮的建筑'), true);

  const command = f.sent.at(-1);

  assert.equal(command.action, 'command');
  assert.equal(f.controller.pending.requestId, command.requestId);

  f.mpClient.accountGame.worldId = 'world-b';

  assert.equal(f.feiyu.ownerKey, owner);
  assert.equal(f.mpClient.roomId, room);

  // Deliver the previous world's reply before another update frame.
  assert.equal(f.controller.receive({
    type: 'feiyu_ai',
    action: 'command',
    requestId: command.requestId,
    enabled: true,
    remaining: 6,
    reply: '旧世界的指令',
    plan: [{ action: 'stay' }]
  }), false);

  assert.equal(f.controller.pending, null);
  assert.equal(f.controller.statusRequestId, null);
  assert.equal(f.controller.aiEnabled, false);
  assert.equal(f.controller.aiRemaining, null);
  assert.equal(f.controller.aiProvider, '');
  assert.equal(f.controller.executor.getStatus().state, 'idle');
  assert.equal(f.controller.executor.getStatus().canUndo, false);
  assert.equal(f.messages.length, 0);

  assert.equal(f.controller.undo(), false);
  assert.deepEqual(f.blocks, previousBlocks);
  assert.equal(
    f.messages.some(message => message.text.includes('旧世界的指令')),
    false
  );

  if (f.messages.length > 0) {
    assert.equal(f.messages.length, 1);
    assert.equal(f.messages[0].meta.source, 'local');
    assert.match(f.messages[0].text, /还没有可以撤回的建筑/);
  }

  assert.equal(f.panel.isOpen(), false);
  assert.equal(f.player.interactionModalOpen, false);
});

test('an older status response cannot restore quota spent by a command', () => {
  const f = fixture({ online: true });

  f.enableAi(1);
  assert.equal(f.controller.aiRemaining, 1);

  assert.equal(f.controller.close(), true);
  assert.equal(f.controller.open(), true);

  const status = f.sent.at(-1);

  assert.equal(status.action, 'status');
  assert.equal(f.controller.statusRequestId, status.requestId);

  completeStoneBuild(f, 0);

  assert.equal(f.controller.aiRemaining, 0);
  assert.equal(f.controller.statusRequestId, null);

  assert.equal(f.controller.receive({
    type: 'feiyu_ai',
    action: 'status',
    requestId: status.requestId,
    enabled: true,
    remaining: 1
  }), false);

  assert.equal(f.controller.aiRemaining, 0);
  assert.equal(f.renders.at(-1).aiRemaining, 0);

  assert.equal(f.controller.submit('盖个小屋'), true);
  assert.deepEqual(
    f.sent.map(item => item.action),
    ['status', 'status', 'command']
  );
  assert.equal(f.controller.pending, null);
  assert.equal(f.controller.executor.getStatus().state, 'building');
  assert.equal(f.messages.at(-1).meta.source, 'local');

  f.controller.stop();
});

test('the final quota command executes once and the next command stays local', () => {
  const f = fixture({ online: true });

  f.enableAi(1);

  const response = completeStoneBuild(f, 0);

  assert.equal(f.controller.aiRemaining, 0);
  assert.equal(f.controller.pending, null);
  assert.equal(f.renders.at(-1).aiRemaining, 0);

  const messageCount = f.messages.length;

  assert.equal(f.controller.receive(response), false);
  f.controller.update(0.15);

  assert.equal(f.messages.length, messageCount);
  assert.equal(f.blocks.size, 1);
  assert.equal(f.player.inventory.stone, 99);

  assert.equal(f.controller.submit('盖个小屋'), true);
  assert.equal(f.sent.filter(item => item.action === 'command').length, 1);
  assert.equal(f.controller.pending, null);
  assert.equal(f.controller.executor.getStatus().state, 'building');
  assert.equal(f.messages.at(-1).meta.source, 'local');

  f.controller.stop();
});

test('survival construction consumes exactly once and undo does not refund', () => {
  const f = fixture({ online: true });
  f.enableAi();

  completeStoneBuild(f);

  assert.equal(f.controller.undo(), true);

  assert.equal(f.blocks.size, 0);
  assert.equal(f.player.inventory.stone, 99);
  assert.equal(f.controller.executor.getStatus().canUndo, false);
});

test('failed block placement rolls back the reserved inventory debit', () => {
  const f = fixture({ online: true });
  f.enableAi();

  f.world.addBlock = () => false;

  f.controller.submit('放一个石头方块');

  f.controller.receive({
    type: 'feiyu_ai',
    action: 'command',
    requestId: f.sent.at(-1).requestId,
    remaining: 7,
    reply: '试着放一块石头。',
    plan: [{
      action: 'build',
      material: 'stone',
      ops: [{ op: 'voxel', at: [0, 0, 0] }]
    }]
  });

  f.controller.update(0.15);

  assert.equal(f.blocks.size, 0);
  assert.equal(f.player.inventory.stone, 100);
  assert.equal(f.controller.executor.getStatus().canUndo, false);
});

test('unchanged frames do not rerender the panel or repeat a directive', () => {
  const f = fixture();

  f.controller.submit('跟我走');
  f.controller.update(0.016);

  const renderCount = f.renders.length;
  const directiveCount = f.directives.length;

  for (let i = 0; i < 60; i++) {
    f.controller.update(0.016);
  }

  assert.equal(f.renders.length, renderCount);
  assert.equal(f.directives.length, directiveCount);
});

test('attackWithCompanion accepts registered animals and rejects unknown/non-host targets', () => {
  const code = source('scripts/mobs/mobManager.js');

  const match = code.match(
    /^  attackWithCompanion\([\s\S]*?^  \}/m
  );

  assert.ok(match, 'Expected the production companion attack method');

  // Exercise the exact production method with only its unrelated
  // private combat providers stubbed. This avoids constructing a
  // complete WebGL mob manager in the Node test process.
  const CombatFixture = runInNewContext(
    `(class CombatFixture {
      isHost = true;
      mobs = [];
      animals = new Map();
      particles = 0;
      kills = 0;

      #canHitMob(mob) {
        return Boolean(mob && mob.hp > 0);
      }

      #handleMobKilled() {
        this.kills++;
      }

      spawnParticles() {
        this.particles++;
      }

      ${match[0]}
    })`,
    { THREE }
  );

  const manager = new CombatFixture();

  function entity(id) {
    return {
      mobId: id,
      hp: 30,
      position: new THREE.Vector3(1, 0, 0),
      takeDamage(damage) {
        this.hp -= damage;
        return this.hp <= 0;
      }
    };
  }

  const owner = {
    id: 'owner',
    position: new THREE.Vector3()
  };

  const animal = entity('animal-a');
  const mob = entity('mob-a');

  manager.animals.set(animal.mobId, animal);
  manager.mobs.push(mob);

  assert.equal(manager.attackWithCompanion(animal, owner, {}, 15), true);
  assert.equal(animal.hp, 15);

  assert.equal(manager.attackWithCompanion(mob, owner, {}, 15), true);
  assert.equal(mob.hp, 15);

  assert.equal(
    manager.attackWithCompanion(entity('animal-a'), owner, {}, 15),
    false
  );

  assert.equal(
    manager.attackWithCompanion(entity('unknown'), owner, {}, 15),
    false
  );

  manager.isHost = false;

  assert.equal(manager.attackWithCompanion(animal, owner, {}, 15), false);
  assert.equal(animal.hp, 15);

  manager.isHost = true;

  assert.equal(manager.attackWithCompanion(animal, owner, {}, 15), true);
  assert.equal(manager.kills, 1);
  assert.equal(manager.particles, 3);
});

/**
 * Load the actual NPC simulation code but replace asset loading and
 * terrain dependencies with a deterministic, infinitely flat floor.
 * No GLTF loader, textures, renderer or browser globals are needed.
 */
function companionClass() {
  const code = source('scripts/feiyuNpc.js');

  const constants = code.indexOf('const HEIGHT =');
  const loader = code.indexOf('function loadFeiyuModel()');
  const movement = code.indexOf('function moveOnGround(');

  assert.ok(constants >= 0 && loader > constants && movement > loader);

  const simulation = (
    code.slice(constants, loader) +
    code.slice(movement)
  )
    .replaceAll('export function ', 'function ')
    .replace('export class FeiyuCompanions', 'class FeiyuCompanions');

  return runInNewContext(
    `${simulation}\nFeiyuCompanions;`,
    {
      THREE,
      console,
      Date,
      loadFeiyuModel: () => new Promise(() => {}),
      getSpawnFloorY: () => 0,
      canSpawnOnFloor: (world, x, y) => y === 0,
      isSpawnSpaceClear: () => true,
      isSolidBlockId: id => id === 1,
      cloneModel: model => model
    }
  );
}

test('directives drive stay, move, follow, guard and attack without legacy interference', () => {
  const Companions = companionClass();

  const world = {
    chunkSize: { height: 128 },
    getTerrainBlockId: () => 0
  };

  const npc = new Companions(new THREE.Scene(), world);
  const owners = new Map([[
    'owner',
    {
      id: 'owner',
      height: 1.8,
      position: { x: 8, y: 1.8, z: 0 }
    }
  ]]);

  const attacks = [];

  const manager = {
    mobs: [{
      mobId: 'hostile',
      position: { x: 1, y: 0, z: 0 }
    }],
    attackWithCompanion(...args) {
      attacks.push(args);
    }
  };

  function reset(mode = 'battle') {
    npc.applySnapshot({
      ownerKey: 'owner',
      personalScore: 0,
      companions: [{
        ownerKey: 'owner',
        hp: 100,
        mode,
        battleEndsAt: Date.now() + 60000,
        position: { x: 0, y: 0, z: 0 },
        yaw: 0
      }]
    });
  }

  reset();

  npc.setTaskDirective('owner', { type: 'stay' });
  npc.simulate(0.5, owners, manager, {});

  assert.equal(npc.own.position.x, 0);
  assert.equal(npc.own.position.z, 0);
  assert.equal(attacks.length, 0);

  npc.setTaskDirective('owner', {
    type: 'move',
    position: { x: 0, y: 0, z: 4 }
  });

  npc.simulate(0.25, owners, manager, {});

  assert.ok(npc.own.position.z > 0);
  assert.equal(attacks.length, 0);

  reset();

  npc.setTaskDirective('owner', { type: 'follow' });
  npc.simulate(3, owners, manager, {});

  assert.ok(Math.abs(npc.own.position.x - 5.5) < 0.001);
  assert.equal(attacks.length, 0);

  reset();

  npc.setTaskDirective('owner', { type: 'guard' });
  npc.simulate(3, owners, manager, {});

  assert.ok(Math.abs(npc.own.position.x - 6.25) < 0.001);

  reset();

  npc.setTaskDirective('owner', {
    type: 'attack',
    position: { x: 4, y: 0, z: 0 }
  });

  npc.simulate(0.25, owners, manager, {});

  assert.ok(npc.own.position.x > 0);
  assert.equal(attacks.length, 0, 'executor owns task attack damage');

  assert.equal(
    npc.setTaskPosition('owner', { x: 2, y: 0, z: 2 }),
    true
  );

  assert.equal(npc.own.position.x, 2);

  assert.equal(
    npc.setTaskPosition('owner', { x: NaN, y: 0, z: 0 }),
    false
  );

  reset();
  npc.setTaskDirective('owner', { type: 'none' });

  npc.simulate(0.1, owners, manager, {});

  assert.equal(attacks.length, 1, 'legacy battle behavior restored');

  reset('defense');

  npc.simulate(3, owners, manager, {});

  assert.ok(Math.abs(npc.own.position.x - 6.25) < 0.001);
  assert.equal(attacks.length, 1, 'legacy defense remains non-attacking');
});

test('arena and player shortcut registration includes F6 and all AI controls', () => {
  const arena = source('scripts/arenaControls.js');
  const player = source('scripts/player.js');

  for (const token of [
    "'F6'",
    "'btn-feiyu-ai'",
    "'btn-touch-feiyu-ai'",
    "'btn-feiyu-chat'"
  ]) {
    assert.ok(arena.includes(token), `Missing arena registration ${token}`);
  }

  assert.match(arena, /feiyuAi\?\.close\?\.\(\)/);

  const nonLockKeys = player.match(
    /const nonLockKeys\s*=\s*\[[^\]]*\]/
  );

  assert.ok(nonLockKeys);
  assert.ok(nonLockKeys[0].includes("'F6'"));
});

test('panel stylesheet suppresses the bubble behind other modal UI', () => {
  const css = source('scripts/feiyuAi/panel.css');

  assert.ok(css.includes(':has(#feiyu-ai-panel[open])'));
  assert.ok(css.includes(':has(#world-workshop[open])'));
  assert.ok(css.includes(':has(#touch-more-drawer:not([hidden]))'));
  assert.ok(css.includes('max-width: 600px'));
  assert.ok(css.includes('max-width: 365px'));
  assert.ok(css.includes('min-height: 44px'));
});

test('existing Feiyu entry points and workshop transport remain registered', () => {
  const main = source('scripts/main.js');
  const mp = source('scripts/multiplayer/mpClient.js');
  const html = source('index.html');

  assert.ok(main.includes("case 'KeyH':"));
  assert.ok(main.includes('touchControls.onSummonFeiyu = summonFeiyu;'));
  assert.ok(main.includes('touchControls.onOpenFeiyuShop'));
  assert.ok(main.includes('feiyuAi.update(dt)'));

  assert.ok(mp.includes("case 'world_workshop':"));
  assert.ok(mp.includes("case 'feiyu_ai':"));
  assert.ok(mp.includes('sendFeiyuAi('));

  for (const id of [
    'btn-feiyu-greet',
    'btn-feiyu-shop',
    'btn-feiyu-summon',
    'btn-touch-feiyu',
    'btn-feiyu-ai',
    'btn-touch-feiyu-ai',
    'btn-feiyu-chat'
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing ${id}`);
  }
});
