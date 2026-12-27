import assert from 'node:assert/strict';
import test from 'node:test';
import { buy, catalog, digTime, kit, makeMines, mineTick, quote } from '../scripts/sky/economy.js';

const shop = { x: -26, y: 0.5, z: -4, team: 'red' };

function game() {
  return {
    id: 'game', time: 0, size: 2, variant: 'magic',
    teams: { red: { upgrades: {} }, blue: { upgrades: {} } },
    players: ['red', 'red', 'blue', 'blue'].map((team, i) =>
      kit({ ...shop, id: 'p' + i, hp: 100, team })),
    mines: makeMines(['iron', 'gold', 'diamond', 'emerald'].map((kind, i) => ({
      id: kind, kind, team: i < 2 ? 'red' : null, x: 0, y: 0.5, z: i * 5,
    }))),
  };
}

test('mode restrictions, exact costs, atomic stack limits and invalid ids', () => {
  const m = game(), p = m.players[0];
  assert.equal(catalog(m).length, 21);
  m.variant = 'classic';
  assert.equal(catalog(m).length, 17);
  assert.equal(quote(m, p, 'pearl', shop).ok, false);
  m.size = 1;
  assert.equal(catalog(m).length, 11);
  assert.equal(quote(m, p, 'aura', shop).ok, false);
  assert.equal(quote(m, p, 'cloud', shop).shortage, 4);
  assert.equal(quote(m, p, '__proto__', shop).ok, false);
  m.variant = 'magic';
  for (const item of catalog(m)) {
    const { id, currency, price, qty, cap, team, slot } = item;
    const player = kit({ ...shop, id, hp: 100 });
    player.bag[currency] = price;
    if (!slot && !team) {
      player.bag[id] = cap - qty + 1;
      assert.equal(buy(m, player, id, 'overflow', shop).ok, false);
      assert.equal(player.bag[currency], price);
      player.bag[id] = cap - qty;
    }
    assert.ok(buy(m, player, id, 'buy', shop).ok, id);
    assert.equal(player.bag[currency], 0);
    assert.equal(quote(m, player, id, shop).held, cap);
  }
});

test('receipts survive lost acks and reconnects, requests are scoped to match and seat', () => {
  let m = game();
  const [a, b] = m.players;
  a.bag.iron = b.bag.iron = 4;
  const receipt = buy(m, a, 'cloud', 7, shop);
  assert.ok(receipt.ok);
  assert.equal(a.bag.cloud, 32);
  assert.ok(buy(m, b, 'cloud', 7, shop).ok);
  m = JSON.parse(JSON.stringify(m));
  const p = m.players[0];
  for (let i = 0; i < 5; i++) assert.deepEqual(buy(m, p, 'cloud', 7, shop), receipt);
  assert.equal(p.bag.cloud, 32);
  assert.equal(p.bag.iron, 0);
  assert.equal(buy(m, p, 'wood', 7, shop).ok, false);
  assert.equal(buy(m, p, 'cloud', 7, shop, 'oldGame').ok, false);
  assert.equal(buy(m, p, 'cloud', 8, shop).ok, false);
  p.bag.iron = 8;
  assert.equal(buy(m, p, 'cloud', 8, shop).ok, false);
  p.x += 3.01;
  assert.equal(buy(m, p, 'cloud', 9, shop).ok, false);
  p.x = shop.x + 3;
  assert.equal(buy(m, p, 'cloud', 10, { ...shop, team: 'blue' }).ok, false);
  p.hp = 0;
  assert.equal(buy(m, p, 'cloud', 11, shop).ok, false);
  assert.equal(p.bag.iron, 8);
  p.hp = 100;
  assert.ok(buy(m, p, 'cloud', 12, shop).ok);
});

test('same-step teammates pay once, upgrade stays when buyer leaves', () => {
  const m = game(), [p, q] = m.players;
  p.bag.diamond = q.bag.diamond = 4;
  assert.ok(buy(m, p, 'sharp', 1, shop).ok);
  assert.match(buy(m, q, 'sharp', 1, shop).reason, /队友已购买/);
  assert.equal(p.bag.diamond + q.bag.diamond, 4);
  p.left = true;
  kit(q);
  assert.ok(m.teams.red.upgrades.sharp);
  assert.deepEqual(m.teams.blue.upgrades, {});
});

test('armor, pick and haste persist, equipment downgrade blocked, bed time unchanged', () => {
  const m = game(), p = m.players[0];
  Object.assign(p.bag, { gold: 40, diamond: 8, emerald: 10 });
  for (const id of ['ironArmor', 'diamondArmor', 'pick', 'haste', 'sword', 'bow', 'veil']) {
    assert.ok(buy(m, p, id, id, shop).ok, id);
  }
  assert.equal(p.bag.arrow, 0);
  assert.equal(buy(m, p, 'ironArmor', 'downgrade', shop).ok, false);
  assert.equal(buy(m, p, 'diamondArmor', 'duplicate', shop).ok, false);
  kit(p);
  assert.equal(p.bag.cloud, 16);
  assert.equal(Object.values(p.bag).reduce((a, b) => a + b), 16);
  assert.deepEqual([p.armor, p.pick, p.sword, p.bow], [2, 1, 0, false]);
  assert.deepEqual(['cloud', 'wood', 'stone', 'bed'].map(k => digTime(m, p, k)), [200, 500, 800, 2500]);
});

test('empty start, no backlog for full mines, enemy can collect, upgrade applies next cycle', () => {
  const m = game(), p = m.players[2], [iron, gold] = m.mines;
  assert.deepEqual(mineTick(m), []);
  assert.equal(iron.count, 0);
  m.time = 950;
  m.teams.red.upgrades.factory = true;
  mineTick(m);
  assert.equal(iron.nextAt, 1000);
  m.time = 1000;
  mineTick(m);
  assert.equal(iron.nextAt, 1500);
  assert.equal(gold.nextAt, 6000);
  m.time = 120000;
  mineTick(m);
  assert.deepEqual(m.mines.map(g => g.count), [32, 12, 4, 4]);
  assert.ok(m.mines.every(g => g.nextAt === null));
  Object.assign(p, { x: 1.5, z: 0 });
  m.time = 180000;
  assert.equal(mineTick(m).length, 32);
  assert.equal(p.bag.iron, 32);
  assert.equal(iron.nextAt, 180500);
  assert.deepEqual(mineTick(m), []);
});

test('acceleration first completes the old cycle at exactly 180s and 360s', () => {
  const m = game(), [, , diamond, emerald] = m.mines;
  Object.assign(m.players[0], { x: 0, z: 10 });
  Object.assign(m.players[1], { x: 0, z: 15 });
  for (m.time = 0; m.time <= 180000; m.time += 1000) mineTick(m);
  assert.equal(m.players[0].bag.diamond, 9);
  assert.equal(diamond.nextAt, 195000);
  for (; m.time <= 360000; m.time += 1000) mineTick(m);
  assert.equal(m.players[1].bag.emerald, 12);
  assert.equal(emerald.nextAt, 380000);
});

test('first arrival wins, simultaneous arrivals sorted by distance, exact ties alternate', () => {
  const m = game(), [a, b, c] = m.players;
  Object.assign(a, { x: 1.4, z: 0 });
  mineTick(m);
  Object.assign(b, { x: 0, z: 0 });
  m.time = 1000;
  assert.equal(mineTick(m)[0].id, a.id);
  a.x = b.x = 2;
  m.time += 50;
  mineTick(m);
  a.x = b.x = 0;
  Object.assign(c, { x: 1, z: 0 });
  for (m.time = 2000; m.time <= 9000; m.time += 1000) mineTick(m);
  assert.deepEqual([a.bag.iron, b.bag.iron, c.bag.iron], [5, 4, 0]);
  m.paused = true;
  m.time += 1000;
  assert.deepEqual(mineTick(m), []);
});
