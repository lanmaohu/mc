import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, terrain } from '../scripts/server/arcadeGame.js';
import { publicBeacon, tickBeacon } from '../scripts/sky/beacon.js';
import { ground, reserved, safeSpawn } from '../scripts/sky/board.js';
import { CACHE_SITE, consumeBlast, detonateCache, hasBlast, initCache, interruptCache,
  publicCache, tickCache } from '../scripts/sky/cache.js';
import { rushHint } from '../scripts/sky/defense.js';
import { kit, mineTick } from '../scripts/sky/economy.js';
import { MAP_IDS } from '../scripts/sky/maps.js';
import { combatHit, damage, melee } from '../scripts/sky/powers.js';
import { settle } from '../scripts/sky/round.js';
import { blastReady, cacheBuff, cacheGuide, drawCache } from '../scripts/arcade/cacheView.js';

function game(seed = 0, size = 2, mapId = 'palace', variant = 'magic') {
  const people = Array.from({ length: size * 2 }, (_, i) => ({ id: 'seat' + i, team: i < size ? 'red' : 'blue' }));
  const m = createGame({ mode: 'bed', id: 'capture', variant, size, mapId, seed }, people);
  initCache(m);
  m.stage = 'play';
  m.countdown = 0;
  return m;
}
const enter = (p, x = 0) => Object.assign(p, CACHE_SITE, { x, grounded: true });
const tick = (m, t, p = m.players[0]) => { m.time = t; tickCache(m); return publicCache(m, p); };
const view = (m, p = m.players[0]) => ({ ...m, me: p, cache: publicCache(m, p) });
const saved = m => JSON.parse(JSON.stringify(m));
const win = m => {
  enter(m.players[0]);
  tick(m, 100000);
  assert.equal(tick(m, 103000).who, 'self');
  return m.players[0];
};

for (const map of MAP_IDS) for (const size of [1, 2]) {
  test('B2 · ' + map + ' ' + size + 'v' + size + ' three distinct windows preserve mines, flags and rushes', () => {
    const m = game(17, size, map);
    assert.equal(ground(CACHE_SITE.x, CACHE_SITE.z, m), 'center');
    assert.ok(reserved({ ...CACHE_SITE, y: 1 }, m));
    assert.equal(terrain(m)(CACHE_SITE.x, 1, CACHE_SITE.z), null);
    assert.notEqual(m.mines.find(g => g.id === 'center').z, CACHE_SITE.z);
    const deck = new Set();
    for (let t = 0; t <= 600000; t += 50) {
      const c = tick(m, t);
      tickBeacon(m);
      mineTick(m);
      const opens = [100000, 280000, 460000].find(o => o - 5000 <= t && t < o + 20000);
      assert.equal(c?.opens, opens);
      if (!c) continue;
      deck.add(c.prize);
      assert.equal(c.closes - c.opens, 20000);
      assert.equal(publicBeacon(m), undefined);
      assert.equal(rushHint(m), '');
      assert.ok(t < 570000);
    }
    assert.deepEqual(deck, new Set(['blast', 'boost', 'shield']));
  });
}

test('B2 · no retroactive events in classic or pre-upgrade saves, six reproducible prize orders', () => {
  const old = game();
  delete old.cache;
  old.time = 100000;
  initCache(old);
  for (const m of [old, game(1, 1, 'ring', 'classic')]) {
    enter(m.players[0]);
    assert.equal(tick(m, 100000), undefined);
    assert.equal(tick(m, 103000), undefined);
    assert.equal(m.cache, undefined);
  }
  const decks = new Set();
  for (let seed = 0; seed < 6; seed++) {
    const m = game(seed);
    assert.deepEqual(game(seed).cache, m.cache);
    decks.add(m.cache.rounds.map(r => r.prize).join());
  }
  assert.equal(decks.size, 6);
});

test('B2 · contest clears both timers, invisible enemies do not contest or leak any identity', () => {
  const m = game(), [p, q, e] = m.players;
  enter(p, 2);
  assert.equal(tick(m, 95000).since, undefined);
  assert.equal(tick(m, 100000).since, 100000);
  enter(q);
  tick(m, 102000);
  enter(e);
  assert.equal(tick(m, 103000).contested, true);
  assert.equal(publicCache(m, q).since, undefined);
  assert.match(cacheGuide(view(m)), /进度清零/);
  e.veilUntil = 120000;
  const c = tick(m, 103050);
  assert.deepEqual(c, { opens: 100000, closes: 120000, prize: 'blast', contested: false, since: 103050 });
  assert.deepEqual(publicCache(m, e), { opens: 100000, closes: 120000, prize: 'blast', contested: false });
  assert.match(cacheGuide(view(m, e)), /隐身/);
  assert.equal(tick(m, 106000).who, undefined);
  assert.equal(tick(m, 106050).who, 'ally');
  assert.equal(publicCache(m, q).who, 'self');
  assert.equal(publicCache(m, e).who, 'enemy');
  assert.equal(hasBlast(m, p), false);
  assert.equal(hasBlast(m, q), true);
  assert.equal(tick(m, 108450), undefined);
});

test('B2 · stable individual timers, first finisher then distance then fixed seat, no relays', () => {
  for (const [x, y, delay, winner] of [[2, 0, 50, 0], [2, 0, 0, 1], [1, -1, 0, 0]]) {
    const m = game(1), [p, q] = m.players;
    enter(p, x);
    tick(m, 100000);
    enter(q, y);
    tick(m, 100000 + delay);
    tick(m, 103000);
    assert.equal(m.cache.rounds[0].winner, winner);
    assert.equal(m.players[winner].cacheShield, 20);
    assert.equal(m.players[1 - winner].cacheShield, undefined);
  }
  const m = game(), [p, q] = m.players;
  enter(p);
  tick(m, 100000);
  enter(q, 1);
  tick(m, 101000);
  interruptCache(m, p);
  assert.equal(publicCache(m, p).since, undefined);
  assert.equal(publicCache(m, q).since, 101000);
  tick(m, 103000);
  assert.equal(m.cache.rounds[0].winner, undefined);
  assert.equal(tick(m, 104000, q).who, 'self');
});

test('B2 · loss of footing, movement, knockback, concealment, death and disconnection interrupt immediately', () => {
  for (const patch of [{ x: 2.001 }, { x: .3 }, { kx: .1 }, { kz: -.1 }, { y: 1.5 }, { grounded: false },
    { veilUntil: 108000 }, { respawnAt: 108000 }, { hp: 0 }, { left: true }, { out: true },
    { eliminated: true }, { online: false }]) {
    const m = game(), p = enter(m.players[0]);
    tick(m, 100000);
    Object.assign(p, patch);
    tick(m, 103000);
    assert.equal(p.blastUntil, undefined, JSON.stringify(patch));
    assert.notEqual(publicCache(m, p).since, 100000);
  }
  const m = game(), p = enter(m.players[0]);
  tick(m, 100000);
  m.time = 103000;
  p.hp = 0;
  settle(m, safeSpawn, kit);
  tickCache(m);
  assert.equal(p.respawnAt, 108000);
  assert.equal(m.cache.rounds[0].wonAt, undefined);
  enter(m.players[1]);
  tick(m, 117000);
  assert.match(cacheGuide(view(m, m.players[1])), /时间不足/);
  assert.equal(tick(m, 120000), undefined);
  assert.equal(m.cache.rounds[0].wonAt, undefined);
  assert.equal(m.cache.rounds[0].holds, undefined);
});

test('B2 · pause, checkpoint and takeover retain prizes but never grant a duplicate, even with no bow or a full quiver', () => {
  const m = game();
  m.players[0].bag.arrow = 128;
  const p = win(m);
  assert.equal(p.bow, false);
  assert.ok(blastReady(view(m)));
  assert.match(cacheBuff(view(m)), /爆破箭.*30秒/);
  interruptCache(m, p);
  m.paused = true;
  assert.equal(consumeBlast(m, p), false);
  m.paused = false;
  const checkpoint = saved(m);
  assert.equal(consumeBlast(m, p), true);
  assert.equal(consumeBlast(m, p), false);
  assert.match(cacheGuide(view(m)), /已发射/);
  assert.equal(p.bag.arrow, 128);
  const restored = saved(m);
  tick(restored, 109000);
  assert.equal(hasBlast(restored, restored.players[0]), false);
  tick(checkpoint, 132950);
  assert.ok(hasBlast(checkpoint, checkpoint.players[0]));
  tick(checkpoint, 133000);
  assert.equal(consumeBlast(checkpoint, checkpoint.players[0]), false);
  assert.equal(blastReady(view(checkpoint)), false);
});

test('B2 · blast radius, allies, hidden targets, blind shooter and both faces of an impacted wall', () => {
  const m = game(), [p, ally, a, b] = m.players;
  m.time = 105000;
  const fire = s => detonateCache(m, p, s, terrain(m));
  for (const q of m.players) Object.assign(q, { x: 9, y: .5, z: 0 });
  b.x = 11;
  m.blocks['10,1,0'] = 'wood';
  fire({ x: 9.56, y: 1.35, z: 0, aim: { x: 1, y: 0, z: 0 } });
  assert.deepEqual(m.players.map(q => q.hp), [100, 100, 80, 100]);
  assert.equal(m.blocks['10,1,0'], 'wood');
  delete m.blocks['10,1,0'];
  a.veilUntil = 110000;
  fire({ x: 9, y: 1.35, z: 0 });
  assert.deepEqual([a.hp, b.hp], [80, 80]);
  b.x = 11.001;
  fire({ x: 9, y: 1.35, z: 0 });
  assert.equal(b.hp, 80);
  p.x = 0;
  p.blindUntil = 110000;
  b.x = 9;
  fire({ x: 9, y: 1.35, z: 0 });
  assert.deepEqual([p.hp, ally.hp, a.hp, b.hp], [100, 100, 80, 80]);
  assert.equal(p.stats.damage, 40);
});

test('B2 · a blast removes just the three nearest ordinary cloud bridge cells and clears their mining cursors', () => {
  const m = game(), [p, q] = m.players;
  for (const k of ['10,0,0', '9,0,0', '11,0,0', '10,0,-1', '10,0,1', '10,2,0', '-22,1,0', '0,0,0']) m.blocks[k] = 'cloud';
  Object.assign(m.blocks, { '9,0,1': 'wood', '11,0,1': 'stone', '10,1,1': 'tower' });
  q.mining = { key: '10,0,0' };
  const removed = detonateCache(m, p, { x: 10, y: .4, z: 0, aim: { x: 0, y: -1, z: 0 } }, terrain(m));
  assert.deepEqual(removed.map(c => [c.x, c.z]), [[10, 0], [9, 0], [10, -1]]);
  assert.equal(q.mining, null);
  for (const x of [-23, 0]) detonateCache(m, p, { x, y: 1, z: 0 }, terrain(m));
  assert.equal(m.teams.red.bed, true);
  assert.deepEqual(Object.keys(m.blocks).sort(),
    ['11,0,0', '10,0,1', '10,2,0', '-22,1,0', '0,0,0', '9,0,1', '11,0,1', '10,1,1'].sort());
});

test('B2 · shield absorbs after mitigation, reports true HP loss and preserves knockback and cooldown', () => {
  const m = game(1), p = win(m), e = m.players[2];
  p.shieldUntil = 108000;
  p.armor = 1;
  assert.equal(damage(m, e, p, 20, 'arrow'), 0);
  assert.equal(p.cacheShield, 14);
  assert.equal(damage(m, e, p, 50, 'tnt'), 2);
  assert.equal(p.hp, 98);
  assert.equal(e.stats.damage, 2);
  assert.equal(p.cacheShieldUntil, undefined);
  const n = game(1), q = win(n), attacker = enter(n.players[2], 1);
  const hit = melee(n, attacker, q);
  assert.ok(hit.ok);
  assert.equal(hit.damage, 0);
  assert.equal(hit.pushes.length, 1);
  assert.equal(q.enemyDamage, null);
  assert.equal(attacker.stats.damage, undefined);
  assert.equal(melee(n, attacker, q).ok, false);
  assert.equal(q.cacheShield, undefined);
  assert.equal(q.feedback.at(-1).value, 20);
});

test('B2 · shield expires exactly at twelve seconds and never blocks storm, falling, or carries to another life', () => {
  const m = game(1), p = win(m), e = m.players[2];
  assert.equal(damage(m, null, p, 5, 'storm'), 5);
  assert.equal(damage(m, null, p, 10, 'void'), 10);
  assert.equal(p.cacheShield, 20);
  p.protectedUntil = 104000;
  assert.equal(combatHit(m, e, p, 20, 'arrow'), false);
  tick(m, 114950);
  assert.equal(combatHit(m, e, p, 10, 'arrow'), true);
  assert.equal(p.cacheShield, 10);
  tick(m, 115000);
  assert.equal(damage(m, e, p, 20, 'arrow'), 20);
  assert.equal(p.cacheShield, undefined);
  for (const seed of [0, 1]) {
    const n = game(seed), q = win(n);
    q.y = -9;
    settle(n, safeSpawn, kit);
    assert.equal(q.hp, 0);
    assert.equal(q.cacheShieldUntil, undefined);
    assert.equal(q.blastUntil, undefined);
  }
});

function mines(factory = false, held = 0) {
  const m = game(2);
  m.teams.red.upgrades.factory = factory;
  const iron = m.mines.find(g => g.id === 'red-iron');
  const gold = m.mines.find(g => g.id === 'red-gold');
  iron.count = held;
  iron.nextAt = held === iron.cap ? null : 103000 + (factory ? 500 : 1000);
  gold.nextAt = 103000 + (factory ? 3000 : 6000);
  return { m, iron, gold };
}

for (const factory of [true, false]) test('B2 · exact twenty-second iron and gold work budget, factory=' + factory, () => {
  const { m, iron, gold } = mines(factory);
  const p = win(m), q = m.players[1];
  assert.equal(iron.count, 4);
  assert.equal(p.bag.iron, 0);
  assert.equal(publicCache(m, q).boostUntil, 123000);
  assert.equal(publicCache(m, m.players[2]).boostUntil, undefined);
  assert.match(cacheBuff(view(m, q)), factory ? /×2 / : /×1.5 /);
  p.hp = 0;
  settle(m, safeSpawn, kit);
  Object.assign(q, { x: iron.x, z: iron.z });
  for (let t = 103000; t <= 123000; t += 50) {
    m.time = t;
    mineTick(m);
    tickCache(m);
  }
  assert.equal(q.bag.iron, 4 + (factory ? 40 : 30));
  assert.equal(gold.count, factory ? 6 : 5);
  assert.equal(iron.nextAt, 123000 + (factory ? 500 : 1000));
  assert.equal(gold.nextAt, 123000 + (factory ? 1000 : 6000));
  assert.equal(publicCache(m, q), undefined);
});

test('B2 · partial cycles, capped supply and round-trip persistence keep the usual full-mine restart rule', () => {
  for (const held of [30, 32]) {
    const { m, iron } = mines(false, held);
    win(m);
    assert.equal(iron.count, 32);
    assert.equal(iron.nextAt, null);
    assert.equal(publicCache(m, m.players[0]).added, 32 - held);
    const n = saved(m), q = n.players[1];
    Object.assign(q, { x: iron.x, z: iron.z });
    n.time = 122500;
    mineTick(n);
    tickCache(n);
    assert.equal(q.bag.iron, 32);
    assert.equal(n.mines.find(g => g.id === 'red-iron').nextAt, 123250);
  }
  const { m, iron, gold } = mines();
  iron.nextAt = 103750;
  gold.nextAt = 104500;
  win(m);
  assert.equal(iron.nextAt, 103500);
  assert.equal(gold.nextAt, 104000);
  const n = saved(m);
  tick(n, 108000);
  assert.equal(n.mines.find(g => g.id === 'red-iron').count, 4);
});

test('B2 · guide and nonblocking model show the same countdown, progress, prize and enemy shield expiry', () => {
  const m = game(1), p = enter(m.players[0]), e = m.players[2];
  const boxes = [], labels = [], circles = [];
  const renderer = { box: (...v) => boxes.push(v), label: (...v) => labels.push(v), circle: v => circles.push(v) };
  tick(m, 95000);
  assert.match(cacheGuide(view(m)), /中岛宝箱.*临时护盾.*5秒后开启/);
  drawCache(renderer, view(m));
  assert.equal(boxes.length, 0);
  tick(m, 100000);
  tick(m, 102000);
  drawCache(renderer, view(m));
  assert.deepEqual(circles.at(-1), { x: 0, z: 1, radius: 2 });
  assert.ok(boxes.length > 0);
  assert.match(cacheGuide(view(m)), /站稳 2 \/ 3秒.*value="2000"/);
  boxes.length = 0;
  tick(m, 103000);
  drawCache(renderer, view(m, e));
  assert.equal(boxes.length, 0);
  assert.equal(labels.at(-1)[3], '护盾 12秒');
  assert.match(cacheBuff(view(m, p)), /护盾 20/);
  tick(m, 115000);
  assert.equal(cacheBuff(view(m)), '');
  assert.equal(cacheGuide(view(m)), '');
});
