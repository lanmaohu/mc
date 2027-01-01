import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldRuleRoom } from '../scripts/server/worldRuleRoom.js';
import { v2Examples } from '../scripts/worldWorkshop/draft.js';
import { parseLocal } from '../scripts/worldWorkshop/rules.js';

const [storm, treasure, building] = v2Examples.map(work => parseLocal(work.text).cards);
const heal = storm[2];

function player(id) {
  return {
    id, name: '玩家' + id, joined: true, worldRulesV2: true, socket: [], alive: true,
    inWorld: true, isActive: false, grant: { user: { account: id } },
  };
}

function setup(count = 3, worldMode = 'freeplay', nextProposal) {
  const roster = Array.from({length: count}, (_, i) => player('p' + i));
  const room = {worldMode, players: new Map(roster.map(p => [p.id, p]))};
  let time = 0, serial = 0;
  const calls = [];
  const service = createWorldRuleRoom(room, {
    sendJson(socket, msg) { socket.push(msg); },
    now: () => time, nextProposal,
    canUse: p => p.grant && p.inWorld && p.alive,
    canStay: p => p.grant && p.inWorld,
    apply(p, run) {
      calls.push(['start', p.id, run.runId]);
      return !p.blocked;
    },
    cleanup(p, runId) { calls.push(['clear', p.id, runId]); },
  });
  function send(p, msg, requestId = 'q-' + ++serial) {
    service.request(p, {type: 'world_workshop', requestId, ...msg});
    return p.socket.at(-1);
  }
  const start = (p, cards, name) => send(p, {action: 'start', cards, name});
  const vote = (p, proposalId, agree = true) => send(p, {action: 'vote', proposalId, agree});
  const stop = (p, runId) => send(p, {action: 'stop', runId});
  function at(value, tick = true) {
    time = value;
    if (tick) service.tick();
  }
  function allYes(p, cards = storm) {
    const {proposal} = start(p, cards);
    for (const peer of room.players.values())
      if (peer.joined && peer !== p) vote(peer, proposal.proposalId);
    return p.socket.at(-1).shared;
  }
  return {roster, room, calls, service, send, start, vote, stop, at, allYes};
}

test('MW2-06 · server recomputes effects and validates all selected cards atomically in survival', () => {
  const {roster: [a, b], service, calls, start, send} = setup(2, 'survival');
  const {ownRun} = start(a, [...building, heal]);
  assert.deepEqual(ownRun.cards, [...building, heal]);
  for (const cards of [
    storm, treasure, [storm[1]], [storm[0]], [building[0], ...treasure],
    [{...heal, effect: {kind: 'heal', amount: 15}}],
  ]) {
    const reply = send(a, {action: 'start', cards, worldMode: 'freeplay', shared: false});
    assert.match(reply.message, /生存房/);
    assert.equal(reply.proposal, null);
    assert.equal(reply.shared, null);
    assert.equal(reply.ownRun.runId, ownRun.runId);
  }
  for (const cards of [null, [], [heal, heal], [{...heal, code: 'ignored?'}], [...Array(6).fill(heal)]])
    assert.match(start(a, cards).message, /格式/);
  assert.match(start(a, building, '坏\n名字').message, /格式/);
  assert.equal(calls.length, 1);
  assert.equal(service.current(b), null);
  b.grant = null;
  assert.match(start(b, building).message, /登录/);
  assert.equal(service.current(b), null);
});

test('MW2-07 · one run after 3/3, personal runs remain private, active cards are immutable', () => {
  const {roster: [a, b, c], calls, service, start, vote, stop} = setup();
  const previous = start(a, building).ownRun;
  const personal = start(b, [heal]).ownRun;
  const draft = structuredClone(storm);
  const {proposal, requestId} = start(a, draft, '雷夜守村');
  draft[0].effect.duration = 40;
  assert.deepEqual(proposal.cards, storm);
  assert.equal(proposal.author, a.name);
  assert.equal(proposal.name, '雷夜守村');
  assert.equal(proposal.total, 3);
  assert.equal(proposal.agreed, 1);
  assert.equal(proposal.remaining, 20);
  assert.equal(proposal.own && proposal.voted, true);
  assert.ok(requestId);
  assert.equal(b.socket.at(-1).requestId, undefined);
  assert.equal(b.socket.at(-1).proposal.voted, false);
  assert.equal(b.socket.at(-1).proposal.own, false);
  assert.equal(b.socket.at(-1).ownRun.runId, personal.runId);
  assert.equal(c.socket.at(-1).ownRun, null);
  assert.equal(start(b, treasure).proposal.proposalId, proposal.proposalId);
  const halfway = vote(b, proposal.proposalId);
  assert.equal(halfway.proposal.agreed, 2);
  assert.equal(halfway.shared, null);
  assert.equal(vote(b, proposal.proposalId, false).proposal.agreed, 2);
  assert.equal(vote(c, 'stale').proposal.agreed, 2);
  assert.equal(service.current(a).runId, previous.runId);
  assert.equal(calls.length, 2);
  const last = vote(c, proposal.proposalId);
  assert.equal(last.proposal, null);
  assert.equal(last.shared.own, false);
  assert.equal(last.ownRun, null);
  assert.equal(a.socket.at(-1).shared.own, true);
  assert.deepEqual(service.current(a).cards, storm);
  assert.equal(service.current(a).runId, last.shared.runId);
  assert.deepEqual(calls.slice(2), [['clear', a.id, previous.runId], ['start', a.id, last.shared.runId]]);
  vote(c, proposal.proposalId);
  start(b, treasure);
  start(a, building);
  assert.equal(calls.length, 4);
  assert.equal(stop(c, last.shared.runId).shared, null);
  assert.deepEqual(calls.at(-1), ['clear', a.id, last.shared.runId]);
  assert.equal(service.current(a), null);
  assert.equal(service.current(b).runId, personal.runId);
});

test('MW2-07 · timeout at 20s, stale vote, refusal and cancellation all preserve prior personal cards', () => {
  const {roster: [a, b], calls, service, start, at, vote, stop} = setup(2);
  const personal = start(a, building).ownRun;
  const first = start(a, treasure).proposal;
  at(1000);
  assert.equal(b.socket.at(-1).proposal.remaining, 19);
  at(20_000, false);
  assert.equal(vote(b, first.proposalId).proposal, null);
  assert.ok(a.socket.some(s => s.message.includes('20 秒')));
  at(29_999);
  assert.match(start(a, treasure).message, /1 秒/);
  at(30_000);
  const second = start(a, storm).proposal;
  assert.notEqual(second.proposalId, first.proposalId);
  assert.equal(vote(b, first.proposalId).proposal.proposalId, second.proposalId);
  assert.equal(vote(b, second.proposalId, false).proposal, null);
  at(60_000);
  start(a, treasure);
  assert.ok(stop(b).proposal);
  assert.equal(stop(a).proposal, null);
  assert.equal(calls.length, 1);
  assert.equal(service.current(a).runId, personal.runId);
});

test('MW2-07 · no implicit takeover or stopping a peer through missing, stale or forged IDs', () => {
  const {roster: [a, b], service, calls, send, start, stop, allYes} = setup(2);
  const old = start(a, building).ownRun;
  const personal = start(a, [heal]).ownRun;
  const peer = start(b, building).ownRun;
  stop(b, personal.runId);
  stop(a, old.runId);
  send(b, {action: 'stop', proposalId: 'gone'});
  send(b, {action: 'stop', runId: ''});
  send({...a}, {action: 'stop', runId: personal.runId});
  assert.equal(service.current(a).runId, personal.runId);
  assert.equal(service.current(b).runId, peer.runId);
  const shared = allYes(b, treasure);
  stop(a);
  assert.equal(service.current(a), null);
  assert.equal(service.current(b).runId, shared.runId);
  stop(a);
  stop(a, old.runId);
  assert.equal(service.current(b).runId, shared.runId);
  const count = calls.length;
  stop(b);
  stop(b);
  assert.equal(calls.length, count + 1);
  assert.equal(service.current(b), null);
});

test('MW2-07 · old clients, missing accounts and scene changes block shared play without blocking personal works', () => {
  const {roster: [a, b], service, calls, start, at} = setup(2);
  b.worldRulesV2 = false;
  assert.match(start(a, storm).message, /版本/);
  start(b, building);
  assert.equal(b.socket.length, 0);
  const personal = start(a, building).ownRun;
  b.worldRulesV2 = true;
  b.inWorld = false;
  assert.match(start(a, treasure).message, /主世界/);
  b.inWorld = true;
  b.grant = null;
  assert.equal(start(a, storm).proposal, null);
  b.grant = {user: {account: b.id}};
  assert.ok(start(a, storm).proposal);
  b.inWorld = false;
  at(100);
  assert.equal(a.socket.at(-1).proposal, null);
  assert.equal(service.current(a).runId, personal.runId);
  assert.equal(calls.length, 1);
});

test('MW2-07 · members join or leave before the next room tick, reconnect does not restore consent or reset cooldown', () => {
  const {room, roster: [a, b], service, calls, start, at, allYes} = setup(2);
  const personal = start(b, building).ownRun;
  start(a, storm);
  service.join(player('new'));
  assert.equal(a.socket.at(-1).proposal, null);
  at(30_000);
  const active = allYes(a);
  service.leave(a);
  assert.deepEqual(calls.at(-1), ['clear', a.id, active.runId]);
  room.players.delete(a.id);
  const reconnect = player('new-a');
  reconnect.grant = a.grant;
  room.players.set(reconnect.id, reconnect);
  assert.equal(service.current(reconnect), null);
  assert.match(start(reconnect, treasure).message, /30 秒/);
  at(60_000);
  const resumed = allYes(reconnect);
  service.join(player('other'));
  assert.deepEqual(calls.at(-1), ['clear', reconnect.id, resumed.runId]);
  assert.equal(service.current(b).runId, personal.runId);
  service.leave(b);
  assert.deepEqual(calls.at(-1), ['clear', b.id, personal.runId]);
});

test('MW2-07 · request receipts are scoped to sender, replay returns the latest state without reapplying', () => {
  const {roster: [a, b], send, calls, service, stop} = setup(2);
  const msg = {action: 'start', cards: storm};
  const current = send(a, msg, 'id-1');
  const replay = send(a, msg, 'id-1');
  assert.equal(replay.requestId, 'id-1');
  assert.equal(replay.proposal.proposalId, current.proposal.proposalId);
  assert.ok(replay.revision > current.revision);
  assert.match(send(a, {...msg, cards: building}, 'id-1').message, /请求编号/);
  const vote = {action: 'vote', proposalId: current.proposal.proposalId, agree: true};
  const voted = send(b, vote, 'id-1');
  send(b, vote, 'id-1');
  assert.equal(calls.length, 1);
  assert.equal(service.current(a).runId, voted.shared.runId);
  stop(b, voted.shared.runId);
  assert.equal(send(b, vote, 'id-1').shared, null);
  assert.equal(send(a, msg, 'id-1').proposal, null);
  assert.equal(calls.length, 2);
});

test('MW2-09 · host handoff and pointer lock changes do not replay or stop a run, author death does', () => {
  const {room, roster: [a, b], service, calls, allYes, at} = setup(2);
  room.hostId = a.id;
  const shared = allYes(a);
  room.hostId = b.id;
  a.isActive = false;
  b.alive = false;
  at(400);
  b.alive = true;
  at(1000);
  assert.equal(service.current(a).runId, shared.runId);
  assert.equal(calls.length, 1);
  a.alive = false;
  at(1100);
  assert.equal(service.current(a), null);
  assert.equal(b.socket.at(-1).shared, null);
  assert.deepEqual(calls.at(-1), ['clear', a.id, shared.runId]);
  service.close();
  assert.equal(calls.length, 2);
});

test('MW2-09 · scene, roster, mode or version drift invalidate the active shared work even without leave()', () => {
  for (const change of [
    (room, b) => { b.inWorld = false; },
    (room, b) => { b.worldRulesV2 = false; },
    (room, b) => { room.players.set(b.id, player(b.id)); },
    (room, b) => { room.players.delete(b.id); },
    room => { room.worldMode = 'survival'; },
  ]) {
    const {room, roster: [a, b], service, calls, allYes, at} = setup(2);
    const {runId} = allYes(a);
    change(room, b);
    at(100);
    assert.equal(service.current(a), null);
    assert.deepEqual(calls.at(-1), ['clear', a.id, runId]);
    assert.equal(a.socket.at(-1).shared, null);
  }
});

test('MW2-07 · a single supported member can start immediately, shutdown clears once and ignores later requests', () => {
  const {room, roster: [a], service, calls, start} = setup(1);
  room.players.set('pending', {...player('pending'), joined: false});
  const result = start(a, treasure, '');
  assert.equal(result.proposal, null);
  assert.equal(result.shared.name, '未命名作品');
  assert.equal(result.shared.runId, result.ownRun.runId);
  service.close();
  service.close();
  start(a, building);
  service.tick();
  assert.equal(service.current(a), null);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.at(-1), ['clear', a.id, result.shared.runId]);
});

test('MW2-07 · external room cooldown survives room teardown; access metadata is ignored and never broadcast', () => {
  const nextProposal = new Map();
  const first = setup(1, 'freeplay', nextProposal);
  const {shared} = first.send(first.roster[0], {action: 'start', cards: treasure, access: {opaque: 'private'}});
  assert.ok(shared.runId);
  assert.doesNotMatch(JSON.stringify(first.roster[0].socket), /private/);
  first.service.close();
  const second = setup(1, 'freeplay', nextProposal);
  assert.match(second.start(second.roster[0], storm).message, /30 秒/);
  second.at(30_000);
  assert.ok(second.start(second.roster[0], treasure).shared);
});
