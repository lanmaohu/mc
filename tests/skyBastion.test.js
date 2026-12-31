import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, terrain } from '../scripts/server/arcadeGame.js';
import { MAPS } from '../scripts/sky/maps.js';
import { BASES, blast, breakBlock, ground, key, place, reserved } from '../scripts/sky/board.js';
import { layers } from '../scripts/sky/construction.js';
import { move } from '../scripts/arcade/motion.js';
import { arrowTower, bastionAction, bastionQuote, clearFallen, initBastion, isShielded,
  publicBastion, tickBastion, towerSite } from '../scripts/sky/bastion.js';
import { drawBastion, shieldStatus } from '../scripts/arcade/bastionView.js';
import { marketClick, marketSheet } from '../scripts/arcade/market.js';
import { btn } from '../scripts/arcade/panels.js';
import { tacticView, tacticalAction, tickTactics } from '../scripts/sky/tactics.js';

function game(mapId = 'palace', variant = 'magic', size = 2) {
  const people = Array.from({ length: size * 2 }, (_, i) => ({ id: 's' + i, team: i < size ? 'red' : 'blue' }));
  const m = createGame({ mode: 'bed', id: 'fort', size, variant, mapId, seed: 3 }, people);
  initBastion(m);
  Object.assign(m, { stage: 'play', countdown: 0 });
  for (const p of m.players) {
    Object.assign(p, BASES[p.team].shop);
    p.bag.diamond = 10;
  }
  return m;
}

const buy = (m, item, p = m.players[0]) => bastionAction(m, p, { type: 'bastion', item });
const seat = (p, x = -20, z = -5) => Object.assign(p, { x, y: .5, z });
const tick = (m, t) => { m.time = t; tickBastion(m); };
const saved = m => JSON.parse(JSON.stringify(m));
const visible = (m, me) => ({ ...m, me, bastion: publicBastion(m, me), tactics: tacticView(m, me) });

for (const [mapId, map] of Object.entries(MAPS)) {
  test('C1 · ' + mapId + ' four sites clear of shops, mines, spawns, bed shells and default bridge lanes', () => {
    for (const team of ['red', 'blue']) for (const wing of ['north', 'south']) {
      const m = game(mapId), p = m.players.find(q => q.team === team);
      const site = towerSite(team, wing), { x, z } = site;
      assert.deepEqual(site, { x: team === 'red' ? -23 : 23, z: wing === 'north' ? -5 : 5 });
      assert.equal(ground(x, z, m), team);
      assert.ok(!map.lanes.includes(z));
      const base = BASES[team];
      for (const point of [base.shop, base.chest, ...base.spawns, ...map.mines]) {
        assert.ok(Math.hypot(x - point.x, z - point.z) > 1.5);
      }
      assert.ok(buy(m, wing, p).ok);
      assert.equal(p.bag.diamond, 6);
      const block = terrain(m);
      for (const y of [1, 2, 3]) {
        const c = { ...site, y };
        assert.ok(!reserved(c, m));
        assert.ok(!layers[team].flat().some(k => key(c) === key(k)));
        assert.equal(block(x, y, z), 'tower');
        assert.equal(breakBlock(m, c).ok, false);
        assert.deepEqual(blast(m, c, 'fireball'), []);
        assert.deepEqual(blast(m, c, 'tnt'), []);
      }
      assert.equal(block(x, 4, z), null);
      const direction = team === 'red' ? 1 : -1;
      seat(p, x + 2 * direction, z);
      assert.equal(place(m, p, [{ ...site, y: 1 }]).ok, false);
      for (let i = 0; i < 15; i++) move(p, { forward: 1, side: 0, pitch: 0, yaw: direction * Math.PI / 2 }, block, m);
      assert.ok((p.x - x) * direction >= .76);
    }
  });
}

test('C1 · all three cells and occupants are checked on the server without charging the buyer', () => {
  const m = game(), [p, , e] = m.players;
  for (const y of [1, 2, 3]) {
    const k = key({ ...towerSite('red', 'north'), y });
    m.blocks[k] = 'cloud';
    assert.equal(buy(m, 'north').reason, '塔位有障碍');
    delete m.blocks[k];
    seat(e, -23);
    e.y = y - .5;
    e.veilUntil = 10000;
    assert.equal(buy(m, 'north').reason, '塔位有障碍');
    Object.assign(e, BASES.blue.shop);
    assert.equal(p.bag.diamond, 10);
  }
  assert.equal(bastionAction(m, p, { item: 'north', n: 4 }).ok, false);
  assert.equal(buy(m, 'constructor').ok, false);
  seat(p, 0, 0);
  assert.equal(buy(m, 'shield').ok, false);
  Object.assign(p, BASES.red.shop);
  for (const state of [{ out: true }, { left: true }, { hp: 0 }, { online: false }, { respawnAt: 1000 }]) {
    const other = saved(m);
    Object.assign(other.players[0], state);
    assert.equal(buy(other, 'north').ok, false);
    assert.equal(other.players[0].bag.diamond, 10);
  }
  p.bag.diamond = 2;
  assert.equal(buy(m, 'south').reason, '还差 2 钻石');
  assert.equal(buy(m, 'shield').reason, '还差 1 钻石');
  assert.equal(p.bag.diamond, 2);
});

test('C1 · legacy games and classic matches keep the original trap availability and economy', () => {
  const legacy = game();
  delete legacy.bastion;
  legacy.time = 1;
  initBastion(legacy);
  for (const m of [legacy, game('ring', 'classic', 1), game('rainbow', 'classic', 2)]) {
    const p = m.players[0];
    assert.equal(m.bastion, undefined);
    assert.ok(!buy(m, 'north').ok && !buy(m, 'shield').ok);
    assert.equal(p.bag.diamond, 10);
    assert.doesNotMatch(marketSheet({ m: visible(m, p) }, btn).foot, /基地防御/);
    assert.equal(tacticalAction(m, p, { type: 'trap', item: 'ice' }).ok, m.size === 2);
  }
});

test('C1 · independent tower shots respect 7 blocks, 1.5 seconds, protection, invisibility and no knockback', () => {
  const m = game(), [owner, ally, a, b] = m.players;
  owner.veilUntil = 10000;
  assert.ok(buy(m, 'north').ok);
  seat(ally, -22);
  seat(a, -16.01);
  seat(b, -15.99);
  a.protectedUntil = 1700;
  tick(m, 1500);
  assert.equal(m.bastion.arrows.length, 0);
  a.veilUntil = 2000;
  tick(m, 1950);
  assert.equal(m.bastion.arrows.length, 0);
  seat(a, -16);
  tick(m, 2000);
  assert.equal(m.bastion.arrows.length, 1);
  assert.deepEqual(Object.keys(publicBastion(m, b).arrows[0]).sort(), ['team', 'x', 'y', 'z']);
  tick(m, 2450);
  assert.equal(a.hp, 92);
  assert.equal(a.kx, undefined);
  assert.equal(a.kz, undefined);
  assert.equal(owner.veilUntil, 10000);
  assert.equal(owner.stats.damage, undefined);
  assert.equal(ally.hp, 100);
  assert.equal(b.hp, 100);
  tick(m, 3450);
  assert.equal(m.bastion.arrows.length, 0);
  tick(m, 3500);
  assert.equal(m.bastion.arrows.length, 1);
  a.armor = 2;
  tick(m, 3950);
  assert.equal(a.hp, 87);
  a.cacheShield = 20;
  a.cacheShieldUntil = 10000;
  tick(m, 5000);
  tick(m, 5450);
  assert.equal(a.hp, 87);
  assert.equal(a.cacheShield, 15);
});

test('C1 · pre-existing cover and late walls block; arrows cannot home, follow invisibility or hit invulnerable actors', () => {
  for (const reason of ['cover', 'late', 'dodge', 'veil', 'protection', 'bed']) {
    const m = game(), target = seat(m.players[2], -19);
    assert.ok(buy(m, 'north').ok);
    const wall = () => { m.blocks['-21,1,-5'] = m.blocks['-21,2,-5'] = 'cloud'; };
    if (reason === 'cover') wall();
    tick(m, 1500);
    assert.equal(m.bastion.arrows.length, reason === 'cover' ? 0 : 1);
    if (reason === 'late') wall();
    if (reason === 'dodge') target.z += 1;
    if (reason === 'veil') target.veilUntil = 5000;
    if (reason === 'protection') target.protectedUntil = 5000;
    if (reason === 'bed') m.teams.red.bed = false;
    tick(m, 2000);
    assert.equal(target.hp, 100, reason);
    assert.equal(m.bastion.arrows.length, 0);
    if (reason === 'veil') assert.equal(target.veilUntil, 5000);
  }
});

test('C1 · closest *visible* enemy is hit; an invisible seat cannot intercept or be leaked by a shot', () => {
  const m = game(), [p, , a, b] = m.players;
  buy(m, 'north');
  seat(a, -22);
  seat(b, -20);
  a.veilUntil = 10000;
  tick(m, 1500);
  const publicState = publicBastion(m, b);
  assert.deepEqual(publicState.red.tower, { wing: 'north', x: -23, z: -5, hp: 60 });
  assert.doesNotMatch(JSON.stringify(publicState), /s[0-3]|readyAt|aim|target/);
  tick(m, 1800);
  assert.deepEqual([p.hp, a.hp, b.hp], [100, 100, 92]);
  a.veilUntil = 0;
  tick(m, 3000);
  tick(m, 3300);
  assert.deepEqual([a.hp, b.hp], [92, 92]);
});

test('C1 · shield cancels only direct bed progress and teammates share precise cooldown across restore', () => {
  const m = game(), [p, q, a, b] = m.players;
  a.dig = b.dig = { team: 'red', start: -2400 };
  q.dig = { team: 'blue', start: -1000 };
  b.mining = { key: '-22,1,0' };
  assert.ok(buy(m, 'shield').ok);
  assert.equal(p.bag.diamond, 7);
  assert.equal(a.dig, null);
  assert.equal(b.dig, null);
  assert.ok(b.mining && q.dig);
  assert.equal(buy(m, 'shield', q).ok, false);
  assert.equal(q.bag.diamond, 10);
  assert.deepEqual(publicBastion(m, a).red, { shieldUntil: 8000 });
  assert.deepEqual(publicBastion(m, q).red, { shieldUntil: 8000, shieldAt: 60000 });
  tick(m, 7950);
  const n = saved(m);
  assert.ok(isShielded(n, 'red'));
  n.paused = true;
  assert.equal(buy(n, 'north').ok, false);
  n.paused = false;
  tick(n, 8000);
  assert.equal(isShielded(n, 'red'), false);
  tick(n, 59950);
  assert.equal(buy(n, 'shield', n.players[1]).ok, false);
  tick(n, 60000);
  assert.ok(buy(n, 'shield', n.players[1]).ok);
  assert.equal(n.players[1].bag.diamond, 7);
  assert.equal(n.bastion.red.shieldUntil, 68000);
});

test('C1 · team-wide rebuild time and destruction erase all solids and projectiles, not neighbouring blocks', () => {
  const m = game(), [p, q, e] = m.players;
  const c = { x: -23, y: 3, z: -5 };
  buy(m, 'north');
  assert.equal(arrowTower(m, q, c), false);
  assert.equal(buy(m, 'south', q).ok, false);
  assert.equal(q.bag.diamond, 10);
  seat(e);
  tick(m, 1500);
  assert.equal(m.bastion.arrows.length, 1);
  m.blocks['-23,1,-4'] = 'stone';
  for (let i = 0; i < 3; i++) assert.ok(arrowTower(m, e, c));
  assert.equal(m.bastion.arrows.length, 0);
  assert.equal(m.bastion.red.towerAt, 31500);
  assert.equal(publicBastion(m, e).red.towerAt, undefined);
  assert.deepEqual(m.blocks, { '-23,1,-4': 'stone' });
  tick(m, 31450);
  assert.equal(buy(m, 'south', q).ok, false);
  tick(m, 31500);
  assert.ok(buy(m, 'south', q).ok);
  assert.equal(q.bag.diamond, 6);
  assert.ok(buy(m, 'shield', p).ok);
  m.teams.red.bed = false;
  clearFallen(m);
  assert.deepEqual(m.bastion.red, {});
  assert.deepEqual(m.blocks, { '-23,1,-4': 'stone' });
  assert.equal(buy(m, 'north').ok, false);
  assert.equal(buy(m, 'shield').ok, false);
});

test('C1 · shop uses real site occupancy, one action per click, original trap queue and cooldown', () => {
  const m = game(), [p, , e] = m.players;
  m.blocks['-23,3,5'] = 'cloud';
  const calls = [];
  const a = { m: visible(m, p), setPage() {}, action(type, data) { this.pending = { type, ...data }; calls.push(this.pending); } };
  const sheet = () => marketSheet(a, btn);
  assert.match(sheet().foot, /market\/defense/);
  marketClick(a, 'market/defense');
  assert.match(sheet().title, /基地防御/);
  assert.match(sheet().body, /北翼 · 4 钻石/);
  assert.match(sheet().body, /disabled>南翼 · 有障碍/);
  assert.match(sheet().body, /冰冻陷阱.*2 钻石布置.*床盾.*3 钻石开启/);
  marketClick(a, 'market/bastion/south');
  marketClick(a, 'market/bastion/north');
  marketClick(a, 'market/bastion/north');
  assert.deepEqual(calls, [{ type: 'bastion', item: 'north' }]);
  assert.ok(bastionAction(m, p, a.pending).ok);
  a.pending = null;
  a.m = visible(m, p);
  assert.match(sheet().body, /北翼已建/);
  marketClick(a, 'market/trap/ice');
  assert.deepEqual(a.pending, { type: 'trap', item: 'ice' });
  assert.ok(tacticalAction(m, p, a.pending).ok);
  assert.equal(p.bag.diamond, 4);
  a.pending = null;
  a.m = visible(m, p);
  assert.match(sheet().body, /已布置/);
  marketClick(a, 'market/tab/team');
  assert.match(sheet().body, /基地陷阱.*失明.*虚弱/);
  for (const item of ['blind', 'weak']) assert.ok(tacticalAction(m, m.players[1], { type: 'trap', item }).ok);
  seat(e);
  tickTactics(m);
  assert.equal(e.slowUntil, 4000);
  assert.equal(e.trapImmuneUntil, 10000);
  assert.deepEqual(m.teams.red.traps, ['blind', 'weak']);
  assert.equal(bastionQuote(m, p, 'north').ok, false);
});

test('C1 · both sides see both towers, exact ranges and bed shield clocks', () => {
  const m = game(), [red, , blue] = m.players;
  buy(m, 'north', red);
  buy(m, 'south', blue);
  buy(m, 'shield', red);
  tick(m, 1000);
  buy(m, 'shield', blue);
  for (const p of [red, blue]) {
    const v = visible(m, p);
    const labels = [], circles = [];
    drawBastion({ box() {}, label: (...args) => labels.push(args[3]), circle: c => circles.push(c) }, v);
    assert.deepEqual(circles, [{ x: -23, z: -5, radius: 7 }, { x: 23, z: 5, radius: 7 }]);
    assert.match(labels.join(' '), /红北翼箭塔 60\/60.*蓝南翼箭塔 60\/60/);
    assert.match(shieldStatus(v), /红床盾 7秒.*蓝床盾 8秒/);
  }
});
