import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createInvite, createRound, digBed, disconnect, lobbyAction, lobbyTick, offlineBudget,
  openRematch, pauseTick, phase, quit, reconnect, settle, storm, voteRematch,
} from '../scripts/sky/round.js';

function options(size = 1) {
  return {
    id: 'game', variant: 'classic', size,
    players: Array.from({ length: size * 2 }, (_, i) => ({
      id: String(i), team: i < size ? 'red' : 'blue',
      hp: 1, pick: 1, bag: { diamond: 100 }, secret: 'world data',
    })),
  };
}

function spawn(m, p) {
  return { x: p.team === 'red' ? -29 : 29, y: 0.5, z: Number(p.id) % 2 };
}

function kit(p) {
  p.bag = { cloud: 16 };
}

function game(size = 1) {
  const m = createRound(options(size));
  for (const p of m.players) {
    assert.equal(p.hp, 100);
    assert.equal(p.pick, 0);
    assert.equal(p.secret, undefined);
    assert.equal(p.bag, undefined);
    Object.assign(p, spawn(m, p));
    kit(p);
  }
  return m;
}

test('two-seat lobby: exact deadlines, duplicates, countdown after confirmed saves only', () => {
  const l = createInvite(options(), 0);
  assert.equal(l.deadline, 15000);
  assert.equal(lobbyAction(structuredClone(l), '1', { type: 'accept' }, 15000).ok, false);
  assert.ok(lobbyAction(l, '1', { type: 'accept' }, 14999).ok);
  assert.equal(lobbyAction(l, '1', { type: 'accept' }, 14999).ok, false);
  assert.equal(l.deadline, 44999);
  assert.equal(lobbyTick(structuredClone(l), 44999).ok, false);
  assert.equal(lobbyTick(structuredClone(l), 20000, p => p.id === '0').ok, false);
  for (const p of l.players) assert.ok(lobbyAction(l, p.id, { type: 'ready' }, 20000).ok);
  assert.equal(l.stage, 'saving');
  assert.equal(lobbyAction(structuredClone(l), null, { type: 'failed' }, 22000).ok, false);
  assert.equal(lobbyAction(l, '1', { type: 'saved' }, 22000).ok, false);
  assert.ok(lobbyAction(l, null, { type: 'saved' }, 22000).ok);
  lobbyTick(l, 26999);
  assert.equal(l.stage, 'countdown');
  lobbyTick(l, 27000);
  assert.equal(l.stage, 'start');
  assert.equal(createRound(l).size, 1);
});

test('four-seat selection, version stale after team/role/rule changes, exact team capacity', () => {
  const bad = options(2);
  bad.players[0].id = bad.players[1].id;
  assert.throws(() => createInvite(bad, 100), RangeError);
  assert.throws(() => createRound(options(3)), RangeError);
  const l = createInvite(options(2), 0);
  const act = (id, type, args) => lobbyAction(l, id, { type, ...args }, 100);
  for (const id of ['1', '2', '3']) act(id, 'accept');
  assert.equal(act('0', 'ready').ok, false);
  assert.ok(act('2', 'team', { team: 'red' }).ok);
  assert.equal(act('1', 'team', { team: 'red' }).ok, false);
  for (const id of ['1', '3']) act(id, 'team', { team: 'blue' });
  assert.ok(act('1', 'ready').ok);
  act('3', 'team', { team: null });
  assert.ok(l.players.every(p => !p.ready));
  act('3', 'team', { team: 'blue' });
  assert.equal(act('1', 'ready', { version: 1 }).ok, false);
  assert.ok(act('0', 'variant', { variant: 'magic' }).ok);
  assert.ok(act('1', 'role', { role: 'bajie' }).ok);
  assert.ok(act('0', 'ready').ok);
  act('0', 'variant', { variant: 'classic' });
  assert.equal(l.players[1].role, 'steve');
  assert.ok(l.players.every(p => !p.ready));
  for (const p of l.players) act(p.id, 'ready');
  assert.equal(l.stage, 'saving');
  assert.equal(createRound(l).players[2].team, 'red');
});

test('one bed, two concurrent attackers, continuous visible enemy target only', () => {
  const m = game(2), [a, b] = m.players;
  a.veilUntil = a.protectedUntil = 1000;
  assert.equal(digBed(m, a, 'red', 1).ok, false);
  assert.equal(digBed(m, a, 'blue', 3).alarm, 'blue');
  assert.equal(a.veilUntil + a.protectedUntil, 0);
  m.time = 2450;
  assert.equal(digBed(m, a, 'blue', 3.001).ok, false);
  assert.equal(a.dig, null);
  assert.ok(digBed(m, a, 'blue', 1).ok);
  assert.equal(digBed(m, a, null).ok, false);
  a.lastHurtAt = m.time;
  assert.equal(digBed(m, a, 'blue', 1).ok, false);
  for (m.time = 2500; m.time < 5000; m.time += 50) {
    for (const p of [a, b]) assert.ok(digBed(m, p, 'blue', m.time % 100 ? 1.2 : 2).ok);
    assert.ok(m.teams.blue.bed);
  }
  assert.equal(digBed(m, a, 'blue', 3).broken, 'blue');
  assert.equal(digBed(m, b, 'blue', 1).ok, false);
  assert.equal(b.dig, null);
  assert.ok(m.hostile);
  assert.equal(a.beds + b.beds, 1);
});

test('death locks a respawn, subsequent bed destruction and same-frame wipe yield a draw', () => {
  const m = game(), [a, b] = m.players;
  m.blocks['0,1,2'] = 'stone';
  Object.assign(a, { y: -8, skillAt: 30000, shieldUntil: 5000, channel: { id: 'heal' } });
  settle(m, spawn, kit);
  assert.equal(a.deaths, 0);
  a.y -= 0.001;
  a.lastHit = { id: b.id, at: 0 };
  a.bag.gold = 7;
  settle(m, spawn, kit);
  assert.equal(a.respawnAt, 5000);
  assert.equal(a.shieldUntil, 0);
  assert.equal(a.channel, null);
  assert.deepEqual(a.bag, { cloud: 16 });
  assert.equal(b.kills, 1);
  m.time = 500;
  digBed(m, b, 'red', 1);
  m.time = 3000;
  digBed(m, b, 'red', 1);
  m.time = 4950;
  assert.equal(settle(m, spawn, kit).result, null);
  assert.equal(a.deaths, 1);
  assert.equal(a.hp, 0);
  m.time = 5000;
  settle(m, spawn, kit);
  assert.equal(a.protectedUntil, 7000);
  assert.equal(a.hp, 100);
  assert.equal(a.skillAt, 30000);
  assert.equal(m.blocks['0,1,2'], 'stone');
  assert.equal(m.teams.red.bed, false);
  m.teams.blue.bed = false;
  a.hp = 0;
  b.y = -9;
  assert.equal(settle(m, spawn, kit).result.winner, null);
  assert.equal(a.deaths, 2);
  assert.equal(b.deaths, 1);
});

test('stage transitions are once-only, bed expiry precedes death, storm resets fractional seconds', () => {
  const m = game(), [a, b] = m.players;
  m.time = 570000;
  assert.equal(phase(m).events.length, 3);
  assert.equal(phase(m).events.length, 0);
  assert.ok(m.teams.red.bed);
  m.time = 600000;
  phase(m);
  assert.equal(m.teams.blue.bed, false);
  m.time = 720000;
  phase(m);
  b.armor = 2;
  b.shieldUntil = 730000;
  const tick = inside => {
    m.time += 50;
    storm(m, p => p === a || inside);
  };
  for (let i = 0; i < 19; i++) tick(false);
  tick(true);
  tick(false);
  assert.equal(b.hp, 100);
  for (let i = 0; i < 19; i++) tick(false);
  assert.equal(b.hp, 95);
  a.hp = 0;
  assert.equal(settle(m, spawn, kit).result.winner, 'blue');
});

test('15:00 tie-breakers in order and immutable verdict', () => {
  for (const field of ['none', 'kills', 'hp', 'out']) {
    const m = game(2), [a, b] = m.players;
    a.kills = field === 'none' ? 0 : 1;
    a.hp = field === 'hp' ? 99 : 100;
    if (field === 'out') b.out = true;
    m.time = 899950;
    assert.equal(phase(m).result, null);
    m.time = 900000;
    const expected = field === 'none' ? null : field === 'kills' ? 'red' : 'blue';
    assert.equal(phase(m).result.winner, expected);
    m.players[2].kills = 99;
    assert.equal(phase(m).result.winner, expected);
  }
});

test('pause freezes effective time, even repeated disconnects share exactly 45 seconds', () => {
  const m = game(2), [a, b] = m.players;
  b.dig = { team: 'blue', start: 0 };
  disconnect(m, a, 0);
  disconnect(m, a, 1000);
  assert.equal(b.dig, null);
  assert.ok(reconnect(m, a, 20000, false).paused);
  assert.equal(m.resumeAt, null);
  pauseTick(m, 20100);
  assert.equal(m.resumeAt, 23100);
  assert.ok(pauseTick(m, 23099).paused);
  assert.equal(pauseTick(m, 23100).paused, false);
  assert.equal(offlineBudget(a, 23100), 25000);
  disconnect(m, a, 30000);
  assert.equal(offlineBudget(a, 54999), 1);
  assert.equal(reconnect(m, a, 55000).result, null);
  assert.ok(a.left);
  assert.equal(a.leftReason, '断线超时');
  assert.equal(m.time, 0);
  assert.equal(pauseTick(m, 58000).paused, false);
  disconnect(m, a, 60000);
  assert.equal(m.paused, false);
  assert.equal(quit(m, b).winner, 'blue');
  assert.equal(openRematch(m, 60000), false);
});

test('single timeout loses, if both offline timeout aborts and remaining budget is not forfeited', () => {
  const m = game(), [a, b] = m.players;
  disconnect(m, a, 5000);
  assert.equal(pauseTick(structuredClone(m), 50000).result.winner, 'blue');
  disconnect(m, b, 6000);
  assert.equal(pauseTick(m, 49999).result, null);
  assert.equal(pauseTick(m, 50000).result.aborted, true);
  assert.equal(m.result.winner, null);
  assert.equal(b.left, false);
});

test('all votes within 15 seconds swap whole teams without sharing state or old operation ids', () => {
  const m = game(2);
  m.time = 900000;
  m.players[1].kills = 1;
  m.teams.red.upgrades.sharp = true;
  m.blocks['9,0,0'] = 'cloud';
  m.shopReceipts = { stale: true };
  phase(m);
  assert.ok(openRematch(m, 900100));
  assert.equal(openRematch(m, 915100), false);
  const expired = structuredClone(m);
  assert.equal(voteRematch(expired, '1', true, 915100, 'next'), null);
  assert.ok(expired.rematch.closed);
  for (const id of ['0', '0', '1', '3']) assert.equal(voteRematch(m, id, true, 900200, 'next'), null);
  const next = voteRematch(m, '2', true, 915099, 'next');
  assert.deepEqual(next.players.map(p => p.team), ['blue', 'blue', 'red', 'red']);
  assert.deepEqual(next.blocks, {});
  assert.deepEqual(next.teams.red.upgrades, {});
  assert.equal(next.shopReceipts, undefined);
  assert.equal(next.players[1].kills, 0);
  assert.equal(next.time, 0);
  assert.equal(voteRematch(m, '2', true, 915099, 'again'), null);
});
