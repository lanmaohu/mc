import test from 'node:test';
import assert from 'node:assert/strict';
import { BASES, ground, safeSpawn } from '../scripts/sky/board.js';
import { buy, kit, quote } from '../scripts/sky/economy.js';
import { chestPoint, clearTactics, PINGS, tacticalAction, tacticView, tickTactics } from '../scripts/sky/tactics.js';
import { damage, teamTick } from '../scripts/sky/powers.js';
import { settle } from '../scripts/sky/round.js';
import { createGame } from '../scripts/server/arcadeGame.js';
import { btn } from '../scripts/arcade/panels.js';
import { marketSheet, marketClick } from '../scripts/arcade/market.js';

function game(size = 2, variant = 'classic') {
  const players = Array.from({length: size * 2}, (_, i) => ({ id: 's' + i, team: i < size ? 'red' : 'blue' }));
  const m = createGame({ id: 'test-match', mode: 'bed', variant, size }, players);
  m.stage = 'play';
  for (const p of m.players) Object.assign(p, BASES[p.team].shop);
  return m;
}

test('exact, short by one, maximum, oversized and unique purchases preserve money and stack invariants', () => {
  const m = game(), p = m.players[0], shop = BASES.red.shop;
  p.bag.iron = 15;
  const order = { type: 'buy', item: 'cloud', n: 4, seq: 1 };
  const q = quote(m, p, order.item, shop, order.n);
  assert.deepEqual([q.max, q.cost, q.shortage], [3, 16, 1]);
  assert.equal(tacticalAction(m, p, order).ok, false);
  assert.deepEqual([p.bag.iron, p.bag.cloud], [15, 16]);
  assert.equal(tacticalAction(m, p, { ...order, n: q.max, seq: 2 }).ok, true);
  assert.deepEqual([p.bag.iron, p.bag.cloud], [3, 64]);
  p.bag.iron = 16;
  assert.ok(tacticalAction(m, p, { ...order, seq: 3 }).ok);
  assert.deepEqual([p.bag.iron, p.bag.cloud], [0, 128]);
  p.bag.iron = 100;
  assert.equal(tacticalAction(m, p, { ...order, seq: 4 }).ok, false);
  for (const n of [-1, 0, 0.5, '4', null, 5, 9e17]) {
    assert.equal(tacticalAction(m, p, { ...order, n, item: 'stone' }).ok, false);
  }
  assert.deepEqual([p.bag.iron, p.bag.cloud, p.bag.stone], [100, 128, 0]);
  p.bag.gold = 50;
  assert.equal(tacticalAction(m, p, { ...order, item: 'bow', n: 2 }).ok, false);
  assert.equal(p.bag.gold, 50);
  assert.equal(tacticalAction(m, p, { ...order, item: 'bow', n: 1 }).ok, true);
  assert.equal(tacticalAction(m, p, { ...order, item: 'bow', n: 1 }).ok, false);
  assert.equal(p.bag.gold, 38);
});

test('five repeats, snapshot restore, mismatched quantity and stale match cannot repurchase a batch', () => {
  let m = game(), p = m.players[0];
  p.bag.gold = 64;
  const order = (n = 4, id = m.id) => buy(m, p, 'wood', 'request-id', BASES.red.shop, id, n);
  const receipt = order();
  assert.equal(receipt.qty, 32);
  assert.equal(receipt.cost, 16);
  for (let i = 0; i < 5; i++) assert.deepEqual(order(), receipt);
  m = JSON.parse(JSON.stringify(m));
  p = m.players[0];
  assert.deepEqual(order(), receipt);
  assert.equal(order(2).ok, false);
  assert.equal(order(4, 'another-match').ok, false);
  assert.deepEqual([p.bag.gold, p.bag.wood], [48, 32]);
});

function chest(m, p, target, origin, n = 1, item = 'diamond') {
  return tacticalAction(m, p, { type: 'chest', item, target, origin, n }).ok;
}

test('simultaneous last-item claim, private/team isolation, death, player exit and terminal cleanup', () => {
  const m = game(), [a, b, c] = m.players;
  a.bag.diamond = 2;
  assert.ok(chest(m, a, 'private', 'store'));
  assert.ok(chest(m, a, 'team', 'store'));
  assert.equal(chest(m, b, 'private', 'take'), false);
  assert.equal(tacticView(m, b).privateBox.diamond, 0);
  assert.equal(tacticView(m, b).teamBox.diamond, 1);
  assert.equal(tacticView(m, c).teamBox.diamond, 0);
  assert.equal(chest(m, c, 'team', 'take'), false);
  const wins = [a, b].map(p => chest(m, p, 'team', 'take'));
  assert.deepEqual(wins, [true, false]);
  assert.equal(a.bag.diamond + b.bag.diamond, 1);
  assert.ok(chest(m, a, 'team', 'store'));
  a.hp = 0;
  settle(m, safeSpawn, kit);
  assert.equal(chest(m, a, 'private', 'take'), false);
  m.time = 5000;
  settle(m, safeSpawn, kit);
  Object.assign(a, chestPoint('red'));
  assert.ok(chest(m, a, 'private', 'take'));
  assert.equal(a.bag.diamond, 1);
  a.left = true;
  assert.ok(chest(m, b, 'team', 'take'));
  assert.equal(b.bag.diamond, 1);
  clearTactics(m);
  assert.equal(a.chest, undefined);
  assert.equal(m.teams.red.chest, undefined);
  const next = game();
  assert.equal(tacticView(next, next.players[0]).teamBox.diamond, 0);
});

test('each currency caps at 128, only within 3 blocks of own chest, no team box in singles', () => {
  const m = game(1), p = m.players[0], point = chestPoint(p.team);
  assert.equal(tacticView(m, p).teamBox, null);
  for (const ore of ['iron', 'gold', 'diamond', 'emerald']) {
    p.bag[ore] = 129;
    Object.assign(p, chestPoint('blue'));
    assert.equal(chest(m, p, 'private', 'store', 1, ore), false);
    Object.assign(p, point, { x: point.x + 3.01 });
    assert.equal(chest(m, p, 'private', 'store', 128, ore), false);
    p.x = point.x + 3;
    assert.equal(chest(m, p, 'team', 'store', 1, ore), false);
    assert.equal(chest(m, p, 'private', 'store', -1, ore), false);
    assert.ok(chest(m, p, 'private', 'store', 128, ore));
    assert.equal(chest(m, p, 'private', 'store', 1, ore), false);
    assert.deepEqual([p.bag[ore], p.chest[ore]], [1, 128]);
  }
  assert.equal(chest(m, p, 'private', 'store', 1, 'cloud'), false);
  assert.equal(chest(m, p, 'private', 'take', 1, '__proto__'), false);
  assert.equal(chest(m, p, 'private', 'take', 1, 'toString'), false);
});

test('five team markers are private and expire on the game clock, without exposing coordinates', () => {
  const m = game(), [a, b, c] = m.players;
  a.veilUntil = 99999;
  for (const [id, text] of Object.entries(PINGS)) {
    const send = () => tacticalAction(m, a, { type: 'ping', item: id });
    assert.ok(send().ok);
    assert.equal(tacticView(m, a).ping, null);
    assert.equal(tacticView(m, c).ping, null);
    assert.deepEqual(tacticView(m, b).ping, { text, until: m.time + 5000 });
    m.time += 1999;
    assert.equal(send().ok, false);
    m.time++;
  }
  m.time += 2999;
  assert.ok(tacticView(m, b).ping);
  m.time++;
  assert.equal(tacticView(m, b).ping, null);
  tickTactics(m);
  assert.equal(a.ping, undefined);
  b.left = true;
  assert.equal(tacticalAction(m, a, { type: 'ping', item: 'help' }).ok, false);
});

function trap(m, p, item) {
  return tacticalAction(m, p, { type: 'trap', item }).ok;
}

test('trap availability, cost, range, unique slots and visibility', () => {
  for (const size of [1, 2]) for (const variant of ['classic', 'magic']) {
    const m = game(size, variant), p = m.players[0];
    const unlocked = size === 2 || variant === 'magic';
    p.bag.diamond = 8;
    p.x += 3.01;
    assert.equal(trap(m, p, 'ice'), false);
    p.x = BASES.red.shop.x;
    assert.equal(trap(m, p, 'ice'), unlocked);
    assert.equal(trap(m, p, 'ice'), false);
    assert.equal(trap(m, p, 'blind'), unlocked);
    assert.equal(trap(m, p, 'weak'), unlocked);
    assert.equal(p.bag.diamond, unlocked ? 0 : 8);
    assert.deepEqual(tacticView(m, p).traps, unlocked ? ['ice', 'blind', 'weak'] : []);
    assert.deepEqual(tacticView(m, m.players[size]).traps, []);
  }
});

test('seat order, FIFO, alarm independence and 4s base / 10s player cooldowns require fresh crossings', () => {
  const m = game(), [a, , c, d] = m.players;
  a.bag.diamond = 8;
  for (const id of ['ice', 'blind', 'weak']) assert.ok(trap(m, a, id));
  m.teams.red.upgrades.alarm = true;
  const border = (at, x, z) => {
    m.time = at;
    c.x = x; d.x = z;
    tickTactics(m);
    return teamTick(m, ground);
  };
  assert.deepEqual(border(100, -20, -20), ['red']);
  assert.deepEqual([c.slowUntil, d.slowUntil, m.teams.red.traps.length], [4100, 0, 2]);
  border(200, -19, -19);
  border(300, -20, -20);
  assert.equal(c.slowUntil, 4100);
  border(4050, -19, -19);
  border(4100, -20, -20);
  assert.equal(c.blindUntil, 0);
  assert.equal(d.blindUntil, 7100);
  border(8100, -19, -19);
  border(8150, -20, -20);
  assert.equal(m.teams.red.traps.length, 1);
  border(10100, -20, -20);
  assert.equal(m.teams.red.traps.length, 1);
  border(10150, -19, -20);
  assert.deepEqual(border(10200, -20, -20), ['red']);
  assert.equal(c.weakUntil, 15200);
  assert.deepEqual(m.teams.red.traps, []);
});

test('weakness only affects direct melee and arrow damage, ends on time and cannot extend on repeat entry', () => {
  const m = game(), [a, , c] = m.players;
  c.weakUntil = 5000;
  for (const kind of ['arrow', 'melee', 'fireball', 'tnt', 'storm', 'void']) {
    a.hp = 100;
    assert.equal(damage(m, c, a, 20, kind), ['arrow', 'melee'].includes(kind) ? 14 : 20);
  }
  m.time = 5000;
  assert.equal(damage(m, c, a, 20, 'arrow'), 20);
});

test('shop shows mode-limited tabs, editable favorites, max quote and one dispatch per confirmation', () => {
  const m = game(), me = m.players[0], actions = [];
  me.bag.iron = 28;
  const a = { m: { ...m, me, tactics: tacticView(m, me) }, setPage() {}, paint() {}, toast() {},
    action(type, args) { actions.push([type, args]); } };
  const click = key => assert.equal(marketClick(a, key), true);
  const sheet = () => marketSheet(a, btn);
  for (const tab of ['常用', '建筑', '武器', '防御', '道具', '团队']) assert.ok(sheet().body.includes(tab));
  assert.doesNotMatch(sheet().body, /火焰弹/);
  click('market/star/pick');
  assert.equal(a.market.stars.length, 6);
  assert.equal(a.market.stars.includes('pick'), false);
  click('market/star/heal');
  click('market/star/pick');
  assert.equal(a.market.stars.includes('pick'), true);
  click('market/defaults');
  assert.equal(a.market.stars.includes('heal'), true);
  click('market/tab/team');
  assert.match(sheet().body, /基地陷阱/);
  click('market/tab/blocks');
  click('buy/cloud');
  click('market/count/max');
  assert.match(sheet().body, /7 组，共 112 件/);
  assert.match(sheet().foot, /支付 28 铁/);
  click('market/pay');
  click('market/pay');
  assert.deepEqual(actions, [['buy', { item: 'cloud', n: 7 }]]);
  click('market/box/team');
  click('market/ore/diamond');
  assert.match(sheet().body, /团队箱/);
  click('market/pings');
  assert.match(sheet().body, /敌人偷家/);
});
