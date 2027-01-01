// Run explicitly with Node 22.13+. No remote URL, account, data path or credential input.
import assert from 'node:assert/strict';
import { createHistogram } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { blockCache } from '../scripts/server/roomBlocks.js';
import { createLab, fillRoom, friend, onDisk, pickup } from '../tests/helpers/guestOnline.js';

function setting(name, defaultValue, min, max) {
  const value = Number(process.env[name] ?? defaultValue);
  assert.ok(Number.isSafeInteger(value) && value >= min && value <= max, name + ' must be ' + min + '..' + max);
  return value;
}

const rooms = setting('GUEST_LOAD_ROOMS', 2, 2, 12);
const seconds = setting('GUEST_LOAD_SECONDS', 900, 1, 86400);
const lab = createLab();
const metrics = {
  rooms, seconds, smoke: seconds < 900, target: rooms * 8,
  attempt: 0, join: 0, ninthRejected: 0, reconnects: 0, returns: 0,
  rounds: 0, movements: 0, pickups: 0, maxProfileAckGapMs: 0, maxObservedSaveGapMs: 0, checkedWorlds: 0,
  oversizeReports: 0, crossRoomEdits: 0, cleanLeaves: 0, activeMs: 0
};
const latency = {};
function sample(name, ms) {
  // Fixed-size histograms in microseconds, independent of test duration.
  (latency[name] ??= createHistogram()).record(Math.max(1, Math.round(ms * 1000)));
}
function summarize(histogram) {
  const h = histogram;
  return { n: h.count, p50: h.percentile(50) / 1000, p95: h.percentile(95) / 1000,
    p99: h.percentile(99) / 1000, max: h.max / 1000 };
}

const groups = [];
let phase = 'start', started, failure, interrupted = false;
const interrupt = () => { interrupted = true; };
process.once('SIGINT', interrupt);
process.once('SIGTERM', interrupt);
async function prepare(index) {
  const { peers, token } = await fillRoom(lab, key => metrics[key]++);
  const group = { peers, token, index, x: 160 + index * 32, room: peers[0].game.room,
    expected: peers.map(() => ({})) };
  for (const p of peers) {
    p.observe = m => {
      if (m.type === 'private_party' && (m.party ?? m).count > 8) metrics.oversizeReports++;
      if (m.type === 'block_change' && m.fromId && (m.x < group.x || m.x >= group.x + 8))
        metrics.crossRoomEdits++;
    };
  }
  return group;
}

async function save(group, seat) {
  const peer = group.peers[seat], entry = group.expected[seat];
  const iron = (group.index + 1) * 1000 + seat * 100 + metrics.rounds % 97;
  const before = performance.now();
  const ack = await peer.save(iron);
  const now = performance.now();
  sample('profileAck', now - before);
  if (entry.lastAck !== undefined)
    metrics.maxProfileAckGapMs = Math.max(metrics.maxProfileAckGapMs, Math.ceil(now - entry.lastAck));
  assert.ok(ack.savedAt >= (entry.savedAt ?? 0), 'save timestamp regressed');
  Object.assign(entry, { iron, lastAck: now, savedAt: ack.savedAt });
}

async function play(group) {
  const { peers, x, expected } = group;
  const round = metrics.rounds;
  // A distinct strip per room and a fixed cell per seat prevent unbounded world growth.
  await Promise.all(peers.map(async (p, i) => {
    p.move({ x: x + i, y: 26, z: 161 + (round % 3) / 10 });
    metrics.movements++;
    const cell = { x: x + i, y: 25, z: 160, blockId: round % 2 ? 0 : 3 };
    const { broadcastMs, commitMs } = await p.edit(cell, peers[(i + 1) % 8]);
    sample('broadcast', broadcastMs);
    sample('blockAck', commitMs);
    expected[i].cell = cell;
  }));
  if (round % 30 === 0) {
    const i = (round / 30) % 8;
    await pickup(peers[i], peers[0], { x: x + i, y: 25, z: 163 });
    metrics.pickups++;
    expected[i].collected = (expected[i].collected ?? 0) + 1;
  }
  if (round % 3 === 0) await Promise.all(peers.map((_, i) => save(group, i)));
  verify(group);
}

function verify(group) {
  const world = lab.read(group.room);
  assert.equal(Object.keys(world.profiles).length, 8, 'unexpected profile count');
  assert.ok(world.savedAt > 0 && world.savedAt >= (group.lastSave ?? 0));
  if (group.lastSave) metrics.maxObservedSaveGapMs = Math.max(metrics.maxObservedSaveGapMs, world.savedAt - group.lastSave);
  group.lastSave = world.savedAt;
  for (const [i, expected] of group.expected.entries()) {
    assert.ok(onDisk(world, expected.cell), 'confirmed edit missing');
    const profile = world.profiles[group.peers[i].game.owner];
    assert.equal(profile.inventory.iron, expected.iron, 'confirmed inventory changed');
    if (expected.collected) {
      assert.equal(profile.doorCollected, expected.collected, 'pickup settlement mismatch');
      assert.equal(profile.inventory.door, 1);
    }
  }
  assert.ok(world.blocks.every(([x, y, z]) => y !== 25 || z !== 160 ||
    !groups.some(g => g !== group && x >= g.x && x < g.x + 8)),
    'another room’s edits found on disk');
  assert.equal(metrics.oversizeReports, 0);
  assert.equal(metrics.crossRoomEdits, 0);
  metrics.checkedWorlds++;
}

async function churn(group) {
  const { peers, token, expected } = group;
  const [host, a, b] = peers;
  await Promise.all([a.drop(), host.wait('player_leave', m => m.id === a.init.selfId)]);
  peers[1] = await a.reconnect();
  metrics.reconnects++;
  await b.leave();
  await host.partyWhere(p => p.count === 7);
  peers[2] = await b.client.join(friend(token));
  peers[2].observe = b.observe;
  metrics.returns++;
  await host.partyWhere(p => p.count === 8);
  for (const i of [1, 2]) {
    assert.equal(peers[i].game.owner, i === 1 ? a.game.owner : b.game.owner);
    assert.equal(peers[i].init.savedProfile.inventory.iron, expected[i].iron);
    assert.equal(peers[i].init.players.length, 7);
  }
}

async function finish(group) {
  await Promise.all(group.peers.slice(1).map(async p => {
    await p.leave();
    metrics.cleanLeaves++;
  }));
  const host = group.peers[0];
  await host.partyWhere(p => p.count === 1);
  await host.leave();
  metrics.cleanLeaves++;
  verify(group);
}

try {
  await lab.start({ saveMetrics: ({ write }) => sample('diskWrite', write) });
  const state = await lab.browser().state();
  assert.ok(state.guestEnabled && state.inviteEnabled, 'guest and invite features must be enabled');
  phase = 'admission';
  for (let i = 0; i < rooms; i++) {
    if (interrupted) throw Error('interrupted during admission');
    groups.push(await prepare(i));
  }
  assert.equal(new Set(groups.map(g => g.room)).size, rooms);
  assert.equal(lab.rooms().length, rooms);
  metrics.simultaneous = groups.flatMap(g => g.peers).filter(p => p.socket.readyState === WebSocket.OPEN).length;
  assert.equal(metrics.simultaneous, metrics.target);
  assert.equal(metrics.ninthRejected, rooms);
  phase = 'load';
  started = performance.now();
  let nextReport = started + 60000;
  do {
    if (interrupted) break;
    const tick = performance.now();
    await Promise.all(groups.map(play));
    metrics.rounds++;
    if (metrics.rounds === 1 || metrics.rounds % 120 === 0) await Promise.all(groups.map(churn));
    const now = performance.now();
    if (now >= nextReport) {
      console.log(JSON.stringify({ progressSeconds: Math.floor((now - started) / 1000),
        rounds: metrics.rounds, rssMiB: Math.ceil(process.memoryUsage.rss() / 1048576) }));
      nextReport = now + 60000;
    }
    // Never queue more work when the previous round takes longer than a second.
    const remaining = Math.min(tick + 1000, started + seconds * 1000) - performance.now();
    if (remaining > 0) await delay(remaining);
  } while (performance.now() - started < seconds * 1000);
  metrics.activeMs = Math.round(performance.now() - started);
  phase = 'drain';
  metrics.cacheBytesBeforeLeave = blockCache.bytes;
  await Promise.all(groups.map(finish));
  metrics.cacheBytesAfterLeave = blockCache.bytes;
  metrics.cacheReleasedBeforeStop = metrics.cacheBytesBeforeLeave ? blockCache.bytes === 0 : null;
  assert.equal(metrics.cleanLeaves, metrics.target);
  assert.equal(lab.rooms().length, rooms);
  if (interrupted) throw Error('interrupted before completion');
  phase = 'shutdown';
} catch (error) {
  failure = error;
} finally {
  if (started && !metrics.activeMs) metrics.activeMs = Math.round(performance.now() - started);
  try { await lab.dispose(); }
  catch (error) { failure ??= error; }
  process.removeListener('SIGINT', interrupt);
  process.removeListener('SIGTERM', interrupt);
  metrics.socketsAfterStop = lab.sockets;
  metrics.tempRemoved = lab.removed;
  metrics.cacheBytesAfterStop = blockCache.bytes;
  if (lab.sockets || !lab.removed || blockCache.bytes) failure ??= Error('cleanup incomplete');
  const latencyMs = Object.fromEntries(Object.entries(latency).map(([name, h]) => [name, summarize(h)]));
  console.log(JSON.stringify({ ...metrics, phase, ok: !failure,
    targetJoinRate: metrics.join / metrics.target,
    initialJoinRate: metrics.attempt ? metrics.join / metrics.attempt : null,
    joinRateIncludingNinth: metrics.attempt ? metrics.join / (metrics.attempt + metrics.ninthRejected) : null,
    peakProcessRssMiB: Math.ceil(process.resourceUsage().maxRSS / 1024),
    latencyMs, failure: failure && { kind: failure.code ?? failure.name,
      reason: failure.message.split('\n')[0].slice(0, 150) } }));
  if (failure) process.exitCode = 1;
}
