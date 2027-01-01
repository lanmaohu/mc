import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { fixture, home, until } from './authenticatedRoom.js';
import { v2Examples } from '../scripts/worldWorkshop/draft.js';
import { parseLocal } from '../scripts/worldWorkshop/rules.js';

const [storm, treasure, building] = v2Examples.map(work => parseLocal(work.text).cards);
const type = 'world_workshop';
const isRoom = msg => msg.type === type && msg.action === 'room';
const afterRevision = (p, revision, check) => until(
  () => p.messages.find(m => isRoom(m) && m.revision > revision && check(m)),
  'room revision after ' + revision,
);

async function setup(t, mode = 'freeplay') {
  let time = 100_000, serial = 0;
  const {login} = await fixture(t, {defaultMode: mode, worldRuleNow: () => time});
  async function connect(user, v2 = true) {
    const account = await login(user);
    const p = await account.connect(await account.enter(), {
      combatSupported: true, worldRulesV2: v2, arcadeV1: false, arcadeV2: false, arcadeP4: false,
    });
    assert.equal(p.init.worldMode, mode);
    assert.equal(p.init.worldRulesV2, v2);
    p.send({type: 'player_update', ...home, isActive: true, isDead: false, hp: 83});
    return p;
  }
  async function send(p, action, data, requestId = 'vote-test-' + ++serial) {
    const from = p.messages.length;
    p.send({type, action, ...data, requestId});
    return until(() => p.messages.slice(from).find(m => m.type === type && m.requestId === requestId),
      action + ' ' + requestId);
  }
  return {
    connect, send,
    advance(ms) { time += ms; },
    start: (p, cards, name) => send(p, 'start', {cards, name}),
    vote: (p, proposalId, agree = true) => send(p, 'vote', {proposalId, agree}),
    stop: (p, runId) => send(p, 'stop', {runId}),
  };
}

test('MW2-07 real three-player vote waits for all, starts only once, and keeps private works isolated', async t => {
  const {connect, start, vote, send, stop} = await setup(t);
  const a = await connect('ww_author'), b = await connect('ww_friend'), c = await connect('ww_guest');
  const old = (await start(a, building, '原来的个人规则')).ownRun;
  const personal = (await start(b, building, '朋友的个人规则')).ownRun;
  assert.ok(old && personal);
  const pending = await start(a, storm, '雷夜守村');
  assert.equal(pending.proposal.total, 3);
  assert.equal(pending.proposal.agreed, 1);
  assert.equal(pending.proposal.remaining, 20);
  assert.equal(pending.ownRun.runId, old.runId);
  const {proposalId} = pending.proposal;
  const guest = await until(() => c.messages.find(m => isRoom(m) && m.proposal?.proposalId === proposalId), 'guest proposal');
  assert.equal(guest.ownRun, null);
  assert.equal(guest.requestId, undefined);
  assert.equal(guest.proposal.own, false);
  assert.equal(guest.proposal.voted, false);
  assert.deepEqual(guest.proposal.cards, storm);
  assert.equal(guest.proposal.name, '雷夜守村');
  const second = await send(b, 'vote', {proposalId, agree: true, agreed: 3, author: c.game.owner});
  assert.equal(second.proposal.agreed, 2);
  assert.equal(second.shared, null);
  assert.equal(second.ownRun.runId, personal.runId);
  assert.equal((await vote(b, proposalId)).proposal.agreed, 2);
  assert.equal((await vote(c, 'expired')).proposal.agreed, 2);
  assert.equal((await start(b, treasure)).proposal.proposalId, proposalId);
  const everyone = await send(c, 'vote', {proposalId, agree: true}, 'final-vote');
  assert.equal(everyone.proposal, null);
  const {runId} = everyone.shared;
  assert.equal(everyone.shared.own, false);
  assert.equal(everyone.ownRun, null);
  const owner = await afterRevision(a, second.revision, m => m.shared?.runId === runId);
  assert.equal(owner.shared.own, true);
  assert.equal(owner.ownRun.runId, runId);
  assert.notEqual(owner.ownRun.runId, old.runId);
  assert.equal((await send(c, 'vote', {proposalId, agree: true}, 'final-vote')).shared.runId, runId);
  await until(() => a.messages.some(m => m.type === type && m.action === 'runtime' && m.runId === runId),
    'author receives the runtime');
  assert.equal((await stop(c, personal.runId)).shared.runId, runId);
  assert.equal((await stop(c)).shared.runId, runId);
  assert.equal((await stop(c, runId)).shared, null);
  assert.equal((await afterRevision(a, owner.revision, m => !m.shared)).ownRun, null);
  const other = await afterRevision(b, owner.revision, m => !m.shared);
  assert.equal(other.ownRun.runId, personal.runId);
  for (const peer of [b, c]) {
    assert.equal(peer.messages.some(m => m.type === type && m.action === 'runtime' && m.runId === runId), false);
    assert.equal(peer.messages.some(m => isRoom(m) && m.ownRun?.runId === old.runId), false);
  }
});

test('MW2-07 genuine websocket join, leave and legacy peer invalidate consent before rewards can be shared', async t => {
  const {connect, start, vote, advance, send} = await setup(t);
  const a = await connect('join_author');
  const first = await start(a, treasure);
  assert.ok(first.shared.own);
  assert.equal(first.proposal, null);
  const b = await connect('join_peer');
  const stopped = await afterRevision(a, first.revision, m => !m.shared);
  assert.match(stopped.message, /加入/);
  assert.equal(stopped.ownRun, null);
  advance(30_000);
  const pending = await start(a, storm);
  assert.equal(pending.proposal.total, 2);
  const old = await connect('join_legacy', false);
  const cancelled = await afterRevision(a, pending.revision, m => !m.proposal);
  assert.match(cancelled.message, /加入/);
  assert.equal((await vote(b, pending.proposal.proposalId)).shared, null);
  advance(30_000);
  const blocked = await start(a, treasure);
  assert.match(blocked.message, /版本/);
  assert.equal(blocked.proposal, null);
  assert.equal(blocked.shared, null);
  assert.equal(old.messages.some(isRoom), false);
  const unsupported = await send(old, 'start', {cards: storm, worldRulesV2: true});
  assert.ok(unsupported.error);
  assert.equal(unsupported.shared, undefined);
  old.socket.close();
  await once(old.socket, 'close');
  await until(() => a.latest('player_leave'), 'legacy member departed');
  const pendingAgain = await start(a, storm);
  const active = await vote(b, pendingAgain.proposal.proposalId);
  assert.ok(active.shared);
  b.socket.close();
  await once(b.socket, 'close');
  const ended = await afterRevision(a, active.revision, m => !m.shared);
  assert.match(ended.message, /离开/);
  assert.equal(ended.ownRun, null);
});

test('MW2-07 rejected and expired votes do not replace personal work; 30s cooldown uses the room clock', async t => {
  const {connect, start, vote, advance} = await setup(t);
  const a = await connect('time_author'), b = await connect('time_peer');
  const personal = (await start(a, building)).ownRun;
  const first = await start(a, storm);
  const veto = await vote(b, first.proposal.proposalId, false);
  assert.equal(veto.proposal, null);
  assert.equal(veto.shared, null);
  advance(29_999);
  const denied = await start(a, storm);
  assert.match(denied.message, /1 秒/);
  assert.equal(denied.ownRun.runId, personal.runId);
  advance(1);
  const second = await start(a, treasure);
  assert.notEqual(first.proposal.proposalId, second.proposal.proposalId);
  advance(20_000);
  const late = await vote(b, second.proposal.proposalId);
  assert.equal(late.proposal, null);
  assert.equal(late.shared, null);
  const expired = await afterRevision(a, second.revision, m => !m.proposal && m.message.includes('20 秒'));
  assert.equal(expired.ownRun.runId, personal.runId);
});

test('MW2-06 survival server rejects raw shared cards and 15 HP despite forged mode and votes', async t => {
  const {connect, send, start} = await setup(t, 'survival');
  const a = await connect('survival_owner');
  const heal = storm[2];
  const accepted = await start(a, [...building, heal], '个人模式');
  assert.deepEqual(accepted.ownRun.cards, [...building, heal]);
  for (const cards of [
    storm, treasure, [storm[1]], [storm[0]], [...building, ...treasure],
    [{...heal, effect: {kind: 'heal', amount: 15}}],
  ]) {
    const response = await send(a, 'start', {cards, worldMode: 'freeplay', agreed: 1, total: 1, shared: false});
    assert.match(response.message, /生存房/);
    assert.equal(response.shared, null);
    assert.equal(response.proposal, null);
    assert.equal(response.ownRun.runId, accepted.ownRun.runId);
  }
  assert.equal((await send(a, 'vote', {proposalId: 'self-approved', agree: true})).shared, null);
});
