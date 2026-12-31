import test from 'node:test';
import assert from 'node:assert/strict';
import { action, advance, createGame, readInput, terrain } from '../scripts/server/arcadeGame.js';
import { visibleGame } from '../scripts/server/arcadeSession.js';
import { BASES } from '../scripts/sky/board.js';
import { CACHE_SITE } from '../scripts/sky/cache.js';
import { controls } from '../scripts/arcade/panels.js';
import { finishRound, nextSeries } from '../scripts/sky/series.js';

function start({ seed = 0, size = 2, variant = 'magic', bestOf = 1 } = {}) {
  const players = Array.from({ length: size * 2 }, (_, i) => ({ id: 's' + i, team: i < size ? 'red' : 'blue' }));
  const m = createGame({ mode: 'bed', id: 'fort', size, seed, variant, bestOf }, players);
  Object.assign(m, { stage: 'play', countdown: 0 });
  for (const p of m.players) {
    Object.assign(p, BASES[p.team].shop);
    p.bag.diamond = 10;
  }
  return m;
}
const buy = (m, p, item) => action(m, p, { type: 'bastion', item, seq: p.seq + 1 });
const stand = (p, x, z) => Object.assign(p, { x, y: .5, z, grounded: true });
const charge = { attack: true, bow: true };
function step(m, until, p, data) {
  const inputs = new Map();
  if (data) inputs.set(p.id, readInput({ yaw: Math.PI / 2, ...data }));
  while (m.time < until) assert.equal(advance(m, inputs), null);
}

test('C1 play · two simultaneous purchase attempts, retries and restored receipts charge exactly once per team item', () => {
  const m = start(), [p, q, enemy] = m.players;
  const a = { type: 'bastion', item: 'north', seq: 1, target: 'blue' };
  const response = action(m, p, a);
  assert.ok(response.ok);
  assert.equal(buy(m, q, 'south').ok, false);
  assert.equal(m.bastion.red.tower.x, -23);
  assert.equal(m.bastion.blue.tower, undefined);
  assert.deepEqual(action(m, p, a), response);
  assert.equal(action(m, p, { ...a, item: 'south' }).ok, false);
  assert.equal(buy(m, q, 'shield').ok, true);
  assert.equal(buy(m, p, 'shield').ok, false);
  assert.deepEqual([p.bag.diamond, q.bag.diamond], [6, 7]);
  step(m, 3750);
  const n = JSON.parse(JSON.stringify(m));
  assert.deepEqual(action(n, n.players[0], a), response);
  assert.equal(n.players[0].bag.diamond, 6);
  for (const viewer of [p, q, enemy]) {
    const v = visibleGame(n, n.players.find(r => r.id === viewer.id));
    assert.equal(v.bastion.red.shieldUntil, 8000);
    assert.equal(v.bastion.red.shieldAt, viewer === enemy ? undefined : 60000);
    assert.match(controls({ m: v, item: 'cloud' }).info, /红床盾 5秒/);
  }
  step(n, 8000);
  assert.equal(visibleGame(n, n.players[2]).bastion.red.shieldUntil, undefined);
});

test('C1 play · unupgraded melee destroys a tower in three hits but never through cover', () => {
  for (const size of [1, 2]) {
    const m = start({ size }), p = m.players[0], e = m.players[size];
    assert.ok(buy(m, p, 'north').ok);
    stand(e, -20.5, -5);
    assert.equal(e.sword, 0);
    m.blocks['-22,2,-5'] = 'wood';
    step(m, 600, e, { attack: true });
    assert.equal(m.bastion.red.tower.hp, 60);
    delete m.blocks['-22,2,-5'];
    step(m, 650, e, { attack: true });
    assert.equal(m.bastion.red.tower.hp, 40);
    step(m, 1250, e, { attack: true });
    assert.equal(m.bastion.red.tower.hp, 20);
    step(m, 1850, e, { attack: true });
    assert.equal(m.bastion.red.tower, undefined);
    assert.equal(m.bastion.red.towerAt, 31850);
    for (const y of [1, 2, 3]) assert.equal(terrain(m)(-23, y, -5), null);
    assert.equal(buy(m, p, 'south').ok, false);
    assert.equal(e.stats.damage, undefined);
  }
});

test('C1 play · bow shots remove the opposing tower, while mining, TNT, and same-team shots leave it intact', () => {
  const m = start(), [p, q, e] = m.players;
  assert.ok(buy(m, p, 'north').ok);
  stand(e, -20, -5);
  step(m, 2000, e, { dig: true });
  assert.equal(e.mining, null);
  assert.equal(m.bastion.red.tower.hp, 60);
  m.shots.push({ x: -22, y: 2, z: -5, type: 'tnt', owner: e.id, team: 'blue', at: 2050 });
  step(m, 2050);
  assert.equal(m.bastion.red.tower.hp, 60);
  stand(e, -20, 3);
  stand(q, -20, -5);
  q.bow = true;
  q.bag.arrow = 1;
  step(m, 3300, q, charge);
  assert.equal(q.bag.arrow, 0);
  assert.equal(m.bastion.red.tower.hp, 60);
  Object.assign(q, BASES.red.shop);
  stand(e, -20, -5);
  e.bow = true;
  e.bag.arrow = 3;
  step(m, 6600, e, charge);
  assert.equal(e.bag.arrow, 0);
  assert.equal(m.bastion.red.tower, undefined);
});

test('C1 play · mid-channel bed shield cancels all progress, still permits mining a bed shell, then a fresh 2.5s dig', () => {
  const m = start(), [p, , e] = m.players;
  stand(e, -21, 0);
  const dig = { dig: true, pitch: -Math.atan2(1.05, 2) };
  step(m, 2450, e, dig);
  assert.equal(e.dig.start, 50);
  assert.equal(visibleGame(m, p).threat, true);
  assert.ok(buy(m, p, 'shield').ok);
  assert.equal(e.dig, null);
  assert.equal(visibleGame(m, p).threat, false);
  assert.match(controls({ m: visibleGame(m, p) }).alert, /床盾已开启，拆床已中断/);
  step(m, 3000, e, dig);
  assert.equal(e.dig, null);
  stand(e, -20, 0);
  m.blocks['-22,1,0'] = 'cloud';
  step(m, 4550, e, dig);
  assert.equal(m.blocks['-22,1,0'], undefined);
  assert.equal(m.teams.red.bed, true);
  stand(e, -21, 0);
  step(m, 10400, e, dig);
  assert.equal(e.dig, null);
  step(m, 10450);
  step(m, 12950, e, dig);
  assert.equal(m.teams.red.bed, true);
  assert.equal(e.dig.start, 10500);
  step(m, 13000, e, dig);
  assert.equal(m.teams.red.bed, false);
  assert.equal(buy(m, p, 'north').ok, false);
  assert.equal(buy(m, p, 'shield').ok, false);
});

test('C1 play · forced bed expiry at 600s wins over a new shield and even a shot arriving that tick', () => {
  const m = start(), [p, , e] = m.players;
  m.time = 598300;
  assert.ok(buy(m, p, 'north').ok && buy(m, p, 'shield').ok);
  assert.equal(m.bastion.red.shieldUntil, 600000);
  stand(e, -20, -5);
  step(m, 599950);
  assert.equal(m.bastion.arrows.length, 1);
  assert.equal(e.hp, 100);
  step(m, 600000);
  assert.equal(m.bastion.arrows.length, 0);
  assert.equal(e.hp, 100);
  assert.deepEqual(m.bastion.red, {});
  assert.equal(terrain(m)(-23, 2, -5), null);
  assert.equal(m.teams.red.bed, false);
  assert.equal(m.teams.blue.bed, false);
  assert.equal(buy(m, p, 'shield').ok, false);
  m.time = 899950;
  assert.ok(advance(m, new Map()).reason);
});

for (const target of ['tower', 'bed', 'cloud', 'stone']) {
  test('C1 × B2 · actual cache blast shot cannot destroy ' + target, () => {
    const m = start(), [p, , e] = m.players;
    m.time = 99950;
    Object.assign(e, CACHE_SITE);
    step(m, 103000);
    assert.equal(e.blastUntil, 133000);
    const tower = target === 'tower';
    if (tower) assert.ok(buy(m, p, 'north').ok);
    if (target === 'cloud' || target === 'stone') m.blocks['-22,1,0'] = target;
    stand(e, -20, tower ? -5 : 0);
    const pitch = tower ? 0 : -Math.atan2(1.05, target === 'bed' ? 3 : 2);
    step(m, 104050, e, { ...charge, pitch });
    assert.equal(m.shots[0].blast, true);
    step(m, 104300);
    assert.equal(m.shots.length, 0);
    assert.equal(e.blastUntil, undefined);
    assert.equal(m.teams.red.bed, true);
    if (tower) assert.equal(m.bastion.red.tower.hp, 60);
    if (target === 'cloud' || target === 'stone') assert.equal(m.blocks['-22,1,0'], target);
  });
}

test('C1 × B2 · death of the cache holder cannot shorten or extend team production', () => {
  const m = start({ seed: 2 }), [p, collector] = m.players;
  const mine = m.mines.find(g => g.id === 'red-iron');
  m.time = 99950;
  Object.assign(p, CACHE_SITE);
  stand(collector, mine.x, mine.z);
  step(m, 103000);
  assert.equal(visibleGame(m, collector).cache.boostUntil, 123000);
  const iron = collector.bag.iron;
  p.y = -10;
  step(m, 103050);
  assert.equal(p.deaths, 1);
  assert.equal(visibleGame(m, collector).cache.boostUntil, 123000);
  step(m, 123000);
  assert.equal(collector.bag.iron - iron, 34);
  assert.equal(m.teams.red.cacheBoostUntil, undefined);
  step(m, 124000);
  assert.equal(collector.bag.iron - iron, 35);
});

test('C1 × B1 · next series round starts with neither tower, shield, cooldown nor old projectiles', () => {
  const m = start({ bestOf: 3 }), [p, , e] = m.players;
  buy(m, p, 'north');
  buy(m, p, 'shield');
  stand(e, -20, -5);
  step(m, 1500);
  assert.equal(m.bastion.arrows.length, 1);
  assert.equal(finishRound(m, { winner: 'red', reason: '结束' }), null);
  assert.equal(visibleGame(m, p).bastion, undefined);
  m.series.wait = 0;
  const next = nextSeries(m, 'second', 4, createGame);
  assert.deepEqual(next.bastion, { red: {}, blue: {}, arrows: [] });
  assert.deepEqual(next.blocks, {});
  assert.equal(next.players[0].bag.diamond, 0);
});

test('C1 play · continuing to hold dig past the shield needs a release and a new channel',()=>{
  const m=start(),[p,,e]=m.players;
  stand(e,-21,0);
  const dig={dig:true,pitch:-Math.atan2(1.05,2)};
  step(m,2400,e,dig);
  assert.ok(e.dig);
  assert.ok(buy(m,p,'shield').ok);
  step(m,13400,e,dig);
  assert.equal(m.teams.red.bed,true);
  assert.equal(e.dig,null);
  assert.equal(e.shieldHold,'red');
  step(m,13450);
  assert.equal(e.shieldHold,undefined);
  step(m,15950,e,dig);
  assert.equal(m.teams.red.bed,true);
  step(m,16000,e,dig);
  assert.equal(m.teams.red.bed,false);
});
