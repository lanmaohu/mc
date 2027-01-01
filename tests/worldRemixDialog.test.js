import test from 'node:test';
import assert from 'node:assert/strict';
import { createRemixDialog } from '../scripts/worldWorkshop/remixDialog.js';
import { parseLocal } from '../scripts/worldWorkshop/rules.js';

// Small DOM double for node --test. No browser, storage, model or game client.
class Element {
  children = [];
  className = '';
  value = '';
  text = '';
  attrs = {};
  listeners = {};
  classList = {
    add: key => { this.className += ' ' + key; },
    toggle: (key, on) => {
      this.className = this.className.split(' ').filter(c => c !== key).join(' ');
      if (on) this.classList.add(key);
    },
  };
  constructor(ownerDocument, tag) { Object.assign(this, { ownerDocument, tag }); }
  get firstElementChild() { return this.children[0]; }
  get textContent() { return this.text + this.children.map(c => c.textContent).join(''); }
  set textContent(value) { this.replaceChildren(); this.text = value; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.text = ''; this.children = nodes; }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  addEventListener(type, listener) { this.listeners[type] = listener; }
  emit(type, fields) {
    const e = { target: this, preventDefault() { this.prevented = true; }, ...fields };
    this.listeners[type]?.(e);
    return e;
  }
  click() { if (!this.disabled) this.emit('click'); }
  focus() { this.ownerDocument.activeElement = this; this.emit('focus'); }
  scrollIntoView() { this.revealed = true; }
  all() { return [this, ...this.children.flatMap(n => n.all())]; }
}

const [drop, archer, heal] = parseLocal('每挖 3 块天然铁矿，有 100% 概率额外掉落 1 个铁矿。' +
  '每挖 3 块天然铁矿，附近生成 1 只暗影骨弓手。每击败 1 只怪，回复 10 点生命。').cards;
const three = { ...archer, effect:{ ...archer.effect, amount:3 } };
const patrol = { ...three, effect:{ ...three.effect, mob:'patrolZombie' } };
const coal = { ...drop.trigger, target:'coalOre' };
const reward = { ...drop, trigger:coal, effect:{ ...drop.effect, item:'coal' } };
const guards = { ...patrol, trigger:coal };
const vision = { ...drop, trigger:coal, effect:{ kind:'vision', duration:20 } };
const row = (n, card) => ({ id:'r' + n, card });
const change = (n, before, after) => ({ id:'r' + n, before, after });
const choices = (...labels) => labels.map(label => ({ label, ops:[] }));
const cave = [row(1, drop), row(2, archer), row(3, heal)];

function setup(overrides = {}, mode = 'freeplay') {
  const doc = { createElement(tag) { return new Element(doc, tag); } };
  const root = doc.createElement('div');
  const calls = [];
  const state = {
    active:true, name:'被诅咒的矿洞', rows:cave, selected:[true,true,true], changes:[], history:[],
    choices:choices('怪物增加到 3 只', '换成亡灵巡逻兵'), input:'', available:true, remaining:8,
    dirty:false, busy:false, canRetry:false, canUndo:false, message:'', question:'', ...overrides,
  };
  const record = action => (...args) => calls.push([action, ...args]);
  const session = {
    view:() => state, setInput(value) { state.input = value; },
    submit() { calls.push(['submit', state.input]); update({ busy:true }); },
    toggle:record('toggle'), retry:record('retry'), cancel:record('cancel'), choose:record('choose'),
    undo:record('undo'), restore:record('restore'),
    saveAs(value) {
      calls.push(['save', value]);
      if (value === '同名') { update({ message:'名字已用过，请换一个。' }); return false; }
      update({ name:value, dirty:false, message:'已另存。' });
      return true;
    },
  };
  const ui = createRemixDialog(root, { session, mode:() => mode, onTry:record('try'),
    onBack:record('back'), onSaved:record('saved') });
  function update(patch) { Object.assign(state, patch); ui.render(); }
  ui.render();
  const find = name => root.all().find(n => n.className.split(' ').includes('rm-' + name));
  const button = label => root.all().find(n => n.tag === 'button' && n.textContent.startsWith(label));
  return { ui, root, find, button, calls, update, state, session, doc };
}

test('矿洞六轮按稳定 ID 标出改前、改后、联动、保留和删除，追问不改预览', () => {
  const { find, button, update, calls, state } = setup();
  const effects = () => find('cards').textContent;
  assert.match(effects(), /1 只暗影骨弓手/);
  assert.ok(button('只看变化').disabled);
  update({ rows:[row(1,drop),row(2,three),row(3,heal)], changes:[change(2,archer,three)],
    history:[{ text:'每次来 3 只', reply:'现在来 3 只暗影骨弓手。' }], canUndo:true, dirty:true });
  assert.match(effects(), /3 只暗影骨弓手.*原来是.*1 只暗影骨弓手/);
  assert.match(find('kept').textContent, /额外掉落、回血没变/);
  update({ rows:[row(1,drop),row(2,patrol),row(3,heal)], changes:[change(2,three,patrol)],
    history:[...state.history, { text:'换成亡灵巡逻兵', reply:'还是来 3 只。' }] });
  assert.match(find('log').textContent, /每次来 3 只.*换成亡灵巡逻兵.*还是来 3 只/);
  assert.deepEqual(find('samples').children.map(n => n.textContent), ['把铁矿换成煤矿','再加夜视','去掉回血']);
  button('只看变化').click();
  assert.equal(find('cards').children.length, 1);
  assert.match(effects(), /3 只亡灵巡逻兵.*原来是.*3 只暗影骨弓手/);
  find('cards').firstElementChild.firstElementChild.emit('change');
  assert.deepEqual(calls.pop(), ['toggle',1]);
  const coalRows = [row(1,reward),row(2,guards),row(3,heal)];
  update({ rows:coalRows, changes:[change(1,drop,reward),change(2,patrol,guards)] });
  assert.match(effects(), /天然煤矿.*100%.*1 个煤炭.*原来是.*天然铁矿.*1 个铁矿/);
  assert.match(effects(), /天然煤矿.*3 只亡灵巡逻兵/);
  assert.equal(find('cards').all().filter(n => n.tag === 'strong').length, 3);
  const unchanged = effects();
  update({ question:'什么时候能看清？想持续几秒？', choices:choices('每挖 3 块天然煤矿，夜视 20 秒','天黑时夜视 20 秒') });
  assert.equal(effects(), unchanged);
  assert.equal(find('options').hidden, false);
  assert.match(find('feedback').textContent, /什么时候能看清/);
  button('每挖 3 块天然煤矿，夜视 20 秒 · 免费').click();
  assert.deepEqual(calls.pop(), ['choose',0]);
  update({ rows:[...coalRows,row(4,vision)], selected:[true,true,true,true], question:'', changes:[change(4,null,vision)] });
  assert.match(effects(), /新增.*夜视.*20 秒/);
  update({ rows:[row(1,reward),row(2,guards),row(4,vision)], selected:[true,true,false], changes:[change(3,heal,null)] });
  assert.match(effects(), /已移除.*回 10 点血/);
  assert.equal(find('cards').all().some(n => n.type === 'checkbox'), false);
  const tabs = find('tabs');
  tabs.emit('keydown', { target:button('只看变化'), key:'ArrowRight' });
  assert.equal(button('完整效果').attrs['aria-pressed'], 'true');
  assert.match(effects(), /煤炭.*3 只亡灵巡逻兵.*夜视/);
  assert.deepEqual(find('cards').all().filter(n => n.type === 'checkbox').map(n => n.checked), [true,true,false]);
  button('撤销上一步').click();
  button('恢复原版').click();
  update({ rows:cave, changes:[], selected:[true,true,true], dirty:false });
  assert.match(effects(), /1 只暗影骨弓手/);
  assert.deepEqual(calls, [['undo'],['restore']]);
});

test('完整效果按当前顺序编号，筛选保留原序号，移除项单列且不占号', () => {
  const { find, button, update, calls } = setup({
    rows:[row(1,drop),row(2,three),row(3,heal)], changes:[change(2,archer,three)],
  });
  const cards = find('cards');
  const labels = () => cards.children.filter(n => n.tag === 'label');
  assert.match(cards.textContent, /第 1 条.*额外掉落.*第 2 条.*3 只暗影骨弓手.*第 3 条.*回 10 点血/);
  assert.deepEqual(labels().map(n => n.className.includes('rm-changed')), [false,true,false]);
  button('只看变化').click();
  assert.equal(labels().length, 1);
  assert.match(labels()[0].textContent, /^第 2 条/);
  assert.match(labels()[0].firstElementChild.attrs['aria-label'], /第 2 条/);
  update({ rows:[row(2,patrol),row(3,heal),row(4,vision)], selected:[false,true,true],
    changes:[change(4,null,vision),change(1,drop,null),change(2,three,patrol)] });
  assert.match(cards.textContent, /第 1 条.*亡灵巡逻兵.*第 3 条.*夜视.*已移除.*额外掉落/);
  assert.doesNotMatch(cards.textContent, /第 2 条/);
  labels()[1].firstElementChild.emit('change');
  assert.deepEqual(calls, [['toggle',2]]);
  button('完整效果').click();
  assert.equal(cards.children[3], find('removed'));
  assert.doesNotMatch(find('removed').textContent, /第 \d+ 条/);
  assert.equal(find('removed').all().some(n => n.tag === 'input'), false);
  assert.match(cards.textContent, /第 1 条.*亡灵巡逻兵.*第 2 条.*回 10 点血.*第 3 条.*夜视.*已移除/);
});

test('短语只填入，中文选词、长文本、重绘、等待和失败重试保留输入与焦点', () => {
  const { find, button, calls, update, doc, state } = setup();
  const input = find('input'), log = find('log');
  button('每次来 3 只').click();
  assert.equal(state.input, '每次来 3 只');
  assert.equal(doc.activeElement, input);
  assert.deepEqual(calls, []);
  log.scrollTop = 34;
  input.emit('compositionstart');
  input.value = 'mei';
  update({ remaining:7 });
  assert.equal(input.value, 'mei');
  assert.equal(find('input'), input);
  assert.equal(log.scrollTop, 34);
  input.emit('keydown', { key:'Enter' });
  input.emit('compositionend');
  input.emit('keydown', { key:'Enter', isComposing:true });
  input.emit('keydown', { key:'Enter', keyCode:229 });
  assert.ok(!input.emit('keydown', { key:'Enter', shiftKey:true }).prevented);
  input.value = '改'.repeat(201);
  input.emit('input');
  assert.equal(input.attrs['aria-invalid'], 'true');
  assert.match(find('count').textContent, /201\/200/);
  input.emit('keydown', { key:'Enter' });
  button('发送').click();
  assert.deepEqual(calls, []);
  input.value = '每次来 3 只';
  input.emit('input');
  assert.ok(input.emit('keydown', { key:'Enter' }).prevented);
  input.emit('keydown', { key:'Enter' });
  assert.ok(input.readOnly && find('send').disabled);
  button('取消等待').click();
  update({ busy:false, canRetry:true, message:'请求超时，玩法没变。' });
  assert.equal(input.value, '每次来 3 只');
  assert.match(find('feedback').textContent, /请求超时.*可能已用掉 1 次/);
  button('再试一次').click();
  assert.deepEqual(calls, [['submit','每次来 3 只'],['cancel'],['retry']]);
});

test('有 AI 可展开免费选项，10 只先问，单机、旧服务和零次数直接可选', () => {
  const { update, find, button, calls, session, doc } = setup();
  assert.ok(find('options').hidden);
  button('自己改').click();
  assert.ok(!find('options').hidden);
  button('自己改').click();
  update({ question:'每次最多 3 只，要改成 3 只吗？', choices:choices('改成 3 只') });
  assert.ok(!find('options').hidden);
  assert.match(find('cards').textContent, /1 只暗影骨弓手/);
  button('保持原样').click();
  assert.ok(find('options').hidden);
  assert.match(find('feedback').textContent, /这次保持原样/);
  assert.deepEqual(calls, []);
  button('重新选择').click();
  const choose = session.choose;
  session.choose = i => { choose(i); update({ question:'', choices:choices('换成亡灵巡逻兵') }); };
  button('改成 3 只 · 免费').focus();
  button('改成 3 只 · 免费').click();
  assert.equal(doc.activeElement, button('自己改'));
  assert.deepEqual(calls, [['choose',0]]);
  const hint = '现在可以自己改数字或换怪物。';
  for (const [mode,remaining,reason] of [['solo',null,'单机模式'],['freeplay',null,'AI 暂不可用'],['freeplay',0,'AI 剩 0 次']]) {
    const offline = setup({ available:false, remaining, message:hint }, mode);
    assert.equal(offline.find('feedback').textContent, reason + '，' + hint);
    assert.ok(offline.find('composer').hidden && !offline.find('options').hidden);
    offline.find('options').children[1].click();
    assert.deepEqual(offline.calls, [['choose',1]]);
  }
});

test('额度耗尽时保留追问、错误和免费选项，手动修改提示只出现一次', () => {
  const question = '每次最多 3 只，要改成 3 只吗？';
  const message = '名字已用过，请换一个。';
  const { find } = setup({ available:false, remaining:0, question, message, choices:choices('改成 3 只') });
  assert.equal(find('feedback').textContent, question + ' ' + message + ' AI 剩 0 次，现在可以自己改数字或换怪物。');
  assert.ok(!find('options').hidden);
  assert.match(find('options').textContent, /改成 3 只 · 免费/);
});

test('生存限制、勾选及外层回调互不代办，另存验证和同名失败不关掉命名框', () => {
  const { ui, update, button, find, calls, doc } = setup({}, 'survival');
  assert.match(find('hint').textContent, /生存房.*继续改或另存/);
  assert.ok(button('试试').disabled);
  update({ selected:[false,false,false] });
  assert.ok(button('试试').disabled);
  const check = find('cards').children[2].firstElementChild;
  check.focus();
  update({ selected:[false,false,true] });
  assert.equal(find('cards').children[2].firstElementChild, doc.activeElement);
  button('试试').click();
  button('‹ 返回').click();
  ui.openSave();
  const field = find('save-name');
  assert.equal(doc.activeElement, field);
  field.value = '名'.repeat(21);
  button('确认保存').click();
  assert.match(find('naming').textContent, /请输入 1 至 20/);
  field.value = '同名';
  field.emit('keydown', { key:'Enter', isComposing:true });
  field.emit('keydown', { key:'Enter' });
  assert.ok(!find('naming').hidden);
  assert.match(find('naming').textContent, /请换一个/);
  field.value = '  煤矿巡逻挑战  ';
  button('确认保存').click();
  assert.ok(find('naming').hidden);
  assert.deepEqual(calls, [['try'],['back'],['save','同名'],['save','煤矿巡逻挑战'],['saved']]);
});

test('满 5 条仍可编辑，旧卡的条件和时长可对照，重置后不留会话文本', () => {
  const [speed, night] = parseLocal('受伤时加速 30% 持续 5 秒。入夜时夜视 20 秒。').cards;
  const changed = { ...speed, half:true, duration:10 };
  const text = '<img src=x onerror=alert(1)>';
  const { ui, find, root, button } = setup({ name:text, input:text, history:[{text, reply:'保留原版'}],
    rows:[...cave,row(4,changed),row(5,night)], selected:[true,true,true,true,true], changes:[change(4,speed,changed)] });
  assert.match(find('cards').textContent, /生命不高于一半.*10 秒.*原来是受伤时.*5 秒/);
  assert.match(find('hint').textContent, /已满 5 条/);
  assert.ok(!find('send').disabled);
  assert.ok(find('log').textContent.includes(text));
  assert.ok(!root.all().some(n => n.tag === 'img'));
  button('另存为新玩法').click();
  find('save-name').value = text;
  ui.reset();
  assert.equal(find('save-name').value, '');
  assert.equal(find('input').value, '');
  assert.ok(!root.textContent.includes(text));
});

test('模拟窄屏、转向和软键盘缩放，保留视图选择和输入，失焦后不抢滚动', t => {
  let width = 390;
  const viewport = new EventTarget();
  const globals = {
    visualViewport:viewport, requestAnimationFrame:fn => fn(),
    matchMedia:query => ({ matches:query === '(max-width: 760px)' && width <= 760 }),
  };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
    globalThis[key] = value;
  }
  const { ui, doc, find, root, button, update } = setup({
    rows:[row(1,drop),row(2,three),row(3,heal)], changes:[change(2,archer,three)], input:'换成巡逻兵',
  });
  ui.focus();
  assert.equal(doc.activeElement, find('title'));
  assert.equal(find('cards').children.length, 1);
  assert.match(find('cards').textContent, /^第 2 条.*3 只暗影骨弓手/);
  button('完整效果').click();
  assert.equal(find('cards').children.length, 3);
  const field = find('input');
  field.focus();
  root.scrollTop = 110;
  width = 844;
  update({ remaining:7 });
  assert.equal(root.scrollTop, 110);
  viewport.dispatchEvent(new Event('resize'));
  assert.ok(find('composer').revealed);
  assert.equal(field.value, '换成巡逻兵');
  // The caret can be visible while Send is still under the keyboard.
  const dialog = {scrollTop: 0, getBoundingClientRect: () => ({top:8, bottom:432})};
  const composer = find('composer');
  composer.closest = name => name === 'dialog.short' ? dialog : null;
  composer.getBoundingClientRect = () => ({top:399 - dialog.scrollTop, bottom:516 - dialog.scrollTop});
  viewport.dispatchEvent(new Event('resize'));
  assert.equal(dialog.scrollTop, 90);
  dialog.scrollTop = 0;
  field.emit('compositionstart');
  field.emit('compositionend');
  assert.equal(dialog.scrollTop, 90);
  field.emit('blur');
  find('composer').revealed = false;
  ui.openSave();
  find('naming').revealed = false;
  viewport.dispatchEvent(new Event('resize'));
  assert.ok(find('naming').revealed && !find('composer').revealed);
  find('save-name').emit('keydown', { key:'Escape' });
  assert.ok(find('naming').hidden);
  width = 320;
  update({});
  assert.equal(find('cards').children.length, 3);
  assert.match(find('cards').textContent, /^第 1 条.*第 2 条.*3 只暗影骨弓手.*第 3 条/);
});
