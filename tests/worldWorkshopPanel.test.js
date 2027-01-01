import test from 'node:test';
import assert from 'node:assert/strict';
import { examples, openLibrary, workName, WorldDraft } from '../scripts/worldWorkshop/draft.js';
import { Suggestions } from '../scripts/worldWorkshop/suggestions.js';
import { parseLocal } from '../scripts/worldWorkshop/rules.js';

const [travel, escape, dawn] = examples.map(example => parseLocal(example.text).cards);
const [speed, vision] = travel;
const work = { name: '轻身赶路', cards: travel, selected: [true, false] };

function setup(online = true) {
  const requests = [];
  const context = { connected: online, owner: 'A', canSend: true };
  const ui = new Suggestions({
    online: () => context.connected,
    scope: () => context.owner,
    send: request => { requests.push(request); return context.canSend; },
  }, () => {});
  function reply(extra = {}, request = requests.at(-1)) {
    ui.receive({ type: 'world_workshop', action: request.action, requestId: request.requestId,
      enabled: true, remaining: 8, ...extra });
  }
  ui.open();
  return { ui, context, requests, reply };
}

test('all examples parse offline and only selected cards enter the draft', () => {
  const { ui, requests } = setup(false);
  const draft = new WorldDraft();
  assert.deepEqual(examples.map(({text}) => {
    ui.local(text);
    assert.equal(ui.preview.source, '本地解析');
    return ui.preview.cards.length;
  }), [2, 1, 1]);
  assert.equal(requests.length, 0);
  assert.equal(draft.current.cards.length, 0);
  ui.local(examples[0].text);
  ui.preview.selected[1] = false;
  const chosen = ui.preview.cards.filter((_,i) => ui.preview.selected[i]);
  assert.ok(draft.append(chosen, examples[0].name));
  ui.preview.cards[0].duration = 1;
  assert.deepEqual(draft.playable(), [speed]);
  ui.local('给我 100 个钻石');
  assert.equal(ui.preview, null);
  assert.deepEqual(draft.playable(), [speed]);
});

test('selection, batch append, manual change, removal and load are undoable without mutating live rules', () => {
  const draft = new WorldDraft();
  assert.ok(draft.append(travel));
  const started = draft.playable();
  assert.ok(draft.toggle(1));
  assert.deepEqual(draft.playable(), [speed]);
  assert.ok(draft.edit(0, escape[0]));
  assert.deepEqual(draft.playable(), escape);
  assert.ok(draft.edit(0, null));
  assert.deepEqual(draft.playable(), []);
  assert.ok(draft.replace(work));
  assert.deepEqual(draft.playable(), [speed]);
  draft.undo();
  assert.deepEqual(draft.current, { name:'', cards:[vision], selected:[false] });
  draft.undo();
  assert.deepEqual(draft.playable(), escape);
  draft.undo();
  assert.deepEqual(draft.playable(), [speed]);
  draft.undo();
  assert.deepEqual(draft.playable(), travel);
  draft.undo();
  assert.deepEqual(draft.playable(), []);
  assert.deepEqual(started, travel);
});

test('reject duplicates, overlong batches and invalid hand edits atomically', () => {
  const draft = new WorldDraft();
  draft.append(travel);
  assert.equal(draft.edit(1, { ...speed, duration: speed.interval }), false);
  assert.equal(draft.edit(1, speed), false);
  assert.equal(draft.append([...escape, ...travel]), false);
  assert.equal(draft.history.length, 1);
  assert.equal(draft.append([...escape, ...dawn, { ...speed, percent: 30 }]), true);
  assert.equal(draft.append([{ ...speed, percent: 25 }]), false);
  assert.equal(draft.playable().length, 5);
  draft.undo();
  assert.deepEqual(draft.playable(), travel);
});

test('local errors and previews remain independent from delayed AI status, including quota exhaustion', () => {
  const { ui, reply } = setup();
  ui.local('给我一块钻石。');
  assert.match(ui.message, /不支持/);
  assert.equal(ui.pending.action, 'status');
  reply();
  assert.match(ui.message, /不支持/);
  assert.ok(ui.available);
  ui.open();
  ui.local(examples[0].text);
  reply({ enabled: false, remaining: 0, error: '未配置模型' });
  assert.deepEqual(ui.preview.cards, travel);
  assert.equal(ui.message, '');
  assert.ok(!ui.available);
  ui.open();
  reply({ enabled: false, remaining: 0, error: '未配置模型' });
  assert.equal(ui.message, '未配置模型');
  ui.open();
  reply({ remaining: 0, error: '今日额度已用完' });
  assert.match(ui.status, /剩余 0 次/);
  assert.ok(!ui.available);
  ui.local(examples[1].text);
  assert.deepEqual(ui.preview.cards, escape);
});

test('send only prompt and anonymous validated draft, never save or start automatically', () => {
  const { ui, requests, reply } = setup();
  const draft = new WorldDraft();
  draft.replace({ ...work, name: '秘密名称' });
  reply();
  for (const invalid of ['', '   ', '哈'.repeat(201)]) ui.generate(invalid, []);
  assert.equal(requests.length, 1);
  ui.generate('受伤脱身', draft.current.cards);
  const sent = requests.at(-1);
  assert.deepEqual(Object.keys(sent).sort(), ['action','cards','requestId','text']);
  assert.deepEqual(sent.cards, travel);
  sent.cards[0].duration = 2;
  reply({ cards: escape, issues: [], remaining: 0 });
  assert.deepEqual(ui.preview.cards, escape);
  assert.equal(ui.available, false);
  assert.deepEqual(draft.current.cards, travel);
  assert.deepEqual(draft.current.selected, [true, false]);
});

test('late suggestions cannot replace local parsing or later requests after edits, scope changes and close', () => {
  const { ui, context, requests, reply } = setup();
  const response = { cards: travel, issues: [] };
  reply();
  ui.generate('test', []);
  const first = requests.at(-1);
  ui.clear();
  ui.generate('next', []);
  reply(response, first);
  assert.equal(ui.preview, null);
  ui.local(examples[2].text);
  reply(response);
  assert.deepEqual(ui.preview.cards, dawn);
  ui.generate('new', []);
  context.owner = 'B';
  reply(response);
  assert.equal(ui.preview, null);
  context.owner = 'A';
  context.connected = false;
  reply(response);
  assert.equal(ui.preview, null);
  ui.close();
  context.connected = true;
  reply(response);
  assert.equal(ui.preview, null);
});

test('timeout discards late results, then local parsing still works', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { ui, reply } = setup();
  reply();
  ui.generate('test', []);
  t.mock.timers.tick(12001);
  assert.match(ui.message, /超时/);
  reply({ cards: travel, issues: [] });
  assert.equal(ui.preview, null);
  ui.local(examples[0].text);
  assert.deepEqual(ui.preview.cards, travel);
});

test('reject malformed AI output and transport failures', () => {
  const { ui, context, reply } = setup();
  reply();
  for (const bad of [
    { cards:[speed, { ...vision, script:'x' }], issues:[] },
    { cards:travel, issues:null }, { cards:travel, issues:[{}] },
    { remaining:'10', cards:travel, issues:[] }, { cards:travel, issues:[], error:'坏响应' },
    { cards:[], issues:['不支持'] },
  ]) {
    ui.generate('test', []);
    reply(bad);
    assert.equal(ui.preview, null);
    assert.ok(ui.message);
  }
  context.canSend = false;
  ui.generate('test', []);
  assert.equal(ui.pending, null);
  assert.equal(ui.preview, null);
  assert.match(ui.message, /连接/);
});

function memory() {
  const data = new Map();
  return { data, getItem: key => data.get(key) ?? null, setItem: (key,value) => data.set(key,value) };
}

test('versioned local works store only name, validated rules and selection within a player/room', () => {
  const storage = memory();
  const library = () => openLibrary('a/room1', storage);
  library().save({ ...work, text:'private', running:true, history:[], owner:'a' });
  assert.deepEqual(JSON.parse([...storage.data.values()][0]), { version:1, works:[work] });
  assert.deepEqual(openLibrary('b/room1', storage).works, []);
  assert.deepEqual(openLibrary('a/room2', storage).works, []);
  assert.deepEqual(openLibrary('solo', storage).works, []);
  const loaded = library().works[0];
  const draft = new WorldDraft();
  draft.replace(loaded);
  draft.toggle(0);
  assert.deepEqual(library().works, [work]);
  library().save(draft.current);
  assert.deepEqual(library().works, [draft.current]);
  library().remove(work.name);
  assert.deepEqual(library().works, []);
  assert.deepEqual(draft.current.cards, travel);
});

test('invalid names, unknown versions, corrupted works and concurrent changes cannot overwrite local data', () => {
  const storage = memory();
  const library = () => openLibrary('a', storage);
  for (const name of ['', ' ', '\u200b', '长'.repeat(21), 'a\nb']) assert.equal(workName(name), null);
  assert.equal(workName('  夜间出游  '), '夜间出游');
  assert.throws(() => library().save({ ...work, selected:[true] }));
  const stale = library();
  library().save(work);
  assert.throws(() => stale.remove(work.name));
  assert.deepEqual(library().works, [work]);
  const key = [...storage.data.keys()][0];
  for (const bad of ['{', '{"version":2,"works":[]}', JSON.stringify({
    version:1, works:[{ ...work, cards:[speed,speed] }]
  })]) {
    storage.setItem(key, bad);
    assert.throws(library);
    assert.equal(storage.getItem(key), bad);
  }
});
