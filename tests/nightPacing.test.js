import assert from 'node:assert/strict';
import test from 'node:test';
import { MOB_TYPES } from '../scripts/mobs/mobRegistry.js';
import {
  nightDuskTip, nightMobCap, nightThemeMob, pickNaturalNightMob, reserveNightVanguard
} from '../scripts/nightPacing.js';

test('the first three nights select the announced threats at the planned weights', () => {
  const rolls = Array.from({ length: 100 }, (_, index) => (index + 0.5) / 100);
  const counts = (night) => Object.fromEntries(Object.entries(rolls.reduce((all, roll) => {
    const monster = pickNaturalNightMob(night, () => roll);
    all[monster] = (all[monster] ?? 0) + 1;
    return all;
  }, {})));
  assert.deepEqual(counts(1), { patrolZombie: 100 });
  assert.deepEqual(counts(2), { arrowWraith: 70, patrolZombie: 30 });
  assert.deepEqual(counts(3), { wingBomber: 50, arrowWraith: 30, patrolZombie: 20 });
  assert.deepEqual([1, 2, 3, 4].map(nightThemeMob), ['patrolZombie', 'arrowWraith', 'wingBomber', null]);
  assert.match(nightDuskTip(1), /木门/);
  assert.match(nightDuskTip(2), /三支箭/);
  assert.match(nightDuskTip(3), /引信/);
  assert.match(nightDuskTip(4), /掩体/);
});

test('later nights retain the registry weights and the regular spawn cap', () => {
  const configs = Object.values(MOB_TYPES).filter(({ minNight, spawnWeight }) => minNight <= 7 && spawnWeight > 0);
  const total = configs.reduce((sum, { spawnWeight }) => sum + spawnWeight, 0);
  let offset = 0;
  for (const { id, spawnWeight } of configs) {
    const roll = (offset + spawnWeight / 2) / total;
    assert.equal(pickNaturalNightMob(7, () => roll), id);
    offset += spawnWeight;
  }
  assert.deepEqual([nightMobCap(1, 0), nightMobCap(2, 1), nightMobCap(7, 2)], [7, 11, 18]);
});

test('the same night cannot reserve another vanguard after a role change or saved copy', () => {
  const clock = { dayCount: 2, timeOfDay: 0.50 };
  assert.equal(reserveNightVanguard(clock, 2), false);
  clock.timeOfDay = 0.60;
  assert.equal(reserveNightVanguard(clock, 1), false);
  assert.equal(reserveNightVanguard(clock, 2), true);
  assert.equal(reserveNightVanguard(structuredClone(clock), 2), false);
  clock.dayCount = 3;
  assert.equal(reserveNightVanguard(clock, 3), true);
});
