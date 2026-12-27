import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ArcadeStore, results } from '../scripts/server/arcadeStore.js';
import { openArcade } from '../scripts/server/roomArcade.js';

const KEY = 'lobby-test';

function fixture(t, count = 0) {
  const dir = mkdtempSync(join(tmpdir(), 'arcade-lobbies-'));
  const db = new ArcadeStore(dir);
  const room = { key: KEY, players: new Map(), profiles: new Map() };
  let now = Date.parse('2026-01-15T15:59:59Z'); // One second before Beijing midnight.
  t.mock.method(Date, 'now', () => now);
  const server = openArcade({
    room, storage: db, manual: true, now: () => now, saveRoom: () => true,
    sendJson: (socket, msg) => socket.push(structuredClone(msg)),
    detach: c => room.players.delete(c.id), allow: c => c.joined && c.hp > 0,
  });
  t.after(() => {
    server.close();
    rmSync(dir, { force: true, recursive: true });
  });
  const clients = Array.from({ length: count }, (_, id) => {
    const user = { owner: 'owner-' + id, role: 'steve' };
    const c = {
      id, joined: true, socket: [], hp: 95, name: '玩家' + id,
      grant: { user }, saveSession: { profileKey: user.owner },
    };
    room.players.set(id, c);
    room.profiles.set(user.owner, { updatedAt: now });
    server.identify(c);
    return c;
  });
  const send = (i, op, args = {}) => server.handle(clients[i], { op, ...args });
  const last = (i, what) => clients[i].socket.findLast(msg => msg.what === what);
  const table = () => last(0, 'lobby').table;
  const create = (mode, n, size = 1) => send(0, 'create', {
    mode, size, variant: 'magic', others: clients.slice(1, n).map(c => c.arcId),
  });
  const advance = ms => { now += ms; server.tick(); };
  return { db, server, clients, send, last, table, create, advance };
}

test('C1 rejects wrong counts, a duplicate invitee, busy seats and invalid team sizes with feedback', t => {
  const { create, clients, server, last, send } = fixture(t, 9);
  for (const args of [
    ['bed', 1], ['bed', 3, 1.5], ['bed', 2, 2], ['bed', 4, 1],
    ['floors', 1], ['journey', 5], ['siege', 9], ['island', 9], ['race', 9],
  ]) {
    const previous = last(0, 'notice');
    create(...args);
    assert.equal(server.active, false, String(args));
    assert.notEqual(last(0, 'notice'), previous, String(args));
  }
  send(0, 'create', { mode: 'floors', others: [clients[1].arcId, clients[1].arcId] });
  assert.equal(server.active, false);
  clients[1].hp = 0;
  create('bed', 2);
  assert.equal(server.active, false);
});

test('L2 guest rejection and both invitation deadlines free the table, stale accepts cannot join', t => {
  const { create, server, table, send, advance, last } = fixture(t, 3);
  create('bed', 2);
  const old = table().id;
  send(2, 'create', { mode: 'island', others: [] });
  assert.ok(last(2, 'notice'));
  send(1, 'cancel', { game: old });
  assert.ok(last(0, 'cancel'));
  assert.equal(server.active, false);
  create('bed', 2);
  send(1, 'accept', { game: old });
  assert.equal(table().phase, 'invite');
  advance(14999);
  assert.ok(server.active);
  advance(1);
  assert.equal(server.active, false);
  create('bed', 2);
  const game = table().id;
  advance(14000);
  send(1, 'accept', { game });
  assert.equal(table().phase, 'ready');
  send(0, 'ready', { game });
  advance(29999);
  assert.ok(server.active);
  advance(1);
  assert.equal(server.active, false);
  assert.equal(last(0, 'save'), undefined);
});

test('L3 2v2 swap and role change reset all ready flags, final roster waits for four saves', t => {
  const { create, server, clients, table, send } = fixture(t, 4);
  create('bed', 4, 2);
  const game = table().id;
  for (const i of [1, 2, 3]) send(i, 'accept', { game });
  for (const i of [0, 2, 3]) send(i, 'ready', { game });
  send(1, 'swap', { game, target: clients[2].arcId });
  assert.deepEqual(table().players.map(q => q.team), ['red', 'red', 'blue', 'blue']);
  assert.ok(table().players.every(q => !q.ready));
  send(0, 'ready', { game });
  send(2, 'role', { game, role: 'wukong' });
  assert.ok(table().players.every(q => !q.ready));
  for (const i of [0, 1, 2, 3]) send(i, 'ready', { game });
  assert.equal(table().phase, 'saving');
  for (const c of clients) {
    assert.equal(server.match, null);
    server.saved(c, game, true);
  }
  assert.equal(server.match.countdown, 5000);
  assert.equal(server.match.players[2].role, 'wukong');
  assert.deepEqual(server.match.players.map(q => q.team), ['red', 'red', 'blue', 'blue']);
});

// Exercise the server report builder and its actual SQLite settlement ledger.
function record(db, id, names, options = {}) {
  const { result = { winner: 'red' }, stats = [], ...fields } = options;
  const m = {
    mode: 'bed', size: 1, variant: 'classic', time: 60000, hostile: true, ...fields, id, result,
    players: names.map((name, i) => ({
      id: 'seat-' + name, name, team: i % 2 ? 'blue' : 'red', ...stats[i],
    })),
  };
  m.reports = results(m, result);
  db.atomic(() => db.record(KEY, m));
  return m.reports;
}

test('R1 three eligible games per opponent group per Beijing day, independent of side or retries', t => {
  const { db, advance } = fixture(t);
  const pair = ['A', 'B'];
  for (const [n, args] of [{ time: 59999 }, { hostile: false }, { stats: [{ left: true }] }].entries()) {
    assert.ok(record(db, 'skip' + n, pair, args)[0].ignore);
  }
  record(db, 'abort', pair, { result: { abort: true } });
  record(db, 'one', pair);
  record(db, 'one', pair);
  record(db, 'two', ['B', 'A'], { result: { winner: 'blue' } });
  record(db, 'three', pair, { hostile: false, stats: [{ beds: 1 }] });
  const stats = () => db.stats(KEY, 'seat-A');
  const mine = () => stats().boards['bed-1-classic'].find(q => q.self);
  assert.deepEqual([mine().score, mine().extra], [3, 1]);
  assert.ok(record(db, 'over', pair)[0].ignore);
  assert.ok(stats().recent[0].winner && stats().recent[0].ignore);
  assert.equal(mine().score, 3);
  record(db, 'different', ['A', 'C']);
  assert.equal(mine().score, 4);
  advance(1000);
  assert.equal(record(db, 'new-day', pair)[0].ignore, undefined);
  assert.equal(mine().score, 5);
  for (let i = 0; i < 12; i++) record(db, 'next' + i, pair, { time: 10 });
  assert.deepEqual(stats().recent.map(r => r.game), Array.from({ length: 10 }, (_, i) => 'next' + (11 - i)));
  assert.equal(mine().score, 5);
  assert.deepEqual(db.stats(KEY, 'seat-C').recent.map(r => r.game), ['different']);
});

test('R1 bed wins then beds, tied scores stay in first-achieved order after a scoreless loss', t => {
  const { db, advance } = fixture(t);
  record(db, 'first', ['B', 'D']);
  advance(5);
  record(db, 'second', ['A', 'D']);
  advance(5);
  record(db, 'third', ['C', 'D'], { stats: [{ beds: 1 }] });
  assert.equal(db.stats(KEY, 'seat-C').boards['bed-1-classic'][0].name, 'C');
  advance(5);
  record(db, 'loss', ['C', 'B']);
  const rows = db.stats(KEY, 'seat-A').boards['bed-1-classic'];
  assert.deepEqual(rows.map(r => [r.name, r.pos]), [['C', 1], ['B', 2], ['A', 2], ['D', 4]]);
});

test('R1 race uses fastest valid time, only top ten plus self, no account IDs or private fields', t => {
  const { db } = fixture(t);
  const race = (id, n, finish, practice = false) => record(db, id, [n], {
    mode: 'race', course: 2, stats: [{ race: { finish, practice } }],
  });
  for (let n = 0; n < 12; n++) race('race' + n, String(n), 1000 + n);
  race('slower', '0', 2000);
  race('faster', '1', 990);
  race('practice', '11', 980, true);
  const rows = db.stats(KEY, 'seat-11').boards['race-2-1'];
  assert.equal(rows.length, 11);
  assert.deepEqual(rows.slice(0, 2).map(r => r.score), [990, 1000]);
  assert.ok(rows.at(-1).self);
  assert.equal(rows.at(-1).pos, 12);
  assert.deepEqual(Object.keys(rows[0]).sort(), ['extra', 'name', 'pos', 'score', 'self']);
  assert.equal(Object.keys(db.stats('different-room', 'visitor').boards).length, 0);
});

test('R1 separate bed formats, floors activity threshold and secondary time, co-op personal bests', t => {
  const { db } = fixture(t);
  for (const size of [1, 2]) for (const variant of ['classic', 'magic']) {
    record(db, size + variant, size === 1 ? ['A', 'B'] : ['A', 'B', 'C', 'D'], { variant, size });
  }
  const floor = (id, time, touched) => record(db, id, ['A', 'B'], {
    mode: 'floors', time, stats: [{ touched: 5 }, { touched, eliminatedAt: 25000 }], result: { winners: ['seat-A'] },
  });
  assert.ok(floor('short', 29999, 5)[0].ignore);
  assert.ok(floor('idle', 30000, 4)[0].ignore);
  floor('valid', 30000, 5);
  for (const completed of [7, 2]) {
    record(db, 'wave' + completed, ['A'], { mode: 'siege', stats: [{ completed }] });
    record(db, 'stage' + completed, ['A'], { mode: 'journey', stats: [{ progress: { cleared: Array(completed) } }] });
  }
  const { boards } = db.stats(KEY, 'seat-A');
  assert.equal(Object.keys(boards).filter(k => k.startsWith('bed-')).length, 4);
  assert.deepEqual(boards.floors.map(q => [q.score, q.extra]), [[1, 30000], [0, 25000]]);
  assert.equal(boards['siege-1'][0].score, 7);
  assert.equal(boards['journey-1'][0].score, 7);
});
