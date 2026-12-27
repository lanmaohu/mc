import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SKILLS, active, cast, damage, extraJump, itemTick, melee, reflect, teamTick, useItem,
} from '../scripts/sky/powers.js';

function game(role = 'steve') {
  return {
    variant: 'magic', time: 0,
    teams: { red: { upgrades: {} }, blue: { upgrades: {} } },
    players: ['red', 'red', 'blue', 'blue'].map((team, i) => ({
      id: String(i), team, role, x: i, y: 0.5, z: 0,
      hp: 80, armor: 0, bag: { cloud: 12, double: 2, veil: 2, pearl: 2, heal: 4 },
    })),
  };
}

const bridge = Array.from({ length: 6 }, (_, x) => ({ x, y: 0, z: 0 }));

test('all five roles: classic lockout, side-effect-free preview, exact cooldown frame', () => {
  const cooldowns = { steve: 30000, wukong: 35000, bajie: 40000, shaseng: 50000, tangseng: 45000 };
  for (const [role, cooldown] of Object.entries(cooldowns)) {
    const m = game(role), [p] = m.players;
    const ctx = { bridge, dash: { x: 8, y: 0.5, z: 0 } };
    assert.equal(SKILLS[role].cooldown, cooldown);
    m.variant = 'classic';
    assert.equal(cast(m, p, ctx).ok, false);
    m.variant = 'magic';
    p.protectedUntil = p.veilUntil = 2000;
    const snapshot = structuredClone(m);
    assert.ok(cast(m, p, { ...ctx, preview: true }).ok);
    assert.deepEqual(m, snapshot);
    assert.ok(cast(m, p, ctx).ok);
    assert.equal(p.protectedUntil + p.veilUntil, 0);
    assert.equal(p.skillAt, cooldown);
    ctx.dash.x = 0;
    p.hp = 0;
    assert.equal(cast(m, p, ctx).ok, false);
    p.hp = 75;
    m.time = cooldown - 50;
    assert.equal(cast(m, p, ctx).ok, false);
    m.time += 50;
    assert.ok(cast(m, p, ctx).ok);
    assert.equal(p.skillAt, 2 * cooldown);
  }
});

test('prevalidated dash is clipped by scene, bridge consumes exactly six, failures charge nothing', () => {
  const m = game('wukong'), [p] = m.players;
  p.protectedUntil = 500;
  assert.equal(cast(m, p, { dash: { x: 8.01, y: 0.5, z: 0 } }).ok, false);
  assert.equal(cast(m, p, { dash: p }).ok, false);
  assert.equal(p.protectedUntil, 500);
  assert.ok(cast(m, p, { dash: { x: 2.4, y: 0.5, z: 0 } }).ok);
  assert.equal(p.x, 2.4);
  p.role = 'steve';
  m.time = 35000;
  assert.equal(cast(m, p, { bridge: bridge.slice(1) }).ok, false);
  assert.equal(p.bag.cloud, 12);
  p.bag.cloud = 5;
  assert.equal(cast(m, p, { bridge }).ok, false);
  p.bag.cloud = 6;
  assert.deepEqual(cast(m, p, { bridge }).bridge, bridge);
  assert.equal(p.bag.cloud, 0);
  m.mode = 'journey';
  m.variant = 'classic';
  m.time += 30000;
  p.bag.cloud = 12;
  assert.equal(cast(m, p).ok, false);
  assert.ok(cast(m, p, { bridge }).ok);
});

test('sweep only pushes visible, unprotected enemies in reach and never inflicts damage', () => {
  const m = game('bajie'), [a, b, c, d] = m.players;
  c.protectedUntil = 1;
  assert.equal(cast(m, a, { visible: () => false }).ok, false);
  d.x = 3.01;
  assert.equal(cast(m, a).ok, false);
  d.x = 3;
  const result = cast(m, a);
  assert.deepEqual(result.pushes, [{ id: d.id, distance: 3 }]);
  assert.deepEqual(d.lastHit, { id: a.id, at: 0 });
  assert.equal(b.lastHit, undefined);
  assert.equal(c.lastHit, undefined);
  assert.ok(m.players.every(p => p.hp === 80));
});

test('group heal requires sight, clamps life and does not resurrect', () => {
  const m = game('tangseng'), [a, b, c] = m.players;
  b.hp = 10;
  b.x = 5;
  assert.ok(cast(m, a, { visible: () => false }).ok);
  assert.deepEqual([a.hp, b.hp, c.hp], [100, 10, 80]);
  m.time = 45000;
  assert.ok(cast(m, a).ok);
  assert.equal(b.hp, 40);
  b.hp = 0;
  a.hp = 20;
  m.time = 90000;
  assert.ok(cast(m, a).ok);
  assert.deepEqual([a.hp, b.hp, c.hp], [50, 0, 80]);
});

test('damage reduction multiplies before rounding, has minimum one, never negates storm', () => {
  const m = game('shaseng'), [a, , c] = m.players;
  m.teams.red.upgrades.protection = true;
  a.armor = 2;
  cast(m, a);
  assert.equal(a.shieldUntil, 5000);
  assert.equal(damage(m, c, a, 20), 4);
  assert.equal(damage(m, c, a, 0.1), 1);
  assert.equal(damage(m, null, a, 5, 'storm'), 5);
  m.time = 4999;
  assert.equal(damage(m, c, a, 30), 6);
  m.time = 5000;
  assert.equal(damage(m, c, a, 30), 16);
  a.protectedUntil = 7000;
  assert.equal(damage(m, c, a, 30), 0);
  assert.equal(damage(m, null, a, 5, 'storm'), 5);
  assert.equal(damage(m, c, a, Infinity), 0);
});

test('melee cooldown, no friendly fire or push, intentional TNT self-hit, posthumous arrows', () => {
  const m = game(), [a, b, c, d] = m.players;
  m.teams.red.upgrades.sharp = true;
  assert.equal(melee(m, a, b).ok, false);
  assert.equal(melee(m, a, d, false).ok, false);
  d.x = 3.1;
  assert.equal(melee(m, a, d).ok, false);
  d.x = 3;
  d.protectedUntil = 500;
  assert.equal(melee(m, a, d).ok, false);
  const strike = melee(m, a, c);
  assert.equal(strike.damage, 24);
  assert.deepEqual(strike.pushes, [{ id: c.id, distance: 1 }]);
  m.time = 599;
  assert.equal(melee(m, a, d).ok, false);
  m.time++;
  a.sword = 1;
  assert.equal(melee(m, a, d).damage, 36);
  assert.ok(m.hostile);
  for (const kind of ['tnt', 'arrow', 'fireball', 'melee']) {
    assert.equal(damage(m, a, b, 20, kind), 0);
  }
  assert.equal(damage(m, a, a, 15, 'fireball'), 0);
  assert.equal(damage(m, a, a, 50, 'tnt'), 50);
  a.hp = 0;
  assert.equal(damage(m, a, d, 20, 'arrow'), 20);
  assert.deepEqual(d.lastHit, { id: a.id, at: 600 });
});

test('fireball deflection requires aim, eligibility and 2-block distance, swaps owner only once', () => {
  const m = game(), [a, , c] = m.players;
  const ball = { kind: 'fireball', owner: c.id, x: 2.001, y: 2.05, z: 0 };
  assert.equal(reflect(m, a, ball).ok, false);
  ball.x = 2;
  assert.equal(reflect(m, a, ball, false).ok, false);
  m.variant = 'classic';
  assert.equal(reflect(m, a, ball).ok, false);
  m.variant = 'magic';
  assert.ok(reflect(m, a, ball).ok);
  assert.equal(ball.owner, a.id);
  assert.equal(reflect(m, c, ball).ok, false);
  assert.equal(ball.owner, a.id);
});

test('three-second drink, classic restrictions, refresh and reveal when hurt or acting', () => {
  const m = game(), [a, , c] = m.players;
  m.variant = 'classic';
  for (const id of ['veil', 'pearl', 'double', 'fireball']) assert.equal(useItem(m, a, id).ok, false);
  assert.ok(useItem(m, a, 'heal').ok);
  m.time = 2950;
  assert.equal(itemTick(m, a).done, false);
  assert.equal(a.bag.heal, 4);
  m.time += 50;
  assert.ok(itemTick(m, a).done);
  assert.equal(a.hp, 100);
  assert.equal(a.bag.heal, 3);
  m.variant = 'magic';
  for (let i = 0; i < 2; i++) {
    assert.ok(useItem(m, a, 'veil').ok);
    m.time += 3000;
    assert.ok(itemTick(m, a).done);
    assert.equal(a.veilUntil, m.time + 8000);
  }
  active(a);
  assert.equal(a.veilUntil, 0);
  a.veilUntil = 99999;
  a.dig = { team: 'blue', start: 0 };
  useItem(m, a, 'double');
  m.time += 2950;
  damage(m, c, a, 20);
  assert.equal(a.veilUntil, 0);
  assert.equal(a.channel, null);
  assert.equal(a.dig, null);
  assert.equal(a.bag.double, 2);
});

test('one extra jump per airborne interval, landing resets, expiration exclusive', () => {
  const m = game(), [p] = m.players;
  assert.ok(useItem(m, p, 'double').ok);
  m.time = 3000;
  assert.ok(itemTick(m, p).done);
  assert.equal(p.doubleUntil, 23000);
  assert.ok(extraJump(m, p, false));
  assert.equal(extraJump(m, p, false), false);
  assert.equal(extraJump(m, p, true), false);
  m.time = 22999;
  assert.ok(extraJump(m, p, false));
  extraJump(m, p, true);
  m.time = 23000;
  assert.equal(extraJump(m, p, false), false);
});

test('pearl cancels at 1.45s on damage, movement, loss of ground or expiry of safe cell', () => {
  const spawn = { x: -29, y: 0.5, z: 1 };
  for (const event of ['hurt', 'move', 'air', 'unsafe', 'finish']) {
    const m = game(), [p, , q] = m.players;
    const ctx = { grounded: true, spawn };
    assert.equal(useItem(m, p, 'pearl', { grounded: false, spawn }).ok, false);
    assert.ok(useItem(m, p, 'pearl', ctx).ok);
    m.time = 1450;
    assert.equal(itemTick(m, p, ctx).done, false);
    if (event === 'hurt') damage(m, q, p, 1);
    if (event === 'move') p.x = 0.01;
    if (event === 'air') ctx.grounded = false;
    if (event === 'unsafe') ctx.spawn = null;
    itemTick(m, p, ctx);
    m.time = 1500;
    const end = itemTick(m, p, ctx);
    assert.equal(p.channel, null);
    assert.equal(end.ok, event === 'finish');
    assert.equal(p.bag.pearl, event === 'finish' ? 1 : 2);
    assert.equal(p.x === -29, event === 'finish');
    itemTick(m, p, ctx);
    assert.equal(p.bag.pearl, event === 'finish' ? 1 : 2);
  }
});

test('alarm detects invisible intruders with a shared cooldown, aura only heals living defenders on the island', () => {
  const m = game(), [a, b, c, d] = m.players;
  const ground = x => x <= 3 ? 'red' : null;
  Object.assign(m.teams.red.upgrades, { alarm: true, aura: true });
  b.hp = 0;
  c.veilUntil = 8000;
  assert.deepEqual(teamTick(m, ground), ['red']);
  for (let i = 1; i < 20; i++) {
    m.time += 50;
    assert.deepEqual(teamTick(m, ground), []);
  }
  assert.deepEqual([a.hp, b.hp, c.hp, d.hp], [82, 0, 80, 80]);
  c.x = d.x = 4;
  teamTick(m, ground);
  m.time = 9999;
  c.x = 2;
  assert.deepEqual(teamTick(m, ground), []);
  m.time = 10000;
  d.x = 3;
  assert.deepEqual(teamTick(m, ground), ['red']);
});
