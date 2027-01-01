import assert from 'node:assert/strict';
import test from 'node:test';
import { WorldRules } from '../scripts/worldWorkshop/runtime.js';

const day = { night: false, health: 20, maxHealth: 20 };
const dark = { ...day, night: true };
const idle = { running: false, next: null, effects: [] };
const speed = { when: 'every', interval: 10, half: false, effect: 'speed', percent: 20, duration: 4 };
const vision = { when: 'night', interval: 0, half: false, effect: 'vision', percent: 0, duration: 20 };
const hurt = { when: 'hurt', interval: 0, half: true, effect: 'speed', percent: 35, duration: 6 };
const jump = { when: 'dawn', interval: 0, half: false, effect: 'jump', percent: 25, duration: 10 };
const active = ({ effect, percent, duration }, remaining = duration) => ({ effect, percent, remaining });

test('MW-04 · full first interval, exact 10–14s window, HUD rounding and single night edge', () => {
  const rules = new WorldRules();
  assert.ok(rules.start([speed, vision], day));
  assert.deepEqual(rules.state(), { running: true, next: 10, effects: [] });
  rules.tick(9.99, day);
  assert.deepEqual(rules.state(), { running: true, next: 1, effects: [] });
  rules.tick(0.01, day);
  assert.deepEqual(rules.state(), { running: true, next: 10, effects: [active(speed)] });
  rules.tick(1.01, dark);
  assert.deepEqual(rules.state(), { running: true, next: 9, effects: [active(speed, 3), active(vision)] });
  rules.tick(2.98, dark);
  assert.deepEqual(rules.state().effects, [active(speed, 1), active(vision, 18)]);
  rules.tick(0.01, dark);
  assert.deepEqual(rules.state(), { running: true, next: 6, effects: [active(vision, 18)] });
  rules.tick(6, dark);
  assert.deepEqual(rules.state().effects, [active(speed), active(vision, 12)]);
  rules.tick(14, dark);
  assert.deepEqual(rules.state(), { running: true, next: 6, effects: [] });
});

test('MW-04 · framerate rounding, multiple intervals and fractional overshoot keep the same phase', () => {
  for (const fps of [30, 60, 144]) {
    const rules = new WorldRules();
    rules.start([speed, { ...speed, interval: 15, effect: 'jump' }], day);
    for (let frame = 1; frame <= 14 * fps; frame++) {
      rules.tick(1 / fps, day);
      if (frame % fps !== 0) continue;
      const t = frame / fps;
      assert.equal(rules.state().next, Math.min(10 - (t % 10), 15 - t));
      assert.deepEqual(rules.state().effects, t < 10 || t >= 14 ? [] : [active(speed, 14 - t)]);
    }
    rules.tick(87.25, day);
    assert.deepEqual(rules.state(), { running: true, next: 4, effects: [active(speed, 3)] });
  }
});

test('MW-03/04 · daytime changes and health loss are independent edges, evaluated after damage', () => {
  const rules = new WorldRules();
  rules.start([vision, jump, hurt], dark);
  rules.tick(1, dark);
  assert.deepEqual(rules.state(), { running: true, next: null, effects: [] });
  rules.tick(1, { ...day, health: 11 });
  assert.deepEqual(rules.state().effects, [active(jump)]);
  rules.tick(1, { ...day, health: 10 });
  assert.deepEqual(rules.state().effects, [active(jump, 9), active(hurt)]);
  rules.tick(1, { ...dark, health: 10 });
  assert.deepEqual(rules.state().effects, [active(vision), active(jump, 8), active(hurt, 5)]);
  rules.tick(1, { ...dark, health: 9 });
  assert.deepEqual(rules.state().effects, [active(vision, 19), active(jump, 7), active(hurt)]);
  rules.tick(6, dark); // Healing does not count as damage or cancel an existing effect early.
  assert.deepEqual(rules.state().effects, [active(vision, 13), active(jump, 1)]);
});

test('MW-03 · a missed condition consumes the trigger, including at nonstandard max health', () => {
  const rules = new WorldRules();
  const above = { ...dark, maxHealth: 33, health: 17 };
  const below = { ...above, health: 16 };
  rules.start([{ ...speed, half: true }, { ...vision, half: true }], day);
  rules.tick(10, above);
  rules.tick(1, below);
  assert.deepEqual(rules.state(), { running: true, next: 9, effects: [] });
  rules.tick(9, { ...below, night: false });
  assert.deepEqual(rules.state().effects, [active(speed)]);
  rules.tick(1, below);
  assert.deepEqual(rules.state().effects, [active(speed, 3), active(vision)]);
  rules.tick(1, above);
  assert.deepEqual(rules.state().effects, [active(speed, 2), active(vision, 19)]);
});

test('MW-03 · strongest wins, equal strengths last to the later expiry, then weaker resumes', () => {
  const weak = { ...speed, duration: 9 };
  const strong = { ...hurt, duration: 2 };
  const tied = { ...strong, when: 'night', duration: 4 };
  const rules = new WorldRules();
  rules.start([weak, strong, tied, vision], day);
  rules.tick(10, day);
  assert.deepEqual(rules.state().effects, [active(weak)]);
  const damaged = { ...dark, health: 8 };
  rules.tick(1, damaged);
  assert.deepEqual(rules.state().effects, [active(tied), active(vision)]);
  rules.tick(4, damaged);
  assert.deepEqual(rules.state().effects, [active(weak, 4), active(vision, 16)]);
  rules.tick(4, damaged);
  assert.deepEqual(rules.state().effects, [active(vision, 12)]);
});

test('MW-04/06 · drafts, state snapshots and sessions are isolated, replacement is atomic', () => {
  const a = new WorldRules(), b = new WorldRules();
  assert.deepEqual(a.state(), idle);
  const draft = [{ ...speed }];
  assert.ok(a.start(draft, day));
  draft[0].percent = 50;
  draft.push(vision);
  a.tick(10, dark);
  const hud = a.state();
  hud.effects[0].percent = 99;
  hud.effects.push(active(jump));
  for (const bad of [null, [], [speed, speed], [{ ...speed, duration: 11 }]]) {
    assert.equal(a.start(bad, dark), false);
  }
  assert.deepEqual(a.state().effects, [active(speed)]);
  assert.deepEqual(b.state(), idle);
  assert.ok(a.start([jump], dark));
  assert.deepEqual(a.state(), { running: true, next: null, effects: [] });
  a.tick(1, day);
  assert.deepEqual(a.state().effects, [active(jump)]);
  a.stop();
  a.tick(1, dark);
  assert.deepEqual(a.state(), idle);
  assert.deepEqual(JSON.parse(JSON.stringify(a)), {});
});

test('MW-06 · invalid frame times do not advance, death and unusable snapshots clear all effects', () => {
  const rules = new WorldRules();
  for (const bad of [null, { ...day, health: 0 }, { ...day, night: 1 }]) {
    assert.equal(rules.start([speed], bad), false);
  }
  rules.start([speed, vision, hurt], day);
  for (const dt of [0, -1, NaN, '10', Infinity]) rules.tick(dt, dark);
  assert.deepEqual(rules.state(), { running: true, next: 10, effects: [] });
  for (const bad of [null, { ...day, health: 0 }, { ...day, health: NaN }, { ...day, maxHealth: 0 }]) {
    rules.start([speed, vision, hurt], day);
    rules.tick(10, dark);
    assert.equal(rules.state().effects.length, 2);
    rules.tick(1, bad);
    rules.tick(10, day);
    assert.deepEqual(rules.state(), idle);
  }
});
