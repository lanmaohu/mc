import test from 'node:test';
import assert from 'node:assert/strict';
import {
  floorBlocks, floorBoost, floorSolid, initFloors, stepFloors
} from '../scripts/arcade/floors.js';
import {
  COURSES, initRace, raceBlocks, racePlatform, raceSolid, resetRunner, stepRace
} from '../scripts/arcade/races.js';

function match(n) {
  const players = Array.from({ length: n }, (_, i) => ({ id: 'user-' + i, online: true, left: false }));
  return { time: 0, players };
}

test('X1 — seeded opposite spawns, first touch owns expiry, other layers are independent', () => {
  const m = match(8);
  initFloors(m, 68);
  assert.equal(floorBlocks(m).length, 19 * 19 * 3);
  assert.equal(new Set(m.players.map(p => [p.x, p.z].join())).size, 8);
  for (let i = 0; i < 4; i++) {
    const { x, z } = m.players[i];
    assert.equal(m.players[i + 4].x, -x);
    assert.equal(m.players[i + 4].z, -z);
  }
  const [{ x, z }, second] = m.players;
  const color = () => floorBlocks(m).find(c => c.x === x && c.z === z && c.y === 0)?.type;
  assert.equal(color(), 'crack');
  m.time = 500;
  assert.equal(color(), 'red');
  m.time = 700;
  Object.assign(second, { x, z });
  stepFloors(m);
  assert.equal(second.touched, 2);
  m.time = 750;
  stepFloors(m);
  assert.equal(second.touched, 2);
  assert.equal(floorSolid(m, x, 0, z), true);
  m.time = 800;
  assert.equal(color(), undefined);
  assert.equal(floorSolid(m, x, 0, z), false);
  assert.equal(floorSolid(m, x, -6, z), true);
  assert.equal(floorSolid(m, 0, -12, 0), true);
  assert.equal(floorSolid(m, 0, -13, 0), false);
});

test('X1 — airborne boost once per jump and three per game, reconnect preserves usage', () => {
  let m = match(2);
  initFloors(m);
  assert.equal(floorBoost(m, m.players[0]), false);
  for (let i = 0; i < 4; i++) {
    const p = m.players[0];
    p.grounded = false;
    assert.equal(floorBoost(m, p), i < 3);
    assert.equal(floorBoost(m, p), false);
    p.grounded = true;
    m.time += 50;
    stepFloors(m);
    m = JSON.parse(JSON.stringify(m));
  }
  assert.equal(m.players[0].jumps, 0);
  m.time = 0;
  initFloors(m);
  assert.equal(m.players[0].jumps, 3);
  assert.equal(m.players[0].touched, 1);
});

test('X2 — ring deadlines win over late steps, 3×3 center survives, time limit ties', () => {
  const m = match(2);
  initFloors(m);
  m.time = 118_000;
  assert.equal(floorBlocks(m).find(c => c.x === 9).type, 'warning');
  Object.assign(m.players[1], { x: 9, z: 0 });
  m.time = 119_500;
  stepFloors(m);
  assert.equal(floorSolid(m, 9, 0, 0), true);
  m.time = 120_000;
  assert.equal(floorSolid(m, 9, 0, 0), false);
  assert.equal(floorSolid(m, 8, 0, 0), true);
  m.time = 125_000;
  assert.equal(floorSolid(m, 8, 0, 0), false);
  m.time = 155_000;
  assert.equal(floorBlocks(m).length, 27);
  assert.equal(stepFloors(m), null);
  m.time = 180_000;
  const result = stepFloors(m);
  assert.equal(result.draw, true);
  assert.deepEqual(result.winners, m.players.map(p => p.id));
});

test('X2 — simultaneous last falls tie, prior leavers and spectators cannot win', () => {
  const m = match(3);
  initFloors(m);
  m.players[0].left = true;
  assert.equal(stepFloors(m), null);
  assert.ok(m.players[0].eliminated);
  const copy = structuredClone(m);
  m.players[1].y = m.players[2].y = -13;
  const tie = stepFloors(m);
  assert.ok(tie.draw);
  assert.deepEqual(tie.winners, ['user-1', 'user-2']);
  copy.players[1].y = -13;
  const win = stepFloors(copy);
  assert.equal(win.draw, false);
  assert.deepEqual(win.winners, ['user-2']);
  assert.deepEqual(stepFloors(copy), win);
});

test('P1 — all three original routes share rendering and collision phases', () => {
  const m = match(1);
  assert.deepEqual(COURSES.map(c => c.flags.length), [3, 5, 7]);
  for (let i = 0; i < COURSES.length; i++) {
    initRace(m, i);
    for (m.time = 0; m.time < 3000; m.time += 50) {
      for (const b of raceBlocks(m)) {
        assert.equal(raceSolid(m, b.x, b.y, b.z), b.type !== 'off');
      }
    }
  }
  const pads = COURSES[2].platforms;
  const blink = pads.find(p => p.type === 'blink');
  const moving = pads.find(p => p.type === 'moving');
  assert.equal(racePlatform(blink, 1950).type, 'blink');
  assert.equal(racePlatform(blink, 2000).type, 'off');
  assert.equal(racePlatform(blink, 3000).type, 'blink');
  assert.equal(racePlatform(moving, 0).z + 4, racePlatform(moving, 1500).z);
  assert.equal(racePlatform(moving, 0).z, racePlatform(moving, 3000).z);
});

// Move at most 5.5 blocks/s. Use discrete gravity and verify every grounded foot
// against the actual course, including both timing puzzles. No gate teleportation.
function runTrack(m) {
  const [p] = m.players;
  const path = COURSES[m.race.course].platforms;
  const dynamic = b => b.type === 'moving' || b.type === 'blink';
  function tick(target) {
    assert.ok(!p.race.done && m.time < 120_000, 'course failed to progress');
    m.time += 50;
    const dx = target.x - p.x;
    const dz = target.z - p.z;
    const fraction = Math.min(1, 0.275 / Math.hypot(dx, dz));
    p.x += dx * fraction;
    p.z += dz * fraction;
    if (!p.grounded) {
      const old = p.y;
      p.vy -= 24 * 0.05;
      p.y += p.vy * 0.05;
      if (p.vy <= 0 && old >= target.y + 0.5 && p.y <= target.y + 0.5) {
        p.y = target.y + 0.5;
        p.vy = 0;
        p.grounded = true;
      }
    }
    const foot = [Math.round(p.x), Math.round(p.y - 0.5), Math.round(p.z)];
    if (p.grounded) assert.ok(raceSolid(m, ...foot), 'missing landing ' + foot + ' at ' + m.time);
    if (p.y < target.y + 0.5) assert.ok(!raceSolid(m, foot[0], target.y, foot[2]), 'wall impact');
    const before = p.x;
    stepRace(m);
    assert.equal(p.x, before, 'segment accepted');
  }
  for (let i = 1; i < path.length; i++) {
    const previous = path[i - 1];
    const pad = path[i];
    const launch = { ...racePlatform(previous, m.time), x: previous.x + 0.825 };
    while (Math.hypot(p.x - launch.x, p.z - launch.z) > 1e-5) tick(launch);
    if (!dynamic(previous) && dynamic(pad)) {
      while (m.time % 3000 !== 0) tick(launch);
    }
    const target = racePlatform(pad, m.time + (pad.y > previous.y ? 450 : 650));
    p.vy = Math.sqrt(2 * 24 * 1.4);
    p.grounded = false;
    for (let j = 0; j < 20 && !p.grounded && !p.race.done; j++) tick(target);
    assert.ok(p.grounded || p.race.done);
    if (i === path.length - 1) {
      while (!p.race.done && p.x < pad.x) tick(target);
    }
  }
}

test('P1 — all routes are playable at normal speed, gravity and jump height', () => {
  for (let i = 0; i < COURSES.length; i++) {
    const m = match(1);
    initRace(m, i);
    runTrack(m);
    const { race } = m.players[0];
    assert.equal(race.flag, COURSES[i].flags.length);
    assert.ok(race.finish > 0 && race.finish < 36_000);
    assert.equal(race.practice, false);
    assert.deepEqual(m.race.result.winners, ['user-0']);
  }
});

test('P1 — skipping, out-of-bounds and teleport segments never register flags or finishes', () => {
  const m = match(1);
  initRace(m);
  const [p] = m.players;
  const route = COURSES[0];
  for (const target of [route.flags[0], route.finish]) {
    p.x = target.x;
    p.z = target.z;
    p.y = target.y + 0.5;
    m.time += 50;
    stepRace(m);
    assert.equal(p.x, 0);
    assert.equal(p.race.flag, 0);
  }
  p.z = 10;
  m.time += 50;
  stepRace(m);
  assert.equal(p.z, 0);
  // Supply a valid last segment, but without the required flags.
  const { x, y, z } = route.finish;
  p.race.prev = { x: x - 0.1, y: y + 0.5, z, time: m.time };
  Object.assign(p, { x: x + 0.1, y: y + 0.5, z });
  m.time += 50;
  assert.equal(stepRace(m), null);
  assert.equal(p.race.finish, null);
  resetRunner(m, p);
  p.bestSplits = [100];
  runTrack(m);
  assert.equal(p.race.flag, 3);
  assert.ok(p.race.finish);
});

test('P2 — interpolated times, PB delta, tie, first receipt survives retry and replay', () => {
  const m = match(2);
  initRace(m);
  const route = COURSES[0];
  for (const gate of [...route.flags, route.finish]) {
    m.time += 1000;
    for (const p of m.players) {
      p.bestSplits = [120, 220, 320];
      p.race.prev = { ...gate, x: gate.x - 0.08, y: gate.y + 0.5, time: m.time - 50 };
      Object.assign(p, { x: gate.x + 0.12, y: gate.y + 0.5, z: gate.z });
    }
    stepRace(m);
  }
  assert.equal(m.players[0].race.finish, 397);
  assert.deepEqual(m.players[1].race.splits, [97, 197, 297]);
  assert.equal(m.players[1].race.delta, -23);
  assert.ok(m.race.result.draw);
  assert.equal(resetRunner(m, m.players[0], true), false);
  const restored = JSON.parse(JSON.stringify(m));
  restored.time += 500;
  assert.deepEqual(stepRace(restored), m.race.result);
  assert.equal(restored.players[0].race.finish, 397);
  m.time = 0;
  initRace(m);
  assert.equal(m.players[0].race.finish, null);
  assert.equal(m.players[1].race.flag, 0);
});

test('P2 — disconnected runner resumes practice while other runners and time keep going', () => {
  const m = match(2);
  initRace(m);
  const [p, other] = m.players;
  p.online = false;
  m.time = 50;
  assert.equal(stepRace(m), null);
  p.online = true;
  runTrack(m);
  assert.ok(p.race.practice);
  assert.ok(p.race.finish);
  assert.equal(m.race.result, null);
  assert.equal(other.race.practice, false);
  m.time = 360_000;
  const result = stepRace(m);
  assert.ok(other.race.done);
  assert.equal(other.race.finish, null);
  assert.deepEqual(result.winners, []);
});

test('X1 — standing on the lip of a vanished tile triggers the remaining support', () => {
  const m = match(2);
  initFloors(m, 0);
  const [p] = m.players;
  p.x = 6.6;
  m.time = 800;
  stepFloors(m);
  assert.equal(floorSolid(m, 7, 0, 0), false);
  assert.equal(m.floors.cracks['6,0,0'], 1600);
  assert.equal(p.touched, 2);
  assert.equal(m.floors.cracks['6,0,1'], undefined);
});
