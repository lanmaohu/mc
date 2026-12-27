import assert from 'node:assert/strict';
import test from 'node:test';
import { action, advance, createGame, readInput } from '../scripts/server/arcadeGame.js';
import { openArcade } from '../scripts/server/roomArcade.js';

const distance = (p, q) => Math.hypot(q.x - p.x, q.z - p.z);
const act = (m, p, type, target) => action(m, p, { seq: p.seq + 1, type, target });
function arena(mode, n, role = 'steve') {
  const seats = Array.from({ length: n }, (_, i) => ({ id: 'seat-' + i, role, name: '玩家' + i }));
  const m = createGame({ id: 'test-' + mode, mode, seed: 1 }, seats);
  // The surrounding lobby normally releases the simulation at countdown zero.
  m.stage = 'play';
  m.countdown = 0;
  return m;
}

function input(p, target, forward, attack = false, bow = false) {
  const yaw = Math.atan2(p.x - target.x, p.z - target.z);
  const pitch = Math.atan2((target.y ?? 0.5) - p.y - 0.65, distance(p, target));
  return readInput({ yaw, pitch, forward, attack, bow });
}

const idle = new Map();
function advanceUntil(m, time) {
  let result;
  while (!result && m.time < time) result = advance(m, idle);
  return result;
}

function walk(m, to) {
  for (let i = 0; i < 100; i++) {
    const inputs = new Map();
    for (const p of m.players) {
      if (distance(p, to) > 0.15 && p.hp > 0) inputs.set(p.id, input(p, to, 1));
    }
    if (!inputs.size) return;
    advance(m, inputs);
  }
  assert.fail('unreachable destination ' + JSON.stringify(to));
}

// Playthroughs only use ordinary movement and commands. All damage, supplies,
// construction, targeting, deaths, progression and awards come from the game.
function defend(m, max) {
  const s = m.defense;
  for (let wave = 1; wave <= max; wave++) {
    walk(m, { x: 0, z: 0 });
    walk(m, { x: s.entry.x * 4 / 19, z: s.entry.z * 4 / 19 });
    const available = m.players.filter(p => p.hp > 0);
    for (const pad of s.pads.filter(a => distance(a, available[0]) <= 3)) {
      if (!pad.tower) {
        const builder = available.find(p => p.coins >= 30 && s.pads.filter(a => a.tower?.owner === p.id).length < 3);
        if (builder) assert.ok(act(m, builder, 'tower', pad.id).ok);
      }
      const owner = available.find(p => p.id === pad.tower?.owner);
      if (owner?.coins >= 25 && pad.tower.range < 11) assert.ok(act(m, owner, 'upgrade', pad.id).ok);
    }
    for (const p of available) {
      if (p.coins >= 20 && p.sword === 20) assert.ok(act(m, p, 'sword').ok);
      if (p.coins >= 15 && p.bow === 15) assert.ok(act(m, p, 'bow').ok);
    }
    const trapper = available.find(p => p.coins >= 12);
    if (trapper) act(m, trapper, 'spikes');
    if (s.phase === 'prepare') advanceUntil(m, s.until);
    else for (const p of m.players) assert.ok(act(m, p, 'start').ok);
    const start = m.time;
    let sawBoss = false;
    while (s.phase === 'wave' && m.time < start + 120000) {
      if (s.enemies.some(e => e.kind === 'bull')) sawBoss = true;
      const inputs = new Map();
      for (const [i, p] of m.players.entries()) {
        if (p.hp <= 0 || m.time < start + i * 100 || !s.enemies.length) continue;
        const nearby = s.enemies.slice().sort((a, b) => distance(p, a) - distance(p, b));
        const target = nearby[0];
        const gap = Math.hypot(distance(p, target), p.y - target.y);
        inputs.set(p.id, input(p, target, gap < 1.65 ? -1 : 0, true, gap > 3));
      }
      advance(m, inputs);
    }
    assert.equal(sawBoss, wave === 5);
    assert.ok(s.core.hp > 0);
    assert.equal(s.phase, 'rest');
    assert.equal(s.completed, wave);
  }
  for (const p of m.players) {
    assert.equal(p.completed, max);
    assert.ok(act(m, p, 'stop').ok);
  }
  const end = advance(m, idle);
  assert.equal(end.reason, '全员收队');
}

for (let n = 1; n <= 8; n++) {
  test('siege clears the fifth-wave boss and votes to stop, party size ' + n, () => defend(arena('siege', n), 5));
}

function campaign(n) {
  const m = arena('journey', n, 'tangseng');
  const p = m.players[0];
  for (let i = 0; i < 7600 && m.journey.phase !== 'failed'; i++) advance(m, idle);
  assert.equal(m.journey.phase, 'failed');
  assert.ok(act(m, p, 'retry').ok);
  let result;
  for (let stage = 1; stage <= 7; stage++) {
    const s = m.journey;
    assert.equal(s.stage, stage);
    if (stage >= 2) {
      for (const q of m.players) assert.ok(act(m, q, 'equip', 'gold').ok);
    }
    advanceUntil(m, s.until);
    assert.equal(s.phase, 'fight');
    while (s.phase === 'fight') {
      const inputs = new Map();
      for (const q of m.players) {
        if (q.hp <= 0) continue;
        if (q.hp <= 60 && m.time >= q.skillAt) act(m, q, 'skill');
        const d = distance(q, s.boss);
        const motion = d > 2.6 ? 1 : d < 2 ? -1 : 0;
        inputs.set(q.id, input(q, s.boss, motion, true, d > 8));
      }
      result = advance(m, inputs);
    }
    assert.equal(s.boss.hp, 0);
    if (stage === 7) assert.equal(s.boss.phase, 3);
    assert.equal(s.phase, 'cleared');
    assert.equal(s.awards.length, n);
    assert.ok(m.players.every(q => q.progress.seals === stage));
    if (stage < 7) assert.ok(act(m, p, 'next').ok);
  }
  assert.ok(m.players.every(q => q.progress.skin === '取经归来'));
  assert.deepEqual(result.winners, m.players.map(q => q.id));
}

for (let n = 1; n <= 4; n++) {
  test('journey wipes, retries and clears seven chapters, party size ' + n, () => campaign(n));
}

// A synthetic peak-load fixture, separate from the unmodified playthroughs.
// Start at a late wave with all slots filled. Recycle casualties and worn traps
// before each tick so the run never becomes a quiet, finished match.
function packedGame() {
  const m = arena('siege', 8);
  const s = m.defense;
  for (const [i, p] of m.players.entries()) {
    p.coins = 200;
    for (const a of s.pads.slice(2 * i, 2 * i + 2)) {
      Object.assign(p, { x: a.x, z: a.z });
      assert.ok(act(m, p, 'tower', a.id).ok);
      assert.ok(act(m, p, 'upgrade', a.id).ok);
    }
    for (const a of s.slots.slice(3 * i, 3 * i + 3)) {
      Object.assign(p, { x: a.x, z: a.z });
      assert.ok(act(m, p, i % 2 ? 'spikes' : 'frost', a.id).ok);
    }
    Object.assign(p, { x: i % 2 ? 2 : -2, z: Math.floor(i / 2) * 2 - 3 });
  }
  Object.assign(s, { wave: 25, remaining: 60, bossPending: true });
  advanceUntil(m, s.until);
  for (let batch = 1; batch < 8; batch++) {
    s.nextBatch = m.time + 50;
    advance(m, idle);
  }
  assert.equal(s.enemies.length, 32);
  assert.equal(s.pads.filter(a => a.tower).length, 16);
  assert.equal(s.slots.filter(a => a.trap).length, 24);
  // Spread the initial pack over all four approaches.
  for (const [i, e] of s.enemies.entries()) {
    const r = 18 - Math.floor(i / 4);
    e.x = [0, r, 0, -r][i % 4];
    e.z = [r, 0, -r, 0][i % 4];
    e.next = null;
  }
  return m;
}

// Recover a checkpoint and drive simulated clients through the real room API.
// Count outgoing JSON including state envelopes, without transport framing.
function measuredRoom(t, m) {
  const clients = [];
  let clock = 1000000, frames = 0, bytes = 0;
  const game = openArcade({
    manual: true, room: { key: 'test-room', players: new Map() },
    storage: { load: () => m, save() {}, close() {} },
    detach() {}, now: () => clock,
    sendJson(socket, message) {
      const json = JSON.stringify(message);
      if (message.full) socket.snapshot = json;
      bytes += Buffer.byteLength(json);
      frames++;
    }
  });
  t.after(() => game.close());

  function connect() {
    const begin = performance.now(), before = bytes;
    for (const p of m.players) {
      const c = { arcId: p.id, joined: true, socket: { writableLength: 0 } };
      clients.push(c);
      assert.ok(game.attach(c));
    }
    for (const c of clients) game.handle(c, { op: 'sync', game: m.id });
    return { ms: +(performance.now() - begin).toFixed(3), bytes: bytes - before };
  }
  function tick() {
    clock += 50;
    game.tick();
  }
  function resume() {
    const then = m.time;
    for (let i = 0; i < 59; i++) tick();
    assert.ok(m.paused);
    tick();
    assert.equal(m.paused, false);
    assert.equal(m.time, then);
  }
  connect();
  resume();
  bytes = frames = 0;

  const heapBefore = process.memoryUsage().heapUsed;
  let peakHeap = heapBefore;
  const durations = [];
  return {
    run(control) {
      const begin = performance.now();
      for (const [j, c] of clients.entries()) {
        game.handle(c, { game: m.id, op: 'input', ...control(m.players[j], j) });
      }
      tick();
      durations.push(performance.now() - begin);
      if (durations.length % 100 === 0) peakHeap = Math.max(peakHeap, process.memoryUsage().heapUsed);
    },
    reconnect(remaining) {
      const old = clients.splice(0);
      const time = m.time, cracks = structuredClone(m.floors.cracks);
      const liveFrames = frames, liveBytes = bytes;
      for (const c of old) game.remove(c);
      for (let i = 0; i < 20; i++) tick();
      assert.equal(m.time, time);
      assert.ok(m.paused && m.players.every(p => !p.online && p.remaining === remaining));
      const metrics = connect();
      assert.ok(old.every(c => !game.owns(c)));
      assert.ok(clients.every(c => game.owns(c)));
      for (const c of clients) {
        const snapshot = JSON.parse(c.socket.snapshot).data;
        assert.equal(snapshot.me.id, c.arcId);
        assert.equal(snapshot.time, time);
        assert.deepEqual(snapshot.floors.cracks, cracks);
      }
      resume();
      assert.deepEqual(m.floors.cracks, cracks);
      assert.ok(m.players.every(p => p.online && p.remaining === remaining));
      frames = liveFrames;
      bytes = liveBytes;
      return metrics;
    },
    report(extra = {}) {
      const steps = durations.length, heapAfter = process.memoryUsage().heapUsed;
      assert.ok(frames >= steps * 4 && bytes > 0);
      durations.sort((a, b) => a - b);
      const p95 = durations[Math.ceil(steps * 0.95) - 1];
      t.diagnostic(JSON.stringify({ mode: m.mode, steps, frames, bytes, ...extra,
        bytesPerSecondPerClient: Math.round(bytes * 20 / steps / clients.length),
        p95ms: +p95.toFixed(3), maxMs: +durations.at(-1).toFixed(3), heapBefore, heapAfter, peakHeap }));
      assert.ok(p95 < 40, 'room step p95 below 40ms');
    }
  };
}

test('eight synchronized clients, 16 towers, 24 traps and 32 enemies for ten simulated minutes', t => {
  const m = packedGame(), s = m.defense;
  const initial = structuredClone(s.enemies);
  const walls = structuredClone(s.walls);
  const room = measuredRoom(t, m);
  const start = m.time, steps = 12000;
  for (let i = 0; i < steps; i++) {
    if (i % 600 === 0) s.walls = structuredClone(walls);
    for (const a of s.slots) if (a.trap.uses < 2) a.trap.uses = 8;
    for (const p of m.players) p.hp = 100;
    s.core.hp = 300;
    for (const original of initial) {
      const e = s.enemies.find(e => e.id === original.id);
      if (!e) s.enemies.push(structuredClone(original));
      else if (Math.hypot(e.x, e.z) < 1.4) Object.assign(e, original);
    }
    assert.equal(s.enemies.length, 32);
    room.run((p, j) => input(p, s.enemies[j], 0, true, true));
  }
  assert.equal(m.time - start, steps * 50);
  assert.equal(s.pads.filter(a => a.tower?.shot).length, 16);
  assert.equal(s.slots.filter(a => a.trap?.readyAt > 60000).length, 24);
  room.report();
});

// Eight uninterrupted serpentine routes, all starting at the seeded spawns.
// Each adjacent pair sweeps one quarter of a 19-by-19 floor, then reverses
// on the floor below. No manual changes to block deadlines, positions or lives.
function floorRunner(seat) {
  const row = seat % 2 ? 5 : 0;
  const turns = Array.from({ length: 5 }, (_, i) => ({ x: i % 2 ? 1 : 9, z: row + i }));
  const route = [{ x: seat % 2 ? 5 : 7, z: row }, turns[0]];
  for (let i = 1; i < turns.length; i++) {
    route.push({ x: turns[i - 1].x, z: turns[i].z }, turns[i]);
  }
  for (const point of route) {
    for (let j = 0; j < Math.floor(seat / 2); j++) [point.x, point.z] = [-point.z, point.x];
  }
  let layer = 0, next = 1;
  return p => {
    if (p.grounded && p.y < -6 * layer - 4) {
      layer++;
      route.reverse();
      next = 1;
    }
    if (next < route.length && distance(p, route[next]) < 0.01) next++;
    const a = route[next];
    return a ? input(p, a, Math.min(1, distance(p, a) / 0.275)) : readInput({});
  };
}

test('eight players collapse all three floors and simultaneously reconnect on each one', t => {
  const m = arena('floors', 8);
  const room = measuredRoom(t, m);
  const runners = m.players.map((_, j) => floorRunner(j));
  const reconnects = [];
  for (let i = 0; i < 800 && !m.result; i++) {
    if ([4000, 14000, 23000].includes(m.time)) {
      assert.ok(m.players.every(p => !p.eliminated));
      reconnects.push(room.reconnect(44000 - 1000 * reconnects.length));
    }
    room.run((p, j) => runners[j](p));
  }
  const deadlines = Object.values(m.floors.cracks);
  assert.equal(reconnects.length, 3);
  assert.ok(m.result?.draw && !m.result.abort);
  assert.ok(m.players.every(p => p.eliminated && p.touched > 110));
  assert.ok(deadlines.length >= 900 && deadlines.every(time => time <= m.time));
  assert.equal(deadlines.length, m.players.reduce((total, p) => total + p.touched, 0));
  room.report({ collapsed: deadlines.length, reconnects });
});
