import assert from 'node:assert/strict';
import test from 'node:test';
import { action, advance, createGame, readInput } from '../scripts/server/arcadeGame.js';
import { visibleGame } from '../scripts/server/arcadeSession.js';
import { BASES } from '../scripts/sky/board.js';
import { blockTime } from '../scripts/sky/defense.js';
import { phase } from '../scripts/sky/round.js';
import { DEFAULT_RULES } from '../scripts/sky/workshopRules.js';

const sample = { bedMinute: 5, firstChestSec: 60, chestIntervalSec: 60, towerDamage: 16 };
const seats = [{ id: 'r', team: 'red' }, { id: 'b', team: 'blue' }];
const options = { id: 'custom', mode: 'bed', variant: 'magic', size: 1, seed: 42 };
const solo = { practice: 'solo', difficulty: 'normal' };

function start(changes, practice = false) {
  const workshop = { format: 1, version: 1, name: '测试', author: '玩家', rules: { ...DEFAULT_RULES, ...changes } };
  const m = createGame({ ...options, workshop, ...(practice ? solo : {}) }, practice ? seats.slice(0, 1) : seats);
  return Object.assign(m, { stage: 'play', countdown: 0 });
}

// Advance one authoritative step at a time boundary, without simulating
// hundreds of idle seconds or forcing a bot to keep an opponent alive.
function stepAt(m, time) {
  m.time = time - 50;
  return advance(m, new Map());
}

test('SKY-04 · only valid single-round magic sessions get an isolated rules snapshot', () => {
  const w = { format: 1, rules: { ...DEFAULT_RULES, ...sample } };
  const m = createGame({ ...options, workshop: w }, seats);
  const official = createGame(options, seats);
  w.rules.bedMinute = 12;
  assert.equal(m.workshop.rules.bedMinute, 5);
  assert.equal(m.mapId, 'palace');
  assert.equal(m.mapChoice, 'palace');
  for (const extra of [
    { workshop: null }, { workshop: { ...w, format: 2 } },
    { workshop: { ...w, rules: { ...w.rules, towerDamage: 99 } } },
    { mode: 'journey' }, { variant: 'classic' }, { mapId: 'ring' },
    { mapChoice: 'random' }, { bestOf: 3 }, { ...solo, difficulty: 'easy' }
  ]) {
    assert.throws(() => createGame({ ...options, workshop: w, ...extra }, seats), RangeError);
  }
  m.time = official.time = 300000;
  phase(m);
  phase(official);
  assert.equal(m.teams.red.bed, false);
  assert.equal(official.teams.red.bed, true);
  assert.deepEqual(official.cache.rounds.map(r => r.opens), [100000, 280000, 460000]);
  official.time = 600000;
  phase(official);
  assert.equal(official.teams.red.bed, false);
});

for (const practice of [false, true]) {
  test('SKY-04/07 · three caches, warning and forced death of beds ' + (practice ? 'with bot' : 'PvP'), () => {
    let m = start(sample, practice);
    const deck = m.cache.rounds;
    assert.equal(new Set(deck.map(r => r.prize)).size, 3);
    for (const t of [60000, 120000, 180000]) {
      assert.equal(stepAt(m, t - 5050), null);
      assert.equal(visibleGame(m, m.players[0]).cache, undefined);
      for (const now of [t - 5000, t, t + 19950]) {
        assert.equal(stepAt(m, now), null);
        const v = visibleGame(m, m.players[0]).cache;
        assert.equal(v.opens, t);
        assert.equal(v.closes, t + 20000);
      }
      stepAt(m, t + 20000);
      assert.equal(visibleGame(m, m.players[0]).cache, undefined);
    }
    stepAt(m, 269950);
    assert.equal(visibleGame(m, m.players[0]).news, undefined);
    m = JSON.parse(JSON.stringify(m));
    assert.deepEqual(m.cache.rounds, deck);
    m.paused = true;
    m.time = 270000;
    assert.deepEqual(phase(m).events, []);
    m.paused = false;
    stepAt(m, 270000);
    assert.match(m.news.text, /30 秒后/);
    stepAt(m, 299950);
    assert.ok(m.teams.red.bed && m.teams.blue.bed);
    stepAt(m, 300000);
    assert.equal(m.teams.red.bed, false);
    assert.equal(m.teams.blue.bed, false);
    assert.match(m.news.text, /最后一命/);
    if (practice) assert.equal(m.duelAt, 300000);
    stepAt(m, 899950);
    assert.equal(m.result, null);
    assert.match(stepAt(m, 900000).reason, /时间到/);
  });
}

test('SKY-04 · co-timed transitions each fire once, retaining both notices', () => {
  for (const [bedMinute, event] of [[6, '绿宝石矿加速'], [12, '云雾开始收缩']]) {
    const m = start({ bedMinute });
    const t = bedMinute * 60000;
    stepAt(m, t - 50);
    assert.ok(m.teams.red.bed);
    const before = m.stageIndex;
    const emerald = m.mines.find(s => s.id === 'center');
    emerald.count = 0;
    emerald.nextAt = t;
    m.players[0].dig = { team: 'blue', start: t - 1000 };
    stepAt(m, t);
    assert.equal(m.stageIndex, before + 2);
    assert.equal(m.news.text, '所有守护床已消失，最后一命 · ' + event);
    assert.ok(!m.teams.red.bed && !m.teams.blue.bed);
    assert.equal(m.players[0].dig, null);
    assert.deepEqual(phase(m).events, []);
    assert.equal(m.stageIndex, before + 2);
    if (bedMinute === 6) assert.equal(emerald.nextAt, t + 20000);
    else {
      // At 12:00 the zone only begins to shrink. At 14:00 the bases are outside.
      stepAt(m, 840000);
      for (let i = 1; i < 20; i++) advance(m, new Map());
      assert.equal(m.players[0].hp, 95);
    }
  }
});

test('SKY-04 · the last cache can still be captured after bed loss', () => {
  const m = start({ bedMinute: 5, firstChestSec: 120, chestIntervalSec: 180 });
  stepAt(m, 300000);
  assert.equal(m.teams.red.bed, false);
  Object.assign(m.players[0], { x: 0, y: .5, z: 1 });
  stepAt(m, 480000);
  assert.equal(m.cache.rounds[2].holds[0].since, 480000);
  for (let i = 0; i < 60; i++) advance(m, new Map());
  assert.equal(m.cache.rounds[2].winner, 0);
  assert.equal(m.cache.rounds[2].wonAt, 483000);
});

test('SKY-04 · bare bed duration controls both bot and human channels, never the bed shell', () => {
  for (const digMs of [1500, 5000]) for (const practice of [false, true]) {
    const m = start({ digMs }, practice);
    const [red, blue] = m.players;
    Object.assign(red, { x: 29, z: 0 });
    Object.assign(blue, { x: -21, z: 0 });
    assert.equal(blockTime(m, blue, 'bed'), digMs);
    assert.equal(blockTime(m, blue, 'wood', { x: -22, y: 1, z: 0 }), 2500);
    const dig = readInput({ dig: true, yaw: Math.PI / 2, pitch: -Math.atan2(1.05, 2) });
    const inputs = practice ? new Map() : new Map([[blue.id, dig]]);
    while (m.time < digMs) advance(m, inputs);
    assert.ok(m.teams.red.bed);
    assert.equal(visibleGame(m, blue).me.dig.duration, digMs);
    assert.equal(blue.dig.start, 50);
    advance(m, inputs);
    assert.equal(m.teams.red.bed, false);
    assert.equal(blue.dig, null);
  }
});

function buy(m, item) {
  const p = m.players[0];
  Object.assign(p, BASES.red.shop);
  p.bag.diamond = 10;
  return action(m, p, { type: 'bastion', item, seq: p.seq + 1 });
}

test('SKY-04 · tower damage and first and subsequent shots use the selected values', () => {
  for (const [towerDamage, towerIntervalMs] of [[16, 1000], [4, 3000]]) {
    const m = start({ towerDamage, towerIntervalMs });
    const target = m.players[1];
    assert.ok(buy(m, 'north').ok);
    Object.assign(target, { x: -20, y: .5, z: -5 });
    for (let shot = 1; shot <= 2; shot++) {
      const fire = towerIntervalMs * shot;
      stepAt(m, fire - 50);
      assert.equal(m.bastion.arrows.length, 0);
      stepAt(m, fire);
      assert.equal(m.bastion.arrows.length, 1);
      stepAt(m, fire + 250);
      assert.equal(target.hp, 100 - shot * towerDamage);
    }
  }
});

test('SKY-04 · shields and towers expire with beds, flags need a full window', () => {
  for (const bedMinute of [5, 12]) {
    const m = start({ bedMinute });
    const deadline = bedMinute * 60000;
    stepAt(m, bedMinute === 5 ? 225000 : 675000);
    assert.ok(visibleGame(m, m.players[0]).beacon);
    stepAt(m, deadline - 500);
    assert.ok(buy(m, 'north').ok);
    assert.ok(buy(m, 'shield').ok);
    assert.equal(m.bastion.red.shieldUntil, deadline);
    stepAt(m, deadline);
    assert.equal(m.bastion.red.tower, undefined);
    assert.equal(m.bastion.red.shieldUntil, undefined);
    assert.equal(buy(m, 'shield').ok, false);
    assert.equal(buy(m, 'north').ok, false);
    assert.equal(m.beacon, undefined);
  }
  const m = start({ bedMinute: 7 });
  stepAt(m, 390000); // Next window 405s to 435s would exceed the 420s deadline.
  assert.equal(m.beacon, undefined);
});
