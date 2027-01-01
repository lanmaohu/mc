import test from 'node:test';
import assert from 'node:assert/strict';
import { examples, openLibrary, WorldDraft } from '../scripts/worldWorkshop/draft.js';
import { parseLocal } from '../scripts/worldWorkshop/rules.js';
import { applyEdits } from '../scripts/worldWorkshop/remixRules.js';
import { RemixSession } from '../scripts/worldWorkshop/remixSession.js';

const mine = { kind: 'mine', target: 'ironOre', count: 3 };
const rule = (trigger, effect) => ({ format: 2, trigger, condition: 'any', effect });
const drop = rule(mine, { kind: 'drop', item: 'iron', amount: 1, chance: 100 });
const spawn = rule(mine, { kind: 'spawn', amount: 1, mob: 'boneArcher' });
const heal = rule({ kind: 'kill', target: 'any', count: 1 }, { kind: 'heal', amount: 10 });
const cave = { name: '被诅咒的矿洞', cards: [drop, spawn, heal], selected: [true, false, true] };
const legacy = { name: '旧作', cards: parseLocal(examples[0].text).cards, selected: [false, true] };
const status = { type: 'world_workshop', action: 'status', enabled: true, remaining: 10, reviseV1: true };
const update = (id, patch) => ({ op: 'update', id, patch });
const more = update('r2', { effect: { amount: 3 } });
const remove = id => ({ op: 'remove', id });
const add = card => ({ op: 'add', card });

function setup(t, source = cave, online = true) {
  const state = { owner: 'room/a', online, sent: [], paints: 0, connected: true };
  const session = new RemixSession({
    scope: () => state.owner, online: () => state.online,
    send: payload => { state.sent.push(payload); return state.connected; },
    repaint: () => state.paints++,
  });
  t.after(() => session.clear());
  session.receive(status);
  assert.ok(session.open(source));
  function send(text) {
    session.setInput(text);
    assert.ok(session.submit());
    return state.sent.at(-1);
  }
  function reply(data, request = state.sent.at(-1)) {
    const { action, requestId, sessionId, baseRevision } = request;
    session.receive({ type: 'world_workshop', action, requestId, sessionId, baseRevision,
      enabled: true, remaining: 8, ...data });
  }
  function success(ops, request = state.sent.at(-1)) {
    const { rows, nextId, issue } = applyEdits(request.rows, ops, request.nextId);
    assert.equal(issue, undefined);
    return { ops, rows, nextId };
  }
  function choose(pattern) {
    const index = session.view().choices.findIndex(choice => pattern.test(choice.label));
    assert.ok(index >= 0, String(pattern));
    assert.ok(session.choose(index));
  }
  return { state, session, send, reply, success, choose };
}

function storage(t) {
  const data = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const store = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: store });
  t.after(() => original ? Object.defineProperty(globalThis, 'localStorage', original) : delete globalThis.localStorage);
  return store;
}

test('RM-03 cave conversation continues from the current copy, including the linked ore and free answer', t => {
  const { state, session, send, reply, success, choose } = setup(t);
  assert.equal(state.sent.length, 0);
  const first = send('每次来 3 只');
  assert.deepEqual(Object.keys(first).sort(), ['action','baseRevision','nextId','requestId','rows','sessionId','text']);
  assert.equal(first.action, 'revise');
  assert.match(first.sessionId, /^[\w.:-]{1,128}$/);
  assert.notEqual(first.sessionId, first.requestId);
  assert.equal(first.baseRevision, 0);
  assert.equal(first.nextId, 4);
  assert.deepEqual(first.rows, cave.cards.map((card, i) => ({ id: 'r' + (i + 1), card })));
  reply(success([more]));
  const three = { ...spawn, effect: { ...spawn.effect, amount: 3 } };
  assert.deepEqual(session.view().changes, [{ id: 'r2', before: spawn, after: three }]);
  const second = send('换成亡灵巡逻兵');
  assert.equal(second.sessionId, first.sessionId);
  assert.deepEqual(second.context, { targetId: 'r2' });
  assert.deepEqual(second.rows[1].card, three);
  assert.ok(!JSON.stringify(second).includes(first.text));
  reply(success([update('r2', { effect: { mob: 'patrolZombie' } })]));
  const coal = { target: 'coalOre' };
  send('把铁矿换成煤矿');
  reply(success(['r1','r2'].map(id => update(id, { trigger: coal }))));
  const { cards } = session.snapshot();
  assert.deepEqual(cards[0], rule({ ...mine, ...coal }, { ...drop.effect, item: 'coal' }));
  assert.deepEqual(cards[1], rule({ ...mine, ...coal }, { kind: 'spawn', mob: 'patrolZombie', amount: 3 }));
  assert.deepEqual(cards[2], heal);
  assert.deepEqual(session.view().changes.map(change => change.id), ['r1','r2']);
  send('再加夜视');
  reply({ clarify: { reason: 'vision' } });
  assert.deepEqual(session.snapshot().cards, cards);
  assert.match(session.view().question, /什么时候.*几秒/);
  assert.equal(session.view().choices.length, 2);
  choose(/3 块天然煤矿.*20 秒/);
  assert.deepEqual(session.view().changes, [{ id: 'r4', before: null,
    after: rule({ ...mine, ...coal }, { kind: 'vision', duration: 20 }) }]);
  assert.deepEqual(session.snapshot().selected, [true, false, true, true]);
  const last = send('去掉回血');
  assert.equal(last.baseRevision, 4);
  assert.deepEqual(last.context, { targetId: 'r4' });
  reply(success([remove('r3')]));
  assert.deepEqual(session.view().changes, [{ id: 'r3', before: heal, after: null }]);
  assert.deepEqual(session.snapshot().cards, [cards[0], cards[1], last.rows[3].card]);
  assert.deepEqual(session.snapshot().selected, [true, false, true]);
  assert.equal(state.sent.length, 5);
  assert.equal(session.view().history.length, 6);
  assert.equal(session.view().question, '');
  assert.equal(session.view().dirty, true);
});

test('RM-03/05 questions are local, scoped to valid targets, free and never counted as edits', t => {
  const { session, send, reply, choose, state } = setup(t);
  send('更难一点');
  reply({ clarify: { reason: 'difficulty', targetId: 'r2' } });
  assert.equal(session.view().canUndo, false);
  assert.equal(session.view().choices.length, 2);
  const next = send('每次来 10 只');
  assert.deepEqual(next.context, { reason: 'difficulty', targetId: 'r2' });
  reply({ clarify: { reason: 'amount', targetId: 'r2' }, remaining: 0 });
  assert.match(session.view().question, /最多 3 只/);
  assert.equal(session.view().available, false);
  assert.deepEqual(session.snapshot(), cave);
  choose(/3 只/);
  assert.equal(session.snapshot().cards[1].effect.amount, 3);
  session.undo();
  assert.deepEqual(session.snapshot(), cave);
  assert.equal(session.view().canUndo, false);
  session.receive(status);
  send('换一个');
  reply({ clarify: { reason: 'target' } });
  assert.ok(session.view().choices.some(c => /第 2 条/.test(c.label)));
  assert.equal(state.sent.length, 3);
});

test('RM-03 vision duration and ambiguous spawn count survive both typed and free answers', t => {
  const { session, state, send, reply, success, choose } = setup(t);
  const nightSpawn = rule({ kind: 'night' }, { ...spawn.effect, mob: 'patrolZombie' });
  for (const free of [false, true]) {
    session.open(cave);
    send('再加夜视，持续15秒');
    const vision = { reason: 'vision', duration: 15 };
    reply({ clarify: vision });
    const view = session.view();
    assert.equal(view.question, '什么时候能看清？');
    assert.equal(view.history.at(-1).reply, view.question);
    assert.ok(view.choices.length && view.choices.every(c => c.ops[0].card.effect.duration === 15));
    const beforeVision = state.sent.length;
    if (free) choose(/铁矿.*15 秒/);
    else {
      assert.deepEqual(send('每挖3块天然铁矿').context, vision);
      reply(success([add(rule(mine, { kind: 'vision', duration: 15 }))]));
    }
    assert.equal(state.sent.length, beforeVision + Number(!free));
    assert.deepEqual(session.snapshot().cards.at(-1), rule(mine, { kind: 'vision', duration: 15 }));

    session.open({ cards: [spawn, nightSpawn, heal] });
    send('每次来2只');
    const target = { reason: 'target', amount: 2 };
    reply({ clarify: target });
    assert.deepEqual(session.view().choices.map(c => c.ops),
      ['r1', 'r2'].map(id => [update(id, { effect: { amount: 2 } })]));
    const beforeTarget = state.sent.length;
    if (free) choose(/第 2 条/);
    else {
      assert.deepEqual(send('第二条').context, target);
      reply(success([update('r2', { effect: { amount: 2 } })]));
    }
    assert.equal(state.sent.length, beforeTarget + Number(!free));
    assert.deepEqual(session.snapshot().cards, [spawn, { ...nightSpawn, effect: { ...nightSpawn.effect, amount: 2 } }, heal]);
    assert.equal(session.view().question, '');
  }
});

test('RM-05 clarification fields reject unrelated, hidden and out-of-range data', t => {
  const { session, send, reply } = setup(t);
  const vision = { reason: 'vision' };
  const target = { reason: 'target' };
  for (const clarify of [
    ...[0, 31, 1.5, '15', null, undefined].map(duration => ({ ...vision, duration })),
    ...[0, 4, 1.5, '2', null, undefined].map(amount => ({ ...target, amount })),
    { ...vision, amount: 2 }, { ...target, duration: 15 }, { reason: 'amount', amount: 2 },
    { targetId: 'r2' }, { ...target, amount: 2, history: [] }, { ...vision, duration: 15, targetId: 'r9' },
    Object.defineProperty({ ...vision }, 'private', { value: true }),
  ]) {
    send('修改');
    reply({ clarify });
    assert.equal(session.view().question, '');
    assert.equal(session.view().canRetry, false);
    assert.deepEqual(session.snapshot(), cave);
  }
  for (const duration of [1, 30]) {
    send('再加夜视');
    reply({ clarify: { ...vision, duration } });
    assert.equal(session.view().choices[0].ops[0].card.effect.duration, duration);
  }
});

test('RM-04 four sources, snapshots, selections and views never share mutable data with a draft or running copy', t => {
  storage(t);
  const { session, choose, state } = setup(t);
  const draft = new WorldDraft();
  draft.replace(cave);
  const library = openLibrary(state.owner);
  library.save(legacy);
  const preset = { name: cave.name, cards: cave.cards };
  const generated = { cards: [heal], selected: [false], source: 'AI 建议' };
  for (const source of [preset, generated, draft.current, library.works[0]]) {
    const before = structuredClone(source);
    assert.ok(session.open(source));
    const play = session.snapshot();
    assert.deepEqual(play.selected, source.selected ?? [true,true,true]);
    const view = session.view();
    view.rows[0].card.condition = 'bad';
    view.selected[0] = !view.selected[0];
    view.choices[0].ops.length = 0;
    assert.deepEqual(session.snapshot(), play);
    assert.ok(session.toggle(0));
    assert.ok(session.choose(0));
    session.pause();
    assert.ok(session.view().active && session.view().dirty);
    assert.deepEqual(source, before);
    session.restore();
    assert.deepEqual(session.snapshot(), play);
    assert.ok(!session.view().dirty);
    play.cards.length = 0;
    assert.ok(session.snapshot().cards.length);
  }
  assert.deepEqual(draft.current, cave);
  assert.deepEqual(openLibrary(state.owner).works, [legacy]);
  assert.ok(session.open(cave));
  choose(/去掉回血/);
  const edited = session.snapshot();
  for (const bad of [null, { cards: [] }, { ...cave, selected: [false] }, { cards: [heal, heal] }]) {
    assert.equal(session.open(bad), false);
    assert.deepEqual(session.snapshot(), edited);
  }
  session.clear();
  assert.equal(session.snapshot(), null);
  assert.equal(session.view().active, false);
  assert.equal(state.sent.length, 0);
});

test('RM-04/05 selection follows IDs through removal, undo, restore and branching without recycling IDs', t => {
  const { session, send, reply, success, choose } = setup(t);
  send('删掉第一条');
  reply(success([remove('r1')]));
  assert.deepEqual(session.snapshot().selected, [false, true]);
  session.toggle(0);
  choose(/夜视/);
  const branch = session.snapshot();
  assert.deepEqual(session.view().rows.map(row => row.id), ['r2','r3','r4']);
  session.restore();
  assert.deepEqual(session.snapshot(), cave);
  session.undo();
  assert.deepEqual(session.snapshot(), branch);
  session.undo();
  choose(/夜视/);
  assert.deepEqual(session.view().rows.map(row => row.id), ['r2','r3','r5']);
  const request = send('改成 10 秒');
  assert.deepEqual(request.context, { targetId: 'r5' });
  assert.equal(request.baseRevision, 7);
  assert.equal(request.nextId, 6);
  session.restore();
  reply(success([update('r5', { effect: { duration: 10 } })]));
  assert.deepEqual(session.snapshot(), cave);
  const fresh = send('再加一条');
  assert.equal(fresh.context, undefined);
  assert.equal(fresh.nextId, 6);
  assert.equal(fresh.baseRevision, 8);
  reply(success([add(legacy.cards[0])]));
  assert.equal(session.view().rows.at(-1).id, 'r6');
  session.undo();
  const afterUndo = send('调整数量');
  assert.equal(afterUndo.nextId, 7);
  assert.equal(afterUndo.baseRevision, 10);
  assert.deepEqual(afterUndo.rows.map(row => row.card), cave.cards);
  session.cancel();
  for (let i = 0; i < 25; i++) session.toggle(1);
  for (let i = 0; i < 20; i++) assert.ok(session.undo());
  assert.equal(session.undo(), false);
});

test('RM-03/05 deleting the latest addition clears the target and leaves its ID retired', t => {
  const { session, send, reply, success, choose } = setup(t);
  choose(/夜视/);
  const deletion = send('去掉刚加的那条');
  assert.deepEqual(deletion.context, { targetId: 'r4' });
  session.setInput('换一个');
  reply(success([remove('r4')]));
  assert.equal(session.view().input, '换一个');
  const after = send('换一个');
  assert.equal(after.context, undefined);
  assert.equal(after.nextId, 5);
  reply({ clarify: { reason: 'target', targetId: 'r4' } });
  assert.equal(session.view().question, '');
  assert.deepEqual(session.snapshot(), cave);
  choose(/夜视/);
  assert.equal(session.view().rows.at(-1).id, 'r5');
  send('再改一下');
  reply({ clarify: { reason: 'target', targetId: 'r5' } });
  assert.ok(session.view().question);
  session.undo();
  assert.equal(session.view().question, '');
  assert.equal(send('继续').context, undefined);
});

test('RM-05 reject partial, inconsistent, invalid or empty edits atomically, even at the five-rule limit', t => {
  const { session, send, reply, success } = setup(t);
  const full = { name: '满五条', cards: [...cave.cards, ...legacy.cards], selected: [...cave.selected, true, true] };
  session.open(full);
  const request = send('调整');
  const valid = success([more]);
  const invalid = [
    { ...valid, nextId: 7 }, { ...valid, rows: request.rows }, { ...valid, rows: [...valid.rows].reverse() },
    { ...valid, rows: valid.rows.map(row => ({ ...row, selected: true })) },
    { ...valid, error: '不能同时成功' }, { ...valid, clarify: { reason: 'vision' } }, { ...valid, remaining: '2' },
    { ...valid, message: '意外字段' }, { clarify: { reason: 'vision' } },
    { clarify: { reason: 'target', targetId: 'r7' } }, { clarify: { reason: 'vision', text: '外来文本' } },
    { clarify: { reason: 'other' } }, { ops: [] }, { error: 1 },
    ...[[more, update('r1', { effect: { item: 'coal' } })], [update('r2', { effect: { amount: 10 } })],
      [remove('r9')], [add(rule({ kind: 'dawn' }, { kind: 'heal', amount: 5 }))],
      [remove('r3'), add(spawn)], [update('r3', { effect: { amount: 10 } })],
    ].map(ops => ({ ...valid, ops })),
  ];
  for (const bad of invalid) {
    if (!session.view().busy) send('调整');
    reply(bad);
    assert.deepEqual(session.snapshot(), full);
    const view = session.view();
    assert.ok(view.message && !view.canUndo && !view.busy);
    assert.equal(view.input, '调整');
    assert.equal(view.history.length, 0);
  }
  send('改');
  reply(success([more]));
  assert.equal(session.snapshot().cards[1].effect.amount, 3);
  send('删');
  reply(success([remove('r1')]));
  assert.equal(session.snapshot().cards.length, 4);
  session.open({ cards: [heal] });
  const last = send('删掉');
  reply({ rows: [], ops: [remove('r1')], nextId: last.nextId });
  assert.deepEqual(session.snapshot().cards, [heal]);
  assert.match(session.view().message, /至少保留/);
});

test('RM-05 input limits, timeout, exact retries, duplicate clicks and wrong or stale replies', t => {
  t.mock.timers.enable({ apis: ['Date','setTimeout'] });
  const { state, session, send, reply, success } = setup(t);
  for (const text of ['', '  ', '\u200b', '字'.repeat(201), 'a' + '\u0300'.repeat(2048)]) {
    const paints = state.paints;
    session.setInput(text);
    assert.equal(state.paints, paints);
    assert.equal(session.submit(), false);
  }
  assert.equal(state.sent.length, 0);
  const text = '🧑‍🚀'.repeat(200);
  const first = send(text);
  const ok = success([more]);
  session.submit();
  session.retry();
  assert.equal(state.sent.length, 1);
  for (const wrong of [{ requestId: 'other' }, { sessionId: 'other' }, { baseRevision: 1 }, { type: 'arcade' }]) {
    reply({ ...ok, ...wrong });
    assert.ok(session.view().busy);
  }
  t.mock.timers.tick(12000);
  assert.match(session.view().message, /超时/);
  reply(ok);
  assert.equal(session.view().input, text);
  assert.deepEqual(session.snapshot(), cave);
  assert.ok(session.view().canRetry);
  assert.ok(session.retry());
  assert.deepEqual(state.sent.at(-1), first);
  reply(ok);
  reply(ok);
  assert.equal(session.view().history.length, 1);
  send('下一句');
  session.undo();
  reply({ error: '迟到', remaining: 0 });
  assert.deepEqual(session.snapshot(), cave);
  assert.equal(session.view().remaining, 8);
  const cancelled = send('取消');
  session.cancel();
  const next = send('新指令');
  assert.notEqual(next.requestId, cancelled.requestId);
  reply(ok, cancelled);
  assert.ok(session.view().busy);
  reply({ error: '503 暂时不可用' });
  assert.equal(session.view().input, '新指令');
  assert.match(session.view().message, /503 暂时不可用.*再次发送.*扣/);
  assert.equal(session.view().canRetry, false);
  assert.equal(session.retry(), false);
  assert.equal(state.sent.at(-1), next);
  assert.ok(session.submit());
  assert.notEqual(state.sent.at(-1).requestId, next.requestId);
  assert.equal(state.sent.at(-1).text, next.text);
});

test('RM-05/07 paused and timed-out sends retain IDs only within the original 60 seconds and revision', t => {
  t.mock.timers.enable({ apis: ['Date','setTimeout'] });
  const { state, session, send, reply, success } = setup(t);
  const first = send('来三只');
  const ok = success([more]);
  t.mock.timers.tick(12000);
  session.pause();
  state.online = false;
  session.syncScope();
  session.pause();
  state.online = true;
  session.receive(status);
  reply(ok, first);
  assert.deepEqual(session.snapshot(), cave);
  assert.ok(session.view().canRetry);
  const other = send('另一条输入');
  assert.notEqual(other.requestId, first.requestId);
  session.pause();
  t.mock.timers.tick(47999);
  assert.deepEqual(send('  来三只  '), first);
  session.pause();
  t.mock.timers.tick(1);
  assert.equal(session.view().canRetry, false);
  assert.match(session.view().message, /过期.*扣/);
  assert.equal(session.retry(), false);
  assert.equal(state.sent.length, 3);
  const fresh = send('来三只');
  assert.notEqual(fresh.requestId, first.requestId);
  session.pause();
  session.toggle(1);
  assert.equal(session.retry(), false);
  const changed = send('来三只');
  assert.notEqual(changed.requestId, fresh.requestId);
  assert.notEqual(changed.baseRevision, fresh.baseRevision);
  reply(ok, fresh);
  assert.ok(session.view().busy);
  reply(ok, changed);
  assert.equal(session.view().history.length, 1);
});

test('RM-05/07 reconnecting after the last turn can recover only the original cached reply', t => {
  t.mock.timers.enable({ apis: ['Date','setTimeout'] });
  const { state, session, send, reply, success } = setup(t);
  session.receive({ ...status, remaining: 1 });
  const first = send('来三只');
  const cached = { ...success([more]), remaining: 0 };
  state.online = false;
  session.syncScope();
  assert.equal(session.retry(), false);
  state.online = true;
  const exhausted = { ...status, remaining: 0 };
  for (const flags of [{ reviseV1: false }, { enabled: false }]) {
    session.receive({ ...exhausted, ...flags });
    assert.equal(session.view().canRetry, false);
    assert.equal(session.retry(), false);
    assert.equal(session.submit(), false);
  }
  session.receive(exhausted);
  assert.equal(session.view().available, false);
  session.setInput('换一种怪');
  assert.equal(session.view().canRetry, false);
  assert.equal(session.retry(), false);
  assert.equal(session.submit(), false);
  session.setInput(first.text);
  t.mock.timers.tick(59999);
  assert.ok(session.view().canRetry);
  assert.ok(session.retry());
  assert.equal(session.submit(), false);
  assert.equal(session.retry(), false);
  assert.deepEqual(state.sent, [first, first]);
  reply(cached);
  reply(cached);
  assert.equal(session.snapshot().cards[1].effect.amount, 3);
  assert.equal(session.view().history.length, 1);
  assert.equal(session.view().remaining, 0);
  session.setInput(first.text);
  assert.equal(session.retry(), false);
  assert.equal(session.submit(), false);
  assert.equal(state.sent.length, 2);
});

test('RM-05/07 zero-quota resubmission never renews an expired request or crosses revisions', t => {
  t.mock.timers.enable({ apis: ['Date','setTimeout'] });
  const { state, session, send } = setup(t);
  for (const invalidate of [() => t.mock.timers.tick(60000), () => session.toggle(0)]) {
    session.receive({ ...status, remaining: 1 });
    const first = send('来三只');
    session.pause();
    session.receive({ ...status, remaining: 0 });
    assert.ok(session.submit());
    assert.deepEqual(state.sent.at(-1), first);
    session.pause();
    invalidate();
    assert.equal(session.view().canRetry, false);
    assert.equal(session.submit(), false);
    assert.equal(session.retry(), false);
  }
  assert.equal(state.sent.length, 4);
});

test('RM-05/07 late model failure retires the paused ID without applying stale quota or resending', t => {
  const { state, session, send, reply } = setup(t);
  const first = send('修改');
  session.pause();
  reply({ error: '503', remaining: 0 });
  assert.equal(session.view().remaining, status.remaining);
  assert.equal(session.view().canRetry, false);
  assert.equal(session.retry(), false);
  assert.match(session.view().message, /再次发送.*扣/);
  assert.equal(state.sent.length, 1);
  assert.notEqual(send('修改').requestId, first.requestId);
});

test('RM-07 solo, old server, shared generation quota and transport failure keep local editing available', t => {
  const { session, choose, state, reply, success } = setup(t, cave, false);
  assert.equal(session.view().remaining, null);
  assert.equal(session.view().message, '');
  session.setInput('改数字');
  assert.equal(session.submit(), false);
  choose(/3 只/);
  session.undo();
  state.online = true;
  session.setStatus({ enabled: true, remaining: 5 });
  session.receive({ type: 'world_workshop', action: 'suggest', remaining: 4, enabled: true });
  assert.equal(session.view().available, false);
  assert.equal(session.view().remaining, null);
  assert.equal(session.submit(), false);
  for (const flags of [{ reviseV1: false }, { enabled: false }]) {
    session.setStatus({ ...status, remaining: 0, ...flags });
    assert.equal(session.view().remaining, null);
    assert.equal(session.view().message, '');
    assert.ok(session.view().choices.length);
  }
  session.setStatus(status);
  session.receive({ type: 'world_workshop', action: 'suggest', remaining: 0, enabled: true });
  assert.equal(session.view().remaining, 0);
  assert.equal(session.submit(), false);
  assert.equal(state.sent.length, 0);
  session.receive({ type: 'world_workshop', action: 'suggest', remaining: 3, enabled: true });
  state.connected = false;
  assert.equal(session.submit(), false);
  assert.match(session.view().message, /连接/);
  state.connected = true;
  assert.ok(session.retry());
  assert.deepEqual(state.sent[1], state.sent[0]);
  reply(success([more]));
  assert.equal(session.snapshot().cards[1].effect.amount, 3);
  session.setStatus({ ...status, enabled: false });
  assert.ok(!session.view().available);
  assert.equal(session.view().remaining, null);
  assert.ok(session.view().choices.length);
});

test('RM-05/07 pause, reopening, disconnect, room and account boundaries invalidate in-flight replies', t => {
  const { session, choose, state, send, reply, success } = setup(t);
  choose(/去掉回血/);
  const edited = session.snapshot();
  const first = send('私密输入');
  session.pause();
  reply(success([more]));
  assert.deepEqual(session.snapshot(), edited);
  assert.equal(session.view().input, '私密输入');
  assert.ok(session.view().canRetry);
  assert.ok(session.submit());
  assert.deepEqual(state.sent.at(-1), first);
  state.online = false;
  session.syncScope();
  assert.ok(!session.view().busy && !session.view().available);
  assert.equal(session.toggle(0), false);
  state.online = true;
  session.syncScope();
  assert.deepEqual(session.snapshot(), edited);
  assert.equal(session.view().available, false);
  session.receive(status);
  reply(success([more]));
  assert.deepEqual(session.snapshot(), edited);
  assert.ok(session.retry());
  assert.deepEqual(state.sent.at(-1), first);
  reply(success([more]));
  assert.equal(session.view().history.length, 2);
  assert.equal(session.snapshot().cards[1].effect.amount, 3);
  session.open(cave);
  const fresh = send(first.text);
  assert.notEqual(first.sessionId, fresh.sessionId);
  assert.notEqual(first.requestId, fresh.requestId);
  reply(success([more], first), first);
  assert.deepEqual(session.snapshot(), cave);
  for (const owner of ['room/b', 'other/b']) {
    const previous = state.sent.at(-1);
    session.pause();
    assert.ok(session.view().canRetry);
    state.owner = owner;
    reply({ error: '私人错误' });
    const view = session.view();
    assert.equal(session.snapshot(), null);
    assert.ok(!view.active && !view.available && !view.busy && !view.canRetry);
    assert.deepEqual([view.rows,view.history,view.changes,view.input,view.message,view.name], [[],[],[],'','','']);
    assert.equal(session.saveAs('泄漏'), false);
    session.open(cave);
    assert.equal(session.view().available, false);
    session.receive(status);
    session.setInput(previous.text);
    assert.equal(session.retry(), false);
    const next = send(previous.text);
    assert.notEqual(next.sessionId, previous.sessionId);
    assert.notEqual(next.requestId, previous.requestId);
  }
});

test('RM-04/07 save-as preserves V1, rejects normalized duplicates, damaged data, quota and concurrent writes', t => {
  const store = storage(t);
  const { session, state, send, reply, success } = setup(t, legacy);
  const read = () => openLibrary(state.owner);
  read().save(legacy);
  const key = 'world-workshop:' + state.owner;
  const old = store.getItem(key);
  send('不要存这段对话');
  reply(success([add(heal)]));
  const preview = session.snapshot();
  for (const name of ['', ' 旧作 ', '长'.repeat(21)]) {
    assert.equal(session.saveAs(name), false);
    assert.deepEqual(session.snapshot(), preview);
    assert.ok(session.view().dirty);
  }
  assert.match(session.view().message, /20/);
  for (const raw of ['{', '{"version":99}', JSON.stringify({ version: 1, works: [legacy, { name: '坏数据' }] })]) {
    store.setItem(key, raw);
    assert.equal(session.saveAs('新作'), false);
    assert.equal(store.getItem(key), raw);
  }
  store.setItem(key, old);
  const { getItem, setItem } = store;
  store.setItem = () => { throw Error('quota'); };
  assert.equal(session.saveAs('新作'), false);
  assert.match(session.view().message, /空间/);
  store.setItem = setItem;
  let reads = 0;
  store.getItem = k => k === key && ++reads === 2 ? 'changed' : getItem(k);
  assert.equal(session.saveAs('新作'), false);
  store.getItem = getItem;
  assert.deepEqual(session.snapshot(), preview);
  assert.ok(session.saveAs(' 新作 '));
  assert.equal(session.view().dirty, false);
  assert.ok(session.view().active);
  assert.equal(store.getItem(key), old);
  assert.deepEqual(JSON.parse(store.getItem('world-workshop-v2:' + state.owner)),
    { version: 2, works: [{ ...preview, name: '新作' }, legacy] });
  assert.equal(session.saveAs('新作'), false);
  assert.match(session.view().message, /同名/);
  session.toggle(0);
  assert.ok(session.view().dirty);
  session.undo();
  assert.equal(session.view().dirty, false);
  session.restore();
  assert.deepEqual(session.snapshot().cards, legacy.cards);
  assert.ok(session.view().dirty);
  assert.deepEqual(read().works[0].cards, preview.cards);
});

test('RM-07 keep an explicitly referenced work title local even on retry, and show the original wording', t => {
  storage(t);
  const { send, session, state, reply, success } = setup(t, { ...cave, name: '小北的秘密花园' });
  const original = '把小北的秘密花园里的弓手改成3只';
  const sent = send(original);
  assert.equal(sent.text, '把本作里的弓手改成3只');
  session.cancel();
  assert.ok(session.retry());
  assert.deepEqual(state.sent.at(-1), sent);
  reply(success([more]));
  assert.equal(session.view().history.at(-1).text, original);
  assert.equal(session.view().input, '');
  assert.ok(session.saveAs('全新作品'));
  assert.equal(send('把全新作品里的弓手换掉').text, '把本作里的弓手换掉');
  session.open({ ...cave, name: '回血' });
  assert.equal(send('去掉回血').text, '去掉回血');
});

test('RM-03 preserve the requested mob or vision trigger in short follow-ups', t => {
  const { session, send, reply } = setup(t, { cards: [spawn, rule({ kind:'night' }, spawn.effect)] });
  const target = {reason:'target',mob:'patrolZombie'};
  send('把弓手换成亡灵巡逻兵，数量不变');
  reply({clarify:target});
  assert.deepEqual(send('第二条').context, target);
  session.open(cave);
  const vision = {reason:'vision',trigger:{...mine,target:'coalOre'}};
  send('每挖3块天然煤矿，夜视');
  reply({clarify:vision});
  assert.equal(session.view().question,'夜视要持续几秒？');
  assert.deepEqual(send('15秒').context, vision);
  for (const bad of [{ ...target, amount:2 }, { ...target, mob:'x' }, { ...vision, duration:4 },
    { ...vision, trigger:{...mine, script:1} }, { ...vision, trigger:null }]) {
    session.open(cave);
    send('帮我改');
    reply({clarify:bad});
    assert.equal(session.view().question,'');
    assert.deepEqual(session.snapshot(),cave);
  }
});
