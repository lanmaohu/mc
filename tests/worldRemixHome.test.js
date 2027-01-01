import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRemixHome } from '../scripts/worldWorkshop/remixHome.js';
import * as catalog from '../scripts/worldWorkshop/playOptions.js';

// Exercise the real catalog once integrated. This view can also be tested in isolation.
const items = catalog.featured ?? [
  ['jump', '超级跑酷', '我想跨过峡谷', '放原木跑更快，放石头跳更高',
    '每放 1 块原木，加速 40% 持续 6 秒。每放 1 块石头，跳高 50% 持续 6 秒。'],
  ['curse', '被诅咒的矿洞', '我想挖矿时来点刺激', '挖铁多掉矿，也会引来弓手',
    '每挖 3 块天然铁矿，有 100% 概率额外掉落 1 个铁矿。每挖 3 块天然铁矿，在我附近生成 1 只暗影骨弓手。每击杀 1 只怪，回复 10 点生命。'],
  ['storm', '雷暴生存挑战', '我想挑战最危险的夜晚', '天一黑，冒着雷暴打巡逻兵',
    '入夜时夜视 20 秒。入夜时雷暴 20 秒。入夜时在我附近生成 3 只亡灵巡逻兵。'],
  ['heal', '残血战神', '我想在危急时刻反击', '血量低时跑更快，打败怪物回血',
    '受伤时生命不高于一半，加速 50% 持续 5 秒。每击杀 1 只怪，回复 10 点生命。'],
  ['mine', '矿工的超能力', '我想在地下看清路', '挖一块煤矿，夜视 20 秒', '每挖 1 块天然煤矿，夜视 20 秒。'],
].map(([id, name, wish, summary, text]) => ({ id, name, wish, summary, text }));

class Element extends EventTarget {
  children = [];
  dataset = {};
  attributes = {};
  classList = { add: name => { this.className = name; } };
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  focus() { this.ownerDocument.activeElement = this; }
  click() { this.dispatchEvent(new Event('click')); }
  key(key, isComposing = false) {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key, isComposing });
    this.dispatchEvent(event);
    return event.defaultPrevented;
  }
}

function setup(entries = items) {
  const doc = { createElement: tag => Object.assign(new Element(), { tag, ownerDocument: doc }) };
  const root = doc.createElement('div');
  const calls = [];
  const record = action => (...args) => calls.push([action, ...args]);
  const home = createRemixHome(root, {
    items: entries, onTry: record('try'), onRemix: record('remix'), onCreate: record('create'),
    onMore: record('more'), onClose: record('close'),
  });
  const walk = el => [el, ...el.children.flatMap(walk)];
  const byClass = name => walk(root).find(el => el.className.split(' ').includes('wwh-' + name));
  const buttons = walk(root).filter(el => el.tag === 'button');
  const cards = buttons.filter(el => el.dataset.play);
  return { home, calls, doc, cards, buttons, byClass, play: byClass('play'), remix: byClass('remix') };
}

test('five covers match the design, including the two standalone SVGs', () => {
  const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const design = read('docs/world-workshop-remix/VISUAL-DESIGN.html');
  const css = read('scripts/worldWorkshop/remixHome.css');
  for (const { id } of items) {
    const art = design.split('data-art="' + id + '">')[1].split('</svg>')[0] + '</svg>';
    const expected = ['curse', 'mine'].includes(id)
      ? art.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')
      : art.replace('aria-hidden="true" preserveAspectRatio="xMidYMid slice" ', '').replaceAll(id + '-', '');
    assert.equal(read('scripts/worldWorkshop/' + id + '.svg').trimEnd(), expected);
    assert.match(css, new RegExp(`\\[data-play=${id}\\][^{]*\\{[^}]*\\./${id}\\.svg`));
  }
});

test('default is jump, and clicking a cover changes only its selection and preview', () => {
  const { home, calls, cards, byClass, buttons, play, remix } = setup();
  assert.deepEqual(cards.map(el => el.dataset.play), ['jump', 'curse', 'storm', 'heal', 'mine']);
  const names = cards.map(card => card.children[1].children[0].textContent);
  assert.deepEqual(names, ['超级跑酷', '被诅咒的矿洞', '雷暴生存挑战', '残血战神', '矿工的超能力']);
  const effects = [
    /6 秒内跑快 40%.*6 秒内跳高 50%/, /多掉 1 个铁矿.*1 只暗影骨弓手.*回 10 点血/,
    /下次天黑时.*雷暴.*20 秒.*最多出现 3 只亡灵巡逻兵/, /血量不超过一半.*5 秒内跑快 50%.*回 10 点血/,
    /每挖 1 块天然煤矿.*20 秒夜视/,
  ];
  assert.equal(byClass('selected').textContent, '超级跑酷');
  play.click();
  for (const [index, card] of cards.entries()) {
    card.click();
    assert.deepEqual(cards.filter(el => el.attributes['aria-pressed'] === 'true'), [card]);
    assert.deepEqual(cards.filter(el => el.tabIndex === 0), [card]);
    assert.equal(byClass('selected').textContent, items[index].name);
    assert.equal(byClass('wish').textContent, items[index].wish);
    assert.equal(card.children[1].children[1].textContent, items[index].summary);
    const rows = byClass('rules').children.flatMap(row => row.children.map(el => el.textContent));
    assert.match(rows.join(''), effects[index]);
  }
  assert.deepEqual(calls, [['try', 'jump']]);
  home.select('unknown');
  remix.click();
  play.click();
  for (const label of ['创造我自己的玩法', '更多', '×']) buttons.find(el => el.textContent === label).click();
  assert.deepEqual(calls.slice(1), [['remix', 'mine'], ['try', 'mine'], ['create'], ['more'], ['close']]);
});

test('arrow keys wrap focus in display order, ignore composition and never start a game', () => {
  const { home, calls, cards, doc } = setup([...items].reverse());
  home.focus();
  assert.equal(doc.activeElement, cards[4]);
  for (const [key, index] of [['ArrowRight', 0], ['ArrowDown', 1], ['ArrowUp', 0], ['ArrowLeft', 4]]) {
    assert.equal(doc.activeElement.key(key), true);
    assert.equal(doc.activeElement, cards[index]);
    assert.equal(doc.activeElement.attributes['aria-pressed'], 'true');
  }
  assert.equal(doc.activeElement.key('ArrowUp', true), false);
  assert.equal(doc.activeElement.key('Tab'), false);
  assert.equal(doc.activeElement, cards[4]);
  assert.deepEqual(calls, []);
});

test('survival explains both restrictions and allows remix, while solo and freeplay allow all five', () => {
  const { home, calls, play, remix, byClass } = setup();
  for (const mode of ['solo', 'survival', 'freeplay']) {
    home.update({ mode });
    for (const { id } of items) {
      home.select(id);
      const blocked = mode === 'survival' && ['curse', 'storm'].includes(id);
      assert.equal(play.disabled, blocked);
      if (blocked) assert.match(byClass('hint').textContent, id === 'curse'
        ? /生存房.*掉落.*怪物.*保留打怪回血/ : /生存房.*天气.*怪物.*保留夜视/);
      play.click();
      remix.click();
      const expected = blocked ? [['remix', id]] : [['try', id], ['remix', id]];
      assert.deepEqual(calls.splice(0), expected);
    }
  }
});

test('a room update can block a focused start without losing the selection or trapping focus', () => {
  const { home, doc, play, remix, byClass } = setup();
  home.select('storm');
  play.focus();
  home.update({ mode: 'freeplay', room: { proposal: { own: false } } });
  assert.equal(play.disabled, true);
  assert.equal(doc.activeElement, remix);
  assert.match(byClass('hint').textContent, /投票/);
  assert.equal(byClass('selected').textContent, '雷暴生存挑战');
  home.select('heal');
  assert.equal(play.disabled, false);
  home.update({ mode: 'freeplay', room: { shared: { own: true } } });
  assert.equal(play.disabled, true);
  home.update({ mode: 'freeplay', running: true });
  assert.equal(play.disabled, false);
  assert.match(byClass('hint').textContent, /确认.*替换/);
});
