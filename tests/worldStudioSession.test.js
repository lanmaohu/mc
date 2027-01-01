import assert from 'node:assert/strict';
import test from 'node:test';
import { examples } from '../scripts/worldWorkshop/draft.js';
import { powerExamples } from '../scripts/worldWorkshop/panelView.js';
import { getPlayCards } from '../scripts/worldWorkshop/playOptions.js';
import { applyEdits } from '../scripts/worldWorkshop/remixRules.js';
import { parseLocal } from '../scripts/worldWorkshop/rules.js';
import { createStudio } from '../scripts/worldWorkshop/studioSession.js';

const blank = { name: '', cards: [], selected: [] };
const cave = { name: '匿名矿洞', cards: getPlayCards('curse'), selected: [true, false, true] };
const powers = powerExamples.map(item => parseLocal(item.text).cards[0]);
const legacy = parseLocal(examples[0].text).cards;
const more = [{ op: 'update', id: 'r2', patch: { effect: { amount: 3 } } }];

function setup(t, online = false) {
  const user = { scope: 'private-room/a', paints: 0, connected: true };
  const sent = [];
  const studio = createStudio({
    scope: () => user.scope, online: () => online,
    send: request => { sent.push(request); return user.connected; },
  }, () => { user.paints++; studio.view(); });
  const { receive, view } = studio;
  t.after(studio.clear);
  assert.equal(user.paints, 0);
  assert.deepEqual(view().snapshot, blank);
  assert.equal(typeof view().revision, 'number');
  studio.open();
  assert.equal(user.paints, 1);
  assert.equal(view().busy, false);
  function reply(data, request = sent.at(-1)) {
    const { action, requestId, sessionId, baseRevision } = request;
    receive({ type: 'world_workshop', action, requestId, sessionId, baseRevision,
      enabled: true, remaining: 8, ...data });
  }
  function success(ops, request = sent.at(-1)) {
    const { rows, nextId, issue } = applyEdits(request.rows, ops, request.nextId);
    assert.equal(issue, undefined);
    return { rows, nextId, ops };
  }
  return { studio, view, user, sent, reply, success };
}

test('SM-2 local Chinese goes straight into one draft and one undo step per batch', t => {
  const { studio, view, user, sent } = setup(t);
  studio.setInput('我想要一百块钻石');
  assert.equal(user.paints, 1);
  assert.equal(studio.generate(true), false);
  assert.equal(view().input, '我想要一百块钻石');
  assert.ok(view().message);
  studio.setInput(examples[0].text);
  assert.equal(view().message, '');
  studio.generate(true);
  assert.deepEqual(view().snapshot, { name: examples[0].name, cards: legacy, selected: [true, true] });
  assert.equal(view().dirty, true);
  assert.equal(view().input, '');
  studio.toggle(1);
  const selected = view().snapshot;
  studio.setInput('受伤后时间倒流五秒');
  studio.generate(true, true);
  assert.equal(view().snapshot.cards[2].effect.effects[0].seconds, 5);
  assert.deepEqual(view().snapshot.selected, [true, false, true]);
  studio.undo();
  assert.deepEqual(view().snapshot, selected);
  studio.undo();
  studio.undo();
  assert.deepEqual(view().snapshot, blank);
  studio.setInput(powerExamples[1].text);
  studio.generate(true);
  assert.equal(view().snapshot.name, powerExamples[1].name);
  studio.edit(0, null);
  assert.deepEqual(view().snapshot, blank);
  assert.ok(view().canUndo);
  studio.undo();
  assert.deepEqual(view().snapshot.cards, [powers[1]]);
  assert.equal(sent.length, 0);
});

test('SM-2/3 validated edits, saved state, undo and restore share a monotonic draft revision', t => {
  const { studio, view } = setup(t);
  const source = structuredClone({ name: '夜游', cards: powers });
  assert.ok(studio.load(source));
  source.cards[0].effect.effects[0].distance++;
  view().snapshot.cards[1].effect.name = '修改外部副本';
  const before = view().snapshot;
  assert.deepEqual(before, { name: '夜游', cards: powers, selected: [true, true, true] });
  assert.ok(studio.edit(-1, legacy[0]));
  studio.toggle(1);
  studio.saved('新夜游');
  const saved = view().snapshot;
  assert.equal(view().dirty, false);
  assert.ok(studio.edit(1, legacy[1]));
  assert.equal(view().snapshot.selected[1], false);
  assert.equal(view().dirty, true);
  const revision = view().revision;
  studio.undo();
  assert.ok(view().revision > revision);
  assert.deepEqual(view().snapshot, saved);
  assert.equal(view().dirty, false);
  studio.restore();
  assert.deepEqual(view().snapshot, { ...before, name: saved.name });
  studio.undo();
  assert.deepEqual(view().snapshot, saved);
  assert.ok(studio.edit(-1, legacy[1]));
  const full = view();
  assert.equal(studio.edit(-1, cave.cards[0]), false);
  assert.equal(studio.edit(2, legacy[1]), false);
  assert.equal(studio.edit(3, { ...legacy[1], extra: true }), false);
  assert.equal(studio.edit(-2, null), false);
  assert.equal(studio.load({ ...before, selected: [] }), false);
  assert.deepEqual(view().snapshot, full.snapshot);
  assert.equal(view().revision, full.revision);
  studio.reset();
  assert.ok(view().revision > full.revision);
  assert.deepEqual(view().snapshot, blank);
  assert.equal(view().canUndo, false);
});

test('SM-2/4 generation, follow-up, free answers and hand edits share selection, quota and context', t => {
  const { studio, view, sent, reply, success } = setup(t, true);
  reply({ reviseV1: true });
  assert.equal(view().canGenerate, true);
  assert.equal(view().canRevise, false);
  studio.setInput('做个会刷怪的矿洞');
  studio.generate();
  assert.deepEqual(sent.at(-1).cards, []);
  assert.equal(view().busy, true);
  studio.setInput('每次来三只');
  reply({ cards: cave.cards, issues: [], remaining: 7 });
  assert.equal(view().remaining, 7);
  assert.equal(view().input, '每次来三只');
  assert.equal(view().canRevise, true);
  studio.toggle(1);
  studio.saved(cave.name);
  studio.setInput('匿名矿洞每次来三只');
  assert.ok(studio.revise());
  assert.doesNotMatch(JSON.stringify(sent.at(-1)), /匿名矿洞|private-room|selected|history/);
  reply({ ...success(more), remaining: 6 });
  assert.deepEqual(view().snapshot.selected, cave.selected);
  assert.equal(view().snapshot.cards[1].effect.amount, 3);
  assert.equal(view().history[0].text, '匿名矿洞每次来三只');
  studio.setInput('换种怪');
  studio.revise();
  assert.deepEqual(sent.at(-1).context, { targetId: 'r2' });
  reply({ clarify: { reason: 'vision', duration: 12 }, remaining: 0 });
  assert.ok(view().question && view().choices[0].label);
  assert.equal(view().canRevise, false);
  assert.equal(view().canGenerate, false);
  assert.ok(studio.choose(0));
  assert.equal(view().snapshot.cards.length, 4);
  assert.equal(view().question, '');
  assert.equal(view().remaining, 0);
  assert.equal(sent.length, 4);
  studio.restore();
  assert.deepEqual(view().snapshot.cards, cave.cards);
  assert.deepEqual(view().snapshot.selected, [true, true, true]);
  studio.load({ name: '旧作', cards: legacy });
  assert.deepEqual(view().history, []);
  assert.deepEqual(view().changes, []);
  assert.equal(view().input, '');
  assert.equal(view().canUndo, false);
});

test('SM-2/4 pause and retry the original last turn without applying stale replies or charging a new ID', t => {
  const { studio, view, sent, reply, success } = setup(t, true);
  reply({ reviseV1: true, remaining: 1 });
  studio.load(cave);
  studio.setInput('每次 3 只');
  studio.revise();
  const first = sent.at(-1);
  const result = { ...success(more), remaining: 0 };
  studio.close();
  reply(result, first);
  assert.deepEqual(view().snapshot, cave);
  studio.open();
  assert.equal(sent.at(-1).action, 'status');
  reply({ reviseV1: true, remaining: 0 });
  assert.ok(view().canRetry);
  assert.equal(view().canRevise, false);
  studio.revise();
  assert.deepEqual(sent.at(-1), first);
  reply(result);
  assert.equal(view().snapshot.cards[1].effect.amount, 3);
  assert.equal(view().canRetry, false);
  assert.equal(view().remaining, 0);
});

test('SM-2/3 late AI suggestions and old revision packets cannot cross a hand edit, work or owner', t => {
  const { studio, view, sent, reply, success, user } = setup(t, true);
  reply({ reviseV1: true });
  studio.load(cave);
  studio.setInput('我还要夜视');
  studio.generate(false, true);
  const old = sent.at(-1);
  assert.deepEqual(old.cards, cave.cards);
  assert.deepEqual(Object.keys(old).sort(), ['action', 'cards', 'requestId', 'text']);
  studio.toggle(0);
  reply({ cards: legacy, issues: [], remaining: 1 }, old);
  assert.equal(view().snapshot.cards.length, 3);
  assert.equal(view().remaining, 8);
  studio.revise();
  const request = sent.at(-1);
  const stale = success(more);
  studio.load({ name: '另一件', cards: powers });
  reply({ ...stale, remaining: 5 }, request);
  assert.deepEqual(view().snapshot.cards, powers);
  studio.setInput('我的私密输入');
  studio.generate(false, true);
  user.scope = 'private-room/b';
  assert.deepEqual(view().snapshot, blank);
  assert.equal(view().input, '');
  assert.equal(view().busy, false);
  assert.equal(view().remaining, null);
  reply({ cards: legacy, issues: [], remaining: 1 });
  studio.open();
  reply({ remaining: 2 });
  studio.load(cave);
  assert.equal(view().canGenerate, true);
  assert.equal(view().canRevise, false);
  assert.equal(view().remaining, 2);
  studio.clear();
  assert.deepEqual(view().snapshot, blank);
  assert.equal(view().remaining, null);
  assert.equal(view().dirty, false);
});

test('SM-2 local generation supersedes an outstanding suggestion and survives a late status error', t => {
  const { studio, view, sent, reply } = setup(t, true);
  studio.setInput(examples[0].text);
  studio.generate(true);
  reply({ enabled: false, remaining: 0, error: '暂未配置' });
  assert.deepEqual(view().snapshot.cards, legacy);
  assert.equal(view().message, '');
  studio.open();
  reply({ reviseV1: true });
  studio.setInput(powerExamples[0].text);
  studio.generate(false, true);
  assert.ok(view().busy);
  assert.equal(studio.generate(false, true), false);
  assert.equal(sent.length, 3);
  assert.ok(studio.generate(true, true));
  assert.equal(view().busy, false);
  reply({ cards: cave.cards, issues: [], remaining: 1 });
  assert.deepEqual(view().snapshot.cards, [...legacy, powers[0]]);
  assert.equal(view().remaining, 8);
});

test('SM-2 rejected suggestions leave both input and draft intact, including on timeout', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { studio, view, sent, reply } = setup(t, true);
  studio.load(cave);
  reply({ reviseV1: true });
  for (const text of ['  ', '哈'.repeat(201)]) {
    studio.setInput(text);
    assert.equal(studio.generate(false, true), false);
  }
  assert.equal(sent.length, 1);
  studio.setInput('帮我加一条规则');
  for (const data of [{ cards: [cave.cards[0]], issues: [] }, { cards: powers, issues: [] },
    { cards: legacy, issues: null }, { error: '网络连接中断' }]) {
    studio.generate(false, true);
    reply(data);
    assert.deepEqual(view().snapshot, cave);
    assert.equal(view().input, '帮我加一条规则');
    assert.ok(view().message);
  }
  studio.generate(false, true);
  t.mock.timers.tick(12001);
  assert.match(view().message, /超时/);
  assert.equal(view().busy, false);
  reply({ cards: legacy, issues: [] });
  assert.deepEqual(view().snapshot, cave);
  studio.setInput(examples[0].text);
  assert.equal(view().message, '');
  studio.generate(true, true);
  assert.deepEqual(view().snapshot.cards, [...cave.cards, ...legacy]);
  assert.deepEqual(view().snapshot.selected, [...cave.selected, true, true]);
});
