import assert from 'node:assert/strict';
import test from 'node:test';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { COURSES } from '../scripts/arcade/races.js';
import { openArcade } from '../scripts/server/roomArcade.js';
import { ArcadeStore } from '../scripts/server/arcadeStore.js';

const MODES = ['bed', 'siege', 'island', 'floors', 'race', 'journey'];
const KEY = 'isolated-room';
const owner = i => 'local-test-owner-' + i;

function fixture(t) {
  const source = mkdtempSync(join(tmpdir(), 'arcade-recovery-'));
  const room = { key: KEY, players: new Map(), profiles: new Map() };
  for (let i = 0; i < 4; i++) {
    room.profiles.set(owner(i), {
      updatedAt: 123400 + i, position: { x: 45 + i, y: 12, z: -14 },
      inventory: { gold: 901 + i, stone: 440 }, health: 32 + i, score: i + 6,
    });
  }
  const world = JSON.stringify([...room.profiles]);
  const f = { now: 100000, dir: source, source, room, world, clients: [], nextId: 1 };
  f.open = () => {
    room.players.clear();
    f.clients = [];
    f.db = new ArcadeStore(f.dir);
    f.server = openArcade({
      room, storage: f.db, manual: true, now: () => f.now,
      allow: c => c.joined && !c.inGame && !c.arcReturning && c.hp > 0,
      detach: c => room.players.delete(c.id),
      sendJson: (socket, message) => socket.messages.push(JSON.parse(JSON.stringify(message))),
      saveRoom: r => {
        writeFileSync(join(f.dir, 'room.json'), JSON.stringify([...r.profiles]));
        return true;
      },
    });
  };
  f.shutdown = () => {
    f.server?.close();
    f.server = null;
  };
  f.restart = () => {
    f.shutdown(); // Simulate a crash from the last commit, never call flush.
    f.now += 90000;
    f.open();
  };
  t.after(() => {
    f.shutdown();
    rmSync(source, { recursive: true, force: true });
  });
  f.open();
  return f;
}

function latest(c, what) {
  return c.socket.messages.findLast(message => message.what === what);
}

function send(f, c, op, args = {}) {
  f.server.handle(c, { op, game: f.server.match?.id, ...args });
}

function connect(f, i) {
  const c = {
    id: f.nextId++, joined: true, displayName: '测试玩家' + i, hp: 70,
    grant: { user: { owner: owner(i), role: 'shaseng' } },
    saveSession: { profileKey: owner(i) },
    socket: { messages: [], writableLength: 0, end() { this.ended = true; } },
  };
  f.clients[i] = c;
  f.room.players.set(c.id, c);
  c.entry = f.server.identify(c);
  if (c.entry.resume) {
    assert.ok(f.server.attach(c));
    assert.ok(latest(c, 'state').full);
    send(f, c, 'sync');
  } else if (c.entry.restore) f.server.restored(c);
  return c;
}

function step(f, ms, quantum = 250) {
  while (ms > 0) {
    const chunk = Math.min(ms, quantum);
    f.now += chunk;
    f.server.tick();
    ms -= chunk;
  }
}

function enter(f, mode, count = 2) {
  const cs = Array.from({ length: count }, (_, i) => {
    const current = f.clients[i];
    const c = current && !current.socket.ended ? current : connect(f, i);
    assert.ok(!c.entry.resume);
    return c;
  });
  send(f, cs[0], 'create', {
    mode, variant: 'magic', size: mode === 'bed' ? count / 2 : 1,
    others: cs.slice(1).map(c => c.arcId),
  });
  const { id: game } = latest(cs[0], 'lobby').table;
  for (const c of cs.slice(1)) send(f, c, 'accept', { game });
  for (const c of cs) send(f, c, 'ready', { game });
  for (const c of cs) {
    assert.equal(latest(c, 'save').game, game);
    assert.equal(f.server.match, null);
    f.server.saved(c, game, true);
  }
  assert.equal(f.server.match.stage, 'countdown');
  for (const c of cs) {
    assert.ok(latest(c, 'state').full);
    assert.ok(f.server.blocks(c.grant.user.owner));
    send(f, c, 'sync');
  }
  step(f, mode === 'race' ? 3000 : 5000);
  assert.equal(f.server.match.stage, 'play');
  assert.equal(f.server.match.time, 0);
  return cs;
}

function leave(f) {
  for (const c of f.clients) if (f.server.owns(c)) send(f, c, 'exit');
  step(f, 50);
  assert.equal(f.server.match, null);
  assert.equal(f.server.active, false);
  assert.equal(f.db.load(KEY), null);
  assert.equal(JSON.stringify([...f.room.profiles]), f.world);
  assert.equal(readFileSync(join(f.dir, 'room.json'), 'utf8'), f.world);
  for (const [i, c] of f.clients.entries()) {
    assert.ok(c.socket.ended && latest(c, 'return'));
    assert.ok(f.server.blocks(owner(i)));
    const back = connect(f, i);
    assert.ok(!back.entry.resume && back.entry.restore);
    assert.equal(f.server.blocks(owner(i)), false);
  }
}

function perform(f, c, action, item, seq = 1) {
  send(f, c, 'action', { seq, action, item });
  const ack = latest(c, 'ack');
  assert.equal(ack?.seq, seq, action);
  assert.ok(ack.ok, ack.message);
}

// The first game uses real controls to leave charged/changed state behind.
// The second must start with only its own stats and an empty operation log.
function playBriefly(f, mode, c) {
  const p = f.server.match.players[0];
  switch (mode) {
    case 'bed':
      perform(f, c, 'skill');
      assert.equal(p.shieldUntil, 5000);
      break;
    case 'siege':
      perform(f, c, 'sword');
      assert.equal(p.sword, 30);
      break;
    case 'island':
      perform(f, c, 'take', 'water');
      assert.equal(f.db.island(c.arcId).bags[c.arcId].water, 1);
      break;
    case 'floors':
      send(f, c, 'input', { jump: true });
      step(f, 50);
      send(f, c, 'input', { jump: true });
      step(f, 50);
      assert.equal(p.jumps, 2);
      break;
    case 'race':
      perform(f, c, 'reset');
      break;
    case 'journey':
      step(f, 15000);
      perform(f, c, 'skill');
      assert.ok(p.shieldUntil > 15000);
      break;
  }
  send(f, c, 'input', { forward: 1, jump: true, attack: true });
  step(f, 100);
}

function checkFresh(m, c) {
  const p = m.players[0];
  assert.equal(m.time, 0);
  assert.deepEqual(m.shots, []);
  assert.equal(p.seq, 0);
  assert.equal(p.hp, 100);
  assert.equal(p.vy, 0);
  assert.equal(p.skillAt ?? 0, 0);
  assert.equal(p.shieldUntil ?? 0, 0);
  assert.equal(p.doubleUntil ?? 0, 0);
  assert.equal(p.protectedUntil ?? 0, 0);
  assert.equal(p.channel ?? null, null);
  assert.deepEqual(p.receipts, []);
  const marker = { bed: 'teams', siege: 'defense', island: 'island', floors: 'floors', race: 'race', journey: 'journey' };
  for (const mode of MODES) assert.equal(!!m[marker[mode]], mode === m.mode);
  if (m.mode !== 'bed') assert.equal(p.bag, undefined);
  if (m.mode !== 'siege') assert.equal(p.coins, undefined);
  if (m.mode !== 'floors') assert.equal(p.jumps, undefined);
  if (m.mode !== 'race') assert.equal(p.race, undefined);
  if (m.mode !== 'journey') assert.equal(p.revives, undefined);
  const data = c.socket.messages.find(message => message.what === 'state' && message.full).data;
  assert.equal(data.id, m.id);
  assert.equal(data.me.hp, 100);
  assert.equal(data.me.receipts, undefined);
  assert.equal(data.me.bag?.gold ?? 0, 0);
  assert.ok(!JSON.stringify(data).includes(owner(0)));
  switch (m.mode) {
    case 'bed':
      assert.equal(p.bag.cloud, 16);
      assert.equal(p.bag.iron, 0);
      assert.deepEqual(m.blocks, {});
      break;
    case 'siege':
      assert.equal(p.coins, 40);
      assert.equal(p.sword, 20);
      break;
    case 'island':
      assert.equal(data.me.bag.water, 0);
      assert.equal(data.island.chest.water, 1);
      break;
    case 'floors': assert.equal(p.jumps, 3); break;
    case 'race': assert.equal(p.race.flag, 0); break;
    case 'journey': assert.equal(p.revives, 2); break;
  }
}

for (const from of MODES) {
  for (const to of MODES) {
    if (from === to) continue;
    test('C3 switch ' + from + ' to ' + to + ' via lobby and world rejoin', t => {
      const f = fixture(t);
      const [first] = enter(f, from);
      const prior = f.server.match.id;
      playBriefly(f, from, first);
      leave(f);
      const [next] = enter(f, to);
      assert.notEqual(f.server.match.id, prior);
      assert.equal(first.arcId, next.arcId);
      send(f, first, 'exit');
      send(f, next, 'action', { game: prior, seq: 55, action: 'skill' });
      send(f, next, 'exit', { game: prior });
      checkFresh(f.server.match, next);
      step(f, 50);
      assert.equal(f.server.match.players[0].vy, 0);
      leave(f);
      assert.equal(f.db.stats(KEY, first.arcId).recent.length, 2);
    });
  }
}

test('C3 a real finish and its split times survive journey entry, return and restart', t => {
  const f = fixture(t);
  const [runner] = enter(f, 'race', 1);
  const m = f.server.match, p = m.players[0];
  // First course. Jump from each platform towards the centre of the next.
  for (const target of COURSES[0].platforms.slice(1)) {
    for (let i = 0; i < 25 && !p.race.done; i++) {
      const dx = target.x + 0.02 - p.x;
      const dz = target.z - p.z;
      const distance = Math.hypot(dx, dz);
      if (distance < 1e-5 && p.grounded) break;
      send(f, runner, 'input', {
        yaw: Math.atan2(-dx, -dz), forward: Math.min(1, distance / 0.275), jump: i === 0,
      });
      step(f, 50);
    }
    assert.ok(p.x >= target.x, 'missed landing at ' + target.x);
  }
  assert.ok(p.race.done && p.race.finish > 0);
  assert.equal(p.race.splits.length, 3);
  const best = { finish: p.race.finish, splits: [...p.race.splits] };
  assert.deepEqual(f.db.seat(KEY, owner(0)).progress.best[0], best);
  leave(f);
  enter(f, 'journey', 1);
  leave(f);
  f.restart();
  enter(f, 'race', 1);
  assert.deepEqual(f.server.match.players[0].bestSplits, best.splits);
  assert.deepEqual(f.db.seat(KEY, owner(0)).progress.best[0], best);
});
function walk(f, c, x, z) {
  const p = f.server.match.players.find(player => player.id === c.arcId);
  for (let steps = 0; steps < 80; steps++) {
    const dx = x - p.x, dz = z - p.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.0001) {
      send(f, c, 'input', { forward: 0, yaw: p.yaw });
      return;
    }
    send(f, c, 'input', { forward: Math.min(1, d / 0.275), yaw: Math.atan2(-dx, -dz) });
    step(f, 50);
  }
  assert.fail('could not reach merchant or forge');
}

function approachShop(f, c) {
  walk(f, c, -29, 4);
  walk(f, c, -25, 4);
  step(f, 4000 - f.server.match.time);
  walk(f, c, -25, -4);
  f.server.flush();
  const p = f.db.load(KEY).players[0];
  assert.deepEqual([p.bag.iron, p.bag.cloud, p.seq], [4, 16, 0]);
}

function failNextWrite(f) {
  // Reject the final statement in ArcadeStore.save. Earlier writes in the
  // same SQLite transaction must roll back, including the report and award.
  f.db.db.exec("CREATE TEMP TRIGGER fault BEFORE INSERT ON live BEGIN SELECT RAISE(ABORT,'test write refused'); END;");
  return () => f.db.db.exec('DROP TRIGGER fault');
}

test('C4 failing purchase commits neither debit nor receipt, lost ack after retry survives device and two restarts', t => {
  const f = fixture(t);
  const [first] = enter(f, 'bed');
  approachShop(f, first);
  const packet = { seq: 1, action: 'buy', item: 'cloud' };
  const saved = f.db.load(KEY);
  const allowWrites = failNextWrite(f);
  send(f, first, 'action', packet);
  assert.match(latest(first, 'hold').message, /暂停/);
  assert.equal(latest(first, 'ack'), undefined);
  assert.deepEqual(f.db.load(KEY), saved);
  assert.equal(f.server.match.players[0].bag.cloud, 16);
  allowWrites();
  step(f, 1499);
  assert.equal(f.server.match.time, saved.time);
  step(f, 1);
  assert.ok(latest(first, 'state').full);
  // Drop the successful acknowledgement. Inspect durable state instead.
  send(f, first, 'action', packet);
  const committed = f.db.load(KEY);
  assert.deepEqual([committed.players[0].bag.iron, committed.players[0].bag.cloud], [0, 32]);
  const replacement = connect(f, 0);
  assert.ok(first.socket.ended);
  f.server.remove(first);
  send(f, first, 'exit');
  assert.ok(f.server.owns(replacement));
  perform(f, replacement, 'buy', 'cloud');
  f.restart();
  connect(f, 0);
  step(f, 15000);
  assert.equal(f.server.match.time, saved.time);
  f.restart();
  const a = connect(f, 0);
  connect(f, 1);
  step(f, 3000);
  assert.equal(f.server.match.time, saved.time);
  assert.equal(f.server.match.paused, false);
  for (let i = 0; i < 5; i++) perform(f, a, 'buy', 'cloud');
  const p = f.db.load(KEY).players[0];
  assert.deepEqual([p.bag.iron, p.bag.cloud, p.seq], [0, 32, 1]);
  assert.equal(p.remaining, 45000);
  leave(f);
});

test('C4 failing settlement rolls back award ledger and reports, retried finish is durable exactly once', t => {
  const f = fixture(t);
  const [a, b] = enter(f, 'bed');
  const allowWrites = failNextWrite(f);
  send(f, a, 'exit');
  assert.ok(latest(a, 'hold'));
  assert.equal(f.db.stats(KEY, b.arcId).recent.length, 0);
  assert.equal(f.db.db.prepare('SELECT count(*) AS n FROM final').get().n, 0);
  assert.equal(f.db.load(KEY).stage, 'play');
  assert.equal(f.server.match.players[0].left, false);
  allowWrites();
  step(f, 1500);
  send(f, a, 'exit');
  const finished = f.db.load(KEY);
  assert.equal(finished.stage, 'result');
  f.db.save(KEY, finished, { finish: true });
  f.restart();
  f.restart();
  assert.equal(f.server.match, null);
  assert.equal(f.db.db.prepare('SELECT count(*) AS n FROM final').get().n, 1);
  for (const c of [a, b]) {
    const { recent, boards } = f.db.stats(KEY, c.arcId);
    assert.equal(recent.length, 1);
    assert.equal(recent[0].game, finished.id);
    assert.equal(Object.keys(boards).length, 0);
  }
});

test('D2 cumulative 20s + 25s offline in 2v2 removes only the timed-out member', t => {
  const f = fixture(t);
  const [a] = enter(f, 'bed', 4);
  send(f, a, 'input', { forward: 1, attack: true });
  f.server.remove(a);
  step(f, 20000);
  assert.equal(f.server.match.players[0].remaining, 25000);
  const replacement = connect(f, 0);
  step(f, 3000);
  const m = f.server.match;
  assert.equal(m.paused, false);
  assert.equal(m.time, 0);
  f.server.remove(replacement);
  step(f, 24950);
  assert.equal(m.players[0].remaining, 50);
  step(f, 50);
  assert.ok(m.players[0].left && m.players[0].out);
  assert.equal(m.players[2].left, false);
  assert.equal(m.result, null);
  assert.equal(m.time, 0);
  step(f, 3100, 50);
  assert.equal(m.paused, false);
  assert.ok(m.time > 0);
});

for (const mode of ['bed', 'floors', 'siege', 'journey']) {
  test('D3 ' + mode + ' incomplete restart aborts at 45s, no forfeits or ranking', t => {
    const f = fixture(t);
    const [before, missing] = enter(f, mode);
    step(f, 250);
    f.server.flush();
    const checkpoint = f.db.load(KEY);
    f.restart();
    const after = connect(f, 0);
    assert.equal(before.arcId, after.arcId);
    assert.ok(after.entry.resume);
    step(f, 44950);
    assert.equal(f.server.match.time, checkpoint.time);
    assert.equal(f.server.match.stage, 'play');
    step(f, 50);
    const m = f.server.match;
    assert.equal(m.stage, 'result');
    assert.ok(m.result.abort);
    assert.ok(m.players.every(p => !p.left && p.remaining === 45000));
    for (const c of [before, missing]) {
      const { recent, boards } = f.db.stats(KEY, c.arcId);
      assert.equal(recent.length, 1);
      assert.equal(recent[0].label, '已中止');
      assert.equal(Object.keys(boards).length, 0);
    }
    step(f, 15000);
    assert.equal(f.server.match, null);
    assert.ok(after.socket.ended);
    assert.ok(connect(f, 1).entry.restore);
  });
}

test('C4 island restart reopens its own durable backpack, never a live game', t => {
  const f = fixture(t);
  const [first] = enter(f, 'island');
  perform(f, first, 'take', 'water');
  f.restart();
  assert.equal(f.server.match, null);
  const [second] = enter(f, 'island');
  assert.equal(second.arcId, first.arcId);
  assert.equal(f.server.match.island.chest.water, 0);
  assert.equal(f.server.match.island.bags[first.arcId].water, 1);
  perform(f, second, 'store', 'water');
  assert.equal(f.db.island(first.arcId).chest.water, 1);
});

for (const type of ['version', 'json', 'checksum']) {
  test('D3 ' + type + ' snapshot corruption quarantines data and preserves the return guard', t => {
    const f = fixture(t);
    enter(f, 'bed');
    if (type === 'checksum') {
      const row = f.db.db.prepare('SELECT payload FROM live').get();
      const envelope = JSON.parse(row.payload);
      const data = JSON.parse(envelope.data);
      data.players[0].bag.cloud++;
      envelope.data = JSON.stringify(data);
      f.db.db.prepare('UPDATE live SET payload=?').run(JSON.stringify(envelope));
    } else f.db.db.exec(type === 'version' ? 'UPDATE live SET version=1000' : "UPDATE live SET payload='broken'");
    f.restart();
    assert.equal(f.server.match, null);
    assert.equal(f.db.db.prepare('SELECT count(*) AS n FROM quarantine').get().n, 1);
    for (const i of [0, 1]) {
      assert.ok(f.server.blocks(owner(i)));
      const c = connect(f, i);
      assert.ok(c.entry.restore && !c.entry.resume);
      assert.equal(f.db.stats(KEY, c.arcId).recent.length, 0);
    }
    assert.equal(JSON.stringify([...f.room.profiles]), f.world);
  });
}

function files(dir) {
  const names = readdirSync(dir, { recursive: true, withFileTypes: true }).filter(file => file.isFile());
  return Object.fromEntries(names.map(file => {
    const name = join(file.parentPath, file.name);
    return [name.slice(dir.length + 1), readFileSync(name)];
  }));
}

test('C6 restore an isolated cold copy of the test world, live game, offline island and personal reports', t => {
  const f = fixture(t);
  const [islander] = enter(f, 'island');
  perform(f, islander, 'take', 'water');
  leave(f);
  const [a] = enter(f, 'bed');
  approachShop(f, a);
  perform(f, a, 'buy', 'cloud');
  const baseline = {
    game: f.db.load(KEY),
    history: f.db.stats(KEY, a.arcId),
    island: f.db.island(a.arcId),
  };
  f.shutdown();
  // Always restore to another throwaway directory. Never mutate the source.
  const container = mkdtempSync(join(tmpdir(), 'arcade-restore-'));
  t.after(() => rmSync(container, { recursive: true, force: true }));
  const backup = join(container, 'cold');
  const restored = join(container, 'restored');
  const initial = files(f.source);
  assert.ok(initial['.arcade/arcade.sqlite']);
  assert.ok(initial['room.json']);
  cpSync(f.source, backup, { recursive: true });
  cpSync(backup, restored, { recursive: true });
  assert.deepEqual(files(backup), initial);
  assert.deepEqual(files(restored), initial);
  f.dir = restored;
  f.room.profiles = new Map(JSON.parse(readFileSync(join(restored, 'room.json'), 'utf8')));
  f.open();
  assert.equal(f.db.db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.deepEqual(f.db.load(KEY), baseline.game);
  assert.deepEqual(f.db.stats(KEY, a.arcId), baseline.history);
  assert.deepEqual(f.db.island(a.arcId), baseline.island);
  const attached = connect(f, 0);
  connect(f, 1);
  step(f, 3000);
  assert.equal(f.server.match.id, baseline.game.id);
  assert.equal(f.server.match.time, baseline.game.time);
  perform(f, attached, 'buy', 'cloud');
  assert.equal(f.server.match.players[0].bag.cloud, 32);
  leave(f);
  assert.equal(f.db.stats(KEY, a.arcId).recent.length, 2);
  assert.deepEqual(files(backup), initial);
  assert.deepEqual(files(f.source), initial);
});
