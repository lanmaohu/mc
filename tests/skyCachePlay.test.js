import test from 'node:test';
import assert from 'node:assert/strict';
import { advance, createGame, disconnectGame, readInput } from '../scripts/server/arcadeGame.js';
import { visibleGame } from '../scripts/server/arcadeSession.js';
import { controls } from '../scripts/arcade/panels.js';
import { CACHE_SITE } from '../scripts/sky/cache.js';

function start(seed = 0, variant = 'magic') {
  const m = createGame({ mode: 'bed', id: 'sky', size: 2, mapId: 'palace', variant, seed },
    ['red', 'red', 'blue', 'blue'].map((team, i) => ({ id: 's' + i, name: '玩家' + i, team })));
  Object.assign(m, { time: 94950, stage: 'play', countdown: 0 });
  Object.assign(m.players[0], CACHE_SITE);
  return m;
}
function step(m, until, data) {
  const inputs = new Map();
  if (data) inputs.set(m.players[0].id, readInput({ yaw: -Math.PI / 2, ...data }));
  while (m.time < until) assert.equal(advance(m, inputs), null);
}
const hud = (m, p, bow = false) => controls({ m: visibleGame(m, p), yaw: p.yaw, bow, item: 'cloud' });
const stand = (p, x, z = 1) => Object.assign(p, { x, y: .5, z, grounded: true });
const charge = { bow: true, attack: true };

test('B2 play · no-bow remote slot, charge, actual projectile and public snapshots', () => {
  const m = start(), [p, ally, a, b] = m.players;
  step(m, 95000);
  assert.match(hud(m, a).guide, /中岛宝箱.*爆破箭.*5秒/);
  assert.equal(visibleGame(m, a).cache.rounds, undefined);
  step(m, 102000);
  assert.match(hud(m, p).guide, /站稳 2 \/ 3秒/);
  assert.equal(visibleGame(m, a).cache.since, undefined);
  assert.equal(visibleGame(m, ally).cache.since, undefined);
  step(m, 103000);
  assert.match(hud(m, p).gear, /切爆破箭/);
  assert.match(hud(m, p, true).actions, /蓄力/);
  assert.doesNotMatch(hud(m, ally).gear, /爆破箭/);
  assert.equal(visibleGame(m, a).players[0].blastUntil, undefined);
  assert.equal(p.bow, false);
  assert.equal(p.bag.arrow, 0);
  stand(a, 4);
  stand(b, 4, 2.3);
  stand(ally, 3);
  step(m, 104000, charge);
  assert.equal(visibleGame(m, p).me.chargeMs, 950);
  assert.equal(m.shots.length, 0);
  step(m, 104050, charge);
  assert.equal(visibleGame(m, a).shots[0].blast, true);
  assert.equal(p.blastUntil, undefined);
  assert.doesNotMatch(hud(m, p).gear, /data-k="switch"/);
  assert.match(hud(m, p).actions, /攻击/);
  step(m, 105500, charge);
  assert.deepEqual(m.players.map(q => q.hp), [100, 100, 80, 80]);
  assert.equal(p.stats.damage, 40);
  assert.equal(p.bag.arrow, 0);
  assert.equal(p.bow, false);
  assert.equal(m.shots.length, 0);
});

test('B2 play · first shot uses only the prize, near side hit and far side blocked, then normal bow resumes', () => {
  const m = start(), [p, , a, b] = m.players;
  p.bow = true;
  p.bag.arrow = 128;
  step(m, 103000);
  stand(a, 1.9, 2);
  stand(b, 4);
  m.blocks['3,1,1'] = m.blocks['3,2,1'] = 'stone';
  step(m, 104050, charge);
  step(m, 104500);
  assert.equal(a.hp, 80);
  assert.equal(b.hp, 100);
  assert.equal(p.bag.arrow, 128);
  assert.match(hud(m, p, true).gear, /弓 128/);
  delete m.blocks['3,2,1'];
  step(m, 105650, charge);
  step(m, 106000);
  assert.equal(b.hp, 80);
  assert.equal(p.bag.arrow, 127);
});

test('B2 play · hidden opponent neither triggers the projectile nor reveals their location', () => {
  const m = start(), [p, , hidden, target] = m.players;
  step(m, 103000);
  stand(hidden, 1);
  hidden.veilUntil = 111000;
  stand(target, 5);
  step(m, 104050, charge);
  step(m, 104500);
  assert.equal(hidden.hp, 100);
  assert.equal(target.hp, 80);
  assert.equal(visibleGame(m, p).players.some(q => q.id === hidden.id), false);
});

test('B2 play · running across the circle contests without starting a timer until stationary', () => {
  const m = start(), [p, , enemy] = m.players;
  step(m, 99950);
  step(m, 100250, { forward: .1 });
  assert.equal(visibleGame(m, p).cache.since, undefined);
  stand(enemy, 1);
  step(m, 100300, { forward: .1 });
  assert.equal(visibleGame(m, enemy).cache.contested, true);
  stand(enemy, 4);
  step(m, 100350);
  assert.equal(visibleGame(m, p).cache.since, 100350);
  step(m, 103350);
  assert.equal(visibleGame(m, p).cache.who, 'self');
});

test('B2 play · a downward shot hits the real bridge deck and preserves adjacent wood and stone', () => {
  const m = start(), [p] = m.players;
  step(m, 103000);
  stand(p, 6);
  for (let x = 7; x <= 11; x++) m.blocks[x + ',0,1'] = 'cloud';
  m.blocks['9,0,2'] = 'wood';
  m.blocks['10,0,2'] = 'stone';
  step(m, 104050, { ...charge, pitch: -Math.atan2(1.55, 3.5) });
  step(m, 104500);
  assert.equal(m.shots.length, 0);
  assert.equal(Object.values(m.blocks).filter(v => v === 'cloud').length, 2);
  assert.equal(m.blocks['9,0,2'], 'wood');
  assert.equal(m.blocks['10,0,2'], 'stone');
});

test('B2 play · shield timer is public, amount is private, true disconnect and same-tick death interrupt', () => {
  const m = start(1), [p, ally, enemy] = m.players;
  step(m, 102950);
  disconnectGame(m, p);
  assert.equal(visibleGame(m, p).cache.since, undefined);
  p.online = true;
  step(m, 103000);
  assert.equal(p.cacheShield, undefined);
  stand(ally, 1);
  step(m, 105950);
  p.hp = 0;
  step(m, 106000);
  assert.equal(p.respawnAt, 111000);
  assert.equal(p.cacheShield, undefined);
  step(m, 106050);
  assert.equal(ally.cacheShield, 20);
  const remote = visibleGame(m, enemy).players.find(q => q.id === ally.id);
  assert.equal(remote.cacheShieldUntil, 118050);
  assert.equal(remote.cacheShield, undefined);
  assert.match(hud(m, ally).info, /护盾 20.*12秒/);
  assert.equal(visibleGame(m, enemy).cache.who, 'enemy');
  step(m, 118050);
  assert.equal(visibleGame(m, enemy).players.find(q => q.id === ally.id).cacheShieldUntil, undefined);
});

test('B2 play · classic and restored legacy games never open a chest', () => {
  const legacy = start();
  delete legacy.cache;
  for (const m of [legacy, start(0, 'classic')]) {
    step(m, 103000);
    const p = m.players[0];
    assert.equal(m.cache, undefined);
    assert.equal(p.blastUntil, undefined);
    assert.equal(visibleGame(m, p).cache, undefined);
    assert.doesNotMatch(hud(m, p).guide, /宝箱/);
  }
});
